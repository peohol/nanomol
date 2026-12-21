/**
 * Trinn A av piloten i OUS Klinisk farmakologi (B21, #690,
 * docs/personal-pilot.md §2.3): migrasjonen
 * `*_personal_pilot_klinisk_farmakologi.sql`, kjørt mot testdatabasen der
 * fagmiljø A er `ous-klinisk-farmakologi` (persongalleriet). Migrasjonen kjøres
 * bare i produksjonen ellers (`BARE_I_PRODUKSJON`), fordi A er standardfagmiljøet
 * i nesten alle de andre testene.
 *
 * Alle personene er syntetiske (K-SKJ-9).
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { Person } from '../hjelp/persongalleri'
import { byggPersonaldatabase, grunnlag, migrasjon, PILOT, utenB24, utenMote, utenPerioder, utenSkjerming, type Personaldatabase } from './database'

let p: Personaldatabase
let A: string
let B: string

const SQL = migrasjon('personal_pilot_klinisk_farmakologi')
const kjor = () => p.somServer((tx) => tx.exec(SQL))
const tilstand = async (fagmiljo: string) =>
  (await p.db.query<{ t: string }>(`select intern.funksjonstilstand('personal', $1) as t`, [fagmiljo])).rows[0]!.t
const grunnlagsfeil = (person: Person, fagmiljo: string) => p.feilkode(person, 'select public.personal_grunnlag($1)', [fagmiljo])
const stillingId = async (navn: string) => (await p.db.query<{ id: string }>('select id from public.stillinger where navn = $1', [navn])).rows[0]!.id

beforeAll(async () => {
  p = await byggPersonaldatabase()
  A = p.galleri.fagmiljo.A
  B = p.galleri.fagmiljo.B
  await kjor()
}, 120_000)

afterAll(async () => {
  await p.db.close()
})

describe('trinn A i OUS Klinisk farmakologi (B21)', () => {
  it('fører inn domenets pilotoppsett med fast bemanning, ikke en egen kopi', () => {
    const tekst = SQL.match(/\$pilot\$([\s\S]*?)\$pilot\$/)![1]!
    // Som domenet var da: fraværsperiodene kom i en senere versjon (`*_personal_fravaersperioder.sql`, #843).
    // Møte kom også senere (`*_personal_mote_vaktvalg.sql`, #878), og skjermingen fra vaktforespørsler (#1242).
    expect(JSON.parse(tekst)).toEqual({ ...utenPerioder(utenB24(utenSkjerming(PILOT))), statuses: utenMote(utenPerioder(utenB24(utenSkjerming(PILOT))).statuses), fixedStaffing: true })
  })

  it('setter bare dette fagmiljøet på utprøving, med en godkjenning for akkurat det', async () => {
    expect(await tilstand(A)).toBe('utprøving')
    expect(await tilstand(B)).toBe('av')
    expect(await tilstand(p.S)).toBe('utprøving')
    const { rows } = await p.db.query<{ fagmiljo_id: string }>(`select fagmiljo_id from public.funksjonsgodkjenninger where funksjon = 'personal'`)
    expect(rows.map((r) => r.fagmiljo_id)).toEqual([A])
  })

  it('gir oppsettet versjon 1 med rollevektene på stillingene LIS og Overlege', async () => {
    const g = await grunnlag(p, 'systemarkitekt', A)
    expect(g.regelsett).toHaveLength(1)
    const [regler] = g.regelsett
    expect(regler!.version).toBe(1)
    expect(regler!.fixedStaffing).toBe(true)
    const [lis, overlege] = [await stillingId('LIS'), await stillingId('Overlege')]
    expect((regler!.staffing as { statusId: string; categoryWeights: Record<string, number> }[]).map((b) => [b.statusId, b.categoryWeights])).toEqual([
      ['vakt1', { [lis]: 2, [overlege]: 1 }],
      ['vakt2', { [lis]: 1, [overlege]: 2 }],
    ])
    expect(g.enhet).toMatchObject({ timeZone: 'Europe/Oslo', workYearStartMonth: 1, hideWeekendsByDefault: false })
  })

  it('starter fra blanke ark: bare de aktive medlemmene, ingen syntetiske og ingen registreringer', async () => {
    const g = await grunnlag(p, 'systemarkitekt', A)
    const medlemmer = await p.db.query<{ bruker_id: string }>(`select bruker_id from public.medlemskap where fagmiljo_id = $1 and status = 'aktiv'`, [A])
    const knyttet = await p.db.query<{ bruker_id: string }>('select bruker_id from personal.medarbeidere where fagmiljo_id = $1', [A])
    expect(knyttet.rows.map((r) => r.bruker_id).sort()).toEqual(medlemmer.rows.map((r) => r.bruker_id).sort())
    expect(g.medarbeidere.some((m) => m.syntetisk)).toBe(false)
    expect(g.medarbeidere.map((m) => m.navn)).not.toContain('Maja Holte')
    expect((await p.db.query('select 1 from personal.oppforinger where fagmiljo_id = $1', [A])).rows).toEqual([])
  })

  it('gir bare systemarkitekter med eget medlemskap kalenderen, med rollen der (K-SKJ-1, K-SKJ-3)', async () => {
    expect((await grunnlag(p, 'systemarkitekt', A)).rolle).toBe('reader')
    for (const person of ['vanligA', 'adminA', 'dobbeltAB', 'redaktorFortolkningA', 'arkitektB', 'avsluttetA'] as const) {
      expect(await grunnlagsfeil(person, A), person).toBe('P0002')
    }
    const funksjoner = (person: Person) => p.kall<{ funksjon: string; fagmiljo: string }[]>(person, 'select public.mine_funksjoner()')
    expect(await funksjoner('systemarkitekt')).toContainEqual({ funksjon: 'personal', fagmiljo: A })
    for (const person of ['vanligA', 'adminA', 'dobbeltAB'] as const) expect(await funksjoner(person), person).toEqual([])
    expect(await funksjoner('arkitektB')).not.toContainEqual({ funksjon: 'personal', fagmiljo: A })
  })

  it('lar de ansatte endre sin egen stilling som før, uten spor av kalenderen (B14, K-SKJ-2)', async () => {
    const svar = await p.prov('vanligA', 'select public.sett_stilling($1, $2)', [p.id('vanligA'), await stillingId('LIS')])
    expect(svar).not.toHaveProperty('feil')
  })

  it('tåler å kjøres på nytt uten å endre noe, og endrer ikke en bryter som ikke står av', async () => {
    const for_ = await p.db.query('select versjon, regler from personal.oppsett where fagmiljo_id = $1 order by versjon', [A])
    await kjor()
    expect((await p.db.query('select versjon, regler from personal.oppsett where fagmiljo_id = $1 order by versjon', [A])).rows).toEqual(for_.rows)
    expect((await p.db.query(`select 1 from public.funksjonsgodkjenninger where funksjon = 'personal'`)).rows).toHaveLength(1)

    // Trinn B (på) settes i appen; en ny kjøring setter den ikke tilbake.
    const sett = (t: string) => p.kall('systemarkitekt', `select public.sett_funksjonsbryter('personal', $1, $2, 'Test av piloten')`, [A, t])
    await sett('på')
    await kjor()
    expect(await tilstand(A)).toBe('på')
    await sett('utprøving')
  })

  it('beholder alt når funksjonen slås av, og gir det tilbake når den slås på igjen', async () => {
    const sett = (t: string) => p.kall('systemarkitekt', `select public.sett_funksjonsbryter('personal', $1, $2, 'Test av piloten')`, [A, t])
    const antall = async () => (await p.db.query('select 1 from personal.medarbeidere where fagmiljo_id = $1', [A])).rows.length
    const for_ = await antall()
    await sett('av')
    expect(await grunnlagsfeil('systemarkitekt', A)).toBe('P0002')
    expect(await antall()).toBe(for_)
    expect((await p.db.query('select 1 from personal.oppsett where fagmiljo_id = $1', [A])).rows).toHaveLength(1)
    await sett('utprøving')
    expect((await grunnlag(p, 'systemarkitekt', A)).medarbeidere).toHaveLength(for_)
  })
})
