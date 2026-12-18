import { workCalendarOf } from './catalog.ts';
import { addDays, holidayName, startOfWeek, weekdayIndex } from './dates.ts';
import { opplysninger, type Dagsopplysning, type Datert, type Periodeopplysninger } from './perioder.ts';
import type { IsoDate, RuleSet } from './types.ts';

/**
 * Sammenhengende statuser (#843, docs/personal-design.md §2 «Sammenhengende
 * statuser»): én felles beregning for dagsvisningen, uka, året og forsiden.
 *
 * - Et **forløp** er påfølgende kalenderdager der medarbeideren har den samme
 *   statusen, uansett om dagene kommer fra en fraværsperiode, en gjentakelse
 *   eller enkeltregistreringer. Slutten på forløpet er det statuskortene og
 *   pillene sier («t.o.m. 14. des.», «inntil videre»). Forløpet er den logiske
 *   perioden (#860 A): det går over et eksplisitt unntak i serieperioden
 *   (`unntak`) og over tomme fridager etter regelen for oppholdet
 *   (`overOpphold`, #951), men en arbeidsdag uten status eller med en annen
 *   status avslutter det ellers. Det har også periodens daterte merknader og
 *   klokkeslett (`opplysninger`).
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
  /** Serieperioden forløpet er lagret som, når hele forløpet er én (#860 A). */
  serie?: string;
  /** De eksplisitte unntakene i serieperioden som forløpet går over (dagene har en annen status eller ingen). */
  unntak?: IsoDate[];
  /** Merknadene og klokkeslettene i forløpet, med dagene de gjelder (`opplysningstekst` viser dem). */
  opplysninger?: Periodeopplysninger;
  /** De uttrykkelige periodene over fridager (#951) som berører forløpet, lagret uten serie (vakter). */
  uttrykkelig?: { fra: IsoDate; til: IsoDate }[];
}

/** Utsnittet av kalenderen appen kjenner: statusen en dag (eller ingen), og tidsrommet det er hentet for. */
export interface Kjent {
  status: (dato: IsoDate) => string | undefined;
  fra: IsoDate;
  til: IsoDate;
  /** En dag uten arbeid som forløpene går over når den er tom (`brodager`, #849). */
  bro?: (dato: IsoDate) => boolean;
  /** Det dagen har: klokkeslett, merknad og serien (#860 A). */
  innhold?: (dato: IsoDate) => Omit<Dagsopplysning, 'dato'> & { serie?: string };
  /** Om dagen er et eksplisitt unntak i en serieperiode med statusen (#860 A). */
  unntak?: (dato: IsoDate, status: string) => boolean;
  /** De uttrykkelige periodene over fridager med statusen som databasen har lagret (#951). */
  uttrykkelig?: (status: string) => readonly Uttrykkelig[];
  /**
   * Statusen kan stå flere ganger samme dag (Møte, Undervisning, #1028): hver registrering er sitt eget forløp, og
   * bare dagene i den samme serien (`innhold(d).serie`) hører til det, aldri registreringer hver for seg på dager
   * etter hverandre. Som `personal_forlop`.
   */
  flere?: (status: string) => boolean;
}

/** De daterte opplysningene utenfor tidsrommet `fra`–`til`, dag for dag. */
function utenfor<T>(x: readonly Datert<T>[] | undefined, fra: IsoDate, til: IsoDate): { dato: IsoDate; verdi: T }[] {
  return (x ?? []).flatMap((d) =>
    d.spenn.flatMap((s) => {
      const ut: { dato: IsoDate; verdi: T }[] = [];
      for (let x = s.fra; x <= s.til; x = addDays(x, 1)) if (x < fra || x > til) ut.push({ dato: x, verdi: d.verdi });
      return ut;
    }),
  );
}

/** En dag uten arbeid (helg, helligdag) etter arbeidskalenderen i `rules`. Som `personal.dagtype`. */
function fridag(rules: RuleSet, dato: IsoDate): boolean {
  const k = workCalendarOf(rules);
  return !k.weekdays[weekdayIndex(dato)] || (!k.holidays && !!holidayName(dato, k.holidayCalendar ?? 'no'));
}

/**
 * Brodagene: dager uten arbeid (helg, helligdag) som forløpene og pillene går
 * over når medarbeideren ikke har noe registrert den dagen, der periodene går
 * over fridagene (`periodsBridgeDaysOff`, #849): to uker med Opplæring, som
 * bare gjelder arbeidsdager, er ett forløp også over helgen imellom. Om
 * periodene går over fridagene, følger oppsettet som gjelder nå (`regler`),
 * også før i dag (#989); fridagene følger arbeidskalenderen for datoen
 * (`reglerFor`). Som `personal.er_brodag` i databasen. I appen:
 * `periodenesBrodager` i rules.ts.
 */
export const brodager =
  (regler: RuleSet, reglerFor: (dato: IsoDate) => RuleSet) =>
  (dato: IsoDate): boolean =>
    !!regler.periodsBridgeDaysOff && fridag(reglerFor(dato), dato);

/**
 * Arbeidsdagene med statusen som må stå rett før og rett etter et opphold av
 * tomme fridager for at to registreringer slås sammen over det (#951).
 */
export const ARBEIDSDAGER_VED_OPPHOLD = 2;
/** Hvor langt fridagene rundt et opphold letes gjennom etter arbeidsdagene inntil (som i `personal.kjeden_bindes`). */
const LENGSTE_FRIDAGSRUNDE = 31;

/**
 * Om to registreringer med den samme statusen, `a` rett før og `b` rett etter
 * et opphold av tomme fridager (helg, helligdager), er én periode over
 * oppholdet (#951, docs/personal-aktiviteter.md §14.1): bare med minst
 * `ARBEIDSDAGER_VED_OPPHOLD` sammenhengende arbeidsdager med statusen rett
 * inntil fridagene på hver side. Fridager i kanten som alt har statusen (en
 * helligdag i en ferieperiode), hører til oppholdet og telles ikke. Tellingen
 * stopper ved neste fridag, så en tidligere sammenslåing over en annen helg
 * teller ikke. `har`: dagen har en registrering med statusen; `fridag`: dagen
 * er ingen arbeidsdag i fagmiljøets arbeidskalender (`brodager`). Som
 * `personal.kjeden_bindes` i databasen.
 */
function oppholdBindes(a: IsoDate, b: IsoDate, har: (dato: IsoDate) => boolean, fridag: (dato: IsoDate) => boolean): boolean {
  return [...telledager(a, b, fridag)].every((x) => har(x) && !fridag(x));
}

/**
 * Dagene `oppholdBindes` teller: fra kanten `a` bakover og `b` framover forbi
 * fridagene i kanten, og så `ARBEIDSDAGER_VED_OPPHOLD` dager på hver side.
 */
function* telledager(a: IsoDate, b: IsoDate, fridag: (dato: IsoDate) => boolean): Generator<IsoDate> {
  for (const [fra, steg] of [
    [a, -1],
    [b, 1],
  ] as const) {
    let x = fra;
    for (let i = 0; i < LENGSTE_FRIDAGSRUNDE && fridag(x); i++) x = addDays(x, steg);
    for (let n = 0; n < ARBEIDSDAGER_VED_OPPHOLD; n++, x = addDays(x, steg)) yield x;
  }
}

/** En periode brukeren uttrykkelig har laget, flyttet eller utvidet dag for dag: statusen og dagene (#951). */
export interface Uttrykkelig {
  status: string;
  fra: IsoDate;
  til: IsoDate;
}

/**
 * Om to registreringer med statusen, `a` og `b` med tomme fridager imellom, er
 * én periode (#951, docs/personal-aktiviteter.md §14.1): i den samme serien
 * (en lagret periode, også en sammenslåing som alt står), i en periode
 * brukeren uttrykkelig har laget over fridagene (i endringen, eller lagret i
 * `personal.uttrykkelige_perioder` for statuser uten serie), eller med minst to
 * arbeidsdager med statusen på hver side (`oppholdBindes`). Som
 * `personal.kjeden_bindes` i databasen.
 */
export function overOpphold(
  status: string,
  a: { dato: IsoDate; serie?: string },
  b: { dato: IsoDate; serie?: string },
  har: (dato: IsoDate) => boolean,
  fridag: (dato: IsoDate) => boolean,
  uttrykkelig: readonly Uttrykkelig[] = [],
): boolean {
  if (a.serie && a.serie === b.serie) return true;
  if (uttrykkelig.some((u) => u.status === status && u.fra <= a.dato && u.til >= b.dato)) return true;
  return oppholdBindes(a.dato, b.dato, har, fridag);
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
  // Dagene med registreringen forløpet gjelder: statusen, og for en status som kan stå flere ganger samme dag bare
  // dagen selv og dagene i den samme serien (#1028).
  const flere = !!k.flere?.(status);
  const egenSerie = flere ? k.innhold?.(dato)?.serie : undefined;
  const med = (d: IsoDate) => k.status(d) === status && (!flere || d === dato || (!!egenSerie && k.innhold?.(d)?.serie === egenSerie));
  const sammeForlop = (f: Omit<Forlop, 'medarbeider'>) => f.status === status && (!flere || (!!egenSerie && f.serie === egenSerie));
  // En dag forløpet går over: en tom brodag, eller et eksplisitt unntak i serieperioden.
  const unntak = (d: IsoDate) => !!k.unntak?.(d, status);
  const over = (d: IsoDate) => (!k.status(d) && !!k.bro?.(d)) || unntak(d);
  const inne = (d: IsoDate, steg: 1 | -1) => (steg > 0 ? d <= k.til : d >= k.fra);
  const iVinduet = (d: IsoDate) => d >= k.fra && d <= k.til;
  // Over tomme brodager mellom `a` og `b` (#951): i den samme serien (en lagret periode), ellers med minst to
  // arbeidsdager med statusen på hver side. Det som ikke er hentet, avgjør databasens forløp.
  const bindes = (a: IsoDate, b: IsoDate) => {
    const side = (d: IsoDate) => ({ dato: d, serie: k.innhold?.(d)?.serie });
    const fridag = (d: IsoDate) => !!k.bro?.(d);
    if (overOpphold(status, side(a), side(b), (d) => iVinduet(d) && med(d), fridag, k.uttrykkelig?.(status))) return true;
    // Er alle dagene regelen teller hentet, er svaret her; ellers avgjør databasens forløp.
    const sidene = [...telledager(a, b, fridag)].every(iVinduet);
    return !sidene && kjente.some((f) => sammeForlop(f) && f.fra <= a && f.til >= b);
  };
  // Neste dag med statusen i retningen, over brodager og unntak; `undefined` ved kanten eller et brudd.
  const neste = (d: IsoDate, steg: 1 | -1): IsoDate | undefined => {
    let x = addDays(d, steg);
    let opphold = false;
    for (; inne(x, steg) && !med(x) && over(x); x = addDays(x, steg)) opphold ||= !unntak(x);
    if (!inne(x, steg) || !med(x)) return undefined;
    return !opphold || (steg > 0 ? bindes(d, x) : bindes(x, d)) ? x : undefined;
  };
  // Bare dager forløpet går over mellom dagen og kanten: forløpet kan fortsette utenfor.
  const tilKanten = (d: IsoDate, steg: 1 | -1): boolean => {
    for (let x = addDays(d, steg); inne(x, steg); x = addDays(x, steg)) if (!over(x)) return false;
    return true;
  };
  let fra = dato;
  let til = dato;
  for (let x = neste(til, 1); x; x = neste(til, 1)) til = x;
  for (let x = neste(fra, -1); x; x = neste(fra, -1)) fra = x;
  const lokalFra = fra;
  const lokalTil = til;
  let apen = false;
  let etter: Omit<Forlop, 'medarbeider'> | undefined;
  let foer: Omit<Forlop, 'medarbeider'> | undefined;
  if (tilKanten(til, 1)) {
    etter = kjente.find((f) => sammeForlop(f) && f.fra <= til && f.til >= til);
    if (etter) {
      til = etter.til;
      apen = !!etter.apen;
    }
  }
  if (tilKanten(fra, -1)) {
    foer = kjente.find((f) => sammeForlop(f) && f.fra <= fra && f.til >= fra);
    if (foer && foer.fra < fra) fra = foer.fra;
  }
  // Det som er kjent her, og databasens forløp utenfor det hentede tidsrommet.
  const dager: Dagsopplysning[] = [];
  const unntaksdager = new Set<IsoDate>();
  const serier = new Set<string | undefined>();
  for (let x = lokalFra; x <= lokalTil; x = addDays(x, 1)) {
    if (med(x)) {
      const i = k.innhold?.(x);
      dager.push({ dato: x, ...(i?.tid ? { tid: i.tid } : {}), ...(i?.merknad ? { merknad: i.merknad } : {}) });
      serier.add(i?.serie);
    } else if (unntak(x)) unntaksdager.add(x);
  }
  for (const f of [foer, etter]) {
    if (!f) continue;
    for (const u of f.unntak ?? []) if (u < k.fra || u > k.til) unntaksdager.add(u);
    if (f.serie || f.opplysninger) serier.add(f.serie);
  }
  const ytre = [foer, etter].filter((f): f is Omit<Forlop, 'medarbeider'> => !!f);
  const per = new Map(dager.map((d) => [d.dato, d]));
  for (const f of ytre) {
    for (const { dato: x, verdi } of utenfor(f.opplysninger?.merknader, k.fra, k.til)) per.set(x, { ...(per.get(x) ?? { dato: x }), merknad: verdi });
    for (const { dato: x, verdi } of utenfor(f.opplysninger?.tider, k.fra, k.til)) per.set(x, { ...(per.get(x) ?? { dato: x }), tid: verdi });
  }
  // Dagene utenfor uten opplysninger teller også med når «hele perioden» avgjøres: databasen gir dem som spenn, ikke dag for dag.
  const alle = [...per.values()].sort((a, b) => (a.dato < b.dato ? -1 : 1));
  const o = ytre.length ? opplysningerMedUtenfor(alle, fra, til, k, unntaksdager, status) : opplysninger(alle, k.bro);
  const serie = serier.size === 1 ? [...serier][0] : undefined;
  return {
    status,
    fra,
    til,
    ...(apen ? { apen } : {}),
    ...(serie ? { serie } : {}),
    ...(unntaksdager.size ? { unntak: [...unntaksdager].sort() } : {}),
    ...(o.merknader.length || o.tider.length ? { opplysninger: o } : {}),
  };
}

/**
 * Opplysningene når forløpet går utenfor det hentede tidsrommet: dagene
 * utenfor uten merknad eller klokkeslett kjennes ikke dag for dag, så de
 * regnes med som dager i perioden (unntatt unntakene) når det avgjøres om en
 * opplysning gjelder hele perioden.
 */
function opplysningerMedUtenfor(dager: readonly Dagsopplysning[], fra: IsoDate, til: IsoDate, k: Kjent, unntak: ReadonlySet<IsoDate>, status: string): Periodeopplysninger {
  const per = new Map(dager.map((d) => [d.dato, d]));
  const alle: Dagsopplysning[] = [];
  for (let x = fra; x <= til; x = addDays(x, 1)) {
    const kjent = x >= k.fra && x <= k.til;
    if (kjent ? k.status(x) === status : !unntak.has(x)) alle.push(per.get(x) ?? { dato: x });
  }
  return opplysninger(alle, k.bro);
}

/** Gjelder forløpet flere dager (så slutten er verdt å si)? */
export const flereDager = (f: Pick<Forlop, 'fra' | 'til' | 'apen'> | undefined): boolean => !!f && (f.apen || f.fra < f.til);

/**
 * Er slutten verdt å si på dagen som vises: forløpet varer inntil videre eller
 * fortsetter etter `dag`. Er `dag` den siste dagen, holder det å vise statusen
 * («Borte», ikke «Borte t.o.m. i dag», Peder 17.12.2026, #1021).
 */
export const fortsetterEtter = (f: Pick<Forlop, 'til' | 'apen'> | undefined, dag: IsoDate): boolean => !!f && (f.apen || f.til > dag);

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
