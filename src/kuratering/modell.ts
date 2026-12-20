/**
 * Kurateringsgrenene slik appen ser dem (`docs/kurateringsgrener.md`): det
 * `kuratering_admin` gir tilbake, og navnene og reglene visningen trenger.
 * Databasen avgjør alt; dette er bare formen på svarene og ordene for dem.
 */
import { tidspunkt } from '../faginnhold/historikk'
import type { Stoffsidedata } from '../faginnhold/lesing'

export type Grenstatus =
  | 'arbeid'
  | 'klar'
  | 'tilbakemelding'
  | 'retting'
  | 'godkjent'
  | 'publisert'
  | 'stanset'
  | 'blokkert'
  | 'arkivert'

export type Grenart = 'kuratering' | 'de_novo' | 'gjenoppretting'

export const STATUSNAVN: Record<Grenstatus, string> = {
  arbeid: 'Under arbeid',
  klar: 'Til kontroll',
  tilbakemelding: 'Endringer etterspurt',
  retting: 'Rettes',
  godkjent: 'Godkjent',
  publisert: 'Publisert',
  stanset: 'Stanset',
  blokkert: 'Blokkert',
  arkivert: 'Forkastet',
}

export const ARTSNAVN: Record<Grenart, string> = {
  kuratering: 'Kuratering',
  de_novo: 'De novo-kuratering',
  gjenoppretting: 'Gjenoppretting',
}

/** Hvem som har neste handling i en aktiv gren. */
export const NESTE_HANDLING: Partial<Record<Grenstatus, string>> = {
  arbeid: 'kuratoren arbeider',
  retting: 'kuratoren retter',
  tilbakemelding: 'kuratoren skal rette',
  blokkert: 'kuratoren må oppdatere grenen',
  klar: 'kontrolløren vurderer',
  godkjent: 'klar til publisering',
  stanset: 'en administrator må gjenoppta den',
}

/** Statusene der grenen fortsatt kan endres eller publiseres. */
const AKTIVE: readonly Grenstatus[] = ['arbeid', 'klar', 'tilbakemelding', 'retting', 'godkjent', 'stanset', 'blokkert']

export function erAktiv(status: Grenstatus): boolean {
  return AKTIVE.includes(status)
}

/** Hvem som har neste handling i en aktiv gren. */
export type Ansvarlig = 'kontrolloren' | 'kuratoren' | 'administrator'

export const ANSVARLIGNAVN: Record<Ansvarlig, string> = {
  kontrolloren: 'Venter på kontrolløren',
  kuratoren: 'Venter på kuratoren',
  administrator: 'Venter på en administrator',
}

export function ansvarlig(status: Grenstatus): Ansvarlig | null {
  if (!erAktiv(status)) return null
  return status === 'klar' ? 'kontrolloren' : status === 'stanset' ? 'administrator' : 'kuratoren'
}

/**
 * De aktive grenene etter hvem som har neste handling, i rekkefølgen over, og
 * den som har ventet lengst først i hver gruppe. Grupper uten grener er ikke med.
 */
export function etterAnsvar(grener: readonly Grensammendrag[]): { ansvarlig: Ansvarlig; grener: Grensammendrag[] }[] {
  const siden = (g: Grensammendrag) => Date.parse(g.status_kl ?? g.oppdatert_kl) || 0
  return (Object.keys(ANSVARLIGNAVN) as Ansvarlig[])
    .map((a) => ({ ansvarlig: a, grener: grener.filter((g) => ansvarlig(g.status) === a).sort((x, y) => siden(x) - siden(y)) }))
    .filter((g) => g.grener.length > 0)
}

const antallTekst = (n: number, entall: string, flertall: string) => `${n} ${n === 1 ? entall : flertall}`

/**
 * Hva som venter i en aktiv gren, i ord: neste handling og siden når, trådene
 * som venter på kuratoren, og de sperrende trådene som hindrer godkjenning.
 */
export function hvaSomVenter(gren: Grensammendrag): string[] {
  const neste = NESTE_HANDLING[gren.status]
  if (!erAktiv(gren.status) || !neste) return []
  const kl = gren.status_kl ? tidspunkt(gren.status_kl) : ''
  return [
    `Neste: ${neste}${gren.status === 'klar' ? ` runde ${gren.runde}` : ''}${kl ? ` (siden ${kl})` : ''}`,
    gren.venter_pa_kurator ? `${antallTekst(gren.venter_pa_kurator, 'tråd venter', 'tråder venter')} på svar fra kuratoren` : '',
    gren.apne_sperrer ? `${antallTekst(gren.apne_sperrer, 'sperrende tråd', 'sperrende tråder')} hindrer godkjenning` : '',
  ].filter(Boolean)
}

/** Det kuratoren sist sa den gjorde. */
export interface Aktivitet {
  tekst: string
  seksjon?: string
  objekt?: string
  kl: string
}

/** Den lille statusen til en gren (`status`), uten fagtekst: det appen spør etter for å se om noe er nytt. */
export interface Grenstatusdata {
  id: string
  status: Grenstatus
  revisjon: number
  runde: number
  blindfase: boolean
  aktivitet?: Aktivitet
  oppdatert_kl: string
  /** Sist kuratoren gjorde noe i denne grenen. */
  kurator_sist_kl?: string
  apne_sperrer: number
  /** Den siste hendelsen i grenen utenom aktiviteten; øker ved hver revisjon, kommentar, dokument og vurdering. */
  endring: number
}

/** Hva agenten gjør, slik «Følg agenten» viser det. */
export type Agenttilstand = 'aktiv' | 'venter' | 'stanset' | 'avsluttet' | 'brutt'

export const AGENTTILSTANDSNAVN: Record<Agenttilstand, string> = {
  aktiv: 'Agenten arbeider',
  venter: 'Venter',
  stanset: 'Stanset',
  avsluttet: 'Avsluttet',
  brutt: 'Tilkoblingen er brutt',
}

/** Hvor lenge en melding fra kuratoren regnes som tegn på at den arbeider. */
export const AKTIV_I_MINUTTER = 10

/** Statusene der kuratoren har neste handling. */
const KURATORENS_TUR: readonly Grenstatus[] = ['arbeid', 'retting', 'blokkert', 'tilbakemelding']

/**
 * Hva agenten gjør ut fra statusen. «Aktiv» bare med belegg: kuratoren har
 * meldt aktivitet eller gjort noe i denne grenen de siste minuttene, og det
 * er dens tur.
 */
export function agenttilstand(status: Grenstatusdata | null, brutt: boolean, naa = Date.now()): Agenttilstand {
  if (brutt) return 'brutt'
  if (!status) return 'venter'
  if (status.status === 'stanset') return 'stanset'
  if (!erAktiv(status.status)) return 'avsluttet'
  const sist = Math.max(Date.parse(status.aktivitet?.kl ?? '') || 0, Date.parse(status.kurator_sist_kl ?? '') || 0)
  return KURATORENS_TUR.includes(status.status) && naa - sist < AKTIV_I_MINUTTER * 60_000 ? 'aktiv' : 'venter'
}

/**
 * Om noe i grenen er endret siden den ble lest, så den må leses på nytt: en
 * ny hendelse (en revisjon, en kommentar, et svar, et dokument, en vurdering)
 * eller en annen status. Aktiviteten alene teller ikke.
 */
export function grenenErEndret(
  gren: Pick<Grensammendrag, 'status' | 'revisjon' | 'runde'> & { traader?: Traad[]; endring?: number },
  status: Grenstatusdata,
): boolean {
  const sperrer = (gren.traader ?? []).filter((t) => t.status === 'apen' && t.art === 'sperrende').length
  return (
    status.endring > (gren.endring ?? 0) ||
    status.revisjon !== gren.revisjon ||
    status.status !== gren.status ||
    status.runde !== gren.runde ||
    status.apne_sperrer !== sperrer
  )
}

/** En KI-agent som kan arbeide i grenene (`agenter`). */
export interface Agentinfo {
  agent: string
  navn: string
  roller: ('kurator' | 'kontrollor')[]
  aktiv: boolean
  har_nokkel: boolean
  nokkel_kl?: string
  sist_sett_kl?: string
}

export const ROLLENAVN: Record<Agentinfo['roller'][number], string> = { kurator: 'Kurator', kontrollor: 'Kontrollør' }

/** Adressene en agent kaller med nøkkelen: HTTP, og MCP med nøkkelen i adressen for klienter som ikke kan sende den som overskrift. */
export function agentadresser(opphav: string, nokkel: string): { http: string; mcp: string } {
  return { http: `${opphav}/api/kuratering`, mcp: `${opphav}/api/kuratering-mcp?nokkel=${encodeURIComponent(nokkel)}` }
}

/** En gren kort, uten fagtekst (`kuratering.sammendrag`). */
export interface Grensammendrag {
  id: string
  stoff: string
  navn?: string
  art: Grenart
  formaal: string
  status: Grenstatus
  status_grunn?: string
  /** Når grenen fikk statusen den har. */
  status_kl?: string
  runde: number
  revisjon: number
  blindfase: boolean
  /** Åpne sperrende tråder, og åpne tråder som venter på svar fra kuratoren; bare i aktive grener. */
  apne_sperrer?: number
  venter_pa_kurator?: number
  kurator?: string
  opprettet_av?: string
  grunnversjon: number
  konflikt: boolean
  teknisk_ok?: boolean
  aktivitet?: Aktivitet
  opprettet_kl: string
  oppdatert_kl: string
  publisert_kl?: string
  publisert_versjon?: number
}

/** Prøvepubliseringen av en revisjon. */
export interface Teknisk {
  ok: boolean
  feil?: string
  kode?: string
  detalj?: string
  /**
   * Årsaken når feilen har en egen: `utkast_i_veien` når noe grenen endrer, har et upublisert utkast fra
   * vanlig redigering (koden er `PT409`, men det løses i appen, ikke ved å lese grenen på nytt).
   */
  aarsak?: string
  /** Objektene årsaken gjelder. */
  objekter?: { id: string; type: string }[]
  rapport_ok: boolean
  rapportfeil?: string
  seksjoner?: { seksjon: string; art: string }[]
  kontrollert_kl: string
  /**
   * Datoen forhåndsvisningen ble slettet for å spare plass: i mellomrevisjonene, og i
   * alle revisjonene når kurateringen er publisert (docs/kurateringsgrener.md, «Historikken»).
   */
  forhandsvisning_fjernet?: string
  /** Datoen tilstanden ble slettet etter at grenen var avsluttet; bare i mellomrevisjoner (docs/kurateringsgrener.md, «Historikken»). */
  tilstand_fjernet?: string
}

/**
 * Hvorfor revisjonen ikke har noen forhåndsvisning, i én setning.
 * `publisertSom` er versjonen siden vises som i stedet ({@link publisertVisning}).
 */
export function uteblittForhandsvisning(teknisk: Teknisk | undefined, publisertSom: number | null = null): string {
  if (!teknisk?.forhandsvisning_fjernet) return `Revisjonen har ingen forhåndsvisning fordi prøvepubliseringen feilet: ${teknisk?.feil ?? 'ukjent feil'}`
  return publisertSom === null
    ? 'Forhåndsvisningen av denne revisjonen er slettet for å spare plass. Tilstanden, vurderingene og hendelsene står.'
    : `Forhåndsvisningen fra kurateringen er slettet for å spare plass. Siden vises slik den ble publisert, som versjon ${publisertSom}.`
}

/** Fagsiden og bivirkningene slik de blir publisert, i samme form som `les_stoff` og `les_bivirkninger`. */
export interface Forhandsvisning {
  stoff: Partial<Stoffsidedata> | null
  bivirkninger: unknown
}

export interface Grenrevisjon {
  revisjon: number
  fingeravtrykk: string
  melding?: string
  av?: string
  kl: string
  teknisk?: Teknisk
  forhandsvisning?: Forhandsvisning
}

export interface Vurdering {
  revisjon: number
  beslutning: 'godkjent' | 'endringer'
  begrunnelse: string
  av: string
  kl: string
  /** Vurderingen som gjelder revisjonen som vises: den siste av den. */
  gjelder_denne: boolean
}

export interface Grenhendelse {
  hendelse: string
  fra?: Grenstatus
  til?: Grenstatus
  revisjon: number
  av?: string
  data?: Record<string, unknown>
  kl: string
}

/** Det en kommentartråd er festet til. */
export interface Anker {
  objekt?: string
  felt?: string
  seksjon?: string
  referanse?: string
  kilde?: string
  dokument?: string
}

export interface Kommentar {
  id: string
  handling: 'kommentar' | 'lukket' | 'gjenapnet'
  tekst: string
  revisjon: number
  av?: string
  /** Skrevet av kuratoren av grenen. */
  kurator?: boolean
  kl: string
}

/** En kommentartråd i en gren (`kuratering.traader`). */
export interface Traad {
  id: string
  art: 'merknad' | 'sperrende'
  anker?: Anker
  revisjon: number
  status: 'apen' | 'lukket'
  venter_pa_kurator?: boolean
  apnet_av?: string
  kommentarer: Kommentar[]
}

/** En gren i sin helhet (`kuratering.detaljer`). */
export interface Grendetaljer extends Grensammendrag {
  grenrevisjon: Grenrevisjon | null
  /** Grunnversjonen i samme form som `les_sideversjon`. */
  grunnlag: Sideversjonsdata | null
  vurderinger: Vurdering[]
  hendelser: Grenhendelse[]
  dokumenter: { art: string; versjon: number; kl: string }[]
  hindringer: string[]
  manglende_dokumenter: string[]
  /** Hvor langt grenen var kommet da den ble lest (`Grenstatusdata.endring`). */
  endring?: number
  /** Bare når grenen nettopp er laget av en gjenoppretting. */
  merknader?: string[]
  /** Kommentartrådene, sperrende og åpne først. */
  traader?: Traad[]
}

/**
 * Versjonen en publisert kuratering vises som når forhåndsvisningen er
 * slettet: den siste revisjonen er den som ble publisert, og det som ble
 * publisert, står som sideversjonen. `null` ellers.
 */
export function publisertVisning(gren: Grendetaljer): number | null {
  const r = gren.grenrevisjon
  const slettet = r && !r.forhandsvisning && r.teknisk?.forhandsvisning_fjernet
  return slettet && gren.status === 'publisert' && r.revisjon === gren.revisjon ? (gren.publisert_versjon ?? null) : null
}

/** Hvem som sto for en versjon, slik endringsloggen viser det. */
export interface Versjonsendring {
  aktor?: string
  art?: string
  agent?: string
  fornavn?: string
  etternavn?: string
  oppsummering?: string
}

export type Versjonsopphav = 'basis' | 'publisering' | 'gren' | 'gjenoppretting'

export const OPPHAVSNAVN: Record<Versjonsopphav, string> = {
  basis: 'Utgangspunkt',
  publisering: 'Publisering',
  gren: 'Kuratering',
  gjenoppretting: 'Gjenoppretting',
}

/** Én versjon i lista (`les_sideversjoner`). */
export interface Versjonsinfo {
  nr: number
  opphav: Versjonsopphav
  opprettet_kl: string
  fingeravtrykk: string
  endring?: Versjonsendring
  antall?: { elementer: number; referanser: number; bivirkninger: number }
}

/** Én versjon med innholdet (`les_sideversjon`). */
export interface Sideversjonsdata extends Partial<Stoffsidedata> {
  versjon: Versjonsinfo
}

/** Hvem en versjon kom fra, til visning: agenten, eller personen. */
export function versjonensOpphav(endring: Versjonsendring | undefined): string {
  if (!endring) return ''
  if (endring.agent) return endring.agent
  return [endring.fornavn, endring.etternavn].filter(Boolean).join(' ')
}

/** Kort om en versjon: opphavet, når og hvem. */
export function versjonslinje(v: Versjonsinfo): string {
  return [OPPHAVSNAVN[v.opphav], tidspunkt(v.opprettet_kl), versjonensOpphav(v.endring)].filter(Boolean).join(' · ')
}

/** Om en administrator kan publisere grenen nå. */
export function kanPubliseres(gren: Pick<Grendetaljer, 'status' | 'art' | 'hindringer'>): boolean {
  const status = gren.status === 'godkjent' || (gren.art === 'gjenoppretting' && gren.status === 'arbeid')
  return status && gren.hindringer.length === 0
}

/**
 * Om kontrollrunden grenen står i, gjelder den samme revisjonen som en
 * tidligere runde: kuratoren har svart på vurderingen uten å endre noe
 * (`uten_endringer` i hendelsen `til_kontroll`). Da er det svarene som er nye.
 */
export function rundeUtenEndringer(gren: Pick<Grendetaljer, 'runde' | 'revisjon' | 'hendelser'>): boolean {
  const sist = gren.hendelser.find((h) => h.hendelse === 'til_kontroll')
  return sist?.data?.uten_endringer === true && sist.data.runde === gren.runde && sist.revisjon === gren.revisjon
}
