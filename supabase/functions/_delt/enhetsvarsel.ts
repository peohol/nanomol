/**
 * Varsler på enheten (docs/enhetsvarsler.md): det som er felles for alle
 * formålene, chatten og de planlagte varslene (#600). Leses av
 * Edge-funksjonene og av appen.
 *
 * Til enheten sendes bare {@link tilEnheten}: den nøytrale teksten i feltene
 * enhver tjenestearbeider leser, og det informative innholdet for mottakeren
 * i et eget felt (`informativt`), som bare tjenestearbeideren fra og med
 * #805 leser, og bare viser når enheten er bundet til mottakeren
 * (docs/chatvarsler.md, «Hva varselet viser»).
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

/** Merket på et varsel. */
export const VARSELMERKE = /^[A-Za-z0-9:_.-]{1,120}$/

/** Om `sti` er en adresse et varsel kan åpne. */
export const erVarselsti = (sti: string): boolean => sti.length <= MAKS_STI && VARSELSTI.test(sti)

/**
 * Det enheten viser når den ikke kan bekrefte at varselet er til den som er
 * logget inn (docs/chatvarsler.md, «Hva varselet viser»): den samme teksten,
 * og ett merke, så et nytt nøytralt varsel erstatter det forrige. Tittelen er
 * appnavnet; merket er en intern nøkkel og beholder det gamle navnet
 * (docs/nanomol-navnebytte.md, «Stabile identifikatorer»).
 */
export const FAST_VARSEL = { tittel: APPNAVN, tekst: 'Du har et nytt varsel', merke: 'ousfar' } as const

/** Delen av appen en adresse hører til (`#/chat/gruppe/…` gir `#/chat`), eller forsiden. */
export function delAvAppen(sti: string): string {
  return erVarselsti(sti) ? `#/${sti.slice(2).split('/')[0]}` : '#/'
}

/** Det lengste en tittel og en tekst i et varsel kan være (som i `intern.enhetsvarsler`). */
export const MAKS_TITTEL = 80
export const MAKS_TEKST = 240

/**
 * Det informative innholdet, for `mottaker` (kontoens ID). Tjenestearbeideren
 * viser det bare når enheten er bundet til den samme kontoen
 * (`src/chatvarsler/binding.ts`); ellers viser den {@link FAST_VARSEL}.
 */
export interface Informativtvarsel extends Enhetsvarselinnhold {
  mottaker: string
}

/** Det som sendes til enheten for et varsel (kryptert for den ene enheten). */
export interface Tilenheten extends Enhetsvarselinnhold {
  informativt: Informativtvarsel
}

/**
 * Det som sendes til enheten for et varsel til `mottaker`: den nøytrale
 * teksten og bare delen av appen i feltene enhver tjenestearbeider leser, så
 * en eldre tjenestearbeider, som viser det den får uten å spørre hvem det er
 * til, aldri viser mer enn den. Innholdet står i `informativt`, med
 * mottakeren.
 */
export function tilEnheten(innhold: Enhetsvarselinnhold, mottaker: string): Tilenheten {
  return {
    ...FAST_VARSEL,
    sti: delAvAppen(innhold.sti),
    informativt: {
      mottaker,
      tittel: innhold.tittel.slice(0, MAKS_TITTEL),
      tekst: innhold.tekst.slice(0, MAKS_TEKST),
      sti: erVarselsti(innhold.sti) ? innhold.sti : delAvAppen(innhold.sti),
      merke: VARSELMERKE.test(innhold.merke) ? innhold.merke : FAST_VARSEL.merke,
    },
  }
}

export { erPushtjeneste, NETTLESERE_UTEN_GRUNNLAG, PUSHTJENESTER, utenGrunnlag } from './pushtjenester.ts'

/**
 * Emnet push-tjenesten slår sammen ventende varsler på (`Topic`), så en enhet
 * som har vært av, får bare det siste. Høyst 32 tegn fra base64url-alfabetet;
 * en UUID uten bindestreker er det.
 */
export function pushemne(id: string): string {
  return id.replace(/[^A-Za-z0-9_-]/g, '').slice(0, 32)
}
