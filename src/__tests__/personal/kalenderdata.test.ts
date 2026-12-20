/**
 * Kalenderens datalag i appen (`src/personal/kalender/data.ts`): det databasen
 * gir, lest om til domenets tilstand, og en endret tilstand tilbake til
 * endringene `personal_endre_kalender` tar imot (K-DAT-2, A-KAL-08,
 * A-MED-03, A-OVT-02). Bare syntetiske medarbeidere.
 */
import { describe, expect, it } from 'vitest'
import { defaultRuleSet, STATUS_IDS as S } from '@delt/personal/catalog'
import { addDays } from '@delt/personal/dates'
import { applyToCells, removeEntry, setStatus } from '@delt/personal/commands'
import { dayCoverage, invalidEntries, peopleForDate } from '@delt/personal/rules'
import { vurderSlipp } from '../../personal/kalender/flytting/flytt'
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

/** Periodene følger `aktivFra`/`aktivTil` når prøven ikke gir dem, som `personal.perioder_json` for en syntetisk medarbeider. */
function medarbeider(id: string, ekstra: Partial<Medarbeider> = {}): Medarbeider {
  const m: Medarbeider = {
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
  return ekstra.perioder ? m : { ...m, perioder: [{ fra: m.aktivFra, til: m.aktivTil }] }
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
    publisertTil: null,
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

  it('leser serverens vurdering av kvalifikasjonen bare når den er sann (P7b)', () => {
    const o = { id: 'e3', medarbeider: 'm1', dato: '2026-12-02', status: S.duty1, revisjon: 1 }
    expect(lesOppforing({ ...o, ukvalifisert: true })!.entry.unqualified).toBe(true)
    expect(lesOppforing({ ...o, ukvalifisert: 'ja' })!.entry).not.toHaveProperty('unqualified')
    expect(lesOppforing(o)!.entry).not.toHaveProperty('unqualified')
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
    // I dag: verken den som har sluttet, eller den som begynner senere, er med.
    expect(s.people.map((p) => [p.id, p.active])).toEqual([
      ['a', false],
      ['b', false],
    ])
    expect(aktivPaa(ny, '2026-12-09')).toBe(false)
    expect(aktivPaa(ny, '2026-12-10')).toBe(true)
    // Fremover skifter listen den dagen b begynner, som i databasen (`personal.aktiv_paa`).
    expect(s.peopleSchedule?.map((h) => h.effectiveFrom)).toEqual(['2026-12-10'])
    const aktiv = (dag: string) => peopleForDate(s, dag, g.iDag).find((p) => p.id === 'b')!.active
    expect([aktiv('2026-12-09'), aktiv('2026-12-10'), aktiv('2027-06-01')]).toEqual([false, true, true])
    // Før i dag skifter listen når kvalifikasjonen begynner og når perioden slutter.
    const fra = s.peopleHistory.map((h) => h.effectiveFrom)
    expect(fra).toEqual(expect.arrayContaining(['2026-03-01', '2026-07-01']))
    const mars = s.peopleHistory.find((h) => h.effectiveFrom === '2026-03-01')!
    expect(mars.people.find((p) => p.id === 'a')).toMatchObject({ active: true, qualifications: [S.duty1] })
    const juli = s.peopleHistory.find((h) => h.effectiveFrom === '2026-07-01')!
    expect(juli.people.find((p) => p.id === 'a')!.active).toBe(false)
  })

  it('beholder en stilling som er fjernet fra lista, på dagene den gjaldt, med navnet den hadde (#602)', () => {
    const g = grunnlag([medarbeider('a'), medarbeider('b')])
    const gjeldende = g.kategorier[0]!.id
    const igar = addDays(g.iDag, -1)
    const stillinger = new Map([
      [
        'a',
        [
          { fra: '2026-01-01', til: igar, stilling: 'fjernet', fjernet: 'Tidligere stilling' },
          { fra: g.iDag, til: '2027-12-31', stilling: gjeldende },
        ],
      ],
      ['b', [{ fra: '2026-01-01', til: '2027-12-31', stilling: 'ukjent' }]],
    ])
    const s = byggTilstand({ ...g, stillinger }, [])
    expect(s.categories).toContainEqual({ id: 'fjernet', name: 'Tidligere stilling', short: 'Tidligere stilling' })
    const stilling = (dag: string, id: string) => peopleForDate(s, dag, g.iDag).find((p) => p.id === id)!.categoryId
    expect([stilling(igar, 'a'), stilling(g.iDag, 'a')]).toEqual(['fjernet', gjeldende])
    // En stilling som verken står i lista eller er fjernet fra den, står som uten stilling (B14).
    expect(stilling(igar, 'b')).toBe(UTEN_STILLING.id)
  })

  it('en kollega, som ikke får kvalifikasjonene, ser dekningen etter serverens vurdering av hver vakt (P7b)', () => {
    // 2026-11-30 er en mandag med ett behov for Vakt 1 og ett for Vakt 2 i pilotoppsettet; tirsdag likeså.
    const [mandag, tirsdag] = ['2026-11-30', '2026-12-01']
    // Vakt 1 på tirsdag står på en medarbeider serveren sier ikke er kvalifisert den dagen (`ukvalifisert`).
    const vakter = [
      oppforing('v1', 'a', mandag, S.duty1),
      oppforing('v2', 'b', mandag, S.duty2),
      { ...oppforing('v3', 'a', tirsdag, S.duty1), unqualified: true as const },
    ]
    const vurdert = (rolle: Kalendergrunnlag['rolle'], kvalifikasjoner: Medarbeider['kvalifikasjoner']) => {
      const g = { ...grunnlag([medarbeider('a', { kvalifikasjoner }), medarbeider('b', { kvalifikasjoner })]), rolle }
      const state = byggTilstand(g, vakter)
      const dekning = (dag: string) => dayCoverage(state, dag, g.iDag).flatMap((sl) => (sl.status.id === S.duty1 || sl.status.id === S.duty2 ? [[sl.status.id, sl.missing]] : []))
      return { mandag: dekning(mandag), tirsdag: dekning(tirsdag), problemer: invalidEntries(state, mandag, tirsdag, g.iDag).map((x) => x.entry.id) }
    }
    // Planleggeren vurderer selv, etter kvalifikasjonene: a sin Vakt 1 er avsluttet mandag.
    const planlegger = vurdert('planner', [
      { status: S.duty1, fra: '2026-01-01', til: mandag },
      { status: S.duty2, fra: '2026-01-01', til: null },
    ])
    // Kollegaen får ingen kvalifikasjoner (`personal_grunnlag`), bare serverens flagg.
    const kollega = vurdert('reader', [])
    expect(kollega).toEqual(planlegger)
    expect(kollega).toEqual({
      mandag: [
        [S.duty1, 0],
        [S.duty2, 0],
      ],
      tirsdag: [
        [S.duty1, 1],
        [S.duty2, 1],
      ],
      problemer: ['v3'],
    })
  })

  it('bruker periodene for medarbeidere som ikke er syntetiske', () => {
    const m = medarbeider('a', { syntetisk: false, perioder: [{ fra: '2026-02-01', til: '2026-02-28' }] })
    expect(aktivPaa(m, '2026-01-31')).toBe(false)
    expect(aktivPaa(m, '2026-02-15')).toBe(true)
    expect(aktivPaa(m, '2026-03-01')).toBe(false)
  })
})

describe('endringerMellom (K-DAT-2, A-OVT-02, A-FRI-03)', () => {
  // Revisjonene etter registreringens ID, slik de ble hentet.
  const versjoner = new Map<string, Celleversjon>([
    ['x', { revisjon: 4 }],
    ['y', { revisjon: 7, fritakRevisjon: 2 }],
    ['y3', { revisjon: 7, fritakRevisjon: 2 }],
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
    const utenFritak = new Map<string, Celleversjon>([['y', { revisjon: 7 }]])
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
    const utenMyndighet = new Map<string, Celleversjon>([['y', { revisjon: 7 }]])
    expect(() => endringerMellom([for_[1]!], [{ ...for_[1]!, exempt: true }], utenMyndighet)).toThrow('Vaktfritaket kan ikke endres her.')
  })

  describe('flere statuser samme dag (#1028)', () => {
    const mote = oppforing('m1', 'a', '2026-12-01', S.meeting)
    const v = new Map<string, Celleversjon>([...versjoner, ['m1', { revisjon: 3 }]])

    it('legger til en registrering ved siden av en annen med registreringsformen', () => {
      const { endringer, celler } = endringerMellom([for_[0]!], [for_[0]!, mote], v)
      expect(endringer).toEqual([{ medarbeider: 'a', dato: '2026-12-01', oppforing: null, revisjon: null, status: S.meeting, tid: null, merknad: null }])
      expect(celler).toEqual([{ personId: 'a', date: '2026-12-01', for: [for_[0]], etter: [for_[0], mote] }])
    })

    it('fjerner og endrer én registrering med ID-en og revisjonen, og rører ikke de andre', () => {
      expect(endringerMellom([for_[0]!, mote], [for_[0]!], v).endringer).toEqual([
        { medarbeider: 'a', dato: '2026-12-01', oppforing: 'm1', revisjon: 3, status: null, tid: null, merknad: null },
      ])
      expect(endringerMellom([for_[0]!, mote], [for_[0]!, { ...mote, note: 'Rom 4' }], v).endringer).toEqual([
        { medarbeider: 'a', dato: '2026-12-01', oppforing: 'm1', revisjon: 3, status: S.meeting, tid: null, merknad: 'Rom 4' },
      ])
    })

    it('frigjør før det tas også med registreringsformen', () => {
      const ny = oppforing('h', 'a', '2026-12-01', S.homeOffice)
      expect(endringerMellom([for_[0]!, mote], [ny, mote], v).endringer.map((e) => [e.oppforing, e.status])).toEqual([
        ['x', null],
        [null, S.homeOffice],
      ])
    })

    it('bruker celleformen når dagen har høyst én registrering før og etter, så eldre databaser forstår endringen', () => {
      expect(endringerMellom([mote], [], v).endringer).toEqual([{ medarbeider: 'a', dato: '2026-12-01', revisjon: 3, status: null, tid: null, merknad: null }])
    })
  })
})

describe('medlemskap og kvalifikasjon etter dato i redigeringen (A-STA-07, A-FLT-01, A-FLY-04)', () => {
  // I dag 28. november: d slutter 27. januar, c begynner 1. mars, e er kvalifisert for Vakt 1 fra 10. desember.
  const g = grunnlag([
    medarbeider('a', { kvalifikasjoner: [{ status: S.duty1, fra: '2026-01-01', til: null }] }),
    medarbeider('c', { aktivFra: '2027-03-01' }),
    medarbeider('d', { aktivTil: '2027-01-27', kvalifikasjoner: [{ status: S.duty1, fra: '2026-01-01', til: null }] }),
    medarbeider('e', { kvalifikasjoner: [{ status: S.duty1, fra: '2026-12-10', til: null }] }),
  ])
  const settes = (s: ReturnType<typeof byggTilstand>, personId: string, date: string, statusId: string = S.vacation) =>
    setStatus(s, 'planner', { personId, date, statusId }, { today: g.iDag }).applied

  it('godtar en ny status til og med siste dag og fra første dag i medlemskapet, som databasen (`personal.aktiv_paa`)', () => {
    const s = byggTilstand(g, [])
    expect([settes(s, 'd', '2027-01-27'), settes(s, 'd', '2027-01-28')]).toEqual([true, false])
    expect([settes(s, 'c', '2027-02-28'), settes(s, 'c', '2027-03-01')]).toEqual([false, true])
  })

  it('følger en kvalifikasjon som begynner senere', () => {
    const s = byggTilstand(g, [])
    expect([settes(s, 'e', '2026-12-09', S.duty1), settes(s, 'e', '2026-12-10', S.duty1)]).toEqual([false, true])
  })

  it('flervalget lagrer den gyldige dagen og hopper over den utenfor medlemskapet, med årsaken', () => {
    const s = byggTilstand(g, [])
    const r = applyToCells(s, 'planner', [{ personId: 'd', date: '2027-01-27' }, { personId: 'd', date: '2027-01-28' }], { type: 'set', statusId: S.vacation }, { today: g.iDag })
    expect(r.results.map((x) => [x.cell.date, x.outcome])).toEqual([
      ['2027-01-27', 'set'],
      ['2027-01-28', 'skipped'],
    ])
    expect(r.results[1]!.reason).toContain('ikke aktiv')
    expect(r.state.entries.map((e) => e.date)).toEqual(['2027-01-27'])
  })

  it('en flytting til en dag utenfor medlemskapet går ikke, en innenfor går', () => {
    const s = byggTilstand(g, [oppforing('x', 'd', '2027-01-25', S.vacation)])
    const slipp = (date: string) => vurderSlipp(s, 'planner', { kind: 'entry', entryId: 'x' }, { personId: 'd', date }, g.iDag).type
    expect([slipp('2027-01-27'), slipp('2027-01-28')]).toEqual(['ok', 'nei'])
  })

  it('en vakt utenfor medlemskapet står og kan fjernes, men dekker ingenting, også i konsekvensen av å fjerne den', () => {
    const s = byggTilstand(g, [oppforing('v', 'd', '2027-01-28', S.duty1)])
    const udekket = (x: typeof s) => dayCoverage(x, '2027-01-28', g.iDag).find((c) => c.status.id === S.duty1)!.missing
    expect(udekket(s)).toBeGreaterThan(0)
    const r = removeEntry(s, 'planner', 'v', g.iDag)
    expect(r.state.entries).toEqual([])
    // Vakten var ikke dekket før heller: å fjerne den gjør ingen ny vakt udekket.
    expect(r.uncovered).toEqual([])
    expect(udekket(r.state)).toBe(udekket(s))
  })
})
