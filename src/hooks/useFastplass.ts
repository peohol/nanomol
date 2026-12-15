import { useMemo, useRef, type ReactNode, type ReactPortal } from 'react'
import { createPortal } from 'react-dom'

export interface Fastplass<K extends string> {
  /** Ref til elementet innholdet med nøkkelen skal stå i nå. */
  feste(nokkel: K): (element: HTMLElement | null) => void
  /** Innholdet, tegnet i sitt faste element. Tegnes der komponenten tegnes, utenfor festene. */
  innhold(nokkel: K, barn: ReactNode): ReactPortal
}

/**
 * Innhold som står (med tilstanden, som et påbegynt utkast eller en valgt
 * dato) når stedet det vises, tegnes på nytt et annet sted, som et panel som
 * dras over i den andre kolonnen på forsiden: React tar ellers ned alt under
 * et element som får en ny forelder, og setter det opp på nytt.
 *
 * Innholdet tegnes i et fast element per nøkkel (`innhold`, en portal), og
 * `feste` henger elementet inn der det skal stå. Elementet flyttes bare når
 * det står et annet sted. Tegn `innhold` etter festene, så elementet henger
 * på plass før innholdet måler seg selv (`useLayoutEffect`). Hendelsene i
 * innholdet bobler i React til komponenten, ikke gjennom festet.
 */
export function useFastplass<K extends string>(klasse: string): Fastplass<K> {
  const elementer = useRef(new Map<K, HTMLDivElement>())
  const fester = useRef(new Map<K, (element: HTMLElement | null) => void>())
  return useMemo(() => {
    const element = (nokkel: K) => {
      let el = elementer.current.get(nokkel)
      if (!el) {
        el = document.createElement('div')
        el.className = klasse
        elementer.current.set(nokkel, el)
      }
      return el
    }
    return {
      feste: (nokkel) => {
        let feste = fester.current.get(nokkel)
        if (!feste) {
          feste = (forelder) => {
            const el = element(nokkel)
            if (forelder && el.parentElement !== forelder) forelder.appendChild(el)
          }
          fester.current.set(nokkel, feste)
        }
        return feste
      },
      innhold: (nokkel, barn) => createPortal(barn, element(nokkel), nokkel),
    }
  }, [klasse])
}
