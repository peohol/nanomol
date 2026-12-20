// @vitest-environment jsdom
/**
 * Rullingen i meldingslistene (`useMeldingslogg`), felles for chatten og
 * nanomeldingene, alene: med en liste av rader på 50 px og mål som testen
 * setter, siden jsdom ikke tegner noe. Flatene som bruker den, prøves i
 * `gruppechatvisning.test.tsx` og i nettleseren
 * (`qa/gruppechatnettleser.ts`, `qa/nanomeldingernettleser.ts`).
 */
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { useEffect } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useMeldingslogg, type Kanter, type Meldingslogg, type Meldingsloggvalg, type Rulleplass } from '../components/meldinger/useMeldingslogg'

const RAD = 50
/** Høyden på lista, slik testen har satt den. 0 er en liste som ikke er tegnet eller er skjult. */
let hoyde = 400
/** Det som venter på neste bilde (`requestAnimationFrame`). */
let bilder: FrameRequestCallback[] = []
const nesteBilde = () =>
  act(() => {
    const na = bilder
    bilder = []
    for (const b of na) b(0)
  })

const erLogg = (el: HTMLElement) => el.getAttribute('role') === 'log'
const maal: Record<string, (el: HTMLElement) => number> = {
  clientHeight: (el) => (erLogg(el) ? hoyde : 0),
  scrollHeight: (el) => (erLogg(el) ? el.children.length * RAD : 0),
  offsetTop: (el) => (el.parentElement && erLogg(el.parentElement) ? [...el.parentElement.children].indexOf(el) * RAD : 0),
  offsetHeight: (el) => (el.parentElement && erLogg(el.parentElement) ? RAD : 0),
}

/** Rullingen, holdt innenfor lista som i en nettleser (jsdom tar imot hva som helst). */
let rullet = new WeakMap<HTMLElement, number>()

beforeEach(() => {
  hoyde = 400
  bilder = []
  rullet = new WeakMap()
  Object.defineProperty(HTMLElement.prototype, 'scrollTop', {
    configurable: true,
    get(this: HTMLElement) {
      return rullet.get(this) ?? 0
    },
    set(this: HTMLElement, topp: number) {
      rullet.set(this, Math.max(0, Math.min(topp, this.scrollHeight - this.clientHeight)))
    },
  })
  vi.stubGlobal('requestAnimationFrame', (f: FrameRequestCallback) => bilder.push(f))
  vi.stubGlobal('cancelAnimationFrame', () => undefined)
  for (const [navn, les] of Object.entries(maal)) {
    Object.defineProperty(HTMLElement.prototype, navn, {
      configurable: true,
      get(this: HTMLElement) {
        return les(this)
      },
    })
  }
})

afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.unstubAllGlobals()
  for (const navn of [...Object.keys(maal), 'scrollTop']) Reflect.deleteProperty(HTMLElement.prototype, navn)
})

type Valg = Partial<Meldingsloggvalg> & { numre: number[]; sett?: (nederst: boolean) => void }
let logg: Meldingslogg
const INGEN: readonly unknown[] = []

function Liste({ numre, sett, ...valg }: Valg) {
  logg = useMeldingslogg({ samtale: 's', meldinger: numre, ventende: INGEN, flereEldre: false, henterEldre: false, hentEldre: () => undefined, ...valg })
  // Som lesemerkingen i chatten: det flaten gjør med `nederst` etter hver tegning.
  const { nederst } = logg
  useEffect(() => sett?.(nederst), [sett, nederst])
  if (valg.klar === false) return <p>Henter …</p>
  return (
    <div ref={logg.logg} role="log" onScroll={logg.paaRulling}>
      {numre.map((nr) => (
        <div key={nr} data-nr={nr} data-melding={`m${nr}`} data-uthevet={logg.uthevet === nr || undefined} tabIndex={-1} />
      ))}
    </div>
  )
}

const rekke = (fra: number, til: number) => Array.from({ length: til - fra + 1 }, (_, i) => fra + i)
const el = () => screen.getByRole('log')
const rullTil = (topp: number) => {
  el().scrollTop = topp
  fireEvent.scroll(el())
}

describe('bunnen', () => {
  it('åpner ved de nyeste og følger nye meldinger mens brukeren står nederst', () => {
    const { rerender } = render(<Liste numre={rekke(1, 20)} />)
    expect(el().scrollTop).toBe(600)
    expect(logg.nederst).toBe(true)
    rerender(<Liste numre={rekke(1, 21)} />)
    expect(el().scrollTop).toBe(650)
  })

  it('står stille når brukeren har rullet opp, og går ned når hen ber om det eller sender selv', () => {
    const { rerender } = render(<Liste numre={rekke(1, 20)} />)
    rullTil(300)
    expect(logg.nederst).toBe(false)
    rerender(<Liste numre={rekke(1, 21)} />)
    expect(el().scrollTop).toBe(300)
    act(() => logg.tilDeNyeste())
    expect(el().scrollTop).toBe(650)
    expect(logg.nederst).toBe(true)
    rullTil(300)
    logg.vedSending()
    rerender(<Liste numre={rekke(1, 21)} ventende={['ny']} />)
    expect(el().scrollTop).toBe(650)
  })

  it('går ned når en ventende melding kommer til eller blir høyere, bare mens brukeren står nederst', () => {
    const { rerender } = render(<Liste numre={rekke(1, 20)} ventende={[{ status: 'sender' }]} />)
    el().scrollTop = 0
    // Samme antall, nytt innhold (meldingen feilet og fikk valgene under seg): lista blir nederst.
    rerender(<Liste numre={rekke(1, 20)} ventende={[{ status: 'feilet' }]} />)
    expect(el().scrollTop).toBe(600)
    rullTil(300)
    rerender(<Liste numre={rekke(1, 20)} ventende={[{ status: 'sender' }]} />)
    expect(el().scrollTop).toBe(300)
    // En ny ventende er brukerens egen sending.
    rerender(<Liste numre={rekke(1, 20)} ventende={[{ status: 'sender' }, { status: 'sender' }]} />)
    expect(el().scrollTop).toBe(600)
  })

  it('blir nederst når lista blir lavere (tastaturet), men ikke når brukeren har rullet opp', async () => {
    render(<Liste numre={rekke(1, 20)} />)
    hoyde = 200
    fireEvent.scroll(el())
    expect(el().scrollTop).toBe(800)
    expect(logg.nederst).toBe(true)
    rullTil(300)
    hoyde = 400
    fireEvent.scroll(el())
    await nesteBilde()
    expect(el().scrollTop).toBe(300)
    expect(logg.nederst).toBe(false)
  })
})

describe('eldre meldinger', () => {
  it('hentes av seg selv ved toppen, og meldingen som sto øverst, blir stående', () => {
    const hentEldre = vi.fn()
    const { rerender } = render(<Liste numre={rekke(11, 30)} flereEldre hentEldre={hentEldre} />)
    rullTil(20)
    expect(hentEldre).toHaveBeenCalledTimes(1)
    rerender(<Liste numre={rekke(11, 30)} flereEldre henterEldre hentEldre={hentEldre} />)
    // Mens siden hentes, hentes ikke en til.
    rullTil(20)
    expect(hentEldre).toHaveBeenCalledTimes(1)
    rerender(<Liste numre={rekke(1, 30)} hentEldre={hentEldre} />)
    expect(el().scrollTop).toBe(20 + 10 * RAD)
  })

  it('hentes ikke midt i lista, og ikke når det ikke er flere', () => {
    const hentEldre = vi.fn()
    const { rerender } = render(<Liste numre={rekke(11, 30)} flereEldre hentEldre={hentEldre} />)
    rullTil(300)
    rerender(<Liste numre={rekke(11, 30)} hentEldre={hentEldre} />)
    rullTil(0)
    expect(hentEldre).not.toHaveBeenCalled()
  })
})

describe('hoppet til en melding', () => {
  it('går til meldingen midt i bildet, uthever den en stund og gir den fokus', () => {
    vi.useFakeTimers()
    render(<Liste numre={rekke(1, 20)} />)
    act(() => logg.hoppTil(5))
    expect(el().scrollTop).toBe(4 * RAD - (400 - RAD) / 2)
    expect(el().querySelector('[data-uthevet]')?.getAttribute('data-nr')).toBe('5')
    expect(document.activeElement?.getAttribute('data-nr')).toBe('5')
    act(() => void vi.advanceTimersByTime(2000))
    expect(el().querySelector('[data-uthevet]')).toBeNull()
  })

  it('setter meldingen nær toppen uten utheving når det er de uleste det hoppes til', () => {
    render(<Liste numre={rekke(1, 20)} />)
    act(() => logg.hoppTil(10, true))
    expect(el().scrollTop).toBe(9 * RAD - 400 * 0.18)
    expect(el().querySelector('[data-uthevet]')).toBeNull()
  })

  it('henter eldre til meldingen står i lista, og følger ikke bunnen imens', () => {
    const hentEldre = vi.fn()
    const { rerender } = render(<Liste numre={rekke(21, 40)} flereEldre hentEldre={hentEldre} />)
    act(() => logg.hoppTil(5))
    expect(hentEldre).toHaveBeenCalledTimes(1)
    rerender(<Liste numre={rekke(21, 40)} flereEldre henterEldre hentEldre={hentEldre} />)
    expect(hentEldre).toHaveBeenCalledTimes(1)
    rerender(<Liste numre={rekke(11, 40)} flereEldre hentEldre={hentEldre} />)
    expect(hentEldre).toHaveBeenCalledTimes(2)
    rerender(<Liste numre={rekke(11, 40)} flereEldre henterEldre hentEldre={hentEldre} />)
    rerender(<Liste numre={rekke(1, 40)} hentEldre={hentEldre} />)
    expect(hentEldre).toHaveBeenCalledTimes(2)
    expect(el().scrollTop).toBe(4 * RAD - (400 - RAD) / 2)
    expect(el().querySelector('[data-uthevet]')?.getAttribute('data-nr')).toBe('5')
  })

  it('gir opp når meldingen er borte: lista når forbi den, eller det er ikke flere å hente', () => {
    const hentEldre = vi.fn()
    const { rerender } = render(<Liste numre={[1, 2, 3, 5, 6]} flereEldre hentEldre={hentEldre} />)
    act(() => logg.hoppTil(4))
    expect(hentEldre).not.toHaveBeenCalled()
    rerender(<Liste numre={[5, 6]} hentEldre={hentEldre} />)
    act(() => logg.hoppTil(4))
    expect(hentEldre).not.toHaveBeenCalled()
    // Hoppet er glemt: meldingen dukker ikke opp som mål senere.
    rerender(<Liste numre={[4, 5, 6]} hentEldre={hentEldre} />)
    expect(el().querySelector('[data-uthevet]')).toBeNull()
  })

  it('gir opp etter et begrenset antall sider når hentingen ikke fører fram', () => {
    const hentEldre = vi.fn()
    const { rerender } = render(<Liste numre={rekke(21, 40)} flereEldre hentEldre={hentEldre} />)
    act(() => logg.hoppTil(5))
    for (let i = 0; i < 30; i++) rerender(<Liste numre={rekke(21, 40)} flereEldre hentEldre={hentEldre} />)
    expect(hentEldre).toHaveBeenCalledTimes(12)
  })
})

describe('plassen', () => {
  it('begynner der flaten vil første gang, og ellers nederst', () => {
    const start = vi.fn((liste: HTMLElement) => {
      liste.scrollTop = 250
      return true
    })
    render(<Liste numre={rekke(1, 20)} start={start} />)
    expect(el().scrollTop).toBe(250)
    expect(logg.nederst).toBe(false)
    cleanup()
    render(<Liste numre={rekke(1, 20)} start={() => false} />)
    expect(el().scrollTop).toBe(600)
  })

  it('står ikke nederst for flaten før plassen er satt, så det over skillet ikke regnes som sett', () => {
    const sett = vi.fn()
    render(<Liste numre={rekke(1, 20)} sett={sett} start={(liste) => ((liste.scrollTop = 100), true)} />)
    expect(el().scrollTop).toBe(100)
    expect(sett).not.toHaveBeenCalledWith(true)
    cleanup()
    const ogsa = vi.fn()
    render(<Liste numre={rekke(1, 20)} sett={ogsa} />)
    expect(ogsa).toHaveBeenLastCalledWith(true)
  })

  it('kommer tilbake der samtalen sto når visningen settes opp igjen med samme minne', async () => {
    const rulleminne = new Map<string, Rulleplass>()
    render(<Liste numre={rekke(1, 20)} rulleminne={rulleminne} />)
    rullTil(320)
    await nesteBilde()
    expect(rulleminne.get('s')).toEqual({ nederst: false, nr: 7, fra: -20 })
    cleanup()
    const start = vi.fn(() => false)
    render(<Liste numre={rekke(1, 22)} rulleminne={rulleminne} start={start} />)
    expect(el().scrollTop).toBe(320)
    expect(start).not.toHaveBeenCalled()
    // Sto den nederst, åpner den ved de nyeste.
    act(() => logg.tilDeNyeste())
    fireEvent.scroll(el())
    await nesteBilde()
    cleanup()
    render(<Liste numre={rekke(1, 30)} rulleminne={rulleminne} />)
    expect(el().scrollTop).toBe(1100)
  })

  it('leser ikke en liste uten høyde, og setter plassen når den har fått høyde', async () => {
    hoyde = 0
    const hentEldre = vi.fn()
    render(<Liste numre={rekke(1, 20)} flereEldre hentEldre={hentEldre} />)
    // Nettleseren nullstiller rullingen i en skjult liste: det er ikke brukeren som er ved toppen.
    rullTil(0)
    await nesteBilde()
    expect(hentEldre).not.toHaveBeenCalled()
    // Plassen er ikke satt: lista står ikke nederst ennå, så ingenting regnes som sett.
    expect(logg.nederst).toBe(false)
    hoyde = 400
    fireEvent.scroll(el())
    expect(hentEldre).not.toHaveBeenCalled()
    await nesteBilde()
    expect(el().scrollTop).toBe(600)
    expect(logg.nederst).toBe(true)
  })

  it('setter lista tilbake der den sto når den har vært skjult', async () => {
    render(<Liste numre={rekke(1, 20)} />)
    rullTil(320)
    await nesteBilde()
    hoyde = 0
    rullTil(0)
    await nesteBilde()
    hoyde = 400
    fireEvent.scroll(el())
    await nesteBilde()
    expect(el().scrollTop).toBe(320)
    expect(logg.nederst).toBe(false)
  })

  it('settes når lista først kommer (samtalen hentes), og der den sto når den kommer igjen', async () => {
    const { rerender } = render(<Liste numre={[]} klar={false} />)
    rerender(<Liste numre={rekke(1, 20)} klar />)
    expect(el().scrollTop).toBe(600)
    rullTil(320)
    await nesteBilde()
    rerender(<Liste numre={rekke(1, 20)} klar={false} />)
    rerender(<Liste numre={rekke(1, 20)} klar />)
    expect(el().scrollTop).toBe(320)
    expect(logg.nederst).toBe(false)
  })

  it('sier fra om meldingene øverst og nederst i bildet', async () => {
    const lest: Kanter[] = []
    render(<Liste numre={rekke(1, 20)} vedLesing={(k) => void lest.push(k)} />)
    expect(lest.at(-1)).toEqual({ topp: 13, bunn: 20 })
    rullTil(320)
    await nesteBilde()
    expect(lest.at(-1)).toEqual({ topp: 7, bunn: 15 })
  })
})
