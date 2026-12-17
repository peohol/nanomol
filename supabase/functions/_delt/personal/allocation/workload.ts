import { diffDays, isIsoDate, todayIn } from '../dates.ts';
import { DomainError } from '../commands.ts';
import { dutyScheduleOf, dutyShareTimeline, type DutyShareSegment } from '../dutyShare.ts';
import { staffingKind } from '../catalog.ts';
import type { IsoDate, PlannerState, StaffingKind } from '../types.ts';
import { dayNumber, expectedIn, shareTable, type Window } from './expected.ts';
import { allocatedTypes } from './model.ts';
import { rulesInPeriod } from '../rules.ts';

/**
 * Oversikt over vaktbelastning: for hver vakttype og medarbeider
 * vaktandelen, den praktiske tilgjengeligheten, antall vakter i et tidsrom,
 * forventet antall og avviket, regnet med den samme funksjonen som
 * fordelingen (expected.ts: stillingsvekt × vaktandel × fritaksfaktor per
 * dag). Oversikten bygger på registrerte vakter, ikke på fremtidig
 * bemanningsbehov; fordelingen bruker behovet for dagene den planlegger. Forventet antall bygger på vaktene som faktisk
 * står i kalenderen i tidsrommet, så summen av avvikene er null og
 * manglende registreringer ikke gir inntrykk av for få vakter.
 *
 * Med et forslag regnes det samme for kalenderen slik den blir om forslaget
 * godtas, over nøyaktig det samme tidsrommet. Hver vakt telles én gang: en
 * vakt som flyttes til en annen, telles bare hos den som har den etterpå.
 *
 * De lettere oppgavene (`kind: 'task'`, som Referent, docs/personal.md §6.4)
 * regnes for seg, med sin egen forventning, og summeres aldri inn i
 * vakttallene.
 */

/** Lengste tidsrom oversikten regner over. */
export const MAX_WORKLOAD_DAYS = 731;

export interface WorkloadStat {
  count: number;
  /**
   * Forventet antall, eller null når rollen ikke har myndighet over
   * administrativt vaktfritak (`seesExemptionDetails`): forventet antall over
   * et selvvalgt kort tidsrom kan avsløre et skjult fritak, så tallet vises
   * ikke i stedet for å vises feil.
   */
  expected: number | null;
}

export interface WorkloadRow {
  personId: string;
  name: string;
  /** Vaktandelen i tidsrommet i prosent: laveste og høyeste, og tidslinjen når den varierer. */
  share: { min: number; max: number; segments: DutyShareSegment[] };
  /**
   * Praktisk tilgjengelighet: dager med vakter av typen i tidsrommet der
   * personen kunne hatt vakten etter kravene (aktiv, kvalifisert, arbeidsdag),
   * og av dem dagene personen var ledig (ingen annen status).
   */
  availability: { days: number; free: number };
  before: WorkloadStat;
  /**
   * Med forslag: det forslaget endrer i tidsrommet. `added` er vakter som
   * finnes etter, men ikke før (samme dag og vakttype), og `removed` det
   * motsatte, så `after.count − before.count = added − removed`. En vakt som
   * står uendret, telles ikke, og en vakt som flyttes til en annen, er
   * fjernet hos den ene og lagt til hos den andre.
   */
  change?: { added: number; removed: number };
  /** Med forslag: samlet etter at forslaget eventuelt godtas. */
  after?: WorkloadStat;
  /**
   * Bare for de lettere oppgavene: datoen for den siste i tidsrommet, i
   * planen etter forslaget når et forslag er med, eller null.
   */
  last?: IsoDate | null;
}

export interface WorkloadType {
  statusId: string;
  /** Vakt eller lettere oppgave (§6.4); de vises i hver sin del. */
  kind: StaffingKind;
  rows: WorkloadRow[];
}

export interface Workload {
  from: IsoDate;
  to: IsoDate;
  /** Om forventet antall og avvik er med (se `WorkloadStat.expected`). */
  exemptionDetails: boolean;
  /** Forslagets periode, klippet til tidsrommet, når et forslag er med. */
  plan?: { from: IsoDate; to: IsoDate };
  types: WorkloadType[];
}

export interface WorkloadProposal {
  /** Kalenderen slik den blir om forslaget godtas. */
  state: PlannerState;
  from: IsoDate;
  to: IsoDate;
}

/** Avviket fra forventet antall, eller null når forventet antall ikke vises. */
export const deviation = (s: WorkloadStat): number | null => (s.expected === null ? null : s.count - s.expected);

export interface WorkloadOptions {
  /** Med forslag: kalenderen slik den blir om forslaget godtas. */
  proposal?: WorkloadProposal;
  /**
   * Ta med forventet antall og avvik. Bare for roller med myndighet over
   * administrativt vaktfritak; ellers er alt annet i oversikten likt med og
   * uten fritak (lesemodellen i OUSFAR docs/personal.md §6.2).
   */
  exemptionDetails?: boolean;
}

export function checkWorkloadPeriod(from: IsoDate, to: IsoDate): string | null {
  if (!isIsoDate(from) || !isIsoDate(to)) return 'Velg både fra- og tildato.';
  if (from > to) return 'Tidsrommet må slutte på eller etter startdatoen.';
  if (diffDays(from, to) + 1 > MAX_WORKLOAD_DAYS) return `Tidsrommet kan være høyst ${MAX_WORKLOAD_DAYS} dager.`;
  return null;
}

/**
 * Vakttypene i oversikten: de som har bemanningsbehov i et av regelsettene
 * som gjaldt i tidsrommet, så tidligere vakter ikke forsvinner fra
 * oversikten når et behov senere fjernes. Fordelingsmåten er den i det
 * siste av dem.
 */
export function workloadTypes(state: PlannerState, from: IsoDate, to: IsoDate, today: IsoDate = todayIn(state.unit.timeZone)): { statusId: string; kind: StaffingKind }[] {
  const kinds = new Map<string, StaffingKind>();
  for (const rules of rulesInPeriod(state, from, to, today)) for (const r of allocatedTypes({ ...state, rules })) kinds.set(r.statusId, staffingKind(r));
  return [...kinds].map(([statusId, kind]) => ({ statusId, kind }));
}

export function workload(state: PlannerState, from: IsoDate, to: IsoDate, today: IsoDate = todayIn(state.unit.timeZone), { proposal, exemptionDetails = true }: WorkloadOptions = {}): Workload {
  const error = checkWorkloadPeriod(from, to);
  if (error) throw new DomainError(error);
  const typeKinds = workloadTypes(state, from, to, today);
  const types = typeKinds.map((x) => x.statusId);
  const people = state.people;
  const personIndex = new Map(people.map((p, i) => [p.id, i]));
  const window: Window = { start: dayNumber(from), end: dayNumber(to) };
  const days = window.end - window.start + 1;

  /** Vaktene per vakttype og person, og per vakttype og dag, i tidsrommet, og hver vakt (vakttype, person og dag). */
  const tally = (s: PlannerState) => {
    const perPerson = types.map(() => new Array<number>(people.length).fill(0));
    const perDay = types.map(() => new Uint16Array(days));
    const cells = new Map<string, [number, number]>();
    for (const e of s.entries) {
      const t = types.indexOf(e.statusId);
      const i = personIndex.get(e.personId);
      if (t < 0 || i === undefined || e.date < from || e.date > to) continue;
      perPerson[t]![i]! += 1;
      perDay[t]![dayNumber(e.date) - window.start]! += 1;
      cells.set(`${t}|${i}|${e.date}`, [t, i]);
    }
    return { perPerson, perDay, cells };
  };
  const before = tally(state);
  const clipped = proposal ? { from: proposal.from > from ? proposal.from : from, to: proposal.to < to ? proposal.to : to } : undefined;
  const plan = clipped && clipped.from <= clipped.to ? clipped : undefined;
  const after = proposal ? tally(proposal.state) : undefined;
  // Hver vakt som bare finnes på den ene siden, er lagt til eller fjernet.
  const change = after ? types.map(() => people.map(() => ({ added: 0, removed: 0 }))) : undefined;
  if (after && change) {
    for (const [key, [t, i]] of after.cells) if (!before.cells.has(key)) change[t]![i]!.added += 1;
    for (const [key, [t, i]] of before.cells) if (!after.cells.has(key)) change[t]![i]!.removed += 1;
  }

  // Dagene med vakter før eller etter. Vektene etter regnes fra planen etter: en samlet endring kan også
  // flytte fravær og fritak (et vaktbytte mot ferie), så tilstedeværelsen er ikke den samme.
  const demandOf = (date: IsoDate, statusId: string) => {
    const t = types.indexOf(statusId);
    const k = dayNumber(date) - window.start;
    return Math.max(before.perDay[t]![k]!, after?.perDay[t]![k]! ?? 0);
  };
  // Én tabell per fordelingsmåte (§6.4): en vakt gjør opptatt for en lettere oppgave, men de lettere
  // oppgavene inngår ikke i noe som regnes for vaktene, heller ikke tilgjengeligheten.
  const taskIds = new Set(typeKinds.filter((x) => x.kind === 'task').map((x) => x.statusId));
  const tablesFor = (s: PlannerState) => {
    const byType = new Map<string, { table: ReturnType<typeof shareTable>; t: number }>();
    for (const kind of ['duty', 'task'] as const) {
      const ids = typeKinds.filter((x) => x.kind === kind).map((x) => x.statusId);
      if (!ids.length) continue;
      const base = kind === 'duty' && taskIds.size ? { ...s, entries: s.entries.filter((e) => !taskIds.has(e.statusId)) } : s;
      const table = shareTable(base, people, ids, window, today, demandOf, kind === 'task' ? taskIds : undefined);
      ids.forEach((id, t) => byType.set(id, { table, t }));
    }
    return byType;
  };
  const tables = tablesFor(state);
  const tablesAfter = proposal ? tablesFor(proposal.state) : undefined;
  const lastPer = (s: PlannerState, statusId: string) => {
    const out = new Map<string, IsoDate>();
    for (const e of s.entries) if (e.statusId === statusId && e.date >= from && e.date <= to && !(e.date <= (out.get(e.personId) ?? ''))) out.set(e.personId, e.date);
    return out;
  };

  const exp = (values: number[] | undefined, i: number) => (exemptionDetails ? values![i]! : null);
  return {
    from,
    to,
    exemptionDetails,
    ...(plan ? { plan } : {}),
    types: typeKinds.map(({ statusId, kind }, t) => {
      const { table, t: k } = tables.get(statusId)!;
      const expBefore = expectedIn(table, k, window, before.perDay[t]!);
      const expAfter = after ? expectedIn(tablesAfter!.get(statusId)!.table, k, window, after.perDay[t]!) : undefined;
      const task = kind === 'task';
      const last = task ? lastPer(proposal?.state ?? state, statusId) : undefined;
      const rows: WorkloadRow[] = people.map((p, i) => ({
        personId: p.id,
        name: p.name,
        share: shareSummary(state, p.id, from, to),
        availability: availabilityOf(table, i, k),
        before: { count: before.perPerson[t]![i]!, expected: exp(expBefore, i) },
        ...(change ? { change: change[t]![i]! } : {}),
        ...(after ? { after: { count: after.perPerson[t]![i]!, expected: exp(expAfter, i) } } : {}),
        ...(last ? { last: last.get(p.id) ?? null } : {}),
      }));
      // Med: alle med vakter, og alle som kunne hatt vakten en dag med vakter og har vaktandel over 0 %
      // (for de lettere oppgavene uansett vaktandel). Utvalget avhenger ikke av vaktfritak, så det avslører ikke et skjult fritak.
      const relevant = (r: WorkloadRow) => r.before.count > 0 || (r.after?.count ?? 0) > 0 || (r.availability.days > 0 && (task || r.share.max > 0));
      return { statusId, kind, rows: rows.filter(relevant) };
    }),
  };
}

function shareSummary(state: PlannerState, personId: string, from: IsoDate, to: IsoDate): WorkloadRow['share'] {
  const segments = dutyShareTimeline(dutyScheduleOf(state, personId), from, to);
  const values = segments.map((x) => x.percent);
  return { min: Math.min(...values), max: Math.max(...values), segments };
}

function availabilityOf(table: ReturnType<typeof shareTable>, person: number, t: number): WorkloadRow['availability'] {
  let days = 0;
  let free = 0;
  table.demand[t]!.forEach((n, k) => {
    if (!n || !table.qualified[person]![t]![k]) return;
    days += 1;
    free += table.available[person]![t]![k]!;
  });
  return { days, free };
}
