/**
 * Standarden for forsiden (Peder 17.12.2026, #1014): panelene som er framme
 * når brukeren ikke har valgt noe, per kolonne ovenfra og ned. De andre er
 * tatt bort og legges til med +. Har brukeren ingen av panelene i den ene
 * kolonnen, står de i den andre i venstre (`standardkolonner` i
 * `moduler.ts`). Står for seg, så testene kan sette sin egen standard.
 */
import type { Forsidemodul, Kolonne } from './moduler'

export const STANDARDKOLONNER: Readonly<Record<Kolonne, readonly Forsidemodul[]>> = {
  venstre: ['personal_dagen'],
  hoyre: ['personal_ukens_aktiviteter', 'nanomeldinger'],
}
