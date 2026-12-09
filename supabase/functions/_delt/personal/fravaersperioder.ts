import { addDays, startOfWeek, weekdayIndex } from './dates.ts';
import { datospenn, kortDato, setning } from './forlop.ts';
import { erForekomst, forekomster, nesteForekomst, sisteForekomst, UKEDAGER, type Gjentakelse } from './gjentakelse.ts';
import { dayKind } from './people.ts';
import { delenFor, delPaa, endreFra, heleFra, kanGjentas, serieendringFra, seriensInnhold, type Seriedel, type Serieinnhold, type Serieunntak, type Statusserie } from './statusserier.ts';
import type { AbsencePeriod, IsoDate, Person, RuleSet } from './types.ts';

/**
 * Fraværsperioder (#843, docs/personal-aktiviteter.md §14). En periode er en
 * gjentakende status (§9.3–9.4) med regelen «hver dag» og en til-dato, eller
 * uten slutt («Ubestemt tid»), for en status som tillater det (`period` i
 * oppsettet). Den lagres, materialiseres, får unntak og angres som andre
 * gjentakelser, så kalenderen, bemanningen, vaktfordelingen og
 * vaktbelastningen ser den som vanlige registreringer, og ingenting skrives
 * over: en dag som er opptatt (en publisert vakt, en annen status), vises
 * før lagring og blir stående.
 *
 * Perioden lagres i fast form: én del, `regel` «hver dag, aldri slutt», og
 * slutten i delens `til`. Da slår serveren delene før og fra i dag sammen
 * igjen når slutten endres (`personal.sett_sammen_deler`), og perioden blir
 * én del. En serie som ellers er daglig, sammenhengende og har én
 * statusinnhold (laget med «Gjenta»), regnes også som en periode.
 *
 * En periode kan gjentas (#849, §14.5): de samme dagene i uka (en blokk
 * innenfor én uke, mandag–søndag) hver N. uke, lagret som en ukentlig
 * gjentakelse med blokkens ukedager og slutten i delens `til`. Den samme
 * gjentakelsen laget med «Gjenta» er også en periode som gjentas.
 */

/** Regelen en periode lagres med; slutten står i delens `til`. */
export const PERIODEREGEL: Gjentakelse = { frekvens: 'dag', intervall: 1, slutt: { type: 'aldri' } };

/** At perioden gjentas: hver `uker`. uke, til og med `til` (uten: ubestemt tid). */
export interface Periodegjentakelse {
  uker: number;
  til?: IsoDate;
}

export interface Fravaersperiode extends Serieinnhold {
  /** Den første dagen; for en periode som gjentas, den første blokken. */
  fra: IsoDate;
  /** Til og med; uten: ubestemt tid. For en periode som gjentas, den første blokkens siste dag. */
  til?: IsoDate;
  gjentas?: Periodegjentakelse;
}

/** Det lengste intervallet (uker) en periode kan gjentas med i boblen. */
export const PERIODEUKER = 12;

/** Om statusen kan være en periode, og hvordan: `fixed` krever til-dato, `open` tillater ubestemt tid. */
export function periodeart(rules: RuleSet, statusId: string): AbsencePeriod | undefined {
  const def = rules.statuses.find((s) => s.id === statusId);
  return def?.period && kanGjentas(rules, statusId) ? def.period : undefined;
}

/** Den siste dagen delen kan gi: delens til og med og regelens egen sluttdato. */
function delSlutt(d: Seriedel): IsoDate | undefined {
  const regel = d.regel.slutt.type === 'dato' ? d.regel.slutt.dato : undefined;
  if (!d.til) return regel;
  return regel && regel < d.til ? regel : d.til;
}

const sammeInnhold = (a: Serieinnhold, b: Serieinnhold) =>
  a.status === b.status && (a.merknad ?? '') === (b.merknad ?? '') && a.tid?.start === b.tid?.start && a.tid?.end === b.tid?.end;

/** Ukedagene (1 = mandag … 7 = søndag) fra `fra` til og med `til`, når begge er i den samme uka. */
function blokkdager(fra: IsoDate, til: IsoDate): number[] | null {
  if (til < fra || startOfWeek(fra) !== startOfWeek(til)) return null;
  return Array.from({ length: weekdayIndex(til) - weekdayIndex(fra) + 1 }, (_, i) => weekdayIndex(fra) + i + 1);
}

/** Om en periode `fra`–`til` kan gjentas: den har en slutt og ligger innenfor én uke. */
export const kanGjentaPeriode = (p: Pick<Fravaersperiode, 'fra' | 'til'>): boolean => !!p.til && !!blokkdager(p.fra, p.til);

/** Regelen en periode som gjentas lagres med; slutten står i delens `til`. */
function blokkregel(p: Fravaersperiode & { gjentas: Periodegjentakelse }): Gjentakelse {
  return { frekvens: 'uke', intervall: p.gjentas.uker, ukedager: blokkdager(p.fra, p.til ?? p.fra) ?? [weekdayIndex(p.fra) + 1], slutt: { type: 'aldri' } };
}

/**
 * Delen som en periode som gjentas: ukentlig, ukedagene etter hverandre, uten
 * fast antall, og med en slutt for en `fixed`-status (som en periode). Gir
 * den første blokken fra delens start (også en blokk som har begynt før) og
 * gjentakelsen.
 */
function somGjentattDel(d: Seriedel, art: AbsencePeriod): Fravaersperiode | null {
  const r = d.regel;
  const u = r.ukedager ?? [];
  if (r.frekvens !== 'uke' || r.slutt.type === 'antall' || !u.length || u.some((x, i) => i > 0 && x !== u[i - 1]! + 1)) return null;
  const slutt = delSlutt(d);
  if (!slutt && art === 'fixed') return null;
  const neste = nesteForekomst(d.anker, r, d.fra, slutt);
  if (!neste) return null;
  const uke = startOfWeek(neste);
  return {
    ...seriensInnhold(d),
    fra: addDays(uke, u[0]! - 1),
    til: addDays(uke, u[u.length - 1]! - 1),
    gjentas: { uker: r.intervall, ...(slutt ? { til: slutt } : {}) },
  };
}

/** Blokken i en periode som gjentas som ligger i uka til `dato` (perioden selv når den ikke gjentas). */
export function blokkenPaa(p: Fravaersperiode, dato: IsoDate): { fra: IsoDate; til?: IsoDate } {
  if (!p.gjentas || !p.til) return { fra: p.fra, ...(p.til ? { til: p.til } : {}) };
  const uke = startOfWeek(dato);
  return { fra: addDays(uke, weekdayIndex(p.fra)), til: addDays(uke, weekdayIndex(p.til)) };
}

/**
 * Serien som fraværsperiode, eller `null` når den er en vanlig gjentakelse:
 * hver del er daglig hver dag uten fast antall, med det samme innholdet, og
 * delene følger rett etter hverandre; statusen kan være en periode, og en
 * `fixed`-status (Ferie, Ønske om fri) har en slutt. Som `periodeFraRegel`
 * og omgjøringen i migrasjonen. En ukentlig serie er en periode som gjentas
 * (#849), lest av delen som gjelder `dato` (ellers den første).
 */
export function somPeriode(s: Pick<Statusserie, 'deler'>, rules: RuleSet, dato?: IsoDate): Fravaersperiode | null {
  const [forste] = s.deler;
  const art = forste && periodeart(rules, forste.status);
  if (!forste || !art) return null;
  if (forste.regel.frekvens === 'uke') {
    const d = dato ? delenFor(s.deler, dato) : forste;
    const a = d && periodeart(rules, d.status);
    return d && a ? somGjentattDel(d, a) : null;
  }
  let slutt: IsoDate | undefined = undefined;
  for (const [i, d] of s.deler.entries()) {
    if (d.regel.frekvens !== 'dag' || d.regel.intervall !== 1 || d.regel.slutt.type === 'antall' || !sammeInnhold(d, forste)) return null;
    if (i > 0 && (!slutt || d.fra !== addDays(slutt, 1))) return null;
    slutt = delSlutt(d);
    if (!slutt && i < s.deler.length - 1) return null;
  }
  if (!slutt && art === 'fixed') return null;
  return { status: forste.status, fra: forste.fra, ...(slutt ? { til: slutt } : {}), ...(forste.tid ? { tid: forste.tid } : {}), ...(forste.merknad ? { merknad: forste.merknad } : {}) };
}

/** Perioden som delene en kommando sender (den faste formen). */
export function periodedeler(p: Fravaersperiode): Seriedel[] {
  const slutt = p.gjentas ? p.gjentas.til : p.til;
  return [
    {
      fra: p.fra,
      anker: p.fra,
      regel: p.gjentas ? blokkregel({ ...p, gjentas: p.gjentas }) : PERIODEREGEL,
      status: p.status,
      ...(slutt ? { til: slutt } : {}),
      ...(p.tid ? { tid: p.tid } : {}),
      ...(p.merknad ? { merknad: p.merknad } : {}),
    },
  ];
}

export const PERIODEMELDING = {
  start: 'En periode kan bare begynne i dag eller senere.',
  tilMangler: 'Velg til-dato.',
  tilForFra: 'Til-datoen kan ikke være før fra-datoen.',
  tilForIDag: 'Til-datoen kan ikke være før i dag. Avslutt fraværet i stedet.',
  ubestemt: 'Statusen kan ikke registreres på ubestemt tid.',
  blokk: 'En periode som gjentas, må ligge innenfor én uke (mandag–søndag).',
  uker: `Velg hvor mange uker det går mellom periodene (1–${PERIODEUKER}).`,
  gjentasTil: 'Velg når gjentakelsen slutter.',
  gjentasForTil: 'Gjentakelsen kan ikke slutte før den første perioden.',
} as const;

/** Hvorfor en periode som gjentas ikke kan lagres, eller `null` (blokken prøves med `periodefeil`). */
export function gjentakelsesfeilForPeriode(art: AbsencePeriod, p: Pick<Fravaersperiode, 'fra' | 'til'>, g: Periodegjentakelse): string | null {
  if (!p.til) return PERIODEMELDING.tilMangler;
  if (!kanGjentaPeriode(p)) return PERIODEMELDING.blokk;
  if (!Number.isInteger(g.uker) || g.uker < 1 || g.uker > PERIODEUKER) return PERIODEMELDING.uker;
  if (!g.til) return art === 'open' ? null : PERIODEMELDING.gjentasTil;
  return g.til < p.til! ? PERIODEMELDING.gjentasForTil : null;
}

/** Den første datoen en endring av en blokk kan gjelde fra: blokkens start, eller i dag når den er passert. */
export const fraIDag = (dato: IsoDate, iDag: IsoDate): IsoDate => (dato > iDag ? dato : iDag);

/**
 * Delene når en periode som gjentas endres fra blokken som er åpnet: delene
 * før `kutt` står, og den nye blokken, takten og slutten begynner der
 * brukeren valgte (`p.fra`, med ny takt derfra), også når blokken er flyttet
 * til en annen uke. `kutt` er den første datoen som endres (den tidligste av
 * den gamle og den nye blokkens start, men ikke før i dag).
 */
export function endrePeriodeFra(deler: readonly Seriedel[], kutt: IsoDate, p: Fravaersperiode): Seriedel[] {
  const [ny] = periodedeler(p);
  return [...endreFra(deler, kutt, null), { ...ny!, fra: fraIDag(ny!.fra, kutt) }];
}

/**
 * Hvorfor periodevalgene ikke kan lagres, eller `null`. `fraFast`: perioden
 * har alt begynt (fra-datoen kan ikke endres, også når den er før i dag).
 */
export function periodefeil(art: AbsencePeriod, p: { fra: IsoDate; til?: IsoDate }, iDag: IsoDate, fraFast = false): string | null {
  if (!fraFast && p.fra < iDag) return PERIODEMELDING.start;
  if (!p.til) return art === 'open' ? null : PERIODEMELDING.tilMangler;
  if (p.til < p.fra) return PERIODEMELDING.tilForFra;
  if (p.til < iDag) return PERIODEMELDING.tilForIDag;
  return null;
}

/**
 * «Avslutt det planlagte fraværet f.o.m. denne dagen» (#843): perioden slutter
 * dagen før `dato`; på periodens første dag (eller før) slettes hele perioden
 * fra i dag. Datoer før i dag står som historikk (§9.3). Gir delene og
 * unntakene kommandoen sender (`serieendringFra`), og om alt fra i dag fjernes.
 */
export function avsluttPeriode(
  s: Pick<Statusserie, 'deler'> & { unntak: readonly Pick<Serieunntak, 'dato' | 'art'>[] },
  p: Pick<Fravaersperiode, 'fra' | 'gjentas'>,
  dato: IsoDate,
  iDag: IsoDate,
): { deler: Seriedel[]; unntak: Pick<Serieunntak, 'dato' | 'art'>[]; slettes: boolean } {
  // En periode som gjentas, slettes når den avsluttes fra den første blokken som kommer.
  const slettes = dato <= (p.gjentas ? heleFra(s, iDag) : p.fra);
  const e = serieendringFra(s, { omfang: slettes ? 'hele' : 'fremtidige', dato, iDag, handling: 'slette' });
  return { deler: e.deler, unntak: e.unntak, slettes };
}

/**
 * Ordene om en periode (#849): fravær er «planlagt fravær», og en periode
 * med en annen status (Opplæring, Forskning) bare «perioden».
 */
export const periodeord = (fravaer: boolean) =>
  fravaer
    ? { tittel: 'Planlagt fravær', inngaar: 'en periode med planlagt fravær', avslutt: 'det planlagte fraværet' }
    : { tittel: 'Planlagt periode', inngaar: 'en planlagt periode', avslutt: 'perioden' };

/** «Ferie 10.–20. des.», «Borte fra 10. des., ubestemt tid». */
export function periodetekst(p: Pick<Fravaersperiode, 'fra' | 'til' | 'gjentas'>, statusnavn: string, iDag: IsoDate): string {
  if (p.gjentas && p.til) {
    const dager = p.fra === p.til ? UKEDAGER[weekdayIndex(p.fra)] : `${UKEDAGER[weekdayIndex(p.fra)]}–${UKEDAGER[weekdayIndex(p.til)]}`;
    const hver = p.gjentas.uker === 1 ? 'hver uke' : `hver ${p.gjentas.uker}. uke`;
    return `${statusnavn} ${dager} ${hver} fra ${kortDato(p.fra, iDag)}, ${p.gjentas.til ? `t.o.m. ${kortDato(p.gjentas.til, iDag)}` : 'ubestemt tid'}`;
  }
  return p.til ? `${statusnavn} ${datospenn(p.fra, p.til, iDag)}` : `${statusnavn} fra ${kortDato(p.fra, iDag)}, ubestemt tid`;
}

/**
 * Det valget «Sett statusen og avslutt …» fører til, med datoene (dialogen
 * ved en annen status i perioden).
 */
export function avslutningstekst(p: Pick<Fravaersperiode, 'fra' | 'til' | 'gjentas'>, statusnavn: string, dato: IsoDate, iDag: IsoDate): string {
  if (dato <= p.fra) return `Perioden ${periodetekst(p, statusnavn, iDag)} slettes.`;
  if (p.gjentas) return setning(`${statusnavn} gjentas ikke lenger f.o.m. ${kortDato(dato, iDag)}`);
  return setning(`Perioden blir ${statusnavn} ${datospenn(p.fra, addDays(dato, -1), iDag)}`);
}

/**
 * Datoene delene gir i tidsrommet `fra`–`til` (det som skrives: i dag til
 * horisonten), der statusen ikke kan stå fordi den gjelder arbeidsdager:
 * Opplæring i helgen eller på en helligdag (#849). De hoppes over ved
 * lagringen uten å spørre, og forløpet og pillen går over dem der periodene
 * går over fridagene (`broDag`).
 */
export function periodensFridager(deler: readonly Seriedel[], person: Person | undefined, regler: (dato: IsoDate) => RuleSet, fra: IsoDate, til: IsoDate): IsoDate[] {
  return deler.flatMap((d) => {
    const start = d.fra > fra ? d.fra : fra;
    const s = delSlutt(d);
    const slutt = s && s < til ? s : til;
    return start > slutt ? [] : forekomster(d.anker, d.regel, start, slutt).filter((x) => kanIkkeStaa(regler(x), person, d.status, x));
  });
}

/** Om statusen ikke kan stå på datoen fordi den gjelder arbeidsdager, og dagen ikke er en arbeidsdag for medarbeideren. */
export function kanIkkeStaa(rules: RuleSet, person: Person | undefined, statusId: string, dato: IsoDate): boolean {
  return !!rules.statuses.find((s) => s.id === statusId)?.present && dayKind(person, dato, rules) !== 'work';
}

/** Om datoen er en dag perioden gjelder (innenfor delene, og en forekomst når perioden gjentas). */
export function iPerioden(s: Pick<Statusserie, 'deler'>, dato: IsoDate): boolean {
  const d = delPaa(s.deler, dato);
  return !!d && (d.regel.frekvens === 'dag' || erForekomst(d.anker, d.regel, dato));
}

/**
 * En ny gjentakelse som egentlig er en periode (#843): «hver dag», eller hver
 * uke alle arbeidsdagene der fraværsperioder går over fridagene
 * (`periodsBridgeDaysOff`). Gir perioden den blir gjort om til (fra starten
 * til den siste forekomsten, eller ubestemt tid der statusen tillater det),
 * eller `null` når den står som gjentakelse.
 */
export function periodeFraRegel(rules: RuleSet, start: IsoDate, innhold: Serieinnhold, regel: Gjentakelse): Fravaersperiode | null {
  const art = periodeart(rules, innhold.status);
  if (!art || regel.intervall !== 1) return null;
  const daglig = regel.frekvens === 'dag';
  const arbeidsdager = (rules.workCalendar?.weekdays ?? [true, true, true, true, true, false, false]).flatMap((x, i) => (x ? [i + 1] : []));
  const hverArbeidsdag =
    !!rules.periodsBridgeDaysOff && regel.frekvens === 'uke' && arbeidsdager.length > 0 && arbeidsdager.join() === (regel.ukedager ?? []).join();
  if (!daglig && !hverArbeidsdag) return null;
  const til = regel.slutt.type === 'aldri' ? undefined : (sisteForekomst(start, regel) ?? undefined);
  if (!til && (regel.slutt.type !== 'aldri' || art !== 'open')) return null;
  return { status: innhold.status, fra: start, ...(til ? { til } : {}), ...(innhold.tid ? { tid: innhold.tid } : {}), ...(innhold.merknad ? { merknad: innhold.merknad } : {}) };
}
