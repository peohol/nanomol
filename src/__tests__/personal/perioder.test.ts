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
  merknadsfeilVedSammenslaaing,
  normaliserPerioder,
  opplysninger,
  opplysningstekst,
  overlappsinnhold,
  PERIODEREGEL,
  periodeform,
  periodensDeler,
  slaaSammenMerknader,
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
  it('slår sammen merknader uten dubletter, i rekkefølgen de kom', () => {
    expect(slaaSammenMerknader('Prosjekt', 'Undervisning')).toBe('Prosjekt · Undervisning')
    expect(slaaSammenMerknader('Prosjekt · Undervisning', ' Undervisning ')).toBe('Prosjekt · Undervisning')
    expect(slaaSammenMerknader(undefined, 'Kurs')).toBe('Kurs')
    expect(slaaSammenMerknader(null, '')).toBeUndefined()
    expect(merknadsfeilVedSammenslaaing('a'.repeat(70), 'b'.repeat(60))).toBe('Merknadene blir for lange sammen (høyst 120 tegn). Kort ned en av dem først.')
    expect(merknadsfeilVedSammenslaaing('Prosjekt', 'Undervisning')).toBeNull()
  })

  it('beholder et klokkeslett når bare den ene har det, og gir ulike klokkeslett som konflikt', () => {
    const tid = { start: 480, end: 720 }
    expect(overlappsinnhold({ status: S.vacation, merknad: 'A' }, { status: S.vacation, merknad: 'B', tid })).toEqual({ innhold: { status: S.vacation, merknad: 'A · B', tid } })
    expect(overlappsinnhold({ status: S.vacation, tid }, { status: S.vacation, tid: { start: 600, end: 720 } })).toEqual({
      tidskonflikt: { eksisterende: tid, ny: { start: 600, end: 720 } },
    })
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

  it('gir en dag som kommer til, periodens opplysning bare når den gjelder hele perioden', () => {
    expect(periodensDeler([del('2026-12-14', '2026-12-16', { merknad: 'Sommer' })], { fra: '2026-12-14', til: '2026-12-17' })).toEqual([del('2026-12-14', '2026-12-17', { merknad: 'Sommer' })])
    expect(periodensDeler([del('2026-12-14', '2026-12-15', { merknad: 'A' }), del('2026-12-16', '2026-12-16')], { fra: '2026-12-14', til: '2026-12-17' })).toEqual([
      del('2026-12-14', '2026-12-15', { merknad: 'A' }),
      del('2026-12-16', '2026-12-17'),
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
    expect(normaliserPerioder(grunnlag(c, [serie]))).toEqual({ perioder: [], tommes: [], losrives: [] })
    // Ferie igjen (uten serie) på den utelatte dagen tas inn, og unntaket der fjernes.
    const n = normaliserPerioder(grunnlag([...c, { dato: '2026-12-17', status: S.vacation }], [serie]))
    expect(n.perioder).toHaveLength(1)
    expect(n.perioder[0]!.unntak).toEqual([
      { dato: '2026-12-15', art: 'slettet' },
      { dato: '2026-12-16', art: 'endret' },
    ])
    expect(n.perioder[0]!.nye).toEqual([])
  })

  it('slår tilstøtende perioder sammen i den eldste, løser opp én dag igjen, og tømmer en periode uten registreringer', () => {
    const a: Periodeserie = { id: 'a', deler: [del('2026-12-14', '2026-12-15')], unntak: [], materialisertTil: '2027-12-10' }
    const b: Periodeserie = { id: 'b', deler: [del('2026-12-16', '2026-12-17')], unntak: [], materialisertTil: '2027-12-10' }
    const c = [...celler('2026-12-14', '2026-12-15', { serie: 'a' }), ...celler('2026-12-16', '2026-12-17', { serie: 'b' })]
    const n = normaliserPerioder(grunnlag(c, [b, a]))
    expect(n.perioder.map((p) => [p.serie, p.inn, p.deler])).toEqual([['a', ['b'], [del('2026-12-14', '2026-12-17')]]])
    expect(n.tommes).toEqual(['b'])
    // Én dag igjen av en periode.
    expect(normaliserPerioder(grunnlag(celler('2026-12-14', '2026-12-14', { serie: 'a' }), [a]))).toEqual({ perioder: [], tommes: ['a'], losrives: ['2026-12-14'] })
    // Ingen registreringer igjen.
    expect(normaliserPerioder(grunnlag([], [a]))).toEqual({ perioder: [], tommes: ['a'], losrives: [] })
  })

  it('beholder halen av en periode på ubestemt tid, og rører bare kjedene rundt tidsrommet', () => {
    const borte: Periodeserie = { id: 'x', deler: [del('2026-12-14', undefined, { status: S.away })], unntak: [], materialisertTil: '2026-12-16' }
    const c = [...celler('2026-12-11', '2026-12-11', { status: S.away }), ...celler('2026-12-14', '2026-12-16', { status: S.away, serie: 'x' })]
    const n = normaliserPerioder(grunnlag(c, [borte]))
    expect(n.perioder.map((p) => [p.serie, p.fra, p.til, p.deler])).toEqual([['x', '2026-12-11', undefined, [del('2026-12-11', undefined, { status: S.away })]]])
    // Før perioden (som berører alt etter den): ingenting.
    expect(normaliserPerioder(grunnlag(c, [borte], '2026-11-01', '2026-11-02'))).toEqual({ perioder: [], tommes: [], losrives: [] })
  })
})
