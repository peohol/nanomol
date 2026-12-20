import { isListedStatus } from './catalog.ts';
import { addDays, eachDay, todayIn } from './dates.ts';
import { calendarDayKind } from './people.ts';
import { lignerFodselsnummer } from './privacy.ts';
import { entryAt, peopleForDate, presenceOf, rulesForDate } from './rules.ts';
import type { CalendarEntry, IsoDate, PlannerState, RuleSet, StaffingLevelGroup, StaffingLevels, VacationSettings } from './types.ts';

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

// ---------------------------------------------------------------------------
// Bemanningen (#1047, docs/personal.md §6.6)
// ---------------------------------------------------------------------------

/** Nivået for en stillingsgruppe eller en dag: ordinær, sårbar (gul) eller svært sårbar (rød). */
export type Bemanningsniva = 'ordinar' | 'sarbar' | 'kritisk';

const NIVAORDEN: Readonly<Record<Bemanningsniva, number>> = { ordinar: 0, sarbar: 1, kritisk: 2 };

/** Det mest sårbare av nivåene (ordinær uten noen). */
export const verstNiva = (nivaer: Iterable<Bemanningsniva>): Bemanningsniva => {
  let v: Bemanningsniva = 'ordinar';
  for (const n of nivaer) if (NIVAORDEN[n] > NIVAORDEN[v]) v = n;
  return v;
};

/** Nivået for en gruppe med `antall` tilgjengelige: under `criticalBelow` svært sårbar, under `vulnerableBelow` sårbar. */
export const nivaFor = (g: Pick<StaffingLevelGroup, 'vulnerableBelow' | 'criticalBelow'>, antall: number): Bemanningsniva =>
  antall < g.criticalBelow ? 'kritisk' : antall < g.vulnerableBelow ? 'sarbar' : 'ordinar';

export interface Gruppetall {
  gruppe: string;
  /** Planlagt til stede. */
  antall: number;
  niva: Bemanningsniva;
  /** Medarbeiderne i gruppen dagen: de som er til stede, og de som er fraværende. */
  medlemmer: number;
  /**
   * De fraværende som har ønskestatusen (`vacation.wishStatus`) som
   * hovedstatus: et ønske som står i kalenderen, er ikke bekreftet avgjort
   * (godkjent blir det ferie, avvist tas det bort), så de kan fortsatt bli
   * til stede (#1156).
   */
  onsker: number;
}

/** Bemanningen en arbeidsdag: tilgjengelige per stillingsgruppe, i oppsettets rekkefølge, og den mest sårbare gruppen sitt nivå. */
export interface Bemanningsdag {
  dato: IsoDate;
  grupper: Gruppetall[];
  niva: Bemanningsniva;
}

/** Tallene per stilling en dag, før de summeres per stillingsgruppe. */
type Stillingstall = Pick<Gruppetall, 'antall' | 'medlemmer' | 'onsker'>;

/**
 * Tilgjengelige for ordinær bemanning per stillingsgruppe på arbeidsdagene i
 * tidsrommet (fagmiljøets arbeidskalender etter oppsettet som gjelder dagen):
 * planlagt til stede (`presenceOf`, hovedstatusen avgjør, hver medarbeider én
 * gang) med stillingen dagen. Kvalifikasjon for en vakt inngår ikke. Tom liste
 * uten stillingsgrupper i oppsettet. Hver gruppe har også hvor mange den har
 * dagen, og hvor mange av de fraværende som har et ønske ingen har avgjort.
 */
export function bemanningsdager(state: PlannerState, fra: IsoDate, til: IsoDate, today: IsoDate = todayIn(state.unit.timeZone)): Bemanningsdag[] {
  const ut: Bemanningsdag[] = [];
  for (const dato of eachDay(fra, til)) {
    const rules = rulesForDate(state, dato, today);
    const groups = rules.staffingLevels?.groups ?? [];
    if (!groups.length || calendarDayKind(dato, rules) !== 'work') continue;
    const onske = vacationOf(rules)?.wishStatus;
    const per = new Map<string, Stillingstall>();
    for (const p of peopleForDate(state, dato, today)) {
      const tilstede = presenceOf(state, p.id, dato, today);
      if (tilstede === 'off') continue;
      const t = per.get(p.categoryId) ?? { antall: 0, medlemmer: 0, onsker: 0 };
      per.set(p.categoryId, t);
      t.medlemmer += 1;
      if (tilstede === 'present') t.antall += 1;
      else if (onske && entryAt(state, p.id, dato)?.statusId === onske) t.onsker += 1;
    }
    const grupper = groups.map((g) => {
      const sum = (felt: keyof Stillingstall) => g.categories.reduce((n, c) => n + (per.get(c)?.[felt] ?? 0), 0);
      const antall = sum('antall');
      return { gruppe: g.id, antall, niva: nivaFor(g, antall), medlemmer: sum('medlemmer'), onsker: sum('onsker') };
    });
    ut.push({ dato, grupper, niva: verstNiva(grupper.map((g) => g.niva)) });
  }
  return ut;
}

/**
 * Scenarioene for bemanningen i fanen Ferie: `alle` regner alle uavklarte
 * ønsker som innvilget, `forelopige` bare dem som er foreløpig godkjent.
 */
export type Feriescenario = 'alle' | 'forelopige';

/** Det simuleringen trenger av et ønske: hvem, arten, datoene og delene med vurderingene. */
export interface Simulertonske {
  medarbeider: string;
  art: Onskeart;
  datoer: readonly IsoDate[];
  deler: readonly Onskedel[];
}

/** Vurderingen datoen har i ønsket (delen den ligger i). */
export const vurderingPaa = (o: Pick<Simulertonske, 'deler'>, dato: IsoDate): Vurdering | undefined =>
  o.deler.find((d) => d.fra <= dato && dato <= d.til)?.vurdering;

/**
 * Er datoen i ønsket innvilget i scenarioet? Med `alle` er hver dato det. Med
 * `forelopige` er en foreløpig godkjent dato det, et avvist ønske er det ikke,
 * og ferie medarbeideren har lagt inn selv uten vurdering står som den er
 * registrert (den er alt ferie); et ikke vurdert ønske om fri er det ikke.
 */
export function innvilgetI(scenario: Feriescenario, o: Simulertonske, dato: IsoDate): boolean {
  if (scenario === 'alle') return true;
  const v = vurderingPaa(o, dato);
  return v === 'godkjenn' || (v === undefined && o.art === 'ferie');
}

/**
 * Kalenderen slik den ville vært i scenarioet: en innvilget ønskedato får
 * feriestatusen (fravær), og en dato som ikke innvilges, regnes som om ønsket
 * ikke fantes (registreringen av ønsket, eller den avviste ferien, tas bort).
 * Andre registreringer står. Endrer aldri `state`.
 */
export function simulerFerie(state: PlannerState, onsker: readonly Simulertonske[], scenario: Feriescenario): PlannerState {
  const v = vacationOf(state.rules);
  if (!v || !onsker.length) return state;
  // Datoene per medarbeider og art: innvilget eller ikke.
  const utfall = new Map<string, boolean>();
  for (const o of onsker) for (const d of o.datoer) utfall.set(`${o.medarbeider}|${d}|${o.art === 'onske' ? v.wishStatus : v.vacationStatus}`, innvilgetI(scenario, o, d));
  if (!utfall.size) return state;
  const entries: CalendarEntry[] = [];
  for (const e of state.entries) {
    const u = utfall.get(`${e.personId}|${e.date}|${e.statusId}`);
    if (u === undefined) entries.push(e);
    else if (u) entries.push(e.statusId === v.vacationStatus ? e : { ...e, statusId: v.vacationStatus });
  }
  return { ...state, entries };
}

/** Sammenhengende arbeidsdager med samme nivå og de samme tallene i hver gruppe. */
export interface Sarbarperiode {
  fra: IsoDate;
  til: IsoDate;
  niva: Exclude<Bemanningsniva, 'ordinar'>;
  grupper: Gruppetall[];
  /** Arbeidsdagene i perioden. */
  dager: number;
}

/**
 * De sårbare periodene: påfølgende arbeidsdager (helger og fridager imellom
 * bryter ikke) som er sårbare eller svært sårbare, slått sammen bare når nivået
 * og tallet i hver gruppe er det samme, så en periode aldri viser tall som
 * ikke gjelder hver dag i den.
 */
export function sarbarePerioder(dager: readonly Bemanningsdag[]): Sarbarperiode[] {
  const ut: Sarbarperiode[] = [];
  let forrige: Bemanningsdag | undefined;
  for (const d of dager) {
    const siste = ut.at(-1);
    const sammenhengende = forrige !== undefined && siste !== undefined && siste.til === forrige.dato;
    forrige = d;
    if (d.niva === 'ordinar') continue;
    if (sammenhengende && siste.niva === d.niva && siste.grupper.every((g, i) => g.antall === d.grupper[i]?.antall)) {
      siste.til = d.dato;
      siste.dager += 1;
    } else ut.push({ fra: d.dato, til: d.dato, niva: d.niva, grupper: d.grupper, dager: 1 });
  }
  return ut;
}
