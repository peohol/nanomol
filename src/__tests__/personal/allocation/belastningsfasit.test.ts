import { describe, expect, it } from 'vitest';
import '../hjelp';
import { makeState, onlyDuties, person, workdays } from '../fixtures';
import { DEFAULT_ALLOCATION_WEIGHTS, STATUS_IDS as S } from '@delt/personal/catalog';
import { proposeAllocation } from '@delt/personal/allocation/proposal';
import { deviation, workload, type WorkloadRow } from '@delt/personal/allocation/workload';
import { addDays } from '@delt/personal/dates';
import type { CalendarEntry, IsoDate, PlannerState } from '@delt/personal/types';
import { dagerI, manederTil, tidsromTekst } from '../../../personal/tidsrom';

/**
 * Uavhengig fasit for vaktbelastningen (P7c, #672, A-BEL-02/03/07): tallene i
 * oversikten kontrolleres mot en egen, enkel beregning i testen
 * (`fasitTall`), skrevet direkte etter docs/personal.md §6.2 uten å bruke
 * domenets tabeller, og mot tall regnet for hånd. Eksemplene er syntetiske:
 *
 * 1. vaktplan uten kladd,
 * 2. vaktplan med nytt forslag (det automatiske, og et konstruert),
 * 3. forslag som erstatter enkelte eksisterende vakter,
 * 4. manuell justering av forslaget,
 * 5. deltid (vaktandel) og administrativt vaktfritak, også skjermet,
 * 6. ulik belastning mellom LIS og overleger på vakt 1 og vakt 2.
 *
 * Bare vakt 1 og vakt 2 har bemanningsbehov, alle dagene er hverdager, og
 * alle medarbeiderne er aktive og kvalifisert for begge vaktene.
 */

const TODAY = '2026-12-01';
/** Tidligere: fire uker med hverdager (20 dager). */
const FOR = workdays('2026-11-02', '2026-11-27');
/** Perioden kladden gjelder: to uker (10 hverdager). */
const PERIODE = workdays('2027-01-04', '2027-01-15');
const TIDSROM = { from: FOR[0]!, to: PERIODE.at(-1)! };
const V1 = S.duty1;
const V2 = S.duty2;

type Vakt = [personId: string, date: IsoDate, statusId: string];

/** Kalenderen med personene, vaktene, andre statuser og vaktandelene. */
function kalender(people: [string, string][], vakter: Vakt[], andre: CalendarEntry[] = [], vaktandel: Record<string, number> = {}): PlannerState {
  const s = onlyDuties({ ...makeState(), people: people.map(([id, kat]) => person(id, kat)) }, [V1, V2]);
  const entries: CalendarEntry[] = [...andre, ...vakter.map(([personId, date, statusId]): CalendarEntry => ({ id: `${personId}-${date}`, personId, date, statusId, ruleVersion: 1 }))];
  const dutyShares = Object.fromEntries(Object.entries(vaktandel).map(([id, percent]) => [id, { ordinary: [{ from: '2000-01-01', percent }], temporary: [] }]));
  return { ...s, entries, dutyShares };
}

/** Én vakt per dag, etter mønsteret (personen per dag, gjentatt). */
const hverDag = (dager: IsoDate[], statusId: string, monster: string[]): Vakt[] => dager.map((d, k) => [monster[k % monster.length]!, d, statusId]);

// --- Den uavhengige beregningen --------------------------------------------------------------

interface Fasitperson {
  id: string;
  kategori: string;
  /** Vaktandel i prosent (100 uten). */
  vaktandel: number;
  /** Dager med vaktfritak (Ferie, Opplæring eller Borte med administrativt fritak). */
  fritak: Set<IsoDate>;
}

interface Fasittall {
  fra: number;
  etter: number;
  lagtTil: number;
  fjernet: number;
  forventetFor: number;
  forventetEtter: number;
}

/**
 * docs/personal.md §6.2, rett frem: hver dag fordeles dagens vakter av typen
 * forholdsmessig etter vekt = stillingsvekt × vaktandel × fritaksfaktor, og
 * forventet antall er summen over dagene. Antall og endring telles som vakter
 * (person, dag, vakttype) før og etter.
 */
function fasitTall(personer: Fasitperson[], for_: Vakt[], etter: Vakt[], statusId: string, fra: IsoDate, til: IsoDate): Record<string, Fasittall> {
  const vekt = DEFAULT_ALLOCATION_WEIGHTS[statusId]!.categoryWeights!;
  const iTidsrom = (v: Vakt[]) => v.filter(([, d, s]) => s === statusId && d >= fra && d <= til);
  const nokler = (v: Vakt[]) => new Set(iTidsrom(v).map((x) => x.join('|')));
  const forventet = (v: Vakt[]) => {
    const perDag = new Map<IsoDate, number>();
    for (const [, d] of iTidsrom(v)) perDag.set(d, (perDag.get(d) ?? 0) + 1);
    const ut = new Map(personer.map((p) => [p.id, 0]));
    for (const [d, n] of perDag) {
      const w = personer.map((p) => (p.fritak.has(d) ? 0 : vekt[p.kategori]! * (p.vaktandel / 100)));
      const sum = w.reduce((a, b) => a + b, 0);
      if (sum > 0) personer.forEach((p, i) => ut.set(p.id, ut.get(p.id)! + (n * w[i]!) / sum));
    }
    return ut;
  };
  const [fN, eN, fF, eF] = [nokler(for_), nokler(etter), forventet(for_), forventet(etter)];
  const antall = (n: Set<string>, id: string) => [...n].filter((k) => k.startsWith(`${id}|`)).length;
  return Object.fromEntries(
    personer.map((p) => [
      p.id,
      {
        fra: antall(fN, p.id),
        etter: antall(eN, p.id),
        lagtTil: [...eN].filter((k) => k.startsWith(`${p.id}|`) && !fN.has(k)).length,
        fjernet: [...fN].filter((k) => k.startsWith(`${p.id}|`) && !eN.has(k)).length,
        forventetFor: fF.get(p.id)!,
        forventetEtter: eF.get(p.id)!,
      },
    ]),
  );
}

const avrund = (n: number | null | undefined) => (n == null ? n : Math.round(n * 1000) / 1000);

/** Oversiktens tall i samme form som fasiten. */
function oversikt(for_: PlannerState, etter: PlannerState | null, statusId: string, fra = TIDSROM.from, til = TIDSROM.to, exemptionDetails = true): Record<string, Fasittall> {
  const proposal = etter ? { state: etter, from: PERIODE[0]!, to: PERIODE.at(-1)! } : undefined;
  const rows: WorkloadRow[] = workload(for_, fra, til, TODAY, { ...(proposal ? { proposal } : {}), exemptionDetails }).types.find((t) => t.statusId === statusId)?.rows ?? [];
  return Object.fromEntries(
    rows.map((r) => [
      r.personId,
      {
        fra: r.before.count,
        etter: (r.after ?? r.before).count,
        lagtTil: r.change?.added ?? 0,
        fjernet: r.change?.removed ?? 0,
        forventetFor: r.before.expected!,
        forventetEtter: (r.after ?? r.before).expected!,
      },
    ]),
  );
}

const avrundet = (t: Record<string, Fasittall>) =>
  Object.fromEntries(Object.entries(t).map(([id, x]) => [id, { ...x, forventetFor: avrund(x.forventetFor), forventetEtter: avrund(x.forventetEtter) }]));

/** Personene i fasiten fra kalenderen (vaktandel og fritak lest fra registreringene slik scenariet la dem inn). */
function fasitpersoner(people: [string, string][], vaktandel: Record<string, number> = {}, fritak: Record<string, IsoDate[]> = {}): Fasitperson[] {
  return people.map(([id, kategori]) => ({ id, kategori, vaktandel: vaktandel[id] ?? 100, fritak: new Set(fritak[id] ?? []) }));
}

function sammenlign(people: [string, string][], for_: Vakt[], etter: Vakt[] | null, statusId: string, opts: { andre?: CalendarEntry[]; vaktandel?: Record<string, number>; fritak?: Record<string, IsoDate[]> } = {}) {
  const fasit = fasitTall(fasitpersoner(people, opts.vaktandel, opts.fritak), for_, etter ?? for_, statusId, TIDSROM.from, TIDSROM.to);
  const tall = oversikt(kalender(people, for_, opts.andre, opts.vaktandel), etter ? kalender(people, etter, opts.andre, opts.vaktandel) : null, statusId);
  expect(avrundet(tall)).toEqual(avrundet(fasit));
  return tall;
}

const LIS_LIS: [string, string][] = [
  ['a', 'lis'],
  ['b', 'lis'],
];

describe('uavhengig fasit for vaktbelastningen (P7c)', () => {
  it('1. uten kladd: 12 og 8 tidligere vakter mot forventet 10 og 10', () => {
    const for_ = hverDag(FOR, V1, ['a', 'a', 'a', 'b', 'a', 'b', 'a', 'b', 'a', 'b']);
    const t = sammenlign(LIS_LIS, for_, null, V1);
    expect([t.a!.fra, t.b!.fra, t.a!.forventetFor, t.b!.forventetFor]).toEqual([12, 8, 10, 10]);
    // Uten kladd er det ingen endring.
    const rad = workload(kalender(LIS_LIS, for_), TIDSROM.from, TIDSROM.to, TODAY).types[0]!.rows[0]!;
    expect([rad.change, rad.after]).toEqual([undefined, undefined]);
  });

  it('2a. nytt forslag uten vakter i perioden fra før: endringen er bare de nye vaktene', () => {
    const for_ = hverDag(FOR, V1, ['a', 'a', 'a', 'b', 'a', 'b', 'a', 'b', 'a', 'b']);
    const etter = [...for_, ...hverDag(PERIODE, V1, ['b', 'b', 'a', 'b', 'b', 'b', 'a', 'b', 'a', 'b'])];
    const t = sammenlign(LIS_LIS, for_, etter, V1);
    // a 12 + 3 = 15, b 8 + 7 = 15; forventet etter 15 og 15 (30 vakter delt likt).
    expect([t.a!.fra, t.a!.lagtTil, t.a!.fjernet, t.a!.etter, t.a!.forventetEtter]).toEqual([12, 3, 0, 15, 15]);
    expect([t.b!.fra, t.b!.lagtTil, t.b!.fjernet, t.b!.etter, t.b!.forventetEtter]).toEqual([8, 7, 0, 15, 15]);
  });

  it('2b. det automatiske forslaget: oversikten stemmer med fasiten for planen forslaget faktisk gir', () => {
    const people: [string, string][] = [...LIS_LIS, ['c', 'overlege']];
    const for_ = hverDag(FOR, V1, ['a', 'a', 'b', 'a', 'c']);
    const s = kalender(people, for_);
    const p = proposeAllocation(s, 'planner', { from: PERIODE[0]!, to: PERIODE.at(-1)!, mode: 'new' }, TODAY);
    const etter: Vakt[] = p.state.entries.map((e) => [e.personId, e.date, e.statusId]);
    for (const statusId of [V1, V2]) {
      const fasit = fasitTall(fasitpersoner(people), for_, etter, statusId, TIDSROM.from, TIDSROM.to);
      expect(avrundet(oversikt(s, p.state, statusId)), statusId).toEqual(avrundet(fasit));
      // Summen av endringene er de nye vaktene i perioden, og summen av avvikene er null.
      expect(Object.values(fasit).reduce((n, x) => n + x.lagtTil - x.fjernet, 0)).toBe(PERIODE.length);
      expect(Object.values(fasit).reduce((n, x) => n + x.etter - x.forventetEtter, 0)).toBeCloseTo(0, 9);
    }
  });

  it('3. forslag som erstatter enkelte eksisterende vakter: bare det som flyttes, telles som endring', () => {
    // Perioden har alt 5 og 5. Forslaget gir b to av a sine dager: a −2, b +2, uten dobbelttelling.
    const iPerioden = hverDag(PERIODE, V1, ['a', 'b']);
    const for_ = [...hverDag(FOR, V1, ['a', 'b']), ...iPerioden];
    const etter = for_.map((v): Vakt => (v[1] === PERIODE[0] || v[1] === PERIODE[2] ? ['b', v[1], v[2]] : v));
    const t = sammenlign(LIS_LIS, for_, etter, V1);
    expect([t.a!.fra, t.a!.lagtTil, t.a!.fjernet, t.a!.etter]).toEqual([15, 0, 2, 13]);
    expect([t.b!.fra, t.b!.lagtTil, t.b!.fjernet, t.b!.etter]).toEqual([15, 2, 0, 17]);
    // Forventet er det samme før og etter: like mange vakter de samme dagene.
    expect([t.a!.forventetFor, t.a!.forventetEtter, t.b!.forventetFor, t.b!.forventetEtter]).toEqual([15, 15, 15, 15]);
  });

  it('4. manuell justering av forslaget: et bytte for hånd endrer antallene, ikke forventet antall', () => {
    const people: [string, string][] = [...LIS_LIS, ['c', 'lis']];
    const for_ = hverDag(FOR, V1, ['a', 'b', 'c', 'a', 'b']);
    const forslaget = [...for_, ...hverDag(PERIODE, V1, ['a', 'b', 'c'])];
    // For hånd: c får a sin første vakt i perioden, og b sin vakt den åttende dagen fjernes (udekket).
    const justert = forslaget.flatMap((v): Vakt[] => (v[1] === PERIODE[0] ? [['c', v[1], v[2]]] : v[1] === PERIODE[7] ? [] : [v]));
    const t = sammenlign(people, for_, justert, V1);
    // Fra før: a 8, b 8, c 4 (20 dager, mønster a b c a b). Forslaget: a 4, b 3, c 3. Justert: a 3, b 2, c 4.
    expect(Object.fromEntries(Object.entries(t).map(([id, x]) => [id, [x.fra, x.lagtTil, x.fjernet, x.etter]]))).toEqual({
      a: [8, 3, 0, 11],
      b: [8, 2, 0, 10],
      c: [4, 4, 0, 8],
    });
    // 29 vakter etter (én udekket), tre likt stilte: forventet 29/3 hver.
    expect(avrund(t.a!.forventetEtter)).toBe(avrund(29 / 3));
  });

  it('5. deltid og administrativt vaktfritak: vekt 2 × 50 % og fritak 4 av 10 dager', () => {
    // a LIS 100 %, b LIS 50 %, c LIS med Borte + administrativt fritak 4 dager, d LIS med Borte uten fritak de samme dagene.
    const people: [string, string][] = [['a', 'lis'], ['b', 'lis'], ['c', 'lis'], ['d', 'lis']];
    const borte = PERIODE.slice(0, 4);
    const andre = borte.flatMap((date): CalendarEntry[] => [
      { id: `c-${date}`, personId: 'c', date, statusId: S.away, ruleVersion: 1, exempt: true },
      { id: `d-${date}`, personId: 'd', date, statusId: S.away, ruleVersion: 1 },
    ]);
    const for_ = hverDag(PERIODE, V1, ['a', 'b', 'a', 'b', 'c', 'd', 'c', 'd', 'a', 'd']);
    const opts = { andre, vaktandel: { b: 50 }, fritak: { c: borte } };
    const fasit = fasitTall(fasitpersoner(people, opts.vaktandel, opts.fritak), for_, for_, V1, PERIODE[0]!, PERIODE.at(-1)!);
    const tall = oversikt(kalender(people, for_, andre, opts.vaktandel), null, V1, PERIODE[0]!, PERIODE.at(-1)!);
    expect(avrundet(tall)).toEqual(avrundet(fasit));
    // For hånd: 6 dager med vektene 2 : 1 : 2 : 2 (sum 7) og 4 dager med 2 : 1 : 0 : 2 (sum 5).
    expect(Object.fromEntries(Object.entries(tall).map(([id, x]) => [id, avrund(x.forventetFor)]))).toEqual({
      a: avrund((6 * 2) / 7 + (4 * 2) / 5),
      b: avrund(6 / 7 + 4 / 5),
      c: avrund((6 * 2) / 7),
      d: avrund((6 * 2) / 7 + (4 * 2) / 5),
    });
    // Borte uten fritak gir ikke færre forventede vakter (d som a), deltid gir halvparten (b).
    expect(tall.d!.forventetFor).toBeCloseTo(tall.a!.forventetFor, 10);
    // Uten fritaksmyndighet: de samme radene og antallene, uten forventet antall, med og uten det skjermede fritaket.
    const uten = (medFritak: boolean) =>
      workload(kalender(people, for_, medFritak ? andre : andre.map(({ exempt: _e, ...e }) => e), opts.vaktandel), PERIODE[0]!, PERIODE.at(-1)!, TODAY, { exemptionDetails: false });
    expect(uten(true)).toEqual(uten(false));
    expect(uten(true).types[0]!.rows.every((r) => r.before.expected === null && deviation(r.before) === null)).toBe(true);
  });

  it('6. LIS og overleger: motsatte vekter på vakt 1 og vakt 2 (2 : 1 og 1 : 2)', () => {
    const people: [string, string][] = [['l', 'lis'], ['o', 'overlege']];
    // Hver dag har den ene vakt 1 og den andre vakt 2: l har vakt 1 sju dager og vakt 2 tre.
    const monster = ['l', 'l', 'o', 'l', 'l', 'o', 'l', 'l', 'o', 'l'];
    const for_ = [...hverDag(PERIODE, V1, monster), ...hverDag(PERIODE, V2, monster.map((x) => (x === 'l' ? 'o' : 'l')))];
    for (const [statusId, l, o] of [
      [V1, 20 / 3, 10 / 3],
      [V2, 10 / 3, 20 / 3],
    ] as const) {
      const fasit = fasitTall(fasitpersoner(people), for_, for_, statusId, PERIODE[0]!, PERIODE.at(-1)!);
      const tall = oversikt(kalender(people, for_), null, statusId, PERIODE[0]!, PERIODE.at(-1)!);
      expect(avrundet(tall), statusId).toEqual(avrundet(fasit));
      expect([avrund(tall.l!.forventetFor), avrund(tall.o!.forventetFor)], statusId).toEqual([avrund(l), avrund(o)]);
    }
    // Avviket: l har én vakt 1 for mye (7 mot 6,67) og o én for lite av vakt 2 (3 mot 3,33) – motsatt for den andre.
    const v1 = oversikt(kalender(people, for_), null, V1, PERIODE[0]!, PERIODE.at(-1)!);
    expect(avrund(v1.l!.fra - v1.l!.forventetFor)).toBe(avrund(7 - 20 / 3));
  });
});

describe('tidsrommet i overskriften (A-BEL-01)', () => {
  it('3 og 12 måneder er hele kalendermåneder som slutter med planens siste dag', () => {
    expect(manederTil('2026-11-30', 3)).toEqual({ fra: '2026-09-01', til: '2026-11-30' });
    expect(manederTil('2027-02-28', 3)).toEqual({ fra: '2026-12-01', til: '2027-02-28' });
    expect(manederTil('2026-12-15', 3)).toEqual({ fra: '2026-09-16', til: '2026-12-15' });
    expect(manederTil('2026-12-31', 12)).toEqual({ fra: '2026-01-01', til: '2026-12-31' });
    expect(manederTil('2028-02-29', 12)).toEqual({ fra: '2027-03-01', til: '2028-02-29' });
    // Antall dager varierer med månedene; det er derfor ikke et fast antall dager.
    expect([dagerI('2026-09-01', '2026-11-30'), dagerI('2026-12-01', '2027-02-28'), dagerI('2026-01-01', '2026-12-31')]).toEqual([91, 90, 365]);
    expect(addDays(manederTil('2026-11-30', 3).fra, -1)).toBe('2026-08-31');
  });

  it('lesbare norske datoer, med årstallet én gang når det er det samme', () => {
    expect(tidsromTekst('2026-09-01', '2026-11-30')).toBe('1. sep.–30. nov. 2026');
    expect(tidsromTekst('2026-12-01', '2027-02-28')).toBe('1. des. 2026–28. feb. 2027');
    expect(tidsromTekst('2026-05-02', '2026-07-31')).toBe('2. mai–31. juli 2026');
    expect(tidsromTekst('2026-12-01', '2026-12-01')).toBe('1. des. 2026');
  });
});
