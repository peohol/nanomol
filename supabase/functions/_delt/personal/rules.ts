import { acceptsDuty, dutyChoices, staffingKind, statusFamily, taskStatusIds, workCalendarOf } from './catalog.ts';
import { brodager } from './forlop.ts';
import { MERKNADSKILLE } from './perioder.ts';
import { addDays, formatRange, holidayName, isValidRange, todayIn, weekdayIndex } from './dates.ts';
import { byDisplayPriority, canCombine, combinationErrors } from './kombinasjoner.ts';
import { hopperOver, type Gjentakelse } from './gjentakelse.ts';
import { calendarDayKind, DAY_KIND_LABELS, dayKind } from './people.ts';
import { checkNote, NOTE_MAX_LENGTH } from './privacy.ts';
import type { CalendarEntry, IsoDate, Person, PlannerState, RuleSet, StatusDefinition, TimeRange } from './types.ts';

/**
 * Regelmotoren for kalenderen. Rene funksjoner uten UI-avhengigheter.
 *
 * Grunnmodellen: en medarbeider kan ha flere registreringer samme dag når
 * katalogen sier at statusene kan kombineres (#1028, `kombinasjoner.ts`),
 * ellers høyst én; en status med `uniquePerDay` (vaktene og Referent) har
 * høyst én medarbeider per dag, og en annen bemannet oppgave har høyst
 * bemanningsbehovet (`staffingCap`). Alle endringer i kalenderen planlegges av
 * `planSet`, som sier hvilken registrering endringen gjelder, hvilke andre den
 * fortrenger fordi de ikke kan stå sammen med den, om den tar over en vakt fra
 * en annen, og om den bryter et krav (kvalifikasjon, arbeidsdag, klokkeslett,
 * merknad). Den samme vurderingen brukes av popoveren, flyttingen, flervalget
 * og vaktfordelingen.
 * Klokkeslett er bare tilleggsinformasjon og påvirker ingen regler.
 */

export type ViolationCode =
  | 'unknownPerson'
  | 'unknownStatus'
  | 'inactiveStatus'
  | 'inactivePerson'
  | 'notWorkday'
  | 'notQualified'
  | 'invalidTime'
  | 'note'
  /** Cellen har alt en status som hindrer den nye (bare der det ikke er lov å erstatte, som i vaktfordelingen). */
  | 'occupied'
  /** Vakttypen er alt tildelt en annen samme dag (bare der overtakelse ikke er lov). */
  | 'dutyTaken'
  /** Alle plassene for en bemannet oppgave med flere plasser er fylt samme dag. */
  | 'staffingFull'
  /** Vaktandel 0 %: tildeles ikke vakt automatisk (bare i vaktfordelingen). */
  | 'noDutyShare'
  /** Et svar på vaktvalget som ikke godtar en vakt som står samme dag (#1028). */
  | 'dutyAnswer';

export interface Violation {
  code: ViolationCode;
  message: string;
  /** Registreringen bruddet gjelder, hvis noen. */
  entryId?: string;
}

export interface EntryDraft {
  personId: string;
  date: IsoDate;
  statusId: string;
  /** Utelatt = hele dagen. */
  time?: TimeRange;
  note?: string;
  /**
   * Registreringen endringen gjelder (#1028): den endres eller erstattes, og
   * de andre samme dag står når de kan stå sammen med den nye statusen.
   * Utelatt: den samme statusen i cellen (når den bare kan stå én gang),
   * ellers en ny registrering ved siden av de andre.
   */
  entryId?: string;
}

export interface Cell {
  personId: string;
  date: IsoDate;
}

// ---------------------------------------------------------------------------
// Regelsett og medarbeidere per dato
// ---------------------------------------------------------------------------

/** Den siste av kandidatene (i lagringsrekkefølge) som gjelder fra datoen eller før; ellers den første. */
function inEffect<T extends { effectiveFrom: IsoDate }>(candidates: T[], date: IsoDate): T {
  let chosen: T | undefined;
  for (const c of candidates) if (c.effectiveFrom <= date) chosen = c;
  return chosen ?? candidates[0]!;
}

/**
 * Regelsettet som gjelder en dato. I dag og fremover gjelder det gjeldende
 * regelsettet. Tidligere dager vurderes etter regelsettet som gjaldt da,
 * slik at historikk og historisk vaktdekning ikke endres i etterkant.
 * Periodene følger likevel de samme reglene før og etter i dag
 * (`periodeRegler`, `periodenesBrodager`).
 */
export function rulesForDate(state: Pick<PlannerState, 'rules' | 'ruleVersions' | 'unit'>, date: IsoDate, today?: IsoDate): RuleSet {
  // Uten tidligere regelsett trengs ikke «i dag» (#1112).
  if (!state.ruleVersions.length || date >= (today ?? todayIn(state.unit.timeZone))) return state.rules;
  return inEffect([...state.ruleVersions, state.rules], date);
}

/**
 * Om en gjentakelse med regelen hopper over datoen fordi den er en fridag i
 * fagmiljøets arbeidskalender (#1159, `hopperOver`), som `personal.hoppes_over`
 * med `personal.regler_for`.
 */
export function hopperOverFridag(state: Pick<PlannerState, 'rules' | 'ruleVersions' | 'unit'>, regel: Gjentakelse, dato: IsoDate, today?: IsoDate): boolean {
  return hopperOver(regel, calendarDayKind(dato, rulesForDate(state, dato, today)));
}

/**
 * Regelsettet periodene følger, før og etter i dag likt (#989,
 * docs/personal-aktiviteter.md §14.10): hvilke statuser som kan være perioder
 * eller gjentas, og på ubestemt tid, hva som er en serieperiode, og om
 * periodene går over fridagene (`periodsBridgeDaysOff`), etter oppsettet som
 * gjelder nå, som i databasen (`personal.gjeldende_oppsett`). Bare hvilke
 * dager som er fridager, følger arbeidskalenderen for datoen
 * (`periodenesBrodager`).
 */
export const periodeRegler = (state: PlannerState): RuleSet => state.rules;

/**
 * Dagene periodene går over når de er tomme (`brodager`), før og etter i dag
 * likt: om periodene går over fridagene etter `periodeRegler`, og fridagene
 * etter arbeidskalenderen for datoen. Som `personal.er_brodag`.
 */
export const periodenesBrodager = (state: PlannerState, today: IsoDate = todayIn(state.unit.timeZone)): ((dato: IsoDate) => boolean) =>
  brodager(periodeRegler(state), (d) => rulesForDate(state, d, today));

/** Regelsettene som gjaldt minst én dag i tidsrommet, det som gjaldt første dag først. */
export function rulesInPeriod(state: PlannerState, from: IsoDate, to: IsoDate, today: IsoDate = todayIn(state.unit.timeZone)): RuleSet[] {
  const sets = new Set<RuleSet>([rulesForDate(state, from, today)]);
  for (const r of state.ruleVersions) if (r.effectiveFrom > from && r.effectiveFrom <= to) sets.add(rulesForDate(state, r.effectiveFrom, today));
  if (to >= today) sets.add(state.rules);
  return [...sets];
}

/** Regelsettet med et bestemt versjonsnummer, f.eks. versjonen en registrering ble lagret under. */
export function ruleSetByVersion(state: PlannerState, version: number): RuleSet | undefined {
  return state.rules.version === version ? state.rules : state.ruleVersions.find((r) => r.version === version);
}

/**
 * Medarbeiderlisten som gjelder en dato: kvalifikasjoner og om personen er
 * aktiv. Endringer gjelder fra dagen de lagres, så tidligere dager vurderes
 * etter det som gjaldt da.
 */
export function peopleForDate(state: PlannerState, date: IsoDate, today: IsoDate = todayIn(state.unit.timeZone)): Person[] {
  const coming = state.peopleSchedule ?? [];
  if ((date >= today || !state.peopleHistory.length) && !coming.length) return state.people;
  return inEffect([...state.peopleHistory, { effectiveFrom: state.peopleFrom, people: state.people }, ...coming], date).people;
}

/** Tilstanden sett fra en dato: samme registreringer, men med regler og medarbeidere slik de gjaldt da. */
export function atDate(state: PlannerState, date: IsoDate, today: IsoDate = todayIn(state.unit.timeZone)): PlannerState {
  const rules = rulesForDate(state, date, today);
  const people = peopleForDate(state, date, today);
  return rules === state.rules && people === state.people ? state : { ...state, rules, people };
}

/** Personen slik den var registrert på datoen; `undefined` hvis den ikke var registrert da. */
export function personAt(state: PlannerState, personId: string, date: IsoDate, today: IsoDate = todayIn(state.unit.timeZone)): Person | undefined {
  return personById(atDate(state, date, today), personId);
}

/** Medarbeidere som var registrert og aktive datoen, slik de var registrert da. */
export function activePeopleAt(state: PlannerState, date: IsoDate, today: IsoDate = todayIn(state.unit.timeZone)): Person[] {
  return peopleForDate(state, date, today).filter((p) => p.active);
}

/**
 * Medarbeidere som inngår i en periode: aktive på minst én dag i perioden
 * etter medarbeiderlisten som gjaldt dagen, eller med en registrering i
 * perioden. Rekkefølge og navn som i dagens liste, så radene er stabile.
 */
export function peopleInPeriod(state: PlannerState, start: IsoDate, end: IsoDate, today: IsoDate = todayIn(state.unit.timeZone)): Person[] {
  const ids = new Set<string>();
  const lists = new Set<Person[]>();
  for (let d = start; d <= end; d = addDays(d, 1)) lists.add(peopleForDate(state, d, today));
  for (const list of lists) for (const p of list) if (p.active) ids.add(p.id);
  for (const e of state.entries) if (e.date >= start && e.date <= end) ids.add(e.personId);
  return state.people.filter((p) => ids.has(p.id));
}

// ---------------------------------------------------------------------------
// Oppslag og indekser
// ---------------------------------------------------------------------------

const statusIndexCache = new WeakMap<StatusDefinition[], Map<string, StatusDefinition>>();
export function statusIndex(rules: RuleSet): Map<string, StatusDefinition> {
  let idx = statusIndexCache.get(rules.statuses);
  if (!idx) {
    idx = new Map(rules.statuses.map((s) => [s.id, s]));
    statusIndexCache.set(rules.statuses, idx);
  }
  return idx;
}

export function cellKey(personId: string, date: IsoDate): string {
  return `${date}|${personId}`;
}

const cellIndexCache = new WeakMap<CalendarEntry[], Map<string, CalendarEntry[]>>();
/** Registreringene per person og dato, i listens rekkefølge (#1028). Bygges én gang per versjon av listen. */
export function cellIndex(entries: CalendarEntry[]): Map<string, CalendarEntry[]> {
  let idx = cellIndexCache.get(entries);
  if (!idx) {
    idx = new Map();
    for (const e of entries) {
      const key = cellKey(e.personId, e.date);
      const list = idx.get(key);
      if (list) list.push(e);
      else idx.set(key, [e]);
    }
    cellIndexCache.set(entries, idx);
  }
  return idx;
}

const entryIndexCache = new WeakMap<CalendarEntry[], Map<string, CalendarEntry>>();
/**
 * Én registrering per person og dato: den første i listen. Med flere samme
 * dag (#1028) gir `entriesAt` alle og `entryAt` hovedstatusen.
 */
export function entryIndex(entries: CalendarEntry[]): Map<string, CalendarEntry> {
  let idx = entryIndexCache.get(entries);
  if (!idx) {
    idx = new Map();
    for (const [key, list] of cellIndex(entries)) idx.set(key, list[0]!);
    entryIndexCache.set(entries, idx);
  }
  return idx;
}

const dateIndexCache = new WeakMap<CalendarEntry[], Map<IsoDate, CalendarEntry[]>>();
export function entriesByDate(entries: CalendarEntry[]): Map<IsoDate, CalendarEntry[]> {
  let idx = dateIndexCache.get(entries);
  if (!idx) {
    idx = new Map();
    for (const e of entries) {
      const list = idx.get(e.date);
      if (list) list.push(e);
      else idx.set(e.date, [e]);
    }
    dateIndexCache.set(entries, idx);
  }
  return idx;
}

/** Det `entriesAt` trenger: registreringene, regelsettet og, når de finnes, de tidligere regelsettene. */
export type CellState = Pick<PlannerState, 'entries' | 'rules'> & Partial<Pick<PlannerState, 'ruleVersions' | 'unit'>>;

/** Regelsettet for datoen når tidligere regelsett er kjent (`rulesForDate`), ellers `state.rules`. */
const cellRules = (state: CellState, date: IsoDate, today?: IsoDate): RuleSet =>
  state.ruleVersions && state.unit ? rulesForDate(state as Pick<PlannerState, 'rules' | 'ruleVersions' | 'unit'>, date, today) : state.rules;

/**
 * Registreringene til en person en dag i visningsrekkefølgen (#1028,
 * `byDisplayPriority` etter regelsettet som gjelder datoen, som
 * `personal.cellens_ider`): hovedstatusen først. Tom liste: ingen status.
 * `today` er fagmiljøets «i dag»; den som slår opp mange celler, gir den (#1112).
 */
export function entriesAt(state: CellState, personId: string, date: IsoDate, today?: IsoDate): CalendarEntry[] {
  const list = cellIndex(state.entries).get(cellKey(personId, date));
  if (!list) return [];
  return list.length === 1 ? list : byDisplayPriority(cellRules(state, date, today), list);
}

/**
 * Hovedstatusen til en person en dag (den viktigste etter den visuelle
 * prioriteten, #1028), eller `undefined` (ingen status). Med høyst én
 * registrering per dag er det registreringen.
 */
export function entryAt(state: CellState, personId: string, date: IsoDate, today?: IsoDate): CalendarEntry | undefined {
  return entriesAt(state, personId, date, today)[0];
}

/**
 * Har personen statusen denne dagen (#1028)? Svarene på vaktvalget regnes som samme status (`statusFamily`). Dagen
 * kan ha andre statuser i tillegg: hovedstatusen (`entryAt`) svarer ikke på dette.
 */
export function hasStatusAt(state: CellState, personId: string, date: IsoDate, statusId: string): boolean {
  const rules = cellRules(state, date);
  const family = statusFamily(rules, statusId);
  return entriesAt(state, personId, date).some((e) => statusFamily(rules, e.statusId) === family);
}

/**
 * Registreringen slik den står nå (#1028): samme ID, ellers samme status samme dag (et bytte gir ny ID), ellers den
 * eneste registreringen den dagen. `undefined` når den er borte.
 */
export function currentEntry(state: CellState, entry: Pick<CalendarEntry, 'id' | 'personId' | 'date' | 'statusId'>): CalendarEntry | undefined {
  const list = cellIndex(state.entries).get(cellKey(entry.personId, entry.date)) ?? [];
  return list.find((e) => e.id === entry.id) ?? list.find((e) => e.statusId === entry.statusId) ?? (list.length === 1 ? list[0] : undefined);
}

const personIndexCache = new WeakMap<Person[], Map<string, Person>>();
export function personById(state: PlannerState, id: string): Person | undefined {
  let idx = personIndexCache.get(state.people);
  if (!idx) {
    idx = new Map(state.people.map((p) => [p.id, p]));
    personIndexCache.set(state.people, idx);
  }
  return idx.get(id);
}

/** Klokkeslettene for visning, eller null når registreringen gjelder hele dagen. */
export function timeText(entry: { time?: TimeRange }): string | null {
  return entry.time ? formatRange(entry.time) : null;
}

/**
 * Høyeste antall medarbeidere med statusen på datoen: 1 for en status som er
 * «én per dag», ellers bemanningsbehovet den dagen for en bemannet oppgave
 * (personal.md §7.2), og ingen grense (`undefined`) for andre statuser.
 */
export function staffingCap(rules: RuleSet, statusId: string, date: IsoDate): number | undefined {
  if (statusIndex(rules).get(statusId)?.uniquePerDay) return 1;
  return rules.staffing.some((r) => r.statusId === statusId) ? requiredCount(rules, statusId, date) : undefined;
}

/**
 * Feil i modellens faste krav for registreringene på én dato: statusene hos
 * hver medarbeider kan kombineres (#1028, `combinationErrors`; uten
 * kombinasjoner i katalogen høyst én status), og høyst `staffingCap`
 * medarbeidere per oppgave. `before` er datoens registreringer før
 * endringen: en dato som alt var over grensen (fordi behovet er senket
 * etterpå) eller hadde statuser som ikke lenger kan kombineres, kan endres så
 * lenge det ikke blir flere brudd. Tom liste betyr at kravene holder.
 */
export function invariantErrors(entries: CalendarEntry[], rules: RuleSet, date: IsoDate, before: readonly CalendarEntry[] = []): string[] {
  const errors: string[] = [];
  const cells = new Map<string, string[]>();
  const counts = new Map<string, number>();
  for (const e of entries) {
    const cell = cellKey(e.personId, e.date);
    cells.set(cell, [...(cells.get(cell) ?? []), e.statusId]);
    counts.set(e.statusId, (counts.get(e.statusId) ?? 0) + 1);
  }
  for (const [cell, statuses] of cells) {
    if (statuses.length < 2) continue;
    const earlier = new Set(combinationErrors(rules, before.filter((e) => cellKey(e.personId, e.date) === cell).map((e) => e.statusId)));
    for (const message of combinationErrors(rules, statuses)) if (!earlier.has(message)) errors.push(`${message.slice(0, -1)} (${date}).`);
  }
  for (const [statusId, n] of counts) {
    const cap = staffingCap(rules, statusId, date);
    if (cap === undefined || n <= Math.max(cap, before.filter((e) => e.statusId === statusId).length)) continue;
    const name = statusIndex(rules).get(statusId)?.name ?? 'Oppgaven';
    errors.push(cap === 1 ? `${name} er tildelt flere ${date}.` : `${name} har flere enn ${cap} ${date}.`);
  }
  return errors;
}

/**
 * Feilene i modellens faste krav (`invariantErrors`) for datoene i `next`,
 * med registreringene i `before` som utgangspunkt for grensene. Tom liste
 * betyr at kravene holder. Som `assertInvariants`, uten å kaste.
 */
export function transitionErrors(next: PlannerState, before: PlannerState | undefined, dates: Iterable<IsoDate>, today: IsoDate = todayIn(next.unit.timeZone)): string[] {
  const after = entriesByDate(next.entries);
  const prior = before ? entriesByDate(before.entries) : undefined;
  return [...new Set([...new Set(dates)].flatMap((d) => invariantErrors(after.get(d) ?? [], rulesForDate(next, d, today), d, prior?.get(d) ?? [])))];
}

// ---------------------------------------------------------------------------
// Krav til én status
// ---------------------------------------------------------------------------

/**
 * Krav som gjelder statusen alene for personen og dagen. `isNew`: statusen
 * tas i bruk nå (deaktiverte statuser og inaktive medarbeidere avvises).
 * Eksisterende registreringer vurderes uten disse, så historikk beholdes.
 */
function statusProblems(rules: RuleSet, person: Person | undefined, def: StatusDefinition | undefined, item: { date: IsoDate; time?: TimeRange; note?: string }, isNew: boolean): Violation[] {
  if (!person) return [{ code: 'unknownPerson', message: 'Ukjent medarbeider.' }];
  if (!def) return [{ code: 'unknownStatus', message: 'Ukjent status.' }];
  const v: Violation[] = [];
  if (isNew && !def.active) v.push({ code: 'inactiveStatus', message: `${def.name} er utgått og kan ikke velges.` });
  if (isNew && !person.active) v.push({ code: 'inactivePerson', message: `${person.name} er ikke aktiv.` });
  if (def.requiresQualification && !person.qualifications.includes(def.id)) {
    v.push({ code: 'notQualified', message: `${person.name} er ikke kvalifisert for ${def.name.toLowerCase()}.` });
  }
  // Statuser som regnes som fysisk til stede, gjelder arbeidsdager etter arbeidskalenderen (B17).
  if (def.present) {
    const kind = dayKind(person, item.date, rules);
    if (kind !== 'work') v.push({ code: 'notWorkday', message: `${def.name} gjelder arbeidsdager, og dagen er: ${DAY_KIND_LABELS[kind].toLowerCase()}.` });
  }
  if (item.time && !isValidRange(item.time)) v.push({ code: 'invalidTime', message: 'Klokkeslettene er ugyldige: «Til» må være etter «Fra».' });
  if (isNew) {
    const note = checkNote(item.note);
    if (!note.ok) v.push({ code: 'note', message: note.error! });
  }
  return v;
}

/**
 * Problemer med en eksisterende registrering under reglene og
 * medarbeiderlisten som gjelder dagen (se `rulesForDate`). Brukes til å
 * markere registreringer som er blitt ugyldige (f.eks. etter en endret
 * kvalifikasjon), uten å endre dem.
 */
export function entryProblems(state: PlannerState, entry: CalendarEntry, today: IsoDate = todayIn(state.unit.timeZone)): Violation[] {
  return problemsIn(atDate(state, entry.date, today), entry);
}

/** Som `entryProblems`, men med regelsettet allerede valgt. */
function problemsIn(state: PlannerState, entry: CalendarEntry): Violation[] {
  return statusProblems(state.rules, personById(state, entry.personId), statusIndex(state.rules).get(entry.statusId), entry, false).map((v) => ({ ...v, entryId: entry.id }));
}

export interface CellProblem {
  entry: CalendarEntry;
  problems: Violation[];
}

/** Alle ugyldige registreringer i et datointervall. */
export function invalidEntries(state: PlannerState, from: IsoDate, to: IsoDate, today: IsoDate = todayIn(state.unit.timeZone)): CellProblem[] {
  const out: CellProblem[] = [];
  for (const e of state.entries) {
    if (e.date < from || e.date > to) continue;
    const problems = entryProblems(state, e, today);
    if (problems.length) out.push({ entry: e, problems });
  }
  return out;
}

// ---------------------------------------------------------------------------
// Planlegging av en endring
// ---------------------------------------------------------------------------

/** Er statusen en vakt som fordeles (ikke en lettere oppgave som Referent)? */
const isDuty = (rules: RuleSet, statusId: string): boolean => rules.staffing.some((r) => r.statusId === statusId && staffingKind(r) === 'duty');

/**
 * Vaktene som står i cellen (#1028), unntatt `except`: dem et svar på vaktvalget ved siden av må godta
 * (`answerAccepting`).
 */
export function dutiesAt(state: PlannerState, cell: Cell, except: ReadonlySet<string> = new Set()): string[] {
  return entriesAt(state, cell.personId, cell.date)
    .filter((e) => !except.has(e.id) && isDuty(state.rules, e.statusId))
    .map((e) => e.statusId);
}

/**
 * Bruddet når `def` havner ved siden av registreringene `beside` og et svar på vaktvalget ikke godtar en vakt der
 * (#1028): `def` er svaret og en av dem en vakt, eller `def` er vakten og en av dem et svar. Ellers `null`.
 */
function dutyAnswerViolation(rules: RuleSet, def: StatusDefinition, beside: readonly CalendarEntry[]): Violation | null {
  const statuses = statusIndex(rules);
  const name = (id: string) => statuses.get(id)?.name ?? id;
  const answer = (id: string) => dutyChoices(rules, id)?.find((c) => c.statusId === id)?.label;
  if (dutyChoices(rules, def.id)) {
    const duty = beside.find((e) => isDuty(rules, e.statusId) && !acceptsDuty(def, e.statusId));
    if (duty)
      return { code: 'dutyAnswer', message: `${name(duty.statusId)} står denne dagen, og svaret godtar den ikke. Velg et svar som godtar vakten, eller fjern vakten først.`, entryId: duty.id };
  }
  if (isDuty(rules, def.id)) {
    const svar = beside.find((e) => dutyChoices(rules, e.statusId) && !acceptsDuty(statuses.get(e.statusId), def.id));
    if (svar)
      return {
        code: 'dutyAnswer',
        message: `${name(svar.statusId)} står denne dagen med svaret «${answer(svar.statusId) ?? 'Nei'}», som ikke godtar ${def.name.toLowerCase()}. Endre svaret, eller fjern ${name(svar.statusId).toLowerCase()} først.`,
        entryId: svar.id,
      };
  }
  return null;
}

export interface SetPlan {
  draft: EntryDraft;
  /**
   * Registreringen den nye tar plassen til (også samme status med ny merknad
   * eller tid): `draft.entryId`; ellers den samme statusen i cellen når den
   * bare kan stå én gang; ellers den viktigste av dem som ikke kan stå sammen
   * med den nye. Uten kombinasjoner i katalogen er det statusen som sto i
   * cellen. Utelatt: den nye legges til ved siden av de andre (#1028).
   */
  replaces?: CalendarEntry;
  /**
   * De andre registreringene samme dag som ikke kan stå sammen med den nye
   * statusen (#1028). De fjernes også når planen lagres. Tom uten
   * kombinasjoner i katalogen.
   */
  displaces: CalendarEntry[];
  /** Samme vakt hos en annen medarbeider samme dag. Fjernes ved overtakelse. */
  takesOver?: CalendarEntry;
  violations: Violation[];
}

/**
 * Hva det vil si å gi en person en status en dag. Ignorerte registreringer
 * regnes som borte (brukes når flere endringer vurderes samlet, som i et bytte).
 */
export function planSet(state: PlannerState, draft: EntryDraft, today: IsoDate = todayIn(state.unit.timeZone), ignore: ReadonlySet<string> = new Set()): SetPlan {
  const s = atDate(state, draft.date, today);
  const known = personById(state, draft.personId);
  const person = personById(s, draft.personId);
  const def = statusIndex(s.rules).get(draft.statusId);
  const cell = entriesAt(state, draft.personId, draft.date).filter((e) => !ignore.has(e.id));
  const conflicts = cell.filter((e) => !canCombine(s.rules, e.statusId, draft.statusId));
  const replaces =
    draft.entryId !== undefined
      ? cell.find((e) => e.id === draft.entryId)
      : (conflicts.find((e) => statusFamily(s.rules, e.statusId) === statusFamily(s.rules, draft.statusId)) ?? conflicts[0]);
  const displaces = conflicts.filter((e) => e !== replaces);
  // Registreringene som står ved siden av den nye statusen etter endringen (#1028).
  const beside = cell.filter((e) => e !== replaces && !displaces.includes(e));
  // Samme status i samme celle er bare ny merknad eller tid: da gjelder bare kravene til dem,
  // så en registrering som er blitt ugyldig (f.eks. etter endret kvalifikasjon) fortsatt kan redigeres.
  const same = replaces?.statusId === draft.statusId;
  const violations =
    !person && known
      ? [{ code: 'unknownPerson' as const, message: `${known.name} var ikke registrert som medarbeider denne dagen.` }]
      : statusProblems(s.rules, person, def, draft, true).filter((v) => !same || DETAIL_CODES.has(v.code));
  // Et svar på vaktvalget og en vakt samme dag må passe sammen (bestillingen §3), i begge rekkefølger: en vakt
  // gjøres aldri ugyldig av en status ved siden av, og en vakt legges ikke ved siden av et svar som ikke godtar den.
  // En ren endring av merknad eller tid (`same`) prøves ikke.
  const svarbrudd = def && !same ? dutyAnswerViolation(s.rules, def, beside) : null;
  if (svarbrudd) violations.push(svarbrudd);
  const holders = def ? (entriesByDate(state.entries).get(draft.date) ?? []).filter((e) => e.statusId === def.id && e.personId !== draft.personId && !ignore.has(e.id)) : [];
  const takesOver = def?.uniquePerDay ? holders[0] : undefined;
  // Flere plasser: når alle er fylt, er det ingen å ta over fra uten et uttrykkelig valg av motpart (flyttingen).
  const cap = def && !def.uniquePerDay && !same ? staffingCap(s.rules, def.id, draft.date) : undefined;
  if (cap !== undefined && holders.length >= cap) {
    violations.push({ code: 'staffingFull', message: cap === 0 ? `${def!.name} har ikke bemanningsbehov denne dagen.` : `Alle ${cap} plassene for ${def!.name.toLowerCase()} er fylt samme dag.` });
  }
  return { draft: normalize(draft), ...(replaces ? { replaces } : {}), displaces, ...(takesOver ? { takesOver } : {}), violations };
}

const DETAIL_CODES: ReadonlySet<ViolationCode> = new Set(['invalidTime', 'note']);

function normalize(draft: EntryDraft): EntryDraft {
  const note = checkNote(draft.note).value;
  return { personId: draft.personId, date: draft.date, statusId: draft.statusId, ...(draft.time ? { time: { ...draft.time } } : {}), ...(note ? { note } : {}) };
}

/**
 * Registreringen som planen lagrer. Samme status i samme celle beholder ID,
 * lås og regelversjon (intern historikk); en ny status er en ny registrering.
 */
export function entryFromPlan(state: PlannerState, plan: SetPlan, newId: () => string, today: IsoDate = todayIn(state.unit.timeZone)): CalendarEntry {
  const { draft, replaces } = plan;
  const same = replaces?.statusId === draft.statusId;
  return {
    id: same ? replaces!.id : newId(),
    ...draft,
    ruleVersion: same ? replaces!.ruleVersion : rulesForDate(state, draft.date, today).version,
    ...(same && replaces!.locked ? { locked: true } : {}),
    // Et innvilget vaktfritak følger bare den samme registreringen (ny merknad eller tid), aldri en ny status.
    ...(same && replaces!.exempt ? { exempt: true } : {}),
  };
}

/** Tilstanden etter planen: det som erstattes, fortrenges og tas over, fjernes, og den nye registreringen legges til. */
export function applyPlan(state: PlannerState, plan: SetPlan, entry: CalendarEntry): PlannerState {
  const remove = new Set([plan.replaces?.id, ...plan.displaces.map((e) => e.id), plan.takesOver?.id].filter(Boolean));
  return { ...state, entries: [...state.entries.filter((e) => !remove.has(e.id)), entry] };
}

// ---------------------------------------------------------------------------
// Tilstedeværelse og tilgjengelighet
// ---------------------------------------------------------------------------

/**
 * Planlagt tilstedeværelse: `present` på en arbeidsdag uten status eller med
 * en status som regnes som fysisk til stede, `away` med en status som ikke
 * gjør det (også «Jobber et annet sted»), `off` på en dag som ikke er
 * arbeidsdag eller når personen ikke er aktiv. Visningsgruppen og
 * klokkeslett påvirker ikke tilstedeværelsen.
 */
export type Presence = 'present' | 'away' | 'off';

/**
 * Med flere statuser samme dag avgjør hovedstatusen (den viktigste etter den
 * visuelle prioriteten, #1028): Hjemmekontor og Møte er ikke til stede, Vakt 1
 * og Undervisning er det. Medarbeideren telles én gang.
 */
export function presenceOf(state: PlannerState, personId: string, date: IsoDate, today: IsoDate = todayIn(state.unit.timeZone)): Presence {
  const s = atDate(state, date, today);
  const entry = entryAt(s, personId, date, today);
  const kind = dayKind(personById(s, personId), date, s.rules);
  if (kind === 'inactive' || kind === 'unregistered') return 'off';
  const def = entry ? statusIndex(s.rules).get(entry.statusId) : undefined;
  if (def && !def.present) return 'away';
  return kind === 'work' ? 'present' : 'off';
}

/**
 * Kan personen tildeles en ny vakt (eller annen status) uten å erstatte noe?
 * Bare en medarbeider uten status er ledig: alle statuser, også de som regnes
 * som til stede, gjør personen opptatt (docs/personal.md §7.2). Unntaket er
 * vaktvalget (#878, §6.3): en status som godtar vakten (`acceptsDuties`, som
 * Møte med svaret «Ja»), gjør ikke personen opptatt for den. Med flere
 * statuser samme dag (#1028) må alle godta vakten: Møte (Ja) og Undervisning
 * (Bare vakt 2) gir bare vakt 2. Det gjelder bare vaktene: en lettere oppgave
 * (Referent, §6.4) krever alltid at personen er uten status. Gir bruddene,
 * tom liste = ledig.
 */
export function freeForNew(state: PlannerState, draft: EntryDraft, today: IsoDate = todayIn(state.unit.timeZone)): Violation[] {
  const plan = planSet(state, draft, today);
  const v = [...plan.violations];
  const rules = rulesForDate(state, draft.date, today);
  const oppgave = taskStatusIds(state.rules).has(draft.statusId);
  for (const e of entriesAt(state, draft.personId, draft.date)) {
    const def = statusIndex(rules).get(e.statusId);
    if (!oppgave && acceptsDuty(def, draft.statusId)) continue;
    v.push({ code: 'occupied', message: `Har ${def?.name.toLowerCase() ?? 'en annen status'} samme dag.`, entryId: e.id });
  }
  if (plan.takesOver) v.push({ code: 'dutyTaken', message: `${statusIndex(rulesForDate(state, draft.date, today)).get(draft.statusId)?.name ?? 'Vakten'} er alt tildelt samme dag.`, entryId: plan.takesOver.id });
  return v;
}

/**
 * Erstatter vakten `dutyId` registreringen med merknaden om den (#878)? Ja
 * når registreringens status har vaktvalg (som Møte, uansett svar), `dutyId`
 * er en vakt med bemanningsbehov, ikke en lettere oppgave (§6.4), og de ikke
 * kan stå sammen samme dag. Der katalogen sier at de kan kombineres (#1028),
 * står møtet ved siden av vakten med alt sitt innhold. Svaret avgjør bare hva
 * den automatiske fordelingen kan gjøre (`freeForNew`); planleggerne kan
 * sette vakten selv.
 */
export function displacedByDuty(state: PlannerState, entry: CalendarEntry, dutyId: string, today: IsoDate = todayIn(state.unit.timeZone)): boolean {
  const rules = rulesForDate(state, entry.date, today);
  return hasDutyChoice(state, entry, today) && rules.staffing.some((r) => r.statusId === dutyId && staffingKind(r) === 'duty') && !canCombine(rules, entry.statusId, dutyId);
}

/** Har registreringens status vaktvalg (som Møte, uansett svar), etter regelsettet som gjelder dagen? */
export function hasDutyChoice(state: PlannerState, entry: CalendarEntry, today: IsoDate = todayIn(state.unit.timeZone)): boolean {
  return !!statusIndex(rulesForDate(state, entry.date, today)).get(entry.statusId)?.acceptsDuties;
}

/**
 * Merknaden en vakt får når den erstatter en status med vaktvalg (#878):
 * statusens navn og klokkeslett («Møte 12:00–14:00»), statusens egen
 * merknad og vaktens egen (`own`, når en vakt med merknad flyttes dit),
 * med skillet mellom, kortet ned til lengdegrensen.
 */
export function displacedNote(state: PlannerState, entry: CalendarEntry, today: IsoDate = todayIn(state.unit.timeZone), own?: string): string {
  const name = statusIndex(rulesForDate(state, entry.date, today)).get(entry.statusId)?.name ?? 'Status';
  const time = timeText(entry);
  const note = [time ? `${name} ${time}` : name, entry.note, own].filter(Boolean).join(MERKNADSKILLE);
  return note.length > NOTE_MAX_LENGTH ? `${note.slice(0, NOTE_MAX_LENGTH - 1).trimEnd()}…` : note;
}

/**
 * Gir registreringen vaktfritak (ingen forventet vaktbelastning den dagen)?
 * Etter statusens egenskap i regelsettet som gjaldt dagen: `always` (ferie,
 * opplæring), eller `administrative` når fritaket er innvilget (Borte).
 */
export function isDutyExempt(state: PlannerState, entry: CalendarEntry | undefined, today: IsoDate = todayIn(state.unit.timeZone)): boolean {
  if (!entry) return false;
  const kind = statusIndex(rulesForDate(state, entry.date, today)).get(entry.statusId)?.dutyExemption;
  return kind === 'always' || (kind === 'administrative' && entry.exempt === true);
}

/**
 * Har medarbeideren vaktfritak dagen (#1028)? Ja når minst én av
 * registreringene gir det; dagen telles én gang uansett hvor mange.
 */
export function dayExempt(state: PlannerState, personId: string, date: IsoDate, today: IsoDate = todayIn(state.unit.timeZone)): boolean {
  return entriesAt(state, personId, date, today).some((e) => isDutyExempt(state, e, today));
}

/** Kan registreringen få administrativt vaktfritak etter regelsettet som gjaldt dagen? */
export function allowsAdministrativeExemption(state: PlannerState, entry: CalendarEntry, today: IsoDate = todayIn(state.unit.timeZone)): boolean {
  return statusIndex(rulesForDate(state, entry.date, today)).get(entry.statusId)?.dutyExemption === 'administrative';
}

// ---------------------------------------------------------------------------
// Bemanning
// ---------------------------------------------------------------------------

export function requiredCount(rules: RuleSet, statusId: string, date: IsoDate): number {
  const req = rules.staffing.find((r) => r.statusId === statusId);
  if (!req) return 0;
  if (!req.onHolidays && holidayName(date, workCalendarOf(rules).holidayCalendar ?? 'no')) return 0;
  return req.perWeekday[weekdayIndex(date)] ?? 0;
}

export interface CoverageSlot {
  status: StatusDefinition;
  required: number;
  assigned: CalendarEntry[];
  /** Gyldige tildelinger. Bare disse teller som dekning. */
  valid: CalendarEntry[];
  /** Tildelinger som bryter reglene (f.eks. etter en endret kvalifikasjon). */
  invalid: CalendarEntry[];
  /** Plasser som ikke er dekket av en gyldig tildeling. */
  missing: number;
  /** Gyldige tildelinger utover behovet. */
  surplus: number;
}

/**
 * Vaktdekning for en dag. Samme beregning brukes i alle visninger og i
 * konsekvensvurderingen: bare gyldige tildelinger teller.
 */
export function dayCoverage(state: PlannerState, date: IsoDate, today: IsoDate = todayIn(state.unit.timeZone)): CoverageSlot[] {
  const s = atDate(state, date, today);
  const statuses = statusIndex(s.rules);
  const dayEntries = entriesByDate(s.entries).get(date) ?? [];
  const slots: CoverageSlot[] = [];
  for (const req of s.rules.staffing) {
    const status = statuses.get(req.statusId);
    if (!status) continue;
    const required = requiredCount(s.rules, req.statusId, date);
    const assigned = dayEntries.filter((e) => e.statusId === req.statusId);
    if (required === 0 && assigned.length === 0) continue;
    const valid: CalendarEntry[] = [];
    const invalid: CalendarEntry[] = [];
    // Bare statuser som regnes som fysisk til stede, kan dekke et behov (A-STA-09), selv om oppsettet er endret,
    // og bare for en medarbeider som er med dagen: en registrering utenfor medlemskapet står, men dekker ingenting.
    const counts = status.present;
    for (const e of assigned) (counts && personById(s, e.personId)?.active && problemsIn(s, e).length === 0 ? valid : invalid).push(e);
    slots.push({ status, required, assigned, valid, invalid, missing: Math.max(0, required - valid.length), surplus: Math.max(0, valid.length - required) });
  }
  return slots;
}

/** Antall udekkede plasser en dag, summert over alle bemannede statuser. */
export function missingCount(slots: CoverageSlot[]): number {
  return slots.reduce((n, sl) => n + sl.missing, 0);
}

export interface CoverageEffect {
  date: IsoDate;
  statusId: string;
  statusName: string;
  missingBefore: number;
  missingAfter: number;
}

/** Vakter som blir udekket, eller får flere udekkede plasser, fra `before` til `after` på datoene. */
export function coverageEffects(before: PlannerState, after: PlannerState, dates: Iterable<IsoDate>, today: IsoDate = todayIn(before.unit.timeZone)): CoverageEffect[] {
  const out: CoverageEffect[] = [];
  for (const date of [...new Set(dates)].sort()) {
    const was = new Map(dayCoverage(before, date, today).map((s) => [s.status.id, s.missing]));
    for (const slot of dayCoverage(after, date, today)) {
      const missingBefore = was.get(slot.status.id) ?? 0;
      if (slot.missing > missingBefore) out.push({ date, statusId: slot.status.id, statusName: slot.status.name, missingBefore, missingAfter: slot.missing });
    }
  }
  return out;
}
