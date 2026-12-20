import { addDays, daysInMonth, diffDays, formatDateNo, isIsoDate, startOfWeek, weekdayIndex } from './dates.ts';
import type { DayKind } from './people.ts';
import type { IsoDate } from './types.ts';

/**
 * Gjentakelser for medarbeiderstatuser og felles aktiviteter
 * (docs/personal-aktiviteter.md §2 og §9.2).
 *
 * Én regel og én beregning for begge. Serveren har den samme beregningen i
 * SQL (`personal.gjentakelse_datoer`, `personal.gjentakelsesfeil`), og den
 * felles fasiten (`src/__tests__/personal/gjentakelsesfasit.ts`) kjøres mot
 * begge. Startdatoen lagres ved siden av regelen og er bare en forekomst når
 * den følger regelen. Datoene er rene kalenderdatoer, så sommertid flytter
 * aldri en forekomst.
 *
 * Regelen gir datoene. Hvilke av dem som hoppes over fordi de er fridager i
 * fagmiljøet (`hopperOver`, `personal.hoppes_over`), avgjøres der forekomstene
 * skrives eller vises, med arbeidskalenderen som gjelder datoen. En dato som
 * hoppes over, teller derfor med i «N ganger».
 */

export type Gjentakelsesfrekvens = 'dag' | 'uke' | 'maned' | 'ar';

export type Gjentakelsesslutt =
  | { type: 'aldri' }
  | { type: 'dato'; dato: IsoDate }
  | { type: 'antall'; antall: number };

export interface Gjentakelse {
  frekvens: Gjentakelsesfrekvens;
  /** Hver N. dag, uke, måned eller år (1–99). */
  intervall: number;
  /** Bare `uke`: 1 = mandag … 7 = søndag, minst én, stigende uten dubletter. */
  ukedager?: number[];
  /** Bare `maned`: samme dato som starten, eller samme ukedag i måneden. */
  manedsvalg?: 'dato' | 'ukedag';
  /** Bare `maned` med `ukedag`: den siste slike ukedagen i måneden. */
  siste?: boolean;
  /** «Også på fridager»: forekomstene står også på fagmiljøets fridager (`hopperOver`). */
  fridager?: true;
  slutt: Gjentakelsesslutt;
}

export const GJENTAKELSE = {
  /** Største intervall. */
  intervall: 99,
  /** Største antall forekomster i en regel som slutter etter et antall. */
  antall: 730,
  /** Største tidsrom (dager, inklusivt) én beregning kan gjelde. */
  vindu: 400,
  forste: '2000-01-01' as IsoDate,
  siste: '2099-12-31' as IsoDate,
} as const;

export const UKEDAGER = ['mandag', 'tirsdag', 'onsdag', 'torsdag', 'fredag', 'lørdag', 'søndag'] as const;
const MANEDER = ['januar', 'februar', 'mars', 'april', 'mai', 'juni', 'juli', 'august', 'september', 'oktober', 'november', 'desember'] as const;
const ORDENSTALL = ['første', 'andre', 'tredje', 'fjerde'] as const;

const NOKLER: Record<Gjentakelsesfrekvens, readonly string[]> = {
  dag: ['frekvens', 'intervall', 'fridager', 'slutt'],
  uke: ['frekvens', 'intervall', 'ukedager', 'fridager', 'slutt'],
  maned: ['frekvens', 'intervall', 'manedsvalg', 'siste', 'fridager', 'slutt'],
  ar: ['frekvens', 'intervall', 'fridager', 'slutt'],
};

const UGYLDIG = 'Gjentakelsen er ugyldig.';

function erObjekt(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function heltall(v: unknown, min: number, maks: number): v is number {
  return typeof v === 'number' && Number.isInteger(v) && v >= min && v <= maks;
}

/** Ukedagens nummer i måneden (1–5), med mandag = 0 … søndag = 6 som i dates.ts. */
function nummerIManeden(dato: IsoDate): number {
  return Math.floor((Number(dato.slice(8, 10)) - 1) / 7) + 1;
}

function erSisteIManeden(dato: IsoDate): boolean {
  const y = Number(dato.slice(0, 4));
  const m = Number(dato.slice(5, 7));
  return Number(dato.slice(8, 10)) + 7 > daysInMonth(y, m);
}

function iso(y: number, m: number, d: number): IsoDate {
  return `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

/** Den n. (1–4) eller siste ukedagen `ukedag` (0–6) i måneden. */
function ukedagIManeden(y: number, m: number, ukedag: number, nummer: number | 'siste'): IsoDate {
  if (nummer === 'siste') {
    const sisteDag = iso(y, m, daysInMonth(y, m));
    return addDays(sisteDag, -((weekdayIndex(sisteDag) - ukedag + 7) % 7));
  }
  const forsteDag = iso(y, m, 1);
  return addDays(forsteDag, ((ukedag - weekdayIndex(forsteDag) + 7) % 7) + (nummer - 1) * 7);
}

/** Siste mulige dato for regelen: sluttdatoen eller kalenderens grense. */
function sisteMulige(regel: Gjentakelse): IsoDate {
  return regel.slutt.type === 'dato' && regel.slutt.dato < GJENTAKELSE.siste ? regel.slutt.dato : GJENTAKELSE.siste;
}

/**
 * Kandidatene i stigende rekkefølge fra starten, før sluttvilkåret. Stopper
 * etter `til`. Hver periode (dag, uke, måned, år) gir sine datoer på en gang.
 */
function* kandidater(start: IsoDate, regel: Gjentakelse, til: IsoDate): Generator<IsoDate> {
  const n = regel.intervall;
  switch (regel.frekvens) {
    case 'dag':
      for (let d = start; d <= til; d = addDays(d, n)) yield d;
      return;
    case 'uke': {
      const dager = (regel.ukedager ?? []).map((u) => u - 1);
      for (let uke = startOfWeek(start); uke <= til; uke = addDays(uke, 7 * n)) {
        for (const u of dager) {
          const d = addDays(uke, u);
          if (d > til) return;
          if (d >= start) yield d;
        }
      }
      return;
    }
    case 'maned': {
      const y0 = Number(start.slice(0, 4));
      const m0 = Number(start.slice(5, 7)) - 1;
      const dag = Number(start.slice(8, 10));
      const ukedag = weekdayIndex(start);
      const nummer = regel.siste ? 'siste' : nummerIManeden(start);
      for (let i = 0; ; i += n) {
        const y = y0 + Math.floor((m0 + i) / 12);
        const m = ((m0 + i) % 12) + 1;
        if (iso(y, m, 1) > til) return;
        let d: IsoDate | null;
        if (regel.manedsvalg === 'ukedag') d = ukedagIManeden(y, m, ukedag, nummer);
        else d = dag <= daysInMonth(y, m) ? iso(y, m, dag) : null;
        if (d !== null && d >= start) {
          if (d > til) return;
          yield d;
        }
      }
    }
    case 'ar': {
      const y0 = Number(start.slice(0, 4));
      const md = start.slice(5);
      for (let y = y0; iso(y, 1, 1) <= til; y += n) {
        const d = `${String(y).padStart(4, '0')}-${md}`;
        if (!isIsoDate(d)) continue;
        if (d > til) return;
        yield d;
      }
    }
  }
}

/**
 * Forekomstene fra starten, med sluttvilkåret, til og med `til`. Antallet
 * teller genererte forekomster, så det må regnes fra starten.
 */
function* alle(start: IsoDate, regel: Gjentakelse, til: IsoDate): Generator<IsoDate> {
  const grense = sisteMulige(regel) < til ? sisteMulige(regel) : til;
  let telt = 0;
  for (const d of kandidater(start, regel, grense)) {
    if (regel.slutt.type === 'antall' && telt >= regel.slutt.antall) return;
    telt++;
    yield d;
  }
}

/**
 * Hvorfor regelen ikke kan brukes med denne startdatoen, som en kort norsk
 * melding, eller `null` når den er gyldig. Samme meldinger som
 * `personal.gjentakelsesfeil` på serveren.
 */
export function gjentakelsesfeil(start: unknown, regel: unknown): string | null {
  if (!isIsoDate(start) || start < GJENTAKELSE.forste || start > GJENTAKELSE.siste) return 'Startdatoen er ugyldig.';
  if (!erObjekt(regel)) return UGYLDIG;
  const frekvens = regel.frekvens;
  if (frekvens !== 'dag' && frekvens !== 'uke' && frekvens !== 'maned' && frekvens !== 'ar') return 'Velg hvor ofte det skal gjentas.';
  if (Object.keys(regel).some((k) => !NOKLER[frekvens].includes(k))) return UGYLDIG;
  if (!heltall(regel.intervall, 1, GJENTAKELSE.intervall)) return `Intervallet må være et helt tall fra 1 til ${GJENTAKELSE.intervall}.`;
  if (regel.fridager !== undefined && regel.fridager !== true) return UGYLDIG;
  if (frekvens === 'uke') {
    const u = regel.ukedager;
    if (!Array.isArray(u) || u.length === 0) return 'Velg minst én ukedag.';
    if (!u.every((x, i) => heltall(x, 1, 7) && (i === 0 || x > (u[i - 1] as number)))) return UGYLDIG;
  }
  if (frekvens === 'maned') {
    if (regel.manedsvalg !== 'dato' && regel.manedsvalg !== 'ukedag') return 'Velg samme dato eller samme ukedag i måneden.';
    if (regel.siste !== undefined && typeof regel.siste !== 'boolean') return UGYLDIG;
    if (regel.siste === true && regel.manedsvalg !== 'ukedag') return UGYLDIG;
    const navn = UKEDAGER[weekdayIndex(start)];
    if (regel.siste === true && !erSisteIManeden(start)) return `Startdatoen er ikke den siste ${navn}en i måneden.`;
    if (regel.manedsvalg === 'ukedag' && regel.siste !== true && nummerIManeden(start) > 4)
      return `Startdatoen er den femte ${navn}en i måneden. Velg den siste.`;
  }
  const slutt = regel.slutt;
  if (!erObjekt(slutt)) return 'Velg når gjentakelsen slutter.';
  if (slutt.type === 'aldri') {
    if (Object.keys(slutt).length !== 1) return UGYLDIG;
  } else if (slutt.type === 'dato') {
    if (Object.keys(slutt).length !== 2) return UGYLDIG;
    if (!isIsoDate(slutt.dato) || slutt.dato > GJENTAKELSE.siste) return 'Sluttdatoen er ugyldig.';
    if (slutt.dato < start) return 'Sluttdatoen kan ikke være før startdatoen.';
  } else if (slutt.type === 'antall') {
    if (Object.keys(slutt).length !== 2) return UGYLDIG;
    if (!heltall(slutt.antall, 1, GJENTAKELSE.antall)) return `Antallet må være et helt tall fra 1 til ${GJENTAKELSE.antall}.`;
  } else return 'Velg når gjentakelsen slutter.';
  if (alle(start, regel as unknown as Gjentakelse, GJENTAKELSE.siste).next().done) return 'Regelen gir ingen datoer.';
  return null;
}

function krevGyldig(start: IsoDate, regel: Gjentakelse): void {
  const feil = gjentakelsesfeil(start, regel);
  if (feil) throw new RangeError(feil);
}

/**
 * Forekomstene i tidsrommet `fra`–`til` (inklusivt, høyst 400 dager), i
 * stigende rekkefølge. Kaster `RangeError` for en ugyldig regel eller et for
 * langt tidsrom, som serveren.
 */
export function forekomster(start: IsoDate, regel: Gjentakelse, fra: IsoDate, til: IsoDate): IsoDate[] {
  krevGyldig(start, regel);
  if (!isIsoDate(fra) || !isIsoDate(til) || fra > til || diffDays(fra, til) + 1 > GJENTAKELSE.vindu)
    throw new RangeError(`Tidsrommet må være fra 1 til ${GJENTAKELSE.vindu} dager.`);
  const ut: IsoDate[] = [];
  for (const d of alle(start, regel, til)) if (d >= fra) ut.push(d);
  return ut;
}

/**
 * De første `n` forekomstene, til forhåndsvisningen i dialogen. `utelat` tar
 * ut datoene som hoppes over (fridagene); de teller likevel med i «N ganger».
 */
export function forsteForekomster(start: IsoDate, regel: Gjentakelse, n: number, utelat?: (dato: IsoDate) => boolean): IsoDate[] {
  krevGyldig(start, regel);
  const ut: IsoDate[] = [];
  for (const d of alle(start, regel, GJENTAKELSE.siste)) {
    if (ut.length >= n) break;
    if (!utelat?.(d)) ut.push(d);
  }
  return ut;
}

/** Dagens slag i fagmiljøets arbeidskalender (`calendarDayKind`). */
export type Kalenderdag = Exclude<DayKind, 'inactive' | 'unregistered'>;

/** «Hver dag»: regelen gjelder alle dager, som en periode. */
export const erHverDag = (regel: Pick<Gjentakelse, 'frekvens' | 'intervall'>): boolean => regel.frekvens === 'dag' && regel.intervall === 1;

/**
 * Om en forekomst på en dag av dette slaget hoppes over (#1159), som
 * `personal.hoppes_over`: en gjentakelse går bare på arbeidsdager, til
 * «Også på fridager» er valgt. En helligdag hoppes over. En helgedag eller en
 * annen fast fridag står når regelen selv peker på ukedagen (hver uke på
 * lørdag, den første søndagen i måneden): da har brukeren valgt den. «Hver
 * dag» gjelder alle dager, også fridagene (`erHverDag`).
 */
export function hopperOver(regel: Gjentakelse, dag: Kalenderdag): boolean {
  if (regel.fridager || dag === 'work' || erHverDag(regel)) return false;
  if (dag === 'holiday') return true;
  return !(regel.frekvens === 'uke' || (regel.frekvens === 'maned' && regel.manedsvalg === 'ukedag'));
}

/**
 * Den første forekomsten fra og med `fra`, eller `null` når regelen ikke har
 * flere. Avgrenset av regelens egen slutt og den siste datoen
 * (`GJENTAKELSE.siste`), så den er riktig for alle lovlige intervaller, også
 * hvert 99. år.
 */
export function nesteForekomst(start: IsoDate, regel: Gjentakelse, fra: IsoDate, til: IsoDate = GJENTAKELSE.siste): IsoDate | null {
  krevGyldig(start, regel);
  for (const d of alle(start, regel, til)) if (d >= fra) return d;
  return null;
}

/**
 * Den siste forekomsten, eller `null` når regelen aldri slutter. Med `til`: den siste til og med den datoen, eller
 * `null` når regelen ikke har noen så tidlig.
 */
export function sisteForekomst(start: IsoDate, regel: Gjentakelse, til?: IsoDate): IsoDate | null {
  krevGyldig(start, regel);
  if (!til && regel.slutt.type === 'aldri') return null;
  let siste: IsoDate | null = null;
  for (const d of alle(start, regel, til ?? GJENTAKELSE.siste)) siste = d;
  return siste;
}

/** Om datoen er en forekomst av regelen. */
export function erForekomst(start: IsoDate, regel: Gjentakelse, dato: IsoDate): boolean {
  if (!isIsoDate(dato) || dato < start) return false;
  return forekomster(start, regel, dato, dato).length === 1;
}

// ---------------------------------------------------------------------------
// Oppsummeringen på norsk
// ---------------------------------------------------------------------------

function hver(n: number, enhet: 'dag' | 'uke' | 'maned' | 'ar'): string {
  const navn = { dag: 'dag', uke: 'uke', maned: 'måned', ar: 'år' }[enhet];
  if (n === 1) return enhet === 'ar' ? 'Hvert år' : `Hver ${navn}`;
  if (n === 2) return enhet === 'ar' ? 'Annethvert år' : `Annenhver ${navn}`;
  return enhet === 'ar' ? `Hvert ${n}. år` : `Hver ${n}. ${navn}`;
}

function liste(ord: readonly string[]): string {
  return ord.length <= 1 ? (ord[0] ?? '') : `${ord.slice(0, -1).join(', ')} og ${ord[ord.length - 1]}`;
}

/**
 * Kort, dynamisk oppsummering av regelen med denne startdatoen, som
 * «Hver uke på onsdag og fredag, til og med 31.12.2027». Forutsetter en
 * gyldig regel.
 */
export function beskrivGjentakelse(start: IsoDate, regel: Gjentakelse): string {
  let tekst: string;
  const dag = Number(start.slice(8, 10));
  const maned = MANEDER[Number(start.slice(5, 7)) - 1];
  switch (regel.frekvens) {
    case 'dag':
      tekst = hver(regel.intervall, 'dag');
      break;
    case 'uke': {
      const u = regel.ukedager ?? [];
      const dager = u.length === 5 && u.join() === '1,2,3,4,5' ? 'mandag–fredag' : liste(u.map((x) => UKEDAGER[x - 1] as string));
      tekst = `${hver(regel.intervall, 'uke')} på ${dager}`;
      break;
    }
    case 'maned':
      if (regel.manedsvalg === 'ukedag') {
        const nr = regel.siste ? 'siste' : ORDENSTALL[nummerIManeden(start) - 1];
        tekst = `${hver(regel.intervall, 'maned')} den ${nr} ${UKEDAGER[weekdayIndex(start)]}en`;
      } else {
        tekst = `${hver(regel.intervall, 'maned')} den ${dag}.`;
        if (dag > 28) tekst += ` (måneder uten den ${dag}. hoppes over)`;
      }
      break;
    case 'ar':
      tekst = `${hver(regel.intervall, 'ar')} ${dag}. ${maned}`;
      if (start.slice(5) === '02-29') tekst += ' (bare i skuddår)';
      break;
  }
  if (regel.fridager) tekst += ', også på fridager';
  if (regel.slutt.type === 'dato') tekst += `, til og med ${formatDateNo(regel.slutt.dato)}`;
  if (regel.slutt.type === 'antall') tekst += regel.slutt.antall === 1 ? ', én gang' : `, ${regel.slutt.antall} ganger`;
  return tekst;
}

/** Standardregelen dialogen foreslår for en startdato: hver uke på startens ukedag, uten slutt. */
export function standardGjentakelse(start: IsoDate): Gjentakelse {
  return { frekvens: 'uke', intervall: 1, ukedager: [weekdayIndex(start) + 1], slutt: { type: 'aldri' } };
}

/**
 * Regelen tilpasset en ny startdato når brukeren flytter starten i dialogen:
 * «siste» faller bort når den nye starten ikke er den siste, og omvendt
 * velges «siste» når den nye starten er den femte ukedagen i måneden.
 */
export function tilpassStart(start: IsoDate, regel: Gjentakelse): Gjentakelse {
  if (regel.frekvens !== 'maned' || regel.manedsvalg !== 'ukedag') return regel;
  const siste = regel.siste === true ? erSisteIManeden(start) : nummerIManeden(start) > 4;
  const { siste: _bort, ...uten } = regel;
  return siste ? { ...uten, siste: true } : uten;
}

/** Om starten kan få valget «siste» i måneden. */
export function kanVelgeSiste(start: IsoDate): boolean {
  return erSisteIManeden(start);
}

/** Om starten bare kan få valget «siste» (den femte ukedagen i måneden). */
export function bareSiste(start: IsoDate): boolean {
  return nummerIManeden(start) > 4;
}

/** «den andre tirsdagen» eller «den siste fredagen», til valgene i dialogen. */
export function ukedagsnavnIManeden(start: IsoDate, siste: boolean): string {
  const nr = siste ? 'siste' : ORDENSTALL[nummerIManeden(start) - 1];
  return `den ${nr} ${UKEDAGER[weekdayIndex(start)]}en`;
}
