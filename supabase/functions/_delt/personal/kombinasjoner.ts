import { isListedStatus, statusFamily } from './catalog.ts';
import type { RuleSet, StatusDefinition } from './types.ts';

/**
 * Flere statuser samme dag (#1028, docs/personal.md §6.5): hvilke statuser
 * som kan stå sammen hos samme medarbeider samme dag, og i hvilken rekkefølge
 * de vises når plassen er begrenset. Reglene er data i fagmiljøets
 * statuskatalog (`combinesWith`, `repeatable`, `displayPriority`), så et annet
 * fagmiljø kan ha andre. Uten kombinasjoner i katalogen kan ingen statuser stå
 * sammen, og modellen er én status per dag som før.
 *
 * Varianter av vaktvalget (#878) regnes som hovedstatusen: Møte med «Ja» og
 * Møte med «Nei» er samme status. Databasen holder de samme reglene
 * (`personal.kan_kombineres`, `personal.kombinasjonsfeil`).
 */

type Katalog = Pick<RuleSet, 'statuses'>;

const indeksCache = new WeakMap<StatusDefinition[], Map<string, StatusDefinition>>();
function definisjon(rules: Katalog, id: string): StatusDefinition | undefined {
  let idx = indeksCache.get(rules.statuses);
  if (!idx) {
    idx = new Map(rules.statuses.map((s) => [s.id, s]));
    indeksCache.set(rules.statuses, idx);
  }
  return idx.get(id);
}

/** Har katalogen noen kombinasjoner? Uten er det høyst én status per dag. */
export const hasCombinations = (rules: Katalog): boolean => rules.statuses.some((s) => !!s.combinesWith?.length || s.repeatable === true);

/**
 * Kan statusene `a` og `b` stå hos samme medarbeider samme dag? Samme status
 * (også to svar på vaktvalget) bare når den kan stå flere ganger
 * (`repeatable`), ellers når begge sier at de kan kombineres med hverandre.
 * En ukjent status kan ikke kombineres med noe.
 */
export function canCombine(rules: Katalog, a: string, b: string): boolean {
  const fa = statusFamily(rules, a);
  const fb = statusFamily(rules, b);
  const da = definisjon(rules, fa);
  const db = definisjon(rules, fb);
  if (!da || !db) return false;
  if (fa === fb) return da.repeatable === true;
  return (da.combinesWith ?? []).includes(fb) && (db.combinesWith ?? []).includes(fa);
}

/** Kan `candidate` legges til en dag der medarbeideren alt har `existing`? */
export const combinesWithAll = (rules: Katalog, existing: readonly string[], candidate: string): boolean => existing.every((s) => canCombine(rules, s, candidate));

/** Plassen til hovedstatusen i katalogen (for en fast rekkefølge i meldingene). */
const katalogplass = (rules: Katalog, id: string): number => {
  const i = rules.statuses.findIndex((s) => s.id === statusFamily(rules, id));
  return i < 0 ? rules.statuses.length : i;
};

/**
 * Feilene i en dags statuser hos én medarbeider: to statuser som ikke kan
 * kombineres, og en status som står flere ganger uten å kunne det. Hvert
 * brudd nevnes én gang, i katalogens rekkefølge. Ukjente statuser hoppes over
 * (de avvises andre steder). Tom liste: dagen er gyldig.
 */
export function combinationErrors(rules: Katalog, statusIds: readonly string[]): string[] {
  const kjente = statusIds.filter((id) => definisjon(rules, statusFamily(rules, id))).sort((a, b) => katalogplass(rules, a) - katalogplass(rules, b));
  const errors: string[] = [];
  const navn = (id: string) => definisjon(rules, statusFamily(rules, id))!.name;
  for (let i = 0; i < kjente.length; i++) {
    for (let j = i + 1; j < kjente.length; j++) {
      const a = kjente[i]!;
      const b = kjente[j]!;
      if (canCombine(rules, a, b)) continue;
      errors.push(statusFamily(rules, a) === statusFamily(rules, b) ? `${navn(a)} kan bare stå én gang samme dag.` : `${navn(a)} kan ikke kombineres med ${navn(b).toLowerCase()}.`);
    }
  }
  return [...new Set(errors)];
}

/**
 * Plassen statusen har i den visuelle prioriteten (#1028): lavere er
 * viktigere. Statusene i `displayPriority` først, i den rekkefølgen, så de
 * andre i katalogens rekkefølge.
 */
export function displayRank(rules: Pick<RuleSet, 'statuses' | 'displayPriority'>, statusId: string): number {
  const familie = statusFamily(rules, statusId);
  const prioritet = rules.displayPriority ?? [];
  const i = prioritet.indexOf(familie);
  return i >= 0 ? i : prioritet.length + katalogplass(rules, familie);
}

/**
 * Hvor mye svaret på vaktvalget åpner for (docs/personal.md §6.3): antallet vakter statusen godtar. «Nei» er
 * smalest (0), så «Bare vakt 2», så «Ja». En status uten vaktvalg gir 0.
 */
const answerWidth = (rules: Pick<RuleSet, 'statuses'>, statusId: string): number => definisjon(rules, statusId)?.acceptsDuties?.length ?? 0;

const tekstorden = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/**
 * Registreringene i visningsrekkefølgen: etter prioriteten, så hele dagen
 * før klokkeslett, så klokkeslettet. To like møter med ulike svar på
 * vaktvalget skilles på svaret, det smaleste først («Nei», «Bare vakt 2»,
 * «Ja»), så hovedstatusen ikke avhenger av hvilken som ble lagt inn først
 * (#1107). Til slutt statusens ID og registreringens ID, så rekkefølgen er
 * stabil. Den første er dagens hovedstatus. `personal.cellens_ider` i
 * databasen følger den samme rekkefølgen.
 */
export function byDisplayPriority<T extends { id: string; statusId: string; time?: { start: number; end: number } }>(rules: Pick<RuleSet, 'statuses' | 'displayPriority'>, entries: readonly T[]): T[] {
  return [...entries].sort(
    (a, b) =>
      displayRank(rules, a.statusId) - displayRank(rules, b.statusId) ||
      (a.time ? 1 : 0) - (b.time ? 1 : 0) ||
      (a.time?.start ?? 0) - (b.time?.start ?? 0) ||
      (a.time?.end ?? 0) - (b.time?.end ?? 0) ||
      answerWidth(rules, a.statusId) - answerWidth(rules, b.statusId) ||
      tekstorden(a.statusId, b.statusId) ||
      tekstorden(a.id, b.id),
  );
}

/** Bemannes statusen (én per dag eller med bemanningsbehov)? */
const bemannes = (rules: Pick<RuleSet, 'staffing'>, s: StatusDefinition): boolean => s.uniquePerDay || rules.staffing.some((r) => r.statusId === s.id);

/**
 * Feilene i kombinasjonsreglene i et regelsett (`validateRules`, som
 * `personal.oppsettfeil`): listene viser bare til hovedstatuser som finnes,
 * aldri til statusen selv, og er symmetriske; to statuser som bemannes, kan
 * ikke kombineres (en medarbeider har høyst én fordelt oppgave per dag), og
 * kan ikke stå flere ganger samme dag; vaktvalget gjelder bare vakter
 * statusen kan kombineres med. Prioriteten viser bare til hovedstatuser, hver
 * én gang. At en variant har hovedstatusens regler, kontrolleres med
 * utseendet (`dutyChoiceErrors`).
 */
export function combinationRuleErrors(rules: Pick<RuleSet, 'statuses' | 'staffing' | 'displayPriority'>): string[] {
  const errors: string[] = [];
  const hoved = (id: string) => {
    const d = definisjon(rules, id);
    return d && isListedStatus(d) ? d : undefined;
  };
  for (const s of rules.statuses) {
    if (s.repeatable !== undefined && typeof s.repeatable !== 'boolean') errors.push(`«${s.name}» har ukjent valg for flere ganger samme dag.`);
    if (s.combinesWith !== undefined && !(Array.isArray(s.combinesWith) && s.combinesWith.every((x) => typeof x === 'string'))) {
      errors.push(`«${s.name}» har kombinasjoner med feil form.`);
      continue;
    }
    if (s.repeatable === true && bemannes(rules, s)) errors.push(`«${s.name}» bemannes og kan ikke stå flere ganger samme dag.`);
    if (s.variantOf !== undefined) continue;
    for (const id of s.combinesWith ?? []) {
      if (id === s.id) {
        errors.push(`«${s.name}» kan ikke stå i sin egen liste over kombinasjoner.`);
        continue;
      }
      const b = hoved(id);
      if (!b) {
        errors.push(`«${s.name}» kan bare kombineres med statuser som finnes.`);
        continue;
      }
      if (!(b.combinesWith ?? []).includes(s.id)) errors.push(`«${s.name}» kan kombineres med «${b.name}», men ikke omvendt.`);
      if (bemannes(rules, s) && bemannes(rules, b) && katalogplass(rules, s.id) < katalogplass(rules, b.id)) errors.push(`«${s.name}» og «${b.name}» bemannes begge og kan ikke kombineres.`);
    }
  }
  // Vaktvalget gjelder bare vakter statusen kan kombineres med, når katalogen har kombinasjonene for den (#1028).
  for (const s of rules.statuses) {
    const familie = hoved(statusFamily(rules, s.id));
    if (!s.acceptsDuties || !familie || familie.combinesWith === undefined) continue;
    if (s.acceptsDuties.some((id) => !familie.combinesWith!.includes(id))) errors.push(`«${s.name}» kan bare godta vakter den kan kombineres med.`);
  }
  if (rules.displayPriority !== undefined) {
    const p = rules.displayPriority;
    if (!Array.isArray(p) || p.some((id) => typeof id !== 'string' || !hoved(id))) errors.push('Prioriteten viser til en status som ikke finnes.');
    else if (new Set(p).size !== p.length) errors.push('Prioriteten har samme status flere ganger.');
  }
  return errors;
}
