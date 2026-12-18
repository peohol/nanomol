/**
 * Medarbeidernes egne statuser (`own.ts`, B15, B15b, B16): K-TIL-6 og
 * A-NY-17/18 prøvd negativt og positivt på domenets kontroll av hele
 * overgangen, den samme som kalenderen kjører før hver endring og som
 * databasen har en kopi av. Bare syntetiske medarbeidere.
 */
import { describe, expect, it } from 'vitest'
import { TEST_TODAY } from './hjelp'
import { makeState } from './fixtures'
import { STATUS_IDS as S, withCombinations } from '@delt/personal/catalog'
import { applyToCells, removeEntry, setExemption, setStatus, statusChangeDraft, updateDetails } from '@delt/personal/commands'
import { addDays } from '@delt/personal/dates'
import { analyzeMove, commitMove } from '@delt/personal/move'
import { allocatedStatusIds, OWN_BLOCK, ownCellBlocker, ownChangeBlocker, ownDayBlocker, ownDutyAnswerBlock, ownEntryBlocker } from '@delt/personal/own'
import { entryAt } from '@delt/personal/rules'
import type { PlannerState } from '@delt/personal/types'

const ME = 'f1'
const OTHER = 'f2'
const TODAY = TEST_TODAY
const IN_TWO = addDays(TODAY, 2)
const YESTERDAY = addDays(TODAY, -1)

/** En endring slik kalenderen regner den ut: med planleggerrollen, kontrollert som helhet etterpå. */
const set = (s: PlannerState, personId: string, date: string, statusId: string, takeOver = false) => {
  const r = setStatus(s, 'planner', statusChangeDraft(s, { personId, date }, statusId), { today: TODAY, takeOver })
  expect(r.plan.violations).toEqual([])
  return r.state
}
const blocker = (before: PlannerState, after: PlannerState, me: string | null = ME) => ownChangeBlocker(before, after, me, TODAY)

describe('egne statuser (K-TIL-6, A-NY-17/18)', () => {
  it('vaktene er statusene med bemanningsbehov, ikke alle som er én per dag', () => {
    expect([...allocatedStatusIds(makeState().rules)].sort()).toEqual([S.duty1, S.duty2])
  })

  it('kan sette, endre og fjerne egne statuser fra i dag, også Ferie og Opplæring med automatisk vaktfritak', () => {
    const s0 = makeState()
    for (const statusId of [S.vacation, S.training, S.away, S.research, S.wishOff, S.homeOffice]) {
      expect(blocker(s0, set(s0, ME, TODAY, statusId)), statusId).toBeNull()
      expect(blocker(s0, set(s0, ME, IN_TWO, statusId)), statusId).toBeNull()
    }
    const s1 = set(s0, ME, IN_TWO, S.homeOffice)
    const e = entryAt(s1, ME, IN_TWO)!
    expect(blocker(s1, set(s1, ME, IN_TWO, S.vacation))).toBeNull()
    expect(blocker(s1, updateDetails(s1, 'planner', e.id, { note: 'Kurs', time: { start: 480, end: 600 } }, TODAY).state)).toBeNull()
    expect(blocker(s1, removeEntry(s1, 'planner', e.id, TODAY).state)).toBeNull()
    expect(ownDayBlocker(s1, ME, ME, IN_TWO, TODAY)).toBeNull()
  })

  it('kan ikke endre en annen medarbeiders celle, og uten egen medarbeider ingenting', () => {
    const s0 = makeState()
    expect(ownDayBlocker(s0, ME, OTHER, IN_TWO, TODAY)).toBe(OWN_BLOCK.other)
    expect(blocker(s0, set(s0, OTHER, IN_TWO, S.vacation))).toBe(OWN_BLOCK.other)
    const s1 = set(s0, OTHER, IN_TWO, S.homeOffice)
    expect(blocker(s1, removeEntry(s1, 'planner', entryAt(s1, OTHER, IN_TWO)!.id, TODAY).state)).toBe(OWN_BLOCK.other)
    expect(ownDayBlocker(s0, null, ME, IN_TWO, TODAY)).toBe(OWN_BLOCK.other)
    expect(blocker(s0, set(s0, ME, IN_TWO, S.vacation), null)).toBe(OWN_BLOCK.other)
  })

  it('tidligere dager rettes av vaktplanansvarlig (B15b)', () => {
    const s0 = makeState()
    expect(ownDayBlocker(s0, ME, ME, YESTERDAY, TODAY)).toBe(OWN_BLOCK.past)
    expect(blocker(s0, set(s0, ME, YESTERDAY, S.vacation))).toBe(OWN_BLOCK.past)
    const s1 = set(s0, ME, YESTERDAY, S.homeOffice)
    expect(blocker(s1, removeEntry(s1, 'planner', entryAt(s1, ME, YESTERDAY)!.id, TODAY).state)).toBe(OWN_BLOCK.past)
  })

  it('en status på en dag med egen vakt avvises, og vakten står (B15, A-NY-18)', () => {
    const s0 = set(makeState(), ME, IN_TWO, S.duty1)
    expect(ownDayBlocker(s0, ME, ME, IN_TWO, TODAY)).toBe(OWN_BLOCK.duty)
    expect(blocker(s0, set(s0, ME, IN_TWO, S.away))).toBe(OWN_BLOCK.duty)
    expect(blocker(s0, set(s0, ME, IN_TWO, S.vacation))).toBe(OWN_BLOCK.duty)
    // Merknad og klokkeslett på vakten er også en endring av vakten.
    const vakt = entryAt(s0, ME, IN_TWO)!
    expect(blocker(s0, updateDetails(s0, 'planner', vakt.id, { note: 'Bytter' }, TODAY).state)).toBe(OWN_BLOCK.duty)
  })

  it('kan ikke tildele seg selv vakt, heller ikke ved å overta en annens (A-OVT)', () => {
    const s0 = makeState()
    expect(blocker(s0, set(s0, ME, IN_TWO, S.duty1))).toBe(OWN_BLOCK.allocated)
    expect(blocker(s0, set(s0, ME, IN_TWO, S.duty2))).toBe(OWN_BLOCK.allocated)
    const s1 = set(s0, OTHER, IN_TWO, S.duty2)
    expect(blocker(s1, set(s1, ME, IN_TWO, S.duty2, true))).not.toBeNull()
  })

  it('kan ta Referent (én per dag, men ikke fordelt), men ikke overta den fra en annen', () => {
    const s0 = makeState()
    expect(blocker(s0, set(s0, ME, IN_TWO, S.referent))).toBeNull()
    const s1 = set(s0, OTHER, IN_TWO, S.referent)
    expect(blocker(s1, set(s1, ME, IN_TWO, S.referent, true))).toBe(OWN_BLOCK.other)
  })

  it('kan ikke låse eller endre administrativt vaktfritak, heller ikke på egne registreringer', () => {
    const s0 = set(makeState(), ME, IN_TWO, S.away)
    const borte = entryAt(s0, ME, IN_TWO)!
    expect(blocker(s0, setExemption(s0, 'localAdmin', borte.id, true, TODAY))).toBe(OWN_BLOCK.planner)
    const medFritak = setExemption(s0, 'localAdmin', borte.id, true, TODAY)
    expect(blocker(medFritak, setExemption(medFritak, 'localAdmin', borte.id, false, TODAY))).toBe(OWN_BLOCK.planner)
    const laast: PlannerState = { ...s0, entries: s0.entries.map((e) => (e.id === borte.id ? { ...e, locked: true } : e)) }
    expect(blocker(s0, laast)).toBe(OWN_BLOCK.planner)
    // En ny registrering kan aldri få lås eller fritak fra en egen endring.
    const ny: PlannerState = {
      ...s0,
      entries: [...s0.entries, { id: 'ny', personId: ME, date: addDays(TODAY, 3), statusId: S.away, ruleVersion: 1, exempt: true }],
    }
    expect(blocker(s0, ny)).toBe(OWN_BLOCK.planner)
  })

  it('alt annet enn registreringene er for vaktplanansvarlige', () => {
    const s0 = makeState()
    expect(blocker(s0, { ...s0, publishedThrough: IN_TWO })).toBe(OWN_BLOCK.planner)
    expect(blocker(s0, { ...s0, rules: { ...s0.rules } })).toBe(OWN_BLOCK.planner)
    expect(blocker(s0, { ...s0, people: [...s0.people] })).toBe(OWN_BLOCK.planner)
    expect(blocker(s0, s0)).toBeNull()
  })

  describe('en egen publisert vakt kan ikke fjernes eller endres på andre måter', () => {
    const s0 = set(makeState(), ME, IN_TWO, S.duty1)
    const vakt = entryAt(s0, ME, IN_TWO)!

    it('slett', () => {
      expect(blocker(s0, removeEntry(s0, 'planner', vakt.id, TODAY).state)).toBe(OWN_BLOCK.duty)
    })

    it('flytting til en annen dag', () => {
      const target = { personId: ME, date: addDays(TODAY, 3) }
      const a = analyzeMove(s0, 'planner', vakt.id, target, TODAY)
      expect(a.outcome).toBe('ok')
      expect(blocker(s0, commitMove(s0, 'planner', vakt.id, target, 'move', TODAY).state)).toBe(OWN_BLOCK.duty)
    })

    it('flervalg (fjern og sett)', () => {
      const cells = [
        { personId: ME, date: IN_TWO },
        { personId: ME, date: addDays(TODAY, 3) },
      ]
      expect(blocker(s0, applyToCells(s0, 'planner', cells, { type: 'clear' }, { today: TODAY }).state)).toBe(OWN_BLOCK.duty)
      expect(blocker(s0, applyToCells(s0, 'planner', cells, { type: 'set', statusId: S.vacation }, { today: TODAY }).state)).toBe(OWN_BLOCK.duty)
    })

    it('angre og gjør om, som er overganger tilbake til en tidligere tilstand', () => {
      // Angre en tildeling (vakten fjernes igjen) og gjør om (vakten kommer tilbake).
      const uten: PlannerState = { ...s0, entries: [] }
      expect(blocker(s0, uten)).toBe(OWN_BLOCK.duty)
      expect(blocker(uten, s0)).toBe(OWN_BLOCK.allocated)
      // Angre et bytte fra vakt til egen status, som ville gitt vakten tilbake.
      const ferie = set(s0, ME, IN_TWO, S.vacation)
      expect(blocker(ferie, s0)).toBe(OWN_BLOCK.allocated)
    })
  })
})

describe('egne statuser med flere statuser samme dag (#1028, personal.egen_sperre)', () => {
  const kombinert = (): PlannerState => {
    const s = makeState()
    return { ...s, rules: withCombinations(s.rules) }
  }
  const leggTil = (s: PlannerState, personId: string, date: string, statusId: string) => {
    const r = setStatus(s, 'planner', { personId, date, statusId }, { today: TODAY })
    expect(r.plan.violations).toEqual([])
    return r.state
  }

  it('uten kombinasjoner er en dag med egen vakt sperret som før; med kombinasjoner kan noe legges til', () => {
    const vakt = (s: PlannerState) => leggTil(s, ME, IN_TWO, S.duty1)
    expect(ownDayBlocker(vakt(makeState()), ME, ME, IN_TWO, TODAY)).toBe(OWN_BLOCK.duty)
    const s = vakt(kombinert())
    expect(ownDayBlocker(s, ME, ME, IN_TWO, TODAY)).toBeNull()
    expect(ownEntryBlocker(s, ME, entryAt(s, ME, IN_TWO)!, TODAY)).toBe(OWN_BLOCK.duty)
  })

  it('et møte som godtar vakten, kan legges til, endres og fjernes ved siden av den; vakten kan ikke røres', () => {
    const s0 = leggTil(kombinert(), ME, IN_TWO, S.duty1)
    const vakt = entryAt(s0, ME, IN_TWO)!
    const s1 = leggTil(s0, ME, IN_TWO, S.meetingDuty)
    expect(blocker(s0, s1)).toBeNull()
    const mote = s1.entries.find((e) => e.statusId === S.meetingDuty)!
    expect(blocker(s1, updateDetails(s1, 'planner', mote.id, { note: 'Rom 2' }, TODAY).state)).toBeNull()
    expect(blocker(s1, removeEntry(s1, 'planner', mote.id, TODAY).state)).toBeNull()
    expect(blocker(s1, removeEntry(s1, 'planner', vakt.id, TODAY).state)).toBe(OWN_BLOCK.duty)
    expect(blocker(s1, updateDetails(s1, 'planner', vakt.id, { note: 'Bytte' }, TODAY).state)).toBe(OWN_BLOCK.duty)
  })

  it('et svar på vaktvalget som ikke godtar vakten samme dag, sperres med samme tekst som databasen', () => {
    // Domenet avviser alt et slikt svar (`dutyAnswer`), så overgangene lages direkte, som en eldre klient kunne sende.
    const raa = (s: PlannerState, statusId: string): PlannerState => ({ ...s, entries: [...s.entries, { id: `raa-${statusId}`, personId: ME, date: IN_TWO, statusId, ruleVersion: s.rules.version }] })
    const s0 = leggTil(kombinert(), ME, IN_TWO, S.duty1)
    expect(blocker(s0, raa(s0, S.meeting))).toBe(ownDutyAnswerBlock('Vakt 1'))
    expect(blocker(s0, raa(s0, S.meetingDuty2))).toBe(ownDutyAnswerBlock('Vakt 1'))
    const s1 = leggTil(s0, ME, IN_TWO, S.meetingDuty)
    const nei = { ...s1, entries: s1.entries.map((e) => (e.statusId === S.meetingDuty ? { ...e, statusId: S.meeting } : e)) }
    expect(blocker(s1, nei)).toBe(ownDutyAnswerBlock('Vakt 1'))
  })

  it('en operasjon på hele cellen er sperret på en dag med egen vakt, også når noe kan legges til (#1028)', () => {
    const s0 = leggTil(kombinert(), ME, IN_TWO, S.duty1)
    expect(ownDayBlocker(s0, ME, ME, IN_TWO, TODAY)).toBeNull()
    expect(ownCellBlocker(s0, ME, ME, IN_TWO, TODAY)).toBe(OWN_BLOCK.duty)
    // Uten vakt, og en annens celle, som `ownDayBlocker`.
    expect(ownCellBlocker(leggTil(kombinert(), ME, IN_TWO, S.homeOffice), ME, ME, IN_TWO, TODAY)).toBeNull()
    expect(ownCellBlocker(s0, ME, OTHER, IN_TWO, TODAY)).toBe(OWN_BLOCK.other)
  })

  it('en annens registrering samme dag kan aldri endres, og en flytting til en annen er sperret', () => {
    const s0 = leggTil(leggTil(kombinert(), OTHER, IN_TWO, S.homeOffice), OTHER, IN_TWO, S.meeting)
    const mote = s0.entries.find((e) => e.statusId === S.meeting)!
    expect(blocker(s0, removeEntry(s0, 'planner', mote.id, TODAY).state)).toBe(OWN_BLOCK.other)
    const s1 = leggTil(kombinert(), ME, IN_TWO, S.meeting)
    const egen = entryAt(s1, ME, IN_TWO)!
    expect(blocker(s1, commitMove(s1, 'planner', egen.id, { personId: OTHER, date: IN_TWO }, 'move', TODAY).state)).toBe(OWN_BLOCK.other)
  })
})
