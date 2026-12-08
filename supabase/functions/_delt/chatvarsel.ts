/**
 * Varslene på enheten om nye chatmeldinger (docs/chatvarsler.md): adressen til
 * en samtale og hva varselet sier.
 *
 * Leses av Edge-funksjonen `chatvarsel`, som lager varslene, og av appen, som
 * har de samme adressene i `src/domain/rute.ts`.
 *
 * Varselet sier hvem som har skrevet og hvor (Peders beslutning 8.12.2026,
 * #805): «Testo har sendt deg en melding.», «Testo har skrevet en melding i
 * Sandkasse.». Aldri hva som er skrevet (docs/gruppechat-personvern.md,
 * docs/direktemeldinger-personvern.md).
 *
 * Det som er felles med de andre formålene (docs/enhetsvarsler.md), står i
 * `enhetsvarsel.ts`.
 */
import { FAST_VARSEL, type Enhetsvarselinnhold } from './enhetsvarsel.ts'
import { navneliste } from './oppramsing.ts'
import { kortnavn, type Navnekort } from './profil.ts'

export { erPushtjeneste, PUSHTJENESTER } from './enhetsvarsel.ts'

/** Slagene samtaler i chatten, slik de står i adressen: gruppechatter og direktesamtaler (D5). */
export const SAMTALETYPER = ['gruppe', 'direkte'] as const
export type Samtaletype = (typeof SAMTALETYPER)[number]

/** Én samtale i chatten: slaget og ID-en (for en gruppechat gruppens, for en direktesamtale samtalens). */
export interface Samtalenokkel {
  type: Samtaletype
  id: string
}

/** Adressen til helsiden for chatten. */
export const CHATADRESSE = '#/chat'

/** Adressen til helsiden for chatten, med samtalen som er valgt. */
export function chatadresse(samtale?: Samtalenokkel | null): string {
  return samtale ? `${CHATADRESSE}/${samtale.type}/${samtale.id}` : CHATADRESSE
}

/** Det databasen gir for hvert varsel som skal sendes (`chatvarsel_hent`), uten abonnementet. */
export interface Chatvarselgrunnlag {
  slag: Samtaletype
  samtale: string
  /** Gruppens navn; bare for gruppechatter. */
  gruppenavn: string | null
  /** Uleste meldinger fra andre i samtalen nå, minst 1. */
  uleste: number
  /**
   * De som har skrevet de uleste meldingene, den siste først, hver én gang;
   * `null` for en konto som er slettet.
   */
  avsendere: (Navnekort | null)[]
}

/** Innholdet i varselet, slik tjenestearbeideren viser det. */
export type Chatvarselinnhold = Enhetsvarselinnhold

/** Det lengste et gruppenavn kan stå med i varselet; lengre navn kortes av. */
export const MAKS_GRUPPENAVN = 60

/**
 * Hvem som har skrevet: navnene på dem som finnes (kortnavnene, som i
 * chatten), og «N andre» for resten. `null` når ingen av dem finnes lenger.
 */
function hvem(avsendere: readonly (Navnekort | null)[]): string | null {
  const kjente = avsendere.filter((a): a is Navnekort => a !== null)
  if (kjente.length === 0) return null
  const navn = kortnavn(kjente)
  const vist = kjente.map((a) => navn.get(a.id)!)
  if (kjente.length === avsendere.length) return navneliste(vist)
  const forst = vist.slice(0, 2)
  const andre = avsendere.length - forst.length
  return `${forst.join(', ')} og ${andre === 1 ? 'én annen' : `${andre} andre`}`
}

const meldinger = (n: number) => (n === 1 ? 'en melding' : `${n} meldinger`)

/** Gruppens navn slik varselet viser det, kortet av ved {@link MAKS_GRUPPENAVN} tegn. */
function gruppe(navn: string | null): string {
  const n = navn?.replace(/\s+/g, ' ').trim() ?? ''
  if (n === '') return 'gruppechatten'
  return n.length <= MAKS_GRUPPENAVN ? n : `${n.slice(0, MAKS_GRUPPENAVN - 1).trimEnd()}…`
}

/**
 * Varselet om en samtale: hvem som har skrevet, hvor, og hvor mange meldinger,
 * aldri hva. Er det flere avsendere, står de alle («Ada og Bo har skrevet 3
 * meldinger i …»), så meldingene aldri ser ut til å være fra én.
 */
export function chatvarselinnhold(v: Chatvarselgrunnlag): Chatvarselinnhold {
  const uleste = Math.max(1, Math.floor(v.uleste))
  const avsendere = hvem(v.avsendere)
  const tekst =
    v.slag === 'gruppe'
      ? avsendere
        ? `${avsendere} har skrevet ${meldinger(uleste)} i ${gruppe(v.gruppenavn)}.`
        : `Du har ${uleste === 1 ? 'en ny melding' : `${uleste} nye meldinger`} i ${gruppe(v.gruppenavn)}.`
      : avsendere
        ? `${avsendere} har sendt deg ${meldinger(uleste)}.`
        : `Du har ${uleste === 1 ? 'en ny direktemelding' : `${uleste} nye direktemeldinger`}.`
  return {
    tittel: FAST_VARSEL.tittel,
    tekst,
    sti: chatadresse({ type: v.slag, id: v.samtale }),
    merke: `chat:${v.slag}:${v.samtale}`,
  }
}
