/**
 * Oppslaget som viser hvilken definisjon av en databasefunksjon som gjelder
 * (`npm run db:vis`, `src/drift/dbvis.ts`). Definisjonen hentes fra en
 * database bygd av migrasjonene; den siste delen her holder det teksten sier,
 * likt med den databasen.
 */
import type { PGlite } from '@electric-sql/pglite'
import { readdirSync, readFileSync } from 'node:fs'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import {
  alleDefinisjoner,
  DATABASEFUNKSJONER,
  flereDefinisjoner,
  gjeldende,
  gjeldendeUtgaver,
  historikk,
  kallere,
  kropp,
  omskrivere,
  oppslag,
  sisteDefinisjon,
  type Databasefunksjon,
  type Kilde,
} from '../drift/dbvis'
import { nyDatabase } from './hjelp/testdatabase'

const FILER: Kilde[] = [
  {
    fil: '20260101000000_grunnmur.sql',
    innhold: `-- create function public.ikke_en_funksjon() står bare i en kommentar
create function public.teller(a int)
returns int language sql as $$ select a + 1 $$;

create function intern.hjelper(x numeric(10, 2) default round(1.5, 1), y text default 'a')
returns text
language plpgsql
as $kropp$
begin
  return public.teller(1)::text || ';';
end
$kropp$;

create function public.gammel() returns boolean language sql as 'select true';

create function intern.med_kommentar()
returns trigger
language plpgsql
set search_path = ''
-- Tabellene har ingen statistikk; planleggeren gjetter.
set enable_nestloop = off
as $$
begin
  return null;
end
$$;

create function gammelt.a() returns int language sql as $$ select 1 $$;
create function gammelt.b() returns int language sql as $$ select 2 $$;
create function intern.sitat() returns text language sql set search_path = '' as 'select ''a;b''';
`,
  },
  {
    fil: '20260201000000_endring.sql',
    innhold: `  CREATE OR REPLACE FUNCTION public.teller(a int)
returns int language sql as $$ select a + 2 $$;
drop function public.gammel();
create function public.teller(a int, b int) returns int language sql as $$ select a + b $$;
`,
  },
  // Filene leses i den rekkefølgen de kjøres, uansett rekkefølgen de gis i.
  { fil: '20260115000000_mellom.sql', innhold: `create or replace function public.teller(a int)\nreturns int language sql as $$ select a $$;\n` },
  {
    fil: '20260301000000_senere.sql',
    innhold: `-- Endringer som ikke er en ny definisjon.
alter function intern.med_kommentar() security definer;
alter function intern.hjelper(numeric, text) rename to hjelper_v1;
create function intern.hjelper(x numeric, y text) returns text language sql as $$ select y $$;
drop schema gammelt cascade;
create function public.x1() returns int language sql as $$ select 1 $$;
create function public.x2(a int) returns int language sql as $$ select a $$;
drop function if exists public.x1(), public.x2(int);
create function ny() returns int language sql as $$ select 1 $$;
alter function ny() set schema intern;
do $$ begin execute (select replace(pg_get_functiondef('intern.sitat'::regproc), 'a;b', 'c')); end $$;
`,
  },
]

const alle = alleDefinisjoner(FILER)

describe('siste definisjon i teksten', () => {
  it('er den siste i den rekkefølgen migrasjonene kjøres, med fil og linje', () => {
    expect(historikk(alle, 'public.teller').map((d) => `${d.fil}:${d.linje}`)).toEqual([
      '20260101000000_grunnmur.sql:2',
      '20260115000000_mellom.sql:1',
      '20260201000000_endring.sql:1',
      '20260201000000_endring.sql:4',
    ])
    expect(sisteDefinisjon(alle, 'intern.med_kommentar')).toMatchObject({ fil: '20260101000000_grunnmur.sql', linje: 16, slag: 'definert' })
  })

  it('gir hele setningen, også når kroppen eller en kommentar foran den inneholder semikolon', () => {
    const hjelper = historikk(alle, 'intern.hjelper_v1')[0]
    expect(hjelper?.tekst).toMatch(/^create function intern\.hjelper\([\s\S]*\$kropp\$;$/)
    expect(hjelper?.argumenter).toBe(`x numeric(10, 2) default round(1.5, 1), y text default 'a'`)
    expect(historikk(alle, 'public.gammel')[0]?.tekst).toBe(`create function public.gammel() returns boolean language sql as 'select true';`)
    const medKommentar = sisteDefinisjon(alle, 'intern.med_kommentar')?.tekst ?? ''
    expect(medKommentar).toContain('set enable_nestloop = off')
    expect(medKommentar).toMatch(/return null;\nend\n\$\$;$/)
  })

  it('skiller utgaver med ulikt antall argumenter, og en ny definisjon erstatter bare sin egen', () => {
    expect(gjeldendeUtgaver(alle, 'public.teller').map((u) => [u.definert.argumenter, u.definert.tekst.includes('a + 2') || u.definert.tekst.includes('a + b')])).toEqual([
      ['a int', true],
      ['a int, b int', true],
    ])
  })

  it('er borte når funksjonen sist ble fjernet, alene, sammen med andre eller med skjemaet sitt', () => {
    expect(sisteDefinisjon(alle, 'public.gammel')).toBeNull()
    expect(historikk(alle, 'public.gammel').map((d) => d.slag)).toEqual(['definert', 'fjernet'])
    expect(sisteDefinisjon(alle, 'public.finnes_ikke')).toBeNull()
    expect(alle.some((d) => d.funksjon === 'public.ikke_en_funksjon')).toBe(false)
    // `drop function a(), b(int)` fjerner begge.
    expect(sisteDefinisjon(alle, 'public.x1')).toBeNull()
    expect(sisteDefinisjon(alle, 'public.x2')).toBeNull()
    // `drop schema … cascade` tar funksjonene i skjemaet, og står i historikken deres.
    expect([...gjeldende(alle).keys()].filter((f) => f.startsWith('gammelt.'))).toEqual([])
    expect(historikk(alle, 'gammelt.a').map((d) => `${d.slag} ${d.funksjon}`)).toEqual(['definert gammelt.a', 'fjernet gammelt.*'])
  })

  it('følger en funksjon som får nytt navn eller skjema, og tar med alter function i historikken', () => {
    // Den gamle definisjonen lever videre under det nye navnet; det gamle navnet har fått en ny.
    expect(gjeldendeUtgaver(alle, 'intern.hjelper_v1').map((u) => [u.definert.funksjon, u.definert.linje, u.endret.map((e) => e.slag)])).toEqual([['intern.hjelper', 5, ['omdopt']]])
    expect(sisteDefinisjon(alle, 'intern.hjelper')).toMatchObject({ fil: '20260301000000_senere.sql', linje: 4 })
    expect(historikk(alle, 'intern.hjelper_v1').map((d) => d.slag)).toEqual(['definert', 'omdopt', 'definert'])
    // Uten skjema i setningen er det `public`; `set schema` flytter den.
    expect(gjeldendeUtgaver(alle, 'intern.ny').map((u) => u.definert.funksjon)).toEqual(['public.ny'])
    expect(sisteDefinisjon(alle, 'public.ny')).toBeNull()
    // En egenskap satt etterpå følger utgaven.
    expect(gjeldendeUtgaver(alle, 'intern.med_kommentar')[0]?.endret.map((e) => [e.slag, e.linje, e.tekst])).toEqual([
      ['endret', 2, 'alter function intern.med_kommentar() security definer;'],
    ])
  })

  it('finner funksjonen uten skjema og uavhengig av store og små bokstaver', () => {
    expect(sisteDefinisjon(alle, 'MED_KOMMENTAR')?.funksjon).toBe('intern.med_kommentar')
    expect(sisteDefinisjon(alle, 'public.med_kommentar')).toBeNull()
  })

  it('lister funksjonene som er definert flere ganger, de med flest først', () => {
    expect(flereDefinisjoner(alle).map((f) => [f.funksjon, f.antall, f.siste.fil])).toEqual([
      ['public.teller', 4, '20260201000000_endring.sql'],
      ['intern.hjelper', 2, '20260301000000_senere.sql'],
    ])
  })

  it('leser kroppen mellom dollarmerker og i apostrofer, ikke strenger foran den', () => {
    expect(kropp(sisteDefinisjon(alle, 'public.teller')?.tekst ?? '')).toBe(' select a + b ')
    expect(kropp(sisteDefinisjon(alle, 'intern.med_kommentar')?.tekst ?? '')).toBe('\nbegin\n  return null;\nend\n')
    expect(kropp(sisteDefinisjon(alle, 'intern.sitat')?.tekst ?? '')).toBe(`select 'a;b'`)
    expect(kropp('create function a() returns int return 1;')).toBeNull()
  })
})

describe('oppslaget mot databasen', () => {
  const funksjon = (navn: string, tekstkropp: string, argumenter = '', antall = 0): Databasefunksjon => ({
    funksjon: navn,
    argumenter,
    antall,
    kropp: tekstkropp,
    definisjon: `CREATE OR REPLACE FUNCTION ${navn}(${argumenter}) … ${tekstkropp}`,
  })
  const database = [
    funksjon('intern.med_kommentar', '\nbegin\n  return null;\nend\n'),
    funksjon('intern.hjelper_v1', '\nbegin\n  return public.teller(1)::text || \';\';\nend\n', 'x numeric, y text', 2),
    funksjon('intern.hjelper', ' select y ', 'x numeric, y text', 2),
    funksjon('intern.sitat', `select 'c'`),
    funksjon('public.teller', ' select a + 2 ', 'a integer', 1),
    funksjon('public.teller', ' select a + b ', 'a integer, b integer', 2),
    funksjon('auth.uid', 'select 1'),
  ]

  it('gir databasens definisjon med stedet den sist ble definert, per utgave', () => {
    expect(oppslag(alle, database, 'public.teller').map((o) => [o.database.argumenter, o.definert?.fil, o.definert?.linje, o.omskrevet])).toEqual([
      ['a integer', '20260201000000_endring.sql', 1, false],
      ['a integer, b integer', '20260201000000_endring.sql', 4, false],
    ])
    expect(oppslag(alle, database, 'gammel')).toEqual([])
  })

  it('viser endringene som er gjort etter definisjonen, og følger et nytt navn', () => {
    expect(oppslag(alle, database, 'intern.med_kommentar')[0]).toMatchObject({ definert: { linje: 16 }, endret: [{ slag: 'endret', fil: '20260301000000_senere.sql' }], omskrevet: false })
    expect(oppslag(alle, database, 'hjelper_v1')[0]).toMatchObject({ definert: { funksjon: 'intern.hjelper', linje: 5 }, endret: [{ slag: 'omdopt' }], omskrevet: false })
  })

  it('sier fra når kroppen i databasen er en annen enn i den siste definisjonen, og hvilke migrasjoner som kan ha skrevet den om', () => {
    const sitat = oppslag(alle, database, 'intern.sitat')[0]
    expect(sitat).toMatchObject({ definert: { fil: '20260101000000_grunnmur.sql' }, omskrevet: true })
    expect(omskrivere(FILER, sitat?.definert?.fil ?? '')).toEqual(['20260301000000_senere.sql'])
    expect(omskrivere(FILER, '20260301000000_senere.sql')).toEqual([])
  })

  it('sier at en funksjon ikke er definert i migrasjonene når den ikke står der', () => {
    expect(oppslag(alle, database, 'auth.uid')[0]).toMatchObject({ definert: null, endret: [], omskrevet: false })
  })

  it('viser hvem som kaller funksjonen i databasen', () => {
    expect(kallere(database, 'public.teller')).toEqual(['intern.hjelper_v1'])
    expect(kallere(database, 'intern.hjelper')).toEqual([])
  })
})

describe('mot migrasjonene i repoet og databasen bygd av dem', () => {
  const mappe = new URL('../../supabase/migrations/', import.meta.url)
  const filer = readdirSync(mappe).filter((f) => f.endsWith('.sql')).map((fil) => ({ fil, innhold: readFileSync(new URL(fil, mappe), 'utf8') }))
  const ekte = alleDefinisjoner(filer)
  /** Skjemaene Supabase har på plass før migrasjonene; funksjonene der står ikke i teksten. */
  const SUPABASE = new Set(['auth', 'storage', 'extensions', 'cron', 'net', 'vault', 'realtime'])
  const skjema = (funksjon: string) => funksjon.slice(0, funksjon.indexOf('.'))
  let db: PGlite
  let database: Databasefunksjon[]

  beforeAll(async () => {
    db = await nyDatabase()
    database = (await db.query<Databasefunksjon>(DATABASEFUNKSJONER)).rows
  }, 120_000)

  afterAll(async () => {
    await db.close()
  })

  const ett = (sok: string) => {
    const svar = oppslag(ekte, database, sok)
    expect(svar.map((o) => o.database.funksjon), sok).toHaveLength(1)
    return svar[0]!
  }

  it('peker på riktig linje i en kjent migrasjon', () => {
    // Migrasjoner endres aldri, så linja står: `create or replace function public.mine_varsler()`.
    expect(historikk(ekte, 'public.mine_varsler').map((d) => `${d.fil}:${d.linje}`)).toContain('20261215040000_personal_diskusjoner.sql:763')
  })

  it('finner i teksten hver funksjon som finnes i databasen, og ingen som ikke finnes der', () => {
    // Feiler denne, bruker en migrasjon en setning `tolk` i src/drift/dbvis.ts ikke leser
    // (eller lager en funksjon med `execute`). Oppslaget viser fortsatt databasens definisjon,
    // men historikken blir ufullstendig: lær `tolk` setningen.
    const utenTekst = database.filter((f) => !SUPABASE.has(skjema(f.funksjon)) && oppslag(ekte, database, f.funksjon).some((o) => o.definert === null))
    expect(utenTekst.map((f) => `${f.funksjon}(${f.argumenter})`)).toEqual([])
    const iDatabasen = new Map<string, number>()
    for (const f of database) iDatabasen.set(f.funksjon, (iDatabasen.get(f.funksjon) ?? 0) + 1)
    const avvik = [...gjeldende(ekte)].filter(([funksjon, utgaver]) => iDatabasen.get(funksjon) !== utgaver.length).map(([funksjon, utgaver]) => `${funksjon}: ${utgaver.length} i teksten, ${iDatabasen.get(funksjon) ?? 0} i databasen`)
    expect(avvik).toEqual([])
  })

  it('har samme kropp i teksten som i databasen for hver funksjon som ikke er merket som omskrevet', () => {
    let sammenlignet = 0
    for (const f of database) {
      for (const o of oppslag(ekte, database, f.funksjon).filter((x) => x.database === f && x.definert && !x.omskrevet)) {
        const tekstkropp = kropp(o.definert!.tekst)
        if (tekstkropp === null) continue
        expect(tekstkropp.replace(/\r\n/g, '\n'), `${f.funksjon} ${o.definert!.fil}:${o.definert!.linje}`).toBe(f.kropp.replace(/\r\n/g, '\n'))
        sammenlignet++
      }
    }
    expect(sammenlignet).toBeGreaterThan(1300)
  })

  it('viser en egenskap som er satt med alter function etter definisjonen', () => {
    const o = ett('intern.kontroller_innholdsendring')
    expect(o.definert).toMatchObject({ fil: '20261016051000_kurateringsgrener.sql', linje: 172 })
    expect(o.definert?.tekst).not.toMatch(/security definer/i)
    expect(o.endret.map((e) => `${e.fil}:${e.linje}`)).toEqual(['20261021034024_utsatte_kontroller_som_eier.sql:17'])
    expect(o.database.definisjon).toMatch(/SECURITY DEFINER/)
  })

  it('kutter ikke definisjonen ved et semikolon i en kommentar foran kroppen', () => {
    for (const funksjon of ['datakilder.pubchem_forbindelse_endret', 'datakilder.fp_etter_bytte', 'datakilder.cypinfo_etter_bytte']) {
      const o = ett(funksjon)
      expect(o.definert?.tekst, funksjon).toMatch(/set enable_nestloop = off/)
      expect(o.omskrevet, funksjon).toBe(false)
      expect(o.database.definisjon, funksjon).toMatch(/SET enable_nestloop TO 'off'/)
    }
    expect(kallere(database, 'intern.krev_uten_personnummer')).toContain('intern.gyldig_meldingstekst')
  })

  it('viser databasens tekst og sier fra når en senere migrasjon har skrevet funksjonen om uten å nevne den', () => {
    for (const funksjon of ['intern.krev_uten_personnummer', 'public.tildel_redaktoransvar', 'intern.kontroller_redaktoransvar']) {
      const o = ett(funksjon)
      expect(o.omskrevet, funksjon).toBe(true)
      expect(omskrivere(filer, o.definert?.fil ?? ''), funksjon).toEqual(expect.arrayContaining(['20261205182346_nanomol_meldinger.sql', '20261205210902_nanomol_prosjektnavn.sql']))
    }
  })

  it('følger funksjoner som har fått nytt navn', () => {
    const o = ett('personal.oppsettformfeil_1028')
    expect(o.definert?.funksjon).toBe('personal.oppsettformfeil')
    expect(o.endret.map((e) => [e.slag, e.fil])).toEqual([['omdopt', '20261218100000_personal_ferie_grunnmur.sql']])
    expect(o.omskrevet).toBe(false)
    // Definert på nytt under det nye navnet etter omdøpingen (B24): historikken har begge.
    expect(sisteDefinisjon(ekte, 'personal.oppsettfeil_1028')?.fil).toMatch(/20261221120700_personal_vaktfritak_vaktvalg\.sql$/)
    expect(historikk(ekte, 'personal.oppsettfeil_1028').some((x) => x.slag === 'omdopt' && x.fil.endsWith('20261218100000_personal_ferie_grunnmur.sql'))).toBe(true)
    expect(kallere(database, 'personal.oppsettfeil_1028')).toEqual(['personal.oppsettfeil'])
  })

  it('viser ikke funksjoner som er fjernet, heller ikke når skjemaet deres er fjernet', () => {
    for (const funksjon of ['cpic.pagaende', 'cpic.kilde', 'clinpgx.pagaende', 'clinpgx.utvalg', 'public.leser_analyttkoblingene']) {
      expect(oppslag(ekte, database, funksjon), funksjon).toEqual([])
      expect(sisteDefinisjon(ekte, funksjon), funksjon).toBeNull()
      expect(historikk(ekte, funksjon).at(-1)?.slag, funksjon).toBe('fjernet')
    }
  })
})
