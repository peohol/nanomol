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
 */
import { useEffect, useLayoutEffect, useRef, type RefObject } from 'react'
import { trykkbevegelse, type Punkt } from './flytting/peker'

export const OMRADETRYKK = {
  /** Så lenge (ms) fingeren må ligge stille på sluttcellen. */
  holdMs: 500,
  /** Så lenge (ms) etter at fingeren er løftet svelges klikket nettleseren sender. */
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
    /** Fingeren som har fullført et langt trykk og ennå ikke er løftet. */
    let holdt: number | null = null
    let svelgTil = 0
    const markeringer = new Set<number>()

    const stopp = () => {
      if (trykk) clearTimeout(trykk.timer)
      trykk = null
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
      holdt = t.id
      navigator.vibrate?.(12)
      siste.current(t.celle)
      marker(t.celle)
    }
    const ned = (e: PointerEvent) => {
      // En ny finger avbryter et trykk som pågår.
      stopp()
      if (e.pointerType !== 'touch') return
      const celle = (e.target as Element | null)?.closest?.<HTMLElement>(CELLE)
      if (!celle || !el.contains(celle)) return
      trykk = { id: e.pointerId, start: { x: e.clientX, y: e.clientY }, celle, timer: window.setTimeout(fullfort, OMRADETRYKK.holdMs) }
    }
    const beveg = (e: PointerEvent) => {
      if (trykk?.id === e.pointerId && trykkbevegelse(trykk.start, { x: e.clientX, y: e.clientY }, true) === 'rull') stopp()
    }
    /** Fingeren er løftet eller berøringen avbrutt: før tiden er det et vanlig trykk, etter den svelges klikket. */
    const slutt = (e: PointerEvent) => {
      if (trykk?.id === e.pointerId) stopp()
      if (holdt !== e.pointerId) return
      holdt = null
      svelgTil = performance.now() + OMRADETRYKK.svelgMs
    }
    const klikk = (e: MouseEvent) => {
      if (performance.now() >= svelgTil || !el.contains(e.target as Node)) return
      e.preventDefault()
      e.stopPropagation()
      svelgTil = 0
    }
    // Ingen meny eller tekstmarkering fra nettleseren under trykket.
    const meny = (e: Event) => {
      if (trykk || holdt !== null) e.preventDefault()
    }
    el.addEventListener('pointerdown', ned)
    window.addEventListener('pointermove', beveg)
    window.addEventListener('pointerup', slutt)
    window.addEventListener('pointercancel', slutt)
    window.addEventListener('blur', stopp)
    window.addEventListener('click', klikk, true)
    el.addEventListener('contextmenu', meny)
    return () => {
      stopp()
      for (const t of markeringer) clearTimeout(t)
      el.querySelectorAll('[data-omrade-bekreftet]').forEach((c) => c.removeAttribute('data-omrade-bekreftet'))
      el.removeEventListener('pointerdown', ned)
      window.removeEventListener('pointermove', beveg)
      window.removeEventListener('pointerup', slutt)
      window.removeEventListener('pointercancel', slutt)
      window.removeEventListener('blur', stopp)
      window.removeEventListener('click', klikk, true)
      el.removeEventListener('contextmenu', meny)
    }
  }, [rot, aktiv])
}
