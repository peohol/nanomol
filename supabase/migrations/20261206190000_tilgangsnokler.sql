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
--  * En ny nøkkel krever en fersk innlogging (`intern.fersk_innlogging`:
--    engangskode eller nøkkel de siste ti minuttene, en økt som fortsatt
--    finnes, adressen kontoen har nå og en postkasse bekreftet med en kode).
--    Appen åpner registreringen (`public.apne_nokkelregistrering`), og den
--    ferske økten godkjenner nøyaktig den nøkkelen enheten lagde
--    (`public.godkjenn_tilgangsnokkel`) før Auth lagrer den. Vaktene på
--    `auth.webauthn_challenges` og `auth.webauthn_credentials` avviser en
--    registrering uten åpning og godkjenning, også direkte mot Auth-API-et.
--    Auth gjør selve WebAuthn-kontrollen som før.
--  * Ny og fjernet nøkkel føres i tilgangsloggen. En fjernet nøkkel avslutter
--    kontoens andre innlogginger med tilgangsnøkkel.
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

-- --- Fersk innlogging, åpningen og godkjenningen ------------------------------------

-- Hvor fersk innloggingen må være, og hvor lenge åpningen og godkjenningen
-- står (appen bruker dem med en gang). Det samme som i
-- supabase/functions/_delt/tilgangsnokkel.ts (src/__tests__/tilgangsnokler.test.ts).
create function intern.nokkelregistrering_frister()
returns table (fersk interval, apen interval)
language sql
immutable
set search_path = ''
as $$ select interval '10 minutes', interval '1 minute' $$;

revoke all on function intern.nokkelregistrering_frister() from public, anon, authenticated, service_role;

-- Om økten i tokenet (`session_id`) fortsatt finnes for kontoen og ikke er
-- utløpt: ikke logget ut, ikke avsluttet av en adresseendring eller en
-- fjernet nøkkel. Et utstedt token gjelder ellers til det går ut.
create function intern.okt_gjelder(bruker uuid, krav jsonb)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select okt_gjelder.bruker is not null
    and coalesce((krav ->> 'session_id') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$', false)
    and exists (
      select 1 from auth.sessions s
      where s.id = (krav ->> 'session_id')::uuid
        and s.user_id = okt_gjelder.bruker
        and (s.not_after is null or s.not_after > now())
    )
$$;

revoke all on function intern.okt_gjelder(uuid, jsonb) from public, anon, authenticated, service_role;

-- Om tokenet i kallet kommer fra en fersk innlogging på kontoen slik den er
-- nå: en innlogging med engangskode (`otp`) eller tilgangsnøkkel (`passkey`)
-- de siste ti minuttene (`amr`), en økt som fortsatt finnes og ikke er
-- utløpt, adressen i tokenet er kontoens adresse nå, og postkassen er
-- bekreftet med en kode. En gammel økt som bare er fornyet, en passordøkt, en
-- avsluttet økt eller et token fra før en adresseendring holder ikke.
create function intern.fersk_innlogging(bruker uuid, krav jsonb)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select fersk_innlogging.bruker is not null
    and intern.epost_bekreftet(fersk_innlogging.bruker)
    and exists (
      select 1 from auth.users u
      where u.id = fersk_innlogging.bruker
        and lower(u.email) = lower(krav ->> 'email')
    )
    and intern.okt_gjelder(fersk_innlogging.bruker, krav)
    and exists (
      select 1
      from jsonb_array_elements(
        case when jsonb_typeof(krav -> 'amr') = 'array' then krav -> 'amr' else '[]'::jsonb end
      ) a
      where a ->> 'method' in ('otp', 'passkey')
        and jsonb_typeof(a -> 'timestamp') = 'number'
        and to_timestamp((a ->> 'timestamp')::double precision)
          >= now() - (select f.fersk from intern.nokkelregistrering_frister() f)
    )
$$;

revoke all on function intern.fersk_innlogging(uuid, jsonb) from public, anon, authenticated, service_role;

-- Åpningen: én per konto, i ett minutt, for adressen kontoen har. Den slipper
-- Auths registreringsutfordring gjennom (vakt 1), så enheten først spør etter
-- fingeren eller PIN-koden når innloggingen er fersk. Den gir ingen nøkkel
-- alene: det krever godkjenningen under.
create table intern.nokkelregistreringer (
  bruker_id uuid primary key references auth.users (id) on delete cascade,
  epost text not null,
  apnet_kl timestamptz not null default now(),
  utloper_kl timestamptz not null
);

comment on table intern.nokkelregistreringer is
  'Åpne registreringer av en ny tilgangsnøkkel etter en fersk innlogging (#736). Ingen nøkler eller koder lagres her.';

revoke all on intern.nokkelregistreringer from public, anon, authenticated, service_role;

-- Godkjenningen: den ferske økten godkjenner nøyaktig den nøkkelen (ID-en)
-- enheten nettopp lagde, for den utfordringen Auth ga. Nøkkelen lagres bare
-- med en slik godkjenning (vakt 2). En annen økt på kontoen kan ikke godkjenne
-- noe uten selv å være fersk, og kjenner ikke ID-en.
create table intern.nokkelgodkjenninger (
  bruker_id uuid primary key references auth.users (id) on delete cascade,
  epost text not null,
  okt_id uuid not null,
  utfordring_id uuid not null,
  nokkel_id bytea not null,
  godkjent_kl timestamptz not null default now(),
  utloper_kl timestamptz not null
);

comment on table intern.nokkelgodkjenninger is
  'Nøkkelen (bare ID-en) en fersk økt har godkjent for registrering (#736). Ingen hemmeligheter lagres her.';

revoke all on intern.nokkelgodkjenninger from public, anon, authenticated, service_role;

-- Åpner registreringen av en ny tilgangsnøkkel for den innloggede. Svarer
-- 42501 når kontoen ikke kan bruke nøkler, og 28000 når innloggingen ikke er
-- fersk; da ber appen om en ny kode.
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
  adresse text;
  utloper timestamptz;
begin
  perform intern.krev_aktivt_medlemskap();
  if bruker is null or not intern.kan_bruke_tilgangsnokler(bruker) then
    raise exception 'Tilgangsnøkler er ikke slått på for kontoen din.' using errcode = '42501';
  end if;
  select lower(u.email) into adresse from auth.users u where u.id = bruker for key share;
  if not intern.fersk_innlogging(bruker, krav) then
    raise exception 'Bekreft at det er deg med en ny engangskode.' using errcode = '28000';
  end if;

  utloper := now() + (select f.apen from intern.nokkelregistrering_frister() f);
  insert into intern.nokkelregistreringer as r (bruker_id, epost, utloper_kl)
  values (bruker, adresse, utloper)
  on conflict (bruker_id) do update
    set epost = excluded.epost, apnet_kl = now(), utloper_kl = excluded.utloper_kl;
  return utloper;
end;
$$;

revoke all on function public.apne_nokkelregistrering() from public, anon, authenticated, service_role;
grant execute on function public.apne_nokkelregistrering() to authenticated;

comment on function public.apne_nokkelregistrering() is
  '#736: åpner registreringen av en ny tilgangsnøkkel for den innloggede i ett minutt, etter en fersk innlogging.';

-- Godkjenner nøkkelen enheten nettopp lagde (`nokkel`: ID-en, base64url, slik
-- nettleseren gir den), for registreringsutfordringen Auth ga (`utfordring`).
-- Kalles av appen rett før svaret sendes til Auth (`src/auth/nokkelgodkjenning.ts`).
-- Samme krav som åpningen, og utfordringen må være kontoens, gjelde en ny
-- nøkkel og ikke være utløpt.
create function public.godkjenn_tilgangsnokkel(utfordring uuid, nokkel text)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  bruker uuid := (select auth.uid());
  krav jsonb := nullif(current_setting('request.jwt.claims', true), '')::jsonb;
  adresse text;
  id bytea;
begin
  perform intern.krev_aktivt_medlemskap();
  if bruker is null or not intern.kan_bruke_tilgangsnokler(bruker) then
    raise exception 'Tilgangsnøkler er ikke slått på for kontoen din.' using errcode = '42501';
  end if;
  select lower(u.email) into adresse from auth.users u where u.id = bruker for key share;
  if not intern.fersk_innlogging(bruker, krav) then
    raise exception 'Bekreft at det er deg med en ny engangskode.' using errcode = '28000';
  end if;
  if not exists (
    select 1 from auth.webauthn_challenges c
    where c.id = godkjenn_tilgangsnokkel.utfordring
      and c.user_id = bruker
      and c.challenge_type = 'registration'
      and c.expires_at > now()
  ) then
    raise exception 'Utfordringen gjelder ikke lenger. Prøv igjen.' using errcode = '42501';
  end if;
  if nokkel is null or length(nokkel) not between 16 and 1366 or nokkel !~ '^[A-Za-z0-9_-]+$' then
    raise exception 'Ugyldig nøkkel.' using errcode = '22023';
  end if;
  id := decode(
    rpad(translate(nokkel, '-_', '+/'), (length(nokkel) + 3) / 4 * 4, '='),
    'base64'
  );

  insert into intern.nokkelgodkjenninger as g (bruker_id, epost, okt_id, utfordring_id, nokkel_id, utloper_kl)
  values (
    bruker, adresse, (krav ->> 'session_id')::uuid, godkjenn_tilgangsnokkel.utfordring, id,
    now() + (select f.apen from intern.nokkelregistrering_frister() f)
  )
  on conflict (bruker_id) do update
    set epost = excluded.epost, okt_id = excluded.okt_id, utfordring_id = excluded.utfordring_id,
        nokkel_id = excluded.nokkel_id, godkjent_kl = now(), utloper_kl = excluded.utloper_kl;
end;
$$;

revoke all on function public.godkjenn_tilgangsnokkel(uuid, text) from public, anon, authenticated, service_role;
grant execute on function public.godkjenn_tilgangsnokkel(uuid, text) to authenticated;

comment on function public.godkjenn_tilgangsnokkel(uuid, text) is
  '#736: den ferske økten godkjenner nøkkelen enheten nettopp lagde, før Auth lagrer den.';

-- --- Vaktene på Auths egne tabeller -------------------------------------------------

-- 1. Utfordringen til en ny nøkkel: Auth lager den før nettleseren spør etter
--    nøkkelen. Uten en åpen åpning stopper det her, før brukeren blir bedt om
--    fingeren eller PIN-koden. Innloggingens utfordring slipper alltid; den
--    gir ingenting alene. Nye kontoer med nøkkel (`signup`) finnes ikke.
create function intern.vokt_nokkelutfordring()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.challenge_type = 'authentication' then
    return new;
  end if;
  if new.challenge_type is distinct from 'registration'
    or not intern.kan_bruke_tilgangsnokler(new.user_id)
    or not exists (
      select 1 from intern.nokkelregistreringer r
      join auth.users u on u.id = r.bruker_id
      where r.bruker_id = new.user_id
        and r.epost = lower(u.email)
        and r.utloper_kl > now()
    )
  then
    raise exception 'En ny tilgangsnøkkel krever en fersk innlogging i Nanomol.' using errcode = '42501';
  end if;
  return new;
end;
$$;

revoke all on function intern.vokt_nokkelutfordring() from public, anon, authenticated, service_role;

create trigger nanomol_ny_utfordring
before insert on auth.webauthn_challenges
for each row execute function intern.vokt_nokkelutfordring();

-- 2. Selve nøkkelen: lagres bare når kontoen kan bruke tilgangsnøkler og en
--    fersk økt som fortsatt finnes, har godkjent nettopp denne nøkkelen (ID-en)
--    for den adressen kontoen har nå, og Auth har brukt opp utfordringen den
--    gjaldt (Auth sletter utfordringen før den lagrer nøkkelen). Godkjenningen
--    og åpningen brukes opp, og økten følger med til loggen. Låsen på kontoen
--    venter på en adresseendring som er i gang; den fjerner godkjenningen.
create function intern.vokt_ny_tilgangsnokkel()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  adresse text;
  okt uuid;
begin
  select lower(u.email) into adresse from auth.users u where u.id = new.user_id for key share;
  delete from intern.nokkelgodkjenninger g
  where g.bruker_id = new.user_id
    and g.epost = adresse
    and g.nokkel_id = new.credential_id
    and g.utloper_kl > now()
    and not exists (select 1 from auth.webauthn_challenges c where c.id = g.utfordring_id)
    and exists (
      select 1 from auth.sessions s
      where s.id = g.okt_id and s.user_id = new.user_id and (s.not_after is null or s.not_after > now())
    )
  returning g.okt_id into okt;
  if okt is null or not intern.kan_bruke_tilgangsnokler(new.user_id) then
    raise exception 'En ny tilgangsnøkkel krever en fersk innlogging i Nanomol.' using errcode = '42501';
  end if;
  delete from intern.nokkelregistreringer r where r.bruker_id = new.user_id;
  perform set_config('nanomol.nokkelokt', okt::text, true);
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
  delete from intern.nokkelgodkjenninger g where g.bruker_id = new.id;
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

-- 5. En fjernet nøkkel: innloggingene som ble gjort med en tilgangsnøkkel på
--    kontoen, avsluttes (øktene slettes, så de ikke kan fornyes). Auth knytter
--    ikke en økt til nøkkelen den ble startet med, så alle kontoens
--    nøkkeløkter avsluttes, unntatt økten som fjerner nøkkelen gjennom appen
--    (`nanomol.behold_okt`, `public.fjern_tilgangsnokkel`). Engangskoden og
--    passordøktene står. Et tilgangstoken som alt er utstedt, gjelder til det
--    går ut (høyst en time).
-- Sletter kontoens økter som er startet med en tilgangsnøkkel, unntatt `behold`.
create function intern.slett_nokkeloekter(bruker uuid, behold uuid)
returns void
language sql
volatile
security definer
set search_path = ''
as $$
  delete from auth.sessions s
  where s.user_id = slett_nokkeloekter.bruker
    and (slett_nokkeloekter.behold is null or s.id <> slett_nokkeloekter.behold)
    and exists (
      select 1 from auth.mfa_amr_claims c
      where c.session_id = s.id and c.authentication_method = 'passkey'
    )
$$;

revoke all on function intern.slett_nokkeloekter(uuid, uuid) from public, anon, authenticated, service_role;

create function intern.avslutt_nokkeloekter()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform intern.slett_nokkeloekter(old.user_id, nullif(current_setting('nanomol.behold_okt', true), '')::uuid);
  return null;
end;
$$;

revoke all on function intern.avslutt_nokkeloekter() from public, anon, authenticated, service_role;

create trigger nanomol_fjernet_nokkel
after delete on auth.webauthn_credentials
for each row execute function intern.avslutt_nokkeloekter();

-- Brukeren fjerner en av sine egne nøkler fra appen. Økten som gjør det, må
-- fortsatt gjelde (ikke logget ut eller avsluttet; et token fra en avsluttet
-- økt gjelder ellers til det går ut), men trenger ikke være fersk, og
-- piloten trenger ikke stå på. Økten står; de andre nøkkeløktene avsluttes
-- (vakt 5). Fjernes nøkkelen direkte gjennom Auth, avsluttes alle.
create function public.fjern_tilgangsnokkel(nokkel uuid)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  bruker uuid := (select auth.uid());
  krav jsonb := nullif(current_setting('request.jwt.claims', true), '')::jsonb;
begin
  perform intern.krev_aktivt_medlemskap();
  if not intern.okt_gjelder(bruker, krav) then
    raise exception 'Innloggingen gjelder ikke lenger. Logg inn på nytt.' using errcode = '28000';
  end if;
  perform set_config('nanomol.behold_okt', krav ->> 'session_id', true);
  perform set_config('ousfar.tilgangsgrunn', 'Fjernet av brukeren', true);
  delete from auth.webauthn_credentials c where c.id = fjern_tilgangsnokkel.nokkel and c.user_id = bruker;
  if not found then
    raise exception 'Fant ikke nøkkelen.' using errcode = 'P0002';
  end if;
  perform set_config('nanomol.behold_okt', '', true);
  perform set_config('ousfar.tilgangsgrunn', '', true);
end;
$$;

revoke all on function public.fjern_tilgangsnokkel(uuid) from public, anon, authenticated, service_role;
grant execute on function public.fjern_tilgangsnokkel(uuid) to authenticated;

comment on function public.fjern_tilgangsnokkel(uuid) is
  '#736: fjerner en av den innloggedes tilgangsnøkler og avslutter de andre innloggingene som ble gjort med tilgangsnøkkel.';

-- For en kompromittert eller mistet konto (drift, aldri fra appen): fjerner
-- alle kontoens nøkler og avslutter alle nøkkeløktene, med grunnen i loggen.
-- Nøklene kommer ikke tilbake når piloten slås på igjen; eieren legger til
-- nye etter en fersk innlogging med kode.
create function intern.fjern_tilgangsnokler(bruker uuid, grunn text)
returns integer
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  antall integer;
begin
  if nullif(btrim(grunn), '') is null then
    raise exception 'Oppgi en grunn.' using errcode = '22023';
  end if;
  perform set_config('ousfar.tilgangsgrunn', grunn, true);
  perform set_config('nanomol.behold_okt', '', true);
  delete from intern.nokkelgodkjenninger g where g.bruker_id = fjern_tilgangsnokler.bruker;
  delete from intern.nokkelregistreringer r where r.bruker_id = fjern_tilgangsnokler.bruker;
  delete from auth.webauthn_credentials c where c.user_id = fjern_tilgangsnokler.bruker;
  get diagnostics antall = row_count;
  -- Alle nøkkeløktene, også når ingen nøkler er igjen (eieren kan ha fjernet
  -- den siste selv, og økten som gjorde det, står ellers).
  perform intern.slett_nokkeloekter(fjern_tilgangsnokler.bruker, null);
  perform set_config('ousfar.tilgangsgrunn', '', true);
  return antall;
end;
$$;

revoke all on function intern.fjern_tilgangsnokler(uuid, text) from public, anon, authenticated, service_role;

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
