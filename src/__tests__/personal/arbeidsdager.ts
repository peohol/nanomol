/**
 * De felles datofunksjonene i personalkalenderens tester (docs/testing.md,
 * «Datoene i testene»): dager og uker regnet fra databasens «i dag», så
 * testene ikke avhenger av hvilken dato de kjøres (#665, #959). En helg eller
 * en helligdag skyver en dag frem til neste arbeidsdag, så to ulike
 * forskyvninger kan gi samme dag (for eksempel over påsken): trenger en test
 * flere dager, skal de hentes med {@link arbeidsdager}, {@link dagfordeler}
 * eller {@link ukefordeler}, som alltid gir ulike dager.
 */
import { addDays, eachDay, holidaysForYear, weekdayIndex } from '@delt/personal/dates'
import { SERIEHORISONT_DAGER } from '@delt/personal/statusserier'

/** Om datoen er en norsk helligdag, uansett ukedag. */
export const helligdag = (d: string) => holidaysForYear(Number(d.slice(0, 4))).has(d)

/** Den første hverdagen uten helligdag fra og med `dato`, fremover (eller bakover med `retning` -1). */
export function arbeidsdagFra(dato: string, retning: 1 | -1 = 1): string {
  let d = dato
  while (weekdayIndex(d) >= 5 || helligdag(d)) d = addDays(d, retning)
  return d
}

/** Arbeidsdagen minst `n` dager etter `iDag` (eller den siste før, med `retning` -1). */
export const arbeidsdag = (iDag: string, n: number, retning: 1 | -1 = 1) => arbeidsdagFra(addDays(iDag, n), retning)

/**
 * Den første helligdagen på en hverdag minst `fra` dager etter `iDag` der den
 * samme ukedagen uka før og uka etter er arbeidsdager (#1159): en ukentlig
 * gjentakelse fra uka før treffer da helligdagen og ingen annen fridag. Andre
 * påskedag og andre pinsedag er alltid slike, så det finnes en hvert år.
 */
export function helligdagMellomArbeidsdager(iDag: string, fra = 8): string {
  for (let d = addDays(iDag, fra); d <= addDays(iDag, SERIEHORISONT_DAGER - 8); d = addDays(d, 1))
    if (weekdayIndex(d) < 5 && helligdag(d) && [-7, 7].every((n) => arbeidsdagFra(addDays(d, n)) === addDays(d, n))) return d
  throw new Error('Ingen helligdag på en hverdag med arbeidsdager uka før og etter det neste året.')
}

/** Om datoen er en fridag i standardkalenderen: helg eller helligdag. */
export const erFridag = (d: string): boolean => weekdayIndex(d) >= 5 || helligdag(d)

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

/**
 * `n` arbeidsdager etter hverandre i stigende rekkefølge: den første minst `fra` dager etter `iDag`, eller, med
 * `retning` -1, de `n` siste fra og med `fra` dager etter (før) `iDag` og bakover.
 */
export function arbeidsdager(iDag: string, fra: number, n: number, retning: 1 | -1 = 1): string[] {
  const ut = [arbeidsdag(iDag, fra, retning)]
  while (ut.length < n) ut.push(arbeidsdagFra(addDays(ut.at(-1)!, retning), retning))
  return retning === 1 ? ut : ut.reverse()
}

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
 *
 * Prøver som ikke kan påvirke hverandre (for eksempel med hver sin
 * medarbeider), kan ha hver sin fordeler, så ukene ikke skyves lenger frem enn
 * nødvendig. Uker frem ligger alltid innenfor året seriene skrives for
 * (`SERIEHORISONT_DAGER`), og uker før i dag ligger i sin helhet før i dag;
 * ellers stopper fordeleren prøven med en feil som sier det. Datoer en prøve
 * velger selv (faste datoer, en serie uten slutt eller utenfor året), holdes
 * av med `holdAv`.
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
        const grense = n < 0 ? addDays(iDag(), -1) : addDays(iDag(), SERIEHORISONT_DAGER)
        if (til > grense)
          throw new Error(
            n < 0
              ? `Ukene fra ${d} (${n} dager, ${uker} uker) går ikke helt før i dag (${iDag()}): velg en mindre forskyvning.`
              : `Ukene fra ${d} (${n} dager, ${uker} uker) går forbi året seriene skrives for (til ${grense}): velg en mindre forskyvning, eller hold av datoene selv.`,
          )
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
