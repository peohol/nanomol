-- Personal (#891): en status fra en aktivitet har aktivitetens tittel som
-- merknad (docs/personal-aktiviteter.md §12.3).
--
-- Peder 11.12.2026: statusene fra en aktivitet sa bare «Fra en aktivitet»;
-- de skal heller ha aktivitetens navn som merknad.
--
-- - `personal.aktivitetsstatuser` gir også merknaden: tittelen på
--   forekomsten (også en endret forekomst), slik den står som merknad
--   (`personal.merknad`), eller ingen når tittelen ikke er en gyldig merknad
--   (`personal.merknadsfeil`). Titlene kontrolleres for lengde og
--   fødselsnummer, men ikke for ordene som avslører fraværsgrunn eller helse;
--   en slik tittel blir derfor ingen merknad.
-- - `personal.avstem_aktivitetsstatuser` skriver merknaden når den setter inn
--   eller endrer en avledet status, og en avledet status med en annen merknad
--   stemmer ikke lenger (en ny tittel gir en ny merknad). En vanlig
--   registrering røres som før ikke.
-- - Til slutt stemmes alle fagmiljøene av én gang
--   (`personal.avstem_alle_aktivitetsstatuser`), så statusene fra i dag får
--   merknaden med en gang og ikke først ved timesjobben. Datoer før i dag
--   endres ikke (§12.3). En endret merknad alene gir ingen varsler.
--
-- Tilbakeføring: `personal.aktivitetsstatuser` og
-- `personal.avstem_aktivitetsstatuser` som i
-- 20261209100000_personal_aktivitetsstatuser.sql; merknadene som står, blir
-- da stående til statusen ellers endres.

drop function personal.aktivitetsstatuser(uuid, date[], uuid);

-- Som før (20261209100000_personal_aktivitetsstatuser.sql), med merknaden.
create function personal.aktivitetsstatuser(fagmiljo uuid, datoer date[], medarbeider uuid default null)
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
      -- Med aktivitetene slått av gir de ingen status; avstemmingen tar bort dem som står fra i dag.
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
      and personal.kan_gjentas(personal.regler_for(aktivitetsstatuser.fagmiljo, f.dag), f.malgruppe ->> 'status')
  )
  select k.medarbeider_id, k.dag, k.status_id, k.fra_min::smallint, k.til_min::smallint, k.rot, k.opprinnelig, k.merknad from k where k.nr = 1
$$;

-- Som før (20261209100000_personal_aktivitetsstatuser.sql), med merknaden.
create or replace function personal.avstem_aktivitetsstatuser(fagmiljo uuid, datoer date[], medarbeider uuid default null)
returns integer
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  forrige constant text := coalesce(current_setting('personal.aktivitetsoperasjon', true), '');
  i_dag date;
  dager date[];
  x record;
  m personal.medarbeidere;
  antall integer := 0;
begin
  if datoer is null or cardinality(datoer) = 0 or not personal.har_aktivitetsstatuser(avstem_aktivitetsstatuser.fagmiljo) then
    return 0;
  end if;
  i_dag := personal.i_dag(avstem_aktivitetsstatuser.fagmiljo);
  select coalesce(array_agg(distinct d order by d), '{}') into dager
  from unnest(datoer) d
  where d between i_dag and personal.seriehorisont(avstem_aktivitetsstatuser.fagmiljo);
  if cardinality(dager) = 0 then
    return 0;
  end if;
  perform personal.las_oppsett(avstem_aktivitetsstatuser.fagmiljo);
  perform personal.las_dag(avstem_aktivitetsstatuser.fagmiljo, d.d) from (select y as d from unnest(dager) y order by 1) d;
  perform set_config('personal.aktivitetsoperasjon', 'ja', true);
  for x in
    with o as (
      select * from personal.aktivitetsstatuser(avstem_aktivitetsstatuser.fagmiljo, dager, avstem_aktivitetsstatuser.medarbeider)
    ),
    r as (
      select * from personal.oppforinger y
      where y.fagmiljo_id = avstem_aktivitetsstatuser.fagmiljo and y.dato = any (dager)
        and (avstem_aktivitetsstatuser.medarbeider is null or y.medarbeider_id = avstem_aktivitetsstatuser.medarbeider)
    )
    select coalesce(o.medarbeider_id, r.medarbeider_id) as medarbeider_id, coalesce(o.dato, r.dato) as dato,
      o.status_id, o.fra_min, o.til_min, o.rot, o.opprinnelig, o.merknad, r.id as rad, r.status_id as har
    from o
    full join r on r.medarbeider_id = o.medarbeider_id and r.dato = o.dato
    where (r.id is null and o.medarbeider_id is not null)
       or (r.aktivitet_rot is not null and (o.medarbeider_id is null
         or (o.status_id, o.fra_min, o.til_min, o.rot, o.opprinnelig, o.merknad)
           is distinct from (r.status_id, r.fra_min, r.til_min, r.aktivitet_rot, r.aktivitet_dato, r.merknad)))
    order by 2, 1
  loop
    select * into m from personal.medarbeidere y where y.id = x.medarbeider_id;
    if x.status_id is not null and x.har is distinct from x.status_id
       and cardinality(personal.statusbrudd(m, x.dato, x.status_id, true, null, false)) > 0 then
      x.status_id := null;
      continue when x.rad is null;
    end if;
    if x.status_id is null then
      delete from personal.oppforinger y where y.id = x.rad;
    elsif x.rad is null then
      insert into personal.oppforinger (fagmiljo_id, medarbeider_id, dato, status_id, fra_min, til_min, merknad, laast, regelversjon, aktivitet_rot, aktivitet_dato)
      values (m.fagmiljo_id, m.id, x.dato, x.status_id, x.fra_min, x.til_min, x.merknad, false,
        (personal.oppsett_for(m.fagmiljo_id, x.dato)).versjon, x.rot, x.opprinnelig);
    elsif x.har = x.status_id then
      update personal.oppforinger y
      set fra_min = x.fra_min, til_min = x.til_min, merknad = x.merknad, aktivitet_rot = x.rot, aktivitet_dato = x.opprinnelig
      where y.id = x.rad;
    else
      -- En ny status er en ny registrering, uten fritaket til den forrige.
      update personal.oppforinger y
      set id = gen_random_uuid(), status_id = x.status_id, fra_min = x.fra_min, til_min = x.til_min, merknad = x.merknad,
        fritak = false, regelversjon = (personal.oppsett_for(m.fagmiljo_id, x.dato)).versjon,
        aktivitet_rot = x.rot, aktivitet_dato = x.opprinnelig
      where y.id = x.rad;
    end if;
    antall := antall + 1;
  end loop;
  perform set_config('personal.aktivitetsoperasjon', forrige, true);
  return antall;
end;
$$;

revoke all on function personal.aktivitetsstatuser(uuid, date[], uuid) from public, anon, authenticated, service_role;
revoke all on function personal.avstem_aktivitetsstatuser(uuid, date[], uuid) from public, anon, authenticated, service_role;

-- Statusene fra i dag får merknaden med en gang.
select personal.avstem_alle_aktivitetsstatuser();
