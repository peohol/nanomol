/**
 * Statusredigeringen uten utseende (A-BOB, A-MRK, A-OVT, A-FLT, A-FRI,
 * A-NY-17/18, K-TIL-6): det statusboblen, flervalget og dobbeltklikket i
 * visningene gjør, samlet ett sted, så de oppfører seg likt i alle visninger.
 *
 * Alt går gjennom domenekommandoene (`setStatus`, `statusChangeDraft`,
 * `removeEntry`, `updateDetails`, `setExemption`, `applyToCells`) med
 * `useRett().domeneRolle`, og hele overgangen kontrolleres med `sperreFor`
 * før `commit`, så egne statuser følger `own.ts` uansett vei inn. En sperret
 * endring gir årsaken tilbake, og den vises der endringen ble forsøkt.
 * Vellykkede endringer gir ingen melding; bare en vakt som blir udekket gjør
 * det (A-FLY-06, A-ANG-01).
 */
import { useEffect, useMemo, useRef, useState } from 'react'
import {
  applyToCells,
  removeEntry,
  setExemption,
  setStatus,
  statusChangeDraft,
  updateDetails,
  type BulkCellResult,
  type BulkOperation,
  type BulkResult,
} from '@delt/personal/commands'
import { setEntryLocked } from '@delt/personal/allocation/proposal'
import { analyzeDrop, commitDrop, describeMove } from '@delt/personal/move'
import { answerAccepting, dutyChoices, isListedStatus, statusFamily } from '@delt/personal/catalog'
import { combinesWithAll } from '@delt/personal/kombinasjoner'
import { formatTime, isValidRange, parseTime } from '@delt/personal/dates'
import { can } from '@delt/personal/permissions'
import { checkNote, NOTE_MAX_LENGTH } from '@delt/personal/privacy'
import {
  allowsAdministrativeExemption,
  entriesAt,
  entryAt,
  entryProblems,
  hasStatusAt,
  personAt,
  personById,
  dutiesAt,
  planSet,
  periodeRegler,
  rulesForDate,
  statusIndex,
  type Cell,
  type CoverageEffect,
  type SetPlan,
  type Violation,
} from '@delt/personal/rules'
import { kanGjentas, type Serieendring, type Serieinnhold } from '@delt/personal/statusserier'
import type { CalendarEntry, IsoDate, Person, PlannerState, StatusDefinition, TimeRange } from '@delt/personal/types'
import { useAktivitetsstatuser } from '../aktiviteter/aktivitetsstatuskontekst'
import { useSerieredigering } from '../gjentakelse/serieredigeringskontekst'
import { useKalender, useKalenderbilde } from './Kalenderdata'
import { endringsmelding } from './meldingstekst'
import { useRett, type Rett } from './rett'
import { dato, statusdef, statusgrupper } from './visning'

/** En beregnet endring: tilstanden etter, og vaktene som blir udekket. */
export interface Endring {
  state: PlannerState
  uncovered: readonly CoverageEffect[]
}

const feiltekst = (e: unknown): string => (e instanceof Error ? e.message : String(e))
const brudd = (v: readonly Violation[]): string => v.map((x) => x.message).join(' ')

/** «Kari Nordmann, 24. nov.», til endringenes navn i angrelisten. */
const hvorFor = (navn: string | undefined, dag: IsoDate) => `${navn ?? ''}, ${dato.dagMnd(dag)}`

/**
 * Registreringen en endring ga i cellen (#1028): den som er ny, ellers den som er endret, eller `undefined`. Et
 * statusbytte gir en ny registrering; samme status med ny merknad eller tid beholder ID-en. Den nye går foran: en
 * annen registrering samme dag kan også være skrevet på nytt av endringen (#1107).
 */
export function nyRegistrering(for_: PlannerState, etter: PlannerState, cell: Cell): CalendarEntry | undefined {
  const gamle = new Map(for_.entries.map((e) => [e.id, e]))
  const cellens = etter.entries.filter((e) => e.personId === cell.personId && e.date === cell.date)
  return cellens.find((e) => !gamle.has(e.id)) ?? cellens.find((e) => gamle.get(e.id) !== e)
}

/** Er statusen en vakt (bemannet, ikke en lettere oppgave som Referent) etter regelsettet? */

/**
 * Registreringen i boblen: den valgte (`oppforing`), eller hovedstatusen; `LEGG_TIL` er en ny ved siden av de andre.
 * `fulgt` er registreringen valget sist ga: når ID-en ikke finnes lenger (databasen har gitt den lagrede
 * registreringen sin egen ID), følger valget den samme statusen i stedet for å falle tilbake til hovedstatusen (#1107).
 */
export const LEGG_TIL = 'legg-til'
export function valgtRegistrering(state: PlannerState, personId: string, dag: IsoDate, oppforing: string | undefined, fulgt?: CalendarEntry): CalendarEntry | undefined {
  if (oppforing === LEGG_TIL) return undefined
  const liste = entriesAt(state, personId, dag)
  if (!oppforing) return liste[0]
  return liste.find((e) => e.id === oppforing) ?? (fulgt && (liste.find((e) => e.id === fulgt.id) ?? liste.find((e) => e.statusId === fulgt.statusId))) ?? liste[0]
}

/**
 * Lagringen alle redigeringene deler: kontroll av hele overgangen, `commit`,
 * og melding bare når en vakt blir udekket. Gir årsaken når endringen ikke
 * kan lagres, ellers `null`.
 */
/** Hvorfor en status fra en aktivitet ikke slettes (#828). */
export const AVLEDET_SLETTES = 'Statusen kommer fra en aktivitet og kan ikke slettes. Velg en annen status for å overstyre den.'

/** Det `lagre` kan få med seg: et svar når endringen er lagret, og om cellen skal tilbake til serien. */
export interface Lagrevalg {
  ved?: (lagret: boolean) => void
  knytt?: boolean
}

export function useLagring() {
  const { state, today, commit } = useKalender()
  const rett = useRett()
  /**
   * `base` er tilstanden endringen er regnet ut fra (standard: den viste). `valg.ved` får vite om endringen
   * ble lagret (en sammensatt handling som venter på den, #843), og `valg.knytt` gir cellen tilbake til serien.
   */
  const lagre = (label: string, endring: Endring, base: PlannerState = state, valg: Lagrevalg = {}): string | null => {
    const sperret = rett.sperreFor(endring.state)
    if (sperret) return sperret
    const n = endring.uncovered.length ? endringsmelding(label, endring.uncovered) : null
    try {
      // Varselet om udekkede vakter kommer når endringen er lagret, med «Angre» for nettopp den.
      const lagret = commit(label, endring.state, base, n ? { tekst: n.text, tone: n.tone } : undefined, undefined, valg.knytt ? { knytt: true } : undefined)
      if (valg.ved) void lagret.then(valg.ved, () => valg.ved?.(false))
    } catch (e) {
      return feiltekst(e)
    }
    return null
  }
  /** Kjører en beregning som kan kaste (`DomainError`, manglende rettighet), og gir feilen som tekst. */
  const kjor = (fn: () => string | null | void): string | null => {
    try {
      return fn() ?? null
    } catch (e) {
      return feiltekst(e)
    }
  }
  /** Fjerner registreringen (slett, nytt klikk på valgt status, dobbeltklikk i visningene). */
  const fjern = (entry: CalendarEntry, valg?: Lagrevalg): string | null =>
    // En status fra en aktivitet kommer tilbake så lenge aktiviteten gjelder (#828): den overstyres, ikke slettes.
    entry.activity ? AVLEDET_SLETTES : kjor(() => {
      const navn = statusIndex(rulesForDate(state, entry.date, today)).get(entry.statusId)?.name ?? 'Status'
      return lagre(`${navn} fjernet for ${hvorFor(personById(state, entry.personId)?.name, entry.date)}`, removeEntry(state, rett.domeneRolle, entry.id, today), state, valg)
    })
  return { rett, lagre, kjor, fjern }
}

/**
 * En endring av én celle utenfor boblen, med de samme kontrollene og navnene
 * i angrelisten: «Bare denne dagen» for en gjentakende status (#752), valgt etter
 * at endringen ble gjort i boblen. Gir årsaken når den ikke kan lagres.
 */
export function useCelleendring() {
  const { state, today } = useKalenderbilde()
  const { rett, lagre, kjor, fjern } = useLagring()
  /**
   * Statusen, merknaden og klokkeslettet i én endring (det som ikke er med, står; `null` fjerner): ett steg
   * i angrelisten også når brukeren endret flere felt før omfanget ble valgt.
   */
  const endre = (entry: CalendarEntry, e: Serieendring, navn: string, valg?: Lagrevalg): string | null =>
    kjor(() => {
      const statusId = e.status ?? entry.statusId
      // Nettopp denne registreringen; de andre samme dag står (#1028).
      const grunn = statusChangeDraft(state, { personId: entry.personId, date: entry.date }, statusId, entry.id)
      const time = e.tid === undefined ? grunn.time : (e.tid ?? undefined)
      const note = e.merknad === undefined ? grunn.note : (e.merknad ?? undefined)
      const r = setStatus(state, rett.domeneRolle, { personId: entry.personId, date: entry.date, statusId, entryId: entry.id, ...(time ? { time } : {}), ...(note ? { note } : {}) }, { today })
      if (r.plan.violations.length) return brudd(r.plan.violations)
      if (r.plan.takesOver) return 'Statusen er allerede tildelt en annen.'
      const statuser = statusIndex(rulesForDate(state, entry.date, today))
      const hva = statusId !== entry.statusId ? `${statuser.get(entry.statusId)?.name ?? 'Status'} byttet til ${statuser.get(statusId)?.name ?? 'Status'}` : navn
      return lagre(`${hva} for ${hvorFor(personById(state, entry.personId)?.name, entry.date)}`, r, state, valg)
    })
  /**
   * «Fjern unntak» i en fraværsperiode (#843): cellen får seriens innhold igjen og knyttes til serien, som én
   * endring i angrelisten (angre gir unntaket tilbake).
   */
  const knytt = (personId: string, date: IsoDate, innhold: Serieinnhold, serie: string, navn: string): string | null =>
    kjor(() => {
      const r = setStatus(state, rett.domeneRolle, { personId, date, statusId: innhold.status, ...(innhold.tid ? { time: innhold.tid } : {}), ...(innhold.merknad ? { note: innhold.merknad } : {}) }, { today })
      if (r.plan.violations.length) return brudd(r.plan.violations)
      if (r.plan.takesOver) return 'Statusen er allerede tildelt en annen.'
      // Bare registreringen endringen ga, knyttes; de andre samme dag står (#1028).
      const ny = nyRegistrering(state, r.state, { personId, date })
      const entries = r.state.entries.map((x) => (x.id === ny?.id ? { ...x, series: serie } : x))
      return lagre(`${navn} for ${hvorFor(personById(state, personId)?.name, date)}`, { ...r, state: { ...r.state, entries } }, state, { knytt: true })
    })
  /**
   * Flytter registreringen til en annen dag hos samme medarbeider, som et drag til en ledig dag («Bare denne dagen» for
   * en forekomst i en gjentakelse, #945). Er dagen opptatt, sier den hva som går i stedet.
   */
  const flytt = (entry: CalendarEntry, til: IsoDate): string | null =>
    kjor(() => {
      const kilde = { kind: 'entry' as const, entryId: entry.id }
      const mal = { personId: entry.personId, date: til }
      const a = analyzeDrop(state, rett.domeneRolle, kilde, mal, today)
      if (a.outcome === 'same') return null
      if (a.outcome !== 'ok') return a.blocker ? `${dato.dagMnd(til)} har alt en status. Dra statusen dit for å bytte eller erstatte den.` : (a.reasons[0] ?? 'Statusen kan ikke flyttes dit.')
      return lagre(describeMove(state, a, 'move'), commitDrop(state, rett.domeneRolle, kilde, mal, 'move', undefined, today), state)
    })
  return { endre, fjern, knytt, flytt }
}

// --- Statusboblen ----------------------------------------------------------------------------

/** Et statusvalg i boblen: valgt, eller hvorfor det ikke kan velges her. */
export interface Statusvalg {
  status: StatusDefinition
  valgt: boolean
  /** Hvorfor statusen ikke kan velges, eller `null`. */
  hindring: string | null
}

export interface Statusvalggruppe {
  gruppe: string
  navn: string
  items: Statusvalg[]
}

/** Et bytte som tar bort andre statuser samme dag fordi de ikke kan stå sammen med den nye (#1028). */
export interface Fortrengning {
  status: StatusDefinition
  /** Statusen som byttes (den valgte registreringen), hvis noen. */
  erstatter?: StatusDefinition
  /** De andre registreringene som fjernes. */
  fjernes: { entry: CalendarEntry; status: StatusDefinition }[]
  bekreft: () => void
  avbryt: () => void
}

/** Vakten er tildelt en annen samme dag: spørsmålet, og hva overtakelsen fører med seg (A-OVT-01). */
export interface Overtakelse {
  status: StatusDefinition
  /** Den som har vakten nå. */
  fra: string
  /** Den som overtar. */
  til: string
  /** Statusene den som overtar, mister: den som byttes, og de som ikke kan stå sammen med vakten (#1028). */
  mister: readonly StatusDefinition[]
  udekket: readonly CoverageEffect[]
  bekreft: () => void
  avbryt: () => void
}

/**
 * Hvorfor statusen aldri kan velges av den innloggede, uansett dag (utgått,
 * eller en vakt eller oppgave som fordeles, for en kollega). Navnet står i
 * teksten, så den også stemmer for en lettere oppgave som Referent.
 */
export function rollehindring(s: Pick<StatusDefinition, 'id' | 'active' | 'name'>, rett: Pick<Rett, 'planlegger' | 'vakttyper'>): string | null {
  if (!s.active) return 'Statusen er utgått.'
  return !rett.planlegger && rett.vakttyper.has(s.id) ? `${s.name} fordeles av vaktplanansvarlig.` : null
}

export function useStatusredigering(personId: string, dag: IsoDate, oppforing?: string) {
  const { state, role, today } = useKalenderbilde()
  const { rett, lagre, kjor, fjern: fjernEntry } = useLagring()
  const serie = useSerieredigering()
  const aktivitetsstatus = useAktivitetsstatuser()
  const person: Person | undefined = personAt(state, personId, dag, today) ?? personById(state, personId)
  const rules = rulesForDate(state, dag, today)
  const statuses = statusIndex(rules)
  // Registreringen boblen gjelder (#1028): den valgte, ellers hovedstatusen; «+ Legg til status» gir en ny ved siden av.
  const [valgtId, settValgtId] = useState(oppforing)
  const alle = entriesAt(state, personId, dag)
  // Registreringen valget sist ga: den følges når den lagrede registreringen får en annen ID enn den lokale (#1107).
  const fulgt = useRef<{ valg: string | undefined; entry: CalendarEntry | undefined }>({ valg: oppforing, entry: undefined })
  const entry = valgtRegistrering(state, personId, dag, valgtId, fulgt.current.valg === valgtId ? fulgt.current.entry : undefined)
  useEffect(() => {
    fulgt.current = { valg: valgtId, entry }
  }, [valgtId, entry])
  const leggTil = !entry && alle.length > 0
  const valgt = entry ? statusdef(state, rules, entry.statusId) : undefined
  // Et svar på vaktvalget velges med statusen det er en variant av (Møte, #878).
  const familie = entry ? statusFamily(rules, entry.statusId) : undefined
  const cell: Cell = { personId, date: dag }
  const hvor = hvorFor(person?.name, dag)
  /**
   * Hvorfor cellen ikke kan endres her (en annens, tidligere dag, egen vakt), eller `null`; med flere statuser
   * samme dag også hvorfor den valgte registreringen ikke kan det (en vakt ved siden av andre statuser, #1028).
   */
  const sperre = rett.sperre(personId, dag) ?? (entry ? rett.sperreRegistrering(entry) : null)
  const kanRedigere = !sperre
  const [melding, settMelding] = useState<string | null>(null)
  const [overtar, settOvertar] = useState<string | null>(null)
  /** Et bytte som fjerner andre statuser samme dag, til det er bekreftet (#1028). */
  const [fortrenger, settFortrenger] = useState<string | null>(null)

  const navnPaa = (id: string) => personById(state, id)?.name ?? 'en annen'
  /** Utkastet for statusen: et bytte av den valgte registreringen, eller en ny ved siden av de andre. */
  // En ny status med vaktvalg ved siden av en vakt godtar vakten (Møte, «Ja», #1028).
  // Et svar på vaktvalget ved siden av en vakt godtar den (#1028), med mindre svaret er valgt uttrykkelig (`svar`):
  // da avviser planen et svar som ikke godtar vakten (`dutyAnswer`).
  const utkast = (statusId: string, svar = false) => {
    const id = svar ? statusId : answerAccepting(rules, statusId, dutiesAt(state, cell, new Set(entry ? [entry.id] : [])))
    return entry ? statusChangeDraft(state, cell, id, entry.id) : { ...cell, statusId: id }
  }
  /** Hvorfor statusen ikke kan velges, uten å endre noe. */
  const hindring = (s: StatusDefinition, plan?: SetPlan): string | null => {
    if (entry?.statusId === s.id) return null
    const r = rollehindring(s, rett)
    if (r) return r
    const p = plan ?? planSet(state, utkast(s.id), today)
    if (p.violations.length) return brudd(p.violations)
    // Overtakelse er planleggernes (A-OVT, K-TIL-6).
    if (p.takesOver && !rett.planlegger) return `Allerede tildelt ${navnPaa(p.takesOver.personId)}.`
    // En kollega kan ikke fortrenge sin egen vakt med et bytte (#1028).
    const vakt = p.displaces.map((e) => rett.sperreRegistrering(e)).find(Boolean)
    return vakt ?? null
  }

  /** Statusene som kan legges til ved siden av dem dagen har (#1028): de som kan stå sammen med alle. */
  const kanLeggesTil = (s: StatusDefinition) => combinesWithAll(rules, alle.map((e) => e.statusId), s.id)
  const velgbar = (s: StatusDefinition) => s.active && (rett.planlegger || !rett.vakttyper.has(s.id))
  /** Kan en status legges til ved siden av dem dagen har (#1028)? Aldri uten kombinasjoner i oppsettet. */
  const kanLeggeTil = alle.length > 0 && !rett.sperre(personId, dag) && rules.statuses.some((s) => velgbar(s) && isListedStatus(s) && kanLeggesTil(s))

  // Utgåtte statuser kan ikke velges (A-STA-11), og vaktene vises ikke for kolleger; den valgte står alltid, så den kan fjernes.
  // «+ Legg til status» viser bare statusene som kan stå sammen med dem dagen har (#1028).
  const grupper: Statusvalggruppe[] = useMemo(
    () =>
      statusgrupper(
        rules,
        rules.statuses.filter((s) => s.id === familie || (velgbar(s) && (!leggTil || kanLeggesTil(s)))),
      ).map((g) => ({
        ...g,
        items: g.items.map((status) => ({ status, valgt: status.id === familie, hindring: kanRedigere && status.id !== familie ? hindring(status) : kanRedigere ? null : sperre })),
      })),
    [state, rules, entry, leggTil, rett, kanRedigere, sperre], // eslint-disable-line react-hooks/exhaustive-deps
  )

  /**
   * Fjerner statusen; gir årsaken når den ikke kan fjernes, og står da i
   * boblen. En gjentakende status spør først om omfanget (#752).
   */
  const fjern = (): string | null => {
    if (entry && serie.gjelder(entry) && !sperre) {
      settMelding(null)
      serie.spor({ entry, handling: 'slette' })
      return null
    }
    // En egen status over en aktivitets status: spør om aktivitetens skal tilbake (#828); slettingen gjøres etter et
    // ja, og feiler den, står årsaken i kalenderens melding, for boblen er lukket.
    if (entry && !sperre && aktivitetsstatus.slette(entry)) {
      settMelding(null)
      return null
    }
    const tekst = entry ? fjernEntry(entry) : null
    settMelding(tekst)
    return tekst
  }

  /** Velg statusen. `svar`: et svar på vaktvalget (#878), som bytter statusen i stedet for å fjerne den. */
  const velg = (s: StatusDefinition, { svar = false }: { svar?: boolean } = {}) => {
    settOvertar(null)
    if (sperre) return settMelding(sperre)
    // Et nytt klikk på den valgte fjerner den, også når et annet svar på vaktvalget står (#878).
    if (entry?.statusId === s.id || (familie === s.id && !svar)) return void fjern()
    // En gjentakende status til en annen som kan gjentas: omfanget velges først (#752). En vakt gjelder bare denne
    // datoen, uten spørsmål, men venter bak en endring av cellen som alt venter (en merknad), så ingen går tapt.
    if (entry && serie.gjelder(entry) && (kanGjentas(periodeRegler(state), s.id) || serie.venter(entry))) {
      const h = hindring(s)
      if (h) return settMelding(`${s.name} kan ikke velges: ${h}`)
      settMelding(null)
      // Tar byttet andre statuser denne dagen, bekreftes det før omfanget velges (#1028), som utenfor en serie.
      if (planSet(state, utkast(s.id), today).displaces.length && fortrenger !== s.id) return settFortrenger(s.id)
      settFortrenger(null)
      return serie.spor({ entry, handling: 'endre', endring: { status: s.id } })
    }
    settMelding(
      kjor(() => {
        const draft = utkast(s.id, svar)
        const r = setStatus(state, rett.domeneRolle, draft, { today })
        const h = hindring(s, r.plan)
        if (h) return `${s.name} kan ikke velges: ${h}`
        if (r.plan.takesOver) {
          settOvertar(s.id)
          return null
        }
        // Et bytte som tar bort andre statuser samme dag, venter på et uttrykkelig ja (#1028).
        if (r.plan.displaces.length && fortrenger !== s.id) {
          settFortrenger(s.id)
          return null
        }
        settFortrenger(null)
        const svaret = svar ? dutyChoices(rules, s.id)?.find((c) => c.statusId === s.id)?.label : undefined
        const tekst = lagre(svaret ? `${s.name}, kan ha vakt: ${svaret}, for ${hvor}` : valgt ? `${valgt.name} byttet til ${s.name} for ${hvor}` : `${s.name} for ${hvor}`, r)
        // Boblen følger registreringen endringen ga (et bytte gir en ny, #1028).
        if (!tekst) settValgtId(nyRegistrering(state, r.state, cell)?.id)
        return tekst
      }),
    )
  }

  // Bekreftelsen av et bytte som fjerner andre statuser samme dag (#1028), regnet ut på nytt fra tilstanden nå.
  let fortrengning: Fortrengning | null = null
  const fortrengerStatus = fortrenger ? statuses.get(fortrenger) : undefined
  if (fortrengerStatus) {
    const plan = planSet(state, utkast(fortrengerStatus.id), today)
    if (plan.displaces.length && !plan.violations.length)
      fortrengning = {
        status: fortrengerStatus,
        ...(valgt ? { erstatter: valgt } : {}),
        fjernes: plan.displaces.flatMap((e) => {
          const def = statusdef(state, rules, e.statusId)
          return def ? [{ entry: e, status: def }] : []
        }),
        avbryt: () => settFortrenger(null),
        bekreft: () => velg(fortrengerStatus),
      }
  }

  // Overtakelsen regnes ut på nytt fra tilstanden slik den er nå, så sanntid og angre ikke gir et utdatert valg.
  let overtakelse: Overtakelse | null = null
  const overtattStatus = overtar ? statuses.get(overtar) : undefined
  if (overtattStatus && rett.planlegger) {
    const draft = utkast(overtattStatus.id)
    const plan = planSet(state, draft, today)
    if (plan.takesOver && !plan.violations.length) {
      const fra = navnPaa(plan.takesOver.personId)
      const r = setStatus(state, rett.domeneRolle, draft, { today, takeOver: true })
      overtakelse = {
        status: overtattStatus,
        fra,
        til: person?.name ?? '',
        mister: [...(plan.replaces ? [plan.replaces] : []), ...plan.displaces].flatMap((e) => statuses.get(e.statusId) ?? []),
        udekket: r.uncovered,
        avbryt: () => settOvertar(null),
        bekreft: () => {
          settOvertar(null)
          settMelding(lagre(`${overtattStatus.name} overtatt fra ${fra} av ${hvor}`, r))
        },
      }
    }
  }

  const kanGiFritak = kanRedigere && !!entry && can(role, 'manageExemption') && allowsAdministrativeExemption(state, entry, today)
  // Låsen finnes bare for oppgavene som fordeles automatisk, og for en registrering som alt er låst (A-PUB-04).
  const kanLase = kanRedigere && rett.planlegger && !!entry && (rett.vakttyper.has(entry.statusId) || !!entry.locked)

  return {
    person,
    entry,
    valgt,
    /** Svarene på «Kan du ha vakt denne dagen?» når statusen har vaktvalg (Møte, #878) og personen kan ha en av vaktene, ellers `null`. */
    vaktvalg: entry && person ? dutyChoices(rules, entry.statusId, person) : null,
    grupper,
    kanRedigere,
    sperre,
    /** En annens celle for en kollega: bare lesing (P7c). */
    bareLese: rett.bareLese(personId),
    /** Feilen eller årsaken etter siste forsøk. */
    melding,
    /** Hvorfor registreringen er ugyldig nå (f.eks. etter endret kvalifikasjon). */
    problemer: entry ? entryProblems(state, entry, today) : [],
    overtakelse,
    /** Et bytte som tar bort andre statuser samme dag, til det er bekreftet eller avbrutt (#1028). */
    fortrengning,
    velg,
    fjern,
    /** Alle registreringene dagen har, den viktigste først (#1028). */
    alle,
    /** «+ Legg til status» er valgt: statusvalgene gir en ny registrering ved siden av de andre (#1028). */
    leggTil,
    /** Kan en status legges til ved siden av dem dagen har? Aldri uten kombinasjoner i oppsettet (#1028). */
    kanLeggeTil,
    /** Registreringen brukeren har valgt i boblen (#1028), eller `undefined` (hovedstatusen). */
    valgtId,
    /** Velg registreringen boblen gjelder, eller `LEGG_TIL` (#1028). */
    velgRegistrering: (id: string) => {
      settMelding(null)
      settOvertar(null)
      settFortrenger(null)
      settValgtId(id)
    },
    /** Administrativt vaktfritak: bare med myndighet, og bare der statusen tillater det (A-FRI-02). */
    kanGiFritak,
    /** Låsen: fordelingen endrer aldri en låst tildeling (A-PUB-04). */
    kanLase,
    laast: !!entry?.locked,
    settLaas: (paa: boolean) =>
      settMelding(
        kjor(
          () =>
            entry &&
            lagre(`${valgt?.name ?? 'Status'} ${paa ? 'låst' : 'låst opp'} for ${hvor}`, { state: setEntryLocked(state, rett.domeneRolle, entry.id, paa), uncovered: [] }),
        ),
      ),
    fritak: !!entry?.exempt,
    settFritak: (paa: boolean) =>
      settMelding(
        kjor(
          () =>
            entry &&
            lagre(`Vaktfritak ${paa ? 'gitt' : 'fjernet'} for ${hvor}`, { state: setExemption(state, rett.domeneRolle, entry.id, paa, today), uncovered: [] }),
        ),
      ),
    hvor,
  }
}

export type Statusredigering = ReturnType<typeof useStatusredigering>

// --- Merknad og klokkeslett ------------------------------------------------------------------

const tilFelt = (m: number | undefined) => (m === undefined ? '' : formatTime(m))

/**
 * Merknad og klokkeslett for statusen i cellen (A-MRK-01–07). Feltene følger
 * den lagrede registreringen til brukeren endrer dem, og lagres når feltet
 * forlates, med Enter og når feltene lukkes, men bare det brukeren faktisk har
 * endret: en Angre mens boblen er åpen blir derfor ikke omgjort når den lukkes.
 * Merknaden kontrolleres med `checkNote`, og et ugyldig tidsrom lagres ikke.
 */
export function useDetaljer(personId: string, dag: IsoDate, hvor: string, oppforing?: string) {
  const { state, today } = useKalenderbilde()
  const { rett, lagre, kjor } = useLagring()
  const serie = useSerieredigering()
  /** Registreringen feltene gjelder (#1028): nettopp den, ellers hovedstatusen. */
  const finn = (s: PlannerState) => (oppforing ? s.entries.find((e) => e.id === oppforing) : entryAt(s, personId, dag))
  const entry = finn(state)
  const [merknad, settMerknadRaa] = useState(entry?.note ?? '')
  const [heleDagen, settHeleDagenRaa] = useState(!entry?.time)
  const [tid, settTidRaa] = useState({ fra: tilFelt(entry?.time?.start), til: tilFelt(entry?.time?.end) })
  const [feil, settFeil] = useState<string | null>(null)
  const skitten = useRef({ merknad: false, tid: false })
  /** Kalenderen og registreringen da utkastet ble påbegynt: utkastet lagres bare mot den (A-NY-12). */
  const grunnlag = useRef<{ state: PlannerState; entry: CalendarEntry } | null>(null)

  useEffect(() => {
    if (!skitten.current.merknad) settMerknadRaa(entry?.note ?? '')
  }, [entry?.note])
  useEffect(() => {
    if (skitten.current.tid) return
    settHeleDagenRaa(!entry?.time)
    settTidRaa({ fra: tilFelt(entry?.time?.start), til: tilFelt(entry?.time?.end) })
  }, [entry?.time?.start, entry?.time?.end]) // eslint-disable-line react-hooks/exhaustive-deps

  const sjekk = checkNote(merknad)
  const start = parseTime(tid.fra)
  const slutt = parseTime(tid.til)
  const tidsrom: TimeRange | null = start !== null && slutt !== null ? { start, end: slutt } : null
  const tidFeil = !heleDagen && tid.fra && tid.til && !(tidsrom && isValidRange(tidsrom)) ? 'Til må være senere enn Fra.' : null

  /** Det brukeren har endret og som kan lagres, med navnet på endringen. */
  const endret = (naa: CalendarEntry, hel: boolean): { d: { note?: string; time?: TimeRange | null }; deler: string[] } => {
    const d: { note?: string; time?: TimeRange | null } = {}
    const deler: string[] = []
    if (skitten.current.merknad && sjekk.ok) {
      skitten.current.merknad = false
      if (sjekk.value !== (naa.note ?? '')) {
        d.note = sjekk.value
        deler.push(sjekk.value ? 'Merknad' : 'Merknad fjernet')
      }
    }
    if (skitten.current.tid && (hel || (tidsrom && isValidRange(tidsrom)))) {
      skitten.current.tid = false
      if (hel && naa.time) {
        d.time = null
        deler.push('Hele dagen')
      } else if (!hel && tidsrom && (naa.time?.start !== tidsrom.start || naa.time?.end !== tidsrom.end)) {
        d.time = tidsrom
        deler.push(`Kl. ${formatTime(tidsrom.start)}–${formatTime(tidsrom.end)}`)
      }
    }
    return { d, deler }
  }

  const live = useRef({ state, heleDagen })
  live.current = { state, heleDagen }
  /** Husker hva utkastet bygger på, første gang et felt endres. */
  const pabegynt = () => {
    const e = finn(live.current.state)
    if (!grunnlag.current && e) grunnlag.current = { state: live.current.state, entry: e }
  }
  const lagreEndret = (hel = live.current.heleDagen) => {
    const naa = finn(live.current.state)
    if (!naa) return
    // Uten grunnlag (et felt som står igjen etter en lagring): det som vises nå, der bare egne endringer er nyere.
    const g = grunnlag.current ?? { state: live.current.state, entry: naa }
    // Er cellen endret mens utkastet ble skrevet (ny status, eller en annens merknad eller tid), lagres
    // ingenting: utkastet viker for det som står der nå, og brukeren får vite det.
    const for_ = g.entry
    const endretImens =
      naa.id !== for_.id ||
      naa.statusId !== for_.statusId ||
      (skitten.current.merknad && (naa.note ?? '') !== (for_.note ?? '')) ||
      (skitten.current.tid && (naa.time?.start !== for_.time?.start || naa.time?.end !== for_.time?.end))
    /** Feltene viser det som står i cellen nå. */
    const visLagret = () => {
      const e = finn(live.current.state)
      settMerknadRaa(e?.note ?? '')
      settHeleDagenRaa(!e?.time)
      settTidRaa({ fra: tilFelt(e?.time?.start), til: tilFelt(e?.time?.end) })
    }
    if (endretImens) {
      skitten.current = { merknad: false, tid: false }
      grunnlag.current = null
      visLagret()
      settFeil('Cellen ble endret mens du skrev, så endringen er ikke lagret.')
      return
    }
    const { d, deler } = endret(naa, hel)
    grunnlag.current = null
    if (!deler.length) return
    // En gjentakende status: omfanget velges én gang for hele endringen, og ingenting lagres før det (#752).
    // Feltene viser det brukeren skrev til valget er gjort, og det som står, når det avbrytes.
    if (serie.gjelder(for_)) {
      settFeil(null)
      serie.spor(
        { entry: for_, handling: 'endre', endring: { ...(d.note !== undefined ? { merknad: d.note || null } : {}), ...(d.time !== undefined ? { tid: d.time } : {}) } },
        { onAvbryt: visLagret },
      )
      return
    }
    // Regnet ut fra det utkastet bygger på, og sendt med revisjonen da.
    const tekst = kjor(() => {
      const r = updateDetails(g.state, rett.domeneRolle, for_.id, d, today)
      if (!r.applied) return brudd(r.plan.violations)
      return lagre(`${deler.join(' og ')} for ${hvor}`, r, g.state)
    })
    settFeil(tekst)
  }
  // Det som er endret, lagres også når feltene lukkes (boblen lukkes eller Merknad trykkes igjen).
  const siste = useRef(lagreEndret)
  siste.current = lagreEndret
  useEffect(() => () => siste.current(), [])

  return {
    merknad,
    settMerknad: (v: string) => {
      pabegynt()
      skitten.current.merknad = true
      settMerknadRaa(v)
    },
    merknadFeil: sjekk.ok ? null : (sjekk.error ?? null),
    maksLengde: NOTE_MAX_LENGTH,
    heleDagen,
    settHeleDagen: (v: boolean) => {
      pabegynt()
      skitten.current.tid = true
      settHeleDagenRaa(v)
      live.current.heleDagen = v
      if (v) lagreEndret(true)
    },
    tid,
    settTid: (del: Partial<{ fra: string; til: string }>) => {
      pabegynt()
      skitten.current.tid = true
      settTidRaa((t) => ({ ...t, ...del }))
    },
    tidFeil,
    /** Lagrer det som er endret (feltet forlates, Enter). */
    lagre: () => lagreEndret(),
    feil,
  }
}

// --- Flervalg ----------------------------------------------------------------------------------

/** Det et flervalg vil gjøre, før det lagres (A-FLT-01). */
export interface Forhandsvisning {
  op: BulkOperation
  label: string
  resultat: BulkResult
  /** Statusene som forsvinner (erstattes eller fjernes). */
  forsvinner: BulkCellResult[]
  /** Cellene som ikke endres, med årsak: sperret for den innloggede, eller avvist av reglene. */
  hoppesOver: { cell: Cell; reason: string }[]
  udekket: readonly CoverageEffect[]
  antall: number
  /** Hvorfor endringen som helhet ikke kan lagres, eller `null`. */
  hindring: string | null
  /**
   * Kan endringen lagres uten forhåndsvisning (P7c)? Bare når den setter en
   * status på minst én celle, ingen valgt celle hoppes over, ingen status
   * erstattes eller fjernes, ingen vakt blir udekket og ingenting hindrer den.
   * Ellers står forhåndsvisningen, så brukeren tar stilling til det.
   */
  direkte: boolean
}

const celler = (n: number) => `${n} ${n === 1 ? 'celle' : 'celler'}`

export function useFlervalg(valgte: readonly Cell[]) {
  const { state, today } = useKalenderbilde()
  const { rett, lagre, kjor } = useLagring()
  const statuses = statusIndex(state.rules)
  // Kolleger ser bare statusene de selv kan sette (A-NY-18).
  const grupper = useMemo(
    () =>
      statusgrupper(
        state.rules,
        state.rules.statuses.filter((s) => s.active && (rett.planlegger || !rett.vakttyper.has(s.id))),
      ),
    [state.rules, rett.planlegger, rett.vakttyper],
  )

  const forhandsvis = (op: BulkOperation): Forhandsvisning | string => {
    const sperret: { cell: Cell; reason: string }[] = []
    const tillatt: Cell[] = []
    for (const c of valgte) {
      // Flervalget gjelder hele cellen: en dag med en egen vakt hoppes over med årsaken (#1028).
      const g = rett.sperreCelle(c.personId, c.date)
      if (g) sperret.push({ cell: c, reason: g })
      else tillatt.push(c)
    }
    let resultat: BulkResult
    try {
      resultat = applyToCells(state, rett.domeneRolle, tillatt, op, { today })
    } catch (e) {
      return feiltekst(e)
    }
    // Celler der ingenting skulle endres (ingen status å fjerne, har allerede statusen), står ikke som hoppet over.
    const uendret = (c: Cell) => (op.type === 'clear' ? !entriesAt(state, c.personId, c.date).length : hasStatusAt(state, c.personId, c.date, op.statusId))
    const avvist = resultat.results.filter((r) => r.outcome === 'skipped' && !uendret(r.cell)).map((r) => ({ cell: r.cell, reason: r.reason ?? '' }))
    const antall = resultat.appliedCount
    const label = op.type === 'set' ? `${statuses.get(op.statusId)?.name ?? 'Status'} satt på ${celler(antall)}` : `Status fjernet fra ${celler(antall)}`
    const forsvinner = resultat.results.filter((r) => r.outcome === 'replace' || r.outcome === 'clear')
    const hoppesOver = [...sperret, ...avvist]
    const hindring = antall ? rett.sperreFor(resultat.state) : null
    return {
      op,
      label,
      resultat,
      forsvinner,
      hoppesOver,
      udekket: resultat.uncovered,
      antall,
      hindring,
      direkte: op.type === 'set' && antall > 0 && !forsvinner.length && !hoppesOver.length && !resultat.uncovered.length && !hindring,
    }
  }

  /** Lagrer forhåndsvisningen som én endring, med én Angre. */
  const lagreFlervalg = (f: Forhandsvisning): string | null => kjor(() => (f.antall ? lagre(f.label, { state: f.resultat.state, uncovered: f.udekket }) : null))

  return { grupper, forhandsvis, lagre: lagreFlervalg, rett }
}
