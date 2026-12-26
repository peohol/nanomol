-- Funksjonene i skjemaet kuratering, slik migrasjonene gir dem: den gjeldende
-- definisjonen av hver, én gang. Generert av `npm run db:bilde`; endres med en
-- ny migrasjon, aldri her (docs/migrasjoner.md, «Øyeblikksbildet av funksjonene»).

CREATE OR REPLACE FUNCTION kuratering.aarsak_utkast_i_veien()
 RETURNS text
 LANGUAGE sql
 IMMUTABLE
AS $function$ select 'utkast_i_veien' $function$;

CREATE OR REPLACE FUNCTION kuratering.admin_aktor()
 RETURNS kuratering.aktor
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
declare
  ut kuratering.aktor;
begin
  ut.profil := intern.krev_systemarkitekt('Bare systemarkitektene kan styre kurateringene.');
  ut.admin := true;
  ut.roller := '{}';
  return ut;
end;
$function$;

CREATE OR REPLACE FUNCTION kuratering.agent_med_nokkel(p_nokkel text)
 RETURNS kuratering.aktor
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
  a kuratering.agenter;
  ut kuratering.aktor;
begin
  if p_nokkel is not null and char_length(p_nokkel) between 32 and 200 then
    select x.* into a
    from kuratering.agenter x
    where x.aktiv and x.nokkel_sha256 = encode(sha256(convert_to(p_nokkel, 'UTF8')), 'hex');
  end if;
  if a.id is null then
    raise exception 'Agentnøkkelen er ukjent eller ikke lenger gyldig.' using errcode = '42501';
  end if;
  update kuratering.agenter x set sist_sett_kl = now() where x.id = a.id;
  ut.agent := a.id;
  ut.agentnokkel := a.agent;
  ut.roller := a.roller;
  ut.profil := kuratering.agentprofil(a.id);
  ut.admin := false;
  return ut;
end;
$function$;

CREATE OR REPLACE FUNCTION kuratering.agentprofil(p_agent uuid)
 RETURNS profiles
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
declare
  a kuratering.agenter;
  navn text;
  p public.profiles;
begin
  select x.* into a from kuratering.agenter x where x.id = p_agent;
  select p2.* into p
  from public.agentprofiler ap
  join public.profiles p2 on p2.username = ap.brukernavn
  where ap.agent = a.agent;
  if p.id is not null then
    return p;
  end if;
  select e.navn into navn from public.endringsagenter e where e.nokkel = a.agent;
  p.id := a.id;
  p.first_name := split_part(navn, ' ', 1);
  p.last_name := coalesce(nullif(btrim(substr(navn, char_length(split_part(navn, ' ', 1)) + 1)), ''), '');
  return p;
end;
$function$;

CREATE OR REPLACE FUNCTION kuratering.aktiv_gren_for(p_side uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  select jsonb_build_object(
    'id', g.id, 'status', g.status, 'revisjon', g.revisjon,
    'har_kobling', coalesce(jsonb_path_exists(r.innhold,
      '$.objekter.* ? (@.innhold.elementtype == "legemiddelkobling" && @.innhold.panel != "fjernet")'), false))
  from kuratering.grener g
  left join kuratering.grenrevisjoner r on r.gren = g.id and r.revisjon = g.revisjon
  where g.infoside = p_side and kuratering.er_aktiv(g.status)
$function$;

CREATE OR REPLACE FUNCTION kuratering.aktive_stoffkategorier()
 RETURNS TABLE(id uuid, navn text, forelder text, sti text)
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  select k.id, k.navn, f.navn, coalesce(f.navn || ' / ', '') || k.navn
  from public.stoffkategorier k
  left join public.stoffkategorier f on f.id = k.forelder_id
  where k.arkivert_kl is null and (f.id is null or f.arkivert_kl is null)
    and (k.forelder_id is null or f.id is not null)
$function$;

CREATE OR REPLACE FUNCTION kuratering.aktornavn(p_aktor kuratering.aktor)
 RETURNS text
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$
  select btrim(coalesce((p_aktor.profil).first_name, '') || ' ' || coalesce((p_aktor.profil).last_name, ''))
$function$;

CREATE OR REPLACE FUNCTION kuratering.anker_form(p_anker jsonb)
 RETURNS jsonb
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$
  select case
    when p_anker is null or p_anker = 'null'::jsonb then null
    when jsonb_typeof(p_anker) <> 'object' then p_anker
    else (
      select jsonb_object_agg(k, case when k in ('objekt', 'referanse') then to_jsonb((p_anker ->> k)::uuid) else to_jsonb(btrim(p_anker ->> k)) end)
      from jsonb_object_keys(p_anker) k
    )
  end
$function$;

CREATE OR REPLACE FUNCTION kuratering.anvend(p_gren kuratering.grener, p_tilstand jsonb, p_endringer jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
  grunnlag public.sideversjoner;
  tilstand jsonb := p_tilstand;
  e jsonb;
  v_id uuid;
  typen public.objekttype;
  innhold jsonb;
  forrige jsonb;
  nye jsonb := '[]'::jsonb;
  imp jsonb;
  feil text[];
  n integer := 0;
begin
  select v.* into strict grunnlag from public.sideversjoner v where v.id = p_gren.grunnversjon;
  if jsonb_typeof(p_endringer) is distinct from 'array' or jsonb_array_length(p_endringer) not between 1 and 500 then
    raise exception 'Endringene må være en liste med 1 til 500 endringer.' using errcode = '22023';
  end if;

  for e in select x from jsonb_array_elements(p_endringer) x loop
    n := n + 1;
    if jsonb_typeof(e) <> 'object' then
      raise exception 'Endring %: må være et objekt.', n using errcode = '22023';
    end if;

    if e ? 'sett' or e ? 'ny' then
      innhold := e -> 'innhold';
      if jsonb_typeof(innhold) is distinct from 'object' then
        raise exception 'Endring %: innholdet mangler.', n using errcode = '22023';
      end if;
    end if;

    if e ? 'sett' then
      v_id := (e ->> 'sett')::uuid;
      if tilstand -> 'objekter' ? v_id::text then
        typen := (tilstand -> 'objekter' -> v_id::text ->> 'type')::public.objekttype;
      elsif kuratering.revisjon_i_versjon(grunnlag, v_id) is not null then
        select o.type into typen from public.redigerbare_objekter o where o.id = v_id;
      elsif exists (select 1 from public.redigerbare_objekter o where o.id = v_id and o.type = 'referanse') then
        raise exception 'Endring %: en referanse som finnes, deles med andre sider og kan ikke endres i en gren. Lag en ny referanse.', n
          using errcode = '22023';
      else
        raise exception 'Endring %: objektet % hører ikke til fagsiden.', n, v_id using errcode = '22023';
      end if;

      if typen = 'infoside' then
        select r.innhold into forrige
        from public.objektrevisjoner r
        where r.objekt_id = v_id and r.revisjon = kuratering.revisjon_i_versjon(grunnlag, v_id);
        if innhold ->> 'slug' is distinct from p_gren.stoff or innhold ->> 'navn' is distinct from forrige ->> 'navn' then
          raise exception 'Endring %: navnet og nøkkelen til fagsiden endres ikke i en gren.', n using errcode = '22023';
        end if;
      elsif typen = 'innholdselement' and innhold ->> 'infoside' is distinct from p_gren.infoside::text then
        raise exception 'Endring %: kortet må stå på fagsiden grenen gjelder.', n using errcode = '22023';
      elsif typen = 'referanse' then
        -- Bare en ny referanse kommer hit (de publiserte avvises over).
        perform kuratering.krev_ny_lenke(n, v_id, innhold, tilstand);
      end if;
      tilstand := jsonb_set(tilstand, array['objekter', v_id::text], jsonb_build_object(
        'type', typen,
        'ny', coalesce((tilstand -> 'objekter' -> v_id::text ->> 'ny')::boolean, false),
        'innhold', innhold));

    elsif e ? 'ny' then
      if e ->> 'ny' not in ('innholdselement', 'referanse') then
        raise exception 'Endring %: en gren kan lage nye kort (innholdselement) og referanser, ikke «%».', n, e ->> 'ny'
          using errcode = '22023';
      end if;
      typen := (e ->> 'ny')::public.objekttype;
      v_id := coalesce((e ->> 'id')::uuid, gen_random_uuid());
      if tilstand -> 'objekter' ? v_id::text or exists (select 1 from public.redigerbare_objekter o where o.id = v_id) then
        raise exception 'Endring %: ID-en % er alt i bruk.', n, v_id using errcode = '22023';
      end if;
      if typen = 'innholdselement' and innhold ->> 'infoside' is distinct from p_gren.infoside::text then
        raise exception 'Endring %: kortet må stå på fagsiden grenen gjelder.', n using errcode = '22023';
      end if;
      if typen = 'referanse' then
        perform kuratering.krev_ny_lenke(n, v_id, innhold, tilstand);
      end if;
      tilstand := jsonb_set(tilstand, array['objekter', v_id::text], jsonb_build_object('type', typen, 'ny', true, 'innhold', innhold));
      nye := nye || to_jsonb(v_id);

    elsif e ? 'fjern' then
      v_id := (e ->> 'fjern')::uuid;
      if (tilstand -> 'objekter' -> v_id::text ->> 'ny')::boolean then
        tilstand := tilstand #- array['objekter', v_id::text];
      elsif kuratering.revisjon_i_versjon(grunnlag, v_id) is not null
        and v_id <> p_gren.infoside
      then
        forrige := coalesce(
          tilstand -> 'objekter' -> v_id::text -> 'innhold',
          (select r.innhold from public.objektrevisjoner r where r.objekt_id = v_id and r.revisjon = kuratering.revisjon_i_versjon(grunnlag, v_id))
        );
        tilstand := jsonb_set(tilstand, array['objekter', v_id::text], jsonb_build_object(
          'type', 'innholdselement', 'ny', false, 'innhold', forrige || '{"panel": "fjernet"}'));
      else
        raise exception 'Endring %: bare kort på fagsiden kan fjernes.', n using errcode = '22023';
      end if;

    elsif e ? 'tilbakestill' then
      tilstand := tilstand #- array['objekter', (e ->> 'tilbakestill')::uuid::text];

    elsif e ? 'bivirkninger' then
      if jsonb_typeof(e -> 'bivirkninger') <> 'object' then
        raise exception 'Endring %: bivirkningene må være {"importer": [...], "trekk": [...]}.', n using errcode = '22023';
      end if;
      for imp in select x from jsonb_array_elements(coalesce(e -> 'bivirkninger' -> 'importer', '[]')) x loop
        if imp ->> 'stoff' is distinct from p_gren.stoff then
          raise exception 'Endring %: bivirkningsimporten gjelder «%», ikke fagsiden «%».', n, imp ->> 'stoff', p_gren.stoff
            using errcode = '22023';
        end if;
        feil := bivirkninger.importfeil(imp);
        if cardinality(feil) > 0 then
          raise exception 'Endring %: bivirkningsimporten har feil: %', n, array_to_string(feil, ' ') using errcode = '22023';
        end if;
      end loop;
      for imp in select x from jsonb_array_elements(coalesce(e -> 'bivirkninger' -> 'trekk', '[]')) x loop
        if coalesce(imp ->> 'nokkel', '') = '' or coalesce(btrim(imp ->> 'begrunnelse'), '') = '' then
          raise exception 'Endring %: hver tilbaketrekking må ha nøkkelen og en begrunnelse.', n using errcode = '22023';
        end if;
      end loop;
      tilstand := jsonb_set(tilstand, '{bivirkninger}', jsonb_build_object(
        'importer', coalesce(e -> 'bivirkninger' -> 'importer', '[]'),
        'trekk', coalesce(e -> 'bivirkninger' -> 'trekk', '[]')));

    elsif e ? 'rapport' then
      if jsonb_typeof(e -> 'rapport') not in ('object', 'null') then
        raise exception 'Endring %: rapporten må være et objekt.', n using errcode = '22023';
      end if;
      tilstand := jsonb_set(tilstand, '{rapport}', e -> 'rapport');

    else
      raise exception 'Endring %: ukjent endring. Bruk sett, ny, fjern, tilbakestill, bivirkninger eller rapport.', n
        using errcode = '22023';
    end if;
  end loop;

  return jsonb_build_object('tilstand', tilstand, 'nye', nye);
end;
$function$;

CREATE OR REPLACE FUNCTION kuratering.arbeidshistorikk_frist()
 RETURNS interval
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$ select interval '2 days' $function$;

CREATE OR REPLACE FUNCTION kuratering.arbeidsstatus(p_gren kuratering.grener)
 RETURNS text
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$
  select case when p_gren.runde > 0 then 'retting' else 'arbeid' end
$function$;

CREATE OR REPLACE FUNCTION kuratering.arkiver(p_gren uuid, p_sha256 text, p_fil_sha256 text, p_bytes bigint, p_kopi text)
 RETURNS boolean
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
  g kuratering.grener;
  tidligere text;
  sti constant text := p_gren::text || '/' || p_sha256 || '.json.gz';
begin
  select x.* into g from kuratering.grener x where x.id = p_gren for update;
  if g.id is null then
    raise exception 'Fant ikke kurateringsgrenen.' using errcode = 'PT404';
  end if;
  select a.sha256 into tidligere from kuratering.arkiv a where a.gren = p_gren;
  if tidligere = p_sha256 then
    return false;
  elsif tidligere is not null then
    raise exception 'Grenen er alt arkivert med et annet innhold.' using errcode = 'PT409';
  end if;
  if kuratering.er_aktiv(g.status) or g.ryddet_kl is null then
    raise exception 'Bare en avsluttet og ryddet gren kan arkiveres.' using errcode = 'PT409';
  end if;
  if kuratering.arkivsum(kuratering.arkivtekst(p_gren)) is distinct from p_sha256 then
    raise exception 'Arkivet er ikke likt innholdet i grenen.' using errcode = 'PT409';
  end if;
  if not exists (
    select 1 from storage.objects o
    where o.bucket_id = 'kurateringsarkiv' and o.name = sti and (o.metadata ->> 'size')::bigint = p_bytes
  ) then
    raise exception 'Fila finnes ikke i arkivet.' using errcode = 'PT409';
  end if;

  insert into kuratering.arkiv (gren, infoside, sha256, sti, fil_sha256, bytes, kopi)
  values (p_gren, g.infoside, p_sha256, sti, p_fil_sha256, p_bytes, p_kopi);
  perform set_config('kuratering.arkiverer', p_gren::text, true);
  update kuratering.grenrevisjoner r
  set innhold = null, forhandsvisning = null,
      teknisk = r.teknisk || jsonb_build_object('arkivert', to_char(now() at time zone 'utc', 'YYYY-MM-DD'))
  where r.gren = p_gren and (r.innhold is not null or r.forhandsvisning is not null);
  update kuratering.dokumenter d
  set innhold = null, arkivert = true
  where d.gren = p_gren and d.innhold is not null;
  perform set_config('kuratering.arkiverer', '', true);
  return true;
end;
$function$;

CREATE OR REPLACE FUNCTION kuratering.arkivhenvisning(p_gren uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$ select jsonb_build_object('sti', a.sti, 'sha256', a.sha256) from kuratering.arkiv a where a.gren = p_gren $function$;

CREATE OR REPLACE FUNCTION kuratering.arkivsum(p_tekst text)
 RETURNS text
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$ select encode(sha256(convert_to(p_tekst, 'UTF8')), 'hex') $function$;

CREATE OR REPLACE FUNCTION kuratering.arkivtekst(p_gren uuid)
 RETURNS text
 LANGUAGE sql
 STABLE
 SET search_path TO ''
 SET "TimeZone" TO 'UTC'
AS $function$
  select jsonb_build_object(
    'format', 1,
    'gren', to_jsonb(g),
    'revisjoner', coalesce((select jsonb_agg(to_jsonb(r) order by r.revisjon) from kuratering.grenrevisjoner r where r.gren = g.id), '[]'::jsonb),
    'dokumenter', coalesce((select jsonb_agg(to_jsonb(d) order by d.id) from kuratering.dokumenter d where d.gren = g.id), '[]'::jsonb)
  )::text
  from kuratering.grener g where g.id = p_gren
$function$;

CREATE OR REPLACE FUNCTION kuratering.av_samme(p_agent uuid, p_profil uuid, p_aktor kuratering.aktor)
 RETURNS boolean
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$
  select coalesce(case
    when p_aktor.agent is not null then p_agent = p_aktor.agent
    else p_agent is null and p_profil = (p_aktor.profil).id
  end, false)
$function$;

CREATE OR REPLACE FUNCTION kuratering.avvis_endring()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
  siste integer;
  publisert boolean;
begin
  if tg_op = 'DELETE'
    and old.infoside::text = any (string_to_array(nullif(current_setting('intern.sletter_stoffside', true), ''), ','))
  then
    return old;
  end if;
  if tg_op = 'UPDATE' and current_setting('kuratering.rydder_arbeidshistorikk', true) = 'ja' then
    select g.revisjon, g.publisert_kl is not null into siste, publisert
    from kuratering.grener g
    where g.id = old.gren and not kuratering.er_aktiv(g.status);
    if not found then
      null;
    elsif tg_table_name = 'grenrevisjoner' then
      if new.forhandsvisning is null
        and (new.gren, new.infoside, new.revisjon, new.grunnversjon, new.fingeravtrykk, new.melding, new.agent, new.profil, new.profil_navn, new.opprettet_kl)
          is not distinct from
          (old.gren, old.infoside, old.revisjon, old.grunnversjon, old.fingeravtrykk, old.melding, old.agent, old.profil, old.profil_navn, old.opprettet_kl)
        and new.teknisk - 'tilstand_fjernet' - 'forhandsvisning_fjernet' = old.teknisk - 'tilstand_fjernet' - 'forhandsvisning_fjernet'
        and (
          (new.innhold is null and not kuratering.revisjon_beholdes(old.gren, siste, old.revisjon))
          or (publisert and new.innhold is not distinct from old.innhold)
        )
      then
        return new;
      end if;
    elsif tg_table_name = 'dokumenter' then
      if new.innhold is null and new.fjernet_kl is not null and old.innhold is not null
        and (new.id, new.gren, new.infoside, new.art, new.versjon, new.agent, new.opprettet_kl, new.arkivert)
          is not distinct from
          (old.id, old.gren, old.infoside, old.art, old.versjon, old.agent, old.opprettet_kl, old.arkivert)
        and exists (
          select 1 from kuratering.dokumenter d
          where d.gren = old.gren and d.art = old.art and d.versjon > old.versjon
        )
      then
        return new;
      end if;
    end if;
  end if;
  -- En arkivert gren kan få en ny kopi i kopilageret (`kuratering_arkiv_ny_kopi`).
  if tg_op = 'UPDATE' and tg_table_name = 'arkiv' and current_setting('kuratering.arkiverer', true) = 'kopi'
    and to_jsonb(new) - 'kopi' = to_jsonb(old) - 'kopi'
  then
    return new;
  end if;
  -- Arkiveringen (`kuratering.arkiver`) tømmer det store innholdet i en
  -- avsluttet gren etter at arkivet er bekreftet, og ingenting annet.
  if tg_op = 'UPDATE' and tg_table_name in ('grenrevisjoner', 'dokumenter') then
    if current_setting('kuratering.arkiverer', true) = old.gren::text and exists (
      select 1 from kuratering.arkiv a join kuratering.grener g on g.id = a.gren
      where a.gren = old.gren and not kuratering.er_aktiv(g.status)
    )
    then
      if tg_table_name = 'grenrevisjoner' then
        if new.innhold is null and new.forhandsvisning is null and new.teknisk ? 'arkivert'
          and to_jsonb(new) - array['innhold', 'forhandsvisning', 'teknisk'] = to_jsonb(old) - array['innhold', 'forhandsvisning', 'teknisk']
          and new.teknisk - 'arkivert' = old.teknisk
        then
          return new;
        end if;
      elsif new.innhold is null and new.arkivert and old.innhold is not null
        and to_jsonb(new) - array['innhold', 'arkivert'] = to_jsonb(old) - array['innhold', 'arkivert']
      then
        return new;
      end if;
    end if;
  end if;
  raise exception 'Historikken i kurateringsgrenene kan ikke endres eller slettes.' using errcode = '42501';
end;
$function$;

CREATE OR REPLACE FUNCTION kuratering.detaljer(p_gren kuratering.grener, p_revisjon integer, p_blind boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
declare
  r kuratering.grenrevisjoner := kuratering.revisjonen(p_gren.id, coalesce(p_revisjon, p_gren.revisjon));
  grunnlag public.sideversjoner;
  gjeldende bigint;
begin
  if p_revisjon is not null and r.revisjon is null then
    raise exception 'Grenen har ingen revisjon %.', p_revisjon using errcode = 'PT404';
  end if;
  select v.* into grunnlag from public.sideversjoner v where v.id = coalesce(r.grunnversjon, p_gren.grunnversjon);
  select max(v.id) into gjeldende from kuratering.vurderinger v where v.gren = p_gren.id and v.revisjon = r.revisjon;
  return kuratering.sammendrag(p_gren) || jsonb_build_object(
    'grenrevisjon', case when r.revisjon is null then null else jsonb_strip_nulls(jsonb_build_object(
      'revisjon', r.revisjon,
      'fingeravtrykk', r.fingeravtrykk,
      'melding', r.melding,
      'av', r.profil_navn,
      'kl', r.opprettet_kl,
      'tilstand', r.innhold,
      'teknisk', r.teknisk - 'arkivert',
      'forhandsvisning', case when p_blind then null else r.forhandsvisning end
    )) end,
    'grunnlag', case
      when p_blind then kuratering.oppbygning(grunnlag)
      else public.les_sideversjon(p_gren.stoff, grunnlag.nr)
    end,
    'vurderinger', coalesce((
      select jsonb_agg(jsonb_build_object(
        'revisjon', v.revisjon, 'beslutning', v.beslutning, 'begrunnelse', v.begrunnelse,
        'av', v.profil_navn, 'kl', v.opprettet_kl,
        'gjelder_denne', coalesce(v.id = gjeldende and v.fingeravtrykk = r.fingeravtrykk, false))
        order by v.id)
      from kuratering.vurderinger v where v.gren = p_gren.id
    ), '[]'::jsonb),
    'hendelser', coalesce((
      select jsonb_agg(h.j order by h.id desc)
      from (
        select x.id, jsonb_strip_nulls(jsonb_build_object(
          'hendelse', x.hendelse, 'fra', x.fra, 'til', x.til, 'revisjon', x.revisjon,
          'av', x.profil_navn, 'data', nullif(x.data, '{}'::jsonb), 'kl', x.kl)) as j
        from kuratering.hendelser x where x.gren = p_gren.id
        order by x.id desc limit 100
      ) h
    ), '[]'::jsonb),
    'dokumenter', coalesce((
      select jsonb_agg(jsonb_build_object('art', d.art, 'versjon', d.versjon, 'kl', d.opprettet_kl) order by d.art, d.versjon)
      from kuratering.dokumenter d where d.gren = p_gren.id
        and d.versjon = (select max(d2.versjon) from kuratering.dokumenter d2 where d2.gren = d.gren and d2.art = d.art)
    ), '[]'::jsonb),
    'hindringer', to_jsonb(kuratering.hindringer(p_gren)),
    'manglende_dokumenter', to_jsonb(kuratering.manglende_dokumenter(p_gren))
  ) || case when r.teknisk ? 'arkivert' then jsonb_build_object('arkiv', kuratering.arkivhenvisning(p_gren.id)
    -- Det leseren ikke skal ha, heller ikke fra arkivet.
    || case when p_blind then jsonb_build_object('uten', jsonb_build_array('forhandsvisning')) else '{}'::jsonb end) else '{}'::jsonb end;
end;
$function$;

CREATE OR REPLACE FUNCTION kuratering.dokument_til_grenen()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
begin
  if exists (
    select 1 from kuratering.dokumenter d
    where d.gren = new.gren and d.art = new.art and d.versjon > new.versjon
  ) then
    return null;
  end if;
  if new.art = 'dekningsmatrise' then
    update kuratering.grener g set utsatte = kuratering.utsatte_i(new.innhold) where g.id = new.gren;
  else
    update kuratering.grener g set kuratorjobber = kuratering.kuratorjobber_i(new.innhold) where g.id = new.gren;
  end if;
  return null;
end;
$function$;

CREATE OR REPLACE FUNCTION kuratering.dokumentfeil(p_art text, p_innhold jsonb)
 RETURNS text[]
 LANGUAGE plpgsql
 IMMUTABLE
 SET search_path TO ''
AS $function$
declare
  feil text[] := '{}';
  o jsonb;
  n integer;
  punkt text;
  status text;
  tellinger jsonb;
begin
  if jsonb_typeof(p_innhold) is distinct from 'object' then
    return array[p_art || ': må være et JSON-objekt.'];
  end if;
  case p_art
  when 'evidensjournal' then
    if not (kuratering.er_tekst(p_innhold -> 'kunnskapsgrense') and p_innhold ->> 'kunnskapsgrense' ~ '^\d{4}-\d{2}-\d{2}$') then
      feil := feil || 'evidensjournal: kunnskapsgrense må være en dato (ÅÅÅÅ-MM-DD).'::text;
    end if;
    if not kuratering.er_liste(p_innhold -> 'hovedkilder', array['omrade', 'kilde']) then
      feil := feil || 'evidensjournal: hovedkilder må ha minst én kilde, hver med omrade og kilde.'::text;
    end if;
    if not kuratering.er_liste(p_innhold -> 'sok', array['domene', 'hva']) then
      feil := feil || 'evidensjournal: sok må beskrive minst ett søk, hvert med domene og hva.'::text;
    end if;
    if not kuratering.er_liste(p_innhold -> 'pastander', array['pastand', 'grunnlag', 'evidensstyrke']) then
      feil := feil || 'evidensjournal: pastander må ha minst én påstand, hver med pastand, grunnlag og evidensstyrke.'::text;
    end if;
  when 'blindprotokoll' then
    if not kuratering.er_liste(p_innhold -> 'kontrollpunkter') then
      feil := feil || 'blindprotokoll: kontrollpunkter må liste kontrollpunktene som er søkt for.'::text;
    end if;
    if not kuratering.er_liste(p_innhold -> 'kilder', array['domene', 'kilde']) then
      feil := feil || 'blindprotokoll: kilder må ha minst én kilde fra det egne søket, hver med domene og kilde.'::text;
    end if;
    if not kuratering.er_liste(p_innhold -> 'konklusjoner') then
      feil := feil || 'blindprotokoll: konklusjoner må ha hovedkonklusjonene før avstemmingen.'::text;
    end if;
    if not kuratering.er_tekst(p_innhold -> 'adversarial') then
      feil := feil || 'blindprotokoll: adversarial må beskrive den adversariale kontrollen.'::text;
    end if;
  when 'dekningsmatrise' then
    if p_innhold ->> 'modus' is null or p_innhold ->> 'modus' not in ('de_novo', 'kuratering', 'evidensovervaking') then
      feil := feil || 'dekningsmatrise: modus må være de_novo, kuratering eller evidensovervaking.'::text;
    end if;
    if jsonb_typeof(p_innhold -> 'omrader') is distinct from 'array' then
      return feil || 'dekningsmatrise: omrader må være en liste.'::text;
    end if;
    -- Alle nøklene telles i én lesing av matrisen; den er stor, og kontrolleres
    -- hver gang grenen leses.
    select coalesce(jsonb_object_agg(t.nokkel, t.antall), '{}'::jsonb) into tellinger
    from (
      select x ->> 'nokkel' as nokkel, count(*) as antall
      from jsonb_array_elements(p_innhold -> 'omrader') x
      where x ->> 'nokkel' is not null
      group by 1
    ) t;
    foreach punkt in array kuratering.kontrollpunkter() loop
      n := coalesce((tellinger ->> punkt)::integer, 0);
      if n <> 1 then
        feil := feil || format('dekningsmatrise: %s står %s ganger (skal stå én gang).', punkt, n);
      end if;
    end loop;
    for o in select x from jsonb_array_elements(p_innhold -> 'omrader') x loop
      punkt := coalesce(o ->> 'nokkel', '(uten nøkkel)');
      status := o ->> 'status';
      if not (punkt = any (kuratering.kontrollpunkter())) then
        feil := feil || format('dekningsmatrise: %s er ikke et kontrollpunkt.', punkt);
      elsif status is null or status not in ('nytt_eller_oppdatert', 'beholdt_etter_kontroll', 'automatisk_verifisert', 'tomt_begrunnet', 'utsatt_sikkerhetsfilter') then
        feil := feil || format('dekningsmatrise: %s har ukjent status.', punkt);
      elsif not kuratering.er_tekst(o -> 'begrunnelse') then
        feil := feil || format('dekningsmatrise: %s mangler begrunnelse.', punkt);
      elsif jsonb_typeof(o -> 'kilder') is distinct from 'array' or jsonb_typeof(o -> 'sok') is distinct from 'array'
        or (jsonb_array_length(o -> 'kilder') > 0 and not kuratering.er_liste(o -> 'kilder'))
        or (jsonb_array_length(o -> 'sok') > 0 and not kuratering.er_liste(o -> 'sok'))
      then
        feil := feil || format('dekningsmatrise: %s: kilder og sok må være lister med tekst, uten tomme oppføringer.', punkt);
      elsif status = 'tomt_begrunnet' and jsonb_array_length(o -> 'sok') = 0 then
        feil := feil || format('dekningsmatrise: %s: et tomt område må si hva det ble søkt etter.', punkt);
      elsif status = 'utsatt_sikkerhetsfilter' and jsonb_array_length(o -> 'sok') = 0 then
        feil := feil || format('dekningsmatrise: %s: et område sikkerhetsfilteret stoppet, må si hva som ble forsøkt (sok).', punkt);
      elsif status in ('nytt_eller_oppdatert', 'beholdt_etter_kontroll')
        and (jsonb_array_length(o -> 'kilder') = 0 or not kuratering.er_tekst(o -> 'bevis'))
      then
        feil := feil || format('dekningsmatrise: %s: det som er skrevet eller beholdt, må ha kilder og bevis.', punkt);
      end if;
    end loop;
  when 'selvtest' then
    feil := kuratering.selvtestfeil(p_innhold -> 'krav', 'krav', kuratering.selvtestkrav(), kuratering.selvtestkrav_kan_vaere_ikke_relevant())
      || kuratering.selvtestfeil(p_innhold -> 'porter', 'port', kuratering.selvtestporter());
  else
    null;
  end case;
  return feil;
end;
$function$;

CREATE OR REPLACE FUNCTION kuratering.dokumentfeil_i_grenen(p_gren kuratering.grener, p_arter text[])
 RETURNS text[]
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  select coalesce(array_agg(f order by a.art, f.n), '{}')
  from unnest(p_arter) a(art)
  left join lateral (
    select d.innhold, d.arkivert from kuratering.dokumenter d
    where d.gren = p_gren.id and d.art = a.art
    order by d.versjon desc limit 1
  ) d on true
  left join lateral (
    select m.innhold from kuratering.dokumenter m
    where a.art = 'selvtest' and m.gren = p_gren.id and m.art = 'dekningsmatrise'
    order by m.versjon desc limit 1
  ) m on true
  cross join lateral unnest(
    case when d.arkivert then '{}'::text[]
      when d.innhold is null then array[a.art || ' mangler.']
      else kuratering.dokumentfeil(a.art, d.innhold)
        || case when m.innhold is null then '{}'::text[] else kuratering.selvtest_utsatte_feil(d.innhold, m.innhold) end
    end
  ) with ordinality f(f, n)
$function$;

CREATE OR REPLACE FUNCTION kuratering.endring(p_gren kuratering.grener)
 RETURNS bigint
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  select coalesce(max(h.id), 0) from kuratering.hendelser h where h.gren = p_gren.id and h.hendelse <> 'aktivitet'
$function$;

CREATE OR REPLACE FUNCTION kuratering.er_aktiv(p_status text)
 RETURNS boolean
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$
  select p_status not in ('publisert', 'arkivert')
$function$;

CREATE OR REPLACE FUNCTION kuratering.er_liste(p jsonb, p_felt text[] DEFAULT '{}'::text[])
 RETURNS boolean
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$
  select case when jsonb_typeof(p) is distinct from 'array' or jsonb_array_length(p) = 0 then false
    else not exists (
      select 1 from jsonb_array_elements(p) x
      where case when cardinality(p_felt) = 0 then not kuratering.er_tekst(x)
        else jsonb_typeof(x) <> 'object' or exists (select 1 from unnest(p_felt) f where not kuratering.er_tekst(x -> f)) end
    )
  end
$function$;

CREATE OR REPLACE FUNCTION kuratering.er_tekst(p jsonb)
 RETURNS boolean
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$
  select coalesce(jsonb_typeof(p) = 'string' and btrim(p #>> '{}') <> '', false)
$function$;

CREATE OR REPLACE FUNCTION kuratering.fagsideomtale(p_slug text)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  select jsonb_build_object(
    'nokkel', p_slug,
    'navn', (select s.navn from public.infosider s where s.slug = p_slug order by s.tilstand = 'publisert' desc limit 1),
    'publisert', exists (select 1 from public.infosider s where s.slug = p_slug and s.tilstand = 'publisert'),
    'status', coalesce((select x.status from public.stoffstatus x where x.stoff = p_slug), 'aktiv'),
    'kort', (
      select count(*) from public.innholdselementer e
      join public.infosider s on s.objekt_id = e.infoside_id and s.tilstand = e.tilstand
      where s.slug = p_slug and s.tilstand = 'publisert'),
    'kategorier', coalesce((
      select jsonb_agg(k.sti order by k.sti)
      from public.stoffplasseringer p
      join kuratering.aktive_stoffkategorier() k on k.id = p.kategori_id
      where p.stoff = p_slug), '[]'::jsonb),
    'fest', (select intern.festtilstand(s.objekt_id) from public.infosider s where s.slug = p_slug and s.tilstand = 'publisert')
  )
$function$;

CREATE OR REPLACE FUNCTION kuratering.feildetalj(p_detalj text)
 RETURNS jsonb
 LANGUAGE plpgsql
 IMMUTABLE
 SET search_path TO ''
AS $function$
declare
  d jsonb;
begin
  if p_detalj is null or left(ltrim(p_detalj), 1) <> '{' then
    return null;
  end if;
  begin
    d := p_detalj::jsonb;
  exception when others then
    return null;
  end;
  return case when jsonb_typeof(d) = 'object' then d end;
end;
$function$;

CREATE OR REPLACE FUNCTION kuratering.fingeravtrykk(p_innhold jsonb, p_grunnversjon bigint)
 RETURNS text
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$
  select md5(p_grunnversjon::text || ':' || p_innhold::text)
$function$;

CREATE OR REPLACE FUNCTION kuratering.forfatter(p_gren kuratering.grener)
 RETURNS profiles
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
declare
  p public.profiles;
begin
  if p_gren.kurator is not null then
    return kuratering.agentprofil(p_gren.kurator);
  end if;
  select x.* into p from public.profiles x where x.id = p_gren.opprettet_av;
  if p.id is null then
    p.id := p_gren.opprettet_av;
    p.first_name := split_part(coalesce(p_gren.opprettet_av_navn, ''), ' ', 1);
    p.last_name := '';
  end if;
  return p;
end;
$function$;

CREATE OR REPLACE FUNCTION kuratering.forventet_revisjon(p_versjon sideversjoner, p_objekt uuid, p_objektet jsonb)
 RETURNS integer
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$
  select coalesce(kuratering.revisjon_i_versjon(p_versjon, p_objekt), (p_objektet ->> 'grunnrevisjon')::integer)
$function$;

CREATE OR REPLACE FUNCTION kuratering.gjenoppretting(p_gammel sideversjoner, p_siste sideversjoner)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
declare
  side uuid := p_siste.infoside;
  objekter jsonb := '{}';
  merknader text[] := '{}';
  importer jsonb := '[]';
  trekk jsonb := '[]';
  e record;
  gammelt jsonb;
  naa jsonb;
  publisert integer;
  innhold jsonb;
  utenfor integer := 0;
  flyttet integer := 0;
  referanser integer;
begin
  -- Siden selv, med navnet og nøkkelen den har nå.
  select r.innhold into gammelt from public.objektrevisjoner r
  where r.objekt_id = side and r.revisjon = kuratering.revisjon_i_versjon(p_gammel, side);
  select r.innhold into naa from public.objektrevisjoner r
  where r.objekt_id = side and r.revisjon = kuratering.revisjon_i_versjon(p_siste, side);
  innhold := (gammelt - 'navn' - 'slug') || jsonb_strip_nulls(jsonb_build_object('navn', naa -> 'navn', 'slug', naa -> 'slug'));
  if innhold <> naa then
    objekter := objekter || jsonb_build_object(side::text, jsonb_build_object('type', 'infoside', 'ny', false, 'innhold', innhold));
  end if;
  if gammelt ->> 'navn' is distinct from naa ->> 'navn' then
    merknader := merknader || format('Fagsiden heter «%s» som nå, ikke «%s» som i versjonen.', naa ->> 'navn', gammelt ->> 'navn');
  end if;

  -- Kortene i den gamle versjonen, slik de var der.
  for e in
    select (x ->> 'id')::uuid as id, (x ->> 'revisjon')::integer as revisjon
    from jsonb_array_elements(p_gammel.manifest -> 'elementer') x
  loop
    select s.publisert_revisjon into publisert from public.objektstatus s where s.id = e.id;
    if publisert is null then
      utenfor := utenfor + 1;
      continue;
    end if;
    select r.innhold into naa from public.objektrevisjoner r where r.objekt_id = e.id and r.revisjon = publisert;
    if (naa ->> 'infoside')::uuid is distinct from side then
      flyttet := flyttet + 1;
      continue;
    end if;
    select r.innhold into gammelt from public.objektrevisjoner r where r.objekt_id = e.id and r.revisjon = e.revisjon;
    if gammelt <> naa then
      objekter := objekter || jsonb_build_object(e.id::text, jsonb_build_object(
        'type', 'innholdselement', 'ny', false, 'innhold', gammelt, 'grunnrevisjon', publisert));
    end if;
  end loop;
  if utenfor > 0 then
    merknader := merknader || format('%s kort fra versjonen er slettet for godt og kan ikke tas tilbake.', utenfor);
  end if;
  if flyttet > 0 then
    merknader := merknader || format('%s kort fra versjonen står nå på en annen fagside og blir der.', flyttet);
  end if;

  -- Kortene som er kommet til siden, fjernes.
  for e in
    select (x ->> 'id')::uuid as id, (x ->> 'revisjon')::integer as revisjon
    from jsonb_array_elements(p_siste.manifest -> 'elementer') x
    where kuratering.revisjon_i_versjon(p_gammel, (x ->> 'id')::uuid) is null
  loop
    select r.innhold into naa from public.objektrevisjoner r where r.objekt_id = e.id and r.revisjon = e.revisjon;
    objekter := objekter || jsonb_build_object(e.id::text, jsonb_build_object(
      'type', 'innholdselement', 'ny', false, 'innhold', naa || '{"panel": "fjernet"}'));
  end loop;

  -- Referansene deles med andre sider og står som nå.
  select count(*) into referanser
  from jsonb_array_elements(p_gammel.manifest -> 'referanser') x
  join public.objektstatus s on s.id = (x ->> 'id')::uuid
  where s.publisert_revisjon is distinct from (x ->> 'revisjon')::integer;
  if referanser > 0 then
    merknader := merknader || format('%s referanser er endret etter versjonen. De deles med andre sider og står som nå.', referanser);
  end if;

  -- Bivirkningsimportene: den gamle importen av hver kilde legges inn på nytt,
  -- og kildene som er kommet til, trekkes tilbake.
  for e in
    select coalesce(g.nokkel, n.nokkel) as nokkel, g.id as gammel, n.id as naa
    from (select x ->> 'nokkel' as nokkel, (x ->> 'id')::uuid as id from jsonb_array_elements(p_gammel.manifest -> 'bivirkninger') x) g
    full join (select x ->> 'nokkel' as nokkel, (x ->> 'id')::uuid as id from jsonb_array_elements(p_siste.manifest -> 'bivirkninger') x) n
      on n.nokkel = g.nokkel
    where g.id is distinct from n.id
    order by 1
  loop
    if e.gammel is not null then
      importer := importer || coalesce((select jsonb_build_array(k.importen) from bivirkninger.kilder k where k.id = e.gammel), '[]');
    else
      trekk := trekk || jsonb_build_array(jsonb_build_object(
        'nokkel', e.nokkel, 'begrunnelse', format('Gjenoppretting av versjon %s av fagsiden.', p_gammel.nr)));
    end if;
  end loop;

  return jsonb_build_object(
    'tilstand', kuratering.tom_tilstand() || jsonb_build_object(
      'objekter', objekter,
      'bivirkninger', jsonb_build_object('importer', importer, 'trekk', trekk)),
    'merknader', to_jsonb(merknader)
  );
end;
$function$;

CREATE OR REPLACE FUNCTION kuratering.gren_fra(p_data jsonb)
 RETURNS kuratering.grener
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
begin
  if coalesce(p_data ->> 'gren', '') !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
    raise exception 'Grenen mangler.' using errcode = '22023';
  end if;
  return kuratering.grenen((p_data ->> 'gren')::uuid);
end;
$function$;

CREATE OR REPLACE FUNCTION kuratering.grenen(p_gren uuid)
 RETURNS kuratering.grener
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
  g kuratering.grener;
begin
  select x.* into g from kuratering.grener x where x.id = p_gren for update;
  if g.id is null then
    raise exception 'Fant ikke kurateringsgrenen.' using errcode = 'PT404';
  end if;
  return g;
end;
$function$;

CREATE OR REPLACE FUNCTION kuratering.h_agenter(p_aktor kuratering.aktor, p_data jsonb)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  select coalesce(jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
    'agent', a.agent, 'navn', e.navn, 'roller', a.roller, 'aktiv', a.aktiv,
    'har_nokkel', a.nokkel_sha256 is not null, 'nokkel_kl', a.nokkel_kl, 'sist_sett_kl', a.sist_sett_kl))
    order by a.agent), '[]'::jsonb)
  from kuratering.agenter a
  join public.endringsagenter e on e.nokkel = a.agent
$function$;

CREATE OR REPLACE FUNCTION kuratering.h_aktivitet(p_aktor kuratering.aktor, p_data jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
  g kuratering.grener := kuratering.gren_fra(p_data);
  v_aktivitet jsonb;
begin
  perform kuratering.krev_kurator(p_aktor, g);
  if not kuratering.er_aktiv(g.status) then
    raise exception 'Grenen er ikke aktiv.' using errcode = '22023';
  end if;
  if char_length(btrim(coalesce(p_data ->> 'tekst', ''))) not between 1 and 300 then
    raise exception 'Aktiviteten må ha en tekst på 1 til 300 tegn.' using errcode = '22023';
  end if;
  v_aktivitet := jsonb_strip_nulls(jsonb_build_object(
    'tekst', btrim(p_data ->> 'tekst'),
    'seksjon', nullif(btrim(p_data ->> 'seksjon'), ''),
    'objekt', (p_data ->> 'objekt')::uuid,
    'kl', now()));
  update kuratering.grener x set aktivitet = v_aktivitet, oppdatert_kl = now() where x.id = g.id;
  perform kuratering.ny_hendelse(g, 'aktivitet', p_aktor, null, null, v_aktivitet - 'kl');
  return v_aktivitet;
end;
$function$;

CREATE OR REPLACE FUNCTION kuratering.h_apne(p_aktor kuratering.aktor, p_data jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
  side uuid;
  versjon public.sideversjoner;
  art text := coalesce(p_data ->> 'art', 'kuratering');
  g kuratering.grener;
begin
  perform kuratering.krev_rolle(p_aktor, 'kurator');
  if p_aktor.agent is null then
    raise exception 'Bare en kurator åpner en kurateringsgren.' using errcode = '42501';
  end if;
  if art not in ('kuratering', 'de_novo') then
    raise exception 'Arten må være kuratering eller de_novo.' using errcode = '22023';
  end if;
  select s.objekt_id into side from public.infosider s where s.tilstand = 'publisert' and s.slug = btrim(p_data ->> 'stoff');
  if side is null then
    raise exception 'Fant ingen publisert fagside «%».', p_data ->> 'stoff' using errcode = 'PT404';
  end if;
  versjon := kuratering.siste_versjon(side);
  if versjon.id is null then
    raise exception 'Fagsiden har ingen sideversjon.' using errcode = '22023';
  end if;
  if exists (select 1 from kuratering.grener x where x.infoside = side and kuratering.er_aktiv(x.status)) then
    raise exception 'Fagsiden har alt en aktiv kurateringsgren.' using errcode = 'PT409';
  end if;

  insert into kuratering.grener (infoside, stoff, art, formaal, kurator, grunnversjon, blindfase)
  values (side, btrim(p_data ->> 'stoff'), art, btrim(coalesce(p_data ->> 'formaal', '')), p_aktor.agent, versjon.id, art = 'de_novo')
  returning * into g;
  perform kuratering.ny_hendelse(g, 'apnet', p_aktor, null, 'arbeid', jsonb_build_object('grunnversjon', versjon.nr, 'art', art));
  return kuratering.sammendrag(g);
end;
$function$;

CREATE OR REPLACE FUNCTION kuratering.h_avslutt_blindfase(p_aktor kuratering.aktor, p_data jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
  g kuratering.grener := kuratering.gren_fra(p_data);
begin
  perform kuratering.krev_kurator(p_aktor, g);
  if not g.blindfase then
    raise exception 'Grenen er ikke i blindfasen.' using errcode = '22023';
  end if;
  perform kuratering.krev_dokumenter(g, array['blindprotokoll', 'evidensjournal'], 'Blindfasen kan ikke avsluttes');
  update kuratering.grener x set blindfase = false, oppdatert_kl = now() where x.id = g.id returning x.* into g;
  perform kuratering.ny_hendelse(g, 'blindfase_avsluttet', p_aktor);
  return kuratering.sammendrag(g);
end;
$function$;

CREATE OR REPLACE FUNCTION kuratering.h_dokument(p_aktor kuratering.aktor, p_data jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
  g kuratering.grener := kuratering.gren_fra(p_data);
  versjon integer;
begin
  perform kuratering.krev_kurator(p_aktor, g);
  -- Ikke etter godkjenningen: dokumentene som publiseres, skal være dem kontrolløren vurderte.
  perform kuratering.krev_status(g, array['arbeid', 'retting', 'tilbakemelding', 'blokkert'], 'få nye dokumenter');
  if g.art = 'de_novo' and not g.blindfase and p_data ->> 'art' = 'blindprotokoll' then
    raise exception 'Blindprotokollen er avsluttet og kan ikke endres.' using errcode = '22023';
  end if;
  select coalesce(max(d.versjon), 0) + 1 into versjon
  from kuratering.dokumenter d where d.gren = g.id and d.art = p_data ->> 'art';
  insert into kuratering.dokumenter (gren, infoside, art, versjon, innhold, agent)
  values (g.id, g.infoside, p_data ->> 'art', versjon, p_data -> 'innhold', p_aktor.agent);
  perform kuratering.ny_hendelse(g, 'dokument', p_aktor, null, null, jsonb_build_object('art', p_data ->> 'art', 'versjon', versjon));
  return jsonb_build_object('art', p_data ->> 'art', 'versjon', versjon);
end;
$function$;

CREATE OR REPLACE FUNCTION kuratering.h_fagsider(p_aktor kuratering.aktor, p_data jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
begin
  if p_aktor.agent is null and not p_aktor.admin then
    raise exception 'Bare agentene og administratorene.' using errcode = '42501';
  end if;
  return jsonb_build_object(
    'fagsider', coalesce((
      select jsonb_agg(kuratering.fagsideomtale(s.slug) order by s.slug)
      from (select distinct x.slug from public.infosider x) s), '[]'::jsonb),
    'kategorier', coalesce((select jsonb_agg(k.sti order by k.sti) from kuratering.aktive_stoffkategorier() k), '[]'::jsonb)
  );
end;
$function$;

CREATE OR REPLACE FUNCTION kuratering.h_forkast(p_aktor kuratering.aktor, p_data jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
  g kuratering.grener := kuratering.gren_fra(p_data);
begin
  if not p_aktor.admin then
    perform kuratering.krev_kurator(p_aktor, g);
  end if;
  if not kuratering.er_aktiv(g.status) then
    raise exception 'Grenen er alt avsluttet.' using errcode = '22023';
  end if;
  g := kuratering.sett_status(g, 'arkivert', p_aktor, 'forkastet', nullif(btrim(p_data ->> 'grunn'), ''));
  return kuratering.sammendrag(g);
end;
$function$;

CREATE OR REPLACE FUNCTION kuratering.h_gjenapne_kommentar(p_aktor kuratering.aktor, p_data jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
  g kuratering.grener := kuratering.gren_fra(p_data);
  traad kuratering.kommentarer;
  v_klient text := nullif(btrim(p_data ->> 'klient_id'), '');
begin
  perform kuratering.krev_rolle(p_aktor, 'kontrollor');
  traad := kuratering.traaden(g, (p_data ->> 'kommentar')::uuid);
  if kuratering.traadhandling_lagret(g, p_aktor, traad.id, 'gjenapnet', btrim(coalesce(p_data ->> 'tekst', '')), v_klient) then
    return jsonb_build_object('traad', traad.id, 'status', kuratering.traadstatus(traad.id), 'klient_id', v_klient, 'alt_lagret', true);
  end if;
  perform kuratering.krev_aktiv_traad(g);
  if kuratering.traadstatus(traad.id) <> 'lukket' then
    raise exception 'Tråden er åpen.' using errcode = '22023';
  end if;
  perform kuratering.ny_kommentar(g, p_aktor, traad.id, 'gjenapnet', null, null, p_data ->> 'tekst', v_klient);
  return jsonb_strip_nulls(jsonb_build_object('traad', traad.id, 'status', 'apen', 'klient_id', v_klient));
end;
$function$;

CREATE OR REPLACE FUNCTION kuratering.h_gjenopprett_versjon(p_aktor kuratering.aktor, p_data jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
  side uuid;
  stoff text := btrim(coalesce(p_data ->> 'stoff', ''));
  gammel public.sideversjoner;
  siste public.sideversjoner;
  beregnet jsonb;
  g kuratering.grener;
begin
  if not p_aktor.admin then
    raise exception 'Bare administratorene gjenoppretter en versjon.' using errcode = '42501';
  end if;
  select s.objekt_id into side from public.infosider s where s.tilstand = 'publisert' and s.slug = stoff;
  if side is null then
    raise exception 'Fant ingen publisert fagside «%».', stoff using errcode = 'PT404';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('sideversjon:' || side::text, 0));
  select v.* into gammel from public.sideversjoner v where v.infoside = side and v.nr = (p_data ->> 'nr')::integer;
  if gammel.id is null then
    raise exception 'Fagsiden har ingen versjon %.', p_data ->> 'nr' using errcode = 'PT404';
  end if;
  siste := kuratering.siste_versjon(side);
  if gammel.id = siste.id then
    raise exception 'Versjon % er den gjeldende.', gammel.nr using errcode = '22023';
  end if;
  if exists (select 1 from kuratering.grener x where x.infoside = side and kuratering.er_aktiv(x.status)) then
    raise exception 'Fagsiden har en aktiv kurateringsgren. Den må publiseres eller forkastes først.' using errcode = 'PT409';
  end if;

  beregnet := kuratering.gjenoppretting(gammel, siste);
  if beregnet -> 'tilstand' = kuratering.tom_tilstand() then
    raise exception 'Versjon % er lik den gjeldende i alt som kan tas tilbake.', gammel.nr using errcode = '22023';
  end if;

  insert into kuratering.grener (infoside, stoff, art, formaal, opprettet_av, opprettet_av_navn, grunnversjon)
  values (
    side, stoff, 'gjenoppretting',
    left(btrim('Gjenoppretting av versjon ' || gammel.nr || coalesce(': ' || nullif(btrim(p_data ->> 'grunn'), ''), '')), 500),
    (p_aktor.profil).id, kuratering.aktornavn(p_aktor), siste.id
  )
  returning * into g;
  perform kuratering.ny_hendelse(g, 'apnet', p_aktor, null, 'arbeid', jsonb_build_object(
    'grunnversjon', siste.nr, 'art', 'gjenoppretting', 'fra_versjon', gammel.nr, 'merknader', beregnet -> 'merknader'));
  g := kuratering.ny_revisjon(g, beregnet -> 'tilstand', siste.id, p_aktor, 'Versjon ' || gammel.nr || ' tatt tilbake');
  return kuratering.detaljer(g, null, false) || jsonb_build_object('fra_versjon', gammel.nr, 'merknader', beregnet -> 'merknader');
end;
$function$;

CREATE OR REPLACE FUNCTION kuratering.h_gjenoppta(p_aktor kuratering.aktor, p_data jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
  g kuratering.grener := kuratering.gren_fra(p_data);
begin
  perform kuratering.krev_status(g, array['stanset'], 'gjenopptas');
  g := kuratering.sett_status(g, kuratering.arbeidsstatus(g), p_aktor, 'gjenopptatt');
  return kuratering.sammendrag(g);
end;
$function$;

CREATE OR REPLACE FUNCTION kuratering.h_kommentarer(p_aktor kuratering.aktor, p_data jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
declare
  g kuratering.grener;
begin
  select x.* into g from kuratering.grener x where x.id = (p_data ->> 'gren')::uuid;
  if g.id is null then
    raise exception 'Fant ikke kurateringsgrenen.' using errcode = 'PT404';
  end if;
  perform kuratering.krev_leser(p_aktor, g);
  return coalesce((
    select jsonb_agg(t)
    from jsonb_array_elements(kuratering.traader(g)) t
    where not coalesce((p_data ->> 'apne')::boolean, false) or t ->> 'status' = 'apen'
  ), '[]'::jsonb);
end;
$function$;

CREATE OR REPLACE FUNCTION kuratering.h_kommenter(p_aktor kuratering.aktor, p_data jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
  g kuratering.grener := kuratering.gren_fra(p_data);
  traad kuratering.kommentarer;
  art text := coalesce(p_data ->> 'art', 'merknad');
  v_klient text := nullif(btrim(p_data ->> 'klient_id'), '');
  tidligere kuratering.kommentarer;
  v_id uuid;
begin
  perform kuratering.krev_leser(p_aktor, g);
  if v_klient is not null then
    tidligere := kuratering.med_klient_id(g, p_aktor, v_klient);
    if tidligere.id is not null then
      -- Forsøket må beskrive den samme kommentaren: den samme teksten, og en ny
      -- tråd med den samme arten og det samme ankeret, eller et svar i den
      -- samme tråden.
      if tidligere.handling <> 'kommentar'
        or tidligere.tekst is distinct from btrim(coalesce(p_data ->> 'tekst', ''))
        or (case
          when p_data ->> 'svar_pa' is null then
            tidligere.id is distinct from tidligere.traad
            or tidligere.art is distinct from art
            or tidligere.anker is distinct from kuratering.anker_form(p_data -> 'anker')
          else
            tidligere.id = tidligere.traad
            or tidligere.traad is distinct from (kuratering.traaden(g, (p_data ->> 'svar_pa')::uuid)).id
        end)
      then
        raise exception 'klient_id % er alt brukt for en annen kommentar i grenen. Velg en ny for en ny kommentar.', v_klient using errcode = 'PT409';
      end if;
      return jsonb_build_object('id', tidligere.id, 'traad', tidligere.traad, 'kl', tidligere.opprettet_kl, 'klient_id', v_klient,
        'lagret', true, 'alt_lagret', true);
    end if;
  end if;
  perform kuratering.krev_aktiv_traad(g);
  if p_data ->> 'svar_pa' is not null then
    traad := kuratering.traaden(g, (p_data ->> 'svar_pa')::uuid);
    v_id := kuratering.ny_kommentar(g, p_aktor, traad.id, 'kommentar', null, null, p_data ->> 'tekst', v_klient);
  else
    if art not in ('merknad', 'sperrende') then
      raise exception 'Arten må være merknad eller sperrende.' using errcode = '22023';
    end if;
    if art = 'sperrende' and not p_aktor.admin and not ('kontrollor' = any (p_aktor.roller) and p_aktor.agent is distinct from g.kurator) then
      raise exception 'Bare kontrolløren og administratorene åpner en sperrende tråd.' using errcode = '42501';
    end if;
    v_id := kuratering.ny_kommentar(g, p_aktor, null, 'kommentar', art, kuratering.les_anker(g, p_data -> 'anker'), p_data ->> 'tekst', v_klient);
  end if;
  return jsonb_strip_nulls(jsonb_build_object('id', v_id, 'traad', coalesce(traad.id, v_id), 'kl', now(), 'klient_id', v_klient,
    'lagret', true));
end;
$function$;

CREATE OR REPLACE FUNCTION kuratering.h_laboratorieanalyser(p_aktor kuratering.aktor, p_data jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
declare
  lab text := nullif(btrim(coalesce(p_data ->> 'laboratorium', '')), '');
  alle boolean := coalesce((p_data ->> 'alle')::boolean, false);
  l record;
  kilde jsonb := jsonb_build_object(
    'navn', 'Farmakologiportalen',
    'synkronisert_kl', (select max(s.avsluttet_kl) from farmakologiportalen.synkroniseringer s where s.status in ('fullfort', 'uendret'))
  );
begin
  if p_aktor.agent is null and not p_aktor.admin then
    raise exception 'Bare agentene og administratorene.' using errcode = '42501';
  end if;
  if lab is null then
    return jsonb_build_object('kilde', kilde, 'laboratorier', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', x.fp_id, 'navn', x.data ->> 'navn', 'institusjon', x.data ->> 'institusjon',
        'aktiv', (x.data ->> 'aktiv')::boolean,
        'analyser', (select count(*) from farmakologiportalen.analyse a where a.laboratorium_id = x.fp_id and a.utgatt_kl is null)
      ) order by x.data ->> 'navn')
      from farmakologiportalen.laboratorium x where x.utgatt_kl is null), '[]'::jsonb));
  end if;
  if lab !~ '^[0-9]{1,12}$' then
    raise exception 'Laboratoriet oppgis med ID-en i Farmakologiportalen, som 76.' using errcode = '22023';
  end if;
  select x.fp_id, x.data into l from farmakologiportalen.laboratorium x where x.fp_id = lab and x.utgatt_kl is null;
  if l.fp_id is null then
    raise exception 'Fant ikke laboratoriet % i Farmakologiportalen.', lab using errcode = 'PT404';
  end if;
  return jsonb_build_object(
    'kilde', kilde,
    'laboratorium', jsonb_build_object('id', l.fp_id, 'navn', l.data ->> 'navn', 'institusjon', l.data ->> 'institusjon', 'aktiv', (l.data ->> 'aktiv')::boolean),
    'utvalg', case when alle then 'alle' else 'aktive og synlige' end,
    'analyser', coalesce((
      select jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
        'id', a.fp_id,
        'navn', a.data ->> 'navn',
        'kode', a.data ->> 'kode',
        'metode', a.data ->> 'metode',
        'status', a.data ->> 'status',
        'synlighet', a.data ->> 'synlighet',
        'provemateriale', a.data -> 'provemateriale' ->> 'original',
        'komponent', jsonb_strip_nulls(jsonb_build_object('id', a.komponent_id, 'navn', k.data ->> 'navn', 'cas', k.data ->> 'cas'))
      )) order by lower(coalesce(k.data ->> 'navn', a.data ->> 'navn')), a.fp_id)
      from farmakologiportalen.analyse a
      left join farmakologiportalen.komponent k on k.fp_id = a.komponent_id and k.utgatt_kl is null
      where a.laboratorium_id = l.fp_id and a.utgatt_kl is null
        and (alle or (lower(coalesce(a.data ->> 'status', '')) = 'active' and lower(coalesce(a.data ->> 'synlighet', '')) <> 'hidden'))
    ), '[]'::jsonb)
  );
end;
$function$;

CREATE OR REPLACE FUNCTION kuratering.h_les(p_aktor kuratering.aktor, p_data jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
declare
  g kuratering.grener;
begin
  select x.* into g from kuratering.grener x where x.id = (p_data ->> 'gren')::uuid;
  if g.id is null then
    raise exception 'Fant ikke kurateringsgrenen.' using errcode = 'PT404';
  end if;
  perform kuratering.krev_leser(p_aktor, g);
  -- Appen sier fra at den kan hente fra arkivet. En åpen app fra før det fantes,
  -- ville vist en arkivert forhåndsvisning som en som aldri ble laget.
  if p_aktor.agent is null and not coalesce((p_data ->> 'arkiv')::boolean, false) and exists (
    select 1 from kuratering.grenrevisjoner r
    where r.gren = g.id and r.revisjon = coalesce((p_data ->> 'revisjon')::integer, g.revisjon)
      and r.teknisk ? 'arkivert' and not r.teknisk ? 'forhandsvisning_fjernet'
  ) then
    raise exception 'Kurateringen er arkivert. Last appen på nytt for å se den.' using errcode = 'PT409';
  end if;
  return kuratering.detaljer(g, (p_data ->> 'revisjon')::integer, g.blindfase and p_aktor.agent is not distinct from g.kurator)
    || jsonb_build_object('traader', kuratering.traader(g), 'endring', kuratering.endring(g));
end;
$function$;

CREATE OR REPLACE FUNCTION kuratering.h_les_dokument(p_aktor kuratering.aktor, p_data jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
declare
  g kuratering.grener;
  d kuratering.dokumenter;
begin
  select x.* into g from kuratering.grener x where x.id = (p_data ->> 'gren')::uuid;
  if g.id is null then
    raise exception 'Fant ikke kurateringsgrenen.' using errcode = 'PT404';
  end if;
  if not p_aktor.admin and not ('kontrollor' = any (p_aktor.roller)) then
    perform kuratering.krev_kurator(p_aktor, g);
  end if;
  select x.* into d from kuratering.dokumenter x
  where x.gren = g.id and x.art = p_data ->> 'art'
    and (p_data ->> 'versjon' is null or x.versjon = (p_data ->> 'versjon')::integer)
  order by x.versjon desc limit 1;
  if d.id is null then
    raise exception 'Grenen har ikke dokumentet.' using errcode = 'PT404';
  end if;
  if d.arkivert then
    return jsonb_build_object('art', d.art, 'versjon', d.versjon, 'kl', d.opprettet_kl, 'innhold', null, 'arkiv', kuratering.arkivhenvisning(g.id));
  end if;
  if d.innhold is null then
    return jsonb_build_object(
      'art', d.art, 'versjon', d.versjon, 'kl', d.opprettet_kl, 'innhold', null,
      'innhold_fjernet', to_char(d.fjernet_kl at time zone 'utc', 'YYYY-MM-DD'),
      'grunn', 'Innholdet i eldre versjoner av arbeidsdokumentene slettes når kurateringen er avsluttet. Den siste versjonen står.'
    );
  end if;
  return jsonb_build_object('art', d.art, 'versjon', d.versjon, 'kl', d.opprettet_kl, 'innhold', d.innhold);
end;
$function$;

CREATE OR REPLACE FUNCTION kuratering.h_lukk_kommentar(p_aktor kuratering.aktor, p_data jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
  g kuratering.grener := kuratering.gren_fra(p_data);
  traad kuratering.kommentarer;
  tekst text := coalesce(nullif(btrim(p_data ->> 'tekst'), ''), 'Lukket.');
  v_klient text := nullif(btrim(p_data ->> 'klient_id'), '');
begin
  perform kuratering.krev_leser(p_aktor, g);
  traad := kuratering.traaden(g, (p_data ->> 'kommentar')::uuid);
  if traad.art = 'sperrende' and not p_aktor.admin
    and (p_aktor.agent is null or traad.agent is distinct from p_aktor.agent)
    -- En kontrollør som er slått av, kan ikke lukke trådene sine; en annen
    -- kontrollør tar dem over.
    and not ('kontrollor' = any (p_aktor.roller) and exists (
      select 1 from kuratering.agenter a where a.id = traad.agent and not a.aktiv and 'kontrollor' = any (a.roller)))
  then
    raise exception 'En sperrende tråd lukkes av den som åpnet den, eller en administrator.' using errcode = '42501';
  end if;
  if kuratering.traadhandling_lagret(g, p_aktor, traad.id, 'lukket', tekst, v_klient) then
    return jsonb_build_object('traad', traad.id, 'status', kuratering.traadstatus(traad.id), 'klient_id', v_klient, 'alt_lagret', true);
  end if;
  perform kuratering.krev_aktiv_traad(g);
  if kuratering.traadstatus(traad.id) = 'lukket' then
    raise exception 'Tråden er alt lukket.' using errcode = '22023';
  end if;
  perform kuratering.ny_kommentar(g, p_aktor, traad.id, 'lukket', null, null, tekst, v_klient);
  return jsonb_strip_nulls(jsonb_build_object('traad', traad.id, 'status', 'lukket', 'klient_id', v_klient));
end;
$function$;

CREATE OR REPLACE FUNCTION kuratering.h_ny_agentnokkel(p_aktor kuratering.aktor, p_data jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
  nokkel text := 'far_' || replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', '');
  a kuratering.agenter;
begin
  update kuratering.agenter x
  set nokkel_sha256 = encode(sha256(convert_to(nokkel, 'UTF8')), 'hex'), nokkel_kl = now(), aktiv = true
  where x.agent = p_data ->> 'agent'
  returning x.* into a;
  if a.id is null then
    raise exception 'Fant ingen agent «%».', p_data ->> 'agent' using errcode = 'PT404';
  end if;
  return jsonb_build_object('agent', a.agent, 'nokkel', nokkel);
end;
$function$;

CREATE OR REPLACE FUNCTION kuratering.h_ny_fagside(p_aktor kuratering.aktor, p_data jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
  v_navn text := btrim(coalesce(p_data ->> 'navn', ''));
  v_nokkel text := btrim(coalesce(p_data ->> 'nokkel', ''));
  v_sti text := nullif(btrim(coalesce(p_data ->> 'kategori', '')), '');
  oppsummering text := nullif(btrim(regexp_replace(coalesce(p_data ->> 'oppsummering', ''), '\s+', ' ', 'g')), '');
  festdata jsonb;
  kategori uuid;
  side uuid;
  utkast integer;
  publisert integer;
  eksisterende text;
  v_status text;
  laget boolean := false;
  aktivert boolean := false;
  kobling text;
  gren jsonb;
begin
  perform kuratering.krev_rolle(p_aktor, 'kurator');
  if p_aktor.agent is null then
    raise exception 'Bare en kurator lager fagsider her; administratorene gjør det i stoffregisteret.' using errcode = '42501';
  end if;
  if v_navn = '' or char_length(v_navn) > 200 then
    raise exception 'Navnet mangler eller er for langt.' using errcode = '22023';
  end if;
  if v_nokkel = '' then
    v_nokkel := intern.stoffslug(v_navn);
  end if;
  if v_nokkel !~ '^[a-z0-9]+(-[a-z0-9]+)*$' or char_length(v_nokkel) > 200 then
    raise exception 'Nøkkelen «%» kan bare ha små bokstaver a–z, tall og enkle bindestreker.', v_nokkel using errcode = '22023';
  end if;
  if char_length(coalesce(oppsummering, '')) > 500 then
    raise exception 'Oppsummeringen kan ha høyst 500 tegn.' using errcode = '22023';
  end if;
  if v_sti is not null then
    select k.id into kategori from kuratering.aktive_stoffkategorier() k where k.sti = v_sti;
    if kategori is null then
      raise exception 'Fant ingen kategori «%» i stoffregisteret. Kategoriene står i svaret på fagsider.', v_sti using errcode = '22023';
    end if;
  end if;
  -- Koblingen kontrolleres før noe lages, så en ugyldig kobling aldri gir en halv side.
  if p_data ? 'fest' then
    festdata := intern.festkoblingsdata(p_data -> 'fest');
  end if;

  -- Én om gangen per nøkkel, så to like kall ikke lager to sider.
  perform pg_advisory_xact_lock(hashtextextended('ny_fagside:' || v_nokkel, 0));

  select x.status into v_status from public.stoffstatus x where x.stoff = v_nokkel;
  if v_status in ('papirkurv', 'fjernet') then
    raise exception 'Fagsiden «%» er slettet%. En systemarkitekt henter den tilbake i stoffregisteret.', v_nokkel,
      case v_status when 'papirkurv' then ' og ligger i papirkurven' else ' for godt' end
      using errcode = '22023';
  end if;
  select s.objekt_id, s.navn into side, eksisterende
  from public.infosider s where s.slug = v_nokkel order by s.tilstand = 'publisert' desc limit 1;
  if side is not null and lower(eksisterende) <> lower(v_navn) then
    raise exception 'Nøkkelen «%» tilhører alt fagsiden «%».', v_nokkel, eksisterende using errcode = '22023';
  end if;
  if side is null and exists (select 1 from public.infosider s where lower(s.navn) = lower(v_navn)) then
    raise exception 'Det finnes alt en fagside som heter «%», med en annen nøkkel.', v_navn using errcode = '22023';
  end if;

  if side is not null then
    select s.revisjon, s.publisert_revisjon into utkast, publisert from public.objektstatus s where s.id = side;
    if publisert is not null and v_status is null and festdata is null then
      return kuratering.fagsideomtale(v_nokkel) || jsonb_build_object('alt_lagret', true);
    end if;
  end if;

  -- Det som skrives nå, føres som én endring på agenten, som en kuratering.
  perform set_config('far.endring', '', true);
  perform set_config('far.endringsvalg', jsonb_strip_nulls(jsonb_build_object(
    'agent', p_aktor.agentnokkel,
    'oppsummering', coalesce(oppsummering, case
      when side is null or publisert is null or v_status is not null then format('Ny fagside «%s» uten faginnhold, til kuratering', v_navn)
      else format('Fagsiden «%s» koblet til FEST', v_navn) end)
  ))::text, true);
  perform set_config('far.revisjonskilde', case
    when side is null or publisert is null or v_status is not null then 'Ny fagside uten faginnhold, til kuratering'
    else 'Koblet til virkestoffet i FEST' end, true);

  if side is null then
    side := gen_random_uuid();
    perform intern.opprett_objekt_som('infoside', side, jsonb_build_object('navn', v_navn, 'slug', v_nokkel), p_aktor.profil);
    perform intern.publiser_objekt(side, 1, p_aktor.profil);
    laget := true;
  elsif publisert is null then
    perform intern.publiser_objekt(side, utkast, p_aktor.profil);
    aktivert := true;
  end if;
  if v_status = 'arkivert' then
    delete from public.stoffstatus x where x.stoff = v_nokkel and x.status = 'arkivert';
    aktivert := true;
  end if;
  if kategori is not null and (laget or aktivert) then
    insert into public.stoffplasseringer (stoff, kategori_id) values (v_nokkel, kategori) on conflict do nothing;
  end if;

  if festdata is not null then
    kobling := intern.koble_side_til_fest(side, festdata, p_aktor.profil);
    gren := kuratering.aktiv_gren_for(side);
  end if;

  return kuratering.fagsideomtale(v_nokkel)
    || jsonb_build_object('laget', laget, 'aktivert', aktivert)
    || case when kobling is null then '{}'::jsonb else jsonb_build_object('kobling', kobling) end
    || case when kobling = 'uendret' and not (laget or aktivert) then jsonb_build_object('alt_lagret', true) else '{}'::jsonb end
    || case when gren is not null and kobling in ('laget', 'oppdatert') then jsonb_build_object('gren', gren || jsonb_build_object(
         'merknad', 'Fagsiden er publisert på nytt. Grenen oppdateres til den nye versjonen med oppdater_grunnlag før den sendes til kontroll.'))
       else '{}'::jsonb end;
end;
$function$;

CREATE OR REPLACE FUNCTION kuratering.h_oppdater_grunnlag(p_aktor kuratering.aktor, p_data jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
  g kuratering.grener := kuratering.gren_fra(p_data);
  gammel public.sideversjoner;
  ny public.sideversjoner;
  tilstand jsonb;
  endret jsonb;
begin
  perform kuratering.krev_kurator(p_aktor, g);
  perform kuratering.krev_status(g, array['arbeid', 'retting', 'tilbakemelding', 'godkjent', 'blokkert', 'klar'], 'oppdateres');
  select v.* into strict gammel from public.sideversjoner v where v.id = g.grunnversjon;
  ny := kuratering.siste_versjon(g.infoside);
  if ny.id = gammel.id then
    raise exception 'Grenen bygger alt på den siste versjonen av fagsiden.' using errcode = '22023';
  end if;
  tilstand := kuratering.tilstand(g);
  select coalesce(jsonb_agg(x.key order by x.key), '[]'::jsonb) into endret
  from jsonb_each(tilstand -> 'objekter') x
  where not (x.value ->> 'ny')::boolean
    and kuratering.revisjon_i_versjon(gammel, x.key::uuid) is distinct from kuratering.revisjon_i_versjon(ny, x.key::uuid);

  g := kuratering.ny_revisjon(g, tilstand, ny.id, p_aktor, 'Oppdatert til versjon ' || ny.nr || ' av fagsiden');
  if g.status <> kuratering.arbeidsstatus(g) then
    g := kuratering.sett_status(g, kuratering.arbeidsstatus(g), p_aktor, 'grunnlag_oppdatert', null,
      jsonb_build_object('fra', gammel.nr, 'til', ny.nr));
  else
    perform kuratering.ny_hendelse(g, 'grunnlag_oppdatert', p_aktor, null, null, jsonb_build_object('fra', gammel.nr, 'til', ny.nr));
  end if;
  return kuratering.sammendrag(g) || jsonb_build_object('endret_i_hovedversjonen', endret);
end;
$function$;

CREATE OR REPLACE FUNCTION kuratering.h_oversikt(p_aktor kuratering.aktor, p_data jsonb)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  select coalesce(jsonb_agg(kuratering.sammendrag(g) order by g.oppdatert_kl desc), '[]'::jsonb)
  from kuratering.grener g
  where (coalesce((p_data ->> 'alle')::boolean, false) or kuratering.er_aktiv(g.status) or g.oppdatert_kl > now() - interval '30 days')
    and (p_data ->> 'stoff' is null or g.stoff = p_data ->> 'stoff')
    and (p_aktor.admin or 'kontrollor' = any (p_aktor.roller) or g.kurator = p_aktor.agent)
$function$;

CREATE OR REPLACE FUNCTION kuratering.h_publiser(p_aktor kuratering.aktor, p_data jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
  g kuratering.grener := kuratering.gren_fra(p_data);
begin
  if not p_aktor.admin then
    perform kuratering.krev_kurator(p_aktor, g);
  end if;
  if (p_data ->> 'revisjon')::integer is distinct from g.revisjon then
    raise exception 'Grenen er på revisjon %, ikke %.', g.revisjon, p_data ->> 'revisjon' using errcode = 'PT409';
  end if;
  if g.status = 'publisert' then
    return jsonb_build_object('ok', true, 'status', 'publisert',
      'versjon', (select v.nr from public.sideversjoner v where v.id = g.publisert_versjon), 'alt_lagret', true);
  end if;
  return kuratering.publiser(g, p_aktor);
end;
$function$;

CREATE OR REPLACE FUNCTION kuratering.h_skriv(p_aktor kuratering.aktor, p_data jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
  g kuratering.grener := kuratering.gren_fra(p_data);
  anvendt jsonb;
  ny_status text;
  r kuratering.grenrevisjoner;
begin
  perform kuratering.krev_kurator(p_aktor, g);
  perform kuratering.krev_status(g, array['arbeid', 'retting', 'tilbakemelding', 'godkjent', 'blokkert'], 'endres');
  if (p_data ->> 'forventet_revisjon')::integer is distinct from g.revisjon then
    raise exception 'Grenen er på revisjon %, ikke %.', g.revisjon, p_data ->> 'forventet_revisjon'
      using errcode = 'PT409', detail = jsonb_build_object('gjeldende_revisjon', g.revisjon)::text;
  end if;

  anvendt := kuratering.anvend(g, kuratering.tilstand(g), p_data -> 'endringer');
  g := kuratering.ny_revisjon(g, anvendt -> 'tilstand', g.grunnversjon, p_aktor, p_data ->> 'melding');

  ny_status := case when g.status = 'arbeid' then 'arbeid' else kuratering.arbeidsstatus(g) end;
  if ny_status <> g.status then
    g := kuratering.sett_status(g, ny_status, p_aktor, 'arbeid_gjenopptatt');
  end if;
  r := kuratering.revisjonen(g.id, g.revisjon);
  return jsonb_build_object('revisjon', g.revisjon, 'status', g.status, 'nye', anvendt -> 'nye', 'teknisk', r.teknisk);
end;
$function$;

CREATE OR REPLACE FUNCTION kuratering.h_sok_virkestoff(p_aktor kuratering.aktor, p_data jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
declare
  sok text[];
  ider text[];
begin
  if p_aktor.agent is null and not p_aktor.admin then
    raise exception 'Bare agentene og administratorene.' using errcode = '42501';
  end if;
  sok := case jsonb_typeof(p_data -> 'sok')
    when 'string' then array[p_data ->> 'sok']
    when 'array' then array(select jsonb_array_elements_text(p_data -> 'sok'))
    else '{}' end;
  ider := case jsonb_typeof(p_data -> 'fest_id')
    when 'string' then array[p_data ->> 'fest_id']
    when 'array' then array(select jsonb_array_elements_text(p_data -> 'fest_id'))
    else '{}' end;
  if cardinality(sok) + cardinality(ider) = 0 or cardinality(sok) > 10 or cardinality(ider) > 20 then
    raise exception 'Oppgi sok (ett søkeord eller høyst ti) eller fest_id (høyst tjue).' using errcode = '22023';
  end if;
  if exists (select 1 from unnest(sok) s where char_length(btrim(s)) < 2 or char_length(s) > 200) then
    raise exception 'Et søkeord har fra 2 til 200 tegn.' using errcode = '22023';
  end if;
  return jsonb_build_object(
    'kilde', jsonb_build_object('navn', 'FEST', 'kontrollert_kl', intern.fest_kontrollert_kl()),
    'treff', intern.virkestofftreff(sok, ider, coalesce((p_data ->> 'antall')::integer, 20), coalesce((p_data ->> 'med_utgatte')::boolean, false))
  );
end;
$function$;

CREATE OR REPLACE FUNCTION kuratering.h_stans(p_aktor kuratering.aktor, p_data jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
  g kuratering.grener := kuratering.gren_fra(p_data);
begin
  perform kuratering.krev_status(g, array['arbeid', 'klar', 'tilbakemelding', 'retting', 'godkjent', 'blokkert'], 'stanses');
  g := kuratering.sett_status(g, 'stanset', p_aktor, 'stanset', nullif(btrim(p_data ->> 'grunn'), ''));
  return kuratering.sammendrag(g);
end;
$function$;

CREATE OR REPLACE FUNCTION kuratering.h_status(p_aktor kuratering.aktor, p_data jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
declare
  g kuratering.grener;
begin
  if coalesce(p_data ->> 'gren', '') !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
    raise exception 'Grenen mangler.' using errcode = '22023';
  end if;
  select x.* into g from kuratering.grener x where x.id = (p_data ->> 'gren')::uuid;
  if g.id is null then
    raise exception 'Fant ikke kurateringsgrenen.' using errcode = 'PT404';
  end if;
  perform kuratering.krev_leser(p_aktor, g);
  return jsonb_strip_nulls(jsonb_build_object(
    'id', g.id,
    'status', g.status,
    'revisjon', g.revisjon,
    'runde', g.runde,
    'blindfase', g.blindfase,
    'aktivitet', g.aktivitet,
    'oppdatert_kl', g.oppdatert_kl,
    -- Sist kuratoren gjorde noe i nettopp denne grenen (en revisjon, en
    -- kommentar, et dokument, en aktivitet), ikke i en annen gren den har.
    'kurator_sist_kl', greatest(
      (select max(h.kl) from kuratering.hendelser h where h.gren = g.id and h.agent = g.kurator),
      (select max(r.opprettet_kl) from kuratering.grenrevisjoner r where r.gren = g.id and r.agent = g.kurator)
    ),
    'apne_sperrer', (
      select count(*) from jsonb_array_elements(kuratering.traader(g)) t
      where t ->> 'status' = 'apen' and t ->> 'art' = 'sperrende'
    ),
    'endring', kuratering.endring(g),
    -- Siden kan publiseres på nytt uten at noe skjer i grenen. Den som har lest
    -- grenen, ser her om det den har, fortsatt gjelder.
    'konflikt', kuratering.er_aktiv(g.status) and (kuratering.siste_versjon(g.infoside)).id is distinct from g.grunnversjon
  ));
end;
$function$;

CREATE OR REPLACE FUNCTION kuratering.h_til_kontroll(p_aktor kuratering.aktor, p_data jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
  g kuratering.grener := kuratering.gren_fra(p_data);
  r kuratering.grenrevisjoner;
  ubesvart integer;
  vurdert bigint;
  uten_endringer boolean;
begin
  perform kuratering.krev_kurator(p_aktor, g);
  if (p_data ->> 'revisjon')::integer is distinct from g.revisjon then
    raise exception 'Grenen er på revisjon %, ikke %.', g.revisjon, p_data ->> 'revisjon' using errcode = 'PT409';
  end if;
  if g.status = 'klar' then
    return kuratering.sammendrag(g) || jsonb_build_object('alt_lagret', true);
  end if;
  perform kuratering.krev_status(g, array['arbeid', 'retting', 'tilbakemelding'], 'sendes til kontroll');
  if g.blindfase then
    raise exception 'Blindfasen må avsluttes før grenen sendes til kontroll.' using errcode = '22023';
  end if;
  r := kuratering.revisjonen(g.id, g.revisjon);
  if r.revisjon is null then
    raise exception 'Grenen har ingen endringer.' using errcode = '22023';
  end if;
  if not coalesce((r.teknisk ->> 'ok')::boolean, false) or not coalesce((r.teknisk ->> 'rapport_ok')::boolean, false) then
    raise exception 'Prøvepubliseringen må bestå, med en rapport som stemmer, før grenen sendes til kontroll: %',
      coalesce(r.teknisk ->> 'feil', r.teknisk ->> 'rapportfeil', 'ukjent feil') using errcode = '22023';
  end if;
  if (kuratering.siste_versjon(g.infoside)).id is distinct from g.grunnversjon then
    raise exception 'Fagsiden er publisert på nytt; oppdater grenen til den nye versjonen først.' using errcode = 'PT409';
  end if;
  perform kuratering.krev_dokumenter(g, kuratering.pakrevde_dokumenter(g.art), 'Grenen kan ikke sendes til kontroll');
  select count(*) into ubesvart
  from jsonb_array_elements(kuratering.traader(g)) t
  where t ->> 'art' = 'sperrende' and (t ->> 'venter_pa_kurator')::boolean;
  if ubesvart > 0 then
    raise exception '% sperrende kommentar(er) venter på svar fra kuratoren.', ubesvart using errcode = '22023';
  end if;

  -- Svaret på vurderingen: en kommentar fra kuratoren (ikke en lukking) etter
  -- den. Hendelsene står i den rekkefølgen de skjedde, siden grenen er låst
  -- for både vurderingen og kommentaren, også når de kommer i samme øyeblikk.
  if g.status = 'tilbakemelding' then
    select max(h.id) into vurdert
    from kuratering.hendelser h
    where h.gren = g.id and h.hendelse = 'vurdert';
    if not exists (
      select 1 from kuratering.hendelser h
      where h.gren = g.id and h.hendelse = 'kommentar' and h.agent = g.kurator
        and h.data ->> 'handling' = 'kommentar' and h.id > coalesce(vurdert, 0)
    ) then
      raise exception 'Svar på vurderingen før den samme revisjonen sendes til en ny kontrollrunde: svar i trådene eller skriv en merknad. Er det noe å rette, lagre en ny revisjon.'
        using errcode = '22023';
    end if;
  end if;

  uten_endringer := exists (select 1 from kuratering.vurderinger v where v.gren = g.id and v.revisjon = g.revisjon);
  update kuratering.grener x set runde = x.runde + 1 where x.id = g.id returning x.* into g;
  g := kuratering.sett_status(g, 'klar', p_aktor, 'til_kontroll', null,
    jsonb_build_object('runde', g.runde)
      || case when uten_endringer then jsonb_build_object('uten_endringer', true) else '{}'::jsonb end);
  return kuratering.sammendrag(g);
end;
$function$;

CREATE OR REPLACE FUNCTION kuratering.h_trekk_fra_kontroll(p_aktor kuratering.aktor, p_data jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
  g kuratering.grener := kuratering.gren_fra(p_data);
begin
  perform kuratering.krev_kurator(p_aktor, g);
  perform kuratering.krev_status(g, array['klar'], 'trekkes fra kontroll');
  update kuratering.grener x set runde = x.runde - 1 where x.id = g.id returning x.* into g;
  g := kuratering.sett_status(g, kuratering.arbeidsstatus(g), p_aktor, 'trukket_fra_kontroll');
  return kuratering.sammendrag(g);
end;
$function$;

CREATE OR REPLACE FUNCTION kuratering.h_vurder(p_aktor kuratering.aktor, p_data jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
  g kuratering.grener := kuratering.gren_fra(p_data);
  r kuratering.grenrevisjoner;
  v kuratering.vurderinger;
  beslutning text := p_data ->> 'beslutning';
  begrunnelse text := btrim(coalesce(p_data ->> 'begrunnelse', ''));
  hindret text[];
begin
  perform kuratering.krev_rolle(p_aktor, 'kontrollor');
  if p_aktor.agent is not null and p_aktor.agent = g.kurator then
    raise exception 'En agent kan ikke vurdere sin egen kuratering.' using errcode = '42501';
  end if;
  if (p_data ->> 'revisjon')::integer is distinct from g.revisjon then
    raise exception 'Grenen er på revisjon %, ikke %. Vurder den siste.', g.revisjon, p_data ->> 'revisjon' using errcode = 'PT409';
  end if;
  if coalesce(p_data ->> 'runde', '') !~ '^[0-9]{1,9}$' then
    raise exception 'Kontrollrunden mangler: send runde fra les eller status.' using errcode = '22023';
  end if;
  if (p_data ->> 'runde')::integer is distinct from g.runde then
    raise exception 'Grenen er i kontrollrunde %, ikke %. Les grenen på nytt før du vurderer.', g.runde, p_data ->> 'runde' using errcode = 'PT409';
  end if;

  -- Statusen er satt av den siste vurderingen så lenge grenen er godkjent
  -- eller venter på rettinger.
  if g.status in ('godkjent', 'tilbakemelding') then
    select x.* into v from kuratering.vurderinger x where x.gren = g.id order by x.id desc limit 1;
    if v.revisjon = g.revisjon and v.beslutning = beslutning and v.begrunnelse = begrunnelse
      and kuratering.av_samme(v.agent, v.profil, p_aktor)
    then
      return kuratering.sammendrag(g) || jsonb_build_object('alt_lagret', true);
    end if;
    if v.revisjon = g.revisjon then
      raise exception 'Revisjon % er alt vurdert i kontrollrunde % («%» av %). Les grenen før du gjør noe mer.',
        g.revisjon, g.runde, v.beslutning, coalesce(v.profil_navn, 'en annen') using errcode = 'PT409';
    end if;
  end if;

  perform kuratering.krev_status(g, array['klar'], 'vurderes');
  if beslutning is null or beslutning not in ('godkjent', 'endringer') then
    raise exception 'Beslutningen må være godkjent eller endringer.' using errcode = '22023';
  end if;
  -- Også en godkjenning sier hva som er kontrollert, så kontrollen kan spores.
  if char_length(begrunnelse) not between 1 and 4000 then
    raise exception 'Vurderingen må ha en begrunnelse (1 til 4000 tegn): hva som er kontrollert, eller hva som må endres.' using errcode = '22023';
  end if;
  r := kuratering.revisjonen(g.id, g.revisjon);
  if beslutning = 'godkjent' then
    hindret := array(
      select h from unnest(kuratering.hindringer(g)) h
      where h <> 'Revisjon ' || g.revisjon || ' er ikke faglig godkjent.'
    );
    if cardinality(hindret) > 0 then
      raise exception 'Revisjonen kan ikke godkjennes: %', array_to_string(hindret, ' ') using errcode = '22023';
    end if;
  end if;

  insert into kuratering.vurderinger (gren, infoside, revisjon, fingeravtrykk, beslutning, begrunnelse, agent, profil, profil_navn)
  values (g.id, g.infoside, g.revisjon, r.fingeravtrykk, beslutning, begrunnelse,
    p_aktor.agent, case when p_aktor.agent is null then (p_aktor.profil).id end, kuratering.aktornavn(p_aktor));
  g := kuratering.sett_status(g, case beslutning when 'godkjent' then 'godkjent' else 'tilbakemelding' end,
    p_aktor, 'vurdert', null, jsonb_build_object('beslutning', beslutning));
  return kuratering.sammendrag(g);
end;
$function$;

CREATE OR REPLACE FUNCTION kuratering.handlinger(p_admin boolean)
 RETURNS text[]
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  select coalesce(array_agg(h.handling order by h.handling), '{}')
  from kuratering.handlingsliste h
  where case when p_admin then h.admin else h.agent end
$function$;

CREATE OR REPLACE FUNCTION kuratering.hindringer(p_gren kuratering.grener)
 RETURNS text[]
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
declare
  r kuratering.grenrevisjoner := kuratering.revisjonen(p_gren.id, p_gren.revisjon);
  v kuratering.vurderinger;
  ut text[] := '{}';
begin
  if r.revisjon is null then
    return array['Grenen har ingen endringer.'];
  end if;
  if not coalesce((r.teknisk ->> 'ok')::boolean, false) then
    ut := ut || ('Prøvepubliseringen feilet: ' || coalesce(r.teknisk ->> 'feil', 'ukjent feil'));
  end if;
  if p_gren.kurator is not null and not coalesce((r.teknisk ->> 'rapport_ok')::boolean, false) then
    ut := ut || ('Rapporten stemmer ikke med endringene: ' || coalesce(r.teknisk ->> 'rapportfeil', 'rapporten mangler'));
  end if;
  if (kuratering.siste_versjon(p_gren.infoside)).id is distinct from p_gren.grunnversjon then
    ut := ut || kuratering.konflikthindring();
  end if;
  if p_gren.kurator is not null then
    select x.* into v from kuratering.vurderinger x
    where x.gren = p_gren.id and x.revisjon = p_gren.revisjon
    order by x.id desc limit 1;
    if v.id is null or v.beslutning <> 'godkjent' or v.fingeravtrykk <> r.fingeravtrykk then
      ut := ut || ('Revisjon ' || p_gren.revisjon || ' er ikke faglig godkjent.');
    end if;
  end if;
  return ut || kuratering.sperrer(p_gren);
end;
$function$;

CREATE OR REPLACE FUNCTION kuratering.konflikthindring()
 RETURNS text
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$
  select 'Fagsiden er publisert på nytt etter grunnversjonen; grenen må oppdateres.'::text
$function$;

CREATE OR REPLACE FUNCTION kuratering.kontrollpunkter()
 RETURNS text[]
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$
  select array[
    'identitet',
    'viktige_data',
    'viktige_data/referanseomrade',
    'viktige_data/toksisk_omrade',
    'viktige_data/alvorlig_intoksikasjon',
    'viktige_data/halveringstid',
    'viktige_data/steady_state',
    'farmakodynamikk',
    'virkninger',
    'virkninger/Fenomenologi',
    'bivirkninger',
    'toksisitet_forgiftning',
    'toksisitet_forgiftning/Toksisk dose og eksponering',
    'toksisitet_forgiftning/Toksiske konsentrasjoner',
    'toksisitet_forgiftning/Klinisk forgiftningsbilde',
    'toksisitet_forgiftning/Alvorlige komplikasjoner',
    'toksisitet_forgiftning/Toksikokinetiske særtrekk',
    'toksisitet_forgiftning/Behandling ved forgiftning',
    'kjoreevne',
    'kjoreevne/Faste grenser',
    'kjoreevne/Førerkortvurdering',
    'indikasjon',
    'preparater',
    'dosering',
    'farmakokinetikk',
    'farmakogenetikk',
    'interaksjoner',
    'tdm',
    'laboratorieanalyser',
    'kjemiske_grunndata',
    'serumkonsentrasjoner',
    'graviditet_amming',
    'graviditet_amming/Graviditet',
    'graviditet_amming/Perinatal og neonatal påvirkning',
    'graviditet_amming/Amming',
    'graviditet_amming/Fertilitet og reproduksjon',
    'avhengighet_toleranse',
    'avhengighet_toleranse/fysiologisk_adaptasjon/Toleranseutvikling',
    'avhengighet_toleranse/fysiologisk_adaptasjon/Abstinens, seponeringssyndrom og rebound-effekter',
    'avhengighet_toleranse/laering_motivasjon/Addiksjon',
    'avhengighet_toleranse/laering_motivasjon/Lært mestringsavhengighet'
  ]
$function$;

CREATE OR REPLACE FUNCTION kuratering.krev_aktiv_traad(p_gren kuratering.grener)
 RETURNS void
 LANGUAGE plpgsql
 IMMUTABLE
 SET search_path TO ''
AS $function$
begin
  if not kuratering.er_aktiv(p_gren.status) then
    raise exception 'Grenen er avsluttet.' using errcode = '22023';
  end if;
end;
$function$;

CREATE OR REPLACE FUNCTION kuratering.krev_dokumenter(p_gren kuratering.grener, p_arter text[], p_hva text)
 RETURNS void
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
declare
  feil text[] := kuratering.dokumentfeil_i_grenen(p_gren, p_arter);
begin
  if cardinality(feil) > 0 then
    raise exception '% før dokumentene er fylt ut: %', p_hva, array_to_string(feil[1:10], ' ')
      || case when cardinality(feil) > 10 then format(' (og %s til)', cardinality(feil) - 10) else '' end
      using errcode = '22023';
  end if;
end;
$function$;

CREATE OR REPLACE FUNCTION kuratering.krev_kurator(p_aktor kuratering.aktor, p_gren kuratering.grener)
 RETURNS void
 LANGUAGE plpgsql
 IMMUTABLE
 SET search_path TO ''
AS $function$
begin
  if p_aktor.agent is null or p_aktor.agent is distinct from p_gren.kurator then
    raise exception 'Bare kuratoren av grenen kan gjøre dette.' using errcode = '42501';
  end if;
end;
$function$;

CREATE OR REPLACE FUNCTION kuratering.krev_leser(p_aktor kuratering.aktor, p_gren kuratering.grener)
 RETURNS void
 LANGUAGE plpgsql
 IMMUTABLE
 SET search_path TO ''
AS $function$
begin
  if not p_aktor.admin and not ('kontrollor' = any (p_aktor.roller)) then
    perform kuratering.krev_kurator(p_aktor, p_gren);
  end if;
end;
$function$;

CREATE OR REPLACE FUNCTION kuratering.krev_ny_lenke(p_n integer, p_id uuid, p_innhold jsonb, p_tilstand jsonb)
 RETURNS void
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
declare
  treff uuid;
begin
  if coalesce(btrim(p_innhold ->> 'lenke'), '') = '' then
    raise exception 'Endring %: en ny referanse må ha en lenke.', p_n using errcode = '22023';
  end if;
  select r.objekt_id into treff
  from public.referanser r
  where r.lenke = p_innhold ->> 'lenke' and not r.arkivert
  limit 1;
  if treff is not null then
    raise exception 'Endring %: lenken står alt på referansen %. Bruk den.', p_n, treff using errcode = '22023';
  end if;
  if exists (
    select 1 from jsonb_each(p_tilstand -> 'objekter') o
    where o.key <> p_id::text and o.value ->> 'type' = 'referanse' and o.value -> 'innhold' ->> 'lenke' = p_innhold ->> 'lenke'
  ) then
    raise exception 'Endring %: grenen har alt en ny referanse med lenken.', p_n using errcode = '22023';
  end if;
end;
$function$;

CREATE OR REPLACE FUNCTION kuratering.krev_rolle(p_aktor kuratering.aktor, p_rolle text)
 RETURNS void
 LANGUAGE plpgsql
 IMMUTABLE
 SET search_path TO ''
AS $function$
begin
  if not p_aktor.admin and not (p_rolle = any (p_aktor.roller)) then
    raise exception 'Agenten har ikke rollen %.', p_rolle using errcode = '42501';
  end if;
end;
$function$;

CREATE OR REPLACE FUNCTION kuratering.krev_status(p_gren kuratering.grener, p_tillatt text[], p_hva text)
 RETURNS void
 LANGUAGE plpgsql
 IMMUTABLE
 SET search_path TO ''
AS $function$
begin
  if not (p_gren.status = any (p_tillatt)) then
    raise exception 'Grenen er «%», så den kan ikke %.', p_gren.status, p_hva using errcode = '22023';
  end if;
end;
$function$;

CREATE OR REPLACE FUNCTION kuratering.kuratorjobber_i(p_evidensjournal jsonb)
 RETURNS text[]
 LANGUAGE plpgsql
 IMMUTABLE
 SET search_path TO ''
AS $function$
begin
  return (
    select coalesce(array_agg(distinct x.navn), '{}')
    from (
      select substring(btrim(j.v) from '^kuratorjobb/[A-Za-z0-9._/-]{1,100}') navn
      from jsonb_array_elements_text(
        case when jsonb_typeof(p_evidensjournal -> 'kuratorjobber') = 'array' then p_evidensjournal -> 'kuratorjobber' else '[]'::jsonb end
      ) j(v)
    ) x
    where x.navn is not null
  );
end;
$function$;

CREATE OR REPLACE FUNCTION kuratering.les_anker(p_gren kuratering.grener, p_anker jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
declare
  grunnlag public.sideversjoner;
  objekt uuid;
  tekst text;
begin
  if p_anker is null or p_anker = 'null'::jsonb then
    return null;
  end if;
  if jsonb_typeof(p_anker) <> 'object' then
    raise exception 'Ankeret må være et objekt.' using errcode = '22023';
  end if;
  if exists (select 1 from jsonb_object_keys(p_anker) k where k not in ('objekt', 'felt', 'seksjon', 'referanse', 'kilde', 'dokument')) then
    raise exception 'Ankeret kan ha objekt, felt, seksjon, referanse, kilde og dokument.' using errcode = '22023';
  end if;
  foreach tekst in array array['felt', 'seksjon', 'kilde'] loop
    if p_anker ? tekst and char_length(coalesce(p_anker ->> tekst, '')) not between 1 and 200 then
      raise exception 'Ankeret: % må være en tekst på 1 til 200 tegn.', tekst using errcode = '22023';
    end if;
  end loop;
  if p_anker ? 'dokument' and not (p_anker ->> 'dokument' in ('kildeplan', 'evidensjournal', 'dekningsmatrise', 'blindprotokoll', 'selvtest', 'notat')) then
    raise exception 'Ankeret: ukjent dokument «%».', p_anker ->> 'dokument' using errcode = '22023';
  end if;

  if p_anker ? 'felt' and not p_anker ? 'objekt' then
    raise exception 'Ankeret: et felt må høre til et objekt (siden eller et kort).' using errcode = '22023';
  end if;
  if p_anker ? 'seksjon' and not (btrim(p_anker ->> 'seksjon') = any (kuratering.seksjoner())) then
    raise exception 'Ankeret: ukjent seksjon «%».', p_anker ->> 'seksjon' using errcode = '22023';
  end if;

  select v.* into strict grunnlag from public.sideversjoner v where v.id = p_gren.grunnversjon;
  if p_anker ? 'kilde'
    and not exists (select 1 from jsonb_array_elements(coalesce(grunnlag.manifest -> 'bivirkninger', '[]')) b where b ->> 'nokkel' = btrim(p_anker ->> 'kilde'))
    and not exists (
      select 1 from jsonb_array_elements(coalesce(kuratering.tilstand(p_gren) -> 'bivirkninger' -> 'importer', '[]')) i
      where i -> 'kilde' ->> 'nokkel' = btrim(p_anker ->> 'kilde')
    )
  then
    raise exception 'Ankeret: preparatomtalen «%» står ikke på fagsiden eller i grenen.', p_anker ->> 'kilde' using errcode = '22023';
  end if;
  if p_anker ? 'objekt' then
    objekt := (p_anker ->> 'objekt')::uuid;
    if not (kuratering.tilstand(p_gren) -> 'objekter' ? objekt::text) and kuratering.revisjon_i_versjon(grunnlag, objekt) is null then
      raise exception 'Ankeret: objektet % hører ikke til fagsiden eller grenen.', objekt using errcode = '22023';
    end if;
  end if;
  if p_anker ? 'referanse' then
    objekt := (p_anker ->> 'referanse')::uuid;
    if not (kuratering.tilstand(p_gren) -> 'objekter' ? objekt::text)
      and not exists (select 1 from jsonb_array_elements(grunnlag.manifest -> 'referanser') r where (r ->> 'id')::uuid = objekt)
    then
      raise exception 'Ankeret: referansen % står ikke på fagsiden eller i grenen.', objekt using errcode = '22023';
    end if;
  end if;
  return kuratering.anker_form(p_anker);
end;
$function$;

CREATE OR REPLACE FUNCTION kuratering.manglende_dokumenter(p_gren kuratering.grener)
 RETURNS text[]
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  select coalesce(array_agg(a order by a), '{}')
  from unnest(kuratering.pakrevde_dokumenter(p_gren.art)) a
  where cardinality(kuratering.dokumentfeil_i_grenen(p_gren, array[a])) > 0
$function$;

CREATE OR REPLACE FUNCTION kuratering.med_klient_id(p_gren kuratering.grener, p_aktor kuratering.aktor, p_klient text)
 RETURNS kuratering.kommentarer
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
  k kuratering.kommentarer;
begin
  if p_klient !~ '^[A-Za-z0-9._:-]{8,100}$' then
    raise exception 'klient_id må ha 8 til 100 tegn: bokstavene a–z og A–Z, sifre og . _ : -' using errcode = '22023';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('kommentar:' || p_gren.id::text || ':' || p_klient, 0));
  select x.* into k
  from kuratering.kommentarer x
  where x.gren = p_gren.id and x.klient_id = p_klient
    and coalesce(x.agent, x.profil) = coalesce(p_aktor.agent, (p_aktor.profil).id);
  return k;
end;
$function$;

CREATE OR REPLACE FUNCTION kuratering.ny_hendelse(p_gren kuratering.grener, p_hendelse text, p_aktor kuratering.aktor, p_fra text DEFAULT NULL::text, p_til text DEFAULT NULL::text, p_data jsonb DEFAULT '{}'::jsonb)
 RETURNS void
 LANGUAGE sql
 SET search_path TO ''
AS $function$
  insert into kuratering.hendelser (gren, infoside, hendelse, fra, til, revisjon, agent, profil, profil_navn, data)
  values (
    p_gren.id, p_gren.infoside, p_hendelse, p_fra, p_til, p_gren.revisjon,
    p_aktor.agent, case when p_aktor.agent is null then (p_aktor.profil).id end,
    kuratering.aktornavn(p_aktor), coalesce(p_data, '{}')
  )
$function$;

CREATE OR REPLACE FUNCTION kuratering.ny_kommentar(p_gren kuratering.grener, p_aktor kuratering.aktor, p_traad uuid, p_handling text, p_art text, p_anker jsonb, p_tekst text)
 RETURNS uuid
 LANGUAGE sql
 SET search_path TO ''
AS $function$
  select kuratering.ny_kommentar(p_gren, p_aktor, p_traad, p_handling, p_art, p_anker, p_tekst, null)
$function$;

CREATE OR REPLACE FUNCTION kuratering.ny_kommentar(p_gren kuratering.grener, p_aktor kuratering.aktor, p_traad uuid, p_handling text, p_art text, p_anker jsonb, p_tekst text, p_klient_id text)
 RETURNS uuid
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
  ny uuid := gen_random_uuid();
begin
  if char_length(btrim(coalesce(p_tekst, ''))) not between 1 and 10000 then
    raise exception 'Kommentaren må ha en tekst på 1 til 10 000 tegn.' using errcode = '22023';
  end if;
  insert into kuratering.kommentarer (id, gren, infoside, traad, revisjon, handling, art, anker, tekst, agent, profil, profil_navn, klient_id)
  values (
    ny, p_gren.id, p_gren.infoside, coalesce(p_traad, ny), p_gren.revisjon, p_handling, p_art, p_anker, btrim(p_tekst),
    p_aktor.agent, case when p_aktor.agent is null then (p_aktor.profil).id end, kuratering.aktornavn(p_aktor), p_klient_id
  );
  perform kuratering.ny_hendelse(p_gren, 'kommentar', p_aktor, null, null, jsonb_strip_nulls(jsonb_build_object(
    'traad', coalesce(p_traad, ny), 'handling', p_handling, 'art', p_art)));
  update kuratering.grener x set oppdatert_kl = now() where x.id = p_gren.id;
  return ny;
end;
$function$;

CREATE OR REPLACE FUNCTION kuratering.ny_revisjon(p_gren kuratering.grener, p_tilstand jsonb, p_grunnversjon bigint, p_aktor kuratering.aktor, p_melding text)
 RETURNS kuratering.grener
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
  g kuratering.grener;
  provd jsonb;
begin
  update kuratering.grener x
  set revisjon = x.revisjon + 1, grunnversjon = p_grunnversjon, oppdatert_kl = now()
  where x.id = p_gren.id
  returning x.* into g;

  provd := kuratering.prov(g, p_tilstand);
  insert into kuratering.grenrevisjoner (
    gren, infoside, revisjon, innhold, grunnversjon, fingeravtrykk, melding,
    agent, profil, profil_navn, teknisk, forhandsvisning
  )
  values (
    g.id, g.infoside, g.revisjon, p_tilstand, p_grunnversjon, kuratering.fingeravtrykk(p_tilstand, p_grunnversjon),
    nullif(btrim(p_melding), ''),
    p_aktor.agent, case when p_aktor.agent is null then (p_aktor.profil).id end, kuratering.aktornavn(p_aktor),
    provd -> 'teknisk', provd -> 'forhandsvisning'
  );
  return g;
end;
$function$;

CREATE OR REPLACE FUNCTION kuratering.oppbygning(p_versjon sideversjoner)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  select jsonb_build_object(
    'infoside', (
      select jsonb_build_object('id', r.objekt_id, 'navn', r.innhold ->> 'navn', 'slug', r.innhold ->> 'slug')
      from public.objektrevisjoner r
      where r.objekt_id = (p_versjon.manifest -> 'infoside' ->> 'id')::uuid
        and r.revisjon = (p_versjon.manifest -> 'infoside' ->> 'revisjon')::integer
    ),
    'elementer', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', r.objekt_id, 'panel', r.innhold ->> 'panel', 'posisjon', (r.innhold ->> 'posisjon')::integer,
        'elementtype', r.innhold ->> 'elementtype')
        order by r.innhold ->> 'panel', (r.innhold ->> 'posisjon')::integer, r.objekt_id)
      from jsonb_array_elements(p_versjon.manifest -> 'elementer') e
      join public.objektrevisjoner r on r.objekt_id = (e ->> 'id')::uuid and r.revisjon = (e ->> 'revisjon')::integer
    ), '[]'::jsonb)
  )
$function$;

CREATE OR REPLACE FUNCTION kuratering.pakrevde_dokumenter(p_art text)
 RETURNS text[]
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$
  select case p_art
    when 'de_novo' then array['blindprotokoll', 'dekningsmatrise', 'evidensjournal', 'selvtest']
    when 'kuratering' then array['dekningsmatrise', 'evidensjournal', 'selvtest']
    else '{}'::text[]
  end
$function$;

CREATE OR REPLACE FUNCTION kuratering.prov(p_gren kuratering.grener, p_tilstand jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
  resultat jsonb;
  visning jsonb;
  ok boolean := false;
  feil text;
  kode text;
  detalj text;
begin
  begin
    resultat := kuratering.utfor(p_gren, p_tilstand, kuratering.forfatter(p_gren), true);
    set constraints all immediate;
    visning := jsonb_build_object(
      'stoff', public.les_stoff(p_gren.stoff, 'publisert'),
      'bivirkninger', public.les_bivirkninger(p_gren.stoff));
    raise exception 'prøvepublisering' using errcode = 'KU000';
  exception
    when sqlstate 'KU000' then
      ok := true;
    when others then
      get stacked diagnostics feil = message_text, kode = returned_sqlstate, detalj = pg_exception_detail;
  end;

  return jsonb_build_object(
    'teknisk', jsonb_strip_nulls(jsonb_build_object(
      'ok', ok,
      'feil', feil,
      'kode', kode,
      'detalj', nullif(detalj, ''),
      'aarsak', kuratering.feildetalj(detalj) ->> 'aarsak',
      'objekter', kuratering.feildetalj(detalj) -> 'objekter',
      'seksjoner', resultat -> 'seksjoner',
      'rapport_ok', coalesce((resultat ->> 'rapport_ok')::boolean, false),
      'rapportfeil', resultat ->> 'rapportfeil',
      'kontrollert_kl', now()
    )),
    'forhandsvisning', visning
  );
end;
$function$;

CREATE OR REPLACE FUNCTION kuratering.publiser(p_gren kuratering.grener, p_aktor kuratering.aktor)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
  g kuratering.grener := p_gren;
  hindret text[];
  resultat jsonb;
  feil text;
  kode text;
  detaljtekst text;
  detalj jsonb;
  versjon public.sideversjoner;
begin
  -- En gjenoppretting tar tilbake noe som alt har vært publisert, og
  -- publiseres av en administrator uten en ny faglig vurdering.
  if g.status <> 'godkjent' and not (g.art = 'gjenoppretting' and g.status = 'arbeid' and p_aktor.admin) then
    raise exception 'Bare en godkjent gren kan publiseres; denne er «%».', g.status using errcode = '22023';
  end if;
  -- En konflikt med hovedversjonen oppdages også under publiseringen, og
  -- blokkerer da grenen med grunnen.
  hindret := array_remove(kuratering.hindringer(g), kuratering.konflikthindring());
  if cardinality(hindret) > 0 then
    raise exception 'Grenen kan ikke publiseres: %', array_to_string(hindret, ' ') using errcode = '22023';
  end if;

  begin
    resultat := kuratering.utfor(g, kuratering.tilstand(g), p_aktor.profil, false);
    set constraints all immediate;
  exception when others then
    get stacked diagnostics feil = message_text, kode = returned_sqlstate, detaljtekst = pg_exception_detail;
    detalj := kuratering.feildetalj(detaljtekst);
    -- Et utkast fra vanlig redigering i veien sier ingenting om grenen: den
    -- står som godkjent og kan publiseres når utkastet er publisert eller
    -- tilbakestilt i appen. Blir utkastet publisert, er siden publisert på
    -- nytt, og neste forsøk stopper på det (under). Hendelsen føres én gang,
    -- ikke for hvert nye forsøk.
    if detalj ->> 'aarsak' = kuratering.aarsak_utkast_i_veien() then
      if not coalesce((
        select h.hendelse = 'publisering_feilet' and h.data ->> 'aarsak' = detalj ->> 'aarsak'
        from kuratering.hendelser h where h.gren = g.id order by h.id desc limit 1
      ), false) then
        perform kuratering.ny_hendelse(g, 'publisering_feilet', p_aktor, g.status, g.status,
          jsonb_build_object('kode', kode, 'aarsak', detalj ->> 'aarsak', 'objekter', detalj -> 'objekter', 'grunn', feil));
      end if;
      return jsonb_build_object(
        'ok', false, 'status', g.status, 'feil', feil, 'kode', kode,
        'aarsak', detalj ->> 'aarsak', 'objekter', detalj -> 'objekter');
    end if;
    g := kuratering.sett_status(g, 'blokkert', p_aktor, 'publisering_feilet',
      case when kode = 'PT409' then 'Konflikt: ' else 'Teknisk feil: ' end || feil,
      jsonb_strip_nulls(jsonb_build_object('kode', kode, 'aarsak', detalj ->> 'aarsak', 'objekter', detalj -> 'objekter')));
    return jsonb_strip_nulls(jsonb_build_object(
      'ok', false, 'status', g.status, 'feil', feil, 'kode', kode,
      'aarsak', detalj ->> 'aarsak', 'objekter', detalj -> 'objekter'));
  end;

  versjon := kuratering.siste_versjon(g.infoside);
  update kuratering.grener x
  set status = 'publisert', status_grunn = null, publisert_kl = now(), publisert_versjon = versjon.id,
      endring_id = (resultat ->> 'endring')::uuid, oppdatert_kl = now(), aktivitet = null
  where x.id = g.id;
  perform kuratering.ny_hendelse(g, 'publisert', p_aktor, g.status, 'publisert',
    jsonb_build_object('versjon', versjon.nr, 'endring', resultat ->> 'endring'));
  return jsonb_build_object('ok', true, 'status', 'publisert', 'versjon', versjon.nr);
end;
$function$;

CREATE OR REPLACE FUNCTION kuratering.revisjon_beholdes(p_gren uuid, p_siste integer, p_revisjon integer)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
begin
  return p_revisjon = p_siste
    or exists (select 1 from kuratering.vurderinger v where v.gren = p_gren and v.revisjon = p_revisjon)
    or exists (
      select 1 from kuratering.hendelser h
      where h.gren = p_gren and h.hendelse = 'til_kontroll' and h.revisjon = p_revisjon
    );
end;
$function$;

CREATE OR REPLACE FUNCTION kuratering.revisjon_i_versjon(p_versjon sideversjoner, p_objekt uuid)
 RETURNS integer
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$
  select case
    when (p_versjon.manifest -> 'infoside' ->> 'id')::uuid = p_objekt then (p_versjon.manifest -> 'infoside' ->> 'revisjon')::integer
    else (
      select (e ->> 'revisjon')::integer
      from jsonb_array_elements(p_versjon.manifest -> 'elementer') e
      where (e ->> 'id')::uuid = p_objekt
    )
  end
$function$;

CREATE OR REPLACE FUNCTION kuratering.revisjonen(p_gren uuid, p_revisjon integer)
 RETURNS kuratering.grenrevisjoner
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  select r.* from kuratering.grenrevisjoner r where r.gren = p_gren and r.revisjon = p_revisjon
$function$;

CREATE OR REPLACE FUNCTION kuratering.revisjonskilde(p_formaal text, p_revisjon integer)
 RETURNS text
 LANGUAGE plpgsql
 IMMUTABLE
 SET search_path TO ''
AS $function$
declare
  -- Det objektrevisjoner_kilde tillater.
  grense constant integer := 300;
  hode constant text := 'Kurateringsgren: ';
  hale constant text := ' (grenrevisjon ' || p_revisjon || ')';
  plass constant integer := grense - char_length(hode) - char_length(hale);
  kortet text;
begin
  if char_length(p_formaal) <= plass then
    return hode || p_formaal || hale;
  end if;
  -- Ett tegn går til «…». Står kuttet midt i et ord, tas det påbegynte ordet
  -- bort (høyst 40 tegn; et lengre «ord» kuttes der det står).
  kortet := left(p_formaal, plass - 1);
  if substr(p_formaal, plass, 1) !~ '\s' then
    kortet := regexp_replace(kortet, '\s+\S{0,40}$', '');
  end if;
  return hode || rtrim(kortet) || '…' || hale;
end;
$function$;

CREATE OR REPLACE FUNCTION kuratering.rydd_arbeidshistorikk(p_grener integer DEFAULT 25)
 RETURNS integer
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
  g record;
  dato constant text := to_char(now() at time zone 'utc', 'YYYY-MM-DD');
  antall integer := 0;
begin
  perform set_config('kuratering.rydder_arbeidshistorikk', 'ja', true);
  for g in
    select v.id, v.revisjon, v.publisert
    from kuratering.arbeidshistorikk_venter v
    order by v.avsluttet_kl, v.id
    limit least(greatest(coalesce(p_grener, 25), 1), 100)
  loop
    update kuratering.grenrevisjoner r
    set innhold = null,
        forhandsvisning = null,
        teknisk = r.teknisk
          || jsonb_build_object('tilstand_fjernet', dato)
          || case when r.forhandsvisning is null then '{}'::jsonb else jsonb_build_object('forhandsvisning_fjernet', dato) end
    where r.gren = g.id
      and r.innhold is not null
      and not kuratering.revisjon_beholdes(g.id, g.revisjon, r.revisjon);

    if g.publisert then
      update kuratering.grenrevisjoner r
      set forhandsvisning = null,
          teknisk = r.teknisk || jsonb_build_object('forhandsvisning_fjernet', dato)
      where r.gren = g.id and r.forhandsvisning is not null;
    end if;

    update kuratering.dokumenter d
    set innhold = null, fjernet_kl = now()
    where d.gren = g.id
      and d.innhold is not null
      and exists (
        select 1 from kuratering.dokumenter n
        where n.gren = d.gren and n.art = d.art and n.versjon > d.versjon
      );

    update kuratering.grener x set ryddet_kl = now() where x.id = g.id and x.ryddet_kl is null;
    antall := antall + 1;
  end loop;
  perform set_config('kuratering.rydder_arbeidshistorikk', '', true);
  return antall;
end;
$function$;

CREATE OR REPLACE FUNCTION kuratering.sammendrag(p_gren kuratering.grener)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  select jsonb_strip_nulls(jsonb_build_object(
    'id', p_gren.id,
    'stoff', p_gren.stoff,
    'navn', (select s.navn from public.infosider s where s.objekt_id = p_gren.infoside and s.tilstand = 'publisert'),
    'art', p_gren.art,
    'formaal', p_gren.formaal,
    'status', p_gren.status,
    'status_grunn', p_gren.status_grunn,
    'status_kl', (select max(h.kl) from kuratering.hendelser h where h.gren = p_gren.id and h.til = p_gren.status),
    'runde', p_gren.runde,
    'revisjon', p_gren.revisjon,
    'blindfase', p_gren.blindfase,
    'kurator', (select e.navn from kuratering.agenter a join public.endringsagenter e on e.nokkel = a.agent where a.id = p_gren.kurator),
    'opprettet_av', p_gren.opprettet_av_navn,
    'grunnversjon', (select v.nr from public.sideversjoner v where v.id = p_gren.grunnversjon),
    'konflikt', kuratering.er_aktiv(p_gren.status) and (kuratering.siste_versjon(p_gren.infoside)).id is distinct from p_gren.grunnversjon,
    'teknisk_ok', (select (r.teknisk ->> 'ok')::boolean and coalesce((r.teknisk ->> 'rapport_ok')::boolean, p_gren.kurator is null)
      from kuratering.grenrevisjoner r where r.gren = p_gren.id and r.revisjon = p_gren.revisjon),
    'apne_sperrer', case when kuratering.er_aktiv(p_gren.status) then t.apne_sperrer end,
    'venter_pa_kurator', case when kuratering.er_aktiv(p_gren.status) then t.venter_pa_kurator end,
    'aktivitet', p_gren.aktivitet,
    'opprettet_kl', p_gren.opprettet_kl,
    'oppdatert_kl', p_gren.oppdatert_kl,
    'publisert_kl', p_gren.publisert_kl,
    'publisert_versjon', (select v.nr from public.sideversjoner v where v.id = p_gren.publisert_versjon)
  ))
  -- Trådene telles bare i grener som fortsatt kan endres.
  from (
    select
      count(*) filter (where x ->> 'status' = 'apen' and x ->> 'art' = 'sperrende') as apne_sperrer,
      count(*) filter (where (x ->> 'venter_pa_kurator')::boolean) as venter_pa_kurator
    from jsonb_array_elements(kuratering.traader(p_gren)) x
    where kuratering.er_aktiv(p_gren.status)
  ) t
$function$;

CREATE OR REPLACE FUNCTION kuratering.seksjoner()
 RETURNS text[]
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$
  select array[
    'identitet', 'viktige_data', 'farmakodynamikk', 'virkninger', 'bivirkninger', 'toksisitet_forgiftning', 'kjoreevne',
    'indikasjon', 'preparater', 'dosering', 'farmakokinetikk', 'farmakogenetikk', 'interaksjoner', 'tdm',
    'laboratorieanalyser', 'kjemiske_grunndata', 'serumkonsentrasjoner', 'graviditet_amming', 'avhengighet_toleranse'
  ]
$function$;

CREATE OR REPLACE FUNCTION kuratering.selvtest_utsatte_feil(p_selvtest jsonb, p_matrise jsonb)
 RETURNS text[]
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$
  with utsatte as (
    select distinct o ->> 'nokkel' as nokkel
    from jsonb_array_elements(case when jsonb_typeof(p_matrise -> 'omrader') = 'array' then p_matrise -> 'omrader' else '[]'::jsonb end) o
    where o ->> 'status' = 'utsatt_sikkerhetsfilter' and kuratering.er_tekst(o -> 'nokkel')
  ),
  bevis as (
    select coalesce((
      select string_agg(p ->> 'bevis', ' ')
      from jsonb_array_elements(case when jsonb_typeof(p_selvtest -> 'porter') = 'array' then p_selvtest -> 'porter' else '[]'::jsonb end) p
      where p ->> 'port' = 'dekning'
    ), '') as tekst
  )
  select coalesce(array_agg(
    format('selvtest: beviset for porten dekning må nevne %s, som sikkerhetsfilteret stoppet og ikke er kontrollert.', u.nokkel)
    order by u.nokkel
  ), '{}')
  from utsatte u, bevis b
  where b.tekst !~ ('(^|[^[:alnum:]_/])' || regexp_replace(u.nokkel, '([.^$*+?()\[\]{}|\\])', '\\\1', 'g') || '($|[^[:alnum:]_/])')
$function$;

CREATE OR REPLACE FUNCTION kuratering.selvtestfeil(p_liste jsonb, p_felt text, p_punkter text[], p_kan_vaere_ikke_relevant text[] DEFAULT '{}'::text[])
 RETURNS text[]
 LANGUAGE plpgsql
 IMMUTABLE
 SET search_path TO ''
AS $function$
declare
  feil text[] := '{}';
  hva text := case p_felt when 'krav' then 'kravet' else 'porten' end;
  liste text := case p_felt when 'krav' then 'krav' else 'porter' end;
  punkt text;
  n integer;
  x jsonb;
begin
  if not kuratering.er_liste(p_liste, array[p_felt, 'status', 'bevis']) then
    return array[format('selvtest: %s må være en liste der hver oppføring har %s, status og bevis, med %s.',
      liste, p_felt, array_to_string(p_punkter, ', '))];
  end if;
  foreach punkt in array p_punkter loop
    select count(*) into n from jsonb_array_elements(p_liste) e where e ->> p_felt = punkt;
    if n = 0 then
      feil := feil || format('selvtest: %s %s mangler.', hva, punkt);
    elsif n > 1 then
      feil := feil || format('selvtest: %s %s står %s ganger (skal stå én gang).', hva, punkt, n);
    end if;
  end loop;
  for x in select e from jsonb_array_elements(p_liste) e loop
    punkt := x ->> p_felt;
    if not (punkt = any (p_punkter)) then
      feil := feil || format('selvtest: %s er ikke et av punktene i %s (%s).', punkt, liste, array_to_string(p_punkter, ', '));
    elsif x ->> 'status' = 'ikke_relevant' and not (punkt = any (p_kan_vaere_ikke_relevant)) then
      feil := feil || format('selvtest: %s %s gjelder alltid og kan ikke være ikke_relevant.', hva, punkt);
    elsif x ->> 'status' not in ('bestatt', 'ikke_relevant') then
      feil := feil || format('selvtest: %s %s er ikke bestått (%s).', hva, punkt, x ->> 'status');
    end if;
  end loop;
  return feil;
end;
$function$;

CREATE OR REPLACE FUNCTION kuratering.selvtestkrav()
 RETURNS text[]
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$
  select array[
    'kildetroskap_preparatomtale',
    'bivirkninger_kildetro',
    'beskyttede_norske_data',
    'pastand_og_kilde',
    'ingenting_finnes_pa',
    'konflikter_synliggjort',
    'evidensstyrke',
    'automatiske_lag',
    'faste_kort',
    'kunnskapsgrense',
    'offentlig_repo'
  ]
$function$;

CREATE OR REPLACE FUNCTION kuratering.selvtestkrav_kan_vaere_ikke_relevant()
 RETURNS text[]
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$
  select array['kildetroskap_preparatomtale', 'bivirkninger_kildetro']
$function$;

CREATE OR REPLACE FUNCTION kuratering.selvtestporter()
 RETURNS text[]
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$
  select array['provepublisering', 'rapport', 'dekning', 'funksjonstest']
$function$;

CREATE OR REPLACE FUNCTION kuratering.sett_status(p_gren kuratering.grener, p_status text, p_aktor kuratering.aktor, p_hendelse text, p_grunn text DEFAULT NULL::text, p_data jsonb DEFAULT '{}'::jsonb)
 RETURNS kuratering.grener
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
  g kuratering.grener;
begin
  update kuratering.grener x
  set status = p_status, status_grunn = p_grunn, oppdatert_kl = now()
  where x.id = p_gren.id
  returning x.* into g;
  perform kuratering.ny_hendelse(g, p_hendelse, p_aktor, p_gren.status, p_status,
    coalesce(p_data, '{}') || case when p_grunn is null then '{}'::jsonb else jsonb_build_object('grunn', p_grunn) end);
  return g;
end;
$function$;

CREATE OR REPLACE FUNCTION kuratering.siste_versjon(p_side uuid)
 RETURNS sideversjoner
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  select v.* from public.sideversjoner v where v.infoside = p_side order by v.nr desc limit 1
$function$;

CREATE OR REPLACE FUNCTION kuratering.sperrer(p_gren kuratering.grener)
 RETURNS text[]
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  select coalesce(array_agg(
    'Sperrende kommentar er åpen: «' || left(t -> 'kommentarer' -> 0 ->> 'tekst', 80) || '»'
    order by t ->> 'id'), '{}')
  from jsonb_array_elements(kuratering.traader(p_gren)) t
  where t ->> 'art' = 'sperrende' and t ->> 'status' = 'apen'
$function$;

CREATE OR REPLACE FUNCTION kuratering.tilstand(p_gren kuratering.grener)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  select coalesce((kuratering.revisjonen(p_gren.id, p_gren.revisjon)).innhold, kuratering.tom_tilstand())
$function$;

CREATE OR REPLACE FUNCTION kuratering.tom_tilstand()
 RETURNS jsonb
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$
  select '{"objekter": {}, "bivirkninger": {"importer": [], "trekk": []}, "rapport": null}'::jsonb
$function$;

CREATE OR REPLACE FUNCTION kuratering.traaden(p_gren kuratering.grener, p_kommentar uuid)
 RETURNS kuratering.kommentarer
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
declare
  k kuratering.kommentarer;
begin
  select r.* into k
  from kuratering.kommentarer x
  join kuratering.kommentarer r on r.id = x.traad
  where x.id = p_kommentar and x.gren = p_gren.id;
  if k.id is null then
    raise exception 'Fant ikke kommentaren i grenen.' using errcode = 'PT404';
  end if;
  return k;
end;
$function$;

CREATE OR REPLACE FUNCTION kuratering.traader(p_gren kuratering.grener)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  select coalesce(jsonb_agg(t.j order by t.sperrende_apen desc, t.opprettet_kl), '[]'::jsonb)
  from (
    select
      r.opprettet_kl,
      r.art = 'sperrende' and s.status = 'apen' as sperrende_apen,
      jsonb_strip_nulls(jsonb_build_object(
        'id', r.id,
        'art', r.art,
        'anker', r.anker,
        'revisjon', r.revisjon,
        'status', s.status,
        'venter_pa_kurator', s.status = 'apen' and s.siste_fra_kurator is false,
        'apnet_av', r.profil_navn,
        'kommentarer', (
          select jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
            'id', k.id, 'handling', k.handling, 'tekst', k.tekst, 'revisjon', k.revisjon,
            'av', k.profil_navn, 'kurator', k.agent is not distinct from p_gren.kurator and k.agent is not null,
            'kl', k.opprettet_kl, 'klient_id', k.klient_id)) order by k.opprettet_kl, k.id)
          from kuratering.kommentarer k where k.traad = r.id
        )
      )) as j
    from kuratering.kommentarer r
    cross join lateral (
      select
        coalesce((
          select case x.handling when 'lukket' then 'lukket' else 'apen' end
          from kuratering.kommentarer x
          where x.traad = r.id and x.handling in ('lukket', 'gjenapnet')
          order by x.opprettet_kl desc, x.id desc limit 1
        ), 'apen') as status,
        (
          select x.agent is not distinct from p_gren.kurator and x.agent is not null
          from kuratering.kommentarer x
          where x.traad = r.id and x.handling in ('kommentar', 'gjenapnet')
          order by x.opprettet_kl desc, x.id desc limit 1
        ) as siste_fra_kurator
    ) s
    where r.gren = p_gren.id and r.id = r.traad
  ) t
$function$;

CREATE OR REPLACE FUNCTION kuratering.traadhandling_lagret(p_gren kuratering.grener, p_aktor kuratering.aktor, p_traad uuid, p_handling text, p_tekst text, p_klient text)
 RETURNS boolean
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
  k kuratering.kommentarer;
begin
  if p_klient is null then
    if p_aktor.agent is not null then
      raise exception 'klient_id mangler: velg en før det første forsøket, og bruk den samme om du prøver igjen.' using errcode = '22023';
    end if;
    return false;
  end if;
  k := kuratering.med_klient_id(p_gren, p_aktor, p_klient);
  if k.id is null then
    return false;
  end if;
  if k.traad is distinct from p_traad or k.handling is distinct from p_handling or k.tekst is distinct from p_tekst then
    raise exception 'klient_id % er alt brukt for noe annet i grenen. Velg en ny.', p_klient using errcode = 'PT409';
  end if;
  return true;
end;
$function$;

CREATE OR REPLACE FUNCTION kuratering.traadstatus(p_traad uuid)
 RETURNS text
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  select coalesce((
    select case x.handling when 'lukket' then 'lukket' else 'apen' end
    from kuratering.kommentarer x
    where x.traad = p_traad and x.handling in ('lukket', 'gjenapnet')
    order by x.opprettet_kl desc, x.id desc
    limit 1
  ), 'apen')
$function$;

CREATE OR REPLACE FUNCTION kuratering.utfor(p_gren kuratering.grener, p_tilstand jsonb, p_publiserer profiles, p_prov boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
  side uuid := p_gren.infoside;
  siste public.sideversjoner;
  forfatter public.profiles := kuratering.forfatter(p_gren);
  o record;
  t public.objekttilstander;
  utkast integer;
  publisert integer;
  status public.objektstatus;
  imp jsonb;
  endring uuid;
  ryddet jsonb;
  rapportfeil text;
  agentnokkel text;
  grentilstand jsonb := p_tilstand;
  delt uuid;
  treff uuid[];
  v_lenke text;
  i_veien jsonb := '[]';
begin
  perform pg_advisory_xact_lock(hashtextextended('sideversjon:' || side::text, 0));
  siste := kuratering.siste_versjon(side);
  if siste.id is distinct from p_gren.grunnversjon then
    raise exception 'Fagsiden er publisert på nytt etter at grenen ble laget. Grenen må oppdateres til den nye versjonen og kontrolleres på nytt.'
      using errcode = 'PT409', detail = jsonb_build_object('grunnversjon', p_gren.grunnversjon, 'gjeldende', siste.id)::text;
  end if;

  -- En ny referanse i grenen kan være publisert i mellomtiden av en annen gren
  -- som la inn den samme kilden; referansene deles mellom sidene. Da brukes den
  -- publiserte i stedet for å lage referansen på nytt. Med samme ID siterer
  -- kortene den alt. Med en annen ID byttes grenens ID med den publiserte i
  -- objektene grenen skriver: siteringene (panelreferanser, kortenes
  -- referanser og siteringsnodene i dataene) er ID-en som en hel JSON-tekst,
  -- og en UUID står ikke for noe annet. Den publiserte referansen står som den
  -- er; den kan ikke endres i en gren.
  --
  -- Lenken slås opp etter samme regel som intern.kuratering_referanse (som
  -- ikke kan brukes her, siden den lager referansen når den mangler): utkast og
  -- publiserte sammen, og bare en referanse som er arkivert i begge, er lagt
  -- bort. Den som brukes, må være publisert, og både utkastet og den publiserte
  -- må ha lenken og ikke være arkivert; ellers er referansen under redigering.
  -- Det, flere referanser med lenken, og en ID som er tatt av noe annet, er
  -- konflikter.
  --
  -- Oppslaget og opprettelsen låses per lenke på tvers av sidene (låsen på
  -- siden over gjelder bare én side), så to grener med den samme nye kilden
  -- ikke kan publiseres samtidig og begge lage den. Låsene tas i sortert
  -- rekkefølge, så to publiseringer ikke venter på hverandre.
  for v_lenke in
    select distinct lower(btrim(x.value -> 'innhold' ->> 'lenke'))
    from jsonb_each(p_tilstand -> 'objekter') x
    where x.value ->> 'type' = 'referanse' and (x.value ->> 'ny')::boolean
      and nullif(btrim(x.value -> 'innhold' ->> 'lenke'), '') is not null
    order by 1
  loop
    perform pg_advisory_xact_lock(hashtextextended('referanselenke:' || v_lenke, 0));
  end loop;

  for o in
    select (x.key)::uuid as id, x.value as v
    from jsonb_each(p_tilstand -> 'objekter') x
    where x.value ->> 'type' = 'referanse' and (x.value ->> 'ny')::boolean
  loop
    v_lenke := nullif(btrim(o.v -> 'innhold' ->> 'lenke'), '');
    select array_agg(distinct r.objekt_id) into treff
    from public.referanser r
    where btrim(r.lenke) = v_lenke
      and exists (select 1 from public.referanser x where x.objekt_id = r.objekt_id and not x.arkivert);
    delt := null;
    if cardinality(treff) > 1 then
      raise exception 'Lenken til den nye referansen % står alt på % referanser. Duplikatene må avklares før grenen kan publiseres.', o.id, cardinality(treff)
        using errcode = 'PT409';
    elsif cardinality(treff) = 1 then
      if not exists (select 1 from public.referanser r where r.objekt_id = treff[1] and r.tilstand = 'publisert')
        or exists (
          select 1 from public.referanser r
          where r.objekt_id = treff[1] and (r.arkivert or btrim(r.lenke) is distinct from v_lenke)
        )
      then
        raise exception 'Lenken til den nye referansen % står på en referanse som er under redigering (et upublisert utkast med en annen lenke eller en arkivering). Utkastet må avklares før grenen kan publiseres.', o.id
          using errcode = 'PT409';
      end if;
      delt := treff[1];
    end if;
    if exists (select 1 from public.redigerbare_objekter x where x.id = o.id) and delt is distinct from o.id then
      raise exception 'Den nye referansen % i grenen har en ID som alt er i bruk, men ikke av en publisert referanse med samme lenke. Grenen må oppdateres med en ny ID for referansen.', o.id
        using errcode = 'PT409';
    end if;
    if delt is not null then
      grentilstand := grentilstand #- array['objekter', o.id::text];
      if delt <> o.id then
        grentilstand := jsonb_set(grentilstand, '{objekter}', regexp_replace(
          (grentilstand -> 'objekter')::text, '"' || o.id::text || '"', '"' || delt::text || '"', 'gi'
        )::jsonb);
      end if;
    end if;
  end loop;

  for o in
    select (x.key)::uuid as id, x.value as v
    from jsonb_each(grentilstand -> 'objekter') x
    where not (x.value ->> 'ny')::boolean
  loop
    select s.revisjon, s.publisert_revisjon into utkast, publisert
    from public.objektstatus s where s.id = o.id;
    if publisert is distinct from kuratering.forventet_revisjon(siste, o.id, o.v) then
      raise exception 'Objektet % er publisert på nytt etter grunnversjonen.', o.id using errcode = 'PT409';
    end if;
    -- Et utkast med samme innhold som det publiserte (tilbakestilt i appen)
    -- er ikke arbeid noen kan miste, og står ikke i veien.
    if utkast is distinct from publisert and not coalesce((
      select u.innhold = p.innhold
      from public.objektrevisjoner u, public.objektrevisjoner p
      where u.objekt_id = o.id and u.revisjon = utkast and p.objekt_id = o.id and p.revisjon = publisert
    ), false) then
      i_veien := i_veien || jsonb_build_object('id', o.id, 'type', o.v ->> 'type');
    end if;
  end loop;
  -- Et utkast fra vanlig redigering overtas ikke. Alle nevnes samlet, med
  -- årsaken i detaljen, så den som leser svaret, ser at dette ikke er en
  -- vanlig samtidighetskonflikt som løses ved å lese grenen på nytt.
  if jsonb_array_length(i_veien) > 0 then
    raise exception '% har et upublisert utkast fra vanlig redigering. Det må publiseres eller tilbakestilles i appen før grenen kan publiseres.',
        case when jsonb_array_length(i_veien) = 1 then 'Objektet ' else 'Objektene ' end
          || (select string_agg(x ->> 'id', ', ' order by x ->> 'id') from jsonb_array_elements(i_veien) x)
      using errcode = 'PT409',
        detail = jsonb_build_object('aarsak', kuratering.aarsak_utkast_i_veien(), 'objekter', i_veien)::text;
  end if;

  if p_gren.kurator is not null then
    select a.agent into agentnokkel from kuratering.agenter a where a.id = p_gren.kurator;
    perform set_config('far.kuratering', p_gren.stoff, true);
    perform set_config('far.endring', '', true);
    perform set_config('far.endringsvalg', jsonb_build_object('agent', agentnokkel)::text, true);
  end if;
  perform set_config('far.revisjonskilde', kuratering.revisjonskilde(p_gren.formaal, p_gren.revisjon), true);
  perform set_config('far.sideversjonsopphav', case when p_gren.art = 'gjenoppretting' then 'gjenoppretting' else 'gren' end, true);

  -- Nye referanser først, så kortene kan sitere dem; deretter siden, og
  -- kortene som fjernes før de som endres og de nye, så et kort som erstatter
  -- et annet på en fast plass, får plassen.
  for o in
    select (x.key)::uuid as id, x.value as v,
      case
        when x.value ->> 'type' = 'referanse' then 0
        when x.value ->> 'type' = 'infoside' then 1
        when x.value -> 'innhold' ->> 'panel' = 'fjernet' then 2
        when not (x.value ->> 'ny')::boolean then 3
        else 4
      end as rekke
    from jsonb_each(grentilstand -> 'objekter') x
    order by 3, 1
  loop
    if (o.v ->> 'ny')::boolean then
      perform intern.opprett_objekt_som((o.v ->> 'type')::public.objekttype, o.id, o.v -> 'innhold', forfatter);
      status := intern.publiser_objekt(o.id, 1, p_publiserer);
    else
      select x.* into t from public.objekttilstander x where x.objekt_id = o.id and x.tilstand = 'utkast';
      status := intern.lagre_objekt(o.id, t.revisjon, o.v -> 'innhold', forfatter);
      status := intern.publiser_objekt(o.id, status.revisjon, p_publiserer);
    end if;
  end loop;

  for imp in select x from jsonb_array_elements(coalesce(grentilstand -> 'bivirkninger' -> 'trekk', '[]')) x loop
    perform bivirkninger.trekk_tilbake(p_gren.stoff, imp ->> 'nokkel', imp ->> 'begrunnelse');
  end loop;
  for imp in select x from jsonb_array_elements(coalesce(grentilstand -> 'bivirkninger' -> 'importer', '[]')) x loop
    perform bivirkninger.importer(imp);
  end loop;

  endring := nullif(current_setting('far.endring', true), '')::uuid;
  if endring is null then
    raise exception 'Grenen endrer ingenting på fagsiden.' using errcode = '22023';
  end if;

  if p_gren.kurator is not null then
    begin
      ryddet := intern.kontroller_rapport(endring, grentilstand -> 'rapport');
    exception when others then
      if not p_prov then
        raise;
      end if;
      get stacked diagnostics rapportfeil = message_text;
    end;
    update public.innholdsendringer x
    set agent = agentnokkel,
        oppsummering = coalesce(ryddet ->> 'oppsummering', left(p_gren.formaal, 500)),
        rapport = coalesce(ryddet - 'oppsummering' - 'lenker', '{}'::jsonb),
        lenker = array(
          select distinct l
          from unnest(x.lenker || array(select jsonb_array_elements_text(coalesce(ryddet -> 'lenker', '[]'::jsonb)))) l
          order by l),
        gren = p_gren.id,
        deler_ved_rapport = intern.antall_deler(endring)
    where x.id = endring;
  else
    update public.innholdsendringer x
    set gren = p_gren.id, oppsummering = coalesce(x.oppsummering, left(p_gren.formaal, 500))
    where x.id = endring;
  end if;

  return jsonb_strip_nulls(jsonb_build_object(
    'endring', endring,
    'seksjoner', (
      select coalesce(jsonb_agg(jsonb_build_object('seksjon', s.seksjon, 'art', s.art) order by s.seksjon, s.art), '[]'::jsonb)
      from intern.endringens_seksjoner(endring) s
    ),
    'rapport_ok', p_gren.kurator is null or rapportfeil is null,
    'rapportfeil', rapportfeil
  ));
end;
$function$;

CREATE OR REPLACE FUNCTION kuratering.utfor_handling(p_aktor kuratering.aktor, p_handling text, p_data jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
  ut jsonb;
begin
  if p_handling is null or not (p_handling = any (kuratering.handlinger(p_aktor.admin))) then
    raise exception 'Ukjent handling «%».', p_handling using errcode = '22023';
  end if;
  if p_data is not null and jsonb_typeof(p_data) <> 'object' then
    raise exception 'Argumentene må være et JSON-objekt.' using errcode = '22023';
  end if;
  execute format('select kuratering.%I($1, $2)', 'h_' || p_handling) into ut using p_aktor, coalesce(p_data, '{}'::jsonb);
  return ut;
end;
$function$;

CREATE OR REPLACE FUNCTION kuratering.utsatte_i(p_dekningsmatrise jsonb)
 RETURNS text[]
 LANGUAGE plpgsql
 IMMUTABLE
 SET search_path TO ''
AS $function$
begin
  return (
    select coalesce(array_agg(distinct o ->> 'nokkel'), '{}')
    from jsonb_array_elements(
      case when jsonb_typeof(p_dekningsmatrise -> 'omrader') = 'array' then p_dekningsmatrise -> 'omrader' else '[]'::jsonb end
    ) o
    where o ->> 'status' = 'utsatt_sikkerhetsfilter' and o ->> 'nokkel' is not null
  );
end;
$function$;
