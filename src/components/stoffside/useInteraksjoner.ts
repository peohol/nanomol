import { useMemo } from 'react'
import { byggInteraksjoner, type Interaksjonsoversikt } from '../../legemiddeldata/interaksjoner'
import type { Sideinteraksjoner } from '../../legemiddeldata/lesing'
import { medOktlager } from '../../legemiddeldata/oktlager'
import { useFaginnholdskilde } from './Faginnholdskilde'
import { useKilde, type Kildeleser, type Kildetilstand } from './useKilde'
import type { Legemiddeltilstand } from './useLegemidler'

export type Interaksjonstilstand = Kildetilstand<Sideinteraksjoner, Interaksjonsoversikt>

const LASTER = { status: 'laster' } as const

/** Oversikten bygges på nøklene databasen slo opp på, som følger med svaret. */
const bygg = (svar: Sideinteraksjoner): Interaksjonsoversikt => byggInteraksjoner(svar, svar.nokler)

/**
 * Interaksjonene for virkestoffene siden er koblet til. Databasen finner selv
 * ATC-kodene til preparatene, så lesingen starter samtidig med preparatene og
 * venter ikke på svaret derfra. `ingen` når siden ikke er koblet, eller appen
 * er satt opp uten legemiddeldataene. Et svar som nettopp er lest for den
 * samme koblingen, brukes igjen (`oktlager.ts`).
 *
 * Seksjonen viser dem likevel først når preparatene også er hentet, og `feil`
 * også når preparatene ikke kunne hentes: FEST som kilde, med datoen kopien
 * ble kontrollert, kommer med preparatene.
 */
export function useInteraksjoner(legemidler: Legemiddeltilstand, koblet: readonly string[]): Interaksjonstilstand {
  const kilde = medOktlager(useFaginnholdskilde().legemidler)
  const leser = useMemo<Kildeleser<Sideinteraksjoner> | undefined>(() => kilde && { les: kilde.interaksjoner }, [kilde])
  const { tilstand } = useKilde(leser, koblet, bygg)
  if (legemidler.status === 'feil') return legemidler
  if (legemidler.status === 'laster') return LASTER
  return tilstand
}
