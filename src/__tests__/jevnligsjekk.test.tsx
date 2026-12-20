// @vitest-environment jsdom
/**
 * Den jevnlige sjekken (`useJevnligSjekk`, #504): ved oppstart, når fanen
 * blir synlig igjen eller får fokus, og jevnlig. Et fanebytte, der nettleseren
 * sender både `visibilitychange` og `focus`, gir én sjekk. Statusrunden
 * (#1076) har sin egen test (`statussjekk.test.tsx`).
 */
import { renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { SAMME_FANEBYTTE_MS, SJEKK_HVER, SJELDEN_HVER, useJevnligSjekk } from '../hooks/useJevnligSjekk'

beforeEach(() => {
  vi.useFakeTimers()
  // Klokka begynner på nytt i hver test; det gjør også «sist brukt».
  bruk()
})
afterEach(() => {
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

describe('useJevnligSjekk i en fane ingen rører', () => {
  it('sjekker hvert femte minutt uansett', () => {
    const sjekk = vi.fn()
    renderHook(() => useJevnligSjekk(sjekk))
    vi.advanceTimersByTime(SJELDEN_HVER)
    expect(sjekk).toHaveBeenCalledTimes(1 + SJELDEN_HVER / SJEKK_HVER)
  })
})
