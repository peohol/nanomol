/**
 * Byttet av et FEST-uttrekk (`legemiddeldata_fullfor_synk`) etter migrasjonene
 * som endret det: det gir de samme radene, verdiene og tellingene som utgaven
 * før. `fest_bytter_bare_endrede_rader` skriver bare radene som er nye,
 * endret, utgått eller kommer tilbake, og `fest_mindre_lagring` lagrer hver
 * substansgruppe én gang og laster bare inn postene som er endret.
 * Uttrekkene er syntetiske.
 *
 * Med `MAAL_FESTBYTTE=1` måles også hvor mye selve byttet skriver (rader og
 * WAL) og hvor lang tid det tar når en uendret fil i FESTs størrelse byttes
 * inn, før og etter.
 */
import type { PGlite, Transaction } from '@electric-sql/pglite'
import { beforeAll, describe, expect, it } from 'vitest'
import { kjorMigrasjoner, migrasjonsfiler, nyDatabase } from './hjelp/testdatabase'

const ENDRINGEN = migrasjonsfiler().find((f) => f.endsWith('_fest_bytter_bare_endrede_rader.sql'))!
const MINDRE_LAGRING = migrasjonsfiler().find((f) => f.endsWith('_fest_mindre_lagring.sql'))!

const ENTITETER = [
  'byttegruppe',
  'interaksjon',
  'interaksjon_ikke_vurdert',
  'merkevare',
  'pakning',
  'virkestoff',
  'virkestoff_styrke',
] as const
type Entitet = (typeof ENTITETER)[number]

interface Rad {
  fest_id: string
  tidspunkt: string | null
  data: Record<string, unknown>
}
type Uttrekk = Record<Entitet, Rad[]>

/** En syntetisk post av typen, med feltene utløserne og de genererte kolonnene leser. */
function post(entitet: Entitet, n: number, versjon = 0): Record<string, unknown> {
  const fyll = 'x'.repeat(40)
  switch (entitet) {
    case 'virkestoff':
      return { navn: `Virkestoff ${n}`, salter: [], versjon, fyll }
    case 'virkestoff_styrke':
      return { virkestoff_id: `virkestoff-${n}`, styrke: { verdi: n, enhet: 'mg' }, versjon }
    case 'merkevare':
      return {
        varenavn: `Merke ${n}`,
        atc: { kode: `N06AB0${n % 10}` },
        virkestoff_med_styrke: [`virkestoff_styrke-${n}`],
        virkestoff_uten_styrke: [],
        versjon,
        fyll,
      }
    case 'pakning':
      return { varenr: String(100000 + n), merkevarer: [`merkevare-${n}`], versjon }
    case 'byttegruppe':
      return { kode: `B${n}`, versjon }
    case 'interaksjon':
      return {
        relevans: { kode: String((n % 3) + 1) },
        substansgrupper: [
          { navn: `Gruppe A${n}`, substanser: [{ navn: `Stoff ${n}`, atc: { kode: `N06AB0${n % 10}` }, virkestoff_id: `virkestoff-${n}` }] },
          { navn: `Gruppe B${n}`, substanser: [{ navn: `Stoff ${n + 1}`, atc: { kode: `C07AB0${n % 10}` } }] },
        ],
        versjon,
        fyll,
      }
    case 'interaksjon_ikke_vurdert':
      return { atc: [{ kode: `N06AB0${n % 10}` }, { kode: `C07AB0${n % 10}` }], versjon }
  }
}

/** Et uttrekk med radene `fra`–`til` av hver type. */
function uttrekk(fra: number, til: number): Uttrekk {
  return Object.fromEntries(
    ENTITETER.map((e) => [
      e,
      Array.from({ length: til - fra + 1 }, (_, i) => ({
        fest_id: `${e}-${fra + i}`,
        tidspunkt: '2026-11-01T00:00:00',
        data: post(e, fra + i),
      })),
    ]),
  ) as Uttrekk
}

/** Starter en kjøring og laster inn uttrekket, uten å bytte det inn. */
async function lastInn(db: PGlite, ut: Uttrekk): Promise<number> {
  const synk = Number((await db.query<{ id: string }>(`select public.legemiddeldata_start_synk('FEST') as id`)).rows[0]!.id)
  for (const e of ENTITETER) {
    for (let i = 0; i < ut[e].length; i += 2000) {
      await db.query('select public.legemiddeldata_last_inn($1, $2, $3)', [synk, e, JSON.stringify(ut[e].slice(i, i + 2000))])
    }
  }
  return synk
}

/** En kjøring: start, last inn og bytt inn. Gir tellingen og hvor mange rader hver type fikk skrevet. */
async function synkroniser(db: PGlite, ut: Uttrekk) {
  const synk = await lastInn(db, ut)
  const lsn = async () => (await db.query<{ lsn: string }>(`select pg_current_wal_lsn()::text as lsn`)).rows[0]!.lsn
  const walFor = await lsn()
  const start = performance.now()
  const svar = await db.transaction(async (tx) => {
    const naa = (await tx.query<{ naa: string }>(`select now()::text as naa`)).rows[0]!.naa
    const opptelling = (
      await tx.query<{ o: Record<string, unknown> }>(`select public.legemiddeldata_fullfor_synk($1, $2) as o`, [
        synk,
        JSON.stringify({ etag: `e${synk}`, sha256: `s${synk}`, kildedato: '2026-11-01T00:00:00', parserversjon: 1 }),
      ])
    ).rows[0]!.o
    return { naa, opptelling, skrevet: await skrevetI(tx) }
  })
  const ms = performance.now() - start
  const wal = (await db.query<{ b: string }>(`select pg_wal_lsn_diff(pg_current_wal_lsn(), $1::pg_lsn)::bigint as b`, [walFor])).rows[0]!.b
  return { ...svar, byttet: { ms, walBytes: Number(wal) } }
}

/** Radene i hver type som transaksjonen har skrevet. */
async function skrevetI(tx: Transaction): Promise<Record<Entitet, number>> {
  const ut = {} as Record<Entitet, number>
  for (const e of ENTITETER) {
    ut[e] = Number(
      (
        await tx.query<{ n: string }>(
          `select count(*) as n from legemiddeldata.${e} where xmin::text = (pg_current_xact_id()::text::bigint % 4294967296)::text`,
        )
      ).rows[0]!.n,
    )
  }
  return ut
}

/**
 * Alt i tabellene unntatt `sist_sett_synk`, med tidspunktene som nummeret på
 * kjøringen som satte dem (`tider` er `now()` i hver kjøring).
 */
async function rader(db: PGlite, tider: string[], post = (_: Entitet) => 'data') {
  const kjoring = (t: string | null | undefined) => (t == null ? null : tider.indexOf(t))
  const ut: Record<string, unknown[]> = {}
  for (const e of ENTITETER) {
    const { rows } = await db.query<Record<string, string | null>>(
      `select fest_id, (${post(e)})::text as data, hash, fest_tidspunkt::text as fest_tidspunkt,
              forst_sett_kl::text as forst, sist_endret_kl::text as endret, utgatt_kl::text as utgatt
       from legemiddeldata.${e} order by fest_id`,
    )
    ut[e] = rows.map((r) => ({ ...r, forst: kjoring(r.forst), endret: kjoring(r.endret), utgatt: kjoring(r.utgatt) }))
  }
  return ut
}

/** Radene, og oppslaget utløseren bygde for interaksjonene før gruppene ble delt. */
async function tilstand(db: PGlite, tider: string[]) {
  const ut = await rader(db, tider)
  ut.oppslag = (
    await db.query(`select interaksjon_id, relevans, gruppenavn from legemiddeldata.interaksjonsoppslag order by 1`)
  ).rows
  ut.substanser = (
    await db.query(
      `select interaksjon_id, gruppe, atc, virkestoff_id from legemiddeldata.interaksjonssubstanser order by 1, 2, 3, 4`,
    )
  ).rows
  return ut
}

/** Uttrekkene etter hverandre: første innlasting, samme fil, endringer, og det utgåtte tilbake. */
function forlop(): Uttrekk[] {
  const forste = uttrekk(1, 30)
  const endret = uttrekk(1, 30)
  for (const e of ENTITETER) {
    const rader = endret[e]
    rader[2] = { ...rader[2]!, data: post(e, 3, 1) } // ny post
    rader[4] = { ...rader[4]!, tidspunkt: '2026-11-15T00:00:00' } // bare FESTs tidspunkt
    rader.splice(10, 2) // to forsvinner
    rader.push(...uttrekk(31, 32)[e]) // to nye
  }
  const tilbake = uttrekk(1, 32)
  for (const e of ENTITETER) tilbake[e][2] = endret[e][2]!
  return [forste, uttrekk(1, 30), endret, tilbake, tilbake]
}

describe('byttet av et FEST-uttrekk', () => {
  let gammel: PGlite
  let ny: PGlite

  beforeAll(async () => {
    ;[gammel, ny] = await Promise.all([nyDatabase({ til: ENDRINGEN }), nyDatabase({ til: ENDRINGEN })])
    await kjorMigrasjoner(ny, { bare: [ENDRINGEN] })
  }, 300_000)

  it('gir de samme radene, verdiene og tellingene som før, og skriver bare det som er endret', async () => {
    const tider = { gammel: [] as string[], ny: [] as string[] }
    const skrevet = { gammel: [] as Record<Entitet, number>[], ny: [] as Record<Entitet, number>[] }
    for (const ut of forlop()) {
      const [a, b] = [await synkroniser(gammel, ut), await synkroniser(ny, ut)]
      expect(b.opptelling).toEqual(a.opptelling)
      tider.gammel.push(a.naa)
      tider.ny.push(b.naa)
      skrevet.gammel.push(a.skrevet)
      skrevet.ny.push(b.skrevet)
      expect(await tilstand(ny, tider.ny)).toEqual(await tilstand(gammel, tider.gammel))
    }

    const alle = (n: number) => Object.fromEntries(ENTITETER.map((e) => [e, n]))
    // Første innlasting: alt er nytt.
    expect(skrevet.ny[0]).toEqual(alle(30))
    // Samme fil: før ble alle radene skrevet på nytt, nå ingen.
    expect(skrevet.gammel[1]).toEqual(alle(30))
    expect(skrevet.ny[1]).toEqual(alle(0))
    // Endringene: én ny post, ett nytt tidspunkt, to utgått og to nye.
    expect(skrevet.ny[2]).toEqual(alle(6))
    expect(skrevet.gammel[2]).toEqual(alle(32))
    // Tilbake: det gamle tidspunktet og de to som var utgått.
    expect(skrevet.ny[3]).toEqual(alle(3))
    // Samme fil igjen: ingenting.
    expect(skrevet.ny[4]).toEqual(alle(0))
  }, 120_000)

  it('avviser fortsatt et uttrekk som er for lite, og endrer da ingenting', async () => {
    const synk = await lastInn(ny, uttrekk(1, 10))
    const for_ = await tilstand(ny, [])
    await expect(ny.query(`select public.legemiddeldata_fullfor_synk($1, '{}')`, [synk])).rejects.toThrow(
      /Uttrekket ser ufullstendig ut/,
    )
    await ny.query(`select public.legemiddeldata_avbryt_synk($1, 'for lite')`, [synk])
    expect(await tilstand(ny, [])).toEqual(for_)
  })
})

describe('delte substansgrupper og et lettere mellomlager', () => {
  let gammel: PGlite
  let ny: PGlite
  const tider = { gammel: [] as string[], ny: [] as string[] }

  /** Radene med interaksjonene satt sammen igjen av posten og gruppene. */
  const samlet = (db: PGlite, t: string[]) =>
    rader(db, t, (e) =>
      e === 'interaksjon'
        ? `data || jsonb_build_object('substansgrupper', (
             select jsonb_agg(g.data order by u.n) from unnest(grupper) with ordinality as u(id, n)
             join legemiddeldata.substansgruppe g on g.id = u.id))`
        : 'data',
    )
  const mellomlageret = async (db: PGlite) =>
    (
      await db.query<{ rader: number; poster: number }>(
        'select count(*)::int as rader, count(data)::int as poster from legemiddeldata.innlasting',
      )
    ).rows[0]!
  const ALLE = ENTITETER.length

  beforeAll(async () => {
    ;[gammel, ny] = await Promise.all([nyDatabase({ til: MINDRE_LAGRING }), nyDatabase({ til: MINDRE_LAGRING })])
    // Radene som finnes når migrasjonen kjøres, også utgåtte.
    for (const ut of [forlop()[0]!, forlop()[2]!]) {
      tider.gammel.push((await synkroniser(gammel, ut)).naa)
      tider.ny.push((await synkroniser(ny, ut)).naa)
    }
    await kjorMigrasjoner(ny, { bare: [MINDRE_LAGRING] })
  }, 300_000)

  it('gir de samme radene, verdiene, tellingene og skrivingene som før', async () => {
    expect(await samlet(ny, tider.ny)).toEqual(await rader(gammel, tider.gammel))
    for (const ut of forlop()) {
      const [a, b] = [await synkroniser(gammel, ut), await synkroniser(ny, ut)]
      expect(b.opptelling).toEqual(a.opptelling)
      expect(b.skrevet).toEqual(a.skrevet)
      tider.gammel.push(a.naa)
      tider.ny.push(b.naa)
      expect(await samlet(ny, tider.ny)).toEqual(await rader(gammel, tider.gammel))
      expect(await mellomlageret(ny)).toEqual({ rader: 0, poster: 0 })
    }
    // Interaksjonene har ikke gruppene selv, og ingen gruppe står uten interaksjon.
    const { rows } = await ny.query(
      `select (select count(*)::int from legemiddeldata.interaksjon where data ? 'substansgrupper') as udelte,
              (select count(*)::int from legemiddeldata.substansgruppe g
               where not exists (select 1 from legemiddeldata.interaksjon i where g.id = any (i.grupper))) as ubrukte`,
    )
    expect(rows).toEqual([{ udelte: 0, ubrukte: 0 }])
  }, 120_000)

  it('laster bare inn postene som er endret, og rydder etter en avbrutt kjøring', async () => {
    const uendret = forlop().at(-1)!
    // Avbrutt før byttet: bare ID-ene ligger igjen, og neste kjøring rydder dem.
    await lastInn(ny, uendret)
    expect(await mellomlageret(ny)).toEqual({ rader: 32 * ALLE, poster: 0 })
    await ny.query(`update legemiddeldata.synkroniseringer set startet_kl = now() - interval '1 day' where status = 'pagar'`)

    const endret = { ...uendret, pakning: uendret.pakning.map((r, i) => (i === 0 ? { ...r, data: post('pakning', 1, 7) } : r)) }
    const synk = await lastInn(ny, endret)
    expect(await mellomlageret(ny)).toEqual({ rader: 32 * ALLE, poster: 1 })
    await ny.query(`select public.legemiddeldata_avbryt_synk($1, 'avbrutt')`, [synk])
    expect(await mellomlageret(ny)).toEqual({ rader: 0, poster: 0 })
  })

  it('avviser et uttrekk med samme ID to ganger, og en rad uten ID eller post', async () => {
    const uendret = forlop().at(-1)!
    const for_ = await samlet(ny, [])
    const synk = await lastInn(ny, { ...uendret, merkevare: [...uendret.merkevare, uendret.merkevare[0]!] })
    await expect(ny.query(`select public.legemiddeldata_fullfor_synk($1, '{}')`, [synk])).rejects.toThrow(
      /samme ID flere ganger for typen merkevare/,
    )
    for (const rad of [{ fest_id: 'x' }, { data: {} }]) {
      await expect(
        ny.query('select public.legemiddeldata_last_inn($1, $2, $3)', [synk, 'pakning', JSON.stringify([rad])]),
      ).rejects.toThrow(/mangler ID-en eller posten/)
    }
    await ny.query(`select public.legemiddeldata_avbryt_synk($1, 'dobbel')`, [synk])
    expect(await samlet(ny, [])).toEqual(for_)
  })
})

describe.runIf(process.env.MAAL_FESTBYTTE === '1')('måling: bytte av en uendret fil i FESTs størrelse', () => {
  // Omtrent antallet i FEST-filen 11.09.2026 (docs/legemiddeldata.md).
  const ANTALL: Record<Entitet, number> = {
    virkestoff: 8639,
    virkestoff_styrke: 7721,
    merkevare: 8962,
    pakning: 10828,
    byttegruppe: 1721,
    interaksjon: 11000,
    interaksjon_ikke_vurdert: 454,
  }
  const fil = (): Uttrekk =>
    Object.fromEntries(
      ENTITETER.map((e) => [
        e,
        Array.from({ length: ANTALL[e] }, (_, i) => ({ fest_id: `${e}-${i + 1}`, tidspunkt: '2026-11-01T00:00:00', data: post(e, i + 1) })),
      ]),
    ) as Uttrekk

  const mal = async (db: PGlite) => {
    await synkroniser(db, fil())
    await db.query('checkpoint')
    const { skrevet, byttet } = await synkroniser(db, fil())
    return {
      rader: Object.values(skrevet).reduce((a, b) => a + b, 0),
      walMB: Math.round(byttet.walBytes / 1e5) / 10,
      ms: Math.round(byttet.ms),
    }
  }

  it('før og etter', async () => {
    const [gammel, ny] = await Promise.all([nyDatabase({ til: ENDRINGEN }), nyDatabase({ til: ENDRINGEN })])
    await kjorMigrasjoner(ny, { bare: [ENDRINGEN] })
    const foer = await mal(gammel)
    const etter = await mal(ny)
    console.log(JSON.stringify({ foer, etter }))
    expect(etter.rader).toBe(0)
  }, 900_000)
})
