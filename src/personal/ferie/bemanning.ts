/**
 * Bemanningen i fanen Ferie (#1047, docs/personal.md §6.6): kalenderen og de
 * daterte stillingene i planleggingshorisonten, som domenets tilstand, og
 * simuleringen av de to scenarioene. Alt regnes i nettleseren av domenet
 * (`ferie.ts`: `simulerFerie`, `bemanningsdager`, `sarbarePerioder`), så en
 * endret vurdering gir nye tall uten å hente noe; kalenderen endres aldri.
 */
import { useCallback, useMemo } from 'react'
import { endOfMonth, addDays } from '@delt/personal/dates'
import { bemanningsdager, sarbarePerioder, simulerFerie, vurderingPaa, type Bemanningsdag, type Feriescenario, type Sarbarperiode, type Simulertonske } from '@delt/personal/ferie'
import type { IsoDate, PlannerState, StaffingLevelGroup } from '@delt/personal/types'
import type { Henting } from '../../hooks/useHenting'
import type { Personalgrunnlag } from '../grunnlag'
import { hentKalendersvar } from '../kalender/api'
import { byggTilstand, lesKalendergrunnlag, type Kalendergrunnlag } from '../kalender/data'
import { hentFeriekalender, hentStillingsperioder, type Ferieonske } from './api'
import { useFerieoppslag } from './hent'
import { delene } from './modell'

/** Bemanningen regnes minst et halvt år fram, og til ønskene slutter, høyst 400 dager (det kalenderen gir på én gang). */
const MINST_DAGER = 182
const HOYST_DAGER = 399

/**
 * Tidsrommet bemanningen regnes for: fra i dag til slutten av måneden det
 * siste ønsket slutter i (minst et halvt år, høyst 400 dager). Måneden er
 * enheten, så et nytt ønske sjelden gir en ny henting.
 */
export function horisont(iDag: IsoDate, onsker: readonly Pick<Ferieonske, 'til'>[]): { fra: IsoDate; til: IsoDate } {
  const siste = onsker.reduce((m, o) => (o.til > m ? o.til : m), addDays(iDag, MINST_DAGER))
  const hoyst = addDays(iDag, HOYST_DAGER)
  const til = endOfMonth(siste < hoyst ? siste : hoyst)
  return { fra: iDag, til: til < hoyst ? til : hoyst }
}

/** Ønskene slik simuleringen trenger dem, med valgene som vises (også de som lagres ennå). */
export const tilSimulering = (onsker: readonly Ferieonske[]): Simulertonske[] =>
  onsker.map((o) => ({ medarbeider: o.medarbeider, art: o.art, datoer: o.datoer, deler: delene(o) }))

/** Kalenderen som domenets tilstand, og datoene med godkjent ferie (`cellKey`). */
export interface Bemanningsgrunnlag {
  state: PlannerState
  godkjente: ReadonlySet<string>
}

/**
 * Kalenderen og de daterte stillingene i tidsrommet som domenets tilstand,
 * med datoene som har godkjent ferie, hentet på nytt når kalenderen eller
 * ferien endres (dørklokken). `null` uten oppsett.
 */
export function useBemanningsgrunnlag(
  fagmiljo: string,
  grunnlag: Personalgrunnlag,
  fra: IsoDate,
  til: IsoDate,
  iDag: IsoDate,
  onBortfalt: () => void,
): Henting<Bemanningsgrunnlag | null> {
  const kg = useMemo((): Kalendergrunnlag | null => {
    try {
      return lesKalendergrunnlag(grunnlag, fagmiljo)
    } catch {
      return null
    }
  }, [grunnlag, fagmiljo])
  const { tilstand } = useFerieoppslag(
    fagmiljo,
    `${fagmiljo}|${fra}|${til}|${kg ? 'oppsett' : ''}`,
    useCallback(async () => {
      if (!kg) return null
      const [kalender, stillinger, ferie] = await Promise.all([hentKalendersvar(fagmiljo, fra, til), hentStillingsperioder(fagmiljo, fra, til), hentFeriekalender(fagmiljo)])
      return { entries: kalender.oppforinger.map((l) => l.entry), stillinger, godkjente: ferie.godkjente }
    }, [fagmiljo, fra, til, kg]),
    onBortfalt,
  )
  return useMemo((): Henting<Bemanningsgrunnlag | null> => {
    if (tilstand.status !== 'klar') return tilstand
    const d = tilstand.data
    return { status: 'klar', data: d && kg ? { state: byggTilstand({ ...kg, stillinger: d.stillinger }, d.entries, iDag), godkjente: d.godkjente } : null }
  }, [tilstand, kg, iDag])
}

export interface Simulertbemanning {
  grupper: readonly StaffingLevelGroup[]
  dager: Bemanningsdag[]
  perioder: Sarbarperiode[]
}

/** Bemanningen i scenarioet, fra i dag til `til`. Tom uten stillingsgrupper i oppsettet. */
export function simuler(state: PlannerState, onsker: readonly Simulertonske[], scenario: Feriescenario, iDag: IsoDate, til: IsoDate): Simulertbemanning {
  const dager = bemanningsdager(simulerFerie(state, onsker, scenario), iDag, til, iDag)
  return { grupper: state.rules.staffingLevels?.groups ?? [], dager, perioder: sarbarePerioder(dager) }
}

/**
 * Arbeidsdagene som blir svært sårbare med vurderingene slik de står
 * (scenarioet «Foreløpige vurderinger»), og som minst ett godkjent ønske gjelder:
 * advarselen i bekreftelsen.
 */
export function kritiskeGodkjenninger(forelopige: Simulertbemanning, onsker: readonly Simulertonske[]): number {
  const godkjente = new Set(onsker.flatMap((o) => o.datoer.filter((d) => vurderingPaa(o, d) === 'godkjenn')))
  return forelopige.dager.filter((d) => d.niva === 'kritisk' && godkjente.has(d.dato)).length
}
