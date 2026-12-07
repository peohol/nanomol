import { useEffect, useId } from 'react'
import { Button } from '../Button'
import { Ikon } from '../ikon/Ikon'
import { useFanetittel } from '../../hooks/useFanetittel'

/**
 * En adresse appen ikke kjenner. Siden sender ikke brukeren videre på egen
 * hånd, så adressen står og kan rettes.
 */
export function Ukjentside({ onTilForsiden }: { onTilForsiden: () => void }) {
  const tittelId = useId()
  useFanetittel('Siden finnes ikke')
  useEffect(() => {
    document.getElementById(tittelId)?.focus({ preventScroll: true })
  }, [tittelId])

  return (
    <section className="forside forside--ukjent" aria-labelledby={tittelId}>
      <h1 id={tittelId} className="forside__tittel" tabIndex={-1}>
        Siden finnes ikke
      </h1>
      <p className="forside__beskrivelse">Lenken kan være feil, eller siden kan være flyttet eller slettet.</p>
      <div>
        <Button variant="kant" icon={<Ikon navn="back" />} onClick={onTilForsiden}>
          Til forsiden
        </Button>
      </div>
    </section>
  )
}
