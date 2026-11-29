/**
 * Vaktplankladden i kalenderen (personal-design.md §5, B19, docs/personal.md
 * §8.4 og §8.7): ett lag over kalenderens data (`Kalenderdata.tsx`), slik
 * prototypen gjør det (`design/shared/synlighet.tsx`).
 *
 * - Den operative planen er det databasen gir i kalenderen. Kladden hentes
 *   for seg (`personal_kladd`), bare for dem som redigerer kalenderen, og
 *   holdes oppdatert med kladdens dørklokke.
 * - Vaktplanansvarlige ser den operative planen med kladden lagt over
 *   (`kladdTilstand`). En celle i konflikt (den operative cellen har en annen
 *   revisjon enn kladden bygger på, K-TIL-7) legges ikke over.
 * - `commit` deler hver endring mellom kladden og den operative planen
 *   (`fordelEndring`): en endring går enten i kladden (`personal_endre_kladd`)
 *   eller er operativ (`personal_endre_kalender`, som også tar kladdcellene i
 *   de samme cellene ut av kladden). Den deles aldri.
 * - Angre og gjør om gjelder ett steg av gangen i det laget steget hører til,
 *   i den rekkefølgen stegene ble gjort, og bare når cellene fortsatt er slik
 *   steget etterlot dem (revisjonene). Publisering og tilbaketrekking er ikke
 *   steg som kan angres; «Avbryt» er det.
 * - Alle andre ser den operative planen, uten noe fra kladden (K-KLA-1).
 *
 * Databasen kontrollerer alt på nytt ved hvert kall.
 */
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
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
import { can } from '@delt/personal/permissions'
import { cellKey, entryAt } from '@delt/personal/rules'
import type { CalendarEntry, IsoDate, PlannerState } from '@delt/personal/types'
import { Kalenderfeil } from './api'
import { KalenderdataKontekst, nyttSteg, useKalender, type Kalenderdata, type Varsel } from './Kalenderdata'
import {
  avbrytKladd,
  endredeCeller,
  endreKladd,
  hentKladd,
  kladdceller,
  kladdendringer,
  publiserKladd,
  trekkTilbake as trekkTilbakeKall,
  type Kladdsvar,
  type SistePublisering,
} from './kladd'
import { dato } from './visning'

const VENT = 'Vent til den forrige endringen er lagret.'
const IKKE_HENTET = 'Kladden er ikke hentet ennå. Prøv igjen om et øyeblikk.'

/** Ett steg i kladden: cellene før og etter, og revisjonene cellene har etter at steget sist ble gjort. */
interface Kladdsteg {
  nr: number
  label: string
  for: Map<string, Kladdcelle | undefined>
  etter: Map<string, Kladdcelle | undefined>
  revisjoner: Map<string, number | null>
}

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
  /** Hva «Publiser forslag» vil gjøre nå. */
  plan: Publiseringsplan | null
  /** Et kall for kladden pågår. */
  arbeider: boolean
  /** Forkaster kladden (kan angres). */
  avbryt: () => Promise<boolean>
  /** Publiserer med så mange udekkede plasser bekreftet; svarer med antallet databasen fant når det var et annet. */
  publiser: (udekket: number) => Promise<{ ok: true } | { ok: false; udekket?: number }>
  trekkTilbake: () => Promise<boolean>
  /** Tar konfliktene ut av kladden (kan angres). */
  fjernKonflikter: () => Promise<boolean>
}

const Kontekst = createContext<Kladdlag | null>(null)

/** Kladdlaget. Utenfor det (en visning uten kladden) er det bare planen slik kalenderen har den, uten kladd. */
export function useKladd(): Kladdlag {
  const k = useContext(Kontekst)
  const { state, role } = useKalender()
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
    visning: { state, anvendt: [], konflikter: [], utlopte: [] },
    konflikter: [],
    celle: ingen,
    iKonflikt: ingen,
    erKladd: () => false,
    fjernet: ingenListe,
    gjeldende: () => true,
    sistePublisering: null,
    plan: null,
    arbeider: false,
    avbryt: async () => false,
    publiser: async () => ({ ok: false }),
    trekkTilbake: async () => false,
    fjernKonflikter: async () => false,
  }
}

function Operativt({ ekte, children }: { ekte: Kalenderdata; children: ReactNode }) {
  const verdi = useMemo(() => operativtLag(ekte.state), [ekte.state])
  return <Kontekst.Provider value={verdi}>{children}</Kontekst.Provider>
}

function Planleggerlag({ ekte, children }: { ekte: Kalenderdata; children: ReactNode }) {
  const { fagmiljo, today, notify } = ekte
  const [svar, settSvarState] = useState<Kladdsvar | null>(null)
  const [hentefeil, settHentefeil] = useState<string | null>(null)
  const [arbeider, settArbeider] = useState(false)
  const [historie, settHistorie] = useState<{ past: Kladdsteg[]; future: Kladdsteg[] }>({ past: [], future: [] })

  // --- Hentingen -------------------------------------------------------------------------
  /** Øker for hver henting og hvert svar på en endring, så et eldre svar ikke skriver over et nyere. */
  const svarnr = useRef(0)
  const levende = useRef(true)
  useEffect(
    () => () => {
      levende.current = false
    },
    [],
  )
  const svarRef = useRef(svar)
  const settSvar = useCallback((s: Kladdsvar) => {
    svarnr.current += 1
    svarRef.current = s
    if (levende.current) settSvarState(s)
  }, [])
  const hent = useCallback(async () => {
    const nr = (svarnr.current += 1)
    try {
      const s = await hentKladd(fagmiljo)
      if (!levende.current || nr !== svarnr.current) return
      svarRef.current = s
      settSvarState(s)
      settHentefeil(null)
    } catch (e) {
      if (levende.current && nr === svarnr.current) settHentefeil((e as Error).message)
    }
  }, [fagmiljo])
  // Først, når kladdens dørklokke ringer eller sanntiden kobles til, og når grunnlaget (publisert omfang) er hentet på nytt.
  useEffect(() => void hent(), [hent, ekte.kladdklokke, ekte.state.publishedThrough])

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

  // Det siste, også mellom tegningene.
  const ref = useRef({ operativ, kladd, visning, gjeldende, ekte, historie })
  Object.assign(ref.current, { operativ, kladd, visning, gjeldende, ekte, historie })

  // --- Endringene i kladden -----------------------------------------------------------------
  /** Den ordinære revisjonen en ny kladdcelle bygger på. */
  const erstatter = useCallback((c: Kladdcelle): number | null => {
    if (c.erstatterRevisjon !== undefined) return c.erstatterRevisjon
    const o = entryAt(ref.current.operativ, c.personId, c.date)
    if (!o) return null
    const r = ref.current.ekte.revisjon(o)
    if (r === undefined) throw new DomainError(VENT)
    return r
  }, [])

  /**
   * Gjør cellene i kladden til `maal` med ett kall. Svarer med cellene
   * etterpå og revisjonene deres, eller `null` når databasen avviste det
   * (meldingen er vist, og kladden hentes på nytt ved en konflikt).
   */
  const kjor = useRef(false)
  const bruk = useCallback(
    async (
      maal: Map<string, Kladdcelle | undefined>,
    ): Promise<{ etter: Map<string, Kladdcelle | undefined>; revisjoner: Map<string, number | null> } | null> => {
      const endringer = kladdendringer(ref.current.kladd, maal, erstatter)
      const nokler = [...maal.keys()]
      const lesUt = (k: Kladd | null) => {
        const c = kladdceller(k)
        return {
          etter: new Map(nokler.map((n) => [n, c.get(n)])),
          revisjoner: new Map(nokler.map((n) => [n, c.get(n)?.revisjon ?? null])),
        }
      }
      if (!endringer.length) return lesUt(ref.current.kladd)
      kjor.current = true
      settArbeider(true)
      try {
        const s = await endreKladd(fagmiljo, endringer)
        settSvar(s)
        return lesUt(s.kladd)
      } catch (e) {
        if (levende.current) {
          notify((e as Error).message, 'error')
          if (e instanceof Kalenderfeil && e.konflikt) void hent()
        }
        return null
      } finally {
        kjor.current = false
        if (levende.current) settArbeider(false)
      }
    },
    [fagmiljo, erstatter, settSvar, notify, hent],
  )

  /** Et nytt steg i kladden: det som kan gjøres om, i begge lagene, er glemt. */
  const nyttKladdsteg = useCallback(
    async (label: string, maal: Map<string, Kladdcelle | undefined>, varsel?: Varsel): Promise<boolean> => {
      const for_ = kladdceller(ref.current.kladd)
      const forCeller = new Map([...maal.keys()].map((k) => [k, for_.get(k)]))
      const r = await bruk(maal)
      if (!r || !levende.current) return false
      settHistorie((h) => ({ past: [...h.past, { nr: nyttSteg(), label, for: forCeller, etter: r.etter, revisjoner: r.revisjoner }].slice(-50), future: [] }))
      ref.current.ekte.glemGjorOm()
      if (varsel) notify(varsel.tekst, varsel.tone)
      return true
    },
    [bruk, notify],
  )

  const sperr = () => {
    if (kjor.current) throw new DomainError(VENT)
    if (!svarRef.current) throw new DomainError(IKKE_HENTET)
  }

  const commit = useCallback(
    (label: string, next: PlannerState, base?: PlannerState, varsel?: Varsel): Promise<boolean> => {
      sperr()
      const { operativ: op, kladd: k, visning: v, gjeldende: g, ekte: e } = ref.current
      const f = fordelEndring(op, k, base ?? v.state, next, e.today, { gjeldende: g })
      if (f.op !== op) {
        // Operativ: databasen tar kladdcellene i de samme cellene ut av kladden, og dørklokken henter den.
        const p = e.commit(label, f.op, e.state, varsel)
        settHistorie((h) => (h.future.length ? { ...h, future: [] } : h))
        return p
      }
      if (f.kladd === k) return Promise.resolve(true)
      return nyttKladdsteg(label, endredeCeller(k, f.kladd), varsel)
    },
    [nyttKladdsteg],
  )

  /** Angre eller gjør om ett steg i kladden, når cellene fortsatt er slik steget etterlot dem. */
  const kladdsteg = useCallback(
    async (s: Kladdsteg, retning: 'angre' | 'gjorom') => {
      const tekst = retning === 'angre' ? 'angres' : 'gjøres om'
      if (kjor.current) return notify(VENT, 'info')
      const naa = kladdceller(ref.current.kladd)
      const fjern = () => settHistorie((h) => ({ past: h.past.filter((x) => x !== s), future: h.future.filter((x) => x !== s) }))
      if ([...s.revisjoner].some(([k, r]) => (naa.get(k)?.revisjon ?? null) !== r)) {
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
      const ny = { ...s, revisjoner: r.revisjoner }
      settHistorie((h) =>
        retning === 'angre'
          ? { past: h.past.filter((x) => x !== s), future: [ny, ...h.future] }
          : { past: [...h.past, ny], future: h.future.filter((x) => x !== s) },
      )
    },
    [bruk, notify],
  )

  // Angre og gjør om i rekkefølgen stegene ble gjort, i laget steget hører til.
  const sisteKladd = historie.past[historie.past.length - 1]
  const nesteKladd = historie.future[0]
  const angreKladd = !!sisteKladd && (ekte.undoNr === null || sisteKladd.nr > ekte.undoNr)
  const gjorOmKladd = !!nesteKladd && (ekte.redoNr === null || nesteKladd.nr < ekte.redoNr)
  const undo = useCallback(() => (angreKladd ? void kladdsteg(sisteKladd!, 'angre') : ekte.undo()), [angreKladd, sisteKladd, kladdsteg, ekte])
  const redo = useCallback(() => (gjorOmKladd ? void kladdsteg(nesteKladd!, 'gjorom') : ekte.redo()), [gjorOmKladd, nesteKladd, kladdsteg, ekte])

  // --- Publisering, avbryting og tilbaketrekking ----------------------------------------------
  /** Et kall som gir en ny kladd, uten angre; feilen vises. */
  const handling = useCallback(
    async <T,>(kall: () => Promise<T>, etter?: (t: T) => Promise<void> | void): Promise<T | null> => {
      if (kjor.current) {
        notify(VENT, 'info')
        return null
      }
      kjor.current = true
      settArbeider(true)
      try {
        const t = await kall()
        await etter?.(t)
        return t
      } catch (e) {
        if (levende.current && !(e instanceof Kalenderfeil && e.udekket !== undefined)) {
          notify((e as Error).message, 'error')
          if (e instanceof Kalenderfeil && e.konflikt) void hent()
        }
        throw e
      } finally {
        kjor.current = false
        if (levende.current) settArbeider(false)
      }
    },
    [notify, hent],
  )

  /** Etter en publisering eller tilbaketrekking: kalenderen i tidsrommet hentes før den nye kladden vises, så ingenting blinker. */
  const etterOperativ = useCallback(
    async (s: Kladdsvar, fra: IsoDate, til: IsoDate) => {
      await ref.current.ekte.hentPaNytt(fra, til)
      settSvar(s)
      settHistorie({ past: [], future: [] })
    },
    [settSvar],
  )

  const avbryt = useCallback(async () => {
    const k = ref.current.kladd
    if (!k?.revisjon) return false
    const for_ = new Map([...kladdceller(k)].map(([n, c]) => [n, c as Kladdcelle | undefined]))
    try {
      await handling(
        () => avbrytKladd(fagmiljo, k.revisjon!),
        (s) => {
          settSvar(s)
          const tom = new Map([...for_.keys()].map((n) => [n, undefined]))
          const revisjoner = new Map([...for_.keys()].map((n) => [n, null]))
          settHistorie((h) => ({ past: [...h.past, { nr: nyttSteg(), label: 'Kladden forkastet', for: for_, etter: tom, revisjoner }].slice(-50), future: [] }))
          ref.current.ekte.glemGjorOm()
          notify('Kladden er forkastet. Den publiserte planen står.', 'info')
        },
      )
      return true
    } catch {
      return false
    }
  }, [fagmiljo, handling, settSvar, notify])

  const publiser = useCallback(
    async (udekket: number): Promise<{ ok: true } | { ok: false; udekket?: number }> => {
      const k = ref.current.kladd
      if (!k?.revisjon) return { ok: false }
      try {
        await handling(
          () => publiserKladd(fagmiljo, k.revisjon!, udekket),
          (s) => etterOperativ(s, today, k.til),
        )
        notify(`Planen er publisert til og med ${dato.dagMndLang(k.til)}.`, udekket ? 'warning' : 'success')
        return { ok: true }
      } catch (e) {
        return { ok: false, ...(e instanceof Kalenderfeil && e.udekket !== undefined ? { udekket: e.udekket } : {}) }
      }
    },
    [fagmiljo, handling, etterOperativ, notify, today],
  )

  const trekkTilbake = useCallback(async () => {
    const p = svarRef.current?.sistePublisering
    if (!p) return false
    try {
      await handling(
        () => trekkTilbakeKall(fagmiljo, p.id),
        (s) => etterOperativ(s, today, p.til),
      )
      notify('Siste publisering er trukket tilbake. Forslaget ligger i kladden igjen.', 'success')
      return true
    } catch {
      return false
    }
  }, [fagmiljo, handling, etterOperativ, notify, today])

  const fjernKonflikter = useCallback(async () => {
    const k = ref.current.kladd
    const konflikter = ref.current.visning.konflikter
    if (!k || !konflikter.length || kjor.current) return false
    return nyttKladdsteg(
      `${konflikter.length === 1 ? '1 konflikt' : `${konflikter.length} konflikter`} fjernet fra kladden`,
      endredeCeller(k, utenKonflikter(k, konflikter)),
    )
  }, [nyttKladdsteg])

  // --- Det som vises --------------------------------------------------------------------------
  const kladdVerdi = useMemo((): Kladdlag => {
    const anvendt = new Map(visning.anvendt.map((c) => [cellKey(c.personId, c.date), c]))
    const konflikt = new Map(visning.konflikter.map((c) => [cellKey(c.personId, c.date), c]))
    const kladdIder = new Set(visning.anvendt.flatMap((c) => (c.ny ? [c.ny.id] : [])))
    const fjernet = new Map<IsoDate, Kladdcelle[]>()
    for (const c of visning.anvendt) if (!c.ny && c.erstatter) fjernet.set(c.date, [...(fjernet.get(c.date) ?? []), c])
    return {
      planlegger: true,
      operativ,
      kladd,
      hentet: !!svar,
      hentefeil,
      provIgjen: () => void hent(),
      visning,
      konflikter: visning.konflikter,
      celle: (p, d) => anvendt.get(cellKey(p, d)),
      iKonflikt: (p, d) => konflikt.get(cellKey(p, d)),
      erKladd: (e) => !!e && kladdIder.has(e.id),
      fjernet: (d) => fjernet.get(d) ?? [],
      gjeldende,
      sistePublisering: svar?.sistePublisering ?? null,
      plan,
      arbeider,
      avbryt,
      publiser,
      trekkTilbake,
      fjernKonflikter,
    }
  }, [operativ, kladd, svar, hentefeil, hent, visning, gjeldende, plan, arbeider, avbryt, publiser, trekkTilbake, fjernKonflikter])

  const dataVerdi = useMemo(
    (): Kalenderdata => ({
      ...ekte,
      state: visning.state,
      commit,
      undo,
      redo,
      undoLabel: angreKladd ? sisteKladd!.label : ekte.undoLabel,
      redoLabel: gjorOmKladd ? nesteKladd!.label : ekte.redoLabel,
      undoNr: angreKladd ? sisteKladd!.nr : ekte.undoNr,
      redoNr: gjorOmKladd ? nesteKladd!.nr : ekte.redoNr,
    }),
    [ekte, visning.state, commit, undo, redo, angreKladd, gjorOmKladd, sisteKladd, nesteKladd],
  )

  return (
    <KalenderdataKontekst.Provider value={dataVerdi}>
      <Kontekst.Provider value={kladdVerdi}>{children}</Kontekst.Provider>
    </KalenderdataKontekst.Provider>
  )
}

/** Antallet udekkede plasser «Publiser forslag» vil be om bekreftelse for. */
export const udekketIPlanen = (plan: Publiseringsplan | null): number => (plan ? antallUdekket(plan) : 0)
