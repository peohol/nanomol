/**
 * Simuleringens forløp: planperiode etter planperiode gjennom flere år, slik
 * fordelingen brukes i praksis.
 *
 * - Hver planperiode fordeles et visst antall uker før den begynner
 *   («Fordel på nytt»), med kalenderen slik den er kjent da, og publiseres.
 * - Statuser som blir kjent etter at planen er laget, legges inn uke for uke.
 *   Ferie, kurs, lange perioder og uforutsett fravær går foran en vakt:
 *   vakten tas bort, og hullet dekkes med «Fyll hull» i den publiserte
 *   planen. Møter og lignende legges ikke inn på en dag med vakt.
 * - Manuelle overstyringer (valgfritt): planleggeren gir en vakt til en annen
 *   etter at forslaget er godtatt.
 *
 * Fordeleren er utskiftbar (`Fordeler`), så dagens motor og alternativer kan
 * kjøres på nøyaktig samme verden og sammenlignes.
 */
import { STATUS_IDS as S } from '@delt/personal/catalog'
import { addDays, weekdayIndex } from '@delt/personal/dates'
import type { AllocationRequest } from '@delt/personal/allocation/model'
import type { CalendarEntry, IsoDate, PlannerState } from '@delt/personal/types'
import type { Tilfeldig } from './tilfeldig'
import { erAnsatt, erArbeidsdag, kvalifisertPaa, tilstand, vaktandelPaa, type Registrering, type Verden } from './verden'

/**
 * En fordeler: gitt kalenderen og en forespørsel, kalenderen etter at
 * forslaget er godtatt. Skal bare endre vakter og oppgaver i perioden.
 */
export type Fordeler = (state: PlannerState, request: AllocationRequest, iDag: IsoDate) => PlannerState

export interface Planvalg {
  /** Planperiodens lengde i uker. */
  periodeUker: number
  /** Hvor mange uker før perioden begynner planen lages. */
  ledetidUker: number
  /** Manuelle overstyringer etter hvert forslag. */
  overstyring?: Overstyring
  /** Statuser legges inn når de blir kjent, og hull dekkes med «Fyll hull». Av: alt er kjent når planen lages. */
  seneEndringer: boolean
  /** Medarbeidernes rekkefølge i listen fordeleren får (for å prøve om den påvirker resultatet). */
  rekkefolge?: readonly string[]
}

export interface Overstyring {
  /** Andelen av de nye vaktene planleggeren gir til en annen ledig, kvalifisert medarbeider. */
  andel: number
  /**
   * `tilfeldig`: en tilfeldig mottaker. `fra`: vaktene til denne medarbeideren gis bort
   * (systematisk). `til`: denne medarbeideren får vaktene.
   */
  fra?: string
  til?: string
}

/** Én kjøring av en fordeler, for mål på stabilitet og tidsbruk. */
export interface Kjoring {
  iDag: IsoDate
  fra: IsoDate
  til: IsoDate
  modus: 'new' | 'repair'
  /** Vakter og oppgaver i perioden som fikk ny medarbeider, ble lagt til eller tatt bort. */
  endringer: number
  /** Hull som skulle dekkes (bare `repair`): vakter som ble tatt bort fordi medarbeideren ble opptatt. */
  hull: number
  ms: number
}

export interface Forlop {
  verden: Verden
  /** Kalenderen ved slutten: alle statuser, vakter og oppgaver. */
  entries: CalendarEntry[]
  kjoringer: Kjoring[]
  /** ID-ene til vaktene planleggeren satte for hånd (overstyringene). */
  manuelle: Set<string>
  /**
   * Kontroll av stabilitet: rett etter hvert godtatte forslag kjøres «Fyll
   * hull» på samme periode. Den skal ikke endre noe. Antall endringer
   * summert, og antall kontroller.
   */
  ustabilt: { kontroller: number; endringer: number }
  /**
   * Statuser som aldri ble lagt inn («medarbeider|dato»): en løs status
   * (møte, hjemmekontor og lignende) som ble kjent etter at medarbeideren
   * hadde fått vakt den dagen, eller en status som ble kjent for sent.
   */
  utelatt: Set<string>
}

/** Vaktene og oppgavene som fordeles (status-ID-ene med bemanningsbehov). */
export const fordelte = (verden: Verden): string[] => verden.regler.staffing.filter((r) => r.perWeekday.some((n) => n > 0)).map((r) => r.statusId)

let teller = 0

/** Deterministiske ID-er på det fordeleren la til, så et forløp er likt fra gang til gang. */
function medFasteIder(for_: CalendarEntry[], etter: CalendarEntry[]): CalendarEntry[] {
  const kjente = new Set(for_.map((e) => e.id))
  return etter.map((e) => (kjente.has(e.id) ? e : { ...e, id: `s${(teller += 1)}` }))
}

/** Antall plasser (dato og type) der medarbeideren er en annen etter fordelingen, eller plassen er lagt til eller tatt bort. */
function endringer(for_: CalendarEntry[], etter: CalendarEntry[], typer: Set<string>, fra: IsoDate, til: IsoDate): number {
  const nokler = (liste: CalendarEntry[]) => new Set(liste.filter((e) => typer.has(e.statusId) && e.date >= fra && e.date <= til).map((e) => `${e.date}|${e.statusId}|${e.personId}`))
  const a = nokler(for_)
  const b = nokler(etter)
  let n = 0
  for (const k of b) if (!a.has(k)) n += 1
  for (const k of a) if (!b.has(k) && ![...b].some((x) => x.startsWith(k.slice(0, k.lastIndexOf('|') + 1)))) n += 1
  return n
}

export function simuler(verden: Verden, fordeler: Fordeler, valg: Planvalg, rng: Tilfeldig, opts: { kontrollerStabilitet?: boolean } = {}): Forlop {
  teller = 0
  const typer = new Set(fordelte(verden))
  let entries: CalendarEntry[] = []
  let publisertTil: IsoDate | undefined
  const kjoringer: Kjoring[] = []
  const manuelle = new Set<string>()
  const ustabilt = { kontroller: 0, endringer: 0 }
  const utelatt = new Set<string>()
  const versjon = verden.regler.version

  // Registreringene i den rekkefølgen de blir kjent.
  const ko = [...verden.registreringer].sort((a, b) => a.kjent.localeCompare(b.kjent) || a.dato.localeCompare(b.dato) || a.personId.localeCompare(b.personId))
  let neste = 0

  const kjor = (iDag: IsoDate, request: AllocationRequest, hull = 0): void => {
    const state = tilstand(verden, iDag, entries, publisertTil, valg.rekkefolge)
    const t0 = performance.now()
    const etter = medFasteIder(entries, fordeler(state, request, iDag).entries)
    const ms = performance.now() - t0
    kjoringer.push({ iDag, fra: request.from, til: request.to, modus: request.mode, endringer: endringer(entries, etter, typer, request.from, request.to), hull, ms })
    entries = etter
  }

  /** Legg inn statusene som er blitt kjent. Gir datoene der en vakt måtte tas bort. */
  const leggInnKjente = (iDag: IsoDate): IsoDate[] => {
    const hull: IsoDate[] = []
    const nye: Registrering[] = []
    while (neste < ko.length && ko[neste]!.kjent <= iDag) nye.push(ko[neste++]!)
    if (!nye.length) return hull
    const vaktAv = new Map<string, CalendarEntry>()
    for (const e of entries) if (typer.has(e.statusId)) vaktAv.set(`${e.personId}|${e.date}`, e)
    const fjern = new Set<string>()
    for (const r of nye) {
      const vakt = vaktAv.get(`${r.personId}|${r.dato}`)
      if (vakt) {
        // Tidligere dager endres aldri, og en løs status viker for vakten.
        if (!r.hard || r.dato < iDag) {
          utelatt.add(`${r.personId}|${r.dato}`)
          continue
        }
        fjern.add(vakt.id)
        hull.push(r.dato)
      }
      entries.push({ id: `r-${r.personId}-${r.dato}`, personId: r.personId, date: r.dato, statusId: r.statusId, ruleVersion: versjon, ...(r.fritak ? { exempt: true } : {}) })
    }
    if (fjern.size) entries = entries.filter((e) => !fjern.has(e.id))
    return hull
  }

  /** Uten sene endringer er alt kjent fra starten. */
  if (!valg.seneEndringer) {
    for (const r of ko) entries.push({ id: `r-${r.personId}-${r.dato}`, personId: r.personId, date: r.dato, statusId: r.statusId, ruleVersion: versjon, ...(r.fritak ? { exempt: true } : {}) })
    neste = ko.length
  }

  const overstyr = (fra: IsoDate, til: IsoDate, for_: Set<string>): void => {
    const o = valg.overstyring
    if (!o) return
    const opptatt = new Set(entries.filter((e) => e.date >= fra && e.date <= til).map((e) => `${e.personId}|${e.date}`))
    entries = entries.map((e) => {
      if (!typer.has(e.statusId) || e.date < fra || e.date > til || for_.has(e.id)) return e
      if (o.fra && e.personId !== o.fra) return e
      if (!rng.sjanse(o.andel)) return e
      const mulige = verden.medarbeidere.filter(
        (m) => m.id !== e.personId && (!o.til || m.id === o.til) && erAnsatt(m, e.date) && kvalifisertPaa(m, e.statusId, e.date) && !opptatt.has(`${m.id}|${e.date}`),
      )
      if (!mulige.length) return e
      const ny = rng.velg(mulige)
      opptatt.add(`${ny.id}|${e.date}`)
      opptatt.delete(`${e.personId}|${e.date}`)
      const id = `m${(teller += 1)}`
      manuelle.add(id)
      const { note: _n, ...rest } = e
      return { ...rest, id, personId: ny.id }
    })
  }

  const dekkHull = (iDag: IsoDate, hull: IsoDate[]): void => {
    const aktuelle = hull.filter((d) => d >= iDag).sort()
    if (!aktuelle.length) return
    kjor(iDag, { from: aktuelle[0]!, to: aktuelle[aktuelle.length - 1]!, mode: 'repair', allowPublished: true }, aktuelle.length)
  }

  // Hendelsene: én gang i uka legges nye statuser inn, og planperiodene fordeles når det er deres tur.
  // Uforutsett fravær (Borte som blir kjent første dag) legges inn samme dag.
  const akutt = new Set(ko.filter((r) => r.statusId === S.away && r.kjent >= r.dato).map((r) => r.kjent))
  const periodeDager = valg.periodeUker * 7
  const forste = addDays(verden.start, -valg.ledetidUker * 7)
  let periodeStart = verden.start
  for (let iDag = forste; iDag <= verden.slutt; iDag = addDays(iDag, 1)) {
    const planlegg = periodeStart <= verden.slutt && addDays(periodeStart, -valg.ledetidUker * 7) === iDag
    if (!planlegg && weekdayIndex(iDag) !== 0 && !akutt.has(iDag)) continue
    dekkHull(iDag, leggInnKjente(iDag))
    if (!planlegg) continue
    const til = addDays(periodeStart, periodeDager - 1) > verden.slutt ? verden.slutt : addDays(periodeStart, periodeDager - 1)
    const for_ = new Set(entries.map((e) => e.id))
    kjor(iDag, { from: periodeStart, to: til, mode: 'new' })
    if (opts.kontrollerStabilitet) {
      const state = tilstand(verden, iDag, entries, publisertTil, valg.rekkefolge)
      const igjen = fordeler(state, { from: periodeStart, to: til, mode: 'repair' }, iDag).entries
      ustabilt.kontroller += 1
      ustabilt.endringer += endringer(entries, igjen, typer, periodeStart, til)
    }
    overstyr(periodeStart, til, for_)
    publisertTil = til
    periodeStart = addDays(til, 1)
  }
  // Det som ble kjent etter den siste ukentlige innleggingen, rakk aldri inn i kalenderen.
  for (; neste < ko.length; neste += 1) utelatt.add(`${ko[neste]!.personId}|${ko[neste]!.dato}`)
  return { verden, entries, kjoringer, manuelle, ustabilt, utelatt }
}

/** Kan medarbeideren i det hele tatt tildeles vakten automatisk den dagen (ansatt, kvalifisert, arbeidsdag, vaktandel over 0 for vaktene)? */
export function kanFaa(verden: Verden, personId: string, statusId: string, dag: IsoDate, erOppgave: boolean): boolean {
  const m = verden.medarbeidere.find((x) => x.id === personId)
  return !!m && erArbeidsdag(dag) && erAnsatt(m, dag) && kvalifisertPaa(m, statusId, dag) && (erOppgave || vaktandelPaa(m, dag) > 0)
}
