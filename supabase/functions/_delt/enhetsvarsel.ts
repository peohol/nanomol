/**
 * Varsler på enheten (docs/enhetsvarsler.md): det som er felles for alle
 * formålene, chatten og de planlagte varslene (#600). Leses av
 * Edge-funksjonene og av appen.
 *
 * Til enheten sendes bare {@link tilEnheten}; tjenestearbeideren
 * (`public/chatvarsler.js`) viser i tillegg selv alltid den faste teksten, og
 * åpner bare delen av appen.
 */
import { APPNAVN } from './identitet.ts'

/** Innholdet i et varsel, slik tjenestearbeideren viser det. */
export interface Enhetsvarselinnhold {
  tittel: string
  tekst: string
  /** Adressen i appen et trykk på varselet åpner. */
  sti: string
  /** Et nyere varsel med samme merke erstatter det forrige på enheten. */
  merke: string
}

/**
 * Adressene et varsel kan åpne: en adresse i appen, høyst {@link MAKS_STI}
 * tegn. Den samme formen står i databasen (`intern.enhetsvarsler_sti()`) og i
 * tjenestearbeideren; hvert formål har i tillegg sitt eget mønster
 * (`sti_monster`).
 */
export const VARSELSTI = /^#\/[A-Za-z0-9_./-]*$/
export const MAKS_STI = 300

/** Om `sti` er en adresse et varsel kan åpne. */
export const erVarselsti = (sti: string): boolean => sti.length <= MAKS_STI && VARSELSTI.test(sti)

/**
 * Det enheten alltid viser, uansett formål og innhold (docs/chatvarsler.md,
 * «Hva varselet viser»): den samme teksten, og ett merke, så et nytt varsel
 * erstatter det forrige. Tittelen er appnavnet; merket er en intern nøkkel
 * og beholder det gamle navnet (docs/nanomol-navnebytte.md §3.3).
 */
export const FAST_VARSEL = { tittel: APPNAVN, tekst: 'Du har et nytt varsel', merke: 'ousfar' } as const

/** Delen av appen en adresse hører til (`#/chat/gruppe/…` gir `#/chat`), eller forsiden. */
export function delAvAppen(sti: string): string {
  return erVarselsti(sti) ? `#/${sti.slice(2).split('/')[0]}` : '#/'
}

/**
 * Det som sendes til enheten for et varsel: den faste teksten og bare delen av
 * appen, aldri tittelen, teksten, samtalen, dagen eller fagmiljøet. Slik
 * viser også en tjenestearbeider fra før denne endringen bare den faste
 * teksten (den viser det den får).
 */
export function tilEnheten(innhold: Enhetsvarselinnhold): Enhetsvarselinnhold {
  return { ...FAST_VARSEL, sti: delAvAppen(innhold.sti) }
}

/** Merket på et varsel. */
export const VARSELMERKE = /^[A-Za-z0-9:_.-]{1,120}$/

/**
 * Push-tjenestene som har et dokumentert grunnlag for overføringen
 * (`docs/databehandlere.md` §2.4). Et abonnement med et annet endepunkt får
 * ingen varsler, så funksjonen aldri sender noe til en adresse en bruker har
 * funnet på, eller til en tjeneste uten grunnlag.
 */
export const PUSHTJENESTER = [
  'fcm.googleapis.com',
  'android.googleapis.com',
  'push.apple.com',
  'notify.windows.com',
] as const

/**
 * Nettlesere med en push-tjeneste uten dokumentert grunnlag for overføringen
 * (`docs/databehandlere.md` §2.4). Appen tilbyr ikke varsler i dem, og
 * tjenesten står ikke i `PUSHTJENESTER`.
 */
export const NETTLESERE_UTEN_GRUNNLAG = [{ navn: 'Firefox', brukeragent: /\bFirefox\//, tjeneste: 'push.services.mozilla.com' }] as const

/** Om nettleseren bruker en push-tjeneste uten dokumentert grunnlag. */
export function utenGrunnlag(brukeragent: string): boolean {
  return NETTLESERE_UTEN_GRUNNLAG.some((n) => n.brukeragent.test(brukeragent))
}

/** Om endepunktet er en HTTPS-adresse hos en av push-tjenestene. */
export function erPushtjeneste(endepunkt: string): boolean {
  let url: URL
  try {
    url = new URL(endepunkt)
  } catch {
    return false
  }
  if (url.protocol !== 'https:' || url.port !== '' || url.username !== '' || url.password !== '') return false
  const vert = url.hostname.toLowerCase()
  return PUSHTJENESTER.some((t) => vert === t || vert.endsWith(`.${t}`))
}

/**
 * Emnet push-tjenesten slår sammen ventende varsler på (`Topic`), så en enhet
 * som har vært av, får bare det siste. Høyst 32 tegn fra base64url-alfabetet;
 * en UUID uten bindestreker er det.
 */
export function pushemne(id: string): string {
  return id.replace(/[^A-Za-z0-9_-]/g, '').slice(0, 32)
}
