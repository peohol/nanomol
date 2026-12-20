/**
 * Vaktplankladden i kalenderen (personal-design.md §5, B19, docs/personal.md
 * §8.4 og §8.7): ett lag over kalenderens data (`Kalenderdata.tsx`), slik
 * prototypen gjør det (`design/shared/synlighet.tsx`).
 *
 * - Den operative planen er det databasen gir i kalenderen. Kladden hentes
 *   for seg (`personal_kladd`), bare for dem som redigerer kalenderen, og
 *   holdes oppdatert med kladdens dørklokke. Feiler en henting, står feilen
 *   med «Prøv igjen», og publisering og Avbryt er sperret til kladden og
 *   kalenderen er hentet, også mens en ny henting pågår (`usikkert`). Et
 *   svar på et eget kall som begynte før en henting ble ferdig, kan være
 *   eldre enn den: da hentes kladden én gang til (`settSvar`).
 * - Vaktplanansvarlige ser den operative planen med kladden lagt over
 *   (`kladdTilstand`). En celle i konflikt (den operative cellen har en annen
 *   revisjon enn kladden bygger på, K-TIL-7) legges ikke over.
 * - `commit` deler hver endring mellom kladden og den operative planen
 *   (`fordelEndring`): en endring går enten i kladden (`personal_endre_kladd`)
 *   eller er operativ (`personal_endre_kalender_med_kladd`, med kladdcellene
 *   den tar ut av kladden og revisjonene deres). Den deles aldri. Endringen
 *   regnes ut fra det brukeren så (`base`), i begge lagene; er en berørt
 *   celle eller fordelingen endret siden, avvises den, så ingen andres nyere
 *   arbeid skrives over. Endringer i andre celler står.
 * - Ett kall av gangen for kladden, og ingen endring i kladden, publisering
 *   eller Avbryt mens en endring i kalenderen venter på svar.
 * - Angre og gjør om gjelder ett steg av gangen i det laget steget hører til,
 *   i den rekkefølgen stegene ble gjort, og bare når cellene fortsatt er slik
 *   steget etterlot dem (revisjonene). En egen angre eller gjør om, i begge
 *   lagene, gir stegene i begge lagene som forventet nøyaktig de samme
 *   cellene, de nye revisjonene (kladdcellene, og den operative cellen en
 *   kladdvakt bygger på); en endring fra en annen stopper fortsatt angre. En
 *   operativ endring som tok vakter ut av kladden, setter dem inn igjen når
 *   den angres, i samme kall. Knappene, tastene og «Angre» i meldingene
 *   følger den samme rekkefølgen.
 * - Et vaktfritak alene er operativt og rører aldri kladden (K-TIL-7).
 * - Publisering, Avbryt, tilbaketrekking og «Fjern konfliktene» er egne
 *   handlinger, ikke steg som kan angres. De gjelder nøyaktig den kladden
 *   (revisjonen og planen), de konfliktene eller den publiseringen brukeren
 *   så og bekreftet.
 * - Det automatiske forslaget lages på serveren (`lagForslag`, P4c), som
 *   legger det i kladden og svarer med kladden etterpå. Det er heller ikke et
 *   steg som kan angres.
 * - Alle andre ser den operative planen, uten noe fra kladden (K-KLA-1).
 *
 * Databasen kontrollerer alt på nytt ved hvert kall.
 */
import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { DomainError } from '@delt/personal/commands'
import {
  antallUdekket,
  fordelEndring,
  kladdTilstand,
  medRevisjon,
  publiseringsplan,
  utenKonflikter,
  type Gjeldende,
  type Kladd,
  type Kladdcelle,
  type Kladdvisning,
  type Publiseringsplan,
} from '@delt/personal/kladd'
import type { AllocationRequest } from '@delt/personal/allocation'
import { can } from '@delt/personal/permissions'
import { cellIndex, cellKey } from '@delt/personal/rules'
import type { CalendarEntry, IsoDate, PlannerState } from '@delt/personal/types'
import { Kalenderfeil } from './api'
import {
  angreFraMelding,
  byttRevisjon,
  Kalenderdatagiver,
  malMellom,
  medAngre,
  nyttSteg,
  tikk,
  useKalender,
  useKalenderbilde,
  type Commitvalg,
  type Kalenderdata,
  type Overgang,
  type Varsel,
} from './Kalenderdata'
import { avbrytKladd, endreKladd, hentKladd, lagForslag as lagForslagKall, publiserKladd, trekkTilbake as trekkTilbakeKall } from './kladd'
import { endredeCeller, erstatning, kladdceller, kladdendringer, medSettFra, type Erstattet, type Kladdsvar, type SistePublisering, type UttrykkeligFor } from './kladdmodell'
import { dato, flertall } from './visning'
import type { Forslagsvisning } from '../fordeling/forslag'
import { lagringsfeiltekst } from '../kallfeil'

const VENT = 'Vent til den forrige endringen er lagret.'
const IKKE_HENTET = 'Kladden er ikke hentet ennå. Prøv igjen om et øyeblikk.'
const ENDRET = 'Kalenderen eller kladden er endret mens du gjorde endringen, så den er ikke lagret. Se over cellen og prøv igjen.'
const KLADD_ENDRET = 'Kladden er endret siden du så den. Se over endringene og prøv igjen.'
const PUBLISERING_ENDRET = 'En nyere publisering er gjort, eller fristen er ute. Se over publiseringen og prøv igjen.'
/** Hvorfor publisering og Avbryt er sperret: det som vises, kan være foreldet etter en feil i hentingen. */
const USIKKER_KLADD = 'Kladden kunne ikke hentes på nytt, så det som vises kan være foreldet. Prøv igjen før du publiserer eller avbryter.'
const USIKKER_KALENDER = 'Kalenderen kunne ikke hentes, så det som vises kan være foreldet. Prøv igjen før du publiserer eller avbryter.'
/** Kalenderen eller kladden hentes på nytt (etter «Prøv igjen», en endring fra en annen eller et eget kall): publisering og Avbryt venter til det er hentet. */
export const OPPDATERES = 'Kalenderen og kladden hentes på nytt. Vent til de er hentet før du publiserer eller avbryter.'

type Revisjoner = Map<string, number | null>

/** Ett steg i kladden: cellene før og etter, og revisjonene cellene har før og etter steget (`null`: ikke i kladden). */
interface Kladdsteg {
  nr: number
  label: string
  for: Map<string, Kladdcelle | undefined>
  etter: Map<string, Kladdcelle | undefined>
  forRev: Revisjoner
  etterRev: Revisjoner
}

/** Det en bekreftelse av publisering eller Avbryt gjelder: kladdens revisjon og planen slik den ble vist. */
export interface Grunnlag {
  revisjon: number
  avtrykk: string
}

export type Utfall = { ok: true } | { ok: false; udekket?: number }

export interface Kladdlag {
  /** Ser og endrer kladden (`editCalendar`). */
  planlegger: boolean
  /** Den operative planen, med publisert omfang. */
  operativ: PlannerState
  kladd: Kladd | null
  /** Kladden er hentet (eller rollen ser den ikke). */
  hentet: boolean
  hentefeil: string | null
  provIgjen: () => void
  /** Hvorfor det som vises, kan være foreldet (en henting feilet); publisering og Avbryt er sperret da. */
  usikkert: string | null
  visning: Kladdvisning
  /** Kladdceller i konflikt fra i dag. */
  konflikter: Kladdcelle[]
  /** Kladdcellen som er lagt over i cellen. */
  celle: (personId: string, dag: IsoDate) => Kladdcelle | undefined
  iKonflikt: (personId: string, dag: IsoDate) => Kladdcelle | undefined
  /** Registreringen kommer fra kladden. */
  erKladd: (entry: CalendarEntry | undefined) => boolean
  /** Tildelinger kladden fjerner dagen. */
  fjernet: (dag: IsoDate) => Kladdcelle[]
  gjeldende: Gjeldende
  sistePublisering: SistePublisering | null
  /** De uttrykkelige periodene over fridager med dager i kladden (#951), så forløpene binder dem. */
  uttrykkelige: readonly UttrykkeligFor[]
  /** Hva «Publiser forslag» vil gjøre nå. */
  plan: Publiseringsplan | null
  /** Kladden og planen slik de vises nå, for en bekreftelse. */
  grunnlag: Grunnlag | null
  /** Et kall for kladden pågår. */
  arbeider: boolean
  /** Forkaster kladden slik den ble bekreftet. */
  avbryt: (bekreftet: Grunnlag) => Promise<boolean>
  /** Publiserer kladden slik den ble bekreftet; svarer med antallet databasen fant når det var et annet enn `udekket`. */
  publiser: (bekreftet: Grunnlag, udekket: number) => Promise<Utfall>
  /** Trekker tilbake publiseringen som ble bekreftet. */
  trekkTilbake: (publisering: number) => Promise<boolean>
  /**
   * Tar konfliktene som ble vist, ut av kladden. En konflikt kan ikke settes
   * inn igjen (den operative cellen er endret), så det er ikke et steg som
   * kan angres.
   */
  fjernKonflikter: (viste: readonly Kladdcelle[]) => Promise<boolean>
  /** «Lag forslag» eller «Oppdater forslaget» for perioden, oppå kladden. Svarer med forslaget, eller `null` når det ikke ble laget (feilen er vist). */
  /** Bare når kladden fortsatt er den brukeren så (`forventetRevisjon`, null uten kladd; A-PUB-10). */
  lagForslag: (request: AllocationRequest, forventetRevisjon: number | null) => Promise<Forslagsvisning | null>
}

const Kontekst = createContext<Kladdlag | null>(null)

/** Kladdlaget. Utenfor det (en visning uten kladden) er det bare planen slik kalenderen har den, uten kladd. */
export function useKladd(): Kladdlag {
  const k = useContext(Kontekst)
  const { state, role } = useKalenderbilde()
  const planlegger = can(role, 'editCalendar')
  const operativt = useMemo(() => (k ? null : operativtLag(state, planlegger)), [k, state, planlegger])
  return k ?? operativt!
}

/** Kladdlaget for kalenderens data: for vaktplanansvarlige med kladden, ellers bare den operative planen. */
export function Kladdlaget({ children }: { children: ReactNode }) {
  const ekte = useKalender()
  return can(ekte.role, 'editCalendar') ? <Planleggerlag ekte={ekte}>{children}</Planleggerlag> : <Operativt ekte={ekte}>{children}</Operativt>
}

const ingen = () => undefined
const ingenListe = () => []

/** Laget uten kladd: ingenting å publisere. `planlegger`: rollen ser dekningen, ikke «Ikke publisert». */
function operativtLag(state: PlannerState, planlegger = false): Kladdlag {
  return {
    planlegger,
    operativ: state,
    kladd: null,
    hentet: true,
    hentefeil: null,
    provIgjen: () => {},
    usikkert: null,
    visning: { state, anvendt: [], fjernet: new Map(), konflikter: [], utlopte: [] },
    konflikter: [],
    celle: ingen,
    iKonflikt: ingen,
    erKladd: () => false,
    fjernet: ingenListe,
    gjeldende: (c) => c.erstatter,
    sistePublisering: null,
    uttrykkelige: [],
    plan: null,
    grunnlag: null,
    arbeider: false,
    avbryt: async () => false,
    publiser: async () => ({ ok: false }),
    trekkTilbake: async () => false,
    fjernKonflikter: async () => false,
    lagForslag: async () => null,
  }
}

function Operativt({ ekte, children }: { ekte: Kalenderdata; children: ReactNode }) {
  const verdi = useMemo(() => operativtLag(ekte.state), [ekte.state])
  return <Kontekst.Provider value={verdi}>{children}</Kontekst.Provider>
}

/** Det som avgjør hvor en endring går: publisert omfang, og kladdens tidsrom når den har lov til å endre publisert plan. */
const ruting = (op: PlannerState, k: Kladd | null) => `${op.publishedThrough ?? ''}|${k?.tillatPublisert ? `${k.fra}|${k.til}` : ''}`

/** Planen slik den vises, i det en bekreftelse gjelder: cellene før og etter, de udekkede plassene og det som blokkerer. */
export function planavtrykk(plan: Publiseringsplan): string {
  const e = (x: CalendarEntry | null) => x && [x.statusId, x.note ?? '', x.time?.start ?? null, x.time?.end ?? null, !!x.locked]
  const alle = (xs: readonly CalendarEntry[]) => xs.map(e)
  return JSON.stringify([
    plan.fra,
    plan.til,
    plan.celler.map((c) => [c.personId, c.date, alle(c.for), e(c.etter)]),
    plan.udekket.map((u) => [u.date, u.status.id, u.antall]),
    plan.konflikter.map((c) => cellKey(c.personId, c.date)),
    plan.ugyldige,
    !!plan.foreldet,
  ])
}

/** Lagene slik en visning ble tegnet fra dem. */
interface Lagutsnitt {
  operativ: PlannerState
  kladd: Kladd | null
}

/** Revisjonene byttet der de er nøyaktig de gamle (en egen angre eller gjør om ga cellene nye revisjoner). */
function bytt(m: Revisjoner, o: Overgang): Revisjoner {
  let ut: Revisjoner | null = null
  for (const [k, r] of m) {
    const n = byttRevisjon(k, r, o)
    if (n !== undefined) (ut ??= new Map(m)).set(k, n)
  }
  return ut ?? m
}

/** Kladdcellene bygger på de nye revisjonene i kalenderen der de bygde på nøyaktig de gamle (en egen angre eller gjør om i kalenderen). */
function medErstatter(m: Map<string, Kladdcelle | undefined>, o: Overgang): Map<string, Kladdcelle | undefined> {
  let ut: Map<string, Kladdcelle | undefined> | null = null
  for (const [k, c] of m) {
    // Overgangene gjelder dager med høyst én registrering (`standensRevisjon`); en dag med flere hentes på nytt.
    const ider = Object.keys(c?.erstatterRevisjoner ?? {})
    if (!c || ider.length !== 1) continue
    const n = byttRevisjon(k, c.erstatterRevisjoner![ider[0]!]!, o)
    if (n !== undefined && n !== null) (ut ??= new Map(m)).set(k, { ...c, erstatterRevisjoner: { [ider[0]!]: n } })
  }
  return ut ?? m
}

function Planleggerlag({ ekte, children }: { ekte: Kalenderdata; children: ReactNode }) {
  const { fagmiljo, today, notify } = ekte
  const [svar, settSvarState] = useState<Kladdsvar | null>(null)
  const [hentefeil, settHentefeil] = useState<string | null>(null)
  /** Et svar på et eget kall kan være eldre enn det som er hentet: kladden hentes på nytt, og det som vises, er usikkert til da. */
  const [avklarer, settAvklarer] = useState(false)
  const [arbeider, settArbeider] = useState(false)
  const [historie, settHistorie] = useState<{ past: Kladdsteg[]; future: Kladdsteg[] }>({ past: [], future: [] })

  // --- Hentingen -------------------------------------------------------------------------
  /** Øker for hver henting og hvert svar på en endring, så et eldre svar ikke skriver over et nyere. */
  const svarnr = useRef(0)
  /** Den siste hentingen som er begynt. */
  const sisteHenting = useRef(0)
  const levende = useRef(true)
  // Settes også i oppsettet, så laget lever etter StrictModes ekstra opprydding i utviklingsmodus (som `Kalenderdata`).
  useEffect(() => {
    levende.current = true
    return () => {
      levende.current = false
    }
  }, [])
  const svarRef = useRef(svar)
  /** Hentinger som pågår, og når den siste ble ferdig (`tikk`). */
  const henter = useRef(0)
  const sistHentet = useRef(0)
  const hent = useCallback(async (): Promise<void> => {
    const nr = (svarnr.current += 1)
    sisteHenting.current = nr
    henter.current += 1
    try {
      const s = await hentKladd(fagmiljo)
      sistHentet.current = tikk()
      if (!levende.current) return
      // En nyere henting er begynt: den avgjør.
      if (nr !== sisteHenting.current) return
      if (nr !== svarnr.current) {
        // Et svar på en egen endring kom imens. Denne hentingen kan likevel ha sett noe nyere fra andre: hent igjen.
        void hent()
        return
      }
      svarRef.current = s
      settSvarState(s)
      settHentefeil(null)
      settAvklarer(false)
    } catch (e) {
      if (levende.current && nr === sisteHenting.current) {
        settHentefeil((e as Error).message)
        settAvklarer(false)
      }
    } finally {
      henter.current -= 1
    }
  }, [fagmiljo])
  /**
   * Svaret på et eget kall som begynte `startet`. Ble en henting ferdig
   * etter det, eller pågår en, kan noe nyere fra andre være hentet eller på
   * vei: kladden hentes på nytt nå. Den hentingen begynner etter svaret og
   * avgjør alene (eldre hentinger som pågår, forkastes), og det som vises, er
   * usikkert til den er ferdig.
   */
  const settSvar = useCallback(
    (s: Kladdsvar, startet: number) => {
      svarnr.current += 1
      svarRef.current = s
      if (!levende.current) return
      settSvarState(s)
      if (sistHentet.current > startet || henter.current) {
        settAvklarer(true)
        void hent()
      }
    },
    [hent],
  )
  // Først, når kladdens dørklokke ringer eller sanntiden kobles til, og når grunnlaget (publisert omfang) er hentet på nytt.
  useEffect(() => void hent(), [hent, ekte.kladdklokke, ekte.state.publishedThrough])
  // Kladden slik databasen svarte på en endring i kalenderen sendt med kladdcellene, før den tegnes.
  useLayoutEffect(() => {
    if (ekte.kladdsvar) settSvar(ekte.kladdsvar.svar, ekte.kladdsvar.startet)
  }, [ekte.kladdsvar, settSvar])
  // En egen angre eller gjør om i kalenderen: stegene i kladden som forventet nøyaktig de cellene, forventer de nye revisjonene.
  const { paEgneOverganger } = ekte
  useEffect(
    () =>
      paEgneOverganger((o) => {
        const ombundet = (x: Kladdsteg): Kladdsteg => ({
          ...x,
          forRev: bytt(x.forRev, o.kladd),
          etterRev: bytt(x.etterRev, o.kladd),
          for: medErstatter(x.for, o.operativ),
          etter: medErstatter(x.etter, o.operativ),
        })
        settHistorie((h) => ({ past: h.past.map(ombundet), future: h.future.map(ombundet) }))
      }),
    [paEgneOverganger],
  )
  // Med et automatisk forslag også når kalenderen eller grunnlaget kan være endret, også utenfor det som er
  // hentet, og når dagen skifter: serveren avgjør om forslaget er foreldet (A-PUB-03, K-KLA-4). Til svaret er
  // hentet, er det som vises, usikkert, så forslaget ikke publiseres som ferskt.
  const medForslag = !!svar?.kladd?.forslag
  const forrigeSignal = useRef({ entries: ekte.state.entries, klokke: ekte.endringsklokke, today })
  useEffect(() => {
    const f = forrigeSignal.current
    if (f.entries === ekte.state.entries && f.klokke === ekte.endringsklokke && f.today === today) return
    forrigeSignal.current = { entries: ekte.state.entries, klokke: ekte.endringsklokke, today }
    if (!medForslag) return
    settAvklarer(true)
    void hent()
  }, [hent, medForslag, ekte.state.entries, ekte.endringsklokke, today])

  // --- Planen ----------------------------------------------------------------------------
  const kladd = svar?.kladd ?? null
  const publisertTil = svar ? svar.publisertTil : (ekte.state.publishedThrough ?? null)
  const operativ = useMemo((): PlannerState => {
    const { publishedThrough: _p, ...uten } = ekte.state
    return publisertTil ? { ...uten, publishedThrough: publisertTil } : uten
  }, [ekte.state, publisertTil])
  const { revisjon, hentet: erHentet } = ekte
  const gjeldende = useMemo(() => medRevisjon(revisjon, (c) => erHentet(c.date, c.date)), [revisjon, erHentet])
  const visning = useMemo(() => kladdTilstand(operativ, kladd, today, gjeldende), [operativ, kladd, today, gjeldende])
  const plan = useMemo(() => (kladd ? publiseringsplan(operativ, kladd, today, gjeldende) : null), [operativ, kladd, today, gjeldende])
  const grunnlag = useMemo((): Grunnlag | null => (kladd?.revisjon !== undefined && plan ? { revisjon: kladd.revisjon, avtrykk: planavtrykk(plan) } : null), [kladd, plan])
  const usikkert = hentefeil ? USIKKER_KLADD : ekte.hentefeil ? USIKKER_KALENDER : ekte.oppdateres || avklarer ? OPPDATERES : null

  /** Lagene hver viste tilstand ble tegnet fra, så en endring regnet ut fra den kontrolleres mot det brukeren så. */
  const utsnitt = useRef(new WeakMap<readonly CalendarEntry[], Lagutsnitt>())
  if (!utsnitt.current.has(visning.state.entries)) utsnitt.current.set(visning.state.entries, { operativ, kladd })

  // Det siste, også mellom tegningene.
  const ref = useRef({ operativ, kladd, visning, gjeldende, ekte, grunnlag, usikkert })
  Object.assign(ref.current, { operativ, kladd, visning, gjeldende, ekte, grunnlag, usikkert })

  // --- Køen ---------------------------------------------------------------------------------
  /** Et kall for kladden pågår. */
  const kjor = useRef(false)
  /** Hvorfor et kall for kladden ikke kan begynne nå: et annet kall for kladden, eller en endring i kalenderen som venter på svar. */
  const opptatt = () => (kjor.current || ref.current.ekte.lagrer() ? VENT : null)
  const begynn = () => {
    kjor.current = true
    settArbeider(true)
  }
  const slutt = () => {
    kjor.current = false
    if (levende.current) settArbeider(false)
  }

  // --- Endringene i kladden -----------------------------------------------------------------
  /** Den ordinære revisjonen en ny kladdcelle bygger på. */
  const erstatter = useCallback((c: Kladdcelle): Erstattet => erstatning(ref.current.operativ, ref.current.ekte.revisjon, () => new DomainError(VENT))(c), [])

  /**
   * Gjør cellene i kladden til `maal` med ett kall, med revisjonene i
   * kladden slik den er nå. Svarer med cellene etterpå og revisjonene deres,
   * eller `null` når databasen avviste det (meldingen er vist, og kladden
   * hentes på nytt ved en konflikt).
   */
  const bruk = useCallback(
    async (maal: Map<string, Kladdcelle | undefined>): Promise<{ etter: Map<string, Kladdcelle | undefined>; revisjoner: Revisjoner } | null> => {
      const endringer = kladdendringer(ref.current.kladd, maal, erstatter)
      const nokler = [...maal.keys()]
      const lesUt = (k: Kladd | null) => {
        const c = kladdceller(k)
        return { etter: new Map(nokler.map((n) => [n, c.get(n)])), revisjoner: new Map(nokler.map((n) => [n, c.get(n)?.revisjon ?? null])) }
      }
      if (!endringer.length) return lesUt(ref.current.kladd)
      begynn()
      try {
        const startet = tikk()
        const s = await endreKladd(fagmiljo, endringer)
        settSvar(s, startet)
        return lesUt(s.kladd)
      } catch (e) {
        if (levende.current) {
          notify(lagringsfeiltekst(e), 'error')
          if (e instanceof Kalenderfeil && e.konflikt) void hent()
        }
        return null
      } finally {
        slutt()
      }
    },
    [fagmiljo, erstatter, settSvar, notify, hent],
  )

  const revisjonerI = (k: Kladd | null, nokler: Iterable<string>): Revisjoner => {
    const c = kladdceller(k)
    return new Map([...nokler].map((n) => [n, c.get(n)?.revisjon ?? null]))
  }

  /** Et nytt steg i kladden: det som kan gjøres om, i begge lagene, er glemt. */
  const nyttKladdsteg = useCallback(
    async (label: string, maal: Map<string, Kladdcelle | undefined>, varsel?: Varsel): Promise<boolean> => {
      const for_ = kladdceller(ref.current.kladd)
      const forCeller = new Map([...maal.keys()].map((k) => [k, for_.get(k)]))
      const forRev = revisjonerI(ref.current.kladd, maal.keys())
      const r = await bruk(maal)
      if (!r || !levende.current) return false
      const nr = nyttSteg()
      settHistorie((h) => ({ past: [...h.past, { nr, label, for: forCeller, etter: r.etter, forRev, etterRev: r.revisjoner }].slice(-50), future: [] }))
      ref.current.ekte.glemGjorOm()
      if (varsel) notify(varsel.tekst, varsel.tone, nr)
      return true
    },
    [bruk, notify],
  )

  const commit = useCallback(
    (label: string, next: PlannerState, base?: PlannerState, varsel?: Varsel, _kladd?: readonly Kladdcelle[], valg?: Commitvalg): Promise<boolean> => {
      if (kjor.current) throw new DomainError(VENT)
      if (!svarRef.current) throw new DomainError(IKKE_HENTET)
      const { operativ: op, kladd: k, visning: v, gjeldende: g, ekte: e } = ref.current
      // Lagene slik brukeren så dem da endringen ble regnet ut.
      const fra = base ?? v.state
      const u = fra.entries === v.state.entries ? { operativ: op, kladd: k } : (utsnitt.current.get(fra.entries) ?? { operativ: op, kladd: k })
      if (u.operativ !== op || u.kladd !== k) {
        // De berørte cellene i begge lagene, og fordelingen, må være som brukeren så dem; andre celler kan være endret.
        const a = kladdceller(u.kladd)
        const b = kladdceller(k)
        const oa = cellIndex(u.operativ.entries)
        const ob = cellIndex(op.entries)
        // Hver registrering i cellen, med revisjonen når den er kjent og ellers selve registreringen.
        const rev = (x: CalendarEntry) => e.revisjon(x) ?? x
        const sammeDag = (p: readonly CalendarEntry[] = [], q: readonly CalendarEntry[] = []) => p.length === q.length && p.every((x, i) => rev(x) === rev(q[i]!))
        const endret =
          ruting(u.operativ, u.kladd) !== ruting(op, k) ||
          [...malMellom(fra.entries, next.entries).keys()].some(
            (n) => (a.get(n)?.revisjon ?? null) !== (b.get(n)?.revisjon ?? null) || !sammeDag(oa.get(n), ob.get(n)),
          )
        if (endret) throw new DomainError(ENDRET)
      }
      const f = fordelEndring(u.operativ, u.kladd, fra, next, e.today, { gjeldende: g })
      if (f.op !== u.operativ) {
        // Operativ: kladdcellene endringen tar ut, sendes med revisjonene i samme kall (og settes inn igjen når den angres).
        const etter = kladdceller(f.kladd)
        const ut = [...kladdceller(u.kladd)].flatMap(([n, c]) => (!etter.has(n) && c.date >= e.today ? [c] : []))
        // `valg` følger med: «Fjern unntak» knytter cellen til fraværsperioden igjen (#843).
        const p = e.commit(label, f.op, u.operativ, varsel, ut, valg)
        // Kladdcellene som står, har sett det endringen la ved siden av dem (#1108).
        const s = svarRef.current
        const sett = s.kladd && medSettFra(s.kladd, f.kladd)
        if (sett && sett !== s.kladd) {
          svarRef.current = { ...s, kladd: sett }
          settSvarState(svarRef.current)
        }
        settHistorie((h) => (h.future.length ? { ...h, future: [] } : h))
        return p
      }
      if (f.kladd === u.kladd) return Promise.resolve(true)
      if (e.lagrer()) throw new DomainError(VENT)
      return nyttKladdsteg(label, endredeCeller(u.kladd, f.kladd), varsel)
    },
    [nyttKladdsteg],
  )

  /** Angre eller gjør om ett steg i kladden, når cellene fortsatt er slik steget etterlot dem. */
  const kladdsteg = useCallback(
    async (s: Kladdsteg, retning: 'angre' | 'gjorom') => {
      const tekst = retning === 'angre' ? 'angres' : 'gjøres om'
      const vent = opptatt()
      if (vent) return notify(vent, 'info')
      const naa = kladdceller(ref.current.kladd)
      const fjern = () => settHistorie((h) => ({ past: h.past.filter((x) => x !== s), future: h.future.filter((x) => x !== s) }))
      const forventet = retning === 'angre' ? s.etterRev : s.forRev
      if ([...forventet].some(([k, r]) => (naa.get(k)?.revisjon ?? null) !== r)) {
        fjern()
        return notify(`«${s.label}» kan ikke ${tekst}: kladden er endret siden.`, 'error')
      }
      let r: Awaited<ReturnType<typeof bruk>>
      try {
        r = await bruk(retning === 'angre' ? s.for : s.etter)
      } catch (e) {
        return notify(`«${s.label}» kan ikke ${tekst}: ${(e as Error).message}`, 'error')
      }
      if (!levende.current) return
      if (!r) return fjern()
      // Cellene er nå slik de var før (angre) eller etter (gjør om) steget, med nye revisjoner. Stegene som
      // forventet nettopp de revisjonene, forventer de nye; en endring fra en annen stopper fortsatt angre.
      // Også endringene i kalenderen som tok de samme kladdcellene ut, tar dem ut med de nye revisjonene.
      const o: Overgang = { gammel: retning === 'angre' ? s.forRev : s.etterRev, ny: r.revisjoner }
      const ny = r.revisjoner
      const ombundet = (x: Kladdsteg) => ({ ...x, forRev: bytt(x.forRev, o), etterRev: bytt(x.etterRev, o) })
      const selv = retning === 'angre' ? { ...s, forRev: ny } : { ...s, etterRev: ny }
      ref.current.ekte.bindKladd(o)
      settHistorie((h) => {
        const past = h.past.filter((x) => x !== s).map(ombundet)
        const future = h.future.filter((x) => x !== s).map(ombundet)
        return retning === 'angre' ? { past, future: [selv, ...future] } : { past: [...past, selv], future }
      })
    },
    [bruk, notify],
  )

  // Angre og gjør om i rekkefølgen stegene ble gjort, i laget steget hører til.
  const sisteKladd = historie.past[historie.past.length - 1]
  const nesteKladd = historie.future[0]
  const angreKladd = !!sisteKladd && (ekte.undoNr === null || sisteKladd.nr > ekte.undoNr)
  const gjorOmKladd = !!nesteKladd && (ekte.redoNr === null || nesteKladd.nr < ekte.redoNr)
  const undoNr = angreKladd ? sisteKladd!.nr : ekte.undoNr
  const undo = useCallback(() => {
    if (kjor.current) return notify(VENT, 'info')
    if (angreKladd) void kladdsteg(sisteKladd!, 'angre')
    else ekte.undo()
  }, [angreKladd, sisteKladd, kladdsteg, ekte, notify])
  const redo = useCallback(() => {
    if (kjor.current) return notify(VENT, 'info')
    if (gjorOmKladd) void kladdsteg(nesteKladd!, 'gjorom')
    else ekte.redo()
  }, [gjorOmKladd, nesteKladd, kladdsteg, ekte, notify])
  const toasts = useMemo(() => medAngre(ekte.toasts, undoNr), [ekte.toasts, undoNr])
  const angreFra = useCallback((id: number) => angreFraMelding(ekte.toasts, id, undoNr, ekte.dismiss, undo), [ekte.toasts, ekte.dismiss, undoNr, undo])

  // --- Publisering, avbryting og tilbaketrekking ----------------------------------------------
  /**
   * Et kall som gir en ny kladd, uten angre. Begynner ikke mens noe annet
   * lagres eller det som vises kan være foreldet; feilen vises, og svaret
   * er bare vellykket når kallet ble gjort og lyktes.
   */
  const handling = useCallback(
    async <T,>(kall: () => Promise<T>, etter: (t: T, startet: number) => Promise<void> | void, vedUdekket?: () => Promise<void>): Promise<Utfall> => {
      const hindring = opptatt() ?? ref.current.usikkert
      if (hindring) {
        notify(hindring, hindring === VENT ? 'info' : 'error')
        return { ok: false }
      }
      begynn()
      try {
        const startet = tikk()
        const t = await kall()
        if (levende.current) await etter(t, startet)
        return { ok: true }
      } catch (e) {
        if (e instanceof Kalenderfeil && e.udekket !== undefined) {
          // Databasen fant et annet antall: planen hentes på nytt før brukeren bekrefter igjen.
          if (levende.current) await vedUdekket?.()
          return { ok: false, udekket: e.udekket }
        }
        if (levende.current) {
          notify(lagringsfeiltekst(e), 'error')
          // En konflikt, eller et forslag som er blitt foreldet: kladden hentes på nytt, så det vises.
          if (e instanceof Kalenderfeil) void hent()
        }
        return { ok: false }
      } finally {
        slutt()
      }
    },
    [notify, hent],
  )

  /** Er grunnlaget fortsatt det brukeren bekreftet? */
  const bekreftetNaa = (b: Grunnlag, medPlan: boolean) => {
    const g = ref.current.grunnlag
    if (g && g.revisjon === b.revisjon && (!medPlan || g.avtrykk === b.avtrykk)) return true
    notify(KLADD_ENDRET, 'error')
    return false
  }

  /** Etter en publisering eller tilbaketrekking: kalenderen i tidsrommet hentes før den nye kladden vises, så ingenting blinker. */
  const etterOperativ = useCallback(
    async (s: Kladdsvar, startet: number, fra: IsoDate, til: IsoDate) => {
      await ref.current.ekte.hentPaNytt(fra, til)
      settSvar(s, startet)
      settHistorie({ past: [], future: [] })
    },
    [settSvar],
  )

  const avbryt = useCallback(
    async (b: Grunnlag) => {
      if (!bekreftetNaa(b, false)) return false
      const r = await handling(
        () => avbrytKladd(fagmiljo, b.revisjon),
        (s, startet) => {
          settSvar(s, startet)
          // Stegene i kladden gjelder celler som ikke finnes lenger.
          settHistorie({ past: [], future: [] })
          notify('Kladden er forkastet. Den publiserte planen står.', 'info')
        },
      )
      return r.ok
    },
    [fagmiljo, handling, settSvar, notify],
  )

  const publiser = useCallback(
    async (b: Grunnlag, udekket: number): Promise<Utfall> => {
      const k = ref.current.kladd
      if (!k || !bekreftetNaa(b, true)) return { ok: false }
      const r = await handling(
        () => publiserKladd(fagmiljo, b.revisjon, udekket),
        (s, startet) => etterOperativ(s, startet, today, k.til),
        async () => {
          await Promise.all([ref.current.ekte.hentPaNytt(today, k.til), hent()])
        },
      )
      if (r.ok) notify(`Planen er publisert til og med ${dato.dagMndLang(k.til)}.`, udekket ? 'warning' : 'success')
      return r
    },
    [fagmiljo, handling, etterOperativ, notify, today, hent],
  )

  const trekkTilbake = useCallback(
    async (id: number) => {
      const p = svarRef.current?.sistePublisering
      if (!p || p.id !== id) {
        notify(PUBLISERING_ENDRET, 'error')
        return false
      }
      const r = await handling(
        () => trekkTilbakeKall(fagmiljo, id),
        (s, startet) => etterOperativ(s, startet, today, p.til),
      )
      if (r.ok) notify('Siste publisering er trukket tilbake. Forslaget ligger i kladden igjen.', 'success')
      return r.ok
    },
    [fagmiljo, handling, etterOperativ, notify, today],
  )

  const fjernKonflikter = useCallback(
    async (viste: readonly Kladdcelle[]) => {
      const k = ref.current.kladd
      const konflikter = ref.current.visning.konflikter
      const nokkel = (c: Kladdcelle) => `${cellKey(c.personId, c.date)}|${c.revisjon}`
      if (!k || !konflikter.length) return false
      // Bare konfliktene som ble vist: er det kommet nye, eller er noen endret, ser brukeren dem først.
      if (konflikter.map(nokkel).sort().join() !== viste.map(nokkel).sort().join()) {
        notify(KLADD_ENDRET, 'error')
        return false
      }
      const r = await handling(
        () => endreKladd(fagmiljo, kladdendringer(k, endredeCeller(k, utenKonflikter(k, konflikter)), erstatter)),
        (s, startet) => {
          settSvar(s, startet)
          notify(`${konflikter.length === 1 ? '1 konflikt' : `${konflikter.length} konflikter`} fjernet fra kladden.`, 'info')
        },
      )
      return r.ok
    },
    [fagmiljo, handling, settSvar, notify, erstatter],
  )

  const lagForslag = useCallback(
    async (request: AllocationRequest, forventetRevisjon: number | null): Promise<Forslagsvisning | null> => {
      if ((ref.current.kladd?.revisjon ?? null) !== forventetRevisjon) {
        notify(KLADD_ENDRET, 'error')
        return null
      }
      let forslag: Forslagsvisning | null = null
      await handling(
        () => lagForslagKall(fagmiljo, request, forventetRevisjon),
        ({ svar: s, forslag: f }, startet) => {
          settSvar(s, startet)
          // Forslaget erstatter kladden: stegene i den gjelder celler som ikke er slik lenger.
          settHistorie({ past: [], future: [] })
          ref.current.ekte.glemGjorOm()
          forslag = f
          const u = f.uncovered.length
          notify(
            `Forslaget er lagt i kladden med ${flertall(f.changes.length, 'endring', 'endringer')}.${u ? ` ${flertall(u, 'plass står', 'plasser står')} udekket.` : ''}`,
            u ? 'warning' : 'success',
          )
        },
      )
      return forslag
    },
    [fagmiljo, handling, settSvar, notify],
  )

  // --- Det som vises --------------------------------------------------------------------------
  const kladdVerdi = useMemo((): Kladdlag => {
    const anvendt = new Map(visning.anvendt.map((c) => [cellKey(c.personId, c.date), c]))
    const konflikt = new Map(visning.konflikter.map((c) => [cellKey(c.personId, c.date), c]))
    const kladdIder = new Set(visning.anvendt.flatMap((c) => (c.ny ? [c.ny.id] : [])))
    const fjernet = new Map<IsoDate, Kladdcelle[]>()
    for (const c of visning.anvendt) if (!c.ny && c.erstatter.length) fjernet.set(c.date, [...(fjernet.get(c.date) ?? []), c])
    return {
      planlegger: true,
      operativ,
      kladd,
      hentet: !!svar,
      hentefeil,
      provIgjen: () => void hent(),
      usikkert,
      visning,
      konflikter: visning.konflikter,
      celle: (p, d) => anvendt.get(cellKey(p, d)),
      iKonflikt: (p, d) => konflikt.get(cellKey(p, d)),
      erKladd: (e) => !!e && kladdIder.has(e.id),
      fjernet: (d) => fjernet.get(d) ?? [],
      gjeldende,
      sistePublisering: svar?.sistePublisering ?? null,
      uttrykkelige: svar?.uttrykkelige ?? [],
      plan,
      grunnlag,
      arbeider,
      avbryt,
      publiser,
      trekkTilbake,
      fjernKonflikter,
      lagForslag,
    }
  }, [operativ, kladd, svar, hentefeil, hent, usikkert, visning, gjeldende, plan, grunnlag, arbeider, avbryt, publiser, trekkTilbake, fjernKonflikter, lagForslag])

  // En endring utenfor cellene (en gjentakelse) er lagret i kalenderen: det kladden kunne gjøre om, glemmes, som ved `commit`.
  const ekteSteg = ekte.leggTilSteg
  const leggTilSteg = useCallback<Kalenderdata['leggTilSteg']>(
    (label, angre) => {
      settHistorie((h) => (h.future.length ? { ...h, future: [] } : h))
      return ekteSteg(label, angre)
    },
    [ekteSteg],
  )

  const dataVerdi = useMemo(
    (): Kalenderdata => ({
      ...ekte,
      state: visning.state,
      commit,
      leggTilSteg,
      undo,
      redo,
      undoLabel: angreKladd ? sisteKladd!.label : ekte.undoLabel,
      redoLabel: gjorOmKladd ? nesteKladd!.label : ekte.redoLabel,
      undoNr,
      redoNr: gjorOmKladd ? nesteKladd!.nr : ekte.redoNr,
      toasts,
      angreFra,
    }),
    [ekte, visning.state, commit, leggTilSteg, undo, redo, angreKladd, gjorOmKladd, sisteKladd, nesteKladd, undoNr, toasts, angreFra],
  )

  return (
    <Kalenderdatagiver verdi={dataVerdi}>
      <Kontekst.Provider value={kladdVerdi}>{children}</Kontekst.Provider>
    </Kalenderdatagiver>
  )
}

/** Antallet udekkede plasser «Publiser forslag» vil be om bekreftelse for. */
export const udekketIPlanen = (plan: Publiseringsplan | null): number => (plan ? antallUdekket(plan) : 0)
