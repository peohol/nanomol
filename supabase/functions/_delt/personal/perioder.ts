import { workCalendarOf } from './catalog.ts';
import { addDays, formatRange } from './dates.ts';
import { brodager, kortDato, overOpphold, type Uttrykkelig } from './forlop.ts';
import type { Gjentakelse } from './gjentakelse.ts';
import { dayKind } from './people.ts';
import { delPaa, kanGjentas, seriensInnhold, type Seriedel, type Serieinnhold, type Serieunntak } from './statusserier.ts';
import type { IsoDate, Person, RuleSet, TimeRange } from './types.ts';

/**
 * Den felles periodemodellen (#860 A, docs/personal-aktiviteter.md §14):
 * enkeltdag og periode er varigheter av den samme statusen.
 *
 * - En **logisk periode** er et forløp: den samme konkrete statusen for den
 *   samme medarbeideren dag etter dag, over tomme brodager der periodene går
 *   over fridagene (`periodsBridgeDaysOff`) og over eksplisitte unntak i en
 *   serieperiode. En arbeidsdag uten status eller med en annen status bryter.
 * - **Lagringen følger statusen:** en status som kan gjentas (`kanGjentas`),
 *   lagres over to dager eller mer som én statusserie med daglige,
 *   sammenhengende deler (`PERIODEREGEL`), én del for hvert sammenhengende
 *   like innhold, så hver dag beholder sitt klokkeslett og sin merknad. Én
 *   dag er en vanlig registrering. Andre statuser (vakter) er perioder som
 *   forløpet av vanlige registreringer, dag for dag.
 * - **Normaliseringen** (`normaliserPerioder` her og
 *   `personal.normaliser_perioder` i databasen, holdt like av en prøve) gjør
 *   like, tilstøtende registreringer og serieperioder av den samme statusen
 *   om til normalformen. Den endrer aldri innholdet i en registrering, sletter
 *   ingen og fyller aldri inn et unntak.
 */

/** Regelen en serieperiode lagres med: hver dag; slutten står i delens `til`. */
export const PERIODEREGEL: Gjentakelse = { frekvens: 'dag', intervall: 1, slutt: { type: 'aldri' } };

// --- Ubestemt tid --------------------------------------------------------------------------------

/**
 * Om en periode av statusen kan gjelde på ubestemt tid (`indefinite` i
 * oppsettet): bare for statuser som kan gjentas. Alle andre perioder har en
 * slutt; det er ingen sperre for endelige perioder.
 */
export function ubestemtTid(rules: RuleSet, statusId: string): boolean {
  return !!rules.statuses.find((s) => s.id === statusId)?.indefinite && kanGjentas(rules, statusId);
}

// --- Merknader og klokkeslett på den samme dagen -----------------------------------------------------

/** Skillet mellom ulike opplysninger i periodens sammendrag. */
export const MERKNADSKILLE = ' · ';

/** Valget når en lik status legges over en dag med en annen merknad eller et annet klokkeslett. */
export type Overlappsvalg = 'eksisterende' | 'ny';

/** Hva som står mot hverandre på dagen: to ulike klokkeslett, eller to ulike merknader. */
export interface Overlappskonflikter {
  tid?: { eksisterende: TimeRange; ny: TimeRange };
  merknad?: { eksisterende: string; ny: string };
}

const merknadAv = (x?: string | null) => x?.trim() || undefined;

/**
 * Innholdet en dag får når den samme statusen legges over en registrering
 * som står der (`personal.skriv_statusserie` for en serieperiode, og planen
 * i B). Hver dag beholder sin egen merknad (tillegg 2 til kontrakten for
 * #860): en opplysning gjelder når bare den ene har den, og to ulike
 * merknader eller klokkeslett er en konflikt brukeren må velge i
 * (`valg`; uten valg gjelder det nye, og konflikten står i `konflikter`).
 */
export function overlappsinnhold(
  eksisterende: Serieinnhold,
  ny: Serieinnhold,
  valg: { tid?: Overlappsvalg; merknad?: Overlappsvalg } = {},
): { innhold: Serieinnhold; konflikter: Overlappskonflikter } {
  const konflikter: Overlappskonflikter = {};
  const a = eksisterende.tid;
  const b = ny.tid;
  if (a && b && (a.start !== b.start || a.end !== b.end)) konflikter.tid = { eksisterende: a, ny: b };
  const ma = merknadAv(eksisterende.merknad);
  const mb = merknadAv(ny.merknad);
  if (ma && mb && ma !== mb) konflikter.merknad = { eksisterende: ma, ny: mb };
  const tid = konflikter.tid && valg.tid === 'eksisterende' ? a : (b ?? a);
  const merknad = konflikter.merknad && valg.merknad === 'eksisterende' ? ma : (mb ?? ma);
  return { innhold: seriensInnhold({ status: eksisterende.status, ...(tid ? { tid } : {}), ...(merknad ? { merknad } : {}) }), konflikter };
}

// --- Lesemodellen: daterte opplysninger ----------------------------------------------------------

/** Et sammenhengende tidsrom, begge dager med. */
export interface Datospenn {
  fra: IsoDate;
  til: IsoDate;
}

/** En opplysning og dagene den gjelder, sammenhengende dager som ett spenn. */
export interface Datert<T> {
  verdi: T;
  spenn: Datospenn[];
}

/** Merknadene og klokkeslettene i en periode, hver med dagene den gjelder, sortert etter den første dagen. */
export interface Periodeopplysninger {
  merknader: Datert<string>[];
  tider: Datert<TimeRange>[];
}

/** Det én dag i perioden har. */
export interface Dagsopplysning {
  dato: IsoDate;
  tid?: TimeRange;
  merknad?: string;
}

/**
 * Datoene som spenn: sammenhengende dager, og med `bro` også dager som bare
 * har brodager imellom (tomme fridager der periodene går over fridagene).
 */
export function somSpenn(datoer: readonly IsoDate[], bro?: (dato: IsoDate) => boolean): Datospenn[] {
  const ut: Datospenn[] = [];
  for (const d of [...new Set(datoer)].sort()) {
    const siste = ut[ut.length - 1];
    if (siste && kanBygges(siste.til, d, bro)) siste.til = d;
    else ut.push({ fra: d, til: d });
  }
  return ut;
}

function kanBygges(a: IsoDate, b: IsoDate, bro?: (dato: IsoDate) => boolean): boolean {
  for (let x = addDays(a, 1); x < b; x = addDays(x, 1)) if (!bro?.(x)) return false;
  return true;
}

const tidsnokkel = (t: TimeRange) => `${t.start}-${t.end}`;

function grupper<T>(dager: readonly { dato: IsoDate; verdi: T | undefined }[], nokkel: (x: T) => string, alle: number, bro?: (dato: IsoDate) => boolean): Datert<T>[] {
  const per = new Map<string, { verdi: T; datoer: IsoDate[] }>();
  for (const { dato, verdi } of dager) {
    if (verdi === undefined) continue;
    const k = nokkel(verdi);
    const x = per.get(k) ?? { verdi, datoer: [] };
    x.datoer.push(dato);
    per.set(k, x);
  }
  const datoer = dager.map((d) => d.dato).sort();
  return [...per.values()]
    .map(({ verdi, datoer: d }): Datert<T> => ({
      verdi,
      // En opplysning hver dag i perioden gjelder hele perioden, også over unntak og fridager uten registrering.
      spenn: d.length === alle && per.size === 1 ? [{ fra: datoer[0]!, til: datoer[datoer.length - 1]! }] : somSpenn(d, bro),
    }))
    .sort((a, b) => (a.spenn[0]!.fra < b.spenn[0]!.fra ? -1 : a.spenn[0]!.fra > b.spenn[0]!.fra ? 1 : 0));
}

/** De daterte opplysningene for dagene i en periode (som `personal_forlop` gir dem). */
export function opplysninger(dager: readonly Dagsopplysning[], bro?: (dato: IsoDate) => boolean): Periodeopplysninger {
  // Et spenn går over brodager som ikke selv er dager i perioden (en dag med en annen opplysning bryter).
  const egne = new Set(dager.map((d) => d.dato));
  const over = bro && ((x: IsoDate) => !egne.has(x) && bro(x));
  return {
    merknader: grupper(dager.map((d) => ({ dato: d.dato, verdi: d.merknad || undefined })), (x) => x, dager.length, over),
    tider: grupper(dager.map((d) => ({ dato: d.dato, verdi: d.tid })), tidsnokkel, dager.length, over),
  };
}

/** «14.–16., 18. des.», «28. nov.–2. des.», «30. des. 2026–2. jan.»: spennene i rekkefølge, måneden bare der den skifter. */
export function spenntekst(spenn: readonly Datospenn[], iDag: IsoDate): string {
  const dag = (d: IsoDate) => `${Number(d.slice(8, 10))}.`;
  return spenn
    .map((s, i) => {
      const neste = spenn[i + 1];
      // Måneden kan sløyfes når spennet er innenfor én måned og det neste begynner i den samme.
      const kort = s.fra.slice(0, 7) === s.til.slice(0, 7) && neste?.fra.slice(0, 7) === s.til.slice(0, 7);
      if (kort) return s.fra === s.til ? dag(s.fra) : `${dag(s.fra)}–${dag(s.til)}`;
      if (s.fra === s.til) return kortDato(s.fra, iDag);
      if (s.fra.slice(0, 7) === s.til.slice(0, 7)) return `${dag(s.fra)}–${kortDato(s.til, iDag)}`;
      const forste = s.fra.slice(0, 4) === s.til.slice(0, 4) ? kortDato(s.fra, s.til) : kortDato(s.fra, iDag);
      return `${forste}–${kortDato(s.til, iDag)}`;
    })
    .join(', ');
}

/** Datoene som tekst, sammenhengende dager (og med `bro` dager med bare brodager imellom) som intervall: «14.–16., 18. des.». */
export const datoliste = (datoer: readonly IsoDate[], iDag: IsoDate, bro?: (dato: IsoDate) => boolean): string => spenntekst(somSpenn(datoer, bro), iDag);

function datertTekst<T>(x: readonly Datert<T>[], tekst: (v: T) => string, p: { fra: IsoDate; til?: IsoDate }, iDag: IsoDate): string | null {
  if (!x.length) return null;
  const [en] = x;
  // Den samme opplysningen hele perioden: én gang, uten datoer.
  if (x.length === 1 && en!.spenn.length === 1 && en!.spenn[0]!.fra <= p.fra && (!p.til || en!.spenn[0]!.til >= p.til)) return tekst(en!.verdi);
  return x.map((d) => `${spenntekst(d.spenn, iDag)}: ${tekst(d.verdi)}`).join(MERKNADSKILLE);
}

/**
 * Periodens merknader og klokkeslett slik visningene viser dem: én gang uten
 * dato når den samme gjelder hele perioden, ellers hver med dagene først,
 * sortert etter den første dagen og skilt med « · »: «14.–16., 18. des.:
 * Prosjektarbeid · 17. des.: Undervisning». Teksten er bare visning; den
 * leses aldri tilbake.
 */
export function opplysningstekst(o: Periodeopplysninger, p: { fra: IsoDate; til?: IsoDate }, iDag: IsoDate): { merknad: string | null; tid: string | null } {
  return { merknad: datertTekst(o.merknader, (v) => v, p, iDag), tid: datertTekst(o.tider, formatRange, p, iDag) };
}

// --- Serieperiodene -----------------------------------------------------------------------------

/** Den siste dagen delen kan gi: delens til og med og regelens egen sluttdato; `undefined` uten slutt. */
export function delensSlutt(d: Pick<Seriedel, 'til' | 'regel'>): IsoDate | undefined {
  const regel = d.regel.slutt.type === 'dato' ? d.regel.slutt.dato : undefined;
  if (!d.til) return regel;
  return regel && regel < d.til ? regel : d.til;
}

const arbeidsdager = (rules: RuleSet) => workCalendarOf(rules).weekdays.flatMap((x, i) => (x ? [i + 1] : []));

/** En del som er en periode: hver dag, eller hver uke alle arbeidsdagene der periodene går over fridagene; uten fast antall. */
function erPeriodedel(d: Seriedel, rules: RuleSet): boolean {
  const r = d.regel;
  if (r.intervall !== 1 || r.slutt.type === 'antall') return false;
  if (r.frekvens === 'dag') return true;
  const a = arbeidsdager(rules);
  return !!rules.periodsBridgeDaysOff && r.frekvens === 'uke' && a.length > 0 && a.join() === (r.ukedager ?? []).join();
}

/**
 * Statusen når serien er en serieperiode: hver del er en periode
 * (`erPeriodedel`), delene har den samme statusen og følger rett etter
 * hverandre, og bare den siste kan være uten slutt, og bare der statusen kan
 * gjelde på ubestemt tid (`ubestemtTid`). Ellers `undefined` (en
 * vanlig gjentakelse, eller en periode som gjentas, §14.5). Som
 * `personal.periodeform` i databasen.
 */
export function periodeform(deler: readonly Seriedel[], rules: RuleSet): string | undefined {
  const [forste] = deler;
  if (!forste) return undefined;
  let slutt: IsoDate | undefined;
  for (const [i, d] of deler.entries()) {
    if (!erPeriodedel(d, rules) || d.status !== forste.status) return undefined;
    if (i > 0 && (!slutt || d.fra !== addDays(slutt, 1))) return undefined;
    slutt = delensSlutt(d);
  }
  // En serie uten slutt er en periode bare der statusen kan gjelde på ubestemt tid, ellers en vanlig gjentakelse.
  return slutt || ubestemtTid(rules, forste.status) ? forste.status : undefined;
}

/** Delen som gir datoen etter sin slutt (`delensSlutt`), eller `undefined`. */
export const delenSomDekker = (deler: readonly Seriedel[], dato: IsoDate): Seriedel | undefined =>
  deler.find((d) => {
    const s = delensSlutt(d);
    return d.fra <= dato && (!s || dato <= s);
  });

/** Periodens siste dag, eller `undefined` på ubestemt tid. */
export const periodensSlutt = (deler: readonly Seriedel[]): IsoDate | undefined => {
  const siste = deler[deler.length - 1];
  return siste ? delensSlutt(siste) : undefined;
};

const sammeInnhold = (a: Serieinnhold, b: Serieinnhold) =>
  a.status === b.status && (a.merknad ?? '') === (b.merknad ?? '') && a.tid?.start === b.tid?.start && a.tid?.end === b.tid?.end;

/** En del i normalformen: hver dag fra `fra`, ankeret der, slutten i `til`. */
const normaldel = (fra: IsoDate, til: IsoDate | undefined, innhold: Serieinnhold): Seriedel => ({
  fra,
  anker: fra,
  regel: PERIODEREGEL,
  ...seriensInnhold(innhold),
  ...(til ? { til } : {}),
});

/** Delene som spenn av likt innhold, i normalform (`innhold(dato)` for hver dag fra `fra` til og med `til`). */
function delerAv(fra: IsoDate, til: IsoDate, innhold: (dato: IsoDate) => Serieinnhold): Seriedel[] {
  const ut: Seriedel[] = [];
  let start = fra;
  let forrige = innhold(fra);
  for (let x = addDays(fra, 1); x <= addDays(til, 1); x = addDays(x, 1)) {
    const i = x <= til ? innhold(x) : undefined;
    if (i && sammeInnhold(i, forrige)) continue;
    ut.push(normaldel(start, addDays(x, -1), forrige));
    if (i) {
      start = x;
      forrige = i;
    }
  }
  return ut;
}

/** Om to periodedeler gjentas likt: frekvensen, intervallet og ukedagene (slutten står i `delensSlutt`, ankeret teller ikke). */
const sammeTakt = (a: Gjentakelse, b: Gjentakelse) =>
  a.frekvens === b.frekvens && a.intervall === b.intervall && (a.frekvens !== 'uke' || (a.ukedager ?? []).join() === (b.ukedager ?? []).join());

/** Om to lister av periodedeler gir de samme dagene med det samme innholdet. Som `personal.periodedelnokkel`. */
function sammeDeler(a: readonly Seriedel[], b: readonly Seriedel[]): boolean {
  return a.length === b.length && a.every((x, i) => {
    const y = b[i]!;
    return x.fra === y.fra && delensSlutt(x) === delensSlutt(y) && sammeTakt(x.regel, y.regel) && sammeInnhold(x, y);
  });
}

/**
 * Delene når en serieperiode får nye datoer i boblen (#860 A): hver dag som
 * står, beholder sitt klokkeslett og sin merknad, og en dag som kommer til,
 * får periodens opplysninger bare når den samme gjelder hele perioden (en
 * datosærskilt opplysning kopieres aldri til nye dager). Uten `til`: på
 * ubestemt tid.
 */
export function periodensDeler(deler: readonly Seriedel[], ny: { fra: IsoDate; til?: IsoDate }): Seriedel[] {
  const [forste] = deler;
  if (!forste) return [];
  const felles = deler.every((d) => sammeInnhold(d, forste)) ? seriensInnhold(forste) : { status: forste.status };
  const gammelSlutt = periodensSlutt(deler);
  const slutt = ny.til;
  const innhold = (x: IsoDate) => delPaa(deler, x) ?? felles;
  // Ubestemt tid kan ikke gås gjennom dag for dag: delene står til den gamle slutten (eller den åpne delen).
  const åpen = !slutt;
  const stopp = åpen ? (gammelSlutt ?? deler[deler.length - 1]!.fra) : slutt;
  const til = stopp > ny.fra ? stopp : ny.fra;
  const ut = delerAv(ny.fra, til, innhold);
  if (åpen) {
    const siste = ut[ut.length - 1]!;
    // En åpen del fortsetter som før. Etter en gammel slutt fortsetter perioden med det felles innholdet, så den siste
    // dagens merknad eller klokkeslett ikke kopieres til alle dagene framover.
    if (!gammelSlutt || sammeInnhold(siste, felles)) delete siste.til;
    else ut.push(normaldel(addDays(til, 1), undefined, felles));
  }
  return ut;
}

// --- Normaliseringen ----------------------------------------------------------------------------

/** En registrering slik normaliseringen ser den. */
export interface Periodecelle {
  dato: IsoDate;
  status: string;
  tid?: TimeRange;
  merknad?: string;
  serie?: string;
  laast?: boolean;
  /** Statusen kommer fra en felles aktivitet (`aktivitet_rot`): den står for seg. */
  aktivitet?: string;
}

/** En serie slik normaliseringen ser den: delene, alle unntakene, og hvor langt forekomstene er skrevet. */
export interface Periodeserie {
  id: string;
  deler: readonly Seriedel[];
  unntak: readonly Pick<Serieunntak, 'dato' | 'art'>[];
  materialisertTil: IsoDate;
}

export interface Normaliseringsgrunnlag {
  /** Oppsettet som gjelder nå: hvilke statuser som kan gjentas, og om periodene går over fridagene. */
  regler: RuleSet;
  /** Oppsettet for en dato (arbeidskalenderen); uten: `regler`. */
  reglerFor?: (dato: IsoDate) => RuleSet;
  /** Medarbeideren (hvilke dager som er arbeidsdager); trengs for statuser som bare gjelder arbeidsdager. */
  person?: Person;
  /** Alle medarbeiderens registreringer, uansett status, så langt kjedene kan gå. */
  celler: readonly Periodecelle[];
  /** Medarbeiderens serier. */
  serier: readonly Periodeserie[];
  /** Tidsrommet som er endret: kjedene som berører det (eller dagen før og etter), normaliseres. */
  fra: IsoDate;
  til: IsoDate;
  /**
   * Periodene brukeren uttrykkelig har laget, flyttet eller utvidet dag for dag i den samme endringen (#951,
   * `uttrykkelig` i `Periodeendring`): de er én periode over fridagene uansett antallet arbeidsdager på hver side.
   */
  uttrykkelig?: readonly Uttrykkelig[];
}


/** En periode som endres til normalformen. */
export interface Normalperiode {
  status: string;
  /** Serien som står (den med den tidligste delen), eller `null` for en ny. */
  serie: string | null;
  fra: IsoDate;
  /** Uten: på ubestemt tid. */
  til?: IsoDate;
  deler: Seriedel[];
  /** Unntakene perioden har etter normaliseringen. */
  unntak: Pick<Serieunntak, 'dato' | 'art'>[];
  /** Registreringene som hører til perioden etter normaliseringen. */
  rader: IsoDate[];
  /** Tomme brodager som får en ny registrering i perioden. */
  nye: IsoDate[];
  /** Andre serier som slås inn i denne og tømmes. */
  inn: string[];
}

export interface Normalform {
  /** Bare periodene som endres. */
  perioder: Normalperiode[];
  /** Alle seriene som tømmes for deler: slått inn i en annen, eller blitt én dag (den dagen står for seg). */
  tommes: string[];
  /** Registreringene som løsrives fordi serieperioden deres er blitt én dag. */
  losrives: IsoDate[];
  /**
   * Fridagene som går ut av en serieperiode fordi arbeidsdagen de var bundet til, er tatt ut (#1109): registreringen
   * fjernes uten unntak i serien, så den kommer tilbake med arbeidsdagen.
   */
  fjernes: { dato: IsoDate; status: string }[];
}

interface Kjede {
  medlemmer: Periodecelle[];
  /** Seriene medlemmene hører til, i rekkefølgen de kommer. */
  serier: Periodeserie[];
}

/**
 * Så langt fra det endrede tidsrommet ser normaliseringen etter fridager uten feste (#1109): dagen før og etter
 * tidsrommet, og to uker til hver side. Som vinduet i `personal.normaliser_perioder_kjerne`.
 */
const FESTEVINDU_DAGER = 15;

/**
 * Har fridagen mistet arbeidsdagen den var bundet til (#1109)? Den nærmeste
 * arbeidsdagen før eller etter (over høyst 31 fridager, som `overOpphold`) er
 * tatt ut av perioden (et unntak i serien) og har ikke statusen. En slik
 * fridag bandt bare arbeidsdagene sammen, og blir ikke stående. Som
 * `personal.fridag_uten_feste` i databasen; brukt av normalformen her og av
 * periodeplanen, så planen lover de samme dagene som blir lagret.
 */
export function fridagUtenFeste(dato: IsoDate, bro: (d: IsoDate) => boolean, tattUt: (d: IsoDate) => boolean, harStatusen: (d: IsoDate) => boolean): boolean {
  if (!bro(dato)) return false;
  return [-1, 1].some((steg) => {
    let x = addDays(dato, steg);
    for (let n = 1; n < 31 && bro(x); n++) x = addDays(x, steg);
    return tattUt(x) && !harStatusen(x);
  });
}

/**
 * Serien som fortsetter forbi den siste registreringen og det som er skrevet
 * (eller på ubestemt tid), og av dem den som slutter sist (så den med lavest
 * id); `undefined` når ingen gjør det. Som halen i
 * `personal.normaliser_perioder_kjerne`.
 */
function halen(serier: readonly Periodeserie[], siste: IsoDate): Periodeserie | undefined {
  const senest = (s: Periodeserie) => periodensSlutt(s.deler) ?? '9999-12-31';
  return serier
    .filter((s) => {
      const slutt = periodensSlutt(s.deler);
      return !slutt || (slutt > s.materialisertTil && slutt > siste);
    })
    .sort((a, b) => (senest(a) !== senest(b) ? (senest(a) > senest(b) ? -1 : 1) : a.id < b.id ? -1 : 1))[0];
}

const forstDel = (a: Periodeserie, b: Periodeserie) => (a.deler[0]!.fra < b.deler[0]!.fra ? -1 : a.deler[0]!.fra > b.deler[0]!.fra ? 1 : a.id < b.id ? -1 : 1);

/**
 * Normalformen for medarbeiderens perioder rundt det endrede tidsrommet (§1
 * i kontrakten for #860): hver kjede av tilstøtende registreringer av en
 * status som kan gjentas, blir én serieperiode med daglige deler, én del for
 * hvert sammenhengende like innhold, kjedet i begge retninger over uke-,
 * måneds- og årsskifter, over tomme brodager og over unntak i en av seriene.
 * Låste registreringer og de fra aktiviteter står for seg og bryter
 * lagringen; et unntak fylles aldri inn, men en registrering med periodens
 * egen status på en unntaksdag tas inn. En kjede med en serie som har andre
 * registreringer (en låst dag, eller en dag i en annen kjede), røres ikke.
 * En fridag i en serieperiode som har mistet arbeidsdagen den var bundet til
 * (den nærmeste arbeidsdagen før eller etter er et unntak i serien og har
 * ikke statusen), går ut og fylles ikke inn (#1109, som
 * `personal.fridag_uten_feste`); en uttrykkelig periode står.
 * Gir bare det som endres, så en normalform som alt står, gir ingenting. Som
 * `personal.normaliser_perioder` i databasen.
 */
export function normaliserPerioder(g: Normaliseringsgrunnlag): Normalform {
  const { regler } = g;
  const reglerFor = g.reglerFor ?? (() => regler);
  const serier = new Map(g.serier.map((s) => [s.id, s]));
  // Registreringene slik de står etter hvert som fridager uten feste går ut (#1109).
  let celler = [...g.celler];
  let rad = new Map(celler.map((c) => [c.dato, c]));
  const unntak = new Map(g.serier.map((s) => [s.id, new Set(s.unntak.map((u) => u.dato))]));
  const bro = brodager(regler, reglerFor);
  // Det endrede tidsrommet og dagen før og etter.
  const nabo = (fra: IsoDate, til: IsoDate | undefined) => fra <= addDays(g.til, 1) && (!til || til >= addDays(g.fra, -1));
  const ut: Normalform = { perioder: [], tommes: [], losrives: [], fjernes: [] };
  const statuser = [...new Set(g.celler.map((c) => c.status).concat(g.serier.flatMap((s) => s.deler.map((d) => d.status))))].sort();
  for (const status of statuser) {
    if (!kanGjentas(regler, status)) continue;
    const periodeserier = new Set(g.serier.filter((s) => periodeform(s.deler, regler) === status).map((s) => s.id));
    const erMedlem = (c: Periodecelle) => c.status === status && !c.laast && !c.aktivitet && (!c.serie || periodeserier.has(c.serie));
    // Fridagen har mistet arbeidsdagen den var bundet til: den nærmeste arbeidsdagen før eller etter (over høyst 31
    // fridager, som `overOpphold`) er et unntak i en av seriene og har ikke statusen. Aldri i en uttrykkelig periode.
    const utenFeste = (dato: IsoDate, ider: readonly string[]): boolean =>
      !g.uttrykkelig?.some((u) => u.status === status && dato >= u.fra && dato <= u.til) &&
      fridagUtenFeste(
        dato,
        bro,
        (x) => ider.some((id) => unntak.get(id)?.has(x)),
        (x) => celler.some((c) => c.dato === x && c.status === status),
      );
    // Rundt det endrede tidsrommet (to uker til hver side) går slike fridager ut, før kjedene bygges.
    const los = new Set(
      celler.filter(
        (c) => erMedlem(c) && !!c.serie && c.dato >= addDays(g.fra, -FESTEVINDU_DAGER) && c.dato <= addDays(g.til, FESTEVINDU_DAGER) && utenFeste(c.dato, [c.serie]),
      ),
    );
    if (los.size) {
      celler = celler.filter((c) => !los.has(c));
      rad = new Map(celler.map((c) => [c.dato, c]));
      for (const c of los) ut.fjernes.push({ dato: c.dato, status });
    }
    const medlemmer = celler.filter(erMedlem).sort((a, b) => (a.dato < b.dato ? -1 : 1));
    // Kjedene: tilstøtende medlemmer, over unntak i en av de to seriene, og over tomme brodager (`overOpphold`, #951).
    const har = (x: IsoDate) => rad.get(x)?.status === status;
    const kjeder: Kjede[] = [];
    for (const c of medlemmer) {
      const k = kjeder[kjeder.length - 1];
      const forrige = k?.medlemmer[k.medlemmer.length - 1];
      const bindes =
        !!forrige &&
        (() => {
          let opphold = false;
          for (let x = addDays(forrige.dato, 1); x < c.dato; x = addDays(x, 1)) {
            const iUnntak = (s?: string) => !!s && !!unntak.get(s)?.has(x);
            if (iUnntak(forrige.serie) || iUnntak(c.serie)) continue;
            if (rad.has(x) || !bro(x)) return false;
            opphold = true;
          }
          return !opphold || overOpphold(status, forrige, c, har, bro, g.uttrykkelig);
        })();
      if (bindes) k!.medlemmer.push(c);
      else kjeder.push({ medlemmer: [c], serier: [] });
    }
    for (const k of kjeder) k.serier = [...new Set(k.medlemmer.flatMap((c) => (c.serie ? [c.serie] : [])))].map((id) => serier.get(id)!);
    // En serie med registreringer i flere kjeder, eller med registreringer som ikke er medlemmer (en låst dag), røres ikke.
    const urort = new Set(celler.filter((c) => c.serie && periodeserier.has(c.serie) && !erMedlem(c)).map((c) => c.serie!));
    const sett = new Set<string>();
    for (const k of kjeder)
      for (const s of k.serier) {
        if (sett.has(s.id)) urort.add(s.id);
        sett.add(s.id);
      }
    for (const k of kjeder) {
      if (k.serier.some((s) => urort.has(s.id))) continue;
      const forste = k.medlemmer[0]!;
      const siste = k.medlemmer[k.medlemmer.length - 1]!;
      // Halen: serien i kjeden som fortsetter lengst forbi det som er skrevet (eller på ubestemt tid), beholder
      // delene der, også når den siste registreringen er en enkeltdag uten serie.
      const z = halen(k.serier, siste.dato);
      const hale = !!z;
      const slutt = z ? periodensSlutt(z.deler) : siste.dato;
      const berort =
        nabo(forste.dato, slutt) ||
        k.serier.some((s) => s.deler.some((d) => nabo(d.fra, delensSlutt(d))) || s.unntak.some((u) => nabo(u.dato, u.dato)));
      if (!berort) continue;
      if (!hale && forste.dato === siste.dato) {
        // Én dag er en vanlig registrering: serieperioden den var igjen av, tømmes.
        for (const s of k.serier) ut.tommes.push(s.id);
        if (k.serier.length) ut.losrives.push(forste.dato);
        continue;
      }
      // En serie på ubestemt tid står som den er og kan bare forlenges bakover (kontrakten §1.5): den beholdes, med
      // delene og unntakene fra sin første del.
      const apen = !!z && !periodensSlutt(z.deler);
      const zf = apen ? z!.deler[0]!.fra : undefined;
      const [beholdt, ...inn] = apen ? [z!, ...k.serier.filter((s) => s.id !== z!.id).sort(forstDel)] : [...k.serier].sort(forstDel);
      const start = zf && zf < forste.dato ? zf : forste.dato;
      const medlem = new Map(k.medlemmer.map((c) => [c.dato, c]));
      const dekket = (x: IsoDate) => {
        for (const s of k.serier) {
          const d = delenSomDekker(s.deler, x);
          if (d) return d;
        }
        return undefined;
      };
      const nesteMedlem = (x: IsoDate) => k.medlemmer.find((c) => c.dato > x)!;
      const forrigeMedlem = (x: IsoDate) => [...k.medlemmer].reverse().find((c) => c.dato < x)!;
      const innhold = (x: IsoDate): Serieinnhold => {
        const c = medlem.get(x);
        if (c) return seriensInnhold(c);
        const d = dekket(x);
        if (d) return seriensInnhold(d);
        const a = seriensInnhold(forrigeMedlem(x));
        return sammeInnhold(a, seriensInnhold(nesteMedlem(x))) ? a : { status };
      };
      let deler: Seriedel[];
      if (zf) {
        const foran = forste.dato < zf ? delerAv(forste.dato, addDays(zf, -1), innhold) : [];
        const sist = foran[foran.length - 1];
        const [h, ...resten] = z!.deler;
        deler =
          sist && h!.regel.frekvens === 'dag' && sammeInnhold(h!, sist)
            ? [...foran.slice(0, -1), normaldel(sist.fra, delensSlutt(h!), sist), ...resten]
            : [...foran, ...z!.deler];
      } else deler = delerAv(forste.dato, siste.dato, innhold);
      if (hale && !zf) {
        // Delene etter den siste registreringen står som de er (en ukentlig del beholder takten).
        const fortsatt = z!.deler.flatMap((d) => {
          const s = delensSlutt(d);
          if (s && s <= siste.dato) return [];
          const fra = d.fra > siste.dato ? d.fra : addDays(siste.dato, 1);
          const del = normaldel(fra, s, d);
          return [d.regel.frekvens === 'dag' ? del : { ...del, anker: d.anker, regel: d.regel }];
        });
        const sist = deler[deler.length - 1]!;
        const [h, ...resten] = fortsatt;
        if (h && h.regel.frekvens === 'dag' && sammeInnhold(h, sist)) deler = [...deler.slice(0, -1), normaldel(sist.fra, h.til, sist), ...resten];
        else deler = [...deler, ...fortsatt];
      }
      // Unntakene: de seriene i kjeden har innenfor perioden (den beholdte serien først), unntatt der en registrering med periodens status nå står.
      const iPerioden = (x: IsoDate) => x >= start && (!slutt || x <= slutt);
      const kjent = new Map<IsoDate, Pick<Serieunntak, 'dato' | 'art'>>();
      for (const s of [beholdt, ...inn]) for (const u of s?.unntak ?? []) if (iPerioden(u.dato) && !medlem.has(u.dato) && !kjent.has(u.dato)) kjent.set(u.dato, { dato: u.dato, art: u.art });
      // Tomme dager i perioden uten unntak (brodagene, og en dag en serie mangler), til dit seriene er skrevet og
      // foran en serie på ubestemt tid: de skrives (eller hoppes over der statusen ikke kan stå).
      const nye: IsoDate[] = [];
      const kjedensSerier = k.serier.map((s) => s.id);
      const skrevetTil = k.serier.length ? k.serier.map((s) => s.materialisertTil).sort()[0]! : siste.dato;
      const broTil = zf && zf <= siste.dato ? addDays(zf, -1) : siste.dato;
      for (let x = forste.dato; x <= broTil; x = addDays(x, 1)) {
        if (medlem.has(x) || kjent.has(x) || rad.has(x) || x > skrevetTil || utenFeste(x, kjedensSerier)) continue;
        const r = reglerFor(x);
        if (r.statuses.find((s) => s.id === status)?.present && dayKind(g.person, x, r) !== 'work') kjent.set(x, { dato: x, art: 'hoppet_over' });
        else nye.push(x);
      }
      const unntakene = [...kjent.values()].sort((a, b) => (a.dato < b.dato ? -1 : 1));
      const endret =
        !beholdt ||
        inn.length > 0 ||
        nye.length > 0 ||
        !sammeDeler(beholdt.deler, deler) ||
        k.medlemmer.some((c) => c.serie !== beholdt.id) ||
        beholdt.unntak.length !== unntakene.length ||
        beholdt.unntak.some((u) => !kjent.has(u.dato));
      if (!endret) continue;
      ut.perioder.push({
        status,
        serie: beholdt?.id ?? null,
        fra: start,
        ...(slutt ? { til: slutt } : {}),
        deler,
        unntak: unntakene,
        rader: k.medlemmer.map((c) => c.dato),
        nye,
        inn: inn.map((s) => s.id),
      });
      ut.tommes.push(...inn.map((s) => s.id));
    }
    // En serieperiode uten registreringer igjen, skrevet helt ut (alle dagene er unntak), tømmes.
    const brukt = new Set(g.celler.flatMap((c) => (c.serie ? [c.serie] : [])));
    for (const s of g.serier) {
      const slutt = periodensSlutt(s.deler);
      if (!periodeserier.has(s.id) || brukt.has(s.id) || !slutt || slutt > s.materialisertTil) continue;
      if (s.deler.some((d) => nabo(d.fra, delensSlutt(d)))) ut.tommes.push(s.id);
    }
  }
  return ut;
}
