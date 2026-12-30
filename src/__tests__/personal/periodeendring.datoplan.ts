/**
 * Datoene i periodeendring.db.test.ts: hver prøve med det den trenger, brukt både av databasetestene og av de rene
 * datotestene i arbeidsdager.test.ts, som prøver hele planen for hver kalenderdag over flere år (docs/testing.md,
 * «Datoene i testene»). En ny prøve i testfila får en linje her og er da med i begge.
 *
 * En gruppe er prøver som kan påvirke hverandre. En vakt kan bare stå hos én om gangen, så alle prøvene med vakter,
 * kladden og publisert omfang hører sammen, også når de gjelder ulike medarbeidere. De andre gruppene har hver sin
 * medarbeider som ingen andre prøver bruker, og bare statuser som ikke tas fra andre.
 *
 * Ukene er uten helligdager, så helgen er den eneste fridagen i dem. En prøve som går over en helg, eller som
 * slutter fredag med ferie, tar også uka etter: helgen fylles når det er ferie på begge sider av den, så ferien til
 * den neste prøven kan ikke begynne mandagen etter.
 */
import type { Datogrupper } from './arbeidsdager'

const MANDAG_FREDAG = [0, 1, 2, 3, 4] as const
/** Fredag og mandagen etter: vakten eller opplæringen går over helgen. */
const FREDAG_MANDAG = [4, 7] as const
/** Torsdag–onsdag over en helg: to arbeidsdager foran helgen, og tre etter. */
const OVER_HELGEN = [3, 4, 5, 6, 7, 8, 9] as const

export const PERIODEENDRING_DATOER = {
  /** Vaktene, kladden og publisert omfang: Alma Berg, Maja Holte og Jonas Vik. */
  vakter: {
    overtakelse: { dager: MANDAG_FREDAG, uker: 1 },
    endretImens: { dager: [0, 1, 2], uker: 1 },
    egenAnnenStatus: { dager: [0, 1], uker: 1 },
    ferieSomSerie: { dager: MANDAG_FREDAG, uker: 2 },
    // Kladden: publisert omfang settes til dagen før mandagen, og alt etter den er kladd så lenge prøven varer.
    overtakelseIKladden: { dager: [0, 1, 2], uker: 1 },
    vaktOverHelgen: { dager: FREDAG_MANDAG, uker: 2 },
    flyttetMedMerknader: { dager: MANDAG_FREDAG, uker: 2 },
    flyttetMedKlokkeslett: { dager: MANDAG_FREDAG, uker: 1 },
    valgPerDag: { dager: MANDAG_FREDAG, uker: 2 },
    kladdSomPubliseres: { dager: FREDAG_MANDAG, uker: 2 },
    kladdSomForkastes: { dager: FREDAG_MANDAG, uker: 2 },
    // Kollegaen (Alma): ukene er hennes alene, så vakten på tirsdagen er det eneste hun har fra før.
    utenVaktdagen: { dager: [0, 1, 2], uker: 1 },
    medVaktdagen: { dager: [0, 1, 2], uker: 1 },
  },
  /** Noor Aasen: ferie, og til slutt borte uten sluttdato, som skrives for resten av året. */
  noor: {
    // Mandag–torsdag, og fredag uka etter: ferien varer fra onsdag til den fredagen, og får så starten på mandagen.
    startenBakover: { dager: [0, 1, 2, 3, 11], uker: 2 },
    // Mandag–onsdag uka før, og mandag–onsdag: ferien flyttes sju dager bakover.
    flyttetForIDag: { dager: [0, 1, 2, 7, 8, 9], uker: 2, forIDag: true },
    inntilVidere: { dager: [0, 1, 2, 3], uker: 1, utenSlutt: true },
  },
  /** Ida Strand: opplæring over helgen, før i dag. */
  ida: {
    opplaringOverHelgen: { dager: FREDAG_MANDAG, uker: 2, forIDag: true },
    toEnkeltdager: { dager: FREDAG_MANDAG, uker: 2, forIDag: true },
  },
  /** Tobias Lunde: helgedagene uten feste og de like lagringene (#1109). */
  tobias: {
    lagtTilOgTattUt: { dager: OVER_HELGEN, uker: 2 },
    mandagenTattUt: { dager: OVER_HELGEN, uker: 2 },
    fjernetMidtIOgSlutten: { dager: OVER_HELGEN, uker: 2 },
    fjernetHale: { dager: OVER_HELGEN, uker: 2 },
    // Mandag–tirsdag uka etter, med Hjemmekontor torsdag og fredag.
    forlengetForbiAnnenStatus: { dager: [0, 1, 2, 3, 4, 5, 6, 7, 8], uker: 2 },
    lordagenAlene: { dager: [3, 4, 5], uker: 2 },
    dagenFjernetMidtI: { dager: OVER_HELGEN, uker: 2 },
    // Fredag–søndag, og mandag og tirsdag etter, som skal stå tomme.
    slutterIHelgen: { dager: [4, 5, 6, 7, 8], uker: 2 },
    sammeMoteToGanger: { dager: [0], uker: 1 },
    sammePeriodeToGanger: { dager: MANDAG_FREDAG, uker: 1 },
  },
  /** Sanna Myhre: bare den like lagringen av en periode uten sluttdato (#1109). */
  sanna: {
    sammeInntilVidereToGanger: { dager: [0], uker: 1, utenSlutt: true },
  },
} as const satisfies Datogrupper
