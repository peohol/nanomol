/**
 * Gruppechatten: formen dataene har, og lesingen av det databasen svarer
 * (docs/gruppechat.md, «Formen på svarene»). Alt her er rene funksjoner og
 * typer; kallene står i `api.ts`, sanntiden og tilstanden i `useGruppechat`
 * (tråd C), og visningen i `src/components/grupper/Gruppechat*.tsx` (tråd B).
 *
 * Verdier som ikke har formen, blir tomme i stedet for å velte visningen, som
 * ellers i appen (`src/domain/lesing.ts`).
 */
import { visningsnavn, type Profilkort } from '@delt/profil'
import { erObjekt, tall, tekst, tekstEllerNull } from '../domain/lesing'

/**
 * Grensene databasen håndhever (`les_gruppechat(...).grenser` er fasit).
 * Appen bruker disse til svaret er lest.
 */
export const GRUPPECHAT_GRENSER = { maks_tegn: 4000, maks_per_minutt: 20 } as const

/**
 * Reaksjonene som kan velges i chatten og nanomeldingene, i rekkefølgen de
 * vises (`intern.reaksjonsvalg()` i databasen står likt og avgjør).
 */
export const REAKSJONER = ['👍', '❤️', '😂', '😮', '😢', '🎉'] as const

/** Én reaksjon på en melding, samlet: tegnet, antallet og hvem. */
export interface Reaksjon {
  emoji: string
  antall: number
  /** Den innloggede har gitt den. */
  min: boolean
  /** Navnene på de andre som har gitt den, i rekkefølgen de kom. */
  hvem: string[]
}

/** Meldingen et svar viser til, slik den er nå (sitatet over svaret). */
export interface Meldingssvar {
  id: string
  nr: number
  /** `null` når kontoen er slettet. */
  forfatter: Pick<Profilkort, 'id' | 'first_name' | 'last_name'> | null
  /** Når originalen ble skrevet: sitatet tas bort når den går ut av lagringstiden. */
  skrevet_kl: string
  /** De første tegnene i meldingen; `null` når den er slettet. */
  tekst: string | null
  slettet: boolean
}

export interface Chatgrenser {
  maks_tegn: number
  maks_per_minutt: number
}

/** Én melding, slik funksjonene gir den. */
export interface Gruppemelding {
  id: string
  /** Løpenummeret i gruppen: rekkefølgen meldingene vises i. */
  nr: number
  /** Gruppens endringsteller da meldingen sist ble endret. */
  endring: number
  /** `null` når kontoen er slettet. */
  forfatter: Profilkort | null
  /** `null` når meldingen er slettet. */
  tekst: string | null
  skrevet_kl: string
  redigert_kl: string | null
  /**
   * Hvem som slettet: forfatteren, en moderator i gruppen, eller i en
   * direktesamtale den andre deltakeren (`motpart`).
   */
  slettet: null | { av: Slettetav; kl: string }
  /** Den innloggede skrev meldingen. */
  egen: boolean
  /**
   * ID-en nettleseren sendte meldingen med; bare på egne meldinger (`null`
   * ellers), så en ventende melding kan flettes sammen med den lagrede også
   * når endringene kommer før svaret, eller svaret går tapt.
   */
  klient_id: string | null
  kan_endre: boolean
  kan_slette: boolean
  /** Den innloggede kan gi eller ta bort reaksjoner på meldingen nå. */
  kan_reagere: boolean
  /** Meldingen denne svarer på, mens den finnes. */
  svar_til: Meldingssvar | null
  reaksjoner: Reaksjon[]
}

export type Slettetav = 'forfatter' | 'moderator' | 'motpart'

/**
 * Hvorfor den innloggede ikke kan skrive i en direktesamtale: hen har selv
 * slått av direktemeldinger (`selv_av`), har blokkert den andre
 * (`selv_blokkert`), eller den andre kan ikke motta (`mottaker`, uten grunn).
 */
export type Direktesperre = 'selv_av' | 'selv_blokkert' | 'mottaker'

/** Det en direktesamtale har i tillegg til en gruppechat (docs/direktemeldinger-personvern.md). */
export interface Direktemeta {
  /** Den andre i samtalen; `null` når kontoen er slettet. */
  motpart: Profilkort | null
  sperre: Direktesperre | null
  dempet: boolean
}

/** Hvem som kan lese chatten, til forklaringen øverst. */
export interface Chatlesere {
  /** Aktive medlemmer med tilgang nå. */
  medlemmer: number
  /** Systemarkitektene leser alle gruppene (P6). */
  systemarkitekter: boolean
}

/** Svaret fra `les_gruppechat`. */
export interface Chatside {
  /** Stigende etter `nr`. */
  meldinger: Gruppemelding[]
  flere_eldre: boolean
  siste_endring: number
  lest_til_nr: number
  kan_skrive: boolean
  kan_moderere: boolean
  lesere: Chatlesere
  grenser: Chatgrenser
  /** Bare i en direktesamtale. */
  direkte: Direktemeta | null
}

/** Svaret fra `gruppechat_endringer` og `direktesamtale_endringer`. */
export interface Chatendringer {
  /** Stigende etter `endring`. */
  meldinger: Gruppemelding[]
  siste_endring: number
  /** Det er mer å hente etter `siste_endring`. */
  flere: boolean
  /**
   * Meldinger skrevet før dette tidspunktet har passert lagringstiden og er
   * slettet; de fjernes også fra en samtale som står åpen. Bare der svaret gir den.
   */
  frist?: string
  /**
   * Bare i en direktesamtale: om det kan skrives nå, og den andre, sperren og
   * dempingen, så en åpen samtale ser endringene ved hvert livstegn.
   */
  kan_skrive?: boolean
  direkte?: Direktemeta | null
}

/** En melding som er sendt fra denne nettleseren, men ikke bekreftet ennå. */
export interface Ventende {
  klient_id: string
  tekst: string
  sendt_kl: string
  /** Meldingen den svarer på, slik den var da svaret ble skrevet. */
  svar_til: Meldingssvar | null
  status: 'sender' | 'feilet'
  /** Feilen fra databasen, på norsk, når sendingen feilet. */
  feil: string | null
}

export type Chatstatus = 'laster' | 'klar' | 'ingen_tilgang' | 'feil'
export type Tilkobling = 'tilkoblet' | 'kobler_til' | 'frakoblet'

/**
 * Det visningen får fra `useGruppechat(gruppe)` (tråd C). Tråd B bygger mot
 * denne og mot testchatten (`src/__tests__/hjelp/testchat.ts`).
 */
export interface Gruppechat {
  status: Chatstatus
  /** Feilen når `status` er `'feil'`. */
  feil: string | null
  tilkobling: Tilkobling
  /** Stigende etter `nr`, uten duplikater. */
  meldinger: Gruppemelding[]
  /** Egne meldinger som ikke er bekreftet, i den rekkefølgen de ble sendt. */
  ventende: Ventende[]
  flereEldre: boolean
  henterEldre: boolean
  hentEldre: () => Promise<void>
  /** Sender teksten, eventuelt som svar; den står som ventende til databasen har svart. */
  send: (tekst: string, svarTil?: Meldingssvar | null) => void
  provIgjen: (klientId: string) => void
  forkast: (klientId: string) => void
  /** Kaster med feilen på norsk når endringen ikke går. */
  endre: (melding: string, tekst: string) => Promise<void>
  slett: (melding: string) => Promise<void>
  /** Gir reaksjonen, eller tar den bort når den innloggede alt har gitt den. Kaster med feilen på norsk. */
  reager: (melding: string, emoji: string) => Promise<void>
  /** Merker meldingene til og med `nr` lest; flytter bare framover. */
  merkLest: (nr: number) => void
  lestTilNr: number
  kanSkrive: boolean
  kanModerere: boolean
  lesere: Chatlesere
  grenser: Chatgrenser
  /** Bare i en direktesamtale: den andre, sperren og dempingen. */
  direkte: Direktemeta | null
  /** Henter det nye og rettighetene på nytt med en gang, etter noe brukeren selv har endret (som en blokkering). */
  oppfrisk: () => void
}

const INGEN_LESERE: Chatlesere = { medlemmer: 0, systemarkitekter: true }

/** Et profilkort fra databasen, eller `null` uten ID. */
export function lesProfilkort(verdi: unknown): Profilkort | null {
  if (!erObjekt(verdi) || typeof verdi.id !== 'string') return null
  return {
    id: verdi.id,
    username: tekst(verdi.username),
    first_name: tekst(verdi.first_name),
    last_name: tekst(verdi.last_name),
    avatar_path: tekstEllerNull(verdi.avatar_path),
    updated_at: tekst(verdi.updated_at),
  }
}

/** Reaksjonene i et svar; de uten tegn eller antall overses. */
export function lesReaksjoner(verdi: unknown): Reaksjon[] {
  if (!Array.isArray(verdi)) return []
  return verdi
    .filter(erObjekt)
    .filter((r) => typeof r.emoji === 'string' && tall(r.antall) > 0)
    .map((r) => ({
      emoji: r.emoji as string,
      antall: tall(r.antall),
      min: r.min === true,
      hvem: Array.isArray(r.hvem) ? r.hvem.filter((n): n is string => typeof n === 'string' && n !== '') : [],
    }))
}

/** Forfatteren i et sitat: bare navnet. */
export function lesSitatforfatter(verdi: unknown): Meldingssvar['forfatter'] {
  return erObjekt(verdi) && typeof verdi.id === 'string' ? { id: verdi.id, first_name: tekst(verdi.first_name), last_name: tekst(verdi.last_name) } : null
}

/** Sitatet over et svar, eller `null`. */
export function lesMeldingssvar(verdi: unknown): Meldingssvar | null {
  if (!erObjekt(verdi) || typeof verdi.id !== 'string') return null
  const slettet = verdi.slettet === true
  return {
    id: verdi.id,
    nr: tall(verdi.nr),
    forfatter: lesSitatforfatter(verdi.forfatter),
    skrevet_kl: tekst(verdi.skrevet_kl) ?? '',
    tekst: slettet ? null : tekst(verdi.tekst),
    slettet,
  }
}

function lesSlettet(verdi: unknown): Gruppemelding['slettet'] {
  if (!erObjekt(verdi)) return null
  const av: Slettetav = verdi.av === 'moderator' || verdi.av === 'motpart' ? verdi.av : 'forfatter'
  return { av, kl: tekst(verdi.kl) }
}

/** Én melding, eller `null` når den mangler ID eller nummer. */
export function lesGruppemelding(verdi: unknown): Gruppemelding | null {
  if (!erObjekt(verdi) || typeof verdi.id !== 'string') return null
  const nr = tall(verdi.nr)
  if (nr < 1) return null
  const slettet = lesSlettet(verdi.slettet)
  return {
    id: verdi.id,
    nr,
    endring: tall(verdi.endring),
    forfatter: lesProfilkort(verdi.forfatter),
    tekst: slettet ? null : tekstEllerNull(verdi.tekst),
    skrevet_kl: tekst(verdi.skrevet_kl),
    redigert_kl: tekstEllerNull(verdi.redigert_kl),
    slettet,
    egen: verdi.egen === true,
    klient_id: verdi.egen === true ? tekstEllerNull(verdi.klient_id) : null,
    kan_endre: verdi.kan_endre === true,
    kan_slette: verdi.kan_slette === true,
    kan_reagere: !slettet && verdi.kan_reagere === true,
    svar_til: slettet ? null : lesMeldingssvar(verdi.svar_til),
    reaksjoner: slettet ? [] : lesReaksjoner(verdi.reaksjoner),
  }
}

function lesMeldinger(verdi: unknown): Gruppemelding[] {
  return Array.isArray(verdi) ? verdi.map(lesGruppemelding).filter((m): m is Gruppemelding => m !== null) : []
}

function lesGrenser(verdi: unknown): Chatgrenser {
  if (!erObjekt(verdi)) return { ...GRUPPECHAT_GRENSER }
  return {
    maks_tegn: tall(verdi.maks_tegn) || GRUPPECHAT_GRENSER.maks_tegn,
    maks_per_minutt: tall(verdi.maks_per_minutt) || GRUPPECHAT_GRENSER.maks_per_minutt,
  }
}

function lesLesere(verdi: unknown): Chatlesere {
  if (!erObjekt(verdi)) return INGEN_LESERE
  return { medlemmer: tall(verdi.medlemmer), systemarkitekter: verdi.systemarkitekter !== false }
}

const SPERRER: readonly Direktesperre[] = ['selv_av', 'selv_blokkert', 'mottaker']

/** Det en direktesamtale har i tillegg, eller `null` (en gruppechat). */
export function lesDirektemeta(verdi: unknown): Direktemeta | null {
  if (!erObjekt(verdi)) return null
  return {
    motpart: lesProfilkort(verdi.motpart),
    sperre: SPERRER.find((s) => s === verdi.sperre) ?? null,
    dempet: verdi.dempet === true,
  }
}

/** Svaret fra `les_gruppechat` og `les_direktesamtale`, eller `null` uten formen. */
export function lesChatside(verdi: unknown): Chatside | null {
  if (!erObjekt(verdi)) return null
  return {
    meldinger: lesMeldinger(verdi.meldinger).sort((a, b) => a.nr - b.nr),
    flere_eldre: verdi.flere_eldre === true,
    siste_endring: tall(verdi.siste_endring),
    lest_til_nr: tall(verdi.lest_til_nr),
    kan_skrive: verdi.kan_skrive === true,
    kan_moderere: verdi.kan_moderere === true,
    lesere: lesLesere(verdi.lesere),
    grenser: lesGrenser(verdi.grenser),
    direkte: lesDirektemeta(verdi.direkte),
  }
}

/** Svaret fra `gruppechat_endringer`, eller `null` uten formen. */
export function lesChatendringer(verdi: unknown): Chatendringer | null {
  if (!erObjekt(verdi)) return null
  return {
    meldinger: lesMeldinger(verdi.meldinger).sort((a, b) => a.endring - b.endring),
    siste_endring: tall(verdi.siste_endring),
    flere: verdi.flere === true,
    ...(typeof verdi.frist === 'string' && !Number.isNaN(Date.parse(verdi.frist)) && { frist: verdi.frist }),
    ...(typeof verdi.kan_skrive === 'boolean' && { kan_skrive: verdi.kan_skrive }),
    ...('direkte' in verdi && { direkte: lesDirektemeta(verdi.direkte) }),
  }
}

/** Hele navnet på avsenderen. Over meldingen står det korte (`kortnavn`). */
export function avsendernavn(melding: Pick<Gruppemelding, 'forfatter'>): string {
  return melding.forfatter ? visningsnavn(melding.forfatter) : 'Slettet bruker'
}
