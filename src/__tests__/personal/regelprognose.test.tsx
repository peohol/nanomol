// @vitest-environment jsdom
/**
 * Konsekvensvurderingen ved endrede regler (P7c, #672, docs/personal.md
 * §8.8, A-REG-07): prognosen for fordelingen mellom stillingsgruppene før og
 * etter (`prognose.ts`) og den dynamiske teksten i dialogen
 * (`Konsekvenser.tsx`, `Fordelingstekst.tsx`), med bare syntetiske
 * medarbeidere.
 *
 * Uavhengig fasit (Peder 2.12.2026): seks LIS og fire overleger, alle
 * kvalifisert for Vakt 1 og med vaktandel 100 %.
 * - 2:1 → 1:3: 12/16 = 75 % og 4/16 = 25 % → 6/18 = 33⅓ % og 12/18 = 66⅔ %;
 *   per medarbeider (1/18)/(2/16) − 1 = −55,56 % og (3/18)/(1/16) − 1 = +166,67 %.
 * - 2:1 → 1:1: 75/25 % → 6/10 = 60 % og 4/10 = 40 %;
 *   (1/10)/(2/16) − 1 = −20 % og (1/10)/(1/16) − 1 = +60 %.
 */
import { cleanup, render, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { allocationSettings, STATUS_IDS as S } from '@delt/personal/catalog'
import { ruleImpact } from '@delt/personal/commands'
import type { PlannerState, RuleSet, StaffCategory, StaffingRequirement } from '@delt/personal/types'
import { Konsekvenser } from '../../personal/regler/Konsekvenser'
import { endringer } from '../../personal/regler/konsekvens'
import { settRollevekt } from '../../personal/regler/modell'
import { fordeling, heltallsfaktor, medarbeidergrunnlag, overgang, sammeFordeling, vurderinger, type Fordeling } from '../../personal/regler/prognose'
import { makeState, person } from './fixtures'

const DAG = '2026-03-02'
const SPESIALIST: StaffCategory = { id: 'spesialist', name: 'Spesialist', short: 'SP' }

/** `n` medarbeidere i stillingen, kvalifisert for begge vaktene med mindre annet er oppgitt. */
const gruppe = (stilling: string, n: number, kvalifikasjoner?: string[]) => Array.from({ length: n }, (_, i) => person(`${stilling}${i + 1}`, stilling, kvalifikasjoner))

/** Seks LIS og fire overleger, alle med vaktandel 100 %. */
function fasit(ekstra: Partial<PlannerState> = {}): PlannerState {
  return { ...makeState(), people: [...gruppe('lis', 6), ...gruppe('overlege', 4)], ...ekstra }
}

/** Rollevektene for `statusId` satt til `vekter`. */
const medVekter = (r: RuleSet, statusId: string, vekter: Record<string, number>): RuleSet =>
  Object.entries(vekter).reduce((x, [k, v]) => settRollevekt(x, statusId, k, v), r)

const klar = (f: Fordeling | null | undefined) => {
  if (f?.slag !== 'fordeling') throw new Error(`ingen fordeling: ${JSON.stringify(f)}`)
  return f
}
const andel = (f: Fordeling | null | undefined, stilling: string) => klar(f).andeler.find((a) => a.stilling === stilling)!

/** Prognosen for Vakt 1 fra `for_` til `etter`. */
function prognose(tilstand: PlannerState, for_: RuleSet, etter: RuleSet, statusId: string = S.duty1) {
  const v = vurderinger(tilstand, for_, etter, DAG, endringer(for_, etter)).find((x) => x.statusId === statusId)!
  return v.prognose!
}

/** Teksten i dialogen: hvert avsnitt og hvert punkt for seg, med mellomrommene samlet. */
const tekst = (el: HTMLElement | null | undefined) => (el?.textContent ?? '').replace(/\s+/g, ' ').trim()
const linjer = (el: HTMLElement) => [...el.querySelectorAll('p, li')].map((x) => tekst(x as HTMLElement))

function vis(tilstand: PlannerState, utkast: RuleSet) {
  render(
    <Konsekvenser
      gjeldende={tilstand.rules}
      utkast={utkast}
      kategorier={tilstand.categories}
      grunnlag={{ tilstand, iDag: DAG, virkning: ruleImpact(tilstand, utkast, DAG), forslag: false }}
    />,
  )
}
const endringene = () => within(screen.getByRole('region', { name: 'Endringene' })).getAllByRole('listitem').map((l) => tekst(l))
const vurdering = (status = 'Vakt 1') => linjer(screen.getByRole('region', { name: `Vurdering av ${status}` }))

afterEach(() => cleanup())

describe('prognosen for fordelingen mellom stillingene', () => {
  it('2:1 → 1:3 gir 75/25 % → 33⅓/66⅔ % og −55,56 %/+166,67 % per medarbeider, regnet uavrundet', () => {
    const s = fasit()
    const p = prognose(s, s.rules, medVekter(s.rules, S.duty1, { lis: 1, overlege: 3 }))
    expect(klar(p.for_).vakter).toBe(16)
    expect(klar(p.etter).vakter).toBe(18)
    expect(klar(p.for_).eksakt && klar(p.etter).eksakt).toBe(true)
    expect([andel(p.for_, 'lis').andel, andel(p.for_, 'overlege').andel]).toEqual([0.75, 0.25])
    expect(andel(p.etter, 'lis').andel).toBeCloseTo(1 / 3, 12)
    expect(andel(p.etter, 'overlege').andel).toBeCloseTo(2 / 3, 12)
    expect([andel(p.for_, 'lis').vakterHver, andel(p.for_, 'overlege').vakterHver, andel(p.etter, 'lis').vakterHver, andel(p.etter, 'overlege').vakterHver]).toEqual([2, 1, 1, 3])
    const lis = overgang(andel(p.for_, 'lis'), andel(p.etter, 'lis'))
    const ol = overgang(andel(p.for_, 'overlege'), andel(p.etter, 'overlege'))
    expect(lis).toEqual({ slag: 'endring', relativ: expect.closeTo(-5 / 9, 12) })
    expect(ol).toEqual({ slag: 'endring', relativ: expect.closeTo(5 / 3, 12) })
    const prosentpoeng = (o: typeof lis) => (o?.slag === 'endring' ? Math.round(o.relativ * 10000) / 100 : null)
    expect([prosentpoeng(lis), prosentpoeng(ol)]).toEqual([-55.56, 166.67])
  })

  it('2:1 → 1:1 gir 75/25 % → 60/40 % og −20 %/+60 % per medarbeider', () => {
    const s = fasit()
    const p = prognose(s, s.rules, medVekter(s.rules, S.duty1, { lis: 1 }))
    expect([andel(p.etter, 'lis').andel, andel(p.etter, 'overlege').andel]).toEqual([0.6, 0.4])
    expect(klar(p.etter)).toMatchObject({ vakter: 10, like: true })
    expect(overgang(andel(p.for_, 'lis'), andel(p.etter, 'lis'))).toEqual({ slag: 'endring', relativ: expect.closeTo(-0.2, 12) })
    expect(overgang(andel(p.for_, 'overlege'), andel(p.etter, 'overlege'))).toEqual({ slag: 'endring', relativ: expect.closeTo(0.6, 12) })
  })

  it('bruker bare aktive, kvalifiserte medarbeidere og deres vaktandeler', () => {
    const s = fasit({
      people: [...gruppe('lis', 6), ...gruppe('overlege', 4), ...gruppe('ikkekval', 2, [S.duty2]).map((p) => ({ ...p, categoryId: 'overlege' })), { ...person('borte', 'lis'), active: false }],
      dutyShares: { overlege1: { ordinary: [{ from: '2026-01-01', percent: 50 }], temporary: [] } },
    })
    expect(medarbeidergrunnlag(s, s.rules, S.duty1, DAG)).toEqual([
      { stilling: 'lis', antall: 6, vaktandel: 6, lik: 1, ukvalifiserte: 0 },
      { stilling: 'overlege', antall: 4, vaktandel: 3.5, lik: null, ukvalifiserte: 2 },
    ])
    // LIS 6 · 2 = 12, overleger 3,5 · 1 = 3,5: for hver 31 er det 24 og 7.
    const f = klar(fordeling(medarbeidergrunnlag(s, s.rules, S.duty1, DAG), s.rules.staffing[0]!))
    expect(f).toMatchObject({ vakter: 31, eksakt: true, like: false })
    expect(f.andeler.map((a) => [a.stilling, a.vakter, a.vakterHver])).toEqual([
      ['lis', 24, 4],
      ['overlege', 7, null],
    ])
  })

  it('forenkler desimalvekter, og bruker 100 med omtrentlige tall når forholdstallet blir for stort', () => {
    expect(heltallsfaktor([1.5, 1])).toBe(2)
    expect(heltallsfaktor([2, 4])).toBe(0.5)
    expect(heltallsfaktor([Math.PI])).toBeNull()
    const s = fasit()
    const halv = klar(fordeling(medarbeidergrunnlag(s, s.rules, S.duty1, DAG), { ...s.rules.staffing[0]!, categoryWeights: { lis: 1.5, overlege: 1 } }))
    // 6 · 3 + 4 · 2 = 26.
    expect(halv).toMatchObject({ vakter: 26, eksakt: true })
    expect(halv.andeler.map((a) => a.vakterHver)).toEqual([3, 2])
    const skjev = klar(fordeling(medarbeidergrunnlag(s, s.rules, S.duty1, DAG), { ...s.rules.staffing[0]!, categoryWeights: { lis: 3.7, overlege: 1.3 } }))
    expect(skjev).toMatchObject({ vakter: 100, eksakt: false })
    expect(skjev.andeler[0]!.andel).toBeCloseTo(22.2 / 27.4, 12)
    expect(skjev.andeler[0]!.vakter).toBeCloseTo((100 * 22.2) / 27.4, 9)
  })

  it('regner ingen endring for en gruppe som går inn i eller ut av fordelingen, og ingen fordeling uten positiv vekt eller kvalifiserte', () => {
    const s = fasit()
    const ut = prognose(s, s.rules, medVekter(s.rules, S.duty1, { overlege: 0 }))
    expect(overgang(andel(ut.for_, 'overlege'), andel(ut.etter, 'overlege'))).toEqual({ slag: 'ut' })
    const inn = prognose({ ...s, rules: medVekter(s.rules, S.duty1, { overlege: 0 }) }, medVekter(s.rules, S.duty1, { overlege: 0 }), s.rules)
    expect(overgang(andel(inn.for_, 'overlege'), andel(inn.etter, 'overlege'))).toEqual({ slag: 'inn' })
    expect(prognose(s, s.rules, medVekter(s.rules, S.duty1, { lis: 0, overlege: 0 })).etter).toEqual({ slag: 'ingen', grunn: 'ingen-vekt' })
    const ingen = { ...s, people: gruppe('lis', 3, [S.duty2]) }
    expect(prognose(ingen, s.rules, medVekter(s.rules, S.duty1, { lis: 1 }))).toEqual({
      for_: { slag: 'ingen', grunn: 'ingen-kvalifiserte' },
      etter: { slag: 'ingen', grunn: 'ingen-kvalifiserte' },
    })
  })

  it('regner enhver rollevekt over 0 som deltakelse, som motoren, også en svært liten', () => {
    const s = fasit()
    const p = prognose(s, s.rules, medVekter(s.rules, S.duty1, { lis: 0, overlege: 1e-10 }))
    expect(klar(p.etter).andeler.map((a) => [a.stilling, a.andel])).toEqual([
      ['lis', 0],
      ['overlege', 1],
    ])
    expect(overgang(andel(p.for_, 'lis'), andel(p.etter, 'lis'))).toEqual({ slag: 'ut' })
    // Overlegene får alle: 1/4 per medarbeider mot 1/16 i dag, altså 300 % flere.
    expect(overgang(andel(p.for_, 'overlege'), andel(p.etter, 'overlege'))).toEqual({ slag: 'endring', relativ: expect.closeTo(3, 9) })
  })

  it('kjenner igjen en uendret relativ fordeling når vektene endres i samme forhold', () => {
    const s = fasit()
    const p = prognose(s, s.rules, medVekter(s.rules, S.duty1, { lis: 4, overlege: 2 }))
    expect(sammeFordeling(p.for_!, p.etter)).toBe(true)
    expect(sammeFordeling(p.for_!, prognose(s, s.rules, medVekter(s.rules, S.duty1, { lis: 1 })).etter)).toBe(false)
  })
})

describe('teksten i dialogen «Hva vil de foreslåtte endringene medføre?»', () => {
  it('følger eksemplet for 2:1 → 1:3 ord for ord', () => {
    const s = fasit()
    vis(s, medVekter(s.rules, S.duty1, { lis: 1, overlege: 3 }))
    expect(endringene()).toEqual(['Rollevekten for LIS på Vakt 1 reduseres fra 2 til 1.', 'Rollevekten for Overlege på Vakt 1 økes fra 1 til 3.'])
    expect(vurdering()).toEqual([
      'Dagens regler gir følgende forventede fordeling for hver 16 Vakt 1 som fordeles:',
      'De 6 medarbeiderne i LIS-gruppen har 2 vakter hver.',
      'De 4 medarbeiderne i Overlege-gruppen har 1 vakt hver.',
      'Altså har LIS-gruppen 75 % (12 av 16) og Overlege-gruppen 25 % (4 av 16) av vaktene.',
      'Regelendringene du har foreslått, gir følgende forventede fordeling for hver 18 Vakt 1 som fordeles:',
      'De 6 medarbeiderne i LIS-gruppen får 1 vakt hver.',
      'De 4 medarbeiderne i Overlege-gruppen får 3 vakter hver.',
      'Altså får',
      'LIS 33 % (6 av 18) av vaktene. Dette tilsvarer 56 % færre vakter per medarbeider.',
      'Overlege 67 % (12 av 18) av vaktene. Dette tilsvarer 167 % flere vakter per medarbeider.',
    ])
    expect(linjer(screen.getByRole('region', { name: 'Forutsetninger' }))).toEqual([
      'Beregningene over er en prognose. Den faktiske vaktfordelingen kan avvike fra prognosen på grunn av tilgjengelighet, vaktfritak og utjevning av tidligere vaktbelastning.',
      'Allerede tildelte vakter og historikken endres ikke. Forventet vaktbelastning beregnes etter de nye reglene fra i dag.',
    ])
    // Dagens og den foreslåtte fordelingen i hvert sitt kort, og endringen per medarbeider for seg.
    const region = screen.getByRole('region', { name: 'Vurdering av Vakt 1' })
    expect(within(region).getAllByRole('heading').map(tekst)).toEqual(['Vakt 1', 'I dag', 'Med endringene'])
    expect(linjer(within(region).getByRole('group', { name: 'I dag' }))).toEqual(vurdering().slice(0, 4))
    expect(linjer(within(region).getByRole('group', { name: 'Med endringene' }))).toEqual(vurdering().slice(4, 7))
    expect(linjer(within(region).getByRole('group', { name: 'Endringen per medarbeider' }))[0]).toBe('Altså får')
    // Ingen tabell og ingen generell redegjørelse.
    expect(screen.queryByRole('table')).toBeNull()
    expect(screen.queryByText(/Rollevekten er relativ/)).toBeNull()
    // Statusen står med ikonet sitt.
    expect(screen.getAllByText('Vakt 1')[0]!.closest('.personalregler__merke')!.querySelector('.statusikon')).toBeTruthy()
  })

  it('sier kort at alle får like mange, og viser gruppenes andeler når gruppene er ulikt store', () => {
    const s = fasit()
    vis(s, medVekter(s.rules, S.duty1, { lis: 1 }))
    expect(vurdering()).toEqual([
      'Dagens regler gir følgende forventede fordeling for hver 16 Vakt 1 som fordeles:',
      'De 6 medarbeiderne i LIS-gruppen har 2 vakter hver.',
      'De 4 medarbeiderne i Overlege-gruppen har 1 vakt hver.',
      'Altså har LIS-gruppen 75 % (12 av 16) og Overlege-gruppen 25 % (4 av 16) av vaktene.',
      'Med de foreslåtte reglene vil LIS og Overlege i utgangspunktet få like mange Vakt 1 per medarbeider.',
      'Altså får',
      'LIS 60 % (6 av 10) av vaktene. Dette tilsvarer 20 % færre vakter per medarbeider.',
      'Overlege 40 % (4 av 10) av vaktene. Dette tilsvarer 60 % flere vakter per medarbeider.',
    ])
    cleanup()
    // Like vekter i dag og like store grupper: ingen andeler for dagens fordeling.
    const likt = { ...makeState(), people: [...gruppe('lis', 3), ...gruppe('overlege', 3)] }
    const for_ = medVekter(likt.rules, S.duty1, { lis: 1 })
    vis({ ...likt, rules: for_ }, medVekter(for_, S.duty1, { lis: 2 }))
    expect(vurdering().slice(0, 2)).toEqual([
      'Med dagens regler har LIS og Overlege i utgangspunktet like mange Vakt 1 per medarbeider.',
      'Regelendringene du har foreslått, gir følgende forventede fordeling for hver 9 Vakt 1 som fordeles:',
    ])
  })

  it('forklarer ulike vaktandeler uten å si at alle i gruppen får like mange, og nevner dem som ikke er kvalifisert', () => {
    const andeler = [100, 100, 50, 50, 50, 25, 25]
    const s = fasit({
      people: [...gruppe('lis', 6), ...gruppe('overlege', 7), ...gruppe('ukv', 2, [S.duty2]).map((p) => ({ ...p, categoryId: 'overlege' }))],
      dutyShares: Object.fromEntries(andeler.map((p, i) => [`overlege${i + 1}`, { ordinary: [{ from: '2026-01-01', percent: p }], temporary: [] }])),
    })
    vis(s, medVekter(s.rules, S.duty1, { lis: 1 }))
    // Før: LIS 2 per medarbeider og overlegene 4 samlet, forkortet til 1 og 2: for hver 8.
    // Etter: LIS 1 per medarbeider og overlegene 4 samlet: for hver 10.
    expect(vurdering()).toEqual([
      'Bare de som er kvalifisert for Vakt 1, er med: 7 av 9 i Overlege-gruppen.',
      'De 7 kvalifiserte medarbeiderne i Overlege-gruppen har til sammen en vaktandel tilsvarende 4 medarbeidere med 100 % vaktandel.',
      'Dagens regler gir følgende forventede fordeling for hver 8 Vakt 1 som fordeles:',
      'De 6 medarbeiderne i LIS-gruppen har 1 vakt hver.',
      'De 7 medarbeiderne i Overlege-gruppen har til sammen 2 vakter.',
      'Altså har LIS-gruppen 75 % (6 av 8) og Overlege-gruppen 25 % (2 av 8) av vaktene.',
      'Regelendringene du har foreslått, gir følgende forventede fordeling for hver 10 Vakt 1 som fordeles:',
      'De 6 medarbeiderne i LIS-gruppen får 1 vakt hver.',
      'De 7 medarbeiderne i Overlege-gruppen får til sammen 4 vakter.',
      'Altså får',
      'LIS 60 % (6 av 10) av vaktene. Dette tilsvarer 20 % færre vakter per medarbeider.',
      'Overlege 40 % (4 av 10) av vaktene. Dette tilsvarer 60 % flere vakter per medarbeider.',
    ])
    expect(vurdering().join(' ')).not.toMatch(/Overlege-gruppen (har|får) \d+ vakt(er)? hver/)
  })

  it('håndterer tre stillinger og samtidig endrede vekter på to vakttyper, hver for seg', () => {
    const s = fasit({ categories: [...makeState().categories, SPESIALIST], people: [...gruppe('lis', 6), ...gruppe('overlege', 4), ...gruppe('spesialist', 2)] })
    const utkast = medVekter(medVekter(s.rules, S.duty1, { spesialist: 3 }), S.duty2, { lis: 2, overlege: 1 })
    vis(s, utkast)
    expect(endringene()).toEqual([
      'Rollevekten for Spesialist på Vakt 1 økes fra 1 til 3.',
      'Rollevekten for LIS på Vakt 2 økes fra 1 til 2.',
      'Rollevekten for Overlege på Vakt 2 reduseres fra 2 til 1.',
    ])
    const v1 = vurdering()
    expect(within(screen.getByRole('region', { name: 'Vurdering av Vakt 1' })).getByRole('heading', { level: 3 }).textContent?.trim()).toBe('Vakt 1')
    expect(v1).toContain('Altså har LIS-gruppen 67 % (12 av 18), Overlege-gruppen 22 % (4 av 18) og Spesialist-gruppen 11 % (2 av 18) av vaktene.')
    expect(v1).toContain('Spesialist 27 % (6 av 22) av vaktene. Dette tilsvarer 145 % flere vakter per medarbeider.')
    expect(v1).toContain('LIS 55 % (12 av 22) av vaktene. Dette tilsvarer 18 % færre vakter per medarbeider.')
    const v2 = vurdering('Vakt 2')
    // Vakt 2 før: 6 · 1 + 4 · 2 + 2 · 1 = 16; etter: 12 + 4 + 2 = 18.
    expect(v2).toContain('Dagens regler gir følgende forventede fordeling for hver 16 Vakt 2 som fordeles:')
    expect(v2).toContain('Regelendringene du har foreslått, gir følgende forventede fordeling for hver 18 Vakt 2 som fordeles:')
  })

  it('forklarer nullvekt som at gruppen går ut av eller inn i fordelingen, uten prosentendring', () => {
    const s = fasit()
    const uten = medVekter(s.rules, S.duty1, { overlege: 0 })
    vis(s, uten)
    expect(vurdering().slice(4)).toEqual([
      'Regelendringene du har foreslått, gir følgende forventede fordeling for hver 6 Vakt 1 som fordeles:',
      'De 6 medarbeiderne i LIS-gruppen får 1 vakt hver.',
      'De 4 medarbeiderne i Overlege-gruppen er ikke med i fordelingen (rollevekt 0).',
      'Altså får',
      'LIS 100 % (6 av 6) av vaktene. Dette tilsvarer 33 % flere vakter per medarbeider.',
      'Overlege ingen av vaktene, mot 25 % med dagens regler.',
    ])
    cleanup()
    vis({ ...s, rules: uten }, s.rules)
    expect(vurdering()).toEqual([
      'Dagens regler gir følgende forventede fordeling for hver 6 Vakt 1 som fordeles:',
      'De 6 medarbeiderne i LIS-gruppen har 1 vakt hver.',
      'De 4 medarbeiderne i Overlege-gruppen er ikke med i fordelingen (rollevekt 0).',
      'Altså har LIS-gruppen alle vaktene.',
      'Regelendringene du har foreslått, gir følgende forventede fordeling for hver 16 Vakt 1 som fordeles:',
      'De 6 medarbeiderne i LIS-gruppen får 2 vakter hver.',
      'De 4 medarbeiderne i Overlege-gruppen får 1 vakt hver.',
      'Altså får',
      'LIS 75 % (12 av 16) av vaktene. Dette tilsvarer 25 % færre vakter per medarbeider.',
      'Overlege 25 % (4 av 16) av vaktene. Med dagens regler er gruppen ikke med i fordelingen.',
    ])
  })

  it('sier at fordelingen er den samme når vektene endres i samme forhold', () => {
    const s = fasit()
    vis(s, medVekter(s.rules, S.duty1, { lis: 4, overlege: 2 }))
    expect(vurdering()).toEqual([
      'Rollevektene endres, men forventet fordeling av Vakt 1 blir den samme som med dagens regler.',
      'Både dagens og de foreslåtte reglene gir følgende forventede fordeling for hver 16 Vakt 1 som fordeles:',
      'De 6 medarbeiderne i LIS-gruppen har 2 vakter hver.',
      'De 4 medarbeiderne i Overlege-gruppen har 1 vakt hver.',
      'Altså har LIS-gruppen 75 % (12 av 16) og Overlege-gruppen 25 % (4 av 16) av vaktene.',
    ])
  })

  it('sier at en vekt for en stilling uten aktive medarbeidere i dag gjelder senere, ikke at den er uten virkning', () => {
    const s = fasit({ categories: [...makeState().categories, SPESIALIST] })
    vis(s, medVekter(s.rules, S.duty1, { spesialist: 3 }))
    expect(vurdering()[0]).toBe(
      'Ingen aktive medarbeidere i Spesialist-gruppen kan ta Vakt 1 i dag, så rollevekten for gruppen er ikke med i prognosen. Den gjelder for medarbeidere i stillingen som kan ta Vakt 1 senere.',
    )
    expect(vurdering()).toContain('Rollevektene endres, men forventet fordeling av Vakt 1 blir den samme som med dagens regler.')
  })

  it('forklarer hvorfor prognosen ikke kan beregnes', () => {
    const s = fasit()
    vis(s, medVekter(s.rules, S.duty1, { lis: 0, overlege: 0 }))
    expect(vurdering().at(-1)).toBe(
      'Med de foreslåtte reglene kan forventet fordeling av Vakt 1 ikke beregnes, fordi ingen av de kvalifiserte medarbeiderne har både rollevekt og vaktandel over 0.',
    )
    cleanup()
    vis({ ...s, people: gruppe('lis', 3, [S.duty2]) }, medVekter(s.rules, S.duty1, { lis: 1 }))
    expect(vurdering()).toEqual([
      'Ingen av de 3 medarbeiderne i LIS-gruppen er kvalifisert for Vakt 1, så de er ikke med.',
      'Med dagens regler kan forventet fordeling av Vakt 1 ikke beregnes, fordi ingen aktive medarbeidere er kvalifisert for den.',
      'Med de foreslåtte reglene kan forventet fordeling av Vakt 1 ikke beregnes, fordi ingen aktive medarbeidere er kvalifisert for den.',
    ])
    expect(screen.queryByText(/Beregningene over er en prognose/)).toBeTruthy()
  })

  it('skiller endret antall vakter fra endret fordeling, og viser et nytt behov bare med fordelingen etter', () => {
    const s = fasit()
    const behov = (r: RuleSet, statusId: string, perWeekday: StaffingRequirement['perWeekday']) => ({
      ...r,
      staffing: r.staffing.map((b) => (b.statusId === statusId ? { ...b, perWeekday } : b)),
    })
    vis(s, behov(s.rules, S.duty1, [1, 0, 1, 1, 1, 0, 0]))
    expect(endringene()).toEqual(['Bemanningsbehovet for Vakt 1 endres fra man, tir, ons, tor, fre til man, ons, tor, fre.'])
    expect(vurdering()).toEqual(['Bemanningsbehovet endrer hvor mange Vakt 1 som skal fordeles: fra 5 til 4 per uke. Hvordan vaktene fordeles mellom gruppene, endres ikke.'])
    expect(screen.queryByText(/Beregningene over er en prognose/)).toBeNull()
    cleanup()
    // Begge deler: antallet og fordelingen hver for seg.
    vis(s, medVekter(behov(s.rules, S.duty1, [1, 0, 1, 1, 1, 0, 0]), S.duty1, { lis: 1 }))
    expect(vurdering()[0]).toBe('Bemanningsbehovet endrer hvor mange Vakt 1 som skal fordeles: fra 5 til 4 per uke.')
    expect(vurdering()).toContain('LIS 60 % (6 av 10) av vaktene. Dette tilsvarer 20 % færre vakter per medarbeider.')
    cleanup()
    const nytt: RuleSet = {
      ...s.rules,
      staffing: [...s.rules.staffing, { statusId: S.referent, perWeekday: [1, 1, 0, 0, 0, 0, 0], onHolidays: false, categoryWeights: { lis: 0 } }],
    }
    vis(s, nytt)
    expect(endringene()).toEqual(['Referent skal bemannes: man, tir.', 'Rollevekten for LIS på Referent settes til 0.'])
    expect(vurdering('Referent')).toEqual([
      'Referent bemannes ikke med dagens regler.',
      'De foreslåtte reglene gir følgende forventede fordeling for hver 4 Referent som fordeles:',
      'De 6 medarbeiderne i LIS-gruppen er ikke med i fordelingen (rollevekt 0).',
      'De 4 medarbeiderne i Overlege-gruppen får 1 vakt hver.',
      'Altså får Overlege-gruppen alle vaktene.',
    ])
  })

  it('beholder belastning, avanserte valg og det foreldede forslaget når de er relevante', () => {
    const s = fasit()
    const utkast: RuleSet = { ...s.rules, staffing: s.rules.staffing.map((b) => (b.statusId === S.duty1 ? { ...b, load: 2 } : b)), allocation: { ...allocationSettings(s.rules), spacing: 9 } }
    render(<Konsekvenser gjeldende={s.rules} utkast={utkast} kategorier={s.categories} grunnlag={{ tilstand: s, iDag: DAG, virkning: ruleImpact(s, utkast, DAG), forslag: true }} />)
    expect(endringene()[0]).toMatch(/^Belastningen for Vakt 1 økes fra 1,5 til 2\. Hvor tung vakttypen regnes når vaktene spres i tid/)
    expect(endringene()[1]).toMatch(/^«Avstand mellom vakter» økes fra 6 til 9\. Hvor sterkt/)
    expect(linjer(screen.getByRole('region', { name: 'Forutsetninger' }))).toEqual([
      'Allerede tildelte vakter og historikken endres ikke.',
      'Endret belastning og avanserte valg virker først når et nytt forslag beregnes i Vaktfordeling.',
      'Forslaget i Vaktfordeling er beregnet med de gamle reglene og må beregnes på nytt etter lagringen.',
    ])
    expect(screen.queryByRole('region', { name: /^Vurdering av/ })).toBeNull()
  })

  it('viser «under 1 %» i stedet for 0 % for en liten, men reell andel', () => {
    const s = fasit({ people: [...gruppe('lis', 6), person('ol', 'overlege')] })
    vis(s, medVekter(s.rules, S.duty1, { lis: 10, overlege: 0.05 }))
    // 0,05 mot 60: forholdstallet blir 1201, så tallene er omtrentlige for hver 100.
    expect(vurdering()).toContain('Medarbeideren i Overlege-gruppen får omtrent 0,1 vakter.')
    expect(vurdering()).toContain('Overlege under 1 % av vaktene. Dette tilsvarer 99 % færre vakter per medarbeider.')
  })
})
