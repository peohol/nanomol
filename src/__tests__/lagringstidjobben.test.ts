/**
 * Rettighetene til den nattlige lagringstidsjobben
 * (`.github/workflows/gruppechat-lagringstid.yml`, #730): ryddingen går som
 * skrivende spørring, kontrollen som skrivebeskyttet
 * (`supabase_read_only_user`, `scripts/gruppechat-lagringstid.ts`). Testene av
 * hver chat kjører spørringene som superbruker; her kjøres de med den rollen
 * og i den transaksjonen jobben faktisk får.
 */
import type { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { LAGRINGSJOBBER, type Kontrollsvar } from '../drift/gruppechatLagringstid'
import { feilFra, nyDatabase } from './hjelp/testdatabase'

/** Migrasjonen som gir kontrollen rettighetene den trenger. */
const RETTIGHETSMIGRASJON = '20261206053517'

/** Jobbene som fantes da migrasjonen kom; de senere får rettigheten i sin egen migrasjon. */
const FOR_RETTIGHETSMIGRASJONEN = LAGRINGSJOBBER.filter((jobb) => jobb.navn !== 'Nanomeldinger')

/** Kjører `sporring` slik Management API kjører en skrivebeskyttet spørring. */
const skrivebeskyttet = <T>(db: PGlite, sporring: string) =>
  db.transaction(async (tx) => {
    await tx.query('set transaction read only')
    await tx.query(`select set_config('role', 'supabase_read_only_user', true)`)
    return (await tx.query<T>(sporring)).rows
  })

let db: PGlite
let forMigrasjonen: PGlite

beforeAll(async () => {
  ;[db, forMigrasjonen] = await Promise.all([nyDatabase(), nyDatabase({ til: RETTIGHETSMIGRASJON })])
})

afterAll(async () => {
  await Promise.all([db?.close(), forMigrasjonen?.close()])
})

describe('den nattlige lagringstidsjobben', () => {
  it.each(LAGRINGSJOBBER.map((jobb) => [jobb.navn, jobb] as const))(
    '%s: ryddingen går som skrivende spørring, og kontrollen etterpå som skrivebeskyttet',
    async (_navn, jobb) => {
      const [rydd] = (await db.query<{ slettet: number }>(jobb.rydd)).rows
      expect(rydd).toEqual({ slettet: expect.any(Number) })
      const [kontroll] = await skrivebeskyttet<Kontrollsvar>(db, jobb.kontroll)
      expect(kontroll).toMatchObject({ gjenstar: 0, frist_dager: expect.any(Number) })
    },
  )

  it.each(FOR_RETTIGHETSMIGRASJONEN.map((jobb) => [jobb.navn, jobb] as const))(
    '%s: uten migrasjonen nektet databasen kontrollen (feilen fra 18.11.2026)',
    async (_navn, jobb) => {
      const feil = await feilFra(() => skrivebeskyttet(forMigrasjonen, jobb.kontroll))
      expect(feil?.code).toBe('42501')
    },
  )

  it.each(LAGRINGSJOBBER.map((jobb) => [jobb.navn, jobb] as const))(
    '%s: den skrivebeskyttede rollen kan fortsatt ikke rydde',
    async (_navn, jobb) => {
      const feil = await feilFra(() =>
        db.transaction(async (tx) => {
          await tx.query(`select set_config('role', 'supabase_read_only_user', true)`)
          await tx.query(jobb.rydd)
        }),
      )
      expect(feil?.code).toBe('42501')
    },
  )
})
