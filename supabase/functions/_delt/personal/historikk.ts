import { addDays, diffDays, eachDay } from './dates.ts';
import { forlopRundt, type Kjent, type Uttrykkelig } from './forlop.ts';
import { erForekomst } from './gjentakelse.ts';
import type { Enkeltoperasjon, Gjenopprettingsdag, Periodeoperasjon, Periodereferanse, Periodevalg } from './periodeplan.ts';
import { delerFra, delPaa, type Seriedel, type Serieunntak } from './statusserier.ts';
import type { IsoDate, TimeRange } from './types.ts';

/**
 * Endringshistorikken og gjenopprettingen (#957, docs/personal.md §8.7,
 * docs/personal-database.md «Endringshistorikken og gjenopprettingen»).
 *
 * Databasen fører alt som trengs fra før: endringsloggen for cellene (før og
 * etter, aktør og opphav), revisjonene av de gjentakende statusene, og
 * publiseringene. Her gjøres radene om til det brukeren skal se og kunne
 * gjenopprette, uten at noe lagres:
 *
 * - En **handling** er alt som ble skrevet i én transaksjon: radene har det
 *   samme tidspunktet (`kl`).
 * - **Tilstanden** på et tidspunkt regnes av radene: cellen er `etter` i den
 *   siste raden til og med tidspunktet, ellers `foer` i den første raden
 *   etter (slik den sto før loggen begynte), ellers slik den står nå.
 * - En **registrering** er den logiske enheten brukeren ser: dagen, perioden
 *   (forløpet, `forlopRundt`, med de samme reglene for fridager som
 *   kalenderen) eller forekomsten i en gjentakelse. **Versjonene** er
 *   registreringen på en dato bakover i tid, handling for handling; en
 *   periode som ble flyttet, følges til der den sto.
 * - **Hendelsene** er versjonene slik historikken viser dem: endringer av den
 *   samme registreringen av den samme personen slås sammen til det har gått
 *   to minutter uten nye endringer. Publiseringer, tilbaketrekkinger,
 *   gjenopprettinger, overtakelser og bytter står alltid for seg.
 * - **Gjenopprettingen** er en vanlig periodeendring (`periodeplan.ts`):
 *   her regnes bare hva den tidligere versjonen betyr mot kalenderen nå
 *   (dagene som settes, dagene den senere registreringen mister, og dagene
 *   med nyere endringer som brukeren må ta stilling til).
 *
 * Ren TypeScript, den samme i forhåndsvisningen og i testene. Administrativt
 * vaktfritak er aldri en del av en versjon: det vises ikke og gjenopprettes
 * ikke, så historikken er lik med og uten myndighet over det (K-TIL-4).
 */

// --- Det databasen gir --------------------------------------------------------------------------

/** Hvor en endring kom fra når ingen person gjorde den selv (`personal.endringer.opphav`, #955). */
export type Opphav = 'fordeling' | 'aktivitet' | 'gjentakelse' | 'system' | 'medlemskap' | 'vaktforesporsel';

/** En celle slik endringsloggen fører den (`personal.loggrad`). */
export interface Celletilstand {
  status: string;
  tid?: TimeRange;
  merknad?: string;
  laast?: boolean;
  /** Bare i svaret til den som kan gi vaktfritak. */
  fritak?: boolean;
}

/** Én rad i endringsloggen. */
export interface Loggrad {
  id: number;
  medarbeider: string;
  dato: IsoDate;
  /** Transaksjonens tidspunkt: det samme for alt handlingen skrev. */
  kl: string;
  /** Plassen i `aktorer`; uten: ingen konto (en eldre rad, en slettet konto eller systemet). */
  aktor?: number;
  opphav?: Opphav;
  foer?: Celletilstand;
  etter?: Celletilstand;
  /** Registreringen raden gjelder (#1028); uten: en eldre rad fra da en dag hadde høyst én registrering. */
  oppforing?: string;
}

/** Den som gjorde en endring: medarbeideren i kalenderen, navnet og rollen da, når de er kjent. */
export interface Aktor {
  medarbeider?: string;
  navn?: string;
  rolle?: 'localAdmin' | 'planner';
}

export type Seriehendelse = 'endring' | 'unntak' | 'gjenopprettet' | 'utvidelse' | 'avsluttet';

/** En revisjon av en gjentakende status (eller en periode lagret som serie): delene og unntakene etter den. */
export interface Seriebilde {
  serie: string;
  medarbeider: string;
  kl: string;
  hendelse: Seriehendelse;
  dato?: IsoDate;
  /** Uten: som i forrige revisjon (en utvidelse av horisonten), eller oversikten, som ikke trenger dem. */
  deler?: Seriedel[];
  unntak?: Pick<Serieunntak, 'dato' | 'art'>[];
}

export interface Publiseringsrad {
  kl: string;
  /** Når publiseringen ble trukket tilbake. */
  trukket?: string;
}

/** Omfanget av en gjenoppretting. */
export type Gjenopprettingsomfang = 'dag' | 'periode' | 'forekomst' | 'fremtidige' | 'gjentakelse';

/** En gjenoppretting slik databasen fører den (`personal.gjenopprettinger`). */
export interface Gjenopprettingsrad {
  medarbeider: string;
  kl: string;
  omfang: Gjenopprettingsomfang;
  fra: IsoDate;
  til?: IsoDate;
  /** Tidspunktet for tilstanden som ble valgt; `foer`: slik den sto rett før handlingen på tidspunktet. */
  tilstand: string;
  foer?: boolean;
}

/** Det begge oppslagene gir. */
export interface Historikkdata {
  rader: Loggrad[];
  aktorer: Aktor[];
  serier: Seriebilde[];
  publiseringer: Publiseringsrad[];
  gjenopprettinger: Gjenopprettingsrad[];
}

/** En celle slik den står nå. */
export interface Naacelle extends Celletilstand {
  dato: IsoDate;
  /** Registreringens ID (#1028). */
  id?: string;
  serie?: string;
  /** Statusen kommer fra en felles aktivitet (forekomsten). */
  aktivitet?: string;
}

/** Svaret fra `personal_registreringshistorikk`: én medarbeider i tidsrommet `fra`–`til`. */
export interface Registreringsdata extends Historikkdata {
  medarbeider: string;
  fra: IsoDate;
  til: IsoDate;
  celler: Naacelle[];
  /** Radene og cellene er sporet til én registrering per dato (`sporFor`): dagene hadde flere (#1028). */
  flereSpor?: true;
  /**
   * Seriene registreringene på en dato med flere står i (`sporFor`): `egen` det valgte sporets, `andre` de andres,
   * så en forekomst knyttes til sin egen gjentakelse når to har den samme statusen samme dag (#1028).
   */
  serieSpor?: Record<IsoDate, { egen?: string; andre: string[] }>;
  /**
   * Datoene der andre spor enn det valgte har en registrering nå (`sporFor`): en gjenoppretting av én dag spør før
   * den erstatter noen av dem (#1107).
   */
  andreNaa?: IsoDate[];
}

// --- Sporene (#1028) ----------------------------------------------------------------------------

/** Om to statuser kan stå samme dag (kombinasjonsreglene for datoen). */
export type Kombinerbar = (a: string, b: string, dato: IsoDate) => boolean;

const sammeTilstand = (a: Celletilstand, b: Celletilstand): boolean => a.status === b.status && sammeInnhold(a, b) && !!a.fritak === !!b.fritak;

/** Én registrering på en dato fulgt over tid: radene som gjelder den, eldst først, og cellen slik den står nå. */
export interface Spor {
  rader: Loggrad[];
  /** Statusene registreringen har hatt. */
  statuser: Set<string>;
  naa?: Naacelle;
}

/**
 * Sporene på hver dato for medarbeideren (#1028). En registrering følges etter ID-en. Eldre rader er uten ID: da
 * hadde en dag høyst én registrering, og de er ett spor sammen med registreringen som fantes da radene fikk ID.
 * En ny registrering fortsetter et spor som er tomt når den erstatter det: når det ble tomt i den samme handlingen,
 * eller statusen ikke kan stå sammen med den sporet hadde. Uten kombinasjoner har hver dato derfor ett spor, som
 * før.
 */
export function sporene(data: Registreringsdata, kombinerbar: Kombinerbar): Map<IsoDate, Spor[]> {
  const M = data.medarbeider;
  const perDato = new Map<IsoDate, Loggrad[]>();
  for (const r of data.rader) if (r.medarbeider === M) perDato.set(r.dato, [...(perDato.get(r.dato) ?? []), r]);
  const celler = new Map<IsoDate, Naacelle[]>();
  for (const c of data.celler) celler.set(c.dato, [...(celler.get(c.dato) ?? []), c]);
  const ut = new Map<IsoDate, Spor[]>();
  for (const dato of new Set([...perDato.keys(), ...celler.keys()])) {
    type Indre = Spor & { aktiv: boolean; sist?: string; siste?: Celletilstand; tomKl?: string; eldre?: boolean };
    const spor: Indre[] = [];
    const avId = new Map<string, Indre>();
    const eldre = () => spor.find((x) => x.eldre);
    const nytt = (erEldre: boolean): Indre => {
      const x: Indre = { rader: [], statuser: new Set(), aktiv: false, ...(erEldre ? { eldre: true } : {}) };
      spor.push(x);
      return x;
    };
    const rader = [...(perDato.get(dato) ?? [])].sort((a, b) => sammenlignKl(a.kl, b.kl) || a.id - b.id);
    // Hver handling for seg: det som fjernes først, så det som endres, så det som legges til.
    const rang = (r: Loggrad) => (r.etter ? (r.foer ? 1 : 2) : 0);
    for (let i = 0; i < rader.length; ) {
      let j = i;
      while (j < rader.length && rader[j]!.kl === rader[i]!.kl) j++;
      const handling = rader.slice(i, j).sort((a, b) => rang(a) - rang(b) || a.id - b.id);
      const kl = rader[i]!.kl;
      // Sporene en ny registrering alt har tatt over i handlingen.
      const brukt = new Set<Indre>();
      for (const r of handling) {
        let x = r.oppforing ? avId.get(r.oppforing) : eldre();
        // En endring som ga registreringen en ny ID (en annen status): sporet som sto med det raden endret fra.
        const fra = r.foer;
        if (!x && fra) x = spor.find((y) => y.aktiv && !!y.siste && sammeTilstand(y.siste, fra)) ?? eldre();
        if (!x && !r.foer && r.etter) {
          const ny = r.etter.status;
          const ledige = spor
            .filter((y) => !y.aktiv && !brukt.has(y) && y.sist && (y.tomKl === kl || !kombinerbar(y.sist, ny, dato)))
            .sort((a, b) => Number(b.tomKl === kl) - Number(a.tomKl === kl) || Number(kombinerbar(a.sist!, ny, dato)) - Number(kombinerbar(b.sist!, ny, dato)) || sammenlignKl(b.tomKl!, a.tomKl!));
          x = ledige[0];
          if (x) brukt.add(x);
        }
        x ??= nytt(!r.oppforing);
        x.rader.push(r);
        if (r.oppforing) avId.set(r.oppforing, x);
        for (const t of [r.foer, r.etter]) if (t) x.statuser.add(t.status);
        x.aktiv = !!r.etter;
        x.sist = (r.etter ?? r.foer)?.status;
        if (r.etter) x.siste = r.etter;
        else delete x.siste;
        if (!r.etter) x.tomKl = kl;
      }
      i = j;
    }
    for (const c of celler.get(dato) ?? []) {
      const e = eldre();
      let x = c.id ? avId.get(c.id) : undefined;
      if (!x && e?.aktiv && !e.naa) x = e;
      x ??= nytt(false);
      x.naa = c;
      x.statuser.add(c.status);
    }
    ut.set(dato, spor.map(({ rader: r, statuser, naa }) => ({ rader: r, statuser, ...(naa ? { naa } : {}) })));
  }
  return ut;
}

/**
 * Historikkdataene for én registrering (#1028): på datoen sporet registreringen `oppforing` hører til (uten: det
 * første), på de andre datoene sporet som har hatt registreringens status (så perioden og flyttingene følges), eller
 * en annen status den har hatt. Har ingen dato flere spor, er dataene uendret.
 */
export function sporFor(data: Registreringsdata, maal: { dato: IsoDate; oppforing?: string | undefined }, kombinerbar: Kombinerbar): Registreringsdata {
  const alle = sporene(data, kombinerbar);
  if (![...alle.values()].some((x) => x.length > 1)) return data;
  const paaDagen = alle.get(maal.dato) ?? [];
  const valgt = paaDagen.find((x) => !!maal.oppforing && (x.naa?.id === maal.oppforing || x.rader.some((r) => r.oppforing === maal.oppforing))) ?? paaDagen[0];
  const status = valgt?.naa?.status ?? valgt?.rader[valgt.rader.length - 1]?.etter?.status ?? valgt?.rader[valgt.rader.length - 1]?.foer?.status;
  const har = (x: Spor) => [...x.statuser].some((s) => valgt?.statuser.has(s));
  const beholdt = new Set<number>();
  const celler: Naacelle[] = [];
  const serieSpor: Record<IsoDate, { egen?: string; andre: string[] }> = {};
  const andreNaa: IsoDate[] = [];
  for (const [dato, spor] of alle) {
    const x = spor.length <= 1 ? spor[0] : dato === maal.dato ? valgt : (spor.find((y) => !!status && y.statuser.has(status)) ?? spor.find(har) ?? spor[0]);
    if (!x) continue;
    for (const r of x.rader) beholdt.add(r.id);
    if (x.naa) celler.push(x.naa);
    const andre = spor.flatMap((y) => (y !== x && y.naa?.serie ? [y.naa.serie] : []));
    if (andre.length || (spor.length > 1 && x.naa?.serie)) serieSpor[dato] = { ...(x.naa?.serie ? { egen: x.naa.serie } : {}), andre };
    if (spor.some((y) => y !== x && !!y.naa)) andreNaa.push(dato);
  }
  return {
    ...data,
    rader: data.rader.filter((r) => r.medarbeider !== data.medarbeider || beholdt.has(r.id)),
    celler: celler.sort((a, b) => a.dato.localeCompare(b.dato)),
    flereSpor: true,
    serieSpor,
    andreNaa: andreNaa.sort(),
  };
}

// --- Tiden --------------------------------------------------------------------------------------

/** Så lenge slås endringer av den samme registreringen av den samme personen sammen (#957 §2). */
export const GRUPPERINGSTID_MS = 2 * 60 * 1000;

const ms = (kl: string): number => Date.parse(kl);

/** Rekkefølgen på to tidspunkt fra databasen (mikrosekundene skiller to handlinger i samme millisekund). */
export const sammenlignKl = (a: string, b: string): number => ms(a) - ms(b) || (a < b ? -1 : a > b ? 1 : 0);

// --- Registreringen -----------------------------------------------------------------------------

/** Én dag i en registrering: datoen med klokkeslettet, merknaden og låsen den hadde. */
export type Registreringsdag = Gjenopprettingsdag;

/** En registrering slik brukeren ser den: dagen, perioden eller forekomsten i en gjentakelse. */
export interface Registrering {
  status: string;
  fra: IsoDate;
  til: IsoDate;
  /** Fortsetter på ubestemt tid (`til` er da den siste dagen som var skrevet i kalenderen). */
  apen?: boolean;
  /** Dagene statusen sto på, i stigende rekkefølge. */
  dager: Registreringsdag[];
  /** Dagene i tidsrommet som var uttrykkelige unntak i perioden. */
  unntak: IsoDate[];
  /** Serien hele registreringen var lagret som. */
  serie?: string;
  /** Datoen er en forekomst i en gjentakende status (ikke en periode): regelen og unntakene slik de sto. */
  gjentakelse?: { serie: string; deler: Seriedel[]; unntak: Pick<Serieunntak, 'dato' | 'art'>[] };
  /** Statusen kom fra en felles aktivitet. */
  aktivitet?: boolean;
  /** Tilstanden hadde administrativt vaktfritak (bare kjent for den som kan gi det). Ikke en del av versjonen. */
  fritak?: boolean;
}

const sammeTid = (a?: TimeRange, b?: TimeRange) => a?.start === b?.start && a?.end === b?.end;

/** Om to dager har det samme innholdet (klokkeslett, merknad og lås). */
export const sammeInnhold = (a: Pick<Celletilstand, 'tid' | 'merknad' | 'laast'>, b: Pick<Celletilstand, 'tid' | 'merknad' | 'laast'>): boolean =>
  sammeTid(a.tid, b.tid) && (a.merknad ?? '') === (b.merknad ?? '') && !!a.laast === !!b.laast;

const sammeDag = (a: Registreringsdag, b: Registreringsdag) => a.dato === b.dato && sammeInnhold(a, b);

/**
 * Om to versjoner er den samme registreringen med det samme innholdet. To
 * versjoner på ubestemt tid sammenlignes så langt begge er skrevet: at
 * horisonten flytter seg en dag, er ingen endring.
 */
export function sammeRegistrering(a: Registrering | null, b: Registrering | null): boolean {
  if (!a || !b) return a === b;
  if (JSON.stringify(a.gjentakelse ?? null) !== JSON.stringify(b.gjentakelse ?? null)) return false;
  const par = sammeRamme(a, b);
  if (!par) return false;
  const [x, y] = par;
  return x.dager.length === y.dager.length && x.dager.every((d, i) => sammeDag(d, y.dager[i]!)) && x.unntak.join() === y.unntak.join();
}

type Innenfor = Pick<Registrering, 'dager' | 'unntak'>;

/**
 * Dagene og unntakene i to versjoner med den samme rammen (statusen, starten, slutten og opphavet), ellers `null`.
 * To versjoner på ubestemt tid gis så langt begge er skrevet.
 */
function sammeRamme(a: Registrering, b: Registrering): [Innenfor, Innenfor] | null {
  if (a.status !== b.status || a.fra !== b.fra || !!a.apen !== !!b.apen || !!a.aktivitet !== !!b.aktivitet) return null;
  const felles = a.apen ? (a.til < b.til ? a.til : b.til) : undefined;
  if (!felles && a.til !== b.til) return null;
  const til = (r: Registrering): Innenfor => ({
    dager: felles ? r.dager.filter((d) => d.dato <= felles) : r.dager,
    unntak: felles ? r.unntak.filter((d) => d <= felles) : r.unntak,
  });
  return [til(a), til(b)];
}

/**
 * Om forskjellen mellom to versjoner bare er enkeltdager: rammen og gjentakelsens regel er de samme, og noen, men
 * ikke alle, dagene har et annet klokkeslett, en annen merknad eller lås, eller er tatt ut eller inn (et unntak i
 * perioden). Da er det dagene som er endret for seg, ikke registreringen (#957 §6).
 */
export function bareEnkeltdager(a: Registrering | null, b: Registrering | null): boolean {
  if (!a || !b) return false;
  if (a.gjentakelse?.serie !== b.gjentakelse?.serie || JSON.stringify(a.gjentakelse?.deler ?? null) !== JSON.stringify(b.gjentakelse?.deler ?? null)) return false;
  const par = sammeRamme(a, b);
  if (!par) return false;
  const [x, y] = par.map((r) => new Map(r.dager.map((d) => [d.dato, d] as const))) as [Map<IsoDate, Registreringsdag>, Map<IsoDate, Registreringsdag>];
  const alle = new Set([...x.keys(), ...y.keys()]);
  const endret = [...alle].filter((d) => !x.has(d) || !y.has(d) || !sammeInnhold(x.get(d)!, y.get(d)!)).length;
  return endret > 0 && endret < alle.size;
}

/** Er registreringen flere dager (eller på ubestemt tid)? */
export const flereDager = (r: Registrering | null): boolean => !!r && (!!r.apen || r.dager.length > 1);

// --- Handlingene og versjonene ------------------------------------------------------------------

export type Handlingsart = 'manuell' | 'automatisk' | 'publisering' | 'tilbaketrekking' | 'gjenoppretting';

/** Det som ga en versjon: når, hvem og hva slags. */
export interface Handling {
  kl: string;
  /** Plassen i `aktorer`, når en konto gjorde endringen. */
  aktor?: number;
  art: Handlingsart;
  /** Hvor en automatisk endring kom fra (og `fordeling` for vakter fra forslaget i en publisering). */
  opphav?: Opphav;
  /** Gjenopprettingen, med tilstanden som ble valgt. */
  gjenoppretting?: Gjenopprettingsrad;
  /** En vakt som gikk fra eller til en annen medarbeider i den samme handlingen. */
  motpart?: { retning: 'fra' | 'til' | 'bytte'; medarbeidere: string[] };
}

/** Registreringen på en dato etter en handling. `i` er plassen i tidslinjen; -1 er før den eldste handlingen som finnes. */
export interface Versjon {
  i: number;
  /** Datoen versjonen er lest fra (en flyttet periode følges til der den sto). */
  anker: IsoDate;
  registrering: Registrering | null;
  /** Handlingen som ga versjonen; den eldste versjonen har ingen. */
  handling?: Handling;
  /** Handlingen flyttet registreringen hit fra et annet sted. */
  flyttet?: boolean;
}

/** En hendelse i en historikk: én eller flere handlinger slått sammen, med tilstanden før og etter. */
export interface Samlet<V> {
  foer: V;
  etter: V;
  /** Handlingene i hendelsen, eldst først (flere når de er slått sammen). */
  ledd: V[];
  /** Sluttresultatet er likt utgangspunktet: vises ikke i den vanlige historikken. */
  uendret: boolean;
}

/** En hendelse i historikken for en registrering i kalenderen. */
export type Hendelse = Samlet<Versjon>;

export interface Historikkvalg {
  /** En dag uten arbeid som forløpene går over når den er tom (`brodager` i forlop.ts). */
  fridag: (dato: IsoDate) => boolean;
  /** Statusen kan stå flere ganger samme dag (Møte): bare dagene i den samme serien er ett forløp (`Kjent.flere`, #1028). */
  flere?: (status: string) => boolean;
}

/** Så langt til siden for en registrering kan en handling endre den (forløpene går høyst 31 fridager). */
const KANT = 35;

const erPeriodeform = (deler: readonly Seriedel[]): boolean => deler.length > 0 && deler.every((d) => d.regel.frekvens === 'dag' && d.regel.intervall === 1);

const fikk = (r: Pick<Loggrad, 'foer' | 'etter'>): string | undefined => (r.etter && r.etter.status !== r.foer?.status ? r.etter.status : undefined);
const mistet = (r: Pick<Loggrad, 'foer' | 'etter'>): string | undefined => (r.foer && r.foer.status !== r.etter?.status ? r.foer.status : undefined);

/** Historikken for én medarbeider, lest av svaret fra `personal_registreringshistorikk`. */
export interface Registreringshistorikk {
  data: Registreringsdata;
  /** Tidspunktene for handlingene, eldst først. */
  tider: readonly string[];
  /** Cellen etter handling `i` (-1: før den eldste). */
  tilstand: (dato: IsoDate, i: number) => Celletilstand | undefined;
  /** Registreringen på datoen etter handling `i`. */
  registrering: (dato: IsoDate, i: number) => Registrering | null;
  /** Versjonene av registreringen på datoen, nyest først; den første er slik den står nå. */
  versjoner: (dato: IsoDate) => Versjon[];
  /** Radene for dagen etter handling `i`. */
  endretEtter: (dato: IsoDate, i: number) => number[];
  /** Delene og unntakene serien hadde etter handling `i`. */
  bilde: (serie: string, i: number) => { deler: Seriedel[]; unntak: Pick<Serieunntak, 'dato' | 'art'>[] } | undefined;
}

export function lesHistorikk(data: Registreringsdata, valg: Historikkvalg): Registreringshistorikk {
  const M = data.medarbeider;
  const egne = data.rader.filter((r) => r.medarbeider === M).sort((a, b) => sammenlignKl(a.kl, b.kl) || a.id - b.id);
  const andre = data.rader.filter((r) => r.medarbeider !== M);
  const mine = data.serier.filter((b) => b.medarbeider === M);
  const tider = [...new Set([...egne.map((r) => r.kl), ...mine.filter((b) => b.deler).map((b) => b.kl)])].sort(sammenlignKl);
  const nr = new Map(tider.map((kl, i) => [kl, i] as const));
  const siste = tider.length - 1;

  const perDato = new Map<IsoDate, { i: number; rad: Loggrad }[]>();
  const perTid = new Map<number, Loggrad[]>();
  for (const rad of egne) {
    const i = nr.get(rad.kl)!;
    perDato.set(rad.dato, [...(perDato.get(rad.dato) ?? []), { i, rad }]);
    perTid.set(i, [...(perTid.get(i) ?? []), rad]);
  }
  const naa = new Map(data.celler.map((c) => [c.dato, c] as const));
  const bilder = new Map<string, { i: number; deler: Seriedel[]; unntak: Pick<Serieunntak, 'dato' | 'art'>[] }[]>();
  const bildeEndret = new Set<number>();
  for (const b of [...mine].sort((x, y) => sammenlignKl(x.kl, y.kl))) {
    if (!b.deler) continue;
    const i = nr.get(b.kl)!;
    bilder.set(b.serie, [...(bilder.get(b.serie) ?? []), { i, deler: b.deler, unntak: b.unntak ?? [] }]);
    bildeEndret.add(i);
  }
  const utvidet = new Set(mine.filter((b) => b.hendelse === 'utvidelse').map((b) => b.kl));
  const publisert = new Set(data.publiseringer.map((p) => p.kl));
  const trukket = new Set(data.publiseringer.flatMap((p) => (p.trukket ? [p.trukket] : [])));

  const radFor = (dato: IsoDate, i: number) => {
    const r = perDato.get(dato);
    if (!r) return undefined;
    let funnet: { i: number; rad: Loggrad } | undefined;
    for (const x of r) {
      if (x.i > i) break;
      funnet = x;
    }
    return funnet;
  };
  const tilstand = (dato: IsoDate, i: number): Celletilstand | undefined => {
    const r = perDato.get(dato);
    if (!r) {
      const c = naa.get(dato);
      if (!c) return undefined;
      const { dato: _d, id: _i, serie: _s, aktivitet: _a, ...t } = c;
      return t;
    }
    const x = radFor(dato, i);
    return x ? x.rad.etter : r[0]!.rad.foer;
  };
  const fraAktivitet = (dato: IsoDate, i: number): boolean => {
    const r = perDato.get(dato);
    if (!r) return !!naa.get(dato)?.aktivitet;
    return radFor(dato, i)?.rad.opphav === 'aktivitet';
  };
  const bilde = (serie: string, i: number) => {
    let funnet: { deler: Seriedel[]; unntak: Pick<Serieunntak, 'dato' | 'art'>[] } | undefined;
    for (const b of bilder.get(serie) ?? []) {
      if (b.i > i) break;
      funnet = b;
    }
    return funnet;
  };
  /** Serien dagen var en forekomst i etter handling `i`. */
  // Seriene en forekomst på datoen kan høre til: det valgte sporets først, ikke de andre registreringenes (#1028).
  const serierPaa = (dato: IsoDate): string[] => {
    const sp = data.serieSpor?.[dato];
    if (!sp) return [...bilder.keys()];
    return [...(sp.egen && bilder.has(sp.egen) ? [sp.egen] : []), ...[...bilder.keys()].filter((x) => x !== sp.egen && !sp.andre.includes(x))];
  };
  const medlem = (dato: IsoDate, i: number): string | undefined => {
    const status = tilstand(dato, i)?.status;
    if (!status) return undefined;
    for (const serie of serierPaa(dato)) {
      const b = bilde(serie, i);
      const del = b && delPaa(b.deler, dato);
      // En periode (hver dag, uten slutt i regelen) gir hver dag i delen; en gjentakelse bare forekomstene sine, også
      // når den teller dager («hver tredje dag», et antall ganger): dagen etter den siste hører ikke til den (#1107).
      if (del && del.status === status && ((erPeriodeform([del]) && del.regel.slutt.type === 'aldri') || erForekomst(del.anker, del.regel, dato)) && !b.unntak.some((u) => u.dato === dato)) return serie;
    }
    return undefined;
  };
  /** Unntaket datoen var i en serie med statusen etter handling `i`. */
  const unntaksart = (dato: IsoDate, i: number, status: string): Serieunntak['art'] | undefined => {
    for (const serie of serierPaa(dato)) {
      const b = bilde(serie, i);
      const u = b?.unntak.find((x) => x.dato === dato);
      if (b && u && delPaa(b.deler, dato)?.status === status) return u.art;
    }
    return undefined;
  };
  const erUnntak = (dato: IsoDate, i: number, status: string): boolean => !!unntaksart(dato, i, status);
  /**
   * Et uttrykkelig unntak i perioden: dagen ble fjernet eller endret for seg, eller sto med noe annet. En tom
   * dag serien hoppet over da den ble skrevet (en fridag statusen ikke gjelder), er ikke et unntak å vise.
   */
  const uttrykkeligUnntak = (dato: IsoDate, i: number, status: string): boolean => {
    const art = unntaksart(dato, i, status);
    return art === 'slettet' || art === 'endret' || (!!art && !!tilstand(dato, i));
  };

  // Periodene over fridager som én handling skrev: dagene på hver side av et opphold fikk statusen i den samme
  // handlingen (en vaktperiode over helgen). Databasen fører ikke de uttrykkelige periodene bakover i tid, så dette
  // er det nærmeste historikken kommer; ellers gjelder regelen om to arbeidsdager på hver side (#951).
  const uttrykkeligeVed = new Map<string, Uttrykkelig[]>();
  const datoerMedRader = [...perDato.keys()].sort();
  const uttrykkelige = (i: number, status: string): Uttrykkelig[] => {
    const nokkel = `${i}|${status}`;
    const kjent = uttrykkeligeVed.get(nokkel);
    if (kjent) return kjent;
    const ut: Uttrykkelig[] = [];
    let start: IsoDate | undefined;
    let forrige: { dato: IsoDate; i: number } | undefined;
    const avslutt = () => {
      if (start && forrige && forrige.dato > start) ut.push({ status, fra: start, til: forrige.dato });
      start = undefined;
      forrige = undefined;
    };
    for (const d of datoerMedRader) {
      const x = radFor(d, i);
      if (!x || x.rad.etter?.status !== status) {
        if (forrige && d > forrige.dato && tilstand(d, i)) avslutt();
        continue;
      }
      const imellom = forrige ? eachDay(addDays(forrige.dato, 1), addDays(d, -1)) : [];
      if (forrige && forrige.i === x.i && imellom.every((y) => (valg.fridag(y) && !tilstand(y, i)) || tilstand(y, i)?.status === status)) {
        forrige = { dato: d, i: x.i };
        continue;
      }
      avslutt();
      start = d;
      forrige = { dato: d, i: x.i };
    }
    avslutt();
    uttrykkeligeVed.set(nokkel, ut);
    return ut;
  };

  const registrering = (anker: IsoDate, i: number): Registrering | null => {
    if (anker < data.fra || anker > data.til) return null;
    const k: Kjent = {
      status: (d) => tilstand(d, i)?.status,
      fra: data.fra,
      til: data.til,
      bro: valg.fridag,
      innhold: (d) => {
        const serie = medlem(d, i);
        return serie ? { serie } : {};
      },
      unntak: (d, status) => erUnntak(d, i, status),
      uttrykkelig: (status) => uttrykkelige(i, status),
      ...(valg.flere ? { flere: valg.flere } : {}),
    };
    const f = forlopRundt(k, anker);
    if (!f) return null;
    const dager: Registreringsdag[] = [];
    for (const d of eachDay(f.fra, f.til)) {
      const t = tilstand(d, i);
      if (t?.status !== f.status) continue;
      dager.push({ dato: d, ...(t.tid ? { tid: t.tid } : {}), ...(t.merknad ? { merknad: t.merknad } : {}), ...(t.laast ? { laast: true } : {}) });
    }
    const b = f.serie ? bilde(f.serie, i) : undefined;
    const sisteDel = b?.deler[b.deler.length - 1];
    const apen = !!b && !!sisteDel && !sisteDel.til && erPeriodeform(b.deler);
    const egen = medlem(anker, i);
    const eb = egen ? bilde(egen, i) : undefined;
    return {
      status: f.status,
      fra: f.fra,
      til: f.til,
      ...(apen ? { apen: true } : {}),
      dager,
      unntak: (f.unntak ?? []).filter((d) => uttrykkeligUnntak(d, i, f.status)),
      ...(f.serie ? { serie: f.serie } : {}),
      ...(egen && eb && !erPeriodeform(eb.deler) ? { gjentakelse: { serie: egen, deler: eb.deler, unntak: eb.unntak } } : {}),
      ...(fraAktivitet(anker, i) ? { aktivitet: true } : {}),
      ...(dager.some((d) => tilstand(d.dato, i)?.fritak) ? { fritak: true } : {}),
    };
  };

  const spenn = new Map<number, { min: IsoDate; max: IsoDate }>();
  for (const [i, rader] of perTid) {
    const d = rader.map((r) => r.dato).sort();
    spenn.set(i, { min: d[0]!, max: d[d.length - 1]! });
  }
  /** Kan handling `i` ha endret registreringen (eller den tomme dagen)? */
  const berorer = (i: number, v: Registrering | null, anker: IsoDate): boolean => {
    if (bildeEndret.has(i)) return true;
    const s = spenn.get(i);
    return !!s && s.max >= addDays(v ? v.fra : anker, -KANT) && s.min <= addDays(v ? v.til : anker, KANT);
  };

  const handlingVed = (i: number, datoer: ReadonlySet<IsoDate>): Handling => {
    const kl = tider[i]!;
    const rader = perTid.get(i) ?? [];
    const aktuelle = rader.filter((r) => datoer.has(r.dato));
    const grunnlag = aktuelle.length ? aktuelle : rader;
    // Eldre rader har ikke opphavet: en ny forekomst i handlingen som utvidet horisonten, er gjentakelsens.
    const opphavAv = (r: Loggrad): Opphav | undefined => r.opphav ?? (utvidet.has(kl) && !r.foer ? 'gjentakelse' : undefined);
    const manuelle = grunnlag.filter((r) => !opphavAv(r));
    const gjenoppretting = data.gjenopprettinger.find((g) => g.kl === kl && g.medarbeider === M);
    const art: Handlingsart = gjenoppretting
      ? 'gjenoppretting'
      : trukket.has(kl)
        ? 'tilbaketrekking'
        : publisert.has(kl)
          ? 'publisering'
          : grunnlag.length && !manuelle.length
            ? 'automatisk'
            : 'manuell';
    const aktor = (manuelle.find((r) => r.aktor !== undefined) ?? grunnlag.find((r) => r.aktor !== undefined))?.aktor;
    const opphav = grunnlag.length && !manuelle.length ? opphavAv(grunnlag[0]!) : undefined;
    // En vakt som gikk mellom medarbeidere i handlingen: den samme statusen på den samme datoen hos en annen.
    const fra = new Set<string>();
    const til = new Set<string>();
    const samtidige = andre.filter((o) => o.kl === kl);
    for (const r of grunnlag)
      for (const o of samtidige) {
        if (o.dato !== r.dato) continue;
        if (fikk(r) && mistet(o) === fikk(r)) fra.add(o.medarbeider);
        if (mistet(r) && fikk(o) === mistet(r)) til.add(o.medarbeider);
      }
    const motpart: Handling['motpart'] =
      fra.size && til.size
        ? { retning: 'bytte', medarbeidere: [...new Set([...fra, ...til])].sort() }
        : fra.size
          ? { retning: 'fra', medarbeidere: [...fra].sort() }
          : til.size
            ? { retning: 'til', medarbeidere: [...til].sort() }
            : undefined;
    return {
      kl,
      ...(aktor !== undefined && opphav !== 'gjentakelse' && opphav !== 'aktivitet' && opphav !== 'system' ? { aktor } : {}),
      art,
      ...(opphav ? { opphav } : {}),
      ...(gjenoppretting ? { gjenoppretting } : {}),
      ...(motpart ? { motpart } : {}),
    };
  };

  /** Datoen handling `i` flyttet statusen fra: den nærmeste dagen som mistet den, når noen gjorde det. */
  const flyttetFra = (i: number, status: string, anker: IsoDate): IsoDate | undefined => {
    const kilder = (perTid.get(i) ?? []).filter((r) => mistet(r) === status).map((r) => r.dato);
    return kilder.sort((a, b) => Math.abs(diffDays(anker, a)) - Math.abs(diffDays(anker, b)))[0];
  };

  const versjoner = (dato: IsoDate): Versjon[] => {
    const ut: Versjon[] = [];
    let anker = dato;
    let v = registrering(anker, siste);
    for (let i = siste; i >= 0; i--) {
      if (!berorer(i, v, anker)) continue;
      let forAnker = anker;
      let forrige = registrering(anker, i - 1);
      let flyttet = false;
      if (!forrige && v) {
        const kilde = flyttetFra(i, v.status, anker);
        const der = kilde ? registrering(kilde, i - 1) : null;
        if (kilde && der) {
          forAnker = kilde;
          forrige = der;
          flyttet = true;
        }
      }
      if (sammeRegistrering(forrige, v)) continue;
      const datoer = new Set([...(v?.dager ?? []), ...(forrige?.dager ?? [])].map((d) => d.dato));
      datoer.add(anker);
      ut.push({ i, anker, registrering: v, handling: handlingVed(i, datoer), ...(flyttet ? { flyttet: true } : {}) });
      v = forrige;
      anker = forAnker;
    }
    ut.push({ i: -1, anker, registrering: v });
    return ut;
  };

  const endretEtter = (dato: IsoDate, i: number): number[] => (perDato.get(dato) ?? []).filter((x) => x.i > i).map((x) => x.i);

  return { data, tider, tilstand, registrering, versjoner, endretEtter, bilde };
}

/** Om to handlinger etter hverandre vises som én hendelse (#957 §2). */
function slaasSammen(a: Handling, b: Handling): boolean {
  return a.art === 'manuell' && b.art === 'manuell' && !a.motpart && !b.motpart && a.aktor !== undefined && a.aktor === b.aktor && innenGrupperingstiden(a.kl, b.kl);
}

/** Om to endringer av den samme personen er så nær hverandre i tid at de vises som én (#957 §2). */
export const innenGrupperingstiden = (foerste: string, neste: string): boolean => ms(neste) - ms(foerste) < GRUPPERINGSTID_MS;

/**
 * Hendelsene en historikk viser, nyest først, av versjonene (nyest først, den eldste uten handling). To versjoner
 * etter hverandre blir én hendelse når `sammen` sier det; `like` sier om sluttresultatet er utgangspunktet. Den
 * samme grupperingen for registreringene i kalenderen og for de felles aktivitetene.
 */
export function samleHendelser<V>(versjoner: readonly V[], sammen: (forrige: V, denne: V) => boolean, like: (a: V, b: V) => boolean): Samlet<V>[] {
  const ut: Samlet<V>[] = [];
  for (let k = versjoner.length - 2; k >= 0; k--) {
    const denne = versjoner[k]!;
    const forrige = ut[ut.length - 1];
    if (forrige && sammen(forrige.ledd[forrige.ledd.length - 1]!, denne)) {
      forrige.ledd.push(denne);
      forrige.etter = denne;
    } else ut.push({ foer: versjoner[k + 1]!, etter: denne, ledd: [denne], uendret: false });
  }
  for (const h of ut) h.uendret = like(h.foer, h.etter);
  return ut.reverse();
}

/** Hendelsene historikken viser, nyest først, av versjonene (`Registreringshistorikk.versjoner`). */
export const hendelser = (versjoner: readonly Versjon[]): Hendelse[] =>
  samleHendelser(
    versjoner,
    (a, b) => !!a.handling && !!b.handling && slaasSammen(a.handling, b.handling),
    (a, b) => sammeRegistrering(a.registrering, b.registrering),
  );

// --- Gjenopprettingen ---------------------------------------------------------------------------

/** Henvisningen `personal_gjenopprett` fører: hvem, omfanget, datoene og tilstanden som ble valgt. */
export interface Gjenopprettingsmerke {
  medarbeider: string;
  omfang: Gjenopprettingsomfang;
  fra: IsoDate;
  til?: IsoDate;
  tilstand_kl: string;
  tilstand_foer?: boolean;
}

/** Det en gjenoppretting betyr mot kalenderen nå, før planen (`planleggPeriode`) regner konsekvensene. */
export interface Gjenopprettingsforslag {
  omfang: Gjenopprettingsomfang;
  /** Det som gjenopprettes (uten: «ingen registrering»), og registreringen den erstatter når den er den samme senere. */
  maal: Registrering | null;
  naa: Registrering | null;
  /** Periodeendringen; `null` når kalenderen alt står slik. */
  operasjon: Periodeoperasjon | null;
  /** Valg planen skal regnes med uansett (en enkeltdag erstatter det som står: forhåndsvisningen er bekreftelsen). */
  valg: Periodevalg;
  merke: Gjenopprettingsmerke;
  /** Dagene registreringen har nå som ikke var med (lagt til eller flyttet hit senere): de fjernes. */
  fjernes: IsoDate[];
  /**
   * Dagene som er endret for seg etter versjonen uten å ha fått en annen status: fjernet, eller med et annet
   * klokkeslett eller en annen merknad (også dager som fortsatt er med i registreringen). Tom når de er det eneste
   * som skiller: da er det dem som gjenopprettes.
   */
  nyere: IsoDate[];
  /** Dagene registreringen har nå med en annen status, som får den tidligere statusen tilbake. */
  erstattes: IsoDate[];
  /** Statusen kom fra en aktivitet: den gjenopprettes som en vanlig status. */
  utenAktivitet?: boolean;
  /** Tilstanden hadde administrativt vaktfritak, som ikke gjenopprettes. */
  utenFritak?: boolean;
  /**
   * Dagen har nå en status fra en felles aktivitet, som ikke fjernes eller erstattes her (medarbeideren slår den av
   * for seg). I en periode finner planen dagene (`Gjenopprettingsvirkning.aktivitet`).
   */
  fraAktivitet?: boolean;
  /** En dag som gjenopprettes for seg, har nå også andre registreringer enn den som gjenopprettes (#1028). */
  andreSpor?: boolean;
}

/**
 * Skal forhåndsvisningen spørre om de nyere registreringene («Behold» eller «Erstatt»)? Når planen selv trenger
 * valget, og når en dag som gjenopprettes for seg, har andre registreringer som måtte gå ut for at statusen skal
 * få plass (#1107): `valg` i forslaget bekrefter bare at registreringen selv erstattes, aldri de andre.
 * `basis` er planen regnet med forslagets valg.
 */
export function sporOmNyere(f: Pick<Gjenopprettingsforslag, 'andreSpor'>, basis: { trengerValg: readonly string[]; andre: readonly unknown[] }): boolean {
  return basis.trengerValg.includes('andre') || (!!f.andreSpor && basis.andre.length > 0);
}

/** Er versjonen den eldste: slik det sto før den eldste endringen som er oppbevart (ingen handling er kjent)? */
export const erEldste = (v: Pick<Versjon, 'i'>): boolean => v.i < 0;

/** Omfangene som gir mening for versjonen, i rekkefølgen de tilbys (#957 §5–7). */
export function gjenopprettingsomfang(versjoner: readonly Versjon[], k: number, dato: IsoDate, iDag: IsoDate): Gjenopprettingsomfang[] {
  const v = versjoner[k];
  const naa = versjoner[0]?.registrering ?? null;
  if (!v || k < 1) return [];
  const maal = v.registrering;
  if (sammeRegistrering(maal, naa)) return [];
  if (!maal) {
    const sammenhengende = versjoner.slice(0, k).every((x) => x.registrering);
    return sammenhengende && flereDager(naa) && !naa?.gjentakelse ? ['dag', 'periode'] : ['dag'];
  }
  // Den eldste versjonen er lest av det som sto før den eldste endringen som er oppbevart. Innholdet dag for dag er
  // sikkert, men hva dagene hørte til (perioden, gjentakelsen), er ikke ført så langt tilbake: bare dagen tilbys,
  // ingen periode satt sammen på nytt (#957 §11).
  if (erEldste(v)) return maal.dager.some((d) => d.dato === dato) ? ['dag'] : [];
  if (maal.gjentakelse) {
    const ut: Gjenopprettingsomfang[] = ['forekomst'];
    if (flereDager(maal)) ut.push('periode');
    ut.push('fremtidige');
    // «Hele gjentakelsen» gjelder fra i dag, som «denne og fremtidige» gjør når datoen er i dag eller før.
    if (dato > iDag) ut.push('gjentakelse');
    return ut;
  }
  const paaDagen = maal.dager.some((d) => d.dato === dato);
  if (flereDager(maal)) return paaDagen ? ['dag', 'periode'] : ['periode'];
  // Én dag: på datoen selv gjelder den bare dagen; en registrering som ble flyttet, gjenopprettes der den sto.
  return paaDagen ? ['dag'] : ['periode'];
}

const storst = (a: IsoDate, b: IsoDate) => (a > b ? a : b);

/** Sammenhengende grupper av datoene, målt i registreringens egne dager. */
function grupper(datoer: readonly IsoDate[], alle: readonly IsoDate[]): { fra: IsoDate; til: IsoDate }[] {
  const med = new Set(datoer);
  const ut: { fra: IsoDate; til: IsoDate }[] = [];
  let aapen: { fra: IsoDate; til: IsoDate } | undefined;
  for (const d of alle) {
    if (!med.has(d)) {
      aapen = undefined;
      continue;
    }
    if (aapen) aapen.til = d;
    else ut.push((aapen = { fra: d, til: d }));
  }
  return ut;
}

/**
 * Gjenopprettingen av versjon `k` (i `versjoner`, der 0 er slik det står nå)
 * med omfanget, sett fra datoen historikken ble åpnet for.
 *
 * - `dag`: bare dagen får innholdet den hadde (eller blir tom). En dag som er
 *   et unntak i en periode med statusen, knyttes til perioden igjen.
 * - `periode`: registreringen blir slik den sto. Dagene den senere har fått
 *   (forlenget, flyttet) fjernes, unntatt dager som alt hadde statusen da (en
 *   annen registrering den senere er slått sammen med). Dager som senere er
 *   endret for seg (en annen status, fjernet, eller med et annet klokkeslett
 *   eller en annen merknad, også når de fortsatt er med i perioden), er
 *   nyere registreringer: planen spør, og med «Behold» står de som de er.
 *   Er slike enkeltdager det eneste som skiller, er det dem som
 *   gjenopprettes.
 * - `forekomst`, `fremtidige`, `gjentakelse`: forekomsten knyttes til
 *   gjentakelsen igjen, eller regelen og unntakene settes tilbake fra datoen
 *   (fra i dag for hele gjentakelsen).
 */
export function gjenoppretting(h: Registreringshistorikk, versjoner: readonly Versjon[], k: number, omfang: Gjenopprettingsomfang, dato: IsoDate, iDag: IsoDate): Gjenopprettingsforslag {
  const M = h.data.medarbeider;
  const v = versjoner[k]!;
  const maal = v.registrering;
  const sisteI = h.tider.length - 1;
  // Tilstanden gjaldt til rett før handlingen som ga den neste versjonen.
  const iT = versjoner[k - 1]!.i - 1;
  const merkeTid = v.i >= 0 ? { tilstand_kl: h.tider[v.i]! } : { tilstand_kl: h.tider[versjoner[k - 1]!.i]!, tilstand_foer: true };
  const sammenhengende = versjoner.slice(0, k).every((x) => x.registrering);
  const etterfolger = sammenhengende ? versjoner[0]!.registrering : null;
  const fortid = (d: IsoDate) => d < iDag;
  const ref = (r: Registrering): Periodereferanse => ({ medarbeider: M, status: r.status, fra: r.fra, ...(r.apen ? {} : { til: r.til }), ...(r.serie ? { serie: r.serie } : {}) });
  const dagAv = (d: IsoDate, t: Celletilstand): Registreringsdag => ({ dato: d, ...(t.tid ? { tid: t.tid } : {}), ...(t.merknad ? { merknad: t.merknad } : {}), ...(t.laast ? { laast: true } : {}) });
  const flere = (ops: Enkeltoperasjon[]): Periodeoperasjon | null => (ops.length > 1 ? { art: 'flere', operasjoner: ops } : (ops[0] ?? null));
  const tom = { fjernes: [] as IsoDate[], nyere: [] as IsoDate[], erstattes: [] as IsoDate[] };
  // Med flere registreringer på dagene: registreringen som gjenopprettes, slik den står nå, så planen endrer den og lar
  // de andre stå (#1028).
  const ider = (datoer: readonly IsoDate[]): { oppforinger?: string[] } => {
    const x = h.data.flereSpor ? datoer.flatMap((d) => h.data.celler.find((c) => c.dato === d)?.id ?? []) : [];
    return x.length ? { oppforinger: x } : {};
  };

  if (omfang === 'dag' || omfang === 'forekomst') {
    const t = h.tilstand(dato, iT);
    const c = h.tilstand(dato, sisteI);
    const merke: Gjenopprettingsmerke = { medarbeider: M, omfang, fra: dato, til: dato, ...merkeTid };
    const naa = h.registrering(dato, sisteI);
    const grunn = { omfang, naa, merke, ...tom };
    if (!t) {
      // Dagen blir stående uten registreringen: ingenting annet erstattes, heller ikke det som står på de andre dagene
      // i perioden dagen tas ut av (#1107).
      const felles = { ...grunn, valg: { andre: 'behold' as const } };
      if (!c || !naa) return { ...felles, maal: null, operasjon: null };
      if (h.data.celler.find((x) => x.dato === dato)?.aktivitet) return { ...felles, maal: null, operasjon: null, fraAktivitet: true };
      // Fra i dag fjernes dagen gjennom perioden når hele perioden er én serie (dagen blir et unntak i den). Ellers
      // fjernes registreringen selv (etter ID-en når dagen har flere, #1028): før i dag, og når perioden er satt sammen
      // av flere registreringer. Da er det bare dagen som endres, og resten av perioden skrives ikke på nytt (#1107).
      const op: Enkeltoperasjon =
        fortid(dato) || !naa.serie
          ? { art: 'gjenopprett', medarbeider: M, status: c.status, fra: dato, til: dato, dager: [], naa: { status: c.status, fjernes: [dato] }, ...ider([dato]) }
          : { art: 'fjern', periode: ref(naa), fra: dato, til: dato };
      return { ...felles, maal: null, operasjon: op };
    }
    // Registreringen selv erstattes uten spørsmål (valget er bekreftelsen serveren krever). Har dagen også andre
    // registreringer (#1028), er de ikke en del av det som gjenopprettes: forhåndsvisningen spør før noen av dem
    // erstattes (`sporOmNyere`, #1107).
    const felles = { ...grunn, valg: { andre: 'erstatt' as const }, ...(h.data.andreNaa?.includes(dato) ? { andreSpor: true } : {}) };
    const dag = dagAv(dato, t);
    const enkel: Registrering = { status: t.status, fra: dato, til: dato, dager: [dag], unntak: [] };
    const ekstra = { ...(maal?.aktivitet ? { utenAktivitet: true } : {}), ...(t.fritak ? { utenFritak: true } : {}) };
    if (c && c.status === t.status && sammeInnhold(c, t)) return { ...felles, maal: enkel, operasjon: null, ...ekstra };
    // Registreringen dagen har nå, er en status fra en felles aktivitet: en gjenoppretting erstatter den ikke
    // (docs/personal.md §8.7, A-REV-14). Planen gjør det samme når det er en annen registrering samme dag som har den.
    if (c && h.data.celler.find((x) => x.dato === dato)?.aktivitet) return { ...felles, maal: enkel, operasjon: null, fraAktivitet: true, ...ekstra };
    // Forekomsten i en gjentakelse som fortsatt har datoen som unntak med det samme innholdet: den knyttes til igjen.
    if (omfang === 'forekomst' && maal?.gjentakelse && !fortid(dato)) {
      const serie = maal.gjentakelse.serie;
      const b = h.bilde(serie, sisteI);
      const del = b && delPaa(b.deler, dato);
      if (b && del && del.status === t.status && sammeTid(del.tid, t.tid) && (del.merknad ?? '') === (t.merknad ?? '') && b.unntak.some((u) => u.dato === dato)) {
        const op: Enkeltoperasjon = {
          art: 'gjenopprett',
          medarbeider: M,
          status: t.status,
          fra: dato,
          til: dato,
          dager: [dag],
          gjentakelse: { serie, deler: b.deler, unntak: b.unntak.filter((u) => u.dato !== dato) },
        };
        return { ...felles, maal: enkel, operasjon: op, ...ekstra };
      }
    }
    // En dag i en periode med statusen (et unntak, eller dagen selv med et annet innhold) skrives gjennom perioden.
    const periode = !fortid(dato) && naa?.serie && !naa.gjentakelse && naa.status === t.status ? naa : null;
    const rundt = periode ?? (!fortid(dato) ? periodeMedUnntak(h, dato, t.status, sisteI) : null);
    const op: Enkeltoperasjon = rundt?.serie
      ? { art: 'gjenopprett', medarbeider: M, status: t.status, fra: rundt.fra, ...(rundt.apen ? {} : { til: rundt.til }), dager: [dag], naa: { status: t.status, serie: rundt.serie } }
      : { art: 'gjenopprett', medarbeider: M, status: t.status, fra: dato, til: dato, dager: [dag], ...ider([dato]) };
    return { ...felles, maal: enkel, operasjon: op, ...ekstra };
  }

  if (omfang === 'fremtidige' || omfang === 'gjentakelse') {
    const g = maal!.gjentakelse!;
    const start = omfang === 'gjentakelse' ? iDag : storst(dato, iDag);
    const naaBilde = h.bilde(g.serie, sisteI);
    // Planen setter delene og unntakene tilbake fra datoen; det som gjaldt før den, står.
    const fra = (b: { deler: Seriedel[]; unntak: Pick<Serieunntak, 'dato' | 'art'>[] }) => JSON.stringify([delerFra(b.deler, start), b.unntak.filter((u) => u.dato >= start)]);
    const uendret = !!naaBilde && fra(naaBilde) === fra(g);
    const op: Enkeltoperasjon = { art: 'gjenopprett', medarbeider: M, status: maal!.status, fra: start, dager: [], gjentakelse: { serie: g.serie, deler: g.deler, unntak: g.unntak } };
    return {
      omfang,
      maal,
      naa: versjoner[0]!.registrering,
      operasjon: uendret ? null : op,
      valg: {},
      merke: { medarbeider: M, omfang, fra: start, ...merkeTid },
      ...tom,
    };
  }

  // Hele registreringen.
  const naa = etterfolger;
  const maaldager = new Map((maal?.dager ?? []).map((d) => [d.dato, d] as const));
  // En periode på ubestemt tid fortsetter etter den siste dagen som var skrevet.
  const iMaal = (d: IsoDate) => maaldager.has(d) || (!!maal?.apen && d > maal.til);
  const naadatoer = (naa?.dager ?? []).map((d) => d.dato);
  const annen = !!naa && !!maal && naa.status !== maal.status;
  // En dag registreringen har nå, som ikke var med, men som alt hadde statusen da: en annen registrering den er slått sammen med.
  const beholdt = new Set(naadatoer.filter((d) => !iMaal(d) && h.tilstand(d, iT)?.status === naa!.status));
  const fjernes = naadatoer.filter((d) => !iMaal(d) && !beholdt.has(d));
  const erstattes = annen ? naadatoer.filter(iMaal) : [];
  /** Er to tilstander av en dag like: begge tomme, eller den samme statusen med det samme innholdet? */
  const sammeCelle = (a: Celletilstand | undefined, b: Celletilstand | undefined): boolean => (!a && !b) || (!!a && !!b && a.status === b.status && sammeInnhold(a, b));
  /**
   * Er dagen, slik den står nå, satt for seg etter versjonen? Det er den når en handling som ga den dette innholdet,
   * bare endret enkeltdager i registreringen (`bareEnkeltdager`) eller ikke gjaldt registreringen. Det holder at én
   * slik handling finnes: når en gjenoppretting angres, står dagen igjen slik den ble satt for seg, selv om det er
   * angringen, som gjelder hele registreringen, som skrev den sist.
   */
  const sattForSeg = (d: IsoDate): boolean => {
    const naacelle = h.tilstand(d, sisteI);
    return h.endretEtter(d, iT).some((i) => {
      if (!sammeCelle(h.tilstand(d, i), naacelle)) return false;
      const x = versjoner.findIndex((y) => y.i === i);
      if (x < 0 || x >= k) return true;
      const foer = versjoner[x + 1]?.registrering ?? null;
      const da = versjoner[x]!.registrering;
      return ![foer, da].some((r) => r?.dager.some((y) => y.dato === d)) || bareEnkeltdager(foer, da);
    });
  };
  /** Står dagen nå med statusen og innholdet fra versjonen? */
  const somDa = (d: IsoDate): boolean => {
    const c = h.tilstand(d, sisteI);
    return !!c && c.status === maal!.status && sammeInnhold(c, maaldager.get(d)!);
  };
  // Dagene som er endret for seg etter versjonen: fjernet, eller med et annet klokkeslett eller en annen merknad,
  // også når de fortsatt er en del av registreringen. En annen status finner planen selv (`andre`).
  const forSeg = [...maaldager.keys()].filter((d) => {
    const c = h.tilstand(d, sisteI);
    return (!c || c.status === maal!.status) && !somDa(d) && sattForSeg(d);
  });
  // Er de det eneste som skiller, er det dem som gjenopprettes: det er ikke noe annet å beholde dem i.
  const annet = !naa || annen || !!maal?.apen !== !!naa.apen || fjernes.length > 0 || [...maaldager.keys()].some((d) => !forSeg.includes(d) && !somDa(d));
  const nyere = annet ? forSeg : [];

  const ops: Enkeltoperasjon[] = [];
  const status = maal?.status ?? naa?.status ?? '';
  // Dagene registreringen nå mister: de som fjernes, og med en annen status også de som får den gamle tilbake.
  const bort = [...fjernes, ...erstattes].sort();
  const gj = (dager: Registreringsdag[], ut: IsoDate[], til: IsoDate | undefined): Enkeltoperasjon => {
    const alle = [...dager.map((d) => d.dato), ...ut].sort();
    const egne = nyere.filter((d) => dager.some((x) => x.dato === d));
    return {
      art: 'gjenopprett',
      medarbeider: M,
      status,
      fra: dager[0]?.dato ?? alle[0]!,
      ...(til ? { til } : {}),
      dager,
      ...(naa && ut.length ? { naa: { status: naa.status, fjernes: ut } } : {}),
      ...(egne.length ? { nyere: egne } : {}),
      ...ider(alle),
    };
  };
  // Før i dag: registreringer dag for dag.
  const mp = (maal?.dager ?? []).filter((d) => fortid(d.dato));
  const bp = bort.filter(fortid);
  if (mp.length || bp.length) ops.push(gj(mp, bp, mp[mp.length - 1]?.dato ?? bp[bp.length - 1]));
  // Fra i dag.
  let mf = (maal?.dager ?? []).filter((d) => !fortid(d.dato));
  const bf = bort.filter((d) => !fortid(d));
  const naaFra = naadatoer.filter((d) => !fortid(d));
  const apen = !!maal?.apen;
  if (naa?.serie && !naa.gjentakelse && !annen && maal && !maal.gjentakelse && mf.length) {
    // Perioden er lagret som en serie med den samme statusen: serien skrives om, med dagene den beholder.
    const igjen = naaFra.filter((d) => !bf.includes(d));
    const alle = [...new Set([...igjen, ...mf.map((d) => d.dato)])].sort();
    const egne = nyere.filter((d) => !fortid(d));
    ops.push({
      art: 'gjenopprett',
      medarbeider: M,
      status,
      fra: alle[0]!,
      ...(apen ? {} : { til: alle[alle.length - 1]! }),
      dager: mf,
      naa: { status: naa.status, serie: naa.serie, fjernes: bf },
      ...(egne.length ? { nyere: egne } : {}),
    });
  } else {
    let celler = bf;
    if (naa?.serie && bf.length) {
      // En serie som mister dager: slutten (eller hele perioden) går gjennom serien, dager midt i blir unntak.
      const p = ref(naa);
      const siste = naaFra[naaFra.length - 1];
      if (!naa.gjentakelse && bf.length === naaFra.length) ops.push({ art: 'fjern', periode: p, fra: storst(naa.fra, iDag) });
      else for (const g of grupper(bf, naaFra)) ops.push(!naa.gjentakelse && g.til === siste ? { art: 'fjern', periode: p, fra: g.fra } : { art: 'fjern', periode: p, fra: g.fra, til: g.til });
      celler = [];
    }
    if (maal?.gjentakelse && mf.length) {
      // En sammenhengende periode i en gjentakelse: forekomstene som er unntak nå, og var som regelen, knyttes
      // til gjentakelsen igjen. Resten gjenopprettes som registreringer for seg.
      const g = maal.gjentakelse;
      const b = h.bilde(g.serie, sisteI);
      const tilbake = mf.filter((d) => {
        const del = b && delPaa(b.deler, d.dato);
        return !!b && !!del && del.status === status && sammeTid(del.tid, d.tid) && (del.merknad ?? '') === (d.merknad ?? '') && b.unntak.some((u) => u.dato === d.dato);
      });
      if (b && tilbake.length) {
        const egne = nyere.filter((d) => tilbake.some((x) => x.dato === d));
        ops.push({
          art: 'gjenopprett',
          medarbeider: M,
          status,
          fra: tilbake[0]!.dato,
          til: tilbake[tilbake.length - 1]!.dato,
          dager: tilbake,
          gjentakelse: { serie: g.serie, deler: b.deler, unntak: b.unntak },
          ...(egne.length ? { nyere: egne } : {}),
        });
      }
      // Forekomstene som står som de sto, trenger ingenting.
      mf = mf.filter((d) => {
        if (tilbake.includes(d)) return false;
        const c = h.tilstand(d.dato, sisteI);
        return !(c && c.status === status && sammeInnhold(c, d));
      });
    }
    if (mf.length || celler.length) ops.push(gj(mf, celler, apen && mf.length ? undefined : (mf[mf.length - 1]?.dato ?? celler[celler.length - 1])));
  }

  // Merket dekker også dagene registreringen nå mister (en flyttet periode settes tilbake): serveren godtar bare
  // endringer innenfor merket (#1114, A2H-06).
  const forste = [maal?.fra ?? naa?.fra ?? dato, ...bort].sort()[0]!;
  const slutt = maal ? (maal.apen ? undefined : maal.til) : naa?.apen ? undefined : naa?.til;
  const sisteDag = slutt && [slutt, ...bort].sort().at(-1);
  return {
    omfang,
    maal,
    naa,
    operasjon: flere(ops),
    valg: {},
    merke: { medarbeider: M, omfang, fra: forste, ...(sisteDag ? { til: sisteDag } : {}), ...merkeTid },
    fjernes,
    nyere,
    erstattes,
    ...(maal?.aktivitet ? { utenAktivitet: true } : {}),
    ...(maal?.fritak ? { utenFritak: true } : {}),
  };
}

/**
 * Serieperioden med statusen som har datoen som unntak nå (dagen er tatt ut
 * av perioden, eller har fått en annen status): en enkeltdag som
 * gjenopprettes, knyttes til den igjen.
 */
function periodeMedUnntak(h: Registreringshistorikk, dato: IsoDate, status: string, i: number): Registrering | null {
  for (const steg of [-1, 1] as const) {
    // Naboen i perioden: den nærmeste dagen med statusen til hver side (over helgen og andre unntak).
    for (let n = 1; n <= KANT; n++) {
      const d = addDays(dato, steg * n);
      const r = h.tilstand(d, i)?.status === status ? h.registrering(d, i) : null;
      if (!r?.serie || r.gjentakelse) continue;
      const b = h.bilde(r.serie, i);
      if (b && delPaa(b.deler, dato)?.status === status) return r;
      break;
    }
  }
  return null;
}

/**
 * Omfangene som endrer noe for versjonen (#957 §7: bare valg som gir mening).
 * «Bare denne dagen» tilbys ikke når dagen selv står som den gjorde og det er
 * perioden rundt som er endret. Kan ingenting endres fordi dagen nå har en
 * status fra en felles aktivitet, står det omfanget igjen, så
 * forhåndsvisningen kan si hvorfor. En tom liste: versjonen kan ikke
 * gjenopprettes (kalenderen står alt slik).
 */
export function aktuelleOmfang(h: Registreringshistorikk, versjoner: readonly Versjon[], k: number, dato: IsoDate, iDag: IsoDate): Gjenopprettingsomfang[] {
  const alle = gjenopprettingsomfang(versjoner, k, dato, iDag);
  const forslag = alle.map((o) => gjenoppretting(h, versjoner, k, o, dato, iDag));
  const virksomme = alle.filter((_, i) => forslag[i]!.operasjon);
  if (virksomme.length) return virksomme;
  return alle.filter((_, i) => forslag[i]!.fraAktivitet).slice(0, 1);
}

// --- Den samlede oversikten ---------------------------------------------------------------------

/** Så lenge oppbevares loggene (docs/personal-oppbevaring.md): oversikten henter ikke lenger tilbake. */
export const LOGGOPPBEVARING_MND = 12;
/** Det lengste tidsrommet ett kall til `personal_endringshistorikk` kan gjelde. */
export const LENGSTE_SOK_DOGN = 92;
/** Tidsrommet oversikten viser når den åpnes (#957 §4). */
export const STANDARD_SOK_DAGER = 7;

/**
 * Flere svar fra `personal_endringshistorikk` (sidene av ett søk) som ett: radene én gang hver, og aktørene i
 * én felles liste, så `oversikt` grupperer over sidegrensene.
 */
export function samletHistorikk(sider: readonly Historikkdata[]): Historikkdata {
  const aktorer: Aktor[] = [];
  const plass = new Map<string, number>();
  const rader = new Map<number, Loggrad>();
  const unike = <T>(alle: T[]): T[] => [...new Map(alle.map((x) => [JSON.stringify(x), x] as const)).values()];
  for (const side of sider) {
    const ny = side.aktorer.map((a) => {
      const k = JSON.stringify([a.medarbeider ?? null, a.navn ?? null, a.rolle ?? null]);
      if (!plass.has(k)) plass.set(k, aktorer.push(a) - 1);
      return plass.get(k)!;
    });
    for (const r of side.rader) {
      if (rader.has(r.id)) continue;
      const { aktor, ...resten } = r;
      rader.set(r.id, { ...resten, ...(aktor !== undefined && ny[aktor] !== undefined ? { aktor: ny[aktor]! } : {}) });
    }
  }
  return {
    rader: [...rader.values()],
    aktorer,
    serier: unike(sider.flatMap((s) => s.serier)),
    publiseringer: unike(sider.flatMap((s) => s.publiseringer)),
    gjenopprettinger: unike(sider.flatMap((s) => s.gjenopprettinger)),
  };
}

/** Hva en hendelse i oversikten er (filteret «opprettelser, endringer, slettinger og gjenopprettinger»). */
export type Oversiktsart = 'opprettet' | 'endret' | 'slettet' | 'gjenopprettet';

/** Én dag i en hendelse i oversikten: nettoendringen av cellen. */
export interface Oversiktsdag {
  dato: IsoDate;
  foer?: Celletilstand;
  etter?: Celletilstand;
  /** Registreringen endringen gjelder (den siste ID-en), så historikken åpnes for den (#1028). */
  oppforing?: string;
}

/** En hendelse i oversikten: én medarbeiders dager endret i én handling, eller flere slått sammen. */
export interface Oversiktshendelse {
  nokkel: string;
  medarbeider: string;
  /** Den siste handlingen, og den første når flere er slått sammen. */
  kl: string;
  forsteKl: string;
  aktor?: number;
  art: Handlingsart;
  opphav?: Opphav;
  hva: Oversiktsart;
  /** Datoene endringen gjelder, i stigende rekkefølge, med nettoendringen. */
  dager: Oversiktsdag[];
  /** Antall handlinger hendelsen er slått sammen av. */
  handlinger: number;
  motpart?: Handling['motpart'];
}

const sammeCelle = (a?: Celletilstand, b?: Celletilstand): boolean =>
  !a || !b ? !a && !b : a.status === b.status && sammeInnhold(a, b);

/**
 * Hendelsene i den samlede oversikten, nyest først, av radene fra
 * `personal_endringshistorikk`: per medarbeider og handling, og påfølgende
 * handlinger av den samme personen på overlappende eller tilstøtende datoer
 * slått sammen etter to-minuttersregelen. Dager som ender som de begynte, er
 * ikke med; en hendelse uten dager igjen vises ikke.
 */
export function oversikt(data: Historikkdata): Oversiktshendelse[] {
  const publisert = new Set(data.publiseringer.map((p) => p.kl));
  const trukket = new Set(data.publiseringer.flatMap((p) => (p.trukket ? [p.trukket] : [])));
  const utvidet = new Set(data.serier.filter((b) => b.hendelse === 'utvidelse').map((b) => `${b.medarbeider}|${b.kl}`));
  const per = new Map<string, Loggrad[]>();
  for (const r of [...data.rader].sort((a, b) => sammenlignKl(a.kl, b.kl) || a.id - b.id)) {
    const k = `${r.medarbeider}|${r.kl}`;
    per.set(k, [...(per.get(k) ?? []), r]);
  }
  interface Bit {
    medarbeider: string;
    kl: string;
    forsteKl: string;
    aktor?: number;
    art: Handlingsart;
    opphav?: Opphav;
    /** Per dato, eller per dato og registrering når dagen fikk flere i handlingen (#1028). */
    dager: Map<string, Oversiktsdag>;
    handlinger: number;
    motpart?: Handling['motpart'];
  }
  const biter: Bit[] = [];
  for (const [k, rader] of per) {
    const [medarbeider, kl] = [rader[0]!.medarbeider, rader[0]!.kl];
    const opphavAv = (r: Loggrad): Opphav | undefined => r.opphav ?? (utvidet.has(k) && !r.foer ? 'gjentakelse' : undefined);
    const manuelle = rader.filter((r) => !opphavAv(r));
    const merke = data.gjenopprettinger.some((g) => g.kl === kl && g.medarbeider === medarbeider);
    const art: Handlingsart = merke ? 'gjenoppretting' : trukket.has(kl) ? 'tilbaketrekking' : publisert.has(kl) ? 'publisering' : manuelle.length ? 'manuell' : 'automatisk';
    const opphav = manuelle.length ? undefined : opphavAv(rader[0]!);
    const aktor = art === 'automatisk' ? undefined : (manuelle.find((r) => r.aktor !== undefined) ?? rader.find((r) => r.aktor !== undefined))?.aktor;
    const dager = new Map<string, Oversiktsdag>();
    // En dato er én endring (fra og til), som med én status per dag, når handlingen høyst fjernet én og høyst ga én
    // registrering der; ellers står hver registrering for seg (#1028).
    const perDato = new Map<IsoDate, Loggrad[]>();
    for (const r of rader) perDato.set(r.dato, [...(perDato.get(r.dato) ?? []), r]);
    const nokkelFor = (r: Loggrad) => {
      const samme = perDato.get(r.dato)!;
      return samme.filter((x) => x.foer).length <= 1 && samme.filter((x) => x.etter).length <= 1 ? r.dato : `${r.dato}|${r.oppforing ?? ''}`;
    };
    for (const r of rader) {
      const k = nokkelFor(r);
      const d = dager.get(k);
      const oppforing = r.oppforing ?? d?.oppforing;
      dager.set(k, { dato: r.dato, ...((d ? d.foer : r.foer) ? { foer: d ? d.foer! : r.foer! } : {}), ...(r.etter ? { etter: r.etter } : {}), ...(oppforing ? { oppforing } : {}) });
    }
    // En vakt som gikk mellom medarbeidere i handlingen.
    const fra = new Set<string>();
    const til = new Set<string>();
    for (const r of rader)
      for (const o of data.rader) {
        if (o.kl !== kl || o.medarbeider === medarbeider || o.dato !== r.dato) continue;
        if (fikk(r) && mistet(o) === fikk(r)) fra.add(o.medarbeider);
        if (mistet(r) && fikk(o) === mistet(r)) til.add(o.medarbeider);
      }
    const motpart: Handling['motpart'] =
      fra.size && til.size ? { retning: 'bytte', medarbeidere: [...new Set([...fra, ...til])].sort() } : fra.size ? { retning: 'fra', medarbeidere: [...fra].sort() } : til.size ? { retning: 'til', medarbeidere: [...til].sort() } : undefined;
    biter.push({ medarbeider, kl, forsteKl: kl, ...(aktor !== undefined ? { aktor } : {}), art, ...(opphav ? { opphav } : {}), dager, handlinger: 1, ...(motpart ? { motpart } : {}) });
  }
  // Påfølgende handlinger for den samme medarbeideren av den samme personen: slås sammen når datoene henger sammen.
  const ut: Bit[] = [];
  const sistFor = new Map<string, Bit>();
  for (const b of biter.sort((x, y) => sammenlignKl(x.kl, y.kl))) {
    const forrige = sistFor.get(b.medarbeider);
    const datoer = [...b.dager.values()].map((d) => d.dato).sort();
    const henger =
      !!forrige &&
      (() => {
        const f = [...forrige.dager.values()].map((d) => d.dato).sort();
        return datoer[0]! <= addDays(f[f.length - 1]!, 1) && datoer[datoer.length - 1]! >= addDays(f[0]!, -1);
      })();
    if (forrige && henger && slaasSammen({ kl: forrige.kl, art: forrige.art, aktor: forrige.aktor, motpart: forrige.motpart }, { kl: b.kl, art: b.art, aktor: b.aktor, motpart: b.motpart })) {
      for (const [k, ny] of b.dager) {
        const gammel = forrige.dager.get(k);
        const foer = gammel ? gammel.foer : ny.foer;
        const oppforing = ny.oppforing ?? gammel?.oppforing;
        forrige.dager.set(k, { dato: ny.dato, ...(foer ? { foer } : {}), ...(ny.etter ? { etter: ny.etter } : {}), ...(oppforing ? { oppforing } : {}) });
      }
      forrige.kl = b.kl;
      forrige.handlinger += 1;
      continue;
    }
    ut.push(b);
    sistFor.set(b.medarbeider, b);
  }
  return ut
    .map((b): Oversiktshendelse | null => {
      const dager = [...b.dager.values()].filter((d) => !sammeCelle(d.foer, d.etter)).sort((x, y) => (x.dato < y.dato ? -1 : 1));
      if (!dager.length) return null;
      const hva: Oversiktsart =
        b.art === 'gjenoppretting' ? 'gjenopprettet' : dager.every((d) => !d.foer) ? 'opprettet' : dager.every((d) => !d.etter) ? 'slettet' : 'endret';
      return {
        nokkel: `${b.medarbeider}|${b.forsteKl}`,
        medarbeider: b.medarbeider,
        kl: b.kl,
        forsteKl: b.forsteKl,
        ...(b.aktor !== undefined ? { aktor: b.aktor } : {}),
        art: b.art,
        ...(b.opphav ? { opphav: b.opphav } : {}),
        hva,
        dager,
        handlinger: b.handlinger,
        ...(b.motpart ? { motpart: b.motpart } : {}),
      };
    })
    .filter((x): x is Oversiktshendelse => !!x)
    .sort((x, y) => sammenlignKl(y.kl, x.kl));
}

/** Statusene en hendelse i oversikten gjelder (før eller etter), for filteret på statuser. */
export const oversiktsstatuser = (h: Oversiktshendelse): string[] => [...new Set(h.dager.flatMap((d) => [d.foer?.status, d.etter?.status]).filter((s): s is string => !!s))];
