import { describe, expect, it } from 'vitest';
import '../hjelp';
import { makeState, onlyDuties, person } from '../fixtures';
import { STATUS_IDS as S } from '@delt/personal/catalog';
import { assessSlots, proposeAllocation } from '@delt/personal/allocation/proposal';
import type { AllocationRequest } from '@delt/personal/allocation/model';
import type { CalendarEntry, IsoDate, PlannerState, StaffingRequirement } from '@delt/personal/types';

/**
 * Motorens vurdering av vaktene som ikke er plasser (A-FKL-03, kontrollfunn
 * på PR #678). Vinduet «Vis vurdering» er tatt bort fra appen (#672), men
 * vurderingen står i motoren for etterprøvbarheten: årsaken skal følge de
 * samme reglene som fordelingen, så en åpen
 * vakt som fordelingen fjerner eller lar stå, ikke beskrives som låst eller
 * publisert. Hvert tilfelle prøves også mot det et nytt forslag faktisk gjør
 * med vakten. Syntetiske medarbeidere.
 */

const TODAY = '2026-12-01';
/** En mandag i januar, uten helligdag. */
const DAG: IsoDate = '2027-01-04';
const REQ: AllocationRequest = { from: DAG, to: DAG, mode: 'repair' };

const vakt = (personId: string, extra: Partial<CalendarEntry> = {}): CalendarEntry => ({ id: `${personId}-${DAG}`, personId, date: DAG, statusId: S.duty1, ruleVersion: 1, ...extra });

/**
 * Tre medarbeidere kvalifisert for vakt 1; bare vakt 1 har behov, `antall`
 * per hverdag. Med mer enn én kan flere ha vakten samme dag.
 */
function kalender(entries: CalendarEntry[], antall = 1, ekstra: Partial<PlannerState> = {}): PlannerState {
  const s = onlyDuties({ ...makeState(), people: [person('a', 'lis'), person('b', 'lis'), person('c', 'overlege')] }, [S.duty1]);
  const staffing = s.rules.staffing.map((r) => (r.statusId === S.duty1 ? { ...r, perWeekday: [antall, antall, antall, antall, antall, 0, 0] as StaffingRequirement['perWeekday'] } : r));
  const statuses = s.rules.statuses.map((x) => (x.id === S.duty1 ? { ...x, uniquePerDay: false } : x));
  return { ...s, rules: { ...s.rules, staffing, statuses }, entries, ...ekstra };
}

const andre = (s: PlannerState, req: AllocationRequest = REQ) => assessSlots(s, req, DAG, S.duty1, TODAY).others;
/** Det et nytt forslag gjør med `personId` sin vakt den dagen: fjerner/erstatter den, eller lar den stå. */
const forslagetsEndring = (s: PlannerState, personId: string, req: AllocationRequest = REQ) =>
  proposeAllocation(s, 'planner', req, TODAY).changes.find((c) => c.before?.personId === personId)?.kind ?? 'ingen';

describe('årsaken for vakter som ikke er plasser (A-FKL-03)', () => {
  it('en åpen vakt der kvalifikasjonen er trukket tilbake, bryter reglene og fjernes, og plassen vurderes på nytt', () => {
    const s = kalender([vakt('a')]);
    // Med kvalifikasjonen er vakten en vanlig plass.
    expect(assessSlots(s, REQ, DAG, S.duty1, TODAY)).toMatchObject({ slots: [{ personId: 'a' }], others: [] });

    const uten = { ...s, people: s.people.map((p) => (p.id === 'a' ? { ...p, qualifications: [] } : p)) };
    const v = assessSlots(uten, REQ, DAG, S.duty1, TODAY);
    expect(v.slots.map((x) => x.personId)).toEqual([null]);
    expect(v.slots[0]!.candidates.find((c) => c.personId === 'a')).toMatchObject({ verdict: 'blocked' });
    expect(v.others).toEqual([{ personId: 'a', reason: 'invalid', problem: expect.stringMatching(/kvalifi/i) }]);
    // Og forslaget gjør det vurderingen sier: vakten erstattes av en kvalifisert medarbeider.
    const forslag = proposeAllocation(uten, 'planner', REQ, TODAY);
    expect(forslag.changes).toEqual([expect.objectContaining({ kind: 'replace', before: expect.objectContaining({ personId: 'a' }), after: expect.objectContaining({ personId: expect.not.stringMatching(/^a$/) }) })]);
  });

  it('når bemanningsbehovet senkes fra to til én, er de åpne vaktene over behovet, ikke publiserte, og forslaget lar dem stå', () => {
    const s = kalender([vakt('a'), vakt('b')], 2);
    expect(assessSlots(s, REQ, DAG, S.duty1, TODAY)).toMatchObject({ slots: [{ personId: 'a' }, { personId: 'b' }], others: [] });

    // Dagen er over grensen: fordelingen lager ingen plass og lar begge stå (`buildProblem`).
    const senket = kalender([vakt('a'), vakt('b')], 1);
    expect(assessSlots(senket, REQ, DAG, S.duty1, TODAY)).toEqual({
      slots: [],
      others: [
        { personId: 'a', reason: 'surplus' },
        { personId: 'b', reason: 'surplus' },
      ],
    });
    expect([forslagetsEndring(senket, 'a'), forslagetsEndring(senket, 'b')]).toEqual(['ingen', 'ingen']);

    // Med en låst vakt i tillegg er den låst og de åpne over behovet.
    const medLaas = kalender([vakt('a'), vakt('b'), vakt('c', { locked: true })], 1);
    expect(andre(medLaas)).toEqual([
      { personId: 'a', reason: 'surplus' },
      { personId: 'b', reason: 'surplus' },
      { personId: 'c', reason: 'locked' },
    ]);
  });

  it('låste og publiserte vakter er fortsatt beskyttet; med tillatelse er den publiserte en plass', () => {
    const laast = kalender([vakt('a', { locked: true })]);
    expect(andre(laast)).toEqual([{ personId: 'a', reason: 'locked' }]);
    expect(forslagetsEndring(laast, 'a')).toBe('ingen');

    const publisert = kalender([vakt('a')], 1, { publishedThrough: DAG });
    expect(andre(publisert)).toEqual([{ personId: 'a', reason: 'published' }]);
    expect(forslagetsEndring(publisert, 'a')).toBe('ingen');
    const tillatt = { ...REQ, allowPublished: true };
    expect(assessSlots(publisert, tillatt, DAG, S.duty1, TODAY)).toMatchObject({ slots: [{ personId: 'a' }], others: [] });

    // En låst vakt som bryter reglene, står fortsatt fast: låsen går foran.
    const laastUgyldig = { ...laast, people: laast.people.map((p) => (p.id === 'a' ? { ...p, qualifications: [] } : p)) };
    expect(andre(laastUgyldig)).toEqual([{ personId: 'a', reason: 'locked' }]);
    expect(forslagetsEndring(laastUgyldig, 'a')).toBe('ingen');
  });

  it('en publisert vakt der kvalifikasjonen er trukket tilbake, er publisert, ikke en vakt fordelingen fjerner', () => {
    const s = kalender([vakt('a')], 1, { publishedThrough: DAG });
    const uten = { ...s, people: s.people.map((p) => (p.id === 'a' ? { ...p, qualifications: [] } : p)) };
    expect(andre(uten)).toEqual([{ personId: 'a', reason: 'published' }]);
    expect(forslagetsEndring(uten, 'a')).toBe('ingen');
  });
});
