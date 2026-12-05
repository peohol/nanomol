/**
 * Plattformens navn og adresser, samlet ett sted (docs/nanomol-navnebytte.md).
 *
 * Leses av appen (`@delt/identitet`), av kanten (`middleware.ts`) og av
 * Edge-funksjonene. Filene som ikke kan lese TypeScript — `index.html`,
 * `public/manifest.webmanifest` og tjenestearbeideren `public/chatvarsler.js` —
 * har verdiene skrevet inn, og `src/__tests__/identitet.test.ts` holder dem
 * like.
 *
 * Bare det brukeren ser, står her. Interne navn med det gamle appnavnet
 * (lagringsnøkler, låser, protokoller, OIDC-publikummet m.fl.) er stabile
 * identifikatorer og står der de er (§3.3 i planen).
 */

/** Navnet i løpende tekst. */
export const APPNAVN = 'Nanomol'

/** Ordmerket ved logoen, med små bokstaver. */
export const ORDMERKE = 'nanomol'

/** Én setning om hva plattformen er, i manifestet og i `index.html`. */
export const BESKRIVELSE = 'Felles plattform for kliniske fagmiljøer.'

/**
 * De publiserte adressene appen svarer på. Begge er produksjonen, med samme
 * utrulling og database; `nanomol.no` er lagt til i Vercel (N2 i planen).
 */
export const PRODUKSJONSADRESSER = ['https://ousfar.vercel.app', 'https://nanomol.no'] as const

/**
 * Adressen lenker ut av appen og maskinkallene bruker. Fortsatt den gamle til
 * selve byttet (N3), da den blir `https://nanomol.no`. Den gamle svarer på
 * `/api/*` for alltid (§4.1 i planen).
 */
export const KANONISK_ADRESSE: (typeof PRODUKSJONSADRESSER)[number] = 'https://ousfar.vercel.app'

/** Tittelen i nettleserfanen for en side i appen. */
export function fanetittel(side: string): string {
  return `${side} – ${APPNAVN}`
}
