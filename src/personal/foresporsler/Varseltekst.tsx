/**
 * Teksten i et varsel om en vaktforespørsel i bjella, med vakten som pille
 * (#1242, Peder 22.12.2026): delene databasen skrev (`tekstdeler`,
 * `personal.vaktforesporsel_melding`). Hentes først når bjella viser et slikt
 * varsel (`src/sidekode.ts`), så de som ikke har Personal, aldri laster koden.
 * Uten delene (et eldre varsel) står teksten som før.
 */
import { lesDeler } from './modell'
import { Riktekst } from './Vaktpille'

export function Varseltekst({ deler, tekst }: { deler: unknown; tekst: string }) {
  return <Riktekst t={lesDeler(deler) ?? tekst} />
}
