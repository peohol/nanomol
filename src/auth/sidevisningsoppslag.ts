/**
 * Et oppslag innloggingssiden og kontoen gjør én gang per sidevisning, før
 * eller uten innlogging: innloggingsmodusen (`innloggingsmodus.ts`) og om
 * piloten med tilgangsnøkler står på (`tilgangsnokler.ts`).
 *
 * Svaret huskes til siden lastes på nytt. Svarer ikke databasen, spørres den
 * på nytt neste gang, og komponenten får verdien den har valgt for en feil.
 * Uten oppkobling (som i komponenttestene) gjelder verdien `utenOppkobling`.
 */
import { useEffect, useState } from 'react'
import { erKonfigurert } from './klient'

export interface Sidevisningsoppslag<T> {
  /** Verdien databasen ga, eller `null` når den ikke svarte. */
  les: () => Promise<T | null>
  /** Verdien, `vedFeil` når databasen ikke svarte, eller `null` til svaret er kommet. */
  useVerdi: (vedFeil: T | null) => T | null
}

export function sidevisningsoppslag<T>(hent: () => Promise<T>, utenOppkobling: T): Sidevisningsoppslag<T> {
  let hentet: Promise<T | null> | null = null
  /** Svaret, når det er kommet: da tegnes det med én gang, uten et tomt øyeblikk. */
  let kjent: T | null = null

  const les = (): Promise<T | null> => {
    hentet ??= hent().then(
      (verdi) => (kjent = verdi),
      () => {
        hentet = null
        return null
      },
    )
    return hentet
  }

  function useVerdi(vedFeil: T | null): T | null {
    const [verdi, setVerdi] = useState<T | null>(() => (erKonfigurert() ? kjent : utenOppkobling))
    useEffect(() => {
      if (!erKonfigurert()) return
      let gjelder = true
      void les().then((v) => {
        if (gjelder) setVerdi(v ?? vedFeil)
      })
      return () => {
        gjelder = false
      }
    }, [vedFeil])
    return verdi
  }

  return { les, useVerdi }
}
