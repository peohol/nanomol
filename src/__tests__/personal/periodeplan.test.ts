/**
 * Den felles periodeplanen (#862, #860 del B og B1, A-PER-06): konfliktene samlet,
 * overtakelse av andres vakter bare med uttrykkelig bekreftelse, nye
 * udekkede plasser, nettoendringen per medarbeider, flere plasser, kladden og
 * rettighetene. Syntetiske medarbeidere (A = f1, B = f4, C = f5).
 */
import { describe, expect, it } from 'vitest'
import './hjelp'
import { added, d, makeState } from './fixtures'
import { STATUS_IDS as S, withCombinations } from '@delt/personal/catalog'
import { addDays } from '@delt/personal/dates'
import { beskrivPeriodeendring, delerFraDager, erUendret, kanLagres, PERIODESPERRE, planleggPeriode, type Periodegrunnlag, type Periodeoperasjon, type Periodevalg } from '@delt/personal/periodeplan'
import { kladdTilstand, type Kladd } from '@delt/personal/kladd'
import { entryAt } from '@delt/personal/rules'
import { periodedeler } from '@delt/personal/fravaersperioder'
import { SERIEHORISONT_DAGER, type Statusserie } from '@delt/personal/statusserier'
import type { PlannerState, Role } from '@delt/personal/types'

const I_DAG = '2026-11-24'
const MAN = '2026-11-30'
const TIR = '2026-12-01'
const ONS = '2026-12-02'
const TOR = '2026-12-03'
const FRE = '2026-12-04'
const LOR = '2026-12-05'
const NESTE_MAN = '2026-12-07'

const grunnlag = (state: PlannerState, role: Role = 'planner', ekstra: Partial<Periodegrunnlag> = {}): Periodegrunnlag => ({
  state,
  role,
  meg: null,
  today: I_DAG,
  serier: [],
  revisjon: () => 1,
  ...ekstra,
})
const plan = (state: PlannerState, op: Periodeoperasjon, valg: Periodevalg = {}, g: Partial<Periodegrunnlag> = {}) => planleggPeriode(grunnlag(state, g.role ?? 'planner', g), op, valg)
const vakt1 = (fra: string, til: string): Periodeoperasjon => ({ art: 'kanter', periode: { medarbeider: 'f1', status: S.duty1, fra: MAN, til: MAN }, fra, til })
const etter = (state: PlannerState, p: ReturnType<typeof plan>) => {
  const fjern = new Set(p.endring.celler.flatMap((c) => c.for.map((x) => x.id)))
  return { ...state, entries: [...state.entries.filter((e) => !fjern.has(e.id)), ...p.endring.celler.flatMap((c) => c.etter)] }
}

/** Eksempelet i #860 B1: A har mandag, B tirsdag og torsdag, C onsdag, fredag er udekket. */
function abc(): PlannerState {
  let s = makeState()
  s = added(s, d('f1', MAN, S.duty1))
  s = added(s, d('f4', TIR, S.duty1))
  s = added(s, d('f5', ONS, S.duty1))
  s = added(s, d('f4', TOR, S.duty1))
  return s
}

describe('overtakelse av andres vakter (B1, eksempelet A/B/C)', () => {
  it('viser hvem som har vakten, hvem som overtar, fredag som fylles og nettoendringen, og krever et valg', () => {
    const p = plan(abc(), vakt1(MAN, FRE))
    expect(p.overtakelser.map((o) => [o.dato, o.fra, o.til])).toEqual([
      [TIR, 'f4', 'f1'],
      [ONS, 'f5', 'f1'],
      [TOR, 'f4', 'f1'],
    ])
    expect(p.fylles).toEqual([{ dato: FRE, status: S.duty1 }])
    expect(p.netto).toEqual([
      { medarbeider: 'f1', status: S.duty1, endring: 4 },
      { medarbeider: 'f5', status: S.duty1, endring: -1 },
      { medarbeider: 'f4', status: S.duty1, endring: -2 },
    ])
    expect(p.trengerValg).toEqual(['overtakelse'])
    expect(kanLagres(p)).toBe(false)
    expect(p.resultat).toMatchObject({ fra: MAN, til: FRE, dager: 5 })
  })

  it('«Bekreft overtakelse» gir A hele uka og tar vaktene fra B og C, og ingen andre endringer', () => {
    const s = abc()
    const p = plan(s, vakt1(MAN, FRE), { overtakelse: 'bekreft' })
    expect(kanLagres(p)).toBe(true)
    expect(p.endring.overtakelser).toHaveLength(3)
    const n = etter(s, p)
    for (const dag of [MAN, TIR, ONS, TOR, FRE]) expect(entryAt(n, 'f1', dag)?.statusId).toBe(S.duty1)
    expect(entryAt(n, 'f4', TIR)).toBeUndefined()
    expect(entryAt(n, 'f5', ONS)).toBeUndefined()
    expect(p.udekket).toEqual([])
  })

  it('«Behold andres vakter som unntak» gir A mandag og fredag, og B og C beholder sine', () => {
    const s = abc()
    const p = plan(s, vakt1(MAN, FRE), { overtakelse: 'behold' })
    expect(kanLagres(p)).toBe(true)
    expect(p.overtakelser).toEqual([])
    expect(p.resultat.datoer).toEqual([MAN, FRE])
    expect(p.netto).toEqual([{ medarbeider: 'f1', status: S.duty1, endring: 1 }])
    const n = etter(s, p)
    expect(entryAt(n, 'f1', FRE)?.statusId).toBe(S.duty1)
    expect(entryAt(n, 'f4', TIR)?.statusId).toBe(S.duty1)
    expect(p.endring.celler).toHaveLength(1)
  })

  it('fyller en udekket plass uten dialog', () => {
    const s = added(makeState(), d('f1', MAN, S.duty1))
    const p = plan(s, { art: 'sett', medarbeider: 'f5', status: S.duty1, fra: TIR, til: TIR })
    expect(p.trengerValg).toEqual([])
    expect(p.fylles).toEqual([{ dato: TIR, status: S.duty1 }])
    expect(kanLagres(p)).toBe(true)
  })

  it('viser at Vakt 2 for den nye Vakt 1-medarbeideren blir udekket (egen annen status)', () => {
    let s = abc()
    s = added(s, d('f1', TIR, S.duty2))
    const p = plan(s, vakt1(MAN, TIR), { overtakelse: 'bekreft' })
    expect(p.andre).toEqual([expect.objectContaining({ dato: TIR, status: S.duty2 })])
    expect(p.trengerValg).toEqual(['andre'])
    const ok = plan(s, vakt1(MAN, TIR), { overtakelse: 'bekreft', andre: 'erstatt' })
    expect(ok.udekket).toEqual([expect.objectContaining({ date: TIR, statusId: S.duty2, missingAfter: 1 })])
    expect(kanLagres(ok)).toBe(true)
  })

  it('en kollega uten vaktplanrettighet får ikke ta over andres vakter', () => {
    const p = plan(abc(), vakt1(MAN, FRE), { overtakelse: 'bekreft' }, { role: 'reader', meg: 'f1' })
    expect(kanLagres(p)).toBe(false)
    expect(p.sperret.length).toBeGreaterThan(0)
  })
})

describe('flere plasser', () => {
  it('velger aldri en kollega lydløst når flere har plassen', () => {
    let s = makeState()
    const oppgave = { id: 'lab', name: 'Labvakt', group: 'tilstede', present: true, icon: 'x', tone: 'x', uniquePerDay: false, requiresQualification: false, active: true }
    s = { ...s, rules: { ...s.rules, statuses: [...s.rules.statuses, oppgave], staffing: [...s.rules.staffing, { statusId: 'lab', perWeekday: [2, 2, 2, 2, 2, 0, 0], onHolidays: false }] } }
    s = added(s, d('f4', TIR, 'lab'))
    s = added(s, d('f5', TIR, 'lab'))
    const p = plan(s, { art: 'sett', medarbeider: 'f1', status: 'lab', fra: MAN, til: ONS })
    expect(p.overtakelser).toEqual([])
    expect(p.sperret).toEqual([expect.objectContaining({ dato: TIR })])
    expect(p.trengerValg).toContain('overtakelse')
    const behold = plan(s, { art: 'sett', medarbeider: 'f1', status: 'lab', fra: MAN, til: ONS }, { overtakelse: 'behold' })
    expect(kanLagres(behold)).toBe(true)
    expect(behold.resultat.datoer).toEqual([MAN, ONS])
  })
})

describe('egne andre statuser', () => {
  it('«Erstatt» fjerner bare den overlappende delen, «Behold» lar den stå som unntak', () => {
    let s = makeState()
    for (const dag of [TOR, FRE, NESTE_MAN]) s = added(s, d('f3', dag, S.homeOffice))
    const op: Periodeoperasjon = { art: 'sett', medarbeider: 'f3', status: S.referent, fra: ONS, til: TOR }
    const p = plan(s, op)
    expect(p.andre).toEqual([{ dato: TOR, status: S.homeOffice, periode: { medarbeider: 'f3', status: S.homeOffice, fra: TOR, til: FRE } }])
    expect(p.trengerValg).toEqual(['andre'])
    const erstatt = etter(s, plan(s, op, { andre: 'erstatt' }))
    expect(entryAt(erstatt, 'f3', TOR)?.statusId).toBe(S.referent)
    expect(entryAt(erstatt, 'f3', FRE)?.statusId).toBe(S.homeOffice)
    const behold = plan(s, op, { andre: 'behold' })
    expect(behold.resultat.datoer).toEqual([ONS])
    expect(entryAt(etter(s, behold), 'f3', TOR)?.statusId).toBe(S.homeOffice)
  })

  it('hopper over helgen for en status som gjelder arbeidsdager, uten å spørre', () => {
    const p = plan(makeState(), { art: 'sett', medarbeider: 'f3', status: S.referent, fra: FRE, til: NESTE_MAN })
    expect(p.resultat.datoer).toEqual([FRE, NESTE_MAN])
    expect(kanLagres(p)).toBe(true)
  })
})

describe('like statuser og opplysningene', () => {
  it('gir ulike klokkeslett og ulike merknader samme dag som valg, og slår aldri sammen merknader', () => {
    let s = makeState()
    s = added(s, d('f1', TIR, S.duty1, { note: 'Telefon', time: { start: 480, end: 720 } }))
    const op: Periodeoperasjon = { art: 'sett', medarbeider: 'f1', status: S.duty1, fra: MAN, til: ONS, merknad: 'Kurs', tid: { start: 600, end: 840 } }
    const p = plan(s, op)
    expect(p.tidskonflikter).toEqual([{ dato: TIR, eksisterende: { start: 480, end: 720 }, ny: { start: 600, end: 840 } }])
    expect(p.merknadskonflikter).toEqual([{ dato: TIR, eksisterende: 'Telefon', ny: 'Kurs' }])
    expect(p.trengerValg).toEqual(['tid', 'merknad'])
    expect(kanLagres(p)).toBe(false)
    expect(p.sammenslaas).toEqual([expect.objectContaining({ fra: TIR, til: TIR })])
    const n = etter(s, plan(s, op, { tid: 'eksisterende', merknad: 'eksisterende' }))
    expect(entryAt(n, 'f1', TIR)).toMatchObject({ note: 'Telefon', time: { start: 480, end: 720 } })
    expect(entryAt(n, 'f1', MAN)).toMatchObject({ note: 'Kurs', time: { start: 600, end: 840 } })
    const m = etter(s, plan(s, op, { tid: 'eksisterende', merknad: 'ny' }))
    expect(entryAt(m, 'f1', TIR)).toMatchObject({ note: 'Kurs', time: { start: 480, end: 720 } })
  })

  it('gir en dag uten merknad den nye, og lar dagens merknad stå når den nye perioden ikke har noen', () => {
    const s = added(added(makeState(), d('f1', MAN, S.duty1)), d('f1', TIR, S.duty1, { note: 'Telefon' }))
    const p = plan(s, { art: 'sett', medarbeider: 'f1', status: S.duty1, fra: MAN, til: ONS, merknad: 'Kurs' })
    expect(p.trengerValg).toEqual(['merknad'])
    const n = etter(s, plan(s, { art: 'sett', medarbeider: 'f1', status: S.duty1, fra: MAN, til: ONS, merknad: 'Kurs' }, { merknad: 'eksisterende' }))
    expect([MAN, TIR, ONS].map((x) => entryAt(n, 'f1', x)?.note)).toEqual(['Kurs', 'Telefon', 'Kurs'])
  })

  it('en ny periode uten opplysninger visker ikke ut det som står', () => {
    const s = added(makeState(), d('f1', TIR, S.duty1, { note: 'Telefon' }))
    const p = plan(s, { art: 'sett', medarbeider: 'f1', status: S.duty1, fra: MAN, til: ONS })
    expect(p.trengerValg).toEqual([])
    expect(p.endring.celler.map((c) => c.date).sort()).toEqual([MAN, ONS])
  })

  it('en bevisst redigering av én dag erstatter dagens opplysninger', () => {
    const s = added(makeState(), d('f1', TIR, S.duty1, { note: 'Telefon' }))
    const p = plan(s, { art: 'sett', medarbeider: 'f1', status: S.duty1, fra: TIR, til: TIR, merknad: 'Kurs' })
    expect(entryAt(etter(s, p), 'f1', TIR)?.note).toBe('Kurs')
  })

  it('en redigering uten merknad og klokkeslett fjerner dem', () => {
    const s = added(makeState(), d('f1', TIR, S.duty1, { note: 'Telefon', time: { start: 480, end: 600 } }))
    const p = plan(s, { art: 'sett', medarbeider: 'f1', status: S.duty1, fra: TIR, til: TIR, merknad: null, tid: null })
    expect(p.endring.celler).toHaveLength(1)
    const e = entryAt(etter(s, p), 'f1', TIR)!
    expect(e.statusId).toBe(S.duty1)
    expect(e.note).toBeUndefined()
    expect(e.time).toBeUndefined()
  })
})

describe('en serieperiode med unntak', () => {
  it('en ny slutt beholder unntaket: dagen er ikke i resultatet, og en annen status der er ingen konflikt', () => {
    const serie: Statusserie = { id: 's1', medarbeider: 'f1', revisjon: 3, deler: periodedeler({ status: S.vacation, fra: MAN, til: FRE }), unntak: [{ dato: ONS, art: 'slettet' }] }
    let s = makeState()
    for (const dag of [MAN, TIR, TOR, FRE]) s = { ...s, entries: [...s.entries, { id: `v${dag}`, personId: 'f1', date: dag, statusId: S.vacation, ruleVersion: s.rules.version, series: 's1' }] }
    s = added(s, d('f1', ONS, S.homeOffice))
    const p = plan(s, { art: 'kanter', periode: { medarbeider: 'f1', status: S.vacation, fra: MAN, til: FRE, serie: 's1' }, fra: MAN, til: NESTE_MAN }, {}, { serier: [serie] })
    expect(p.andre).toEqual([])
    expect(p.resultat.datoer).not.toContain(ONS)
    expect(p.endring.serier[0]).toMatchObject({ art: 'endre', unntak: [{ dato: ONS, art: 'slettet' }] })
    expect(entryAt(etter(s, p), 'f1', ONS)?.statusId).toBe(S.homeOffice)
  })
})

describe('dager fjernes fra en serieperiode med unntak', () => {
  /** Ferie mandag–mandag for f1, der onsdag er tatt ut og har Hjemmekontor i stedet. */
  function ferieMedUnntak(art: 'slettet' | 'endret') {
    const serie: Statusserie = { id: 's1', medarbeider: 'f1', revisjon: 3, deler: periodedeler({ status: S.vacation, fra: MAN, til: NESTE_MAN }), unntak: [{ dato: ONS, art }] }
    let s = makeState()
    for (const dag of [MAN, TIR, TOR, FRE, LOR, addDays(LOR, 1), NESTE_MAN]) s = { ...s, entries: [...s.entries, { id: `v${dag}`, personId: 'f1', date: dag, statusId: S.vacation, ruleVersion: s.rules.version, series: 's1' }] }
    s = added(s, d('f1', ONS, S.homeOffice))
    return { s, serie, periode: { medarbeider: 'f1', status: S.vacation, fra: MAN, til: NESTE_MAN, serie: 's1' } }
  }

  it.each(['slettet', 'endret'] as const)('slutten fjernes: dagen som er tatt ut (%s), er ikke i målet, og statusen der er ingen konflikt', (art) => {
    const { s, serie, periode } = ferieMedUnntak(art)
    const p = plan(s, { art: 'fjern', periode, fra: FRE }, {}, { serier: [serie] })
    expect(p.andre).toEqual([])
    expect(p.trengerValg).toEqual([])
    expect(p.resultat.datoer).toEqual([MAN, TIR, TOR])
    expect(p.endring.serier[0]).toMatchObject({ art: 'endre', unntak: [{ dato: ONS, art }] })
    expect(entryAt(etter(s, p), 'f1', ONS)?.statusId).toBe(S.homeOffice)
  })

  it.each(['slettet', 'endret'] as const)('en dag midt i fjernes: dagen som alt er tatt ut (%s), røres ikke', (art) => {
    const { s, serie, periode } = ferieMedUnntak(art)
    const p = plan(s, { art: 'fjern', periode, fra: TOR, til: TOR }, {}, { serier: [serie] })
    expect(p.andre).toEqual([])
    expect(p.trengerValg).toEqual([])
    expect(p.resultat.datoer).not.toContain(ONS)
    expect(p.endring.serier[0]).toMatchObject({ art: 'endre', unntak: [{ dato: ONS, art }, { dato: TOR, art: 'slettet' }] })
    expect(entryAt(etter(s, p), 'f1', ONS)?.statusId).toBe(S.homeOffice)
  })
})

describe('flytting av en serieperiode over sin gamle plass (#884)', () => {
  it('flytter merknad og klokkeslett dag for dag i delene, uten å endre seriens egne forekomster som celler', () => {
    const innhold = (d: string) => (d === TIR ? { merknad: 'Hytta', tid: { start: 480, end: 720 } } : { merknad: 'Sommer' })
    const serie: Statusserie = { id: 's1', medarbeider: 'f1', revisjon: 3, deler: delerFraDager(S.vacation, MAN, TOR, innhold), unntak: [] }
    let s = makeState()
    for (const dag of [MAN, TIR, ONS, TOR]) {
      const i = innhold(dag)
      s = { ...s, entries: [...s.entries, { id: `v${dag}`, personId: 'f1', date: dag, statusId: S.vacation, ruleVersion: s.rules.version, series: 's1', note: i.merknad, ...(i.tid ? { time: i.tid } : {}) }] }
    }
    const p = plan(s, { art: 'flytt', periode: { medarbeider: 'f1', status: S.vacation, fra: MAN, til: TOR, serie: 's1' }, nyFra: TIR }, {}, { serier: [serie] })
    expect(p.sperret).toEqual([])
    expect(p.endring.celler).toEqual([])
    expect(p.endring.serier).toHaveLength(1)
    expect(p.endring.serier[0]).toMatchObject({ art: 'endre', deler: delerFraDager(S.vacation, TIR, FRE, (d) => innhold(addDays(d, -1))) })
    expect(p.resultat).toMatchObject({ fra: TIR, til: FRE, datoer: [TIR, ONS, TOR, FRE] })
  })
})

describe('en plan uten endringer', () => {
  it('en flytting til samme start sendes ikke', () => {
    let s = makeState()
    for (const dag of [MAN, TIR]) s = added(s, d('f1', dag, S.duty1))
    const p = plan(s, { art: 'flytt', periode: { medarbeider: 'f1', status: S.duty1, fra: MAN, til: TIR }, nyFra: MAN })
    expect(p.sperret).toEqual([])
    expect(erUendret(p.endring)).toBe(true)
    expect(kanLagres(p)).toBe(false)
  })

  it('en serieperiode med samme start og slutt skriver ikke serien på nytt', () => {
    const serie: Statusserie = { id: 's1', medarbeider: 'f1', revisjon: 3, deler: periodedeler({ status: S.vacation, fra: MAN, til: FRE }), unntak: [] }
    let s = makeState()
    for (const dag of [MAN, TIR, ONS, TOR, FRE]) s = { ...s, entries: [...s.entries, { id: `v${dag}`, personId: 'f1', date: dag, statusId: S.vacation, ruleVersion: s.rules.version, series: 's1' }] }
    const periode = { medarbeider: 'f1', status: S.vacation, fra: MAN, til: FRE, serie: 's1' }
    const p = plan(s, { art: 'kanter', periode, fra: MAN, til: FRE }, {}, { serier: [serie] })
    expect(p.endring.serier).toEqual([])
    expect(kanLagres(p)).toBe(false)
    expect(kanLagres(plan(s, { art: 'kanter', periode, fra: MAN, til: TOR }, {}, { serier: [serie] }))).toBe(true)
  })
})

describe('flytting, kanter og fjerning (cellelaget)', () => {
  it('flytter hele perioden med opplysningene dag for dag, og viser kildedagene som blir udekket', () => {
    let s = makeState()
    s = added(s, d('f1', MAN, S.duty1, { note: 'Første' }))
    s = added(s, d('f1', TIR, S.duty1))
    const p = plan(s, { art: 'flytt', periode: { medarbeider: 'f1', status: S.duty1, fra: MAN, til: TIR }, nyFra: TOR })
    expect(p.resultat).toMatchObject({ fra: TOR, til: FRE, datoer: [TOR, FRE] })
    expect(p.udekket.map((u) => u.date)).toEqual([MAN, TIR])
    const n = etter(s, p)
    expect(entryAt(n, 'f1', TOR)?.note).toBe('Første')
    expect(entryAt(n, 'f1', MAN)).toBeUndefined()
  })

  it('beholder dagspennet i de viste dagene når helgen er skjult', () => {
    let s = makeState()
    for (const dag of [ONS, TOR, FRE]) s = added(s, d('f1', dag, S.duty1))
    const p = plan(s, { art: 'flytt', periode: { medarbeider: 'f1', status: S.duty1, fra: ONS, til: FRE }, nyFra: FRE, dagspenn: 3 })
    expect(p.resultat).toMatchObject({ fra: FRE, til: addDays(NESTE_MAN, 1) })
    expect(p.resultat.datoer).toEqual([FRE, NESTE_MAN, addDays(NESTE_MAN, 1)])
  })

  it('forkorter og fjerner, og viser det nye udekkede behovet', () => {
    let s = makeState()
    for (const dag of [MAN, TIR, ONS]) s = added(s, d('f1', dag, S.duty1))
    const k = plan(s, { art: 'kanter', periode: { medarbeider: 'f1', status: S.duty1, fra: MAN, til: ONS }, fra: MAN, til: MAN })
    expect(k.udekket.map((u) => u.date)).toEqual([TIR, ONS])
    expect(k.trengerValg).toEqual([])
    const f = plan(s, { art: 'fjern', periode: { medarbeider: 'f1', status: S.duty1, fra: MAN, til: ONS } })
    expect(f.endring.celler).toHaveLength(3)
    expect(f.resultat.dager).toBe(0)
  })

  it('utvider uten å kopiere en datosærskilt merknad til de nye dagene', () => {
    let s = makeState()
    s = added(s, d('f1', MAN, S.duty1, { note: 'Bare mandag' }))
    s = added(s, d('f1', TIR, S.duty1))
    const p = plan(s, { art: 'kanter', periode: { medarbeider: 'f1', status: S.duty1, fra: MAN, til: TIR }, fra: MAN, til: ONS })
    expect(entryAt(etter(s, p), 'f1', ONS)?.note).toBeUndefined()
  })
})

describe('kladden og den publiserte planen', () => {
  it('går i kladden når dagene ikke er publisert, og tar over en kladdvakt (kladdcellen tas ut) med kladdcellens revisjon', () => {
    let op = makeState()
    op = { ...op, publishedThrough: '2026-11-27' }
    const kladd: Kladd = {
      fra: MAN,
      til: FRE,
      tillatPublisert: false,
      revisjon: 3,
      celler: [{ personId: 'f4', date: TIR, ny: { id: 'k1', personId: 'f4', date: TIR, statusId: S.duty1, ruleVersion: 1 }, erstatter: [], revisjon: 7, erstatterRevisjoner: {} }],
    }
    const vist = kladdTilstand(op, kladd, I_DAG).state
    const p = plan(vist, { art: 'sett', medarbeider: 'f1', status: S.duty1, fra: MAN, til: TIR }, { overtakelse: 'bekreft' }, { lag: { operativ: op, kladd } })
    expect(p.overtakelser).toEqual([{ dato: TIR, status: S.duty1, fra: 'f4', til: 'f1', revisjon: 7, kladd: true }])
    expect(p.endring.celler).toEqual([])
    expect(p.endring.kladd?.etter?.celler.map((c) => [c.personId, c.date, c.ny?.statusId ?? null]).sort()).toEqual([
      ['f1', MAN, S.duty1],
      ['f1', TIR, S.duty1],
    ])
  })

  it('en endring som gjelder både en tidligere dag og kladden, sperres med forklaring', () => {
    const op: PlannerState = { ...makeState(), publishedThrough: '2026-11-20' }
    const p = plan(op, { art: 'sett', medarbeider: 'f1', status: S.duty1, fra: '2026-11-23', til: I_DAG }, {}, { lag: { operativ: op, kladd: null } })
    expect(p.sperret.map((x) => x.grunn).join(' ')).toMatch(/tidligere dag/)
  })
})

describe('egne statuser', () => {
  it('en kollega kan legge inn egen periode fra i dag, men ikke for andre eller bakover', () => {
    const s = makeState()
    expect(kanLagres(plan(s, { art: 'sett', medarbeider: 'f3', status: S.homeOffice, fra: MAN, til: TIR }, {}, { role: 'reader', meg: 'f3' }))).toBe(true)
    expect(kanLagres(plan(s, { art: 'sett', medarbeider: 'f2', status: S.homeOffice, fra: MAN, til: TIR }, {}, { role: 'reader', meg: 'f3' }))).toBe(false)
    expect(kanLagres(plan(s, { art: 'sett', medarbeider: 'f3', status: S.homeOffice, fra: '2026-11-20', til: '2026-11-20' }, {}, { role: 'reader', meg: 'f3' }))).toBe(false)
  })
})

describe('en periode over en egen publisert vakt (#1159, A4-05)', () => {
  const egen = { role: 'reader' as const, meg: 'f1' }
  const onske = (fra: string, til: string): Periodeoperasjon => ({ art: 'sett', medarbeider: 'f1', status: S.wishOff, fra, til })

  it('navngir dagen med vakten og kan lagres uten den, i stedet for å være sperret', () => {
    const s = added(makeState(), d('f1', TIR, S.duty1))
    const p = plan(s, onske(MAN, ONS), {}, egen)
    expect(p.sperret).toEqual([])
    expect(p.egneVakter).toEqual([{ dato: TIR, status: S.duty1 }])
    expect(p.trengerValg).toEqual(['vakter'])
    expect(kanLagres(p)).toBe(false)
    // Planen er alt regnet uten dagen: det er dette valget lagrer.
    expect(p.resultat.datoer).toEqual([MAN, ONS])
    const uten = plan(s, onske(MAN, ONS), { vakter: 'utelat' }, egen)
    expect(uten.trengerValg).toEqual([])
    expect(kanLagres(uten)).toBe(true)
    expect(uten.resultat.datoer).toEqual([MAN, ONS])
    const serie = uten.endring.serier.find((x) => x.art === 'ny')
    if (serie) expect(serie.utelat).toContain(TIR)
    else expect(uten.endring.celler.map((c) => c.date).sort()).toEqual([MAN, ONS])
    // Vakten er urørt.
    expect(uten.endring.celler.filter((c) => c.date === TIR)).toEqual([])
  })

  it('spør først om vaktdagene og så om de andre statusene, som fortsatt kan erstattes eller beholdes', () => {
    const s = added(added(makeState(), d('f1', TIR, S.duty1)), d('f1', ONS, S.homeOffice))
    const p = plan(s, onske(MAN, ONS), {}, egen)
    expect(p.trengerValg).toEqual(['vakter', 'andre'])
    expect(p.andre.map((a) => [a.dato, a.status])).toEqual([[ONS, S.homeOffice]])
    const erstatt = plan(s, onske(MAN, ONS), { vakter: 'utelat', andre: 'erstatt' }, egen)
    expect(kanLagres(erstatt)).toBe(true)
    expect(erstatt.resultat.datoer).toEqual([MAN, ONS])
    const behold = plan(s, onske(MAN, ONS), { vakter: 'utelat', andre: 'behold' }, egen)
    expect(behold.resultat.datoer).toEqual([MAN])
  })

  it('er sperret når alle dagene har egen vakt', () => {
    const s = added(added(makeState(), d('f1', MAN, S.duty1)), d('f1', TIR, S.duty2))
    const p = plan(s, onske(MAN, TIR), {}, egen)
    expect(p.egneVakter.map((v) => v.dato)).toEqual([MAN, TIR])
    expect(p.sperret.map((x) => x.grunn)).toEqual([PERIODESPERRE.tom.grunn])
  })

  it('gjelder ikke vaktplanansvarlige: vakten er en annen status som kan erstattes eller beholdes', () => {
    const s = added(makeState(), d('f1', TIR, S.duty1))
    const p = plan(s, onske(MAN, ONS), {}, { role: 'planner', meg: 'f1' })
    expect(p.egneVakter).toEqual([])
    expect(p.andre.map((a) => [a.dato, a.status])).toEqual([[TIR, S.duty1]])
    expect(p.trengerValg).toEqual(['andre'])
  })
})

describe('serielaget (status som kan gjentas)', () => {
  it('en ny Ferie over flere dager lagres som serie, med andre statuser som unntak ved «Behold»', () => {
    let s = makeState()
    s = added(s, d('f3', ONS, S.homeOffice))
    const op: Periodeoperasjon = { art: 'sett', medarbeider: 'f3', status: S.vacation, fra: MAN, til: FRE }
    const p = plan(s, op)
    expect(p.trengerValg).toEqual(['andre'])
    const behold = plan(s, op, { andre: 'behold' })
    expect(behold.endring.serier).toEqual([{ art: 'ny', deler: [expect.objectContaining({ fra: MAN, til: FRE, status: S.vacation })], utelat: [ONS] }])
    expect(behold.endring.celler).toEqual([])
    const erstatt = plan(s, op, { andre: 'erstatt' })
    expect(erstatt.endring.serier[0]).toMatchObject({ art: 'ny', utelat: [] })
    expect(erstatt.endring.celler).toEqual([expect.objectContaining({ date: ONS, for: [expect.objectContaining({ statusId: S.homeOffice })], etter: [] })])
  })

  it('en lik registrering i tidsrommet er ingen konflikt (serien tar den med)', () => {
    const s = added(makeState(), d('f3', ONS, S.vacation, { note: 'X' }))
    const p = plan(s, { art: 'sett', medarbeider: 'f3', status: S.vacation, fra: MAN, til: FRE })
    expect(p.trengerValg).toEqual([])
    expect(p.endring.serier[0]).toMatchObject({ utelat: [] })
    expect(p.endring.celler).toEqual([])
  })

  it('Opplæring i helgen hoppes over i serien uten å spørre', () => {
    const p = plan(makeState(), { art: 'sett', medarbeider: 'f3', status: S.training, fra: FRE, til: NESTE_MAN })
    expect(p.endring.serier[0]).toMatchObject({ art: 'ny', utelat: [LOR, addDays(LOR, 1)] })
    expect(p.resultat.datoer).toEqual([FRE, NESTE_MAN])
    expect(p.sperret).toEqual([])
    expect(kanLagres(p)).toBe(true)
  })

  it('Opplæring over to uker er én serie uten helgene, uten sperre', () => {
    const p = plan(makeState(), { art: 'sett', medarbeider: 'f1', status: S.training, fra: MAN, til: addDays(FRE, 7) })
    expect(p.sperret).toEqual([])
    expect(p.endring.serier[0]).toMatchObject({ art: 'ny', utelat: [LOR, addDays(LOR, 1)] })
    expect(p.resultat.dager).toBe(10)
  })

  it('en serie kan ikke begynne før i dag', () => {
    const p = plan(makeState(), { art: 'sett', medarbeider: 'f3', status: S.vacation, fra: '2026-11-20', til: MAN })
    // Bakover er det vanlige registreringer (cellelaget), ikke en serie.
    expect(p.endring.serier).toEqual([])
  })
})

/** En serie for f1 med forekomstene skrevet som registreringer. */
function medSerie(deler: Statusserie['deler'], dager: readonly string[], status: string = S.away): { s: PlannerState; serie: Statusserie } {
  const serie: Statusserie = { id: 's1', medarbeider: 'f1', revisjon: 3, deler, unntak: [] }
  const s = makeState()
  return { serie, s: { ...s, entries: [...s.entries, ...dager.map((dag) => ({ id: `v${dag}`, personId: 'f1', date: dag, statusId: status, ruleVersion: s.rules.version, series: 's1' }))] } }
}

describe('kantene i en periode på ubestemt tid (kontrollen av #880)', () => {
  it('ny start i en periode inntil videre beholder den åpne slutten', () => {
    const { s, serie } = medSerie(periodedeler({ status: S.away, fra: MAN }), [MAN, TIR, ONS])
    const p = plan(s, { art: 'kanter', periode: { medarbeider: 'f1', status: S.away, fra: MAN, serie: 's1' }, fra: TIR }, {}, { serier: [serie] })
    expect(p.sperret).toEqual([])
    expect(p.resultat).toMatchObject({ fra: TIR })
    expect(p.resultat.til).toBeUndefined()
    const [e] = p.endring.serier
    expect(e).toMatchObject({ art: 'endre' })
    const deler = e!.deler
    expect(deler[0]!.fra).toBe(TIR)
    expect(deler[deler.length - 1]!.til).toBeUndefined()
    expect(p.resultat.dager).toBeGreaterThan(300)
  })

  it('«Ubestemt tid» på en endelig periode gjør den til en periode inntil videre', () => {
    const dager = [MAN, TIR, ONS, TOR, FRE]
    const { s, serie } = medSerie(periodedeler({ status: S.away, fra: MAN, til: FRE }), dager)
    const p = plan(s, { art: 'kanter', periode: { medarbeider: 'f1', status: S.away, fra: MAN, til: FRE, serie: 's1' }, fra: MAN }, {}, { serier: [serie] })
    expect(p.sperret).toEqual([])
    expect(p.resultat.til).toBeUndefined()
    expect(p.resultat.datoer).toEqual(expect.arrayContaining([...dager, NESTE_MAN]))
    const deler = p.endring.serier[0]!.deler
    expect(deler[0]!.fra).toBe(MAN)
    expect(deler[deler.length - 1]!.til).toBeUndefined()
    expect(beskrivPeriodeendring(s, p, I_DAG)).toMatch(/^Borte fra .+, inntil videre$/)
  })

  it('uten til sperres en status som ikke kan ha ubestemt tid, og en periode som ikke er en serie', () => {
    const { s, serie } = medSerie(periodedeler({ status: S.vacation, fra: MAN, til: FRE }), [MAN, TIR, ONS, TOR, FRE], S.vacation)
    const ferie = plan(s, { art: 'kanter', periode: { medarbeider: 'f1', status: S.vacation, fra: MAN, til: FRE, serie: 's1' }, fra: MAN }, {}, { serier: [serie] })
    expect(ferie.sperret.map((x) => x.hva)).toContain('Velg en til-dato.')
    let v = makeState()
    for (const dag of [MAN, TIR]) v = added(v, d('f1', dag, S.duty1))
    const vakt = plan(v, { art: 'kanter', periode: { medarbeider: 'f1', status: S.duty1, fra: MAN, til: TIR }, fra: MAN })
    expect(kanLagres(vakt)).toBe(false)
  })
})

describe('en periode som gjentas (kontrollen av #880)', () => {
  // Ferie mandag–fredag annenhver uke i ni uker: blokkene 30.11, 14.12, 28.12, 11.1 og 25.1.
  const blokker = ['2026-11-30', '2026-12-14', '2026-12-28', '2027-01-11', '2027-01-25']
  const alle = blokker.flatMap((b) => [0, 1, 2, 3, 4].map((i) => addDays(b, i)))
  const ref = (blokk: string) => ({ medarbeider: 'f1', status: S.vacation, fra: blokk, til: addDays(blokk, 4), serie: 's1', blokk })
  const oppsett = () => medSerie(periodedeler({ status: S.vacation, fra: MAN, til: FRE, gjentas: { uker: 2, til: '2027-01-29' } }), alle, S.vacation)

  it('«Avslutt gjentakelsen f.o.m. denne perioden» fjerner blokken og alle senere blokker', () => {
    const { s, serie } = oppsett()
    const p = plan(s, { art: 'fjern', periode: ref(blokker[1]!), fra: blokker[1]! }, {}, { serier: [serie] })
    expect(p.sperret).toEqual([])
    const e = p.endring.serier[0]!
    if (e.art !== 'endre') throw new Error('Serien skal endres')
    // Serien slutter før den åpnede blokken; ingen blokk etter står igjen som unntak eller del.
    expect(e.deler.length).toBeGreaterThan(0)
    expect(e.deler.every((x) => !!x.til && x.til < blokker[1]!)).toBe(true)
    expect(e.unntak).toEqual([])
    expect(beskrivPeriodeendring(s, p, I_DAG)).toMatch(/^Ferie avsluttet f\.o\.m\. /)
  })

  it('«Fjern bare denne perioden» fjerner bare blokken (unntak), og senere blokker står', () => {
    const { s, serie } = oppsett()
    const p = plan(s, { art: 'fjern', periode: ref(blokker[1]!), fra: blokker[1]!, til: addDays(blokker[1]!, 4) }, {}, { serier: [serie] })
    const e = p.endring.serier[0]!
    if (e.art !== 'endre') throw new Error('Serien skal endres')
    expect(e.deler).toEqual(serie.deler)
    expect(e.unntak.map((u) => u.dato)).toEqual([0, 1, 2, 3, 4].map((i) => addDays(blokker[1]!, i)))
  })
})

describe('beskrivelsen i angrelisten og meldingen', () => {
  const borte = { medarbeider: 'f1', status: S.away, fra: MAN }
  const tekst = (op: Periodeoperasjon) => beskrivPeriodeendring(makeState(), { operasjon: op, resultat: { fra: MAN, dager: 0, datoer: [] } }, I_DAG)
  it('sier avsluttet f.o.m. datoen når en periode på ubestemt tid avsluttes', () => {
    expect(tekst({ art: 'fjern', periode: borte, fra: TOR })).toMatch(/^Borte avsluttet f\.o\.m\. /)
  })
  it('sier fjernet for hele perioden og for et tidsrom', () => {
    expect(tekst({ art: 'fjern', periode: borte, fra: MAN })).toBe('Borte fjernet')
    expect(tekst({ art: 'fjern', periode: borte })).toBe('Borte fjernet')
    expect(tekst({ art: 'fjern', periode: borte, fra: TIR, til: ONS })).toMatch(/^Borte .+ fjernet$/)
  })
})

describe('en annen status for hele perioden (#900)', () => {
  it('Ferie som blir Borte: den gamle serien frigis først, den nye skrives, med merknaden per dag', () => {
    const { s: uten, serie: gammel } = medSerie(periodedeler({ status: S.vacation, fra: MAN, til: FRE }), [MAN, TIR, ONS, TOR, FRE], S.vacation)
    const serie: Statusserie = { ...gammel, deler: delerFraDager(S.vacation, MAN, FRE, (x) => (x === ONS ? { merknad: 'Hytta' } : {})) }
    const s = { ...uten, entries: uten.entries.map((e) => (e.date === ONS ? { ...e, note: 'Hytta' } : e)) }
    const op: Periodeoperasjon = { art: 'kanter', periode: { medarbeider: 'f1', status: S.vacation, fra: MAN, til: FRE, serie: 's1' }, fra: MAN, til: FRE, status: S.away }
    const p = plan(s, op, {}, { serier: [serie] })
    expect(p.sperret).toEqual([])
    expect(kanLagres(p)).toBe(true)
    expect(p.endring.bytter).toEqual({ status: S.vacation, fra: MAN, til: FRE })
    const [forst, ny] = p.endring.serier
    expect(forst).toMatchObject({ art: 'endre', forst: true })
    expect(ny).toMatchObject({ art: 'ny' })
    if (ny?.art !== 'ny') throw new Error('Ny serie')
    expect(ny.deler.every((x) => x.status === S.away)).toBe(true)
    expect(ny.deler.find((x) => x.fra === ONS)?.merknad).toBe('Hytta')
    expect(beskrivPeriodeendring(s, p, I_DAG)).toMatch(/^Ferie endret til Borte /)
  })

  it('en vaktperiode i cellelaget får den nye statusen dag for dag, i samme endring', () => {
    let s = makeState()
    for (const dag of [MAN, TIR]) s = added(s, d('f1', dag, S.duty1))
    const p = plan(s, { art: 'kanter', periode: { medarbeider: 'f1', status: S.duty1, fra: MAN, til: TIR }, fra: MAN, til: TIR, status: S.duty2 })
    expect(p.sperret).toEqual([])
    expect(p.endring.bytter).toEqual({ status: S.duty1, fra: MAN, til: TIR })
    const n = etter(s, p)
    for (const dag of [MAN, TIR]) expect(entryAt(n, 'f1', dag)?.statusId).toBe(S.duty2)
  })

  it('en status som ikke kan gjentas, kan ikke bli en periode som gjentas', () => {
    const blokker = [MAN, addDays(MAN, 14)]
    const alle = blokker.flatMap((b) => [0, 1, 2, 3, 4].map((i) => addDays(b, i)))
    const { s, serie } = medSerie(periodedeler({ status: S.vacation, fra: MAN, til: FRE, gjentas: { uker: 2, til: addDays(FRE, 14) } }), alle, S.vacation)
    const p = plan(s, { art: 'kanter', periode: { medarbeider: 'f1', status: S.vacation, fra: MAN, til: FRE, serie: 's1', blokk: MAN }, fra: MAN, til: FRE, status: S.duty1 }, {}, { serier: [serie] })
    expect(kanLagres(p)).toBe(false)
    expect(p.sperret.map((x) => x.grunn)).toContain('Vakt 1 kan ikke gjentas.')
  })
})

describe('en annen status for en periode som gjentas, med flere deler (#905, kontrollen)', () => {
  // Ferie man.–fre. annenhver uke; fra den tredje blokken med merknaden «Hytta» (en ny del, «Denne og alle fremtidige»).
  const blokker = [0, 14, 28, 42].map((n) => addDays(MAN, n))
  const SLUTT = addDays(blokker[3]!, 4)
  const [del] = periodedeler({ status: S.vacation, fra: MAN, til: FRE, gjentas: { uker: 2, til: SLUTT } })
  const deler: Statusserie['deler'] = [
    { ...del!, til: addDays(blokker[2]!, -1) },
    { ...del!, fra: blokker[2]!, merknad: 'Hytta' },
  ]
  const alle = blokker.flatMap((b) => [0, 1, 2, 3, 4].map((i) => addDays(b, i)))
  const oppsett = () => {
    const { s, serie } = medSerie(deler, alle, S.vacation)
    return { serie, s: { ...s, entries: s.entries.map((e) => (e.date >= blokker[2]! ? { ...e, note: 'Hytta' } : e)) } }
  }
  const ref = { medarbeider: 'f1', status: S.vacation, fra: MAN, til: FRE, serie: 's1', blokk: MAN }

  it('bare statusen: alle delene får den nye statusen med sin egen merknad, og ingen blokk blir borte', () => {
    const { s, serie } = oppsett()
    const p = plan(s, { art: 'kanter', periode: ref, fra: MAN, til: FRE, gjentas: { uker: 2, til: addDays(blokker[2]!, -1) }, status: S.away }, {}, { serier: [serie] })
    expect(p.sperret).toEqual([])
    const [gammel, ny] = p.endring.serier
    if (gammel?.art !== 'endre' || ny?.art !== 'ny') throw new Error('Den gamle serien endres, den nye lages')
    expect(gammel.deler).toEqual([])
    expect(ny.deler.map((d) => [d.fra, d.til, d.status, d.merknad ?? null])).toEqual([
      [MAN, addDays(blokker[2]!, -1), S.away, null],
      [blokker[2], SLUTT, S.away, 'Hytta'],
    ])
    expect(p.endring.bytter).toEqual({ status: S.vacation, fra: MAN, til: SLUTT })
    // Alle blokkene, også de i den senere delen, er nye forekomster. Første nyttårsdag hopper gjentakelsen over (#1159).
    expect(p.resultat.datoer).toEqual(alle.filter((d) => d !== '2027-01-01'))
  })

  it('en ny takt erstatter bare delen blokken er i; senere deler står i den gamle serien', () => {
    const { s, serie } = oppsett()
    const p = plan(s, { art: 'kanter', periode: ref, fra: MAN, til: FRE, gjentas: { uker: 3, til: addDays(blokker[2]!, -1) }, status: S.away }, {}, { serier: [serie] })
    const gammel = p.endring.serier[0]
    if (gammel?.art !== 'endre') throw new Error('Den gamle serien endres')
    expect(gammel.deler.map((d) => [d.fra, d.status, d.merknad ?? null])).toEqual([[blokker[2], S.vacation, 'Hytta']])
  })

  it('en gjentakelse som forlenges inn i den senere delen, frigir delen dit (ingen «Erstatt») og beholder merknaden der', () => {
    const { s, serie } = oppsett()
    const nySlutt = addDays(blokker[2]!, 1)
    const p = plan(s, { art: 'kanter', periode: ref, fra: MAN, til: FRE, gjentas: { uker: 2, til: nySlutt }, status: S.away }, {}, { serier: [serie] })
    expect(p.sperret).toEqual([])
    expect(p.andre).toEqual([])
    const [gammel, ny] = p.endring.serier
    if (gammel?.art !== 'endre' || ny?.art !== 'ny') throw new Error('Den gamle serien endres, den nye lages')
    // Resten av den senere delen står i den gamle serien, i samme takt.
    expect(gammel.deler.map((d) => [d.fra, d.anker, d.til, d.status, d.merknad ?? null])).toEqual([[addDays(nySlutt, 1), MAN, SLUTT, S.vacation, 'Hytta']])
    expect(ny.deler.map((d) => [d.fra, d.status, d.merknad ?? null])).toEqual([
      [MAN, S.away, null],
      [blokker[2], S.away, 'Hytta'],
    ])
    expect(p.endring.bytter).toEqual({ status: S.vacation, fra: MAN, til: nySlutt })
  })

  it('en tettere takt gir også ukene imellom (de var ikke fridager i perioden)', () => {
    const { s, serie } = oppsett()
    const p = plan(s, { art: 'kanter', periode: ref, fra: MAN, til: FRE, gjentas: { uker: 1, til: addDays(blokker[2]!, -1) }, status: S.away }, {}, { serier: [serie] })
    expect(p.sperret).toEqual([])
    expect(p.resultat.datoer).toEqual(expect.arrayContaining([addDays(MAN, 7), addDays(MAN, 21)]))
  })
})

describe('flere periodeendringer som ett steg (#900, flervalget)', () => {
  it('to medarbeidere: én endring hver, samlede følger og én beskrivelse', () => {
    let s = makeState()
    for (const dag of [MAN, TIR]) s = added(s, d('f1', dag, S.duty1))
    s = added(s, d('f4', ONS, S.duty2))
    const p = plan(s, {
      art: 'flere',
      operasjoner: [
        { art: 'fjern', periode: { medarbeider: 'f1', status: S.duty1, fra: MAN, til: TIR } },
        { art: 'fjern', periode: { medarbeider: 'f4', status: S.duty2, fra: ONS, til: ONS } },
      ],
    })
    expect(p.sperret).toEqual([])
    expect(p.endringer.map((e) => e.medarbeider)).toEqual(['f1', 'f4'])
    expect(p.udekket.map((u) => u.date).sort()).toEqual([MAN, TIR, ONS])
    expect(kanLagres(p)).toBe(true)
    expect(beskrivPeriodeendring(s, p, I_DAG)).toBe('2 statuser fjernet')
  })

  it('to tidsrom i samme serie skrives som én endring av serien', () => {
    const { s, serie } = medSerie(periodedeler({ status: S.vacation, fra: MAN, til: FRE }), [MAN, TIR, ONS, TOR, FRE], S.vacation)
    const ref = { medarbeider: 'f1', status: S.vacation, fra: MAN, til: FRE, serie: 's1' }
    const p = plan(s, { art: 'flere', operasjoner: [{ art: 'fjern', periode: ref, fra: MAN, til: MAN }, { art: 'fjern', periode: ref, fra: ONS, til: ONS }] }, {}, { serier: [serie] })
    expect(p.endringer).toHaveLength(1)
    const [e] = p.endringer[0]!.serier
    if (e?.art !== 'endre') throw new Error('Serien skal endres')
    expect(e.serie.revisjon).toBe(3)
    expect(p.endringer[0]!.serier).toHaveLength(1)
  })
})

describe('merknaden for hele perioden (#923)', () => {
  const ferie = { medarbeider: 'f1', status: S.vacation, fra: MAN, til: FRE, serie: 's1' }
  const oppsett = () => {
    const { s: uten, serie: gammel } = medSerie(periodedeler({ status: S.vacation, fra: MAN, til: FRE }), [MAN, TIR, ONS, TOR, FRE], S.vacation)
    const serie: Statusserie = { ...gammel, deler: delerFraDager(S.vacation, MAN, FRE, (x) => (x === ONS ? { merknad: 'Hytta' } : {})) }
    return { serie, s: { ...uten, entries: uten.entries.map((e) => (e.date === ONS ? { ...e, note: 'Hytta' } : e)) } }
  }

  it('en serieperiode får den samme merknaden hver dag, også over en datert merknad, uten valg', () => {
    const { s, serie } = oppsett()
    const p = plan(s, { art: 'kanter', periode: ferie, fra: MAN, til: FRE, merknad: 'Kurs' }, {}, { serier: [serie] })
    expect(p.sperret).toEqual([])
    expect(p.trengerValg).toEqual([])
    expect(kanLagres(p)).toBe(true)
    const e = p.endring.serier[0]
    if (e?.art !== 'endre') throw new Error('Serien endres')
    expect(e.deler).toEqual(periodedeler({ status: S.vacation, fra: MAN, til: FRE, merknad: 'Kurs' }))
    expect(p.resultat).toMatchObject({ fra: MAN, til: FRE })
    expect(beskrivPeriodeendring(s, p, I_DAG)).toMatch(/^Merknad for Ferie .+ endret$/)
  })

  it('en tom merknad fjerner merknadene, og nye datoer flyttes i samme operasjon', () => {
    const { s, serie } = oppsett()
    const p = plan(s, { art: 'kanter', periode: ferie, fra: MAN, til: TOR, merknad: null }, {}, { serier: [serie] })
    const e = p.endring.serier[0]
    if (e?.art !== 'endre') throw new Error('Serien endres')
    expect(e.deler).toEqual(periodedeler({ status: S.vacation, fra: MAN, til: TOR }))
    expect(beskrivPeriodeendring(s, p, I_DAG)).toMatch(/^Ferie endret til /)
  })

  it('uten merknad i operasjonen beholder dagene sine merknader (som før)', () => {
    const { s, serie } = oppsett()
    const p = plan(s, { art: 'kanter', periode: ferie, fra: MAN, til: FRE }, {}, { serier: [serie] })
    expect(kanLagres(p)).toBe(false)
  })

  it.each([
    ['en medarbeider', 'reader', 'Gammel'],
    ['vaktplanansvarlige (#945)', 'planner', 'Ny'],
  ] as const)('i cellelaget får hver dag fra i dag merknaden; dagene som har vært, står for %s', (_, role, forIDag) => {
    const I_GAR = addDays(I_DAG, -1)
    const I_MORGEN = addDays(I_DAG, 1)
    let s = makeState()
    s = added(s, d('f1', I_GAR, S.homeOffice, { note: 'Gammel' }))
    s = added(s, d('f1', I_DAG, S.homeOffice, { note: 'Gammel' }))
    s = added(s, d('f1', I_MORGEN, S.homeOffice))
    const p = plan(s, { art: 'kanter', periode: { medarbeider: 'f1', status: S.homeOffice, fra: I_GAR, til: I_MORGEN }, fra: I_GAR, til: I_MORGEN, merknad: 'Ny' }, {}, { role, meg: 'f1' })
    expect(p.sperret).toEqual([])
    expect(p.merknadskonflikter).toEqual([])
    const n = etter(s, p)
    expect(entryAt(n, 'f1', I_GAR)?.note).toBe(forIDag)
    expect(entryAt(n, 'f1', I_DAG)?.note).toBe('Ny')
    expect(entryAt(n, 'f1', I_MORGEN)?.note).toBe('Ny')
  })

  it('sammen med en annen status får den nye perioden merknaden hver dag', () => {
    const { s, serie } = oppsett()
    const p = plan(s, { art: 'kanter', periode: ferie, fra: MAN, til: FRE, status: S.away, merknad: 'Kurs' }, {}, { serier: [serie] })
    const ny = p.endring.serier[1]
    if (ny?.art !== 'ny') throw new Error('Ny serie')
    expect(ny.deler.every((x) => x.status === S.away && x.merknad === 'Kurs')).toBe(true)
  })

  it('en blokk i en periode som gjentas: merknaden gjelder blokken og gjentakelsen videre', () => {
    const blokker = [MAN, addDays(MAN, 14)]
    const alle = blokker.flatMap((b) => [0, 1, 2, 3, 4].map((i) => addDays(b, i)))
    const { s, serie } = medSerie(periodedeler({ status: S.vacation, fra: MAN, til: FRE, gjentas: { uker: 2, til: addDays(FRE, 14) } }), alle, S.vacation)
    const ref = { ...ferie, blokk: MAN }
    const p = plan(s, { art: 'kanter', periode: ref, fra: MAN, til: FRE, merknad: 'Kurs' }, {}, { serier: [serie] })
    expect(p.sperret).toEqual([])
    const e = p.endring.serier[0]
    if (e?.art !== 'endre') throw new Error('Serien endres')
    expect(e.deler.map((x) => [x.fra, x.merknad])).toEqual([[MAN, 'Kurs']])
  })
})

describe('vaktplanansvarlige også før i dag, og en forekomst i en vanlig gjentakelse (#945)', () => {
  const FORBI = ['2026-11-17', '2026-11-18', '2026-11-19']
  const ferie = { medarbeider: 'f1', status: S.vacation, fra: FORBI[0]!, til: FORBI[2]!, serie: 's1' }
  const forbi = () => medSerie(periodedeler({ status: S.vacation, fra: FORBI[0]!, til: FORBI[2]! }), FORBI, S.vacation)
  /** Datoene f1 har statusen etter planen. */
  const dager = (s: PlannerState, p: ReturnType<typeof plan>, status: string = S.vacation) =>
    etter(s, p)
      .entries.filter((e) => e.personId === 'f1' && e.statusId === status)
      .map((e) => e.date)
      .sort()

  it('en periode som har vært, flyttes dag for dag, også til før i dag; serien bygges av databasen', () => {
    const { s, serie } = forbi()
    const p = plan(s, { art: 'flytt', periode: ferie, nyFra: '2026-11-10' }, {}, { serier: [serie] })
    expect(p.sperret).toEqual([])
    expect(p.endring.serier).toEqual([])
    expect(dager(s, p)).toEqual(['2026-11-10', '2026-11-11', '2026-11-12'])
    expect(kanLagres(p)).toBe(true)
    // Fra en dag som har vært, til fremtiden.
    const frem = plan(s, { art: 'flytt', periode: ferie, nyFra: MAN }, {}, { serier: [serie] })
    expect([frem.sperret, frem.endring.serier]).toEqual([[], []])
    expect(dager(s, frem)).toEqual([MAN, TIR, ONS])
  })

  it('en periode i fremtiden flyttes til før i dag, og en ny periode kan begynne før i dag', () => {
    const { s, serie } = medSerie(periodedeler({ status: S.vacation, fra: MAN, til: ONS }), [MAN, TIR, ONS], S.vacation)
    const p = plan(s, { art: 'flytt', periode: { ...ferie, fra: MAN, til: ONS }, nyFra: '2026-11-20' }, {}, { serier: [serie] })
    expect([p.sperret, p.endring.serier]).toEqual([[], []])
    expect(dager(s, p)).toEqual(['2026-11-20', '2026-11-21', '2026-11-22'])
    const ny = plan(makeState(), { art: 'sett', medarbeider: 'f1', status: S.vacation, fra: '2026-11-20', til: TIR })
    expect([ny.sperret, ny.endring.serier]).toEqual([[], []])
    expect(ny.resultat).toMatchObject({ fra: '2026-11-20', til: TIR })
  })

  it('kantene og fjerningen gjelder også dagene som har vært', () => {
    const { s, serie } = forbi()
    const kanter = plan(s, { art: 'kanter', periode: ferie, fra: '2026-11-16', til: '2026-11-18' }, {}, { serier: [serie] })
    expect([kanter.sperret, kanter.endring.serier]).toEqual([[], []])
    expect(dager(s, kanter)).toEqual(['2026-11-16', '2026-11-17', '2026-11-18'])
    const bytte = plan(s, { art: 'kanter', periode: ferie, fra: ferie.fra, til: ferie.til, status: S.away }, {}, { serier: [serie] })
    expect(bytte.sperret).toEqual([])
    expect(dager(s, bytte, S.away)).toEqual(FORBI)
    const fjern = plan(s, { art: 'fjern', periode: ferie, fra: ferie.fra }, {}, { serier: [serie] })
    expect([fjern.sperret, fjern.endring.serier]).toEqual([[], []])
    expect(dager(s, fjern)).toEqual([])
  })

  it('en medarbeider endrer fortsatt bare fra i dag', () => {
    const { s, serie } = forbi()
    const p = plan(s, { art: 'flytt', periode: ferie, nyFra: '2026-11-10' }, {}, { serier: [serie], role: 'reader', meg: 'f1' })
    expect(kanLagres(p)).toBe(false)
  })

  it('en forekomst i en vanlig gjentakelse er én dag: den flyttes alene, også til før i dag, og resten av serien står', () => {
    const regel = { frekvens: 'uke' as const, intervall: 1, ukedager: [1], slutt: { type: 'aldri' as const } }
    const forekomster = [MAN, NESTE_MAN, addDays(NESTE_MAN, 7)]
    const { s, serie } = medSerie([{ fra: MAN, anker: MAN, status: S.homeOffice, regel }], forekomster, S.homeOffice)
    const ref = { medarbeider: 'f1', status: S.homeOffice, fra: NESTE_MAN, til: NESTE_MAN, serie: 's1' }
    for (const nyFra of [addDays(NESTE_MAN, 2), '2026-11-18']) {
      const p = plan(s, { art: 'flytt', periode: ref, nyFra }, {}, { serier: [serie] })
      expect(p.sperret).toEqual([])
      expect(p.endring.serier).toEqual([])
      expect(p.resultat).toMatchObject({ fra: nyFra, til: nyFra, dager: 1 })
      expect(dager(s, p, S.homeOffice)).toEqual([nyFra, MAN, addDays(NESTE_MAN, 7)].sort())
    }
  })
})

describe('like statuser over helgen (#951)', () => {
  const medBro = (s: PlannerState): PlannerState => ({ ...s, rules: { ...s.rules, periodsBridgeDaysOff: true } })
  const hjemme = (fra: string, til: string): Periodeoperasjon => ({ art: 'sett', medarbeider: 'f3', status: S.homeOffice, fra, til })

  it('viser en lik status over helgen som en sammenslåing bare med minst to arbeidsdager på hver side', () => {
    let s = medBro(makeState())
    s = added(s, d('f3', FRE, S.homeOffice))
    // Mandag–tirsdag med fredag alene foran: ingen sammenslåing.
    expect(plan(s, hjemme(NESTE_MAN, addDays(NESTE_MAN, 1))).sammenslaas).toEqual([])
    s = added(s, d('f3', TOR, S.homeOffice))
    // Torsdag–fredag foran: én periode.
    expect(plan(s, hjemme(NESTE_MAN, addDays(NESTE_MAN, 1))).sammenslaas).toEqual([expect.objectContaining({ fra: TOR, til: FRE })])
    // Bare mandag: står for seg.
    expect(plan(s, hjemme(NESTE_MAN, NESTE_MAN)).sammenslaas).toEqual([])
  })

  it('sender en uttrykkelig periode som lagres dag for dag over fridager, så databasen slår den sammen', () => {
    // Før i dag (24. nov.): vaktplanansvarlig lager Opplæring fredag 20.–mandag 23. nov., dag for dag uten helgen.
    const op: Periodeoperasjon = { art: 'sett', medarbeider: 'f3', status: S.training, fra: '2026-11-20', til: '2026-11-23' }
    const p = plan(medBro(makeState()), op)
    expect([p.sperret, p.endring.serier, p.resultat.datoer]).toEqual([[], [], ['2026-11-20', '2026-11-23']])
    expect(p.endring.uttrykkelig).toEqual([{ status: S.training, fra: '2026-11-20', til: '2026-11-23' }])
    // Uten fridager imellom, eller der periodene ikke går over fridagene: ingenting å sende.
    expect(plan(medBro(makeState()), { ...op, fra: '2026-11-17', til: '2026-11-19' }).endring.uttrykkelig).toBeUndefined()
    expect(plan(makeState(), op).endring.uttrykkelig).toBeUndefined()
    // En periode i en serie (fra i dag) trenger det ikke: serien er perioden.
    expect(plan(medBro(makeState()), hjemme(FRE, NESTE_MAN)).endring.uttrykkelig).toBeUndefined()
  })
})

describe('en periode som begynner lenger frem enn ett år (#1109)', () => {
  const H = addDays(I_DAG, SERIEHORISONT_DAGER)
  const ferie = (fra: string, til: string): Periodeoperasjon => ({ art: 'sett', medarbeider: 'f3', status: S.vacation, fra, til })

  it('sier at perioden begynner for langt frem, og ikke at den er uten dager', () => {
    const p = plan(makeState(), ferie(addDays(H, 1), addDays(H, 5)))
    expect(p.sperret).toEqual([PERIODESPERRE.forLangtFrem(H)])
    expect(p.sperret[0]!.grunn).toContain('inntil ett år frem')
    expect(kanLagres(p)).toBe(false)
  })

  it('lagrer en periode som begynner innenfor året, og sier som før når perioden er uten dager av en annen grunn', () => {
    expect(plan(makeState(), ferie(addDays(H, -2), addDays(H, 5))).sperret).toEqual([])
    // Opplæring står ikke i helgen: lørdag–søndag har ingen dager.
    expect(plan(makeState(), { art: 'sett', medarbeider: 'f3', status: S.training, fra: LOR, til: addDays(LOR, 1) }).sperret).toEqual([PERIODESPERRE.tom])
  })
})

describe('perioder ved siden av andre statuser samme dag (#1028)', () => {
  const med = (s: PlannerState): PlannerState => ({ ...s, rules: withCombinations(s.rules) })
  /** Legger en registrering til ved siden av dem medarbeideren alt har den dagen. */
  const leggTil = (s: PlannerState, dr: ReturnType<typeof d>): PlannerState => {
    const ny = added({ ...s, entries: s.entries.filter((e) => e.personId !== dr.personId || e.date !== dr.date) }, dr)
    const e = ny.entries.find((x) => x.personId === dr.personId && x.date === dr.date)!
    return { ...s, entries: [...s.entries, { ...e, id: `${e.id}-${dr.statusId}` }] }
  }
  /** Statusene (sortert) som tas ut av dagen. */
  const tasUt = (p: ReturnType<typeof plan>, dato: string) =>
    p.endring.celler
      .filter((c) => c.date === dato)
      .flatMap((c) => c.for.filter((x) => !c.etter.some((y) => y.id === x.id)).map((x) => x.statusId))
      .sort()
  const sett = (status: string): Periodeoperasjon => ({ art: 'sett', medarbeider: 'f1', status, fra: MAN, til: FRE })

  it('legger en periode ved siden av en status den kan kombineres med, uten valg', () => {
    const s = med(leggTil(makeState(), d('f1', TIR, S.homeOffice)))
    const p = plan(s, sett(S.research))
    expect(p.andre).toEqual([])
    expect(p.trengerValg).toEqual([])
    expect(p.resultat.datoer).toEqual([MAN, TIR, ONS, TOR, FRE])
    expect(tasUt(p, TIR)).toEqual([])
  })

  it('viser hver registrering en periode tar ut, og erstatter alle etter valget', () => {
    const s = med(leggTil(leggTil(makeState(), d('f1', TIR, S.homeOffice)), d('f1', TIR, S.research)))
    expect(s.entries.filter((e) => e.date === TIR)).toHaveLength(2)
    const p = plan(s, sett(S.vacation))
    expect(p.andre.map((a) => [a.dato, a.status]).sort()).toEqual([
      [TIR, S.homeOffice],
      [TIR, S.research],
    ].sort())
    expect(p.trengerValg).toEqual(['andre'])
    const erstatt = plan(s, sett(S.vacation), { andre: 'erstatt' })
    expect(erstatt.resultat.datoer).toContain(TIR)
    expect(tasUt(erstatt, TIR)).toEqual([S.homeOffice, S.research].sort())
    // Behold: dagen er et unntak i perioden, og begge registreringene står.
    const behold = plan(s, sett(S.vacation), { andre: 'behold' })
    expect(behold.resultat.datoer).not.toContain(TIR)
    expect(tasUt(behold, TIR)).toEqual([])
  })

  it('er uendret uten kombinasjonene i katalogen: den andre statusen må erstattes eller beholdes', () => {
    const s = added(makeState(), d('f1', TIR, S.homeOffice))
    expect(plan(s, sett(S.research)).andre.map((a) => [a.dato, a.status])).toEqual([[TIR, S.homeOffice]])
  })
})
