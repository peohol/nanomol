/**
 * Det automatiske forslaget på serveren (P4c, docs/personal.md §8.7,
 * personal-design.md §5, B19): fra grunnlaget databasen gir tjenesterollen
 * (`public.personal_fordelingsgrunnlag`, med vaktfritaket) til endringene i
 * kladden (`public.personal_lagre_forslag`) og forslaget slik rollen får se
 * det (`proposalView`, A-FRI-04).
 *
 * Fordelingen er den samme som i prototypen: kladdceller i konflikt i
 * perioden vurderes på nytt, resten av kladden står, forslaget lages oppå
 * kladden og alle endringene fra i dag går i kladden (`fordelEndring` med
 * `alltidKladd`). Uten nettverk og uten nøkler, så den prøves for seg.
 */
import { acceptProposal, proposalView, proposeAllocation, type AllocationRequest, type ProposalView } from '@delt/personal/allocation'
import { inputRange } from '@delt/personal/allocation/model'
import { DomainError } from '@delt/personal/commands'
import { fordelEndring, kladdTilstand, medRevisjon, publisertKladdTilstand, nyttForslagHinder, utenKonflikter, type Kladdcelle } from '@delt/personal/kladd'
import { isRole } from '@delt/personal/permissions'
import { entryAt } from '@delt/personal/rules'
import type { IsoDate, PlannerState, Role } from '@delt/personal/types'
import { byggTilstand, lesKalendergrunnlag, lesOppforinger, liste, objekt, tekst, type Kalendergrunnlag, type Stillingsperiode } from '../kalender/data'
import { endredeCeller, kladdendringer, lesKladdsvar, type Kladdendring, type Kladdsvar } from '../kalender/kladdmodell'

/** Tidsrommet grunnlaget leses for: alt som kan påvirke forslaget (`inputRange`). */
export const grunnlagstidsrom = (state: PlannerState, request: AllocationRequest, iDag: IsoDate): { fra: IsoDate; til: IsoDate } => {
  const r = inputRange(state, request, iDag)
  return { fra: r.from, til: r.to }
}

/** Grunnlaget slik databasen ga det, lest om til domenets tilstand. */
export interface Fordelingsgrunnlag {
  rolle: Role
  iDag: IsoDate
  /** Den operative planen i tidsrommet, med vaktfritaket. */
  op: PlannerState
  /** Den ordinære revisjonen til hver registrering, etter ID. */
  revisjoner: ReadonlyMap<string, number>
  kladd: Kladdsvar
  fra: IsoDate
  til: IsoDate
  avtrykk: string
  /**
   * Til og med hvilken dato de gjentakende statusene står i kalenderen, avkortet
   * til `til` (`personal.seriegrunnlag`, i avtrykket); `null` når seriene ikke
   * er i drift. Et forslag forbi den avvises.
   */
  seriedekning: IsoDate | null
}

function lesStillinger(v: unknown): Map<string, Stillingsperiode[]> {
  const ut = new Map<string, Stillingsperiode[]>()
  for (const x of liste(v)) {
    const o = objekt(x)
    const m = tekst(o.medarbeider)
    const fra = tekst(o.fra)
    const til = tekst(o.til)
    if (!m || !fra || !til) continue
    const fjernet = tekst(o.fjernet)
    ut.set(m, [...(ut.get(m) ?? []), { fra, til, stilling: tekst(o.stilling), ...(fjernet ? { fjernet } : {}) }])
  }
  return ut
}

/** Svaret fra `personal_fordelingsgrunnlag`, eller en feil når det mangler noe. */
export function lesFordelingsgrunnlag(svar: unknown, fagmiljo: string): Fordelingsgrunnlag {
  const o = objekt(svar)
  const fg = objekt(o.forslagsgrunnlag)
  const fra = tekst(fg.fra)
  const til = tekst(fg.til)
  const avtrykk = tekst(o.avtrykk)
  if (!isRole(o.rolle) || !fra || !til || !avtrykk) throw new Error('Grunnlaget for forslaget har feil form.')
  const kg: Kalendergrunnlag = {
    ...lesKalendergrunnlag({ rolle: o.rolle, svar: { ...objekt(fg.grunnlag), publisertTil: o.publisertTil } }, fagmiljo),
    stillinger: lesStillinger(fg.stillinger),
  }
  const lest = lesOppforinger(fg.oppforinger)
  return {
    rolle: o.rolle,
    iDag: kg.iDag,
    op: byggTilstand(
      kg,
      lest.map((l) => l.entry),
    ),
    revisjoner: new Map(lest.map((l) => [l.entry.id, l.versjon.revisjon])),
    kladd: lesKladdsvar(o),
    fra,
    til,
    avtrykk,
    seriedekning: tekst(fg.seriedekning),
  }
}

/** Om en kladdcelle fortsatt bygger på den operative cellen, etter de ordinære revisjonene i grunnlaget. */
export const gjeldendeI = (g: Fordelingsgrunnlag) => medRevisjon((e) => g.revisjoner.get(e.id))

/** Det som lagres i kladden med forslaget (`personal_lagre_forslag`). */
export interface Lagring {
  endringer: Kladdendring[]
  forslag: { request: AllocationRequest; notater: string[]; grunnlagFra: IsoDate; grunnlagTil: IsoDate }
  avtrykk: string
}

/** Forslaget slik rollen får se det, uten tilstanden (nettleseren har kalenderen selv). */
export type Forslagsvisning = Omit<ProposalView, 'state'>

export const ENDRET_OPPSETT = 'Oppsettet er endret mens forslaget ble laget. Lag forslaget på nytt.'
export const OPERATIV_ENDRING = 'Forslaget ville endret noe utenfor kladden. Ingenting er lagret.'

/**
 * Lager forslaget for `request` oppå kladden. Kaster `DomainError` med
 * meldingen til brukeren når det ikke kan lages (perioden, reglene, eller et
 * grunnlag lest for et annet tidsrom enn oppsettet nå krever).
 */
export function lagForslag(g: Fordelingsgrunnlag, request: AllocationRequest): { lagring: Lagring; visning: (rolle: Role) => Forslagsvisning } {
  const { op, iDag, rolle } = g
  const tidsrom = grunnlagstidsrom(op, request, iDag)
  if (tidsrom.fra !== g.fra || tidsrom.til !== g.til) throw new DomainError(ENDRET_OPPSETT)
  const kladd = g.kladd.kladd
  const hinder = nyttForslagHinder(kladd, request, iDag)
  if (hinder) throw new DomainError(hinder)
  const gjeldende = gjeldendeI(g)
  const iPerioden = (c: Kladdcelle) => c.date >= request.from && c.date <= request.to
  const kladd0 = kladd ? utenKonflikter(kladd, kladdTilstand(op, kladd, iDag, gjeldende).konflikter.filter(iPerioden)) : null
  // Med fritakene slik de står etter publisering, som belastningen.
  const grunnlag = publisertKladdTilstand(op, kladd0, iDag, gjeldende).state
  const p = proposeAllocation(grunnlag, rolle, request, iDag)
  const neste = acceptProposal(grunnlag, rolle, p, iDag)
  const f = fordelEndring(op, kladd0, grunnlag, neste, iDag, { alltidKladd: true, gjeldende })
  if (f.op !== op) throw new DomainError(OPERATIV_ENDRING)
  /** Den ordinære revisjonen en ny kladdcelle bygger på. */
  const erstatter = (c: Kladdcelle): number | null => {
    if (c.erstatterRevisjon !== undefined) return c.erstatterRevisjon
    const o = entryAt(op, c.personId, c.date)
    return o ? (g.revisjoner.get(o.id) ?? null) : null
  }
  return {
    lagring: {
      endringer: kladdendringer(kladd, endredeCeller(kladd, f.kladd), erstatter),
      // Uten navn: medarbeiderne står som henvisninger og slås opp ved visning (B9).
      forslag: { request, notater: p.noteTemplates, grunnlagFra: g.fra, grunnlagTil: g.til },
      avtrykk: g.avtrykk,
    },
    // Etter rollen ved lagringen, som kan være en annen enn da grunnlaget ble lest (K-DAT-1).
    visning: (r) => {
      const { state: _s, ...v } = proposalView(p, r)
      return v
    },
  }
}
