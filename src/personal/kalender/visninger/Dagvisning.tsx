/** Plass til dagsvisningen (arbeidsdel A). */
import type { IsoDate } from '@delt/personal/types'
import type { Cellehandlinger } from '../cellehandlinger'
import type { Visningsvalg } from '../visningsvalg'

export interface DagvisningProps {
  dag: IsoDate
  ctx: Cellehandlinger
  /** Inndelingen og sorteringen, lagret på kontoen. */
  valg: Visningsvalg['dag']
  endreValg: (dag: Visningsvalg['dag']) => void
}

export function Dagvisning(_: DagvisningProps) {
  return null
}
