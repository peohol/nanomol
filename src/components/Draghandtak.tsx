import { HANDTAK } from '../hooks/useSortering'
import { Ikon } from './ikon/Ikon'

export interface DraghandtakProps {
  /** Hva det gjør, som «Dra for å flytte Mine grupper». Uten den står bare plassen til håndtaket. */
  tittel?: string
  /**
   * Håndtaket er det tastaturet løfter med (`aktivator: 'handtak'` i
   * `useSortering`): det tar fokus og har `tittel` som navn. Ellers løfter
   * tastaturet hele raden, og håndtaket er bare for pekeren.
   */
  fokuserbar?: boolean
  /** ⋯ øverst på et kort i stedet for ⋮ til venstre i en rad. */
  liggende?: boolean
}

/**
 * Håndtaket en rad eller et kort dras i med mus og finger (`useSortering`).
 * Uten `tittel` står bare plassen til det, så en rad som ikke kan dras, står
 * likt med de andre.
 */
export function Draghandtak({ tittel, fokuserbar = false, liggende = false }: DraghandtakProps) {
  if (!tittel) return <span className="draghandtak-plass" aria-hidden="true" />
  const klasse = [HANDTAK.slice(1), liggende && 'draghandtak--liggende'].filter(Boolean).join(' ')
  const ikon = <Ikon navn="more" storrelse="ui" />
  // dnd-kit gir det rollen og beskrivelsen av tastene når dra-og-slippet er lastet; her står de fra starten.
  return fokuserbar ? (
    <span className={klasse} role="button" tabIndex={0} aria-label={tittel} title={tittel}>
      {ikon}
    </span>
  ) : (
    <span className={klasse} aria-hidden="true" title={tittel}>
      {ikon}
    </span>
  )
}
