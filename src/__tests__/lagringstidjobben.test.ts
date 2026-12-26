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
import { FASTE, KANDIDAT_SQL, KANDIDATGRENSE_BYTE, pakkerapport, pakkSql, pakkVedBehov, plassSql, vurderPakking, type Kjor, type Pakketabell, type Plassmaling } from '../drift/tabellpakking'
import { feilFra, nyDatabase, opprettBruker } from './hjelp/testdatabase'

/** Migrasjonen som gir kontrollen rettighetene den trenger. */
const RETTIGHETSMIGRASJON = '20261206053517'

/** Jobbene som fantes da migrasjonen kom; de senere får rettigheten i sin egen migrasjon. */
const FOR_RETTIGHETSMIGRASJONEN = LAGRINGSJOBBER.filter((jobb) => !['Nanomeldinger', 'Arbeidshistorikken i avsluttede kurateringer', 'Ubrukte innlogginger'].includes(jobb.navn))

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

describe('ubrukte innlogginger', () => {
  it('slettes etter 90 døgn uten bruk; en som er fornyet eller ny, står', async () => {
    const bruker = await opprettBruker(db, { brukernavn: 'okt', fornavn: 'Eva', etternavn: 'Økt', rolle: 'user' })
    const okt = async (opprettet: number, fornyet: number | null) =>
      (await db.query<{ id: string }>(
        `insert into auth.sessions (user_id, created_at, updated_at, refreshed_at)
         values ($1, now() - $2 * interval '1 day', now() - $2 * interval '1 day', (now() - $3 * interval '1 day') at time zone 'utc') returning id`,
        [bruker, opprettet, fornyet],
      )).rows[0]!.id
    const beholdes = [await okt(89, null), await okt(300, 2)]
    await okt(91, null)
    await okt(300, 95)
    const jobb = LAGRINGSJOBBER.find((j) => j.navn === 'Ubrukte innlogginger')!
    const kontroll = async () => (await db.query<Kontrollsvar>(jobb.kontroll)).rows[0]!
    expect(await kontroll()).toEqual({ gjenstar: 2, eldste_dager: 95, frist_dager: 90 })
    expect((await db.query(jobb.rydd)).rows).toEqual([{ slettet: 2 }])
    expect((await db.query<{ id: string }>('select id from auth.sessions where user_id = $1', [bruker])).rows.map((r) => r.id).sort()).toEqual(beholdes.sort())
    expect(await kontroll()).toEqual({ gjenstar: 0, eldste_dager: 89, frist_dager: 90 })
  })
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

describe('plassen i tabellene', () => {
  const MB = 1024 * 1024
  const maling = (tabell: number, innhold: number, database = 500 * MB): Plassmaling => ({ database, tabell, innhold })
  type Kandidat = Pick<Pakketabell, 'tabell' | 'kolonner'>

  /** Databasen med målingene i rekkefølge for hver tabell, og `kandidater` fra anslaget. */
  const falsk = (storrelser: Record<string, Plassmaling[]>, kandidater: Kandidat[] = []) => {
    const kall: { sporring: string; valg?: Parameters<Kjor>[1] }[] = []
    const kjor: Kjor = async <T>(sporring: string, valg?: Parameters<Kjor>[1]) => {
      kall.push({ sporring, valg })
      if (sporring === KANDIDAT_SQL) return kandidater as T[]
      if (sporring.startsWith('vacuum')) return []
      const tabell = Object.keys(storrelser).find((t) => sporring.includes(`'${t}'`))!
      return [storrelser[tabell]!.shift()] as T[]
    }
    return { kall, kjor }
  }
  const fulle = () => Object.fromEntries(FASTE.map((t) => [t.tabell, [maling(83 * MB, 82 * MB, 473 * MB)]]))

  it('pakker bare en tabell der mye er ledig', () => {
    expect(vurderPakking(maling(161 * MB, 82 * MB), 25 * MB)).toEqual({ ledig: 79 * MB, pakkes: true })
    expect(vurderPakking(maling(90 * MB, 82 * MB), 25 * MB)).toEqual({ ledig: 8 * MB, pakkes: false })
    expect(vurderPakking(maling(110, 10), 100).pakkes).toBe(true)
    expect(vurderPakking(maling(109, 10), 100).pakkes).toBe(false)
    // Komprimert innhold kan måles større enn tabellen; da er ingenting ledig.
    expect(vurderPakking(maling(10, 20), 5)).toEqual({ ledig: 0, pakkes: false })
  })

  it('måler skrivebeskyttet uten å lese innholdet, og pakker med én setning', async () => {
    for (const tabell of FASTE) {
      const [m] = await skrivebeskyttet<Plassmaling>(db, plassSql(tabell))
      expect(m).toEqual({ database: expect.any(Number), tabell: expect.any(Number), innhold: 0 })
      expect(m!.database).toBeGreaterThan(m!.tabell)
      expect(plassSql(tabell)).not.toMatch(/select\s+t\.|to_jsonb|::text/)
      // Pakkingen er én setning, så den kan kjøres utenfor en transaksjon.
      expect(pakkSql(tabell)).toMatch(/^vacuum full [a-z_.]+$/)
      await db.query(pakkSql(tabell))
    }
  })

  it('finner tabellene med mye ledig plass skrivebeskyttet, uten å lese dem, pakker dem med innholdet urørt, og lar dem stå neste natt', async () => {
    const kandidater = async () => (await skrivebeskyttet<Kandidat>(db, KANDIDAT_SQL)).map((k) => k.tabell)
    expect(await kandidater()).toEqual([])
    await db.exec(`
      create table datakilder.plassprove (id integer primary key, tekst text);
      create table datakilder.plassprove_full (id integer primary key, tekst text);
      insert into datakilder.plassprove select i, repeat(md5(i::text), 8) from generate_series(1, 40000) i;
      insert into datakilder.plassprove_full select i, repeat(md5(i::text), 8) from generate_series(1, 40000) i;
      delete from datakilder.plassprove where id % 4 <> 0;
    `)
    await db.query('vacuum analyze datakilder.plassprove')
    await db.query('vacuum analyze datakilder.plassprove_full')
    expect(await kandidater()).toEqual(['datakilder.plassprove'])

    const innhold = async () => (await db.query('select md5(string_agg(t::text, \',\' order by id)) as m, count(*)::int as n from datakilder.plassprove t')).rows[0]
    const forPakkingen = await innhold()
    const kjor: Kjor = async <T>(sporring: string, valg?: Parameters<Kjor>[1]) =>
      valg?.skriver ? (await db.query<T>(sporring)).rows : skrivebeskyttet<T>(db, sporring)
    const pakket = (await pakkVedBehov(kjor)).find((r) => r.tabell === 'datakilder.plassprove')!
    expect(pakket.feil).toBeUndefined()
    expect(pakket.etter!.tabell).toBeLessThan(pakket.for.tabell / 3)
    expect(await innhold()).toEqual(forPakkingen)
    expect(forPakkingen).toMatchObject({ n: 10000 })
    // Den nøyaktige målingen sier at tabellen er full, så den ikke pakkes natt etter natt.
    expect(vurderPakking(pakket.etter!, KANDIDATGRENSE_BYTE).ledig).toBeLessThan(MB)
    expect(await kandidater()).toEqual([])
    await db.exec('drop table datakilder.plassprove; drop table datakilder.plassprove_full')
  })

  it('pakker tabellene over grensen én gang hver, måler etterpå og rapporterer størrelsen før og etter', async () => {
    const kandidat = { tabell: 'legemiddeldata.pakning', kolonner: ['data'] }
    const { kall, kjor } = falsk(
      {
        [FASTE[0]!.tabell]: [maling(161 * MB, 82 * MB, 585 * MB), maling(83 * MB, 82 * MB, 507 * MB)],
        [FASTE[1]!.tabell]: [maling(80 * MB, 45 * MB, 507 * MB), maling(46 * MB, 45 * MB, 473 * MB)],
        [kandidat.tabell]: [maling(19 * MB, 9 * MB, 473 * MB), maling(9 * MB, 9 * MB, 463 * MB)],
      },
      [kandidat],
    )
    const resultater = await pakkVedBehov(kjor)
    const rundt = (t: Kandidat) => [plassSql(t), pakkSql(t), plassSql(t)]
    expect(kall.map((k) => k.sporring)).toEqual([...FASTE.flatMap(rundt), KANDIDAT_SQL, ...rundt(kandidat)])
    // Pakkingen er den eneste skrivende spørringen, og den prøves ikke på nytt.
    expect(kall.filter((k) => k.valg?.skriver).map((k) => k.valg)).toEqual(Array(3).fill({ skriver: true, forsok: 1, fristMs: expect.any(Number) }))
    const { ok, rapport } = pakkerapport(resultater)
    expect(ok).toBe(true)
    expect(rapport).toContain('`kuratering.grenrevisjoner`: pakket, 161,0 MB → 83,0 MB.')
    expect(rapport).toContain('`legemiddeldata.pakning`: pakket, 19,0 MB → 9,0 MB.')
    expect(rapport).toContain('Databasen: 585,0 MB → 463,0 MB.')
  })

  it('pakker ikke bare på anslaget: den nøyaktige målingen må si at både nok og en stor nok del er ledig', async () => {
    const { kall, kjor } = falsk({ ...fulle(), 'a.liten': [maling(5 * MB, 3 * MB)], 'a.stor': [maling(60 * MB, 50 * MB)] }, [
      { tabell: 'a.liten', kolonner: ['x'] },
      { tabell: 'a.stor', kolonner: ['x'] },
    ])
    const { ok, rapport } = pakkerapport(await pakkVedBehov(kjor))
    expect(kall.some((k) => k.valg?.skriver)).toBe(false)
    expect(ok).toBe(true)
    expect(rapport).toContain('`a.liten`: 5,0 MB, 2,0 MB ledig. Ikke pakket (grensen er 3,0 MB).')
    expect(rapport).toContain('`a.stor`: 60,0 MB, 10,0 MB ledig. Ikke pakket (grensen er 20,0 MB).')
  })

  it('lar tabellene stå når lite er ledig, og blir rød når en pakking ikke går', async () => {
    const stille = pakkerapport(await pakkVedBehov(falsk(fulle()).kjor))
    expect(stille.ok).toBe(true)
    expect(stille.rapport).toContain('Ikke pakket')
    expect(stille.rapport).toContain('Databasen: 473,0 MB.')

    const kall: string[] = []
    const feiler: Kjor = async <T>(sporring: string) => {
      kall.push(sporring)
      if (sporring === KANDIDAT_SQL) return []
      if (sporring.startsWith('vacuum')) throw new Error('Syntetisk tidsavbrudd')
      return [maling(161 * MB, 82 * MB, 585 * MB)] as T[]
    }
    const rod = pakkerapport(await pakkVedBehov(feiler))
    expect(rod.ok).toBe(false)
    expect(rod.rapport).toContain('pakkingen gikk ikke: Syntetisk tidsavbrudd')
    // Den neste tabellen prøves likevel, og ingen pakking gjentas.
    expect(kall.filter((s) => s.startsWith('vacuum'))).toEqual(FASTE.map(pakkSql))
  })
})
