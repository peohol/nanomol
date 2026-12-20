import { aksemerker, penYAkse, velgDognsteg } from './figurakser'
import { ratioEtter, type BeUrinProfilsammenligning, type BeUrinRolle } from './beUrinProfiler'

/**
 * Tallgrunnlaget for figuren i fortolkningen av benzoylekgonin i urin:
 * profilene som prosentvis endring fra forrige prøve, 100 · (R − 1), fra 0 %
 * ved dag 0 til tersklene ved d, og denne prøven ved d. Tersklene i enden er
 * nøyaktig motorens, så figuren og vurderingen leser det samme.
 */

/** Punkter per profil. */
const OPPLOSNING = 160

export interface BeUrinKurvespor<R = BeUrinRolle> {
  navn: string
  rolle: R
  punkter: { dag: number; prosent: number }[]
}

export interface BeUrinGraf<R = BeUrinRolle> {
  xMaks: number
  xSteg: number
  yTopp: number
  yBunn: number
  ySteg: number
  /** Merkene på aksene, fra {@link aksemerker}. */
  xMerker: number[]
  yMerker: number[]
  kurver: BeUrinKurvespor<R>[]
}

/** Prosentvis endring for en ratio: 100 · (R − 1). */
export const prosentFor = (ratio: number): number => (ratio - 1) * 100

/** Punktene for én profil over `dager` døgn: 0 % ved dag 0 og motorens terskel ved d. */
function punkterFor(dager: number, terskel: number, ratio: (dag: number) => number) {
  const punkter = []
  for (let n = 0; n <= OPPLOSNING; n++) {
    const dag = (dager * n) / OPPLOSNING
    punkter.push({ dag, prosent: prosentFor(n === 0 ? 1 : n === OPPLOSNING ? terskel : ratio(dag)) })
  }
  return punkter
}

/**
 * Aksene for sporene og punktene til denne prøven, eller `null` når figuren
 * ikke kan tegnes: en verdi som ikke er endelig, eller en akse som ikke kan
 * representeres (toppen rundes opp utenfor flyttallene ved en svært stor
 * endring). Vurderingen og beregningen gjelder likevel.
 */
function grafFor<R>(dager: number, spor: BeUrinKurvespor<R>[], denne: readonly number[]): BeUrinGraf<R> | null {
  const alle = [...spor.flatMap((k) => k.punkter.map((p) => p.prosent)), ...denne]
  if (!alle.every(Number.isFinite)) return null
  const y = penYAkse(Math.min(...alle), Math.max(0, ...alle))
  const xSteg = velgDognsteg(dager)
  const xMerker = aksemerker(0, dager, xSteg)
  const yMerker = aksemerker(y.yBunn, y.yTopp, y.ySteg)
  if (!xMerker || !yMerker || !Number.isFinite(y.yTopp - y.yBunn)) return null
  return { xMaks: dager, xSteg, ...y, xMerker, yMerker, kurver: spor }
}

/**
 * Figuren med alle fem profilene, med navnene de har i denne
 * sammenligningen. Bare for d ≥ 1. `null` når figuren ikke kan tegnes
 * ({@link grafFor}).
 */
export function byggProfilgraf(
  s: BeUrinProfilsammenligning,
  navn: Record<BeUrinRolle, string>,
  denne: readonly number[],
): BeUrinGraf<BeUrinRolle> | null {
  const spor = s.profiler.map((p) => ({
    navn: navn[p.rolle],
    rolle: p.rolle,
    punkter: punkterFor(s.dager, p.terskel, (dag) => ratioEtter(p, s.fra, dag)),
  }))
  return grafFor(s.dager, spor, denne)
}
