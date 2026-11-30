/**
 * Tekstene etter en endring, felles for statusboblen, flervalg og flyttingen:
 * hva som ble gjort, og hvilke vakter som blir udekket.
 */
import type { CoverageEffect } from '@delt/personal/rules'
import { dato } from './visning'

/** «a», «a og b», «a, b og c». */
export function liste(items: readonly string[]): string {
  return items.length <= 1 ? items.join('') : `${items.slice(0, -1).join(', ')} og ${items[items.length - 1]}`
}

export const udekketListe = (u: readonly CoverageEffect[]): string => liste(u.map((x) => `${x.statusName} ${dato.dagMnd(x.date)}`))

/** Meldingen etter en lagret endring: advarsel når en vakt blir udekket. */
export function endringsmelding(label: string, udekket: readonly CoverageEffect[]): { text: string; tone: 'success' | 'warning' } {
  const hode = /[.!?…]$/.test(label) ? label : `${label}.`
  return udekket.length ? { text: `${hode} ${udekketListe(udekket)} blir udekket.`, tone: 'warning' } : { text: hode, tone: 'success' }
}
