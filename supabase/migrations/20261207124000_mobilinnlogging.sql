-- Logg inn på en PC med mobilen (#757, docs/mobilinnlogging.md).
--
-- Jobb-PC-ene har verken fingeravtrykk eller ansiktsgjenkjenning, og når
-- ikke nanomol.no ennå. En systemarkitekt med tilgangsnøkkel på mobilen kan
-- likevel logge inn på PC-en med mobilen:
--
--  1. PC-en ber om en innlogging (`public.mobilinnlogging_start`, uten
--     innlogging): den sender en hemmelighet bare den kjenner og den
--     offentlige delen av et nøkkelpar som aldri forlater nettleseren, og får
--     en kort kode som står i to minutter. Den viser koden og en QR-kode.
--  2. Mobilen, logget inn med tilgangsnøkkel de siste to minuttene, godkjenner
--     koden gjennom Edge-funksjonen `mobilinnlogging`. Den reserverer
--     forespørselen (`kontooperasjon_mobilinnlogging_forbered`), lager en
--     engangsinnlogging for kontoen i Auth, krypterer den til PC-ens
--     offentlige nøkkel og lagrer bare chifferet
--     (`kontooperasjon_mobilinnlogging_godkjenn`).
--  3. PC-en spør med hemmeligheten (`public.mobilinnlogging_status`) og får
--     chifferet én gang. Bare den kan lese det, og logger inn med det: en ny,
--     egen økt (`otp`), som passerer kroken som en innlogging med kode.
--
-- Databasen lagrer ingen innlogging i klartekst, bare hashen av
-- hemmeligheten. Hver godkjenning og henting føres i tilgangsloggen.
--
-- Bryteren er en kolonne i piloten med tilgangsnøkler, står av her, og slås
-- på med en egen migrasjon etter Peders ja. Funksjonen virker bare mens også
-- piloten står på, og bare for dem som kan bruke tilgangsnøkler.

-- --- Bryteren -------------------------------------------------------------------

alter table intern.tilgangsnokkel_pilot
  add column mobilinnlogging boolean not null default false;

comment on column intern.tilgangsnokkel_pilot.mobilinnlogging is
  'Om innlogging på en PC med mobilen står på (#757). Virker bare mens piloten (paa) også står på. Endres bare med en migrasjon.';

-- Loggføringen tar med begge bryterne.
create or replace function intern.loggfor_tilgangsnokkel_pilot()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'DELETE' then
    raise exception 'Piloten kan ikke slettes.' using errcode = '42501';
  end if;
  new.endret_kl := now();
  insert into public.tilgangslogg (aktor, handling, grunn, foer, etter)
  values (
    intern.tilgangsaktor(),
    'tilgangsnokkel_pilot.update',
    intern.tilgangsgrunn(),
    jsonb_build_object('paa', old.paa, 'mobilinnlogging', old.mobilinnlogging),
    jsonb_build_object('paa', new.paa, 'mobilinnlogging', new.mobilinnlogging)
  );
  return new;
end;
$$;

revoke all on function intern.loggfor_tilgangsnokkel_pilot() from public, anon, authenticated, service_role;

create function intern.mobilinnlogging_pa()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$ select coalesce((select p.paa and p.mobilinnlogging from intern.tilgangsnokkel_pilot p), false) $$;

revoke all on function intern.mobilinnlogging_pa() from public, anon, authenticated, service_role;

-- Innloggingssiden spør om den skal tilby «Logg inn med mobilen». Den sier
-- ingenting om noen konto.
create function public.mobilinnlogging_pa()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$ select intern.mobilinnlogging_pa() $$;

revoke all on function public.mobilinnlogging_pa() from public;
grant execute on function public.mobilinnlogging_pa() to anon, authenticated;

-- --- Fristene og den ferske innloggingen ------------------------------------------

-- Hvor lenge en forespørsel står åpen, hvor fersk innloggingen med
-- tilgangsnøkkel på mobilen må være, hvor lenge mobilen holder en
-- forespørsel mens den godkjenner, hvor lenge PC-en kan hente en godkjent
-- innlogging, når gamle forespørsler slettes, og hvor mange som kan stå åpne
-- samtidig. De to første er de samme som i
-- supabase/functions/_delt/mobilinnlogging.ts (src/__tests__/mobilinnlogging.test.ts).
create function intern.mobilinnlogging_frister()
returns table (gyldig interval, fersk interval, reservert interval, hentes interval, slettes interval, maks_apne integer)
language sql
immutable
set search_path = ''
as $$ select interval '2 minutes', interval '2 minutes', interval '30 seconds', interval '1 minute', interval '10 minutes', 100 $$;

revoke all on function intern.mobilinnlogging_frister() from public, anon, authenticated, service_role;

-- Om tokenet kommer fra en innlogging med en av `metoder` innenfor `frist`,
-- på kontoen slik den er nå: økten finnes fortsatt, adressen i tokenet er
-- kontoens, og postkassen er bekreftet. Felles for nøkkelregistreringen
-- (engangskode eller nøkkel, ti minutter) og mobilinnloggingen (bare nøkkel).
create function intern.fersk_innlogging_med(bruker uuid, krav jsonb, metoder text[], frist interval)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select fersk_innlogging_med.bruker is not null
    and intern.epost_bekreftet(fersk_innlogging_med.bruker)
    and exists (
      select 1 from auth.users u
      where u.id = fersk_innlogging_med.bruker
        and lower(u.email) = lower(krav ->> 'email')
    )
    and intern.okt_gjelder(fersk_innlogging_med.bruker, krav)
    and exists (
      select 1
      from jsonb_array_elements(
        case when jsonb_typeof(krav -> 'amr') = 'array' then krav -> 'amr' else '[]'::jsonb end
      ) a
      where a ->> 'method' = any (fersk_innlogging_med.metoder)
        and jsonb_typeof(a -> 'timestamp') = 'number'
        and to_timestamp((a ->> 'timestamp')::double precision) >= now() - fersk_innlogging_med.frist
    )
$$;

revoke all on function intern.fersk_innlogging_med(uuid, jsonb, text[], interval) from public, anon, authenticated, service_role;

create or replace function intern.fersk_innlogging(bruker uuid, krav jsonb)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select intern.fersk_innlogging_med(
    fersk_innlogging.bruker, krav, array['otp', 'passkey'],
    (select f.fersk from intern.nokkelregistrering_frister() f)
  )
$$;

revoke all on function intern.fersk_innlogging(uuid, jsonb) from public, anon, authenticated, service_role;

-- --- Forespørslene -------------------------------------------------------------

create table intern.mobilinnlogginger (
  id uuid primary key default gen_random_uuid(),
  -- SHA-256 av hemmeligheten bare PC-en kjenner.
  hemmelighet bytea not null check (length(hemmelighet) = 32),
  -- Koden PC-en viser, og mobilen godkjenner.
  kode text not null unique,
  -- Den offentlige delen av PC-ens nøkkelpar (P-256, base64url).
  nokkel text not null check (nokkel ~ '^[A-Za-z0-9_-]{87}$'),
  opprettet_kl timestamptz not null default now(),
  utloper_kl timestamptz not null,
  -- Økten på mobilen som godkjenner nå, og hvor lenge den holder forespørselen.
  reservert_okt uuid,
  reservert_til timestamptz,
  -- Kontoen som godkjente, og økten den gjorde det fra.
  bruker_id uuid references auth.users (id) on delete cascade,
  godkjent_okt uuid,
  godkjent_kl timestamptz,
  -- Innloggingen, kryptert til PC-ens nøkkel. Tømmes når PC-en har hentet den.
  chiffer text check (chiffer is null or length(chiffer) <= 1024),
  hentet_kl timestamptz
);

comment on table intern.mobilinnlogginger is
  'Forespørsler om innlogging på en PC med mobilen (#757). Bare hashen av PC-ens hemmelighet og innloggingen kryptert til PC-en lagres; slettes 10–15 minutter etter at de gikk ut (intern.mobilinnlogging_rydd, pg_cron).';

create index mobilinnlogginger_utloper_idx on intern.mobilinnlogginger (utloper_kl);

revoke all on intern.mobilinnlogginger from public, anon, authenticated, service_role;

create function intern.hemmelighetshash(hemmelighet text)
returns bytea
language sql
immutable
set search_path = ''
as $$ select sha256(convert_to(hemmelighet, 'UTF8')) $$;

revoke all on function intern.hemmelighetshash(text) from public, anon, authenticated, service_role;

-- Sletter forespørslene som gikk ut for mer enn `slettes` siden. Kjøres ved
-- hver ny forespørsel og av pg_cron hvert femte minutt (nederst), så ingen
-- står mer enn et kvarter etter at de gikk ut.
create function intern.mobilinnlogging_rydd()
returns void
language sql
volatile
security definer
set search_path = ''
as $$
  delete from intern.mobilinnlogginger m
  where m.utloper_kl < now() - (select f.slettes from intern.mobilinnlogging_frister() f)
$$;

revoke all on function intern.mobilinnlogging_rydd() from public, anon, authenticated, service_role;

-- En ny forespørsel fra PC-en. Ingen innlogging trengs, så antallet åpne er
-- begrenset.
create function intern.mobilinnlogging_start(hemmelighet text, nokkel text)
returns table (id uuid, kode text, utloper_kl timestamptz)
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  frister record;
  tegn constant text := 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
  tilfeldig bytea;
  ny_kode text;
begin
  if not intern.mobilinnlogging_pa() then
    raise exception 'Innlogging med mobilen er ikke slått på.' using errcode = '42501';
  end if;
  if hemmelighet is null or hemmelighet !~ '^[A-Za-z0-9_-]{43}$'
    or nokkel is null or nokkel !~ '^[A-Za-z0-9_-]{87}$' then
    raise exception 'Ugyldig forespørsel.' using errcode = '22023';
  end if;
  select * into frister from intern.mobilinnlogging_frister();

  perform intern.mobilinnlogging_rydd();
  if (select count(*) from intern.mobilinnlogginger m where m.utloper_kl > now() and m.hentet_kl is null) >= frister.maks_apne then
    raise exception 'For mange venter på innlogging med mobilen nå. Prøv igjen om litt.' using errcode = '53400';
  end if;

  loop
    tilfeldig := uuid_send(gen_random_uuid());
    ny_kode := '';
    for i in 0..5 loop
      ny_kode := ny_kode || substr(tegn, get_byte(tilfeldig, i) % length(tegn) + 1, 1);
    end loop;
    begin
      return query
        insert into intern.mobilinnlogginger as m (hemmelighet, kode, nokkel, utloper_kl)
        values (intern.hemmelighetshash(hemmelighet), ny_kode, nokkel, now() + frister.gyldig)
        returning m.id, m.kode, m.utloper_kl;
      return;
    exception when unique_violation then
      -- Koden er tatt av en annen åpen forespørsel: trekk på nytt.
    end;
  end loop;
end;
$$;

revoke all on function intern.mobilinnlogging_start(text, text) from public, anon, authenticated, service_role;

create function public.mobilinnlogging_start(hemmelighet text, nokkel text)
returns table (id uuid, kode text, utloper_kl timestamptz)
language sql
volatile
security definer
set search_path = ''
as $$ select * from intern.mobilinnlogging_start(hemmelighet, nokkel) $$;

revoke all on function public.mobilinnlogging_start(text, text) from public;
grant execute on function public.mobilinnlogging_start(text, text) to anon, authenticated;

comment on function public.mobilinnlogging_start(text, text) is
  '#757: PC-en ber om en innlogging med mobilen. Gir en kode som står i to minutter.';

-- Hvordan det står til med forespørselen, for PC-en som har hemmeligheten:
-- `venter`, `godkjent` (med chifferet, bare denne ene gangen), `utlopt`.
-- En ukjent forespørsel eller feil hemmelighet svarer `utlopt`.
create function intern.mobilinnlogging_status(id uuid, hemmelighet text)
returns table (status text, chiffer text)
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  m intern.mobilinnlogginger;
begin
  if not intern.mobilinnlogging_pa() then
    raise exception 'Innlogging med mobilen er ikke slått på.' using errcode = '42501';
  end if;
  select * into m from intern.mobilinnlogginger f
  where f.id = mobilinnlogging_status.id
    and mobilinnlogging_status.hemmelighet is not null
    and f.hemmelighet = intern.hemmelighetshash(mobilinnlogging_status.hemmelighet)
  for update;

  if not found or m.hentet_kl is not null then
    return query select 'utlopt'::text, null::text;
  elsif m.chiffer is null then
    return query select case when m.utloper_kl > now() then 'venter' else 'utlopt' end, null::text;
  else
    -- Innloggingen gis ut én gang, og bare mens kontoen fortsatt kan bruke den.
    update intern.mobilinnlogginger f set chiffer = null, hentet_kl = now() where f.id = m.id;
    if m.godkjent_kl < now() - (select fr.hentes from intern.mobilinnlogging_frister() fr)
      or not intern.kan_bruke_tilgangsnokler(m.bruker_id) then
      return query select 'utlopt'::text, null::text;
      return;
    end if;
    insert into public.tilgangslogg (aktor, handling, bruker_id, grunn, foer, etter)
    values (
      null, 'mobilinnlogging.update', m.bruker_id,
      'PC-en hentet innloggingen mobilen godkjente (#757)',
      jsonb_build_object('foresporsel', m.id, 'status', 'godkjent'),
      jsonb_build_object('foresporsel', m.id, 'status', 'hentet')
    );
    return query select 'godkjent'::text, m.chiffer;
  end if;
end;
$$;

revoke all on function intern.mobilinnlogging_status(uuid, text) from public, anon, authenticated, service_role;

create function public.mobilinnlogging_status(id uuid, hemmelighet text)
returns table (status text, chiffer text)
language sql
volatile
security definer
set search_path = ''
as $$ select * from intern.mobilinnlogging_status(id, hemmelighet) $$;

revoke all on function public.mobilinnlogging_status(uuid, text) from public;
grant execute on function public.mobilinnlogging_status(uuid, text) to anon, authenticated;

comment on function public.mobilinnlogging_status(uuid, text) is
  '#757: PC-en spør om mobilen har godkjent. Gir den krypterte innloggingen én gang, til den som har hemmeligheten.';

-- --- Oppslaget på mobilen før godkjenningen --------------------------------------

-- Når den åpne forespørselen med koden ble laget og går ut, for en innlogget
-- konto som kan godkjenne (bryteren, piloten, systemarkitekt). Appen viser
-- vinduet fra QR-lenken og ber om tilgangsnøkkelen bare når dette svarer.
-- En ukjent, utløpt eller godkjent kode gir ingen rad.
create function intern.mobilinnlogging_foresporsel(bruker uuid, kode text)
returns table (opprettet_kl timestamptz, utloper_kl timestamptz)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not intern.mobilinnlogging_pa() or bruker is null or not intern.kan_bruke_tilgangsnokler(bruker) then
    raise exception 'Innlogging med mobilen er ikke slått på for kontoen din.' using errcode = '42501';
  end if;
  return query
    select f.opprettet_kl, f.utloper_kl from intern.mobilinnlogginger f
    where f.kode = upper(mobilinnlogging_foresporsel.kode)
      and f.utloper_kl > now()
      and f.godkjent_kl is null;
end;
$$;

revoke all on function intern.mobilinnlogging_foresporsel(uuid, text) from public, anon, authenticated, service_role;

create function public.mobilinnlogging_foresporsel(kode text)
returns table (opprettet_kl timestamptz, utloper_kl timestamptz)
language sql
stable
security definer
set search_path = ''
as $$ select * from intern.mobilinnlogging_foresporsel((select auth.uid()), kode) $$;

revoke all on function public.mobilinnlogging_foresporsel(text) from public, anon, authenticated, service_role;
grant execute on function public.mobilinnlogging_foresporsel(text) to authenticated;

comment on function public.mobilinnlogging_foresporsel(text) is
  '#757: mobilen slår opp koden fra PC-en før godkjenningen: når den ble laget og går ut. Bare for kontoer som kan godkjenne.';

-- --- Godkjenningen fra mobilen (Edge-funksjonen `mobilinnlogging`) ------------------

-- Kravene til den som godkjenner: bryteren, en konto som kan bruke
-- tilgangsnøkler, og en fersk innlogging med tilgangsnøkkel. `krav` er
-- påstandene i tokenet, kontrollert av Edge-funksjonen.
create function intern.krev_mobilgodkjenner(bruker uuid, krav jsonb)
returns void
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not intern.mobilinnlogging_pa() or bruker is null or not intern.kan_bruke_tilgangsnokler(bruker) then
    raise exception 'Innlogging med mobilen er ikke slått på for kontoen din.' using errcode = '42501';
  end if;
  if bruker::text is distinct from krav ->> 'sub'
    or not intern.fersk_innlogging_med(bruker, krav, array['passkey'], (select f.fersk from intern.mobilinnlogging_frister() f))
  then
    raise exception 'Bekreft med tilgangsnøkkelen på nytt.' using errcode = '28000';
  end if;
end;
$$;

revoke all on function intern.krev_mobilgodkjenner(uuid, jsonb) from public, anon, authenticated, service_role;

-- Steg 1: finner den åpne forespørselen med koden og holder den for denne
-- økten mens Edge-funksjonen lager innloggingen. Gir PC-ens offentlige
-- nøkkel og kontoens adresse.
create function public.kontooperasjon_mobilinnlogging_forbered(bruker uuid, krav jsonb, kode text)
returns table (id uuid, nokkel text, epost text)
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  m intern.mobilinnlogginger;
  okt uuid;
  adresse text;
begin
  perform intern.krev_mobilgodkjenner(bruker, krav);
  okt := (krav ->> 'session_id')::uuid;
  select lower(u.email) into adresse from auth.users u where u.id = bruker for key share;

  select * into m from intern.mobilinnlogginger f
  where f.kode = upper(kontooperasjon_mobilinnlogging_forbered.kode)
    and f.utloper_kl > now()
    and f.godkjent_kl is null
  for update;
  if not found then
    raise exception 'Koden er ukjent eller utløpt. Be om en ny kode på PC-en.' using errcode = 'P0002';
  end if;
  if m.reservert_til > now() and m.reservert_okt is distinct from okt then
    raise exception 'Koden godkjennes allerede fra en annen enhet.' using errcode = '55P03';
  end if;

  update intern.mobilinnlogginger f
  set reservert_okt = okt,
      reservert_til = now() + (select fr.reservert from intern.mobilinnlogging_frister() fr)
  where f.id = m.id;
  return query select m.id, m.nokkel, adresse;
end;
$$;

revoke all on function public.kontooperasjon_mobilinnlogging_forbered(uuid, jsonb, text) from public, anon, authenticated;
grant execute on function public.kontooperasjon_mobilinnlogging_forbered(uuid, jsonb, text) to service_role;

-- Steg 2: lagrer innloggingen, kryptert til PC-en, for forespørselen denne
-- økten holder. Kravene prøves på nytt.
create function public.kontooperasjon_mobilinnlogging_godkjenn(bruker uuid, krav jsonb, foresporsel uuid, chiffer text)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  m intern.mobilinnlogginger;
begin
  perform intern.krev_mobilgodkjenner(bruker, krav);
  if chiffer is null or length(chiffer) > 1024 or chiffer !~ '^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$' then
    raise exception 'Ugyldig forespørsel.' using errcode = '22023';
  end if;

  select * into m from intern.mobilinnlogginger f
  where f.id = foresporsel
    and f.utloper_kl > now()
    and f.godkjent_kl is null
    and f.reservert_okt = (krav ->> 'session_id')::uuid
    and f.reservert_til > now()
  for update;
  if not found then
    raise exception 'Koden er ukjent eller utløpt. Be om en ny kode på PC-en.' using errcode = 'P0002';
  end if;

  update intern.mobilinnlogginger f
  set bruker_id = bruker,
      godkjent_okt = m.reservert_okt,
      godkjent_kl = now(),
      chiffer = kontooperasjon_mobilinnlogging_godkjenn.chiffer,
      reservert_okt = null,
      reservert_til = null
  where f.id = m.id;

  insert into public.tilgangslogg (aktor, handling, bruker_id, grunn, foer, etter)
  values (
    bruker, 'mobilinnlogging.update', bruker,
    'Innlogging på en PC godkjent med tilgangsnøkkel på mobilen (#757)',
    jsonb_build_object('foresporsel', m.id, 'status', 'venter'),
    jsonb_build_object('foresporsel', m.id, 'status', 'godkjent', 'okt', m.reservert_okt)
  );
end;
$$;

revoke all on function public.kontooperasjon_mobilinnlogging_godkjenn(uuid, jsonb, uuid, text) from public, anon, authenticated;
grant execute on function public.kontooperasjon_mobilinnlogging_godkjenn(uuid, jsonb, uuid, text) to service_role;

-- Steg 2 feilet etter at innloggingen var laget (Edge-funksjonen fikk den
-- ikke lagret): slipper forespørselen, så en ny godkjenning kan prøves.
create function public.kontooperasjon_mobilinnlogging_slipp(bruker uuid, krav jsonb, foresporsel uuid)
returns void
language sql
volatile
security definer
set search_path = ''
as $$
  update intern.mobilinnlogginger f
  set reservert_okt = null, reservert_til = null
  where f.id = foresporsel
    and f.godkjent_kl is null
    and f.reservert_okt = (krav ->> 'session_id')::uuid
    and bruker::text = krav ->> 'sub'
$$;

revoke all on function public.kontooperasjon_mobilinnlogging_slipp(uuid, jsonb, uuid) from public, anon, authenticated;
grant execute on function public.kontooperasjon_mobilinnlogging_slipp(uuid, jsonb, uuid) to service_role;

-- Ryddingen hvert femte minutt, der pg_cron finnes (i produksjon).
do $$
begin
  if to_regnamespace('cron') is not null then
    execute $sql$ select cron.schedule('mobilinnlogging-rydd', '*/5 * * * *', 'select intern.mobilinnlogging_rydd()') $sql$;
  end if;
end
$$;
