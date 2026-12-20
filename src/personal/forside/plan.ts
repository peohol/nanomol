/**
 * Den publiserte planen for en flate som bare leser den: «Dagen i dag» og
 * «Ukens aktiviteter» på forsiden, og fanen «Min plan» (P5, #1007, A-NY-09, A-NY-10,
 * K-UI-4; vakttallene, A-BEL-06, er tatt bort, #687). Grunnlaget og registreringene hentes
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
import { STATUSAVSTAND_MS } from '../../hooks/useJevnligSjekk'
import { FinnesIkke, hentGrunnlag, type Personalgrunnlag } from '../grunnlag'
import { hentOgLagreGrunnlag } from '../lagretGrunnlag'
import { hentKalendersvar, type Kalendersvar } from '../kalender/api'
import { aktivPaa as erAktivPaa, byggTilstand, iKall, lesKalendergrunnlag, manederI, manedFor, tidsromFor, type Kalendergrunnlag, type Maned } from '../kalender/data'
import { lagredeManeder, lesGrunnlaget, lesManedene, naa, skrivManedene, useLagernokkel, visningFor, type Lagernokkel, type Lagretmaned, type Lest } from '../kalender/mellomlager'
import { abonnerKalender, ENDRET_UNDERVEIS, FORSOK, ringingen, useDagensDato } from '../kalender/klokke'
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
   * `utdatert`: det som vises, er kanskje ikke gjeldende lenger, og flaten sier
   * det ({@link Utdatert}), med «Prøv igjen» når en oppdatering feilet.
   */
  | { status: 'klar'; plan: Lesbarplan; henter: boolean; utdatert: Utdatert; provIgjen: () => void }

/**
 * Hvorfor planen som vises, kanskje ikke er gjeldende: dørklokken har vært
 * nede siden planen sist ble hentet etter en tilkobling (`nede`), eller en
 * oppdatering i bakgrunnen feilet (`feilet`, #898). Står til en henting som
 * begynte etter det, har lyktes. Mens en endring hentes, står planen uten
 * beskjed (`docs/venteindikator.md`, bakgrunnsarbeid).
 */
export type Utdatert = 'nede' | 'feilet' | null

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

/** Grunnlaget, eller `null` når kalenderen ikke finnes for den innloggede; med lageret legges det inn der. */
async function grunnlagEllerIngen(fagmiljo: string, k: Lagernokkel | null): Promise<Personalgrunnlag | null> {
  if (k) return hentOgLagreGrunnlag(k)
  try {
    return await hentGrunnlag(fagmiljo)
  } catch (feil) {
    if (feil instanceof FinnesIkke) return null
    throw feil
  }
}

/** Grunnlaget slik databasen ga det: to like svar gjelder samme publisering, rolle og medarbeider. */
const avtrykk = (g: Personalgrunnlag) => JSON.stringify(g.svar)

type Klokkerad = { maned: string | null; siste_endring: string }

/**
 * Dørklokken for fagmiljøet: når en endring sist ble lagret i grunnlaget og
 * hver måned. Radsikkerheten gir bare radene den innloggede ser.
 */
async function klokkene(fagmiljo: string): Promise<Klokkerad[]> {
  const { data, error } = await klient().from('personal_klokker').select('maned, siste_endring').eq('fagmiljo_id', fagmiljo).eq('slag', 'kalender')
  if (error) throw lesbarFeil(error)
  return (data ?? []) as Klokkerad[]
}

/** Dørklokken for grunnlaget og månedene i tidsrommet: to like svar betyr at ingenting av det er lagret imellom. */
function klokkerI(rader: readonly Klokkerad[], t: Tidsrom): string {
  const fra = manedFor(t.fra)
  const til = manedFor(t.til)
  return JSON.stringify(
    rader
      .filter((r) => r.maned === null || (manedFor(r.maned) >= fra && manedFor(r.maned) <= til))
      .map((r) => `${r.maned ?? ''}|${r.siste_endring}`)
      .sort(),
  )
}

export { ENDRET_UNDERVEIS }

/** Kallene for de hele månedene tidsrommet berører, så de kan legges i mellomlageret og brukes av kalenderen. */
const kallFor = (t: Tidsrom): Tidsrom[] => iKall(manederI(t.fra, t.til)).map((g) => tidsromFor(g)!)

/**
 * Den publiserte planen i tidsrommet `tidsrom` gir for grunnlaget, eller
 * `null` når kalenderen ikke finnes for den innloggede. Grunnlaget og
 * dørklokken leses samtidig før og etter registreringene (delene av
 * tidsrommet samtidig, #898), og planen bygges bare når begge er like. Med
 * lageret (`k`) legges grunnlaget og de hele månedene inn der.
 */
export async function hentLesbarplan(fagmiljo: string, tidsrom: (g: Kalendergrunnlag) => Tidsrom, k: Lagernokkel | null = null): Promise<Lesbarplan | null> {
  let ved = naa()
  let [foer, klokkerFoer] = await Promise.all([grunnlagEllerIngen(fagmiljo, k), klokkene(fagmiljo)])
  for (let forsok = 0; foer && forsok < FORSOK; forsok++) {
    const lest = lesKalendergrunnlag(foer, fagmiljo)
    const t = tidsrom(lest)
    let svar: Kalendersvar[]
    try {
      svar = await Promise.all(kallFor(t).map((d) => hentKalendersvar(fagmiljo, d.fra, d.til)))
    } catch (feil) {
      // Er tilgangen borte (også `42501`, som kalenderen ikke skiller ut), svarer grunnlaget det.
      if ((await grunnlagEllerIngen(fagmiljo, k)) === null) return null
      throw feil
    }
    const vedEtter = naa()
    const [etter, klokkerEtter] = await Promise.all([grunnlagEllerIngen(fagmiljo, k), klokkene(fagmiljo)])
    if (etter && avtrykk(etter) === avtrykk(foer) && klokkerI(klokkerEtter, t) === klokkerI(klokkerFoer, t)) {
      if (k) skrivManedene(k, visningFor(lest.rolle, lest.meg), svar.flatMap(lagredeManeder), ved)
      const entries = svar.flatMap((x) => x.oppforinger.map((o) => o.entry)).filter((e) => e.date >= t.fra && e.date <= t.til)
      return lesbarplan(lest, entries, t)
    }
    foer = etter
    klokkerFoer = klokkerEtter
    ved = vedEtter
  }
  if (!foer) return null
  throw new Error(ENDRET_UNDERVEIS)
}

/** Planene som er bygd av lageret, så den samme planen gis tilbake så lenge grunnlaget og månedene er de samme. */
type Bygd = { maneder: Lagretmaned[]; plan: Lesbarplan }
const bygde = new WeakMap<Personalgrunnlag, Map<string, Bygd>>()

/**
 * Planen bygd av det som ligger i mellomlageret (#898): grunnlaget og alle
 * månedene i tidsrommet, lest fra samme versjon av grunnlaget (dørklokken),
 * også med egne endringer fra kalenderen. `null` når noe mangler, eller når
 * grunnlaget har ringt siden det ble hentet.
 */
export function lagretPlan(k: Lagernokkel, fagmiljo: string, tidsrom: (g: Kalendergrunnlag) => Tidsrom): Lest<Lesbarplan> | null {
  const g = lesGrunnlaget(k)
  if (!g) return null
  let lest: Kalendergrunnlag
  try {
    lest = lesKalendergrunnlag(g.verdi, fagmiljo)
  } catch {
    return null
  }
  const t = tidsrom(lest)
  const lagrede = lesManedene(k, visningFor(lest.rolle, lest.meg))
  const maneder: Lagretmaned[] = []
  let fersk = g.fersk
  for (const m of manederI(t.fra, t.til)) {
    const x = lagrede.get(m)
    if (!x || x.verdi.klokke !== (lest.grunnlagsklokke ?? null)) return null
    fersk &&= x.fersk
    maneder.push(x.verdi)
  }
  const n = `${t.fra}|${t.til}`
  const per = bygde.get(g.verdi) ?? new Map<string, Bygd>()
  bygde.set(g.verdi, per)
  const forrige = per.get(n)
  if (forrige && forrige.maneder.length === maneder.length && forrige.maneder.every((m, i) => m === maneder[i])) return { verdi: forrige.plan, fersk }
  const entries = maneder.flatMap((m) => m.entries).filter((e) => e.date >= t.fra && e.date <= t.til)
  const plan = lesbarplan(lest, entries, t)
  per.set(n, { maneder, plan })
  return { verdi: plan, fersk }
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
 * Det som alt er hentet (av kalenderen eller en annen flate, også egne
 * endringer), vises med en gang fra mellomlageret (`lagretPlan`, #898), og det
 * som kan være endret, hentes i bakgrunnen uten beskjed; grunnlaget hentes
 * alltid, siden rollen kan endres uten at dørklokken ringer. Feiler en
 * oppdatering, står planen med en beskjed om at den kan være foreldet
 * (`utdatert`). Ringer grunnlaget (rollen, medarbeiderne, «Vis som» eller
 * publiseringen kan være endret), vises ingenting av det gamle før planen er
 * hentet på nytt.
 *
 * `vedOppdatering` kalles når noe utenfor planen kan være endret (grunnlaget
 * ringer, dørklokken kobles til, siden blir synlig, ny dag) og når hentingen
 * feiler eller kalenderen ikke finnes: fanen i kalenderen henter da sidens
 * grunnlag på nytt, så sidens tilgang følger med.
 */
export function useLesbarplan(fagmiljo: string, nokkel: string, tidsrom: ((g: Kalendergrunnlag) => Tidsrom) | null, vedOppdatering?: () => void): Plantilstand {
  const k = useLagernokkel(fagmiljo)
  const gjeldende = `${k?.bruker ?? ''}|${fagmiljo}|${nokkel}`
  type Svar = { nokkel: string; plan: Lesbarplan | null } | { nokkel: string; feil: true }
  const [svar, settSvar] = useState<Svar | null>(() => {
    const x = k && tidsrom ? lagretPlan(k, fagmiljo, tidsrom) : null
    return x ? { nokkel: gjeldende, plan: x.verdi } : null
  })
  const [henter, settHenter] = useState(false)
  const [utdatert, settUtdatert] = useState<Utdatert>(null)
  const kall = useRef(0)
  /** Når den siste hentingen begynte. */
  const hentet = useRef(0)
  /** Hvorfor planen er merket, og det første kallet som gjør den gjeldende igjen når det lykkes. */
  const merke = useRef<{ grunn: NonNullable<Utdatert>; fra: number } | null>(null)
  const merk = useCallback((grunn: NonNullable<Utdatert>) => {
    // Mens dørklokken er nede, står den beskjeden til den er koblet til igjen.
    if (grunn === 'feilet' && merke.current?.grunn === 'nede') return
    merke.current = { grunn, fra: grunn === 'nede' ? Infinity : kall.current + 1 }
    settUtdatert(grunn)
  }, [])
  const rom = useRef(tidsrom)
  rom.current = tidsrom
  const oppdatert = useRef(vedOppdatering)
  oppdatert.current = vedOppdatering
  const vist = useRef<Lesbarplan | null>(null)
  vist.current = svar && svar.nokkel === gjeldende && 'plan' in svar ? svar.plan : null

  /** Planen er gjeldende etter kall `n`: beskjeden om at den kan være foreldet, tas bort når kallet begynte etter den. */
  const gjeldendeEtter = useCallback((n: number) => {
    if (merke.current && n >= merke.current.fra) {
      merke.current = null
      settUtdatert(null)
    }
  }, [])

  const hent = useCallback(async () => {
    const n = (kall.current += 1)
    hentet.current = Date.now()
    const t = rom.current
    if (!t) return
    const vis = (plan: Lesbarplan) => settSvar((x) => (x && x.nokkel === gjeldende && 'plan' in x && x.plan === plan ? x : { nokkel: gjeldende, plan }))
    // Det som ligger i lageret, vises straks. Er det ferskt, hentes bare grunnlaget; er det uendret, står planen.
    const lagret = k ? lagretPlan(k, fagmiljo, t) : null
    if (lagret) vis(lagret.verdi)
    if (k && lagret?.fersk) {
      let feilet = false
      await hentOgLagreGrunnlag(k).catch(() => (feilet = true))
      if (n !== kall.current) return
      // Rollen kunne ikke bekreftes: det som vises, står, med beskjeden om at det kan være foreldet.
      if (feilet) return merk('feilet')
      const igjen = lagretPlan(k, fagmiljo, t)
      if (igjen?.fersk) {
        vis(igjen.verdi)
        gjeldendeEtter(n)
        return
      }
    }
    settHenter(true)
    let ny: Svar
    try {
      ny = { nokkel: gjeldende, plan: await hentLesbarplan(fagmiljo, t, k) }
    } catch {
      ny = { nokkel: gjeldende, feil: true }
    }
    if (n !== kall.current) return
    settHenter(false)
    if ('feil' in ny && vist.current) {
      // Det som vises, står; flaten sier at det kan være foreldet (#898).
      merk('feilet')
      oppdatert.current?.()
      return
    }
    settSvar(ny)
    if ('plan' in ny && ny.plan) gjeldendeEtter(n)
    if (!('plan' in ny) || !ny.plan) oppdatert.current?.()
  }, [fagmiljo, gjeldende, tidsrom, k]) // eslint-disable-line react-hooks/exhaustive-deps
  const hentRef = useRef(hent)
  hentRef.current = hent
  /** Noe utenfor planen kan være endret: siden får vite det, og planen hentes på nytt i bakgrunnen. */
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

  // Synlig igjen: det dørklokken ikke ringer for (rollen), kan være endret imens. Endringer i
  // planen ringer, også etter et brudd (tilkoblingen under), og en ny dag fanges nederst, så den
  // som veksler mellom vinduer, gir høyst én henting i minuttet (#1112). Det som er merket som
  // kanskje foreldet, hentes med en gang.
  useEffect(() => {
    const synlig = () => {
      if (document.visibilityState !== 'visible') return
      if (merke.current || Date.now() - hentet.current >= STATUSAVSTAND_MS) oppdater()
    }
    document.addEventListener('visibilitychange', synlig)
    return () => document.removeEventListener('visibilitychange', synlig)
  }, [oppdater])

  // Dørklokken: grunnlaget eller en måned i tidsrommet er endret, eller kanalen er koblet til (igjen).
  useEffect(() => {
    let tidtaker: ReturnType<typeof setTimeout> | null = null
    const senere = () => {
      tidtaker ??= setTimeout(() => {
        tidtaker = null
        oppdater()
      }, RINGEPAUSE_MS)
    }
    const stopp = abonnerKalender(fagmiljo, {
      vedRinging: (_n, rad) => {
        const r = ringingen(rad)
        // Kladden, seriene og aktivitetene endrer ingen celle forsiden viser (cellene ringer sin måned).
        if (r.slag === 'kladd' || r.slag === 'serier' || r.slag === 'aktiviteter' || r.slag === 'ferie' || r.slag === 'feriekalender') return
        const t = vist.current?.tidsrom
        if (r.slag === 'maned' && t && !iTidsrommet(r.maned, t)) return
        if (r.slag === 'grunnlag') {
          // Rollen, medarbeiderne eller publiseringen kan være endret: det gamle vises ikke som gjeldende.
          kall.current += 1
          settSvar(null)
        }
        senere()
      },
      vedStatus: (status) => {
        if (status === 'frakoblet') {
          merk('nede')
          return
        }
        // En endring før kanalen sto, eller mens den var nede, har ikke ringt. Beskjeden står til
        // planen er hentet etter tilkoblingen.
        if (merke.current?.grunn === 'nede') merke.current.fra = kall.current + 1
        senere()
      },
    })
    return () => {
      if (tidtaker) clearTimeout(tidtaker)
      stopp()
    }
  }, [fagmiljo, oppdater, merk])

  // Ny dag i fagmiljøets tidssone: «i dag», det kommende og medarbeiderne følger databasen.
  const plan = vist.current
  const iDag = useDagensDato(plan?.grunnlag.enhet.timeZone ?? null)
  const vistDag = useRef(iDag)
  useEffect(() => {
    if (iDag === vistDag.current) return
    vistDag.current = iDag
    if (iDag && plan && iDag > plan.today) oppdater()
  }, [iDag, plan, oppdater])

  const provIgjen = useCallback(() => void hentRef.current(), [])
  if (!svar || svar.nokkel !== gjeldende) return { status: 'laster' }
  if ('feil' in svar)
    return {
      status: 'feil',
      provIgjen: () => {
        settSvar(null)
        void hent()
      },
    }
  return svar.plan ? { status: 'klar', plan: svar.plan, henter, utdatert, provIgjen } : { status: 'finnesIkke' }
}
