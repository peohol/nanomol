/**
 * Inngangene gestene i årsvisningen bruker (#860, felles kontrakt §2.4 og §3):
 * planen fra del B (`forhandsvis`) og slippet til del D
 * (`apnePeriodeendring`), begge fra periodeflyten. Uten periodeflyten er
 * gestene av, og årsvisningen virker som før med boblen og flyttingen.
 */
import { useMemo } from 'react'
import { usePeriodeflyt } from '../../perioder/Periodeflyt'
import type { Periodeinnganger } from './Periodegester'

export function usePeriodeinnganger(): Periodeinnganger | null {
  const { apnePeriodeendring, opptatt, forhandsvis } = usePeriodeflyt()
  return useMemo(() => (forhandsvis ? { forhandsvis, apne: apnePeriodeendring, opptatt } : null), [forhandsvis, apnePeriodeendring, opptatt])
}
