/**
 * Flyttingen som rene funksjoner over domenet (personal-design.md §4, B18,
 * A-FLY-01–07, A-UX-04), portert fra prototypens `design/shared/flytt.ts`.
 * Reglene er domenets (`analyzeDrop`/`commitDrop` i `@delt/personal/move`):
 * her står bare det kalenderen trenger rundt dem.
 *
 * - Kilden og målet leses fra elementene visningene merker (`data-flytt`,
 *   `data-flytt-aktivitet`, `data-mal-dato`, `data-mal-person`), så flyttingen
 *   ikke kjenner visningene.
 * - Et slipp tolkes til ett av fire utfall: ingenting (samme sted eller to
 *   like statuser), direkte flytting, valg (bytt, flytt og erstatt, bytt
 *   vaktdager, overta vakten) eller ikke mulig med årsak. Valgene har bare
 *   konkrete konsekvenser: hvem sin vakt noen andre må ta, og hvilke statuser
 *   som erstattes, så ingenting forsvinner lydløst.
 * - Det som ikke kan lagres som én egen endring (kolleger: andres statuser,
 *   vakter, tidligere dager), regnes ut med planleggerrollen og siles med
 *   `sperreFor` (`rett.ts`), likt for markeringen og lagringen.
 * - Valget vurderes på nytt mot kalenderen slik den er rett før lagring
 *   (`gjennomfor`, A-FLY-04): er det ikke lenger mulig, lagres ingenting.
 */
import { DomainError } from '@delt/personal/commands'
import type { Aktivitetsforekomst } from '@delt/personal/aktiviteter'
import { addDays, diffDays } from '@delt/personal/dates'
import {
  analyzeDrop,
  commitDrop,
  describeMove,
  type DateMoveAnalysis,
  type DropSource,
  type DropTarget,
  type MoveKind,
  type MoveOption,
} from '@delt/personal/move'
import { allocatedTypes } from '@delt/personal/allocation'
import { PermissionError } from '@delt/personal/permissions'
import { personById, statusIndex, type CoverageEffect } from '@delt/personal/rules'
import type { CalendarEntry, IsoDate, PlannerState, Role } from '@delt/personal/types'
import type { Kikonnavn } from '../deler'
import { liste as oppramsing } from '../meldingstekst'
import { dato, kortnavn } from '../visning'

export type { DropSource, DropTarget } from '@delt/personal/move'

/** Hvorfor en ferdig beregnet endring ikke kan lagres, eller `null` (`useRett().sperreFor`). */
export type Sperre = (etter: PlannerState) => string | null
const ingenSperre: Sperre = () => null

// --- Kilden og målet i elementene --------------------------------------------------------------

/** Det som tar imot et slipp: en persons celle, eller en dato i måneden. */
export const MAL = '[data-mal-dato]'
/** Det som også tar imot en aktivitet: en dag i aktivitetsraden (`data-mal-aktivitet="<dato>"`, #828). */
const MAL_AKTIVITET = `${MAL}, [data-mal-aktivitet]`
/** Det som kan dras: en status eller en aktivitet (#828). «Til stede» er ingen status og dras ikke (#1218). */
export const KILDE = '[data-flytt], [data-flytt-aktivitet], [data-bytt]'

/**
 * En felles aktivitet som dras (#828): forekomsten (`<rot>:<opprinnelig>`) og
 * dagen pillen står på, så en aktivitet over flere dager flyttes like langt
 * som den dras. Flyttes med aktivitetenes egne kommandoer, ikke domenets.
 */
export interface Aktivitetskilde {
  kind: 'aktivitet'
  forekomst: string
  dag: IsoDate
}
/**
 * En hel periode som flyttes med «Flytt» i statusboblen når «Periode» er
 * valgt (#923). Bare datoene flyttes, i medarbeiderens egen rad: dagen
 * perioden ble åpnet på (`grep`), legges på målet, og resten følger. Boblen
 * eier periodereglene (`vurder`) og lagringen (`flytt`, gjennom periodeflyten);
 * flyttingen velger bare målet.
 */
export interface Periodeflyttkilde {
  kind: 'periode'
  personId: string
  /** Dagen som havner på målet: periodens første dag (#926). Flyttingen begynner der. */
  grep: IsoDate
  /** Dagen boblen ble åpnet på: der flyttingen begynner når `grep` ikke vises. */
  apnet: IsoDate
  /** «Ferie 15.–23. des.», til linjen og kunngjøringen. */
  navn: string
  /** Datoene perioden får med målet, `null` når den står der den står, eller hvorfor den ikke kan flyttes dit. */
  vurder: (mal: IsoDate) => { fra: IsoDate; til: IsoDate } | { grunn: string } | null
  /** Flytter perioden slik at `grep` havner på målet. */
  flytt: (mal: IsoDate) => void
}
/**
 * En egen publisert vakt en medarbeider drar for å foreslå et bytte (#1242):
 * vaktbyttet (`foresporsler/Vaktbytte.tsx`) merker den med `data-bytt`, setter
 * kalenderen i byttemodus når draget begynner, og vurderer målene. Et slipp på
 * et gyldig mål åpner bekreftelsen; ingenting lagres av flyttingen.
 */
export interface Byttekilde {
  kind: 'bytte'
  entryId: string
}
export type Flyttkilde = DropSource | Aktivitetskilde | Periodeflyttkilde | Byttekilde

/** Slippet for en periode (#923): bare i medarbeiderens egen rad, og etter boblens regler. */
export function vurderPeriode(k: Periodeflyttkilde, m: DropTarget, navn: (personId: string) => string): Slipp {
  if (m.personId && m.personId !== k.personId)
    return {
      type: 'nei',
      grunn: `Perioden flyttes bare i datoene. Velg en dag hos ${navn(k.personId)}.`,
    }
  const v = k.vurder(m.date)
  if (!v) return { type: 'samme' }
  if ('grunn' in v) return { type: 'nei', grunn: v.grunn }
  return {
    type: 'ok',
    valg: {
      kind: 'move',
      tekst: `Flytt ${k.navn}`,
      under: [],
      mulig: true,
      ikon: 'flytt',
    },
  }
}

/** Målet for en medarbeider og dato i dokumentet (en dato i måneden, uten medarbeider), eller `null`. */
export function malFor(personId: string, date: IsoDate, rot: ParentNode = document): Mal | null {
  return alleMal(rot).find((m) => m.target.date === date && (!m.target.personId || m.target.personId === personId)) ?? null
}
/** Boblene og flyttelaget tar aldri imot et slipp og kan ikke dras fra. */
const UTENFOR = '.boble, .ark-slor, .flyttlag, .flyttlinje'

export interface Mal {
  el: HTMLElement
  target: DropTarget
}

/** Målet elementet ligger i, eller `null`; for en aktivitet også en dag i aktivitetsraden. */
export function malFra(el: Element | null | undefined, kilde?: Flyttkilde | null): Mal | null {
  const m = el?.closest?.<HTMLElement>(kilde?.kind === 'aktivitet' ? MAL_AKTIVITET : MAL)
  const date = m?.dataset.malDato ?? m?.dataset.malAktivitet
  if (!m || !date || m.closest(UTENFOR)) return null
  const personId = m.dataset.malPerson
  return { el: m, target: personId ? { personId, date } : { date } }
}

/** Kilden elementet ligger i, eller `null`. */
export function kildeFra(el: Element | null | undefined): { el: HTMLElement; kilde: Flyttkilde } | null {
  const k = el?.closest?.<HTMLElement>(KILDE)
  if (!k || k.closest(UTENFOR)) return null
  if (k.dataset.flyttAktivitet && k.dataset.flyttDag) return { el: k, kilde: { kind: 'aktivitet', forekomst: k.dataset.flyttAktivitet, dag: k.dataset.flyttDag } }
  if (k.dataset.flytt) return { el: k, kilde: { kind: 'entry', entryId: k.dataset.flytt } }
  return k.hasAttribute('data-bytt') && k.dataset.oppforing ? { el: k, kilde: { kind: 'bytte', entryId: k.dataset.oppforing } } : null
}

/** Alle målene i dokumentet i rekkefølge, ett per person og dato (til tastaturet). */
export function alleMal(rot: ParentNode = document): Mal[] {
  const sett = new Set<string>()
  const ut: Mal[] = []
  for (const el of rot.querySelectorAll<HTMLElement>(MAL)) {
    const m = malFra(el)
    if (!m || m.el !== el) continue
    const k = malnokkel(m.target)
    if (sett.has(k)) continue
    sett.add(k)
    ut.push(m)
  }
  return ut
}

const malnokkel = (t: DropTarget) => `${t.personId ?? ''}|${t.date}`

export type Piltast = 'ArrowLeft' | 'ArrowRight' | 'ArrowUp' | 'ArrowDown'
export const erPiltast = (k: string): k is Piltast => k === 'ArrowLeft' || k === 'ArrowRight' || k === 'ArrowUp' || k === 'ArrowDown'

/**
 * Neste mål med piltastene (A-FLY-08), etter person og dato, ikke etter
 * utseendet, så det er likt i alle visningene: venstre og høyre går til
 * forrige og neste viste dato hos samme person (eller i måneden); opp og ned
 * til forrige og neste person samme dato i visningens rekkefølge, og i
 * måneden en uke tilbake eller frem. Gir `fra` når det ikke er noe der.
 */
export function naboMal(alle: readonly DropTarget[], fra: number, tast: Piltast): number {
  const naa = alle[fra]
  if (!naa) return fra
  const indekser = alle.map((_, i) => i)
  if (tast === 'ArrowLeft' || tast === 'ArrowRight') {
    const fram = tast === 'ArrowRight'
    const samme = indekser.filter((i) => alle[i]!.personId === naa.personId && (fram ? alle[i]!.date > naa.date : alle[i]!.date < naa.date))
    return samme.reduce((best, i) => (best === fra || (fram ? alle[i]!.date < alle[best]!.date : alle[i]!.date > alle[best]!.date) ? i : best), fra)
  }
  const ned = tast === 'ArrowDown'
  if (naa.personId !== undefined) {
    const samme = indekser.filter((i) => alle[i]!.personId !== undefined && alle[i]!.date === naa.date)
    const her = samme.indexOf(fra)
    return samme[her + (ned ? 1 : -1)] ?? fra
  }
  // Måneden: samme ukedag uka før eller etter, ellers nærmeste viste dato den veien.
  const onsket = addDays(naa.date, ned ? 7 : -7)
  const datoer = indekser.filter((i) => alle[i]!.personId === undefined && (ned ? alle[i]!.date > naa.date : alle[i]!.date < naa.date))
  const avstand = (i: number) => Math.abs(Date.parse(alle[i]!.date) - Date.parse(onsket))
  return datoer.reduce((best, i) => (best === fra || avstand(i) < avstand(best) ? i : best), fra)
}

// --- Tolkningen av et slipp -----------------------------------------------------------------------

/** Ett valg i valgboblen: en kort handling, og under den bare konsekvensen eller hvorfor den ikke går. */
export interface Valg {
  kind: MoveKind
  /** Registreringen til motparten i «Bytt vaktdager» og «Overta vakten». */
  motpart?: string
  tekst: string
  under: string[]
  /** Et valg som ikke går, står med årsaken under, men kan ikke velges. */
  mulig: boolean
  ikon: Kikonnavn
  /** «Foreslå vaktbytte» (#1242): kollegaens vakt. Endrer ikke planen, men åpner forslaget til kollegaen. */
  forslag?: string
}

export type Slipp =
  /** Samme sted eller to like statuser: ingenting skjer, og ingenting markeres. */
  | { type: 'samme' }
  /** Flyttes direkte. */
  | { type: 'ok'; valg: Valg }
  /** Målet er opptatt eller vakten er tatt: velg i valgboblen. */
  | { type: 'valg'; etikett: string; valg: Valg[] }
  | { type: 'nei'; grunn: string }

/** Den nye startdatoen når aktiviteten dras fra `dag` (der pillen sto) til `mal`: like mange dager som den dras. */
export const aktivitetsstart = (f: Pick<Aktivitetsforekomst, 'dato'>, dag: IsoDate, mal: IsoDate): IsoDate => addDays(f.dato, diffDays(dag, mal))

/**
 * Et slipp av en aktivitet (#828): bare den som kan endre den, også fra og
 * til en dag før i dag (personal-aktiviteter.md §13). Det er én forekomst
 * som flyttes («Bare denne dagen» i en serie), uten valg.
 */
export function vurderAktivitet(f: Pick<Aktivitetsforekomst, 'dato' | 'kan_endre' | 'tittel'> | null, dag: IsoDate, mal: IsoDate): Slipp {
  if (!f?.kan_endre)
    return {
      type: 'nei',
      grunn: 'Bare den som eier aktiviteten, kan flytte den.',
    }
  if (mal === dag) return { type: 'samme' }
  return {
    type: 'ok',
    valg: {
      kind: 'move',
      tekst: `Flytt ${f.tittel}`,
      under: [],
      mulig: true,
      ikon: 'flytt',
    },
  }
}

/** Markeringen av målet under dra: `null` når slippet ikke endrer noe. */
export type Tilbakemelding = 'ok' | 'valg' | 'nei'
export const markering = (s: Slipp): Tilbakemelding | null => (s.type === 'samme' ? null : s.type)

type Navn = (personId: string) => string

/** Fornavn, med etternavnsinitial bare når to av de involverte har samme fornavn (personal-design.md §4). */
function korteNavn(state: PlannerState, ider: string[]): Navn {
  const folk = [...new Set(ider)].map((id) => ({
    id,
    name: personById(state, id)?.name ?? 'ukjent',
  }))
  const kort = kortnavn(folk)
  return (id) => kort.get(id) ?? personById(state, id)?.name ?? 'ukjent'
}

/**
 * Den eneste forklaringen et valg trenger når en vakt blir ledig: hvem sin
 * vakt noen andre må ta. Finner den som hadde vakten før endringen; ellers
 * vakten og datoen.
 */
export function ledigeVakter(for_: PlannerState, etter: PlannerState, udekket: readonly CoverageEffect[], navn: Navn): string[] {
  const igjen = new Set(etter.entries.map((e) => `${e.id}|${e.personId}|${e.date}`))
  return [
    ...new Set(
      udekket.map((u) => {
        const hadde = for_.entries.find((e) => e.date === u.date && e.statusId === u.statusId && !igjen.has(`${e.id}|${e.personId}|${e.date}`))
        return hadde ? `Noen andre må overta vakten til ${navn(hadde.personId)}.` : `${u.statusName} ${dato.dagMnd(u.date)} blir udekket.`
      }),
    ),
  ]
}

/** Statuser som erstattes, så ingenting forsvinner lydløst. */
function erstattes(state: PlannerState, liste: readonly CalendarEntry[], navn: Navn): string[] {
  if (!liste.length) return []
  const s = statusIndex(state.rules)
  return [`Erstattes: ${liste.map((e) => `${s.get(e.statusId)?.name ?? 'status'} (${navn(e.personId)}, ${dato.dagMnd(e.date)})`).join(', ')}.`]
}

/** Er statusen en vakt (ikke en lettere oppgave som Referent, docs/personal.md §6.4)? */
const erVakt = (state: PlannerState, statusId: string) => allocatedTypes(state, 'duty').some((r) => r.statusId === statusId)

/** «Tobias overtar vakten til Jonas» for en vakt; ellers «Tobias overtar Referent fra Jonas». */
export function overtarTekst(state: PlannerState, statusId: string, til: string, fra: string): string {
  if (erVakt(state, statusId)) return `${til} overtar vakten til ${fra}`
  return `${til} overtar ${statusIndex(state.rules).get(statusId)?.name ?? 'oppgaven'} fra ${fra}`
}

/** «Bytt vaktdager» for en vakt; ellers «Bytt dager». */
export const byttDagerTekst = (state: PlannerState, statusId: string) => (erVakt(state, statusId) ? 'Bytt vaktdager' : 'Bytt dager')

const IKON: Record<MoveKind, Kikonnavn> = {
  move: 'rotate',
  swap: 'rotate',
  replace: 'trash',
  swapDates: 'rotate',
  takeOver: 'flytt',
}

/** Årsaken domenet gir for et alternativ som mangler, uten forleddet (f.eks. «Kan ikke byttes: »). */
function arsak(reasons: readonly string[], forledd: string): string | undefined {
  const r = reasons.find((x) => x.startsWith(forledd))
  return r === undefined ? undefined : r.slice(forledd.length).replace(/^:\s*/, '')
}

/**
 * Tolker et slipp likt i dag, uke, måned og tidslinjen, både for markeringen under
 * dra og for selve slippet. Endrer ingenting. `rolle` er rollen
 * domenekommandoene kjøres med (`useRett().domeneRolle`); alternativer
 * `sperre` ikke tillater, står som ikke mulige med årsaken.
 */
export function vurderSlipp(state: PlannerState, rolle: Role, kilde: DropSource, mal: DropTarget, today: IsoDate, sperre: Sperre = ingenSperre): Slipp {
  let a: DateMoveAnalysis
  try {
    a = analyzeDrop(state, rolle, kilde, mal, today)
  } catch (e) {
    if (e instanceof DomainError || e instanceof PermissionError) return { type: 'nei', grunn: e.message }
    throw e
  }
  if (a.outcome === 'same') return { type: 'samme' }
  const sperrer = new Map<MoveOption, string>()
  for (const o of a.options) {
    const s = sperre(o.state)
    if (s) sperrer.set(o, s)
  }
  if (a.options.length === sperrer.size)
    return {
      type: 'nei',
      grunn: [...sperrer.values()][0] ?? a.reasons[0] ?? 'Kan ikke flyttes hit.',
    }

  const statuser = statusIndex(state.rules)
  const statusnavn = (e: CalendarEntry) => statuser.get(e.statusId)?.name ?? 'statusen'
  const navn = korteNavn(state, [a.entry.personId, a.to.personId, ...a.counterparts.map((e) => e.personId)])
  const valg = (o: MoveOption, tekst: string, under: string[]): Valg => {
    const s = sperrer.get(o)
    return {
      kind: o.kind,
      ...(o.counterpart ? { motpart: o.counterpart.id } : {}),
      tekst,
      under: s ? [s] : under,
      mulig: !s,
      ikon: IKON[o.kind],
    }
  }
  const ledige = (o: MoveOption) => ledigeVakter(state, o.state, o.uncovered, navn)

  if (a.outcome === 'ok')
    return {
      type: 'ok',
      valg: valg(a.options[0]!, describeMove(state, a, 'move'), []),
    }

  // Vakten er tatt på måldatoen: «Bytt vaktdager» og «A overtar vakten til B», for hver motpart.
  if (a.counterparts.length) {
    const fler = a.counterparts.length > 1
    const liste = a.counterparts.flatMap((m): Valg[] => {
      const bytt = a.options.find((o) => o.kind === 'swapDates' && o.counterpart?.id === m.id)
      const overta = a.options.find((o) => o.kind === 'takeOver' && o.counterpart?.id === m.id)
      if (!overta) return []
      const byttTekst = `${byttDagerTekst(state, a.entry.statusId)}${fler ? ` med ${navn(m.personId)}` : ''}`
      const grunn = arsak(a.reasons, `Kan ikke bytte vaktdager med ${personById(state, m.personId)?.name ?? 'den andre'}`)
      return [
        bytt
          ? valg(bytt, byttTekst, [...ledige(bytt), ...erstattes(state, bytt.removed, navn)])
          : ({
              kind: 'swapDates',
              motpart: m.id,
              tekst: byttTekst,
              under: grunn ? [grunn] : [],
              mulig: false,
              ikon: IKON.swapDates,
            } satisfies Valg),
        valg(overta, overtarTekst(state, a.entry.statusId, navn(a.entry.personId), navn(m.personId)), [
          ...ledige(overta),
          ...erstattes(
            state,
            overta.removed.filter((e) => e.id !== m.id),
            navn,
          ),
        ]),
      ]
    })
    return {
      type: 'valg',
      etikett: `${statusnavn(a.entry)} ${dato.dagMnd(a.to.date)} er alt tildelt`,
      valg: liste,
    }
  }

  // Mottakeren har en annen status: bytt statusene, eller flytt og erstatt den.
  const bytt = a.options.find((o) => o.kind === 'swap')
  const erstatt = a.options.find((o) => o.kind === 'replace')
  // Alle statusene som står i veien og forsvinner ved «Flytt og erstatt» (#1028), ellers den som står der.
  const blokkert = erstatt?.removed.length ? oppramsing(erstatt.removed.map(statusnavn)) : a.blocker ? statusnavn(a.blocker) : 'statusen'
  const grunn = arsak(a.reasons, 'Kan ikke byttes')
  const liste: Valg[] = [
    ...(bytt
      ? [valg(bytt, 'Bytt statusene', ledige(bytt))]
      : grunn
        ? [
            {
              kind: 'swap',
              tekst: 'Bytt statusene',
              under: [grunn],
              mulig: false,
              ikon: IKON.swap,
            } satisfies Valg,
          ]
        : []),
    ...(erstatt ? [valg(erstatt, `Flytt og erstatt ${blokkert}`, ledige(erstatt))] : []),
  ]
  return { type: 'valg', etikett: `Cellen har ${blokkert}`, valg: liste }
}

/** Det som lagres: én endring med én tekst i angre-historikken. */
export interface Lagring {
  label: string
  state: PlannerState
  uncovered: CoverageEffect[]
}

/** Dagene en flytting kan endre eller vurdere konsekvensene for: kildens og målets. */
export function berorteDager(state: PlannerState, kilde: DropSource, mal: DropTarget): IsoDate[] {
  const fra = state.entries.find((e) => e.id === kilde.entryId)?.date
  return [...new Set([fra, mal.date].filter((d): d is IsoDate => !!d))]
}

/**
 * Om valgene etter et slipp ikke lenger gjelder i `naa`, med `grunnlag` som
 * tilstanden de ble regnet ut fra (A-FLY-04, A-NY-12): en registrering på en
 * av dagene er endret, lagt til eller fjernet (status, merknad, tid, fritak),
 * eller valgene selv er andre, som når oppsettet eller kvalifikasjonene er
 * endret. Andre dager og celler gjør ingenting.
 */
export function valgForeldet(grunnlag: PlannerState, naa: PlannerState, dager: readonly IsoDate[], for_: Slipp, etter: Slipp): boolean {
  if (grunnlag === naa) return false
  const pa = (s: PlannerState) =>
    JSON.stringify(
      s.entries
        .filter((e) => dager.includes(e.date))
        .map((e) => [e.date, e.personId, e])
        .sort((a, b) => String(a[0]).localeCompare(String(b[0])) || String(a[1]).localeCompare(String(b[1]))),
    )
  if (pa(grunnlag) !== pa(naa)) return true
  const valg = (x: Slipp) => (x.type === 'valg' ? { etikett: x.etikett, valg: x.valg } : x)
  return JSON.stringify(valg(for_)) !== JSON.stringify(valg(etter))
}

/**
 * Gjennomfør et valgt slipp, vurdert på nytt mot `gjeldende` kalender rett
 * før lagring (A-FLY-04): er valget ikke lenger mulig, eller kan endringen
 * ikke lagres av den innloggede, kastes `DomainError` og ingenting endres.
 */
export function gjennomfor(
  gjeldende: PlannerState,
  rolle: Role,
  kilde: DropSource,
  mal: DropTarget,
  valg: Pick<Valg, 'kind' | 'motpart'>,
  today: IsoDate,
  sperre: Sperre = ingenSperre,
): Lagring {
  const o = commitDrop(gjeldende, rolle, kilde, mal, valg.kind, valg.motpart, today)
  const s = sperre(o.state)
  if (s) throw new DomainError(s)
  const a = analyzeDrop(gjeldende, rolle, kilde, mal, today)
  return {
    label: describeMove(gjeldende, a, valg.kind, o.counterpart),
    state: o.state,
    uncovered: o.uncovered,
  }
}
