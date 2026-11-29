/**
 * Beskjeden på flatene som bare leser den publiserte planen, mens
 * kalenderens dørklokke er nede: endringer fra andre kan mangle (som i
 * kalenderen, `Hentestatus`). Står til planen er hentet etter en ny tilkobling.
 */
import { KIkon, SANNTID_NEDE } from '../kalender/deler'
import '../kalender/kalender.css'

export function Foreldet({ vis }: { vis: boolean }) {
  return vis ? (
    <p className="kal__sanntid" role="status">
      <KIkon navn="advarsel" /> {SANNTID_NEDE}
    </p>
  ) : null
}
