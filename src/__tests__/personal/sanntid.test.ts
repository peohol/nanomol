/**
 * Sanntidens tilstandsmaskin i kalenderen (`sanntid.ts`, A-KAL-01, §8.7):
 * beskjeden står fra første frakobling til alt er hentet igjen etter en ny
 * tilkobling, og bare hentinger som begynte etter den, teller.
 */
import { describe, expect, it } from 'vitest'
import { frakoblet, grunnlagHentet, kanVaereForeldet, manederHentet, SANNTID_START, tilkoblet, type Sanntid } from '../../personal/kalender/sanntid'

const start = SANNTID_START as Sanntid<string>

describe('sanntid', () => {
  it('viser ingenting før kanalen har vært nede, heller ikke ved første tilkobling', () => {
    const s = tilkoblet(start, ['2026-12'])
    expect([kanVaereForeldet(start), kanVaereForeldet(s)]).toEqual([false, false])
  })

  it('står til både månedene og grunnlaget er hentet etter tilkoblingen', () => {
    let s = tilkoblet(frakoblet(tilkoblet(start, [])), ['2026-12', '2027-03'])
    expect(kanVaereForeldet(s)).toBe(true)
    s = manederHentet(s, s.nr, ['2026-12'])
    s = grunnlagHentet(s, s.nr)
    expect(kanVaereForeldet(s)).toBe(true)
    s = manederHentet(s, s.nr, ['2027-03'])
    expect(kanVaereForeldet(s)).toBe(false)
  })

  it('en henting fra før tilkoblingen, eller mens kanalen er nede, tar ingenting ut', () => {
    const nede = frakoblet(tilkoblet(start, []))
    const foer = nede.nr
    const s = tilkoblet(nede, ['2026-12'])
    expect(manederHentet(s, foer, ['2026-12'])).toBe(s)
    expect(grunnlagHentet(s, foer)).toBe(s)
    const igjenNede = frakoblet(s)
    expect(manederHentet(igjenNede, s.nr, ['2026-12'])).toBe(igjenNede)
  })

  it('en ny frakobling midt i friskmeldingen begynner på nytt ved neste tilkobling', () => {
    let s = tilkoblet(frakoblet(start), ['2026-12'])
    s = frakoblet(manederHentet(s, s.nr, ['2026-12']))
    s = tilkoblet(s, ['2026-12', '2027-01'])
    s = grunnlagHentet(manederHentet(s, s.nr, ['2026-12']), s.nr)
    expect([kanVaereForeldet(s), [...s.maneder]]).toEqual([true, ['2027-01']])
  })
})
