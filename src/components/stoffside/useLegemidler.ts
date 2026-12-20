import type { Legemiddelutvalg } from '../../legemiddeldata/lesing'
import { medOktlager } from '../../legemiddeldata/oktlager'
import { byggPreparatvisning, type Preparatvisning } from '../../legemiddeldata/preparatmodell'
import { useFaginnholdskilde } from './Faginnholdskilde'
import { useKilde, type Kildetilstand } from './useKilde'

export type Legemiddeltilstand = Kildetilstand<Legemiddelutvalg, Preparatvisning>

/**
 * Legemiddeldataene for virkestoffene siden er koblet til, og preparatene
 * gruppert slik seksjonen viser dem. `ingen` når siden ikke er koblet, eller
 * appen er satt opp uten legemiddeldataene. Et svar som nettopp er lest for
 * den samme koblingen, brukes igjen (`oktlager.ts`).
 */
export function useLegemidler(koblet: readonly string[]): Legemiddeltilstand {
  return useKilde(medOktlager(useFaginnholdskilde().legemidler), koblet, byggPreparatvisning).tilstand
}
