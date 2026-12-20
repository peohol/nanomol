import { statusrolle } from './catalog.ts';
import type { RuleSet, StatusDefinition } from './types.ts';

/**
 * Påminnelsene om egne vakter og oppgaver (P6, A-NY-11, docs/personal.md
 * §8.9): den enkelte velger per oppgavetype hvor mange dager før og hvilket
 * klokkeslett, i fagmiljøets tidssone. Databasen avgjør på nytt med de samme
 * grensene og meldingene (`personal.paaminnelsesfeil`); en test holder dem
 * like.
 */

/** Grensene, som `personal.paaminnelsesgrenser()`. */
export const REMINDER_LIMITS = { perTask: 3, maxDaysBefore: 7 } as const;

/** Én påminnelse: oppgavetypen, dager før (0 er samme dag) og klokkeslettet `tt:mm`. */
export interface Reminder {
  statusId: string;
  daysBefore: number;
  time: string;
}

/** Oppgavetypene påminnelsene kan gjelde: de aktive, fremhevede statusene (vaktene og Referent i piloten). */
export function reminderTasks(rules: Pick<RuleSet, 'statuses' | 'staffing'>): StatusDefinition[] {
  return rules.statuses.filter((s) => statusrolle(rules, s.id).paaminnes);
}

const TIME = /^([01][0-9]|2[0-3]):[0-5][0-9]$/;

/** Feilene i påminnelsene, hver melding én gang i den rekkefølgen den først kom; tom når de kan lagres. */
export function reminderErrors(reminders: readonly Reminder[], taskIds: readonly string[]): string[] {
  const errors: string[] = [];
  const seen = new Set<string>();
  const perTask = new Map<string, number>();
  for (const r of reminders) {
    if (!taskIds.includes(r.statusId)) errors.push('Påminnelser kan bare gjelde vaktene og oppgavene i kalenderen.');
    if (!Number.isInteger(r.daysBefore) || r.daysBefore < 0 || r.daysBefore > REMINDER_LIMITS.maxDaysBefore)
      errors.push(`Dagene før må være et helt tall fra 0 til ${REMINDER_LIMITS.maxDaysBefore}.`);
    if (!TIME.test(r.time)) errors.push('Klokkeslettet må være på formen tt:mm.');
    const key = `${r.statusId}|${r.daysBefore}|${r.time}`;
    if (seen.has(key)) errors.push('To påminnelser er like.');
    seen.add(key);
    perTask.set(r.statusId, (perTask.get(r.statusId) ?? 0) + 1);
  }
  if ([...perTask.values()].some((n) => n > REMINDER_LIMITS.perTask)) errors.push(`Høyst ${REMINDER_LIMITS.perTask} påminnelser per oppgave.`);
  return [...new Set(errors)];
}

/** Hvor lenge før, i vanlig språk: «Samme dag», «Dagen før», «3 dager før». */
export function daysBeforeLabel(days: number): string {
  return days === 0 ? 'Samme dag' : days === 1 ? 'Dagen før' : `${days} dager før`;
}

/** I fast rekkefølge: tidligst først innenfor hver oppgavetype. */
export function compareReminders(a: Reminder, b: Reminder): number {
  return b.daysBefore - a.daysBefore || a.time.localeCompare(b.time);
}

/**
 * Forslaget når en påminnelse legges til for oppgavetypen: dagen før kl. 15,
 * ellers samme dag kl. 08, ellers flere dager før kl. 15, det første som ikke
 * alt er valgt. Null når grensen er nådd.
 */
export function nextReminder(statusId: string, existing: readonly Reminder[]): Reminder | null {
  const own = existing.filter((r) => r.statusId === statusId);
  if (own.length >= REMINDER_LIMITS.perTask) return null;
  const candidates: [number, string][] = [[1, '15:00'], [0, '08:00']];
  for (let d = 2; d <= REMINDER_LIMITS.maxDaysBefore; d++) candidates.push([d, '15:00']);
  const free = candidates.find(([d, t]) => !own.some((r) => r.daysBefore === d && r.time === t));
  return free ? { statusId, daysBefore: free[0], time: free[1] } : null;
}
