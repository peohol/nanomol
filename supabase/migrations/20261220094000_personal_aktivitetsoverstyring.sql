-- Statusene fra felles aktiviteter etter #1028 (flere statuser per dag), #1106 (del av revisjonen #1072).
-- Fasit: docs/personal-aktiviteter.md §12.3–§12.4 og docs/personal.md §6.5.
--
-- 1. Overstyringen huskes. En status fra en aktivitet som endres for seg, blir en egen registrering
--    (§12.3). Før #1028 holdt den aktivitetens status borte fordi dagen bare hadde plass til én; nå kan
--    Møte stå sammen med Møte og Forskning sammen med Hjemmekontor, så avstemmingen la aktivitetens
--    status inn igjen ved siden av (og nullet ut svaret «Ja» på vaktvalget). Registreringen husker nå
--    forekomsten den overstyrer (`overstyrer_rot`/`overstyrer_dato`), og aktiviteten gir ikke statusen
--    så lenge den registreringen står. Slettes den, kommer aktivitetens status tilbake som før.
-- 2. Svaret godtar vakten. En aktivitet som gir en status med vaktvalg (Møte, Undervisning), gir svaret
--    som godtar vakten medarbeideren alt har den dagen (§6.5), i begge rekkefølger.
-- 3. «Slå av for meg» følger aktiviteten. For en aktivitet som ikke gjentas, gjelder bortvalget
--    aktiviteten (ikke datoen), og når en serie får en ny dato, flyttes bortvalgene like langt.
--    Angringen flytter dem tilbake.
-- 4. Lista over aktiviteter (`personal_aktiviteter`) bruker `personal.aktiv_paa` dag for dag, som
--    kalenderen og statusene, så en aktivitet ikke «gjelder meg» før første arbeidsdag (#1067).
--
-- Eldre data ryddes i 20261220094500_personal_aktivitetsoverstyring_rydding.sql.

-- --- 1. Overstyringen ---------------------------------------------------------------------------

-- Forekomsten (`<rot>:<opprinnelig dato>`) en egen registrering overstyrer. Bare utløseren under
-- setter den, og den faller bort med registreringen. Ingen fremmednøkkel, som for `aktivitet_rot`.
-- validerer-eksisterende-rader: kolonnene er nye og tomme i alle eldre rader, og regelen gjelder bare rader som har dem.
alter table personal.oppforinger
  add column overstyrer_rot uuid,
  add column overstyrer_dato date,
  add constraint oppforinger_overstyrer check (
    (overstyrer_rot is null) = (overstyrer_dato is null) and (overstyrer_rot is null or aktivitet_rot is null)
  );

comment on column personal.oppforinger.overstyrer_rot is
  'Aktiviteten registreringen overstyrer statusen fra (med overstyrer_dato): aktiviteten gir ikke statusen så lenge registreringen står (docs/personal-aktiviteter.md §12.3).';

-- Som før (20261217230000_personal_flere_statuser_perioder.sql), og en status fra en aktivitet som
-- endres for seg, husker forekomsten den kom fra. Merket står gjennom senere endringer av registreringen.
create or replace function personal.aktivitetsstatus_for_endring()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  forrige text;
begin
  if current_setting('personal.aktivitetsoperasjon', true) = 'ja' then
    return new;
  end if;
  -- En registrering tar bort statusen fra aktivitetene i cellen når de ikke kan stå sammen (#1028; med én status
  -- per dag alltid), også når en registrering får en ny status.
  if tg_op = 'INSERT' or (old.aktivitet_rot is null and new.status_id is distinct from old.status_id) then
    if tg_op = 'INSERT' then
      new.aktivitet_rot := null;
      new.aktivitet_dato := null;
      new.overstyrer_rot := null;
      new.overstyrer_dato := null;
    end if;
    if exists (
      select 1 from personal.oppforinger o
      where o.medarbeider_id = new.medarbeider_id and o.dato = new.dato and o.aktivitet_rot is not null and o.id <> new.id
        and not personal.kan_kombineres(personal.regler_for(new.fagmiljo_id, new.dato), o.status_id, new.status_id)
    ) then
      forrige := coalesce(current_setting('personal.aktivitetsoperasjon', true), '');
      perform set_config('personal.aktivitetsoperasjon', 'ja', true);
      delete from personal.oppforinger o
      where o.medarbeider_id = new.medarbeider_id and o.dato = new.dato and o.aktivitet_rot is not null and o.id <> new.id
        and not personal.kan_kombineres(personal.regler_for(new.fagmiljo_id, new.dato), o.status_id, new.status_id);
      perform set_config('personal.aktivitetsoperasjon', forrige, true);
    end if;
    if tg_op = 'INSERT' then
      return new;
    end if;
  end if;
  if old.aktivitet_rot is not null
     and (new.id, new.status_id, new.fra_min, new.til_min, new.merknad, new.laast, new.medarbeider_id, new.dato)
       is distinct from (old.id, old.status_id, old.fra_min, old.til_min, old.merknad, old.laast, old.medarbeider_id, old.dato) then
    new.overstyrer_rot := old.aktivitet_rot;
    new.overstyrer_dato := old.aktivitet_dato;
    new.aktivitet_rot := null;
    new.aktivitet_dato := null;
  else
    new.aktivitet_rot := old.aktivitet_rot;
    new.aktivitet_dato := old.aktivitet_dato;
    new.overstyrer_rot := old.overstyrer_rot;
    new.overstyrer_dato := old.overstyrer_dato;
  end if;
  return new;
end;
$$;

-- Som før (20261217211000), med forekomsten registreringen overstyrer (`overstyrer`), så appen kan vise
-- aktiviteten og svaret på den én gang (Min plan og Ukens aktiviteter).
create or replace function personal.oppforing_json(o personal.oppforinger, med_fritak boolean)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_strip_nulls(jsonb_build_object(
    'id', o.id,
    'medarbeider', o.medarbeider_id,
    'dato', o.dato,
    'status', o.status_id,
    'tid', case when o.fra_min is not null then jsonb_build_object('start', o.fra_min, 'end', o.til_min) end,
    'merknad', o.merknad,
    'laast', nullif(o.laast, false),
    'regelversjon', o.regelversjon,
    'revisjon', o.revisjon,
    'serie', case when o.serie is not null and intern.funksjon_tilgjengelig('personal-gjentakelser', o.fagmiljo_id, (select auth.uid())) then o.serie end,
    'aktivitet', case when o.aktivitet_rot is not null then o.aktivitet_rot || ':' || o.aktivitet_dato end,
    'overstyrer', case when o.overstyrer_rot is not null then o.overstyrer_rot || ':' || o.overstyrer_dato end
  )) || case when med_fritak then jsonb_build_object('fritak', o.fritak, 'fritak_revisjon', o.fritak_revisjon) else '{}'::jsonb end
$$;

-- --- 2. Svaret som godtar vakten ----------------------------------------------------------------

-- Svaret på vaktvalget som godtar vaktene medarbeideren alt har samme dag: det snevreste blant
-- statusen og variantene av den (`answerAccepting` i catalog.ts, docs/personal.md §6.5). Uten
-- vaktvalg, uten vakter eller uten et slikt svar: statusen selv. I plpgsql fordi den kalles per rad
-- (supabase/AGENTS.md).
create function personal.svar_som_godtar(regler jsonb, status text, vakter text[])
returns text
language plpgsql
immutable
set search_path = ''
as $$
declare
  familie constant text := coalesce(personal.statusdef(regler, status) ->> 'variantOf', status);
  svar text;
begin
  if vakter is null or cardinality(vakter) = 0 or not coalesce(personal.statusdef(regler, familie) ? 'acceptsDuties', false) then
    return status;
  end if;
  select s ->> 'id' into svar
  from jsonb_array_elements(regler -> 'statuses') with ordinality e (s, n)
  where s ? 'acceptsDuties' and coalesce(s ->> 'variantOf', s ->> 'id') = familie
    and (s -> 'acceptsDuties') ?& vakter
  order by jsonb_array_length(s -> 'acceptsDuties'), n desc
  limit 1;
  return coalesce(svar, status);
end;
$$;

revoke all on function personal.svar_som_godtar(jsonb, text, text[]) from public, anon, authenticated, service_role;

-- Som før (20261217230000), med to tillegg (#1106):
-- - en forekomst en egen registrering overstyrer (`overstyrer_rot`/`overstyrer_dato`), gir ikke
--   statusen den dagen, og står heller ikke i veien for statusen fra en annen aktivitet;
-- - en status med vaktvalg gis med svaret som godtar vaktene medarbeideren har den dagen
--   (`personal.svar_som_godtar`), så en vakt og et møte fra en aktivitet alltid passer sammen.
create or replace function personal.aktivitetsstatuser(fagmiljo uuid, datoer date[], medarbeider uuid default null)
returns table (medarbeider_id uuid, dato date, status_id text, fra_min smallint, til_min smallint, rot uuid, opprinnelig date, merknad text)
language sql
stable
security definer
set search_path = ''
as $$
  with grenser as (
    select min(d) as fra, max(d) as til from unnest(aktivitetsstatuser.datoer) d
  ),
  f as (
    select o.*, (o.dato + g)::date as dag
    from grenser
    cross join lateral personal.aktivitetsforekomster(aktivitetsstatuser.fagmiljo, grenser.fra, grenser.til) o
    cross join lateral generate_series(0, o.dager - 1) g
    where grenser.fra is not null and o.malgruppe ? 'status' and (o.dato + g)::date = any (aktivitetsstatuser.datoer)
      and intern.funksjonstilstand('personal-aktiviteter', aktivitetsstatuser.fagmiljo) <> 'av'
  ),
  st as (
    select s.bruker_id, s.fra, s.til, s.stilling_id
    from grenser
    cross join lateral intern.stillingsperioder(array(
      select x.bruker_id from personal.medarbeidere x
      where x.fagmiljo_id = aktivitetsstatuser.fagmiljo and x.bruker_id is not null
        and (aktivitetsstatuser.medarbeider is null or x.id = aktivitetsstatuser.medarbeider)
    ), grenser.fra, grenser.til) s
    where grenser.fra is not null and exists (select 1 from f where f.malgruppe ->> 'type' = 'stillinger')
  ),
  k as (
    select m.id as medarbeider_id, f.dag, f.malgruppe ->> 'status' as status_id,
      case when f.dager = 1 then f.fra_min end as fra_min,
      case when f.dager = 1 then f.til_min end as til_min,
      f.rot, f.opprinnelig,
      case when personal.merknadsfeil(f.tittel) is null then personal.merknad(f.tittel) end as merknad,
      row_number() over (partition by m.id, f.dag order by coalesce(f.fra_min, -1), f.tittel, f.rot, f.opprinnelig) as nr
    from f
    join personal.medarbeidere m on m.fagmiljo_id = aktivitetsstatuser.fagmiljo
      and (aktivitetsstatuser.medarbeider is null or m.id = aktivitetsstatuser.medarbeider)
    where personal.aktiv_paa(m, f.dag)
      and personal.angaar(f.malgruppe, m.id, case when f.malgruppe ->> 'type' = 'stillinger' then
        case when m.bruker_id is null then m.syntetisk_stilling_id
        else (select st.stilling_id from st where st.bruker_id = m.bruker_id and f.dag between st.fra and st.til limit 1) end end)
      and not exists (
        select 1 from personal.aktivitetsbortvalg b
        where b.rot = f.rot and b.medarbeider_id = m.id and (b.dato is null or b.dato = f.opprinnelig)
      )
      and not exists (
        select 1 from personal.oppforinger x
        where x.medarbeider_id = m.id and x.dato = f.dag and x.overstyrer_rot = f.rot and x.overstyrer_dato = f.opprinnelig
      )
      and personal.kan_gjentas(personal.regler_for(aktivitetsstatuser.fagmiljo, f.dag), f.malgruppe ->> 'status')
  )
  select k.medarbeider_id, k.dag,
    case when v.vakter is null then k.status_id
      else personal.svar_som_godtar(personal.regler_for(aktivitetsstatuser.fagmiljo, k.dag), k.status_id, v.vakter) end,
    k.fra_min::smallint, k.til_min::smallint, k.rot, k.opprinnelig, k.merknad
  from k
  -- Vaktene medarbeideren har den dagen (som `dutiesAt` i rules.ts: bemanningsbehov som ikke er en lettere oppgave).
  cross join lateral (
    select array_agg(x.status_id) as vakter
    from personal.oppforinger x
    cross join lateral (select personal.regler_for(aktivitetsstatuser.fagmiljo, k.dag) as regler) r
    where x.medarbeider_id = k.medarbeider_id and x.dato = k.dag and x.aktivitet_rot is null
      and exists (
        select 1 from jsonb_array_elements(r.regler -> 'staffing') b
        where b ->> 'statusId' = x.status_id and b ->> 'kind' is distinct from 'task'
      )
  ) v
  where not exists (
    select 1 from k i
    where i.medarbeider_id = k.medarbeider_id and i.dag = k.dag and i.nr < k.nr
      and not personal.kan_kombineres(personal.regler_for(aktivitetsstatuser.fagmiljo, k.dag), i.status_id, k.status_id)
  )
$$;

-- En ny registrering ved siden av en status fra en aktivitet (en vakt som publiseres eller legges inn
-- for hånd) stemmer av cellen med en gang, så svaret aktiviteten ga, godtar vakten. Bare når cellen har
-- en status fra en aktivitet; uten gjør en ny registrering ingen forskjell for dem.
create function personal.aktivitetsstatus_etter_ny()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if current_setting('personal.aktivitetsoperasjon', true) is distinct from 'ja' and exists (
    select 1 from personal.oppforinger o
    where o.medarbeider_id = new.medarbeider_id and o.dato = new.dato and o.aktivitet_rot is not null
  ) then
    perform personal.avstem_aktivitetsstatuser(new.fagmiljo_id, array[new.dato], new.medarbeider_id);
  end if;
  return null;
end;
$$;

revoke all on function personal.aktivitetsstatus_etter_ny() from public, anon, authenticated, service_role;

create trigger oppforinger_aktivitetsstatus_etter_ny
after insert on personal.oppforinger
for each row when (new.aktivitet_rot is null)
execute function personal.aktivitetsstatus_etter_ny();

-- --- 3. «Slå av for meg» følger aktiviteten -----------------------------------------------------

-- Bortvalgene som er flyttet med en serie: endringen i loggen, datoen de ble flyttet fra og hvor
-- mange dager. Angringen av endringen flytter dem tilbake (`personal_angre_aktivitet`).
create table personal.aktivitetsbortvalgflytt (
  logg bigint primary key references personal.aktivitetslogg (id) on delete cascade,
  fra date not null,
  dager integer not null,
  constraint aktivitetsbortvalgflytt_dager check (dager <> 0)
);

alter table personal.aktivitetsbortvalgflytt enable row level security;

comment on table personal.aktivitetsbortvalgflytt is
  'Bortvalgene («Slå av for meg») som ble flyttet sammen med en serie, per endring i aktivitetsloggen, så angringen kan flytte dem tilbake (docs/personal-aktiviteter.md §12.4).';

revoke all on table personal.aktivitetsbortvalgflytt from public, anon, authenticated, service_role;

-- Flytter bortvalgene av enkeltforekomster fra og med `fra` like mange dager som serien er flyttet.
-- Et bortvalg som alt står på den nye datoen, står.
create function personal.flytt_bortvalg(rot uuid, fra date, dager integer)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  rader personal.aktivitetsbortvalg[];
begin
  if dager is null or dager = 0 then
    return;
  end if;
  with tatt as (
    delete from personal.aktivitetsbortvalg b
    where b.rot = flytt_bortvalg.rot and b.dato >= flytt_bortvalg.fra
      -- En forekomst som står for seg selv eller er endret for seg, beholder identiteten sin når serien flyttes.
      and not exists (select 1 from personal.aktivitetsserier x where x.rot = b.rot and x.opprinnelig = b.dato)
      and not exists (
        select 1 from personal.aktivitetsunntak u
        join personal.aktivitetsserier x on x.id = u.serie_id
        where x.rot = b.rot and u.dato = b.dato and u.art = 'endret'
      )
    returning b.*
  )
  select array_agg(t) into rader from tatt t;
  insert into personal.aktivitetsbortvalg (fagmiljo_id, rot, dato, medarbeider_id, kl)
  select r.fagmiljo_id, r.rot, r.dato + flytt_bortvalg.dager, r.medarbeider_id, r.kl
  from unnest(rader) r
  on conflict do nothing;
end;
$$;

revoke all on function personal.flytt_bortvalg(uuid, date, integer) from public, anon, authenticated, service_role;

-- En aktivitet som ikke gjentas: roten har én rad, uten regel, og den er ikke en forekomst som står for
-- seg selv i en serie. I plpgsql fordi ryddingen kaller den per rad (supabase/AGENTS.md).
create function personal.er_enkeltaktivitet(rot uuid)
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  return coalesce((
    select count(*) = 1 and bool_and(s.regel is null and s.opprinnelig is null)
    from personal.aktivitetsserier s where s.rot = er_enkeltaktivitet.rot
  ), false);
end;
$$;

revoke all on function personal.er_enkeltaktivitet(uuid) from public, anon, authenticated, service_role;

-- Som før (20261209100000), men for en aktivitet som ikke gjentas, gjelder bortvalget aktiviteten og
-- ikke datoen (lagres som «alle»), så det følger aktiviteten når den flyttes. Serveren avgjør det,
-- så appen sender «bare denne» som før, også eldre versjoner.
create or replace function public.personal_velg_bort_aktivitet(fagmiljo uuid, forekomst text, dato date, alle boolean, bort boolean)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  r constant text := personal.krev_skrivetilgang(personal_velg_bort_aktivitet.fagmiljo, 'editOwnStatus');
  valgt_rot uuid;
  valgt_dato date;
  m personal.medarbeidere;
  stilling uuid;
  dager integer;
  hele boolean;
begin
  perform intern.krev_funksjon('personal-aktiviteter', personal_velg_bort_aktivitet.fagmiljo);
  if forekomst is null or forekomst !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}:\d{4}-\d{2}-\d{2}$'
     or dato is null or alle is null or bort is null or personal.som_dato(split_part(forekomst, ':', 2)) is null then
    raise exception 'Bortvalget har feil form.' using errcode = '22023';
  end if;
  valgt_rot := split_part(forekomst, ':', 1)::uuid;
  valgt_dato := split_part(forekomst, ':', 2)::date;
  select * into m from personal.medarbeidere x
  where x.id = personal.meg(personal_velg_bort_aktivitet.fagmiljo, (select auth.uid()));
  if m.id is null then
    raise exception 'Bare medarbeidere i kalenderen kan velge bort en aktivitet.' using errcode = '42501';
  end if;
  stilling := case when m.bruker_id is null then m.syntetisk_stilling_id
    else (select s.stilling_id from intern.stillingsperioder(array[m.bruker_id], dato, dato) s limit 1) end;
  select o.dager into dager
  from personal.aktivitetsforekomster(personal_velg_bort_aktivitet.fagmiljo, dato, dato) o
  where o.rot = valgt_rot and o.opprinnelig = valgt_dato
    and o.dato = personal_velg_bort_aktivitet.dato and personal.angaar(o.malgruppe, m.id, stilling);
  if not personal.aktiv_paa(m, dato) or dager is null then
    raise exception 'Aktiviteten finnes ikke.' using errcode = 'P0002';
  end if;
  hele := alle or personal.er_enkeltaktivitet(valgt_rot);
  -- En forekomst som er over, endres ikke; en som pågår over flere dager, kan velges bort for dagene som står igjen
  -- (avstemmingen rører aldri en dato før i dag).
  if not alle and dato + (dager - 1) < personal.i_dag(personal_velg_bort_aktivitet.fagmiljo) then
    raise exception 'En aktivitet før i dag kan ikke endres.' using errcode = '22023';
  end if;

  if bort then
    if hele then
      delete from personal.aktivitetsbortvalg b where b.rot = valgt_rot and b.medarbeider_id = m.id and b.dato is not null;
    end if;
    insert into personal.aktivitetsbortvalg (fagmiljo_id, rot, dato, medarbeider_id)
    values (m.fagmiljo_id, valgt_rot, case when not hele then valgt_dato end, m.id)
    on conflict do nothing;
  else
    delete from personal.aktivitetsbortvalg b
    where b.rot = valgt_rot and b.medarbeider_id = m.id
      and (hele or b.dato = valgt_dato);
  end if;
  perform personal.ring_klokker(array[m.fagmiljo_id], '{}', 'aktiviteter');
  return jsonb_strip_nulls(jsonb_build_object('bortvalgt', personal.bortvalg(valgt_rot, valgt_dato, m.id)));
end;
$$;

-- Som før (20261209125706_personal_aktiviteter_bakover.sql), og når serien får en ny dato, flyttes
-- bortvalgene av enkeltforekomster fra datoen like mange dager (`personal.flytt_bortvalg`). Flyttingen
-- står ved endringen i loggen, så angringen kan gjøre den om.
create or replace function public.personal_endre_aktivitet(fagmiljo uuid, serie uuid, revisjon integer, omfang text, dato date, aktivitet jsonb)
returns jsonb
language plpgsql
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
  -- Dagene serien flyttes, når den får en ny dato: bortvalgene av enkeltforekomster følger med (#1106).
  flytt integer := 0;
  svar jsonb;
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
    perform personal.krev_gyldig_aktivitet(personal_endre_aktivitet.fagmiljo, personal_endre_aktivitet.aktivitet, null, gammel);
    n := personal.med_aktivitet(s, personal_endre_aktivitet.fagmiljo, personal_endre_aktivitet.aktivitet);
    n.regel := case when s.opprinnelig is null then n.regel end;
    n := personal.lagre_aktivitet(n);
    d := least(s.start, n.start);

  elsif personal_endre_aktivitet.omfang = 'bare_denne' then
    d := personal.effektiv_dato(s, personal_endre_aktivitet.dato);
    if d is null then
      raise exception 'Forekomsten finnes ikke i serien.' using errcode = '22023';
    end if;
    perform personal.krev_gyldig_aktivitet(personal_endre_aktivitet.fagmiljo, personal_endre_aktivitet.aktivitet - 'regel', null, gammel);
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
    if personal_endre_aktivitet.omfang = 'hele' and vist.start < i_dag then
      raise exception 'Hele serien endres fra i dag. Velg «Denne og alle fremtidige» for en tidligere dato.' using errcode = '22023';
    end if;
    perform personal.krev_gyldig_aktivitet(personal_endre_aktivitet.fagmiljo, personal_endre_aktivitet.aktivitet, null, gammel);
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
      -- Eieridentiteten, ikke bare kontoen: den samme kontoen med og uten en medarbeider fra «Vis som» er to eiere.
      if exists (select 1 from unnest(senere) z where personal.eierident(z.eier, z.eier_som) is distinct from personal.eierident(m.eier, m.eier_som)) then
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
      -- Den nye delen begynner ikke før delen den erstatter, og «hele serien» ikke før i dag.
      if start < greatest(n.gyldig_fra, case when personal_endre_aktivitet.omfang = 'hele' then i_dag end) then
        raise exception 'Datoen må være fra og med %.', to_char(greatest(n.gyldig_fra, case when personal_endre_aktivitet.omfang = 'hele' then i_dag end), 'DD.MM.YYYY') using errcode = '22023';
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
      flytt := start - vist.start;
      perform personal.flytt_bortvalg(s.rot, fra, flytt);
    end if;
  end if;

  svar := personal.logg_aktivitet(personal_endre_aktivitet.fagmiljo, s.rot, 'endret', personal_endre_aktivitet.omfang, d, foer);
  if flytt <> 0 then
    insert into personal.aktivitetsbortvalgflytt (logg, fra, dager) values ((svar ->> 'logg')::bigint, fra, flytt);
  end if;
  return svar;
end;
$$;


-- Som før (20261215010000_personal_aktivitetshistorikk.sql), med bortvalgene endringen flyttet.
create or replace function public.personal_angre_aktivitet(fagmiljo uuid, logg bigint)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  meg constant uuid := (select auth.uid());
  l personal.aktivitetslogg;
  naa jsonb;
  rader text[];
  r text;
  e jsonb;
  bf personal.aktivitetsbortvalgflytt;
  svar jsonb;
begin
  perform personal.krev_skrivetilgang(personal_angre_aktivitet.fagmiljo, 'createActivity');
  perform intern.krev_funksjon('personal-aktiviteter', personal_angre_aktivitet.fagmiljo);
  select * into l from personal.aktivitetslogg y where y.id = personal_angre_aktivitet.logg and y.fagmiljo_id = personal_angre_aktivitet.fagmiljo;
  if l.id is null then
    raise exception 'Endringen finnes ikke.' using errcode = 'P0002';
  end if;
  perform personal.las_rot(l.rot);
  naa := personal.rot_json(l.rot, false);
  rader := personal.ulike_aktivitetsrader(l.foer, l.etter);
  foreach r in array rader loop
    if personal.radinnhold(personal.rad_i(naa, r)) is distinct from personal.radinnhold(personal.rad_i(l.etter, r)) then
      raise exception 'Aktiviteten er endret siden. Den er hentet på nytt.' using errcode = 'PT409';
    end if;
    foreach e in array array_remove(array[personal.rad_i(naa, r), personal.rad_i(l.foer, r)], null) loop
      if (personal.aktivitetsmyndighet('fagmiljo', personal_angre_aktivitet.fagmiljo, null, personal.eierident_json(e), meg)).administrere is not true then
        raise exception 'En annen del av serien har en annen eier. Be den lokale administratoren om å endre den.' using errcode = '42501';
      end if;
    end loop;
  end loop;
  if l.dato is null then
    raise exception 'Endringen kan ikke angres.' using errcode = '22023';
  end if;
  perform personal.skriv_aktivitetsrader(personal_angre_aktivitet.fagmiljo, l.rot, l.foer, rader);
  -- Bortvalgene endringen flyttet med serien, flyttes tilbake (og frem igjen når angringen angres).
  select * into bf from personal.aktivitetsbortvalgflytt x where x.logg = l.id;
  if bf.logg is not null then
    perform personal.flytt_bortvalg(l.rot, bf.fra + bf.dager, -bf.dager);
  end if;
  begin
    svar := personal.logg_aktivitet(personal_angre_aktivitet.fagmiljo, l.rot, 'angret', l.omfang, l.dato, naa);
  exception when sqlstate '23514' or sqlstate '22023' then
    -- Andre deler av serien er endret siden på en måte som ikke går sammen med angringen.
    raise exception 'Aktiviteten er endret siden. Den er hentet på nytt.' using errcode = 'PT409';
  end;
  if bf.logg is not null then
    insert into personal.aktivitetsbortvalgflytt (logg, fra, dager) values ((svar ->> 'logg')::bigint, bf.fra + bf.dager, -bf.dager);
  end if;
  return svar;
end;
$$;


-- --- 4. Lista over aktiviteter følger kalenderen ------------------------------------------------

-- Som før (20261209100000_personal_aktivitetsstatuser.sql), men hvem aktiviteten gjelder, avgjøres som for
-- statusene: `personal.aktiv_paa` og stillingen dag for dag. Før regnet lista medlemskapet selv på forekomstens
-- første dag og kjente ikke første arbeidsdag (#1067), så en nyansatt fikk aktiviteter «som gjelder meg» i
-- Ukens aktiviteter, Min plan og kalenderabonnementet på dager kalenderen sa «Ikke begynt».
create or replace function public.personal_aktiviteter(fagmiljo uuid, fra date, til date)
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
  ident uuid;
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
  ident := personal.aktivitetsident(personal_aktiviteter.fagmiljo, meg);
  return coalesce((
    with stillinger as (
      select s.fra, s.til, s.stilling_id
      from intern.stillingsperioder(array[m.bruker_id], personal_aktiviteter.fra - 31, personal_aktiviteter.til + 31) s
      where m.bruker_id is not null
      union all
      select date '2000-01-01', date '2099-12-31', m.syntetisk_stilling_id where m.bruker_id is null
    ),
    f as (
      select o.*
      from personal.aktivitetsforekomster(personal_aktiviteter.fagmiljo, personal_aktiviteter.fra, personal_aktiviteter.til) o
      where o.dato <= personal_aktiviteter.til and o.dato + (o.dager - 1) >= personal_aktiviteter.fra
    ),
    -- Dag for dag, som statusene (`personal.aktivitetsstatuser`): medarbeideren er med i kalenderen dagen
    -- (`personal.aktiv_paa`, også første arbeidsdag, #1067), og aktiviteten gjelder når den gjelder minst én av dagene.
    g as (
      select f.*, d.aktiv, d.gjelder_meg
      from f
      cross join lateral (
        select coalesce(bool_or(a.aktiv), false) as aktiv,
          coalesce(bool_or(a.aktiv and personal.angaar(f.malgruppe, m.id,
            (select st.stilling_id from stillinger st where a.dag between st.fra and st.til limit 1))), false) as gjelder_meg
        from (
          select (f.dato + n)::date as dag, personal.aktiv_paa(m, (f.dato + n)::date) as aktiv
          from generate_series(0, f.dager - 1) n
        ) a
      ) d
      where d.aktiv
    )
    select jsonb_agg(jsonb_build_object(
      'id', g.rot || ':' || g.opprinnelig,
      'dato', g.dato,
      'sluttdato', g.dato + (g.dager - 1),
      'fra', g.fra_min,
      'til', g.til_min,
      'tittel', g.tittel,
      'beskrivelse', g.beskrivelse,
      'kategori', personal.kategori_json(g.kategori_id),
      'gjentas', g.gjentas,
      'endret', g.endret,
      'omfang', omfang,
      'gjelder_meg', g.gjelder_meg
    ) || jsonb_strip_nulls(jsonb_build_object(
      'synlig', g.malgruppe -> 'synlig',
      'status', g.malgruppe -> 'status',
      'bortvalgt', case when g.gjelder_meg then personal.bortvalg(g.rot, g.opprinnelig, m.id) end
    )) || case when alle or g.eier = ident then jsonb_build_object('kan_endre', true, 'serie', g.serie_id, 'opprinnelig', g.opprinnelig,
           'revisjon', (select r.revisjon from personal.aktivitetsrotter r where r.rot = g.rot))
         else '{"kan_endre": false}'::jsonb end
      order by g.dato, g.fra_min nulls first, g.tittel, g.rot, g.opprinnelig)
    from g
    where g.gjelder_meg or g.malgruppe -> 'synlig' = 'true'::jsonb
  ), '[]'::jsonb);
end;
$$;

