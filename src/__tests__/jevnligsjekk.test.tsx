// @vitest-environment jsdom
/**
 * Den jevnlige sjekken (`useJevnligSjekk`, #504): ved oppstart, når fanen
 * blir synlig igjen eller får fokus, og jevnlig. Et fanebytte, der nettleseren
 * sender både `visibilitychange` og `focus`, gir én sjekk. Statussjekken
 * (`useStatussjekk`, #1076) har en minsteavstand: hendelser tettere enn den
 * etter forrige sjekk gir én sjekk når avstanden er gått. Det som endres
 * sjelden (`useSjeldenSjekk`), sjekkes hver halvtime.
 */
import { renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { SAMME_FANEBYTTE_MS, SJEKK_HVER, SJELDEN_HVER, STATUSAVSTAND_MS, useJevnligSjekk, useSjeldenSjekk, useStatussjekk } from '../hooks/useJevnligSjekk'

beforeEach(() => vi.useFakeTimers())
afterEach(() => {
  settSynlig(true)
  vi.useRealTimers()
})

const synlig = () => document.dispatchEvent(new Event('visibilitychange'))
const fokus = () => window.dispatchEvent(new Event('focus'))
function settSynlig(er: boolean) {
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => (er ? 'visible' : 'hidden') })
}

describe('useJevnligSjekk', () => {
  it('sjekker ved oppstart, og én gang per fanebytte, uansett rekkefølgen på hendelsene', () => {
    const sjekk = vi.fn()
    renderHook(() => useJevnligSjekk(sjekk))
    expect(sjekk).toHaveBeenCalledTimes(1)
    synlig()
    fokus()
    expect(sjekk).toHaveBeenCalledTimes(2)
    vi.advanceTimersByTime(SAMME_FANEBYTTE_MS)
    fokus()
    synlig()
    expect(sjekk).toHaveBeenCalledTimes(3)
  })

  it('sjekker hver gang vinduet får fokus, også rett etter oppstart og rett etter hverandre', () => {
    const sjekk = vi.fn()
    renderHook(() => useJevnligSjekk(sjekk))
    fokus()
    fokus()
    expect(sjekk).toHaveBeenCalledTimes(3)
  })

  it('sjekker ved fokus som kommer lenge etter at fanen ble synlig', () => {
    const sjekk = vi.fn()
    renderHook(() => useJevnligSjekk(sjekk))
    synlig()
    vi.advanceTimersByTime(SAMME_FANEBYTTE_MS)
    fokus()
    expect(sjekk).toHaveBeenCalledTimes(3)
  })

  it('sjekker jevnlig mens fanen er synlig', () => {
    const sjekk = vi.fn()
    renderHook(() => useJevnligSjekk(sjekk, 5000))
    vi.advanceTimersByTime(5000)
    expect(sjekk).toHaveBeenCalledTimes(2)
  })

  it('slutter å sjekke når komponenten forsvinner', () => {
    const sjekk = vi.fn()
    const { unmount } = renderHook(() => useJevnligSjekk(sjekk, 5000))
    unmount()
    vi.advanceTimersByTime(20_000)
    synlig()
    fokus()
    expect(sjekk).toHaveBeenCalledTimes(1)
  })

  it('regner klokka fra forrige sjekk, også en som fokus utløste', () => {
    const sjekk = vi.fn()
    renderHook(() => useJevnligSjekk(sjekk))
    vi.advanceTimersByTime(SJEKK_HVER - 10_000)
    fokus()
    expect(sjekk).toHaveBeenCalledTimes(2)
    vi.advanceTimersByTime(SJEKK_HVER - 1)
    expect(sjekk).toHaveBeenCalledTimes(2)
    vi.advanceTimersByTime(1)
    expect(sjekk).toHaveBeenCalledTimes(3)
  })

  it('sjekker ikke mens fanen er skjult, men med én gang den vises', () => {
    const sjekk = vi.fn()
    renderHook(() => useJevnligSjekk(sjekk))
    settSynlig(false)
    synlig()
    vi.advanceTimersByTime(3 * SJEKK_HVER)
    expect(sjekk).toHaveBeenCalledTimes(1)
    settSynlig(true)
    synlig()
    expect(sjekk).toHaveBeenCalledTimes(2)
  })
})

describe('useStatussjekk', () => {
  it('sjekker ved oppstart og jevnlig, og med én gang ved et fanebytte når forrige sjekk er eldre enn minsteavstanden', () => {
    const sjekk = vi.fn()
    renderHook(() => useStatussjekk(sjekk))
    expect(sjekk).toHaveBeenCalledTimes(1)
    vi.advanceTimersByTime(STATUSAVSTAND_MS)
    synlig()
    fokus()
    expect(sjekk).toHaveBeenCalledTimes(2)
    vi.advanceTimersByTime(STATUSAVSTAND_MS)
    fokus()
    expect(sjekk).toHaveBeenCalledTimes(3)
    vi.advanceTimersByTime(SJEKK_HVER)
    expect(sjekk).toHaveBeenCalledTimes(4)
  })

  it('gir én sjekk når avstanden er gått, for flere fokus og fanebytter tettere enn minsteavstanden etter forrige sjekk', () => {
    const sjekk = vi.fn()
    renderHook(() => useStatussjekk(sjekk))
    // Rett etter oppstart, og rett etter hverandre.
    fokus()
    vi.advanceTimersByTime(SAMME_FANEBYTTE_MS)
    fokus()
    vi.advanceTimersByTime(10_000)
    synlig()
    fokus()
    expect(sjekk).toHaveBeenCalledTimes(1)
    vi.advanceTimersByTime(STATUSAVSTAND_MS - SAMME_FANEBYTTE_MS - 10_000 - 1)
    expect(sjekk).toHaveBeenCalledTimes(1)
    vi.advanceTimersByTime(1)
    expect(sjekk).toHaveBeenCalledTimes(2)
    // Den utsatte sjekken er den ene: ingen flere før klokka.
    vi.advanceTimersByTime(SJEKK_HVER - 1)
    expect(sjekk).toHaveBeenCalledTimes(2)
    vi.advanceTimersByTime(1)
    expect(sjekk).toHaveBeenCalledTimes(3)
  })

  it('lar den utsatte sjekken være når fanen er skjult igjen, og sjekker når den vises', () => {
    const sjekk = vi.fn()
    renderHook(() => useStatussjekk(sjekk))
    fokus()
    settSynlig(false)
    synlig()
    vi.advanceTimersByTime(STATUSAVSTAND_MS)
    expect(sjekk).toHaveBeenCalledTimes(1)
    settSynlig(true)
    synlig()
    fokus()
    expect(sjekk).toHaveBeenCalledTimes(2)
  })

})

describe('useSjeldenSjekk', () => {
  it('sjekker ved oppstart og hver halvtime, og ikke ved fokus eller fanebytte imens', () => {
    const sjekk = vi.fn()
    renderHook(() => useSjeldenSjekk(sjekk))
    expect(sjekk).toHaveBeenCalledTimes(1)
    vi.advanceTimersByTime(10 * 60_000)
    fokus()
    vi.advanceTimersByTime(10 * 60_000)
    synlig()
    fokus()
    expect(sjekk).toHaveBeenCalledTimes(1)
    vi.advanceTimersByTime(SJELDEN_HVER - 20 * 60_000)
    expect(sjekk).toHaveBeenCalledTimes(2)
  })

  it('sjekker med én gang fanen vises når den har vært skjult i mer enn en halvtime', () => {
    const sjekk = vi.fn()
    renderHook(() => useSjeldenSjekk(sjekk))
    settSynlig(false)
    synlig()
    vi.advanceTimersByTime(SJELDEN_HVER + 1)
    expect(sjekk).toHaveBeenCalledTimes(1)
    settSynlig(true)
    synlig()
    fokus()
    expect(sjekk).toHaveBeenCalledTimes(2)
  })
})
