/**
 * Fagsidene lest i bolker gir det samme som alle lest i ett, og versjonen av en
 * side endres nøyaktig når svaret for siden endres
 * (20261220081500_stoffsider_i_bolker, #696).
 *
 * Databasen fylles med syntetiske fagsider, publisert og endret igjen i
 * utkastet, og noen av kortene får figurer. Så prøves:
 *
 * - `les_stoffer_utvalg` for alle sidene, bolk for bolk, satt sammen slik
 *   appen gjør det (sidene i rekkefølgen fra `les_stoffsideversjoner`,
 *   referansene én gang, sortert på ID), er lik `stoffsider_som_json` for alle
 *   sidene, uten SVG-en i figurene, tegn for tegn,
 *   for det publiserte som vanlig bruker og for utkastet som systemarkitekt.
 * - Etter hver endring i innholdet er sidene som har fått ny versjon, de
 *   samme som sidene der svaret er endret, verken flere eller færre.
 *
 * `MAAL_STOFFSIDEBOLKER=1` kjører det samme i formen produksjonen hadde
 * 06.11.2026 (128 sider) og skriver ut tidene.
 *
 * Navnene og tekstene er syntetiske. Ingen kliniske verdier inngår.
 */
import type { PGlite } from '@electric-sql/pglite'
import { beforeAll, describe, expect, it } from 'vitest'
import { feilFra, nyDatabase, opprettBruker, som } from './hjelp/testdatabase'
import { PRODUKSJONSFORM, syntetiskeFagsiderSql, type SyntetiskeFagsider } from './hjelp/syntetiskeFagsider'

const MAALER = Boolean(process.env.MAAL_STOFFSIDEBOLKER)
const FORM: SyntetiskeFagsider = MAALER
  ? PRODUKSJONSFORM
  : { sider: 21, elementerPerSide: 6, referanserPerSide: 5, uvedkommendeReferanser: 40, tekstlengde: 80 }
const FIGURER = 20
/** Så mange sider appen ber om i hvert kall (`SIDER_PER_KALL` i `globaltSok.ts`). */
const BOLK = 8
const TILSTANDER = ['publisert', 'utkast'] as const
type Tilstand = (typeof TILSTANDER)[number]

interface Versjon {
  id: string
  slug: string
  versjon: string
}

let db: PGlite
let admin: string
let bruker: string

const les = <T,>(hvem: string | null, sql: string, parametre: unknown[] = []) =>
  som(db, hvem, async (tx) => (await tx.query<T>(sql, parametre)).rows)

async function versjoner(hvem: string, tilstand: Tilstand): Promise<Versjon[]> {
  const [rad] = await les<{ v: Versjon[] }>(hvem, 'select public.les_stoffsideversjoner($1) as v', [tilstand])
  return rad!.v
}

/** Alle sidene i ett kall til `stoffsider_som_json`, med SVG-en i hver figur tømt: fasiten bolkene sammenlignes med. */
async function altIEtt(hvem: string, tilstand: Tilstand): Promise<string> {
  const [rad] = await les<{ tekst: string }>(
    hvem,
    `select public.stoffsider_som_json(coalesce((select array_agg(s.objekt_id) from public.infosider s where s.tilstand = $1), '{}'), $1)::text as tekst`,
    [tilstand],
  )
  return rad!.tekst.replace(/"svg": "(?:[^"\\]|\\.)*"/g, '"svg": ""')
}

/** Bolkene satt sammen i databasen, så sammenligningen gjelder teksten Postgres skriver. */
async function sammensatt(hvem: string, tilstand: Tilstand, bolk: number): Promise<{ tekst: string; kall: number; ms: number[] }> {
  const ider = (await versjoner(hvem, tilstand)).map((v) => v.id)
  return som(db, hvem, async (tx) => {
    await tx.exec('create temp table bolker (i int, svar jsonb) on commit drop')
    const ms: number[] = []
    for (let i = 0; i < ider.length; i += bolk) {
      const start = performance.now()
      await tx.query('insert into bolker select $1::int, public.les_stoffer_utvalg($2, $3::uuid[])', [i, tilstand, ider.slice(i, i + bolk)])
      ms.push(performance.now() - start)
    }
    const { rows } = await tx.query<{ tekst: string }>(`
      with s as (
        select b.i, x.side, x.nr from bolker b cross join lateral jsonb_array_elements(b.svar -> 'sider') with ordinality x(side, nr)
      ),
      r as (
        select distinct on (x.ref ->> 'id') x.ref
        from bolker b cross join lateral jsonb_array_elements(b.svar -> 'referanser') x(ref)
        order by x.ref ->> 'id'
      )
      select jsonb_build_object(
        'sider', coalesce((select jsonb_agg(side order by i, nr) from s), '[]'::jsonb),
        'referanser', coalesce((select jsonb_agg(ref order by (ref ->> 'id')::uuid) from r), '[]'::jsonb)
      )::text as tekst`)
    return { tekst: rows[0]!.tekst, kall: ms.length, ms }
  })
}

/** Versjonen og svaret (som avtrykk) for hver side, slik `hvem` ser dem. */
async function bilde(hvem: string, tilstand: Tilstand): Promise<Map<string, { versjon: string; svar: string }>> {
  const kart = await versjoner(hvem, tilstand)
  const svar = await les<{ id: string; svar: string }>(
    hvem,
    `select x.id::text as id, md5(public.les_stoffer_utvalg($1, array[x.id])::text) as svar from unnest($2::uuid[]) x(id)`,
    [tilstand, kart.map((v) => v.id)],
  )
  const perId = new Map(svar.map((s) => [s.id, s.svar]))
  return new Map(kart.map((v) => [v.id, { versjon: v.versjon, svar: perId.get(v.id)! }]))
}

type Bilder = Record<string, Map<string, { versjon: string; svar: string }>>

async function bilder(): Promise<Bilder> {
  const ut: Bilder = {}
  for (const [navn, hvem] of [['admin', admin], ['bruker', bruker]] as const) {
    for (const tilstand of TILSTANDER) ut[`${navn}/${tilstand}`] = await bilde(hvem, tilstand)
  }
  return ut
}

/** Sidene som er kommet til, falt bort eller endret mellom to bilder, etter hva som er endret. */
function endret(for_: Bilder, etter: Bilder, felt: 'versjon' | 'svar'): Record<string, string[]> {
  return Object.fromEntries(
    Object.keys(for_).map((nokkel) => {
      const a = for_[nokkel]!
      const b = etter[nokkel]!
      return [nokkel, [...new Set([...a.keys(), ...b.keys()])].filter((id) => a.get(id)?.[felt] !== b.get(id)?.[felt]).sort()]
    }),
  )
}

/**
 * Gjør endringen som administrator og kontrollerer at sidene med ny versjon
 * er nøyaktig sidene med nytt svar. Gir sidene som ble endret, per bruker og tilstand.
 */
async function etterEndring(sql: string, parametre: unknown[] = []): Promise<Record<string, string[]>> {
  const for_ = await bilder()
  await som(db, admin, (tx) => tx.query(sql, parametre))
  const etter = await bilder()
  const svar = endret(for_, etter, 'svar')
  expect(endret(for_, etter, 'versjon')).toEqual(svar)
  return svar
}

const PUBLISER = `select public.publiser_utkast(t.objekt_id, t.revisjon) from public.objekttilstander t where t.objekt_id = $1 and t.tilstand = 'utkast'`

let sider: { id: string; slug: string }[]
/** Et kort på den første siden, og en referanse det siterer. */
let kort: string
let referanse: string

beforeAll(async () => {
  db = await nyDatabase()
  admin = await opprettBruker(db, { brukernavn: 'redaktor', fornavn: 'Rita', etternavn: 'Redaktør', rolle: 'admin', systemarkitekt: true, lokalAdmin: true })
  bruker = await opprettBruker(db, { brukernavn: 'leser', fornavn: 'Lars', etternavn: 'Leser', rolle: 'user' })
  await som(db, admin, (tx) => tx.exec(syntetiskeFagsiderSql(FORM)))
  // Figurer i noen av kortene, publisert: SVG-en skal ikke være med i noen av svarene.
  await som(db, admin, (tx) =>
    tx.exec(`
      do $$
      declare
        rad record;
        ny public.objektstatus;
      begin
        for rad in
          select u.objekt_id, u.revisjon, u.innhold
          from public.objektutgaver u
          join public.innholdselementer e on e.objekt_id = u.objekt_id and e.tilstand = 'utkast'
          where u.tilstand = 'utkast' and u.revisjon = u.publisert_revisjon
          order by u.objekt_id
          limit ${FIGURER}
        loop
          ny := public.lagre_utkast(rad.objekt_id, rad.revisjon, jsonb_insert(
            rad.innhold,
            '{data,dokument,content,0}',
            jsonb_build_object(
              'type', 'figur',
              'attrs', jsonb_build_object('svg', '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><title>Syntetisk "figur" \\ ' || rad.objekt_id || '</title><circle r="4"/></svg>', 'bredde', 60),
              'content', jsonb_build_array(jsonb_build_object('type', 'text', 'text', 'Syntetisk bildetekst'))
            )
          ));
          perform public.publiser_utkast(rad.objekt_id, ny.revisjon);
        end loop;
      end $$;`),
  )
  sider = (await db.query<{ id: string; slug: string }>(`select objekt_id as id, slug from public.infosider where tilstand = 'publisert' order by lower(navn)`)).rows
  const { rows } = await db.query<{ kort: string; referanse: string }>(
    `select e.objekt_id as kort, k.referanse_id as referanse
     from public.innholdselementer e
     join public.referansekoblinger k on k.objekt_id = e.objekt_id and k.tilstand = 'publisert'
     join public.objekttilstander u on u.objekt_id = e.objekt_id and u.tilstand = 'utkast'
     join public.objekttilstander p on p.objekt_id = e.objekt_id and p.tilstand = 'publisert' and p.revisjon = u.revisjon
     where e.infoside_id = $1 and e.tilstand = 'publisert'
     order by e.objekt_id, k.referanse_id limit 1`,
    [sider[0]!.id],
  )
  kort = rows[0]!.kort
  referanse = rows[0]!.referanse
}, 900_000)

describe('fagsidene lest i bolker', () => {
  it('har figurer i det publiserte, og ingen SVG i svarene', async () => {
    const [n] = (
      await db.query<{ figurer: number }>(
        `select count(*)::int as figurer from public.objektutgaver u where u.tilstand = 'publisert' and u.innhold::text like '%"type": "figur"%'`,
      )
    ).rows
    expect(n!.figurer).toBe(FIGURER)
    const { tekst } = await sammensatt(bruker, 'publisert', BOLK)
    expect(tekst.match(/"type": "figur"/g)).toHaveLength(FIGURER)
    expect(tekst.match(/"svg": ""/g)).toHaveLength(FIGURER)
    expect(tekst).not.toContain('<svg')
    expect(tekst).toContain('Syntetisk bildetekst')
  })

  it.each([
    ['publisert', 'bruker'],
    ['publisert', 'admin'],
    ['utkast', 'admin'],
    ['utkast', 'bruker'],
  ] as const)('gir satt sammen det samme som alle sidene lest i ett, tegn for tegn (%s, %s)', async (tilstand, hvem) => {
    const id = hvem === 'admin' ? admin : bruker
    const start = performance.now()
    const hele = await altIEtt(id, tilstand)
    const heleMs = performance.now() - start
    for (const bolk of [1, BOLK, 25]) {
      const deler = await sammensatt(id, tilstand, bolk)
      expect(deler.tekst === hele, `bolker à ${bolk}`).toBe(true)
      if (MAALER) {
        const sum = deler.ms.reduce((a, b) => a + b, 0)
        console.log(
          `${tilstand}/${hvem}: alt i ett ${heleMs.toFixed(0)} ms (${(hele.length / 1e6).toFixed(1)} MB); ` +
            `bolker à ${bolk}: ${deler.kall} kall, sum ${sum.toFixed(0)} ms, lengste ${Math.max(...deler.ms).toFixed(0)} ms`,
        )
      }
    }
    const ventet = tilstand === 'utkast' && hvem === 'bruker' ? 0 : FORM.sider
    expect((JSON.parse(hele) as { sider: unknown[] }).sider).toHaveLength(ventet)
  })

  it('gir versjonene i samme rekkefølge som sidene, og like for alle som ser det samme', async () => {
    for (const tilstand of TILSTANDER) {
      const kart = await versjoner(admin, tilstand)
      const { sider: alle } = JSON.parse(await altIEtt(admin, tilstand)) as { sider: { stoff: { id: string; slug: string } }[] }
      expect(kart.map(({ id, slug }) => ({ id, slug }))).toEqual(alle.map((s) => ({ id: s.stoff.id, slug: s.stoff.slug })))
      for (const v of kart) expect(v.versjon).toMatch(/^[0-9a-f]{32}$/)
    }
    expect(await versjoner(bruker, 'publisert')).toEqual(await versjoner(admin, 'publisert'))
    expect(await versjoner(bruker, 'utkast')).toEqual([])
    // Utkastet er endret etter publiseringen på noen av sidene, og bare der er versjonen en annen.
    const publisert = new Map((await versjoner(admin, 'publisert')).map((v) => [v.id, v.versjon]))
    const ulike = (await versjoner(admin, 'utkast')).filter((v) => publisert.get(v.id) !== v.versjon)
    expect(ulike.length).toBeGreaterThan(0)
  })

  it('avviser flere enn 25 sider i ett kall, og gir ingenting for ingen eller ukjente sider', async () => {
    const mange = Array.from({ length: 26 }, () => crypto.randomUUID())
    expect(await feilFra(() => les(bruker, 'select public.les_stoffer_utvalg($1, $2::uuid[])', ['publisert', mange]))).toMatchObject({ code: '22023' })
    for (const ider of [[], [crypto.randomUUID()], null]) {
      const [rad] = await les<{ svar: unknown }>(bruker, 'select public.les_stoffer_utvalg($1, $2::uuid[]) as svar', ['publisert', ider])
      expect(rad!.svar).toEqual({ sider: [], referanser: [] })
    }
  })

  it('kan bare kalles av innloggede, og kjører som den som kaller', async () => {
    const { rows } = await db.query<{ funksjon: string; prosecdef: boolean; acl: string }>(
      `select p.proname as funksjon, p.prosecdef, p.proacl::text as acl from pg_proc p
       where p.oid in ('public.les_stoffsideversjoner(public.objekttilstand)'::regprocedure, 'public.les_stoffer_utvalg(public.objekttilstand, uuid[])'::regprocedure)
       order by 1`,
    )
    expect(rows).toEqual([
      { funksjon: 'les_stoffer_utvalg', prosecdef: false, acl: '{postgres=X/postgres,authenticated=X/postgres}' },
      { funksjon: 'les_stoffsideversjoner', prosecdef: false, acl: '{postgres=X/postgres,authenticated=X/postgres}' },
    ])
    expect(await feilFra(() => les(null, 'select public.les_stoffsideversjoner($1)', ['publisert']))).toMatchObject({ code: '42501' })
    expect(await feilFra(() => les(null, 'select public.les_stoffer_utvalg($1, $2::uuid[])', ['publisert', []]))).toMatchObject({ code: '42501' })
  })
})

describe('versjonen av en fagside', () => {
  it('regnes ut ved å lese hver tabell én gang, ikke med ett oppslag per kort og referanse (#696)', async () => {
    const forklar = (hvem: string) =>
      som(db, hvem, async (tx) => {
        // Mål bare lesingen, ikke det en ny økt leser av katalogen første gang.
        await tx.query(`select public.les_stoffsideversjoner('publisert')`)
        const { rows } = await tx.query<{ 'QUERY PLAN': { Plan: { 'Shared Hit Blocks': number; 'Shared Read Blocks': number } }[] }>(
          `explain (analyze, buffers, format json) select public.les_stoffsideversjoner('publisert')`,
        )
        const plan = rows[0]!['QUERY PLAN'][0]!.Plan
        return plan['Shared Hit Blocks'] + plan['Shared Read Blocks']
      })
    const [n] = (await db.query<{ utgaver: number }>(`select count(*)::int as utgaver from public.objekttilstander where tilstand = 'publisert'`)).rows
    // Ett oppslag i en indeks er minst to blokker, og hver utgave ble slått opp to ganger.
    for (const hvem of [bruker, admin]) expect(await forklar(hvem)).toBeLessThan(2 * n!.utgaver)
  })

  const [a, b] = [0, 1]

  it('endres i utkastet når et kort endres, og i det publiserte først når det publiseres', async () => {
    const utkast = await etterEndring(
      `select public.lagre_utkast(u.objekt_id, u.revisjon, jsonb_set(u.innhold, '{data,tittel}', '"Endret syntetisk kort"'))
       from public.objektutgaver u where u.objekt_id = $1 and u.tilstand = 'utkast'`,
      [kort],
    )
    expect(utkast).toEqual({ 'admin/publisert': [], 'admin/utkast': [sider[a]!.id], 'bruker/publisert': [], 'bruker/utkast': [] })

    const publisert = await etterEndring(PUBLISER, [kort])
    // I utkastet endres den publiserte revisjonen som står ved kortet.
    expect(publisert).toEqual({ 'admin/publisert': [sider[a]!.id], 'admin/utkast': [sider[a]!.id], 'bruker/publisert': [sider[a]!.id], 'bruker/utkast': [] })
  })

  it('endres for alle sidene som siterer en referanse, når referansen endres', async () => {
    // Den andre siden siterer nå også referansen fra den første.
    const sitering = await etterEndring(
      `with ny as (
         select public.lagre_utkast(u.objekt_id, u.revisjon, jsonb_set(u.innhold, '{panelreferanser,dosering}', (u.innhold #> '{panelreferanser,dosering}') || to_jsonb($2::text))) as s
         from public.objektutgaver u where u.objekt_id = $1 and u.tilstand = 'utkast'
       )
       select public.publiser_utkast($1, (ny.s).revisjon) from ny`,
      [sider[b]!.id, referanse],
    )
    expect(sitering['bruker/publisert']).toEqual([sider[b]!.id])

    const begge = [sider[a]!.id, sider[b]!.id].sort()
    const endring = await etterEndring(
      `with ny as (
         select public.lagre_utkast(u.objekt_id, u.revisjon, u.innhold || '{"tittel": "Endret syntetisk kilde"}') as s
         from public.objektutgaver u where u.objekt_id = $1 and u.tilstand = 'utkast'
       )
       select public.publiser_utkast($1, (ny.s).revisjon) from ny`,
      [referanse],
    )
    expect(endring).toEqual({ 'admin/publisert': begge, 'admin/utkast': begge, 'bruker/publisert': begge, 'bruker/utkast': [] })
  })

  it('endres når siden får nytt navn, et nytt kort eller mister et kort', async () => {
    const navn = await etterEndring(
      `with ny as (
         select public.lagre_utkast(u.objekt_id, u.revisjon, u.innhold || '{"navn": "Aaa syntetisk omdøpt"}') as s
         from public.objektutgaver u where u.objekt_id = $1 and u.tilstand = 'utkast'
       )
       select public.publiser_utkast($1, (ny.s).revisjon) from ny`,
      [sider[b]!.id],
    )
    expect(navn['bruker/publisert']).toEqual([sider[b]!.id])
    // Siden står nå først, også i versjonene.
    expect((await versjoner(bruker, 'publisert'))[0]!.id).toBe(sider[b]!.id)

    const nytt = await etterEndring(
      `with ny as (
         select public.opprett_utkast('innholdselement', jsonb_build_object(
           'infoside', $1::uuid, 'panel', 'farmakokinetikk', 'posisjon', 2000, 'elementtype', 'kinetikkort',
           'data', jsonb_build_object('tittel', 'Nytt syntetisk kort', 'dokument', jsonb_build_object('type', 'doc', 'content', jsonb_build_array()))
         )) as s
       )
       select public.publiser_utkast((ny.s).id, (ny.s).revisjon) from ny`,
      [sider[a]!.id],
    )
    expect(nytt['bruker/publisert']).toEqual([sider[a]!.id])

    const fjernet = await etterEndring(
      `with ny as (
         select public.lagre_utkast(u.objekt_id, u.revisjon, u.innhold || '{"panel": "fjernet"}') as s
         from public.objektutgaver u where u.objekt_id = $1 and u.tilstand = 'utkast'
       )
       select public.publiser_utkast($1, (ny.s).revisjon) from ny`,
      [kort],
    )
    expect(fjernet['bruker/publisert']).toEqual([sider[a]!.id])
  })

  it('står når noe uvedkommende endres', async () => {
    const usitert = await etterEndring(
      `with ny as (
         select public.opprett_utkast('referanse', '{"tittel": "Usitert, ny", "forfattere": "Testesen T", "aar": "2026", "lenke": ""}') as s
       )
       select public.publiser_utkast((ny.s).id, (ny.s).revisjon) from ny`,
    )
    expect(Object.values(usitert).flat()).toEqual([])
  })
})
