/**
 * Trinn B av piloten i OUS Klinisk farmakologi (#690, docs/personal-pilot.md
 * §2.4): migrasjonen `*_personal_pilot_trinn_b.sql`, kjørt mot testdatabasen
 * der fagmiljø A er `ous-klinisk-farmakologi` (persongalleriet), etter
 * migrasjonene for trinn A. Alle tre kjøres bare i produksjonen ellers
 * (`BARE_I_PRODUKSJON`).
 *
 * Prøver at de tre personalfunksjonene går fra `utprøving` til `på` i akkurat
 * dette fagmiljøet, i rekkefølgen §2.4 krever og med begrunnelsen i
 * tilgangsloggen; at kalenderdataene fra piloten står urørt; at alle aktive
 * medlemmer nå har funksjonene med sin egen rolle, mens tilgangsreglene ellers
 * er de samme (andre fagmiljøer, den som har sluttet, kollegenes innsyn); og
 * at den aldri slår på noe som er slått av, tåler å kjøres på nytt og kan
 * reverseres med bryteren uten at noe går tapt.
 *
 * Alle personene er syntetiske (K-SKJ-9).
 */
import { STATUS_IDS as S_ID } from '@delt/personal/catalog'
import { addDays } from '@delt/personal/dates'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { Person } from '../hjelp/persongalleri'
import { byggPersonaldatabase, migrasjon, type Personaldatabase } from './database'

let p: Personaldatabase
let A: string
let B: string
let iDag: string

const FUNKSJONER = ['personal', 'personal-gjentakelser', 'personal-aktiviteter'] as const
const GRUNN = 'Trinn B, Peders ja 7.12.2026'
const kjor = () => p.somServer((tx) => tx.exec(migrasjon('personal_pilot_trinn_b')))
const tilstand = async (funksjon: string, fagmiljo: string) =>
  (await p.db.query<{ t: string }>(`select intern.funksjonstilstand($1, $2) as t`, [funksjon, fagmiljo])).rows[0]!.t
const tilstander = async (fagmiljo: string) => Promise.all(FUNKSJONER.map((f) => tilstand(f, fagmiljo)))
const sett = (funksjon: string, t: string) =>
  p.kall('systemarkitekt', `select public.sett_funksjonsbryter($1, $2, $3, 'Test av trinn B')`, [funksjon, A, t])
const funksjoner = async (person: Person) =>
  (await p.kall<{ funksjon: string; fagmiljo: string }[]>(person, 'select public.mine_funksjoner()')).filter((f) => f.fagmiljo === A).map((f) => f.funksjon).sort()
const loggen = async () =>
  (
    await p.db.query<{ funksjon: string; tilstand: string; grunn: string; aktor: string | null }>(
      `select etter ->> 'funksjon' as funksjon, etter ->> 'tilstand' as tilstand, grunn, aktor
       from public.tilgangslogg where handling = 'funksjonsbrytere.update' and fagmiljo_id = $1 and grunn = $2 order by id`,
      [A, GRUNN],
    )
  ).rows

/** Alt piloten har lagret i fagmiljøet: bryterne står utenfor, alt annet skal stå urørt. */
const piloten = async () =>
  (
    await p.db.query<{ t: unknown }>(
      `select jsonb_build_object(
         'godkjenninger', (select jsonb_agg(jsonb_build_object('f', funksjon, 'm', fagmiljo_id, 'g', grunnlag) order by funksjon, fagmiljo_id) from public.funksjonsgodkjenninger),
         'oppsett', (select jsonb_agg(jsonb_build_object('versjon', versjon, 'regler', regler) order by versjon) from personal.oppsett where fagmiljo_id = $1),
         'medarbeidere', (select jsonb_agg(to_jsonb(m) order by m.id) from personal.medarbeidere m where m.fagmiljo_id = $1),
         'perioder', (select jsonb_agg(to_jsonb(x) order by x.id) from personal.medarbeiderperioder x join personal.medarbeidere m on m.id = x.medarbeider_id where m.fagmiljo_id = $1),
         'oppforinger', (select coalesce(jsonb_agg(to_jsonb(o) order by o.medarbeider_id, o.dato), '[]') from personal.oppforinger o where o.fagmiljo_id = $1),
         'statusserier', (select coalesce(jsonb_agg(to_jsonb(s) order by s.id), '[]') from personal.statusserier s where s.fagmiljo_id = $1),
         'aktivitetsserier', (select coalesce(jsonb_agg(to_jsonb(s) order by s.id), '[]') from personal.aktivitetsserier s where s.fagmiljo_id = $1),
         'andre', (select jsonb_agg(jsonb_build_object('f', funksjon, 'm', fagmiljo_id, 't', tilstand) order by funksjon, fagmiljo_id) from public.funksjonsbrytere where fagmiljo_id <> $1)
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
const medarbeider = async (person: Person) =>
  (await p.db.query<{ id: string }>('select id from personal.medarbeidere where fagmiljo_id = $1 and bruker_id = $2', [A, p.id(person)])).rows[0]!.id
const gjentakelse = (start: string) =>
  JSON.stringify([{ fra: start, anker: start, status: S_ID.homeOffice, regel: { frekvens: 'uke', intervall: 1, ukedager: [2], fridager: true, slutt: { type: 'antall', antall: 3 } } }])

/** Lesingene for hver av de tre funksjonene, med gyldige argumenter for fagmiljøet. */
const lesinger = (fagmiljo: string) => [
  ['select public.personal_grunnlag($1)', [fagmiljo]],
  ['select public.personal_statusserier($1)', [fagmiljo]],
  ['select public.personal_aktiviteter($1, $2, $3)', [fagmiljo, iDag, addDays(iDag, 60)]],
] as const

beforeAll(async () => {
  p = await byggPersonaldatabase()
  A = p.galleri.fagmiljo.A
  B = p.galleri.fagmiljo.B
  // Uten piloten (trinn A) slås ingenting på.
  await kjor()
  expect(await tilstander(A)).toEqual(['av', 'av', 'av'])
  await p.somServer((tx) => tx.exec(migrasjon('personal_pilot_klinisk_farmakologi')))
  await p.somServer((tx) => tx.exec(migrasjon('personal_pilot_aktiviteter')))
  expect(await tilstander(A)).toEqual(['utprøving', 'utprøving', 'utprøving'])
  iDag = (await p.kall<{ i_dag: string }>('systemarkitekt', 'select public.personal_grunnlag($1)', [A])).i_dag
  // Det systemarkitekten registrerer i piloten.
  await p.kall('systemarkitekt', 'select public.personal_opprett_aktivitet($1, $2)', [A, JSON.stringify(aktivitet('Fagmøte'))])
  await p.kall('systemarkitekt', 'select public.personal_lagre_statusserie($1, $2, $3, null, null)', [A, await medarbeider('systemarkitekt'), gjentakelse(addDays(iDag, 1))])
}, 120_000)

afterAll(async () => {
  await p.db.close()
})

describe('trinn B i OUS Klinisk farmakologi (#690)', () => {
  it('lar vanlige medlemmer stå uten funksjonene under piloten', async () => {
    for (const person of ['vanligA', 'adminA', 'dobbeltAB'] as const) {
      expect(await funksjoner(person), person).toEqual([])
      for (const [sql, args] of lesinger(A)) expect(await p.feilkode(person, sql, [...args]), `${person}: ${sql}`).toBe('P0002')
    }
  })

  it('setter de tre funksjonene på i rekkefølge, med begrunnelsen i loggen, og lar alt annet stå', async () => {
    const for_ = await piloten()
    await kjor()
    expect(await tilstander(A)).toEqual(['på', 'på', 'på'])
    expect(await tilstander(B)).toEqual(['av', 'av', 'av'])
    expect(await tilstander(p.S)).toEqual(['utprøving', 'utprøving', 'utprøving'])
    expect(await loggen()).toEqual(FUNKSJONER.map((funksjon) => ({ funksjon, tilstand: 'på', grunn: GRUNN, aktor: null })))
    expect(await piloten()).toEqual(for_)
  })

  it('gir alle aktive medlemmer funksjonene med sin egen rolle, og ser de felles aktivitetene', async () => {
    const roller = { vanligA: 'reader', dobbeltAB: 'reader', adminA: 'localAdmin', systemarkitekt: 'reader' } as const
    for (const [person, rolle] of Object.entries(roller) as [Person, string][]) {
      expect(await funksjoner(person), person).toEqual([...FUNKSJONER].sort())
      expect((await p.kall<{ rolle: string }>(person, 'select public.personal_grunnlag($1)', [A])).rolle, person).toBe(rolle)
      const fagmote = (await p.kall<{ tittel: string }[]>(person, 'select public.personal_aktiviteter($1, $2, $3)', [A, iDag, addDays(iDag, 60)])).filter(
        (f) => f.tittel === 'Fagmøte',
      )
      expect(fagmote, person).toHaveLength(4)
    }
    // En kollega registrerer sin egen gjentakelse, men kan ikke administrere andres aktiviteter.
    await p.kall('vanligA', 'select public.personal_lagre_statusserie($1, $2, $3, null, null)', [A, await medarbeider('vanligA'), gjentakelse(addDays(iDag, 2))])
    const adm = await p.kall<{ kan: { administrere_alle: boolean } }>('vanligA', 'select public.personal_aktivitetsserier($1, $2, $3)', [A, iDag, addDays(iDag, 60)])
    expect(adm.kan.administrere_alle).toBe(false)
    expect(await p.feilkode('vanligA', 'select public.personal_lagre_statusserie($1, $2, $3, null, null)', [A, await medarbeider('adminA'), gjentakelse(addDays(iDag, 3))])).not.toBeNull()
  })

  it('holder tilgangsreglene: ingen tilgang fra andre fagmiljøer, for den som har sluttet eller uten medlemskap', async () => {
    for (const person of ['avsluttetA', 'arkitektB', 'adminB', 'vanligB'] as const) {
      expect(await funksjoner(person), person).toEqual([])
      for (const [sql, args] of lesinger(A)) expect(await p.feilkode(person, sql, [...args]), `${person}: ${sql}`).toBe('P0002')
    }
    for (const [sql, args] of lesinger(A)) expect(await p.feilkode('utenMedlemskap', sql, [...args]), sql).toBe('42501')
    // Det andre fagmiljøet har fortsatt ingen av dem.
    for (const person of ['vanligB', 'dobbeltAB'] as const) {
      for (const [sql, args] of lesinger(B)) expect(await p.feilkode(person, sql, [...args]), `${person}: ${sql}`).toBe('P0002')
    }
  })

  it('tåler å kjøres på nytt uten å endre eller logge noe', async () => {
    const for_ = { piloten: await piloten(), loggen: await loggen(), tilstander: await tilstander(A) }
    await kjor()
    expect({ piloten: await piloten(), loggen: await loggen(), tilstander: await tilstander(A) }).toEqual(for_)
  })

  it('reverseres med bryteren uten at noe går tapt, og slår aldri på noe som er slått av', async () => {
    const for_ = await piloten()
    for (const f of [...FUNKSJONER].reverse()) await sett(f, 'utprøving')
    expect(await funksjoner('vanligA')).toEqual([])
    expect(await piloten()).toEqual(for_)

    // En funksjon som er slått av, står av; de andre går videre.
    await sett('personal-gjentakelser', 'av')
    await kjor()
    expect(await tilstander(A)).toEqual(['på', 'av', 'på'])
    await sett('personal-aktiviteter', 'utprøving')
    await sett('personal', 'utprøving')

    // Er kalenderen slått av, slås ingenting på.
    await sett('personal-aktiviteter', 'av')
    await sett('personal', 'av')
    await kjor()
    expect(await tilstander(A)).toEqual(['av', 'av', 'av'])
    // Og står kalenderen bare på utprøving med de andre av, blir bare kalenderen satt på.
    await sett('personal', 'utprøving')
    await kjor()
    expect(await tilstander(A)).toEqual(['på', 'av', 'av'])
    expect(await piloten()).toEqual(for_)
  })
})
