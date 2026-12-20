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
      create table "Annen" (id int);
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

  it('regner en tabell opprettet med «if not exists» som en som kan finnes fra før, med rader', () => {
    const kanskje = 'create table if not exists a (id int); alter table a add constraint s check (id > 0);'
    expect(opprettedeTabeller(kanskje)).toEqual([])
    expect(validerendeSetninger(kanskje)).toEqual(['add constraint … check'])
  })

  it('kjenner en ny kolonne der verdien radene får, må bestå en regel', () => {
    const treff = ['add column … med begrensning på verdien radene får']
    // Alle radene får standardverdien: to rader er nok til at den ikke er unik.
    expect(validerendeSetninger("alter table a add column b text default 'a' unique;")).toEqual(treff)
    expect(validerendeSetninger('alter table a add b int not null default 0 check (b > 0);')).toEqual(treff)
    expect(validerendeSetninger('alter table a add column b uuid default gen_random_uuid() references c (id);')).toEqual(treff)
    expect(validerendeSetninger('alter table a add column b int generated always as identity primary key;')).toEqual(treff)
    expect(validerendeSetninger('alter table a add column b int primary key;')).toEqual(['add column … not null uten default'])
    // Uten verdi er kolonnen tom i radene som finnes, og tomme verdier består.
    expect(validerendeSetninger("alter table a add column b text unique, add column c int check (c > 0), add column d uuid references e (id), add f text default 'unique';")).toEqual([])
  })

  it('leser ikke nøkkelord i tekstverdier som SQL', () => {
    // «not valid» som verdi utsetter ingen validering.
    expect(validerendeSetninger("alter table a add constraint s check (status <> 'not valid');")).toEqual(['add constraint … check'])
    expect(validerendeSetninger("alter table a add constraint s check (b <> 'using index');")).toEqual(['add constraint … check'])
    expect(validerendeSetninger("alter table a add column b text default 'not null';")).toEqual([])
  })

  it('leser hele setningen, også etter et semikolon eller komma i en tekstverdi', () => {
    expect(validerendeSetninger("alter table a add column b text default ';', add constraint s check (b > 'a');")).toEqual(['add constraint … check'])
    expect(validerendeSetninger("alter table a alter column b set default 'x, y; z''', alter column b set not null;")).toEqual(['set not null'])
    // Setningen slutter ved sitt eget semikolon: det som står etter, hører ikke til den.
    expect(validerendeSetninger('alter table a add column b text; select 1, validate constraint, add check (true);')).toEqual([])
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

  it('leser migrasjonene som finnes: den som stoppet i produksjonen, går gjennom slik den ble rettet, og merket brukes', () => {
    const alle = readdirSync(MIGRASJONER)
      .filter((f) => f.endsWith('.sql'))
      .sort()
      .map((filnavn) => ({ filnavn, innhold: readFileSync(join(MIGRASJONER, filnavn), 'utf8') }))
    expect(alle.length).toBeGreaterThan(400)
    const fil = (filnavn: string) => alle.find((m) => m.filnavn === filnavn)!
    // Rettet med «not valid» (#1052): begrensningen på `personal.oppsett` gir ikke lenger treff.
    const rettet = /^alter table personal\.oppsett add constraint oppsett_regler_gyldige check .*;$/m.exec(fil('20261218100000_personal_ferie_grunnmur.sql').innhold)?.[0]
    expect(rettet).toContain('not valid')
    expect(validerendeSetninger(rettet!)).toEqual([])
    expect(validerendeSetninger(rettet!.replace(' not valid', ''))).toEqual(['add constraint … check'])
    // Den første migrasjonen skrevet etter at kontrollen kom, har merket og går gjennom.
    expect(radvalideringsfeil([fil('20261220075000_kuratering_arbeidshistorikk_ryddes.sql')])).toEqual([])
    // Kontrollen er ikke tom mot ekte migrasjoner: flere eldre ville trengt vurderingen i dag.
    expect(alle.filter((m) => radvalideringsfeil([m]).length > 0).length).toBeGreaterThan(30)
  })
})
