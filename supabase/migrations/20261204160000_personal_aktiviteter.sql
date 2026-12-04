-- Personal B1 (#701): felles aktiviteter i personalkalenderen
-- (docs/personal-aktiviteter.md §3 og §9.5, docs/personal-database.md,
-- «Felles aktiviteter»). Bygger på gjentakelsesmotoren fra A1
-- (`personal.gjentakelse_datoer`, `personal.gjentakelsesfeil`) og funksjonen
-- `personal_aktiviteter`, som A1 fører inn og bare setter på utprøving i
-- Sandkasse.
--
-- 1. **Porten** (§9.1): hver funksjon krever selv funksjonen `personal` med
--    rollen (`personal.krev_tilgang`, eller `personal.krev_skrivetilgang` for
--    kommandoene) og så funksjonen `personal-aktiviteter`
--    (`intern.krev_funksjon`, `P0002` ellers). Tabellene har ingen rettigheter for nettleseren. Uten
--    godkjenning for fagmiljøet nekter databasen funksjonen utenfor
--    testmiljøene (K-SKJ-10), så OUS Klinisk farmakologi får den ikke.
-- 2. **Modellen** (§9.5): kategorier per omfang (`personal.aktivitetskategorier`),
--    serier (`personal.aktivitetsserier`, én rad per segment med en stabil
--    `rot`), unntak per forekomst (`personal.aktivitetsunntak`) og en
--    uforanderlig logg (`personal.aktivitetslogg`). Omfanget er typet
--    (`fagmiljo` nå, `gruppe` forberedt); kommandoene godtar bare `fagmiljo`.
-- 3. **Forekomstene** utvides virtuelt for et avgrenset tidsrom med én
--    beregning (`personal.aktivitetsforekomster`), og den personlige lesingen
--    gir bare forekomstene som angår den innloggede (målgruppen per dato,
--    aktivt medlemskap og stillingen den dagen).
-- 4. **Rettighetene** avledes av omfanget i én funksjon
--    (`personal.aktivitetsmyndighet`): eieren administrerer egne segmenter,
--    lokal administrator alle i fagmiljøet og overfører eierskap. Ingen
--    systemarkitektvei og ingen særrett for vaktplanansvarlige.
-- 5. **Ingen dato før i dag** endres av en kommando: tidligere forekomster står
--    som historikk. Omfanget regnes etter datoen forekomstene faktisk har:
--    «denne og alle fremtidige» er forekomsten og alle med en faktisk dato fra
--    datoen den har, «hele serien» alle fra i dag, og overføringen alle fra
--    datoen. Serien deles ved den datoen, og de senere segmentene følger med,
--    med fasen, antallet og unntakene, men bare så langt den innloggede kan
--    administrere dem (`personal.myndighetsgrense`, som svarene gir som
--    `grense`, så dialogen kan si det). Med den samme gjentakelsen og datoen
--    får forekomstene bare feltene brukeren endret; en ny gjentakelse eller
--    dato over et bytte av eier avvises (22023).
-- 6. **Flyttede forekomster** følger den faktiske datoen: en forekomst som
--    er flyttet over datoen en serie deles, slettes eller overføres ved, løses
--    ut som en egen rad med den samme identiteten (`opprinnelig`), så den
--    beholder eieren og historikken som hører til datoen den faktisk har.
--    Identiteten er brukt (`utlost`) og regnes aldri ut i serien igjen, og
--    hver kommando kontrollerer at identitetene i roten er entydige
--    (`personal.krev_rotinvariant`).
-- 7. **Svarene og loggen** viser bare radene den innloggede kan administrere
--    (den lokale administratoren alle). Roten (`personal.aktivitetsrotter`) er
--    låsepunktet og har én revisjon, som bare øker; angre og gjør om er en ny
--    kommando som gir radene en endring rørte, tilbake det de var
--    (`personal_angre_aktivitet`).
-- 8. **Dørklokken** får slaget `aktiviteter` (tom måned, uten innhold), som
--    bare de med funksjonen `personal-aktiviteter` leser. Stempelet for
--    regelvirkningen (`personal.virkningsstempel`) ser bort fra det.
--
-- Ingen personalopplysninger: tabellene er tomme.
--
-- Tilbakeføring: en ny migrasjon som fjerner de nye funksjonene, tabellene
-- (også `personal.aktivitetsrotter`) og utløserne, setter `personal.kan` og `personal_klokker_slag` og dørklokkens
-- lesepolicy tilbake til 20261129080000, `personal.virkningsstempel` tilbake
-- til 20261130001000, og sletter radene med slaget
-- `aktiviteter`.

-- --- Handlingene ------------------------------------------------------------------

-- Som `MATRIX` i permissions.ts: alle rollene kan opprette aktiviteter, den
-- lokale administratoren administrerer alle i fagmiljøet og overfører
-- eierskap (§3.3). Eierens rett til egne aktiviteter følger av eierskapet,
-- ikke av rollen (`personal.aktivitetsmyndighet`).
create or replace function personal.kan(rolle text, handling text)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select coalesce(kan.handling = any (case kan.rolle
    when 'reader' then array['view', 'editOwnStatus', 'createActivity']
    when 'planner' then array['view', 'editOwnStatus', 'editCalendar', 'editPeople', 'editDutyShare', 'createActivity']
    when 'localAdmin' then array['view', 'editOwnStatus', 'editCalendar', 'editPeople', 'editDutyShare', 'editRules', 'manageExemption', 'managePlanners', 'createActivity', 'manageActivities', 'transferActivity']
  end), false)
$$;

revoke all on function personal.kan(text, text) from public, anon, authenticated, service_role;

-- --- Porten -----------------------------------------------------------------------

-- --- Kategoriene ------------------------------------------------------------------

-- Standardkategoriene (§3.1), som `STANDARDKATEGORIER` i aktiviteter.ts (en
-- test holder dem like). Ikonene er navn i appens ikonregister.
create function personal.standardkategorier()
returns jsonb
language sql
immutable
set search_path = ''
as $$
  select '[
    {"nokkel": "mote", "navn": "Møter", "ikon": "grupper"},
    {"nokkel": "sosialt", "navn": "Sosialt", "ikon": "cup"},
    {"nokkel": "paaminnelse", "navn": "Påminnelser", "ikon": "bell"},
    {"nokkel": "informasjon", "navn": "Informasjon", "ikon": "info2"}
  ]'::jsonb
$$;

revoke all on function personal.standardkategorier() from public, anon, authenticated, service_role;

-- Kategoriene per omfang, med stabile nøkler. En kategori som går ut av bruk
-- (`aktiv` usann), kan ikke velges for nye aktiviteter, men de som har den,
-- vises som før. Ingen redigering fra appen ennå (§3.1).
create table personal.aktivitetskategorier (
  id uuid primary key default gen_random_uuid(),
  omfang_type text not null default 'fagmiljo',
  fagmiljo_id uuid references public.fagmiljoer (id),
  gruppe_id uuid references public.grupper (id),
  nokkel text not null,
  navn text not null,
  ikon text not null,
  rekkefolge smallint not null,
  aktiv boolean not null default true,
  constraint aktivitetskategorier_omfang check (
    (omfang_type = 'fagmiljo' and fagmiljo_id is not null and gruppe_id is null)
    or (omfang_type = 'gruppe' and gruppe_id is not null and fagmiljo_id is null)
  ),
  constraint aktivitetskategorier_nokkel check (nokkel ~ '^[a-z0-9]+(-[a-z0-9]+)*$' and char_length(nokkel) <= 40),
  constraint aktivitetskategorier_navn check (char_length(navn) between 1 and 40 and navn = btrim(navn)),
  constraint aktivitetskategorier_ikon check (ikon ~ '^[a-z0-9]+(-[a-z0-9]+)*$' and char_length(ikon) <= 40),
  constraint aktivitetskategorier_unik unique nulls not distinct (omfang_type, fagmiljo_id, gruppe_id, nokkel)
);

alter table personal.aktivitetskategorier enable row level security;

comment on table personal.aktivitetskategorier is
  'Kategoriene for felles aktiviteter per omfang (fagmiljø, senere gruppe), med stabile nøkler (docs/personal-aktiviteter.md §3.1).';

-- Legger inn standardkategoriene for fagmiljøet første gang noen oppretter en
-- aktivitet der. Ingen endring når de finnes.
create function personal.sikre_kategorier(fagmiljo uuid)
returns void
language sql
security definer
set search_path = ''
as $$
  insert into personal.aktivitetskategorier (omfang_type, fagmiljo_id, nokkel, navn, ikon, rekkefolge)
  select 'fagmiljo', sikre_kategorier.fagmiljo, k ->> 'nokkel', k ->> 'navn', k ->> 'ikon', n
  from jsonb_array_elements(personal.standardkategorier()) with ordinality e (k, n)
  where not exists (
    select 1 from personal.aktivitetskategorier a
    where a.omfang_type = 'fagmiljo' and a.fagmiljo_id = sikre_kategorier.fagmiljo
  )
  on conflict do nothing
$$;

revoke all on function personal.sikre_kategorier(uuid) from public, anon, authenticated, service_role;

-- Kategoriene i fagmiljøet som `[{nokkel, navn, ikon, aktiv}]` i rekkefølgen
-- deres, eller standardkategoriene når ingen aktivitet er opprettet der ennå.
create function personal.kategorier_json(fagmiljo uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(
    (
      select jsonb_agg(jsonb_build_object('nokkel', k.nokkel, 'navn', k.navn, 'ikon', k.ikon, 'aktiv', k.aktiv) order by k.rekkefolge, k.nokkel)
      from personal.aktivitetskategorier k
      where k.omfang_type = 'fagmiljo' and k.fagmiljo_id = kategorier_json.fagmiljo
    ),
    (select jsonb_agg(s || '{"aktiv": true}'::jsonb order by n) from jsonb_array_elements(personal.standardkategorier()) with ordinality e (s, n))
  )
$$;

revoke all on function personal.kategorier_json(uuid) from public, anon, authenticated, service_role;

-- --- Seriene og unntakene ---------------------------------------------------------

-- Én rad per serie (roten), varig også når alle radene i den er slettet:
-- låsepunktet hver kommando tar først, og rotens revisjon, som bare øker
-- (`personal.ny_rotrevisjon`). En endring et annet sted i serien gir derfor
-- `PT409`, også etter at en angret opprettelse er gjort om (ingen felles
-- sekvens på tvers av aktivitetene). Fjernes av oppbevaringen når roten
-- verken har rader eller logg.
create table personal.aktivitetsrotter (
  rot uuid primary key,
  revisjon integer not null default 0,
  constraint aktivitetsrotter_revisjon check (revisjon >= 0)
);

alter table personal.aktivitetsrotter enable row level security;

comment on table personal.aktivitetsrotter is
  'Roten til en felles aktivitet: låsepunktet og revisjonen for alle radene i serien (docs/personal-aktiviteter.md §9.5).';

-- Én rad per segment av en serie, eller en enkelt aktivitet (`regel` tom).
-- `start` er forankringen regelen regnes fra; `gyldig_fra` og `slutt` avgrenser
-- segmentet etter en oppdeling (§9.3) eller oppbevaringstiden, uten å flytte
-- forankringen, så antall og intervall regnes som før. `rot` er stabil
-- gjennom oppdelingene, og en forekomst er `(rot, opprinnelig dato)`;
-- revisjonen er rotens (`personal.aktivitetsrotter`).
create table personal.aktivitetsserier (
  id uuid primary key default gen_random_uuid(),
  rot uuid not null references personal.aktivitetsrotter (rot),
  omfang_type text not null default 'fagmiljo',
  fagmiljo_id uuid references public.fagmiljoer (id),
  gruppe_id uuid references public.grupper (id),
  kategori_id uuid not null references personal.aktivitetskategorier (id),
  tittel text not null,
  beskrivelse text,
  start date not null,
  gyldig_fra date,
  slutt date,
  dager smallint not null default 1,
  fra_min smallint,
  til_min smallint,
  regel jsonb,
  malgruppe jsonb not null,
  eier uuid references public.profiles (id) on delete set null,
  opprettet_av uuid references public.profiles (id) on delete set null,
  opprettet_kl timestamptz not null default now(),
  endret_av uuid references public.profiles (id) on delete set null,
  endret_kl timestamptz not null default now(),
  -- En utløst forekomst (en flyttet forekomst som står for seg selv etter en
  -- deling, sletting eller overføring): den opprinnelige datoen i serien, så
  -- identiteten `(rot, opprinnelig)` står. Bare uten regel.
  opprinnelig date,
  constraint aktivitetsserier_utlost check (opprinnelig is null or regel is null),
  constraint aktivitetsserier_omfang check (
    (omfang_type = 'fagmiljo' and fagmiljo_id is not null and gruppe_id is null)
    or (omfang_type = 'gruppe' and gruppe_id is not null and fagmiljo_id is null)
  ),
  constraint aktivitetsserier_datoer check (
    start between date '2000-01-01' and date '2099-12-31'
    and (gyldig_fra is null or gyldig_fra > start)
    and (slutt is null or slutt >= coalesce(gyldig_fra, start))
  ),
  constraint aktivitetsserier_dager check (dager between 1 and 31),
  constraint aktivitetsserier_tid check (
    (fra_min is null) = (til_min is null)
    and (fra_min is null or (fra_min between 0 and 1439 and til_min between 1 and 1440 and (dager > 1 or fra_min < til_min)))
  ),
  constraint aktivitetsserier_enkel check (regel is not null or (gyldig_fra is null and slutt is null))
);

create index aktivitetsserier_fagmiljo on personal.aktivitetsserier (fagmiljo_id, start);
create index aktivitetsserier_rot on personal.aktivitetsserier (rot);
create index aktivitetsserier_eier on personal.aktivitetsserier (eier);
-- Én identitet per forekomst som står for seg selv (§9.3).
create unique index aktivitetsserier_utlost on personal.aktivitetsserier (rot, opprinnelig) where opprinnelig is not null;

alter table personal.aktivitetsserier enable row level security;

comment on table personal.aktivitetsserier is
  'Felles aktiviteter: én rad per segment av en serie eller en enkelt aktivitet, med omfang, kategori, tekst, tid, regel, målgruppe og eier (docs/personal-aktiviteter.md §9.5).';

-- Unntak for én forekomst (`dato` er den opprinnelige datoen): `slettet`,
-- `endret` med hele forekomsten slik den nå er (ny dato, varighet, tid,
-- kategori, tekst og målgruppe), eller `utlost`: identiteten er brukt av en
-- forekomst som står for seg selv, eller som er fjernet etter
-- oppbevaringstiden, og datoen skal aldri regnes ut i serien igjen. Et
-- `utlost` følger raden gjennom delinger og nye gjentakelser, og kan ikke
-- gjenopprettes.
create table personal.aktivitetsunntak (
  serie_id uuid not null references personal.aktivitetsserier (id) on delete cascade,
  dato date not null,
  art text not null,
  ny_dato date,
  dager smallint,
  fra_min smallint,
  til_min smallint,
  kategori_id uuid references personal.aktivitetskategorier (id),
  tittel text,
  beskrivelse text,
  malgruppe jsonb,
  primary key (serie_id, dato),
  constraint aktivitetsunntak_art check (
    (art in ('slettet', 'utlost') and ny_dato is null and dager is null and fra_min is null and til_min is null
      and kategori_id is null and tittel is null and beskrivelse is null and malgruppe is null)
    or (art = 'endret' and ny_dato is not null and dager is not null and kategori_id is not null
      and tittel is not null and malgruppe is not null)
  ),
  constraint aktivitetsunntak_dager check (dager is null or dager between 1 and 31),
  constraint aktivitetsunntak_tid check (
    (fra_min is null) = (til_min is null)
    and (fra_min is null or (fra_min between 0 and 1439 and til_min between 1 and 1440 and (dager > 1 or fra_min < til_min)))
  )
);

create index aktivitetsunntak_ny_dato on personal.aktivitetsunntak (ny_dato) where art = 'endret';

alter table personal.aktivitetsunntak enable row level security;

comment on table personal.aktivitetsunntak is
  'Unntak for én forekomst i en aktivitetsserie: slettet, endret med hele forekomsten, eller utløst (docs/personal-aktiviteter.md §9.3).';

-- Uforanderlig endringslogg: hvem, når, hva og før/etter. Leses bare av
-- eieren og den lokale administratoren (`public.personal_aktivitetslogg`).
create table personal.aktivitetslogg (
  id bigint generated always as identity primary key,
  fagmiljo_id uuid not null references public.fagmiljoer (id),
  rot uuid not null,
  aktor uuid references public.profiles (id) on delete set null,
  tid timestamptz not null default now(),
  handling text not null,
  omfang text,
  dato date,
  foer jsonb,
  etter jsonb,
  constraint aktivitetslogg_handling check (handling in ('opprettet', 'endret', 'slettet', 'gjenopprettet', 'overfort', 'angret')),
  constraint aktivitetslogg_omfang check (omfang is null or omfang in ('bare_denne', 'fremtidige', 'hele'))
);

create index aktivitetslogg_rot on personal.aktivitetslogg (fagmiljo_id, rot, id);

alter table personal.aktivitetslogg enable row level security;

comment on table personal.aktivitetslogg is
  'Endringsloggen for felles aktiviteter; uforanderlig, leses bare av eieren og lokal administrator (docs/personal-aktiviteter.md §9.5).';

create function personal.aktivitetslogg_uforanderlig()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'UPDATE' and personal.bare_kontosletting(to_jsonb(old), to_jsonb(new), array['aktor']) then
    return new;
  end if;
  -- Kontoen fjernes fra bildene før og etter når den slettes
  -- (`personal.aktivitetslogg_uten_konto`); ingenting annet endres.
  if tg_op = 'UPDATE' and current_setting('personal.anonymiserer_aktivitetslogg', true) = 'ja'
     and (to_jsonb(old) - array['foer', 'etter']) = (to_jsonb(new) - array['foer', 'etter']) then
    return new;
  end if;
  -- Oppbevaringstiden (`personal.rydd_aktiviteter`), bare fra serveren.
  if tg_op = 'DELETE' and current_setting('personal.rydder_aktiviteter', true) = 'ja' then
    return old;
  end if;
  raise exception 'Endringsloggen for aktivitetene kan ikke endres.' using errcode = '23514';
end;
$$;

create trigger aktivitetslogg_uforanderlig before update or delete on personal.aktivitetslogg
for each row execute function personal.aktivitetslogg_uforanderlig();

-- --- Kontrollene ------------------------------------------------------------------

-- Feilen i en tekst, eller null: lengden (regnet som i JavaScript), og ingenting
-- som ligner et fødselsnummer (§6). `navn` er feltet i meldingen.
create function personal.aktivitetstekstfeil(tekst text, navn text, maks integer, paakrevd boolean)
returns text
language sql
immutable
set search_path = ''
as $$
  select case
    when tekst is null or btrim(tekst) = '' then
      case when paakrevd then format('%s må fylles ut.', navn) end
    when char_length(tekst) + (select count(*) from regexp_matches(tekst, '[\U00010000-\U0010ffff]', 'g')) > maks then
      format('%s kan være høyst %s tegn.', navn, maks)
    when personal.ligner_fodselsnummer(tekst) then
      format('%s ligner et fødselsnummer og kan ikke lagres.', navn)
  end
$$;

revoke all on function personal.aktivitetstekstfeil(text, text, integer, boolean) from public, anon, authenticated, service_role;

-- Feilen i formen på en målgruppe, eller null (§3.2, `malgruppefeil` i
-- aktiviteter.ts): `{type: 'alle'}`, `{type: 'stillinger', stillinger: [id]}`
-- eller `{type: 'personer', personer: [medarbeider-ID]}`, ikke tom, uten
-- dubletter. Stillingene må finnes, og personene være medarbeidere i
-- fagmiljøet.
create function personal.malgruppefeil(fagmiljo uuid, m jsonb)
returns text
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  t constant text := m ->> 'type';
  liste jsonb;
begin
  if jsonb_typeof(m) is distinct from 'object' or t is null or t not in ('alle', 'stillinger', 'personer') then
    return 'Velg hvem aktiviteten gjelder.';
  end if;
  if t = 'alle' then
    return case when exists (select 1 from jsonb_object_keys(m) k where k <> 'type') then 'Målgruppen har feil form.' end;
  end if;
  if exists (select 1 from jsonb_object_keys(m) k where k not in ('type', t)) or jsonb_typeof(m -> t) is distinct from 'array' then
    return 'Målgruppen har feil form.';
  end if;
  liste := m -> t;
  if jsonb_array_length(liste) = 0 then
    return case t when 'stillinger' then 'Velg minst én stilling.' else 'Velg minst én medarbeider.' end;
  end if;
  if jsonb_array_length(liste) > 500
     or exists (
       select 1 from jsonb_array_elements(liste) e
       where jsonb_typeof(e) <> 'string' or (e #>> '{}') !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
     )
     or (select count(distinct e #>> '{}') from jsonb_array_elements(liste) e) <> jsonb_array_length(liste) then
    return 'Målgruppen har feil form.';
  end if;
  if t = 'stillinger' then
    if exists (
      select 1 from jsonb_array_elements_text(liste) e
      where not exists (select 1 from public.stillinger s where s.id = e::uuid)
    ) then
      return 'En valgt stilling finnes ikke.';
    end if;
  elsif exists (
    select 1 from jsonb_array_elements_text(liste) e
    where not exists (
      select 1 from personal.medarbeidere x where x.id = e::uuid and x.fagmiljo_id = malgruppefeil.fagmiljo
    )
  ) then
    return 'Bare medarbeidere i fagmiljøet kan velges.';
  end if;
  return null;
end;
$$;

revoke all on function personal.malgruppefeil(uuid, jsonb) from public, anon, authenticated, service_role;

-- Feilen i tidsrommet, eller null: heldag (begge tomme) eller fra og til i
-- minutter fra midnatt, og til etter fra på en endagsaktivitet.
create function personal.aktivitetstidfeil(dager integer, fra integer, til integer)
returns text
language sql
immutable
set search_path = ''
as $$
  select case
    when (fra is null) <> (til is null) then 'Velg både start og slutt, eller heldag.'
    when fra is null then null
    when fra not between 0 and 1439 or til not between 1 and 1440 then 'Klokkeslettet er ugyldig.'
    when dager = 1 and til <= fra then 'Slutten må være etter starten.'
  end
$$;

revoke all on function personal.aktivitetstidfeil(integer, integer, integer) from public, anon, authenticated, service_role;

-- Feilene i en aktivitet slik kommandoene tar imot den (`aktivitetsfeil` i
-- aktiviteter.ts, med de samme meldingene): `{kategori, tittel, beskrivelse,
-- start, dager, fra, til, regel, malgruppe}`. `ny_kategori` krever en kategori
-- i bruk; en eksisterende aktivitet kan beholde en kategori som har gått ut.
create function personal.aktivitetsfeil(fagmiljo uuid, a jsonb, gammel_kategori text default null)
returns text[]
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  feil text[] := '{}';
  f text;
  start date;
  dager integer;
  k personal.aktivitetskategorier;
begin
  if jsonb_typeof(a) is distinct from 'object'
     or exists (select 1 from jsonb_object_keys(a) x where x not in ('kategori', 'tittel', 'beskrivelse', 'start', 'dager', 'fra', 'til', 'regel', 'malgruppe'))
     or jsonb_typeof(a -> 'kategori') is distinct from 'string'
     or jsonb_typeof(a -> 'tittel') is distinct from 'string'
     or coalesce(jsonb_typeof(a -> 'beskrivelse'), 'null') not in ('string', 'null')
     or jsonb_typeof(a -> 'start') is distinct from 'string'
     or (a ->> 'start') !~ '^\d{4}-\d{2}-\d{2}$'
     or jsonb_typeof(a -> 'dager') is distinct from 'number'
     or (a ->> 'dager') !~ '^[0-9]{1,2}$'
     or coalesce(jsonb_typeof(a -> 'fra'), 'null') not in ('number', 'null')
     or coalesce(jsonb_typeof(a -> 'til'), 'null') not in ('number', 'null')
     or coalesce(a ->> 'fra', '0') !~ '^[0-9]{1,4}$'
     or coalesce(a ->> 'til', '0') !~ '^[0-9]{1,4}$'
     or coalesce(jsonb_typeof(a -> 'regel'), 'null') not in ('object', 'null') then
    return array['Aktiviteten har feil form.'];
  end if;
  begin
    start := (a ->> 'start')::date;
  exception when others then
    return array['Aktiviteten har feil form.'];
  end;
  dager := (a ->> 'dager')::integer;

  select * into k from personal.aktivitetskategorier x
  where x.omfang_type = 'fagmiljo' and x.fagmiljo_id = aktivitetsfeil.fagmiljo and x.nokkel = a ->> 'kategori';
  if k.id is null and not exists (
    select 1 from jsonb_array_elements(personal.standardkategorier()) s where s ->> 'nokkel' = a ->> 'kategori'
  ) or (k.id is not null and not k.aktiv and (a ->> 'kategori') is distinct from aktivitetsfeil.gammel_kategori) then
    feil := array_append(feil, 'Velg en kategori.');
  end if;
  f := personal.aktivitetstekstfeil(a ->> 'tittel', 'Tittelen', 80, true);
  if f is not null then feil := array_append(feil, f); end if;
  f := personal.aktivitetstekstfeil(a ->> 'beskrivelse', 'Beskrivelsen', 2000, false);
  if f is not null then feil := array_append(feil, f); end if;
  if start not between date '2000-01-01' and date '2099-12-31' then
    feil := array_append(feil, 'Datoen må være i årene 2000–2099.');
  end if;
  if dager not between 1 and 31 then
    feil := array_append(feil, 'En aktivitet kan vare fra 1 til 31 dager.');
  end if;
  f := personal.aktivitetstidfeil(dager, (a ->> 'fra')::integer, (a ->> 'til')::integer);
  if f is not null then feil := array_append(feil, f); end if;
  if jsonb_typeof(a -> 'regel') = 'object' then
    f := personal.gjentakelsesfeil(start, a -> 'regel');
    if f is not null then feil := array_append(feil, f); end if;
  end if;
  f := personal.malgruppefeil(aktivitetsfeil.fagmiljo, a -> 'malgruppe');
  if f is not null then feil := array_append(feil, f); end if;
  return feil;
end;
$$;

revoke all on function personal.aktivitetsfeil(uuid, jsonb, text) from public, anon, authenticated, service_role;

-- Hører kategorien til omfanget?
create function personal.kategori_i_omfang(kategori uuid, omfang_type text, fagmiljo uuid, gruppe uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from personal.aktivitetskategorier k
    where k.id = kategori_i_omfang.kategori and k.omfang_type = kategori_i_omfang.omfang_type
      and k.fagmiljo_id is not distinct from kategori_i_omfang.fagmiljo and k.gruppe_id is not distinct from kategori_i_omfang.gruppe
  )
$$;

revoke all on function personal.kategori_i_omfang(uuid, text, uuid, uuid) from public, anon, authenticated, service_role;

-- Formen på radene, også rett i tabellen: tekstene, målgruppen og regelen.
-- Omfanget, roten, oppretteren og forankringen kan ikke endres.
create function personal.kontroller_aktivitetsserie()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  f text;
begin
  if tg_op = 'UPDATE' and (
    new.rot <> old.rot or new.omfang_type <> old.omfang_type
    or new.fagmiljo_id is distinct from old.fagmiljo_id or new.gruppe_id is distinct from old.gruppe_id
    or new.opprettet_kl <> old.opprettet_kl
    or (new.opprettet_av is distinct from old.opprettet_av and new.opprettet_av is not null)
  ) then
    raise exception 'Omfanget og opprinnelsen til en aktivitet kan ikke endres.' using errcode = '23514';
  end if;
  if not personal.kategori_i_omfang(new.kategori_id, new.omfang_type, new.fagmiljo_id, new.gruppe_id) then
    raise exception 'Kategorien hører til et annet omfang.' using errcode = '23514';
  end if;
  f := coalesce(
    personal.aktivitetstekstfeil(new.tittel, 'Tittelen', 80, true),
    personal.aktivitetstekstfeil(new.beskrivelse, 'Beskrivelsen', 2000, false),
    case when new.fagmiljo_id is not null and (tg_op = 'INSERT' or new.malgruppe is distinct from old.malgruppe)
      then personal.malgruppefeil(new.fagmiljo_id, new.malgruppe) end,
    case when new.regel is not null then personal.gjentakelsesfeil(new.start, new.regel) end
  );
  if f is not null then
    raise exception '%', f using errcode = '23514';
  end if;
  -- Roten finnes så lenge noe har den (låsepunktet og revisjonen).
  if tg_op = 'INSERT' then
    insert into personal.aktivitetsrotter as r (rot) values (new.rot) on conflict (rot) do nothing;
  end if;
  return new;
end;
$$;

create trigger aktivitetsserier_kontroll before insert or update on personal.aktivitetsserier
for each row execute function personal.kontroller_aktivitetsserie();

-- --- Datoene ------------------------------------------------------------------------

-- Den første og siste dagen en rad kan ha forekomster, uten hensyn til regelen.
create function personal.aktivitetens_fra(s personal.aktivitetsserier)
returns date
language sql
immutable
set search_path = ''
as $$ select coalesce(s.gyldig_fra, s.start) $$;

revoke all on function personal.aktivitetens_fra(personal.aktivitetsserier) from public, anon, authenticated, service_role;

-- De opprinnelige datoene til radens forekomster i tidsrommet, stigende: én
-- beregning med motoren fra A1, i biter på høyst 300 dager.
create function personal.aktivitetsdatoer(s personal.aktivitetsserier, fra date, til date)
returns setof date
language plpgsql
immutable
set search_path = ''
as $$
declare
  a date := greatest(fra, personal.aktivitetens_fra(s));
  b date := least(til, coalesce(s.slutt, date '2099-12-31'));
  c date;
begin
  if s.regel is null then
    if s.start between fra and til then
      return next s.start;
    end if;
    return;
  end if;
  while a <= b loop
    c := least(b, a + 299);
    return query select d from personal.gjentakelse_datoer(s.start, s.regel, a, c) d;
    a := c + 1;
  end loop;
end;
$$;

revoke all on function personal.aktivitetsdatoer(personal.aktivitetsserier, date, date) from public, anon, authenticated, service_role;

-- Den første opprinnelige datoen fra og med `fra`, eller null.
create function personal.forste_aktivitetsdato(s personal.aktivitetsserier, fra date)
returns date
language plpgsql
immutable
set search_path = ''
as $$
declare
  a date := greatest(fra, personal.aktivitetens_fra(s));
  b constant date := coalesce(s.slutt, date '2099-12-31');
  d date;
begin
  while a <= b loop
    d := (select min(x) from personal.aktivitetsdatoer(s, a, least(b, a + 299)) x);
    if d is not null then
      return d;
    end if;
    a := a + 300;
  end loop;
  return null;
end;
$$;

revoke all on function personal.forste_aktivitetsdato(personal.aktivitetsserier, date) from public, anon, authenticated, service_role;

create function personal.er_aktivitetsdato(s personal.aktivitetsserier, dato date)
returns boolean
language sql
immutable
set search_path = ''
as $$ select exists (select 1 from personal.aktivitetsdatoer(s, dato, dato)) $$;

revoke all on function personal.er_aktivitetsdato(personal.aktivitetsserier, date) from public, anon, authenticated, service_role;

-- Et unntak gjelder en forekomst serien har; et `utlost` kan stå på en dato
-- raden ikke (lenger) regner ut, så identiteten aldri tas i bruk på nytt.
create function personal.kontroller_aktivitetsunntak()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  s personal.aktivitetsserier;
  f text;
begin
  select * into s from personal.aktivitetsserier x where x.id = new.serie_id;
  if s.opprinnelig is not null
     or (new.art <> 'utlost' and (s.regel is null or not personal.er_aktivitetsdato(s, new.dato))) then
    raise exception 'Unntaket gjelder ingen forekomst i serien.' using errcode = '23514';
  end if;
  if new.art = 'endret' then
    if not personal.kategori_i_omfang(new.kategori_id, s.omfang_type, s.fagmiljo_id, s.gruppe_id) then
      raise exception 'Kategorien hører til et annet omfang.' using errcode = '23514';
    end if;
    f := coalesce(
      personal.aktivitetstekstfeil(new.tittel, 'Tittelen', 80, true),
      personal.aktivitetstekstfeil(new.beskrivelse, 'Beskrivelsen', 2000, false),
      case when s.fagmiljo_id is not null and (tg_op = 'INSERT' or new.malgruppe is distinct from old.malgruppe)
        then personal.malgruppefeil(s.fagmiljo_id, new.malgruppe) end
    );
    if f is not null then
      raise exception '%', f using errcode = '23514';
    end if;
  end if;
  return new;
end;
$$;

create trigger aktivitetsunntak_kontroll before insert or update on personal.aktivitetsunntak
for each row execute function personal.kontroller_aktivitetsunntak();

-- Alle effektive forekomster i fagmiljøet som overlapper tidsrommet (høyst
-- 400 dager), før målgruppen: de genererte uten unntak, og de endrede der den
-- nye datoen overlapper. Én beregning for kalenderen, Mine aktiviteter,
-- dashboardet og administrasjonen (§2.2).
create function personal.aktivitetsforekomster(fagmiljo uuid, fra date, til date)
returns table (
  serie_id uuid, rot uuid, opprinnelig date, dato date, dager smallint, fra_min smallint, til_min smallint,
  kategori_id uuid, tittel text, beskrivelse text, malgruppe jsonb, gjentas boolean, endret boolean, eier uuid
)
language sql
stable
security definer
set search_path = ''
as $$
  with s as (
    select x.* from personal.aktivitetsserier x
    where x.omfang_type = 'fagmiljo' and x.fagmiljo_id = aktivitetsforekomster.fagmiljo
      and x.start <= aktivitetsforekomster.til
      and (x.slutt is null or x.slutt >= aktivitetsforekomster.fra - 30)
  )
  select s.id, s.rot, coalesce(s.opprinnelig, d), d, s.dager, s.fra_min, s.til_min, s.kategori_id, s.tittel, s.beskrivelse, s.malgruppe,
    s.regel is not null or s.opprinnelig is not null, s.opprinnelig is not null, s.eier
  from s
  cross join lateral personal.aktivitetsdatoer(s, aktivitetsforekomster.fra - (s.dager - 1), aktivitetsforekomster.til) d
  where not exists (select 1 from personal.aktivitetsunntak u where u.serie_id = s.id and u.dato = d)
  union all
  select x.id, x.rot, u.dato, u.ny_dato, u.dager, u.fra_min, u.til_min, u.kategori_id, u.tittel, u.beskrivelse, u.malgruppe,
    true, true, x.eier
  from personal.aktivitetsunntak u
  join personal.aktivitetsserier x on x.id = u.serie_id
  where u.art = 'endret' and x.omfang_type = 'fagmiljo' and x.fagmiljo_id = aktivitetsforekomster.fagmiljo
    and u.ny_dato <= aktivitetsforekomster.til and u.ny_dato + (u.dager - 1) >= aktivitetsforekomster.fra
    and u.dato >= personal.aktivitetens_fra(x)
$$;

revoke all on function personal.aktivitetsforekomster(uuid, date, date) from public, anon, authenticated, service_role;

-- Er medarbeideren i målgruppen (§3.2): alle, stillingen hen har den dagen
-- (`stilling`), eller valgt som person. Kalleren krever i tillegg at
-- medarbeideren er aktiv den dagen; målgruppen gir aldri tilgang alene, og
-- porten krever aktivt medlemskap nå.
create function personal.angaar(malgruppe jsonb, medarbeider uuid, stilling uuid)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select medarbeider is not null and case malgruppe ->> 'type'
    when 'alle' then true
    when 'personer' then malgruppe -> 'personer' ? medarbeider::text
    when 'stillinger' then stilling is not null and malgruppe -> 'stillinger' ? stilling::text
    else false
  end
$$;

revoke all on function personal.angaar(jsonb, uuid, uuid) from public, anon, authenticated, service_role;

-- --- Myndigheten ----------------------------------------------------------------------

-- Hva brukeren kan gjøre med en rad, avledet av omfanget (§3.3, §9.7): i et
-- fagmiljø administrerer eieren egne rader og den lokale administratoren
-- alle, og bare den lokale administratoren overfører. Begge krever rollen
-- (aktivt eget medlemskap med Personal) og funksjonen `personal-aktiviteter`.
-- Grupper er ikke bygd og gir ingenting.
create function personal.aktivitetsmyndighet(omfang_type text, fagmiljo uuid, gruppe uuid, eier uuid, bruker uuid,
  out administrere boolean, out overfore boolean)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  r text;
begin
  administrere := false;
  overfore := false;
  if aktivitetsmyndighet.omfang_type <> 'fagmiljo' or aktivitetsmyndighet.bruker is null then
    return;
  end if;
  r := personal.rolle(aktivitetsmyndighet.fagmiljo, aktivitetsmyndighet.bruker);
  if r is null or not intern.funksjon_tilgjengelig('personal-aktiviteter', aktivitetsmyndighet.fagmiljo, aktivitetsmyndighet.bruker) then
    return;
  end if;
  -- Alltid sann eller usann: en aktivitet uten eier (kontoen er slettet) forvaltes
  -- bare av den lokale administratoren.
  administrere := coalesce(personal.kan(r, 'manageActivities'), false) or coalesce(aktivitetsmyndighet.eier = aktivitetsmyndighet.bruker, false);
  overfore := coalesce(personal.kan(r, 'transferActivity'), false);
end;
$$;

revoke all on function personal.aktivitetsmyndighet(text, uuid, uuid, uuid, uuid) from public, anon, authenticated, service_role;

-- --- Svarene --------------------------------------------------------------------------

create function personal.kontonavn(bruker uuid)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(nullif(btrim(concat_ws(' ', p.first_name, p.last_name)), ''), p.username)
  from public.profiles p where p.id = kontonavn.bruker
$$;

revoke all on function personal.kontonavn(uuid) from public, anon, authenticated, service_role;

create function personal.omfang_json(omfang_type text, fagmiljo uuid, gruppe uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select case omfang_json.omfang_type
    when 'fagmiljo' then jsonb_build_object('type', 'fagmiljo', 'id', omfang_json.fagmiljo, 'navn', (select f.navn from public.fagmiljoer f where f.id = omfang_json.fagmiljo))
    else jsonb_build_object('type', 'gruppe', 'id', omfang_json.gruppe, 'navn', (select g.navn from public.grupper g where g.id = omfang_json.gruppe))
  end
$$;

revoke all on function personal.omfang_json(text, uuid, uuid) from public, anon, authenticated, service_role;

create function personal.kategori_json(kategori uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object('nokkel', k.nokkel, 'navn', k.navn, 'ikon', k.ikon, 'aktiv', k.aktiv)
  from personal.aktivitetskategorier k where k.id = kategori_json.kategori
$$;

revoke all on function personal.kategori_json(uuid) from public, anon, authenticated, service_role;

-- En rad slik administrasjonen og loggen ser den.
create function personal.aktivitetsserie_json(s personal.aktivitetsserier, med_navn boolean default true)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'id', s.id,
    'rot', s.rot,
    'revisjon', (select r.revisjon from personal.aktivitetsrotter r where r.rot = s.rot),
    'opprinnelig', s.opprinnelig,
    'omfang', personal.omfang_json(s.omfang_type, s.fagmiljo_id, s.gruppe_id),
    'kategori', personal.kategori_json(s.kategori_id),
    'tittel', s.tittel,
    'beskrivelse', s.beskrivelse,
    'start', s.start,
    'gyldig_fra', s.gyldig_fra,
    'slutt', s.slutt,
    'dager', s.dager,
    'fra', s.fra_min,
    'til', s.til_min,
    'regel', s.regel,
    'malgruppe', s.malgruppe,
    'eier', case when s.eier is not null then jsonb_build_object('id', s.eier) || case when med_navn then jsonb_build_object('navn', personal.kontonavn(s.eier)) else '{}' end end,
    'opprettet_av', case when s.opprettet_av is not null then jsonb_build_object('id', s.opprettet_av) || case when med_navn then jsonb_build_object('navn', personal.kontonavn(s.opprettet_av)) else '{}' end end,
    'opprettet_kl', s.opprettet_kl,
    'endret_kl', s.endret_kl,
    'unntak', coalesce((
      select jsonb_agg(jsonb_build_object(
        'dato', u.dato, 'art', u.art, 'ny_dato', u.ny_dato, 'dager', u.dager, 'fra', u.fra_min, 'til', u.til_min,
        'kategori', case when u.kategori_id is not null then personal.kategori_json(u.kategori_id) end,
        'tittel', u.tittel, 'beskrivelse', u.beskrivelse, 'malgruppe', u.malgruppe
      ) order by u.dato)
      from personal.aktivitetsunntak u where u.serie_id = s.id
    ), '[]'::jsonb)
  )
$$;

revoke all on function personal.aktivitetsserie_json(personal.aktivitetsserier, boolean) from public, anon, authenticated, service_role;

-- --- Loggen og dørklokken -------------------------------------------------------------

-- Identitetene i roten er entydige (§9.3), på tvers av segmentene og radene
-- som står for seg selv: segmentene overlapper ikke, en rad som står for seg
-- selv har en identitet ingen del av serien regner ut (den har et `utlost`
-- eller `slettet` der), og en enkelt aktivitet har ikke den samme datoen som
-- en slik rad. `22023` når en enkelt aktivitet ville fått en brukt dato,
-- ellers `23514`.
create function personal.krev_rotinvariant(rot uuid)
returns void
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if exists (
    select 1 from personal.aktivitetsserier a
    join personal.aktivitetsserier b on b.rot = a.rot and b.id > a.id and b.opprinnelig is null
    where a.rot = krev_rotinvariant.rot and a.opprinnelig is null
      and coalesce(a.gyldig_fra, a.start) <= case when b.regel is null then b.start else coalesce(b.slutt, date '2099-12-31') end
      and coalesce(b.gyldig_fra, b.start) <= case when a.regel is null then a.start else coalesce(a.slutt, date '2099-12-31') end
  ) then
    raise exception 'Delene av serien overlapper.' using errcode = '23514';
  end if;
  if exists (
    select 1 from personal.aktivitetsserier e
    join personal.aktivitetsserier x on x.rot = e.rot and x.opprinnelig is null and x.regel is null and x.start = e.opprinnelig
    where e.rot = krev_rotinvariant.rot and e.opprinnelig is not null
  ) then
    raise exception 'Datoen er alt brukt av en forekomst i serien som står for seg selv. Velg en annen dato.' using errcode = '22023';
  end if;
  if exists (
    select 1 from personal.aktivitetsserier e
    join personal.aktivitetsserier x on x.rot = e.rot and x.opprinnelig is null and x.regel is not null
    where e.rot = krev_rotinvariant.rot and e.opprinnelig is not null
      and personal.er_aktivitetsdato(x, e.opprinnelig)
      and not exists (
        select 1 from personal.aktivitetsunntak u where u.serie_id = x.id and u.dato = e.opprinnelig and u.art in ('utlost', 'slettet')
      )
  ) then
    raise exception 'Serien ville fått den samme forekomsten to ganger.' using errcode = '23514';
  end if;
end;
$$;

revoke all on function personal.krev_rotinvariant(uuid) from public, anon, authenticated, service_role;

-- Fører kommandoen i loggen og gir svaret på den: radene i roten den
-- innloggede kan administrere, og loggføringen (som angre og gjør om viser
-- til). Identitetene kontrolleres først (`personal.krev_rotinvariant`), og
-- roten får én ny revisjon.
create function personal.logg_aktivitet(fagmiljo uuid, rot uuid, handling text, omfang text, dato date, foer jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  id bigint;
begin
  perform personal.krev_rotinvariant(logg_aktivitet.rot);
  perform personal.ny_rotrevisjon(logg_aktivitet.rot);
  insert into personal.aktivitetslogg as l (fagmiljo_id, rot, aktor, handling, omfang, dato, foer, etter)
  values (logg_aktivitet.fagmiljo, logg_aktivitet.rot, (select auth.uid()), logg_aktivitet.handling, logg_aktivitet.omfang,
    logg_aktivitet.dato, logg_aktivitet.foer, personal.rot_json(logg_aktivitet.rot, false))
  returning l.id into id;
  return jsonb_build_object('serier', personal.rot_json_for(logg_aktivitet.rot), 'logg', id);
end;
$$;

revoke all on function personal.logg_aktivitet(uuid, uuid, text, text, date, jsonb) from public, anon, authenticated, service_role;

-- Radene i en rot slik de står nå: for svarene med navnene, for loggen uten
-- (navn lagres ikke i loggen, så de forsvinner med kontoen).
create function personal.rot_json(rot uuid, med_navn boolean default true)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(jsonb_agg(personal.aktivitetsserie_json(s, rot_json.med_navn) order by coalesce(s.gyldig_fra, s.start), s.id), '[]'::jsonb)
  from personal.aktivitetsserier s where s.rot = rot_json.rot
$$;

revoke all on function personal.rot_json(uuid, boolean) from public, anon, authenticated, service_role;

-- Der delen av roten den innloggede kan administrere fra segmentet `s`,
-- slutter: den første dagen i et senere segment med en eier hen ikke kan
-- administrere, eller null (den lokale administratoren, eller ingen slik).
-- «Denne og alle fremtidige» og «hele serien» gjelder bare fram dit, og
-- dialogen sier det (§2.1).
create function personal.myndighetsgrense(s personal.aktivitetsserier)
returns date
language sql
stable
security definer
set search_path = ''
as $$
  select min(coalesce(y.gyldig_fra, y.start)) from personal.aktivitetsserier y
  where y.rot = s.rot and y.opprinnelig is null and coalesce(y.gyldig_fra, y.start) > coalesce(s.gyldig_fra, s.start)
    and (personal.aktivitetsmyndighet(y.omfang_type, y.fagmiljo_id, y.gruppe_id, y.eier, (select auth.uid()))).administrere is not true
$$;

revoke all on function personal.myndighetsgrense(personal.aktivitetsserier) from public, anon, authenticated, service_role;

-- Hører segmentet `x` til den sammenhengende delen av roten den innloggede
-- kan administrere, som segmentet `s` hører til (mellom det nærmeste
-- segmentet før og etter som hen ikke kan administrere)? Det er delen
-- «denne og alle fremtidige», «hele serien» og overføringen virker i.
create function personal.i_myndighetsomrade(s personal.aktivitetsserier, x personal.aktivitetsserier)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select x.rot = s.rot and x.opprinnelig is null
    and (personal.aktivitetsmyndighet(x.omfang_type, x.fagmiljo_id, x.gruppe_id, x.eier, (select auth.uid()))).administrere
    and coalesce(x.gyldig_fra, x.start) < coalesce(personal.myndighetsgrense(s), date '9999-12-31')
    and coalesce(x.gyldig_fra, x.start) > coalesce((
      select max(coalesce(y.gyldig_fra, y.start)) from personal.aktivitetsserier y
      where y.rot = s.rot and y.opprinnelig is null and coalesce(y.gyldig_fra, y.start) < coalesce(s.gyldig_fra, s.start)
        and (personal.aktivitetsmyndighet(y.omfang_type, y.fagmiljo_id, y.gruppe_id, y.eier, (select auth.uid()))).administrere is not true
    ), date '0001-01-01')
$$;

revoke all on function personal.i_myndighetsomrade(personal.aktivitetsserier, personal.aktivitetsserier) from public, anon, authenticated, service_role;

-- En rad for den innloggede: med `grense`, den første dagen i et senere
-- segment hen ikke kan administrere (`personal.myndighetsgrense`), så
-- dialogen kan si hvor langt «denne og alle fremtidige» og «hele serien»
-- faktisk gjelder (§2.1). Ikke i loggen.
create function personal.aktivitetsserie_for(s personal.aktivitetsserier)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select personal.aktivitetsserie_json(s) || jsonb_build_object('grense', case when s.opprinnelig is null then personal.myndighetsgrense(s) end)
$$;

revoke all on function personal.aktivitetsserie_for(personal.aktivitetsserier) from public, anon, authenticated, service_role;

-- Radene i roten den innloggede kan administrere (§3.3): eieren sine, den
-- lokale administratoren alle. Svaret på hver kommando.
create function personal.rot_json_for(rot uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(jsonb_agg(personal.aktivitetsserie_for(s) order by coalesce(s.gyldig_fra, s.start), s.id), '[]'::jsonb)
  from personal.aktivitetsserier s
  where s.rot = rot_json_for.rot
    and (personal.aktivitetsmyndighet(s.omfang_type, s.fagmiljo_id, s.gruppe_id, s.eier, (select auth.uid()))).administrere
$$;

revoke all on function personal.rot_json_for(uuid) from public, anon, authenticated, service_role;

-- Gir roten en ny revisjon, som bare øker (også når roten er tom).
create function personal.ny_rotrevisjon(rot uuid)
returns void
language sql
security definer
set search_path = ''
as $$
  insert into personal.aktivitetsrotter as r (rot, revisjon) values (ny_rotrevisjon.rot, 1)
  on conflict (rot) do update set revisjon = r.revisjon + 1
$$;

revoke all on function personal.ny_rotrevisjon(uuid) from public, anon, authenticated, service_role;

-- Delene av et bilde av roten som eies av `bruker`, uten revisjonen og
-- tidspunktet (de endres for hele roten ved hver kommando).
create function personal.egne_deler(bilde jsonb, bruker uuid)
returns jsonb
language sql
immutable
set search_path = ''
as $$
  select coalesce(jsonb_agg(e - array['revisjon', 'endret_kl'] order by o), '[]'::jsonb)
  from jsonb_array_elements(case when jsonb_typeof(bilde) = 'array' then bilde else '[]'::jsonb end) with ordinality x(e, o)
  where e -> 'eier' ->> 'id' = egne_deler.bruker::text
$$;

revoke all on function personal.egne_deler(jsonb, uuid) from public, anon, authenticated, service_role;

-- Et bilde av roten uten kontoen (eieren og den som opprettet).
create function personal.uten_konto(bilde jsonb, konto uuid)
returns jsonb
language sql
immutable
set search_path = ''
as $$
  select case when jsonb_typeof(bilde) is distinct from 'array' then bilde else coalesce((
    select jsonb_agg(e
      || case when e -> 'eier' ->> 'id' = uten_konto.konto::text then '{"eier": null}'::jsonb else '{}'::jsonb end
      || case when e -> 'opprettet_av' ->> 'id' = uten_konto.konto::text then '{"opprettet_av": null}'::jsonb else '{}'::jsonb end
      order by o)
    from jsonb_array_elements(bilde) with ordinality x(e, o)), '[]'::jsonb) end
$$;

revoke all on function personal.uten_konto(jsonb, uuid) from public, anon, authenticated, service_role;

-- Når en konto slettes, fjernes den også fra bildene i loggen (som
-- fremmednøklene fjerner den fra radene og fra `aktor`).
create function personal.aktivitetslogg_uten_konto()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform set_config('personal.anonymiserer_aktivitetslogg', 'ja', true);
  update personal.aktivitetslogg l
  set foer = personal.uten_konto(l.foer, old.id), etter = personal.uten_konto(l.etter, old.id)
  where strpos(coalesce(l.foer::text, '') || coalesce(l.etter::text, ''), old.id::text) > 0;
  perform set_config('personal.anonymiserer_aktivitetslogg', '', true);
  return old;
end;
$$;

revoke all on function personal.aktivitetslogg_uten_konto() from public, anon, authenticated, service_role;

create trigger personal_aktivitetslogg_uten_konto
before delete on public.profiles
for each row execute function personal.aktivitetslogg_uten_konto();

-- Dørklokkens slag for aktivitetene, for fagmiljøet (`maned` tom), ved siden av seriene fra A2.
alter table public.personal_klokker drop constraint personal_klokker_slag;
alter table public.personal_klokker add constraint personal_klokker_slag check (
  slag in ('kalender', 'fritak', 'kladd', 'serier', 'aktiviteter')
  and (maned is not null or slag <> 'fritak')
  and (maned is null or slag not in ('kladd', 'serier', 'aktiviteter'))
);

drop policy "Den som har kalenderen, ser dørklokken" on public.personal_klokker;
create policy "Den som har kalenderen, ser dørklokken" on public.personal_klokker
for select
to authenticated
using (
  fagmiljo_id = any ((select public.mine_fagmiljoer_med_funksjon('personal'))::uuid[])
  and (
    slag = 'kalender'
    or (slag = 'fritak' and fagmiljo_id = any ((select public.mine_personalfagmiljoer('manageExemption'))::uuid[]))
    or (slag = 'kladd' and fagmiljo_id = any ((select public.mine_personalfagmiljoer('editCalendar'))::uuid[]))
    or (slag = 'serier' and fagmiljo_id = any ((select public.mine_fagmiljoer_med_funksjon('personal-gjentakelser'))::uuid[]))
    or (slag = 'aktiviteter' and fagmiljo_id = any ((select public.mine_fagmiljoer_med_funksjon('personal-aktiviteter'))::uuid[]))
  )
);

create function personal.klokke_aktiviteter()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  f uuid[] := '{}';
begin
  if tg_table_name = 'aktivitetsunntak' then
    if tg_op <> 'DELETE' then
      f := f || (select array_agg(s.fagmiljo_id) from nye n join personal.aktivitetsserier s on s.id = n.serie_id);
    end if;
    if tg_op <> 'INSERT' then
      f := f || (select array_agg(s.fagmiljo_id) from gamle g join personal.aktivitetsserier s on s.id = g.serie_id);
    end if;
  else
    if tg_op <> 'DELETE' then
      f := f || (select array_agg(n.fagmiljo_id) from nye n);
    end if;
    if tg_op <> 'INSERT' then
      f := f || (select array_agg(g.fagmiljo_id) from gamle g);
    end if;
  end if;
  perform personal.ring_klokker(f, '{}', 'aktiviteter');
  return null;
end;
$$;

create trigger aktivitetsserier_klokke_ny after insert on personal.aktivitetsserier
referencing new table as nye for each statement execute function personal.klokke_aktiviteter();
create trigger aktivitetsserier_klokke_endret after update on personal.aktivitetsserier
referencing old table as gamle new table as nye for each statement execute function personal.klokke_aktiviteter();
create trigger aktivitetsserier_klokke_slettet after delete on personal.aktivitetsserier
referencing old table as gamle for each statement execute function personal.klokke_aktiviteter();
create trigger aktivitetsunntak_klokke_ny after insert on personal.aktivitetsunntak
referencing new table as nye for each statement execute function personal.klokke_aktiviteter();
create trigger aktivitetsunntak_klokke_endret after update on personal.aktivitetsunntak
referencing old table as gamle new table as nye for each statement execute function personal.klokke_aktiviteter();
create trigger aktivitetsunntak_klokke_slettet after delete on personal.aktivitetsunntak
referencing old table as gamle for each statement execute function personal.klokke_aktiviteter();

-- Aktivitetene påvirker ikke vaktfordelingen: stempelet for virkningen av en
-- regelendring (P4e) ser bort fra slaget `aktiviteter`, så en ny aktivitet
-- ikke tvinger den lokale administratoren til å regne virkningen ut på nytt.
create or replace function personal.virkningsstempel(fagmiljo uuid)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  with dag as (select personal.i_dag(virkningsstempel.fagmiljo) as d)
  select md5(concat_ws('|',
    (select d from dag),
    (personal.gjeldende_oppsett(virkningsstempel.fagmiljo)).versjon,
    (
      select string_agg(k.slag || ':' || coalesce(k.maned::text, '') || ':' || k.siste_endring::text, ',' order by k.slag, k.maned nulls first)
      from public.personal_klokker k
      where k.fagmiljo_id = virkningsstempel.fagmiljo
        and k.slag <> 'aktiviteter'
        and (k.maned is null or k.maned >= date_trunc('month', (select d from dag))::date)
    )
  ))
$$;

revoke all on function personal.virkningsstempel(uuid) from public, anon, authenticated, service_role;

-- --- Hjelperne for kommandoene ---------------------------------------------------------

-- Raden kommandoen gjelder, i fagmiljøet, med revisjonen klienten så (`PT409`
-- ellers), og med myndighet til å administrere den (`42501`). Hele roten låses
-- først, i fast rekkefølge, så to kommandoer på forskjellige deler av den
-- samme serien venter på hverandre, og revisjonen er rotens. Finnes den ikke,
-- eller er den i et annet fagmiljø: `P0002`.
create function personal.las_aktivitet(fagmiljo uuid, serie uuid, revisjon integer)
returns personal.aktivitetsserier
language plpgsql
security definer
set search_path = ''
as $$
declare
  s personal.aktivitetsserier;
  r uuid;
begin
  select x.rot into r from personal.aktivitetsserier x
  where x.id = las_aktivitet.serie and x.omfang_type = 'fagmiljo' and x.fagmiljo_id = las_aktivitet.fagmiljo;
  if r is null then
    raise exception 'Aktiviteten finnes ikke.' using errcode = 'P0002';
  end if;
  perform personal.las_rot(r);
  select * into s from personal.aktivitetsserier x where x.id = las_aktivitet.serie;
  if s.id is null then
    raise exception 'Aktiviteten er endret av en annen. Den er hentet på nytt.' using errcode = 'PT409';
  end if;
  if (personal.aktivitetsmyndighet(s.omfang_type, s.fagmiljo_id, s.gruppe_id, s.eier, (select auth.uid()))).administrere is not true then
    raise exception 'Du kan bare endre aktiviteter du eier.' using errcode = '42501';
  end if;
  if (select x.revisjon from personal.aktivitetsrotter x where x.rot = r) is distinct from las_aktivitet.revisjon then
    raise exception 'Aktiviteten er endret av en annen. Den er hentet på nytt.' using errcode = 'PT409';
  end if;
  return s;
end;
$$;

revoke all on function personal.las_aktivitet(uuid, uuid, integer) from public, anon, authenticated, service_role;

-- Låser roten (låsepunktet finnes også når roten er tom) og så radene i den,
-- i fast rekkefølge.
create function personal.las_rot(rot uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform 1 from personal.aktivitetsrotter x where x.rot = las_rot.rot for update;
  perform 1 from personal.aktivitetsserier x where x.rot = las_rot.rot order by x.id for update;
end;
$$;

revoke all on function personal.las_rot(uuid) from public, anon, authenticated, service_role;

-- Kontrollerer en aktivitet fra klienten (`22023` med meldingene).
create function personal.krev_gyldig_aktivitet(fagmiljo uuid, a jsonb, i_dag date, gammel_kategori text default null)
returns void
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  feil constant text[] := personal.aktivitetsfeil(krev_gyldig_aktivitet.fagmiljo, krev_gyldig_aktivitet.a, krev_gyldig_aktivitet.gammel_kategori);
begin
  if cardinality(feil) > 0 then
    raise exception '%', array_to_string(feil, ' ') using errcode = '22023';
  end if;
  if (a ->> 'start')::date < krev_gyldig_aktivitet.i_dag then
    raise exception 'Aktiviteter kan bare legges inn fra i dag.' using errcode = '22023';
  end if;
end;
$$;

revoke all on function personal.krev_gyldig_aktivitet(uuid, jsonb, date, text) from public, anon, authenticated, service_role;

create function personal.kategori_id(fagmiljo uuid, nokkel text)
returns uuid
language sql
security definer
set search_path = ''
as $$
  select personal.sikre_kategorier(kategori_id.fagmiljo);
  select k.id from personal.aktivitetskategorier k
  where k.omfang_type = 'fagmiljo' and k.fagmiljo_id = kategori_id.fagmiljo and k.nokkel = kategori_id.nokkel
$$;

revoke all on function personal.kategori_id(uuid, text) from public, anon, authenticated, service_role;

-- Skriver feltene fra klienten på en rad (ikke lagret).
create function personal.med_aktivitet(s personal.aktivitetsserier, fagmiljo uuid, a jsonb)
returns personal.aktivitetsserier
language plpgsql
security definer
set search_path = ''
as $$
begin
  s.kategori_id := personal.kategori_id(med_aktivitet.fagmiljo, a ->> 'kategori');
  s.tittel := btrim(a ->> 'tittel');
  s.beskrivelse := nullif(btrim(coalesce(a ->> 'beskrivelse', '')), '');
  s.start := (a ->> 'start')::date;
  s.dager := (a ->> 'dager')::smallint;
  s.fra_min := (a ->> 'fra')::smallint;
  s.til_min := (a ->> 'til')::smallint;
  s.regel := case when jsonb_typeof(a -> 'regel') = 'object' then a -> 'regel' end;
  s.malgruppe := a -> 'malgruppe';
  s.endret_av := (select auth.uid());
  s.endret_kl := now();
  return s;
end;
$$;

revoke all on function personal.med_aktivitet(personal.aktivitetsserier, uuid, jsonb) from public, anon, authenticated, service_role;

-- Deler raden ved `dato` (en forekomst fra i dag): raden slutter dagen før, og
-- en ny rad med samme rot, forankring og regel begynner ved datoen, med
-- unntakene fra den datoen. Gir den nye raden. Har raden ingen forekomst før
-- datoen, deles den ikke: raden selv gis tilbake.
create function personal.del_aktivitet(s personal.aktivitetsserier, dato date)
returns personal.aktivitetsserier
language plpgsql
security definer
set search_path = ''
as $$
declare
  n personal.aktivitetsserier;
begin
  if personal.forste_aktivitetsdato(s, personal.aktivitetens_fra(s)) >= del_aktivitet.dato then
    return s;
  end if;
  n := s;
  n.id := gen_random_uuid();
  n.gyldig_fra := del_aktivitet.dato;
  n.endret_av := (select auth.uid());
  n.endret_kl := now();
  update personal.aktivitetsserier x
  set slutt = del_aktivitet.dato - 1, endret_av = (select auth.uid()), endret_kl = now()
  where x.id = s.id;
  insert into personal.aktivitetsserier select n.*;
  update personal.aktivitetsunntak u set serie_id = n.id where u.serie_id = s.id and u.dato >= del_aktivitet.dato;
  return n;
end;
$$;

revoke all on function personal.del_aktivitet(personal.aktivitetsserier, date) from public, anon, authenticated, service_role;

-- Lagrer raden `n` over raden med samme id. Når regelen, forankringen eller
-- grensene er endret, fjernes unntakene som ikke lenger gjelder en forekomst,
-- men aldri et `utlost`: den identiteten skal ikke regnes ut igjen om en
-- senere gjentakelse skulle gi datoen på nytt.
create function personal.lagre_aktivitet(n personal.aktivitetsserier)
returns personal.aktivitetsserier
language plpgsql
security definer
set search_path = ''
as $$
declare
  ut personal.aktivitetsserier;
begin
  delete from personal.aktivitetsunntak u
  where u.serie_id = n.id and u.art <> 'utlost' and (n.regel is null or not personal.er_aktivitetsdato(n, u.dato));
  update personal.aktivitetsserier x
  set kategori_id = n.kategori_id, tittel = n.tittel, beskrivelse = n.beskrivelse, start = n.start,
    gyldig_fra = n.gyldig_fra, slutt = n.slutt, dager = n.dager, fra_min = n.fra_min, til_min = n.til_min,
    regel = n.regel, malgruppe = n.malgruppe, eier = n.eier, endret_av = n.endret_av, endret_kl = n.endret_kl
  where x.id = n.id
  returning * into ut;
  return ut;
end;
$$;

revoke all on function personal.lagre_aktivitet(personal.aktivitetsserier) from public, anon, authenticated, service_role;

-- Den effektive forekomsten `(serie, opprinnelig dato)`: den nye datoen når den
-- er endret, ellers den opprinnelige; null når den ikke finnes eller er slettet.
create function personal.effektiv_dato(s personal.aktivitetsserier, dato date)
returns date
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  u personal.aktivitetsunntak;
begin
  if dato is null or not personal.er_aktivitetsdato(s, dato) then
    return null;
  end if;
  select * into u from personal.aktivitetsunntak x where x.serie_id = s.id and x.dato = effektiv_dato.dato;
  if u.serie_id is null then
    return dato;
  end if;
  return case when u.art = 'endret' then u.ny_dato end;
end;
$$;

revoke all on function personal.effektiv_dato(personal.aktivitetsserier, date) from public, anon, authenticated, service_role;

-- Løser ut den endrede forekomsten `(s, dato)` som en egen rad i roten, med
-- den samme identiteten (`opprinnelig`) og eieren `eier`; serien får et
-- unntak `utlost` for datoen, så forekomsten aldri kommer to ganger. Brukes
-- når en flyttet forekomst ligger på den andre siden av en deling enn
-- datoen den faktisk har (§9.3): den følger den faktiske datoen.
create function personal.los_forekomst(s personal.aktivitetsserier, dato date, eier uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  u personal.aktivitetsunntak;
begin
  select * into u from personal.aktivitetsunntak x where x.serie_id = s.id and x.dato = los_forekomst.dato and x.art = 'endret';
  if u.serie_id is null then
    return;
  end if;
  insert into personal.aktivitetsserier (rot, omfang_type, fagmiljo_id, gruppe_id, kategori_id, tittel, beskrivelse, start,
    dager, fra_min, til_min, regel, malgruppe, eier, opprettet_av, opprettet_kl, endret_av, endret_kl, opprinnelig)
  values (s.rot, s.omfang_type, s.fagmiljo_id, s.gruppe_id, u.kategori_id, u.tittel, u.beskrivelse, u.ny_dato,
    u.dager, u.fra_min, u.til_min, null, u.malgruppe, los_forekomst.eier, s.opprettet_av, s.opprettet_kl, (select auth.uid()), now(),
    u.dato);
  update personal.aktivitetsunntak x
  set art = 'utlost', ny_dato = null, dager = null, fra_min = null, til_min = null, kategori_id = null, tittel = null, beskrivelse = null, malgruppe = null
  where x.serie_id = s.id and x.dato = los_forekomst.dato;
end;
$$;

revoke all on function personal.los_forekomst(personal.aktivitetsserier, date, uuid) from public, anon, authenticated, service_role;

-- De endrede forekomstene i delen av roten den innloggede kan administrere
-- sammen med segmentet `s` (`personal.i_myndighetsomrade`), som ligger på den
-- andre siden av `fra` enn datoen de faktisk har, når roten deles ved `fra`
-- (§9.3): `etter` er sann for en forekomst som er flyttet fra før `fra` til
-- `fra` eller senere (den er med i omfanget, men står i delen før), usann for
-- en som er flyttet fra `fra` eller senere til før (den er ikke med, men står
-- i delen etter). Låst med roten.
create function personal.flyttet_over(s personal.aktivitetsserier, fra date)
returns table (serie personal.aktivitetsserier, dato date, etter boolean)
language sql
stable
security definer
set search_path = ''
as $$
  select x, u.dato, u.dato < flyttet_over.fra
  from personal.aktivitetsunntak u
  join personal.aktivitetsserier x on x.id = u.serie_id
  where x.rot = s.rot and u.art = 'endret' and personal.i_myndighetsomrade(s, x)
    and ((u.dato < flyttet_over.fra and u.ny_dato >= flyttet_over.fra) or (u.dato >= flyttet_over.fra and u.ny_dato < flyttet_over.fra))
  order by u.dato
$$;

revoke all on function personal.flyttet_over(personal.aktivitetsserier, date) from public, anon, authenticated, service_role;

create function personal.krev_endringsomfang(omfang text)
returns void
language plpgsql
immutable
set search_path = ''
as $$
begin
  if omfang is null or omfang not in ('bare_denne', 'fremtidige', 'hele') then
    raise exception 'Velg om endringen gjelder denne, denne og alle fremtidige, eller hele serien.' using errcode = '22023';
  end if;
end;
$$;

revoke all on function personal.krev_endringsomfang(text) from public, anon, authenticated, service_role;

-- Myndigheten over et segment, ellers 42501 med en melding som sier hvorfor.
create function personal.krev_segmentmyndighet(x personal.aktivitetsserier)
returns void
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if (personal.aktivitetsmyndighet(x.omfang_type, x.fagmiljo_id, x.gruppe_id, x.eier, (select auth.uid()))).administrere is not true then
    raise exception 'En annen del av serien har en annen eier. Velg en senere dato, eller be den lokale administratoren om å endre den.' using errcode = '42501';
  end if;
end;
$$;

revoke all on function personal.krev_segmentmyndighet(personal.aktivitetsserier) from public, anon, authenticated, service_role;

-- Segmentene i roten som begynner etter segmentet `s` og før grensen for
-- myndigheten (`personal.myndighetsgrense`), stigende og låst: «denne og alle
-- fremtidige» og «hele serien» gjelder roten fra datoen, ikke bare
-- segmentet (§9.3), men bare så langt den innloggede kan administrere den.
create function personal.senere_segmenter(s personal.aktivitetsserier)
returns setof personal.aktivitetsserier
language sql
security definer
set search_path = ''
as $$
  select * from personal.aktivitetsserier y
  where y.rot = s.rot and y.id <> s.id and y.opprinnelig is null and coalesce(y.gyldig_fra, y.start) > coalesce(s.gyldig_fra, s.start)
    and coalesce(y.gyldig_fra, y.start) < coalesce(personal.myndighetsgrense(s), date '9999-12-31')
  order by coalesce(y.gyldig_fra, y.start)
  for update
$$;

revoke all on function personal.senere_segmenter(personal.aktivitetsserier) from public, anon, authenticated, service_role;

-- Segmentet med den første forekomsten fra og med `fra` i den delen av roten
-- den innloggede kan administrere sammenhengende, og som segmentet `s` (det
-- som ble åpnet) hører til («hele serien» og overføringen), låst; null når
-- den delen ikke har flere forekomster.
create function personal.segment_fra(s personal.aktivitetsserier, fra date)
returns personal.aktivitetsserier
language plpgsql
security definer
set search_path = ''
as $$
declare
  x personal.aktivitetsserier;
  forste personal.aktivitetsserier;
  passert boolean := false;
begin
  for x in
    select * from personal.aktivitetsserier y
    where y.rot = s.rot and y.opprinnelig is null
    order by coalesce(y.gyldig_fra, y.start)
    for update
  loop
    if (personal.aktivitetsmyndighet(x.omfang_type, x.fagmiljo_id, x.gruppe_id, x.eier, (select auth.uid()))).administrere is not true then
      exit when passert;
      forste := null;
      continue;
    end if;
    if forste.id is null and personal.forste_aktivitetsdato(x, segment_fra.fra) is not null then
      forste := x;
    end if;
    passert := passert or x.id = s.id;
    if passert and forste.id is not null then
      return forste;
    end if;
  end loop;
  return null;
end;
$$;

revoke all on function personal.segment_fra(personal.aktivitetsserier, date) from public, anon, authenticated, service_role;

-- Forekomsten med den opprinnelige datoen `dato` i segmentet, slik den er
-- vist: segmentets felt med det et `endret`-unntak overstyrer, og `start`
-- datoen den faktisk har. Tom (id null) når den ikke finnes eller er slettet.
create function personal.forekomst(s personal.aktivitetsserier, dato date)
returns personal.aktivitetsserier
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  u personal.aktivitetsunntak;
  tom personal.aktivitetsserier;
begin
  if dato is null or not personal.er_aktivitetsdato(s, dato) then
    return tom;
  end if;
  select * into u from personal.aktivitetsunntak x where x.serie_id = s.id and x.dato = forekomst.dato;
  if u.serie_id is null then
    s.start := dato;
    return s;
  end if;
  if u.art <> 'endret' then
    return tom;
  end if;
  s.start := u.ny_dato;
  s.dager := u.dager;
  s.fra_min := u.fra_min;
  s.til_min := u.til_min;
  s.kategori_id := u.kategori_id;
  s.tittel := u.tittel;
  s.beskrivelse := u.beskrivelse;
  s.malgruppe := u.malgruppe;
  return s;
end;
$$;

revoke all on function personal.forekomst(personal.aktivitetsserier, date) from public, anon, authenticated, service_role;

-- Feltene brukeren har endret: forskjellene mellom forekomsten slik den ble
-- vist (`vist`) og den som er sendt (`ny`), som `kategori`, `tittel`,
-- `beskrivelse`, `tidsrom` (varigheten og klokkeslettene) og `malgruppe`.
create function personal.endrede_felt(vist personal.aktivitetsserier, ny personal.aktivitetsserier)
returns text[]
language sql
immutable
set search_path = ''
as $$
  select array_remove(array[
    case when ny.kategori_id is distinct from vist.kategori_id then 'kategori' end,
    case when ny.tittel is distinct from vist.tittel then 'tittel' end,
    case when ny.beskrivelse is distinct from vist.beskrivelse then 'beskrivelse' end,
    case when (ny.dager, ny.fra_min, ny.til_min) is distinct from (vist.dager, vist.fra_min, vist.til_min) then 'tidsrom' end,
    case when ny.malgruppe is distinct from vist.malgruppe then 'malgruppe' end
  ], null)
$$;

revoke all on function personal.endrede_felt(personal.aktivitetsserier, personal.aktivitetsserier) from public, anon, authenticated, service_role;

-- Raden `x` med feltene `felt` fra `ny` (ikke lagret).
create function personal.med_felt(x personal.aktivitetsserier, ny personal.aktivitetsserier, felt text[])
returns personal.aktivitetsserier
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if 'kategori' = any (felt) then x.kategori_id := ny.kategori_id; end if;
  if 'tittel' = any (felt) then x.tittel := ny.tittel; end if;
  if 'beskrivelse' = any (felt) then x.beskrivelse := ny.beskrivelse; end if;
  if 'tidsrom' = any (felt) then
    x.dager := ny.dager;
    x.fra_min := ny.fra_min;
    x.til_min := ny.til_min;
  end if;
  if 'malgruppe' = any (felt) then x.malgruppe := ny.malgruppe; end if;
  x.endret_av := (select auth.uid());
  x.endret_kl := now();
  return x;
end;
$$;

revoke all on function personal.med_felt(personal.aktivitetsserier, personal.aktivitetsserier, text[]) from public, anon, authenticated, service_role;

-- Rader som står for seg selv i omfanget fra `fra` for `s`: de den
-- innloggede kan administrere, med en faktisk dato fra `fra` og før grensen
-- for myndigheten (`personal.myndighetsgrense`).
create function personal.utloste_fra(s personal.aktivitetsserier, fra date)
returns setof personal.aktivitetsserier
language sql
stable
security definer
set search_path = ''
as $$
  select * from personal.aktivitetsserier x
  where x.rot = s.rot and x.opprinnelig is not null and x.start >= utloste_fra.fra
    and x.start < coalesce(personal.myndighetsgrense(s), date '9999-12-31')
    and (personal.aktivitetsmyndighet(x.omfang_type, x.fagmiljo_id, x.gruppe_id, x.eier, (select auth.uid()))).administrere
$$;

revoke all on function personal.utloste_fra(personal.aktivitetsserier, date) from public, anon, authenticated, service_role;

-- Gir forekomstene som er endret eller flyttet for seg, eller som står for seg
-- selv, i delen av roten den innloggede kan administrere sammen med `s`,
-- feltene `felt` fra `ny` når datoen de faktisk har, er `fra` eller senere
-- (§9.3): det brukeren endret, gjelder alle forekomstene i omfanget, og en
-- flyttet forekomst beholder datoen sin og det andre den har for seg.
create function personal.endre_forekomster(s personal.aktivitetsserier, fra date, ny personal.aktivitetsserier, felt text[])
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if cardinality(felt) = 0 then
    return;
  end if;
  update personal.aktivitetsunntak u
  set kategori_id = case when 'kategori' = any (felt) then ny.kategori_id else u.kategori_id end,
    tittel = case when 'tittel' = any (felt) then ny.tittel else u.tittel end,
    beskrivelse = case when 'beskrivelse' = any (felt) then ny.beskrivelse else u.beskrivelse end,
    dager = case when 'tidsrom' = any (felt) then ny.dager else u.dager end,
    fra_min = case when 'tidsrom' = any (felt) then ny.fra_min else u.fra_min end,
    til_min = case when 'tidsrom' = any (felt) then ny.til_min else u.til_min end,
    malgruppe = case when 'malgruppe' = any (felt) then ny.malgruppe else u.malgruppe end
  from personal.aktivitetsserier x
  where x.id = u.serie_id and u.art = 'endret' and u.ny_dato >= endre_forekomster.fra and personal.i_myndighetsomrade(s, x);
  update personal.aktivitetsserier x
  set kategori_id = case when 'kategori' = any (felt) then ny.kategori_id else x.kategori_id end,
    tittel = case when 'tittel' = any (felt) then ny.tittel else x.tittel end,
    beskrivelse = case when 'beskrivelse' = any (felt) then ny.beskrivelse else x.beskrivelse end,
    dager = case when 'tidsrom' = any (felt) then ny.dager else x.dager end,
    fra_min = case when 'tidsrom' = any (felt) then ny.fra_min else x.fra_min end,
    til_min = case when 'tidsrom' = any (felt) then ny.til_min else x.til_min end,
    malgruppe = case when 'malgruppe' = any (felt) then ny.malgruppe else x.malgruppe end,
    endret_av = (select auth.uid()), endret_kl = now()
  where x.id in (select y.id from personal.utloste_fra(s, endre_forekomster.fra) y);
end;
$$;

revoke all on function personal.endre_forekomster(personal.aktivitetsserier, date, personal.aktivitetsserier, text[]) from public, anon, authenticated, service_role;


-- --- Lesingen -------------------------------------------------------------------------

-- Forekomstene i tidsrommet som angår den innloggede (kalenderen, Mine
-- aktiviteter og dashboardet, §3.2 og §9.5), stigende etter dato og tid. Den
-- lokale administratoren og eieren ser heller ikke andre her. `kan_endre` sier
-- om den innloggede kan administrere forekomsten; bare da følger `serie` og
-- `revisjon`.
create function public.personal_aktiviteter(fagmiljo uuid, fra date, til date)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  meg constant uuid := (select auth.uid());
  m personal.medarbeidere;
  omfang jsonb;
  alle boolean;
begin
  perform personal.krev_tilgang(personal_aktiviteter.fagmiljo, 'view');
  perform intern.krev_funksjon('personal-aktiviteter', personal_aktiviteter.fagmiljo);
  perform personal.krev_tidsrom(personal_aktiviteter.fra, personal_aktiviteter.til);
  select * into m from personal.medarbeidere x where x.id = personal.meg(personal_aktiviteter.fagmiljo, meg);
  if m.id is null then
    return '[]'::jsonb;
  end if;
  omfang := personal.omfang_json('fagmiljo', personal_aktiviteter.fagmiljo, null);
  -- Myndigheten fra omfanget alene (uten eierskap): den lokale administratoren.
  alle := (personal.aktivitetsmyndighet('fagmiljo', personal_aktiviteter.fagmiljo, null, null, meg)).administrere;
  return coalesce((
    with perioder as (
      select p.fra, coalesce(p.til, date '2099-12-31') as til from personal.medarbeiderperioder p
      where p.medarbeider_id = m.id and m.syntetisk_navn is null
      union all
      select m.aktiv_fra, coalesce(m.aktiv_til, date '2099-12-31') where m.syntetisk_navn is not null
    ),
    stillinger as (
      select s.fra, s.til, s.stilling_id
      from intern.stillingsperioder(array[m.bruker_id], personal_aktiviteter.fra - 31, personal_aktiviteter.til) s
      where m.bruker_id is not null
      union all
      select date '2000-01-01', date '2099-12-31', m.syntetisk_stilling_id where m.bruker_id is null
    ),
    f as (
      select o.*,
        exists (select 1 from perioder p where o.dato between p.fra and p.til) as aktiv,
        (select st.stilling_id from stillinger st where o.dato between st.fra and st.til limit 1) as stilling
      from personal.aktivitetsforekomster(personal_aktiviteter.fagmiljo, personal_aktiviteter.fra, personal_aktiviteter.til) o
      where o.dato <= personal_aktiviteter.til and o.dato + (o.dager - 1) >= personal_aktiviteter.fra
    )
    select jsonb_agg(jsonb_build_object(
      'id', f.rot || ':' || f.opprinnelig,
      'dato', f.dato,
      'sluttdato', f.dato + (f.dager - 1),
      'fra', f.fra_min,
      'til', f.til_min,
      'tittel', f.tittel,
      'beskrivelse', f.beskrivelse,
      'kategori', personal.kategori_json(f.kategori_id),
      'gjentas', f.gjentas,
      'endret', f.endret,
      'omfang', omfang
    ) || case when alle or f.eier = meg then jsonb_build_object('kan_endre', true, 'serie', f.serie_id, 'opprinnelig', f.opprinnelig,
           'revisjon', (select r.revisjon from personal.aktivitetsrotter r where r.rot = f.rot))
         else '{"kan_endre": false}'::jsonb end
      order by f.dato, f.fra_min nulls first, f.tittel, f.rot, f.opprinnelig)
    from f
    where f.aktiv and personal.angaar(f.malgruppe, m.id, f.stilling)
  ), '[]'::jsonb);
end;
$$;

comment on function public.personal_aktiviteter(uuid, date, date) is
  'Forekomstene av felles aktiviteter i tidsrommet som angår den innloggede (docs/personal-aktiviteter.md §9.5).';

-- Administrasjonen (§4.2): radene som overlapper tidsrommet og som den
-- innloggede kan administrere (egne, eller alle i fagmiljøet for den lokale
-- administratoren), med målgruppe, eier og unntak, og kategoriene og
-- myndigheten. Høyst 400 dager.
create function public.personal_aktivitetsserier(fagmiljo uuid, fra date, til date)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  meg constant uuid := (select auth.uid());
  r constant text := personal.krev_tilgang(personal_aktivitetsserier.fagmiljo, 'createActivity');
  alle constant boolean := personal.kan(r, 'manageActivities');
begin
  perform intern.krev_funksjon('personal-aktiviteter', personal_aktivitetsserier.fagmiljo);
  perform personal.krev_tidsrom(personal_aktivitetsserier.fra, personal_aktivitetsserier.til);
  return jsonb_build_object(
    'fra', personal_aktivitetsserier.fra,
    'til', personal_aktivitetsserier.til,
    'i_dag', personal.i_dag(personal_aktivitetsserier.fagmiljo),
    'kan', jsonb_build_object('administrere_alle', alle, 'overfore', personal.kan(r, 'transferActivity')),
    'kategorier', personal.kategorier_json(personal_aktivitetsserier.fagmiljo),
    'serier', coalesce((
      select jsonb_agg(personal.aktivitetsserie_for(s) order by s.start, s.rot, coalesce(s.gyldig_fra, s.start), s.id)
      from personal.aktivitetsserier s
      where s.omfang_type = 'fagmiljo' and s.fagmiljo_id = personal_aktivitetsserier.fagmiljo
        and (alle or s.eier = meg)
        -- Datoene raden regner ut, eller en forekomst flyttet inn i tidsrommet, også til før ankeret.
        and ((s.start <= personal_aktivitetsserier.til
            and coalesce(s.slutt, case when s.regel is null then s.start + (s.dager - 1) end, date '2099-12-31') >= personal_aktivitetsserier.fra)
          or exists (
            select 1 from personal.aktivitetsunntak u
            where u.serie_id = s.id and u.art = 'endret' and u.ny_dato <= personal_aktivitetsserier.til
              and u.ny_dato + (u.dager - 1) >= personal_aktivitetsserier.fra
          ))
    ), '[]'::jsonb)
  );
end;
$$;

comment on function public.personal_aktivitetsserier(uuid, date, date) is
  'Aktivitetene den innloggede kan administrere i tidsrommet, med kategoriene og myndigheten (docs/personal-aktiviteter.md §4.2, §9.5).';

-- Loggen for en serie (alle radene med roten), for den som eier en av dem
-- eller er lokal administrator (§9.5). Ellers som om den ikke fantes.
create function public.personal_aktivitetslogg(fagmiljo uuid, rot uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  meg constant uuid := (select auth.uid());
  r constant text := personal.krev_tilgang(personal_aktivitetslogg.fagmiljo, 'createActivity');
  alle boolean;
begin
  perform intern.krev_funksjon('personal-aktiviteter', personal_aktivitetslogg.fagmiljo);
  alle := personal.kan(r, 'manageActivities');
  if not alle and not exists (
    select 1 from personal.aktivitetsserier s
    where s.rot = personal_aktivitetslogg.rot and s.fagmiljo_id = personal_aktivitetslogg.fagmiljo and s.eier = meg
  ) then
    raise exception 'Aktiviteten finnes ikke.' using errcode = 'P0002';
  end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'id', l.id, 'tid', l.tid, 'handling', l.handling, 'omfang', l.omfang, 'dato', l.dato,
      'aktor', case when l.aktor is not null then jsonb_build_object('id', l.aktor, 'navn', personal.kontonavn(l.aktor)) end,
      'foer', case when alle then l.foer else personal.egne_deler(l.foer, meg) end,
      'etter', case when alle then l.etter else personal.egne_deler(l.etter, meg) end
    ) order by l.id)
    from personal.aktivitetslogg l
    where l.fagmiljo_id = personal_aktivitetslogg.fagmiljo and l.rot = personal_aktivitetslogg.rot
      -- Andre enn den lokale administratoren ser bare endringene av delene de eide.
      and (alle or personal.egne_deler(l.foer, meg) is distinct from personal.egne_deler(l.etter, meg))
  ), '[]'::jsonb);
end;
$$;

comment on function public.personal_aktivitetslogg(uuid, uuid) is
  'Endringsloggen for en aktivitetsserie, for eieren og lokal administrator (docs/personal-aktiviteter.md §9.5).';

-- --- Kommandoene ----------------------------------------------------------------------

-- Oppretter en aktivitet i fagmiljøet med den innloggede som eier og
-- oppretter (§3.3). Gir raden (som en liste) og loggføringen.
create function public.personal_opprett_aktivitet(fagmiljo uuid, aktivitet jsonb)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  meg constant uuid := (select auth.uid());
  s personal.aktivitetsserier;
begin
  perform personal.krev_skrivetilgang(personal_opprett_aktivitet.fagmiljo, 'createActivity');
  perform intern.krev_funksjon('personal-aktiviteter', personal_opprett_aktivitet.fagmiljo);
  perform personal.krev_gyldig_aktivitet(personal_opprett_aktivitet.fagmiljo, personal_opprett_aktivitet.aktivitet,
    personal.i_dag(personal_opprett_aktivitet.fagmiljo));
  s.id := gen_random_uuid();
  s.rot := s.id;
  s.omfang_type := 'fagmiljo';
  s.fagmiljo_id := personal_opprett_aktivitet.fagmiljo;
  s.eier := meg;
  s.opprettet_av := meg;
  s.opprettet_kl := now();
  s := personal.med_aktivitet(s, personal_opprett_aktivitet.fagmiljo, personal_opprett_aktivitet.aktivitet);
  insert into personal.aktivitetsserier select s.*;
  return personal.logg_aktivitet(personal_opprett_aktivitet.fagmiljo, s.rot, 'opprettet', null, s.start, null);
end;
$$;

comment on function public.personal_opprett_aktivitet(uuid, jsonb) is
  'Oppretter en felles aktivitet, enkel eller gjentakende, med den innloggede som eier (docs/personal-aktiviteter.md §3).';

-- Endrer en aktivitet (§9.3). `omfang`:
-- - `bare_denne`: én forekomst (`dato` er den opprinnelige datoen; den
--   faktiske må være fra i dag) får et unntak med hele forekomsten fra
--   klienten (regelen tas ikke med);
-- - `fremtidige`: forekomsten `dato` og alle med en faktisk dato fra datoen
--   den faktisk har;
-- - `hele`: alle med en faktisk dato fra i dag (`dato` er forekomsten som ble
--   åpnet, eller tom for den første fra i dag i delen).
-- Omfanget gjelder delen av roten den innloggede kan administrere. Det som
-- sammenlignes med, er forekomsten slik den ble vist (`personal.forekomst`):
-- er gjentakelsen og datoen de samme, får forekomstene i omfanget bare
-- feltene brukeren endret, og hver del beholder sin regel, sitt anker og sin
-- eier, og en flyttet forekomst sin dato. Ellers telles den nye regelen fra
-- den nye datoen fra en deling ved den faktiske datoen, de senere delene slås
-- sammen med den nye (avvist over et bytte av eier), forekomsten som ble
-- åpnet, erstattes av den nye serien, og en forekomst som er flyttet til før
-- delingen, står for seg selv (`personal.los_forekomst`). En enkelt aktivitet
-- endres i sin helhet. Ingen dato før i dag endres. Gir radene den innloggede
-- kan administrere, og loggføringen.
create function public.personal_endre_aktivitet(fagmiljo uuid, serie uuid, revisjon integer, omfang text, dato date, aktivitet jsonb)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  i_dag date;
  s personal.aktivitetsserier;
  vist personal.aktivitetsserier;
  ny personal.aktivitetsserier;
  m personal.aktivitetsserier;
  n personal.aktivitetsserier;
  seg personal.aktivitetsserier;
  senere personal.aktivitetsserier[];
  felt text[];
  slutt date;
  foer jsonb;
  d date;
  o date;
  fra date;
  start constant date := (personal_endre_aktivitet.aktivitet ->> 'start')::date;
  gammel text;
begin
  perform personal.krev_skrivetilgang(personal_endre_aktivitet.fagmiljo, 'createActivity');
  perform intern.krev_funksjon('personal-aktiviteter', personal_endre_aktivitet.fagmiljo);
  perform personal.krev_endringsomfang(personal_endre_aktivitet.omfang);
  s := personal.las_aktivitet(personal_endre_aktivitet.fagmiljo, personal_endre_aktivitet.serie, personal_endre_aktivitet.revisjon);
  i_dag := personal.i_dag(personal_endre_aktivitet.fagmiljo);
  gammel := (select k.nokkel from personal.aktivitetskategorier k where k.id = s.kategori_id);
  foer := personal.rot_json(s.rot, false);

  if s.regel is null then
    if personal_endre_aktivitet.omfang <> 'hele' and personal_endre_aktivitet.omfang <> 'bare_denne' then
      raise exception 'En enkelt aktivitet endres i sin helhet.' using errcode = '22023';
    end if;
    if s.start < i_dag then
      raise exception 'En aktivitet før i dag kan ikke endres.' using errcode = '22023';
    end if;
    perform personal.krev_gyldig_aktivitet(personal_endre_aktivitet.fagmiljo, personal_endre_aktivitet.aktivitet, i_dag, gammel);
    n := personal.med_aktivitet(s, personal_endre_aktivitet.fagmiljo, personal_endre_aktivitet.aktivitet);
    n.regel := case when s.opprinnelig is null then n.regel end;
    n := personal.lagre_aktivitet(n);
    d := least(s.start, n.start);

  elsif personal_endre_aktivitet.omfang = 'bare_denne' then
    d := personal.effektiv_dato(s, personal_endre_aktivitet.dato);
    if d is null then
      raise exception 'Forekomsten finnes ikke i serien.' using errcode = '22023';
    end if;
    if d < i_dag then
      raise exception 'En forekomst før i dag kan ikke endres.' using errcode = '22023';
    end if;
    perform personal.krev_gyldig_aktivitet(personal_endre_aktivitet.fagmiljo, personal_endre_aktivitet.aktivitet - 'regel', i_dag, gammel);
    n := personal.med_aktivitet(s, personal_endre_aktivitet.fagmiljo, personal_endre_aktivitet.aktivitet);
    insert into personal.aktivitetsunntak as u (serie_id, dato, art, ny_dato, dager, fra_min, til_min, kategori_id, tittel, beskrivelse, malgruppe)
    values (s.id, personal_endre_aktivitet.dato, 'endret', n.start, n.dager, n.fra_min, n.til_min, n.kategori_id, n.tittel, n.beskrivelse, n.malgruppe)
    on conflict on constraint aktivitetsunntak_pkey do update
    set art = excluded.art, ny_dato = excluded.ny_dato, dager = excluded.dager, fra_min = excluded.fra_min, til_min = excluded.til_min,
      kategori_id = excluded.kategori_id, tittel = excluded.tittel, beskrivelse = excluded.beskrivelse, malgruppe = excluded.malgruppe;
    d := least(d, n.start);

  else
    -- Forekomsten som ble åpnet, slik den ble vist, og omfanget etter datoen
    -- den faktisk har («denne og alle fremtidige») eller fra i dag («hele»).
    o := coalesce(personal_endre_aktivitet.dato, personal.forste_aktivitetsdato(s, i_dag));
    vist := personal.forekomst(s, o);
    if vist.id is null then
      raise exception 'Forekomsten finnes ikke i serien.' using errcode = '22023';
    end if;
    if vist.start < i_dag then
      raise exception 'En forekomst før i dag kan ikke endres.' using errcode = '22023';
    end if;
    perform personal.krev_gyldig_aktivitet(personal_endre_aktivitet.fagmiljo, personal_endre_aktivitet.aktivitet, i_dag, gammel);
    fra := case when personal_endre_aktivitet.omfang = 'fremtidige' then vist.start else i_dag end;
    ny := personal.med_aktivitet(s, personal_endre_aktivitet.fagmiljo, personal_endre_aktivitet.aktivitet);
    felt := personal.endrede_felt(vist, ny);
    m := personal.segment_fra(s, fra);
    d := least(fra, start);
    if ny.regel is not distinct from s.regel and start = vist.start then
      -- Bare det som er endret: hver del fra datoen beholder sin regel, sitt
      -- anker og sin eier, og forekomstene som er flyttet eller står for seg
      -- selv, sin dato.
      if m.id is not null and cardinality(felt) > 0 then
        senere := array(select personal.senere_segmenter(m));
        n := personal.del_aktivitet(m, fra);
        perform personal.lagre_aktivitet(personal.med_felt(n, ny, felt));
        foreach seg in array senere loop
          perform personal.lagre_aktivitet(personal.med_felt(seg, ny, felt));
        end loop;
      end if;
      perform personal.endre_forekomster(s, fra, ny, felt);
    else
      if m.id is null then
        raise exception 'Serien har ingen forekomster å gi en ny gjentakelse eller dato. Lag en ny aktivitet.' using errcode = '22023';
      end if;
      senere := array(select personal.senere_segmenter(m));
      if exists (select 1 from unnest(senere) z where z.eier is distinct from m.eier) then
        raise exception 'Gjentakelsen og datoen kan ikke endres over et bytte av eier. Endre teksten og tiden, eller endre fra datoen den nye eieren begynner.' using errcode = '22023';
      end if;
      -- Forekomsten som ble åpnet, erstattes av den nye serien: står den i
      -- delen før (flyttet over datoen), slettes den; ellers følger den den
      -- nye regelen.
      if o < fra then
        update personal.aktivitetsunntak x
        set art = 'slettet', ny_dato = null, dager = null, fra_min = null, til_min = null, kategori_id = null, tittel = null, beskrivelse = null, malgruppe = null
        where x.serie_id = s.id and x.dato = o and x.art = 'endret';
      else
        delete from personal.aktivitetsunntak x where x.serie_id = s.id and x.dato = o and x.art = 'endret';
      end if;
      -- En forekomst flyttet fra datoen eller senere til før den står for seg selv.
      perform personal.los_forekomst(f.serie, f.dato, (f.serie).eier) from personal.flyttet_over(s, fra) f where not f.etter;
      n := personal.del_aktivitet((select x from personal.aktivitetsserier x where x.id = m.id), fra);
      if start < greatest(coalesce(n.gyldig_fra, i_dag), i_dag) then
        raise exception 'Datoen må være fra og med %.', to_char(greatest(coalesce(n.gyldig_fra, i_dag), i_dag), 'DD.MM.YYYY') using errcode = '22023';
      end if;
      -- De senere delene går inn i den nye (samme eier); unntakene som
      -- fortsatt er forekomster, og identitetene som er brukt, står. Slutten
      -- roten har fått (en sletting fra en dato), står.
      slutt := coalesce((select z.slutt from unnest(senere) z order by coalesce(z.gyldig_fra, z.start) desc limit 1), case when cardinality(senere) = 0 then n.slutt end);
      n := personal.med_aktivitet(n, personal_endre_aktivitet.fagmiljo, personal_endre_aktivitet.aktivitet);
      n.gyldig_fra := null;
      n.slutt := case when n.regel is not null then slutt end;
      if n.slutt < n.start then
        raise exception 'Datoen er etter seriens slutt (%).', to_char(n.slutt, 'DD.MM.YYYY') using errcode = '22023';
      end if;
      n := personal.lagre_aktivitet(n);
      update personal.aktivitetsunntak u set serie_id = n.id
      where u.serie_id = any (array(select z.id from unnest(senere) z))
        and (u.art = 'utlost' or (n.regel is not null and personal.er_aktivitetsdato(n, u.dato)));
      delete from personal.aktivitetsserier z where z.id = any (array(select w.id from unnest(senere) w));
      perform personal.endre_forekomster(n, fra, ny, felt);
    end if;
  end if;

  return personal.logg_aktivitet(personal_endre_aktivitet.fagmiljo, s.rot, 'endret', personal_endre_aktivitet.omfang, d, foer);
end;
$$;

comment on function public.personal_endre_aktivitet(uuid, uuid, integer, text, date, jsonb) is
  'Endrer én forekomst, denne og alle fremtidige, eller hele serien fra i dag (docs/personal-aktiviteter.md §9.3).';

-- Sletter en aktivitet (§9.3): `bare_denne` (et unntak; den faktiske datoen
-- må være fra i dag), `fremtidige` (forekomsten `dato` og alle med en faktisk
-- dato fra datoen den faktisk har) eller `hele` (alle med en faktisk dato fra
-- i dag; tidligere forekomster står som historikk), i delen av roten den
-- innloggede kan administrere. Delen med datoen slutter dagen før, de senere
-- delene og radene som står for seg selv i omfanget slettes, en forekomst
-- flyttet fra før datoen til omfanget slettes, og en flyttet fra omfanget til
-- før datoen står for seg selv. En enkelt aktivitet slettes med `hele`, bare
-- fra i dag. Gir radene etterpå og loggføringen.
create function public.personal_slett_aktivitet(fagmiljo uuid, serie uuid, revisjon integer, omfang text, dato date)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  i_dag date;
  s personal.aktivitetsserier;
  m personal.aktivitetsserier;
  vist personal.aktivitetsserier;
  f record;
  foer jsonb;
  d date;
  fra date;
  noe boolean := false;
begin
  perform personal.krev_skrivetilgang(personal_slett_aktivitet.fagmiljo, 'createActivity');
  perform intern.krev_funksjon('personal-aktiviteter', personal_slett_aktivitet.fagmiljo);
  perform personal.krev_endringsomfang(personal_slett_aktivitet.omfang);
  s := personal.las_aktivitet(personal_slett_aktivitet.fagmiljo, personal_slett_aktivitet.serie, personal_slett_aktivitet.revisjon);
  i_dag := personal.i_dag(personal_slett_aktivitet.fagmiljo);
  foer := personal.rot_json(s.rot, false);

  if s.regel is null then
    if s.start < i_dag then
      raise exception 'En aktivitet før i dag kan ikke slettes.' using errcode = '22023';
    end if;
    delete from personal.aktivitetsserier x where x.id = s.id;
    d := s.start;
  elsif personal_slett_aktivitet.omfang = 'bare_denne' then
    d := personal.effektiv_dato(s, personal_slett_aktivitet.dato);
    if d is null then
      raise exception 'Forekomsten finnes ikke i serien.' using errcode = '22023';
    end if;
    if d < i_dag then
      raise exception 'En forekomst før i dag kan ikke slettes.' using errcode = '22023';
    end if;
    insert into personal.aktivitetsunntak as u (serie_id, dato, art) values (s.id, personal_slett_aktivitet.dato, 'slettet')
    on conflict on constraint aktivitetsunntak_pkey do update
    set art = 'slettet', ny_dato = null, dager = null, fra_min = null, til_min = null, kategori_id = null, tittel = null, beskrivelse = null, malgruppe = null;
  else
    if personal_slett_aktivitet.omfang = 'fremtidige' then
      vist := personal.forekomst(s, personal_slett_aktivitet.dato);
      if vist.id is null then
        raise exception 'Forekomsten finnes ikke i serien.' using errcode = '22023';
      end if;
      if vist.start < i_dag then
        raise exception 'En forekomst før i dag kan ikke slettes.' using errcode = '22023';
      end if;
      fra := vist.start;
    else
      fra := i_dag;
    end if;
    d := fra;
    m := personal.segment_fra(s, fra);
    -- De flyttede forekomstene følger den faktiske datoen.
    for f in select * from personal.flyttet_over(s, fra) loop
      noe := noe or f.etter;
      if f.etter then
        update personal.aktivitetsunntak x
        set art = 'slettet', ny_dato = null, dager = null, fra_min = null, til_min = null, kategori_id = null, tittel = null, beskrivelse = null, malgruppe = null
        where x.serie_id = (f.serie).id and x.dato = f.dato;
      else
        perform personal.los_forekomst(f.serie, f.dato, (f.serie).eier);
      end if;
    end loop;
    delete from personal.aktivitetsserier x where x.id in (select y.id from personal.utloste_fra(s, fra) y);
    noe := noe or found;
    if m.id is not null then
      noe := true;
      delete from personal.aktivitetsserier x where x.id = any (array(select y.id from personal.senere_segmenter(m) y));
      delete from personal.aktivitetsunntak u where u.serie_id = m.id and u.dato >= fra;
      if personal.forste_aktivitetsdato(m, personal.aktivitetens_fra(m)) >= fra then
        delete from personal.aktivitetsserier x where x.id = m.id;
      else
        update personal.aktivitetsserier x
        set slutt = fra - 1, endret_av = (select auth.uid()), endret_kl = now()
        where x.id = m.id;
      end if;
    end if;
    if not noe then
      raise exception 'Serien har ingen forekomster fra datoen.' using errcode = '22023';
    end if;
  end if;

  return personal.logg_aktivitet(personal_slett_aktivitet.fagmiljo, s.rot, 'slettet', personal_slett_aktivitet.omfang, d, foer);
end;
$$;

comment on function public.personal_slett_aktivitet(uuid, uuid, integer, text, date) is
  'Sletter én forekomst, denne og alle fremtidige, eller hele serien fra i dag (docs/personal-aktiviteter.md §9.3).';

-- Lar én forekomst følge serien igjen (fjerner unntaket, §9.3): en ny,
-- validert kommando, ikke gjenoppretting. Bare fra i dag, og ikke når
-- forekomsten står for seg selv (den endres der).
create function public.personal_gjenopprett_aktivitet(fagmiljo uuid, serie uuid, revisjon integer, dato date)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  s personal.aktivitetsserier;
  foer jsonb;
  u personal.aktivitetsunntak;
  i_dag date;
begin
  perform personal.krev_skrivetilgang(personal_gjenopprett_aktivitet.fagmiljo, 'createActivity');
  perform intern.krev_funksjon('personal-aktiviteter', personal_gjenopprett_aktivitet.fagmiljo);
  s := personal.las_aktivitet(personal_gjenopprett_aktivitet.fagmiljo, personal_gjenopprett_aktivitet.serie, personal_gjenopprett_aktivitet.revisjon);
  i_dag := personal.i_dag(personal_gjenopprett_aktivitet.fagmiljo);
  select * into u from personal.aktivitetsunntak x where x.serie_id = s.id and x.dato = personal_gjenopprett_aktivitet.dato;
  if u.serie_id is null then
    raise exception 'Forekomsten følger alt serien.' using errcode = '22023';
  end if;
  if u.dato < i_dag or coalesce(u.ny_dato, u.dato) < i_dag then
    raise exception 'En forekomst før i dag kan ikke endres.' using errcode = '22023';
  end if;
  if u.art = 'utlost' or exists (select 1 from personal.aktivitetsserier x where x.rot = s.rot and x.opprinnelig = u.dato) then
    raise exception 'Forekomsten står for seg selv og endres der.' using errcode = '22023';
  end if;
  foer := personal.rot_json(s.rot, false);
  delete from personal.aktivitetsunntak x where x.serie_id = s.id and x.dato = u.dato;
  return personal.logg_aktivitet(personal_gjenopprett_aktivitet.fagmiljo, s.rot, 'gjenopprettet', 'bare_denne', u.dato, foer);
end;
$$;

comment on function public.personal_gjenopprett_aktivitet(uuid, uuid, integer, date) is
  'Lar én forekomst følge serien igjen (angrer en endring eller sletting av denne), fra i dag (docs/personal-aktiviteter.md §9.3).';

-- Overfører eierskapet fra og med `fra` (i dag eller senere) til et annet
-- aktivt medlem med aktivitetene i fagmiljøet (§3.3, A-AKT-04). Bare lokal
-- administrator. Alle forekomstene med en faktisk dato fra datoen følger med:
-- delen med datoen deles, de senere delene og radene som står for seg selv
-- fra datoen får den nye eieren, og en flyttet forekomst får eieren for datoen
-- den faktisk har (den står da for seg selv). Tidligere forekomster beholder
-- eieren; en enkelt aktivitet før datoen kan ikke overføres. Atomisk og
-- logget.
create function public.personal_overfor_aktivitet(fagmiljo uuid, serie uuid, revisjon integer, fra date, ny_eier uuid)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  i_dag date;
  s personal.aktivitetsserier;
  m personal.aktivitetsserier;
  n personal.aktivitetsserier;
  seg personal.aktivitetsserier;
  f record;
  foer jsonb;
  d date;
begin
  perform personal.krev_skrivetilgang(personal_overfor_aktivitet.fagmiljo, 'transferActivity');
  perform intern.krev_funksjon('personal-aktiviteter', personal_overfor_aktivitet.fagmiljo);
  s := personal.las_aktivitet(personal_overfor_aktivitet.fagmiljo, personal_overfor_aktivitet.serie, personal_overfor_aktivitet.revisjon);
  i_dag := personal.i_dag(personal_overfor_aktivitet.fagmiljo);
  if personal_overfor_aktivitet.fra is null or personal_overfor_aktivitet.fra < i_dag then
    raise exception 'Eierskapet kan overføres fra i dag eller senere.' using errcode = '22023';
  end if;
  if personal_overfor_aktivitet.ny_eier is null
     or not intern.er_eget_medlem_i(personal_overfor_aktivitet.fagmiljo, personal_overfor_aktivitet.ny_eier)
     or personal.rolle(personal_overfor_aktivitet.fagmiljo, personal_overfor_aktivitet.ny_eier) is null
     or not intern.funksjon_tilgjengelig('personal-aktiviteter', personal_overfor_aktivitet.fagmiljo, personal_overfor_aktivitet.ny_eier) then
    raise exception 'Den nye eieren må være et aktivt medlem med aktivitetene i fagmiljøet.' using errcode = '22023';
  end if;
  foer := personal.rot_json(s.rot, false);
  if s.regel is null then
    if s.start < personal_overfor_aktivitet.fra then
      raise exception 'Aktiviteten er før datoen og kan ikke overføres.' using errcode = '22023';
    end if;
    if personal_overfor_aktivitet.ny_eier is not distinct from s.eier then
      raise exception 'Aktiviteten har alt den eieren.' using errcode = '22023';
    end if;
    n := s;
    d := s.start;
  else
    d := personal_overfor_aktivitet.fra;
    m := personal.segment_fra(s, d);
    -- Forekomstene fra datoen som ikke alt har den nye eieren: delene fra
    -- delen med datoen, radene som står for seg selv, og de som er flyttet
    -- fra før datoen.
    if not exists (
      select 1 from personal.aktivitetsserier y
      where y.rot = s.rot and y.eier is distinct from personal_overfor_aktivitet.ny_eier
        and ((y.opprinnelig is null and m.id is not null and coalesce(y.gyldig_fra, y.start) >= coalesce(m.gyldig_fra, m.start))
          or (y.opprinnelig is not null and y.start >= d))
    ) and not exists (
      select 1 from personal.flyttet_over(s, d) fo where fo.etter and (fo.serie).eier is distinct from personal_overfor_aktivitet.ny_eier
    ) then
      raise exception '%', case when m.id is null and not exists (select 1 from personal.flyttet_over(s, d) fo where fo.etter)
          and not exists (select 1 from personal.aktivitetsserier y where y.rot = s.rot and y.opprinnelig is not null and y.start >= d)
        then 'Serien har ingen forekomster fra datoen.' else 'Aktiviteten har alt den eieren.' end using errcode = '22023';
    end if;
    -- Den faktiske datoen avgjør eieren til en flyttet forekomst.
    for f in select * from personal.flyttet_over(s, d) loop
      perform personal.los_forekomst(f.serie, f.dato, case when f.etter then personal_overfor_aktivitet.ny_eier else (f.serie).eier end);
    end loop;
    update personal.aktivitetsserier x
    set eier = personal_overfor_aktivitet.ny_eier, endret_av = (select auth.uid()), endret_kl = now()
    where x.rot = s.rot and x.opprinnelig is not null and x.start >= d;
    if m.id is not null then
      for seg in select * from personal.senere_segmenter(m) loop
        seg.eier := personal_overfor_aktivitet.ny_eier;
        seg.endret_av := (select auth.uid());
        seg.endret_kl := now();
        perform personal.lagre_aktivitet(seg);
      end loop;
      n := personal.del_aktivitet((select x from personal.aktivitetsserier x where x.id = m.id), d);
    end if;
  end if;
  if n.id is not null then
    n.eier := personal_overfor_aktivitet.ny_eier;
    n.endret_av := (select auth.uid());
    n.endret_kl := now();
    n := personal.lagre_aktivitet(n);
  end if;
  return personal.logg_aktivitet(personal_overfor_aktivitet.fagmiljo, s.rot, 'overfort', case when s.regel is null then null else 'fremtidige' end, d, foer);
end;
$$;

comment on function public.personal_overfor_aktivitet(uuid, uuid, integer, date, uuid) is
  'Overfører eierskapet til en aktivitet fra en dato, bare for lokal administrator (docs/personal-aktiviteter.md §3.3).';

-- En rad i et bilde av roten slik den sammenlignes: uten revisjonen,
-- tidspunktet og navnene, og med kategoriene som nøkler.
create function personal.radinnhold(e jsonb)
returns jsonb
language sql
immutable
set search_path = ''
as $$
  select case when e is null then null else
    (e - array['revisjon', 'endret_kl', 'grense']) || jsonb_build_object(
      'kategori', e -> 'kategori' ->> 'nokkel',
      'eier', e -> 'eier' ->> 'id',
      'opprettet_av', e -> 'opprettet_av' ->> 'id',
      'unntak', coalesce((
        select jsonb_agg(u || jsonb_build_object('kategori', u -> 'kategori' ->> 'nokkel') order by u ->> 'dato')
        from jsonb_array_elements(coalesce(e -> 'unntak', '[]'::jsonb)) u), '[]'::jsonb))
  end
$$;

revoke all on function personal.radinnhold(jsonb) from public, anon, authenticated, service_role;

-- Raden med id-en i et bilde av roten, eller null.
create function personal.rad_i(bilde jsonb, id text)
returns jsonb
language sql
immutable
set search_path = ''
as $$
  select e from jsonb_array_elements(case when jsonb_typeof(bilde) = 'array' then bilde else '[]'::jsonb end) e where e ->> 'id' = rad_i.id limit 1
$$;

revoke all on function personal.rad_i(jsonb, text) from public, anon, authenticated, service_role;

-- Angrer en endring av en aktivitet (§9.3) som en ny kommando: radene
-- endringen rørte (lagt til, fjernet eller endret mellom `foer` og `etter` i
-- loggføringen `logg`), og bare de, får tilbake det de var før. Hver av dem må
-- stå som endringen etterlot den (`PT409` ellers; en senere endring av andre
-- rader, eller en senere endring som alt er angret, hindrer ikke), den
-- innloggede må kunne administrere dem både nå og slik de var (`42501`), og
-- endringen må ha gjaldt fra i dag (`22023`): ingen dato før i dag endres.
-- Gjør om er det samme mot loggføringen angringen ga, så Angre og Gjør om kan
-- tas i flere trinn på den samme serien. Gir radene etterpå og den nye
-- loggføringen.
create function public.personal_angre_aktivitet(fagmiljo uuid, logg bigint)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  meg constant uuid := (select auth.uid());
  l personal.aktivitetslogg;
  naa jsonb;
  rader text[];
  r text;
  a jsonb;
  e jsonb;
begin
  perform personal.krev_skrivetilgang(personal_angre_aktivitet.fagmiljo, 'createActivity');
  perform intern.krev_funksjon('personal-aktiviteter', personal_angre_aktivitet.fagmiljo);
  select * into l from personal.aktivitetslogg y where y.id = personal_angre_aktivitet.logg and y.fagmiljo_id = personal_angre_aktivitet.fagmiljo;
  if l.id is null then
    raise exception 'Endringen finnes ikke.' using errcode = 'P0002';
  end if;
  perform personal.las_rot(l.rot);
  naa := personal.rot_json(l.rot, false);
  rader := array(
    select x.id from (
      select v ->> 'id' as id from jsonb_array_elements(coalesce(l.foer, '[]'::jsonb)) v
      union
      select v ->> 'id' from jsonb_array_elements(coalesce(l.etter, '[]'::jsonb)) v
    ) x
    where personal.radinnhold(personal.rad_i(l.foer, x.id)) is distinct from personal.radinnhold(personal.rad_i(l.etter, x.id))
    order by x.id
  );
  foreach r in array rader loop
    if personal.radinnhold(personal.rad_i(naa, r)) is distinct from personal.radinnhold(personal.rad_i(l.etter, r)) then
      raise exception 'Aktiviteten er endret siden. Den er hentet på nytt.' using errcode = 'PT409';
    end if;
    foreach e in array array_remove(array[personal.rad_i(naa, r), personal.rad_i(l.foer, r)], null) loop
      if (personal.aktivitetsmyndighet('fagmiljo', personal_angre_aktivitet.fagmiljo, null, (e -> 'eier' ->> 'id')::uuid, meg)).administrere is not true then
        raise exception 'En annen del av serien har en annen eier. Be den lokale administratoren om å endre den.' using errcode = '42501';
      end if;
    end loop;
  end loop;
  if l.dato is null or l.dato < personal.i_dag(personal_angre_aktivitet.fagmiljo) then
    raise exception 'Endringen gjaldt en dato før i dag og kan ikke angres.' using errcode = '22023';
  end if;
  delete from personal.aktivitetsserier y where y.id = any (rader::uuid[]);
  foreach r in array rader loop
    a := personal.rad_i(l.foer, r);
    continue when a is null;
    insert into personal.aktivitetsserier (id, rot, omfang_type, fagmiljo_id, kategori_id, tittel, beskrivelse, start, gyldig_fra, slutt,
      dager, fra_min, til_min, regel, malgruppe, eier, opprettet_av, opprettet_kl, endret_av, endret_kl, opprinnelig)
    values (r::uuid, l.rot, 'fagmiljo', personal_angre_aktivitet.fagmiljo,
      personal.kategori_id(personal_angre_aktivitet.fagmiljo, a -> 'kategori' ->> 'nokkel'), a ->> 'tittel', a ->> 'beskrivelse',
      (a ->> 'start')::date, (a ->> 'gyldig_fra')::date, (a ->> 'slutt')::date, (a ->> 'dager')::smallint, (a ->> 'fra')::smallint, (a ->> 'til')::smallint,
      case when jsonb_typeof(a -> 'regel') = 'object' then a -> 'regel' end, a -> 'malgruppe',
      (a -> 'eier' ->> 'id')::uuid, (a -> 'opprettet_av' ->> 'id')::uuid, coalesce((a ->> 'opprettet_kl')::timestamptz, now()),
      meg, now(), (a ->> 'opprinnelig')::date);
    insert into personal.aktivitetsunntak (serie_id, dato, art, ny_dato, dager, fra_min, til_min, kategori_id, tittel, beskrivelse, malgruppe)
    select r::uuid, (u ->> 'dato')::date, u ->> 'art', (u ->> 'ny_dato')::date, (u ->> 'dager')::smallint, (u ->> 'fra')::smallint, (u ->> 'til')::smallint,
      case when jsonb_typeof(u -> 'kategori') = 'object' then personal.kategori_id(personal_angre_aktivitet.fagmiljo, u -> 'kategori' ->> 'nokkel') end,
      u ->> 'tittel', u ->> 'beskrivelse', case when jsonb_typeof(u -> 'malgruppe') = 'object' then u -> 'malgruppe' end
    from jsonb_array_elements(coalesce(a -> 'unntak', '[]'::jsonb)) u;
  end loop;
  begin
    return personal.logg_aktivitet(personal_angre_aktivitet.fagmiljo, l.rot, 'angret', l.omfang, l.dato, naa);
  exception when sqlstate '23514' or sqlstate '22023' then
    -- Andre deler av serien er endret siden på en måte som ikke går sammen med angringen.
    raise exception 'Aktiviteten er endret siden. Den er hentet på nytt.' using errcode = 'PT409';
  end;
end;
$$;

comment on function public.personal_angre_aktivitet(uuid, bigint) is
  'Angrer eller gjør om en endring av en aktivitet, bare radene den rørte, som en ny, validert kommando (docs/personal-aktiviteter.md §9.3).';

-- --- Oppbevaringen ---------------------------------------------------------------------

-- Fjerner aktivitetene før `grense` (oppbevaringstiden avgjøres i
-- personal-pilot.md før reell bruk, §6), etter datoene forekomstene faktisk
-- har: en forekomst flyttet fra før grensen til innenfor står for seg selv,
-- og en flyttet fra innenfor til før grensen fjernes, og identiteten er brukt
-- (`utlost`), så den aldri kommer tilbake på den opprinnelige datoen (1);
-- enkeltaktiviteter (også de som står for seg selv) og serier uten
-- forekomster som når grensen, også ferdige etter antallet, slettes (2–3);
-- en serie som fortsetter, får `gyldig_fra` ved grensen, så de tidligere
-- forekomstene aldri regnes ut på nytt (A-AKT-07), og unntakene før grensen
-- fjernes (4). En forekomst over flere dager som når grensen, står. Loggen før
-- `logg_grense` fjernes, og så røttene uten rader og logg (5). Kalles av
-- serveren; ikke planlagt før oppbevaringstiden er avgjort.
create function personal.rydd_aktiviteter(grense date, logg_grense timestamptz)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  f record;
begin
  -- 1. En forekomst flyttet fra før grensen til en dato den fortsatt har innenfor
  --    perioden, står for seg selv (den samme identiteten); en flyttet fra
  --    grensen eller senere til en dato som er utløpt, slettes uten å komme
  --    tilbake på den opprinnelige datoen.
  for f in
    select x as serie, u.dato, u.dato < rydd_aktiviteter.grense - (x.dager - 1) as for_grensen
    from personal.aktivitetsunntak u
    join personal.aktivitetsserier x on x.id = u.serie_id
    where u.art = 'endret' and x.opprinnelig is null
      and ((u.dato < rydd_aktiviteter.grense - (x.dager - 1) and u.ny_dato + (u.dager - 1) >= rydd_aktiviteter.grense)
        or (u.dato >= rydd_aktiviteter.grense - (x.dager - 1) and u.ny_dato + (u.dager - 1) < rydd_aktiviteter.grense))
  loop
    if f.for_grensen then
      perform personal.los_forekomst(f.serie, f.dato, (f.serie).eier);
    else
      update personal.aktivitetsunntak x
      set art = 'utlost', ny_dato = null, dager = null, fra_min = null, til_min = null, kategori_id = null, tittel = null, beskrivelse = null, malgruppe = null
      where x.serie_id = (f.serie).id and x.dato = f.dato;
    end if;
  end loop;
  -- 2. Enkeltaktiviteter (også utløste forekomster) som er slutt før grensen.
  delete from personal.aktivitetsserier s
  where s.regel is null and s.start + (s.dager - 1) < rydd_aktiviteter.grense;
  -- 3. Serier uten forekomster som når grensen (også ferdige etter antall).
  delete from personal.aktivitetsserier s
  where s.regel is not null and coalesce(s.gyldig_fra, s.start) < rydd_aktiviteter.grense
    and personal.forste_aktivitetsdato(s, rydd_aktiviteter.grense - (s.dager - 1)) is null;
  -- 4. Seriene som fortsetter, begynner ved grensen (en forekomst over flere
  --    dager som når grensen, står), og unntakene før faller bort, så de
  --    tidligere forekomstene aldri regnes ut på nytt.
  delete from personal.aktivitetsunntak u
  using personal.aktivitetsserier s
  where s.id = u.serie_id and u.dato < rydd_aktiviteter.grense - (s.dager - 1);
  update personal.aktivitetsserier s
  set gyldig_fra = rydd_aktiviteter.grense - (s.dager - 1)
  where s.regel is not null and coalesce(s.gyldig_fra, s.start) < rydd_aktiviteter.grense - (s.dager - 1);
  -- Loggen er uforanderlig for alle andre.
  perform set_config('personal.rydder_aktiviteter', 'ja', true);
  delete from personal.aktivitetslogg l where l.tid < rydd_aktiviteter.logg_grense;
  perform set_config('personal.rydder_aktiviteter', '', true);
  -- 5. Røttene uten rader og logg.
  delete from personal.aktivitetsrotter r
  where not exists (select 1 from personal.aktivitetsserier s where s.rot = r.rot)
    and not exists (select 1 from personal.aktivitetslogg l where l.rot = r.rot);
end;
$$;

-- --- Rettighetene ----------------------------------------------------------------------

revoke all on all tables in schema personal from public, anon, authenticated, service_role;
revoke all on all functions in schema personal from public, anon, authenticated, service_role;

do $$
declare
  f text;
begin
  foreach f in array array[
    'public.personal_aktiviteter(uuid, date, date)',
    'public.personal_aktivitetsserier(uuid, date, date)',
    'public.personal_aktivitetslogg(uuid, uuid)',
    'public.personal_opprett_aktivitet(uuid, jsonb)',
    'public.personal_endre_aktivitet(uuid, uuid, integer, text, date, jsonb)',
    'public.personal_slett_aktivitet(uuid, uuid, integer, text, date)',
    'public.personal_gjenopprett_aktivitet(uuid, uuid, integer, date)',
    'public.personal_overfor_aktivitet(uuid, uuid, integer, date, uuid)',
    'public.personal_angre_aktivitet(uuid, bigint)'
  ] loop
    execute format('revoke all on function %s from public, anon, authenticated, service_role', f);
    execute format('grant execute on function %s to authenticated', f);
  end loop;
end;
$$;
