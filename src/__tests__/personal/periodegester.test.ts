import { describe, expect, it } from 'vitest'
import { isWeekend } from '@delt/personal/dates'
import { datoer, flytting, forskyv, handtakVed, HANDTAK, kanter, kolonneVed, lop, markering, navngitteDager, uendret, visteDager, type Gestperiode } from '../../personal/kalender/periodegester/gest'

// Musegestene i årsvisningen (#860 del C, #863): geometrien og datoene, uten nettleser.
// Mandag 14. desember 2026 til fredag 18., helgen 19.–20.
const alle = () => true
const utenHelg = (d: string) => !isWeekend(d)
const P: Gestperiode & { til: string } = { medarbeider: 'a', status: 'ferie', fra: '2026-12-14', til: '2026-12-18', serie: 's1' }

describe('viste dager', () => {
  it('forskyver over skjulte helger og bakover', () => {
    expect(forskyv('2026-12-18', 1, utenHelg)).toBe('2026-12-21')
    expect(forskyv('2026-12-21', -1, utenHelg)).toBe('2026-12-18')
    expect(forskyv('2026-12-18', 1, alle)).toBe('2026-12-19')
    expect(forskyv('2026-12-14', 0, utenHelg)).toBe('2026-12-14')
    // Over årsskiftet.
    expect(forskyv('2026-12-31', 1, utenHelg)).toBe('2027-01-01')
  })
  it('teller bare dagene som vises', () => {
    expect(visteDager('2026-12-14', '2026-12-20', utenHelg)).toBe(5)
    expect(visteDager('2026-12-14', '2026-12-20', alle)).toBe(7)
    expect(visteDager('2026-12-19', '2026-12-20', utenHelg)).toBe(0)
  })
})

describe('kolonnen under pekeren', () => {
  const kanter = [0, 20, 40, 60, 80]
  it('finner kolonnen og klemmer utenfor rutenettet', () => {
    expect(kolonneVed(0, kanter)).toBe(0)
    expect(kolonneVed(19.9, kanter)).toBe(0)
    expect(kolonneVed(20, kanter)).toBe(1)
    expect(kolonneVed(79, kanter)).toBe(3)
    expect(kolonneVed(500, kanter)).toBe(3)
    expect(kolonneVed(-50, kanter)).toBe(0)
    expect(kolonneVed(5, [])).toBe(0)
  })
  it('virker med ujevne kolonner (zoom og ukegrenser)', () => {
    expect(kolonneVed(30.5, [0, 10, 30, 31, 90])).toBe(2)
    expect(kolonneVed(31.5, [0, 10, 30, 31, 90])).toBe(3)
  })
})

describe('flytting av hele perioden (C1)', () => {
  it('slippdatoen er den nye starten, regnet fra der perioden ble grepet', () => {
    // Grepet onsdag (to dager inn), sluppet onsdag uka etter: starten blir mandag uka etter.
    const op = flytting(P, '2026-12-16', '2026-12-23', alle)
    expect(op).toEqual({ art: 'flytt', periode: { medarbeider: 'a', status: 'ferie', fra: '2026-12-14', til: '2026-12-18', serie: 's1' }, nyFra: '2026-12-21' })
  })
  it('beholder antallet viste dager når helgene er skjult', () => {
    // Fredag til tirsdag over helgen: tre viste dager.
    const p = { ...P, fra: '2026-12-18', til: '2026-12-22' }
    const op = flytting(p, '2026-12-18', '2026-12-23', utenHelg)
    expect(op.nyFra).toBe('2026-12-23')
    expect(op.dagspenn).toBe(3)
    // Grepet tirsdag (to viste dager inn), sluppet torsdag: starten blir tirsdag (fredag–tirsdag er tre viste dager).
    expect(flytting(p, '2026-12-22', '2026-12-24', utenHelg).nyFra).toBe('2026-12-22')
  })
  it('sender ikke dagspenn når alle dagene vises før og etter', () => {
    expect(flytting(P, '2026-12-14', '2026-12-15', alle).dagspenn).toBeUndefined()
    expect(flytting({ ...P, til: '2026-12-16' }, '2026-12-14', '2026-12-16', utenHelg).dagspenn).toBeUndefined()
  })
  it('beholder viste dager når en periode uten helg flyttes over en helg', () => {
    // Mandag–fredag grepet mandag og sluppet onsdag: fem viste dager, onsdag–tirsdag.
    const op = flytting(P, '2026-12-14', '2026-12-16', utenHelg)
    expect(op).toMatchObject({ nyFra: '2026-12-16', dagspenn: 5 })
    expect(flytting(P, '2026-12-14', '2026-12-15', utenHelg).dagspenn).toBe(5)
  })
  it('kan flytte bakover over årsskiftet', () => {
    const p = { ...P, fra: '2027-01-04', til: '2027-01-06' }
    expect(flytting(p, '2027-01-04', '2026-12-30', alle).nyFra).toBe('2026-12-30')
  })
  it('er uendret når perioden slippes der den var', () => {
    expect(uendret(flytting(P, '2026-12-16', '2026-12-16', alle))).toBe(true)
    expect(uendret(flytting(P, '2026-12-16', '2026-12-17', alle))).toBe(false)
  })
})

describe('håndtakene (C2)', () => {
  it('venstre endrer starten, høyre slutten, ut og inn', () => {
    expect(kanter(P, 'start', '2026-12-10')).toMatchObject({ art: 'kanter', fra: '2026-12-10', til: '2026-12-18' })
    expect(kanter(P, 'start', '2026-12-16')).toMatchObject({ fra: '2026-12-16', til: '2026-12-18' })
    expect(kanter(P, 'slutt', '2026-12-22')).toMatchObject({ fra: '2026-12-14', til: '2026-12-22' })
    expect(kanter(P, 'slutt', '2026-12-15')).toMatchObject({ fra: '2026-12-14', til: '2026-12-15' })
  })
  it('er alltid minst én dag', () => {
    expect(kanter(P, 'start', '2026-12-25')).toMatchObject({ fra: '2026-12-18', til: '2026-12-18' })
    expect(kanter(P, 'slutt', '2026-12-01')).toMatchObject({ fra: '2026-12-14', til: '2026-12-14' })
  })
  it('gjør en enkeltdag til en periode og omvendt', () => {
    const dag = { ...P, fra: '2026-12-16', til: '2026-12-16' }
    expect(kanter(dag, 'slutt', '2026-12-18')).toMatchObject({ fra: '2026-12-16', til: '2026-12-18' })
    expect(kanter(P, 'slutt', '2026-12-14')).toMatchObject({ fra: '2026-12-14', til: '2026-12-14' })
  })
  it('gir en periode på ubestemt tid bare starten, uten en fiktiv slutt', () => {
    const apen: Gestperiode = { medarbeider: 'a', status: 'ferie', fra: '2026-12-14' }
    expect(kanter(apen, 'slutt', '2026-12-20')).toBeNull()
    expect(kanter(apen, 'start', '2026-12-10')).toEqual({ art: 'kanter', periode: { medarbeider: 'a', status: 'ferie', fra: '2026-12-14' }, fra: '2026-12-10' })
    // Inn igjen: starten kan flyttes forbi den gamle, perioden har ingen slutt å stoppe mot.
    expect(kanter(apen, 'start', '2026-12-30')).toMatchObject({ fra: '2026-12-30' })
    expect(uendret(kanter(apen, 'start', '2026-12-14')!)).toBe(true)
  })
  it('er uendret uten endring', () => {
    expect(uendret(kanter(P, 'start', '2026-12-14')!)).toBe(true)
    expect(uendret(kanter(P, 'slutt', '2026-12-19')!)).toBe(false)
  })

  const bred = { venstre: 100, hoyre: 240 }
  const begge = { start: true, slutt: true }
  it('treffer kantene, med en treffsone større enn håndtaket, og midten er flytting', () => {
    expect(handtakVed(100, bred, begge)).toBe('start')
    expect(handtakVed(100 + HANDTAK.inne - 1, bred, begge)).toBe('start')
    expect(handtakVed(170, bred, begge)).toBeNull()
    expect(handtakVed(240 - HANDTAK.inne + 1, bred, begge)).toBe('slutt')
    expect(handtakVed(240, bred, begge)).toBe('slutt')
    // Utenfor en bred pille er naboen, ikke håndtaket.
    expect(handtakVed(98, bred, begge)).toBeNull()
  })
  it('lar midten av en smal pille (én dag zoomet ut) være igjen til flytting, og treffer litt utenfor kanten', () => {
    const smal = { venstre: 100, hoyre: 118 }
    expect(handtakVed(109, smal, begge)).toBeNull()
    expect(handtakVed(101, smal, begge)).toBe('start')
    expect(handtakVed(117, smal, begge)).toBe('slutt')
    expect(handtakVed(97, smal, begge)).toBe('start')
    expect(handtakVed(121, smal, begge)).toBe('slutt')
  })
  it('har ingen håndtak der perioden går forbi det som vises', () => {
    expect(handtakVed(101, bred, { start: false, slutt: true })).toBeNull()
    expect(handtakVed(239, bred, { start: true, slutt: false })).toBeNull()
  })
})

describe('markering av tomme celler (C3)', () => {
  it('går fremover og bakover, og statusen velges etterpå', () => {
    expect(markering('a', '2026-12-14', '2026-12-17')).toEqual({ art: 'sett', medarbeider: 'a', status: '', fra: '2026-12-14', til: '2026-12-17' })
    expect(markering('a', '2026-12-17', '2026-12-14')).toMatchObject({ fra: '2026-12-14', til: '2026-12-17' })
    expect(markering('a', '2026-12-17', '2026-12-17')).toMatchObject({ fra: '2026-12-17', til: '2026-12-17' })
  })
})

describe('konturene', () => {
  it('samler kolonner til sammenhengende løp', () => {
    expect(lop([5, 3, 4, 9, 10, 4])).toEqual([
      { fra: 3, til: 5 },
      { fra: 9, til: 10 },
    ])
    expect(lop([])).toEqual([])
  })
  it('lister datoene i et tidsrom over årsskiftet', () => {
    expect(datoer('2026-12-30', '2027-01-02')).toEqual(['2026-12-30', '2026-12-31', '2027-01-01', '2027-01-02'])
  })
})

describe('det som står fra før, med navn', () => {
  const spenn = (a: string, b: string) => (a === b ? a : `${a}–${b}`)
  it('slår sammen sammenhengende dager per navn i rekkefølge', () => {
    const tekst = navngitteDager(
      [
        { dato: '2026-12-19', navn: 'Ferie' },
        { dato: '2026-12-18', navn: 'Ferie' },
        { dato: '2026-12-22', navn: 'Kurs' },
        { dato: '2026-12-24', navn: 'Ferie' },
        { dato: '2026-12-18', navn: 'Ferie' },
      ],
      spenn,
    )
    expect(tekst).toBe('Ferie 2026-12-18–2026-12-19 og 2026-12-24, Kurs 2026-12-22')
  })
})
