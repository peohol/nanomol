/**
 * Vercels «Ignored Build Step» for Nanomol (`ignoreCommand` i `vercel.json`,
 * docs/vercel-bygg.md): avgjør om en commit Vercel har fått, skal bygges.
 *
 * - Alt som ikke er en forhåndsvisning (produksjonen fra `main`), bygges.
 * - En forhåndsvisning lages bare når noen skal se på den (Peder 13.12.2026,
 *   #936): når commit-meldingen har {@link FORHANDSVISNINGSMERKE}, eller når
 *   grenen har et mønster som er `true` i `git.deploymentEnabled` (Fags
 *   `fag/forhandsvisning/**`). Grener med `false` når aldri hit; dem stopper
 *   Vercel før skriptet.
 *
 * Vercel kjører skriptet etter kloningen og før installasjonen, så det bruker
 * bare Node selv. Avslutningskoden følger Vercel: 1 = bygg, 0 = stopp. Feiler
 * skriptet, avslutter Node med 1, og commiten bygges.
 */
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

/** Merket i commit-meldingen som bestiller en forhåndsvisning av commiten. */
export const FORHANDSVISNINGSMERKE = '[forhåndsvisning]'

/** Merket, også skrevet uten «å» og med store bokstaver. */
const MERKE = /\[forh(?:å|a)ndsvisning\]/i

/**
 * Om grenen treffer et mønster i `git.deploymentEnabled`, tolket som i
 * minimatch: `*` er alt uten `/`, `**` er alt.
 */
export function treffer(monster, gren) {
  const deler = monster
    .split(/(\*\*|\*)/)
    .map((d) => (d === '**' ? '.*' : d === '*' ? '[^/]*' : d.replace(/[.+?^${}()|[\]\\]/g, '\\$&')))
  return new RegExp(`^${deler.join('')}$`).test(gren)
}

/**
 * Om commiten skal bygges, med grunnen som står i Vercels logg.
 * `miljo` er Vercels systemvariabler, `grenregler` er `git.deploymentEnabled`.
 */
export function skalBygges(miljo, grenregler = {}) {
  if (miljo.VERCEL_ENV !== 'preview') return { bygg: true, grunn: `Bygges: ${miljo.VERCEL_ENV ?? 'ukjent miljø'}, ikke en forhåndsvisning.` }
  const gren = miljo.VERCEL_GIT_COMMIT_REF ?? ''
  const monster = Object.entries(grenregler).find(([m, bygg]) => bygg === true && treffer(m, gren))?.[0]
  if (monster) return { bygg: true, grunn: `Bygges: grenen ${gren} får alltid forhåndsvisning (${monster}).` }
  if (MERKE.test(miljo.VERCEL_GIT_COMMIT_MESSAGE ?? '')) return { bygg: true, grunn: `Bygges: forhåndsvisningen er bestilt med ${FORHANDSVISNINGSMERKE}.` }
  return { bygg: false, grunn: `Stoppet: ingen har bestilt en forhåndsvisning (${FORHANDSVISNINGSMERKE} i commit-meldingen), se docs/vercel-bygg.md.` }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const vercel = JSON.parse(readFileSync(new URL('../vercel.json', import.meta.url), 'utf8'))
  const { bygg, grunn } = skalBygges(process.env, vercel.git?.deploymentEnabled)
  console.log(grunn)
  process.exit(bygg ? 1 : 0)
}
