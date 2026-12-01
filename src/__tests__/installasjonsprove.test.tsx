// @vitest-environment jsdom
/**
 * Den midlertidige installasjonsprøven (Issue #673, docs/installasjon.md):
 * vakten som tar vare på Chromes `beforeinstallprompt` fra oppstarten,
 * kontrollen av manifestet og vinduet systemarkitektene åpner fra menyen.
 */
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'

const rolle = vi.hoisted(() => ({ systemarkitekt: true }))
vi.mock('../auth/systemrolle', () => ({ useSystemarkitekt: () => rolle.systemarkitekt }))

const { hodet, lagInstallasjonsvakt, manifestadresse, visningsmodus } = await import('../installasjon/installasjonsvakt')
const { kontrollerManifest } = await import('../installasjon/manifestkontroll')
const { kontrollerSiden } = await import('../installasjon/sidekontroll')
const { Installasjonsprove } = await import('../components/installasjon/Installasjonsprove')
const { apneInstallasjonsprove } = await import('../components/installasjon/installasjonsvisning')

const KL = new Date('2026-12-01T18:00:00Z')

/** En `beforeinstallprompt` slik Chrome sender den, med brukerens valg. */
function hendelse(utfall: 'accepted' | 'dismissed' = 'accepted') {
  const e = new Event('beforeinstallprompt', { cancelable: true }) as Event & Record<string, unknown>
  const prompt = vi.fn(async () => undefined)
  Object.assign(e, { platforms: ['web'], prompt, userChoice: Promise.resolve({ outcome: utfall, platform: 'web' }) })
  return { e, prompt }
}

function vakt() {
  const vindu = new EventTarget()
  return { vindu, vakt: lagInstallasjonsvakt(vindu as unknown as Window, () => KL) }
}

beforeAll(() => {
  HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) {
    this.setAttribute('open', '')
  }
  HTMLDialogElement.prototype.close ??= function (this: HTMLDialogElement) {
    this.removeAttribute('open')
    this.dispatchEvent(new Event('close'))
  }
  window.matchMedia ??= ((q: string) => ({ matches: q === '(display-mode: browser)', addEventListener() {}, removeEventListener() {} })) as never
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  rolle.systemarkitekt = true
})

describe('vakten', () => {
  it('lytter fra oppstarten: main.tsx importerer den før noe annet', () => {
    const main = readFileSync(resolve(__dirname, '../main.tsx'), 'utf8')
    const forste = main.match(/^import .*$/m)?.[0]
    expect(forste).toBe("import './installasjon/installasjonsvakt'")
  })

  it('kan ikke installere før Chrome har sendt hendelsen, og gjør da ingenting', async () => {
    const { vakt: v } = vakt()
    expect(v.les()).toMatchObject({ hendelseMottatt: null, kanInstallere: false })
    expect(await v.installer()).toBe(false)
    expect(v.les().logg).toEqual([])
  })

  it('tar vare på hendelsen uten å stoppe det Chrome ellers gjør', () => {
    const { vindu, vakt: v } = vakt()
    const { e } = hendelse()
    vindu.dispatchEvent(e)
    expect(e.defaultPrevented).toBe(false)
    expect(v.les()).toMatchObject({ hendelseMottatt: KL.toISOString(), plattformer: ['web'], kanInstallere: true })
  })

  it('åpner Chromes dialog én gang og fører valget', async () => {
    const { vindu, vakt: v } = vakt()
    const { e, prompt } = hendelse('accepted')
    vindu.dispatchEvent(e)
    expect(await v.installer()).toBe(true)
    expect(prompt).toHaveBeenCalledOnce()
    expect(v.les().kanInstallere).toBe(false)
    expect(v.les().logg.map((l) => l.tekst)).toEqual([
      'Chrome sendte beforeinstallprompt (web).',
      'Åpnet Chromes installasjonsdialog.',
      'Valgt: installer (web).',
    ])
    // Hendelsen er brukt opp.
    expect(await v.installer()).toBe(false)
    expect(prompt).toHaveBeenCalledOnce()
  })

  it('fører et avbrutt valg og en dialog som ikke kunne åpnes', async () => {
    const { vindu, vakt: v } = vakt()
    vindu.dispatchEvent(hendelse('dismissed').e)
    await v.installer()
    expect(v.les().logg.at(-1)?.tekst).toMatch(/^Valgt: avbryt/)

    const { e, prompt } = hendelse()
    prompt.mockRejectedValueOnce(new Error('NotAllowedError'))
    vindu.dispatchEvent(e)
    await v.installer()
    expect(v.les().logg.at(-1)?.tekst).toBe('Dialogen kunne ikke åpnes: NotAllowedError')
  })

  it('fører appinstalled', () => {
    const { vindu, vakt: v } = vakt()
    vindu.dispatchEvent(hendelse().e)
    vindu.dispatchEvent(new Event('appinstalled'))
    expect(v.les()).toMatchObject({ installert: KL.toISOString(), kanInstallere: false })
  })

  it('fører manifestlenken ved oppstart og om den fjernes eller legges til senere', async () => {
    document.head.innerHTML = '<meta charset="utf-8"><link rel="manifest" href="./manifest.webmanifest">'
    const v = lagInstallasjonsvakt(window, () => KL)
    expect(v.les().manifestVedOppstart).toBe(new URL('./manifest.webmanifest', document.baseURI).href)
    expect(hodet(document)).toBe('meta, link(manifest)')
    document.head.querySelector('link')!.remove()
    await Promise.resolve()
    expect(v.les().logg.map((l) => l.tekst)).toEqual(['Manifestlenken ble fjernet fra siden.'])
    document.head.innerHTML = ''
    expect(lagInstallasjonsvakt(window, () => KL).les().manifestVedOppstart).toBeNull()
    expect(lagInstallasjonsvakt(new EventTarget() as unknown as Window).les().manifestVedOppstart).toBeUndefined()
  })

  it('leser visningsmodusen og manifestadressen slik nettleseren oppgir dem', () => {
    const modus = (aktiv: string) => ({ matchMedia: (q: string) => ({ matches: q === `(display-mode: ${aktiv})` }) }) as unknown as Window
    expect(visningsmodus(modus('standalone'))).toBe('standalone')
    expect(visningsmodus(modus('minimal-ui'))).toBe('minimal-ui')
    expect(visningsmodus(modus('noe annet'))).toBe('ukjent')
    document.head.innerHTML = '<link rel="manifest" href="./manifest.webmanifest">'
    expect(manifestadresse(document)).toBe(new URL('./manifest.webmanifest', document.baseURI).href)
    document.head.innerHTML = ''
    expect(manifestadresse(document)).toBeNull()
  })
})

describe('kontrollen av manifestet', () => {
  const ADR = 'https://ousfar.example/manifest.webmanifest'
  const svar = (tekst: string, status = 200) => new Response(tekst, { status, headers: { 'content-type': 'application/manifest+json' } })

  it('henter uten informasjonskapsler og løser opp adressene', async () => {
    const hent = vi.fn(async () => svar(JSON.stringify({ name: 'OUSFAR', display: 'standalone', start_url: './', scope: './', icons: [] })))
    const k = await kontrollerManifest(ADR, hent as unknown as typeof fetch)
    expect(hent).toHaveBeenCalledWith(ADR, { credentials: 'omit', cache: 'no-store' })
    expect(k).toMatchObject({ status: 200, innholdstype: 'application/manifest+json', feil: null })
    expect(k.felt).toMatchObject({ display: 'standalone', start_url: 'https://ousfar.example/', id: '(mangler; blir https://ousfar.example/)', icons: '(ingen)' })
  })

  it('sier fra om feil status, ugyldig innhold og nettverksfeil', async () => {
    expect((await kontrollerManifest(ADR, (async () => svar('{}', 404)) as unknown as typeof fetch)).feil).toBe('Svarte 404.')
    expect((await kontrollerManifest(ADR, (async () => svar('<html>')) as unknown as typeof fetch)).feil).toBeTruthy()
    const nett = await kontrollerManifest(ADR, (async () => Promise.reject(new TypeError('Failed to fetch'))) as unknown as typeof fetch)
    expect(nett).toMatchObject({ status: null, feil: 'Failed to fetch' })
  })
})

describe('kontrollen av siden', () => {
  const ADR = 'https://ousfar.example/'
  const HTML = '<!doctype html><html><head><meta charset="utf-8"><link rel="manifest" href="./manifest.webmanifest"><title>x</title></head><body></body></html>'

  it('henter siden uten informasjonskapsler og finner manifestlenken og veien', async () => {
    const hent = vi.fn(async () => new Response(HTML, { status: 200, headers: { server: 'Vercel', via: '1.1 mellom' } }))
    const k = await kontrollerSiden(ADR, hent as unknown as typeof fetch)
    expect(hent).toHaveBeenCalledWith(ADR, { credentials: 'omit', cache: 'no-store' })
    expect(k).toMatchObject({
      status: 200,
      manifestlenke: 'https://ousfar.example/manifest.webmanifest',
      hode: 'meta, link(manifest), title',
      veien: 'server: Vercel; via: 1.1 mellom',
      feil: null,
    })
  })

  it('sier fra om en side uten lenke, feil status og nettverksfeil', async () => {
    const uten = await kontrollerSiden(ADR, (async () => new Response('<html><head></head></html>', { status: 503 })) as unknown as typeof fetch)
    expect(uten).toMatchObject({ manifestlenke: null, feil: 'Svarte 503.' })
    const nett = await kontrollerSiden(ADR, (async () => Promise.reject(new TypeError('Failed to fetch'))) as unknown as typeof fetch)
    expect(nett).toMatchObject({ status: null, feil: 'Failed to fetch' })
  })
})

describe('vinduet', () => {
  function apne(v = vakt()) {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('{}', { status: 200 })))
    render(<Installasjonsprove vakt={v.vakt} />)
    act(() => apneInstallasjonsprove())
    return v
  }

  it('har knappen avslått og sier at hendelsen ikke er mottatt', () => {
    apne()
    expect(screen.getByRole('button', { name: 'Installer OUSFAR' })).toHaveProperty('disabled', true)
    expect(screen.getByText('beforeinstallprompt').nextElementSibling?.textContent).toBe('Ikke mottatt')
  })

  it('slår knappen på når Chrome sender hendelsen, og åpner dialogen med den', async () => {
    const v = apne()
    const { e, prompt } = hendelse()
    act(() => void v.vindu.dispatchEvent(e))
    const knapp = screen.getByRole('button', { name: 'Installer OUSFAR' })
    expect(knapp).toHaveProperty('disabled', false)
    await act(async () => fireEvent.click(knapp))
    expect(prompt).toHaveBeenCalledOnce()
    expect(screen.getByRole('list', { name: 'Forsøk' }).textContent).toContain('Valgt: installer (web).')
  })

  it('kontrollerer manifestet fra serveren når siden selv mangler lenken', async () => {
    document.head.innerHTML = ''
    const html = '<html><head><link rel="manifest" href="./manifest.webmanifest"></head></html>'
    const manifest = JSON.stringify({ name: 'OUSFAR', display: 'standalone' })
    const hent = vi.fn(async (adr: string) => new Response(adr.endsWith('.webmanifest') ? manifest : html, { status: 200 }))
    vi.stubGlobal('fetch', hent)
    render(<Installasjonsprove vakt={vakt().vakt} />)
    await act(async () => apneInstallasjonsprove())
    await act(async () => undefined)
    const verdi = (navn: string) => screen.getByText(navn).nextElementSibling?.textContent
    expect(verdi('Manifest i siden')).toBe('Ingen manifestlenke i siden')
    expect(verdi('Fra serveren')).toMatch(/^HTTP 200, med manifestlenke .*manifest\.webmanifest$/)
    expect(verdi('display')).toBe('standalone')
  })

  it('åpnes ikke for andre enn systemarkitektene', () => {
    rolle.systemarkitekt = false
    apne()
    expect(screen.queryByRole('button', { name: 'Installer OUSFAR' })).toBeNull()
  })
})
