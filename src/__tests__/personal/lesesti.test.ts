/**
 * Lesestien i appen (#1112): det kalenderen regner ut mens den tegner, regnes
 * én gang og ikke én gang per celle. Prøvene teller arbeidet (kall), så de er
 * uavhengige av hvor rask maskinen er.
 *
 * - «I dag» i fagmiljøets tidssone (`todayIn`) regnes én gang i minuttet, og
 *   ikke i det hele tatt i celleoppslaget når den som kaller, gir den (A5-03).
 * - Forløpet en dag hører til, regnes én gang for alle dagene i det (A5-04).
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import './hjelp'
import { TEST_TODAY } from './hjelp'
import { makeState, person, workdays } from './fixtures'
import { STATUS_IDS as S, withMultipleStatuses } from '@delt/personal/catalog'
import { addDays, eachDay, todayIn } from '@delt/personal/dates'
import * as forlopdomene from '@delt/personal/forlop'
import { entriesAt, entryAt, rulesForDate } from '@delt/personal/rules'
import type { CalendarEntry, IsoDate, PlannerState } from '@delt/personal/types'
import { forlopsoppslag } from '../../personal/kalender/forlop'

vi.mock('@delt/personal/forlop', async (original) => {
  const ekte = await original<typeof import('@delt/personal/forlop')>()
  return { ...ekte, forlopRundt: vi.fn(ekte.forlopRundt) }
})

const forlopRundt = vi.mocked(forlopdomene.forlopRundt)
/** Selve utregningen av datoen i en tidssone: det `todayIn` koster. */
const utregninger = () => vi.spyOn(Intl.DateTimeFormat.prototype, 'formatToParts')

afterEach(() => {
  vi.restoreAllMocks()
  forlopRundt.mockClear()
})

/** Flere statuser samme dag, periodene over fridagene, og ett tidligere regelsett (som en kalender som har vært i bruk). */
function grunn(): PlannerState {
  const s = makeState()
  const rules = { ...withMultipleStatuses(s.rules), periodsBridgeDaysOff: true }
  return {
    ...s,
    people: Array.from({ length: 6 }, (_, i) => person(`p${i}`, i % 2 ? 'lis' : 'overlege')),
    rules: { ...rules, version: 2, effectiveFrom: addDays(TEST_TODAY, -30) },
    ruleVersions: [{ ...rules, version: 1, effectiveFrom: '2000-01-01' }],
    ruleVersionSeq: 2,
  }
}

const FRA = addDays(TEST_TODAY, -100)
const TIL = addDays(TEST_TODAY, 299)
const dager = eachDay(FRA, TIL)
const hverdager = workdays(FRA, TIL)

describe('«i dag» (A5-03)', () => {
  it('regnes én gang i minuttet per tidssone', () => {
    vi.setSystemTime(new Date('2027-03-01T10:00:05Z'))
    const regnet = utregninger()
    for (let i = 0; i < 1000; i++) expect(todayIn('Europe/Oslo')).toBe('2027-03-01')
    expect(regnet).toHaveBeenCalledTimes(1)
    expect(todayIn('Pacific/Kiritimati')).toBe('2027-03-02')
    expect(todayIn('Europe/Oslo')).toBe('2027-03-01')
    expect(regnet).toHaveBeenCalledTimes(2)
    vi.setSystemTime(new Date('2027-03-01T10:01:00Z'))
    expect(todayIn('Europe/Oslo')).toBe('2027-03-01')
    expect(regnet).toHaveBeenCalledTimes(3)
  })

  it('skifter på midnatt i tidssonen, også rett etter et svar fra minuttet før', () => {
    vi.setSystemTime(new Date('2027-03-01T22:59:59.999Z'))
    expect(todayIn('Europe/Oslo')).toBe('2027-03-01')
    vi.setSystemTime(new Date('2027-03-01T23:00:00Z'))
    expect(todayIn('Europe/Oslo')).toBe('2027-03-02')
    // Et oppgitt tidspunkt går foran klokka, begge veier.
    expect(todayIn('Europe/Oslo', new Date('2027-03-01T22:59:59Z'))).toBe('2027-03-01')
    expect(todayIn('Europe/Oslo')).toBe('2027-03-02')
    // Før 2000 hadde noen tidssoner sekunder til UTC: der huskes ingenting.
    const regnet = utregninger()
    expect(todayIn('Europe/Oslo', new Date('1971-06-01T12:00:00Z'))).toBe('1971-06-01')
    expect(todayIn('Europe/Oslo', new Date('1971-06-01T12:00:00Z'))).toBe('1971-06-01')
    expect(regnet).toHaveBeenCalledTimes(2)
  })

  it('regnes ikke i celleoppslaget når den er gitt, og bare når et tidligere regelsett kan gjelde', () => {
    const g = grunn()
    const dato = hverdager[0]!
    const state: PlannerState = {
      ...g,
      entries: [
        { id: 'a', personId: 'p0', date: dato, statusId: S.research, ruleVersion: 1 },
        { id: 'b', personId: 'p0', date: dato, statusId: S.meeting, ruleVersion: 1, time: { start: 600, end: 660 } },
      ],
    }
    // Et minutt ingen har spurt om før, så et oppslag av «i dag» ville vist seg som en utregning.
    vi.setSystemTime(new Date('2027-04-01T10:00:00Z'))
    const regnet = utregninger()
    const medIDag = entriesAt(state, 'p0', dato, TEST_TODAY)
    expect(entryAt(state, 'p0', dato, TEST_TODAY)).toBe(medIDag[0])
    expect(rulesForDate(state, dato, TEST_TODAY)).toBe(state.ruleVersions[0])
    expect(rulesForDate({ ...state, ruleVersions: [] }, dato)).toBe(state.rules)
    expect(regnet).not.toHaveBeenCalled()
    // Uten «i dag» regnes den (én gang), og svaret er det samme.
    vi.setSystemTime(new Date(`${TEST_TODAY}T12:00:00Z`))
    expect(entriesAt(state, 'p0', dato)).toEqual(medIDag)
    expect(medIDag.map((e) => e.id).sort()).toEqual(['a', 'b'])
  })

  it('hovedstatusen på en tidligere dag følger regelsettet som gjaldt da, uansett klokke (A1-06)', () => {
    const g = grunn()
    const dato = hverdager[0]!
    const state: PlannerState = {
      ...g,
      rules: { ...g.rules, displayPriority: [S.meeting, S.research] },
      ruleVersions: [{ ...g.ruleVersions[0]!, displayPriority: [S.research, S.meeting] }],
      entries: [
        { id: 'a', personId: 'p0', date: dato, statusId: S.research, ruleVersion: 1 },
        { id: 'b', personId: 'p0', date: dato, statusId: S.meeting, ruleVersion: 1, time: { start: 600, end: 660 } },
      ],
    }
    const hoved = () => [entryAt(state, 'p0', dato, TEST_TODAY)?.id, entriesAt(state, 'p0', dato, TEST_TODAY).map((e) => e.id)]
    // Klokka står før dagen (som rundt midnatt eller i en prøve med fast «i dag»): uten «i dag» gjelder det nye regelsettet.
    vi.setSystemTime(new Date(`${addDays(dato, -1)}T12:00:00Z`))
    expect(entryAt(state, 'p0', dato)?.id).toBe('b')
    expect(hoved()).toEqual(['a', ['a', 'b']])
    vi.setSystemTime(new Date(`${TEST_TODAY}T12:00:00Z`))
    expect(hoved()).toEqual(['a', ['a', 'b']])
    expect(entryAt(state, 'p0', dato)?.id).toBe('a')
  })
})

describe('forløpsoppslaget (A5-04)', () => {
  /** Borte hver arbeidsdag i `antall` arbeidsdager som enkeltregistreringer, uten serie. */
  const langtFravaer = (antall: number): PlannerState => ({
    ...grunn(),
    entries: hverdager.slice(0, antall).map((date, i) => ({ id: `b${i}`, personId: 'p0', date, statusId: S.away, ruleVersion: 2 })),
  })

  it('regner et fravær på 260 arbeidsdager én gang per forløp, ikke én gang per dag', () => {
    const state = langtFravaer(260)
    const oppslag = forlopsoppslag(state, TEST_TODAY, FRA, TIL)
    const svar = dager.map((d) => oppslag('p0', d))
    const medStatus = svar.filter((f) => f)
    expect(medStatus).toHaveLength(260)
    // To forløp: helgen etter Kristi himmelfartsdag 2027 har bare én arbeidsdag med statusen før seg (#951).
    expect([...new Set(medStatus)].map((f) => [f!.status, f!.fra, f!.til])).toEqual([
      [S.away, hverdager[0], '2027-05-07'],
      [S.away, '2027-05-10', hverdager[259]],
    ])
    expect(forlopRundt).toHaveBeenCalledTimes(2)
    // Helgene imellom er tomme: ingen status, intet forløp.
    expect(svar.filter((f) => !f)).toHaveLength(dager.length - 260)
  })

  it('gir det samme som å regne forløpet på nytt fra hver dag, for hver status og serie på dagen', () => {
    const g = grunn()
    const entries: CalendarEntry[] = []
    let n = 0
    const ny = (e: Omit<CalendarEntry, 'id' | 'ruleVersion'>) => entries.push({ id: `e${n++}`, ruleVersion: 2, ...e })
    hverdager.forEach((date, k) => {
      g.people.forEach((p, i) => {
        // Perioder på noen uker, enkeltdager, en periode i en serie, og møter (som kan stå flere ganger) ved siden av.
        const uke = Math.floor(k / 5)
        if ((uke + i) % 3 === 0) ny({ personId: p.id, date, statusId: [S.away, S.training, S.homeOffice][(uke + i) % 9 === 0 ? 0 : i % 3]!, ...(i === 2 ? { series: `serie-${Math.floor(uke / 6)}` } : {}) })
        else if ((k + i) % 7 === 0) ny({ personId: p.id, date, statusId: S.research, ...(k % 2 ? { note: 'Syntetisk merknad' } : {}) })
        if ((k * 3 + i) % 11 === 0) ny({ personId: p.id, date, statusId: S.meeting, time: { start: 600, end: 660 }, ...(i % 2 ? { series: `mote-${i}` } : {}) })
        if ((k * 3 + i) % 44 === 0) ny({ personId: p.id, date, statusId: S.meeting, time: { start: 780, end: 840 } })
      })
    })
    const state: PlannerState = { ...g, entries }
    const kjente: forlopdomene.Forlop[] = [{ medarbeider: 'p2', status: S.away, fra: addDays(FRA, -20), til: hverdager[4]!, unntak: [addDays(FRA, -3)] }]
    const delt = forlopsoppslag(state, TEST_TODAY, FRA, TIL, kjente)
    let sammenlignet = 0
    for (const p of g.people)
      for (const d of dager) {
        const celle = entriesAt(state, p.id, d, TEST_TODAY)
        const sporsmal: [statusId?: string, serie?: string | null][] = [[], ...celle.map((e): [string, string | null] => [e.statusId, e.series ?? null]), ...celle.map((e): [string] => [e.statusId])]
        for (const [statusId, serie] of sporsmal) {
          // Et nytt oppslag per spørsmål husker ingenting fra andre dager.
          expect([p.id, d, statusId, serie, delt(p.id, d, statusId, serie)]).toEqual([p.id, d, statusId, serie, forlopsoppslag(state, TEST_TODAY, FRA, TIL, kjente)(p.id, d, statusId, serie)])
          sammenlignet++
        }
      }
    expect(sammenlignet).toBeGreaterThan(3000)
    expect(entries.length).toBeGreaterThan(800)
  })

  it('deler ikke forløpet mellom dagene for en status som kan stå flere ganger samme dag', () => {
    const [mandag, tirsdag] = hverdager.filter((d: IsoDate) => d > TEST_TODAY) as [IsoDate, IsoDate]
    const state: PlannerState = {
      ...grunn(),
      entries: [mandag, tirsdag].map((date, i) => ({ id: `m${i}`, personId: 'p0', date, statusId: S.meeting, ruleVersion: 2, time: { start: 600, end: 660 } })),
    }
    const oppslag = forlopsoppslag(state, TEST_TODAY, FRA, TIL)
    expect(oppslag('p0', mandag)).toMatchObject({ fra: mandag, til: mandag })
    expect(oppslag('p0', tirsdag)).toMatchObject({ fra: tirsdag, til: tirsdag })
    expect(forlopRundt).toHaveBeenCalledTimes(2)
  })
})
