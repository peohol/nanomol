/** Plass til flervalget (arbeidsdel B). */
import type { Cell } from '@delt/personal/rules'

export interface FlervalgslinjeProps {
  valgte: Cell[]
  /** Tømmer utvalget. */
  tom: () => void
  /** Avslutter flervalget. */
  avslutt: () => void
}

export function Flervalgslinje(_: FlervalgslinjeProps) {
  return null
}
