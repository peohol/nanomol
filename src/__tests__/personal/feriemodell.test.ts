/**
 * Lista i fanen Ferie uten React (#1041, `src/personal/ferie/modell.ts`):
 * valget et ønske står på, utvalget og filtrene, grupperingen og hva den
 * samlede bekreftelsen gjelder. Bare syntetiske ID-er.
 */
import { describe, expect, it } from 'vitest'
import type { Ferieonske } from '../../personal/ferie/api'
import { artnavn, bekreftelsesdeler, delerFor, gjelderFerie, grupper, omtale, onskenokkel, passer, tilBekreftelse, utvalgene, UTEN_FILTER, valgFor } from '../../personal/ferie/modell'

const onske = (medarbeider: string, fra: string, til: string, ekstra: Partial<Ferieonske> = {}): Ferieonske => ({
  medarbeider,
  art: 'onske',
  fra,
  til,
  datoer: [fra, til],
  arbeidsdager: 2,
  merknader: [],
  vurdering: null,
  ...ekstra,
})
const vurdert = (deler: Ferieonske['deler' & keyof Ferieonske] | NonNullable<Ferieonske['vurdering']>['deler'], id = 'v1') => ({ id, deler, revisjon: 2, vurdertSom: 'b', vurdertKl: '2026-12-18T10:00:00Z' })
const navn = (id: string) => ({ a: 'Ada', b: 'Bo', c: 'Cecilie' })[id] ?? id

describe('valget og delene', () => {
  it('gir Ikke vurdert uten vurdering, vurderingen av én del, og «delt» med flere', () => {
    const o = onske('a', '2027-07-05', '2027-07-09')
    expect(valgFor(o)).toBe('ingen')
    expect(valgFor({ ...o, vurdering: vurdert(delerFor(o, 'godkjenn')) })).toBe('godkjenn')
    expect(valgFor({ ...o, vurdering: vurdert([{ fra: o.fra, til: '2027-07-06', vurdering: 'avvis' }, { fra: '2027-07-07', til: o.til }]) })).toBe('delt')
    expect(delerFor(o, 'ingen')).toEqual([{ fra: o.fra, til: o.til }])
  })

  it('skiller to ønsker med de samme endene, men ulike datoer inni', () => {
    const o = onske('a', '2027-07-02', '2027-07-06')
    expect(onskenokkel(o)).not.toBe(onskenokkel({ ...o, datoer: ['2027-07-02', '2027-07-03', '2027-07-06'] }))
  })
})

describe('utvalget, filtrene og grupperingen', () => {
  const liste = [
    onske('b', '2027-08-02', '2027-08-03'),
    onske('a', '2027-07-05', '2027-07-09', { vurdering: vurdert([{ fra: '2027-07-05', til: '2027-07-09', vurdering: 'avvis' }]) }),
    onske('a', '2027-06-01', '2027-06-01', { art: 'ferie' }),
    onske('c', '2027-07-20', '2027-07-21'),
  ]

  it('viser ønskene, ferien uten godkjenning eller begge, og filtrerer på tidsrom, vurdering og medarbeider', () => {
    expect(liste.filter((o) => passer(o, 'onsker', UTEN_FILTER))).toHaveLength(3)
    expect(liste.filter((o) => passer(o, 'ferie', UTEN_FILTER)).map((o) => o.fra)).toEqual(['2027-06-01'])
    expect(liste.filter((o) => passer(o, 'begge', UTEN_FILTER))).toHaveLength(4)
    // Et ønske som går inn i tidsrommet, er med.
    expect(liste.filter((o) => passer(o, 'begge', { ...UTEN_FILTER, fra: '2027-07-09', til: '2027-07-20' })).map((o) => o.medarbeider)).toEqual(['a', 'c'])
    expect(liste.filter((o) => passer(o, 'begge', { ...UTEN_FILTER, vurdering: 'avvis' })).map((o) => o.fra)).toEqual(['2027-07-05'])
    expect(liste.filter((o) => passer(o, 'begge', { ...UTEN_FILTER, vurdering: 'ingen' }))).toHaveLength(3)
    expect(liste.filter((o) => passer(o, 'begge', { ...UTEN_FILTER, medarbeider: 'b' }))).toHaveLength(1)
  })

  it('grupperer etter medarbeideren (navnet) eller måneden ønsket begynner i, sortert på start', () => {
    expect(grupper(liste, 'medarbeider', navn).map((g) => [g.tittel, g.onsker.map((o) => o.fra)])).toEqual([
      ['Ada', ['2027-06-01', '2027-07-05']],
      ['Bo', ['2027-08-02']],
      ['Cecilie', ['2027-07-20']],
    ])
    expect(grupper(liste, 'start', navn).map((g) => [g.tittel, g.onsker.map((o) => o.medarbeider)])).toEqual([
      ['Juni 2027', ['a']],
      ['Juli 2027', ['a', 'c']],
      ['August 2027', ['b']],
    ])
  })
})

describe('bekreftelsen', () => {
  it('gjelder alle vurderte ønsker, teller delene, nevner avvist ferie og hvor mange som er skjult', () => {
    const godkjent = onske('a', '2027-07-05', '2027-07-09', { vurdering: vurdert([{ fra: '2027-07-05', til: '2027-07-09', vurdering: 'godkjenn' }], 'v1') })
    const delt = onske('b', '2027-07-12', '2027-07-16', {
      vurdering: vurdert([{ fra: '2027-07-12', til: '2027-07-13', vurdering: 'godkjenn' }, { fra: '2027-07-14', til: '2027-07-14' }, { fra: '2027-07-15', til: '2027-07-16', vurdering: 'avvis' }], 'v2'),
    })
    const ferie = onske('c', '2027-06-01', '2027-06-01', { art: 'ferie', vurdering: vurdert([{ fra: '2027-06-01', til: '2027-06-01', vurdering: 'avvis' }], 'v3') })
    const ikke = onske('c', '2027-09-01', '2027-09-02')
    const uten = onske('a', '2027-10-01', '2027-10-01', { vurdering: vurdert([{ fra: '2027-10-01', til: '2027-10-01' }], 'v4') })
    const g = tilBekreftelse([godkjent, delt, ferie, ikke, uten], (o) => o.art === 'onske', '2027-01-04')
    expect(g.vurderinger).toEqual([
      { id: 'v1', revisjon: 2 },
      { id: 'v2', revisjon: 2 },
      { id: 'v3', revisjon: 2 },
    ])
    expect([g.godkjent, g.avvist, g.skjult, g.passert]).toEqual([2, 2, 1, false])
    expect(g.ferieAvvist).toEqual([ferie])
  })

  it('gjelder bare datoene fra i dag: passerte dager og deler som er helt passert, er ikke med (A-REV-03)', () => {
    const iDag = '2027-07-07'
    const uka = ['2027-07-05', '2027-07-06', '2027-07-07', '2027-07-08', '2027-07-09']
    // Et ønske som har begynt, avvist i sin helhet: bekreftelsen gjelder onsdag–fredag.
    const begynt = onske('a', uka[0]!, uka[4]!, { datoer: uka, vurdering: vurdert([{ fra: uka[0]!, til: uka[4]!, vurdering: 'avvis' }], 'v1') })
    expect(bekreftelsesdeler(begynt, iDag)).toEqual([{ nokkel: '2027-07-05|2027-07-09', fra: '2027-07-07', til: '2027-07-09', godkjent: false }])
    // Delt: den første delen er helt passert og bekreftes ikke; den andre godkjennes.
    const delt = onske('b', uka[0]!, uka[4]!, {
      datoer: uka,
      vurdering: vurdert([{ fra: uka[0]!, til: uka[1]!, vurdering: 'avvis' }, { fra: uka[2]!, til: uka[4]!, vurdering: 'godkjenn' }], 'v2'),
    })
    expect(bekreftelsesdeler(delt, iDag).map((d) => [d.fra, d.til, d.godkjent])).toEqual([['2027-07-07', '2027-07-09', true]])
    // Egenregistrert ferie der bare den passerte delen er avvist: ingenting å bekrefte, og ingen ferie fjernes.
    const ferie = onske('c', uka[0]!, uka[4]!, { art: 'ferie', datoer: uka, vurdering: vurdert([{ fra: uka[0]!, til: uka[1]!, vurdering: 'avvis' }, { fra: uka[2]!, til: uka[4]! }], 'v3') })
    const fremtid = onske('c', '2027-08-02', '2027-08-03', { vurdering: vurdert([{ fra: '2027-08-02', til: '2027-08-03', vurdering: 'godkjenn' }], 'v4') })

    const g = tilBekreftelse([begynt, delt, ferie, fremtid], () => true, iDag)
    expect(g.vurderinger.map((v) => v.id)).toEqual(['v1', 'v2', 'v4'])
    expect([g.godkjent, g.avvist, g.passert]).toEqual([2, 1, true])
    expect(g.ferieAvvist).toEqual([])
    expect(tilBekreftelse([fremtid], () => true, iDag).passert).toBe(false)
  })
})

describe('andre statuser leder godkjenner (#1236)', () => {
  const statusnavn = (id: string) => ({ avspasering: 'Avspasering' })[id]
  const hva = (art: Ferieonske['art']) => artnavn(art, statusnavn)

  it('navngir arten med statusens navn, og ID-en når statusen er ukjent', () => {
    expect(hva('onske')).toBe('ferieønske')
    expect(hva('ferie')).toBe('ferie')
    expect(hva('status:avspasering')).toBe('avspasering')
    expect(hva('status:ukjent')).toBe('ukjent')
    expect([omtale('onske', hva), omtale('ferie', hva), omtale('status:avspasering', hva)]).toEqual(['ferien', 'ferien', 'avspasering'])
    expect([gjelderFerie('onske'), gjelderFerie('ferie'), gjelderFerie('status:avspasering')]).toEqual([true, true, false])
  })

  it('kaller utvalget «Uten ledergodkjenning» med andre statuser, og tar dem med der', () => {
    expect(utvalgene(false)[1]?.merke).toBe('Ferie uten ledergodkjenning')
    expect(utvalgene(true)[1]?.merke).toBe('Uten ledergodkjenning')
    const avsp = onske('a', '2027-07-05', '2027-07-05', { art: 'status:avspasering' })
    expect(passer(avsp, 'ferie', UTEN_FILTER)).toBe(true)
    expect(passer(avsp, 'onsker', UTEN_FILTER)).toBe(false)
  })

  it('krever det egne krysset når avspasering lagt inn selv avvises', () => {
    const avsp = onske('a', '2027-07-05', '2027-07-06', { art: 'status:avspasering' })
    const o = { ...avsp, vurdering: vurdert(delerFor(avsp, 'avvis')) }
    expect(tilBekreftelse([o], () => true, '2027-01-04').ferieAvvist).toEqual([o])
  })
})
