import { addDays } from './dates.ts';
import { datospenn, kortDato, setning } from './forlop.ts';
import { sisteForekomst, type Gjentakelse } from './gjentakelse.ts';
import { dayKind } from './people.ts';
import { delPaa, kanGjentas, serieendringFra, type Seriedel, type Serieinnhold, type Serieunntak, type Statusserie } from './statusserier.ts';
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
 */

/** Regelen en periode lagres med; slutten står i delens `til`. */
export const PERIODEREGEL: Gjentakelse = { frekvens: 'dag', intervall: 1, slutt: { type: 'aldri' } };

export interface Fravaersperiode extends Serieinnhold {
  fra: IsoDate;
  /** Til og med; uten: ubestemt tid. */
  til?: IsoDate;
}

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

/**
 * Serien som fraværsperiode, eller `null` når den er en vanlig gjentakelse:
 * hver del er daglig hver dag uten fast antall, med det samme innholdet, og
 * delene følger rett etter hverandre; statusen kan være en periode, og en
 * `fixed`-status (Ferie, Ønske om fri) har en slutt. Som `periodeFraRegel`
 * og omgjøringen i migrasjonen.
 */
export function somPeriode(s: Pick<Statusserie, 'deler'>, rules: RuleSet): Fravaersperiode | null {
  const [forste] = s.deler;
  const art = forste && periodeart(rules, forste.status);
  if (!forste || !art) return null;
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
  return [
    {
      fra: p.fra,
      anker: p.fra,
      regel: PERIODEREGEL,
      status: p.status,
      ...(p.til ? { til: p.til } : {}),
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
} as const;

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
  p: Pick<Fravaersperiode, 'fra'>,
  dato: IsoDate,
  iDag: IsoDate,
): { deler: Seriedel[]; unntak: Pick<Serieunntak, 'dato' | 'art'>[]; slettes: boolean } {
  const slettes = dato <= p.fra;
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
export function periodetekst(p: Pick<Fravaersperiode, 'fra' | 'til'>, statusnavn: string, iDag: IsoDate): string {
  return p.til ? `${statusnavn} ${datospenn(p.fra, p.til, iDag)}` : `${statusnavn} fra ${kortDato(p.fra, iDag)}, ubestemt tid`;
}

/**
 * Det valget «Sett statusen og avslutt …» fører til, med datoene (dialogen
 * ved en annen status i perioden).
 */
export function avslutningstekst(p: Pick<Fravaersperiode, 'fra' | 'til'>, statusnavn: string, dato: IsoDate, iDag: IsoDate): string {
  if (dato <= p.fra) return `Perioden ${periodetekst(p, statusnavn, iDag)} slettes.`;
  return setning(`Perioden blir ${statusnavn} ${datospenn(p.fra, addDays(dato, -1), iDag)}`);
}

/**
 * Dagene i perioden, til og med `til` (horisonten for en periode uten slutt),
 * der statusen ikke kan stå fordi den gjelder arbeidsdager: Opplæring i
 * helgen eller på en helligdag (#849). De hoppes over ved lagringen uten å
 * spørre, og forløpet og pillen går over dem der periodene går over
 * fridagene (`broDag`).
 */
export function periodensFridager(p: Fravaersperiode, person: Person | undefined, regler: (dato: IsoDate) => RuleSet, til: IsoDate): IsoDate[] {
  const ut: IsoDate[] = [];
  const slutt = p.til && p.til < til ? p.til : til;
  for (let d = p.fra; d <= slutt; d = addDays(d, 1)) if (kanIkkeStaa(regler(d), person, p.status, d)) ut.push(d);
  return ut;
}

/** Om statusen ikke kan stå på datoen fordi den gjelder arbeidsdager, og dagen ikke er en arbeidsdag for medarbeideren. */
export function kanIkkeStaa(rules: RuleSet, person: Person | undefined, statusId: string, dato: IsoDate): boolean {
  return !!rules.statuses.find((s) => s.id === statusId)?.present && dayKind(person, dato, rules) !== 'work';
}

/** Om datoen er en dag perioden gjelder (innenfor delene). */
export const iPerioden = (s: Pick<Statusserie, 'deler'>, dato: IsoDate): boolean => !!delPaa(s.deler, dato);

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
