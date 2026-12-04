import { addDays, formatDateNo } from './dates.ts';
import { beskrivGjentakelse, forekomster, GJENTAKELSE, type Gjentakelse } from './gjentakelse.ts';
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
 * Den første forekomsten serien har fra i dag: der «Hele serien» begynner,
 * så en ny regel telles fra en dato som følger den gamle (eller i dag, når
 * serien ikke har flere).
 */
export const heleFra = (s: Pick<Statusserie, 'deler'>, iDag: IsoDate): IsoDate => {
  for (const d of delerFra(s.deler, iDag)) {
    const grense = addDays(d.fra, GJENTAKELSE.vindu - 1);
    const forste = forekomster(d.anker, d.regel, d.fra, d.til && d.til < grense ? d.til : grense)[0];
    if (forste) return forste;
  }
  return iDag;
};

/** Om serien har datoer i dag eller senere. */
export const erAktiv = (s: Pick<Statusserie, 'deler' | 'siste'>, iDag: IsoDate): boolean =>
  (!s.siste || s.siste >= iDag) && delerFra(s.deler, iDag).length > 0;

/**
 * Listen etter en endring fra og med `fra` («Denne og alle fremtidige», eller
 * «Hele serien» med `fra` fra `heleFra`). Delene før står. Fra `fra` gjelder
 * det nye innholdet for resten av serien, også der en senere del hadde et
 * annet. Uten en ny regel (eller med den samme som delen endringen bygger
 * på) beholder hver del fra datoen sin regel og sitt anker, så takten
 * (annenhver uke, den 15. hver måned) og antallet som er igjen, står; en ny
 * regel telles fra `fra` og gjelder resten av serien. Var serien stoppet ved
 * en dato, stopper den der fortsatt. `null` stopper serien fra `fra`.
 */
export function endreFra(deler: readonly Seriedel[], fra: IsoDate, ny: { innhold: Serieinnhold; regel?: Gjentakelse } | null): Seriedel[] {
  const foer = deler.flatMap((d) => (d.fra >= fra ? [] : [{ ...d, til: d.til && d.til < fra ? d.til : addDays(fra, -1) }]));
  const grunn = delenFor(deler, fra);
  if (!ny || !grunn) return foer;
  const innhold = seriensInnhold(ny.innhold);
  if (!ny.regel || sammeRegel(ny.regel, grunn.regel)) {
    return [...foer, ...delerFra(deler, fra).map((d): Seriedel => ({ fra: d.fra, anker: d.anker, regel: d.regel, ...innhold, ...(d.til ? { til: d.til } : {}) }))];
  }
  const slutt = deler[deler.length - 1]?.til;
  return [...foer, { fra, anker: fra, regel: ny.regel, ...innhold, ...(slutt && slutt >= fra ? { til: slutt } : {}) }];
}

/** En ny serie fra `start` (den første delen). */
export const nySerie = (start: IsoDate, innhold: Serieinnhold, regel: Gjentakelse): Seriedel[] => [{ fra: start, anker: start, regel, ...seriensInnhold(innhold) }];

/** Regelen slik brukeren leser den, for delen som gjelder fra `dato` (eller den neste). */
export function beskrivSerie(s: Pick<Statusserie, 'deler'>, dato: IsoDate): string {
  const d = delenFor(s.deler, dato);
  if (!d) return 'Gjentas ikke lenger';
  const tekst = beskrivGjentakelse(d.anker, d.regel);
  return d.til && (d.regel.slutt.type === 'aldri' || (d.regel.slutt.type === 'dato' && d.regel.slutt.dato > d.til))
    ? `${tekst}, til og med ${formatDateNo(d.til)}`
    : tekst;
}

export const SERIEMELDING = {
  start: 'En gjentakelse kan bare begynne i dag eller senere.',
  bemannet: 'Vakter og andre bemannede oppgaver kan ikke gjentas.',
} as const;
