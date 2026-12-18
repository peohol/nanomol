import { describe, expect, it } from 'vitest'
import './hjelp'
import { added, d, makeState } from './fixtures'
import { createPostState, POST_IDS as P } from './annetFagmiljo'
import { STATUS_IDS as S, withCombinations } from '@delt/personal/catalog'
import { DomainError, setExemption } from '@delt/personal/commands'
import { setEntryLocked } from '@delt/personal/allocation/index'
import { OWN_BLOCK, ownChangeBlocker } from '@delt/personal/own'
import { entryAt, statusIndex } from '@delt/personal/rules'
import type { PlannerState } from '@delt/personal/types'
import { gjennomfor, ledigeVakter, markering, naboMal, vurderSlipp, type DropSource, type Slipp } from '../../personal/kalender/flytting/flytt'
import {
  kantavstand,
  kantrulling,
  kantsteg,
  KANTRULLING,
  kortsentrum,
  MARKOR,
  oppstart,
  retningFra,
  spissFor,
  trykkbevegelse,
  TRYKK,
  utjevning,
  vinkelforskjell,
} from '../../personal/kalender/flytting/peker'
import { endringsmelding } from '../../personal/kalender/meldingstekst'

/**
 * Flyttingen i kalenderen (personal-design.md §4, B18): de rene funksjonene i
 * `flytting/flytt.ts` og `flytting/peker.ts`, portert fra prototypens
 * `design/shared/prototype.test.ts` og `src/ui/calendar/move/pointer.test.ts`,
 * med fasiten i A-UX-04. «I dag» er tirsdag 24.11.2026. Bare syntetiske
 * medarbeidere: f1 Kari Prøvesen (A) og f4 Per Hansen (B) er kvalifisert for
 * begge vaktene.
 */

const TODAY = '2026-11-24'
const MON = '2026-11-30'
const TUE = '2026-12-01'
const THU = '2026-12-03'
const PAST = '2026-11-23'

const at = (s: PlannerState, p: string, dag: string) => entryAt(s, p, dag)
const status = (s: PlannerState, p: string, dag: string): DropSource => ({ kind: 'entry', entryId: at(s, p, dag)!.id })
const navn = (s: PlannerState, id: string) => statusIndex(s.rules).get(id)!.name
function valg(x: Slipp) {
  expect(x.type).toBe('valg')
  return x.type === 'valg' ? x.valg : []
}

/**
 * A-UX-04: A har Vakt 1 mandag med merknad og lås, B har Vakt 1 torsdag med
 * merknad. As vakt har også et fritaksflagg lagt inn direkte (en vakt kan ikke
 * få fritak med `setExemption`), for å vise at flagget aldri følger med.
 */
function fasit(): PlannerState {
  let s = added(makeState(), d('f1', MON, S.duty1, { note: 'Merknad A' }))
  s = added(s, d('f4', THU, S.duty1, { note: 'Merknad B' }))
  s = setEntryLocked(s, 'planner', at(s, 'f1', MON)!.id, true)
  return { ...s, entries: s.entries.map((e) => (e.personId === 'f1' ? { ...e, exempt: true } : e)) }
}

describe('måneden: slipp på en dato flytter personen med statusen (A-UX-04, A-FLY-07)', () => {
  it('full vakttype gir bare «Bytt vaktdager», «Kari overtar vakten til Per» (og Avbryt i boblen), med konkrete konsekvenser', () => {
    const s = fasit()
    const v = valg(vurderSlipp(s, 'planner', status(s, 'f1', MON), { date: THU }, TODAY))
    expect(v.map((x) => [x.kind, x.tekst, x.mulig])).toEqual([
      ['swapDates', 'Bytt vaktdager', true],
      ['takeOver', 'Kari overtar vakten til Per', true],
    ])
    // «Bytt vaktdager» uten forklaring; overtakelsen sier hvem sin vakt noen andre må ta.
    expect(v[0]!.under).toEqual([])
    expect(v[1]!.under).toEqual(['Noen andre må overta vakten til Kari.'])
    expect(v.every((x) => x.motpart === at(s, 'f4', THU)!.id)).toBe(true)
  })

  it('Bytt vaktdager: B mandag og A torsdag; merknad og lås følger sin vakt, fritaket aldri (A-FLY-05, A-FRI-03)', () => {
    const s = fasit()
    const v = valg(vurderSlipp(s, 'planner', status(s, 'f1', MON), { date: THU }, TODAY))
    const r = gjennomfor(s, 'planner', status(s, 'f1', MON), { date: THU }, v[0]!, TODAY)
    expect(at(r.state, 'f4', MON)).toMatchObject({ statusId: S.duty1, note: 'Merknad B' })
    expect(at(r.state, 'f4', MON)!.locked).toBeUndefined()
    expect(at(r.state, 'f1', THU)).toMatchObject({ statusId: S.duty1, note: 'Merknad A', locked: true })
    expect(at(r.state, 'f1', THU)!.exempt).toBeUndefined()
    expect(at(r.state, 'f1', MON)).toBeUndefined()
    expect(at(r.state, 'f4', THU)).toBeUndefined()
    expect(r.state.entries).toHaveLength(2)
    expect(r.uncovered).toEqual([])
    // Én endring med én tekst i angre-historikken (A-ANG-02).
    expect(r.label).toContain('byttet vaktdager')
    expect(endringsmelding(r.label, r.uncovered).tone).toBe('success')
  })

  it('Overta vakten: ingen mandag og A torsdag; Bs vakt fjernes og mandag blir udekket, med varsel', () => {
    const s = fasit()
    const v = valg(vurderSlipp(s, 'planner', status(s, 'f1', MON), { date: THU }, TODAY))
    const r = gjennomfor(s, 'planner', status(s, 'f1', MON), { date: THU }, v[1]!, TODAY)
    expect(r.state.entries.map((e) => [e.personId, e.date, e.note])).toEqual([['f1', THU, 'Merknad A']])
    expect(at(r.state, 'f1', THU)!.exempt).toBeUndefined()
    expect(r.uncovered.map((u) => [u.date, u.statusId])).toEqual([[MON, S.duty1]])
    const n = endringsmelding(r.label, r.uncovered)
    expect(n.tone).toBe('warning')
    expect(n.text).toContain('blir udekket')
  })

  it('Avbryt: vurderingen endrer ingenting', () => {
    const s = fasit()
    const for_ = structuredClone(s)
    vurderSlipp(s, 'planner', status(s, 'f1', MON), { date: THU }, TODAY)
    vurderSlipp(s, 'planner', status(s, 'f1', MON), { personId: 'f4', date: THU }, TODAY)
    expect(s).toEqual(for_)
  })

  it('negativt: et valg gjort mot en eldre kalender lagres ikke; ingen delvis endring (A-FLY-04)', () => {
    const s = fasit()
    const v = valg(vurderSlipp(s, 'planner', status(s, 'f1', MON), { date: THU }, TODAY))
    // I mellomtiden er Bs vakt torsdag fjernet av en annen: det finnes ingen motpart å bytte med.
    const nyere: PlannerState = { ...s, entries: s.entries.filter((e) => e.personId !== 'f4') }
    expect(() => gjennomfor(nyere, 'planner', status(s, 'f1', MON), { date: THU }, v[0]!, TODAY)).toThrow(DomainError)
    expect(() => gjennomfor(nyere, 'planner', status(s, 'f1', MON), { date: THU }, v[1]!, TODAY)).toThrow(/Ingenting er endret/)
  })

  it('statuser som må erstattes, står under valget, så ingenting forsvinner lydløst', () => {
    let s = fasit()
    s = added(s, d('f4', MON, S.homeOffice))
    const v = valg(vurderSlipp(s, 'planner', status(s, 'f1', MON), { date: THU }, TODAY))
    expect(v[0]!.under.join(' ')).toMatch(new RegExp(`Erstattes: ${navn(s, S.homeOffice)} \\(Per, `))
  })

  it('flere plasser: konkret motpart bare i et faktisk bytte, aldri hvem som mottar den dratte statusen', () => {
    let s = added(createPostState(), d('q1', MON, P.medication, { note: 'Morgenmøtet' }))
    s = added(added(s, d('q6', THU, P.medication)), d('q7', THU, P.medication))
    const v = valg(vurderSlipp(s, 'planner', status(s, 'q1', MON), { date: THU }, TODAY))
    expect(v).toHaveLength(4)
    expect(v.filter((x) => x.kind === 'swapDates').every((x) => / med /.test(x.tekst))).toBe(true)
    const medQ7 = v.find((x) => x.kind === 'swapDates' && x.motpart === at(s, 'q7', THU)!.id)!
    const r = gjennomfor(s, 'planner', status(s, 'q1', MON), { date: THU }, medQ7, TODAY)
    expect(at(r.state, 'q7', MON)!.statusId).toBe(P.medication)
    expect(at(r.state, 'q6', THU)!.statusId).toBe(P.medication)
    expect(at(r.state, 'q1', THU)).toMatchObject({ statusId: P.medication, note: 'Morgenmøtet' })
  })

  it('ellers flyttes personen med statusen direkte til datoen', () => {
    const s = fasit()
    const x = vurderSlipp(s, 'planner', status(s, 'f1', MON), { date: TUE }, TODAY)
    expect(x.type).toBe('ok')
    expect(markering(x)).toBe('ok')
    if (x.type !== 'ok') return
    const r = gjennomfor(s, 'planner', status(s, 'f1', MON), { date: TUE }, x.valg, TODAY)
    expect(at(r.state, 'f1', TUE)).toMatchObject({ statusId: S.duty1, note: 'Merknad A', locked: true })
    expect(at(r.state, 'f1', TUE)!.exempt).toBeUndefined()
  })
})

describe('ett felles slipp i dag, uke, måned og tidslinjen (A-FLY-01–03)', () => {
  it('slipp på egen rad en annen dag, eller rett på en annens samme vakt, gir de samme valgene som i måneden', () => {
    const s = fasit()
    expect(valg(vurderSlipp(s, 'planner', status(s, 'f1', MON), { personId: 'f1', date: THU }, TODAY)).map((v) => v.kind)).toEqual(['swapDates', 'takeOver'])
    expect(valg(vurderSlipp(s, 'planner', status(s, 'f1', MON), { personId: 'f4', date: THU }, TODAY)).map((v) => v.kind)).toEqual(['swapDates', 'takeOver'])
    expect(vurderSlipp(s, 'planner', status(s, 'f1', MON), { personId: 'f1', date: MON }, TODAY).type).toBe('samme')
  })

  it('negativt: i en tredje persons tomme celle der vakten er tatt, avvises det med årsak; ingen vakt overtas lydløst', () => {
    const s = fasit()
    const x = vurderSlipp(s, 'planner', status(s, 'f1', MON), { personId: 'f5', date: THU }, TODAY)
    expect(x.type).toBe('nei')
    expect(markering(x)).toBe('nei')
    if (x.type === 'nei') expect(x.grunn).toMatch(/vakt 1/i)
  })

  it('opptatt celle: «Bytt statusene» og «Flytt og erstatt», med hvem sin vakt noen andre må ta (A-FLY-02)', () => {
    let s = added(makeState(), d('f1', MON, S.duty1, { note: 'Vakttelefon' }))
    s = added(s, d('f4', MON, S.homeOffice))
    const v = valg(vurderSlipp(s, 'planner', status(s, 'f4', MON), { personId: 'f1', date: MON }, TODAY))
    expect(v.map((x) => [x.kind, x.tekst])).toEqual([
      ['swap', 'Bytt statusene'],
      ['replace', `Flytt og erstatt ${navn(s, S.duty1)}`],
    ])
    expect(v[0]!.under).toEqual([])
    expect(v[1]!.under).toEqual(['Noen andre må overta vakten til Kari.'])
    const r = gjennomfor(s, 'planner', status(s, 'f4', MON), { personId: 'f1', date: MON }, v[0]!, TODAY)
    expect(at(r.state, 'f4', MON)).toMatchObject({ statusId: S.duty1, note: 'Vakttelefon' })
    expect(at(r.state, 'f1', MON)!.statusId).toBe(S.homeOffice)
  })

  it('#1028: står flere statuser i veien, nevner «Flytt og erstatt» og etiketten dem alle', () => {
    let s = { ...makeState(), rules: withCombinations(makeState().rules) }
    s = added(s, d('f4', MON, S.homeOffice))
    s = added(s, d('f4', MON, S.meeting))
    s = added(s, d('f1', MON, S.vacation))
    const x = vurderSlipp(s, 'planner', status(s, 'f1', MON), { personId: 'f4', date: MON }, TODAY)
    expect(x.type === 'valg' && x.etikett).toBe('Cellen har Hjemmekontor og Møte')
    expect(valg(x).map((v) => [v.kind, v.tekst, v.mulig])).toEqual([
      ['swap', 'Bytt statusene', false],
      ['replace', 'Flytt og erstatt Hjemmekontor og Møte', true],
    ])
  })

  it('bytte som ikke går, står med årsaken og kan ikke velges', () => {
    // f3 er ikke kvalifisert for Vakt 1: Hjemmekontor kan erstatte, men vakten kan ikke byttes til f3.
    let s = added(makeState(), d('f1', MON, S.duty1))
    s = added(s, d('f3', MON, S.homeOffice))
    const v = valg(vurderSlipp(s, 'planner', status(s, 'f3', MON), { personId: 'f1', date: MON }, TODAY))
    expect(v.map((x) => [x.kind, x.mulig])).toEqual([
      ['swap', false],
      ['replace', true],
    ])
    expect(v[0]!.under.join(' ').length).toBeGreaterThan(0)
  })

  it('to helt like statuser endrer ingenting og markeres ikke, uansett skjult fritak', () => {
    let s = added(added(makeState(), d('f2', MON, S.away)), d('f3', MON, S.away))
    const x = vurderSlipp(s, 'planner', status(s, 'f2', MON), { personId: 'f3', date: MON }, TODAY)
    expect(x.type).toBe('samme')
    expect(markering(x)).toBeNull()
    s = setExemption(s, 'localAdmin', at(s, 'f2', MON)!.id, true, TODAY)
    expect(vurderSlipp(s, 'planner', status(s, 'f2', MON), { personId: 'f3', date: MON }, TODAY).type).toBe('samme')
  })

  it('administrativt fritak følger aldri en vanlig flytting til en annen (A-FRI-03)', () => {
    let s = added(makeState(), d('f2', MON, S.away))
    s = setExemption(s, 'localAdmin', at(s, 'f2', MON)!.id, true, TODAY)
    const x = vurderSlipp(s, 'planner', status(s, 'f2', MON), { personId: 'f3', date: TUE }, TODAY)
    expect(x.type).toBe('ok')
    if (x.type !== 'ok') return
    const r = gjennomfor(s, 'planner', status(s, 'f2', MON), { personId: 'f3', date: TUE }, x.valg, TODAY)
    expect(at(r.state, 'f3', TUE)).toMatchObject({ statusId: S.away })
    expect(at(r.state, 'f3', TUE)!.exempt).toBeUndefined()
  })
})

describe('Til stede som virtuell draggable (A-FLY-01, A-FLY-02)', () => {
  const tom = (personId: string, date: string): DropSource => ({ kind: 'presence', cell: { personId, date } })

  it('på en status er det et uttrykkelig bytte: statusen flyttes tilbake til den tomme kilden', () => {
    const s = added(makeState(), d('f4', TUE, S.homeOffice, { note: 'Rapport' }))
    const x = vurderSlipp(s, 'planner', tom('f1', TUE), { personId: 'f4', date: TUE }, TODAY)
    expect(x.type).toBe('valg')
    if (x.type !== 'valg') return
    expect(x.etikett).toBe('Bytt med Til stede')
    expect(x.valg.map((v) => v.tekst)).toEqual(['Bytt statusene'])
    const r = gjennomfor(s, 'planner', tom('f1', TUE), { personId: 'f4', date: TUE }, x.valg[0]!, TODAY)
    expect(at(r.state, 'f1', TUE)).toMatchObject({ statusId: S.homeOffice, note: 'Rapport' })
    expect(at(r.state, 'f4', TUE)).toBeUndefined()
    expect(r.state.entries).toHaveLength(1)
  })

  it('tom til tom gjør ingenting', () => {
    const s = added(makeState(), d('f4', TUE, S.homeOffice))
    expect(vurderSlipp(s, 'planner', tom('f1', TUE), { personId: 'f5', date: TUE }, TODAY).type).toBe('samme')
  })

  it('negativt: en dag med status eller uten arbeid kan ikke dras som Til stede', () => {
    const s = added(makeState(), d('f4', TUE, S.homeOffice))
    expect(vurderSlipp(s, 'planner', tom('f4', TUE), { personId: 'f1', date: TUE }, TODAY).type).toBe('nei')
  })
})

describe('kolleger flytter bare egne statuser (A-NY-17, A-NY-18, K-TIL-6)', () => {
  // Kari (f1) uten editCalendar: endringene regnes ut med planleggerrollen og siles som helhet (rett.ts).
  const som = (meg: string) => (s: PlannerState) => (etter: PlannerState) => ownChangeBlocker(s, etter, meg, TODAY)
  const kari = som('f1')

  it('egen status til egen tom dag: direkte', () => {
    const s = added(makeState(), d('f1', MON, S.homeOffice))
    const x = vurderSlipp(s, 'planner', status(s, 'f1', MON), { personId: 'f1', date: TUE }, TODAY, kari(s))
    expect(x.type).toBe('ok')
    if (x.type === 'ok')
      expect(gjennomfor(s, 'planner', status(s, 'f1', MON), { personId: 'f1', date: TUE }, x.valg, TODAY, kari(s)).state.entries).toHaveLength(1)
  })

  it('negativt: en vakt kan ikke flyttes, heller ikke byttes eller overtas', () => {
    const s = fasit()
    for (const mal of [{ date: TUE }, { date: THU }, { personId: 'f1', date: THU }, { personId: 'f4', date: THU }]) {
      const x = vurderSlipp(s, 'planner', status(s, 'f1', MON), mal, TODAY, kari(s))
      expect(x).toEqual({ type: 'nei', grunn: OWN_BLOCK.duty })
    }
    expect(() => gjennomfor(s, 'planner', status(s, 'f1', MON), { date: TUE }, { kind: 'move' }, TODAY, kari(s))).toThrow(OWN_BLOCK.duty)
  })

  it('negativt: ikke til en annens celle, ikke til en tidligere dag, ikke til en dag med egen vakt', () => {
    let s = added(makeState(), d('f1', MON, S.homeOffice))
    s = added(s, d('f1', THU, S.duty1))
    expect(vurderSlipp(s, 'planner', status(s, 'f1', MON), { personId: 'f3', date: TUE }, TODAY, kari(s))).toEqual({ type: 'nei', grunn: OWN_BLOCK.other })
    expect(vurderSlipp(s, 'planner', status(s, 'f1', MON), { personId: 'f1', date: PAST }, TODAY, kari(s))).toEqual({ type: 'nei', grunn: OWN_BLOCK.past })
    const vakt = vurderSlipp(s, 'planner', status(s, 'f1', MON), { personId: 'f1', date: THU }, TODAY, kari(s))
    expect(vakt.type).toBe('nei')
    if (vakt.type === 'nei') expect([OWN_BLOCK.duty, OWN_BLOCK.allocated]).toContain(vakt.grunn)
  })

  it('negativt: en annens status kan bare flyttes av vaktplanansvarlig', () => {
    const s = added(makeState(), d('f3', MON, S.homeOffice))
    expect(vurderSlipp(s, 'planner', status(s, 'f3', MON), { personId: 'f3', date: TUE }, TODAY, kari(s))).toEqual({ type: 'nei', grunn: OWN_BLOCK.other })
    expect(vurderSlipp(s, 'planner', status(s, 'f3', MON), { personId: 'f3', date: TUE }, TODAY).type).toBe('ok')
  })
})

describe('kort forklaring under valgene', () => {
  it('hvem sin vakt noen andre må ta; ellers vakten og datoen', () => {
    const s = fasit()
    const v = valg(vurderSlipp(s, 'planner', status(s, 'f1', MON), { date: THU }, TODAY))
    const r = gjennomfor(s, 'planner', status(s, 'f1', MON), { date: THU }, v[1]!, TODAY)
    const navn = (id: string) => ({ f1: 'Alma', f4: 'Jonas' })[id] ?? id
    expect(ledigeVakter(s, r.state, r.uncovered, navn)).toEqual(['Noen andre må overta vakten til Alma.'])
    expect(ledigeVakter(s, s, [{ date: MON, statusId: S.duty1, statusName: 'Vakt 1', missingBefore: 1, missingAfter: 1 }], navn)).toEqual([
      'Vakt 1 30. nov blir udekket.',
    ])
  })
})

describe('tastaturet: piltastene går mellom målene etter person og dato (A-FLY-08)', () => {
  // Uke: to personer, tre dager, i visningens rekkefølge (rad for rad).
  const uke = ['f1', 'f2'].flatMap((personId) => [MON, TUE, THU].map((date) => ({ personId, date })))
  const i = (personId: string, date: string) => uke.findIndex((t) => t.personId === personId && t.date === date)

  it('venstre og høyre: forrige og neste dato hos samme person; ved kanten står den', () => {
    expect(naboMal(uke, i('f1', MON), 'ArrowRight')).toBe(i('f1', TUE))
    expect(naboMal(uke, i('f1', THU), 'ArrowLeft')).toBe(i('f1', TUE))
    expect(naboMal(uke, i('f1', THU), 'ArrowRight')).toBe(i('f1', THU))
  })

  it('opp og ned: forrige og neste person samme dato', () => {
    expect(naboMal(uke, i('f1', TUE), 'ArrowDown')).toBe(i('f2', TUE))
    expect(naboMal(uke, i('f2', TUE), 'ArrowUp')).toBe(i('f1', TUE))
    expect(naboMal(uke, i('f1', TUE), 'ArrowUp')).toBe(i('f1', TUE))
  })

  it('måneden: en dag eller en uke frem og tilbake, også når helgen er skjult', () => {
    const maned = ['2026-11-27', '2026-11-30', '2026-12-01', '2026-12-04', '2026-12-07', '2026-12-08'].map((date) => ({ date }))
    expect(naboMal(maned, 0, 'ArrowRight')).toBe(1)
    expect(naboMal(maned, 1, 'ArrowLeft')).toBe(0)
    expect(naboMal(maned, 1, 'ArrowDown')).toBe(4)
    expect(naboMal(maned, 4, 'ArrowUp')).toBe(1)
    expect(naboMal(maned, 3, 'ArrowDown')).toBe(5)
  })
})

describe('presisjonsmarkøren (vaktplan#5, A-FLY-09)', () => {
  const str = { w: 60, h: 20 }

  it('kortet henger bak spissen, motsatt av bevegelsesretningen, og avstanden følger kortets størrelse', () => {
    const spiss = { x: 100, y: 100 }
    const hoyre = kortsentrum(spiss, 0, str)
    expect(hoyre.x).toBeCloseTo(100 - (MARKOR.lengde + MARKOR.luft + 30))
    expect(hoyre.y).toBeCloseTo(100)
    const ned = kortsentrum(spiss, Math.PI / 2, str)
    expect(ned.x).toBeCloseTo(100)
    expect(ned.y).toBeCloseTo(100 - (MARKOR.lengde + MARKOR.luft + 10))
    expect(kortsentrum(spiss, 0, { w: 120, h: 20 }).x).toBeLessThan(hoyre.x)
  })

  it('kanten av kortet regnes langs retningen', () => {
    expect(kantavstand(str, 0)).toBeCloseTo(30)
    expect(kantavstand(str, Math.PI / 2)).toBeCloseTo(10)
    expect(kantavstand(str, Math.PI / 4)).toBeCloseTo(10 * Math.SQRT2)
  })

  it('små bevegelser endrer ikke retningen; større gir retningen', () => {
    expect(retningFra({ x: 0, y: 0 }, { x: 2, y: 1 })).toBeNull()
    expect(retningFra({ x: 0, y: 0 }, { x: 0, y: 10 })).toBeCloseTo(Math.PI / 2)
  })

  it('dreier korteste vei rundt spissen', () => {
    expect(vinkelforskjell(Math.PI - 0.1, -Math.PI + 0.1)).toBeCloseTo(0.2)
    expect(vinkelforskjell(0.1, -0.1)).toBeCloseTo(-0.2)
  })

  it('utjevningen er uavhengig av bildefrekvensen', () => {
    expect(utjevning(32, MARKOR.folgMs)).toBeCloseTo(1 - (1 - utjevning(16, MARKOR.folgMs)) ** 2)
    expect(utjevning(16, 0)).toBe(1)
  })

  it('oppstarten går fra 0 til 1 etter hvert som pekeren går bort fra kortet', () => {
    const start = { x: 0, y: 0 }
    expect(oppstart(start, start, str)).toBe(0)
    expect(oppstart(start, { x: 10, y: 0 }, str)).toBeGreaterThan(0)
    expect(oppstart(start, { x: 500, y: 0 }, str)).toBe(1)
  })

  it('på berøring står spissen 30–40 px over fingertuppen, og under den helt øverst', () => {
    expect(TRYKK.overFingeren).toBeGreaterThanOrEqual(30)
    expect(TRYKK.overFingeren).toBeLessThanOrEqual(40)
    expect(spissFor({ x: 50, y: 200 }, true)).toEqual({ x: 50, y: 200 - TRYKK.overFingeren })
    expect(spissFor({ x: 50, y: 20 }, true)).toEqual({ x: 50, y: 20 + TRYKK.overFingeren })
    expect(spissFor({ x: 50, y: 200 }, false)).toEqual({ x: 50, y: 200 })
  })
})

describe('trykk, drag og rulling (A-FLY-08)', () => {
  it('med mus er et kort trykk et klikk; forbi terskelen er det et drag', () => {
    expect(trykkbevegelse({ x: 0, y: 0 }, { x: 3, y: 0 }, false)).toBe('vent')
    expect(trykkbevegelse({ x: 0, y: 0 }, { x: TRYKK.draTerskel, y: 0 }, false)).toBe('dra')
  })

  it('på berøring begynner draget bare etter langt trykk; flyttes fingeren først, er det vanlig rulling', () => {
    expect(trykkbevegelse({ x: 0, y: 0 }, { x: 0, y: 8 }, true)).toBe('vent')
    expect(trykkbevegelse({ x: 0, y: 0 }, { x: 0, y: 40 }, true)).toBe('rull')
    expect(TRYKK.langtTrykk).toBeGreaterThan(200)
  })

  it('rulling nær kanten: fortere jo nærmere, ingenting utenfor sonen', () => {
    expect(kantsteg(KANTRULLING.sone)).toBe(0)
    expect(kantsteg(0)).toBe(KANTRULLING.maksSteg)
    expect(kantsteg(10)).toBeGreaterThan(kantsteg(30))
  })

  it('vannrett i tidslinjen: til venstre regnes kanten fra den faste navnekolonnen, til høyre fra feltets kant', () => {
    const felt = { left: 0, top: 100, right: 1000, bottom: 600 }
    const navnekolonne = { venstre: 120 }
    expect(kantrulling({ x: 130, y: 300 }, felt, navnekolonne).dx).toBeLessThan(0)
    expect(kantrulling({ x: 60, y: 300 }, felt, navnekolonne).dx).toBe(-KANTRULLING.maksSteg)
    expect(kantrulling({ x: 990, y: 300 }, felt, navnekolonne).dx).toBeGreaterThan(0)
    expect(kantrulling({ x: 500, y: 300 }, felt, navnekolonne)).toEqual({ dx: 0, dy: 0 })
    // Utenfor feltet rulles det ikke.
    expect(kantrulling({ x: 1100, y: 300 }, felt, navnekolonne)).toEqual({ dx: 0, dy: 0 })
  })

  it('loddrett i vinduet: øverst regnes kanten fra toppmenyen', () => {
    const vindu = { left: 0, top: 0, right: 400, bottom: 800 }
    expect(kantrulling({ x: 200, y: 70 }, vindu, { topp: 60 }).dy).toBeLessThan(0)
    expect(kantrulling({ x: 200, y: 790 }, vindu, { topp: 60 }).dy).toBeGreaterThan(0)
    expect(kantrulling({ x: 200, y: 400 }, vindu, { topp: 60 }).dy).toBe(0)
  })
})
