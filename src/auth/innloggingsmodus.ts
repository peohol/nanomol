/**
 * Hvordan mennesker logger inn nå (`intern.innloggingsmodus`,
 * docs/innlogging.md), for innloggingssiden, førstegangsoppsettet,
 * kontopanelet og brukerlista.
 *
 * Modusen hentes én gang per sidevisning. Svarer ikke databasen, viser
 * innloggingssiden `overgang`: da virker både kode og passord, så ingen
 * stenges ute av en nettfeil. Det som endrer noe etter modusen, venter på
 * svaret (`useBekreftetInnloggingsmodus`). Serveren avgjør uansett selv
 * (kroken og Edge-funksjonene). Uten oppkobling (som i komponenttestene)
 * står den på `passord`.
 */
import { useEffect, useState } from 'react'
import { erInnloggingsmodus, type Innloggingsmodus } from '@delt/engangskode'
import { erKonfigurert, klient } from './klient'

export const MODUS_VED_FEIL: Innloggingsmodus = 'overgang'

/**
 * Hvordan mennesker logger inn nå. Kan leses uten innlogging, så
 * innloggingssiden vet hva den skal vise.
 */
export async function hentInnloggingsmodus(): Promise<Innloggingsmodus> {
  if (!erKonfigurert()) return 'passord'
  const { data, error } = await klient().rpc('innloggingsmodus')
  if (error) throw error
  if (!erInnloggingsmodus(data)) throw new Error(`Ukjent innloggingsmodus: ${String(data)}`)
  return data
}

let hentet: Promise<Innloggingsmodus | null> | null = null
/** Svaret fra databasen, når det er kommet: da tegnes det med én gang, uten et tomt øyeblikk. */
let kjent: Innloggingsmodus | null = null

/** Modusen databasen ga, eller `null` når den ikke svarte (da spørres den på nytt neste gang). */
function modus(): Promise<Innloggingsmodus | null> {
  hentet ??= hentInnloggingsmodus().then(
    (m) => (kjent = m),
    () => {
      hentet = null
      return null
    },
  )
  return hentet
}

function useModus(vedFeil: Innloggingsmodus | null): Innloggingsmodus | null {
  const [verdi, setVerdi] = useState<Innloggingsmodus | null>(() => (erKonfigurert() ? kjent : 'passord'))
  useEffect(() => {
    let gjelder = true
    void modus().then((m) => {
      if (gjelder) setVerdi(m ?? vedFeil)
    })
    return () => {
      gjelder = false
    }
  }, [vedFeil])
  return verdi
}

/**
 * Modusen for innloggingssiden, eller `null` til den er hentet. Svarer ikke
 * databasen, gjelder `overgang` (`MODUS_VED_FEIL`), så ingen stenges ute.
 */
export function useInnloggingsmodus(): Innloggingsmodus | null {
  return useModus(MODUS_VED_FEIL)
}

/**
 * Modusen slik databasen har bekreftet den, eller `null` til den er det.
 * For det som endrer noe etter modusen (førstegangsoppsettet,
 * brukeradministrasjonen og kontopanelet): de gjetter ikke når databasen
 * ikke svarer.
 */
export function useBekreftetInnloggingsmodus(): Innloggingsmodus | null {
  return useModus(null)
}
