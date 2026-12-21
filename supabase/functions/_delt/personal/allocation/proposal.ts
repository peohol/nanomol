import { DomainError, newId } from '../commands.ts';
import { formatDateNo, isIsoDate, todayIn } from '../dates.ts';
import { assertCan, calendarView, seesExemptionDetails, withoutExemption } from '../permissions.ts';
import { displacedByDuty, displacedNote, entriesAt, personById, rulesForDate, statusIndex, type Violation } from '../rules.ts';
import type { CalendarEntry, IsoDate, PlannerState, Role } from '../types.ts';
import { type Breakdown } from './cost.ts';
import { windowLength } from './expected.ts';
import { allocatedTypes, allocationBlockers, buildProblem, HISTORY_WINDOW, inputRange, isOpen, isProtectedPublished, PERIOD_WINDOW, type AllocationRequest, type Problem } from './model.ts';
import { solutionFor, solve, type Delta, type Solution } from './search.ts';

/**
 * Forslag, godkjenning og publisering er atskilte tilstander:
 *
 * - `proposeAllocation` lager et forslag. Ingenting lagres.
 * - `acceptProposal` lagrer forslaget i kalenderen (godkjent, ikke publisert),
 *   som én endring som kan angres. Et forslag laget før en senere endring i
 *   noe det bygger på, avvises.
 * - `publishPlan` publiserer vaktplanen til og med en dato.
 *
 * Publisering gjelder datoer. Uten uttrykkelig tillatelse endrer fordelingen
 * ingenting på publiserte datoer, heller ikke ledige plasser. Med tillatelse
 * er endringene der en endring av den publiserte planen, og forslaget sier
 * hvilke det gjelder.
 */

export type ChangeKind = 'add' | 'replace' | 'remove';

export interface ProposalChange {
  kind: ChangeKind;
  date: IsoDate;
  statusId: string;
  /** Tildelingen som tas bort. */
  before?: CalendarEntry;
  /** Den nye tildelingen. */
  after?: CalendarEntry;
  /** Statusene med vaktvalg som den nye tildelingen erstatter (Møte, #878, #1117); vakten har dem i merknaden. */
  displaces?: CalendarEntry[];
  /** Hvorfor endringen gjøres. */
  reason: string;
  /** Plassen i forslaget (for forklaring). */
  slot?: number;
  /** Gjelder endringen en publisert dato (bare mulig med tillatelse)? */
  published: boolean;
}

export interface UncoveredSlot {
  date: IsoDate;
  statusId: string;
  /** Hvorfor ingen kan ta plassen, gruppert etter årsak. */
  reasons: string[];
}

export interface FairnessRow {
  personId: string;
  statusId: string;
  /** Antall i perioden (også vakter som ikke endres). */
  count: number;
  /** Forventet antall i perioden etter rollevekt og mulige dager. */
  target: number;
  /** Antall og forventet over tidshorisonten for historisk utjevning, med tidligere vakter. */
  historyCount: number;
  historyTarget: number;
  /**
   * Målet for antall over tidshorisonten etter taket på ekstra utjevning i én
   * plan (`catchUpLimit`). Taket begrenser ønsket kompensasjon i
   * kostnadsfunksjonen; dekning, låste og publiserte vakter og
   * tilgjengelighet går foran, så det faktiske antallet kan bli høyere.
   */
  historyGoal: number;
  historyDays: number;
  /** Dager i perioden personen kunne hatt vakttypen. */
  eligibleDays: number;
}

/**
 * Medarbeidere som får minst én vakt mer enn målet for utjevning
 * (`FairnessRow.historyGoal`), fordi dekning og andre harde forhold går
 * foran. Avhenger av vaktfritak, så det vises bare med `seesExemptionDetails`.
 */
export function aboveCatchUpGoal(p: Pick<Proposal, 'fairness'>): FairnessRow[] {
  return p.fairness.filter((r) => r.historyCount - r.historyGoal >= 1 - 1e-9);
}

/**
 * Forslaget slik motoren lager det. Serverintern: `base`, `fingerprint`,
 * `problem` og `solution` inneholder hele kalenderen med administrativt
 * vaktfritak og brukes bare til foreldelseskontroll, godkjenning og
 * forklaring på serveren. Klienten får `proposalView`.
 */
export interface Proposal {
  request: AllocationRequest;
  base: PlannerState;
  today: IsoDate;
  fingerprint: string;
  /** Kalenderen slik den blir hvis forslaget godtas. */
  state: PlannerState;
  changes: ProposalChange[];
  uncovered: UncoveredSlot[];
  fairness: FairnessRow[];
  score: Delta;
  /** Kompromisser og begrensninger brukeren bør vite om. Avhenger ikke av vaktfritak. */
  notes: string[];
  /**
   * De samme notatene med medarbeiderne som henvisninger (`personRef`), ikke
   * navn. Det er dem som lagres med forslaget: navnet slås opp når de vises
   * (`resolvePersonRefs`), så det ikke blir stående når kontoen slettes (B9).
   */
  noteTemplates: string[];
  /** Om søket endte i et lokalt optimum, og teksten om det. Avhenger av kostnaden, og dermed av vaktfritak. */
  localOptimum: boolean;
  searchNote: string;
  /** Vaktene (trinn 1). */
  problem: Problem;
  solution: Solution;
  /** De lettere oppgavene (trinn 2, §6.4), eller null når fagmiljøet ikke har noen. */
  tasks: Pick<Proposal, 'problem' | 'solution'> | null;
}

/**
 * Alt et forslag bygger på: regler og medarbeidere med historikk,
 * vaktandeler, publisering, og alle registreringer (vakter, fravær og annet) i dagene
 * beregningen leser, det vil si historikkvinduene, perioden og
 * avstandsmarginen etter perioden. Endres noe av dette, er forslaget foreldet.
 */
export function proposalFingerprint(state: PlannerState, request: AllocationRequest, today: IsoDate): string {
  const range = inputRange(state, request, today);
  const entries = state.entries.filter((e) => e.date >= range.from && e.date <= range.to).sort((a, b) => a.id.localeCompare(b.id));
  return JSON.stringify([state.rules, state.ruleVersions, state.peopleFrom, state.people, state.peopleHistory, state.dutyShares, state.publishedThrough ?? null, entries]);
}

export const PUBLISHED_WITHOUT_PERMISSION = 'Forslaget endrer publisert vaktplan uten tillatelse. Ingenting er lagret.';

/**
 * Den nye tildelingen. Har personen statuser med vaktvalg den dagen som ikke
 * kan stå sammen med vakten (Møte, #878), erstatter vakten alle og får dem i
 * merknaden («Undervisning 09:00–10:00 · Møte 12:00–14:00», #1117). De som
 * kan stå sammen med vakten (#1028), står urørt.
 */
function newEntry(state: PlannerState, personId: string, date: IsoDate, statusId: string, today: IsoDate): { after: CalendarEntry; displaces?: CalendarEntry[] } {
  const rules = rulesForDate(state, date, today);
  const displaces = entriesAt(state, personId, date, today).filter((e) => displacedByDuty(state, e, statusId, today));
  const after: CalendarEntry = { id: newId('e'), personId, date, statusId, ruleVersion: rules.version, ...(displaces.length ? { note: displacedNote(state, displaces, today) } : {}) };
  return { after, ...(displaces.length ? { displaces } : {}) };
}

/**
 * Utfør endringene på en tilstand, og kontroller hver nye tildeling med
 * regelmotoren mot resultatet. Brukes både når forslaget lages og når det
 * godtas, så det som lagres alltid er kontrollert mot gjeldende kalender.
 */
function applyChanges(state: PlannerState, request: AllocationRequest, changes: readonly Pick<ProposalChange, 'date' | 'before' | 'after' | 'displaces'>[], today: IsoDate): PlannerState {
  if (changes.some((c) => isProtectedPublished(state, c.date, request))) throw new DomainError(PUBLISHED_WITHOUT_PERMISSION);
  const removed = new Set(changes.flatMap((c) => [c.before?.id, ...(c.displaces ?? []).map((e) => e.id)].filter((id): id is string => !!id)));
  const added = changes.flatMap((c) => (c.after ? [c.after] : []));
  let next: PlannerState = { ...state, entries: state.entries.filter((e) => !removed.has(e.id)) };
  for (const e of added) {
    const problems = allocationBlockers(next, { personId: e.personId, date: e.date, statusId: e.statusId }, today);
    if (problems.length) throw new DomainError(`Forslaget kan ikke lagres: ${formatDateNo(e.date)}: ${problems.map((v) => v.message).join(' ')}`);
    next = { ...next, entries: [...next.entries, e] };
  }
  return removed.size || added.length ? next : state;
}

const name = (state: PlannerState, id: string) => personById(state, id)?.name ?? 'Ukjent';

/** En henvisning til en medarbeider i et notat som lagres (`Proposal.noteTemplates`). */
export const personRef = (id: string) => `{{person:${id}}}`;
const PERSON_REF = /\{\{person:([^{}]+)\}\}/g;

/** Notatet med navnene til medarbeiderne det viser til; en ukjent medarbeider blir «Ukjent». */
export const resolvePersonRefs = (note: string, nameOf: (id: string) => string | undefined): string =>
  note.replace(PERSON_REF, (_, id: string) => nameOf(id) ?? 'Ukjent');

/** Kort årsak til at en person ikke kan ta en plass, gruppert for oversikt. */
function reasonGroup(v: Violation, state: PlannerState, date: IsoDate, today: IsoDate): string | null {
  switch (v.code) {
    case 'occupied': {
      const other = v.entryId ? state.entries.find((e) => e.id === v.entryId) : undefined;
      const def = other ? statusIndex(rulesForDate(state, date, today)).get(other.statusId) : undefined;
      return def && !def.present ? 'Ikke til stede' : 'Har en annen oppgave samme dag';
    }
    case 'notQualified':
      return 'Ikke kvalifisert';
    case 'notWorkday':
      return 'Ikke en arbeidsdag';
    case 'noDutyShare':
      return 'Vaktandel 0 %';
    case 'inactivePerson':
    case 'unknownPerson':
      return null;
    default:
      return v.message;
  }
}

/** Hvorfor hver medarbeider kan eller ikke kan ta en plass. */
export interface CandidateExplanation {
  personId: string;
  name: string;
  verdict: 'chosen' | 'possible' | 'busy' | 'blocked';
  /** For `possible`: hvor mye dårligere forslaget blir med denne personen (lavere er bedre), med ledd. */
  delta?: number;
  breakdown?: Breakdown;
  reason?: string;
  /** Årsaken gruppert (f.eks. «Ikke kvalifisert»), for oversikt over udekkede plasser. */
  group?: string;
}

/**
 * Vurderingen av hver medarbeider for en plass. Med `detailed: false` (roller
 * uten `seesExemptionDetails`) er tallene og rekkefølgen etter dem utelatt,
 * fordi de bygger på forventet antall og dermed på vaktfritak.
 */
export function explainSlot(p: Pick<Proposal, 'problem' | 'solution'>, slotIndex: number, { detailed = true }: { detailed?: boolean } = {}): CandidateExplanation[] {
  const { problem: pr, solution: sol } = p;
  const slot = pr.slots[slotIndex]!;
  const statusId = pr.types[slot.type]!;
  const cur = sol.person[slotIndex]!;
  const out: CandidateExplanation[] = [];
  pr.people.forEach((person, i) => {
    const base = { personId: person.id, name: person.name };
    if (i === cur) return out.push({ ...base, verdict: 'chosen' });
    if (!slot.candidates.includes(i)) {
      const v = allocationBlockers(pr.cleared, { personId: person.id, date: slot.date, statusId }, pr.today)[0];
      if (!v) return;
      const group = reasonGroup(v, pr.cleared, slot.date, pr.today);
      if (group === null) return;
      return out.push({ ...base, verdict: 'blocked', reason: v.message, group });
    }
    if (!sol.feasible([[slotIndex, i]])) {
      const other = pr.slotsByDay.get(slot.day)!.find((s) => sol.person[s] === i);
      const otherName = other !== undefined ? statusIndex(pr.base.rules).get(pr.types[pr.slots[other]!.type]!)?.name : undefined;
      return out.push({ ...base, verdict: 'busy', reason: otherName ? `Har ${otherName.toLowerCase()} samme dag.` : 'Opptatt samme dag.' });
    }
    if (!detailed) return out.push({ ...base, verdict: 'possible' });
    const d = sol.delta([[slotIndex, i]]);
    out.push({ ...base, verdict: 'possible', delta: d.cost, breakdown: d.breakdown });
  });
  const order = { chosen: 0, possible: 1, busy: 2, blocked: 3 };
  return out.sort((a, b) => order[a.verdict] - order[b.verdict] || (a.delta ?? 0) - (b.delta ?? 0) || a.name.localeCompare(b.name, 'nb'));
}

/** Vurderingen av én plass i planen slik den står: den som har den (eller ingen), og hver medarbeider. */
export interface SlotAssessment {
  personId: string | null;
  /** Plassen trengs, men det er ikke plass til en til (`Slot.blocked`). */
  blocked?: string;
  candidates: CandidateExplanation[];
}

/**
 * Hvorfor en vakt av typen den dagen ikke er en plass fordelingen vurderer,
 * etter de samme reglene som `buildProblem`:
 *
 * - `locked`: låst, og fordelingen endrer den aldri.
 * - `published`: på en publisert dato, og fordelingen endrer den ikke uten tillatelse.
 * - `invalid`: åpen, men bryter reglene nå; fordelingen fjerner eller erstatter den.
 * - `surplus`: åpen og gyldig, men utover bemanningsbehovet (eller grensen);
 *   fordelingen lar den stå, men den er ikke beskyttet.
 */
export type UnassessedReason = 'locked' | 'published' | 'invalid' | 'surplus';

export interface UnassessedEntry {
  personId: string;
  reason: UnassessedReason;
  /** Regelbruddet, for `invalid`. */
  problem?: string;
}

/** Vakttypen den dagen: plassene fordelingen vurderer, og de andre vaktene med årsaken. */
export interface DayAssessment {
  slots: SlotAssessment[];
  others: UnassessedEntry[];
}

/**
 * Hver plass av vakttypen den dagen, vurdert i planen slik den står, også når
 * den er justert for hånd: uten søket, med den som har vakten nå som valgt
 * (`solutionFor`). Plassene er de fordelingen kan endre etter `request`; de
 * andre vaktene av typen den dagen står i `others`, med årsaken.
 */
export function assessSlots(
  state: PlannerState,
  request: AllocationRequest,
  date: IsoDate,
  statusId: string,
  today: IsoDate = todayIn(state.unit.timeZone),
  { detailed = true }: { detailed?: boolean } = {},
): DayAssessment {
  const kind = allocatedTypes(state, 'task').some((r) => r.statusId === statusId) ? 'task' : 'duty';
  const problem = buildProblem(state, request, today, kind);
  const solution = solutionFor(problem);
  const type = problem.types.indexOf(statusId);
  const daySlots = problem.slots.filter((s) => s.date === date && s.type === type);
  const slots = daySlots.map((s): SlotAssessment => {
    const p = solution.person[s.index]!;
    return {
      personId: p >= 0 ? problem.people[p]!.id : null,
      ...(s.blocked ? { blocked: s.blocked } : {}),
      candidates: explainSlot({ problem, solution }, s.index, { detailed }),
    };
  });
  const holders = new Set(daySlots.flatMap((s) => (s.incumbent ? [s.incumbent.id] : [])));
  const invalid = new Map(problem.invalid.map((x) => [x.entry.id, x.problems]));
  const published = isProtectedPublished(state, date, request);
  const others = state.entries
    .filter((e) => e.date === date && e.statusId === statusId && !holders.has(e.id))
    .map((e): UnassessedEntry => {
      const problems = invalid.get(e.id);
      if (problems) return { personId: e.personId, reason: 'invalid', ...(problems[0] ? { problem: problems[0].message } : {}) };
      return { personId: e.personId, reason: e.locked ? 'locked' : published ? 'published' : 'surplus' };
    });
  return { slots, others };
}

function uncoveredReasons(p: Pick<Proposal, 'problem' | 'solution'>, slotIndex: number): string[] {
  const blocked = p.problem.slots[slotIndex]!.blocked;
  if (blocked) return [blocked];
  const groups = new Map<string, string[]>();
  for (const c of explainSlot(p, slotIndex)) {
    if (c.verdict !== 'busy' && c.verdict !== 'blocked') continue;
    const key = (c.group ?? c.reason ?? '').replace(/\.$/, '');
    groups.set(key, [...(groups.get(key) ?? []), c.name]);
  }
  // Gjelder årsaken alle (f.eks. helg), er det klarere å si det enn å ramse opp navnene.
  return [...groups].map(([reason, names]) => `${reason}: ${names.length === p.problem.people.length && names.length > 1 ? 'alle medarbeidere' : names.join(', ')}.`);
}

/**
 * Ett trinn i fordelingen (docs/personal.md §6.4): vaktene, eller de lettere
 * oppgavene, som fordeles blant dem som er ledige etter vaktene.
 */
interface Stage {
  problem: Problem;
  solution: Solution;
  localOptimum: boolean;
  cutDays: number;
}

function solveStage(problem: Problem): Stage {
  const { solution, localOptimum, cutDays } = solve(problem);
  return { problem, solution, localOptimum, cutDays };
}

type DraftChange = Omit<ProposalChange, 'published'>;

interface StagePlan {
  changes: DraftChange[];
  uncovered: UncoveredSlot[];
}

/** Endringene i ett trinn, mot trinnets kalender (`problem.base`): ugyldige tildelinger som fjernes, og plasser som får ny person. */
function stageChanges(stage: Stage): StagePlan {
  const { problem: pr, solution: sol } = stage;
  const { base: state, today } = pr;
  const noun = pr.kind === 'task' ? 'oppgaven' : 'vakten';
  const invalidLeft = [...pr.invalid];
  const changes: DraftChange[] = [];
  const uncovered: UncoveredSlot[] = [];
  for (const slot of pr.slots) {
    const statusId = pr.types[slot.type]!;
    const p = sol.person[slot.index]!;
    const inc = slot.incumbent;
    if (p < 0) uncovered.push({ date: slot.date, statusId, reasons: uncoveredReasons(stage, slot.index) });
    if (!sol.isChange(slot.index, p)) continue;
    const added = p >= 0 ? newEntry(state, pr.people[p]!.id, slot.date, statusId, today) : undefined;
    const after = added?.after;
    const displaces = added?.displaces ? { displaces: added.displaces } : {};
    if (inc) {
      changes.push(
        after
          ? { kind: 'replace', date: slot.date, statusId, before: inc, after, ...displaces, slot: slot.index, reason: `${name(state, after.personId)} i stedet for ${name(state, inc.personId)}.` }
          : { kind: 'remove', date: slot.date, statusId, before: inc, slot: slot.index, reason: 'Fjernet.' },
      );
      continue;
    }
    const k = invalidLeft.findIndex((x) => x.entry.date === slot.date && x.entry.statusId === statusId);
    const replaced = k >= 0 ? invalidLeft.splice(k, 1)[0] : undefined;
    if (replaced) {
      changes.push({ kind: 'replace', date: slot.date, statusId, before: replaced.entry, ...(after ? { after, ...displaces } : {}), slot: slot.index, reason: `${name(state, replaced.entry.personId)} kan ikke ha ${noun}: ${replaced.problems[0]!.message}` });
    } else if (after) {
      changes.push({ kind: 'add', date: slot.date, statusId, after, ...displaces, slot: slot.index, reason: 'Ledig plass fylt.' });
    }
  }
  for (const x of invalidLeft) {
    changes.push({ kind: 'remove', date: x.entry.date, statusId: x.entry.statusId, before: x.entry, reason: `${name(state, x.entry.personId)} kan ikke ha ${noun}: ${x.problems[0]!.message}` });
  }
  return { changes, uncovered };
}

const withoutEntries = (state: PlannerState, entries: readonly CalendarEntry[]): PlannerState => {
  if (!entries.length) return state;
  const ids = new Set(entries.map((e) => e.id));
  return { ...state, entries: state.entries.filter((e) => !ids.has(e.id)) };
};

/**
 * Trinn 1: vaktene, med dagens algoritme. De åpne lettere oppgavene i
 * perioden (`released`) tas ut før vaktene fordeles:
 *
 * - i `new` alle, så vaktene fordeles som om oppgavene ikke sto der;
 * - i `repair` bare på dager der en vakt ellers står udekket, og bare når det
 *   gir bedre vaktdekning (vaktdekningen går foran, §6.4).
 *
 * De tas med igjen i trinn 2, der de beholdes når de fortsatt er gyldige.
 */
function planDuties(state: PlannerState, request: AllocationRequest, today: IsoDate): { duty: Stage; released: CalendarEntry[] } {
  const taskIds = new Set(allocatedTypes(state, 'task').map((r) => r.statusId));
  const start = request.from < today ? today : request.from;
  const openTasks = taskIds.size ? state.entries.filter((e) => isOpen(state, e, request, start, taskIds)) : [];
  const without = (released: CalendarEntry[]) => ({ duty: solveStage(buildProblem(withoutEntries(state, released), request, today)), released });
  if (request.mode === 'new') return without(openTasks);
  const first = without([]);
  const { problem: pr, solution: sol } = first.duty;
  const gapDates = new Set(pr.slots.filter((s) => !s.blocked && sol.person[s.index]! < 0).map((s) => s.date));
  const release = openTasks.filter((e) => gapDates.has(e.date));
  if (!release.length) return first;
  const second = without(release);
  return second.duty.solution.score().uncovered < sol.score().uncovered ? second : first;
}

/** En vakt som er gitt til en annen, så den som skulle hatt den, kan få en lettere oppgave. */
interface Swap {
  date: IsoDate;
  dutyId: string;
  taskId: string;
  /** Den som blir ledig for oppgaven. */
  freed: string;
  /** Den som får vakten i stedet. */
  replacement: string;
}

/**
 * Den enkle omfordelingen (§6.4): står en lettere oppgave udekket, og en som
 * har fått en vakt samme dag ellers kunne tatt den, gis vakten til en annen
 * ledig og kvalifisert medarbeider. Bare når vaktdekningen ikke går ned, en
 * vakt som sto fra før ikke byttes ut i `repair`, og vaktplanen blir høyst
 * `historyFairness + periodFairness` dårligere. Endrer `duty.solution`.
 */
function freeForTasks(duty: Stage, task: Stage): Swap[] {
  const { problem: dpr, solution: dsol } = duty;
  const { problem: tpr, solution: tsol } = task;
  const tolerance = dpr.settings.historyFairness + dpr.settings.periodFairness + 1e-9;
  const swaps: Swap[] = [];
  for (const ts of tpr.slots) {
    if (ts.blocked || tsol.person[ts.index]! >= 0) continue;
    const taskId = tpr.types[ts.type]!;
    const othersThatDay = (state: PlannerState, personId: string) => state.entries.filter((e) => e.personId === personId && e.date === ts.date);
    let best: { change: [number, number]; cost: number; swap: Swap } | null = null;
    for (const ds of dpr.slotsByDay.get(ts.day) ?? []) {
      const x = dsol.person[ds]!;
      if (x < 0 || (dpr.request.mode === 'repair' && !dsol.isChange(ds, x))) continue;
      const freed = dpr.people[x]!.id;
      // Vakten er det eneste hen har den dagen, og uten den kan hen ta oppgaven.
      if (othersThatDay(dpr.cleared, freed).length) continue;
      const own = othersThatDay(tpr.cleared, freed);
      if (allocationBlockers(withoutEntries(tpr.cleared, own), { personId: freed, date: ts.date, statusId: taskId }, tpr.today).length) continue;
      for (const y of dpr.slots[ds]!.candidates) {
        if (y === x || !dsol.feasible([[ds, y]])) continue;
        const d = dsol.delta([[ds, y]]);
        if (d.uncovered > 0 || d.cost > tolerance || (best && d.cost >= best.cost)) continue;
        best = { change: [ds, y], cost: d.cost, swap: { date: ts.date, dutyId: dpr.types[dpr.slots[ds]!.type]!, taskId, freed, replacement: dpr.people[y]!.id } };
      }
    }
    if (!best) continue;
    dsol.apply([best.change]);
    swaps.push(best.swap);
  }
  return swaps;
}

interface Plan {
  duty: Stage;
  task: Stage | null;
  dutyPlan: StagePlan;
  taskPlan: StagePlan | null;
  swaps: Swap[];
}

/**
 * Fordelingen i to trinn (§6.4): vaktene, så de lettere oppgavene blant dem
 * som er ledige etter vaktene, med den enkle omfordelingen når en oppgave
 * ellers står udekket. Oppgavene inngår ikke i noe av det som regnes for
 * vaktene.
 */
function planAllocation(state: PlannerState, request: AllocationRequest, today: IsoDate): Plan {
  const { duty, released } = planDuties(state, request, today);
  let dutyPlan = stageChanges(duty);
  if (!allocatedTypes(state, 'task').length) return { duty, task: null, dutyPlan, taskPlan: null, swaps: [] };
  const taskStage = () => {
    const afterDuties = applyChanges(duty.problem.base, request, dutyPlan.changes, today);
    return solveStage(buildProblem({ ...afterDuties, entries: [...afterDuties.entries, ...released] }, request, today, 'task'));
  };
  let task = taskStage();
  const swaps = freeForTasks(duty, task);
  if (swaps.length) {
    dutyPlan = stageChanges(duty);
    task = taskStage();
  }
  return { duty, task, dutyPlan, taskPlan: stageChanges(task), swaps };
}

/** Fordeling per person og type i ett trinn. */
function fairnessRows({ problem: pr, solution: sol }: Stage): FairnessRow[] {
  const rows: FairnessRow[] = [];
  const hw = pr.windows[HISTORY_WINDOW]!;
  const period = pr.windows[PERIOD_WINDOW]!;
  pr.people.forEach((person, i) => {
    const shifts = [...pr.fixed[i]!, ...pr.slots.filter((s) => sol.person[s.index] === i).map((s) => ({ day: s.day, type: s.type }))];
    pr.types.forEach((statusId, t) => {
      const inWin = (w: { start: number; end: number }) => shifts.filter((s) => s.type === t && s.day >= w.start && s.day <= w.end).length;
      const row: FairnessRow = {
        personId: person.id,
        statusId,
        count: inWin(period),
        target: pr.targets[PERIOD_WINDOW]![t]![i]!,
        historyCount: inWin(hw),
        historyTarget: pr.targets[HISTORY_WINDOW]![t]![i]!,
        historyGoal: pr.historyGoals[t]![i]!,
        historyDays: windowLength(hw),
        eligibleDays: pr.eligibleInPeriod[i]![t]!,
      };
      if (row.count || row.target > 0.05 || row.historyCount) rows.push(row);
    });
  });
  return rows;
}

/** «1 referentoppgave», «2 referentoppgaver»: de lettere oppgavene omtales etter navnet, med «oppgave» når det er flere typer. */
function taskCount(pr: Problem, n: number): string {
  const only = pr.types.length === 1 ? statusIndex(pr.base.rules).get(pr.types[0]!)?.name.toLowerCase() : undefined;
  return `${n} ${only ?? ''}oppgave${n === 1 ? '' : 'r'}`;
}

export function proposeAllocation(state: PlannerState, role: Role, request: AllocationRequest, today: IsoDate = todayIn(state.unit.timeZone)): Proposal {
  assertCan(role, 'editCalendar');
  const plan = planAllocation(state, request, today);
  const { duty, task } = plan;
  const pr = duty.problem;
  const stages = task ? [duty, task] : [duty];
  const statuses = statusIndex(state.rules);
  const statusName = (id: string) => statuses.get(id)?.name ?? id;
  const typeOrder = stages.flatMap((s) => s.problem.types);
  const byDateAndType = (a: { date: IsoDate; statusId: string }, b: { date: IsoDate; statusId: string }) => a.date.localeCompare(b.date) || typeOrder.indexOf(a.statusId) - typeOrder.indexOf(b.statusId);

  const isPublished = (date: IsoDate) => !!state.publishedThrough && date <= state.publishedThrough;
  const changes: ProposalChange[] = [...plan.dutyPlan.changes, ...(plan.taskPlan?.changes ?? [])].map((c) => ({ ...c, published: isPublished(c.date) })).sort(byDateAndType);
  const uncovered = [...plan.dutyPlan.uncovered, ...(plan.taskPlan?.uncovered ?? [])].sort(byDateAndType);
  const fairness = stages.flatMap(fairnessRows);
  const cutDays = stages.reduce((n, s) => n + s.cutDays, 0);

  const notes: string[] = [];
  if (request.from < pr.start) notes.push(`Dager før i dag (${formatDateNo(pr.start)}) endres ikke.`);
  const publishedGaps = stages.reduce((n, s) => n + s.problem.publishedGaps, 0);
  if (!request.allowPublished && state.publishedThrough && state.publishedThrough >= pr.start) {
    notes.push(
      `Vaktplanen er publisert til og med ${formatDateNo(state.publishedThrough)}. Ingenting der er endret${publishedGaps ? `, og ${publishedGaps} ledige plasser der er ikke fylt. Tillat endringer i publisert vaktplan for å fylle dem` : ''}.`,
    );
  }
  const publishedChanges = changes.filter((c) => c.published).length;
  if (publishedChanges) {
    notes.push(
      `${publishedChanges} av endringene gjelder publisert vaktplan (til og med ${formatDateNo(state.publishedThrough!)}). De blir en del av den publiserte planen straks forslaget godtas. Resten er ikke publisert.`,
    );
  }
  for (const { problem: sp } of stages) {
    const locked = state.entries.filter((e) => e.locked && e.date >= sp.start && e.date <= request.to && sp.types.includes(e.statusId)).length;
    if (locked) notes.push(sp.kind === 'task' ? `${taskCount(sp, locked)} er låst og ikke endret.` : `${locked} låste vakter er ikke endret.`);
    if (sp.untouchedInvalid.length) {
      notes.push(
        `Disse ${sp.kind === 'task' ? 'oppgavene' : 'vaktene'} bryter reglene, men er låste eller publiserte og er ikke endret: ${sp.untouchedInvalid.map((e) => `${statusName(e.statusId)} ${formatDateNo(e.date)} (${personRef(e.personId)})`).join(', ')}.`,
      );
    }
  }
  // Årsaken per plass står i `uncovered` (svaret på forslaget); appen viser ingen vurdering per plass (#672).
  // At plassene ikke kan dekkes, sies bare når dekningen er bevist høyest mulig (ingen avkortede dager).
  const dutyGaps = plan.dutyPlan.uncovered.length;
  if (dutyGaps) {
    const plasser = dutyGaps === 1 ? '1 plass' : `${dutyGaps} plasser`;
    notes.push(
      duty.cutDays
        ? `${plasser} er ikke dekket i dette forslaget.`
        : `${plasser} kan ikke dekkes uten å bryte et hardt krav, for eksempel tilgjengelighet eller kvalifikasjoner.`,
    );
  }
  const taskGaps = plan.taskPlan?.uncovered.length ?? 0;
  if (task && taskGaps) {
    const what = taskCount(task.problem, taskGaps);
    notes.push(
      task.cutDays
        ? `${what} er ikke dekket i dette forslaget.`
        : `${what} kan ikke dekkes: ingen kvalifisert medarbeider er ledig etter at vaktene er fordelt, uten å gjøre vaktplanen vesentlig dårligere.`,
    );
  }
  for (const s of plan.swaps) {
    notes.push(`For å dekke ${statusName(s.taskId).toLowerCase()} ${formatDateNo(s.date)} har ${personRef(s.replacement)} fått ${statusName(s.dutyId).toLowerCase()} i stedet for ${personRef(s.freed)}.`);
  }
  notes.push(
    cutDays
      ? `Dekningen er kontrollert dag for dag, men ${cutDays} ${cutDays === 1 ? 'dag' : 'dager'} hadde for mange kombinasjoner til å prøve alle. Der er dekningen den beste søket fant, ikke bevist høyest mulig.`
      : 'Dekningen er den høyest mulige, kontrollert dag for dag.',
  );
  const localOptimum = stages.every((s) => s.localOptimum);
  const searchNote = localOptimum
    ? 'Fordelingen er et lokalt optimum: ingen enkelt flytting eller ombytting gir en bedre plan. Det er ikke bevist at ingen bedre plan finnes.'
    : 'Søket etter bedre fordeling stoppet etter største antall gjennomganger; planen kan forbedres.';

  return {
    request,
    base: state,
    today,
    fingerprint: proposalFingerprint(state, request, today),
    state: applyChanges(state, request, changes, today),
    changes,
    uncovered,
    fairness,
    score: duty.solution.score(),
    notes: notes.map((n) => resolvePersonRefs(n, (id) => name(state, id))),
    noteTemplates: notes,
    localOptimum,
    searchNote,
    problem: pr,
    solution: duty.solution,
    tasks: task ? { problem: task.problem, solution: task.solution } : null,
  };
}

/** Forslaget slik en rolle får se det (`proposalView`). */
export interface ProposalView {
  request: AllocationRequest;
  today: IsoDate;
  state: PlannerState;
  changes: ProposalChange[];
  uncovered: UncoveredSlot[];
  /** Forventet antall og mål avhenger av vaktfritak: null uten myndighet over det. */
  fairness: FairnessRow[] | null;
  notes: string[];
  /** Avhenger av den fritaksavhengige kostnaden: null uten myndighet over vaktfritak. */
  localOptimum: boolean | null;
  searchNote: string | null;
}

/**
 * Lesemodellen for et forslag: uten de serverinterne delene, og uten
 * administrativt vaktfritak og tall som avhenger av det for roller uten
 * myndighet (personal.md §6.2). Forklaringen av en plass gis med
 * `explainSlot(..., { detailed: seesExemptionDetails(role) })`.
 */
export function proposalView(p: Proposal, role: Role): ProposalView {
  // Forslag er planleggernes; leser og systemarkitekt uten lokal myndighet får ingen.
  assertCan(role, 'editCalendar');
  const sees = seesExemptionDetails(role);
  const change = (c: ProposalChange): ProposalChange => (sees ? c : { ...c, before: withoutExemption(c.before), after: withoutExemption(c.after), ...(c.displaces ? { displaces: c.displaces.map((e) => withoutExemption(e)) } : {}) });
  return {
    request: p.request,
    today: p.today,
    state: calendarView(p.state, role),
    changes: p.changes.map(change),
    uncovered: p.uncovered,
    fairness: sees ? p.fairness : null,
    notes: p.notes,
    localOptimum: sees ? p.localOptimum : null,
    searchNote: sees ? p.searchNote : null,
  };
}

export const STALE_PROPOSAL_MESSAGE = 'Kalenderen er endret siden forslaget ble laget. Ingenting er lagret. Lag et nytt forslag.';

/** Godta forslaget: lagres i kalenderen som én endring. Et foreldet forslag avvises. */
/** Kalenderen slik den blir når forslagets endringer legges på `current`. Kaster om forslaget er foreldet. */
function accepted(current: PlannerState, proposal: Proposal, today: IsoDate): PlannerState {
  if (today !== proposal.today && proposal.changes.some((c) => c.date < today)) throw new DomainError(STALE_PROPOSAL_MESSAGE);
  if (current !== proposal.base && proposalFingerprint(current, proposal.request, proposal.today) !== proposal.fingerprint) throw new DomainError(STALE_PROPOSAL_MESSAGE);
  return applyChanges(current, proposal.request, proposal.changes, today);
}

export function acceptProposal(current: PlannerState, role: Role, proposal: Proposal, today: IsoDate = todayIn(current.unit.timeZone)): PlannerState {
  assertCan(role, 'editCalendar');
  return accepted(current, proposal, today);
}

/**
 * Forhåndsvisning av godkjenningen: nøyaktig kalenderen `acceptProposal` ville
 * gitt nå, bygd på dagens kalender (også endringer utenfor det forslaget
 * bygger på). `null` når forslaget ikke kan godtas.
 */
export function previewAcceptance(current: PlannerState, proposal: Proposal, today: IsoDate = todayIn(current.unit.timeZone)): PlannerState | null {
  try {
    return accepted(current, proposal, today);
  } catch (e) {
    if (e instanceof DomainError) return null;
    throw e;
  }
}

/** Publiser vaktplanen til og med en dato, eller trekk publiseringen tilbake (`null`). */
export function publishPlan(state: PlannerState, role: Role, through: IsoDate | null): PlannerState {
  assertCan(role, 'editCalendar');
  if (through !== null && !isIsoDate(through)) throw new DomainError('Ugyldig dato.');
  const { publishedThrough: _old, ...rest } = state;
  return through === null ? rest : { ...rest, publishedThrough: through };
}

/** Lås eller lås opp en registrering. Låste vakter endres aldri av fordelingen. */
export function setEntryLocked(state: PlannerState, role: Role, entryId: string, locked: boolean): PlannerState {
  assertCan(role, 'editCalendar');
  const entry = state.entries.find((e) => e.id === entryId);
  if (!entry) throw new DomainError('Fant ikke registreringen.');
  if (!!entry.locked === locked) return state;
  const { locked: _l, ...rest } = entry;
  const next: CalendarEntry = locked ? { ...rest, locked: true } : rest;
  return { ...state, entries: state.entries.map((e) => (e.id === entryId ? next : e)) };
}

