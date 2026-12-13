/**
 * Hvilke grener Vercel bygger automatisk (`docs/vercel-bygg.md`).
 *
 * `main` bygges og går til produksjonen. En annen gren får en forhåndsvisning
 * bare når noen skal se på den: `scripts/vercel-bygg.mjs` (`ignoreCommand` i
 * `vercel.json`) stopper alle andre forhåndsvisninger.
 *
 * Her står grenreglene, som Vercel bruker før skriptet: grenene maskinene og
 * Nanomol Fag skriver på, bygges aldri. Køen, kuratorjobbene og kurateringen
 * kjører i GitHub Actions og i databasen, så ingen av dem trenger en
 * utrulling. Et mønster som er `true`, får alltid forhåndsvisning (Fags
 * `fag/forhandsvisning/`). {@link GRENREGLER} står i `git.deploymentEnabled` i
 * `vercel.json`, og en test holder dem like.
 *
 * Vercel leser `vercel.json` i commiten som skyves. En gren laget fra `main`
 * arver derfor reglene, mens køgrenen, som har sin egen historikk uten
 * appen, får sin egen `vercel.json` ({@link KOGRENENS_VERCEL}) fra køen.
 */
import { KOGREN, OKTPREFIKS } from '../kurateringsko/modell'
import { JOBBGRENPREFIKS } from '../kuratorjobb/modell'
import { treffer } from '../../scripts/vercel-bygg.mjs'

/** Grenene Nanomol Fag samler en økts PR på; de bygges ikke, heller ikke med åpen PR. */
export const FAGPREFIKS = 'fag/'

/** Fag-grener som alltid får forhåndsvisning, for en konkret visuell kontroll. */
export const FAGFORHANDSVISNINGSPREFIKS = `${FAGPREFIKS}forhandsvisning/`

/**
 * `git.deploymentEnabled` i `vercel.json` (minimatch-mønstre). Treffer en gren
 * flere mønstre, bygges den når minst ett av dem er `true`, og da også uten
 * bestilling.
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
 * Om Vercel slipper en gren gjennom {@link GRENREGLER} til `scripts/vercel-bygg.mjs`,
 * som deretter avgjør om forhåndsvisningen er bestilt. `main` bygges alltid.
 */
export function byggesAutomatisk(gren: string, regler: Readonly<Record<string, boolean>> = GRENREGLER): boolean {
  const treff = Object.entries(regler).filter(([monster]) => treffer(monster, gren))
  return treff.length === 0 || treff.some(([, bygg]) => bygg)
}
