/**
 * Klientens inngang til periodeendringene (#862, felles kontrakt §2.4):
 * statusboblen, dra, håndtakene og markeringen regner planen med
 * `forhandsvis` og lagrer den med `lagre`, som ett steg i kalenderens Angre
 * og Gjør om (`leggTilSteg`).
 *
 * - `forhandsvis` regner planen lokalt og synkront mot kalenderen slik den
 *   vises (for vaktplanansvarlige med kladden lagt over) og statusseriene.
 *   Er datoene ikke hentet, ber den om dem, og planen er sperret til de er
 *   det.
 * - `lagre` sender planen samlet (`personal_endre_perioder`) med valgene
 *   brukeren tok og revisjonene brukeren så; serveren avgjør rettighetene,
 *   reglene og overtakelsene på nytt. Er noe endret siden planen ble regnet,
 *   lagres ingenting: svaret er `foreldet` med planen regnet på nytt, og
 *   kalenderen og seriene hentes igjen.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { DomainError } from '@delt/personal/commands'
import { erUendret, kanLagres, PERIODESPERRE, planleggPeriode, beskrivPeriodeendring, type Periodegrunnlag, type Periodeoperasjon, type Periodeplan, type Periodevalg } from '@delt/personal/periodeplan'
import { entryAt } from '@delt/personal/rules'
import type { Statusserie } from '@delt/personal/statusserier'
import { Kalenderfeil } from '../kalender/api'
import { tikk, useKalender } from '../kalender/Kalenderdata'
import { useKladd } from '../kalender/Kladdlag'
import { hentStatusserier, Seriekonflikter } from '../gjentakelse/statusserieapi'
import { angresteg, endrePerioder, periodekall, tidsrom, vises } from './periodelagring'

/**
 * Utfallet av en lagring. `uendret`: planen endrer ingenting (for eksempel en flytting til samme start), så
 * ingenting er sendt og det er ikke noe å angre. `foreldet`: kalenderen er endret siden planen ble regnet; vis
 * den nye planen, ingenting er lagret.
 */
export type Periodelagring =
  | { utfall: 'lagret' }
  | { utfall: 'uendret' }
  | { utfall: 'foreldet'; plan: Periodeplan }
  | { utfall: 'avvist'; melding: string }

export interface Periodeendringer {
  /** Planen for operasjonen med valgene, regnet lokalt og synkront. Endrer ingenting. */
  forhandsvis: (op: Periodeoperasjon, valg?: Periodevalg) => Periodeplan
  /** Lagrer planen som én endring med ett steg i Angre/Gjør om. */
  lagre: (plan: Periodeplan) => Promise<Periodelagring>
}

const VENT = 'Vent til den forrige endringen er lagret.'

export function usePeriodeendring(): Periodeendringer {
  const k = useKalender()
  const lag = useKladd()
  const [serier, settSerier] = useState<readonly Statusserie[] | null>(null)
  const { fagmiljo, endringsklokke } = k

  // Seriene fra i dag, hentet på nytt når kalenderen kan være endret (dørklokken) og etter hver lagring.
  const [seriesklokke, settSerieklokke] = useState(0)
  useEffect(() => {
    let aktuell = true
    hentStatusserier(fagmiljo)
      .then((s) => aktuell && settSerier(s))
      .catch(() => {}) // Står som før; planen er sperret til seriene er hentet.
    return () => {
      aktuell = false
    }
  }, [fagmiljo, endringsklokke, seriesklokke])

  // Det siste, også mellom tegningene.
  const ref = useRef({ k, lag, serier })
  ref.current = { k, lag, serier }

  const forhandsvis = useCallback((op: Periodeoperasjon, valg?: Periodevalg): Periodeplan => {
    const { k, lag, serier } = ref.current
    const g: Periodegrunnlag = {
      state: k.state,
      role: k.role,
      meg: k.meg,
      today: k.today,
      serier: serier ?? [],
      revisjon: k.revisjon,
      hentet: k.hentet,
      ...(lag.planlegger ? { lag: { operativ: lag.operativ, kladd: lag.kladd, gjeldende: lag.gjeldende } } : {}),
    }
    const plan = planleggPeriode(g, op, valg)
    // Datoene som mangler, hentes (etter tegningen); planen står sperret til de er det.
    if (plan.sperret.some((s) => s.grunn === PERIODESPERRE.hentes.grunn)) {
      const t = tidsrom(plan.endring, k.today)
      const r = plan.resultat
      const fra = t.fra < r.fra ? t.fra : r.fra
      const til = r.til && r.til > t.til ? r.til : t.til
      queueMicrotask(() => ref.current.k.vis(fra, til))
    }
    return serier ? plan : { ...plan, sperret: [...plan.sperret, PERIODESPERRE.serien] }
  }, [])

  const lagre = useCallback(
    async (plan: Periodeplan): Promise<Periodelagring> => {
      const { k, lag } = ref.current
      if (!plan.sperret.length && erUendret(plan.endring)) return { utfall: 'uendret' }
      if (!kanLagres(plan)) return { utfall: 'avvist', melding: plan.sperret[0]?.grunn ?? 'Velg hva som skal skje først.' }
      if (k.lagrer() || lag.arbeider) return { utfall: 'avvist', melding: VENT }
      const e = plan.endring
      const { fra, til } = tidsrom(e, k.today)
      let kall
      try {
        kall = periodekall(e, {
          versjon: k.versjon,
          erstatter: (c) => {
            if (c.erstatterRevisjon !== undefined) return c.erstatterRevisjon
            const o = entryAt(lag.operativ, c.personId, c.date)
            const r = o && k.revisjon(o)
            if (o && r === undefined) throw new DomainError(VENT)
            return r ?? null
          },
        })
      } catch (feil) {
        return { utfall: 'avvist', melding: (feil as Error).message }
      }
      const startet = tikk()
      try {
        const svar = await endrePerioder(k.fagmiljo, kall, plan.valg)
        k.taImot(vises(kall, svar, startet))
        const label = beskrivPeriodeendring(k.state, plan, k.today)
        const nr = k.leggTilSteg(label, angresteg(k.fagmiljo, e, plan.valg, kall, svar, k.today))
        k.notify(label, 'success', nr)
        settSerieklokke((n) => n + 1)
        await k.hentPaNytt(fra, til).catch(() => {})
        return { utfall: 'lagret' }
      } catch (feil) {
        if ((feil instanceof Kalenderfeil && feil.konflikt) || feil instanceof Seriekonflikter) {
          settSerieklokke((n) => n + 1)
          await k.hentPaNytt(fra, til).catch(() => {})
          return { utfall: 'foreldet', plan: forhandsvis(plan.operasjon, plan.valg) }
        }
        return { utfall: 'avvist', melding: feil instanceof Error ? feil.message : String(feil) }
      }
    },
    [forhandsvis],
  )

  return { forhandsvis, lagre }
}
