/**
 * Et kompakt dato- eller klokkeslettfelt med kalender- eller klokkeikon
 * (docs/personal-aktiviteter.md §10.3): så bredt som hele verdien, også med
 * nettleserens egne kontroller og større skrift, og ikke bredere. Brukes i
 * aktivitetseditoren og i den felles gjentakelsesdialogen.
 *
 * Feltet er nettleserens eget (`type="date"`/`"time"`), med etikett, fokus og
 * tastatur som før; ikonet er bare et tegn. Der nettleseren har sin egen
 * velgerknapp (Chromium og Safari), legges den usynlig over ikonet, så et
 * trykk på ikonet åpner velgeren, og feltet viser ikke to ikoner.
 */
import type { InputHTMLAttributes } from 'react'
import { KIkon } from './kalender/deler'
import './datofelt.css'

export type Datofeltart = 'dato' | 'klokke'

export interface DatofeltProps extends Omit<InputHTMLAttributes<HTMLInputElement>, 'type' | 'className'> {
  art?: Datofeltart
}

export function Datofelt({ art = 'dato', ...rest }: DatofeltProps) {
  return (
    <span className="datofelt" data-art={art}>
      <KIkon navn={art === 'dato' ? 'kalender' : 'history'} storrelse="ui" className="datofelt__ikon" />
      <input type={art === 'dato' ? 'date' : 'time'} className="felt__inndata datofelt__inndata" {...rest} />
    </span>
  )
}
