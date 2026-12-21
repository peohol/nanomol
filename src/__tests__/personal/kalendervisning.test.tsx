// @vitest-environment jsdom
/**
 * Kalenderens visninger (dag, uke, måned og tidslinjen), cellene og filtrene, med
 * en enkel syntetisk tilstand i stedet for databasen (`useKalender` byttes ut).
 * Bare oppdiktede medarbeidere (`fixtures.ts`).
 *
 * I dag er tirsdag 29. desember 2026 (ISO-uke 53). Lise begynner 30. desember
 * (før det: «Ikke registrert»), Per slutter 29. desember (etter det: «Ikke
 * aktiv»), og 1. januar er helligdag.
 */
import { act, cleanup, fireEvent, render, renderHook, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { STATUS_IDS as S, withCombinations, workCalendarOf } from '@delt/personal/catalog'
import type { CalendarEntry, IsoDate, Person, PlannerState, Role } from '@delt/personal/types'
import { addDays, weekdayIndex } from '@delt/personal/dates'
import { forlopRundt } from '@delt/personal/forlop'
import { entryAt, periodenesBrodager } from '@delt/personal/rules'
import { makeState } from './fixtures'
import type { Venterad } from '../../personal/kalender/visning'
import { KILDE } from '../../personal/kalender/flytting/flytt'

const kal = vi.hoisted(() => ({ verdi: null as unknown }))
vi.mock('../../personal/kalender/Kalenderdata', () => ({ useKalender: () => kal.verdi, useKalenderbilde: () => kal.verdi }))

const { Ukevisning } = await import('../../personal/kalender/visninger/Ukevisning')
const { Dagvisning } = await import('../../personal/kalender/visninger/Dagvisning')
const { Manedsvisning } = await import('../../personal/kalender/visninger/Manedsvisning')
const { Tidslinje } = await import('../../personal/kalender/visninger/Tidslinje')
const { KOLONNEBREDDE, RADHOYDE, ZOOMLENGDE, dagUnder, klemSkala, rullFor, zoomet } = await import('../../personal/kalender/visninger/tidslinjeskala')
const { flyttVindu, tidslinjevindu, useTidslinjevindu, utvidet } = await import('../../personal/kalender/visninger/tidslinjevindu')
const { Filtervalg } = await import('../../personal/kalender/Filtervalg')
const { iDagMaal, malPiller, pilleplasser, radenTil, tilpassStatusmerker } = await import('../../personal/kalender/visninger/celler')
const { forklaringstekst } = await import('../../personal/kalender/deler')
const visning = await import('../../personal/kalender/visning')
const { dekningFor, erHelg, periode } = visning
type Cellehandlinger = import('../../personal/kalender/cellehandlinger').Cellehandlinger
type Filter = import('../../personal/kalender/visningsvalg').Filter

const I_DAG = '2026-12-29'
const UKA = '2026-12-28'

const aktivPaa = (id: string, d: IsoDate) => (id === 'f5' ? d >= '2026-12-30' : id === 'f4' ? d <= '2026-12-29' : true)
/** Medlemskapshistorikken: f5 begynner 30. desember, de andre var med fra før. */
const forsteDag = (id: string): IsoDate | undefined => (id === 'f5' ? '2026-12-30' : '2026-01-01')

function tilstand(): PlannerState {
  const s = makeState()
  const e = (id: string, personId: string, date: IsoDate, statusId: string, x: Partial<CalendarEntry> = {}): CalendarEntry => ({
    id,
    personId,
    date,
    statusId,
    ruleVersion: 1,
    ...x,
  })
  return {
    ...s,
    // Publisert langt frem, så vaktplanansvarlige ser de udekkede plassene fra i dag (P7c, `visUdekket`).
    publishedThrough: '2027-12-31',
    entries: [
      e('e1', 'f1', I_DAG, S.duty1, { note: 'Kurs', time: { start: 8 * 60, end: 12 * 60 } }),
      e('e2', 'f2', '2026-12-30', S.vacation),
      e('e3', 'f2', '2026-12-31', S.duty2),
      e('e4', 'f3', I_DAG, S.homeOffice, { locked: true }),
    ],
  }
}

interface Oppsett {
  role?: Role
  meg?: string | null
  today?: IsoDate
  visHelg?: boolean
  fremhev?: string[]
  skjult?: string[]
  flervalg?: boolean
  /** Flere medarbeidere enn i fixturen (de korte navnene, #791). */
  ekstra?: Person[]
  /** Andre registreringer enn i `tilstand()`. */
  registreringer?: CalendarEntry[]
  /** Kombinasjonene for OUS Klinisk farmakologi i katalogen (#1028). */
  kombinert?: boolean
  /** Den som er lagt til, men ikke har begynt (#1158): dagene før hun er med heter «Ikke begynt», og hun har raden sin likevel. */
  venter?: string
}

/** Raden til den som ikke har begynt, som `venterad` i `Kalenderdata` gir den for den innloggede (#1158). */
const venteradFor =
  (venter: string | undefined): Venterad =>
  (id, d) =>
    id === venter && !aktivPaa(id, d)

/** Kalenderdataene og det kalenderen gir visningene, som i `Kalender.tsx`. */
function oppsett({ role = 'planner', meg = null, today = I_DAG, visHelg = true, fremhev = [], skjult = [], flervalg = false, ekstra = [], registreringer, kombinert = false, venter }: Oppsett = {}) {
  const venterad = venteradFor(venter)
  const s0 = tilstand()
  const state = { ...s0, people: [...s0.people, ...ekstra], entries: registreringer ?? s0.entries, ...(kombinert ? { rules: withCombinations(s0.rules) } : {}) }
  kal.verdi = { state, role, today, meg, fagmiljo: 'syntetisk', aktivPaa }
  const ctx: Cellehandlinger = {
    folk: state.people.filter((p) => !skjult.includes(p.id)),
    alle: state.people,
    planlegger: role === 'planner' || role === 'localAdmin',
    bareLese: (id) => !(role === 'planner' || role === 'localAdmin') && id !== meg,
    pluss: () => (role === 'planner' || role === 'localAdmin' ? {} : meg ? { personId: meg } : null),
    aapne: vi.fn(),
    slett: vi.fn(),
    fremhevet: (e) => !fremhev.length || (!!e && fremhev.includes(e.statusId)),
    valgte: flervalg ? [{ personId: 'f1', date: I_DAG }] : [],
    flervalg,
    vises: (x) => visHelg || !erHelg(state, x) || x === today,
    gaa: vi.fn(),
    dekning: (x) => dekningFor(state, x, today, role === 'planner' || role === 'localAdmin'),
    aktivPaa,
    utenfor: (id, d) => (venterad(id, d) ? 'Ikke begynt' : visning.utenforTekst(d, forsteDag(id))),
    venterad,
    // Forløpene regnet av registreringene alene, uten databasen (#843).
    forlop: (id, d) => forlopRundt({ status: (x) => entryAt(state, id, x)?.statusId, fra: '2000-01-01', til: '2099-12-31' }, d),
  }
  return { state, ctx }
}

/** Cellen til en medarbeider en dag (slippmålet i uke og tidslinjen). */
const celle = (personId: string, d: IsoDate) => document.querySelector<HTMLElement>(`button[data-mal-person="${personId}"][data-mal-dato="${d}"]`)!

beforeAll(() => {
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver
  Element.prototype.scrollIntoView ??= function () {}
  Element.prototype.scrollTo ??= function () {}
  // jsdom har ikke PointerEvent; uten den får pekerhendelsene ingen koordinater.
  globalThis.PointerEvent ??= class extends MouseEvent {} as unknown as typeof PointerEvent
})

afterEach(() => cleanup())

describe('rene hjelpere i visning.ts', () => {
  it('A-KAL-03: uka ved årsskiftet heter «Uke 53», med kort måned på hver dato', () => {
    expect(periode('uke', '2026-12-31').tittel).toBe('Uke 53')
    expect(periode('uke', '2027-01-03').tittel).toBe('Uke 53')
    expect(visning.ukedagDato('2026-12-28')).toBe('Man 28 des')
    expect(visning.ukedagDato('2027-01-01')).toBe('Fre 1 jan')
  })

  it('A-KAL-09: Forrige/Neste blar én periode; i tidslinjen én måned, også over årsskiftet (#894)', () => {
    const alle = () => true
    const naviger = (v: Parameters<typeof visning.naviger>[0], d: IsoDate, r: 1 | -1, vises: (d: IsoDate) => boolean = alle) => visning.naviger(v, d, r, vises)
    expect(naviger('dag', I_DAG, 1)).toBe('2026-12-30')
    expect(naviger('uke', I_DAG, 1)).toBe('2027-01-05')
    expect(naviger('maned', I_DAG, 1)).toBe('2027-01-29')
    // Neste: neste måneds første dag, over årsskiftet.
    expect(naviger('tidslinje', I_DAG, 1)).toBe('2027-01-01')
    expect(naviger('tidslinje', '2026-12-01', 1)).toBe('2027-01-01')
    // Forrige: denne månedens første dag, eller forrige måneds når den synlige dagen er den første.
    expect(naviger('tidslinje', '2027-01-15', -1)).toBe('2027-01-01')
    expect(naviger('tidslinje', '2027-01-01', -1)).toBe('2026-12-01')
    // Med helgen skjult er den første viste dagen den første: 1.–2. mai 2027 er lørdag og søndag.
    const ukedager = (x: IsoDate) => ![6, 0].includes(new Date(`${x}T00:00:00Z`).getUTCDay())
    expect(naviger('tidslinje', '2027-05-03', -1, ukedager)).toBe('2027-04-01')
    expect(naviger('tidslinje', '2027-05-04', -1, ukedager)).toBe('2027-05-01')
    // Dagsnavigasjonen hopper over skjulte dager.
    expect(visning.naviger('dag', '2027-01-08', 1, (x) => x !== '2027-01-09' && x !== '2027-01-10')).toBe('2027-01-11')
  })

  it('A-KAL-08: «Ikke registrert» før første aktive dag, ellers «Ikke aktiv»', () => {
    expect(visning.utenforTekst('2026-12-29', forsteDag('f5'))).toBe('Ikke registrert')
    expect(visning.utenforTekst('2026-12-30', forsteDag('f4'))).toBe('Ikke aktiv')
    expect(visning.utenforTekst('2026-12-30', undefined)).toBe('Ikke registrert')
  })

  it('A-KAL-08: en registrering utenfor medlemskapet står i dagslisten og månedens dag, men dekker ingenting', () => {
    // f4 er med til 29. desember (den kommende listen fra 30. desember); en Vakt 1 dagen etter vises, men dekker ikke vakten.
    const s0 = tilstand()
    const med: PlannerState = { ...s0, entries: [...s0.entries, { id: 'u1', personId: 'f4', date: '2026-12-30', statusId: S.duty1, ruleVersion: 1 }] }
    const state: PlannerState = { ...med, peopleSchedule: [{ effectiveFrom: '2026-12-30', people: s0.people.map((p) => (p.id === 'f4' ? { ...p, active: false } : p)) }] }
    const rad = visning.personrader(state, '2026-12-30', I_DAG, aktivPaa).find((r) => r.person.id === 'f4')
    expect(rad?.status?.id).toBe(S.duty1)
    const plan = visning.dagsplan(state, '2026-12-30', I_DAG, aktivPaa, { planlegger: true })
    expect(plan.personer.some((r) => r.person.id === 'f4')).toBe(true)
    const udekket = (x: PlannerState) => visning.dekningFor(x, '2026-12-30', I_DAG, true).udekket.map((d) => d.status.id)
    expect(udekket(med)).not.toContain(S.duty1)
    expect(udekket(state)).toContain(S.duty1)
    expect(plan.udekket).toBeGreaterThan(0)
  })

  it('A-FLT-04: Helg skjuler helligdager etter oppsettet som gjaldt dagen, ikke det siste', () => {
    const { state } = oppsett()
    // Til og med 2026 hadde fagmiljøet ingen helligdagskalender; fra 2027 den norske.
    const for_ = { ...state.rules, version: 1, effectiveFrom: '2000-01-01', workCalendar: { ...workCalendarOf(state.rules), holidayCalendar: 'none' as const } }
    const na = { ...state.rules, version: 2, effectiveFrom: '2027-01-01', workCalendar: { ...workCalendarOf(state.rules), holidayCalendar: 'no' as const } }
    const s2: PlannerState = { ...state, rules: na, ruleVersions: [for_], ruleVersionSeq: 2 }
    const iDag = '2027-03-01'
    // 1. mai 2026 er en fredag: ingen helligdag etter oppsettet som gjaldt da.
    expect(erHelg(s2, '2026-05-01', iDag)).toBe(false)
    expect(erHelg(s2, '2027-05-17', iDag)).toBe(true)
    expect(erHelg(s2, '2026-05-02', iDag)).toBe(true)
  })

  it('A-FLT-04: måneden uten helg har fem kolonner, men i dag på en lørdag står med tomme plasser ellers', () => {
    const { state } = oppsett()
    const uten = visning.manedsrutenett('2027-01-15', (x) => !erHelg(state, x))
    expect(uten.kolonner).toEqual([0, 1, 2, 3, 4])
    // Første nyttårsdag er en hverdag: plassen står, men dagen er skjult.
    expect(uten.uker[0]!.find((x) => x.dato === '2027-01-01')?.vises).toBe(false)
    const lordag = visning.manedsrutenett('2027-01-15', (x) => !erHelg(state, x) || x === '2027-01-09')
    expect(lordag.kolonner).toEqual([0, 1, 2, 3, 4, 5])
    expect(
      lordag.uker
        .map((u) => u[5]!)
        .filter((x) => x.vises)
        .map((x) => x.dato),
    ).toEqual(['2027-01-09'])
  })

  it('tid og merknad, løp av like nøkler og gruppene i dagsvisningen', () => {
    expect(visning.detaljtekst({ time: { start: 480, end: 720 }, note: 'Kurs' })).toBe('Kl. 08:00–12:00 · Kurs')
    expect(visning.detaljtekst({ note: '  ' })).toBeUndefined()
    expect(visning.lop(['a', 'a', 'b', 'a'], (x) => x).map((l) => [l.nokkel, l.antall])).toEqual([
      ['a', 2],
      ['b', 1],
      ['a', 1],
    ])
    const { state } = oppsett()
    const rader = visning.personrader(state, I_DAG, I_DAG, aktivPaa)
    expect(visning.daggrupper(state, state.rules, rader, 'stilling').map((g) => g.navn)).toEqual(['LIS', 'Overlege'])
    expect(visning.daggrupper(state, state.rules, rader, 'tilstede').map((g) => g.navn)).toEqual(['Til stede', 'Jobber et annet sted'])
  })
})

/**
 * De korte navnene (#791): fornavnet; ved like fornavn forbokstaven i
 * etternavnet; ved lik forbokstav hele navnet. To ekstra medarbeidere gir
 * Kari P. og Kari H., og Per Hansen og Per Holm med hele navnet.
 */
const LIKE_FORNAVN: Person[] = [
  { id: 'f6', name: 'Kari Holm', categoryId: 'lis', qualifications: [], active: true },
  { id: 'f7', name: 'Per Hovde', categoryId: 'lis', qualifications: [], active: true },
]
const KORTE_NAVN: Record<string, string> = {
  'Kari Prøvesen': 'Kari P.',
  'Kari Holm': 'Kari H.',
  'Ola Testmann': 'Ola',
  'Siri Eksempel': 'Siri',
  'Per Hansen': 'Per Hansen',
  'Per Hovde': 'Per Hovde',
  'Lise Fiktiv': 'Lise',
}
/** Det synlige navnet og navnet for skjermlesere i hvert navnefelt under `rot`. */
const navnefelt = (rot: ParentNode, felt: string) =>
  [...rot.querySelectorAll(felt)].map((el) => [el.querySelector(':scope > [aria-hidden="true"]:not(.kavatar)')?.textContent, el.querySelector(':scope > .kun-skjermleser')?.textContent])

describe('ukevisningen', () => {
  it('#791: korte navn som i tidslinjen, hele navnet for skjermlesere og ved pekeren bare når det er forkortet', () => {
    const { ctx } = oppsett({ ekstra: LIKE_FORNAVN })
    render(<Ukevisning fra={UKA} ctx={ctx} />)
    const felt = navnefelt(document, 'tbody th.radhode:not(.kalakt__hode) > span:not(.kavatar)')
    expect(felt).toEqual(ctx.folk.map((p) => [KORTE_NAVN[p.name], p.name]))
    const hint = (navn: string) => screen.getByRole('rowheader', { name: new RegExp(navn) }).getAttribute('data-hint')
    expect(hint('Ola Testmann')).toBe('Ola Testmann')
    expect(hint('Kari Holm')).toBe('Kari Holm')
    expect(hint('Per Hansen')).toBeNull()
  })

  it('A-KAL-03, A-DAG-02: datoene ved årsskiftet med kort måned, og i dag med aria-current uten «i dag» i navnet', () => {
    const { ctx } = oppsett()
    render(<Ukevisning fra={UKA} ctx={ctx} />)
    const hoder = screen.getAllByRole('columnheader').map((th) => th.textContent ?? '')
    expect(hoder.some((t) => t.startsWith('Man 28 des'))).toBe(true)
    expect(hoder.some((t) => t.startsWith('Fre 1 jan'))).toBe(true)
    expect(document.querySelector('caption')?.textContent).toContain('Uke 53')
    const idag = document.querySelectorAll('[aria-current="date"]')
    expect(idag).toHaveLength(1)
    expect(idag[0]!.textContent).toContain('Tir 29 des')
    const knapp = within(idag[0] as HTMLElement).getByRole('button')
    expect(knapp.getAttribute('aria-label')).toBe('Tirsdag 29. desember 2026, Udekket: Vakt 2')
    expect(knapp.getAttribute('aria-label')).not.toMatch(/i dag/i)
    // Helligdagen står ved datoen.
    expect(hoder.find((t) => t.startsWith('Fre 1 jan'))).toContain('nyttårsdag')
  })

  it('A-DAG-03: I dag blir i raden til medarbeideren som sist hadde fokus, ellers datoen; en skjult medarbeider gir datoen', () => {
    const { ctx } = oppsett({ skjult: ['f3'] })
    render(<Ukevisning fra={UKA} ctx={ctx} />)
    const dato = document.querySelector('[aria-current="date"] button')
    expect(radenTil(celle('f2', '2026-12-31'))).toBe('f2')
    expect(radenTil(dato)).toBeNull()
    expect(iDagMaal(document, 'f2', I_DAG)).toBe(celle('f2', I_DAG))
    expect(iDagMaal(document, null, I_DAG)).toBe(dato)
    expect(iDagMaal(document, 'f3', I_DAG)).toBe(dato)
  })

  it('A-KAL-08: dager utenfor medarbeiderens perioder er «Ikke registrert» og «Ikke aktiv», skravert', () => {
    const { ctx } = oppsett()
    render(<Ukevisning fra={UKA} ctx={ctx} />)
    const lise = celle('f5', UKA)
    expect(lise.getAttribute('aria-label')).toMatch(/Ikke registrert$/)
    expect(lise.textContent).toBe('Ikke registrert')
    expect(lise.closest('td')?.classList.contains('utenfor')).toBe(true)
    expect(celle('f5', '2026-12-30').getAttribute('aria-label')).not.toMatch(/Ikke/)
    const per = celle('f4', '2026-12-30')
    expect(per.getAttribute('aria-label')).toMatch(/Ikke aktiv$/)
    expect(per.closest('td')?.classList.contains('utenfor')).toBe(true)
  })

  it('A-REV-11: den som ikke har begynt, har raden sin i perioden og dagen, i en egen gruppe «Ikke begynt» først (#1158)', () => {
    const { state } = oppsett()
    const venterad = venteradFor('f5')
    // f5 begynner 30. desember: uka før er hun ikke med, og har ingen rad uten `venterad`.
    const [fra, til] = ['2026-12-14', '2026-12-20']
    expect(visning.periodefolk(state, fra, til, I_DAG, aktivPaa).map((p) => p.id)).toEqual(['f1', 'f2', 'f3', 'f4'])
    // Med den står hun på plassen sin i listen, og ingen andre får en rad av den.
    expect(visning.periodefolk(state, fra, til, I_DAG, aktivPaa, venterad).map((p) => p.id)).toEqual(['f1', 'f2', 'f3', 'f4', 'f5'])
    expect(visning.periodefolk(state, fra, til, I_DAG, aktivPaa, venteradFor('f2')).map((p) => p.id)).toEqual(['f1', 'f2', 'f3', 'f4'])
    expect(visning.personrader(state, I_DAG, I_DAG, aktivPaa).some((r) => r.person.id === 'f5')).toBe(false)
    const rader = visning.personrader(state, I_DAG, I_DAG, aktivPaa, venterad)
    expect(rader.filter((r) => r.venter).map((r) => [r.person.id, r.status])).toEqual([['f5', undefined]])
    // Gruppen står først og telles ikke blant dem som er til stede eller i stillingsgruppene.
    for (const kategori of ['tilstede', 'stilling'] as const) {
      const grupper = visning.daggrupper(state, state.rules, rader, kategori)
      expect(grupper[0]).toMatchObject({ id: 'venter', navn: 'Ikke begynt' })
      expect(grupper.map((g) => g.personer.filter((r) => r.person.id === 'f5').length)).toEqual([1, ...grupper.slice(1).map(() => 0)])
      expect(grupper.slice(1).map((g) => g.navn)).toEqual(visning.daggrupper(state, state.rules, visning.personrader(state, I_DAG, I_DAG, aktivPaa), kategori).map((g) => g.navn))
    }
    // Fra den første arbeidsdagen er hun med som alle andre, uten merket.
    expect(visning.personrader(state, '2026-12-30', I_DAG, aktivPaa, venterad).find((r) => r.person.id === 'f5')?.venter).toBeUndefined()
  })

  it('A-REV-11: uka og dagen viser «Ikke begynt» med synlig tekst på raden til den som ikke har begynt (#1158)', () => {
    const { ctx } = oppsett({ role: 'reader', meg: 'f5', venter: 'f5' })
    render(<Ukevisning fra={UKA} ctx={ctx} />)
    const for_ = celle('f5', UKA)
    expect(for_.textContent).toBe('Ikke begynt')
    expect(for_.getAttribute('aria-label')).toMatch(/Ikke begynt$/)
    expect(for_.closest('td')?.classList.contains('utenfor')).toBe(true)
    expect(celle('f5', '2026-12-30').getAttribute('aria-label')).not.toMatch(/Ikke/)
    cleanup()
    render(<Dagvisning dag={I_DAG} ctx={ctx} valg={{ kategori: 'tilstede', sortering: 'navn' }} endreValg={vi.fn()} />)
    const grupper = [...document.querySelectorAll('.dag__gruppenavn')].map((h) => h.textContent)
    expect(grupper[0]).toBe('Ikke begynt 1')
    const rad = celle('f5', I_DAG)
    expect(rad.closest('section')?.getAttribute('aria-labelledby')).toBe('dag-gruppe-venter')
    expect(rad.closest('li')?.classList.contains('utenfor')).toBe(true)
    expect(rad.textContent).toMatch(/Ikke begynt$/)
    // Uten `venterad` (en kollega ser på) står hun ikke i dagen.
    cleanup()
    const kollega = oppsett({ role: 'reader', meg: 'f1' })
    render(<Dagvisning dag={I_DAG} ctx={kollega.ctx} valg={{ kategori: 'tilstede', sortering: 'navn' }} endreValg={vi.fn()} />)
    expect(document.querySelector('#dag-gruppe-venter')).toBeNull()
  })

  it('A-FLT-04: skjult helg skjuler helger og helligdager, men i dag vises alltid', () => {
    const { ctx } = oppsett({ visHelg: false })
    render(<Ukevisning fra={UKA} ctx={ctx} />)
    const hoder = screen.getAllByRole('columnheader').map((th) => th.textContent ?? '')
    expect(hoder.filter((t) => /^(Man|Tir|Ons|Tor|Fre|Lør|Søn) /.test(t))).toHaveLength(4)
    expect(hoder.some((t) => t.startsWith('Fre 1 jan') || t.startsWith('Lør') || t.startsWith('Søn'))).toBe(false)
    cleanup()
    const lordag = oppsett({ visHelg: false, today: '2027-01-02' })
    render(<Ukevisning fra={UKA} ctx={lordag.ctx} />)
    expect(screen.getAllByRole('columnheader').some((th) => th.textContent?.startsWith('Lør 2 jan'))).toBe(true)
    expect(document.querySelector('[aria-current="date"]')?.textContent).toContain('Lør 2 jan')
  })

  it('A-FLY: attributtene til flyttingen for vaktplanansvarlige: status og slippmål, aldri Til stede (#1218)', () => {
    const { ctx } = oppsett()
    render(<Ukevisning fra={UKA} ctx={ctx} />)
    const kari = celle('f1', I_DAG)
    expect(kari.querySelector('[data-flytt]')?.getAttribute('data-flytt')).toBe('e1')
    expect(kari.getAttribute('data-rad')).toBe('0')
    expect(kari.getAttribute('data-kol')).toBe('1')
    // Til stede på en arbeidsdag uten status er en tom celle: et slippmål, men ingenting å dra.
    expect(celle('f1', UKA).getAttribute('data-mal-person')).toBe('f1')
    expect(celle('f1', UKA).querySelector(KILDE)).toBeNull()
    expect(celle('f1', UKA).textContent).toBe('')
    // En låst status kan vaktplanansvarlige flytte.
    expect(celle('f3', I_DAG).querySelector('[data-flytt]')?.getAttribute('data-flytt')).toBe('e4')
  })

  it('A-NY-17, A-NY-18: en kollega kan dra og slette egne statuser, ikke egen vakt, andres eller Til stede', async () => {
    const { ctx } = oppsett({ role: 'reader', meg: 'f2' })
    render(<Ukevisning fra={UKA} ctx={ctx} />)
    expect(celle('f2', '2026-12-30').querySelector('[data-flytt]')?.getAttribute('data-flytt')).toBe('e2')
    expect(celle('f2', '2026-12-31').querySelector('[data-flytt]')).toBeNull()
    expect(celle('f1', I_DAG).querySelector('[data-flytt]')).toBeNull()
    expect(celle('f1', UKA).querySelector(KILDE)).toBeNull()
    await userEvent.dblClick(celle('f2', '2026-12-30'))
    expect(ctx.slett).toHaveBeenCalledWith(expect.objectContaining({ id: 'e2' }))
    vi.mocked(ctx.slett).mockClear()
    await userEvent.dblClick(celle('f1', I_DAG))
    await userEvent.dblClick(celle('f2', '2026-12-31'))
    expect(ctx.slett).not.toHaveBeenCalled()
  })

  it('A-FLT-02: statuser Fremhev ikke gjelder, dempes', () => {
    const { ctx } = oppsett({ fremhev: [S.vacation] })
    render(<Ukevisning fra={UKA} ctx={ctx} />)
    expect(celle('f1', I_DAG).querySelector('.kalendermerke')?.classList.contains('kalendermerke--dempet')).toBe(true)
    expect(celle('f2', '2026-12-30').querySelector('.kalendermerke')?.classList.contains('kalendermerke--dempet')).toBe(false)
  })

  it('A-MRK-03, #1051: merknaden er tittelen og klokkeslettet står i merket; forklaringen har det som ikke fikk plass', () => {
    const { ctx } = oppsett()
    render(<Ukevisning fra={UKA} ctx={ctx} />)
    const kari = celle('f1', I_DAG)
    expect(kari.getAttribute('aria-label')).toBe('Kari Prøvesen, Tirsdag 29. desember 2026: Vakt 1, Kl. 08:00–12:00 · Kurs')
    expect(kari.querySelector('.kalendermerke__navn')?.textContent).toBe('Kurs')
    expect(kari.querySelector('.kalendermerke__klokkeslett')?.textContent).toBe('08:00–12:00')
    expect(kari.querySelector('.kalendermerke__merknad')).toBeNull()
    // jsdom har ingen bredder, så bare ikonet står (`data-trang`), og forklaringen sier tittelen og klokkeslettet,
    // ikke statusen (ikonet).
    expect(kari.querySelector<HTMLElement>('.kalendermerkene')?.dataset.trang).toBe('3')
    expect(kari.getAttribute('data-hint')).toBe('Kurs · Kl. 08:00–12:00')
  })

  it('#1051: med plass står alt uten forklaring; blir tittelen kortet ned, faller klokkeslettet og klokken bort først', () => {
    const { ctx } = oppsett()
    const maal = { navn: 100, bredde: 100 }
    const proto = HTMLElement.prototype
    const gamle = (['offsetParent', 'clientWidth', 'scrollWidth', 'clientHeight', 'scrollHeight'] as const).map((k) => [k, Object.getOwnPropertyDescriptor(proto, k)] as const)
    Object.defineProperty(proto, 'offsetParent', { configurable: true, get: () => document.body })
    for (const k of ['clientHeight', 'scrollHeight'] as const) Object.defineProperty(proto, k, { configurable: true, get: () => 100 })
    Object.defineProperty(proto, 'clientWidth', {
      configurable: true,
      get(this: HTMLElement) {
        return this.classList.contains('kalendermerkene') ? maal.bredde : 100
      },
    })
    Object.defineProperty(proto, 'scrollWidth', {
      configurable: true,
      get(this: HTMLElement) {
        return this.classList.contains('kalendermerke__navn') ? maal.navn : 100
      },
    })
    try {
      const { rerender } = render(<Ukevisning fra={UKA} ctx={ctx} />)
      const merkene = () => celle('f1', I_DAG).querySelector<HTMLElement>('.kalendermerkene')!
      expect(merkene().dataset.trang).toBe('0')
      expect(celle('f1', I_DAG).hasAttribute('data-hint')).toBe(false)
      // Smalere: tittelen får ikke plass helt; uten klokkeslett, så uten klokken, og tittelen står kortet ned og er i
      // forklaringen.
      maal.navn = 200
      maal.bredde = 99
      rerender(<Ukevisning fra={UKA} ctx={{ ...ctx }} />)
      expect(merkene().dataset.trang).toBe('2')
      expect(celle('f1', I_DAG).getAttribute('data-hint')).toBe('Kurs · Kl. 08:00–12:00')
    } finally {
      for (const [k, d] of gamle) if (d) Object.defineProperty(proto, k, d)
        else delete (proto as unknown as Record<string, unknown>)[k]
    }
  })

  it('en status fra en aktivitet har navnet som merknad i forklaringen (#891)', () => {
    const fra = { personId: 'f1', date: I_DAG, statusId: S.away, ruleVersion: 1, activity: `r1:${I_DAG}` }
    const { ctx } = oppsett({
      registreringer: [
        { id: 'a1', ...fra, note: 'Fagmøte' },
        { id: 'a2', ...fra, date: '2026-12-30' },
      ],
    })
    render(<Ukevisning fra={UKA} ctx={ctx} />)
    const navn = celle('f1', I_DAG)
    // De to dagene er én pille med statusnavnet (merknadene er ulike); forklaringen har dagens merknad (#1051).
    expect(navn.querySelector('.statuspille__navn')?.textContent).toBe('Borte')
    expect(navn.getAttribute('data-hint')).toBe('Fagmøte')
    // Uten merknaden (en eldre dato) sier forklaringen bare hvor den kommer fra.
    expect(celle('f1', '2026-12-30').getAttribute('aria-label')).toMatch(/: Borte, fra en aktivitet$/)
  })

  it('A-KAL-09: piltaster, Home/End og PageDown flytter fokus, Enter åpner boblen', async () => {
    const { ctx } = oppsett()
    render(<Ukevisning fra={UKA} ctx={ctx} />)
    // Bare én celle tas med Tab: dagens kolonne i første rad.
    expect([...document.querySelectorAll('button.celle[tabindex="0"]')]).toEqual([celle('f1', I_DAG)])
    celle('f1', I_DAG).focus()
    await userEvent.keyboard('{ArrowRight}')
    expect(document.activeElement).toBe(celle('f1', '2026-12-30'))
    await userEvent.keyboard('{ArrowDown}')
    expect(document.activeElement).toBe(celle('f2', '2026-12-30'))
    await userEvent.keyboard('{End}')
    expect(document.activeElement).toBe(celle('f2', '2027-01-03'))
    await userEvent.keyboard('{Home}')
    expect(document.activeElement).toBe(celle('f2', UKA))
    await userEvent.keyboard('{PageDown}')
    expect(document.activeElement).toBe(celle('f5', UKA))
    await userEvent.keyboard('{Control>}{Home}{/Control}')
    expect(document.activeElement).toBe(celle('f1', UKA))
    await userEvent.keyboard('{Enter}')
    expect(ctx.aapne).toHaveBeenCalledWith('f1', UKA, celle('f1', UKA), { velg: false, omrade: false })
  })

  it('A-FLT-01: valgte celler i flervalg har aria-selected', () => {
    const { ctx } = oppsett({ flervalg: true })
    render(<Ukevisning fra={UKA} ctx={ctx} />)
    expect(celle('f1', I_DAG).getAttribute('aria-selected')).toBe('true')
    expect(celle('f2', I_DAG).getAttribute('aria-selected')).toBe('false')
  })

  it('A-FLT-03: skjulte medarbeidere har ingen rad, men dekningen regnes av alle', () => {
    const { ctx } = oppsett({ skjult: ['f1'] })
    render(<Ukevisning fra={UKA} ctx={ctx} />)
    expect(screen.queryByText('Kari Prøvesen')).toBeNull()
    // Vakt 1 er dekket av Kari også når hun er skjult; Vakt 2 er udekket.
    const tir = screen.getByRole('button', { name: /^Tirsdag 29\. desember 2026/ }).closest('th')!
    expect(tir.querySelector('[data-hint="Vakt 1: dekket"]')).not.toBeNull()
    expect(tir.querySelector('[data-hint="Vakt 2: udekket"]')?.hasAttribute('data-mangler')).toBe(true)
    expect(tir.hasAttribute('data-udekket')).toBe(true)
  })
})

describe('dagsvisningen', () => {
  it('#791: korte navn som i tidslinjen, med hele navnet for skjermlesere', () => {
    const { ctx } = oppsett({ ekstra: LIKE_FORNAVN })
    render(<Dagvisning dag={I_DAG} ctx={ctx} valg={{ kategori: 'tilstede', sortering: 'navn' }} endreValg={vi.fn()} />)
    const felt = navnefelt(document, '.dag__navn')
    // Lise begynner i morgen, men regnes med blant navnene i perioden som i de andre visningene.
    expect(felt.map(([, hele]) => hele).sort()).toEqual(ctx.folk.filter((p) => p.id !== 'f5').map((p) => p.name).sort())
    for (const [kort, hele] of felt) expect(kort).toBe(KORTE_NAVN[hele!])
    for (const rad of document.querySelectorAll('.dag__rad')) expect(rad.getAttribute('aria-label')).toMatch(new RegExp(`^${rad.querySelector('.dag__navn > .kun-skjermleser')?.textContent}, `))
  })

  it('A-KAL-02: alle som er med dagen, med status, merknad og tid, delt inn etter tilstedeværelse', () => {
    const { ctx } = oppsett()
    const endre = vi.fn()
    render(<Dagvisning dag={I_DAG} ctx={ctx} valg={{ kategori: 'tilstede', sortering: 'navn' }} endreValg={endre} />)
    expect(screen.getAllByRole('heading', { level: 3 }).map((h) => h.textContent)).toEqual(['Til stede 3', 'Jobber et annet sted 1'])
    // Merknaden er tittelen, klokkeslettet på linje 2 i merket (#1051).
    const kari = celle('f1', I_DAG)
    expect(kari.querySelector('.kalendermerke__navn')?.textContent).toBe('Kurs')
    expect(kari.querySelector('.kalendermerke__tid')?.textContent).toBe('08:00–12:00')
    expect(kari.querySelector('.kalendermerke__merknad, .dag__detalj')).toBeNull()
    // Lise begynner i morgen og står ikke i lista i dag.
    expect(screen.queryByText('Lise Fiktiv')).toBeNull()
    expect(screen.getByText('Per Hansen')).toBeTruthy()
    // Til stede uten status står tomt; bare skjermleseren får «Til stede» i radens navn (Peder 21.12.2026).
    const tilStede = [...document.querySelectorAll('.dag__rad')].filter((r) => r.getAttribute('aria-label')?.includes('Til stede'))
    expect(tilStede.length).toBeGreaterThan(0)
    for (const rad of tilStede) expect(rad.textContent).not.toContain('Til stede')
    fireEvent.change(screen.getByRole('slider', { name: 'Grupper etter' }), { target: { value: '1' } })
    expect(endre).toHaveBeenCalledWith({ kategori: 'stilling', sortering: 'navn' })
    fireEvent.change(screen.getByRole('slider', { name: 'Sorter etter' }), { target: { value: '2' } })
    expect(endre).toHaveBeenLastCalledWith({ kategori: 'tilstede', sortering: 'status' })
  })

  it('A-KAL-02: etter stilling, og en sortering inndelingen ikke tillater, blir alfabetisk', () => {
    const { ctx } = oppsett()
    render(<Dagvisning dag={I_DAG} ctx={ctx} valg={{ kategori: 'stilling', sortering: 'stilling' }} endreValg={vi.fn()} />)
    expect(screen.getAllByRole('heading', { level: 3 }).map((h) => h.textContent)).toEqual(['LIS 3', 'Overlege 1'])
    // Bare Navn og Status ved inndeling etter stilling.
    const sortering = screen.getByRole('slider', { name: 'Sorter etter' })
    expect(sortering.getAttribute('aria-valuetext')).toBe('Navn')
    expect(sortering.getAttribute('max')).toBe('1')
    const rad = celle('f1', I_DAG)
    expect(rad.querySelector('[data-flytt="e1"]')).not.toBeNull()
  })

  it('A-DAG-01: udekket behov står som tekst', () => {
    const { ctx } = oppsett()
    render(<Dagvisning dag={I_DAG} ctx={ctx} valg={{ kategori: 'tilstede', sortering: 'navn' }} endreValg={vi.fn()} />)
    expect(screen.getByText(/Udekket: Vakt 2/)).toBeTruthy()
  })
})

describe('månedsvisningen', () => {
  it('A-KAL-04, A-MRK-04: ett kort per person med én forklaring, og kortet åpner personens boble', async () => {
    const { ctx } = oppsett()
    render(<Manedsvisning dag={I_DAG} ctx={ctx} />)
    const kort = screen.getByRole('button', { name: 'Kari Prøvesen: Vakt 1, Kl. 08:00–12:00 · Kurs' })
    // Ved pekeren bare det som ikke står på kortet (#1051).
    expect(kort.getAttribute('data-hint')).toBe('Kurs · Kl. 08:00–12:00')
    expect(kort.getAttribute('data-flytt')).toBe('e1')
    expect(kort.getAttribute('data-mal-person')).toBe('f1')
    expect(kort.querySelector('[data-hint]')).toBeNull()
    // Statusikonet, så profilbildet (initialene uten bilde, skjult for skjermlesere) og navnet (#701, §10.4).
    expect([...kort.children].slice(0, 3).map((c) => c.className.split(' ')[0])).toEqual(['statusikon', 'kavatar', 'mkort__navn'])
    const avatar = kort.querySelector('.kavatar')!
    expect([avatar.textContent, avatar.getAttribute('aria-hidden'), avatar.hasAttribute('data-liten')]).toEqual(['KP', 'true', true])
    await userEvent.click(kort)
    // Boblen åpnes på statusen kortet viser; vakten kan også merkes for vaktforespørslene (#1242).
    expect(kort.getAttribute('data-oppforing')).toBe('e1')
    expect(ctx.aapne).toHaveBeenCalledWith('f1', I_DAG, kort, { velg: false, omrade: false, oppforing: 'e1' })
    // Hele dagen er slippmål for en datoflytting (uten person).
    expect(kort.closest('.maned__dag')?.getAttribute('data-mal-dato')).toBe(I_DAG)
    expect(kort.closest('.maned__dag')?.hasAttribute('data-mal-person')).toBe(false)
  })

  it('hjørnene nederst følger rammens runding, med og uten helg', () => {
    for (const visHelg of [true, false]) {
      const { ctx } = oppsett({ visHelg })
      render(<Manedsvisning dag={I_DAG} ctx={ctx} />)
      const rammen = document.querySelector<HTMLElement>('.maned')!
      const dagene = [...rammen.children]
      const kolonner = Number(rammen.style.getPropertyValue('--kolonner'))
      expect(kolonner).toBe(visHelg ? 7 : 5)
      // Desember 2026: den siste uka begynner mandag 28. desember.
      expect([...document.querySelectorAll('.maned__dag--hjorne-v')]).toEqual([dagene[dagene.length - kolonner]])
      expect(dagene[dagene.length - kolonner]?.getAttribute('data-mal-dato')).toBe('2026-12-28')
      expect([...document.querySelectorAll('.maned__dag--hjorne-h')]).toEqual([dagene[dagene.length - 1]])
      cleanup()
    }
  })

  it('listen på smal skjerm: den første og den siste dagen følger rammens runding, med og uten helg (#668)', () => {
    // November 2026 begynner søndag 1. og slutter mandag 30.: uten helg er mandag 2. den første i listen.
    for (const [visHelg, topp] of [
      [true, '2026-11-01'],
      [false, '2026-11-02'],
    ] as const) {
      const { ctx } = oppsett({ visHelg })
      render(<Manedsvisning dag="2026-11-15" ctx={ctx} />)
      const dato = (klasse: string) => [...document.querySelectorAll(`.${klasse}`)].map((d) => d.getAttribute('data-mal-dato'))
      expect(dato('maned__dag--listetopp')).toEqual([topp])
      expect(dato('maned__dag--listebunn')).toEqual(['2026-11-30'])
      cleanup()
    }
    // Desember 2026: tirsdag 1. og torsdag 31., også når i dag er den første.
    const { ctx } = oppsett({ today: '2026-12-01' })
    render(<Manedsvisning dag="2026-12-01" ctx={ctx} />)
    const topp = document.querySelector('.maned__dag--listetopp')!
    expect(topp.getAttribute('data-mal-dato')).toBe('2026-12-01')
    expect(topp.classList.contains('idag')).toBe(true)
    expect(document.querySelector('.maned__dag--listebunn')!.getAttribute('data-mal-dato')).toBe('2026-12-31')
  })

  it('A-KAL-04: datoen og uka navigerer, plussknappen åpner boblen uten person', async () => {
    const { ctx } = oppsett()
    render(<Manedsvisning dag={I_DAG} ctx={ctx} />)
    const dag = document.querySelector('[aria-current="date"]') as HTMLElement
    expect(dag.classList.contains('idag')).toBe(true)
    await userEvent.click(within(dag).getByRole('button', { name: 'Tirsdag 29. desember 2026, Udekket: Vakt 2' }))
    expect(ctx.gaa).toHaveBeenCalledWith('dag', I_DAG)
    await userEvent.click(screen.getByRole('button', { name: 'Uke 53, denne uka' }))
    expect(ctx.gaa).toHaveBeenCalledWith('uke', UKA)
    const pluss = within(dag).getByRole('button', { name: 'Legg til status, Tirsdag 29. desember 2026' })
    await userEvent.click(pluss)
    expect(ctx.aapne).toHaveBeenCalledWith(undefined, I_DAG, pluss)
    // Udekket vakt står som en egen plass.
    expect(within(dag).getByRole('button', { name: 'Vakt 2: udekket, Tirsdag 29. desember 2026' })).toBeTruthy()
  })

  it('A-FLT-04: uten helg har måneden ingen lørdag og søndag, og helligdagen står uten kort', () => {
    const { ctx } = oppsett({ visHelg: false })
    render(<Manedsvisning dag={I_DAG} ctx={ctx} />)
    const ukedager = [...document.querySelectorAll('.maned__ukedag')].map((x) => x.textContent)
    expect(ukedager).toEqual(['Man', 'Tir', 'Ons', 'Tor', 'Fre'])
    const nyttar = screen.getByRole('button', { name: /^Fredag 1\. januar 2027/ }).closest('.maned__dag')!
    expect(nyttar.classList.contains('maned__dag--skjult')).toBe(true)
    expect(nyttar.querySelector('.maned__kortene')).toBeNull()
  })

  it('A-FLT-02: Fremhev demper kortene som ikke gjelder', () => {
    const { ctx } = oppsett({ fremhev: [S.vacation] })
    render(<Manedsvisning dag={I_DAG} ctx={ctx} />)
    expect(screen.getByRole('button', { name: /^Kari Prøvesen: Vakt 1/ }).classList.contains('kalendermerke--dempet')).toBe(true)
    // Ferie står samlet under «Fraværende» med antallet (#843).
    expect(screen.getByRole('button', { name: 'Ola Testmann: Ferie' }).classList.contains('kalendermerke--dempet')).toBe(false)
  })
})

describe('tidslinjen (#894)', () => {
  const ar = () => tidslinjevindu(I_DAG)

  it('A-KAL-05, A-DAG-02: vinduet rundt dagen, i dag med aria-current, og overskriftene navigerer', async () => {
    const { ctx } = oppsett()
    const p = ar()
    render(<Tidslinje fra={p.fra} til={p.til} dag={I_DAG} ctx={ctx} onSynlig={vi.fn()} onUtsnitt={vi.fn()} />)
    expect(document.querySelectorAll('[data-dato-hode]')).toHaveLength(303)
    const idag = document.querySelector('th[aria-current="date"]')!
    expect(idag.getAttribute('data-dato-hode')).toBe(I_DAG)
    expect(
      within(idag as HTMLElement)
        .getByRole('button')
        .getAttribute('aria-label'),
    ).not.toMatch(/i dag/i)
    await userEvent.click(screen.getByRole('button', { name: 'Desember 2026' }))
    expect(ctx.gaa).toHaveBeenCalledWith('maned', '2026-12-01')
    await userEvent.click(screen.getByRole('button', { name: 'Uke 53, denne uka' }))
    expect(ctx.gaa).toHaveBeenCalledWith('uke', UKA)
    await userEvent.click(within(idag as HTMLElement).getByRole('button'))
    expect(ctx.gaa).toHaveBeenCalledWith('dag', I_DAG)
  })

  it('A-KAL-05: korte, entydige navn med hele navnet for skjermlesere og i forklaringen', () => {
    const { ctx } = oppsett()
    const p = ar()
    render(<Tidslinje fra={p.fra} til={p.til} dag={I_DAG} ctx={ctx} onSynlig={vi.fn()} onUtsnitt={vi.fn()} />)
    const rad = screen.getByRole('rowheader', { name: /Kari Prøvesen/ })
    expect(rad.getAttribute('data-hint')).toBe('Kari Prøvesen')
    expect(rad.querySelector('span[aria-hidden="true"]:not(.kavatar)')?.textContent).toBe('Kari')
    expect(rad.querySelector('.kun-skjermleser')?.textContent).toBe('Kari Prøvesen')
    // Profilbildet ved navnet, initialene uten bilde (#701, §10.4).
    expect(rad.querySelector('.kavatar[data-liten]')?.textContent).toBe('KP')
  })

  it('#791: de samme korte navnene som i uka og dagen', () => {
    const { ctx } = oppsett({ ekstra: LIKE_FORNAVN })
    const p = ar()
    render(<Tidslinje fra={p.fra} til={p.til} dag={I_DAG} ctx={ctx} onSynlig={vi.fn()} onUtsnitt={vi.fn()} />)
    expect(navnefelt(document, 'tbody th.radhode:not(.kalakt__hode)')).toEqual(ctx.folk.map((x) => [KORTE_NAVN[x.name], x.name]))
  })

  it('A-KAL-08, A-MRK-03: kompakte celler med forklaring, og dager utenfor periodene', () => {
    const { ctx } = oppsett()
    const p = ar()
    render(<Tidslinje fra={p.fra} til={p.til} dag={I_DAG} ctx={ctx} onSynlig={vi.fn()} onUtsnitt={vi.fn()} />)
    const kari = celle('f1', I_DAG)
    expect(kari.querySelector('.kalendermerke--kompakt')?.getAttribute('data-flytt')).toBe('e1')
    // Ved pekeren bare merknaden og klokkeslettet: navnet, datoen og statusen (ikonet) synes (#1051).
    expect(kari.getAttribute('data-hint')).toBe('Kurs · Kl. 08:00–12:00')
    expect(celle('f5', '2026-10-01').getAttribute('aria-label')).toMatch(/Ikke registrert$/)
    expect(celle('f4', '2026-12-30').closest('td')?.classList.contains('utenfor')).toBe(true)
    expect(celle('f1', I_DAG).closest('td')?.classList.contains('denne-uka')).toBe(true)
  })

  it('A-FLT-04: skjult helg tar helger og helligdager ut av året, ikke i dag', () => {
    const lordag = oppsett({ visHelg: false, today: '2026-12-26' })
    const p = ar()
    render(<Tidslinje fra={p.fra} til={p.til} dag={I_DAG} ctx={lordag.ctx} onSynlig={vi.fn()} onUtsnitt={vi.fn()} />)
    const datoer = [...document.querySelectorAll('[data-dato-hode]')].map((x) => x.getAttribute('data-dato-hode'))
    expect(datoer).toContain('2026-12-26')
    expect(datoer).not.toContain('2026-12-27')
    expect(datoer).not.toContain('2026-12-25')
  })

  it('#894: hurtignavigasjonen hopper til en måned i et valgt år, uten «Gå til dato» (#652)', async () => {
    const { ctx } = oppsett()
    const p = ar()
    render(<Tidslinje fra={p.fra} til={p.til} dag={I_DAG} ctx={ctx} onSynlig={vi.fn()} onUtsnitt={vi.fn()} />)
    const hopp = screen.getByRole('group', { name: 'Hopp til måned' })
    const maneder = () => within(hopp).getAllByRole('button', { name: /^Gå til \p{L}+ \d{4}$/u })
    expect(maneder().map((b) => b.textContent)).toEqual(['Jan', 'Feb', 'Mar', 'Apr', 'Mai', 'Jun', 'Jul', 'Aug', 'Sep', 'Okt', 'Nov', 'Des'])
    // Året til den synlige dagen, med måneden som vises og denne måneden markert.
    expect(within(hopp).getByText('2026')).toBeTruthy()
    expect(within(hopp).getByRole('button', { name: 'Gå til desember 2026' }).getAttribute('aria-current')).toBe('date')
    expect(within(hopp).getByRole('button', { name: 'Gå til desember 2026' }).hasAttribute('data-denne')).toBe(true)
    // Årsvelgeren blar uten å rulle; en måned i det valgte året går dit.
    await userEvent.click(within(hopp).getByRole('button', { name: 'Neste år (2027)' }))
    await userEvent.click(within(hopp).getByRole('button', { name: 'Gå til mars 2027' }))
    expect(ctx.gaa).toHaveBeenLastCalledWith('tidslinje', '2027-03-01')
    await userEvent.click(within(hopp).getByRole('button', { name: 'Forrige år (2026)' }))
    await userEvent.click(within(hopp).getByRole('button', { name: 'Forrige år (2025)' }))
    await userEvent.click(within(hopp).getByRole('button', { name: 'Gå til februar 2025' }))
    expect(ctx.gaa).toHaveBeenLastCalledWith('tidslinje', '2025-02-01')
    expect(screen.queryByLabelText('Gå til dato')).toBeNull()
  })

  it('#894: årstallet står i hjørnet, januar har året, og årsskiftet er en linje gjennom dagene', () => {
    const { ctx } = oppsett()
    const p = ar()
    render(<Tidslinje fra={p.fra} til={p.til} dag={I_DAG} ctx={ctx} onSynlig={vi.fn()} onUtsnitt={vi.fn()} />)
    expect(document.querySelector('.rutenett__hjorne .tidslinje__aar')?.textContent).toBe('2026')
    expect(screen.getByRole('button', { name: 'Januar 2027' }).textContent).toBe('Januar 2027')
    expect(screen.getByRole('button', { name: 'Februar 2027' }).textContent).toBe('Februar')
    // Uka over årsskiftet er én celle; linjen står ved den første dagen i det nye året, i overskriftene og radene.
    expect(screen.getByRole('button', { name: 'Uke 53, denne uka' }).closest('th')?.getAttribute('colspan')).toBe('7')
    const skifte = [...document.querySelectorAll('.aarsskifte')]
    expect(skifte.length).toBeGreaterThan(2)
    expect(document.querySelector('[data-dato-hode].aarsskifte')?.getAttribute('data-dato-hode')).toBe('2027-01-01')
    expect(celle('f1', '2027-01-01').closest('td')?.classList.contains('aarsskifte')).toBe(true)
    expect(celle('f1', '2026-12-31').closest('td')?.classList.contains('aarsskifte')).toBe(false)
  })

  it('#894: vinduet står stille til det synlige nærmer seg en ende, regnet fra begge kantene, og hentingen går lenger', () => {
    const v = tidslinjevindu('2026-12-29')
    expect(v).toEqual({ fra: '2026-09-01', til: '2027-06-30' })
    // Minst to hele måneder til begge endene: det samme vinduet (samme objekt, så ingenting tegnes på nytt).
    expect(flyttVindu(v, { fra: '2026-11-01', til: '2027-01-15' })).toBe(v)
    expect(flyttVindu(v, { fra: '2027-03-01', til: '2027-04-30' })).toBe(v)
    // Høyre kant nær slutten: et nytt med mest plass fremover, også når venstre kant står godt inne (bred skjerm).
    expect(flyttVindu(v, { fra: '2027-03-01', til: '2027-05-01' })).toEqual({ fra: '2026-12-01', til: '2027-11-30' })
    const bred = { fra: '2026-12-29', til: '2027-05-10' }
    const ny = flyttVindu(v, bred)
    expect(ny).toEqual({ fra: '2026-09-01', til: '2027-11-30' })
    expect(flyttVindu(ny, bred)).toBe(ny)
    // Venstre kant nær starten: mest plass bakover, over årsskiftet.
    expect(flyttVindu(v, { fra: '2026-10-31', til: '2026-12-15' })).toEqual({ fra: '2026-04-01', til: '2027-03-31' })
    // Det synlige bredere enn vinduet: tre måneder på begge sider.
    expect(flyttVindu(v, { fra: '2026-10-15', til: '2027-05-15' })).toEqual({ fra: '2026-07-01', til: '2027-08-31' })
    expect(flyttVindu(null, { fra: '2027-04-01', til: '2027-04-20' })).toEqual({ fra: '2027-01-01', til: '2027-10-31' })
    // Med en vanlig skjerm holder aktivitetene for vinduet seg innenfor databasens 400 dager i ett kall.
    const a = utvidet(v, 1)
    expect(a).toEqual({ fra: '2026-08-01', til: '2027-07-31' })
    expect((Date.parse(a.til) - Date.parse(a.fra)) / 86_400_000 + 1).toBeLessThanOrEqual(400)
  })

  it('#949: mens rullefeltet dras, står vinduet stille; når det slippes, flyttes det', () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    try {
      const { ctx } = oppsett()
      const p = ar()
      render(<Tidslinje fra={p.fra} til={p.til} dag={I_DAG} ctx={ctx} onSynlig={vi.fn()} onUtsnitt={vi.fn()} />)
      const ramme = document.querySelector<HTMLElement>('.tidslinje__ramme')!
      // Et trykk i innholdet er ikke rullefeltet; et trykk rett på rammen er det, til pekeren slippes.
      fireEvent.pointerDown(document.querySelector('[data-dato-hode]')!)
      expect(ramme.hasAttribute('data-rullefelt')).toBe(false)
      fireEvent.pointerDown(ramme)
      expect(ramme.hasAttribute('data-rullefelt')).toBe(true)
      fireEvent.pointerUp(window)
      expect(ramme.hasAttribute('data-rullefelt')).toBe(false)
      // Uten et sluppet-varsel fra nettleseren: den første pekerbevegelsen uten knapp.
      fireEvent.pointerDown(ramme)
      fireEvent.pointerMove(window, { buttons: 1 })
      expect(ramme.hasAttribute('data-rullefelt')).toBe(true)
      fireEvent.pointerMove(window, { buttons: 0 })
      expect(ramme.hasAttribute('data-rullefelt')).toBe(false)

      // Vinduet: det synlige nær starten ønsker et nytt, men det vises først når rullefeltet er sluppet.
      const v = renderHook(() => useTidslinjevindu('2026-12-29', () => true, true))
      const for_ = v.result.current.vist
      expect(for_).toEqual(tidslinjevindu('2026-12-29'))
      fireEvent.pointerDown(ramme)
      act(() => v.result.current.meld({ fra: '2026-10-01', til: '2026-11-15' }))
      act(() => void vi.advanceTimersByTime(1000))
      expect(v.result.current.vist).toBe(for_)
      fireEvent.pointerUp(window)
      act(() => void vi.advanceTimersByTime(400))
      expect(v.result.current.vist!.fra < for_!.fra).toBe(true)
    } finally {
      vi.useRealTimers()
    }
  })

  it('#974: vinduet sier hvor det venter på data, og om det er et hopp', () => {
    let hentet = false
    const v = renderHook(({ dag }) => useTidslinjevindu(dag, (fra, til) => hentet || (fra >= '2026-09-01' && til <= '2027-06-30'), true), { initialProps: { dag: '2026-12-29' as IsoDate } })
    expect(v.result.current.laster).toBeNull()
    // Det synlige nær slutten: et nytt vindu fremover som ikke er hentet ennå.
    act(() => v.result.current.meld({ fra: '2027-03-01', til: '2027-05-01' }))
    expect(v.result.current.laster).toEqual({ retning: 1, hopp: false })
    // Et hopp til en dato langt bak.
    v.rerender({ dag: '2025-03-03' })
    expect(v.result.current.laster).toEqual({ retning: -1, hopp: true })
    // Når det er hentet, vises det, og ingenting venter.
    hentet = true
    v.rerender({ dag: '2025-03-03' })
    expect(v.result.current.laster).toBeNull()
    expect(v.result.current.vist).toEqual(tidslinjevindu('2025-03-03'))
  })

  it('#974: venteindikatoren står ved kanten som hentes, når rullingen står der eller ved et hopp', () => {
    const { ctx } = oppsett()
    const p = ar()
    // Det er mer å rulle til høyre, og rullingen står ved venstre ende (jsdom ruller ikke).
    const bredde = vi.spyOn(HTMLElement.prototype, 'scrollWidth', 'get').mockReturnValue(5000)
    const synlig = vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(1000)
    try {
      const vis = (laster: { retning: 1 | -1; hopp: boolean } | null) => (
        <Tidslinje fra={p.fra} til={p.til} dag={I_DAG} ctx={ctx} onSynlig={vi.fn()} onUtsnitt={vi.fn()} laster={laster} />
      )
      const { rerender } = render(vis(null))
      const lasting = () => document.querySelector<HTMLElement>('.tidslinje__lasting')
      expect(lasting()).toBeNull()
      // Henter bakover og står ved venstre ende: indikatoren til venstre, som et statusområde.
      rerender(vis({ retning: -1, hopp: false }))
      expect(lasting()?.dataset.side).toBe('venstre')
      expect(lasting()?.querySelector('[role="status"]')).not.toBeNull()
      // Henter fremover, men rullingen står ikke ved høyre ende: ingenting ennå.
      rerender(vis({ retning: 1, hopp: false }))
      expect(lasting()).toBeNull()
      // Et hopp viser den med en gang, på siden det hoppes mot.
      rerender(vis({ retning: 1, hopp: true }))
      expect(lasting()?.dataset.side).toBe('hoyre')
      rerender(vis(null))
      expect(lasting()).toBeNull()
    } finally {
      bredde.mockRestore()
      synlig.mockRestore()
    }
  })

  it('#974: «I dag» ruller dagen i dag til midten av det som synes, andre datoer til venstre kant', () => {
    const { ctx } = oppsett()
    const p = ar()
    const rullet: ScrollToOptions[] = []
    const forrige = Element.prototype.scrollTo
    // Dagene står 30 px brede etter hverandre fra rammens venstre kant, og rammen viser 1000 px.
    const rekt = vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
      const d = (this as HTMLElement).dataset?.datoHode
      const i = d ? (Date.parse(d) - Date.parse(p.fra)) / 86_400_000 : 0
      return { left: i * 30, right: i * 30 + 30, width: d ? 30 : 1000, top: 0, bottom: 0, height: 0, x: i * 30, y: 0, toJSON: () => ({}) } as DOMRect
    })
    const synlig = vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(1000)
    Element.prototype.scrollTo = function (this: Element, o?: ScrollToOptions | number) {
      if (typeof o === 'object') rullet.push(o)
    } as typeof Element.prototype.scrollTo
    const x = (d: IsoDate) => ((Date.parse(d) - Date.parse(p.fra)) / 86_400_000) * 30
    try {
      const vis = (dag: IsoDate, midtstill: number) => (
        <Tidslinje fra={p.fra} til={p.til} dag={dag} ctx={ctx} onSynlig={vi.fn()} onUtsnitt={vi.fn()} midtstill={midtstill} />
      )
      const { rerender } = render(vis('2027-02-01', 0))
      // En dato utenfra: til venstre kant, utenfor sonen der et drag ruller (48 px).
      expect(rullet.at(-1)?.left).toBe(x('2027-02-01') - 48)
      // «I dag»: midt i de 1000 px (dagen er 30 px bred).
      rerender(vis(I_DAG, 1))
      expect(rullet.at(-1)).toEqual({ left: x(I_DAG) - 485, behavior: 'smooth' })
      // «I dag» igjen, også når datoen er den samme.
      const antall = rullet.length
      rerender(vis(I_DAG, 2))
      expect(rullet).toHaveLength(antall + 1)
      expect(rullet.at(-1)?.left).toBe(x(I_DAG) - 485)
      // En annen dato etterpå: til venstre kant igjen.
      rerender(vis('2027-03-01', 2))
      expect(rullet.at(-1)?.left).toBe(x('2027-03-01') - 48)
    } finally {
      Element.prototype.scrollTo = forrige
      rekt.mockRestore()
      synlig.mockRestore()
    }
  })

  it('#894: en dato utenfra rulles fram, og den synlige dagen meldes når rullingen stopper', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    try {
      const { ctx } = oppsett()
      const p = ar()
      const onSynlig = vi.fn()
      const onUtsnitt = vi.fn()
      const rullet: ScrollToOptions[] = []
      const forrige = Element.prototype.scrollTo
      // Dagene står 30 px brede etter hverandre fra rammens venstre kant (jsdom har ingen geometri).
      const rekt = vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
        const d = (this as HTMLElement).dataset?.datoHode
        const i = d ? (Date.parse(d) - Date.parse(p.fra)) / 86_400_000 : 0
        return { left: i * 30, right: i * 30 + 30, width: d ? 30 : 1000, top: 0, bottom: 0, height: 0, x: i * 30, y: 0, toJSON: () => ({}) } as DOMRect
      })
      Element.prototype.scrollTo = function (this: Element, o?: ScrollToOptions | number) {
        if (typeof o === 'object') rullet.push(o)
      } as typeof Element.prototype.scrollTo
      try {
        const { rerender } = render(<Tidslinje fra={p.fra} til={p.til} dag={I_DAG} ctx={ctx} onSynlig={onSynlig} onUtsnitt={onUtsnitt} />)
        // Ved åpning: til dagen, uten myk rulling.
        expect(rullet.at(-1)?.behavior).toBe('auto')
        // En annen dag i det samme vinduet: mykt.
        rerender(<Tidslinje fra={p.fra} til={p.til} dag="2027-02-01" ctx={ctx} onSynlig={onSynlig} onUtsnitt={onUtsnitt} />)
        expect(rullet.at(-1)?.behavior).toBe('smooth')
        // Rullingen stopper: dagen ved venstre kant meldes én gang (rullingen står stille i jsdom, så det er den andre:
        // den synlige dagen står utenfor sonen der et drag ruller).
        fireEvent.scroll(document.querySelector('.tidslinje__ramme')!)
        vi.advanceTimersByTime(200)
        expect(onSynlig).toHaveBeenCalledTimes(1)
        expect(onSynlig).toHaveBeenLastCalledWith(addDays(p.fra, 1))
        // Det synlige meldes til vinduet (i hver bilderute mens det rulles, og når det stopper).
        expect(onUtsnitt).toHaveBeenLastCalledWith(expect.objectContaining({ fra: addDays(p.fra, 1) }))
        // Den meldte dagen tilbake fra kalenderen rulles ikke på nytt.
        const antall = rullet.length
        rerender(<Tidslinje fra={p.fra} til={p.til} dag={addDays(p.fra, 1)} ctx={ctx} onSynlig={onSynlig} onUtsnitt={onUtsnitt} />)
        expect(rullet).toHaveLength(antall)
      } finally {
        Element.prototype.scrollTo = forrige
        rekt.mockRestore()
      }
    } finally {
      vi.useRealTimers()
    }
  })

  it('#646: pekeren på en celle markerer raden til venstre med navnet og kolonnen over med datoen, ikke mer', () => {
    const { state, ctx } = oppsett()
    const p = ar()
    render(<Tidslinje fra={p.fra} til={p.til} dag={I_DAG} ctx={ctx} onSynlig={vi.fn()} onUtsnitt={vi.fn()} />)
    const merket = () => [...document.querySelectorAll('[data-sikte]')]
    const [forste, andre, tredje] = state.people as [Person, Person, Person, ...Person[]]
    const td = (id: string, d: IsoDate) => celle(id, d).closest('td')!
    const dagnr = [...document.querySelectorAll('[data-dato-hode]')].findIndex((x) => x.getAttribute('data-dato-hode') === I_DAG)

    fireEvent.pointerOver(celle(andre.id, I_DAG).firstElementChild ?? celle(andre.id, I_DAG))
    const radhode = screen.getByRole('rowheader', { name: new RegExp(andre.name) })
    const hode = document.querySelector(`[data-dato-hode="${I_DAG}"]`)!
    expect(radhode.hasAttribute('data-sikte')).toBe(true)
    expect(hode.hasAttribute('data-sikte')).toBe(true)
    expect(td(andre.id, p.fra).hasAttribute('data-sikte')).toBe(true)
    expect(td(forste.id, I_DAG).hasAttribute('data-sikte')).toBe(true)
    // Ikke cellen selv, ikke til høyre, ikke under og ikke andre rader og kolonner.
    for (const [id, d] of [[andre.id, I_DAG], [andre.id, '2026-12-30'], [tredje.id, I_DAG], [forste.id, '2026-12-28']] as const) {
      expect(td(id, d).hasAttribute('data-sikte')).toBe(false)
    }
    expect(merket()).toHaveLength(1 + dagnr + 1 + 1)

    // Til en annen celle: det forrige siktet forsvinner.
    fireEvent.pointerOver(celle(forste.id, p.fra))
    expect(merket()).toEqual([document.querySelector(`[data-dato-hode="${p.fra}"]`), screen.getByRole('rowheader', { name: new RegExp(forste.name) })])

    // Overskriftene og navnet gir ikke noe sikte, og heller ikke når pekeren forlater tabellen.
    fireEvent.pointerOver(hode)
    expect(merket()).toHaveLength(0)
    fireEvent.pointerOver(celle(tredje.id, I_DAG))
    expect(merket().length).toBeGreaterThan(0)
    fireEvent.pointerLeave(screen.getByRole('table'))
    expect(merket()).toHaveLength(0)
  })

  it('#646: den siste aktive interaksjonen styrer siktet: tastaturfokuset med pekeren parkert, og en ekte pekerbevegelse igjen', () => {
    const { state, ctx } = oppsett()
    const p = ar()
    render(<Tidslinje fra={p.fra} til={p.til} dag={I_DAG} ctx={ctx} onSynlig={vi.fn()} onUtsnitt={vi.fn()} />)
    const [forste, andre, tredje] = state.people as [Person, Person, Person, ...Person[]]
    /** Hvem og hvilken dag siktet gjelder: radhodet og datooverskriften som er merket. */
    const sikte = () => ({
      navn: document.querySelector('tbody th[data-sikte] .kun-skjermleser')?.textContent ?? null,
      dato: document.querySelector('[data-dato-hode][data-sikte]')?.getAttribute('data-dato-hode') ?? null,
    })
    const B = '2026-12-31'

    fireEvent.pointerMove(celle(andre.id, I_DAG), { clientX: 10, clientY: 10 })
    expect(sikte()).toEqual({ navn: andre.name, dato: I_DAG })
    // Tastaturet flytter fokuset mens pekeren står stille over den første cellen.
    celle(tredje.id, B).focus()
    expect(sikte()).toEqual({ navn: tredje.name, dato: B })
    // Rulling legger en annen celle under den stille pekeren: det tar ikke styringen.
    fireEvent.pointerOver(celle(forste.id, I_DAG))
    fireEvent.pointerMove(celle(forste.id, I_DAG), { clientX: 10, clientY: 10 })
    expect(sikte()).toEqual({ navn: tredje.name, dato: B })
    // En ekte bevegelse gir pekeren styringen tilbake.
    fireEvent.pointerMove(celle(forste.id, I_DAG), { clientX: 30, clientY: 12 })
    expect(sikte()).toEqual({ navn: forste.name, dato: I_DAG })
    // Pekeren går ut: fokuset tar over igjen, og når fokuset også går ut, er siktet borte.
    fireEvent.pointerLeave(screen.getByRole('table'))
    expect(sikte()).toEqual({ navn: tredje.name, dato: B })
    celle(tredje.id, B).blur()
    expect(document.querySelectorAll('[data-sikte]')).toHaveLength(0)
  })

  describe('#859: radhøyden og zoomen huskes på enheten', () => {
    afterEach(() => localStorage.clear())
    const ramme = () => document.querySelector<HTMLElement>('.tidslinje__ramme')!
    const faktor = (navn: string) => ramme().style.getPropertyValue(navn)

    it('høydehåndtaket under rammen gjør radene høyere, fra standarden til tre ganger den, og huskes', () => {
      const { ctx } = oppsett()
      const p = ar()
      const { unmount } = render(<Tidslinje fra={p.fra} til={p.til} dag={I_DAG} ctx={ctx} onSynlig={vi.fn()} onUtsnitt={vi.fn()} />)
      expect(faktor('--tidslinje-hoyde')).toBe('1')
      const handtak = screen.getByRole('separator', { name: 'Radhøyde i tidslinjen' })
      // Håndtaket står under rammen, ikke inni den, og overskriftsradene får ikke faktoren.
      expect(ramme().contains(handtak)).toBe(false)
      expect(handtak.getAttribute('aria-valuetext')).toBe('100 prosent')
      fireEvent.keyDown(handtak, { key: 'End' })
      fireEvent.keyUp(handtak, { key: 'End' })
      expect(faktor('--tidslinje-hoyde')).toBe('3')
      expect(handtak.getAttribute('aria-valuetext')).toBe('300 prosent')
      expect(localStorage.getItem('personal.kalender.tidslinje.radhoyde')).toBe('3')
      unmount()
      render(<Tidslinje fra={p.fra} til={p.til} dag={I_DAG} ctx={ctx} onSynlig={vi.fn()} onUtsnitt={vi.fn()} />)
      expect(faktor('--tidslinje-hoyde')).toBe('3')
      const igjen = screen.getByRole('separator', { name: 'Radhøyde i tidslinjen' })
      fireEvent.keyDown(igjen, { key: 'Home' })
      fireEvent.keyUp(igjen, { key: 'Home' })
      expect(faktor('--tidslinje-hoyde')).toBe('1')
      expect(localStorage.getItem('personal.kalender.tidslinje.radhoyde')).toBe('1')
    })

    it('et drag i tidsradene zoomer (ned: bredere, opp: smalere) uten å åpne dagen; et klikk åpner den fortsatt', () => {
      const { ctx } = oppsett()
      const p = ar()
      render(<Tidslinje fra={p.fra} til={p.til} dag={I_DAG} ctx={ctx} onSynlig={vi.fn()} onUtsnitt={vi.fn()} />)
      const dag = within(document.querySelector<HTMLElement>(`[data-dato-hode="${I_DAG}"]`)!).getByRole('button')
      const dra = (fra: { clientX: number; clientY: number }, til: { clientX: number; clientY: number }) => {
        fireEvent.pointerDown(dag, { ...fra, button: 0 })
        fireEvent.pointerMove(dag, til)
        fireEvent.pointerUp(dag, til)
        fireEvent.click(dag, til)
      }
      dra({ clientX: 100, clientY: 10 }, { clientX: 100, clientY: 10 + ZOOMLENGDE })
      expect(Number(faktor('--tidslinje-bredde'))).toBeCloseTo(Math.E, 1)
      expect(Number(localStorage.getItem('personal.kalender.tidslinje.kolonnebredde'))).toBeCloseTo(Math.E, 1)
      expect(ctx.gaa).not.toHaveBeenCalled()
      // Opp zoomer ut, men aldri smalere enn standarden.
      dra({ clientX: 100, clientY: 400 }, { clientX: 140, clientY: 0 })
      expect(faktor('--tidslinje-bredde')).toBe('1')
      expect(ctx.gaa).not.toHaveBeenCalled()
      // Et trykk uten bevegelse er et vanlig klikk.
      dra({ clientX: 100, clientY: 10 }, { clientX: 101, clientY: 11 })
      expect(ctx.gaa).toHaveBeenCalledWith('dag', I_DAG)
    })
  })

  it('#859: zoomen og panoreringen holder dagen under pekeren', () => {
    expect(zoomet(1, 0)).toBe(1)
    expect(zoomet(2, -ZOOMLENGDE * 10)).toBe(KOLONNEBREDDE.minst)
    expect(zoomet(2, ZOOMLENGDE * 10)).toBe(KOLONNEBREDDE.mest)
    // Dagen begynner 600 px inn i innholdet og er 40 px bred; pekeren tok tak midt i den og står 300 px inn i rammen.
    expect(rullFor(600, 40, 0.5, 300)).toBe(320)
    // Dobbelt så brede dager (dagen begynner nå 1200 px inn): det samme punktet står fortsatt under pekeren.
    expect(rullFor(1200, 80, 0.5, 300)).toBe(940)
    // Pekeren flyttet 100 px til høyre: året følger den.
    expect(rullFor(600, 40, 0.5, 400)).toBe(220)
    // Forbi begynnelsen av året stanser rullingen.
    expect(rullFor(100, 40, 0, 400)).toBe(0)
    expect(klemSkala(RADHOYDE, Number('tull'))).toBe(1)
    expect(klemSkala(RADHOYDE, 2.3456)).toBe(2.35)
  })

  it('#859: zoomen tar tak i dagen under pekeren, eller den nærmeste', () => {
    const r = document.createElement('div')
    const dager = [0, 1, 2].map((i) => {
      const th = document.createElement('th')
      th.dataset.datoHode = `2026-12-0${i + 1}`
      th.getBoundingClientRect = () => ({ left: 100 + i * 40, width: 40, right: 140 + i * 40 }) as DOMRect
      r.append(th)
      return th
    })
    expect(dagUnder(r, 150)).toEqual({ dag: dager[1], andel: 0.25 })
    expect(dagUnder(r, 20)).toEqual({ dag: dager[0], andel: 0 })
    expect(dagUnder(r, 900)).toEqual({ dag: dager[2], andel: 1 })
    expect(dagUnder(document.createElement('div'), 10)).toBeNull()
  })
})

describe('sammenhengende statuser (#843, personal-aktiviteter.md §14.3)', () => {
  const dager = (fra: IsoDate, til: IsoDate) => {
    const ut: IsoDate[] = []
    for (let d = fra; d <= til; d = addDays(d, 1)) ut.push(d)
    return ut
  }
  const serie = (personId: string, statusId: string, serieId: string, fra: IsoDate, til: IsoDate): CalendarEntry[] =>
    dager(fra, til).map((date) => ({ id: `${serieId}-${date}`, personId, date, statusId, ruleVersion: 1, series: serieId }))
  // Siri er borte hele uka og lenger, Ola ønsker fri hele uka, Kari har ferie to enkeltdager og Per er borte i dag.
  const registreringer = [
    ...serie('f3', S.away, 'borte', UKA, '2027-01-08'),
    ...serie('f2', S.wishOff, 'onske', UKA, '2027-01-03'),
    { id: 'k1', personId: 'f1', date: I_DAG, statusId: S.vacation, ruleVersion: 1 },
    { id: 'k2', personId: 'f1', date: '2026-12-30', statusId: S.vacation, ruleVersion: 1 },
    { id: 'p1', personId: 'f4', date: I_DAG, statusId: S.away, ruleVersion: 1 },
  ]

  it('A-PER-03: uka har én pille per periode med slutten når den går forbi uka, og de som er borte hele uka nederst', () => {
    const { ctx } = oppsett({ registreringer })
    render(<Ukevisning fra={UKA} ctx={ctx} />)
    const rader = [...document.querySelectorAll('tbody tr')]
    const skille = rader.findIndex((r) => r.classList.contains('rutenett__skille'))
    expect(rader[skille]!.textContent).toBe('Borte hele uken')
    const navn = (r: Element) => r.querySelector('th.radhode .kun-skjermleser')?.textContent ?? r.querySelector('th.radhode')?.textContent ?? ''
    expect(rader.slice(skille + 1).map(navn).join()).toMatch(/Siri/)
    // Bare ønsker flytter ingen.
    expect(rader.slice(0, skille).map(navn).join()).toMatch(/Ola/)
    const siri = celle('f3', UKA).closest('tr')!
    // Én pille i den første cellen, over hele uka, og cellene uten skillelinjer imellom (#849).
    const piller = siri.querySelectorAll('.statuspille')
    expect(piller).toHaveLength(1)
    expect(piller[0]!.textContent).toMatch(/^Borte.*T\.o\.m\. 8\. jan/)
    expect(piller[0]!.hasAttribute('data-videre')).toBe(true)
    // Slutten synes fordi pillen går videre (målingen setter `data-utenfor`).
    expect(piller[0]!.hasAttribute('data-utenfor')).toBe(true)
    const celler = [...siri.querySelectorAll('td')]
    expect(celler.map((td) => [td.classList.contains('pille-venstre'), td.classList.contains('pille-hoyre')])).toEqual(celler.map((_, i) => [i > 0, i < celler.length - 1]))
    // Ønsket slutter i uka: én pille, og slutten står ikke (den synes).
    const ola = celle('f2', UKA).closest('tr')!.querySelectorAll('.statuspille')
    expect([ola.length, ola[0]!.hasAttribute('data-utenfor')]).toEqual([1, false])
    // To enkeltdager på rad uten serie er også ett forløp, og dermed én pille (#864: perioden er forløpet).
    const kari = celle('f1', I_DAG).closest('tr')!.querySelectorAll('.statuspille')
    expect([kari.length, kari[0]!.textContent]).toEqual([1, expect.stringMatching(/^Ferie/)])
    // Én dag er ingen pille.
    expect(celle('f4', I_DAG).closest('tr')!.querySelector('.statuspille')).toBeNull()
  })

  it('#1051: merknaden som er pillens tittel, står i forklaringen på alle dagene når tittelen ikke får plass', () => {
    const kurs = { note: 'Kurs i Oslo' }
    const { ctx } = oppsett({
      registreringer: [
        { id: 'k1', personId: 'f1', date: I_DAG, statusId: S.vacation, ruleVersion: 1, ...kurs },
        { id: 'k2', personId: 'f1', date: '2026-12-30', statusId: S.vacation, ruleVersion: 1, ...kurs },
      ],
    })
    const proto = HTMLElement.prototype
    const gammel = Object.getOwnPropertyDescriptor(proto, 'offsetTop')
    let brutt = false
    Object.defineProperty(proto, 'offsetTop', {
      configurable: true,
      get(this: HTMLElement) {
        return brutt && this.classList.contains('statuspille__navn') ? 32 : 0
      },
    })
    try {
      render(<Ukevisning fra={UKA} ctx={ctx} />)
      const dager = [celle('f1', I_DAG), celle('f1', '2026-12-30')]
      expect(dager[0]!.querySelector('.statuspille__navn')?.textContent).toBe('Kurs i Oslo')
      // Tittelen synes: ingen forklaring.
      expect(dager.map((d) => [d.hasAttribute('data-tittel-vist'), forklaringstekst(d) ?? ''])).toEqual([
        [true, ''],
        [true, ''],
      ])
      // Tittelen er brutt ned og skjult: merknaden står i forklaringen på begge dagene.
      brutt = true
      malPiller(dager[0]!.closest<HTMLElement>('table')!.parentElement!)
      expect(dager.map((d) => [d.hasAttribute('data-tittel-vist'), forklaringstekst(d)])).toEqual([
        [false, 'Kurs i Oslo'],
        [false, 'Kurs i Oslo'],
      ])
    } finally {
      if (gammel) Object.defineProperty(proto, 'offsetTop', gammel)
      else delete (proto as unknown as Record<string, unknown>).offsetTop
    }
  })

  it('A-FLT-02 (#1069): prikken for merknaden i en pille dempes med pillen når Fremhev ikke gjelder den', () => {
    const registreringer = [
      { id: 'k1', personId: 'f1', date: I_DAG, statusId: S.vacation, ruleVersion: 1, note: 'Kurs i Oslo' },
      { id: 'k2', personId: 'f1', date: '2026-12-30', statusId: S.vacation, ruleVersion: 1 },
    ]
    const prikk = () => celle('f1', I_DAG).querySelector('.statuspille__prikk')!
    const dempet = (x: Element) => x.classList.contains('kalendermerke--dempet')
    const { ctx } = oppsett({ registreringer, fremhev: [S.away] })
    const { unmount } = render(<Ukevisning fra={UKA} ctx={ctx} />)
    expect([dempet(celle('f1', I_DAG).querySelector('.statuspille')!), dempet(prikk())]).toEqual([true, true])
    unmount()
    render(<Ukevisning fra={UKA} ctx={oppsett({ registreringer, fremhev: [S.vacation] }).ctx} />)
    expect([dempet(celle('f1', I_DAG).querySelector('.statuspille')!), dempet(prikk())]).toEqual([false, false])
  })

  it('A-PER-03 (#849): en pille som fortsetter forbi kanten over tomme fridager, går ut til kanten', () => {
    // Opplæring torsdag og fredag i en uke der lørdag og søndag er tomme brodager, og forløpet fortsetter uka etter.
    const dager = Array.from({ length: 7 }, (_, i) => addDays(UKA, i))
    const status = (d: IsoDate) => ({ type: 'status', entry: { personId: 'f1', date: d, statusId: S.training, series: 's1' }, def: { id: S.training, name: 'Opplæring' } })
    const infos = dager.map((d, i) => (i < 3 ? { type: 'tilstede' } : i < 5 ? status(d) : { type: 'fri', bro: true })) as never[]
    const plasser = (til: IsoDate) => pilleplasser(infos, dager, 'f1', { forlop: () => ({ status: S.training, fra: dager[3]!, til }) }, I_DAG)
    const videre = plasser(addDays(UKA, 11))
    expect([...videre].map(([i, x]) => [i, x.del, x.lengde, !!x.videre])).toEqual([
      [3, 'start', 4, true],
      [4, 'midt', 4, true],
      [5, 'midt', 4, true],
      [6, 'slutt', 4, true],
    ])
    // Slutter forløpet fredag, slutter pillen der.
    expect([...plasser(dager[4]!)].map(([i, x]) => [i, x.lengde, !!x.videre])).toEqual([
      [3, 2, false],
      [4, 2, false],
    ])
  })

  it('#989: en periode i fortiden er én pille over helgene, som i fremtiden, også fra før oppsettet fikk perioder over fridagene', () => {
    // Tre uker med Opplæring i november, før versjonen som gjør at periodene går over fridagene (fra 9. des.).
    const fra = '2026-11-02'
    const dager = Array.from({ length: 19 }, (_, i) => addDays(fra, i)).filter((d) => weekdayIndex(d) < 5)
    const registreringer = dager.map((date) => ({ id: `o-${date}`, personId: 'f1', date, statusId: S.training, ruleVersion: 1, series: 'opplaering' }))
    const { state, ctx } = oppsett({ registreringer })
    const na = { ...state.rules, periodsBridgeDaysOff: true, version: 2, effectiveFrom: '2026-12-09' }
    const nyere: PlannerState = { ...state, rules: na, ruleVersions: [{ ...state.rules, version: 1, effectiveFrom: '2000-01-01' }], ruleVersionSeq: 2 }
    kal.verdi = { ...(kal.verdi as object), state: nyere }
    const bro = periodenesBrodager(nyere, I_DAG)
    const forlop: Cellehandlinger['forlop'] = (id, d) => forlopRundt({ status: (x) => entryAt(nyere, id, x)?.statusId, fra: '2026-10-01', til: '2026-12-31', bro }, d)
    render(<Ukevisning fra={addDays(fra, 7)} ctx={{ ...ctx, forlop }} />)
    // Den midterste uka: én pille over alle sju dagene, også lørdag og søndag, og videre på begge sider.
    const rad = celle('f1', addDays(fra, 7)).closest('tr')!
    expect(rad.querySelectorAll('.statuspille')).toHaveLength(1)
    const celler = [...rad.querySelectorAll('td')]
    expect(celler.map((td) => [td.classList.contains('pille-venstre'), td.classList.contains('pille-hoyre')])).toEqual(celler.map((_, i) => [i > 0, i < celler.length - 1]))
  })

  it('#951: to registreringer over helgen som ikke er én periode, er ingen pille, heller ikke med helgen skjult', () => {
    // Hjemmekontor fredag og mandag uten serie; forløpene er fredag og mandag hver for seg.
    const fre = addDays(UKA, 4)
    const man = addDays(UKA, 7)
    const status = (d: IsoDate) => ({ type: 'status', entry: { personId: 'f1', date: d, statusId: S.homeOffice }, def: { id: S.homeOffice, name: 'Hjemmekontor' } })
    const forlop = (_: string, d: IsoDate) => ({ status: S.homeOffice, fra: d, til: d })
    // Med helgen: fredag, to tomme brodager og mandag.
    const medHelg = [fre, addDays(fre, 1), addDays(fre, 2), man]
    const infos = medHelg.map((d, i) => (i === 0 || i === 3 ? status(d) : { type: 'fri', bro: true })) as never[]
    expect([...pilleplasser(infos, medHelg, 'f1', { forlop }, I_DAG)]).toEqual([])
    // Helgen skjult: fredag og mandag ved siden av hverandre.
    expect([...pilleplasser([status(fre), status(man)] as never[], [fre, man], 'f1', { forlop }, I_DAG)]).toEqual([])
    // Er de ett forløp (minst to arbeidsdager på hver side), er de én pille som før.
    const ett = () => ({ status: S.homeOffice, fra: fre, til: man })
    expect([...pilleplasser([status(fre), status(man)] as never[], [fre, man], 'f1', { forlop: ett }, I_DAG)].map(([i, x]) => [i, x.del])).toEqual([
      [0, 'start'],
      [1, 'slutt'],
    ])
  })

  it('A-PER-03 (#849): målingen av pillene leser alt før den skriver, og skriver ingenting som er uendret', () => {
    const { ctx } = oppsett({ registreringer })
    render(<Ukevisning fra={UKA} ctx={ctx} />)
    const ramme = document.querySelector<HTMLElement>('[data-rull]')!
    expect(ramme.querySelectorAll('.statuspille').length).toBeGreaterThan(1)
    const logg: string[] = []
    const rect = { left: 0, right: 100, top: 0, bottom: 20, width: 100, height: 20, x: 0, y: 0, toJSON: () => ({}) }
    const les = vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(() => (logg.push('les'), rect as DOMRect))
    const opprinnelig = CSSStyleDeclaration.prototype.setProperty
    const skriv = vi.spyOn(CSSStyleDeclaration.prototype, 'setProperty').mockImplementation(function (this: CSSStyleDeclaration, ...a: Parameters<CSSStyleDeclaration['setProperty']>) {
      logg.push('skriv')
      return opprinnelig.apply(this, a)
    })
    try {
      malPiller(ramme)
      // Omgangene: lesing, skriving, lesing, skriving, uansett antallet piller.
      expect(logg.filter((x, i) => x !== logg[i - 1])).toEqual(['les', 'skriv', 'les', 'skriv'])
      logg.length = 0
      malPiller(ramme)
      expect(logg).not.toContain('skriv')
    } finally {
      les.mockRestore()
      skriv.mockRestore()
    }
  })

  it('A-PER-03: dagen viser når fraværet slutter, ikke for en enkeltdag', () => {
    const { ctx } = oppsett({ registreringer })
    render(<Dagvisning dag={I_DAG} ctx={ctx} valg={{ kategori: 'tilstede', sortering: 'navn' }} endreValg={vi.fn()} />)
    expect(celle('f3', I_DAG).textContent).toMatch(/t\.o\.m\. 8\. jan/)
    expect(celle('f2', I_DAG).textContent).toMatch(/t\.o\.m\. 3\. jan/)
    expect(celle('f1', I_DAG).textContent).toMatch(/t\.o\.m\. 30\. des/)
    expect(celle('f4', I_DAG).textContent).not.toMatch(/t\.o\.m\./)
  })

  it('A-PER-03: dagen sier ikke slutten på periodens siste dag (#1021)', () => {
    const { ctx } = oppsett({ registreringer })
    render(<Dagvisning dag="2026-12-30" ctx={ctx} valg={{ kategori: 'tilstede', sortering: 'navn' }} endreValg={vi.fn()} />)
    // Ferien til f1 er 29.–30. desember: den 30. står bare «Ferie».
    expect(celle('f1', '2026-12-30').textContent).toMatch(/Ferie/)
    expect(celle('f1', '2026-12-30').textContent).not.toMatch(/t\.o\.m\./)
    expect(celle('f3', '2026-12-30').textContent).toMatch(/t\.o\.m\. 8\. jan/)
  })

  it('A-PER-03: måneden samler fraværet som ikoner med antall, og et navn åpner den vanlige boblen', async () => {
    const { ctx } = oppsett({ registreringer })
    render(<Manedsvisning dag={I_DAG} ctx={ctx} />)
    const dag = document.querySelector<HTMLElement>(`.maned__dag[data-mal-dato="${I_DAG}"]`)!
    const gruppe = [...dag.querySelectorAll('.maned__gruppe')].find((g) => g.querySelector('.maned__gruppenavn')?.textContent === 'Fraværende')!
    const antall = [...gruppe.querySelectorAll('.mklynge')].map((k) => [k.getAttribute('aria-label'), k.querySelector('.mklynge__antall')?.textContent])
    expect(antall).toEqual(
      expect.arrayContaining([
        [expect.stringMatching(/^Borte: /), '2'],
        [expect.stringMatching(/: Ferie$/), '1'],
        [expect.stringMatching(/: Ønske om fri$/), '1'],
      ]),
    )
    const borte = [...gruppe.querySelectorAll<HTMLElement>('.mklynge')].find((k) => k.getAttribute('aria-label')!.startsWith('Borte'))!
    // Ved pekeren bare hvem: ikonet viser statusen og tallet hvor mange (#1051).
    expect(borte.getAttribute('data-hint')).toBe('Per, Siri')
    await userEvent.click(borte)
    await userEvent.click(within(document.querySelector<HTMLElement>('.mklynge__boble')!).getByRole('button', { name: /Siri Eksempel/ }))
    expect(ctx.aapne).toHaveBeenCalledWith('f3', I_DAG, borte)
  })
})

describe('filtrene', () => {
  function filtre(start: Partial<Filter> = {}) {
    const { state } = oppsett()
    let filter: Filter = { fremhev: [], skjult: [], helg: null, ...start }
    const settFilter = vi.fn((f: Filter | ((f: Filter) => Filter)) => {
      filter = typeof f === 'function' ? f(filter) : f
    })
    const vis = () => render(<Filtervalg filter={filter} settFilter={settFilter} folk={state.people} statuser={state.rules.statuses.filter((s) => s.active)} />)
    return { vis, settFilter, filter: () => filter }
  }

  it('A-FLT-02: Fremhev har Nullstill øverst og avkrysning av flere statuser', async () => {
    const f = filtre()
    f.vis()
    await userEvent.click(screen.getByRole('button', { name: 'Fremhev' }))
    const boble = screen.getByRole('dialog', { name: 'Fremhev statuser' })
    const topp = boble.querySelector('.avkrysningsliste__topp')!
    expect(within(topp as HTMLElement).getByRole('button', { name: 'Nullstill' })).toHaveProperty('disabled', true)
    expect(boble.querySelector('.avkrysningsliste__liste')?.contains(topp)).toBe(false)
    await userEvent.click(within(boble).getByRole('checkbox', { name: 'Ferie' }))
    await userEvent.click(within(boble).getByRole('checkbox', { name: 'Vakt 1' }))
    expect(f.filter().fremhev).toEqual([S.vacation, S.duty1])
  })

  it('A-FLT-03, A-FLT-04: Vis alle og Skjul alle øverst, og hele stillingen på én gang', async () => {
    const f = filtre({ skjult: ['f1'] })
    f.vis()
    await userEvent.click(screen.getByRole('button', { name: '4 av 5 medarbeidere' }))
    const boble = screen.getByRole('dialog', { name: 'Vis medarbeidere' })
    await userEvent.click(within(boble).getByRole('button', { name: 'Skjul alle' }))
    expect(new Set(f.filter().skjult)).toEqual(new Set(['f1', 'f2', 'f3', 'f4', 'f5']))
    await userEvent.click(within(boble).getByRole('button', { name: 'Vis alle' }))
    expect(f.filter().skjult).toEqual([])
    // LIS: Kari er skjult, så stillingen står delvis; et trykk skjuler hele stillingen.
    const lis = within(boble).getByRole('checkbox', { name: 'LIS' }) as HTMLInputElement
    expect(lis.indeterminate).toBe(true)
    await userEvent.click(lis)
    expect(new Set(f.filter().skjult)).toEqual(new Set(['f1', 'f3', 'f4']))
  })
})

describe('tittelen og forklaringen ved pekeren (#1051)', () => {
  it('tittelen er merknaden når statusen har en, ellers statusnavnet; klokkeslettet står for seg', () => {
    expect(visning.statustittel({ name: 'Møte' }, { note: 'Evalueringskollegium' })).toBe('Evalueringskollegium')
    expect(visning.statustittel({ name: 'Møte' }, { note: '  ' })).toBe('Møte')
    expect(visning.statustittel({ name: 'Møte' }, undefined)).toBe('Møte')
    expect(visning.klokkeslett({ time: { start: 810, end: 900 } })).toBe('13:30–15:00')
    expect(visning.klokkeslett({})).toBeUndefined()
  })

  it('forklaringen sier bare det som ikke synes, og ingenting når alt synes', () => {
    const mote = { navn: 'Møte', merknad: 'Evalueringskollegium', tid: 'Kl. 13:30–15:00' }
    const alt = { ikon: true, tittel: true, tid: true }
    expect(visning.skjultForklaring([{ ...mote, synlig: alt }])).toBeUndefined()
    expect(visning.skjultForklaring([{ ...mote, synlig: { ...alt, tid: false } }])).toBe('Kl. 13:30–15:00')
    expect(visning.skjultForklaring([{ ...mote, synlig: { ...alt, tittel: false, tid: false } }])).toBe('Evalueringskollegium · Kl. 13:30–15:00')
    // Uten merknad er tittelen statusnavnet, som ikonet alt viser.
    expect(visning.skjultForklaring([{ navn: 'Hjemmekontor', synlig: { ...alt, tittel: false } }])).toBeUndefined()
    // En status samlet i «+N»: navnet også, og en linje per status.
    expect(
      visning.skjultForklaring([
        { navn: 'Hjemmekontor', synlig: { ikon: true, tittel: false, tid: false } },
        { navn: 'Møte', synlig: { ikon: false, tittel: false, tid: false } },
      ]),
    ).toBe('Møte')
    expect(visning.skjultForklaring([{ navn: 'Vakt 1', laast: true, konflikt: 'I konflikt med Vakt 2 i kladden', synlig: { ...alt, tittel: false } }])).toBe(
      'Låst · I konflikt med Vakt 2 i kladden',
    )
  })
})

describe('egen rad øverst (#901, MR)', () => {
  /** Personene i radene i rekkefølge, og hvem som har `data-meg`. */
  const rekkefolge = () =>
    [...document.querySelectorAll<HTMLTableRowElement>('tbody tr')]
      .map((r) => ({ id: r.querySelector<HTMLElement>('[data-mal-person]')?.dataset.malPerson ?? (r.classList.contains('rutenett__skille') ? '—' : null), meg: r.hasAttribute('data-meg') }))
      .filter((r) => r.id)

  it('megForst flytter bare egen medarbeider først og lar de andre stå som de sto', () => {
    const folk = [{ id: 'a' }, { id: 'b' }, { id: 'c' }]
    expect(visning.megForst(folk, 'c').map((p) => p.id)).toEqual(['c', 'a', 'b'])
    expect(visning.megForst(folk, 'b').map((p) => p.id)).toEqual(['b', 'a', 'c'])
    expect(visning.megForst(folk, 'a').map((p) => p.id)).toEqual(['a', 'b', 'c'])
    expect(visning.megForst(folk, 'x').map((p) => p.id)).toEqual(['a', 'b', 'c'])
    expect(visning.megForst(folk, null).map((p) => p.id)).toEqual(['a', 'b', 'c'])
    expect(visning.megForst(folk, 'c')).not.toBe(folk)
  })

  it('uka: egen rad øverst og merket, de andre i samme rekkefølge, og Tab og piltastene begynner der', () => {
    const { ctx } = oppsett({ meg: 'f4', role: 'reader' })
    render(<Ukevisning fra={UKA} ctx={ctx} />)
    expect(rekkefolge()).toEqual(['f4', 'f1', 'f2', 'f3', 'f5'].map((id) => ({ id, meg: id === 'f4' })))
    expect(celle('f4', UKA).dataset.rad).toBe('0')
    expect(celle('f1', UKA).dataset.rad).toBe('1')
  })

  it('uka: egen rad står øverst også når man selv er borte hele uken; de andre som er borte, står under skillet', () => {
    const borte = (personId: string): CalendarEntry[] =>
      ['2026-12-28', '2026-12-29', '2026-12-30', '2026-12-31', '2027-01-01', '2027-01-02', '2027-01-03'].map((date) => ({ id: `${personId}-${date}`, personId, date, statusId: S.away, ruleVersion: 1, series: `s-${personId}` }))
    const { ctx } = oppsett({ meg: 'f3', registreringer: [...borte('f3'), ...borte('f2')] })
    render(<Ukevisning fra={UKA} ctx={ctx} />)
    expect(rekkefolge().map((r) => r.id)).toEqual(['f3', 'f1', 'f4', 'f5', '—', 'f2'])
    expect(rekkefolge()[0]!.meg).toBe(true)
    expect(celle('f2', UKA).dataset.rad).toBe('4')
  })

  it('tidslinjen: egen rad øverst og merket; skjult egen rad gir ingen merket rad', () => {
    const p = tidslinjevindu(I_DAG)
    const { ctx } = oppsett({ meg: 'f2' })
    render(<Tidslinje fra={p.fra} til={p.til} dag={I_DAG} ctx={ctx} onSynlig={vi.fn()} onUtsnitt={vi.fn()} />)
    expect(rekkefolge()).toEqual(['f2', 'f1', 'f3', 'f4', 'f5'].map((id) => ({ id, meg: id === 'f2' })))
    expect(celle('f2', I_DAG).dataset.rad).toBe('0')
    cleanup()
    const skjult = oppsett({ meg: 'f2', skjult: ['f2'] })
    render(<Tidslinje fra={p.fra} til={p.til} dag={I_DAG} ctx={skjult.ctx} onSynlig={vi.fn()} onUtsnitt={vi.fn()} />)
    expect(rekkefolge().map((r) => r.id)).toEqual(['f1', 'f3', 'f4', 'f5'])
    expect(document.querySelector('tr[data-meg]')).toBeNull()
  })
})

describe('flere statuser samme dag (#1028)', () => {
  const e = (id: string, personId: string, date: IsoDate, statusId: string, x: Partial<CalendarEntry> = {}): CalendarEntry => ({ id, personId, date, statusId, ruleVersion: 1, ...x })
  /** Siri har Hjemmekontor, to Møter og Undervisning i dag; Kari Vakt 1 og et Møte. */
  const flere = () =>
    oppsett({
      registreringer: [
        e('v1', 'f1', I_DAG, S.duty1),
        e('m0', 'f1', I_DAG, S.meeting, { time: { start: 12 * 60, end: 13 * 60 } }),
        e('m2', 'f3', I_DAG, S.meeting, { time: { start: 14 * 60, end: 15 * 60 } }),
        e('h1', 'f3', I_DAG, S.homeOffice),
        e('m1', 'f3', I_DAG, S.meeting, { time: { start: 9 * 60, end: 10 * 60 } }),
        e('u1', 'f3', I_DAG, S.teaching),
      ],
    })

  it('uka: hver status som sitt merke ved siden av hverandre, den viktigste først, og alle i navnet (#1051)', () => {
    const { ctx } = flere()
    render(<Ukevisning fra={UKA} ctx={ctx} />)
    const siri = celle('f3', I_DAG)
    expect([...siri.querySelectorAll('.kalendermerkene > .kalendermerke')].map((x) => x.getAttribute('data-oppforing'))).toEqual(['h1', 'u1', 'm1', 'm2'])
    expect(siri.querySelector('.kalendermerke')?.getAttribute('data-flytt')).toBe('h1')
    expect(siri.getAttribute('aria-label')).toBe('Siri Eksempel, Tirsdag 29. desember 2026: Hjemmekontor; Undervisning; Møte, Kl. 09:00–10:00; Møte, Kl. 14:00–15:00')
    // Vakten står alltid først.
    const kari = celle('f1', I_DAG)
    expect([...kari.querySelectorAll('.kalendermerke')].map((x) => x.getAttribute('data-oppforing'))).toEqual(['v1', 'm0'])
    expect(kari.querySelector('.kalendermerke__flere')?.textContent).toBe('')
  })

  it('Fremhev demper hver status for seg, og i uka står de fremhevede først blant de andre og gir «+N» tonen (#1051)', () => {
    const f = oppsett({ fremhev: [S.meeting], registreringer: flere().state.entries })
    // Ingenting får plass: alle merkene unntatt det første samles i «+N».
    const proto = HTMLElement.prototype
    const gammel = Object.getOwnPropertyDescriptor(proto, 'scrollHeight')
    let trangt = false
    Object.defineProperty(proto, 'scrollHeight', {
      configurable: true,
      get(this: HTMLElement) {
        return trangt && this.classList.contains('kalendermerkene') ? 100 : 0
      },
    })
    try {
      const { rerender } = render(<Ukevisning fra={UKA} ctx={f.ctx} />)
      const siri = () => celle('f3', I_DAG)
      expect([...siri().querySelectorAll('.kalendermerke')].map((x) => [x.getAttribute('data-oppforing'), x.classList.contains('kalendermerke--dempet')])).toEqual([
        ['h1', true],
        ['m1', false],
        ['m2', false],
        ['u1', true],
      ])
      expect(siri().querySelector('.kalendermerke__flere')?.className).toBe('kalendermerke__flere')
      // Samme bredde og innhold måles ikke på nytt av seg selv; `alleNaa` som når skriften er lastet.
      trangt = true
      tilpassStatusmerker(document.body, true)
      const pluss = siri().querySelector('.kalendermerke__flere')!
      expect([pluss.textContent, pluss.classList.contains('kalendermerke__flere--treff'), [...pluss.classList].some((c) => c.startsWith('tone-'))]).toEqual(['+3', true, true])
      expect(siri().getAttribute('data-hint')).toMatch(/^Møte · Kl\. 09:00–10:00\nMøte · Kl\. 14:00–15:00\nUndervisning$/)
      // Uten treff blant dem som er samlet, er «+N» dempet.
      const u = oppsett({ fremhev: [S.homeOffice], registreringer: flere().state.entries })
      rerender(<Ukevisning fra={UKA} ctx={u.ctx} />)
      expect(siri().querySelector('.kalendermerke__flere')?.className).toBe('kalendermerke__flere kalendermerke--dempet')
    } finally {
      if (gammel) Object.defineProperty(proto, 'scrollHeight', gammel)
      else delete (proto as unknown as Record<string, unknown>).scrollHeight
    }
  })

  it('Fremhev med treffet i «+N»: «+N» i treffets tone i tidslinjen, dempet uten treff, og vanlig uten Fremhev', () => {
    // Fremhev Undervisning: i tidslinjen er treffet i «+4».
    const f = oppsett({ fremhev: [S.teaching], registreringer: [...flere().state.entries, e('m3', 'f3', I_DAG, S.meeting)] })
    const p = tidslinjevindu(I_DAG)
    const { unmount } = render(<Tidslinje fra={p.fra} til={p.til} dag={I_DAG} ctx={f.ctx} onSynlig={vi.fn()} onUtsnitt={vi.fn()} />)
    const pluss = celle('f3', I_DAG).querySelector('.kalendermerke__flere')!
    expect([pluss.textContent, pluss.classList.contains('kalendermerke__flere--treff'), pluss.classList.contains('kalendermerke--dempet')]).toEqual(['+4', true, false])
    // Kari har ingen Undervisning: «+1» er dempet.
    expect(celle('f1', I_DAG).querySelector('.kalendermerke__flere')?.classList.contains('kalendermerke--dempet')).toBe(true)
    unmount()
    // Uten Fremhev er «+N» som før.
    render(<Tidslinje fra={p.fra} til={p.til} dag={I_DAG} ctx={flere().ctx} onSynlig={vi.fn()} onUtsnitt={vi.fn()} />)
    const vanlig = celle('f3', I_DAG).querySelector('.kalendermerke__flere')!
    expect([vanlig.classList.contains('kalendermerke__flere--treff'), vanlig.classList.contains('kalendermerke--dempet')]).toEqual([false, false])
  })

  it('uka: forklaringen ved pekeren har bare det som ikke fikk plass, ikke statusene ikonene viser (#1051)', () => {
    const { ctx } = flere()
    render(<Ukevisning fra={UKA} ctx={ctx} />)
    expect(celle('f3', I_DAG).getAttribute('data-hint')).toBe('Kl. 09:00–10:00\nKl. 14:00–15:00')
  })

  it('dagen: dobbeltklikk på en av de andre statusene sletter den, ikke hovedstatusen', () => {
    const { ctx } = flere()
    render(<Dagvisning dag={I_DAG} ctx={ctx} valg={{ kategori: 'tilstede', sortering: 'navn' }} endreValg={vi.fn()} />)
    const siri = celle('f3', I_DAG)
    fireEvent.doubleClick(siri.querySelector('[data-flytt="m1"]')!)
    expect(vi.mocked(ctx.slett).mock.calls.map(([x]) => x.id)).toEqual(['m1'])
    fireEvent.doubleClick(siri.querySelector('[data-flytt="h1"]')!)
    expect(vi.mocked(ctx.slett).mock.calls.map(([x]) => x.id)).toEqual(['m1', 'h1'])
  })

  it('en medarbeider kan dra og slette sitt eget møte ved siden av egen vakt, men ikke vakten', () => {
    const { ctx } = oppsett({ role: 'reader', meg: 'f1', kombinert: true, registreringer: [e('v1', 'f1', I_DAG, S.duty1), e('m1', 'f1', I_DAG, S.meetingDuty)] })
    render(<Dagvisning dag={I_DAG} ctx={ctx} valg={{ kategori: 'tilstede', sortering: 'navn' }} endreValg={vi.fn()} />)
    const kari = celle('f1', I_DAG)
    expect([...kari.querySelectorAll('[data-flytt]')].map((x) => x.getAttribute('data-flytt'))).toEqual(['m1'])
    fireEvent.doubleClick(kari.querySelector('[data-oppforing="v1"]')!)
    fireEvent.doubleClick(kari.querySelector('[data-oppforing="m1"]')!)
    expect(vi.mocked(ctx.slett).mock.calls.map(([x]) => x.id)).toEqual(['m1'])
  })

  it('uka: dobbeltklikk på et ikon sletter den statusen', () => {
    const { ctx } = flere()
    render(<Ukevisning fra={UKA} ctx={ctx} />)
    fireEvent.doubleClick(celle('f3', I_DAG).querySelector('[data-oppforing="u1"]')!)
    expect(vi.mocked(ctx.slett).mock.calls.map(([x]) => x.id)).toEqual(['u1'])
  })

  it('dagen: hver status med klokkeslettet i merket, og hver kan dras for seg', () => {
    const { ctx } = flere()
    render(<Dagvisning dag={I_DAG} ctx={ctx} valg={{ kategori: 'tilstede', sortering: 'navn' }} endreValg={vi.fn()} />)
    const siri = celle('f3', I_DAG)
    expect([...siri.querySelectorAll('[data-flytt]')].map((x) => x.getAttribute('data-flytt'))).toEqual(['h1', 'u1', 'm1', 'm2'])
    expect([...siri.querySelectorAll('.kalendermerke__tid')].map((x) => x.textContent)).toEqual(['09:00–10:00', '14:00–15:00'])
    expect(siri.querySelector('.dag__detalj')).toBeNull()
    // Siri står én gang, i gruppen hovedstatusen gir.
    expect(screen.getAllByText('Siri Eksempel')).toHaveLength(1)
  })

  it('tidslinjen: bare «+N» ved siden av hovedstatusen', () => {
    const { ctx } = flere()
    const p = tidslinjevindu(I_DAG)
    render(<Tidslinje fra={p.fra} til={p.til} dag={I_DAG} ctx={ctx} onSynlig={vi.fn()} onUtsnitt={vi.fn()} />)
    const siri = celle('f3', I_DAG)
    expect(siri.querySelectorAll('.kalendermerke__tilleggsikon')).toHaveLength(0)
    expect(siri.querySelector('.kalendermerke__flere')?.textContent).toBe('+3')
    // Forklaringen: hovedstatusen synes; de i «+3» med navn og klokkeslett (#1051).
    expect(siri.getAttribute('data-hint')).toBe('Undervisning\nMøte · Kl. 09:00–10:00\nMøte · Kl. 14:00–15:00')
  })

  it('måneden: vakten med navn og ikonet for møtet, de andre i klyngen for hovedstatusen med de andre i forklaringen', () => {
    const { ctx } = flere()
    render(<Manedsvisning dag={I_DAG} ctx={ctx} />)
    const kari = screen.getByRole('button', { name: 'Kari Prøvesen: Vakt 1; Møte, Kl. 12:00–13:00' })
    expect(kari.querySelectorAll('.kalendermerke__tilleggsikon')).toHaveLength(1)
    const siri = screen.getByRole('button', { name: 'Siri Eksempel: Hjemmekontor; Undervisning; Møte, Kl. 09:00–10:00; Møte, Kl. 14:00–15:00' })
    expect(siri.getAttribute('data-hint')).toBe('Siri (også Undervisning, Møte, Møte)')
    expect(siri.getAttribute('data-flytt')).toBe('h1')
  })

  it('personrader og dagsplan: hver medarbeider én gang, med hovedstatusen og de andre, og vakten i plassen med møtet', () => {
    const { state } = flere()
    const rader = visning.personrader(state, I_DAG, I_DAG, aktivPaa)
    expect(rader.filter((r) => r.person.id === 'f3')).toHaveLength(1)
    const siri = rader.find((r) => r.person.id === 'f3')!
    expect([siri.entry?.id, siri.andre?.map((a) => a.entry.id)]).toEqual(['h1', ['u1', 'm1', 'm2']])
    const plan = visning.dagsplan(state, I_DAG, I_DAG, aktivPaa)
    const vakt = plan.plasser.find((p) => p.person?.id === 'f1')!
    expect([vakt.entry?.id, vakt.andre?.map((a) => a.entry.id)]).toEqual(['v1', ['m0']])
    // En registrering utenfor medlemskapet gir også bare én rad.
    const utenfor = { ...state, entries: [...state.entries, e('x1', 'f5', I_DAG, S.meeting), e('x2', 'f5', I_DAG, S.teaching)] }
    expect(visning.personrader(utenfor, I_DAG, I_DAG, aktivPaa).filter((r) => r.person.id === 'f5')).toHaveLength(1)
  })
})
