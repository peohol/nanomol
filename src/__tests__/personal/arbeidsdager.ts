/**
 * De felles datofunksjonene i personalkalenderens tester (docs/testing.md,
 * «Datoene i testene»): dager og uker regnet fra databasens «i dag», så
 * testene ikke avhenger av hvilken dato de kjøres (#665, #959). En helg eller
 * en helligdag skyver en dag frem til neste arbeidsdag, så to ulike
 * forskyvninger kan gi samme dag (for eksempel over påsken): trenger en test
 * flere dager, skal de hentes med {@link arbeidsdager}, {@link dagfordeler},
 * {@link ukefordeler} eller {@link datoplan}, som alltid gir ulike dager.
 */
import { addDays, diffDays, eachDay, holidaysForYear, weekdayIndex } from '@delt/personal/dates'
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

/** Datoene én prøve trenger, i hele uker fra en mandag (se {@link datoplan}). */
export interface Datobehov {
  /**
   * Dagene prøven skriver, flytter til eller tar ut, talt fra den første mandagen i reservasjonen: 0 er mandag,
   * 4 fredag, 5 lørdag og 7 mandagen etter.
   */
  readonly dager: readonly number[]
  /** Antall uker som reserveres: uten helligdager, og uten dager fra de andre prøvene i gruppen. */
  readonly uker: number
  /** Ukene ligger i sin helhet før i dag. */
  readonly forIDag?: true
  /** Det prøven skriver, har ingen slutt: resten av året seriene skrives for, holdes av i gruppen. */
  readonly utenSlutt?: true
}

/** Grupper av navngitte prøver. Prøver i ulike grupper kan ikke påvirke hverandre og kan få de samme datoene. */
export type Datogrupper = Readonly<Record<string, Readonly<Record<string, Datobehov>>>>

/** Prøvene i alle gruppene, med behovene sine. */
type Prover<G extends Datogrupper> = { [K in keyof G]: { [N in keyof G[K]]: [N, G[K][N]] }[keyof G[K]] }[keyof G]
type Provenavn<G extends Datogrupper> = Prover<G>[0] & string
type Behovet<G extends Datogrupper, N> = Extract<Prover<G>, [N, Datobehov]>[1]
/** Én dato per dag i behovet, så en prøve ikke kan bruke en dag den ikke har meldt fra om. */
type Datoer<D extends readonly number[]> = { -readonly [I in keyof D]: string }

/** Så langt frem de første ukene i en datoplan ligger: prøvene leser kalenderen to uker til hver side. */
const FORSTE_UKE = 14

/**
 * Datoene til alle prøvene i én testfil, fordelt samlet ut fra det hver av dem trenger. Hver gruppe har sin egen
 * {@link ukefordeler}, og prøvene i den får ukene sine etter hverandre i den rekkefølgen de står, så ingen skyver en
 * annen lenger frem enn plassen den selv bruker. Fordelingen avhenger bare av i dag, ikke av hvilke prøver som
 * kjøres. Et behov som ikke går opp (dager utenfor ukene, uker forbi året seriene skrives for, en prøve etter en
 * uten slutt), stopper med en feil.
 */
export function datoplan<const G extends Datogrupper>(iDag: () => string, grupper: G) {
  type Plass = { dager: string[]; fra: string; til: string }
  let plasser: Map<string, Plass> | undefined

  function fordel(): Map<string, Plass> {
    const ut = new Map<string, Plass>()
    for (const gruppe of Object.values(grupper)) {
      const fordeler = ukefordeler(iDag)
      let neste = FORSTE_UKE
      // Den første mandagen som er tatt før i dag; ukene før i dag fordeles bakover fra uka før denne.
      let tidligste = -7
      for (const [navn, { dager, uker, forIDag, utenSlutt }] of Object.entries(gruppe)) {
        if (ut.has(navn)) throw new Error(`To prøver i datoplanen heter «${navn}».`)
        if (!dager.length || dager.some((n) => !Number.isInteger(n) || n < 0 || n >= 7 * uker)) throw new Error(`Dagene til «${navn}» ligger ikke i de ${uker} ukene den reserverer.`)
        const fra = fordeler.mandag(forIDag ? tidligste - 7 * uker : neste, uker)
        const til = addDays(fra, 7 * uker - 1)
        if (forIDag) tidligste = diffDays(iDag(), fra)
        else neste = diffDays(iDag(), til) + 1
        if (utenSlutt) fordeler.holdAv(eachDay(addDays(til, 1), addDays(iDag(), SERIEHORISONT_DAGER)))
        ut.set(navn, { dager: dager.map((n) => addDays(fra, n)), fra, til })
      }
    }
    return ut
  }
  const plass = (navn: string): Plass => {
    const p = (plasser ??= fordel()).get(navn)
    if (!p) throw new Error(`Ingen prøve i datoplanen heter «${navn}».`)
    return p
  }
  return {
    /** Datoene prøven har meldt fra om, i den rekkefølgen de står i behovet. */
    dager: <N extends Provenavn<G>>(navn: N) => [...plass(navn).dager] as Datoer<Behovet<G, N>['dager']>,
    /** Den første og siste dagen i ukene som er reservert for prøven. */
    uker: (navn: Provenavn<G>) => ({ fra: plass(navn).fra, til: plass(navn).til }),
  }
}
