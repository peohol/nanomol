// @vitest-environment jsdom
/**
 * «Varsler på denne enheten» øverst i varselinnstillingene (bjella → ⚙;
 * docs/enhetsvarsler.md): bryteren for enheten med forklaringen for hver
 * tilstand og feilen når det ikke går, valgene per formål under den, og
 * veien dit fra chatinnstillingene.
 */
import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { IKKE_AVSLUTTET, IKKE_PROVEVARSEL, type Chatvarsler, type Varseltilstand } from '../chatvarsler/enhet'
import { Chatinnstillinger } from '../components/chat/Chatinnstillinger'
import { meldChatstatus } from '../components/chat/chatstyring'
import { androidTydelig, Enhetsbryter, visningsform, Enhetsvarsler, VARSELTEKST, type Formaltjeneste } from '../components/varsler/Enhetsvarsler'
import { UAVKLART, Uavklartevarsler, UTEN_STYRING } from '../components/varsler/Uavklartevarsler'
import { direktemeldingene } from '../direktemeldinger/useDirekte'
import { lesFormalvalg, VARSELFORMAL } from '../enhetsvarsler/formal'
import { lyttEtterApning } from '../varsler/bjella'
import { meldOktskifte } from '../auth/oktskifte'
import { falskNettleser, port } from './hjelp/pushnettleser'

let profil = 'meg'
let kontekst: string | null = 'lab'
vi.mock('../auth/okt', () => ({ useProfil: () => ({ id: profil }) }))
vi.mock('../auth/rettigheter', async (original) => ({
  ...(await original<typeof import('../auth/rettigheter')>()),
  useArbeidskontekst: () => kontekst,
}))
vi.mock('../auth/klient', () => ({ klient: () => ({}) }))

afterEach(() => {
  cleanup()
  // Lagrene lever til økten slutter.
  meldOktskifte()
})

function falske(start: Varseltilstand, slaPa: () => Promise<Varseltilstand> = async () => 'pa'): Chatvarsler {
  return {
    tilstand: vi.fn(async () => start),
    lytt: vi.fn(() => () => undefined),
    slaPa: vi.fn(slaPa),
    slaAv: vi.fn(async () => 'av' as const),
    synk: vi.fn(async () => undefined),
    vedUtlogging: vi.fn(async () => undefined),
    uavklart: vi.fn(async () => null),
    ryddEnheten: vi.fn(async () => undefined),
    android: vi.fn(() => false),
    provevarsel: vi.fn(async () => undefined),
  }
}

const tjeneste = (valg = [{ formal: 'chat', pa: true }], sett: Formaltjeneste['sett'] = async () => undefined): Formaltjeneste => ({
  hent: vi.fn(async () => valg),
  sett: vi.fn(sett),
})

const bryter = () => screen.findByRole<HTMLInputElement>('switch', { name: /Varsler på denne enheten/ })
const chatbryter = () => screen.findByRole<HTMLInputElement>('switch', { name: /Chatmeldinger/ })

describe('Enhetsbryter', () => {
  it('slår på for den innloggede, og av igjen', async () => {
    const varsler = falske('av')
    render(<Enhetsbryter varsler={varsler} />)
    const b = await bryter()
    expect(b.checked).toBe(false)
    expect(screen.getByText(VARSELTEKST.av)).toBeTruthy()
    await userEvent.click(b)
    await waitFor(() => expect(b.checked).toBe(true))
    expect(varsler.slaPa).toHaveBeenCalledWith('meg')
    expect(screen.getByText(VARSELTEKST.pa)).toBeTruthy()
    await userEvent.click(b)
    await waitFor(() => expect(b.checked).toBe(false))
    expect(varsler.slaAv).toHaveBeenCalled()
  })

  it('forklarer på Android hvordan varslene dukker opp på skjermen, og sender et prøvevarsel', async () => {
    const varsler = falske('pa')
    vi.mocked(varsler.android).mockReturnValue(true)
    render(<Enhetsbryter varsler={varsler} />)
    expect((await bryter()).checked).toBe(true)
    expect(screen.getByText(androidTydelig('fane', window.location.host))).toBeTruthy()
    // I en fane: nettstedets egen kategori, ikke hele nettleseren.
    expect(androidTydelig('fane', 'nanomol.no')).toMatch(/Varselskategorier, velg nanomol\.no og slå på «Vis som sprettoppmelding»/)
    await userEvent.click(screen.getByRole('button', { name: 'Send et prøvevarsel' }))
    expect(varsler.provevarsel).toHaveBeenCalledTimes(1)
    expect(screen.queryByRole('alert')).toBeNull()

    vi.mocked(varsler.provevarsel).mockRejectedValueOnce(new Error('nei'))
    await userEvent.click(screen.getByRole('button', { name: 'Send et prøvevarsel' }))
    expect((await screen.findByRole('alert')).textContent).toBe(IKKE_PROVEVARSEL)
  })

  it('skiller den installerte appen fra en fane i nettleseren', async () => {
    const standalone = (treff: boolean) => ({ matchMedia: (q: string) => ({ matches: treff && q === '(display-mode: standalone)' }) as MediaQueryList })
    expect(visningsform(standalone(true))).toBe('installert')
    expect(visningsform(standalone(false))).toBe('fane')
    expect(visningsform({} as Window)).toBe('fane')
    // Installert kommer varslene fra appen, uten nettstedets kategori og uten nettleseren.
    const installert = androidTydelig('installert', 'nanomol.no')
    expect(installert).toMatch(/for Nanomol\./)
    expect(installert).toMatch(/«Vis som sprettoppmelding»/)
    expect(installert).not.toMatch(/nanomol\.no|nettleseren|Chrome/)
    expect(androidTydelig('fane', 'nanomol.no')).not.toMatch(/Chrome/)

    const varsler = falske('pa')
    vi.mocked(varsler.android).mockReturnValue(true)
    const opprinnelig = window.matchMedia
    window.matchMedia = ((q: string) => ({ matches: q === '(display-mode: standalone)' })) as typeof window.matchMedia
    try {
      render(<Enhetsbryter varsler={varsler} />)
      await bryter()
      expect(screen.getByText(installert)).toBeTruthy()
    } finally {
      window.matchMedia = opprinnelig
    }
  })

  it('viser ikke hjelpen for Android når varslene er av, eller utenfor Android', async () => {
    const av = falske('av')
    vi.mocked(av.android).mockReturnValue(true)
    render(<Enhetsbryter varsler={av} />)
    await bryter()
    expect(screen.queryByText(androidTydelig('fane', window.location.host))).toBeNull()
    cleanup()
    meldOktskifte()
    render(<Enhetsbryter varsler={falske('pa')} />)
    expect((await bryter()).checked).toBe(true)
    expect(screen.queryByText(androidTydelig('fane', window.location.host))).toBeNull()
  })

  it.each(['blokkert', 'hjemskjerm', 'ustottet'] as const)('er låst og forklarer «%s»', async (tilstand) => {
    render(<Enhetsbryter varsler={falske(tilstand)} />)
    expect((await bryter()).disabled).toBe(true)
    expect(screen.getByText(VARSELTEKST[tilstand])).toBeTruthy()
  })

  it('viser feilen og tilstanden etterpå når det ikke går', async () => {
    const varsler = falske('av', async () => {
      throw new Error('Varsler kan ikke slås på akkurat nå. Prøv igjen senere.')
    })
    render(<Enhetsbryter varsler={varsler} />)
    await userEvent.click(await bryter())
    expect((await screen.findByRole('alert')).textContent).toContain('Varsler kan ikke slås på akkurat nå.')
    expect((await bryter()).checked).toBe(false)
  })

  it('sier at nettleseren ikke kan, utenfor en nettleser', async () => {
    render(<Enhetsbryter varsler={null} />)
    expect((await bryter()).disabled).toBe(true)
    expect(screen.getByText(VARSELTEKST.ustottet)).toBeTruthy()
  })
})

describe('Enhetsvarsler', () => {
  it('har bryteren for enheten øverst og valget for hvert formål under', async () => {
    render(<Enhetsvarsler varsler={falske('av')} tjeneste={tjeneste()} />)
    await chatbryter()
    expect(screen.getByRole('heading', { name: 'På denne enheten' })).toBeTruthy()
    const navn = screen.getAllByRole('switch').map((b) => b.closest('label')?.textContent ?? '')
    expect(navn[0]).toMatch(/^Varsler på denne enheten/)
    expect(navn[1]).toMatch(/^Chatmeldinger/)
  })

  it('lagrer valget for et formål, og setter det tilbake med feilen når det ikke går', async () => {
    const t = tjeneste([{ formal: 'chat', pa: true }], async (_f, pa) => {
      if (!pa) throw new Error('Kunne ikke lagre valget. Prøv igjen.')
    })
    render(<Enhetsvarsler varsler={falske('pa')} tjeneste={t} />)
    const b = await chatbryter()
    await userEvent.click(b)
    expect(t.sett).toHaveBeenCalledWith('chat', false, 'meg')
    expect((await screen.findByRole('alert')).textContent).toBe('Kunne ikke lagre valget. Prøv igjen.')
    await waitFor(() => expect(b.checked).toBe(true))
  })

  it('vises ikke når den innloggede ikke har noe formål', async () => {
    const t = tjeneste([])
    const { container } = render(<Enhetsvarsler varsler={falske('pa')} tjeneste={t} />)
    await waitFor(() => expect(t.hent).toHaveBeenCalled())
    expect(container.textContent).toBe('')
  })

  it('viser bare formål appen kjenner, og leser bare svar med riktig form', () => {
    expect(
      lesFormalvalg([{ formal: 'chat', pa: false }, { formal: 'ukjent', pa: true }, { formal: 'chat' }, null, { formal: 'toString', pa: true }]),
    ).toEqual([{ formal: 'chat', pa: false }])
    expect(lesFormalvalg('feil')).toEqual([])
    expect(Object.keys(VARSELFORMAL)).toContain('chat')
  })
})

/** To steder som viser «På denne enheten» samtidig, som varselinnstillingene og «Mine vakter». */
function toSteder(varsler: Chatvarsler, t: Formaltjeneste) {
  const vis = () => (
    <>
      <section aria-label="Varselinnstillingene">
        <Enhetsvarsler varsler={varsler} tjeneste={t} />
      </section>
      <section aria-label="Mine vakter">
        <Enhetsvarsler varsler={varsler} tjeneste={t} />
      </section>
    </>
  )
  const { rerender } = render(vis())
  const sted = (navn: string) => within(screen.getByRole('region', { name: navn }))
  const bryterI = (navn: string, tittel: RegExp) => sted(navn).getByRole<HTMLInputElement>('switch', { name: tittel })
  return { rerender: () => rerender(vis()), bryterI }
}

/** Et kall som henger til det slippes eller avvises. */
function ventende<T>() {
  const kall: { ferdig: (v: T) => void; avvis: (e: Error) => void }[] = []
  const fn = () => new Promise<T>((ferdig, avvis) => kall.push({ ferdig, avvis }))
  return { kall, fn }
}

describe('de samme valgene overalt', () => {
  const I = 'Varselinnstillingene'
  const M = 'Mine vakter'
  const CHAT = /Chatmeldinger/
  const ENHET = /Varsler på denne enheten/

  it('viser et formål slått av ett sted som av også det andre stedet, og henter én gang', async () => {
    const t = tjeneste()
    const { bryterI } = toSteder(falske('pa'), t)
    await screen.findAllByRole('switch', { name: CHAT })
    await userEvent.click(bryterI(I, CHAT))
    expect(bryterI(M, CHAT).checked).toBe(false)
    await waitFor(() => expect(t.sett).toHaveBeenCalledWith('chat', false, 'meg'))
    await userEvent.click(bryterI(M, CHAT))
    expect(bryterI(I, CHAT).checked).toBe(true)
    await waitFor(() => expect(t.sett).toHaveBeenLastCalledWith('chat', true, 'meg'))
    expect(t.hent).toHaveBeenCalledTimes(1)
  })

  it('lagrer ett valg om gangen og sender ikke et som er gått forbi', async () => {
    const v = ventende<void>()
    const t = tjeneste([{ formal: 'chat', pa: true }], v.fn)
    const { bryterI } = toSteder(falske('pa'), t)
    await screen.findAllByRole('switch', { name: CHAT })
    await userEvent.click(bryterI(I, CHAT))
    await userEvent.click(bryterI(M, CHAT))
    await userEvent.click(bryterI(I, CHAT))
    // Bare det første er sendt; det andre er gått forbi før det ble sendt.
    expect(t.sett).toHaveBeenCalledTimes(1)
    v.kall[0]!.ferdig()
    await waitFor(() => expect(t.sett).toHaveBeenCalledTimes(2))
    expect(vi.mocked(t.sett).mock.calls).toEqual([
      ['chat', false, 'meg'],
      ['chat', false, 'meg'],
    ])
    v.kall[1]!.ferdig()
    expect(bryterI(I, CHAT).checked).toBe(false)
    expect(bryterI(M, CHAT).checked).toBe(false)
  })

  it('viser en avvist lagring likt begge steder, låser valgene og henter dem på nytt', async () => {
    const v = ventende<void>()
    const t = tjeneste([{ formal: 'chat', pa: true }], v.fn)
    const hent = ventende<{ formal: string; pa: boolean }[]>()
    const { bryterI } = toSteder(falske('pa'), t)
    await screen.findAllByRole('switch', { name: CHAT })
    vi.mocked(t.hent).mockImplementationOnce(hent.fn)
    await userEvent.click(bryterI(I, CHAT))
    v.kall[0]!.avvis(new Error('Kunne ikke lagre valget. Prøv igjen.'))
    // Begge viser det som sist er bekreftet, med feilen, og kan ikke endres før valgene er hentet.
    await waitFor(() => expect(screen.getAllByRole('alert').map((a) => a.textContent)).toEqual(['Kunne ikke lagre valget. Prøv igjen.', 'Kunne ikke lagre valget. Prøv igjen.']))
    for (const sted of [I, M]) {
      expect(bryterI(sted, CHAT).checked).toBe(true)
      expect(bryterI(sted, CHAT).disabled).toBe(true)
    }
    // Det som er lagret, er av (en annen enhet slo det av).
    hent.kall[0]!.ferdig([{ formal: 'chat', pa: false }])
    await waitFor(() => expect(bryterI(M, CHAT).disabled).toBe(false))
    expect(bryterI(I, CHAT).checked).toBe(false)
    expect(bryterI(M, CHAT).checked).toBe(false)
    expect(t.sett).toHaveBeenCalledTimes(1)
  })

  it('henter formålene på nytt når fagmiljøet man arbeider i, endres', async () => {
    const t = tjeneste()
    const { rerender } = toSteder(falske('pa'), t)
    await screen.findAllByRole('switch', { name: CHAT })
    vi.mocked(t.hent).mockResolvedValueOnce([{ formal: 'chat', pa: true }, { formal: 'kalenderendring', pa: true }])
    kontekst = 'lab-b'
    try {
      rerender()
      expect(await screen.findAllByRole('switch', { name: /Endringer i planen din/ })).toHaveLength(2)
      expect(t.hent).toHaveBeenCalledTimes(2)
    } finally {
      kontekst = 'lab'
    }
  })

  it('låser bryteren for enheten begge steder mens den slås på, og viser utfallet begge steder', async () => {
    const v = ventende<Varseltilstand>()
    const varsler = falske('av', v.fn)
    const { bryterI } = toSteder(varsler, tjeneste())
    await screen.findAllByRole('switch', { name: ENHET })
    await userEvent.click(bryterI(I, ENHET))
    expect(bryterI(M, ENHET).disabled).toBe(true)
    v.kall[0]!.ferdig('pa')
    await waitFor(() => expect(bryterI(M, ENHET).checked).toBe(true))
    expect(bryterI(I, ENHET).checked).toBe(true)
    expect(varsler.tilstand).toHaveBeenCalledTimes(1)
    // Av fra det andre stedet.
    await userEvent.click(bryterI(M, ENHET))
    await waitFor(() => expect(bryterI(I, ENHET).checked).toBe(false))
  })

  it('viser en avvist påslåing likt begge steder', async () => {
    const v = ventende<Varseltilstand>()
    const varsler = falske('av', v.fn)
    const { bryterI } = toSteder(varsler, tjeneste())
    await screen.findAllByRole('switch', { name: ENHET })
    await userEvent.click(bryterI(M, ENHET))
    v.kall[0]!.avvis(new Error('Varsler kan ikke slås på akkurat nå. Prøv igjen senere.'))
    await waitFor(() => expect(screen.getAllByRole('alert')).toHaveLength(2))
    for (const sted of [I, M]) {
      expect(bryterI(sted, ENHET).checked).toBe(false)
      expect(bryterI(sted, ENHET).disabled).toBe(false)
    }
  })

  it('sender eller viser aldri noe den forrige kontoen satte i gang, når en annen logger inn', async () => {
    const v = ventende<void>()
    const t = tjeneste([{ formal: 'chat', pa: true }], v.fn)
    const varsler = falske('av')
    const { rerender, bryterI } = toSteder(varsler, t)
    await screen.findAllByRole('switch', { name: CHAT })
    await userEvent.click(bryterI(I, CHAT))
    await userEvent.click(bryterI(I, ENHET))
    // Det neste venter bak det som henger.
    await userEvent.click(bryterI(M, CHAT))
    expect(t.sett).toHaveBeenCalledTimes(1)
    profil = 'annen'
    try {
      rerender()
      await waitFor(() => expect(t.hent).toHaveBeenCalledTimes(2))
      v.kall[0]!.ferdig()
      await new Promise((r) => setTimeout(r, 20))
      // Den nye kontoen ser det databasen gir, og det som ventet, er ikke sendt.
      expect(t.sett).toHaveBeenCalledTimes(1)
      expect(bryterI(I, CHAT).checked).toBe(true)
      expect(bryterI(M, CHAT).checked).toBe(true)
      // Enheten slås på for den kontoen som slår den på.
      await waitFor(() => expect(bryterI(I, ENHET).disabled).toBe(false))
      await userEvent.click(bryterI(I, ENHET))
      expect(varsler.slaPa).toHaveBeenLastCalledWith('annen')
    } finally {
      profil = 'meg'
    }
  })
})

describe('valgene når man går fra siden, ved et nytt fagmiljø og ved øktskiftet', () => {
  const CHAT = /Chatmeldinger/
  const ENDRING = /Endringer i planen din/
  const ENHET = /Varsler på denne enheten/
  const to = [
    { formal: 'chat', pa: true },
    { formal: 'kalenderendring', pa: true },
  ]
  const bryter = (navn: RegExp) => screen.getByRole<HTMLInputElement>('switch', { name: navn })

  it('lagrer begge valgene ferdig når varselinnstillingene lukkes, og viser dem når de åpnes igjen', async () => {
    const v = ventende<void>()
    const t = tjeneste(to, v.fn)
    const varsler = falske('pa')
    const { unmount } = render(<Enhetsvarsler varsler={varsler} tjeneste={t} />)
    await screen.findByRole('switch', { name: CHAT })
    await userEvent.click(bryter(CHAT))
    await userEvent.click(bryter(ENDRING))
    // Lukket mens det første kallet venter.
    unmount()
    v.kall[0]!.ferdig()
    await waitFor(() => expect(t.sett).toHaveBeenCalledTimes(2))
    expect(vi.mocked(t.sett).mock.calls).toEqual([
      ['chat', false, 'meg'],
      ['kalenderendring', false, 'meg'],
    ])
    v.kall[1]!.ferdig()
    // Åpnet igjen: hentet på nytt, med det som er lagret.
    vi.mocked(t.hent).mockResolvedValueOnce([
      { formal: 'chat', pa: false },
      { formal: 'kalenderendring', pa: false },
    ])
    render(<Enhetsvarsler varsler={varsler} tjeneste={t} />)
    await waitFor(() => expect(t.hent).toHaveBeenCalledTimes(2))
    await waitFor(() => expect(bryter(CHAT).disabled).toBe(false))
    expect(bryter(CHAT).checked).toBe(false)
    expect(bryter(ENDRING).checked).toBe(false)
  })

  it('sier fra neste gang når et valg ikke ble lagret mens varselinnstillingene var lukket', async () => {
    const v = ventende<void>()
    const t = tjeneste(to, v.fn)
    const varsler = falske('pa')
    const { unmount } = render(<Enhetsvarsler varsler={varsler} tjeneste={t} />)
    await screen.findByRole('switch', { name: CHAT })
    await userEvent.click(bryter(CHAT))
    await userEvent.click(bryter(ENDRING))
    unmount()
    v.kall[0]!.avvis(new Error('Kunne ikke lagre valget. Prøv igjen.'))
    await waitFor(() => expect(t.hent).toHaveBeenCalledTimes(2))
    // Det andre er ikke sendt, og når de åpnes igjen, står feilen over det som er lagret.
    render(<Enhetsvarsler varsler={varsler} tjeneste={t} />)
    expect((await screen.findByRole('alert')).textContent).toBe('Kunne ikke lagre valget. Prøv igjen.')
    await waitFor(() => expect(bryter(CHAT).disabled).toBe(false))
    expect(bryter(CHAT).checked).toBe(true)
    expect(bryter(ENDRING).checked).toBe(true)
    expect(t.sett).toHaveBeenCalledTimes(1)
  })

  it('henter valgene i det nye fagmiljøet først når lagringen fra det forrige er ferdig, så begge viser det som er lagret', async () => {
    const v = ventende<void>()
    let lagret = true
    const t = tjeneste(to, async (_f, pa) => {
      await v.fn()
      lagret = pa
    })
    vi.mocked(t.hent).mockImplementation(async () => [
      { formal: 'chat', pa: lagret },
      { formal: 'kalenderendring', pa: true },
    ])
    const { rerender, bryterI } = toSteder(falske('pa'), t)
    await screen.findAllByRole('switch', { name: CHAT })
    await userEvent.click(bryterI('Mine vakter', CHAT))
    // Et nytt fagmiljø før lagringen er ferdig: ingen henting før den er det.
    kontekst = 'lab-b'
    try {
      rerender()
      expect(bryterI('Varselinnstillingene', CHAT).disabled).toBe(true)
      expect(t.hent).toHaveBeenCalledTimes(1)
      v.kall[0]!.ferdig()
      await waitFor(() => expect(t.hent).toHaveBeenCalledTimes(2))
      await waitFor(() => expect(bryterI('Varselinnstillingene', CHAT).disabled).toBe(false))
      for (const sted of ['Varselinnstillingene', 'Mine vakter']) expect(bryterI(sted, CHAT).checked).toBe(false)
    } finally {
      kontekst = 'lab'
    }
  })

  it('viser ingen valg når både lagringen og hentingen etterpå feiler, før «Prøv igjen»', async () => {
    const t = tjeneste(to, async () => {
      throw new Error('Kunne ikke lagre valget. Prøv igjen.')
    })
    render(<Enhetsvarsler varsler={falske('pa')} tjeneste={t} />)
    await screen.findByRole('switch', { name: CHAT })
    vi.mocked(t.hent).mockRejectedValueOnce(new Error('nede'))
    await userEvent.click(bryter(CHAT))
    expect((await screen.findByRole('alert')).textContent).toBe('Kunne ikke lagre valget. Prøv igjen. Fikk ikke hentet varselvalgene.')
    expect(screen.queryByRole('switch', { name: CHAT })).toBeNull()
    // Bryteren for enheten står, og en ny henting går.
    expect(bryter(ENHET)).toBeTruthy()
    await userEvent.click(screen.getByRole('button', { name: 'Prøv igjen' }))
    expect((await screen.findByRole<HTMLInputElement>('switch', { name: CHAT })).checked).toBe(true)
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('sender ikke det som venter etter øktskiftet, og viser ikke svar som kommer etterpå, uten at varselinnstillingene åpnes på nytt', async () => {
    const v = ventende<void>()
    const t = tjeneste(to, v.fn)
    const p = ventende<Varseltilstand>()
    const varsler = falske('av', p.fn)
    render(<Enhetsvarsler varsler={varsler} tjeneste={t} />)
    await screen.findByRole('switch', { name: CHAT })
    await userEvent.click(bryter(CHAT))
    await userEvent.click(bryter(ENDRING))
    await userEvent.click(bryter(ENHET))
    expect(varsler.slaPa).toHaveBeenCalledWith('meg')
    // Utlogging, eller en annen som logger inn: siden står som den er.
    act(() => meldOktskifte())
    v.kall[0]!.ferdig()
    p.kall[0]!.ferdig('pa')
    await new Promise((r) => setTimeout(r, 20))
    expect(t.sett).toHaveBeenCalledTimes(1)
    expect(bryter(ENHET).checked).toBe(false)
    expect(t.hent).toHaveBeenCalledTimes(1)
  })
})

describe('svar som kommer i en annen rekkefølge enn de ble bedt om', () => {
  const I = 'Varselinnstillingene'
  const M = 'Mine vakter'
  const CHAT = /Chatmeldinger/
  const ENHET = /Varsler på denne enheten/

  it('holder formålene låst til den siste av flere hentinger ved nye fagmiljøer er ferdig, og viser det som er lagret', async () => {
    let lagret = true
    const t = tjeneste([{ formal: 'chat', pa: true }], async (_f, pa) => {
      lagret = pa
    })
    const { rerender, bryterI } = toSteder(falske('pa'), t)
    await screen.findAllByRole('switch', { name: CHAT })
    const h = ventende<{ formal: string; pa: boolean }[]>()
    vi.mocked(t.hent).mockImplementation(h.fn)
    try {
      // To nye fagmiljøer raskt etter hverandre.
      kontekst = 'lab-b'
      rerender()
      kontekst = 'lab-c'
      rerender()
      await waitFor(() => expect(h.kall).toHaveLength(1))
      h.kall[0]!.ferdig([{ formal: 'chat', pa: lagret }])
      await waitFor(() => expect(h.kall).toHaveLength(2))
      // Den første er ferdig, men den andre står igjen: fortsatt låst, og et forsøk på å endre gjør ingenting.
      for (const sted of [I, M]) expect(bryterI(sted, CHAT).disabled).toBe(true)
      await userEvent.click(bryterI(I, CHAT))
      expect(t.sett).not.toHaveBeenCalled()
      // En annen enhet har slått det av imens.
      lagret = false
      h.kall[1]!.ferdig([{ formal: 'chat', pa: lagret }])
      await waitFor(() => expect(bryterI(I, CHAT).disabled).toBe(false))
      for (const sted of [I, M]) expect(bryterI(sted, CHAT).checked).toBe(false)
      // Nå går det, og begge viser det som er lagret.
      await userEvent.click(bryterI(M, CHAT))
      await waitFor(() => expect(t.sett).toHaveBeenCalledWith('chat', true, 'meg'))
      for (const sted of [I, M]) expect(bryterI(sted, CHAT).checked).toBe(lagret)
    } finally {
      kontekst = 'lab'
    }
  })

  it('holder formålene låst også når en avvist lagring henter på nytt mens et nytt fagmiljø venter', async () => {
    const s = ventende<void>()
    const t = tjeneste([{ formal: 'chat', pa: true }], s.fn)
    const { rerender, bryterI } = toSteder(falske('pa'), t)
    await screen.findAllByRole('switch', { name: CHAT })
    const h = ventende<{ formal: string; pa: boolean }[]>()
    vi.mocked(t.hent).mockImplementation(h.fn)
    try {
      await userEvent.click(bryterI(I, CHAT))
      kontekst = 'lab-b'
      rerender()
      s.kall[0]!.avvis(new Error('Kunne ikke lagre valget. Prøv igjen.'))
      await waitFor(() => expect(h.kall).toHaveLength(1))
      h.kall[0]!.ferdig([{ formal: 'chat', pa: true }])
      await waitFor(() => expect(h.kall).toHaveLength(2))
      expect(bryterI(I, CHAT).disabled).toBe(true)
      h.kall[1]!.ferdig([{ formal: 'chat', pa: true }])
      await waitFor(() => expect(bryterI(I, CHAT).disabled).toBe(false))
      for (const sted of [I, M]) expect(bryterI(sted, CHAT).checked).toBe(true)
      expect(t.sett).toHaveBeenCalledTimes(1)
    } finally {
      kontekst = 'lab'
    }
  })

  it.each([
    ['på', 'av', 'pa', 'av'],
    ['av', 'på', 'av', 'pa'],
  ] as const)('lar ikke en gammel avlesning («%s») overskrive at enheten er slått %s', async (_gammel, _ny, gammel, ny) => {
    const start = ny === 'av' ? 'pa' : 'av'
    const varsler = falske(start)
    vi.mocked(varsler.slaPa).mockResolvedValue('pa')
    vi.mocked(varsler.slaAv).mockResolvedValue('av')
    const vis = () => <Enhetsvarsler varsler={varsler} tjeneste={tjeneste()} />
    const { unmount } = render(vis())
    await screen.findByRole('switch', { name: ENHET })
    unmount()
    // Åpnet igjen: avlesningen henger.
    const les = ventende<Varseltilstand>()
    vi.mocked(varsler.tilstand).mockImplementation(les.fn)
    render(vis())
    await waitFor(() => expect(les.kall).toHaveLength(1))
    await userEvent.click(await screen.findByRole('switch', { name: ENHET }))
    await waitFor(() => expect(bryter_().checked).toBe(ny === 'pa'))
    // Den gamle avlesningen kommer etterpå, og vises ikke.
    les.kall[0]!.ferdig(gammel)
    await new Promise((r) => setTimeout(r, 20))
    expect(bryter_().checked).toBe(ny === 'pa')
  })

  it('viser den nyeste av to avlesninger som krysser hverandre', async () => {
    const varsler = falske('av')
    const vis = () => <Enhetsvarsler varsler={varsler} tjeneste={tjeneste()} />
    const forste = render(vis())
    await screen.findByRole('switch', { name: ENHET })
    forste.unmount()
    const les = ventende<Varseltilstand>()
    vi.mocked(varsler.tilstand).mockImplementation(les.fn)
    const andre = render(vis())
    await waitFor(() => expect(les.kall).toHaveLength(1))
    andre.unmount()
    render(vis())
    await waitFor(() => expect(les.kall).toHaveLength(2))
    // Den nyeste svarer først («på»), den eldste til slutt («av»).
    les.kall[1]!.ferdig('pa')
    await waitFor(() => expect(bryter_().checked).toBe(true))
    les.kall[0]!.ferdig('av')
    await new Promise((r) => setTimeout(r, 20))
    expect(bryter_().checked).toBe(true)
  })
})

const bryter_ = () => screen.getByRole<HTMLInputElement>('switch', { name: /Varsler på denne enheten/ })

describe('bryteren for enheten med nettleserens abonnement, i to faner', () => {
  const A = 'https://fcm.googleapis.com/fcm/send/a'
  const ENHET = /Varsler på denne enheten/
  /**
   * Bruker-1 sitt abonnement står på enheten; bruker-2 har logget inn, og
   * synkroniseringen holdes til porten åpnes (med `feil`: avslutningen feiler
   * da).
   */
  function etterKontobytte(feil?: Error) {
    profil = 'bruker-2'
    const n = falskNettleser({ tillatelse: 'granted', abonnement: A, eier: 'bruker-1', konto: 'bruker-2', rader: { [A]: 'bruker-1' } })
    const p = port()
    n.fra!.unsubscribe.mockImplementationOnce(async () => {
      await p.vent()
      if (feil) throw feil
      n.abonnert.delete(n.fra!)
      return true
    })
    const en = n.fane()
    const to = n.fane()
    const synk = en.synk('bruker-2').then(
      () => null,
      (e: unknown) => e,
    )
    render(
      <>
        <section aria-label="fane 1">
          <Enhetsbryter varsler={en} />
          <Enhetsbryter varsler={en} />
        </section>
        <section aria-label="fane 2">
          <Enhetsbryter varsler={to} />
        </section>
      </>,
    )
    const brytere = () => screen.getAllByRole<HTMLInputElement>('switch', { name: ENHET })
    return { n, en, to, synk, slipp: p.apne, brytere }
  }

  afterEach(() => {
    profil = 'meg'
  })

  it('viser av, ikke på, for en annen kontos abonnement før og etter synkroniseringen, og påslag virker i begge faner', async () => {
    const { n, synk, slipp, brytere } = etterKontobytte()
    await waitFor(() => expect(brytere()).toHaveLength(3))
    for (const b of brytere()) expect(b.checked).toBe(false)
    slipp()
    expect(await synk).toBeNull()
    expect(n.abonnert.size).toBe(0)
    await new Promise((r) => setTimeout(r, 20))
    for (const b of brytere()) expect(b.checked).toBe(false)
    // Slått på i fane 1: alle tre bryterne står på, også i fane 2.
    await userEvent.click(brytere()[0]!)
    await waitFor(() => expect(brytere().map((b) => b.checked)).toEqual([true, true, true]))
    expect(Object.fromEntries(n.hosServeren)).toEqual({ [A]: 'bruker-1', 'https://fcm.googleapis.com/fcm/send/ny': 'bruker-2' })
  })

  it('viser av når synkroniseringen ikke får avsluttet det gamle abonnementet', async () => {
    const { n, synk, slipp, brytere } = etterKontobytte(new Error('nettleseren svarer ikke'))
    await waitFor(() => expect(brytere()).toHaveLength(3))
    slipp()
    expect(String(await synk)).toContain(IKKE_AVSLUTTET)
    // Abonnementet står til det kan avsluttes; tjenestearbeideren avregistreres ikke.
    expect(n.levert(A)).toBe(true)
    await new Promise((r) => setTimeout(r, 20))
    for (const b of brytere()) expect(b.checked).toBe(false)
    // Påslaget gir bruker-2 et eget abonnement likevel.
    await userEvent.click(brytere()[2]!)
    await waitFor(() => expect(brytere().map((b) => b.checked)).toEqual([true, true, true]))
  })
})

describe('bryteren for samme konto i to faner, og varsler som står igjen for en annen konto', () => {
  const A = 'https://fcm.googleapis.com/fcm/send/a'
  const ENHET = /Varsler på denne enheten/
  const brytere = () => screen.getAllByRole<HTMLInputElement>('switch', { name: ENHET })
  const fane = (navn: string) => within(screen.getByRole('region', { name: navn }))

  afterEach(() => {
    profil = 'meg'
  })

  it('viser på i begge faner når fane 2 slår på mens avslåingen i fane 1 venter på serveren', async () => {
    profil = 'bruker-1'
    const n = falskNettleser({ tillatelse: 'granted', abonnement: A, eier: 'bruker-1', konto: 'bruker-1', rader: { [A]: 'bruker-1' } })
    const slipp = n.holdTilbake('slett')
    render(
      <>
        <section aria-label="fane 1">
          <Enhetsbryter varsler={n.fane()} />
        </section>
        <section aria-label="fane 2">
          <Enhetsbryter varsler={n.fane()} />
        </section>
      </>,
    )
    await waitFor(() => expect(brytere().map((b) => b.checked)).toEqual([true, true]))
    await userEvent.click(fane('fane 1').getByRole('switch', { name: ENHET }))
    await waitFor(() => expect(n.abonnert.size).toBe(0))
    await waitFor(() => expect(fane('fane 2').getByRole<HTMLInputElement>('switch', { name: ENHET }).checked).toBe(false))
    await userEvent.click(fane('fane 2').getByRole('switch', { name: ENHET }))
    await waitFor(() => expect(fane('fane 2').getByRole<HTMLInputElement>('switch', { name: ENHET }).checked).toBe(true))
    slipp()
    await waitFor(() => expect(n.slettet).toEqual([A]))
    await new Promise((r) => setTimeout(r, 20))
    expect(brytere().map((b) => b.checked)).toEqual([true, true])
  })

  it('sier fra på innloggingssiden og ved bryteren om varsler som står igjen, og avslutter dem når nettleseren svarer', async () => {
    profil = 'bruker-2'
    const n = falskNettleser({ tillatelse: 'granted', abonnement: A, eier: 'bruker-1', konto: null, avslutt: 'usann' })
    const varsler = n.fane()
    render(
      <>
        <section aria-label="innloggingen">
          <Uavklartevarsler konto={null} varsler={varsler} />
        </section>
        <section aria-label="bryteren">
          <Enhetsbryter varsler={varsler} />
        </section>
      </>,
    )
    await waitFor(() => expect(fane('innloggingen').getByText(UAVKLART)).toBeTruthy())
    await waitFor(() => expect(fane('bryteren').getByText(UAVKLART)).toBeTruthy())
    expect(fane('bryteren').getByRole<HTMLInputElement>('switch', { name: ENHET }).checked).toBe(false)
    // Nettleseren avslutter det ikke: veien til innstillingene vises.
    await userEvent.click(fane('innloggingen').getByRole('button', { name: 'Slå av varslene i denne nettleseren' }))
    await waitFor(() => expect(fane('innloggingen').getByRole('alert').textContent).toContain('nettleserens innstillinger'))
    // Bruker-2 har logget inn, og nettleseren svarer nå.
    n.byttKonto('bruker-2')
    n.atferd.avslutt = 'ok'
    await userEvent.click(fane('bryteren').getByRole('button', { name: 'Slå av varslene i denne nettleseren' }))
    await waitFor(() => expect(screen.queryByText(UAVKLART)).toBeNull())
    expect(n.levert(A)).toBe(false)
  })

  it('en nettleser uten lås med et abonnement fra før: bryteren sier at den ikke kan vise varsler, og merknaden sier fra og avslutter det', async () => {
    profil = 'bruker-1'
    const n = falskNettleser({ tillatelse: 'granted', abonnement: A, tidligereEier: 'bruker-1', konto: 'bruker-1', utenLaas: true })
    const varsler = n.fane()
    render(<Enhetsbryter varsler={varsler} />)
    await waitFor(() => expect(screen.getByText(UTEN_STYRING)).toBeTruthy())
    expect(screen.getByText(VARSELTEKST.ustottet)).toBeTruthy()
    expect(screen.getByRole<HTMLInputElement>('switch', { name: ENHET }).disabled).toBe(true)
    await userEvent.click(screen.getByRole('button', { name: 'Slå av varslene i denne nettleseren' }))
    await waitFor(() => expect(screen.queryByText(UTEN_STYRING)).toBeNull())
    expect(n.levert(A)).toBe(false)
  })
})

describe('Chatinnstillinger', () => {
  it('viser veien til varselinnstillingene øverst, over valgene for direktemeldingene', async () => {
    act(() =>
      direktemeldingene.sett({
        pa: true,
        kjent: true,
        samtaler: [],
        valg: { tillat_direktemeldinger: true, vis_aktiv: false },
        aktive: new Set(),
        settValg: async () => undefined,
        oppdater: () => undefined,
      }),
    )
    const apnet: string[] = []
    const slutt = lyttEtterApning((side) => apnet.push(side))
    try {
      render(<Chatinnstillinger />)
      expect(screen.queryByRole('switch', { name: /Varsler på denne enheten/ })).toBeNull()
      const knapp = screen.getByRole('button', { name: 'Varselinnstillinger' })
      expect(knapp.compareDocumentPosition(screen.getByRole('switch', { name: /Tillat direktemeldinger/ })) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
      await userEvent.click(knapp)
      expect(apnet).toEqual(['innstillinger'])
    } finally {
      slutt()
      act(() => direktemeldingene.sett(null))
    }
  })

  it('har veien også når bare gruppechatten er slått på, og ingenting når ingen chat er det', async () => {
    act(() => meldChatstatus({ finnes: true, mobilApen: false, uleste: 0 }))
    try {
      const { unmount } = render(<Chatinnstillinger />)
      expect(screen.getByRole('button', { name: 'Varselinnstillinger' })).toBeTruthy()
      expect(screen.queryAllByRole('switch')).toHaveLength(0)
      unmount()
    } finally {
      act(() => meldChatstatus({ finnes: false, mobilApen: false, uleste: 0 }))
    }
    const { container } = render(<Chatinnstillinger />)
    expect(container.textContent).toBe('')
  })
})
