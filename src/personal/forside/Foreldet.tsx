/**
 * Beskjeden på flatene som bare leser den publiserte planen, når det som
 * vises kanskje ikke er gjeldende (`Utdatert` i `plan.ts`): mens kalenderens
 * dørklokke er nede (som i kalenderen, `Hentestatus`), og når en oppdatering
 * i bakgrunnen feilet og det som var hentet, står (#898). Den samme på alle
 * flatene. En ny henting i bakgrunnen vises ikke (docs/venteindikator.md).
 */
import { KIkon, SANNTID_NEDE, Utdatertlinje } from '../kalender/deler'
import type { Utdatert } from './plan'
import '../kalender/kalender.css'

export function Foreldet({ utdatert, provIgjen }: { utdatert: Utdatert; provIgjen: () => void }) {
  if (utdatert === 'feilet') return <Utdatertlinje prefiks="kal" provIgjen={provIgjen} />
  if (utdatert !== 'nede') return null
  return (
    <p className="kal__sanntid" role="status">
      <KIkon navn="advarsel" /> {SANNTID_NEDE}
    </p>
  )
}
