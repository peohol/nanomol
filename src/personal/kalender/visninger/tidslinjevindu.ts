/**
 * Utsnittet av tidslinjen som tegnes (#894). Tidslinjen har ingen start og
 * slutt, men bare noen måneder rundt det som vises, står i rutenettet: et
 * vindu av hele måneder rundt den synlige dagen (`tidslinjevindu`). Vinduet
 * flyttes først når den synlige dagen nærmer seg en kant (`flyttVindu`), og
 * først når månedene det trenger, er hentet; månedene utenfor hentes på
 * forhånd (`forhentet`), så det sjelden må ventes. Når vinduet flyttes,
 * holder tidslinjen dagen som sto ved venstre kant, på samme sted
 * (`Tidslinje.tsx`), så det ikke synes.
 *
 * Grensene er satt så det som tegnes, er mindre enn et helt år (raskere enn
 * årsvisningen var), og så aktivitetene og forløpene for vinduet med
 * forhåndshentingen holder seg innenfor databasens 400 dager.
 */
import { useEffect, useMemo, useState } from 'react'
import { addMonths, endOfMonth, startOfMonth } from '@delt/personal/dates'
import type { IsoDate } from '@delt/personal/types'

export interface Tidsrom {
  fra: IsoDate
  til: IsoDate
}

/** Hele måneder før og etter den synlige dagens måned i et nytt vindu. */
const FOER = 3
const ETTER = 6
/** Vinduet flyttes når den synlige dagen står i den første måneden, eller i en av de `HOYRE` siste. */
const HOYRE = 3
/** Måneder som hentes utenfor vinduet (registreringene), og for aktivitetene (høyst 400 dager til sammen). */
const FORHENT = 4
const AKTIVITETER = 1

const maneder = (d: IsoDate, fra: number, til: number): Tidsrom => {
  const m = startOfMonth(d)
  return { fra: addMonths(m, fra), til: endOfMonth(addMonths(m, til)) }
}

/** Vinduet rundt dagen `d`. */
export const tidslinjevindu = (d: IsoDate): Tidsrom => maneder(d, -FOER, ETTER)

/**
 * Vinduet når den synlige dagen er `d`: det samme så lenge dagen står godt
 * inne i det, ellers et nytt rundt dagen. Uten vindu: et nytt.
 */
export function flyttVindu(v: Tidsrom | null, d: IsoDate): Tidsrom {
  if (v && d >= addMonths(startOfMonth(v.fra), 1) && d <= endOfMonth(addMonths(startOfMonth(v.til), -HOYRE))) return v
  return tidslinjevindu(d)
}

/** Vinduet med `n` hele måneder til på hver side. */
export const utvidet = (v: Tidsrom, n: number): Tidsrom => ({ fra: addMonths(startOfMonth(v.fra), -n), til: endOfMonth(addMonths(startOfMonth(v.til), n)) })

/**
 * Er en gest, en flytting, en periodeendring eller en zoom i gang i kalenderen? Da står vinduet stille til den er
 * ferdig: de har målt kolonnene som står nå.
 */
function opptatt(): boolean {
  if (typeof document === 'undefined') return false
  return document.documentElement.hasAttribute('data-drar') || !!document.querySelector('.periodegester:not([aria-hidden]), [data-zoomer]')
}

/** Hvor ofte et vindu som venter på en gest, prøves igjen. */
const VENT_MS = 300

/**
 * Vinduet tidslinjen viser (`vist`, null til det første er hentet) og det
 * som skal hentes, for dagen `dag` (den synlige, eller den man har gått
 * til). `hentet` sier om et tidsrom er hentet. Uten `aktiv` (en annen
 * visning) glemmes vinduet.
 */
export function useTidslinjevindu(dag: IsoDate, hentet: (fra: IsoDate, til: IsoDate) => boolean, aktiv: boolean) {
  const [vist, settVist] = useState<Tidsrom | null>(null)
  const [forsok, settForsok] = useState(0)
  const forrige = aktiv ? vist : null
  const neste = flyttVindu(forrige, dag)
  const klar = hentet(neste.fra, neste.til)
  useEffect(() => {
    if (!aktiv) {
      settVist(null)
      return
    }
    if (neste === forrige || !klar) return
    if (forrige && opptatt()) {
      const t = window.setTimeout(() => settForsok((n) => n + 1), VENT_MS)
      return () => window.clearTimeout(t)
    }
    settVist(neste)
  }, [aktiv, neste.fra, neste.til, klar, forsok]) // eslint-disable-line react-hooks/exhaustive-deps
  return useMemo(
    () => ({
      vist: forrige,
      /** Registreringene som hentes: bare vinduet første gang, så det vises raskt, deretter også månedene rundt. */
      hent: forrige ? utvidet(neste, FORHENT) : neste,
      /** Aktivitetene som hentes (høyst 400 dager). */
      aktiviteter: utvidet(neste, AKTIVITETER),
    }),
    [forrige, neste.fra, neste.til], // eslint-disable-line react-hooks/exhaustive-deps
  )
}
