import { allocatedTypes, MAX_PERIOD_DAYS, type AllocationRequest } from './allocation/model.ts';
import { proposalFingerprint } from './allocation/proposal.ts';
import { DomainError, newId } from './commands.ts';
import { addDays, diffDays, eachDay, formatDateNo } from './dates.ts';
import { seesExemptionDetails } from './permissions.ts';
import { cellKey, dayCoverage, entryAt, entryIndex, entryProblems, hasDutyChoice, personById, statusIndex, transitionErrors } from './rules.ts';
import type { CalendarEntry, IsoDate, PlannerState, Role, StatusDefinition } from './types.ts';

/**
 * Den operative planen, vaktplankladden og publiseringen (personal-design.md
 * §5, B19, docs/personal.md §8.4, §8.7 og §8.8), overført fra prototypen
 * (`peohol/vaktplan@97c4bcd`, `design/shared/kladd.ts`):
 *
 * - Den operative planen er alle statuser og de publiserte vaktene. Det er
 *   den alle ser på forsiden, i «Mine vakter» og (for andre enn
 *   vaktplanansvarlige) i kalenderen. Ingen vakter fra i dag etter publisert
 *   dato.
 * - Kladden er én aktiv, delt kladd per fagmiljø: celler med en ny status
 *   (eller ingen) og det den erstatter i den operative planen.
 *   Vaktplanansvarlige ser den operative planen med kladden lagt over; den
 *   operative planen endres ikke før «Publiser forslag».
 * - En kladdcelle der den operative cellen ikke lenger er det kladden
 *   erstatter (f.eks. fordi en kollega har lagt inn Ferie), er i konflikt: den
 *   legges ikke over, teller ikke i dekningen og blokkerer publisering.
 *   I OUSFAR avgjøres det av den ordinære revisjonen (`Gjeldende`), så et
 *   vaktfritak aldri gir konflikt (K-TIL-7). Kladden har aldri fritak.
 * - Kladden endrer aldri passerte dager (K-DAT-5): en kladdcelle før i dag er
 *   utløpt og legges ikke over, heller ikke ved publisering, og en endring av
 *   en passert dag gjelder den operative planen.
 * - Et automatisk forslag må vurderes på nytt når grunnlaget er endret (B19):
 *   det kan ikke publiseres før det er oppdatert.
 *
 * I OUSFAR er databasen fasiten: `personal_endre_kladd`,
 * `personal_publiser_kladd` og `personal_trekk_tilbake` kontrollerer det
 * samme på serveren. Her står reglene klienten bruker til å vise kladden, dele
 * en endring mellom kladden og den operative planen og forhåndsvise en
 * publisering, og fasiten testene sammenligner serveren med.
 */

/** Statusene som fordeles (vakter med bemanningsbehov). */
export const vakttyper = (state: PlannerState): Set<string> => new Set(allocatedTypes(state).map((r) => r.statusId));

export const erPublisert = (state: PlannerState, dag: IsoDate): boolean => !!state.publishedThrough && dag <= state.publishedThrough;

const nokkel = (e: { personId: string; date: IsoDate }) => cellKey(e.personId, e.date);
const maks = (a: IsoDate | undefined, b: IsoDate | undefined) => (!a ? b : !b ? a : a > b ? a : b);
const minst = (a: IsoDate | undefined, b: IsoDate | undefined) => (!a ? b : !b ? a : a < b ? a : b);

/**
 * Samme registrering i det kladden kan endre (status, merknad, tid og lås),
 * uansett ID og regelversjon. Vaktfritaket er ikke med: det har sin egen
 * revisjon, og kladden endrer det aldri.
 */
export function sammeInnhold(a: CalendarEntry | null | undefined, b: CalendarEntry | null | undefined): boolean {
  if (!a || !b) return !a && !b;
  return (
    a.personId === b.personId &&
    a.date === b.date &&
    a.statusId === b.statusId &&
    (a.note ?? '') === (b.note ?? '') &&
    a.time?.start === b.time?.start &&
    a.time?.end === b.time?.end &&
    !!a.locked === !!b.locked
  );
}

/** Bare vaktfritaket er endret: det kladden aldri rører. */
const bareFritak = (a?: CalendarEntry, b?: CalendarEntry) => !!a && !!b && a.id === b.id && sammeInnhold(a, b) && !!a.exempt !== !!b.exempt;

/** Helt lik registrering, også ID (for å finne hva en endring faktisk rørte). */
const likt = (a?: CalendarEntry, b?: CalendarEntry) => a === b || (!!a && !!b && a.id === b.id && sammeInnhold(a, b) && !!a.exempt === !!b.exempt);

// --- Kladden -----------------------------------------------------------------------------

/** Én celle i kladden: den nye statusen (eller ingen) og det den erstatter i den operative planen. */
export interface Kladdcelle {
  personId: string;
  date: IsoDate;
  ny: CalendarEntry | null;
  /** Den operative registreringen kladden erstatter (uten fritak), eller `null` for en tom celle. */
  erstatter: CalendarEntry | null;
  /** Kladdcellens revisjon i databasen. */
  revisjon?: number;
  /** Den ordinære revisjonen til registreringen kladden erstatter (`null`: tom celle). */
  erstatterRevisjon?: number | null;
  /** Serverens vurdering da kladden ble hentet, for en celle klienten ikke har den operative cellen til. */
  konflikt?: boolean;
}

/** Det automatiske forslaget kladden kommer fra (P4c). */
export interface Kladdforslag {
  request: AllocationRequest;
  notater: string[];
  /** Når forslaget ble laget (ISO-tidspunkt fra serveren). */
  laget: string;
  /** Grunnlaget er endret siden: forslaget må oppdateres før publisering (avgjort på serveren). */
  foreldet?: boolean;
  /** Grunnlaget forslaget ble laget fra, når det er regnet ut her (`forslagsgrunnlag`). */
  grunnlag?: string;
  /**
   * Kladdrevisjonen da forslaget ble lagret: en kladdcelle med høyere
   * revisjon er endret for hånd etter forslaget (`vaktensOpphav`). Mangler
   * for forslag lagret før den ble innført.
   */
  celleklokke?: number;
}

export interface Kladd {
  /** Tidsrommet kladden gjelder (utvides av manuelle vakter). */
  fra: IsoDate;
  til: IsoDate;
  /** Endringer i allerede publisert plan er tillatt i kladdens tidsrom. */
  tillatPublisert: boolean;
  celler: Kladdcelle[];
  /** Kladdens revisjon i databasen: publisering og avbryting gjelder nettopp den. */
  revisjon?: number;
  forslag?: Kladdforslag;
}

/**
 * Står den operative cellen fortsatt slik kladdcellen forutsetter? Med
 * revisjoner (OUSFAR): samme registrering med samme ordinære revisjon, eller
 * tom; ellers samme innhold. `naa` er den operative registreringen i cellen.
 */
export type Gjeldende = (c: Kladdcelle, naa: CalendarEntry | undefined) => boolean;

export const sammeSomErstattet: Gjeldende = (c, naa) => sammeInnhold(naa, c.erstatter);

/**
 * Med revisjonene: `revisjon` gir den ordinære revisjonen til en operativ
 * registrering, og `kjent` om den operative cellen er hentet (ellers gjelder
 * serverens vurdering, `konflikt`).
 */
export const medRevisjon =
  (revisjon: (e: CalendarEntry) => number | undefined, kjent: (c: Kladdcelle) => boolean = () => true): Gjeldende =>
  (c, naa) => {
    if (!kjent(c) && c.konflikt !== undefined) return !c.konflikt;
    if (c.erstatterRevisjon === undefined) return sammeSomErstattet(c, naa);
    if (!naa || !c.erstatter) return !naa && !c.erstatter && c.erstatterRevisjon === null;
    return naa.id === c.erstatter.id && revisjon(naa) === c.erstatterRevisjon;
  };

export interface Kladdvisning {
  /** Den operative planen med kladden lagt over. */
  state: PlannerState;
  /** Kladdceller som er lagt over. */
  anvendt: Kladdcelle[];
  /** Kladdceller i konflikt fra i dag: den operative cellen er endret siden. */
  konflikter: Kladdcelle[];
  /** Kladdceller før i dag: de endrer aldri passerte dager. */
  utlopte: Kladdcelle[];
}

/** Legger kladden over den operative planen fra i dag. Celler i konflikt og utløpte celler legges ikke over og teller ikke. */
export function kladdTilstand(op: PlannerState, kladd: Kladd | null, today: IsoDate, gjeldende: Gjeldende = sammeSomErstattet): Kladdvisning {
  if (!kladd?.celler.length) return { state: op, anvendt: [], konflikter: [], utlopte: [] };
  const idx = entryIndex(op.entries);
  const anvendt: Kladdcelle[] = [];
  const konflikter: Kladdcelle[] = [];
  const utlopte: Kladdcelle[] = [];
  for (const c of kladd.celler) {
    if (c.date < today) utlopte.push(c);
    else if (gjeldende(c, idx.get(nokkel(c)))) anvendt.push(c);
    else konflikter.push(c);
  }
  const bort = new Set(anvendt.map(nokkel));
  const entries = [...op.entries.filter((e) => !bort.has(nokkel(e))), ...anvendt.flatMap((c) => (c.ny ? [c.ny] : []))];
  return { state: { ...op, entries }, anvendt, konflikter, utlopte };
}

/**
 * Kalenderen slik den blir når kladden publiseres nå, for beregningene på
 * serveren, som ser vaktfritakene: kladden lagt over som i `kladdTilstand`,
 * og et administrativt vaktfritak står der statusen i cellen er den samme
 * etter publiseringen, og faller bort ved et statusbytte, slik
 * `personal.skriv_kalender` gjør. Kladden selv har aldri fritak (K-TIL-7).
 */
export function publisertKladdTilstand(op: PlannerState, kladd: Kladd | null, today: IsoDate, gjeldende: Gjeldende = sammeSomErstattet): Kladdvisning {
  const v = kladdTilstand(op, kladd, today, gjeldende);
  if (!v.anvendt.length) return v;
  const idx = entryIndex(op.entries);
  const ny = new Map(v.anvendt.flatMap((c) => (c.ny ? [[c.ny, idx.get(nokkel(c))] as const] : [])));
  const entries = v.state.entries.map((e) => {
    if (!ny.has(e)) return e;
    const naa = ny.get(e);
    const uten = withoutExempt(e);
    return naa?.exempt && naa.statusId === e.statusId ? { ...uten, exempt: true } : uten;
  });
  return { ...v, state: { ...v.state, entries } };
}

/**
 * Hvordan en vakt i planen med kladden kom dit (A-FKL-03): `forslag` når det
 * automatiske forslaget satte eller beholdt den (cellen er ikke endret etter
 * forslagets celleklokke, og dagen er i forslagets periode), `manuell` når
 * kladdcellen er endret for hånd etter forslaget eller kladden ikke har noe
 * forslag for dagen, `kladd` når forslaget er lagret uten celleklokke (så det
 * ikke kan avgjøres), og `plan` når vakten står i den operative planen uten
 * kladdcelle. `celle` er kladdcellen som er lagt over (`Kladdvisning.anvendt`).
 */
export type Vakteopphav = 'forslag' | 'manuell' | 'kladd' | 'plan';

export function vaktensOpphav(forslag: Kladdforslag | undefined, celle: Kladdcelle | undefined, dato: IsoDate): Vakteopphav {
  if (!celle) return 'plan';
  if (!forslag || dato < forslag.request.from || dato > forslag.request.to) return 'manuell';
  if (forslag.celleklokke === undefined || celle.revisjon === undefined) return 'kladd';
  return celle.revisjon > forslag.celleklokke ? 'manuell' : 'forslag';
}

/** Vaktene etter publisert dato blir kladd fra i dag. Passerte dager står i den operative planen. */
export function skillUtKladd(state: PlannerState, today: IsoDate): { op: PlannerState; kladd: Kladd | null } {
  const typer = vakttyper(state);
  const kandidater = state.entries.filter((e) => typer.has(e.statusId) && !erPublisert(state, e.date) && e.date >= today);
  if (!kandidater.length) return { op: state, kladd: null };
  const ids = new Set(kandidater.map((e) => e.id));
  const datoer = kandidater.map((e) => e.date).sort();
  return {
    op: { ...state, entries: state.entries.filter((e) => !ids.has(e.id)) },
    kladd: {
      fra: state.publishedThrough ? addDays(state.publishedThrough, 1) : datoer[0]!,
      til: datoer[datoer.length - 1]!,
      tillatPublisert: false,
      celler: kandidater.map((e) => ({ personId: e.personId, date: e.date, ny: e, erstatter: null })),
    },
  };
}

/** Bare registreringene skiller (mennesker, regler og publisering er de samme objektene). */
function bareRegistreringer(a: PlannerState, b: PlannerState): boolean {
  return (Object.keys(b) as (keyof PlannerState)[]).every((k) => k === 'entries' || a[k] === b[k]);
}

export interface Fordelt {
  op: PlannerState;
  kladd: Kladd | null;
}

/** Hvorfor en samlet endring ikke kan deles mellom kladden og den operative planen. */
export const DELT = {
  publisert: 'Endringen gjelder både publisert plan og kladden og kan ikke gjøres samlet. Endre den publiserte dagen for seg.',
  fortid: 'Endringen gjelder både en tidligere dag og kladden og kan ikke gjøres samlet. Endre den tidligere dagen for seg.',
  fritak: 'Vaktfritaket gjelder den publiserte planen og endres for seg, ikke sammen med kladden.',
} as const;

export interface Fordelingsvalg {
  /** Automatisk forslag: alle endringer fra i dag går i kladden. */
  alltidKladd?: boolean;
  gjeldende?: Gjeldende;
}

/**
 * Fordeler en vaktplanansvarligs endring mellom kladden og den operative
 * planen. `kladdvisning` er planen slik den ble vist (operativ + kladd), og
 * `neste` er den samme etter endringen.
 *
 * - En vakt (ny, endret eller fjernet) går i kladden når dagen ikke er
 *   publisert, når cellen alt er i kladden, eller i kladdens tidsrom når
 *   kladden tillater endringer i publisert plan. Kladden opprettes eller
 *   utvides til dagen.
 * - Alle andre statuser er operative: en status som erstatter en kladdvakt,
 *   gjelder med en gang og tar cellen ut av kladden.
 * - En vakt i publisert plan utenfor kladden endres operativt, uten egen
 *   bekreftelse: vaktplanansvarlig vet at publisert plan gjelder for alle.
 * - En passert dag endres alltid operativt (kladden endrer aldri fortiden).
 * - Et vaktfritak alene er alltid operativt og rører aldri kladden: det har
 *   sin egen revisjon, og kladden har aldri fritak (K-TIL-7). Det gis ikke på
 *   en registrering fra kladden, og ikke i samme endring som kladden (`DELT`).
 * - Én endring er atomisk og deles aldri lydløst: går en del i kladden, går
 *   hele i kladden, og en endring som også gjelder en passert dag eller en
 *   publisert dag kladden ikke har lov til å endre, avvises (`DELT`).
 * - En vakt i kladden som tas ut, og som la seg over en status med vaktvalg
 *   i den operative planen (Møte, #878), gir den statusen tilbake: cellen
 *   faller ut av kladden, for hånd og i et nytt forslag.
 */
export function fordelEndring(op: PlannerState, kladd: Kladd | null, kladdvisning: PlannerState, neste: PlannerState, today: IsoDate, { alltidKladd = false, gjeldende = sammeSomErstattet }: Fordelingsvalg = {}): Fordelt {
  const typer = vakttyper(op);
  const erVakt = (e?: CalendarEntry | null) => !!e && typer.has(e.statusId);
  const a = entryIndex(kladdvisning.entries);
  const b = entryIndex(neste.entries);
  const o = entryIndex(op.entries);
  const iPeriode = (d: IsoDate) => !!kladd && d >= kladd.fra && d <= kladd.til;
  const endringer = [...new Set([...a.keys(), ...b.keys()])].flatMap((k) => {
    const x = a.get(k);
    const y = b.get(k);
    if (likt(x, y)) return [];
    const c = (y ?? x)!;
    const ov = kladd?.celler.find((z) => nokkel(z) === k);
    const ovAnvendt = !!ov && c.date >= today && gjeldende(ov, o.get(k));
    if (bareFritak(x, y)) {
      // Fritaket står bare på den operative registreringen; en kladdcelle i konflikt står som den er.
      if (ovAnvendt) throw new DomainError(DELT.fritak);
      return [{ k, x, y, c, ov, ovAnvendt, egenKladd: false, fast: null, fritak: true }];
    }
    const vakt = erVakt(y) || (!y && erVakt(x));
    const kladdTillatt = ovAnvendt || !erPublisert(op, c.date) || (!!kladd?.tillatPublisert && iPeriode(c.date));
    const egenKladd = vakt && kladdTillatt;
    // En passert dag, og en publisert dag kladden ikke har lov til å endre, kan bare endres operativt.
    const fast = c.date < today ? ('fortid' as const) : !kladdTillatt ? ('publisert' as const) : null;
    return [{ k, x, y, c, ov, ovAnvendt, egenKladd, fast, fritak: false }];
  });
  if (!endringer.length && bareRegistreringer(op, neste)) return { op, kladd };
  const fremtid = endringer.filter((e) => e.c.date >= today && !e.fritak);
  const datoer = new Set(endringer.map((e) => e.c.date));

  /** Fordelingen når endringene fra i dag går i kladden (`iKladd`) eller er operative. Passerte dager er alltid operative. */
  const fordel = (iKladd: boolean): Fordelt => {
    const idSted = new Map(op.entries.map((e) => [e.id, nokkel(e)]));
    const celler = new Map((kladd?.celler ?? []).map((c) => [nokkel(c), c]));
    const opEndring = new Map<string, CalendarEntry | null>();
    let fra = kladd?.fra;
    let til = kladd?.til;
    for (const { k, x, y, c, ov, ovAnvendt, fritak } of endringer) {
      if (fritak) {
        if (iKladd) throw new DomainError(DELT.fritak);
        opEndring.set(k, y ?? null);
      } else if (iKladd && c.date >= today) {
        // En kladdcelle i konflikt bygger nå på det som står i den operative planen (konflikten er løst).
        const naa = o.get(k) ?? null;
        const erstatter = ovAnvendt ? ov!.erstatter : naa && withoutExempt(naa);
        let ny = y ? withoutExempt(y) : null;
        // En ID kan bare finnes én gang når kladden legges over.
        if (ny && idSted.has(ny.id) && idSted.get(ny.id) !== k) ny = { ...ny, id: newId('k') };
        // En vakt som tas ut av kladden, gir tilbake statusen med vaktvalg den la seg over (Møte, #878): cellen faller ut.
        const gjenoppretter = !ny && erVakt(x) && !!naa && hasDutyChoice(op, naa, today);
        if (sammeInnhold(ny, naa) || gjenoppretter) celler.delete(k);
        else
          celler.set(k, {
            personId: c.personId,
            date: c.date,
            ny,
            erstatter,
            ...(ov?.revisjon !== undefined ? { revisjon: ov.revisjon } : {}),
            ...(ovAnvendt && ov!.erstatterRevisjon !== undefined ? { erstatterRevisjon: ov!.erstatterRevisjon } : {}),
          });
        fra = minst(fra, c.date);
        til = maks(til, c.date);
      } else {
        opEndring.set(k, y ?? null);
        if (ov || c.date < today) celler.delete(k);
      }
    }
    const nyOp: PlannerState =
      !opEndring.size && bareRegistreringer(op, neste)
        ? op
        : {
            ...neste,
            ...(op.publishedThrough ? { publishedThrough: op.publishedThrough } : {}),
            entries: opEndring.size ? [...op.entries.filter((e) => !opEndring.has(nokkel(e))), ...[...opEndring.values()].filter((e): e is CalendarEntry => !!e)] : op.entries,
          };
    const liste = [...celler.values()];
    // Forslaget selv utvider kladden til perioden som er valgt; en manuell endring kan ikke utvide den hvor som helst.
    const hinder = kladd && !alltidKladd && fra && til ? utvidelseHinder(kladd, fra, til, today, op.publishedThrough) : null;
    if (hinder) throw new DomainError(hinder);
    const endretKladd = !kladd || liste.length !== kladd.celler.length || liste.some((c, i) => c !== kladd.celler[i]) || fra !== kladd.fra || til !== kladd.til;
    // En tom kladd forsvinner, unntatt med et forslag eller med lov til å endre den publiserte planen (som i databasen).
    const nyKladd: Kladd | null = !endretKladd ? kladd : liste.length || kladd?.forslag || kladd?.tillatPublisert ? { tillatPublisert: false, ...kladd, fra: fra!, til: til!, celler: liste } : null;
    return { op: nyOp, kladd: nyKladd };
  };

  // Én endring er atomisk: går en del av den i kladden, går hele (fra i dag) i kladden, så ingen del blir operativ for tidlig.
  // En del som bare kan endres operativt (passert dag, publisert dag uten tillatelse), deles aldri lydløst fra resten: da avvises endringen.
  const fast = endringer.find((e) => e.fast)?.fast;
  const iKladd = alltidKladd || fremtid.some((e) => e.egenKladd);
  if (iKladd && !alltidKladd && fast) throw new DomainError(DELT[fast]);
  let f = fordel(iKladd);
  // En endring som bare holder sammen med kladden (f.eks. ny Referent der kladden fjerner den forrige), blir en del av kladden.
  if (!iKladd && !fast && fremtid.length && transitionErrors(f.op, op, datoer, today).length) f = fordel(true);
  // Begge planlagene holder hver sin invariant.
  const feil = [...transitionErrors(f.op, op, datoer, today), ...transitionErrors(kladdTilstand(f.op, f.kladd, today, gjeldende).state, kladdvisning, datoer, today)];
  if (feil.length) throw new DomainError(`Endringen kan ikke lagres: ${[...new Set(feil)].join(' ')}`);
  return f;
}

/** Registreringen uten fritaket: kladden har aldri vaktfritak. */
function withoutExempt(e: CalendarEntry): CalendarEntry {
  if (!e.exempt) return e;
  const { exempt: _e, ...rest } = e;
  return rest;
}

// --- Publisering ---------------------------------------------------------------------------

export interface Publiseringscelle {
  personId: string;
  date: IsoDate;
  for: CalendarEntry | null;
  etter: CalendarEntry | null;
}

/** Siste publisering: det som trengs for en trygg tilbaketrekking innen 24 timer. */
export interface Publisering {
  /** Tidspunktet (ms), som serverens publiseringstidspunkt. */
  tid: number;
  forPublisertTil?: IsoDate;
  etterPublisertTil?: IsoDate;
  celler: Publiseringscelle[];
}

export const TILBAKETREKKING_MS = 24 * 60 * 60 * 1000;

export interface Udekket {
  date: IsoDate;
  status: StatusDefinition;
  antall: number;
}

export interface Publiseringsplan {
  /** Tidsrommet som publiseres (fra første upubliserte dag eller kladdens start, aldri før i dag). */
  fra: IsoDate;
  til: IsoDate;
  celler: Publiseringscelle[];
  /** Vakter i kladdens tidsrom før og etter. */
  antall: { for: number; etter: number };
  /** Hver lettere oppgave (som Referent, docs/personal.md §6.4) for seg: antall i kladdens tidsrom før og etter. */
  oppgaver: { status: StatusDefinition; for: number; etter: number }[];
  udekket: Udekket[];
  konflikter: Kladdcelle[];
  /** Kladdceller før i dag, som ikke publiseres. */
  utlopte: Kladdcelle[];
  /** Grunnlaget for det automatiske forslaget er endret: det må oppdateres før publisering. */
  foreldet: boolean;
  /** Kandidater som er blitt ugyldige (kvalifikasjon, arbeidsdag, to like vakter samme dag). */
  ugyldige: string[];
  /** Den operative planen etter publisering. */
  state: PlannerState;
}

/** Grunnlaget et automatisk forslag bygger på: den operative planen i forslagets tidsrom, og dagen det ble laget. */
export const forslagsgrunnlag = (op: PlannerState, request: AllocationRequest, today: IsoDate): string => `${today}|${proposalFingerprint(op, request, today)}`;

/** Det automatiske forslaget bygger på et annet grunnlag enn den operative planen i dag (avgjort på serveren når `foreldet` er satt). */
export function forslagForeldet(op: PlannerState, kladd: Kladd | null, today: IsoDate): boolean {
  const f = kladd?.forslag;
  if (!f) return false;
  if (f.foreldet !== undefined) return f.foreldet;
  return f.grunnlag !== undefined && forslagsgrunnlag(op, f.request, today) !== f.grunnlag;
}

export const FORELDET = 'Kalenderen er endret siden forslaget ble laget. Oppdater forslaget for en ny vurdering før publisering.';

/**
 * Hvorfor en manuell endring ikke kan utvide kladden til `fra`–`til`, eller
 * `null` (B19, OUSFAR). Med et automatisk forslag kan delen av kladden som
 * ikke har passert, være høyst like lang som et forslag (`MAX_PERIOD_DAYS`),
 * så forslaget alltid kan oppdateres samlet (`nyttForslagHinder`). Med lov til å endre publisert plan kan den
 * ikke utvides over publiserte dager den ikke gjaldt fra før, så tillatelsen
 * aldri gjelder dager den ikke er valgt for. Ellers kan kladden utvides som
 * før. Databasen kontrollerer det samme (`personal.etter_kladdendring`).
 */
export function utvidelseHinder(kladd: Pick<Kladd, 'fra' | 'til' | 'tillatPublisert' | 'forslag'>, fra: IsoDate, til: IsoDate, today: IsoDate, publishedThrough: IsoDate | undefined): string | null {
  if (fra === kladd.fra && til === kladd.til) return null;
  const start = fra < today ? today : fra;
  if (kladd.forslag && start <= til && diffDays(start, til) + 1 > MAX_PERIOD_DAYS)
    return `Kladden har et automatisk forslag, og da kan den delen som ikke har passert, være høyst ${MAX_PERIOD_DAYS} dager, så forslaget kan oppdateres samlet. Endringen ville gjort den ${formatDateNo(start)} til ${formatDateNo(til)}. Publiser eller avbryt forslaget først.`;
  if (kladd.tillatPublisert && publishedThrough) {
    const etter = maks(today, addDays(kladd.til, 1))!;
    const for_ = maks(today, fra)!;
    const forFoer = minst(publishedThrough, addDays(kladd.fra, -1))!;
    if ((til > kladd.til && etter <= minst(til, publishedThrough)!) || (fra < kladd.fra && for_ <= forFoer))
      return `Kladden har lov til å endre publisert plan ${formatDateNo(kladd.fra)} til ${formatDateNo(kladd.til)}. Endringen ville tatt med publiserte dager utenfor, som tillatelsen ikke er valgt for. Lag et nytt forslag for hele perioden, eller publiser kladden først.`;
  }
  return null;
}

/**
 * Hvorfor et nytt forslag ikke kan legges på kladden, eller `null` (B19,
 * OUSFAR): det må dekke hele kladden fra i dag, så hele kladden vurderes på
 * grunnlaget forslaget lagres med, og beholde tillatelsen til å endre
 * publisert plan, så tillatelsen aldri gjelder dager den ikke er valgt for.
 * Databasen kontrollerer det samme (`personal_lagre_forslag`).
 */
export function nyttForslagHinder(kladd: Pick<Kladd, 'fra' | 'til' | 'tillatPublisert'> | null, request: Pick<AllocationRequest, 'from' | 'to' | 'allowPublished'>, today: IsoDate): string | null {
  if (!kladd) return null;
  const start = kladd.fra < today ? today : kladd.fra;
  const fra = request.from < today ? today : request.from;
  if (start <= kladd.til && (fra > start || request.to < kladd.til))
    return `Kladden gjelder ${formatDateNo(start)} til ${formatDateNo(kladd.til)}. Et nytt forslag må dekke hele kladden fra i dag, så hele kladden vurderes på nytt. Velg en periode som dekker den, eller avbryt kladden først.`;
  if (kladd.tillatPublisert && !request.allowPublished)
    return 'Kladden har lov til å endre publisert plan. Tillat endringer i publisert plan også for det nye forslaget, eller avbryt kladden først.';
  return null;
}

/** Hva «Publiser forslag» vil gjøre, uten å gjøre det. */
export function publiseringsplan(op: PlannerState, kladd: Kladd, today: IsoDate, gjeldende: Gjeldende = sammeSomErstattet): Publiseringsplan {
  const v = kladdTilstand(op, kladd, today, gjeldende);
  const til = maks(op.publishedThrough, kladd.til)!;
  const forsteUpubliserte = op.publishedThrough ? addDays(op.publishedThrough, 1) : kladd.fra;
  const fra = maks(today, minst(kladd.fra, forsteUpubliserte))!;
  const statuses = statusIndex(op.rules);
  const navn = (id: string) => personById(op, id)?.name ?? 'Ukjent';
  const ugyldige = [
    ...v.anvendt.flatMap((c) => (c.ny ? entryProblems(v.state, c.ny, today).map((p) => `${statuses.get(c.ny!.statusId)?.name ?? 'Vakt'} ${c.date}, ${navn(c.personId)}: ${p.message}`) : [])),
    ...transitionErrors(v.state, op, v.anvendt.map((c) => c.date), today),
    // Kladden endrer publisert plan bare med uttrykkelig tillatelse (§5).
    ...(kladd.tillatPublisert ? [] : v.anvendt.filter((c) => erPublisert(op, c.date)).map((c) => `${navn(c.personId)} ${c.date} er i publisert plan, som kladden ikke har lov til å endre.`)),
  ];
  const udekket: Udekket[] = [];
  if (fra <= til)
    for (const d of eachDay(fra, til))
      for (const s of dayCoverage(v.state, d, today)) if (s.missing) udekket.push({ date: d, status: s.status, antall: s.missing });
  const iTidsrom = (s: PlannerState, ider: ReadonlySet<string>) => s.entries.filter((e) => ider.has(e.statusId) && e.date >= kladd.fra && e.date <= kladd.til).length;
  const vakter = new Set(allocatedTypes(op, 'duty').map((r) => r.statusId));
  return {
    fra,
    til,
    celler: v.anvendt.map((c) => ({ personId: c.personId, date: c.date, for: c.erstatter, etter: c.ny })),
    antall: { for: iTidsrom(op, vakter), etter: iTidsrom(v.state, vakter) },
    oppgaver: allocatedTypes(op, 'task').flatMap((r) => {
      const status = statuses.get(r.statusId);
      const ider = new Set([r.statusId]);
      return status ? [{ status, for: iTidsrom(op, ider), etter: iTidsrom(v.state, ider) }] : [];
    }),
    udekket,
    konflikter: v.konflikter,
    utlopte: v.utlopte,
    foreldet: forslagForeldet(op, kladd, today),
    ugyldige: [...new Set(ugyldige)],
    state: { ...v.state, publishedThrough: til },
  };
}

const flertall = (n: number, en: string, flere: string) => `${n} ${n === 1 ? en : flere}`;
export const konfliktTekst = (n: number): string =>
  `${flertall(n, 'vakt', 'vakter')} i kladden er i konflikt med endringer i kalenderen. Oppdater forslaget eller fjern konfliktene før publisering.`;

/** Antall udekkede plasser i en publiseringsplan (det brukeren bekrefter). */
export const antallUdekket = (plan: Pick<Publiseringsplan, 'udekket'>): number => plan.udekket.reduce((n, u) => n + u.antall, 0);

/** Kan publiseres nå: ingen konflikter, ingen ugyldige kandidater og ikke et foreldet forslag. */
export const publiserbar = (plan: Publiseringsplan): boolean => !plan.konflikter.length && !plan.ugyldige.length && !plan.foreldet;

/** «Publiser forslag»: godtar og publiserer kladden i én atomisk endring. Avviser et foreldet forslag, konflikter og ugyldige kandidater. */
export function publiser(op: PlannerState, kladd: Kladd, today: IsoDate, naa: number, gjeldende: Gjeldende = sammeSomErstattet): { op: PlannerState; publisering: Publisering; plan: Publiseringsplan } {
  const plan = publiseringsplan(op, kladd, today, gjeldende);
  if (plan.foreldet) throw new DomainError(FORELDET);
  if (plan.konflikter.length) throw new DomainError(konfliktTekst(plan.konflikter.length));
  if (plan.ugyldige.length) throw new DomainError(`Forslaget kan ikke publiseres: ${plan.ugyldige.join(' ')}`);
  return {
    op: plan.state,
    plan,
    publisering: { tid: naa, ...(op.publishedThrough ? { forPublisertTil: op.publishedThrough } : {}), etterPublisertTil: plan.til, celler: plan.celler },
  };
}

export const kanTrekkesTilbake = (p: Publisering | null, naa: number): p is Publisering => !!p && naa - p.tid < TILBAKETREKKING_MS;

/** Publiseringsgrensen etter en tilbaketrekking: aldri før i går, og aldri etter grensen publiseringen satte. */
export const publisertTilEtterTilbaketrekking = (forrige: IsoDate | undefined, etter: IsoDate | undefined, today: IsoDate): IsoDate | undefined =>
  minst(maks(forrige, addDays(today, -1)), etter);

/**
 * «Trekk tilbake siste publisering»: gjenoppretter den forrige operative
 * planen i cellene publiseringen endret, fra i dag (passerte vaktdager
 * skrives ikke om). Avvises i sin helhet når en av cellene er endret etter
 * publiseringen (årsaken etter rollen, `endretEtterPublisering`). Det
 * tilbaketrukne forslaget blir kladd igjen når det ikke finnes en annen
 * aktiv kladd.
 */
export function trekkTilbake(op: PlannerState, p: Publisering | null, kladd: Kladd | null, today: IsoDate, naa: number, role: Role): { op: PlannerState; kladd: Kladd | null } {
  if (!kanTrekkesTilbake(p, naa)) throw new DomainError(TILBAKETREKKING_FOR_SENT);
  const idx = entryIndex(op.entries);
  const aktuelle = p.celler.filter((c) => c.date >= today);
  const endret = aktuelle.filter((c) => !likt(idx.get(nokkel(c)) ?? undefined, c.etter ?? undefined) && !sammeInnholdMedFritak(idx.get(nokkel(c)), c.etter));
  if (endret.length) throw new DomainError(endretEtterPublisering(op, endret.map((c) => (c.etter ?? c.for)!), role));
  const bort = new Set(aktuelle.map(nokkel));
  const igjen = new Set(op.entries.filter((e) => !bort.has(nokkel(e))).map((e) => e.id));
  const tilbake = aktuelle.flatMap((c) => (c.for ? [igjen.has(c.for.id) ? { ...c.for, id: newId('s') } : c.for] : []));
  const publisertTil = publisertTilEtterTilbaketrekking(p.forPublisertTil, p.etterPublisertTil, today);
  const { publishedThrough: _p, ...uten } = op;
  const nyOp: PlannerState = { ...uten, ...(publisertTil ? { publishedThrough: publisertTil } : {}), entries: [...op.entries.filter((e) => !bort.has(nokkel(e))), ...tilbake] };
  const hindring = tilbaketrekkingHindring(op, nyOp, tilbake, aktuelle.map((c) => c.date), today);
  if (hindring.length) throw new DomainError(`Publiseringen kan ikke trekkes tilbake: ${hindring.slice(0, 3).join(' ')}${hindring.length > 3 ? ' …' : ''} Rett vaktene manuelt. Ingenting er endret.`);
  const celler = aktuelle.filter((c) => !sammeInnhold(c.for, c.etter)).map((c) => ({ personId: c.personId, date: c.date, ny: c.etter && withoutExempt(c.etter), erstatter: c.for && withoutExempt(c.for) }));
  const nyKladd: Kladd | null =
    kladd || !celler.length
      ? kladd
      : {
          fra: celler.reduce((m, c) => minst(m, c.date)!, celler[0]!.date),
          til: celler.reduce((m, c) => maks(m, c.date)!, celler[0]!.date),
          tillatPublisert: celler.some((c) => erPublisert(nyOp, c.date)),
          celler,
        };
  return { op: nyOp, kladd: nyKladd };
}

const sammeInnholdMedFritak = (a: CalendarEntry | null | undefined, b: CalendarEntry | null | undefined) => sammeInnhold(a, b) && !!a?.exempt === !!b?.exempt;

export const TILBAKETREKKING_FOR_SENT = 'Bare siste publisering kan trekkes tilbake, og bare de første 24 timene.';

/** Årsaken for roller uten myndighet over vaktfritak: uten antall, status eller dato (K-TIL-4/7). */
export const TILBAKETREKKING_ENDRET = 'Publiseringen kan ikke trekkes tilbake fordi kalenderen er endret etter publiseringen. Rett vaktene manuelt.';

/**
 * Årsaken når en vakt er endret etter publiseringen, også bare fritaket, uten
 * å si det (§8.4). Antallet, statusen og datoen nevnes bare for roller med
 * myndighet over vaktfritak; andre får den samme korte årsaken uansett hva som
 * er endret, så en endring av et skjermet fritak ikke kan knyttes til en celle.
 */
export function endretEtterPublisering(op: PlannerState, vakter: CalendarEntry[], role: Role): string {
  if (!seesExemptionDetails(role)) return TILBAKETREKKING_ENDRET;
  const statuses = statusIndex(op.rules);
  const hva = vakter.slice(0, 3).map((e) => `${statuses.get(e.statusId)?.name ?? 'vakt'} ${e.date}`);
  return `Publiseringen kan ikke trekkes tilbake fordi ${flertall(vakter.length, 'vakt', 'vakter')} er endret etter publiseringen (${hva.join(', ')}${vakter.length > 3 ? ' …' : ''}). Rett vaktene manuelt.`;
}

/**
 * Hele den gjenopprettede planen valideres samlet: de gjenopprettede vaktene
 * mot dagens regler og kvalifikasjoner, planens invarianter (f.eks. to like
 * vakter samme dag), og ingen vakt fra i dag etter den nye publiseringsgrensen
 * (en nyere tildeling etter publiseringen).
 */
function tilbaketrekkingHindring(op: PlannerState, nyOp: PlannerState, tilbake: CalendarEntry[], datoer: IsoDate[], today: IsoDate): string[] {
  const typer = vakttyper(nyOp);
  const statuses = statusIndex(nyOp.rules);
  const navn = (e: CalendarEntry) => `${statuses.get(e.statusId)?.name ?? 'Vakt'} ${e.date}, ${personById(nyOp, e.personId)?.name ?? 'ukjent'}`;
  const nyere = nyOp.entries.filter((e) => typer.has(e.statusId) && e.date >= today && !erPublisert(nyOp, e.date)).map((e) => `${navn(e)} er lagt inn etter publiseringen.`);
  const ugyldige = tilbake.flatMap((e) => entryProblems(nyOp, e, today).map((x) => `${navn(e)}: ${x.message}`));
  return [...new Set([...nyere, ...ugyldige, ...transitionErrors(nyOp, op, datoer, today)])];
}

/** Konfliktene som forkastes: kladdcellene tas ut, den operative planen står. */
export const utenKonflikter = (kladd: Kladd, konflikter: Kladdcelle[]): Kladd => {
  const bort = new Set(konflikter.map(nokkel));
  return { ...kladd, celler: kladd.celler.filter((c) => !bort.has(nokkel(c))) };
};

export interface Konfliktbeskrivelse {
  celle: Kladdcelle;
  person: string;
  /** Vakten i kladden som ikke lenger gjelder (eller som skulle fjernes). */
  vakt?: StatusDefinition;
  /** Det som står i den operative planen nå. */
  naa?: StatusDefinition;
}

export function beskrivKonflikt(op: PlannerState, c: Kladdcelle): Konfliktbeskrivelse {
  const s = statusIndex(op.rules);
  const naa = entryAt(op, c.personId, c.date);
  const vakt = c.ny ?? c.erstatter;
  return { celle: c, person: personById(op, c.personId)?.name ?? '', ...(vakt ? { vakt: s.get(vakt.statusId) } : {}), ...(naa ? { naa: s.get(naa.statusId) } : {}) };
}
