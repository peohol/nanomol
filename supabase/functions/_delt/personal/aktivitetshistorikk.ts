import { erSegmentdato, iMalgruppen, segmentetsFra, type Aktivitetsserie, type Aktivitetsunntak, type Endringsomfang, type Malgruppe } from './aktiviteter.ts';
import { addDays } from './dates.ts';
import { sisteForekomst } from './gjentakelse.ts';
import { innenGrupperingstiden, samleHendelser, sammenlignKl, type Samlet } from './historikk.ts';
import type { IsoDate } from './types.ts';

/**
 * Historikken og gjenopprettingen for de felles aktivitetene (#957 del 2,
 * docs/personal-aktiviteter.md §15).
 *
 * Aktivitetsloggen (`personal.aktivitetslogg`) har hele aktiviteten før og
 * etter hver kommando, og `personal_aktivitetslogg` gir den til eieren og den
 * lokale administratoren (eieren av en del ser bare sine deler). Ingenting
 * nytt loggføres. Her gjøres føringene om til det brukeren skal se og kunne
 * gjenopprette, med de samme prinsippene som for registreringene i kalenderen
 * (`historikk.ts`):
 *
 * - En **versjon** er aktiviteten slik den sto etter en føring; den eldste er
 *   slik den sto før den første føringen som er oppbevart.
 * - **Hendelsene** er versjonene slik historikken viser dem: endringer av den
 *   samme personen slås sammen til det har gått to minutter uten nye.
 *   Gjenopprettinger og overføringer av eierskap står alltid for seg.
 * - **Gjenopprettingen** er en ny kommando i databasen
 *   (`personal_gjenopprett_aktivitetsversjon`, eller for én forekomst
 *   `personal_gjenopprett_aktivitetsforekomst`). Her regnes bare hvilke omfang
 *   som gir mening, og hva som hindrer en gjenoppretting som databasen
 *   uansett avviser (et eierskap som er endret siden).
 *
 * - **Den samlede oversikten** («Endringshistorikk» i kalenderen) viser de
 *   samme hendelsene for alle aktivitetene i et tidsrom
 *   (`personal_aktivitetsendringer`), med datoene og målgruppene hver endring
 *   gjelder, så filtrene der virker for aktivitetene som for statusene.
 *
 * Ren TypeScript, den samme i forhåndsvisningen og i testene.
 */

/** Aktiviteten slik en føring har den: radene i roten (segmentene og forekomstene som står for seg selv). */
export type Aktivitetsbilde = Aktivitetsserie[];

export type Aktivitetshandling = 'opprettet' | 'endret' | 'slettet' | 'gjenopprettet' | 'overfort' | 'angret';

/** Merket på en føring som var en gjenoppretting av en tidligere versjon (`personal.aktivitetsgjenopprettinger`). */
export interface Gjenopprettingsmerke {
  /** Føringen versjonen står i. */
  versjon: number;
  /** Versjonen er slik aktiviteten sto rett før føringen. */
  foer?: true;
  omfang: 'hele' | 'bare_denne';
}

/** En føring slik `personal_aktivitetslogg` gir den. */
export interface Aktivitetsloggrad {
  id: number;
  tid: string;
  handling: Aktivitetshandling;
  omfang: Endringsomfang | null;
  dato: IsoDate | null;
  /** Kontoen som gjorde endringen, med navnet og medarbeideren kontoen er i fagmiljøet. */
  aktor: { id: string; navn?: string; medarbeider?: string } | null;
  foer: Aktivitetsbilde | null;
  etter: Aktivitetsbilde | null;
  gjenoppretting?: Gjenopprettingsmerke;
}

/** Aktiviteten etter en føring, eller (`foer`) rett før den eldste føringen som er oppbevart. */
export interface Aktivitetsversjon {
  /** Føringen versjonen leses av i databasen, og om det er tilstanden før den. */
  logg: number;
  foer: boolean;
  /** Radene; tom når aktiviteten ikke fantes (før den ble opprettet, eller etter at den ble slettet). */
  bilde: Aktivitetsbilde;
  /** Føringen som ga versjonen; den eldste versjonen har ingen. */
  rad?: Aktivitetsloggrad;
}

export type Aktivitetshendelse = Samlet<Aktivitetsversjon>;

// --- Sammenligningen ----------------------------------------------------------------------------

const unntaksinnhold = (u: Aktivitetsunntak) => ({ ...u, kategori: u.kategori?.nokkel ?? null });

/** Innholdet i en rad, uten det som ikke er innhold (som `personal.radinnhold`): revisjonen, tidspunktet og navnene. */
function radinnhold(s: Aktivitetsserie): unknown {
  const { revisjon: _r, endret_kl: _e, grense: _g, ...rest } = s as Aktivitetsserie & { grense?: unknown };
  return {
    ...rest,
    kategori: s.kategori.nokkel,
    eier: s.eier ? { id: s.eier.id, som: s.eier.som ?? null } : null,
    opprettet_av: s.opprettet_av?.id ?? null,
    unntak: [...s.unntak].sort((a, b) => (a.dato < b.dato ? -1 : 1)).map(unntaksinnhold),
  };
}

/** En stabil tekst for innholdet, uavhengig av rekkefølgen på nøklene. */
function stabil(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(stabil).join(',')}]`;
  if (v && typeof v === 'object')
    return `{${Object.entries(v as Record<string, unknown>)
      .filter(([, x]) => x !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : 1))
      .map(([k, x]) => `${JSON.stringify(k)}:${stabil(x)}`)
      .join(',')}}`;
  return JSON.stringify(v ?? null);
}

/** Har de to radene det samme innholdet? */
export const sammeRad = (a: Aktivitetsserie | undefined, b: Aktivitetsserie | undefined): boolean => (!a || !b ? a === b : stabil(radinnhold(a)) === stabil(radinnhold(b)));

/** Radene som er ulike i to bilder (lagt til, fjernet eller endret), som `personal.ulike_aktivitetsrader`. */
export function ulikeRader(a: Aktivitetsbilde, b: Aktivitetsbilde): string[] {
  const x = new Map(a.map((s) => [s.id, s] as const));
  const y = new Map(b.map((s) => [s.id, s] as const));
  return [...new Set([...x.keys(), ...y.keys()])].filter((id) => !sammeRad(x.get(id), y.get(id))).sort();
}

/** Er aktiviteten den samme i de to bildene? */
export const sammeBilde = (a: Aktivitetsbilde, b: Aktivitetsbilde): boolean => ulikeRader(a, b).length === 0;

// --- Versjonene og hendelsene -------------------------------------------------------------------

/** Versjonene av aktiviteten, nyest først; den første er slik den står nå, den siste slik den sto før loggen begynte. */
export function aktivitetsversjoner(rader: readonly Aktivitetsloggrad[]): Aktivitetsversjon[] {
  const sortert = [...rader].sort((a, b) => a.id - b.id);
  const forste = sortert[0];
  if (!forste) return [];
  const ut: Aktivitetsversjon[] = sortert.map((rad) => ({ logg: rad.id, foer: false, bilde: rad.etter ?? [], rad })).reverse();
  ut.push({ logg: forste.id, foer: true, bilde: forste.foer ?? [] });
  return ut;
}

/** En føring som alltid står for seg i historikken: en gjenoppretting av en versjon, eller en overføring av eierskapet. */
export const staarForSeg = (rad: Pick<Aktivitetsloggrad, 'handling' | 'gjenoppretting'>): boolean => !!rad.gjenoppretting || rad.handling === 'overfort';

/** Hendelsene historikken viser, nyest først (#957 §2 og §8). */
export const aktivitetshendelser = (versjoner: readonly Aktivitetsversjon[]): Aktivitetshendelse[] =>
  samleHendelser(
    versjoner,
    (a, b) => !!a.rad && !!b.rad && !staarForSeg(a.rad) && !staarForSeg(b.rad) && !!a.rad.aktor && a.rad.aktor.id === b.rad.aktor?.id && innenGrupperingstiden(a.rad.tid, b.rad.tid),
    (a, b) => sammeBilde(a.bilde, b.bilde),
  );

// --- Gjenopprettingen ---------------------------------------------------------------------------

/** Det en forekomst var i en versjon: den fulgte serien, var slettet, eller var endret for seg. */
export type Forekomsttilstand = 'folger' | 'slettet' | 'endret';

/** En forekomst som er ulik nå og i versjonen, og som kan settes tilbake for seg. */
export interface Forekomstendring {
  /** Raden forekomsten hører til nå (kommandoen gjelder den). */
  serie: string;
  /** Den opprinnelige datoen i serien. */
  dato: IsoDate;
  da: Forekomsttilstand;
  naa: Forekomsttilstand;
  /** Unntaket i versjonen, når forekomsten var endret for seg. */
  unntak?: Aktivitetsunntak;
}

const tilstand = (u: Aktivitetsunntak | undefined): Forekomsttilstand | 'utlost' => (!u ? 'folger' : u.art);

/** Dagene en rad kan ha forekomster (som `personal.radens_dager`). */
function radensDager(s: Aktivitetsserie): { fra: IsoDate; til: IsoDate } {
  return { fra: segmentetsFra(s), til: s.regel ? (s.slutt ?? '2099-12-31') : addDays(s.start, s.dager - 1) };
}

/**
 * Forekomstene som er ulike nå og i versjonen, i radene som finnes begge steder som en gjentakelse: slettet, endret
 * for seg eller tilbake i serien. Datoen må være en forekomst etter regelen raden har nå (kommandoene gjelder den)
 * og etter den raden hadde i versjonen: er regelen endret imellom, fantes ikke forekomsten da, og det er ingenting
 * å sette den tilbake til (#957 §11). En identitet som er brukt opp (`utlost`), kan heller ikke settes tilbake.
 */
export function forekomstendringer(versjon: Aktivitetsbilde, naa: Aktivitetsbilde): Forekomstendring[] {
  const ut: Forekomstendring[] = [];
  for (const n of naa) {
    const v = versjon.find((x) => x.id === n.id);
    if (!v || !n.regel || !v.regel || n.opprinnelig || v.opprinnelig) continue;
    const da = new Map(v.unntak.map((u) => [u.dato, u] as const));
    const na = new Map(n.unntak.map((u) => [u.dato, u] as const));
    for (const dato of [...new Set([...da.keys(), ...na.keys()])].sort()) {
      const [a, b] = [da.get(dato), na.get(dato)];
      if (tilstand(a) === 'utlost' || tilstand(b) === 'utlost') continue;
      if (stabil(a ? unntaksinnhold(a) : null) === stabil(b ? unntaksinnhold(b) : null)) continue;
      if (!erSegmentdato(n, dato) || !erSegmentdato(v, dato)) continue;
      ut.push({ serie: n.id, dato, da: tilstand(a) as Forekomsttilstand, naa: tilstand(b) as Forekomsttilstand, ...(a?.art === 'endret' ? { unntak: a } : {}) });
    }
  }
  return ut;
}

/** Er forskjellen mellom versjonen og nå bare forekomster (radene er ellers like)? */
function bareForekomster(versjon: Aktivitetsbilde, naa: Aktivitetsbilde): boolean {
  const uten = (b: Aktivitetsbilde): Aktivitetsbilde => b.map((s) => ({ ...s, unntak: s.unntak.filter((u) => u.art === 'utlost') }));
  return sammeBilde(uten(versjon), uten(naa));
}

/** Det en gjenoppretting av versjonen kan være, mot aktiviteten slik den står nå. */
export interface Aktivitetsgjenoppretting {
  /** Hele aktiviteten kan settes tilbake: versjonen er ulik det som står, og noe av det som skiller, fantes i den. */
  hele: boolean;
  /** Forekomstene som kan settes tilbake hver for seg. */
  forekomster: Forekomstendring[];
  /**
   * Hvorfor hele aktiviteten ikke kan settes tilbake, når det er kjent her: eierskapet er endret etter versjonen
   * (en gjenoppretting endrer aldri eierskapet). Databasen kontrollerer det samme.
   */
  hindring?: 'eierskap';
  /** Aktiviteten finnes ikke nå: versjonen gjenoppretter en slettet aktivitet. */
  slettet: boolean;
}

const eierident = (s: Aktivitetsserie): string => (s.eier ? `${s.eier.id}:${s.eier.som ?? ''}` : '');

/**
 * Omfangene som gir mening for versjonen (#957 §7 og §8): hele aktiviteten når noe annet enn én forekomst skiller,
 * og hver forekomst som er ulik. Skiller bare én forekomst, er det den som gjenopprettes, og det spørres ikke.
 */
export function aktivitetsgjenoppretting(versjon: Aktivitetsbilde, naa: Aktivitetsbilde): Aktivitetsgjenoppretting {
  const ulike = ulikeRader(versjon, naa);
  const forekomster = forekomstendringer(versjon, naa);
  const slettet = naa.length === 0 && versjon.length > 0;
  if (ulike.length === 0) return { hele: false, forekomster: [], slettet };
  const bytte = versjon.some(
    (v) => ulike.includes(v.id) && naa.some((n) => radensDager(v).fra <= radensDager(n).til && radensDager(n).fra <= radensDager(v).til && eierident(v) !== eierident(n)),
  );
  // En versjon der aktiviteten ikke fantes, er en sletting, ikke en gjenoppretting (databasen avviser den).
  const finnes = ulike.some((id) => versjon.some((v) => v.id === id));
  const hele = finnes && !(forekomster.length === 1 && bareForekomster(versjon, naa));
  return { hele: hele && !bytte, forekomster, slettet, ...(hele && bytte ? { hindring: 'eierskap' as const } : {}) };
}

/** Statusen aktiviteten gir dem den gjelder, når noen av radene gjør det (§12.3). */
export const statusFraBilde = (b: Aktivitetsbilde): string | null => b.map((s) => s.malgruppe.status).find((x): x is string => !!x) ?? null;

// --- Den samlede oversikten ---------------------------------------------------------------------

/** En føring fra `personal_aktivitetsendringer`: med roten, så føringene for flere aktiviteter holdes fra hverandre. */
export interface Aktivitetsendring extends Aktivitetsloggrad {
  rot: string;
}

/** Datoer i kalenderen, begge med. Uten `til`: ingen siste dag (en serie uten slutt). */
export interface Datospenn {
  fra: IsoDate;
  til: IsoDate | null;
}

/** Det en endring av en aktivitet gjelder: datoene, og målgruppene aktiviteten hadde eller fikk der. */
export interface Endringsomrade {
  spenn: Datospenn[];
  malgrupper: Malgruppe[];
}

const dagene = (fra: IsoDate, dager: number): Datospenn => ({ fra, til: addDays(fra, dager - 1) });

/** Der en forekomst som er endret for seg, står (den kan være flyttet). */
const flyttet = (s: Aktivitetsserie, u: Aktivitetsunntak | undefined): Datospenn[] => (u?.art === 'endret' && u.ny_dato ? [dagene(u.ny_dato, u.dager ?? s.dager)] : []);

/** Forekomsten med den opprinnelige datoen: der den står i serien, og der den står når den er endret for seg. */
function forekomstomrade(s: Aktivitetsserie, dato: IsoDate, u: Aktivitetsunntak | undefined): Endringsomrade {
  return { spenn: [dagene(dato, s.dager), ...flyttet(s, u)], malgrupper: [(u?.art === 'endret' ? u.malgruppe : null) ?? s.malgruppe] };
}

/**
 * Den siste datoen raden har en forekomst: der regelen slutter, eller den siste til og med dagen raden gjelder til
 * (uten noen forekomst før den, dagen selv). `null` for en serie uten slutt.
 */
function sisteForekomstdato(s: Aktivitetsserie): IsoDate | null {
  if (!s.regel) return s.start;
  return s.slutt ? (sisteForekomst(s.start, s.regel, s.slutt) ?? s.slutt) : sisteForekomst(s.start, s.regel);
}

/** Hele raden: fra den første dagen til den siste, og forekomstene som er flyttet ut av den. */
function radomrade(s: Aktivitetsserie): Endringsomrade {
  const siste = sisteForekomstdato(s);
  return {
    spenn: [{ fra: segmentetsFra(s), til: siste ? addDays(siste, s.dager - 1) : null }, ...s.unntak.flatMap((u) => flyttet(s, u))],
    malgrupper: [s.malgruppe, ...s.unntak.flatMap((u) => (u.art === 'endret' && u.malgruppe ? [u.malgruppe] : []))],
  };
}

/**
 * Det en endring fra `foer` til `etter` gjelder i kalenderen (#957 §4). For en rad der bare forekomster er endret,
 * er det de forekomstene, der de sto og der de står; ellers hele raden slik den var og slik den ble.
 */
export function endringsomrade(foer: Aktivitetsbilde, etter: Aktivitetsbilde): Endringsomrade {
  const deler: Endringsomrade[] = [];
  const uten = (s: Aktivitetsserie): Aktivitetsserie => ({ ...s, unntak: [] });
  for (const id of ulikeRader(foer, etter)) {
    const [a, b] = [foer.find((s) => s.id === id), etter.find((s) => s.id === id)];
    if (a && b && sammeRad(uten(a), uten(b))) {
      const [da, na] = [new Map(a.unntak.map((u) => [u.dato, u] as const)), new Map(b.unntak.map((u) => [u.dato, u] as const))];
      for (const dato of new Set([...da.keys(), ...na.keys()])) {
        const [x, y] = [da.get(dato), na.get(dato)];
        if (stabil(x ? unntaksinnhold(x) : null) !== stabil(y ? unntaksinnhold(y) : null)) deler.push(forekomstomrade(a, dato, x), forekomstomrade(b, dato, y));
      }
    } else deler.push(...[a, b].flatMap((s) => (s ? [radomrade(s)] : [])));
  }
  return { spenn: deler.flatMap((d) => d.spenn), malgrupper: deler.flatMap((d) => d.malgrupper) };
}

/** Har noen av tidsrommene en dag fra og med `fra` til og med `til`? Uten en grense gjelder den ikke. */
export const iTidsrommet = (spenn: readonly Datospenn[], fra?: IsoDate | null, til?: IsoDate | null): boolean =>
  spenn.some((s) => (!til || s.fra <= til) && (!fra || s.til === null || s.til >= fra));

/** Fra den første dagen til den siste i tidsrommene; uten `til` når ett av dem ikke har en siste dag. */
export function samletSpenn(spenn: readonly Datospenn[]): Datospenn | null {
  if (!spenn.length) return null;
  const fra = spenn.reduce((m, s) => (s.fra < m ? s.fra : m), spenn[0]!.fra);
  const til = spenn.some((s) => s.til === null) ? null : spenn.reduce((m, s) => (s.til! > m ? s.til! : m), spenn[0]!.til!);
  return { fra, til };
}

/** Gjelder endringen medarbeideren, med stillingen hen har nå (#957 §4, filteret på medarbeider)? */
export const gjelderMedarbeider = (o: Pick<Endringsomrade, 'malgrupper'>, medarbeider: string, stilling: string | null): boolean =>
  o.malgrupper.some((m) => iMalgruppen(m, medarbeider, stilling));

/** En hendelse for en aktivitet i den samlede endringshistorikken. */
export interface Aktivitetsoversiktshendelse {
  nokkel: string;
  rot: string;
  hendelse: Aktivitetshendelse;
  /** Versjonene av aktiviteten i det som er hentet, nyest først (hendelsen er regnet av dem). */
  versjoner: Aktivitetsversjon[];
  /** Den siste føringen i hendelsen, og den første når flere er slått sammen. */
  kl: string;
  forsteKl: string;
  omrade: Endringsomrade;
}

/**
 * Hendelsene i den samlede oversikten, nyest først, av føringene fra `personal_aktivitetsendringer` (flere sider
 * av ett søk går sammen: en føring telles én gang). Per aktivitet de samme hendelsene som historikken for den viser,
 * så endringer gjort rett etter hverandre av den samme personen er én. En hendelse som ender der den begynte, er
 * ikke med.
 */
export function aktivitetsoversikt(rader: readonly Aktivitetsendring[]): Aktivitetsoversiktshendelse[] {
  const per = new Map<string, Map<number, Aktivitetsendring>>();
  for (const r of rader) per.set(r.rot, (per.get(r.rot) ?? new Map<number, Aktivitetsendring>()).set(r.id, r));
  const ut: Aktivitetsoversiktshendelse[] = [];
  for (const [rot, foringer] of per) {
    const versjoner = aktivitetsversjoner([...foringer.values()]);
    for (const hendelse of aktivitetshendelser(versjoner)) {
      const [forste, siste] = [hendelse.ledd[0]?.rad, hendelse.etter.rad];
      if (hendelse.uendret || !forste || !siste) continue;
      ut.push({ nokkel: `aktivitet|${rot}|${forste.id}`, rot, hendelse, versjoner, kl: siste.tid, forsteKl: forste.tid, omrade: endringsomrade(hendelse.foer.bilde, hendelse.etter.bilde) });
    }
  }
  return ut.sort((a, b) => sammenlignKl(b.kl, a.kl));
}
