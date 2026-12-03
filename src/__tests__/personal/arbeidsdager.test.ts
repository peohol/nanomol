import { addDays, holidaysForYear, weekdayIndex } from '@delt/personal/dates'
import { describe, expect, it } from 'vitest'
import { arbeidsdag, arbeidsdager, ulikeArbeidsdager } from './arbeidsdager'

const erArbeidsdag = (d: string) => weekdayIndex(d) < 5 && !holidaysForYear(Number(d.slice(0, 4))).has(d)

describe('arbeidsdagene i databasetestene (#665)', () => {
  it('over påsken 2027 gir to forskyvninger samme dag, mens arbeidsdager gir ulike dager', () => {
    // 2027-03-25 er skjærtorsdag og 2027-03-28 påskedag: begge skyves til tirsdag 30. mars.
    const iDag = '2027-03-07'
    expect(arbeidsdag(iDag, 18)).toBe('2027-03-30')
    expect(arbeidsdag(iDag, 21)).toBe('2027-03-30')
    expect(arbeidsdager(iDag, 18, 4)).toEqual(['2027-03-30', '2027-03-31', '2027-04-01', '2027-04-02'])
  })

  it('i julen 2026 gir sju og ti dager frem samme mandag, mens ulikeArbeidsdager skiller dem (tilgangsmatrisen)', () => {
    // 2026-12-25 er første juledag (fredag), og helgen etter skyver begge til mandag 28. desember.
    const iDag = '2026-12-18'
    expect(arbeidsdag(iDag, 7)).toBe('2026-12-28')
    expect(arbeidsdag(iDag, 10)).toBe('2026-12-28')
    expect(ulikeArbeidsdager(iDag, [7, 10, 14, 21])).toEqual(['2026-12-28', '2026-12-29', '2027-01-04', '2027-01-08'])
  })

  it('gir alltid ulike arbeidsdager i stigende rekkefølge, uansett hvilken dag testene kjøres', () => {
    // Hver dag i tre år, med forskyvningene påminnelsestestene og tilgangsmatrisen bruker.
    const bruk = [[10, 10], [11, 11], [16, 16], [18, 18, 18, 18], [7, 10, 14, 21]]
    for (let iDag = '2026-01-01'; iDag < '2029-01-01'; iDag = addDays(iDag, 1))
      for (const forskyvninger of bruk) {
        const dager = ulikeArbeidsdager(iDag, forskyvninger)
        const hva = `${iDag} ${forskyvninger.join(',')}`
        expect(dager.every(erArbeidsdag), hva).toBe(true)
        expect(dager.every((d, i) => d >= addDays(iDag, forskyvninger[i]!) && (i === 0 || d > dager[i - 1]!)), hva).toBe(true)
      }
  })
})
