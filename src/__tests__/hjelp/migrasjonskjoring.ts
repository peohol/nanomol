/**
 * En ekte Postgres i minnet, bygd av migrasjonene i `supabase/migrations/`.
 *
 * Denne delen av testdatabasen bruker ikke Vitest, så det lokale testmiljøet
 * (`qa/lokalmiljo.ts`) kan velge de samme migrasjonene utenfor testene.
 * Testene importerer den gjennom `testdatabase.ts`.
 *
 * Testene av databaselaget kjører SQL-en slik den faktisk er skrevet — med
 * radsikkerhet, rettigheter, triggere og funksjoner — i stedet for å lese
 * teksten. Det Supabase har på plass før prosjektets egne migrasjoner kjører,
 * er gjenskapt så nær som mulig nedenfor: API-rollene, standardrettighetene de
 * får i `public`, `auth.uid()` og de tabellene migrasjonene bygger på.
 */
import { PGlite } from '@electric-sql/pglite'
import { Blob as NodeBlob } from 'node:buffer'
import { createHash } from 'node:crypto'
import { mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { gunzipSync, gzipSync } from 'node:zlib'
import { utenKommentarer } from '../../faginnhold/sqlsetninger'

// Stiene bygges uten den globale `URL`, så hjelperen også virker i prøver som kjøres med jsdom.
const HER = dirname(fileURLToPath(import.meta.url))
const ROT = resolve(HER, '../../..')
const MIGRASJONER = resolve(ROT, 'supabase/migrations')

const SUPABASE_GRUNNLAG = /* sql */ `
  -- Supabase-prosjektet skriver flyttall med 15 gjeldende sifre
  -- (extra_float_digits = 0 i konfigurasjonen), ikke med den korteste eksakte
  -- skrivemåten Postgres ellers bruker. Det som gjør flyttall om til tekst
  -- eller JSON, må derfor selv sørge for alle sifrene.
  set extra_float_digits = 0;

  -- Rollene gjelder hele serveren, og lages bare om de mangler (testene mot
  -- ekte Postgres deler serveren).
  do $$ begin
    if not exists (select from pg_roles where rolname = 'anon') then create role anon nologin noinherit; end if;
    if not exists (select from pg_roles where rolname = 'authenticated') then create role authenticated nologin noinherit; end if;
    if not exists (select from pg_roles where rolname = 'service_role') then create role service_role nologin noinherit bypassrls; end if;
    -- Rollen Supabase Auth kjører som, også når den kaller kroken før hvert
    -- tilgangstoken (20261206063000_innlogging_med_kode.sql).
    if not exists (select from pg_roles where rolname = 'supabase_auth_admin') then create role supabase_auth_admin nologin noinherit; end if;
    -- Den skrivebeskyttede spørringen i Management API (\`read_only: true\`,
    -- MCP-ens execute_sql): leser alle tabeller, men kjører ikke funksjoner
    -- den ikke har fått \`EXECUTE\` på.
    if not exists (select from pg_roles where rolname = 'supabase_read_only_user') then
      create role supabase_read_only_user nologin bypassrls;
      grant pg_read_all_data to supabase_read_only_user;
    end if;
  end $$;

  grant usage on schema public to anon, authenticated, service_role;

  -- Nye tabeller og funksjoner i public blir tilgjengelige for alle
  -- API-rollene av seg selv. Migrasjonene må ta det bort der det ikke skal
  -- gjelde, og testene skal merke det om de ikke gjør det.
  alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
  alter default privileges in schema public grant all on functions to anon, authenticated, service_role;
  alter default privileges in schema public grant all on sequences to anon, authenticated, service_role;

  create schema auth;
  grant usage on schema auth to anon, authenticated, service_role;
  -- Bare kolonnene og tabellene migrasjonene bruker: sperren (P3) og øktene
  -- den sletter, og adressen og identiteten et nytt brukernavn gir
  -- (20261203131900_systembot.sql), og adressen som venter på bekreftelse
  -- (20261206063000_innlogging_med_kode.sql) med kodene som trekkes tilbake
  -- når den endres, med de samme typene som i
  -- Supabase Auth.
  create table auth.users (
    id uuid primary key default gen_random_uuid(),
    email varchar(255),
    email_change varchar(255) default '',
    email_confirmed_at timestamptz,
    banned_until timestamptz,
    encrypted_password varchar(255),
    updated_at timestamptz,
    confirmation_token varchar(255) default '',
    confirmation_sent_at timestamptz,
    recovery_token varchar(255) default '',
    recovery_sent_at timestamptz,
    email_change_token_current varchar(255) default '',
    email_change_token_new varchar(255) default '',
    email_change_sent_at timestamptz,
    email_change_confirm_status smallint default 0,
    phone_change text default '',
    phone_change_token varchar(255) default '',
    phone_change_sent_at timestamptz,
    reauthentication_token varchar(255) default '',
    reauthentication_sent_at timestamptz
  );
  -- Kodene som venter (\`ClearAllOneTimeTokensForUser\` i Supabase Auth).
  create table auth.one_time_tokens (
    id uuid primary key default gen_random_uuid(),
    user_id uuid not null references auth.users (id) on delete cascade,
    token_type text not null,
    token_hash text not null,
    relates_to text not null,
    created_at timestamp not null default now(),
    updated_at timestamp not null default now()
  );
  -- Påbegynte PKCE-innlogginger.
  create table auth.flow_state (
    id uuid primary key default gen_random_uuid(),
    user_id uuid,
    authentication_method text not null default 'magiclink',
    created_at timestamptz default now()
  );
  create table auth.identities (
    id uuid primary key default gen_random_uuid(),
    user_id uuid not null references auth.users (id) on delete cascade,
    provider text not null,
    provider_id text not null,
    identity_data jsonb not null,
    email text generated always as (lower(identity_data ->> 'email')) stored,
    updated_at timestamptz
  );
  create table auth.sessions (id uuid primary key default gen_random_uuid(), user_id uuid not null references auth.users (id) on delete cascade, not_after timestamptz,
    created_at timestamptz default now(), updated_at timestamptz default now(), refreshed_at timestamp);
  create table auth.refresh_tokens (
    id bigserial primary key,
    token varchar(255),
    user_id varchar(255),
    session_id uuid references auth.sessions (id) on delete cascade
  );
  create table auth.mfa_amr_claims (
    id uuid primary key,
    session_id uuid not null references auth.sessions (id) on delete cascade,
    created_at timestamptz not null,
    updated_at timestamptz not null,
    authentication_method text not null
  );
  -- Tilgangsnøklene (passkeys) og utfordringene til dem, som i Supabase Auth
  -- (20260302000000_add_passkeys): vaktene og loggen i
  -- 20261206190000_tilgangsnokler.sql står på dem.
  create table auth.webauthn_challenges (
    id uuid primary key default gen_random_uuid(),
    user_id uuid references auth.users (id) on delete cascade,
    challenge_type text not null,
    session_data jsonb not null default '{}',
    created_at timestamptz not null default now(),
    expires_at timestamptz not null default now() + interval '5 minutes'
  );
  create table auth.webauthn_credentials (
    id uuid primary key default gen_random_uuid(),
    user_id uuid not null references auth.users (id) on delete cascade,
    credential_id bytea not null unique default decode(md5(random()::text), 'hex'),
    public_key bytea not null default '\\x00',
    attestation_type text not null default 'none',
    aaguid uuid,
    sign_count bigint not null default 0,
    transports jsonb not null default '[]',
    backup_eligible boolean not null default false,
    backed_up boolean not null default false,
    friendly_name text not null default '',
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now(),
    last_used_at timestamptz
  );
  create function auth.uid() returns uuid language sql stable as $$
    select nullif(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub', '')::uuid
  $$;

  create schema storage;
  create table storage.buckets (
    id text primary key,
    name text not null,
    public boolean default false,
    file_size_limit bigint,
    allowed_mime_types text[]
  );
  create table storage.objects (
    id uuid primary key default gen_random_uuid(),
    bucket_id text,
    name text,
    created_at timestamptz default now(),
    metadata jsonb
  );
  -- Som i Supabase: nettleseren når bøttene og filene gjennom Storage-API-et,
  -- og radsikkerheten avgjør hva den får.
  alter table storage.buckets enable row level security;
  alter table storage.objects enable row level security;
  grant usage on schema storage to anon, authenticated, service_role;
  grant select, insert, update, delete on storage.buckets, storage.objects to anon, authenticated, service_role;
  create function storage.foldername(name text) returns text[] language sql immutable as $$
    select string_to_array(name, '/')
  $$;

  create schema supabase_migrations;
  create table supabase_migrations.schema_migrations (version text primary key, name text);

  -- Publikasjonen Realtime lytter på (postgres_changes). Supabase lager den tom;
  -- migrasjonene legger til tabellene som skal gi hendelser.
  do $$ begin
    if not exists (select from pg_publication where pubname = 'supabase_realtime') then
      create publication supabase_realtime;
    end if;
  end $$;
`

/**
 * Migrasjonene som bare kan kjøres i produksjon: den første som merket en
 * planlagt oppgave utført, kaller `fullfor_oppgave` for en oppgave som ikke
 * finnes i en ny database. De senere gjør ingenting der (se skillen
 * `utfor-oppgaver`), og kjøres som alle andre. Koblingen av stoffsidene til
 * FEST-virkestoffene ble kjørt direkte i produksjonen og lagt inn her etterpå,
 * slik den ble kjørt; den stopper uten administratoren `peohol`. Det gjør også
 * tilbakefyllingen av fagmiljøene, som i tillegg krever `maxhag`; testene
 * kjører den selv (`fagmiljoer.test.ts`). Det samme gjelder fagmiljøet
 * Sandkasse, med de to som administratorer (`sandkasse.test.ts`).
 */
const BARE_I_PRODUKSJON = /_(oppgaver_utfort_1_56_0|koble_infosider_til_fest_virkestoff|fagmiljoer_tilbakefylling|sandkasse|personal_pilot_klinisk_farmakologi|personal_pilot_aktiviteter|personal_pilot_trinn_b|personal_pilot_referent|personal_pilot_flere_statuser|personal_kalenderabonnement_aktivering|personal_ferie_aktivering|personal_ferie_avspasering|personal_vaktfritak_b24|personal_vaktforesporsler_skjerming|personal_vaktforesporsler_aktivering|systembot|ous_adresser)\.sql$/

/**
 * Det testdatabasen får i stedet for en migrasjon som bare kjøres i
 * produksjonen, når sluttilstanden trengs videre. Tilbakefyllingen av
 * fagmiljøene ga hver konto som fantes, et aktivt primærmedlemskap; her får
 * kontoene testene har laget før fagmiljøene, det i standardfagmiljøet, og
 * administratorene blir lokale administratorer der og systemarkitekter, så
 * de fortsatt kan endre alt faginnhold (P2a). Uten det ville de stått uten
 * aktivt medlemskap, og databasen gitt dem ingenting (P2.0). `fagmiljoer.test.ts` kjører selve tilbakefyllingen.
 */
const ERSTATNING_I_TESTENE: Readonly<Record<string, string>> = {
  fagmiljoer_tilbakefylling: /* sql */ `
    begin;
    select set_config('ousfar.tilgangsgrunn', 'Testdatabasen: medlemskap for kontoer fra før fagmiljøene', true);
    insert into public.medlemskap (bruker_id, fagmiljo_id, primaer)
    select p.id, f.id, true
    from public.profiles p cross join public.fagmiljoer f
    where f.standard and not exists (select 1 from public.medlemskap m where m.bruker_id = p.id);
    -- Administratorene testene har laget før fagmiljøene, kan fortsatt endre
    -- alt faginnhold (P2a): lokal administrator i standardfagmiljøet, slik
    -- dagens administratorer ble det (D3), og systemarkitekt.
    insert into public.fagmiljoadministratorer (bruker_id, fagmiljo_id)
    select p.id, f.id
    from public.profiles p cross join public.fagmiljoer f
    where f.standard and p.role = 'admin';
    insert into public.systemroller (bruker_id, rolle)
    select p.id, 'systemarkitekt' from public.profiles p where p.role = 'admin';
    commit;
  `,
}

/**
 * Navnet en ny monografkuratering skal ha (`docs/monografkuratering.md`):
 * `<versjon>_<stoff>_monografkuratering*.sql`, men ikke hjelpefunksjonene
 * (`*_monografkuratering_hjelpere*.sql`), som alltid kjøres. Gruppen er stoffet.
 */
export const KURATERINGSNAVN = /^\d+_([a-z0-9_]+?)_monografkuratering(?!_hjelpere)(?:_[a-z0-9_]+)?\.sql$/

/**
 * Kurateringer som alt er kjørt i produksjonen uten å følge navnet, med
 * stoffet de gjelder. Migrasjonene endres aldri etterpå, så de står her for
 * godt; listen skal ikke vokse. Den første (`040004`) er fra før
 * hjelpefunksjonene og har sin egen preflight.
 */
export const KURATERINGER_MED_AVVIKENDE_NAVN: Readonly<Record<string, string>> = {
  '20261002040004_kvetiapin_farmakogenetikk_og_typografi.sql': 'kvetiapin',
  '20261004040353_kvetiapin_virkninger_og_avhengighet.sql': 'kvetiapin',
  '20261005173500_kvetiapin_konsentrasjoner_nmol_l.sql': 'kvetiapin',
}

/**
 * Kallene til `intern.<funksjon>(…)` utenfor kommentarene — ikke definisjonen
 * av funksjonen (`create … function`) eller kommentaren på den
 * (`comment on function`) — med det første argumentet når det er en tekst.
 */
function kallTil(funksjon: string, sql: string): { argument?: string }[] {
  if (!sql.toLowerCase().includes(funksjon)) return []
  const kall = new RegExp(String.raw`(?<!\bfunction\s+)\bintern\s*\.\s*${funksjon}\s*\(\s*(?:'([^']*)')?`, 'gi')
  return [...utenKommentarer(sql).matchAll(kall)].map((m) => ({ argument: m[1] }))
}

/** Om migrasjonen kaller `intern.kuratering_start()`, altså er bygd på kuratorhjelperne. */
export const brukerKuratorhjelperne = (sql: string): boolean => kallTil('kuratering_start', sql).length > 0

/**
 * Om migrasjonen selv sjekker om den alt er gjort (`intern.kuratering_utfort()`),
 * og dermed lover å ikke endre noe når den kjøres på nytt.
 */
export const erSelvsjekkende = (sql: string): boolean => kallTil('kuratering_utfort', sql).length > 0

/** Stoffsidene migrasjonen åpner med `intern.kuratering_start('<slug>')`. */
export const kurateringssider = (sql: string): string[] => [
  ...new Set(kallTil('kuratering_start', sql).flatMap((k) => (k.argument === undefined ? [] : [k.argument]))),
]

/**
 * Monografkurateringene: datamigrasjonene som endrer en stoffside etter en
 * kuratering, bundet til tilstanden siden hadde i produksjonen. Kjent igjen på
 * at de kaller `intern.kuratering_start()`, på navnet, eller fordi de står i
 * `KURATERINGER_MED_AVVIKENDE_NAVN`. Uten kuratorprofil gjør de ingenting, og
 * der kjøres de som alle andre. Med kuratoren speiler bare en database som er
 * bygd fra den første importen, produksjonen, så der kjøres de bare når testen
 * ber om det (`kurateringer`, eller filen i `bare`): ellers ville preflighten
 * deres stoppe enhver test som setter opp sider på sin egen måte.
 */
export function erMonografkuratering(fil: string, sql: string): boolean {
  return KURATERINGSNAVN.test(fil) || fil in KURATERINGER_MED_AVVIKENDE_NAVN || brukerKuratorhjelperne(sql)
}

/** En monografkuratering i `supabase/migrations/`. */
export interface Monografkuratering {
  fil: string
  /**
   * Stoffsiden den gjelder: den den åpner med `intern.kuratering_start`,
   * ellers stoffet i navnet. At de to stemmer, kontrolleres i
   * `monografkuratering.test.ts`.
   */
  stoff: string | undefined
  /** Sjekker selv om den alt er gjort, og skal tåle å kjøres på nytt. */
  selvsjekkende: boolean
}

/** Alle monografkurateringene, i den rekkefølgen prosjektet kjører dem. */
export function monografkurateringer(): Monografkuratering[] {
  return migrasjonsfiler().flatMap((fil) => {
    const sql = readFileSync(`${MIGRASJONER}/${fil}`, 'utf8')
    if (!erMonografkuratering(fil, sql)) return []
    const stoff = kurateringssider(sql)[0] ?? KURATERINGER_MED_AVVIKENDE_NAVN[fil] ?? KURATERINGSNAVN.exec(fil)?.[1]
    return [{ fil, stoff, selvsjekkende: erSelvsjekkende(sql) }]
  })
}

/**
 * Referanser en kuratering har skrevet inn med id-en de har i produksjonen, i
 * stedet for å slå dem opp på lenken med `intern.kuratering_referanse`. En
 * database bygd fra importene gir de samme referansene andre id-er, så før en
 * slik kuratering kjøres med kuratoren, byttes id-en mot den publiserte
 * referansen med samme lenke, slik produksjonen har dem (kontrollert der
 * 06.10.2026). Finnes ikke nøyaktig én slik referanse, står id-en, og
 * migrasjonen stopper som den ville gjort i produksjonen.
 */
export const PRODUKSJONSREFERANSER: Readonly<Record<string, string>> = {
  'b06bea10-ecbc-4554-ab46-fa2ec023aa7f': 'https://doi.org/10.3390/jox14040085',
  '4cb30ebd-5b65-4c81-9faa-1db2739c10b9': 'https://doi.org/10.1093/jat/bkv072',
}

async function medTestensReferanser(db: PGlite, sql: string): Promise<string> {
  let ut = sql
  for (const [id, lenke] of Object.entries(PRODUKSJONSREFERANSER)) {
    if (!ut.includes(id)) continue
    const { rows } = await db.query<{ objekt_id: string }>(
      `select objekt_id from public.referanser where tilstand = 'publisert' and lenke = $1`,
      [lenke],
    )
    if (rows.length === 1) ut = ut.replaceAll(id, rows[0]!.objekt_id)
  }
  return ut
}

/**
 * En bivirkningsimport (`docs/bivirkninger.md`) gjelder en fagside som
 * produksjonen har, ofte fra en import eller kuratering som ikke gjør noe i
 * en testdatabase. Uten den siden stopper importen, så den hoppes over der.
 */
const BIVIRKNINGSIMPORT = /^select bivirkninger\.importer\(\$import\$\{\s*"format": "ousfar-bivirkninger\/1",\s*"stoff": "([^"]+)"/m

async function harFagside(db: PGlite, slug: string): Promise<boolean> {
  const { rows } = await db.query<{ finnes: boolean }>(`select exists (select 1 from public.infosider where slug = $1) as finnes`, [slug])
  return rows[0]!.finnes
}

async function harKurator(db: PGlite): Promise<boolean> {
  const { rows } = await db.query<{ finnes: boolean }>(
    `select exists (select 1 from public.profiles where username = 'peohol' and role = 'admin') as finnes`,
  )
  return rows[0]!.finnes
}

/** Migrasjonsfilene, i den rekkefølgen prosjektet kjører dem. */
export function migrasjonsfiler(): string[] {
  return readdirSync(MIGRASJONER)
    .filter((f) => f.endsWith('.sql'))
    .sort()
}

/** En monografkuratering som er kjørt, med revisjonene den la til. */
export interface KjortKuratering {
  fil: string
  /** Alle nye revisjoner, også av referansene. */
  nyeRevisjoner: number
  /**
   * Nye revisjoner av elementene (og sidene selv) etter nøkkelen til hver
   * fagside de berører: siden et element sto på før kurateringen, og siden
   * det står på etter. Et element som flyttes, berører begge. En kuratering
   * som bare legger inn referanser, berører ingen side.
   */
  endredeSider: Record<string, number>
}

interface Revisjonstall {
  /** Antall revisjoner per objekt. */
  revisjoner: Map<string, number>
  /** Fagsidene hvert element står på (utkast og publisert), og hver side selv. */
  sider: Map<string, Set<string>>
}

async function revisjonstall(db: PGlite): Promise<Revisjonstall> {
  const { rows: revisjoner } = await db.query<{ objekt_id: string; n: number }>(
    `select objekt_id, count(*)::int as n from public.objektrevisjoner group by objekt_id`,
  )
  const { rows: plasseringer } = await db.query<{ objekt_id: string; slug: string }>(
    `select e.objekt_id, s.slug from public.innholdselementer e join public.infosider s on s.objekt_id = e.infoside_id
     union
     select objekt_id, slug from public.infosider`,
  )
  const sider = new Map<string, Set<string>>()
  for (const { objekt_id, slug } of plasseringer) sider.set(objekt_id, (sider.get(objekt_id) ?? new Set()).add(slug))
  return { revisjoner: new Map(revisjoner.map((r) => [r.objekt_id, r.n])), sider }
}

async function kjor(db: PGlite, fil: string, sql: string): Promise<void> {
  try {
    await db.exec(sql)
  } catch (feil) {
    throw new Error(`Migrasjonen ${fil} feilet: ${(feil as Error).message}`)
  }
}

/** Kjører en monografkuratering og måler hva den endret (`KjortKuratering`). */
export async function kjorKuratering(db: PGlite, fil: string, sql: string): Promise<KjortKuratering> {
  const for_ = await revisjonstall(db)
  await kjor(db, fil, sql)
  const etter = await revisjonstall(db)
  let nyeRevisjoner = 0
  const endredeSider: Record<string, number> = {}
  for (const [objekt, n] of etter.revisjoner) {
    const nye = n - (for_.revisjoner.get(objekt) ?? 0)
    if (nye <= 0) continue
    nyeRevisjoner += nye
    for (const slug of new Set([...(for_.sider.get(objekt) ?? []), ...(etter.sider.get(objekt) ?? [])])) {
      endredeSider[slug] = (endredeSider[slug] ?? 0) + nye
    }
  }
  return { fil, nyeRevisjoner, endredeSider }
}

/**
 * Kjører migrasjonene fra og med `fra` til, men ikke med, `til` — begge
 * filnavnprefikser — eller bare filene i `bare`. Uten grenser kjøres alle.
 * Monografkurateringene hoppes over når kuratoren finnes, med mindre
 * `kurateringer` er satt (se `erMonografkuratering`), og en bivirkningsimport
 * når fagsiden den gjelder, ikke finnes (se `BIVIRKNINGSIMPORT`). Gir
 * kurateringene som ble kjørt, med det hver endret (`kjorKuratering`).
 * En migrasjon som bare kjøres i produksjonen, byttes ut med det
 * `ERSTATNING_I_TESTENE` har for den, unntatt med `erstatninger: false`.
 * `kjort` får hver fil som faktisk ble kjørt, slik det lokale testmiljøet
 * (`qa/lokalmiljo.ts`) kan bygge en database av de samme filene.
 */
export async function kjorMigrasjoner(
  db: PGlite,
  {
    fra = '',
    til,
    bare,
    kurateringer = false,
    erstatninger = true,
    kjort: kjortFil,
  }: {
    fra?: string
    til?: string
    bare?: readonly string[]
    kurateringer?: boolean
    erstatninger?: boolean
    kjort?: (fil: string) => void
  } = {},
): Promise<KjortKuratering[]> {
  const kjort: KjortKuratering[] = []
  for (const fil of migrasjonsfiler()) {
    if (bare ? !bare.includes(fil) : fil < fra || (til !== undefined && fil >= til)) continue
    if (BARE_I_PRODUKSJON.test(fil)) {
      const erstatning = Object.entries(ERSTATNING_I_TESTENE).find(([navn]) => fil.endsWith(`_${navn}.sql`))?.[1]
      if (erstatning && erstatninger && !bare) await db.exec(erstatning)
      continue
    }
    let sql = readFileSync(`${MIGRASJONER}/${fil}`, 'utf8')
    const kuratering = erMonografkuratering(fil, sql)
    if (kuratering) {
      if (!bare && !kurateringer) {
        if (await harKurator(db)) continue
      } else sql = await medTestensReferanser(db, sql)
    }
    const importert = !bare && BIVIRKNINGSIMPORT.exec(sql)?.[1]
    if (importert && !(await harFagside(db, importert))) continue
    if (kuratering) kjort.push(await kjorKuratering(db, fil, sql))
    else await kjor(db, fil, sql)
    kjortFil?.(fil)
  }
  return kjort
}

/**
 * Hele databasestrukturen som ett SQL-skript, til en ekte Postgres-server
 * (testene av samtidige transaksjoner, som PGlite ikke kan vise): det
 * Supabase har på plass, og hver migrasjon i rekkefølge, uten innholdet som
 * ikke bygger struktur (monografkurateringene og bivirkningsimportene) og
 * uten det som bare kjøres i produksjonen.
 */
export function strukturskript(): string {
  const deler = [SUPABASE_GRUNNLAG]
  for (const fil of migrasjonsfiler()) {
    if (BARE_I_PRODUKSJON.test(fil)) continue
    const sql = readFileSync(`${MIGRASJONER}/${fil}`, 'utf8')
    if (erMonografkuratering(fil, sql) || BIVIRKNINGSIMPORT.test(sql)) continue
    // Hver migrasjon i én transaksjon, som i utrullingen (`supabase db push`):
    // det transaksjonslokale, som slippet gjennom startporten, gjelder da hele
    // fila og ikke bare én setning.
    deler.push(`-- ${fil}\nbegin;\n${sql}\n;\ncommit`)
  }
  return deler.join('\n;\n')
}

/**
 * PGlite leser sine egne pakker som `Blob`; jsdom sin `Blob` mangler
 * `arrayBuffer`, så en test i jsdom får den her.
 */
function medArrayBuffer() {
  const blob = globalThis.Blob?.prototype as Partial<Blob> | undefined
  if (!blob || blob.arrayBuffer) return
  blob.arrayBuffer = function (this: Blob) {
    return new Promise<ArrayBuffer>((ok, feil) => {
      const leser = new FileReader()
      leser.onload = () => ok(leser.result as ArrayBuffer)
      leser.onerror = () => feil(leser.error)
      leser.readAsArrayBuffer(this)
    })
  }
}

/** En tom database med det Supabase har på plass før migrasjonene. */
export async function grunnlagsdatabase(): Promise<PGlite> {
  medArrayBuffer()
  const db = new PGlite()
  await db.exec(SUPABASE_GRUNNLAG)
  return db
}

/**
 * En ny, tom database med migrasjonene kjørt — alle, eller bare dem før
 * `til`, for å prøve hvordan en senere migrasjon møter data som alt finnes.
 *
 * Hver kalling får sin egen database, men den bygges fra migrasjonene bare
 * første gang for det samme grunnlaget; senere er den en kopi av den ferdige
 * (`fraMellomlager`). Det gir de samme tabellene, dataene og innstillingene
 * på under ett sekund i stedet for fem (`docs/testing.md`).
 */
export async function nyDatabase({ til }: { til?: string } = {}): Promise<PGlite> {
  return fraMellomlager(`migrert-${til ?? 'alle'}`, migrasjonsfiler().filter((f) => til === undefined || f < til), async () => {
    const db = await grunnlagsdatabase()
    await kjorMigrasjoner(db, { til })
    return db
  })
}

/* --- Ferdig bygde testdatabaser ------------------------------------------- */

/**
 * Koden som avgjør hva en bygd testdatabase inneholder, utenom migrasjonene:
 * denne fila og det den importerer fra prosjektet (kontrollert i
 * `testdatabasekopi.test.ts`). Endres noe av det, bygges databasene på nytt.
 */
export const BYGGEKODE: readonly string[] = [fileURLToPath(import.meta.url), resolve(ROT, 'src/faginnhold/sqlsetninger.ts')]

/** Mappen de ferdig bygde databasene lagres i, utenfor Git. */
export const MELLOMLAGER = resolve(ROT, 'node_modules/.cache/nanomol-testdatabaser')

/**
 * Settes miljøvariabelen til `ja`, bygges hver database fra migrasjonene
 * igjen, uten kopier — slik kontrollen av at migrasjonene kan kjøres fra
 * grunnen av, gjør det.
 */
export const FRA_GRUNNEN = 'NANOMOL_TESTDATABASE_FRA_GRUNNEN'

const PGLITE_VERSJON = (JSON.parse(readFileSync(resolve(ROT, 'node_modules/@electric-sql/pglite/package.json'), 'utf8')) as { version: string }).version

/**
 * Nøkkelen til et grunnlag: et sammendrag av alt som avgjør innholdet —
 * migrasjonsfilene (navn og tekst), byggekoden og PGlite-versjonen. To like
 * nøkler gir samme database; endres noe av det, blir nøkkelen en annen.
 */
export function grunnlagsnokkel(navn: string, filer: readonly string[]): string {
  const sammendrag = createHash('sha256').update(`${navn}\0${PGLITE_VERSJON}\0`)
  for (const kode of BYGGEKODE) sammendrag.update(readFileSync(kode)).update('\0')
  for (const fil of filer) sammendrag.update(`${fil}\0`).update(readFileSync(`${MIGRASJONER}/${fil}`)).update('\0')
  return sammendrag.digest('hex').slice(0, 24)
}

/** Innstillingene økten har fått underveis (`set …`), som ikke følger med kopien. */
export async function oktinnstillinger(db: PGlite): Promise<[string, string][]> {
  const { rows } = await db.query<{ name: string; setting: string }>(
    `select name, setting from pg_settings where source = 'session' order by name`,
  )
  return rows.map((r) => [r.name, r.setting])
}

/**
 * En database for grunnlaget `navn`: en kopi av den lagrede når den finnes,
 * ellers bygd med `bygg` og lagret til neste gang. Kopien er en egen database,
 * så det én test endrer, ser ingen andre. Lagringen skjer i en midlertidig
 * fil som så får sitt navn, så parallelle testprosesser aldri leser en
 * halvskrevet kopi; eldre kopier av samme grunnlag slettes.
 */
async function fraMellomlager(navn: string, filer: readonly string[], bygg: () => Promise<PGlite>): Promise<PGlite> {
  if (process.env[FRA_GRUNNEN] === 'ja') return bygg()
  const nokkel = grunnlagsnokkel(navn, filer)
  const kopi = resolve(MELLOMLAGER, `${navn}-${nokkel}.tar.gz`)
  const innstillinger = resolve(MELLOMLAGER, `${navn}-${nokkel}.json`)
  try {
    const sett = JSON.parse(readFileSync(innstillinger, 'utf8')) as [string, string][]
    medArrayBuffer()
    const db = new PGlite({ loadDataDir: new NodeBlob([gunzipSync(readFileSync(kopi))]) as unknown as Blob })
    for (const [innstilling, verdi] of sett) await db.query('select set_config($1, $2, false)', [innstilling, verdi])
    return db
  } catch {
    // Ingen kopi ennå (eller en ufullstendig): bygg fra migrasjonene.
  }
  const db = await bygg()
  // Pakket raskt (nivå 1): en sjettedel av plassen, og rundt 0,2 s å pakke ut.
  const data = gzipSync(Buffer.from(await (await db.dumpDataDir('none')).arrayBuffer()), { level: 1 })
  mkdirSync(MELLOMLAGER, { recursive: true })
  for (const gammel of readdirSync(MELLOMLAGER)) {
    if (gammel.startsWith(`${navn}-`) && !gammel.startsWith(`${navn}-${nokkel}`)) rmSync(resolve(MELLOMLAGER, gammel), { force: true })
  }
  const midlertidig = `.${process.pid}-${Math.random().toString(36).slice(2)}`
  writeFileSync(kopi + midlertidig, data)
  renameSync(kopi + midlertidig, kopi)
  writeFileSync(innstillinger + midlertidig, JSON.stringify(await oktinnstillinger(db)))
  renameSync(innstillinger + midlertidig, innstillinger)
  return db
}
