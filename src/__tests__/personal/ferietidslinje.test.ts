/**
 * Tidslinjen i fanen Ferie (#1047, `src/personal/ferie/tidslinje.ts`): dagene
 * den viser, og hva hver medarbeiders rad har. Fasiten er skrevet for hånd fra
 * kalenderen under, ikke av koden. Bare syntetiske medarbeidere.
 */
import { describe, expect, it } from 'vitest'
import { defaultRuleSet, RULES_EPOCH, STATUS_IDS as S } from '@delt/personal/catalog'
import { withVacationPlanning } from '@delt/personal/ferie'
import { cellKey } from '@delt/personal/rules'
import type { CalendarEntry, IsoDate, PlannerState } from '@delt/personal/types'
import type { Ferieonske } from '../../personal/ferie/api'
import { onskenokkel } from '../../personal/ferie/modell'
import { senereOnsker, TIDSLINJE_HOYST, tidslinjedager, tidslinjerader } from '../../personal/ferie/tidslinje'
import { makeState, person } from './fixtures'

// Mandag 11. januar 2027; helgen 16.–17.; mandag 18. og videre.
const I_DAG = '2027-01-01'

function tilstand(entries: [string, string, string][]): PlannerState {
  const s = makeState()
  return {
    ...s,
    rules: withVacationPlanning(defaultRuleSet()),
    people: [person('a', 'lis'), person('b', 'lis')],
    peopleFrom: RULES_EPOCH,
    entries: entries.map(([personId, date, statusId], i): CalendarEntry => ({ id: `e${i}`, personId, date, statusId, ruleVersion: 1 })),
  }
}

const onske = (medarbeider: string, fra: IsoDate, til: IsoDate, o: Partial<Ferieonske> = {}): Ferieonske =>
  ({ medarbeider, art: 'onske', fra, til, datoer: [fra, til], ...o }) as Ferieonske

/** Helgen er brodager (som `periodsBridgeDaysOff`). */
const helg = (d: IsoDate) => ['2027-01-16', '2027-01-17', '2027-01-23', '2027-01-24'].includes(d)
const dager = { fra: '2027-01-11', til: '2027-01-24' }

describe('dagene på tidslinjen', () => {
  it('går fra mandagen i uka det første ønsket begynner i til den siste ønskedagen, høyst et år og en måned', () => {
    expect(tidslinjedager([])).toBeNull()
    expect(tidslinjedager([onske('a', '2027-01-13', '2027-01-14'), onske('b', '2027-01-19', '2027-01-20')])).toEqual({ fra: '2027-01-11', til: '2027-01-20' })
    // Den siste dagen er den siste i ønskene, ikke i det som begynner sist.
    expect(tidslinjedager([onske('a', '2027-01-13', '2027-01-29'), onske('b', '2027-01-19', '2027-01-20')])).toEqual({ fra: '2027-01-11', til: '2027-01-29' })
    // Høyst et år og en måned: et ønske over kanten kuttes der.
    const lang = tidslinjedager([onske('a', '2027-01-13', '2027-01-14'), onske('b', '2027-12-20', '2029-01-02')])!
    expect(lang.fra).toBe('2027-01-11')
    expect((Date.parse(lang.til) - Date.parse(lang.fra)) / 86_400_000 + 1).toBe(TIDSLINJE_HOYST)
  })

  it('strekkes ikke ut i tomme dager av et ønske som begynner etter de dagene den kan vise; det står som senere (#1229)', () => {
    const tidlig = onske('a', '2027-01-13', '2027-01-14')
    const mai = onske('b', '2027-05-24', '2027-05-28')
    const langtFram = onske('c', '2029-06-01', '2029-06-02')
    const d = tidslinjedager([tidlig, mai, langtFram])!
    expect(d).toEqual({ fra: '2027-01-11', til: '2027-05-28' })
    expect(senereOnsker([tidlig, mai, langtFram], d)).toEqual([langtFram])
    // Et ønske som begynner innenfor, men slutter etter, tar tidslinjen helt ut.
    const overKanten = onske('d', '2028-02-10', '2028-03-01')
    const ut = tidslinjedager([tidlig, overKanten])!
    expect((Date.parse(ut.til) - Date.parse(ut.fra)) / 86_400_000 + 1).toBe(TIDSLINJE_HOYST)
    expect(senereOnsker([tidlig, overKanten], ut)).toEqual([])
  })
})

describe('radene', () => {
  it('viser godkjent ferie, ferie uten godkjenning og annet fravær, over helgen bare uten noe imellom', () => {
    const s = tilstand([
      // a: godkjent ferie torsdag–fredag og mandag (over helgen), så ferie uten godkjenning onsdag.
      ['a', '2027-01-14', S.vacation],
      ['a', '2027-01-15', S.vacation],
      ['a', '2027-01-18', S.vacation],
      ['a', '2027-01-20', S.vacation],
      // Borte tirsdag 12. og hjemmekontor fredag 22. (ikke til stede: dempet).
      ['a', '2027-01-12', S.away],
      ['a', '2027-01-22', S.homeOffice],
    ])
    const godkjente = new Map(['2027-01-14', '2027-01-15', '2027-01-18'].map((d) => [cellKey('a', d), S.vacation]))
    const [rad] = tidslinjerader(s, [onske('a', '2027-01-13', '2027-01-13')], godkjente, dager, I_DAG, helg, (x, y) => x.localeCompare(y))
    expect(rad!.kalender).toEqual([
      { fra: '2027-01-12', til: '2027-01-12', slag: 'borte' },
      { fra: '2027-01-14', til: '2027-01-18', slag: 'godkjent' },
      { fra: '2027-01-20', til: '2027-01-20', slag: 'ferie' },
      { fra: '2027-01-22', til: '2027-01-22', slag: 'borte' },
    ])
    // Ønsket onsdag 13. står for seg, ikke som fravær.
    expect(rad!.onsker).toEqual([{ fra: '2027-01-13', til: '2027-01-13', onske: onskenokkel(onske('a', '2027-01-13', '2027-01-13')), art: 'onske' }])
  })

  it('viser ønsket i delene med de foreløpige vurderingene, og bare medarbeidere med ønsker', () => {
    const o = onske('b', '2027-01-18', '2027-01-22', {
      datoer: ['2027-01-18', '2027-01-19', '2027-01-20', '2027-01-21', '2027-01-22'],
      vurdering: {
        deler: [
          { fra: '2027-01-18', til: '2027-01-19', vurdering: 'godkjenn' },
          { fra: '2027-01-20', til: '2027-01-22' },
        ],
      } as Ferieonske['vurdering'],
    })
    const ferie = onske('b', '2027-01-11', '2027-01-12', { art: 'ferie', vurdering: { deler: [{ fra: '2027-01-11', til: '2027-01-12', vurdering: 'avvis' }] } as Ferieonske['vurdering'] })
    const rader = tidslinjerader(tilstand([['a', '2027-01-12', S.vacation]]), [o, ferie], new Map(), dager, I_DAG, helg, (x, y) => x.localeCompare(y))
    expect(rader.map((r) => r.medarbeider)).toEqual(['b'])
    expect(rader[0]!.onsker.map((l) => `${l.fra}–${l.til} ${l.art} ${l.vurdering ?? 'ikke vurdert'}`)).toEqual([
      '2027-01-11–2027-01-12 ferie avvis',
      '2027-01-18–2027-01-19 onske godkjenn',
      '2027-01-20–2027-01-22 onske ikke vurdert',
    ])
  })

  it('viser en del som begynner i helgen fra den første ønskedatoen i den, som lista', () => {
    const o = onske('b', '2027-01-13', '2027-01-20', {
      datoer: ['2027-01-13', '2027-01-14', '2027-01-15', '2027-01-18', '2027-01-19', '2027-01-20'],
      vurdering: {
        deler: [
          { fra: '2027-01-13', til: '2027-01-15', vurdering: 'godkjenn' },
          { fra: '2027-01-16', til: '2027-01-20', vurdering: 'avvis' },
        ],
      } as Ferieonske['vurdering'],
    })
    const [rad] = tidslinjerader(tilstand([]), [o], new Map(), dager, I_DAG, helg, (x, y) => x.localeCompare(y))
    expect(rad!.onsker.map((l) => `${l.fra}–${l.til} ${l.vurdering}`)).toEqual(['2027-01-13–2027-01-15 godkjenn', '2027-01-18–2027-01-20 avvis'])
  })
})
