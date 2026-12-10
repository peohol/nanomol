import type { Periodegjentakelse } from './fravaersperioder.ts';
import type { CoverageEffect } from './rules.ts';
import type { IsoDate, TimeRange } from './types.ts';

/**
 * Én felles planlegging av periodeendringer (#860 del B, #862, felles
 * kontrakt §2): opprette, flytte, endre start/slutt og fjerne en periode av
 * en hvilken som helst status, fra statusboblen, dra, håndtak og markering.
 * Planen er ren og den samme i forhåndsvisningen og i kontrollen før
 * lagring; serveren (`personal_endre_perioder`) er fasit.
 *
 * UNDER ARBEID: typene er kontrakten for del C og D; planfunksjonen kommer.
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

export type Periodeoperasjon =
  | { art: 'sett'; medarbeider: string; status: string; fra: IsoDate; til?: IsoDate; tid?: TimeRange | null; merknad?: string | null; gjentas?: Periodegjentakelse }
  /** `dagspenn`: antall viste dager når fridager er skjult (C1). */
  | { art: 'flytt'; periode: Periodereferanse; nyFra: IsoDate; dagspenn?: number }
  | { art: 'kanter'; periode: Periodereferanse; fra: IsoDate; til: IsoDate }
  | { art: 'fjern'; periode: Periodereferanse; fra?: IsoDate; til?: IsoDate };

/** Brukerens valg i konsekvensdialogen. Uten et valg som trengs, lagres ingenting. */
export interface Periodevalg {
  /** Egne andre statuser i tidsrommet: erstatt dem, eller behold dem som unntak. */
  andre?: 'erstatt' | 'behold';
  /** Andres vakter: bekreft overtakelsen, eller behold dem som unntak. */
  overtakelse?: 'bekreft' | 'behold';
  /** Ulike klokkeslett samme dato: behold det som står, eller bruk det nye. */
  tid?: 'eksisterende' | 'ny';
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

/** Nyttelasten til `personal_endre_perioder`, med revisjonene planen bygger på. Tolkes bare av B. */
export interface Periodeendring {
  operasjon: Periodeoperasjon;
  /** Utfylles av planfunksjonen (B). */
  [felt: string]: unknown;
}

export interface Periodeplan {
  operasjon: Periodeoperasjon;
  valg: Periodevalg;
  /** De eksakte nye datoene (uten `til`: ubestemt tid) og antall dager. */
  resultat: { fra: IsoDate; til?: IsoDate; dager: number };
  /** Like statuser som slås sammen med perioden (fremheves, ingen dialog). */
  sammenslaas: Periodereferanse[];
  /** Egne andre statuser som overlapper (valget `andre`). */
  andre: Periodeandre[];
  /** Andres vakter som tas over (valget `overtakelse`). */
  overtakelser: Periodeovertakelse[];
  /** Udekkede plasser som fylles, uten dialog. */
  fylles: { dato: IsoDate; status: string }[];
  /** Nye udekkede plasser (kildedager ved flytting, Vakt 2 som faller bort …). */
  udekket: CoverageEffect[];
  /** Per medarbeider og vakttype. */
  netto: Periodenetto[];
  tidskonflikter: { dato: IsoDate; eksisterende: TimeRange; ny: TimeRange }[];
  /** Det som ikke kan gjøres: tom når planen kan lagres. */
  sperret: Periodesperre[];
  /** Valgene brukeren må ta før lagring; tom (og `sperret` tom) = lagres direkte. */
  trengerValg: ('andre' | 'overtakelse' | 'tid')[];
  endring: Periodeendring;
}
