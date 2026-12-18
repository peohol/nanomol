/**
 * Den eneste inngangen til periodeendringer i kalenderen (#860 del D, #864,
 * felles kontrakt §3): statusboblen, og dra, håndtakene og markeringen i
 * tidslinjen (C) kaller `apnePeriodeendring(op, { kilde, anker })`.
 *
 * Planen regnes lokalt av B (`usePeriodeendring().forhandsvis`). Trenger den
 * ingen valg, lagres den med en gang, uten dialog; ellers viser
 * `Periodekonsekvens` valgene i den rekkefølgen planen trenger dem, og hvert
 * valg regner planen på nytt før neste trinn (et valg kan endre konsekvensene).
 * Overtakelsestrinnet kommer bare når en kollega mister en vakt. Er
 * kalenderen endret når planen lagres (PT409), vises den nye planen, og alle
 * valg tas på nytt; ingenting brukeren ikke har sett, lagres.
 *
 * En markering uten status (`{ art: 'sett', status: '' }`) åpner periodemenyen
 * ved ankeret, med datoene utfylt; valget der går videre hit som en vanlig
 * operasjon. Løftet som `apnePeriodeendring` gir, avgjøres når alt er avgjort:
 * lagret, avbrutt (også Escape, «Avbryt» i menyen og en plan som ikke endrer
 * noe) eller feilet, så den som kalte, kan fjerne forhåndsvisningen sin da.
 */
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { PERIODESPERRE, type Periodeoperasjon, type Periodeplan, type Periodevalg } from '@delt/personal/periodeplan'
import { somPeriode } from '@delt/personal/fravaersperioder'
import { entriesAt, periodeRegler } from '@delt/personal/rules'
import { useBevart } from '../../oppdatering/Bevaring'
import { useSerieredigering } from '../gjentakelse/serieredigeringskontekst'
import { useKalender } from '../kalender/Kalenderdata'
import { Periodekonsekvens, type Periodesteg } from './Periodekonsekvens'
import { usePeriodeendring, type Periodeendringer } from './periodeendring'
import { Periodemeny } from './Periodemeny'

export type Periodekilde = 'boble' | 'dra' | 'handtak' | 'markering' | 'flervalg'
export type Periodeutfall = 'lagret' | 'avbrutt' | 'feilet'
export type Periodeanker = HTMLElement | { x: number; y: number }

export interface Periodeflyt {
  apnePeriodeendring: (op: Periodeoperasjon, hvor: { kilde: Periodekilde; anker?: Periodeanker | null }) => Promise<Periodeutfall>
  /** En lagring går, eller dialogen eller menyen står åpen. */
  opptatt: boolean
  /**
   * Planen for en operasjon, fra den samme `usePeriodeendring` som inngangen
   * (forhåndsvisningen under et drag i tidslinjen, uten en egen henting av seriene).
   * `undefined` uten inngang: da finnes ingen periodeendringer.
   */
  forhandsvis?: Periodeendringer['forhandsvis']
  /** Statusseriene planen regnes mot (flervalget grupperer perioder etter dem, #900); `undefined` uten inngang. */
  serier?: Periodeendringer['serier']
  /** Ber om statusseriene, som hentes først når noe trenger dem; `undefined` uten inngang. */
  trengSerier?: Periodeendringer['trengSerier']
  /**
   * Lagrer en plan fra `forhandsvis` som ett steg i Angre, for den som viser sin egen forhåndsvisning
   * (gjenopprettingen i endringshistorikken, #957); `undefined` uten inngang.
   */
  lagre?: Periodeendringer['lagre']
}

/** Det som står åpent, og som tas vare på over en oppdatering av appen (uten ankeret og løftet). */
interface Ventende {
  op: Periodeoperasjon
  /** Valgene som er tatt, i rekkefølge (for «Tilbake»). */
  valg: Periodevalg[]
  foreldet?: boolean
  /** Menyen for en markering uten status. */
  meny?: boolean
}

const Kontekst = createContext<Periodeflyt | null>(null)

const INGEN: Periodeflyt = { apnePeriodeendring: () => Promise.resolve('avbrutt'), opptatt: false }

/** Inngangen, eller en som aldri endrer noe utenfor kalenderen. */
export const usePeriodeflyt = (): Periodeflyt => useContext(Kontekst) ?? INGEN

/** Sperrer som går over av seg selv: datoene eller seriene er ikke hentet ennå. */
const FORBIGAENDE: ReadonlySet<string> = new Set([PERIODESPERRE.hentes.grunn, PERIODESPERRE.serien.grunn])
/** Så lenge ventes det stille på det som hentes, før sperren vises. */
const VENT_MS = 8000
const SJEKK_MS = 200
/** Meldingen når også den nye planen var foreldet da den ble lagret (prøves bare én gang av seg selv). */
const FORELDET_IGJEN = 'Kalenderen ble endret igjen mens perioden ble lagret. Ingenting er lagret; prøv på nytt.'

/**
 * Det neste valget planen trenger og ikke har fått, `sperret`, `venter` (bare
 * forbigående sperrer: planen regnes på nytt straks det er hentet), eller
 * ingenting (lagres).
 */
export function nesteSteg(plan: Periodeplan): Periodesteg | 'venter' | null {
  if (plan.sperret.length) return plan.sperret.every((s) => FORBIGAENDE.has(s.grunn)) ? 'venter' : 'sperret'
  return plan.trengerValg.find((v) => plan.valg[v] === undefined) ?? null
}

const samlet = (valg: readonly Periodevalg[]): Periodevalg => Object.assign({}, ...valg)

export function PeriodeflytProvider({ children }: { children: ReactNode }) {
  const k = useKalender()
  const endring = usePeriodeendring()
  const sr = useSerieredigering()
  const [ventende, settVentende] = useBevart<Ventende | null>(`periodeflyt/${k.fagmiljo}`, null)
  const [lagrer, settLagrer] = useState(false)
  // Regner planen på nytt mens den venter på det som hentes (seriene endrer ikke kalenderen).
  const [sjekk, settSjekk] = useState(0)
  const [ventetForLenge, settVentetForLenge] = useState(false)
  const anker = useRef<Periodeanker | null>(null)
  // Den som venter på utfallet (ikke tatt vare på ved en oppdatering av appen).
  const svar = useRef<((u: Periodeutfall) => void) | null>(null)

  const avgjort = useCallback(
    (u: Periodeutfall) => {
      settVentende(null)
      const f = svar.current
      svar.current = null
      f?.(u)
    },
    [settVentende],
  )

  const lagre = useCallback(
    async (op: Periodeoperasjon, plan: Periodeplan, valg: Periodevalg[], forsokIgjen = true) => {
      settLagrer(true)
      try {
        const r = await endring.lagre(plan)
        if (r.utfall === 'lagret') return avgjort('lagret')
        // Planen endrer ingenting (dra til samme sted): ingenting lagres, og den som kalte, rydder opp som ved Avbryt.
        if (r.utfall === 'uendret') return avgjort('avbrutt')
        if (r.utfall === 'foreldet') {
          // Den nye planen vises; valgene tas på nytt, så ingenting lagres som brukeren ikke har sett.
          // Uten valg prøves den nye planen én gang til av seg selv; er den foreldet igjen, stopper det der (ingen ring).
          const ny = endring.forhandsvis(op, {})
          if (!nesteSteg(ny) && !valg.length) {
            if (forsokIgjen) return void (await lagre(op, ny, [], false))
            k.notify(FORELDET_IGJEN, 'error')
            return avgjort('feilet')
          }
          return settVentende({ op, valg: [], foreldet: true })
        }
        k.notify(r.melding, 'error')
        avgjort('feilet')
      } catch (e) {
        k.notify(e instanceof Error ? e.message : String(e), 'error')
        avgjort('feilet')
      } finally {
        settLagrer(false)
      }
    },
    [endring, avgjort, settVentende, k],
  )

  /** Videre med valgene: lagre når planen ikke trenger flere, ellers vis neste trinn. */
  const videre = useCallback(
    (op: Periodeoperasjon, valg: Periodevalg[], foreldet?: boolean) => {
      const plan = endring.forhandsvis(op, samlet(valg))
      if (nesteSteg(plan)) return settVentende({ op, valg, ...(foreldet ? { foreldet } : {}) })
      void lagre(op, plan, valg)
    },
    [endring, lagre, settVentende],
  )

  /**
   * Forekomsten i en vanlig gjentakelse (ikke en periode) som flyttes til en annen dag, når omfanget skal velges
   * (#945): et drag i tidslinjen. Er seriene ikke hentet, flytter planen bare den ene dagen.
   */
  const { state, today } = k
  const hentedeSerier = endring.serier
  const forekomst = useCallback(
    (op: Periodeoperasjon) => {
      if (op.art !== 'flytt' || !op.periode.serie || op.periode.til !== op.periode.fra || op.nyFra === op.periode.fra) return null
      // Registreringen i perioden den dagen, også ved siden av andre statuser (#1028).
      const e = entriesAt(state, op.periode.medarbeider, op.periode.fra).find((x) => x.series === op.periode.serie)
      const s = hentedeSerier?.find((x) => x.id === op.periode.serie)
      if (!e || !s || e.series !== s.id || !sr.gjelder(e) || somPeriode(s, periodeRegler(state), e.date)) return null
      return { entry: e, til: op.nyFra }
    },
    [state, today, hentedeSerier, sr],
  )

  const apnePeriodeendring = useCallback<Periodeflyt['apnePeriodeendring']>(
    (op, hvor) =>
      new Promise<Periodeutfall>((ut) => {
        const f = forekomst(op)
        if (f) {
          // Omfanget velges og lagres i serieredigeringen; draget her er ferdig.
          sr.spor({ ...f, handling: 'flytte' })
          return ut('avbrutt')
        }
        // En ny endring før den forrige er avgjort, avbryter den forrige synlig, ikke stille.
        if (svar.current) avgjort('avbrutt')
        svar.current = ut
        anker.current = hvor.anker ?? null
        if (op.art === 'sett' && !op.status) return settVentende({ op, valg: [], meny: true })
        videre(op, [])
      }),
    [avgjort, videre, settVentende, forekomst, sr],
  )

  const plan = useMemo(
    () => (ventende && !ventende.meny ? endring.forhandsvis(ventende.op, samlet(ventende.valg)) : null),
    // Planen regnes på nytt når kalenderen endres mens dialogen står (forhåndsvisningen bruker det som vises).
    [ventende, endring, k.state, sjekk], // eslint-disable-line react-hooks/exhaustive-deps
  )
  const neste = plan ? nesteSteg(plan) : null
  const venter = neste === 'venter'
  useEffect(() => {
    settVentetForLenge(false)
    if (!venter) return
    const t = setInterval(() => settSjekk((n) => n + 1), SJEKK_MS)
    const slutt = setTimeout(() => settVentetForLenge(true), VENT_MS)
    return () => {
      clearInterval(t)
      clearTimeout(slutt)
    }
  }, [venter])
  // Henting som ikke blir ferdig, vises som sperren den er; ellers står ingenting åpent mens det hentes.
  const steg: Periodesteg | null = neste === 'venter' ? (ventetForLenge ? 'sperret' : null) : neste
  const beholdOvertakelse = useMemo(
    () => (ventende && steg === 'overtakelse' ? endring.forhandsvis(ventende.op, { ...samlet(ventende.valg), overtakelse: 'behold' }) : null),
    [ventende, steg, endring],
  )

  // Trenger planen ikke lenger noe valg (kalenderen er endret mens dialogen stod), lagres den som en konfliktfri endring.
  useEffect(() => {
    if (ventende && plan && !neste && !lagrer) void lagre(ventende.op, plan, ventende.valg)
  }, [ventende, plan, neste]) // eslint-disable-line react-hooks/exhaustive-deps

  // Uten gjentakelsene (`personal-gjentakelser`) er det ingen periodeendringer: gestene er av og flervalget går dag for dag.
  const { forhandsvis, serier, trengSerier, aktiv, lagre: lagrePlan } = endring
  const verdi = useMemo<Periodeflyt>(
    () => ({ apnePeriodeendring, opptatt: lagrer || !!ventende, ...(aktiv ? { forhandsvis, serier, trengSerier, lagre: lagrePlan } : {}) }),
    [apnePeriodeendring, lagrer, ventende, aktiv, forhandsvis, serier, trengSerier, lagrePlan],
  )

  return (
    <Kontekst.Provider value={verdi}>
      {children}
      {ventende?.meny && ventende.op.art === 'sett' ? (
        <Periodemeny
          op={ventende.op}
          anker={anker.current}
          onAvbryt={() => avgjort('avbrutt')}
          onVelg={(op) => videre(op, [])}
        />
      ) : null}
      {ventende && plan && steg ? (
        <Periodekonsekvens
          plan={plan}
          steg={steg}
          beholdOvertakelse={beholdOvertakelse}
          foreldet={!!ventende.foreldet}
          opptatt={lagrer}
          onVelg={(v) => videre(ventende.op, [...ventende.valg, v], ventende.foreldet)}
          onTilbake={ventende.valg.length ? () => settVentende({ ...ventende, valg: ventende.valg.slice(0, -1) }) : undefined}
          onAvbryt={() => avgjort('avbrutt')}
        />
      ) : null}
    </Kontekst.Provider>
  )
}
