/**
 * Håndverktøyet i tidslinjen (#899, felles kontrakt #897 §3): mens
 * mellomromstasten holdes nede, panorerer et drag hvor som helst i
 * tidslinjetabellen den vannrett, som i et tegneprogram.
 *
 * - Roten (`.kalender`) har `data-panorering="klar"` mens tasten holdes og
 *   `"drar"` mens det dras. CSS-en (`kalender.css`) gir pekeren en åpen og en
 *   lukket hånd og gjør innholdet i rutenettet urørlig imens, så ingen
 *   fremheving, forklaring eller håndtak dukker opp under hånden.
 * - Alt annet som reagerer på pekeren i rutenettet (statusboblen, flervalget,
 *   områdetrykket, periodegestene, flyttingen, zoomen i tidsradene), ser
 *   bort fra trykket når {@link panorererNa} er sann. Trykket tas i tillegg
 *   her først (fangstfasen på vinduet), og klikk og dobbeltklikk som følger,
 *   svelges. En navigasjonsgest endrer aldri data.
 * - Mellomrom tas bare i rutenettet, eller der fokus står uten at tasten har
 *   en jobb (`fokustype` er `annet`, som siden selv). I tekstfelt, knapper,
 *   dialoger og kontroller utenfor rutenettet virker den som før, og ikke
 *   mens et lag ligger over (`lagLiggerOver`). I rutenettet åpner mellomrom
 *   derfor ikke lenger statusboblen og velger ikke i «Velg flere»; Enter gjør
 *   det.
 * - Escape mens det dras, legger tidslinjen tilbake der draget begynte (nivået
 *   `drag` i `escape.ts`).
 * - Slippes tasten mens det dras, fullføres draget, og modusen slutter når
 *   museknappen slippes. Tap av fokus, en skjult fane eller et avbrutt trykk
 *   avslutter alt med en gang, så modusen aldri blir hengende.
 */
import { useEffect, useSyncExternalStore, type RefObject } from 'react'
import { fokustype } from '../../domain/tastatur'
import { fokusertNa, lagLiggerOver } from '../../hooks/useKeyboard'
import { meldPaaEscape } from './escape'
import './panorering.css'

export type Panoreringsmodus = 'klar' | 'drar'

/** Så lenge (ms) etter et drag et klikk eller dobbeltklikk i rutenettet svelges. */
const SVELG_MS = 400

let modus: Panoreringsmodus | null = null
const lyttere = new Set<() => void>()
/** Sant når modusen kan slås på (tidslinjen vises), og roten den gjelder. */
let gjelder: HTMLElement | null = null

function settModus(ny: Panoreringsmodus | null) {
  if (ny === modus) return
  modus = ny
  if (gjelder) {
    if (ny) gjelder.dataset.panorering = ny
    else delete gjelder.dataset.panorering
  }
  for (const l of lyttere) l()
}

/** Sant mens mellomrom holdes i tidslinjen eller et drag med hånden pågår. Synkron, for pekerhåndterere. */
export function panorererNa(): boolean {
  return modus !== null
}

/** Det samme som {@link panorererNa}, for React. */
export function usePanorering(): boolean {
  return useSyncExternalStore(
    (l) => {
      lyttere.add(l)
      return () => lyttere.delete(l)
    },
    panorererNa,
    () => false,
  )
}

/** Den vannrette rammen (`data-rull`) i kalenderen `rot` som `el` står i, eller `null`. */
const rammeFor = (rot: HTMLElement, el: EventTarget | null): HTMLElement | null => {
  const r = el instanceof Element ? el.closest<HTMLElement>('[data-rull]') : null
  return r && rot.contains(r) ? r : null
}

const iRutenettet = (el: EventTarget | null): boolean => !!gjelder && !!rammeFor(gjelder, el)

/**
 * Er dette mellomromstrykket håndverktøyets? Bare mens tidslinjen vises, uten
 * Ctrl/Cmd/Alt/Shift og uten et lag over, og bare i rutenettet eller der
 * mellomrom ikke har en annen jobb. Flyttingen med tastaturet slipper derfor
 * ikke med mellomrom i tidslinjen (Enter gjør det).
 */
export function erPanoreringstast(e: KeyboardEvent): boolean {
  if (e.key !== ' ' || !gjelder || e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return false
  if (lagLiggerOver()) return false
  if (iRutenettet(e.target)) return true
  const t = e.target
  const utenfor = t === document.body || t === document.documentElement || t === document || t === window
  return (utenfor || (t instanceof Node && gjelder.contains(t))) && fokustype(fokusertNa()) === 'annet'
}

/**
 * Slår på håndverktøyet for kalenderen `rot` mens `aktiv` (tidslinjen vises).
 * Én kalender om gangen; modusen slås av når `aktiv` blir usann.
 */
export function usePanoreringsmodus(rot: RefObject<HTMLElement | null>, aktiv: boolean): void {
  useEffect(() => {
    const el = rot.current
    if (!aktiv || !el) return
    gjelder = el
    /** Tasten holdes nede, og trykket var vårt. */
    let holdt = false
    let drag: { id: number; x0: number; venstre: number; ramme: HTMLElement } | null = null
    let sluttet = 0
    /** Draget ble avbrutt med Escape mens knappen var nede: klikket når den slippes, svelges også. */
    let etterEscape = false

    const nullstill = () => {
      holdt = false
      drag = null
      settModus(null)
    }
    const ned = (e: KeyboardEvent) => {
      if (e.key !== ' ') return
      if (holdt) {
        // Tasten som gjentas mens den holdes: ingen rulling, intet trykk på knappen med fokus.
        e.preventDefault()
        e.stopPropagation()
        return
      }
      if (!erPanoreringstast(e)) return
      e.preventDefault()
      e.stopPropagation()
      holdt = true
      if (!drag) settModus('klar')
    }
    const opp = (e: KeyboardEvent) => {
      if (e.key !== ' ' || !holdt) return
      // Ingen knapp trykkes når tasten slippes (Firefox trykker ved keyup).
      e.preventDefault()
      e.stopPropagation()
      holdt = false
      if (!drag) settModus(null)
    }
    const pekerNed = (e: PointerEvent) => {
      etterEscape = false
      if (!modus) return
      const ramme = rammeFor(el, e.target)
      if (!ramme) return
      e.preventDefault()
      e.stopPropagation()
      if (drag || e.button !== 0) return
      drag = { id: e.pointerId, x0: e.clientX, venstre: ramme.scrollLeft, ramme }
      settModus('drar')
    }
    const pekerFlytt = (e: PointerEvent) => {
      if (!drag || e.pointerId !== drag.id) return
      e.preventDefault()
      drag.ramme.scrollLeft = drag.venstre - (e.clientX - drag.x0)
    }
    const pekerOpp = (e: PointerEvent) => {
      if (etterEscape) {
        etterEscape = false
        sluttet = performance.now()
      }
      if (!drag || e.pointerId !== drag.id) return
      drag = null
      sluttet = performance.now()
      settModus(holdt ? 'klar' : null)
    }
    // Klikket og dobbeltklikket etter et trykk med hånden åpner, velger og sletter ingenting.
    const klikk = (e: MouseEvent) => {
      if (!(modus || performance.now() - sluttet < SVELG_MS) || !rammeFor(el, e.target)) return
      e.preventDefault()
      e.stopPropagation()
    }
    // Et avbrutt drag (nettleseren tok over trykket) slutter der det er; tasten gjelder fortsatt om den holdes.
    const avbrutt = (e: PointerEvent) => {
      if (!drag || e.pointerId !== drag.id) return
      drag = null
      settModus(holdt ? 'klar' : null)
    }
    // Escape mens det dras: tilbake der draget begynte; museknappen slippes uten at noe skjer.
    const avmeld = meldPaaEscape('drag', () => {
      if (!drag) return false
      drag.ramme.scrollLeft = drag.venstre
      drag = null
      etterEscape = true
      settModus(holdt ? 'klar' : null)
    })
    const skjult = () => {
      if (document.visibilityState === 'hidden') nullstill()
    }

    window.addEventListener('keydown', ned, true)
    window.addEventListener('keyup', opp, true)
    window.addEventListener('pointerdown', pekerNed, true)
    window.addEventListener('pointermove', pekerFlytt, { passive: false })
    window.addEventListener('pointerup', pekerOpp)
    window.addEventListener('pointercancel', avbrutt)
    window.addEventListener('click', klikk, true)
    window.addEventListener('dblclick', klikk, true)
    window.addEventListener('contextmenu', klikk, true)
    window.addEventListener('blur', nullstill)
    document.addEventListener('visibilitychange', skjult)
    return () => {
      nullstill()
      avmeld()
      if (gjelder === el) gjelder = null
      delete el.dataset.panorering
      window.removeEventListener('keydown', ned, true)
      window.removeEventListener('keyup', opp, true)
      window.removeEventListener('pointerdown', pekerNed, true)
      window.removeEventListener('pointermove', pekerFlytt)
      window.removeEventListener('pointerup', pekerOpp)
      window.removeEventListener('pointercancel', avbrutt)
      window.removeEventListener('click', klikk, true)
      window.removeEventListener('dblclick', klikk, true)
      window.removeEventListener('contextmenu', klikk, true)
      window.removeEventListener('blur', nullstill)
      document.removeEventListener('visibilitychange', skjult)
    }
  }, [rot, aktiv])
}
