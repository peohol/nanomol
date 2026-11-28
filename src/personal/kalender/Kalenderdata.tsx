/**
 * Kalenderens data i appen: grunnlaget og registreringene slik databasen gir
 * dem, lest om til domenets tilstand (`data.ts`), med endringer, angre og gjør
 * om, meldinger og sanntid. Visningene og kommandoene bruker `useKalender()`
 * med de samme navnene som prototypen (`state`, `commit`, `undo` …), så
 * domenekommandoene i `@delt/personal` kan brukes slik de er.
 *
 * - Registreringene hentes måned for måned for det som vises, og holdes
 *   oppdatert med dørklokken (`public.personal_klokker`): en endring i en
 *   måned som er hentet, henter den måneden på nytt (K-KON-5).
 * - `commit` regner ut cellene som er endret, viser dem med en gang og
 *   sender dem samlet med revisjonene fra hentingen (K-DAT-2). Endringene
 *   sendes én etter én i den rekkefølgen de ble gjort. Avviser databasen en
 *   endring, forsvinner den og de som venter etter den, og meldingen derfra
 *   vises; var cellen endret av en annen imens, hentes måneden på nytt.
 * - Angre og gjør om er nye endringer som kontrolleres som andre: de gjøres
 *   bare når cellene fortsatt er slik endringen etterlot dem (samme revisjon),
 *   og bare når rollen kan gjøre endringen.
 * - Uten `editCalendar` gjelder reglene for egne statuser (`own.ts`) før noe
 *   sendes; databasen kontrollerer dem på nytt.
 */
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { todayIn } from '@delt/personal/dates'
import { DomainError } from '@delt/personal/commands'
import { ownChangeBlocker } from '@delt/personal/own'
import { can } from '@delt/personal/permissions'
import { cellKey, entryIndex } from '@delt/personal/rules'
import type { CalendarEntry, IsoDate, PlannerState, Role } from '@delt/personal/types'
import { klient } from '../../auth/klient'
import { lagAbonner } from '../../gruppechat/dorklokke'
import { endreKalender, hentKalender, Kalenderfeil } from './api'
import {
  aktivPaa as erAktivPaa,
  byggTilstand,
  endringerMellom,
  iKall,
  manederI,
  manedFor,
  nokkelFor,
  tidsromFor,
  type Celleversjon,
  type Kalendergrunnlag,
  type Lestoppforing,
  type Maned,
} from './data'

/** Hvor ofte dagens dato sjekkes, så en side som står åpen over midnatt får ny dag (K-DAT-4). */
const DATOSJEKK_MS = 60_000

/**
 * Dagens dato i fagmiljøets tidssone, som skifter ved midnatt også når siden
 * står åpen: reglene for egne statuser, angre og vaktandel regnes fra den.
 */
function useDagensDato(tidssone: string): IsoDate {
  const [dato, setDato] = useState(() => todayIn(tidssone))
  useEffect(() => {
    const sjekk = () => setDato(todayIn(tidssone))
    sjekk()
    const tidtaker = window.setInterval(sjekk, DATOSJEKK_MS)
    document.addEventListener('visibilitychange', sjekk)
    return () => {
      window.clearInterval(tidtaker)
      document.removeEventListener('visibilitychange', sjekk)
    }
  }, [tidssone])
  return dato
}

export type Meldingstone = 'info' | 'success' | 'warning' | 'error'

export interface Melding {
  id: number
  message: string
  tone: Meldingstone
  /** Meldingen gjelder den siste endringen, som kan angres herfra. */
  undoable: boolean
}

export interface Kalenderdata {
  /** Tilstanden slik den vises: det som er hentet, med endringene som venter på svar. */
  state: PlannerState
  role: Role
  /** I dag i fagmiljøets tidssone. */
  today: IsoDate
  /** Den innloggedes medarbeider (eller den syntetiske i «Vis som»), ellers `null`. */
  meg: string | null
  fagmiljo: string
  /** Er medarbeideren med i kalenderen dagen? Utenfor periodene vises cellen som «Ikke aktiv». */
  aktivPaa: (personId: string, dato: IsoDate) => boolean
  /** Ber om at tidsrommet hentes og holdes oppdatert. */
  vis: (fra: IsoDate, til: IsoDate) => void
  /** Er alt i tidsrommet hentet? */
  hentet: (fra: IsoDate, til: IsoDate) => boolean
  /** En feil ved hentingen, med «Prøv igjen». */
  hentefeil: string | null
  provIgjen: () => void
  /**
   * Lagrer overgangen fra `base` til `next` som én endring som kan angres.
   * `base` er tilstanden endringen er regnet ut fra (standard: den viste);
   * bare cellene som er endret fra den, lagres, så det som har kommet fra
   * andre i mellomtiden, ikke skrives over. Kaster `DomainError` med en gang
   * når rollen ikke kan gjøre den; ellers svarer løftet om databasen tok
   * imot den.
   */
  commit: (label: string, next: PlannerState, base?: PlannerState) => Promise<boolean>
  undo: () => void
  redo: () => void
  undoLabel: string | null
  redoLabel: string | null
  toasts: Melding[]
  notify: (message: string, tone?: Meldingstone, undoable?: boolean) => void
  dismiss: (id: number) => void
}

const Kontekst = createContext<Kalenderdata | null>(null)

export function useKalender(): Kalenderdata {
  const k = useContext(Kontekst)
  if (!k) throw new Error('useKalender må brukes inne i Kalenderdata')
  return k
}

/** Dørklokken for kalenderen: én rad per fagmiljø og måned, og én for grunnlaget (`maned` tom). */
const abonner = lagAbonner(klient, { tabell: 'personal_klokker', nokkel: 'fagmiljo_id', hendelser: '*' })

interface Manedsdata {
  entries: CalendarEntry[]
  versjoner: Map<string, Celleversjon>
}

/** En celle i en endring som er lagret: før, etter, og revisjonen etter. */
interface Historiecelle {
  personId: string
  date: IsoDate
  for?: CalendarEntry
  etter?: CalendarEntry
  etterVersjon: Celleversjon | null
}

interface Historie {
  label: string
  celler: Historiecelle[]
}

type Slag = { type: 'ny' } | { type: 'angre' | 'gjorom'; historie: Historie }

/**
 * Det brukeren så i en celle da endringen ble regnet ut: registreringen (eller
 * tom) og revisjonen den hadde. `EGEN` er en celle en tidligere endring fra
 * denne fanen har endret: den sendes med revisjonen den endringen ga.
 */
const EGEN = 'egen' as const
type Sett = { entry?: CalendarEntry; versjon: Celleversjon | null } | typeof EGEN

interface Venter {
  label: string
  /** Det cellene skal bli: registreringen, eller `undefined` for tom. */
  mal: Map<string, CalendarEntry | undefined>
  /** Det brukeren så i de samme cellene; endringen sendes med de revisjonene (A-NY-12). */
  sett: Map<string, Sett>
  slag: Slag
  svar: (ok: boolean) => void
}

/** Registreringene med de ventende endringene lagt over, i rekkefølge. */
function medVentende(entries: CalendarEntry[], venter: readonly Venter[]): CalendarEntry[] {
  return venter.length ? medMal(entries, ...venter.map((v) => v.mal)) : entries
}

/** Registreringene med cellene i `maler` lagt over, i rekkefølge. */
function medMal(entries: CalendarEntry[], ...maler: ReadonlyMap<string, CalendarEntry | undefined>[]): CalendarEntry[] {
  const idx = new Map(entryIndex(entries))
  for (const mal of maler) for (const [k, e] of mal) e ? idx.set(k, e) : idx.delete(k)
  return [...idx.values()]
}

/** Endringen fra `for` til `etter`, celle for celle. */
function malMellom(for_: CalendarEntry[], etter: CalendarEntry[]): Map<string, CalendarEntry | undefined> {
  const a = entryIndex(for_)
  const b = entryIndex(etter)
  const mal = new Map<string, CalendarEntry | undefined>()
  for (const k of new Set([...a.keys(), ...b.keys()])) if (a.get(k) !== b.get(k)) mal.set(k, b.get(k))
  return mal
}

const sammeVersjon = (a: Celleversjon | null | undefined, b: Celleversjon | null | undefined) =>
  (a ?? null) === null ? (b ?? null) === null : !!b && a!.revisjon === b.revisjon && a!.fritakRevisjon === b.fritakRevisjon

const MAKS_HISTORIE = 50

interface Bekreftet {
  entries: CalendarEntry[]
  versjoner: Map<string, Celleversjon>
}

const samlet = new WeakMap<ReadonlyMap<Maned, Manedsdata>, Bekreftet>()
/** Alt som er hentet, som én liste og ett oppslag på revisjonene. */
function bekreftetFra(maneder: ReadonlyMap<Maned, Manedsdata>): Bekreftet {
  let b = samlet.get(maneder)
  if (!b) {
    b = { entries: [], versjoner: new Map() }
    for (const m of maneder.values()) {
      b.entries.push(...m.entries)
      for (const [k, v] of m.versjoner) b.versjoner.set(k, v)
    }
    samlet.set(maneder, b)
  }
  return b
}

export function Kalenderdata({
  fagmiljo,
  grunnlag,
  hentGrunnlag,
  children,
}: {
  fagmiljo: string
  /** Grunnlaget lest med `lesKalendergrunnlag`. */
  grunnlag: Kalendergrunnlag
  /** Henter grunnlaget på nytt (medarbeiderne, oppsettet, rollen). */
  hentGrunnlag: () => void
  children: ReactNode
}) {
  const [maneder, setManeder] = useState<ReadonlyMap<Maned, Manedsdata>>(new Map())
  const [venter, setVenter] = useState<readonly Venter[]>([])
  const [historie, setHistorie] = useState<{ past: Historie[]; future: Historie[] }>({ past: [], future: [] })
  const [hentefeil, setHentefeil] = useState<string | null>(null)
  const [onsket, setOnsket] = useState<{ fra: IsoDate; til: IsoDate } | null>(null)
  const [toasts, setToasts] = useState<Melding[]>([])

  const role = grunnlag.rolle
  const meg = grunnlag.meg
  const iDagNaa = useDagensDato(grunnlag.enhet.timeZone)
  const today = iDagNaa > grunnlag.iDag ? iDagNaa : grunnlag.iDag

  // Bekreftet: det databasen har gitt. Vist: med det som venter på svar.
  const bekreftet = bekreftetFra(maneder)
  // Medarbeiderne slik de er i dag, også når siden har stått åpen over midnatt (K-DAT-4).
  const tilstand = useMemo(() => byggTilstand(grunnlag, bekreftet.entries, today), [grunnlag, bekreftet.entries, today])
  const state = useMemo(() => (venter.length ? { ...tilstand, entries: medVentende(tilstand.entries, venter) } : tilstand), [tilstand, venter])

  // Det siste, også mellom tegningene: månedene og køen skrives hit samtidig som de settes.
  const ref = useRef({ maneder, venter, historie, state, role, meg, today, onsket })
  Object.assign(ref.current, { historie, state, role, meg, today, onsket })
  const settManeder = useCallback((endre: (m: ReadonlyMap<Maned, Manedsdata>) => ReadonlyMap<Maned, Manedsdata>) => {
    const ny = endre(ref.current.maneder)
    ref.current.maneder = ny
    setManeder(ny)
  }, [])
  const settVenter = useCallback((ny: readonly Venter[]) => {
    ref.current.venter = ny
    setVenter(ny)
  }, [])
  const hentGrunnlagRef = useRef(hentGrunnlag)
  hentGrunnlagRef.current = hentGrunnlag
  // En ny dag: grunnlaget hentes også på nytt, så medarbeiderne og rollen følger databasen.
  const forrigeDag = useRef(today)
  useEffect(() => {
    if (today === forrigeDag.current) return
    forrigeDag.current = today
    hentGrunnlagRef.current()
  }, [today])

  // --- Meldingene ---------------------------------------------------------------------
  const nr = useRef(0)
  const notify = useCallback((message: string, tone: Meldingstone = 'info', undoable = false) => {
    nr.current += 1
    const id = nr.current
    setToasts((t) => [...t.slice(-2), { id, message, tone, undoable }])
    window.setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), undoable ? 7000 : 4500)
  }, [])
  const dismiss = useCallback((id: number) => setToasts((t) => t.filter((x) => x.id !== id)), [])

  // --- Hentingen ------------------------------------------------------------------------
  /** Månedene som skal hentes på nytt når køen er tom. */
  const skitne = useRef(new Set<Maned>())
  /** Øker for hver lagret endring og ved et nytt fagmiljø eller ny rolle, så et eldre svar ikke skriver over noe nyere. */
  const endringsnr = useRef(0)
  const henter = useRef(new Set<Maned>())
  /** Revisjonen hver registrering fra databasen hadde, så en endring sendes med det brukeren så. */
  const versjonAv = useRef(new WeakMap<CalendarEntry, Celleversjon>())
  /** Revisjonene endringene fra denne fanen har gitt cellene (`null`: tom), til de neste i køen. */
  const egne = useRef(new Map<string, Celleversjon | null>())

  const legg = useCallback(
    (rader: { maned: Maned; oppforinger: Lestoppforing[] }[]) =>
      settManeder((forrige) => {
        const ny = new Map(forrige)
        for (const { maned, oppforinger } of rader) {
          for (const o of oppforinger) versjonAv.current.set(o.entry, o.versjon)
          ny.set(maned, { entries: oppforinger.map((o) => o.entry), versjoner: new Map(oppforinger.map((o) => [nokkelFor(o.entry), o.versjon])) })
        }
        return ny
      }),
    [settManeder],
  )

  /**
   * Henter månedene. `paNytt` er en henting fordi måneden er endret (dørklokken,
   * en konflikt): en måned som alt hentes, kan ha blitt lest før endringen, så
   * den hentes igjen når den hentingen er ferdig.
   */
  const hent = useCallback(
    async (onskede: readonly Maned[], paNytt = false) => {
      if (paNytt) for (const m of onskede) if (henter.current.has(m)) skitne.current.add(m)
      const nye = onskede.filter((m) => !henter.current.has(m))
      if (!nye.length) return
      if (ref.current.venter.length) {
        for (const m of nye) skitne.current.add(m)
        return
      }
      for (const m of nye) henter.current.add(m)
      try {
        for (const gruppe of iKall(nye)) {
          const rom = tidsromFor(gruppe)!
          const start = endringsnr.current
          const oppforinger = await hentKalender(fagmiljo, rom.fra, rom.til)
          if (start !== endringsnr.current || ref.current.venter.length) {
            for (const m of gruppe) skitne.current.add(m)
            continue
          }
          legg(gruppe.map((maned) => ({ maned, oppforinger: oppforinger.filter((o) => manedFor(o.entry.date) === maned) })))
        }
        setHentefeil(null)
      } catch (e) {
        setHentefeil((e as Error).message)
      } finally {
        for (const m of nye) henter.current.delete(m)
      }
      if (skitne.current.size && !ref.current.venter.length) {
        const igjen = [...skitne.current]
        skitne.current.clear()
        void hent(igjen, true)
      }
    },
    [fagmiljo, legg],
  )
  const hentRef = useRef(hent)
  hentRef.current = hent

  const vis = useCallback((fra: IsoDate, til: IsoDate) => {
    setOnsket((f) => (f && f.fra === fra && f.til === til ? f : { fra, til }))
  }, [])
  useEffect(() => {
    if (!onsket) return
    const mangler = manederI(onsket.fra, onsket.til).filter((m) => !ref.current.maneder.has(m))
    if (mangler.length) void hent(mangler)
  }, [onsket, hent])

  const hentet = useCallback((fra: IsoDate, til: IsoDate) => manederI(fra, til).every((m) => maneder.has(m)), [maneder])
  const provIgjen = useCallback(() => {
    setHentefeil(null)
    if (onsket) void hent(manederI(onsket.fra, onsket.til))
  }, [onsket, hent])

  // Et annet fagmiljø, eller en annen rolle eller medarbeider i «Vis som»: alt hentes på nytt, og ingenting kan angres.
  const forsteGang = useRef(true)
  useEffect(() => {
    if (forsteGang.current) {
      forsteGang.current = false
      return
    }
    endringsnr.current += 1
    settManeder(() => new Map())
    for (const v of ref.current.venter) v.svar(false)
    settVenter([])
    setHistorie({ past: [], future: [] })
    skitne.current.clear()
    egne.current.clear()
    const o = ref.current.onsket
    if (o) void hentRef.current(manederI(o.fra, o.til))
  }, [fagmiljo, role, meg, settManeder, settVenter])

  // --- Sanntid --------------------------------------------------------------------------
  useEffect(() => {
    let frakoblet = false
    let tidtaker: ReturnType<typeof setTimeout> | null = null
    const ringt = new Set<Maned>()
    let grunnlagRingt = false
    const kjor = () => {
      tidtaker = null
      // Hentede måneder, og de som hentes nå (også første gang): svaret kan være lest før endringen.
      const hentede = new Set(ref.current.maneder.keys())
      const maneder = [...ringt].filter((m) => hentede.has(m) || henter.current.has(m))
      ringt.clear()
      if (maneder.length) void hent(maneder, true)
      if (grunnlagRingt) {
        grunnlagRingt = false
        hentGrunnlagRef.current()
      }
    }
    const senere = () => {
      if (!tidtaker) tidtaker = setTimeout(kjor, 250)
    }
    return abonner(fagmiljo, {
      vedRinging: (_n, rad) => {
        const maned = rad && typeof rad.maned === 'string' ? manedFor(rad.maned) : null
        if (maned) ringt.add(maned)
        else grunnlagRingt = true
        senere()
      },
      vedStatus: (status) => {
        if (status === 'frakoblet') frakoblet = true
        else if (frakoblet) {
          // Hendelser kan være gått tapt mens kanalen var nede.
          frakoblet = false
          for (const m of ref.current.maneder.keys()) ringt.add(m)
          grunnlagRingt = true
          senere()
        }
      },
    })
  }, [fagmiljo, hent])

  // --- Endringene -------------------------------------------------------------------------
  const kjorer = useRef(false)

  /** Cellene etter svaret fra databasen. */
  const leggCeller = useCallback(
    (celler: { personId: string; date: IsoDate; oppforing: Lestoppforing | null }[]) => {
      endringsnr.current += 1
      settManeder((forrige) => {
        const ny = new Map(forrige)
        for (const c of celler) {
          const maned = manedFor(c.date)
          const m = ny.get(maned)
          if (!m) continue
          const nokkel = cellKey(c.personId, c.date)
          const entries = m.entries.filter((e) => !(e.personId === c.personId && e.date === c.date))
          const versjoner = new Map(m.versjoner)
          versjoner.delete(nokkel)
          if (c.oppforing) {
            versjonAv.current.set(c.oppforing.entry, c.oppforing.versjon)
            entries.push(c.oppforing.entry)
            versjoner.set(nokkel, c.oppforing.versjon)
          }
          ny.set(maned, { entries, versjoner })
        }
        return ny
      })
    },
    [settManeder],
  )

  /** En celle en tidligere endring fra denne fanen har endret: det den endringen ga. */
  const egenCelle = useCallback((k: string, naa: CalendarEntry | undefined): { entry?: CalendarEntry; versjon: Celleversjon | null } => {
    if (!egne.current.has(k)) throw new Error('Kalenderen er ikke ferdig hentet. Prøv igjen.')
    const versjon = egne.current.get(k)!
    if (!versjon) return { versjon: null }
    if (!naa) throw new Kalenderfeil('Kalenderen er endret av en annen siden den ble hentet. Hent den på nytt.', true)
    return { entry: naa, versjon }
  }, [])

  /** Gjør én ventende endring mot databasen; gir cellene før og etter. */
  const send = useCallback(
    async (v: Venter): Promise<Historiecelle[]> => {
      const b0 = bekreftetFra(ref.current.maneder)
      const for_ = entryIndex(b0.entries)
      // Fra det brukeren så, med revisjonene da, til målet: har noen endret cellen siden, avviser databasen
      // endringen (PT409), også når dørklokken har hentet den nye revisjonen imens.
      const sett: CalendarEntry[] = []
      const settVersjoner = new Map<string, Celleversjon>()
      for (const [k, x] of v.sett) {
        const s = x === EGEN ? egenCelle(k, for_.get(k)) : x
        if (s.entry) sett.push(s.entry)
        if (s.versjon) settVersjoner.set(k, s.versjon)
      }
      // Statusen og fritaket i én endring, lagret samlet eller ikke i det hele tatt.
      const { endringer, celler } = endringerMellom(sett, [...v.mal.values()].filter((e) => !!e), settVersjoner)
      const berort = new Set(celler.map(nokkelFor))
      for (const k of v.mal.keys()) berort.add(k)
      if (endringer.length) leggCeller(await endreKalender(fagmiljo, endringer))
      const b1 = bekreftetFra(ref.current.maneder)
      for (const k of v.mal.keys()) egne.current.set(k, b1.versjoner.get(k) ?? null)
      const etter = entryIndex(b1.entries)
      const versjoner = b1.versjoner
      return [...berort].flatMap((k) => {
        const x = for_.get(k)
        const y = etter.get(k)
        if (x === y) return []
        const [date, personId] = k.split('|') as [IsoDate, string]
        return [{ personId, date, ...(x ? { for: x } : {}), ...(y ? { etter: y } : {}), etterVersjon: versjoner.get(k) ?? null }]
      })
    },
    [fagmiljo, leggCeller, egenCelle],
  )

  const kjorKo = useCallback(async () => {
    if (kjorer.current) return
    kjorer.current = true
    try {
      while (ref.current.venter.length) {
        const v = ref.current.venter[0]!
        let ok = false
        try {
          const celler = await send(v)
          ok = true
          if (celler.length) {
            setHistorie((h) => {
              const lagret: Historie = { label: v.label, celler }
              if (v.slag.type === 'ny') return { past: [...h.past, lagret].slice(-MAKS_HISTORIE), future: [] }
              if (v.slag.type === 'angre')
                return { past: h.past.filter((x) => x !== (v.slag as { historie: Historie }).historie), future: [lagret, ...h.future] }
              return { past: [...h.past, lagret], future: h.future.filter((x) => x !== (v.slag as { historie: Historie }).historie) }
            })
          }
        } catch (e) {
          const feil = e as Error
          notify(feil.message, 'error')
          const forkastet = ref.current.venter
          settVenter([])
          for (const x of forkastet.slice(1)) x.svar(false)
          v.svar(false)
          if (feil instanceof Kalenderfeil && feil.konflikt) void hent([...new Set([...v.mal.keys()].map((k) => manedFor(k.split('|')[0]!)))], true)
          // En endring som ikke kan angres lenger, står ikke igjen.
          if (v.slag.type !== 'ny') {
            const h = v.slag.historie
            setHistorie((x) => ({ past: x.past.filter((y) => y !== h), future: x.future.filter((y) => y !== h) }))
          }
          break
        }
        settVenter(ref.current.venter.slice(1))
        v.svar(ok)
      }
    } finally {
      kjorer.current = false
    }
    if (skitne.current.size) {
      const igjen = [...skitne.current]
      skitne.current.clear()
      void hent(igjen, true)
    }
  }, [send, notify, hent, settVenter])

  const legInn = useCallback(
    (label: string, mal: Map<string, CalendarEntry | undefined>, sett: Map<string, Sett>, slag: Slag): Promise<boolean> =>
      new Promise<boolean>((svar) => {
        settVenter([...ref.current.venter, { label, mal, sett, slag, svar }])
        void kjorKo()
      }),
    [kjorKo, settVenter],
  )

  /** Kan rollen gjøre overgangen? Uten `editCalendar` gjelder reglene for egne statuser. */
  const sperre = useCallback((for_: PlannerState, etter: PlannerState): string | null => {
    const { role: r, meg: m, today: t } = ref.current
    if (!can(r, 'editOwnStatus')) return 'Du kan ikke endre kalenderen.'
    if (can(r, 'editCalendar')) return null
    return ownChangeBlocker(for_, etter, m, t)
  }, [])

  const commit = useCallback(
    (label: string, next: PlannerState, base?: PlannerState): Promise<boolean> => {
      const vist = ref.current.state
      const mal = malMellom((base ?? vist).entries, next.entries)
      if (!mal.size) return Promise.resolve(true)
      const blokk = sperre(vist, base && base !== vist ? { ...next, entries: medMal(vist.entries, mal) } : next)
      if (blokk) throw new DomainError(blokk)
      // Det brukeren så: en celle som venter på en tidligere endring fra denne fanen, eller som den har
      // endret (registreringen uten revisjon fra databasen), sendes med det den endringen ga.
      const ventende = new Set(ref.current.venter.flatMap((v) => [...v.mal.keys()]))
      const fra = entryIndex((base ?? vist).entries)
      const sett = new Map<string, Sett>()
      for (const k of mal.keys()) {
        const e = fra.get(k)
        const versjon = e ? versjonAv.current.get(e) : undefined
        sett.set(k, ventende.has(k) || (e && !versjon) ? EGEN : { ...(e ? { entry: e } : {}), versjon: versjon ?? null })
      }
      return legInn(label, mal, sett, { type: 'ny' })
    },
    [sperre, legInn],
  )

  const steg = useCallback(
    (retning: 'angre' | 'gjorom') => {
      const { historie: h, state: vist } = ref.current
      const b = bekreftetFra(ref.current.maneder)
      const item = retning === 'angre' ? h.past[h.past.length - 1] : h.future[0]
      if (!item) return
      if (ref.current.venter.length) {
        notify('Vent til den forrige endringen er lagret.', 'info')
        return
      }
      const naa = entryIndex(b.entries)
      const endret = item.celler.some((c) => {
        const k = cellKey(c.personId, c.date)
        return !sammeVersjon(c.etterVersjon, b.versjoner.get(k)) || !c.etter !== !naa.get(k)
      })
      const tekst = retning === 'angre' ? 'angres' : 'gjøres om'
      if (endret) {
        notify(`«${item.label}» kan ikke ${tekst}: kalenderen er endret siden.`, 'error')
        setHistorie((x) => ({ past: x.past.filter((y) => y !== item), future: x.future.filter((y) => y !== item) }))
        return
      }
      const mal = new Map<string, CalendarEntry | undefined>(item.celler.map((c) => [cellKey(c.personId, c.date), c.for]))
      const etter = { ...vist, entries: medMal(vist.entries, mal) }
      const blokk = sperre(vist, etter)
      if (blokk) {
        notify(`«${item.label}» kan ikke ${tekst}: ${blokk}`, 'error')
        return
      }
      // Med revisjonene som nettopp er kontrollert, så en endring som kommer inn før den sendes, avvises.
      const sett = new Map<string, Sett>(
        item.celler.map((c) => {
          const k = cellKey(c.personId, c.date)
          const e = naa.get(k)
          return [k, { ...(e ? { entry: e } : {}), versjon: b.versjoner.get(k) ?? null }]
        }),
      )
      // Som andre vellykkede endringer får angre ingen melding: kalenderen viser den (personal-design.md §2).
      void legInn(item.label, mal, sett, { type: retning, historie: item })
    },
    [notify, sperre, legInn],
  )
  const undo = useCallback(() => steg('angre'), [steg])
  const redo = useCallback(() => steg('gjorom'), [steg])

  const aktiv = useMemo(() => new Map(grunnlag.medarbeidere.map((m) => [m.id, m])), [grunnlag.medarbeidere])
  const aktivPaa = useCallback(
    (personId: string, dato: IsoDate) => {
      const m = aktiv.get(personId)
      return !!m && erAktivPaa(m, dato)
    },
    [aktiv],
  )

  const verdi: Kalenderdata = {
    state,
    role,
    today,
    meg,
    fagmiljo,
    aktivPaa,
    vis,
    hentet,
    hentefeil,
    provIgjen,
    commit,
    undo,
    redo,
    undoLabel: historie.past[historie.past.length - 1]?.label ?? null,
    redoLabel: historie.future[0]?.label ?? null,
    toasts,
    notify,
    dismiss,
  }
  return <Kontekst.Provider value={verdi}>{children}</Kontekst.Provider>
}
