-- Personal: kalenderabonnementet (#993, docs/personal-kalenderabonnement.md).
--
-- En medarbeider kan få egne vakter, egne statuser og felles aktiviteter som
-- gjelder hen, inn i Outlook, Google Kalender og Apple Kalender, gjennom en
-- personlig, hemmelig lenke kalenderappen henter uten innlogging.
--
-- 1. Funksjonen `personal-kalenderabonnement` føres inn i katalogen uten noen
--    godkjenning. Databasen nekter den da `utprøving` og `på` i alle
--    fagmiljøer som ikke er testmiljøer, også OUS Klinisk farmakologi, til
--    Peder har godkjent den der (docs/personal.md §3.4). Sandkasse settes på
--    `utprøving` i `*_personal_kalenderabonnement_utproving.sql`.
-- 2. `personal.kalenderabonnementer`: ett abonnement per bruker og fagmiljø,
--    bundet til medlemskapet det ble laget i. Bare SHA-256 av den hemmelige
--    nøkkelen lagres; nøkkelen selv vises brukeren én gang og finnes ikke i
--    databasen. Et avsluttet medlemskap sletter abonnementet, så et senere
--    medlemskap aldri gjør en gammel lenke gyldig igjen.
-- 3. Nettleserens tre funksjoner (`personal_kalenderabonnement`,
--    `personal_lagre_kalenderabonnement`, `personal_avslutt_kalenderabonnement`),
--    bak den samme porten som resten av kalenderen.
-- 4. `public.personal_kalenderabonnement_hent(nokkel_hash)`, bare for
--    tjenesterollen (serverendepunktet `api/kalender/[fil].js`): slår opp
--    abonnementet, kontrollerer medlemskapet og bremser for mange hentinger,
--    og leser så innholdet SOM medarbeideren, gjennom kalenderens egne
--    funksjoner (`personal_forlop`, `personal_aktiviteter`) og porten deres.
--    Tilgangen kontrolleres dermed ved hver henting, med de samme reglene som i
--    appen, og ingen regel for perioder eller målgrupper skrives på nytt her.
--    Svaret har bare egne registreringer (uten merknad og fritak), egne
--    forløp, og aktiviteter som gjelder medarbeideren (uten beskrivelse).
--
-- Tilbakeføring: slå av funksjonen i fagmiljøet (Administrasjon → Funksjoner);
-- alle lenker svarer da «finnes ikke». Helt: en ny migrasjon som sletter
-- tabellen, funksjonene og raden i katalogen.

-- --- 1. Funksjonen i katalogen --------------------------------------------------

do $$
begin
  perform set_config('ousfar.tilgangsgrunn', '#993: kalenderabonnement fra personalkalenderen føres inn i katalogen, uten godkjenning for noe fagmiljø', true);
  insert into public.funksjoner (nokkel, navn, beskrivelse) values (
    'personal-kalenderabonnement',
    'Kalenderabonnement fra personalkalenderen',
    'Personlig abonnement (ICS) på egne vakter, statuser og felles aktiviteter i Outlook, Google Kalender og Apple Kalender (Nanomol Personal). Krever også funksjonen personal. Kan bare prøves ut i testmiljøer til den er godkjent for et fagmiljø (docs/personal-kalenderabonnement.md).'
  );
end;
$$;

-- --- 2. Abonnementene ---------------------------------------------------------------

create table personal.kalenderabonnementer (
  id uuid primary key default gen_random_uuid(),
  fagmiljo_id uuid not null references public.fagmiljoer (id),
  bruker_id uuid not null references public.profiles (id) on delete cascade,
  -- Medlemskapet abonnementet ble laget i. Lenken gjelder bare mens det er aktivt.
  medlemskap_id uuid not null references public.medlemskap (id) on delete cascade,
  -- SHA-256 av den hemmelige nøkkelen i lenken. Nøkkelen selv lagres ikke.
  nokkel_hash bytea not null,
  valg jsonb not null,
  opprettet timestamptz not null default now(),
  endret timestamptz not null default now(),
  lenke_laget timestamptz not null default now(),
  sist_hentet timestamptz,
  -- Bremsen: hentingene siden `hentinger_fra`.
  hentinger_fra timestamptz,
  hentinger integer not null default 0,
  constraint kalenderabonnementer_en_per_fagmiljo unique (fagmiljo_id, bruker_id),
  constraint kalenderabonnementer_nokkel unique (nokkel_hash),
  constraint kalenderabonnementer_hash check (octet_length(nokkel_hash) = 32)
);

comment on table personal.kalenderabonnementer is
  'Kalenderabonnementene (#993): ett per bruker og fagmiljø, bundet til medlemskapet, med bare SHA-256 av den hemmelige nøkkelen (docs/personal-kalenderabonnement.md).';

alter table personal.kalenderabonnementer enable row level security;
revoke all on table personal.kalenderabonnementer from public, anon, authenticated, service_role;

create index kalenderabonnementer_medlemskap_idx on personal.kalenderabonnementer (medlemskap_id);
create index kalenderabonnementer_bruker_idx on personal.kalenderabonnementer (bruker_id);

-- Et avsluttet medlemskap avslutter abonnementet med en gang (slettes): et
-- senere medlemskap gjør aldri en gammel lenke gyldig igjen. Et slettet
-- medlemskap tar det med seg (fremmednøkkelen).
create function personal.medlemskap_avslutter_kalenderabonnement()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  delete from personal.kalenderabonnementer a where a.medlemskap_id = new.id;
  return null;
end;
$$;
revoke all on function personal.medlemskap_avslutter_kalenderabonnement() from public, anon, authenticated, service_role;

create trigger medlemskap_kalenderabonnement
after update of status on public.medlemskap
for each row when (old.status = 'aktiv' and new.status <> 'aktiv')
execute function personal.medlemskap_avslutter_kalenderabonnement();

-- Feil i valgene, med teksten brukeren ser, eller null. Som
-- `abonnementsvalgfeil` i `_delt/personal/kalenderabonnement.ts`.
create function personal.abonnementsvalg_feil(valg jsonb)
returns text
language sql
immutable
set search_path = ''
as $$
  select case
    when valg is null or jsonb_typeof(valg) <> 'object' then 'Ukjente valg for abonnementet.'
    when exists (select 1 from jsonb_object_keys(valg) k where k not in ('vakter', 'statuser', 'aktiviteter', 'statusvalg')) then 'Ukjente valg for abonnementet.'
    when jsonb_typeof(valg -> 'vakter') is distinct from 'boolean'
      or jsonb_typeof(valg -> 'statuser') is distinct from 'boolean'
      or jsonb_typeof(valg -> 'aktiviteter') is distinct from 'boolean'
      or jsonb_typeof(valg -> 'statusvalg') is distinct from 'object' then 'Ukjente valg for abonnementet.'
    when (select count(*) from jsonb_object_keys(valg -> 'statusvalg')) > 100 then 'Ukjente valg for abonnementet.'
    when exists (
      select 1 from jsonb_each(valg -> 'statusvalg') s
      where not (s.key ~ '^[a-z0-9]+(-[a-z0-9]+)*$' and char_length(s.key) <= 40) or jsonb_typeof(s.value) <> 'boolean'
    ) then 'Ukjente valg for abonnementet.'
    when not ((valg ->> 'vakter')::boolean or (valg ->> 'statuser')::boolean or (valg ->> 'aktiviteter')::boolean) then 'Velg minst én ting å abonnere på.'
  end
$$;
revoke all on function personal.abonnementsvalg_feil(jsonb) from public, anon, authenticated, service_role;

-- En ny hemmelig nøkkel: 64 heksadesimale tegn fra to tilfeldige UUID-er
-- (`gen_random_uuid`, kryptografisk sikker; 244 tilfeldige bit).
create function personal.ny_kalendernokkel()
returns text
language sql
volatile
set search_path = ''
as $$
  select replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '')
$$;
revoke all on function personal.ny_kalendernokkel() from public, anon, authenticated, service_role;

create function personal.kalendernokkel_hash(nokkel text)
returns bytea
language sql
immutable
set search_path = ''
as $$
  select sha256(convert_to(nokkel, 'UTF8'))
$$;
revoke all on function personal.kalendernokkel_hash(text) from public, anon, authenticated, service_role;

-- Abonnementet slik nettleseren ser det: valgene og tidspunktene, aldri nøkkelen eller hashen.
create function personal.kalenderabonnement_json(a personal.kalenderabonnementer)
returns jsonb
language sql
stable
set search_path = ''
as $$
  select jsonb_build_object(
    'valg', a.valg,
    'opprettet', a.opprettet,
    'endret', a.endret,
    'lenkeLaget', a.lenke_laget,
    'sistHentet', a.sist_hentet
  )
$$;
revoke all on function personal.kalenderabonnement_json(personal.kalenderabonnementer) from public, anon, authenticated, service_role;

-- Den innloggedes abonnement i fagmiljøet, når det fortsatt gjelder medlemskapet hen har nå.
create function personal.mitt_kalenderabonnement(fagmiljo uuid, bruker uuid)
returns personal.kalenderabonnementer
language sql
stable
security definer
set search_path = ''
as $$
  select a.* from personal.kalenderabonnementer a
  join public.medlemskap m on m.id = a.medlemskap_id and m.status = 'aktiv'
  where a.fagmiljo_id = mitt_kalenderabonnement.fagmiljo and a.bruker_id = mitt_kalenderabonnement.bruker
$$;
revoke all on function personal.mitt_kalenderabonnement(uuid, uuid) from public, anon, authenticated, service_role;

-- --- 3. Nettleserens funksjoner ---------------------------------------------------

-- Abonnementet i fagmiljøet (eller null), og om den innloggede er medarbeider
-- i kalenderen (bare en medarbeider har noe å abonnere på).
create function public.personal_kalenderabonnement(fagmiljo uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  bruker constant uuid := (select auth.uid());
  a personal.kalenderabonnementer;
begin
  perform personal.krev_tilgang(personal_kalenderabonnement.fagmiljo, 'view');
  perform intern.krev_funksjon('personal-kalenderabonnement', personal_kalenderabonnement.fagmiljo);
  a := personal.mitt_kalenderabonnement(personal_kalenderabonnement.fagmiljo, bruker);
  return jsonb_build_object(
    'medarbeider', personal.meg(personal_kalenderabonnement.fagmiljo, bruker) is not null,
    'abonnement', case when a.id is not null then personal.kalenderabonnement_json(a) end
  );
end;
$$;
revoke all on function public.personal_kalenderabonnement(uuid) from public, anon, authenticated, service_role;
grant execute on function public.personal_kalenderabonnement(uuid) to authenticated;

-- Lager abonnementet eller lagrer nye valg. En ny lenke (`ny_lenke`, og alltid
-- for et nytt abonnement) erstatter den gamle med en gang; den nye nøkkelen
-- står i svaret (`nokkel`) denne ene gangen. `forventet` er `endret` slik
-- nettleseren leste abonnementet (`null`: den så ikke noe abonnement); er det
-- endret, laget eller avsluttet siden (for eksempel i et annet vindu), avvises
-- lagringen (`PT409`), så en eldre kopi av valgene aldri overskriver nyere.
create function public.personal_lagre_kalenderabonnement(fagmiljo uuid, valg jsonb, ny_lenke boolean, forventet timestamptz)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  bruker constant uuid := (select auth.uid());
  feil text;
  medlem uuid;
  a personal.kalenderabonnementer;
  nokkel text;
begin
  perform personal.krev_skrivetilgang(personal_lagre_kalenderabonnement.fagmiljo, 'view');
  perform intern.krev_funksjon('personal-kalenderabonnement', personal_lagre_kalenderabonnement.fagmiljo);
  if personal.meg(personal_lagre_kalenderabonnement.fagmiljo, bruker) is null then
    raise exception 'Du er ikke medarbeider i kalenderen, så det er ingenting å abonnere på.' using errcode = '22023';
  end if;
  feil := personal.abonnementsvalg_feil(personal_lagre_kalenderabonnement.valg);
  if feil is not null then
    raise exception '%', feil using errcode = '22023';
  end if;
  select m.id into medlem from public.medlemskap m
  where m.bruker_id = bruker and m.fagmiljo_id = personal_lagre_kalenderabonnement.fagmiljo and m.status = 'aktiv';
  -- Et abonnement fra et tidligere medlemskap gjelder ikke (utløseren sletter det; dette er for sikkerhets skyld).
  delete from personal.kalenderabonnementer x
  where x.fagmiljo_id = personal_lagre_kalenderabonnement.fagmiljo and x.bruker_id = bruker and x.medlemskap_id is distinct from medlem;
  select * into a from personal.kalenderabonnementer x
  where x.fagmiljo_id = personal_lagre_kalenderabonnement.fagmiljo and x.bruker_id = bruker
  for update;
  if a.endret is distinct from personal_lagre_kalenderabonnement.forventet then
    raise exception 'Abonnementet er endret i et annet vindu siden det ble hentet. Valgene er hentet på nytt; se over dem og lagre igjen.' using errcode = 'PT409';
  end if;
  if a.id is null or personal_lagre_kalenderabonnement.ny_lenke then
    nokkel := personal.ny_kalendernokkel();
  end if;
  if a.id is null then
    insert into personal.kalenderabonnementer (fagmiljo_id, bruker_id, medlemskap_id, nokkel_hash, valg)
    values (personal_lagre_kalenderabonnement.fagmiljo, bruker, medlem, personal.kalendernokkel_hash(nokkel), personal_lagre_kalenderabonnement.valg)
    returning * into a;
  else
    update personal.kalenderabonnementer x set
      valg = personal_lagre_kalenderabonnement.valg,
      endret = now(),
      nokkel_hash = coalesce(personal.kalendernokkel_hash(nokkel), x.nokkel_hash),
      lenke_laget = case when nokkel is not null then now() else x.lenke_laget end,
      sist_hentet = case when nokkel is not null then null else x.sist_hentet end,
      hentinger_fra = case when nokkel is not null then null else x.hentinger_fra end,
      hentinger = case when nokkel is not null then 0 else x.hentinger end
    where x.id = a.id
    returning * into a;
  end if;
  return jsonb_build_object('abonnement', personal.kalenderabonnement_json(a))
    || case when nokkel is not null then jsonb_build_object('nokkel', nokkel) else '{}'::jsonb end;
end;
$$;
revoke all on function public.personal_lagre_kalenderabonnement(uuid, jsonb, boolean, timestamptz) from public, anon, authenticated, service_role;
grant execute on function public.personal_lagre_kalenderabonnement(uuid, jsonb, boolean, timestamptz) to authenticated;

-- Avslutter abonnementet: lenken slutter å virke med en gang. Krever bare
-- kalenderen, så et abonnement også kan avsluttes mens funksjonen står av.
create function public.personal_avslutt_kalenderabonnement(fagmiljo uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  antall integer;
begin
  perform personal.krev_skrivetilgang(personal_avslutt_kalenderabonnement.fagmiljo, 'view');
  delete from personal.kalenderabonnementer a
  where a.fagmiljo_id = personal_avslutt_kalenderabonnement.fagmiljo and a.bruker_id = (select auth.uid());
  get diagnostics antall = row_count;
  return jsonb_build_object('avsluttet', antall > 0);
end;
$$;
revoke all on function public.personal_avslutt_kalenderabonnement(uuid) from public, anon, authenticated, service_role;
grant execute on function public.personal_avslutt_kalenderabonnement(uuid) to authenticated;

-- --- 4. Hentingen, bare for serveren ----------------------------------------------

-- Så mange hentinger per abonnement i et vindu på ti minutter før bremsen slår
-- inn. Kalenderappene henter sjelden oftere enn hvert kvarter; dette rommer
-- flere apper og noen forsøk på nytt.
create function personal.kalenderhentinger_per_vindu()
returns integer
language sql
immutable
set search_path = ''
as $$
  select 30
$$;
revoke all on function personal.kalenderhentinger_per_vindu() from public, anon, authenticated, service_role;

-- Innholdet i abonnementet med SHA-256 av nøkkelen (64 heksadesimale tegn),
-- eller null når lenken ikke (lenger) gjelder: ukjent eller erstattet nøkkel,
-- avsluttet abonnement eller medlemskap, funksjonen av, ingen tilgang til
-- kalenderen eller ingen medarbeider. `{"for_mange": true}` når abonnementet
-- er hentet for ofte. Leser som medarbeideren: porten og kalenderens egne
-- funksjoner avgjør hva som er med, som i appen.
create function public.personal_kalenderabonnement_hent(nokkel_hash text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  a personal.kalenderabonnementer;
  meg uuid;
  i_dag date;
  fra date;
  til date;
  oppforinger jsonb := '[]'::jsonb;
  forlop jsonb := '[]'::jsonb;
  endringer jsonb := '{}'::jsonb;
  aktiviteter jsonb := '[]'::jsonb;
begin
  if nokkel_hash is null or nokkel_hash !~ '^[0-9a-f]{64}$' then
    return null;
  end if;
  select * into a from personal.kalenderabonnementer x where x.nokkel_hash = decode(personal_kalenderabonnement_hent.nokkel_hash, 'hex') for update;
  if a.id is null then
    return null;
  end if;
  if not exists (select 1 from public.medlemskap m where m.id = a.medlemskap_id and m.status = 'aktiv') then
    delete from personal.kalenderabonnementer x where x.id = a.id;
    return null;
  end if;

  -- Bremsen, før noe annet leses.
  if a.hentinger_fra is not null and a.hentinger_fra > now() - interval '10 minutes' then
    if a.hentinger >= personal.kalenderhentinger_per_vindu() then
      return jsonb_build_object('for_mange', true);
    end if;
    update personal.kalenderabonnementer x set hentinger = x.hentinger + 1 where x.id = a.id;
  else
    update personal.kalenderabonnementer x set hentinger_fra = now(), hentinger = 1 where x.id = a.id;
  end if;

  -- Fra nå som medarbeideren (bare i denne transaksjonen), så porten og
  -- kalenderens funksjoner svarer som de gjør for hen i appen.
  perform set_config('request.jwt.claims', jsonb_build_object('sub', a.bruker_id, 'role', 'authenticated')::text, true);
  perform set_config('request.jwt.claim.sub', a.bruker_id::text, true);
  begin
    perform personal.krev_tilgang(a.fagmiljo_id, 'view');
    perform intern.krev_funksjon('personal-kalenderabonnement', a.fagmiljo_id);
  exception when sqlstate '42501' or sqlstate 'P0002' then
    return null;
  end;
  meg := personal.meg(a.fagmiljo_id, a.bruker_id);
  if meg is null then
    return null;
  end if;

  -- En måned bakover og tolv fremover (høyst 400 dager, `personal.krev_tidsrom`).
  i_dag := personal.i_dag(a.fagmiljo_id);
  fra := (i_dag - interval '1 month')::date;
  til := (i_dag + interval '12 months')::date - 1;

  if (a.valg ->> 'vakter')::boolean or (a.valg ->> 'statuser')::boolean then
    -- Egne registreringer i den operative kalenderen, der en upublisert vakt
    -- ikke kan stå (`personal.kontroller_publisert`), uten merknad og fritak.
    select coalesce(jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
        'dato', o.dato,
        'status', o.status_id,
        'tid', case when o.fra_min is not null then jsonb_build_object('start', o.fra_min, 'end', o.til_min) end,
        'endret', o.endret_kl
      )) order by o.dato), '[]'::jsonb)
    into oppforinger
    from personal.oppforinger o
    where o.fagmiljo_id = a.fagmiljo_id and o.medarbeider_id = meg and o.dato between fra and til;
    -- Forløpene (periodene) slik kalenderen viser dem, bare egne.
    select coalesce(jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
        'status', f ->> 'status',
        'fra', f ->> 'fra',
        'til', f ->> 'til',
        'unntak', f -> 'unntak'
      ))), '[]'::jsonb)
    into forlop
    from jsonb_array_elements(public.personal_forlop(a.fagmiljo_id, fra, til)) f
    where f ->> 'medarbeider' = meg::text;
    -- Siste endring per dag (også slettinger), så en periode som krymper,
    -- får et nytt endringstidspunkt og appene oppdaterer den.
    select coalesce(jsonb_object_agg(e.dato, e.kl), '{}'::jsonb)
    into endringer
    from (
      select x.dato, max(x.kl) as kl from personal.endringer x
      where x.fagmiljo_id = a.fagmiljo_id and x.medarbeider_id = meg and x.dato between fra - 1 and til + 1
      group by x.dato
    ) e;
  end if;

  if (a.valg ->> 'aktiviteter')::boolean and intern.funksjon_tilgjengelig('personal-aktiviteter', a.fagmiljo_id, a.bruker_id) then
    -- Bare aktivitetene som gjelder medarbeideren etter målgruppen, ikke dem
    -- hen bare ser (`synlig`) eller administrerer; uten beskrivelse.
    select coalesce(jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
        'id', x ->> 'id',
        'dato', x ->> 'dato',
        'sluttdato', x ->> 'sluttdato',
        'fra', x -> 'fra',
        'til', x -> 'til',
        'tittel', x ->> 'tittel',
        'endret', x ->> 'endret'
      ))), '[]'::jsonb)
    into aktiviteter
    from jsonb_array_elements(public.personal_aktiviteter(a.fagmiljo_id, fra, til)) x
    where (x -> 'gjelder_meg') = 'true'::jsonb;
  end if;

  -- Når en kalenderapp sist fikk innholdet, så brukeren kan se at abonnementet virker.
  update personal.kalenderabonnementer x set sist_hentet = now() where x.id = a.id;
  return jsonb_build_object(
    'abonnement', a.id,
    'fagmiljo', a.fagmiljo_id,
    'i_dag', i_dag,
    'fra', fra,
    'til', til,
    'enhet', personal.enhet(a.fagmiljo_id),
    'valg', a.valg,
    'regelsett', coalesce((
      select jsonb_agg(personal.regelsett(o) order by o.versjon)
      from personal.oppsett o where o.fagmiljo_id = a.fagmiljo_id
    ), '[]'::jsonb),
    'oppforinger', oppforinger,
    'forlop', forlop,
    'endringer', endringer,
    'grunnendret', greatest(a.endret, (select max(o.lagret_kl) from personal.oppsett o where o.fagmiljo_id = a.fagmiljo_id)),
    'aktiviteter', aktiviteter
  );
end;
$$;
revoke all on function public.personal_kalenderabonnement_hent(text) from public, anon, authenticated, service_role;
grant execute on function public.personal_kalenderabonnement_hent(text) to service_role;

comment on function public.personal_kalenderabonnement_hent(text) is
  'Kalenderabonnementet for serveren (#993): bare tjenesterollen. Kontrollerer lenken, medlemskapet og bremsen, og leser som medarbeideren gjennom kalenderens port (docs/personal-kalenderabonnement.md).';
