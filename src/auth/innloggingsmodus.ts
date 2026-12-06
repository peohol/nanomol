/**
 * Hvordan mennesker logger inn nå (`intern.innloggingsmodus`,
 * docs/innlogging.md), for innloggingssiden, førstegangsoppsettet,
 * kontopanelet og brukerlista.
 *
 * Modusen hentes én gang per sidevisning. Svarer ikke databasen, gjelder
 * `overgang`: da virker både kode og passord, så ingen stenges ute av en
 * nettfeil. Serveren avgjør uansett selv (kroken og Edge-funksjonene). Uten
 * oppkobling (som i komponenttestene) står den på `passord`.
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

let hentet: Promise<Innloggingsmodus> | null = null
/** Svaret, når det er kommet: da tegnes det med én gang, uten et tomt øyeblikk. */
let kjent: Innloggingsmodus | null = null

function modus(): Promise<Innloggingsmodus> {
  hentet ??= hentInnloggingsmodus().then(
    (m) => (kjent = m),
    () => {
      hentet = null
      return MODUS_VED_FEIL
    },
  )
  return hentet
}

/** Modusen, eller `null` til den er hentet. */
export function useInnloggingsmodus(): Innloggingsmodus | null {
  const [verdi, setVerdi] = useState<Innloggingsmodus | null>(() => (erKonfigurert() ? kjent : 'passord'))
  useEffect(() => {
    let gjelder = true
    void modus().then((m) => {
      if (gjelder) setVerdi(m)
    })
    return () => {
      gjelder = false
    }
  }, [])
  return verdi
}
