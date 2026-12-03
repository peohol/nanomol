/**
 * Arbeidsdager regnet fra «i dag» i databasetestene, så testene ikke avhenger
 * av hvilken dato de kjøres (#665). En helg eller en helligdag skyver en dag
 * frem til neste arbeidsdag, så to ulike forskyvninger kan gi samme dag (for
 * eksempel over påsken): trenger en test flere dager, skal de hentes med
 * {@link arbeidsdager}, som alltid gir ulike dager.
 */
import { addDays, holidaysForYear, weekdayIndex } from '@delt/personal/dates'

/** Den første hverdagen uten helligdag fra og med `dato`. */
export function arbeidsdagFra(dato: string): string {
  let d = dato
  while (weekdayIndex(d) >= 5 || holidaysForYear(Number(d.slice(0, 4))).has(d)) d = addDays(d, 1)
  return d
}

/** Arbeidsdagen minst `n` dager etter `iDag`. */
export const arbeidsdag = (iDag: string, n: number) => arbeidsdagFra(addDays(iDag, n))

/**
 * Arbeidsdagene minst `forskyvninger` dager etter `iDag` (i stigende
 * rekkefølge), alltid ulike: faller en på samme dag som den før, skyves den
 * til neste arbeidsdag.
 */
export function ulikeArbeidsdager(iDag: string, forskyvninger: readonly number[]): string[] {
  const ut: string[] = []
  for (const n of forskyvninger) {
    const minst = addDays(iDag, n)
    const forrige = ut.at(-1)
    ut.push(arbeidsdagFra(forrige !== undefined && forrige >= minst ? addDays(forrige, 1) : minst))
  }
  return ut
}

/** `n` ulike arbeidsdager etter hverandre, den første minst `fra` dager etter `iDag`. */
export const arbeidsdager = (iDag: string, fra: number, n: number) => ulikeArbeidsdager(iDag, Array<number>(n).fill(fra))
