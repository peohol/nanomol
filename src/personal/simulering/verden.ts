/**
 * Den syntetiske verdenen simuleringen kjører i: oppdiktede medarbeidere med
 * ansettelse, stilling, kvalifikasjoner og vaktandel over tid, og kalenderen
 * deres (ferie, møter, forskning, fravær). Alt er laget av tilfeldige tall
 * med fast frø, og ingenting er hentet fra en arbeidsplass
 * (docs/personal.md §3.1).
 *
 * Verdenen er fasitgrunnlaget: evalueringen (`fasit.ts`) regner forventet
 * vaktbelastning direkte herfra, uten å gå gjennom fordelingsmotoren.
 * `tilstand` oversetter den til domenets `PlannerState` slik appen gjør det
 * fra databasen (`byggTilstand` i kalender/data.ts): medarbeiderlisten slik
 * den gjaldt hver dag, i `peopleHistory`, `people` og `peopleSchedule`.
 */
import { defaultRuleSet, RULES_EPOCH, STATUS_IDS as S, withMultipleStatuses, withReferentTask } from '@delt/personal/catalog'
import { addDays, diffDays, holidayName, holidaysForYear, weekdayIndex } from '@delt/personal/dates'
import type { AllocationSettings, CalendarEntry, DutyShareSchedule, IsoDate, Person, PlannerState, RuleSet } from '@delt/personal/types'
import type { Tilfeldig } from './tilfeldig'

/** Et tidsrom, begge ender med. Uten `til`: på ubestemt tid. */
export interface Tidsrom {
  fra: IsoDate
  til?: IsoDate
}

export const iTidsrom = (t: Tidsrom, dag: IsoDate): boolean => t.fra <= dag && (t.til === undefined || dag <= t.til)

/** Hvor ofte medarbeideren har de ulike statusene; sannsynligheter per ledig arbeidsdag der ikke annet står. */
export interface Vaner {
  /** Faste ukedager (mandag = 0): f.eks. forskningsdag, eller arbeidsfri dag ved deltid (Borte uten fritak). */
  fasteDager: { ukedag: number; statusId: string; andel: number }[]
  /** Uker sammenhengende sommerferie. */
  sommerferie: number
  /** Sannsynlighet for ferie i hver av småferiene (vinterferie, påske, høstferie, romjul). */
  smaferie: number
  mote: number
  undervisning: number
  hjemmekontor: number
  avspasering: number
  forskning: number
  /** Kurs og opplæring (gir vaktfritak), som bolker på 1–3 dager. */
  kurs: number
  /** Korte, uforutsette fravær per år (Borte, kjent først samme dag). */
  fravaer: number
}

export const VANLIGE_VANER: Vaner = { fasteDager: [], sommerferie: 3, smaferie: 0.4, mote: 0.1, undervisning: 0.04, hjemmekontor: 0.05, avspasering: 0.015, forskning: 0.03, kurs: 0.004, fravaer: 3 }

/** Et langt, planlagt fravær eller en lang periode med en annen oppgave. */
export interface Langperiode extends Tidsrom {
  til: IsoDate
  statusId: string
  /** Administrativt vaktfritak (bare for Borte). */
  fritak?: boolean
}

export interface Medarbeider {
  id: string
  navn: string
  ansatt: Tidsrom[]
  stilling: { fra: IsoDate; kategori: string }[]
  kvalifikasjoner: (Tidsrom & { statusId: string })[]
  /** Ordinær vaktandel i prosent fra en dato; uten føringer 100 %. */
  vaktandel: { fra: IsoDate; prosent: number }[]
  vaner: Vaner
  lange: Langperiode[]
}

/** En status i kalenderen, med dagen den blir kjent (registrert). */
export interface Registrering {
  personId: string
  dato: IsoDate
  statusId: string
  fritak?: boolean
  /** Første dag registreringen står i kalenderen. */
  kjent: IsoDate
  /**
   * Går foran en vakt som alt er satt opp (ferie, kurs, uforutsett fravær og
   * lange perioder): vakten tas bort og må dekkes på nytt. Andre statuser
   * (møte, hjemmekontor og lignende) legges ikke inn på en dag med vakt.
   */
  hard: boolean
}

export type Oppsett = 'standard' | 'pilot'

export interface Verden {
  oppsett: Oppsett
  regler: RuleSet
  start: IsoDate
  slutt: IsoDate
  medarbeidere: Medarbeider[]
  registreringer: Registrering[]
}

export const KATEGORIER = [
  { id: 'lis', name: 'LIS', short: 'LIS' },
  { id: 'overlege', name: 'Overlege', short: 'OL' },
]

/** Regelsettet: standardoppsettet (Vakt 1 og Vakt 2), eller pilotens (flere statuser samme dag og Referent, §6.4–6.5). */
export function regelsett(oppsett: Oppsett, fordeling?: Partial<AllocationSettings>): RuleSet {
  const grunn = oppsett === 'pilot' ? withMultipleStatuses(withReferentTask(defaultRuleSet())) : defaultRuleSet()
  return fordeling ? { ...grunn, allocation: { ...grunn.allocation, ...fordeling } as AllocationSettings } : grunn
}

// ---------------------------------------------------------------------------
// Medarbeiderne en dag
// ---------------------------------------------------------------------------

export const erAnsatt = (m: Medarbeider, dag: IsoDate): boolean => m.ansatt.some((t) => iTidsrom(t, dag))

export function kategoriPaa(m: Medarbeider, dag: IsoDate): string {
  let k = m.stilling[0]!.kategori
  for (const s of m.stilling) if (s.fra <= dag) k = s.kategori
  return k
}

export const kvalifisertPaa = (m: Medarbeider, statusId: string, dag: IsoDate): boolean => m.kvalifikasjoner.some((k) => k.statusId === statusId && iTidsrom(k, dag))

/** Vaktandelen dagen, som brøk. */
export function vaktandelPaa(m: Medarbeider, dag: IsoDate): number {
  let p = 100
  for (const v of m.vaktandel) if (v.fra <= dag) p = v.prosent
  return p / 100
}

function personPaa(m: Medarbeider, dag: IsoDate): Person {
  const kval = [...new Set(m.kvalifikasjoner.filter((k) => iTidsrom(k, dag)).map((k) => k.statusId))]
  return { id: m.id, name: m.navn, categoryId: kategoriPaa(m, dag), qualifications: kval, active: erAnsatt(m, dag) }
}

/** Dagene medarbeiderlisten skifter. */
function skifter(medarbeidere: readonly Medarbeider[]): IsoDate[] {
  const dager = new Set<IsoDate>([RULES_EPOCH])
  const legg = (d: IsoDate | undefined, etter = 0) => {
    if (d && d > RULES_EPOCH) dager.add(etter ? addDays(d, etter) : d)
  }
  for (const m of medarbeidere) {
    for (const t of [...m.ansatt, ...m.kvalifikasjoner]) (legg(t.fra), legg(t.til, 1))
    for (const s of m.stilling) legg(s.fra)
  }
  return [...dager].sort()
}

/**
 * Domenets tilstand sett fra `iDag`, med kalenderen `entries`. Medarbeidernes
 * rekkefølge kan byttes (`rekkefolge`), for å prøve om den påvirker
 * fordelingen.
 */
export function tilstand(verden: Verden, iDag: IsoDate, entries: CalendarEntry[], publisertTil?: IsoDate, rekkefolge?: readonly string[]): PlannerState {
  const ordnet = rekkefolge ? rekkefolge.map((id) => verden.medarbeidere.find((m) => m.id === id)!) : verden.medarbeidere
  const liste = (dag: IsoDate) => ordnet.map((m) => personPaa(m, dag))
  const snapshot = (dag: IsoDate) => ({ effectiveFrom: dag, people: liste(dag) })
  const skift = skifter(ordnet).filter((d) => d !== iDag)
  const dutyShares: Record<string, DutyShareSchedule> = Object.fromEntries(
    ordnet.filter((m) => m.vaktandel.length).map((m) => [m.id, { ordinary: m.vaktandel.map((v) => ({ from: v.fra, percent: v.prosent })), temporary: [] }]),
  )
  return {
    unit: { id: 'sim', name: 'Simulert fagmiljø', workYearStartMonth: 1, timeZone: 'Europe/Oslo', hideWeekendsByDefault: false },
    categories: structuredClone(KATEGORIER),
    people: liste(iDag),
    rules: verden.regler,
    ruleVersions: [],
    ruleVersionSeq: verden.regler.version,
    peopleFrom: iDag,
    peopleHistory: skift.filter((d) => d < iDag).map(snapshot),
    peopleSchedule: skift.filter((d) => d > iDag).map(snapshot),
    entries,
    dutyShares,
    ...(publisertTil ? { publishedThrough: publisertTil } : {}),
  }
}

// ---------------------------------------------------------------------------
// Kalenderen
// ---------------------------------------------------------------------------

/** Arbeidsdag i simuleringen: mandag–fredag, ikke helligdag (pilotens arbeidskalender). */
export const erArbeidsdag = (dag: IsoDate): boolean => weekdayIndex(dag) < 5 && !holidayName(dag, 'no')

/** Mandagen i ISO-uke `uke` det året. */
function mandagIUke(aar: number, uke: number): IsoDate {
  const fjerde = `${aar}-01-04`
  return addDays(addDays(fjerde, -weekdayIndex(fjerde)), (uke - 1) * 7)
}

/** Hvor mange dager i forveien statusene vanligvis registreres. */
const VARSEL = { ferie: 120, smaferie: 60, kurs: 45, fast: 400, lang: 90, mote: 12, undervisning: 30, hjemmekontor: 5, avspasering: 10, forskning: 21 }

export interface Kalendervalg {
  /** Andelen møter og undervisning med svaret «Ja» og «Bare vakt 2» på «Kan du ha vakt denne dagen?»; resten svarer «Nei». */
  moteJa: number
  moteVakt2: number
  /** Uforutsett fravær på minst så mange arbeidsdager får administrativt vaktfritak. `null`: aldri. */
  fritakFraDager: number | null
}

export const VANLIG_KALENDER: Kalendervalg = { moteJa: 0.4, moteVakt2: 0.2, fritakFraDager: 6 }

/**
 * Kalenderen til én medarbeider i tidsrommet: høyst én status per dag, med
 * de lengste og mest bindende først (lange perioder, ferie, uforutsett
 * fravær, faste dager, kurs, så de løse statusene). Hvert trekk bruker en
 * egen tallrekke per medarbeider og dag (eller år), så resultatet ikke
 * avhenger av rekkefølgen noe regnes i.
 */
export function kalenderFor(m: Medarbeider, fra: IsoDate, til: IsoDate, rng: Tilfeldig, valg: Kalendervalg, oppsett: Oppsett): Registrering[] {
  const dager = new Map<IsoDate, Registrering>()
  const sett = (dato: IsoDate, statusId: string, varsel: number, hard: boolean, fritak?: boolean, kjent?: IsoDate) => {
    if (dato < fra || dato > til || dager.has(dato) || !erArbeidsdag(dato) || !erAnsatt(m, dato)) return
    dager.set(dato, { personId: m.id, dato, statusId, kjent: kjent ?? addDays(dato, -varsel), hard, ...(fritak ? { fritak: true } : {}) })
  }
  const strekk = (start: IsoDate, slutt: IsoDate, statusId: string, varsel: number, hard: boolean, fritak?: boolean, kjent?: IsoDate) => {
    const k = kjent ?? addDays(start, -varsel)
    for (let d = start; d <= slutt; d = addDays(d, 1)) sett(d, statusId, 0, hard, fritak, k)
  }

  for (const l of m.lange) strekk(l.fra, l.til, l.statusId, VARSEL.lang, true, l.fritak)

  for (let aar = Number(fra.slice(0, 4)); aar <= Number(til.slice(0, 4)); aar++) {
    const r = rng.gren(`${m.id}:${aar}:ferie`)
    if (m.vaner.sommerferie > 0) {
      const start = mandagIUke(aar, r.heltall(25, 31))
      strekk(start, addDays(start, m.vaner.sommerferie * 7 - 1), S.vacation, VARSEL.ferie, true)
    }
    const paaske = [...holidaysForYear(aar)].find(([, navn]) => navn === 'Skjærtorsdag')![0]
    const smaa: [IsoDate, IsoDate][] = [
      [mandagIUke(aar, r.velg([8, 9])), ''],
      [addDays(paaske, -3), addDays(paaske, -1)],
      [mandagIUke(aar, 40), ''],
      [`${aar}-12-27`, `${aar}-12-31`],
    ]
    for (const [start, slutt] of smaa) if (r.sjanse(m.vaner.smaferie)) strekk(start, slutt || addDays(start, 4), S.vacation, VARSEL.smaferie, true)

    // Uforutsett fravær: mest korte, noen få lange. Blir kjent første dag.
    const f = rng.gren(`${m.id}:${aar}:fravaer`)
    const antall = Math.floor(m.vaner.fravaer) + (f.sjanse(m.vaner.fravaer % 1) ? 1 : 0) + (m.vaner.fravaer > 0 ? f.heltall(-1, 1) : 0)
    for (let i = 0; i < antall; i++) {
      const start = addDays(`${aar}-01-01`, f.heltall(0, 364))
      const u = f.tall()
      const arbeidsdager = u < 0.75 ? f.heltall(1, 3) : u < 0.95 ? f.heltall(4, 10) : f.heltall(15, 40)
      let slutt = start
      for (let n = erArbeidsdag(start) ? 1 : 0; n < arbeidsdager; slutt = addDays(slutt, 1)) if (erArbeidsdag(addDays(slutt, 1))) n += 1
      const fritak = valg.fritakFraDager !== null && arbeidsdager >= valg.fritakFraDager
      for (let d = start; d <= slutt; d = addDays(d, 1)) {
        // Fraværet går foran alt unntatt lange perioder og ferie som alt står der.
        if (d >= fra && d <= til && erArbeidsdag(d) && erAnsatt(m, d) && !dager.has(d)) dager.set(d, { personId: m.id, dato: d, statusId: S.away, kjent: start, hard: true, ...(fritak ? { fritak: true } : {}) })
      }
    }
  }

  const moteStatus = (r: Tilfeldig, ja: string, vakt2: string, nei: string) => {
    const u = r.tall()
    return u < valg.moteJa ? ja : u < valg.moteJa + valg.moteVakt2 ? vakt2 : nei
  }
  for (let d = fra; d <= til; d = addDays(d, 1)) {
    if (dager.has(d) || !erArbeidsdag(d) || !erAnsatt(m, d)) continue
    const r = rng.gren(`${m.id}:${d}`)
    const fast = m.vaner.fasteDager.find((x) => x.ukedag === weekdayIndex(d))
    if (fast && r.sjanse(fast.andel)) {
      sett(d, fast.statusId, VARSEL.fast, true)
      continue
    }
    const u = r.tall()
    const v = m.vaner
    let sum = v.kurs
    if (u < sum) {
      strekk(d, addDays(d, r.heltall(0, 2)), S.training, VARSEL.kurs, true)
      continue
    }
    if (u < (sum += v.mote)) sett(d, moteStatus(r, S.meetingDuty, S.meetingDuty2, S.meeting), VARSEL.mote, false)
    // Undervisning har vaktvalg bare i pilotens oppsett (§6.5).
    else if (u < (sum += v.undervisning)) sett(d, oppsett === 'pilot' ? moteStatus(r, S.teachingDuty, S.teachingDuty2, S.teaching) : S.teaching, VARSEL.undervisning, false)
    else if (u < (sum += v.hjemmekontor)) sett(d, S.homeOffice, VARSEL.hjemmekontor, false)
    else if (u < (sum += v.avspasering)) sett(d, S.timeOff, VARSEL.avspasering, false)
    else if (u < (sum += v.forskning)) sett(d, S.research, VARSEL.forskning, false)
  }
  return [...dager.values()].sort((a, b) => a.dato.localeCompare(b.dato))
}

/** Antall arbeidsdager i tidsrommet. */
export function arbeidsdagerI(fra: IsoDate, til: IsoDate): number {
  let n = 0
  for (let d = fra; d <= til; d = addDays(d, 1)) if (erArbeidsdag(d)) n += 1
  return n
}

export const dagerMellom = diffDays
