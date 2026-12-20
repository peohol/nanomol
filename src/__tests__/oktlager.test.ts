/**
 * Lageret i minnet for legemiddeldataene fagsidene viser
 * (`src/legemiddeldata/oktlager.ts`): det samme svaret brukes igjen en kort
 * stund, feil lagres ikke, og leseren appen ellers bruker, er uendret.
 */
import { describe, expect, it, vi } from 'vitest'
import { TOMME_SIDEINTERAKSJONER, TOMT_UTVALG, type Legemiddelleser } from '../legemiddeldata/lesing'
import { husket, medOktlager, OKTLAGER_LEVETID_MS, OKTLAGER_MAKS } from '../legemiddeldata/oktlager'

describe('husket', () => {
  it('gir det samme svaret igjen for de samme ID-ene, til levetiden er ute', async () => {
    let tid = 0
    const les = vi.fn(async (ider: readonly string[]) => ({ ider: [...ider] }))
    const lest = husket(les, { na: () => tid })
    const forst = await lest(['A', 'B'])
    tid = OKTLAGER_LEVETID_MS - 1
    expect(await lest(['A', 'B'])).toBe(forst)
    expect(les).toHaveBeenCalledTimes(1)
    // Andre ID-er, eller en annen rekkefølge, er et annet kall.
    await lest(['B', 'A'])
    await lest(['A'])
    expect(les).toHaveBeenCalledTimes(3)
    // Levetiden regnes fra da det ble bedt om svaret, ikke fra siste bruk.
    tid = OKTLAGER_LEVETID_MS
    const nytt = await lest(['A', 'B'])
    expect(nytt).not.toBe(forst)
    expect(nytt).toEqual(forst)
    expect(les).toHaveBeenCalledTimes(4)
  })

  it('spør bare én gang når to ber om det samme samtidig', async () => {
    const les = vi.fn(async () => ({}))
    const lest = husket(les)
    const [a, b] = await Promise.all([lest(['A']), lest(['A'])])
    expect(a).toBe(b)
    expect(les).toHaveBeenCalledTimes(1)
  })

  it('lagrer ikke en feil', async () => {
    const les = vi.fn<(ider: readonly string[]) => Promise<string>>()
    les.mockRejectedValueOnce(new Error('Nettverksfeil')).mockResolvedValue('svar')
    const lest = husket(les)
    await expect(lest(['A'])).rejects.toThrow('Nettverksfeil')
    expect(await lest(['A'])).toBe('svar')
    expect(await lest(['A'])).toBe('svar')
    expect(les).toHaveBeenCalledTimes(2)
  })

  it('holder et begrenset antall svar, og slipper det eldste først', async () => {
    const les = vi.fn(async (ider: readonly string[]) => ider[0])
    const lest = husket(les)
    for (let i = 0; i <= OKTLAGER_MAKS; i += 1) await lest([`ID_${i}`])
    expect(les).toHaveBeenCalledTimes(OKTLAGER_MAKS + 1)
    // Det nyeste står, det første er ute.
    await lest([`ID_${OKTLAGER_MAKS}`])
    await lest(['ID_1'])
    expect(les).toHaveBeenCalledTimes(OKTLAGER_MAKS + 1)
    await lest(['ID_0'])
    expect(les).toHaveBeenCalledTimes(OKTLAGER_MAKS + 2)
  })

  it('rydder bort svar som er for gamle, når det leses noe nytt', async () => {
    let tid = 0
    const les = vi.fn(async (ider: readonly string[]) => ider[0])
    const lest = husket(les, { na: () => tid })
    await lest(['A'])
    await lest(['B'])
    tid = OKTLAGER_LEVETID_MS - 1
    await lest(['C'])
    expect(lest.antall).toBe(3)
    // A og B er for gamle nå; C er fortsatt ferskt og står.
    tid = OKTLAGER_LEVETID_MS
    await lest(['D'])
    expect(lest.antall).toBe(2)
    await lest(['C'])
    expect(les).toHaveBeenCalledTimes(4)
    // Et svar som leses på nytt, stiller seg bakerst og ryddes ikke før sin tid.
    await lest(['A'])
    tid = 2 * OKTLAGER_LEVETID_MS - 1
    await lest(['E'])
    expect(lest.antall).toBe(3)
    await lest(['A'])
    expect(les).toHaveBeenCalledTimes(6)
  })
})

describe('medOktlager', () => {
  const leser = (): Legemiddelleser => ({
    les: vi.fn(async () => TOMT_UTVALG),
    sok: vi.fn(async () => []),
    interaksjoner: vi.fn(async () => TOMME_SIDEINTERAKSJONER),
  })

  it('gir samme lager for samme leser, og lar leseren selv være som den var', async () => {
    const a = leser()
    const lager = medOktlager(a)
    expect(medOktlager(a)).toBe(lager)
    expect(medOktlager(leser())).not.toBe(lager)
    expect(medOktlager(undefined)).toBeUndefined()

    await lager.les(['A'])
    await lager.les(['A'])
    await lager.interaksjoner(['A'])
    await lager.interaksjoner(['A'])
    expect(a.les).toHaveBeenCalledTimes(1)
    expect(a.interaksjoner).toHaveBeenCalledTimes(1)
    // Verktøyene bruker leseren direkte, og leser FEST på nytt hver gang.
    await a.les(['A'])
    expect(a.les).toHaveBeenCalledTimes(2)
  })
})
