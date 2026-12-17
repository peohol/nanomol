import { allocatedTypes } from './allocation/model.ts';
import { staffingKind } from './catalog.ts';
import { requiredActions } from './permissions.ts';
import { cellKey, entryIndex, rulesForDate, statusIndex } from './rules.ts';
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
 */

export const OWN_BLOCK = {
  other: 'Du kan bare endre dine egne statuser.',
  past: 'Tidligere dager rettes av vaktplanansvarlig.',
  duty: 'Du har en publisert vakt denne dagen. Bytte av vakt går via vaktplanansvarlig.',
  allocated: 'Vakter fordeles av vaktplanansvarlig.',
  planner: 'Bare vaktplanansvarlige kan gjøre denne endringen.',
} as const;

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
 * eller `null`: en annens celle, en tidligere dag, eller en dag med egen vakt.
 */
export function ownDayBlocker(state: PlannerState, meId: string | null, personId: string, date: IsoDate, today: IsoDate): OwnBlock | null {
  if (!meId || personId !== meId) return OWN_BLOCK.other;
  if (date < today) return OWN_BLOCK.past;
  const entry = entryIndex(state.entries).get(cellKey(personId, date));
  return entry ? allocatedBlock(rulesForDate(state, date, today), entry.statusId, 'duty') : null;
}

/** Det medarbeideren ser og kan endre i en registrering: statusen, tiden og merknaden. */
function sameContent(a: CalendarEntry | undefined, b: CalendarEntry | undefined): boolean {
  if (!a || !b) return a === b;
  return (
    a.id === b.id &&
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
 * registreringer, og vaktfritak og lås, er for vaktplanansvarlige; hver endret
 * celle må være en egen celle medarbeideren kan endre (`ownDayBlocker`), og
 * den nye statusen kan ikke være en vakt.
 */
export function ownChangeBlocker(before: PlannerState, after: PlannerState, meId: string | null, today: IsoDate): OwnBlock | null {
  if (before.publishedThrough !== after.publishedThrough || requiredActions(before, after).some((a) => a !== 'editCalendar')) return OWN_BLOCK.planner;
  if (before.entries === after.entries) return null;
  const a = entryIndex(before.entries);
  const b = entryIndex(after.entries);
  for (const key of new Set([...a.keys(), ...b.keys()])) {
    const x = a.get(key);
    const y = b.get(key);
    if (sameContent(x, y)) continue;
    const cell = (x ?? y)!;
    const blocker = ownDayBlocker(before, meId, cell.personId, cell.date, today);
    if (blocker) return blocker;
    const allocated = y && allocatedBlock(rulesForDate(before, cell.date, today), y.statusId, 'allocated');
    if (allocated) return allocated;
    // Låsen og fritaket følger aldri en egen endring (en ny status nullstiller dem).
    if (x && y && x.id === y.id && (!!x.locked !== !!y.locked || !!x.exempt !== !!y.exempt)) return OWN_BLOCK.planner;
    if (y?.locked || y?.exempt) return OWN_BLOCK.planner;
  }
  return null;
}
