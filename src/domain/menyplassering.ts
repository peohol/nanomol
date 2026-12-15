/**
 * Hvor en meny skal stå i vinduet.
 *
 * Menyen ligger i nettleserens øverste lag (`useOverlag`), festet til vinduet,
 * så ingen beholder kan klippe den. Da må plassen regnes ut her: helst rett
 * under knappen, med kanten i flukt med knappens (høyre kant som standard,
 * venstre for menyer som åpner seg fra et navn). Er det ikke plass under,
 * åpner den seg over, der det er mest plass. Den skyves inn fra kantene, og
 * blir den høyere enn plassen, får den en makshøyde og rulles. Den holder
 * seg i vinduet også når knappen rulles ut av det.
 *
 * Det samme gjelder menyen ved en melding i en rullende liste
 * (`Meldingshandlinger`), med `Menyvalg`: den regnes inn i den delen av
 * lista som synes, står helst på den siden `side` sier, og krymper ikke, men
 * legger seg heller over raden når det ikke er plass på noen av sidene. Med
 * `pilmal` (meldingsteksten) står den i flukt med teksten i stedet for raden,
 * og får en pil som peker på den, som en snakkeboble.
 *
 * Rene tall, uten DOM, så reglene kan prøves i test. Alle mål er i piksler i
 * vinduets koordinater (som `getBoundingClientRect`).
 */
import { klem, TIPSHJORNE, TIPSKANT, type Rute, type Storrelse } from './tipsplassering'

/** Avstanden mellom knappen og menyen. */
export const MENYLUFT = 6

/** Minste avstand fra menyen til kanten av flaten; den samme som for tooltipene. */
export const MENYKANT = TIPSKANT

/** Hvilken kant av knappen menyen flukter med. */
export type Menyjustering = 'start' | 'slutt'

export type Menyside = 'under' | 'over'

export interface Menyvalg {
  /** Kanten av ankeret menyen flukter med. Standard: `slutt`. */
  justering?: Menyjustering
  /** Siden menyen står på når den får plass der. Standard: `under`. */
  side?: Menyside
  /** Avstanden til ankeret; negativ når menyen skal gå litt inn over det. Standard: `MENYLUFT`. */
  luft?: number
  /** Hvor langt inn fra ankerets kant menyen står. Standard: 0. */
  innrykk?: number
  /**
   * Om menyen får en makshøyde (og rulles) når den er høyere enn plassen.
   * `false`: den beholder høyden og legger seg heller inn over ankeret.
   * Standard: `true`.
   */
  krymper?: boolean
  /**
   * Det pilen skal peke på (meldingsteksten). Menyen flukter da med det i
   * bredden i stedet for med ankeret, og plasseringen får `pil`.
   */
  pilmal?: Rute
}

export interface Menyplassering {
  venstre: number
  topp: number
  side: Menyside
  /** Høyden menyen får bruke; er innholdet høyere, rulles det. */
  maksHoyde: number
  /** Om noe av ankeret står innenfor flaten. */
  ankerSynlig: boolean
  /** Pilens midtpunkt, målt fra menyens venstrekant; bare med `pilmal`. */
  pil?: number
}

const motsatt = (side: Menyside): Menyside => (side === 'under' ? 'over' : 'under')

/**
 * `flate` er det menyen skal holde seg innenfor: vinduet (som størrelse,
 * med hjørnet øverst til venstre) eller den synlige delen av en liste.
 * `valg` er justeringen alene eller alle valgene.
 */
export function plasserMeny(anker: Rute, meny: Storrelse, flate: Storrelse | Rute, valg: Menyjustering | Menyvalg = 'slutt'): Menyplassering {
  const {
    justering = 'slutt',
    side: onsketSide = 'under',
    luft = MENYLUFT,
    innrykk = 0,
    krymper = true,
    pilmal,
  } = typeof valg === 'string' ? { justering: valg } : valg
  const f: Rute = 'venstre' in flate ? flate : { venstre: 0, topp: 0, ...flate }
  const flateBunn = f.topp + f.hoyde
  const flateHoyre = f.venstre + f.bredde
  const ankerBunn = anker.topp + anker.hoyde

  const rom: Record<Menyside, number> = {
    under: Math.max(0, flateBunn - ankerBunn - luft - MENYKANT),
    over: Math.max(0, anker.topp - f.topp - luft - MENYKANT),
  }

  // På den ønskede siden når den får plass der, ellers på siden med mest plass.
  const annen = motsatt(onsketSide)
  const side = meny.hoyde <= rom[onsketSide] || rom[onsketSide] >= rom[annen] ? onsketSide : annen
  // Aldri høyere enn flaten, heller ikke når ankeret er rullet ut av den.
  const helFlate = Math.max(0, f.hoyde - 2 * MENYKANT)
  const maksHoyde = krymper ? Math.min(rom[side], helFlate) : helFlate
  const hoyde = Math.min(meny.hoyde, maksHoyde)
  const onsketTopp = side === 'under' ? ankerBunn + luft : anker.topp - luft - hoyde
  // Rulles ankeret ut mens menyen står åpen, blir menyen stående ved kanten i
  // stedet for å følge det ut. Uten plass på noen av sidene legger den seg
  // inn over ankeret.
  const topp = klem(onsketTopp, f.topp + MENYKANT, flateBunn - hoyde - MENYKANT)

  // I bredden: i flukt med det pilen peker på, ellers med ankeret.
  const langs = pilmal ?? anker
  const onsket = justering === 'slutt' ? langs.venstre + langs.bredde - innrykk - meny.bredde : langs.venstre + innrykk
  const venstre = klem(onsket, f.venstre + MENYKANT, flateHoyre - meny.bredde - MENYKANT)

  const ankerSynlig = anker.topp < flateBunn && ankerBunn > f.topp && anker.venstre < flateHoyre && anker.venstre + anker.bredde > f.venstre

  if (!pilmal) return { venstre, topp, side, maksHoyde, ankerSynlig }
  // Pilen står nær enden menyen flukter med, som halen på en snakkeboble:
  // midt på en kort tekst, et lite stykke inn på en lang. Den holdes unna
  // menyens hjørner, der rundingen ville klippet den.
  const inn = Math.min(pilmal.bredde / 2, 2 * TIPSHJORNE)
  const mal = justering === 'slutt' ? pilmal.venstre + pilmal.bredde - inn : pilmal.venstre + inn
  const hjorne = Math.min(TIPSHJORNE, meny.bredde / 2)
  const pil = klem(mal - venstre, hjorne, meny.bredde - hjorne)
  return { venstre, topp, side, maksHoyde, ankerSynlig, pil }
}
