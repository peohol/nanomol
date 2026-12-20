import { assertInvariants, DomainError } from './commands.ts';
import { formatDateNo, todayIn } from './dates.ts';
import { assertCan } from './permissions.ts';
import { dayKind } from './people.ts';
import { canCombine } from './kombinasjoner.ts';
import { answerAccepting } from './catalog.ts';
import { atDate, coverageEffects, dayCoverage, displacedByDuty, displacedNote, dutiesAt, entriesAt, entriesByDate, entryAt, personById, planSet, requiredCount, rulesForDate, statusIndex, type Cell, type CoverageEffect, type EntryDraft, type SetPlan } from './rules.ts';
import type { CalendarEntry, IsoDate, PlannerState, Role } from './types.ts';

/**
 * Flytting av en status til en annen medarbeider eller dato, med dra-og-slipp
 * eller tastatur. UI-uavhengig: alle visninger bruker de samme funksjonene
 * (docs/personal-design.md §4, B18). Visningene tolker et slipp med
 * `analyzeDrop`, likt i dag, uke, måned og helår.
 *
 * `analyzeMove`, flytting til en bestemt celle (person og dato):
 * - Til en celle uten status flyttes statusen direkte.
 * - Har mottakeren en status, kan de to byttes («Bytt statusene»), eller den
 *   flyttede kan erstatte mottakerens («Flytt og erstatt»). Bare alternativer
 *   som gir en gyldig plan, tilbys.
 * - En flytting til en annen persons celle tar aldri over en vakt fra en
 *   tredje person. Er vakten tatt på måldatoen, avvises den med årsak. Til
 *   egen rad gir `analyzeDrop` i stedet de samme valgene som i måneden.
 *
 * «Til stede» uten status kan dras som en virtuell celle (`analyzePresenceMove`):
 * slippes den på en celle med status, flyttes den statusen til den tomme
 * kilden, og målet blir uten status. Tom til tom endrer ingenting.
 *
 * I månedsvisningen flyttes personen med statusen til en ny dato
 * (`analyzeDateMove`). Er vakttypen alt fullt bemannet av andre den dagen,
 * tilbys bare de uttrykkelige valgene «Bytt vaktdager» og «Overta vakten».
 *
 * Med flere statuser samme dag (#1028) gjelder alt dette bare statusene i
 * målcellen som ikke kan stå sammen med den flyttede: kan den stå sammen med
 * alle, legges den ved siden av dem, og ingen av dem berøres. Et bytte
 * tilbys bare når én status står i veien.
 *
 * Merknad, klokkeslett og lås følger statusen, men ikke et administrativt
 * vaktfritak. Hver plassering vurderes av den vanlige regelmotoren
 * (`planSet`) med regler og medarbeidere slik de gjelder måldatoen, så
 * kvalifikasjon, arbeidsdag og at hver vakt bare finnes én gang per dag
 * gjelder uendret, og alle berørte celler valideres samlet. Hele operasjonen
 * er én endring, som kan angres med én handling.
 */

/**
 * `move`, `swap`, `replace`: se over. `swapDates`: to personer bytter dato for
 * samme vakttype. `takeOver`: personen tar vakten på måldatoen fra den som
 * har den, og kildedatoen blir udekket.
 */
export type MoveKind = 'move' | 'swap' | 'replace' | 'swapDates' | 'takeOver';

export interface MoveOption {
  kind: MoveKind;
  /** Kalenderen etter operasjonen. */
  state: PlannerState;
  /** Statuser som forsvinner. */
  removed: CalendarEntry[];
  /** Statuser som flyttes til den opprinnelige cellen (bytte). */
  swapped: CalendarEntry[];
  /** Vakter som blir udekket (eller flere udekket). */
  uncovered: CoverageEffect[];
  /** Motparten i `swapDates` og `takeOver`: den som har vakten på måldatoen. */
  counterpart?: CalendarEntry;
}

export interface MoveAnalysis {
  entry: CalendarEntry;
  to: Cell;
  /** same: samme sted; ok: kan flyttes direkte; conflict: mottakeren har status, velg løsning; rejected: ikke mulig. */
  outcome: 'same' | 'ok' | 'conflict' | 'rejected';
  /** Statusen mottakeren har nå. */
  blocker?: CalendarEntry;
  reasons: string[];
  /** Bare alternativer som gir en gyldig plan. */
  options: MoveOption[];
}

/** Flytting av en person med status til en ny dato (månedsvisningen). */
export interface DateMoveAnalysis extends MoveAnalysis {
  /**
   * De som har samme vakttype på måldatoen når den er fullt bemannet. Med
   * flere plasser velges motparten bare her, aldri hvem som skal motta den
   * flyttede statusen.
   */
  counterparts: CalendarEntry[];
}

function entryById(state: PlannerState, id: string): CalendarEntry {
  const e = state.entries.find((x) => x.id === id);
  if (!e) throw new DomainError('Fant ikke statusen.');
  return e;
}

/** Statusen på et nytt sted: samme status, merknad og klokkeslett. */
function draftAt(state: PlannerState, entry: CalendarEntry, to: Cell, today: IsoDate): EntryDraft {
  return { ...to, statusId: statusAt(state, entry, to, today), ...(entry.time ? { time: entry.time } : {}), ...(entry.note ? { note: entry.note } : {}) };
}

/**
 * Statusen registreringen får i målcellen: et svar på vaktvalget som havner ved siden av en vakt, blir svaret som
 * godtar den (`answerAccepting`, #1028), som når statusen legges til i boblen. Ellers den samme.
 */
function statusAt(state: PlannerState, entry: CalendarEntry, to: Cell, today: IsoDate): string {
  return answerAccepting(rulesForDate(state, to.date, today), entry.statusId, dutiesAt(state, to, new Set([entry.id])));
}

/**
 * Statusene i cellen som ikke kan stå sammen med `statusId` (#1028), den viktigste først, unntatt `except`. Uten
 * kombinasjoner i katalogen: den som står der.
 */
function conflictsAt(state: PlannerState, cell: Cell, statusId: string, today: IsoDate, except: ReadonlySet<string>): CalendarEntry[] {
  const rules = atDate(state, cell.date, today).rules;
  return entriesAt(state, cell.personId, cell.date, today).filter((e) => !except.has(e.id) && !canCombine(rules, e.statusId, statusId));
}

/**
 * Hvorfor planen ikke kan brukes i en flytting, eller tom liste. En vakt tas aldri over fra en tredje person, og
 * en status som ikke er med i flyttingen, fjernes aldri lydløst (#1028).
 */
function planReasons(state: PlannerState, plan: SetPlan, today: IsoDate): string[] {
  const reasons = plan.violations.map((v) => v.message);
  const statuses = statusIndex(rulesForDate(state, plan.draft.date, today));
  for (const e of [...(plan.replaces ? [plan.replaces] : []), ...plan.displaces]) {
    reasons.push(`${statuses.get(plan.draft.statusId)?.name ?? 'Statusen'} kan ikke stå sammen med ${(statuses.get(e.statusId)?.name ?? 'en annen status').toLowerCase()} ${formatDateNo(plan.draft.date)}.`);
  }
  if (plan.takesOver) {
    const name = statusIndex(rulesForDate(state, plan.draft.date, today)).get(plan.draft.statusId)?.name ?? 'Vakten';
    reasons.push(`${name} er alt tildelt ${personById(state, plan.takesOver.personId)?.name ?? 'en annen'} ${formatDateNo(plan.draft.date)}.`);
  }
  return reasons;
}

/**
 * Den flyttede statusen på det nye stedet, med samme ID, merknad, tid og lås.
 * Et administrativt vaktfritak følger aldri med: det gjelder bare personen og
 * dagen det ble innvilget for, så det ikke kan innvilges indirekte ved flytting.
 * Erstatter en vakt en status med vaktvalg (`replaced`, som Møte), får vakten
 * merknaden om den foran sin egen, som når vakten settes der (#878).
 */
function moved(state: PlannerState, entry: CalendarEntry, to: Cell, today: IsoDate, replaced?: CalendarEntry): CalendarEntry {
  const { exempt: _exempt, note: own, ...rest } = entry;
  const note = replaced && displacedByDuty(state, replaced, entry.statusId, today) ? displacedNote(state, replaced, today, own) : own;
  return { ...rest, personId: to.personId, date: to.date, statusId: statusAt(state, entry, to, today), ruleVersion: rulesForDate(state, to.date, today).version, ...(note ? { note } : {}) };
}

function result(state: PlannerState, kind: MoveKind, remove: CalendarEntry[], add: CalendarEntry[], parts: Pick<MoveOption, 'removed' | 'swapped' | 'counterpart'>, today: IsoDate): MoveOption {
  const ids = new Set(remove.map((e) => e.id));
  const next = { ...state, entries: [...state.entries.filter((e) => !ids.has(e.id)), ...add] };
  const dates = [...remove, ...add].map((e) => e.date);
  return { kind, state: assertInvariants(next, dates, today, state), ...parts, uncovered: coverageEffects(state, next, dates, today) };
}

/**
 * To registreringer med helt likt innhold: status, merknad, klokkeslett og
 * lås, uansett person og dato. Vaktfritak teller ikke: det følger aldri en
 * flytting og er skjult for de fleste roller, så utfallet er det samme for
 * alle og røper aldri et fritak (personal-design.md §4).
 */
export function identicalEntries(a: CalendarEntry, b: CalendarEntry): boolean {
  const time = (e: CalendarEntry) => (e.time ? `${e.time.start}-${e.time.end}` : '');
  return a.statusId === b.statusId && (a.note ?? '') === (b.note ?? '') && time(a) === time(b) && !!a.locked === !!b.locked;
}

/**
 * Vurder å flytte en status til en celle. Endrer ingenting. Et bytte mellom
 * to helt like statuser samme dag eller hos samme person endrer ingenting og
 * gir `same`, uten markering eller advarsel (Peder 27.11.2026).
 */
export function analyzeMove(state: PlannerState, role: Role, entryId: string, to: Cell, today: IsoDate = todayIn(state.unit.timeZone)): MoveAnalysis {
  assertCan(role, 'editCalendar');
  const entry = entryById(state, entryId);
  const base: MoveAnalysis = { entry, to, outcome: 'rejected', reasons: [], options: [] };
  if (!personById(state, to.personId)) return { ...base, reasons: ['Ukjent medarbeider.'] };
  if (entry.personId === to.personId && entry.date === to.date) return { ...base, outcome: 'same' };
  const origin: Cell = { personId: entry.personId, date: entry.date };
  const identical = entriesAt(state, to.personId, to.date, today).find((b) => b.id !== entry.id && (b.date === entry.date || b.personId === entry.personId) && identicalEntries(b, entry));
  if (identical) return { ...base, outcome: 'same', blocker: identical };
  // Statusene i målcellen som står i veien; de andre står (#1028).
  const conflicts = conflictsAt(state, to, entry.statusId, today, new Set([entry.id]));
  const blocker = conflicts[0];

  if (!blocker) {
    const reasons = planReasons(state, planSet(state, draftAt(state, entry, to, today), today, new Set([entry.id])), today);
    if (reasons.length) return { ...base, reasons };
    return { ...base, outcome: 'ok', options: [result(state, 'move', [entry], [moved(state, entry, to, today)], { removed: [], swapped: [] }, today)] };
  }

  const both = new Set([entry.id, ...conflicts.map((e) => e.id)]);
  const there = planReasons(state, planSet(state, draftAt(state, entry, to, today), today, both), today);
  if (there.length) return { ...base, blocker, reasons: there };
  const options: MoveOption[] = [];
  // Et bytte bare når én status står i veien: flere kan ikke flyttes til én plass.
  const back = conflicts.length === 1 ? planReasons(state, planSet(state, draftAt(state, blocker, origin, today), today, both), today) : ['Flere statuser står i veien.'];
  if (!back.length) options.push(result(state, 'swap', [entry, blocker], [moved(state, entry, to, today), moved(state, blocker, origin, today)], { removed: [], swapped: [blocker] }, today));
  options.push(result(state, 'replace', [entry, ...conflicts], [moved(state, entry, to, today, blocker)], { removed: conflicts, swapped: [] }, today));
  return { ...base, outcome: 'conflict', blocker, reasons: back.length ? [`Kan ikke byttes: ${back.join(' ')}`] : [], options };
}

/**
 * Gjennomfør en flytting. Den vurderes på nytt mot gjeldende kalender, så et
 * valg gjort mot en eldre tilstand aldri overskriver nyere endringer: er
 * alternativet ikke lenger mulig, lagres ingenting.
 */
export function commitMove(current: PlannerState, role: Role, entryId: string, to: Cell, kind: MoveKind, today: IsoDate = todayIn(current.unit.timeZone)): MoveOption {
  return chosen(analyzeMove(current, role, entryId, to, today), kind);
}

function chosen(a: MoveAnalysis, kind: MoveKind, counterpartId?: string): MoveOption {
  const option = a.options.find((o) => o.kind === kind && (counterpartId === undefined || o.counterpart?.id === counterpartId));
  if (!option) throw new DomainError(`Flyttingen kan ikke lagres: ${a.reasons.join(' ') || 'kalenderen er endret.'} Ingenting er endret.`);
  return option;
}

// ---------------------------------------------------------------------------
// Til stede som virtuell celle (B18)
// ---------------------------------------------------------------------------

/** Kan cellen dras som «Til stede»: aktiv, planlagt til stede på en arbeidsdag og uten registrert status? */
export function presenceDraggable(state: PlannerState, cell: Cell, today: IsoDate = todayIn(state.unit.timeZone)): boolean {
  const s = atDate(state, cell.date, today);
  return !entryAt(state, cell.personId, cell.date, today) && dayKind(personById(s, cell.personId), cell.date, s.rules) === 'work';
}

/**
 * Vurder å slippe den virtuelle «Til stede»-cellen `from` på `to`. Har målet
 * en status, er det et uttrykkelig bytte: statusen flyttes til den tomme
 * kilden, og målet blir uten status. Det er den samme flyttingen som å dra
 * målets status til kilden, med de samme kravene og rettighetene. Ingen
 * status lagres for «Til stede». Tom til tom endrer ingenting (`same`).
 */
export function analyzePresenceMove(state: PlannerState, role: Role, from: Cell, to: Cell, today: IsoDate = todayIn(state.unit.timeZone)): MoveAnalysis {
  assertCan(role, 'editCalendar');
  if (!presenceDraggable(state, from, today)) throw new DomainError('Bare en dag der personen er planlagt til stede uten status, kan flyttes som «Til stede».');
  const target = entryAt(state, to.personId, to.date, today);
  if (!target) {
    const placeholder: CalendarEntry = { id: '', ...from, statusId: '', ruleVersion: 0 };
    return { entry: placeholder, to, outcome: 'same', reasons: [], options: [] };
  }
  return analyzeMove(state, role, target.id, from, today);
}

export function commitPresenceMove(current: PlannerState, role: Role, from: Cell, to: Cell, today: IsoDate = todayIn(current.unit.timeZone)): MoveOption {
  return chosen(analyzePresenceMove(current, role, from, to, today), 'move');
}

// ---------------------------------------------------------------------------
// Månedsvisningen: personen med statusen til en ny dato (B18)
// ---------------------------------------------------------------------------

/** Er statusen en vakttype på datoen: én per dag eller med bemanningsbehov? */
function isDutyType(state: PlannerState, statusId: string, date: IsoDate, today: IsoDate): boolean {
  const rules = atDate(state, date, today).rules;
  return !!statusIndex(rules).get(statusId)?.uniquePerDay || requiredCount(rules, statusId, date) > 0;
}

/**
 * De andre som har statusen på datoen, når den er en vakt (én per dag) eller
 * behovet er fullt uten personen selv. Har personen alt samme status den
 * dagen, trengs ingen ny plass: da er det et vanlig bytte mellom personens to
 * celler, og ingen andres vakt berøres.
 */
function fullCounterparts(state: PlannerState, entry: CalendarEntry, date: IsoDate, today: IsoDate): CalendarEntry[] {
  const def = statusIndex(atDate(state, date, today).rules).get(entry.statusId);
  const onDate = entriesByDate(state.entries).get(date) ?? [];
  if (!def || onDate.some((e) => e.personId === entry.personId && e.statusId === entry.statusId)) return [];
  const others = onDate.filter((e) => e.statusId === entry.statusId);
  if (!others.length || def.uniquePerDay) return others;
  const slot = dayCoverage(state, date, today).find((sl) => sl.status.id === entry.statusId);
  return slot && slot.required > 0 && slot.valid.length >= slot.required ? others : [];
}

/**
 * Vurder å flytte personen med statusen til en annen dato (månedsvisningen).
 * Uten konflikt er dette en vanlig flytting til personens egen celle på
 * måldatoen. Har en annen samme vakttype den dagen og behovet er fullt,
 * tilbys for hver motpart:
 *
 * - `swapDates` (Bytt vaktdager): de to bytter dato. A Vakt 1 mandag og B
 *   Vakt 1 torsdag gir B mandag og A torsdag.
 * - `takeOver` (Overta vakten): A tar vakten på måldatoen, Bs vakt der
 *   fjernes, og kildedatoen blir udekket.
 *
 * Statuser personene har på datoene de flyttes til, erstattes og vises i
 * `removed`; ingen tredje tildeling forsvinner lydløst. Merknad, tid og lås
 * følger hver sin vakt; administrativt vaktfritak følger aldri med. Alle
 * berørte celler valideres samlet; bare gyldige valg tilbys.
 */
export function analyzeDateMove(state: PlannerState, role: Role, entryId: string, toDate: IsoDate, today: IsoDate = todayIn(state.unit.timeZone), counterpartPersonId?: string): DateMoveAnalysis {
  const entry = entryById(state, entryId);
  const to: Cell = { personId: entry.personId, date: toDate };
  const plain = analyzeMove(state, role, entryId, to, today);
  const counterparts = plain.outcome === 'same' ? [] : fullCounterparts(state, entry, toDate, today).filter((e) => counterpartPersonId === undefined || e.personId === counterpartPersonId);
  if (!counterparts.length) return { ...plain, counterparts };

  // Personens egne statuser på måldatoen som står i veien, og motpartens på kildedatoen (#1028).
  const ownConflicts = conflictsAt(state, to, entry.statusId, today, new Set([entry.id]));
  const ownThere = ownConflicts[0];
  const options: MoveOption[] = [];
  const reasons: string[] = [];
  for (const other of counterparts) {
    const back: Cell = { personId: other.personId, date: entry.date };
    const otherConflicts = conflictsAt(state, back, other.statusId, today, new Set([entry.id, other.id]));
    const otherThere = otherConflicts[0];
    const involved = new Set([entry.id, other.id, ...ownConflicts.map((e) => e.id)]);
    const here = planReasons(state, planSet(state, draftAt(state, entry, to, today), today, involved), today);
    if (here.length) {
      reasons.push(...here);
      continue;
    }
    const removedHere = ownConflicts;
    options.push(result(state, 'takeOver', [entry, other, ...removedHere], [moved(state, entry, to, today, ownThere)], { removed: [other, ...removedHere], swapped: [], counterpart: other }, today));

    const swapIgnore = new Set([...involved, ...otherConflicts.map((e) => e.id)]);
    const backReasons = planReasons(state, planSet(state, draftAt(state, other, back, today), today, swapIgnore), today);
    if (backReasons.length) {
      reasons.push(`Kan ikke bytte vaktdager med ${personById(state, other.personId)?.name ?? 'den andre'}: ${backReasons.join(' ')}`);
      continue;
    }
    const removedBack = otherConflicts;
    options.push(result(state, 'swapDates', [entry, other, ...removedHere, ...removedBack], [moved(state, entry, to, today, ownThere), moved(state, other, back, today, otherThere)], { removed: [...removedHere, ...removedBack], swapped: [other], counterpart: other }, today));
  }
  const uniqueReasons = [...new Set(reasons)];
  return { entry, to, outcome: options.length ? 'conflict' : 'rejected', ...(ownThere ? { blocker: ownThere } : {}), reasons: uniqueReasons, options, counterparts };
}

/** Gjennomfør en datoflytting med valgt alternativ og motpart, vurdert på nytt mot gjeldende kalender. */
export function commitDateMove(current: PlannerState, role: Role, entryId: string, toDate: IsoDate, kind: MoveKind, counterpartId?: string, today: IsoDate = todayIn(current.unit.timeZone)): MoveOption {
  return chosen(analyzeDateMove(current, role, entryId, toDate, today), kind, counterpartId);
}

/** Kort beskrivelse av operasjonen, brukt i meldinger og angre-historikken. */
export function describeMove(state: PlannerState, a: Pick<MoveAnalysis, 'entry' | 'to' | 'blocker'>, kind: MoveKind, counterpart?: CalendarEntry): string {
  const statuses = statusIndex(state.rules);
  const name = (e: CalendarEntry) => statuses.get(e.statusId)?.name ?? 'Status';
  const who = (id: string) => personById(state, id)?.name ?? 'ukjent';
  const sameDay = a.entry.date === a.to.date;
  const where = `${who(a.to.personId)}${sameDay ? '' : `, ${formatDateNo(a.to.date)}`}`;
  if (kind === 'swapDates' && counterpart) return `${who(a.entry.personId)} og ${who(counterpart.personId)} byttet vaktdager for ${name(a.entry).toLowerCase()}: ${formatDateNo(a.entry.date)} og ${formatDateNo(a.to.date)}`;
  if (kind === 'takeOver' && counterpart) return `${who(a.entry.personId)} overtok ${name(a.entry).toLowerCase()} ${formatDateNo(a.to.date)} fra ${who(counterpart.personId)}`;
  if (kind === 'swap' && a.blocker) return `${name(a.entry)} og ${name(a.blocker)} byttet mellom ${who(a.entry.personId)} og ${where}`;
  if (kind === 'replace' && a.blocker) return `${name(a.entry)} flyttet til ${where} og erstattet ${name(a.blocker)}`;
  return `${name(a.entry)} flyttet til ${where}`;
}

// ---------------------------------------------------------------------------
// Ett felles slipp for dag, uke, måned og helår (Peder 27.11.2026)
// ---------------------------------------------------------------------------

/** Det som dras: en status, eller den virtuelle «Til stede» i en tom celle. */
export type DropSource = { kind: 'entry'; entryId: string } | { kind: 'presence'; cell: Cell };

/** Der det slippes: en dato (måned) eller en persons celle (dag, uke, helår). */
export interface DropTarget {
  personId?: string;
  date: IsoDate;
}

/**
 * Tolker et slipp likt i alle visningene, både for markeringen under dra og
 * for selve lagringen:
 *
 * - En status sluppet på en dato (måned), på sin egen rad, eller på en annens
 *   celle med samme status en annen dag, flytter personen med statusen til
 *   datoen. Er vakten tatt, tilbys «Bytt vaktdager» og overtakelse
 *   (`analyzeDateMove`); i det siste tilfellet bare med personen i cellen
 *   som motpart.
 * - Ellers flyttes statusen til cellen, med bytte eller erstatning når
 *   cellen har en annen status (`analyzeMove`). Sluppet rett på en annens
 *   status er det et forsøk på å bytte de to statusene.
 * - Til stede sluppet på en status bytter dem (`analyzePresenceMove`).
 *
 * Svaret har alltid `counterparts`; tom liste når det ikke er en datoflytting.
 */
export function analyzeDrop(state: PlannerState, role: Role, source: DropSource, target: DropTarget, today: IsoDate = todayIn(state.unit.timeZone)): DateMoveAnalysis {
  if (source.kind === 'presence') {
    const cell: Cell = { personId: target.personId ?? source.cell.personId, date: target.date };
    return { ...analyzePresenceMove(state, role, source.cell, cell, today), counterparts: [] };
  }
  const entry = entryById(state, source.entryId);
  if (!target.personId || target.personId === entry.personId) return analyzeDateMove(state, role, entry.id, target.date, today);
  // Samme status i cellen (også ved siden av andre, #1028), bare for vakttyper (én per dag eller med
  // bemanningsbehov): ellers er det et vanlig bytte mellom de to cellene.
  const there = entriesAt(state, target.personId, target.date, today).some((e) => e.statusId === entry.statusId);
  if (there && target.date !== entry.date && isDutyType(state, entry.statusId, target.date, today)) return analyzeDateMove(state, role, entry.id, target.date, today, target.personId);
  return { ...analyzeMove(state, role, entry.id, { personId: target.personId, date: target.date }, today), counterparts: [] };
}

/** Lagre et slipp med valgt alternativ, vurdert på nytt mot gjeldende kalender. */
export function commitDrop(current: PlannerState, role: Role, source: DropSource, target: DropTarget, kind: MoveKind, counterpartId?: string, today: IsoDate = todayIn(current.unit.timeZone)): MoveOption {
  return chosen(analyzeDrop(current, role, source, target, today), kind, counterpartId);
}
