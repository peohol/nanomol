/** Plass til filtrene Fremhev og medarbeiderne (arbeidsdel A). */
import type { Person, StatusDefinition } from '@delt/personal/types'
import type { Filter } from './visningsvalg'

export interface FiltervalgProps {
  filter: Filter
  settFilter: (f: Filter | ((f: Filter) => Filter)) => void
  /** Alle medarbeiderne i perioden, også de som er skjult. */
  folk: Person[]
  /** De aktive statusene, som kan fremheves. */
  statuser: StatusDefinition[]
}

export function Filtervalg(_: FiltervalgProps) {
  return null
}
