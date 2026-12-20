/**
 * Delene testene fordeles på i CI (`docs/testing.md`): hvor mange, og hvilke
 * testfiler hver del får.
 *
 * Ventetiden på en kjøring er tiden til den tregeste delen. Delene fylles
 * derfor etter hvor lenge hver testfil tar (`testvarigheter.json`, fra den
 * nattlige kjøringen), ikke etter antall filer. Hver testfil havner i nøyaktig
 * én del: fordelingen er en ren funksjon av fillisten, varighetene og antallet
 * deler, og alle delene i en kjøring regner på samme commit.
 */
import type { TestSequencer, TestSpecification, Vitest } from 'vitest/node'
import { relative, sep } from 'node:path'
import varigheter from './testvarigheter.json'

/** Delene hele testbatteriet fordeles på, i CI og i den nattlige kjøringen. */
export const DELER_FOR_ALLE = 6
/** Et utvalg får én del per så mange testfiler, men aldri flere enn `HOYST_DELER_FOR_UTVALG`. */
export const FILER_PER_DEL = 20
export const HOYST_DELER_FOR_UTVALG = 4

/** Antallet deler for en kjøring av alle testene, eller av et utvalg med `antallFiler` testfiler. */
export function antallDeler(tester: 'alle' | 'utvalg' | 'ingen', antallFiler: number): number {
  if (tester === 'alle') return DELER_FOR_ALLE
  return Math.min(HOYST_DELER_FOR_UTVALG, Math.max(1, Math.ceil(antallFiler / FILER_PER_DEL)))
}

/** Delene slik jobbmatrisen og `vitest --shard` navngir dem: `1/6`, `2/6` … */
export const delnavn = (antall: number): string[] => Array.from({ length: antall }, (_, i) => `${i + 1}/${antall}`)

/** Sekundene hver testfil tok sist de ble målt, med stien fra roten av repoet. */
export const TESTVARIGHETER: Readonly<Record<string, number>> = varigheter

/** Det en testfil koster utenom testene selv (oppstart, import), så de mange korte filene også fordeles jevnt. */
const OPPSTART = 1

const median = (tall: readonly number[]): number => {
  if (tall.length === 0) return 0
  const ordnet = [...tall].sort((a, b) => a - b)
  const midt = Math.floor(ordnet.length / 2)
  return ordnet.length % 2 ? ordnet[midt]! : (ordnet[midt - 1]! + ordnet[midt]!) / 2
}

/**
 * Fordeler testfilene på `antall` deler med mest mulig lik samlet varighet:
 * de lengste først, hver til den delen som har minst fra før. En fil uten
 * målt varighet får medianen. Rekkefølgen filene kommer i, betyr ingenting.
 */
export function fordel(filer: readonly string[], antall: number, varighet: Readonly<Record<string, number>> = TESTVARIGHETER): string[][] {
  if (!Number.isInteger(antall) || antall < 1) throw new Error(`Ugyldig antall deler: ${antall}`)
  const ukjent = median(Object.values(varighet))
  const vekt = (fil: string) => (varighet[fil] ?? ukjent) + OPPSTART
  const deler = Array.from({ length: antall }, () => ({ filer: [] as string[], sum: 0 }))
  const ordnet = [...new Set(filer)].sort((a, b) => vekt(b) - vekt(a) || (a < b ? -1 : 1))
  for (const fil of ordnet) {
    const minst = deler.reduce((valgt, del) => (del.sum < valgt.sum ? del : valgt))
    minst.filer.push(fil)
    minst.sum += vekt(fil)
  }
  return deler.map((del) => del.filer.sort())
}

/**
 * Vitests fordeling på deler (`--shard=<del>/<antall>`), byttet fra antall
 * filer til varighet. Vitest finner testfilene og tar filtrene fra
 * kommandolinjen først, så et utvalg fordeles på samme måte. Rekkefølgen
 * testfilene kjøres i, er Vitests egen.
 */
export class Varighetsdeler implements TestSequencer {
  constructor(private readonly ctx: Vitest) {}

  async shard(filer: TestSpecification[]): Promise<TestSpecification[]> {
    const { index, count } = this.ctx.config.shard!
    const sti = (spec: TestSpecification) => relative(this.ctx.config.root, spec.moduleId).split(sep).join('/')
    const del = new Set(fordel(filer.map(sti), count)[index - 1])
    return filer.filter((spec) => del.has(sti(spec)))
  }

  async sort(filer: TestSpecification[]): Promise<TestSpecification[]> {
    // Hentes først her, så Vite-oppsettet ikke laster Vitest når appen bygges.
    const { BaseSequencer } = await import('vitest/node')
    return new BaseSequencer(this.ctx).sort(filer)
  }
}
