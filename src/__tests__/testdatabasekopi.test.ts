/**
 * Testdatabasene bygges fra migrasjonene én gang per grunnlag og gjenbrukes
 * som kopier (`nyDatabase`, `docs/testing.md`). Her kontrolleres at en kopi er
 * den samme databasen som en bygd fra grunnen av, at hver kopi står for seg,
 * og at et endret grunnlag gir en ny nøkkel.
 */
import type { PGlite } from '@electric-sql/pglite'
import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { BYGGEKODE, grunnlagsdatabase, grunnlagsnokkel, kjorMigrasjoner, migrasjonsfiler, nyDatabase } from './hjelp/testdatabase'

/**
 * Det en test kan merke av en database: strukturen med rettigheter,
 * radsikkerhet, funksjoner, triggere og regler, antall rader i hver tabell og
 * innstillingene. Innholdet i radene sammenlignes ikke, fordi tidspunkter og
 * tilfeldige id-er blir andre for hver bygging.
 */
async function avtrykk(db: PGlite): Promise<Record<string, string[]>> {
  const liste = async (sql: string) => (await db.query<{ v: string }>(sql)).rows.map((r) => r.v)
  const egne = `n.nspname not in ('pg_catalog', 'information_schema', 'pg_toast')`
  return {
    relasjoner: await liste(`
      select n.nspname || '.' || c.relname || ' ' || c.relkind::text || ' rls=' || c.relrowsecurity::text || ' ' || coalesce(c.relacl::text, '') as v
      from pg_class c join pg_namespace n on n.oid = c.relnamespace where ${egne} order by 1`),
    kolonner: await liste(`
      select c.oid::regclass::text || '.' || a.attname || ' ' || format_type(a.atttypid, a.atttypmod) || ' ' || a.attnotnull::text
        || ' ' || coalesce(pg_get_expr(d.adbin, d.adrelid), '') || ' ' || coalesce(a.attacl::text, '') as v
      from pg_attribute a join pg_class c on c.oid = a.attrelid join pg_namespace n on n.oid = c.relnamespace
      left join pg_attrdef d on d.adrelid = a.attrelid and d.adnum = a.attnum
      where ${egne} and a.attnum > 0 and not a.attisdropped order by 1`),
    funksjoner: await liste(`
      select p.oid::regprocedure::text || ' ' || md5(pg_get_functiondef(p.oid)) || ' ' || coalesce(p.proacl::text, '') as v
      from pg_proc p join pg_namespace n on n.oid = p.pronamespace where ${egne} and p.prokind in ('f', 'p') order by 1`),
    regler: await liste(`
      select polrelid::regclass::text || ' ' || polname || ' ' || polcmd::text || ' ' || coalesce(pg_get_expr(polqual, polrelid), '')
        || ' ' || coalesce(pg_get_expr(polwithcheck, polrelid), '') as v from pg_policy order by 1`),
    triggere: await liste(`select tgrelid::regclass::text || ' ' || pg_get_triggerdef(oid) as v from pg_trigger where not tgisinternal order by 1`),
    skranker: await liste(`select conrelid::regclass::text || ' ' || conname || ' ' || pg_get_constraintdef(oid) as v from pg_constraint order by 1`),
    rader: await liste(`
      select format('%I.%I', table_schema, table_name) || ' ' ||
        (xpath('/row/n/text()', query_to_xml(format('select count(*) as n from %I.%I', table_schema, table_name), false, true, '')))[1]::text as v
      from information_schema.tables where table_type = 'BASE TABLE' and table_schema not in ('pg_catalog', 'information_schema') order by 1`),
    // Det som avviker fra standarden; standardene til et tillegg (som plpgsql) står først der når tillegget er lastet.
    innstillinger: await liste(`select name || '=' || setting || ' ' || source as v from pg_settings where source <> 'default' order by 1`),
  }
}

describe('ferdig bygde testdatabaser', { timeout: 120_000 }, () => {
  it('er den samme databasen som en bygd fra grunnen av', async () => {
    const fraGrunnen = await grunnlagsdatabase()
    await kjorMigrasjoner(fraGrunnen)
    // Første kall kan bygge og lagre; det andre er alltid en kopi.
    await nyDatabase()
    const kopi = await nyDatabase()
    expect(await avtrykk(kopi)).toEqual(await avtrykk(fraGrunnen))
  })

  it('står hver for seg: det én test endrer, ser ikke de andre', async () => {
    const a = await nyDatabase()
    await a.exec(`create table public.bare_i_a (id int); insert into storage.buckets (id, name) values ('bare-i-a', 'bare-i-a')`)
    const b = await nyDatabase()
    const { rows } = await b.query<{ tabell: string | null; botter: number }>(
      `select to_regclass('public.bare_i_a')::text as tabell,
        (select count(*)::int from storage.buckets where id = 'bare-i-a') as botter`,
    )
    expect(rows).toEqual([{ tabell: null, botter: 0 }])
  })

  it('får ny nøkkel når en migrasjon, rekkefølgen eller grensen endres', () => {
    const filer = migrasjonsfiler()
    const nokkel = grunnlagsnokkel('migrert-alle', filer)
    expect(grunnlagsnokkel('migrert-alle', filer)).toBe(nokkel)
    expect(grunnlagsnokkel('migrert-alle', filer.slice(0, -1))).not.toBe(nokkel)
    expect(grunnlagsnokkel('migrert-alle', [...filer].reverse())).not.toBe(nokkel)
    expect(grunnlagsnokkel(`migrert-${filer.at(-1)}`, filer)).not.toBe(nokkel)
  })

  it('tar med all prosjektkode byggingen bruker i nøkkelen', () => {
    // Hver relativ import i byggekoden må selv være byggekode, ellers kunne en
    // endring der gi en annen database uten at kopien ble bygd på nytt.
    for (const fil of BYGGEKODE) {
      const kilde = readFileSync(fil, 'utf8')
      for (const [, sti] of kilde.matchAll(/^import [^'"]*['"](\.[^'"]+)['"]/gm)) {
        const mal = resolve(dirname(fil), sti!)
        expect(BYGGEKODE.some((b) => b === mal || b === `${mal}.ts`), `${fil} importerer ${sti}`).toBe(true)
      }
    }
  })
})
