/**
 * Hentingen bak den personlige agendaen (#1007): den operative planen
 * (`useLesbarplan`, aldri kladden) og de felles aktivitetene som gjelder den
 * innloggede (`useAktiviteter`), hentet samtidig og ferske med kalenderens
 * dørklokke. Det som alt er hentet i økten (mellomlageret, #898), vises med en
 * gang, og det nye hentes i bakgrunnen uten å blinke.
 *
 * Aktivitetene hentes bare når fagmiljøet har dem (`personal-aktiviteter`);
 * uten dem er agendaen planen alene. Feiler aktivitetene, står planen med en
 * beskjed om at aktivitetene mangler (`Aktivitetsstand`).
 */
import { useCallback, useMemo } from 'react'
import type { Aktivitetsforekomst } from '@delt/personal/aktiviteter'
import type { IsoDate } from '@delt/personal/types'
import { harFunksjon, useRettigheter } from '../../auth/rettigheter'
import { AKTIVITETSFUNKSJON } from '../../personaltilgang'
import { useAktiviteter } from '../aktiviteter/hent'
import { tidssoneFor } from '../kalender/data'
import { useDagensDato } from '../kalender/klokke'
import { useLesbarplan, type Plantilstand, type Tidsrom } from '../forside/plan'
import type { Personalgrunnlag } from '../grunnlag'
import { useGrunnlag } from '../lagretGrunnlag'
import type { Dagspenn } from './agenda'

/**
 * Kalenderens grunnlag (fra mellomlageret når det alt er hentet, #898) og
 * fagmiljøets «i dag» i tidssonen derfra, så tidsrommet og aktivitetene kan
 * hentes samtidig med planen. «I dag» skifter ved midnatt. `mangler` sier
 * hvorfor grunnlaget ikke er der ennå: det hentes, hentingen feilet (med
 * «Prøv igjen»), eller fagmiljøet har ingen kalender. Feiler en ny henting
 * mens et grunnlag alt vises, står det som vises.
 */
export function useKalendergrunnlag(fagmiljo: string): {
  grunnlag: Personalgrunnlag | null
  iDag: IsoDate | null
  mangler: { status: 'laster' } | { status: 'feil'; provIgjen: () => void } | { status: 'finnesIkke' } | null
} {
  const { tilstand, hentPaNytt } = useGrunnlag(fagmiljo)
  const grunnlag = tilstand.status === 'klar' && tilstand.data.finnes ? tilstand.data.grunnlag : null
  const iDag = useDagensDato(useMemo(() => (grunnlag ? tidssoneFor(grunnlag, fagmiljo) : null), [grunnlag, fagmiljo]))
  const mangler = useMemo(() => {
    if (tilstand.status === 'laster') return { status: 'laster' } as const
    if (tilstand.status === 'feil') return { status: 'feil', provIgjen: () => void hentPaNytt() } as const
    return tilstand.data.finnes ? null : ({ status: 'finnesIkke' } as const)
  }, [tilstand, hentPaNytt])
  return { grunnlag, iDag, mangler }
}

/** Hvor langt aktivitetene er kommet for tidsrommet som er bedt om. */
export type Aktivitetsstand =
  /** Fagmiljøet har ingen felles aktiviteter (eller de er borte for den innloggede). */
  | { status: 'ingen' }
  | { status: 'laster' }
  | { status: 'feil'; provIgjen: () => void }
  /** `foreldet`: en ny henting av det samme feilet, og det som vises, kan være utdatert. */
  | { status: 'klar'; forekomster: Aktivitetsforekomst[]; foreldet: boolean; provIgjen: () => void }

export interface Agendadata {
  plan: Plantilstand
  aktiviteter: Aktivitetsstand
  /** Henter aktivitetene på nytt etter en endring i aktivitetsvinduet. */
  aktiviteterEndret: () => void
}

/** Om tidsrommet `a` dekker hele `b`. */
const dekker = (a: Dagspenn, b: Dagspenn): boolean => a.fra <= b.fra && a.til >= b.til

/**
 * Planen for `planrom` og aktivitetene for `aktivitetsrom` (som kan være
 * kortere, som uka i forsidepanelet, der planen også ser etter neste vakt).
 * `nokkel` sier hvilket utsnitt det er; samme nøkkel med et nytt tidsrom
 * lar det forrige stå mens det nye hentes. Uten tidsrom hentes ingenting.
 */
export function useAgendadata(fagmiljo: string, nokkel: string, planrom: Dagspenn | null, aktivitetsrom: Dagspenn | null, vedOppdatering?: () => void): Agendadata {
  const medAktiviteter = harFunksjon(useRettigheter(), AKTIVITETSFUNKSJON, fagmiljo)
  const fra = planrom?.fra
  const til = planrom?.til
  const tidsrom = useCallback((): Tidsrom => ({ fra: fra!, til: til! }), [fra, til])
  const plan = useLesbarplan(fagmiljo, nokkel, fra && til ? tidsrom : null, vedOppdatering)
  const a = useAktiviteter(medAktiviteter && aktivitetsrom ? fagmiljo : null, aktivitetsrom?.fra ?? null, aktivitetsrom?.til ?? null)
  const aktiviteter = useMemo((): Aktivitetsstand => {
    if (!medAktiviteter || a.status === 'skjult') return { status: 'ingen' }
    if (a.status === 'feil') return { status: 'feil', provIgjen: a.provIgjen }
    // Mens et nytt tidsrom hentes, står det forrige: det regnes som at aktivitetene for dette hentes.
    if (a.status === 'laster' || !aktivitetsrom || !a.fra || !a.til || !dekker({ fra: a.fra, til: a.til }, aktivitetsrom)) return { status: 'laster' }
    const provIgjen = () => void a.hentPaNytt()
    return { status: 'klar', forekomster: a.forekomster, foreldet: a.foreldet, provIgjen }
  }, [medAktiviteter, a, aktivitetsrom])
  const hentAktiviteter = a.hentPaNytt
  const aktiviteterEndret = useCallback(() => void hentAktiviteter(), [hentAktiviteter])
  return { plan, aktiviteter, aktiviteterEndret }
}

export { dekker }
