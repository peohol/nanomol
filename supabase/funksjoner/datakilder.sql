-- Funksjonene i skjemaet datakilder, slik migrasjonene gir dem: den gjeldende
-- definisjonen av hver, én gang. Generert av `npm run db:bilde`; endres med en
-- ny migrasjon, aldri her (docs/migrasjoner.md, «Øyeblikksbildet av funksjonene»).

CREATE OR REPLACE FUNCTION datakilder.cypinfo_etter_bytte()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
 SET enable_nestloop TO 'off'
AS $function$
declare
  synk bigint := (select s.id from cypinfo.synkroniseringer s where s.status = 'pagar');
  antall integer;
  i_alt integer;
begin
  if tg_op = 'INSERT' then
    select count(*) into antall from nye;
    if antall = 0 then
      return null;
    end if;
    execute format('select count(*) from cypinfo.%I', tg_table_name) into i_alt;
    if i_alt = antall then
      perform datakilder.grunnlag('cypinfo', tg_table_name, synk, tg_table_name, 'Første innlasting fra CYPinfo', antall);
      return null;
    end if;
    perform datakilder.logg('cypinfo', tg_table_name, synk, coalesce((
      select jsonb_agg(jsonb_build_object('id', n.cypinfo_id, 'etter', n.data)) from nye n), '[]'));
    return null;
  end if;

  -- Borte, tilbake, eller nytt svar fra CYPinfo.
  perform datakilder.logg('cypinfo', tg_table_name, synk, coalesce((
    select jsonb_agg(jsonb_build_object(
      'id', n.cypinfo_id,
      'foer', case when g.utgatt_kl is null then g.data end,
      'etter', case when n.utgatt_kl is null then n.data end,
      'foer_raa', g.raa,
      'etter_raa', n.raa,
      'spor', jsonb_strip_nulls(jsonb_build_object(
        'tilbake', case when g.utgatt_kl is not null and n.utgatt_kl is null then true end,
        'parserversjon', case when g.parserversjon is distinct from n.parserversjon
                              then jsonb_build_object('foer', g.parserversjon, 'etter', n.parserversjon) end))))
    from gamle g
    join nye n on n.cypinfo_id = g.cypinfo_id
    where (g.utgatt_kl is null) is distinct from (n.utgatt_kl is null)
       or (n.utgatt_kl is null and g.raa is distinct from n.raa)
       -- Teksten for legemidlene uten relevante gener og teksthashen står
       -- bare i dataene; en endring der er en endring hos CYPinfo.
       or (n.utgatt_kl is null and g.raa is not distinct from n.raa and g.hash is distinct from n.hash
           and g.parserversjon is not distinct from n.parserversjon)), '[]'));

  -- Samme svar, ny lesing.
  insert into datakilder.endringer (kilde, synk_id, type, objekt_id, art, niva, etikett, felt, foer, etter, spor)
  select 'cypinfo', synk, tg_table_name, n.cypinfo_id, 'endret', 'metadata',
         datakilder.etikett('cypinfo', tg_table_name, n.data, n.cypinfo_id),
         array_agg(u.felt order by u.felt), jsonb_object_agg(u.felt, u.foer), jsonb_object_agg(u.felt, u.etter),
         jsonb_build_object('parserversjon', jsonb_build_object('foer', g.parserversjon, 'etter', n.parserversjon))
  from gamle g
  join nye n on n.cypinfo_id = g.cypinfo_id
  cross join lateral datakilder.ulike_felt(g.data, n.data) u
  where g.utgatt_kl is null and n.utgatt_kl is null
    and g.raa is not distinct from n.raa and g.hash is distinct from n.hash
    and g.parserversjon is distinct from n.parserversjon
  group by n.cypinfo_id, n.data, g.parserversjon, n.parserversjon;
  return null;
end;
$function$;

CREATE OR REPLACE FUNCTION datakilder.etikett(kilde text, type text, data jsonb, objekt_id text)
 RETURNS text
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  select left(coalesce(nullif(
    case
      when $1 = 'farmakologiportalen' and $2 = 'analyse' then concat_ws(' · ',
        $3 ->> 'navn', $3 ->> 'laboratorium', $3 -> 'provemateriale' ->> 'original')
      when $1 = 'cypinfo' and $2 = 'genresultat' then concat_ws(' ',
        $3 ->> 'gen', ($3 ->> 'allel1') || '/' || ($3 ->> 'allel2'),
        case when ($3 ->> 'duplikasjon')::boolean then 'med duplikasjon' end,
        '→ ' || ($3 ->> 'fenotype'))
      when $1 = 'cypinfo' and $2 = 'anbefaling' then concat_ws(' · ',
        $3 ->> 'legemiddel',
        (select string_agg(concat_ws(' ', k ->> 'gen', k ->> 'fenotype'), ' + ')
         from jsonb_array_elements(case when jsonb_typeof($3 -> 'kombinasjoner') = 'array' then $3 -> 'kombinasjoner' else '[]' end) k))
      else coalesce($3 ->> 'navn', $3 ->> 'symbol', $3 ->> 'tittel', $3 ->> 'term', $3 ->> 'merknad')
    end, ''), $4), 300)
$function$;

CREATE OR REPLACE FUNCTION datakilder.feltniva(kilde text, type text, felt text)
 RETURNS text
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  select coalesce(
    (select r.niva from datakilder.feltregler r where r.kilde = $1 and r.type = $2 and r.felt = $3),
    (select r.niva from datakilder.feltregler r where r.kilde = $1 and r.type = $2 and r.felt = '*'),
    'klinisk')
$function$;

CREATE OR REPLACE FUNCTION datakilder.fp_etter_bytte()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
 SET enable_nestloop TO 'off'
AS $function$
declare
  synk bigint := (select s.id from farmakologiportalen.synkroniseringer s where s.status = 'pagar');
  grunnlag boolean := (select e.sha256 is null from farmakologiportalen.entiteter e where e.navn = tg_table_name);
  antall integer;
begin
  if tg_op = 'INSERT' then
    if grunnlag then
      select count(*) into antall from nye;
      if antall > 0 then
        perform datakilder.grunnlag('farmakologiportalen', tg_table_name, synk, tg_table_name,
          'Første innlasting fra Farmakologiportalen', antall);
      end if;
      return null;
    end if;
    perform datakilder.logg('farmakologiportalen', tg_table_name, synk, coalesce((
      select jsonb_agg(jsonb_build_object('id', n.fp_id, 'etter', n.data)) from nye n), '[]'));
    return null;
  end if;

  -- Borte, tilbake, eller nytt svar fra portalen.
  perform datakilder.logg('farmakologiportalen', tg_table_name, synk, coalesce((
    select jsonb_agg(jsonb_build_object(
      'id', n.fp_id,
      'foer', case when g.utgatt_kl is null then g.data end,
      'etter', case when n.utgatt_kl is null then n.data end,
      'foer_raa', g.raa,
      'etter_raa', n.raa,
      'spor', jsonb_strip_nulls(jsonb_build_object(
        'tilbake', case when g.utgatt_kl is not null and n.utgatt_kl is null then true end,
        'parserversjon', case when g.parserversjon is distinct from n.parserversjon
                              then jsonb_build_object('foer', g.parserversjon, 'etter', n.parserversjon) end))))
    from gamle g
    join nye n on n.fp_id = g.fp_id
    where (g.utgatt_kl is null) is distinct from (n.utgatt_kl is null)
       or (n.utgatt_kl is null and g.raa is distinct from n.raa)), '[]'));

  -- Samme svar, ny lesing.
  insert into datakilder.endringer (kilde, synk_id, type, objekt_id, art, niva, etikett, felt, foer, etter, spor)
  select 'farmakologiportalen', synk, tg_table_name, n.fp_id, 'endret', 'metadata',
         datakilder.etikett('farmakologiportalen', tg_table_name, n.data, n.fp_id),
         array_agg(u.felt order by u.felt), jsonb_object_agg(u.felt, u.foer), jsonb_object_agg(u.felt, u.etter),
         jsonb_build_object('parserversjon', jsonb_build_object('foer', g.parserversjon, 'etter', n.parserversjon))
  from gamle g
  join nye n on n.fp_id = g.fp_id
  cross join lateral datakilder.ulike_felt(g.data, n.data) u
  where g.utgatt_kl is null and n.utgatt_kl is null
    and g.raa is not distinct from n.raa and g.hash is distinct from n.hash
  group by n.fp_id, n.data, g.parserversjon, n.parserversjon;
  return null;
end;
$function$;

CREATE OR REPLACE FUNCTION datakilder.grunnlag(kilde text, type text, synk bigint, objekt_id text, etikett text, antall integer)
 RETURNS void
 LANGUAGE sql
 SET search_path TO ''
AS $function$
  insert into datakilder.endringer (kilde, synk_id, type, objekt_id, art, niva, etikett, spor)
  values ($1, $3, $2, $4, 'grunnlag', 'metadata', $5, jsonb_strip_nulls(jsonb_build_object('antall', $6)))
$function$;

CREATE OR REPLACE FUNCTION datakilder.logg(kilde text, type text, synk bigint, objekter jsonb)
 RETURNS void
 LANGUAGE sql
 SET search_path TO ''
AS $function$
  with o as (
    select n, x ->> 'id' as id, x ->> 'kontekst' as kontekst,
           nullif(x -> 'foer', 'null') as foer, nullif(x -> 'etter', 'null') as etter,
           x -> 'foer_raa' as foer_raa, x -> 'etter_raa' as etter_raa,
           coalesce(nullif(x -> 'spor', 'null'), '{}') as spor
    from jsonb_array_elements(objekter) with ordinality as a (x, n)
  ),
  data_endret as (
    select o.n,
           array_agg(u.felt order by u.felt) as felt,
           bool_or(u.begge and datakilder.feltniva(logg.kilde, logg.type, u.felt) = 'klinisk') as klinisk,
           jsonb_object_agg(u.felt, u.foer) as foer,
           jsonb_object_agg(u.felt, u.etter) as etter
    from o, datakilder.ulike_felt(o.foer, o.etter) u
    where o.foer is not null and o.etter is not null
    group by o.n
  ),
  raa_endret as (
    select o.n,
           array_agg('raa.' || u.felt order by u.felt) as felt,
           jsonb_object_agg(u.felt, u.foer) as foer,
           jsonb_object_agg(u.felt, u.etter) as etter
    from o, datakilder.ulike_felt(o.foer_raa, o.etter_raa) u
    where o.foer is not null and o.etter is not null and o.foer = o.etter
    group by o.n
  ),
  rader as (
    select o.id, o.kontekst, o.spor, 'ny' as art, datakilder.feltniva(logg.kilde, logg.type, '*') as niva,
           o.etter as data, '{}'::text[] as felt, null::jsonb as foer, o.etter as etter
    from o where o.foer is null and o.etter is not null
    union all
    select o.id, o.kontekst, o.spor, 'fjernet', datakilder.feltniva(logg.kilde, logg.type, '*'),
           o.foer, '{}', o.foer, null
    from o where o.foer is not null and o.etter is null
    union all
    select o.id, o.kontekst, o.spor, 'endret', case when d.klinisk then 'klinisk' else 'metadata' end,
           o.etter, d.felt, d.foer, d.etter
    from o join data_endret d using (n)
    union all
    select o.id, o.kontekst, o.spor, 'endret', 'metadata', o.etter, r.felt, r.foer, r.etter
    from o join raa_endret r using (n)
  )
  insert into datakilder.endringer (kilde, synk_id, type, objekt_id, kontekst, art, niva, etikett, felt, foer, etter, spor)
  select logg.kilde, logg.synk, logg.type, r.id, r.kontekst, r.art, r.niva,
         datakilder.etikett(logg.kilde, logg.type, r.data, r.id), r.felt, r.foer, r.etter, r.spor
  from rader r
$function$;

CREATE OR REPLACE FUNCTION datakilder.pubchem_forbindelse_endret()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
 SET enable_nestloop TO 'off'
AS $function$
declare
  synk bigint := (select s.id from pubchem.synkroniseringer s where s.status = 'pagar');
  forste jsonb;
  antall integer;
begin
  if tg_op = 'INSERT' then
    select jsonb_agg(jsonb_build_object('cid', n.cid, 'tittel', n.data ->> 'tittel') order by n.cid) into forste
    from nye n where n.data is not null;
  else
    select jsonb_agg(jsonb_build_object('cid', n.cid, 'tittel', n.data ->> 'tittel') order by n.cid) into forste
    from nye n join gamle g on g.cid = n.cid
    where n.data is not null and g.data is null;
  end if;
  antall := coalesce(jsonb_array_length(forste), 0);
  if antall = 1 then
    perform datakilder.grunnlag('pubchem', 'forbindelse', synk, forste -> 0 ->> 'cid',
      coalesce(forste -> 0 ->> 'tittel', 'CID ' || (forste -> 0 ->> 'cid')) || ': første henting fra PubChem', null);
  elsif antall > 1 then
    perform datakilder.grunnlag('pubchem', 'forbindelse', synk, 'forbindelser',
      'Første henting fra PubChem: ' || antall || ' forbindelser', antall);
  end if;
  if tg_op = 'INSERT' then
    return null;
  end if;

  -- Nytt svar fra PubChem.
  perform datakilder.logg('pubchem', 'forbindelse', synk, coalesce((
    select jsonb_agg(jsonb_build_object(
      'id', n.cid::text,
      'foer', g.data,
      'etter', n.data,
      'foer_raa', g.raa,
      'etter_raa', n.raa,
      'spor', jsonb_strip_nulls(jsonb_build_object(
        'parserversjon', case when g.parserversjon is distinct from n.parserversjon
                              then jsonb_build_object('foer', g.parserversjon, 'etter', n.parserversjon) end))))
    from gamle g
    join nye n on n.cid = g.cid
    where g.data is not null and n.data is not null and g.raa is distinct from n.raa), '[]'));

  -- Samme svar, ny lesing.
  insert into datakilder.endringer (kilde, synk_id, type, objekt_id, art, niva, etikett, felt, foer, etter, spor)
  select 'pubchem', synk, 'forbindelse', n.cid::text, 'endret', 'metadata',
         datakilder.etikett('pubchem', 'forbindelse', n.data, n.cid::text),
         array_agg(u.felt order by u.felt), jsonb_object_agg(u.felt, u.foer), jsonb_object_agg(u.felt, u.etter),
         jsonb_build_object('parserversjon', jsonb_build_object('foer', g.parserversjon, 'etter', n.parserversjon))
  from gamle g
  join nye n on n.cid = g.cid
  cross join lateral datakilder.ulike_felt(g.data, n.data) u
  where g.data is not null and n.data is not null and g.raa is not distinct from n.raa and g.hash is distinct from n.hash
  group by n.cid, n.data, g.parserversjon, n.parserversjon;
  return null;
end;
$function$;

CREATE OR REPLACE FUNCTION datakilder.ulike_felt(gammel jsonb, ny jsonb)
 RETURNS TABLE(felt text, foer jsonb, etter jsonb, begge boolean)
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$
  select n.k, gammel -> n.k, ny -> n.k, (gammel ? n.k and ny ? n.k)
  from (
    select jsonb_object_keys(case when jsonb_typeof(gammel) = 'object' then gammel else '{}' end)
    union
    select jsonb_object_keys(case when jsonb_typeof(ny) = 'object' then ny else '{}' end)
  ) n (k)
  where (gammel -> n.k) is distinct from (ny -> n.k)
$function$;
