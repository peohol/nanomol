/**
 * Det felles minnet for profilkortene (#530): navnene hentes etter id, i
 * biter, også når den innloggede kan se mer enn 1 000 profiler, og de samme
 * hentes ikke på nytt mens de er ferske. Bare syntetiske personer.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Profilkort } from '@delt/profil'

const kort = (n: number): Profilkort => ({
  id: `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`,
  username: `p${n}`,
  first_name: `Person${n}`,
  last_name: 'Syntetisk',
  avatar_path: null,
  updated_at: '2026-12-01T00:00:00Z',
  stilling_id: null,
})

/** 5 000 synlige profiler, som i ytelseskontrollen (K9). */
const ALLE = Array.from({ length: 5_000 }, (_, i) => kort(i))
const ETTER_ID = new Map(ALLE.map((k) => [k.id, k]))
const hentProfilkortFor = vi.fn(async (ider: readonly string[]) => ider.flatMap((id) => ETTER_ID.get(id) ?? []))
vi.mock('../auth/api', () => ({ hentProfilkortFor }))

const { beOmProfilkort, glemProfilkort, kjentProfilkort, HUSKES_MS, IDER_PER_KALL, SAMLES_MS } = await import('../auth/profilkort')
const { meldOktskifte } = await import('../auth/oktskifte')

/** Lar køen sendes og svarene komme. */
async function ferdig(): Promise<void> {
  await vi.advanceTimersByTimeAsync(SAMLES_MS)
  await vi.runAllTimersAsync()
}

beforeEach(() => {
  vi.useFakeTimers()
  glemProfilkort()
  hentProfilkortFor.mockClear()
})
afterEach(() => vi.useRealTimers())

describe('profilkortene etter id', () => {
  it('finner alle navnene også med mer enn 1 000 synlige profiler, i biter', async () => {
    const ider = ALLE.slice(0, 1_500).map((k) => k.id)
    beOmProfilkort(ider)
    await ferdig()
    expect(ider.every((id) => kjentProfilkort(id)?.id === id)).toBe(true)
    expect(hentProfilkortFor).toHaveBeenCalledTimes(Math.ceil(1_500 / IDER_PER_KALL))
    for (const [bit] of hentProfilkortFor.mock.calls) expect(bit.length).toBeLessThanOrEqual(IDER_PER_KALL)
  })

  it('samler det som bes om nesten samtidig, i ett kall, og spør ikke om dem som er ferske eller underveis', async () => {
    beOmProfilkort([ALLE[1]!.id])
    beOmProfilkort([ALLE[2]!.id, ALLE[1]!.id])
    await vi.advanceTimersByTimeAsync(SAMLES_MS)
    beOmProfilkort([ALLE[2]!.id])
    await vi.runAllTimersAsync()
    expect(hentProfilkortFor.mock.calls).toEqual([[[ALLE[1]!.id, ALLE[2]!.id]]])
    beOmProfilkort([ALLE[1]!.id, ALLE[2]!.id])
    await ferdig()
    expect(hentProfilkortFor).toHaveBeenCalledTimes(1)
  })

  it('henter et kort på nytt når det ikke lenger er ferskt, og viser det gamle imens', async () => {
    beOmProfilkort([ALLE[3]!.id])
    await ferdig()
    vi.setSystemTime(Date.now() + HUSKES_MS)
    beOmProfilkort([ALLE[3]!.id])
    expect(kjentProfilkort(ALLE[3]!.id)?.id).toBe(ALLE[3]!.id)
    await ferdig()
    expect(hentProfilkortFor).toHaveBeenCalledTimes(2)
  })

  it('husker en person den innloggede ikke får se, som ukjent, og en feil ikke', async () => {
    const usynlig = '00000000-0000-4000-8000-999999999999'
    beOmProfilkort([usynlig])
    await ferdig()
    expect(kjentProfilkort(usynlig)).toBeNull()
    hentProfilkortFor.mockRejectedValueOnce(new Error('nett'))
    beOmProfilkort([ALLE[4]!.id])
    await ferdig()
    expect(kjentProfilkort(ALLE[4]!.id)).toBeUndefined()
    beOmProfilkort([ALLE[4]!.id])
    await ferdig()
    expect(kjentProfilkort(ALLE[4]!.id)?.id).toBe(ALLE[4]!.id)
  })

  it('glemmer kortene når kontoen skifter, og forkaster svar til den forrige', async () => {
    beOmProfilkort([ALLE[5]!.id])
    await ferdig()
    beOmProfilkort([ALLE[6]!.id])
    await vi.advanceTimersByTimeAsync(SAMLES_MS - 1)
    meldOktskifte()
    await ferdig()
    expect(kjentProfilkort(ALLE[5]!.id)).toBeUndefined()
    expect(kjentProfilkort(ALLE[6]!.id)).toBeUndefined()
    // Et svar som var underveis da kontoen skiftet, legges ikke i minnet.
    let svar: (k: Profilkort[]) => void = () => undefined
    hentProfilkortFor.mockImplementationOnce(() => new Promise((r) => (svar = r)))
    beOmProfilkort([ALLE[7]!.id])
    await vi.advanceTimersByTimeAsync(SAMLES_MS)
    meldOktskifte()
    svar([ALLE[7]!])
    await vi.runAllTimersAsync()
    expect(kjentProfilkort(ALLE[7]!.id)).toBeUndefined()
  })
})
