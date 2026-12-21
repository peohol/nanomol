/**
 * Kalenderen slik databasen gir den (`public.personal_grunnlag` og
 * `public.personal_kalender`, docs/personal-database.md), lest om til
 * domenets tilstand (`PlannerState`), så visningene og kommandoene i
 * `@delt/personal` kan brukes som de er. Og motsatt: en endret tilstand blir
 * til endringene `public.personal_endre_kalender` tar imot, med revisjonen
 * hver celle hadde da den ble hentet (K-DAT-2).
 *
 * Det som står her, er bare visningen og forslaget til endring. Databasen
 * avgjør rollen, reglene og revisjonene på nytt ved hvert kall (K-TIL-2).
 */
import { addDays, addMonths, endOfMonth, startOfMonth } from '@delt/personal/dates'
import { cellIndex, cellKey } from '@delt/personal/rules'
import { RULES_EPOCH } from '@delt/personal/catalog'
import type { CalendarEntry, DutyShareSchedule, IsoDate, Person, PlannerState, Role, RuleSet, StaffCategory, TimeRange, Unit } from '@delt/personal/types'
import type { Personalgrunnlag } from '../grunnlag'
import { ikkeBegyntPaa, lesMedarbeidergrunnlag, medlemsperioder, serKvalifikasjoner, sluttetPaa, type Medarbeider } from '../medarbeidere/modell'
import { utenforTekst, type Utenfortekst } from './visning'

// Lesing av svarene fra databasen, felles for kalenderen og kladden.
export const tekst = (v: unknown): string | null => (typeof v === 'string' ? v : null)
export const tall = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null)
export const liste = (v: unknown): unknown[] => (Array.isArray(v) ? v : [])
export const objekt = (v: unknown): Record<string, unknown> => (typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : {})

// --- Grunnlaget ----------------------------------------------------------------------

/** Stillingen for medarbeidere uten stilling i profilen (B14): de står for seg, ikke borte. */
export const UTEN_STILLING: StaffCategory = { id: '', name: 'Uten stilling', short: '–' }

export interface Kalendergrunnlag {
  iDag: IsoDate
  rolle: Role
  /** Den innloggedes medarbeider i kalenderen (eller den syntetiske i «Vis som»), ellers `null`. */
  meg: string | null
  enhet: Unit
  kategorier: StaffCategory[]
  /** Alle versjonene av oppsettet, i lagringsrekkefølge; den siste gjelder fra i dag. */
  regelsett: RuleSet[]
  medarbeidere: Medarbeider[]
  /** Siste dag i den publiserte vaktplanen (`personal.vaktplaner`), eller `null` når ingenting er publisert. */
  publisertTil: IsoDate | null
  /**
   * Grunnlagets dørklokke da grunnlaget ble lest (`grunnlagsklokke`): når
   * oppsettet, medarbeiderne eller kvalifikasjonene sist ble endret. Kalenderen
   * svarer med den samme, så appen ser om de er lest fra samme versjon.
   */
  grunnlagsklokke?: string | null
  /**
   * Stillingen per dag for medarbeiderne med konto (#602), når den er lest for
   * et tidsrom (bare serveren, for fordelingen). Uten den, og utenfor
   * periodene, gjelder stillingen i profilen.
   */
  stillinger?: ReadonlyMap<string, readonly Stillingsperiode[]>
}

/** Stillingen en medarbeider hadde fra og med `fra` til og med `til` (`null`: uten stilling). */
export interface Stillingsperiode {
  fra: IsoDate
  til: IsoDate
  stilling: string | null
  /** Navnet når stillingen er fjernet fra lista siden (#602); den står likevel, så tidligere vekter står. */
  fjernet?: string
}

/** De daterte stillingene slik `personal.forslagsgrunnlag` og `personal_stillingsperioder` gir dem, per medarbeider. */
export function lesStillinger(v: unknown): Map<string, Stillingsperiode[]> {
  const ut = new Map<string, Stillingsperiode[]>()
  for (const x of liste(v)) {
    const o = objekt(x)
    const m = tekst(o.medarbeider)
    const fra = tekst(o.fra)
    const til = tekst(o.til)
    if (!m || !fra || !til) continue
    const fjernet = tekst(o.fjernet)
    ut.set(m, [...(ut.get(m) ?? []), { fra, til, stilling: tekst(o.stilling), ...(fjernet ? { fjernet } : {}) }])
  }
  return ut
}

/** Tidssonen når oppsettet ikke har noen. */
export const STANDARD_TIDSSONE = 'Europe/Oslo'

/** Fagmiljøets tidssone, også før kalenderen har et oppsett, så «i dag» skifter ved midnatt der. */
export const tidssoneFor = (g: Personalgrunnlag, fagmiljo: string): string => lesEnhet(g.svar.enhet, fagmiljo).timeZone

/** Fagmiljøet slik `personal.enhet` gir det, med standardverdier for det som mangler. */
export function lesEnhet(v: unknown, fagmiljo: string): Unit {
  const o = objekt(v)
  return {
    id: tekst(o.id) ?? fagmiljo,
    name: tekst(o.name) ?? '',
    workYearStartMonth: tall(o.workYearStartMonth) ?? 1,
    timeZone: tekst(o.timeZone) ?? STANDARD_TIDSSONE,
    hideWeekendsByDefault: o.hideWeekendsByDefault === true,
  }
}

export function lesKalendergrunnlag(g: Personalgrunnlag, fagmiljo: string): Kalendergrunnlag {
  const m = lesMedarbeidergrunnlag(g)
  const regelsett = (liste(g.svar.regelsett) as RuleSet[]).filter((r) => typeof r?.version === 'number').sort((a, b) => a.version - b.version)
  if (!regelsett.length) throw new Error('Kalenderen har ikke noe oppsett ennå.')
  return {
    iDag: m.iDag,
    rolle: g.rolle,
    meg: tekst(g.svar.meg),
    enhet: lesEnhet(g.svar.enhet, fagmiljo),
    kategorier: m.stillinger,
    regelsett,
    medarbeidere: m.medarbeidere,
    publisertTil: tekst(g.svar.publisertTil),
    grunnlagsklokke: tekst(g.svar.grunnlagsklokke),
  }
}

/** Er medarbeideren med i kalenderen minst én dag fra og med `fra` til og med `til`? */
export function aktivI(m: Medarbeider, fra: IsoDate, til: IsoDate): boolean {
  return medlemsperioder(m).some((p) => p.fra <= til && (p.til === null || fra <= p.til))
}

/** Er medarbeideren med i kalenderen dagen (`personal.aktiv_paa`)? */
export const aktivPaa = (m: Medarbeider, dag: IsoDate): boolean => aktivI(m, dag, dag)

/** Den første dagen medarbeideren var med i kalenderen, etter hele medlemskapshistorikken. */
export function forsteDag(m: Medarbeider): IsoDate | undefined {
  return medlemsperioder(m).reduce<IsoDate | undefined>((a, p) => (a === undefined || p.fra < a ? p.fra : a), undefined)
}

/** Det en dag medarbeideren ikke er med, heter (A-KAL-08): «Ikke begynt» før oppstartsdatoen (#1067), «Sluttet» etter siste arbeidsdag (#1237). */
export const utenforPaa = (m: Medarbeider | undefined, dag: IsoDate): Utenfortekst =>
  m && ikkeBegyntPaa(m, dag) ? 'Ikke begynt' : m && sluttetPaa(m, dag) ? 'Sluttet' : utenforTekst(dag, m && forsteDag(m))

const kvalifisertPaa = (m: Medarbeider, dag: IsoDate): string[] =>
  [...new Set(m.kvalifikasjoner.filter((k) => k.fra <= dag && (k.til === null || dag <= k.til)).map((k) => k.status))].sort()

/**
 * Kvalifikasjonene for roller som ikke får dem (`personal_grunnlag` gir dem bare
 * dem som redigerer kalenderen): serverens vurdering per registrering
 * (`unqualified`, `personal_kalender`), og ingenting mer. En medarbeider regnes
 * som kvalifisert for statusene som krever det, unntatt statusene serveren har
 * sagt at medarbeideren ikke er kvalifisert for den dagen. Dekningen og
 * problemene blir da de samme som planleggeren ser (P7b). Rollen kan ikke
 * tildele vakter selv (A-NY-18), så valgene den har, endres ikke. `null` når
 * kvalifikasjonene er lest.
 */
function utenInnsyn(g: Kalendergrunnlag, entries: readonly CalendarEntry[]): Serverdom | null {
  if (serKvalifikasjoner(g.rolle)) return null
  const statuser = [...new Set(g.regelsett.flatMap((r) => r.statuses.filter((s) => s.requiresQualification).map((s) => s.id)))].sort()
  const ikke = new Map<string, Set<string>>()
  for (const e of entries) {
    if (!e.unqualified) continue
    const k = cellKey(e.personId, e.date)
    ikke.set(k, (ikke.get(k) ?? new Set()).add(e.statusId))
  }
  return {
    kvalifisert: (m, dag) => {
      const unntatt = ikke.get(cellKey(m.id, dag))
      return unntatt === undefined ? statuser : statuser.filter((s) => !unntatt.has(s))
    },
    skifter: [...new Set(entries.filter((e) => e.unqualified).flatMap((e) => [e.date, addDays(e.date, 1)]))],
  }
}

/** Kvalifikasjonene etter serverens vurdering, for roller uten innsyn ({@link utenInnsyn}). */
interface Serverdom {
  kvalifisert: (m: Medarbeider, dag: IsoDate) => string[]
  /** Dagene vurderingen skifter: dagen en registrering er ukvalifisert, og dagen etter. */
  skifter: IsoDate[]
}

/** Stillingen dagen: fra periodene når de er lest og dekker dagen, ellers fra profilen. */
function stillingPaa(m: Medarbeider, dag: IsoDate, stillinger: Kalendergrunnlag['stillinger']): string | null {
  const p = stillinger?.get(m.id)?.find((x) => x.fra <= dag && dag <= x.til)
  return p ? p.stilling : m.stilling
}

function person(m: Medarbeider, dag: IsoDate, aktiv: boolean, stilling: string | null, dom: Serverdom | null): Person {
  return { id: m.id, name: m.navn, categoryId: stilling ?? UTEN_STILLING.id, qualifications: dom ? dom.kvalifisert(m, dag) : kvalifisertPaa(m, dag), active: aktiv }
}

/**
 * Dagene medarbeiderlisten skifter, utenom i dag: når en periode, en
 * kvalifikasjon eller en stilling begynner eller slutter, og dagene i `ekstra`.
 */
function skifter(medarbeidere: readonly Medarbeider[], iDag: IsoDate, stillinger: Kalendergrunnlag['stillinger'], ekstra: readonly IsoDate[] = []): IsoDate[] {
  const dager = new Set<IsoDate>([RULES_EPOCH])
  const legg = (d: IsoDate | null, etter = 0) => {
    if (!d) return
    const dag = etter ? addDays(d, etter) : d
    if (dag > RULES_EPOCH && dag !== iDag) dager.add(dag)
  }
  for (const m of medarbeidere) {
    for (const p of medlemsperioder(m)) (legg(p.fra), legg(p.til, 1))
    for (const k of m.kvalifikasjoner) (legg(k.fra), legg(k.til, 1))
    for (const p of stillinger?.get(m.id) ?? []) (legg(p.fra), legg(p.til, 1))
  }
  for (const d of ekstra) legg(d)
  return [...dager].sort()
}

/** Stillingene i periodene som er fjernet fra lista siden, med navnet de hadde (#602). */
function fjernedeStillinger(g: Kalendergrunnlag): StaffCategory[] {
  const kjente = new Set(g.kategorier.map((k) => k.id))
  const ut = new Map<string, StaffCategory>()
  for (const perioder of g.stillinger?.values() ?? [])
    for (const p of perioder) if (p.stilling && p.fjernet && !kjente.has(p.stilling)) ut.set(p.stilling, { id: p.stilling, name: p.fjernet, short: p.fjernet })
  return [...ut.values()]
}

/**
 * Domenets tilstand for registreringene: oppsettet og medarbeiderne slik de
 * gjelder hver dag, med medlemskap og kvalifikasjoner etter datoen som i
 * databasen (`personal.aktiv_paa`): før i dag i `peopleHistory`, fra i dag i
 * `people`, og når noe begynner eller slutter senere, i `peopleSchedule`.
 * Domenets kontroller (boblen, flervalget, flyttingen, dekningen og
 * konsekvensene) vurderer da hver dag som serveren. `iDag` er dagen som
 * gjelder, når siden har stått åpen over midnatt.
 */
export function byggTilstand(g: Kalendergrunnlag, entries: CalendarEntry[], iDag: IsoDate = g.iDag): PlannerState {
  const rules = g.regelsett[g.regelsett.length - 1]!
  // En stilling som er fjernet fra lista, står i historikken med vekten den hadde (#602, personal.md §8.5).
  // En ukjent stilling ellers står som uten stilling (B14).
  const fjernede = fjernedeStillinger(g)
  const kjente = new Set([...g.kategorier, ...fjernede].map((k) => k.id))
  const stilling = (m: Medarbeider, dag: IsoDate) => {
    const s = stillingPaa(m, dag, g.stillinger)
    return s && kjente.has(s) ? s : null
  }
  const dutyShares: Record<string, DutyShareSchedule> = Object.fromEntries(g.medarbeidere.map((m) => [m.id, m.vaktandel]))
  const dom = utenInnsyn(g, entries)
  const liste = (dag: IsoDate) => g.medarbeidere.map((m) => person(m, dag, aktivPaa(m, dag), stilling(m, dag), dom))
  const snapshot = (dag: IsoDate) => ({ effectiveFrom: dag, people: liste(dag) })
  const skift = skifter(g.medarbeidere, iDag, g.stillinger, dom?.skifter)
  const people = liste(iDag)
  const peopleHistory = skift.filter((dag) => dag < iDag).map(snapshot)
  const peopleSchedule = skift.filter((dag) => dag > iDag).map(snapshot)
  const harUtenStilling = [people, ...peopleHistory.map((x) => x.people), ...peopleSchedule.map((x) => x.people)].some((l) =>
    l.some((x) => x.categoryId === UTEN_STILLING.id),
  )
  return {
    unit: g.enhet,
    categories: [...g.kategorier, ...fjernede, ...(harUtenStilling ? [UTEN_STILLING] : [])],
    people,
    rules,
    ruleVersions: g.regelsett.slice(0, -1),
    ruleVersionSeq: rules.version,
    peopleFrom: iDag,
    peopleHistory,
    peopleSchedule,
    entries,
    dutyShares,
    ...(g.publisertTil ? { publishedThrough: g.publisertTil } : {}),
  }
}

// --- Registreringene -------------------------------------------------------------------

/** Det som må med for å endre en registrering: revisjonen den hadde, og revisjonen av fritaket (bare med myndighet). */
export interface Celleversjon {
  revisjon: number
  fritakRevisjon?: number
}

export interface Lestoppforing {
  entry: CalendarEntry
  versjon: Celleversjon
}

function lesTid(v: unknown): TimeRange | undefined {
  const o = objekt(v)
  const start = tall(o.start)
  const end = tall(o.end)
  return start === null || end === null ? undefined : { start, end }
}

/** Én oppføring slik `personal.oppforing_json` gir den, eller `null` når den mangler noe. */
export function lesOppforing(v: unknown): Lestoppforing | null {
  const o = objekt(v)
  const id = tekst(o.id)
  const personId = tekst(o.medarbeider)
  const date = tekst(o.dato)
  const statusId = tekst(o.status)
  const revisjon = tall(o.revisjon)
  if (!id || !personId || !date || !statusId || revisjon === null) return null
  const time = lesTid(o.tid)
  const note = tekst(o.merknad)
  const fritakRevisjon = tall(o.fritak_revisjon)
  return {
    entry: {
      id,
      personId,
      date,
      statusId,
      ...(time ? { time } : {}),
      ...(note ? { note } : {}),
      ruleVersion: tall(o.regelversjon) ?? 0,
      ...(o.laast === true ? { locked: true } : {}),
      ...(o.fritak === true ? { exempt: true } : {}),
      ...(o.ukvalifisert === true ? { unqualified: true } : {}),
      ...(tekst(o.serie) ? { series: o.serie as string } : {}),
      ...(tekst(o.aktivitet) ? { activity: o.aktivitet as string } : {}),
      ...(tekst(o.overstyrer) ? { overrides: o.overstyrer as string } : {}),
    },
    versjon: { revisjon, ...(fritakRevisjon !== null ? { fritakRevisjon } : {}) },
  }
}

export const lesOppforinger = (v: unknown): Lestoppforing[] => liste(v).flatMap((o) => lesOppforing(o) ?? [])

// --- Månedene -----------------------------------------------------------------------------

/** En måned som `YYYY-MM`. Kalenderen hentes og holdes oppdatert måned for måned (dørklokken). */
export type Maned = string

export const manedFor = (dag: IsoDate): Maned => dag.slice(0, 7)
export const manedStart = (m: Maned): IsoDate => `${m}-01`

/** Månedene tidsrommet berører, eldst først. */
export function manederI(fra: IsoDate, til: IsoDate): Maned[] {
  const ut: Maned[] = []
  for (let d = startOfMonth(fra); d <= til; d = addMonths(d, 1)) ut.push(manedFor(d))
  return ut
}

/** Det sammenhengende tidsrommet som dekker månedene (`personal_kalender` tar høyst 400 dager). */
export function tidsromFor(maneder: readonly Maned[]): { fra: IsoDate; til: IsoDate } | null {
  if (!maneder.length) return null
  const sortert = [...maneder].sort()
  return { fra: manedStart(sortert[0]!), til: endOfMonth(manedStart(sortert[sortert.length - 1]!)) }
}

/** Høyst så mange måneder i ett kall: et helt arbeidsår (`personal.krev_tidsrom`, 400 dager). */
export const MANEDER_PER_KALL = 12

/**
 * Månedene i grupper som kan hentes med ett kall hver: sammenhengende måneder,
 * høyst `MANEDER_PER_KALL` i hvert, så tidsrommet aldri blir lengre enn
 * databasen tar imot, og ingen måneder mellom hentes uten å være bedt om.
 */
export function iKall(maneder: readonly Maned[]): Maned[][] {
  const ut: Maned[][] = []
  for (const m of [...new Set(maneder)].sort()) {
    const g = ut[ut.length - 1]
    if (g && g.length < MANEDER_PER_KALL && nesteManed(g[g.length - 1]!) === m) g.push(m)
    else ut.push([m])
  }
  return ut
}

/** Måneden etter. */
const nesteManed = (m: Maned): Maned => manedFor(addMonths(manedStart(m), 1))

// --- Endringene ------------------------------------------------------------------------------

/**
 * Én endring slik `personal_endre_kalender` tar imot den. `fritak` er det
 * administrative vaktfritaket, lagret sammen med statusen; `fritak_revisjon`
 * er fritaksrevisjonen som ble hentet (bare den som kan gi vaktfritak, har
 * den), i hver endring av en registrering som finnes.
 *
 * Uten `oppforing` gjelder endringen hele dagen (celleformen): dagen hadde
 * høyst én registrering og får høyst én. Med `oppforing` gjelder den én
 * registrering (#1028): ID-en med revisjonen, eller `null` for en ny ved
 * siden av de andre samme dag.
 */
export interface Endring {
  medarbeider: string
  dato: IsoDate
  oppforing?: string | null
  revisjon: number | null
  status: string | null
  tid: TimeRange | null
  merknad: string | null
  /** Låsen (A-PUB-04): bare vaktplanansvarlige sender den, og bare når den endres. */
  laast?: boolean
  fritak?: boolean
  fritak_revisjon?: number
}

/** Registreringene i en celle (en medarbeider en dag); tom: ingen status. */
export type Celle = readonly CalendarEntry[]

/** Cellene i registreringene, etter `cellKey`. */
export function celler(entries: readonly CalendarEntry[]): Map<string, CalendarEntry[]> {
  return cellIndex(entries as CalendarEntry[])
}

/** Har cellene de samme registreringene (de samme objektene, i samme rekkefølge)? */
export const sammeCelle = (a: Celle | undefined, b: Celle | undefined): boolean => {
  const x = a ?? []
  const y = b ?? []
  return x.length === y.length && x.every((e, i) => e === y[i])
}

/**
 * Revisjonene til registreringene i en celle slik de ble lest, etter
 * registreringens ID; tom: cellen var tom.
 */
export type Cellestand = ReadonlyMap<string, Celleversjon>

export const TOM_STAND: Cellestand = new Map()

/** Standen til registreringene, med revisjonene fra `versjon` (de som mangler, utelates). */
export function standFor(celle: Celle | undefined, versjon: (e: CalendarEntry) => Celleversjon | undefined): Cellestand {
  const ut = new Map<string, Celleversjon>()
  for (const e of celle ?? []) {
    const v = versjon(e)
    if (v) ut.set(e.id, v)
  }
  return ut
}

/** Har cellen de samme registreringene med de samme revisjonene? */
export function sammeStand(a: Cellestand | null | undefined, b: Cellestand | null | undefined): boolean {
  const x = a ?? TOM_STAND
  const y = b ?? TOM_STAND
  if (x.size !== y.size) return false
  for (const [id, v] of x) {
    const w = y.get(id)
    if (!w || w.revisjon !== v.revisjon || w.fritakRevisjon !== v.fritakRevisjon) return false
  }
  return true
}

/** Revisjonen som står for cellen der én revisjon trengs (kladdens binding): den første registreringen, eller `null` for tom. */
export const standensRevisjon = (s: Cellestand | null | undefined): number | null => (s && s.size ? s.values().next().value!.revisjon : null)

export interface Endringer {
  endringer: Endring[]
  /** Cellene som endres, med registreringene før og etter. */
  celler: { personId: string; date: IsoDate; for: CalendarEntry[]; etter: CalendarEntry[] }[]
}

const sammeTid = (a?: TimeRange, b?: TimeRange) => a?.start === b?.start && a?.end === b?.end

/** Rekkefølgen databasen gjør endringene i: det som frigjøres, før det som tas (A-OVT). */
const rang = (e: Endring, for_?: CalendarEntry) => (e.status === null ? 0 : for_ ? 1 : 2)

/**
 * Endringen fra registreringen `x` til `y` (samme celle), eller ingenting når
 * det ikke er noe å lagre. `form` sier om den gjelder hele dagen (celleformen)
 * eller registreringen. Samme status er samme registrering, som i databasen;
 * et endret fritak følger med i den samme endringen, med fritaksrevisjonen, og
 * en ny registrering med fritak får det i samme endring, så statusen og
 * fritaket lagres sammen. Låsen sendes bare når den endres (en ny registrering
 * med lås, eller en lås satt eller fjernet), så en kollegas egne endringer
 * aldri har den; databasen beholder den ellers på den samme registreringen.
 */
function endringFor(
  personId: string,
  date: IsoDate,
  x: CalendarEntry | undefined,
  y: CalendarEntry | undefined,
  versjon: Celleversjon | undefined,
  form: 'celle' | 'registrering',
): Endring | null {
  const sammeRegistrering = !!x && !!y && x.statusId === y.statusId
  const innhold = !sammeRegistrering || !sammeTid(x.time, y.time) || (x.note ?? '') !== (y.note ?? '')
  const nyttFritak = !!y && (sammeRegistrering ? !!x.exempt !== !!y.exempt : !!y.exempt)
  const nyLas = !!y && (sammeRegistrering ? !!x.locked !== !!y.locked : !!y.locked)
  if (!innhold && !nyttFritak && !nyLas) return null
  if (x && !versjon) throw new Error('Kalenderen er ikke ferdig hentet. Prøv igjen.')
  const e: Endring = {
    medarbeider: personId,
    dato: date,
    ...(form === 'registrering' ? { oppforing: x ? x.id : null } : {}),
    revisjon: x ? versjon!.revisjon : null,
    status: y?.statusId ?? null,
    tid: y?.time ?? null,
    merknad: y?.note ?? null,
    ...(nyLas ? { laast: !!y.locked } : {}),
  }
  if (nyttFritak) {
    if (sammeRegistrering && versjon?.fritakRevisjon === undefined) throw new Error('Vaktfritaket kan ikke endres her.')
    e.fritak = !!y.exempt
  }
  // Den som ser fritaket, verner det i hver endring av en registrering (fritaket, merknaden, tiden, en
  // annen status eller sletting): et fritak gitt eller fjernet siden, uten ny ordinær revisjon, gir
  // konflikt, så verken endringen eller en angring av den bygger på et eldre fritak.
  if (x && versjon?.fritakRevisjon !== undefined) e.fritak_revisjon = versjon.fritakRevisjon
  return e
}

/**
 * Endringene fra registreringene `for` (slik de ble hentet) til `etter`, med
 * revisjonene fra hentingen etter registreringens ID. En celle med høyst én
 * registrering før og etter gir én endring for hele dagen, som før (#1028),
 * så eldre versjoner av databasen og appen forstår hverandre så lenge ingen
 * dager har flere statuser. Ellers gjelder hver endring én registrering: de
 * som går ut, fjernes med ID-en, de som er endret, endres med ID-en, og de nye
 * legges til ved siden av de andre.
 */
export function endringerMellom(for_: readonly CalendarEntry[], etter: readonly CalendarEntry[], versjoner: ReadonlyMap<string, Celleversjon>): Endringer {
  const a = celler(for_)
  const b = celler(etter)
  const endringer: { e: Endring; for_?: CalendarEntry }[] = []
  const ut: Endringer['celler'] = []
  for (const nokkel of new Set([...a.keys(), ...b.keys()])) {
    const xs = a.get(nokkel) ?? []
    const ys = b.get(nokkel) ?? []
    if (sammeCelle(xs, ys)) continue
    const { personId, date } = (xs[0] ?? ys[0])!
    const her: { e: Endring; for_?: CalendarEntry }[] = []
    if (xs.length <= 1 && ys.length <= 1) {
      const e = endringFor(personId, date, xs[0], ys[0], xs[0] && versjoner.get(xs[0].id), 'celle')
      if (e) her.push({ e, ...(xs[0] ? { for_: xs[0] } : {}) })
    } else {
      const ider = new Set(ys.map((y) => y.id))
      for (const x of xs) {
        if (ider.has(x.id)) continue
        const e = endringFor(personId, date, x, undefined, versjoner.get(x.id), 'registrering')
        if (e) her.push({ e, for_: x })
      }
      const forrige = new Map(xs.map((x) => [x.id, x]))
      for (const y of ys) {
        const x = forrige.get(y.id)
        const e = endringFor(personId, date, x, y, x && versjoner.get(x.id), 'registrering')
        if (e) her.push({ e, ...(x ? { for_: x } : {}) })
      }
    }
    if (!her.length) continue
    endringer.push(...her)
    ut.push({ personId, date, for: [...xs], etter: [...ys] })
  }
  endringer.sort((p, q) => rang(p.e, p.for_) - rang(q.e, q.for_))
  return { endringer: endringer.map((x) => x.e), celler: ut }
}

/** Cellenøkkelen (`cellKey`) for en celle. */
export const nokkelFor = (c: { personId: string; date: IsoDate }) => cellKey(c.personId, c.date)
