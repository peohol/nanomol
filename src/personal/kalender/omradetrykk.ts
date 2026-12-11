/**
 * Områdevalg med langt trykk på berøringsskjerm (A-FLT-01, #672): i flervalg
 * med en valgt startcelle velger et trykk som holdes stille i
 * `OMRADETRYKK.holdMs` på en annen celle det samme rektangelet som
 * Shift+klikk, med de samme reglene (`Kalender.aapne`, `omrade`).
 *
 * Kalenderen merker roten med `data-omradetrykk` så lenge det gjelder; der
 * begynner flyttingen (`flytting/`) ikke et drag ved langt trykk med finger,
 * så ingen status flyttes av gesten. Et kort trykk er et vanlig klikk (velger
 * eller tar ut én celle), en bevegelse før tiden er rulling, og klikket
 * nettleseren sender etter det lange trykket, svelges. Sluttcellen får en
 * kort markering (`data-omrade-bekreftet`), uten dialog. Mus og penn bruker
 * Shift+klikk som før.
 *
 * Bare klikket etter gesten svelges: på den holdte cellen, ett, innen
 * `OMRADETRYKK.svelgMs`, og ikke etter en ny berøring, et klikk eller en tast
 * (et nytt, selvstendig trykk går alltid gjennom). Med to fingre nede, også
 * når den andre er utenfor kalenderen, avbrytes gesten, og ingen ny begynner
 * før alle fingrene er løftet.
 */
import { useEffect, useLayoutEffect, useRef, type RefObject } from 'react'
import { trykkbevegelse, type Punkt } from './flytting/peker'
import { panorererNa } from './panorering'

export const OMRADETRYKK = {
  /** Så lenge (ms) fingeren må ligge stille på sluttcellen. */
  holdMs: 500,
  /** Så lenge (ms) etter at fingeren er løftet kan klikket nettleseren sender på den holdte cellen, svelges. */
  svelgMs: 400,
  /** Så lenge (ms) sluttcellen er markert etter valget. */
  bekreftMs: 700,
} as const

/** Cellene i rutenettet som vises (samme som piltastene og Shift+klikk). */
const CELLE = '[data-rad][data-kol][data-mal-person][data-mal-dato]'

/**
 * Lytter etter lange trykk med finger på cellene under `rot` mens `aktiv`, og
 * kaller `velg` med sluttcellen. `velg` kan endres uten at lytterne byttes.
 */
export function useOmradetrykk(rot: RefObject<HTMLElement | null>, aktiv: boolean, velg: (celle: HTMLElement) => void) {
  const siste = useRef(velg)
  useLayoutEffect(() => {
    siste.current = velg
  })
  useEffect(() => {
    const el = rot.current
    if (!aktiv || !el) return
    let trykk: { id: number; start: Punkt; celle: HTMLElement; timer: number } | null = null
    /** Fingrene som er nede nå, også utenfor kalenderen: med mer enn én er det ingen områdegest. */
    const fingre = new Set<number>()
    /** Fingeren som har fullført et langt trykk og ennå ikke er løftet, og cellen den holdt. */
    let holdt: { id: number; celle: HTMLElement } | null = null
    /** Klikket nettleseren kan sende etter den fullførte gesten: bare på den cellen, bare ett, og bare til neste handling. */
    let svelg: { celle: HTMLElement; til: number } | null = null
    const markeringer = new Set<number>()

    const stopp = () => {
      if (trykk) clearTimeout(trykk.timer)
      trykk = null
    }
    const nullstill = () => {
      stopp()
      fingre.clear()
      holdt = null
      svelg = null
    }
    const marker = (celle: HTMLElement) => {
      celle.setAttribute('data-omrade-bekreftet', '')
      const t = window.setTimeout(() => {
        markeringer.delete(t)
        celle.removeAttribute('data-omrade-bekreftet')
      }, OMRADETRYKK.bekreftMs)
      markeringer.add(t)
    }
    const fullfort = () => {
      const t = trykk
      trykk = null
      if (!t) return
      holdt = { id: t.id, celle: t.celle }
      navigator.vibrate?.(12)
      siste.current(t.celle)
      marker(t.celle)
    }
    // På vinduet, så også en finger utenfor kalenderen telles. En ny handling betyr at et klikk etter gesten ikke kommer.
    const ned = (e: PointerEvent) => {
      svelg = null
      // Med håndverktøyet (mellomrom holdt, #899) panorerer trykket og velger ingenting.
      if (e.pointerType !== 'touch' || panorererNa()) return stopp()
      fingre.add(e.pointerId)
      // En finger til avbryter gesten, og ingen av fingrene begynner en ny før alle er løftet.
      if (fingre.size > 1) return stopp()
      const celle = (e.target as Element | null)?.closest?.<HTMLElement>(CELLE)
      if (!celle || !el.contains(celle)) return
      trykk = { id: e.pointerId, start: { x: e.clientX, y: e.clientY }, celle, timer: window.setTimeout(fullfort, OMRADETRYKK.holdMs) }
    }
    const beveg = (e: PointerEvent) => {
      if (trykk?.id === e.pointerId && trykkbevegelse(trykk.start, { x: e.clientX, y: e.clientY }, true) === 'rull') stopp()
    }
    /**
     * Fingeren er løftet: før tiden er det et vanlig trykk, som går videre som klikk; etter den svelges klikket
     * nettleseren kan sende på den holdte cellen. Avbrutt berøring sender ikke klikk, så da svelges ingenting.
     */
    const slutt = (e: PointerEvent) => {
      fingre.delete(e.pointerId)
      if (trykk?.id === e.pointerId) stopp()
      if (holdt?.id !== e.pointerId) return
      if (e.type === 'pointerup') svelg = { celle: holdt.celle, til: performance.now() + OMRADETRYKK.svelgMs }
      holdt = null
    }
    const klikk = (e: MouseEvent) => {
      const s = svelg
      svelg = null
      if (!s || performance.now() >= s.til || !s.celle.contains(e.target as Node)) return
      e.preventDefault()
      e.stopPropagation()
    }
    const tast = () => {
      svelg = null
    }
    // Ingen meny eller tekstmarkering fra nettleseren under trykket.
    const meny = (e: Event) => {
      if (trykk || holdt) e.preventDefault()
    }
    window.addEventListener('pointerdown', ned, true)
    window.addEventListener('pointermove', beveg)
    window.addEventListener('pointerup', slutt)
    window.addEventListener('pointercancel', slutt)
    window.addEventListener('blur', nullstill)
    window.addEventListener('click', klikk, true)
    window.addEventListener('keydown', tast, true)
    el.addEventListener('contextmenu', meny)
    return () => {
      nullstill()
      for (const t of markeringer) clearTimeout(t)
      el.querySelectorAll('[data-omrade-bekreftet]').forEach((c) => c.removeAttribute('data-omrade-bekreftet'))
      window.removeEventListener('pointerdown', ned, true)
      window.removeEventListener('pointermove', beveg)
      window.removeEventListener('pointerup', slutt)
      window.removeEventListener('pointercancel', slutt)
      window.removeEventListener('blur', nullstill)
      window.removeEventListener('click', klikk, true)
      window.removeEventListener('keydown', tast, true)
      el.removeEventListener('contextmenu', meny)
    }
  }, [rot, aktiv])
}
