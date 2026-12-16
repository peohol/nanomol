/**
 * Agendaen bygd av det som er hentet (#1007), felles for «Ukens aktiviteter»
 * og «Min plan»: planen, aktivitetene og forløpene (perioder som slutter
 * utenfor det som er hentet, og perioder på ubestemt tid, `useForlop`).
 *
 * Er planen eller aktivitetene for tidsrommet som er bedt om, ikke hentet ennå
 * (en annen uke, et år til), står den forrige agendaen dempet til de er her,
 * så flaten ikke blinker. Beskjedene om det som kan mangle: planen kan være
 * foreldet (`Foreldet`), og aktivitetene kan mangle eller være foreldet.
 */
import { useMemo, useRef, type ReactNode } from 'react'
import { Panelstatus } from '../../components/oppsummering/Oppsummeringskort'
import { KIkon, Knapp, Utdatertlinje } from '../kalender/deler'
import { useForlop } from '../kalender/forlop'
import { Foreldet } from '../forside/Foreldet'
import type { Lesbarplan, Utdatert } from '../forside/plan'
import { agendaposter, type Agendapost, type Dagspenn } from './agenda'
import { dekker, type Aktivitetsstand } from './hent'
import type { IsoDate } from '@delt/personal/types'

export interface Agendamodellprops<T> {
  fagmiljo: string
  plan: Lesbarplan
  aktiviteter: Aktivitetsstand
  /** Tidsrommet agendaen gjelder. */
  rom: Dagspenn
  iDag: IsoDate
  bareVakter?: boolean
  /** Det flaten viser, bygd av oppføringene og planen; bare når alt for tidsrommet er hentet. */
  lag: (poster: Agendapost[], plan: Lesbarplan) => T
  /** `henter`: det som står, er det forrige, mens tidsrommet som er bedt om, hentes. */
  children: (modell: T, henter: boolean) => ReactNode
}

export function Agendamodell<T>({ fagmiljo, plan, aktiviteter, rom, iDag, bareVakter = false, lag, children }: Agendamodellprops<T>) {
  const forlop = useForlop(fagmiljo, plan.state, iDag, rom.fra, rom.til, plan.state)
  const klar = dekker(plan.tidsrom, rom) && aktiviteter.status !== 'laster'
  const forekomster = aktiviteter.status === 'klar' ? aktiviteter.forekomster : null
  const modell = useMemo(
    () =>
      klar
        ? lag(
            agendaposter({ state: plan.state, meg: plan.grunnlag.meg, today: iDag, forekomster: forekomster ?? [], forlop }, { ...rom, bareVakter }),
            plan,
          )
        : null,
    // `rom` som verdier, så et nytt objekt med de samme dagene ikke bygger agendaen på nytt.
    [klar, plan, iDag, forekomster, forlop, rom.fra, rom.til, bareVakter, lag], // eslint-disable-line react-hooks/exhaustive-deps
  )
  const sist = useRef<T | null>(null)
  if (modell !== null) sist.current = modell
  const vist = modell ?? sist.current
  if (vist === null) return <Panelstatus innhold={{ status: 'laster' }} />
  return <>{children(vist, modell === null)}</>
}

/**
 * Beskjeden når noe av det som vises, kan mangle eller være foreldet: planen
 * (kalenderens dørklokke er nede, eller en oppdatering feilet), eller
 * aktivitetene (kunne ikke hentes, eller en oppdatering feilet). Planen
 * vises uansett; aktivitetene som mangler, er ikke tatt med.
 */
export function Agendabeskjed({ utdatert, provIgjenPlan, aktiviteter }: { utdatert: Utdatert; provIgjenPlan: () => void; aktiviteter: Aktivitetsstand }) {
  if (utdatert) return <Foreldet utdatert={utdatert} provIgjen={provIgjenPlan} />
  if (aktiviteter.status === 'feil')
    return (
      <p className="kal__sanntid" role="status">
        <KIkon navn="advarsel" /> De felles aktivitetene kunne ikke hentes, så de mangler her.
        <Knapp onClick={aktiviteter.provIgjen}>Prøv igjen</Knapp>
      </p>
    )
  if (aktiviteter.status === 'klar' && aktiviteter.foreldet) return <Utdatertlinje prefiks="kal" provIgjen={aktiviteter.provIgjen} />
  return null
}
