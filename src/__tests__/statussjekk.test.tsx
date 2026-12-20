// @vitest-environment jsdom
/**
 * Statusrunden (`useStatussjekk`, #1076): deltakerne sjekker med én gang de
 * kommer til, og siden på en felles klokke. Hvert femte minutt mens fanen
 * brukes, hver halvtime mens den står urørt (og med én gang den røres), og
 * ved fokus og synlighet høyst én gang i minuttet. I runden spør de én om
 * gangen.
 */
import { cleanup, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { SAMME_FANEBYTTE_MS, SJEKK_HVER, SJELDEN_HVER, STATUSAVSTAND_MS } from '../hooks/useJevnligSjekk'
import { KOFRIST_MS } from '../hooks/bakgrunnsko'
import { useStatussjekk } from '../hooks/useStatussjekk'

beforeEach(() => {
  vi.useFakeTimers()
  // Klokka begynner på nytt i hver test; det gjør også «sist brukt».
  bruk()
})
afterEach(async () => {
  // Runden er felles for alle deltakerne: de meldes av, og en runde som går, får gå ut.
  cleanup()
  await gaa(KOFRIST_MS)
  settSynlig(true)
  vi.useRealTimers()
})

const synlig = () => document.dispatchEvent(new Event('visibilitychange'))
const fokus = () => window.dispatchEvent(new Event('focus'))
/** Brukeren rører fanen: en bevegelse med pekeren, om ikke annet er sagt. */
const bruk = (hendelse = 'pointermove') => window.dispatchEvent(new Event(hendelse))
function settSynlig(er: boolean) {
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => (er ? 'visible' : 'hidden') })
}
/** Tiden går, og svarene som er kommet imens, tas imot. */
const gaa = (ms: number) => vi.advanceTimersByTimeAsync(ms)
/** Svarene som alt er kommet, tas imot. */
const svar = () => gaa(0)

describe('useStatussjekk', () => {
  it('sjekker ved oppstart og jevnlig, og med én gang ved et fanebytte når forrige sjekk er eldre enn minsteavstanden', async () => {
    const sjekk = vi.fn()
    renderHook(() => useStatussjekk(sjekk))
    expect(sjekk).toHaveBeenCalledTimes(1)
    await gaa(STATUSAVSTAND_MS)
    synlig()
    fokus()
    await svar()
    expect(sjekk).toHaveBeenCalledTimes(2)
    await gaa(STATUSAVSTAND_MS)
    fokus()
    await svar()
    expect(sjekk).toHaveBeenCalledTimes(3)
    // Og videre hvert femte minutt så lenge fanen brukes.
    for (let n = 4; n <= 7; n++) {
      await gaa(SJEKK_HVER / 2)
      bruk()
      await svar()
      await gaa(SJEKK_HVER / 2)
      expect(sjekk).toHaveBeenCalledTimes(n)
    }
  })

  it('gir én sjekk når avstanden er gått, for flere fokus og fanebytter tettere enn minsteavstanden etter forrige sjekk', async () => {
    const sjekk = vi.fn()
    renderHook(() => useStatussjekk(sjekk))
    // Rett etter oppstart, og rett etter hverandre.
    fokus()
    await svar()
    await gaa(SAMME_FANEBYTTE_MS)
    fokus()
    await svar()
    await gaa(10_000)
    synlig()
    fokus()
    await svar()
    expect(sjekk).toHaveBeenCalledTimes(1)
    await gaa(STATUSAVSTAND_MS - SAMME_FANEBYTTE_MS - 10_000 - 1)
    expect(sjekk).toHaveBeenCalledTimes(1)
    await gaa(1)
    expect(sjekk).toHaveBeenCalledTimes(2)
    // Den utsatte sjekken er den ene: ingen flere før klokka.
    await gaa(1000)
    bruk()
    await svar()
    await gaa(SJEKK_HVER - 1000 - 1)
    expect(sjekk).toHaveBeenCalledTimes(2)
    await gaa(1)
    expect(sjekk).toHaveBeenCalledTimes(3)
  })

  it('lar den utsatte sjekken være når fanen er skjult igjen, og sjekker når den vises', async () => {
    const sjekk = vi.fn()
    renderHook(() => useStatussjekk(sjekk))
    fokus()
    await svar()
    settSynlig(false)
    synlig()
    await svar()
    await gaa(STATUSAVSTAND_MS)
    expect(sjekk).toHaveBeenCalledTimes(1)
    settSynlig(true)
    synlig()
    fokus()
    await svar()
    expect(sjekk).toHaveBeenCalledTimes(2)
  })

})

describe('useStatussjekk i en fane ingen rører', () => {
  it('hopper over klokka, og sjekker først når det er gått en halvtime siden forrige sjekk', async () => {
    const sjekk = vi.fn()
    renderHook(() => useStatussjekk(sjekk))
    await gaa(SJELDEN_HVER - 1)
    expect(sjekk).toHaveBeenCalledTimes(1)
    await gaa(1)
    expect(sjekk).toHaveBeenCalledTimes(2)
    await gaa(SJELDEN_HVER)
    expect(sjekk).toHaveBeenCalledTimes(3)
  })

  it.each(['pointermove', 'pointerdown', 'keydown', 'wheel', 'scroll'])('tar igjen sjekken med én gang fanen brukes (%s), og fortsetter i vanlig takt', async (hendelse) => {
    const sjekk = vi.fn()
    renderHook(() => useStatussjekk(sjekk))
    await gaa(SJEKK_HVER + 90_000)
    expect(sjekk).toHaveBeenCalledTimes(1)
    bruk(hendelse)
    await svar()
    expect(sjekk).toHaveBeenCalledTimes(2)
    // Flere bevegelser gir ikke flere sjekker.
    await gaa(1000)
    bruk(hendelse)
    await svar()
    await gaa(SJEKK_HVER - 1000 - 1)
    expect(sjekk).toHaveBeenCalledTimes(2)
    await gaa(1)
    expect(sjekk).toHaveBeenCalledTimes(3)
    // Urørt igjen: neste sjekk er en halvtime etter den forrige.
    await gaa(SJELDEN_HVER - 1)
    expect(sjekk).toHaveBeenCalledTimes(3)
    await gaa(1)
    expect(sjekk).toHaveBeenCalledTimes(4)
  })

  it('sjekker ikke ved bruk når ingen sjekk er hoppet over', async () => {
    const sjekk = vi.fn()
    renderHook(() => useStatussjekk(sjekk))
    await gaa(SJEKK_HVER - 1)
    bruk()
    await svar()
    expect(sjekk).toHaveBeenCalledTimes(1)
    await gaa(1)
    expect(sjekk).toHaveBeenCalledTimes(2)
  })

  it('gir én sjekk når et trykk både er bruk og gir vinduet fokus', async () => {
    const sjekk = vi.fn()
    renderHook(() => useStatussjekk(sjekk))
    await gaa(SJEKK_HVER + 90_000)
    bruk('pointerdown')
    fokus()
    await svar()
    expect(sjekk).toHaveBeenCalledTimes(2)
    // Fokuset legger heller ikke en ekstra sjekk etter minsteavstanden.
    await gaa(SJEKK_HVER - 1)
    expect(sjekk).toHaveBeenCalledTimes(2)
  })

  it('sjekker med én gang vinduet får fokus, og venter igjen når fanen ikke røres etterpå', async () => {
    const sjekk = vi.fn()
    renderHook(() => useStatussjekk(sjekk))
    await gaa(SJEKK_HVER + 90_000)
    fokus()
    await svar()
    expect(sjekk).toHaveBeenCalledTimes(2)
    await gaa(SJELDEN_HVER - 1)
    expect(sjekk).toHaveBeenCalledTimes(2)
    await gaa(1)
    expect(sjekk).toHaveBeenCalledTimes(3)
  })

  it('venter ikke på bruk etter at komponenten er borte', async () => {
    const sjekk = vi.fn()
    const { unmount } = renderHook(() => useStatussjekk(sjekk))
    await gaa(SJEKK_HVER + 90_000)
    unmount()
    await svar()
    bruk()
    await svar()
    expect(sjekk).toHaveBeenCalledTimes(1)
  })

})


describe('statusrunden med flere deltakere', () => {
  /** En deltaker som svarer når testen sier det. */
  function deltaker() {
    const svarer: Array<{ ok: () => void; feil: () => void }> = []
    const sjekk = vi.fn(() => new Promise<void>((ok, feil) => svarer.push({ ok, feil: () => feil(new Error('nei')) })))
    return { sjekk, svarer }
  }
  /** Tre deltakere som har fått svar på den første sjekken sin. */
  async function tre() {
    const alle = [deltaker(), deltaker(), deltaker()]
    for (const d of alle) renderHook(() => useStatussjekk(d.sjekk))
    // Den første sjekken går med én gang for hver av dem, samtidig.
    expect(alle.map((d) => d.sjekk.mock.calls.length)).toEqual([1, 1, 1])
    for (const d of alle) d.svarer[0]!.ok()
    await svar()
    return alle
  }
  const kalt = (alle: Array<{ sjekk: { mock: { calls: unknown[] } } }>) => alle.map((d) => d.sjekk.mock.calls.length)

  it('spør én om gangen: den neste går når den forrige har fått svar', async () => {
    const alle = await tre()
    await gaa(STATUSAVSTAND_MS)
    fokus()
    await svar()
    expect(kalt(alle)).toEqual([2, 1, 1])
    alle[0]!.svarer[1]!.ok()
    await svar()
    expect(kalt(alle)).toEqual([2, 2, 1])
    alle[1]!.svarer[1]!.ok()
    await svar()
    expect(kalt(alle)).toEqual([2, 2, 2])
  })

  it('går videre når en deltaker feiler, og når en ikke svarer innen fristen', async () => {
    const alle = await tre()
    await gaa(STATUSAVSTAND_MS)
    fokus()
    await svar()
    alle[0]!.svarer[1]!.feil()
    await svar()
    expect(kalt(alle)).toEqual([2, 2, 1])
    await gaa(KOFRIST_MS - 1)
    expect(kalt(alle)).toEqual([2, 2, 1])
    await gaa(1)
    expect(kalt(alle)).toEqual([2, 2, 2])
  })

  it('starter ikke en ny runde mens en går', async () => {
    // Sju deltakere som ikke svarer i runden: den varer lenger enn minsteavstanden.
    const alle = Array.from({ length: 7 }, deltaker)
    for (const d of alle) renderHook(() => useStatussjekk(d.sjekk))
    for (const d of alle) d.svarer[0]!.ok()
    await gaa(STATUSAVSTAND_MS)
    fokus()
    await gaa(STATUSAVSTAND_MS + SAMME_FANEBYTTE_MS)
    expect(kalt(alle)).toEqual([2, 2, 2, 2, 2, 2, 2])
    // Brukeren kommer tilbake mens den siste ennå ikke har svart.
    fokus()
    await svar()
    expect(kalt(alle)).toEqual([2, 2, 2, 2, 2, 2, 2])
  })

  it('hopper over en deltaker som er borte når turen kommer, og stopper klokka når den siste er borte', async () => {
    const forste = deltaker()
    const andre = deltaker()
    const a = renderHook(() => useStatussjekk(forste.sjekk))
    const b = renderHook(() => useStatussjekk(andre.sjekk))
    forste.svarer[0]!.ok()
    andre.svarer[0]!.ok()
    await gaa(STATUSAVSTAND_MS)
    fokus()
    await svar()
    b.unmount()
    forste.svarer[1]!.ok()
    await svar()
    expect(andre.sjekk).toHaveBeenCalledTimes(1)
    a.unmount()
    await gaa(SJELDEN_HVER)
    fokus()
    await svar()
    expect(forste.sjekk).toHaveBeenCalledTimes(2)
  })

  it('lar en deltaker som kommer til senere, sjekke med én gang uten å røre klokka', async () => {
    const forste = deltaker()
    renderHook(() => useStatussjekk(forste.sjekk))
    forste.svarer[0]!.ok()
    await gaa(SJEKK_HVER - 1000)
    bruk()
    const sen = deltaker()
    renderHook(() => useStatussjekk(sen.sjekk))
    expect(sen.sjekk).toHaveBeenCalledTimes(1)
    sen.svarer[0]!.ok()
    await gaa(1000)
    // Runden går når klokka til den første er ute, med begge.
    expect(forste.sjekk).toHaveBeenCalledTimes(2)
    forste.svarer[1]!.ok()
    await svar()
    expect(sen.sjekk).toHaveBeenCalledTimes(2)
  })

  it('tar imot en deltaker som ikke gir noe løfte tilbake', async () => {
    const stum = vi.fn()
    const neste = deltaker()
    renderHook(() => useStatussjekk(stum))
    renderHook(() => useStatussjekk(neste.sjekk))
    neste.svarer[0]!.ok()
    await gaa(STATUSAVSTAND_MS)
    fokus()
    await svar()
    expect(stum).toHaveBeenCalledTimes(2)
    expect(neste.sjekk).toHaveBeenCalledTimes(2)
  })
})
