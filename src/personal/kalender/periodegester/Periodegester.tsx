/**
 * Musegestene for perioder i tidslinjen (#860 del C, #863, felles kontrakt
 * §4, docs/personal-design.md): dra en hel periode (C1), håndtakene for start
 * og slutt (C2) og markering av tomme celler til en ny periode (C3).
 *
 * - Bare med en presis peker (`(hover: hover) and (pointer: fine)`) og bare i
 *   medarbeiderradene (`data-periodegester`); berøring, tastatur og de andre
 *   visningene bruker boblen og flyttingen som før. Zoom og panorering i
 *   overskriftene (#859) er adskilt herfra, og en gest begynner ikke mens
 *   rammen zoomes (`data-zoomer`).
 * - Et vanlig klikk åpner fortsatt boblen: en gest begynner først når musen er
 *   flyttet forbi terskelen (`TRYKK.draTerskel`), og klikket etter en gest går
 *   ikke videre til cellen.
 * - Musepekeren viser nøyaktig det et drag fra punktet gjør (#892): den samme
 *   avgjørelsen (`treffVed`) gir både gesten ved trykket og rammens
 *   `data-periodepeker`, og den regnes ut på nytt når det under musen endres.
 * - Forhåndsvisningen er planen fra del B (`forhandsvis`), regnet på nytt bare
 *   når datoene under pekeren endres, og endrer aldri data: den løftede pillen
 *   (gjennomsiktig, over rutenettet), den stiplede opprinnelige plassen,
 *   presisjonsmarkøren ved den nye starten med de eksakte datoene, konturene
 *   rundt det som slås sammen og rundt konfliktene (også på andres rader ved
 *   overtakelse), og forklaringen når noe ikke kan gjøres.
 * - Ved slipp går operasjonen til del D (`apne`, den eneste inngangen), som
 *   lagrer direkte eller viser konsekvensene; forhåndsvisningen står til det
 *   er avgjort. Escape, et tap av fokus eller et avbrutt trykk endrer ingenting.
 * - Kanten av rammen ruller sidelengs mens det dras (`kantrulling`), og alle
 *   posisjoner måles mot cellene, så zoom, panorering og radhøyde (#859)
 *   aldri regnes inn for seg.
 *
 * Krokene for testene (personal-design.md): `data-periodehandtak`,
 * `data-periodeloft`, `data-periodeopprinnelse`, `data-periodemarkering`,
 * `data-periodedatoer` (role="status"), og på cellene
 * `data-periodesammenslaas` og `data-periodekonflikt="egen|overtas"`.
 */
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type RefObject } from 'react'
import { datospenn } from '@delt/personal/forlop'
import { PERIODESPERRE, type Periodeoperasjon, type Periodeplan } from '@delt/personal/periodeplan'
import type { IsoDate, Person, StatusDefinition } from '@delt/personal/types'
import type { Cellehandlinger } from '../cellehandlinger'
import { StatusIkon } from '../deler'
import { useKalender } from '../Kalenderdata'
import { meldPaaEscape } from '../escape'
import { KANTRULLING, kantrulling, TRYKK } from '../flytting/peker'
import { panorererNa, usePanorering } from '../panorering'
import { toneKlasse } from '../visning'
import type { Celleinfo } from '../visninger/celler'
import { dagtall, datoer, flytting, navngitteDager, handtakVed, kanter, kolonneVed, lop, markering, uendret, type Gestart, type Gestperiode } from './gest'
import './periodegester.css'

export type Periodekilde = 'dra' | 'handtak' | 'markering'

/** Inngangene fra del B og D som gestene bruker; ingen egen forretningslogikk her. */
export interface Periodeinnganger {
  /** Planen for operasjonen (B, `usePeriodeendring().forhandsvis`): synkron, endrer ingenting. */
  forhandsvis: (op: Periodeoperasjon) => Periodeplan
  /** Slippet (D, `usePeriodeflyt().apnePeriodeendring`): lagrer eller viser konsekvensene. */
  apne: (op: Periodeoperasjon, valg: { kilde: Periodekilde; anker: HTMLElement | { x: number; y: number } }) => Promise<unknown>
  /** D viser allerede en dialog; ingen ny gest begynner. */
  opptatt?: boolean
}

/** Sperrer som går over av seg selv (datoene eller serien hentes): ikke «kan ikke», bare vent. Som i periodeflyten (D). */
const FORBIGAENDE: ReadonlySet<string> = new Set([PERIODESPERRE.hentes.grunn, PERIODESPERRE.serien.grunn])

/** Den presise pekeren som gestene krever (mus, styreflate, penn med sveving). */
const FIN = '(hover: hover) and (pointer: fine)'

/** Har enheten en presis peker? Følger endringer (en mus koblet til et nettbrett). */
export function useFinPeker(): boolean {
  const [fin, settFin] = useState(() => typeof matchMedia === 'function' && matchMedia(FIN).matches)
  useEffect(() => {
    if (typeof matchMedia !== 'function') return
    const m = matchMedia(FIN)
    const endret = () => settFin(m.matches)
    m.addEventListener?.('change', endret)
    return () => m.removeEventListener?.('change', endret)
  }, [])
  return fin
}

/** Tastene som avgjør om et trykk er klikkvalget (Shift, Ctrl/Cmd, Alt) i stedet for en gest. */
type Taster = Pick<MouseEvent, 'shiftKey' | 'ctrlKey' | 'metaKey' | 'altKey'>

/** Et rektangel i rammens innhold (rullet med), i px. */
interface Boks {
  x: number
  y: number
  b: number
  h: number
}

/** Forløpet fra del A (med serien og unntakene), og blokken i en periode som gjentas når den er kjent. */
type Forlopet = NonNullable<ReturnType<Cellehandlinger['forlop']>> & { blokk?: IsoDate }

/** Cellen et element står i: medarbeideren, datoen og knappen, bare i radene med gestene. */
function cellenVed(el: EventTarget | null): { person: string; dag: IsoDate; knapp: HTMLElement } | null {
  if (!(el instanceof Element) || !el.closest('tr[data-periodegester]')) return null
  const knapp = el.closest<HTMLElement>('button[data-mal-person][data-mal-dato]')
  return knapp ? { person: knapp.dataset.malPerson!, dag: knapp.dataset.malDato!, knapp } : null
}

/** Pillen gestene viser: perioden, statusen og radens plassering. */
interface Grepet {
  periode: Gestperiode
  def: StatusDefinition
  /** Dagen pekeren grep (C1). */
  grep: IsoDate
}

/** Det som vises mens en gest pågår eller venter på D. */
interface Forhandsvisning {
  art: Gestart
  person: string
  rad: { y: number; h: number }
  /** Datolappen står over raden, eller under den når de faste overskriftene ville dekket den. */
  side: 'over' | 'under'
  /** Den synlige delen av rammen vannrett (innhold, px), til navnekolonnen: datolappen holdes innenfor. */
  synlig: { venstre: number; hoyre: number }
  /** Pillen før endringen (stiplet), ikke ved markering. */
  opprinnelse?: Boks
  /** Den nye plasseringen: den løftede pillen, eller markeringen. */
  ny?: Boks
  /** Den nye plasseringen begynner før eller fortsetter etter det som vises (ingen avrunding der). */
  forut?: boolean
  videre?: boolean
  /** Presisjonsmarkøren: x der den nye starten (eller kanten som dras) står. */
  markor?: number
  def?: StatusDefinition
  datoer: string
  dager: number
  merknader: string[]
  sperret?: string
  konturer: { art: 'sammenslaas' | 'konflikt' | 'overtas'; boks: Boks }[]
  venter?: boolean
}

/** Vakten etter slippet: så ofte (ms) og så mange ganger på rad periodeflyten kan stå ledig før forhåndsvisningen fjernes. */
const VAKT_MS = 400
const VAKT_RUNDER = 3

/** Dekningen pillen beholder over en dag med en annen egen status: det som står der, skal kunne leses. */
const VINDU = 'rgb(0 0 0 / 0.18)'

/**
 * Vinduene i den løftede pillen: over konfliktene i egen rad slippes fyllet og
 * uskarpheten nesten helt, så statusen under kan leses mens det dras (C1).
 * En maske på innholdet, i px fra innholdets venstre kant.
 */
function vinduer(vis: Forhandsvisning): React.CSSProperties | undefined {
  const ny = vis.ny
  if (!ny) return undefined
  const innrykk = vis.forut ? 0 : 2
  const hull = vis.konturer
    .filter((k) => k.art === 'konflikt')
    .map((k) => [k.boks.x - ny.x - innrykk, k.boks.x + k.boks.b - ny.x - innrykk] as const)
    .filter(([a, b]) => b > 0 && a < ny.b)
    .sort((a, b) => a[0] - b[0])
  if (!hull.length) return undefined
  const stopp = hull.flatMap(([a, b]) => [`#000 ${a}px`, `${VINDU} ${a}px`, `${VINDU} ${b}px`, `#000 ${b}px`])
  const maske = `linear-gradient(to right, #000 0, ${stopp.join(', ')}, #000 100%)`
  return { maskImage: maske, WebkitMaskImage: maske }
}

/** Hovet: håndtakene på den logiske perioden under pekeren. */
interface Hover {
  person: string
  fra: IsoDate
  til?: IsoDate
  boks: Boks
  start: boolean
  slutt: boolean
  /** Fragmentene mellom unntakene i en serieperiode, fremhevet samlet (tomt uten unntak). */
  fragmenter: Boks[]
}

export function Periodegester({
  ramme,
  dager,
  ctx,
  celle,
  innganger,
}: {
  ramme: RefObject<HTMLDivElement | null>
  dager: readonly IsoDate[]
  ctx: Cellehandlinger
  celle: (p: Person, d: IsoDate) => Celleinfo
  innganger: Periodeinnganger
}) {
  const { today } = useKalender()
  const [vis, settVis] = useState<Forhandsvisning | null>(null)
  const [hover, settHover] = useState<Hover | null>(null)
  /** Hovet slik lytterne ser det, så samme periode ikke tegnes på nytt ved hver bevegelse. */
  const hovret = useRef<Hover | null>(null)
  /** Regner ut pekeren og hovet på nytt der musen står (satt av lytterne). */
  const oppfrisk = useRef<() => void>(undefined)
  const indeks = useMemo(() => new Map(dager.map((d, i) => [d, i])), [dager])

  // Det gjeldende, for lytterne.
  const live = useRef({ dager, indeks, ctx, celle, innganger, today })
  live.current = { dager, indeks, ctx, celle, innganger, today }

  /** Cellen (td) for en medarbeider og dato, i rammen. */
  const td = useCallback(
    (person: string, dag: IsoDate) =>
      [...(ramme.current?.querySelectorAll<HTMLElement>(`tr[data-periodegester] button[data-mal-dato="${dag}"]`) ?? [])].find((b) => b.dataset.malPerson === person)?.parentElement ?? null,
    [ramme],
  )

  /** Et element i rammens innhold (rullet med). */
  const iRammen = useCallback(
    (r: DOMRect): Boks => {
      const f = ramme.current!
      const rr = f.getBoundingClientRect()
      return { x: r.left - rr.left - f.clientLeft + f.scrollLeft, y: r.top - rr.top - f.clientTop + f.scrollTop, b: r.width, h: r.height }
    },
    [ramme],
  )

  /**
   * Boksen fra den første viste dagen ≥ `fra` til den siste ≤ `til` i raden,
   * eller `null` når ingen av dagene vises.
   */
  const spenn = useCallback(
    (person: string, fra: IsoDate, til: IsoDate | undefined): Boks | null => {
      const { dager: ds } = live.current
      const i = ds.findIndex((d) => d >= fra)
      let j = ds.length - 1
      if (til) while (j >= 0 && ds[j]! > til) j--
      if (i < 0 || j < i) return null
      const a = td(person, ds[i]!)
      const z = td(person, ds[j]!)
      if (!a || !z) return null
      const ba = iRammen(a.getBoundingClientRect())
      const bz = iRammen(z.getBoundingClientRect())
      return { x: ba.x, y: ba.y, b: bz.x + bz.b - ba.x, h: ba.h }
    },
    [td, iRammen],
  )

  /** Perioden og statusen i cellen, når den kan endres med gestene. */
  /**
   * Håndtakene en periode har i det som vises: starten når den står her, og
   * slutten bare når perioden har en (ubestemt tid har ingen sluttkant).
   */
  const handtakene = useCallback((p: Gestperiode) => {
    const ds = live.current.dager
    return { start: p.fra >= ds[0]!, slutt: !!p.til && p.til <= ds[ds.length - 1]! }
  }, [])

  /** Navnet på statusen som står i cellen fra før (det brukeren ser), ellers statusens nøkkel. */
  const statusnavn = useCallback((person: string, dag: IsoDate, reserve: string): string => {
    const { ctx: c, celle: cl } = live.current
    const p = c.folk.find((x) => x.id === person)
    const info = p ? cl(p, dag) : null
    return info?.type === 'status' ? info.def.name : reserve
  }, [])

  const perioden = useCallback((person: string, dag: IsoDate): Grepet | null => {
    const { ctx: c, celle: cl } = live.current
    const p = c.folk.find((x) => x.id === person)
    if (!p) return null
    const info = cl(p, dag)
    if (info.type !== 'status' || !info.endres) return null
    const f = c.forlop(person, dag) as Forlopet | undefined
    const serie = f?.serie ?? info.entry.series
    const periode: Gestperiode = {
      medarbeider: person,
      status: info.entry.statusId,
      fra: f?.fra ?? dag,
      ...(f?.apen ? {} : { til: f?.til ?? dag }),
      ...(serie ? { serie } : {}),
      ...(f?.blokk ? { blokk: f.blokk } : {}),
    }
    return { periode, def: info.def, grep: dag }
  }, [])

  // --- Merkingen av cellene (testkrokene og konturene) -----------------------------------------
  const merket = useRef<HTMLElement[]>([])
  const fjernMerking = useCallback(() => {
    for (const el of merket.current) {
      el.removeAttribute('data-periodesammenslaas')
      el.removeAttribute('data-periodekonflikt')
    }
    merket.current = []
  }, [])

  /** Konturene og cellemerkingen for planen: én kontur per sammenhengende løp i en rad. */
  const merk = useCallback(
    (plan: Periodeplan | null, egen: string): Forhandsvisning['konturer'] => {
      fjernMerking()
      if (!plan) return []
      const { indeks: ix } = live.current
      const grupper = new Map<string, { art: 'sammenslaas' | 'konflikt' | 'overtas'; person: string; dager: IsoDate[] }>()
      const legg = (art: 'sammenslaas' | 'konflikt' | 'overtas', person: string, ds: IsoDate[]) => {
        const k = `${art}|${person}`
        const g = grupper.get(k) ?? { art, person, dager: [] }
        g.dager.push(...ds)
        grupper.set(k, g)
      }
      for (const s of plan.sammenslaas) legg('sammenslaas', s.medarbeider, datoer(s.fra, s.til ?? s.fra))
      legg('konflikt', egen, [...plan.andre.map((a) => a.dato), ...plan.tidskonflikter.map((t) => t.dato), ...plan.merknadskonflikter.map((m) => m.dato)])
      for (const o of plan.overtakelser) legg('overtas', o.fra, [o.dato])
      const ut: Forhandsvisning['konturer'] = []
      for (const g of grupper.values()) {
        const kol: number[] = []
        for (const d of g.dager) {
          const i = ix.get(d)
          if (i === undefined) continue
          kol.push(i)
          const el = td(g.person, d)
          if (!el) continue
          if (g.art === 'sammenslaas') el.setAttribute('data-periodesammenslaas', '')
          else el.setAttribute('data-periodekonflikt', g.art === 'overtas' ? 'overtas' : 'egen')
          merket.current.push(el)
        }
        for (const l of lop(kol)) {
          const ds = live.current.dager
          const boks = spenn(g.person, ds[l.fra]!, ds[l.til]!)
          if (boks) ut.push({ art: g.art, boks })
        }
      }
      return ut
    },
    [fjernMerking, td, spenn],
  )

  // --- Gestene --------------------------------------------------------------------------------
  useEffect(() => {
    const f = ramme.current
    if (!f) return
    type Trykk = { art: Gestart; person: string; start: { x: number; y: number }; id: number; grepet?: Grepet; dag: IsoDate }
    let trykk: Trykk | null = null
    let aktiv: (Trykk & { kanter: number[]; op: Periodeoperasjon | null; nokkel: string; sisteX: number; rad: { y: number; h: number } }) | null = null
    let rulling = 0
    let hindreKlikk = 0
    /** Gesten ble avbrutt med Escape mens knappen var nede: klikket når den slippes, åpner ingenting. */
    let etterEscape = false
    let venter = false
    /** Vakten etter et slipp som venter på periodeflyten (se `VAKT_MS`). */
    let vakt: ReturnType<typeof setInterval> | undefined

    const hode = () => [...f.querySelectorAll<HTMLElement>('[data-dato-hode]')]
    /** Kolonnenes venstre kanter i rammens innhold, og den siste høyre kanten. */
    const malKanter = (): number[] => {
      const h = hode()
      if (!h.length) return []
      const bokser = h.map((el) => iRammen(el.getBoundingClientRect()))
      return [...bokser.map((b) => b.x), bokser[bokser.length - 1]!.x + bokser[bokser.length - 1]!.b]
    }
    const innholdX = (clientX: number) => clientX - f.getBoundingClientRect().left - f.clientLeft + f.scrollLeft

    const rydd = (behold = false) => {
      trykk = null
      aktiv = null
      clearInterval(rulling)
      rulling = 0
      document.documentElement.removeAttribute('data-periodegest')
      document.documentElement.removeAttribute('data-drar')
      if (!behold) {
        fjernMerking()
        settVis(null)
        oppfrisk.current?.()
      }
    }

    /** Regner ut operasjonen og forhåndsvisningen for pekeren; bare når datoen under den endres. */
    const oppdater = (clientX: number) => {
      if (!aktiv) return
      aktiv.sisteX = clientX
      const { dager: ds, today: t, innganger: inn } = live.current
      const kol = kolonneVed(innholdX(clientX), aktiv.kanter)
      const mal = ds[kol]
      if (!mal) return
      const nokkel = `${aktiv.art}|${mal}`
      if (nokkel === aktiv.nokkel) return
      aktiv.nokkel = nokkel
      const g = aktiv.grepet
      let op: Periodeoperasjon | null = null
      if (aktiv.art === 'markering') op = markering(aktiv.person, aktiv.dag, mal)
      else if (g && aktiv.art === 'flytt' && g.periode.til) op = flytting({ ...g.periode, til: g.periode.til }, g.grep, mal, live.current.ctx.vises)
      else if (g && (aktiv.art === 'start' || aktiv.art === 'slutt')) op = kanter(g.periode, aktiv.art, mal)
      aktiv.op = op
      if (!op) return
      const rad = aktiv.rad
      const hodet = f.querySelector('thead')?.getBoundingClientRect().height ?? 0
      const side = rad.y - f.scrollTop - hodet > 52 ? 'over' : 'under'
      const synlig = { venstre: f.scrollLeft + (Number(f.dataset.rull) || 0), hoyre: f.scrollLeft + f.clientWidth }
      if (op.art === 'sett') {
        const ny = spenn(aktiv.person, op.fra, op.til)
        const n = datoer(op.fra, op.til!).length
        merk(null, aktiv.person)
        settVis({ art: 'markering', person: aktiv.person, rad, side, synlig, ny: ny ?? undefined, datoer: datospenn(op.fra, op.til!, t), dager: n, merknader: [], konturer: [] })
        return
      }
      let plan: Periodeplan | null = null
      let feil: string | undefined
      try {
        plan = inn.forhandsvis(op)
      } catch (e) {
        feil = e instanceof Error ? e.message : String(e)
      }
      const p = g!.periode
      const fra = plan?.resultat.fra ?? (op.art === 'flytt' ? op.nyFra : op.fra)
      const til = plan ? plan.resultat.til : op.art === 'kanter' ? op.til : undefined
      const ny = spenn(aktiv.person, fra, til)
      const opprinnelse = spenn(aktiv.person, p.fra, p.til)
      const merknader: string[] = []
      const egen = aktiv.person
      const spennTekst = (a: IsoDate, b: IsoDate) => datospenn(a, b, t)
      if (plan?.sammenslaas.length) {
        // Hele den sammenslåtte perioden, ikke bare den delen som dras.
        const fraS = plan.sammenslaas.reduce((m, s) => (s.fra < m ? s.fra : m), fra)
        const tilS = plan.sammenslaas.some((s) => !s.til) || !til ? undefined : plan.sammenslaas.reduce((m, s) => (s.til! > m ? s.til! : m), til)
        merknader.push(`Slås sammen til ${tilS ? spennTekst(fraS, tilS) : `en periode fra ${spennTekst(fraS, fraS)}`}`)
      }
      if (plan?.andre.length) merknader.push(`Fra før: ${navngitteDager(plan.andre.map((a) => ({ dato: a.dato, navn: statusnavn(egen, a.dato, a.status) })), spennTekst)}`)
      if (plan?.tidskonflikter.length) merknader.push(`Annet klokkeslett: ${navngitteDager(plan.tidskonflikter.map((k) => ({ dato: k.dato, navn: g!.def.name })), spennTekst)}`)
      if (plan?.merknadskonflikter.length) merknader.push(`Annen merknad: ${navngitteDager(plan.merknadskonflikter.map((k) => ({ dato: k.dato, navn: g!.def.name })), spennTekst)}`)
      if (plan?.overtakelser.length) merknader.push(`Overtar ${plan.overtakelser.length} ${plan.overtakelser.length === 1 ? 'vakt' : 'vakter'}`)
      if (plan?.udekket.length) merknader.push(`${plan.udekket.length} ${plan.udekket.length === 1 ? 'plass blir' : 'plasser blir'} udekket`)
      const sperre = plan?.sperret.find((x) => !FORBIGAENDE.has(x.grunn))
      const sperret = feil ?? (sperre ? `${sperre.grunn} ${sperre.hva}`.trim() : undefined)
      const kant = aktiv.art === 'slutt' ? (ny ? ny.x + ny.b : undefined) : ny?.x
      settVis({
        art: aktiv.art,
        person: aktiv.person,
        rad,
        side,
        synlig,
        ...(opprinnelse ? { opprinnelse } : {}),
        ...(ny ? { ny } : {}),
        ...(fra < ds[0]! ? { forut: true } : {}),
        ...(!til || til > ds[ds.length - 1]! ? { videre: true } : {}),
        ...(kant !== undefined ? { markor: kant } : {}),
        def: g!.def,
        datoer: til ? datospenn(fra, til, t) : `Fra ${datospenn(fra, fra, t)}, på ubestemt tid`,
        dager: til ? (plan?.resultat.dager ?? datoer(fra, til).length) : 0,
        merknader,
        ...(sperret ? { sperret } : {}),
        konturer: merk(plan, aktiv.person),
      })
    }

    const rull = () => {
      if (!aktiv) return
      const rr = f.getBoundingClientRect()
      const y = Math.min(Math.max(rr.top + 1, aktiv.start.y), rr.bottom - 1)
      const { dx } = kantrulling({ x: aktiv.sisteX, y }, rr, { venstre: Number(f.dataset.rull) || 0 })
      if (!dx) return
      const fx = f.scrollLeft
      f.scrollLeft += dx
      if (f.scrollLeft !== fx) {
        aktiv.nokkel = ''
        oppdater(aktiv.sisteX)
      }
    }

    const begynn = () => {
      if (!trykk) return
      const t = trykk
      const celleEl = td(t.person, t.dag)
      const radBoks = celleEl ? iRammen(celleEl.getBoundingClientRect()) : { y: 0, h: 0 }
      aktiv = { ...t, kanter: malKanter(), op: null, nokkel: '', sisteX: t.start.x, rad: { y: radBoks.y, h: radBoks.h } }
      trykk = null
      hovret.current = null
      settHover(null)
      document.documentElement.setAttribute('data-periodegest', t.art)
      // Som flyttingen: forklaringene og plussknappene står ikke i veien mens det dras.
      document.documentElement.setAttribute('data-drar', '')
      oppdater(t.start.x)
      rulling = window.setInterval(rull, KANTRULLING.intervallMs)
    }

    /**
     * Kan en gest begynne nå? Ikke med en tast holdt nede (klikkvalget), med håndverktøyet (mellomrom, #899),
     * i flervalg («Velg flere»), mens D viser en dialog, mens rammen zoomes, mens noe annet dras, eller mens et
     * slipp venter.
     */
    const ledig = (taster: Taster): boolean =>
      !(taster.shiftKey || taster.ctrlKey || taster.metaKey || taster.altKey) &&
      !panorererNa() &&
      !aktiv &&
      !venter &&
      !live.current.innganger.opptatt &&
      !live.current.ctx.flervalg &&
      !f.hasAttribute('data-zoomer') &&
      !document.documentElement.hasAttribute('data-drar')

    /**
     * Hvilken gest et trykk i punktet begynner, eller `null` (vanlig klikk, eller ingenting å dra).
     * Den eneste avgjørelsen: både trykket og pekeren (`visPeker`) bruker den, så pekeren viser
     * nøyaktig det et drag derfra gjør (#892).
     */
    const treffVed = (mal: EventTarget | null, clientX: number, taster: Taster): Omit<Trykk, 'start' | 'id'> | null => {
      if (!ledig(taster)) return null
      const { ctx: k, celle: cl } = live.current
      const c = cellenVed(mal)
      if (!c) return null
      const grepet = perioden(c.person, c.dag)
      if (grepet) {
        const p = grepet.periode
        const boks = spenn(c.person, p.fra, p.til)
        const kantTreff = boks ? handtakVed(innholdX(clientX), { venstre: boks.x, hoyre: boks.x + boks.b }, handtakene(p)) : null
        const art: Gestart | null = kantTreff ?? (p.til ? 'flytt' : null)
        return art ? { art, person: c.person, dag: c.dag, grepet } : null
      }
      const person = k.folk.find((x) => x.id === c.person)
      if (!person || k.bareLese(c.person)) return null
      const info = cl(person, c.dag)
      return info.type === 'tilstede' || info.type === 'fri' ? { art: 'markering', person: c.person, dag: c.dag } : null
    }
    const gestVed = (e: PointerEvent): Trykk | null => {
      const t = treffVed(e.target, e.clientX, e)
      return t ? { ...t, start: { x: e.clientX, y: e.clientY }, id: e.pointerId } : null
    }

    const ned = (e: PointerEvent) => {
      etterEscape = false
      if (e.button !== 0 || e.pointerType === 'touch') return
      trykk = gestVed(e)
    }
    const beveg = (e: PointerEvent) => {
      if (trykk && e.pointerId === trykk.id) {
        if (Math.hypot(e.clientX - trykk.start.x, e.clientY - trykk.start.y) < TRYKK.draTerskel) return
        begynn()
      }
      if (!aktiv) return
      e.preventDefault()
      oppdater(e.clientX)
    }
    const opp = (e: PointerEvent) => {
      if (etterEscape) {
        etterEscape = false
        hindreKlikk = performance.now() + 400
      }
      if (trykk) {
        // Et klikk uten gest: går videre til cellen, som åpner boblen.
        trykk = null
        return
      }
      if (!aktiv || e.pointerId !== aktiv.id) return
      hindreKlikk = performance.now() + 400
      const a = aktiv
      const op = a.op
      if (!op || uendret(op)) {
        rydd()
        return
      }
      // Ankeret: cellen der musen slippes ved markering, ellers cellen ved den nye starten.
      const ankerdag = op.art === 'flytt' ? op.nyFra : op.art === 'kanter' ? op.fra : live.current.dager[kolonneVed(innholdX(e.clientX), a.kanter)]
      const anker = (ankerdag && td(a.person, ankerdag)) || { x: e.clientX, y: e.clientY }
      const kilde: Periodekilde = op.art === 'sett' ? 'markering' : op.art === 'flytt' ? 'dra' : 'handtak'
      // Forhåndsvisningen og den stiplede opprinnelsen står til D har lagret eller brukeren har avbrutt.
      rydd(true)
      venter = true
      settVis((v) => (v ? { ...v, venter: true } : v))
      let ferdig = false
      let ledig = 0
      const avslutt = () => {
        if (ferdig) return
        ferdig = true
        clearInterval(vakt)
        vakt = undefined
        venter = false
        fjernMerking()
        settVis(null)
        oppfrisk.current?.()
      }
      // Vakten: står periodeflyten uten dialog og uten lagring mens løftet ikke er avgjort,
      // fjernes forhåndsvisningen likevel; gestene skal aldri bli hengende etter et slipp.
      clearInterval(vakt)
      vakt = setInterval(() => {
        const opptatt = live.current.innganger.opptatt
        if (opptatt === undefined) return
        ledig = opptatt ? 0 : ledig + 1
        if (ledig >= VAKT_RUNDER) avslutt()
      }, VAKT_MS)
      // En feil i periodeflyten, også en som kastes med en gang, avslutter som et avbrudd.
      void new Promise((ok) => ok(live.current.innganger.apne(op, { kilde, anker })))
        .catch(() => undefined)
        .finally(avslutt)
    }
    const avbryt = () => {
      if (aktiv || trykk) rydd()
    }
    /** En tast som trykkes ned eller slippes, endrer hva et trykk her gjør (klikkvalget med Shift/Ctrl). */
    const tasteskifte = (e: KeyboardEvent) => {
      if (!['Shift', 'Control', 'Meta', 'Alt'].includes(e.key)) return
      husk(e)
      oppfrisk.current?.()
    }
    // Escape avbryter gesten før alt annet (`escape.ts`, nivået `drag`).
    const avmeld = meldPaaEscape('drag', () => {
      if (!aktiv && !trykk) return false
      rydd()
      etterEscape = true
    })
    const klikk = (e: MouseEvent) => {
      if (performance.now() < hindreKlikk) {
        e.preventDefault()
        e.stopPropagation()
        hindreKlikk = 0
      }
    }

    /** Siste kjente posisjon for musen over rammen, så pekeren kan regnes ut på nytt uten en bevegelse. */
    let sist: { x: number; y: number } | null = null
    /** Tastene som holdes nede, fra siste peker- eller tastehendelse. */
    let taster: Taster = { shiftKey: false, ctrlKey: false, metaKey: false, altKey: false }
    const husk = (e: Taster) => (taster = { shiftKey: e.shiftKey, ctrlKey: e.ctrlKey, metaKey: e.metaKey, altKey: e.altKey })
    const glem = () => {
      delete f.dataset.periodepeker
      hovret.current = null
      settHover(null)
    }

    /**
     * Pekerens form (`data-periodepeker` = gesten, se `treffVed`) og håndtakene på perioden under
     * pekeren. Perioden på ubestemt tid får håndtakene selv om midten ikke kan dras.
     */
    const visPeker = (mal: EventTarget | null, clientX: number) => {
      // Uten gester nå (flervalg, en dialog …) står verken peker eller håndtak: et drag gjør ingenting.
      if (!ledig(taster)) return glem()
      const t = treffVed(mal, clientX, taster)
      if (t) f.dataset.periodepeker = t.art
      else delete f.dataset.periodepeker
      const c = cellenVed(mal)
      const g = c ? (t?.grepet ?? perioden(c.person, c.dag)) : null
      const p = g?.periode
      const boks = c && p ? spenn(c.person, p.fra, p.til) : null
      if (!c || !p || !boks) {
        hovret.current = null
        settHover(null)
        return
      }
      if (hovret.current?.person === c.person && hovret.current.fra === p.fra && hovret.current.til === p.til && hovret.current.boks.x === boks.x && hovret.current.boks.b === boks.b && hovret.current.boks.y === boks.y) return
      const { dager: ds } = live.current
      const forlop = live.current.ctx.forlop(c.person, c.dag) as Forlopet | undefined
      const unntak = new Set(forlop?.unntak ?? [])
      const fragmenter: Boks[] = []
      if (unntak.size) {
        const kol = ds.flatMap((d, i) => (d >= p.fra && (!p.til || d <= p.til) && !unntak.has(d) ? [i] : []))
        for (const l of lop(kol)) {
          const b = spenn(c.person, ds[l.fra]!, ds[l.til]!)
          if (b) fragmenter.push(b)
        }
      }
      hovret.current = { person: c.person, fra: p.fra, til: p.til, boks, ...handtakene(p), fragmenter }
      settHover(hovret.current)
    }
    /** Pekeren der musen står nå: etter en gest, et slipp eller en ny tegning endres det under den uten en bevegelse. */
    oppfrisk.current = () => {
      if (aktiv || trykk || venter || !sist) return
      const el = typeof document.elementFromPoint === 'function' ? document.elementFromPoint(sist.x, sist.y) : null
      if (el && f.contains(el)) visPeker(el, sist.x)
      else glem()
    }

    const sveve = (e: PointerEvent) => {
      if (e.pointerType === 'touch') return
      sist = { x: e.clientX, y: e.clientY }
      husk(e)
      if (aktiv || trykk || venter) return
      visPeker(e.target, e.clientX)
    }
    const ut = () => {
      sist = null
      if (aktiv) return
      glem()
    }

    f.addEventListener('pointerdown', ned)
    f.addEventListener('pointermove', sveve)
    f.addEventListener('pointerleave', ut)
    window.addEventListener('pointermove', beveg, { passive: false })
    window.addEventListener('pointerup', opp)
    window.addEventListener('pointercancel', avbryt)
    window.addEventListener('blur', avbryt)
    window.addEventListener('keydown', tasteskifte)
    window.addEventListener('keyup', tasteskifte)
    window.addEventListener('click', klikk, true)
    return () => {
      clearInterval(vakt)
      oppfrisk.current = undefined
      rydd()
      delete f.dataset.periodepeker
      f.removeEventListener('pointerdown', ned)
      f.removeEventListener('pointermove', sveve)
      f.removeEventListener('pointerleave', ut)
      window.removeEventListener('pointermove', beveg)
      window.removeEventListener('pointerup', opp)
      window.removeEventListener('pointercancel', avbryt)
      window.removeEventListener('blur', avbryt)
      avmeld()
      window.removeEventListener('keydown', tasteskifte)
      window.removeEventListener('keyup', tasteskifte)
      window.removeEventListener('click', klikk, true)
    }
  }, [ramme, td, iRammen, spenn, perioden, merk, fjernMerking])

  // Hovet hører til tegningen det ble målt i: en ny tegning (ny dag, zoom) måler det på nytt der musen står.
  useEffect(() => {
    hovret.current = null
    settHover(null)
    oppfrisk.current?.()
  }, [dager])
  // Nye data (en lagring, en annens endring), «Velg flere» av eller på, en dialog fra D som åpnes eller lukkes,
  // eller håndverktøyet (mellomrom) på eller av: pekeren viser det et drag gjør nå, ikke det det gjorde før.
  const panorerer = usePanorering()
  useEffect(() => oppfrisk.current?.(), [ctx, celle, innganger.opptatt, panorerer])

  return (
    <div className="periodegester" aria-hidden={vis ? undefined : true}>
      {hover && !vis ? <Handtak hover={hover} /> : null}
      {vis ? <Lag vis={vis} /> : null}
    </div>
  )
}

const plass = (b: Pick<Boks, 'x' | 'y' | 'b' | 'h'>): React.CSSProperties => ({ transform: `translate(${b.x}px, ${b.y}px)`, width: b.b, height: b.h })

/** Håndtakene ved de faktiske ytterkantene av den logiske perioden (C2). */
function Handtak({ hover }: { hover: Hover }) {
  const { boks } = hover
  return (
    <>
      {hover.fragmenter.map((b, i) => (
        <div key={i} className="periodefragment" data-periodefragment="" style={plass(b)} />
      ))}
      <div className="periodehandtak" style={plass(boks)}>
        {hover.start ? <span className="periodehandtak__kant" data-periodehandtak="start" /> : null}
        {hover.slutt ? <span className="periodehandtak__kant" data-periodehandtak="slutt" /> : null}
      </div>
    </>
  )
}

/** Forhåndsvisningen: opprinnelsen, den nye plasseringen, konturene, markøren og datoene. */
function Lag({ vis }: { vis: Forhandsvisning }) {
  const markering = vis.art === 'markering'
  const flagg = vis.markor ?? vis.ny?.x ?? 0
  const lapp = useRef<HTMLDivElement>(null)
  // Datolappen henger på markøren mot høyre, eller mot venstre når den ellers ville gått ut av det synlige.
  useLayoutEffect(() => {
    const el = lapp.current
    if (!el) return
    const b = el.offsetWidth
    const venstre = flagg + b > vis.synlig.hoyre - 4 && flagg - b >= vis.synlig.venstre
    el.dataset.retning = venstre ? 'venstre' : 'hoyre'
    const x = venstre ? flagg - b : Math.max(vis.synlig.venstre + 2, Math.min(flagg, vis.synlig.hoyre - b - 4))
    el.style.transform = `translate(${x}px, ${vis.rad.y}px)`
  })
  return (
    <>
      {vis.opprinnelse ? <div className="periodeopprinnelse" data-periodeopprinnelse="" style={plass(vis.opprinnelse)} /> : null}
      {vis.ny && markering ? <div className="periodemarkering" data-periodemarkering="" style={plass(vis.ny)} /> : null}
      {vis.ny && !markering && vis.def ? (
        <div
          className={`periodeloft ${toneKlasse(vis.def)}`}
          data-periodeloft=""
          data-forut={vis.forut ? '' : undefined}
          data-videre={vis.videre ? '' : undefined}
          data-sperret={vis.sperret ? '' : undefined} style={plass(vis.ny)}>
          <span className="periodeloft__innhold" style={vinduer(vis)}>
            <StatusIkon def={vis.def} />
            <span className="periodeloft__navn">{vis.def.name}</span>
          </span>
        </div>
      ) : null}
      {vis.konturer.map((k, i) => (
        <div key={i} className="periodekontur" data-art={k.art} style={plass(k.boks)}>
          {k.art !== 'sammenslaas' ? <span className="periodekontur__tegn" aria-hidden="true" /> : null}
        </div>
      ))}
      {vis.markor !== undefined ? <div className="periodemarkor" style={{ transform: `translate(${vis.markor}px, ${vis.rad.y}px)`, height: vis.rad.h }} /> : null}
      <div
        ref={lapp}
        className="periodedatoer"
        role="status"
        data-periodedatoer=""
        data-side={vis.side}
        data-sperret={vis.sperret ? '' : undefined}
        style={{ '--radhoyde': `${vis.rad.h}px` } as React.CSSProperties}
      >
        <span className="periodedatoer__datoer">
          {markering ? 'Ny periode ' : ''}
          {vis.datoer}
          {vis.dager ? <span className="periodedatoer__antall">{dagtall(vis.dager)}</span> : null}
        </span>
        {vis.sperret ? <span className="periodedatoer__sperret">{vis.sperret}</span> : null}
        {!vis.sperret && vis.merknader.length ? <span className="periodedatoer__merknad">{vis.merknader.join('. ')}</span> : null}
      </div>
    </>
  )
}
