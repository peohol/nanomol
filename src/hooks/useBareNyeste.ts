import { useEffect, useMemo, useRef } from 'react'

/** Fra {@link useBareNyeste}: `start` før en henting, `forkast` når et nyere svar er tatt i bruk på annen måte. */
export interface BareNyeste {
  /** Kalles når en henting starter; det som returneres, sier om svaret på den ennå gjelder. */
  start: () => () => boolean
  /** Gjør alle hentinger som er i gang, utdaterte. */
  forkast: () => void
}

/**
 * Bare det nyeste svaret tas i bruk: en henting som startet før en nyere
 * henting (eller før `forkast`), gjelder ikke lenger når den kommer, og
 * ingenting gjelder etter at komponenten er borte (for eksempel ved
 * utlogging). Både svar og feil skal forkastes når de ikke gjelder, så et
 * eldre svar aldri overskriver et nyere. Har fast identitet.
 */
export function useBareNyeste(): BareNyeste {
  // Nummeret på det siste som ble bedt om.
  const siste = useRef(0)
  useEffect(
    () => () => {
      siste.current += 1
    },
    [],
  )
  return useMemo(
    () => ({
      start: () => {
        const denne = (siste.current += 1)
        return () => denne === siste.current
      },
      forkast: () => {
        siste.current += 1
      },
    }),
    [],
  )
}
