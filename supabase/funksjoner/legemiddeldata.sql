-- Funksjonene i skjemaet legemiddeldata, slik migrasjonene gir dem: den gjeldende
-- definisjonen av hver, én gang. Generert av `npm run db:bilde`; endres med en
-- ny migrasjon, aldri her (docs/migrasjoner.md, «Øyeblikksbildet av funksjonene»).

CREATE OR REPLACE FUNCTION legemiddeldata.bygg_interaksjonsoppslag(ider text[])
 RETURNS void
 LANGUAGE sql
 SET search_path TO ''
AS $function$
  delete from legemiddeldata.interaksjonsoppslag o where o.interaksjon_id = any (ider);

  insert into legemiddeldata.interaksjonsoppslag (interaksjon_id, relevans, gruppenavn)
  select i.fest_id, i.relevans, array(
    select legemiddeldata.gruppenavn(g.g)
    from jsonb_array_elements(
      case when jsonb_typeof(i.data -> 'substansgrupper') = 'array' then i.data -> 'substansgrupper' else '[]'::jsonb end
    ) with ordinality as g(g, n)
    order by g.n
  )
  from legemiddeldata.interaksjon i
  where i.fest_id = any (ider) and i.utgatt_kl is null;

  insert into legemiddeldata.interaksjonssubstanser (interaksjon_id, gruppe, atc, virkestoff_id)
  select i.fest_id, g.n, nullif(s.x -> 'atc' ->> 'kode', ''), nullif(s.x ->> 'virkestoff_id', '')
  from legemiddeldata.interaksjon i
  cross join lateral jsonb_array_elements(
    case when jsonb_typeof(i.data -> 'substansgrupper') = 'array' then i.data -> 'substansgrupper' else '[]'::jsonb end
  ) with ordinality as g(g, n)
  cross join lateral jsonb_array_elements(
    case when jsonb_typeof(g.g -> 'substanser') = 'array' then g.g -> 'substanser' else '[]'::jsonb end
  ) as s(x)
  where i.fest_id = any (ider) and i.utgatt_kl is null
    and (nullif(s.x -> 'atc' ->> 'kode', '') is not null or nullif(s.x ->> 'virkestoff_id', '') is not null);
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

CREATE OR REPLACE FUNCTION legemiddeldata.oppdater_interaksjonsoppslag()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
begin
  if tg_op = 'INSERT' then
    perform legemiddeldata.bygg_interaksjonsoppslag(array(select n.fest_id from ny n));
  else
    perform legemiddeldata.bygg_interaksjonsoppslag(array(
      select n.fest_id
      from ny n
      join gammel g on g.fest_id = n.fest_id
      where n.hash is distinct from g.hash or n.utgatt_kl is distinct from g.utgatt_kl
    ));
  end if;
  return null;
end;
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
