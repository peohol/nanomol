/**
 * Kopiene testene får av en ferdig oppsatt database (`hjelp/testkopier.ts`):
 * en kopi brukes bare om igjen når forrige test lot den stå akkurat slik den
 * var, så hver test møter samme database som om den hadde fått sin egen.
 */
import type { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { feilFra, nyDatabase, som } from './hjelp/testdatabase'
import { testkopier, type Testkopier } from './hjelp/testkopier'

let basis: PGlite
let kopier: Testkopier

beforeAll(async () => {
  basis = await nyDatabase()
  await basis.exec(`create table public.kopiprove (id int primary key, tekst text); insert into public.kopiprove values (1, 'grunnlag');
    create sequence public.kopiprove_nr;`)
  kopier = testkopier(() => basis)
}, 120_000)

afterAll(async () => {
  await kopier.lukk()
  await basis.close()
})

const rader = async (db: PGlite) => (await db.query<{ id: number }>('select id from public.kopiprove order by id')).rows.map((r) => r.id)
const innstilling = async (db: PGlite, navn: string) =>
  (await db.query<{ v: string | null }>('select current_setting($1, true) as v', [navn])).rows[0]!.v

describe('en kopi som står urørt, brukes om igjen', () => {
  it('etter en test som ikke brukte databasen, og etter en som bare leste', async () => {
    const forste = await kopier.neste()
    expect(await kopier.neste()).toBe(forste)
    expect(await rader(forste)).toEqual([1])
    await som(forste, null, (tx) => tx.query('select count(*) from public.kopiprove'))
    await feilFra(() => forste.query('select 1 / 0'))
    expect(await kopier.neste()).toBe(forste)
    expect(forste.closed).toBe(false)
  })

  it('med økten nullstilt: innstillinger, forberedte setninger og rådgivende låser', async () => {
    const db = await kopier.neste()
    await db.exec(`select set_config('kopiprove.verdi', 'x', false); set application_name = 'forrige test'; select pg_advisory_lock(42)`)
    const neste = await kopier.neste()
    expect(neste).toBe(db)
    expect(await innstilling(neste, 'kopiprove.verdi')).toBeFalsy()
    expect(await innstilling(neste, 'application_name')).toBe('')
    expect((await neste.query(`select 1 from pg_locks where locktype = 'advisory'`)).rows).toEqual([])
  })

  it('og har de samme øktinnstillingene som grunnlaget, også etter nullstillingen', async () => {
    expect(await innstilling(basis, 'extra_float_digits')).toBe('0')
    const db = await kopier.neste()
    expect(await innstilling(db, 'extra_float_digits')).toBe('0')
    await db.exec('set extra_float_digits = 3')
    expect(await innstilling(await kopier.neste(), 'extra_float_digits')).toBe('0')
  })
})

describe('en kopi som er endret, byttes ut', () => {
  const skriving: [string, (db: PGlite) => Promise<unknown>][] = [
    ['en ny rad', (db) => db.exec(`insert into public.kopiprove values (2, 'ny')`)],
    ['en endret rad', (db) => db.exec(`update public.kopiprove set tekst = 'endret' where id = 1`)],
    ['en slettet rad', (db) => db.exec('delete from public.kopiprove')],
    [
      'en skriving som ble rullet tilbake',
      (db) =>
        db.transaction(async (tx) => {
          await tx.exec(`insert into public.kopiprove values (3, 'rullet tilbake')`)
          await tx.rollback()
        }),
    ],
    ['en skriving som feilet', (db) => feilFra(() => db.exec(`insert into public.kopiprove values (4, 'a'); insert into public.kopiprove values (4, 'b')`))],
    ['et nytt nummer fra en sekvens', (db) => db.query(`select nextval('public.kopiprove_nr')`)],
    ['en midlertidig tabell', (db) => db.exec('create temp table kopiprove_midlertidig (a int)')],
    ['en låst rad', (db) => db.query('select * from public.kopiprove for update')],
    ['en ny tabell', (db) => db.exec('create table public.kopiprove_ny (a int)')],
    ['en transaksjon som står åpen', (db) => db.exec('begin; select 1')],
    ['en lukket database', (db) => db.close()],
  ]

  it.each(skriving)('etter %s', async (_navn, skriv) => {
    const db = await kopier.neste()
    const for_ = { ...kopier.antall }
    await skriv(db)
    const neste = await kopier.neste()
    expect(neste).not.toBe(db)
    expect(db.closed).toBe(true)
    expect(kopier.antall).toEqual({ kopiert: for_.kopiert + 1, gjenbrukt: for_.gjenbrukt })
    // Den nye kopien er grunnlaget, uten sporene etter forrige test.
    expect(await rader(neste)).toEqual([1])
    expect((await neste.query<{ t: string }>('select tekst as t from public.kopiprove')).rows[0]!.t).toBe('grunnlag')
    expect((await neste.query<{ n: boolean }>(`select is_called as n from public.kopiprove_nr`)).rows[0]!.n).toBe(false)
    expect((await neste.query(`select 1 from pg_class where relname in ('kopiprove_ny', 'kopiprove_midlertidig')`)).rows).toEqual([])
  })

  it('og grunnlaget selv endres aldri', async () => {
    const db = await kopier.neste()
    await db.exec(`insert into public.kopiprove values (9, 'i kopien')`)
    expect(await rader(basis)).toEqual([1])
  })
})
