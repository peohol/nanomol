/**
 * Møte og «Kan du ha vakt denne dagen?» (#878, docs/personal.md §6.3):
 * svarene i katalogen, fordelingen med fasiten, merknaden på vakten som
 * erstatter møtet, og valideringen av vaktvalget. Bare syntetiske
 * medarbeidere.
 */
import { describe, expect, it } from 'vitest'
import './hjelp'
import { added, d, makeState, person } from './fixtures'
import { defaultRuleSet, DUTY_QUESTION, dutyChoices, isListedStatus, statusFamily, STATUS_IDS as S, withVariants } from '@delt/personal/catalog'
import { setStatus, statusChangeDraft, validateRules } from '@delt/personal/commands'
import { NOTE_MAX_LENGTH } from '@delt/personal/privacy'
import { acceptProposal, proposeAllocation } from '@delt/personal/allocation/proposal'
import { displacedNote, entryAt, freeForNew } from '@delt/personal/rules'
import type { PlannerState, RuleSet } from '@delt/personal/types'

const TODAY = '2026-11-24'
const DAG = '2027-01-06'
const MOTE = { start: 12 * 60, end: 14 * 60 }

/** A og B likt stilt og kvalifisert for begge vaktene; A har Møte 12:00–14:00 med svaret. */
function fasit(svar: string, merknad?: string): PlannerState {
  const s: PlannerState = { ...makeState(), people: [person('a', 'lis'), person('b', 'lis')], entries: [] }
  return added(s, d('a', DAG, svar, { time: MOTE, ...(merknad ? { note: merknad } : {}) }))
}

const fordel = (s: PlannerState) => acceptProposal(s, 'planner', proposeAllocation(s, 'planner', { from: DAG, to: DAG, mode: 'new' }, TODAY), TODAY)

describe('statuskatalogen', () => {
  it('har Møte under Til stede med kaffekoppen, og svarene Ja, Bare vakt 2 og Nei', () => {
    const r = defaultRuleSet()
    const mote = r.statuses.find((s) => s.id === S.meeting)!
    expect(mote).toMatchObject({ name: 'Møte', group: 'tilstede', present: true, icon: 'kaffe', acceptsDuties: [] })
    expect(mote.dutyExemption).toBeUndefined()
    expect(DUTY_QUESTION).toBe('Kan du ha vakt denne dagen?')
    const svar = [
      { statusId: S.meetingDuty, label: 'Ja' },
      { statusId: S.meetingDuty2, label: 'Bare vakt 2' },
      { statusId: S.meeting, label: 'Nei' },
    ]
    for (const id of [S.meeting, S.meetingDuty2, S.meetingDuty]) {
      expect(dutyChoices(r, id)).toEqual(svar)
      expect(statusFamily(r, id)).toBe(S.meeting)
    }
    expect(r.statuses.filter((s) => !isListedStatus(s)).map((s) => s.id)).toEqual([S.meetingDuty2, S.meetingDuty])
    expect(dutyChoices(r, S.homeOffice)).toBeNull()
    expect(dutyChoices(r, S.duty1)).toBeNull()
    expect(validateRules(r)).toEqual([])
  })

  it('variantene ser ut som Møte og skiller seg bare i svaret', () => {
    const r = defaultRuleSet()
    const { description: _d, ...mote } = r.statuses.find((s) => s.id === S.meeting)!
    for (const id of [S.meetingDuty2, S.meetingDuty]) {
      const { id: _i, acceptsDuties: _a, variantOf, ...utseende } = r.statuses.find((s) => s.id === id)!
      const { id: _mi, acceptsDuties: _ma, ...moteutseende } = mote
      expect(variantOf).toBe(S.meeting)
      expect(utseende).toEqual(moteutseende)
    }
  })
})

describe('fordelingen (fasiten i personal.md §6.3)', () => {
  const vakt = (s: PlannerState, id: string) => s.entries.find((e) => e.date === DAG && e.statusId === id)?.personId

  it('Ja: A kan få begge vaktene; vakten erstatter møtet og har det i merknaden', () => {
    const etter = fordel(fasit(S.meetingDuty))
    expect([vakt(etter, S.duty1), vakt(etter, S.duty2)].sort()).toEqual(['a', 'b'])
    const a = entryAt(etter, 'a', DAG)!
    expect([S.duty1, S.duty2]).toContain(a.statusId)
    expect(a.note).toBe('Møte 12:00–14:00')
    expect(a.time).toBeUndefined()
    // Begge kan få vakt 1 med Ja.
    expect(freeForNew(fasit(S.meetingDuty), d('a', DAG, S.duty1), TODAY)).toEqual([])
  })

  it('Bare vakt 2: B får vakt 1 og A vakt 2, med møtet i merknaden', () => {
    const etter = fordel(fasit(S.meetingDuty2))
    expect(vakt(etter, S.duty1)).toBe('b')
    expect(vakt(etter, S.duty2)).toBe('a')
    expect(entryAt(etter, 'a', DAG)).toMatchObject({ statusId: S.duty2, note: 'Møte 12:00–14:00' })
  })

  it('Nei: B får vakt 1, vakt 2 er udekket, og møtet står', () => {
    const s = fasit(S.meeting)
    const p = proposeAllocation(s, 'planner', { from: DAG, to: DAG, mode: 'new' }, TODAY)
    expect(p.uncovered.map((u) => u.statusId)).toEqual([S.duty2])
    const etter = acceptProposal(s, 'planner', p, TODAY)
    expect(vakt(etter, S.duty1)).toBe('b')
    expect(entryAt(etter, 'a', DAG)).toMatchObject({ statusId: S.meeting, time: MOTE })
  })

  it('forslaget sier hvilket møte vakten erstatter', () => {
    const s = fasit(S.meetingDuty2)
    const p = proposeAllocation(s, 'planner', { from: DAG, to: DAG, mode: 'new' }, TODAY)
    const endring = p.changes.find((c) => c.after?.personId === 'a')!
    expect(endring.displaces).toMatchObject({ personId: 'a', statusId: S.meetingDuty2 })
  })
})

describe('merknaden på vakten', () => {
  it('en planlegger som setter vakten selv, får den samme merknaden, uansett svar', () => {
    for (const svar of [S.meeting, S.meetingDuty2, S.meetingDuty]) {
      const s = fasit(svar, 'Styre')
      const utkast = statusChangeDraft(s, { personId: 'a', date: DAG }, S.duty1)
      expect(utkast).toEqual({ personId: 'a', date: DAG, statusId: S.duty1, note: 'Møte 12:00–14:00 · Styre' })
      const r = setStatus(s, 'planner', utkast, { today: TODAY })
      expect(r.applied).toBe(true)
      expect(entryAt(r.state, 'a', DAG)).toMatchObject({ statusId: S.duty1, note: 'Møte 12:00–14:00 · Styre' })
    }
  })

  it('et ordinært statusbytte beholder merknaden og klokkeslettet som før', () => {
    const s = fasit(S.meetingDuty)
    expect(statusChangeDraft(s, { personId: 'a', date: DAG }, S.homeOffice)).toEqual({ personId: 'a', date: DAG, statusId: S.homeOffice, time: MOTE })
    // Et annet svar på vaktvalget er et statusbytte med det samme innholdet.
    expect(statusChangeDraft(s, { personId: 'a', date: DAG }, S.meeting)).toEqual({ personId: 'a', date: DAG, statusId: S.meeting, time: MOTE })
  })

  it('uten klokkeslett er merknaden bare navnet, og den kortes ned til lengdegrensen', () => {
    const s: PlannerState = { ...makeState(), people: [person('a', 'lis')], entries: [] }
    const uten = added(s, d('a', DAG, S.meetingDuty))
    expect(displacedNote(uten, entryAt(uten, 'a', DAG)!, TODAY)).toBe('Møte')
    const lang = added(s, d('a', DAG, S.meetingDuty, { time: MOTE, note: 'x'.repeat(NOTE_MAX_LENGTH) }))
    const m = displacedNote(lang, entryAt(lang, 'a', DAG)!, TODAY)
    expect(m).toHaveLength(NOTE_MAX_LENGTH)
    expect(m.startsWith('Møte 12:00–14:00 · x')).toBe(true)
    expect(m.endsWith('…')).toBe(true)
  })
})

describe('valideringen av vaktvalget', () => {
  const med = (endre: (r: RuleSet) => void) => {
    const r = defaultRuleSet()
    endre(r)
    return validateRules(r)
  }
  const mote = (r: RuleSet, id: string) => r.statuses.find((s) => s.id === id)!

  it('avviser vakter som ikke finnes, og en status som bemannes eller gir vaktfritak', () => {
    expect(med((r) => (mote(r, S.meetingDuty).acceptsDuties = ['finnes-ikke']))).toEqual(['«Møte» kan bare godta vakter som finnes.'])
    expect(med((r) => (mote(r, S.homeOffice).acceptsDuties = [S.duty1]))).toEqual([])
    // Da er Vakt 1 heller ingen vakt Møte kan godta.
    expect(med((r) => (mote(r, S.duty1).acceptsDuties = [S.duty2])).sort()).toEqual(['«Møte» kan bare godta vakter som finnes.', '«Vakt 1» bemannes og kan ikke godta vakter.'])
    expect(med((r) => (mote(r, S.vacation).acceptsDuties = [S.duty2]))).toEqual(['«Ferie» gir vaktfritak og kan ikke godta vakter.'])
  })

  it('krever at en variant ser ut som en status med vaktvalg, og at svarene er ulike', () => {
    expect(med((r) => (mote(r, S.meetingDuty).tone = 'red'))).toEqual(['«Møte» må se ut som statusen den er en variant av.'])
    expect(med((r) => (mote(r, S.meetingDuty).variantOf = S.homeOffice))).toEqual(['«Møte» er en variant av en status uten vaktvalg.'])
    expect(med((r) => delete mote(r, S.meetingDuty).acceptsDuties)).toEqual(['«Møte» er et svar på vaktvalget og må si hvilke vakter det godtar.'])
    expect(med((r) => (mote(r, S.meetingDuty).acceptsDuties = [S.duty2]))).toEqual(['«Møte» har to svar på vaktvalget som godtar de samme vaktene.'])
    // Navnet teller bare én gang, men en annen status med samme navn er fortsatt en feil.
    expect(med((r) => r.statuses.push(...withVariants({ ...mote(r, S.homeOffice), id: 'ny', name: 'Møte' })))).toEqual(['Navnet «Møte» er brukt flere ganger.'])
  })
})
