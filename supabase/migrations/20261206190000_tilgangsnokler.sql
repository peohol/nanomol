-- Tilgangsnøkler (passkeys), piloten for systemarkitektene (#736,
-- docs/tilgangsnokler.md).
--
-- Supabase Auth har tilgangsnøklene selv (WebAuthn, `auth.webauthn_*`):
-- utfordringene, kontrollen av signaturen, domenet og opprinnelsen, og
-- nøklenes offentlige del. Nanomol lagrer ingen nøkler og ingen biometri.
-- Det databasen legger til, er hvem som får bruke dem, og når:
--
--  * Piloten, én rad: av eller på. Står av her, og slås på med en egen
--    migrasjon etter Peders ja. Hver endring føres i tilgangsloggen.
--  * Hvem: bare systemarkitektene med aktivt medlemskap, ikke de tekniske
--    kontoene (`intern.kan_bruke_tilgangsnokler`).
--  * Kroken før hvert tilgangstoken slipper en innlogging med tilgangsnøkkel
--    (`passkey`) gjennom bare for dem, og bare så lenge piloten står på; det
--    gjelder også når en slik økt fornyes. Alt annet i kroken er som før.
--  * En ny nøkkel krever en fersk innlogging med engangskode (eller med en
--    nøkkel) de siste ti minuttene, og en postkasse som er bekreftet med en
--    kode: appen åpner registreringen (`public.apne_nokkelregistrering`), og
--    vaktene på `auth.webauthn_challenges` og `auth.webauthn_credentials`
--    avviser en registrering uten den, også direkte mot Auth-API-et. Åpningen
--    gir nøyaktig én registreringsutfordring, innen ett minutt, og nøkkelen
--    lagres bare når nettopp den utfordringen er brukt opp. Auth sier ikke
--    til databasen hvilken økt som ber om utfordringen, så åpningen kan ikke
--    bindes til økten selv; se docs/tilgangsnokler.md (Restrisiko).
--  * Ny og fjernet nøkkel føres i tilgangsloggen.
--  * Ny e-postadresse fjerner alle nøklene til kontoen, som den trekker
--    tilbake kodene og sletter øktene (docs/innlogging.md).
--
-- Tilbakeføring: sett piloten av (en migrasjon), eller slå av tilgangsnøklene
-- i Auth (virker med en gang). Nøklene kan stå; de er ubrukelige så lenge
-- piloten er av.

-- --- Piloten --------------------------------------------------------------------

create table intern.tilgangsnokkel_pilot (
  -- Én rad, alltid.
  id boolean primary key default true check (id),
  paa boolean not null default false,
  endret_kl timestamptz not null default now()
);

comment on table intern.tilgangsnokkel_pilot is
  'Om piloten med tilgangsnøkler for systemarkitektene står på (#736). Endres bare med en migrasjon. Se docs/tilgangsnokler.md.';

insert into intern.tilgangsnokkel_pilot (paa) values (false);

revoke all on intern.tilgangsnokkel_pilot from public, anon, authenticated, service_role;

create function intern.loggfor_tilgangsnokkel_pilot()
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
    jsonb_build_object('paa', old.paa),
    jsonb_build_object('paa', new.paa)
  );
  return new;
end;
$$;

revoke all on function intern.loggfor_tilgangsnokkel_pilot() from public, anon, authenticated, service_role;

create trigger tilgangsnokkel_pilot_logg
before update or delete on intern.tilgangsnokkel_pilot
for each row execute function intern.loggfor_tilgangsnokkel_pilot();

create function intern.tilgangsnokkel_pilot()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$ select coalesce((select p.paa from intern.tilgangsnokkel_pilot p), false) $$;

revoke all on function intern.tilgangsnokkel_pilot() from public, anon, authenticated, service_role;

-- Innloggingssiden spør om piloten står på før noen er logget inn, for å vite
-- om den skal tilby tilgangsnøkkel. Den sier ingenting om noen konto.
create function public.tilgangsnokkel_pilot()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$ select intern.tilgangsnokkel_pilot() $$;

revoke all on function public.tilgangsnokkel_pilot() from public;
grant execute on function public.tilgangsnokkel_pilot() to anon, authenticated;

-- Hvem som kan bruke tilgangsnøkler nå: systemarkitektene, utenom de tekniske
-- kontoene, mens piloten står på.
create function intern.kan_bruke_tilgangsnokler(bruker uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select kan_bruke_tilgangsnokler.bruker is not null
    and intern.tilgangsnokkel_pilot()
    and intern.er_systemarkitekt(kan_bruke_tilgangsnokler.bruker)
    and not intern.er_teknisk_konto(kan_bruke_tilgangsnokler.bruker)
    -- Medlemskapet er med for fullstendighets skyld: en systemarkitekt regnes
    -- alltid som aktiv (`intern.har_aktivt_medlemskap`), så nøklene stenges
    -- ved at rollen trekkes tilbake.
    and intern.har_aktivt_medlemskap(kan_bruke_tilgangsnokler.bruker)
$$;

revoke all on function intern.kan_bruke_tilgangsnokler(uuid) from public, anon, authenticated, service_role;

-- For appen: om den innloggede kan ha tilgangsnøkler nå.
create function public.kan_bruke_tilgangsnokler()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select intern.har_aktivt_medlemskap((select auth.uid()))
    and intern.kan_bruke_tilgangsnokler((select auth.uid()))
$$;

revoke all on function public.kan_bruke_tilgangsnokler() from public, anon, authenticated, service_role;
grant execute on function public.kan_bruke_tilgangsnokler() to authenticated;

comment on function public.kan_bruke_tilgangsnokler() is
  '#736: om den innloggede kan legge til og bruke tilgangsnøkler nå (piloten på, systemarkitekt).';

-- --- Åpningen for en ny nøkkel ------------------------------------------------------

-- En åpning per konto, for den adressen kontoen hadde da den ble gitt. Den
-- gir én registreringsutfordring før `utloper_kl` (ett minutt; appen ber om
-- den med en gang), og utfordringen bindes til den (`utfordring_id`).
-- Nøkkelen lagres bare når den utfordringen er brukt opp, og åpningen
-- forsvinner med den. `okt_id` er økten som bestod ferskhetskravet, og føres
-- i loggen med nøkkelen.
create table intern.nokkelregistreringer (
  bruker_id uuid primary key references auth.users (id) on delete cascade,
  epost text not null,
  okt_id uuid,
  apnet_kl timestamptz not null default now(),
  utloper_kl timestamptz not null,
  utfordring_id uuid
);

comment on table intern.nokkelregistreringer is
  'Åpne registreringer av en ny tilgangsnøkkel etter en fersk innlogging (#736). Ingen nøkler eller koder lagres her.';

revoke all on intern.nokkelregistreringer from public, anon, authenticated, service_role;

-- Hvor fersk innloggingen må være, og hvor lenge åpningen står. Det samme som
-- i supabase/functions/_delt/tilgangsnokkel.ts (src/__tests__/tilgangsnokler.test.ts).
create function intern.nokkelregistrering_frister()
returns table (fersk interval, apen interval)
language sql
immutable
set search_path = ''
as $$ select interval '10 minutes', interval '1 minute' $$;

revoke all on function intern.nokkelregistrering_frister() from public, anon, authenticated, service_role;

-- Åpner registreringen av en ny tilgangsnøkkel for den innloggede. Krever:
--  * at kontoen kan bruke tilgangsnøkler (piloten, systemarkitekt);
--  * at postkassen er bekreftet med en kode (`intern.epost_bekreftet`);
--  * en innlogging med engangskode (`otp`) eller tilgangsnøkkel (`passkey`)
--    de siste ti minuttene, lest av `amr` i tokenet for denne økten. En gammel
--    økt som bare er fornyet, er ikke nok: da sier svaret 28000, og appen ber
--    om en ny kode.
create function public.apne_nokkelregistrering()
returns timestamptz
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  bruker uuid := (select auth.uid());
  krav jsonb := nullif(current_setting('request.jwt.claims', true), '')::jsonb;
  frister record;
  fersk boolean;
  adresse text;
  utloper timestamptz;
begin
  perform intern.krev_aktivt_medlemskap();
  if bruker is null or not intern.kan_bruke_tilgangsnokler(bruker) then
    raise exception 'Tilgangsnøkler er ikke slått på for kontoen din.' using errcode = '42501';
  end if;
  if not intern.epost_bekreftet(bruker) then
    raise exception 'Logg inn med en engangskode på e-post først.' using errcode = '28000';
  end if;

  select * into frister from intern.nokkelregistrering_frister();
  select exists (
    select 1
    from jsonb_array_elements(
      case when jsonb_typeof(krav -> 'amr') = 'array' then krav -> 'amr' else '[]'::jsonb end
    ) a
    where a ->> 'method' in ('otp', 'passkey')
      and jsonb_typeof(a -> 'timestamp') = 'number'
      and to_timestamp((a ->> 'timestamp')::double precision) >= now() - frister.fersk
  ) into fersk;
  if not fersk then
    raise exception 'Bekreft at det er deg med en ny engangskode.' using errcode = '28000';
  end if;

  select lower(u.email) into adresse from auth.users u where u.id = bruker for key share;
  utloper := now() + frister.apen;
  -- En ny åpning erstatter den forrige, også en utfordring den har gitt.
  insert into intern.nokkelregistreringer as r (bruker_id, epost, okt_id, utloper_kl)
  values (bruker, adresse, case when (krav ->> 'session_id') ~* '^[0-9a-f-]{36}$' then (krav ->> 'session_id')::uuid end, utloper)
  on conflict (bruker_id) do update
    set epost = excluded.epost, okt_id = excluded.okt_id, apnet_kl = now(),
        utloper_kl = excluded.utloper_kl, utfordring_id = null;
  return utloper;
end;
$$;

revoke all on function public.apne_nokkelregistrering() from public, anon, authenticated, service_role;
grant execute on function public.apne_nokkelregistrering() to authenticated;

comment on function public.apne_nokkelregistrering() is
  '#736: åpner registreringen av en ny tilgangsnøkkel for den innloggede (én utfordring innen ett minutt), etter en fersk innlogging.';

-- --- Vaktene på Auths egne tabeller -------------------------------------------------

-- 1. Utfordringen til en ny nøkkel: Auth lager den før nettleseren spør etter
--    nøkkelen. Den tar åpningen i bruk (én utfordring per åpning, innen
--    fristen, for adressen kontoen har nå). Uten en ledig åpning stopper det
--    her, før brukeren blir bedt om fingeren eller PIN-koden.
create function intern.vokt_nokkelutfordring()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  bundet boolean;
begin
  if new.challenge_type = 'authentication' then
    return new;
  end if;
  if new.challenge_type = 'registration' and intern.kan_bruke_tilgangsnokler(new.user_id) then
    update intern.nokkelregistreringer r
    set utfordring_id = new.id
    from auth.users u
    where r.bruker_id = new.user_id
      and u.id = r.bruker_id
      and r.epost = lower(u.email)
      and r.utfordring_id is null
      and r.utloper_kl > now()
    returning true into bundet;
  end if;
  if bundet is null then
    raise exception 'En ny tilgangsnøkkel krever en fersk innlogging i Nanomol.' using errcode = '42501';
  end if;
  return new;
end;
$$;

revoke all on function intern.vokt_nokkelutfordring() from public, anon, authenticated, service_role;

create trigger nanomol_ny_utfordring
before insert on auth.webauthn_challenges
for each row execute function intern.vokt_nokkelutfordring();

-- 2. Selve nøkkelen: lagres bare når kontoen kan bruke tilgangsnøkler, og
--    åpningen for den adressen den har nå har gitt en utfordring som Auth
--    nettopp har brukt opp (Auth sletter utfordringen før den lagrer
--    nøkkelen). En annen eller eldre utfordring gir ingenting. Åpningen
--    brukes opp, og økten den ble gitt i, følger med til loggen. Låsen på
--    kontoen venter på en adresseendring som er i gang; den fjerner åpningen.
create function intern.vokt_ny_tilgangsnokkel()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  adresse text;
  apning record;
begin
  select lower(u.email) into adresse from auth.users u where u.id = new.user_id for key share;
  delete from intern.nokkelregistreringer r
  where r.bruker_id = new.user_id
    and r.epost = adresse
    and r.utfordring_id is not null
    and r.apnet_kl > now() - (select f.fersk from intern.nokkelregistrering_frister() f)
    and not exists (select 1 from auth.webauthn_challenges c where c.id = r.utfordring_id)
  returning r.okt_id into apning;
  if not found or not intern.kan_bruke_tilgangsnokler(new.user_id) then
    raise exception 'En ny tilgangsnøkkel krever en fersk innlogging i Nanomol.' using errcode = '42501';
  end if;
  perform set_config('nanomol.nokkelokt', coalesce(apning.okt_id::text, ''), true);
  return new;
end;
$$;

revoke all on function intern.vokt_ny_tilgangsnokkel() from public, anon, authenticated, service_role;

create trigger nanomol_ny_nokkel
before insert on auth.webauthn_credentials
for each row execute function intern.vokt_ny_tilgangsnokkel();

-- 3. Loggen: ny og fjernet nøkkel, med navnet og typen enheten oppgir (AAGUID),
--    aldri selve nøkkelen. Navnebytte og bruk føres ikke.
create function intern.loggfor_tilgangsnokkel()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  ny boolean := tg_op = 'INSERT';
  bruker uuid := case when ny then new.user_id else old.user_id end;
  okt text := case when ny then nullif(current_setting('nanomol.nokkelokt', true), '') end;
  beskrivelse jsonb := case
    when ny then jsonb_build_object('id', new.id, 'navn', new.friendly_name, 'aaguid', new.aaguid)
    else jsonb_build_object('id', old.id, 'navn', old.friendly_name, 'aaguid', old.aaguid)
  end
  -- Ved en ny nøkkel også økten som bestod ferskhetskravet (vakten over).
  || case when okt is not null then jsonb_build_object('okt', okt) else '{}'::jsonb end;
begin
  insert into public.tilgangslogg (aktor, handling, bruker_id, grunn, foer, etter)
  values (
    -- Brukeren selv legger til nøkkelen (åpningen krever det). En nøkkel som
    -- fjernes gjennom Auth-API-et, har ingen aktør i databasen: brukeren
    -- selv eller en med den hemmelige nøkkelen.
    case when ny then bruker else intern.tilgangsaktor() end,
    'tilgangsnokkel.' || lower(tg_op),
    bruker,
    coalesce(intern.tilgangsgrunn(), case when ny then 'Ny tilgangsnøkkel' else 'Fjernet gjennom Supabase Auth' end),
    case when not ny then beskrivelse end,
    case when ny then beskrivelse end
  );
  return null;
end;
$$;

revoke all on function intern.loggfor_tilgangsnokkel() from public, anon, authenticated, service_role;

create trigger nanomol_nokkellogg
after insert or delete on auth.webauthn_credentials
for each row execute function intern.loggfor_tilgangsnokkel();

-- 4. Ny e-postadresse: alle nøklene og åpningene til kontoen fjernes, som
--    kodene og øktene (`intern.skriv_epost`, nødprosedyren). Nøkler som ble
--    lagt til med den gamle postkassen, skal ikke overleve at den byttes ut,
--    også når postkassen eller kontoen er kompromittert.
create function intern.fjern_tilgangsnokler_ved_ny_adresse()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  grunn text := intern.tilgangsgrunn();
begin
  delete from intern.nokkelregistreringer r where r.bruker_id = new.id;
  -- Grunnen i loggen for nøklene, og bare for dem.
  perform set_config('ousfar.tilgangsgrunn', coalesce(grunn, 'Ny e-postadresse'), true);
  delete from auth.webauthn_credentials c where c.user_id = new.id;
  perform set_config('ousfar.tilgangsgrunn', coalesce(grunn, ''), true);
  return null;
end;
$$;

revoke all on function intern.fjern_tilgangsnokler_ved_ny_adresse() from public, anon, authenticated, service_role;

create trigger nanomol_ny_adresse_nokler
after update of email on auth.users
for each row
when (lower(old.email) is distinct from lower(new.email))
execute function intern.fjern_tilgangsnokler_ved_ny_adresse();

-- --- Kroken før hvert tilgangstoken -------------------------------------------------

-- Som før (20261206063000_innlogging_med_kode.sql), med tilgangsnøkkel
-- (`passkey`) som en innloggingsmåte for dem som kan bruke den. En økt
-- startet med en nøkkel (`amr`) fornyes bare så lenge kontoen fortsatt kan
-- bruke tilgangsnøkler: står piloten av, eller er kontoen ikke lenger
-- systemarkitekt, får den ikke noe nytt token.
create or replace function public.tilgangstoken_hook(event jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  bruker uuid := nullif(event ->> 'user_id', '')::uuid;
  metode text := event ->> 'authentication_method';
  adresse text := lower(nullif(event -> 'claims' ->> 'email', ''));
  amr jsonb := case when jsonb_typeof(event -> 'claims' -> 'amr') = 'array' then event -> 'claims' -> 'amr' else '[]'::jsonb end;
  gjeldende text;
  med_passord boolean;
  med_nokkel boolean;
begin
  -- Nanomol logger inn med passord, med en engangskode (`verifyOtp`, som gir
  -- `otp`), med en tilgangsnøkkel (`passkey`) og ved fornyelse. Alle andre
  -- veier Auth har, blant dem lenker og PKCE-innløsning av en kode senere
  -- (`magiclink`, `recovery`, `invite` og `email_change`), gir ikke noe token.
  if metode is null or metode not in ('password', 'otp', 'passkey', 'token_refresh') then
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

  -- Tilgangsnøkkel bare for dem piloten gjelder, og bare mens den står på:
  -- ved innloggingen og ved hver fornyelse av en økt som ble startet med en.
  med_nokkel := metode = 'passkey' or exists (select 1 from jsonb_array_elements(amr) a where a ->> 'method' = 'passkey');
  if med_nokkel and not intern.kan_bruke_tilgangsnokler(bruker) then
    return jsonb_build_object('error', jsonb_build_object(
      'http_code', 403,
      'message', 'Innlogging med tilgangsnøkkel er ikke slått på for kontoen din. Logg inn med en engangskode på e-post.'
    ));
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

  med_passord := metode = 'password' or exists (select 1 from jsonb_array_elements(amr) a where a ->> 'method' = 'password');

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
    grant execute on function public.tilgangstoken_hook(jsonb) to supabase_auth_admin;
  end if;
end $$;
