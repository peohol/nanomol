import { HANDTAK } from '../hooks/useSortering'
import { Ikon } from './ikon/Ikon'

/**
 * ⋮-håndtaket en rad dras i med mus og finger (`useSortering`). Tastaturet
 * løfter hele raden, så håndtaket er bare for pekeren og skjult for
 * skjermlesere. Uten `tittel` står bare plassen til det, så en rad som ikke
 * kan dras, står likt med de andre.
 */
export function Draghandtak({ tittel }: { tittel?: string }) {
  if (!tittel) return <span className="draghandtak-plass" aria-hidden="true" />
  return (
    <span className={HANDTAK.slice(1)} aria-hidden="true" title={tittel}>
      <Ikon navn="more" storrelse="ui" />
    </span>
  )
}
