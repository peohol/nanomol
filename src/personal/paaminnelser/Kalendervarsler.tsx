import { useId } from 'react'
import { Enhetsvarsler } from '../../components/varsler/Enhetsvarsler'
import '../../styles/varsler.css'
import './paaminnelser.css'

/** Kalenderens formål for varsler på enheten (`personal.varselkontroll` i databasen). */
export const KALENDERFORMAL = ['kalender', 'kalenderendring'] as const

/**
 * Varslene fra kalenderen, nederst i fanen «Mine vakter» (P5/P6, A-NY-10,
 * A-NY-11): bryteren for enheten, påminnelsene med tidspunktene per
 * oppgavetype, og varselet ved endring i egen publisert plan (B10). De samme
 * valgene som i varselinnstillingene (bjella → ⚙), og de samme
 * påminnelsene: begge stedene viser og lagrer det samme (`lager.ts`).
 * Fagmiljøet er det den innloggede arbeider i.
 */
export function Kalendervarsler() {
  const id = useId()
  return (
    <section className="kalendervarsler" aria-labelledby={`${id}-tittel`}>
      <h2 className="minevakter__overskrift" id={`${id}-tittel`}>
        Varsler
      </h2>
      <Enhetsvarsler formal={KALENDERFORMAL} />
    </section>
  )
}
