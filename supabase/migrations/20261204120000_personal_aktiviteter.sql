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
--    som historikk; «hele serien» og overføringen deler serien ved den første
--    forekomsten fra i dag eller fra datoen. «Denne og alle fremtidige», «hele
--    serien» og overføringen gjelder hele roten fra datoen: de senere
--    segmentene følger med, med fasen, antallet og unntakene. En ny
--    gjentakelse eller dato over et bytte av eier avvises (22023).
-- 6. **Dørklokken** får slaget `aktiviteter` (tom måned, uten innhold), som
--    bare de med funksjonen `personal-aktiviteter` leser. Stempelet for
--    regelvirkningen (`personal.virkningsstempel`) ser bort fra det.
--
-- Ingen personalopplysninger: tabellene er tomme.
--
-- Tilbakeføring: en ny migrasjon som fjerner de nye funksjonene, tabellene og
-- utløserne, setter `personal.kan` og `personal_klokker_slag` og dørklokkens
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

-- Én rad per segment av en serie, eller en enkelt aktivitet (`regel` tom).
-- `start` er forankringen regelen regnes fra; `gyldig_fra` og `slutt` avgrenser
-- segmentet etter en oppdeling (§9.3) eller oppbevaringstiden, uten å flytte
-- forankringen, så antall og intervall regnes som før. `rot` er stabil
-- gjennom oppdelingene, og en forekomst er `(rot, opprinnelig dato)`.
-- `revisjon` telles per rad (ingen felles sekvens, så den røper ingenting om
-- andres endringer).
create table personal.aktivitetsserier (
  id uuid primary key default gen_random_uuid(),
  rot uuid not null,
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
  revisjon integer not null default 1,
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

alter table personal.aktivitetsserier enable row level security;

comment on table personal.aktivitetsserier is
  'Felles aktiviteter: én rad per segment av en serie eller en enkelt aktivitet, med omfang, kategori, tekst, tid, regel, målgruppe og eier (docs/personal-aktiviteter.md §9.5).';

-- Unntak for én forekomst (`dato` er den opprinnelige datoen): `slettet`, eller
-- `endret` med hele forekomsten slik den nå er (ny dato, varighet, tid,
-- kategori, tekst og målgruppe).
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
    (art = 'slettet' and ny_dato is null and dager is null and fra_min is null and til_min is null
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
  'Unntak for én forekomst i en aktivitetsserie: slettet, eller endret med hele forekomsten (docs/personal-aktiviteter.md §9.3).';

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
  constraint aktivitetslogg_handling check (handling in ('opprettet', 'endret', 'slettet', 'gjenopprettet', 'overfort')),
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

-- Et unntak gjelder en forekomst serien har.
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
  if s.regel is null or not personal.er_aktivitetsdato(s, new.dato) then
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
  select s.id, s.rot, d, d, s.dager, s.fra_min, s.til_min, s.kategori_id, s.tittel, s.beskrivelse, s.malgruppe,
    s.regel is not null, false, s.eier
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
    'revisjon', s.revisjon,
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

create function personal.logg_aktivitet(fagmiljo uuid, rot uuid, handling text, omfang text, dato date, foer jsonb, etter jsonb)
returns void
language sql
security definer
set search_path = ''
as $$
  insert into personal.aktivitetslogg (fagmiljo_id, rot, aktor, handling, omfang, dato, foer, etter)
  values (logg_aktivitet.fagmiljo, logg_aktivitet.rot, (select auth.uid()), logg_aktivitet.handling, logg_aktivitet.omfang,
    logg_aktivitet.dato, logg_aktivitet.foer, logg_aktivitet.etter)
$$;

revoke all on function personal.logg_aktivitet(uuid, uuid, text, text, date, jsonb, jsonb) from public, anon, authenticated, service_role;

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

-- Dørklokkens fjerde slag: aktivitetene, for fagmiljøet (`maned` tom).
alter table public.personal_klokker drop constraint personal_klokker_slag;
alter table public.personal_klokker add constraint personal_klokker_slag check (
  slag in ('kalender', 'fritak', 'kladd', 'aktiviteter')
  and (maned is not null or slag <> 'fritak')
  and (maned is null or slag not in ('kladd', 'aktiviteter'))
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

-- Raden kommandoen gjelder, låst, i fagmiljøet, med revisjonen klienten så
-- (`PT409` ellers), og med myndighet til å administrere den (`42501`). Finnes
-- den ikke, eller er den i et annet fagmiljø: `P0002`.
create function personal.las_aktivitet(fagmiljo uuid, serie uuid, revisjon integer)
returns personal.aktivitetsserier
language plpgsql
security definer
set search_path = ''
as $$
declare
  s personal.aktivitetsserier;
begin
  select * into s from personal.aktivitetsserier x
  where x.id = las_aktivitet.serie and x.omfang_type = 'fagmiljo' and x.fagmiljo_id = las_aktivitet.fagmiljo
  for update;
  if s.id is null then
    raise exception 'Aktiviteten finnes ikke.' using errcode = 'P0002';
  end if;
  if (personal.aktivitetsmyndighet(s.omfang_type, s.fagmiljo_id, s.gruppe_id, s.eier, (select auth.uid()))).administrere is not true then
    raise exception 'Du kan bare endre aktiviteter du eier.' using errcode = '42501';
  end if;
  if s.revisjon is distinct from las_aktivitet.revisjon then
    raise exception 'Aktiviteten er endret av en annen. Den er hentet på nytt.' using errcode = 'PT409';
  end if;
  return s;
end;
$$;

revoke all on function personal.las_aktivitet(uuid, uuid, integer) from public, anon, authenticated, service_role;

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
  n.revisjon := 1;
  n.endret_av := (select auth.uid());
  n.endret_kl := now();
  update personal.aktivitetsserier x
  set slutt = del_aktivitet.dato - 1, revisjon = x.revisjon + 1, endret_av = (select auth.uid()), endret_kl = now()
  where x.id = s.id;
  insert into personal.aktivitetsserier select n.*;
  update personal.aktivitetsunntak u set serie_id = n.id where u.serie_id = s.id and u.dato >= del_aktivitet.dato;
  return n;
end;
$$;

revoke all on function personal.del_aktivitet(personal.aktivitetsserier, date) from public, anon, authenticated, service_role;

-- Lagrer raden `n` over raden med samme id, med en ny revisjon. Når regelen,
-- forankringen eller grensene er endret, fjernes unntakene som ikke lenger
-- gjelder en forekomst.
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
  where u.serie_id = n.id and (n.regel is null or not personal.er_aktivitetsdato(n, u.dato));
  update personal.aktivitetsserier x
  set kategori_id = n.kategori_id, tittel = n.tittel, beskrivelse = n.beskrivelse, start = n.start,
    gyldig_fra = n.gyldig_fra, slutt = n.slutt, dager = n.dager, fra_min = n.fra_min, til_min = n.til_min,
    regel = n.regel, malgruppe = n.malgruppe, eier = n.eier, endret_av = n.endret_av, endret_kl = n.endret_kl,
    revisjon = x.revisjon + 1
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

-- En forekomst som er flyttet fra en dato fra `fra` til en dato før i dag, er
-- avholdt. Når serien avkortes, slettes eller får en ny gjentakelse fra `fra`,
-- blir den stående som en egen aktivitet med en egen rot (tidligere datoer står,
-- §9.3), og unntaket fjernes fra serien.
create function personal.bevar_avholdte(s personal.aktivitetsserier, fra date, i_dag date)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  u personal.aktivitetsunntak;
  ny uuid;
begin
  for u in
    select * from personal.aktivitetsunntak x
    where x.serie_id = s.id and x.dato >= bevar_avholdte.fra and x.art = 'endret' and x.ny_dato < bevar_avholdte.i_dag
  loop
    ny := gen_random_uuid();
    insert into personal.aktivitetsserier (id, rot, omfang_type, fagmiljo_id, gruppe_id, kategori_id, tittel, beskrivelse, start,
      dager, fra_min, til_min, regel, malgruppe, eier, opprettet_av, opprettet_kl, endret_av, endret_kl)
    values (ny, ny, s.omfang_type, s.fagmiljo_id, s.gruppe_id, u.kategori_id, u.tittel, u.beskrivelse, u.ny_dato,
      u.dager, u.fra_min, u.til_min, null, u.malgruppe, s.eier, s.opprettet_av, s.opprettet_kl, (select auth.uid()), now());
    delete from personal.aktivitetsunntak x where x.serie_id = s.id and x.dato = u.dato;
  end loop;
end;
$$;

revoke all on function personal.bevar_avholdte(personal.aktivitetsserier, date, date) from public, anon, authenticated, service_role;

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

-- Segmentene i roten som begynner etter segmentet `s`, stigende og låst, med
-- myndighet over hvert: «denne og alle fremtidige» og «hele serien» gjelder
-- hele roten fra datoen, ikke bare segmentet (§9.3).
create function personal.senere_segmenter(s personal.aktivitetsserier)
returns setof personal.aktivitetsserier
language plpgsql
security definer
set search_path = ''
as $$
declare
  x personal.aktivitetsserier;
begin
  for x in
    select * from personal.aktivitetsserier y
    where y.rot = s.rot and y.id <> s.id and coalesce(y.gyldig_fra, y.start) > coalesce(s.gyldig_fra, s.start)
    order by coalesce(y.gyldig_fra, y.start)
    for update
  loop
    perform personal.krev_segmentmyndighet(x);
    return next x;
  end loop;
end;
$$;

revoke all on function personal.senere_segmenter(personal.aktivitetsserier) from public, anon, authenticated, service_role;

-- Segmentet i roten med den første forekomsten fra og med `fra` («hele
-- serien»), låst og med myndighet, eller null når roten ikke har flere.
create function personal.segment_fra(rot uuid, fra date)
returns personal.aktivitetsserier
language plpgsql
security definer
set search_path = ''
as $$
declare
  x personal.aktivitetsserier;
begin
  for x in
    select * from personal.aktivitetsserier y
    where y.rot = segment_fra.rot and coalesce(y.slutt, date '2099-12-31') >= segment_fra.fra
    order by coalesce(y.gyldig_fra, y.start)
    for update
  loop
    if personal.forste_aktivitetsdato(x, segment_fra.fra) is not null then
      perform personal.krev_segmentmyndighet(x);
      return x;
    end if;
  end loop;
  return null;
end;
$$;

revoke all on function personal.segment_fra(uuid, date) from public, anon, authenticated, service_role;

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
           'revisjon', (select x.revisjon from personal.aktivitetsserier x where x.id = f.serie_id))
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
      select jsonb_agg(personal.aktivitetsserie_json(s) order by s.start, s.tittel, s.id)
      from personal.aktivitetsserier s
      where s.omfang_type = 'fagmiljo' and s.fagmiljo_id = personal_aktivitetsserier.fagmiljo
        and (alle or s.eier = meg)
        and s.start <= personal_aktivitetsserier.til
        and coalesce(s.slutt, case when s.regel is null then s.start + (s.dager - 1) end, date '2099-12-31') >= personal_aktivitetsserier.fra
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
begin
  perform intern.krev_funksjon('personal-aktiviteter', personal_aktivitetslogg.fagmiljo);
  if not personal.kan(r, 'manageActivities') and not exists (
    select 1 from personal.aktivitetsserier s
    where s.rot = personal_aktivitetslogg.rot and s.fagmiljo_id = personal_aktivitetslogg.fagmiljo and s.eier = meg
  ) then
    raise exception 'Aktiviteten finnes ikke.' using errcode = 'P0002';
  end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'id', l.id, 'tid', l.tid, 'handling', l.handling, 'omfang', l.omfang, 'dato', l.dato,
      'aktor', case when l.aktor is not null then jsonb_build_object('id', l.aktor, 'navn', personal.kontonavn(l.aktor)) end,
      'foer', l.foer, 'etter', l.etter
    ) order by l.id)
    from personal.aktivitetslogg l
    where l.fagmiljo_id = personal_aktivitetslogg.fagmiljo and l.rot = personal_aktivitetslogg.rot
  ), '[]'::jsonb);
end;
$$;

comment on function public.personal_aktivitetslogg(uuid, uuid) is
  'Endringsloggen for en aktivitetsserie, for eieren og lokal administrator (docs/personal-aktiviteter.md §9.5).';

-- --- Kommandoene ----------------------------------------------------------------------

-- Oppretter en aktivitet i fagmiljøet med den innloggede som eier og
-- oppretter (§3.3). Gir raden.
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
  s.revisjon := 1;
  s := personal.med_aktivitet(s, personal_opprett_aktivitet.fagmiljo, personal_opprett_aktivitet.aktivitet);
  insert into personal.aktivitetsserier select s.*;
  perform personal.logg_aktivitet(personal_opprett_aktivitet.fagmiljo, s.rot, 'opprettet', null, s.start, null, personal.rot_json(s.rot, false));
  return personal.aktivitetsserie_json(s);
end;
$$;

comment on function public.personal_opprett_aktivitet(uuid, jsonb) is
  'Oppretter en felles aktivitet, enkel eller gjentakende, med den innloggede som eier (docs/personal-aktiviteter.md §3).';

-- Endrer en aktivitet (§9.3). `omfang`:
-- - `bare_denne`: én forekomst (`dato` er den opprinnelige datoen) får et unntak med
--   hele forekomsten fra klienten (regelen tas ikke med);
-- - `fremtidige`: serien deles ved forekomsten, og den nye raden får
--   aktiviteten; uendret regel og dato beholder forankringen, så antallet
--   regnes som før;
-- - `hele`: raden fra og med i dag (eller starten, når den er senere); har den
--   forekomster før i dag, deles den ved den første fra i dag.
-- En enkelt aktivitet endres med `hele`. Ingen dato før i dag endres. Gir
-- radene etterpå.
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
  m personal.aktivitetsserier;
  n personal.aktivitetsserier;
  seg personal.aktivitetsserier;
  ny personal.aktivitetsserier;
  senere personal.aktivitetsserier[];
  uendret boolean;
  slutt date;
  foer jsonb;
  d date;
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
    n := personal.lagre_aktivitet(personal.med_aktivitet(s, personal_endre_aktivitet.fagmiljo, personal_endre_aktivitet.aktivitet));
    d := n.start;

  elsif personal_endre_aktivitet.omfang = 'bare_denne' then
    d := personal.effektiv_dato(s, personal_endre_aktivitet.dato);
    if d is null then
      raise exception 'Forekomsten finnes ikke i serien.' using errcode = '22023';
    end if;
    if personal_endre_aktivitet.dato < i_dag or d < i_dag then
      raise exception 'En forekomst før i dag kan ikke endres.' using errcode = '22023';
    end if;
    perform personal.krev_gyldig_aktivitet(personal_endre_aktivitet.fagmiljo, personal_endre_aktivitet.aktivitet - 'regel', i_dag, gammel);
    n := personal.med_aktivitet(s, personal_endre_aktivitet.fagmiljo, personal_endre_aktivitet.aktivitet);
    insert into personal.aktivitetsunntak as u (serie_id, dato, art, ny_dato, dager, fra_min, til_min, kategori_id, tittel, beskrivelse, malgruppe)
    values (s.id, personal_endre_aktivitet.dato, 'endret', n.start, n.dager, n.fra_min, n.til_min, n.kategori_id, n.tittel, n.beskrivelse, n.malgruppe)
    on conflict on constraint aktivitetsunntak_pkey do update
    set art = excluded.art, ny_dato = excluded.ny_dato, dager = excluded.dager, fra_min = excluded.fra_min, til_min = excluded.til_min,
      kategori_id = excluded.kategori_id, tittel = excluded.tittel, beskrivelse = excluded.beskrivelse, malgruppe = excluded.malgruppe;
    update personal.aktivitetsserier x set revisjon = x.revisjon + 1, endret_av = (select auth.uid()), endret_kl = now()
    where x.id = s.id returning * into n;
    d := personal_endre_aktivitet.dato;

  else
    -- Fra datoen gjelder endringen hele roten: segmentet `m` med datoen deles,
    -- og de senere segmentene følger med.
    if personal_endre_aktivitet.omfang = 'fremtidige' then
      m := s;
      d := personal_endre_aktivitet.dato;
      if d is null or not personal.er_aktivitetsdato(s, d) then
        raise exception 'Forekomsten finnes ikke i serien.' using errcode = '22023';
      end if;
      if d < i_dag then
        raise exception 'En forekomst før i dag kan ikke endres.' using errcode = '22023';
      end if;
    else
      m := personal.segment_fra(s.rot, i_dag);
      d := case when m.id is not null then personal.forste_aktivitetsdato(m, i_dag) end;
      if d is null then
        raise exception 'Serien har ingen forekomster fra i dag.' using errcode = '22023';
      end if;
    end if;
    perform personal.krev_gyldig_aktivitet(personal_endre_aktivitet.fagmiljo, personal_endre_aktivitet.aktivitet, i_dag, gammel);
    senere := array(select personal.senere_segmenter(m));
    -- Samme regel og samme dato (for «hele serien» også den første datoen fra i
    -- dag i segmentet som ble åpnet): forankringen, fasen, antallet, grensene og
    -- unntakene står, og hvert senere segment beholder sin egen regel og eier.
    uendret := (personal_endre_aktivitet.aktivitet -> 'regel') = m.regel
      and ((personal_endre_aktivitet.aktivitet ->> 'start')::date = d
        or (personal_endre_aktivitet.omfang = 'hele' and (personal_endre_aktivitet.aktivitet ->> 'start')::date = personal.forste_aktivitetsdato(s, i_dag)));
    if not uendret and exists (select 1 from unnest(senere) z where z.eier is distinct from m.eier) then
      raise exception 'Gjentakelsen og datoen kan ikke endres over et bytte av eier. Endre teksten og tiden, eller endre fra datoen den nye eieren begynner.' using errcode = '22023';
    end if;
    n := personal.del_aktivitet(m, d);
    if (personal_endre_aktivitet.aktivitet ->> 'start')::date < greatest(coalesce(n.gyldig_fra, i_dag), i_dag) then
      raise exception 'Datoen må være fra og med %.', to_char(greatest(coalesce(n.gyldig_fra, i_dag), i_dag), 'DD.MM.YYYY') using errcode = '22023';
    end if;
    if uendret then
      n := personal.med_aktivitet(n, personal_endre_aktivitet.fagmiljo, personal_endre_aktivitet.aktivitet);
      n.start := m.start;
      n := personal.lagre_aktivitet(n);
      foreach seg in array senere loop
        ny := personal.med_aktivitet(seg, personal_endre_aktivitet.fagmiljo, personal_endre_aktivitet.aktivitet);
        ny.start := seg.start;
        ny.regel := seg.regel;
        perform personal.lagre_aktivitet(ny);
      end loop;
    else
      -- En ny regel eller dato: de senere segmentene går inn i det nye (samme
      -- eier), og unntakene som fortsatt er forekomster, står. De avholdte
      -- forekomstene står som egne aktiviteter.
      perform personal.bevar_avholdte(n, d, i_dag);
      foreach seg in array senere loop
        perform personal.bevar_avholdte(seg, d, i_dag);
      end loop;
      -- Slutten roten har fått (en sletting fra en dato), står.
      slutt := coalesce((select z.slutt from unnest(senere) z order by coalesce(z.gyldig_fra, z.start) desc limit 1), case when cardinality(senere) = 0 then n.slutt end);
      n := personal.med_aktivitet(n, personal_endre_aktivitet.fagmiljo, personal_endre_aktivitet.aktivitet);
      n.gyldig_fra := null;
      n.slutt := case when n.regel is not null then slutt end;
      if n.slutt < n.start then
        raise exception 'Datoen er etter seriens slutt (%).', to_char(n.slutt, 'DD.MM.YYYY') using errcode = '22023';
      end if;
      n := personal.lagre_aktivitet(n);
      update personal.aktivitetsunntak u set serie_id = n.id
      where u.serie_id = any (array(select z.id from unnest(senere) z)) and personal.er_aktivitetsdato(n, u.dato);
      delete from personal.aktivitetsserier z where z.id = any (array(select w.id from unnest(senere) w));
    end if;
  end if;

  perform personal.logg_aktivitet(personal_endre_aktivitet.fagmiljo, s.rot, 'endret', personal_endre_aktivitet.omfang, d, foer, personal.rot_json(s.rot, false));
  return personal.rot_json(s.rot);
end;
$$;

comment on function public.personal_endre_aktivitet(uuid, uuid, integer, text, date, jsonb) is
  'Endrer én forekomst, denne og alle fremtidige, eller hele serien fra i dag (docs/personal-aktiviteter.md §9.3).';

-- Sletter en aktivitet (§9.3): `bare_denne` (et unntak), `fremtidige` (serien
-- slutter dagen før forekomsten, og de senere segmentene i roten slettes) eller
-- `hele` (alt i roten fra i dag; tidligere forekomster står som historikk). En enkelt aktivitet slettes med `hele`, bare
-- fra i dag. Gir radene etterpå.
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
  foer jsonb;
  d date;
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
    if personal_slett_aktivitet.dato < i_dag or d < i_dag then
      raise exception 'En forekomst før i dag kan ikke slettes.' using errcode = '22023';
    end if;
    insert into personal.aktivitetsunntak as u (serie_id, dato, art) values (s.id, personal_slett_aktivitet.dato, 'slettet')
    on conflict on constraint aktivitetsunntak_pkey do update
    set art = 'slettet', ny_dato = null, dager = null, fra_min = null, til_min = null, kategori_id = null, tittel = null, beskrivelse = null, malgruppe = null;
    update personal.aktivitetsserier x set revisjon = x.revisjon + 1, endret_av = (select auth.uid()), endret_kl = now() where x.id = s.id;
    d := personal_slett_aktivitet.dato;
  else
    -- Fra datoen gjelder slettingen hele roten: segmentet `m` med datoen
    -- slutter dagen før, og de senere segmentene slettes.
    if personal_slett_aktivitet.omfang = 'fremtidige' then
      m := s;
      d := personal_slett_aktivitet.dato;
      if d is null or not personal.er_aktivitetsdato(s, d) then
        raise exception 'Forekomsten finnes ikke i serien.' using errcode = '22023';
      end if;
      if d < i_dag then
        raise exception 'En forekomst før i dag kan ikke slettes.' using errcode = '22023';
      end if;
    else
      m := personal.segment_fra(s.rot, i_dag);
      d := case when m.id is not null then personal.forste_aktivitetsdato(m, i_dag) end;
      if d is null then
        raise exception 'Serien har ingen forekomster fra i dag.' using errcode = '22023';
      end if;
    end if;
    perform personal.bevar_avholdte(y, d, i_dag) from personal.senere_segmenter(m) y;
    delete from personal.aktivitetsserier x where x.rot = m.rot and coalesce(x.gyldig_fra, x.start) > coalesce(m.gyldig_fra, m.start);
    perform personal.bevar_avholdte(m, d, i_dag);
    delete from personal.aktivitetsunntak u where u.serie_id = m.id and u.dato >= d;
    if personal.forste_aktivitetsdato(m, personal.aktivitetens_fra(m)) >= d then
      delete from personal.aktivitetsserier x where x.id = m.id;
    else
      update personal.aktivitetsserier x
      set slutt = d - 1, revisjon = x.revisjon + 1, endret_av = (select auth.uid()), endret_kl = now()
      where x.id = m.id;
    end if;
  end if;

  perform personal.logg_aktivitet(personal_slett_aktivitet.fagmiljo, s.rot, 'slettet', personal_slett_aktivitet.omfang, d, foer, personal.rot_json(s.rot, false));
  return personal.rot_json(s.rot);
end;
$$;

comment on function public.personal_slett_aktivitet(uuid, uuid, integer, text, date) is
  'Sletter én forekomst, denne og alle fremtidige, eller hele serien fra i dag (docs/personal-aktiviteter.md §9.3).';

-- Angrer en endring eller sletting av én forekomst: unntaket fjernes, og
-- forekomsten følger serien igjen (en ny, validert kommando, ikke
-- gjenoppretting, §9.3). Bare fra i dag.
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
begin
  perform personal.krev_skrivetilgang(personal_gjenopprett_aktivitet.fagmiljo, 'createActivity');
  perform intern.krev_funksjon('personal-aktiviteter', personal_gjenopprett_aktivitet.fagmiljo);
  s := personal.las_aktivitet(personal_gjenopprett_aktivitet.fagmiljo, personal_gjenopprett_aktivitet.serie, personal_gjenopprett_aktivitet.revisjon);
  select * into u from personal.aktivitetsunntak x where x.serie_id = s.id and x.dato = personal_gjenopprett_aktivitet.dato;
  if u.serie_id is null then
    raise exception 'Forekomsten følger alt serien.' using errcode = '22023';
  end if;
  if u.dato < personal.i_dag(personal_gjenopprett_aktivitet.fagmiljo) or coalesce(u.ny_dato, u.dato) < personal.i_dag(personal_gjenopprett_aktivitet.fagmiljo) then
    raise exception 'En forekomst før i dag kan ikke endres.' using errcode = '22023';
  end if;
  foer := personal.rot_json(s.rot, false);
  delete from personal.aktivitetsunntak x where x.serie_id = s.id and x.dato = u.dato;
  update personal.aktivitetsserier x set revisjon = x.revisjon + 1, endret_av = (select auth.uid()), endret_kl = now() where x.id = s.id;
  perform personal.logg_aktivitet(personal_gjenopprett_aktivitet.fagmiljo, s.rot, 'gjenopprettet', 'bare_denne', u.dato, foer, personal.rot_json(s.rot, false));
  return personal.rot_json(s.rot);
end;
$$;

comment on function public.personal_gjenopprett_aktivitet(uuid, uuid, integer, date) is
  'Lar én forekomst følge serien igjen (angrer en endring eller sletting av denne), fra i dag (docs/personal-aktiviteter.md §9.3).';

-- Overfører eierskapet fra og med `fra` (i dag eller senere) til et annet
-- aktivt medlem med aktivitetene i fagmiljøet (§3.3, A-AKT-04). Bare lokal
-- administrator. En serie deles ved den første forekomsten fra datoen, så
-- tidligere forekomster beholder eieren; en enkelt aktivitet før i dag kan ikke
-- overføres. Atomisk og logget. Gir radene etterpå.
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
    n := s;
    d := s.start;
    if personal_overfor_aktivitet.ny_eier is not distinct from s.eier then
      raise exception 'Aktiviteten har alt den eieren.' using errcode = '22023';
    end if;
  else
    -- Fra datoen gjelder overføringen hele roten: segmentet med den første
    -- forekomsten fra datoen deles, og de senere segmentene følger med.
    m := personal.segment_fra(s.rot, personal_overfor_aktivitet.fra);
    d := case when m.id is not null then personal.forste_aktivitetsdato(m, personal_overfor_aktivitet.fra) end;
    if d is null then
      raise exception 'Serien har ingen forekomster fra datoen.' using errcode = '22023';
    end if;
    if m.eier is not distinct from personal_overfor_aktivitet.ny_eier
       and not exists (select 1 from personal.aktivitetsserier y where y.rot = m.rot and coalesce(y.gyldig_fra, y.start) > coalesce(m.gyldig_fra, m.start) and y.eier is distinct from m.eier) then
      raise exception 'Aktiviteten har alt den eieren.' using errcode = '22023';
    end if;
    for seg in select * from personal.senere_segmenter(m) loop
      seg.eier := personal_overfor_aktivitet.ny_eier;
      seg.endret_av := (select auth.uid());
      seg.endret_kl := now();
      perform personal.lagre_aktivitet(seg);
    end loop;
    n := personal.del_aktivitet(m, d);
  end if;
  n.eier := personal_overfor_aktivitet.ny_eier;
  n.endret_av := (select auth.uid());
  n.endret_kl := now();
  n := personal.lagre_aktivitet(n);
  perform personal.logg_aktivitet(personal_overfor_aktivitet.fagmiljo, s.rot, 'overfort', case when s.regel is null then null else 'fremtidige' end, d, foer, personal.rot_json(s.rot, false));
  return personal.rot_json(s.rot);
end;
$$;

comment on function public.personal_overfor_aktivitet(uuid, uuid, integer, date, uuid) is
  'Overfører eierskapet til en aktivitet fra en dato, bare for lokal administrator (docs/personal-aktiviteter.md §3.3).';

-- --- Oppbevaringen ---------------------------------------------------------------------

-- Fjerner aktivitetene før `grense` (oppbevaringstiden avgjøres i
-- personal-pilot.md før reell bruk, §6): enkeltaktiviteter og serier som er
-- slutt, slettes; en serie som fortsetter, får `gyldig_fra` ved grensen, så de
-- tidligere forekomstene aldri regnes ut på nytt (A-AKT-07). Unntakene før
-- grensen fjernes. Loggen før `logg_grense` fjernes. Kalles av serveren; ikke
-- planlagt før oppbevaringstiden er avgjort.
create function personal.rydd_aktiviteter(grense date, logg_grense timestamptz)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  delete from personal.aktivitetsserier s
  where s.start < rydd_aktiviteter.grense and (
    (s.regel is null and s.start + (s.dager - 1) < rydd_aktiviteter.grense)
    or (s.slutt is not null and s.slutt < rydd_aktiviteter.grense)
    or (s.regel -> 'slutt' ->> 'type' = 'dato' and (s.regel -> 'slutt' ->> 'dato')::date < rydd_aktiviteter.grense)
  );
  delete from personal.aktivitetsunntak u where u.dato < rydd_aktiviteter.grense;
  update personal.aktivitetsserier s
  set gyldig_fra = rydd_aktiviteter.grense
  where s.regel is not null and coalesce(s.gyldig_fra, s.start) < rydd_aktiviteter.grense;
  -- Loggen er uforanderlig for alle andre.
  perform set_config('personal.rydder_aktiviteter', 'ja', true);
  delete from personal.aktivitetslogg l where l.tid < rydd_aktiviteter.logg_grense;
  perform set_config('personal.rydder_aktiviteter', '', true);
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
    'public.personal_overfor_aktivitet(uuid, uuid, integer, date, uuid)'
  ] loop
    execute format('revoke all on function %s from public, anon, authenticated, service_role', f);
    execute format('grant execute on function %s to authenticated', f);
  end loop;
end;
$$;
