import { useEffect } from 'react'
import { iTur, kall, type Bakgrunnshenting } from './bakgrunnsko'
import { SJEKK_HVER, SJELDEN_HVER, STATUSAVSTAND_MS, startJevnligSjekk } from './useJevnligSjekk'

/**
 * Statusrunden: det appen viser om kontoen og det som venter (rettighetene,
 * bjella, idélaget, gruppene, samtalelistene og tilsynet for
 * systemarkitektene), sjekket av seg selv.
 *
 * Deltakerne deler én klokke: hvert femte minutt mens fanen brukes, hver
 * halvtime mens den står urørt (og med én gang den røres igjen), og ved fokus
 * og synlighet høyst én gang i minuttet (`startJevnligSjekk`). I runden spør
 * de **én om gangen** (`bakgrunnsko.ts`), hver når den forrige har fått svar. Databasen lukker
 * ledige tilkoblinger etter et halvt minutt, så åtte samtidige kall hvert
 * femte minutt åpner opptil åtte nye tilkoblinger hver gang; etter hverandre
 * går de over den samme (#1076). Ingen venter på runden, så rekkefølgen
 * koster ingenting.
 *
 * Bare det appen spør om av seg selv, går i runden. Den første sjekken til en
 * deltaker (når appen åpnes eller kontoen byttes) går med én gang, og det
 * gjør også alt deltakeren selv ber om etter en handling eller en dørklokke.
 * Dette er visning; tilgangen kontrollerer databasen ved hvert kall, og en
 * bruker uten tilgang stoppes ved det første (`tilgangsstans.ts`).
 */

/** En deltakers sjekk. Svaret (om noe) sier når den er ferdig, så den neste kan gå. */
export type Statussjekk = Bakgrunnshenting

const deltakere = new Set<Statussjekk>()
let stoppKlokka: (() => void) | undefined
let underveis = false

/** Én runde: deltakerne etter hverandre. En runde som alt går, er nok. */
function kjorRunden(): void {
  if (underveis) return
  underveis = true
  let siste: Promise<void> = Promise.resolve()
  // En deltaker som er borte når turen kommer, hoppes over.
  for (const sjekk of [...deltakere]) siste = iTur(() => (deltakere.has(sjekk) ? sjekk() : undefined))
  void siste.then(() => {
    underveis = false
  })
}

function meldPa(sjekk: Statussjekk): () => void {
  deltakere.add(sjekk)
  void kall(sjekk)
  stoppKlokka ??= startJevnligSjekk(kjorRunden, SJEKK_HVER, {
    minsteavstand: STATUSAVSTAND_MS,
    urortHver: SJELDEN_HVER,
    straks: false,
  })
  return () => {
    deltakere.delete(sjekk)
    if (deltakere.size > 0) return
    stoppKlokka?.()
    stoppKlokka = undefined
  }
}

/**
 * Sjekker med én gang, og er siden med i statusrunden så lenge komponenten
 * står. `sjekk` bør ha fast identitet, og gi løftet for hentingen tilbake så
 * runden vet når den neste kan gå.
 */
export function useStatussjekk(sjekk: Statussjekk): void {
  useEffect(() => meldPa(sjekk), [sjekk])
}
