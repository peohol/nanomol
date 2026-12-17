/**
 * En standard for forsiden med forsidens egne paneler i begge kolonnene, for
 * testene av forsiden og rammeverket, så de ikke avhenger av hvilke paneler
 * som er framme i den virkelige standarden (`src/forside/standard.ts`):
 *
 *   vi.mock('../forside/standard', () => import('./hjelp/forsidestandard'))
 */
import type { Forsidemodul, Kolonne } from '../../forside/moduler'

export const STANDARDKOLONNER: Readonly<Record<Kolonne, readonly Forsidemodul[]>> = {
  venstre: ['viktig_nytt', 'aktuelt', 'fagsider'],
  hoyre: ['nanomeldinger', 'grupper'],
}
