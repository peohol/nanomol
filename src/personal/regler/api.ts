/**
 * Kallene fanen Regler gjør (P4e, docs/personal-database.md, «Oppsettet»):
 * grunnlaget for virkningen før lagring, og lagringen. Databasen kontrollerer
 * rollen (`editRules`), formen og reglene ved hvert kall, og feilene kommer
 * tilbake med meldingen derfra: `konflikt` når en annen har lagret en ny
 * versjon imens, og koden `PT412` når kalenderen eller medarbeiderne er
 * endret siden virkningen ble regnet ut.
 */
import { addDays } from '@delt/personal/dates'
import { IMPACT_MIN_DAYS } from '@delt/personal/commands'
import { can } from '@delt/personal/permissions'
import type { IsoDate, PlannerState, RuleSet, Unit } from '@delt/personal/types'
import { hentGrunnlag } from '../grunnlag'
import { hentKalender, kall, Kalenderfeil } from '../kalender/api'
import { byggTilstand, lesKalendergrunnlag } from '../kalender/data'
import { hentKladd } from '../kalender/kladd'
import { tidsrom, tilLagring } from './modell'

/** Koden databasen gir når grunnlaget er endret siden virkningen ble regnet ut. */
export const GRUNNLAG_ENDRET = 'PT412'

/** Så mange ganger grunnlaget leses når det endres underveis, før det gis opp. */
export const MAKS_FORSOK = 3

/** Dagen, den siste registreringen fra i dag, og stempelet for alt virkningen regnes ut fra. */
interface Stempel {
  iDag: IsoDate
  siste: IsoDate | null
  stempel: string
}

function lesStempel(svar: unknown): Stempel {
  const s = (typeof svar === 'object' && svar !== null ? svar : {}) as Record<string, unknown>
  if (typeof s.i_dag !== 'string' || typeof s.stempel !== 'string') throw new Error('Virkningen kunne ikke regnes ut. Prøv igjen.')
  return { iDag: s.i_dag, siste: typeof s.siste === 'string' ? s.siste : null, stempel: s.stempel }
}

const hentStempel = (fagmiljo: string): Promise<Stempel> => kall('personal_virkningsgrunnlag', { fagmiljo }, lesStempel)

/** Det virkningen regnes ut fra, lest i én sammenheng (stempelet er det samme før og etter). */
export interface Virkningsgrunnlag {
  /** Medarbeiderne, oppsettet og registreringene fra i dag. */
  tilstand: PlannerState
  /** Dagen virkningen og en lagring gjelder fra. */
  iDag: IsoDate
  /** Den gjeldende versjonen av oppsettet. */
  versjon: number
  enhet: Unit
  /** Sendes med lagringen, som avvises når noe av dette er endret. */
  stempel: string
  /** Kladden i Vaktfordeling har et automatisk forslag (P4c), som et nytt oppsett gjør foreldet. */
  forslag: boolean
}

/**
 * Grunnlaget, kladden og registreringene fra i dag og minst 365 dager frem,
 * eller til den siste når den ligger lenger frem (A-REG-04), hentet i tidsrom
 * kalenderen tar imot. Dager før i dag hentes ikke: de vurderes etter
 * oppsettet som gjaldt da og endres ikke av et nytt. Stempelet leses før og
 * etter; er noe endret imens, også dagen, leses alt på nytt.
 */
export async function hentVirkningsgrunnlag(fagmiljo: string): Promise<Virkningsgrunnlag> {
  for (let forsok = 0; forsok < MAKS_FORSOK; forsok++) {
    const for_ = await hentStempel(fagmiljo)
    const minst = addDays(for_.iDag, IMPACT_MIN_DAYS - 1)
    const til = for_.siste && for_.siste > minst ? for_.siste : minst
    const [personal, kladd, deler] = await Promise.all([
      hentGrunnlag(fagmiljo),
      hentKladd(fagmiljo),
      Promise.all(tidsrom(for_.iDag, til).map((t) => hentKalender(fagmiljo, t.fra, t.til))),
    ])
    const etter = await hentStempel(fagmiljo)
    if (etter.stempel !== for_.stempel) continue
    const g = lesKalendergrunnlag(personal, fagmiljo)
    if (!can(g.rolle, 'editRules')) throw new Kalenderfeil('Rollen din i kalenderen gir ikke tilgang til dette.', false, undefined, '42501')
    return {
      tilstand: byggTilstand(g, deler.flat().map((o) => o.entry), for_.iDag),
      iDag: for_.iDag,
      versjon: g.regelsett[g.regelsett.length - 1]!.version,
      enhet: g.enhet,
      stempel: for_.stempel,
      forslag: Boolean(kladd.kladd?.forslag),
    }
  }
  throw new Error('Kalenderen endres akkurat nå, så virkningen kan ikke regnes ut. Prøv igjen om litt.')
}

/**
 * Lagrer utkastet som en ny versjon fra i dag, bare når grunnlaget fortsatt
 * er det virkningen ble regnet ut fra; `versjon` er den utkastet bygger på.
 */
export const lagreRegler = (fagmiljo: string, grunnlag: Virkningsgrunnlag, utkast: RuleSet, versjon: number): Promise<void> =>
  kall(
    'personal_lagre_regler',
    { fagmiljo, oppsett: tilLagring(grunnlag.enhet, utkast), forventet_versjon: versjon, forventet_stempel: grunnlag.stempel },
    () => undefined,
  )
