/**
 * Kalenderens datalag i appen (`src/personal/kalender/data.ts`): det databasen
 * gir, lest om til domenets tilstand, og en endret tilstand tilbake til
 * endringene `personal_endre_kalender` tar imot (K-DAT-2, A-KAL-08,
 * A-MED-03, A-OVT-02). Bare syntetiske medarbeidere.
 */
import { describe, expect, it } from 'vitest'
import { defaultRuleSet, STATUS_IDS as S } from '@delt/personal/catalog'
import type { CalendarEntry } from '@delt/personal/types'
import type { Medarbeider } from '../../personal/medarbeidere/modell'
import {
  aktivPaa,
  byggTilstand,
  endringerMellom,
  iKall,
  lesOppforing,
  lesOppforinger,
  manederI,
  MANEDER_PER_KALL,
  tidsromFor,
  UTEN_STILLING,
  type Celleversjon,
  type Kalendergrunnlag,
} from '../../personal/kalender/data'

const TOM_VAKTANDEL = { ordinary: [], temporary: [] }

function medarbeider(id: string, ekstra: Partial<Medarbeider> = {}): Medarbeider {
  return {
    id,
    navn: `Syntetisk ${id}`,
    stilling: 'lis',
    syntetisk: true,
    aktivFra: '2026-01-01',
    aktivTil: null,
    perioder: [],
    revisjon: 1,
    vaktandel: TOM_VAKTANDEL,
    kvalifikasjoner: [],
    ny: false,
    ...ekstra,
  }
}

function grunnlag(medarbeidere: Medarbeider[]): Kalendergrunnlag {
  const regler = defaultRuleSet()
  return {
    iDag: '2026-11-28',
    rolle: 'planner',
    meg: null,
    enhet: { id: 'u', name: 'Syntetisk lab', workYearStartMonth: 1, timeZone: 'Europe/Oslo', hideWeekendsByDefault: false },
    kategorier: [{ id: 'lis', name: 'LIS', short: 'LIS' }],
    regelsett: [
      { ...regler, version: 1 },
      { ...regler, version: 2 },
    ],
    medarbeidere,
  }
}

const oppforing = (id: string, personId: string, date: string, statusId: string, ekstra: Partial<CalendarEntry> = {}): CalendarEntry => ({
  id,
  personId,
  date,
  statusId,
  ruleVersion: 2,
  ...ekstra,
})

describe('lesOppforing', () => {
  it('leser en oppføring med tid, merknad, fritak og revisjonene', () => {
    expect(
      lesOppforing({
        id: 'e1',
        medarbeider: 'm1',
        dato: '2026-12-01',
        status: S.away,
        tid: { start: 480, end: 720 },
        merknad: 'Kurs',
        laast: false,
        regelversjon: 2,
        revisjon: 3,
        fritak: true,
        fritak_revisjon: 1,
      }),
    ).toEqual({
      entry: { id: 'e1', personId: 'm1', date: '2026-12-01', statusId: S.away, time: { start: 480, end: 720 }, note: 'Kurs', ruleVersion: 2, exempt: true },
      versjon: { revisjon: 3, fritakRevisjon: 1 },
    })
  })

  it('hopper over oppføringer som mangler noe, og gir ikke fritaket uten myndighet', () => {
    expect(lesOppforing({ id: 'e1', medarbeider: 'm1', dato: '2026-12-01' })).toBeNull()
    const lest = lesOppforinger([{ id: 'e2', medarbeider: 'm1', dato: '2026-12-02', status: S.away, revisjon: 1 }, null, 'tull'])
    expect(lest).toHaveLength(1)
    expect(lest[0]!.entry.exempt).toBeUndefined()
    expect(lest[0]!.versjon).toEqual({ revisjon: 1 })
  })
})

describe('månedene', () => {
  it('dekker tidsrommet måned for måned, også over årsskiftet', () => {
    expect(manederI('2026-12-15', '2027-02-03')).toEqual(['2026-12', '2027-01', '2027-02'])
    expect(tidsromFor(['2027-01', '2026-12'])).toEqual({ fra: '2026-12-01', til: '2027-01-31' })
    expect(tidsromFor([])).toBeNull()
  })

  it('deler et helt arbeidsår og mer i kall på høyst ett år', () => {
    const maneder = manederI('2026-01-01', '2027-03-31')
    const kall = iKall([...maneder, '2026-01'])
    expect(kall.map((k) => k.length)).toEqual([MANEDER_PER_KALL, 3])
    expect(kall.flat()).toEqual(maneder)
  })

  it('deler etter sammenhengende måneder, så to måneder langt fra hverandre aldri hentes i ett kall', () => {
    expect(iKall(['2028-01', '2026-01', '2026-02', '2026-04'])).toEqual([['2026-01', '2026-02'], ['2026-04'], ['2028-01']])
    expect(iKall(['2026-12', '2027-01'])).toEqual([['2026-12', '2027-01']])
    for (const k of iKall([...manederI('2026-01-01', '2026-06-30'), '2027-12'])) {
      const t = tidsromFor(k)!
      expect((Date.parse(t.til) - Date.parse(t.fra)) / 86_400_000).toBeLessThanOrEqual(400)
    }
  })
})

describe('byggTilstand (A-KAL-08, A-MED-03)', () => {
  it('bruker det siste oppsettet, tar vare på de tidligere og gir medarbeidere uten stilling en egen stilling', () => {
    const s = byggTilstand(grunnlag([medarbeider('a'), medarbeider('b', { stilling: null })]), [])
    expect(s.rules.version).toBe(2)
    expect(s.ruleVersions.map((r) => r.version)).toEqual([1])
    expect(s.categories.at(-1)).toEqual(UTEN_STILLING)
    expect(s.people.find((p) => p.id === 'b')!.categoryId).toBe(UTEN_STILLING.id)
  })

  it('følger medarbeiderlisten og kvalifikasjonene slik de gjaldt hver dag', () => {
    const sluttet = medarbeider('a', { aktivTil: '2026-06-30', kvalifikasjoner: [{ status: S.duty1, fra: '2026-03-01', til: null }] })
    const ny = medarbeider('b', { aktivFra: '2026-12-10' })
    const g = grunnlag([sluttet, ny])
    const s = byggTilstand(g, [])
    // I dag og fremover: den som har sluttet, er ikke aktiv; den som begynner senere, er det.
    expect(s.people.map((p) => [p.id, p.active])).toEqual([
      ['a', false],
      ['b', true],
    ])
    expect(aktivPaa(ny, '2026-12-09')).toBe(false)
    expect(aktivPaa(ny, '2026-12-10')).toBe(true)
    // Før i dag skifter listen når kvalifikasjonen begynner og når perioden slutter.
    const fra = s.peopleHistory.map((h) => h.effectiveFrom)
    expect(fra).toEqual(expect.arrayContaining(['2026-03-01', '2026-07-01']))
    const mars = s.peopleHistory.find((h) => h.effectiveFrom === '2026-03-01')!
    expect(mars.people.find((p) => p.id === 'a')).toMatchObject({ active: true, qualifications: [S.duty1] })
    const juli = s.peopleHistory.find((h) => h.effectiveFrom === '2026-07-01')!
    expect(juli.people.find((p) => p.id === 'a')!.active).toBe(false)
  })

  it('bruker periodene for medarbeidere som ikke er syntetiske', () => {
    const m = medarbeider('a', { syntetisk: false, perioder: [{ fra: '2026-02-01', til: '2026-02-28' }] })
    expect(aktivPaa(m, '2026-01-31')).toBe(false)
    expect(aktivPaa(m, '2026-02-15')).toBe(true)
    expect(aktivPaa(m, '2026-03-01')).toBe(false)
  })
})

describe('endringerMellom (K-DAT-2, A-OVT-02, A-FRI-03)', () => {
  const versjoner = new Map<string, Celleversjon>([
    ['2026-12-01|a', { revisjon: 4 }],
    ['2026-12-01|b', { revisjon: 7, fritakRevisjon: 2 }],
  ])
  const for_ = [oppforing('x', 'a', '2026-12-01', S.duty1), oppforing('y', 'b', '2026-12-01', S.away)]

  it('frigjør før det tas: sletting, så erstatning, så nye celler, med revisjonene fra hentingen', () => {
    // Overtakelse: c tar Vakt 1 fra a, og b får Vakt 2 i stedet for Borte.
    const etter = [oppforing('y2', 'b', '2026-12-01', S.duty2), oppforing('z', 'c', '2026-12-01', S.duty1)]
    const { endringer, celler } = endringerMellom(for_, etter, versjoner)
    expect(endringer).toEqual([
      { medarbeider: 'a', dato: '2026-12-01', revisjon: 4, status: null, tid: null, merknad: null },
      // b har en fritaksrevisjon (den som kan gi vaktfritak), så erstatningen verner fritaket.
      { medarbeider: 'b', dato: '2026-12-01', revisjon: 7, status: S.duty2, tid: null, merknad: null, fritak_revisjon: 2 },
      { medarbeider: 'c', dato: '2026-12-01', revisjon: null, status: S.duty1, tid: null, merknad: null },
    ])
    expect(celler).toHaveLength(3)
  })

  it('verner fritaket når en registrering fjernes, får en annen status eller en ny merknad, bare med fritaksrevisjonen (K-DAT-2, A-NY-12)', () => {
    const erstattet = [for_[0]!, oppforing('y2', 'b', '2026-12-01', S.homeOffice)]
    expect(endringerMellom(for_, [for_[0]!], versjoner).endringer).toEqual([
      { medarbeider: 'b', dato: '2026-12-01', revisjon: 7, status: null, tid: null, merknad: null, fritak_revisjon: 2 },
    ])
    expect(endringerMellom(for_, erstattet, versjoner).endringer).toEqual([
      { medarbeider: 'b', dato: '2026-12-01', revisjon: 7, status: S.homeOffice, tid: null, merknad: null, fritak_revisjon: 2 },
    ])
    // Uten fritaksrevisjonen (en rolle som ikke ser fritaket) sendes den ikke.
    const utenFritak = new Map<string, Celleversjon>([['2026-12-01|b', { revisjon: 7 }]])
    expect(endringerMellom(for_, [for_[0]!], utenFritak).endringer).toEqual([
      { medarbeider: 'b', dato: '2026-12-01', revisjon: 7, status: null, tid: null, merknad: null },
    ])
    // En ny merknad på den samme registreringen sender ikke fritaket, men verner det med fritaksrevisjonen.
    expect(endringerMellom(for_, [for_[0]!, { ...for_[1]!, note: 'Rom 2' }], versjoner).endringer).toEqual([
      { medarbeider: 'b', dato: '2026-12-01', revisjon: 7, status: S.away, tid: null, merknad: 'Rom 2', fritak_revisjon: 2 },
    ])
    // Uten fritaksrevisjonen (en rolle som ikke ser fritaket) er den samme merknaden uten fritak.
    expect(endringerMellom(for_, [for_[0]!, { ...for_[1]!, note: 'Rom 2' }], utenFritak).endringer).toEqual([
      { medarbeider: 'b', dato: '2026-12-01', revisjon: 7, status: S.away, tid: null, merknad: 'Rom 2' },
    ])
  })

  it('sender ny merknad og tid som endring av cellen, og ingenting for uendrede celler', () => {
    const etter = [oppforing('x', 'a', '2026-12-01', S.duty1, { note: 'Kommer kl. 9', time: { start: 540, end: 960 } }), for_[1]!]
    expect(endringerMellom(for_, etter, versjoner).endringer).toEqual([
      { medarbeider: 'a', dato: '2026-12-01', revisjon: 4, status: S.duty1, tid: { start: 540, end: 960 }, merknad: 'Kommer kl. 9' },
    ])
    expect(endringerMellom(for_, [...for_], versjoner)).toEqual({ endringer: [], celler: [] })
  })

  it('sender et endret fritak på samme registrering i samme endring, med begge revisjonene', () => {
    const etter = [for_[0]!, { ...for_[1]!, exempt: true }]
    expect(endringerMellom(for_, etter, versjoner).endringer).toEqual([
      { medarbeider: 'b', dato: '2026-12-01', revisjon: 7, status: S.away, tid: null, merknad: null, fritak: true, fritak_revisjon: 2 },
    ])
  })

  it('gir en ny registrering med fritak fritaket i samme endring, så angre gjenoppretter begge samlet', () => {
    // Angre en sletting: statusen kommer tilbake med fritaket, uten fritaksrevisjon (ny registrering).
    const etter = [for_[0]!, { ...for_[1]!, exempt: true }]
    expect(endringerMellom([for_[0]!], etter, versjoner).endringer).toEqual([
      { medarbeider: 'b', dato: '2026-12-01', revisjon: null, status: S.away, tid: null, merknad: null, fritak: true },
    ])
    // Angre en erstatning: Vakt 1 hos b blir Borte med fritak igjen, med fritaksrevisjonen til Vakt 1.
    const erstattet = [for_[0]!, oppforing('y3', 'b', '2026-12-01', S.duty1)]
    expect(endringerMellom(erstattet, etter, versjoner).endringer).toEqual([
      { medarbeider: 'b', dato: '2026-12-01', revisjon: 7, status: S.away, tid: null, merknad: null, fritak: true, fritak_revisjon: 2 },
    ])
    // Samme status med en annen id er samme registrering, som i databasen: ingen endring uten nytt innhold.
    expect(endringerMellom(for_, [for_[0]!, { ...for_[1]!, id: 'annen' }], versjoner).endringer).toEqual([])
  })

  it('nekter å endre en celle som ikke er hentet, og et fritak uten fritaksrevisjon', () => {
    const uhentet = [oppforing('q', 'd', '2026-12-01', S.away)]
    expect(() => endringerMellom(uhentet, [], versjoner)).toThrow('Kalenderen er ikke ferdig hentet')
    const utenMyndighet = new Map<string, Celleversjon>([['2026-12-01|b', { revisjon: 7 }]])
    expect(() => endringerMellom([for_[1]!], [{ ...for_[1]!, exempt: true }], utenMyndighet)).toThrow('Vaktfritaket kan ikke endres her.')
  })
})
