/**
 * Listen av deler i en gjentakende status (#701, A2,
 * docs/personal-aktiviteter.md §9.3): «Denne og alle fremtidige» og «Hele
 * serien» med takten, antallet og stoppdatoen bevart, stopp fra en eldre del,
 * og hvor «Hele serien» begynner. Det samme regnes på serveren
 * (`personal.sett_sammen_deler`), prøvd i `statusserier.db.test.ts`.
 */
import { describe, expect, it } from 'vitest'
import { addDays } from '@delt/personal/dates'
import type { Gjentakelse } from '@delt/personal/gjentakelse'
import { beskrivSerie, delenFor, delerFra, endreFra, erAktiv, heleFra, nySerie, type Seriedel } from '@delt/personal/statusserier'

const TIRSDAG = '2026-12-01'
const annenhver: Gjentakelse = { frekvens: 'uke', intervall: 2, ukedager: [2], slutt: { type: 'antall', antall: 6 } }
const ukentlig: Gjentakelse = { frekvens: 'uke', intervall: 1, ukedager: [2], slutt: { type: 'aldri' } }
const del = (fra: string, regel: Gjentakelse, x: Partial<Seriedel> = {}): Seriedel => ({ fra, anker: fra, status: 'hjemmekontor', regel, ...x })

describe('endreFra', () => {
  it('«Denne og alle fremtidige» med samme regel beholder ankeret, så takten og antallet står', () => {
    const fra = addDays(TIRSDAG, 28)
    const ny = endreFra(nySerie(TIRSDAG, { status: 'hjemmekontor' }, annenhver), fra, { innhold: { status: 'forskning', merknad: 'Prosjekt' }, regel: annenhver })
    expect(ny).toEqual([
      { ...del(TIRSDAG, annenhver), til: addDays(fra, -1) },
      { fra, anker: TIRSDAG, regel: annenhver, status: 'forskning', merknad: 'Prosjekt' },
    ])
  })

  it('en ny regel telles fra datoen, og en stoppdato fra før står', () => {
    const stoppet = [{ ...del(TIRSDAG, ukentlig), til: addDays(TIRSDAG, 60) }]
    const fra = addDays(TIRSDAG, 14)
    const ny = endreFra(stoppet, fra, { innhold: { status: 'hjemmekontor', tid: { start: 480, end: 720 } }, regel: annenhver })
    expect(ny[1]).toEqual({ fra, anker: fra, regel: annenhver, status: 'hjemmekontor', tid: { start: 480, end: 720 }, til: addDays(TIRSDAG, 60) })
  })

  it('gir de senere delene det nye innholdet med hver sin regel, slår dem sammen med en ny regel, og `null` stopper fra datoen', () => {
    const b = addDays(TIRSDAG, 21)
    const deler = [{ ...del(TIRSDAG, ukentlig), til: addDays(b, -1) }, del(b, annenhver, { status: 'forskning', merknad: 'Prosjekt' })]
    expect(endreFra(deler, addDays(TIRSDAG, 7), null)).toEqual([{ ...deler[0], til: addDays(TIRSDAG, 6) }])
    expect(endreFra(deler, addDays(TIRSDAG, 7), { innhold: { status: 'kurs' } })).toEqual([
      { ...deler[0], til: addDays(TIRSDAG, 6) },
      { fra: addDays(TIRSDAG, 7), anker: TIRSDAG, regel: ukentlig, status: 'kurs', til: addDays(b, -1) },
      { fra: b, anker: b, regel: annenhver, status: 'kurs' },
    ])
    expect(endreFra(deler, addDays(TIRSDAG, 7), { innhold: { status: 'kurs' }, regel: annenhver })).toEqual([
      { ...deler[0], til: addDays(TIRSDAG, 6) },
      { fra: addDays(TIRSDAG, 7), anker: addDays(TIRSDAG, 7), regel: annenhver, status: 'kurs' },
    ])
  })
})

describe('hvor serien står fra i dag', () => {
  it('«Hele serien» begynner ved den første datoen serien har fra i dag', () => {
    const deler = [del(TIRSDAG, ukentlig)]
    expect(heleFra({ deler }, addDays(TIRSDAG, 1))).toBe(addDays(TIRSDAG, 7))
    expect(heleFra({ deler }, addDays(TIRSDAG, 7))).toBe(addDays(TIRSDAG, 7))
    expect(heleFra({ deler: [del(addDays(TIRSDAG, 30), ukentlig)] }, TIRSDAG)).toBe(addDays(TIRSDAG, 35))
    // Hvert tredje år: den neste datoen er nesten tre år frem, og ankeret står.
    const tredje: Gjentakelse = { frekvens: 'ar', intervall: 3, slutt: { type: 'aldri' } }
    expect(heleFra({ deler: [del(TIRSDAG, tredje)] }, addDays(TIRSDAG, 1))).toBe('2029-12-01')
    expect(heleFra({ deler: [del('2000-02-29', { frekvens: 'ar', intervall: 4, slutt: { type: 'aldri' } })] }, TIRSDAG)).toBe('2028-02-29')
    // Uten flere datoer: i dag.
    expect(heleFra({ deler: [{ ...del(TIRSDAG, ukentlig), til: addDays(TIRSDAG, 3) }] }, addDays(TIRSDAG, 2))).toBe(addDays(TIRSDAG, 2))
  })

  it('delerFra klipper den første delen, og erAktiv følger den siste datoen', () => {
    const deler = [{ ...del(TIRSDAG, ukentlig), til: addDays(TIRSDAG, 20) }, del(addDays(TIRSDAG, 21), ukentlig)]
    expect(delerFra(deler, addDays(TIRSDAG, 25)).map((d) => d.fra)).toEqual([addDays(TIRSDAG, 25)])
    expect(delenFor(deler, addDays(TIRSDAG, 3))).toBe(deler[0])
    expect(erAktiv({ deler, siste: addDays(TIRSDAG, 30) }, addDays(TIRSDAG, 31))).toBe(false)
    expect(erAktiv({ deler }, addDays(TIRSDAG, 31))).toBe(true)
  })

  it('beskrivSerie sier når serien er stoppet før regelen selv slutter', () => {
    expect(beskrivSerie({ deler: [del(TIRSDAG, ukentlig)] }, TIRSDAG)).toBe('Hver uke på tirsdag')
    expect(beskrivSerie({ deler: [{ ...del(TIRSDAG, ukentlig), til: '2026-12-29' }] }, TIRSDAG)).toBe('Hver uke på tirsdag, til og med 29.12.2026')
    expect(beskrivSerie({ deler: [] }, TIRSDAG)).toBe('Gjentas ikke lenger')
  })
})
