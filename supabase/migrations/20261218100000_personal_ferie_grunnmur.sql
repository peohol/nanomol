-- Personal: grunnmuren for ferieplanleggingen (#1041, etappe A #1042,
-- docs/personal.md §6.6, docs/personal-database.md «Ferieplanleggingen»).
--
-- 1. Funksjonen `personal-ferie` i katalogen, uten godkjenning: av i alle
--    virkelige fagmiljøer. Sandkasse får den på `utprøving` i
--    `*_personal_ferie_utproving.sql`.
-- 2. Rettigheten «Ferieansvarlig» (`personal.ferieansvarlige`): en egen
--    utpeking av en medarbeider, uavhengig av rollen i kalenderen, som bare
--    lokal administrator gir og tar bort, ført i tilgangsloggen.
--    `personal.er_ferieansvarlig` og `personal.krev_ferieansvar` håndhever
--    den; `public.personal_kan` svarer på `manageVacation`.
-- 3. Oppsettet: `vacation` og `staffingLevels` i reglene, kontrollert som
--    `vacationRuleErrors` og `staffingLevelErrors` i ferie.ts.
-- 4. Ønskene (`personal.ferieonsker`), de foreløpige vurderingene
--    (`personal.ferievurderinger`, `public.personal_vurder_ferie`) og lesingen
--    (`public.personal_ferie`).
-- 5. Den samlede bekreftelsen (`public.personal_bekreft_ferie`): vedtakene,
--    de godkjente datoene, avslagene og beskjedene.
-- 6. Utløseren ved slutten av transaksjonen som opphever godkjenningen for en
--    dato som mister ferien (med en oppfølgingssak), og som nullstiller
--    vurderingene når datoene i et ønske endres.
-- 7. Avslagene i historikken: bare de ferieansvarlige ser en avvist
--    registrering i historikken (`personal.synlige_endringer`).
-- 8. Dørklokken `ferie`, som bare de ferieansvarlige ser.
--
-- Ingen eksisterende registrering endres, og ingenting virker før funksjonen
-- er på og oppsettet har `vacation`.
--
-- Tilbakeføring: en ny migrasjon som slår av `personal-ferie`, fjerner den
-- fra katalogen, gjenoppretter `personal.oppsettformfeil` og
-- `personal.oppsettfeil` fra `*_1028` (med tabellkontrollen),
-- `personal.logg_oppforing` og `personal.synlige_endringer` fra
-- 20261217233000_personal_flere_statuser_historikk.sql, og fjerner tabellene
-- og funksjonene under.

-- --- 1. Funksjonen i katalogen ------------------------------------------------------

do $$
begin
  perform set_config('ousfar.tilgangsgrunn', '#1041: ferieplanleggingen i personalkalenderen føres inn i katalogen, uten godkjenning for noe fagmiljø', true);
  insert into public.funksjoner (nokkel, navn, beskrivelse) values (
    'personal-ferie',
    'Ferieplanlegging i personalkalenderen',
    'Behandling av ferieønsker med ferieansvarlige, foreløpige vurderinger, samlet bekreftelse og bemanningsoversikt (Nanomol Personal). Krever også funksjonen personal. Under utvikling: kan bare prøves ut i testmiljøer til den er godkjent for et fagmiljø (docs/personal.md §6.6).'
  );
end;
$$;

-- --- 2. Tabellene -------------------------------------------------------------------

-- De ferieansvarlige per fagmiljø: medarbeideren, ikke kontoen, så rettigheten
-- følger medarbeiderens aktive tid og kan prøves med syntetiske medarbeidere i
-- Sandkasse. Avsluttes, slettes ikke (som de vaktplanansvarlige).
create table personal.ferieansvarlige (
  id uuid primary key default gen_random_uuid(),
  fagmiljo_id uuid not null references public.fagmiljoer (id),
  medarbeider_id uuid not null,
  fra timestamptz not null default now(),
  til timestamptz,
  tildelt_av uuid references public.profiles (id) on delete set null,
  avsluttet_av uuid references public.profiles (id) on delete set null,
  constraint ferieansvarlige_periode check (til is null or til >= fra),
  constraint ferieansvarlige_medarbeider foreign key (medarbeider_id, fagmiljo_id)
    references personal.medarbeidere (id, fagmiljo_id) on delete cascade
);

create unique index ferieansvarlige_en_aktiv_idx on personal.ferieansvarlige (fagmiljo_id, medarbeider_id) where til is null;
create index ferieansvarlige_medarbeider_idx on personal.ferieansvarlige (medarbeider_id);

comment on table personal.ferieansvarlige is
  'Ferieansvarlige per fagmiljø (docs/personal.md §6.6): medarbeideren, aktiv så lenge til står tom og medarbeideren er aktiv. Utpekes av lokal administrator.';

create trigger ferieansvarlige_serialiser
before insert or update or delete on personal.ferieansvarlige
for each statement execute function intern.serialiser_tilgang();

create trigger ferieansvarlige_logg
after insert or update or delete on personal.ferieansvarlige
for each row execute function intern.loggfor_tilgang();

-- Hvem, hvor, fra når og hvem som utpekte står fast; en avsluttet utpeking
-- står som den ble avsluttet (som `personal.kontroller_vaktplanansvarlig`).
create function personal.kontroller_ferieansvarlig()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  felt text;
begin
  if personal.bare_kontosletting(to_jsonb(old), to_jsonb(new), array['tildelt_av', 'avsluttet_av']) then
    return new;
  end if;
  foreach felt in array array['id', 'fagmiljo_id', 'medarbeider_id', 'fra', 'tildelt_av']
    || case when old.til is not null then array['til', 'avsluttet_av'] else '{}'::text[] end
  loop
    if to_jsonb(new) -> felt is distinct from to_jsonb(old) -> felt then
      raise exception 'Feltet % kan ikke endres. Avslutt raden og lag en ny.', felt using errcode = '42501';
    end if;
  end loop;
  return new;
end;
$$;

create trigger ferieansvarlige_faste_felter
before update on personal.ferieansvarlige
for each row execute function personal.kontroller_ferieansvarlig();

-- De foreløpige vurderingene: én rad per ønske (medarbeideren, arten og
-- datoene), med delene og vurderingen av hver (`Onskedel` i ferie.ts). Uten
-- rad er ønsket ikke vurdert. Felles for de ferieansvarlige og uten virkning
-- før den samlede bekreftelsen.
create table personal.ferievurderinger (
  id uuid primary key default gen_random_uuid(),
  fagmiljo_id uuid not null references public.fagmiljoer (id),
  medarbeider_id uuid not null,
  art text not null,
  fra date not null,
  til date not null,
  -- Datoene i ønsket da det ble vurdert: en dato som legges til eller fjernes inni (over en fridag), opphever vurderingen.
  datoer date[] not null,
  deler jsonb not null,
  revisjon integer not null default 1,
  vurdert_av uuid references public.profiles (id) on delete set null,
  vurdert_som uuid references personal.medarbeidere (id) on delete set null,
  vurdert_kl timestamptz not null default now(),
  constraint ferievurderinger_art check (art in ('onske', 'ferie')),
  constraint ferievurderinger_tidsrom check (til >= fra),
  constraint ferievurderinger_datoer check (cardinality(datoer) between 1 and 400 and datoer[1] = fra and datoer[cardinality(datoer)] = til),
  constraint ferievurderinger_onske unique (medarbeider_id, art, fra, til),
  constraint ferievurderinger_medarbeider foreign key (medarbeider_id, fagmiljo_id)
    references personal.medarbeidere (id, fagmiljo_id) on delete cascade
);

create index ferievurderinger_fagmiljo_idx on personal.ferievurderinger (fagmiljo_id);

comment on table personal.ferievurderinger is
  'Foreløpige vurderinger av ferieønsker, felles for de ferieansvarlige og uten virkning før bekreftelsen (docs/personal.md §6.6). Bare de ferieansvarlige ser dem.';

-- Bekreftelsene: svaret på hver, så det samme kallet to ganger (et nytt forsøk
-- etter et nettbrudd) gir det første svaret uten å gjøre noe på nytt.
create table personal.feriebekreftelser (
  id uuid primary key,
  fagmiljo_id uuid not null references public.fagmiljoer (id),
  aktor uuid references public.profiles (id) on delete set null,
  kl timestamptz not null default now(),
  svar jsonb not null
);

create index feriebekreftelser_fagmiljo_idx on personal.feriebekreftelser (fagmiljo_id, kl);

comment on table personal.feriebekreftelser is
  'Den samlede bekreftelsen av vurderingene: svaret per bekreftelse, så et nytt forsøk ikke gjør noe to ganger (docs/personal-database.md).';

-- Vedtakene: hver godkjenning og hvert avslag (arkivet), med datoene det
-- gjaldt da det ble bekreftet. En omgjøring (E) setter `opphevet_kl`.
create table personal.ferievedtak (
  id uuid primary key default gen_random_uuid(),
  fagmiljo_id uuid not null references public.fagmiljoer (id),
  medarbeider_id uuid not null,
  bekreftelse_id uuid references personal.feriebekreftelser (id) on delete set null,
  art text not null,
  beslutning text not null,
  fra date not null,
  til date not null,
  datoer date[] not null,
  vedtatt_av uuid references public.profiles (id) on delete set null,
  vedtatt_som uuid references personal.medarbeidere (id) on delete set null,
  vedtatt_kl timestamptz not null default now(),
  opphevet_kl timestamptz,
  opphevet_av uuid references public.profiles (id) on delete set null,
  constraint ferievedtak_art check (art in ('onske', 'ferie')),
  constraint ferievedtak_beslutning check (beslutning in ('godkjent', 'avvist')),
  constraint ferievedtak_tidsrom check (til >= fra and cardinality(datoer) > 0),
  constraint ferievedtak_medarbeider foreign key (medarbeider_id, fagmiljo_id)
    references personal.medarbeidere (id, fagmiljo_id) on delete cascade
);

create index ferievedtak_fagmiljo_idx on personal.ferievedtak (fagmiljo_id, til);
create index ferievedtak_medarbeider_idx on personal.ferievedtak (medarbeider_id, til);

comment on table personal.ferievedtak is
  'Vedtakene om ferieønsker (godkjent eller avvist), arkivet for de ferieansvarlige (docs/personal.md §6.6).';

-- De godkjente datoene: en dato er godkjent når medarbeideren har
-- feriestatusen der og datoen har en rad her. Utløseren under tar raden bort
-- når ferien går.
create table personal.feriegodkjenninger (
  medarbeider_id uuid not null,
  dato date not null,
  fagmiljo_id uuid not null references public.fagmiljoer (id),
  vedtak_id uuid not null references personal.ferievedtak (id) on delete cascade,
  primary key (medarbeider_id, dato),
  constraint feriegodkjenninger_medarbeider foreign key (medarbeider_id, fagmiljo_id)
    references personal.medarbeidere (id, fagmiljo_id) on delete cascade
);

create index feriegodkjenninger_vedtak_idx on personal.feriegodkjenninger (vedtak_id);
create index feriegodkjenninger_fagmiljo_idx on personal.feriegodkjenninger (fagmiljo_id, dato);

comment on table personal.feriegodkjenninger is
  'De godkjente feriedatoene: godkjenningen gjelder datoen, ikke registreringen (docs/personal.md §6.6).';

-- Avslagene: den private markeringen medarbeideren ser til hen sletter den.
-- Registreringene er fjernet fra kalenderen.
create table personal.ferieavslag (
  vedtak_id uuid primary key references personal.ferievedtak (id) on delete cascade,
  fagmiljo_id uuid not null references public.fagmiljoer (id),
  medarbeider_id uuid not null,
  datoer date[] not null,
  slettet_kl timestamptz,
  constraint ferieavslag_medarbeider foreign key (medarbeider_id, fagmiljo_id)
    references personal.medarbeidere (id, fagmiljo_id) on delete cascade
);

create index ferieavslag_medarbeider_idx on personal.ferieavslag (medarbeider_id) where slettet_kl is null;

comment on table personal.ferieavslag is
  'Den private markeringen av et avslått ferieønske: bare medarbeideren og de ferieansvarlige ser den (docs/personal.md §6.6).';

-- Beskjedene om vedtakene til medarbeideren (bannerne på forsiden og
-- varselet), med kvitteringen.
create table personal.feriebeskjeder (
  id uuid primary key default gen_random_uuid(),
  fagmiljo_id uuid not null references public.fagmiljoer (id),
  medarbeider_id uuid not null,
  vedtak_id uuid not null references personal.ferievedtak (id) on delete cascade,
  beslutning text not null,
  opprettet_kl timestamptz not null default now(),
  kvittert_kl timestamptz,
  constraint feriebeskjeder_beslutning check (beslutning in ('godkjent', 'avvist')),
  constraint feriebeskjeder_medarbeider foreign key (medarbeider_id, fagmiljo_id)
    references personal.medarbeidere (id, fagmiljo_id) on delete cascade
);

create index feriebeskjeder_medarbeider_idx on personal.feriebeskjeder (medarbeider_id) where kvittert_kl is null;
create index feriebeskjeder_vedtak_idx on personal.feriebeskjeder (vedtak_id);

comment on table personal.feriebeskjeder is
  'Beskjedene om ferievedtak til medarbeideren, med kvitteringen på tvers av enheter (docs/personal.md §6.6).';

-- Oppfølgingssakene: godkjente datoer som har mistet ferien, samlet per
-- vedtak og transaksjon.
create table personal.feriesaker (
  id uuid primary key default gen_random_uuid(),
  fagmiljo_id uuid not null references public.fagmiljoer (id),
  medarbeider_id uuid not null,
  vedtak_id uuid not null references personal.ferievedtak (id) on delete cascade,
  fjernet date[] not null,
  transaksjon xid8 not null default pg_current_xact_id(),
  opprettet_kl timestamptz not null default now(),
  endret_av uuid references public.profiles (id) on delete set null,
  avklart_kl timestamptz,
  avklart_av uuid references public.profiles (id) on delete set null,
  constraint feriesaker_en_per_transaksjon unique (vedtak_id, transaksjon),
  constraint feriesaker_medarbeider foreign key (medarbeider_id, fagmiljo_id)
    references personal.medarbeidere (id, fagmiljo_id) on delete cascade
);

create index feriesaker_fagmiljo_idx on personal.feriesaker (fagmiljo_id) where avklart_kl is null;

comment on table personal.feriesaker is
  'Oppfølgingssakene: godkjent ferie som er slettet, forkortet eller flyttet, for de ferieansvarlige (docs/personal.md §6.6).';

alter table personal.ferieansvarlige enable row level security;
alter table personal.ferievurderinger enable row level security;
alter table personal.feriebekreftelser enable row level security;
alter table personal.ferievedtak enable row level security;
alter table personal.feriegodkjenninger enable row level security;
alter table personal.ferieavslag enable row level security;
alter table personal.feriebeskjeder enable row level security;
alter table personal.feriesaker enable row level security;

-- --- 3. Rettigheten «Ferieansvarlig» ----------------------------------------------

-- Er den innloggede (eller brukeren) ferieansvarlig i fagmiljøet nå? Krever
-- funksjonen `personal-ferie`, en rolle i kalenderen og en aktiv utpeking av
-- medarbeideren brukeren er (`personal.meg`, med «Vis som» i et testmiljø),
-- og at medarbeideren er aktiv i dag. Ingen rolle gir den.
create function personal.er_ferieansvarlig(fagmiljo uuid, bruker uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(
    intern.funksjon_tilgjengelig('personal-ferie', er_ferieansvarlig.fagmiljo, er_ferieansvarlig.bruker)
    and personal.rolle(er_ferieansvarlig.fagmiljo, er_ferieansvarlig.bruker) is not null
    and exists (
      select 1
      from personal.ferieansvarlige a
      join personal.medarbeidere m on m.id = a.medarbeider_id
      where a.fagmiljo_id = er_ferieansvarlig.fagmiljo and a.til is null
        and a.medarbeider_id = personal.meg(er_ferieansvarlig.fagmiljo, er_ferieansvarlig.bruker)
        and personal.aktiv_paa(m, personal.i_dag(er_ferieansvarlig.fagmiljo))
    ), false)
$$;

comment on function personal.er_ferieansvarlig(uuid, uuid) is
  'Om brukeren er ferieansvarlig i fagmiljøet nå: funksjonen personal-ferie, en rolle i kalenderen og en aktiv utpeking av medarbeideren (docs/personal.md §6.6).';

-- Porten for ferieplanleggingen, etter kalenderens port (`personal.krev_tilgang`
-- eller `personal.krev_skrivetilgang`, som kalles først): P0002 uten
-- `personal-ferie` og 42501 for den som ikke er ferieansvarlig.
create function personal.krev_ferieansvar(fagmiljo uuid)
returns void
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform intern.krev_funksjon('personal-ferie', krev_ferieansvar.fagmiljo);
  if not personal.er_ferieansvarlig(krev_ferieansvar.fagmiljo, (select auth.uid())) then
    raise exception 'Bare ferieansvarlige kan behandle ferieønsker.' using errcode = '42501';
  end if;
end;
$$;

-- Har brukeren handlingen i fagmiljøet? Handlingene i kalenderen etter rollen
-- (`personal.kan`), og `manageVacation` etter utpekingen.
create function personal.har_handling(fagmiljo uuid, bruker uuid, handling text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select case har_handling.handling
    when 'manageVacation' then personal.er_ferieansvarlig(har_handling.fagmiljo, har_handling.bruker)
    else personal.kan(personal.rolle(har_handling.fagmiljo, har_handling.bruker), har_handling.handling)
  end
$$;

-- Som 20261213060000_personal_sidetilgang.sql, med `manageVacation`.
create or replace function public.personal_kan(fagmiljo uuid, handlinger text[])
returns text[]
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform personal.krev_tilgang(personal_kan.fagmiljo, 'view');
  return array(
    select h from unnest(coalesce(personal_kan.handlinger, '{}')) with ordinality as u(h, nr)
    where personal.har_handling(personal_kan.fagmiljo, (select auth.uid()), h)
    order by nr
  );
end;
$$;

-- Som 20261129080000_personal_vaktplan.sql, med `manageVacation`.
create or replace function public.mine_personalfagmiljoer(handling text)
returns uuid[]
language sql
stable
security definer
set search_path = ''
as $$
  select case
    when not intern.har_aktivt_medlemskap((select auth.uid())) then '{}'::uuid[]
    else coalesce((
      select array_agg(f order by f)
      from unnest(public.mine_fagmiljoer_med_funksjon('personal')) f
      where personal.har_handling(f, (select auth.uid()), mine_personalfagmiljoer.handling)
    ), '{}'::uuid[])
  end
$$;

-- De ferieansvarlige i fagmiljøet, for lokal administrator (fanen
-- Medarbeidere): `[{medarbeider, fra}]`, også de som ikke er aktive i dag.
create function public.personal_ferieansvarlige(fagmiljo uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  -- Funksjonen først: utenfor et fagmiljø med den finnes ingenting, for noen rolle.
  perform intern.krev_funksjon('personal-ferie', personal_ferieansvarlige.fagmiljo);
  perform personal.krev_tilgang(personal_ferieansvarlige.fagmiljo, 'managePlanners');
  return coalesce((
    select jsonb_agg(jsonb_build_object('medarbeider', a.medarbeider_id, 'fra', a.fra) order by a.fra, a.medarbeider_id)
    from personal.ferieansvarlige a
    where a.fagmiljo_id = personal_ferieansvarlige.fagmiljo and a.til is null
  ), '[]'::jsonb);
end;
$$;

comment on function public.personal_ferieansvarlige(uuid) is
  'De ferieansvarlige medarbeiderne i fagmiljøet, for lokal administrator (docs/personal.md §6.6).';

-- Utpeker eller fjerner en ferieansvarlig: bare lokal administrator, og bare
-- en aktiv medarbeider i fagmiljøet. Føres i tilgangsloggen. Det som alt
-- står, gir det samme svaret uten å endre noe. Gir `{medarbeider, ansvarlig}`.
create function public.personal_sett_ferieansvarlig(fagmiljo uuid, medarbeider uuid, ansvarlig boolean)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  aktor constant uuid := (select auth.uid());
  m personal.medarbeidere;
begin
  -- Funksjonen først: utenfor et fagmiljø med den finnes ingenting, for noen rolle.
  perform intern.krev_funksjon('personal-ferie', personal_sett_ferieansvarlig.fagmiljo);
  perform personal.krev_tilgang(personal_sett_ferieansvarlig.fagmiljo, 'managePlanners');
  if personal_sett_ferieansvarlig.ansvarlig is null then
    raise exception 'Oppgi om medarbeideren skal være ferieansvarlig.' using errcode = '22023';
  end if;
  perform intern.las_tilgang(aktor, case when personal_sett_ferieansvarlig.ansvarlig
    then 'Personal: utpekt som ferieansvarlig' else 'Personal: ikke lenger ferieansvarlig' end);
  -- På nytt med låsen holdt: en samtidig fjerning av rollen er nå lagret.
  perform personal.krev_tilgang(personal_sett_ferieansvarlig.fagmiljo, 'managePlanners');
  select * into m from personal.medarbeidere x
  where x.id = personal_sett_ferieansvarlig.medarbeider and x.fagmiljo_id = personal_sett_ferieansvarlig.fagmiljo;
  if not found then
    raise exception 'Ukjent medarbeider.' using errcode = '22023';
  end if;
  if personal_sett_ferieansvarlig.ansvarlig then
    if not personal.aktiv_paa(m, personal.i_dag(m.fagmiljo_id)) then
      raise exception 'Bare en aktiv medarbeider kan være ferieansvarlig.' using errcode = '22023';
    end if;
    insert into personal.ferieansvarlige (fagmiljo_id, medarbeider_id, tildelt_av)
    select m.fagmiljo_id, m.id, aktor
    where not exists (select 1 from personal.ferieansvarlige a where a.medarbeider_id = m.id and a.fagmiljo_id = m.fagmiljo_id and a.til is null);
  else
    update personal.ferieansvarlige a set til = now(), avsluttet_av = aktor
    where a.medarbeider_id = m.id and a.fagmiljo_id = m.fagmiljo_id and a.til is null;
  end if;
  return jsonb_build_object('medarbeider', m.id, 'ansvarlig', personal_sett_ferieansvarlig.ansvarlig);
end;
$$;

comment on function public.personal_sett_ferieansvarlig(uuid, uuid, boolean) is
  'Utpeker eller fjerner en ferieansvarlig medarbeider: bare lokal administrator, ført i tilgangsloggen (docs/personal.md §6.6).';

-- --- 4. Oppsettet ---------------------------------------------------------------------

-- Kontrollene fra #1028 beholdes under nye navn og får reglene uten
-- ferieplanleggingen; de nye legger kontrollen av `vacation` og
-- `staffingLevels` til (som `vacationRuleErrors` og `staffingLevelErrors`).
alter function personal.oppsettformfeil(jsonb) rename to oppsettformfeil_1028;
alter function personal.oppsettfeil(jsonb) rename to oppsettfeil_1028;

create function personal.oppsettformfeil(regler jsonb)
returns text[]
language plpgsql
immutable
set search_path = ''
as $$
declare
  feil text[];
  v jsonb;
  l jsonb;
  g jsonb;
  k text;
  id_form constant text := '^[a-z0-9]+(-[a-z0-9]+)*$';
begin
  if jsonb_typeof(regler) is distinct from 'object' then
    return personal.oppsettformfeil_1028(regler);
  end if;
  feil := personal.oppsettformfeil_1028(regler - 'vacation' - 'staffingLevels');
  v := regler -> 'vacation';
  if v is not null and (jsonb_typeof(v) is distinct from 'object'
     or jsonb_typeof(v -> 'wishStatus') is distinct from 'string' or jsonb_typeof(v -> 'vacationStatus') is distinct from 'string'
     or (v ? 'changeNotice' and jsonb_typeof(v -> 'changeNotice') is distinct from 'string')
     or exists (select 1 from jsonb_object_keys(v) x where x not in ('wishStatus', 'vacationStatus', 'changeNotice'))) then
    feil := feil || 'Ferieplanleggingen har feil form.'::text;
  end if;
  l := regler -> 'staffingLevels';
  if l is not null then
    if jsonb_typeof(l) is distinct from 'object' or jsonb_typeof(l -> 'groups') is distinct from 'array'
       or jsonb_array_length(l -> 'groups') > 12
       or exists (select 1 from jsonb_object_keys(l) x where x <> 'groups') then
      feil := feil || 'Stillingsgruppene har feil form.'::text;
    else
      for g in select value from jsonb_array_elements(l -> 'groups') loop
        if jsonb_typeof(g) is distinct from 'object' or jsonb_typeof(g -> 'id') is distinct from 'string'
           or jsonb_typeof(g -> 'name') is distinct from 'string' or jsonb_typeof(g -> 'categories') is distinct from 'array'
           or exists (select 1 from jsonb_object_keys(g) x where x not in ('id', 'name', 'categories', 'vulnerableBelow', 'criticalBelow')) then
          feil := feil || 'Stillingsgruppene har feil form.'::text;
        elsif not (g ->> 'id' ~ id_form and char_length(g ->> 'id') <= 40) then
          feil := feil || 'Oppsettet har feil form: en ID kan bare ha små bokstaver, sifre og bindestrek.'::text;
        end if;
      end loop;
    end if;
  end if;
  -- Ingen tekst i ferieplanleggingen kan ligne et fødselsnummer (som resten av oppsettet).
  for k in
    select x #>> '{}' from jsonb_path_query(jsonb_build_array(v, l), 'strict $.**') x where jsonb_typeof(x) = 'string'
  loop
    if personal.ligner_fodselsnummer(k) then
      feil := feil || 'Oppsettet kan ikke inneholde tekst som ligner et fødselsnummer.'::text;
      exit;
    end if;
  end loop;
  return array(select distinct f from unnest(feil) f order by f);
end;
$$;

create function personal.oppsettfeil(regler jsonb)
returns text[]
language plpgsql
immutable
set search_path = ''
as $$
declare
  feil text[] := personal.oppsettfeil_1028(regler);
  v jsonb := regler -> 'vacation';
  l jsonb := regler -> 'staffingLevels';
  onske jsonb;
  ferie jsonb;
  g jsonb;
  ider text[] := '{}';
  stillinger text[] := '{}';
  c jsonb;
  terskel constant int := 50;
begin
  -- Den semantiske kontrollen bare når formen er riktig.
  if cardinality(personal.oppsettformfeil(regler)) > 0 then
    return feil;
  end if;
  if v is not null then
    onske := personal.hovedstatusdef(regler, v ->> 'wishStatus');
    ferie := personal.hovedstatusdef(regler, v ->> 'vacationStatus');
    if onske is null or ferie is null then
      feil := feil || 'Ferieplanleggingen viser til en status som ikke finnes.'::text;
    end if;
    if onske is not null and (onske -> 'wish') is distinct from 'true'::jsonb then
      feil := feil || format('«%s» er ikke et ønske og kan ikke være ferieønsket.', onske ->> 'name');
    end if;
    if ferie is not null and ((ferie -> 'wish') = 'true'::jsonb or v ->> 'vacationStatus' = v ->> 'wishStatus') then
      feil := feil || format('«%s» er et ønske og kan ikke være ferien et ønske blir.', ferie ->> 'name');
    end if;
    if exists (
      select 1 from (values (onske), (ferie)) s (d)
      where s.d is not null and ((s.d -> 'uniquePerDay') = 'true'::jsonb
        or exists (select 1 from jsonb_array_elements(regler -> 'staffing') b where b ->> 'statusId' = s.d ->> 'id'))
    ) then
      feil := feil || 'Ferieplanleggingen kan ikke gjelde en status som bemannes.'::text;
    end if;
    if v ? 'changeNotice' and (btrim(v ->> 'changeNotice') = '' or char_length(v ->> 'changeNotice') > 300) then
      feil := feil || 'Teksten ved endring av godkjent ferie må ha 1–300 tegn.'::text;
    end if;
  end if;
  if l is not null then
    for g in select value from jsonb_array_elements(l -> 'groups') loop
      if g ->> 'id' = any (ider) then
        feil := feil || format('Stillingsgruppen «%s» finnes flere ganger.', g ->> 'id');
      end if;
      ider := ider || (g ->> 'id');
      if btrim(g ->> 'name') = '' or char_length(g ->> 'name') > 60 then
        feil := feil || 'En stillingsgruppe må ha et navn på 1–60 tegn.'::text;
      end if;
      if jsonb_array_length(g -> 'categories') = 0 or jsonb_array_length(g -> 'categories') > 60
         or exists (select 1 from jsonb_array_elements(g -> 'categories') x
                    where jsonb_typeof(x) <> 'string' or char_length(x #>> '{}') not between 1 and 60) then
        feil := feil || format('«%s» må ha minst én stilling.', g ->> 'name');
      end if;
      for c in select value from jsonb_array_elements(g -> 'categories') loop
        if c #>> '{}' = any (stillinger) then
          feil := feil || 'En stilling kan bare høre til én stillingsgruppe.'::text;
        end if;
        stillinger := stillinger || (c #>> '{}');
      end loop;
      if not (personal.json_heltall(g -> 'vulnerableBelow', 0, terskel) and personal.json_heltall(g -> 'criticalBelow', 0, terskel)) then
        feil := feil || format('Tersklene for «%s» må være hele tall mellom 0 og %s.', g ->> 'name', terskel);
      elsif (g ->> 'criticalBelow')::int > (g ->> 'vulnerableBelow')::int then
        feil := feil || format('«%s»: grensen for svært sårbar kan ikke være over grensen for sårbar.', g ->> 'name');
      end if;
    end loop;
  end if;
  return array(select distinct f from unnest(feil) f order by f);
end;
$$;

-- Tabellkontrollen av oppsettet er bundet til funksjonen, ikke navnet, og
-- fulgte den gamle kontrollen da den fikk nytt navn. Den legges til på nytt
-- med den nye, så den også kontrollerer ferieplanleggingen (og følger hver
-- senere `create or replace` av `personal.oppsettfeil`). `not valid`: som
-- før kontrolleres hver ny versjon av oppsettet, mens de eldre står slik de
-- ble godtatt da; senere kontroller er strengere, og en eldre versjon i
-- produksjonen passer dem ikke.
alter table personal.oppsett drop constraint oppsett_regler_gyldige;
alter table personal.oppsett add constraint oppsett_regler_gyldige check (cardinality(personal.oppsettfeil(regler)) = 0) not valid;

-- --- 5. Ønskene og vurderingene -----------------------------------------------------

-- Ferieplanleggingen i oppsettet som gjelder nå, eller null.
create function personal.ferieoppsett(fagmiljo uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select (personal.gjeldende_oppsett(ferieoppsett.fagmiljo)).regler -> 'vacation'
$$;

-- Ferieønskene i fagmiljøet (eller hos én medarbeider) som ikke er over: hvert
-- forløp av ønskestatusen (art `onske`), og hvert forløp av feriestatusen på
-- datoer uten godkjenning (art `ferie`, «Ferie uten ledergodkjenning»). Et
-- forløp følger de samme reglene som `public.personal_forlop`: påfølgende
-- dager, over tomme fridager der periodene går over dem, og over unntak i en
-- serie. Arbeidsdagene er dagene arbeidskalenderen har som arbeidsdager, til
-- planlegging (ingen beregning av feriedager).
create function personal.ferieonsker(fagmiljo uuid, medarbeider uuid default null)
returns table (medarbeider_id uuid, art text, fra date, til date, datoer date[], arbeidsdager integer, merknader text[])
language sql
stable
security definer
set search_path = ''
as $$
  with i as (
    select r -> 'vacation' ->> 'wishStatus' as onske, r -> 'vacation' ->> 'vacationStatus' as ferie,
      coalesce((r -> 'periodsBridgeDaysOff') = 'true'::jsonb, false) as bro, r as regler,
      personal.i_dag(ferieonsker.fagmiljo) as i_dag
    from (select (personal.gjeldende_oppsett(ferieonsker.fagmiljo)).regler as r) x
    where x.r ? 'vacation'
  ),
  d as (
    select o.medarbeider_id, o.dato, o.merknad, o.serie, o.status_id,
      case when o.status_id = i.onske then 'onske' else 'ferie' end as art
    from i
    join personal.oppforinger o
      on o.fagmiljo_id = ferieonsker.fagmiljo
      and (ferieonsker.medarbeider is null or o.medarbeider_id = ferieonsker.medarbeider)
      and o.dato >= i.i_dag - 400
      and (o.status_id = i.onske or (o.status_id = i.ferie and not exists (
        select 1 from personal.feriegodkjenninger g where g.medarbeider_id = o.medarbeider_id and g.dato = o.dato)))
  ),
  n as (
    select d.*, lag(d.dato) over w as forrige, lag(d.serie) over w as forrige_serie
    from d
    window w as (partition by d.medarbeider_id, d.art order by d.dato)
  ),
  s as (
    select n.*,
      case
        when n.forrige is null then 1
        when n.forrige = n.dato - 1 then 0
        when (n.dato - n.forrige <= 10 or n.serie is not null or n.forrige_serie is not null)
          and personal.kjeden_bindes(ferieonsker.fagmiljo, n.medarbeider_id, n.status_id, (select i.bro from i), n.forrige, n.forrige_serie, n.dato, n.serie) then 0
        else 1
      end as ny
    from n
  ),
  o as (
    select s.*, sum(s.ny) over (partition by s.medarbeider_id, s.art order by s.dato) as gruppe
    from s
  ),
  f as (
    select o.medarbeider_id, o.art, min(o.dato) as fra, max(o.dato) as til, array_agg(o.dato order by o.dato) as datoer,
      coalesce(array_agg(distinct o.merknad) filter (where o.merknad is not null), '{}') as merknader
    from o
    group by o.medarbeider_id, o.art, o.gruppe
  )
  select f.medarbeider_id, f.art, f.fra, f.til, f.datoer,
    (select count(*)::integer from generate_series(f.fra, f.til, interval '1 day') g (x)
     where personal.dagtype((select i.regler from i), g.x::date) = 'work'),
    f.merknader
  from f
  where f.til >= (select i.i_dag from i)
$$;

comment on function personal.ferieonsker(uuid, uuid) is
  'Ferieønskene som ikke er over: forløpene av ønskestatusen og av feriestatusen uten godkjenning (docs/personal.md §6.6).';

-- Feilen i delene av et ønske, eller null. Som `delefeil` i ferie.ts:
-- sammenhengende dag for dag, i rekkefølge, fra ønskets første til siste dag,
-- hver med `godkjenn`, `avvis` eller ingen vurdering.
create function personal.ferie_delefeil(fra date, til date, deler jsonb)
returns text
language plpgsql
immutable
set search_path = ''
as $$
declare
  d jsonb;
  nr integer;
  forrige date;
  a date;
  b date;
begin
  if jsonb_typeof(deler) is distinct from 'array' or jsonb_array_length(deler) not between 1 and 60 then
    return 'Ønsket må ha 1–60 deler.';
  end if;
  for d, nr in select x, n from jsonb_array_elements(deler) with ordinality y (x, n) loop
    if jsonb_typeof(d) is distinct from 'object'
       or exists (select 1 from jsonb_object_keys(d) k where k not in ('fra', 'til', 'vurdering'))
       or coalesce(d ->> 'vurdering', 'godkjenn') not in ('godkjenn', 'avvis')
       or (d ? 'vurdering' and jsonb_typeof(d -> 'vurdering') not in ('string', 'null')) then
      return 'En del har feil form.';
    end if;
    a := personal.som_dato(case when jsonb_typeof(d -> 'fra') = 'string' then d ->> 'fra' end);
    b := personal.som_dato(case when jsonb_typeof(d -> 'til') = 'string' then d ->> 'til' end);
    if a is null or b is null then
      return 'En del har feil form.';
    end if;
    if nr = 1 and a <> ferie_delefeil.fra then
      return 'Delene må dekke hele ønsket.';
    end if;
    if a > b then
      return 'En del kan ikke slutte før den begynner.';
    end if;
    if forrige is not null and a <> forrige + 1 then
      return 'Delene må følge rett etter hverandre.';
    end if;
    forrige := b;
  end loop;
  if forrige <> ferie_delefeil.til then
    return 'Delene må dekke hele ønsket.';
  end if;
  return null;
end;
$$;

-- Låsen for ferieønskene til én medarbeider: vurderingen, bekreftelsen og
-- utløseren som nullstiller vurderingene, ser hverandres endringer.
create function personal.las_ferieonsker(medarbeider uuid)
returns void
language sql
security definer
set search_path = ''
as $$
  select pg_advisory_xact_lock(hashtextextended('personal.ferie:' || las_ferieonsker.medarbeider::text, 0))
$$;

-- En vurdering som JSON, som `public.personal_ferie` og `personal_vurder_ferie` gir den.
create function personal.ferievurdering_json(v personal.ferievurderinger)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select case when v.id is not null then
    jsonb_build_object('id', v.id, 'deler', v.deler, 'revisjon', v.revisjon, 'vurdert_som', v.vurdert_som, 'vurdert_kl', v.vurdert_kl) end
$$;

-- Ferieplanleggingen for de ferieansvarlige: oppsettet og ønskene med
-- vurderingene, `{oppsett, onsker: [{medarbeider, art, fra, til, datoer,
-- arbeidsdager, merknader, vurdering}]}`. Vurderingen er null når ønsket ikke
-- er vurdert.
create function public.personal_ferie(fagmiljo uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform personal.krev_tilgang(personal_ferie.fagmiljo, 'view');
  perform personal.krev_ferieansvar(personal_ferie.fagmiljo);
  return jsonb_build_object(
    'oppsett', personal.ferieoppsett(personal_ferie.fagmiljo),
    'onsker', coalesce((
      select jsonb_agg(jsonb_build_object(
          'medarbeider', w.medarbeider_id, 'art', w.art, 'fra', w.fra, 'til', w.til, 'datoer', to_jsonb(w.datoer),
          'arbeidsdager', w.arbeidsdager, 'merknader', to_jsonb(w.merknader),
          'vurdering', personal.ferievurdering_json(v))
        order by w.fra, w.medarbeider_id, w.art)
      from personal.ferieonsker(personal_ferie.fagmiljo) w
      left join personal.ferievurderinger v on v.medarbeider_id = w.medarbeider_id and v.art = w.art and v.fra = w.fra and v.til = w.til
        and v.datoer = w.datoer
    ), '[]'::jsonb)
  );
end;
$$;

comment on function public.personal_ferie(uuid) is
  'Ferieønskene med de foreløpige vurderingene, bare for de ferieansvarlige (docs/personal.md §6.6).';

-- Lagrer den foreløpige vurderingen av et ønske: delene med vurderingen av
-- hver, mot revisjonen klienten så (null: ikke vurdert). Ønsket må finnes med
-- de samme datoene. Én del uten vurdering er «Ikke vurdert», og raden går
-- bort. Gir vurderingen (eller null).
create function public.personal_vurder_ferie(fagmiljo uuid, medarbeider uuid, art text, fra date, til date, deler jsonb, revisjon integer)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  feil text;
  v personal.ferievurderinger;
  ingen boolean;
  ds date[];
begin
  perform personal.krev_skrivetilgang(personal_vurder_ferie.fagmiljo, 'view');
  perform personal.krev_ferieansvar(personal_vurder_ferie.fagmiljo);
  if personal_vurder_ferie.art is null or personal_vurder_ferie.art not in ('onske', 'ferie') then
    raise exception 'Ukjent art.' using errcode = '22023';
  end if;
  feil := personal.ferie_delefeil(personal_vurder_ferie.fra, personal_vurder_ferie.til, personal_vurder_ferie.deler);
  if feil is not null then
    raise exception '%', feil using errcode = '22023';
  end if;
  if not exists (select 1 from personal.medarbeidere m where m.id = personal_vurder_ferie.medarbeider and m.fagmiljo_id = personal_vurder_ferie.fagmiljo) then
    raise exception 'Ukjent medarbeider.' using errcode = '22023';
  end if;

  perform personal.las_ferieonsker(personal_vurder_ferie.medarbeider);
  select w.datoer into ds
  from personal.ferieonsker(personal_vurder_ferie.fagmiljo, personal_vurder_ferie.medarbeider) w
  where w.art = personal_vurder_ferie.art and w.fra = personal_vurder_ferie.fra and w.til = personal_vurder_ferie.til;
  if ds is null then
    raise exception 'Ønsket er endret siden det ble hentet. Hent det på nytt.' using errcode = 'PT409';
  end if;
  select * into v from personal.ferievurderinger x
  where x.medarbeider_id = personal_vurder_ferie.medarbeider and x.art = personal_vurder_ferie.art
    and x.fra = personal_vurder_ferie.fra and x.til = personal_vurder_ferie.til
  for update;
  -- En vurdering av andre datoer med de samme endene gjelder ikke lenger (fanen viste den ikke).
  if v.id is not null and v.datoer <> ds then
    delete from personal.ferievurderinger x where x.id = v.id;
    v := null;
  end if;
  if (v.id is null) <> (personal_vurder_ferie.revisjon is null) or v.revisjon <> personal_vurder_ferie.revisjon then
    raise exception 'Vurderingen er endret av en annen siden den ble hentet. Hent den på nytt.' using errcode = 'PT409';
  end if;

  ingen := jsonb_array_length(personal_vurder_ferie.deler) = 1 and (personal_vurder_ferie.deler -> 0 ->> 'vurdering') is null;
  -- Delene lagres i samme form uansett hva klienten sendte: `{fra, til}` og vurderingen når den finnes.
  personal_vurder_ferie.deler := (
    select jsonb_agg(jsonb_strip_nulls(jsonb_build_object('fra', d ->> 'fra', 'til', d ->> 'til', 'vurdering', d ->> 'vurdering')) order by n)
    from jsonb_array_elements(personal_vurder_ferie.deler) with ordinality y (d, n)
  );
  if ingen then
    delete from personal.ferievurderinger x where x.id = v.id;
    return null;
  elsif v.id is null then
    insert into personal.ferievurderinger (fagmiljo_id, medarbeider_id, art, fra, til, datoer, deler, vurdert_av, vurdert_som)
    values (personal_vurder_ferie.fagmiljo, personal_vurder_ferie.medarbeider, personal_vurder_ferie.art, personal_vurder_ferie.fra,
      personal_vurder_ferie.til, ds, personal_vurder_ferie.deler, (select auth.uid()), personal.meg(personal_vurder_ferie.fagmiljo, (select auth.uid())))
    returning * into v;
  else
    update personal.ferievurderinger x
    set deler = personal_vurder_ferie.deler, revisjon = x.revisjon + 1, vurdert_av = (select auth.uid()),
      vurdert_som = personal.meg(personal_vurder_ferie.fagmiljo, (select auth.uid())), vurdert_kl = now()
    where x.id = v.id
    returning * into v;
  end if;
  return personal.ferievurdering_json(v);
exception when unique_violation then
  raise exception 'Vurderingen er endret av en annen siden den ble hentet. Hent den på nytt.' using errcode = 'PT409';
end;
$$;

comment on function public.personal_vurder_ferie(uuid, uuid, text, date, date, jsonb, integer) is
  'Lagrer den foreløpige vurderingen av et ferieønske mot revisjonen klienten så (docs/personal.md §6.6).';

-- --- 6. Bekreftelsen ------------------------------------------------------------------

-- Skriver endringer i kalenderen etter kontrollen i en kommando, gjennom de
-- samme stiene som `public.personal_endre_kalender`: låsene, radene,
-- kladdcellene som går ut, og normaliseringen av periodene. Endringene er i
-- registreringsformen (`oppforing` og `revisjon`).
create function personal.skriv_kalender_internt(fagmiljo uuid, endringer jsonb)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  k uuid;
  p record;
begin
  if coalesce(jsonb_array_length(endringer), 0) = 0 then
    return;
  end if;
  perform personal.krev_ulike_endringer(endringer);
  perform personal.las_oppsett(skriv_kalender_internt.fagmiljo);
  perform personal.las_dag(skriv_kalender_internt.fagmiljo, s.d)
  from (select distinct (x ->> 'dato')::date as d from jsonb_array_elements(endringer) x order by 1) s;
  select c.kladd_id into k from personal.kladdceller c
  join jsonb_array_elements(endringer) x on c.medarbeider_id = (x ->> 'medarbeider')::uuid and c.dato = (x ->> 'dato')::date
  where c.fagmiljo_id = skriv_kalender_internt.fagmiljo
  limit 1;
  if k is not null then
    perform personal.las_kladd(skriv_kalender_internt.fagmiljo);
  end if;
  perform personal.skriv_kalender_rader(skriv_kalender_internt.fagmiljo, endringer);
  if k is not null then
    delete from personal.kladdceller c using jsonb_array_elements(endringer) x
    where c.kladd_id = k and c.medarbeider_id = (x ->> 'medarbeider')::uuid and c.dato = (x ->> 'dato')::date
      and personal.i_konflikt(c);
    if found then
      perform personal.etter_kladdendring(k);
    end if;
  end if;
  for p in
    select (x ->> 'medarbeider')::uuid as medarbeider, min((x ->> 'dato')::date) as fra, max((x ->> 'dato')::date) as til
    from jsonb_array_elements(endringer) x
    group by 1
    order by 1
  loop
    perform personal.normaliser_perioder_kjerne(skriv_kalender_internt.fagmiljo, p.medarbeider, p.fra, p.til);
  end loop;
end;
$$;

-- Bekrefter vurderingene klienten viser (`[{id, revisjon}]`), alt eller
-- ingenting. Hver må være uendret og høre til et ønske som finnes med de
-- samme datoene (ellers PT409). Hver del med en vurdering blir et vedtak:
--
-- - godkjent: ønskedagene får feriestatusen (egenregistrert ferie står), og
--   datoene får godkjenningen;
-- - avvist: registreringene fjernes fra kalenderen, og medarbeideren får den
--   private markeringen.
--
-- Hvert vedtak får en beskjed til medarbeideren. Delene uten vurdering står
-- urørt. Samme `bekreftelse` to ganger gir det første svaret. Gir
-- `{godkjent, avvist, vedtak}` (antall deler og ID-ene til vedtakene).
create function public.personal_bekreft_ferie(fagmiljo uuid, bekreftelse uuid, vurderinger jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  aktor constant uuid := (select auth.uid());
  som uuid;
  innst jsonb;
  tidligere personal.feriebekreftelser;
  x jsonb;
  v personal.ferievurderinger;
  vs personal.ferievurderinger[] := '{}';
  del jsonb;
  dfra date;
  dtil date;
  status_i_art text;
  datoer date[];
  alle_datoer date[] := '{}';
  endringer jsonb := '[]';
  planer jsonb := '[]';
  pl jsonb;
  vid uuid;
  vedtak uuid[] := '{}';
  godkjent integer := 0;
  avvist integer := 0;
  resultat jsonb;
begin
  perform personal.krev_skrivetilgang(personal_bekreft_ferie.fagmiljo, 'view');
  perform personal.krev_ferieansvar(personal_bekreft_ferie.fagmiljo);
  if personal_bekreft_ferie.bekreftelse is null then
    raise exception 'Bekreftelsen mangler.' using errcode = '22023';
  end if;
  if jsonb_typeof(personal_bekreft_ferie.vurderinger) is distinct from 'array'
     or jsonb_array_length(personal_bekreft_ferie.vurderinger) not between 1 and 500
     or exists (
       select 1 from jsonb_array_elements(personal_bekreft_ferie.vurderinger) y
       where jsonb_typeof(y) is distinct from 'object' or jsonb_typeof(y -> 'id') is distinct from 'string'
         or (y ->> 'id') !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
         or not personal.er_heltall(y -> 'revisjon')
     ) then
    raise exception 'Vurderingene må være en liste med 1–500 vurderinger med ID og revisjon.' using errcode = '22023';
  end if;
  if (select count(distinct y ->> 'id') from jsonb_array_elements(personal_bekreft_ferie.vurderinger) y)
     <> jsonb_array_length(personal_bekreft_ferie.vurderinger) then
    raise exception 'Samme vurdering er med flere ganger.' using errcode = '22023';
  end if;

  -- Et nytt forsøk med den samme bekreftelsen gir det første svaret.
  perform pg_advisory_xact_lock(hashtextextended('personal.feriebekreftelse:' || personal_bekreft_ferie.bekreftelse::text, 0));
  select * into tidligere from personal.feriebekreftelser b where b.id = personal_bekreft_ferie.bekreftelse;
  if found then
    if tidligere.fagmiljo_id <> personal_bekreft_ferie.fagmiljo or tidligere.aktor is distinct from aktor then
      raise exception 'Bekreftelsen er brukt før.' using errcode = '22023';
    end if;
    return tidligere.svar;
  end if;

  innst := personal.ferieoppsett(personal_bekreft_ferie.fagmiljo);
  if innst is null then
    raise exception 'Fagmiljøet har ikke ferieplanlegging i oppsettet.' using errcode = '22023';
  end if;
  som := personal.meg(personal_bekreft_ferie.fagmiljo, aktor);
  -- Endringene fra fanen lager ingen oppfølgingssak (utløseren under).
  perform set_config('personal.ferievedtak', 'ja', true);

  -- Låsene i samme rekkefølge som en endring i kalenderen (oppsettet, datoene, så ønskene, i
  -- `personal.ferie_etter_dagendring`), så de aldri venter på hverandre i ring. Datoene er
  -- vurderingenes, som aldri endrer endene sine; en vurdering som er borte eller endret, stoppes under.
  select coalesce(array_agg(distinct g::date order by g::date), '{}') into alle_datoer
  from jsonb_array_elements(personal_bekreft_ferie.vurderinger) y
  join personal.ferievurderinger r on r.id = (y ->> 'id')::uuid and r.fagmiljo_id = personal_bekreft_ferie.fagmiljo
  cross join generate_series(r.fra, r.til, interval '1 day') g;
  perform personal.las_oppsett(personal_bekreft_ferie.fagmiljo);
  perform personal.las_dag(personal_bekreft_ferie.fagmiljo, d) from unnest(alle_datoer) d;
  -- Medarbeiderne i fast rekkefølge, så to bekreftelser ikke venter på hverandre.
  perform personal.las_ferieonsker(m.id)
  from (
    select distinct r.medarbeider_id as id
    from jsonb_array_elements(personal_bekreft_ferie.vurderinger) y
    join personal.ferievurderinger r on r.id = (y ->> 'id')::uuid
    order by 1
  ) m;

  for x in select y from jsonb_array_elements(personal_bekreft_ferie.vurderinger) y order by y ->> 'id' loop
    select * into v from personal.ferievurderinger r
    where r.id = (x ->> 'id')::uuid and r.fagmiljo_id = personal_bekreft_ferie.fagmiljo
    for update;
    if not found or v.revisjon <> (x ->> 'revisjon')::integer or not exists (
      select 1 from personal.ferieonsker(personal_bekreft_ferie.fagmiljo, v.medarbeider_id) w
      where w.art = v.art and w.fra = v.fra and w.til = v.til and w.datoer = v.datoer
    ) then
      raise exception 'Vurderingene er endret siden de ble hentet. Hent dem på nytt og bekreft igjen.' using errcode = 'PT409';
    end if;
    vs := vs || v;
  end loop;

  -- Planen per del: hvilke registreringer som endres, og datoene vedtaket gjelder.
  foreach v in array vs loop
    status_i_art := case v.art when 'onske' then innst ->> 'wishStatus' else innst ->> 'vacationStatus' end;
    for del in select d from jsonb_array_elements(v.deler) d loop
      continue when del ->> 'vurdering' is null;
      dfra := (del ->> 'fra')::date;
      dtil := (del ->> 'til')::date;
      datoer := array(
        select o.dato from personal.oppforinger o
        where o.medarbeider_id = v.medarbeider_id and o.status_id = status_i_art and o.dato between dfra and dtil
          and not exists (select 1 from personal.feriegodkjenninger g where g.medarbeider_id = o.medarbeider_id and g.dato = o.dato)
        order by o.dato);
      continue when cardinality(datoer) = 0;
      planer := planer || jsonb_build_array(jsonb_build_object(
        'vurdering', v.id, 'medarbeider', v.medarbeider_id, 'art', v.art, 'beslutning', case del ->> 'vurdering' when 'godkjenn' then 'godkjent' else 'avvist' end,
        'fra', datoer[1], 'til', datoer[cardinality(datoer)], 'datoer', to_jsonb(datoer)));
      -- Et ønske som godkjennes, får feriestatusen; det som avvises, fjernes. Egenregistrert ferie som godkjennes, står.
      if not (v.art = 'ferie' and del ->> 'vurdering' = 'godkjenn') then
        endringer := endringer || coalesce((
          select jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
              'medarbeider', o.medarbeider_id, 'dato', o.dato, 'oppforing', o.id, 'revisjon', o.revisjon,
              'status', case del ->> 'vurdering' when 'godkjenn' then innst ->> 'vacationStatus' end,
              'tid', case when del ->> 'vurdering' = 'godkjenn' and o.fra_min is not null then jsonb_build_object('start', o.fra_min, 'end', o.til_min) end,
              'merknad', case when del ->> 'vurdering' = 'godkjenn' then o.merknad end,
              'laast', case when del ->> 'vurdering' = 'godkjenn' then o.laast end)) || jsonb_build_object('status',
                case del ->> 'vurdering' when 'godkjenn' then to_jsonb(innst ->> 'vacationStatus') else 'null'::jsonb end,
                'revisjon', o.revisjon)
            order by o.dato)
          from personal.oppforinger o
          where o.medarbeider_id = v.medarbeider_id and o.status_id = status_i_art and o.dato = any (datoer)
        ), '[]'::jsonb);
      end if;
    end loop;
  end loop;

  -- Godkjenningene først; så avvisningene, som loggen merker (`ferieavslag`, avsnitt 7b).
  perform personal.skriv_kalender_internt(personal_bekreft_ferie.fagmiljo, (
    select coalesce(jsonb_agg(e order by n), '[]'::jsonb) from jsonb_array_elements(endringer) with ordinality y (e, n) where e -> 'status' <> 'null'::jsonb));
  perform set_config('personal.opphav', 'ferieavslag', true);
  perform personal.skriv_kalender_internt(personal_bekreft_ferie.fagmiljo, (
    select coalesce(jsonb_agg(e order by n), '[]'::jsonb) from jsonb_array_elements(endringer) with ordinality y (e, n) where e -> 'status' = 'null'::jsonb));
  perform set_config('personal.opphav', '', true);

  insert into personal.feriebekreftelser (id, fagmiljo_id, aktor, svar)
  values (personal_bekreft_ferie.bekreftelse, personal_bekreft_ferie.fagmiljo, aktor, '{}');

  for pl in select y from jsonb_array_elements(planer) y loop
    insert into personal.ferievedtak (fagmiljo_id, medarbeider_id, bekreftelse_id, art, beslutning, fra, til, datoer, vedtatt_av, vedtatt_som)
    values (personal_bekreft_ferie.fagmiljo, (pl ->> 'medarbeider')::uuid, personal_bekreft_ferie.bekreftelse, pl ->> 'art', pl ->> 'beslutning',
      (pl ->> 'fra')::date, (pl ->> 'til')::date, array(select d::date from jsonb_array_elements_text(pl -> 'datoer') d), aktor, som)
    returning id into vid;
    vedtak := vedtak || vid;
    if pl ->> 'beslutning' = 'godkjent' then
      godkjent := godkjent + 1;
      insert into personal.feriegodkjenninger (medarbeider_id, dato, fagmiljo_id, vedtak_id)
      select (pl ->> 'medarbeider')::uuid, d::date, personal_bekreft_ferie.fagmiljo, vid
      from jsonb_array_elements_text(pl -> 'datoer') d
      on conflict (medarbeider_id, dato) do update set vedtak_id = excluded.vedtak_id;
    else
      avvist := avvist + 1;
      insert into personal.ferieavslag (vedtak_id, fagmiljo_id, medarbeider_id, datoer)
      values (vid, personal_bekreft_ferie.fagmiljo, (pl ->> 'medarbeider')::uuid, array(select d::date from jsonb_array_elements_text(pl -> 'datoer') d));
    end if;
    insert into personal.feriebeskjeder (fagmiljo_id, medarbeider_id, vedtak_id, beslutning)
    values (personal_bekreft_ferie.fagmiljo, (pl ->> 'medarbeider')::uuid, vid, pl ->> 'beslutning');
  end loop;

  delete from personal.ferievurderinger r where r.id = any (array(select (y ->> 'id')::uuid from jsonb_array_elements(personal_bekreft_ferie.vurderinger) y));

  resultat := jsonb_build_object('godkjent', godkjent, 'avvist', avvist, 'vedtak', to_jsonb(vedtak));
  update personal.feriebekreftelser b set svar = resultat where b.id = personal_bekreft_ferie.bekreftelse;
  return resultat;
end;
$$;

comment on function public.personal_bekreft_ferie(uuid, uuid, jsonb) is
  'Bekrefter de foreløpige vurderingene samlet, alt eller ingenting, én gang per bekreftelse (docs/personal.md §6.6).';

-- --- 7. Godkjente datoer og vurderinger etter endringer i kalenderen -------------------

-- Etter en endring i dagen hos medarbeideren (ved slutten av transaksjonen):
--
-- 1. En godkjent dato uten feriestatusen mister godkjenningen. Er datoen i dag
--    eller senere, og endringen ikke kom fra fanen Ferie, samles den i en
--    oppfølgingssak for vedtaket i transaksjonen. Gjorde en ferieansvarlig
--    endringen i kalenderen, er saken avklart med en gang. En medarbeider som
--    ikke er aktiv på datoen, får ingen sak.
-- 2. Vurderingene av ønsker som ikke lenger finnes med de samme datoene, går
--    bort (nullstilles).
create function personal.ferie_etter_dagendring(fagmiljo uuid, medarbeider uuid, dato date)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  innst constant jsonb := personal.ferieoppsett(ferie_etter_dagendring.fagmiljo);
  g personal.feriegodkjenninger;
  m personal.medarbeidere;
  aktor constant uuid := (select auth.uid());
  avklart boolean;
begin
  if innst is null then
    return;
  end if;
  select * into g from personal.feriegodkjenninger x
  where x.medarbeider_id = ferie_etter_dagendring.medarbeider and x.dato = ferie_etter_dagendring.dato
  for update;
  if found and not exists (
    select 1 from personal.oppforinger o
    where o.medarbeider_id = ferie_etter_dagendring.medarbeider and o.dato = ferie_etter_dagendring.dato
      and o.status_id = innst ->> 'vacationStatus'
  ) then
    delete from personal.feriegodkjenninger x where x.medarbeider_id = g.medarbeider_id and x.dato = g.dato;
    select * into m from personal.medarbeidere x where x.id = g.medarbeider_id;
    if coalesce(current_setting('personal.ferievedtak', true), '') <> 'ja'
       and g.dato >= personal.i_dag(g.fagmiljo_id)
       and personal.aktiv_paa(m, g.dato) then
      avklart := aktor is not null and personal.er_ferieansvarlig(g.fagmiljo_id, aktor);
      insert into personal.feriesaker as s (fagmiljo_id, medarbeider_id, vedtak_id, fjernet, endret_av, avklart_kl, avklart_av)
      values (g.fagmiljo_id, g.medarbeider_id, g.vedtak_id, array[g.dato], aktor,
        case when avklart then now() end, case when avklart then aktor end)
      on conflict on constraint feriesaker_en_per_transaksjon do update
      set fjernet = array(select distinct u from unnest(s.fjernet || excluded.fjernet) u order by 1);
    end if;
  end if;

  if exists (
    select 1 from personal.ferievurderinger r
    where r.medarbeider_id = ferie_etter_dagendring.medarbeider
      and ferie_etter_dagendring.dato between r.fra - 31 and r.til + 31
  ) then
    perform personal.las_ferieonsker(ferie_etter_dagendring.medarbeider);
    delete from personal.ferievurderinger r
    where r.medarbeider_id = ferie_etter_dagendring.medarbeider
      and ferie_etter_dagendring.dato between r.fra - 31 and r.til + 31
      and not exists (
        select 1 from personal.ferieonsker(ferie_etter_dagendring.fagmiljo, ferie_etter_dagendring.medarbeider) w
        where w.art = r.art and w.fra = r.fra and w.til = r.til and w.datoer = r.datoer);
  end if;
end;
$$;

create function personal.ferie_etter_endring()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op <> 'INSERT' then
    perform personal.ferie_etter_dagendring(old.fagmiljo_id, old.medarbeider_id, old.dato);
  end if;
  if tg_op = 'INSERT' or new.dato <> old.dato or new.medarbeider_id <> old.medarbeider_id then
    perform personal.ferie_etter_dagendring(new.fagmiljo_id, new.medarbeider_id, new.dato);
  end if;
  return null;
end;
$$;

create constraint trigger oppforinger_ferie_ny after insert on personal.oppforinger
deferrable initially deferred
for each row execute function personal.ferie_etter_endring();

create constraint trigger oppforinger_ferie_endret after update on personal.oppforinger
deferrable initially deferred
for each row
when (new.status_id is distinct from old.status_id or new.dato is distinct from old.dato or new.medarbeider_id is distinct from old.medarbeider_id)
execute function personal.ferie_etter_endring();

create constraint trigger oppforinger_ferie_slettet after delete on personal.oppforinger
deferrable initially deferred
for each row execute function personal.ferie_etter_endring();

-- --- 7b. Avslagene i historikken ------------------------------------------------------

-- En avvisning fjerner ønsket fra kalenderen. Loggen merker fjerningen
-- (`opphav` `ferieavslag`), og historikken, opphavet og gjenopprettingen
-- (`personal.synlige_endringer`) viser hele registreringen som ble avvist,
-- fra den ble lagt inn til den ble fjernet, bare for de ferieansvarlige. For
-- alle andre har den aldri stått der, så avslaget ses ikke og kan ikke
-- gjenopprettes (kontrakten §8). Eldre loggrader uten registreringens ID
-- følger medarbeideren, datoen og statusen.

alter table personal.endringer drop constraint endringer_opphav;
alter table personal.endringer add constraint endringer_opphav
  check (opphav in ('fordeling', 'aktivitet', 'gjentakelse', 'system', 'ferieavslag'));

create index endringer_ferieavslag_idx on personal.endringer (fagmiljo_id) where opphav = 'ferieavslag';

-- Som 20261217233000_personal_flere_statuser_historikk.sql, med `ferieavslag`.
create or replace function personal.logg_oppforing()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  rad personal.oppforinger := coalesce(new, old);
  foer jsonb := case when tg_op <> 'INSERT' then personal.loggrad(old) end;
  etter jsonb := case when tg_op <> 'DELETE' then personal.loggrad(new) end;
  bruker constant uuid := (select auth.uid());
  publiserer constant text := nullif(current_setting('personal.publiserer', true), '');
  opphav text;
begin
  if foer is distinct from etter then
    opphav := case
      -- Et ferieønske (eller egenregistrert ferie) som fjernes fordi det er avvist (`personal_bekreft_ferie`).
      when tg_op = 'DELETE' and current_setting('personal.opphav', true) = 'ferieavslag'
        and old.status_id in (
          select personal.ferieoppsett(old.fagmiljo_id) ->> 'wishStatus'
          union all select personal.ferieoppsett(old.fagmiljo_id) ->> 'vacationStatus'
        ) then 'ferieavslag'
      when tg_op <> 'DELETE' and publiserer is not null and exists (
        select 1 from personal.kladdceller c
        where c.kladd_id = publiserer::uuid and c.medarbeider_id = rad.medarbeider_id and c.dato = rad.dato and c.fra_forslag
      ) then 'fordeling'
      when tg_op <> 'DELETE' and new.aktivitet_rot is not null then 'aktivitet'
      when tg_op <> 'DELETE' and new.serie is not null
        and (bruker is null or current_setting('personal.opphav', true) = 'gjentakelse') then 'gjentakelse'
      when bruker is null then 'system'
    end;
    insert into personal.endringer (fagmiljo_id, medarbeider_id, dato, aktor, aktor_medarbeider, opphav, foer, etter, oppforing_id)
    values (rad.fagmiljo_id, rad.medarbeider_id, rad.dato, bruker,
      case when bruker is not null then personal.meg(rad.fagmiljo_id, bruker) end, opphav, foer, etter, rad.id);
  end if;
  return null;
end;
$function$
;

-- Som 20261217233000_personal_flere_statuser_historikk.sql, uten de avviste registreringene for andre enn de ferieansvarlige.
create or replace function personal.synlige_endringer(fagmiljo uuid, med_fritak boolean)
returns table (id bigint, medarbeider_id uuid, dato date, kl timestamptz, aktor uuid, aktor_medarbeider uuid, opphav text, foer jsonb, etter jsonb, oppforing_id uuid)
language sql
stable
as $$
  with avvist as (
    select a.oppforing_id, a.medarbeider_id, a.dato, a.foer ->> 'status' as status
    from personal.endringer a
    where a.fagmiljo_id = synlige_endringer.fagmiljo and a.opphav = 'ferieavslag'
      and not personal.er_ferieansvarlig(synlige_endringer.fagmiljo, (select auth.uid()))
  )
  select x.id, x.medarbeider_id, x.dato, x.kl, x.aktor, x.aktor_medarbeider, x.opphav, x.foer, x.etter, x.oppforing_id
  from (
    select e.id, e.medarbeider_id, e.dato, e.kl, e.aktor, e.aktor_medarbeider, e.opphav,
      case when synlige_endringer.med_fritak then e.foer else e.foer - 'fritak' end as foer,
      case when synlige_endringer.med_fritak then e.etter else e.etter - 'fritak' end as etter,
      e.oppforing_id
    from personal.endringer e
    where e.fagmiljo_id = synlige_endringer.fagmiljo
      and not exists (
        select 1 from avvist a
        where a.oppforing_id = e.oppforing_id
           or (e.oppforing_id is null and a.medarbeider_id = e.medarbeider_id and a.dato = e.dato
               and a.status in (e.foer ->> 'status', e.etter ->> 'status'))
      )
  ) x
  where x.foer is distinct from x.etter
$$;

revoke all on function personal.synlige_endringer(uuid, boolean) from public, anon, authenticated, service_role;

-- --- 8. Dørklokken ---------------------------------------------------------------------

alter table public.personal_klokker drop constraint personal_klokker_slag;
alter table public.personal_klokker add constraint personal_klokker_slag check (
  slag in ('kalender', 'fritak', 'kladd', 'serier', 'aktiviteter', 'ferie')
  and (maned is not null or slag <> 'fritak')
  and (maned is null or slag not in ('kladd', 'serier', 'aktiviteter', 'ferie'))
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
    or (slag = 'ferie' and fagmiljo_id = any ((select public.mine_personalfagmiljoer('manageVacation'))::uuid[]))
  )
);

-- Dørklokken `ferie` ringer når vurderingene, vedtakene, sakene eller de
-- ferieansvarlige endres (endringene i kalenderen ringer `kalender`).
create function personal.klokke_ferie()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  f uuid[] := '{}';
begin
  if tg_op <> 'DELETE' then
    f := f || (select array_agg(distinct n.fagmiljo_id) from nye n);
  end if;
  if tg_op <> 'INSERT' then
    f := f || (select array_agg(distinct g.fagmiljo_id) from gamle g);
  end if;
  perform personal.ring_klokker(f, '{}', 'ferie');
  return null;
end;
$$;

do $$
declare
  t text;
begin
  foreach t in array array['ferievurderinger', 'ferievedtak', 'feriesaker', 'ferieansvarlige'] loop
    execute format('create trigger %1$s_klokke_ny after insert on personal.%1$s referencing new table as nye for each statement execute function personal.klokke_ferie()', t);
    execute format('create trigger %1$s_klokke_endret after update on personal.%1$s referencing old table as gamle new table as nye for each statement execute function personal.klokke_ferie()', t);
    execute format('create trigger %1$s_klokke_slettet after delete on personal.%1$s referencing old table as gamle for each statement execute function personal.klokke_ferie()', t);
  end loop;
end;
$$;

-- --- 9. Rettighetene ------------------------------------------------------------------

revoke all on all tables in schema personal from public, anon, authenticated, service_role;
revoke all on all functions in schema personal from public, anon, authenticated, service_role;

revoke all on function public.personal_ferieansvarlige(uuid) from public, anon, authenticated, service_role;
revoke all on function public.personal_sett_ferieansvarlig(uuid, uuid, boolean) from public, anon, authenticated, service_role;
revoke all on function public.personal_ferie(uuid) from public, anon, authenticated, service_role;
revoke all on function public.personal_vurder_ferie(uuid, uuid, text, date, date, jsonb, integer) from public, anon, authenticated, service_role;
revoke all on function public.personal_bekreft_ferie(uuid, uuid, jsonb) from public, anon, authenticated, service_role;
grant execute on function public.personal_ferieansvarlige(uuid) to authenticated;
grant execute on function public.personal_sett_ferieansvarlig(uuid, uuid, boolean) to authenticated;
grant execute on function public.personal_ferie(uuid) to authenticated;
grant execute on function public.personal_vurder_ferie(uuid, uuid, text, date, date, jsonb, integer) to authenticated;
grant execute on function public.personal_bekreft_ferie(uuid, uuid, jsonb) to authenticated;
