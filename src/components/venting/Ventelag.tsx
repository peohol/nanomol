import { useEffect, useRef, useSyncExternalStore } from 'react'
import { useForsinket } from '../../hooks/useForsinket'
import { VENT_FORSINKELSE_MS, Venteindikator } from './Venteindikator'
import { abonnerPaVentinger, aktiveVentinger, appenVenter, festLaget, gjeldendeTekst, sperrAppen, type Sperring } from './ventelag'

/**
 * Laget over hele appen mens en blokkerende operasjon pågår (`ventelag.ts`):
 * først usynlig, så det bare stanser trykk og taster, og etter
 * {@link VENT_FORSINKELSE_MS} med lett nedtoning og en sentrert indikator med
 * forklaringen under. Står én gang ytterst i appen (`main.tsx`).
 */
export function Ventelag() {
  const ventinger = useSyncExternalStore(abonnerPaVentinger, aktiveVentinger)
  const synlig = useForsinket(ventinger.length > 0, VENT_FORSINKELSE_MS)
  const tekst = gjeldendeTekst(ventinger)

  return (
    <dialog
      ref={festLaget}
      className="ventelag"
      data-synlig={synlig ? 'ja' : 'nei'}
      aria-label={tekst ?? 'Venter'}
      aria-busy="true"
      // Laget lukkes bare når arbeidet er over, ikke med Escape. Nettleseren
      // lar ikke `cancel` stanses to ganger på rad, så tasten tas før den.
      onKeyDown={(e) => {
        if (e.key === 'Escape') e.preventDefault()
      }}
      onCancel={(e) => e.preventDefault()}
      // Lukker nettleseren laget likevel, åpnes det igjen så lenge noe venter.
      onClose={(e) => {
        if (appenVenter()) e.currentTarget.showModal()
      }}
    >
      <div className="ventelag__innhold" role="status">
        {synlig && (
          <>
            <Venteindikator storrelse="stor" />
            {tekst && <p className="ventelag__tekst">{tekst}</p>}
          </>
        )}
      </div>
    </dialog>
  )
}

/**
 * Sperrer appen med ventelaget så lenge `aktiv` er sann, og slipper når den
 * blir usann eller komponenten forsvinner. Til operasjoner som alt har en
 * tilstand, som «lagrer»; ellers er `venterPa` enklere.
 */
export function useVentelag(aktiv: boolean, tekst?: string): void {
  const sperring = useRef<Sperring | null>(null)
  const sisteTekst = useRef(tekst)
  sisteTekst.current = tekst
  useEffect(() => {
    if (!aktiv) return
    const ny = sperrAppen(sisteTekst.current)
    sperring.current = ny
    return () => {
      ny.slipp()
      sperring.current = null
    }
  }, [aktiv])
  // En ny forklaring underveis bytter bare teksten; laget står.
  useEffect(() => sperring.current?.endreTekst(tekst), [tekst])
}
