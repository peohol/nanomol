-- Innlogging med engangskode, del 3 (#731, docs/innlogging.md, «Overgangen»):
-- verktøyet som gir de eksisterende kontoene en OUS-adresse, og som fører det
-- tilbake. Selve overføringen kjøres bare i produksjonen
-- (20261206100100_ous_adresser.sql).
--
-- Overføringen skjer på de samme Auth-kontoene: bruker-ID, profil,
-- medlemskap, roller og historikk står. Brukernavnet står som før. Adressen
-- er utledet, ikke bekreftet: den første koden som virker, bekrefter
-- postkassen (`intern.epostbekreftelser`). Adressen gir ingen tilgang i seg
-- selv; medlemskapene avgjør som før.

-- --- Skrivingen av en ny adresse ---------------------------------------------------

-- Det `intern.sett_epost` gjør etter kontrollene, skilt ut så tilbakeføringen
-- kan legge den interne adressen tilbake (den er ikke en gyldig adresse å gi
-- noen). Forutsetter kontrollene hos den som kaller, og tar selv låsen på
-- kontoens rad.
create function intern.skriv_epost(bruker uuid, ny text, gammel text, logg_ut boolean)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  -- Låsen kroken venter på (20261206063000): en kode som sjekkes samtidig,
  -- gir ikke noe token.
  perform 1 from auth.users u where u.id = bruker for update;
  perform set_config('nanomol.epostendring', bruker::text, true);
  update auth.users u
  set email = ny,
      email_change = '',
      email_confirmed_at = coalesce(u.email_confirmed_at, now()),
      updated_at = now()
  where u.id = bruker;
  update auth.identities i
  set identity_data = jsonb_set(i.identity_data, '{email}', to_jsonb(ny)), updated_at = now()
  where i.user_id = bruker and i.provider = 'email';
  perform set_config('nanomol.epostendring', '', true);
  perform intern.trekk_tilbake_koder(bruker);

  delete from intern.epostbekreftelser b where b.bruker_id = bruker;
  if logg_ut then
    delete from auth.sessions s where s.user_id = bruker;
  end if;

  insert into public.tilgangslogg (aktor, handling, bruker_id, grunn, foer, etter)
  values (
    intern.tilgangsaktor(),
    'epost.update',
    bruker,
    intern.tilgangsgrunn(),
    jsonb_build_object('epost', gammel),
    jsonb_build_object('epost', ny)
  );
end;
$$;

revoke all on function intern.skriv_epost(uuid, text, text, boolean) from public, anon, authenticated, service_role;

-- Som før (20261206063000), med skrivingen i `intern.skriv_epost`.
create or replace function intern.sett_epost(bruker uuid, epost text, logg_ut boolean)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  ny text := intern.epost_normalisert(epost);
  gammel text;
begin
  if not public.epost_er_gyldig(ny) then
    raise exception 'Skriv inn en gyldig e-postadresse.' using errcode = '22023';
  end if;

  select lower(u.email) into gammel from auth.users u where u.id = bruker for update;
  if not found then
    raise exception 'Ukjent bruker.' using errcode = 'P0002';
  end if;
  if gammel = ny then
    return ny;
  end if;

  if exists (select 1 from auth.users u where lower(u.email) = ny and u.id <> bruker) then
    raise exception 'E-postadressen er allerede i bruk.' using errcode = '23505';
  end if;

  perform intern.skriv_epost(bruker, ny, gammel, logg_ut);
  return ny;
end;
$$;

revoke all on function intern.sett_epost(uuid, text, boolean) from public, anon, authenticated, service_role;

-- --- Overføringen ------------------------------------------------------------------

-- Hver overført konto, med adressen den hadde, så overføringen kan føres tilbake.
create table intern.epostoverforinger (
  bruker_id uuid primary key references auth.users (id) on delete cascade,
  gammel_epost text not null,
  ny_epost text not null,
  overfort_kl timestamptz not null default now()
);

comment on table intern.epostoverforinger is
  'Kontoene som fikk en OUS-adresse i overgangen til engangskode (#731), med den interne adressen de hadde.';

revoke all on intern.epostoverforinger from public, anon, authenticated, service_role;

-- Domenet de reelle medlemmene får adresse i (Peder 06.12.2026).
create function intern.ous_domene()
returns text
language sql
immutable
set search_path = ''
as $$ select 'ous-hf.no' $$;

revoke all on function intern.ous_domene() from public, anon, authenticated, service_role;

-- Kontoene som skal overføres, med adressen de får og det som er galt:
-- reelle medlemmer (minst ett medlemskap i et fagmiljø som ikke er
-- testmiljø), som fortsatt har den interne adressen, og som ikke er
-- tekniske kontoer. Syntetiske testkontoer, som bare er medlemmer i
-- testmiljøer, holdes utenfor.
create function intern.epostoverforing_plan()
returns table (bruker_id uuid, brukernavn text, gammel_epost text, ny_epost text, avvik text)
language sql
stable
security definer
set search_path = ''
as $$
  with kandidater as (
    select p.id, p.username, lower(u.email) as gammel, p.username || '@' || intern.ous_domene() as ny, u.email_change
    from public.profiles p
    join auth.users u on u.id = p.id
    where lower(split_part(u.email, '@', 2)) = public.intern_auth_domene()
      and not intern.er_teknisk_konto(p.id)
      and exists (
        select 1 from public.medlemskap m
        join public.fagmiljoer f on f.id = m.fagmiljo_id
        where m.bruker_id = p.id and not f.testmiljo
      )
  )
  select k.id, k.username, k.gammel, k.ny,
    case
      when k.gammel <> k.username || '@' || public.intern_auth_domene() then 'den interne adressen svarer ikke til brukernavnet'
      when not public.epost_er_gyldig(k.ny) then 'adressen er ikke gyldig'
      when coalesce(k.email_change, '') <> '' then 'kontoen har en adresseendring som venter'
      when exists (select 1 from auth.users o where lower(o.email) = k.ny and o.id <> k.id) then 'adressen er i bruk av en annen konto'
      when exists (select 1 from public.kontoreservasjoner r where r.epost = k.ny) then 'adressen er reservert for en ny konto'
      when exists (select 1 from intern.epostoverforinger e where e.bruker_id = k.id) then 'kontoen er overført før'
    end
  from kandidater k
  order by k.username
$$;

revoke all on function intern.epostoverforing_plan() from public, anon, authenticated, service_role;

-- Overfører alle kontoene i planen, eller ingen: finnes ett avvik, stopper
-- den uten å endre noe og sier hva. Idempotent: en overført konto har ikke
-- lenger den interne adressen og er ikke med i planen. Ingen logges ut; en
-- økt som er startet med passord, står til modusen blir `kode`. Modusen
-- settes til `overgang` når den sto på `passord`.
create function intern.overfor_til_ous_adresser(grunn text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  avvik text;
  rad record;
  antall int := 0;
begin
  perform intern.las_tilgang(null, grunn);

  select string_agg(p.avvik || ' (' || p.bruker_id || ')', '; ') into avvik
  from intern.epostoverforing_plan() p where p.avvik is not null;
  if avvik is not null then
    raise exception 'Overføringen er stoppet: %', avvik using errcode = '23514';
  end if;

  for rad in select * from intern.epostoverforing_plan() loop
    perform 1 from auth.users u where u.id = rad.bruker_id for update;
    insert into intern.epostoverforinger (bruker_id, gammel_epost, ny_epost)
    values (rad.bruker_id, rad.gammel_epost, rad.ny_epost);
    perform intern.skriv_epost(rad.bruker_id, rad.ny_epost, rad.gammel_epost, false);
    antall := antall + 1;
  end loop;

  update intern.innloggingsmodus set modus = 'overgang', endret_kl = now() where modus = 'passord';
  return jsonb_build_object('overfort', antall, 'modus', intern.innloggingsmodus());
end;
$$;

revoke all on function intern.overfor_til_ous_adresser(text) from public, anon, authenticated, service_role;

-- Tilbakeføringen: hver overført konto som fortsatt har adressen den fikk,
-- og som har et passord, får den interne adressen tilbake, og øktene som
-- ikke ble startet med passord (kode, metoden i `auth.mfa_amr_claims`),
-- avsluttes: den som logget inn med OUS-adressen, kan ikke fornye økten
-- etterpå. Passordøktene står. Et tilgangstoken som alt er utstedt, gjelder
-- til det går ut (høyst `jwt_exp`, én time).
--
-- Ingen stenges ute: en overført konto uten passord (fjernet i oppsettet
-- etter kode) beholder OUS-adressen, og modusen settes bare til `passord`
-- når ingen menneskelig konto med ekte adresse mangler passord; ellers står
-- den i `overgang`, så koden fortsatt virker. En konto som har fått en annen
-- adresse siden (av en administrator), står. Svaret sier hva som ble gjort.
-- Nødprosedyren for en konto som ble stående: gi den et midlertidig passord
-- i brukerlista og kjør tilbakeføringen igjen (docs/innlogging.md).
-- Kan bare kjøres av databasens eier (en migrasjon eller SQL-editoren), med
-- en grunn i tilgangsloggen.
create function intern.tilbakefor_ous_adresser(grunn text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  rad record;
  antall int := 0;
  sto int := 0;
  uten_passord int := 0;
  stenges_ute int;
begin
  if nullif(btrim(coalesce(grunn, '')), '') is null then
    raise exception 'Skriv en grunn.' using errcode = '22023';
  end if;
  perform intern.las_tilgang(null, 'Tilbakeføring av OUS-adressene: ' || btrim(grunn));

  for rad in
    select e.*, lower(u.email) as naa, coalesce(u.encrypted_password, '') <> '' as har_passord
    from intern.epostoverforinger e
    join auth.users u on u.id = e.bruker_id
    for update of u
  loop
    if rad.naa <> rad.ny_epost then
      sto := sto + 1;
    elsif not rad.har_passord then
      uten_passord := uten_passord + 1;
    else
      perform intern.skriv_epost(rad.bruker_id, rad.gammel_epost, rad.ny_epost, false);
      delete from auth.sessions s
      where s.user_id = rad.bruker_id
        and not exists (
          select 1 from auth.mfa_amr_claims c
          where c.session_id = s.id and c.authentication_method = 'password'
        );
      delete from intern.epostoverforinger e where e.bruker_id = rad.bruker_id;
      antall := antall + 1;
    end if;
  end loop;

  -- Menneskelige kontoer som bare kan logge inn med kode.
  select count(*) into stenges_ute
  from auth.users u
  where lower(split_part(u.email, '@', 2)) <> public.intern_auth_domene()
    and coalesce(u.encrypted_password, '') = ''
    and not intern.er_teknisk_konto(u.id);
  if stenges_ute = 0 then
    update intern.innloggingsmodus set modus = 'passord', endret_kl = now() where modus <> 'passord';
  end if;
  return jsonb_build_object(
    'tilbakefort', antall,
    'endret_siden', sto,
    'uten_passord', uten_passord,
    'bare_kode', stenges_ute,
    'modus', intern.innloggingsmodus()
  );
end;
$$;

revoke all on function intern.tilbakefor_ous_adresser(text) from public, anon, authenticated, service_role;
