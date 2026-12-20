import { allocatedTypes, MAX_PERIOD_DAYS, type AllocationRequest } from './allocation/model.ts';
import { acceptsDuty, answerAccepting, staffingKind, statusFamily } from './catalog.ts';
import { proposalFingerprint } from './allocation/proposal.ts';
import { DomainError, newId } from './commands.ts';
import { addDays, diffDays, eachDay, formatDateNo } from './dates.ts';
import { seesExemptionDetails } from './permissions.ts';
import { canCombine } from './kombinasjoner.ts';
import { cellIndex, cellKey, dayCoverage, entryAt, entryProblems, hasDutyChoice, personById, rulesForDate, statusIndex, transitionErrors } from './rules.ts';
import type { CalendarEntry, IsoDate, PlannerState, Role, RuleSet, StatusDefinition } from './types.ts';

/**
 * Den operative planen, vaktplankladden og publiseringen (personal-design.md
 * §5, B19, docs/personal.md §8.4, §8.7 og §8.8), overført fra prototypen
 * (`peohol/vaktplan@97c4bcd`, `design/shared/kladd.ts`):
 *
 * - Den operative planen er alle statuser og de publiserte vaktene. Det er
 *   den alle ser på forsiden, i «Mine vakter» og (for andre enn
 *   vaktplanansvarlige) i kalenderen. Ingen vakter fra i dag etter publisert
 *   dato.
 * - Kladden er én aktiv, delt kladd per fagmiljø: celler med en ny status
 *   (eller ingen) og de operative registreringene den erstatter. Med flere
 *   statuser samme dag (#1028) står de andre registreringene urørt; de må
 *   kunne stå sammen med den nye.
 *   Vaktplanansvarlige ser den operative planen med kladden lagt over; den
 *   operative planen endres ikke før «Publiser forslag».
 * - En kladdcelle der en registrering den erstatter, er borte eller endret,
 *   eller der dagen har fått en status som ikke kan stå sammen med den nye
 *   (f.eks. fordi en kollega har lagt inn Ferie), er i konflikt: den
 *   legges ikke over, teller ikke i dekningen og blokkerer publisering.
 *   Det samme gjelder en status kladdens vakt ikke har sett (`sett`), og som
 *   opptar medarbeideren for den: et svar på vaktvalget som ikke godtar
 *   vakten, eller en hvilken som helst status ved siden av en lettere
 *   oppgave (#1108, docs/personal.md K-KLA-2, §6.4). En vakt planleggeren
 *   selv legger ved siden av et slikt svar, står (§6.5).
 *   I OUSFAR avgjøres det av den ordinære revisjonen (`Gjeldende`), så et
 *   vaktfritak aldri gir konflikt (K-TIL-7). Kladden har aldri fritak.
 * - Kladden endrer aldri passerte dager (K-DAT-5): en kladdcelle før i dag er
 *   utløpt og legges ikke over, heller ikke ved publisering, og en endring av
 *   en passert dag gjelder den operative planen.
 * - Et automatisk forslag må vurderes på nytt når grunnlaget er endret (B19):
 *   det kan ikke publiseres før det er oppdatert.
 *
 * I OUSFAR er databasen fasiten: `personal_endre_kladd`,
 * `personal_publiser_kladd` og `personal_trekk_tilbake` kontrollerer det
 * samme på serveren. Her står reglene klienten bruker til å vise kladden, dele
 * en endring mellom kladden og den operative planen og forhåndsvise en
 * publisering, og fasiten testene sammenligner serveren med.
 */

/** Statusene som fordeles (vakter med bemanningsbehov). */
export const vakttyper = (state: PlannerState): Set<string> => new Set(allocatedTypes(state).map((r) => r.statusId));

export const erPublisert = (state: PlannerState, dag: IsoDate): boolean => !!state.publishedThrough && dag <= state.publishedThrough;

/**
 * Om en endring av en vakt på dagen (fra i dag) går i kladden og ikke i den operative planen: når dagen ikke er
 * publisert, når cellen alt er i kladden (`iKladden`), eller i kladdens tidsrom når kladden tillater endringer i
 * publisert plan. Brukes av `fordelEndring`, og av statusboblen til å si hvilket lag en vakt hører til.
 */
export const vaktGaarIKladden = (op: PlannerState, kladd: Pick<Kladd, 'fra' | 'til' | 'tillatPublisert'> | null, dag: IsoDate, iKladden: boolean): boolean =>
  iKladden || !erPublisert(op, dag) || (!!kladd?.tillatPublisert && dag >= kladd.fra && dag <= kladd.til);

const nokkel = (e: { personId: string; date: IsoDate }) => cellKey(e.personId, e.date);
const maks = (a: IsoDate | undefined, b: IsoDate | undefined) => (!a ? b : !b ? a : a > b ? a : b);
const minst = (a: IsoDate | undefined, b: IsoDate | undefined) => (!a ? b : !b ? a : a < b ? a : b);

/**
 * Samme registrering i det kladden kan endre (status, merknad, tid og lås),
 * uansett ID og regelversjon. Vaktfritaket er ikke med: det har sin egen
 * revisjon, og kladden endrer det aldri.
 */
export function sammeInnhold(a: CalendarEntry | null | undefined, b: CalendarEntry | null | undefined): boolean {
  if (!a || !b) return !a && !b;
  return (
    a.personId === b.personId &&
    a.date === b.date &&
    a.statusId === b.statusId &&
    (a.note ?? '') === (b.note ?? '') &&
    a.time?.start === b.time?.start &&
    a.time?.end === b.time?.end &&
    !!a.locked === !!b.locked
  );
}

/** Bare vaktfritaket er endret: det kladden aldri rører. */
const bareFritak = (a?: CalendarEntry, b?: CalendarEntry) => !!a && !!b && a.id === b.id && sammeInnhold(a, b) && !!a.exempt !== !!b.exempt;

/** Helt lik registrering, også ID (for å finne hva en endring faktisk rørte). */
const likt = (a?: CalendarEntry, b?: CalendarEntry) => a === b || (!!a && !!b && a.id === b.id && sammeInnhold(a, b) && !!a.exempt === !!b.exempt);

// --- Kladden -----------------------------------------------------------------------------

/** Én celle i kladden: den nye statusen (eller ingen) og det den erstatter i den operative planen. */
export interface Kladdcelle {
  personId: string;
  date: IsoDate;
  ny: CalendarEntry | null;
  /**
   * De operative registreringene kladden erstatter (uten fritak), tom når den
   * ikke erstatter noe. Med høyst én status per dag er det hele den operative
   * cellen; ellers bare det som går ut (#1028).
   */
  erstatter: CalendarEntry[];
  /** Kladdcellens revisjon i databasen. */
  revisjon?: number;
  /** De ordinære revisjonene til registreringene kladden erstatter, etter ID. */
  erstatterRevisjoner?: Readonly<Record<string, number>>;
  /** Serverens vurdering da kladden ble hentet, for en celle klienten ikke har den operative cellen til. */
  konflikt?: boolean;
  /**
   * Statusene dagens andre registreringer hadde da cellen ble lagt, og dem
   * planleggerne selv har lagt ved siden av den siden (#1108,
   * `kladdceller.sett`); en status fra en aktivitet som ikke opptar
   * medarbeideren for cellens vakt, er ikke med. Uten den (en celle som ikke
   * er lagret ennå) er alt som står der, sett.
   */
  sett?: readonly string[];
}

/** Det automatiske forslaget kladden kommer fra (P4c). */
export interface Kladdforslag {
  request: AllocationRequest;
  notater: string[];
  /** Når forslaget ble laget (ISO-tidspunkt fra serveren). */
  laget: string;
  /** Grunnlaget er endret siden: forslaget må oppdateres før publisering (avgjort på serveren). */
  foreldet?: boolean;
  /** Grunnlaget forslaget ble laget fra, når det er regnet ut her (`forslagsgrunnlag`). */
  grunnlag?: string;
  /**
   * Kladdrevisjonen da forslaget ble lagret: en kladdcelle med høyere
   * revisjon er endret for hånd etter forslaget (`vaktensOpphav`). Mangler
   * for forslag lagret før den ble innført.
   */
  celleklokke?: number;
}

export interface Kladd {
  /** Tidsrommet kladden gjelder (utvides av manuelle vakter). */
  fra: IsoDate;
  til: IsoDate;
  /** Endringer i allerede publisert plan er tillatt i kladdens tidsrom. */
  tillatPublisert: boolean;
  celler: Kladdcelle[];
  /** Kladdens revisjon i databasen: publisering og avbryting gjelder nettopp den. */
  revisjon?: number;
  forslag?: Kladdforslag;
}

/**
 * Står registreringene kladdcellen erstatter, fortsatt? Gir dem slik de står
 * i den operative cellen `celle` (registreringene den dagen), eller `null`
 * når én er borte eller endret. Med revisjoner (OUSFAR): samme registrering
 * med samme ordinære revisjon; ellers samme innhold.
 */
export type Gjeldende = (c: Kladdcelle, celle: readonly CalendarEntry[]) => readonly CalendarEntry[] | null;

export const sammeSomErstattet: Gjeldende = (c, celle) => {
  const ledige = [...celle];
  const funnet: CalendarEntry[] = [];
  for (const e of c.erstatter) {
    const i = ledige.findIndex((x) => sammeInnhold(x, e));
    if (i < 0) return null;
    funnet.push(...ledige.splice(i, 1));
  }
  return funnet;
};

/**
 * Med revisjonene: `revisjon` gir den ordinære revisjonen til en operativ
 * registrering, og `kjent` om den operative cellen er hentet (ellers gjelder
 * serverens vurdering, `konflikt`).
 */
export const medRevisjon =
  (revisjon: (e: CalendarEntry) => number | undefined, kjent: (c: Kladdcelle) => boolean = () => true): Gjeldende =>
  (c, celle) => {
    if (!kjent(c) && c.konflikt !== undefined) return c.konflikt ? null : c.erstatter;
    if (c.erstatterRevisjoner === undefined) return sammeSomErstattet(c, celle);
    const naa = new Map(celle.map((e) => [e.id, e]));
    const funnet: CalendarEntry[] = [];
    for (const e of c.erstatter) {
      const x = naa.get(e.id);
      if (!x || revisjon(x) !== c.erstatterRevisjoner[e.id]) return null;
      funnet.push(x);
    }
    return funnet;
  };

/**
 * Opptar registreringen `e` medarbeideren for den fordelte statusen `ny` (som
 * `freeForNew`)? For en lettere oppgave: alltid (§6.4). For en vakt: når
 * statusen ikke godtar den (§6.3, §6.5) – unntatt en status fra en felles
 * aktivitet der vaktvalget har et svar som godtar vakten: aktiviteten spør
 * ikke medarbeideren, så den statusen er ikke et svar. Aldri for en status
 * uten bemanningsbehov. Databasen: `personal.opptar`.
 */
function opptar(rules: RuleSet, ny: string, e: Pick<CalendarEntry, 'statusId' | 'activity'>): boolean {
  const behov = rules.staffing.find((r) => r.statusId === ny && r.perWeekday.some((n) => n > 0));
  if (!behov) return false;
  if (staffingKind(behov) === 'task') return true;
  const godtar = (id: string) => acceptsDuty(statusIndex(rules).get(id), ny);
  return !godtar(e.statusId) && !(e.activity && godtar(answerAccepting(rules, e.statusId, [ny])));
}

/** Statusen slik kladdcellen kjenner den igjen: for en lettere oppgave er svarene på vaktvalget samme status (§6.4). */
const settSom = (rules: RuleSet, ny: string, statusId: string): string =>
  rules.staffing.some((r) => r.statusId === ny && staffingKind(r) === 'task') ? statusFamily(rules, statusId) : statusId;

/**
 * Har dagen fått en status kladdcellen ikke har sett, og som opptar
 * medarbeideren for kladdens vakt eller oppgave (#1108)? `igjen` er dagens
 * registreringer ved siden av den. Databasen: `personal.i_konflikt`.
 */
function usettOpptatt(rules: RuleSet, c: Kladdcelle, igjen: readonly CalendarEntry[]): boolean {
  if (!c.ny || !c.sett) return false;
  const ny = c.ny.statusId;
  const sett = new Set(c.sett.map((id) => settSom(rules, ny, id)));
  return igjen.some((e) => opptar(rules, ny, e) && !sett.has(settSom(rules, ny, e.statusId)));
}

/** `sett` med statusene til `inn`, som planleggeren selv la ved siden av kladdcellen (uendret når den alt har dem). */
function medSett(c: Kladdcelle, inn: readonly CalendarEntry[]): Kladdcelle {
  if (!c.sett) return c;
  const nye = [...new Set(inn.map((e) => e.statusId))].filter((id) => !c.sett!.includes(id));
  return nye.length ? { ...c, sett: [...c.sett, ...nye].sort() } : c;
}

/**
 * Registreringene kladdcellen fjerner når den legges over den operative
 * cellen, eller `null` når den er i konflikt: en registrering den erstatter,
 * er borte eller endret, den nye statusen kan ikke stå sammen med det som
 * står igjen den dagen (#1028; uten kombinasjoner: dagen har fått en status
 * kladden ikke kjenner), eller dagen har fått en status den ikke har sett,
 * som opptar medarbeideren for den (#1108, `usettOpptatt`).
 */
export function kladdensFjerning(op: PlannerState, c: Kladdcelle, celle: readonly CalendarEntry[], today: IsoDate, gjeldende: Gjeldende): readonly CalendarEntry[] | null {
  const fjernes = gjeldende(c, celle);
  if (!fjernes || !c.ny) return fjernes;
  const ut = new Set(fjernes);
  const rules = rulesForDate(op, c.date, today);
  const igjen = celle.filter((e) => !ut.has(e));
  return igjen.every((e) => canCombine(rules, c.ny!.statusId, e.statusId)) && !usettOpptatt(rules, c, igjen) ? fjernes : null;
}

export interface Kladdvisning {
  /** Den operative planen med kladden lagt over. */
  state: PlannerState;
  /** Kladdceller som er lagt over. */
  anvendt: Kladdcelle[];
  /** De operative registreringene hver kladdcelle som er lagt over, fjerner (etter cellenøkkelen). */
  fjernet: ReadonlyMap<string, readonly CalendarEntry[]>;
  /** Kladdceller i konflikt fra i dag: den operative cellen er endret siden. */
  konflikter: Kladdcelle[];
  /** Kladdceller før i dag: de endrer aldri passerte dager. */
  utlopte: Kladdcelle[];
}

/** Legger kladden over den operative planen fra i dag. Celler i konflikt og utløpte celler legges ikke over og teller ikke. */
export function kladdTilstand(op: PlannerState, kladd: Kladd | null, today: IsoDate, gjeldende: Gjeldende = sammeSomErstattet): Kladdvisning {
  if (!kladd?.celler.length) return { state: op, anvendt: [], fjernet: new Map(), konflikter: [], utlopte: [] };
  const idx = cellIndex(op.entries);
  const anvendt: Kladdcelle[] = [];
  const fjernet = new Map<string, readonly CalendarEntry[]>();
  const konflikter: Kladdcelle[] = [];
  const utlopte: Kladdcelle[] = [];
  for (const c of kladd.celler) {
    if (c.date < today) {
      utlopte.push(c);
      continue;
    }
    const ut = kladdensFjerning(op, c, idx.get(nokkel(c)) ?? [], today, gjeldende);
    if (ut) {
      anvendt.push(c);
      fjernet.set(nokkel(c), ut);
    } else konflikter.push(c);
  }
  const bort = new Set([...fjernet.values()].flat());
  const entries = [...op.entries.filter((e) => !bort.has(e)), ...anvendt.flatMap((c) => (c.ny ? [c.ny] : []))];
  return { state: { ...op, entries }, anvendt, fjernet, konflikter, utlopte };
}

/**
 * Kalenderen slik den blir når kladden publiseres nå, for beregningene på
 * serveren, som ser vaktfritakene: kladden lagt over som i `kladdTilstand`,
 * og et administrativt vaktfritak står der statusen i cellen er den samme
 * etter publiseringen, og faller bort ved et statusbytte, slik
 * `personal.skriv_kalender_rader` gjør. Kladden selv har aldri fritak (K-TIL-7).
 */
export function publisertKladdTilstand(op: PlannerState, kladd: Kladd | null, today: IsoDate, gjeldende: Gjeldende = sammeSomErstattet): Kladdvisning {
  const v = kladdTilstand(op, kladd, today, gjeldende);
  if (!v.anvendt.length) return v;
  // Fritaket følger den samme statusen blant registreringene kladdcellen erstatter, som `skriv_kalender_rader`.
  const ny = new Map(v.anvendt.flatMap((c) => (c.ny ? [[c.ny, (v.fjernet.get(nokkel(c)) ?? []).find((x) => x.statusId === c.ny!.statusId)] as const] : [])));
  const entries = v.state.entries.map((e) => {
    if (!ny.has(e)) return e;
    const naa = ny.get(e);
    const uten = withoutExempt(e);
    return naa?.exempt ? { ...uten, exempt: true } : uten;
  });
  return { ...v, state: { ...v.state, entries } };
}

/**
 * Hvordan en vakt i planen med kladden kom dit (A-FKL-03): `forslag` når det
 * automatiske forslaget satte eller beholdt den (cellen er ikke endret etter
 * forslagets celleklokke, og dagen er i forslagets periode), `manuell` når
 * kladdcellen er endret for hånd etter forslaget eller kladden ikke har noe
 * forslag for dagen, `kladd` når forslaget er lagret uten celleklokke (så det
 * ikke kan avgjøres), og `plan` når vakten står i den operative planen uten
 * kladdcelle. `celle` er kladdcellen som er lagt over (`Kladdvisning.anvendt`).
 */
export type Vakteopphav = 'forslag' | 'manuell' | 'kladd' | 'plan';

export function vaktensOpphav(forslag: Kladdforslag | undefined, celle: Kladdcelle | undefined, dato: IsoDate): Vakteopphav {
  if (!celle) return 'plan';
  if (!forslag || dato < forslag.request.from || dato > forslag.request.to) return 'manuell';
  if (forslag.celleklokke === undefined || celle.revisjon === undefined) return 'kladd';
  return celle.revisjon > forslag.celleklokke ? 'manuell' : 'forslag';
}

/** Vaktene etter publisert dato blir kladd fra i dag. Passerte dager står i den operative planen. */
export function skillUtKladd(state: PlannerState, today: IsoDate): { op: PlannerState; kladd: Kladd | null } {
  const typer = vakttyper(state);
  const kandidater = state.entries.filter((e) => typer.has(e.statusId) && !erPublisert(state, e.date) && e.date >= today);
  if (!kandidater.length) return { op: state, kladd: null };
  const ids = new Set(kandidater.map((e) => e.id));
  const datoer = kandidater.map((e) => e.date).sort();
  return {
    op: { ...state, entries: state.entries.filter((e) => !ids.has(e.id)) },
    kladd: {
      fra: state.publishedThrough ? addDays(state.publishedThrough, 1) : datoer[0]!,
      til: datoer[datoer.length - 1]!,
      tillatPublisert: false,
      celler: kandidater.map((e) => ({ personId: e.personId, date: e.date, ny: e, erstatter: [] })),
    },
  };
}

/** Bare registreringene skiller (mennesker, regler og publisering er de samme objektene). */
function bareRegistreringer(a: PlannerState, b: PlannerState): boolean {
  return (Object.keys(b) as (keyof PlannerState)[]).every((k) => k === 'entries' || a[k] === b[k]);
}

export interface Fordelt {
  op: PlannerState;
  kladd: Kladd | null;
}

/** Hvorfor en samlet endring ikke kan deles mellom kladden og den operative planen. */
export const DELT = {
  publisert: 'Endringen gjelder både publisert plan og kladden og kan ikke gjøres samlet. Endre den publiserte dagen for seg.',
  fortid: 'Endringen gjelder både en tidligere dag og kladden og kan ikke gjøres samlet. Endre den tidligere dagen for seg.',
  fritak: 'Vaktfritaket gjelder den publiserte planen og endres for seg, ikke sammen med kladden.',
} as const;

export interface Fordelingsvalg {
  /** Automatisk forslag: alle endringer fra i dag går i kladden. */
  alltidKladd?: boolean;
  gjeldende?: Gjeldende;
}

/**
 * Fordeler en vaktplanansvarligs endring mellom kladden og den operative
 * planen. `kladdvisning` er planen slik den ble vist (operativ + kladd), og
 * `neste` er den samme etter endringen.
 *
 * - En vakt (ny, endret eller fjernet) går i kladden når dagen ikke er
 *   publisert, når cellen alt er i kladden, eller i kladdens tidsrom når
 *   kladden tillater endringer i publisert plan. Kladden opprettes eller
 *   utvides til dagen.
 * - Alle andre statuser er operative: en status som erstatter en kladdvakt,
 *   gjelder med en gang og tar cellen ut av kladden.
 * - En vakt i publisert plan utenfor kladden endres operativt, uten egen
 *   bekreftelse: vaktplanansvarlig vet at publisert plan gjelder for alle.
 * - En passert dag endres alltid operativt (kladden endrer aldri fortiden).
 * - Et vaktfritak alene er alltid operativt og rører aldri kladden: det har
 *   sin egen revisjon, og kladden har aldri fritak (K-TIL-7). Det gis ikke på
 *   en registrering fra kladden, og ikke i samme endring som kladden (`DELT`).
 * - Én endring er atomisk og deles aldri lydløst: går en del i kladden, går
 *   hele i kladden, og en endring som også gjelder en passert dag eller en
 *   publisert dag kladden ikke har lov til å endre, avvises (`DELT`).
 * - En vakt i kladden som tas ut, og som la seg over en status med vaktvalg
 *   i den operative planen (Møte, #878), gir den statusen tilbake: cellen
 *   faller ut av kladden, for hånd og i et nytt forslag.
 * - Med flere statuser samme dag (#1028) gjelder det samme per registrering:
 *   en status som kan stå sammen med kladdens vakt, legges til operativt og
 *   lar kladdcellen stå, og kladden har da sett den (`Kladdcelle.sett`,
 *   #1108); en som ikke kan det, tar cellen ut av kladden. En endring kan
 *   legge høyst én ny status i en kladdcelle.
 */
export function fordelEndring(op: PlannerState, kladd: Kladd | null, kladdvisning: PlannerState, neste: PlannerState, today: IsoDate, { alltidKladd = false, gjeldende = sammeSomErstattet }: Fordelingsvalg = {}): Fordelt {
  const typer = vakttyper(op);
  const erVakt = (e?: CalendarEntry | null) => !!e && typer.has(e.statusId);
  const a = cellIndex(kladdvisning.entries);
  const b = cellIndex(neste.entries);
  const o = cellIndex(op.entries);
  const endringer = [...new Set([...a.keys(), ...b.keys()])].flatMap((k) => {
    const { ut, inn } = forskjell(a.get(k) ?? [], b.get(k) ?? []);
    if (!ut.length && !inn.length) return [];
    const c = (inn[0] ?? ut[0])!;
    const ov = kladd?.celler.find((z) => nokkel(z) === k);
    const skjult = ov && c.date >= today ? kladdensFjerning(op, ov, o.get(k) ?? [], today, gjeldende) : null;
    const ovAnvendt = !!skjult;
    const kladdNy = ovAnvendt ? ov!.ny : null;
    const nyFjernet = !!kladdNy && ut.some((e) => e.id === kladdNy.id);
    const felles = { k, ut, inn, c, ov, skjult: skjult ?? [], ovAnvendt, kladdNy, nyFjernet };
    if (ut.length === inn.length && ut.every((x, i) => bareFritak(x, inn[i]))) {
      // Fritaket står bare på den operative registreringen; en kladdcelle i konflikt står som den er.
      if (nyFjernet) throw new DomainError(DELT.fritak);
      return [{ ...felles, egenKladd: false, fast: null, fritak: true }];
    }
    const vakt = inn.some(erVakt) || (!inn.length && ut.some(erVakt));
    const kladdTillatt = vaktGaarIKladden(op, kladd, c.date, ovAnvendt);
    const egenKladd = vakt && kladdTillatt;
    // En passert dag, og en publisert dag kladden ikke har lov til å endre, kan bare endres operativt.
    const fast = c.date < today ? ('fortid' as const) : !kladdTillatt ? ('publisert' as const) : null;
    return [{ ...felles, egenKladd, fast, fritak: false }];
  });
  if (!endringer.length && bareRegistreringer(op, neste)) return { op, kladd };
  const fremtid = endringer.filter((e) => e.c.date >= today && !e.fritak);
  const datoer = new Set(endringer.map((e) => e.c.date));

  /** Fordelingen når endringene fra i dag går i kladden (`iKladd`) eller er operative. Passerte dager er alltid operative. */
  const fordel = (iKladd: boolean): Fordelt => {
    const idSted = new Map(op.entries.map((e) => [e.id, nokkel(e)]));
    const celler = new Map((kladd?.celler ?? []).map((c) => [nokkel(c), c]));
    const opEndring = new Map<string, CalendarEntry[]>();
    let fra = kladd?.fra;
    let til = kladd?.til;
    for (const { k, ut, inn, c, ov, skjult, ovAnvendt, kladdNy, nyFjernet, fritak } of endringer) {
      const opCelle = o.get(k) ?? [];
      const opUt = ut.filter((e) => e.id !== kladdNy?.id);
      if (fritak) {
        if (iKladd) throw new DomainError(DELT.fritak);
        opEndring.set(k, byttet(opCelle, opUt, inn));
      } else if (iKladd && c.date >= today) {
        if (inn.length > 1) throw new DomainError(FLERE_I_KLADDEN);
        // En kladdcelle i konflikt bygger nå på det som står i den operative planen (konflikten er løst).
        const erstatter = [...(ovAnvendt ? ov!.erstatter : []), ...opUt.map(withoutExempt)];
        let ny = inn[0] ? withoutExempt(inn[0]) : nyFjernet ? null : kladdNy;
        // En ID kan bare finnes én gang når kladden legges over.
        if (ny && idSted.has(ny.id) && idSted.get(ny.id) !== k) ny = { ...ny, id: newId('k') };
        // En vakt som tas ut av kladden, gir tilbake statusene med vaktvalg den la seg over (Møte, #878): cellen faller ut.
        const gjenoppretter = !ny && nyFjernet && erVakt(kladdNy) && !opUt.length && erstatter.every((e) => hasDutyChoice(op, e, today));
        const uendret = ny ? erstatter.length === 1 && sammeInnhold(ny, erstatter[0]) : !erstatter.length;
        if (uendret || gjenoppretter) celler.delete(k);
        else {
          const kjente = ovAnvendt ? ov!.erstatterRevisjoner : undefined;
          const revisjoner = kjente && erstatter.every((e) => e.id in kjente) ? Object.fromEntries(erstatter.map((e) => [e.id, kjente[e.id]!])) : undefined;
          celler.set(k, {
            personId: c.personId,
            date: c.date,
            ny,
            erstatter,
            ...(ov?.revisjon !== undefined ? { revisjon: ov.revisjon } : {}),
            ...(revisjoner ? { erstatterRevisjoner: revisjoner } : {}),
          });
        }
        fra = minst(fra, c.date);
        til = maks(til, c.date);
      } else {
        // Kladdcellen står når det nye kan stå sammen med kladdens status og det den skjuler; ellers faller den ut,
        // og det den skjulte, går ut sammen med den (endringen gjelder det som ble vist).
        const rules = rulesForDate(op, c.date, today);
        const forenlig = (e: CalendarEntry) => (!kladdNy || canCombine(rules, kladdNy.statusId, e.statusId)) && skjult.every((x) => canCombine(rules, x.statusId, e.statusId));
        const star = ovAnvendt && !nyFjernet && c.date >= today && inn.every(forenlig);
        opEndring.set(k, byttet(opCelle, star ? opUt : [...opUt, ...skjult], inn));
        if (ov && !star) celler.delete(k);
        // Det planleggeren selv legger ved siden av kladdcellen, har kladden sett (#1108; `personal_endre_kalender`).
        else if (ov && star) celler.set(k, medSett(ov, inn));
      }
    }
    const nyOp: PlannerState =
      !opEndring.size && bareRegistreringer(op, neste)
        ? op
        : {
            ...neste,
            ...(op.publishedThrough ? { publishedThrough: op.publishedThrough } : {}),
            entries: opEndring.size ? [...op.entries.filter((e) => !opEndring.has(nokkel(e))), ...[...opEndring.values()].flat()] : op.entries,
          };
    const liste = [...celler.values()];
    // Forslaget selv utvider kladden til perioden som er valgt; en manuell endring kan ikke utvide den hvor som helst.
    const hinder = kladd && !alltidKladd && fra && til ? utvidelseHinder(kladd, fra, til, today, op.publishedThrough) : null;
    if (hinder) throw new DomainError(hinder);
    const endretKladd = !kladd || liste.length !== kladd.celler.length || liste.some((c, i) => c !== kladd.celler[i]) || fra !== kladd.fra || til !== kladd.til;
    // En tom kladd forsvinner, unntatt med et forslag eller med lov til å endre den publiserte planen (som i databasen).
    const nyKladd: Kladd | null = !endretKladd ? kladd : liste.length || kladd?.forslag || kladd?.tillatPublisert ? { tillatPublisert: false, ...kladd, fra: fra!, til: til!, celler: liste } : null;
    return { op: nyOp, kladd: nyKladd };
  };

  // Én endring er atomisk: går en del av den i kladden, går hele (fra i dag) i kladden, så ingen del blir operativ for tidlig.
  // En del som bare kan endres operativt (passert dag, publisert dag uten tillatelse), deles aldri lydløst fra resten: da avvises endringen.
  const fast = endringer.find((e) => e.fast)?.fast;
  const iKladd = alltidKladd || fremtid.some((e) => e.egenKladd);
  if (iKladd && !alltidKladd && fast) throw new DomainError(DELT[fast]);
  let f = fordel(iKladd);
  // En endring som bare holder sammen med kladden (f.eks. ny Referent der kladden fjerner den forrige), blir en del av kladden.
  if (!iKladd && !fast && fremtid.length && transitionErrors(f.op, op, datoer, today).length) f = fordel(true);
  // Begge planlagene holder hver sin invariant.
  const feil = [...transitionErrors(f.op, op, datoer, today), ...transitionErrors(kladdTilstand(f.op, f.kladd, today, gjeldende).state, kladdvisning, datoer, today)];
  if (feil.length) throw new DomainError(`Endringen kan ikke lagres: ${[...new Set(feil)].join(' ')}`);
  return f;
}

export const FLERE_I_KLADDEN = 'En endring kan legge høyst én ny status i en dag i kladden. Gjør endringene hver for seg.';

/**
 * Registreringene som går ut av `xs` og kommer inn i `ys` (samme dag), etter
 * ID: en registrering med ny innhold går ut og kommer inn igjen.
 */
function forskjell(xs: readonly CalendarEntry[], ys: readonly CalendarEntry[]): { ut: CalendarEntry[]; inn: CalendarEntry[] } {
  const ider = new Map(ys.map((y) => [y.id, y]));
  const ut = xs.filter((x) => !likt(x, ider.get(x.id)));
  const forbi = new Set(ut.map((x) => x.id));
  const fra = new Map(xs.map((x) => [x.id, x]));
  const inn = ys.filter((y) => !fra.has(y.id) || forbi.has(y.id));
  // Samme rekkefølge, så et endret fritak står mot sin egen registrering.
  const plass = new Map(ut.map((x, i) => [x.id, i]));
  inn.sort((p, q) => (plass.get(p.id) ?? ut.length) - (plass.get(q.id) ?? ut.length));
  return { ut, inn };
}

/** Dagen der `ut` er tatt bort (etter ID) og `inn` lagt til. */
const byttet = (celle: readonly CalendarEntry[], ut: readonly CalendarEntry[], inn: readonly CalendarEntry[]): CalendarEntry[] => {
  const bort = new Set(ut.map((e) => e.id));
  return [...celle.filter((e) => !bort.has(e.id)), ...inn];
};

/** Registreringen uten fritaket: kladden har aldri vaktfritak. */
function withoutExempt(e: CalendarEntry): CalendarEntry {
  if (!e.exempt) return e;
  const { exempt: _e, ...rest } = e;
  return rest;
}

// --- Publisering ---------------------------------------------------------------------------

export interface Publiseringscelle {
  personId: string;
  date: IsoDate;
  /** Registreringene publiseringen fjernet (de andre den dagen står urørt, #1028). */
  for: CalendarEntry[];
  etter: CalendarEntry | null;
}

/** Siste publisering: det som trengs for en trygg tilbaketrekking innen 24 timer. */
export interface Publisering {
  /** Tidspunktet (ms), som serverens publiseringstidspunkt. */
  tid: number;
  forPublisertTil?: IsoDate;
  etterPublisertTil?: IsoDate;
  celler: Publiseringscelle[];
}

export const TILBAKETREKKING_MS = 24 * 60 * 60 * 1000;

export interface Udekket {
  date: IsoDate;
  status: StatusDefinition;
  antall: number;
}

export interface Publiseringsplan {
  /** Tidsrommet som publiseres (fra første upubliserte dag eller kladdens start, aldri før i dag). */
  fra: IsoDate;
  til: IsoDate;
  celler: Publiseringscelle[];
  /** Vakter i kladdens tidsrom før og etter. */
  antall: { for: number; etter: number };
  /** Hver lettere oppgave (som Referent, docs/personal.md §6.4) for seg: antall i kladdens tidsrom før og etter. */
  oppgaver: { status: StatusDefinition; for: number; etter: number }[];
  udekket: Udekket[];
  konflikter: Kladdcelle[];
  /** Kladdceller før i dag, som ikke publiseres. */
  utlopte: Kladdcelle[];
  /** Grunnlaget for det automatiske forslaget er endret: det må oppdateres før publisering. */
  foreldet: boolean;
  /** Kandidater som er blitt ugyldige (kvalifikasjon, arbeidsdag, to like vakter samme dag). */
  ugyldige: string[];
  /** Den operative planen etter publisering. */
  state: PlannerState;
}

/** Grunnlaget et automatisk forslag bygger på: den operative planen i forslagets tidsrom, og dagen det ble laget. */
export const forslagsgrunnlag = (op: PlannerState, request: AllocationRequest, today: IsoDate): string => `${today}|${proposalFingerprint(op, request, today)}`;

/** Det automatiske forslaget bygger på et annet grunnlag enn den operative planen i dag (avgjort på serveren når `foreldet` er satt). */
export function forslagForeldet(op: PlannerState, kladd: Kladd | null, today: IsoDate): boolean {
  const f = kladd?.forslag;
  if (!f) return false;
  if (f.foreldet !== undefined) return f.foreldet;
  return f.grunnlag !== undefined && forslagsgrunnlag(op, f.request, today) !== f.grunnlag;
}

export const FORELDET = 'Kalenderen er endret siden forslaget ble laget. Oppdater forslaget for en ny vurdering før publisering.';

/**
 * Hvorfor en manuell endring ikke kan utvide kladden til `fra`–`til`, eller
 * `null` (B19, OUSFAR). Med et automatisk forslag kan delen av kladden som
 * ikke har passert, være høyst like lang som et forslag (`MAX_PERIOD_DAYS`),
 * så forslaget alltid kan oppdateres samlet (`nyttForslagHinder`). Med lov til å endre publisert plan kan den
 * ikke utvides over publiserte dager den ikke gjaldt fra før, så tillatelsen
 * aldri gjelder dager den ikke er valgt for. Ellers kan kladden utvides som
 * før. Databasen kontrollerer det samme (`personal.etter_kladdendring`).
 */
export function utvidelseHinder(kladd: Pick<Kladd, 'fra' | 'til' | 'tillatPublisert' | 'forslag'>, fra: IsoDate, til: IsoDate, today: IsoDate, publishedThrough: IsoDate | undefined): string | null {
  if (fra === kladd.fra && til === kladd.til) return null;
  const start = fra < today ? today : fra;
  if (kladd.forslag && start <= til && diffDays(start, til) + 1 > MAX_PERIOD_DAYS)
    return `Kladden har et automatisk forslag, og da kan den delen som ikke har passert, være høyst ${MAX_PERIOD_DAYS} dager, så forslaget kan oppdateres samlet. Endringen ville gjort den ${formatDateNo(start)} til ${formatDateNo(til)}. Publiser eller avbryt forslaget først.`;
  if (kladd.tillatPublisert && publishedThrough) {
    const etter = maks(today, addDays(kladd.til, 1))!;
    const for_ = maks(today, fra)!;
    const forFoer = minst(publishedThrough, addDays(kladd.fra, -1))!;
    if ((til > kladd.til && etter <= minst(til, publishedThrough)!) || (fra < kladd.fra && for_ <= forFoer))
      return `Kladden har lov til å endre publisert plan ${formatDateNo(kladd.fra)} til ${formatDateNo(kladd.til)}. Endringen ville tatt med publiserte dager utenfor, som tillatelsen ikke er valgt for. Lag et nytt forslag for hele perioden, eller publiser kladden først.`;
  }
  return null;
}

/**
 * Hvorfor et nytt forslag ikke kan legges på kladden, eller `null` (B19,
 * OUSFAR): det må dekke hele kladden fra i dag, så hele kladden vurderes på
 * grunnlaget forslaget lagres med, og beholde tillatelsen til å endre
 * publisert plan, så tillatelsen aldri gjelder dager den ikke er valgt for.
 * Databasen kontrollerer det samme (`personal_lagre_forslag`).
 */
export function nyttForslagHinder(kladd: Pick<Kladd, 'fra' | 'til' | 'tillatPublisert'> | null, request: Pick<AllocationRequest, 'from' | 'to' | 'allowPublished'>, today: IsoDate): string | null {
  if (!kladd) return null;
  const start = kladd.fra < today ? today : kladd.fra;
  const fra = request.from < today ? today : request.from;
  if (start <= kladd.til && (fra > start || request.to < kladd.til))
    return `Kladden gjelder ${formatDateNo(start)} til ${formatDateNo(kladd.til)}. Et nytt forslag må dekke hele kladden fra i dag, så hele kladden vurderes på nytt. Velg en periode som dekker den, eller avbryt kladden først.`;
  if (kladd.tillatPublisert && !request.allowPublished)
    return 'Kladden har lov til å endre publisert plan. Tillat endringer i publisert plan også for det nye forslaget, eller avbryt kladden først.';
  return null;
}

/** Hva «Publiser forslag» vil gjøre, uten å gjøre det. */
export function publiseringsplan(op: PlannerState, kladd: Kladd, today: IsoDate, gjeldende: Gjeldende = sammeSomErstattet): Publiseringsplan {
  const v = kladdTilstand(op, kladd, today, gjeldende);
  const til = maks(op.publishedThrough, kladd.til)!;
  const forsteUpubliserte = op.publishedThrough ? addDays(op.publishedThrough, 1) : kladd.fra;
  const fra = maks(today, minst(kladd.fra, forsteUpubliserte))!;
  const statuses = statusIndex(op.rules);
  const navn = (id: string) => personById(op, id)?.name ?? 'Ukjent';
  const ugyldige = [
    ...v.anvendt.flatMap((c) => (c.ny ? entryProblems(v.state, c.ny, today).map((p) => `${statuses.get(c.ny!.statusId)?.name ?? 'Vakt'} ${c.date}, ${navn(c.personId)}: ${p.message}`) : [])),
    ...transitionErrors(v.state, op, v.anvendt.map((c) => c.date), today),
    // Kladden endrer publisert plan bare med uttrykkelig tillatelse (§5).
    ...(kladd.tillatPublisert ? [] : v.anvendt.filter((c) => erPublisert(op, c.date)).map((c) => `${navn(c.personId)} ${c.date} er i publisert plan, som kladden ikke har lov til å endre.`)),
  ];
  const udekket: Udekket[] = [];
  if (fra <= til)
    for (const d of eachDay(fra, til))
      for (const s of dayCoverage(v.state, d, today)) if (s.missing) udekket.push({ date: d, status: s.status, antall: s.missing });
  const iTidsrom = (s: PlannerState, ider: ReadonlySet<string>) => s.entries.filter((e) => ider.has(e.statusId) && e.date >= kladd.fra && e.date <= kladd.til).length;
  const vakter = new Set(allocatedTypes(op, 'duty').map((r) => r.statusId));
  return {
    fra,
    til,
    celler: v.anvendt.map((c) => ({ personId: c.personId, date: c.date, for: [...(v.fjernet.get(nokkel(c)) ?? [])], etter: c.ny })),
    antall: { for: iTidsrom(op, vakter), etter: iTidsrom(v.state, vakter) },
    oppgaver: allocatedTypes(op, 'task').flatMap((r) => {
      const status = statuses.get(r.statusId);
      const ider = new Set([r.statusId]);
      return status ? [{ status, for: iTidsrom(op, ider), etter: iTidsrom(v.state, ider) }] : [];
    }),
    udekket,
    konflikter: v.konflikter,
    utlopte: v.utlopte,
    foreldet: forslagForeldet(op, kladd, today),
    ugyldige: [...new Set(ugyldige)],
    state: { ...v.state, publishedThrough: til },
  };
}

const flertall = (n: number, en: string, flere: string) => `${n} ${n === 1 ? en : flere}`;
export const konfliktTekst = (n: number): string =>
  `${flertall(n, 'vakt', 'vakter')} i kladden er i konflikt med endringer i kalenderen. Oppdater forslaget eller fjern konfliktene før publisering.`;

/** Antall udekkede plasser i en publiseringsplan (det brukeren bekrefter). */
export const antallUdekket = (plan: Pick<Publiseringsplan, 'udekket'>): number => plan.udekket.reduce((n, u) => n + u.antall, 0);

/** Kan publiseres nå: ingen konflikter, ingen ugyldige kandidater og ikke et foreldet forslag. */
export const publiserbar = (plan: Publiseringsplan): boolean => !plan.konflikter.length && !plan.ugyldige.length && !plan.foreldet;

/** «Publiser forslag»: godtar og publiserer kladden i én atomisk endring. Avviser et foreldet forslag, konflikter og ugyldige kandidater. */
export function publiser(op: PlannerState, kladd: Kladd, today: IsoDate, naa: number, gjeldende: Gjeldende = sammeSomErstattet): { op: PlannerState; publisering: Publisering; plan: Publiseringsplan } {
  const plan = publiseringsplan(op, kladd, today, gjeldende);
  if (plan.foreldet) throw new DomainError(FORELDET);
  if (plan.konflikter.length) throw new DomainError(konfliktTekst(plan.konflikter.length));
  if (plan.ugyldige.length) throw new DomainError(`Forslaget kan ikke publiseres: ${plan.ugyldige.join(' ')}`);
  return {
    op: plan.state,
    plan,
    publisering: { tid: naa, ...(op.publishedThrough ? { forPublisertTil: op.publishedThrough } : {}), etterPublisertTil: plan.til, celler: plan.celler },
  };
}

export const kanTrekkesTilbake = (p: Publisering | null, naa: number): p is Publisering => !!p && naa - p.tid < TILBAKETREKKING_MS;

/** Publiseringsgrensen etter en tilbaketrekking: aldri før i går, og aldri etter grensen publiseringen satte. */
export const publisertTilEtterTilbaketrekking = (forrige: IsoDate | undefined, etter: IsoDate | undefined, today: IsoDate): IsoDate | undefined =>
  minst(maks(forrige, addDays(today, -1)), etter);

/**
 * «Trekk tilbake siste publisering»: gjenoppretter den forrige operative
 * planen i cellene publiseringen endret, fra i dag (passerte vaktdager
 * skrives ikke om). Avvises i sin helhet når en av cellene er endret etter
 * publiseringen (årsaken etter rollen, `endretEtterPublisering`). Det
 * tilbaketrukne forslaget blir kladd igjen når det ikke finnes en annen
 * aktiv kladd.
 */
export function trekkTilbake(op: PlannerState, p: Publisering | null, kladd: Kladd | null, today: IsoDate, naa: number, role: Role): { op: PlannerState; kladd: Kladd | null } {
  if (!kanTrekkesTilbake(p, naa)) throw new DomainError(TILBAKETREKKING_FOR_SENT);
  const idx = cellIndex(op.entries);
  const aktuelle = p.celler.filter((c) => c.date >= today);
  // Endret etter publiseringen: den publiserte registreringen er borte eller endret, eller (når publiseringen
  // bare fjernet) dagen har fått noe som ikke kan stå sammen med det som gjenopprettes (#1028).
  const endret = aktuelle.filter((c) => {
    const celle = idx.get(nokkel(c)) ?? [];
    if (c.etter) {
      const naa = celle.find((e) => e.id === c.etter!.id);
      return !likt(naa, c.etter) && !sammeInnholdMedFritak(naa, c.etter);
    }
    const rules = rulesForDate(op, c.date, today);
    return celle.some((e) => !c.for.length || c.for.some((f) => !canCombine(rules, f.statusId, e.statusId)));
  });
  if (endret.length) throw new DomainError(endretEtterPublisering(op, endret.map((c) => (c.etter ?? c.for[0])!), role));
  const bort = new Set(aktuelle.flatMap((c) => (c.etter ? [c.etter.id] : [])));
  const igjen = new Set(op.entries.filter((e) => !bort.has(e.id)).map((e) => e.id));
  const gjenopprettet = aktuelle.map((c) => ({ c, tilbake: c.for.map((f) => (igjen.has(f.id) ? { ...f, id: newId('s') } : f)) }));
  const tilbake = gjenopprettet.flatMap((x) => x.tilbake);
  const publisertTil = publisertTilEtterTilbaketrekking(p.forPublisertTil, p.etterPublisertTil, today);
  const { publishedThrough: _p, ...uten } = op;
  const nyOp: PlannerState = { ...uten, ...(publisertTil ? { publishedThrough: publisertTil } : {}), entries: [...op.entries.filter((e) => !bort.has(e.id)), ...tilbake] };
  const hindring = tilbaketrekkingHindring(op, nyOp, tilbake, aktuelle.map((c) => c.date), today);
  if (hindring.length) throw new DomainError(`Publiseringen kan ikke trekkes tilbake: ${hindring.slice(0, 3).join(' ')}${hindring.length > 3 ? ' …' : ''} Rett vaktene manuelt. Ingenting er endret.`);
  const celler = gjenopprettet
    .filter(({ c }) => !(c.for.length === 1 && sammeInnhold(c.for[0], c.etter)) && !(!c.for.length && !c.etter))
    .map(({ c, tilbake: t }) => ({ personId: c.personId, date: c.date, ny: c.etter && withoutExempt(c.etter), erstatter: t.map(withoutExempt) }));
  const nyKladd: Kladd | null =
    kladd || !celler.length
      ? kladd
      : {
          fra: celler.reduce((m, c) => minst(m, c.date)!, celler[0]!.date),
          til: celler.reduce((m, c) => maks(m, c.date)!, celler[0]!.date),
          tillatPublisert: celler.some((c) => erPublisert(nyOp, c.date)),
          celler,
        };
  return { op: nyOp, kladd: nyKladd };
}

const sammeInnholdMedFritak = (a: CalendarEntry | null | undefined, b: CalendarEntry | null | undefined) => sammeInnhold(a, b) && !!a?.exempt === !!b?.exempt;

export const TILBAKETREKKING_FOR_SENT = 'Bare siste publisering kan trekkes tilbake, og bare de første 24 timene.';

/** Årsaken for roller uten myndighet over vaktfritak: uten antall, status eller dato (K-TIL-4/7). */
export const TILBAKETREKKING_ENDRET = 'Publiseringen kan ikke trekkes tilbake fordi kalenderen er endret etter publiseringen. Rett vaktene manuelt.';

/**
 * Årsaken når en vakt er endret etter publiseringen, også bare fritaket, uten
 * å si det (§8.4). Antallet, statusen og datoen nevnes bare for roller med
 * myndighet over vaktfritak; andre får den samme korte årsaken uansett hva som
 * er endret, så en endring av et skjermet fritak ikke kan knyttes til en celle.
 */
export function endretEtterPublisering(op: PlannerState, vakter: CalendarEntry[], role: Role): string {
  if (!seesExemptionDetails(role)) return TILBAKETREKKING_ENDRET;
  const statuses = statusIndex(op.rules);
  const hva = vakter.slice(0, 3).map((e) => `${statuses.get(e.statusId)?.name ?? 'vakt'} ${e.date}`);
  return `Publiseringen kan ikke trekkes tilbake fordi ${flertall(vakter.length, 'vakt', 'vakter')} er endret etter publiseringen (${hva.join(', ')}${vakter.length > 3 ? ' …' : ''}). Rett vaktene manuelt.`;
}

/**
 * Hele den gjenopprettede planen valideres samlet: de gjenopprettede vaktene
 * mot dagens regler og kvalifikasjoner, planens invarianter (f.eks. to like
 * vakter samme dag), og ingen vakt fra i dag etter den nye publiseringsgrensen
 * (en nyere tildeling etter publiseringen).
 */
function tilbaketrekkingHindring(op: PlannerState, nyOp: PlannerState, tilbake: CalendarEntry[], datoer: IsoDate[], today: IsoDate): string[] {
  const typer = vakttyper(nyOp);
  const statuses = statusIndex(nyOp.rules);
  const navn = (e: CalendarEntry) => `${statuses.get(e.statusId)?.name ?? 'Vakt'} ${e.date}, ${personById(nyOp, e.personId)?.name ?? 'ukjent'}`;
  const nyere = nyOp.entries.filter((e) => typer.has(e.statusId) && e.date >= today && !erPublisert(nyOp, e.date)).map((e) => `${navn(e)} er lagt inn etter publiseringen.`);
  const ugyldige = tilbake.flatMap((e) => entryProblems(nyOp, e, today).map((x) => `${navn(e)}: ${x.message}`));
  return [...new Set([...nyere, ...ugyldige, ...transitionErrors(nyOp, op, datoer, today)])];
}

/** Konfliktene som forkastes: kladdcellene tas ut, den operative planen står. */
export const utenKonflikter = (kladd: Kladd, konflikter: Kladdcelle[]): Kladd => {
  const bort = new Set(konflikter.map(nokkel));
  return { ...kladd, celler: kladd.celler.filter((c) => !bort.has(nokkel(c))) };
};

export interface Konfliktbeskrivelse {
  celle: Kladdcelle;
  person: string;
  /** Vakten i kladden som ikke lenger gjelder (eller som skulle fjernes). */
  vakt?: StatusDefinition;
  /** Det som står i den operative planen nå. */
  naa?: StatusDefinition;
}

export function beskrivKonflikt(op: PlannerState, c: Kladdcelle): Konfliktbeskrivelse {
  const s = statusIndex(op.rules);
  const naa = entryAt(op, c.personId, c.date);
  const vakt = c.ny ?? c.erstatter[0];
  return { celle: c, person: personById(op, c.personId)?.name ?? '', ...(vakt ? { vakt: s.get(vakt.statusId) } : {}), ...(naa ? { naa: s.get(naa.statusId) } : {}) };
}
