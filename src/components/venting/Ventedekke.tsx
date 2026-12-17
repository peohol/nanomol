import type { ReactNode } from 'react'
import { useForsinket } from '../../hooks/useForsinket'
import { VENT_FORSINKELSE_MS, Venteindikator } from './Venteindikator'

/**
 * Innhold som står mens en ny versjon av det hentes, som en annen uke eller en
 * fagside i en annen modus (`docs/venteindikator.md`, #1018). Det som står, er
 * det forrige: det tones ned med en gang, så trykket synes, og etter
 * {@link VENT_FORSINKELSE_MS} legges venteindikatoren over det, så ingen tror
 * at det nedtonede er svaret. Resten av siden kan brukes som før.
 *
 * Innholdet merkes `aria-busy` (sant eller usant, som før), så skjermleseren
 * ikke leser det forrige som nytt. Forklaringen står derfor utenfor, i et eget
 * statusområde som bare finnes mens det hentes (som `Ventefelt`), og leses
 * bare av skjermlesere: det synlige er det nedtonede innholdet og figuren.
 *
 * `indikator={false}` toner bare ned, til der innholdet ennå ikke er hentet
 * første gang og delene viser sine egne `Ventefelt`.
 */
export function Ventedekke({
  henter,
  tekst,
  indikator = true,
  className,
  children,
}: {
  henter: boolean
  /** Kort og konkret, med verb og «…», som «Henter uka …». */
  tekst: string
  indikator?: boolean
  /** Klassen til innholdet, som før det fikk dekket. */
  className?: string
  children: ReactNode
}) {
  const synlig = useForsinket(henter && indikator, VENT_FORSINKELSE_MS)
  return (
    <div className="ventedekke" data-henter={henter || undefined} data-synlig={synlig || undefined}>
      <div className={className ? `ventedekke__innhold ${className}` : 'ventedekke__innhold'} aria-busy={henter}>
        {children}
      </div>
      {henter && indikator && (
        <div className="ventedekke__lag" role="status">
          {synlig && (
            <div className="ventedekke__flate">
              <Venteindikator />
              <span className="kun-skjermleser">{tekst}</span>
            </div>
          )}
        </div>
      )}
    </div>
  )
}
