import { addDays, diffDays, formatDateNo } from './dates.ts';
import { beskrivGjentakelse, nesteForekomst, sisteForekomst, type Gjentakelse } from './gjentakelse.ts';
import type { Endringsomfang } from './aktiviteter.ts';
import type { IsoDate, RuleSet, TimeRange } from './types.ts';

/**
 * Gjentakende medarbeiderstatuser (docs/personal-aktiviteter.md §2.3 og
 * §9.3–9.4). Forekomstene er vanlige registreringer i kalenderen med `series`.
 * En serie har én identitet og én revisjon, og innholdet som en ordnet liste
 * av deler: «Denne og alle fremtidige» lager en ny del, og hver kommando gir
 * serien hele den nye listen fra i dag. Serveren (`personal_lagre_statusserie`,
 * `personal_endre_statusserie`) avgjør alt på nytt og endrer aldri noe før i
 * dag.
 */

/**
 * Hvor langt frem forekomstene skrives: til og med i dag + så mange dager
 * (`personal.seriehorisont` i SQL, holdt lik av en prøve). Hvor langt de
 * faktisk står, gir `personal_seriedekning`.
 */
export const SERIEHORISONT_DAGER = 366;

export type Serieunntaksart = 'utelatt' | 'slettet' | 'endret' | 'hoppet_over';

export interface Serieunntak {
  dato: IsoDate;
  art: Serieunntaksart;
  /** Hvorfor datoen ble hoppet over eller utelatt, når det er kjent. */
  grunn?: string;
  /** `endret`: registreringen som står for seg på datoen, løsrevet fra serien (`statusserieunntak.oppforing`). */
  oppforing?: string;
}

/** Det hver forekomst får. */
export interface Serieinnhold {
  status: string;
  tid?: TimeRange;
  merknad?: string;
}

/** En del av serien: fra og med, eventuelt til og med, og regelen telt fra ankeret. */
export interface Seriedel extends Serieinnhold {
  fra: IsoDate;
  til?: IsoDate;
  /** Datoen regelen telles fra (takten og antallet); høyst `fra`. */
  anker: IsoDate;
  regel: Gjentakelse;
}

export interface Statusserie {
  id: string;
  medarbeider: string;
  revisjon: number;
  /** Den siste datoen serien kan gi; mangler når den ikke slutter. */
  siste?: IsoDate;
  /** I stigende rekkefølge, uten overlapp. */
  deler: Seriedel[];
  /** Fra i dag. */
  unntak: Serieunntak[];
}

/** En dato serien ikke kan få, med årsaken (svaret fra serveren før datoene er valgt bort). */
export interface Seriekonflikt {
  dato: IsoDate;
  grunn: string;
}

/**
 * Om statusen kan gjentas (§2.3): aktiv, ikke en bemannet oppgave (ingen
 * bemanning i oppsettet, ikke «én per dag» og ikke fremhevet). Som
 * `personal.kan_gjentas` på serveren.
 */
export function kanGjentas(rules: RuleSet, statusId: string): boolean {
  const def = rules.statuses.find((s) => s.id === statusId);
  if (!def || !def.active || def.uniquePerDay || def.highlighted) return false;
  return !rules.staffing.some((s) => s.statusId === statusId);
}

/** Innholdet uten tomme felt, i fast form. */
export function seriensInnhold(x: Serieinnhold): Serieinnhold {
  return { status: x.status, ...(x.tid ? { tid: { start: x.tid.start, end: x.tid.end } } : {}), ...(x.merknad ? { merknad: x.merknad } : {}) };
}

const stabil = (v: unknown): unknown =>
  Array.isArray(v) ? v.map(stabil) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => a.localeCompare(b)).map(([k, x]) => [k, stabil(x)])) : v;

/** Om to regler er den samme (uavhengig av rekkefølgen på feltene). */
export const sammeRegel = (a: Gjentakelse, b: Gjentakelse): boolean => JSON.stringify(stabil(a)) === JSON.stringify(stabil(b));

/** Delen som gjelder datoen, eller `undefined`. */
export const delPaa = (deler: readonly Seriedel[], dato: IsoDate): Seriedel | undefined =>
  deler.find((d) => d.fra <= dato && (!d.til || dato <= d.til));

/** Delen en endring fra `fra` bygger på: den som gjelder datoen, ellers den første etter, ellers den siste. */
export const delenFor = (deler: readonly Seriedel[], fra: IsoDate): Seriedel | undefined =>
  delPaa(deler, fra) ?? deler.find((d) => d.fra > fra) ?? deler[deler.length - 1];

/** Delene fra og med `fra`, den første klippet der (det en kommando sender). */
export const delerFra = (deler: readonly Seriedel[], fra: IsoDate): Seriedel[] =>
  deler.flatMap((d) => (d.til && d.til < fra ? [] : [{ ...d, fra: d.fra < fra ? fra : d.fra }]));

/**
 * Den første forekomsten serien har fra i dag: der «Hele gjentakelsen» begynner,
 * så en ny regel telles fra en dato som følger den gamle (eller i dag, når
 * serien ikke har flere).
 */
export const heleFra = (s: Pick<Statusserie, 'deler'>, iDag: IsoDate): IsoDate => {
  for (const d of delerFra(s.deler, iDag)) {
    const forste = nesteForekomst(d.anker, d.regel, d.fra, d.til);
    if (forste) return forste;
  }
  return iDag;
};

/**
 * Den første datoen fra i dag der serien faktisk har en forekomst: som
 * `heleFra`, men uten datoene i `unntak` (valgt bort, slettet, løsrevet eller
 * hoppet over), innenfor horisonten. `undefined` når serien ikke har flere.
 */
export function forsteForekomst(s: Pick<Statusserie, 'deler'> & { unntak: readonly { dato: IsoDate }[] }, iDag: IsoDate): IsoDate | undefined {
  const unntatt = new Set(s.unntak.map((u) => u.dato));
  const horisont = addDays(iDag, SERIEHORISONT_DAGER);
  for (const d of delerFra(s.deler, iDag)) {
    const til = d.til && d.til < horisont ? d.til : horisont;
    for (let x = nesteForekomst(d.anker, d.regel, d.fra, til); x; x = nesteForekomst(d.anker, d.regel, addDays(x, 1), til)) {
      if (!unntatt.has(x)) return x;
    }
  }
  return undefined;
}

/** Om serien har datoer i dag eller senere. */
export const erAktiv = (s: Pick<Statusserie, 'deler' | 'siste'>, iDag: IsoDate): boolean =>
  (!s.siste || s.siste >= iDag) && delerFra(s.deler, iDag).length > 0;

/**
 * Det en endring fra en forekomst setter (#752): bare feltene brukeren har
 * endret. Et felt som ikke er med, står som det er i hver del, så en endret
 * merknad alene ikke rører statusen eller klokkeslettet i en senere del;
 * `null` fjerner klokkeslettet (hele dagen) eller merknaden.
 */
export interface Serieendring {
  status?: string;
  tid?: TimeRange | null;
  merknad?: string | null;
}

/** Innholdet i en del med endringen. */
export function medEndring(d: Serieinnhold, e: Serieendring = {}): Serieinnhold {
  const tid = e.tid === undefined ? d.tid : e.tid;
  const merknad = e.merknad === undefined ? d.merknad : e.merknad;
  return seriensInnhold({ status: e.status ?? d.status, ...(tid ? { tid } : {}), ...(merknad ? { merknad } : {}) });
}

/**
 * Listen etter en endring fra og med `fra` («Denne og alle fremtidige», eller
 * «Hele gjentakelsen» med `fra` fra `heleFra`). Delene før står. Fra `fra` får hver
 * del endringen, og bare den: feltene som ikke endres, står i hver del. Uten
 * en regel beholder hver del fra datoen sin regel og sitt anker, så takten (annenhver uke, den
 * 15. hver måned), antallet som er igjen og en stoppdato står. En regel som
 * er valgt i feltet, gjelder resten av serien med innholdet delen hadde der
 * (og endringen), og slutter der regelen selv slutter: den erstatter også en
 * tidligere stoppdato, også når det er den samme regelen som før (da med det
 * samme ankeret, ellers telt fra `fra`). `null` stopper serien fra `fra`.
 */
export function endreFra(deler: readonly Seriedel[], fra: IsoDate, ny: { endring?: Serieendring; regel?: Gjentakelse } | null): Seriedel[] {
  const foer = deler.flatMap((d) => (d.fra >= fra ? [] : [{ ...d, til: d.til && d.til < fra ? d.til : addDays(fra, -1) }]));
  const grunn = delenFor(deler, fra);
  if (!ny || !grunn) return foer;
  if (!ny.regel) {
    return [
      ...foer,
      ...delerFra(deler, fra).map((d): Seriedel => ({ fra: d.fra, anker: d.anker, regel: d.regel, ...medEndring(d, ny.endring), ...(d.til ? { til: d.til } : {}) })),
    ];
  }
  // Et uttrykkelig valg av regelen delen alt har, beholder ankeret (takten og antallet), men ikke en stoppdato.
  const anker = sammeRegel(ny.regel, grunn.regel) ? grunn.anker : fra;
  return [...foer, { fra, anker, regel: ny.regel, ...medEndring(grunn, ny.endring) }];
}

/**
 * «Denne og alle fremtidige» eller «Hele gjentakelsen» fra forekomsten `dato`, slik
 * kommandoen sendes (#752): delene, unntakene og datoen valget nevner.
 *
 * - «Hele gjentakelsen» avgrenses fra den første planlagte datoen fra i dag
 *   (`heleFra`), så en sletting tar alt som kommer, også en dato som ble
 *   hoppet over og siden er blitt ledig; valget nevner den første datoen som
 *   faktisk har en forekomst (`forsteForekomst`).
 * - «Gjentas ikke» (`regel: null`) lar bare forekomsten stå: datoen, eller den
 *   første faktiske forekomsten for «Hele gjentakelsen», uten datoene før den som
 *   ble hoppet over. Feltene som ble endret sammen med den (en merknad som
 *   ble lagret da feltet ble forlatt), gjelder den datoen.
 * - Unntakene sendes uttrykkelig: de som står der delene fortsatt gjelder,
 *   står som de er (også det som ble hoppet over, så en sletting eller stopp
 *   ikke gir det tilbake). Bare der innholdet endres, vurderes det som ble
 *   hoppet over, på nytt, som ved enhver vanlig endring.
 */
export function serieendringFra(
  s: Pick<Statusserie, 'deler'> & { unntak: readonly Pick<Serieunntak, 'dato' | 'art'>[] },
  a: { omfang: 'fremtidige' | 'hele'; dato: IsoDate; iDag: IsoDate; handling: 'endre' | 'slette'; endring?: Serieendring; regel?: Gjentakelse | null },
): { deler: Seriedel[]; unntak: Pick<Serieunntak, 'dato' | 'art'>[]; fra: IsoDate } {
  const start = a.omfang === 'hele' ? heleFra(s, a.iDag) : a.dato;
  const fra = a.omfang === 'hele' ? (forsteForekomst(s, a.iDag) ?? start) : a.dato;
  const stopp = a.handling === 'endre' && a.regel === null;
  let deler: Seriedel[];
  if (a.handling === 'slette') deler = endreFra(s.deler, start, null);
  else if (stopp) {
    // Feltene som ble endret sammen med «Gjentas ikke», gjelder datoen som står.
    const endret = a.endring ? endreFra(s.deler, fra, { endring: a.endring }) : s.deler;
    const d = delPaa(endret, fra);
    deler = fra === start || !d ? endreFra(endret, addDays(fra, 1), null) : [...endreFra(endret, start, null), { ...d, fra, til: fra }];
  } else deler = endreFra(s.deler, start, { ...(a.endring ? { endring: a.endring } : {}), ...(a.regel ? { regel: a.regel } : {}) });
  const vurderesIgjen = (u: Pick<Serieunntak, 'dato' | 'art'>) => a.handling === 'endre' && !stopp && u.art === 'hoppet_over' && u.dato >= start;
  const unntak = s.unntak.filter((u) => delPaa(deler, u.dato) && !vurderesIgjen(u)).map(({ dato, art }) => ({ dato, art }));
  return { deler, unntak, fra };
}

/**
 * Regelen «Gjenta»-feltet viser for forekomsten `dato`: delens regel, telt
 * fra ankeret, med seriens stoppdato som slutt når serien stopper før regelen
 * selv gjør det (`stopperFor`), også for en regel med fast antall.
 * En annen regel enn denne er en ny regel (`endreFra`).
 */
export function gjeldendeRegel(s: Pick<Statusserie, 'deler'>, dato: IsoDate): { regel: Gjentakelse; anker: IsoDate } | undefined {
  const d = delenFor(s.deler, dato);
  if (!d) return undefined;
  const stopp = s.deler[s.deler.length - 1]?.til;
  const r = d.regel;
  return { regel: stopp && stopperFor(d.anker, r, stopp) ? { ...r, slutt: { type: 'dato', dato: stopp } } : r, anker: d.anker };
}

/**
 * Om serien stopper ved `til` før regelen selv slutter: etter «Gjentas ikke» eller en sletting av de senere
 * datoene, også når regelen har et fast antall (seks datoer stoppet etter tre slutter ved den tredje).
 */
function stopperFor(anker: IsoDate, regel: Gjentakelse, til: IsoDate): boolean {
  if (regel.slutt.type === 'aldri') return true;
  if (regel.slutt.type === 'dato') return regel.slutt.dato > til;
  return (sisteForekomst(anker, regel) ?? til) > til;
}

/**
 * Omfangene en endring av forekomsten `dato` kan gjelde (§9.3–9.4, #752), i
 * den rekkefølgen valget viser dem; «Bare denne dagen» først, som det trygge valget.
 * Ingen serieendring før i dag, og ingen når den nye statusen ikke kan gjentas
 * (en vakt): da gjelder endringen bare denne datoen. En ny regel gjelder aldri
 * bare én dato. På den første forekomsten fra i dag er «Denne og alle
 * fremtidige» det samme som «Hele gjentakelsen», så bare det siste står.
 * `kanGjentas` er usann bare når statusen endres til en som ikke kan gjentas;
 * en sletting kan alltid gjelde serien.
 */
export function statusomfang(a: { dato: IsoDate; iDag: IsoDate; forste: IsoDate; regel?: boolean; kanGjentas?: boolean }): Endringsomfang[] {
  if (a.dato < a.iDag || a.kanGjentas === false) return a.regel ? [] : ['bare_denne'];
  const serie: Endringsomfang[] = a.dato <= a.forste ? ['hele'] : ['fremtidige', 'hele'];
  return a.regel ? serie : ['bare_denne', ...serie];
}

/**
 * Regelen og ankeret når alle forekomstene flyttes `n` dager (#945), eller
 * `null` når det ikke kan uttrykkes med en regel. Ankeret blir den første
 * forekomsten flyttet like langt, så takten og antallet telles som før; en
 * stoppdato flyttes like langt, og ukedagene i en ukentlig regel følger med.
 * En ukentlig regel med lengre takt enn hver uke der bare noen av dagene går
 * over i en annen uke, ville gitt andre uker, og kan ikke flyttes slik. Det
 * kan heller ikke en månedlig eller årlig regel: månedene er ulike lange, så
 * forekomstene ville flyttet ulikt (31.01, 31.03 … én dag frem er ikke 01.02,
 * 01.03 …).
 */
export function forskyvRegel(anker: IsoDate, regel: Gjentakelse, n: number): { anker: IsoDate; regel: Gjentakelse } | null {
  if (regel.frekvens === 'maned' || regel.frekvens === 'ar') return null;
  const forste = nesteForekomst(anker, regel, anker) ?? anker;
  const slutt = regel.slutt.type === 'dato' ? { type: 'dato' as const, dato: addDays(regel.slutt.dato, n) } : regel.slutt;
  if (regel.frekvens !== 'uke' || !regel.ukedager?.length) return { anker: addDays(forste, n), regel: { ...regel, slutt } };
  const uker = regel.ukedager.map((u) => Math.floor((u - 1 + n) / 7));
  if (regel.intervall > 1 && uker.some((u) => u !== uker[0])) return null;
  const ukedager = [...new Set(regel.ukedager.map((u) => ((((u - 1 + n) % 7) + 7) % 7) + 1))].sort((a, b) => a - b);
  return { anker: addDays(forste, n), regel: { ...regel, ukedager, slutt } };
}

/** Har serien en forekomst (som ikke er et unntak) fra og med `fra` til og med `til`? */
function harForekomst(s: Pick<Statusserie, 'deler'> & { unntak: readonly { dato: IsoDate }[] }, fra: IsoDate, til: IsoDate): boolean {
  const unntatt = new Set(s.unntak.map((u) => u.dato));
  for (const d of s.deler) {
    const a = d.fra > fra ? d.fra : fra;
    const b = d.til && d.til < til ? d.til : til;
    for (let x = a <= b ? nesteForekomst(d.anker, d.regel, a, b) : null; x; x = nesteForekomst(d.anker, d.regel, addDays(x, 1), b)) {
      if (!unntatt.has(x)) return true;
    }
  }
  return false;
}

/**
 * «Denne og alle fremtidige» eller «Hele gjentakelsen» flyttet fra forekomsten
 * `dato` til `til` (#945): forekomstene fra der (fra den første fra i dag for
 * «Hele gjentakelsen») flyttes like mange dager, og det før står. Hver del
 * beholder regelen og innholdet (`forskyvRegel`), og en forekomst som er
 * slettet eller løsrevet (den står for seg der den står), følger med som et
 * slettet unntak, så den ikke kommer tilbake. Det som ble valgt bort eller
 * hoppet over, vurderes på nytt på de nye datoene. `null` når det ikke går:
 * de flyttede datoene ville begynt før i dag, serien har forekomster mellom
 * den nye og den gamle starten (de ville byttet plass), eller en regel kan
 * ikke flyttes.
 */
export function forskyvSerie(
  s: Pick<Statusserie, 'deler'> & { unntak: readonly Pick<Serieunntak, 'dato' | 'art'>[] },
  a: { omfang: 'fremtidige' | 'hele'; dato: IsoDate; til: IsoDate; iDag: IsoDate },
): { deler: Seriedel[]; unntak: Pick<Serieunntak, 'dato' | 'art'>[]; fra: IsoDate; dager: number } | null {
  const n = diffDays(a.dato, a.til);
  const start = a.omfang === 'hele' ? heleFra(s, a.iDag) : a.dato;
  const nyStart = addDays(start, n);
  if (n === 0 || nyStart < a.iDag) return null;
  if (n < 0 && harForekomst(s, nyStart, addDays(start, -1))) return null;
  const flyttet: Seriedel[] = [];
  for (const d of delerFra(s.deler, start)) {
    const r = forskyvRegel(d.anker, d.regel, n);
    if (!r) return null;
    flyttet.push({ ...d, fra: addDays(d.fra, n), ...(d.til ? { til: addDays(d.til, n) } : {}), anker: r.anker, regel: r.regel });
  }
  const deler = [...endreFra(s.deler, n < 0 ? nyStart : start, null), ...flyttet];
  const unntak = [
    ...s.unntak.filter((u) => u.dato < (n < 0 ? nyStart : start)),
    ...s.unntak.filter((u) => u.dato >= start && (u.art === 'slettet' || u.art === 'endret')).map((u) => ({ dato: addDays(u.dato, n), art: 'slettet' as const })),
  ]
    .filter((u) => delPaa(deler, u.dato))
    .map(({ dato, art }) => ({ dato, art }));
  const fra = a.omfang === 'hele' ? (forsteForekomst({ deler: s.deler, unntak: s.unntak }, a.iDag) ?? start) : a.dato;
  return { deler, unntak, fra, dager: n };
}

/**
 * Omfangene en flytting av forekomsten `dato` til `til` kan gjelde (#945): som
 * for en endring (`statusomfang`), men «Denne og alle fremtidige» og «Hele
 * serien» bare der serien kan flyttes like langt (`forskyvSerie`). Til en dato
 * før i dag flyttes bare denne.
 */
export function flytteomfang(s: Pick<Statusserie, 'deler'> & { unntak: readonly Pick<Serieunntak, 'dato' | 'art'>[] }, a: { dato: IsoDate; til: IsoDate; iDag: IsoDate }): Endringsomfang[] {
  const forste = forsteForekomst(s, a.iDag) ?? heleFra(s, a.iDag);
  return statusomfang({ dato: a.dato, iDag: a.iDag, forste }).filter((o) => o === 'bare_denne' || (a.til >= a.iDag && !!forskyvSerie(s, { omfang: o, dato: a.dato, til: a.til, iDag: a.iDag })));
}

/** En ny serie fra `start` (den første delen). */
export const nySerie = (start: IsoDate, innhold: Serieinnhold, regel: Gjentakelse): Seriedel[] => [{ fra: start, anker: start, regel, ...seriensInnhold(innhold) }];

/** Regelen slik brukeren leser den, for delen som gjelder fra `dato` (eller den neste). */
export function beskrivSerie(s: Pick<Statusserie, 'deler'>, dato: IsoDate): string {
  const d = delenFor(s.deler, dato);
  if (!d) return 'Gjentas ikke lenger';
  // Stoppet før regelen selv slutter: takten og den faktiske siste datoen, ikke antallet eller den opprinnelige slutten.
  return d.til && stopperFor(d.anker, d.regel, d.til)
    ? `${beskrivGjentakelse(d.anker, { ...d.regel, slutt: { type: 'aldri' } })}, til og med ${formatDateNo(d.til)}`
    : beskrivGjentakelse(d.anker, d.regel);
}

export const SERIEMELDING = {
  start: 'En gjentakelse kan bare begynne i dag eller senere.',
  bemannet: 'Vakter og andre bemannede oppgaver kan ikke gjentas.',
} as const;
