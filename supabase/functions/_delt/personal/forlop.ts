import { workCalendarOf } from './catalog.ts';
import { addDays, holidayName, startOfWeek, weekdayIndex } from './dates.ts';
import type { IsoDate, RuleSet } from './types.ts';

/**
 * Sammenhengende statuser (#843, docs/personal-design.md §2 «Sammenhengende
 * statuser»): én felles beregning for dagsvisningen, uka, året og forsiden.
 *
 * - Et **forløp** er påfølgende kalenderdager der medarbeideren har den samme
 *   statusen, uansett om dagene kommer fra en fraværsperiode, en gjentakelse
 *   eller enkeltregistreringer. Slutten på forløpet er det statuskortene og
 *   pillene sier («t.o.m. 14. des.», «inntil videre»). Et unntak med en annen
 *   status (eller ingen) avslutter det.
 * - En **pille** er tilstøtende dager i en visning som hører til den samme
 *   serien (fraværsperiode eller gjentakelse) med den samme statusen; et
 *   unntak bryter den.
 *
 * Det appen har hentet, er bare et utsnitt. Slutten utenfor det, og om en
 * periode fortsetter på ubestemt tid, gir databasen (`personal_forlop`,
 * docs/personal-database.md), som `Forlop` med de samme feltene.
 */

/** Et forløp: medarbeideren har statusen hver dag fra og med `fra` til og med `til`. */
export interface Forlop {
  medarbeider: string;
  status: string;
  fra: IsoDate;
  til: IsoDate;
  /** Fortsetter uten slutt: den siste dagen er en del av en periode eller gjentakelse på ubestemt tid. */
  apen?: boolean;
}

/** Utsnittet av kalenderen appen kjenner: statusen en dag (eller ingen), og tidsrommet det er hentet for. */
export interface Kjent {
  status: (dato: IsoDate) => string | undefined;
  fra: IsoDate;
  til: IsoDate;
  /** En dag uten arbeid som forløpene går over når den er tom (`broDag`, #849). */
  bro?: (dato: IsoDate) => boolean;
}

/**
 * En dag uten arbeid (helg, helligdag) som forløpene og pillene går over når
 * medarbeideren ikke har noe registrert den dagen, der periodene går over
 * fridagene (`periodsBridgeDaysOff`, #849): to uker med Opplæring, som bare
 * gjelder arbeidsdager, er ett forløp også over helgen imellom. Som
 * `personal.dagtype` og omgjøringen i databasen.
 */
export function broDag(rules: RuleSet, dato: IsoDate): boolean {
  if (!rules.periodsBridgeDaysOff) return false;
  const k = workCalendarOf(rules);
  return !k.weekdays[weekdayIndex(dato)] || (!k.holidays && !!holidayName(dato, k.holidayCalendar ?? 'no'));
}

/**
 * Forløpet dagen `dato` er en del av, for én medarbeider: innenfor det kjente
 * utsnittet regnet ut her, og ved kantene videre med databasens forløp for
 * den samme statusen (`kjente`, den samme medarbeideren). `undefined` uten
 * status.
 */
export function forlopRundt(k: Kjent, dato: IsoDate, kjente: readonly Omit<Forlop, 'medarbeider'>[] = []): Omit<Forlop, 'medarbeider'> | undefined {
  const status = k.status(dato);
  if (!status) return undefined;
  // Neste dag med statusen i retningen, over tomme brodager; `undefined` ved kanten eller et brudd.
  const tom = (d: IsoDate) => !k.status(d) && !!k.bro?.(d);
  const neste = (d: IsoDate, steg: 1 | -1): IsoDate | undefined => {
    let x = addDays(d, steg);
    while ((steg > 0 ? x <= k.til : x >= k.fra) && tom(x)) x = addDays(x, steg);
    return (steg > 0 ? x <= k.til : x >= k.fra) && k.status(x) === status ? x : undefined;
  };
  // Bare tomme brodager mellom dagen og kanten: forløpet kan fortsette utenfor.
  const tilKanten = (d: IsoDate, steg: 1 | -1): boolean => {
    for (let x = addDays(d, steg); steg > 0 ? x <= k.til : x >= k.fra; x = addDays(x, steg)) if (!tom(x)) return false;
    return true;
  };
  let fra = dato;
  let til = dato;
  for (let x = neste(til, 1); x; x = neste(til, 1)) til = x;
  for (let x = neste(fra, -1); x; x = neste(fra, -1)) fra = x;
  let apen = false;
  if (tilKanten(til, 1)) {
    const videre = kjente.find((f) => f.status === status && f.fra <= til && f.til >= til);
    if (videre) {
      til = videre.til;
      apen = !!videre.apen;
    }
  }
  if (tilKanten(fra, -1)) {
    const for_ = kjente.find((f) => f.status === status && f.fra <= fra && f.til >= fra);
    if (for_ && for_.fra < fra) fra = for_.fra;
  }
  return { status, fra, til, ...(apen ? { apen } : {}) };
}

/** Gjelder forløpet flere dager (så slutten er verdt å si)? */
export const flereDager = (f: Pick<Forlop, 'fra' | 'til' | 'apen'> | undefined): boolean => !!f && (f.apen || f.fra < f.til);

// --- Pillene ------------------------------------------------------------------------------------

/** En pille i en rad av celler: den første cellen og antallet. */
export interface Pillespenn {
  start: number;
  lengde: number;
}

/**
 * Pillene i en rad (uka eller året): tilstøtende celler der `nokkel` gir den
 * samme verdien (serien og statusen), minst to. En celle uten nøkkel (ingen
 * serie, et unntak, kladd) bryter, unntatt en tom brodag (`bro`, #849) mellom
 * to celler med den samme nøkkelen. Cellene er de som vises, så en skjult helg
 * mellom to dager i den samme serien bryter ikke.
 */
export function piller<T>(celler: readonly T[], nokkel: (x: T) => string | undefined, bro?: (x: T) => boolean): Pillespenn[] {
  const ut: Pillespenn[] = [];
  for (let i = 0; i < celler.length; ) {
    const n = nokkel(celler[i]!);
    if (n === undefined) {
      i++;
      continue;
    }
    let slutt = i;
    for (let j = i + 1; j < celler.length; j++) {
      if (nokkel(celler[j]!) === n) slutt = j;
      else if (!bro?.(celler[j]!)) break;
    }
    if (slutt > i) ut.push({ start: i, lengde: slutt - i + 1 });
    i = slutt + 1;
  }
  return ut;
}

// --- Tekstene --------------------------------------------------------------------------------------

const MANEDER = ['jan.', 'feb.', 'mars', 'apr.', 'mai', 'juni', 'juli', 'aug.', 'sep.', 'okt.', 'nov.', 'des.'] as const;
const UKEDAGER = ['mandag', 'tirsdag', 'onsdag', 'torsdag', 'fredag', 'lørdag', 'søndag'] as const;

/** «14. des.», med året når det ikke er det samme som i dag: «5. jan. 2027». */
export function kortDato(dato: IsoDate, iDag: IsoDate): string {
  const dag = `${Number(dato.slice(8, 10))}. ${MANEDER[Number(dato.slice(5, 7)) - 1]}`;
  return dato.slice(0, 4) === iDag.slice(0, 4) ? dag : `${dag} ${dato.slice(0, 4)}`;
}

/** «10.–20. des.», «28. nov.–3. des.», «20. des.–5. jan. 2027». */
export function datospenn(fra: IsoDate, til: IsoDate, iDag: IsoDate): string {
  if (fra === til) return kortDato(fra, iDag);
  if (fra.slice(0, 7) === til.slice(0, 7)) return `${Number(fra.slice(8, 10))}.–${kortDato(til, iDag)}`;
  const forste = fra.slice(0, 4) === til.slice(0, 4) ? kortDato(fra, til) : kortDato(fra, iDag);
  return `${forste}–${kortDato(til, iDag)}`;
}

/**
 * Dagen sett fra i dag, der det er naturlig (forsiden): «i dag», «i morgen»,
 * ukedagen denne uka («fredag»), «tirsdag neste uke», ellers datoen.
 */
export function relativDag(dato: IsoDate, iDag: IsoDate): string {
  if (dato === iDag) return 'i dag';
  if (dato === addDays(iDag, 1)) return 'i morgen';
  const uke = startOfWeek(dato);
  if (dato > iDag && uke === startOfWeek(iDag)) return UKEDAGER[weekdayIndex(dato)]!;
  if (uke === addDays(startOfWeek(iDag), 7)) return `${UKEDAGER[weekdayIndex(dato)]} neste uke`;
  return kortDato(dato, iDag);
}

/**
 * Slutten på et forløp: «t.o.m. 14. des.», «inntil videre», og med `relativ`
 * (forsiden) «t.o.m. fredag». Med `stor` med stor forbokstav («T.o.m. 14. des.»,
 * pillene).
 */
export function sluttekst(f: Pick<Forlop, 'til' | 'apen'>, iDag: IsoDate, valg: { relativ?: boolean; stor?: boolean } = {}): string {
  const t = f.apen ? 'inntil videre' : `t.o.m. ${valg.relativ ? relativDag(f.til, iDag) : kortDato(f.til, iDag)}`;
  return valg.stor ? t.charAt(0).toUpperCase() + t.slice(1) : t;
}

/**
 * Fraværende alle de gitte arbeidsdagene («Borte hele uken» i uka): hver dag
 * har en fraværsstatus, og ikke bare ønsker. Uten arbeidsdager: nei.
 */
export function fravaerendeAlle(arbeidsdager: readonly IsoDate[], fravaer: (dato: IsoDate) => 'fravaer' | 'onske' | undefined): boolean {
  if (!arbeidsdager.length) return false;
  const hver = arbeidsdager.map(fravaer);
  return hver.every((x) => x !== undefined) && hver.some((x) => x === 'fravaer');
}

/** Teksten som en setning: med punktum, men ikke to («14. des.»). */
export const setning = (t: string): string => (t.endsWith('.') ? t : `${t}.`);
