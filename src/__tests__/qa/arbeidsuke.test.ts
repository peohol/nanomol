/**
 * Perioden i nettleserforløpet i personalkalenderen (`arbeidsuke.ts`): den
 * samme, gyldige arbeidsuka uansett ukedag kjøringen begynner, også rundt
 * helligdager og månedsskifter.
 */
import { describe, expect, it } from 'vitest'
import { addDays, holidaysForYear, weekdayIndex } from '@delt/personal/dates'
import { arbeidsuke, manederMellom, ukerMellom } from './arbeidsuke'

const helligdag = (d: string) => holidaysForYear(Number(d.slice(0, 4))).has(d)

/** Kravene til perioden: fem dager mandag–fredag etter i dag, uten helligdag, i én måned, og den første slike uka. */
function gyldig(iDag: string) {
  const d = arbeidsuke(iDag)
  expect(d.map(weekdayIndex)).toEqual([0, 1, 2, 3, 4])
  expect(d[0] > iDag).toBe(true)
  expect(d.some(helligdag)).toBe(false)
  expect(new Set(d.map((x) => x.slice(0, 7))).size).toBe(1)
  // Ingen tidligere hel arbeidsuke etter i dag.
  for (let m = addDays(d[0], -7); m > iDag; m = addDays(m, -7)) {
    const uka = [0, 1, 2, 3, 4].map((n) => addDays(m, n))
    expect(uka.some(helligdag) || uka[0]!.slice(0, 7) !== uka[4]!.slice(0, 7)).toBe(true)
  }
  return d
}

describe('arbeidsuka i nettleserforløpet (P7b)', () => {
  it('er neste hele uke for hver ukedag kjøringen begynner', () => {
    // Mandag 2026-11-30 til søndag 2026-12-06: alle gir uka 7.–11. desember.
    for (let i = 0; i < 7; i++) expect(gyldig(addDays('2026-11-30', i))).toEqual(['2026-12-07', '2026-12-08', '2026-12-09', '2026-12-10', '2026-12-11'])
  })

  it('hopper over uker med helligdag', () => {
    // Uka 21.–25. desember har juledag, 28. desember–1. januar nyttårsdag og månedsskifte.
    expect(gyldig('2026-12-18')[0]).toBe('2027-01-04')
    // Påsken 2027: skjærtorsdag og langfredag 25.–26. mars, andre påskedag 29. mars.
    expect(gyldig('2027-03-19')[0]).toBe('2027-04-05')
  })

  it('hopper over uker som går over et månedsskifte', () => {
    // Uka 29. mars–2. april 2027 går over i april; uka 26.–30. april gjør det ikke.
    expect(gyldig('2027-04-22')[0]).toBe('2027-04-26')
    expect(gyldig('2027-04-29')[0]).toBe('2027-05-10')
  })

  it('gir antallet steg i uke- og månedsvisningen', () => {
    expect(ukerMellom('2026-12-06', '2026-12-07')).toBe(1)
    expect(ukerMellom('2026-11-30', '2026-12-06')).toBe(0)
    expect(ukerMellom('2026-12-18', '2027-01-04')).toBe(3)
    expect(manederMellom('2026-12-18', '2027-01-04')).toBe(1)
    expect(manederMellom('2026-12-01', '2026-12-31')).toBe(0)
  })
})
