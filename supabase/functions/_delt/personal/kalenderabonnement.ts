/**
 * Valgene i kalenderabonnementet (#993, docs/personal-kalenderabonnement.md):
 * hva medarbeideren abonnerer på. Felles for dialogen i appen og serveren som
 * lager kalenderen; databasen kontrollerer formen på nytt
 * (`personal.abonnementsvalg_feil`, med de samme meldingene).
 *
 * Tre hovedvalg, alle på som standard: egne vakter (statusene som fordeles),
 * egne øvrige statuser og felles aktiviteter som gjelder medarbeideren. Under
 * statusene kan hver statustype velges bort for seg (`statusvalg`); en status
 * som ikke står der, følger standarden: med, unntatt ønsker («Ønske om fri»),
 * som bare er med når de er valgt. En ny statustype i oppsettet kommer dermed
 * med av seg selv, men aldri et ønske.
 */
import { isListedStatus, staffingKind, statusFamily } from './catalog.ts';
import type { RuleSet, StatusDefinition } from './types.ts';

export interface Abonnementsvalg {
  vakter: boolean;
  statuser: boolean;
  aktiviteter: boolean;
  /** Statustypene som er valgt til eller fra, etter ID; de andre følger standarden. */
  statusvalg: Record<string, boolean>;
}

export const STANDARDVALG: Abonnementsvalg = { vakter: true, statuser: true, aktiviteter: true, statusvalg: {} };

export const UKJENTE_VALG = 'Ukjente valg for abonnementet.';
export const INGENTING_VALGT = 'Velg minst én ting å abonnere på.';

const STATUS_ID = /^[a-z0-9]+(-[a-z0-9]+)*$/;
const HOVEDVALG = ['vakter', 'statuser', 'aktiviteter'] as const;

/** Feil i formen på valgene, med teksten brukeren ser, eller `null`. Som `personal.abonnementsvalg_feil`. */
export function abonnementsvalgfeil(v: unknown): string | null {
  if (typeof v !== 'object' || v === null || Array.isArray(v)) return UKJENTE_VALG;
  const o = v as Record<string, unknown>;
  if (Object.keys(o).some((k) => !(HOVEDVALG as readonly string[]).includes(k) && k !== 'statusvalg')) return UKJENTE_VALG;
  if (HOVEDVALG.some((k) => typeof o[k] !== 'boolean')) return UKJENTE_VALG;
  const s = o.statusvalg;
  if (typeof s !== 'object' || s === null || Array.isArray(s)) return UKJENTE_VALG;
  const valg = Object.entries(s as Record<string, unknown>);
  if (valg.length > 100 || valg.some(([id, b]) => !STATUS_ID.test(id) || id.length > 40 || typeof b !== 'boolean')) return UKJENTE_VALG;
  if (!HOVEDVALG.some((k) => o[k] === true)) return INGENTING_VALGT;
  return null;
}

/** Valgene fra serveren, eller standarden når de ikke har gyldig form. */
export const lesAbonnementsvalg = (v: unknown): Abonnementsvalg => (abonnementsvalgfeil(v) ? STANDARDVALG : (v as Abonnementsvalg));

/**
 * Vaktene (bemanningsbehov minst én ukedag), som `allocatedTypes(…, 'duty')`.
 * En lettere oppgave som Referent (docs/personal.md §6.4) er en øvrig status
 * i abonnementet, som før den ble fordelt, så valgene for den står.
 */
export function vaktstatuser(rules: Pick<RuleSet, 'statuses' | 'staffing'>): Set<string> {
  const kjente = new Set(rules.statuses.map((s) => s.id));
  return new Set(rules.staffing.filter((r) => kjente.has(r.statusId) && r.perWeekday.some((n) => n > 0) && staffingKind(r) === 'duty').map((r) => r.statusId));
}

/** Statustypene som kan velges under «Tilpass statuser»: de aktive som vises for seg, utenom vaktene. */
export function valgbareStatuser(rules: Pick<RuleSet, 'statuses' | 'staffing'>): StatusDefinition[] {
  const vakter = vaktstatuser(rules);
  return rules.statuses.filter((s) => s.active && isListedStatus(s) && !vakter.has(s.id));
}

/** Er statustypen valgt i abonnementet (uten hensyn til hovedvalget)? Ønsker er bare med når de er valgt. */
export const statustypeValgt = (valg: Abonnementsvalg, s: Pick<StatusDefinition, 'id' | 'wish'>): boolean => valg.statusvalg[s.id] ?? !s.wish;

/** Hva en registrering med statusen er i abonnementet: en vakt, en øvrig status, eller ikke med. */
export function abonnementsslag(valg: Abonnementsvalg, rules: Pick<RuleSet, 'statuses' | 'staffing'>, statusId: string): 'vakt' | 'status' | null {
  if (vaktstatuser(rules).has(statusId)) return valg.vakter ? 'vakt' : null;
  const familie = rules.statuses.find((s) => s.id === statusFamily(rules, statusId));
  if (!familie) return null;
  return valg.statuser && statustypeValgt(valg, familie) ? 'status' : null;
}

/** Valgene etter at én statustype er valgt til eller fra: bare avvik fra standarden lagres. */
export function medStatusvalg(valg: Abonnementsvalg, s: Pick<StatusDefinition, 'id' | 'wish'>, valgt: boolean): Abonnementsvalg {
  const statusvalg = { ...valg.statusvalg };
  if (valgt === !s.wish) delete statusvalg[s.id];
  else statusvalg[s.id] = valgt;
  return { ...valg, statusvalg };
}
