import type { Periodeoperasjon, Periodeplan, Periodevalg } from '@delt/personal/periodeplan.ts'

/**
 * Klientens inngang til periodeendringene (#862, felles kontrakt §2.4).
 * UNDER ARBEID: signaturen er kontrakten for del C og D.
 */

/** Utfallet av en lagring. `foreldet`: kalenderen er endret siden planen ble regnet; vis den nye planen, ingenting er lagret. */
export type Periodelagring =
  | { utfall: 'lagret' }
  | { utfall: 'foreldet'; plan: Periodeplan }
  | { utfall: 'avvist'; melding: string }

export interface Periodeendringer {
  /** Planen for operasjonen med valgene, regnet lokalt og synkront. Endrer ingenting. */
  forhandsvis: (op: Periodeoperasjon, valg?: Periodevalg) => Periodeplan
  /** Lagrer planen som én endring med ett steg i Angre/Gjør om. */
  lagre: (plan: Periodeplan) => Promise<Periodelagring>
}

export function usePeriodeendring(): Periodeendringer {
  throw new Error('usePeriodeendring: under arbeid (#862)')
}
