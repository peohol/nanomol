/**
 * Faste datooverskrifter når siden ruller (#902, felles kontrakt #897 §3
 * «rulling»). Rammen rundt uka og tidslinjen (`.rutenett-ramme`) ruller bare
 * sidelengs i vanlig visning, så det finnes bare ett loddrett rulleområde:
 * siden. Da står `position: sticky` i overskriftene bare fast mot rammen, ikke
 * mot vinduet, så overskriftene (`thead`) flyttes ned med `transform` mens
 * rammens topp er rullet under toppmenyen, og aldri lenger enn til bunnen av
 * rammen. Navnekolonnen står fast sidelengs i rammen som før.
 *
 * I fullsidevisningen ruller rammen selv begge veier, og overskriftene står
 * fast med `sticky` alene; da er dette av.
 */
import { useEffect, type RefObject } from 'react'
import { maalLengde } from '../../../components/Kanthandtak'

/** Flytter overskriftene i `ramme` ned med siden mens `aktiv`. `data-hode-fast` står på rammen mens de er flyttet. */
export function useFastHode(ramme: RefObject<HTMLElement | null>, aktiv: boolean) {
  useEffect(() => {
    const r = ramme.current
    if (!r || !aktiv) return
    let bilde = 0
    /** Hvor overskriftene står fast: under toppmenyen (`--toppmeny-offset`). */
    let topp = maalLengde(r, 'var(--toppmeny-offset)', 'hoyde')
    let hode: HTMLElement | null = null

    const tegn = () => {
      bilde = 0
      const h = r.querySelector<HTMLElement>(':scope > table > thead')
      if (h !== hode && hode) hode.style.transform = ''
      hode = h
      if (!h) return
      const y = Math.min(Math.max(0, topp - r.getBoundingClientRect().top - r.clientTop), Math.max(0, r.clientHeight - h.offsetHeight))
      const ny = y > 0 ? `translateY(${y}px)` : ''
      if (h.style.transform !== ny) h.style.transform = ny
      if (y > 0) r.dataset.hodeFast = ''
      else delete r.dataset.hodeFast
    }
    const planlegg = () => {
      if (!bilde) bilde = requestAnimationFrame(tegn)
    }
    // Rammens egen rulling (sidelengs) flytter ikke overskriftene loddrett.
    const rull = (e: Event) => {
      if (e.target !== r) planlegg()
    }
    const ny = () => {
      topp = maalLengde(r, 'var(--toppmeny-offset)', 'hoyde')
      planlegg()
    }
    tegn()
    window.addEventListener('scroll', rull, { passive: true, capture: true })
    window.addEventListener('resize', ny)
    const storrelse = typeof ResizeObserver === 'function' ? new ResizeObserver(planlegg) : null
    storrelse?.observe(r)
    return () => {
      cancelAnimationFrame(bilde)
      window.removeEventListener('scroll', rull, { capture: true })
      window.removeEventListener('resize', ny)
      storrelse?.disconnect()
      if (hode) hode.style.transform = ''
      delete r.dataset.hodeFast
    }
  }, [ramme, aktiv])
}
