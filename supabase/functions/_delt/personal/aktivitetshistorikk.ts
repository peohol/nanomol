import { segmentetsFra, type Aktivitetsserie, type Aktivitetsunntak, type Endringsomfang } from './aktiviteter.ts';
import { addDays } from './dates.ts';
import { innenGrupperingstiden, samleHendelser, type Samlet } from './historikk.ts';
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
  aktor: { id: string; navn?: string } | null;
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
 * Forekomstene som er ulike nå og i versjonen, i radene som finnes begge steder med den samme gjentakelsen:
 * slettet, endret for seg eller tilbake i serien. En identitet som er brukt opp (`utlost`), kan ikke settes tilbake.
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
      // Datoen må høre til raden slik den står nå: kommandoene gjelder den.
      const dager = radensDager(n);
      if (dato < dager.fra || dato > dager.til) continue;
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
