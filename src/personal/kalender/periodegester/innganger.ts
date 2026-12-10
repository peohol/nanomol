/**
 * Inngangene gestene i årsvisningen bruker (#860, felles kontrakt §2.4 og §3):
 * planen fra del B (`usePeriodeendring().forhandsvis`) og slippet til del D
 * (`usePeriodeflyt().apnePeriodeendring`). Uten dem (`null`) er gestene av, og
 * årsvisningen virker som før med boblen og flyttingen (kontrakten §6: C
 * aktiveres først når B er på `main`).
 */
import type { Periodeinnganger } from './Periodegester'

export function usePeriodeinnganger(): Periodeinnganger | null {
  return null
}
