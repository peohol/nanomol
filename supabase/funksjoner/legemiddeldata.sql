-- Funksjonene i skjemaet legemiddeldata, slik migrasjonene gir dem: den gjeldende
-- definisjonen av hver, én gang. Generert av `npm run db:bilde`; endres med en
-- ny migrasjon, aldri her (docs/migrasjoner.md, «Øyeblikksbildet av funksjonene»).

CREATE OR REPLACE FUNCTION legemiddeldata.del_interaksjon()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
begin
  if jsonb_typeof(new.data -> 'substansgrupper') = 'array' then
    -- Nesten alltid finnes gruppene fra før; da lagres ingenting.
    new.grupper := legemiddeldata.finn_substansgrupper(new.data -> 'substansgrupper');
    if array_position(new.grupper, null) is not null then
      perform legemiddeldata.lagre_substansgrupper(new.data -> 'substansgrupper');
      new.grupper := legemiddeldata.finn_substansgrupper(new.data -> 'substansgrupper');
    end if;
    new.data := new.data - 'substansgrupper';
  end if;
  return new;
end;
$function$;

CREATE OR REPLACE FUNCTION legemiddeldata.finn_substansgrupper(grupper jsonb)
 RETURNS integer[]
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
begin
  return array(
    select s.id
    from jsonb_array_elements(grupper) with ordinality as g(gruppe, n)
    left join legemiddeldata.substansgruppe s on s.hash = md5(g.gruppe::text)::uuid
    order by g.n
  );
end;
$function$;

CREATE OR REPLACE FUNCTION legemiddeldata.gruppenavn(gruppe jsonb)
 RETURNS text
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$
  with substanser as (
    select s.n, coalesce(s.x ->> 'navn', '') as navn, coalesce(s.x -> 'atc' ->> 'kode', '') as kode
    from jsonb_array_elements(
      case when jsonb_typeof(gruppe -> 'substanser') = 'array' then gruppe -> 'substanser' else '[]'::jsonb end
    ) with ordinality as s(x, n)
  )
  select coalesce(
    nullif(gruppe ->> 'navn', ''),
    (
      select o.navn
      from substanser o
      where o.kode <> '' and o.navn <> ''
        and not exists (select 1 from substanser k where k.kode <> '' and not starts_with(k.kode, o.kode))
      order by o.n
      limit 1
    ),
    (
      select string_agg(u.navn, ', ' order by u.forst)
      from (select s.navn, min(s.n) as forst from substanser s where s.navn <> '' group by s.navn) u
    ),
    ''
  )
$function$;

CREATE OR REPLACE FUNCTION legemiddeldata.kontroller_sider(sider jsonb)
 RETURNS void
 LANGUAGE plpgsql
 IMMUTABLE
 SET search_path TO ''
AS $function$
begin
  if jsonb_typeof(sider) is distinct from 'array'
     or jsonb_array_length(sider) > 500
     or exists (
       select 1
       from jsonb_array_elements(sider) s(liste)
       where jsonb_typeof(s.liste) <> 'array'
          or jsonb_array_length(s.liste) > 50
          or exists (
            select 1 from jsonb_array_elements(s.liste) v(id)
            where jsonb_typeof(v.id) <> 'string' or length(v.id #>> '{}') > 100
          )
     )
  then
    raise exception 'Ugyldig liste over sider.' using errcode = '22023';
  end if;
end;
$function$;

CREATE OR REPLACE FUNCTION legemiddeldata.lagre_substansgrupper(grupper jsonb)
 RETURNS void
 LANGUAGE sql
 SET search_path TO ''
AS $function$
  insert into legemiddeldata.substansgruppe (hash, navn, atc, virkestoff, data)
  select u.hash, legemiddeldata.gruppenavn(u.gruppe),
    array(select distinct s.x -> 'atc' ->> 'kode' from jsonb_array_elements(u.substanser) as s(x)
          where s.x -> 'atc' ->> 'kode' <> '' order by 1),
    array(select distinct s.x ->> 'virkestoff_id' from jsonb_array_elements(u.substanser) as s(x)
          where s.x ->> 'virkestoff_id' <> '' order by 1),
    u.gruppe
  from (
    select distinct on (hash) md5(g.gruppe::text)::uuid as hash, g.gruppe,
      case when jsonb_typeof(g.gruppe -> 'substanser') = 'array' then g.gruppe -> 'substanser' else '[]'::jsonb end as substanser
    from jsonb_array_elements(grupper) as g(gruppe)
    order by hash
  ) u
  where not exists (select 1 from legemiddeldata.substansgruppe f where f.hash = u.hash)
  on conflict (hash) do nothing;
$function$;

CREATE OR REPLACE FUNCTION legemiddeldata.pagaende(synk bigint)
 RETURNS legemiddeldata.synkroniseringer
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
  s legemiddeldata.synkroniseringer;
begin
  select * into s from legemiddeldata.synkroniseringer where id = synk for update;
  if not found then
    raise exception 'Synkroniseringen % finnes ikke.', synk using errcode = 'PT404';
  end if;
  if s.status <> 'pagar' then
    raise exception 'Synkroniseringen % er allerede avsluttet.', synk using errcode = '22023';
  end if;
  return s;
end;
$function$;

CREATE OR REPLACE FUNCTION legemiddeldata.rydd_substansgrupper()
 RETURNS void
 LANGUAGE sql
 SET search_path TO ''
AS $function$
  delete from legemiddeldata.substansgruppe g
  where not exists (
    select 1 from legemiddeldata.interaksjon i cross join lateral unnest(i.grupper) as u(id) where u.id = g.id
  );
$function$;

CREATE OR REPLACE FUNCTION legemiddeldata.sidenes_preparater(sider jsonb)
 RETURNS TABLE(side integer, merkevare_id text)
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  with egne as (select * from legemiddeldata.sidenes_virkestoff(sider))
  select e.side, m.fest_id
  from egne e
  join legemiddeldata.virkestoff_styrke s on s.virkestoff_id = e.virkestoff_id and s.utgatt_kl is null
  join legemiddeldata.merkevare m on m.data -> 'virkestoff_med_styrke' ? s.fest_id and m.utgatt_kl is null
  union
  select e.side, m.fest_id
  from egne e
  join legemiddeldata.merkevare m on m.data -> 'virkestoff_uten_styrke' ? e.virkestoff_id and m.utgatt_kl is null
$function$;

CREATE OR REPLACE FUNCTION legemiddeldata.sidenes_virkestoff(sider jsonb)
 RETURNS TABLE(side integer, virkestoff_id text)
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  with koblet as (
    select (s.n - 1)::integer as side, v.id
    from jsonb_array_elements(sider) with ordinality as s(liste, n)
    cross join lateral jsonb_array_elements_text(s.liste) as v(id)
  )
  select k.side, k.id from koblet k
  union
  select k.side, salt.id
  from koblet k
  join legemiddeldata.virkestoff v on v.fest_id = k.id
  cross join lateral jsonb_array_elements_text(
    case when jsonb_typeof(v.data -> 'salter') = 'array' then v.data -> 'salter' else '[]'::jsonb end
  ) as salt(id)
$function$;
