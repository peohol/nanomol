/**
 * Tidsrommet i vaktbelastningen (A-BEL-01; vakttallene i «Mine vakter» er
 * tatt bort, #687):
 * hurtigvalg i hele kalendermåneder som slutter på en gitt dag, eller et
 * selvvalgt tidsrom, og tidsrommet som lesbar norsk tekst med antall dager.
 */
import { addDays, addMonths, diffDays } from '@delt/personal/dates'
import type { IsoDate } from '@delt/personal/types'
import type { Trinnvalg } from '../components/Trinnbryter'

/** Hurtigvalgene (antall måneder) og det selvvalgte. */
export const TIDSROMVALG: readonly Trinnvalg<string>[] = [
  { verdi: '3', merke: '3 måneder' },
  { verdi: '12', merke: '12 måneder' },
  { verdi: 'selv', merke: 'Selvvalgt' },
]

/** Et lagret valg som ikke (lenger) finnes, gir det første hurtigvalget. */
export const gyldigTidsromvalg = (verdi: string): string => (TIDSROMVALG.some((v) => v.verdi === verdi) ? verdi : TIDSROMVALG[0]!.verdi)

/**
 * `maneder` hele kalendermåneder som slutter med `til`: fra dagen etter samme
 * dato `maneder` måneder før. Slutter `til` på siste dag i en måned, er det
 * hele måneder (30. nov. gir 1. sep.–30. nov.).
 */
export const manederTil = (til: IsoDate, maneder: number): { fra: IsoDate; til: IsoDate } => ({ fra: addMonths(addDays(til, 1), -maneder), til })

/** Tidsrommet etter valget: et hurtigvalg som slutter med `slutt`, eller det selvvalgte. */
export function valgtTidsrom(valg: { tidsrom: string; fra: IsoDate; til: IsoDate }, slutt: IsoDate): { fra: IsoDate; til: IsoDate } {
  const v = gyldigTidsromvalg(valg.tidsrom)
  return v === 'selv' ? { fra: valg.fra, til: valg.til } : manederTil(slutt, Number(v))
}

const DATOER = new Intl.DateTimeFormat('nb-NO', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' })
const utc = (d: IsoDate) => new Date(`${d}T00:00:00Z`)

/** «2. sep.–1. des. 2026», med begge årstallene når de er ulike, og én dato når tidsrommet er én dag. */
export const tidsromTekst = (fra: IsoDate, til: IsoDate): string => DATOER.formatRange(utc(fra), utc(til))

/** Antall kalenderdager i tidsrommet, begge dagene med. */
export const dagerI = (fra: IsoDate, til: IsoDate): number => diffDays(fra, til) + 1
