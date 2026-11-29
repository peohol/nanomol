/**
 * Beskjeden på flatene som bare leser den publiserte planen, når det som
 * vises kanskje ikke er gjeldende (`Utdatert` i `plan.ts`): mens kalenderens
 * dørklokke er nede (som i kalenderen, `Hentestatus`), og mens en endring
 * hentes. Den samme på alle fire flatene.
 */
import { Lastesirkel } from '../../components/Lasteindikator'
import { KIkon, SANNTID_NEDE } from '../kalender/deler'
import type { Utdatert } from './plan'
import '../kalender/kalender.css'

export const HENTER_ENDRINGER = 'Kalenderen er endret. Henter det nye …'

export function Foreldet({ utdatert }: { utdatert: Utdatert }) {
  if (!utdatert) return null
  return (
    <p className="kal__sanntid" role="status">
      {utdatert === 'nede' ? (
        <>
          <KIkon navn="advarsel" /> {SANNTID_NEDE}
        </>
      ) : (
        <>
          <Lastesirkel /> {HENTER_ENDRINGER}
        </>
      )}
    </p>
  )
}
