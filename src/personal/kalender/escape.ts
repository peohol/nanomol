/**
 * Escape i kalenderen (#899, felles kontrakt #897 §3): ett trykk gjør én ting,
 * i denne rekkefølgen:
 *
 * 1. `drag`: avbryter en pågående draoperasjon (flyttingen med mus eller
 *    tastatur, periodegestene, zoom og panorering i tidslinjen).
 * 2. Lagene i lagstakken (`useEscapelag`: statusboblen, filtrene, menyene) og
 *    dialogvinduene, som lukkes av seg selv.
 * 3. `flervalg`: avslutter «Velg flere» og tømmer utvalget, som «Avslutt».
 * 4. `fullside`: går ut av fullsidevisningen (#902).
 * 5. Ellers siden selv (`useLukkMedEscape`): ett steg opp (docs/navigasjon.md).
 *
 * Den som handler, kaller `preventDefault()`, og lagstakken og siden ser bort
 * fra et trykk som alt er brukt. Lagstakken (`hooks/lagstakk.ts`) er uendret:
 * `drag` lytter i fangstfasen på vinduet, før alt annet; `flervalg` og
 * `fullside` lytter på dokumentet, etter elementene (en festet infoboble
 * lukkes først) og før vinduet, der lagstakken og siden lytter, og står over
 * så lenge et lag, et dialogvindu eller et felt har tasten
 * ({@link lagLiggerOver}, {@link skrivesIFelt}).
 *
 * Lytterne legges på når modulen lastes, så de alltid ligger foran lyttere
 * som legges på senere (forklaringene i `deler.tsx`, sidene).
 */
import { useEffect, useRef } from 'react'
import { lagLiggerOver, skrivesIFelt } from '../../hooks/useKeyboard'

export type Escapeniva = 'drag' | 'flervalg' | 'fullside'

/**
 * Hva Escape gjør på et nivå. Returnerer den `false`, var det ingenting å
 * gjøre likevel (draget var alt over), og trykket går videre.
 */
export type Escapehandling = () => boolean | void

interface Paamelding {
  niva: Escapeniva
  handling: Escapehandling
}

/** Nivåene i den rekkefølgen de får trykket; lagstakken ligger mellom `drag` og `flervalg`. */
const REKKEFOLGE: readonly Escapeniva[] = ['drag', 'flervalg', 'fullside']

const paameldte: Paamelding[] = []

/** Prøver nivåene i `nivaer` i rekkefølge, den sist påmeldte først på hvert nivå. Sant når noen handlet. */
function handle(nivaer: readonly Escapeniva[]): boolean {
  for (const niva of nivaer) {
    for (let i = paameldte.length - 1; i >= 0; i--) {
      const p = paameldte[i]!
      if (p.niva === niva && p.handling() !== false) return true
    }
  }
  return false
}

const erEscape = (e: KeyboardEvent) => e.key === 'Escape' && !e.defaultPrevented && !(e.ctrlKey || e.metaKey || e.altKey)

/** Før alt annet: et drag avbrytes, og ingen andre ser trykket. */
function forDrag(e: KeyboardEvent) {
  if (!erEscape(e) || !handle(['drag'])) return
  e.preventDefault()
  e.stopPropagation()
}

/** Etter elementene, før lagstakken og siden: flervalget og fullsidevisningen, når ingen lag eller felt har tasten. */
function etterLagene(e: KeyboardEvent) {
  if (!erEscape(e) || lagLiggerOver() || skrivesIFelt()) return
  if (handle(REKKEFOLGE.filter((n) => n !== 'drag'))) e.preventDefault()
}

if (typeof window !== 'undefined') {
  window.addEventListener('keydown', forDrag, true)
  document.addEventListener('keydown', etterLagene)
}

/**
 * Melder `handling` på nivået og gir en funksjon som melder den av. For
 * lyttere som ikke er React-tilstand (et drag i en `useEffect`).
 */
export function meldPaaEscape(niva: Escapeniva, handling: Escapehandling): () => void {
  const p: Paamelding = { niva, handling }
  paameldte.push(p)
  return () => {
    const i = paameldte.indexOf(p)
    if (i >= 0) paameldte.splice(i, 1)
  }
}

/** Escape gjør `handling` på nivået mens `aktiv` er sann. `handling` kan endres uten ny påmelding. */
export function useKalenderEscape(niva: Escapeniva, aktiv: boolean, handling: () => void): void {
  const siste = useRef(handling)
  useEffect(() => {
    siste.current = handling
  })
  useEffect(() => {
    if (!aktiv) return
    return meldPaaEscape(niva, () => siste.current())
  }, [niva, aktiv])
}

/** Bare for testene: nivåene som er påmeldt nå. */
export const paameldteNivaer = (): Escapeniva[] => paameldte.map((p) => p.niva)
