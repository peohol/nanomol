/**
 * Rene funksjoner for kalenderens visninger, overført fra prototypen
 * (peohol/vaktplan `design/shared/modell.ts`) og gjort generelle: dagens plan
 * (de fremhevede oppgavene og hvem som er hvor), sortering, korte navn,
 * datoene på norsk og periodene visningene viser. Visningsgruppene og de
 * fremhevede oppgavene er fagmiljøets oppsett (`RuleSet.groups`,
 * `StatusDefinition.group` og `highlighted`, B17), ikke kode.
 *
 * Til vaktplankladden kommer (P4), er alt i kalenderen publisert: en tom plass
 * er udekket, aldri «ikke publisert».
 */
import {
  addDays,
  addMonths,
  endOfMonth,
  holidayName,
  isoWeek,
  isWeekend,
  startOfMonth,
  startOfWeek,
  weekdayIndex,
  workYearRange,
} from '@delt/personal/dates'
import { workCalendarOf } from '@delt/personal/catalog'
import { dayKind } from '@delt/personal/people'
import { activePeopleAt, dayCoverage, entryAt, personAt, rulesForDate, statusIndex, type CoverageSlot } from '@delt/personal/rules'
import type { CalendarEntry, IsoDate, Person, PlannerState, RuleSet, StatusDefinition, StatusGroup } from '@delt/personal/types'

// --- Visningsgruppene ----------------------------------------------------------------------

/** Gruppen der en medarbeider uten status står: den første med en status som er til stede. */
export function tilstedegruppe(rules: RuleSet): StatusGroup | undefined {
  return rules.groups.find((g) => rules.statuses.some((s) => s.group === g.id && s.present)) ?? rules.groups[0]
}

/**
 * Visningsgruppen for en status, eller for ingen status (til stede). En
 * ukjent status står i den siste gruppen (fravær i piloten), aldri som til stede.
 */
export function visningsgruppe(rules: RuleSet, statusId: string | undefined): string {
  if (!statusId) return tilstedegruppe(rules)?.id ?? ''
  const s = statusIndex(rules).get(statusId)
  return s && rules.groups.some((g) => g.id === s.group) ? s.group : (rules.groups[rules.groups.length - 1]?.id ?? '')
}

/** Statusene gruppert etter visningsgruppe, i oppsettets rekkefølge. Tomme grupper utelates. */
export function statusgrupper(rules: RuleSet, statuses: readonly StatusDefinition[] = rules.statuses): { gruppe: string; navn: string; items: StatusDefinition[] }[] {
  return rules.groups.map((g) => ({ gruppe: g.id, navn: g.name, items: statuses.filter((s) => visningsgruppe(rules, s.id) === g.id) })).filter((g) => g.items.length)
}

// --- Dagen ------------------------------------------------------------------------------------

export interface Plass {
  status: StatusDefinition
  /** Den som har plassen, eller undefined når den er tom (udekket). */
  person?: Person
  entry?: CalendarEntry
}

/** Én medarbeider en dag. */
export interface Personrad {
  person: Person
  entry?: CalendarEntry
  status?: StatusDefinition
  gruppe: string
  /** Uten status på en dag som ikke er arbeidsdag for personen: helg, helligdag. */
  fri?: string
}

export interface Dagsplan {
  dato: IsoDate
  arbeidsdag: boolean
  fridag?: string
  /** De fremhevede oppgavene: én plass per behov (også udekkede), eller én per person for oppgaver uten behov. */
  plasser: Plass[]
  /** Alle andre, hver én gang, i visningsgruppene (tomme grupper utelates). */
  grupper: { gruppe: string; navn: string; personer: Personrad[] }[]
  /** Alle aktive medarbeidere denne dagen. */
  personer: Personrad[]
  /** Udekkede plasser. */
  udekket: number
}

/** Er dagen en arbeidsdag i fagmiljøet (arbeidskalenderen, ikke ukedagen hardkodet)? */
export function erArbeidsdag(rules: RuleSet, d: IsoDate): boolean {
  const k = workCalendarOf(rules)
  return !!k.weekdays[weekdayIndex(d)] && (k.holidays || !holidayName(d, k.holidayCalendar ?? 'no'))
}

/** Helligdagen, «Helg» eller «Ikke arbeidsdag» når dagen ikke er arbeidsdag. */
export const fridag = (rules: RuleSet, d: IsoDate): string | undefined =>
  erArbeidsdag(rules, d) ? undefined : (holidayName(d, workCalendarOf(rules).holidayCalendar ?? 'no') ?? (isWeekend(d) ? 'Helg' : 'Ikke arbeidsdag'))

const sammenlign = new Intl.Collator('nb').compare
const etterNavn = (a: Personrad, b: Personrad) => sammenlign(a.person.name, b.person.name)

/** Hvem som er med en dag. Utelatt: alle domenet regner som aktive. */
export type AktivPaa = (personId: string, dato: IsoDate) => boolean

/** Medarbeiderne en dag, med status og visningsgruppe. */
export function personrader(state: PlannerState, dato: IsoDate, today: IsoDate, aktivPaa?: AktivPaa): Personrad[] {
  const rules = rulesForDate(state, dato, today)
  const statuses = statusIndex(rules)
  return activePeopleAt(state, dato, today)
    .filter((p) => !aktivPaa || aktivPaa(p.id, dato))
    .map((person) => {
      const entry = entryAt(state, person.id, dato)
      const status = entry ? statuses.get(entry.statusId) : undefined
      const kind = dayKind(person, dato, rules)
      return { person, entry, status, gruppe: visningsgruppe(rules, entry?.statusId), ...(!entry && kind !== 'work' ? { fri: fridag(rules, dato) ?? 'Helg' } : {}) }
    })
}

export type Sortering = 'navn' | 'stilling' | 'status'

/** Stabil sortering: etter stilling eller status i oppsettets rekkefølge, alfabetisk ved lik verdi. */
export function sorter(state: PlannerState, rader: Personrad[], sortering: Sortering): Personrad[] {
  const kat = new Map(state.categories.map((c, i) => [c.id, i]))
  const stat = new Map(state.rules.statuses.map((s, i) => [s.id, i]))
  const verdi = (r: Personrad) => (sortering === 'stilling' ? (kat.get(r.person.categoryId) ?? 99) : sortering === 'status' ? (r.status ? (stat.get(r.status.id) ?? 98) : 99) : 0)
  return [...rader].sort((a, b) => verdi(a) - verdi(b) || etterNavn(a, b))
}

/** Radene gruppert etter stilling, i oppsettets rekkefølge. */
export function etterStilling(state: PlannerState, rader: Personrad[]): { id: string; navn: string; personer: Personrad[] }[] {
  return state.categories.map((c) => ({ id: c.id, navn: c.name, personer: rader.filter((r) => r.person.categoryId === c.id) })).filter((g) => g.personer.length)
}

/** Radene i visningsgruppene (tomme utelates). Uten status på en fridag står personen ikke i noen gruppe. */
export function iGrupper(rules: RuleSet, rader: Personrad[]): Dagsplan['grupper'] {
  return rules.groups.map((g) => ({ gruppe: g.id, navn: g.name, personer: rader.filter((r) => r.gruppe === g.id && !r.fri) })).filter((g) => g.personer.length)
}

/**
 * Dagens plan: hver medarbeider står én gang. Ingen status betyr planlagt til
 * stede på en arbeidsdag, ikke faktisk oppmøte. De fremhevede oppgavene står
 * først, i katalogens rekkefølge; i gruppen til stede sorteres de andre etter
 * stilling og navn, i de andre gruppene etter navn.
 */
export function dagsplan(state: PlannerState, dato: IsoDate, today: IsoDate, aktivPaa?: AktivPaa): Dagsplan {
  const rules = rulesForDate(state, dato, today)
  const personer = personrader(state, dato, today, aktivPaa)
  const dekning = dayCoverage(state, dato, today)
  const plasser: Plass[] = []
  for (const status of rules.statuses.filter((s) => s.highlighted)) {
    const slot = dekning.find((s) => s.status.id === status.id)
    if (!slot) {
      for (const r of personer) if (r.entry?.statusId === status.id) plasser.push({ status, entry: r.entry, person: r.person })
      continue
    }
    for (const e of slot.valid) plasser.push({ status, entry: e, person: personAt(state, e.personId, dato, today) })
    for (let i = 0; i < slot.missing; i++) plasser.push({ status })
  }
  const iPlass = new Set(plasser.flatMap((p) => (p.person ? [p.person.id] : [])))
  const kat = new Map(state.categories.map((c, i) => [c.id, i]))
  const tilstede = tilstedegruppe(rules)?.id
  const andre = personer
    .filter((r) => !iPlass.has(r.person.id))
    .sort((a, b) => (a.gruppe === tilstede ? (kat.get(a.person.categoryId) ?? 99) - (kat.get(b.person.categoryId) ?? 99) : 0) || etterNavn(a, b))
  return {
    dato,
    arbeidsdag: erArbeidsdag(rules, dato),
    fridag: fridag(rules, dato),
    plasser,
    grupper: iGrupper(rules, andre),
    personer,
    udekket: dekning.reduce((n, s) => n + s.missing, 0),
  }
}

/** Dekningen en dag: plassene som skal dekkes, og de som er udekket. */
export interface Dekning {
  slots: CoverageSlot[]
  udekket: CoverageSlot[]
}

export function dekningFor(state: PlannerState, dag: IsoDate, today: IsoDate): Dekning {
  const slots = dayCoverage(state, dag, today)
  return { slots, udekket: slots.filter((s) => s.missing > 0) }
}

export const udekketTekst = (d: Dekning): string =>
  d.udekket.length ? `Udekket: ${d.udekket.map((s) => (s.missing > 1 ? `${s.status.name} (${s.missing})` : s.status.name)).join(', ')}` : ''

// --- Navn og tone --------------------------------------------------------------------------

/**
 * Korte navn til smale flater: fornavn, med etternavnets initial når flere har
 * samme fornavn, og hele navnet når også initialen er lik.
 */
export function kortnavn(folk: readonly Pick<Person, 'id' | 'name'>[]): Map<string, string> {
  const deler = folk.map((p) => {
    const [f = p.name, ...r] = p.name.trim().split(/\s+/)
    return { id: p.id, navn: p.name, fornavn: f, etternavn: r.join(' ') }
  })
  return new Map(
    deler.map((p) => {
      const like = deler.filter((q) => q.id !== p.id && q.fornavn === p.fornavn)
      if (!like.length || !p.etternavn) return [p.id, p.fornavn]
      const initial = p.etternavn[0]!
      return [p.id, like.some((q) => q.etternavn[0] === initial) ? p.navn : `${p.fornavn} ${initial}.`]
    }),
  )
}

/** Statusens fargeklasse (tonen i katalogen) og om den er et ønske. */
export const toneKlasse = (d: Pick<StatusDefinition, 'tone' | 'wish'>): string => `tone-${d.tone}${d.wish ? ' tone-onske' : ''}`

/** Initialer til avatarer. */
export function initialer(navn: string): string {
  return navn
    .split(/\s+/)
    .filter(Boolean)
    .map((w) => w[0])
    .slice(0, 2)
    .join('')
    .toUpperCase()
}

// --- Datoer på norsk ----------------------------------------------------------------------

const fmt = (o: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat('nb-NO', { timeZone: 'UTC', ...o })
const stor = (s: string) => s.charAt(0).toUpperCase() + s.slice(1)
const utc = (d: IsoDate) => new Date(`${d}T00:00:00Z`)
const F = {
  lang: fmt({ weekday: 'long', day: 'numeric', month: 'long' }),
  langAar: fmt({ weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }),
  kort: fmt({ weekday: 'short', day: 'numeric', month: 'short' }),
  dagMnd: fmt({ day: 'numeric', month: 'short' }),
  dagMndLang: fmt({ day: 'numeric', month: 'long' }),
  mnd: fmt({ month: 'long', year: 'numeric' }),
  mndKort: fmt({ month: 'short' }),
  ukedag: fmt({ weekday: 'long' }),
  ukedagKort: fmt({ weekday: 'short' }),
}

/** Kalenderdatoer som tekst. Datoen er fagmiljøets, uten klokkeslett, så den leses i UTC. */
export const dato = {
  lang: (d: IsoDate) => stor(F.lang.format(utc(d))),
  langAar: (d: IsoDate) => stor(F.langAar.format(utc(d))),
  kort: (d: IsoDate) => stor(F.kort.format(utc(d)).replace(/\./g, '')),
  dagMnd: (d: IsoDate) => F.dagMnd.format(utc(d)).replace(/\.$/, ''),
  dagMndLang: (d: IsoDate) => F.dagMndLang.format(utc(d)),
  mnd: (d: IsoDate) => stor(F.mnd.format(utc(d))),
  mndKort: (d: IsoDate) => stor(F.mndKort.format(utc(d)).replace('.', '')),
  ukedag: (d: IsoDate) => stor(F.ukedag.format(utc(d))),
  ukedagKort: (d: IsoDate) => stor(F.ukedagKort.format(utc(d)).replace('.', '')),
  /** «I dag», «I morgen», ellers ukedag og dato. */
  relativ: (d: IsoDate, today: IsoDate) => (d === today ? 'I dag' : d === addDays(today, 1) ? 'I morgen' : stor(F.kort.format(utc(d)).replace(/\./g, ''))),
}

// --- Visningene og periodene -------------------------------------------------------------------

export type Visning = 'dag' | 'uke' | 'maned' | 'helar'
export const VISNINGER: readonly { verdi: Visning; tekst: string; kort: string }[] = [
  { verdi: 'dag', tekst: 'Dag', kort: 'D' },
  { verdi: 'uke', tekst: 'Uke', kort: 'U' },
  { verdi: 'maned', tekst: 'Måned', kort: 'M' },
  { verdi: 'helar', tekst: 'Helår', kort: 'Å' },
]
export const erVisning = (v: unknown): v is Visning => VISNINGER.some((x) => x.verdi === v)

export interface Periode {
  fra: IsoDate
  til: IsoDate
  tittel: string
  under?: string
}

/** Det visningen viser rundt datoen: dagen, uka, måneden (hele uker) eller arbeidsåret. */
export function periode(visning: Visning, d: IsoDate, startMnd: number): Periode {
  if (visning === 'dag') return { fra: d, til: d, tittel: dato.langAar(d) }
  if (visning === 'uke') {
    const fra = startOfWeek(d)
    const til = addDays(fra, 6)
    return { fra, til, tittel: `Uke ${isoWeek(d)}`, under: `${dato.dagMnd(fra)}–${dato.dagMnd(til)} ${til.slice(0, 4)}` }
  }
  if (visning === 'maned') return { fra: startOfMonth(d), til: endOfMonth(d), tittel: dato.mnd(d) }
  const y = workYearRange(d, startMnd)
  return { fra: y.start, til: y.end, tittel: y.label }
}

/** Dagene visningen henter: måneden i hele uker, så rutenettet er fullt. */
export function hentetidsrom(visning: Visning, p: Periode): { fra: IsoDate; til: IsoDate } {
  return visning === 'maned' ? { fra: startOfWeek(p.fra), til: addDays(startOfWeek(p.til), 6) } : { fra: p.fra, til: p.til }
}

/** Det Helg-filteret skjuler: helger og helligdager. Arbeidsdag og behov følger fagmiljøets regler uansett. */
export const erHelg = (rules: RuleSet, d: IsoDate): boolean => isWeekend(d) || !!holidayName(d, workCalendarOf(rules).holidayCalendar ?? 'no')

/** Forrige eller neste periode. Dagsnavigasjonen hopper over dager som er skjult. */
export function naviger(visning: Visning, d: IsoDate, retning: 1 | -1, vises: (d: IsoDate) => boolean): IsoDate {
  if (visning === 'dag') {
    let n = addDays(d, retning)
    for (let i = 0; i < 14 && !vises(n); i++) n = addDays(n, retning)
    return n
  }
  if (visning === 'uke') return addDays(d, 7 * retning)
  if (visning === 'maned') return addMonths(d, retning)
  return addMonths(d, 12 * retning)
}
