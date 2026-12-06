-- Innlogging med engangskode på e-post: grunnlaget i databasen (#731,
-- tiltak 7e i docs/s4-pilotplan.md). Utformingen og overgangen står i
-- docs/innlogging.md.
--
-- Ingenting endres for brukerne her. Passordinnloggingen virker som før, og
-- ingen konto får en ekte e-postadresse. Migrasjonen legger til:
--
--  * Innloggingsmodusen, én rad: `passord` (i dag), `overgang` (engangskode
--    først, passord fortsatt mulig) og `kode` (passord avvist for mennesker).
--    Den endres bare med en egen migrasjon, og endringen føres i
--    tilgangsloggen.
--  * De tekniske kontoene som fortsatt logger inn med passord (System Bot),
--    og bare dem.
--  * Kroken Supabase Auth kaller før hvert tilgangstoken
--    (`public.tilgangstoken_hook`): i modus `kode` avviser den en økt som er
--    startet med passord, for alle andre enn de tekniske kontoene, også når
--    økten fornyes. Den fører også inn at postkassen er bekreftet første gang
--    en engangskode virker.
--  * En vakt på `auth.users`: e-postadressen kan bare endres av databasen
--    selv (administratorens operasjon og nødprosedyren under), aldri av
--    brukeren mot Auth-API-et; i modus `kode` kan ingen menneskelig konto få
--    et passord.
--  * Endring av en annens e-postadresse etter det samme myndighetshierarkiet
--    som nytt passord (`intern.kontoavslag`), loggført, og nødprosedyren for
--    når ingen i appen har myndighet (systemarkitektene).
--  * Nye kontoer med en ekte adresse: reservasjonen bærer adressen.
--
-- Kroken slås på i Supabase Auth etter at denne er rullet ut
-- (`scripts/auth-innstillinger.ts`), og gjør ingenting annet enn å føre inn
-- bekreftelsene så lenge modusen er `passord` eller `overgang`.
--
-- Tilbakeføring: slå av kroken i Auth (virker med en gang), sett modusen til
-- `passord`. Tabellene kan stå; de inneholder ingen passord eller koder.

-- --- E-postadressene -------------------------------------------------------------

-- Samme regler som `epostFeil()` i supabase/functions/_delt/epost.ts. Endres
-- de ett sted, må de endres begge steder (src/__tests__/engangskode.test.ts).
create function intern.epost_normalisert(raatekst text)
returns text
language sql
immutable
set search_path = ''
as $$ select lower(btrim(coalesce(raatekst, ''))) $$;

create function public.epost_er_gyldig(epost text)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select epost is not null
     and char_length(epost) between 6 and 254
     and epost ~ '^[a-z0-9]+([._%+-][a-z0-9]+)*@[a-z0-9]+(-[a-z0-9]+)*(\.[a-z0-9]+(-[a-z0-9]+)*)*\.[a-z]{2,}$'
     and char_length(split_part(epost, '@', 1)) <= 64
     and lower(split_part(epost, '@', 2)) <> public.intern_auth_domene()
$$;

revoke all on function intern.epost_normalisert(text) from public, anon, authenticated, service_role;
-- Kontrollen på `kontoreservasjoner.epost` kjøres med rettighetene til den som
-- skriver raden (Edge-funksjonene og oppstartsskriptet), så funksjonen står i
-- `public` som `brukernavn_er_gyldig`: ren, uten data, ikke security definer.
grant execute on function public.epost_er_gyldig(text) to anon, authenticated, service_role;

-- --- Innloggingsmodusen -----------------------------------------------------------

create table intern.innloggingsmodus (
  -- Én rad, alltid.
  id boolean primary key default true check (id),
  modus text not null default 'passord',
  endret_kl timestamptz not null default now(),
  constraint innloggingsmodus_modus check (modus in ('passord', 'overgang', 'kode'))
);

comment on table intern.innloggingsmodus is
  'Innloggingsmodusen for menneskelige brukere (#731): passord, overgang eller kode. Endres bare med en migrasjon. Se docs/innlogging.md.';

insert into intern.innloggingsmodus (modus) values ('passord');

revoke all on intern.innloggingsmodus from public, anon, authenticated, service_role;

-- Raden kan verken slettes eller bli flere (primærnøkkelen), og hver endring
-- føres i tilgangsloggen.
create function intern.loggfor_innloggingsmodus()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'DELETE' then
    raise exception 'Innloggingsmodusen kan ikke slettes.' using errcode = '42501';
  end if;
  new.endret_kl := now();
  insert into public.tilgangslogg (aktor, handling, grunn, foer, etter)
  values (
    intern.tilgangsaktor(),
    'innloggingsmodus.update',
    intern.tilgangsgrunn(),
    jsonb_build_object('modus', old.modus),
    jsonb_build_object('modus', new.modus)
  );
  return new;
end;
$$;

revoke all on function intern.loggfor_innloggingsmodus() from public, anon, authenticated, service_role;

create trigger innloggingsmodus_logg
before update or delete on intern.innloggingsmodus
for each row execute function intern.loggfor_innloggingsmodus();

create function intern.innloggingsmodus()
returns text
language sql
stable
security definer
set search_path = ''
as $$ select coalesce((select m.modus from intern.innloggingsmodus m), 'passord') $$;

revoke all on function intern.innloggingsmodus() from public, anon, authenticated, service_role;

-- Innloggingssiden spør om modusen før noen er logget inn. Den sier ingenting
-- om noen konto.
create function public.innloggingsmodus()
returns text
language sql
stable
security definer
set search_path = ''
as $$ select intern.innloggingsmodus() $$;

revoke all on function public.innloggingsmodus() from public;
-- Edge-funksjonene leser den også (opprett-bruker, fullfor-oppsett).
grant execute on function public.innloggingsmodus() to anon, authenticated, service_role;

-- --- De tekniske kontoene ---------------------------------------------------------

-- Kontoer som ikke er mennesker og fortsatt logger inn med passord, fordi en
-- automatisert jobb uten postkasse bruker dem. Hver rad er et bevisst valg,
-- med formålet skrevet ned; nye føres inn med en migrasjon. En teknisk konto
-- får ingen myndighet av å stå her.
create table intern.tekniske_kontoer (
  bruker_id uuid primary key references public.profiles (id) on delete cascade,
  formaal text not null,
  opprettet_kl timestamptz not null default now(),
  constraint tekniske_kontoer_formaal check (formaal = btrim(formaal) and char_length(formaal) between 10 and 300)
);

comment on table intern.tekniske_kontoer is
  'Kontoer som ikke er mennesker og fortsatt logger inn med passord (#731). Se docs/innlogging.md.';

revoke all on intern.tekniske_kontoer from public, anon, authenticated, service_role;

-- System Bot (#698) finnes bare i produksjonen.
insert into intern.tekniske_kontoer (bruker_id, formaal)
select p.id, 'GitHub Actions: kurateringskøen, kuratorjobbenes funksjonstest og verktøyenes kildeovervåking (docs/kuratorjobber.md).'
from public.profiles p
where p.username = 'systembot';

create function intern.er_teknisk_konto(bruker uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$ select exists (select 1 from intern.tekniske_kontoer t where t.bruker_id = er_teknisk_konto.bruker) $$;

revoke all on function intern.er_teknisk_konto(uuid) from public, anon, authenticated, service_role;

-- --- Bekreftet postkasse ----------------------------------------------------------

-- Adressen en konto har fått, er ikke et bevis på at brukeren rår over
-- postkassen. Det er den første engangskoden som virker. Raden gjelder bare
-- den adressen den ble ført inn for, og fjernes når adressen endres.
create table intern.epostbekreftelser (
  bruker_id uuid primary key references auth.users (id) on delete cascade,
  epost text not null,
  forste_kl timestamptz not null default now(),
  siste_kl timestamptz not null default now()
);

comment on table intern.epostbekreftelser is
  'Når postkassen til kontoen sist ble bekreftet med en engangskode (#731). Ingen koder lagres her.';

revoke all on intern.epostbekreftelser from public, anon, authenticated, service_role;

-- Sant når den gjeldende adressen er bekreftet med en engangskode.
create function intern.epost_bekreftet(bruker uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from intern.epostbekreftelser b
    join auth.users u on u.id = b.bruker_id
    where b.bruker_id = epost_bekreftet.bruker and b.epost = lower(u.email)
  )
$$;

revoke all on function intern.epost_bekreftet(uuid) from public, anon, authenticated, service_role;

-- --- Kodene og den gjeldende adressen -----------------------------------------------

-- Supabase Auth (v2.197 lokalt, v2.199 i produksjonen) lagrer en kode som en
-- hash av adressen og koden, både i `auth.users` (`recovery_token`,
-- `confirmation_token`) og i `auth.one_time_tokens` (med adressen i
-- `relates_to`). En kode som brukes, slettes i den samme transaksjonen som
-- lager økten. Auth leser kontoen uten lås før den sjekker koden, så en kode
-- og en adresseendring kan krysse hverandre. To vakter holder kontrakten:
-- ingen ny økt og ingen bekreftelse av en postkasse på grunnlag av en kode
-- til en adresse kontoen ikke lenger har (docs/innlogging.md, «Koder og
-- adresseendring»).

-- 1. Når en kode brukes opp: merker transaksjonen, for kroken, bare når koden
--    fortsatt fantes da den ble slettet, og var sendt før transaksjonen
--    begynte. En kode som allerede er trukket tilbake av en adresseendring,
--    gir ingen merke. Tidspunktet hindrer at en kode sendt til den nye
--    adressen etter at Auth leste kontoen, regnes med.
create function intern.merk_brukt_kode()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_table_name = 'users' then
    if (coalesce(old.recovery_token, '') <> '' and coalesce(new.recovery_token, '') = '' and old.recovery_sent_at <= now())
      or (coalesce(old.confirmation_token, '') <> '' and coalesce(new.confirmation_token, '') = '' and old.confirmation_sent_at <= now())
    then
      perform set_config('nanomol.brukt_kode', new.id::text, true);
    end if;
    return new;
  end if;

  if old.token_type::text in ('confirmation_token', 'recovery_token')
    and old.created_at <= (now() at time zone 'utc')
    and lower(old.relates_to) = (select lower(u.email) from auth.users u where u.id = old.user_id)
  then
    perform set_config('nanomol.brukt_kode', old.user_id::text, true);
  end if;
  return old;
end;
$$;

revoke all on function intern.merk_brukt_kode() from public, anon, authenticated, service_role;

create trigger auth_brukt_kode
before update of recovery_token, confirmation_token on auth.users
for each row execute function intern.merk_brukt_kode();

create trigger auth_brukt_kode
after delete on auth.one_time_tokens
for each row execute function intern.merk_brukt_kode();

-- 2. Når en kode lagres: bare for kontoens gjeldende adresse. Auth sender
--    e-posten før den lagrer koden, fra kontoen slik den leste den. En
--    utsendelse som har lest den gamle adressen og venter på at en
--    adresseendring blir ferdig, stopper her, og koden i e-posten finnes ikke.
create function intern.vokt_ny_kode()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  gjeldende text;
begin
  if new.token_type::text = 'email_change_token_new' then
    return new;
  end if;
  select lower(u.email) into gjeldende from auth.users u where u.id = new.user_id for key share;
  if gjeldende is distinct from lower(new.relates_to) then
    raise exception 'Kontoen har fått en ny e-postadresse.' using errcode = '42501';
  end if;
  return new;
end;
$$;

revoke all on function intern.vokt_ny_kode() from public, anon, authenticated, service_role;

create trigger auth_ny_kode
before insert on auth.one_time_tokens
for each row execute function intern.vokt_ny_kode();

-- --- Kroken før hvert tilgangstoken -------------------------------------------------

-- Supabase Auth kaller kroken hver gang det lages et tilgangstoken: ved
-- innlogging og ved hver fornyelse. Den får brukeren, kravene i tokenet
-- (med `amr`, måtene økten er startet på) og måten tokenet nå ble bedt om
-- på. En engangskode på e-post gir alltid `otp` (verifyOtp), passord gir
-- `password`. Se docs/innlogging.md, «Kroken».
create function public.tilgangstoken_hook(event jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  bruker uuid := nullif(event ->> 'user_id', '')::uuid;
  metode text := event ->> 'authentication_method';
  adresse text := lower(nullif(event -> 'claims' ->> 'email', ''));
  gjeldende text;
  med_passord boolean;
begin
  -- Nanomol logger inn med passord, med en engangskode (`verifyOtp`, som gir
  -- `otp`) og ved fornyelse. Alle andre veier Auth har, blant dem lenker og
  -- PKCE-innløsning av en kode senere (`magiclink`, `recovery`, `invite` og
  -- `email_change`), gir ikke noe token.
  if metode is distinct from 'password' and metode is distinct from 'otp' and metode is distinct from 'token_refresh' then
    return jsonb_build_object('error', jsonb_build_object(
      'http_code', 403,
      'message', 'Denne innloggingsmåten brukes ikke i Nanomol.'
    ));
  end if;

  -- En engangskode gir et token bare når den samme transaksjonen har brukt
  -- opp en kode som fortsatt fantes (`intern.merk_brukt_kode`). En kode som
  -- ble lest før adressen ble endret, er allerede trukket tilbake når Auth
  -- bruker den opp, så den gir ingenting, selv om Auth har lest kontoen på
  -- nytt med den nye adressen.
  if metode = 'otp' and current_setting('nanomol.brukt_kode', true) is distinct from bruker::text then
    return jsonb_build_object('error', jsonb_build_object(
      'http_code', 401,
      'message', 'Koden virker ikke lenger. Be om en ny kode.'
    ));
  end if;

  -- Tokenet bærer adressen Auth leste kontoen med. Er den ikke lenger
  -- kontoens, gir det ikke noe token. Låsen venter til en adresseendring som
  -- er i gang, er ferdig.
  if bruker is not null and adresse is not null then
    select lower(u.email) into gjeldende from auth.users u where u.id = bruker for key share;
    if gjeldende is distinct from adresse then
      return jsonb_build_object('error', jsonb_build_object(
        'http_code', 401,
        'message', 'Kontoen har fått en ny e-postadresse. Logg inn med en ny kode.'
      ));
    end if;
  end if;

  if metode = 'otp' and bruker is not null then
    -- En registrering som går galt, skal aldri stoppe en innlogging.
    begin
      insert into intern.epostbekreftelser as b (bruker_id, epost)
      select u.id, lower(u.email) from auth.users u where u.id = bruker and u.email is not null
      on conflict (bruker_id) do update
        set epost = excluded.epost,
            siste_kl = now(),
            forste_kl = case when b.epost = excluded.epost then b.forste_kl else now() end;
    exception when others then
      null;
    end;
  end if;

  med_passord := metode = 'password' or exists (
    select 1
    from jsonb_array_elements(
      case when jsonb_typeof(event -> 'claims' -> 'amr') = 'array' then event -> 'claims' -> 'amr' else '[]'::jsonb end
    ) a
    where a ->> 'method' = 'password'
  );

  if med_passord and intern.innloggingsmodus() = 'kode' and not intern.er_teknisk_konto(bruker) then
    return jsonb_build_object('error', jsonb_build_object(
      'http_code', 403,
      'message', 'Innlogging med passord er avviklet. Logg inn med en engangskode på e-post.'
    ));
  end if;

  return event;
end;
$$;

revoke all on function public.tilgangstoken_hook(jsonb) from public, anon, authenticated, service_role;

do $$
begin
  if exists (select from pg_roles where rolname = 'supabase_auth_admin') then
    grant usage on schema public to supabase_auth_admin;
    grant execute on function public.tilgangstoken_hook(jsonb) to supabase_auth_admin;
  end if;
end $$;

-- --- Vakten på auth.users -------------------------------------------------------------

-- Auth-API-et lar en innlogget bruker be om ny e-postadresse og nytt passord
-- for seg selv (`PUT /auth/v1/user`), og en administrator med hemmelig nøkkel
-- gjøre det samme for alle. Ingen av delene skal gå utenom Nanomol:
--
--  * En ny e-postadresse (også en som venter på bekreftelse, `email_change`)
--    godtas bare når databasen selv har slått på `nanomol.epostendring` for
--    akkurat den kontoen i transaksjonen (`intern.sett_epost`).
--  * I modus `kode` kan en menneskelig konto ikke få et passord, verken fra
--    brukeren selv eller fra en administrator, og en ny konto blir til uten.
create function intern.vokt_auth_bruker()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'UPDATE' then
    if coalesce(new.email_change, '') <> '' and new.email_change is distinct from old.email_change then
      raise exception 'E-postadressen endres bare av en administrator i Nanomol.' using errcode = '42501';
    end if;
    if lower(new.email) is distinct from lower(old.email)
      and current_setting('nanomol.epostendring', true) is distinct from new.id::text
    then
      raise exception 'E-postadressen endres bare av en administrator i Nanomol.' using errcode = '42501';
    end if;
  end if;

  if coalesce(new.encrypted_password, '') <> ''
    and (tg_op = 'INSERT' or new.encrypted_password is distinct from old.encrypted_password)
    and intern.innloggingsmodus() = 'kode'
    and not intern.er_teknisk_konto(new.id)
  then
    -- Auth gir en ny konto et tilfeldig passord ingen kjenner når den
    -- opprettes uten (Admin-API-et, `createUser`); kontoen blir til uten.
    if tg_op = 'INSERT' then
      new.encrypted_password := '';
    else
      raise exception 'Nanomol bruker ikke passord. Logg inn med en engangskode på e-post.' using errcode = '42501';
    end if;
  end if;

  return new;
end;
$$;

revoke all on function intern.vokt_auth_bruker() from public, anon, authenticated, service_role;

-- Bare når en av de voktede kolonnene faktisk endres: Auth skriver hele raden
-- ved hver innlogging.
create trigger auth_bruker_vakt
before update on auth.users
for each row
when (
  old.email is distinct from new.email
  or old.email_change is distinct from new.email_change
  or old.encrypted_password is distinct from new.encrypted_password
)
execute function intern.vokt_auth_bruker();

create trigger auth_bruker_vakt_ny
before insert on auth.users
for each row
when (coalesce(new.encrypted_password, '') <> '')
execute function intern.vokt_auth_bruker();

-- --- Endring av e-postadressen ----------------------------------------------------------

-- Trekker tilbake alle kodene og lenkene Auth har sendt kontoen og som ikke
-- er brukt, som `ClearAllPendingTokens` i Supabase Auth: kolonnene i
-- auth.users og radene i auth.one_time_tokens, og påbegynte innlogginger i
-- auth.flow_state. Bekreftelsesendepunktet kan
-- slå opp en kode uten å se på adressen, så en ny adresse krever at alle de
-- gamle kodene er borte i samme transaksjon.
create function intern.trekk_tilbake_koder(bruker uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  update auth.users u
  set confirmation_token = '',
      confirmation_sent_at = null,
      recovery_token = '',
      recovery_sent_at = null,
      email_change = '',
      email_change_token_current = '',
      email_change_token_new = '',
      email_change_sent_at = null,
      email_change_confirm_status = 0,
      phone_change = '',
      phone_change_token = '',
      phone_change_sent_at = null,
      reauthentication_token = '',
      reauthentication_sent_at = null
  where u.id = bruker;
  delete from auth.one_time_tokens t where t.user_id = bruker;
  -- Påbegynte PKCE-innlogginger (kroken avviser dem uansett).
  delete from auth.flow_state f where f.user_id = bruker;
end;
$$;

revoke all on function intern.trekk_tilbake_koder(uuid) from public, anon, authenticated, service_role;

-- Gir kontoen en ny adresse, i auth.users og i e-postidentiteten. Den eneste
-- veien til en ny adresse, og den forutsetter at myndigheten alt er
-- kontrollert med den felles låsen holdt (`public.endre_epost`,
-- `intern.nodendre_epost`) eller at det er en migrasjon. Bekreftelsen av den
-- gamle postkassen gjelder ikke den nye, og kodene som er sendt til den gamle,
-- trekkes tilbake. `logg_ut` sletter alle øktene til kontoen, så ingen av dem
-- kan fornyes; et tilgangstoken som alt er utstedt, gjelder til det utløper
-- (docs/innlogging.md, «Endring av e-postadressen»). Samme adresse som før
-- endrer ingenting.
create function intern.sett_epost(bruker uuid, epost text, logg_ut boolean)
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
  return ny;
end;
$$;

revoke all on function intern.sett_epost(uuid, text, boolean) from public, anon, authenticated, service_role;

-- --- Myndigheten: e-postadressen følger passordet ---------------------------------

-- Som i 20261113203000_kontomyndighet.sql, med `epost`. Den som kan gi en
-- konto nytt passord, kan gi den ny e-postadresse, og ingen andre: adressen er
-- nøkkelen til kontoen på samme måte.
create or replace function intern.kontoavslag(aktor uuid, mal uuid, handling text)
returns text[]
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  fremmed_fagmiljo text;
  hva text;
begin
  if handling is null or handling not in ('passord', 'rolle', 'epost') then
    return array['22023', 'Ukjent kontooperasjon.'];
  end if;
  hva := case handling when 'epost' then 'ny e-postadresse' else 'nytt passord' end;
  if aktor is null or not exists (select 1 from public.profiles p where p.id = aktor) then
    return array['42501', 'Kontoen din finnes ikke lenger.'];
  end if;
  if mal is null or not exists (select 1 from public.profiles p where p.id = mal) then
    return array['P0002', 'Ukjent bruker.'];
  end if;

  if aktor = mal then
    return array['42501', case handling
      when 'rolle' then 'Du kan ikke endre din egen rolle.'
      when 'epost' then 'Du kan ikke endre din egen e-postadresse. Be en administrator om det.'
      else 'Du kan ikke gi deg selv nytt passord her. Bytt det fra kontoen din.'
    end];
  end if;

  if intern.er_systemarkitekt(aktor) then
    if intern.myndighetsniva(mal) >= 3 then
      return array['42501', case handling
        when 'rolle' then 'Rollen til en systemarkitekt kan ikke endres her.'
        else format('En systemarkitekt kan ikke få %s av en annen.', hva)
      end];
    end if;
    return null;
  end if;

  if handling = 'rolle' then
    return array['42501', 'Bare en systemarkitekt kan gjøre noen til administrator eller fjerne adminstatus.'];
  end if;

  if not exists (select 1 from intern.administrerte_fagmiljoer(aktor)) then
    return array['42501', 'Handlingen krever at du er administrator i et fagmiljø.'];
  end if;

  if intern.myndighetsniva(mal) >= 2 then
    return array['42501', format('En administrator eller systemarkitekt kan ikke få %s av deg.', hva)];
  end if;

  if not exists (
    select 1 from public.medlemskap m where m.bruker_id = mal and m.status <> 'deaktivert'
  ) then
    return array['42501', 'Brukeren er ikke medlem av noe fagmiljø du administrerer.'];
  end if;

  select f.navn into fremmed_fagmiljo
  from public.medlemskap m
  join public.fagmiljoer f on f.id = m.fagmiljo_id
  where m.bruker_id = mal and m.status <> 'deaktivert'
    and m.fagmiljo_id not in (select intern.administrerte_fagmiljoer(aktor))
  order by f.navn
  limit 1;

  if fremmed_fagmiljo is not null then
    return array['42501', format(
      'Brukeren hører også til «%s», som du ikke administrerer. Be en systemarkitekt om hjelp.', fremmed_fagmiljo
    )];
  end if;

  return null;
end;
$$;

-- Administratorens operasjon: gir en annen konto ny e-postadresse, med den
-- felles låsen holdt og myndigheten kontrollert som for nytt passord. Øktene
-- slettes og kodene trekkes tilbake, og den nye postkassen bekreftes ved
-- første engangskode. Svaret sier om adressen er bekreftet: en adresse som
-- lagres på nytt uendret, beholder bekreftelsen og øktene.
create function public.endre_epost(bruker uuid, epost text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  aktor uuid := (select auth.uid());
  ny text;
begin
  perform intern.krev_aktivt_medlemskap();
  perform intern.las_tilgang(aktor, 'Ny e-postadresse til kontoen');
  perform intern.krev_myndighet_over(aktor, endre_epost.bruker, 'epost');
  ny := intern.sett_epost(endre_epost.bruker, endre_epost.epost, true);
  return jsonb_build_object('bruker', endre_epost.bruker, 'epost', ny, 'bekreftet', intern.epost_bekreftet(endre_epost.bruker));
end;
$$;

revoke all on function public.endre_epost(uuid, text) from public, anon;
grant execute on function public.endre_epost(uuid, text) to authenticated;

-- Nødprosedyren (docs/innlogging.md, «Når ingen kan logge inn»): når en
-- systemarkitekt har mistet postkassen sin, eller ingen med myndighet kan
-- logge inn. Kan bare kjøres av den som har databasen selv (SQL-editoren i
-- Supabase), med en grunn som står i tilgangsloggen.
create function intern.nodendre_epost(brukernavn text, epost text, grunn text)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  bruker uuid;
begin
  if nullif(btrim(coalesce(grunn, '')), '') is null then
    raise exception 'Skriv en grunn.' using errcode = '22023';
  end if;
  select p.id into bruker from public.profiles p where p.username = public.brukernavn_normalisert(nodendre_epost.brukernavn);
  if bruker is null then
    raise exception 'Ukjent bruker.' using errcode = 'P0002';
  end if;
  perform intern.las_tilgang(null, 'Nødprosedyre: ' || btrim(grunn));
  return intern.sett_epost(bruker, nodendre_epost.epost, true);
end;
$$;

revoke all on function intern.nodendre_epost(text, text, text) from public, anon, authenticated, service_role;

-- --- Nye kontoer med en ekte adresse -------------------------------------------------

-- Reservasjonen bærer adressen, og triggeren tar brukernavnet fra den. Den
-- interne adressen virker som før (oppstartsskriptet, eldre versjoner av
-- `opprett-bruker`, testene).
alter table public.kontoreservasjoner add column epost text;
alter table public.kontoreservasjoner add constraint kontoreservasjoner_epost_unik unique (epost);
alter table public.kontoreservasjoner add constraint kontoreservasjoner_epost_form
  check (epost is null or public.epost_er_gyldig(epost));

create or replace function public.handter_ny_auth_bruker()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  nytt_brukernavn text;
  bestiller uuid;
  fagmiljo uuid;
  avslag text[];
  adresse text := lower(coalesce(new.email, ''));
begin
  if split_part(adresse, '@', 2) = public.intern_auth_domene() then
    nytt_brukernavn := public.brukernavn_normalisert(split_part(adresse, '@', 1));
  else
    select r.username into nytt_brukernavn
    from public.kontoreservasjoner r
    where r.epost = adresse and r.reservert_kl >= now() - interval '15 minutes';
  end if;
  if nytt_brukernavn is null then
    raise exception 'Nanomol er lukket. Kontoer opprettes bare av en administrator.'
      using errcode = '42501';
  end if;
  if not public.brukernavn_er_gyldig(nytt_brukernavn) then
    raise exception 'Ugyldig brukernavn: %', nytt_brukernavn using errcode = '22023';
  end if;

  perform intern.ta_tilgangslasen();

  delete from public.kontoreservasjoner
  where reservert_kl < now() - interval '15 minutes';

  select r.aktor, r.fagmiljo_id into bestiller, fagmiljo
  from public.kontoreservasjoner r
  where r.username = nytt_brukernavn
    -- En reservasjon for en ekte adresse gjelder bare den adressen.
    and (r.epost is null or r.epost = adresse)
  for update;
  if not found then
    raise exception 'Nanomol er lukket. Kontoer opprettes bare av en administrator.'
      using errcode = '42501';
  end if;

  if bestiller is not null then
    perform intern.las_tilgang(bestiller, 'Ny konto opprettet i fagmiljøet');
    avslag := intern.opprettelsesavslag(bestiller, intern.opprettelsesfagmiljo(fagmiljo));
    if avslag is not null then
      raise exception '%', avslag[2] using errcode = avslag[1];
    end if;
  end if;

  insert into public.profiles (id, username) values (new.id, nytt_brukernavn);
  delete from public.kontoreservasjoner where username = nytt_brukernavn;
  return new;
end;
$$;

revoke all on function public.handter_ny_auth_bruker() from public, anon, authenticated;

-- Som `kontooperasjon_klarer_konto(uuid, text, uuid)`, men for en konto med
-- en ekte adresse: adressen kontrolleres og reserveres i samme kall, med den
-- felles låsen holdt.
create function public.kontooperasjon_klarer_konto(aktor uuid, brukernavn text, fagmiljo uuid, epost text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  adresse text := intern.epost_normalisert(epost);
  svar jsonb;
begin
  if not public.epost_er_gyldig(adresse) then
    raise exception 'Skriv inn en gyldig e-postadresse.' using errcode = '22023';
  end if;
  svar := public.kontooperasjon_klarer_konto(aktor, brukernavn, fagmiljo);
  if exists (select 1 from auth.users u where lower(u.email) = adresse)
    or exists (
      select 1 from public.kontoreservasjoner r
      where r.epost = adresse and r.username <> kontooperasjon_klarer_konto.brukernavn
        and r.reservert_kl >= now() - interval '15 minutes'
    )
  then
    raise exception 'E-postadressen er allerede i bruk.' using errcode = '23505';
  end if;
  update public.kontoreservasjoner r set epost = null
  where r.epost = adresse and r.username <> kontooperasjon_klarer_konto.brukernavn;
  update public.kontoreservasjoner r set epost = adresse
  where r.username = kontooperasjon_klarer_konto.brukernavn;
  return svar;
end;
$$;

revoke all on function public.kontooperasjon_klarer_konto(uuid, text, uuid, text) from public, anon, authenticated;
grant execute on function public.kontooperasjon_klarer_konto(uuid, text, uuid, text) to service_role;
