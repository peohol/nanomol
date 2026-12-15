/**
 * Utsnittet av tidslinjen som tegnes (#894). Tidslinjen har ingen start og
 * slutt, men bare noen måneder rundt det som vises, står i rutenettet: et
 * vindu av hele måneder rundt det synlige. Tidslinjen melder det synlige
 * (fra dagen ved venstre kant til dagen ved høyre) i hver bilderute mens det
 * rulles, og vinduet flyttes før det synlige når en ende (`flyttVindu`),
 * uansett bredden på skjermen, helgen og zoomen. Det nye vinduet vises først
 * når månedene det trenger, er hentet; månedene rundt hentes på forhånd, så
 * det sjelden må ventes. Når vinduet flyttes, holder tidslinjen dagen som sto
 * ved venstre kant, på samme sted (`Tidslinje.tsx`), så det ikke synes. Må
 * det likevel ventes, sier `laster` hvor, og tidslinjen viser venteindikatoren
 * ved den kanten (#974).
 *
 * Mens håndtaket i rullefeltet dras, står vinduet stille (`useRullefeltdrag`,
 * #949): nettleseren setter da rullingen etter hvor pekeren står i feltet, så
 * ankeret ville bli rullet tilbake ved neste pekerbevegelse, til en dato
 * måneder lenger bak eller frem, og vinduet ville flyttes igjen og igjen.
 * Feltet dekker vinduet som sto da man begynte å dra; når det slippes,
 * flyttes vinduet, og man kan dra videre.
 *
 * Med en vanlig skjerm er vinduet under et år (raskere enn årsvisningen var);
 * forløpene og aktivitetene hentes i biter på høyst 400 dager når det er
 * større.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from 'react'
import { addMonths, endOfMonth, startOfMonth } from '@delt/personal/dates'
import type { IsoDate } from '@delt/personal/types'

export interface Tidsrom {
  fra: IsoDate
  til: IsoDate
}

/** Hele måneder bak og foran det synlige i et nytt vindu (i rulleretningen er det foran). */
const BAK = 3
const FORAN = 6
/** Vinduet flyttes når det er færre hele måneder enn så mellom det synlige og en av vinduets ender. */
const GRENSE = 2
/** Måneder som hentes utenfor vinduet (registreringene), og for aktivitetene. */
const FORHENT = 4
const AKTIVITETER = 1

/**
 * Vinduet rundt det synlige `u`: `BAK` hele måneder bak og `FORAN` foran i retningen (1 fremover, -1 bakover), eller
 * `BAK` på begge sider (0, når det synlige er bredere enn vinduet).
 */
function vindu(u: Tidsrom, retning: 1 | 0 | -1): Tidsrom {
  const for_ = retning < 0 ? FORAN : BAK
  const etter = retning > 0 ? FORAN : BAK
  return { fra: addMonths(startOfMonth(u.fra), -for_), til: endOfMonth(addMonths(startOfMonth(u.til), etter)) }
}

/** Vinduet rundt dagen `d` (den synlige dagen ved venstre kant): mest plass fremover. */
export const tidslinjevindu = (d: IsoDate): Tidsrom => vindu({ fra: d, til: d }, 1)

/**
 * Vinduet når `u` er det synlige, fra dagen ved venstre kant til dagen ved høyre: det samme så lenge det er minst
 * `GRENSE` hele måneder til begge endene, ellers et nytt med mest plass i retningen det synlige nærmer seg. Det
 * regnes fra begge kantene, så det virker like godt på en bred skjerm, med helgen skjult og zoomet ut.
 */
export function flyttVindu(v: Tidsrom | null, u: Tidsrom): Tidsrom {
  if (!v) return vindu(u, 1)
  const foran = u.til > endOfMonth(addMonths(startOfMonth(v.til), -GRENSE))
  const bak = u.fra < addMonths(startOfMonth(v.fra), GRENSE)
  if (!foran && !bak) return v
  return vindu(u, foran && bak ? 0 : foran ? 1 : -1)
}

/** Vinduet med `n` hele måneder til på hver side. */
export const utvidet = (v: Tidsrom, n: number): Tidsrom => ({ fra: addMonths(startOfMonth(v.fra), -n), til: endOfMonth(addMonths(startOfMonth(v.til), n)) })

const like = (a: Tidsrom | null, b: Tidsrom | null) => a === b || (!!a && !!b && a.fra === b.fra && a.til === b.til)

/** Satt på tidslinjens ramme mens håndtaket i rullefeltet dras. */
const RULLEFELT = 'data-rullefelt'

/**
 * Er en gest, en flytting, en periodeendring, en zoom eller et drag i rullefeltet i gang i kalenderen? Da står vinduet
 * stille til den er ferdig: de har målt kolonnene som står nå, og rullefeltet tar rullingen fra pekeren.
 */
function opptatt(): boolean {
  if (typeof document === 'undefined') return false
  return document.documentElement.hasAttribute('data-drar') || !!document.querySelector(`.periodegester:not([aria-hidden]), [data-zoomer], [${RULLEFELT}]`)
}

/**
 * Merker `ramme` mens rullefeltet dras: et trykk rett på rammen og ikke på innholdet er i rullefeltet. Merket fjernes
 * når pekeren slippes, avbrytes eller beveger seg uten knapp (nettleseren melder ikke alltid at et drag i rullefeltet
 * er sluppet), og når vinduet mister fokus.
 */
export function useRullefeltdrag(ramme: RefObject<HTMLElement>) {
  useEffect(() => {
    const r = ramme.current
    if (!r) return
    const slipp = () => r.removeAttribute(RULLEFELT)
    const ned = (e: PointerEvent) => {
      if (e.target === r) r.setAttribute(RULLEFELT, '')
    }
    const flytt = (e: PointerEvent) => {
      if (!e.buttons && r.hasAttribute(RULLEFELT)) slipp()
    }
    r.addEventListener('pointerdown', ned)
    window.addEventListener('pointerup', slipp, true)
    window.addEventListener('pointercancel', slipp, true)
    window.addEventListener('pointermove', flytt, true)
    window.addEventListener('blur', slipp)
    return () => {
      slipp()
      r.removeEventListener('pointerdown', ned)
      window.removeEventListener('pointerup', slipp, true)
      window.removeEventListener('pointercancel', slipp, true)
      window.removeEventListener('pointermove', flytt, true)
      window.removeEventListener('blur', slipp)
    }
  }, [ramme])
}

/** Hvor ofte et vindu som venter på en gest, prøves igjen. */
const VENT_MS = 300

/**
 * Et nytt vindu som venter på at månedene det trenger, hentes: i hvilken retning det ligger (-1 bakover, 1 fremover),
 * og om det er et hopp til en dato utenfor vinduet (`hopp`) eller rullingen som har nådd en ende.
 */
export interface Vinduslasting {
  retning: 1 | -1
  hopp: boolean
}

/**
 * Vinduet tidslinjen viser (`vist`, null til det første er hentet) og det som skal hentes. Et nytt vindu ønskes når
 * tidslinjen melder at det synlige nærmer seg en ende (`meld`, i hver bilderute mens det rulles), og når kalenderen
 * går til en dato utenfor vinduet (`dag`: hurtignavigasjonen, Forrige/Neste, I dag, en annen visning). Det ønskede
 * vinduet vises når det er hentet; imens sier `laster` hvor det ligger, så tidslinjen kan vise venteindikatoren der.
 * `hentet` sier om et tidsrom er hentet. Uten `aktiv` (en annen visning) glemmes vinduet.
 */
export function useTidslinjevindu(dag: IsoDate, hentet: (fra: IsoDate, til: IsoDate) => boolean, aktiv: boolean) {
  const [vist, settVist] = useState<Tidsrom | null>(null)
  const [onsket, settOnsket] = useState<(Tidsrom & { hopp?: boolean }) | null>(null)
  const [forsok, settForsok] = useState(0)
  const forrige = aktiv ? vist : null
  const sist = useRef(forrige)
  sist.current = forrige

  // En ny dato utenfor vinduet er en navigering: et nytt vindu rundt den.
  const [kjentDag, settKjentDag] = useState(dag)
  if (dag !== kjentDag) {
    settKjentDag(dag)
    if (forrige && (dag < forrige.fra || dag > forrige.til)) settOnsket({ ...tidslinjevindu(dag), hopp: true })
  }

  const neste = (aktiv && onsket) || forrige || tidslinjevindu(dag)
  const klar = hentet(neste.fra, neste.til)
  useEffect(() => {
    if (!aktiv) {
      settVist(null)
      settOnsket(null)
      return
    }
    if (like(neste, forrige) || !klar) return
    if (forrige && opptatt()) {
      const t = window.setTimeout(() => settForsok((n) => n + 1), VENT_MS)
      return () => window.clearTimeout(t)
    }
    settVist({ fra: neste.fra, til: neste.til })
    settOnsket(null)
  }, [aktiv, neste.fra, neste.til, klar, forsok]) // eslint-disable-line react-hooks/exhaustive-deps

  /** Tidslinjen melder det synlige; et nytt vindu ønskes bare når det trengs, så det tegnes sjelden på nytt. */
  const meld = useCallback((u: Tidsrom) => {
    const v = sist.current
    if (!v) return
    const ny = flyttVindu(v, u)
    settOnsket((f) => (ny === v ? f : like(f, ny) ? f : ny))
  }, [])

  const venter = !!forrige && !!onsket && aktiv && !klar && !like(onsket, forrige)
  const retning = venter && onsket!.fra > forrige!.fra ? 1 : -1
  const hopp = venter && !!onsket!.hopp
  return useMemo(
    () => ({
      vist: forrige,
      meld,
      /** Det nye vinduet som venter på data, eller null. */
      laster: venter ? ({ retning, hopp } satisfies Vinduslasting) : null,
      /** Registreringene som hentes: bare vinduet første gang, så det vises raskt, deretter også månedene rundt. */
      hent: forrige ? utvidet(neste, FORHENT) : neste,
      /** Aktivitetene som hentes. */
      aktiviteter: utvidet(neste, AKTIVITETER),
    }),
    [forrige, neste.fra, neste.til, meld, venter, retning, hopp], // eslint-disable-line react-hooks/exhaustive-deps
  )
}
