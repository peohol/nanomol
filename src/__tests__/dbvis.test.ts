/**
 * Oppslaget som viser hvilken definisjon av en databasefunksjon som gjelder
 * (`npm run db:vis`, `src/drift/dbvis.ts`).
 */
import { readdirSync, readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { alleDefinisjoner, flereDefinisjoner, gjeldendeUtgaver, historikk, kallere, sisteDefinisjon, type Kilde } from '../drift/dbvis'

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
]

const alle = alleDefinisjoner(FILER)

describe('siste definisjon', () => {
  it('er den siste i den rekkefølgen migrasjonene kjøres, med fil og linje', () => {
    expect(historikk(alle, 'public.teller').map((d) => `${d.fil}:${d.linje}`)).toEqual([
      '20260101000000_grunnmur.sql:2',
      '20260115000000_mellom.sql:1',
      '20260201000000_endring.sql:1',
      '20260201000000_endring.sql:4',
    ])
    expect(sisteDefinisjon(alle, 'intern.hjelper')).toMatchObject({ fil: '20260101000000_grunnmur.sql', linje: 5, slag: 'definert' })
  })

  it('gir hele setningen, også når kroppen inneholder semikolon eller står i apostrofer', () => {
    expect(sisteDefinisjon(alle, 'intern.hjelper')?.tekst).toMatch(/^create function intern\.hjelper\([\s\S]*\$kropp\$;$/)
    expect(sisteDefinisjon(alle, 'intern.hjelper')?.argumenter).toBe(`x numeric(10, 2) default round(1.5, 1), y text default 'a'`)
    expect(historikk(alle, 'public.gammel')[0]?.tekst).toBe(`create function public.gammel() returns boolean language sql as 'select true';`)
  })

  it('skiller utgaver med ulikt antall argumenter, og en ny definisjon erstatter bare sin egen', () => {
    expect(gjeldendeUtgaver(alle, 'public.teller').map((d) => [d.argumenter, d.tekst.includes('a + 2') || d.tekst.includes('a + b')])).toEqual([
      ['a int', true],
      ['a int, b int', true],
    ])
  })

  it('er borte når funksjonen sist ble fjernet, og for et navn som ikke finnes', () => {
    expect(sisteDefinisjon(alle, 'public.gammel')).toBeNull()
    expect(historikk(alle, 'public.gammel').map((d) => d.slag)).toEqual(['definert', 'fjernet'])
    expect(sisteDefinisjon(alle, 'public.finnes_ikke')).toBeNull()
    expect(alle.some((d) => d.funksjon === 'public.ikke_en_funksjon')).toBe(false)
  })

  it('finner funksjonen uten skjema og uavhengig av store og små bokstaver', () => {
    expect(sisteDefinisjon(alle, 'HJELPER')?.funksjon).toBe('intern.hjelper')
    expect(sisteDefinisjon(alle, 'public.hjelper')).toBeNull()
  })
})

describe('oversiktene', () => {
  it('viser hvem som kaller funksjonen i sin gjeldende definisjon', () => {
    expect(kallere(alle, 'public.teller')).toEqual(['intern.hjelper'])
    expect(kallere(alle, 'intern.hjelper')).toEqual([])
  })

  it('lister funksjonene som er definert flere ganger, de med flest først', () => {
    expect(flereDefinisjoner(alle).map((f) => [f.funksjon, f.antall, f.siste.fil])).toEqual([['public.teller', 4, '20260201000000_endring.sql']])
  })
})

describe('mot migrasjonene i repoet', () => {
  const mappe = new URL('../../supabase/migrations/', import.meta.url)
  const ekte = alleDefinisjoner(readdirSync(mappe).filter((f) => f.endsWith('.sql')).map((fil) => ({ fil, innhold: readFileSync(new URL(fil, mappe), 'utf8') })))

  it('peker på riktig linje i en kjent migrasjon', () => {
    // Migrasjoner endres aldri, så linja står: `create or replace function public.mine_varsler()`.
    expect(historikk(ekte, 'public.mine_varsler').map((d) => `${d.fil}:${d.linje}`)).toContain('20261215040000_personal_diskusjoner.sql:763')
  })

  it('finner en gjeldende definisjon med kropp for hver funksjon som finnes', () => {
    for (const d of ekte.filter((x) => x.slag === 'definert')) expect(d.tekst.trimEnd().endsWith(';'), `${d.fil}:${d.linje}`).toBe(true)
    expect(sisteDefinisjon(ekte, 'public.leser_analyttkoblingene')).toBeNull()
    expect(sisteDefinisjon(ekte, 'public.mine_varsler')?.tekst).toMatch(/language (sql|plpgsql)/)
  })
})
