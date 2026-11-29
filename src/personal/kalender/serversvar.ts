/**
 * Et svar fra serveren som hentes på nytt når det det bygger på, endres
 * (`avhengigheter`), og ved «Prøv igjen». Det forrige svaret står mens et nytt
 * hentes, så visningen ikke blinker, og et svar på en eldre henting tas aldri
 * i bruk. Ingen polling.
 */
import { useCallback, useEffect, useRef, useState, type DependencyList } from 'react'
import { UVENTET_FEIL } from '../../auth/databasefeil'

export interface Serversvar<T> {
  svar: T | null
  feil: string | null
  henter: boolean
  provIgjen: () => void
}

/** `hent` er `null` når ingenting skal hentes (svaret blir da `null`). */
export function useServersvar<T>(hent: (() => Promise<T>) | null, avhengigheter: DependencyList): Serversvar<T> {
  const [tilstand, settTilstand] = useState<{ svar: T | null; feil: string | null; henter: boolean }>({ svar: null, feil: null, henter: !!hent })
  const [forsok, settForsok] = useState(0)
  const nr = useRef(0)
  const hentRef = useRef(hent)
  hentRef.current = hent
  useEffect(() => {
    const denne = ++nr.current
    const h = hentRef.current
    if (!h) {
      settTilstand({ svar: null, feil: null, henter: false })
      return
    }
    settTilstand((t) => ({ ...t, henter: true }))
    h().then(
      (svar) => denne === nr.current && settTilstand({ svar, feil: null, henter: false }),
      (e: unknown) => denne === nr.current && settTilstand((t) => ({ ...t, feil: e instanceof Error ? e.message : UVENTET_FEIL, henter: false })),
    )
    return () => {
      // En henting som ikke er ferdig når noe endres, tas ikke i bruk.
      if (denne === nr.current) nr.current++
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...avhengigheter, !!hent, forsok])
  const provIgjen = useCallback(() => settForsok((n) => n + 1), [])
  return { ...tilstand, provIgjen }
}
