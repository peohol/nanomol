/**
 * Hvilke grener Vercel bygger automatisk (`docs/vercel-bygg.md`).
 *
 * Normalen er PR-only: `main` bygges og går til produksjonen, og en annen gren
 * får en forhåndsvisning bare når den har en åpen PR. Det står i Vercels
 * prosjektinnstilling (Ignored Build Step = «Only build previews for pull
 * requests»), ikke her.
 *
 * Her står unntakene, som gjelder også med en åpen PR: grenene maskinene og
 * Nanomol Fag skriver på, bygges aldri automatisk. Køen, kuratorjobbene og
 * kurateringen kjører i GitHub Actions og i databasen, så ingen av dem trenger
 * en utrulling. {@link GRENREGLER} står i `git.deploymentEnabled` i
 * `vercel.json`, og en test holder dem like.
 *
 * Vercel leser `vercel.json` i commiten som skyves. En gren laget fra `main`
 * arver derfor reglene, mens køgrenen, som har sin egen historikk uten
 * appen, får sin egen `vercel.json` ({@link KOGRENENS_VERCEL}) fra køen.
 */
import { KOGREN, OKTPREFIKS } from '../kurateringsko/modell'
import { JOBBGRENPREFIKS } from '../kuratorjobb/modell'

/** Grenene Nanomol Fag samler en økts PR på; de bygges ikke, heller ikke med åpen PR. */
export const FAGPREFIKS = 'fag/'

/** Fag-grener som likevel får forhåndsvisning, for en konkret visuell kontroll. */
export const FAGFORHANDSVISNINGSPREFIKS = `${FAGPREFIKS}forhandsvisning/`

/**
 * `git.deploymentEnabled` i `vercel.json` (minimatch-mønstre). Treffer en gren
 * flere mønstre, bygges den når minst ett av dem er `true`.
 */
export const GRENREGLER: Readonly<Record<string, boolean>> = {
  [`${KOGREN}`]: false,
  [`${OKTPREFIKS}**`]: false,
  [`${JOBBGRENPREFIKS}**`]: false,
  [`${FAGPREFIKS}**`]: false,
  [`${FAGFORHANDSVISNINGSPREFIKS}**`]: true,
}

/** Fila køen legger på køgrenen, så den aldri bygges. */
export const VERCELFIL = 'vercel.json'

/** Innholdet i {@link VERCELFIL} på køgrenen. */
export const KOGRENENS_VERCEL = `${JSON.stringify({ git: { deploymentEnabled: false } }, null, 2)}\n`

/**
 * Om Vercel bygger en gren automatisk etter {@link GRENREGLER} (uten PR-only,
 * som i tillegg krever en åpen PR for alt annet enn `main`). Mønstrene tolkes
 * som i minimatch: `*` er alt uten `/`, `**` er alt.
 */
export function byggesAutomatisk(gren: string, regler: Readonly<Record<string, boolean>> = GRENREGLER): boolean {
  const treff = Object.entries(regler).filter(([monster]) => somRegex(monster).test(gren))
  return treff.length === 0 || treff.some(([, bygg]) => bygg)
}

function somRegex(monster: string): RegExp {
  const deler = monster.split(/(\*\*|\*)/).map((d) => (d === '**' ? '.*' : d === '*' ? '[^/]*' : d.replace(/[.+?^${}()|[\]\\]/g, '\\$&')))
  return new RegExp(`^${deler.join('')}$`)
}
