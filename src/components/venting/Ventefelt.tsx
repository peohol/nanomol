import { useForsinket } from '../../hooks/useForsinket'
import { VENT_FORSINKELSE_MS, Venteindikator, type Ventestorrelse } from './Venteindikator'

/**
 * Plassen til noe som lastes, når bare den delen av siden venter: en liten
 * venteindikator med en kort forklaring under, som «Henter preparatene …».
 * Resten av appen kan brukes som før (`docs/venteindikator.md`).
 *
 * Indikatoren og teksten kommer først etter {@link VENT_FORSINKELSE_MS}, så
 * det som hentes raskt, ikke blinker. Feltet er et statusområde, og teksten
 * leses opp når den kommer. (Det merkes ikke `aria-busy`: da ville
 * skjermleseren holdt opplesningen tilbake til feltet var borte.) Feltet forsvinner når
 * den som viser det, slutter å vise det, også ved feil.
 *
 * `storrelse="tekst"` legger indikatoren på linje foran teksten, til smale
 * plasser og rader; `stor` står midt på en flate som fyller vinduet.
 */
export function Ventefelt({
  tekst,
  storrelse = 'lokal',
  className,
}: {
  tekst?: string
  storrelse?: Ventestorrelse
  className?: string
}) {
  const synlig = useForsinket(true, VENT_FORSINKELSE_MS)
  return (
    <div
      className={className ? `ventefelt ${className}` : 'ventefelt'}
      data-storrelse={storrelse}
      role="status"
    >
      {synlig && (
        <>
          <Venteindikator storrelse={storrelse} />
          {tekst && <span className="ventefelt__tekst">{tekst}</span>}
        </>
      )}
    </div>
  )
}
