/**
 * Ytelsen i fordelingen med et helt år (P7a, #639; A-FOR-13, docs/personal.md
 * §8.7): et forslag for den lengste perioden (`MAX_PERIOD_DAYS`) med 30
 * syntetiske medarbeidere, et år med tidligere vakter og statuser spredt over
 * perioden, regnes ut godt innenfor tidsgrensen endepunktet har på Vercel
 * (`maxDuration` i vercel.json), og søket holder de harde kravene.
 *
 * Fristen er romslig for en delt maskin (en tredjedel av tidsgrensen, som også
 * skal dekke databasen og nettet) og fanger store tilbakefall.
 */
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import './hjelp'
import { TEST_TODAY } from './hjelp'
import { makeState, person } from './fixtures'
import { STATUS_IDS as S } from '@delt/personal/catalog'
import { addDays, eachDay, isWeekend } from '@delt/personal/dates'
import { MAX_PERIOD_DAYS } from '@delt/personal/allocation/model'
import { proposeAllocation } from '@delt/personal/allocation/proposal'
import { entryProblems } from '@delt/personal/rules'
import type { AllocationMode } from '@delt/personal/allocation/model'
import type { CalendarEntry, PlannerState } from '@delt/personal/types'

/** Tidsgrensen for endepunktet på Vercel, i sekunder. */
const TIDSGRENSE_S = (JSON.parse(readFileSync(resolve(__dirname, '../../../vercel.json'), 'utf8')) as { functions: Record<string, { maxDuration: number }> }).functions[
  'api/personal-fordeling.js'
]!.maxDuration
const FRIST_MS = (TIDSGRENSE_S * 1000) / 3
const ANDRE = [S.away, S.vacation, S.homeOffice, S.research, S.teaching]

/** 30 medarbeidere, et år med vakter bak i dag, og andre statuser spredt over det neste året. */
function aaret(): PlannerState {
  const people = Array.from({ length: 30 }, (_, i) => person(`p${i}`, i % 2 ? 'lis' : 'overlege'))
  const entries: CalendarEntry[] = []
  let n = 0
  const hverdager = (fra: string, til: string) => eachDay(fra, til).filter((x) => !isWeekend(x))
  hverdager(addDays(TEST_TODAY, -365), addDays(TEST_TODAY, -1)).forEach((date, k) => {
    for (const [j, statusId] of [S.duty1, S.duty2].entries())
      entries.push({ id: `h${n++}`, personId: `p${(k * 7 + j * 13) % 30}`, date, statusId, ruleVersion: 1 })
  })
  hverdager(TEST_TODAY, addDays(TEST_TODAY, MAX_PERIOD_DAYS)).forEach((date, k) => {
    for (let i = 0; i < 30; i++) if ((i * 5 + k) % 4 === 0) entries.push({ id: `f${n++}`, personId: `p${i}`, date, statusId: ANDRE[(i + k) % ANDRE.length]!, ruleVersion: 1 })
  })
  return { ...makeState(), people, entries }
}

describe('forslaget for et helt år med 30 medarbeidere (A-FOR-13)', () => {
  const s = aaret()
  const fra = TEST_TODAY
  const til = addDays(fra, MAX_PERIOD_DAYS - 1)

  it.each<AllocationMode>(['new', 'repair'])('modus %s: innenfor en tredjedel av tidsgrensen, og alle de harde kravene holder', (mode) => {
    const start = performance.now()
    const p = proposeAllocation(s, 'planner', { from: fra, to: til, mode }, TEST_TODAY)
    const ms = Math.round(performance.now() - start)
    console.log(`[ytelse] forslag ${mode} for ${MAX_PERIOD_DAYS} dager, 30 medarbeidere: ${ms} ms, ${p.changes.length} endringer, ${p.uncovered.length} udekket`)
    expect(ms, `forslaget tok ${ms} ms`).toBeLessThan(FRIST_MS)
    expect(p.changes.length).toBeGreaterThan(0)
    const nye = p.state.entries.filter((e) => e.date >= fra && e.date <= til && (e.statusId === S.duty1 || e.statusId === S.duty2))
    expect(nye.every((e) => entryProblems(p.state, e, TEST_TODAY).length === 0)).toBe(true)
    expect(new Set(p.state.entries.map((e) => `${e.personId}|${e.date}`)).size).toBe(p.state.entries.length)
  }, 120_000)
})
