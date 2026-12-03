/**
 * Vaktbelastningen på serveren (P4d, docs/personal.md §8.7, A-BEL-01–05).
 * Den bygger på vaktfritaket, som vaktplanansvarlig ikke skal se (A-FRI-04),
 * så den regnes her fra det samme grunnlaget som forslaget
 * (`personal_fordelingsgrunnlag`), og nettleseren får bare lesemodellen for
 * rollen: uten fritaksmyndighet er forventet antall og avvik utelatt
 * (`seesExemptionDetails`).
 *
 * Den gjelder planen slik den står, med kladden lagt over (konfliktene
 * ikke), også når den er justert for hånd. Uten nettverk og uten nøkler, så
 * den prøves for seg.
 */
import { workload, type Workload } from '@delt/personal/allocation'
import { DomainError } from '@delt/personal/commands'
import { publisertKladdTilstand } from '@delt/personal/kladd'
import { seesExemptionDetails } from '@delt/personal/permissions'
import type { IsoDate } from '@delt/personal/types'
import { ENDRET_OPPSETT, gjeldendeI, type Fordelingsgrunnlag } from './forslag'

/**
 * Vaktbelastningen `fra`–`til`: den publiserte planen, og med kladden når den
 * har celler eller et beregnet forslag, også uten endringer (A-BEL-03). En tom
 * kladd uten forslag er ingen plan å sammenligne med. Kaster når grunnlaget
 * er lest for et annet tidsrom.
 */
export function lagBelastning(g: Fordelingsgrunnlag, fra: IsoDate, til: IsoDate): Workload {
  if (fra !== g.fra || til !== g.til) throw new DomainError(ENDRET_OPPSETT)
  const kladd = g.kladd.kladd
  // Planen slik den blir når kladden publiseres nå (ikke konfliktene), med fritakene som da står.
  const proposal =
    kladd && (kladd.celler.length || kladd.forslag) ? { state: publisertKladdTilstand(g.op, kladd, g.iDag, gjeldendeI(g)).state, from: kladd.fra, to: kladd.til } : undefined
  return workload(g.op, fra, til, g.iDag, { ...(proposal ? { proposal } : {}), exemptionDetails: seesExemptionDetails(g.rolle) })
}
