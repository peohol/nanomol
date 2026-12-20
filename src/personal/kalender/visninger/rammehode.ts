/**
 * Faste datooverskrifter når siden ruller (#902, felles kontrakt #897 §3
 * «rulling»). Rammen rundt uka og tidslinjen (`.rutenett-ramme`) ruller bare
 * sidelengs i vanlig visning, så det finnes bare ett loddrett rulleområde:
 * siden. Da står `position: sticky` i overskriftene bare fast mot rammen, ikke
 * mot vinduet, så overskriftene (`thead`) flyttes ned med `transform` mens
 * rammens topp er rullet under toppmenyen, og aldri lenger enn til bunnen av
 * rammen. Navnekolonnen står fast sidelengs i rammen som før.
 *
 * Overskriftene står fast under toppmenyen, og under den lukkede chat- og
 * diskusjonsboblen der rammen går inn under dem (tidslinjen bruker vinduets
 * bredde): rutenettet begynner under boblene (personal-design.md §4, #701).
 * Det som er rullet over overskriftene, klippes bort (`clip-path`), så det
 * aldri synes i mellomrommet under toppmenyen eller under boblene, og rammens
 * topp med den avrundede kanten tegnes der overskriftene står, så hjørnene
 * ikke blir firkantede når siden ruller.
 *
 * I fullsidevisningen ruller rammen selv begge veier, og overskriftene står
 * fast med `sticky` alene; da er dette av.
 */
import { useEffect, type RefObject } from 'react'
import { maalLengde } from '../../../components/Kanthandtak'

/** Boblene som står fast øverst til venstre og høyre når de er lukket. */
const BOBLER = '.chatboble, .diskusjonsboble'
/** Luften mellom en boble og overskriftene under den. */
const BOBLELUFT = 8

/**
 * Linjen overskriftene står fast ved: under toppmenyen (`--toppmeny-offset`), og under en synlig boble som står
 * øverst over rammens bredde. Boblene og rammens sider flytter seg ikke når siden ruller loddrett, så linjen måles
 * bare ved oppstart og når størrelsene endres.
 */
function stopplinje(r: HTMLElement): number {
  const toppmeny = maalLengde(r, 'var(--toppmeny-offset)', 'hoyde')
  const rr = r.getBoundingClientRect()
  let linje = toppmeny
  for (const b of document.querySelectorAll<HTMLElement>(BOBLER)) {
    const k = b.getBoundingClientRect()
    if (!k.width || !k.height || k.right <= rr.left || k.left >= rr.right || k.top > toppmeny + 1) continue
    linje = Math.max(linje, k.bottom + BOBLELUFT)
  }
  return linje
}

/**
 * Hvor bunnen av datooverskriftene står når de står fast, for tabellen `celle` ligger i (uka og tidslinjen), eller
 * `null` uten overskrifter. Rammen ruller selv i fullsidevisningen (`sticky`), ellers ruller siden og overskriftene
 * står ved `stopplinje`. Brukes når en boble ruller cellen sin opp mot overskriftene (#1111): lenger opp ville
 * overskriftene dekket cellen.
 */
export function fastHodeBunn(celle: HTMLElement): number | null {
  const tabell = celle.closest('table')
  const hode = tabell?.tHead
  const ramme = tabell?.parentElement
  if (!hode || !ramme) return null
  const egen = ramme.scrollHeight > ramme.clientHeight && /auto|scroll/.test(getComputedStyle(ramme).overflowY)
  return (egen ? ramme.getBoundingClientRect().top + ramme.clientTop : stopplinje(ramme)) + hode.offsetHeight
}

/** Flytter overskriftene i `ramme` ned med siden mens `aktiv`. `data-hode-fast` står på rammen mens de er flyttet. */
export function useFastHode(ramme: RefObject<HTMLElement | null>, aktiv: boolean) {
  useEffect(() => {
    const r = ramme.current
    if (!r || !aktiv) return
    let bilde = 0
    /** Hvor overskriftene står fast (`stopplinje`), målt på nytt i neste bilde når `maal`. */
    let topp = 0
    let maal = true
    let hode: HTMLElement | null = null

    // Alt måles og skrives i ett bilde (les før skriv), aldri midt i en opptegning av React.
    const tegn = () => {
      bilde = 0
      // Står siden øverst, er rammen under toppmenyen og overskriftene på plass: ingenting å måle (som når tidslinjen
      // monteres, der en måling ellers ville tvinge fram en ekstra beregning av hele tabellen).
      if (scrollY <= 0 && r.dataset.hodeFast === undefined) return
      if (maal) {
        topp = stopplinje(r)
        maal = false
      }
      const h = r.querySelector<HTMLElement>(':scope > table > thead')
      if (h !== hode && hode) hode.style.transform = ''
      hode = h
      if (!h) return
      const y = Math.min(Math.max(0, topp - r.getBoundingClientRect().top - r.clientTop), Math.max(0, r.clientHeight - h.offsetHeight))
      const ny = y > 0 ? `translateY(${y}px)` : ''
      if (h.style.transform !== ny) h.style.transform = ny
      // Rammens topp med rundingen tegnes på nytt der overskriftene står, og det som er rullet over dem, klippes bort
      // (visninger.css, `[data-hode-fast]`).
      const fast = y > 0 ? `${y}px` : ''
      if (r.style.getPropertyValue('--hode-y') !== fast) {
        if (fast) r.style.setProperty('--hode-y', fast)
        else r.style.removeProperty('--hode-y')
      }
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
      maal = true
      planlegg()
    }
    planlegg()
    window.addEventListener('scroll', rull, { passive: true, capture: true })
    window.addEventListener('resize', ny)
    // Rammen blir smalere eller bredere når chatpanelet åpnes eller lukkes; da kan boblen ha kommet eller gått.
    const storrelse = typeof ResizeObserver === 'function' ? new ResizeObserver(ny) : null
    storrelse?.observe(r)
    return () => {
      cancelAnimationFrame(bilde)
      window.removeEventListener('scroll', rull, { capture: true })
      window.removeEventListener('resize', ny)
      storrelse?.disconnect()
      if (hode) hode.style.transform = ''
      r.style.removeProperty('--hode-y')
      delete r.dataset.hodeFast
    }
  }, [ramme, aktiv])
}
