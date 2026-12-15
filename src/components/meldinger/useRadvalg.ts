/**
 * Hvilken melding handlingsmenyen står ved (docs/gruppechat.md, «Reaksjoner
 * og svar»), likt i chatten og nanomeldingene:
 *
 * - Med mus: raden pekeren står over. Etter et trykk på berøringsskjermen
 *   gjelder musen først når den faktisk flyttes: nettleseren sender ellers
 *   en «mus over» der fingeren var når innholdet flytter seg under den.
 * - På berøringsskjerm: et trykk på meldingen velger den, og et trykk til,
 *   eller et trykk et annet sted, slipper den. Lenker og knapper virker som
 *   vanlig.
 * - Med tastatur: raden som har fokus. Piltastene, Home og End går mellom
 *   meldingene, og Escape går til skrivefeltet.
 *
 * Radene er elementer med `data-melding` (meldingens ID) inne i lista
 * `listeprops` settes på.
 */
import { useEffect, useRef, useState, type FocusEvent, type KeyboardEvent, type MouseEvent, type PointerEvent } from 'react'

const radFor = (mal: EventTarget | null): HTMLElement | null => (mal instanceof Element ? mal.closest<HTMLElement>('[data-melding]') : null)
const idFor = (mal: EventTarget | null): string | null => radFor(mal)?.getAttribute('data-melding') ?? null

export interface Radvalg {
  /** Raden pekeren står over. */
  peker: string | null
  /** Raden som er valgt med tastaturet eller et trykk. */
  valgt: string | null
  /** Om handlingsmenyen skal stå ved raden. */
  aktiv: (id: string) => boolean
  slipp: () => void
  /** Hendelsene på lista. */
  listeprops: {
    onPointerOver: (event: PointerEvent<HTMLElement>) => void
    onPointerMove: (event: PointerEvent<HTMLElement>) => void
    onPointerLeave: () => void
    onClick: (event: MouseEvent<HTMLElement>) => void
    onFocus: (event: FocusEvent<HTMLElement>) => void
    onKeyDown: (event: KeyboardEvent<HTMLElement>) => void
  }
}

/**
 * `tilFeltet` flytter fokus til skrivefeltet og gir `true`; uten skrivefelt
 * gir den `false`, og Escape går videre (som til vinduet rundt).
 */
export function useRadvalg(tilFeltet: () => boolean): Radvalg {
  const [peker, setPeker] = useState<string | null>(null)
  const [valgt, setValgt] = useState<string | null>(null)
  const sistePeker = useRef('mouse')

  // Hva som sist ble trykket med, hvor som helst på siden (som «Send» under lista).
  useEffect(() => {
    const merk = (event: globalThis.PointerEvent) => {
      sistePeker.current = event.pointerType
      if (event.pointerType !== 'mouse') setPeker(null)
    }
    document.addEventListener('pointerdown', merk, true)
    return () => document.removeEventListener('pointerdown', merk, true)
  }, [])

  // Et trykk et annet sted enn på den valgte raden slipper den.
  useEffect(() => {
    if (!valgt) return
    const slipp = (event: Event) => {
      if (idFor(event.target) !== valgt) setValgt(null)
    }
    document.addEventListener('pointerdown', slipp, true)
    return () => document.removeEventListener('pointerdown', slipp, true)
  }, [valgt])

  const pek = (mal: EventTarget | null) => {
    const id = idFor(mal)
    setPeker((forrige) => (forrige === id ? forrige : id))
  }

  return {
    peker,
    valgt,
    aktiv: (id) => peker === id || valgt === id,
    slipp: () => {
      setPeker(null)
      setValgt(null)
    },
    listeprops: {
      // Bare mus: et trykk velger raden i stedet.
      onPointerOver: (event) => {
        if (event.pointerType === 'mouse' && sistePeker.current === 'mouse') pek(event.target)
      },
      onPointerMove: (event) => {
        if (event.pointerType !== 'mouse' || (event.movementX === 0 && event.movementY === 0)) return
        sistePeker.current = 'mouse'
        pek(event.target)
      },
      onPointerLeave: () => setPeker(null),
      onClick: (event) => {
        if (sistePeker.current === 'mouse') return
        const mal = event.target as Element
        if (mal.closest('a, button, input, textarea')) return
        const id = idFor(mal)
        setValgt((forrige) => (forrige === id ? null : id))
      },
      onFocus: (event) => {
        // Bare tastaturet: et trykk velger raden selv (`onClick`).
        if (!event.target.matches(':focus-visible')) return
        const id = idFor(event.target)
        if (id) setValgt(id)
      },
      onKeyDown: (event) => {
        const her = radFor(event.target)
        if (!her) return
        if (event.key === 'Escape') {
          // Fra en knapp i raden: tilbake til raden. Fra raden: til skrivefeltet.
          if (event.target !== her) {
            event.preventDefault()
            event.stopPropagation()
            setValgt(null)
            her.focus()
          } else if (tilFeltet()) {
            event.preventDefault()
            event.stopPropagation()
            setValgt(null)
          }
          return
        }
        if (event.target !== her) return
        const alle = [...event.currentTarget.querySelectorAll<HTMLElement>('[data-melding]')]
        const i = alle.indexOf(her)
        const neste =
          event.key === 'ArrowUp' ? alle[i - 1]
          : event.key === 'ArrowDown' ? alle[i + 1]
          : event.key === 'Home' ? alle[0]
          : event.key === 'End' ? alle.at(-1)
          : undefined
        if (!neste) return
        event.preventDefault()
        neste.focus()
      },
    },
  }
}
