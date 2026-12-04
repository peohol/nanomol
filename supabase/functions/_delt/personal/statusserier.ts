import type { Gjentakelse } from './gjentakelse.ts';
import type { IsoDate, RuleSet, TimeRange } from './types.ts';

/**
 * Gjentakende medarbeiderstatuser (docs/personal-aktiviteter.md §2.3 og
 * §9.4). Forekomstene er vanlige registreringer i kalenderen med `series`;
 * serien selv har regelen, og unntakene sier hvilke datoer som er tatt ut
 * eller endret. Serveren (`personal_lagre_statusserie`,
 * `personal_endre_statusserie`) avgjør alt på nytt.
 */

/**
 * Hvor langt frem forekomstene skrives: til og med i dag + så mange dager
 * (`personal.seriehorisont` i SQL, holdt lik av en prøve). Fordelingen
 * planlegger aldri lenger frem, så en serie aldri er usynlig for den (§9.4).
 */
export const SERIEHORISONT_DAGER = 366;

export type Serieunntaksart = 'utelatt' | 'slettet' | 'endret' | 'hoppet_over';

export interface Serieunntak {
  dato: IsoDate;
  art: Serieunntaksart;
  /** Hvorfor datoen ble hoppet over eller utelatt, når det er kjent. */
  grunn?: string;
}

export interface Statusserie {
  id: string;
  /** Stabil gjennom oppdelinger («Denne og alle fremtidige»). */
  rot: string;
  medarbeider: string;
  status: string;
  tid?: TimeRange;
  merknad?: string;
  start: IsoDate;
  /** Siste dato serien gjelder etter en oppdeling eller sletting fra en dato. */
  til?: IsoDate;
  regel: Gjentakelse;
  revisjon: number;
  unntak: Serieunntak[];
}

/** En dato serien ikke kan få, med årsaken (svaret fra serveren før datoene er valgt bort). */
export interface Seriekonflikt {
  dato: IsoDate;
  grunn: string;
}

/**
 * Om statusen kan gjentas (§2.3): aktiv, ikke en bemannet oppgave (ingen
 * bemanning i oppsettet, ikke «én per dag» og ikke fremhevet). Som
 * `personal.kan_gjentas` på serveren.
 */
export function kanGjentas(rules: RuleSet, statusId: string): boolean {
  const def = rules.statuses.find((s) => s.id === statusId);
  if (!def || !def.active || def.uniquePerDay || def.highlighted) return false;
  return !rules.staffing.some((s) => s.statusId === statusId);
}

export const SERIEMELDING = {
  start: 'En gjentakelse kan bare begynne i dag eller senere.',
  bemannet: 'Vakter og andre bemannede oppgaver kan ikke gjentas.',
  fra: 'Endringen kan bare gjelde fra i dag.',
} as const;
