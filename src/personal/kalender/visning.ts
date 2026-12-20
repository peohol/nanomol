/**
 * Rene funksjoner for kalenderens visninger, overført fra prototypen
 * (peohol/vaktplan `design/shared/modell.ts`) og gjort generelle: dagens plan
 * (de fremhevede oppgavene og hvem som er hvor), sortering, korte navn,
 * datoene på norsk og periodene visningene viser. Visningsgruppene og de
 * fremhevede oppgavene er fagmiljøets oppsett (`RuleSet.groups`,
 * `StatusDefinition.group` og `highlighted`, B17), ikke kode.
 *
 * Tomme plasser (P7c, #672): kalenderen og forsiden viser en udekket plass
 * bare for vaktplanansvarlige og lokale administratorer, fra i dag til og med
 * siste publiserte dag (`visUdekket`). Kolleger, tidligere dager og dagene
 * etter den publiserte planen får ingen markering, verken «Udekket» eller
 * «Ikke publisert». Dekningen regnes uendret (fanen Vaktfordeling,
 * publiseringen og fordelingen bruker den).
 */
import {
  addDays,
  addMonths,
  eachDay,
  endOfMonth,
  formatRange,
  holidayName,
  isoWeek,
  isWeekend,
  startOfMonth,
  startOfWeek,
} from '@delt/personal/dates'
import { isListedStatus, statusFamily, workCalendarOf } from '@delt/personal/catalog'
import { calendarDayKind, dayKind } from '@delt/personal/people'
import { activePeopleAt, dayCoverage, entriesAt, entryAt, peopleInPeriod, personAt, rulesForDate, statusIndex, type Cell, type CoverageSlot } from '@delt/personal/rules'
import type { CalendarEntry, IsoDate, Person, PlannerState, RuleSet, StatusDefinition, StatusGroup } from '@delt/personal/types'
import { bemanningsdager, vacationOf, type Bemanningsdag, type Bemanningsniva } from '@delt/personal/ferie'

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

/**
 * Statusene gruppert etter visningsgruppe, i oppsettets rekkefølge, uten
 * variantene av vaktvalget: de velges med svaret ved statusen (#878). Tomme
 * grupper utelates.
 */
export function statusgrupper(rules: RuleSet, statuses: readonly StatusDefinition[] = rules.statuses): { gruppe: string; navn: string; items: StatusDefinition[] }[] {
  const viste = statuses.filter(isListedStatus)
  return rules.groups.map((g) => ({ gruppe: g.id, navn: g.name, items: viste.filter((s) => visningsgruppe(rules, s.id) === g.id) })).filter((g) => g.items.length)
}

// --- Dagen ------------------------------------------------------------------------------------

export interface Plass {
  status: StatusDefinition
  /** Den som har plassen, eller undefined når den er tom (udekket). */
  person?: Person
  entry?: CalendarEntry
  /** Tom fordi kladdvakten her er i konflikt med en endring i kalenderen (bare vaktplanansvarlige). */
  konflikt?: { person?: Person; naa?: StatusDefinition }
  /** Personens andre statuser samme dag (#1028), etter den visuelle prioriteten. */
  andre?: Tilleggsstatus[]
}

/** En av de andre statusene en medarbeider har samme dag som hovedstatusen (#1028). */
export interface Tilleggsstatus {
  entry: CalendarEntry
  status: StatusDefinition
}

/** Teksten etter navnet på en tom plass («Vakt 1: udekket»). */
export const tomPlass = (p: Plass): string =>
  p.konflikt ? `i konflikt${p.konflikt.person ? `, ${p.konflikt.person.name}${p.konflikt.naa ? ` har ${p.konflikt.naa.name}` : ''}` : ''}` : 'udekket'
export const tomPlassKort = (p: Plass): string => (p.konflikt ? 'Konflikt' : 'Udekket')

/** Én medarbeider en dag. */
export interface Personrad {
  person: Person
  entry?: CalendarEntry
  status?: StatusDefinition
  gruppe: string
  /** Uten status på en dag som ikke er arbeidsdag for personen: helg, helligdag. */
  fri?: string
  /**
   * De andre statusene samme dag (#1028), etter den visuelle prioriteten. `entry` og `status` er hovedstatusen,
   * som avgjør gruppen; uten kombinasjoner i oppsettet er listen aldri der.
   */
  andre?: Tilleggsstatus[]
  /** Raden står selv om personen ikke er med dagen ({@link Venterad}): i sin egen gruppe i dagsvisningen. */
  venter?: true
}

export interface Dagsplan {
  dato: IsoDate
  arbeidsdag: boolean
  fridag?: string
  /**
   * De fremhevede oppgavene: én plass per behov, eller én per person for
   * oppgaver uten behov. De tomme plassene står bare der `visUdekket` sier ja,
   * og der en kladdvakt er i konflikt (vaktplanansvarlige).
   */
  plasser: Plass[]
  /** Alle andre, hver én gang, i visningsgruppene (tomme grupper utelates). */
  grupper: { gruppe: string; navn: string; personer: Personrad[] }[]
  /** Alle aktive medarbeidere denne dagen. */
  personer: Personrad[]
  /** Udekkede plasser som vises (`visUdekket`), ellers 0. */
  udekket: number
}

/**
 * Viser kalenderen de udekkede plassene dagen (P7c, #672)? Bare for
 * vaktplanansvarlige og lokale administratorer (`planlegger`), og bare fra i
 * dag til og med siste publiserte dag: en tidligere dag kan ikke lenger
 * dekkes, og etter den publiserte planen hører planleggingen til fanen
 * Vaktfordeling. Kolleger ser aldri tomme plasser, verken som «Udekket» eller
 * som «Ikke publisert».
 */
export const visUdekket = (state: PlannerState, dag: IsoDate, today: IsoDate, planlegger: boolean): boolean =>
  planlegger && dag >= today && !!state.publishedThrough && dag <= state.publishedThrough

/** Hvem som ser plassene som står udekket etter en publisering, sagt til den som publiserer ({@link visUdekket}, #1110). */
export const udekketEtterPublisering = (antall: number): string =>
  `${antall === 1 ? 'Den' : 'De'} står som udekket for vaktplanansvarlige og lokale administratorer. Kollegene ser ingen tom plass.`

/** Hvem som ser dagens plan: vaktplanansvarlige og lokale administratorer (`planlegger`), med kladdens konflikter i kalenderen. */
export interface Dagsplanvalg {
  planlegger?: boolean
  /** Kladdcellene i konflikt: de tomme plassene for vaktene deres står som konflikt. */
  konflikter?: readonly { personId: string; date: IsoDate; ny: CalendarEntry | null }[]
}

/** Er dagen en arbeidsdag i fagmiljøet (arbeidskalenderen, ikke ukedagen hardkodet)? */
export const erArbeidsdag = (rules: RuleSet, d: IsoDate): boolean => calendarDayKind(d, rules) === 'work'

/** Helligdagen, «Helg» eller «Ikke arbeidsdag» når dagen ikke er arbeidsdag. */
export const fridag = (rules: RuleSet, d: IsoDate): string | undefined =>
  erArbeidsdag(rules, d) ? undefined : (holidayName(d, workCalendarOf(rules).holidayCalendar ?? 'no') ?? (isWeekend(d) ? 'Helg' : 'Ikke arbeidsdag'))

/** Alfabetisk etter norsk rekkefølge. */
export const sammenlign = new Intl.Collator('nb').compare
const etterNavn = (a: Personrad, b: Personrad) => sammenlign(a.person.name, b.person.name)

/** Hvem som er med en dag. Utelatt: alle domenet regner som aktive. */
export type AktivPaa = (personId: string, dato: IsoDate) => boolean

/**
 * Hvem som har en rad en dag uten å være med: den innloggede selv før første
 * arbeidsdag (#1158), så hun finner seg selv i kalenderen med «Ikke begynt».
 */
export type Venterad = (personId: string, dato: IsoDate) => boolean

/**
 * Radene i en periode (A-KAL-08): medarbeiderne i listen for perioden
 * (`peopleInPeriod`) med minst én dag i perioden de er med i kalenderen etter
 * medlemskapet (`aktivPaa`), eller en registrering der. Listen gjelder i dag
 * for alle fremtidige dager, så den alene gir en rad også til den som først
 * begynner eller alt har sluttet etter perioden. Inne i perioden står dagene
 * utenfor medlemskapet som før («Ikke registrert», «Ikke aktiv»). Den som
 * har en `venterad` en av dagene, står også der, på plassen sin i listen.
 */
export function periodefolk(state: PlannerState, fra: IsoDate, til: IsoDate, today: IsoDate, aktivPaa: AktivPaa, venterad?: Venterad): Person[] {
  const registrert = new Set(state.entries.filter((e) => e.date >= fra && e.date <= til).map((e) => e.personId))
  const dager = eachDay(fra, til)
  const med = new Set(
    peopleInPeriod(state, fra, til, today)
      .filter((p) => registrert.has(p.id) || dager.some((d) => aktivPaa(p.id, d)))
      .map((p) => p.id),
  )
  if (venterad) for (const p of state.people) if (dager.some((d) => venterad(p.id, d))) med.add(p.id)
  return state.people.filter((p) => med.has(p.id))
}

/**
 * Egen rad øverst (#901): medarbeiderne med `meg` (den innloggede, eller den
 * simulerte i «Vis som») først, ellers i samme rekkefølge. Bare når `meg` er
 * blant dem, så filtrene gjelder som for andre.
 */
export function megForst<T extends { id: string }>(folk: readonly T[], meg: string | null): T[] {
  const i = meg ? folk.findIndex((p) => p.id === meg) : -1
  return i <= 0 ? [...folk] : [folk[i]!, ...folk.slice(0, i), ...folk.slice(i + 1)]
}

/**
 * Statusen slik den het og så ut dagen (`rules`: regelsettet som gjaldt da),
 * med dagens oppsett bare for en status det ikke hadde. Den samme i cellen,
 * i dagslisten, i månedskortet og i statusboblen.
 */
export function statusdef(state: PlannerState, rules: RuleSet, statusId: string): StatusDefinition | undefined {
  return statusIndex(rules).get(statusId) ?? statusIndex(state.rules).get(statusId)
}

/**
 * Medarbeiderne en dag, med status og visningsgruppe: de som er med dagen,
 * og den som har en registrering der uten å være med. En registrering vises
 * alltid, som i uka og tidslinjen; den dekker ingenting (`dayCoverage`). Den
 * med en `venterad` dagen står til slutt, merket (`Personrad.venter`).
 */
export function personrader(state: PlannerState, dato: IsoDate, today: IsoDate, aktivPaa?: AktivPaa, venterad?: Venterad): Personrad[] {
  const rules = rulesForDate(state, dato, today)
  const med = activePeopleAt(state, dato, today).filter((p) => !aktivPaa || aktivPaa(p.id, dato))
  const ider = new Set(med.map((p) => p.id))
  const utenfor = new Map<string, Person>()
  for (const e of state.entries) {
    if (e.date !== dato || ider.has(e.personId) || utenfor.has(e.personId)) continue
    const p = personAt(state, e.personId, dato, today) ?? state.people.find((x) => x.id === e.personId)
    if (p) utenfor.set(p.id, p)
  }
  const ventende = new Set(venterad ? state.people.filter((p) => !ider.has(p.id) && venterad(p.id, dato)).map((p) => p.id) : [])
  for (const id of ventende) if (!utenfor.has(id)) utenfor.set(id, personAt(state, id, dato, today) ?? state.people.find((x) => x.id === id)!)
  return [...med, ...utenfor.values()].map((person) => {
    // Hovedstatusen først (#1028); de andre står i `andre`.
    const [entry, ...resten] = entriesAt(state, person.id, dato, today)
    const status = entry ? statusdef(state, rules, entry.statusId) : undefined
    const andre = resten.flatMap((e) => {
      const s = statusdef(state, rules, e.statusId)
      return s ? [{ entry: e, status: s }] : []
    })
    const kind = dayKind(person, dato, rules)
    return {
      person,
      entry,
      status,
      gruppe: visningsgruppe(rules, entry?.statusId),
      ...(andre.length ? { andre } : {}),
      ...(!entry && kind !== 'work' ? { fri: fridag(rules, dato) ?? 'Helg' } : {}),
      ...(ventende.has(person.id) ? { venter: true as const } : {}),
    }
  })
}

/** Alle statusene i raden, hovedstatusen først (#1028). */
export const raderstatuser = (r: Pick<Personrad, 'entry' | 'status' | 'andre'>): Tilleggsstatus[] => [
  ...(r.entry && r.status ? [{ entry: r.entry, status: r.status }] : []),
  ...(r.andre ?? []),
]

export type Sortering = 'navn' | 'stilling' | 'status'

/** Stabil sortering: etter stilling eller status i oppsettets rekkefølge, alfabetisk ved lik verdi. */
export function sorter(state: PlannerState, rader: Personrad[], sortering: Sortering): Personrad[] {
  const kat = new Map(state.categories.map((c, i) => [c.id, i]))
  const stat = new Map(state.rules.statuses.map((s, i) => [s.id, i]))
  // Svarene på vaktvalget står sammen med statusen de er en variant av (#878).
  const verdi = (r: Personrad) => (sortering === 'stilling' ? (kat.get(r.person.categoryId) ?? 99) : sortering === 'status' ? (r.status ? (stat.get(statusFamily(state.rules, r.status.id)) ?? 98) : 99) : 0)
  return [...rader].sort((a, b) => verdi(a) - verdi(b) || etterNavn(a, b))
}

/** Radene gruppert etter stilling, i oppsettets rekkefølge. */
export function etterStilling(state: PlannerState, rader: Personrad[]): { id: string; navn: string; personer: Personrad[] }[] {
  return state.categories.map((c) => ({ id: c.id, navn: c.name, personer: rader.filter((r) => r.person.categoryId === c.id) })).filter((g) => g.personer.length)
}

/** Gruppen i dagsvisningen for den som ikke har begynt (`Personrad.venter`, #1158). */
export const VENTEGRUPPE = { id: 'venter', navn: 'Ikke begynt' } as const

/**
 * Gruppene i dagsvisningen: etter stilling, eller visningsgruppene med dem
 * som har fri (helg, helligdag) til slutt. Den som ikke har begynt, står i sin
 * egen gruppe først, så hun ikke telles blant dem som er til stede.
 */
export function daggrupper(
  state: PlannerState,
  rules: RuleSet,
  alle: Personrad[],
  kategori: 'tilstede' | 'stilling',
): { id: string; navn: string; personer: Personrad[] }[] {
  const venter = alle.filter((r) => r.venter)
  const rader = venter.length ? alle.filter((r) => !r.venter) : alle
  const forst = venter.length ? [{ ...VENTEGRUPPE, personer: venter }] : []
  if (kategori === 'stilling') return [...forst, ...etterStilling(state, rader)]
  const fri = rader.filter((r) => r.fri)
  return [
    ...forst,
    ...iGrupper(rules, rader).map((g) => ({ id: g.gruppe, navn: g.navn, personer: g.personer })),
    ...(fri.length ? [{ id: 'fri', navn: fri[0]!.fri!, personer: fri }] : []),
  ]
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
export function dagsplan(state: PlannerState, dato: IsoDate, today: IsoDate, aktivPaa?: AktivPaa, valg: Dagsplanvalg = {}): Dagsplan {
  const rules = rulesForDate(state, dato, today)
  const udekket = visUdekket(state, dato, today, !!valg.planlegger)
  const konflikter = (valg.konflikter ?? []).filter((k) => k.date === dato && k.ny)
  const personer = personrader(state, dato, today, aktivPaa)
  const dekning = dayCoverage(state, dato, today)
  const plasser: Plass[] = []
  for (const status of rules.statuses.filter((s) => s.highlighted)) {
    const slot = dekning.find((s) => s.status.id === status.id)
    if (!slot) {
      for (const r of personer)
        for (const x of raderstatuser(r)) if (x.entry.statusId === status.id) plasser.push({ status, entry: x.entry, person: r.person, ...andreEnn(r, x.entry) })
      continue
    }
    for (const e of slot.valid) {
      const r = personer.find((x) => x.person.id === e.personId)
      plasser.push({ status, entry: e, person: personAt(state, e.personId, dato, today), ...(r ? andreEnn(r, e) : {}) })
    }
    const iKonflikt = konflikter.filter((k) => k.ny!.statusId === status.id)
    for (let i = 0; i < slot.missing; i++) {
      const k = iKonflikt[i]
      if (!k && !udekket) continue
      const naa = k && entryAt(state, k.personId, dato, today)
      const person = k && personAt(state, k.personId, dato, today)
      plasser.push({ status, ...(k ? { konflikt: { ...(person ? { person } : {}), ...(naa ? { naa: statusdef(state, rules, naa.statusId) } : {}) } } : {}) })
    }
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
    udekket: udekket ? dekning.reduce((n, s) => n + s.missing, 0) : 0,
  }
}

/** Personens andre statuser enn `entry` samme dag (#1028), til plassen i dagens plan. */
function andreEnn(r: Personrad, entry: CalendarEntry): Pick<Plass, 'andre'> {
  const andre = raderstatuser(r).filter((x) => x.entry.id !== entry.id)
  return andre.length ? { andre } : {}
}

/** Én av den innloggedes egne kommende oppgaver. */
export interface MinOppgave {
  dato: IsoDate
  entry: CalendarEntry
  status: StatusDefinition
}

/**
 * Egne kommende vakter og oppgaver (A-NY-10): statusene i gruppen til stede
 * (vaktene, Referent, Opplæring i piloten) fra i dag til og med `til`, i den
 * planen `state` har, i datorekkefølge. Er planen den operative, er det bare
 * det som er publisert, aldri kladden.
 */
export function mineOppgaver(state: PlannerState, personId: string, today: IsoDate, til: IsoDate): MinOppgave[] {
  return state.entries
    .filter((e) => e.personId === personId && e.date >= today && e.date <= til)
    .flatMap((entry) => {
      const rules = rulesForDate(state, entry.date, today)
      const status = statusdef(state, rules, entry.statusId)
      return status && status.group === tilstedegruppe(rules)?.id ? [{ dato: entry.date, entry, status }] : []
    })
    .sort((a, b) => a.dato.localeCompare(b.dato) || sammenlign(a.status.name, b.status.name))
}

/** Dekningen en dag slik kalenderen viser den: plassene som skal dekkes, og de som er udekket. */
export interface Dekning {
  slots: CoverageSlot[]
  udekket: CoverageSlot[]
  /**
   * Sårbar eller svært sårbar bemanning dagen (#1047): tilgjengelige per
   * stillingsgruppe etter registreringene i kalenderen, uten foreløpige
   * vurderinger. Bare for dem `bemanningen` gjelder, ellers mangler den.
   */
  bemanning?: { niva: Exclude<Bemanningsniva, 'ordinar'>; tekst: string }
}

/**
 * Bemanningen en sårbar dag i ord: «Svært sårbar bemanning: LIS 1, Overleger
 * 3». Har noen av de fraværende i en gruppe et ønske ingen har avgjort, sier
 * gruppen det, så tallet kan leses sammen med fanen Ferie, som med
 * «Foreløpige vurderinger» regner dem som til stede (#1156): «LIS 1 av 3 til
 * stede (2 med ønske om fri)».
 */
export function bemanningstekst(rules: RuleSet, b: Bemanningsdag): string {
  const navn = new Map((rules.staffingLevels?.groups ?? []).map((g) => [g.id, g.name]))
  const onske = statusIndex(rules).get(vacationOf(rules)?.wishStatus ?? '')?.name
  const grupper = b.grupper.map((g) => {
    const gruppe = navn.get(g.gruppe) ?? g.gruppe
    return g.onsker && onske ? `${gruppe} ${g.antall} av ${g.medlemmer} til stede (${g.onsker} med ${liten(onske)})` : `${gruppe} ${g.antall}`
  })
  return `${b.niva === 'kritisk' ? 'Svært sårbar' : 'Sårbar'} bemanning: ${grupper.join(', ')}`
}

/**
 * Dekningen dagen slik den vises; en registrering utenfor medlemskapet dekker
 * ingenting (`dayCoverage`). Bare der `visUdekket` sier ja: ellers er den tom,
 * så ingen prikker og ingen «Udekket» står. Med `bemanning` (vaktplanansvarlige
 * og ferieansvarlige) også bemanningen på arbeidsdager fra i dag.
 */
export function dekningFor(state: PlannerState, dag: IsoDate, today: IsoDate, planlegger: boolean, bemanning = false): Dekning {
  const b = bemanning && dag >= today ? bemanningsdager(state, dag, dag, today)[0] : undefined
  const sarbar = b && b.niva !== 'ordinar' ? { niva: b.niva, tekst: bemanningstekst(rulesForDate(state, dag, today), b) } : undefined
  const med = (d: Dekning): Dekning => (sarbar ? { ...d, bemanning: sarbar } : d)
  if (!visUdekket(state, dag, today, planlegger)) return med({ slots: [], udekket: [] })
  const slots = dayCoverage(state, dag, today)
  return med({ slots, udekket: slots.filter((s) => s.missing > 0) })
}

/** Det udekkede og bemanningen dagen som tekst, til hint og skjermlesere. */
export const udekketTekst = (d: Dekning): string =>
  [d.udekket.length ? `Udekket: ${d.udekket.map((s) => (s.missing > 1 ? `${s.status.name} (${s.missing})` : s.status.name)).join(', ')}` : '', d.bemanning?.tekst ?? '']
    .filter(Boolean)
    .join('. ')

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
const liten = (s: string) => s.charAt(0).toLowerCase() + s.slice(1)
const utc = (d: IsoDate) => new Date(`${d}T00:00:00Z`)
const F = {
  lang: fmt({ weekday: 'long', day: 'numeric', month: 'long' }),
  langAar: fmt({ weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }),
  kort: fmt({ weekday: 'short', day: 'numeric', month: 'short' }),
  dagMnd: fmt({ day: 'numeric', month: 'short' }),
  dagMndLang: fmt({ day: 'numeric', month: 'long' }),
  mnd: fmt({ month: 'long', year: 'numeric' }),
  mndNavn: fmt({ month: 'long' }),
  mndKort: fmt({ month: 'short' }),
  ukedag: fmt({ weekday: 'long' }),
  ukedagKort: fmt({ weekday: 'short' }),
}

/** Kalenderdatoer som tekst. Datoen er fagmiljøets, uten klokkeslett, så den leses i UTC. */
/** «1 vakt», «2 vakter». */
export const flertall = (n: number, en: string, flere: string): string => `${n} ${n === 1 ? en : flere}`

/**
 * Lengden på en periode i ord: «5 dager», og arbeidsdagene i parentes når de
 * er færre («5 dager (2 arbeidsdager)»). Ferie-fanen teller arbeidsdager, så
 * de to tallene skal kunne leses sammen (#1110, A4-17).
 */
export function periodelengde(state: PlannerState, fra: IsoDate, til: IsoDate, today: IsoDate): string {
  const dager = eachDay(fra, til)
  const arbeid = dager.filter((d) => erArbeidsdag(rulesForDate(state, d, today), d)).length
  const alle = flertall(dager.length, 'dag', 'dager')
  return arbeid === dager.length ? alle : `${alle} (${flertall(arbeid, 'arbeidsdag', 'arbeidsdager')})`
}

export const dato = {
  lang: (d: IsoDate) => stor(F.lang.format(utc(d))),
  langAar: (d: IsoDate) => stor(F.langAar.format(utc(d))),
  /** «mandag 11. januar 2027», til bruk inni en setning. */
  iSetning: (d: IsoDate) => F.langAar.format(utc(d)),
  kort: (d: IsoDate) => stor(F.kort.format(utc(d)).replace(/\./g, '')),
  dagMnd: (d: IsoDate) => F.dagMnd.format(utc(d)).replace(/\.$/, ''),
  dagMndLang: (d: IsoDate) => F.dagMndLang.format(utc(d)),
  mnd: (d: IsoDate) => stor(F.mnd.format(utc(d))),
  /** «Januar», uten år. */
  mndNavn: (d: IsoDate) => stor(F.mndNavn.format(utc(d))),
  mndKort: (d: IsoDate) => stor(F.mndKort.format(utc(d)).replace('.', '')),
  ukedag: (d: IsoDate) => stor(F.ukedag.format(utc(d))),
  ukedagKort: (d: IsoDate) => stor(F.ukedagKort.format(utc(d)).replace('.', '')),
  /** «I dag», «I morgen», ellers ukedag og dato. */
  relativ: (d: IsoDate, today: IsoDate) => (d === today ? 'I dag' : d === addDays(today, 1) ? 'I morgen' : stor(F.kort.format(utc(d)).replace(/\./g, ''))),
}

// --- Visningene og periodene -------------------------------------------------------------------

export type Visning = 'dag' | 'uke' | 'maned' | 'tidslinje'
/**
 * Visningene: navnet og hurtigtasten (A-KAL-09). Tasten er også merket på smale
 * flater. Tidslinjen (#894) erstatter årsvisningen; T er «I dag», så den har L.
 */
export const VISNINGER: readonly { verdi: Visning; tekst: string; tast: string }[] = [
  { verdi: 'dag', tekst: 'Dag', tast: 'D' },
  { verdi: 'uke', tekst: 'Uke', tast: 'U' },
  { verdi: 'maned', tekst: 'Måned', tast: 'M' },
  { verdi: 'tidslinje', tekst: 'Tidslinje', tast: 'L' },
]
export const erVisning = (v: unknown): v is Visning => VISNINGER.some((x) => x.verdi === v)

export interface Periode {
  fra: IsoDate
  til: IsoDate
  tittel: string
  under?: string
}

/**
 * Det visningen viser rundt datoen: dagen, uka eller måneden. Tidslinjen har
 * ingen grenser (#894); her er perioden måneden til den synlige dagen
 * (tittelen og «I dag»), og det den tegner og henter, står i `tidslinjevindu.ts`.
 */
export function periode(visning: Visning, d: IsoDate): Periode {
  if (visning === 'dag') return { fra: d, til: d, tittel: dato.langAar(d) }
  if (visning === 'uke') {
    const fra = startOfWeek(d)
    const til = addDays(fra, 6)
    return { fra, til, tittel: `Uke ${isoWeek(d)}`, under: `${dato.dagMnd(fra)}–${dato.dagMnd(til)} ${til.slice(0, 4)}` }
  }
  return { fra: startOfMonth(d), til: endOfMonth(d), tittel: dato.mnd(d) }
}

/** Dagene visningen henter: måneden i hele uker, så rutenettet er fullt. */
export function hentetidsrom(visning: Visning, p: Periode): { fra: IsoDate; til: IsoDate } {
  return visning === 'maned' ? { fra: startOfWeek(p.fra), til: addDays(startOfWeek(p.til), 6) } : { fra: p.fra, til: p.til }
}

/** Helligdagen etter fagmiljøets helligdagskalender, eller undefined. */
export const helligdag = (rules: RuleSet, d: IsoDate): string | undefined => holidayName(d, workCalendarOf(rules).holidayCalendar ?? 'no')

/**
 * Det Helg-filteret skjuler: helger og helligdager, etter helligdagskalenderen
 * i oppsettet som gjaldt dagen (`rulesForDate`). Arbeidsdag og behov følger
 * fagmiljøets regler uansett.
 */
export const erHelg = (state: PlannerState, d: IsoDate, today?: IsoDate): boolean => isWeekend(d) || !!helligdag(rulesForDate(state, d, today), d)

/**
 * Forrige eller neste periode. Dagsnavigasjonen hopper over dager som er skjult. I tidslinjen (#894) er det en
 * måned: neste måneds første dag, eller denne månedens når den synlige dagen ikke er den første som vises i måneden
 * (ellers forrige måneds).
 */
export function naviger(visning: Visning, d: IsoDate, retning: 1 | -1, vises: (d: IsoDate) => boolean): IsoDate {
  if (visning === 'dag') {
    let n = addDays(d, retning)
    for (let i = 0; i < 14 && !vises(n); i++) n = addDays(n, retning)
    return n
  }
  if (visning === 'uke') return addDays(d, 7 * retning)
  if (visning === 'maned') return addMonths(d, retning)
  const start = startOfMonth(d)
  if (retning === 1) return addMonths(start, 1)
  let forste = start
  for (let i = 0; i < 14 && !vises(forste); i++) forste = addDays(forste, 1)
  return d > forste ? start : addMonths(start, -1)
}

// --- Byggeklossene i visningene ------------------------------------------------------------

/** «Man 28 des»: ukedag, dag og kort måned, så uka er entydig også ved årsskiftet. */
/** En celle slik visningen viser den: rad og kolonne i rutenettet (`data-rad`, `data-kol`). */
export interface Rutecelle extends Cell {
  rad: number
  kol: number
}

/**
 * Cellene i rektangelet mellom to celler slik de står i rutenettet som vises
 * (Shift+klikk i flervalg, A-FLT-01): radene og kolonnene visningen faktisk
 * har, etter sortering, inndeling og Helg-filteret, i hver retning. Vises
 * ikke `fra`, gir det bare `til`, så et skjult anker aldri gir et område.
 */
export function omrade(celler: readonly Rutecelle[], fra: Cell, til: Cell): Cell[] {
  const finn = (c: Cell) => celler.find((x) => x.personId === c.personId && x.date === c.date)
  const a = finn(fra)
  const b = finn(til)
  if (!a || !b) return [til]
  const [r1, r2] = [a.rad, b.rad].sort((x, y) => x - y) as [number, number]
  const [k1, k2] = [a.kol, b.kol].sort((x, y) => x - y) as [number, number]
  return celler.filter((c) => c.rad >= r1 && c.rad <= r2 && c.kol >= k1 && c.kol <= k2).map(({ personId, date }) => ({ personId, date }))
}

export const ukedagDato = (d: IsoDate): string => `${dato.ukedagKort(d)} ${Number(d.slice(8))} ${dato.mndKort(d).toLowerCase()}`

/** Tid og merknad til en registrering: «Kl. 08:00–12:00 · Kurs», eller undefined. */
export function detaljtekst(entry: Pick<CalendarEntry, 'time' | 'note'> | undefined): string | undefined {
  if (!entry) return undefined
  const deler = [entry.time ? `Kl. ${formatRange(entry.time)}` : null, entry.note?.trim() || null].filter(Boolean)
  return deler.length ? deler.join(' · ') : undefined
}

/**
 * Tittelen statusen står med i pillene (#1051): merknaden når den har en (også aktivitetens navn, #891), ellers
 * statusnavnet. Ikonet viser alltid statusen, og alt annet regnes fortsatt etter den.
 */
export const statustittel = (def: Pick<StatusDefinition, 'name'>, entry: Pick<CalendarEntry, 'note'> | undefined): string => entry?.note?.trim() || def.name

/** Klokkeslettet i pillen, «13:30–15:00», eller undefined. */
export const klokkeslett = (entry: Pick<CalendarEntry, 'time'> | undefined): string | undefined => (entry?.time ? formatRange(entry.time) : undefined)

/** Det en forklaring kan si om én status (#1051): navnet, merknaden, klokkeslettet, lås og konflikt i kladden. */
export interface Statusopplysning {
  navn: string
  merknad?: string
  /** «Kl. 13:30–15:00». */
  tid?: string
  laast?: boolean
  /** «I konflikt med Vakt 1 i kladden». */
  konflikt?: string
}

/** Hva av statusen som synes der den står: ikonet, tittelen (helt, ikke kortet ned) og klokkeslettet. */
export interface Synlig {
  ikon: boolean
  tittel: boolean
  tid: boolean
}

/**
 * Forklaringen ved pekeren (#1051): bare det som ikke synes fra før, en linje per status. Statusnavnet bare når
 * ikonet ikke synes, merknaden når tittelen ikke synes helt, klokkeslettet når det er skjult, lås når låsikonet
 * (ved tittelen) er skjult, og alltid en konflikt i kladden (hvilken vakt synes ikke). Undefined når alt synes:
 * da vises ingen forklaring.
 */
export function skjultForklaring(statuser: readonly (Statusopplysning & { synlig: Synlig })[]): string | undefined {
  const linjer = statuser.flatMap(({ synlig, ...o }) => {
    const deler = [
      synlig.ikon ? null : o.navn,
      synlig.tittel ? null : (o.merknad ?? null),
      synlig.tid ? null : (o.tid ?? null),
      o.laast && !synlig.tittel ? 'Låst' : null,
      o.konflikt ?? null,
    ].filter((x): x is string => !!x)
    return deler.length ? [deler.join(' · ')] : []
  })
  return linjer.length ? linjer.join('\n') : undefined
}

/** Sammenhengende løp av like nøkler, til overskrifter som dekker flere kolonner (måneder og uker i tidslinjen). */
export function lop<T>(liste: readonly T[], nokkel: (x: T) => string): { nokkel: string; forste: T; antall: number }[] {
  const ut: { nokkel: string; forste: T; antall: number }[] = []
  for (const x of liste) {
    const n = nokkel(x)
    const siste = ut[ut.length - 1]
    if (siste?.nokkel === n) siste.antall++
    else ut.push({ nokkel: n, forste: x, antall: 1 })
  }
  return ut
}

/** Det en dag medarbeideren ikke er med, heter: «Ikke begynt» før oppstartsdatoen (#1067, `utenforPaa` i data.ts). */
export type Utenfortekst = 'Ikke registrert' | 'Ikke aktiv' | 'Ikke begynt'

/** En dag medarbeideren ikke er med: «Ikke registrert» før første aktive dag, ellers «Ikke aktiv» (A-KAL-08). */
export const utenforTekst = (dag: IsoDate, forste: IsoDate | undefined): Exclude<Utenfortekst, 'Ikke begynt'> =>
  !forste || dag < forste ? 'Ikke registrert' : 'Ikke aktiv'

/** En dag i månedens rutenett: `vises` er usann for en dag Helg-filteret skjuler (plassen står tom). */
export interface Manedsdag {
  dato: IsoDate
  vises: boolean
}

/**
 * Månedens rutenett i hele uker. Ukedagene (0 = mandag) som har minst én dag
 * som vises, er kolonnene; skjuler Helg-filteret lørdag og søndag, faller de
 * kolonnene bort, men i dag vises alltid, og står den i en helg, står
 * kolonnen med tomme plasser de andre ukene.
 */
export function manedsrutenett(dag: IsoDate, vises: (d: IsoDate) => boolean): { kolonner: number[]; uker: Manedsdag[][] } {
  const fra = startOfWeek(startOfMonth(dag))
  const til = addDays(startOfWeek(endOfMonth(dag)), 6)
  const alle = eachDay(fra, til).map((d) => ({ dato: d, vises: vises(d) }))
  const kolonner = [0, 1, 2, 3, 4, 5, 6].filter((k) => alle.some((x, i) => i % 7 === k && (x.vises || !isWeekend(x.dato))))
  const uker: Manedsdag[][] = []
  for (let i = 0; i < alle.length; i += 7) uker.push(kolonner.map((k) => alle[i + k]!))
  return { kolonner, uker }
}
