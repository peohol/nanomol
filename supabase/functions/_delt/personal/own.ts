import { allocatedTypes } from './allocation/model.ts';
import { staffingKind } from './catalog.ts';
import { canCombine } from './kombinasjoner.ts';
import { requiredActions } from './permissions.ts';
import { cellIndex, cellKey, rulesForDate, statusIndex } from './rules.ts';
import type { CalendarEntry, IsoDate, PlannerState, RuleSet } from './types.ts';

/**
 * Medarbeidernes egne statuser (B15, B15b, B16, K-TIL-6, docs/personal.md
 * §8.4): en medarbeider uten `editCalendar` endrer bare sine egne statuser,
 * fra i dag og fremover, aldri en vakt eller et vaktfritak, og aldri en dag
 * med egen vakt. Kontrollen gjelder hele overgangen, så den samme regelen
 * gjelder statusboblen, tastaturet, flervalg, slett, flytting og angre.
 *
 * Til vaktplankladden og publiseringen kommer (P4), regnes alle vakter i
 * kalenderen som publiserte (docs/personal.md §8.11). Databasen har den samme
 * regelen (`personal.egen_sperre`); en test holder dem like.
 *
 * Med flere statuser samme dag (#1028) gjelder sperrene hver registrering:
 * en vakt kan ikke endres eller fjernes, men en status som kan stå sammen med
 * den, kan legges til, endres og fjernes, så lenge et svar på vaktvalget
 * godtar vakten.
 */

export const OWN_BLOCK = {
  other: 'Du kan bare endre dine egne statuser.',
  past: 'Tidligere dager rettes av vaktplanansvarlig.',
  duty: 'Du har en publisert vakt denne dagen. Bytte av vakt går via vaktplanansvarlig.',
  allocated: 'Vakter fordeles av vaktplanansvarlig.',
  planner: 'Bare vaktplanansvarlige kan gjøre denne endringen.',
} as const;

/** Et svar på vaktvalget som ikke godtar en vakt samme dag (#1028); samme ordlyd som `personal.egen_sperre`. */
export const ownDutyAnswerBlock = (duty: string) => `Du har ${duty.toLowerCase()} denne dagen. Svar at du kan ha den, eller ta det med vaktplanansvarlig.`;

/** Sperrene for en lettere oppgave (`kind: 'task'`, docs/personal.md §6.4) nevner statusen, ikke «vakt». */
export const ownTaskBlock = {
  duty: (name: string) => `Du er satt opp som ${name.toLowerCase()} denne dagen. Endringer går via vaktplanansvarlig.`,
  allocated: (name: string) => `${name} fordeles av vaktplanansvarlig.`,
} as const;

export type OwnBlock = string;

/** Statusene som fordeles i regelsettet: de med bemanningsbehov minst én ukedag (`allocatedTypes`). */
export function allocatedStatusIds(rules: RuleSet): Set<string> {
  return new Set(allocatedTypes({ rules } as PlannerState).map((r) => r.statusId));
}

/** Sperren `which` når statusen fordeles i regelsettet, med ordlyden for vakter eller for lettere oppgaver; ellers `null`. */
function allocatedBlock(rules: RuleSet, statusId: string, which: 'duty' | 'allocated'): OwnBlock | null {
  const req = allocatedTypes({ rules } as PlannerState).find((r) => r.statusId === statusId);
  if (!req) return null;
  return staffingKind(req) === 'task' ? ownTaskBlock[which](statusIndex(rules).get(statusId)?.name ?? statusId) : OWN_BLOCK[which];
}

/**
 * Hvorfor medarbeideren `meId` ikke kan endre cellen (`personId`, `date`) selv,
 * eller `null`: en annens celle, en tidligere dag, eller en dag med egen vakt
 * der ingenting kan legges til ved siden av den (#1028; uten kombinasjoner i
 * katalogen er det enhver dag med egen vakt).
 */
export function ownDayBlocker(state: PlannerState, meId: string | null, personId: string, date: IsoDate, today: IsoDate): OwnBlock | null {
  if (!meId || personId !== meId) return OWN_BLOCK.other;
  if (date < today) return OWN_BLOCK.past;
  const rules = rulesForDate(state, date, today);
  const fordelt = (cellIndex(state.entries).get(cellKey(personId, date)) ?? []).find((e) => allocatedBlock(rules, e.statusId, 'duty'));
  if (!fordelt) return null;
  const alene = !rules.statuses.some((s) => s.active && !allocatedBlock(rules, s.id, 'allocated') && canCombine(rules, fordelt.statusId, s.id));
  return alene ? allocatedBlock(rules, fordelt.statusId, 'duty') : null;
}

/**
 * Hvorfor medarbeideren ikke kan endre hele cellen selv (flervalg, et område), eller `null` (#1028): som
 * `ownDayBlocker`, og i tillegg en dag med en registrering hen ikke kan endre (en egen vakt), for en operasjon på
 * hele cellen ville også gjelde den. Uten kombinasjoner i katalogen er det det samme som `ownDayBlocker`.
 */
export function ownCellBlocker(state: PlannerState, meId: string | null, personId: string, date: IsoDate, today: IsoDate): OwnBlock | null {
  const dag = ownDayBlocker(state, meId, personId, date, today);
  if (dag) return dag;
  for (const e of cellIndex(state.entries).get(cellKey(personId, date)) ?? []) {
    const b = ownEntryBlocker(state, meId, e, today);
    if (b) return b;
  }
  return null;
}

/**
 * Hvorfor medarbeideren ikke kan endre eller fjerne registreringen selv, eller `null`: en annens, en tidligere dag,
 * eller en vakt eller fordelt oppgave (#1028).
 */
export function ownEntryBlocker(state: PlannerState, meId: string | null, entry: CalendarEntry, today: IsoDate): OwnBlock | null {
  if (!meId || entry.personId !== meId) return OWN_BLOCK.other;
  if (entry.date < today) return OWN_BLOCK.past;
  return allocatedBlock(rulesForDate(state, entry.date, today), entry.statusId, 'duty');
}

/** Det medarbeideren ser og kan endre i en registrering: cellen, statusen, tiden og merknaden. */
function sameContent(a: CalendarEntry | undefined, b: CalendarEntry | undefined): boolean {
  if (!a || !b) return a === b;
  return (
    a.id === b.id &&
    a.personId === b.personId &&
    a.date === b.date &&
    a.statusId === b.statusId &&
    a.time?.start === b.time?.start &&
    a.time?.end === b.time?.end &&
    (a.note ?? '') === (b.note ?? '') &&
    !!a.locked === !!b.locked &&
    !!a.exempt === !!b.exempt
  );
}

/**
 * Hvorfor overgangen fra `before` til `after` ikke kan gjøres av medarbeideren
 * `meId` uten `editCalendar`, eller `null`. Alt annet enn kalenderens
 * registreringer, og vaktfritak og lås, er for vaktplanansvarlige. Hver
 * endret registrering (#1028) må være medarbeiderens egen, fra i dag, og
 * ikke en vakt eller fordelt oppgave; den nye statusen kan ikke være en vakt,
 * og et svar på vaktvalget må godta en vakt samme dag (`personal.egen_sperre`).
 */
export function ownChangeBlocker(before: PlannerState, after: PlannerState, meId: string | null, today: IsoDate): OwnBlock | null {
  if (before.publishedThrough !== after.publishedThrough || requiredActions(before, after).some((a) => a !== 'editCalendar')) return OWN_BLOCK.planner;
  if (before.entries === after.entries) return null;
  const a = new Map(before.entries.map((e) => [e.id, e]));
  const b = new Map(after.entries.map((e) => [e.id, e]));
  const etter = cellIndex(after.entries);
  for (const id of new Set([...a.keys(), ...b.keys()])) {
    const x = a.get(id);
    const y = b.get(id);
    if (sameContent(x, y)) continue;
    const cell = (x ?? y)!;
    if (!meId || cell.personId !== meId) return OWN_BLOCK.other;
    if (cell.date < today) return OWN_BLOCK.past;
    // En flyttet registrering (samme ID, ny dag eller medarbeider) gjelder også cellen den kommer til.
    if (y && y.personId !== meId) return OWN_BLOCK.other;
    if (y && y.date < today) return OWN_BLOCK.past;
    const rules = rulesForDate(before, cell.date, today);
    const fordelt = x && allocatedBlock(rules, x.statusId, 'duty');
    if (fordelt) return fordelt;
    const ny = y && allocatedBlock(rulesForDate(before, y.date, today), y.statusId, 'allocated');
    if (ny) return ny;
    // Låsen og fritaket følger aldri en egen endring (en ny status nullstiller dem).
    if (x && y && (!!x.locked !== !!y.locked || !!x.exempt !== !!y.exempt)) return OWN_BLOCK.planner;
    if (y?.locked || y?.exempt) return OWN_BLOCK.planner;
    const svar = y && dutyAnswerBlock(rulesForDate(before, y.date, today), y, etter.get(cellKey(y.personId, y.date)) ?? []);
    if (svar) return svar;
  }
  return null;
}

/** Et svar på vaktvalget (`acceptsDuties`) som ikke godtar en vakt samme dag (ikke en lettere oppgave), eller `null`. */
function dutyAnswerBlock(rules: RuleSet, entry: CalendarEntry, sameDay: readonly CalendarEntry[]): OwnBlock | null {
  const godtar = statusIndex(rules).get(entry.statusId)?.acceptsDuties;
  if (!godtar) return null;
  const vakt = allocatedTypes({ rules } as PlannerState).find(
    (r) => staffingKind(r) === 'duty' && !godtar.includes(r.statusId) && sameDay.some((e) => e.id !== entry.id && e.statusId === r.statusId),
  );
  return vakt ? ownDutyAnswerBlock(statusIndex(rules).get(vakt.statusId)?.name ?? vakt.statusId) : null;
}
