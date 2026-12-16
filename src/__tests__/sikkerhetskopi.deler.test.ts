/**
 * Kopien i deler (`src/drift/sikkerhetskopi/deler.ts`), på ekte Postgres:
 * bitene deles på databasens side, hentes med `COPY` i øyeblikksbildet og
 * legges tilbake slik at tabellene blir like kilden, med identitetskolonner,
 * genererte kolonner og sekvenser. En ny eller endret rad endrer bare biten
 * den ligger i, og en utelatt tabell deles ikke. Hoppes over uten
 * `OUSFAR_POSTGRES_URL` (CI starter Postgres 17, som produksjonen).
 */
import { spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { holdOyeblikksbilde, sporring, sporringer, utelattReferanseSql } from '../drift/sikkerhetskopi/kopi'
import { DELMAL, DELORDEN, delplanSql, delteTabellerSql, henteskript, nyeBiter, sekvensSql, tilbakeskript, type Bit, type DeltTabell, type Sekvens } from '../drift/sikkerhetskopi/deler'
import { DELT_HISTORIKK, EGNE_SKJEMAER_SQL, UTELATTE_TABELLER } from '../drift/sikkerhetskopi/manifest'
import { FINGERAVTRYKK_SQL } from '../drift/sikkerhetskopi/tilpasninger'
import { psql, SERVER, slettDatabaser, url } from './hjelp/ektepostgres'
import { nyDatabase } from './hjelp/migrasjonskjoring'

const STRUKTUR = /* sql */ `
  create table public.revisjoner (
    id bigint generated always as identity primary key,
    tekst text not null,
    lengde int generated always as (length(tekst)) stored,
    laget timestamptz not null default now()
  );
  create table public.par (a int, b text, verdi jsonb, primary key (a, b));
  create table public.direktemeldinger (id bigserial primary key, tekst text not null);
  create table public.uten_nokkel (x int);
`

/** Radene og innholdet i en tabell, som én sum, for å sammenligne kilde og kopi. */
const sum = (db: string, tabell: string) => psql(db, `select count(*) || ':' || coalesce(md5(string_agg(t::text, '|' order by t::text)), '') from ${tabell} t`)

function kjorPsql(db: string, skript: string) {
  const r = spawnSync('psql', ['-X', '-q', '-v', 'ON_ERROR_STOP=1', '--single-transaction', url(db)], { input: skript, encoding: 'utf8' })
  if (r.status !== 0) throw new Error(r.stderr)
}

describe.skipIf(!SERVER)('kopien i deler (ekte Postgres)', () => {
  const kilde = `ousfar_deler_${process.pid}_${Date.now()}`
  const mal = `${kilde}_mal`
  const mappe = mkdtempSync(join(tmpdir(), 'ousfar-deler-test-'))
  const utelatt = ['public.direktemeldinger']

  /** Planen for alle delte tabeller i ett øyeblikksbilde, og bitene hentet til filer. */
  async function ta(hent: boolean, orden: Record<string, string[]> = {}, ogsa: readonly string[] = []) {
    const bilde = await holdOyeblikksbilde(url(kilde))
    try {
      const delte = sporring<DeltTabell>(url(kilde), delteTabellerSql(EGNE_SKJEMAER_SQL, utelatt, orden, ogsa), bilde.navn)
      const plan = delte.flatMap((t) => sporring<Bit>(url(kilde), delplanSql(t), bilde.navn).map((b) => ({ t, b })))
      const sekvenser = sporring<Sekvens>(url(kilde), delte.flatMap((t) => t.sekvenser).map(sekvensSql).join(' union all '), bilde.navn)
      const filer = plan.map((p, i) => ({ ...p, fil: join(mappe, `${Date.now()}-${i}.copy`) }))
      if (hent) kjorPsql(kilde, henteskript(bilde.navn, filer))
      return { delte, plan, filer, sekvenser }
    } finally {
      await bilde.slipp()
    }
  }

  beforeAll(() => {
    psql('postgres', `create database ${kilde};`)
    psql('postgres', `create database ${mal};`)
    psql(kilde, STRUKTUR)
    psql(mal, STRUKTUR)
    // Om lag fem ganger DELMAL tekst, med noen brede rader.
    psql(
      kilde,
      `insert into public.revisjoner (tekst, laget)
         select repeat(md5(g::text), case when g % 500 = 0 then 2000 else 16 end), timestamptz '2026-11-01' + g * interval '1 minute'
         from generate_series(1, ${Math.ceil((5 * DELMAL) / 600)}) g;
       insert into public.par select g, 'b' || g, jsonb_build_object('g', g, 'x', 1.1) from generate_series(1, 300) g;
       insert into public.direktemeldinger (tekst) values ('HEMMELIG-DM-TEKST');
       insert into public.uten_nokkel values (1);`,
    )
  }, 120_000)

  afterAll(() => {
    rmSync(mappe, { recursive: true, force: true })
    slettDatabaser([mal, kilde])
  })

  it('deler bare tabellene med primærnøkkel som ikke er utelatt, med sekvensene og uten de genererte kolonnene', async () => {
    const { delte, plan } = await ta(false)
    expect(delte.map((t) => t.tabell)).toEqual(['public.par', 'public.revisjoner'])
    const rev = delte.find((t) => t.tabell === 'public.revisjoner')!
    expect(rev.kolonner).toEqual(['id', 'tekst', 'laget'])
    expect(rev.sekvenser).toEqual(['public.revisjoner_id_seq'])
    expect(delte.find((t) => t.tabell === 'public.par')!.nokkel).toEqual([
      { navn: 'a', type: 'integer' },
      { navn: 'b', type: 'text' },
    ])
    const biter = plan.filter((p) => p.t.tabell === 'public.revisjoner').map((p) => p.b)
    expect(biter.length).toBeGreaterThanOrEqual(2)
    expect(biter.reduce((s, b) => s + Number(b.rader), 0)).toBe(Number(psql(kilde, 'select count(*) from public.revisjoner')))
    expect(new Set(plan.map((p) => p.b.identitet)).size).toBe(plan.length)
  }, 60_000)

  it('legger bitene tilbake slik at tabellene, de genererte kolonnene og sekvensene blir like kilden', async () => {
    const { filer, sekvenser } = await ta(true)
    kjorPsql(
      mal,
      tilbakeskript(
        filer.map((f) => ({ tabell: f.t.tabell, kolonner: f.t.kolonner, fil: f.fil })),
        sekvenser,
      ),
    )
    for (const t of ['public.revisjoner', 'public.par']) expect(sum(mal, t)).toBe(sum(kilde, t))
    expect(psql(mal, 'select count(*) from public.direktemeldinger')).toBe('0')
    // Neste rad får neste nummer, som i kilden.
    const neste = (db: string) => psql(db, "insert into public.revisjoner (tekst) values ('ny') returning id, lengde")
    expect(neste(mal)).toBe(neste(kilde))
  }, 60_000)

  it('endrer bare biten en ny, endret eller slettet rad ligger i', async () => {
    const for_ = (await ta(false)).plan.map((p) => p.b.identitet)
    const midt = Number(psql(kilde, 'select id from public.revisjoner order by id offset (select count(*) / 2 from public.revisjoner) limit 1'))
    psql(kilde, `update public.revisjoner set tekst = tekst || 'x' where id = ${midt}; delete from public.par where a = 7;`)
    const etter = (await ta(false)).plan.map((p) => p.b.identitet)
    const nye = nyeBiter(
      etter.map((identitet) => ({ identitet })),
      new Set(for_),
    )
    // Én bit i hver tabell (den endrede raden kan flytte en grense og slå sammen to).
    expect(nye.length).toBeGreaterThanOrEqual(2)
    expect(nye.length).toBeLessThanOrEqual(3)
    expect(etter.filter((i) => for_.includes(i)).length).toBeGreaterThanOrEqual(for_.length - 3)
  }, 60_000)

  it('deler i rekkefølgen fra DELORDEN når kolonnene finnes og ikke kan være tomme, legger tilbake likt og lar de andre tabellene være som før', async () => {
    const orden = { 'public.revisjoner': ['laget'], 'public.par': ['finnes_ikke'] }
    const uten = await ta(false)
    const med = await ta(true, orden)
    const rev = med.delte.find((t) => t.tabell === 'public.revisjoner')!
    expect(rev.orden).toEqual([{ navn: 'laget', type: 'timestamp with time zone' }])
    // En kolonne som ikke finnes, gir nøkkelens rekkefølge, og de samme bitene som før.
    expect(med.delte.find((t) => t.tabell === 'public.par')!.orden).toEqual([])
    const identiteter = (p: typeof med.plan, tabell: string) => p.filter((x) => x.t.tabell === tabell).map((x) => x.b.identitet)
    expect(identiteter(med.plan, 'public.par')).toEqual(identiteter(uten.plan, 'public.par'))
    // Rekkefølgen inngår i identiteten.
    expect(identiteter(med.plan, 'public.revisjoner').filter((i) => identiteter(uten.plan, 'public.revisjoner').includes(i))).toEqual([])
    expect(med.plan.find((p) => p.t.tabell === 'public.revisjoner')!.b.fra).toHaveLength(2)

    const mal2 = `${mal}_orden`
    psql('postgres', `create database ${mal2};`)
    try {
      psql(mal2, STRUKTUR)
      kjorPsql(mal2, tilbakeskript(med.filer.map((f) => ({ tabell: f.t.tabell, kolonner: f.t.kolonner, fil: f.fil })), med.sekvenser))
      for (const t of ['public.revisjoner', 'public.par']) expect(sum(mal2, t)).toBe(sum(kilde, t))
    } finally {
      slettDatabaser([mal2])
    }

    // En ny rad med det eldste tidspunktet havner i den første biten i tidsrekkefølge, ikke i den siste.
    const nr = (p: typeof med.plan) => new Map(p.filter((x) => x.t.tabell === 'public.revisjoner').map((x) => [x.b.identitet, x.b.nr]))
    const for_ = nr(med.plan)
    psql(kilde, "insert into public.revisjoner (tekst, laget) values ('eldst', timestamptz '2020-01-01')")
    const etter = nr((await ta(false, orden)).plan)
    expect([...etter].filter(([i]) => !for_.has(i)).map(([, n]) => n)).toEqual([0])
  }, 60_000)

  it('deler migrasjonshistorikken (DELT_HISTORIKK) bare når den er bedt om, og legger den tilbake etter strukturen dens', async () => {
    const historikk = `create schema supabase_migrations;
      create table supabase_migrations.schema_migrations (version text primary key, statements text[], name text);`
    psql(kilde, `${historikk}
      insert into supabase_migrations.schema_migrations select lpad(g::text, 14, '0'), array[repeat('create table x();', 50)], 'm' || g from generate_series(1, 400) g;`)
    try {
      expect((await ta(false)).delte.map((t) => t.tabell)).not.toContain(DELT_HISTORIKK[0])
      const med = await ta(true, {}, DELT_HISTORIKK)
      expect(med.delte.map((t) => t.tabell)).toContain(DELT_HISTORIKK[0])
      const mal3 = `${mal}_historikk`
      psql('postgres', `create database ${mal3};`)
      try {
        // Som i gjenopprett(): historikkens struktur, så bitene dens, i én transaksjon.
        const hist = med.filer.filter((f) => f.t.tabell === DELT_HISTORIKK[0])
        expect(hist.length).toBeGreaterThan(0)
        kjorPsql(mal3, `${historikk}\n${tilbakeskript(hist.map((f) => ({ tabell: f.t.tabell, kolonner: f.t.kolonner, fil: f.fil })), [])}`)
        expect(sum(mal3, DELT_HISTORIKK[0])).toBe(sum(kilde, DELT_HISTORIKK[0]))
      } finally {
        slettDatabaser([mal3])
      }
    } finally {
      psql(kilde, 'drop schema supabase_migrations cascade;')
    }
  }, 60_000)

  it('slår spørringene sammen i så få psql-kall som argumentlengden tillater, og mister ingen rader', () => {
    // Tre spørringer på om lag 60 kB hver: for lange til å stå i ett argument sammen.
    const sqler = [1, 2, 3].map((n) => `select ${n} as n /* ${'x'.repeat(60_000)} */`)
    expect(sporringer<{ n: number }>(url(kilde), sqler).map((r) => r.n)).toEqual([1, 2, 3])
    expect(sporringer(url(kilde), [])).toEqual([])
  })

  it('regner ikke den midlertidige innloggingsrollen kopijobben får, med medlemskap og innstilling, som en tilpasning', () => {
    const rolle = `cli_login_test_${process.pid}`
    const gruppe = `ousfar_test_gruppe_${process.pid}`
    psql(kilde, `create role ${gruppe} nologin; create role ${rolle} login; grant ${gruppe} to ${rolle}; alter role ${rolle} set statement_timeout = '1min';`)
    try {
      const rader = sporring<{ art: string; nokkel: string }>(url(kilde), FINGERAVTRYKK_SQL)
      expect(rader.filter((r) => r.nokkel.includes('cli_login'))).toEqual([])
      // En vanlig rolle er med, så filteret ikke skjuler for mye.
      expect(rader.some((r) => r.art === 'rolle' && r.nokkel === gruppe)).toBe(true)
    } finally {
      psql(kilde, `drop role ${rolle}; drop role ${gruppe};`)
    }
  })

})

describe('det som ikke tas med, i databasen migrasjonene bygger', () => {
  const liste = `array[${Object.keys(UTELATTE_TABELLER).map((t) => `'${t}'`).join(', ')}]::text[]`

  it('finner alle de utelatte tabellene, ingen tabell i kopien viser til dem, og ingen tekst fra direktemeldingene er med', async () => {
    const db = await nyDatabase()
    try {
      const rader = async <T>(sql: string) => (await db.query<T>(sql)).rows
      for (const t of Object.keys(UTELATTE_TABELLER)) expect((await rader<{ r: string | null }>(`select to_regclass('${t}')::text as r`))[0]!.r, t).not.toBeNull()
      expect(await rader(utelattReferanseSql(liste))).toEqual([])
      // Hver tabell om direktemeldinger med en tekstkolonne er utelatt (beslutning 3).
      const tekst = await rader<{ tabell: string }>(`
        select distinct table_schema || '.' || table_name as tabell from information_schema.columns
        where table_name like 'direkte%' and data_type in ('text', 'character varying', 'jsonb', 'json')`)
      for (const { tabell } of tekst) expect(Object.keys(UTELATTE_TABELLER), tabell).toContain(tabell)
      expect(tekst.map((r) => r.tabell)).toContain('public.direktemeldinger')
      // Delingen kan planlegges for hver tabell som deles.
      const delte = (await rader<{ tabell: string; nokkel: { navn: string; type: string }[] }>(delteTabellerSql(EGNE_SKJEMAER_SQL, Object.keys(UTELATTE_TABELLER)))).map((r) => r.tabell)
      expect(delte).toContain('kuratering.grenrevisjoner')
      expect(delte).toContain('public.direktemelding_blokkeringer')
      expect(delte).toContain('public.chatvalg')
      // Som vedtatt (beslutning 3): samtalene og lest-statusen er med, uten meldingene.
      expect(delte).toContain('public.direktesamtaler')
      expect(delte).toContain('public.direktesamtale_status')
      for (const t of Object.keys(UTELATTE_TABELLER)) expect(delte).not.toContain(t)
      // Rekkefølgen i DELORDEN gjelder for hver tabell der, så en endret kolonne merkes her og ikke først i natt.
      const ordnet = await rader<{ tabell: string; orden: { navn: string }[] }>(delteTabellerSql(EGNE_SKJEMAER_SQL, Object.keys(UTELATTE_TABELLER), DELORDEN))
      for (const [t, kolonner] of Object.entries(DELORDEN)) expect(ordnet.find((r) => r.tabell === t)?.orden.map((k) => k.navn), t).toEqual(kolonner)
    } finally {
      await db.close()
    }
  }, 120_000)
})
