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
import { LAGRINGSJOBBER, rydd, vurderLagringstid, type Kontrollsvar } from '../drift/gruppechatLagringstid'
import { PAKKEGRENSE_BYTE, PAKKES, pakkerapport, pakkSql, pakkVedBehov, plassSql, vurderPakking, type Kjor, type Plassmaling } from '../drift/kurateringshistorikk'
import { feilFra, nyDatabase } from './hjelp/testdatabase'

/** Migrasjonen som gir kontrollen rettighetene den trenger. */
const RETTIGHETSMIGRASJON = '20261206053517'

/** Jobbene som fantes da migrasjonen kom; de senere får rettigheten i sin egen migrasjon. */
const FOR_RETTIGHETSMIGRASJONEN = LAGRINGSJOBBER.filter((jobb) => !['Nanomeldinger', 'Arbeidshistorikken i avsluttede kurateringer'].includes(jobb.navn))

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

describe('ryddingen i porsjoner', () => {
  const jobb = LAGRINGSJOBBER.find((j) => j.gjentas)!

  it('gjentas til ingenting er igjen, og summerer', async () => {
    const svar = [25, 25, 7, 0, 99]
    const kall: string[] = []
    const ryddet = await rydd(jobb, async (sporring) => {
      kall.push(sporring)
      return [{ slettet: svar[kall.length - 1]! }]
    })
    expect(ryddet).toEqual({ slettet: 57 })
    expect(kall).toEqual(Array(4).fill(jobb.rydd))
  })

  it('stopper ved taket for natten, og kontrollen sier da at noe står igjen', async () => {
    let kall = 0
    const ryddet = await rydd({ ...jobb, gjentas: 3 }, async () => [{ slettet: ++kall }])
    expect(kall).toBe(3)
    expect(ryddet).toEqual({ slettet: 6 })
    const { ok, rapport } = vurderLagringstid(ryddet, { gjenstar: 4, eldste_dager: 9, frist_dager: 2 }, jobb.navn, jobb.hva, jobb.eldste)
    expect(ok).toBe(false)
    expect(rapport).toContain('Lengst ventende kuratering: 9 dager')
  })

  it('kjører de andre ryddingene én gang, og en rydding uten svar er en feil', async () => {
    let kall = 0
    await rydd(LAGRINGSJOBBER[0]!, async () => [{ slettet: ++kall }])
    expect(kall).toBe(1)
    await expect(rydd(jobb, async () => [])).rejects.toThrow('uten rader')
  })
})

describe('plassen etter ryddingen i kurateringsgrenene', () => {
  const MB = 1024 * 1024
  const maling = (tabell: number, innhold: number, database = 500 * MB): Plassmaling => ({ database, tabell, innhold })

  it('pakker bare en tabell der mye er ledig', () => {
    expect(vurderPakking(maling(161 * MB, 82 * MB))).toEqual({ ledig: 79 * MB, pakkes: true })
    expect(vurderPakking(maling(90 * MB, 82 * MB))).toEqual({ ledig: 8 * MB, pakkes: false })
    expect(vurderPakking(maling(PAKKEGRENSE_BYTE + 10, 10)).pakkes).toBe(true)
    expect(vurderPakking(maling(PAKKEGRENSE_BYTE + 9, 10)).pakkes).toBe(false)
    // Komprimert innhold kan måles større enn tabellen; da er ingenting ledig.
    expect(vurderPakking(maling(10, 20))).toEqual({ ledig: 0, pakkes: false })
  })

  it('måler skrivebeskyttet uten å lese innholdet, og pakker med én setning', async () => {
    for (const tabell of PAKKES) {
      const [m] = await skrivebeskyttet<Plassmaling>(db, plassSql(tabell))
      expect(m).toEqual({ database: expect.any(Number), tabell: expect.any(Number), innhold: 0 })
      expect(m!.database).toBeGreaterThan(m!.tabell)
      expect(plassSql(tabell)).not.toMatch(/select\s+t\.|to_jsonb|::text/)
      // Pakkingen er én setning, så den kan kjøres utenfor en transaksjon.
      expect(pakkSql(tabell)).toMatch(/^vacuum full [a-z_.]+$/)
      await db.query(pakkSql(tabell))
    }
  })

  it('pakker tabellene over grensen én gang hver, måler etterpå og rapporterer størrelsen før og etter', async () => {
    const kall: { sporring: string; valg?: Parameters<Kjor>[1] }[] = []
    const storrelser: Record<string, Plassmaling[]> = {
      [PAKKES[0].tabell]: [maling(161 * MB, 82 * MB, 585 * MB), maling(83 * MB, 82 * MB, 507 * MB)],
      [PAKKES[1].tabell]: [maling(80 * MB, 45 * MB, 507 * MB), maling(46 * MB, 45 * MB, 473 * MB)],
    }
    const kjor: Kjor = async <T>(sporring: string, valg?: Parameters<Kjor>[1]) => {
      kall.push({ sporring, valg })
      const tabell = PAKKES.find((t) => sporring.includes(t.tabell))!
      return (sporring === pakkSql(tabell) ? [] : [storrelser[tabell.tabell]!.shift()]) as T[]
    }
    const resultater = await pakkVedBehov(kjor)
    expect(kall.map((k) => k.sporring)).toEqual(PAKKES.flatMap((t) => [plassSql(t), pakkSql(t), plassSql(t)]))
    // Pakkingen er den eneste skrivende spørringen, og den prøves ikke på nytt.
    expect(kall.filter((k) => k.valg?.skriver).map((k) => k.valg)).toEqual(PAKKES.map(() => ({ skriver: true, forsok: 1, fristMs: expect.any(Number) })))
    const { ok, rapport } = pakkerapport(resultater)
    expect(ok).toBe(true)
    expect(rapport).toContain('`kuratering.grenrevisjoner`: pakket, 161,0 MB → 83,0 MB.')
    expect(rapport).toContain('Databasen: 585,0 MB → 473,0 MB.')
  })

  it('lar tabellene stå når lite er ledig, og blir rød når en pakking ikke går', async () => {
    const liteLedig: Kjor = async <T>() => [maling(83 * MB, 82 * MB, 473 * MB)] as T[]
    const stille = pakkerapport(await pakkVedBehov(liteLedig))
    expect(stille.ok).toBe(true)
    expect(stille.rapport).toContain('Ikke pakket')
    expect(stille.rapport).toContain('Databasen: 473,0 MB.')

    const kall: string[] = []
    const feiler: Kjor = async <T>(sporring: string) => {
      kall.push(sporring)
      if (sporring.startsWith('vacuum')) throw new Error('Syntetisk tidsavbrudd')
      return [maling(161 * MB, 82 * MB, 585 * MB)] as T[]
    }
    const rod = pakkerapport(await pakkVedBehov(feiler))
    expect(rod.ok).toBe(false)
    expect(rod.rapport).toContain('pakkingen gikk ikke: Syntetisk tidsavbrudd')
    // Den neste tabellen prøves likevel, og ingen pakking gjentas.
    expect(kall.filter((s) => s.startsWith('vacuum'))).toEqual(PAKKES.map(pakkSql))
  })
})

