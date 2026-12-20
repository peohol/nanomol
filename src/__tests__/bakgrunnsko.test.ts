// @vitest-environment jsdom
/**
 * Køen for bakgrunnshenting (`bakgrunnsko.ts`, #1076): ett om gangen, det
 * neste når det foran har fått svar, feilet eller fristen er ute, og med én
 * gang når ingenting står foran.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { iTur, KOFRIST_MS } from '../hooks/bakgrunnsko'

beforeEach(() => vi.useFakeTimers())
afterEach(async () => {
  await vi.advanceTimersByTimeAsync(KOFRIST_MS * 4)
  vi.useRealTimers()
})

/** En henting som svarer når testen sier det. */
function henting() {
  let ok!: () => void
  let feil!: () => void
  const hent = vi.fn(() => new Promise<void>((a, b) => ((ok = a), (feil = () => b(new Error('nei'))))))
  return { hent, ok: () => ok(), feil: () => feil() }
}

describe('køen for bakgrunnshenting', () => {
  it('starter med én gang når ingenting står foran, og ellers etter det foran', async () => {
    const a = henting()
    const b = henting()
    const c = henting()
    void iTur(a.hent)
    expect(a.hent).toHaveBeenCalledTimes(1)
    void iTur(b.hent)
    void iTur(c.hent)
    await vi.advanceTimersByTimeAsync(0)
    expect(b.hent).not.toHaveBeenCalled()
    a.ok()
    await vi.advanceTimersByTimeAsync(0)
    expect(b.hent).toHaveBeenCalledTimes(1)
    expect(c.hent).not.toHaveBeenCalled()
    b.feil()
    await vi.advanceTimersByTimeAsync(0)
    expect(c.hent).toHaveBeenCalledTimes(1)
    c.ok()
    await vi.advanceTimersByTimeAsync(0)
    // Tom igjen: neste starter med én gang.
    const d = vi.fn()
    void iTur(d)
    expect(d).toHaveBeenCalledTimes(1)
  })

  it('venter høyst fristen på en henting som ikke svarer', async () => {
    const a = henting()
    const b = vi.fn()
    void iTur(a.hent)
    void iTur(b)
    await vi.advanceTimersByTimeAsync(KOFRIST_MS - 1)
    expect(b).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1)
    expect(b).toHaveBeenCalledTimes(1)
  })

  it('går videre når en henting kaster med én gang', async () => {
    const b = vi.fn()
    void iTur(() => {
      throw new Error('nei')
    })
    void iTur(b)
    await vi.advanceTimersByTimeAsync(0)
    expect(b).toHaveBeenCalledTimes(1)
  })
})
