import { addDays, isIsoDate } from './dates.ts';
import { erForekomst, forekomster, gjentakelsesfeil, GJENTAKELSE, type Gjentakelse } from './gjentakelse.ts';
import { lignerFodselsnummer } from './privacy.ts';
import type { IsoDate } from './types.ts';

/**
 * Felles aktiviteter i personalkalenderen (docs/personal-aktiviteter.md §3 og
 * §9.5): møter, sosiale aktiviteter, påminnelser og informasjon for et
 * fellesskap (et fagmiljø nå, en gruppe senere) og en målgruppe.
 *
 * Serveren (`*_personal_aktiviteter.sql`) har de samme kontrollene og de samme
 * meldingene som her (en test holder dem like), og avgjør alt på nytt. En felles
 * aktivitet er ikke en medarbeiderstatus, men den kan gi dem den gjelder en
 * status de dagene den varer (`status` i målgruppen, §12): den statusen er en
 * vanlig registrering i kalenderen, og først den påvirker tilgjengelighet og
 * vaktfordeling.
 */

/** Omfanget en aktivitet hører til. Bare `fagmiljo` er bygd; `gruppe` er forberedt (§9.7). */
export type Omfangstype = 'fagmiljo' | 'gruppe';

/** Kildeetiketten på en forekomst. */
export interface Aktivitetsomfang {
  type: Omfangstype;
  id: string;
  navn: string;
}

/**
 * Tilleggene til målgruppen (§12): `synlig` (bare når den ikke er «alle»): alle
 * i fellesskapet ser aktiviteten, også dem den ikke gjelder; `status`: statusen
 * alle den gjelder, får de dagene den varer. Utelatt når de ikke er valgt.
 */
export interface Malgruppetillegg {
  synlig?: true;
  status?: string;
}

/** Hvem aktiviteten gjelder (§3.2). Personene er medarbeider-ID-er, stillingene stillingenes ID-er. */
export type Malgruppe = (
  | { type: 'alle' }
  | { type: 'stillinger'; stillinger: string[] }
  | { type: 'personer'; personer: string[] }
) & Malgruppetillegg;

/**
 * Målgruppen med tilleggene `t`: `synlig` bare når den ikke er «alle», og
 * bare tilleggene som er valgt, så den lagrede formen er den databasen tar imot.
 */
export function medTillegg(m: Malgruppe, t: Malgruppetillegg): Malgruppe {
  const { synlig: _synlig, status: _status, ...grunn } = m;
  return { ...grunn, ...(t.synlig && m.type !== 'alle' ? { synlig: true as const } : {}), ...(t.status ? { status: t.status } : {}) } as Malgruppe;
}

export interface Aktivitetskategori {
  /** Stabil nøkkel per omfang. */
  nokkel: string;
  navn: string;
  /** Navn i appens ikonregister. */
  ikon: string;
  /** En kategori som har gått ut, vises på aktivitetene som har den, men kan ikke velges for nye. */
  aktiv: boolean;
}

/** Standardkategoriene, som `personal.standardkategorier()` (§3.1, ikonene etter §10.2). */
export const STANDARDKATEGORIER: readonly Aktivitetskategori[] = [
  { nokkel: 'mote', navn: 'Møter', ikon: 'kaffe', aktiv: true },
  { nokkel: 'sosialt', navn: 'Sosialt', ikon: 'heart', aktiv: true },
  { nokkel: 'paaminnelse', navn: 'Påminnelser', ikon: 'bell', aktiv: true },
  { nokkel: 'informasjon', navn: 'Informasjon', ikon: 'info2', aktiv: true },
];

/** Grensene, som tabellene og kontrollene i databasen. */
export const AKTIVITET = {
  tittel: 80,
  beskrivelse: 2000,
  dager: 31,
  malgruppe: 500,
} as const;

/** Det kommandoene tar imot for en aktivitet. `fra`/`til` er minutter fra midnatt; begge tomme er heldag. */
export interface Aktivitetsinndata {
  kategori: string;
  tittel: string;
  beskrivelse: string | null;
  start: IsoDate;
  dager: number;
  fra: number | null;
  til: number | null;
  regel: Gjentakelse | null;
  malgruppe: Malgruppe;
}

/** Hvor mye av en serie en endring gjelder (§9.3), som `Serieomfang` i dialogen. */
export type Endringsomfang = 'bare_denne' | 'fremtidige' | 'hele';

/** En forekomst slik den personlige lesingen gir den (`public.personal_aktiviteter`). */
export interface Aktivitetsforekomst {
  /** `<rot>:<opprinnelig dato>`, stabil også når forekomsten er endret eller serien delt. */
  id: string;
  dato: IsoDate;
  sluttdato: IsoDate;
  fra: number | null;
  til: number | null;
  tittel: string;
  beskrivelse: string | null;
  kategori: Aktivitetskategori;
  gjentas: boolean;
  /** Forekomsten er endret for seg (`bare_denne`). */
  endret: boolean;
  omfang: Aktivitetsomfang;
  /** Den innloggede kan administrere den; bare da følger serien, den opprinnelige datoen og revisjonen. */
  kan_endre: boolean;
  serie?: string;
  opprinnelig?: IsoDate;
  revisjon?: number;
  /** Forekomsten angår den innloggede (ellers vises den fordi den er synlig for alle). */
  gjelder_meg?: boolean;
  /** Synlig for alle i fellesskapet, også dem den ikke gjelder. */
  synlig?: true;
  /** Statusen den gir dem den gjelder. */
  status?: string;
  /** Den innloggede har valgt bort denne forekomsten eller alle i serien; statusen faller da bort. */
  bortvalgt?: 'denne' | 'alle';
}

export interface Aktivitetsunntak {
  dato: IsoDate;
  /**
   * `utlost`: identiteten er brukt av en forekomst som står for seg selv
   * (eller er fjernet etter oppbevaringstiden), og datoen regnes aldri ut i
   * serien igjen. Kan ikke gjenopprettes.
   */
  art: 'slettet' | 'endret' | 'utlost';
  ny_dato: IsoDate | null;
  dager: number | null;
  fra: number | null;
  til: number | null;
  kategori: Aktivitetskategori | null;
  tittel: string | null;
  beskrivelse: string | null;
  malgruppe: Malgruppe | null;
}

/** Et segment av en serie, eller en enkelt aktivitet, slik administrasjonen ser det. */
export interface Aktivitetsserie {
  id: string;
  rot: string;
  revisjon: number;
  omfang: Aktivitetsomfang;
  kategori: Aktivitetskategori;
  tittel: string;
  beskrivelse: string | null;
  /** Forankringen regelen regnes fra. */
  start: IsoDate;
  /** Segmentets første dag når det er delt, ellers tom. */
  gyldig_fra: IsoDate | null;
  /** Segmentets siste dag når det er delt, ellers tom. */
  slutt: IsoDate | null;
  dager: number;
  fra: number | null;
  til: number | null;
  regel: Gjentakelse | null;
  malgruppe: Malgruppe;
  /**
   * Kontoen som eier raden. I et testmiljø også den syntetiske medarbeideren
   * (`som`) eieren så kalenderen «som» da den ble laget; da er `navn`
   * medarbeiderens, og bare den samme kontoen «som» den samme medarbeideren
   * eier den (§10.1).
   */
  eier: { id: string; som?: string; navn?: string } | null;
  opprettet_av: { id: string; navn?: string } | null;
  opprettet_kl: string;
  endret_kl: string;
  unntak: Aktivitetsunntak[];
  /**
   * En flyttet forekomst som står for seg selv etter en deling, sletting
   * eller overføring: den opprinnelige datoen i serien (identiteten er
   * `<rot>:<opprinnelig>`). Raden har da ingen regel, og `start` er datoen
   * den faktisk har.
   */
  opprinnelig: IsoDate | null;
  /**
   * Den første dagen i et senere segment den innloggede ikke kan
   * administrere: «denne og alle fremtidige» og «hele serien» gjelder bare
   * fram dit (§2.1). Tom for den lokale administratoren og når ingen slik
   * finnes; ikke i loggen.
   */
  grense?: IsoDate | null;
}

/** Svaret fra `public.personal_aktivitetsserier`. */
export interface Aktivitetsadministrasjon {
  fra: IsoDate;
  til: IsoDate;
  i_dag: IsoDate;
  kan: { administrere_alle: boolean; overfore: boolean };
  kategorier: Aktivitetskategori[];
  serier: Aktivitetsserie[];
}

// --- Kontrollene (samme meldinger som databasen) -------------------------------------

/** Lengden regnet som i JavaScript og databasen (tegn utenfor BMP teller to). */
const lengde = (s: string) => s.length;

/** Feilen i en tekst, eller null, som `personal.aktivitetstekstfeil`. */
export function aktivitetstekstfeil(tekst: string | null | undefined, navn: string, maks: number, paakrevd: boolean): string | null {
  if (tekst == null || tekst.trim() === '') return paakrevd ? `${navn} må fylles ut.` : null;
  if (lengde(tekst) > maks) return `${navn} kan være høyst ${maks} tegn.`;
  if (lignerFodselsnummer(tekst)) return `${navn} ligner et fødselsnummer og kan ikke lagres.`;
  return null;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

const STATUSFORM = /^[a-z0-9]+(-[a-z0-9]+)*$/;

/** Meldingen når statusen ikke kan gis av en aktivitet (som `personal.malgruppefeil`). */
export const STATUS_KAN_IKKE_GIS = 'Aktiviteten kan bare gi en status uten bemanning. Velg en annen status.';

/** Meldingen når den som lagrer, ikke kan gi målgruppen en status (som `personal.krev_gyldig_aktivitet`). */
export const STATUS_BARE_EGEN = 'Bare vaktplanansvarlige kan la en aktivitet gi status til andre enn deg selv.';

/**
 * Om den som lagrer, kan la en aktivitet gi målgruppen en status, som
 * `personal.kan_gi_aktivitetsstatus`: med retten til å redigere alles
 * statuser (`editCalendar`, docs/personal.md §8.4), eller når målgruppen bare
 * er en selv (`meg`, medarbeideren til den innloggede).
 */
export function kanGiStatusTil(m: Malgruppe, redigererAlle: boolean, meg: string | null): boolean {
  return redigererAlle || (meg !== null && m.type === 'personer' && m.personer.length === 1 && m.personer[0] === meg);
}

/**
 * Feilen i formen på en målgruppe, eller null, som `personal.malgruppefeil`.
 * At stillingene finnes og personene er medarbeidere i fagmiljøet, avgjør
 * serveren; om statusen kan gis, avgjør `kanGi` (statusene som kan gjentas
 * etter oppsettet i dag, `kanGjentas`) når den er med.
 */
export function malgruppeformfeil(m: unknown, kanGi?: (status: string) => boolean): string | null {
  if (typeof m !== 'object' || m === null || Array.isArray(m)) return 'Velg hvem aktiviteten gjelder.';
  const x = m as Record<string, unknown>;
  const t = x.type;
  if (t !== 'alle' && t !== 'stillinger' && t !== 'personer') return 'Velg hvem aktiviteten gjelder.';
  if (
    Object.keys(x).some((k) => k !== 'type' && k !== t && k !== 'synlig' && k !== 'status') ||
    ('synlig' in x && (t === 'alle' || x.synlig !== true)) ||
    ('status' in x && (typeof x.status !== 'string' || !STATUSFORM.test(x.status) || x.status.length > 40))
  )
    return 'Målgruppen har feil form.';
  if (typeof x.status === 'string' && kanGi && !kanGi(x.status)) return STATUS_KAN_IKKE_GIS;
  if (t === 'alle') return null;
  const liste = x[t];
  if (!Array.isArray(liste)) return 'Målgruppen har feil form.';
  if (liste.length === 0) return t === 'stillinger' ? 'Velg minst én stilling.' : 'Velg minst én medarbeider.';
  if (liste.length > AKTIVITET.malgruppe || liste.some((x) => typeof x !== 'string' || !UUID.test(x)) || new Set(liste).size !== liste.length)
    return 'Målgruppen har feil form.';
  return null;
}

/** Feilen i tidsrommet, eller null, som `personal.aktivitetstidfeil`. */
export function aktivitetstidfeil(dager: number, fra: number | null, til: number | null): string | null {
  if ((fra === null) !== (til === null)) return 'Velg både start og slutt, eller heldag.';
  if (fra === null || til === null) return null;
  if (fra < 0 || fra > 1439 || til < 1 || til > 1440) return 'Klokkeslettet er ugyldig.';
  if (dager === 1 && til <= fra) return 'Slutten må være etter starten.';
  return null;
}

const NOKLER = ['kategori', 'tittel', 'beskrivelse', 'start', 'dager', 'fra', 'til', 'regel', 'malgruppe'];
const minutter = (v: unknown) => v === null || v === undefined || (typeof v === 'number' && Number.isInteger(v) && v >= 0 && v <= 9999);

/**
 * Feilene i en aktivitet, som `personal.aktivitetsfeil`: formen, kategorien,
 * tekstene, datoen, varigheten, tiden, regelen og formen på målgruppen.
 * `kategorier` er fagmiljøets (fra serveren); en eksisterende aktivitet kan
 * beholde en kategori som har gått ut (`gammelKategori`). `kanGi` avgjør om
 * statusen i målgruppen kan gis (`malgruppeformfeil`).
 */
export function aktivitetsfeil(
  a: unknown,
  kategorier: readonly Aktivitetskategori[],
  gammelKategori?: string | null,
  kanGi?: (status: string) => boolean,
): string[] {
  if (typeof a !== 'object' || a === null || Array.isArray(a)) return ['Aktiviteten har feil form.'];
  const x = a as Record<string, unknown>;
  if (
    Object.keys(x).some((k) => !NOKLER.includes(k)) ||
    typeof x.kategori !== 'string' ||
    typeof x.tittel !== 'string' ||
    !(x.beskrivelse === null || x.beskrivelse === undefined || typeof x.beskrivelse === 'string') ||
    !isIsoDate(x.start) ||
    typeof x.dager !== 'number' ||
    !Number.isInteger(x.dager) ||
    x.dager < 0 ||
    x.dager > 99 ||
    !minutter(x.fra) ||
    !minutter(x.til) ||
    !(x.regel === null || x.regel === undefined || (typeof x.regel === 'object' && !Array.isArray(x.regel)))
  )
    return ['Aktiviteten har feil form.'];
  const feil: string[] = [];
  const k = kategorier.find((c) => c.nokkel === x.kategori);
  if (!k || (!k.aktiv && x.kategori !== gammelKategori)) feil.push('Velg en kategori.');
  const t = aktivitetstekstfeil(x.tittel, 'Tittelen', AKTIVITET.tittel, true);
  if (t) feil.push(t);
  const b = aktivitetstekstfeil(x.beskrivelse as string | null | undefined, 'Beskrivelsen', AKTIVITET.beskrivelse, false);
  if (b) feil.push(b);
  const start = x.start as IsoDate;
  if (start < GJENTAKELSE.forste || start > GJENTAKELSE.siste) feil.push('Datoen må være i årene 2000–2099.');
  if (x.dager < 1 || x.dager > AKTIVITET.dager) feil.push(`En aktivitet kan vare fra 1 til ${AKTIVITET.dager} dager.`);
  const tid = aktivitetstidfeil(x.dager, (x.fra as number | null | undefined) ?? null, (x.til as number | null | undefined) ?? null);
  if (tid) feil.push(tid);
  if (x.regel) {
    const g = gjentakelsesfeil(start, x.regel);
    if (g) feil.push(g);
  }
  const m = malgruppeformfeil(x.malgruppe, kanGi);
  if (m) feil.push(m);
  return feil;
}

// --- Forekomstene ---------------------------------------------------------------------

/** ID-en til en forekomst: roten og den opprinnelige datoen. */
export const forekomstId = (rot: string, opprinnelig: IsoDate) => `${rot}:${opprinnelig}`;

/** Den første dagen et segment kan ha forekomster. */
export const segmentetsFra = (s: Pick<Aktivitetsserie, 'start' | 'gyldig_fra'>): IsoDate => s.gyldig_fra ?? s.start;

/**
 * De opprinnelige datoene til segmentets forekomster i tidsrommet, som
 * `personal.aktivitetsdatoer`: regelen innenfor segmentets grenser, i biter
 * motoren tar.
 */
export function segmentdatoer(s: Pick<Aktivitetsserie, 'start' | 'gyldig_fra' | 'slutt' | 'regel'>, fra: IsoDate, til: IsoDate): IsoDate[] {
  if (!s.regel) return s.start >= fra && s.start <= til ? [s.start] : [];
  const a0 = fra > segmentetsFra(s) ? fra : segmentetsFra(s);
  const b = s.slutt && s.slutt < til ? s.slutt : til;
  const ut: IsoDate[] = [];
  for (let a = a0; a <= b; a = addDays(a, 300)) {
    const c = addDays(a, 299) < b ? addDays(a, 299) : b;
    ut.push(...forekomster(s.start, s.regel, a, c));
  }
  return ut;
}

/** Er datoen en opprinnelig forekomst i segmentet? */
export function erSegmentdato(s: Pick<Aktivitetsserie, 'start' | 'gyldig_fra' | 'slutt' | 'regel'>, dato: IsoDate): boolean {
  if (!s.regel) return dato === s.start;
  if (dato < segmentetsFra(s) || (s.slutt !== null && dato > s.slutt)) return false;
  return erForekomst(s.start, s.regel, dato);
}

/** En forekomst i administrasjonen: den opprinnelige datoen og det som gjelder den, etter unntaket. */
export interface Segmentforekomst {
  opprinnelig: IsoDate;
  dato: IsoDate;
  dager: number;
  fra: number | null;
  til: number | null;
  tittel: string;
  kategori: Aktivitetskategori;
  malgruppe: Malgruppe;
  endret: boolean;
}

/**
 * Om segmentets gjentakelse hopper over datoen som fridag i fagmiljøets
 * arbeidskalender (#1159, `hopperOver`): `hopperOverFridag` i rules.ts med
 * kalenderens tilstand. En forekomst som er endret for seg, står.
 */
export type Fridagsregel = (regel: Gjentakelse, dato: IsoDate) => boolean;

/**
 * Segmentets effektive forekomster som overlapper tidsrommet, som
 * `personal.aktivitetsforekomster` gjør for én rad: de genererte uten unntak og
 * uten fridagene gjentakelsen hopper over (`hopper`), og de endrede der den
 * nye datoen overlapper. Slettede er borte.
 */
export function segmentforekomster(s: Aktivitetsserie, fra: IsoDate, til: IsoDate, hopper?: Fridagsregel): Segmentforekomst[] {
  const unntak = new Map(s.unntak.map((u) => [u.dato, u]));
  const ut: Segmentforekomst[] = [];
  for (const d of segmentdatoer(s, addDays(fra, -(s.dager - 1)), til)) {
    if (unntak.has(d) || (s.regel && hopper?.(s.regel, d))) continue;
    ut.push({ opprinnelig: d, dato: d, dager: s.dager, fra: s.fra, til: s.til, tittel: s.tittel, kategori: s.kategori, malgruppe: s.malgruppe, endret: false });
  }
  for (const u of s.unntak) {
    if (u.art !== 'endret' || !u.ny_dato || u.dager === null || u.dato < segmentetsFra(s)) continue;
    if (u.ny_dato > til || addDays(u.ny_dato, u.dager - 1) < fra) continue;
    ut.push({
      opprinnelig: u.dato,
      dato: u.ny_dato,
      dager: u.dager,
      fra: u.fra,
      til: u.til,
      tittel: u.tittel ?? s.tittel,
      kategori: u.kategori ?? s.kategori,
      malgruppe: u.malgruppe ?? s.malgruppe,
      endret: true,
    });
  }
  return ut.sort((a, b) => (a.dato < b.dato ? -1 : a.dato > b.dato ? 1 : (a.fra ?? -1) - (b.fra ?? -1)));
}

/**
 * Valgene i «Bare denne dagen / Denne og alle fremtidige / Hele gjentakelsen» for en
 * forekomst (§9.3, §13) etter datoen den faktisk har (omfanget regnes etter
 * den): bare «Hele» for en enkelt aktivitet, alle tre for en forekomst i en
 * serie fra i dag (også en som er flyttet fra en dato før i dag), og uten
 * «Hele», som gjelder fra i dag, for en forekomst før i dag.
 */
export function tillatteOmfang(gjentas: boolean, dato: IsoDate, iDag: IsoDate): Endringsomfang[] {
  if (!gjentas) return ['hele'];
  return dato < iDag ? ['bare_denne', 'fremtidige'] : ['bare_denne', 'fremtidige', 'hele'];
}

/** Er medarbeideren i målgruppen, med stillingen hen har den dagen (som `personal.angaar`)? */
export function iMalgruppen(m: Malgruppe, medarbeider: string | null, stilling: string | null): boolean {
  if (!medarbeider) return false;
  if (m.type === 'alle') return true;
  if (m.type === 'personer') return m.personer.includes(medarbeider);
  return stilling !== null && m.stillinger.includes(stilling);
}

// --- Visningen ------------------------------------------------------------------------

/** «09:05» for minutter etter midnatt. */
export const klokke = (min: number) => `${String(Math.floor(min / 60)).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}`;

/** «Hele dagen», «09:00–10:00» eller, over flere dager, «fra 09:00» / «til 15:00». */
export function aktivitetstid(f: Pick<Aktivitetsforekomst, 'fra' | 'til' | 'dato' | 'sluttdato'>, dag?: IsoDate): string {
  if (f.fra === null || f.til === null) return 'Hele dagen';
  if (f.dato === f.sluttdato) return `${klokke(f.fra)}–${klokke(f.til)}`;
  if (dag === f.dato) return `Fra ${klokke(f.fra)}`;
  if (dag === f.sluttdato) return `Til ${klokke(f.til)}`;
  if (dag) return 'Hele dagen';
  return `${klokke(f.fra)} – ${klokke(f.til)}`;
}

/** Forekomstene som gjelder dagen (også flerdagers som pågår). */
export const aktiviteterPaDag = <T extends Pick<Aktivitetsforekomst, 'dato' | 'sluttdato'>>(liste: readonly T[], dag: IsoDate): T[] =>
  liste.filter((f) => f.dato <= dag && f.sluttdato >= dag);

/** Fast rekkefølge: dato, heldag før klokkeslett, tid, tittel, ID. */
export function sammenlignForekomster(a: Aktivitetsforekomst, b: Aktivitetsforekomst): number {
  if (a.dato !== b.dato) return a.dato < b.dato ? -1 : 1;
  const fa = a.fra ?? -1;
  const fb = b.fra ?? -1;
  if (fa !== fb) return fa - fb;
  if (a.tittel !== b.tittel) return a.tittel < b.tittel ? -1 : 1;
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}
