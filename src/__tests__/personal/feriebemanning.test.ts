/**
 * Bemanningen i ferieplanleggingen (#1047, docs/personal.md §6.6,
 * `ferie.ts`): tilgjengelige per stillingsgruppe og arbeidsdag, nivåene ved
 * grenseverdiene, de to scenarioene og de sårbare periodene. Fasiten er regnet
 * for hånd fra oppsettet under (tre LIS og tre overleger, sårbar under 3,
 * svært sårbar under 2), ikke av koden. Bare syntetiske medarbeidere.
 */
import { describe, expect, it } from 'vitest'
import { defaultRuleSet, RULES_EPOCH, STATUS_IDS as S } from '@delt/personal/catalog'
import { bemanningsdager, innvilgetI, nivaFor, sarbarePerioder, simulerFerie, withVacationPlanning, type Simulertonske } from '@delt/personal/ferie'
import type { CalendarEntry, PlannerState } from '@delt/personal/types'
import { hentetidsrom, horisont, regnesTil } from '../../personal/ferie/bemanning'
import { dekningFor, udekketTekst } from '../../personal/kalender/visning'
import { makeState, person } from './fixtures'

// Mandag 11. januar 2027 til fredag 15.; lørdag og søndag 16.–17.; mandag 18.
const MAN = '2027-01-11'
const TIR = '2027-01-12'
const ONS = '2027-01-13'
const TOR = '2027-01-14'
const FRE = '2027-01-15'
const MAN2 = '2027-01-18'

function tilstand(entries: [string, string, string][] = []): PlannerState {
  const s = makeState()
  return {
    ...s,
    rules: withVacationPlanning(defaultRuleSet()),
    people: [person('l1', 'lis'), person('l2', 'lis'), person('l3', 'lis'), person('o1', 'overlege'), person('o2', 'overlege'), person('o3', 'overlege')],
    peopleFrom: RULES_EPOCH,
    entries: entries.map(([personId, date, statusId], i): CalendarEntry => ({ id: `e${i}`, personId, date, statusId, ruleVersion: 1 })),
  }
}

/** Tallene per dag som «dato LIS/overleger nivå». */
const tall = (s: PlannerState, fra = MAN, til = FRE) =>
  bemanningsdager(s, fra, til, '2027-01-01').map((d) => `${d.dato} ${d.grupper.map((g) => g.antall).join('/')} ${d.niva}`)

describe('nivåene', () => {
  it('følger tersklene ved 0, 1, 2 og 3', () => {
    const g = { vulnerableBelow: 3, criticalBelow: 2 }
    expect([0, 1, 2, 3, 4].map((n) => nivaFor(g, n))).toEqual(['kritisk', 'kritisk', 'sarbar', 'ordinar', 'ordinar'])
  })
})

describe('tilgjengelige per stillingsgruppe', () => {
  it('teller dem som er planlagt til stede på arbeidsdagene, med den mest sårbare gruppen som dagens nivå', () => {
    const s = tilstand([
      ['l1', TIR, S.vacation],
      ['l1', ONS, S.vacation],
      ['l2', ONS, S.homeOffice],
      ['o1', TOR, S.away],
      ['o2', TOR, S.wishOff],
      ['o3', TOR, S.timeOff],
      // Til stede: vakt, Møte og Opplæring.
      ['l3', FRE, S.duty1],
      ['l2', FRE, S.meeting],
      ['l1', FRE, S.training],
    ])
    // Helgen er ikke med.
    expect(tall(s, MAN, MAN2)).toEqual([
      `${MAN} 3/3 ordinar`,
      `${TIR} 2/3 sarbar`,
      `${ONS} 1/3 kritisk`,
      `${TOR} 3/0 kritisk`,
      `${FRE} 3/3 ordinar`,
      `${MAN2} 3/3 ordinar`,
    ])
  })

  it('bruker hovedstatusen når dagen har flere statuser, og teller hver medarbeider én gang', () => {
    // Vakt 1 og Hjemmekontor samme dag: vakten er hovedstatusen og er til stede.
    const s = tilstand([
      ['l1', MAN, S.duty1],
      ['l1', MAN, S.homeOffice],
    ])
    expect(tall(s, MAN, MAN)).toEqual([`${MAN} 3/3 ordinar`])
  })

  it('bruker stillingen og medlemskapet som gjelder dagen', () => {
    const s = tilstand()
    // l3 blir overlege fra torsdag, og o3 slutter fra fredag.
    const etter = s.people.map((p) => (p.id === 'l3' ? { ...p, categoryId: 'overlege' } : p))
    const s2: PlannerState = {
      ...s,
      peopleSchedule: [
        { effectiveFrom: TOR, people: etter },
        { effectiveFrom: FRE, people: etter.map((p) => (p.id === 'o3' ? { ...p, active: false } : p)) },
      ],
    }
    expect(tall(s2, ONS, FRE)).toEqual([`${ONS} 3/3 ordinar`, `${TOR} 2/4 sarbar`, `${FRE} 2/3 sarbar`])
  })

  it('er tom uten stillingsgrupper i oppsettet', () => {
    const s = tilstand()
    expect(bemanningsdager({ ...s, rules: { ...s.rules, staffingLevels: undefined } }, MAN, FRE, '2027-01-01')).toEqual([])
  })
})

describe('scenarioene', () => {
  // l1 ønsker fri tirsdag–onsdag (onsdag foreløpig godkjent), l2 onsdag (avvist), o1 har lagt inn ferie selv torsdag.
  const s = tilstand([
    ['l1', TIR, S.wishOff],
    ['l1', ONS, S.wishOff],
    ['l2', ONS, S.wishOff],
    ['o1', TOR, S.vacation],
  ])
  const onsker: Simulertonske[] = [
    { medarbeider: 'l1', art: 'onske', datoer: [TIR, ONS], deler: [{ fra: TIR, til: TIR }, { fra: ONS, til: ONS, vurdering: 'godkjenn' }] },
    { medarbeider: 'l2', art: 'onske', datoer: [ONS], deler: [{ fra: ONS, til: ONS, vurdering: 'avvis' }] },
    { medarbeider: 'o1', art: 'ferie', datoer: [TOR], deler: [{ fra: TOR, til: TOR }] },
  ]

  it('«Alle ferieønsker innvilget» regner hvert uavklart ønske som fravær, uansett vurdering', () => {
    expect(tall(simulerFerie(s, onsker, 'alle'), TIR, TOR)).toEqual([`${TIR} 2/3 sarbar`, `${ONS} 1/3 kritisk`, `${TOR} 3/2 sarbar`])
  })

  it('«Foreløpige vurderinger» regner bare de godkjente; avviste og ikke vurderte ønsker om fri finnes ikke', () => {
    const sim = simulerFerie(s, onsker, 'forelopige')
    expect(tall(sim, TIR, TOR)).toEqual([`${TIR} 3/3 ordinar`, `${ONS} 2/3 sarbar`, `${TOR} 3/2 sarbar`])
    // Den godkjente datoen er ferie i simuleringen; kalenderen er uendret.
    expect(sim.entries.filter((e) => e.personId === 'l1').map((e) => `${e.date} ${e.statusId}`)).toEqual([`${ONS} ${S.vacation}`])
    expect(s.entries).toHaveLength(4)
  })

  it('regner egenregistrert ferie som fravær til den er avvist', () => {
    const avvist = onsker.map((o) => (o.art === 'ferie' ? { ...o, deler: [{ fra: TOR, til: TOR, vurdering: 'avvis' as const }] } : o))
    expect(innvilgetI('forelopige', onsker[2]!, TOR)).toBe(true)
    expect(tall(simulerFerie(s, avvist, 'forelopige'), TOR, TOR)).toEqual([`${TOR} 3/3 ordinar`])
  })
})

describe('de sårbare periodene', () => {
  it('slår sammen påfølgende arbeidsdager over helgen bare med samme nivå og de samme tallene', () => {
    const s = tilstand([
      ['l1', TOR, S.vacation],
      ['l1', FRE, S.vacation],
      ['l1', MAN2, S.vacation],
      ['l2', '2027-01-19', S.vacation],
      ['l1', '2027-01-19', S.vacation],
      ['o1', '2027-01-21', S.vacation],
    ])
    const p = sarbarePerioder(bemanningsdager(s, MAN, '2027-01-22', '2027-01-01'))
    expect(p.map((x) => `${x.fra}–${x.til} ${x.niva} ${x.grupper.map((g) => g.antall).join('/')} ${x.dager}`)).toEqual([
      `${TOR}–${MAN2} sarbar 2/3 3`,
      '2027-01-19–2027-01-19 kritisk 1/3 1',
      // Onsdag 20. er ordinær og bryter.
      '2027-01-21–2027-01-21 sarbar 3/2 1',
    ])
  })
})

describe('i den vanlige kalenderen', () => {
  it('viser sårbar bemanning bare for dem den gjelder, på arbeidsdager fra i dag, etter registreringene', () => {
    const s = tilstand([
      ['l1', TIR, S.vacation],
      ['l1', ONS, S.vacation],
      ['l2', ONS, S.homeOffice],
    ])
    const [lis, overleger] = s.rules.staffingLevels!.groups.map((g) => g.name)
    expect(dekningFor(s, TIR, '2027-01-01', false, true).bemanning).toEqual({ niva: 'sarbar', tekst: `Sårbar bemanning: ${lis} 2, ${overleger} 3` })
    expect(dekningFor(s, ONS, '2027-01-01', false, true).bemanning).toEqual({ niva: 'kritisk', tekst: `Svært sårbar bemanning: ${lis} 1, ${overleger} 3` })
    expect(udekketTekst(dekningFor(s, ONS, '2027-01-01', false, true))).toBe(`Svært sårbar bemanning: ${lis} 1, ${overleger} 3`)
    // Ordinær, uten rett til å se den, og før i dag: ingenting.
    expect(dekningFor(s, MAN, '2027-01-01', false, true).bemanning).toBeUndefined()
    expect(dekningFor(s, TIR, '2027-01-01', false, false).bemanning).toBeUndefined()
    expect(dekningFor(s, TIR, TOR, false, true).bemanning).toBeUndefined()
  })
})

describe('tidsrommet bemanningen regnes for', () => {
  it('henter også dagene tidslinjen viser, høyst 400 dager, og stopper beregningen der kalenderen ikke er fullstendig', () => {
    // Fra i dag til månedsslutt etter det siste ønsket (minst et halvt år).
    const h = horisont('2026-12-18', [{ til: '2027-06-30' }])
    expect(h).toEqual({ fra: '2026-12-18', til: '2027-06-30' })
    // Tidslinjen viser hele uker: fra mandag før i dag og til søndag etter månedsslutt.
    expect(hentetidsrom(h, { fra: '2026-12-14', til: '2027-07-04' })).toEqual({ fra: '2026-12-14', til: '2027-07-04' })
    expect(hentetidsrom(h, null)).toEqual(h)
    // Aldri mer enn 400 dager fra starten (det kalenderen gir på én gang).
    expect(hentetidsrom(h, { fra: '2026-12-14', til: '2028-02-06' })).toEqual({ fra: '2026-12-14', til: '2028-01-17' })
    // De gjentakende statusene står til 18.12.2027; horisonten etter det regnes ikke.
    const lang = horisont('2026-12-18', [{ til: '2028-01-10' }])
    expect(lang.til).toBe('2028-01-21')
    expect(regnesTil(lang.til, { komplett: { fra: '2026-12-18', til: '2027-12-18' } })).toEqual({ til: '2027-12-18', avkortet: '2027-12-18' })
    expect(regnesTil(h.til, { komplett: { fra: '2026-12-18', til: '2027-12-18' } })).toEqual({ til: '2027-06-30', avkortet: null })
  })
})
