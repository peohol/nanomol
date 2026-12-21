-- Personal: vaktforespørsler, «Gi bort vakten» og «Bytt vakt» (Peder
-- 21.12.2026, #1242; varslene i Dev #1243; docs/personal.md §6.7,
-- docs/personal-database.md «Vaktforespørslene»).
--
-- 1. Funksjonen `personal-vaktforesporsler` i katalogen, uten godkjenning
--    for noe fagmiljø.
-- 2. Dev (#1243): et formål for varsler på enheten kan være obligatorisk
--    (`obligatorisk`: står alltid på, er ikke et valg), og en kø for e-post
--    til medlemmene med de samme kontrollene rett før utsending.
-- 3. Tabellene: forespørslene, mottakerne mens forespørselen er aktiv,
--    vaktene som er bundet av en aktiv forespørsel, tidspunktene for mottatte
--    forespørsler (30 dager, til rangeringen) og dørklokken per medarbeider.
-- 4. Opphavet `vaktforesporsel` i endringsloggen, uten det vanlige
--    endringsvarselet i tillegg (B10).
-- 5. Grunnlaget for kalenderen kan bygges for serveren uten innlogget
--    bruker (`personal.grunnlag_json`), og oppsettet kan ha valget
--    «Skjerm fra vaktforespørsler» (`shieldsFromRequests`).
-- 6. Hjelpefunksjonene, kallene for nettleseren og for serveren, og utløseren
--    som avslutter eller vurderer forespørsler på nytt når kalenderen endres.
--
-- Hvem som spørres, svarfristene og om et bytte er lovlig, regnes i
-- `_delt/personal/vaktforesporsler.ts` på serveren (`api/personal-vaktforesporsler.js`),
-- med vaktfritaket. Databasen holder tilstanden, kontrollerer tilgangen,
-- revisjonene og fristene, og skriver kalenderen med de samme reglene og
-- låsene som alle andre endringer (`personal.skriv_kalender_rader`).
--
-- Tilbakeføring: slå av funksjonen i fagmiljøet (Administrasjon → Funksjoner).
-- Forespørslene som er aktive, står til fristen og avsluttes da som ellers.

-- --- 1. Funksjonen i katalogen --------------------------------------------------------

do $$
begin
  perform set_config('ousfar.tilgangsgrunn', '#1242: vaktforespørsler i personalkalenderen føres inn i katalogen, uten godkjenning for noe fagmiljø', true);
  insert into public.funksjoner (nokkel, navn, beskrivelse) values (
    'personal-vaktforesporsler',
    'Vaktforespørsler i personalkalenderen',
    'Medarbeiderne kan gi bort og bytte egne publiserte vakter med en forespørsel som en kollega godtar (Nanomol Personal). Krever også funksjonen personal. Kan bare prøves ut i testmiljøer til den er godkjent for et fagmiljø (docs/personal.md §6.7).'
  );
  perform set_config('ousfar.tilgangsgrunn', '', true);
end;
$$;

-- --- 2. Dev: obligatoriske formål og e-post ---------------------------------------------

alter table intern.enhetsvarselformal add column obligatorisk boolean not null default false;
-- validerer-eksisterende-rader: kolonnen er ny i denne fila, alle rader har standardverdien (false)
alter table intern.enhetsvarselformal add constraint enhetsvarselformal_obligatorisk check (not obligatorisk or standard);

comment on column intern.enhetsvarselformal.obligatorisk is
  'Formålet står alltid på og er ikke et valg i innstillingene (#1243). Enheten, medlemskapet, funksjonen og kontrollen gjelder som ellers.';

create or replace function intern.enhetsvarselvalg_pa(formal text, bruker uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(
    (select true from intern.enhetsvarselformal f where f.formal = enhetsvarselvalg_pa.formal and f.obligatorisk),
    (select v.pa from public.enhetsvarselvalg v where v.bruker_id = enhetsvarselvalg_pa.bruker and v.formal = enhetsvarselvalg_pa.formal),
    (select f.standard from intern.enhetsvarselformal f where f.formal = enhetsvarselvalg_pa.formal),
    false
  )
$$;

-- Et obligatorisk formål er ikke et valg: det vises ikke blant valgene og kan ikke settes.
create or replace function public.mine_enhetsvarselformal()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform intern.krev_aktivt_medlemskap();
  return coalesce((
    select jsonb_agg(
      jsonb_build_object('formal', f.formal, 'pa', intern.enhetsvarselvalg_pa(f.formal, (select auth.uid())))
      order by f.rekkefolge
    )
    from intern.enhetsvarselformal f
    where not f.obligatorisk and intern.har_enhetsvarselformal(f.formal, (select auth.uid()))
  ), '[]'::jsonb);
end;
$$;

create or replace function public.sett_enhetsvarselvalg(formal text, pa boolean)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  aktor uuid := (select auth.uid());
begin
  perform intern.krev_aktivt_medlemskap();
  if aktor is null or pa is null or not intern.har_enhetsvarselformal(sett_enhetsvarselvalg.formal, aktor)
     or exists (select 1 from intern.enhetsvarselformal f where f.formal = sett_enhetsvarselvalg.formal and f.obligatorisk) then
    raise exception 'Finnes ikke.' using errcode = 'P0002';
  end if;
  insert into public.enhetsvarselvalg as v (bruker_id, formal, pa)
  values (aktor, sett_enhetsvarselvalg.formal, sett_enhetsvarselvalg.pa)
  on conflict on constraint enhetsvarselvalg_pkey do update
    set pa = excluded.pa, endret_kl = now()
    where v.pa is distinct from excluded.pa;
end;
$$;

-- Kontrollen for et varsel, uavhengig av hvordan det sendes (på enheten eller som e-post).
create function intern.varsel_tillatt(formal text, bruker uuid, nokkel text, data jsonb, fagmiljo uuid)
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  f intern.enhetsvarselformal;
  svar boolean;
begin
  select * into f from intern.enhetsvarselformal x where x.formal = varsel_tillatt.formal;
  if not found
    or not intern.har_aktivt_medlemskap(varsel_tillatt.bruker)
    or not intern.enhetsvarselvalg_pa(varsel_tillatt.formal, varsel_tillatt.bruker)
    or (f.funksjon is not null and not intern.funksjon_tilgjengelig(f.funksjon, varsel_tillatt.fagmiljo, varsel_tillatt.bruker)) then
    return false;
  end if;
  if f.tilgang is not null then
    execute format('select %s($1)', f.tilgang::regproc) into svar using varsel_tillatt.bruker;
    if not coalesce(svar, false) then
      return false;
    end if;
  end if;
  if f.kontroll is not null then
    execute format('select %s($1, $2, $3, $4)', f.kontroll::regproc) into svar
      using varsel_tillatt.bruker, varsel_tillatt.nokkel, varsel_tillatt.data, varsel_tillatt.fagmiljo;
    return coalesce(svar, false);
  end if;
  return true;
exception when others then
  raise warning 'varsel_tillatt: %', sqlstate;
  return false;
end;
$$;

revoke all on function intern.varsel_tillatt(text, uuid, text, jsonb, uuid) from public, anon, authenticated, service_role;

create or replace function intern.enhetsvarsel_tillatt(v intern.enhetsvarsler)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select intern.varsel_tillatt(v.formal, v.bruker_id, v.nokkel, v.data, v.fagmiljo_id)
$$;

-- E-postkøen: én e-post per formål, mottaker og nøkkel. Nøkkelen er også
-- nøkkelen hos e-posttjenesten (`Idempotency-Key`), så et nytt forsøk aldri
-- gir to. Innholdet kommer fra eierprosjektets funksjoner, aldri fra
-- nettleseren; teksten skal ikke ha andres navn, fravær eller grunner.
create table intern.epostko (
  id uuid primary key default gen_random_uuid(),
  formal text not null references intern.enhetsvarselformal (formal) on delete cascade,
  bruker_id uuid not null references public.profiles (id) on delete cascade,
  nokkel text not null,
  fagmiljo_id uuid references public.fagmiljoer (id) on delete cascade,
  emne text not null,
  tekst text not null,
  lenketekst text not null,
  sti text not null,
  data jsonb not null default '{}',
  opprettet_kl timestamptz not null default now(),
  senest_kl timestamptz not null,
  neste_kl timestamptz not null default now(),
  forsok smallint not null default 0,
  ferdig_kl timestamptz,
  utfall text,
  constraint epostko_nokkel unique (formal, bruker_id, nokkel),
  constraint epostko_nokkel_form check (char_length(nokkel) between 1 and 200 and nokkel ~ '^[A-Za-z0-9:_.-]+$'),
  constraint epostko_emne check (emne = btrim(emne) and char_length(emne) between 1 and 120),
  constraint epostko_tekst check (tekst = btrim(tekst) and char_length(tekst) between 1 and 1000),
  constraint epostko_lenketekst check (lenketekst = btrim(lenketekst) and char_length(lenketekst) between 1 and 60),
  constraint epostko_sti check (sti ~ intern.enhetsvarsler_sti() and char_length(sti) <= 300),
  constraint epostko_data check (jsonb_typeof(data) = 'object' and octet_length(data::text) <= 2000),
  constraint epostko_utfall check (utfall is null or utfall in ('sendt', 'stoppet', 'feilet', 'utlopt'))
);

create index epostko_neste_idx on intern.epostko (neste_kl) where ferdig_kl is null;

comment on table intern.epostko is
  'E-post til medlemmene fra eierprosjektenes funksjoner (#1243), sendt av serveren med de samme kontrollene som varslene på enheten rett før utsending. Se docs/enhetsvarsler.md, «E-post».';

revoke all on intern.epostko from public, anon, authenticated, service_role;

-- Legger e-poster i køen, eller lar en som alt står der, stå (samme nøkkel).
create function intern.legg_i_epostko(formal text, eposter jsonb)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  n integer;
begin
  if pg_catalog.jsonb_typeof(eposter) is distinct from 'array' then
    raise exception 'E-postene må være en liste.' using errcode = '22023';
  end if;
  perform intern.krev_uten_personnummer(concat_ws(' ', e ->> 'emne', e ->> 'tekst', e ->> 'lenketekst'))
  from jsonb_array_elements(eposter) e;
  insert into intern.epostko (formal, bruker_id, nokkel, fagmiljo_id, emne, tekst, lenketekst, sti, data, senest_kl)
  select legg_i_epostko.formal, (e ->> 'bruker')::uuid, e ->> 'nokkel', (e ->> 'fagmiljo')::uuid, e ->> 'emne', e ->> 'tekst',
    e ->> 'lenketekst', e ->> 'sti', coalesce(e -> 'data', '{}'::jsonb),
    coalesce((e ->> 'senest')::timestamptz, now() + interval '1 day')
  from jsonb_array_elements(eposter) e
  on conflict on constraint epostko_nokkel do nothing;
  get diagnostics n = row_count;
  return n;
end;
$$;

revoke all on function intern.legg_i_epostko(text, jsonb) from public, anon, authenticated, service_role;

-- Fjerner e-poster som ikke er sendt ennå, med nøkkelen.
create function intern.avlys_eposter(formal text, nokler text[], bruker uuid default null)
returns void
language sql
security definer
set search_path = ''
as $$
  update intern.epostko e set ferdig_kl = now(), utfall = 'stoppet'
  where e.formal = avlys_eposter.formal and e.nokkel = any (avlys_eposter.nokler) and e.ferdig_kl is null
    and (avlys_eposter.bruker is null or e.bruker_id = avlys_eposter.bruker)
$$;

revoke all on function intern.avlys_eposter(text, text[], uuid) from public, anon, authenticated, service_role;

-- Serveren henter e-postene som skal sendes nå, med adressen, etter
-- kontrollen. Hver holdes i fem minutter mens den sendes, så to utsendinger
-- aldri sender samme e-post samtidig. Det som ikke er tillatt lenger, eller
-- har passert fristen, blir ferdig uten å sendes. Ryddingen sletter det som
-- har vært ferdig i et døgn.
create function public.epost_hent()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  e intern.epostko;
  adresse text;
  ut jsonb := '[]'::jsonb;
begin
  delete from intern.epostko x where x.ferdig_kl < now() - interval '1 day';
  update intern.epostko x set ferdig_kl = now(), utfall = 'utlopt' where x.ferdig_kl is null and x.senest_kl < now();
  for e in
    select * from intern.epostko x
    where x.ferdig_kl is null and x.neste_kl <= now() and x.forsok < 5
    order by x.neste_kl, x.id
    limit 50
    for update skip locked
  loop
    select u.email into adresse from auth.users u where u.id = e.bruker_id;
    if adresse is null or adresse !~ '^[^@\s]+@[^@\s]+$'
       or not intern.varsel_tillatt(e.formal, e.bruker_id, e.nokkel, e.data, e.fagmiljo_id) then
      update intern.epostko x set ferdig_kl = now(), utfall = 'stoppet' where x.id = e.id;
    else
      update intern.epostko x set forsok = x.forsok + 1, neste_kl = now() + interval '5 minutes' where x.id = e.id;
      ut := ut || jsonb_build_array(jsonb_build_object(
        'id', e.id, 'nokkel', e.formal || ':' || e.bruker_id || ':' || e.nokkel, 'til', adresse,
        'emne', e.emne, 'tekst', e.tekst, 'lenketekst', e.lenketekst, 'sti', e.sti));
    end if;
  end loop;
  -- Fem forsøk uten svar: gis opp.
  update intern.epostko x set ferdig_kl = now(), utfall = 'feilet' where x.ferdig_kl is null and x.forsok >= 5 and x.neste_kl <= now();
  return ut;
end;
$$;

-- Utfallet for hver e-post: `sendt`, eller en midlertidig feil (prøves igjen etter 1, 4, 9 … minutter).
create function public.epost_kvitter(utfall jsonb)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  update intern.epostko e
  set ferdig_kl = case when u.sendt then now() end,
      utfall = case when u.sendt then 'sendt' end,
      neste_kl = case when u.sendt then e.neste_kl else now() + (e.forsok * e.forsok) * interval '1 minute' end
  from jsonb_to_recordset(epost_kvitter.utfall) u (id uuid, sendt boolean)
  where e.id = u.id and e.ferdig_kl is null;
end;
$$;

revoke all on function public.epost_hent() from public, anon, authenticated, service_role;
revoke all on function public.epost_kvitter(jsonb) from public, anon, authenticated, service_role;
grant execute on function public.epost_hent() to service_role;
grant execute on function public.epost_kvitter(jsonb) to service_role;

-- Om det er noe å sende: én liten spørring mot indeksen, til klokken.
create function public.epost_klar()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (select 1 from intern.epostko x where x.ferdig_kl is null and x.neste_kl <= now())
$$;

revoke all on function public.epost_klar() from public, anon, authenticated, service_role;
grant execute on function public.epost_klar() to service_role;

-- --- 3. Tabellene ---------------------------------------------------------------------

-- En forespørsel om å gi bort (`overtakelse`) eller bytte en egen, publisert
-- ordinær vakt. Datoen og statusen står i forespørselen, så den kan avsluttes
-- og forklares også når vakten er endret. Ingen begrunnelse, og ingenting om
-- hvem som er spurt (det står i mottakerne bare mens den er aktiv).
create table personal.vaktforesporsler (
  id uuid primary key default gen_random_uuid(),
  fagmiljo_id uuid not null references public.fagmiljoer (id) on delete cascade,
  art text not null,
  initiativtaker uuid not null,
  oppforing_id uuid not null,
  dato date not null,
  status_id text not null,
  motpart uuid,
  motpart_oppforing_id uuid,
  motpart_dato date,
  sluttfrist timestamptz not null,
  opprettet_kl timestamptz not null default now(),
  tilstand text not null default 'aktiv',
  avsluttet_kl timestamptz,
  -- Når serveren skal vurdere forespørselen på nytt (en mottaker som er skjermet nå, en endring i kalenderen).
  vurderes_kl timestamptz,
  -- Den som overtok vakten (`overtakelse`, `gjennomfort`), så hen får sin beskjed.
  overtatt_av uuid,
  constraint vaktforesporsler_art check (art in ('overtakelse', 'bytte')),
  constraint vaktforesporsler_tilstand check (tilstand in ('aktiv', 'gjennomfort', 'avslatt', 'utlopt', 'ingen', 'trukket', 'ugyldig')),
  constraint vaktforesporsler_avsluttet check ((tilstand = 'aktiv') = (avsluttet_kl is null)),
  constraint vaktforesporsler_bytte check ((art = 'bytte') = (motpart is not null and motpart_oppforing_id is not null and motpart_dato is not null)),
  constraint vaktforesporsler_initiativtaker foreign key (initiativtaker, fagmiljo_id) references personal.medarbeidere (id, fagmiljo_id) on delete cascade,
  constraint vaktforesporsler_motpart foreign key (motpart, fagmiljo_id) references personal.medarbeidere (id, fagmiljo_id) on delete cascade
);

create index vaktforesporsler_aktive_idx on personal.vaktforesporsler (fagmiljo_id) where tilstand = 'aktiv';
create index vaktforesporsler_vurderes_idx on personal.vaktforesporsler (vurderes_kl) where tilstand = 'aktiv';
create index vaktforesporsler_initiativtaker_idx on personal.vaktforesporsler (initiativtaker);
create index vaktforesporsler_avsluttet_idx on personal.vaktforesporsler (avsluttet_kl) where tilstand <> 'aktiv';

-- Mottakerne av en aktiv forespørsel: høyst én som har den nå
-- (`avsluttet is null`), og de som har hatt den, så ingen spørres to ganger.
-- Slettes når forespørselen avsluttes: etterpå står det ingen steder hvem som
-- ble spurt, sa nei eller ikke svarte.
create table personal.vaktforesporsel_mottakere (
  foresporsel_id uuid not null references personal.vaktforesporsler (id) on delete cascade,
  fagmiljo_id uuid not null,
  medarbeider_id uuid not null,
  spurt_kl timestamptz not null default now(),
  svarfrist timestamptz not null,
  vist_kl timestamptz,
  avsluttet text,
  primary key (foresporsel_id, medarbeider_id),
  constraint vaktforesporsel_mottakere_avsluttet check (avsluttet is null or avsluttet in ('avslatt', 'utlopt', 'uaktuell')),
  constraint vaktforesporsel_mottakere_medarbeider foreign key (medarbeider_id, fagmiljo_id) references personal.medarbeidere (id, fagmiljo_id) on delete cascade
);

create unique index vaktforesporsel_mottakere_en_aktiv on personal.vaktforesporsel_mottakere (foresporsel_id) where avsluttet is null;
create index vaktforesporsel_mottakere_medarbeider_idx on personal.vaktforesporsel_mottakere (medarbeider_id) where avsluttet is null;
create index vaktforesporsel_mottakere_frist_idx on personal.vaktforesporsel_mottakere (svarfrist) where avsluttet is null;

-- Vaktene en aktiv forespørsel binder, som utgangspunkt eller motpart: høyst
-- én aktiv forespørsel per vakt (primærnøkkelen).
create table personal.vaktforesporsel_vakter (
  oppforing_id uuid primary key,
  foresporsel_id uuid not null references personal.vaktforesporsler (id) on delete cascade
);

create index vaktforesporsel_vakter_foresporsel_idx on personal.vaktforesporsel_vakter (foresporsel_id);

-- Når hver medarbeider fikk en forespørsel om å overta en vakt, uten hvilken
-- vakt, fra hvem eller utfallet. Brukes bare til den midlertidige vekten i
-- rangeringen, og slettes etter 30 dager.
create table personal.mottatte_vaktforesporsler (
  id bigint generated always as identity primary key,
  fagmiljo_id uuid not null,
  medarbeider_id uuid not null,
  mottatt_kl timestamptz not null default now(),
  constraint mottatte_vaktforesporsler_medarbeider foreign key (medarbeider_id, fagmiljo_id) references personal.medarbeidere (id, fagmiljo_id) on delete cascade
);

create index mottatte_vaktforesporsler_idx on personal.mottatte_vaktforesporsler (fagmiljo_id, mottatt_kl);
create index mottatte_vaktforesporsler_medarbeider_idx on personal.mottatte_vaktforesporsler (medarbeider_id);

revoke all on personal.vaktforesporsler, personal.vaktforesporsel_mottakere, personal.vaktforesporsel_vakter, personal.mottatte_vaktforesporsler
  from public, anon, authenticated, service_role;

comment on table personal.vaktforesporsler is
  'Forespørslene om å gi bort eller bytte en egen publisert vakt (#1242, docs/personal.md §6.7). En avsluttet forespørsel slettes etter 30 dager.';
comment on table personal.vaktforesporsel_mottakere is
  'Mottakerne av en aktiv vaktforespørsel; slettes når forespørselen avsluttes (personvern, docs/personal.md §6.7).';
comment on table personal.mottatte_vaktforesporsler is
  'Tidspunktene for mottatte forespørsler om overtakelse, uten vakt, avsender eller utfall, til rangeringen; slettes etter 30 dager.';

-- Dørklokken per medarbeider: ringer når noe endres i forespørslene hen har
-- sendt eller fått, så appen henter dem på nytt på alle enhetene. Bare
-- medarbeideren selv (også med «Vis som» i et testmiljø) ser raden, så ingen
-- andre kan se at noen har fått en forespørsel.
create table public.personal_foresporselklokker (
  medarbeider_id uuid primary key,
  fagmiljo_id uuid not null references public.fagmiljoer (id) on delete cascade,
  siste_endring timestamptz not null default now(),
  constraint personal_foresporselklokker_medarbeider foreign key (medarbeider_id, fagmiljo_id) references personal.medarbeidere (id, fagmiljo_id) on delete cascade
);

alter table public.personal_foresporselklokker enable row level security;
revoke all on public.personal_foresporselklokker from public, anon, authenticated, service_role;
grant select on public.personal_foresporselklokker to authenticated;

-- Medarbeiderne den innloggede er i fagmiljøene med vaktforespørslene (`personal.meg`, også «Vis som»).
create function public.mine_vaktforesporselmedarbeidere()
returns uuid[]
language sql
stable
security definer
set search_path = ''
as $$
  select case
    when not intern.har_aktivt_medlemskap((select auth.uid())) then '{}'::uuid[]
    else coalesce((
      select array_agg(m order by m)
      from unnest((select public.mine_fagmiljoer_med_funksjon('personal-vaktforesporsler'))::uuid[]) f
      cross join lateral personal.meg(f, (select auth.uid())) m
      where m is not null
    ), '{}'::uuid[])
  end
$$;

revoke all on function public.mine_vaktforesporselmedarbeidere() from public, anon, authenticated, service_role;
grant execute on function public.mine_vaktforesporselmedarbeidere() to authenticated;

create policy "Medarbeideren ser sin egen dørklokke for vaktforespørslene" on public.personal_foresporselklokker
for select
to authenticated
using (medarbeider_id = any ((select public.mine_vaktforesporselmedarbeidere())::uuid[]));

-- Som på de andre tabellene nettleseren når (P2.0, 20261114103000).
create policy aktivt_medlemskap on public.personal_foresporselklokker as restrictive for all to authenticated
using ((select public.har_aktivt_medlemskap()))
with check ((select public.har_aktivt_medlemskap()));

alter publication supabase_realtime add table public.personal_foresporselklokker;

create function personal.ring_foresporsler(fagmiljo uuid, medarbeidere uuid[])
returns void
language sql
security definer
set search_path = ''
as $$
  insert into public.personal_foresporselklokker as k (medarbeider_id, fagmiljo_id)
  select distinct m, ring_foresporsler.fagmiljo from unnest(ring_foresporsler.medarbeidere) m where m is not null
  order by 1
  on conflict (medarbeider_id) do update set siste_endring = now()
  where k.xmin <> pg_current_xact_id()::xid
$$;

revoke all on function personal.ring_foresporsler(uuid, uuid[]) from public, anon, authenticated, service_role;

-- --- 4. Opphavet i endringsloggen -----------------------------------------------------

alter table personal.endringer drop constraint endringer_opphav;
-- validerer-eksisterende-rader: regelen før var strengere (samme liste uten «vaktforesporsel»), så alle rader består; ca. 4300 rader i produksjonen 21.12
alter table personal.endringer add constraint endringer_opphav
  check (opphav in ('fordeling', 'aktivitet', 'gjentakelse', 'system', 'ferieavslag', 'medlemskap', 'vaktforesporsel'));


-- Opphavet føres når forespørselen gjennomføres (`personal.opphav`).
create or replace function personal.logg_oppforing()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
declare
  rad personal.oppforinger := coalesce(new, old);
  foer jsonb := case when tg_op <> 'INSERT' then personal.loggrad(old) end;
  etter jsonb := case when tg_op <> 'DELETE' then personal.loggrad(new) end;
  bruker constant uuid := (select auth.uid());
  publiserer constant text := nullif(current_setting('personal.publiserer', true), '');
  tilbake constant jsonb := nullif(current_setting('personal.gir_tilbake', true), '')::jsonb;
  opphav text;
begin
  if foer is distinct from etter then
    opphav := case
      -- En overtakelse eller et bytte som en medarbeider har godtatt (`personal_godta_vaktforesporsel`, #1242).
      when current_setting('personal.opphav', true) = 'vaktforesporsel' then 'vaktforesporsel'
      -- En registrering som fjernes fordi medlemskapet avsluttes (`personal.avslutt_medarbeider`, #1114).
      when tg_op = 'DELETE' and current_setting('personal.opphav', true) = 'medlemskap' then 'medlemskap'
      -- Et ferieønske (eller egenregistrert ferie eller avspasering, #1236) som fjernes fordi det er avvist (`personal_bekreft_ferie`).
      when tg_op = 'DELETE' and current_setting('personal.opphav', true) = 'ferieavslag'
        and old.status_id = any (personal.ferie_statuser(personal.ferieoppsett(old.fagmiljo_id))) then 'ferieavslag'
      when tg_op <> 'DELETE' and publiserer is not null and exists (
        select 1 from personal.kladdceller c
        where c.kladd_id = publiserer::uuid and c.medarbeider_id = rad.medarbeider_id and c.dato = rad.dato and c.fra_forslag
      ) then 'fordeling'
      when tg_op <> 'DELETE' and new.aktivitet_rot is not null then 'aktivitet'
      when tg_op <> 'DELETE' and new.serie is not null
        and (bruker is null or current_setting('personal.opphav', true) = 'gjentakelse') then 'gjentakelse'
      when bruker is null then 'system'
    end;
    insert into personal.endringer (fagmiljo_id, medarbeider_id, dato, aktor, aktor_medarbeider, opphav, foer, etter, oppforing_id, gir_tilbake)
    values (rad.fagmiljo_id, rad.medarbeider_id, rad.dato, bruker,
      case when bruker is not null then personal.meg(rad.fagmiljo_id, bruker) end, opphav, foer, etter, rad.id,
      case when tg_op = 'INSERT' and tilbake is not null and new.aktivitet_rot is null then (
        select (t ->> 'oppforing')::uuid from jsonb_array_elements(tilbake) t
        where new.medarbeider_id = (t ->> 'medarbeider')::uuid and new.dato = (t ->> 'dato')::date and new.status_id = t ->> 'status'
        -- Flere like statuser samme dag (to møter): den med samme merknad og klokkeslett.
        order by new.merknad is not distinct from t -> 'foer' ->> 'merknad' desc,
          new.fra_min is not distinct from (t -> 'foer' -> 'tid' ->> 'start')::smallint desc
        limit 1) end);
  end if;
  return null;
end;
$function$;

-- Den som får vakten ved en forespørsel, får sitt eget varsel, ikke endringsvarselet i tillegg (B10).
create or replace function personal.varsler_ved_slutt()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
declare
  celler jsonb;
  r record;
begin
  with tatt as (
    delete from personal.varselko k where k.transaksjon = pg_current_xact_id()
    returning k.fagmiljo_id, k.medarbeider_id, k.dato, k.oppgave_endret, k.aktor
  )
  select jsonb_agg(to_jsonb(t)) into celler
  from tatt t
  where t.dato >= personal.i_dag(t.fagmiljo_id);
  if celler is null then
    return null;
  end if;

  for r in
    select k.fagmiljo_id, b.b, k.dato
    from jsonb_to_recordset(celler) k (fagmiljo_id uuid, medarbeider_id uuid, dato date, oppgave_endret boolean, aktor uuid)
    cross join lateral personal.varselmottakere(k.fagmiljo_id, k.medarbeider_id) b (b)
    group by k.fagmiljo_id, b.b, k.dato
    order by k.fagmiljo_id, b.b, k.dato
  loop
    perform personal.las_paaminnelser(r.fagmiljo_id, r.b, false);
    if exists (select 1 from personal.paaminnelser p where p.fagmiljo_id = r.fagmiljo_id and p.bruker_id = r.b) then
      perform personal.planlegg_paaminnelser(r.fagmiljo_id, r.b, r.dato);
    end if;
  end loop;

  for r in
    select k.fagmiljo_id, b.b, min(k.medarbeider_id::text)::uuid as medarbeider
    from jsonb_to_recordset(celler) k (fagmiljo_id uuid, medarbeider_id uuid, dato date, oppgave_endret boolean, aktor uuid)
    cross join lateral personal.varselmottakere(k.fagmiljo_id, k.medarbeider_id) b (b)
    where k.oppgave_endret and k.aktor is distinct from b.b and intern.enhetsvarselvalg_pa('kalenderendring', b.b)
      -- En vaktforespørsel som er gjennomført, har sine egne varsler (#1242), så ingen får to.
      and current_setting('personal.opphav', true) is distinct from 'vaktforesporsel'
    group by k.fagmiljo_id, b.b
    order by k.fagmiljo_id, b.b
  loop
    perform intern.planlegg_enhetsvarsler('kalenderendring', jsonb_build_array(personal.endringsvarsel(r.fagmiljo_id, r.b, r.medarbeider)));
  end loop;
  return null;
end;
$function$;

-- Grunnlaget for kalenderen for en gitt rolle og aktør, så serveren kan bygge det uten innlogget bruker
-- (`personal_vaktforesporsel_grunnlag`). `personal_grunnlag` og forslaget gir det samme som før.
create or replace function personal.grunnlag_json(fagmiljo uuid, r text, aktor uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $function$
begin
  return jsonb_build_object(
    'rolle', r,
    'grunnlagsklokke', personal.grunnlagsklokke(grunnlag_json.fagmiljo),
    'i_dag', personal.i_dag(grunnlag_json.fagmiljo),
    'publisertTil', personal.publisert_til(grunnlag_json.fagmiljo),
    'enhet', personal.enhet(grunnlag_json.fagmiljo),
    'testmiljo', (select f.testmiljo from public.fagmiljoer f where f.id = grunnlag_json.fagmiljo),
    'meg', personal.meg(grunnlag_json.fagmiljo, aktor),
    'simulering', personal.vis_som_json(grunnlag_json.fagmiljo, aktor),
    'regelsett', coalesce((
      select jsonb_agg(personal.regelsett(o) order by o.versjon)
      from personal.oppsett o where o.fagmiljo_id = grunnlag_json.fagmiljo
    ), '[]'::jsonb),
    'kategorier', coalesce((
      select jsonb_agg(jsonb_build_object('id', s.id, 'name', s.navn, 'short', s.navn) order by k.rekkefolge, s.rekkefolge, s.navn)
      from public.stillinger s join public.stillingskategorier k on k.id = s.kategori_id
    ), '[]'::jsonb),
    'medarbeidere', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', m.id,
        'navn', coalesce(m.syntetisk_navn, nullif(btrim(concat_ws(' ', p.first_name, p.last_name)), ''), p.username, 'Tidligere medarbeider'),
        'stilling', case
          when m.syntetisk_navn is not null then m.syntetisk_stilling_id
          -- En tidligere medarbeider: den siste stillingen kalenderen tok vare på (B9).
          when m.bruker_id is null then (
            select t.stilling_id from personal.tidligere_stillinger t where t.medarbeider_id = m.id order by t.fra desc limit 1
          )
          else p.stilling_id
        end,
        'syntetisk', m.syntetisk_navn is not null,
        'aktiv_fra', m.aktiv_fra,
        'aktiv_til', m.aktiv_til,
        'perioder', personal.perioder_json(m),
        'revisjon', m.revisjon,
        'vaktandel', coalesce((select v.plan from personal.vaktandeler v where v.medarbeider_id = m.id), '{"ordinary": [], "temporary": []}'::jsonb)
      )
      -- Profilbildet slik resten av appen viser det: stien i den private bøtta, som
      -- nettleseren bare får en lenke til når den ser profilen (§1.6). Bare for
      -- de aktive medlemmene i fagmiljøet (personal-design.md §3).
      || case when p.avatar_path is not null and exists (
        select 1 from public.medlemskap ms
        where ms.bruker_id = m.bruker_id and ms.fagmiljo_id = m.fagmiljo_id and ms.status = 'aktiv'
      ) then jsonb_build_object('bilde', jsonb_build_object('sti', p.avatar_path, 'endret', p.updated_at)) else '{}'::jsonb end
      || case when personal.kan(r, 'editCalendar') then jsonb_build_object('kvalifikasjoner', coalesce((
        select jsonb_agg(jsonb_build_object('status', k.status_id, 'fra', k.fra, 'til', k.til) order by k.status_id, k.fra)
        from personal.kvalifikasjoner k where k.medarbeider_id = m.id
      ), '[]'::jsonb), 'ny', personal.er_ny(m)) else '{}'::jsonb end
      order by coalesce(m.syntetisk_navn, p.first_name || ' ' || p.last_name), m.id)
      from personal.medarbeidere m
      left join public.profiles p on p.id = m.bruker_id
      where m.fagmiljo_id = grunnlag_json.fagmiljo
    ), '[]'::jsonb),
    'vaktplanansvarlige', coalesce((
      select jsonb_agg(jsonb_build_object(
        'bruker', v.bruker_id,
        'navn', coalesce(nullif(btrim(concat_ws(' ', p.first_name, p.last_name)), ''), p.username),
        'fra', v.fra
      ) order by p.first_name, p.last_name, v.bruker_id)
      from personal.vaktplanansvarlige v
      join public.profiles p on p.id = v.bruker_id
      where v.fagmiljo_id = grunnlag_json.fagmiljo and v.til is null
        and personal.er_vaktplanansvarlig(v.fagmiljo_id, v.bruker_id)
        and personal.reell_rolle(v.fagmiljo_id, v.bruker_id) is not null
    ), '[]'::jsonb),
    'ferieansvarlig', personal.er_ferieansvarlig(grunnlag_json.fagmiljo, aktor)
  );
end;
$function$;

revoke all on function personal.grunnlag_json(uuid, text, uuid) from public, anon, authenticated, service_role;

create or replace function public.personal_grunnlag(fagmiljo uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  return personal.grunnlag_json(personal_grunnlag.fagmiljo, personal.krev_tilgang(personal_grunnlag.fagmiljo, 'view'), (select auth.uid()));
end;
$$;

create or replace function personal.forslagsgrunnlag(fagmiljo uuid, fra date, til date)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $function$
begin
  if fra is null or til is null or til < fra or til - fra > 1500 then
    raise exception 'Tidsrommet for grunnlaget må ha en start og en slutt, høyst 1500 dager fra hverandre.' using errcode = '22023';
  end if;
  return jsonb_build_object(
    'grunnlag', (
      select x.g || jsonb_build_object('medarbeidere', coalesce((
        -- Profilbildet er bare visning: et nytt bilde gjør ikke forslaget foreldet.
        select jsonb_agg(m - 'bilde' order by n) from jsonb_array_elements(x.g -> 'medarbeidere') with ordinality e(m, n)
      ), '[]'::jsonb))
      from (select personal.grunnlag_json(forslagsgrunnlag.fagmiljo, 'planner', null)
        - array['rolle', 'meg', 'simulering', 'vaktplanansvarlige', 'testmiljo', 'ferieansvarlig'] as g) x
    ),
    'fra', forslagsgrunnlag.fra,
    'til', forslagsgrunnlag.til,
    'stillinger', coalesce((
      select jsonb_agg(jsonb_build_object('medarbeider', x.medarbeider, 'fra', x.fra, 'til', x.til, 'stilling', x.stilling_id)
        -- En stilling som er fjernet fra lista, står med navnet, så tidligere vekter står (#602).
        || case when x.fjernet then jsonb_build_object('fjernet', x.stilling) else '{}'::jsonb end
        order by x.medarbeider, x.fra)
      from (
        select m.id as medarbeider, s.fra, s.til, s.stilling_id, s.stilling, s.fjernet
        from personal.medarbeidere m
        join intern.stillingsperioder(
          array(select x.bruker_id from personal.medarbeidere x
                where x.fagmiljo_id = forslagsgrunnlag.fagmiljo and x.syntetisk_navn is null and x.bruker_id is not null),
          forslagsgrunnlag.fra, forslagsgrunnlag.til
        ) s on s.bruker_id = m.bruker_id
        where m.fagmiljo_id = forslagsgrunnlag.fagmiljo and m.syntetisk_navn is null
        union all
        -- Tidligere medarbeidere: stillingen kalenderen tok vare på (B9).
        select t.medarbeider_id, greatest(t.fra, forslagsgrunnlag.fra), least(t.til, forslagsgrunnlag.til), t.stilling_id,
          coalesce(st.navn, fj.navn), st.id is null and fj.id is not null
        from personal.tidligere_stillinger t
        join personal.medarbeidere m on m.id = t.medarbeider_id
        left join public.stillinger st on st.id = t.stilling_id
        left join intern.fjernede_stillinger fj on fj.id = t.stilling_id
        where m.fagmiljo_id = forslagsgrunnlag.fagmiljo and m.bruker_id is null and m.syntetisk_navn is null
          and t.fra <= forslagsgrunnlag.til and t.til >= forslagsgrunnlag.fra
      ) x
    ), '[]'::jsonb),
    'oppforinger', coalesce((
      select jsonb_agg(personal.oppforing_json(o, true) order by o.dato, o.medarbeider_id)
      from personal.oppforinger o
      where o.fagmiljo_id = forslagsgrunnlag.fagmiljo and o.dato between forslagsgrunnlag.fra and forslagsgrunnlag.til
    ), '[]'::jsonb)
  ) || personal.seriegrunnlag(forslagsgrunnlag.fagmiljo, forslagsgrunnlag.til);
end;
$function$;

-- Kontrollen av formen slik den var før valget om skjerming (#1243 legger det til i `personal.oppsettformfeil`).
create or replace function personal.oppsettformfeil_1243(regler jsonb)
returns text[]
language plpgsql
immutable
set search_path = ''
as $function$
declare
  feil text[];
  v jsonb;
  l jsonb;
  g jsonb;
  k text;
  id_form constant text := '^[a-z0-9]+(-[a-z0-9]+)*$';
  uuid_form constant text := '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$';
begin
  if jsonb_typeof(regler) is distinct from 'object' then
    return personal.oppsettformfeil_1028(regler);
  end if;
  feil := personal.oppsettformfeil_1028(regler - 'vacation' - 'staffingLevels');
  v := regler -> 'vacation';
  if v is not null and (jsonb_typeof(v) is distinct from 'object'
     or jsonb_typeof(v -> 'wishStatus') is distinct from 'string' or jsonb_typeof(v -> 'vacationStatus') is distinct from 'string'
     or (v ? 'changeNotice' and jsonb_typeof(v -> 'changeNotice') is distinct from 'string')
     or (v ? 'approvalStatuses' and (jsonb_typeof(v -> 'approvalStatuses') is distinct from 'array'
       or jsonb_array_length(v -> 'approvalStatuses') > 20
       or exists (select 1 from jsonb_array_elements(v -> 'approvalStatuses') x where jsonb_typeof(x) <> 'string')))
     or exists (select 1 from jsonb_object_keys(v) x where x not in ('wishStatus', 'vacationStatus', 'approvalStatuses', 'changeNotice'))) then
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
    select x #>> '{}' from jsonb_path_query(jsonb_build_array(v, l), 'strict $.**') x
    where jsonb_typeof(x) = 'string' and (x #>> '{}') !~ uuid_form
  loop
    if personal.ligner_fodselsnummer(k) then
      feil := feil || 'Oppsettet kan ikke inneholde tekst som ligner et fødselsnummer.'::text;
      exit;
    end if;
  end loop;
  return array(select distinct f from unnest(feil) f order by f);
end;
$function$;


revoke all on function personal.oppsettformfeil_1243(jsonb) from public, anon, authenticated, service_role;

-- --- 5. Grunnlaget og oppsettet ---------------------------------------------------------

-- Valget «Skjerm fra vaktforespørsler» (`shieldsFromRequests`) på en status:
-- ja eller nei (utelatt: nei). Kontrolleres her, og resten av statusen som før.
create or replace function personal.oppsettformfeil(regler jsonb)
returns text[]
language plpgsql
immutable
set search_path = ''
as $$
declare
  feil text[];
  s jsonb;
begin
  if jsonb_typeof(regler) is distinct from 'object' or jsonb_typeof(regler -> 'statuses') is distinct from 'array' then
    return personal.oppsettformfeil_1243(regler);
  end if;
  feil := personal.oppsettformfeil_1243(jsonb_set(regler, '{statuses}', (
    select coalesce(jsonb_agg(case when jsonb_typeof(x) = 'object' then x - 'shieldsFromRequests' else x end order by n), '[]'::jsonb)
    from jsonb_array_elements(regler -> 'statuses') with ordinality e (x, n))));
  for s in select x from jsonb_array_elements(regler -> 'statuses') x loop
    if jsonb_typeof(s) = 'object' and s ? 'shieldsFromRequests' and jsonb_typeof(s -> 'shieldsFromRequests') is distinct from 'boolean' then
      feil := feil || format('«%s» har ukjent valg for skjerming fra vaktforespørsler.', s ->> 'name');
    end if;
  end loop;
  return array(select distinct f from unnest(feil) f order by f);
end;
$$;


-- --- 6. Hjelpefunksjonene -------------------------------------------------------------

-- Fristen slik den vises: «onsdag 6. januar kl. 12.00», i fagmiljøets tidssone.
create function personal.fristtekst(fagmiljo uuid, kl timestamptz)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select personal.dagfrase((fristtekst.kl at time zone t.tz)::date, 99) || ' kl. ' || to_char(fristtekst.kl at time zone t.tz, 'HH24.MI')
  from (select coalesce((personal.gjeldende_oppsett(fristtekst.fagmiljo)).tidssone, 'Europe/Oslo') as tz) t
$$;

-- Vakten slik den nevnes: «Vakt 1 torsdag 14. januar».
create function personal.vakttekst(fagmiljo uuid, dato date, status text)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(personal.statusdef(personal.regler_for(vakttekst.fagmiljo, vakttekst.dato), vakttekst.status) ->> 'name', 'Vakten')
    || ' ' || personal.dagfrase(vakttekst.dato, 99)
$$;

-- Adressen til forespørselen i appen: åpner den etter innloggingen, i riktig fagmiljø.
create function personal.vaktforesporsel_sti(f personal.vaktforesporsler)
returns text
language sql
immutable
set search_path = ''
as $$ select '#/personal/foresporsel/' || f.id || '/' || f.fagmiljo_id $$;

-- Tekstene til en hendelse for mottakeren (`inne`: i appen og bjella;
-- `push` og `epost`: på enheten og i e-posten, med minst mulig: ingen andres
-- navn, og for en ny forespørsel bare fristen).
create function personal.vaktforesporsel_melding(f personal.vaktforesporsler, art text, mottaker uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  vakt constant text := personal.vakttekst(f.fagmiljo_id, f.dato, f.status_id);
  motvakt constant text := case when f.art = 'bytte' then personal.vakttekst(f.fagmiljo_id, f.motpart_dato, f.status_id) end;
  frist timestamptz;
  inne text;
  epost text;
  navn text;
begin
  if art = 'ny' then
    select m.svarfrist into frist from personal.vaktforesporsel_mottakere m
    where m.foresporsel_id = f.id and m.medarbeider_id = mottaker and m.avsluttet is null;
    select personal.medarbeidernavn(x) into navn from personal.medarbeidere x where x.id = f.initiativtaker;
    inne := case f.art
      when 'overtakelse' then format('Kan du overta %s?', vakt)
      else format('%s foreslår et vaktbytte: du tar %s, og %s tar %s.', navn, vakt, navn, motvakt)
    end;
    epost := format('Du har fått en vaktforespørsel i Nanomol. Svar innen %s.', personal.fristtekst(f.fagmiljo_id, frist));
    return jsonb_build_object(
      'inne', inne,
      'tittel', 'Vaktforespørsel',
      'push', format('Du har fått en vaktforespørsel. Svar innen %s.', personal.fristtekst(f.fagmiljo_id, frist)),
      'emne', 'Vaktforespørsel i Nanomol',
      'epost', epost,
      'lenke', 'Se og besvar forespørselen',
      'senest', frist);
  end if;
  inne := case art
    when 'overtatt' then case when mottaker = f.initiativtaker
      then format('En kollega har overtatt %s. Vakten er ikke lenger din.', vakt)
      else format('Du har overtatt %s.', vakt) end
    when 'byttet' then case when mottaker = f.initiativtaker
      then format('Vaktbyttet er gjennomført: du har nå %s i stedet for %s.', motvakt, vakt)
      else format('Vaktbyttet er gjennomført: du har nå %s i stedet for %s.', vakt, motvakt) end
    when 'avslatt' then format('Vaktbyttet ble ikke godtatt. %s er fortsatt din.', vakt)
    when 'utlopt' then format('Vaktbyttet ble ikke besvart innen fristen. %s er fortsatt din.', vakt)
    when 'ingen' then format('Ingen kunne overta %s. Vakten er fortsatt din. Kontakt vaktplanansvarlig om du ikke kan ha den.', vakt)
    else case f.art
      when 'bytte' then format('Vaktbyttet med %s kan ikke gjennomføres lenger, og forespørselen er avsluttet. Se vaktplanen for hvem som har vaktene.', vakt)
      else format('Forespørselen om %s gjelder ikke lenger. Se vaktplanen for hvem som har vakten.', vakt) end
  end;
  return jsonb_build_object(
    'inne', inne,
    'tittel', 'Vaktforespørsel',
    'push', 'Det er nytt om en vaktforespørsel. Trykk for å se.',
    'emne', 'Vaktforespørsel i Nanomol',
    'epost', inne,
    'lenke', 'Se forespørselen',
    'senest', now() + interval '1 day');
end;
$$;

-- Nøkkelen til varslene om hendelsen for mottakeren (på enheten og i e-posten).
create function personal.vaktforesporsel_nokkel(f personal.vaktforesporsler, mottaker uuid, art text)
returns text
language sql
immutable
set search_path = ''
as $$ select 'vf:' || f.id || ':' || mottaker || ':' || art $$;

-- Varsler mottakeren om hendelsen: i bjella, på enhetene og med e-post, til
-- alle kontoene som er medarbeideren (`personal.varselmottakere`, også «Vis som»
-- i et testmiljø). Varselet i bjella om forespørselen erstattes av det nye.
create function personal.vaktforesporsel_varsle(f personal.vaktforesporsler, art text, mottaker uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  m constant jsonb := personal.vaktforesporsel_melding(f, art, mottaker);
  sti constant text := personal.vaktforesporsel_sti(f);
  nokkel constant text := personal.vaktforesporsel_nokkel(f, mottaker, art);
  bjellegruppe constant text := 'vaktforesporsel:' || f.id || ':' || mottaker;
  b uuid;
begin
  delete from public.varsler v where v.gruppe = bjellegruppe and v.kategori = 'vaktforesporsler';
  for b in select x from personal.varselmottakere(f.fagmiljo_id, mottaker) x loop
    insert into public.varsler (mottaker_id, kategori, gruppe, fagmiljo_id, omfang, hendelser)
    values (b, 'vaktforesporsler', bjellegruppe, f.fagmiljo_id, 'personal', jsonb_build_array(jsonb_build_object(
      'kl', now(), 'art', art, 'tekst', m ->> 'inne', 'sti', sti, 'vaktforesporsel', f.id)));
    perform intern.planlegg_enhetsvarsler('vaktforesporsel', jsonb_build_array(jsonb_build_object(
      'bruker', b, 'fagmiljo', f.fagmiljo_id, 'nokkel', nokkel, 'tittel', m ->> 'tittel', 'tekst', m ->> 'push',
      'sti', sti, 'kl', now(), 'data', jsonb_build_object('foresporsel', f.id, 'medarbeider', mottaker, 'art', art))));
    perform intern.legg_i_epostko('vaktforesporsel', jsonb_build_array(jsonb_build_object(
      'bruker', b, 'fagmiljo', f.fagmiljo_id, 'nokkel', nokkel, 'emne', m ->> 'emne', 'tekst', m ->> 'epost',
      'lenketekst', m ->> 'lenke', 'sti', sti, 'senest', m ->> 'senest',
      'data', jsonb_build_object('foresporsel', f.id, 'medarbeider', mottaker, 'art', art))));
  end loop;
end;
$$;

-- Tar bort det mottakeren har fått om en forespørsel som ikke lenger er hens å
-- svare på: varselet i bjella, og varslene og e-posten som ikke er sendt ennå.
create function personal.vaktforesporsel_glem(f personal.vaktforesporsler, mottaker uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  nokkel constant text := personal.vaktforesporsel_nokkel(f, mottaker, 'ny');
begin
  delete from public.varsler v where v.gruppe = 'vaktforesporsel:' || f.id || ':' || mottaker and v.kategori = 'vaktforesporsler';
  perform intern.avlys_enhetsvarsler('vaktforesporsel', array[nokkel]);
  perform intern.avlys_eposter('vaktforesporsel', array[nokkel]);
end;
$$;

-- Kontrollen rett før et varsel eller en e-post sendes: mottakeren er
-- fortsatt medarbeideren og har kalenderen, og en ny forespørsel er fortsatt
-- hens å svare på, før fristen.
create function personal.vaktforesporsel_varselkontroll(bruker uuid, nokkel text, data jsonb, fagmiljo uuid)
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  medarbeider constant uuid := (data ->> 'medarbeider')::uuid;
  foresporsel constant uuid := (data ->> 'foresporsel')::uuid;
begin
  if fagmiljo is null or medarbeider is null or foresporsel is null
     or not personal.kan(personal.rolle(fagmiljo, bruker), 'view')
     or personal.meg(fagmiljo, bruker) is distinct from medarbeider then
    return false;
  end if;
  if data ->> 'art' = 'ny' then
    return exists (
      select 1 from personal.vaktforesporsel_mottakere m
      join personal.vaktforesporsler f on f.id = m.foresporsel_id
      where m.foresporsel_id = foresporsel and m.medarbeider_id = medarbeider and m.avsluttet is null
        and m.svarfrist > now() and f.tilstand = 'aktiv' and f.fagmiljo_id = vaktforesporsel_varselkontroll.fagmiljo
    );
  end if;
  return exists (select 1 from personal.vaktforesporsler f where f.id = foresporsel and f.fagmiljo_id = vaktforesporsel_varselkontroll.fagmiljo);
end;
$$;

-- Spør en mottaker: hen får forespørselen med svarfristen, og en forespørsel
-- om overtakelse telles i rangeringen (bare tidspunktet).
create function personal.spor_vaktforesporsel(f personal.vaktforesporsler, medarbeider uuid, svarfrist timestamptz)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if svarfrist is null or svarfrist <= now() or svarfrist > f.sluttfrist then
    raise exception 'Svarfristen må være etter nå og senest ved sluttfristen.' using errcode = '22023';
  end if;
  if medarbeider = f.initiativtaker or not exists (
    select 1 from personal.medarbeidere m where m.id = spor_vaktforesporsel.medarbeider and m.fagmiljo_id = f.fagmiljo_id
  ) then
    raise exception 'Ukjent mottaker.' using errcode = '22023';
  end if;
  insert into personal.vaktforesporsel_mottakere (foresporsel_id, fagmiljo_id, medarbeider_id, svarfrist)
  values (f.id, f.fagmiljo_id, medarbeider, svarfrist);
  if f.art = 'overtakelse' then
    insert into personal.mottatte_vaktforesporsler (fagmiljo_id, medarbeider_id) values (f.fagmiljo_id, medarbeider);
  end if;
  update personal.vaktforesporsler x set vurderes_kl = null where x.id = f.id;
  perform personal.vaktforesporsel_varsle(f, 'ny', medarbeider);
  perform personal.ring_foresporsler(f.fagmiljo_id, array[medarbeider]);
end;
$$;

-- Avslutter en aktiv forespørsel (raden må være låst): vaktene bindes ikke
-- lenger, mottakerne slettes, det som ikke lenger er å svare på, tas bort, og
-- de berørte varsles etter utfallet. Den som trakk forespørselen, varsles ikke.
create function personal.avslutt_vaktforesporsel(foresporsel uuid, utfall text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  f personal.vaktforesporsler;
  aktiv uuid;
  alle uuid[];
begin
  select * into f from personal.vaktforesporsler x where x.id = foresporsel for update;
  if not found or f.tilstand <> 'aktiv' then
    return;
  end if;
  select m.medarbeider_id into aktiv from personal.vaktforesporsel_mottakere m where m.foresporsel_id = f.id and m.avsluttet is null;
  select coalesce(array_agg(m.medarbeider_id), '{}') into alle from personal.vaktforesporsel_mottakere m where m.foresporsel_id = f.id;
  update personal.vaktforesporsler x set tilstand = utfall, avsluttet_kl = now(), vurderes_kl = null where x.id = f.id
  returning * into f;
  delete from personal.vaktforesporsel_vakter v where v.foresporsel_id = f.id;
  delete from personal.vaktforesporsel_mottakere m where m.foresporsel_id = f.id;
  if aktiv is not null then
    perform personal.vaktforesporsel_glem(f, aktiv);
  end if;
  case utfall
    when 'gjennomfort' then
      if f.art = 'overtakelse' then
        perform personal.vaktforesporsel_varsle(f, 'overtatt', f.initiativtaker);
        perform personal.vaktforesporsel_varsle(f, 'overtatt', f.overtatt_av);
      else
        perform personal.vaktforesporsel_varsle(f, 'byttet', f.initiativtaker);
        perform personal.vaktforesporsel_varsle(f, 'byttet', f.motpart);
      end if;
    when 'trukket' then
      null;
    else
      perform personal.vaktforesporsel_varsle(f, utfall, f.initiativtaker);
  end case;
  perform personal.ring_foresporsler(f.fagmiljo_id, alle || array[f.initiativtaker, f.motpart, f.overtatt_av]);
end;
$$;

-- Planleggernes kladd etter at en forespørsel har endret den operative
-- planen: som en endring i kalenderen (`personal_endre_kalender`) ser
-- kladdcellene i de samme cellene det nye, og de som ikke lenger kan legges
-- over cellen, går ut av kladden (#1028, #1108).
create function personal.kladd_etter_vaktforesporsel(fagmiljo uuid, endringer jsonb)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  k uuid;
  endret boolean;
begin
  select c.kladd_id into k from personal.kladdceller c
  join jsonb_array_elements(endringer) x on c.medarbeider_id = (x ->> 'medarbeider')::uuid and c.dato = (x ->> 'dato')::date
  where c.fagmiljo_id = kladd_etter_vaktforesporsel.fagmiljo
  limit 1;
  if k is null then
    return;
  end if;
  perform personal.las_kladd(kladd_etter_vaktforesporsel.fagmiljo);
  update personal.kladdceller c set sett = personal.sett_med(c.sett, n.statuser)
  from (
    select (y ->> 'medarbeider')::uuid as medarbeider, (y ->> 'dato')::date as dato, jsonb_agg(distinct y ->> 'status') as statuser
    from jsonb_array_elements(endringer) y
    where y ->> 'status' is not null
    group by 1, 2
  ) n
  where c.kladd_id = k and c.medarbeider_id = n.medarbeider and c.dato = n.dato and not c.sett @> n.statuser;
  endret := found;
  delete from personal.kladdceller c using jsonb_array_elements(endringer) x
  where c.kladd_id = k and c.medarbeider_id = (x ->> 'medarbeider')::uuid and c.dato = (x ->> 'dato')::date
    and personal.i_konflikt(c);
  if found or endret then
    perform personal.etter_kladdendring(k);
  end if;
end;
$$;

-- Forespørselen slik medarbeideren `meg` får se den: som den som spurte, som
-- mottakeren (nå, eller den som overtok eller byttet), eller ingenting.
-- Den som spurte, får aldri vite hvem som er spurt om en overtakelse.
create function personal.vaktforesporsel_json(f personal.vaktforesporsler, meg uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  mitt personal.vaktforesporsel_mottakere;
  rolle text;
  vaktdag date;
  ut jsonb;
begin
  select * into mitt from personal.vaktforesporsel_mottakere m where m.foresporsel_id = f.id and m.medarbeider_id = meg;
  rolle := case
    when f.initiativtaker = meg then 'initiativtaker'
    when mitt.avsluttet is null and mitt.foresporsel_id is not null then 'mottaker'
    when f.tilstand = 'gjennomfort' and meg in (f.overtatt_av, f.motpart) then 'mottaker'
    when f.tilstand <> 'aktiv' and f.art = 'bytte' and f.motpart = meg then 'mottaker'
  end;
  if rolle is null then
    return jsonb_build_object('id', f.id, 'rolle', 'ingen', 'tilstand', case when f.tilstand = 'aktiv' then 'besvart' else 'avsluttet' end);
  end if;
  ut := jsonb_build_object(
    'id', f.id, 'art', f.art, 'rolle', rolle, 'tilstand', f.tilstand, 'fagmiljo', f.fagmiljo_id,
    'dato', f.dato, 'status', f.status_id,
    'navn', personal.statusdef(personal.regler_for(f.fagmiljo_id, f.dato), f.status_id) ->> 'name',
    'oppforing', f.oppforing_id, 'sluttfrist', f.sluttfrist, 'opprettet', f.opprettet_kl, 'avsluttet', f.avsluttet_kl);
  if f.art = 'bytte' then
    ut := ut || jsonb_build_object('motpart', jsonb_build_object(
      'dato', f.motpart_dato, 'oppforing', f.motpart_oppforing_id,
      'navn', (select personal.medarbeidernavn(x) from personal.medarbeidere x where x.id = f.motpart)),
      'initiativtaker', (select personal.medarbeidernavn(x) from personal.medarbeidere x where x.id = f.initiativtaker));
    if rolle = 'initiativtaker' then
      ut := ut || jsonb_build_object('svarfrist', (
        select m.svarfrist from personal.vaktforesporsel_mottakere m where m.foresporsel_id = f.id and m.avsluttet is null));
    end if;
  end if;
  if rolle = 'mottaker' and mitt.foresporsel_id is not null then
    ut := ut || jsonb_build_object('svarfrist', mitt.svarfrist, 'vist', mitt.vist_kl);
  end if;
  -- Mottakerens egen kalender rundt dagen hen ville fått vakten: det som står den dagen, og de nærmeste vaktene.
  if rolle = 'mottaker' and f.tilstand = 'aktiv' then
    vaktdag := f.dato;
    ut := ut || jsonb_build_object(
      'dagen', coalesce((
        select jsonb_agg(jsonb_build_object('status', o.status_id,
          'navn', personal.statusdef(personal.regler_for(o.fagmiljo_id, o.dato), o.status_id) ->> 'name',
          'tid', case when o.fra_min is not null then jsonb_build_object('start', o.fra_min, 'end', o.til_min) end)
          order by o.fra_min nulls first, o.status_id)
        from personal.oppforinger o
        where o.medarbeider_id = meg and o.dato = vaktdag and o.id is distinct from f.motpart_oppforing_id
      ), '[]'::jsonb),
      'naermeste', coalesce((
        select jsonb_agg(jsonb_build_object('dato', x.dato, 'status', x.status_id, 'navn', x.navn) order by x.dato)
        from (
          (select o.dato, o.status_id, personal.statusdef(personal.regler_for(o.fagmiljo_id, o.dato), o.status_id) ->> 'name' as navn
           from personal.oppforinger o
           where o.medarbeider_id = meg and o.dato < vaktdag and o.dato >= personal.i_dag(f.fagmiljo_id) - 14
             and personal.fordeles(personal.regler_for(o.fagmiljo_id, o.dato), o.status_id)
             and o.id is distinct from f.motpart_oppforing_id
           order by o.dato desc limit 2)
          union all
          (select o.dato, o.status_id, personal.statusdef(personal.regler_for(o.fagmiljo_id, o.dato), o.status_id) ->> 'name'
           from personal.oppforinger o
           where o.medarbeider_id = meg and o.dato > vaktdag
             and personal.fordeles(personal.regler_for(o.fagmiljo_id, o.dato), o.status_id)
             and o.id is distinct from f.motpart_oppforing_id
           order by o.dato limit 2)
        ) x
      ), '[]'::jsonb));
  end if;
  return ut;
end;
$$;

revoke all on function personal.fristtekst(uuid, timestamptz), personal.vakttekst(uuid, date, text),
  personal.vaktforesporsel_sti(personal.vaktforesporsler), personal.vaktforesporsel_melding(personal.vaktforesporsler, text, uuid),
  personal.vaktforesporsel_nokkel(personal.vaktforesporsler, uuid, text), personal.vaktforesporsel_varsle(personal.vaktforesporsler, text, uuid),
  personal.vaktforesporsel_glem(personal.vaktforesporsler, uuid), personal.vaktforesporsel_varselkontroll(uuid, text, jsonb, uuid),
  personal.spor_vaktforesporsel(personal.vaktforesporsler, uuid, timestamptz), personal.avslutt_vaktforesporsel(uuid, text),
  personal.kladd_etter_vaktforesporsel(uuid, jsonb), personal.vaktforesporsel_json(personal.vaktforesporsler, uuid)
  from public, anon, authenticated, service_role;

-- --- 7. Kallene for nettleseren --------------------------------------------------------

-- Medarbeiderens egne forespørsler: de hen skal svare på (`innkommende`), og
-- de hen har sendt og som fortsatt er aktive (`utgaende`). Bindingene er
-- medarbeiderens egne vakter med en aktiv forespørsel, så appen ikke tilbyr
-- dem. Aldri andres: ingen andre skal se at en vakt forsøkes gitt bort eller
-- byttet (§6.7).
create function public.personal_vaktforesporsler(fagmiljo uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  meg uuid;
begin
  perform intern.krev_funksjon('personal-vaktforesporsler', personal_vaktforesporsler.fagmiljo);
  perform personal.krev_tilgang(personal_vaktforesporsler.fagmiljo, 'view');
  meg := personal.meg(personal_vaktforesporsler.fagmiljo, (select auth.uid()));
  return jsonb_build_object(
    'naa', now(),
    'i_dag', personal.i_dag(personal_vaktforesporsler.fagmiljo),
    'tidssone', coalesce((personal.gjeldende_oppsett(personal_vaktforesporsler.fagmiljo)).tidssone, 'Europe/Oslo'),
    -- Et testmiljø: appen viser prøvehjelpen for systemarkitekter der; `personal_vaktforesporsel_hopp` krever det selv.
    'testmiljo', coalesce((select f.testmiljo from public.fagmiljoer f where f.id = personal_vaktforesporsler.fagmiljo), false),
    'innkommende', coalesce((
      select jsonb_agg(personal.vaktforesporsel_json(f, meg) order by m.svarfrist, f.id)
      from personal.vaktforesporsel_mottakere m
      join personal.vaktforesporsler f on f.id = m.foresporsel_id
      where meg is not null and m.medarbeider_id = meg and m.avsluttet is null and f.tilstand = 'aktiv'
        and f.fagmiljo_id = personal_vaktforesporsler.fagmiljo
    ), '[]'::jsonb),
    'utgaende', coalesce((
      select jsonb_agg(personal.vaktforesporsel_json(f, meg) order by f.dato, f.id)
      from personal.vaktforesporsler f
      where meg is not null and f.initiativtaker = meg and f.tilstand = 'aktiv'
        and f.fagmiljo_id = personal_vaktforesporsler.fagmiljo
    ), '[]'::jsonb),
    'bundne', coalesce((
      select jsonb_agg(v.oppforing_id order by v.oppforing_id)
      from personal.vaktforesporsel_vakter v
      join personal.vaktforesporsler f on f.id = v.foresporsel_id
      join personal.oppforinger o on o.id = v.oppforing_id
      where f.fagmiljo_id = personal_vaktforesporsler.fagmiljo and f.tilstand = 'aktiv' and meg is not null and o.medarbeider_id = meg
    ), '[]'::jsonb)
  );
end;
$$;

-- Én forespørsel, til lenken i e-posten og varslene: som den innloggede får se
-- den, eller at den ikke lenger er aktiv for hen.
create function public.personal_vaktforesporsel(fagmiljo uuid, foresporsel uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  f personal.vaktforesporsler;
begin
  perform intern.krev_funksjon('personal-vaktforesporsler', personal_vaktforesporsel.fagmiljo);
  perform personal.krev_tilgang(personal_vaktforesporsel.fagmiljo, 'view');
  select * into f from personal.vaktforesporsler x where x.id = personal_vaktforesporsel.foresporsel and x.fagmiljo_id = personal_vaktforesporsel.fagmiljo;
  if not found then
    return jsonb_build_object('id', personal_vaktforesporsel.foresporsel, 'rolle', 'ingen', 'tilstand', 'avsluttet');
  end if;
  return jsonb_build_object('naa', now(), 'i_dag', personal.i_dag(f.fagmiljo_id),
    'tidssone', coalesce((personal.gjeldende_oppsett(f.fagmiljo_id)).tidssone, 'Europe/Oslo'))
    || personal.vaktforesporsel_json(f, personal.meg(personal_vaktforesporsel.fagmiljo, (select auth.uid())));
end;
$$;

-- Låser forespørselen for den innloggede mottakeren som svarer, eller sier hvorfor hen ikke kan.
create function personal.krev_mottaker(fagmiljo uuid, foresporsel uuid, meg uuid)
returns personal.vaktforesporsler
language plpgsql
security definer
set search_path = ''
as $$
declare
  f personal.vaktforesporsler;
  m personal.vaktforesporsel_mottakere;
begin
  -- En som ikke har forespørselen, får det samme svaret som når den er avsluttet: ingenting om hvem som har den.
  select * into f from personal.vaktforesporsler x where x.id = krev_mottaker.foresporsel and x.fagmiljo_id = krev_mottaker.fagmiljo for update;
  select * into m from personal.vaktforesporsel_mottakere x where x.foresporsel_id = f.id and x.medarbeider_id = meg and x.avsluttet is null;
  if f.id is null or f.tilstand <> 'aktiv' or meg is null or m.foresporsel_id is null then
    raise exception 'Forespørselen er ikke aktiv lenger.' using errcode = 'PT409';
  end if;
  if m.svarfrist <= now() then
    raise exception 'Fristen for å svare er ute.' using errcode = 'PT409';
  end if;
  return f;
end;
$$;

revoke all on function personal.krev_mottaker(uuid, uuid, uuid) from public, anon, authenticated, service_role;

-- Mottakeren avslår. Uten begrunnelse, og avslaget lagres ikke ut over at hen
-- ikke spørres igjen om denne forespørselen. Et bytte avsluttes; en
-- overtakelse går videre til neste (serveren vurderer den med en gang).
create function public.personal_avsla_vaktforesporsel(fagmiljo uuid, foresporsel uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  meg uuid;
  f personal.vaktforesporsler;
begin
  perform intern.krev_funksjon('personal-vaktforesporsler', personal_avsla_vaktforesporsel.fagmiljo);
  perform personal.krev_skrivetilgang(personal_avsla_vaktforesporsel.fagmiljo, 'view');
  meg := personal.meg(personal_avsla_vaktforesporsel.fagmiljo, (select auth.uid()));
  f := personal.krev_mottaker(personal_avsla_vaktforesporsel.fagmiljo, personal_avsla_vaktforesporsel.foresporsel, meg);
  update personal.vaktforesporsel_mottakere m set avsluttet = 'avslatt' where m.foresporsel_id = f.id and m.medarbeider_id = meg;
  perform personal.vaktforesporsel_glem(f, meg);
  perform personal.ring_foresporsler(f.fagmiljo_id, array[meg]);
  if f.art = 'bytte' then
    perform personal.avslutt_vaktforesporsel(f.id, 'avslatt');
  else
    update personal.vaktforesporsler x set vurderes_kl = now() where x.id = f.id;
  end if;
  return jsonb_build_object('id', f.id, 'tilstand', 'avslatt');
end;
$$;

-- Den som spurte, trekker forespørselen. Planen endres ikke.
create function public.personal_trekk_vaktforesporsel(fagmiljo uuid, foresporsel uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  meg uuid;
  f personal.vaktforesporsler;
begin
  perform intern.krev_funksjon('personal-vaktforesporsler', personal_trekk_vaktforesporsel.fagmiljo);
  perform personal.krev_skrivetilgang(personal_trekk_vaktforesporsel.fagmiljo, 'view');
  meg := personal.meg(personal_trekk_vaktforesporsel.fagmiljo, (select auth.uid()));
  select * into f from personal.vaktforesporsler x
  where x.id = personal_trekk_vaktforesporsel.foresporsel and x.fagmiljo_id = personal_trekk_vaktforesporsel.fagmiljo for update;
  if not found or meg is null or f.initiativtaker <> meg or f.tilstand <> 'aktiv' then
    raise exception 'Forespørselen er ikke aktiv lenger.' using errcode = 'PT409';
  end if;
  perform personal.avslutt_vaktforesporsel(f.id, 'trukket');
  return jsonb_build_object('id', f.id, 'tilstand', 'trukket');
end;
$$;

-- Mottakeren har sett forespørselene i vinduet: det vises ikke av seg selv
-- igjen, på noen enhet. Å se er ikke å svare.
create function public.personal_vaktforesporsel_vist(fagmiljo uuid, foresporsler uuid[])
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  meg uuid;
  n integer;
begin
  perform intern.krev_funksjon('personal-vaktforesporsler', personal_vaktforesporsel_vist.fagmiljo);
  perform personal.krev_tilgang(personal_vaktforesporsel_vist.fagmiljo, 'view');
  meg := personal.meg(personal_vaktforesporsel_vist.fagmiljo, (select auth.uid()));
  update personal.vaktforesporsel_mottakere m set vist_kl = now()
  where m.medarbeider_id = meg and m.fagmiljo_id = personal_vaktforesporsel_vist.fagmiljo
    and m.foresporsel_id = any (personal_vaktforesporsel_vist.foresporsler) and m.avsluttet is null and m.vist_kl is null;
  get diagnostics n = row_count;
  if n > 0 then
    perform personal.ring_foresporsler(personal_vaktforesporsel_vist.fagmiljo, array[meg]);
  end if;
  return n;
end;
$$;

revoke all on function public.personal_vaktforesporsler(uuid), public.personal_vaktforesporsel(uuid, uuid),
  public.personal_avsla_vaktforesporsel(uuid, uuid), public.personal_trekk_vaktforesporsel(uuid, uuid),
  public.personal_vaktforesporsel_vist(uuid, uuid[])
  from public, anon, authenticated, service_role;
grant execute on function public.personal_vaktforesporsler(uuid), public.personal_vaktforesporsel(uuid, uuid),
  public.personal_avsla_vaktforesporsel(uuid, uuid), public.personal_trekk_vaktforesporsel(uuid, uuid),
  public.personal_vaktforesporsel_vist(uuid, uuid[])
  to authenticated;

-- --- 8. Kallene for serveren (bare tjenesterollen) --------------------------------------

-- Grunnlaget serveren regner på: kalenderen med vaktfritaket i tidsrommet,
-- forespørselen med mottakerne, de mottatte forespørslene de siste 30 dagene,
-- hvem som kan svare (en konto med funksjonen, eller syntetisk i et
-- testmiljø) og vaktene som er bundet. Med `bruker` kontrolleres funksjonen
-- og tilgangen som den innloggede, og `meg` er hens medarbeider. Uten
-- tidsrom: fra 400 dager før i dag eller vaktene (rangeringens historikk) til
-- 60 dager etter vaktene; serveren leser på nytt om det ikke dekker.
create function public.personal_vaktforesporsel_grunnlag(fagmiljo uuid, bruker uuid, foresporsel uuid, fra date, til date)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  f constant uuid := personal_vaktforesporsel_grunnlag.fagmiljo;
  meg uuid;
  i_dag constant date := personal.i_dag(f);
  start date := personal_vaktforesporsel_grunnlag.fra;
  slutt date := personal_vaktforesporsel_grunnlag.til;
begin
  if bruker is not null then
    perform personal.som_bruker(bruker);
    perform intern.krev_funksjon('personal-vaktforesporsler', f);
    perform personal.krev_tilgang(f, 'view');
    meg := personal.meg(f, bruker);
  end if;
  if start is null or slutt is null then
    select least(x.dato, coalesce(x.motpart_dato, x.dato), i_dag) - 400, greatest(x.dato, coalesce(x.motpart_dato, x.dato)) + 60
    into start, slutt
    from personal.vaktforesporsler x where x.id = personal_vaktforesporsel_grunnlag.foresporsel and x.fagmiljo_id = f;
    if start is null then
      raise exception 'Finnes ikke.' using errcode = 'P0002';
    end if;
  end if;
  return jsonb_build_object(
    'naa', now(),
    'meg', meg,
    'i_dag', i_dag,
    'publisertTil', personal.publisert_til(f),
    'forslagsgrunnlag', personal.forslagsgrunnlag(f, start, slutt),
    'foresporsel', (
      select to_jsonb(x) || jsonb_build_object('mottakere', coalesce((
        select jsonb_agg(jsonb_build_object('medarbeider', m.medarbeider_id, 'spurt', m.spurt_kl, 'svarfrist', m.svarfrist, 'avsluttet', m.avsluttet) order by m.spurt_kl)
        from personal.vaktforesporsel_mottakere m where m.foresporsel_id = x.id
      ), '[]'::jsonb))
      from personal.vaktforesporsler x where x.id = personal_vaktforesporsel_grunnlag.foresporsel and x.fagmiljo_id = f
    ),
    'mottatt', coalesce((
      select jsonb_agg(jsonb_build_object('medarbeider', r.medarbeider_id, 'kl', r.mottatt_kl) order by r.mottatt_kl)
      from personal.mottatte_vaktforesporsler r where r.fagmiljo_id = f and r.mottatt_kl > now() - interval '30 days'
    ), '[]'::jsonb),
    'kanSvare', coalesce((
      select jsonb_agg(m.id order by m.id)
      from personal.medarbeidere m
      join public.fagmiljoer fm on fm.id = m.fagmiljo_id
      where m.fagmiljo_id = f and (
        (m.bruker_id is not null and intern.funksjon_tilgjengelig('personal-vaktforesporsler', f, m.bruker_id)
          and personal.meg(f, m.bruker_id) = m.id)
        or (m.syntetisk_navn is not null and fm.testmiljo))
    ), '[]'::jsonb),
    'bundne', coalesce((
      select jsonb_agg(jsonb_build_object('oppforing', v.oppforing_id, 'foresporsel', v.foresporsel_id) order by v.oppforing_id)
      from personal.vaktforesporsel_vakter v join personal.vaktforesporsler x on x.id = v.foresporsel_id
      where x.fagmiljo_id = f and x.tilstand = 'aktiv'
    ), '[]'::jsonb)
  );
end;
$$;

-- Lager en forespørsel etter serverens vurdering: bare den innloggede selv,
-- om egen publisert vakt fra i dag, og (for et bytte) en annens vakt med den
-- samme statusen en annen dag, begge slik serveren så dem (revisjonene), og
-- ingen av dem bundet av en annen aktiv forespørsel. Med en mottaker spørres
-- hen med en gang; ellers venter forespørselen til `vurderes`.
create function public.personal_opprett_vaktforesporsel(fagmiljo uuid, bruker uuid, foresporsel jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  fm constant uuid := personal_opprett_vaktforesporsel.fagmiljo;
  art constant text := foresporsel ->> 'art';
  meg uuid;
  a personal.oppforinger;
  b personal.oppforinger;
  grense date;
  i_dag date;
  f personal.vaktforesporsler;
  d date;
begin
  perform personal.som_bruker(bruker);
  perform intern.krev_funksjon('personal-vaktforesporsler', fm);
  perform personal.krev_skrivetilgang(fm, 'view');
  meg := personal.meg(fm, bruker);
  if meg is null then
    raise exception 'Du kan bare spørre om dine egne vakter.' using errcode = '42501';
  end if;
  if art is null or art not in ('overtakelse', 'bytte') or jsonb_typeof(foresporsel -> 'sluttfrist') is distinct from 'string'
     or (art = 'bytte') <> (foresporsel ? 'motpart_oppforing') then
    raise exception 'Forespørselen har feil form.' using errcode = '22023';
  end if;
  select * into a from personal.oppforinger o where o.id = (foresporsel ->> 'oppforing')::uuid and o.fagmiljo_id = fm;
  if art = 'bytte' then
    select * into b from personal.oppforinger o where o.id = (foresporsel ->> 'motpart_oppforing')::uuid and o.fagmiljo_id = fm;
  end if;
  if a.id is null or (art = 'bytte' and b.id is null) then
    raise exception 'Vakten er endret. Hent kalenderen på nytt.' using errcode = 'PT409';
  end if;
  perform personal.las_oppsett(fm);
  for d in select distinct x from unnest(array[a.dato, b.dato]) x where x is not null order by 1 loop
    perform personal.las_dag(fm, d);
  end loop;
  select * into a from personal.oppforinger o where o.id = a.id for update;
  if art = 'bytte' then
    select * into b from personal.oppforinger o where o.id = b.id for update;
  end if;
  if a.id is null or a.revisjon <> (foresporsel ->> 'revisjon')::bigint
     or (art = 'bytte' and (b.id is null or b.revisjon <> (foresporsel ->> 'motpart_revisjon')::bigint)) then
    raise exception 'Vakten er endret. Hent kalenderen på nytt.' using errcode = 'PT409';
  end if;
  if a.medarbeider_id <> meg then
    raise exception 'Du kan bare spørre om dine egne vakter.' using errcode = '42501';
  end if;
  grense := personal.publisert_til(fm);
  i_dag := personal.i_dag(fm);
  if a.dato < i_dag or grense is null or a.dato > grense
     or (art = 'bytte' and (b.dato < i_dag or b.dato > grense or b.medarbeider_id = meg or b.status_id <> a.status_id or b.dato = a.dato)) then
    raise exception 'Vakten kan ikke gis bort eller byttes.' using errcode = '22023';
  end if;
  if exists (select 1 from personal.vaktforesporsel_vakter v where v.oppforing_id = a.id) then
    raise exception 'Vakten har alt en aktiv forespørsel.' using errcode = 'PT409';
  end if;
  -- Kollegaens vakt: som enhver annen vakt som ikke kan byttes, så ingen ser forespørselen den har (§6.7).
  if b.id is not null and exists (select 1 from personal.vaktforesporsel_vakter v where v.oppforing_id = b.id) then
    raise exception 'Vakten kan ikke gis bort eller byttes.' using errcode = '22023';
  end if;
  if (foresporsel ->> 'sluttfrist')::timestamptz <= now() then
    raise exception 'Det er for kort tid til vakten. Kontakt vaktplanansvarlig.' using errcode = '22023';
  end if;
  insert into personal.vaktforesporsler (fagmiljo_id, art, initiativtaker, oppforing_id, dato, status_id, motpart, motpart_oppforing_id, motpart_dato, sluttfrist, vurderes_kl)
  values (fm, art, meg, a.id, a.dato, a.status_id, b.medarbeider_id, b.id, b.dato, (foresporsel ->> 'sluttfrist')::timestamptz,
    coalesce((foresporsel ->> 'vurderes')::timestamptz, now()))
  returning * into f;
  insert into personal.vaktforesporsel_vakter (oppforing_id, foresporsel_id)
  select x, f.id from unnest(array[a.id, b.id]) x where x is not null;
  if foresporsel ? 'mottaker' then
    if art = 'bytte' and (foresporsel -> 'mottaker' ->> 'medarbeider')::uuid <> b.medarbeider_id then
      raise exception 'Forespørselen har feil form.' using errcode = '22023';
    end if;
    perform personal.spor_vaktforesporsel(f, (foresporsel -> 'mottaker' ->> 'medarbeider')::uuid, (foresporsel -> 'mottaker' ->> 'svarfrist')::timestamptz);
  elsif art = 'bytte' then
    raise exception 'Forespørselen har feil form.' using errcode = '22023';
  end if;
  perform personal.ring_foresporsler(fm, array[meg]);
  select * into f from personal.vaktforesporsler x where x.id = f.id;
  return personal.vaktforesporsel_json(f, meg);
end;
$$;

-- Mottakeren godtar, etter serverens kontroll av reglene. Databasen
-- kontrollerer at forespørselen er aktiv og hens, at fristen ikke er ute, og
-- at kalenderen er den serveren vurderte (`avtrykk`: registreringene til
-- begge på datoene byttet gjelder, med revisjonene). Så flyttes vakten
-- (eller begge vaktene) i én transaksjon, med de samme reglene og låsene som
-- alle endringer, opphavet `vaktforesporsel`, låsen fulgt med og uten merknad
-- og klokkeslett.
create function public.personal_godta_vaktforesporsel(fagmiljo uuid, bruker uuid, foresporsel uuid, avtrykk jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  fm constant uuid := personal_godta_vaktforesporsel.fagmiljo;
  meg uuid;
  f personal.vaktforesporsler;
  a personal.oppforinger;
  b personal.oppforinger;
  naa jsonb;
  endringer jsonb;
  d date;
begin
  perform personal.som_bruker(bruker);
  perform intern.krev_funksjon('personal-vaktforesporsler', fm);
  perform personal.krev_skrivetilgang(fm, 'view');
  meg := personal.meg(fm, bruker);
  select * into f from personal.vaktforesporsler x where x.id = personal_godta_vaktforesporsel.foresporsel and x.fagmiljo_id = fm;
  if not found then
    raise exception 'Finnes ikke.' using errcode = 'P0002';
  end if;
  perform personal.las_oppsett(fm);
  for d in select distinct x from unnest(array[f.dato, f.motpart_dato]) x where x is not null order by 1 loop
    perform personal.las_dag(fm, d);
  end loop;
  f := personal.krev_mottaker(fm, f.id, meg);
  select coalesce(jsonb_agg(jsonb_build_object('id', o.id, 'revisjon', o.revisjon) order by o.id), '[]'::jsonb) into naa
  from personal.oppforinger o
  where o.fagmiljo_id = fm and o.medarbeider_id in (f.initiativtaker, meg) and o.dato in (f.dato, f.motpart_dato);
  if naa is distinct from (
    select coalesce(jsonb_agg(jsonb_build_object('id', (x ->> 'id')::uuid, 'revisjon', (x ->> 'revisjon')::bigint) order by (x ->> 'id')::uuid), '[]'::jsonb)
    from jsonb_array_elements(coalesce(avtrykk, '[]'::jsonb)) x
  ) then
    raise exception 'Kalenderen er endret. Prøv igjen.' using errcode = 'PT409';
  end if;
  select * into a from personal.oppforinger o where o.id = f.oppforing_id and o.medarbeider_id = f.initiativtaker for update;
  if f.art = 'bytte' then
    select * into b from personal.oppforinger o where o.id = f.motpart_oppforing_id and o.medarbeider_id = meg for update;
  end if;
  if a.id is null or (f.art = 'bytte' and b.id is null) then
    raise exception 'Vakten er endret. Forespørselen gjelder ikke lenger.' using errcode = 'PT409';
  end if;
  perform set_config('personal.opphav', 'vaktforesporsel', true);
  endringer := jsonb_build_array(
    jsonb_build_object('medarbeider', f.initiativtaker, 'dato', a.dato, 'oppforing', a.id, 'status', null),
    jsonb_build_object('medarbeider', meg, 'dato', a.dato, 'oppforing', null, 'status', a.status_id, 'laast', a.laast));
  if f.art = 'bytte' then
    endringer := endringer || jsonb_build_array(
      jsonb_build_object('medarbeider', meg, 'dato', b.dato, 'oppforing', b.id, 'status', null),
      jsonb_build_object('medarbeider', f.initiativtaker, 'dato', b.dato, 'oppforing', null, 'status', b.status_id, 'laast', b.laast));
  end if;
  perform personal.skriv_kalender_rader(fm, endringer);
  perform personal.kladd_etter_vaktforesporsel(fm, endringer);
  if f.art = 'overtakelse' then
    update personal.vaktforesporsler x set overtatt_av = meg where x.id = f.id;
  end if;
  perform personal.avslutt_vaktforesporsel(f.id, 'gjennomfort');
  select * into f from personal.vaktforesporsler x where x.id = f.id;
  return personal.vaktforesporsel_json(f, meg);
end;
$$;

-- Serverens steg for en forespørsel om overtakelse (og et bytte som ikke
-- gjelder lenger), etter en vurdering av tilstanden den så (`forventet`:
-- mottakeren som har den nå, og hvor mange som er spurt). Har noe endret seg
-- imens, gjøres ingenting (`PT409`), og den vurderes på nytt.
-- `steg`: `avslutt_mottaker` (`uaktuell` eller `utlopt`), `spor`
-- (`{medarbeider, svarfrist}`), `vurderes` (tidspunktet) og `avslutt` (utfallet).
create function public.personal_vaktforesporsel_steg(fagmiljo uuid, foresporsel uuid, forventet jsonb, steg jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  f personal.vaktforesporsler;
  aktiv uuid;
  spurt integer;
begin
  select * into f from personal.vaktforesporsler x
  where x.id = personal_vaktforesporsel_steg.foresporsel and x.fagmiljo_id = personal_vaktforesporsel_steg.fagmiljo for update;
  if not found or f.tilstand <> 'aktiv' then
    return jsonb_build_object('tilstand', coalesce(f.tilstand, 'borte'));
  end if;
  select m.medarbeider_id into aktiv from personal.vaktforesporsel_mottakere m where m.foresporsel_id = f.id and m.avsluttet is null;
  select count(*) into spurt from personal.vaktforesporsel_mottakere m where m.foresporsel_id = f.id;
  if aktiv is distinct from (forventet ->> 'aktiv')::uuid or spurt <> coalesce((forventet ->> 'spurt')::integer, -1) then
    raise exception 'Forespørselen er endret imens.' using errcode = 'PT409';
  end if;
  if steg ? 'avslutt_mottaker' and aktiv is not null then
    if steg ->> 'avslutt_mottaker' not in ('uaktuell', 'utlopt') then
      raise exception 'Ukjent steg.' using errcode = '22023';
    end if;
    update personal.vaktforesporsel_mottakere m set avsluttet = steg ->> 'avslutt_mottaker' where m.foresporsel_id = f.id and m.medarbeider_id = aktiv;
    perform personal.vaktforesporsel_glem(f, aktiv);
    perform personal.ring_foresporsler(f.fagmiljo_id, array[aktiv]);
  end if;
  if steg ? 'avslutt' then
    if steg ->> 'avslutt' not in ('ingen', 'ugyldig', 'utlopt', 'avslatt') then
      raise exception 'Ukjent steg.' using errcode = '22023';
    end if;
    perform personal.avslutt_vaktforesporsel(f.id, steg ->> 'avslutt');
  elsif steg ? 'spor' then
    perform personal.spor_vaktforesporsel(f, (steg -> 'spor' ->> 'medarbeider')::uuid, (steg -> 'spor' ->> 'svarfrist')::timestamptz);
  else
    update personal.vaktforesporsler x set vurderes_kl = (steg ->> 'vurderes')::timestamptz where x.id = f.id;
  end if;
  select * into f from personal.vaktforesporsler x where x.id = f.id;
  return jsonb_build_object('tilstand', f.tilstand);
end;
$$;

-- Klokken (hvert minutt fra serveren): svarfrister som er ute, avslutter et
-- bytte og gir en overtakelse til vurdering; sluttfrister som er passert,
-- avslutter forespørselen; det som er avsluttet for over 30 dager siden, og
-- mottatte forespørsler eldre enn 30 dager, slettes. Gir forespørslene
-- serveren skal vurdere nå.
create function public.personal_vaktforesporsler_forfalt()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  r record;
begin
  for r in
    select f.id, f.art, m.medarbeider_id from personal.vaktforesporsel_mottakere m
    join personal.vaktforesporsler f on f.id = m.foresporsel_id
    where m.avsluttet is null and m.svarfrist <= now() and f.tilstand = 'aktiv'
    order by f.id
  loop
    if r.art = 'bytte' then
      perform personal.avslutt_vaktforesporsel(r.id, 'utlopt');
    else
      perform 1 from personal.vaktforesporsler x where x.id = r.id for update;
      update personal.vaktforesporsel_mottakere m set avsluttet = 'utlopt'
      where m.foresporsel_id = r.id and m.medarbeider_id = r.medarbeider_id and m.avsluttet is null;
      if found then
        perform personal.vaktforesporsel_glem((select x from personal.vaktforesporsler x where x.id = r.id), r.medarbeider_id);
        perform personal.ring_foresporsler((select x.fagmiljo_id from personal.vaktforesporsler x where x.id = r.id), array[r.medarbeider_id]);
        update personal.vaktforesporsler x set vurderes_kl = now() where x.id = r.id;
      end if;
    end if;
  end loop;
  for r in select f.id, f.art from personal.vaktforesporsler f where f.tilstand = 'aktiv' and f.sluttfrist <= now() order by f.id loop
    perform personal.avslutt_vaktforesporsel(r.id, case r.art when 'bytte' then 'utlopt' else 'ingen' end);
  end loop;
  delete from personal.vaktforesporsler f where f.tilstand <> 'aktiv' and f.avsluttet_kl < now() - interval '30 days';
  delete from personal.mottatte_vaktforesporsler x where x.mottatt_kl < now() - interval '30 days';
  return coalesce((
    select jsonb_agg(jsonb_build_object('fagmiljo', f.fagmiljo_id, 'id', f.id) order by f.vurderes_kl, f.id)
    from (
      select x.* from personal.vaktforesporsler x
      where x.tilstand = 'aktiv' and x.vurderes_kl <= now()
      order by x.vurderes_kl, x.id limit 50
    ) f
  ), '[]'::jsonb);
end;
$$;

-- Prøvehjelpen (docs/personal.md §6.7, «Prøving»): i et testmiljø kan en
-- systemarkitekt la tiden gå frem til svarfristen til den som har
-- forespørselen nå (`svarfrist`), eller til sluttfristen (`sluttfrist`), så
-- videresendingen, avslutningen og beskjedene kan prøves uten å vente i dager.
-- Bare fristene flyttes, og bare fremover i tid (til nå); serveren kjører
-- klokken med en gang etterpå. Finnes ikke i et virkelig fagmiljø.
create function public.personal_vaktforesporsel_hopp(fagmiljo uuid, bruker uuid, foresporsel uuid, til text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  f constant uuid := personal_vaktforesporsel_hopp.fagmiljo;
begin
  if not coalesce((select x.testmiljo from public.fagmiljoer x where x.id = f), false)
     or not intern.er_systemarkitekt(bruker) then
    raise exception 'Finnes ikke.' using errcode = 'P0002';
  end if;
  perform 1 from personal.vaktforesporsler x
  where x.id = personal_vaktforesporsel_hopp.foresporsel and x.fagmiljo_id = f and x.tilstand = 'aktiv'
  for update;
  if not found then
    raise exception 'Forespørselen er ikke aktiv.' using errcode = 'PT409';
  end if;
  if til = 'sluttfrist' then
    update personal.vaktforesporsler x set sluttfrist = least(x.sluttfrist, now())
    where x.id = personal_vaktforesporsel_hopp.foresporsel;
  elsif til = 'svarfrist' then
    update personal.vaktforesporsel_mottakere m set svarfrist = least(m.svarfrist, now())
    where m.foresporsel_id = personal_vaktforesporsel_hopp.foresporsel and m.avsluttet is null;
    -- Venter den på en mottaker (alle skjermet nå), vurderes den på nytt med en gang.
    update personal.vaktforesporsler x set vurderes_kl = least(x.vurderes_kl, now())
    where x.id = personal_vaktforesporsel_hopp.foresporsel and x.vurderes_kl is not null;
  else
    raise exception 'Ukjent frist.' using errcode = '22023';
  end if;
end;
$$;

revoke all on function public.personal_vaktforesporsel_hopp(uuid, uuid, uuid, text) from public, anon, authenticated, service_role;
grant execute on function public.personal_vaktforesporsel_hopp(uuid, uuid, uuid, text) to service_role;

revoke all on function public.personal_vaktforesporsel_grunnlag(uuid, uuid, uuid, date, date),
  public.personal_opprett_vaktforesporsel(uuid, uuid, jsonb), public.personal_godta_vaktforesporsel(uuid, uuid, uuid, jsonb),
  public.personal_vaktforesporsel_steg(uuid, uuid, jsonb, jsonb), public.personal_vaktforesporsler_forfalt()
  from public, anon, authenticated, service_role;
grant execute on function public.personal_vaktforesporsel_grunnlag(uuid, uuid, uuid, date, date),
  public.personal_opprett_vaktforesporsel(uuid, uuid, jsonb), public.personal_godta_vaktforesporsel(uuid, uuid, uuid, jsonb),
  public.personal_vaktforesporsel_steg(uuid, uuid, jsonb, jsonb), public.personal_vaktforesporsler_forfalt()
  to service_role;

-- --- 9. Endringer i kalenderen ----------------------------------------------------------

-- En endring som tar bort eller bytter ut en vakt en aktiv forespørsel
-- gjelder (en planlegger, et avsluttet medlemskap), avslutter den
-- (`ugyldig`). En endring hos den som har forespørselen nå, eller i et
-- fagmiljø der en overtakelse venter på en mottaker, gjør at serveren
-- vurderer den på nytt (skjerming, statuser, medlemskap). Ikke når
-- forespørselen selv gjennomføres.
create function personal.vaktforesporsler_etter_endring(celler jsonb, borte uuid[])
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  r uuid;
begin
  if current_setting('personal.opphav', true) = 'vaktforesporsel' or not exists (
    select 1 from personal.vaktforesporsler f
    where f.tilstand = 'aktiv' and f.fagmiljo_id in (select (c ->> 'fagmiljo')::uuid from jsonb_array_elements(celler) c)
  ) then
    return;
  end if;
  for r in
    select distinct v.foresporsel_id from personal.vaktforesporsel_vakter v where v.oppforing_id = any (borte) order by 1
  loop
    perform personal.avslutt_vaktforesporsel(r, 'ugyldig');
  end loop;
  update personal.vaktforesporsler f set vurderes_kl = now()
  where f.tilstand = 'aktiv'
    and (f.vurderes_kl is null or f.vurderes_kl > now())
    and f.fagmiljo_id in (select (c ->> 'fagmiljo')::uuid from jsonb_array_elements(celler) c)
    and (
      exists (
        select 1 from personal.vaktforesporsel_mottakere m
        join jsonb_array_elements(celler) c on (c ->> 'medarbeider')::uuid = m.medarbeider_id
        where m.foresporsel_id = f.id and m.avsluttet is null
      )
      or (f.art = 'overtakelse' and not exists (
        select 1 from personal.vaktforesporsel_mottakere m where m.foresporsel_id = f.id and m.avsluttet is null))
    );
end;
$$;

create function personal.vaktforesporsler_ny()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  perform personal.vaktforesporsler_etter_endring(
    (select coalesce(jsonb_agg(distinct jsonb_build_object('fagmiljo', n.fagmiljo_id, 'medarbeider', n.medarbeider_id)), '[]'::jsonb) from nye n),
    '{}');
  return null;
end;
$$;

create function personal.vaktforesporsler_endret()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  perform personal.vaktforesporsler_etter_endring(
    (select coalesce(jsonb_agg(distinct jsonb_build_object('fagmiljo', x.fagmiljo_id, 'medarbeider', x.medarbeider_id)), '[]'::jsonb)
     from (select fagmiljo_id, medarbeider_id from nye union select fagmiljo_id, medarbeider_id from gamle) x),
    array(select g.id from gamle g
          where not exists (select 1 from nye n where n.id = g.id and n.medarbeider_id = g.medarbeider_id and n.dato = g.dato and n.status_id = g.status_id)));
  return null;
end;
$$;

create function personal.vaktforesporsler_slettet()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  perform personal.vaktforesporsler_etter_endring(
    (select coalesce(jsonb_agg(distinct jsonb_build_object('fagmiljo', g.fagmiljo_id, 'medarbeider', g.medarbeider_id)), '[]'::jsonb) from gamle g),
    array(select g.id from gamle g));
  return null;
end;
$$;

revoke all on function personal.vaktforesporsler_etter_endring(jsonb, uuid[]), personal.vaktforesporsler_ny(),
  personal.vaktforesporsler_endret(), personal.vaktforesporsler_slettet()
  from public, anon, authenticated, service_role;

create trigger oppforinger_vaktforesporsler_ny after insert on personal.oppforinger
referencing new table as nye for each statement execute function personal.vaktforesporsler_ny();
create trigger oppforinger_vaktforesporsler_endret after update on personal.oppforinger
referencing old table as gamle new table as nye for each statement execute function personal.vaktforesporsler_endret();
create trigger oppforinger_vaktforesporsler_slettet after delete on personal.oppforinger
referencing old table as gamle for each statement execute function personal.vaktforesporsler_slettet();

-- --- 10. Varslene på enheten og e-posten -----------------------------------------------

insert into intern.enhetsvarselformal (formal, funksjon, tilgang, kontroll, standard, frist, sti_monster, rekkefolge, obligatorisk)
values ('vaktforesporsel', 'personal-vaktforesporsler', null, 'personal.vaktforesporsel_varselkontroll(uuid, text, jsonb, uuid)'::regprocedure, true,
  interval '1 day', '^#/personal/foresporsel/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$',
  34, true);
