import { addDays, holidaysForYear, weekdayIndex } from '@delt/personal/dates'
import { describe, expect, it } from 'vitest'
import { arbeidsdag, arbeidsdager, ukefordeler, ulikeArbeidsdager } from './arbeidsdager'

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

describe('ukene i databasetestene (kontrollen av #958)', () => {
  const helligdag = (d: string) => holidaysForYear(Number(d.slice(0, 4))).has(d)
  const uka = (man: string, uker: number) => Array.from({ length: 7 * uker }, (_, i) => addDays(man, i))

  it('15. desember 2026 ga forskyvningene 84 og 98 den samme mandagen etter påske; nå får de hver sin uke', () => {
    const { mandag } = ukefordeler(() => '2026-12-15')
    // 15.–28. mars og ukene etter har skjærtorsdag, langfredag og påskedagene: begge ble skjøvet til 5. april.
    expect(mandag(84)).toBe('2027-04-05')
    // Den neste uten helligdager som ikke overlapper: etter 1., 6., 16. og 17. mai.
    expect(mandag(98)).toBe('2027-05-24')
    expect(mandag(112)).toBe('2027-06-07')
    // Den samme forskyvningen gir den samme uka.
    expect(mandag(84)).toBe('2027-04-05')
  })

  it('holder av datoer en prøve velger selv, og sier om de er ledige', () => {
    const ukene = ukefordeler(() => '2026-12-15')
    const man = ukene.mandag(14)
    expect(man).toBe('2027-01-04')
    expect([ukene.ledige([addDays(man, 13)]), ukene.ledige([addDays(man, 14), addDays(man, 15)])]).toEqual([false, true])
    ukene.holdAv([addDays(man, 15)])
    expect(ukene.ledige([addDays(man, 14), addDays(man, 15)])).toBe(false)
    // Uka etter er ikke lenger ledig for en ny forskyvning.
    expect(ukene.mandag(28)).toBe('2027-01-25')
  })

  it('gir aldri to forskyvninger uker som overlapper, uansett hvilken dag testene kjøres', () => {
    // Forskyvningene i den rekkefølgen periodeendring.db.test.ts og periodebytte.db.test.ts ber om dem: [dager, uker].
    const bruk: [number, number][][] = [
      [[14, 2], [28, 2], [42, 2], [84, 2], [98, 2], [56, 2], [84, 2], [-35, 2], [70, 2], [112, 2], [-63, 2], [70, 2], [112, 2], [140, 2]],
      [[21, 2], [28, 2], [35, 2], [42, 2], [91, 5], [196, 5], [49, 2], [56, 2]],
    ]
    for (let iDag = '2026-01-01'; iDag < '2029-01-01'; iDag = addDays(iDag, 1))
      for (const rekke of bruk) {
        const { mandag } = ukefordeler(() => iDag)
        const delt = new Map<string, string[]>()
        for (const [n, uker] of rekke) {
          const man = mandag(n, uker)
          const hva = `${iDag} ${n}`
          const dager = uka(man, uker)
          expect(weekdayIndex(man), hva).toBe(0)
          expect(dager.some(helligdag), hva).toBe(false)
          // Minst `n` dager frem; en uke før i dag ligger i sin helhet før i dag.
          if (n >= 0) expect(man >= addDays(iDag, n), hva).toBe(true)
          else expect(dager.at(-1)! < iDag, hva).toBe(true)
          // Innenfor året seriene skrives for (SERIEHORISONT_DAGER).
          expect(dager.at(-1)! <= addDays(iDag, 366), hva).toBe(true)
          const kjent = delt.get(`${n}|${uker}`)
          if (kjent) expect(dager, hva).toEqual(kjent)
          else delt.set(`${n}|${uker}`, dager)
        }
        const alle = [...delt.values()].flat()
        expect(new Set(alle).size, iDag).toBe(alle.length)
      }
  })
})
