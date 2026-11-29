/**
 * Byggeklossene i dag, uke, måned og helår: hva en celle (medarbeider og
 * dato) inneholder, statusmerket, dekningsprikkene, piltastene og det en
 * celle trenger for boblen, flervalget og flyttingen. Visningene bruker bare
 * disse, så en celle ser og oppfører seg likt overalt.
 *
 * Kontrakten med flyttingen (`flytting/`) er bare disse attributtene; ingen
 * av dem kjenner hverandre ellers:
 *
 * - `data-flytt="<entry-id>"`: en status som kan dras (statusmerket,
 *   månedskortet). Bare når den innloggede kan flytte den: vaktplanansvarlig,
 *   eller en egen status uten sperre (`useRett().sperre`) og uten lås.
 * - `data-flytt-tom="<personId>|<dato>"`: «Til stede», en tom celle som kan
 *   dras. Virtuell, ingen status lagres. Bare for vaktplanansvarlige, på dager
 *   medarbeideren er aktiv og `presenceDraggable` sier ja.
 * - `data-mal-dato="<dato>"` og `data-mal-person="<personId>"`: et slippmål.
 *   Med person er det cellen eller månedskortet til personen den dagen (et
 *   slipp rett på en annens status er et bytteforsøk). Med bare dato (dagen i
 *   måneden) flyttes personen med statusen til datoen.
 * - `data-rad` og `data-kol`: plassen i rutenettet, for piltastene.
 * - `aria-selected` i flervalg, `aria-current="date"` på i dag,
 *   `data-idag-fokus` på det I dag fokuserer, og `data-rull="<px>"` på en
 *   ramme som ruller vannrett, med bredden til den faste navnekolonnen.
 *
 * Flyttingen setter selv `data-slippmal` på målet og `data-flyttes` på kilden.
 */
import { useCallback, useLayoutEffect, useMemo, useRef } from 'react'
import { presenceDraggable } from '@delt/personal/move'
import { entryIndex, cellKey, rulesForDate, statusIndex } from '@delt/personal/rules'
import type { CalendarEntry, IsoDate, Person, RuleSet, StatusDefinition } from '@delt/personal/types'
import { klikkvalg, type Cellehandlinger } from '../cellehandlinger'
import { KIkon, StatusIkon } from '../deler'
import { useKalender } from '../Kalenderdata'
import { useRett } from '../rett'
import { dato, detaljtekst, erArbeidsdag, forsteAktiveDag, fridag, toneKlasse, udekketTekst, utenforTekst, type Dekning } from '../visning'
import './visninger.css'

// --- Hva cellen inneholder ------------------------------------------------------------------

/** En celle (medarbeider og dato), slik alle visningene viser den. `tekst` er det skjermlesere og forklaringen sier. */
export type Celleinfo = { arbeidsdag: boolean; tekst: string } & (
  | { type: 'status'; entry: CalendarEntry; def: StatusDefinition; detalj?: string; endres: boolean }
  | { type: 'utenfor' }
  | { type: 'fri' }
  /** `flyttTom`: verdien til `data-flytt-tom` når Til stede kan dras herfra. */
  | { type: 'tilstede'; flyttTom?: string }
)

export type Statuscelle = Extract<Celleinfo, { type: 'status' }>

/** Forklaringen til en status: navnet, tid og merknad, og lås. */
export const statustekst = (def: StatusDefinition, entry: CalendarEntry): string =>
  [def.name, detaljtekst(entry), entry.locked ? 'låst' : null].filter(Boolean).join(', ')

/**
 * Kan den innloggede endre (flytte, slette) registreringen her?
 * Vaktplanansvarlige alt; ellers en egen status uten lås og uten sperre
 * (A-NY-17, A-NY-18). Lagringen kontrollerer det samme en gang til.
 */
export function useKanEndre(planlegger: boolean): (e: CalendarEntry) => boolean {
  const { sperre } = useRett()
  return useCallback((e: CalendarEntry) => planlegger || (!e.locked && !sperre(e.personId, e.date)), [planlegger, sperre])
}

/**
 * Celleinnholdet for perioden `fra`–`til` (det visningen viser). Regnes ut
 * per celle når den tegnes; regelsettet per dag og første aktive dag per
 * medarbeider huskes, så helåret ikke regner det samme om og om igjen.
 */
export function useCeller(ctx: Cellehandlinger, fra: IsoDate, til: IsoDate): (person: Person, dag: IsoDate) => Celleinfo {
  const { state, today } = useKalender()
  const { aktivPaa, planlegger } = ctx
  const kanEndre = useKanEndre(planlegger)
  return useMemo(() => {
    const idx = entryIndex(state.entries)
    const regler = new Map<IsoDate, RuleSet>()
    const forste = new Map<string, IsoDate | undefined>()
    const reglerFor = (d: IsoDate) => {
      let r = regler.get(d)
      if (!r) regler.set(d, (r = rulesForDate(state, d, today)))
      return r
    }
    return (person, dag) => {
      const rules = reglerFor(dag)
      const arbeidsdag = erArbeidsdag(rules, dag)
      const entry = idx.get(cellKey(person.id, dag))
      const def = entry ? (statusIndex(rules).get(entry.statusId) ?? statusIndex(state.rules).get(entry.statusId)) : undefined
      // En registrering vises alltid, også utenfor medarbeiderens perioder: ingenting forsvinner lydløst.
      if (entry && def) return { type: 'status', arbeidsdag, entry, def, detalj: detaljtekst(entry), tekst: statustekst(def, entry), endres: kanEndre(entry) }
      if (!aktivPaa(person.id, dag)) {
        if (!forste.has(person.id)) forste.set(person.id, forsteAktiveDag(aktivPaa, person.id, fra, til))
        return { type: 'utenfor', arbeidsdag, tekst: utenforTekst(dag, forste.get(person.id)) }
      }
      if (!arbeidsdag) return { type: 'fri', arbeidsdag, tekst: fridag(rules, dag) ?? 'Helg' }
      return {
        type: 'tilstede',
        arbeidsdag,
        tekst: 'Til stede',
        flyttTom: planlegger && presenceDraggable(state, { personId: person.id, date: dag }, today) ? `${person.id}|${dag}` : undefined,
      }
    }
  }, [state, today, kanEndre, aktivPaa, planlegger, fra, til])
}

/** Klassene til en celle i et rutenett: i dag, inneværende uke, fridag og utenfor medarbeiderens perioder. */
export function celleklasse(info: Celleinfo, dag: IsoDate, today: IsoDate, denneUka?: boolean): string {
  return [dag === today ? 'idag' : '', denneUka ? 'denne-uka' : '', info.arbeidsdag ? '' : 'fridag', info.type === 'utenfor' ? 'utenfor' : '']
    .filter(Boolean)
    .join(' ')
}

// --- Cellen ------------------------------------------------------------------------------------

/**
 * Det en celle trenger i dag, uke og helår: slippmålet, plassen for
 * piltastene, flervalget, navnet for skjermlesere, forklaringen der innholdet
 * ikke står som tekst, boblen ved trykk (og Enter) og sletting med
 * dobbeltklikk der det er lov (A-BOB-04).
 */
export function cellemal(p: Person, x: IsoDate, info: Celleinfo, ctx: Cellehandlinger, plass: { rad: number; kol: number; tabbar?: boolean; hint?: string }) {
  return {
    type: 'button' as const,
    tabIndex: plass.tabbar === false ? -1 : 0,
    'data-rad': plass.rad,
    'data-kol': plass.kol,
    'data-mal-dato': x,
    'data-mal-person': p.id,
    'data-hint': plass.hint,
    'aria-label': `${p.name}, ${dato.langAar(x)}: ${info.tekst}`,
    'aria-selected': ctx.flervalg ? ctx.valgte.some((c) => c.personId === p.id && c.date === x) : undefined,
    onClick: (ev: React.MouseEvent<HTMLElement>) => ctx.aapne(p.id, x, ev.currentTarget, klikkvalg(ev)),
    onDoubleClick: info.type === 'status' && info.endres ? dobbeltklikk(ctx, info.entry) : undefined,
  }
}

/**
 * Dobbeltklikk sletter statusen (A-BOB-04), men ikke i flervalg eller med
 * Ctrl/Cmd eller Shift: der velger klikkene bare cellene (A-FLT-01).
 */
export const dobbeltklikk = (ctx: Cellehandlinger, entry: CalendarEntry) =>
  ctx.flervalg ? undefined : (ev: React.MouseEvent) => (klikkvalg(ev).velg ? undefined : ctx.slett(entry))

/**
 * Statusmerket: ikon og navn, merknads- og låsikon, dempet når Fremhev ikke
 * gjelder statusen. Kan dras når den kan endres. Kompakt (helår) er det bare
 * ikonet, med en prikk i hjørnet når statusen har merknad, klokkeslett eller
 * lås (A-MRK-03); forklaringen står i infoboblen og cellens navn.
 */
export function Statusmerke({ info, kompakt, ctx }: { info: Statuscelle; kompakt?: boolean; ctx: Cellehandlinger }) {
  const { entry, def, detalj } = info
  return (
    <span
      className={['statusmerke', toneKlasse(def), kompakt ? 'statusmerke--kompakt' : '', ctx.fremhevet(entry) ? '' : 'statusmerke--dempet']
        .filter(Boolean)
        .join(' ')}
      data-flytt={info.endres ? entry.id : undefined}
      aria-hidden="true"
    >
      <StatusIkon def={def} />
      {kompakt ? null : <span className="statusmerke__navn">{def.name}</span>}
      {!kompakt && detalj ? <KIkon navn="merknad" className="statusmerke__merknad" /> : null}
      {!kompakt && entry.locked ? <KIkon navn="lock" className="statusmerke__merknad" /> : null}
      {kompakt && (detalj || entry.locked) ? <span className="statusmerke__prikk" /> : null}
    </span>
  )
}

/**
 * Innholdet i én celle. Cellens navn (`cellemal`) sier det samme for
 * skjermlesere, så innholdet er bare det som synes. `tekst`: dagsvisningen,
 * der også Til stede, helg og helligdag står som tekst.
 */
export function Celleinnhold({ info, kompakt, ctx, tekst }: { info: Celleinfo; kompakt?: boolean; ctx: Cellehandlinger; tekst?: boolean }) {
  if (info.type === 'status') return <Statusmerke info={info} kompakt={kompakt} ctx={ctx} />
  if (info.type === 'utenfor')
    return (
      <span className="celle__utenfor" aria-hidden="true">
        {kompakt ? null : info.tekst}
      </span>
    )
  if (info.type === 'fri')
    return tekst ? (
      <span className="dempet" aria-hidden="true">
        {info.tekst}
      </span>
    ) : null
  if (!info.flyttTom)
    return tekst ? (
      <span className="dempet" aria-hidden="true">
        {info.tekst}
      </span>
    ) : null
  return (
    <span
      className={`tilstede${kompakt ? ' tilstede--kompakt' : ''}${ctx.fremhevet() ? '' : ' statusmerke--dempet'}`}
      data-flytt-tom={info.flyttTom}
      aria-hidden="true"
    >
      {kompakt ? null : info.tekst}
    </span>
  )
}

/** Forklaringen ved pekeren og fokus der cellen ikke viser teksten: helår, og en merknad eller tid i uka. */
export function cellehint(info: Celleinfo, kompakt: boolean, person?: Person, dag?: IsoDate): string | undefined {
  const hvem = kompakt && person && dag ? `${person.name}, ${dato.dagMnd(dag)}\n` : ''
  if (info.type === 'status') return kompakt || info.detalj || info.entry.locked ? `${hvem}${info.tekst}` : undefined
  if (info.type === 'utenfor') return `${hvem}${info.tekst}`
  return undefined
}

// --- Rammen ------------------------------------------------------------------------------------

/**
 * Rammen som ruller vannrett, og hjørnet over den faste navnekolonnen. Bredden
 * på navnekolonnen står i `data-rull` (I dag ruller datoen til høyre for den)
 * og i `--navnebredde` (der den faste månedsoverskriften i helår stanser).
 */
export function useNavnekolonne() {
  const ramme = useRef<HTMLDivElement>(null)
  const hjorne = useRef<HTMLTableCellElement>(null)
  useLayoutEffect(() => {
    const w = hjorne.current?.offsetWidth ?? 0
    if (!ramme.current) return
    ramme.current.style.setProperty('--navnebredde', `${w}px`)
    ramme.current.dataset.rull = String(w)
  })
  return { ramme, hjorne }
}

// --- Piltastene ----------------------------------------------------------------------------------

/** Hvor mange rader PageUp og PageDown hopper. */
const SIDE = 5

/**
 * Piltaster, PageUp/PageDown, Home/End (Ctrl: første og siste celle) mellom
 * cellene i et rutenett (`data-rad`, `data-kol`). Hull i rutenettet (skjulte
 * dager, tomme plasser) hoppes over. Enter og mellomrom er knappens egne og
 * åpner boblen (A-KAL-09).
 */
export function piltaster(e: React.KeyboardEvent<HTMLElement>) {
  if (e.altKey || e.metaKey || e.shiftKey) return
  const fra = (e.target as HTMLElement).closest?.<HTMLElement>('[data-rad][data-kol]')
  if (!fra || !e.currentTarget.contains(fra)) return
  const celler = new Map<string, HTMLElement>()
  let maksRad = 0
  let maksKol = 0
  for (const el of e.currentTarget.querySelectorAll<HTMLElement>('[data-rad][data-kol]')) {
    const r = Number(el.dataset.rad)
    const k = Number(el.dataset.kol)
    celler.set(`${r}|${k}`, el)
    maksRad = Math.max(maksRad, r)
    maksKol = Math.max(maksKol, k)
  }
  const r = Number(fra.dataset.rad)
  const k = Number(fra.dataset.kol)
  const finn = (r0: number, k0: number, dr: number, dk: number) => {
    for (let rr = r0, kk = k0; rr >= 0 && rr <= maksRad && kk >= 0 && kk <= maksKol; rr += dr, kk += dk) {
      const el = celler.get(`${rr}|${kk}`)
      if (el) return el
      if (!dr && !dk) return undefined
    }
    return undefined
  }
  const klem = (n: number, maks: number) => Math.min(Math.max(n, 0), maks)
  const mal = {
    ArrowUp: () => finn(r - 1, k, -1, 0),
    ArrowDown: () => finn(r + 1, k, 1, 0),
    ArrowLeft: () => finn(r, k - 1, 0, -1),
    ArrowRight: () => finn(r, k + 1, 0, 1),
    PageUp: () => finn(klem(r - SIDE, maksRad), k, 1, 0),
    PageDown: () => finn(klem(r + SIDE, maksRad), k, -1, 0),
    Home: () => (e.ctrlKey ? finn(0, 0, 0, 1) : finn(r, 0, 0, 1)),
    End: () => (e.ctrlKey ? finn(maksRad, maksKol, 0, -1) : finn(r, maksKol, 0, -1)),
  }[e.key]
  if (!mal || (e.ctrlKey && e.key !== 'Home' && e.key !== 'End')) return
  e.preventDefault()
  const neste = mal()
  if (!neste) return
  neste.focus({ preventScroll: true })
  neste.scrollIntoView?.({ block: 'nearest', inline: 'nearest' })
}

// --- Datoene og dekningen -----------------------------------------------------------------------

/** Skjermleserteksten for en dato: full dato med år og udekket behov. Ikke «i dag»: det sier `aria-current` (A-DAG-02). */
export const datoEtikett = (x: IsoDate, dk: Dekning): string => [dato.langAar(x), udekketTekst(dk)].filter(Boolean).join(', ')

/** Behovene dagen: ett ikon per plass som skal dekkes, de udekkede stiplet i rødt og med tekst (A-DAG-01). */
export function Dekningsprikker({ d }: { d: Dekning }) {
  if (!d.slots.length) return null
  return (
    <span className="dekning">
      {d.slots.map((s) => (
        <span
          key={s.status.id}
          className={`dekning__prikk ${toneKlasse(s.status)}`}
          data-mangler={s.missing ? '' : undefined}
          data-hint={`${s.status.name}: ${s.missing ? (s.missing > 1 ? `${s.missing} udekket` : 'udekket') : 'dekket'}`}
        >
          <StatusIkon def={s.status} />
        </span>
      ))}
    </span>
  )
}

/** «Udekket» med ikon, til datooverskriftene. */
export function Udekket({ d }: { d: Dekning }) {
  if (!d.udekket.length) return null
  return (
    <span className="kolhode__udekket">
      <KIkon navn="udekket" /> Udekket
    </span>
  )
}
