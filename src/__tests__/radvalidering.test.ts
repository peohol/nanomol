/**
 * Kontrollen av nye migrasjoner som validerer radene en tabell alt har
 * (`docs/migrasjoner.md`, «Begrensninger på tabeller med rader»).
 */
import { readdirSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { endringsfeil, lesMigrasjonsfil } from '../faginnhold/migrasjonshistorikk'
import { opprettedeTabeller, radvalideringsfeil, validerendeSetninger } from '../faginnhold/radvalidering'

const MIGRASJONER = resolve(__dirname, '../../supabase/migrations')

describe('setningene som validerer eksisterende rader', () => {
  it('kjenner begrensningene Postgres prøver mot alle rader', () => {
    expect(validerendeSetninger('alter table personal.oppsett add constraint gyldig check (cardinality(f(regler)) = 0);')).toEqual([
      'add constraint … check',
    ])
    expect(validerendeSetninger('alter table a add check (b > 0);')).toEqual(['add constraint … check'])
    expect(validerendeSetninger('alter table only public.a add constraint a_b unique (b), add constraint a_pk primary key (id);')).toEqual([
      'add constraint … primary key',
      'add constraint … unique',
    ])
    expect(validerendeSetninger('alter table a add constraint a_fk foreign key (b) references c (id);')).toEqual(['add constraint … foreign key'])
    expect(validerendeSetninger('alter table a add constraint a_x exclude using gist (r with &&);')).toEqual(['add constraint … exclude'])
    expect(validerendeSetninger('alter table a alter column b set not null, alter c set not null;')).toEqual(['set not null'])
    expect(validerendeSetninger('alter table a alter column b type bigint; alter table a alter b set data type text using b::text;')).toEqual([
      'alter column … type',
    ])
    expect(validerendeSetninger('alter table a validate constraint a_sjekk;')).toEqual(['validate constraint'])
    expect(validerendeSetninger('create unique index if not exists a_b on public.a (b) where c;')).toEqual(['create unique index'])
    expect(validerendeSetninger('alter table a add column b text not null;')).toEqual(['add column … not null uten default'])
  })

  it('finner dem i do-blokker og funksjoner, med kommentarer mellom ordene og uansett store og små bokstaver', () => {
    expect(validerendeSetninger('do $$ begin alter table a add constraint s check (b > 0); end $$;')).toEqual(['add constraint … check'])
    expect(validerendeSetninger('ALTER TABLE a ADD /* ny */ CONSTRAINT s -- regel\n CHECK (b > 0);')).toEqual(['add constraint … check'])
    expect(validerendeSetninger('alter table "A" add constraint s check (b in (1, 2)), alter column c set default 1;')).toEqual([
      'add constraint … check',
    ])
  })

  it('lar det som ikke validerer rader, være', () => {
    const vanlig = `
      alter table a add constraint s check (b > 0) not valid;
      alter table a add constraint a_fk foreign key (b) references c (id) not valid;
      alter table a add constraint a_b unique using index a_b_idx;
      alter table a add column b text, add column c int not null default 0, add d boolean generated always as (c > 0) stored not null;
      alter table a alter column b set default 'x', alter column b drop not null, drop constraint s;
      alter table a enable row level security;
      alter table a add column e text check (e <> ''), add column f text default 'add constraint x check (1, 2)';
      create index a_b on a (b);
      comment on table a is 'set not null; validate constraint';
      -- alter table a add constraint s check (b > 0);
      update a set b = 1;`
    expect(validerendeSetninger(vanlig)).toEqual([])
  })

  it('regner ikke med tabellene migrasjonen, eller en annen ny migrasjon i PR-en, selv oppretter', () => {
    const ny = `
      create table personal.ny (id uuid primary key, b int);
      create table if not exists "Annen" (id int);
      alter table personal.ny add constraint s check (b > 0), alter column b set not null;
      create unique index ny_b on personal.ny (b);
      alter table public.annen add constraint t check (id > 0);`
    expect(opprettedeTabeller(ny)).toEqual(['personal.ny', 'annen'])
    expect(validerendeSetninger(ny)).toEqual([])
    expect(validerendeSetninger(`${ny}\nalter table personal.gammel add constraint u check (true);`)).toEqual(['add constraint … check'])
    const senere = 'alter table personal.ny add constraint v check (b < 10);'
    expect(validerendeSetninger(senere)).toEqual(['add constraint … check'])
    expect(validerendeSetninger(senere, opprettedeTabeller(ny))).toEqual([])
    expect(
      radvalideringsfeil([
        { filnavn: '20261001000002_c.sql', innhold: ny },
        { filnavn: '20261001000003_d.sql', innhold: senere },
      ]),
    ).toEqual([])
  })
})

describe('kontrollen av en PR', () => {
  const fil = (navn: string, innhold = `select '${navn}';`) => lesMigrasjonsfil(navn, innhold)
  const grunn = [fil('20261001000000_a.sql'), fil('20261001000001_b.sql', 'alter table a add constraint s check (b > 0);')]
  // Slik begrensningen stod i migrasjonen som stoppet i produksjonen 18.12.2026 (23514 på eldre oppsett).
  const STOPPET = `alter table personal.oppsett drop constraint oppsett_regler_gyldige;
alter table personal.oppsett add constraint oppsett_regler_gyldige check (cardinality(personal.oppsettfeil(regler)) = 0);`

  it('stopper en ny migrasjon som validerer eksisterende rader uten at de er vurdert', () => {
    expect(endringsfeil(grunn, [...grunn, fil('20261218100000_personal_ferie_grunnmur.sql', STOPPET)], { kjente: {} })).toEqual([
      expect.stringMatching(
        /^20261218100000_personal_ferie_grunnmur\.sql: inneholder add constraint … check på en tabell som finnes fra før\..*validerer-eksisterende-rader/,
      ),
    ])
  })

  it('slipper den gjennom med «not valid», eller når fila sier hvorfor radene består', () => {
    const ny = (innhold: string) => endringsfeil(grunn, [...grunn, fil('20261218100000_personal_ferie_grunnmur.sql', innhold)], { kjente: {} })
    expect(ny(STOPPET.replace('= 0);', '= 0) not valid;'))).toEqual([])
    expect(ny(`-- validerer-eksisterende-rader: regelen er uendret for eldre oppsett, bare nye nøkler prøves\n${STOPPET}`)).toEqual([])
    expect(ny(`-- validerer-eksisterende-rader:\n${STOPPET}`)).toHaveLength(1)
    expect(ny(`-- destruktiv-godkjent: Peder 2026-12-18, gjelder noe annet\n${STOPPET}`)).toHaveLength(1)
  })

  it('gjelder bare nye og endrede migrasjoner, ikke dem som alt er rullet ut', () => {
    expect(endringsfeil(grunn, [...grunn, fil('20261001000002_c.sql')], { kjente: {} })).toEqual([])
    const rettet = [grunn[0]!, fil('20261001000001_b.sql', 'alter table a add constraint s check (b >= 0);')]
    expect(endringsfeil(grunn, rettet, { utrullet: [grunn[0]!], kjente: {} })).toEqual([expect.stringContaining('20261001000001_b.sql: inneholder add constraint … check')])
  })

  it('lar migrasjonene som finnes, stå urørt', () => {
    const alle = readdirSync(MIGRASJONER)
      .filter((f) => f.endsWith('.sql'))
      .sort()
      .map((f) => lesMigrasjonsfil(f, readFileSync(join(MIGRASJONER, f), 'utf8')))
    expect(alle.length).toBeGreaterThan(400)
    expect(endringsfeil(alle, alle)).toEqual([])
  })
})
