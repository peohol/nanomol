/**
 * «Du begynner mandag 11. januar 2027.» (#1158, docs/personal-design.md §4):
 * én rolig linje til den som er lagt inn i kalenderen, men ikke har begynt,
 * øverst i «Dagen i dag» på forsiden og øverst i kalenderen. «Vis dagen» åpner
 * den første arbeidsdagen i dagsvisningen. Linjen er borte fra og med den
 * første arbeidsdagen (`begynner` i `medarbeidere/modell.ts`).
 */
import type { IsoDate } from '@delt/personal/types'
import { personaladresse } from '../../domain/rute'
import { KIkon } from './deler'
import { dato } from './visning'

/** Teksten i linjen, med ukedagen og året. */
export const oppstartstekst = (dag: IsoDate): string => `Du begynner ${dato.iSetning(dag)}.`

export function Oppstartslinje({ dag }: { dag: IsoDate | null }) {
  if (!dag) return null
  return (
    <p className="oppstartslinje">
      <KIkon navn="kalender" className="oppstartslinje__ikon" />
      <span className="oppstartslinje__tekst">{oppstartstekst(dag)}</span>
      <a className="oppstartslinje__vis" href={personaladresse('kalender', dag)}>
        Vis dagen
      </a>
    </p>
  )
}
