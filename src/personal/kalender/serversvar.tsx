/**
 * Et svar fra serveren som bygger på kalenderen (vurderingen og
 * vaktbelastningen, P4d): hentet for én forespørsel (`nokkel`) og på nytt når
 * det kalenderen bygger på, endres (registreringene, kladden, dagen i dag og
 * `endringsklokke`, også for det som ikke er hentet), og ved «Prøv igjen».
 * Ingen polling.
 *
 * Et svar vises bare for forespørselen det ble hentet for: ved et nytt
 * tidsrom eller en ny plass vises ingenting til det nye svaret er kommet. For
 * den samme forespørselen står det forrige svaret, merket som gammelt, mens
 * et nytt hentes og når hentingen feiler (`Svarstatus`). Et svar på en eldre
 * henting tas aldri i bruk. Avviser serveren tilgangen (401, 403, 404), fjernes
 * svaret, og rollen bekreftes på nytt (`bekreftTilgang`). Kalenderen er en ny
 * for hver rolle (`Kalenderdata`), så et svar følger aldri med til en annen.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { UVENTET_FEIL } from '../../auth/databasefeil'
import { FinnesIkke } from '../grunnlag'
import { useKalender } from './Kalenderdata'
import { AvvistTilgang } from './kladd'
import { useKladd } from './Kladdlag'

export interface Serversvar<T> {
  /** Svaret for forespørselen nå, eller `null`. */
  svar: T | null
  /** Svaret er fra før den siste endringen: et nytt hentes, eller hentingen feilet. */
  gammelt: boolean
  feil: string | null
  henter: boolean
  provIgjen: () => void
}

interface Tilstand<T> {
  svar: T | null
  /** Forespørselen svaret gjelder. */
  for: string | null
  feil: string | null
  henter: boolean
}

/** `nokkel` er forespørselen (det `hent` bygger på), eller `null` når ingenting skal hentes. */
export function useServersvar<T>(nokkel: string | null, hent: () => Promise<T>): Serversvar<T> {
  const { state, today, endringsklokke, bekreftTilgang } = useKalender()
  const revisjon = useKladd().kladd?.revisjon
  const [tilstand, settTilstand] = useState<Tilstand<T>>({ svar: null, for: null, feil: null, henter: nokkel !== null })
  const [forsok, settForsok] = useState(0)
  const nr = useRef(0)
  const hentRef = useRef(hent)
  hentRef.current = hent
  const bekreftRef = useRef(bekreftTilgang)
  bekreftRef.current = bekreftTilgang
  useEffect(() => {
    const denne = ++nr.current
    if (nokkel === null) {
      settTilstand({ svar: null, for: null, feil: null, henter: false })
      return
    }
    settTilstand((t) => ({ ...t, feil: null, henter: true }))
    hentRef.current().then(
      (svar) => denne === nr.current && settTilstand({ svar, for: nokkel, feil: null, henter: false }),
      (e: unknown) => {
        if (denne !== nr.current) return
        const avvist = e instanceof FinnesIkke || e instanceof AvvistTilgang
        const feil = e instanceof FinnesIkke ? 'Du har ikke lenger tilgang til dette.' : e instanceof Error ? e.message : UVENTET_FEIL
        settTilstand((t) => (avvist ? { svar: null, for: null, feil, henter: false } : { ...t, feil, henter: false }))
        if (avvist) bekreftRef.current()
      },
    )
    return () => {
      // En henting som ikke er ferdig når noe endres, tas ikke i bruk.
      if (denne === nr.current) nr.current++
    }
  }, [nokkel, state.entries, today, endringsklokke, revisjon, forsok])
  const provIgjen = useCallback(() => settForsok((n) => n + 1), [])
  const svar = tilstand.for !== null && tilstand.for === nokkel ? tilstand.svar : null
  return { svar, gammelt: svar !== null && (tilstand.henter || tilstand.feil !== null), feil: tilstand.feil, henter: tilstand.henter, provIgjen }
}

/** Merket over et gammelt svar: det hentes på nytt, eller er ikke bekreftet etter den siste endringen. */
export function Svarstatus({ s, hva }: { s: Serversvar<unknown>; hva: string }) {
  if (!s.gammelt) return null
  return (
    <p className="vaktfordeling__gammelt" role="status">
      {s.henter ? `Oppdaterer ${hva} …` : `${hva[0]!.toUpperCase()}${hva.slice(1)} under er fra før den siste endringen og ikke bekreftet.`}
    </p>
  )
}
