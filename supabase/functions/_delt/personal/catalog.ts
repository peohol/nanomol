import type { AllocationSettings, Person, RuleSet, StaffingKind, StaffingRequirement, StatusDefinition, StatusGroup, WorkCalendar } from './types.ts';

/**
 * Pilotoppsettet for det første fagmiljøet (OUS Klinisk farmakologi) og de
 * generelle standardene. Oppsettet er data, ikke kode: et annet fagmiljø kan
 * få andre statuser, visningsgrupper, arbeidsdager og bemanningsbehov uten
 * endringer i regelmotoren eller vaktfordelingen (K-KON-2). I OUSFAR lagres
 * det som versjonert konfigurasjon per fagmiljø (P2b); her er startverdiene.
 *
 * Uten kombinasjoner i katalogen har en medarbeider høyst én status per dag.
 * Hvilke statuser som kan stå sammen samme dag, er data i katalogen
 * (`combinesWith`, `repeatable`, `displayPriority`, #1028); reglene for OUS
 * Klinisk farmakologi gir `withCombinations`.
 *
 * Statuskatalogen følger vedtaket 27.11.2026 (B17, docs/personal.md §6.2 og
 * §7.2): Fri er slått sammen med Ferie, som har solikon og gir vaktfritak,
 * og visningsgruppene er Til stede, Jobber et annet sted og Fraværende.
 */

export const STATUS_IDS = {
  duty1: 'vakt1',
  duty2: 'vakt2',
  referent: 'referent',
  training: 'opplaering',
  away: 'borte',
  vacation: 'ferie',
  homeOffice: 'hjemmekontor',
  research: 'forskning',
  teaching: 'undervisning',
  timeOff: 'avspasering',
  wishOff: 'onske-fri',
  // Møte med vaktvalget (#878): hovedstatusen er svaret «Nei», variantene «Bare vakt 2» og «Ja».
  meeting: 'mote',
  meetingDuty2: 'mote-vakt2',
  meetingDuty: 'mote-vakt',
  // Undervisning med vaktvalget (#1028) i fagmiljøer med flere statuser samme dag (`withTeachingDutyChoice`).
  teachingDuty2: 'undervisning-vakt2',
  teachingDuty: 'undervisning-vakt',
} as const;

export const GROUP_IDS = {
  present: 'tilstede',
  elsewhere: 'annetsted',
  absent: 'fravaer',
} as const;

const S = STATUS_IDS;
const G = GROUP_IDS;

/** Pilotens visningsgrupper i fast rekkefølge (B17). */
export const DEFAULT_GROUPS: StatusGroup[] = [
  { id: G.present, name: 'Til stede' },
  { id: G.elsewhere, name: 'Jobber et annet sted' },
  { id: G.absent, name: 'Fraværende' },
];

type StatusData = Omit<StatusDefinition, 'active' | 'uniquePerDay' | 'requiresQualification'> & Partial<Pick<StatusDefinition, 'uniquePerDay' | 'requiresQualification'>>;
const status = (s: StatusData): StatusDefinition => ({ uniquePerDay: false, requiresQualification: false, active: true, ...s });

export const DEFAULT_STATUSES: StatusDefinition[] = [
  status({ id: S.duty1, name: 'Vakt 1', group: G.present, present: true, highlighted: true, icon: 'shield-1', tone: 'green', uniquePerDay: true, requiresQualification: true, description: 'Førstevakt.' }),
  status({ id: S.duty2, name: 'Vakt 2', group: G.present, present: true, highlighted: true, icon: 'shield-2', tone: 'blue', uniquePerDay: true, requiresQualification: true, description: 'Andrevakt.' }),
  // Én referent per dag (Peder 27.11.2026). I standardoppsettet manuell; OUS Klinisk farmakologi fordeler den som lettere oppgave (`withReferentTask`, §6.4).
  status({ id: S.referent, name: 'Referent', group: G.present, present: true, highlighted: true, icon: 'pencil', tone: 'violet', uniquePerDay: true }),
  status({ id: S.training, name: 'Opplæring', group: G.present, present: true, icon: 'bulb', tone: 'teal', dutyExemption: 'always', description: 'Gir vaktfritak: ingen forventede vakter disse dagene.' }),
  status({ id: S.homeOffice, name: 'Hjemmekontor', group: G.elsewhere, present: false, icon: 'house', tone: 'slate' }),
  // Forskning, Undervisning og Ønske om fri gir vaktfritak (Peder 21.12.2026, B24 i docs/personal.md §8.12).
  status({ id: S.research, name: 'Forskning', group: G.elsewhere, present: false, icon: 'microscope', tone: 'rose', dutyExemption: 'always' }),
  status({ id: S.teaching, name: 'Undervisning', group: G.elsewhere, present: false, icon: 'cap', tone: 'sky', dutyExemption: 'always' }),
  status({ id: S.away, name: 'Borte', group: G.absent, present: false, icon: 'cross', tone: 'red', dutyExemption: 'administrative', indefinite: true, description: 'Ikke til stede, også ordinære arbeidsfrie dager ved deltid. Ingen grunn registreres. En administrator kan innvilge vaktfritak.', shieldsFromRequests: true }),
  status({ id: S.vacation, name: 'Ferie', group: G.absent, present: false, icon: 'sun', tone: 'gold', dutyExemption: 'always', description: 'Faktisk ferie, også ulønnet ferie. Gir vaktfritak: ingen forventede vakter disse dagene.', shieldsFromRequests: true }),
  status({ id: S.timeOff, name: 'Avspasering', group: G.absent, present: false, icon: 'clock', tone: 'amber', shieldsFromRequests: true }),
  status({ id: S.wishOff, name: 'Ønske om fri', group: G.absent, present: false, icon: 'question', tone: 'gold', wish: true, dutyExemption: 'always', description: 'Regnes som fravær i vaktfordelingen, men vises annerledes enn registrert fravær.' }),
  // Møte (#878, docs/personal.md §6.3): sist i katalogen, så indeksene til de andre står; i gruppen Til stede står den sist.
  ...withVariants(
    status({ id: S.meeting, name: 'Møte', group: G.present, present: true, icon: 'kaffe', tone: 'amber', acceptsDuties: [], description: 'Et møte i løpet av dagen. Svaret på «Kan du ha vakt denne dagen?» avgjør om den automatiske fordelingen kan gi vakt.' }),
    { id: S.meetingDuty2, acceptsDuties: [S.duty2] },
    { id: S.meetingDuty, acceptsDuties: [S.duty1, S.duty2] },
  ),
];

/**
 * Hovedstatusen med variantene for de andre svarene på vaktvalget (#878):
 * variantene ser ut som hovedstatusen og skiller seg bare i ID og
 * `acceptsDuties` (`validateRules` krever det). Vaktfritaket følger bare
 * hovedstatusen, svaret «Nei»: et svar som godtar vakter, gir aldri vaktfritak
 * (B24).
 */
export function withVariants(base: StatusDefinition, ...variants: { id: string; acceptsDuties: string[] }[]): StatusDefinition[] {
  const { description: _d, dutyExemption: _x, ...look } = base;
  return [base, ...variants.map((v) => ({ ...look, ...v, variantOf: base.id }))];
}

/**
 * Er statusen fravær (visningsgruppen Fraværende)? Bare visning: hvilke
 * statuser som får sluttdato i dag og på forsiden, «Fraværende» i måneden og
 * «Borte hele uken» (#843). Påvirker ingen beregning.
 */
export const isAbsence = (def: Pick<StatusDefinition, 'group'> | undefined): boolean => def?.group === GROUP_IDS.absent;

// ---------------------------------------------------------------------------
// Vaktvalget (#878, docs/personal.md §6.3)
// ---------------------------------------------------------------------------

/**
 * Statusen som vises og velges for `statusId`: hovedstatusen for en variant
 * av vaktvalget, ellers statusen selv. Bare visning og valg; fordelingen
 * bruker hver variants egne `acceptsDuties`.
 */
export function statusFamily(rules: Pick<RuleSet, 'statuses'>, statusId: string): string {
  return rules.statuses.find((s) => s.id === statusId)?.variantOf ?? statusId;
}

/** Statusene som vises og velges for seg: alle unntatt variantene av vaktvalget. */
export const isListedStatus = (def: Pick<StatusDefinition, 'variantOf'>): boolean => def.variantOf === undefined;

/** Kan den automatiske fordelingen legge vakten `dutyId` over statusen? */
export const acceptsDuty = (def: Pick<StatusDefinition, 'acceptsDuties'> | undefined, dutyId: string): boolean => def?.acceptsDuties?.includes(dutyId) ?? false;

/** Ett svar på «Kan du ha vakt denne dagen?»: statusen som står for svaret, og merket («Ja», «Bare vakt 2», «Nei»). */
export interface DutyChoice {
  statusId: string;
  label: string;
}

export const DUTY_QUESTION = 'Kan du ha vakt denne dagen?';

/**
 * Vaktene svarene på vaktvalget kan gjelde: alle bemannede vakter (ikke de
 * lettere oppgavene, docs/personal.md §6.4) og alle vakter et av svarene
 * godtar, i rekkefølgen statusene har i regelsettet. Et svar som godtar en
 * vakt uten bemanningsbehov nå, beholder dermed merket sitt.
 */
function choiceDuties(rules: Pick<RuleSet, 'statuses' | 'staffing'>, members: readonly StatusDefinition[]): string[] {
  const ids = new Set([...rules.staffing.filter((r) => staffingKind(r) === 'duty').map((r) => r.statusId), ...members.flatMap((s) => s.acceptsDuties ?? [])]);
  return rules.statuses.filter((s) => ids.delete(s.id)).map((s) => s.id).concat([...ids]);
}

/** Kan personen ha minst én av vaktene (kvalifikasjonen, der vakten krever den)? */
const mayTakeAny = (rules: Pick<RuleSet, 'statuses'>, duties: readonly string[], person: Pick<Person, 'qualifications'>): boolean =>
  duties.some((id) => {
    const def = rules.statuses.find((s) => s.id === id);
    return !!def && (!def.requiresQualification || person.qualifications.includes(id));
  });

/**
 * Svarene på vaktvalget for statusen (eller en variant av den), fra flest
 * vakter til ingen, eller `null` når statusen ikke har vaktvalg, eller når
 * `person` ikke kan ha noen av vaktene (da betyr svaret ingenting). Merket er
 * avledet av vaktene svaret godtar, blant alle vaktene svarene kan gjelde
 * (`choiceDuties`): alle gir «Ja», ingen «Nei», ellers «Bare» og navnene
 * («Bare vakt 2»). Merkene står dermed fast når et bemanningsbehov fjernes.
 */
export function dutyChoices(rules: Pick<RuleSet, 'statuses' | 'staffing'>, statusId: string, person?: Pick<Person, 'qualifications'>): DutyChoice[] | null {
  const family = statusFamily(rules, statusId);
  const members = rules.statuses.filter((s) => s.acceptsDuties && (s.id === family || s.variantOf === family));
  if (!members.some((s) => s.id === family)) return null;
  const duties = choiceDuties(rules, members);
  if (person && !mayTakeAny(rules, duties, person)) return null;
  const nameOf = (id: string) => rules.statuses.find((s) => s.id === id)?.name ?? id;
  const label = (accepts: readonly string[]): string => {
    if (!accepts.length) return 'Nei';
    if (duties.every((id) => accepts.includes(id))) return 'Ja';
    const names = duties.filter((id) => accepts.includes(id)).map((id) => nameOf(id).toLowerCase());
    return `Bare ${names.length > 1 ? `${names.slice(0, -1).join(', ')} og ${names.at(-1)}` : names[0]}`;
  };
  return [...members]
    .sort((a, b) => b.acceptsDuties!.length - a.acceptsDuties!.length)
    .map((s) => ({ statusId: s.id, label: label(s.acceptsDuties!) }));
}

/**
 * Svaret på vaktvalget som godtar vaktene `dutyIds` medarbeideren alt har samme dag (#1028): en status med
 * vaktvalg som legges til ved siden av en vakt, sier at vakten er i orden («Ja» eller «Bare vakt 2»), og det
 * snevreste svaret som godtar dem alle, velges. Uten vaktvalg, uten vakter eller uten et slikt svar: `statusId`.
 */
export function answerAccepting(rules: Pick<RuleSet, 'statuses' | 'staffing'>, statusId: string, dutyIds: readonly string[]): string {
  if (!dutyIds.length) return statusId;
  const choices = dutyChoices(rules, statusId);
  if (!choices) return statusId;
  const accepts = (id: string) => rules.statuses.find((s) => s.id === id)?.acceptsDuties ?? [];
  const fits = choices.filter((c) => dutyIds.every((d) => accepts(c.statusId).includes(d)));
  return fits.at(-1)?.statusId ?? statusId;
}

/** Mandag–fredag, ikke norske helligdager (piloten). */
export const DEFAULT_WORK_CALENDAR: WorkCalendar = {
  weekdays: [true, true, true, true, true, false, false],
  holidays: false,
};

/** Arbeidskalenderen i et regelsett, med standarden når den mangler. */
export function workCalendarOf(rules: RuleSet): WorkCalendar {
  return rules.workCalendar ?? DEFAULT_WORK_CALENDAR;
}

/**
 * Startverdier for det første fagmiljøet: vakt 1 fordeles omtrent 2:1 mellom
 * LIS og overleger, vakt 2 omvendt, og vakt 1 er mer belastende. Dette er
 * konfigurasjon (data), ikke regler i fordelingsmotoren, og kan endres av
 * lokal administrator.
 */
export const DEFAULT_ALLOCATION_WEIGHTS: Record<string, Pick<StaffingRequirement, 'categoryWeights' | 'load'>> = {
  [S.duty1]: { categoryWeights: { lis: 2, overlege: 1 }, load: 1.5 },
  [S.duty2]: { categoryWeights: { lis: 1, overlege: 2 }, load: 1 },
};

/** Én vakt 1 og én vakt 2 per vanlig arbeidsdag (man–fre, ikke helligdager). */
export const DEFAULT_STAFFING: StaffingRequirement[] = [
  { statusId: S.duty1, perWeekday: [1, 1, 1, 1, 1, 0, 0], onHolidays: false, ...DEFAULT_ALLOCATION_WEIGHTS[S.duty1] },
  { statusId: S.duty2, perWeekday: [1, 1, 1, 1, 1, 0, 0], onHolidays: false, ...DEFAULT_ALLOCATION_WEIGHTS[S.duty2] },
];

/** Fordelingsmåten til et bemanningsbehov: `duty` når den ikke er oppgitt (docs/personal.md §6.4). */
export const staffingKind = (req: Pick<StaffingRequirement, 'kind'> | undefined): StaffingKind => (req?.kind === 'task' ? 'task' : 'duty');

// --- Statusenes roller (A1-03, #1114; docs/personal-database.md, «Statusenes roller») -------------

/** Rollen en status har i planleggingen. */
export type Rolle = 'vakt' | 'oppgave' | 'uthevet' | 'vanlig';

/**
 * Hva en status er i planleggingen: den ene klassifiseringen fordelingen, kladden, periodeplanen, Min plan,
 * påminnelsene, gjentakelsene og kalenderabonnementet bygger på, så samme registrering aldri er «vakt» ett sted og
 * «øvrig status» et annet uten at det er bestemt her.
 */
export interface Statusrolle {
  /**
   * `vakt`: et bemanningsbehov som fordeles som vakt (Vakt 1 og 2); `oppgave`: et bemanningsbehov som fordeles som
   * lettere oppgave (Referent, `kind: 'task'`, §6.4); `uthevet`: fremhevet uten bemanningsbehov; ellers `vanlig`.
   */
  rolle: Rolle;
  /** Bemanningsbehovet er over null minst én ukedag, og statusen finnes i katalogen: fordelingen og kladden (SQL `personal.fordeles`). */
  fordeles: boolean;
  /** En vakt som fordeles: «vakter» i kalenderabonnementet og i Min plan. Referent er ikke med (personal-kalenderabonnement.md §2). */
  vakt: boolean;
  /** Fremhevet (`highlighted`): står først i dagen og som vakt i Min plan. */
  fremhevet: boolean;
  /** Fremhevet og aktiv: oppgavene påminnelsene kan gjelde (SQL `personal.er_oppgave`). */
  paaminnes: boolean;
  /** Tar en plass: har et bemanningsbehov (også med null) eller står høyst én per dag. Telles per vakttype i periodeplanen. */
  plass: boolean;
  /** Står én og én dag: tar en plass eller er fremhevet, og kan derfor ikke gjentas eller gjelde på ubestemt tid (§2.3). */
  enkeltvis: boolean;
}

/** Bemanningsbehovet er over null minst én ukedag. */
export const harBehov = (r: Pick<StaffingRequirement, 'perWeekday'>): boolean => r.perWeekday.some((n) => n > 0);

type Rolleregler = Pick<RuleSet, 'statuses' | 'staffing'>;
const rollelager = new WeakMap<Rolleregler, Map<string, Statusrolle>>();

function lagRolle(rules: Rolleregler, statusId: string): Statusrolle {
  const def = rules.statuses.find((s) => s.id === statusId);
  const krav = rules.staffing.filter((r) => r.statusId === statusId);
  const arter = new Set(krav.map(staffingKind));
  const fremhevet = def?.highlighted === true;
  const fordeles = !!def && krav.some(harBehov);
  const rolle: Rolle = arter.has('duty') ? 'vakt' : arter.has('task') ? 'oppgave' : fremhevet ? 'uthevet' : 'vanlig';
  const plass = krav.length > 0 || def?.uniquePerDay === true;
  return {
    rolle,
    fordeles,
    vakt: fordeles && krav.some((r) => staffingKind(r) === 'duty' && harBehov(r)),
    fremhevet,
    paaminnes: fremhevet && def?.active === true,
    plass,
    enkeltvis: plass || fremhevet,
  };
}

/** Rollen til statusen i regelsettet (huskes per regelsett, som ikke endres). */
export function statusrolle(rules: Rolleregler, statusId: string): Statusrolle {
  let roller = rollelager.get(rules);
  if (!roller) rollelager.set(rules, (roller = new Map()));
  let r = roller.get(statusId);
  if (!r) roller.set(statusId, (r = lagRolle(rules, statusId)));
  return r;
}

/** Statusene i regelsettet (i katalogen eller med bemanningsbehov) som har rollen `hvilken`. */
export function statuserMed(rules: Rolleregler, hvilken: (r: Statusrolle) => boolean): Set<string> {
  const ids = new Set([...rules.statuses.map((s) => s.id), ...rules.staffing.map((r) => r.statusId)]);
  return new Set([...ids].filter((id) => hvilken(statusrolle(rules, id))));
}

/** Bemanningsbehovene som fordeles (eventuelt bare som `kind`): statusen finnes, og behovet er over null minst én ukedag. */
export function fordelteBehov(rules: Rolleregler, kind?: StaffingKind): StaffingRequirement[] {
  return rules.staffing.filter((r) => harBehov(r) && statusrolle(rules, r.statusId).fordeles && (!kind || staffingKind(r) === kind));
}

/** Statusene i regelsettet som har bemanningsbehov og fordeles som lettere oppgaver (`kind: 'task'`). */
export function taskStatusIds(rules: Rolleregler): Set<string> {
  return statuserMed(rules, (r) => r.rolle === 'oppgave');
}

/**
 * Referent som lettere oppgave (Peder 17.12.2026, docs/personal.md §6.4): én
 * hver torsdag som er ordinær arbeidsdag, ikke på helligdager. Konfigurasjon
 * for OUS Klinisk farmakologi (og Sandkasse), ikke en del av standardoppsettet.
 */
export const REFERENT_TASK: StaffingRequirement = { statusId: S.referent, perWeekday: [0, 0, 0, 1, 0, 0, 0], onHolidays: false, kind: 'task' };

/**
 * Regelsettet med referentordningen (§6.4), slik migrasjonen gir det OUS
 * Klinisk farmakologi: Referent krever kvalifikasjon og har bemanningsbehovet
 * `REFERENT_TASK`. Uten statusen Referent er regelsettet uendret.
 */
export function withReferentTask<T extends Pick<RuleSet, 'statuses' | 'staffing'>>(rules: T): T {
  if (!rules.statuses.some((s) => s.id === S.referent)) return rules;
  return {
    ...rules,
    statuses: rules.statuses.map((s) => (s.id === S.referent ? { ...s, requiresQualification: true } : s)),
    staffing: [...rules.staffing.filter((r) => r.statusId !== S.referent), structuredClone(REFERENT_TASK)],
  };
}

// ---------------------------------------------------------------------------
// Flere statuser samme dag (#1028, docs/personal.md §6.5)
// ---------------------------------------------------------------------------

/**
 * Hvilke statuser som kan stå sammen samme dag i OUS Klinisk farmakologi
 * (Peder 17.12.2026). Symmetrisk; Ferie, Borte, Avspasering og Ønske om fri
 * kombineres ikke med noe og står derfor ikke her.
 */
export const PILOT_COMBINATIONS: Readonly<Record<string, readonly string[]>> = {
  [S.homeOffice]: [S.research, S.teaching, S.meeting],
  [S.research]: [S.homeOffice, S.teaching, S.meeting],
  [S.teaching]: [S.homeOffice, S.research, S.meeting, S.training, S.referent, S.duty1, S.duty2],
  [S.training]: [S.meeting, S.teaching],
  [S.meeting]: [S.homeOffice, S.research, S.teaching, S.training, S.referent, S.duty1, S.duty2],
  [S.referent]: [S.meeting, S.teaching],
  [S.duty1]: [S.meeting, S.teaching],
  [S.duty2]: [S.meeting, S.teaching],
};

/** Statusene som kan stå flere ganger samme dag (flere møter, flere undervisninger). */
export const PILOT_REPEATABLE: readonly string[] = [S.meeting, S.teaching];

/** Den visuelle prioriteten: hvilken status som vises først når plassen er begrenset. */
export const PILOT_DISPLAY_PRIORITY: readonly string[] = [S.duty1, S.duty2, S.referent, S.vacation, S.away, S.timeOff, S.wishOff, S.training, S.homeOffice, S.research, S.teaching, S.meeting];

/** Beskrivelsen av Undervisning med vaktvalget, som Møte (#1028, §6.5). */
export const TEACHING_DESCRIPTION = 'Undervisning i løpet av dagen. Svaret på «Kan du ha vakt denne dagen?» avgjør om den automatiske fordelingen kan gi vakt.';

/**
 * Undervisning med «Kan du ha vakt denne dagen?» (#1028, personal.md §6.5): som Møte (#878) blir Undervisning svaret
 * «Nei», med variantene «Bare vakt 2» og «Ja» sist i katalogen. Uten Undervisning, Vakt 1 eller Vakt 2, eller når
 * Undervisning alt har vaktvalg, er regelsettet uendret. Databasen gjør det samme
 * (`*_personal_pilot_flere_statuser.sql`; en test holder dem like).
 */
export function withTeachingDutyChoice<T extends Pick<RuleSet, 'statuses'>>(rules: T): T {
  const has = (id: string) => rules.statuses.some((s) => s.id === id);
  const teaching = rules.statuses.find((s) => s.id === S.teaching);
  if (!teaching || teaching.acceptsDuties || !has(S.duty1) || !has(S.duty2) || rules.statuses.some((s) => s.variantOf === S.teaching)) return rules;
  const base: StatusDefinition = { ...teaching, acceptsDuties: [], ...(teaching.description ? {} : { description: TEACHING_DESCRIPTION }) };
  const [, ...variants] = withVariants(base, { id: S.teachingDuty2, acceptsDuties: [S.duty2] }, { id: S.teachingDuty, acceptsDuties: [S.duty1, S.duty2] });
  return { ...rules, statuses: [...rules.statuses.map((s) => (s.id === S.teaching ? base : s)), ...variants] };
}

/** Statusene som fikk vaktfritak 21.12.2026 (Peder, B24 i docs/personal.md §8.12): Forskning, Undervisning og Ønske om fri. */
export const EXEMPT_SINCE_B24: readonly string[] = [S.research, S.teaching, S.wishOff];

/**
 * Regelsettet med vaktfritak på Forskning, Undervisning og Ønske om fri (B24),
 * slik `*_personal_vaktfritak_b24.sql` gir de lagrede oppsettene en ny versjon
 * (testen holder dem like). Fritaket legges på hovedstatusen, ikke på svarene
 * på vaktvalget som godtar vakter. En status som alt har et vaktfritak, står.
 */
export function withB24Exemptions<T extends Pick<RuleSet, 'statuses'>>(rules: T): T {
  const ny = (s: StatusDefinition) => EXEMPT_SINCE_B24.includes(s.id) && isListedStatus(s) && !s.dutyExemption && !s.acceptsDuties?.length;
  if (!rules.statuses.some(ny)) return rules;
  return { ...rules, statuses: rules.statuses.map((s) => (ny(s) ? { ...s, dutyExemption: 'always' as const } : s)) };
}

/**
 * Statusene som skjermer fra vaktforespørsler (Peder 21.12.2026, docs/personal.md §6.7): Borte, Ferie og
 * Avspasering, der medarbeideren har fri fra arbeidet. Ønske om fri, Hjemmekontor, Forskning og Undervisning
 * skjermer ikke.
 */
export const SHIELDED_FROM_REQUESTS: readonly string[] = [S.away, S.vacation, S.timeOff];

/**
 * Regelsettet med skjermingen fra vaktforespørsler på statusene i `SHIELDED_FROM_REQUESTS`, slik
 * `*_personal_vaktforesporsler_skjerming.sql` gir de lagrede oppsettene en ny versjon (testen holder dem like).
 * En status som alt har valget, står.
 */
export function withRequestShielding<T extends Pick<RuleSet, 'statuses'>>(rules: T): T {
  const ny = (s: StatusDefinition) => SHIELDED_FROM_REQUESTS.includes(s.id) && s.shieldsFromRequests === undefined;
  if (!rules.statuses.some(ny)) return rules;
  return { ...rules, statuses: rules.statuses.map((s) => (ny(s) ? { ...s, shieldsFromRequests: true } : s)) };
}

/**
 * Flere statuser samme dag slik OUS Klinisk farmakologi har dem (#1028): Undervisning med vaktvalget og
 * kombinasjonene, gjentakelsene og den visuelle prioriteten. Det migrasjonen `*_personal_pilot_flere_statuser.sql`
 * gir piloten og Sandkasse.
 */
export const withMultipleStatuses = <T extends Pick<RuleSet, 'statuses' | 'displayPriority'>>(rules: T): T => withCombinations(withTeachingDutyChoice(rules));

/**
 * Regelsettet med kombinasjonene for OUS Klinisk farmakologi. Bare statusene
 * som finnes i katalogen, nevnes, så listene forblir symmetriske; variantene
 * av vaktvalget får hovedstatusens regler.
 */
export function withCombinations<T extends Pick<RuleSet, 'statuses' | 'displayPriority'>>(rules: T): T {
  const finnes = new Set(rules.statuses.filter(isListedStatus).map((s) => s.id));
  return {
    ...rules,
    statuses: rules.statuses.map((s) => {
      const familie = s.variantOf ?? s.id;
      const { combinesWith: _c, repeatable: _r, ...rest } = s;
      const liste = PILOT_COMBINATIONS[familie]?.filter((id) => finnes.has(id));
      return { ...rest, ...(liste?.length ? { combinesWith: [...liste] } : {}), ...(PILOT_REPEATABLE.includes(familie) ? { repeatable: true } : {}) };
    }),
    displayPriority: PILOT_DISPLAY_PRIORITY.filter((id) => finnes.has(id)),
  };
}

/**
 * Standardvekter for de myke målene i fordelingen. Utgangspunkt, ikke
 * vedtatte tall. Rekkefølgen i prioritet (Peder 26.11.2026): historisk
 * utjevning, avstand og jevn belastning høyt; rettferdighet i perioden
 * isolert sett og variasjon i ukedager lavere.
 *
 * Avstand er 8 (Peder 20.12.2026, #1200; 12 fra #1088 samme dag, før 6): to
 * Vakt 1 på rad koster da 12, også fredag og mandag. Med 12 og fredag–mandag
 * som dager på rad gikk avstand foran den historiske utjevningen i Peders
 * fasit (12 og 8 tidligere gir 3 og 7 nye); med 8 holder den, og vakt neste
 * arbeidsdag blir omtrent halvert i simuleringene uten at rettferdigheten
 * blir målbart dårligere (docs/personal-simulering.md §7.5).
 */
export const DEFAULT_ALLOCATION: AllocationSettings = {
  historyFairness: 20,
  periodFairness: 1,
  shortTerm: 2,
  spacing: 8,
  weekday: 0.5,
  mixedCategories: 3,
  historyDays: 365,
  shortWindowDays: 42,
  catchUpLimit: 50,
  stability: 0.5,
};

/**
 * Feltene i fordelingsinnstillingene som ikke er vekter, med grenser: antall
 * dager og prosent (hele tall). De andre feltene er vekter mellom 0 og 100.
 */
export const ALLOCATION_FIELD_LIMITS: Record<'historyDays' | 'shortWindowDays' | 'catchUpLimit', { min: number; max: number; label: string; unit: 'dager' | 'prosent' }> = {
  historyDays: { min: 28, max: 730, label: 'Tidshorisonten for historisk utjevning', unit: 'dager' },
  shortWindowDays: { min: 7, max: 120, label: 'Det korte vinduet', unit: 'dager' },
  catchUpLimit: { min: 0, max: 200, label: 'Største ekstra utjevning i én plan', unit: 'prosent' },
};

export const isAllocationLimitedField = (key: string): key is keyof typeof ALLOCATION_FIELD_LIMITS => Object.hasOwn(ALLOCATION_FIELD_LIMITS, key);

/** Fordelingsvektene i et regelsett, med standardverdier for det som mangler. */
export function allocationSettings(rules: RuleSet): AllocationSettings {
  return { ...DEFAULT_ALLOCATION, ...rules.allocation };
}

/** Første dag eksempelregelsettet gjelder fra. */
export const RULES_EPOCH = '2000-01-01';

export function defaultRuleSet(): RuleSet {
  return {
    version: 1,
    effectiveFrom: RULES_EPOCH,
    groups: structuredClone(DEFAULT_GROUPS),
    statuses: structuredClone(DEFAULT_STATUSES),
    workCalendar: structuredClone(DEFAULT_WORK_CALENDAR),
    staffing: structuredClone(DEFAULT_STAFFING),
  };
}

/**
 * Statusene gruppert etter visningsgruppe i oppsettets rekkefølge, med
 * katalogens rekkefølge innen hver gruppe, uten variantene av vaktvalget
 * (de velges med svaret, #878). Tomme grupper utelates. Bare visning:
 * grupperingen påvirker ingen beregning.
 */
export function statusesByGroup(rules: Pick<RuleSet, 'groups' | 'statuses'>, statuses: readonly StatusDefinition[] = rules.statuses): { group: StatusGroup; items: StatusDefinition[] }[] {
  return rules.groups.map((group) => ({ group, items: statuses.filter((s) => s.group === group.id && isListedStatus(s)) })).filter((g) => g.items.length);
}
