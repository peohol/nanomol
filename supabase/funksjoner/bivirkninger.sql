-- Funksjonene i skjemaet bivirkninger, slik migrasjonene gir dem: den gjeldende
-- definisjonen av hver, én gang. Generert av `npm run db:bilde`; endres med en
-- ny migrasjon, aldri her (docs/migrasjoner.md, «Øyeblikksbildet av funksjonene»).

CREATE OR REPLACE FUNCTION bivirkninger.bivirkningsfeil(liste jsonb, sti text)
 RETURNS text[]
 LANGUAGE plpgsql
 IMMUTABLE
 SET search_path TO ''
AS $function$
declare
  feil text[] := '{}';
  sett text[] := '{}';
  b jsonb;
  tekst jsonb;
  her text;
begin
  if jsonb_typeof(liste) is distinct from 'array' or jsonb_array_length(liste) = 0 then
    return array[sti || ': må være en liste med minst én bivirkning.'];
  end if;
  for k in 0 .. jsonb_array_length(liste) - 1 loop
    b := liste -> k;
    her := format('%s[%s]', sti, k);
    if jsonb_typeof(b) = 'string' then
      tekst := b;
      feil := feil || bivirkninger.tekstfeil(b, her, 500, true);
    elsif jsonb_typeof(b) = 'object' then
      tekst := b -> 'tekst';
      feil := feil
        || bivirkninger.ukjente_felt(b, her, array['tekst', 'fotnote'])
        || bivirkninger.tekstfeil(b -> 'tekst', her || '.tekst', 500, true)
        || bivirkninger.tekstfeil(b -> 'fotnote', her || '.fotnote', 1000, false);
    else
      feil := feil || (her || ': må være tekst eller et objekt med tekst og fotnote.');
      continue;
    end if;
    if jsonb_typeof(tekst) is distinct from 'string' then
      continue;
    end if;
    if lower(tekst #>> '{}') = any (sett) then
      feil := feil || format('%s: «%s» står mer enn én gang i samme kombinasjon av organsystem og frekvens.', her, tekst #>> '{}');
    end if;
    sett := sett || lower(tekst #>> '{}');
  end loop;
  return feil;
end;
$function$;

CREATE OR REPLACE FUNCTION bivirkninger.datofeil(v jsonb, sti text)
 RETURNS text[]
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
declare
  d date;
begin
  if v is null or jsonb_typeof(v) = 'null' then
    return '{}';
  end if;
  if jsonb_typeof(v) = 'string' and (v #>> '{}') ~ '^\d{4}-\d{2}-\d{2}$' then
    begin
      d := (v #>> '{}')::date;
      if to_char(d, 'YYYY-MM-DD') = v #>> '{}' and extract(year from d) >= 1900 then
        return '{}';
      end if;
    exception when others then
      null;
    end;
  end if;
  return array[sti || ': må være en dato på formen ÅÅÅÅ-MM-DD.'];
end;
$function$;

CREATE OR REPLACE FUNCTION bivirkninger.frekvensfeil(liste jsonb, sti text)
 RETURNS text[]
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
declare
  feil text[] := '{}';
  sett text[] := '{}';
  ukjent text[];
  f jsonb;
  her text;
  kodene text := (select string_agg(kode, ', ' order by rang) from bivirkninger.frekvenser);
begin
  if jsonb_typeof(liste) is distinct from 'array' or jsonb_array_length(liste) = 0 then
    return array[sti || ': må være en liste med minst én frekvens.'];
  end if;
  for j in 0 .. jsonb_array_length(liste) - 1 loop
    f := liste -> j;
    her := format('%s[%s]', sti, j);
    if jsonb_typeof(f) <> 'object' then
      feil := feil || (her || ': må være et objekt.');
      continue;
    end if;
    feil := feil || bivirkninger.ukjente_felt(f, her, array['frekvens', 'bivirkninger']);
    ukjent := bivirkninger.kodefeil(
      f -> 'frekvens',
      her || '.frekvens',
      exists (select 1 from bivirkninger.frekvenser k where to_jsonb(k.kode) = f -> 'frekvens'),
      'ukjent frekvenskategori %. Tillatte: ' || kodene || '.');
    if cardinality(ukjent) > 0 then
      feil := feil || ukjent;
    elsif (f ->> 'frekvens') = any (sett) then
      feil := feil || format('%s.frekvens: «%s» står mer enn én gang under samme organsystem.', her, f ->> 'frekvens');
    else
      sett := sett || (f ->> 'frekvens');
    end if;
    feil := feil || bivirkninger.bivirkningsfeil(f -> 'bivirkninger', her || '.bivirkninger');
  end loop;
  return feil;
end;
$function$;

CREATE OR REPLACE FUNCTION bivirkninger.har(o jsonb, felt text)
 RETURNS boolean
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$
  select jsonb_typeof(o -> felt) is distinct from null and jsonb_typeof(o -> felt) <> 'null'
$function$;

CREATE OR REPLACE FUNCTION bivirkninger.importer(p_import jsonb)
 RETURNS uuid
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
  feil text[];
  v_side uuid;
  v_sum text;
  v_forrige bivirkninger.kilder;
  v_ny uuid := gen_random_uuid();
  v_kontekst bigint;
  k jsonb := p_import -> 'kilde';
  t jsonb;
  n bigint;
begin
  feil := bivirkninger.importfeil(p_import);
  if cardinality(feil) = 0 then
    select s.objekt_id into v_side
    from public.infosider s
    where s.slug = p_import ->> 'stoff'
    order by s.tilstand = 'publisert' desc
    limit 1;
    if v_side is null then
      feil := array[format('stoff: fant ingen fagside med nøkkelen «%s».', p_import ->> 'stoff')];
    end if;
  end if;
  if cardinality(feil) > 0 then
    raise exception using
      errcode = '22023',
      message = 'Bivirkningsimporten har feil:' || E'\n' || array_to_string(feil, E'\n');
  end if;

  v_sum := md5((p_import #- '{kilde,importert_av}')::text);
  select * into v_forrige
  from bivirkninger.kilder
  where infoside = v_side and nokkel = k ->> 'nokkel' and erstattet_av is null and trukket_kl is null
  for update;
  if found and v_forrige.innholdssum = v_sum then
    return v_forrige.id;
  end if;
  if found then
    update bivirkninger.kilder set erstattet_av = v_ny, erstattet_kl = now() where id = v_forrige.id;
  end if;

  insert into bivirkninger.kilder (
    id, infoside, nokkel, type, tittel, preparat, innehaver, spc_versjon, revisjonsdato, lenke,
    kontrollert, kontrollert_av, merknad, importert_av, innholdssum, importen)
  values (
    v_ny, v_side, k ->> 'nokkel', k ->> 'type', k ->> 'tittel', k ->> 'preparat', k ->> 'innehaver',
    k ->> 'spc_versjon', (k ->> 'revisjonsdato')::date, k ->> 'lenke', (k ->> 'kontrollert')::date,
    k ->> 'kontrollert_av', k ->> 'merknad', k ->> 'importert_av', v_sum, p_import);

  -- Én tabell står rett i importen, uten kontekst; flere får hver sin.
  if bivirkninger.har(p_import, 'tabeller') then
    for t, n in select x.v, x.n from jsonb_array_elements(p_import -> 'tabeller') with ordinality x(v, n) loop
      insert into bivirkninger.kontekster (kilde, nokkel, navn, frekvensgrunnlag, merknad, posisjon)
      values (v_ny, t ->> 'nokkel', t ->> 'navn', t ->> 'frekvensgrunnlag', t ->> 'merknad', n - 1)
      returning id into v_kontekst;
      perform bivirkninger.legg_inn_rader(v_ny, v_kontekst, t -> 'organsystemer');
    end loop;
  else
    perform bivirkninger.legg_inn_rader(v_ny, null, p_import -> 'organsystemer');
  end if;

  return v_ny;
end;
$function$;

CREATE OR REPLACE FUNCTION bivirkninger.importfeil(p jsonb)
 RETURNS text[]
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
declare
  feil text[] := '{}';
  kilde jsonb := p -> 'kilde';
  lenke text[];
begin
  if p is null or jsonb_typeof(p) <> 'object' then
    return array['Importen må være et JSON-objekt.'];
  end if;
  feil := feil || bivirkninger.ukjente_felt(p, '', array['format', 'stoff', 'kilde', 'organsystemer', 'tabeller']);
  if p -> 'format' is distinct from to_jsonb('ousfar-bivirkninger/1'::text) then
    feil := feil || 'format: må være «ousfar-bivirkninger/1».'::text;
  end if;
  if jsonb_typeof(p -> 'stoff') is distinct from 'string' or (p ->> 'stoff') !~ '^[a-z0-9]+(-[a-z0-9]+)*$' then
    feil := feil || 'stoff: må være nøkkelen til en fagside (små bokstaver a–z, tall og enkle bindestreker).'::text;
  end if;

  if kilde is null or jsonb_typeof(kilde) <> 'object' then
    feil := feil || 'kilde: må være et objekt.'::text;
  else
    feil := feil || bivirkninger.ukjente_felt(kilde, 'kilde', array[
      'nokkel', 'type', 'tittel', 'preparat', 'innehaver', 'spc_versjon', 'revisjonsdato',
      'lenke', 'kontrollert', 'kontrollert_av', 'importert_av', 'merknad']);
    if jsonb_typeof(kilde -> 'nokkel') is distinct from 'string'
      or (kilde ->> 'nokkel') !~ '^[a-z0-9]+(-[a-z0-9]+)*$'
      or char_length(kilde ->> 'nokkel') > 100 then
      feil := feil || 'kilde.nokkel: må bestå av små bokstaver a–z, tall og enkle bindestreker (høyst 100 tegn).'::text;
    end if;
    feil := feil
      || bivirkninger.kodefeil(kilde -> 'type', 'kilde.type', (kilde -> 'type') = '"spc"'::jsonb, 'ukjent kildetype %. Tillatte: spc.')
      || bivirkninger.tekstfeil(kilde -> 'tittel', 'kilde.tittel', 300, true)
      || bivirkninger.tekstfeil(kilde -> 'preparat', 'kilde.preparat', 200, false)
      || bivirkninger.tekstfeil(kilde -> 'innehaver', 'kilde.innehaver', 200, false)
      || bivirkninger.tekstfeil(kilde -> 'spc_versjon', 'kilde.spc_versjon', 100, false)
      || bivirkninger.datofeil(kilde -> 'revisjonsdato', 'kilde.revisjonsdato');
    lenke := bivirkninger.tekstfeil(kilde -> 'lenke', 'kilde.lenke', 2000, false);
    if cardinality(lenke) = 0 and jsonb_typeof(kilde -> 'lenke') = 'string' and (kilde ->> 'lenke') !~ '^https?://\S+$' then
      lenke := array['kilde.lenke: må begynne med http:// eller https:// og kan ikke ha mellomrom.'];
    end if;
    feil := feil
      || lenke
      || bivirkninger.datofeil(kilde -> 'kontrollert', 'kilde.kontrollert')
      || bivirkninger.tekstfeil(kilde -> 'kontrollert_av', 'kilde.kontrollert_av', 200, false)
      || bivirkninger.tekstfeil(kilde -> 'importert_av', 'kilde.importert_av', 200, true)
      || bivirkninger.tekstfeil(kilde -> 'merknad', 'kilde.merknad', 2000, false);
  end if;

  -- Én tabell står rett i importen; flere står hver for seg under tabeller.
  if bivirkninger.har(p, 'tabeller') then
    if bivirkninger.har(p, 'organsystemer') then
      feil := feil || 'organsystemer: utelat feltet når importen har tabeller; organsystemene står i hver tabell.'::text;
    end if;
    feil := feil || bivirkninger.tabellfeil(p -> 'tabeller');
  else
    feil := feil || bivirkninger.organsystemfeil(p -> 'organsystemer', 'organsystemer');
  end if;
  return feil;
end;
$function$;

CREATE OR REPLACE FUNCTION bivirkninger.kodefeil(v jsonb, sti text, gyldig boolean, ukjent text)
 RETURNS text[]
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$
  select case
    when v is null or jsonb_typeof(v) = 'null' then array[sti || ': må fylles ut.']
    when gyldig then '{}'::text[]
    else array[sti || ': ' || replace(ukjent, '%', bivirkninger.vis(v))]
  end
$function$;

CREATE OR REPLACE FUNCTION bivirkninger.legg_inn_rader(p_kilde uuid, p_kontekst bigint, p_organsystemer jsonb)
 RETURNS void
 LANGUAGE sql
 SET search_path TO ''
AS $function$
  insert into bivirkninger.bivirkninger (kilde, kontekst, organsystem, frekvens, tekst, fotnote, posisjon)
  select
    p_kilde,
    p_kontekst,
    o.v ->> 'organsystem',
    f.v ->> 'frekvens',
    case when jsonb_typeof(b.v) = 'string' then b.v #>> '{}' else b.v ->> 'tekst' end,
    case when jsonb_typeof(b.v) = 'object' then b.v ->> 'fotnote' end,
    b.n - 1
  from jsonb_array_elements(p_organsystemer) o(v)
  cross join lateral jsonb_array_elements(o.v -> 'frekvenser') f(v)
  cross join lateral jsonb_array_elements(f.v -> 'bivirkninger') with ordinality b(v, n)
$function$;

CREATE OR REPLACE FUNCTION bivirkninger.les_kilder(p_kilder uuid[])
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  with kilder as (
    select k.* from bivirkninger.kilder k where k.id = any (p_kilder)
  )
  select jsonb_build_object(
    'kilder', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', k.id, 'nokkel', k.nokkel, 'type', k.type, 'tittel', k.tittel, 'preparat', k.preparat,
        'innehaver', k.innehaver, 'spc_versjon', k.spc_versjon, 'revisjonsdato', k.revisjonsdato,
        'lenke', k.lenke, 'kontrollert', k.kontrollert, 'kontrollert_av', k.kontrollert_av,
        'merknad', k.merknad, 'importert_kl', k.importert_kl, 'importert_av', k.importert_av,
        'kontekster', coalesce((
          select jsonb_agg(jsonb_build_object(
            'nokkel', t.nokkel, 'navn', t.navn, 'frekvensgrunnlag', t.frekvensgrunnlag, 'merknad', t.merknad)
            order by t.posisjon)
          from bivirkninger.kontekster t
          where t.kilde = k.id), '[]'))
        order by k.importert_kl, k.nokkel)
      from kilder k), '[]'),
    'bivirkninger', coalesce((
      select jsonb_agg(jsonb_build_object(
        'kilde', b.kilde, 'kontekst', t.nokkel, 'organsystem', b.organsystem, 'frekvens', b.frekvens,
        'tekst', b.tekst, 'fotnote', b.fotnote, 'posisjon', b.posisjon)
        order by o.rang, f.rang, k.importert_kl, k.nokkel, t.posisjon nulls first, b.posisjon)
      from bivirkninger.bivirkninger b
      join kilder k on k.id = b.kilde
      left join bivirkninger.kontekster t on t.id = b.kontekst
      join bivirkninger.organsystemer o on o.kode = b.organsystem
      join bivirkninger.frekvenser f on f.kode = b.frekvens), '[]')
  )
$function$;

CREATE OR REPLACE FUNCTION bivirkninger.organsystemfeil(liste jsonb, sti text)
 RETURNS text[]
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
declare
  feil text[] := '{}';
  sett text[] := '{}';
  ukjent text[];
  o jsonb;
  her text;
begin
  if jsonb_typeof(liste) is distinct from 'array' or jsonb_array_length(liste) = 0 then
    return array[sti || ': må være en liste med minst ett organsystem.'];
  end if;
  for i in 0 .. jsonb_array_length(liste) - 1 loop
    o := liste -> i;
    her := format('%s[%s]', sti, i);
    if jsonb_typeof(o) <> 'object' then
      feil := feil || (her || ': må være et objekt.');
      continue;
    end if;
    feil := feil || bivirkninger.ukjente_felt(o, her, array['organsystem', 'frekvenser']);
    ukjent := bivirkninger.kodefeil(
      o -> 'organsystem',
      her || '.organsystem',
      exists (select 1 from bivirkninger.organsystemer k where to_jsonb(k.kode) = o -> 'organsystem'),
      'ukjent organsystem %. De tillatte kodene står i docs/bivirkninger.md.');
    if cardinality(ukjent) > 0 then
      feil := feil || ukjent;
    elsif (o ->> 'organsystem') = any (sett) then
      feil := feil || format('%s.organsystem: «%s» står mer enn én gang; samle frekvensene under ett organsystem.', her, o ->> 'organsystem');
    else
      sett := sett || (o ->> 'organsystem');
    end if;
    feil := feil || bivirkninger.frekvensfeil(o -> 'frekvenser', her || '.frekvenser');
  end loop;
  return feil;
end;
$function$;

CREATE OR REPLACE FUNCTION bivirkninger.tabellfeil(liste jsonb)
 RETURNS text[]
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
declare
  feil text[] := '{}';
  sett text[] := '{}';
  t jsonb;
  her text;
begin
  if jsonb_typeof(liste) is distinct from 'array' or jsonb_array_length(liste) = 0 then
    return array['tabeller: må være en liste med minst én tabell.'];
  end if;
  for i in 0 .. jsonb_array_length(liste) - 1 loop
    t := liste -> i;
    her := format('tabeller[%s]', i);
    if jsonb_typeof(t) <> 'object' then
      feil := feil || (her || ': må være et objekt.');
      continue;
    end if;
    feil := feil || bivirkninger.ukjente_felt(t, her, array['nokkel', 'navn', 'frekvensgrunnlag', 'merknad', 'organsystemer']);
    if jsonb_typeof(t -> 'nokkel') is distinct from 'string'
      or (t ->> 'nokkel') !~ '^[a-z0-9]+(-[a-z0-9]+)*$'
      or char_length(t ->> 'nokkel') > 100 then
      feil := feil || (her || '.nokkel: må bestå av små bokstaver a–z, tall og enkle bindestreker (høyst 100 tegn).');
    elsif (t ->> 'nokkel') = any (sett) then
      feil := feil || format('%s.nokkel: «%s» står mer enn én gang; hver tabell har sin egen nøkkel.', her, t ->> 'nokkel');
    else
      sett := sett || (t ->> 'nokkel');
    end if;
    feil := feil
      || bivirkninger.tekstfeil(t -> 'navn', her || '.navn', 300, true)
      || bivirkninger.tekstfeil(t -> 'frekvensgrunnlag', her || '.frekvensgrunnlag', 200, false)
      || bivirkninger.tekstfeil(t -> 'merknad', her || '.merknad', 2000, false)
      || bivirkninger.organsystemfeil(t -> 'organsystemer', her || '.organsystemer');
  end loop;
  return feil;
end;
$function$;

CREATE OR REPLACE FUNCTION bivirkninger.tekstfeil(v jsonb, sti text, maks integer, pakrevd boolean)
 RETURNS text[]
 LANGUAGE plpgsql
 IMMUTABLE
 SET search_path TO ''
AS $function$
declare
  t text;
begin
  if v is null or jsonb_typeof(v) = 'null' then
    return case when pakrevd then array[sti || ': må fylles ut.'] else '{}'::text[] end;
  end if;
  if jsonb_typeof(v) <> 'string' then
    return array[sti || ': må være tekst.'];
  end if;
  t := v #>> '{}';
  if t = '' then
    return array[case when pakrevd then sti || ': må fylles ut.' else sti || ': kan ikke være tom tekst; utelat feltet i stedet.' end];
  end if;
  if t ~ '[\n\r\t]' then
    return array[sti || ': kan ikke ha linjeskift eller tabulator.'];
  end if;
  if t ~ '^\s|\s$' then
    return array[sti || ': har mellomrom i begynnelsen eller slutten.'];
  end if;
  if char_length(t) > maks then
    return array[format('%s: er lengre enn %s tegn.', sti, maks)];
  end if;
  return '{}';
end;
$function$;

CREATE OR REPLACE FUNCTION bivirkninger.trekk_tilbake(p_stoff text, p_nokkel text, p_begrunnelse text)
 RETURNS uuid
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
  v_id uuid;
begin
  if p_begrunnelse is null or btrim(p_begrunnelse) = '' then
    raise exception 'En kilde trekkes bare tilbake med en begrunnelse.' using errcode = '22023';
  end if;
  update bivirkninger.kilder k
  set trukket_kl = now(), trukket_begrunnelse = btrim(p_begrunnelse)
  where k.nokkel = p_nokkel
    and k.erstattet_av is null
    and k.trukket_kl is null
    and k.infoside in (select s.objekt_id from public.infosider s where s.slug = p_stoff)
  returning k.id into v_id;
  if v_id is null then
    raise exception 'Fagsiden «%» har ingen gjeldende bivirkningskilde med nøkkelen «%».', p_stoff, p_nokkel
      using errcode = 'PT404';
  end if;
  return v_id;
end;
$function$;

CREATE OR REPLACE FUNCTION bivirkninger.ukjente_felt(o jsonb, sti text, tillatte text[])
 RETURNS text[]
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$
  select coalesce(
    array_agg(
      format('%s%s: ukjent felt. Tillatte felt: %s.', case when sti = '' then '' else sti || '.' end, k, array_to_string(tillatte, ', '))
      order by k collate "C"),
    '{}')
  from jsonb_object_keys(o) k
  where k <> all (tillatte)
$function$;

CREATE OR REPLACE FUNCTION bivirkninger.vis(v jsonb)
 RETURNS text
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$
  select case when jsonb_typeof(v) = 'string' then '«' || (v #>> '{}') || '»' else v::text end
$function$;
