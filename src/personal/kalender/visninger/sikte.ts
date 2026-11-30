/**
 * Siktet i et rutenett (#646): når pekeren står på en celle, eller cellen har
 * synlig tastaturfokus, får cellene til venstre i raden (med navnet) og over i
 * kolonnen (med datoen) attributtet `data-sikte`, så det er lett å se hvilken
 * medarbeider og hvilken dag cellen gjelder. Cellen selv merkes ikke.
 *
 * Merkingen settes direkte på elementene, ikke gjennom React, så en
 * pekerbevegelse aldri tegner rutenettet på nytt; bare de høyst rad + kolonne
 * elementene som merkes, endres. Etter hver tegning av tabellen
 * regnes siktet ut igjen, så det følger rader som er flyttet eller borte.
 *
 * Kontrakten med tabellen: cellene er knapper med `data-rad` og `data-kol` i
 * en `td` i `tbody` (radens første celle er radhodet), og datooverskriften har
 * `data-dato-hode` lik knappens `data-mal-dato`.
 */
import { useCallback, useEffect, useLayoutEffect, useRef, type RefObject } from 'react'

const MERKE = 'data-sikte'

/** Elementene siktet til `celle` merker: radhodet og cellene til venstre, cellene over og datooverskriften. */
export function sikteFor(tabell: HTMLTableElement, celle: HTMLTableCellElement): Element[] {
  const rad = celle.parentElement as HTMLTableRowElement | null
  const del = rad?.parentElement as HTMLTableSectionElement | null
  if (!rad || !del) return []
  const kol = celle.cellIndex
  const over = [...del.rows].slice(0, rad.sectionRowIndex).map((r) => r.cells[kol])
  const dato = celle.querySelector<HTMLElement>('[data-mal-dato]')?.dataset.malDato
  const hode = dato ? tabell.tHead?.querySelector(`[data-dato-hode="${dato}"]`) : null
  return [...[...rad.cells].slice(0, kol), ...over, hode].filter((el): el is Element => !!el)
}

/** Cellen (`td` i `tbody`) en hendelse gjelder, eller null utenfor cellene. */
function celleFra(tabell: HTMLTableElement, mal: EventTarget | null): HTMLTableCellElement | null {
  const knapp = mal instanceof Element ? mal.closest('[data-rad][data-kol]') : null
  const td = knapp?.closest('td')
  return td && td.parentElement?.parentElement?.tagName === 'TBODY' && tabell.contains(td) ? td : null
}

const synligFokus = (el: Element) => {
  try {
    return el.matches(':focus-visible')
  } catch {
    return false
  }
}

/** Det siktet husker: cellen under pekeren, cellen med synlig fokus, hvem som styrer nå, og det som er merket. */
interface Siktetilstand {
  peker: HTMLTableCellElement | null
  fokus: HTMLTableCellElement | null
  /** Den siste aktive interaksjonen: en ekte pekerbevegelse eller et nytt tastaturfokus. */
  styrer: 'peker' | 'fokus'
  /** Der pekeren sist sto, så en bevegelse nettleseren lager selv (etter rulling) ikke regnes som en ekte. */
  sist: { x: number; y: number } | null
  merket: Element[]
}

/**
 * Siktet for tabellen `tabell`, i komponenten som tegner den. Den siste
 * aktive interaksjonen styrer: flyttes tastaturfokuset, følger siktet det,
 * også når pekeren står stille over en annen celle; beveges pekeren, følger
 * siktet den igjen. Faller den som styrer bort (pekeren går ut, fokuset går
 * ut), tar den andre over. Siktet regnes ut igjen etter hver tegning.
 */
export function useSikte(tabell: RefObject<HTMLTableElement | null>) {
  const tilstand = useRef<Siktetilstand>({ peker: null, fokus: null, styrer: 'peker', sist: null, merket: [] })

  const tegn = useCallback(() => {
    const t = tabell.current
    const s = tilstand.current
    const rekkefolge = s.styrer === 'fokus' ? [s.fokus, s.peker] : [s.peker, s.fokus]
    const celle = rekkefolge.find((c) => c?.isConnected) ?? null
    for (const el of s.merket) el.removeAttribute(MERKE)
    s.merket = t && celle ? sikteFor(t, celle) : []
    for (const el of s.merket) el.setAttribute(MERKE, '')
  }, [tabell])

  useEffect(() => {
    const t = tabell.current
    if (!t) return
    const s = tilstand.current
    /** Endrer tilstanden og tegner bare når noe faktisk er endret. */
    const sett = (endring: Partial<Pick<Siktetilstand, 'peker' | 'fokus' | 'styrer'>>) => {
      if (Object.entries(endring).every(([k, v]) => s[k as keyof typeof endring] === v)) return
      Object.assign(s, endring)
      tegn()
    }
    // Cellen under pekeren følges alltid, men bare en ekte bevegelse gir pekeren styringen tilbake.
    const over = (e: PointerEvent) => sett({ peker: celleFra(t, e.target) })
    const beveg = (e: PointerEvent) => {
      if (s.sist && s.sist.x === e.clientX && s.sist.y === e.clientY) return
      s.sist = { x: e.clientX, y: e.clientY }
      sett({ peker: celleFra(t, e.target), styrer: 'peker' })
    }
    const ut = () => {
      s.sist = null
      sett({ peker: null })
    }
    const inn = (e: FocusEvent) => {
      const celle = e.target instanceof Element && synligFokus(e.target) ? celleFra(t, e.target) : null
      sett(celle ? { fokus: celle, styrer: 'fokus' } : { fokus: null })
    }
    const bort = (e: FocusEvent) => {
      if (!(e.relatedTarget instanceof Node && t.contains(e.relatedTarget))) sett({ fokus: null })
    }
    t.addEventListener('pointerover', over)
    t.addEventListener('pointermove', beveg)
    t.addEventListener('pointerleave', ut)
    t.addEventListener('focusin', inn)
    t.addEventListener('focusout', bort)
    return () => {
      t.removeEventListener('pointerover', over)
      t.removeEventListener('pointermove', beveg)
      t.removeEventListener('pointerleave', ut)
      t.removeEventListener('focusin', inn)
      t.removeEventListener('focusout', bort)
      for (const el of s.merket) el.removeAttribute(MERKE)
      s.merket = []
    }
  }, [tabell, tegn])

  // Etter hver tegning av tabellen: rader kan være flyttet, nye eller borte.
  useLayoutEffect(tegn)
}
