/**
 * Det historikkvinduene leser av kalenderen (#957): navnene, statusene slik
 * de het datoen, hvem «deg» er, og fridagene periodene går over. Samlet ett
 * sted, så historikken for en registrering, forhåndsvisningen og den samlede
 * oversikten skriver det samme.
 */
import { useEffect, useMemo, useRef } from 'react'
import { canCombine } from '@delt/personal/kombinasjoner'
import type { Kombinerbar } from '@delt/personal/historikk'
import { periodenesBrodager, rulesForDate } from '@delt/personal/rules'
import type { IsoDate, StatusDefinition } from '@delt/personal/types'
import { useKalender, useKalenderbilde } from '../kalender/Kalenderdata'
import { statusdef } from '../kalender/visning'
import { TIDLIGERE_MEDARBEIDER } from '../medarbeidere/modell'
import type { Tekstgrunnlag } from './historikktekst'

export interface Historikkgrunnlag extends Tekstgrunnlag {
  /** Medarbeiderens navn, også for en som ikke lenger står i kalenderen. */
  navn: (medarbeider: string) => string
  /** Statusen slik den het og så ut datoen. */
  def: (status: string, dato: IsoDate) => StatusDefinition | undefined
  /** En dag uten arbeid som periodene går over når den er tom (`periodenesBrodager`). */
  fridag: (dato: IsoDate) => boolean
  /** Om to statuser kan stå samme dag (#1028): historikken følger da hver registrering for seg. */
  kombinerbar: Kombinerbar
}

export const UKJENT_STATUS = 'Ukjent status'

export function useHistorikkgrunnlag(): Historikkgrunnlag {
  const { state, today, meg } = useKalenderbilde()
  return useMemo(() => {
    const reglerFor = (d: IsoDate) => rulesForDate(state, d, today)
    const def = (status: string, dato: IsoDate) => statusdef(state, reglerFor(dato), status)
    const navnFor = (id: string) => state.people.find((p) => p.id === id)?.name
    return {
      meg,
      navnFor,
      navn: (id) => navnFor(id) ?? TIDLIGERE_MEDARBEIDER,
      def,
      statusnavn: (status, dato) => def(status, dato)?.name ?? UKJENT_STATUS,
      fridag: periodenesBrodager(state, today),
      kombinerbar: (a, b, d) => canCombine(reglerFor(d), a, b),
      iDag: today,
      tidssone: state.unit.timeZone,
    }
  }, [state, today, meg])
}

/**
 * Kjører `handling` hver gang kalenderen er endret (av brukeren eller andre)
 * etter at vinduet ble åpnet: endringene er nye rader i historikken. Ikke ved
 * åpningen, som henter selv.
 */
export function useVedKalenderendring(handling: () => void | (() => void)): void {
  const { endringsklokke } = useKalender()
  const sett = useRef(endringsklokke)
  const siste = useRef(handling)
  siste.current = handling
  useEffect(() => {
    if (sett.current === endringsklokke) return
    sett.current = endringsklokke
    return siste.current()
  }, [endringsklokke])
}
