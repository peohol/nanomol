/**
 * Dra arket ned i håndtaket for å lukke det (#783). Arket (boblen som bunnark på smal skjerm)
 * følger fingeren nedover. Når det er dratt minst `LUKKEGRENSE` av sin egen høyde, glir det ut
 * av bildet og lukkes av seg selv, uten at man trenger å slippe. Slipper man før, smetter det
 * tilbake. Sløret bak blekner i takt med draget. Glidningen bruker `--fart-glid` og `--kurve`
 * (0 ms ved redusert bevegelse).
 */
import { useEffect, useRef, type PointerEvent as ReactPointerEvent, type RefObject } from 'react'

/** Andelen av arkets høyde det må dras ned før det lukker seg selv. */
export const LUKKEGRENSE = 0.2

/** Hvor langt arket er dratt ned, som andel av høyden (aldri oppover). */
export const draAndel = (dy: number, hoyde: number) => (hoyde > 0 ? Math.max(0, dy) / hoyde : 0)

/** Om et drag på `dy` px i et ark som er `hoyde` px høyt, skal lukke det. */
export const skalLukke = (dy: number, hoyde: number) => hoyde > 0 && draAndel(dy, hoyde) >= LUKKEGRENSE

/** Lengden på `--fart-glid` for elementet, i millisekunder. */
function glidetid(el: HTMLElement) {
  const v = getComputedStyle(el).getPropertyValue('--fart-glid').trim()
  const tall = parseFloat(v)
  return Number.isFinite(tall) ? (v.endsWith('ms') ? tall : tall * 1000) : 0
}

/**
 * Pekerhendelsene for håndtaket til arket `ark`, med sløret `slor` bak. `onLukk` kalles
 * én gang, når arket har glidd ut.
 */
export function useDraForALukke(ark: RefObject<HTMLElement | null>, slor: RefObject<HTMLElement | null>, onLukk: () => void) {
  const lukk = useRef(onLukk)
  lukk.current = onLukk
  const drag = useRef<{ id: number; y0: number; hoyde: number } | null>(null)
  const lukker = useRef(false)
  const tidtaker = useRef<number | undefined>(undefined)
  useEffect(() => () => window.clearTimeout(tidtaker.current), [])

  /** Setter arket `dy` px ned, med glidning når `gli`, og sløret blekt tilsvarende. */
  const flytt = (dy: number, hoyde: number, gli: boolean) => {
    const el = ark.current
    const s = slor.current
    const overgang = gli ? 'var(--fart-glid) var(--kurve)' : 'none'
    if (el) {
      el.style.transition = gli ? `transform ${overgang}` : 'none'
      el.style.transform = dy > 0 ? `translateY(${dy}px)` : ''
    }
    if (s) {
      s.style.transition = gli ? `opacity ${overgang}` : 'none'
      s.style.opacity = dy > 0 ? String(1 - Math.min(1, draAndel(dy, hoyde))) : ''
    }
  }

  const slipp = (e: ReactPointerEvent<HTMLElement>) => {
    if (drag.current?.id !== e.pointerId) return
    drag.current = null
    if (e.currentTarget.hasPointerCapture?.(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId)
  }

  return {
    onPointerDown(e: ReactPointerEvent<HTMLElement>) {
      const el = ark.current
      if (!el || lukker.current || drag.current || (e.pointerType === 'mouse' && e.button !== 0)) return
      e.preventDefault()
      // Arket kan fortsatt være på vei inn; da tas det over der det er.
      el.getAnimations?.().forEach((a) => a.finish())
      drag.current = { id: e.pointerId, y0: e.clientY, hoyde: el.getBoundingClientRect().height }
      e.currentTarget.setPointerCapture?.(e.pointerId)
    },
    onPointerMove(e: ReactPointerEvent<HTMLElement>) {
      const d = drag.current
      if (d?.id !== e.pointerId) return
      const dy = Math.max(0, e.clientY - d.y0)
      if (!skalLukke(dy, d.hoyde)) return flytt(dy, d.hoyde, false)
      // Over grensen: arket glir ut av seg selv, også om fingeren blir værende.
      slipp(e)
      lukker.current = true
      flytt(Math.max(d.hoyde, window.innerHeight), d.hoyde, true)
      const el = ark.current
      tidtaker.current = window.setTimeout(() => lukk.current(), el ? glidetid(el) : 0)
    },
    onPointerUp(e: ReactPointerEvent<HTMLElement>) {
      const d = drag.current
      if (d?.id !== e.pointerId) return
      slipp(e)
      flytt(0, d.hoyde, true)
    },
    onPointerCancel(e: ReactPointerEvent<HTMLElement>) {
      const d = drag.current
      if (d?.id !== e.pointerId) return
      slipp(e)
      flytt(0, d.hoyde, true)
    },
  }
}
