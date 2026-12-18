import { isListedStatus } from './catalog.ts';
import { addDays } from './dates.ts';
import { lignerFodselsnummer } from './privacy.ts';
import type { IsoDate, RuleSet, StaffingLevelGroup, StaffingLevels, VacationSettings } from './types.ts';

/**
 * Ferieplanleggingen (#1041, docs/personal.md §6.6): oppsettet, kontrollen av
 * det og begrepene appen og databasen deler.
 *
 * - Et **ferieønske** er et forløp av ønskestatusen (`vacation.wishStatus`),
 *   eller et forløp av feriestatusen (`vacation.vacationStatus`) på datoer uten
 *   godkjenning («Ferie uten ledergodkjenning»). Databasen regner dem ut
 *   (`personal.ferieonsker`), med de samme reglene for forløp som kalenderen.
 * - En **vurdering** er foreløpig (`godkjenn`, `avvis` eller ingen), lagret
 *   per del av ønsket, felles for de ferieansvarlige og uten virkning før den
 *   bekreftes.
 * - En **godkjenning** gjelder datoene, ikke registreringene: en dato er
 *   godkjent når medarbeideren har feriestatusen der og databasen har et
 *   vedtak for datoen.
 *
 * Databasen holder de samme reglene for oppsettet (`personal.oppsettfeil`).
 */

/** Ferieplanleggingen i regelsettet, eller `undefined` når fagmiljøet ikke har den. */
export const vacationOf = (rules: Pick<RuleSet, 'vacation'> | undefined): VacationSettings | undefined => rules?.vacation;

/** Høyeste antall tegn i teksten ved endring av godkjent ferie. */
export const CHANGE_NOTICE_MAX = 300;

/** Grensene for stillingsgruppene og tersklene. */
export const STAFFING_LEVEL_LIMITS = { groups: 12, categories: 60, threshold: 50 } as const;

const ID = /^[a-z0-9]+(-[a-z0-9]+)*$/;

/** Som resten av oppsettet (`personal.oppsettformfeil`): ingen tekst kan ligne et fødselsnummer. */
const FODSELSNUMMER = 'Oppsettet kan ikke inneholde tekst som ligner et fødselsnummer.';

/** Har objektet bare de kjente feltene? */
const onlyKeys = (o: object, keys: readonly string[]): boolean => Object.keys(o).every((k) => keys.includes(k));

/** Feilene i ferieplanleggingen i et regelsett (`RuleSet.vacation`), som `personal.oppsettfeil`. */
export function vacationRuleErrors(rules: Pick<RuleSet, 'statuses' | 'staffing' | 'vacation'>): string[] {
  const v = rules.vacation;
  if (v === undefined) return [];
  if (
    typeof v !== 'object' ||
    v === null ||
    typeof v.wishStatus !== 'string' ||
    typeof v.vacationStatus !== 'string' ||
    (v.changeNotice !== undefined && typeof v.changeNotice !== 'string') ||
    !onlyKeys(v, ['wishStatus', 'vacationStatus', 'changeNotice'])
  )
    return ['Ferieplanleggingen har feil form.'];
  const errors: string[] = [];
  const def = (id: string) => rules.statuses.find((s) => s.id === id && isListedStatus(s));
  const wish = def(v.wishStatus);
  const vacation = def(v.vacationStatus);
  if (!wish || !vacation) errors.push('Ferieplanleggingen viser til en status som ikke finnes.');
  if (wish && !wish.wish) errors.push(`«${wish.name}» er ikke et ønske og kan ikke være ferieønsket.`);
  if (vacation && (vacation.wish || v.vacationStatus === v.wishStatus)) errors.push(`«${vacation.name}» er et ønske og kan ikke være ferien et ønske blir.`);
  const staffed = (id: string) => rules.staffing.some((r) => r.statusId === id) || def(id)?.uniquePerDay === true;
  if ((wish && staffed(wish.id)) || (vacation && staffed(vacation.id))) errors.push('Ferieplanleggingen kan ikke gjelde en status som bemannes.');
  if (v.changeNotice !== undefined && (!v.changeNotice.trim() || v.changeNotice.length > CHANGE_NOTICE_MAX))
    errors.push(`Teksten ved endring av godkjent ferie må ha 1–${CHANGE_NOTICE_MAX} tegn.`);
  if (v.changeNotice !== undefined && lignerFodselsnummer(v.changeNotice)) errors.push(FODSELSNUMMER);
  return errors;
}

/** Feilene i stillingsgruppene og tersklene (`RuleSet.staffingLevels`), som `personal.oppsettfeil`. */
export function staffingLevelErrors(rules: Pick<RuleSet, 'staffingLevels'>): string[] {
  const l = rules.staffingLevels;
  if (l === undefined) return [];
  if (typeof l !== 'object' || l === null || !Array.isArray(l.groups) || l.groups.length > STAFFING_LEVEL_LIMITS.groups || !onlyKeys(l, ['groups']))
    return ['Stillingsgruppene har feil form.'];
  const errors: string[] = [];
  const ids = new Set<string>();
  const categories = new Set<string>();
  for (const g of l.groups) {
    if (
      typeof g !== 'object' ||
      g === null ||
      typeof g.id !== 'string' ||
      typeof g.name !== 'string' ||
      !Array.isArray(g.categories) ||
      !onlyKeys(g, ['id', 'name', 'categories', 'vulnerableBelow', 'criticalBelow'])
    ) {
      errors.push('Stillingsgruppene har feil form.');
      continue;
    }
    if (!ID.test(g.id) || g.id.length > 40) errors.push('Oppsettet har feil form: en ID kan bare ha små bokstaver, sifre og bindestrek.');
    if (ids.has(g.id)) errors.push(`Stillingsgruppen «${g.id}» finnes flere ganger.`);
    ids.add(g.id);
    if (!g.name.trim() || g.name.length > 60) errors.push('En stillingsgruppe må ha et navn på 1–60 tegn.');
    if (lignerFodselsnummer(g.name)) errors.push(FODSELSNUMMER);
    if (!g.categories.length || g.categories.length > STAFFING_LEVEL_LIMITS.categories || g.categories.some((c) => typeof c !== 'string' || !c || c.length > 60))
      errors.push(`«${g.name}» må ha minst én stilling.`);
    for (const c of g.categories) {
      if (categories.has(c)) errors.push('En stilling kan bare høre til én stillingsgruppe.');
      categories.add(c);
    }
    const ok = (n: unknown) => Number.isInteger(n) && (n as number) >= 0 && (n as number) <= STAFFING_LEVEL_LIMITS.threshold;
    if (!ok(g.vulnerableBelow) || !ok(g.criticalBelow)) errors.push(`Tersklene for «${g.name}» må være hele tall mellom 0 og ${STAFFING_LEVEL_LIMITS.threshold}.`);
    else if (g.criticalBelow > g.vulnerableBelow) errors.push(`«${g.name}»: grensen for svært sårbar kan ikke være over grensen for sårbar.`);
  }
  return errors;
}

// ---------------------------------------------------------------------------
// Oppsettet for OUS Klinisk farmakologi
// ---------------------------------------------------------------------------

/** Teksten ved endring av godkjent ferie i OUS Klinisk farmakologi (bestillingen 18.12.2026). */
export const PILOT_CHANGE_NOTICE = 'Du må informere leder og sørge for at endringen også registreres i GAT.';

/**
 * Stillingsgruppene i OUS Klinisk farmakologi (Peder 18.12.2026): LIS og
 * overleger, sårbar under 3 og svært sårbar under 2 i hver. Stillingene er
 * nøklene `lis` og `overlege`, som migrasjonen gjør om til ID-ene i appen.
 */
export const PILOT_STAFFING_LEVELS: StaffingLevels = {
  groups: [
    { id: 'lis', name: 'LIS', categories: ['lis'], vulnerableBelow: 3, criticalBelow: 2 },
    { id: 'overleger', name: 'Overleger', categories: ['overlege'], vulnerableBelow: 3, criticalBelow: 2 },
  ],
};

/**
 * Regelsettet med ferieplanleggingen slik OUS Klinisk farmakologi har den
 * (`*_personal_ferie_grunnmur.sql`): Ønske om fri blir Ferie, med
 * GAT-henvisningen, og stillingsgruppene med stillingene `stillinger` gir
 * (nøkkel → ID i appen; en stilling som mangler, utelates, og en gruppe uten
 * stillinger utelates). Uten statusene er regelsettet uendret.
 */
export function withVacationPlanning<T extends Pick<RuleSet, 'statuses'>>(rules: T, stillinger: Readonly<Record<string, string | undefined>> = { lis: 'lis', overlege: 'overlege' }): T {
  const har = (id: string) => rules.statuses.some((s) => s.id === id);
  if (!har('onske-fri') || !har('ferie')) return rules;
  const groups: StaffingLevelGroup[] = PILOT_STAFFING_LEVELS.groups
    .map((g) => ({ ...g, categories: g.categories.map((c) => stillinger[c]).filter((c): c is string => !!c) }))
    .filter((g) => g.categories.length);
  return {
    ...rules,
    vacation: { wishStatus: 'onske-fri', vacationStatus: 'ferie', changeNotice: PILOT_CHANGE_NOTICE },
    ...(groups.length ? { staffingLevels: { groups } } : {}),
  };
}

// ---------------------------------------------------------------------------
// Ønskene og vurderingene
// ---------------------------------------------------------------------------

/** Arten av et ferieønske: et ønske om fri, eller ferie medarbeideren har registrert selv uten godkjenning. */
export type Onskeart = 'onske' | 'ferie';

/** En foreløpig vurdering. Utelatt: ikke vurdert. */
export type Vurdering = 'godkjenn' | 'avvis';

/** Navnene på vurderingene i knapperekken, i rekkefølgen de står. */
export const VURDERINGSNAVN: Readonly<Record<Vurdering | 'ingen', string>> = { ingen: 'Ikke vurdert', godkjenn: 'Godkjenn', avvis: 'Avvis' };

/** En del av et ønske med vurderingen sin (hele ønsket når det ikke er delt opp). */
export interface Onskedel {
  fra: IsoDate;
  til: IsoDate;
  vurdering?: Vurdering;
}

/**
 * Delene et ønske kan lagres med: sammenhengende dag for dag, i rekkefølge,
 * fra ønskets første til siste dag. `null` når de er gyldige, ellers meldingen.
 */
export function delefeil(onske: { fra: IsoDate; til: IsoDate }, deler: readonly Onskedel[]): string | null {
  if (!deler.length || deler.length > 60) return 'Ønsket må ha 1–60 deler.';
  if (deler[0]!.fra !== onske.fra || deler.at(-1)!.til !== onske.til) return 'Delene må dekke hele ønsket.';
  for (let i = 0; i < deler.length; i++) {
    const d = deler[i]!;
    if (d.fra > d.til) return 'En del kan ikke slutte før den begynner.';
    if (i > 0 && addDays(deler[i - 1]!.til, 1) !== d.fra) return 'Delene må følge rett etter hverandre.';
  }
  return null;
}

/** Den samme oppdelingen og de samme vurderingene? */
export const sammeDeler = (a: readonly Onskedel[], b: readonly Onskedel[]): boolean =>
  a.length === b.length && a.every((d, i) => d.fra === b[i]!.fra && d.til === b[i]!.til && d.vurdering === b[i]!.vurdering);
