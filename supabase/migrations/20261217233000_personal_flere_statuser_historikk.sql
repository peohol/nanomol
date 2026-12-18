-- Flere statuser per medarbeider per dag, etappe E (#1028, docs/personal-database.md
-- «Endringshistorikken og gjenopprettingen»): endringsloggen fører registreringens ID, så
-- historikken, opphavet og gjenopprettingen følger hver registrering for seg. Eldre rader er uten
-- ID; da hadde en dag høyst én registrering, og dagen er registreringen.
--
-- Uten kombinasjoner i katalogen har hver dag én registrering, og alt er som før.

alter table personal.endringer add column oppforing_id uuid;

comment on column personal.endringer.oppforing_id is
  'Registreringen (personal.oppforinger.id) raden gjelder, fra #1028. Uten fremmednøkkel: registreringen kan være slettet. Tom i eldre rader.';

CREATE OR REPLACE FUNCTION personal.logg_oppforing()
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

-- Den skjermede loggen, nå med registreringens ID.
drop function personal.synlige_endringer(uuid, boolean);

CREATE FUNCTION personal.synlige_endringer(fagmiljo uuid, med_fritak boolean)
 RETURNS TABLE(id bigint, medarbeider_id uuid, dato date, kl timestamp with time zone, aktor uuid, aktor_medarbeider uuid, opphav text, foer jsonb, etter jsonb, oppforing_id uuid)
 LANGUAGE sql
 STABLE
AS $function$
  select x.id, x.medarbeider_id, x.dato, x.kl, x.aktor, x.aktor_medarbeider, x.opphav, x.foer, x.etter, x.oppforing_id
  from (
    select e.id, e.medarbeider_id, e.dato, e.kl, e.aktor, e.aktor_medarbeider, e.opphav,
      case when synlige_endringer.med_fritak then e.foer else e.foer - 'fritak' end as foer,
      case when synlige_endringer.med_fritak then e.etter else e.etter - 'fritak' end as etter,
      e.oppforing_id
    from personal.endringer e
    where e.fagmiljo_id = synlige_endringer.fagmiljo
  ) x
  where x.foer is distinct from x.etter
$function$
;

revoke all on function personal.synlige_endringer(uuid, boolean) from public, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION personal.historikksvar(fagmiljo uuid, ider bigint[], med_fritak boolean)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  with r as (
    select e.*,
      e.aktor is not null and exists (
        select 1 from personal.vaktplanansvarlige v
        where v.fagmiljo_id = historikksvar.fagmiljo and v.bruker_id = e.aktor and v.fra <= e.kl and (v.til is null or v.til > e.kl)
      ) as vpa
    from personal.synlige_endringer(historikksvar.fagmiljo, historikksvar.med_fritak) e
    where e.id = any (historikksvar.ider)
  ),
  a as (
    select x.aktor, x.aktor_medarbeider, x.vpa, row_number() over (order by x.aktor, x.aktor_medarbeider, x.vpa) - 1 as nr
    from (select distinct r.aktor, r.aktor_medarbeider, r.vpa from r where r.aktor is not null) x
  ),
  navn as (
    select a.nr, a.aktor, a.vpa, m.id as medarbeider, m as person
    from a
    left join personal.medarbeidere m
      on m.fagmiljo_id = historikksvar.fagmiljo
     and m.id = coalesce(a.aktor_medarbeider, (
       select x.id from personal.medarbeidere x where x.fagmiljo_id = historikksvar.fagmiljo and x.bruker_id = a.aktor
     ))
  )
  select jsonb_build_object(
    'rader', coalesce((
      select jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
        'id', r.id,
        'medarbeider', r.medarbeider_id,
        'dato', r.dato,
        'kl', r.kl,
        'aktor', (select a.nr from a where a.aktor = r.aktor and a.aktor_medarbeider is not distinct from r.aktor_medarbeider and a.vpa = r.vpa),
        'opphav', r.opphav,
        'foer', r.foer,
        'etter', r.etter,
        'oppforing', r.oppforing_id
      )) order by r.kl, r.id)
      from r
    ), '[]'::jsonb),
    'aktorer', coalesce((
      select jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
        'medarbeider', n.medarbeider,
        'navn', case
          when n.medarbeider is not null then personal.medarbeidernavn(n.person)
          else (select coalesce(nullif(btrim(concat_ws(' ', p.first_name, p.last_name)), ''), p.username) from public.profiles p where p.id = n.aktor)
        end,
        'rolle', case
          when personal.reell_rolle(historikksvar.fagmiljo, n.aktor) = 'localAdmin' then 'localAdmin'
          when n.vpa then 'planner'
        end
      )) order by n.nr)
      from navn n
    ), '[]'::jsonb)
  )
$function$
;

CREATE OR REPLACE FUNCTION public.personal_registreringshistorikk(fagmiljo uuid, medarbeider uuid, fra date, til date)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  f constant uuid := personal_registreringshistorikk.fagmiljo;
  m constant uuid := personal_registreringshistorikk.medarbeider;
  r constant text := personal.krev_tilgang(f, 'editCalendar');
  med_fritak constant boolean := personal.kan(r, 'manageExemption');
  -- Så langt går forløpene over fridager (`LENGSTE_FRIDAGSRUNDE`), med litt til.
  kant constant integer := 35;
  lengst constant integer := 400;
  lo date := personal_registreringshistorikk.fra;
  hi date := personal_registreringshistorikk.til;
  a date;
  b date;
  ider bigint[];
  svar jsonb;
begin
  if m is null or lo is null or hi is null or hi < lo or hi - lo > lengst then
    raise exception 'Medarbeideren og et tidsrom på høyst % dager må stå der.', lengst using errcode = '22023';
  end if;
  if not exists (select 1 from personal.medarbeidere x where x.id = m and x.fagmiljo_id = f) then
    raise exception 'Ukjent medarbeider.' using errcode = '22023';
  end if;
  for i in 1..8 loop
    select min(e.dato), max(e.dato) into a, b
    from personal.synlige_endringer(f, med_fritak) e
    where e.medarbeider_id = m
      and e.kl in (
        select x.kl from personal.synlige_endringer(f, med_fritak) x
        where x.medarbeider_id = m and x.dato between lo - kant and hi + kant
      );
    a := greatest(least(coalesce(a, lo), lo), personal_registreringshistorikk.fra - lengst);
    b := least(greatest(coalesce(b, hi), hi), personal_registreringshistorikk.til + lengst);
    exit when a = lo and b = hi;
    lo := a;
    hi := b;
  end loop;
  lo := lo - kant;
  hi := hi + kant;

  select coalesce(array_agg(x.id), '{}') into ider from (
    select e.id from personal.synlige_endringer(f, med_fritak) e
    where e.medarbeider_id = m and e.dato between lo and hi
    union
    -- Motparten i den samme handlingen: en annen medarbeider med den samme statusen på den samme datoen.
    select o.id
    from personal.synlige_endringer(f, med_fritak) e
    join personal.synlige_endringer(f, med_fritak) o
      on o.kl = e.kl and o.dato = e.dato and o.medarbeider_id <> m
     and (
       o.foer ->> 'status' in (e.foer ->> 'status', e.etter ->> 'status')
       or o.etter ->> 'status' in (e.foer ->> 'status', e.etter ->> 'status')
     )
    where e.medarbeider_id = m and e.dato between lo and hi
  ) x;

  svar := personal.historikksvar(f, ider, med_fritak);
  return svar || jsonb_build_object(
    'medarbeider', m,
    'fra', lo,
    'til', hi,
    'celler', coalesce((
      -- Med ID-en, så historikken følger hver registrering for seg når dagen har flere (#1028).
      select jsonb_agg(personal.oppforing_json(o, med_fritak) - 'medarbeider' - 'regelversjon' - 'revisjon' - 'fritak_revisjon'
        order by o.dato, personal.visningsrang(personal.regler_for(o.fagmiljo_id, o.dato), o.status_id), o.id)
      from personal.oppforinger o
      where o.fagmiljo_id = f and o.medarbeider_id = m and o.dato between lo and hi
    ), '[]'::jsonb),
    'serier', case
      when intern.funksjon_tilgjengelig('personal-gjentakelser', f, (select auth.uid())) then personal.seriebilder(f, m, null, null)
      else '[]'::jsonb
    end,
    'publiseringer', coalesce((
      select jsonb_agg(jsonb_strip_nulls(jsonb_build_object('kl', p.kl, 'trukket', p.trukket_tilbake_kl)) order by p.id)
      from personal.publiseringer p where p.fagmiljo_id = f
    ), '[]'::jsonb),
    'gjenopprettinger', coalesce((
      select jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
        'medarbeider', g.medarbeider_id, 'kl', g.kl, 'omfang', g.omfang, 'fra', g.fra, 'til', g.til,
        'tilstand', g.tilstand_kl, 'foer', nullif(g.tilstand_foer, false)
      )) order by g.id)
      from personal.gjenopprettinger g where g.fagmiljo_id = f and g.medarbeider_id = m
    ), '[]'::jsonb)
  );
end;
$function$
;

-- Opphavet til én registrering. Den gamle formen (uten ID) svarer for registreringen som vises først.
drop function public.personal_statusopphav(uuid, uuid, date);

CREATE FUNCTION public.personal_statusopphav(fagmiljo uuid, medarbeider uuid, dato date, oppforing uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  f constant uuid := personal_statusopphav.fagmiljo;
  m constant uuid := personal_statusopphav.medarbeider;
  d constant date := personal_statusopphav.dato;
  r constant text := personal.krev_tilgang(f);
  med_fritak constant boolean := personal.kan(r, 'manageExemption');
  o personal.oppforinger;
begin
  if not (personal.kan(r, 'editCalendar') or coalesce(personal.meg(f, (select auth.uid())) = m, false)) then
    raise exception 'Bare vaktplanansvarlige, lokale administratorer og medarbeideren selv ser hvem som la inn en status.' using errcode = '42501';
  end if;
  if m is null or d is null then
    raise exception 'Medarbeideren og datoen må stå der.' using errcode = '22023';
  end if;
  -- Registreringen; uten ID (en eldre app) den som vises først på dagen (#1028).
  select * into o from personal.oppforinger x
  where x.fagmiljo_id = f and x.medarbeider_id = m and x.dato = d
    and (personal_statusopphav.oppforing is null or x.id = personal_statusopphav.oppforing)
  order by personal.visningsrang(personal.regler_for(x.fagmiljo_id, x.dato), x.status_id), x.id
  limit 1;
  if o.id is null then
    return '{}'::jsonb;
  end if;

  return (
    -- De synlige endringene av cellen.
    with logg as (
      select x.rad, x.foer, x.etter from (
        select e as rad,
          case when med_fritak then e.foer else e.foer - 'fritak' end as foer,
          case when med_fritak then e.etter else e.etter - 'fritak' end as etter
        from personal.endringer e
        where e.fagmiljo_id = f and e.medarbeider_id = m and e.dato = d
          -- Registreringens egne endringer, og de eldre uten ID når den fantes før de fikk ID (én status per dag da).
          and (e.oppforing_id = o.id or (e.oppforing_id is null and not exists (
            select 1 from personal.endringer y
            where y.fagmiljo_id = f and y.medarbeider_id = m and y.dato = d and y.oppforing_id = o.id and y.foer is null
          )))
      ) x
      where x.foer is distinct from x.etter
    ),
    inn as (
      select l.rad from logg l
      where l.etter is not null and (l.foer is null or l.foer ->> 'status' is distinct from l.etter ->> 'status')
      order by (l.rad).id desc limit 1
    ),
    sist as (
      select l.rad from logg l
      where l.etter is not null and (l.rad).id > coalesce((select (i.rad).id from inn i), 0)
      order by (l.rad).id desc limit 1
    )
    select jsonb_strip_nulls(jsonb_build_object(
      'lagt_inn', (select personal.opphavsrad(i.rad, o.serie) from inn i),
      'endret', (select personal.opphavsrad(s.rad, o.serie) from sist s)
    ))
  );
end;
$function$
;

revoke all on function public.personal_statusopphav(uuid, uuid, date, uuid) from public, anon, authenticated, service_role;
grant execute on function public.personal_statusopphav(uuid, uuid, date, uuid) to authenticated;

-- --- Serien gir klienten registreringen et `endret`-unntak står for ------------------------------

-- Som 20261204140000_personal_statusserier.sql, med `oppforing` i unntakene: registreringen som står for seg på
-- datoen. Når en gjenoppretting gir serien datoen tilbake, erstatter forekomsten den, også når statusen kan stå
-- flere ganger samme dag (#1028, `losrevne` i periodeplan.ts).
create or replace function personal.statusserie_json(s personal.statusserier)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_strip_nulls(jsonb_build_object(
    'id', s.id,
    'medarbeider', s.medarbeider_id,
    'revisjon', personal.serierevisjon(s.id),
    'siste', case when isfinite(s.siste) then s.siste end
  )) || jsonb_build_object(
    'deler', personal.seriedeler_json(s.id),
    'unntak', coalesce((
      select jsonb_agg(jsonb_strip_nulls(jsonb_build_object('dato', u.dato, 'art', u.art, 'grunn', u.grunn, 'oppforing', u.oppforing)) order by u.dato)
      from personal.statusserieunntak u
      where u.serie_id = s.id and u.dato >= personal.i_dag(s.fagmiljo_id)
    ), '[]'::jsonb))
$$;
