/**
 * Profilen en bruker har, og reglene for feltene i den.
 *
 * Delt mellom appen og Edge-funksjonene. Feltnavnene er de samme som i
 * `public.profiles`, slik at en rad kan leses rett inn uten oversettelseslag.
 */
import { APPNAVN } from './identitet.ts'

/** Rollene systemet har. Flere trengs ikke: enten er du admin, eller ikke. */
export const ROLLER = ['user', 'admin'] as const

export type Rolle = (typeof ROLLER)[number]

/** Lengste fornavn eller etternavn. Samme grense som databasen setter. */
export const NAVN_MEST = 60

/**
 * Avslaget når kontoen ikke har et aktivt medlemskap i et aktivt fagmiljø
 * (P2.0): en **intern protokolltekst**, ikke tekst for brukeren. Databasen
 * (`intern.krev_aktivt_medlemskap` m.fl.) og Edge-funksjonene sender den, og en
 * test holder dem like. Den har det gamle appnavnet og står uendret for alltid:
 * faner som kjører en eldre versjon av appen, kjenner bare denne setningen
 * (docs/nanomol-navnebytte.md, «Protokollteksten for avsluttet medlemskap»).
 * Appen viser den aldri rått, men
 * {@link AVSLUTTET_MEDLEMSKAP_VISNING} ({@link visningstekst}).
 */
export const AVSLUTTET_MEDLEMSKAP = 'Du har ikke lenger et aktivt medlemskap i OUSFAR.'

/** Det brukeren ser når medlemskapet er avsluttet. */
export const AVSLUTTET_MEDLEMSKAP_VISNING = `Du har ikke lenger et aktivt medlemskap i ${APPNAVN}.`

/**
 * Kjenner igjen avslaget uansett hvilket appnavn som står i det, så appen
 * forstår både protokollteksten og en eventuell senere ordlyd.
 */
const AVSLUTTET = /Du har ikke lenger et aktivt medlemskap i [^\s."]+\./

/** Sant når teksten (et svar fra serveren) sier at medlemskapet er avsluttet. */
export function erAvsluttetMedlemskap(tekst: string): boolean {
  return AVSLUTTET.test(tekst)
}

/** Teksten med avslaget gjort om til det brukeren skal se; ellers uendret. */
export function visningstekst(tekst: string): string {
  return tekst.replace(new RegExp(AVSLUTTET.source, 'g'), AVSLUTTET_MEDLEMSKAP_VISNING)
}

/** Bøtta profilbildene ligger i. Privat — se migrasjonen for policyene. */
export const AVATAR_BOTTE = 'avatarer'

/** Profilbildet lagres kvadratisk i denne størrelsen, som WebP. */
export const AVATAR_STORRELSE = 512

export interface Profil {
  id: string
  username: string
  first_name: string
  last_name: string
  role: Rolle
  avatar_path: string | null
  /**
   * Stillingen brukeren har oppgitt (`public.stillinger`), eller `null`.
   * Mangler der profilkortet er bygd av noe annet enn profilen selv (for
   * eksempel forfatteren av en melding).
   */
  stilling_id?: string | null
  must_change_password: boolean
  onboarding_completed: boolean
  created_at: string
  updated_at: string
}

/**
 * Feltene i en annen brukers profil som nettleseren får lese: profilkortet
 * (P2c, dataminimering), med stillingen (docs/stillinger.md). Rollen og kontostatusen leses bare av kontoen selv
 * (`min_profil()`) og av administrasjonen (`medlemsoversikt()`). Samme liste
 * som kolonnerettighetene i databasen; en test holder dem like.
 */
export const PROFILKORT = ['id', 'username', 'first_name', 'last_name', 'avatar_path', 'updated_at', 'stilling_id'] as const

/** Det en innlogget ser om en annen bruker. */
export type Profilkort = Pick<Profil, (typeof PROFILKORT)[number]>

/** Feltene en bruker selv får endre på sin egen profil. */
export interface Profilendring {
  first_name: string
  last_name: string
  avatar_path: string | null
}

export function erRolle(verdi: unknown): verdi is Rolle {
  return typeof verdi === 'string' && (ROLLER as readonly string[]).includes(verdi)
}

/** Trimmet, med gjentatte mellomrom slått sammen til ett. */
export function normaliserNavn(raatekst: string): string {
  return raatekst.trim().replace(/\s+/g, ' ')
}

/**
 * Feilen med et navnefelt, i vanlig språk — eller `null` når det er i orden.
 * `merkelapp` er navnet feltet har i grensesnittet, så meldingen kan vises
 * som den er.
 */
export function navnFeil(navn: string, merkelapp: string): string | null {
  if (navn === '') return `${merkelapp} må fylles ut.`
  if (navn.length > NAVN_MEST) return `${merkelapp} kan ha høyst ${NAVN_MEST} tegn.`
  return null
}

/**
 * Stien profilbildet til en bruker ligger på.
 *
 * Alltid den samme for samme bruker, så et nytt bilde erstatter det gamle i
 * stedet for å legge igjen en haug med gamle filer. Mappa er bruker-ID-en,
 * som er nettopp det Storage-policyene sammenligner mot.
 */
export function avatarSti(brukerId: string): string {
  return `${brukerId}/avatar.webp`
}

/** Navnet som vises: fornavn og etternavn, med brukernavnet som reserve. */
export function visningsnavn(profil: Pick<Profil, 'first_name' | 'last_name' | 'username'>): string {
  const navn = `${profil.first_name} ${profil.last_name}`.trim()
  return navn === '' ? profil.username : navn
}

/** Forbokstavene som vises når brukeren ikke har lagt inn et profilbilde. */
export function initialer(profil: Pick<Profil, 'first_name' | 'last_name' | 'username'>): string {
  const fra = (tekst: string) => tekst.trim().charAt(0).toUpperCase()
  const bokstaver = `${fra(profil.first_name)}${fra(profil.last_name)}`
  return bokstaver === '' ? fra(profil.username) : bokstaver
}

/** Det som trengs for å vise navnet til en bestemt bruker. */
export type Navnekort = Pick<Profil, 'id' | 'first_name' | 'last_name' | 'username'>

/** Sammenligningsnøkkelen for et navn: uten store bokstaver og ekstra mellomrom. */
const navnenokkel = (navn: string) => normaliserNavn(navn).toLocaleLowerCase('nb')

/** Lista delt i grupper med samme nøkkel, i rekkefølgen de først står. */
function grupper<T>(liste: readonly T[], nokkel: (verdi: T) => string): T[][] {
  const grupper = new Map<string, T[]>()
  for (const verdi of liste) {
    const n = nokkel(verdi)
    grupper.set(n, [...(grupper.get(n) ?? []), verdi])
  }
  return [...grupper.values()]
}

/**
 * De korte navnene på de som vises sammen, for eksempel de andre i en chat
 * (Peder 19.11.2026): bare fornavnet. Har flere samme fornavn, får de
 * forbokstaven i etternavnet («Ola N» og «Ola A»); har flere også den samme
 * forbokstaven, står hele navnet. Uten fornavn står {@link visningsnavn}.
 * Samme bruker telles én gang, og navnet hentes med bruker-ID-en.
 */
export function kortnavn(personer: Iterable<Navnekort>): Map<string, string> {
  const unike = [...new Map([...personer].map((p) => [p.id, p])).values()]
  const navn = new Map<string, string>()
  for (const p of unike) if (normaliserNavn(p.first_name) === '') navn.set(p.id, visningsnavn(p))
  const forbokstav = (p: Navnekort) => normaliserNavn(p.last_name).charAt(0).toLocaleUpperCase('nb')
  for (const sammeFornavn of grupper(
    unike.filter((p) => !navn.has(p.id)),
    (p) => navnenokkel(p.first_name),
  )) {
    for (const sammeBokstav of grupper(sammeFornavn, forbokstav)) {
      for (const p of sammeBokstav) {
        const fornavn = normaliserNavn(p.first_name)
        if (sammeFornavn.length === 1 || forbokstav(p) === '') navn.set(p.id, fornavn)
        else if (sammeBokstav.length === 1) navn.set(p.id, `${fornavn} ${forbokstav(p)}`)
        else navn.set(p.id, visningsnavn(p))
      }
    }
  }
  return navn
}
