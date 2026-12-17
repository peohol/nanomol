import { addDays, holidaysForYear, weekdayIndex } from '@delt/personal/dates'
import { describe, expect, it } from 'vitest'
import { arbeidsdag, arbeidsdagFra, arbeidsdager, dagfordeler, ukefordeler, ulikeArbeidsdager } from './arbeidsdager'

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

describe('dagene i databasetestene (#962)', () => {
  it('16. desember 2026 ga ni og ti dager frem den samme mandagen; nå får de hver sin dag', () => {
    // 25. og 26. desember er helligdager og 27. en søndag: begge ble skjøvet til mandag 28. desember (statusopphavet).
    expect([arbeidsdag('2026-12-16', 9), arbeidsdag('2026-12-16', 10)]).toEqual(['2026-12-28', '2026-12-28'])
    const dag = dagfordeler(() => '2026-12-16')
    expect([9, 14, 10].map(dag)).toEqual(['2026-12-28', '2026-12-30', '2026-12-29'])
    // Den samme forskyvningen gir den samme dagen.
    expect(dag(9)).toBe('2026-12-28')
  })

  it('gir aldri to forskyvninger den samme dagen, uansett hvilken dag testene kjøres', () => {
    // Forskyvningene i den rekkefølgen statusopphav.db.test.ts og egnestatuser.test.ts ber om dem.
    const statusopphav = [7, 8, 40, 9, 14, 20, 10]
    const egnestatuser = [7, 20, 30, 30, 21, 21, 21, 22, 22, 23, 24, 25, 26, 27]
    for (let iDag = '2026-01-01'; iDag < '2029-01-01'; iDag = addDays(iDag, 1))
      for (const rekke of [statusopphav, egnestatuser]) {
        const dag = dagfordeler(() => iDag)
        const delt = new Map<number, string>()
        for (const n of rekke) {
          const d = dag(n)
          const hva = `${iDag} ${n}`
          expect(erArbeidsdag(d), hva).toBe(true)
          expect(d >= addDays(iDag, n), hva).toBe(true)
          if (delt.has(n)) expect(d, hva).toBe(delt.get(n))
          delt.set(n, d)
        }
        expect(new Set(delt.values()).size, iDag).toBe(delt.size)
        // Statusen uten innlogget bruker ligger før Almas gjentakende status.
        if (rekke === statusopphav) expect(delt.get(10)! < delt.get(20)!, iDag).toBe(true)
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

describe('ukene og dagene i personalkalenderens prøver (#959)', () => {
  it('6. april 2027 ga 14 og 35 dager frem den samme uka etter påske og mai; nå får de hver sin', () => {
    // Uka 19. april har 1. mai, uka 3. mai Kristi himmelfartsdag og uka 17. mai pinse og 17. mai.
    const hver = (n: number) => ukefordeler(() => '2027-04-06', 1).mandag(n)
    expect([hver(14), hver(35)]).toEqual(['2027-05-24', '2027-05-24'])
    const { mandag } = ukefordeler(() => '2027-04-06', 1)
    expect([mandag(14), mandag(14), mandag(35)]).toEqual(['2027-05-24', '2027-05-24', '2027-05-31'])
  })

  it('25. januar 2028 ga 56 og 120 dager frem den samme mandagen for den samme medarbeideren; nå får de hver sine uker', () => {
    // Påsken (13.–17. april), 1. mai, 17. mai, Kristi himmelfartsdag (25. mai) og pinsen (5. juni) gir ingen tre uker uten helligdager før 12. juni.
    const hver = (n: number) => ukefordeler(() => '2028-01-25', 3).mandag(n)
    expect([hver(56), hver(120)]).toEqual(['2028-06-12', '2028-06-12'])
    // Med bare så mange uker som prøvene trenger, og én fordeler for medarbeideren.
    const { mandag } = ukefordeler(() => '2028-01-25', 3)
    expect([mandag(120, 1), mandag(56, 2)]).toEqual(['2028-06-12', '2028-03-27'])
  })

  it('hopper over jul og nyttår, og ulike uker i kalenderprøven blir aldri den samme', () => {
    const { mandag } = ukefordeler(() => '2026-12-10', 1)
    // Uka 21. desember har julen og uka 28. desember nyttårsdag.
    expect([mandag(14), mandag(21), mandag(28)]).toEqual(['2027-01-04', '2027-01-11', '2027-01-18'])
    // kalender.test.ts: uke(n) er mandag(7n + 8). 17. desember 2026 ga uke 1, 2 og 3 alle 4. januar.
    const uke = ukefordeler(() => '2026-12-17', 1)
    expect([1, 2, 3, -3, -4].map((n) => uke.mandag(7 * n + 8))).toEqual(['2027-01-04', '2027-01-11', '2027-01-18', '2026-12-07', '2026-11-30'])
  })

  it('stopper uker som ville gått forbi året seriene skrives for, eller ikke helt før i dag', () => {
    // 359 dager frem fra 1. juni 2027 skyves forbi påsken og mai til 12. juni 2028, etter horisonten 1. juni.
    expect(() => ukefordeler(() => '2027-06-01', 1).mandag(359)).toThrow(/går forbi året seriene skrives for \(til 2028-06-01\)/)
    expect(ukefordeler(() => '2027-06-01', 2).mandag(200)).toBe('2028-01-03')
    expect(() => ukefordeler(() => '2027-06-01', 3).mandag(-10)).toThrow(/går ikke helt før i dag/)
  })

  it('finner arbeidsdager bakover og fremover over jul og nyttår', () => {
    expect([arbeidsdagFra('2026-12-27', -1), arbeidsdagFra('2026-12-25')]).toEqual(['2026-12-24', '2026-12-28'])
    expect(arbeidsdager('2026-12-23', 0, 3)).toEqual(['2026-12-23', '2026-12-24', '2026-12-28'])
    // Bakover: de siste tre før 3. januar, i stigende rekkefølge.
    expect(arbeidsdager('2027-01-04', -1, 3, -1)).toEqual(['2026-12-29', '2026-12-30', '2026-12-31'])
  })

  it('gir de samme dagene som de lokale kopiene gjorde, for hver dag i tre år', () => {
    // Kopiene i fordeling-, kladdlag-, vaktplan-, forsidepanel- og fordelingsfasitprøvene: neste arbeidsdag etter den forrige.
    const kopi = (fra: string, n: number, retning: 1 | -1 = 1) => {
      const ut: string[] = []
      for (let d = fra; ut.length < n; d = addDays(d, retning)) if (erArbeidsdag(d)) ut.push(d)
      return retning === 1 ? ut : ut.reverse()
    }
    for (let iDag = '2026-01-01'; iDag < '2029-01-01'; iDag = addDays(iDag, 1)) {
      expect(arbeidsdager(iDag, 7, 10), iDag).toEqual(kopi(addDays(iDag, 7), 10))
      expect(arbeidsdager(iDag, -1, 20, -1), iDag).toEqual(kopi(addDays(iDag, -1), 20, -1))
    }
  })
})
