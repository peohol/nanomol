import { useCallback, useState } from 'react'
import { useBareNyeste } from './useBareNyeste'
import { useStatussjekk } from './useStatussjekk'

/**
 * Et svar fra databasen om kontoen `bruker`, hentet når appen åpnes og siden
 * i statusrunden (`useStatussjekk`: jevnlig, og når fanen blir synlig igjen,
 * høyst én gang i minuttet), så en endring slår gjennom uten ny innlogging. Et svar som feiler, endrer ingenting. Før det
 * første svaret, og for en annen konto til svaret for den kommer, gis
 * `ingen`. Samme svar gir samme verdi, så ingenting tegnes på nytt uten grunn.
 */
export function useKontoensSvar<T>(bruker: string, hent: () => Promise<T>, ingen: T): T {
  return useKontoensSvarMedSjekk(bruker, hent, ingen).verdi
}

/**
 * Som {@link useKontoensSvar}, med `sjekk` for å hente på nytt med en gang,
 * etter en endring den innloggede selv gjorde, og `sett` for å ta i bruk et
 * svar endringen alt ga tilbake. Begge har fast identitet. Bare det nyeste
 * tas i bruk: en henting som startet før en nyere henting eller før `sett`,
 * forkastes når den kommer, så et eldre svar aldri overskriver et nyere.
 * `kjent` sier om kontoen har fått et svar ennå, og `feilet` om den siste
 * hentingen feilet (da står det forrige svaret), så den som viser svaret kan
 * si at det ikke kunne sjekkes i stedet for at ingenting venter.
 */
export function useKontoensSvarMedSjekk<T>(
  bruker: string,
  hent: () => Promise<T>,
  ingen: T,
): { verdi: T; kjent: boolean; feilet: boolean; sjekk: () => void; sett: (verdi: T) => void } {
  const [svar, setSvar] = useState<{ bruker: string; verdi: T } | null>(null)
  // Kontoen den siste hentingen feilet for, så en feil for én konto ikke henger ved den neste.
  const [feiletFor, setFeiletFor] = useState<string | null>(null)
  const { start, forkast } = useBareNyeste()
  const ta = useCallback(
    (verdi: T) =>
      setSvar((forrige) =>
        forrige !== null && forrige.bruker === bruker && JSON.stringify(forrige.verdi) === JSON.stringify(verdi)
          ? forrige
          : { bruker, verdi },
      ),
    [bruker],
  )
  const sett = useCallback(
    (verdi: T) => {
      forkast()
      setFeiletFor(null)
      ta(verdi)
    },
    [ta, forkast],
  )
  // Løftet sier statusrunden når den neste kan spørre (`useStatussjekk.ts`).
  const spor = useCallback(() => {
    const gjelder = start()
    return hent().then(
      (verdi) => {
        if (!gjelder()) return
        setFeiletFor(null)
        ta(verdi)
      },
      () => {
        if (gjelder()) setFeiletFor(bruker)
      },
    )
  }, [hent, ta, bruker, start])
  useStatussjekk(spor)
  const sjekk = useCallback(() => void spor(), [spor])
  const kjent = svar !== null && svar.bruker === bruker
  return { verdi: kjent ? svar.verdi : ingen, kjent, feilet: feiletFor === bruker, sjekk, sett }
}
