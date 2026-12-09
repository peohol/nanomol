/**
 * Plattformens navn og adresser, samlet ett sted (docs/nanomol-navnebytte.md).
 *
 * Leses av appen (`@delt/identitet`), av kanten (`middleware.ts`) og av
 * Edge-funksjonene. Filene som ikke kan lese TypeScript — `index.html`,
 * `public/manifest.webmanifest` og tjenestearbeideren `public/chatvarsler.js` —
 * har verdiene skrevet inn, og `src/__tests__/identitet.test.ts` holder dem
 * like.
 *
 * Her står det brukerne ser, og det plattformen presenterer seg med utad
 * (repoet og synkroniseringenes `User-Agent`). Interne navn med det gamle appnavnet
 * (lagringsnøkler, låser, protokoller, OIDC-publikummet m.fl.) er stabile
 * identifikatorer og står der de er (docs/nanomol-navnebytte.md, «Stabile
 * identifikatorer»).
 */

/** Navnet i løpende tekst. */
export const APPNAVN = 'Nanomol'

/** Ordmerket ved logoen, med små bokstaver. */
export const ORDMERKE = 'nanomol'

/** Én setning om hva plattformen er, i manifestet og i `index.html`. */
export const BESKRIVELSE = 'Felles plattform for kliniske fagmiljøer.'

/**
 * De publiserte adressene appen svarer på. Begge er fullverdige innganger til
 * den samme produksjonen, med samme utrulling, database og tilgangsregler, og
 * ingen av dem sender videre til den andre (docs/nanomol-navnebytte.md,
 * «Begge adressene»).
 * Den gamle står fordi nye domener kan være sperret en tid i Helse Sør-Østs
 * nett.
 */
export const PRODUKSJONSADRESSER = ['https://ousfar.vercel.app', 'https://nanomol.no'] as const

/**
 * Adressen maskinkallene (arbeidsflytene og agentene) og den generelle
 * omtalen bruker. Lenker appen lager til brukerne, bruker alltid adressen
 * brukeren er på (`window.location.origin`), aldri denne, så ingen sendes til
 * en adresse som kan være sperret der de er. `/api/*` svarer på begge.
 */
export const KANONISK_ADRESSE: (typeof PRODUKSJONSADRESSER)[number] = 'https://nanomol.no'

/**
 * Repoet på GitHub (offentlig). Het `peohol/ousfar` til 05.12.2026 og
 * `peohol/far` før det; GitHub sender de gamle adressene videre, og
 * arbeidsflytene kjennes på repo-ID-en, ikke navnet (`src/server/tilgang.ts`).
 */
export const REPO = 'peohol/nanomol'

/** Repoets adresse på GitHub. */
export const REPO_ADRESSE = `https://github.com/${REPO}`

/** Hvordan synkroniseringene presenterer seg for kildene de henter fra. */
export const DATASYNK_BRUKERAGENT = `${APPNAVN}-datasynk/1.0 (+${REPO_ADRESSE})`

/** Tittelen i nettleserfanen for en side i appen. */
export function fanetittel(side: string): string {
  return `${side} – ${APPNAVN}`
}
