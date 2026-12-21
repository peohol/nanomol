import { useEffect, useRef } from 'react'
import type { Forlat, Skjemastatus } from '../components/ideer/useForlatvakt'
import { utlastingenErSluppet } from '../oppdatering/bevaring'

/**
 * Den felles vakten for skjemaer med endringer som ikke er lagret
 * (docs/navigasjon.md, «Ulagret arbeid»). Skjemaene melder seg på mens de
 * står, med statusen sin:
 *
 * - **Fanen lukkes eller lastes på nytt.** Har et påmeldt skjema endringer som
 *   ikke er lagret, eller lagrer det, spør nettleseren først (`beforeunload`).
 *   Lytteren står bare mens noe er påmeldt.
 * - **Nettleserens tilbake- og framknapp**, for et skjema som står på sin egen
 *   adresse, som et skjema i en arbeidsflate i en gruppe
 *   (`useNavigasjonsvakt`). Adressen er alt byttet når appen får vite om
 *   trykket, så `useRute` går tilbake dit brukeren sto, og spør vakten.
 *   Forkaster brukeren endringene, går appen dit trykket skulle; ellers står
 *   alt som før.
 */
interface Vakt {
  status: () => Skjemastatus
  /** Bare skjemaer som spør selv, kan stoppe nettleserens tilbake og fram. */
  forlat: Forlat | null
}

const vakter: Vakt[] = []

/**
 * For `useRute`: stopper byttet når et skjema har endringer som ikke er
 * lagret, og spør. `fortsett` gjør byttet når brukeren forkaster dem. Sant
 * når byttet er stoppet.
 */
export function stoppNavigasjon(fortsett: () => void): boolean {
  // Den sist meldte vakten som har noe å passe på, spør.
  const vakt = [...vakter].reverse().find((v) => v.forlat && v.status() !== 'uendret')
  if (!vakt?.forlat) return false
  vakt.forlat(fortsett)
  return true
}

/** Om et skjema som står, har endringer som ikke er lagret, eller lagrer. */
export function harUlagret(): boolean {
  return vakter.some((v) => {
    try {
      return v.status() !== 'uendret'
    } catch {
      // Et skjema som ikke lar seg lese, regnes som endret.
      return true
    }
  })
}

function vedUtlasting(hendelse: BeforeUnloadEvent): void {
  // Laster appen selv siden på nytt, har den tatt vare på det som er skrevet.
  if (utlastingenErSluppet() || !harUlagret()) return
  hendelse.preventDefault()
  // Eldre nettlesere spør bare når `returnValue` er satt.
  hendelse.returnValue = ''
}

function meldPa(vakt: Vakt): () => void {
  if (vakter.length === 0) window.addEventListener('beforeunload', vedUtlasting)
  vakter.push(vakt)
  return () => {
    const plass = vakter.indexOf(vakt)
    if (plass >= 0) vakter.splice(plass, 1)
    if (vakter.length === 0) window.removeEventListener('beforeunload', vedUtlasting)
  }
}

/**
 * Melder skjemaet på vakten mens det står. Statusen leses når den trengs, så
 * den er alltid den skjemaet sist ble tegnet med; den kan også være en
 * funksjon som regner den ut da, for et skjema som sammenligner med
 * utgangspunktet. Med `forlat` stopper vakten også nettleserens tilbake og
 * fram og lar skjemaet spørre.
 */
export function useSkjemavakt(status: Skjemastatus | (() => Skjemastatus), forlat: Forlat | null = null): void {
  const naa = useRef<Vakt>({ status: () => 'uendret', forlat })
  naa.current.status = typeof status === 'function' ? status : () => status
  naa.current.forlat = forlat
  useEffect(() => meldPa(naa.current), [])
}

/** Statusen til et skjema ut fra om det er endret, og om det lagrer nå. */
export const skjemastatus = (endret: boolean, lagrer = false): Skjemastatus => (lagrer ? 'lagrer' : endret ? 'ulagret' : 'uendret')

/** Om et utkast er endret fra utgangspunktet, for verdier som kan skrives som JSON (skjemaenes utkast). */
export const utkastEndret = (utkast: unknown, utgangspunkt: unknown): boolean => JSON.stringify(utkast) !== JSON.stringify(utgangspunkt)

/** Vakten for et skjema på sin egen adresse: også nettleserens tilbake og fram. */
export function useNavigasjonsvakt(status: Skjemastatus, forlat: Forlat): void {
  useSkjemavakt(status, forlat)
}
