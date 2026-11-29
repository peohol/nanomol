/**
 * Kallene fanen Regler gjør (P4e, docs/personal-database.md, «Oppsettet»):
 * grunnlaget for virkningen før lagring, og lagringen. Databasen kontrollerer
 * rollen (`editRules`), formen og reglene ved hvert kall, og feilene kommer
 * tilbake med meldingen derfra, med `konflikt` når en annen har lagret imens.
 */
import { addDays } from '@delt/personal/dates'
import { IMPACT_MIN_DAYS } from '@delt/personal/commands'
import type { IsoDate, PlannerState, RuleSet, Unit } from '@delt/personal/types'
import { hentKalender, kall } from '../kalender/api'
import { byggTilstand, type Kalendergrunnlag } from '../kalender/data'
import { hentKladd } from '../kalender/kladd'
import { tidsrom, tilLagring } from './modell'

/** Den siste datoen fra i dag med en registrering, eller `null`. */
export const hentSisteRegistrering = (fagmiljo: string): Promise<IsoDate | null> =>
  kall('personal_siste_registrering', { fagmiljo }, (svar) => (typeof svar === 'string' ? svar : null))

/** Det virkningen regnes ut fra: kalenderen fra i dag, og om kladden har et forslag som blir foreldet. */
export interface Virkningsgrunnlag {
  tilstand: PlannerState
  /** Kladden i Vaktfordeling har et automatisk forslag (P4c), som et nytt oppsett gjør foreldet. */
  forslag: boolean
}

/**
 * Registreringene fra i dag og minst 365 dager frem, eller til den siste når
 * den ligger lenger frem (A-REG-04), hentet i tidsrom kalenderen tar imot, og
 * kladden. Dager før i dag hentes ikke: de vurderes etter oppsettet som gjaldt
 * da og endres ikke av et nytt.
 */
export async function hentVirkningsgrunnlag(fagmiljo: string, g: Kalendergrunnlag): Promise<Virkningsgrunnlag> {
  const minst = addDays(g.iDag, IMPACT_MIN_DAYS - 1)
  const [siste, kladd] = await Promise.all([hentSisteRegistrering(fagmiljo), hentKladd(fagmiljo)])
  const til = siste && siste > minst ? siste : minst
  const deler = await Promise.all(tidsrom(g.iDag, til).map((t) => hentKalender(fagmiljo, t.fra, t.til)))
  return { tilstand: byggTilstand(g, deler.flat().map((o) => o.entry)), forslag: Boolean(kladd.kladd?.forslag) }
}

/** Lagrer utkastet som en ny versjon fra i dag; `versjon` er den utkastet bygger på. */
export const lagreOppsett = (fagmiljo: string, enhet: Unit, utkast: RuleSet, versjon: number): Promise<void> =>
  kall('personal_lagre_oppsett', { fagmiljo, oppsett: tilLagring(enhet, utkast), forventet_versjon: versjon }, () => undefined)
