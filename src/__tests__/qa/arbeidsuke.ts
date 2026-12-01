/**
 * Perioden nettleserforløpet i personalkalenderen (`personalarbeidsforlop.ts`)
 * går over, uavhengig av dagen det kjøres: mandag–fredag i den første hele
 * arbeidsuka etter i dag uten helligdag og innenfor én måned. Da står alle de
 * fem dagene i samme uke og samme måned i kalenderen, og navigeringen dit er
 * et kjent antall steg ({@link ukerMellom}, {@link manederMellom}).
 */
import { addDays, diffDays, holidaysForYear, startOfWeek } from '@delt/personal/dates'
import type { IsoDate } from '@delt/personal/types'

/** Så mange uker frem letes det etter en hel arbeidsuke. */
const MAKS_UKER = 26

const helligdag = (d: IsoDate) => holidaysForYear(Number(d.slice(0, 4))).has(d)

/** Mandag–fredag i den første hele arbeidsuka etter `iDag` (se over). */
export function arbeidsuke(iDag: IsoDate): [IsoDate, IsoDate, IsoDate, IsoDate, IsoDate] {
  for (let uke = 1; uke <= MAKS_UKER; uke++) {
    const mandag = addDays(startOfWeek(iDag), 7 * uke)
    const dager = [0, 1, 2, 3, 4].map((n) => addDays(mandag, n)) as [IsoDate, IsoDate, IsoDate, IsoDate, IsoDate]
    if (!dager.some(helligdag) && dager[4].slice(0, 7) === mandag.slice(0, 7)) return dager
  }
  throw new Error(`ingen hel arbeidsuke innen ${MAKS_UKER} uker etter ${iDag}`)
}

/** Hvor mange uker (mandag til mandag) det er fra uka med `fra` til uka med `til`. */
export const ukerMellom = (fra: IsoDate, til: IsoDate): number => diffDays(startOfWeek(fra), startOfWeek(til)) / 7

/** Hvor mange måneder det er fra måneden med `fra` til måneden med `til`. */
export const manederMellom = (fra: IsoDate, til: IsoDate): number =>
  (Number(til.slice(0, 4)) - Number(fra.slice(0, 4))) * 12 + Number(til.slice(5, 7)) - Number(fra.slice(5, 7))
