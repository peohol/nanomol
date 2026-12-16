/**
 * Arbeidsdager regnet fra «i dag» i databasetestene, så testene ikke avhenger
 * av hvilken dato de kjøres (#665). En helg eller en helligdag skyver en dag
 * frem til neste arbeidsdag, så to ulike forskyvninger kan gi samme dag (for
 * eksempel over påsken): trenger en test flere dager, skal de hentes med
 * {@link arbeidsdager}, som alltid gir ulike dager.
 */
import { addDays, eachDay, holidaysForYear, weekdayIndex } from '@delt/personal/dates'

const helligdag = (d: string) => holidaysForYear(Number(d.slice(0, 4))).has(d)

/** Den første hverdagen uten helligdag fra og med `dato`. */
export function arbeidsdagFra(dato: string): string {
  let d = dato
  while (weekdayIndex(d) >= 5 || helligdag(d)) d = addDays(d, 1)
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

/**
 * Deler ut arbeidsdager til prøvene i én testfil. Helligdager og helger skyver
 * ulike forskyvninger til den samme dagen (i julen 2026 gir både 9 og 10 dager
 * frem fra 16. desember mandag 28. desember), og en prøve møter da det en annen
 * har lagt inn for den samme medarbeideren. Her får den samme forskyvningen
 * alltid den samme dagen, og to ulike forskyvninger aldri den samme, uansett
 * hvilken dato prøvene kjøres.
 */
export function dagfordeler(iDag: () => string) {
  const delt = new Map<number, string>()
  const opptatt = new Set<string>()
  /** Den første arbeidsdagen minst `n` dager etter i dag som ikke er delt ut til en annen forskyvning. */
  return (n: number): string => {
    const kjent = delt.get(n)
    if (kjent) return kjent
    let d = arbeidsdagFra(addDays(iDag(), n))
    while (opptatt.has(d)) d = arbeidsdagFra(addDays(d, 1))
    opptatt.add(d)
    delt.set(n, d)
    return d
  }
}

/**
 * Deler ut uker til prøvene i én testfil. Helligdager skyver ukene sammen
 * (rundt jul, i påsken og i mai), så to ulike forskyvninger kan havne på den
 * samme mandagen, og en prøve møter da det en annen har lagt inn for den
 * samme medarbeideren. Her får den samme forskyvningen alltid den samme uka,
 * og to ulike forskyvninger aldri uker som overlapper, uansett hvilken dato
 * prøvene kjøres.
 */
export function ukefordeler(iDag: () => string, standardUker = 2) {
  const delt = new Map<string, string>()
  const opptatt: { fra: string; til: string }[] = []
  const ledig = (fra: string, til: string) => !opptatt.some((x) => x.fra <= til && fra <= x.til)
  return {
    /**
     * En mandag minst `n` dager etter i dag der de `uker` ukene fra den er uten helligdager og ikke delt ut til
     * en annen forskyvning. Med negativ `n`: den første slike mandagen fra `n` dager før i dag, og derfra bakover.
     */
    mandag(n: number, uker = standardUker): string {
      const nokkel = `${n}|${uker}`
      const kjent = delt.get(nokkel)
      if (kjent) return kjent
      let d = addDays(iDag(), n)
      while (weekdayIndex(d) !== 0) d = addDays(d, 1)
      for (; ; d = addDays(d, n < 0 ? -7 : 7)) {
        const til = addDays(d, 7 * uker - 1)
        if (!ledig(d, til) || eachDay(d, til).some(helligdag)) continue
        opptatt.push({ fra: d, til })
        delt.set(nokkel, d)
        return d
      }
    },
    /** Om ingen av datoene er delt ut eller holdt av. */
    ledige: (datoer: readonly string[]) => datoer.every((d) => ledig(d, d)),
    /** Holder datoene av for en prøve som velger dem selv, så ingen uke deles ut over dem. */
    holdAv(datoer: readonly string[]) {
      for (const d of datoer) opptatt.push({ fra: d, til: d })
    },
  }
}
