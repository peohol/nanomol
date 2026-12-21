/**
 * Møte og «Kan du ha vakt denne dagen?» (#878, docs/personal.md §6.3):
 * svarene i katalogen, fordelingen med fasiten, merknaden på vakten som
 * erstatter møtet, og valideringen av vaktvalget. Bare syntetiske
 * medarbeidere.
 */
import { describe, expect, it } from 'vitest'
import './hjelp'
import { added, d, makeState, person } from './fixtures'
import { defaultRuleSet, DUTY_QUESTION, dutyChoices, isListedStatus, statusFamily, STATUS_IDS as S, withCombinations, withMultipleStatuses, withVariants } from '@delt/personal/catalog'
import { setStatus, statusChangeDraft, validateRules } from '@delt/personal/commands'
import { NOTE_MAX_LENGTH } from '@delt/personal/privacy'
import { acceptProposal, proposeAllocation } from '@delt/personal/allocation/proposal'
import { fordelEndring, kladdTilstand, type Kladd } from '@delt/personal/kladd'
import { commitDateMove, commitMove } from '@delt/personal/move'
import { displacedNote, entriesAt, entryAt, freeForNew } from '@delt/personal/rules'
import type { CalendarEntry, PlannerState, RuleSet } from '@delt/personal/types'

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

  it('merkene står fast når et bemanningsbehov fjernes', () => {
    for (const fjernet of [S.duty1, S.duty2]) {
      const r = defaultRuleSet()
      r.staffing = r.staffing.filter((x) => x.statusId !== fjernet)
      expect(validateRules(r)).toEqual([])
      expect(dutyChoices(r, S.meeting)?.map((c) => c.label)).toEqual(['Ja', 'Bare vakt 2', 'Nei'])
    }
  })

  it('har ingen svar for en medarbeider som ikke kan ha noen av vaktene', () => {
    const r = defaultRuleSet()
    expect(dutyChoices(r, S.meeting, person('x', 'lis', []))).toBeNull()
    expect(dutyChoices(r, S.meeting, person('x', 'lis', [S.duty2]))?.map((c) => c.label)).toEqual(['Ja', 'Bare vakt 2', 'Nei'])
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
    expect(endring.displaces).toMatchObject([{ personId: 'a', statusId: S.meetingDuty2 }])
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

  it('et svar på vaktvalget for et møte fra en aktivitet beholder aktivitetens navn; en annen status gjør det ikke (#1106)', () => {
    const s = fasit(S.meeting, 'Fagmøte')
    const fraAktivitet = { ...s, entries: s.entries.map((e) => (e.personId === 'a' && e.date === DAG ? { ...e, activity: `r1:${DAG}` } : e)) }
    expect(statusChangeDraft(fraAktivitet, { personId: 'a', date: DAG }, S.meetingDuty)).toEqual({ personId: 'a', date: DAG, statusId: S.meetingDuty, time: MOTE, note: 'Fagmøte' })
    expect(statusChangeDraft(fraAktivitet, { personId: 'a', date: DAG }, S.homeOffice)).toEqual({ personId: 'a', date: DAG, statusId: S.homeOffice, time: MOTE })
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

describe('kladden (kontrollen av PR #882)', () => {
  /** A med Møte (svaret) i den operative planen og Vakt 1 over det i kladden, som et forslag gir. */
  function medKladd(svar: string) {
    const op = fasit(svar, 'Styre')
    const mote = entryAt(op, 'a', DAG)!
    const vakt: CalendarEntry = { id: 'k1', personId: 'a', date: DAG, statusId: S.duty1, ruleVersion: op.rules.version, note: displacedNote(op, mote, TODAY) }
    const kladd: Kladd = { fra: DAG, til: DAG, tillatPublisert: false, celler: [{ personId: 'a', date: DAG, ny: vakt, erstatter: [mote] }] }
    return { op, mote, kladd, visning: kladdTilstand(op, kladd, TODAY).state }
  }
  const uten = (s: PlannerState, personId: string) => ({ ...s, entries: s.entries.filter((e) => !(e.personId === personId && e.date === DAG)) })

  it('en vakt som tas ut for hånd, gir møtet tilbake: cellen faller ut av kladden', () => {
    const { op, mote, kladd, visning } = medKladd(S.meetingDuty)
    expect(entryAt(visning, 'a', DAG)?.statusId).toBe(S.duty1)
    const f = fordelEndring(op, kladd, visning, uten(visning, 'a'), TODAY)
    expect(f.op).toBe(op)
    expect(f.kladd?.celler ?? []).toEqual([])
    expect(entryAt(kladdTilstand(f.op, f.kladd, TODAY).state, 'a', DAG)).toEqual(mote)
  })

  it('et nytt forslag som gir vakten til en annen, gir møtet tilbake', () => {
    const { op, mote, kladd, visning } = medKladd(S.meeting)
    const neste: PlannerState = { ...uten(visning, 'a'), entries: [...uten(visning, 'a').entries, { id: 'k2', personId: 'b', date: DAG, statusId: S.duty1, ruleVersion: op.rules.version }] }
    const f = fordelEndring(op, kladd, visning, neste, TODAY, { alltidKladd: true })
    expect(f.kladd?.celler.map((c) => c.personId)).toEqual(['b'])
    const etter = kladdTilstand(f.op, f.kladd, TODAY).state
    expect(entryAt(etter, 'a', DAG)).toEqual(mote)
    expect(entryAt(etter, 'b', DAG)?.statusId).toBe(S.duty1)
  })

  it('en vakt som tas ut over en status uten vaktvalg, fjerner den som før', () => {
    const op = added({ ...makeState(), people: [person('a', 'lis')], entries: [] }, d('a', DAG, S.homeOffice))
    const kontor = entryAt(op, 'a', DAG)!
    const kladd: Kladd = { fra: DAG, til: DAG, tillatPublisert: false, celler: [{ personId: 'a', date: DAG, ny: { ...kontor, id: 'k1', statusId: S.duty1 }, erstatter: [kontor] }] }
    const visning = kladdTilstand(op, kladd, TODAY).state
    const f = fordelEndring(op, kladd, visning, uten(visning, 'a'), TODAY)
    expect(f.kladd?.celler).toEqual([{ personId: 'a', date: DAG, ny: null, erstatter: [kontor] }])
  })
})

describe('flytting av en vakt over Møte (kontrollen av PR #882)', () => {
  const DAG2 = '2027-01-07'

  it('«Flytt og erstatt» gir vakten merknaden om møtet foran sin egen', () => {
    const s = added(fasit(S.meetingDuty, 'Styre'), d('b', DAG, S.duty1, { note: 'Bytte' }))
    const vakt = entryAt(s, 'b', DAG)!
    const r = commitMove(s, 'planner', vakt.id, { personId: 'a', date: DAG }, 'replace', TODAY)
    expect(entryAt(r.state, 'a', DAG)).toMatchObject({ id: vakt.id, statusId: S.duty1, note: 'Møte 12:00–14:00 · Styre · Bytte' })
    expect(entryAt(r.state, 'a', DAG)?.time).toBeUndefined()
    // Byttes de, flytter møtet og vakten beholder sin merknad.
    const bytte = commitMove(s, 'planner', vakt.id, { personId: 'a', date: DAG }, 'swap', TODAY)
    expect(entryAt(bytte.state, 'a', DAG)).toMatchObject({ statusId: S.duty1, note: 'Bytte' })
    expect(entryAt(bytte.state, 'b', DAG)).toMatchObject({ statusId: S.meetingDuty, note: 'Styre', time: MOTE })
  })

  it('en vakt flyttet til en dag med Møte (månedsvisningen) får merknaden', () => {
    const s = added(added(fasit(S.meeting), d('a', DAG2, S.duty1)), d('b', DAG, S.duty1))
    const vakt = entryAt(s, 'a', DAG2)!
    const r = commitDateMove(s, 'planner', vakt.id, DAG, 'takeOver', entryAt(s, 'b', DAG)!.id, TODAY)
    expect(entryAt(r.state, 'a', DAG)).toMatchObject({ statusId: S.duty1, note: 'Møte 12:00–14:00' })
    const bytte = commitDateMove(s, 'planner', vakt.id, DAG, 'swapDates', entryAt(s, 'b', DAG)!.id, TODAY)
    expect(entryAt(bytte.state, 'a', DAG)).toMatchObject({ statusId: S.duty1, note: 'Møte 12:00–14:00' })
    expect(entryAt(bytte.state, 'b', DAG2)?.note).toBeUndefined()
  })
})

describe('møtet ved siden av vakten med flere statuser samme dag (#1028)', () => {
  /** Som fasiten, med kombinasjonene for OUS Klinisk farmakologi. */
  const kombinert = (svar: string): PlannerState => {
    const s = fasit(svar, 'Styre')
    return { ...s, rules: withCombinations(s.rules) }
  }

  it('den automatiske fordelingen legger vakten ved siden av møtet, som står urørt', () => {
    const s = kombinert(S.meetingDuty)
    const p = proposeAllocation(s, 'planner', { from: DAG, to: DAG, mode: 'new' }, TODAY)
    const endring = p.changes.find((c) => c.after?.personId === 'a')!
    expect(endring.displaces).toBeUndefined()
    const etter = acceptProposal(s, 'planner', p, TODAY)
    const dagen = entriesAt(etter, 'a', DAG)
    expect(dagen.map((e) => e.statusId)).toHaveLength(2)
    expect(dagen.find((e) => e.statusId === S.meetingDuty)).toMatchObject({ time: MOTE, note: 'Styre' })
    expect(dagen.find((e) => e.statusId !== S.meetingDuty)?.note).toBeUndefined()
  })

  describe('en vakt som alt står ved siden av møtet (#1073)', () => {
    const nyttForslag = (s: PlannerState, mode: 'repair' | 'new') => proposeAllocation(s, 'planner', { from: DAG, to: DAG, mode }, TODAY)
    /** A har fått `vakt` i et forslag, og har (eller får etterpå) Møte med `svar`. B og C er ledige. */
    const medVakt = (vakt: string, svar: string): PlannerState => {
      const s = kombinert(S.meetingDuty)
      const tre: PlannerState = { ...s, people: [...s.people, person('c', 'lis')] }
      const medVakten = added(tre, d('a', DAG, vakt))
      return { ...medVakten, entries: medVakten.entries.map((e) => (e.statusId === S.meetingDuty ? { ...e, statusId: svar } : e)) }
    }
    const vaktene = (s: PlannerState, personId: string) => entriesAt(s, personId, DAG).map((e) => e.statusId).filter((id) => id === S.duty1 || id === S.duty2)

    it('svaret «Ja»: vakten er gyldig, og et nytt forslag endrer ingenting', () => {
      const etter = fordel(kombinert(S.meetingDuty))
      expect(entriesAt(etter, 'a', DAG).map((e) => e.statusId)).toHaveLength(2)
      for (const mode of ['repair', 'new'] as const) expect(nyttForslag(etter, mode).changes, mode).toEqual([])
    })

    it('svaret «Nei» (også et møte lagt inn etter forslaget): vakten byttes ut i både «Fyll hull» og «Fordel på nytt»', () => {
      for (const vakt of [S.duty1, S.duty2]) {
        const s = medVakt(vakt, S.meeting)
        expect(vaktene(s, 'a')).toEqual([vakt])
        for (const mode of ['repair', 'new'] as const) {
          const p = nyttForslag(s, mode)
          expect(vaktene(p.state, 'a'), `${vakt} ${mode}`).toEqual([])
          expect(p.uncovered, `${vakt} ${mode}`).toEqual([])
          expect(p.changes.find((c) => c.before?.personId === 'a')?.reason, `${vakt} ${mode}`).toContain('møte samme dag')
        }
      }
    })

    it('svaret «Bare vakt 2»: vakt 1 byttes ut, vakt 2 står', () => {
      for (const mode of ['repair', 'new'] as const) {
        expect(vaktene(nyttForslag(medVakt(S.duty1, S.meetingDuty2), mode).state, 'a'), mode).not.toContain(S.duty1)
        const p = nyttForslag(medVakt(S.duty2, S.meetingDuty2), mode)
        expect(p.changes.filter((c) => c.before?.personId === 'a'), mode).toEqual([])
        expect(vaktene(p.state, 'a'), mode).toEqual([S.duty2])
      }
    })

    it('en regelendring som gjør at svaret ikke lenger godtar vakten, gjør vakten ugyldig', () => {
      const s = medVakt(S.duty2, S.meetingDuty)
      const rules = { ...s.rules, statuses: s.rules.statuses.map((x) => (x.id === S.meetingDuty ? { ...x, acceptsDuties: [S.duty1] } : x)) }
      expect(vaktene(nyttForslag({ ...s, rules }, 'repair').state, 'a')).not.toContain(S.duty2)
    })
  })

  describe('flere statuser med vaktvalg som ikke kan stå sammen med vakten (#1117)', () => {
    const FORMIDDAG = { start: 9 * 60, end: 10 * 60 }
    const mote = (r: RuleSet) => r.statuses.find((x) => x.id === S.meeting)!

    it('oppsettet i issuet (Møte og Undervisning sammen, ingen av dem med vaktene) avvises av kontrollen av regelsettet', () => {
      const r = withMultipleStatuses(defaultRuleSet())
      const kan: Record<string, string[]> = { [S.meeting]: [S.teaching], [S.teaching]: [S.meeting], [S.duty1]: [], [S.duty2]: [] }
      const errors = validateRules({ ...r, statuses: r.statuses.map((x) => (x.id in kan ? { ...x, combinesWith: kan[x.id]! } : x)) })
      expect(errors).toContain('«Møte» kan bare godta vakter den kan kombineres med.')
    })

    /** Gyldig oppsett der det kan skje: Møte kan stå flere ganger samme dag, men ikke sammen med noe annet. A har to møter med svaret Ja. */
    function toMoter(): PlannerState {
      const s = fasit(S.meetingDuty, 'Styre')
      const rules = { ...s.rules, statuses: s.rules.statuses.map((x) => ((x.variantOf ?? x.id) === S.meeting ? { ...x, repeatable: true } : x)) }
      expect(validateRules(rules)).toEqual([])
      expect(mote(rules).combinesWith).toBeUndefined()
      return added({ ...s, rules }, d('a', DAG, S.meetingDuty, { time: FORMIDDAG }))
    }

    it('vakten erstatter alle statusene den ikke kan stå sammen med, og merknaden nevner dem', () => {
      for (const mode of ['new', 'repair'] as const) {
        const s = toMoter()
        expect(entriesAt(s, 'a', DAG), mode).toHaveLength(2)
        const p = proposeAllocation(s, 'planner', { from: DAG, to: DAG, mode }, TODAY)
        const endring = p.changes.find((c) => c.after?.personId === 'a')!
        expect(endring.displaces, mode).toHaveLength(2)
        const dagen = entriesAt(acceptProposal(s, 'planner', p, TODAY), 'a', DAG)
        expect(dagen, mode).toHaveLength(1)
        expect([S.duty1, S.duty2], mode).toContain(dagen[0]!.statusId)
        expect(dagen[0]!.note?.split(' · ').sort(), mode).toEqual(['Møte 09:00–10:00', 'Møte 12:00–14:00', 'Styre'].sort())
        expect(dagen[0]!.note, mode).toContain('Møte 12:00–14:00 · Styre')
      }
    })

    it('med pilotens oppsett står møtet og undervisningen urørt ved siden av vakten', () => {
      const s0 = fasit(S.meetingDuty, 'Styre')
      const s = added({ ...s0, rules: withMultipleStatuses(s0.rules) }, d('a', DAG, S.teachingDuty, { time: FORMIDDAG }))
      const p = proposeAllocation(s, 'planner', { from: DAG, to: DAG, mode: 'new' }, TODAY)
      expect(p.changes.find((c) => c.after?.personId === 'a')?.displaces).toBeUndefined()
      const dagen = entriesAt(acceptProposal(s, 'planner', p, TODAY), 'a', DAG)
      expect(dagen).toHaveLength(3)
      expect(dagen.find((e) => e.statusId === S.meetingDuty)).toMatchObject({ time: MOTE, note: 'Styre' })
      expect(dagen.find((e) => e.statusId === S.teachingDuty)).toMatchObject({ time: FORMIDDAG })
    })
  })

  it('svaret avgjør fortsatt hvilke vakter fordelingen kan gi', () => {
    const etter = fordel(kombinert(S.meetingDuty2))
    expect(entriesAt(etter, 'a', DAG).map((e) => e.statusId).sort()).toEqual([S.duty2, S.meetingDuty2].sort())
    expect(entriesAt(fordel(kombinert(S.meeting)), 'a', DAG).map((e) => e.statusId)).toEqual([S.meeting])
  })

  it('Undervisning har det samme vaktvalget, og alle statusene dagen må godta vakten (§6.5)', () => {
    /** A har Undervisning med `undervisning` og Møte med svaret Ja. */
    const med = (undervisning: string): PlannerState => {
      const s = fasit(S.meetingDuty)
      return added({ ...s, rules: withMultipleStatuses(s.rules) }, d('a', DAG, undervisning))
    }
    const vakter = (s: PlannerState) => entriesAt(fordel(s), 'a', DAG).map((e) => e.statusId).filter((id) => id === S.duty1 || id === S.duty2)
    expect(vakter(med(S.teachingDuty))).toHaveLength(1)
    expect(vakter(med(S.teachingDuty2))).toEqual([S.duty2])
    expect(vakter(med(S.teaching))).toEqual([])
    expect(dutyChoices(withMultipleStatuses(defaultRuleSet()), S.teaching)?.map((c) => c.statusId)).toEqual([S.teachingDuty, S.teachingDuty2, S.teaching])
  })
})
