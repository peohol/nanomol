/**
 * Gjentakelsene og de felles aktivitetene i trinn A av piloten i OUS Klinisk
 * farmakologi (#690, #701, docs/personal-pilot.md §1.11 og §2.3): migrasjonen
 * `*_personal_pilot_aktiviteter.sql`, kjørt mot testdatabasen der fagmiljø A
 * er `ous-klinisk-farmakologi` (persongalleriet), etter migrasjonen for trinn A.
 * Begge kjøres bare i produksjonen ellers (`BARE_I_PRODUKSJON`).
 *
 * Skjermingen prøves på serveren: bare systemarkitekter med eget aktivt
 * medlemskap når funksjonene, med sin lokale rolle; de andre i fagmiljøet, de
 * andre fagmiljøene og en som har sluttet, får «Finnes ikke» (P0002) fra hver
 * funksjon. Og at alt står når funksjonene slås av og på igjen.
 *
 * Alle personene er syntetiske (K-SKJ-9).
 */
import { STATUS_IDS as S_ID } from '@delt/personal/catalog'
import { addDays } from '@delt/personal/dates'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { gjorTilSystemarkitekt, opprettMedlem, type Person } from '../hjelp/persongalleri'
import { opprettBruker } from '../hjelp/testdatabase'
import { byggPersonaldatabase, migrasjon, type Personaldatabase } from './database'

let p: Personaldatabase
let A: string
let B: string
let iDag: string
/** Medarbeideren til systemarkitekten i A. */
let meg: string

const FUNKSJONER = ['personal-gjentakelser', 'personal-aktiviteter'] as const
const SQL = migrasjon('personal_pilot_aktiviteter')
const kjor = () => p.somServer((tx) => tx.exec(SQL))
const tilstand = async (funksjon: string, fagmiljo: string) =>
  (await p.db.query<{ t: string }>(`select intern.funksjonstilstand($1, $2) as t`, [funksjon, fagmiljo])).rows[0]!.t
const tilstander = async (fagmiljo: string) => Promise.all(FUNKSJONER.map((f) => tilstand(f, fagmiljo)))
const sett = (funksjon: string, t: string) =>
  p.kall('systemarkitekt', `select public.sett_funksjonsbryter($1, $2, $3, 'Test av piloten')`, [funksjon, A, t])

/** Det som skal stå urørt: kalenderens bryter, godkjenning, oppsett, medarbeidere og registreringer. */
const kalendertilstand = async () =>
  (
    await p.db.query<{ t: unknown }>(
      `select jsonb_build_object(
         'bryter', (select tilstand from public.funksjonsbrytere where funksjon = 'personal' and fagmiljo_id = $1),
         'godkjenning', (select count(*) from public.funksjonsgodkjenninger where funksjon = 'personal'),
         'oppsett', (select jsonb_agg(jsonb_build_object('versjon', versjon, 'regler', regler) order by versjon) from personal.oppsett where fagmiljo_id = $1),
         'medarbeidere', (select jsonb_agg(id order by id) from personal.medarbeidere where fagmiljo_id = $1),
         'oppforinger', (select coalesce(jsonb_agg(jsonb_build_object('m', medarbeider_id, 'd', dato, 's', status_id) order by medarbeider_id, dato), '[]') from personal.oppforinger where fagmiljo_id = $1)
       ) as t`,
      [A],
    )
  ).rows[0]!.t

const aktivitet = (tittel: string) => ({
  kategori: 'mote',
  tittel,
  beskrivelse: null,
  start: addDays(iDag, 2),
  dager: 1,
  fra: 9 * 60,
  til: 10 * 60,
  regel: { frekvens: 'uke', intervall: 1, ukedager: [1, 3], fridager: true, slutt: { type: 'antall', antall: 4 } },
  malgruppe: { type: 'alle' },
})
const gjentakelse = (start: string) =>
  JSON.stringify([{ fra: start, anker: start, status: S_ID.homeOffice, regel: { frekvens: 'uke', intervall: 1, ukedager: [2], fridager: true, slutt: { type: 'antall', antall: 3 } } }])

/** Hver lesing og kommando for de nye funksjonene, med gyldige argumenter for fagmiljøet. */
const kall = (fagmiljo: string) => [
  ['select public.personal_aktiviteter($1, $2, $3)', [fagmiljo, iDag, addDays(iDag, 60)]],
  ['select public.personal_aktivitetsserier($1, $2, $3)', [fagmiljo, iDag, addDays(iDag, 60)]],
  ['select public.personal_opprett_aktivitet($1, $2)', [fagmiljo, JSON.stringify(aktivitet('Avvist'))]],
  ['select public.personal_statusserier($1)', [fagmiljo]],
  ['select public.personal_seriedekning($1)', [fagmiljo]],
] as const
const klokker = (person: Person) =>
  p.kall<{ slag: string; fagmiljo_id: string }[] | null>(person, `select jsonb_agg(jsonb_build_object('slag', slag, 'fagmiljo_id', fagmiljo_id)) from public.personal_klokker`)
const funksjoner = (person: Person) => p.kall<{ funksjon: string; fagmiljo: string }[]>(person, 'select public.mine_funksjoner()')
const mine = () => p.kall<{ tittel: string; dato: string }[]>('systemarkitekt', 'select public.personal_aktiviteter($1, $2, $3)', [A, iDag, addDays(iDag, 60)])
const antall = async (tabell: string) => (await p.db.query<{ n: number }>(`select count(*)::int as n from personal.${tabell}`)).rows[0]!.n

beforeAll(async () => {
  p = await byggPersonaldatabase()
  A = p.galleri.fagmiljo.A
  B = p.galleri.fagmiljo.B
  // Uten kalenderen i trinn A slås ingenting på.
  await kjor()
  expect(await tilstander(A)).toEqual(['av', 'av'])
  expect((await p.db.query(`select 1 from public.funksjonsgodkjenninger where funksjon like 'personal-%'`)).rows).toEqual([])
  await p.somServer((tx) => tx.exec(migrasjon('personal_pilot_klinisk_farmakologi')))
  iDag = (await p.kall<{ i_dag: string }>('systemarkitekt', 'select public.personal_grunnlag($1)', [A])).i_dag
  meg = (await p.db.query<{ id: string }>('select id from personal.medarbeidere where fagmiljo_id = $1 and bruker_id = $2', [A, p.id('systemarkitekt')])).rows[0]!.id
}, 120_000)

afterAll(async () => {
  await p.db.close()
})

describe('gjentakelsene og aktivitetene i trinn A (#690, #701)', () => {
  it('setter begge på utprøving bare i dette fagmiljøet, med en godkjenning for akkurat det, og lar kalenderen stå', async () => {
    const for_ = await kalendertilstand()
    await kjor()
    expect(await tilstander(A)).toEqual(['utprøving', 'utprøving'])
    expect(await tilstander(B)).toEqual(['av', 'av'])
    expect(await tilstander(p.S)).toEqual(['utprøving', 'utprøving'])
    for (const f of FUNKSJONER) {
      const { rows } = await p.db.query<{ fagmiljo_id: string }>('select fagmiljo_id from public.funksjonsgodkjenninger where funksjon = $1', [f])
      expect(rows.map((r) => r.fagmiljo_id), f).toEqual([A])
    }
    expect(await kalendertilstand()).toEqual(for_)
    // Ingenting fra Sandkasse: ingen aktiviteter, serier eller kategorier.
    for (const t of ['aktivitetsserier', 'aktivitetskategorier', 'statusserier']) {
      expect((await p.db.query(`select 1 from personal.${t} where fagmiljo_id = $1`, [A])).rows, t).toEqual([])
    }
  })

  it('gir systemarkitekten med eget medlemskap begge funksjonene, med rollen der', async () => {
    expect(await funksjoner('systemarkitekt')).toEqual(expect.arrayContaining(FUNKSJONER.map((funksjon) => ({ funksjon, fagmiljo: A }))))
    const s = (await p.kall<{ serier: { id: string; eier: { id: string } | null }[] }>('systemarkitekt', 'select public.personal_opprett_aktivitet($1, $2)', [A, JSON.stringify(aktivitet('Fagmøte'))])).serier[0]!
    expect(s.eier?.id).toBe(p.id('systemarkitekt'))
    expect((await mine()).filter((f) => f.tittel === 'Fagmøte')).toHaveLength(4)
    // Kategoriene legges inn første gang, fra standardlisten.
    expect((await p.db.query('select nokkel from personal.aktivitetskategorier where fagmiljo_id = $1 order by rekkefolge', [A])).rows.map((r) => (r as { nokkel: string }).nokkel)).toEqual([
      'mote',
      'sosialt',
      'paaminnelse',
      'informasjon',
    ])
    await p.kall('systemarkitekt', 'select public.personal_lagre_statusserie($1, $2, $3, null, null)', [A, meg, gjentakelse(addDays(iDag, 1))])
    expect(await p.kall<{ medarbeider: string }[]>('systemarkitekt', 'select public.personal_statusserier($1)', [A])).toEqual([expect.objectContaining({ medarbeider: meg })])
    // Rollen er kollega: ingen administrasjon av andres aktiviteter og ingen overføring.
    const adm = await p.kall<{ kan: { administrere_alle: boolean; overfore: boolean } }>('systemarkitekt', 'select public.personal_aktivitetsserier($1, $2, $3)', [A, iDag, addDays(iDag, 60)])
    expect(adm.kan).toEqual({ administrere_alle: false, overfore: false })
  })

  it('gir de andre i fagmiljøet, andre fagmiljøer og den som har sluttet «Finnes ikke» fra hver funksjon (K-SKJ-1, K-SKJ-2)', async () => {
    for (const person of ['vanligA', 'adminA', 'dobbeltAB', 'redaktorFortolkningA', 'avsluttetA', 'arkitektB'] as const) {
      for (const [sql, args] of kall(A)) expect(await p.feilkode(person, sql, [...args]), `${person}: ${sql}`).toBe('P0002')
      expect(await p.feilkode(person, 'select public.personal_lagre_statusserie($1, $2, $3, null, null)', [A, meg, gjentakelse(addDays(iDag, 3))]), person).toBe('P0002')
      expect((await funksjoner(person)).filter((f) => f.fagmiljo === A), person).toEqual([])
      expect(((await klokker(person)) ?? []).filter((k) => k.fagmiljo_id === A), person).toEqual([])
    }
    // Uten noe medlemskap stoppes kallet før funksjonene (42501).
    for (const [sql, args] of kall(A)) expect(await p.feilkode('utenMedlemskap', sql, [...args]), sql).toBe('42501')
    // Det andre fagmiljøet har ingen av dem, heller ikke for systemarkitekten som er lokal administrator der.
    for (const person of ['arkitektB', 'adminB'] as const) {
      for (const [sql, args] of kall(B)) expect(await p.feilkode(person, sql, [...args]), `${person}: ${sql}`).toBe('P0002')
    }
    // Systemarkitekten får dørklokken for aktivitetene og seriene i A.
    expect((await klokker('systemarkitekt')) ?? []).toEqual(expect.arrayContaining([{ slag: 'aktiviteter', fagmiljo_id: A }]))
  })

  it('beholder alt når funksjonene slås av, hver for seg, og gir det tilbake når de slås på igjen', async () => {
    const for_ = { kalender: await kalendertilstand(), serier: await antall('aktivitetsserier'), statusserier: await antall('statusserier'), mine: await mine() }
    await sett('personal-aktiviteter', 'av')
    expect(await p.feilkode('systemarkitekt', 'select public.personal_aktiviteter($1, $2, $3)', [A, iDag, addDays(iDag, 60)])).toBe('P0002')
    // Gjentakelsene står uten aktivitetene, og kalenderen virker.
    expect(await p.kall<unknown[]>('systemarkitekt', 'select public.personal_statusserier($1)', [A])).toHaveLength(1)
    await sett('personal-gjentakelser', 'av')
    expect(await p.feilkode('systemarkitekt', 'select public.personal_statusserier($1)', [A])).toBe('P0002')
    expect(await p.feilkode('systemarkitekt', 'select public.personal_grunnlag($1)', [A])).toBeNull()
    // Utvidelsen av seriene står stille mens funksjonen er av; ingenting slettes.
    await p.somServer((tx) => tx.query('select personal.utvid_statusserier()'))
    expect({ kalender: await kalendertilstand(), serier: await antall('aktivitetsserier'), statusserier: await antall('statusserier') }).toEqual({
      kalender: for_.kalender,
      serier: for_.serier,
      statusserier: for_.statusserier,
    })
    await sett('personal-gjentakelser', 'utprøving')
    await sett('personal-aktiviteter', 'utprøving')
    expect(await mine()).toEqual(for_.mine)
    expect(await p.kall<unknown[]>('systemarkitekt', 'select public.personal_statusserier($1)', [A])).toHaveLength(1)
  })

  it('tåler å kjøres på nytt uten å endre noe, og setter ikke tilbake en bryter som ikke står av', async () => {
    const godkjenninger = async () => (await p.db.query(`select funksjon, fagmiljo_id, grunnlag from public.funksjonsgodkjenninger order by funksjon, fagmiljo_id`)).rows
    const for_ = { kalender: await kalendertilstand(), godkjenninger: await godkjenninger() }
    await kjor()
    expect({ kalender: await kalendertilstand(), godkjenninger: await godkjenninger() }).toEqual(for_)
    // Trinn B settes i appen; en ny kjøring setter den ikke tilbake.
    await sett('personal-aktiviteter', 'på')
    await kjor()
    expect(await tilstand('personal-aktiviteter', A)).toBe('på')
    await sett('personal-aktiviteter', 'utprøving')
  })

  it('slår ingenting på når kalenderen er slått av i fagmiljøet', async () => {
    await sett('personal-gjentakelser', 'av')
    await sett('personal-aktiviteter', 'av')
    await p.kall('systemarkitekt', `select public.sett_funksjonsbryter('personal', $1, 'av', 'Test av piloten')`, [A])
    try {
      await kjor()
      expect(await tilstander(A)).toEqual(['av', 'av'])
    } finally {
      await p.kall('systemarkitekt', `select public.sett_funksjonsbryter('personal', $1, 'utprøving', 'Test av piloten')`, [A])
      await kjor()
    }
    expect(await tilstander(A)).toEqual(['utprøving', 'utprøving'])
  })

  it('lar ingenting peke på en slettet konto: serien avsluttes, aktiviteten står uten eier, og kontoen er borte fra alle personaltabellene (B9)', async () => {
    const konto = await opprettBruker(p.db, { brukernavn: 'test.pilot.slettes', fornavn: 'Sara', etternavn: 'Slettesen', rolle: 'user' })
    await opprettMedlem(p.db, konto, A, { primaer: true })
    await gjorTilSystemarkitekt(p.db, konto)
    const medarbeider = (await p.db.query<{ id: string }>('select id from personal.medarbeidere where fagmiljo_id = $1 and bruker_id = $2', [A, konto])).rows[0]!.id
    await p.kall(konto, 'select public.personal_opprett_aktivitet($1, $2)', [A, JSON.stringify(aktivitet('Saras fagmøte'))])
    await p.kall(konto, 'select public.personal_lagre_statusserie($1, $2, $3, null, null)', [A, medarbeider, gjentakelse(addDays(iDag, 1))])
    const etterIDag = async () =>
      (await p.db.query<{ n: number }>('select count(*)::int as n from personal.oppforinger where medarbeider_id = $1 and dato > $2', [medarbeider, iDag])).rows[0]!.n
    expect(await etterIDag()).toBeGreaterThan(0)

    await p.somServer((tx) => tx.query('delete from auth.users where id = $1', [konto]))

    expect(await etterIDag()).toBe(0)
    const tabeller = (await p.db.query<{ t: string }>(`select tablename as t from pg_tables where schemaname = 'personal' order by 1`)).rows.map((r) => r.t)
    expect(tabeller).toEqual(expect.arrayContaining(['aktivitetsserier', 'aktivitetslogg', 'statusserier', 'statusseriehistorikk']))
    for (const t of tabeller) {
      const { rows } = await p.db.query<{ n: number }>(`select count(*)::int as n from personal.${t} x where x::text like '%' || $1 || '%'`, [konto])
      expect(rows[0]!.n, t).toBe(0)
    }
    // Aktiviteten står for målgruppen, uten eier, og navnet er ikke lagret noe sted.
    expect((await mine()).filter((f) => f.tittel === 'Saras fagmøte')).toHaveLength(4)
    for (const t of tabeller) {
      const { rows } = await p.db.query<{ n: number }>(`select count(*)::int as n from personal.${t} x where x::text like '%Slettesen%'`)
      expect(rows[0]!.n, t).toBe(0)
    }
  })
})
