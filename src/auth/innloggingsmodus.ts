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
import { erInnloggingsmodus, type Innloggingsmodus } from '@delt/engangskode'
import { erKonfigurert, klient } from './klient'
import { sidevisningsoppslag } from './sidevisningsoppslag'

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

const oppslag = sidevisningsoppslag(hentInnloggingsmodus, 'passord')

/**
 * Modusen for innloggingssiden, eller `null` til den er hentet. Svarer ikke
 * databasen, gjelder `overgang` (`MODUS_VED_FEIL`), så ingen stenges ute.
 */
export function useInnloggingsmodus(): Innloggingsmodus | null {
  return oppslag.useVerdi(MODUS_VED_FEIL)
}

/**
 * Modusen slik databasen har bekreftet den, eller `null` til den er det.
 * For det som endrer noe etter modusen (førstegangsoppsettet,
 * brukeradministrasjonen og kontopanelet): de gjetter ikke når databasen
 * ikke svarer.
 */
export function useBekreftetInnloggingsmodus(): Innloggingsmodus | null {
  return oppslag.useVerdi(null)
}
