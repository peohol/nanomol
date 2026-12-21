import { describe, expect, it } from 'vitest';
import '../hjelp';
import { d, makeState, person, withHistory } from '../fixtures';
import { DEFAULT_STATUSES, dutyChoices, REFERENT_TASK, STATUS_IDS as S, withReferentTask } from '@delt/personal/catalog';
import { setStatus, validateRules } from '@delt/personal/commands';
import { addDays, diffDays, eachDay, holidayName, weekdayIndex } from '@delt/personal/dates';
import { entryProblems } from '@delt/personal/rules';
import type { CalendarEntry, IsoDate, Person, PlannerState, RuleSet } from '@delt/personal/types';
import { acceptProposal, assessSlots, proposeAllocation, publishPlan, type Proposal } from '@delt/personal/allocation/proposal';
import type { AllocationRequest } from '@delt/personal/allocation/model';
import { workload } from '@delt/personal/allocation/workload';

/**
 * Referent som lettere oppgave (#1026, docs/personal.md §6.4, A-REF-01–14).
 * Fasitene er regnet for hånd fra reglene i §6.4 (andelen 1 / antall
 * kvalifiserte uten vaktfritak per torsdag, historisk utjevning), ikke fra
 * motoren. Alle medarbeiderne er syntetiske.
 */

const TODAY = '2026-11-24';
const ALL = [S.duty1, S.duty2, S.referent];
const DUTIES: string[] = [S.duty1, S.duty2];

const thursdays = (from: IsoDate, to: IsoDate): IsoDate[] => eachDay(from, to).filter((x) => weekdayIndex(x) === 3);
/** Åtte torsdager uten helligdager: 7. januar–25. februar 2027. */
const JAN = { from: '2027-01-04', to: '2027-02-26' };

/** Pilotens oppsett: referent som lettere oppgave hver torsdag (`withReferentTask`). */
const withReferent = (s: PlannerState): PlannerState => ({ ...s, rules: withReferentTask(s.rules) });
const stateWith = (people: Person[], entries: CalendarEntry[] = []): PlannerState => withReferent({ ...makeState(), people, entries });
/** Bare referentbehovet, ingen vakter. */
const tasksOnly = (s: PlannerState): PlannerState => ({ ...s, rules: { ...s.rules, staffing: s.rules.staffing.filter((r) => r.statusId === S.referent) } });

function propose(s: PlannerState, req: Partial<AllocationRequest> = {}): Proposal {
  return proposeAllocation(s, 'planner', { ...JAN, mode: 'new', ...req }, TODAY);
}

const ofType = (s: PlannerState, statusId: string, from = JAN.from, to = JAN.to) => s.entries.filter((e) => e.statusId === statusId && e.date >= from && e.date <= to);
const countOf = (s: PlannerState, personId: string, from = JAN.from, to = JAN.to) => ofType(s, S.referent, from, to).filter((e) => e.personId === personId).length;
const row = (p: Proposal, personId: string, statusId = S.referent) => p.fairness.find((r) => r.personId === personId && r.statusId === statusId);
const allValid = (s: PlannerState) => s.entries.every((e) => entryProblems(s, e, TODAY).length === 0);
const oneStatusPerDay = (s: PlannerState) => new Set(s.entries.map((e) => `${e.personId}|${e.date}`)).size === s.entries.length;
const entry = (personId: string, date: IsoDate, statusId: string, extra: Partial<CalendarEntry> = {}): CalendarEntry => ({ id: `x-${personId}-${date}-${statusId}`, personId, date, statusId, ruleVersion: 1, ...extra });
const dutyKey = (s: PlannerState) =>
  s.entries
    .filter((e) => DUTIES.includes(e.statusId))
    .map((e) => `${e.date}|${e.statusId}|${e.personId}`)
    .sort();

const ten = () => Array.from({ length: 10 }, (_, i) => person(`p${i}`, i % 2 ? 'lis' : 'overlege', ALL));

describe('oppsettet: referent som lettere oppgave (A-REF-01, A-REF-03)', () => {
  it('pilotens oppsett er gyldig, og standardoppsettet arver det ikke', () => {
    const rules = withReferentTask(makeState().rules);
    expect(validateRules(rules)).toEqual([]);
    expect(rules.statuses.find((s) => s.id === S.referent)!.requiresQualification).toBe(true);
    expect(rules.staffing.find((r) => r.statusId === S.referent)).toEqual(REFERENT_TASK);
    expect(makeState().rules.staffing.some((r) => r.statusId === S.referent)).toBe(false);
    expect(DEFAULT_STATUSES.find((s) => s.id === S.referent)!.requiresQualification).toBe(false);
  });

  it('validerer fordelingsmåten som i databasen', () => {
    const rules = withReferentTask(makeState().rules);
    const behov = (endre: (r: RuleSet['staffing'][number]) => object): RuleSet => ({ ...rules, staffing: rules.staffing.map((r) => (r.statusId === S.referent ? { ...r, ...endre(r) } : r)) as RuleSet['staffing'] });
    expect(validateRules(behov(() => ({ kind: 'annet' })))).toEqual(['Fordelingsmåten for «Referent» må være vakt eller lettere oppgave.']);
    expect(validateRules(behov(() => ({ categoryWeights: { lis: 2 } })))).toEqual(['«Referent» er en lettere oppgave; rollevekter gjelder bare vakter.']);
    const moteGodtarReferent = { ...rules, statuses: rules.statuses.map((s) => (s.id === S.meetingDuty ? { ...s, acceptsDuties: [S.duty1, S.duty2, S.referent] } : s)) };
    expect(validateRules(moteGodtarReferent)).toContain('«Møte» kan bare godta vakter, ikke lettere oppgaver.');
  });

  it('svarene på «Kan du ha vakt denne dagen?» gjelder bare vaktene', () => {
    const rules = withReferentTask(makeState().rules);
    expect(dutyChoices(rules, S.meeting)!.map((c) => c.label)).toEqual(['Ja', 'Bare vakt 2', 'Nei']);
    // Bare kvalifisert for referent: vaktvalget betyr ingenting.
    expect(dutyChoices(rules, S.meeting, { qualifications: [S.referent] })).toBeNull();
  });
});

describe('plassering (A-REF-01–A-REF-03, A-REF-10)', () => {
  it('nøyaktig én referent hver ordinære torsdag, ingen på helligdager eller andre dager, og aldri to statuser samme dag', () => {
    const period = { from: '2027-03-22', to: '2027-05-14' };
    const holidays = thursdays(period.from, period.to).filter((x) => holidayName(x, 'no'));
    expect(holidays).toEqual(['2027-03-25', '2027-05-06']); // Skjærtorsdag og Kristi himmelfartsdag.
    const p = propose(stateWith(ten()), period);
    const refs = ofType(p.state, S.referent, period.from, period.to);
    expect(refs.map((e) => e.date).sort()).toEqual(thursdays(period.from, period.to).filter((x) => !holidays.includes(x)));
    expect(p.uncovered).toEqual([]);
    expect(oneStatusPerDay(p.state)).toBe(true);
    expect(allValid(p.state)).toBe(true);
    // Vaktene er dekket som før.
    expect(ofType(p.state, S.duty1, period.from, period.to)).toHaveLength(eachDay(period.from, period.to).filter((x) => weekdayIndex(x) < 5 && !holidayName(x, 'no')).length);
  });

  it('bare kvalifiserte og aktive får oppgaven; vaktkvalifikasjonen spiller ingen rolle', () => {
    const people = [person('a', 'lis', [S.referent]), person('b', 'lis', [S.duty1, S.duty2]), { ...person('c', 'lis', ALL), active: false }, person('v1', 'lis'), person('v2', 'overlege')];
    const p = propose(stateWith(people));
    expect(new Set(ofType(p.state, S.referent).map((e) => e.personId))).toEqual(new Set(['a']));
    expect(countOf(p.state, 'a')).toBe(8);
  });

  it('en annen status samme dag utelukker referent, også Møte med «Ja», og ingen status overskrives', () => {
    const day = '2027-01-07';
    const entries = [entry('a', day, S.meetingDuty), entry('b', day, S.homeOffice)];
    const s = tasksOnly(stateWith([person('a', 'lis', ALL), person('b', 'lis', ALL), person('c', 'lis', ALL)], entries));
    const p = propose(s, { from: day, to: day });
    expect(ofType(p.state, S.referent, day, day).map((e) => e.personId)).toEqual(['c']);
    expect(p.state.entries.filter((e) => e.date === day && e.personId !== 'c')).toEqual(entries);
    // Er c heller ikke ledig, står referent udekket, med årsaken.
    const busy = tasksOnly(stateWith([person('a', 'lis', ALL), person('b', 'lis', ALL)], entries));
    const q = propose(busy, { from: day, to: day });
    expect(ofType(q.state, S.referent, day, day)).toEqual([]);
    expect(q.uncovered).toEqual([{ date: day, statusId: S.referent, reasons: ['Har en annen oppgave samme dag: Person a.', 'Ikke til stede: Person b.'] }]);
    expect(q.notes.join(' ')).toContain('1 referentoppgave kan ikke dekkes');
  });
});

describe('forventet antall (A-REF-04, A-REF-05), fasit 1–3 i §6.4', () => {
  const day = '2027-01-07';

  it('fasit 1: ti kvalifiserte gir 0,1 hver; to med ferie gir 0 og 0,125; vakt 1 samme dag endrer ikke andelen', () => {
    const p = propose(tasksOnly(stateWith(ten())), { from: day, to: day });
    for (const x of ten()) expect(row(p, x.id)!.target).toBeCloseTo(0.1);
    const s = tasksOnly(stateWith(ten(), [entry('p0', day, S.vacation), entry('p1', day, S.vacation), entry('p2', day, S.duty1, { locked: true })]));
    const q = propose(s, { from: day, to: day });
    expect(row(q, 'p0')?.target ?? 0).toBeCloseTo(0);
    expect(row(q, 'p1')?.target ?? 0).toBeCloseTo(0);
    for (const id of ['p2', 'p3', 'p4', 'p5', 'p6', 'p7', 'p8', 'p9']) expect(row(q, id)!.target).toBeCloseTo(0.125);
    expect(row(q, 'p2')!.eligibleDays).toBe(0);
    expect(ofType(q.state, S.referent, day, day).map((e) => e.personId)).not.toContain('p2');
  });

  it('fasit 1b: administrativt vaktfritak ved Borte gir også referentfritak; Borte uten fritak gjør det ikke', () => {
    const people = [person('a', 'lis', ALL), person('b', 'lis', ALL)];
    const withExempt = propose(tasksOnly(stateWith(people, [entry('a', day, S.away, { exempt: true })])), { from: day, to: day });
    expect(row(withExempt, 'a')?.target ?? 0).toBeCloseTo(0);
    expect(row(withExempt, 'b')!.target).toBeCloseTo(1);
    const without = propose(tasksOnly(stateWith(people, [entry('a', day, S.away)])), { from: day, to: day });
    expect(row(without, 'a')!.target).toBeCloseTo(0.5);
    expect(row(without, 'b')!.target).toBeCloseTo(0.5);
  });

  it('fasit 2: stillingskategori og vaktandel spiller ingen rolle, og 0 % vaktandel kan få oppgaven', () => {
    const s0 = stateWith([person('a', 'overlege', ALL), person('b', 'lis', ALL)]);
    const s = tasksOnly({ ...s0, dutyShares: { a: { ordinary: [{ from: '2000-01-01', percent: 0 }], temporary: [] } } });
    const two = { from: '2027-01-07', to: '2027-01-14' };
    const p = propose(s, two);
    expect(row(p, 'a')!.target).toBeCloseTo(1);
    expect(row(p, 'b')!.target).toBeCloseTo(1);
    expect([countOf(p.state, 'a', two.from, two.to), countOf(p.state, 'b', two.from, two.to)]).toEqual([1, 1]);
  });

  it('fasit 3: ferie fire av ti torsdager gir 3 og 7; hjemmekontor de samme dagene gir 5 og 5', () => {
    const period = { from: '2027-01-04', to: '2027-03-12' };
    const days = thursdays(period.from, period.to);
    expect(days).toHaveLength(10);
    const people = [person('a', 'lis', ALL), person('b', 'lis', ALL)];
    const absent = (statusId: string) => days.slice(0, 4).map((x) => entry('a', x, statusId));
    const ferie = propose(tasksOnly(stateWith(people, absent(S.vacation))), period);
    expect(row(ferie, 'a')!.target).toBeCloseTo(3);
    expect(row(ferie, 'b')!.target).toBeCloseTo(7);
    expect([countOf(ferie.state, 'a', period.from, period.to), countOf(ferie.state, 'b', period.from, period.to)]).toEqual([3, 7]);
    const hjemmekontor = propose(tasksOnly(stateWith(people, absent(S.homeOffice))), period);
    expect(row(hjemmekontor, 'a')!.target).toBeCloseTo(5);
    expect(row(hjemmekontor, 'b')!.target).toBeCloseTo(5);
    expect([countOf(hjemmekontor.state, 'a', period.from, period.to), countOf(hjemmekontor.state, 'b', period.from, period.to)]).toEqual([5, 5]);
    expect(ofType(hjemmekontor.state, S.referent, period.from, period.to).filter((e) => days.slice(0, 4).includes(e.date)).map((e) => e.personId)).toEqual(['b', 'b', 'b', 'b']);
  });
});

describe('rettferdighet over tid (A-REF-06), fasit 4 i §6.4', () => {
  const past = thursdays('2026-09-01', addDays(TODAY, -1)).slice(-10);
  const people = [person('a', 'lis', ALL), person('b', 'lis', ALL)];

  it('A 6 og B 4 tidligere gir A 3 og B 5 av åtte nye', () => {
    expect(past).toHaveLength(10);
    const s = tasksOnly(withHistory(stateWith(people), S.referent, [['a', 6], ['b', 4]], past));
    const p = propose(s);
    expect(row(p, 'a')!.historyTarget).toBeCloseTo(9);
    expect([countOf(p.state, 'a'), countOf(p.state, 'b')]).toEqual([3, 5]);
  });

  it('dager uten registrert referent gir ingen gjeld: fire registrerte (2 og 2) gir 4 og 4', () => {
    const s = tasksOnly(withHistory(stateWith(people), S.referent, [['a', 2], ['b', 2]], past.slice(0, 4)));
    const p = propose(s);
    expect(row(p, 'a')!.historyTarget).toBeCloseTo(6);
    expect([countOf(p.state, 'a'), countOf(p.state, 'b')]).toEqual([4, 4]);
  });

  it('en nyansatt tar ikke igjen noe fra før hen var med', () => {
    const old = withHistory(stateWith(people), S.referent, [['a', 5], ['b', 5]], past);
    const s = tasksOnly({ ...old, people: [...people, person('n', 'lis', ALL)], peopleHistory: [{ effectiveFrom: '2026-01-01', people }], peopleFrom: TODAY });
    const p = propose(s, { from: '2027-01-04', to: '2027-03-05' }); // ni torsdager
    expect(row(p, 'n')!.historyTarget).toBeCloseTo(3);
    const counts = ['a', 'b', 'n'].map((id) => countOf(p.state, id, '2027-01-04', '2027-03-05'));
    expect(counts).toEqual([3, 3, 3]);
  });

  it('en som har sluttet, hindrer ikke utjevningen mellom de andre (#1074): A 5, B 3 og C 1 tidligere gir A 3 og B 5 av åtte nye', () => {
    // Ni tidligere torsdager, forventet 3 hver. C har sluttet. A og B har 8 fra før og skal ha 16 til sammen, 8 hver.
    const three = [...people, person('c', 'lis', ALL)];
    const old = withHistory(stateWith(three), S.referent, [['a', 5], ['b', 3], ['c', 1]], past.slice(0, 9));
    const s = tasksOnly({ ...old, people: three.map((x) => (x.id === 'c' ? { ...x, active: false } : x)), peopleHistory: [{ effectiveFrom: '2026-01-01', people: three }], peopleFrom: TODAY });
    const p = propose(s);
    expect([countOf(p.state, 'a'), countOf(p.state, 'b'), countOf(p.state, 'c')]).toEqual([3, 5, 0]);
  });

  it('spres i tid: ingen får to torsdager på rad når det kan unngås', () => {
    const three = [person('a', 'lis', ALL), person('b', 'lis', ALL), person('c', 'lis', ALL)];
    const p = propose(tasksOnly(stateWith(three)), { from: '2027-01-04', to: '2027-02-12' }); // seks torsdager
    for (const id of ['a', 'b', 'c']) {
      const dates = ofType(p.state, S.referent, '2027-01-04', '2027-02-12').filter((e) => e.personId === id).map((e) => e.date).sort();
      expect(dates).toHaveLength(2);
      expect(diffDays(dates[0]!, dates[1]!)).toBeGreaterThan(7);
    }
  });
});

describe('to trinn: vaktene først (A-REF-07–A-REF-09), fasit 5 i §6.4', () => {
  it('referentoppgavene påvirker ikke vaktfordelingen eller vaktbelastningen', () => {
    const people = [person('l1', 'lis', ALL), person('l2', 'lis', ALL), person('o1', 'overlege', ALL), person('o2', 'overlege', ALL)];
    const without = proposeAllocation({ ...makeState(), people }, 'planner', { ...JAN, mode: 'new' }, TODAY);
    const withRef = propose(stateWith(people));
    expect(ofType(withRef.state, S.referent)).toHaveLength(8);
    expect(withRef.uncovered).toEqual([]);
    expect(dutyKey(withRef.state)).toEqual(dutyKey(without.state));
    expect(withRef.fairness.filter((r) => DUTIES.includes(r.statusId))).toEqual(without.fairness);
    const dutyRows = (s: PlannerState) => workload(s, JAN.from, JAN.to, TODAY).types.filter((t) => t.kind === 'duty');
    expect(dutyRows(withRef.state)).toEqual(dutyRows(without.state));
  });

  it('tidligere referentoppgaver påvirker ikke vaktenes ukedagsmål eller annen vaktstatistikk', () => {
    const people = ['a', 'b', 'c', 'd', 'e'].map((id, i) => person(id, i % 2 ? 'lis' : 'overlege', ALL));
    const days = eachDay('2026-01-05', addDays(TODAY, -1)).filter((x) => weekdayIndex(x) < 5 && !holidayName(x, 'no'));
    // Vakter bakover hos alle; referent bare hos a og b, som da ikke hadde vakt de torsdagene.
    const ids = people.map((p) => p.id);
    const duties = days.flatMap((date, i) => {
      const thu = weekdayIndex(date) === 3;
      const free = thu ? ids.filter((id) => id !== (i % 2 ? 'a' : 'b')) : ids;
      return [entry(free[i % free.length]!, date, S.duty1), entry(free[(i + 2) % free.length]!, date, S.duty2)];
    });
    const referents = days.filter((x) => weekdayIndex(x) === 3).map((date) => entry(days.indexOf(date) % 2 ? 'a' : 'b', date, S.referent));
    const req = { from: '2027-01-04', to: '2027-04-30' };
    const plain = propose(stateWith(people, duties), req);
    const withPast = propose(stateWith(people, [...duties, ...referents]), req);
    expect(dutyKey(withPast.state)).toEqual(dutyKey(plain.state));
    const dutyRows = (s: PlannerState) => workload(s, '2026-09-01', req.to, TODAY).types.filter((t) => t.kind === 'duty');
    expect(dutyRows(withPast.state)).toEqual(dutyRows(plain.state));
  });

  it('fasit 5: blir referent udekket fordi kandidatene har fått vakt, gis vakten til en annen ledig', () => {
    const day = '2027-01-07';
    const people = [person('a', 'lis', ALL), person('b', 'overlege', ALL), person('c', 'lis', DUTIES)];
    for (const mode of ['new', 'repair'] as const) {
      const p = propose(stateWith(people), { from: day, to: day, mode });
      expect(p.uncovered).toEqual([]);
      const on = (statusId: string) => p.state.entries.filter((e) => e.date === day && e.statusId === statusId).map((e) => e.personId);
      expect(on(S.duty1)).toHaveLength(1);
      expect(on(S.duty2)).toHaveLength(1);
      expect(['a', 'b']).toContain(on(S.referent)[0]);
      expect([...on(S.duty1), ...on(S.duty2)]).toContain('c');
      expect(oneStatusPerDay(p.state)).toBe(true);
    }
    // Er C ikke ledig, står referent udekket med årsaken.
    const away = propose(stateWith(people, [entry('c', day, S.vacation)]), { from: day, to: day });
    expect(away.uncovered.map((u) => u.statusId)).toEqual([S.referent]);
    expect(ofType(away.state, S.duty1, day, day)).toHaveLength(1);
    expect(ofType(away.state, S.duty2, day, day)).toHaveLength(1);
  });

  it('omfordelingen bytter ikke ut en vakt som sto fra før i «Fyll hull»', () => {
    const day = '2027-01-07';
    const people = [person('a', 'lis', ALL), person('b', 'overlege', ALL), person('c', 'lis', DUTIES)];
    const s = stateWith(people, [entry('a', day, S.duty1), entry('b', day, S.duty2)]);
    const p = propose(s, { from: day, to: day, mode: 'repair' });
    expect(p.changes).toEqual([]);
    expect(p.uncovered.map((u) => u.statusId)).toEqual([S.referent]);
  });

  it('«Fyll hull»: en åpen referentoppgave viker for en vakt som ellers står udekket', () => {
    const day = '2027-01-07';
    // Bare a kan ha vakt 1; a er referent. b kan ta referent.
    const people = [person('a', 'lis', ALL), person('b', 'lis', [S.referent]), person('o', 'overlege', [S.duty2])];
    const s = stateWith(people, [entry('a', day, S.referent), entry('o', day, S.duty2)]);
    const p = propose(s, { from: day, to: day, mode: 'repair' });
    expect(p.uncovered).toEqual([]);
    expect(ofType(p.state, S.duty1, day, day).map((e) => e.personId)).toEqual(['a']);
    expect(ofType(p.state, S.referent, day, day).map((e) => e.personId)).toEqual(['b']);
  });
});

describe('kladd, låsing, publisering og eksisterende data (A-REF-09, A-REF-13, A-REF-14)', () => {
  const people = [person('a', 'lis', ALL), person('b', 'lis', ALL), person('o1', 'overlege', ALL), person('o2', 'overlege', ALL)];

  it('«Fyll hull» beholder gyldige referentoppgaver, også manuelle, og fyller bare hullene', () => {
    const manual = entry('a', '2027-01-14', S.referent);
    const p = propose(stateWith(people, [manual]), { mode: 'repair' });
    expect(p.state.entries).toContainEqual(manual);
    expect(ofType(p.state, S.referent)).toHaveLength(8);
    // Et nytt forslag på det godtatte endrer ingenting.
    const again = propose(acceptProposal(stateWith(people, [manual]), 'planner', p, TODAY), { mode: 'repair' });
    expect(again.changes).toEqual([]);
  });

  it('låste og publiserte referentoppgaver endres ikke, og publiserte datoer fylles ikke uten tillatelse', () => {
    const locked = entry('a', '2027-01-07', S.referent, { locked: true });
    const p = propose(stateWith(people, [locked]));
    expect(p.state.entries).toContainEqual(locked);
    expect(p.notes).toContain('1 referentoppgave er låst og ikke endret.');
    const published = publishPlan(stateWith(people, [entry('b', '2027-01-14', S.referent)]), 'planner', '2027-01-21');
    const q = propose(published);
    expect(ofType(q.state, S.referent, '2027-01-04', '2027-01-21').map((e) => `${e.date}:${e.personId}`)).toEqual(['2027-01-14:b']);
    expect(q.changes.every((c) => c.date > '2027-01-21')).toBe(true);
  });

  it('en referentoppgave hos en som har fått en annen status etter forslaget, gir en konflikt ved godkjenning', () => {
    const p = propose(stateWith(people));
    const ref = ofType(p.state, S.referent)[0]!;
    const changed = setStatus(stateWith(people), 'planner', d(ref.personId, ref.date, S.homeOffice)).state;
    expect(() => acceptProposal(changed, 'planner', p, TODAY)).toThrow(/endret siden forslaget/);
  });

  it('referent er en planlagt oppgave: vurderingen per plass og forklaringen bruker oppgavens egne tall', () => {
    const s = acceptProposal(stateWith(people), 'planner', propose(stateWith(people)), TODAY);
    const day = '2027-01-07';
    const a = assessSlots(s, { ...JAN, mode: 'repair' }, day, S.referent, TODAY);
    expect(a.slots).toHaveLength(1);
    expect(a.slots[0]!.personId).not.toBeNull();
    // De som har vakt samme dag, er opptatt.
    const onDuty = s.entries.filter((e) => e.date === day && DUTIES.includes(e.statusId)).map((e) => e.personId);
    for (const c of a.slots[0]!.candidates.filter((x) => onDuty.includes(x.personId))) expect(c.verdict).toBe('blocked');
  });

  it('et fagmiljø uten referentbehov får ingen referentoppgaver', () => {
    const p = proposeAllocation({ ...makeState(), people }, 'planner', { ...JAN, mode: 'new' }, TODAY);
    expect(p.tasks).toBeNull();
    expect(ofType(p.state, S.referent)).toEqual([]);
  });
});

describe('vaktbelastning: egen del for referentoppgaver (A-REF-12)', () => {
  it('egen type med faktisk og forventet antall og siste dato, regnet som i fordelingen', () => {
    const people = [person('a', 'lis', ALL), person('b', 'lis', ALL), person('o1', 'overlege', ALL), person('o2', 'overlege', ALL)];
    const p = propose(stateWith(people));
    const w = workload(p.base, JAN.from, JAN.to, TODAY, { proposal: { state: p.state, ...JAN } });
    expect(w.types.map((t) => [t.statusId, t.kind])).toEqual([
      [S.duty1, 'duty'],
      [S.duty2, 'duty'],
      [S.referent, 'task'],
    ]);
    const ref = w.types.find((t) => t.kind === 'task')!;
    expect(ref.rows.reduce((n, r) => n + r.after!.count, 0)).toBe(8);
    for (const r of ref.rows) {
      // Andelen per torsdag er 1 / antall ledige og kvalifiserte uten fritak, uansett vakt samme dag: 8 / 4 = 2.
      expect(r.after!.expected).toBeCloseTo(2);
      const mine = ofType(p.state, S.referent).filter((e) => e.personId === r.personId).map((e) => e.date).sort();
      expect(r.last).toBe(mine.at(-1) ?? null);
    }
    // Uten myndighet over vaktfritak vises ikke forventet antall.
    expect(workload(p.base, JAN.from, JAN.to, TODAY, { proposal: { state: p.state, ...JAN }, exemptionDetails: false }).types.find((t) => t.kind === 'task')!.rows.every((r) => r.after!.expected === null)).toBe(true);
  });
});

describe('ytelse (A-REF-14)', () => {
  it('et helt år med vakter og referent for tolv medarbeidere går raskt', () => {
    const people = Array.from({ length: 12 }, (_, i) => person(`m${i}`, i % 2 ? 'lis' : 'overlege', ALL));
    const started = performance.now();
    const p = propose(stateWith(people), { from: '2027-01-04', to: '2027-12-31' });
    const ms = performance.now() - started;
    expect(p.uncovered).toEqual([]);
    expect(ofType(p.state, S.referent, '2027-01-04', '2027-12-31').length).toBe(thursdays('2027-01-04', '2027-12-31').filter((x) => !holidayName(x, 'no')).length);
    expect(ms).toBeLessThan(30_000);
  });
});
