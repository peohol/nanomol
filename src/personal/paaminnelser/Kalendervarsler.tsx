import { Enhetsvarsler } from '../../components/varsler/Enhetsvarsler'

/** Kalenderens formål for varsler på enheten (`personal.varselkontroll` i databasen). */
export const KALENDERFORMAL = ['kalender', 'kalenderendring'] as const

/**
 * Varslene fra kalenderen, for fanen «Mine vakter» (P5/P6, A-NY-10, A-NY-11):
 * bryteren for enheten, påminnelsene med tidspunktene per oppgavetype, og
 * varselet ved endring i egen publisert plan (B10). De samme valgene som i
 * varselinnstillingene (bjella → ⚙); ingen egenskaper, fagmiljøet er det
 * den innloggede arbeider i.
 */
export function Kalendervarsler() {
  return <Enhetsvarsler formal={KALENDERFORMAL} />
}
