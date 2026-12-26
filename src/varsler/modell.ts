/**
 * Varslene: kategoriene og valgene, varslene fra databasen og fra
 * endringsloggen, og tekstene de vises med. Alt her er rene funksjoner;
 * kallene står i `api.ts`, og hvordan databasen lager varslene, i migrasjonen
 * `*_varsler.sql` og i `docs/varsler.md`.
 */
import { navneliste, oppramsing } from '@delt/oppramsing'
import { sammenlignVersjon, varslesIBjella, type Endring, type Endringsmerke } from '../domain/versjon'
import { PANELREKKEFOLGE, panelFor } from '../faginnhold/paneler'
import { erObjekt, tekst, tekstEllerNull } from '../domain/lesing'
import { lesDiskusjonsside, type Diskusjonsside } from '../diskusjoner/modell'

/* --- Kategoriene ----------------------------------------------------------- */

/**
 * Det kategoriene gjelder, i den rekkefølgen innstillingene viser dem: hver
 * gruppe får sin overskrift, med kategoriene sine under.
 */
export const VARSELGRUPPER = {
  fortolkning: { tittel: 'Faglige varsler' },
  ideer: { tittel: 'Idéer' },
  diskusjoner: { tittel: 'Diskusjoner' },
  grupper: { tittel: 'Grupper' },
  forslag: { tittel: 'Endringsforslag' },
  favoritter: { tittel: 'Favorittsider' },
  vaktplan: { tittel: 'Vaktplan' },
  appen: { tittel: 'Appen' },
} as const satisfies Record<string, { tittel: string }>

export type Varselgruppe = keyof typeof VARSELGRUPPER

export const GRUPPEREKKEFOLGE = Object.keys(VARSELGRUPPER) as Varselgruppe[]

export interface Varselkategoridefinisjon {
  /** Hva kategorien gjelder: overskriften den står under i innstillingene. */
  gruppe: Varselgruppe
  /** Det brukeren leser i innstillingene. */
  tittel: string
  /** Alle får disse, og de kan ikke slås av. */
  obligatorisk: boolean
  /** Om kategorien er på før brukeren har valgt noe. */
  standard: boolean
  /** Bare for dem som kan behandle endringsforslag; de andre ser den ikke i innstillingene. */
  bareForBehandlere?: boolean
  /**
   * Kategorien har et annet, naturlig sted enn bjella (som chatten), og verken
   * vises, telles eller kan velges der. Databasen kan ha eldre varsler i den.
   */
  utenforBjella?: true
  /**
   * Obligatorisk og bare for dem det gjelder (som vaktforespørslene i
   * Personal): står i bjella, men ikke blant valgene, der den bare ville vært
   * en bryter som ikke kan slås av, også for dem som aldri får den.
   */
  utenValg?: true
}

/**
 * Kategoriene, i den rekkefølgen innstillingene viser dem innenfor gruppen.
 * `funksjonalitet` og `kritisk_faglig` kommer fra endringsloggen;
 * de øvrige fra databasen (`public.varselkategori`).
 */
export const VARSELKATEGORIER = {
  fortolkning: {
    gruppe: 'fortolkning',
    tittel: 'Endringer i fortolkningen',
    obligatorisk: true,
    standard: true,
  },
  kritisk_faglig: {
    gruppe: 'fortolkning',
    tittel: 'Kritiske faglige sikkerhetsmeldinger',
    obligatorisk: true,
    standard: true,
  },
  mine_ideer: {
    gruppe: 'ideer',
    tittel: 'Kommentarer til mine idéer og kommentarer',
    obligatorisk: true,
    standard: true,
  },
  aktive_ideer: {
    gruppe: 'ideer',
    tittel: 'Kommentarer til idéer jeg har vært aktiv i',
    obligatorisk: false,
    standard: true,
  },
  nye_ideer: {
    gruppe: 'ideer',
    tittel: 'Nye idéer',
    obligatorisk: false,
    standard: false,
  },
  mine_diskusjoner: {
    gruppe: 'diskusjoner',
    tittel: 'Kommentarer i mine diskusjoner',
    obligatorisk: true,
    standard: true,
  },
  aktive_diskusjoner: {
    gruppe: 'diskusjoner',
    tittel: 'Kommentarer i diskusjoner jeg har vært aktiv i',
    obligatorisk: false,
    standard: true,
  },
  gruppeideer: {
    gruppe: 'grupper',
    tittel: 'Nye idéer i gruppene mine',
    obligatorisk: false,
    standard: true,
  },
  gruppeoppgaver: {
    gruppe: 'grupper',
    tittel: 'Oppgaver og idéene mine i gruppene',
    obligatorisk: false,
    standard: true,
  },
  // Uleste chatmeldinger står på chatknappen og i samtalelista (docs/gruppechat.md,
  // «Uleste»). Databasen lager ikke lenger varsler i kategorien; de eldre står leste.
  gruppechat: {
    gruppe: 'grupper',
    tittel: 'Nye meldinger i gruppechattene',
    obligatorisk: false,
    standard: false,
    utenforBjella: true,
  },
  mine_forslag: {
    gruppe: 'forslag',
    tittel: 'Mine endringsforslag',
    obligatorisk: true,
    standard: true,
  },
  forslag_til_behandling: {
    gruppe: 'forslag',
    tittel: 'Forslag til behandling',
    obligatorisk: false,
    standard: true,
    bareForBehandlere: true,
  },
  funksjonalitet: {
    gruppe: 'appen',
    tittel: 'Vesentlige kliniske funksjonsendringer',
    obligatorisk: false,
    standard: true,
  },
  favoritter: {
    gruppe: 'favoritter',
    tittel: 'Endringer på mine favorittsider',
    obligatorisk: false,
    standard: false,
  },
  favorittdiskusjoner: {
    gruppe: 'favoritter',
    tittel: 'Nye diskusjoner på mine favorittsider',
    obligatorisk: false,
    standard: false,
  },
  // Forespørsler om å overta eller bytte vakter, og utfallet (#1242, docs/personal.md §6.7).
  vaktforesporsler: {
    gruppe: 'vaktplan',
    tittel: 'Vaktforespørsler',
    obligatorisk: true,
    standard: true,
    utenValg: true,
  },
  // Bare til systemarkitektene, når plassen i databasen eller disken trenger tilsyn (#1286, docs/db-maling.md).
  drift: {
    gruppe: 'appen',
    tittel: 'Driften av appen',
    obligatorisk: true,
    standard: true,
    utenValg: true,
  },
} as const satisfies Record<string, Varselkategoridefinisjon>

export type Varselkategori = keyof typeof VARSELKATEGORIER

export const KATEGORIREKKEFOLGE = Object.keys(VARSELKATEGORIER) as Varselkategori[]

/** Om kategorien hører til bjella. */
const iBjella = (kategori: Varselkategori): boolean => !(VARSELKATEGORIER[kategori] as Varselkategoridefinisjon).utenforBjella

/**
 * Gruppene med kategoriene sine, slik innstillingene viser dem. Grupper uten
 * kategorier er utelatt, kategoriene bare for behandlerne av endringsforslag
 * for alle andre, og kategoriene utenfor bjella og uten valg for alle.
 */
export function kategorierIGrupper(behandler = true): { gruppe: Varselgruppe; kategorier: Varselkategori[] }[] {
  const synlig = (k: Varselkategori) => {
    const d: Varselkategoridefinisjon = VARSELKATEGORIER[k]
    return iBjella(k) && !d.utenValg && (behandler || !d.bareForBehandlere)
  }
  return GRUPPEREKKEFOLGE.map((gruppe) => ({
    gruppe,
    kategorier: KATEGORIREKKEFOLGE.filter((k) => VARSELKATEGORIER[k].gruppe === gruppe && synlig(k)),
  })).filter((g) => g.kategorier.length > 0)
}

/** Kategoriene databasen lager varsler i. Samme verdier, i samme rekkefølge, som `public.varselkategori`. */
export const DATABASEKATEGORIER = [
  'fortolkning',
  'mine_ideer',
  'aktive_ideer',
  'favoritter',
  'nye_ideer',
  'mine_diskusjoner',
  'aktive_diskusjoner',
  'favorittdiskusjoner',
  'mine_forslag',
  'forslag_til_behandling',
  'gruppeideer',
  'gruppeoppgaver',
  'gruppechat',
  'vaktforesporsler',
  'drift',
] as const satisfies readonly Varselkategori[]
export type Databasekategori = (typeof DATABASEKATEGORIER)[number]

function erDatabasekategori(verdi: unknown): verdi is Databasekategori {
  return typeof verdi === 'string' && (DATABASEKATEGORIER as readonly string[]).includes(verdi)
}

/* --- Valgene --------------------------------------------------------------- */

/** Brukerens valg for de valgfrie kategoriene. Det som ikke er valgt, har standarden. */
export type Varselvalg = Partial<Record<Varselkategori, boolean>>

/** Nøkkelen valgene lagres under i brukerinnstillingene. */
export const VALGNOKKEL = 'varsler.valg'

export function lesVarselvalg(verdi: unknown): Varselvalg {
  if (!erObjekt(verdi)) return {}
  const valg: Varselvalg = {}
  for (const kategori of KATEGORIREKKEFOLGE) {
    const pa = verdi[kategori]
    if (typeof pa === 'boolean') valg[kategori] = pa
  }
  return valg
}

/**
 * Om brukeren skal se varsler i kategorien i bjella. De obligatoriske er
 * alltid på, og kategoriene utenfor bjella alltid av, uansett et eldre valg.
 */
export function erValgt(kategori: Varselkategori, valg: Varselvalg): boolean {
  const definisjon: Varselkategoridefinisjon = VARSELKATEGORIER[kategori]
  if (!iBjella(kategori)) return false
  return definisjon.obligatorisk || (valg[kategori] ?? definisjon.standard)
}

/* --- Endringsloggen -------------------------------------------------------- */

/**
 * Hvor langt brukeren er kommet i endringsloggen: føringene til og med `fra`
 * er ikke varsler, `lest` er de nyere som er lest, og `arkivert` de av dem
 * som er lagt i arkivet.
 */
export interface Endringsloggstatus {
  fra: string
  lest: string[]
  arkivert: string[]
}

/** Nøkkelen statusen lagres under i brukerinnstillingene. */
export const ENDRINGSLOGGNOKKEL = 'varsler.endringslogg'

/** Hvor lenge et lest varsel blir stående. Samme frist som `intern.varselfrist()`. */
export const VARSELFRIST_DAGER = 30

function erVersjon(verdi: unknown): verdi is string {
  return typeof verdi === 'string' && /^\d+\.\d+\.\d+$/.test(verdi)
}

export function lesEndringsloggstatus(verdi: unknown): Endringsloggstatus | null {
  if (!erObjekt(verdi) || !erVersjon(verdi.fra)) return null
  const versjoner = (liste: unknown) => (Array.isArray(liste) ? liste.filter(erVersjon) : [])
  return { fra: verdi.fra, lest: versjoner(verdi.lest), arkivert: versjoner(verdi.arkivert) }
}

/**
 * Der en ny bruker begynner: den nyeste varslingsverdige føringen er et varsel,
 * resten er historie. Da får alle med seg det siste som er gjort, men ikke
 * hele loggen.
 */
export function startstatus(logg: readonly Endringsmerke[]): Endringsloggstatus {
  return { fra: logg.filter(varslesIBjella)[1]?.versjon ?? '0.0.0', lest: [], arkivert: [] }
}

/** Kritiske meldinger går først, deretter endret fortolkning og vesentlige funksjonsendringer. */
export function endringskategori(endring: Endring): 'kritisk_faglig' | 'fortolkning' | 'funksjonalitet' {
  if (endring.kritiskFagligVarsel) return 'kritisk_faglig'
  return endring.endrerFortolkning ? 'fortolkning' : 'funksjonalitet'
}

/** Midt på dagen føringen er datert, så den sorteres med dagens andre varsler. */
function endringstid(endring: Pick<Endring, 'dato'>): string {
  return new Date(`${endring.dato}T12:00:00`).toISOString()
}

function erGammel(endring: Pick<Endring, 'dato'>, naa: Date): boolean {
  return naa.getTime() - new Date(endringstid(endring)).getTime() > VARSELFRIST_DAGER * 86_400_000
}

export interface Endringsvarsel {
  kilde: 'endringslogg'
  id: string
  kategori: 'kritisk_faglig' | 'fortolkning' | 'funksjonalitet'
  endring: Endring
  oppdatert_kl: string
  lest: boolean
  arkivert: boolean
}

/**
 * Føringene som er varsler: de nyere enn `fra` som varsles, uleste, og leste
 * fra de siste 30 dagene. `logg` trenger bare ha føringene som varsles i
 * bjella (`VARSLEDE_ENDRINGER`).
 */
export function endringsvarsler(logg: readonly Endring[], status: Endringsloggstatus, naa: Date = new Date()): Endringsvarsel[] {
  return logg
    .filter((endring) => varslesIBjella(endring) && sammenlignVersjon(endring.versjon, status.fra) > 0)
    .map((endring) => ({
      kilde: 'endringslogg' as const,
      id: `endring:${endring.versjon}`,
      kategori: endringskategori(endring),
      endring,
      oppdatert_kl: endringstid(endring),
      lest: status.lest.includes(endring.versjon),
      arkivert: status.arkivert.includes(endring.versjon),
    }))
    .filter((varsel) => !varsel.lest || !erGammel(varsel.endring, naa))
}

/**
 * Statusen med `versjoner` merket lest. `fra` flyttes forbi de eldste leste (og
 * de som ikke varsles) som har passert fristen, så lista over leste og
 * arkiverte ikke vokser.
 */
export function merkEndringerLest(
  logg: readonly Endringsmerke[],
  status: Endringsloggstatus,
  versjoner: readonly string[],
  naa: Date = new Date(),
): Endringsloggstatus {
  const lest = new Set([...status.lest, ...versjoner])
  let fra = status.fra
  const nyere = logg.filter((e) => sammenlignVersjon(e.versjon, fra) > 0).reverse()
  for (const endring of nyere) {
    if ((varslesIBjella(endring) && !lest.has(endring.versjon)) || !erGammel(endring, naa)) break
    fra = endring.versjon
  }
  const beholdt = (versjoner: Set<string>) =>
    logg.filter((e) => versjoner.has(e.versjon) && sammenlignVersjon(e.versjon, fra) > 0).map((e) => e.versjon)
  return { fra, lest: beholdt(lest), arkivert: beholdt(new Set(status.arkivert.filter((v) => lest.has(v)))) }
}

/** Statusen med `versjoner` lagt i arkivet, og dermed lest. */
export function arkiverEndringer(
  logg: readonly Endringsmerke[],
  status: Endringsloggstatus,
  versjoner: readonly string[],
  naa: Date = new Date(),
): Endringsloggstatus {
  return merkEndringerLest(logg, { ...status, arkivert: [...new Set([...status.arkivert, ...versjoner])] }, versjoner, naa)
}

/** Statusen med `versjoner` hentet fram fra arkivet. De står som leste. */
export function gjenopprettEndringer(status: Endringsloggstatus, versjoner: readonly string[]): Endringsloggstatus {
  return { ...status, arkivert: status.arkivert.filter((v) => !versjoner.includes(v)) }
}

/* --- Varslene fra databasen ------------------------------------------------ */

/** Et publisert fortolkningsobjekt slik varselet viser det. */
export interface Fortolkningsobjekt {
  id: string
  type: 'kommentar' | 'intervallregelsett' | 'scenarioregelsett' | 'thc_regelsett'
  /** Kommentarens navn, eller analyttkodene regelsettet gjelder. */
  navn: string | null
  /** Koden reglene står under på stoffsiden, når den er kjent. */
  analyttkode: string | null
}

export interface Hendelse {
  kl: string
  /** Hvem som gjorde det. */
  av: string | null
  /** En ny kommentar på idéen eller i diskusjonen, og hvem den svarer. */
  kommentar?: string
  svarTil?: string | null
  /** Det som ble publisert i fortolkningen. */
  objekt?: Fortolkningsobjekt | null
  /** Favorittsiden som ble endret, og delene av den (`SIDENAVN` eller panelnøkler). */
  side?: Favorittside | null
  deler?: string[]
  /** Endringsforslaget, og hva som skjedde med det (en art fra forslagets tidslinje). */
  forslag?: Varselforslag | null
  /** Oppgaven i en gruppe hendelsen gjelder, når den gjelder en. */
  gruppeoppgave?: Varselgruppeoppgave | null
  /** Hva som skjedde: en art fra forslagets tidslinje, eller fra behandlingen i en gruppe (`GRUPPEHANDLINGER`). */
  art?: string
  /** Teksten eierprosjektet skrev (vaktforespørslene), og stedet i appen varselet leder til. */
  tekst?: string
  sti?: string
  /** Den samme teksten i deler, med vakten som pille (vaktforespørslene; leses av Personal). */
  tekstdeler?: unknown
  /** I et testmiljø: den syntetiske medarbeideren varselet gjelder («Vis som»). */
  til?: string
}

/** En gruppe slik et varsel navngir den. */
export interface Varselgrupperef {
  id: string
  navn: string
}

/** En oppgave i en gruppe slik et varsel viser den. */
export interface Varselgruppeoppgave {
  id: string
  tittel: string
  gruppe: Varselgrupperef
}

/** Et endringsforslag slik et varsel viser det: forslaget og ressursen det gjelder. */
export interface Varselforslag {
  id: string
  ressurs: Varselressurs
}

/** En fagside eller et regelsett, slik et forslagsvarsel navngir den. */
export interface Varselressurs {
  type: string
  navn: string | null
  analyttkode: string | null
}

/** En fagside slik et favorittvarsel viser den: navnet og stoffets nøkkel. */
export interface Favorittside {
  id: string
  navn: string
  stoff: string
}

export interface Databasevarsel {
  kilde: 'database'
  id: string
  kategori: Databasekategori
  /** Idéen varselet gjelder, med gruppen den hører til når den er en gruppeidé. */
  ide: { id: string; tittel: string; forfatterId: string | null; gruppe: Varselgrupperef | null } | null
  /** Tråden varselet gjelder, i kategoriene for diskusjonene. */
  diskusjon?: Varseldiskusjon | null
  /** Eldste først. */
  hendelser: Hendelse[]
  oppdatert_kl: string
  lest: boolean
  arkivert: boolean
}

/** En tråd slik et varsel viser den: overskriften, og siden den står på. */
export interface Varseldiskusjon {
  id: string
  tittel: string
  side: Diskusjonsside
  forfatterId: string | null
}

export type Varsel = Databasevarsel | Endringsvarsel

export interface Varselliste {
  /** Når lista ble lest: varslene merkes lest slik de var da. */
  lest_kl: string
  varsler: Databasevarsel[]
}

const OBJEKTTYPER = ['kommentar', 'intervallregelsett', 'scenarioregelsett', 'thc_regelsett'] as const

function lesObjekt(verdi: unknown): Fortolkningsobjekt | null {
  if (!erObjekt(verdi) || !(OBJEKTTYPER as readonly unknown[]).includes(verdi.type)) return null
  return {
    id: tekst(verdi.id),
    type: verdi.type as Fortolkningsobjekt['type'],
    navn: tekstEllerNull(verdi.navn),
    analyttkode: tekstEllerNull(verdi.analyttkode),
  }
}

function lesSide(verdi: unknown): Favorittside | null {
  if (!erObjekt(verdi)) return null
  const side = { id: tekst(verdi.id), navn: tekst(verdi.navn), stoff: tekst(verdi.stoff) }
  return side.id && side.stoff ? side : null
}

function lesForslag(verdi: unknown): Varselforslag | null {
  if (!erObjekt(verdi) || !tekst(verdi.id) || !erObjekt(verdi.ressurs)) return null
  const r = verdi.ressurs
  return { id: tekst(verdi.id), ressurs: { type: tekst(r.type), navn: tekstEllerNull(r.navn), analyttkode: tekstEllerNull(r.analyttkode) } }
}

function lesGrupperef(verdi: unknown): Varselgrupperef | null {
  return erObjekt(verdi) && tekst(verdi.id) ? { id: tekst(verdi.id), navn: tekst(verdi.navn) } : null
}

function lesGruppeoppgave(verdi: unknown): Varselgruppeoppgave | null {
  if (!erObjekt(verdi) || !tekst(verdi.id)) return null
  const gruppe = lesGrupperef(verdi.gruppe)
  return gruppe ? { id: tekst(verdi.id), tittel: tekst(verdi.tittel), gruppe } : null
}

function lesHendelse(verdi: unknown): Hendelse | null {
  if (!erObjekt(verdi)) return null
  const hendelse: Hendelse = { kl: tekst(verdi.kl), av: tekstEllerNull(verdi.av) }
  // Idéene sier `kommentar`, diskusjonene `innlegg`: begge er en ny kommentar.
  const kommentar = 'kommentar' in verdi ? verdi.kommentar : 'innlegg' in verdi ? verdi.innlegg : undefined
  if (kommentar !== undefined) {
    hendelse.kommentar = tekst(kommentar)
    hendelse.svarTil = tekstEllerNull(verdi.svar_til)
  }
  if ('objekt' in verdi) hendelse.objekt = lesObjekt(verdi.objekt)
  if ('side' in verdi) {
    hendelse.side = lesSide(verdi.side)
    hendelse.deler = Array.isArray(verdi.deler) ? verdi.deler.filter((d): d is string => typeof d === 'string') : []
  }
  if ('forslag' in verdi) hendelse.forslag = lesForslag(verdi.forslag)
  if ('gruppeoppgave' in verdi) hendelse.gruppeoppgave = lesGruppeoppgave(verdi.gruppeoppgave)
  if ('art' in verdi) hendelse.art = tekst(verdi.art)
  if (typeof verdi.tekst === 'string') hendelse.tekst = verdi.tekst
  // Delene leses av eierprosjektet (Personal), som tegner dem; her bare videre.
  if (Array.isArray(verdi.tekstdeler)) hendelse.tekstdeler = verdi.tekstdeler
  if (typeof verdi.til === 'string') hendelse.til = verdi.til
  // Bare en adresse i appen (`#/…`), aldri en lenke ut.
  if (typeof verdi.sti === 'string' && verdi.sti.startsWith('#/')) hendelse.sti = verdi.sti
  return hendelse
}

function lesDatabasevarsel(verdi: unknown): Databasevarsel | null {
  if (!erObjekt(verdi) || !erDatabasekategori(verdi.kategori)) return null
  const hendelser = (Array.isArray(verdi.hendelser) ? verdi.hendelser : [])
    .map(lesHendelse)
    .filter((h): h is Hendelse => h !== null)
  if (hendelser.length === 0) return null
  const ide = erObjekt(verdi.ide)
    ? {
        id: tekst(verdi.ide.id),
        tittel: tekst(verdi.ide.tittel),
        forfatterId: tekstEllerNull(verdi.ide.forfatter_id),
        gruppe: lesGrupperef(verdi.ide.gruppe),
      }
    : null
  const side = erObjekt(verdi.diskusjon) ? lesDiskusjonsside(verdi.diskusjon.side) : null
  const diskusjon =
    erObjekt(verdi.diskusjon) && side
      ? { id: tekst(verdi.diskusjon.id), tittel: tekst(verdi.diskusjon.tittel), side, forfatterId: tekstEllerNull(verdi.diskusjon.forfatter_id) }
      : null
  return {
    kilde: 'database',
    id: tekst(verdi.id),
    kategori: verdi.kategori,
    ide,
    diskusjon,
    hendelser,
    oppdatert_kl: tekst(verdi.oppdatert_kl),
    lest: verdi.lest_kl != null,
    arkivert: verdi.arkivert_kl != null,
  }
}

/** Svaret fra `mine_varsler()`. */
export function lesVarselliste(data: unknown): Varselliste {
  if (!erObjekt(data)) return { lest_kl: new Date().toISOString(), varsler: [] }
  return {
    lest_kl: tekst(data.lest_kl) || new Date().toISOString(),
    varsler: (Array.isArray(data.varsler) ? data.varsler : [])
      .map(lesDatabasevarsel)
      .filter((v): v is Databasevarsel => v !== null),
  }
}

export type Ulesttall = Partial<Record<Databasekategori, number>>

/** Svaret fra `uleste_varsler()`. */
export function lesUleste(data: unknown): Ulesttall {
  const uleste: Ulesttall = {}
  if (!erObjekt(data)) return uleste
  for (const kategori of DATABASEKATEGORIER) {
    const antall = Number(data[kategori])
    if (Number.isFinite(antall) && antall > 0) uleste[kategori] = antall
  }
  return uleste
}

/* --- Samlet ---------------------------------------------------------------- */

/** Varslene brukeren har valgt, de uleste først, og ellers de nyeste først. */
export function samleVarsler(varsler: readonly Varsel[], valg: Varselvalg): Varsel[] {
  return varsler
    .filter((v) => erValgt(v.kategori, valg))
    .sort((a, b) => Number(a.lest) - Number(b.lest) || Date.parse(b.oppdatert_kl) - Date.parse(a.oppdatert_kl))
}

/** Versjonene til føringene og ID-ene til varslene fra databasen, hver for seg. */
export function etterKilde(varsler: readonly Varsel[]): { versjoner: string[]; ider: string[] } {
  return {
    versjoner: varsler.flatMap((v) => (v.kilde === 'endringslogg' ? [v.endring.versjon] : [])),
    ider: varsler.flatMap((v) => (v.kilde === 'database' ? [v.id] : [])),
  }
}

/** Tallet på bjella: de uleste i kategoriene brukeren har valgt. */
export function antallUleste(uleste: Ulesttall, endringer: readonly Endringsvarsel[], valg: Varselvalg): number {
  const fraDatabasen = DATABASEKATEGORIER.reduce((sum, k) => sum + (erValgt(k, valg) ? (uleste[k] ?? 0) : 0), 0)
  return fraDatabasen + endringer.filter((e) => !e.lest && erValgt(e.kategori, valg)).length
}

/** Tallet slik merket viser det: over ni står det «9+». */
export function merketall(antall: number): string {
  return antall > 9 ? '9+' : String(antall)
}

/* --- Tekstene -------------------------------------------------------------- */

// Felles med varslene på enheten (`@delt/oppramsing`).
export { navneliste, oppramsing }

/** Hvem som står bak hendelsene, den siste først, hver én gang. */
export function aktorer(hendelser: readonly Hendelse[]): string[] {
  const ider: string[] = []
  for (const h of [...hendelser].reverse()) if (h.av && !ider.includes(h.av)) ider.push(h.av)
  return ider
}

/**
 * Hva som har skjedd i en tråd — en idé eller en diskusjon — med navnene
 * foran: «Ada og Bo kommenterte idéen din», «Bo svarte på kommentaren din».
 */
function kommentartekst(
  varsel: Databasevarsel,
  forfatterId: string | null | undefined,
  meg: string,
  navn: (id: string) => string,
  ord: { egen: string; aktiv: string },
): string {
  const hvem = navneliste(aktorer(varsel.hendelser).map(navn))
  if (varsel.kategori === 'aktive_ideer' || varsel.kategori === 'aktive_diskusjoner') return `${hvem} ${ord.aktiv}`
  const barSvar = varsel.hendelser.every((h) => h.svarTil === meg)
  return forfatterId !== meg || barSvar ? `${hvem} svarte på kommentaren din` : `${hvem} ${ord.egen}`
}

/** Hva som har skjedd med idéen, med navnene foran: «Ada og Bo kommenterte idéen din». */
export function idetekst(varsel: Databasevarsel, meg: string, navn: (id: string) => string): string {
  if (varsel.kategori === 'nye_ideer') return `${navneliste(aktorer(varsel.hendelser).map(navn))} skrev en ny idé`
  return kommentartekst(varsel, varsel.ide?.forfatterId, meg, navn, {
    egen: 'kommenterte idéen din',
    aktiv: 'kommenterte en idé du har kommentert',
  })
}

/* --- Gruppene ------------------------------------------------------------- */

type Gruppekategori = 'gruppeideer' | 'gruppeoppgaver'

/** Om varselet gjelder idéene eller oppgavene i en gruppe. */
export function erGruppevarsel(varsel: Databasevarsel): varsel is Databasevarsel & { kategori: Gruppekategori } {
  return varsel.kategori === 'gruppeideer' || varsel.kategori === 'gruppeoppgaver'
}

/**
 * Hva som skjedde i gruppen, etter artene databasen skriver
 * (`intern.varsle_gruppeidebehandling`, `intern.varsle_tildelt_gruppeoppgave`).
 */
export const GRUPPEHANDLINGER: Partial<Record<string, string>> = {
  tildelt: 'ga deg en oppgave',
  ikke_aktuell: 'merket idéen din «Ikke aktuelt»',
  gjenapnet: 'åpnet idéen din igjen',
  gjort_om: 'gjorde idéen din om til en oppgave',
  fullfort: 'merket oppgaven fra idéen din fullført',
}

/** Oppgaven varselet gjelder, slik den er nå. */
export function varselgruppeoppgave(varsel: Databasevarsel): Varselgruppeoppgave | null {
  return [...varsel.hendelser].reverse().find((h) => h.gruppeoppgave)?.gruppeoppgave ?? null
}

/** Gruppen varselet gjelder: idéens gruppe, eller oppgavens. */
export function varselgruppe(varsel: Databasevarsel): Varselgrupperef | null {
  return varsel.ide?.gruppe ?? varselgruppeoppgave(varsel)?.gruppe ?? null
}

/** Hvor et varsel om en gruppe leder: til oppgaven, til idéen, eller til gruppen. */
export type Gruppemaal =
  | { slag: 'oppgave'; gruppe: string; id: string }
  | { slag: 'ide'; gruppe: string; id: string }
  | { slag: 'gruppe'; gruppe: string }

/**
 * Hvor varselet leder: en oppgave man har fått, eller som er fullført, til
 * oppgaven; resten til idéen. Uten noen av dem til gruppen, og `null` når
 * varselet ikke gjelder en gruppe.
 */
export function gruppemaal(varsel: Databasevarsel): Gruppemaal | null {
  const gruppe = varselgruppe(varsel)
  if (!gruppe) return null
  const oppgave = varselgruppeoppgave(varsel)
  const art = varsel.hendelser.at(-1)?.art
  if (oppgave && (!varsel.ide || art === 'tildelt' || art === 'fullfort')) return { slag: 'oppgave', gruppe: gruppe.id, id: oppgave.id }
  if (varsel.ide) return { slag: 'ide', gruppe: gruppe.id, id: varsel.ide.id }
  return { slag: 'gruppe', gruppe: gruppe.id }
}

/** «Ada skrev en ny idé», «Bo gjorde idéen din om til en oppgave». */
export function gruppetekst(varsel: Databasevarsel & { kategori: Gruppekategori }, navn: (id: string) => string): string {
  if (varsel.kategori === 'gruppeideer') return `${navneliste(aktorer(varsel.hendelser).map(navn))} skrev en ny idé`
  const art = varsel.hendelser.at(-1)?.art ?? ''
  const hvem = navneliste(aktorer(varsel.hendelser.filter((h) => h.art === art)).map(navn))
  return `${hvem} ${GRUPPEHANDLINGER[art] ?? 'oppdaterte en oppgave'}`
}

/** Hva som har skjedd i diskusjonen: «Ada kommenterte tråden din», «Bo startet en ny tråd på en favorittside». */
export function diskusjonstekst(varsel: Databasevarsel, meg: string, navn: (id: string) => string): string {
  if (varsel.kategori === 'favorittdiskusjoner') {
    return `${navneliste(aktorer(varsel.hendelser).map(navn))} startet en ny tråd på en favorittside`
  }
  return kommentartekst(varsel, varsel.diskusjon?.forfatterId, meg, navn, {
    egen: 'kommenterte tråden din',
    aktiv: 'kommenterte en tråd du har kommentert',
  })
}

/** Om varselet gjelder en diskusjon. */
export function erDiskusjonsvarsel(varsel: Databasevarsel): boolean {
  return varsel.kategori === 'mine_diskusjoner' || varsel.kategori === 'aktive_diskusjoner' || varsel.kategori === 'favorittdiskusjoner'
}

/** «Kommentaren «AMIS – innenfor»» eller «Reglene for AMIS». */
export function objekttekst(objekt: Fortolkningsobjekt): string {
  const navn = objekt.navn ?? 'uten navn'
  return objekt.type === 'kommentar' ? `Kommentaren «${navn}»` : `Reglene for ${navn}`
}

/** De publiserte objektene i et fortolkningsvarsel, det sist publiserte først. */
export function fortolkningsobjekter(varsel: Databasevarsel): Fortolkningsobjekt[] {
  return [...varsel.hendelser]
    .reverse()
    .map((h) => h.objekt)
    .filter((o): o is Fortolkningsobjekt => o != null)
}

/** Delen av en favorittside som står for sidens navn og nøkkel (`intern.endrede_sidedeler`). */
export const SIDENAVN = 'navn'

/** Favorittsiden varselet gjelder, slik den heter nå. */
export function favorittside(varsel: Databasevarsel): Favorittside | null {
  return [...varsel.hendelser].reverse().find((h) => h.side)?.side ?? null
}

/** Delene av siden som er endret i varselet, hver én gang: navnet først, så panelene i sidens rekkefølge. */
export function endredeDeler(varsel: Databasevarsel): string[] {
  const rekkefolge = [SIDENAVN, ...PANELREKKEFOLGE]
  const plass = (del: string) => (rekkefolge.includes(del) ? rekkefolge.indexOf(del) : rekkefolge.length)
  return [...new Set(varsel.hendelser.flatMap((h) => h.deler ?? []))].sort((a, b) => plass(a) - plass(b) || a.localeCompare(b))
}

/** «Navnet», eller tittelen på panelet. */
export function deltittel(del: string): string {
  return del === SIDENAVN ? 'Navnet' : (panelFor(del)?.tittel ?? del)
}

/** «Navnet, Dosering og Farmakokinetikk». */
export function deletekst(deler: readonly string[]): string {
  return oppramsing(deler.map(deltittel))
}

/**
 * Stedet på siden varselet leder til: den første endrede delen som er et sted
 * på siden (navnet og identiteten står øverst uansett), eller toppen.
 */
export function favorittsted(deler: readonly string[]): string[] {
  const del = deler.find((d) => d !== SIDENAVN && panelFor(d)?.form !== 'identitet')
  return del ? [del] : []
}

/* --- Endringsforslagene ---------------------------------------------------- */

type Forslagskategori = 'mine_forslag' | 'forslag_til_behandling'

/** Om varselet gjelder et endringsforslag. */
export function erForslagsvarsel(varsel: Databasevarsel): varsel is Databasevarsel & { kategori: Forslagskategori } {
  return varsel.kategori === 'mine_forslag' || varsel.kategori === 'forslag_til_behandling'
}

/** Forslaget varselet gjelder, slik det er nå. */
export function varselforslag(varsel: Databasevarsel): Varselforslag | null {
  return [...varsel.hendelser].reverse().find((h) => h.forslag)?.forslag ?? null
}

/**
 * Hva som skjedde med forslaget, etter artene i tidslinjen
 * (`endringsforslag_hendelser.art`): for forslagsstilleren det behandlerne
 * gjør, og for behandlerne det forslagsstilleren gjør.
 */
const FORSLAGSHANDLINGER: Record<Forslagskategori, Partial<Record<string, string>>> = {
  mine_forslag: {
    tatt: 'tok forslaget ditt til behandling',
    kommentar: 'kommenterte forslaget ditt',
    presisering_bedt: 'ber om en presisering av forslaget ditt',
    godkjent: 'godkjente forslaget ditt',
    avvist: 'avviste forslaget ditt',
    innarbeidet: 'arbeidet forslaget ditt inn i utkastet',
  },
  forslag_til_behandling: {
    opprettet: 'foreslo en endring',
    presisering: 'svarte på spørsmålet om forslaget',
    kommentar: 'kommenterte et forslag',
    trukket: 'trakk forslaget sitt',
  },
}

/**
 * Det siste som skjedde med forslaget, med dem som gjorde det foran: «Ada
 * godkjente forslaget ditt», «Bo foreslo en endring».
 */
export function forslagstekst(varsel: Databasevarsel & { kategori: Forslagskategori }, navn: (id: string) => string): string {
  const art = varsel.hendelser.at(-1)?.art ?? ''
  const hvem = navneliste(aktorer(varsel.hendelser.filter((h) => h.art === art)).map(navn))
  return `${hvem} ${FORSLAGSHANDLINGER[varsel.kategori][art] ?? 'oppdaterte et forslag'}`
}

/* --- Vaktforespørslene ----------------------------------------------------- */

/**
 * Det siste om vaktforespørselen: teksten databasen skrev, også i deler med
 * vakten som pille (tegnes av Personal), stedet i appen
 * (`#/personal/foresporsel/…`), og i et testmiljø hvem den gjelder.
 */
export function vaktforesporselvarsel(varsel: Databasevarsel): { tekst: string; deler: unknown; sti: string | null; til: string | null } {
  const h = varsel.hendelser.at(-1)
  return { tekst: h?.tekst ?? 'Det er nytt om en vaktforespørsel.', deler: h?.tekstdeler ?? null, sti: h?.sti ?? null, til: h?.til ?? null }
}

/** Det siste som ble meldt om driften (`intern.varsle_drift`). */
export function driftstekst(varsel: Databasevarsel): string {
  return varsel.hendelser.at(-1)?.tekst ?? 'Driften av appen trenger tilsyn.'
}

/** «Citalopram» for en fagside, «Reglene for AMIS» for et regelsett. */
export function ressurstekst(ressurs: Varselressurs): string {
  if (ressurs.type === 'infoside') return ressurs.navn ?? 'En fagside'
  return `Reglene for ${ressurs.navn ?? ressurs.analyttkode ?? 'uten navn'}`
}
