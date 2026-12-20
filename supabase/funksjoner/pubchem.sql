-- Funksjonene i skjemaet pubchem, slik migrasjonene gir dem: den gjeldende
-- definisjonen av hver, én gang. Generert av `npm run db:bilde`; endres med en
-- ny migrasjon, aldri her (docs/migrasjoner.md, «Øyeblikksbildet av funksjonene»).

CREATE OR REPLACE FUNCTION pubchem.feilet(synk bigint, feil jsonb)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform pubchem.pagaende(synk);
  if jsonb_typeof(feil) <> 'array' or exists (
    select 1 from jsonb_array_elements(feil) f
    where jsonb_typeof(f -> 'cid') <> 'number' or (f ->> 'cid')::numeric <= 0 or coalesce(f ->> 'feil', '') = ''
  ) then
    raise exception 'Feilene har feil form.' using errcode = '22023';
  end if;
  insert into pubchem.forbindelser as p (cid, sist_synk, feil, feil_kl)
  select distinct on ((f ->> 'cid')::integer) (f ->> 'cid')::integer, synk, left(f ->> 'feil', 2000), now()
  from jsonb_array_elements(feil) f
  order by (f ->> 'cid')::integer
  on conflict (cid) do update set
    sist_synk = synk,
    feil = excluded.feil,
    feil_kl = now();
end;
$function$;

CREATE OR REPLACE FUNCTION pubchem.lagre(synk bigint, forbindelser jsonb, parserversjon integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  endret integer;
begin
  perform pubchem.pagaende(synk);
  if jsonb_typeof(forbindelser) <> 'array' then
    raise exception 'Forbindelsene skal være en liste.' using errcode = '22023';
  end if;
  if exists (
    select 1 from jsonb_array_elements(forbindelser) f
    where jsonb_typeof(f -> 'cid') <> 'number' or (f ->> 'cid')::numeric <= 0 or (f ->> 'cid')::numeric <> trunc((f ->> 'cid')::numeric)
       or jsonb_typeof(f -> 'data') <> 'object'
       or (f -> 'data' ->> 'cid') is distinct from (f ->> 'cid')
       or coalesce(f -> 'data' ->> 'formel', '') = ''
       or coalesce(f -> 'data' ->> 'molvekt', '') !~ '^[0-9]+(\.[0-9]+)?$'
       or coalesce(f -> 'data' ->> 'inchikey', '') !~ '^[A-Z]{14}-[A-Z]{10}-[A-Z]$'
  ) then
    raise exception 'Forbindelsene har feil form.' using errcode = '22023';
  end if;
  if (select count(*) <> count(distinct f ->> 'cid') from jsonb_array_elements(forbindelser) f) then
    raise exception 'En forbindelse står to ganger.' using errcode = '22023';
  end if;

  select count(*) into endret
  from jsonb_array_elements(forbindelser) f
  join pubchem.forbindelser p on p.cid = (f ->> 'cid')::integer
  where p.hash is distinct from md5((f -> 'data')::text);

  insert into pubchem.forbindelser as p (cid, data, raa, hash, parserversjon, sist_endret_kl, sist_hentet_kl, sist_synk, feil, feil_kl)
  select (f ->> 'cid')::integer, f -> 'data', coalesce(f -> 'raa', 'null'), md5((f -> 'data')::text),
         lagre.parserversjon, now(), now(), synk, null, null
  from jsonb_array_elements(forbindelser) f
  on conflict (cid) do update set
    data = excluded.data,
    raa = excluded.raa,
    hash = excluded.hash,
    parserversjon = excluded.parserversjon,
    sist_endret_kl = case when p.hash is distinct from excluded.hash then now() else p.sist_endret_kl end,
    sist_hentet_kl = now(),
    sist_synk = synk,
    feil = null,
    feil_kl = null;

  return jsonb_build_object('lagret', jsonb_array_length(forbindelser), 'endret', endret);
end;
$function$;

CREATE OR REPLACE FUNCTION pubchem.pagaende(synk bigint)
 RETURNS pubchem.synkroniseringer
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
  s pubchem.synkroniseringer;
begin
  select * into s from pubchem.synkroniseringer where id = synk for update;
  if not found then
    raise exception 'Synkroniseringen % finnes ikke.', synk using errcode = 'PT404';
  end if;
  if s.status <> 'pagar' then
    raise exception 'Synkroniseringen % er allerede avsluttet.', synk using errcode = '22023';
  end if;
  return s;
end;
$function$;
