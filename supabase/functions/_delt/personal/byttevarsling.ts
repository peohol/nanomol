import { addDays } from './dates.ts';
import { klokkeintervaller, klokkestart, leggTil, lokalDato, skjermet, svartid, tell, uten, type Intervall, type Klokke } from './vaktforesporsler.ts';
import type { IsoDate, PlannerState } from './types.ts';

/**
 * Når kollegaen varsles om et foreslått vaktbytte, og hvor lenge hen har på
 * seg (Peder 22.12.2026, #1258, docs/personal.md §6.7 «Bytte med en som har
 * fri»). Bare direkte bytter: «Gi bort vakten» har sine egne regler i
 * `vaktforesporsler.ts` (`kandidatfrist`, `svarmulighet`), som ikke endres av
 * dette. Tre størrelser holdes fra hverandre:
 *
 * - den **ordinære svartiden** (`svartid`: 72, 48, 24 timer eller 6
 *   arbeidstimer, på sin egen klokke),
 * - den **tilgjengelige arbeidstiden**: arbeidstiden på arbeidsdager der
 *   kollegaen ikke er skjermet, gjerne delt på flere dager, og
 * - den **absolutte sluttfristen** (`sluttfrist`), som ingen frist går forbi.
 */

const TIME = 3_600_000;

/** Så mye tilgjengelig arbeidstid må kollegaen minst ha til å svare, fra varselet til fristen. */
export const MINSTE_SVARTID = 4 * TIME;

/**
 * Så lenge etter det planlagte tidspunktet kan varselet komme uten at
 * forespørselen vurderes som for sen: klokken på serveren går hvert femte
 * minutt, og en kollega med nøyaktig fire timer skal ikke miste muligheten
 * fordi varselet kom noen minutter etter kl. 08.
 */
export const VARSELSLAKK = TIME / 4;

/**
 * Kalenderen reglene regner i, fra og med `fra` til og med `til`: klokkene og
 * den tilgjengelige arbeidstiden per medarbeider. Bygges én gang for et
 * grunnlag, så mange byttealternativer over en lang periode vurderes raskt.
 */
export interface Byttekalender {
  naa: number;
  klokker: Record<Klokke, Intervall[]>;
  /** Når klokken begynner å gå for noe som sendes `t`. */
  start: (klokke: Klokke, t: number) => number | null;
  /** Arbeidstiden der medarbeideren ikke er skjermet. */
  ledig: (personId: string) => Intervall[];
  /** Er medarbeideren skjermet i øyeblikket? */
  skjermetNaa: (personId: string, t: number) => boolean;
}

export function byttekalender(
  state: PlannerState,
  naa: number,
  tilDato: IsoDate,
  today: IsoDate,
  { fra = naa, utenSkjerming = false }: { fra?: number; utenSkjerming?: boolean } = {},
): Byttekalender {
  const fraDato = lokalDato(state.unit.timeZone, Math.min(fra, naa));
  const klokker: Byttekalender['klokker'] = {
    dogn: klokkeintervaller(state, 'dogn', fraDato, tilDato, today),
    arbeidstid: klokkeintervaller(state, 'arbeidstid', fraDato, tilDato, today),
  };
  const personer = new Map<string, { skjerm: Intervall[]; ledig: Intervall[] }>();
  const person = (id: string) => {
    let p = personer.get(id);
    if (!p) {
      const skjerm = utenSkjerming ? [] : skjermet(state, id, addDays(fraDato, -1), tilDato, today);
      p = { skjerm, ledig: uten(klokker.arbeidstid, skjerm) };
      personer.set(id, p);
    }
    return p;
  };
  return {
    naa,
    klokker,
    start: (klokke, t) => klokkestart(state, klokker[klokke], t),
    ledig: (id) => person(id).ledig,
    skjermetNaa: (id, t) => person(id).skjerm.some((x) => x.fra <= t && t < x.til),
  };
}

export interface Byttevarsling {
  /** Når kollegaen varsles, og fristen begynner å løpe. */
  kl: number;
  /** Varsles med en gang. */
  straks: boolean;
  /** Svarfristen, regnet fra `kl`. */
  frist: number;
  /** Den tilgjengelige arbeidstiden fra varselet til fristen. */
  tilgjengelig: number;
  /** Mindre tid enn normalt: initiativtakeren opplyses om det. */
  begrenset: boolean;
}

/**
 * Når kollegaen varsles om et bytte der den tidligste av vaktene starter
 * `start` og sluttfristen er `slutt`, eller null når hen ikke får nok tid:
 *
 * 1. Med en gang når kollegaen er tilgjengelig nå. Ellers ved den første
 *    tilgjengelige arbeidstiden (fra kl. 08 en arbeidsdag, eller når fraværet
 *    slutter i løpet av dagen).
 * 2. Fristen er den ordinære fra da, men aldri etter sluttfristen.
 * 3. Gir det under fire tilgjengelige arbeidstimer (en ferie som begynner
 *    rett etterpå), varsles kollegaen i stedet ved neste tilgjengelige
 *    arbeidstid der det holder.
 * 4. Finnes det ingen slik, varsles kollegaen ved det første tidspunktet, og
 *    fristen settes til hen har hatt fire tilgjengelige arbeidstimer, senest
 *    ved sluttfristen. Rekker det ikke, kan byttet ikke foreslås.
 *
 * Med `planlagt` vurderes en forespørsel som venter: kollegaen varsles da
 * bare i arbeidstiden, og en kjøring som kommer litt etter det planlagte
 * tidspunktet (`VARSELSLAKK`) regner minstetiden fra det planlagte.
 */
export function byttevarsling(k: Byttekalender, personId: string, start: number, slutt: number, planlagt?: number | null): Byttevarsling | null {
  const venter = planlagt !== undefined;
  const ledig = k.ledig(personId);
  const forsinket = typeof planlagt === 'number' && planlagt <= k.naa && k.naa - planlagt <= VARSELSLAKK;
  /** Minstetiden regnes fra det planlagte tidspunktet når varselet bare er litt forsinket. */
  const regnetFra = (t: number) => (t === k.naa && forsinket ? planlagt : t);

  const tider: number[] = [];
  if (!venter && tilgjengeligStraks(k, personId, start)) tider.push(k.naa);
  for (const x of ledig) {
    if (x.til <= k.naa) continue;
    const t = Math.max(x.fra, k.naa);
    if (t >= slutt) break;
    if (tider[0] !== t) tider.push(t);
  }

  for (const kl of tider) {
    const o = ordinaer(k, kl, start, slutt);
    if (!o) continue;
    const tilgjengelig = tell(ledig, regnetFra(kl), o.frist);
    if (tilgjengelig < MINSTE_SVARTID) continue;
    return { kl, straks: kl === k.naa, frist: o.frist, tilgjengelig, begrenset: o.kortet || tilgjengelig * 2 < o.arbeidstid };
  }
  for (const kl of tider) {
    if (kl >= slutt || !svartid(start - kl)) continue;
    const frist = leggTil(ledig, regnetFra(kl), MINSTE_SVARTID);
    return frist !== null && frist <= slutt ? { kl, straks: kl === k.naa, frist, tilgjengelig: MINSTE_SVARTID, begrenset: true } : null;
  }
  return null;
}

/** Kan kollegaen varsles nå, som ved enhver forespørsel: ikke skjermet nå, og heller ikke når klokken begynner å gå? */
function tilgjengeligStraks(k: Byttekalender, personId: string, start: number): boolean {
  const st = svartid(start - k.naa);
  if (!st || k.skjermetNaa(personId, k.naa)) return false;
  const s = k.start(st.klokke, k.naa);
  return s !== null && !k.skjermetNaa(personId, s);
}

/** Den ordinære fristen fra `kl`, høyst til sluttfristen, og arbeidstiden den vanligvis gir. */
function ordinaer(k: Byttekalender, kl: number, start: number, slutt: number): { frist: number; kortet: boolean; arbeidstid: number } | null {
  const st = svartid(start - kl);
  const s = st && kl < slutt ? k.start(st.klokke, kl) : null;
  if (!st || s === null || s >= slutt) return null;
  const f = leggTil(k.klokker[st.klokke], s, st.timer * TIME);
  const kortet = f === null || f > slutt;
  const frist = kortet ? slutt : f;
  return { frist, kortet, arbeidstid: tell(k.klokker.arbeidstid, s, frist) };
}

/**
 * Fristen til en kollega som alt er varslet, når kalenderen er endret
 * underveis: uendret så lenge hen har hatt eller har fire tilgjengelige
 * arbeidstimer fra varselet til fristen (eller hele arbeidstiden når fristen
 * fra starten ga litt mindre). Ellers forlenges den til hen har hatt det,
 * senest til sluttfristen, og null når det ikke går. Aldri kortere enn den
 * som er gitt.
 */
export function fristUnderveis(k: Byttekalender, personId: string, varslet: number, frist: number, slutt: number): number | null {
  const ledig = k.ledig(personId);
  const krav = Math.min(MINSTE_SVARTID, tell(k.klokker.arbeidstid, varslet, frist));
  if (tell(ledig, varslet, frist) >= krav) return frist;
  const ny = leggTil(ledig, varslet, krav);
  return ny !== null && ny <= slutt ? Math.max(ny, frist) : null;
}
