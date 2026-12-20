/**
 * Håndverktøyet i tidslinjen (#899, felles kontrakt #897 §3): mens
 * mellomromstasten holdes nede, panorerer et drag hvor som helst i
 * tidslinjetabellen den, som i et tegneprogram: vannrett i rammen, og
 * loddrett i det som ruller loddrett ({@link loddrettRulleflate}: rammen i
 * fullsidevisningen, ellers siden) når rutenettet er høyere enn det som
 * får plass. Et drag på skrå flytter begge veier samtidig (#943).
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
 * - Mens noe annet dras eller holdes (flytting, periodegest, zoom, eller en
 *   museknapp som er nede), kommer ingen hånd: mellomrom svelges, men det
 *   som pågår, fortsetter som før, og først et nytt trykk på tasten etterpå
 *   gir hånden.
 * - Rullingen flyttes med forskjellen fra forrige pekerbevegelse, så et langt
 *   drag fortsetter jevnt når tidslinjen tegner nye måneder (vinduet).
 * - Slippes tasten mens det dras, fullføres draget, og modusen slutter når
 *   museknappen slippes. Tap av fokus, en skjult fane eller et avbrutt trykk
 *   avslutter alt med en gang, så modusen aldri blir hengende.
 */
import { useEffect, useSyncExternalStore, type RefObject } from 'react'
import { fokustype } from '../../domain/tastatur'
import { fokusertNa, lagLiggerOver } from '../../hooks/useKeyboard'
import { drar } from './drag'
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

/**
 * Det som ruller loddrett rundt `el` (`el` selv medregnet): det nærmeste med `overflow-y` `auto` eller `scroll`, eller
 * siden. Rammen i vanlig visning ruller bare vannrett (`overflow-y: hidden`) og hoppes over; der ruller siden. I
 * fullsidevisningen ruller rammen selv begge veier (#902), også når radene fyller høyden og rullefeltet er skjult
 * (`data-fylt`, #965): blir radene høyere i et drag, ruller den.
 */
export function loddrettRulleflate(el: HTMLElement): HTMLElement {
  for (let e: HTMLElement | null = el; e; e = e.parentElement) {
    const { overflowY } = getComputedStyle(e)
    if (overflowY === 'auto' || overflowY === 'scroll' || e.dataset.fylt !== undefined) return e
  }
  return (el.ownerDocument.scrollingElement as HTMLElement | null) ?? el.ownerDocument.documentElement
}

/**
 * Én akse i et drag med hånden: flaten som rulles, der pekeren sist var, resten av en avrundet rulling og hvor langt
 * flaten faktisk er rullet i draget (som Escape ruller tilbake).
 */
interface Akse {
  flate: HTMLElement
  side: 'scrollLeft' | 'scrollTop'
  peker: 'clientX' | 'clientY'
  forrige: number
  rest: number
  rullet: number
}

const akse = (flate: HTMLElement, side: Akse['side'], peker: Akse['peker'], e: PointerEvent): Akse => ({ flate, side, peker, forrige: e[peker], rest: 0, rullet: 0 })

/**
 * Flytter aksen med pekerens bevegelse siden forrige gang. Nettleseren runder rullingen til hele (eller halve)
 * piksler: resten tas med til neste bevegelse, så hånden følger pekeren nøyaktig også over mange små steg.
 */
function flyttAkse(a: Akse, e: PointerEvent) {
  const for_ = a.flate[a.side]
  const onsket = for_ - (e[a.peker] - a.forrige) + a.rest
  a.flate[a.side] = onsket
  a.rest = Math.max(-1, Math.min(1, onsket - a.flate[a.side]))
  a.rullet += a.flate[a.side] - for_
  a.forrige = e[a.peker]
}

/** Den vannrette rammen (`data-rull`) i kalenderen `rot` som `el` står i, eller `null`. */
const rammeFor = (rot: HTMLElement, el: EventTarget | null): HTMLElement | null => {
  const r = el instanceof Element ? el.closest<HTMLElement>('[data-rull]') : null
  return r && rot.contains(r) ? r : null
}

const iRutenettet = (el: EventTarget | null): boolean => !!gjelder && !!rammeFor(gjelder, el)

/**
 * Pågår en annen operasjon i kalenderen som et trykk med hånden ikke må blande seg i: en flytting (med mus eller med
 * tastaturet, `drag.ts`/`data-velger-mal`), en periodegest (`data-periodegest`) eller zoomen (`data-zoomer`).
 */
function annetPagar(): boolean {
  const r = document.documentElement
  return drar() || r.hasAttribute('data-periodegest') || r.hasAttribute('data-velger-mal') || !!gjelder?.querySelector('[data-zoomer]')
}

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
    /**
     * Draget med hånden: rammen vannrett og det som ruller loddrett (`Akse`). Rullingen flyttes med forskjellen fra
     * forrige bevegelse, ikke fra en fast start, så den fortsetter jevnt når tidslinjen tegner nye måneder og selv
     * justerer rullingen (vinduet, `tidslinjevindu.ts`); Escape ruller det samme tilbake.
     */
    let drag: { id: number; akser: readonly Akse[] } | null = null
    /** Mellomrom ble trykket mens noe annet pågikk: trykket svelges, men modusen kommer ikke før neste trykk. */
    let undertrykt = false
    /** Pekerne som er nede nå, også utenfor kalenderen: et trykk som ennå ikke er et drag, er et drag som kan begynne. */
    const nede = new Set<number>()
    let sluttet = 0
    /** Draget ble avbrutt med Escape mens knappen var nede: klikket når den slippes, svelges også. */
    let etterEscape = false

    const nullstill = () => {
      holdt = false
      undertrykt = false
      drag = null
      nede.clear()
      settModus(null)
    }
    const ned = (e: KeyboardEvent) => {
      if (e.key !== ' ') return
      if (holdt || undertrykt) {
        // Tasten som gjentas mens den holdes: ingen rulling, intet trykk på knappen med fokus.
        e.preventDefault()
        e.stopPropagation()
        return
      }
      if (!erPanoreringstast(e)) return
      e.preventDefault()
      e.stopPropagation()
      // Mens noe annet dras eller holdes (en periodegest, en flytting, zoomen, et trykk som kan bli et drag), kommer
      // ingen hånd: det som pågår, kan endre data, og hånden ville sagt «bare navigasjon» (#899).
      if (nede.size || annetPagar()) {
        undertrykt = true
        return
      }
      holdt = true
      if (!drag) settModus('klar')
    }
    const opp = (e: KeyboardEvent) => {
      if (e.key !== ' ' || !(holdt || undertrykt)) return
      // Ingen knapp trykkes når tasten slippes (Firefox trykker ved keyup).
      e.preventDefault()
      e.stopPropagation()
      undertrykt = false
      holdt = false
      if (!drag) settModus(null)
    }
    const pekerNed = (e: PointerEvent) => {
      etterEscape = false
      if (!modus) {
        nede.add(e.pointerId)
        return
      }
      const ramme = rammeFor(el, e.target)
      if (!ramme) return
      e.preventDefault()
      e.stopImmediatePropagation()
      if (drag || e.button !== 0) return
      drag = { id: e.pointerId, akser: [akse(ramme, 'scrollLeft', 'clientX', e), akse(loddrettRulleflate(ramme), 'scrollTop', 'clientY', e)] }
      settModus('drar')
    }
    const pekerFlytt = (e: PointerEvent) => {
      if (!drag || e.pointerId !== drag.id) return
      e.preventDefault()
      for (const a of drag.akser) flyttAkse(a, e)
    }
    const sluppet = (e: PointerEvent) => {
      nede.delete(e.pointerId)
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
      e.stopImmediatePropagation()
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
      for (const a of drag.akser) a.flate[a.side] -= a.rullet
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
    window.addEventListener('pointerup', sluppet, true)
    window.addEventListener('pointercancel', sluppet, true)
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
      window.removeEventListener('pointerup', sluppet, true)
      window.removeEventListener('pointercancel', sluppet, true)
      window.removeEventListener('click', klikk, true)
      window.removeEventListener('dblclick', klikk, true)
      window.removeEventListener('contextmenu', klikk, true)
      window.removeEventListener('blur', nullstill)
      document.removeEventListener('visibilitychange', skjult)
    }
  }, [rot, aktiv])
}
