/** Plass til statusboblen (arbeidsdel B). */
import type { IsoDate, Person } from '@delt/personal/types'

export interface StatusbobleProps {
  /** Medarbeideren; uten: en dag i måneden, der medarbeideren velges først. */
  personId?: string
  dato: IsoDate
  anker: HTMLElement | null
  /** Medarbeiderne som vises, til valget av medarbeider. */
  folk: Person[]
  onLukk: () => void
  /** Åpne dagen i dagsvisningen. */
  onAapneDag: () => void
}

export function Statusboble(_: StatusbobleProps) {
  return null
}
