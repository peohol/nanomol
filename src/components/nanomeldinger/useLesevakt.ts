import { useCallback, useEffect, useRef, type RefObject } from 'react'
import { LEST_ANDEL, LEST_ETTER_MS } from './nanovisning'

/** Så ofte ses det etter mens uleste meldinger er hentet, men ikke lest: da fanges også det ingen hendelse sier fra om. */
const SE_ETTER_MS = 2000
/** Så snart ses det etter når noe har flyttet seg (rulling, nytt innhold, brukeren er tilbake). */
const SNART_MS = 100

/** Et vindu over hele appen (`Modallag`) som samtalen ikke står i, dekker den. */
function dekket(element: HTMLElement): boolean {
  try {
    return [...document.querySelectorAll('dialog:modal')].some((d) => !d.contains(element))
  } catch {
    // Nettleseren kjenner ikke `:modal`: da regnes ingenting som dekket.
    return false
  }
}

/** Brukeren ser på appen nå: fanen i nettleseren er framme, vinduet er i bruk, og ingenting ligger over samtalen. */
const serPa = (element: HTMLElement): boolean => document.visibilityState === 'visible' && document.hasFocus() && !dekket(element)

/** Hvor stor del av raden som står synlig: innenfor lista (`ramme`) og innenfor vinduet. */
function synligAndel(rad: HTMLElement, ramme: DOMRect): number {
  const r = rad.getBoundingClientRect()
  if (r.height <= 0 || Math.min(r.right, ramme.right, window.innerWidth) <= Math.max(r.left, ramme.left, 0)) return 0
  const synlig = Math.min(r.bottom, ramme.bottom, window.innerHeight) - Math.max(r.top, ramme.top, 0)
  return Math.max(0, synlig) / r.height
}

/**
 * Merker meldinger lest når de faktisk er sett (docs/nanomeldinger.md,
 * «Lesingen»): raden (`[data-ulest]`, med `data-nr`) må ha stått synlig på
 * skjermen en kort stund, mens fanen i nettleseren er framme og vinduet er i
 * bruk. En melding i en skjult fane, i et panel utenfor skjermen, bak et
 * annet vindu eller i et vindu som ikke er i bruk, blir ikke lest. Hver
 * melding merkes for seg: at den nyeste er sett, sier ingenting om de eldre.
 *
 * Det måles der radene faktisk står (rulling både i samtalen og på siden),
 * like etter at noe har flyttet seg, og ellers med jevne mellomrom så lenge
 * uleste meldinger er hentet. Lesingen hviler derfor ikke på at hver
 * hendelse kommer fram.
 */
export function useLesevakt(logg: RefObject<HTMLElement | null>, uleste: ReadonlySet<number>, innhold: unknown, merk: (nr: number[]) => void): void {
  const merkNa = useRef(merk)
  merkNa.current = merk
  /** Radene som står synlig mens brukeren ser på, og når de kom til syne. */
  const synlige = useRef(new Map<number, number>())
  const tidtaker = useRef<{ id: ReturnType<typeof setTimeout>; naar: number } | null>(null)
  const kontroller = useRef<() => void>(() => undefined)

  /** Ser etter om `om` millisekunder, om det ikke alt skal ses etter før. */
  const planlegg = useCallback((om: number) => {
    const naar = performance.now() + om
    if (tidtaker.current) {
      if (tidtaker.current.naar <= naar) return
      clearTimeout(tidtaker.current.id)
    }
    tidtaker.current = { id: setTimeout(() => kontroller.current(), om), naar }
  }, [])

  kontroller.current = () => {
    tidtaker.current = null
    const el = logg.current
    const rader = el?.querySelectorAll<HTMLElement>('[data-ulest]')
    if (!el || !rader || rader.length === 0) return synlige.current.clear()
    const na = performance.now()
    const star = new Map<number, number>()
    const leste: number[] = []
    let om = SE_ETTER_MS
    // Ser ikke brukeren på appen, regnes tiden fra hen er tilbake.
    if (serPa(el)) {
      const ramme = el.getBoundingClientRect()
      for (const rad of rader) {
        if (synligAndel(rad, ramme) < LEST_ANDEL) continue
        const nr = Number(rad.dataset.nr)
        const fra = synlige.current.get(nr) ?? na
        if (na - fra >= LEST_ETTER_MS) leste.push(nr)
        else {
          star.set(nr, fra)
          om = Math.min(om, fra + LEST_ETTER_MS - na)
        }
      }
    }
    synlige.current = star
    if (leste.length > 0) merkNa.current(leste)
    // En skjult fane sier selv fra når den kommer fram igjen.
    if (document.visibilityState === 'visible') planlegg(Math.max(1, om))
  }

  // Nytt innhold eller ny lesing: radene kan ha flyttet seg.
  useEffect(() => {
    if (uleste.size > 0) planlegg(SNART_MS)
  }, [uleste, innhold, planlegg])

  // Rulling i samtalen eller på siden, ny størrelse, brukeren tilbake i fanen eller vinduet, eller et vindu over samtalen lukkes.
  useEffect(() => {
    const snart = () => planlegg(SNART_MS)
    // `scroll` og `close` bobler ikke, men fanges på vei ned.
    document.addEventListener('scroll', snart, { capture: true, passive: true })
    document.addEventListener('close', snart, true)
    document.addEventListener('visibilitychange', snart)
    window.addEventListener('resize', snart)
    window.addEventListener('focus', snart)
    return () => {
      document.removeEventListener('scroll', snart, true)
      document.removeEventListener('close', snart, true)
      document.removeEventListener('visibilitychange', snart)
      window.removeEventListener('resize', snart)
      window.removeEventListener('focus', snart)
      if (tidtaker.current) clearTimeout(tidtaker.current.id)
      tidtaker.current = null
    }
  }, [planlegg])
}
