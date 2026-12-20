/**
 * Diskusjonene i Personal (#970, docs/diskusjoner.md, «Hvem som ser
 * diskusjonene»): ett felles sett med tråder per fagmiljø på siden
 * `personal:<fagmiljø>`, som bare de med personalfunksjonen i fagmiljøet ser
 * (docs/personal.md, K-SKJ-2 og K-SKJ-3).
 *
 * Sandkasse (S) har funksjonen på `utprøving` (`./personal/database.ts`):
 * `arkitektB` (lokal administrator) og `systemarkitekt` ser Personal der;
 * `vanligB` og `adminB` er vanlige medlemmer uten funksjonen.
 */
import type { PGlite } from '@electric-sql/pglite'
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'
import { feilFra, som } from './hjelp/testdatabase'
import { forventVarselparitet } from './hjelp/varselparitet'
import { byggPersonaldatabase, type Personaldatabase } from './personal/database'

const DOK = (tekst: string) => JSON.stringify({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: tekst }] }] })

type Person = 'arkitektB' | 'systemarkitekt' | 'vanligB' | 'adminB'

let p: Personaldatabase
let db: PGlite
let side: string
let traad: string
let kategori: string

const kode = async (person: Person, sql: string, parametre: unknown[] = []) => (await feilFra(() => p.kall(person, sql, parametre)))?.code ?? null

/** Alt personen ser av tråden, gjennom hver inngang appen bruker. */
async function ser(person: Person, diskusjon = traad) {
  return som(db, p.id(person), async (tx) => {
    const v = async <T>(sql: string, parametre: unknown[] = []) => Object.values((await tx.query<Record<string, T>>(sql, parametre)).rows[0]!)[0] as T
    const oversikt = await v<{ diskusjoner: unknown[]; kategorier: unknown[]; kan_moderere: boolean }>('select public.diskusjonsoversikt($1)', [side])
    const varsler = await v<{ varsler: { diskusjon: { id: string } | null }[] }>('select public.mine_varsler()')
    return {
      tabell: Number(await v('select count(*) from public.diskusjoner where id = $1', [diskusjon])),
      kategorier: Number(await v('select count(*) from public.diskusjonskategorier where side = $1', [side])),
      kommentarer: Number(await v('select count(*) from public.diskusjonskommentarer where diskusjon_id = $1', [diskusjon])),
      klokke: Number(await v('select count(*) from public.diskusjonsklokker where side = $1', [side])),
      oversikt: oversikt.diskusjoner.length,
      tekster: (await v<unknown[]>('select public.diskusjonstekster($1)', [side])).length,
      traad: (await v('select public.diskusjonstraad($1)', [diskusjon])) !== null,
      lenke: (await v(`select public.direktelenke('diskusjon', $1)`, [diskusjon])) !== null,
      apen: await v<boolean>('select public.diskusjon_er_apen($1)', [diskusjon]),
      moderere: oversikt.kan_moderere,
      varsler: varsler.varsler.filter((x) => x.diskusjon?.id === diskusjon).length,
      varseltabell: Number(await v('select count(*) from public.varsler where diskusjon_id = $1', [diskusjon])),
    }
  })
}

const bryter = (tilstand: 'av' | 'utprøving') =>
  p.kall('systemarkitekt', `select public.sett_funksjonsbryter('personal', $1, $2, 'Test av diskusjonene i Personal')`, [p.S, tilstand])

beforeAll(async () => {
  p = await byggPersonaldatabase()
  db = p.db
  side = `personal:${p.S}`
  kategori = await p.kall<string>('arkitektB', 'select public.opprett_diskusjonskategori($1, $2, $3)', [side, 'Vakter', '🗓️'])
  traad = await p.kall<string>('arkitektB', 'select public.opprett_diskusjon($1, $2, $3, $4)', [side, kategori, 'Bytte i jula', DOK('Innlegg')])
  await p.kall('systemarkitekt', 'insert into public.diskusjonskommentarer (diskusjon_id, tekst) values ($1, $2) returning id', [traad, DOK('Svar')])
}, 180_000)

afterAll(async () => {
  await db.close()
})

afterEach(() => forventVarselparitet(db))

describe('diskusjonene i Personal', () => {
  it('står i fagmiljøets rom med rekkevidden personal', async () => {
    const { rows } = await db.query<{ omfang: string; fagmiljo_id: string; gruppe_id: string | null }>(
      'select omfang, fagmiljo_id, gruppe_id from public.diskusjoner where id = $1',
      [traad],
    )
    expect(rows[0]).toEqual({ omfang: 'personal', fagmiljo_id: p.S, gruppe_id: null })
    const varsel = await db.query<{ omfang: string | null; fagmiljo_id: string }>('select omfang, fagmiljo_id from public.varsler where diskusjon_id = $1', [traad])
    expect(varsel.rows).toEqual([{ omfang: 'personal', fagmiljo_id: p.S }])
  })

  it('ses av dem som har personalfunksjonen, med varselet og dørklokken', async () => {
    const alt = { tabell: 1, kategorier: 1, kommentarer: 1, klokke: 1, oversikt: 1, tekster: 1, traad: true, lenke: true, apen: true }
    expect(await ser('arkitektB')).toEqual({ ...alt, moderere: true, varsler: 1, varseltabell: 1 })
    expect(await ser('systemarkitekt')).toMatchObject(alt)
  })

  it('finnes ikke for et medlem uten funksjonen, heller ikke med en lenke eller et direkte kall', async () => {
    const ingenting = {
      tabell: 0,
      kategorier: 0,
      kommentarer: 0,
      klokke: 0,
      oversikt: 0,
      tekster: 0,
      traad: false,
      lenke: false,
      apen: false,
      moderere: false,
      varsler: 0,
      varseltabell: 0,
    }
    for (const person of ['vanligB', 'adminB'] as const) {
      expect(await ser(person)).toEqual(ingenting)
      expect(await kode(person, 'select public.opprett_diskusjon($1, $2, $3, $4)', [side, kategori, 'Inn', DOK('x')])).toBe('42501')
      expect(await kode(person, 'select public.opprett_diskusjonskategori($1, $2, $3)', [side, 'Inn', '🚪'])).toBe('42501')
      expect(await kode(person, 'insert into public.diskusjonskommentarer (diskusjon_id, tekst) values ($1, $2)', [traad, DOK('x')])).not.toBeNull()
      expect(await kode(person, 'select public.endre_diskusjonskategori($1, $2, $3)', [kategori, 'Nytt', '🆕'])).toBe('P0002')
      expect(await kode(person, 'select public.sett_diskusjonstittel($1, $2)', [traad, 'Nytt'])).not.toBeNull()
      expect(await p.kall(person, 'select public.kan_moderere_diskusjon($1)', [traad])).toBe(false)
    }
  })

  it('kan verken flyttes inn i eller ut av Personal', async () => {
    const fagside = 'stoff:litium'
    expect(await kode('arkitektB', 'select public.flytt_diskusjon_til_side($1, $2, null, $3, $4)', [traad, fagside, 'Ut', '🚪'])).toBe('42501')
    const ute = await p.kall<string>('arkitektB', 'select public.opprett_diskusjon($1, null, $2, $3, $4, $5)', [fagside, 'Fagsiden', DOK('x'), 'Fag', '📘'])
    expect(await kode('arkitektB', 'select public.flytt_diskusjon_til_side($1, $2, null, $3, $4)', [ute, side, 'Inn', '🚪'])).toBe('42501')
    // Et fagmiljø som ikke finnes, har ingen Personal.
    const ukjent = 'personal:00000000-0000-4000-8000-000000000000'
    expect(await kode('arkitektB', 'select public.opprett_diskusjonskategori($1, $2, $3)', [ukjent, 'X', '❌'])).not.toBeNull()
  })

  it('forsvinner når funksjonen slås av, og kommer tilbake uendret', async () => {
    const for_ = await ser('arkitektB')
    await bryter('av')
    try {
      expect(await ser('arkitektB')).toMatchObject({ tabell: 0, oversikt: 0, traad: false, lenke: false, varsler: 0, varseltabell: 0, klokke: 0 })
      expect(await kode('arkitektB', 'select public.opprett_diskusjonskategori($1, $2, $3)', [side, 'Igjen', '🔁'])).toBe('42501')
    } finally {
      await bryter('utprøving')
    }
    expect(await ser('arkitektB')).toEqual(for_)
  })
})
