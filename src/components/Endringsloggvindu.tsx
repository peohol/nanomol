import { useCallback, useEffect } from 'react'
import { useBevart } from '../oppdatering/Bevaring'
import { Endringslogg } from './Endringslogg'
import { lyttEtterEndringslogg } from './endringsloggvisning'
import { useEndringslogg } from './useEndringslogg'

/**
 * Endringsloggen som vindu over appen, for den innloggede (`useEndringslogg`).
 * Den har ingen knapp selv: den åpnes med `visEndringslogg`, fra valget
 * nederst i hovedmenyen (`useHovedmenyen`, Issue #867) eller på en bestemt
 * føring, som fra en utført oppgave eller et varsel.
 */
export function Endringsloggvindu() {
  const [apen, setApen] = useBevart('endringslogg', false)
  /** Føringen loggen åpnes på, når den ble åpnet fra en lenke. */
  const [versjon, setVersjon] = useBevart<string | null>('endringslogg/versjon', null)
  useEffect(
    () =>
      lyttEtterEndringslogg((ny) => {
        setVersjon(ny)
        setApen(true)
      }),
    [],
  )
  const lukk = useCallback(() => setApen(false), [])
  const logg = useEndringslogg()

  return <Endringslogg apen={apen} versjon={versjon} logg={logg} onLukk={lukk} />
}
