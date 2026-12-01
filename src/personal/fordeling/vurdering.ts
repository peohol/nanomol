/**
 * Vurderingen av en plass og vaktbelastningen på serveren (P4d,
 * docs/personal.md §8.7, A-FKL-01/02, A-BEL-01–05). Begge bygger på
 * vaktfritaket, som vaktplanansvarlig ikke skal se (A-FRI-04), så de regnes
 * her fra det samme grunnlaget som forslaget (`personal_fordelingsgrunnlag`),
 * og nettleseren får bare lesemodellen for rollen: uten fritaksmyndighet er
 * «Mulig» uten tall og uten leddene, og forventet antall og avvik er utelatt
 * (`seesExemptionDetails`).
 *
 * Begge gjelder planen slik den står, med kladden lagt over (konfliktene
 * ikke), også når den er justert for hånd. Uten nettverk og uten nøkler, så
 * de prøves for seg.
 */
import { assessSlots, workload, type AllocationRequest, type CandidateExplanation, type UnassessedReason, type Workload } from '@delt/personal/allocation'
import { DomainError } from '@delt/personal/commands'
import { publisertKladdTilstand, vaktensOpphav, type Kladd, type Kladdvisning, type Vakteopphav } from '@delt/personal/kladd'
import { seesExemptionDetails } from '@delt/personal/permissions'
import { cellKey } from '@delt/personal/rules'
import type { IsoDate } from '@delt/personal/types'
import { ENDRET_OPPSETT, gjeldendeI, grunnlagstidsrom, type Fordelingsgrunnlag } from './forslag'

export const PASSERT = 'Passerte dager vurderes ikke.'

/** En medarbeiders vurdering for plassen, slik rollen får se den. */
export type Kandidatvurdering = Pick<CandidateExplanation, 'personId' | 'name' | 'verdict' | 'delta' | 'breakdown' | 'reason'>

/** Én plass av vakttypen den dagen: den som har den (eller ingen), og hver medarbeider. */
export interface Plassvurdering {
  personId: string | null
  /** Hvordan vakten kom dit (A-FKL-03), når plassen er besatt. */
  opphav?: Vakteopphav
  /** Plassen trengs, men det er ikke plass til en til. */
  sperret?: string
  kandidater: Kandidatvurdering[]
}

/** Hvorfor en vakt av typen den dagen ikke er en plass (`UnassessedReason`), på norsk. */
export type Annengrunn = 'laast' | 'publisert' | 'ugyldig' | 'overskudd'

const GRUNN: Record<UnassessedReason, Annengrunn> = { locked: 'laast', published: 'publisert', invalid: 'ugyldig', surplus: 'overskudd' }

/**
 * En vakt av typen den dagen som ikke er en plass fordelingen vurderer: låst,
 * publisert uten tillatelse, åpen men i strid med reglene nå (fordelingen
 * fjerner den), eller åpen og utover behovet (fordelingen lar den stå).
 */
export interface Annenvakt {
  personId: string
  name: string
  grunn: Annengrunn
  /** Regelbruddet, for `ugyldig`. */
  problem?: string
  /** Hvordan vakten kom dit, for de åpne (`ugyldig` og `overskudd`). */
  opphav?: Vakteopphav
}

export interface Vurdering {
  dato: IsoDate
  statusId: string
  /** Om tallene er med (`seesExemptionDetails`). */
  detaljert: boolean
  plasser: Plassvurdering[]
  andre: Annenvakt[]
}

/**
 * Fordelingen plassen vurderes etter: forslagets når dagen er i det (fra i
 * dag), ellers bare dagen, med kladdens tillatelse til å endre publisert plan.
 * Kaster for en passert dag.
 */
export function vurderingsforesporsel(kladd: Kladd | null, dato: IsoDate, iDag: IsoDate): AllocationRequest {
  if (dato < iDag) throw new DomainError(PASSERT)
  const r = kladd?.forslag?.request
  const fra = r && r.from < iDag ? iDag : r?.from
  if (r && fra && dato >= fra && dato <= r.to) return { ...r, from: fra }
  return { from: dato, to: dato, mode: 'repair', allowPublished: !!kladd?.tillatPublisert }
}

/** Planen slik den blir når kladden publiseres nå (ikke konfliktene), med fritakene som da står, og cellene som er lagt over. */
const medKladden = (g: Fordelingsgrunnlag): Kladdvisning => publisertKladdTilstand(g.op, g.kladd.kladd, g.iDag, gjeldendeI(g))

/** Kaster når grunnlaget er lest for et annet tidsrom enn `request` krever nå. */
function krevTidsrom(g: Fordelingsgrunnlag, fra: IsoDate, til: IsoDate) {
  if (fra !== g.fra || til !== g.til) throw new DomainError(ENDRET_OPPSETT)
}

/** Hver plass av vakttypen `statusId` dagen `dato`, vurdert i planen slik den står. */
export function lagVurdering(g: Fordelingsgrunnlag, request: AllocationRequest, dato: IsoDate, statusId: string): Vurdering {
  const t = grunnlagstidsrom(g.op, request, g.iDag)
  krevTidsrom(g, t.fra, t.til)
  const detaljert = seesExemptionDetails(g.rolle)
  const v = medKladden(g)
  const lagtOver = new Map(v.anvendt.map((c) => [cellKey(c.personId, c.date), c]))
  const forslag = g.kladd.kladd?.forslag
  const opphav = (personId: string) => vaktensOpphav(forslag, lagtOver.get(cellKey(personId, dato)), dato)
  const dag = assessSlots(v.state, request, dato, statusId, g.iDag, { detailed: detaljert })
  const plasser = dag.slots.map(
    (p): Plassvurdering => ({
      personId: p.personId,
      ...(p.personId ? { opphav: opphav(p.personId) } : {}),
      ...(p.blocked ? { sperret: p.blocked } : {}),
      kandidater: p.candidates.map(({ personId, name, verdict, delta, breakdown, reason }) => ({
        personId,
        name,
        verdict,
        ...(detaljert && delta !== undefined ? { delta } : {}),
        ...(detaljert && breakdown ? { breakdown } : {}),
        ...(reason ? { reason } : {}),
      })),
    }),
  )
  const navn = new Map(v.state.people.map((x) => [x.id, x.name]))
  const andre = dag.others.map(
    (o): Annenvakt => ({
      personId: o.personId,
      name: navn.get(o.personId) ?? '',
      grunn: GRUNN[o.reason],
      ...(o.problem ? { problem: o.problem } : {}),
      ...(o.reason === 'invalid' || o.reason === 'surplus' ? { opphav: opphav(o.personId) } : {}),
    }),
  )
  return { dato, statusId, detaljert, plasser, andre }
}

/**
 * Vaktbelastningen `fra`–`til`: den publiserte planen, og med kladden når den
 * har celler eller et beregnet forslag, også uten endringer (A-BEL-03). En tom
 * kladd uten forslag er ingen plan å sammenligne med.
 */
export function lagBelastning(g: Fordelingsgrunnlag, fra: IsoDate, til: IsoDate): Workload {
  krevTidsrom(g, fra, til)
  const kladd = g.kladd.kladd
  const proposal = kladd && (kladd.celler.length || kladd.forslag) ? { state: medKladden(g).state, from: kladd.fra, to: kladd.til } : undefined
  return workload(g.op, fra, til, g.iDag, { ...(proposal ? { proposal } : {}), exemptionDetails: seesExemptionDetails(g.rolle) })
}

