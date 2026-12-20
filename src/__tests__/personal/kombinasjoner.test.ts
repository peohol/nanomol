/**
 * Flere statuser samme dag, etappe A (#1028, docs/personal.md §6.5): reglene
 * for hvilke statuser som kan stå sammen, den visuelle prioriteten og hva de
 * betyr for planen, tilgjengeligheten og vaktfritaket i domenet. Bare
 * syntetiske medarbeidere.
 */
import { DEFAULT_STAFFING, PILOT_COMBINATIONS, STATUS_IDS as S, withCombinations, withReferentTask } from '@delt/personal/catalog';
import { validateRules } from '@delt/personal/commands';
import { byDisplayPriority, canCombine, combinationErrors, combinationRuleErrors, hasCombinations } from '@delt/personal/kombinasjoner';
import { dayExempt, entriesAt, entryAt, freeForNew, hasStatusAt, invariantErrors, planSet, presenceOf } from '@delt/personal/rules';
import type { CalendarEntry, PlannerState, RuleSet } from '@delt/personal/types';
import { describe, expect, it } from 'vitest';
import { d, makeState } from './fixtures';

const DAG = '2030-03-06'; // onsdag
const I_DAG = '2030-03-01';

/** Testtilstanden med kombinasjonene for OUS Klinisk farmakologi. */
const medKombinasjoner = (s: PlannerState = makeState()): PlannerState => ({ ...s, rules: withCombinations(s.rules) });
const oppforing = (id: string, statusId: string, extra: Partial<CalendarEntry> = {}): CalendarEntry => ({ id, personId: 'f1', date: DAG, statusId, ruleVersion: 1, ...extra });
const med = (s: PlannerState, ...entries: CalendarEntry[]): PlannerState => ({ ...s, entries: [...s.entries, ...entries] });

const ALLE = [S.duty1, S.duty2, S.referent, S.training, S.homeOffice, S.research, S.teaching, S.away, S.vacation, S.timeOff, S.wishOff, S.meeting] as const;

describe('kombinasjonsreglene', () => {
  const regler = withCombinations(withReferentTask(makeState().rules));

  it('er et gyldig regelsett, også med referentordningen', () => {
    expect(validateRules(regler)).toEqual([]);
    expect(hasCombinations(regler)).toBe(true);
    expect(hasCombinations(makeState().rules)).toBe(false);
  });

  it('er symmetriske og gir nøyaktig parene i bestillingen', () => {
    const tillatt = new Set(Object.entries(PILOT_COMBINATIONS).flatMap(([a, liste]) => liste.map((b) => `${a}|${b}`)));
    for (const a of ALLE) {
      for (const b of ALLE) {
        const forventet = a === b ? a === S.meeting || a === S.teaching : tillatt.has(`${a}|${b}`);
        expect(canCombine(regler, a, b), `${a} + ${b}`).toBe(forventet);
        expect(canCombine(regler, b, a), `${b} + ${a}`).toBe(forventet);
      }
    }
  });

  it('lar fravær og ønske om fri stå alene', () => {
    for (const fravaer of [S.vacation, S.away, S.timeOff, S.wishOff]) {
      for (const annen of ALLE) expect(canCombine(regler, fravaer, annen), `${fravaer} + ${annen}`).toBe(false);
    }
  });

  it('regner svarene på vaktvalget som Møte', () => {
    expect(canCombine(regler, S.meetingDuty, S.meeting)).toBe(true);
    expect(canCombine(regler, S.meetingDuty2, S.duty2)).toBe(true);
    expect(canCombine(regler, S.meetingDuty, S.vacation)).toBe(false);
  });

  it('kombinerer aldri en ukjent status, og ingenting uten kombinasjoner i katalogen', () => {
    expect(canCombine(regler, 'finnes-ikke', S.meeting)).toBe(false);
    const uten = makeState().rules;
    for (const a of ALLE) for (const b of ALLE) expect(canCombine(uten, a, b)).toBe(false);
  });

  it('beskriver bruddene én gang i katalogens rekkefølge, uavhengig av rekkefølgen statusene kom i', () => {
    expect(combinationErrors(regler, [S.homeOffice, S.research, S.meeting, S.meetingDuty])).toEqual([]);
    const feil = combinationErrors(regler, [S.vacation, S.meeting, S.duty1, S.duty2, S.research, S.research]);
    expect(feil).toEqual([
      'Vakt 1 kan ikke kombineres med vakt 2.',
      'Vakt 1 kan ikke kombineres med forskning.',
      'Vakt 1 kan ikke kombineres med ferie.',
      'Vakt 2 kan ikke kombineres med forskning.',
      'Vakt 2 kan ikke kombineres med ferie.',
      'Forskning kan bare stå én gang samme dag.',
      'Forskning kan ikke kombineres med ferie.',
      'Ferie kan ikke kombineres med møte.',
    ]);
    expect(combinationErrors(regler, [S.research, S.duty2, S.meeting, S.research, S.vacation, S.duty1])).toEqual(feil);
  });

  it('avviser regler som ikke henger sammen', () => {
    const endret = (endre: (r: RuleSet) => void) => {
      const r = structuredClone(regler);
      endre(r);
      return combinationRuleErrors(r);
    };
    const status = (r: RuleSet, id: string) => r.statuses.find((s) => s.id === id)!;
    expect(endret((r) => (status(r, S.research).combinesWith = [S.homeOffice]))).toEqual(['«Undervisning» kan kombineres med «Forskning», men ikke omvendt.', '«Møte» kan kombineres med «Forskning», men ikke omvendt.']);
    expect(endret((r) => status(r, S.duty1).combinesWith!.push(S.duty2))).toEqual(['«Vakt 1» kan kombineres med «Vakt 2», men ikke omvendt.', '«Vakt 1» og «Vakt 2» bemannes begge og kan ikke kombineres.']);
    expect(endret((r) => (status(r, S.duty1).repeatable = true))).toEqual(['«Vakt 1» bemannes og kan ikke stå flere ganger samme dag.']);
    expect(endret((r) => status(r, S.research).combinesWith!.push(S.research))).toEqual(['«Forskning» kan ikke stå i sin egen liste over kombinasjoner.']);
    expect(endret((r) => status(r, S.research).combinesWith!.push(S.meetingDuty))).toEqual(['«Forskning» kan bare kombineres med statuser som finnes.']);
    expect(endret((r) => (status(r, S.meeting).combinesWith = [S.homeOffice, S.research, S.teaching, S.training, S.referent]))).toEqual(
      expect.arrayContaining(['«Møte» kan bare godta vakter den kan kombineres med.']),
    );
    expect(endret((r) => (r.displayPriority = [S.duty1, S.duty1]))).toEqual(['Prioriteten har samme status flere ganger.']);
    expect(endret((r) => (r.displayPriority = [S.meetingDuty]))).toEqual(['Prioriteten viser til en status som ikke finnes.']);
  });

  it('krever at variantene av vaktvalget har hovedstatusens regler', () => {
    const r = structuredClone(regler);
    r.statuses.find((s) => s.id === S.meetingDuty)!.combinesWith = [S.homeOffice];
    expect(validateRules(r).length).toBeGreaterThan(0);
  });
});

describe('den visuelle prioriteten', () => {
  const regler = withCombinations(makeState().rules);

  it('viser vakt først, så referent, fravær, opplæring, hjemmekontor, forskning, undervisning og møte', () => {
    const omvendt = [...ALLE].reverse().map((statusId, i) => oppforing(`e${i}`, statusId));
    expect(byDisplayPriority(regler, omvendt).map((e) => e.statusId)).toEqual([S.duty1, S.duty2, S.referent, S.vacation, S.away, S.timeOff, S.wishOff, S.training, S.homeOffice, S.research, S.teaching, S.meeting]);
  });

  it('har hele dagen før klokkeslett og ellers en fast rekkefølge', () => {
    const moter = [oppforing('c', S.meeting, { time: { start: 600, end: 660 } }), oppforing('b', S.meetingDuty), oppforing('a', S.meeting, { time: { start: 540, end: 600 } })];
    expect(byDisplayPriority(regler, moter).map((e) => e.id)).toEqual(['b', 'a', 'c']);
  });

  it('skiller like møter med ulike svar på svaret, det smaleste først, uansett ID-ene (#1107)', () => {
    // Hvilken ID et møte får, er tilfeldig: hovedstatusen skal ikke avhenge av den.
    const svar = [S.meetingDuty, S.meeting, S.meetingDuty2];
    for (const ider of [['a', 'b', 'c'], ['c', 'b', 'a'], ['b', 'c', 'a']]) {
      const moter = svar.map((statusId, i) => oppforing(ider[i]!, statusId));
      expect(byDisplayPriority(regler, moter).map((e) => e.statusId), ider.join()).toEqual([S.meeting, S.meetingDuty2, S.meetingDuty]);
    }
    // Klokkeslettet går foran svaret, og to helt like registreringer skilles på ID-en.
    const tid = [oppforing('a', S.meeting, { time: { start: 600, end: 660 } }), oppforing('b', S.meetingDuty, { time: { start: 540, end: 600 } }), oppforing('d', S.meeting), oppforing('c', S.meeting)];
    expect(byDisplayPriority(regler, tid).map((e) => e.id)).toEqual(['c', 'd', 'b', 'a']);
  });
});

describe('planen med flere statuser samme dag', () => {
  it('legger en kompatibel status ved siden av de andre', () => {
    const s = med(medKombinasjoner(), oppforing('hk', S.homeOffice), oppforing('fo', S.research));
    const plan = planSet(s, d('f1', DAG, S.meeting), I_DAG);
    expect(plan.violations).toEqual([]);
    expect(plan.replaces).toBeUndefined();
    expect(plan.displaces).toEqual([]);
  });

  it('fortrenger det som ikke kan kombineres, og erstatter samme status som bare kan stå én gang', () => {
    const s = med(medKombinasjoner(), oppforing('hk', S.homeOffice), oppforing('mo', S.meeting));
    const ferie = planSet(s, d('f1', DAG, S.vacation), I_DAG);
    expect(ferie.replaces?.id).toBe('hk');
    expect(ferie.displaces.map((e) => e.id)).toEqual(['mo']);
    const hjemme = planSet(s, d('f1', DAG, S.homeOffice, { note: 'Ny merknad' }), I_DAG);
    expect(hjemme.replaces?.id).toBe('hk');
    expect(hjemme.displaces).toEqual([]);
  });

  it('erstatter registreringen som er valgt, og bare den', () => {
    const s = med(medKombinasjoner(), oppforing('m1', S.meeting), oppforing('m2', S.meetingDuty));
    const plan = planSet(s, d('f1', DAG, S.meetingDuty2, { entryId: 'm2' }), I_DAG);
    expect(plan.replaces?.id).toBe('m2');
    expect(plan.displaces).toEqual([]);
    expect(planSet(s, d('f1', DAG, S.meeting), I_DAG).replaces).toBeUndefined();
  });

  it('er én status per dag som før uten kombinasjoner i katalogen', () => {
    const s = med(makeState(), oppforing('hk', S.homeOffice));
    const plan = planSet(s, d('f1', DAG, S.meeting), I_DAG);
    expect(plan.replaces?.id).toBe('hk');
    expect(plan.displaces).toEqual([]);
  });

  it('gir dagens registreringer i prioriteten, med hovedstatusen først', () => {
    const s = med(medKombinasjoner(), oppforing('mo', S.meeting), oppforing('v2', S.duty2), oppforing('un', S.teaching));
    expect(entriesAt(s, 'f1', DAG).map((e) => e.id)).toEqual(['v2', 'un', 'mo']);
    expect(entryAt(s, 'f1', DAG)?.id).toBe('v2');
  });
});

describe('om en status står på dagen', () => {
  it('ser alle registreringene, ikke bare hovedstatusen, og regner svarene på vaktvalget som samme status (#1107)', () => {
    const s = med(medKombinasjoner(), oppforing('hk', S.homeOffice), oppforing('mo', S.meetingDuty));
    expect(entryAt(s, 'f1', DAG)?.statusId).toBe(S.homeOffice);
    expect(hasStatusAt(s, 'f1', DAG, S.meeting)).toBe(true);
    expect(hasStatusAt(s, 'f1', DAG, S.meetingDuty2)).toBe(true);
    expect(hasStatusAt(s, 'f1', DAG, S.homeOffice)).toBe(true);
    // Hjemmekontor står, men ikke Forskning: dagen har en status, bare ikke denne.
    expect(hasStatusAt(s, 'f1', DAG, S.research)).toBe(false);
    expect(hasStatusAt(s, 'f2', DAG, S.homeOffice)).toBe(false);
  });
});

describe('modellens krav per dag', () => {
  const regler = withCombinations(makeState().rules);

  it('godtar statuser som kan kombineres og avviser andre', () => {
    expect(invariantErrors([oppforing('a', S.homeOffice), oppforing('b', S.meeting), oppforing('c', S.meeting)], regler, DAG)).toEqual([]);
    expect(invariantErrors([oppforing('a', S.vacation), oppforing('b', S.meeting)], regler, DAG)).toEqual([`Ferie kan ikke kombineres med møte (${DAG}).`]);
  });

  it('tåler et brudd som sto fra før, men ikke et nytt', () => {
    const foer = [oppforing('a', S.vacation), oppforing('b', S.meeting)];
    expect(invariantErrors([...foer, oppforing('c', S.meeting)], regler, DAG, foer)).toEqual([]);
    expect(invariantErrors([...foer, oppforing('c', S.research)], regler, DAG, foer)).toEqual([`Forskning kan ikke kombineres med ferie (${DAG}).`]);
  });

  it('gir høyst én status per dag uten kombinasjoner', () => {
    expect(invariantErrors([oppforing('a', S.homeOffice), oppforing('b', S.meeting)], makeState().rules, DAG)).toEqual([`Hjemmekontor kan ikke kombineres med møte (${DAG}).`]);
  });
});

describe('tilgjengelighet, tilstedeværelse og fritak', () => {
  const ledig = (s: PlannerState, vakt: string) => freeForNew(s, d('f1', DAG, vakt), I_DAG).filter((v) => v.code === 'occupied').length === 0;

  it('krever at alle dagens statuser godtar vakten', () => {
    const s = medKombinasjoner();
    expect(ledig(med(s, oppforing('a', S.meetingDuty)), S.duty1)).toBe(true);
    expect(ledig(med(s, oppforing('a', S.meetingDuty), oppforing('b', S.meetingDuty2)), S.duty1)).toBe(false);
    expect(ledig(med(s, oppforing('a', S.meetingDuty), oppforing('b', S.meetingDuty2)), S.duty2)).toBe(true);
    expect(ledig(med(s, oppforing('a', S.meetingDuty), oppforing('b', S.meeting)), S.duty2)).toBe(false);
    expect(ledig(med(s, oppforing('a', S.meetingDuty), oppforing('b', S.research)), S.duty2)).toBe(false);
    expect(ledig(med(s, oppforing('a', S.meetingDuty), oppforing('b', S.homeOffice)), S.duty1)).toBe(false);
  });

  it('gir en kompatibel vakt uten å fortrenge møtet', () => {
    const s = med({ ...medKombinasjoner(), rules: { ...withCombinations(makeState().rules), staffing: DEFAULT_STAFFING } }, oppforing('a', S.meetingDuty));
    const plan = planSet(s, d('f1', DAG, S.duty1), I_DAG);
    expect(plan.displaces).toEqual([]);
  });

  it('lar hovedstatusen avgjøre tilstedeværelsen', () => {
    const s = medKombinasjoner();
    expect(presenceOf(med(s, oppforing('a', S.homeOffice), oppforing('b', S.meeting)), 'f1', DAG, I_DAG)).toBe('away');
    expect(presenceOf(med(s, oppforing('a', S.teaching), oppforing('b', S.duty1)), 'f1', DAG, I_DAG)).toBe('present');
  });

  it('gir vaktfritak når én av statusene gir det', () => {
    const s = medKombinasjoner();
    expect(dayExempt(med(s, oppforing('a', S.training), oppforing('b', S.meeting)), 'f1', DAG, I_DAG)).toBe(true);
    expect(dayExempt(med(s, oppforing('a', S.homeOffice), oppforing('b', S.meeting)), 'f1', DAG, I_DAG)).toBe(false);
  });
});
