import { statusrolle } from './catalog.ts';
import { DomainError, newId } from './commands.ts';
import { addDays, diffDays, eachDay, formatDateNo } from './dates.ts';
import { datospenn, forlopRundt, kortDato, overOpphold, type Kjent, type Uttrykkelig } from './forlop.ts';
import { blokkenPaa, endrePeriodeFra, fraIDag, iPerioden, kanIkkeStaa, PERIODEMELDING, PERIODEREGEL, periodedeler, somPeriode, type Fravaersperiode, type Periodegjentakelse } from './fravaersperioder.ts';
import { erForekomst } from './gjentakelse.ts';
import { fridagUtenFeste, overlappsinnhold, periodeform, ubestemtTid, type Overlappsvalg } from './perioder.ts';
import { fordelEndring, sammeSomErstattet, type Gjeldende, type Kladd, type Kladdcelle } from './kladd.ts';
import { canCombine } from './kombinasjoner.ts';
import { ownChangeBlocker, ownEntryBlocker } from './own.ts';
import { dayKind, isWorkday, outsideEmployment } from './people.ts';
import { can, missingAction, permissionMessage } from './permissions.ts';
import { checkNote } from './privacy.ts';
import { cellIndex, cellKey, coverageEffects, dayCoverage, entriesAt, entriesByDate, entryAt, hopperOverFridag, periodenesBrodager, periodeRegler, personAt, personById, planSet, rulesForDate, staffingCap, statusIndex, transitionErrors, type CoverageEffect, type Violation } from './rules.ts';
import { delerFra, delPaa, endreFra, kanGjentas, medEndring, sammeRegel, SERIEHORISONT_DAGER, seriensInnhold, type Seriedel, type Serieendring, type Serieunntak, type Statusserie } from './statusserier.ts';
import type { CalendarEntry, IsoDate, PlannerState, Role, RuleSet, TimeRange } from './types.ts';

/**
 * Én felles planlegging av periodeendringer (#860 del B, #862, felles
 * kontrakt §2): opprette, flytte, endre start/slutt og fjerne en periode av
 * en hvilken som helst status, fra statusboblen, dra, håndtak og markering.
 * Planen er ren og den samme i forhåndsvisningen og i kontrollen før
 * lagring; serveren (`personal_endre_perioder`) er fasit og kontrollerer
 * rettighetene, reglene, revisjonene og bekreftelsene på nytt.
 *
 * Lagringen følger statusen (kontrakten §1.2): en status som kan gjentas,
 * lagres som en statusserie når perioden har flere dager fra i dag, har
 * ubestemt slutt eller gjentas, eller alt er en serie («serielaget»). Alt
 * annet (vakter, bemannede og fremhevede statuser, enkeltdager, dager før i
 * dag) er vanlige registreringer dag for dag («cellelaget»), for
 * vaktplanansvarlige delt mellom kladden og den operative planen som enhver
 * annen endring (`fordelEndring`). Sammenslåingen med like statuser ved
 * siden av gjør databasen (`personal.normaliser_perioder`, del A) i samme
 * transaksjon.
 *
 * To tilfeller går alltid i cellelaget (#945):
 *
 * - En forekomst i en vanlig gjentakelse (ikke en periode) er én dag: en
 *   flytting eller nye kanter gjelder bare den («Bare denne dagen»), aldri resten
 *   av serien. Et annet omfang velges før planen (`forskyvSerie` i
 *   statusserier.ts).
 * - Vaktplanansvarlige og lokale administratorer endrer alt også bakover i
 *   tid (B15b, `fortiden`): en periode med en slutt som ikke gjentas, og som
 *   endres på en dag før i dag, planlegges dag for dag, siden seriene aldri
 *   endres før i dag. Normaliseringen gjør dagene til én periode igjen.
 *
 * Konfliktene samles i planen, aldri i én dialog per dag:
 *
 * - `andre`: medarbeiderens egne andre statuser i tidsrommet. «Erstatt»
 *   fjerner bare dem som overlapper; «Behold» lar dem stå som unntak.
 * - `overtakelser`: andres vakter (statuser med én per dag eller fylt
 *   bemanning). De tas bare med en uttrykkelig bekreftelse (B1); «Behold»
 *   lar kollegaene beholde dem, og dagene blir ikke en del av perioden. Er
 *   det flere plasser og ikke entydig hvem som skal gi fra seg sin, velges
 *   aldri en kollega: dagen står i `sperret` til den er avgjort for seg.
 * - `tidskonflikter`: to ulike klokkeslett samme dag; ett må velges.
 * - `merknadskonflikter`: to ulike merknader samme dag; én må velges (hver
 *   dag beholder sin egen merknad, tillegg 2 til kontrakten).
 *
 * Uten et valg som trengs, regnes konsekvensene som om brukeren erstatter og
 * bekrefter (det fulle utfallet), og valget står i `trengerValg`. Med et
 * valg regnes planen på nytt, så konsekvensene alltid er de som lagres.
 */

/** En periode slik brukeren ser den (A sitt forløp): medarbeider, status og datoer, ev. serien og blokken. */
export interface Periodereferanse {
  medarbeider: string;
  status: string;
  fra: IsoDate;
  /** Til og med; uten: ubestemt tid. */
  til?: IsoDate;
  /** Statusserien perioden er lagret som (serieperiode). */
  serie?: string;
  /** Blokken i en periode som gjentas: blokkens første dag. */
  blokk?: IsoDate;
}

/** Én endring av én periode (alt unntatt `flere`). */
export type Enkeltoperasjon =
  | { art: 'sett'; medarbeider: string; status: string; fra: IsoDate; til?: IsoDate; tid?: TimeRange | null; merknad?: string | null; gjentas?: Periodegjentakelse }
  /** `dagspenn`: antall viste dager når fridager er skjult (C1). */
  | { art: 'flytt'; periode: Periodereferanse; nyFra: IsoDate; dagspenn?: number }
  /**
   * Nye start- og sluttdatoer. I en periode som gjentas gjelder endringen fra
   * blokken som er åpnet (eller i dag); `gjentas` endrer takten og slutten
   * derfra, og `null` slutter å gjenta (blokken står som en vanlig periode).
   * Uten `til`: perioden varer inntil videre (en serie som ikke gjentas, med
   * en status som kan ha ubestemt tid).
   *
   * `status` (#900): en annen status for hele perioden i samme operasjon. De
   * daterte merknadene og klokkeslettene og unntakene følger dagene; dagene
   * før i dag står med den gamle statusen. Lagringen følger den nye statusen
   * (en serie eller registreringer dag for dag), og den gamle frigis først.
   *
   * `merknad` (#923): én merknad for hele perioden fra i dag, som erstatter
   * merknadene dagene har (`null` eller tom: ingen merknad); uten følger
   * merknadene dagene som før.
   */
  | { art: 'kanter'; periode: Periodereferanse; fra: IsoDate; til?: IsoDate; gjentas?: Periodegjentakelse | null; status?: string; merknad?: string | null }
  /**
   * Fjerner dagene `fra`–`til`. Uten `til`: perioden slutter dagen før `fra`;
   * i en blokk av en periode som gjentas slutter da gjentakelsen, med alle
   * senere blokker, mens `til` fjerner bare blokken.
   */
  | { art: 'fjern'; periode: Periodereferanse; fra?: IsoDate; til?: IsoDate }
  | Gjenopprettingsoperasjon;

/** Én dag i en tidligere versjon av en registrering: datoen med klokkeslettet, merknaden og låsen den hadde. */
export interface Gjenopprettingsdag {
  dato: IsoDate;
  tid?: TimeRange;
  merknad?: string;
  laast?: boolean;
}

/**
 * Gjenoppretter en tidligere versjon av en registrering (#957,
 * `historikk.ts`): dagene får statusen med innholdet de hadde, og dagene
 * registreringen har fått siden (`naa.fjernes`), fjernes. Den er en vanlig
 * periodeendring: de samme rettighetene, reglene, konfliktene og
 * bekreftelsene, og den lagres og angres som ett steg.
 *
 * - `fra`–`til` er tidsrommet (uten `til`: ubestemt tid), og `dager` dagene
 *   statusen sto på. En dag i tidsrommet som ikke er med, får ikke statusen
 *   (et unntak i perioden).
 * - `naa`: registreringen slik den står nå. Med den samme statusen lagret som
 *   en serie (`serie`) skrives serien om; ellers fjernes `fjernes`, og med en
 *   annen status erstattes den uten valget `andre` (den er registreringen selv).
 * - `nyere`: dagene som er endret for seg etter versjonen (fjernet, eller med
 *   et annet innhold): med valget `andre` = `behold` står de som de er, også
 *   en dag som fortsatt er med i perioden (den beholder klokkeslettet og
 *   merknaden den har nå). Dager med en annen status finner planen selv
 *   (`andre`).
 * - `gjentakelse`: en vanlig gjentakelse. Med `til` knyttes forekomstene i
 *   `dager` til gjentakelsen igjen (unntakene for datoene fjernes); uten
 *   gjelder delene og unntakene (slik de sto) fra `fra`, og det som gjaldt
 *   før, står.
 *
 * Innholdet fra versjonen gjelder der to er ulike: valgene `tid` og `merknad`
 * brukes ikke.
 */
export interface Gjenopprettingsoperasjon {
  art: 'gjenopprett';
  medarbeider: string;
  status: string;
  fra: IsoDate;
  til?: IsoDate;
  dager: Gjenopprettingsdag[];
  naa?: { status: string; serie?: string; fjernes?: IsoDate[] };
  /**
   * Registreringene som gjenopprettes, slik de står nå (#1028): når dagene har flere, endres disse (også til en annen
   * status), og de andre står.
   */
  oppforinger?: string[];
  nyere?: IsoDate[];
  gjentakelse?: { serie: string; deler: Seriedel[]; unntak: Pick<Serieunntak, 'dato' | 'art'>[] };
}

/** En endring av en periode som finnes (flytt, kanter, fjern). */
type Periodeendringsoperasjon = Exclude<Enkeltoperasjon, { art: 'sett' | 'gjenopprett' }>;

/**
 * En periodeendring: én operasjon, eller flere lagret og angret som ett steg
 * (`flere`, #900: flervalget, der hver valgt status er en operasjon). Delene
 * planlegges etter hverandre, hver mot kalenderen slik den forrige etterlater den.
 */
export type Periodeoperasjon = Enkeltoperasjon | { art: 'flere'; operasjoner: Enkeltoperasjon[] };

/** Brukerens valg i konsekvensdialogen. Uten et valg som trengs, lagres ingenting. */
export interface Periodevalg {
  /** Egne andre statuser i tidsrommet: erstatt dem, eller behold dem som unntak. */
  andre?: 'erstatt' | 'behold';
  /** Andres vakter: bekreft overtakelsen, eller behold dem som unntak. */
  overtakelse?: 'bekreft' | 'behold';
  /** Ulike klokkeslett samme dato: behold det som står, eller bruk det nye. */
  tid?: Overlappsvalg;
  /** Ulike merknader samme dato: behold den som står, eller bruk den nye. */
  merknad?: Overlappsvalg;
  /** Dager med en egen vakt medarbeideren ikke kan endre selv: perioden lagres uten dem (#1159). */
  vakter?: 'utelat';
}

/** Valgene i den rekkefølgen dialogen spør om dem. */
export const PERIODEVALG = ['vakter', 'andre', 'overtakelse', 'tid', 'merknad'] as const satisfies readonly (keyof Periodevalg)[];
export type Periodevalgnavn = (typeof PERIODEVALG)[number];

/**
 * Valgene slik serveren tar dem imot (`personal_endre_perioder`). `vakter` gjelder bare planen: dagene er alt ute av
 * det som sendes, og serveren kontrollerer resten som før.
 */
export function serverensValg(valg: Periodevalg | null): Omit<Periodevalg, 'vakter'> | null {
  if (!valg) return null;
  const { vakter: _plan, ...resten } = valg;
  return resten;
}

/** En egen annen status som overlapper. */
export interface Periodeandre {
  dato: IsoDate;
  status: string;
  /** Perioden den hører til, når den er en del av en (bare den overlappende delen berøres). */
  periode?: Periodereferanse;
}

/** En vakt (eller annen bemannet oppgave) som tas fra en kollega. */
export interface Periodeovertakelse {
  dato: IsoDate;
  status: string;
  /** Medarbeideren som har vakten nå (ID, navn i `state.people`). */
  fra: string;
  /** Medarbeideren som overtar (ID). */
  til: string;
  /** Revisjonen til registreringen som tas over (kladdcellens når vakten står i kladden). */
  revisjon: number;
  /** Vakten står i vaktplankladden, ikke i den publiserte planen. */
  kladd?: boolean;
}

/** Nettoendringen i antall tildelinger av en vakttype for én medarbeider. */
export interface Periodenetto {
  medarbeider: string;
  status: string;
  endring: number;
}

/** Hvorfor noe ikke kan gjøres, og hva brukeren kan gjøre i stedet. */
export interface Periodesperre {
  dato?: IsoDate;
  grunn: string;
  hva: string;
}

/** En skriving av en statusserie i samme transaksjon: en ny serie, eller nye deler og unntak for en som finnes. */
export type Serieskriving =
  | { art: 'ny'; deler: Seriedel[]; utelat: IsoDate[] }
  /** `forst`: skrives før cellene (den gamle statusen frigis før den nye skrives, #900). */
  | { art: 'endre'; serie: Pick<Statusserie, 'id' | 'revisjon' | 'deler' | 'unntak'>; deler: Seriedel[]; unntak: Pick<Serieunntak, 'dato' | 'art'>[]; utelat: IsoDate[]; forst?: true };

/**
 * Det som lagres (`personal_endre_perioder`), med det planen bygger på.
 * Klienten gjør det om til kallet med revisjonene den har (`periodeendring.ts`).
 */
export interface Periodeendring {
  operasjon: Periodeoperasjon;
  medarbeider: string;
  status: string;
  /**
   * De operative cellene som endres, med alle registreringene dagen har før og etter (#1028): de andre
   * statusene den dagen står urørt i begge.
   */
  celler: { personId: string; date: IsoDate; for: CalendarEntry[]; etter: CalendarEntry[] }[];
  /** Kladdcellene den operative endringen tar ut av kladden. */
  kladdUt: Kladdcelle[];
  /** Kladden før og etter, når endringen går i kladden. */
  kladd: { for: Kladd | null; etter: Kladd | null } | null;
  /** Seriene som skrives etter cellene. */
  serier: Serieskriving[];
  /** Cellene hos andre som tas over (må stå her, og bekreftes, for at serveren skal ta dem). */
  overtakelser: Periodeovertakelse[];
  /**
   * En annen status for hele perioden (#900): medarbeiderens egne registreringer med den gamle statusen i
   * tidsrommet erstattes uten valget `andre`, og den gamle statusens serie kan skrives (`forst`).
   */
  bytter?: { status: string; fra: IsoDate; til?: IsoDate };
  /**
   * Periodene brukeren uttrykkelig lager, flytter eller utvider dag for dag over fridager uten statusen (#951):
   * databasen slår dem sammen over fridagene uansett antallet arbeidsdager på hver side. Bare når de finnes.
   */
  uttrykkelig?: Uttrykkelig[];
  /**
   * En gjenoppretting som lager en ny serie (#957): datoene i tidsrommet som skal stå tomme (et unntak perioden
   * hadde, eller en dag som beholdes tom). Serien fyller alle ledige dager, så `personal_gjenopprett` fjerner
   * forekomstene igjen, og de blir unntak i serien.
   */
  tomme?: IsoDate[];
}

export interface Periodeplan {
  operasjon: Periodeoperasjon;
  valg: Periodevalg;
  /**
   * De eksakte nye datoene (uten `til`: ubestemt tid), antall dager, og
   * dagene medarbeideren har statusen etter planen (uten fridager statusen
   * ikke skrives på og dager som beholdes som unntak; for en serie innenfor
   * det som er hentet).
   */
  resultat: { fra: IsoDate; til?: IsoDate; dager: number; datoer: IsoDate[] };
  /** Like statuser som slås sammen med perioden (fremheves, ingen dialog). */
  sammenslaas: Periodereferanse[];
  /** Egne andre statuser som overlapper (valget `andre`). */
  andre: Periodeandre[];
  /** Andres vakter som tas over (valget `overtakelse`). */
  overtakelser: Periodeovertakelse[];
  /**
   * Dagene i tidsrommet med en egen publisert vakt eller fordelt oppgave som medarbeideren ikke kan endre selv
   * (`ownEntryBlocker`), og som statusen ikke kan stå sammen med: perioden kan bare lagres uten dem (valget
   * `vakter`, #1159). Planen er alt regnet uten dagene.
   */
  egneVakter: Periodeandre[];
  /** Udekkede plasser som fylles, uten dialog. */
  fylles: { dato: IsoDate; status: string }[];
  /** Nye udekkede plasser (kildedager ved flytting, Vakt 2 som faller bort …). */
  udekket: CoverageEffect[];
  /** Per medarbeider og vakttype. */
  netto: Periodenetto[];
  tidskonflikter: { dato: IsoDate; eksisterende: TimeRange; ny: TimeRange }[];
  /** To ulike merknader samme dato (valget `merknad`). */
  merknadskonflikter: { dato: IsoDate; eksisterende: string; ny: string }[];
  /** Det som ikke kan gjøres: tom når planen kan lagres. */
  sperret: Periodesperre[];
  /** Valgene brukeren må ta før lagring; tom (og `sperret` tom) = lagres direkte. */
  trengerValg: Periodevalgnavn[];
  /** Det som lagres: den første av `endringer` (den eneste for én operasjon). */
  endring: Periodeendring;
  /** Alt som lagres, i rekkefølge, i én transaksjon (flere for `flere`: én per medarbeider og status). */
  endringer: Periodeendring[];
  /** `flere`: planen for hver operasjon, i rekkefølge (hver mot kalenderen den forrige etterlater). */
  deler?: Periodeplan[];
  /**
   * En gjenoppretting (#957): dagene som får statusen, dagene som blir uten registrering, dagene som bare får
   * et annet klokkeslett eller en annen merknad, dagene med nyere endringer (valget `andre`), og dagene som står
   * utenfor fordi de har en status fra en felles aktivitet.
   */
  gjenoppretting?: Gjenopprettingsvirkning;
}

export interface Gjenopprettingsvirkning {
  faar: IsoDate[];
  mister: IsoDate[];
  endres: IsoDate[];
  nyere: IsoDate[];
  /**
   * Dagene som utelates fordi de nå har en status fra en felles aktivitet som det som gjenopprettes, ikke kan stå
   * sammen med: en gjenoppretting erstatter den aldri, heller ikke med valget `andre` = `erstatt` (docs/personal.md
   * §8.7, A-REV-14).
   */
  aktivitet: IsoDate[];
}

/** Kalenderen planen regnes mot, slik brukeren ser den. */
export interface Periodegrunnlag {
  /** Kalenderen slik den vises (for vaktplanansvarlige med kladden lagt over). */
  state: PlannerState;
  role: Role;
  /** Den innloggedes medarbeider (egne statuser), ellers `null`. */
  meg: string | null;
  today: IsoDate;
  /** Statusseriene som gjelder fra i dag. */
  serier: readonly Statusserie[];
  /** Den ordinære revisjonen til en registrering, eller `undefined` når den ikke er kjent. */
  revisjon: (e: CalendarEntry) => number | undefined;
  /** Er tidsrommet hentet? Uten: alt regnes som hentet. */
  hentet?: (fra: IsoDate, til: IsoDate) => boolean;
  /** Vaktplanansvarlige: den operative planen og kladden hver for seg. */
  lag?: { operativ: PlannerState; kladd: Kladd | null; gjeldende?: Gjeldende };
}

export const PERIODESPERRE = {
  hentes: { grunn: 'Kalenderen for datoene er ikke hentet ennå.', hva: 'Vent til kalenderen er oppdatert, og prøv igjen.' },
  begynt: { grunn: 'Perioden har begynt, og dagene som har vært, endres ikke her.', hva: 'Endre slutten på perioden i stedet.' },
  ubestemt: { grunn: 'En periode på ubestemt tid har ingen slutt å flytte eller dra i.', hva: 'Bruk statusboblen for å avslutte eller endre perioden.' },
  serien: { grunn: 'Perioden er ikke hentet ennå.', hva: 'Vent litt, og prøv igjen.' },
  tom: { grunn: 'Perioden har ingen dager statusen kan stå på.', hva: 'Velg andre datoer eller en annen status.' },
  /** Perioden begynner etter horisonten for perioder og gjentakelser (`SERIEHORISONT_DAGER`), så den har ingen dager å skrive ennå. */
  forLangtFrem: (horisont: IsoDate) => ({
    grunn: `En periode kan begynne inntil ett år frem (til og med ${formatDateNo(horisont)}).`,
    hva: 'Velg en tidligere fra-dato, eller registrer dagene én og én.',
  }),
  gjentakelsen: { grunn: 'Gjentakelsen finnes ikke lenger slik den var.', hva: 'Gjenopprett «denne og fremtidige» i stedet.' },
  flereStatuser: { grunn: 'Gjentakelsen har hatt ulike statuser, og kan ikke gjenopprettes samlet.', hva: 'Gjenopprett forekomstene hver for seg.' },
  flerePlasser: (navn: string, dato: IsoDate, hvem: string) => ({
    grunn: `Alle plassene for ${navn.toLowerCase()} ${formatDateNo(dato)} er fylt (${hvem}), og det er ikke gitt hvem som skal gi fra seg sin.`,
    hva: 'Behold vaktene som unntak, eller endre den dagen for seg (dra eller statusboblen).',
  }),
} as const;

/** Hva brukeren kan gjøre med et regelbrudd på en dag. */
const HVA: Partial<Record<Violation['code'], string>> = {
  notQualified: 'Velg en medarbeider som er kvalifisert, eller en annen status.',
  notWorkday: 'Velg arbeidsdager.',
  inactivePerson: 'Velg datoer medarbeideren er med i kalenderen.',
  unknownPerson: 'Velg datoer medarbeideren er med i kalenderen.',
  inactiveStatus: 'Velg en annen status.',
  note: 'Kort ned eller rett merknaden.',
  invalidTime: 'Rett klokkeslettene.',
};

// --- Innholdet per dag --------------------------------------------------------------------------

interface Innhold {
  tid?: TimeRange;
  merknad?: string;
}

const sammeTid = (a?: TimeRange, b?: TimeRange) => a?.start === b?.start && a?.end === b?.end;
const innholdAv = (e: Pick<CalendarEntry, 'time' | 'note'>): Innhold => ({ ...(e.time ? { tid: e.time } : {}), ...(e.note ? { merknad: e.note } : {}) });

/** Innholdet med merknaden en `kanter` setter for hele perioden (#923); `undefined` lar innholdet stå. */
function medMerknad(i: Innhold, merknad: string | null | undefined): Innhold {
  if (merknad === undefined) return i;
  const { tid } = i;
  return { ...(tid ? { tid } : {}), ...(merknad ? { merknad } : {}) };
}

/** Merknaden operasjonen setter for hele perioden, eller `undefined` (#923). */
const nyMerknad = (op: Enkeltoperasjon): string | null | undefined => (op.art === 'kanter' ? op.merknad : undefined);

/** Det som er felles for alle dagene: klokkeslett og merknad bare når de er like hver dag. */
function felles(dager: readonly Innhold[]): Innhold {
  const [f] = dager;
  if (!f) return {};
  return {
    ...(f.tid && dager.every((d) => sammeTid(d.tid, f.tid)) ? { tid: f.tid } : {}),
    ...(f.merknad && dager.every((d) => d.merknad === f.merknad) ? { merknad: f.merknad } : {}),
  };
}

/** Daglige deler i fast form fra innholdet per dag, én del per sammenhengende likt innhold (kontrakten §1.2). */
export function delerFraDager(status: string, fra: IsoDate, til: IsoDate, innhold: (d: IsoDate) => Innhold): Seriedel[] {
  const ut: Seriedel[] = [];
  for (const d of eachDay(fra, til)) {
    const i = innhold(d);
    const siste = ut[ut.length - 1];
    if (siste && sammeTid(siste.tid, i.tid) && (siste.merknad ?? '') === (i.merknad ?? '')) siste.til = d;
    else ut.push({ fra: d, til: d, anker: d, regel: PERIODEREGEL, ...seriensInnhold({ status, ...i }) });
  }
  return ut;
}

// --- Datoene ------------------------------------------------------------------------------------

/** Kan statusen stå på dagen for medarbeideren (ikke en fridag for en status som gjelder arbeidsdager, ingen bemanning, eller utenfor medlemskapet)? */
function kanStaa(state: PlannerState, personId: string, statusId: string, dato: IsoDate, today: IsoDate): boolean {
  const rules = rulesForDate(state, dato, today);
  const person = personAt(state, personId, dato, today);
  if (outsideEmployment(dayKind(person, dato, rules))) return false;
  return !kanIkkeStaa(rules, person, statusId, dato) && staffingCap(rules, statusId, dato) !== 0;
}

/**
 * Om dagen vises når fridagene er skjult: en arbeidsdag i arbeidskalenderen for
 * datoen (`isWorkday`, som `erHelg` i kalenderen), ikke bare ukedagsmønsteret,
 * så en helligdag telles ikke med (#1114).
 */
const vistUtenFridager = (state: PlannerState, d: IsoDate, today: IsoDate): boolean => isWorkday(d, rulesForDate(state, d, today));

/** Den `n`. viste dagen fra og med `fra` (arbeidsdagene, når fridagene er skjult). */
function vistDag(state: PlannerState, fra: IsoDate, n: number, today: IsoDate): IsoDate {
  let d = fra;
  let telt = 0;
  for (let i = 0; i < 3660; i++, d = addDays(d, 1)) {
    if (vistUtenFridager(state, d, today)) telt += 1;
    if (telt >= n) return d;
  }
  return d;
}



/** Kildedagene lagt på de nye datoene: med kalenderdager, eller med de viste dagene når fridagene er skjult (`dagspenn`). */
function flyttedager(state: PlannerState, kilde: readonly IsoDate[], fra: IsoDate, nyFra: IsoDate, dagspenn: number | undefined, today: IsoDate): Map<IsoDate, IsoDate> {
  const ut = new Map<IsoDate, IsoDate>();
  if (!dagspenn) {
    const steg = diffDays(fra, nyFra);
    for (const d of kilde) ut.set(addDays(d, steg), d);
    return ut;
  }
  // Den viste rekkefølgen: dag nummer i (av de viste) fra kildens start går til dag nummer i fra den nye starten.
  const indeks = (start: IsoDate, d: IsoDate) => eachDay(start, d).filter((x) => vistUtenFridager(state, x, today)).length;
  for (const d of kilde) {
    if (!vistUtenFridager(state, d, today)) continue;
    ut.set(vistDag(state, nyFra, indeks(fra, d), today), d);
  }
  return ut;
}

// --- Tolkningen ---------------------------------------------------------------------------------

/** Det operasjonen betyr: hvem og hvilken status, de gamle dagene, de nye dagene og innholdet deres, og serien. */
interface Tolkning {
  medarbeider: string;
  status: string;
  /** Periodens dager nå (cellelaget: registreringene; serielaget: forekomstene i det som er hentet). */
  gamle: Map<IsoDate, CalendarEntry>;
  /** De nye dagene med innholdet (og en lås som følger med ved flytting). */
  maal: Map<IsoDate, Innhold & { laast?: boolean }>;
  resultat: { fra: IsoDate; til?: IsoDate };
  /** Én dag som endres for seg: en uttrykkelig redigering erstatter dagens opplysninger. */
  redigering: boolean;
  /** Innholdet operasjonen setter uttrykkelig (sett): det nye klokkeslettet i en tidskonflikt. */
  nytt: Innhold;
  serie?: { s: Statusserie; periode: Fravaersperiode };
  /** Serielaget: delene, unntakene og datoene den nye eller endrede serien gjelder i vinduet. */
  serieplan?: { ny: boolean; deler: Seriedel[]; unntak: Pick<Serieunntak, 'dato' | 'art'>[]; flyttBlokk?: { deler: Seriedel[] } };
  /** Tidsrommet planen må kjenne kalenderen for. */
  vindu: { fra: IsoDate; til: IsoDate };
  sperret: Periodesperre[];
  /**
   * En annen status for hele perioden (#900): den gamle statusen, tidsrommet den erstattes i, og serien den er
   * lagret som (frigis før cellene skrives; `gamle` er da seriens forekomster).
   */
  bytte?: { status: string; fra: IsoDate; til?: IsoDate; serie?: { s: Statusserie; deler: Seriedel[]; unntak: Pick<Serieunntak, 'dato' | 'art'>[] } };
  /** Datoene den nye serien ikke skal få (unntakene i perioden som byttes): de blir unntak i den. */
  utelat?: IsoDate[];
  /**
   * En gjenoppretting (#957): innholdet fra versjonen gjelder, og dagene med nyere endringer er et valg. `staar`:
   * dagene av dem serien selv har og beholder med innholdet de har nå når valget er «Behold».
   */
  gjenoppretter?: { nyere: ReadonlySet<IsoDate>; staar?: ReadonlySet<IsoDate> };
  /**
   * De endrede forekomstene (unntak `endret`) på datoene serien får tilbake: registreringen dagen har med statusen,
   * som forekomsten erstatter, også når statusen kan stå flere ganger samme dag (#1028).
   */
  losrevne?: ReadonlySet<string>;
}

const medarbeiderAv = (op: Enkeltoperasjon) => (op.art === 'sett' || op.art === 'gjenopprett' ? op.medarbeider : op.periode.medarbeider);
const statusAv = (op: Enkeltoperasjon) => (op.art === 'sett' || op.art === 'gjenopprett' ? op.status : op.art === 'kanter' && op.status ? op.status : op.periode.status);
/** Medarbeideren og statusen operasjonen gjelder (den nye statusen ved et bytte; den første delen i `flere`). */
export function operasjonensHvem(op: Periodeoperasjon): { medarbeider: string; status: string } | null {
  const o = op.art === 'flere' ? op.operasjoner[0] : op;
  return o ? { medarbeider: medarbeiderAv(o), status: statusAv(o) } : null;
}
/** Er operasjonen en annen status for hele perioden? */
const erBytte = (op: Enkeltoperasjon): op is Extract<Enkeltoperasjon, { art: 'kanter' }> & { status: string } =>
  op.art === 'kanter' && !!op.status && op.status !== op.periode.status;

/**
 * Registreringen dagen har med statusen, uten statuser fra en aktivitet (de står for seg). En periode gjelder
 * én status; de andre statusene samme dag er ikke en del av den (#1028).
 */
/** Registreringene med ID-ene (`Gjenopprettingsoperasjon.oppforinger`) som medarbeideren har nå (#1028). */
const angitte = (state: PlannerState, personId: string, ider: readonly string[] | undefined): CalendarEntry[] =>
  (ider ?? []).flatMap((id) => state.entries.find((x) => x.id === id && x.personId === personId) ?? []);
const medStatus = (state: PlannerState, personId: string, d: IsoDate, statusId: string): CalendarEntry | undefined =>
  entriesAt(state, personId, d).find((e) => e.statusId === statusId && !e.activity);
/** Har dagen statusen (også fra en aktivitet)? */
const harStatus = (state: PlannerState, personId: string, d: IsoDate, statusId: string): boolean => entriesAt(state, personId, d).some((e) => e.statusId === statusId);

/** Registreringene medarbeideren har med statusen i tidsrommet (uten statuser fra en aktivitet: de står for seg). */
function dagerMed(state: PlannerState, personId: string, statusId: string, fra: IsoDate, til: IsoDate): Map<IsoDate, CalendarEntry> {
  const ut = new Map<IsoDate, CalendarEntry>();
  for (const d of eachDay(fra, til)) {
    const e = medStatus(state, personId, d, statusId);
    if (e) ut.set(d, e);
  }
  return ut;
}

/** Om en ny periode av statusen skal lagres som en serie (kontrakten §1.2). */
function somSerie(rules: RuleSet, op: Extract<Enkeltoperasjon, { art: 'sett' }>, today: IsoDate): boolean {
  if (!kanGjentas(rules, op.status)) return false;
  if (op.gjentas || !op.til) return true;
  return op.fra >= today && op.til > op.fra;
}

function horisont(today: IsoDate): IsoDate {
  return addDays(today, SERIEHORISONT_DAGER);
}

const minst = (a: IsoDate, b: IsoDate) => (a < b ? a : b);
const storst = (a: IsoDate, b: IsoDate) => (a > b ? a : b);

/** Forekomstene delene gir fra og med `fra` til og med `til`. */
function forekomsterI(deler: readonly Seriedel[], fra: IsoDate, til: IsoDate): IsoDate[] {
  if (fra > til) return [];
  return eachDay(fra, til).filter((d) => {
    const del = delPaa(deler, d);
    return !!del && (del.regel.frekvens === 'dag' || erForekomst(del.anker, del.regel, d));
  });
}

function tolk(g: Periodegrunnlag, op: Enkeltoperasjon, valg: Periodevalg): Tolkning {
  const { state, today } = g;
  const medarbeider = medarbeiderAv(op);
  const status = statusAv(op);
  const sperret: Periodesperre[] = [];
  if (op.art === 'gjenopprett') return tolkGjenoppretting(g, op, sperret, valg.andre === 'behold');
  const rules = periodeRegler(state);
  const t = (x: Omit<Tolkning, 'medarbeider' | 'status' | 'sperret' | 'redigering' | 'nytt'> & Partial<Pick<Tolkning, 'redigering' | 'nytt'>>): Tolkning => ({
    medarbeider,
    status,
    sperret,
    redigering: false,
    nytt: {},
    ...x,
  });

  if (op.art === 'sett') {
    const nytt: Innhold = { ...(op.tid ? { tid: op.tid } : {}), ...(op.merknad ? { merknad: op.merknad } : {}) };
    if (somSerie(rules, op, today)) {
      // Bakover i tid går bare en periode med slutt som ikke gjentas (dag for dag, #945).
      if (op.fra < today) sperret.push({ grunn: PERIODEMELDING.start, hva: can(g.role, 'editCalendar') ? 'Velg en fra-dato fra i dag, eller en til-dato uten gjentakelse.' : 'Velg en fra-dato fra i dag.' });
      if (!op.til && !op.gjentas && !ubestemtTid(rules, status)) sperret.push({ grunn: PERIODEMELDING.ubestemt, hva: 'Velg en til-dato.' });
      const p: Fravaersperiode = { status, fra: op.fra, ...(op.til ? { til: op.til } : {}), ...(op.tid ? { tid: op.tid } : {}), ...(op.merknad ? { merknad: op.merknad } : {}), ...(op.gjentas ? { gjentas: op.gjentas } : {}) };
      const deler = periodedeler(p);
      const slutt = op.gjentas ? (op.gjentas.til ?? horisont(today)) : (op.til ?? horisont(today));
      const vindu = { fra: storst(op.fra, today), til: minst(slutt, horisont(today)) };
      const maal = new Map(forekomsterI(deler, vindu.fra, vindu.til).map((d) => [d, nytt] as const));
      return t({ gamle: new Map(), maal, resultat: { fra: op.fra, ...(op.til ? { til: op.til } : {}) }, nytt, serieplan: { ny: true, deler, unntak: [] }, vindu });
    }
    const til = op.til ?? op.fra;
    const flere = til > op.fra;
    const dager = eachDay(op.fra, til).filter((d) => !flere || kanStaa(state, medarbeider, status, d, today));
    return t({ gamle: new Map(), maal: new Map(dager.map((d) => [d, nytt] as const)), resultat: { fra: op.fra, til }, redigering: !flere, nytt, vindu: { fra: op.fra, til } });
  }

  const p = op.periode;
  const s = p.serie ? g.serier.find((x) => x.id === p.serie) : undefined;
  if (p.serie && !s) {
    sperret.push(PERIODESPERRE.serien);
    return t({ gamle: new Map(), maal: new Map(), resultat: { fra: p.fra, ...(p.til ? { til: p.til } : {}) }, vindu: { fra: p.fra, til: p.til ?? p.fra } });
  }
  // En forekomst i en vanlig gjentakelse er én dag, og en endring bakover i tid går dag for dag (#945).
  const regler = periodeRegler(state);
  const forekomst = !!s && !somPeriode(s, regler, p.blokk ?? p.fra);
  const bakover = fortiden(g, op, s, regler);
  if (erBytte(op)) return bakover ? tolkBytte(g, op, undefined, sperret, true) : tolkBytte(g, op, s, sperret);
  if (s && !bakover && !(forekomst && op.art !== 'fjern')) return tolkSerie(g, op, s, sperret);

  // Cellelaget: perioden er registreringene dag for dag.
  const til = p.til ?? p.fra;
  const gamle = dagerMed(state, medarbeider, status, p.fra, til);
  // En ny merknad for hele perioden gjelder fra i dag; dagene som har vært, står (#923), unntatt bakover i tid.
  const merknad = nyMerknad(op);
  const innhold = (d: IsoDate) => {
    const e = gamle.get(d);
    return medMerknad(e ? innholdAv(e) : {}, bakover || d >= today ? merknad : undefined);
  };
  const vanlig = medMerknad(felles([...gamle.values()].map(innholdAv)), merknad);
  if (op.art === 'fjern') {
    const fra = op.fra ?? p.fra;
    const slutt = op.til ?? til;
    const maal = new Map([...gamle].filter(([d]) => d < fra || d > slutt).map(([d, e]) => [d, { ...innholdAv(e), ...(e.locked ? { laast: true } : {}) }] as const));
    const igjen = [...maal.keys()];
    return t({ gamle, maal, resultat: igjen.length ? { fra: igjen[0]!, til: igjen[igjen.length - 1]! } : { fra, til: addDays(fra, -1) }, vindu: { fra: p.fra, til } });
  }
  if (op.art === 'kanter') {
    // Ubestemt tid gjelder bare en periode som er en serie (kontrakten §2.1).
    if (!op.til) sperret.push({ grunn: PERIODEMELDING.ubestemt, hva: 'Velg en til-dato.' });
    const opTil = op.til ?? op.fra;
    const flere = opTil > op.fra;
    const dager = eachDay(op.fra, opTil).filter((d) => gamle.has(d) || !flere || kanStaa(state, medarbeider, status, d, today));
    const maal = new Map(dager.map((d) => [d, gamle.has(d) ? { ...innhold(d), ...(gamle.get(d)!.locked ? { laast: true } : {}) } : vanlig] as const));
    return t({ gamle, maal, resultat: { fra: op.fra, til: opTil }, vindu: { fra: minst(op.fra, p.fra), til: storst(opTil, til) } });
  }
  // Flytt: hele perioden, med innholdet dag for dag.
  const kart = flyttedager(state, [...gamle.keys()], p.fra, op.nyFra, op.dagspenn, today);
  const nyTil = op.dagspenn ? vistDag(state, op.nyFra, op.dagspenn, today) : addDays(op.nyFra, diffDays(p.fra, til));
  const maal = new Map<IsoDate, Innhold & { laast?: boolean }>();
  for (const [ny, gammel] of [...kart].sort(([a], [b]) => a.localeCompare(b))) {
    const e = gamle.get(gammel)!;
    if (ny <= nyTil && kanStaa(state, medarbeider, status, ny, today)) maal.set(ny, { ...innholdAv(e), ...(e.locked ? { laast: true } : {}) });
  }
  return t({ gamle, maal, resultat: { fra: op.nyFra, til: nyTil }, vindu: { fra: minst(op.nyFra, p.fra), til: storst(nyTil, til) } });
}

/**
 * Gjelder operasjonen dager før i dag for en som kan endre dem (#945)? Vaktplanansvarlige og lokale administratorer
 * (`editCalendar`, B15b) kan gjøre alt bakover i tid som fra i dag. Seriene endres aldri før i dag, så en periode
 * med en slutt (innenfor horisonten) som ikke gjentas, planlegges da dag for dag, også når den er en serie. En
 * periode på ubestemt tid eller som gjentas, endres fortsatt fra i dag.
 */
function fortiden(g: Periodegrunnlag, op: Periodeendringsoperasjon, s: Statusserie | undefined, rules: RuleSet): boolean {
  const { today } = g;
  const p = op.periode;
  if (!can(g.role, 'editCalendar') || !p.til || p.blokk || p.til > horisont(today)) return false;
  const sp = s ? somPeriode(s, rules, p.fra) : null;
  if (sp && (sp.gjentas || !sp.til)) return false;
  if (op.art === 'flytt') return p.fra < today || op.nyFra < today;
  if (op.art === 'fjern') return (op.fra ?? p.fra) < today;
  if (!op.til || op.gjentas) return false;
  // Nye kanter: en kant som flyttes før i dag, eller en annen status eller merknad i en periode som har begynt (for
  // vaktplanansvarlige gjelder «Status for hele perioden» og merknaden hele perioden, også dagene som har vært).
  const innhold = erBytte(op) || op.merknad !== undefined;
  return (minst(op.fra, p.fra) < today && (op.fra !== p.fra || innhold)) || (op.til !== p.til && minst(op.til, p.til) < today);
}

/** Tolkningen når perioden er en serie (serielaget). */
function tolkSerie(g: Periodegrunnlag, op: Periodeendringsoperasjon, s: Statusserie, sperret: Periodesperre[]): Tolkning {
  const { state, today } = g;
  const p = op.periode;
  const rules = periodeRegler(state);
  const somP = somPeriode(s, rules, p.blokk ?? p.fra);
  const periode = somP ?? { status: p.status, fra: p.fra, ...(p.til ? { til: p.til } : {}) };
  // Forekomster i en vanlig gjentakelse (ikke en periode, flervalget): tidsrommet er dagene, aldri resten av serien.
  const forekomster = !somP;
  const blokk = periode.gjentas ? blokkenPaa(periode, p.blokk ?? p.fra) : undefined;
  const h = horisont(today);
  // Fjern uten til i en periode som gjentas: gjentakelsen slutter fra datoen, med alle senere blokker.
  const avsluttGjentakelse = op.art === 'fjern' && !!blokk && !op.til;
  const gammelSlutt = (avsluttGjentakelse ? periode.gjentas?.til : blokk ? blokk.til : periode.til) ?? h;
  const gammelFra = blokk ? blokk.fra : periode.fra;
  const gamle = new Map<IsoDate, CalendarEntry>();
  for (const e of state.entries) if (e.series === s.id && e.date >= storst(gammelFra, today) && e.date <= minst(gammelSlutt, h)) gamle.set(e.date, e);
  const innholdFor = (d: IsoDate): Innhold => {
    const e = gamle.get(d);
    if (e) return innholdAv(e);
    const del = delPaa(s.deler, d);
    return del ? { ...(del.tid ? { tid: del.tid } : {}), ...(del.merknad ? { merknad: del.merknad } : {}) } : {};
  };
  // En ny merknad for hele perioden erstatter dagenes (#923).
  const innholdPaa = (d: IsoDate): Innhold => medMerknad(innholdFor(d), nyMerknad(op));
  const base = { gamle, serie: { s, periode }, medarbeider: p.medarbeider, status: p.status, sperret, redigering: false, nytt: {} };
  const unntakUtenfor = (deler: readonly Seriedel[]) => s.unntak.filter((u) => delPaa(deler, u.dato)).map(({ dato, art }) => ({ dato, art }));
  const dagerI = (deler: readonly Seriedel[], fra: IsoDate, til: IsoDate, unntak: readonly { dato: IsoDate }[]) => utenUnntak(forekomsterI(deler, storst(fra, today), minst(til, h)), unntak, innholdPaa);

  if (op.art === 'fjern') {
    const fra = storst(op.fra ?? gammelFra, today);
    const til = op.til;
    if ((blokk && !avsluttGjentakelse) || forekomster || (til && til < gammelSlutt)) {
      // Bare dagene i tidsrommet (blokken) blir unntak; resten står.
      const slutt = til ?? gammelSlutt;
      const dager = forekomsterI(s.deler, fra, minst(slutt, h)).filter((d) => iPerioden(s, d));
      const unntak = [...unntakUtenfor(s.deler).filter((u) => !dager.includes(u.dato)), ...dager.map((dato) => ({ dato, art: 'slettet' as const }))];
      // Dagene som står igjen: aldri dem som alt er tatt ut av perioden (unntakene), så en annen status der røres ikke.
      const maal = dagerI(s.deler, gammelFra, gammelSlutt, unntak);
      return { ...base, maal, resultat: { fra: gammelFra, ...(til ? { til } : {}) }, serieplan: { ny: false, deler: s.deler, unntak }, vindu: { fra, til: minst(slutt, h) } };
    }
    // Fridagene rett før det som fjernes, bandt bare perioden sammen, og dagene som alt er tatt ut, har ingenting å
    // stå for: perioden slutter på den siste dagen den har, så ingen løse helgedager står igjen (#1109, A2S-04;
    // databasen: `personal.fridag_uten_feste`).
    const bro = periodenesBrodager(state, today);
    const tattUt = new Set(s.unntak.filter((u) => u.art !== 'endret').map((u) => u.dato));
    let kutt = fra;
    while (kutt > storst(gammelFra, today) && (bro(addDays(kutt, -1)) || tattUt.has(addDays(kutt, -1)))) kutt = addDays(kutt, -1);
    const deler = endreFra(s.deler, kutt, null);
    const unntak = unntakUtenfor(deler);
    const maal = dagerI(deler, gammelFra, gammelSlutt, unntak);
    return { ...base, maal, resultat: { fra: gammelFra, til: addDays(kutt, -1) }, serieplan: { ny: false, deler, unntak }, vindu: { fra: kutt, til: minst(gammelSlutt, h) } };
  }

  if (!periode.til && !periode.gjentas && op.art === 'flytt') sperret.push(PERIODESPERRE.ubestemt);
  const begynt = gammelFra < today;
  const nyFra = op.art === 'flytt' ? op.nyFra : op.fra;
  if ((op.art === 'flytt' && begynt) || (op.art === 'kanter' && begynt && op.fra !== gammelFra)) sperret.push(PERIODESPERRE.begynt);
  if (nyFra < today && !begynt) sperret.push({ grunn: PERIODEMELDING.start, hva: 'Velg en dato fra i dag.' });
  // Uten til: perioden varer inntil videre (bare en periode som ikke gjentas, med en status som kan ha ubestemt tid).
  const apen = op.art === 'kanter' && !op.til;
  if (apen && (blokk || !ubestemtTid(rules, p.status))) sperret.push({ grunn: PERIODEMELDING.ubestemt, hva: 'Velg en til-dato.' });
  const kilde = eachDay(gammelFra, minst(gammelSlutt, h)).filter((d) => iPerioden(s, d));
  const vanlig = felles(kilde.filter((d) => d >= today).map(innholdPaa));

  // De nye dagene og innholdet dag for dag.
  let nyTil: IsoDate;
  const innhold = new Map<IsoDate, Innhold>();
  if (op.art === 'flytt') {
    const kart = flyttedager(state, kilde, gammelFra, op.nyFra, op.dagspenn, today);
    nyTil = op.dagspenn ? vistDag(state, op.nyFra, op.dagspenn, today) : addDays(op.nyFra, diffDays(gammelFra, gammelSlutt));
    for (const [ny, gammel] of kart) innhold.set(ny, innholdPaa(gammel));
  } else {
    nyTil = op.til ?? h;
    for (const d of kilde) if (d >= op.fra && d <= nyTil) innhold.set(d, innholdPaa(d));
  }
  const nyeDeler = delerFraDager(p.status, nyFra, nyTil, (d) => innhold.get(d) ?? vanlig);
  if (apen) delete nyeDeler[nyeDeler.length - 1]!.til;
  const resultat = { fra: nyFra, ...(apen ? {} : { til: nyTil }) };

  if (blokk && op.art === 'kanter') {
    // En periode som gjentas, endres fra blokken som er åpnet: delene før står, og den nye blokken, takten og slutten gjelder derfra (#849).
    const gjentas = op.gjentas === undefined ? periode.gjentas : (op.gjentas ?? undefined);
    const ny: Fravaersperiode = { ...seriensInnhold({ status: p.status, ...vanlig }), fra: op.fra, til: nyTil, ...(gjentas ? { gjentas } : {}) };
    const deler = endrePeriodeFra(s.deler, fraIDag(minst(blokk.fra, op.fra), today), ny);
    const slutt = gjentas ? (gjentas.til ?? h) : nyTil;
    const unntak = unntakUtenfor(deler);
    const maal = utenUnntak(forekomsterI(deler, storst(op.fra, today), minst(slutt, h)), unntak, (d) => innhold.get(d) ?? vanlig);
    return { ...base, maal, resultat: { fra: op.fra, til: nyTil }, serieplan: { ny: false, deler, unntak }, vindu: { fra: storst(minst(op.fra, blokk.fra), today), til: minst(storst(slutt, blokk.til ?? blokk.fra), h) } };
  }
  if (blokk) {
    // En blokk i en periode som gjentas: blokkens dager fra i dag blir unntak, og den flyttede eller endrede blokken blir en egen periode.
    const gamleDager = forekomsterI(s.deler, storst(blokk.fra, today), minst(blokk.til ?? blokk.fra, h)).filter((d) => iPerioden(s, d));
    const unntak = [...unntakUtenfor(s.deler).filter((u) => !gamleDager.includes(u.dato)), ...gamleDager.map((dato) => ({ dato, art: 'slettet' as const }))];
    const maal = new Map(forekomsterI(nyeDeler, storst(nyFra, today), minst(nyTil, h)).map((d) => [d, innhold.get(d) ?? vanlig] as const));
    return { ...base, maal, resultat, serieplan: { ny: false, deler: s.deler, unntak, flyttBlokk: { deler: nyeDeler } }, vindu: { fra: minst(nyFra, blokk.fra), til: storst(nyTil, blokk.til ?? blokk.fra) } };
  }
  // Perioden selv: delene før i dag står (en påbegynt periode endrer bare slutten), og de nye delene fra den nye starten.
  const deler = begynt ? [...endreFra(s.deler, today, null), ...nyeDeler.flatMap((d) => (d.til && d.til < today ? [] : [{ ...d, fra: storst(d.fra, today), anker: storst(d.fra, today) }]))] : nyeDeler;
  const unntak = unntakUtenfor(deler);
  const maal = utenUnntak(forekomsterI(deler, storst(nyFra, today), minst(nyTil, h)), unntak, (d) => innhold.get(d) ?? vanlig);
  return { ...base, maal, resultat, serieplan: { ny: false, deler, unntak }, vindu: { fra: minst(nyFra, storst(gammelFra, today)), til: storst(nyTil, minst(gammelSlutt, h)) } };
}

/**
 * En annen status for hele perioden (#900). Den gamle statusen erstattes fra
 * periodens start (eller i dag, når den har begynt: dagene som har vært, står),
 * og en periode som gjentas fra blokken som er åpnet. Den nye perioden lagres
 * som en ny periode av den nye statusen ville vært (`somSerie`): en serie når
 * statusen kan gjentas og perioden har flere dager, ubestemt slutt eller
 * gjentas, ellers registreringer dag for dag. Klokkeslett og merknad følger
 * dagene, og unntakene i perioden (dager med en annen status eller valgt bort)
 * blir ikke en del av den nye.
 *
 * `bakover` (#945, `fortiden`): hele perioden byttes, også dagene som har vært,
 * dag for dag (`s` er da ikke med: forekomstene er registreringene).
 */
function tolkBytte(g: Periodegrunnlag, op: Extract<Enkeltoperasjon, { art: 'kanter' }> & { status: string }, s: Statusserie | undefined, sperret: Periodesperre[], bakover = false): Tolkning {
  const { state, today } = g;
  const p = op.periode;
  const S1 = p.status;
  const S2 = op.status;
  const h = horisont(today);
  const rules = rulesForDate(state, storst(op.fra, today), today);
  const navn = statusIndex(rules).get(S2)?.name ?? 'Statusen';

  // Den gamle perioden: dagene fra start (eller i dag), innholdet dag for dag og unntakene.
  const periode = s ? (somPeriode(s, periodeRegler(state), p.blokk ?? p.fra) ?? undefined) : undefined;
  const blokk = periode?.gjentas ? blokkenPaa(periode, p.blokk ?? p.fra) : undefined;
  const gammelFra = blokk?.fra ?? periode?.fra ?? p.fra;
  const start = bakover ? gammelFra : storst(gammelFra, today);
  // Seriens deler fra start med den gamle statusen etter hverandre (en periode som gjentas kan ha flere, etter
  // «Denne og alle fremtidige»), og om bare statusen byttes: samme datoer og samme gjentakelse.
  const fraStart = s ? endreFra(s.deler, start, { endring: {} }).filter((d) => d.fra >= start) : [];
  const brudd = fraStart.findIndex((d) => d.status !== S1);
  const loep = brudd < 0 ? fraStart : fraStart.slice(0, brudd);
  const bareStatus =
    !!blokk &&
    !!periode?.gjentas &&
    op.fra === blokk.fra &&
    op.til === blokk.til &&
    (op.gjentas === undefined || (!!op.gjentas && op.gjentas.uker === periode.gjentas.uker && (op.gjentas.til ?? null) === (periode.gjentas.til ?? null)));
  const gjentas = blokk ? (op.gjentas === undefined ? periode?.gjentas : (op.gjentas ?? undefined)) : (op.gjentas ?? undefined);
  // En periode som gjentas, byttes fra blokken og ut gjentakelsen, og videre ut de senere delene med statusen
  // som den nye gjentakelsen når inn i (så de frigis med resten og ikke blir en annen status); bare statusen:
  // ut alle delene med statusen.
  const loepTil = loep.length ? (loep[loep.length - 1]!.til ?? h) : undefined;
  const gammelTil =
    (bareStatus
      ? loep[loep.length - 1]?.til
      : blokk
        ? gjentas && loepTil
          ? storst(periode?.gjentas?.til ?? h, minst(gjentas.til ?? h, loepTil))
          : periode?.gjentas?.til
        : (periode?.til ?? (s ? undefined : (p.til ?? p.fra)))) ?? h;
  const gamle = new Map<IsoDate, CalendarEntry>();
  if (s) {
    for (const e of state.entries) if (e.series === s.id && e.date >= start && e.date <= minst(gammelTil, h)) gamle.set(e.date, e);
  } else for (const [d, e] of dagerMed(state, p.medarbeider, S1, start, gammelTil)) gamle.set(d, e);
  const innholdFor = (d: IsoDate): Innhold => {
    const e = gamle.get(d);
    if (e) return innholdAv(e);
    const del = s && delPaa(s.deler, d);
    return del ? { ...(del.tid ? { tid: del.tid } : {}), ...(del.merknad ? { merknad: del.merknad } : {}) } : {};
  };
  // En ny merknad for hele perioden erstatter dagenes (#923).
  const merknad = nyMerknad(op);
  const innholdPaa = (d: IsoDate): Innhold => medMerknad(innholdFor(d), merknad);
  const medNyMerknad = (e: Serieendring): Serieendring => (merknad === undefined ? e : { ...e, merknad: merknad || null });
  const vanlig = felles([...gamle.keys()].map(innholdPaa));
  // Unntakene i den gamle serien (en annen status eller valgt bort) blir ikke dager i den nye.
  const unntak = new Set((s?.unntak ?? []).map((u) => u.dato).filter((d) => d >= start && d <= gammelTil));
  const gammelSerie = s
    ? (() => {
        // Delene etter tidsrommet som byttes, står (#905, kontrollen).
        const etter = endreFra(s.deler, addDays(gammelTil, 1), { endring: {} }).filter((d) => d.fra > gammelTil);
        const deler = [...endreFra(s.deler, start, null), ...etter];
        return { s, deler, unntak: s.unntak.filter((u) => delPaa(deler, u.dato)).map(({ dato, art }) => ({ dato, art })) };
      })()
    : undefined;

  // De nye datoene.
  const begynt = gammelFra < today && !bakover;
  if (begynt && op.fra !== gammelFra) sperret.push(PERIODESPERRE.begynt);
  if (!begynt && !bakover && op.fra < today) sperret.push({ grunn: PERIODEMELDING.start, hva: 'Velg en dato fra i dag.' });
  const nyFra = bakover ? op.fra : storst(op.fra, today);
  const serie = !bakover && kanGjentas(rules, S2) && (!!gjentas || !op.til || op.til > nyFra);
  if (gjentas && !kanGjentas(rules, S2)) sperret.push({ grunn: `${navn} kan ikke gjentas.`, hva: 'Velg en annen status, eller slutt å gjenta perioden.' });
  if (!op.til && !gjentas && !(serie && ubestemtTid(rules, S2))) sperret.push({ grunn: PERIODEMELDING.ubestemt, hva: 'Velg en til-dato.' });
  const nyTil = op.til ?? h;
  // En dag i den gamle perioden som ikke var en av dagene (en tom fridag imellom), blir det heller ikke nå;
  // i en periode som gjentas, gir takten dagene (ukene imellom er ikke fridager).
  const iGammel = (d: IsoDate) => d >= start && d <= minst(gammelTil, h);
  const tar = (d: IsoDate) => !unntak.has(d) && (!!gjentas || gamle.has(d) || !iGammel(d));
  const innhold = (d: IsoDate) => (gamle.has(d) ? innholdPaa(d) : vanlig);
  const base = {
    medarbeider: p.medarbeider,
    status: S2,
    sperret,
    redigering: false,
    nytt: {},
    gamle,
    bytte: { status: S1, fra: start, ...(s && !periode?.til && !periode?.gjentas?.til ? {} : { til: minst(gammelTil, h) }), ...(gammelSerie ? { serie: gammelSerie } : {}) },
  };
  const vindu = { fra: minst(nyFra, start), til: minst(storst(nyTil, gammelTil), h) };
  const resultat = { fra: nyFra, ...(op.til ? { til: op.til } : {}) };

  if (serie) {
    // Den nye statusen som serie: daglige deler med innholdet dag for dag, eller én del som gjentas.
    let deler: Seriedel[];
    if (bareStatus) {
      // Hver del får den nye statusen med sin egen regel, sitt anker og sitt innhold.
      deler = loep.map((d) => ({ ...d, ...medEndring(d, medNyMerknad({ status: S2 })) }));
    } else if (gjentas) {
      const forste = blokk && op.til ? { fra: op.fra, til: op.til } : { fra: op.fra, ...(op.til ? { til: op.til } : {}) };
      // De senere delene den nye gjentakelsen når inn i, beholder hver sitt innhold (merknaden, klokkeslettet).
      const senere = loep.slice(1).filter((d) => d.fra <= gammelTil);
      const innholdI = (d: Seriedel): Serieendring => medNyMerknad({ tid: d.tid ?? null, merknad: d.merknad ?? null });
      const [del] = periodedeler({ ...(senere.length ? medEndring({ status: S2 }, innholdI(loep[0]!)) : seriensInnhold({ status: S2, ...vanlig })), ...forste, gjentas });
      deler = senere.reduce((ds, d) => endreFra(ds, d.fra, { endring: innholdI(d) }), [{ ...del!, fra: storst(del!.fra, today) }]);
    } else {
      deler = delerFraDager(S2, nyFra, nyTil, innhold);
      if (!op.til) delete deler[deler.length - 1]!.til;
    }
    const slutt = minst(bareStatus ? gammelTil : gjentas ? (gjentas.til ?? h) : nyTil, h);
    const dager = forekomsterI(deler, nyFra, slutt);
    const utelat = dager.filter((d) => !tar(d));
    const maal = new Map(dager.filter(tar).map((d) => [d, innhold(d)] as const));
    return { ...base, maal, resultat, serieplan: { ny: true, deler, unntak: [] }, utelat, vindu: { fra: vindu.fra, til: storst(vindu.til, slutt) } };
  }
  // Den nye statusen dag for dag.
  const flere = nyTil > nyFra;
  const maal = new Map(
    eachDay(nyFra, nyTil)
      .filter((d) => tar(d) && (!flere || kanStaa(state, p.medarbeider, S2, d, today)))
      .map((d) => [d, { ...innhold(d), ...(gamle.get(d)?.locked ? { laast: true } : {}) }] as const),
  );
  return { ...base, maal, resultat: { fra: nyFra, til: nyTil }, vindu };
}

/** Dagene serien skriver: forekomstene uten unntakene den beholder (dem skriver serien aldri). */
function utenUnntak<T>(dager: readonly IsoDate[], unntak: readonly { dato: IsoDate }[], innhold: (d: IsoDate) => T): Map<IsoDate, T> {
  const borte = new Set(unntak.map((u) => u.dato));
  return new Map(dager.filter((d) => !borte.has(d)).map((d) => [d, innhold(d)] as const));
}

// --- Gjenopprettingen (#957) --------------------------------------------------------------------

const innholdAvDel = (d: Seriedel | undefined): Innhold => (d ? { ...(d.tid ? { tid: d.tid } : {}), ...(d.merknad ? { merknad: d.merknad } : {}) } : {});

/** Naboer som er den samme delen delt i to (samme anker, regel og innhold, rett etter hverandre), som én del. */
function utenSkjoter(deler: readonly Seriedel[]): Seriedel[] {
  const ut: Seriedel[] = [];
  for (const d of deler) {
    const f = ut[ut.length - 1];
    if (f?.til && d.fra === addDays(f.til, 1) && f.anker === d.anker && sammeRegel(f.regel, d.regel) && f.status === d.status && sammeTid(f.tid, d.tid) && (f.merknad ?? '') === (d.merknad ?? '')) {
      const { til: _til, ...rest } = f;
      ut[ut.length - 1] = { ...rest, ...(d.til ? { til: d.til } : {}) };
    } else ut.push({ ...d });
  }
  return ut;
}

/**
 * Tolkningen av en gjenoppretting (#957), etter hva versjonen var og hva som
 * står nå:
 *
 * 1. En vanlig gjentakelse: forekomstene knyttes til igjen (unntakene
 *    fjernes), eller delene og unntakene settes tilbake fra datoen. Finnes
 *    ikke serien lenger fra i dag, lages en ny fra datoen.
 * 2. En periode som er lagret som en serie med statusen: serien skrives om.
 *    Dagene den beholder og dagene fra versjonen er periodens dager; de andre
 *    dagene i tidsrommet er unntak (de som alt er det, står som de er).
 * 3. Ellers dagene for seg: en ny serie når statusen kan gjentas og perioden
 *    har flere dager fra i dag eller ubestemt slutt, ellers registreringer
 *    dag for dag (også alt før i dag, og vakter).
 */
function tolkGjenoppretting(g: Periodegrunnlag, op: Gjenopprettingsoperasjon, sperret: Periodesperre[], behold: boolean): Tolkning {
  const { state, today } = g;
  const M = op.medarbeider;
  const S = op.status;
  const h = horisont(today);
  const rules = rulesForDate(state, storst(op.fra, today), today);
  const dager = new Map(
    [...op.dager]
      .sort((a, b) => a.dato.localeCompare(b.dato))
      .map((d) => [d.dato, { ...(d.tid ? { tid: d.tid } : {}), ...(d.merknad ? { merknad: d.merknad } : {}), ...(d.laast ? { laast: true } : {}) } as Innhold & { laast?: boolean }] as const),
  );
  const utenLaas = (m: Innhold & { laast?: boolean }): Innhold => ({ ...(m.tid ? { tid: m.tid } : {}), ...(m.merknad ? { merknad: m.merknad } : {}) });
  const base = { medarbeider: M, status: S, sperret, redigering: false, nytt: {}, gjenoppretter: { nyere: new Set(op.nyere ?? []) } };
  const serieceller = (id: string, fra: IsoDate) => {
    const ut = new Map<IsoDate, CalendarEntry>();
    for (const e of state.entries) if (e.series === id && e.date >= fra && e.date <= h) ut.set(e.date, e);
    return ut;
  };
  const sisteAv = (datoer: Iterable<IsoDate>) => [...datoer].sort().pop();
  // De endrede forekomstene (unntak `endret`, løsrevet fra serien) på datoene serien får tilbake: forekomsten erstatter
  // dem, også når statusen kan stå flere ganger samme dag (#1028). Uten kombinasjoner gjør planen det alt.
  const losrevne = (s: Statusserie, tilbake: (d: IsoDate) => boolean): { losrevne?: ReadonlySet<string> } => {
    const ider = new Set(
      s.unntak.flatMap((u) => (u.art === 'endret' && u.oppforing && u.dato >= today && tilbake(u.dato) && state.entries.some((x) => x.id === u.oppforing && x.personId === M && x.date === u.dato && !x.series) ? [u.oppforing] : [])),
    );
    return ider.size ? { losrevne: ider } : {};
  };
  const ubestemtSperre = { grunn: PERIODEMELDING.ubestemt, hva: 'Gjenopprett dagene hver for seg.' };

  // 1. En vanlig gjentakelse.
  if (op.gjentakelse) {
    const bilde = op.gjentakelse;
    const s = g.serier.find((x) => x.id === bilde.serie);
    if (op.til) {
      // Forekomstene knyttes til gjentakelsen igjen: unntakene for datoene fjernes, og regelen gir innholdet.
      const datoer = [...dager.keys()];
      const vindu = { fra: datoer[0] ?? op.fra, til: datoer[datoer.length - 1] ?? op.til };
      if (!s || !datoer.length || datoer.some((d) => d < today || delPaa(s.deler, d)?.status !== S)) {
        sperret.push(PERIODESPERRE.gjentakelsen);
        return { ...base, gamle: new Map(), maal: new Map(), resultat: vindu, vindu };
      }
      const unntak = s.unntak.filter((u) => !dager.has(u.dato)).map(({ dato, art }) => ({ dato, art }));
      const gamle = new Map([...serieceller(s.id, vindu.fra)].filter(([d]) => dager.has(d)));
      return {
        ...base,
        ...losrevne(s, (d) => dager.has(d)),
        gamle,
        maal: new Map(datoer.map((d) => [d, innholdAvDel(delPaa(s.deler, d))] as const)),
        resultat: vindu,
        serie: { s, periode: { status: S, ...vindu } },
        serieplan: { ny: false, deler: s.deler, unntak },
        vindu,
      };
    }
    const start = storst(op.fra, today);
    const fraBildet = delerFra(bilde.deler, start);
    const deler = s ? utenSkjoter([...endreFra(s.deler, start, null), ...fraBildet]) : fraBildet;
    if (deler.some((d) => d.status !== S)) sperret.push(PERIODESPERRE.flereStatuser);
    const senere = bilde.unntak.filter((u) => u.dato >= start);
    const unntak = s ? [...s.unntak.filter((u) => u.dato < start), ...senere].filter((u) => delPaa(deler, u.dato)).map(({ dato, art }) => ({ dato, art })) : [];
    const utelat = s ? [] : senere.map((u) => u.dato);
    const borte = new Set([...unntak.map((u) => u.dato), ...utelat]);
    const maal = new Map(forekomsterI(deler, start, h).filter((d) => !borte.has(d)).map((d) => [d, innholdAvDel(delPaa(deler, d))] as const));
    const gamle = s ? serieceller(s.id, start) : new Map<IsoDate, CalendarEntry>();
    const siste = deler[deler.length - 1];
    const slutt = sisteAv([...maal.keys(), ...gamle.keys()]) ?? start;
    return {
      ...base,
      ...(s ? losrevne(s, (d) => maal.has(d)) : {}),
      gamle,
      maal,
      resultat: { fra: start, ...(siste?.til ? { til: siste.til } : {}) },
      ...(s ? { serie: { s, periode: { status: S, fra: start } } } : {}),
      serieplan: { ny: !s, deler, unntak },
      utelat,
      vindu: { fra: start, til: minst(slutt, h) },
    };
  }

  const fjernes = new Set(op.naa?.fjernes ?? []);
  const sisteDag = sisteAv(dager.keys());

  // 2. Perioden er lagret som en serie med statusen: serien skrives om.
  const s = op.naa?.serie && op.naa.status === S && kanGjentas(rules, S) ? g.serier.find((x) => x.id === op.naa!.serie) : undefined;
  const begynt = !!s?.deler[0] && s.deler[0].fra < today;
  const forste = begynt ? today : storst(op.fra, today);
  const apen = !op.til;
  const nyTil = op.til ?? h;
  // Forbi horisonten har serien ingen dager å skrive: dagene gjenopprettes da for seg (3), så planen alltid har en
  // virkning (#1109, A2H-10).
  if (s && sisteDag && sisteDag >= today && forste <= nyTil && forste <= h) {
    if (apen && !ubestemtTid(rules, S)) sperret.push(ubestemtSperre);
    const gamle = serieceller(s.id, today);
    const beholdes = (d: IsoDate) => gamle.has(d) && !fjernes.has(d);
    // Med «Behold» står en dag serien har, som er endret for seg etter versjonen, i serien med innholdet den har nå.
    const staar = new Set(behold ? [...base.gjenoppretter.nyere].filter(beholdes) : []);
    const innholdPaa = (d: IsoDate): Innhold | undefined => {
      const m = staar.has(d) ? undefined : dager.get(d);
      return m ? utenLaas(m) : beholdes(d) ? innholdAv(gamle.get(d)!) : undefined;
    };
    const vindusdager = eachDay(forste, minst(nyTil, h));
    // Etter den siste dagen som er skrevet, fortsetter en periode på ubestemt tid.
    const skrevetTil = sisteAv([...dager.keys(), ...gamle.keys()]) ?? forste;
    const med = (d: IsoDate) => dager.has(d) || beholdes(d) || (apen && d > skrevetTil);
    const vanlig = felles(vindusdager.flatMap((d) => innholdPaa(d) ?? []));
    const nyeDeler = delerFraDager(S, forste, nyTil, (d) => innholdPaa(d) ?? vanlig);
    if (apen) delete nyeDeler[nyeDeler.length - 1]!.til;
    const deler = begynt ? [...endreFra(s.deler, today, null), ...nyeDeler] : nyeDeler;
    // Dagene i tidsrommet som ikke er periodens: de som alt er unntak, står som de er; en dag med noe annet
    // utelates, og en tom dag (eller seriens egen forekomst som fjernes) blir et unntak.
    const fantes = new Map(s.unntak.map((u) => [u.dato, u.art] as const));
    const unntak: Pick<Serieunntak, 'dato' | 'art'>[] = [];
    const utelat: IsoDate[] = [];
    const maal = new Map<IsoDate, Innhold>();
    for (const d of vindusdager) {
      if (med(d)) {
        maal.set(d, innholdPaa(d) ?? vanlig);
        continue;
      }
      const art = fantes.get(d);
      if (art) unntak.push({ dato: d, art });
      else if (kanStaa(state, M, S, d, today)) {
        // Opptatt: en annen registrering med statusen, eller en den ikke kan stå sammen med (#1028).
        const r = rulesForDate(state, d, today);
        const opptatt = entriesAt(state, M, d, today).some((e) => e.series !== s.id && !e.activity && (e.statusId === S || !canCombine(r, e.statusId, S)));
        if (opptatt) utelat.push(d);
        else unntak.push({ dato: d, art: 'slettet' });
      }
    }
    const fra = begynt ? s.deler[0]!.fra : forste;
    return {
      ...base,
      gjenoppretter: { ...base.gjenoppretter, staar },
      gamle,
      maal,
      resultat: { fra, ...(apen ? {} : { til: nyTil }) },
      serie: { s, periode: { status: S, fra, ...(apen ? {} : { til: nyTil }) } },
      serieplan: { ny: false, deler, unntak },
      utelat,
      vindu: { fra: forste, til: minst(storst(nyTil, sisteAv(gamle.keys()) ?? forste), h) },
    };
  }

  // 3. Dagene for seg. Det registreringen har nå og ikke skal ha (eller har med en annen status), fjernes som celler.
  const naaStatus = op.naa?.status ?? S;
  const gamle = new Map<IsoDate, CalendarEntry>();
  const angitt = new Map<IsoDate, CalendarEntry>();
  for (const e of angitte(state, M, op.oppforinger)) angitt.set(e.date, e);
  for (const d of [...fjernes].sort()) {
    const e = angitt.get(d) ?? medStatus(state, M, d, naaStatus);
    if (e) gamle.set(d, e);
  }
  // Registreringen som gjenopprettes på en dag den beholder: den endres, også til en annen status.
  for (const [d, e] of angitt) if (dager.has(d) && !gamle.has(d)) gamle.set(d, e);
  const gamledatoer = [...gamle.keys()];
  const bytte = naaStatus !== S && gamledatoer.length ? { bytte: { status: naaStatus, fra: gamledatoer[0]!, til: gamledatoer[gamledatoer.length - 1]! } } : {};
  const forsteDag = [...dager.keys()][0];
  if (apen && op.fra > h) sperret.push(PERIODESPERRE.forLangtFrem(h));
  if (forsteDag && sisteDag && kanGjentas(rules, S) && op.fra >= today && op.fra <= h && (apen || nyTil > op.fra)) {
    if (apen && !ubestemtTid(rules, S)) sperret.push(ubestemtSperre);
    const vanlig = felles([...dager.values()].map(utenLaas));
    const innholdPaa = (d: IsoDate): Innhold => {
      const m = dager.get(d);
      return m ? utenLaas(m) : vanlig;
    };
    const deler = delerFraDager(S, op.fra, nyTil, innholdPaa);
    if (apen) delete deler[deler.length - 1]!.til;
    const vindusdager = eachDay(op.fra, minst(nyTil, h));
    const med = (d: IsoDate) => dager.has(d) || (apen && d > sisteDag);
    const alle = [...vindusdager, ...gamledatoer].sort();
    return {
      ...base,
      gamle,
      maal: new Map(vindusdager.filter(med).map((d) => [d, innholdPaa(d)] as const)),
      resultat: { fra: op.fra, ...(apen ? {} : { til: nyTil }) },
      serieplan: { ny: true, deler, unntak: [] },
      utelat: vindusdager.filter((d) => !med(d)),
      vindu: { fra: alle[0]!, til: alle[alle.length - 1]! },
      ...bytte,
    };
  }
  const alle = [...dager.keys(), ...gamledatoer, ...(forsteDag ? [] : [op.fra])].sort();
  const fra = alle[0]!;
  const til = alle[alle.length - 1]!;
  return {
    ...base,
    gamle,
    maal: dager,
    // Uten dager igjen: det tomme tidsrommet (som når en periode fjernes).
    resultat: forsteDag && sisteDag ? { fra: forsteDag, til: sisteDag } : { fra, til: addDays(fra, -1) },
    redigering: dager.size <= 1 && fra === til,
    vindu: { fra, til },
    ...bytte,
  };
}

// --- Planen -------------------------------------------------------------------------------------

/** Perioden (forløpet) registreringen er en del av, i kalenderen slik den er nå. */
function periodeFor(state: PlannerState, e: CalendarEntry, today: IsoDate): Periodereferanse {
  const k: Kjent = {
    // Forløpet for registreringens status; de andre statusene samme dag er ikke en del av det (#1028).
    status: (d) => (harStatus(state, e.personId, d, e.statusId) ? e.statusId : entryAt(state, e.personId, d, today)?.statusId),
    fra: addDays(e.date, -400),
    til: addDays(e.date, 400),
    bro: periodenesBrodager(state, today),
    innhold: (d) => {
      const dagens = entriesAt(state, e.personId, d, today);
      const x = (dagens.find((y) => y.statusId === e.statusId && y.series === e.series) ?? dagens.find((y) => y.statusId === e.statusId) ?? entryAt(state, e.personId, d, today))?.series;
      return x ? { serie: x } : {};
    },
    // En status som kan stå flere ganger samme dag (Møte), er bare forløpet til sin egen serie (#1028).
    flere: (s) => canCombine(rulesForDate(state, e.date, today), s, s),
  };
  const f = forlopRundt(k, e.date);
  return { medarbeider: e.personId, status: e.statusId, fra: f?.fra ?? e.date, til: f?.til ?? e.date, ...(e.series ? { serie: e.series } : {}) };
}

const unikPeriode = (liste: Periodereferanse[]) => [...new Map(liste.map((p) => [`${p.medarbeider}|${p.status}|${p.fra}|${p.til ?? ''}`, p])).values()];

/**
 * Planen for en periodeendring. Endrer ingenting; den samme funksjonen gir
 * forhåndsvisningen og det som lagres. Se kommentaren øverst.
 */
export function planleggPeriode(g: Periodegrunnlag, op: Periodeoperasjon, valg: Periodevalg = {}): Periodeplan {
  return op.art === 'flere' ? planleggFlere(g, op, valg) : planlegg(g, op, valg).plan;
}

/** Det en gjenoppretting gjør med medarbeiderens dager: kalenderen før og etter på de berørte datoene. */
function virkning(for_: PlannerState, etter: PlannerState, M: string, datoer: readonly IsoDate[], nyere: readonly IsoDate[], aktivitet: readonly IsoDate[]): Gjenopprettingsvirkning {
  const ut: Gjenopprettingsvirkning = { faar: [], mister: [], endres: [], nyere: [...nyere].sort(), aktivitet: [...aktivitet].sort() };
  for (const d of datoer) {
    const a = entriesAt(for_, M, d);
    const b = entriesAt(etter, M, d);
    const fantes = new Set(a.map((x) => x.statusId));
    const lik = (x: CalendarEntry, y: CalendarEntry) => x.statusId === y.statusId && sammeTid(x.time, y.time) && (x.note ?? '') === (y.note ?? '') && !!x.locked === !!y.locked;
    if (!b.length) {
      if (a.length) ut.mister.push(d);
    } else if (b.some((y) => !fantes.has(y.statusId))) ut.faar.push(d);
    else if (a.length !== b.length || b.some((y) => !a.some((x) => lik(x, y)))) ut.endres.push(d);
  }
  return ut;
}

/** Det en plan etterlater, til neste operasjon i `flere`: kalenderen slik den vises, og det seriene fjerner og skriver. */
interface Etterlater {
  neste: PlannerState;
  /** Registreringene seriene fjerner (og den gamle statusens serie frigir), og forekomstene de skriver. */
  serieborte: ReadonlySet<string>;
  serienye: readonly CalendarEntry[];
}

function planlegg(g: Periodegrunnlag, op: Enkeltoperasjon, valg: Periodevalg): { plan: Periodeplan } & Etterlater {
  const { state, today, role } = g;
  const t = tolk(g, op, valg);
  const M = t.medarbeider;
  const S = t.status;
  const sperret = [...t.sperret];
  if (g.hentet && !g.hentet(t.vindu.fra, t.vindu.til)) sperret.push(PERIODESPERRE.hentes);
  if (!personById(state, M)) sperret.push({ grunn: 'Ukjent medarbeider.', hva: 'Velg en medarbeider i kalenderen.' });

  const andreValg = valg.andre ?? 'erstatt';
  const overValg = valg.overtakelse ?? 'bekreft';
  const fjernes = new Set<string>();
  const nye: CalendarEntry[] = [];
  /** Forekomstene serien skriver (bare i forhåndsvisningen; serien skriver dem selv). */
  const serienye: CalendarEntry[] = [];
  /** Forekomstene av serien selv som får nytt innhold når serien skrives. */
  const serieskrevet = new Set<string>();
  const andre: Periodeandre[] = [];
  const egneVakter: Periodeandre[] = [];
  /** Medarbeideren endrer sin egen kalender uten å være vaktplanansvarlig: en egen vakt kan bare stå utenfor perioden. */
  const utenVakter = !t.gjenoppretter && M === g.meg && !can(role, 'editCalendar');
  const overtakelser: Periodeovertakelse[] = [];
  const fylles: Periodeplan['fylles'] = [];
  const tidskonflikter: Periodeplan['tidskonflikter'] = [];
  const merknadskonflikter: Periodeplan['merknadskonflikter'] = [];
  const sammen: Periodereferanse[] = [];
  const utelat: IsoDate[] = [];
  const datoer: IsoDate[] = [];
  let flerePlasser = false;
  const gamleIder = new Set([...t.gamle.values()].map((e) => e.id));
  /** De nye dagene skrives av en serie (en ny, eller den perioden er lagret som). */
  const serielag = !!t.serieplan;
  /** Den gamle perioden er en serie: dens forekomster fjernes av serien, ikke som celler. */
  const gammelSerie = !!t.serie || !!t.bytte?.serie;
  /** Den gamle statusens serie frigis før cellene (#900): forekomstene er borte før noe annet skrives. */
  const forstBorte = new Set(t.bytte?.serie ? gamleIder : []);
  /** En gjenoppretting (#957): innholdet fra versjonen gjelder, og dagene med nyere endringer er et valg. */
  const gj = t.gjenoppretter;
  const nyere: IsoDate[] = [];
  /** Dagene en gjenoppretting lar stå fordi de har en status fra en felles aktivitet (§8.7, A-REV-14). */
  const fraAktivitet: IsoDate[] = [];
  /** Serien som skrives, er en periode: den tar inn en lik registrering selv (ellers må dagen være tom først). */
  const periodeserie = !!t.serieplan && periodeform(t.serieplan.deler, periodeRegler(state)) === S;
  const kladdceller = new Map((g.lag?.kladd?.celler ?? []).map((c) => [cellKey(c.personId, c.date), c]));
  const revisjonAv = (e: CalendarEntry): { revisjon: number; kladd?: true } => {
    const c = kladdceller.get(cellKey(e.personId, e.date));
    if (c && c.date >= today && c.ny?.id === e.id && c.revisjon !== undefined) return { revisjon: c.revisjon, kladd: true };
    return { revisjon: g.revisjon(e) ?? -1 };
  };

  // Dagene perioden ikke lenger har (cellelaget; serien fjerner sine egne forekomster selv). Med en annen status
  // fjernes alle de gamle registreringene; dagene får nye.
  // En gjenoppretting fjerner aldri en status fra en felles aktivitet.
  if (!gammelSerie)
    for (const [d, e] of t.gamle) {
      if (t.maal.has(d) && !t.bytte) continue;
      if (gj && e.activity) fraAktivitet.push(d);
      else fjernes.add(e.id);
    }

  for (const [d, m] of t.maal) {
    // En fridag statusen ikke gjelder (Opplæring i helgen), eller som en gjentakelse hopper over (#1159), tar
    // serien ikke med, uten å spørre (`fridagerI`).
    if (t.serieplan && (!kanStaa(state, M, S, d, today) || hopperOverI(state, t.serieplan.deler, d, today))) continue;
    const rules = rulesForDate(state, d, today);
    const def = statusIndex(rules).get(S);
    const navn = def?.name ?? 'Statusen';
    // Registreringen dagen har med statusen (eller periodens egen ved et bytte), og de andre statusene den ikke
    // kan stå sammen med (#1028). De andre står urørt; med én status per dag er det enhver annen registrering. En
    // status som kan stå flere ganger samme dag (Møte), legges ved siden av den samme statusen.
    const dagens = entriesAt(state, M, d, today);
    const flere = canCombine(rules, S, S);
    const cur = dagens.find((e) => gamleIder.has(e.id)) ?? dagens.find((e) => !!t.losrevne?.has(e.id)) ?? (flere ? undefined : dagens.find((e) => e.statusId === S && !fjernes.has(e.id)));
    const egen = !!cur && gamleIder.has(cur.id);
    const hindrer = dagens.filter((e) => e !== cur && !gamleIder.has(e.id) && !fjernes.has(e.id) && !canCombine(rules, e.statusId, S));

    // En gjenoppretting erstatter aldri en status fra en felles aktivitet (§8.7, A-REV-14): dagen står som den er
    // uansett valg, uten spørsmål, og forhåndsvisningen navngir den. Er statusen fra aktiviteten den samme som
    // gjenopprettes, har dagen den alt.
    if (gj && (cur?.activity || hindrer.some((x) => x.activity))) {
      if (serielag) utelat.push(d);
      if (cur?.activity && cur.statusId === S && !hindrer.some((x) => x.activity)) datoer.push(d);
      else if (!fraAktivitet.includes(d)) fraAktivitet.push(d);
      continue;
    }

    // En dag som er endret for seg etter versjonen som gjenopprettes (#957): med «Behold» står den som den er.
    if (gj?.nyere.has(d)) {
      nyere.push(d);
      if (andreValg === 'behold') {
        // Serien skriver ikke på dagen; en dag den selv har, står i den med innholdet den har nå.
        if (serielag && !gj.staar?.has(d)) utelat.push(d);
        continue;
      }
    }

    // Andres vakter samme dag (én per dag eller fylt bemanning).
    const holdere = (entriesByDate(state.entries).get(d) ?? []).filter((e) => e.statusId === S && e.personId !== M && !fjernes.has(e.id));
    const tak = staffingCap(rules, S, d);
    let tas: CalendarEntry[] = [];
    if (tak !== undefined && holdere.length >= tak && !(cur?.statusId === S)) {
      if (overValg === 'behold') {
        if (serielag) utelat.push(d);
        continue;
      }
      if (tak !== 1) {
        flerePlasser = true;
        sperret.push({ dato: d, ...PERIODESPERRE.flerePlasser(navn, d, holdere.map((h) => personById(state, h.personId)?.name ?? 'ukjent').join(', ')) });
        continue;
      }
      tas = holdere;
    } else if (tak !== undefined && !(cur?.statusId === S) && (dayCoverage(state, d, today).find((sl) => sl.status.id === S)?.missing ?? 0) > 0) {
      fylles.push({ dato: d, status: S });
    }

    // En egen publisert vakt (eller fordelt oppgave) kan medarbeideren ikke endre selv: dagen står utenfor
    // perioden, med vakten som den er, og dialogen navngir den (#1159). Som «Behold som unntak», men uten valg.
    const vakter = utenVakter && d >= today ? hindrer.filter((x) => ownEntryBlocker(state, g.meg, x, today)) : [];
    if (vakter.length) {
      for (const x of vakter) egneVakter.push({ dato: d, status: x.statusId });
      if (serielag) utelat.push(d);
      continue;
    }

    // Egne andre statuser som ikke kan stå sammen med statusen.
    if (hindrer.length) {
      for (const x of hindrer) andre.push({ dato: d, status: x.statusId, ...(x.activity ? {} : { periode: periodeFor(state, x, today) }) });
      if (andreValg === 'behold') {
        if (serielag) utelat.push(d);
        continue;
      }
      for (const x of hindrer) fjernes.add(x.id);
    }
    for (const h of tas) {
      fjernes.add(h.id);
      overtakelser.push({ dato: d, status: S, fra: h.personId, til: M, ...revisjonAv(h) });
    }

    // Innholdet: en lik status ved siden av slås sammen, uten at noe går tapt (hver dag beholder sin merknad).
    let innhold: Innhold = { ...(m.tid ? { tid: m.tid } : {}), ...(m.merknad ? { merknad: m.merknad } : {}) };
    if (cur && cur.statusId === S && !egen) {
      if (!gj) sammen.push(periodeFor(state, cur, today));
      if (!t.redigering && !gj) {
        const o = overlappsinnhold({ status: S, ...(cur.time ? { tid: cur.time } : {}), ...(cur.note ? { merknad: cur.note } : {}) }, { status: S, ...innhold }, valg);
        if (o.konflikter.tid) tidskonflikter.push({ dato: d, ...o.konflikter.tid });
        if (o.konflikter.merknad) merknadskonflikter.push({ dato: d, ...o.konflikter.merknad });
        innhold = { ...(o.innhold.tid ? { tid: o.innhold.tid } : {}), ...(o.innhold.merknad ? { merknad: o.innhold.merknad } : {}) };
      }
      // Serien tar en lik registrering med seg (del A); med det nye klokkeslettet endres cellen først.
      if (serielag && (cur.locked || cur.activity)) {
        utelat.push(d);
        datoer.push(d);
        continue;
      }
    }

    // Reglene for dagen (kvalifikasjon, arbeidsdag, aktiv, merknad, klokkeslett).
    const draft = { personId: M, date: d, statusId: S, ...(innhold.tid ? { time: innhold.tid } : {}), ...(innhold.merknad ? { note: innhold.merknad } : {}) };
    const ignorer = new Set([...fjernes, ...gamleIder]);
    const brudd = planSet(state, draft, today, ignorer).violations.filter((v) => !(v.code === 'note' && innhold.merknad && checkNote(innhold.merknad).ok));
    if (brudd.length) {
      for (const v of brudd) sperret.push({ dato: d, grunn: `${formatDateNo(d)}: ${v.message}`, hva: HVA[v.code] ?? 'Velg andre datoer.' });
      continue;
    }
    datoer.push(d);
    // En gjenoppretting av registreringen selv med en annen status (#1028): den samme registreringen får statusen.
    const omgjort = !!cur && egen && !!gj && !serielag && cur.statusId !== S && !fjernes.has(cur.id);
    if (cur && (cur.statusId === S || omgjort) && (egen || !serielag)) {
      // Klokkeslett og merknad er det beregnede innholdet: et tomt felt fjerner det gamle. En forekomst av
      // serien selv får innholdet fra delene når serien skrives (låsen følger ikke med), så den endres aldri
      // som celle først: det ville gi serien en ny revisjon før den skrives (#884).
      const laast = serielag ? cur.locked : gj ? m.laast : (m.laast ?? cur.locked);
      const neste: CalendarEntry = { ...cur, ...draft, time: draft.time, note: draft.note, locked: laast };
      if (!neste.time) delete neste.time;
      if (!neste.note) delete neste.note;
      if (!neste.locked) delete neste.locked;
      if (omgjort || !sammeTid(neste.time, cur.time) || (neste.note ?? '') !== (cur.note ?? '') || !!neste.locked !== !!cur.locked) {
        (serielag ? serieskrevet : fjernes).add(cur.id);
        (serielag ? serienye : nye).push(neste);
      }
      continue;
    }
    if (serielag) {
      // En lik registrering serien tar med seg: endre cellen først når det nye klokkeslettet eller den nye
      // merknaden skal gjelde (det som står, velger serveren med valget).
      if (gj && cur && cur.statusId === S) {
        // Innholdet fra versjonen gjelder, også der det er tomt. En periode tar inn registreringen når den er
        // lik; en vanlig gjentakelse tar bare en tom dag.
        const ulikt = !sammeTid(innhold.tid, cur.time) || (innhold.merknad ?? '') !== (cur.note ?? '');
        const iPeriode = !cur.series || g.serier.some((x) => x.id === cur.series && periodeform(x.deler, rules) === S);
        if (!periodeserie || !iPeriode) {
          fjernes.add(cur.id);
          serienye.push({ id: newId('p'), ...draft, ruleVersion: rules.version });
        } else if (ulikt) {
          const { time: _time, note: _note, ...rest } = cur;
          fjernes.add(cur.id);
          nye.push({ ...rest, ...(innhold.tid ? { time: innhold.tid } : {}), ...(innhold.merknad ? { note: innhold.merknad } : {}) });
        }
      } else if (cur && cur.statusId === S && ((innhold.tid && !sammeTid(innhold.tid, cur.time)) || (innhold.merknad && innhold.merknad !== cur.note))) {
        fjernes.add(cur.id);
        nye.push({ ...cur, ...(innhold.tid ? { time: innhold.tid } : {}), ...(innhold.merknad ? { note: innhold.merknad } : {}) });
      }
      if (!cur || cur.statusId !== S) serienye.push({ id: newId('p'), ...draft, ruleVersion: rules.version });
      continue;
    }
    nye.push({ id: newId('p'), ...draft, ruleVersion: rules.version, ...(m.laast ? { locked: true } : {}) });
  }

  // Serielaget: forekomstene serien ikke lenger har, fjerner serien selv (forhåndsvisningen viser dem som borte).
  const serieborte = new Set([...(serielag && !t.bytte ? [...t.gamle].filter(([d]) => !t.maal.has(d)).map(([, e]) => e.id) : []), ...serieskrevet]);
  // Kalenderen cellene endres fra (uten det den gamle statusens serie frigir først), cellene etter, og kalenderen
  // etter hele endringen.
  const grunn: PlannerState = forstBorte.size ? { ...state, entries: state.entries.filter((e) => !forstBorte.has(e.id)) } : state;
  const celleneste: PlannerState = { ...grunn, entries: [...grunn.entries.filter((e) => !fjernes.has(e.id)), ...nye] };
  const neste: PlannerState = serielag ? { ...state, entries: [...celleneste.entries.filter((e) => !serieborte.has(e.id)), ...serienye] } : celleneste;
  const berorte = [...new Set([...t.gamle.keys(), ...t.maal.keys()])].sort();

  // Rettighetene og modellens faste krav.
  if (!sperret.length) {
    const feil = transitionErrors(neste, state, berorte, today);
    for (const f of feil) sperret.push({ grunn: f, hva: 'Velg andre datoer, eller behold de andre statusene som unntak.' });
    if (!can(role, 'editCalendar')) {
      const b = ownChangeBlocker(state, neste, g.meg, today);
      if (b) sperret.push({ grunn: b, hva: overtakelser.length ? 'Behold andres vakter som unntak, eller be vaktplanansvarlig om endringen.' : 'Be vaktplanansvarlig om endringen.' });
    } else {
      const mangler = missingAction(role, state, neste);
      if (mangler) sperret.push({ grunn: permissionMessage(role, mangler), hva: 'Be vaktplanansvarlig om endringen.' });
    }
  }

  // Cellene: for vaktplanansvarlige delt mellom kladden og den operative planen, som alle andre endringer.
  let celler: Periodeendring['celler'] = [];
  let kladdUt: Kladdcelle[] = [];
  let kladd: Periodeendring['kladd'] = null;
  if (!sperret.length) {
    try {
      const r = rutet(g, grunn, celleneste, forstBorte);
      celler = r.celler;
      kladdUt = r.kladdUt;
      kladd = r.kladd;
    } catch (e) {
      if (!(e instanceof DomainError)) throw e;
      sperret.push({ grunn: e.message, hva: 'Del endringen i to: de publiserte eller tidligere dagene for seg.' });
    }
  }

  // Seriene.
  const serier: Serieskriving[] = [];
  let tomme: IsoDate[] = [];
  /** Dagene som er tatt ut av serien de nye dagene skrives i (unntakene den får eller beholder). */
  let tattUt: readonly IsoDate[] = [];
  // Den gamle statusens serie frigis først (#900), så den nye kan skrives på datoene.
  if (t.bytte?.serie) {
    const b = t.bytte.serie;
    if (!sammeSerie(b.s, b.deler, b.unntak, [])) serier.push({ art: 'endre', serie: b.s, deler: b.deler, unntak: b.unntak, utelat: [], forst: true });
  }
  if (t.serieplan) {
    const u = [...new Set([...utelat, ...(t.utelat ?? [])])].sort();
    const fridager = t.serieplan.ny || t.serie ? fridagerI(g, M, S, t.serieplan.deler, t.vindu) : [];
    const alleUtelat = [...new Set([...u, ...fridager])].sort();
    if (t.serieplan.ny) {
      tattUt = alleUtelat;
      serier.push({ art: 'ny', deler: t.serieplan.deler, utelat: alleUtelat });
      // En ny serie fyller en ledig dag selv om den er utelatt: dagene som skal stå tomme, fjernes igjen etterpå.
      if (gj)
        tomme = u.filter((d) => {
          const r = rulesForDate(state, d, today);
          // En utelatt dag med en status fra en aktivitet som statusen ikke kan stå sammen med, lar serien stå (#1154).
          return !entriesAt(celleneste, M, d).some((c) => (!c.activity && c.statusId === S) || !canCombine(r, c.statusId, S)) && kanStaa(state, M, S, d, today);
        });
    } else if (t.serie) {
      const utelatt = t.serieplan.flyttBlokk ? [] : alleUtelat;
      // En gjenoppretting lar unntakene stå på dagene som beholdes som de er (#957).
      const staar = gj ? t.serie.s.unntak.filter((x) => u.includes(x.dato) && !t.serieplan!.unntak.some((y) => y.dato === x.dato)).map(({ dato, art }) => ({ dato, art })) : [];
      const unntak = staar.length ? [...t.serieplan.unntak, ...staar].sort((a, b) => a.dato.localeCompare(b.dato)) : t.serieplan.unntak;
      if (t.serieplan.flyttBlokk || !sammeSerie(t.serie.s, t.serieplan.deler, unntak, utelatt))
        serier.push({ art: 'endre', serie: t.serie.s, deler: t.serieplan.deler, unntak, utelat: utelatt });
      const flyttetUtelat = t.serieplan.flyttBlokk ? [...new Set([...u, ...fridagerI(g, M, S, t.serieplan.flyttBlokk.deler, t.vindu)])].sort() : [];
      if (t.serieplan.flyttBlokk) serier.push({ art: 'ny', deler: t.serieplan.flyttBlokk.deler, utelat: flyttetUtelat });
      // Den flyttede blokken skrives i en ny serie, med bare sine egne unntak.
      tattUt = t.serieplan.flyttBlokk ? flyttetUtelat : [...unntak.map((x) => x.dato), ...utelatt];
    }
  }

  const udekket = sperret.length ? [] : coverageEffects(state, neste, berorte, today);
  const trengerValg: Periodeplan['trengerValg'] = [];
  if (egneVakter.length && !valg.vakter) trengerValg.push('vakter');
  if ((andre.length || nyere.length) && !valg.andre) trengerValg.push('andre');
  if ((overtakelser.length || flerePlasser) && !valg.overtakelse) trengerValg.push('overtakelse');
  if (tidskonflikter.length && !valg.tid) trengerValg.push('tid');
  if (merknadskonflikter.length && !valg.merknad) trengerValg.push('merknad');

  // Dagene som får statusen. I en periode lagret som serie blir en fridag ikke stående når arbeidsdagen ved siden av er
  // tatt ut av perioden og ikke har statusen (#1109): databasen fjerner den (`personal.fridag_uten_feste`), så planen
  // lover den ikke.
  const lovet = new Set(datoer);
  const ute = new Set(tattUt);
  const bundet = periodenesBrodager(state, today);
  const los = (d: IsoDate) => periodeserie && fridagUtenFeste(d, bundet, (x) => ute.has(x), (x) => lovet.has(x) || harStatus(neste, M, x, S));
  const sorterteDatoer = [...lovet].filter((d) => !los(d)).sort();
  const resultat = { ...t.resultat, dager: sorterteDatoer.length, datoer: sorterteDatoer };
  // En gjenoppretting kan være bare å fjerne det som er kommet til, eller å la alt nyere stå.
  const bareBort = !!gj && (fjernes.size > 0 || nyere.length > 0 || fraAktivitet.length > 0 || !t.maal.size);
  if (!sperret.length && op.art !== 'fjern' && !bareBort && !sorterteDatoer.length && !andre.length && !overtakelser.length && (!t.serie || t.bytte)) {
    // Uten dager fordi perioden begynner forbi horisonten, sier sperren det (#1109, A2S-07).
    sperret.push(t.serieplan && t.resultat.fra > horisont(today) ? PERIODESPERRE.forLangtFrem(horisont(today)) : PERIODESPERRE.tom);
  }

  // En periode brukeren lager, flytter eller utvider dag for dag (bakover i tid, eller en vakt) over fridager uten
  // statusen er én periode uansett antallet arbeidsdager på hver side (#951): serveren får dagene med, og den
  // gamle perioden også, så Angre setter den sammen igjen.
  const fridag = periodenesBrodager(state, today);
  const uttrykkelig: Uttrykkelig[] = [];
  const medOpphold = (fra: IsoDate, til: IsoDate, x: PlannerState) => {
    if (eachDay(fra, til).some((d) => fridag(d) && !harStatus(x, M, d, S))) uttrykkelig.push({ status: S, fra, til });
  };
  if (!serielag && !t.redigering) {
    if (op.art !== 'sett' && op.art !== 'gjenopprett' && op.periode.status === S) medOpphold(op.periode.fra, op.periode.til ?? op.periode.fra, state);
    if (op.art !== 'fjern' && sorterteDatoer.length) medOpphold(sorterteDatoer[0]!, sorterteDatoer[sorterteDatoer.length - 1]!, neste);
  }

  // Like statuser ved siden av som blir én periode med denne: over fridager uten statusen bare etter regelen for
  // oppholdet (#951).
  const naboer: Periodereferanse[] = [];
  if (sorterteDatoer.length) {
    const forste = sorterteDatoer[0]!;
    const siste = sorterteDatoer[sorterteDatoer.length - 1]!;
    const har = (d: IsoDate) => harStatus(neste, M, d, S);
    const egen = t.serie?.s.id;
    for (const [d, steg] of [[forste, -1], [siste, 1]] as const) {
      let x = addDays(d, steg);
      while (!entryAt(neste, M, x, today) && fridag(x) && Math.abs(diffDays(d, x)) < 14) x = addDays(x, steg);
      const e = medStatus(state, M, x, S);
      if (!e || gamleIder.has(e.id)) continue;
      // En status som kan stå flere ganger samme dag (Møte), blir aldri én periode med en annen registrering (#1028).
      if (canCombine(rulesForDate(state, x, today), S, S) && (!egen || e.series !== egen)) continue;
      const [a, b] = steg > 0 ? [{ dato: d, serie: egen }, { dato: x, serie: e.series }] : [{ dato: x, serie: e.series }, { dato: d, serie: egen }];
      if (x === addDays(d, steg) || overOpphold(S, a, b, har, fridag, uttrykkelig)) naboer.push(periodeFor(state, e, today));
    }
  }

  // En gjenoppretting der dagene med en status fra en felles aktivitet er det eneste som skiller: det er ingenting
  // å gjenopprette, og ingen serie skrives om bare for å stå som før (planen er uendret, og forhåndsvisningen sier
  // hvorfor).
  const virkningen = gj ? virkning(state, neste, M, berorte, nyere, fraAktivitet) : undefined;
  if (virkningen?.aktivitet.length && !virkningen.faar.length && !virkningen.mister.length && !virkningen.endres.length && !celler.length && !kladdUt.length && !kladd && !overtakelser.length) {
    serier.length = 0;
    tomme = [];
  }

  const endring: Periodeendring = {
    operasjon: op,
    medarbeider: M,
    status: S,
    celler,
    kladdUt,
    kladd,
    serier,
    overtakelser,
    ...(t.bytte ? { bytter: { status: t.bytte.status, fra: t.bytte.fra, ...(t.bytte.til ? { til: t.bytte.til } : {}) } } : {}),
    ...(uttrykkelig.length ? { uttrykkelig } : {}),
    ...(tomme.length ? { tomme } : {}),
  };
  return {
    plan: {
      operasjon: op,
      valg,
      resultat,
      sammenslaas: unikPeriode([...sammen, ...naboer]),
      andre,
      overtakelser,
      egneVakter,
      fylles,
      udekket,
      netto: netto(state, neste, berorte, today),
      tidskonflikter,
      merknadskonflikter,
      sperret: unikSperre(sperret),
      trengerValg,
      endring,
      endringer: [endring],
      ...(virkningen ? { gjenoppretting: virkningen } : {}),
    },
    neste,
    serieborte: new Set([...serieborte, ...forstBorte]),
    serienye,
  };
}

// --- Flere operasjoner som ett steg (#900) ------------------------------------------------------

/** Grunnlaget etter en plan: kalenderen den etterlater, seriene slik de skrives, og lagene for vaktplanansvarlige. */
function etterPlan(g: Periodegrunnlag, plan: Periodeplan, e: Etterlater): Periodegrunnlag {
  const endret = new Map<string, Pick<Statusserie, 'deler' | 'unntak'>>();
  for (const s of plan.endring.serier) if (s.art === 'endre') endret.set(s.serie.id, { deler: s.deler, unntak: s.unntak });
  const serier = g.serier.map((s) => {
    const x = endret.get(s.id);
    return x ? { ...s, deler: x.deler, unntak: x.unntak.map((u) => ({ ...u })) } : s;
  });
  if (!g.lag) return { ...g, state: e.neste, serier };
  // Den operative planen: cellene som er endret der, og det seriene fjerner og skriver.
  const celler = new Map(plan.endring.celler.map((c) => [cellKey(c.personId, c.date), c.etter] as const));
  const operativ = {
    ...g.lag.operativ,
    entries: [
      ...g.lag.operativ.entries.filter((x) => !celler.has(cellKey(x.personId, x.date)) && !e.serieborte.has(x.id)),
      ...[...celler.values()].flat(),
      ...e.serienye,
    ],
  };
  const ut = new Set(plan.endring.kladdUt.map((c) => cellKey(c.personId, c.date)));
  const kladd = plan.endring.kladd ? plan.endring.kladd.etter : g.lag.kladd && ut.size ? { ...g.lag.kladd, celler: g.lag.kladd.celler.filter((c) => !ut.has(cellKey(c.personId, c.date))) } : g.lag.kladd;
  return { ...g, state: e.neste, serier, lag: { ...g.lag, operativ, kladd } };
}

/** Høyst så mange serier i én endring (`personal_endre_perioder`). */
const SERIER_PER_ENDRING = 4;

/**
 * Endringene slått sammen per medarbeider, status og bytte, i rekkefølgen de kom: en serie skrives én gang (med
 * det siste innholdet og revisjonen den hadde), en celle én gang (fra det den var, til det den blir), kladden fra
 * den første til den siste.
 */
function samleEndringer(alle: readonly Periodeendring[]): Periodeendring[] {
  const ut: Periodeendring[] = [];
  const nokkel = (e: Periodeendring) => `${e.medarbeider}|${e.status}|${e.bytter?.status ?? ''}`;
  for (const e of alle) {
    const forrige = [...ut].reverse().find((x) => nokkel(x) === nokkel(e));
    const nyeSerier = e.serier.filter((s) => s.art === 'ny' || !forrige?.serier.some((x) => x.art === 'endre' && x.serie.id === s.serie.id));
    if (!forrige || forrige.serier.length + nyeSerier.length > SERIER_PER_ENDRING || !!forrige.bytter !== !!e.bytter) {
      ut.push({ ...e, celler: [...e.celler], kladdUt: [...e.kladdUt], serier: [...e.serier], overtakelser: [...e.overtakelser], ...(e.uttrykkelig ? { uttrykkelig: [...e.uttrykkelig] } : {}), ...(e.tomme ? { tomme: [...e.tomme] } : {}) });
      continue;
    }
    for (const c of e.celler) {
      const i = forrige.celler.findIndex((x) => x.personId === c.personId && x.date === c.date);
      if (i < 0) forrige.celler.push(c);
      else forrige.celler[i] = { personId: c.personId, date: c.date, for: forrige.celler[i]!.for, etter: c.etter };
    }
    forrige.kladdUt.push(...e.kladdUt.filter((c) => !forrige.kladdUt.some((x) => x.personId === c.personId && x.date === c.date)));
    if (e.kladd) forrige.kladd = { for: forrige.kladd?.for ?? e.kladd.for, etter: e.kladd.etter };
    for (const s of e.serier) {
      const i = s.art === 'endre' ? forrige.serier.findIndex((x) => x.art === 'endre' && x.serie.id === s.serie.id) : -1;
      const f = forrige.serier[i];
      if (f?.art === 'endre' && s.art === 'endre') forrige.serier[i] = { ...s, serie: f.serie, utelat: [...new Set([...f.utelat, ...s.utelat])].sort() };
      else forrige.serier.push(s);
    }
    forrige.overtakelser.push(...e.overtakelser);
    if (e.uttrykkelig) forrige.uttrykkelig = [...(forrige.uttrykkelig ?? []), ...e.uttrykkelig];
    if (e.tomme) forrige.tomme = [...new Set([...(forrige.tomme ?? []), ...e.tomme])].sort();
    if (e.bytter && forrige.bytter) forrige.bytter = { status: forrige.bytter.status, fra: minst(forrige.bytter.fra, e.bytter.fra), ...(forrige.bytter.til && e.bytter.til ? { til: storst(forrige.bytter.til, e.bytter.til) } : {}) };
  }
  return ut;
}

/**
 * Flere operasjoner som én endring (#900): hver planlegges mot kalenderen den
 * forrige etterlater, og alt lagres i én transaksjon og angres i ett steg.
 * Konsekvensene er summen av delenes; er én del sperret, er hele endringen det.
 */
function planleggFlere(g: Periodegrunnlag, op: Extract<Periodeoperasjon, { art: 'flere' }>, valg: Periodevalg): Periodeplan {
  const deler: Periodeplan[] = [];
  let gi = g;
  for (const o of op.operasjoner) {
    const r = planlegg(gi, o, valg);
    deler.push(r.plan);
    gi = etterPlan(gi, r.plan, r);
  }
  const alle = <T>(f: (p: Periodeplan) => readonly T[]) => deler.flatMap(f);
  const nettosum = new Map<string, Periodenetto>();
  for (const n of alle((p) => p.netto)) {
    const k = `${n.medarbeider}|${n.status}`;
    nettosum.set(k, { ...n, endring: (nettosum.get(k)?.endring ?? 0) + n.endring });
  }
  const trenger = new Set(alle((p) => p.trengerValg));
  const endringer = samleEndringer(alle((p) => p.endringer)).filter((e) => !erUendret(e));
  const tom: Periodeendring = { operasjon: op, medarbeider: '', status: '', celler: [], kladdUt: [], kladd: null, serier: [], overtakelser: [] };
  const fra = deler.map((p) => p.resultat.fra).sort()[0] ?? g.today;
  const tiler = deler.map((p) => p.resultat.til ?? p.resultat.fra).sort();
  return {
    operasjon: op,
    valg,
    resultat: { fra, til: tiler[tiler.length - 1] ?? fra, dager: deler.reduce((n, p) => n + p.resultat.dager, 0), datoer: [...new Set(alle((p) => p.resultat.datoer))].sort() },
    sammenslaas: unikPeriode(alle((p) => p.sammenslaas)),
    andre: alle((p) => p.andre),
    egneVakter: alle((p) => p.egneVakter),
    overtakelser: alle((p) => p.overtakelser),
    fylles: alle((p) => p.fylles),
    udekket: alle((p) => p.udekket),
    netto: [...nettosum.values()].filter((x) => x.endring !== 0).sort((x, y) => y.endring - x.endring || x.medarbeider.localeCompare(y.medarbeider)),
    tidskonflikter: alle((p) => p.tidskonflikter),
    merknadskonflikter: alle((p) => p.merknadskonflikter),
    sperret: unikSperre(alle((p) => p.sperret)),
    trengerValg: PERIODEVALG.filter((v) => trenger.has(v)),
    endring: endringer[0] ?? tom,
    endringer: endringer.length ? endringer : [tom],
    deler,
    ...(deler.some((p) => p.gjenoppretting)
      ? {
          gjenoppretting: {
            faar: [...new Set(alle((p) => p.gjenoppretting?.faar ?? []))].sort(),
            mister: [...new Set(alle((p) => p.gjenoppretting?.mister ?? []))].sort(),
            endres: [...new Set(alle((p) => p.gjenoppretting?.endres ?? []))].sort(),
            nyere: [...new Set(alle((p) => p.gjenoppretting?.nyere ?? []))].sort(),
            aktivitet: [...new Set(alle((p) => p.gjenoppretting?.aktivitet ?? []))].sort(),
          },
        }
      : {}),
  };
}

/** Om en endret serie blir som den er (samme deler og unntak, ingen nye datoer utelatt): da skrives den ikke. */
function sammeSerie(s: Statusserie, deler: readonly Seriedel[], unntak: readonly Pick<Serieunntak, 'dato' | 'art'>[], utelat: readonly IsoDate[]): boolean {
  const del = (d: Seriedel) => JSON.stringify([d.fra, d.til ?? null, d.anker, d.regel, d.status, d.tid ?? null, d.merknad ?? null]);
  const unn = (u: Pick<Serieunntak, 'dato' | 'art'>) => `${u.dato}|${u.art}`;
  const har = new Set(s.unntak.map((u) => u.dato));
  return (
    JSON.stringify(s.deler.map(del)) === JSON.stringify(deler.map(del)) &&
    JSON.stringify(s.unntak.map(unn).sort()) === JSON.stringify(unntak.map(unn).sort()) &&
    utelat.every((d) => har.has(d))
  );
}

const unikSperre = (liste: Periodesperre[]) => [...new Map(liste.map((s) => [`${s.dato ?? ''}|${s.grunn}`, s])).values()];

/**
 * Om serien med disse delene hopper over datoen som fridag (#1159), som `personal.skriv_statusserie`: bare en
 * vanlig gjentakelse (også en periode som gjentas), til «Også på fridager» er valgt. En serieperiode følger
 * periodenes egne regler.
 */
function hopperOverI(state: PlannerState, deler: readonly Seriedel[], d: IsoDate, today: IsoDate): boolean {
  const del = delPaa(deler, d);
  return !!del && hopperOverFridag(state, del.regel, d, today) && !periodeform(deler, periodeRegler(state));
}

/**
 * Datoene serien ikke tar med fordi de er fridager: der en status som gjelder arbeidsdager, ikke kan stå (helg,
 * helligdag, #849), og der en gjentakelse hopper over fridagen (#1159). De hoppes over uten å spørre.
 */
function fridagerI(g: Periodegrunnlag, M: string, S: string, deler: readonly Seriedel[], vindu: { fra: IsoDate; til: IsoDate }): IsoDate[] {
  return forekomsterI(deler, storst(vindu.fra, g.today), minst(vindu.til, horisont(g.today))).filter(
    (d) => !kanStaa(g.state, M, S, d, g.today) || hopperOverI(g.state, deler, d, g.today),
  );
}

/** Nettoendringen i vakter per medarbeider og vakttype på de berørte dagene. */
function netto(for_: PlannerState, etter: PlannerState, datoer: readonly IsoDate[], today: IsoDate): Periodenetto[] {
  const tell = (s: PlannerState) => {
    const ut = new Map<string, number>();
    for (const d of datoer)
      for (const e of entriesByDate(s.entries).get(d) ?? []) {
        if (!statusrolle(rulesForDate(s, d, today), e.statusId).plass) continue;
        const k = `${e.personId}|${e.statusId}`;
        ut.set(k, (ut.get(k) ?? 0) + 1);
      }
    return ut;
  };
  const a = tell(for_);
  const b = tell(etter);
  return [...new Set([...a.keys(), ...b.keys()])]
    .map((k) => {
      const [medarbeider, status] = k.split('|') as [string, string];
      return { medarbeider, status, endring: (b.get(k) ?? 0) - (a.get(k) ?? 0) };
    })
    .filter((x) => x.endring !== 0)
    .sort((x, y) => y.endring - x.endring || x.medarbeider.localeCompare(y.medarbeider));
}

/**
 * Cellene endringen gir, for vaktplanansvarlige delt mellom kladden og den
 * operative planen (`fordelEndring`): enten går hele endringen i kladden,
 * eller den er operativ og tar kladdcellene i de samme cellene ut.
 */
function rutet(g: Periodegrunnlag, fra: PlannerState, neste: PlannerState, forstBorte: ReadonlySet<string>): Pick<Periodeendring, 'celler' | 'kladdUt' | 'kladd'> {
  // Hele dagen før og etter, der en registrering er fjernet, endret eller ny (#1028).
  const diff = (a: readonly CalendarEntry[], b: readonly CalendarEntry[]) => {
    const x = cellIndex(a as CalendarEntry[]);
    const y = cellIndex(b as CalendarEntry[]);
    return [...new Set([...x.keys(), ...y.keys()])].flatMap((k) => {
      const f = x.get(k) ?? [];
      const e = y.get(k) ?? [];
      if (f.length === e.length && f.every((z) => e.includes(z))) return [];
      const c = (f[0] ?? e[0])!;
      return [{ personId: c.personId, date: c.date, for: [...f], etter: [...e] }];
    });
  };
  if (!g.lag) return { celler: diff(fra.entries, neste.entries), kladdUt: [], kladd: null };
  const { kladd } = g.lag;
  const operativ = forstBorte.size ? { ...g.lag.operativ, entries: g.lag.operativ.entries.filter((e) => !forstBorte.has(e.id)) } : g.lag.operativ;
  const f = fordelEndring(operativ, kladd, fra, neste, g.today, { gjeldende: g.lag.gjeldende ?? sammeSomErstattet });
  if (f.op !== operativ) {
    const etter = new Set((f.kladd?.celler ?? []).map((c) => cellKey(c.personId, c.date)));
    const kladdUt = (kladd?.celler ?? []).filter((c) => !etter.has(cellKey(c.personId, c.date)) && c.date >= g.today);
    return { celler: diff(operativ.entries, f.op.entries), kladdUt, kladd: null };
  }
  return { celler: [], kladdUt: [], kladd: f.kladd === kladd ? null : { for: kladd, etter: f.kladd } };
}

/** Kort beskrivelse av operasjonen for angrelisten og meldingen: «Vakt 1 15.–19. des.», «Ferie flyttet til 3.–7. jan.». */
export function beskrivPeriodeendring(state: PlannerState, plan: Pick<Periodeplan, 'operasjon' | 'resultat' | 'deler'>, today: IsoDate): string {
  const op = plan.operasjon;
  if (op.art === 'flere') {
    const [en] = plan.deler ?? [];
    if (plan.deler?.length === 1 && en) return beskrivPeriodeendring(state, en, today);
    const n = op.operasjoner.length;
    return op.operasjoner.every((o) => o.art === 'fjern') ? `${n} statuser fjernet` : `${n} statuser endret`;
  }
  const statusnavn = (id: string) => statusIndex(state.rules).get(id)?.name ?? 'Statusen';
  const navn = statusnavn(statusAv(op));
  const r = plan.resultat;
  const spenn = r.til ? datospenn(r.fra, r.til, today) : `fra ${kortDato(r.fra, today)}`;
  switch (op.art) {
    case 'sett':
      return `${navn} ${spenn}`;
    case 'flytt':
      return `${navn} flyttet til ${spenn}`;
    case 'kanter':
      if (erBytte(op)) return `${statusnavn(op.periode.status)} endret til ${navn} ${spenn}${r.til ? '' : ', inntil videre'}`;
      // Bare merknaden for hele perioden (#923): datoene står.
      if (op.merknad !== undefined && op.fra === op.periode.fra && op.til === op.periode.til) return `Merknad for ${navn} ${spenn} ${op.merknad ? 'endret' : 'fjernet'}`;
      return r.til ? `${navn} endret til ${spenn}` : `${navn} ${spenn}, inntil videre`;
    case 'gjenopprett': {
      // Uten dager: registreringen som var kommet til, er fjernet.
      if (!op.dager.length && !op.gjentakelse) {
        const borte = [...(op.naa?.fjernes ?? [])].sort();
        return `${navn} ${borte.length ? datospenn(borte[0]!, borte[borte.length - 1]!, today) : kortDato(op.fra, today)} fjernet`;
      }
      return `${navn} ${spenn} gjenopprettet`;
    }
    case 'fjern':
      // Uten til: fra datoen og ut (avslutt); fra starten er hele perioden.
      if (op.til) return `${navn} ${datospenn(op.fra ?? op.periode.fra, op.til, today)} fjernet`;
      return op.fra && (op.fra > op.periode.fra || op.periode.blokk) ? `${navn} avsluttet f.o.m. ${kortDato(op.fra, today)}` : `${navn} fjernet`;
  }
}

/** Endrer planen ingenting (for eksempel en flytting til samme start)? Da sendes den ikke. */
export const erUendret = (e: Periodeendring): boolean =>
  !e.celler.length && !e.kladdUt.length && !e.kladd && !e.serier.length && !e.overtakelser.length;

/** Endrer ingen av planens endringer noe? */
export const planenErUendret = (p: Pick<Periodeplan, 'endring' | 'endringer'>): boolean => (p.endringer ?? [p.endring]).every(erUendret);

/** Kan planen lagres slik den er (ingen sperre, ingen valg som mangler, og noe endres)? */
export const kanLagres = (p: Pick<Periodeplan, 'sperret' | 'trengerValg' | 'endring'> & Partial<Pick<Periodeplan, 'endringer'>>): boolean =>
  !p.sperret.length && !p.trengerValg.length && !planenErUendret({ endring: p.endring, endringer: p.endringer ?? [p.endring] });
