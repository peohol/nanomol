/**
 * Gjentakelsesmotoren i TypeScript (#701, A1, docs/personal-aktiviteter.md
 * §9.2): den felles fasiten (A-GJT-01/02), feilmeldingene, grensene og den
 * norske oppsummeringen. Den samme fasiten kjøres mot SQL i
 * `gjentakelse.db.test.ts`.
 */
import {
  bareSiste,
  beskrivGjentakelse,
  erForekomst,
  forekomster,
  forsteForekomster,
  gjentakelsesfeil,
  hopperOver,
  kanVelgeSiste,
  sisteForekomst,
  standardGjentakelse,
  tilpassStart,
  ukedagsnavnIManeden,
  type Gjentakelse,
} from '@delt/personal/gjentakelse'
import { calendarDayKind } from '@delt/personal/people'
import { defaultRuleSet } from '@delt/personal/catalog'
import { describe, expect, it } from 'vitest'
import { DATOFASIT, FEILFASIT, FRIDAGSFASIT } from './gjentakelsesfasit'

describe('fasiten for datoene', () => {
  it.each(DATOFASIT)('$navn', ({ start, regel, fra, til, datoer }) => {
    expect(gjentakelsesfeil(start, regel)).toBeNull()
    expect(forekomster(start, regel, fra, til)).toEqual(datoer)
  })

  it('gir hver dato i et tidsrom som er delt opp, nøyaktig én gang', () => {
    for (const { start, regel, fra, til, datoer } of DATOFASIT) {
      const midt = datoer[Math.floor(datoer.length / 2)]
      if (!midt || midt === fra) continue
      const forMidt = new Date(Date.parse(midt) - 86_400_000).toISOString().slice(0, 10)
      expect([...forekomster(start, regel, fra, forMidt), ...forekomster(start, regel, midt, til)]).toEqual(datoer)
    }
  })
})

describe('fasiten for feilene', () => {
  it.each(FEILFASIT)('$navn', ({ start, regel, feil }) => {
    expect(gjentakelsesfeil(start, regel)).toBe(feil)
    expect(() => forekomster(start, regel as Gjentakelse, '2026-01-01', '2026-12-31')).toThrow(feil)
  })
})

describe('fasiten for fridagene (#1159)', () => {
  it.each(FRIDAGSFASIT)('$navn', ({ regel, kalender, dato, hoppes }) => {
    const rules = { ...defaultRuleSet(), workCalendar: { ...kalender, holidayCalendar: 'no' as const } }
    expect(gjentakelsesfeil(dato, regel)).toBeNull()
    expect(hopperOver(regel, calendarDayKind(dato, rules))).toBe(hoppes)
  })

  it('tar fridagene ut av de første datoene, og teller dem med i antallet', () => {
    const rules = defaultRuleSet()
    const hopper = (regel: Gjentakelse) => (d: string) => hopperOver(regel, calendarDayKind(d, rules))
    const fredager: Gjentakelse = { frekvens: 'uke', intervall: 1, ukedager: [5], slutt: { type: 'aldri' } }
    expect(forsteForekomster('2026-12-18', fredager, 3, hopper(fredager))).toEqual(['2026-12-18', '2027-01-08', '2027-01-15'])
    // «Tre ganger» er de tre datoene regelen gir: juledagen og nyttårsdagen er to av dem.
    const tre: Gjentakelse = { ...fredager, slutt: { type: 'antall', antall: 3 } }
    expect(forsteForekomster('2026-12-18', tre, 5, hopper(tre))).toEqual(['2026-12-18'])
    expect(forsteForekomster('2026-12-18', { ...tre, fridager: true }, 5, hopper({ ...tre, fridager: true }))).toEqual(['2026-12-18', '2026-12-25', '2027-01-01'])
  })
})

describe('grensene', () => {
  const ukentlig: Gjentakelse = { frekvens: 'uke', intervall: 1, ukedager: [5], slutt: { type: 'aldri' } }

  it('tar et tidsrom på høyst 400 dager', () => {
    expect(forekomster('2026-01-02', ukentlig, '2026-01-01', '2027-02-04')).toHaveLength(57)
    expect(() => forekomster('2026-01-02', ukentlig, '2026-01-01', '2027-02-05')).toThrow('Tidsrommet må være fra 1 til 400 dager.')
    expect(() => forekomster('2026-01-02', ukentlig, '2026-02-01', '2026-01-01')).toThrow('Tidsrommet')
  })

  it('stopper ved 2099-12-31 for en regel uten slutt', () => {
    expect(forekomster('2099-12-30', { frekvens: 'dag', intervall: 1, slutt: { type: 'aldri' } }, '2099-12-01', '2099-12-31')).toEqual(['2099-12-30', '2099-12-31'])
    expect(sisteForekomst('2099-12-30', { frekvens: 'dag', intervall: 1, slutt: { type: 'antall', antall: 5 } })).toBe('2099-12-31')
  })

  it('gir de første forekomstene og den siste', () => {
    const regel: Gjentakelse = { frekvens: 'maned', intervall: 1, manedsvalg: 'dato', slutt: { type: 'antall', antall: 7 } }
    expect(forsteForekomster('2026-01-31', regel, 3)).toEqual(['2026-01-31', '2026-03-31', '2026-05-31'])
    expect(sisteForekomst('2026-01-31', regel)).toBe('2026-12-31')
    expect(sisteForekomst('2026-01-31', { ...regel, slutt: { type: 'aldri' } })).toBeNull()
    // Til og med en dato: den siste forekomsten som er så tidlig, også for en regel uten slutt.
    expect(sisteForekomst('2026-01-31', regel, '2026-06-30')).toBe('2026-05-31')
    expect(sisteForekomst('2026-01-31', { ...regel, slutt: { type: 'aldri' } }, '2026-08-31')).toBe('2026-08-31')
    expect(sisteForekomst('2026-01-31', regel, '2030-01-01')).toBe('2026-12-31')
    expect(sisteForekomst('2026-01-31', regel, '2026-01-30')).toBeNull()
  })

  it('kjenner en forekomst', () => {
    const regel: Gjentakelse = { frekvens: 'uke', intervall: 2, ukedager: [3], slutt: { type: 'aldri' } }
    expect(erForekomst('2026-12-07', regel, '2026-12-09')).toBe(true)
    expect(erForekomst('2026-12-07', regel, '2026-12-16')).toBe(false)
    expect(erForekomst('2026-12-07', regel, '2026-12-23')).toBe(true)
    expect(erForekomst('2026-12-07', regel, '2026-12-02')).toBe(false)
  })

  it('tåler det største antallet med det største intervallet', () => {
    const regel: Gjentakelse = { frekvens: 'dag', intervall: 99, slutt: { type: 'antall', antall: 730 } }
    // 730 × 99 dager er lenger enn kalenderen: 369 forekomster til og med 2099.
    expect(forsteForekomster('2000-01-01', regel, 800)).toHaveLength(369)
    expect(sisteForekomst('2000-01-01', regel)).toBe('2099-09-30')
  })
})

describe('oppsummeringen', () => {
  const s = (start: string, regel: Gjentakelse) => beskrivGjentakelse(start, regel)

  it('beskriver hver frekvens på norsk', () => {
    expect(s('2026-12-07', { frekvens: 'uke', intervall: 1, ukedager: [3, 5], slutt: { type: 'aldri' } })).toBe('Hver uke på onsdag og fredag')
    expect(s('2026-12-07', { frekvens: 'uke', intervall: 2, ukedager: [1, 3, 5], slutt: { type: 'antall', antall: 10 } })).toBe(
      'Annenhver uke på mandag, onsdag og fredag, 10 ganger',
    )
    expect(s('2026-12-07', { frekvens: 'uke', intervall: 1, ukedager: [1, 2, 3, 4, 5], slutt: { type: 'aldri' } })).toBe('Hver uke på mandag–fredag')
    expect(s('2026-12-07', { frekvens: 'dag', intervall: 3, slutt: { type: 'dato', dato: '2027-01-31' } })).toBe('Hver 3. dag, til og med 31.01.2027')
    expect(s('2026-01-31', { frekvens: 'maned', intervall: 1, manedsvalg: 'dato', slutt: { type: 'aldri' } })).toBe(
      'Hver måned den 31. (måneder uten den 31. hoppes over)',
    )
    expect(s('2026-01-13', { frekvens: 'maned', intervall: 1, manedsvalg: 'ukedag', slutt: { type: 'aldri' } })).toBe('Hver måned den andre tirsdagen')
    expect(s('2026-01-30', { frekvens: 'maned', intervall: 3, manedsvalg: 'ukedag', siste: true, slutt: { type: 'antall', antall: 1 } })).toBe(
      'Hver 3. måned den siste fredagen, én gang',
    )
    expect(s('2024-02-29', { frekvens: 'ar', intervall: 1, slutt: { type: 'aldri' } })).toBe('Hvert år 29. februar (bare i skuddår)')
    expect(s('2026-12-04', { frekvens: 'ar', intervall: 2, slutt: { type: 'aldri' } })).toBe('Annethvert år 4. desember')
    expect(s('2026-12-04', { frekvens: 'ar', intervall: 5, slutt: { type: 'aldri' } })).toBe('Hvert 5. år 4. desember')
    expect(s('2026-12-18', { frekvens: 'uke', intervall: 1, ukedager: [5], fridager: true, slutt: { type: 'dato', dato: '2027-01-31' } })).toBe(
      'Hver uke på fredag, også på fridager, til og med 31.01.2027',
    )
  })
})

describe('hjelperne til dialogen', () => {
  it('foreslår ukentlig på startens ukedag', () => {
    expect(standardGjentakelse('2026-12-04')).toEqual({ frekvens: 'uke', intervall: 1, ukedager: [5], slutt: { type: 'aldri' } })
  })

  it('tilpasser «siste» til en ny start', () => {
    const regel: Gjentakelse = { frekvens: 'maned', intervall: 1, manedsvalg: 'ukedag', siste: true, slutt: { type: 'aldri' } }
    expect(tilpassStart('2026-01-13', regel)).toEqual({ frekvens: 'maned', intervall: 1, manedsvalg: 'ukedag', slutt: { type: 'aldri' } })
    expect(tilpassStart('2026-01-29', { ...regel, siste: undefined })).toEqual(regel)
    expect(tilpassStart('2026-01-27', regel)).toEqual(regel)
    for (const start of ['2026-01-13', '2026-01-27', '2026-01-29', '2026-02-28'])
      expect(gjentakelsesfeil(start, tilpassStart(start, regel))).toBeNull()
  })

  it('vet når «siste» kan og må velges', () => {
    expect(kanVelgeSiste('2026-01-27')).toBe(true)
    expect(kanVelgeSiste('2026-01-20')).toBe(false)
    expect(bareSiste('2026-01-29')).toBe(true)
    expect(bareSiste('2026-01-27')).toBe(false)
    expect(ukedagsnavnIManeden('2026-01-27', false)).toBe('den fjerde tirsdagen')
    expect(ukedagsnavnIManeden('2026-01-27', true)).toBe('den siste tirsdagen')
  })
})
