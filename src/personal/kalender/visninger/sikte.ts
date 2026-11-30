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

/**
 * Siktet for tabellen `tabell`, i komponenten som tegner den: pekeren går
 * foran fokuset, og siktet regnes ut igjen etter hver tegning.
 */
export function useSikte(tabell: RefObject<HTMLTableElement | null>) {
  const tilstand = useRef({ peker: null as HTMLTableCellElement | null, fokus: null as HTMLTableCellElement | null, merket: [] as Element[] })

  const tegn = useCallback(() => {
    const t = tabell.current
    const s = tilstand.current
    const celle = [s.peker, s.fokus].find((c) => c?.isConnected) ?? null
    for (const el of s.merket) el.removeAttribute(MERKE)
    s.merket = t && celle ? sikteFor(t, celle) : []
    for (const el of s.merket) el.setAttribute(MERKE, '')
  }, [tabell])

  useEffect(() => {
    const t = tabell.current
    if (!t) return
    const s = tilstand.current
    const sett = (felt: 'peker' | 'fokus', celle: HTMLTableCellElement | null) => {
      if (s[felt] === celle) return
      s[felt] = celle
      tegn()
    }
    const over = (e: PointerEvent) => sett('peker', celleFra(t, e.target))
    const ut = () => sett('peker', null)
    const inn = (e: FocusEvent) => sett('fokus', e.target instanceof Element && synligFokus(e.target) ? celleFra(t, e.target) : null)
    const bort = (e: FocusEvent) => {
      if (!(e.relatedTarget instanceof Node && t.contains(e.relatedTarget))) sett('fokus', null)
    }
    t.addEventListener('pointerover', over)
    t.addEventListener('pointerleave', ut)
    t.addEventListener('focusin', inn)
    t.addEventListener('focusout', bort)
    return () => {
      t.removeEventListener('pointerover', over)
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
