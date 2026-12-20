/**
 * Den felles periodemodellen i domenet (#860 del A, #861;
 * docs/personal-aktiviteter.md §14): sammenslåtte merknader, innholdet når
 * den samme statusen legges over en dag, de daterte opplysningene og
 * teksten for dem, forløpet over unntak, og normaliseringen
 * (`normaliserPerioder`). Det samme på serveren, og at de to er like,
 * prøves i `perioder.db.test.ts`.
 */
import { describe, expect, it } from 'vitest'
import { defaultRuleSet, STATUS_IDS as S } from '@delt/personal/catalog'
import { addDays } from '@delt/personal/dates'
import { forlopRundt } from '@delt/personal/forlop'
import {
  datoliste,
  normaliserPerioder,
  opplysninger,
  opplysningstekst,
  overlappsinnhold,
  PERIODEREGEL,
  periodeform,
  periodensDeler,
  type Normaliseringsgrunnlag,
  type Periodecelle,
  type Periodeserie,
} from '@delt/personal/perioder'
import type { Seriedel } from '@delt/personal/statusserier'
import type { IsoDate } from '@delt/personal/types'

const I_DAG = '2026-12-09' // onsdag
const rules = { ...defaultRuleSet(), periodsBridgeDaysOff: true }
const del = (fra: IsoDate, til: IsoDate | undefined, x: Partial<Seriedel> = {}): Seriedel => ({
  fra,
  anker: fra,
  ...(til ? { til } : {}),
  status: S.vacation,
  regel: PERIODEREGEL,
  ...x,
})
const dager = (fra: IsoDate, til: IsoDate) => {
  const ut: IsoDate[] = []
  for (let d = fra; d <= til; d = addDays(d, 1)) ut.push(d)
  return ut
}
const celler = (fra: IsoDate, til: IsoDate, x: Partial<Periodecelle> = {}): Periodecelle[] => dager(fra, til).map((dato) => ({ dato, status: S.vacation, ...x }))
const grunnlag = (c: Periodecelle[], serier: Periodeserie[] = [], fra = '2026-12-01', til = '2026-12-31'): Normaliseringsgrunnlag => ({ regler: rules, celler: c, serier, fra, til })

describe('merknadene og klokkeslettene på den samme dagen', () => {
  const tid = { start: 480, end: 720 }
  const ny = { start: 600, end: 720 }
  const V = S.vacation

  it('beholder en opplysning når bare den ene har den, og slår aldri sammen merknader', () => {
    expect(overlappsinnhold({ status: V, merknad: 'A' }, { status: V, tid })).toEqual({ innhold: { status: V, merknad: 'A', tid }, konflikter: {} })
    expect(overlappsinnhold({ status: V }, { status: V, merknad: ' Kurs ' })).toEqual({ innhold: { status: V, merknad: 'Kurs' }, konflikter: {} })
    expect(overlappsinnhold({ status: V, merknad: 'Kurs' }, { status: V, merknad: 'Kurs' })).toEqual({ innhold: { status: V, merknad: 'Kurs' }, konflikter: {} })
  })

  it('gir ulike merknader og ulike klokkeslett samme dag som konflikter med et valg', () => {
    const eksisterende = { status: V, merknad: 'A', tid }
    const nytt = { status: V, merknad: 'B', tid: ny }
    const konflikter = { tid: { eksisterende: tid, ny }, merknad: { eksisterende: 'A', ny: 'B' } }
    expect(overlappsinnhold(eksisterende, nytt)).toEqual({ innhold: { status: V, merknad: 'B', tid: ny }, konflikter })
    expect(overlappsinnhold(eksisterende, nytt, { merknad: 'eksisterende', tid: 'eksisterende' })).toEqual({ innhold: { status: V, merknad: 'A', tid }, konflikter })
    expect(overlappsinnhold(eksisterende, nytt, { merknad: 'eksisterende' }).innhold).toEqual({ status: V, merknad: 'A', tid: ny })
  })
})

describe('de daterte opplysningene', () => {
  it('viser én opplysning for hele perioden uten datoer, og ellers hver med dagene sine', () => {
    const p = { fra: '2026-12-14', til: '2026-12-18' }
    const lik = opplysninger(dager(p.fra, p.til).map((dato) => ({ dato, merknad: 'Prosjekt' })))
    expect(opplysningstekst(lik, p, I_DAG)).toEqual({ merknad: 'Prosjekt', tid: null })
    const ulik = opplysninger(dager(p.fra, p.til).map((dato) => ({ dato, merknad: dato === '2026-12-17' ? 'Undervisning' : 'Prosjektarbeid' })))
    expect(opplysningstekst(ulik, p, I_DAG).merknad).toBe('14.–16., 18. des.: Prosjektarbeid · 17. des.: Undervisning')
  })

  it('går over brodager, men ikke over en dag i perioden med en annen opplysning', () => {
    const bro = (d: IsoDate) => ['2026-12-19', '2026-12-20'].includes(d)
    const o = opplysninger(
      [
        { dato: '2026-12-18', merknad: 'A' },
        { dato: '2026-12-20', merknad: 'B' },
        { dato: '2026-12-21', merknad: 'A' },
      ],
      bro,
    )
    expect(o.merknader).toEqual([
      { verdi: 'A', spenn: [{ fra: '2026-12-18', til: '2026-12-18' }, { fra: '2026-12-21', til: '2026-12-21' }] },
      { verdi: 'B', spenn: [{ fra: '2026-12-20', til: '2026-12-20' }] },
    ])
    expect(datoliste(['2026-12-18', '2026-12-21'], I_DAG, bro)).toBe('18.–21. des.')
  })
})

describe('forløpet over unntak', () => {
  it('går over et eksplisitt unntak i serieperioden og gir unntakene og opplysningene', () => {
    const kalender: Record<IsoDate, string> = { '2026-12-14': S.vacation, '2026-12-15': S.homeOffice, '2026-12-16': S.vacation }
    const f = forlopRundt(
      {
        status: (d) => kalender[d],
        fra: '2026-12-14',
        til: '2026-12-20',
        innhold: (d) => (d === '2026-12-16' ? { merknad: 'Hytta', serie: 's1' } : { serie: 's1' }),
        unntak: (d, status) => d === '2026-12-15' && status === S.vacation,
      },
      '2026-12-14',
    )
    expect(f).toEqual({
      status: S.vacation,
      fra: '2026-12-14',
      til: '2026-12-16',
      serie: 's1',
      unntak: ['2026-12-15'],
      opplysninger: { merknader: [{ verdi: 'Hytta', spenn: [{ fra: '2026-12-16', til: '2026-12-16' }] }], tider: [] },
    })
  })
})

describe('serieperiodene', () => {
  it('kjenner en serieperiode: sammenhengende daglige deler med den samme statusen, ulikt innhold tillatt', () => {
    expect(periodeform([del('2026-12-14', '2026-12-15'), del('2026-12-16', '2026-12-18', { merknad: 'Hytta' })], rules)).toBe(S.vacation)
    expect(periodeform([del('2026-12-14', '2026-12-15'), del('2026-12-17', '2026-12-18')], rules)).toBeUndefined()
    expect(periodeform([del('2026-12-14', undefined), del('2026-12-16', '2026-12-18')], rules)).toBeUndefined()
    expect(periodeform([del('2026-12-14', '2026-12-18', { regel: { ...PERIODEREGEL, slutt: { type: 'antall', antall: 3 } } })], rules)).toBeUndefined()
  })

  it('kjenner en serie uten slutt som en periode bare der statusen kan gjelde på ubestemt tid', () => {
    const hverdager = { frekvens: 'uke' as const, intervall: 1, ukedager: [1, 2, 3, 4, 5], slutt: { type: 'aldri' as const } }
    // Hjemmekontor alle arbeidsdager eller hver dag uten slutt er en vanlig gjentakelse.
    expect(periodeform([del('2026-12-14', undefined, { status: S.homeOffice, regel: hverdager })], rules)).toBeUndefined()
    expect(periodeform([del('2026-12-14', undefined, { status: S.homeOffice })], rules)).toBeUndefined()
    expect(periodeform([del('2026-12-14', '2026-12-18', { status: S.homeOffice, regel: { ...hverdager, slutt: { type: 'dato', dato: '2026-12-18' } } })], rules)).toBe(S.homeOffice)
    // Borte kan gjelde på ubestemt tid.
    expect(periodeform([del('2026-12-14', undefined, { status: S.away, regel: hverdager })], rules)).toBe(S.away)
    expect(periodeform([del('2026-12-14', '2026-12-15'), del('2026-12-16', undefined)], rules)).toBeUndefined()
  })

  it('gir en dag som kommer til, periodens opplysning bare når den gjelder hele perioden', () => {
    expect(periodensDeler([del('2026-12-14', '2026-12-16', { merknad: 'Sommer' })], { fra: '2026-12-14', til: '2026-12-17' })).toEqual([del('2026-12-14', '2026-12-17', { merknad: 'Sommer' })])
    expect(periodensDeler([del('2026-12-14', '2026-12-15', { merknad: 'A' }), del('2026-12-16', '2026-12-16')], { fra: '2026-12-14', til: '2026-12-17' })).toEqual([
      del('2026-12-14', '2026-12-15', { merknad: 'A' }),
      del('2026-12-16', '2026-12-17'),
    ])
  })

  it('kopierer aldri den siste dagens opplysning framover når perioden får ubestemt tid', () => {
    const borte = (fra: IsoDate, til: IsoDate | undefined, x: Partial<Seriedel> = {}) => del(fra, til, { status: S.away, ...x })
    expect(periodensDeler([borte('2027-01-04', '2027-01-07'), borte('2027-01-08', '2027-01-08', { merknad: 'Kurs' })], { fra: '2027-01-04' })).toEqual([
      borte('2027-01-04', '2027-01-07'),
      borte('2027-01-08', '2027-01-08', { merknad: 'Kurs' }),
      borte('2027-01-09', undefined),
    ])
    // Den samme opplysningen hele perioden fortsetter; en periode alt på ubestemt tid fortsetter som før.
    expect(periodensDeler([borte('2027-01-04', '2027-01-08', { merknad: 'Kurs' })], { fra: '2027-01-04' })).toEqual([borte('2027-01-04', undefined, { merknad: 'Kurs' })])
    expect(periodensDeler([borte('2027-01-04', '2027-01-07'), borte('2027-01-08', undefined, { merknad: 'Kurs' })], { fra: '2027-01-02' })).toEqual([
      borte('2027-01-02', '2027-01-07'),
      borte('2027-01-08', undefined, { merknad: 'Kurs' }),
    ])
  })
})

describe('normaliseringen', () => {
  it('gjør like registreringer på rad om til én periode over helgen, og skriver helgen', () => {
    // Fredag 11. og mandag 14. des.: helgen imellom er tom.
    const n = normaliserPerioder(grunnlag([...celler('2026-12-09', '2026-12-11'), ...celler('2026-12-14', '2026-12-15')]))
    expect(n.perioder).toEqual([
      {
        status: S.vacation,
        serie: null,
        fra: '2026-12-09',
        til: '2026-12-15',
        deler: [del('2026-12-09', '2026-12-15')],
        unntak: [],
        rader: ['2026-12-09', '2026-12-10', '2026-12-11', '2026-12-14', '2026-12-15'],
        nye: ['2026-12-12', '2026-12-13'],
        inn: [],
      },
    ])
    // Uten brodager: to perioder.
    expect(normaliserPerioder({ ...grunnlag([...celler('2026-12-09', '2026-12-11'), ...celler('2026-12-14', '2026-12-15')]), regler: defaultRuleSet() }).perioder).toHaveLength(2)
  })

  it('gir ulikt innhold egne deler, og lar en enkelt dag, en vakt og en låst dag stå for seg', () => {
    const c = [...celler('2026-12-14', '2026-12-15', { merknad: 'Kurs' }), ...celler('2026-12-16', '2026-12-16'), ...celler('2026-12-17', '2026-12-17', { laast: true }), ...celler('2026-12-18', '2026-12-18')]
    const vakt = celler('2026-12-21', '2026-12-22', { status: S.duty1 })
    const n = normaliserPerioder(grunnlag([...c, ...vakt]))
    expect(n.perioder.map((p) => p.deler)).toEqual([[del('2026-12-14', '2026-12-15', { merknad: 'Kurs' }), del('2026-12-16', '2026-12-16')]])
  })

  it('fyller aldri inn et unntak, men tar inn den samme statusen på en unntaksdag', () => {
    const serie: Periodeserie = {
      id: 's1',
      deler: [del('2026-12-14', '2026-12-18')],
      unntak: [
        { dato: '2026-12-15', art: 'slettet' },
        { dato: '2026-12-16', art: 'endret' },
        { dato: '2026-12-17', art: 'utelatt' },
      ],
      materialisertTil: '2027-12-10',
    }
    const medlem = (dato: IsoDate, x: Partial<Periodecelle> = {}): Periodecelle => ({ dato, status: S.vacation, serie: 's1', ...x })
    const c = [medlem('2026-12-14'), { dato: '2026-12-16', status: S.homeOffice }, medlem('2026-12-18')]
    // Normalformen står: unntakene står, ingenting skrives.
    expect(normaliserPerioder(grunnlag(c, [serie]))).toEqual({ perioder: [], tommes: [], losrives: [], fjernes: [] })
    // Ferie igjen (uten serie) på den utelatte dagen tas inn, og unntaket der fjernes.
    const n = normaliserPerioder(grunnlag([...c, { dato: '2026-12-17', status: S.vacation }], [serie]))
    expect(n.perioder).toHaveLength(1)
    expect(n.perioder[0]!.unntak).toEqual([
      { dato: '2026-12-15', art: 'slettet' },
      { dato: '2026-12-16', art: 'endret' },
    ])
    expect(n.perioder[0]!.nye).toEqual([])
  })

  it('tar fridagene ut når arbeidsdagen de var bundet til, er tatt ut av perioden, og fyller dem ikke inn igjen (#1109)', () => {
    // Ferie torsdag 10.–tirsdag 15. des. som én periode; helgen 12.–13. er skrevet.
    const serie = (...ute: IsoDate[]): Periodeserie => ({ id: 'a', deler: [del('2026-12-10', '2026-12-15')], unntak: ute.map((dato) => ({ dato, art: 'slettet' as const })), materialisertTil: '2027-12-10' })
    const helg = [{ dato: '2026-12-12', status: S.vacation }, { dato: '2026-12-13', status: S.vacation }]
    // Mandag og tirsdag er tatt ut: helgen går ut, og perioden er torsdag–fredag uten unntak.
    const slutt = normaliserPerioder(grunnlag(celler('2026-12-10', '2026-12-13', { serie: 'a' }), [serie('2026-12-14', '2026-12-15')]))
    expect(slutt.fjernes).toEqual(helg)
    expect(slutt.perioder.map((p) => [p.fra, p.til, p.rader, p.nye, p.unntak])).toEqual([['2026-12-10', '2026-12-11', ['2026-12-10', '2026-12-11'], [], []]])
    // Bare mandagen er tatt ut: helgen går ut og fylles ikke inn, og normalformen står etterpå.
    const midt = [...celler('2026-12-10', '2026-12-13', { serie: 'a' }), ...celler('2026-12-15', '2026-12-15', { serie: 'a' })]
    const hull = normaliserPerioder(grunnlag(midt, [serie('2026-12-14')]))
    expect([hull.fjernes, hull.perioder, hull.tommes]).toEqual([helg, [], []])
    const uten = midt.filter((c) => !helg.some((h) => h.dato === c.dato))
    expect(normaliserPerioder(grunnlag(uten, [serie('2026-12-14')]))).toEqual({ perioder: [], tommes: [], losrives: [], fjernes: [] })
    // Får mandagen statusen igjen, tas den inn, og helgen skrives som før.
    const tilbake = normaliserPerioder(grunnlag([...uten, { dato: '2026-12-14', status: S.vacation }], [serie('2026-12-14')]))
    expect(tilbake.perioder.map((p) => [p.nye, p.unntak])).toEqual([[['2026-12-12', '2026-12-13'], []]])
    // Med statusen på arbeidsdagene på begge sider står helgen, også med et unntak lenger unna.
    const hel = [...celler('2026-12-10', '2026-12-14', { serie: 'a' })]
    expect(normaliserPerioder(grunnlag(hel, [serie('2026-12-15')])).fjernes).toEqual([])
    // En uttrykkelig periode over fridagene står, og uten perioder over fridagene gjelder regelen ikke.
    const g = grunnlag(celler('2026-12-10', '2026-12-13', { serie: 'a' }), [serie('2026-12-14', '2026-12-15')])
    expect(normaliserPerioder({ ...g, uttrykkelig: [{ status: S.vacation, fra: '2026-12-11', til: '2026-12-14' }] }).fjernes).toEqual([])
    expect(normaliserPerioder({ ...g, regler: defaultRuleSet() }).fjernes).toEqual([])
  })

  it('slår tilstøtende perioder sammen i den eldste, løser opp én dag igjen, og tømmer en periode uten registreringer', () => {
    const a: Periodeserie = { id: 'a', deler: [del('2026-12-14', '2026-12-15')], unntak: [], materialisertTil: '2027-12-10' }
    const b: Periodeserie = { id: 'b', deler: [del('2026-12-16', '2026-12-17')], unntak: [], materialisertTil: '2027-12-10' }
    const c = [...celler('2026-12-14', '2026-12-15', { serie: 'a' }), ...celler('2026-12-16', '2026-12-17', { serie: 'b' })]
    const n = normaliserPerioder(grunnlag(c, [b, a]))
    expect(n.perioder.map((p) => [p.serie, p.inn, p.deler])).toEqual([['a', ['b'], [del('2026-12-14', '2026-12-17')]]])
    expect(n.tommes).toEqual(['b'])
    // Én dag igjen av en periode.
    expect(normaliserPerioder(grunnlag(celler('2026-12-14', '2026-12-14', { serie: 'a' }), [a]))).toEqual({ perioder: [], tommes: ['a'], losrives: ['2026-12-14'], fjernes: [] })
    // Ingen registreringer igjen.
    expect(normaliserPerioder(grunnlag([], [a]))).toEqual({ perioder: [], tommes: ['a'], losrives: [], fjernes: [] })
  })

  it('beholder halen av en periode på ubestemt tid, og rører bare kjedene rundt tidsrommet', () => {
    const borte: Periodeserie = { id: 'x', deler: [del('2026-12-14', undefined, { status: S.away })], unntak: [], materialisertTil: '2026-12-16' }
    // Torsdag og fredag foran (minst to arbeidsdager før helgen, #951).
    const c = [...celler('2026-12-10', '2026-12-11', { status: S.away }), ...celler('2026-12-14', '2026-12-16', { status: S.away, serie: 'x' })]
    const n = normaliserPerioder(grunnlag(c, [borte]))
    expect(n.perioder.map((p) => [p.serie, p.fra, p.til, p.deler])).toEqual([['x', '2026-12-10', undefined, [del('2026-12-10', undefined, { status: S.away })]]])
    // Før perioden (som berører alt etter den): ingenting.
    expect(normaliserPerioder(grunnlag(c, [borte], '2026-11-01', '2026-11-02'))).toEqual({ perioder: [], tommes: [], losrives: [], fjernes: [] })
  })

  it('lar en enkeltdag etter det som er skrevet, gå inn i perioden på ubestemt tid uten å avslutte den', () => {
    const borte: Periodeserie = { id: 'x', deler: [del('2026-12-14', undefined, { status: S.away })], unntak: [], materialisertTil: '2026-12-16' }
    const c = [...celler('2026-12-14', '2026-12-16', { status: S.away, serie: 'x' }), ...celler('2026-12-17', '2026-12-17', { status: S.away })]
    const n = normaliserPerioder(grunnlag(c, [borte], '2026-12-17', '2026-12-17'))
    expect(n.perioder.map((p) => [p.serie, p.fra, p.til, p.deler, p.rader])).toEqual([
      ['x', '2026-12-14', undefined, borte.deler, ['2026-12-14', '2026-12-15', '2026-12-16', '2026-12-17']],
    ])
  })

  it('lar delene i en periode på ubestemt tid stå, og forlenger den bare bakover', () => {
    const hverdager = { frekvens: 'uke' as const, intervall: 1, ukedager: [1, 2, 3, 4, 5], slutt: { type: 'aldri' as const } }
    // Borte alle arbeidsdager inntil videre fra mandag 14.: helgen skrives ikke inn, og delen endres ikke.
    const borte: Periodeserie = { id: 'x', deler: [del('2026-12-14', undefined, { status: S.away, regel: hverdager })], unntak: [], materialisertTil: '2026-12-25' }
    const uker = [...celler('2026-12-14', '2026-12-18', { status: S.away, serie: 'x' }), ...celler('2026-12-21', '2026-12-25', { status: S.away, serie: 'x' })]
    expect(normaliserPerioder(grunnlag(uker, [borte]))).toEqual({ perioder: [], tommes: [], losrives: [], fjernes: [] })
    // En daglig periode uten slutt med en dag foran: den første delen begynner tidligere, resten står.
    const daglig: Periodeserie = {
      id: 'y',
      deler: [del('2026-12-14', '2026-12-15', { status: S.away, merknad: 'Kurs' }), del('2026-12-16', undefined, { status: S.away })],
      unntak: [],
      materialisertTil: '2026-12-17',
    }
    const c = [
      ...celler('2026-12-10', '2026-12-11', { status: S.away, merknad: 'Kurs' }),
      ...celler('2026-12-14', '2026-12-15', { status: S.away, merknad: 'Kurs', serie: 'y' }),
      ...celler('2026-12-16', '2026-12-17', { status: S.away, serie: 'y' }),
    ]
    const n = normaliserPerioder(grunnlag(c, [daglig]))
    expect(n.perioder.map((p) => [p.serie, p.fra, p.til, p.deler, p.nye])).toEqual([
      ['y', '2026-12-10', undefined, [del('2026-12-10', '2026-12-15', { status: S.away, merknad: 'Kurs' }), del('2026-12-16', undefined, { status: S.away })], ['2026-12-12', '2026-12-13']],
    ])
  })
})

describe('sammenslåingen over fridager (#951)', () => {
  // Desember 2026: mandag 30. nov., 7., 14. og 21. des. Påsken 2027: skjærtorsdag 25. mars til andre påskedag 29. mars.
  const H = S.homeOffice
  const reg = (...spenn: [IsoDate, IsoDate?][]) => spenn.flatMap(([fra, til]) => dager(fra, til ?? fra).filter((d) => !erHelg(d)))
  const erHelg = (d: IsoDate) => [0, 6].includes(new Date(`${d}T12:00:00Z`).getUTCDay())
  /** Utfallet for separate dagsregistreringer: periodene (fra–til) og enkeltdagene som står for seg. */
  const utfall = (datoer: IsoDate[], ekstra: Partial<Normaliseringsgrunnlag> = {}) => {
    const c = datoer.map((dato): Periodecelle => ({ dato, status: H }))
    const n = normaliserPerioder({ ...grunnlag(c, [], '2026-11-01', '2027-12-31'), ...ekstra })
    const perioder = n.perioder.map((p) => `${p.fra}–${p.til}`)
    const enkeltdager = datoer.filter((d) => !n.perioder.some((p) => p.rader.includes(d)))
    return { perioder, enkeltdager }
  }

  it('gir eksemplene i bestillingen (ordinær uke mandag–fredag)', () => {
    // Mandag + tirsdag → én periode.
    expect(utfall(reg(['2026-12-14', '2026-12-15']))).toEqual({ perioder: ['2026-12-14–2026-12-15'], enkeltdager: [] })
    // Fredag + mandag → to enkeltdager.
    expect(utfall(reg(['2026-12-11'], ['2026-12-14']))).toEqual({ perioder: [], enkeltdager: ['2026-12-11', '2026-12-14'] })
    // Torsdag–fredag + mandag → én periode og én enkeltdag.
    expect(utfall(reg(['2026-12-10', '2026-12-11'], ['2026-12-14']))).toEqual({ perioder: ['2026-12-10–2026-12-11'], enkeltdager: ['2026-12-14'] })
    // Fredag + mandag–tirsdag → én enkeltdag og én periode.
    expect(utfall(reg(['2026-12-11'], ['2026-12-14', '2026-12-15']))).toEqual({ perioder: ['2026-12-14–2026-12-15'], enkeltdager: ['2026-12-11'] })
    // Torsdag–fredag + mandag–tirsdag → én periode.
    expect(utfall(reg(['2026-12-10', '2026-12-11'], ['2026-12-14', '2026-12-15']))).toEqual({ perioder: ['2026-12-10–2026-12-15'], enkeltdager: [] })
    // Mandag–fredag + påfølgende mandag → én periode og én enkeltdag.
    expect(utfall(reg(['2026-12-07', '2026-12-11'], ['2026-12-14']))).toEqual({ perioder: ['2026-12-07–2026-12-11'], enkeltdager: ['2026-12-14'] })
    // Mandag–fredag + påfølgende mandag–tirsdag → én periode.
    expect(utfall(reg(['2026-12-07', '2026-12-11'], ['2026-12-14', '2026-12-15']))).toEqual({ perioder: ['2026-12-07–2026-12-15'], enkeltdager: [] })
    // To og tre hele arbeidsuker på rad → én periode.
    expect(utfall(reg(['2026-12-07', '2026-12-18']))).toEqual({ perioder: ['2026-12-07–2026-12-18'], enkeltdager: [] })
    expect(utfall(reg(['2026-11-30', '2026-12-18']))).toEqual({ perioder: ['2026-11-30–2026-12-18'], enkeltdager: [] })
  })

  it('skriver helgen inn bare der perioden går over den', () => {
    const c = reg(['2026-12-10', '2026-12-11'], ['2026-12-14', '2026-12-15']).map((dato): Periodecelle => ({ dato, status: H }))
    expect(normaliserPerioder(grunnlag(c)).perioder.map((p) => p.nye)).toEqual([['2026-12-12', '2026-12-13']])
  })

  it('gjelder også helligdager og lengre opphold (påsken)', () => {
    // Tirsdag–onsdag før påske og tirsdag–onsdag etter: én periode over fem fridager.
    expect(utfall(reg(['2027-03-23', '2027-03-24'], ['2027-03-30', '2027-03-31']))).toEqual({ perioder: ['2027-03-23–2027-03-31'], enkeltdager: [] })
    // Onsdag før påske alene: for seg.
    expect(utfall(reg(['2027-03-24'], ['2027-03-30', '2027-03-31']))).toEqual({ perioder: ['2027-03-30–2027-03-31'], enkeltdager: ['2027-03-24'] })
  })

  it('regner en helligdag i kanten som alt har statusen, til oppholdet (nyttårsdagen fredag 1. jan. 2027)', () => {
    // Onsdag–torsdag og nyttårsdagen, så mandag–tirsdag: arbeidsdagene inntil fridagene er onsdag–torsdag og mandag–tirsdag.
    expect(utfall(['2026-12-30', '2026-12-31', '2027-01-01', '2027-01-04', '2027-01-05'])).toEqual({ perioder: ['2026-12-30–2027-01-05'], enkeltdager: [] })
    // Bare torsdag og nyttårsdagen foran: én arbeidsdag, ikke nok.
    expect(utfall(['2026-12-31', '2027-01-01', '2027-01-04', '2027-01-05']).perioder).not.toContain('2026-12-31–2027-01-05')
  })

  it('teller bare arbeidsdagene rett ved oppholdet, ikke en sammenslåing over en annen helg', () => {
    // Fredag 11. har torsdag 10. foran, men mandag 14. er alene før en ny helg: fredag 18. teller ikke inn i den.
    // Torsdag–fredag 10.–11. og mandag 14. blir ikke én; mandag 14. og torsdag–fredag 17.–18. heller ikke (tirsdag–onsdag er tomme arbeidsdager).
    expect(utfall(reg(['2026-12-10', '2026-12-11'], ['2026-12-14'], ['2026-12-21', '2026-12-22']))).toEqual({
      perioder: ['2026-12-10–2026-12-11', '2026-12-21–2026-12-22'],
      enkeltdager: ['2026-12-14'],
    })
    // Kristi himmelfartsdag torsdag 6. mai 2027: fredag 7. har en fridag på hver side og binder ingen vei.
    expect(utfall(reg(['2027-05-04', '2027-05-05'], ['2027-05-07'], ['2027-05-10', '2027-05-11']))).toEqual({
      perioder: ['2027-05-04–2027-05-05', '2027-05-10–2027-05-11'],
      enkeltdager: ['2027-05-07'],
    })
  })

  it('slår sammen hele forløpet når registreringen som oppfyller kravet kommer, uansett rekkefølge', () => {
    const alle = reg(['2026-12-10', '2026-12-11'], ['2026-12-14', '2026-12-15'])
    // Hvert delsett mangler én dag (ingen periode over helgen); det fulle settet er én periode, i hvilken rekkefølge det enn kom.
    for (const mangler of alle) {
      const u = utfall(alle.filter((d) => d !== mangler))
      expect(u.perioder.every((p) => !p.includes('2026-12-10') || !p.endsWith('2026-12-15'))).toBe(true)
    }
    for (const rekkefolge of [alle, [...alle].reverse(), ['2026-12-14', '2026-12-11', '2026-12-15', '2026-12-10']]) {
      const c = rekkefolge.map((dato): Periodecelle => ({ dato, status: H }))
      // Tidsrommet som endres er bare den siste registreringen (og dagen før og etter).
      const sist = rekkefolge[rekkefolge.length - 1]!
      expect(normaliserPerioder(grunnlag(c, [], sist, sist)).perioder.map((p) => [p.fra, p.til, p.rader])).toEqual([['2026-12-10', '2026-12-15', alle]])
    }
  })

  it('lar en lagret periode over helgen stå (en uttrykkelig periode eller en sammenslåing fra før), og bryter den aldri opp', () => {
    // Fredag–mandag lagret som én serie med helgen: står som den er.
    const x: Periodeserie = { id: 'x', deler: [del('2026-12-11', '2026-12-14', { status: H })], unntak: [], materialisertTil: '2027-06-01' }
    const c = dager('2026-12-11', '2026-12-14').map((dato): Periodecelle => ({ dato, status: H, serie: 'x' }))
    expect(normaliserPerioder(grunnlag(c, [x]))).toEqual({ perioder: [], tommes: [], losrives: [], fjernes: [] })
    // Opplæring fredag–mandag, der helgen er utelatt i serien: også én.
    const o: Periodeserie = {
      id: 'o',
      deler: [del('2026-12-11', '2026-12-14', { status: S.training })],
      unntak: [
        { dato: '2026-12-12', art: 'hoppet_over' },
        { dato: '2026-12-13', art: 'hoppet_over' },
      ],
      materialisertTil: '2027-06-01',
    }
    const t = ['2026-12-11', '2026-12-14'].map((dato): Periodecelle => ({ dato, status: S.training, serie: 'o' }))
    expect(normaliserPerioder(grunnlag(t, [o]))).toEqual({ perioder: [], tommes: [], losrives: [], fjernes: [] })
    // En serie alle arbeidsdager (over helgene) står også, selv der en helligdag gir én dag på en side.
    const hverdager = { frekvens: 'uke' as const, intervall: 1, ukedager: [1, 2, 3, 4, 5], slutt: { type: 'aldri' as const } }
    const u: Periodeserie = { id: 'u', deler: [del('2027-05-03', '2027-05-14', { status: H, regel: hverdager })], unntak: [], materialisertTil: '2027-06-01' }
    const ud = reg(['2027-05-03', '2027-05-14']).filter((d) => d !== '2027-05-06')
    const n = normaliserPerioder(grunnlag(ud.map((dato): Periodecelle => ({ dato, status: H, serie: 'u' })), [u], '2027-05-01', '2027-05-31'))
    expect(n.perioder.map((p) => [p.serie, p.fra, p.til])).toEqual([['u', '2027-05-03', '2027-05-14']])
  })

  it('slår en uttrykkelig periode fredag–mandag lagret dag for dag sammen over helgen', () => {
    const datoer = ['2026-12-11', '2026-12-14']
    expect(utfall(datoer).perioder).toEqual([])
    expect(utfall(datoer, { uttrykkelig: [{ status: H, fra: '2026-12-11', til: '2026-12-14' }] })).toEqual({ perioder: ['2026-12-11–2026-12-14'], enkeltdager: [] })
    // Bare for statusen og dagene i den.
    expect(utfall(datoer, { uttrykkelig: [{ status: S.vacation, fra: '2026-12-11', til: '2026-12-14' }] }).perioder).toEqual([])
    expect(utfall([...datoer, '2026-12-18', '2026-12-21'], { uttrykkelig: [{ status: H, fra: '2026-12-11', til: '2026-12-14' }] }).perioder).toEqual(['2026-12-11–2026-12-14'])
  })

  it('gir forløpene det samme: to enkeltdager over helgen er to forløp, minst to dager på hver side ett, og en serie alltid ett', () => {
    const k = (datoer: IsoDate[], serie?: string) => ({
      status: (d: IsoDate) => (datoer.includes(d) ? H : undefined),
      fra: '2026-12-01',
      til: '2026-12-31',
      bro: (d: IsoDate) => erHelg(d),
      innhold: (d: IsoDate) => (serie && datoer.includes(d) ? { serie } : {}),
    })
    const spenn = (datoer: IsoDate[], dato: IsoDate, serie?: string) => {
      const f = forlopRundt(k(datoer, serie), dato)!
      return `${f.fra}–${f.til}`
    }
    expect(spenn(['2026-12-11', '2026-12-14'], '2026-12-11')).toBe('2026-12-11–2026-12-11')
    expect(spenn(['2026-12-11', '2026-12-14'], '2026-12-14')).toBe('2026-12-14–2026-12-14')
    expect(spenn(['2026-12-10', '2026-12-11', '2026-12-14'], '2026-12-14')).toBe('2026-12-14–2026-12-14')
    expect(spenn(['2026-12-10', '2026-12-11', '2026-12-14', '2026-12-15'], '2026-12-10')).toBe('2026-12-10–2026-12-15')
    expect(spenn(['2026-12-11', '2026-12-14'], '2026-12-14', 'x')).toBe('2026-12-11–2026-12-14')
    // Utenfor det som er hentet avgjør databasens forløp: torsdag 10. er ikke hentet, men forløpet går fra den.
    const kant = { ...k(['2026-12-11', '2026-12-14', '2026-12-15']), fra: '2026-12-11' }
    expect(forlopRundt(kant, '2026-12-14', [{ status: H, fra: '2026-12-10', til: '2026-12-15' }])).toMatchObject({ fra: '2026-12-10', til: '2026-12-15' })
    expect(forlopRundt(kant, '2026-12-14', [])).toMatchObject({ fra: '2026-12-14', til: '2026-12-15' })
    // En helligdag ved kanten av det hentede: dagene regelen teller (onsdag 30. des.) er ikke hentet, så databasen avgjør.
    const nyttaar = ['2026-12-30', '2026-12-31', '2027-01-01', '2027-01-04', '2027-01-05']
    const helligdag = { ...k(nyttaar), fra: '2026-12-31', til: '2027-01-10', bro: (d: IsoDate) => erHelg(d) || d === '2027-01-01' }
    expect(forlopRundt(helligdag, '2027-01-04', [{ status: H, fra: '2026-12-30', til: '2027-01-05' }])).toMatchObject({ fra: '2026-12-30', til: '2027-01-05' })
    expect(forlopRundt({ ...helligdag, fra: '2026-12-01' }, '2027-01-04')).toMatchObject({ fra: '2026-12-30', til: '2027-01-05' })
    // En uttrykkelig periode databasen har lagret (vakter uten serie), binder fredag og mandag.
    const fm = { ...k(['2026-12-11', '2026-12-14']), uttrykkelig: (s: string) => (s === H ? [{ status: H, fra: '2026-12-11', til: '2026-12-14' }] : []) }
    expect(forlopRundt(fm, '2026-12-14')).toMatchObject({ fra: '2026-12-11', til: '2026-12-14' })
  })
})

describe('statuser som kan stå flere ganger samme dag (#1028)', () => {
  const M = S.meeting
  const k = (dager: Record<IsoDate, string | undefined>, flere = true) => ({
    status: (d: IsoDate) => (d in dager ? M : undefined),
    fra: '2026-12-01',
    til: '2026-12-31',
    innhold: (d: IsoDate) => (dager[d] ? { serie: dager[d] } : {}),
    flere: () => flere,
  })
  const spenn = (dager: Record<IsoDate, string | undefined>, dato: IsoDate, flere = true, kjente: Parameters<typeof forlopRundt>[2] = []) => {
    const f = forlopRundt(k(dager, flere), dato, kjente)!
    return `${f.fra}–${f.til}`
  }

  it('gjør separate møter på dager etter hverandre til hvert sitt forløp, og bare den samme serien til ett', () => {
    const tre = { '2026-12-14': undefined, '2026-12-15': undefined, '2026-12-16': undefined }
    expect(spenn(tre, '2026-12-15')).toBe('2026-12-15–2026-12-15')
    // Uten kombinasjonene som før: dagene etter hverandre er ett forløp.
    expect(spenn(tre, '2026-12-15', false)).toBe('2026-12-14–2026-12-16')
    // En serie er ett forløp, men ikke med et eget møte rett ved siden av.
    const serie = { '2026-12-14': undefined, '2026-12-15': 'x', '2026-12-16': 'x', '2026-12-17': 'y' }
    expect(spenn(serie, '2026-12-15')).toBe('2026-12-15–2026-12-16')
    expect(spenn(serie, '2026-12-14')).toBe('2026-12-14–2026-12-14')
    expect(spenn(serie, '2026-12-17')).toBe('2026-12-17–2026-12-17')
    // Databasens forløp utenfor det hentede gjelder bare for den samme serien.
    const kant = { '2026-12-01': 'x', '2026-12-02': 'x' }
    expect(spenn(kant, '2026-12-02', true, [{ status: M, fra: '2026-11-20', til: '2026-12-02', serie: 'x' }])).toBe('2026-11-20–2026-12-02')
    expect(spenn({ '2026-12-01': undefined }, '2026-12-01', true, [{ status: M, fra: '2026-11-30', til: '2026-12-01' }])).toBe('2026-12-01–2026-12-01')
  })
})
