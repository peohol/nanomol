/**
 * Lengden på en periode slik boblen skriver den (#1110, A4-17): dagene, og
 * arbeidsdagene i parentes når de er færre, så tallet kan leses sammen med
 * Ferie-fanen, som teller arbeidsdager.
 */
import { describe, expect, it } from 'vitest'
import { makeState } from './fixtures'
import { TEST_TODAY } from './hjelp'
import { periodelengde, udekketEtterPublisering } from '../../personal/kalender/visning'

describe('periodelengde', () => {
  const state = makeState()
  const lengde = (fra: string, til: string) => periodelengde(state, fra, til, TEST_TODAY)

  it('skriver bare dagene når alle er arbeidsdager', () => {
    expect(lengde('2026-12-01', '2026-12-01')).toBe('1 dag')
    expect(lengde('2026-11-30', '2026-12-04')).toBe('5 dager')
  })

  it('skriver arbeidsdagene i parentes over helg og helligdag', () => {
    // Onsdag 30. desember til søndag 3. januar: 1. nyttårsdag og helgen er ikke arbeidsdager.
    expect(lengde('2026-12-30', '2027-01-03')).toBe('5 dager (2 arbeidsdager)')
    expect(lengde('2026-12-04', '2026-12-07')).toBe('4 dager (2 arbeidsdager)')
    expect(lengde('2026-12-05', '2026-12-07')).toBe('3 dager (1 arbeidsdag)')
    expect(lengde('2026-12-05', '2026-12-06')).toBe('2 dager (0 arbeidsdager)')
  })
})

describe('udekketEtterPublisering', () => {
  it('sier hvem som ser de udekkede plassene, som `visUdekket`: planleggerne, ikke kollegene (A4-10)', () => {
    expect(udekketEtterPublisering(1)).toBe('Den står som udekket for vaktplanansvarlige og lokale administratorer. Kollegene ser ingen tom plass.')
    expect(udekketEtterPublisering(3)).toMatch(/^De står som udekket for vaktplanansvarlige og lokale administratorer\./)
  })
})
