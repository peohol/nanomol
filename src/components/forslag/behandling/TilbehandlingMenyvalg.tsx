import { useEffect, useState } from 'react'
import { useRettigheter } from '../../../auth/rettigheter'
import { forslagsadresse } from '../../../domain/rute'
import { hentForslagsantall, ventende } from '../../../forslag/behandling'
import { Menyvalg } from '../../toppmeny/Nedtrekksmeny'

/**
 * «Til behandling» i kontomenyen, med tallet på forslag som venter: de ingen
 * har tatt, og dem den innloggede behandler. Bare for dem som behandler
 * forslag. Tallet hentes på nytt hver gang `apning` endres, det vil si hver
 * gang menyen åpnes, siden menyen står i dokumentet også når den er lukket.
 *
 * Står for seg, så kontomenyen ikke drar arbeidskøen og forslagssiden inn i
 * det som lastes ved oppstart (`src/sidekode.ts`).
 */
export function TilbehandlingMenyvalg({ onGaa, apning = 0 }: { onGaa: () => void; apning?: number }) {
  const behandler = useRettigheter().behandlerForslag
  const [antall, setAntall] = useState<number | null>(null)
  useEffect(() => {
    if (!behandler) return
    let gjelder = true
    hentForslagsantall()
      .then((a) => gjelder && setAntall(ventende(a)))
      .catch(() => gjelder && setAntall(null))
    return () => {
      gjelder = false
    }
  }, [behandler, apning])
  if (!behandler) return null
  return (
    <li>
      <Menyvalg
        ikon="oppgaver"
        tekst="Til behandling"
        forklaring={antall ? (antall === 1 ? 'Ett forslag venter' : `${antall} forslag venter`) : undefined}
        onClick={() => {
          onGaa()
          window.location.hash = forslagsadresse(undefined, 'behandling')
        }}
      />
    </li>
  )
}
