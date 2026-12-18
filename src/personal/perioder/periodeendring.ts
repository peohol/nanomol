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
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { DomainError } from '@delt/personal/commands'
import { kanLagres, PERIODESPERRE, planenErUendret, planleggPeriode, beskrivPeriodeendring, type Periodeendring, type Periodegrunnlag, type Periodeoperasjon, type Periodeplan, type Periodevalg } from '@delt/personal/periodeplan'
import type { Gjenopprettingsmerke } from '@delt/personal/historikk'
import type { Statusserie } from '@delt/personal/statusserier'
import type { IsoDate } from '@delt/personal/types'
import { Kalenderfeil } from '../kalender/api'
import { tikk, useKalender } from '../kalender/Kalenderdata'
import { useKladd } from '../kalender/Kladdlag'
import { erstatning } from '../kalender/kladdmodell'
import { hentStatusserier, Seriekonflikter } from '../gjentakelse/statusserieapi'
import { useHarGjentakelser } from '../gjentakelse/serieredigeringskontekst'
import { useFerietilstand } from '../ferie/Feriekalender'
import { angrestegFor, endreAlle, gjenopprettingsdeler, gjenopprettPerioder, periodekall, samletVises, tidsrom, vises, type Periodekall, type Revisjonskilde } from './periodelagring'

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
  /**
   * Lagrer planen som én endring med ett steg i Angre/Gjør om. Med `gjenoppretting` (#957) lagres den som en
   * gjenoppretting av tilstanden merket viser til, med teksten i angrelisten og meldingen.
   */
  lagre: (plan: Periodeplan, gjenoppretting?: Gjenoppretting) => Promise<Periodelagring>
  /** Statusseriene fra i dag planen regnes mot; `null` til de er hentet. */
  serier: readonly Statusserie[] | null
  /**
   * Ber om statusseriene (`forhandsvis` gjør det selv). De hentes først når noe trenger dem, og bare med
   * funksjonen `personal-gjentakelser`, som serveren krever for dem.
   */
  trengSerier: () => void
  /** Periodeendringene er i bruk: funksjonen `personal-gjentakelser` er på i fagmiljøet. */
  aktiv: boolean
}

/** En gjenoppretting slik den lagres: henvisningen til tilstanden, og teksten i angrelisten og meldingen. */
export interface Gjenoppretting {
  merke: Gjenopprettingsmerke
  tekst: string
}

const VENT = 'Vent til den forrige endringen er lagret.'
const INGENTING_ENDRET = 'Ingenting er endret.'

/** Tidsrommet alle endringene rører. */
function samletTidsrom(endringer: readonly Periodeendring[], today: IsoDate): { fra: IsoDate; til: IsoDate } {
  const t = endringer.map((e) => tidsrom(e, today))
  return { fra: t.map((x) => x.fra).sort()[0] ?? today, til: t.map((x) => x.til).sort()[t.length - 1] ?? today }
}

export function usePeriodeendring(): Periodeendringer {
  const k = useKalender()
  const lag = useKladd()
  const aktiv = useHarGjentakelser()
  const [serier, settSerier] = useState<readonly Statusserie[] | null>(null)
  const { fagmiljo, endringsklokke } = k

  // Seriene fra i dag, hentet først når noe trenger dem (en plan, flervalget), og så på nytt når kalenderen kan
  // være endret (dørklokken) og etter hver lagring. Uten gjentakelsene hentes de ikke: serveren avviser kallet.
  const [onsket, settOnsket] = useState(false)
  const [seriesklokke, settSerieklokke] = useState(0)
  useEffect(() => {
    if (!aktiv || !onsket) return
    let aktuell = true
    hentStatusserier(fagmiljo)
      .then((s) => aktuell && settSerier(s))
      .catch(() => {}) // Står som før; planen er sperret til seriene er hentet.
    return () => {
      aktuell = false
    }
  }, [aktiv, onsket, fagmiljo, endringsklokke, seriesklokke])
  // Et annet fagmiljø: seriene derfra gjelder ikke.
  useEffect(() => settSerier(null), [fagmiljo])

  // Det siste, også mellom tegningene.
  const ferie = useFerietilstand()
  const ref = useRef({ k, lag, serier, onsket, ferie })
  ref.current = { k, lag, serier, onsket, ferie }

  // Kan kalles under tegningen (en forhåndsvisning): tilstanden settes etter den.
  const trengSerier = useCallback(() => {
    if (!ref.current.onsket) queueMicrotask(() => settOnsket(true))
  }, [])

  const forhandsvis = useCallback((op: Periodeoperasjon, valg?: Periodevalg): Periodeplan => {
    trengSerier()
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
      const t = samletTidsrom(plan.endringer, k.today)
      const r = plan.resultat
      const fra = t.fra < r.fra ? t.fra : r.fra
      const til = r.til && r.til > t.til ? r.til : t.til
      queueMicrotask(() => ref.current.k.vis(fra, til))
    }
    return serier ? plan : { ...plan, sperret: [...plan.sperret, PERIODESPERRE.serien] }
  }, [trengSerier])

  const lagre = useCallback(
    async (plan: Periodeplan, gjenoppretting?: Gjenoppretting): Promise<Periodelagring> => {
      const { k, lag, ferie } = ref.current
      if (!plan.sperret.length && planenErUendret(plan)) return { utfall: 'uendret' }
      if (!kanLagres(plan)) return { utfall: 'avvist', melding: plan.sperret[0]?.grunn ?? 'Velg hva som skal skje først.' }
      if (k.lagrer() || lag.arbeider) return { utfall: 'avvist', melding: VENT }
      const endringer = plan.endringer
      // En endring som tar ferie leder har godkjent, spør først (#1044).
      if (!(await ferie.bekreftEndring(ferie.tapte(endringer.flatMap((e) => e.celler))))) return { utfall: 'avvist', melding: INGENTING_ENDRET }
      const { fra, til } = samletTidsrom(endringer, k.today)
      let kall: Periodekall[]
      const kilde: Revisjonskilde = {
        versjon: k.versjon,
        erstatter: erstatning(lag.operativ, k.revisjon, () => new DomainError(VENT)),
      }
      try {
        kall = endringer.map((e) => periodekall(e, kilde))
      } catch (feil) {
        return { utfall: 'avvist', melding: (feil as Error).message }
      }
      const startet = tikk()
      try {
        const svar = await (gjenoppretting
          ? gjenopprettPerioder(k.fagmiljo, gjenopprettingsdeler(endringer, kall, plan.valg), gjenoppretting.merke)
          : endreAlle(
              k.fagmiljo,
              kall.map((x) => ({ endring: x, valg: plan.valg })),
            ))
        k.taImot(samletVises(kall.map((x, i) => vises(x, svar[i]!, startet))))
        const label = gjenoppretting?.tekst ?? beskrivPeriodeendring(k.state, plan, k.today)
        const nr = k.leggTilSteg(
          label,
          angrestegFor(
            k.fagmiljo,
            endringer.map((e, i) => ({ e, valg: plan.valg, kall: kall[i]!, svar: svar[i]! })),
            k.today,
            gjenoppretting?.merke,
          ),
        )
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

  return useMemo(() => ({ forhandsvis, lagre, serier, trengSerier, aktiv }), [forhandsvis, lagre, serier, trengSerier, aktiv])
}
