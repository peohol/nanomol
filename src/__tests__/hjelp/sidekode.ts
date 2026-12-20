import { Rikteksteditorlast } from '../../components/stoffside/Rikteksteditorlast'
import { SENERE_SIDER } from '../../sidekode'

/**
 * Henter rikteksteditoren, som skjemaene ellers henter først når de vises
 * (`Rikteksteditorlast.tsx`), så en test som åpner et skjema, ikke venter på den.
 */
export const hentEditoren = () => Rikteksteditorlast.forhandslast()

/**
 * Henter koden til sidene appen ellers henter først når de vises
 * (`src/sidekode.ts`), og editoren i skjemaene deres, så en test som åpner
 * dem, ikke venter på koden.
 */
export const hentSidene = () => Promise.all([...SENERE_SIDER.map((side) => side.forhandslast()), hentEditoren()])
