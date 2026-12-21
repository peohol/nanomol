/** Driftsfilene i `intern.driftsfiler` (`src/drift/driftslager.ts`), mot en Postgres i minnet. */
import { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { lesDriftsfil, skrivDriftsfil } from '../drift/driftslager'

const MIGRASJON = new URL('../../supabase/migrations/20261221093917_driftsfiler.sql', import.meta.url)
let db: PGlite
const sporringer: { query: string; read_only: boolean }[] = []

beforeAll(async () => {
  const { readFileSync } = await import('node:fs')
  db = new PGlite()
  await db.exec(`create schema intern; create role anon; create role authenticated; create role service_role;`)
  await db.exec(readFileSync(MIGRASJON, 'utf8'))
  process.env.SUPABASE_ACCESS_TOKEN = 'test'
  // Management API-ets spørring, kjørt mot databasen i minnet.
  vi.stubGlobal('fetch', async (_url: string, init: RequestInit) => {
    const kropp = JSON.parse(String(init.body)) as { query: string; read_only: boolean }
    sporringer.push(kropp)
    try {
      if (kropp.read_only && !/^\s*select\b/i.test(kropp.query)) throw new Error('skrivebeskyttet')
      return new Response(JSON.stringify((await db.query(kropp.query)).rows), { status: 201 })
    } catch (feil) {
      return new Response(JSON.stringify({ message: (feil as Error).message }), { status: 400 })
    }
  })
})
afterAll(() => vi.unstubAllGlobals())
beforeEach(async () => {
  sporringer.length = 0
  await db.exec('truncate intern.driftsfiler')
})

describe('driftsfilene', () => {
  it('leser med den skrivebeskyttede spørringen og gir null for en fil som ikke finnes', async () => {
    expect(await lesDriftsfil('ingen.gz')).toBeNull()
    expect(sporringer.map((s) => s.read_only)).toEqual([true])
  })

  it('lager, leser og erstatter en fil byte for byte', async () => {
    const forste = Buffer.from([0, 1, 2, 255, 10, 13])
    await skrivDriftsfil('maling.gz', forste, false)
    expect(await lesDriftsfil('maling.gz')).toEqual(forste)
    const andre = Buffer.from('ny historikk\n')
    await skrivDriftsfil('maling.gz', andre, true)
    expect(await lesDriftsfil('maling.gz')).toEqual(andre)
    expect(sporringer.filter((s) => !s.read_only)).toHaveLength(2)
  })

  it('overskriver aldri en fil den ikke har lest, og godtar bare enkle navn', async () => {
    await skrivDriftsfil('maling.gz', Buffer.from('lagret'), false)
    await expect(skrivDriftsfil('maling.gz', Buffer.from('tom'), false)).rejects.toThrow(/svarte 400/)
    expect((await lesDriftsfil('maling.gz'))?.toString()).toBe('lagret')
    await expect(lesDriftsfil("x'; drop table intern.driftsfiler; --")).rejects.toThrow(/Ugyldig navn/)
    await expect(skrivDriftsfil('../x', Buffer.from(''), true)).rejects.toThrow(/Ugyldig navn/)
  })

  it('er stengt for appens roller og tjenesterollen', async () => {
    for (const rolle of ['anon', 'authenticated', 'service_role']) {
      const { rows } = await db.query<{ har: boolean }>(`select has_table_privilege($1, 'intern.driftsfiler', 'SELECT') har`, [rolle])
      expect(rows[0]?.har, rolle).toBe(false)
    }
  })
})
