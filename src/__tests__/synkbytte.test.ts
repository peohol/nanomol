/**
 * Byttene fra Farmakologiportalen (`fp_fullfor_synk`) og CYPinfo
 * (`cypinfo_fullfor_synk`) etter migrasjonen
 * `fp_og_cypinfo_bytter_bare_endrede_rader`: de gir de samme radene, verdiene,
 * tellingene og føringene i `datakilder.endringer` som utgavene før, men
 * skriver bare radene som er nye, endret, utgått eller kommer tilbake.
 * Uttrekkene er syntetiske. FEST-byttet har samme prøve i
 * `legemiddeldatabytte.test.ts`.
 */
import type { PGlite, Transaction } from '@electric-sql/pglite'
import { beforeAll, describe, expect, it } from 'vitest'
import { kjorMigrasjoner, migrasjonsfiler, nyDatabase } from './hjelp/testdatabase'

const ENDRINGEN = migrasjonsfiler().find((f) => f.endsWith('_fp_og_cypinfo_bytter_bare_endrede_rader.sql'))!

interface Rad {
  id: string
  data: Record<string, unknown>
  raa: Record<string, unknown> | null
}
type Uttrekk = Record<string, Rad[]>

/** Det som skiller de to kildene: skjemaet, ID-kolonnen, typene og hvordan et uttrekk byttes inn. */
interface Kilde {
  navn: string
  skjema: string
  id: string
  entiteter: readonly string[]
  /** En syntetisk rad av typen, med feltene henvisningene og utløserne leser. */
  data(entitet: string, n: number, versjon: number): Record<string, unknown>
  /** Starter en synkronisering, laster inn og gir kallet som bytter inn (kjøres i transaksjonen som måles). */
  forbered(db: PGlite, ut: Uttrekk, parserversjon: number): Promise<{ sql: string; argumenter: unknown[] }>
  avbryt(db: PGlite, synk: number): Promise<void>
}

const startet = async (db: PGlite, funksjon: string) =>
  Number((await db.query<{ id: string }>(`select public.${funksjon}('manuell') as id`)).rows[0]!.id)

const FARMAKOLOGIPORTALEN: Kilde = {
  navn: 'Farmakologiportalen',
  skjema: 'farmakologiportalen',
  id: 'fp_id',
  entiteter: ['analyse', 'enhet', 'institusjon', 'komponent', 'laboratorium', 'provemateriale'],
  data(entitet, n, versjon) {
    const felles = { navn: `Syntetisk ${entitet} ${n}`, versjon }
    if (entitet === 'analyse') return { ...felles, komponent_id: `komponent-${n}`, laboratorium_id: `laboratorium-${n}` }
    if (entitet === 'laboratorium') return { ...felles, institusjon_id: `institusjon-${n}` }
    if (entitet === 'komponent') return { ...felles, gruppe: [] }
    return felles
  },
  async forbered(db, ut, parserversjon) {
    const synk = await startet(db, 'fp_start_synk')
    for (const e of this.entiteter) await db.query('select public.fp_last_inn($1, $2, $3)', [synk, e, JSON.stringify(ut[e])])
    const entiteter = Object.fromEntries(
      this.entiteter.map((e) => [e, { antall: ut[e]!.length, sha256: `sum-${synk}-${e}`, lastet: true, forkastet: 0 }]),
    )
    return { sql: 'select public.fp_fullfor_synk($1, $2) as svar', argumenter: [synk, JSON.stringify({ parserversjon, entiteter, rapport: {} })] }
  },
  avbryt: async (db, synk) => void (await db.query(`select public.fp_avbryt_synk($1, 'for lite')`, [synk])),
}

const CYPINFO: Kilde = {
  navn: 'CYPinfo',
  skjema: 'cypinfo',
  id: 'cypinfo_id',
  entiteter: ['anbefaling', 'genresultat', 'legemiddel'],
  data: (entitet, n, versjon) => ({ navn: `Syntetisk ${entitet} ${n}`, versjon, ...(entitet === 'legemiddel' ? { fest: [] } : {}) }),
  async forbered(db, ut, parserversjon) {
    const synk = await startet(db, 'cypinfo_start_synk')
    const entiteter = Object.fromEntries(this.entiteter.map((e) => [e, { rader: ut[e], forkastet: 0 }]))
    return { sql: 'select public.cypinfo_fullfor_synk($1, $2) as svar', argumenter: [synk, JSON.stringify({ parserversjon, entiteter, kall: 1, rapport: {} })] }
  },
  avbryt: async (db, synk) => void (await db.query(`select public.cypinfo_avbryt_synk($1, 'for lite')`, [synk])),
}

const rad = (k: Kilde, entitet: string, n: number, versjon = 0, svar = 0): Rad => ({
  id: `${entitet}-${n}`,
  data: k.data(entitet, n, versjon),
  raa: { id: n, svar },
})

/** Et uttrekk med radene `fra`–`til` av hver type. */
const uttrekk = (k: Kilde, fra: number, til: number): Uttrekk =>
  Object.fromEntries(k.entiteter.map((e) => [e, Array.from({ length: til - fra + 1 }, (_, i) => rad(k, e, fra + i))]))

/** Radene i hver type som transaksjonen har skrevet. */
async function skrevetI(tx: Transaction, k: Kilde): Promise<Record<string, number>> {
  const ut: Record<string, number> = {}
  for (const e of k.entiteter) {
    const { rows } = await tx.query<{ n: string }>(
      `select count(*) as n from ${k.skjema}.${e} where xmin::text = (pg_current_xact_id()::text::bigint % 4294967296)::text`,
    )
    ut[e] = Number(rows[0]!.n)
  }
  return ut
}

/** Én kjøring: start, last inn og bytt inn. Gir svaret og hvor mange rader hver type fikk skrevet. */
async function synkroniser(db: PGlite, k: Kilde, ut: Uttrekk, parserversjon: number) {
  const kall = await k.forbered(db, ut, parserversjon)
  return db.transaction(async (tx) => {
    const naa = (await tx.query<{ naa: string }>(`select now()::text as naa`)).rows[0]!.naa
    const svar = (await tx.query<{ svar: unknown }>(kall.sql, kall.argumenter)).rows[0]!.svar
    return { naa, svar, skrevet: await skrevetI(tx, k) }
  })
}

/**
 * Alt i tabellene unntatt `sist_sett_synk`, og føringene i endringsloggen for
 * kilden, med tidspunktene som nummeret på kjøringen som satte dem (`tider` er
 * `now()` i hver kjøring).
 */
async function tilstand(db: PGlite, k: Kilde, tider: string[]) {
  const kjoring = (t: string | null | undefined) => (t == null ? null : tider.indexOf(t))
  const ut: Record<string, unknown[]> = {}
  for (const e of k.entiteter) {
    const { rows } = await db.query<Record<string, string | null>>(
      `select ${k.id} as id, data::text as data, raa::text as raa, hash, parserversjon,
              forst_sett_kl::text as forst, sist_endret_kl::text as endret, utgatt_kl::text as utgatt
       from ${k.skjema}.${e} order by 1`,
    )
    ut[e] = rows.map((r) => ({ ...r, forst: kjoring(r.forst), endret: kjoring(r.endret), utgatt: kjoring(r.utgatt) }))
  }
  ut.endringer = (
    await db.query(
      `select synk_id, type, objekt_id, art, niva, etikett, felt, foer::text as foer, etter::text as etter, spor::text as spor
       from datakilder.endringer where kilde = $1 order by synk_id, type, objekt_id, art, niva, felt::text`,
      [k.skjema],
    )
  ).rows
  ut.kjoringer = (await db.query(`select id, status, parserversjon, antall::text as antall from ${k.skjema}.synkroniseringer order by id`)).rows
  return ut
}

/**
 * Uttrekkene etter hverandre, med parserversjonen: første innlasting, samme
 * uttrekk, endringer (nytt innhold, nytt svar fra kilden, to borte, to nye),
 * det utgåtte tilbake, samme uttrekk igjen, og til slutt en ny lesing
 * (parserversjonen) av uendrede rader.
 */
function forlop(k: Kilde): { ut: Uttrekk; parserversjon: number }[] {
  const endret = uttrekk(k, 1, 30)
  for (const e of k.entiteter) {
    const rader = endret[e]!
    rader[2] = rad(k, e, 3, 1) // nytt innhold etter lesingen
    rader[4] = rad(k, e, 5, 0, 1) // nytt svar fra kilden
    rader.splice(10, 2) // to forsvinner
    rader.push(...uttrekk(k, 31, 32)[e]!) // to nye
  }
  const tilbake = uttrekk(k, 1, 32)
  for (const e of k.entiteter) tilbake[e]![2] = endret[e]![2]!
  return [
    { ut: uttrekk(k, 1, 30), parserversjon: 1 },
    { ut: uttrekk(k, 1, 30), parserversjon: 1 },
    { ut: endret, parserversjon: 1 },
    { ut: tilbake, parserversjon: 1 },
    { ut: tilbake, parserversjon: 1 },
    { ut: tilbake, parserversjon: 2 },
  ]
}

describe('byttene fra Farmakologiportalen og CYPinfo', () => {
  let gammel: PGlite
  let ny: PGlite

  beforeAll(async () => {
    ;[gammel, ny] = await Promise.all([nyDatabase({ til: ENDRINGEN }), nyDatabase({ til: ENDRINGEN })])
    await kjorMigrasjoner(ny, { bare: [ENDRINGEN] })
  }, 300_000)

  describe.each([FARMAKOLOGIPORTALEN, CYPINFO])('$navn', (k) => {
    it('har typene databasen har', async () => {
      const { rows } = await ny.query<{ navn: string }>(`select navn from ${k.skjema}.entiteter order by 1`)
      expect(rows.map((r) => r.navn)).toEqual([...k.entiteter])
    })

    it('gir de samme radene, verdiene, tellingene og føringene som før, og skriver bare det som er endret', async () => {
      const tider = { gammel: [] as string[], ny: [] as string[] }
      const skrevet = { gammel: [] as Record<string, number>[], ny: [] as Record<string, number>[] }
      for (const { ut, parserversjon } of forlop(k)) {
        const [a, b] = [await synkroniser(gammel, k, ut, parserversjon), await synkroniser(ny, k, ut, parserversjon)]
        expect(b.svar).toEqual(a.svar)
        tider.gammel.push(a.naa)
        tider.ny.push(b.naa)
        skrevet.gammel.push(a.skrevet)
        skrevet.ny.push(b.skrevet)
        expect(await tilstand(ny, k, tider.ny)).toEqual(await tilstand(gammel, k, tider.gammel))
      }

      const alle = (n: number) => Object.fromEntries(k.entiteter.map((e) => [e, n]))
      // Første innlasting: alt er nytt.
      expect(skrevet.ny[0]).toEqual(alle(30))
      // Samme uttrekk: før ble alle radene skrevet på nytt, nå ingen.
      expect(skrevet.gammel[1]).toEqual(alle(30))
      expect(skrevet.ny[1]).toEqual(alle(0))
      // Endringene: nytt innhold, nytt svar, to utgått og to nye.
      expect(skrevet.ny[2]).toEqual(alle(6))
      expect(skrevet.gammel[2]).toEqual(alle(32))
      // Tilbake: svaret som var endret, og de to som var utgått.
      expect(skrevet.ny[3]).toEqual(alle(3))
      // Samme uttrekk igjen: ingenting.
      expect(skrevet.ny[4]).toEqual(alle(0))
      // Ny lesing: parserversjonen står på raden, så alle skrives én gang, som før.
      expect(skrevet.ny[5]).toEqual(alle(32))
    }, 120_000)

    it('avviser fortsatt et uttrekk som er for lite, og endrer da ingenting', async () => {
      const for_ = await tilstand(ny, k, [])
      const kall = await k.forbered(ny, uttrekk(k, 1, 10), 2)
      await expect(ny.query(kall.sql, kall.argumenter)).rejects.toThrow(/Uttrekket ser ufullstendig ut/)
      await k.avbryt(ny, kall.argumenter[0] as number)
      const etter = await tilstand(ny, k, [])
      // Den avbrutte kjøringen står som feilet; ellers er alt som før.
      expect({ ...etter, kjoringer: etter.kjoringer!.slice(0, -1) }).toEqual(for_)
      expect(etter.kjoringer!.at(-1)).toMatchObject({ status: 'feilet' })
    })
  })
})
