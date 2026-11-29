/**
 * Den publiserte planen for en flate som bare leser den: «Dagen i dag» og
 * «Mine vakter» på forsiden, og fanen «Mine vakter» med vakttallene (P5,
 * A-NY-09, A-NY-10, A-BEL-06, K-UI-4). Grunnlaget og registreringene hentes
 * slik rollen får se dem (`personal_grunnlag`, `personal_kalender`), og planen
 * bygges som i kalenderen (`byggTilstand`), uten kladden: den hentes aldri
 * her, heller ikke for vaktplanansvarlige.
 *
 * - **Samme publisering:** grunnlaget hentes før og etter registreringene,
 *   og kalenderens dørklokke (`public.personal_klokker`, tidspunktet for siste
 *   lagrede endring i grunnlaget og i hver måned) leses før og etter dem.
 *   Dørklokken skrives i samme transaksjon som endringen, så er begge like,
 *   er ingen endring i grunnlaget eller månedene lagret mens planen ble
 *   hentet: publisert omfang og alle delene av tidsrommet hører til samme
 *   operative plan (B19). Ellers (en publisering, en tilbaketrekking, en
 *   flyttet vakt, et bytte av rolle, medarbeider eller innlogging) hentes alt
 *   på nytt med det nye grunnlaget.
 * - **Ferskt:** planen hentes på nytt når tidsrommet endres, når siden blir
 *   synlig igjen, når kalenderens dørklokke ringer for grunnlaget eller en
 *   måned i tidsrommet, når dørklokken er koblet til (igjen), og ved midnatt
 *   i fagmiljøets tidssone. Mens dørklokken er nede, sier flaten fra om at
 *   endringer fra andre kan mangle.
 * - **Fail-closed:** feiler en ny henting, vises feilen og ikke det som var
 *   hentet; svarer databasen at kalenderen ikke finnes (`P0002`, `42501`, fra
 *   grunnlaget eller registreringene), vises ingenting. Et svar for en annen
 *   innlogging, et annet fagmiljø eller et annet tidsrom vises aldri.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { addDays } from '@delt/personal/dates'
import type { IsoDate, PlannerState } from '@delt/personal/types'
import { lesbarFeil } from '../../auth/databasefeil'
import { klient } from '../../auth/klient'
import { useProfil } from '../../auth/okt'
import { FinnesIkke, hentGrunnlag, type Personalgrunnlag } from '../grunnlag'
import { hentKalender } from '../kalender/api'
import { aktivPaa as erAktivPaa, byggTilstand, lesKalendergrunnlag, manedFor, type Kalendergrunnlag, type Maned } from '../kalender/data'
import { abonnerKalender, ringingen, useDagensDato } from '../kalender/klokke'
import type { AktivPaa } from '../kalender/visning'

export interface Tidsrom {
  fra: IsoDate
  til: IsoDate
}

export interface Lesbarplan {
  grunnlag: Kalendergrunnlag
  /** Den operative planen i tidsrommet. */
  state: PlannerState
  today: IsoDate
  aktivPaa: AktivPaa
  tidsrom: Tidsrom
}

export type Plantilstand =
  | { status: 'laster' }
  | { status: 'feil'; provIgjen: () => void }
  /** Databasen svarer som om kalenderen ikke fantes: flaten viser ingenting (K-SKJ-2). */
  | { status: 'finnesIkke' }
  /**
   * `henter`: en ny henting pågår (for eksempel et lengre tidsrom).
   * `foreldet`: dørklokken har vært nede siden planen sist ble hentet etter en
   * tilkobling, så endringer fra andre kan mangle.
   */
  | { status: 'klar'; plan: Lesbarplan; henter: boolean; foreldet: boolean }

/** Planen bygget fra grunnlaget og registreringene i tidsrommet. */
export function lesbarplan(g: Kalendergrunnlag, entries: Parameters<typeof byggTilstand>[1], tidsrom: Tidsrom): Lesbarplan {
  const medarbeidere = new Map(g.medarbeidere.map((m) => [m.id, m]))
  return {
    grunnlag: g,
    state: byggTilstand(g, entries),
    today: g.iDag,
    aktivPaa: (id, dag) => {
      const m = medarbeidere.get(id)
      return !!m && erAktivPaa(m, dag)
    },
    tidsrom,
  }
}

/** Grunnlaget, eller `null` når kalenderen ikke finnes for den innloggede. */
async function grunnlagEllerIngen(fagmiljo: string): Promise<Personalgrunnlag | null> {
  try {
    return await hentGrunnlag(fagmiljo)
  } catch (feil) {
    if (feil instanceof FinnesIkke) return null
    throw feil
  }
}

/** Grunnlaget slik databasen ga det: to like svar gjelder samme publisering, rolle og medarbeider. */
const avtrykk = (g: Personalgrunnlag) => JSON.stringify(g.svar)

/**
 * Dørklokken for grunnlaget og månedene i tidsrommet: når en endring sist ble
 * lagret i hver av dem. To like svar betyr at ingenting av det er lagret
 * imellom. Radsikkerheten gir bare radene den innloggede ser.
 */
async function klokkene(fagmiljo: string, t: Tidsrom): Promise<string> {
  const { data, error } = await klient().from('personal_klokker').select('maned, siste_endring').eq('fagmiljo_id', fagmiljo).eq('slag', 'kalender')
  if (error) throw lesbarFeil(error)
  const fra = manedFor(t.fra)
  const til = manedFor(t.til)
  return JSON.stringify(
    ((data ?? []) as { maned: string | null; siste_endring: string }[])
      .filter((r) => r.maned === null || (manedFor(r.maned) >= fra && manedFor(r.maned) <= til))
      .map((r) => `${r.maned ?? ''}|${r.siste_endring}`)
      .sort(),
  )
}

/** Så mange ganger registreringene hentes på nytt når grunnlaget endres imens, før hentingen gir opp. */
const FORSOK = 3

export const ENDRET_UNDERVEIS = 'Kalenderen ble endret mens den ble hentet. Prøv igjen.'

/**
 * Den publiserte planen i tidsrommet `tidsrom` gir for grunnlaget, eller
 * `null` når kalenderen ikke finnes for den innloggede. Grunnlaget og
 * dørklokken leses før og etter registreringene (delene av tidsrommet én
 * etter én), og planen bygges bare når begge er like.
 */
export async function hentLesbarplan(fagmiljo: string, tidsrom: (g: Kalendergrunnlag) => Tidsrom): Promise<Lesbarplan | null> {
  let foer = await grunnlagEllerIngen(fagmiljo)
  for (let forsok = 0; foer && forsok < FORSOK; forsok++) {
    const lest = lesKalendergrunnlag(foer, fagmiljo)
    const t = tidsrom(lest)
    const klokkerFoer = await klokkene(fagmiljo, t)
    const entries: Parameters<typeof byggTilstand>[1] = []
    try {
      for (const d of delerAv(t)) for (const o of await hentKalender(fagmiljo, d.fra, d.til)) entries.push(o.entry)
    } catch (feil) {
      // Er tilgangen borte (også `42501`, som kalenderen ikke skiller ut), svarer grunnlaget det.
      if ((await grunnlagEllerIngen(fagmiljo)) === null) return null
      throw feil
    }
    const klokkerEtter = await klokkene(fagmiljo, t)
    const etter = await grunnlagEllerIngen(fagmiljo)
    if (etter && avtrykk(etter) === avtrykk(foer) && klokkerEtter === klokkerFoer) return lesbarplan(lest, entries, t)
    foer = etter
  }
  if (!foer) return null
  throw new Error(ENDRET_UNDERVEIS)
}

/** Lengste tidsrom i ett kall (`personal_kalender` tar høyst 400 dager). */
const DAGER_PER_KALL = 366

/** Tidsrommet delt i sammenhengende deler på høyst {@link DAGER_PER_KALL} dager. */
export function delerAv({ fra, til }: Tidsrom): Tidsrom[] {
  const ut: Tidsrom[] = []
  for (let f = fra; f <= til; ) {
    const slutt = addDays(f, DAGER_PER_KALL - 1)
    const t = slutt < til ? slutt : til
    ut.push({ fra: f, til: t })
    f = addDays(t, 1)
  }
  return ut
}

/** Ventetiden før ringingene samlet gir en ny henting, så mange endringer på rad gir én. */
const RINGEPAUSE_MS = 250

/** Gjelder en ringing for måneden planen som vises? */
const iTidsrommet = (maned: Maned, t: Tidsrom) => maned >= manedFor(t.fra) && maned <= manedFor(t.til)

/**
 * Planen for fagmiljøet i tidsrommet `tidsrom` gir for grunnlaget. `nokkel`
 * sier hvilket utsnitt det er (som måneden som vises): et svar for en annen
 * nøkkel, en annen innlogging eller et annet fagmiljø vises aldri. Et nytt
 * `tidsrom` med samme nøkkel hentes mens det forrige står (`henter`).
 * Uten `tidsrom` hentes ingenting (som et ugyldig selvvalgt tidsrom).
 *
 * `vedOppdatering` kalles når noe utenfor planen kan være endret (grunnlaget
 * ringer, dørklokken kobles til, siden blir synlig, ny dag) og når hentingen
 * feiler eller kalenderen ikke finnes: fanen i kalenderen henter da sidens
 * grunnlag på nytt, så sidens tilgang følger med.
 */
export function useLesbarplan(fagmiljo: string, nokkel: string, tidsrom: ((g: Kalendergrunnlag) => Tidsrom) | null, vedOppdatering?: () => void): Plantilstand {
  const bruker = useProfil().id
  const gjeldende = `${bruker}|${fagmiljo}|${nokkel}`
  const [svar, settSvar] = useState<{ nokkel: string; plan: Lesbarplan | null } | { nokkel: string; feil: true } | null>(null)
  const [henter, settHenter] = useState(false)
  const [foreldet, settForeldet] = useState(false)
  const kall = useRef(0)
  /** Kallet som begynte etter siste tilkobling: når det lykkes, er planen fersk igjen. */
  const fersktFra = useRef<number | null>(null)
  const rom = useRef(tidsrom)
  rom.current = tidsrom
  const oppdatert = useRef(vedOppdatering)
  oppdatert.current = vedOppdatering
  const vist = useRef<Lesbarplan | null>(null)
  vist.current = svar && svar.nokkel === gjeldende && 'plan' in svar ? svar.plan : null

  const hent = useCallback(async () => {
    const n = (kall.current += 1)
    const t = rom.current
    if (!t) return
    settHenter(true)
    let ny: NonNullable<typeof svar>
    try {
      ny = { nokkel: gjeldende, plan: await hentLesbarplan(fagmiljo, t) }
    } catch {
      ny = { nokkel: gjeldende, feil: true }
    }
    if (n !== kall.current) return
    settSvar(ny)
    settHenter(false)
    if ('plan' in ny && ny.plan && fersktFra.current !== null && n >= fersktFra.current) {
      fersktFra.current = null
      settForeldet(false)
    }
    if (!('plan' in ny) || !ny.plan) oppdatert.current?.()
  }, [fagmiljo, gjeldende, tidsrom]) // eslint-disable-line react-hooks/exhaustive-deps
  const hentRef = useRef(hent)
  hentRef.current = hent
  /** Noe utenfor planen kan være endret: siden får vite det, og planen hentes på nytt. */
  const oppdater = useCallback(() => {
    oppdatert.current?.()
    void hentRef.current()
  }, [])

  useEffect(() => {
    void hent()
    return () => {
      // Et svar som kommer etter at flaten er tatt bort eller har byttet utsnitt, tas ikke i bruk.
      kall.current += 1
    }
  }, [hent])

  // Synlig igjen: kan være en ny dag, eller endringer gjort et annet sted imens.
  useEffect(() => {
    const synlig = () => {
      if (document.visibilityState === 'visible') oppdater()
    }
    document.addEventListener('visibilitychange', synlig)
    return () => document.removeEventListener('visibilitychange', synlig)
  }, [oppdater])

  // Dørklokken: grunnlaget eller en måned i tidsrommet er endret, eller kanalen er koblet til (igjen).
  useEffect(() => {
    let tidtaker: ReturnType<typeof setTimeout> | null = null
    let grunnlaget = false
    const senere = () => {
      if (tidtaker) return
      tidtaker = setTimeout(() => {
        tidtaker = null
        if (grunnlaget) oppdater()
        else void hentRef.current()
        grunnlaget = false
      }, RINGEPAUSE_MS)
    }
    const stopp = abonnerKalender(fagmiljo, {
      vedRinging: (_n, rad) => {
        const r = ringingen(rad)
        if (r.slag === 'kladd') return
        const t = vist.current?.tidsrom
        if (r.slag === 'maned' && t && !iTidsrommet(r.maned, t)) return
        if (r.slag === 'grunnlag') grunnlaget = true
        senere()
      },
      vedStatus: (status) => {
        if (status === 'frakoblet') {
          fersktFra.current = null
          settForeldet(true)
          return
        }
        // En endring før kanalen sto, eller mens den var nede, har ikke ringt.
        fersktFra.current = kall.current + 1
        grunnlaget = true
        senere()
      },
    })
    return () => {
      if (tidtaker) clearTimeout(tidtaker)
      stopp()
    }
  }, [fagmiljo, oppdater])

  // Ny dag i fagmiljøets tidssone: «i dag», det kommende og medarbeiderne følger databasen.
  const plan = vist.current
  const iDag = useDagensDato(plan?.grunnlag.enhet.timeZone ?? null)
  const vistDag = useRef(iDag)
  useEffect(() => {
    if (iDag === vistDag.current) return
    vistDag.current = iDag
    if (iDag && plan && iDag > plan.today) oppdater()
  }, [iDag, plan, oppdater])

  if (!svar || svar.nokkel !== gjeldende) return { status: 'laster' }
  if ('feil' in svar)
    return {
      status: 'feil',
      provIgjen: () => {
        settSvar(null)
        void hent()
      },
    }
  return svar.plan ? { status: 'klar', plan: svar.plan, henter, foreldet } : { status: 'finnesIkke' }
}
