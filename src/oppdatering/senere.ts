/**
 * Kode som hentes først når den trengs: den kliniske appen bak
 * innloggingsporten, og sidene og vinduene i den som ikke vises når appen
 * åpnes (`docs/ytelse-synlig-innlasting.md`, P1).
 *
 * Alt slikt hentes bak innloggingsveggen: byggeoppsettet gir hver pakke med
 * egen kode som ikke er ført opp som åpen, navnet til den beskyttede delen
 * (`vite.config.ts`, `scripts/kontroller-vegg.mjs`).
 *
 * Lar koden seg ikke hente — som regel rett etter en oppdatering, når de gamle
 * filene er byttet ut — er feilen en {@link Lastefeil}. Feilgrensen foran
 * appen (`Hentefeil` i `Port.tsx`) laster da siden på nytt med det brukeren
 * holdt på med i behold, i stedet for å vise en tom side. Et nytt forsøk
 * henter koden på nytt; et mislykket svar huskes ikke.
 *
 * Feilen glemmes først når den er vist, ikke etter en tid: React prøver en
 * feilet visning på nytt, og kan vente med det når maskinen er travel. Fant
 * det nye forsøket ingen feil, ville det hente koden igjen, og igjen.
 *
 * Er koden alt hentet (forhåndslastet, eller vist før), vises komponenten med
 * en gang. `React.lazy` venter alltid én runde og viser ventefeltet først,
 * og React holder da ventefeltet en stund før siden kommer.
 *
 * Modulen har ikke noe faglig innhold og ligger utenfor veggen, fordi porten
 * bruker den.
 */
import { Component, createElement, type ComponentProps, type ComponentType, type ReactNode } from 'react'
import { Lastefeil } from './nylasting'

// Komponentene har ulike egenskaper; typen til hver følger med fra modulen.
type Komponent = ComponentType<any>

/** En komponent som hentes første gang den vises, eller før med {@link Senerekomponent.forhandslast}. */
export type Senerekomponent<C extends Komponent> = ComponentType<ComponentProps<C>> & {
  /**
   * Henter koden nå, uten å vise noe, så den er der når den trengs. Løftet
   * holdes når hentingen er over; en feil her merkes ikke.
   */
  forhandslast: () => Promise<void>
}

/**
 * Lastefeilen en visning ventet på, til den er vist; én for hver komponent fra
 * {@link senere}. `null` er ingen husket feil (en kastet `null` er aldri husket).
 */
interface Husket {
  feil: Lastefeil | null
}

/**
 * Holder en lastefeil til React har vist den, og gir den så videre til
 * feilgrensen utenfor. Så lenge feilen er husket, får hvert nytt forsøk React
 * gjør på visningen den samme feilen; den glemmes når vakten er vist
 * (`componentDidCatch`), og ikke før. Andre feil gis videre med en gang.
 */
class Feilvakt extends Component<{ husket: Husket; children: ReactNode }, { fanget: { feil: unknown } | null }> {
  override state = { fanget: null as { feil: unknown } | null }

  static getDerivedStateFromError(feil: unknown) {
    return { fanget: { feil } }
  }

  override componentDidCatch(feil: unknown) {
    const { husket } = this.props
    if (erHusket(husket, feil)) husket.feil = null
    this.forceUpdate()
  }

  override render() {
    const { fanget } = this.state
    if (!fanget) return this.props.children
    // Feilen er ennå ikke vist: vakten vises tom (ingen ser det, React gir den
    // videre før skjermen tegnes), og glemmer den da.
    if (erHusket(this.props.husket, fanget.feil)) return null
    throw fanget.feil
  }
}

/** Sant bare når `feil` er lastefeilen som er husket, aldri for en kastet `null` eller `undefined`. */
const erHusket = (husket: Husket, feil: unknown) => husket.feil !== null && feil === husket.feil

/**
 * Komponenten `navn` fra modulen `hent` gir, hentet første gang den vises.
 * Vis den inne i en `Suspense`, ellers venter hele appen på den.
 */
export function senere<M extends Record<K, Komponent>, K extends keyof M & string>(
  hent: () => Promise<M>,
  navn: K,
): Senerekomponent<M[K]> {
  let lastet: M[K] | null = null
  let lasting: Promise<M[K]> | null = null
  // En feilet forhåndslasting gir ingen husket feil.
  const husket: Husket = { feil: null }
  const last = () =>
    (lasting ??= hent().then(
      (modul) => (lastet = modul[navn]),
      (feil: unknown) => {
        lasting = null
        throw new Lastefeil(feil)
      },
    ))
  function Innhold(egenskaper: ComponentProps<M[K]>) {
    if (lastet) return createElement(lastet, egenskaper)
    // Til feilen er vist (`Feilvakt`); neste visning etter det henter koden på nytt.
    if (husket.feil) throw husket.feil
    // Suspense viser ventefeltet til koden er hentet, og prøver så igjen.
    throw last().then(
      () => undefined,
      (grunn: Lastefeil) => {
        husket.feil = grunn
      },
    )
  }
  Innhold.displayName = `senere(${navn}).innhold`
  function Senerekomponent(egenskaper: ComponentProps<M[K]>) {
    return createElement(Feilvakt, { husket, children: createElement(Innhold, egenskaper) })
  }
  Senerekomponent.displayName = `senere(${navn})`
  return Object.assign(Senerekomponent, {
    forhandslast: () =>
      last().then(
        () => undefined,
        () => undefined,
      ),
  })
}
