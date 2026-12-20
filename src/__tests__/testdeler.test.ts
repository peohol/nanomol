/**
 * Delene testene fordeles på i CI (`src/drift/kontrollomfang/deler.ts`,
 * `docs/testing.md`): hver testfil kjøres i nøyaktig én del, delene er jevne
 * i varighet, og CI, den nattlige kjøringen og Vitest bruker samme fordeling.
 */
import { readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { TestSpecification, Vitest } from 'vitest/node'
import { describe, expect, it } from 'vitest'
import {
  antallDeler,
  DELER_FOR_ALLE,
  delnavn,
  FILER_PER_DEL,
  fordel,
  HOYST_DELER_FOR_UTVALG,
  TESTVARIGHETER,
  Varighetsdeler,
} from '../drift/kontrollomfang/deler'
import { byggTestgraf } from '../drift/kontrollomfang/testvalg'

const ROT = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
const les = (sti: string) => readFileSync(join(ROT, sti), 'utf8')
const sum = (filer: readonly string[], varighet: Readonly<Record<string, number>>) => filer.reduce((s, f) => s + (varighet[f] ?? 0), 0)

describe('fordelingen etter varighet', () => {
  const varighet = { 'a.test.ts': 100, 'b.test.ts': 60, 'c.test.ts': 50, 'd.test.ts': 40, 'e.test.ts': 30, 'f.test.ts': 20 }
  const filer = Object.keys(varighet)

  it('gir hver testfil til nøyaktig én del, uansett antall deler', () => {
    for (const antall of [1, 2, 3, 4, 6, 9]) {
      const deler = fordel(filer, antall, varighet)
      expect(deler).toHaveLength(antall)
      expect(deler.flat().sort()).toEqual(filer)
    }
    expect(fordel([], 3, varighet)).toEqual([[], [], []])
    expect(() => fordel(filer, 0, varighet)).toThrow(/antall deler/)
  })

  it('fyller delene etter varighet, ikke etter antall filer', () => {
    const deler = fordel(filer, 3, varighet)
    expect(deler).toEqual([['a.test.ts'], ['b.test.ts', 'e.test.ts', 'f.test.ts'], ['c.test.ts', 'd.test.ts']])
    expect(deler.map((d) => sum(d, varighet))).toEqual([100, 110, 90])
  })

  it('er den samme uansett rekkefølgen filene kommer i, og om en fil står to ganger', () => {
    const fasit = fordel(filer, 3, varighet)
    expect(fordel([...filer].reverse(), 3, varighet)).toEqual(fasit)
    expect(fordel(['d.test.ts', 'a.test.ts', 'f.test.ts', 'c.test.ts', 'a.test.ts', 'b.test.ts', 'e.test.ts'], 3, varighet)).toEqual(fasit)
  })

  it('gir en testfil uten målt varighet medianen', () => {
    // Medianen av 100, 60, 50, 40, 30 og 20 er 45: den nye fila veier som en middels fil.
    const deler = fordel([...filer, 'ny.test.ts'], 2, varighet)
    expect(deler.flat().sort()).toEqual([...filer, 'ny.test.ts'].sort())
    const vekt = (del: string[]) => sum(del, { ...varighet, 'ny.test.ts': 45 })
    expect(Math.abs(vekt(deler[0]!) - vekt(deler[1]!))).toBeLessThanOrEqual(15)
  })
})

describe('delene for testene i Nanomol', () => {
  const tester = byggTestgraf(ROT).tester
  const deler = fordel(tester, DELER_FOR_ALLE)

  it('tar med hver testfil nøyaktig én gang', () => {
    expect(tester.length).toBeGreaterThan(500)
    expect(deler).toHaveLength(DELER_FOR_ALLE)
    expect(deler.flat().sort()).toEqual([...tester].sort())
    expect(new Set(deler.flat()).size).toBe(tester.length)
  })

  it('er jevne i samlet varighet', () => {
    const summer = deler.map((d) => sum(d, TESTVARIGHETER))
    expect(Math.max(...summer) / Math.min(...summer)).toBeLessThan(1.1)
  })

  it('har varigheter som sekunder for testfiler, med stien fra roten', () => {
    for (const [fil, sekunder] of Object.entries(TESTVARIGHETER)) {
      expect(fil).toMatch(/^src\/.+\.test\.tsx?$/)
      expect(sekunder).toBeGreaterThanOrEqual(0)
      expect(sekunder).toBeLessThan(1800)
    }
  })
})

describe('antallet deler', () => {
  it('er fast for hele batteriet og følger antallet testfiler for et utvalg', () => {
    expect(antallDeler('alle', 0)).toBe(DELER_FOR_ALLE)
    expect(antallDeler('utvalg', 1)).toBe(1)
    expect(antallDeler('utvalg', FILER_PER_DEL)).toBe(1)
    expect(antallDeler('utvalg', FILER_PER_DEL + 1)).toBe(2)
    expect(antallDeler('utvalg', 1000)).toBe(HOYST_DELER_FOR_UTVALG)
    expect(antallDeler('ingen', 0)).toBe(1)
    expect(delnavn(3)).toEqual(['1/3', '2/3', '3/3'])
  })

  it('er det samme i den nattlige kjøringen som i CI', () => {
    const natt = /^\s*deler: '(\[.*\])'$/m.exec(les('.github/workflows/fullstendig-testkjoring.yml'))
    expect(JSON.parse(natt![1]!)).toEqual(delnavn(DELER_FOR_ALLE))
  })
})

describe('fordelingen Vitest bruker', () => {
  const spec = (fil: string) => ({ moduleId: join(ROT, fil) }) as TestSpecification
  const del = (index: number, count: number, filer: string[]) =>
    new Varighetsdeler({ config: { root: ROT, shard: { index, count } } } as unknown as Vitest)
      .shard(filer.map(spec))
      .then((valgt) => valgt.map((s) => s.moduleId))

  it('er den samme som `fordel`, for hele batteriet og for et utvalg', async () => {
    const tester = byggTestgraf(ROT).tester
    for (const filer of [tester, tester.slice(0, 37)]) {
      const fasit = fordel(filer, 4)
      const valgt = await Promise.all([1, 2, 3, 4].map((i) => del(i, 4, filer)))
      expect(valgt.map((d) => d.map((f) => f.slice(ROT.length + 1)).sort())).toEqual(fasit)
      expect(valgt.flat().sort()).toEqual(filer.map((f) => join(ROT, f)).sort())
    }
  })

  it('er satt i Vite-oppsettet, og arbeidsflyten deler med --shard', () => {
    expect(les('vite.config.ts')).toMatch(/sequence: \{ sequencer: Varighetsdeler \}/)
    expect(les('.github/workflows/tester.yml')).toContain('--shard="$DEL"')
  })

  it('testserveren i CI skriver ikke synkront, og det settes før testene kjøres', () => {
    // Uten dette koster hver «drop database» et kontrollpunkt på disk, og oppryddingen
    // etter fila med flest databaser gikk over fristen på en travel maskin (#1081).
    const flyt = les('.github/workflows/tester.yml')
    const innstilling = flyt.indexOf('alter system set fsync = off')
    expect(innstilling).toBeGreaterThan(-1)
    expect(flyt.indexOf('select pg_reload_conf()')).toBeGreaterThan(innstilling)
    expect(flyt.indexOf('npx vitest run')).toBeGreaterThan(flyt.indexOf('select pg_reload_conf()'))
  })
})
