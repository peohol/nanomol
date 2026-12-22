import { allocationSettings, statusrolle } from './catalog.ts';
import { addDays, eachDay, formatDateLong, toUtc, todayIn } from './dates.ts';
import { isWorkday } from './people.ts';
import { allocationBlockers, buildProblem, dateOfDay, dayNumber } from './allocation/model.ts';
import { dayCost, personCost, sum } from './allocation/cost.ts';
import { combinesWithAll } from './kombinasjoner.ts';
import { entriesAt, freeForNew, personById, rulesForDate, statusIndex, type Violation } from './rules.ts';
import type { CalendarEntry, IsoDate, PlannerState, RuleSet, TimeRange } from './types.ts';

/**
 * Vaktforespørsler: «Gi bort vakten» og «Bytt vakt» (Peder 21.12.2026,
 * docs/personal.md §6.7). Reglene her er de samme i appen og på serveren:
 * hvilke vakter som kan inngå, svarfristene, sluttfristen, skjermingen av
 * medarbeidere som har fri, rangeringen av kandidatene og vurderingen av et
 * bytte. Databasen holder tilstanden og kontrollerer de harde kravene på nytt
 * når en forespørsel godtas.
 *
 * Tid er millisekunder siden 1970 (UTC). Datoer og klokkeslett i
 * fagmiljøets tidssone regnes om med `lokaltTidspunkt`, så sommertid følger
 * fagmiljøet.
 */

const TIME = 3_600_000;
const DOGN = 24 * TIME;

/**
 * Normal arbeidstid på en arbeidsdag: 08:00–16:00. Brukes der fristene teller
 * arbeidstid, og som vaktens start (vaktene er dagbaserte og har ikke eget
 * klokkeslett). Ingen innstilling (docs/personal.md §6.7, «Tiden»).
 */
export const ARBEIDSTID: TimeRange = { start: 8 * 60, end: 16 * 60 };

/** Sluttfristen er minst så mange timer før vakten starter. */
export const SLUTTFRIST_TIMER = 24;
/** … og aldri så sent at det er mindre enn så mange arbeidstimer igjen til vakten, så initiativtakeren kan kontakte vaktplanansvarlig. */
export const ARBEIDSTIMER_ETTER_SLUTTFRIST = 4;
/** Hvor lenge en mottatt forespørsel om overtakelse teller i rangeringen, med jevnt avtagende vekt. */
export const NYLIG_DAGER = 30;

/** Klokken en svarfrist går på: hele arbeidsdager (`dogn`), eller bare arbeidstiden på dem (`arbeidstid`). */
export type Klokke = 'dogn' | 'arbeidstid';

export interface Svartid {
  timer: number;
  klokke: Klokke;
}

/**
 * Svartiden per kandidat etter tiden til vakten (`tilVakt`, ms), med
 * grensene entydig: over 14 døgn 72 timer, over 7 til og med 14 døgn 48
 * timer, over 3 til og med 7 døgn 24 timer, fra og med 24 timer til og med 3
 * døgn 6 arbeidstimer, og under 24 timer ingen (kontakt vaktplanansvarlig).
 */
export function svartid(tilVakt: number): Svartid | null {
  if (tilVakt > 14 * DOGN) return { timer: 72, klokke: 'dogn' };
  if (tilVakt > 7 * DOGN) return { timer: 48, klokke: 'dogn' };
  if (tilVakt > 3 * DOGN) return { timer: 24, klokke: 'dogn' };
  if (tilVakt >= DOGN) return { timer: 6, klokke: 'arbeidstid' };
  return null;
}

// ---------------------------------------------------------------------------
// Lokal tid
// ---------------------------------------------------------------------------

const formater = new Map<string, Intl.DateTimeFormat>();

/** Forskjellen mellom lokal tid i tidssonen og UTC i øyeblikket `ms`, i ms. */
function forskyvning(tidssone: string, ms: number): number {
  let f = formater.get(tidssone);
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', { timeZone: tidssone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' });
    formater.set(tidssone, f);
  }
  const deler = Object.fromEntries(f.formatToParts(new Date(ms)).map((p) => [p.type, p.value]));
  const lokal = Date.UTC(Number(deler.year), Number(deler.month) - 1, Number(deler.day), Number(deler.hour), Number(deler.minute), Number(deler.second));
  return lokal - (ms - (((ms % 1000) + 1000) % 1000));
}

/** Øyeblikket da klokken i tidssonen viser `minutter` etter midnatt den lokale datoen `dato`. */
export function lokaltTidspunkt(tidssone: string, dato: IsoDate, minutter: number): number {
  const naiv = toUtc(dato).getTime() + minutter * 60_000;
  let t = naiv - forskyvning(tidssone, naiv);
  t = naiv - forskyvning(tidssone, t);
  return t;
}

/** Den lokale datoen i tidssonen i øyeblikket `ms`. */
export const lokalDato = (tidssone: string, ms: number): IsoDate => todayIn(tidssone, new Date(ms));

/** Datoen og klokkeslettet («12.00») til tidspunktet i fagmiljøets tidssone. */
function lokalt(tidssone: string, ms: number): { dato: IsoDate; klokke: string } {
  const lokal = ms + forskyvning(tidssone, ms);
  const min = Math.floor((((lokal % DOGN) + DOGN) % DOGN) / 60_000);
  const to = (n: number) => String(n).padStart(2, '0');
  return { dato: new Date(lokal).toISOString().slice(0, 10) as IsoDate, klokke: `${to(Math.floor(min / 60))}.${to(min % 60)}` };
}

/** Et tidspunkt slik fristene står i e-postene og varslene: «onsdag 6. januar kl. 12.00» i fagmiljøets tidssone. */
export function fristtekst(tidssone: string, ms: number): string {
  const { dato, klokke } = lokalt(tidssone, ms);
  return `${formatDateLong(dato, false)} kl. ${klokke}`;
}

/**
 * Svarfristen i appen, sett fra nå (Peder 22.12.2026): «kl. 12.00» når den er
 * i dag, «kl. 12.00 i morgen», og ellers «ca. 3 dager», rundet til nærmeste
 * hele antall og aldri under to.
 */
export function svarinnen(tidssone: string, frist: number, naa: number): string {
  const f = lokalt(tidssone, frist);
  const iDag = lokalt(tidssone, naa).dato;
  if (f.dato <= iDag) return `kl. ${f.klokke}`;
  if (f.dato === addDays(iDag, 1)) return `kl. ${f.klokke} i morgen`;
  return `ca. ${Math.max(2, Math.round((frist - naa) / DOGN))} dager`;
}

/** Vaktens start: arbeidstidens start på vaktdagen, i fagmiljøets tidssone. */
export const vaktstart = (state: Pick<PlannerState, 'unit'>, dato: IsoDate): number => lokaltTidspunkt(state.unit.timeZone, dato, ARBEIDSTID.start);

// ---------------------------------------------------------------------------
// Klokken
// ---------------------------------------------------------------------------

/** Et tidsrom [fra, til) i ms. */
export interface Intervall {
  fra: number;
  til: number;
}

type Regelkilde = Pick<PlannerState, 'rules' | 'ruleVersions' | 'unit'>;

/**
 * Tidsrommene klokken går i fra og med `fraDato` til og med `tilDato`: hele
 * arbeidsdager (`dogn`) eller arbeidstiden på dem (`arbeidstid`), etter
 * fagmiljøets arbeidskalender og de norske helligdagene (`isWorkday`). Helg,
 * helligdager og andre fridager i arbeidskalenderen står klokken stille.
 */
export function klokkeintervaller(state: Regelkilde, klokke: Klokke, fraDato: IsoDate, tilDato: IsoDate, today?: IsoDate): Intervall[] {
  const tz = state.unit.timeZone;
  const ut: Intervall[] = [];
  for (const dato of eachDay(fraDato, tilDato)) {
    if (!isWorkday(dato, rulesForDate(state, dato, today))) continue;
    const iv =
      klokke === 'dogn'
        ? {
            fra: lokaltTidspunkt(tz, dato, 0),
            til: lokaltTidspunkt(tz, addDays(dato, 1), 0),
          }
        : {
            fra: lokaltTidspunkt(tz, dato, ARBEIDSTID.start),
            til: lokaltTidspunkt(tz, dato, ARBEIDSTID.end),
          };
    const forrige = ut[ut.length - 1];
    if (forrige && forrige.til === iv.fra) forrige.til = iv.til;
    else ut.push(iv);
  }
  return ut;
}

/** `a` uten tidsrommene i `b` (begge sortert). */
export function uten(a: readonly Intervall[], b: readonly Intervall[]): Intervall[] {
  const ut: Intervall[] = [];
  for (const iv of a) {
    let fra = iv.fra;
    for (const x of b) {
      if (x.til <= fra || x.fra >= iv.til) continue;
      if (x.fra > fra) ut.push({ fra, til: x.fra });
      fra = Math.max(fra, x.til);
      if (fra >= iv.til) break;
    }
    if (fra < iv.til) ut.push({ fra, til: iv.til });
  }
  return ut;
}

/** Tiden klokken går mellom `fra` og `til`. */
export function tell(iv: readonly Intervall[], fra: number, til: number): number {
  let n = 0;
  for (const x of iv) n += Math.max(0, Math.min(til, x.til) - Math.max(fra, x.fra));
  return n;
}

/** Øyeblikket klokken har gått `varighet` fra `fra`, eller null når tidsrommene ikke rekker. */
export function leggTil(iv: readonly Intervall[], fra: number, varighet: number): number | null {
  let rest = varighet;
  for (const x of iv) {
    const s = Math.max(fra, x.fra);
    if (s >= x.til) continue;
    if (x.til - s >= rest) return s + rest;
    rest -= x.til - s;
  }
  return null;
}

/** Øyeblikket det er `varighet` klokketid igjen til `til`, eller null når tidsrommene ikke rekker. */
export function trekkFra(iv: readonly Intervall[], til: number, varighet: number): number | null {
  let rest = varighet;
  for (let i = iv.length - 1; i >= 0; i--) {
    const x = iv[i]!;
    const s = Math.min(til, x.til);
    if (s <= x.fra) continue;
    if (s - x.fra >= rest) return s - rest;
    rest -= s - x.fra;
  }
  return null;
}

/**
 * Når klokken begynner å gå for en forespørsel sendt `naa`: med en gang når
 * den går, ellers ved arbeidstidens start den neste arbeidsdagen (en
 * forespørsel sendt lørdag eller sent om kvelden før en fridag regnes fra
 * mandag kl. 08:00).
 */
export function klokkestart(state: Regelkilde, iv: readonly Intervall[], naa: number): number | null {
  if (iv.some((x) => x.fra <= naa && naa < x.til)) return naa;
  const neste = iv.find((x) => x.fra > naa);
  if (!neste) return null;
  return lokaltTidspunkt(state.unit.timeZone, lokalDato(state.unit.timeZone, neste.fra), ARBEIDSTID.start);
}

// ---------------------------------------------------------------------------
// Fristene
// ---------------------------------------------------------------------------

/**
 * Den absolutte sluttfristen for en vakt: 24 timer før vakten starter, men
 * aldri senere enn at det er minst fire arbeidstimer igjen til vakten, så
 * initiativtakeren får beskjed i arbeidstiden og kan kontakte
 * vaktplanansvarlig (en vakt mandag har sluttfrist fredag kl. 12:00).
 */
export function sluttfrist(state: Regelkilde, dato: IsoDate, today?: IsoDate): number {
  const start = vaktstart(state, dato);
  const tz = state.unit.timeZone;
  const iv = klokkeintervaller(state, 'arbeidstid', addDays(dato, -60), addDays(dato, -1), today);
  const arbeid = trekkFra(iv, start, ARBEIDSTIMER_ETTER_SLUTTFRIST * TIME) ?? lokaltTidspunkt(tz, addDays(dato, -60), 0);
  return Math.min(start - SLUTTFRIST_TIMER * TIME, arbeid);
}

export interface Kandidatfrist {
  /** Når klokken begynte å gå (sendt, eller neste arbeidsdag kl. 08:00). */
  start: number;
  /** Svarfristen. */
  frist: number;
  svartid: Svartid;
  /** Fristen er kortet ned til sluttfristen. */
  kortet: boolean;
}

/**
 * Svarfristen for en kandidat som spørres `naa` om en vakt som starter
 * `start` (ms) med sluttfristen `slutt`: den ordinære svartiden på sin klokke
 * fra klokkestart. Går den forbi sluttfristen, blir sluttfristen fristen, men
 * bare når det er minst halvparten av den ordinære svartiden igjen på den
 * samme klokken; ellers er det for sent (null), og ingen flere spørres.
 */
export function kandidatfrist(state: Regelkilde, naa: number, start: number, slutt: number, today?: IsoDate): Kandidatfrist | null {
  const st = svartid(start - naa);
  if (!st || naa >= slutt) return null;
  const tz = state.unit.timeZone;
  const iv = klokkeintervaller(state, st.klokke, lokalDato(tz, naa), lokalDato(tz, slutt), today);
  const s = klokkestart(state, iv, naa);
  if (s === null || s >= slutt) return null;
  const varighet = st.timer * TIME;
  const ordinaer = leggTil(iv, s, varighet);
  if (ordinaer !== null && ordinaer <= slutt) return { start: s, frist: ordinaer, svartid: st, kortet: false };
  return tell(iv, s, slutt) * 2 >= varighet ? { start: s, frist: slutt, svartid: st, kortet: true } : null;
}

// ---------------------------------------------------------------------------
// Skjermingen
// ---------------------------------------------------------------------------

/** Skjermer statusen fra vaktforespørsler (`shieldsFromRequests`)? */
export const skjermer = (rules: Pick<RuleSet, 'statuses'>, statusId: string): boolean => statusIndex(rules as RuleSet).get(statusId)?.shieldsFromRequests === true;

/**
 * Tidsrommene medarbeideren er skjermet fra vaktforespørsler mellom datoene:
 * hele dagen med en status som skjermer, eller bare klokkeslettet når
 * registreringen har det. Med flere statuser samme dag skjermer én av dem.
 */
export function skjermet(state: PlannerState, personId: string, fraDato: IsoDate, tilDato: IsoDate, today?: IsoDate): Intervall[] {
  const tz = state.unit.timeZone;
  const ut: Intervall[] = [];
  for (const dato of eachDay(fraDato, tilDato)) {
    const regler = rulesForDate(state, dato, today);
    for (const e of entriesAt(state, personId, dato, today)) {
      if (!skjermer(regler, e.statusId)) continue;
      ut.push(
        e.time
          ? {
              fra: lokaltTidspunkt(tz, dato, e.time.start),
              til: lokaltTidspunkt(tz, dato, e.time.end),
            }
          : {
              fra: lokaltTidspunkt(tz, dato, 0),
              til: lokaltTidspunkt(tz, addDays(dato, 1), 0),
            },
      );
    }
  }
  ut.sort((a, b) => a.fra - b.fra);
  const slatt: Intervall[] = [];
  for (const x of ut) {
    const siste = slatt[slatt.length - 1];
    if (siste && x.fra <= siste.til) siste.til = Math.max(siste.til, x.til);
    else slatt.push({ ...x });
  }
  return slatt;
}

export interface Svarmulighet {
  /** Medarbeideren er skjermet når klokken begynner å gå. */
  skjermetVedStart: boolean;
  /** Klokketid mellom start og frist. */
  svartid: number;
  /** Klokketid mellom start og frist uten skjermingen. */
  tilgjengelig: number;
  /** En reell mulighet til å svare: ikke skjermet ved start, og minst halvparten av svartiden uten skjerming. */
  rimelig: boolean;
}

/**
 * Har medarbeideren en reell mulighet til å svare innen fristen uten å måtte
 * gjøre det i fritiden? Ja når hen ikke er skjermet idet klokken begynner å
 * gå, og minst halvparten av svartiden (målt på den samme klokken) ligger
 * utenfor skjermingen. Med `underveis` (en forespørsel som alt er sendt)
 * gjelder bare halvparten: den som alt har fått forespørselen, beholder den
 * så lenge hen har hatt eller har nok tid.
 */
export function svarmulighet(state: PlannerState, personId: string, frist: Kandidatfrist, { underveis = false, today }: { underveis?: boolean; today?: IsoDate } = {}): Svarmulighet {
  const tz = state.unit.timeZone;
  const fraDato = lokalDato(tz, frist.start);
  const tilDato = lokalDato(tz, frist.frist);
  const iv = klokkeintervaller(state, frist.svartid.klokke, fraDato, tilDato, today);
  const skjerm = skjermet(state, personId, addDays(fraDato, -1), tilDato, today);
  const total = tell(iv, frist.start, frist.frist);
  const tilgjengelig = tell(uten(iv, skjerm), frist.start, frist.frist);
  const skjermetVedStart = skjerm.some((x) => x.fra <= frist.start && frist.start < x.til);
  return {
    skjermetVedStart,
    svartid: total,
    tilgjengelig,
    rimelig: (underveis || !skjermetVedStart) && tilgjengelig * 2 >= total,
  };
}

/**
 * Det tidligste tidspunktet (arbeidstidens start en arbeidsdag) en forespørsel
 * til medarbeideren kan sendes med en reell mulighet til å svare før
 * sluttfristen, fra i morgen og høyst til sluttfristen; null når det ikke
 * finnes. Til beskjeden «Du kan sende en forespørsel fra …» ved et bytte.
 */
export function tidligsteUtsending(state: PlannerState, personId: string, naa: number, start: number, slutt: number, today?: IsoDate): number | null {
  const tz = state.unit.timeZone;
  const fra = addDays(lokalDato(tz, naa), 1);
  const til = lokalDato(tz, slutt);
  for (const dato of fra <= til ? eachDay(fra, til) : []) {
    if (!isWorkday(dato, rulesForDate(state, dato, today))) continue;
    const t = lokaltTidspunkt(tz, dato, ARBEIDSTID.start);
    const f = kandidatfrist(state, t, start, slutt, today);
    if (!f) return null;
    if (svarmulighet(state, personId, f, { today }).rimelig) return t;
  }
  return null;
}

// ---------------------------------------------------------------------------
// Vaktene som kan inngå
// ---------------------------------------------------------------------------

/**
 * Kan registreringen inngå i en vaktforespørsel? En ordinær vakt (fordeles
 * som vakt, ikke Referent og andre lettere oppgaver, docs/personal.md §6.4),
 * publisert, og fra og med i dag. Om det er tid nok, avgjør fristene.
 */
export function kanForesporres(state: PlannerState, entry: CalendarEntry, today: IsoDate): string | null {
  const regler = rulesForDate(state, entry.date, today);
  if (!statusrolle(regler, entry.statusId).vakt) return 'Bare ordinære vakter kan gis bort eller byttes.';
  if (entry.date < today) return 'Vakten er passert.';
  if (!state.publishedThrough || entry.date > state.publishedThrough) return 'Vakten er ikke publisert ennå.';
  return null;
}

/**
 * Kan vakten legges ved siden av det medarbeideren har den dagen, uten at noe
 * forsvinner? En forespørsel legger alltid vakten til (registreringsformen,
 * #1028), så en status med vaktvalg som ikke kan stå sammen med vakten (et
 * møte der kombinasjonene ikke tillater det), gjør medarbeideren uaktuell i
 * stedet for å bli erstattet av en merknad som i fordelingen (#878).
 */
export function kanLeggesVed(state: PlannerState, personId: string, dato: IsoDate, statusId: string, today: IsoDate): boolean {
  const regler = rulesForDate(state, dato, today);
  return combinesWithAll(regler, entriesAt(state, personId, dato, today).map((e) => e.statusId), statusId);
}

/**
 * Kan medarbeideren ta over vakten etter fordelingens absolutte regler, uten
 * at noe hen har den dagen forsvinner? Vurderes med vakten fjernet fra den som
 * har den, så plassen den står på, ikke regnes som opptatt. Brukes både når
 * kandidatene velges, når en som er spurt vurderes på nytt, og når hen godtar.
 */
export function kanTaVakten(state: PlannerState, vakt: CalendarEntry, personId: string, today: IsoDate): boolean {
  const uten: PlannerState = {
    ...state,
    entries: state.entries.filter((e) => e.id !== vakt.id),
  };
  return !allocationBlockers(uten, { personId, date: vakt.date, statusId: vakt.statusId }, today).length && kanLeggesVed(uten, personId, vakt.date, vakt.statusId, today);
}

/** Beskjeden når det er for kort tid til vakten. */
export const FOR_SENT = 'Det er for kort tid til vakten til at Nanomol kan spørre noen. Kontakt vaktplanansvarlig.';

// ---------------------------------------------------------------------------
// Kandidatene til en overtakelse
// ---------------------------------------------------------------------------

export interface Kandidatgrunnlag {
  /** Kalenderen slik serveren ser den, med fritaket. */
  state: PlannerState;
  /** Vakten som gis bort. */
  vakt: CalendarEntry;
  naa: number;
  /** Forespørselens ID: skiller ellers like kandidater, så det ikke alltid blir den samme. */
  foresporsel: string;
  /** Medarbeiderne som alt har fått denne forespørselen. */
  spurt: ReadonlySet<string>;
  /**
   * Når hver medarbeider fikk forespørsler om overtakelse de siste
   * `NYLIG_DAGER` dagene (ms), også de som venter på svar nå.
   */
  mottatt: ReadonlyMap<string, readonly number[]>;
  /** Kan medarbeideren svare (en konto med aktivt medlemskap, eller syntetisk i et testmiljø)? */
  kanSvare: (personId: string) => boolean;
}

export interface Kandidat {
  personId: string;
  /** Endringen i fordelingens kostnad når vakten legges til medarbeideren (lavere er bedre). */
  kostnad: number;
  /** Vekten for nylig mottatte forespørsler. */
  nylig: number;
  poeng: number;
}

export interface Kandidatvalg {
  /** Fristen en ny kandidat får nå, eller null når det er for sent. */
  frist: Kandidatfrist | null;
  /** Kandidatene som oppfyller de harde kravene, best først. */
  aktuelle: Kandidat[];
  /** De av dem som er skjermet nå, og hoppes over uten å regnes som spurt. */
  skjermet: string[];
  /** Den som spørres nå, eller null. */
  valgt: Kandidat | null;
}

/** Vekten for nylig mottatte forespørsler: hver teller som en halv vakt i den historiske utjevningen, avtagende til null over 30 dager. */
export function nyligvekt(historyFairness: number, mottatt: readonly number[], naa: number): number {
  let n = 0;
  for (const t of mottatt) n += Math.max(0, 1 - (naa - t) / (NYLIG_DAGER * DOGN));
  return historyFairness * n;
}

/** Et tall fra 0 til 1 fra teksten, likt overalt, til å skille ellers like kandidater. */
function spredning(tekst: string): number {
  let h = 2166136261;
  for (let i = 0; i < tekst.length; i++) h = Math.imul(h ^ tekst.charCodeAt(i), 16777619);
  return (h >>> 0) / 4294967296;
}

/**
 * Hvem Nanomol spør om å overta vakten (docs/personal.md §6.7): de som
 * oppfyller de samme harde kravene som en ny vakt i den automatiske
 * fordelingen (`allocationBlockers`: ingen status den dagen som ikke godtar
 * vakten, kvalifisert, arbeidsdag, aktiv, vaktandel over 0 %), og som ikke
 * er spurt før. De rangeres etter hvor mye den samlede fordelingen endres når
 * vakten legges til dem og resten av den publiserte planen står (de samme
 * leddene og vektene som fordelingen, `personCost`), pluss vekten for nylig
 * mottatte forespørsler. Den beste som har en reell mulighet til å svare,
 * spørres.
 */
export function velgKandidat(g: Kandidatgrunnlag): Kandidatvalg {
  const { state, vakt, naa } = g;
  const tz = state.unit.timeZone;
  const today = lokalDato(tz, naa);
  const start = vaktstart(state, vakt.date);
  const frist = kandidatfrist(state, naa, start, sluttfrist(state, vakt.date, today), today);
  const uten: PlannerState = {
    ...state,
    entries: state.entries.filter((e) => e.id !== vakt.id),
  };
  const pr = buildProblem(uten, { from: vakt.date, to: vakt.date, mode: 'repair' }, today, 'duty');
  const type = pr.types.indexOf(vakt.statusId);
  const dag = dayNumber(vakt.date);
  const settings = allocationSettings(rulesForDate(state, vakt.date, today));
  const aktuelle: Kandidat[] = [];
  if (type >= 0) {
    const forDagen = dayCost(pr, dag, []);
    pr.people.forEach((p, i) => {
      if (p.id === vakt.personId || g.spurt.has(p.id) || !g.kanSvare(p.id)) return;
      if (!kanTaVakten(state, vakt, p.id, today)) return;
      const kostnad = sum(personCost(pr, i, [{ day: dag, type }])) - sum(personCost(pr, i, [])) + dayCost(pr, dag, [{ person: i, type }]) - forDagen;
      const nylig = nyligvekt(settings.historyFairness, g.mottatt.get(p.id) ?? [], naa);
      aktuelle.push({ personId: p.id, kostnad, nylig, poeng: kostnad + nylig });
    });
  }
  const orden = (a: Kandidat, b: Kandidat) =>
    a.poeng - b.poeng || a.nylig - b.nylig || spredning(g.foresporsel + a.personId) - spredning(g.foresporsel + b.personId) || a.personId.localeCompare(b.personId);
  aktuelle.sort(orden);
  const skjermetNaa: string[] = [];
  let valgt: Kandidat | null = null;
  if (frist) {
    for (const k of aktuelle) {
      if (svarmulighet(state, k.personId, frist, { today }).rimelig) {
        valgt = k;
        break;
      }
      skjermetNaa.push(k.personId);
    }
  }
  return { frist, aktuelle, skjermet: skjermetNaa, valgt };
}

/** Dagnummeret (fordelingens) for datoen; eksportert for testene. */
export const dagnummer = dayNumber;
export const datoForDag = dateOfDay;

// ---------------------------------------------------------------------------
// Bytte
// ---------------------------------------------------------------------------

export interface Byttevurdering {
  /** Hvorfor byttet ikke kan foreslås; tom når det kan. Sier aldri noe om den andres kvalifikasjoner eller fritak. */
  feil: string[];
  /** Myke virkninger som ikke hindrer byttet, fra initiativtakerens side (som vakter to arbeidsdager på rad). */
  advarsler: string[];
  /** De samme fra den andres side. */
  advarslerMotpart: string[];
}

/**
 * Vaktene medarbeideren får på arbeidsdagen før og etter `dato` (neste
 * arbeidsdag i arbeidskalenderen regnes som dagen etter, som i fordelingen,
 * #1200), når hen har vakten på `dato`.
 */
function vakterPaRad(state: PlannerState, personId: string, dato: IsoDate, unntatt: ReadonlySet<string>, today: IsoDate): IsoDate[] {
  const naboer: IsoDate[] = [];
  for (const retning of [-1, 1]) {
    let d = addDays(dato, retning);
    for (let i = 0; i < 14 && !isWorkday(d, rulesForDate(state, d, today)); i++) d = addDays(d, retning);
    const regler = rulesForDate(state, d, today);
    if (entriesAt(state, personId, d, today).some((e) => !unntatt.has(e.id) && statusrolle(regler, e.statusId).vakt)) naboer.push(d);
  }
  return naboer;
}

/**
 * Vurderer et bytte av `a` (initiativtakerens vakt) mot `b` (den andres): like
 * ordinære vakter, publiserte, fra i dag, hos to medarbeidere, og begge
 * oppfyller de harde kravene etter byttet (`freeForNew` med begge vaktene
 * tatt ut: kvalifisert, arbeidsdag, aktiv, ingen status samme dag som ikke
 * godtar vakten). Feil på den andres side sier bare at byttet ikke er mulig,
 * siden kollegaen ikke skal få vite kvalifikasjonene eller fritaket. Vakter
 * to arbeidsdager på rad som byttet gir, er advarsler.
 */
/** Beskjeden når kollegaen ikke kan ta den egne vakten, uten grunnen (kvalifikasjoner, fritak, forespørsler). */
export function motpartKanIkke(state: PlannerState, a: CalendarEntry, b: CalendarEntry, today: IsoDate): string {
  const navn = statusIndex(rulesForDate(state, a.date, today)).get(a.statusId)?.name ?? 'Vakten';
  return `${personById(state, b.personId)?.name ?? 'Kollegaen'} kan ikke ta ${navn.toLowerCase()} ${formatDateLong(a.date)} etter vaktplanens regler.`;
}

export function vurderBytte(state: PlannerState, a: CalendarEntry, b: CalendarEntry, today: IsoDate): Byttevurdering {
  const feil: string[] = [];
  const advarsler: string[] = [];
  const advarslerMotpart: string[] = [];
  const navn = statusIndex(rulesForDate(state, a.date, today)).get(a.statusId)?.name ?? 'Vakten';
  const egen = kanForesporres(state, a, today);
  if (egen) feil.push(egen);
  else if (a.personId === b.personId) feil.push('Velg en annens vakt.');
  else if (a.statusId !== b.statusId) feil.push(`Bare ${navn.toLowerCase()} kan byttes med ${navn.toLowerCase()}.`);
  else if (a.date === b.date) feil.push('Vaktene er samme dag.');
  else if (kanForesporres(state, b, today)) feil.push('Den andre vakten kan ikke byttes.');
  if (feil.length) return { feil, advarsler, advarslerMotpart };
  const begge = new Set([a.id, b.id]);
  const uten: PlannerState = {
    ...state,
    entries: state.entries.filter((e) => !begge.has(e.id)),
  };
  const egneBrudd: Violation[] = freeForNew(uten, { personId: a.personId, date: b.date, statusId: a.statusId }, today);
  if (egneBrudd.length) feil.push(`Du kan ikke ha ${navn.toLowerCase()} ${formatDateLong(b.date)}: ${egneBrudd[0]!.message.replace(/\.$/, '').toLowerCase()}.`);
  if (!egneBrudd.length && !kanLeggesVed(uten, a.personId, b.date, a.statusId, today)) feil.push(`Du kan ikke ha ${navn.toLowerCase()} ${formatDateLong(b.date)} ved siden av det du har den dagen.`);
  if (freeForNew(uten, { personId: b.personId, date: a.date, statusId: a.statusId }, today).length || !kanLeggesVed(uten, b.personId, a.date, a.statusId, today)) {
    feil.push(motpartKanIkke(state, a, b, today));
  }
  if (feil.length) return { feil, advarsler, advarslerMotpart };
  const etter: PlannerState = {
    ...uten,
    entries: [...uten.entries, { ...a, id: `${a.id}:bytte`, date: b.date }, { ...b, id: `${b.id}:bytte`, date: a.date }],
  };
  const nye = (personId: string, dato: IsoDate, gammel: IsoDate) => {
    const foer = new Set(vakterPaRad(state, personId, gammel, begge, today));
    return vakterPaRad(etter, personId, dato, new Set(), today).filter((d) => !foer.has(d) && d !== gammel);
  };
  const paRad = (d: IsoDate, ny: IsoDate) => {
    const [x, y] = d < ny ? [d, ny] : [ny, d];
    return `Du får vakt to arbeidsdager på rad: ${formatDateLong(x, false)} og ${formatDateLong(y, false)}.`;
  };
  for (const d of nye(a.personId, b.date, a.date)) advarsler.push(paRad(d, b.date));
  for (const d of nye(b.personId, a.date, b.date)) advarslerMotpart.push(paRad(d, a.date));
  return { feil, advarsler, advarslerMotpart };
}
