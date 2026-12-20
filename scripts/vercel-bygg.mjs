/**
 * Vercels «Ignored Build Step» for Nanomol (`ignoreCommand` i `vercel.json`,
 * docs/vercel-bygg.md): avgjør om en commit Vercel har fått, skal bygges.
 *
 * - Alt som ikke er en forhåndsvisning (produksjonen fra `main`), bygges,
 *   unntatt når alt som er endret siden forrige utrulling, er dokumentasjon
 *   uten driftseffekt ({@link utenDriftseffekt}, app-prinsippene § 8). En
 *   føring i endringsloggen er ikke dokumentasjon: den gir en ny versjon av appen.
 * - En forhåndsvisning lages bare når noen skal se på den (Peder 13.12.2026,
 *   #936): når commit-meldingen har {@link FORHANDSVISNINGSMERKE}, eller når
 *   grenen har et mønster som er `true` i `git.deploymentEnabled` (Fags
 *   `fag/forhandsvisning/**`). Grener med `false` når aldri hit; dem stopper
 *   Vercel før skriptet.
 *
 * Vercel kjører skriptet etter kloningen og før installasjonen, så det bruker
 * bare Node selv. Avslutningskoden følger Vercel: 1 = bygg, 0 = stopp. Feiler
 * skriptet, avslutter Node med 1, og commiten bygges. Kan endringene ikke
 * leses, bygges den også.
 */
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { DOKUMENTASJON } from '../src/drift/kontrollomfang/dokumentasjon.mjs'

/** Merket i commit-meldingen som bestiller en forhåndsvisning av commiten. */
export const FORHANDSVISNINGSMERKE = '[forhåndsvisning]'

/** Merket, også skrevet uten «å» og med store bokstaver. */
const MERKE = /\[forh(?:å|a)ndsvisning\]/i

/** Det stjernene i et grenmønster står for: to er alt, én er alt uten `/`. */
const ALT = /.*/
const UTEN_SKRASTREK = /[^/]*/

/**
 * Om grenen treffer et mønster i `git.deploymentEnabled`, tolket som i
 * minimatch: `*` er alt uten `/`, `**` er alt.
 *
 * Stjernene står ikke som strenger her: testvalget leser en streng med `*`
 * som et mønster for filene en test leser (`docs/testing.md`), og ville tatt
 * med testene som når denne fila, for hver endret fil.
 */
export function treffer(monster, gren) {
  const deler = monster
    .split(/(\*\*|\*)/)
    .map((d) => (/^\*\*$/.test(d) ? ALT.source : /^\*$/.test(d) ? UTEN_SKRASTREK.source : d.replace(/[.+?^${}()|[\]\\]/g, '\\$&')))
  return new RegExp(`^${deler.join('')}$`).test(gren)
}

/**
 * Filene `vercel.json` legger ved en funksjon (`functions.*.includeFiles`),
 * som mønstre uten klammer: `docs/{a,b}.md` blir `docs/a.md` og `docs/b.md`.
 * De følger med ut i produksjonen, og er derfor ikke bare dokumentasjon.
 */
export function vedlagteFiler(vercel) {
  const utvid = (monster) => {
    const treff = /\{([^{}]*)\}/.exec(monster)
    return treff ? treff[1].split(',').flatMap((valg) => utvid(monster.replace(treff[0], valg))) : [monster]
  }
  return Object.values(vercel?.functions ?? {}).flatMap((f) => (typeof f?.includeFiles === 'string' ? utvid(f.includeFiles) : []))
}

/**
 * Sant når alle de endrede filene er dokumentasjon som ikke følger med ut i
 * produksjonen. En tom liste er ikke det: da er det ukjent hva som er endret.
 */
export function utenDriftseffekt(filer, vedlagt = []) {
  return filer.length > 0 && filer.every((fil) => DOKUMENTASJON.test(fil) && !vedlagt.some((monster) => treffer(monster, fil)))
}

/**
 * Om commiten skal bygges, med grunnen som står i Vercels logg.
 * `miljo` er Vercels systemvariabler, `grenregler` er `git.deploymentEnabled`.
 * `endret` er filene som er endret siden forrige utrulling (`null` når de
 * ikke kan leses) og filene funksjonene får med seg.
 */
export function skalBygges(miljo, grenregler = {}, endret = { filer: null, vedlagt: [] }) {
  if (miljo.VERCEL_ENV === 'production' && endret.filer && utenDriftseffekt(endret.filer, endret.vedlagt)) {
    return { bygg: false, grunn: `Stoppet: bare dokumentasjon uten driftseffekt er endret siden forrige utrulling (${endret.filer.length} filer), se docs/vercel-bygg.md.` }
  }
  if (miljo.VERCEL_ENV !== 'preview') return { bygg: true, grunn: `Bygges: ${miljo.VERCEL_ENV ?? 'ukjent miljø'}, ikke en forhåndsvisning.` }
  const gren = miljo.VERCEL_GIT_COMMIT_REF ?? ''
  const monster = Object.entries(grenregler).find(([m, bygg]) => bygg === true && treffer(m, gren))?.[0]
  if (monster) return { bygg: true, grunn: `Bygges: grenen ${gren} får alltid forhåndsvisning (${monster}).` }
  if (MERKE.test(miljo.VERCEL_GIT_COMMIT_MESSAGE ?? '')) return { bygg: true, grunn: `Bygges: forhåndsvisningen er bestilt med ${FORHANDSVISNINGSMERKE}.` }
  return { bygg: false, grunn: `Stoppet: ingen har bestilt en forhåndsvisning (${FORHANDSVISNINGSMERKE} i commit-meldingen), se docs/vercel-bygg.md.` }
}

/**
 * Filene som er endret fra `forrige` (commiten i forrige vellykkede utrulling
 * av grenen, `VERCEL_GIT_PREVIOUS_SHA`) til commiten som skal bygges; `null`
 * når de ikke kan leses, for eksempel fordi Vercels grunne klone ikke rekker
 * tilbake dit. Uten omdøpinger, så en fil flyttet inn blant dokumentene også
 * står som slettet der den lå.
 */
export function endredeFiler(forrige, mappe = fileURLToPath(new URL('..', import.meta.url))) {
  if (!/^[0-9a-f]{40}$/.test(forrige ?? '')) return null
  try {
    const ut = execFileSync('git', ['diff', '--name-only', '--no-renames', '-z', forrige, 'HEAD'], { cwd: mappe, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] })
    return ut.split('\0').filter(Boolean)
  } catch {
    return null
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const vercel = JSON.parse(readFileSync(new URL('../vercel.json', import.meta.url), 'utf8'))
  // Bare produksjonen trenger å vite hva som er endret.
  const filer = process.env.VERCEL_ENV === 'production' ? endredeFiler(process.env.VERCEL_GIT_PREVIOUS_SHA) : null
  const { bygg, grunn } = skalBygges(process.env, vercel.git?.deploymentEnabled, { filer, vedlagt: vedlagteFiler(vercel) })
  console.log(grunn)
  // Så loggen viser hva regelen for ren dokumentasjon så, også når det bygges.
  if (process.env.VERCEL_ENV === 'production') console.log(`Endret siden forrige utrulling (${process.env.VERCEL_GIT_PREVIOUS_SHA?.slice(0, 7) || 'ukjent'}): ${filer ? `${filer.length} filer` : 'kunne ikke leses'}.`)
  process.exit(bygg ? 1 : 0)
}
