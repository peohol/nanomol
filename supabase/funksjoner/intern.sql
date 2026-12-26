-- Funksjonene i skjemaet intern, slik migrasjonene gir dem: den gjeldende
-- definisjonen av hver, én gang. Generert av `npm run db:bilde`; endres med en
-- ny migrasjon, aldri her (docs/migrasjoner.md, «Øyeblikksbildet av funksjonene»).

CREATE OR REPLACE FUNCTION intern.administrerte_fagmiljoer(bruker uuid)
 RETURNS SETOF uuid
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  return query
  select a.fagmiljo_id
  from public.fagmiljoadministratorer a
  join public.medlemskap m
    on m.bruker_id = a.bruker_id and m.fagmiljo_id = a.fagmiljo_id and m.status = 'aktiv'
  join public.fagmiljoer f on f.id = a.fagmiljo_id and f.status = 'aktiv'
  where a.bruker_id = administrerte_fagmiljoer.bruker and a.til is null;
end;
$function$;

CREATE OR REPLACE FUNCTION intern.aktive_redaktoransvar(bruker uuid)
 RETURNS SETOF redaktoransvar
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select a.* from public.redaktoransvar a
  where a.bruker_id = aktive_redaktoransvar.bruker
    and a.tilbakekalt_kl is null
    and intern.redaktoransvar_gjelder(a)
$function$;

CREATE OR REPLACE FUNCTION intern.aktivitetsperson(bruker uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select jsonb_build_object('username', p.username, 'first_name', p.first_name, 'last_name', p.last_name)
  from public.profiles p
  where p.id = aktivitetsperson.bruker
$function$;

CREATE OR REPLACE FUNCTION intern.ansvar_for_ressurs(a redaktoransvar, ressurs uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select case a.omrade
    when 'ressurs' then a.ressurs_id = ansvar_for_ressurs.ressurs
    when 'fortolkning' then intern.er_ressurstype(o.type) and exists (
      select 1 from public.ressursomfang r
      where r.objekt_id = ansvar_for_ressurs.ressurs and r.omfang = 'fagmiljo' and r.fagmiljo_id = a.fagmiljo_id
    )
    when 'fagsider' then o.type = 'infoside'
    else false
  end
  from (select (select x.type from public.redigerbare_objekter x where x.id = ansvar_for_ressurs.ressurs) as type) o
$function$;

CREATE OR REPLACE FUNCTION intern.antall_deler(p_endring uuid)
 RETURNS integer
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  select (select count(*) from public.objektrevisjoner r where r.endring_id = p_endring)::integer
    + (select count(*) from public.objektpubliseringer p where p.endring_id = p_endring)::integer
    + (select count(*) from public.innholdshendelser h where h.endring_id = p_endring)::integer
$function$;

CREATE OR REPLACE FUNCTION intern.apne_forslagsstatuser()
 RETURNS text[]
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$
  select array['ny', 'under_behandling', 'venter_pa_forslagsstiller']
$function$;

CREATE OR REPLACE FUNCTION intern.arbeidsfagmiljo(bruker uuid)
 RETURNS uuid
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select coalesce(
    (
      select v.fagmiljo_id
      from public.visningsfagmiljoer v
      join public.fagmiljoer f on f.id = v.fagmiljo_id
      where v.bruker_id = arbeidsfagmiljo.bruker
        and f.status = 'aktiv'
        and intern.er_systemarkitekt(arbeidsfagmiljo.bruker)
    ),
    (
      select m.fagmiljo_id
      from public.medlemskap m
      join public.fagmiljoer f on f.id = m.fagmiljo_id
      where arbeidsfagmiljo.bruker is not null
        and m.bruker_id = arbeidsfagmiljo.bruker
        and m.primaer
        and m.status = 'aktiv'
        and f.status = 'aktiv'
    )
  )
$function$;

CREATE OR REPLACE FUNCTION intern.arkiver_gruppe_uten_ansvarlig()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  grunn text := current_setting('ousfar.tilgangsgrunn', true);
begin
  if old.status <> 'aktiv' or old.rolle <> 'ansvarlig' then
    return null;
  end if;
  if exists (select 1 from public.grupper g where g.id = old.gruppe_id and g.status = 'aktiv')
    and (select count(*) from (
          select 1 from public.gruppemedlemskap m
          where m.gruppe_id = old.gruppe_id and m.status = 'aktiv' and m.rolle = 'ansvarlig'
          for share
        ) x) = 0
  then
    perform set_config('ousfar.tilgangsgrunn', 'Arkivert: den siste ansvarlige ble slettet', true);
    update public.grupper g set status = 'arkivert', endret_kl = now() where g.id = old.gruppe_id and g.status = 'aktiv';
    perform set_config('ousfar.tilgangsgrunn', coalesce(grunn, ''), true);
  end if;
  return null;
end;
$function$;

CREATE OR REPLACE FUNCTION intern.arkivfrist()
 RETURNS interval
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$ select interval '60 days' $function$;

CREATE OR REPLACE FUNCTION intern.avlys_enhetsvarsler(formal text, nokler text[], bruker uuid DEFAULT NULL::uuid)
 RETURNS integer
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
  with avlyst as (
    delete from intern.enhetsvarsler v
    where v.formal = avlys_enhetsvarsler.formal
      and v.nokkel = any (avlys_enhetsvarsler.nokler)
      and v.ferdig_kl is null
      and (avlys_enhetsvarsler.bruker is null or v.bruker_id = avlys_enhetsvarsler.bruker)
    returning 1
  )
  select count(*)::integer from avlyst
$function$;

CREATE OR REPLACE FUNCTION intern.avlys_enhetsvarsler_med_prefiks(formal text, prefiks text, bruker uuid DEFAULT NULL::uuid)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  antall integer;
begin
  if coalesce(char_length(prefiks), 0) = 0 then
    raise exception 'Prefikset kan ikke være tomt.' using errcode = '22023';
  end if;
  delete from intern.enhetsvarsler v
  where v.formal = avlys_enhetsvarsler_med_prefiks.formal
    and v.nokkel like intern.enhetsvarsel_prefiks(avlys_enhetsvarsler_med_prefiks.prefiks)
    and v.ferdig_kl is null
    and (avlys_enhetsvarsler_med_prefiks.bruker is null or v.bruker_id = avlys_enhetsvarsler_med_prefiks.bruker);
  get diagnostics antall = row_count;
  return antall;
end;
$function$;

CREATE OR REPLACE FUNCTION intern.avlys_eposter(formal text, nokler text[], bruker uuid DEFAULT NULL::uuid)
 RETURNS void
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
  update intern.epostko e set ferdig_kl = now(), utfall = 'stoppet'
  where e.formal = avlys_eposter.formal and e.nokkel = any (avlys_eposter.nokler) and e.ferdig_kl is null
    and (avlys_eposter.bruker is null or e.bruker_id = avlys_eposter.bruker)
$function$;

CREATE OR REPLACE FUNCTION intern.avslutt_nokkeloekter()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform intern.slett_nokkeloekter(old.user_id, nullif(current_setting('nanomol.behold_okt', true), '')::uuid);
  return null;
end;
$function$;

CREATE OR REPLACE FUNCTION intern.avvis_endring()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
  slettes text := nullif(current_setting('intern.sletter_referanse', true), '');
  sider text := nullif(current_setting('intern.sletter_stoffside', true), '');
  objekt text := coalesce(to_jsonb(old) ->> 'objekt_id', to_jsonb(old) ->> 'id');
begin
  if tg_op = 'DELETE'
    and slettes is not null
    and tg_table_name in ('redigerbare_objekter', 'objektrevisjoner')
    and slettes = objekt
    and exists (
      select 1 from public.redigerbare_objekter o
      where o.id = slettes::uuid and o.type = 'referanse'
    )
  then
    return old;
  end if;
  if tg_op = 'DELETE'
    and sider is not null
    and tg_table_name in ('redigerbare_objekter', 'objektrevisjoner', 'objektpubliseringer')
    and objekt = any (string_to_array(sider, ','))
    and exists (
      select 1 from public.redigerbare_objekter o
      where o.id = objekt::uuid and o.type in ('infoside', 'innholdselement')
    )
  then
    return old;
  end if;
  raise exception 'Historikken for faginnholdet kan ikke endres eller slettes.'
    using errcode = '42501';
end;
$function$;

CREATE OR REPLACE FUNCTION intern.avvis_personnummer()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  ny jsonb := to_jsonb(new);
  gammel jsonb := case when tg_op = 'UPDATE' then to_jsonb(old) end;
  kolonne text;
begin
  foreach kolonne in array tg_argv loop
    continue when ny -> kolonne is null
      or jsonb_typeof(ny -> kolonne) = 'null'
      or (gammel is not null and ny -> kolonne = gammel -> kolonne);
    perform intern.krev_uten_personnummer(intern.tekst_i_verdi(ny -> kolonne));
  end loop;
  return new;
end;
$function$;

CREATE OR REPLACE FUNCTION intern.avvis_sideversjonsendring()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
begin
  if tg_op = 'DELETE'
    and old.infoside::text = any (string_to_array(nullif(current_setting('intern.sletter_stoffside', true), ''), ','))
  then
    return old;
  end if;
  raise exception 'Sideversjonene kan ikke endres eller slettes.' using errcode = '42501';
end;
$function$;

CREATE OR REPLACE FUNCTION intern.avvis_tilgangsloggendring()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
begin
  raise exception 'Tilgangsloggen kan ikke endres eller slettes.'
    using errcode = '42501';
end;
$function$;

CREATE OR REPLACE FUNCTION intern.avvis_tilgangssletting()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if tg_level = 'STATEMENT' or tg_table_name in ('fagmiljoer', 'grupper')
    or exists (select 1 from public.profiles p where p.id = (to_jsonb(old) ->> 'bruker_id')::uuid)
  then
    raise exception 'Fagmiljøer, grupper, medlemskap og roller slettes ikke; de avsluttes, og står i tilgangsloggen.'
      using errcode = '42501';
  end if;
  return old;
end;
$function$;

CREATE OR REPLACE FUNCTION intern.be_urin_modellform(m jsonb)
 RETURNS integer
 LANGUAGE sql
 IMMUTABLE PARALLEL SAFE
 SET search_path TO ''
AS $function$
  select case
    when not coalesce(
      jsonb_typeof(m) = 'object'
      and jsonb_typeof(m -> 'versjon') = 'string'
      and jsonb_typeof(m -> 'enheter') = 'object'
      and jsonb_typeof(m -> 'kvotientfaktor') = 'number'
      and jsonb_typeof(m -> 'maleusikkerhet') = 'object'
      and jsonb_typeof(m -> 'maleusikkerhet' -> 'cv_benzoylekgonin') = 'number'
      and jsonb_typeof(m -> 'maleusikkerhet' -> 'cv_kreatinin') = 'number'
      and jsonb_typeof(m -> 'sikkerhetsmarginer') = 'array'
      and jsonb_typeof(m -> 'standard_sikkerhetsmargin') = 'number',
      false
    ) then null
    when coalesce(m -> 'form', '1'::jsonb) = '1'::jsonb then
      case when jsonb_typeof(m -> 'kurver') = 'array' and jsonb_array_length(m -> 'kurver') = 2 then 1 end
    when m -> 'form' = '2'::jsonb then
      case when jsonb_typeof(m -> 'profiler') = 'array' and jsonb_array_length(m -> 'profiler') = 5 and (
        select count(distinct p ->> 'id') = 5 and bool_and(coalesce(
          case
            when jsonb_typeof(p) <> 'object' then false
            when p ->> 'id' in ('enkeltinntak', 'gjentatte_doser', 'moderat') then p ->> 'type' = 'mono' and (
              select bool_and(case when jsonb_typeof(p -> f) = 'number' then (p -> f)::numeric > 0 else false end)
              from unnest(array['a', 'k']) f
            )
            when p ->> 'id' in ('bi_a', 'bi_b') then p ->> 'type' = 'bi' and (
              select bool_and(case when jsonb_typeof(p -> f) = 'number' then (p -> f)::numeric > 0 else false end)
              from unnest(array['a1', 'k1', 'a2', 'k2']) f
            )
            else false
          end,
          false
        ))
        from jsonb_array_elements(m -> 'profiler') p
      ) then 2 end
  end
$function$;

CREATE OR REPLACE FUNCTION intern.behandlertekst(tekst text, pakrevd boolean, hva text)
 RETURNS text
 LANGUAGE plpgsql
 IMMUTABLE
 SET search_path TO ''
AS $function$
declare
  t text := nullif(btrim(behandlertekst.tekst), '');
begin
  if t is null and behandlertekst.pakrevd then
    raise exception '% mangler.', behandlertekst.hva using errcode = '22023';
  end if;
  if char_length(t) > 4000 then
    raise exception '% kan være høyst 4000 tegn.', behandlertekst.hva using errcode = '22023';
  end if;
  return t;
end;
$function$;

CREATE OR REPLACE FUNCTION intern.brukerinnstilling_merk_endret()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
begin
  new.endret_kl := now();
  return new;
end;
$function$;

CREATE OR REPLACE FUNCTION intern.chat_har_enhetsvarsler(bruker uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$ select bruker is not null and (intern.gruppechat_aktivert() or intern.direktemeldinger_aktivert()) $function$;

CREATE OR REPLACE FUNCTION intern.chatdeltakere(gruppe uuid)
 RETURNS SETOF uuid
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  return query
  select m.bruker_id
  from public.gruppemedlemskap m
  where m.gruppe_id = chatdeltakere.gruppe
    and m.status = 'aktiv'
    and intern.grupperolle(m.gruppe_id, m.bruker_id) is not null
  union all
  select m.bruker_id
  from public.grupper g
  join public.fagmiljoer f on f.id = g.fagmiljo_id and f.status = 'aktiv'
  join public.medlemskap m on m.fagmiljo_id = f.id and m.status = 'aktiv'
  where g.id = chatdeltakere.gruppe
    and g.hele_fagmiljoet
    and g.status = 'aktiv';
end
$function$;

CREATE OR REPLACE FUNCTION intern.chatreaksjoner_json(slag text, melding uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select coalesce(jsonb_agg(
    jsonb_build_object('emoji', r.emoji, 'antall', r.antall, 'min', r.min, 'hvem', r.hvem)
    order by array_position(intern.reaksjonsvalg(), r.emoji)
  ), '[]'::jsonb)
  from (
    select
      x.emoji,
      count(*) as antall,
      bool_or(x.bruker_id = (select auth.uid())) as min,
      coalesce(
        jsonb_agg(btrim(p.first_name || ' ' || p.last_name) order by x.kl)
          filter (where x.bruker_id is distinct from (select auth.uid())),
        '[]'::jsonb
      ) as hvem
    from (
      select g.emoji, g.bruker_id, g.kl from public.gruppereaksjoner g
      where chatreaksjoner_json.slag = 'gruppe' and g.melding_id = chatreaksjoner_json.melding
      union all
      select d.emoji, d.bruker_id, d.kl from public.direktereaksjoner d
      where chatreaksjoner_json.slag = 'direkte' and d.melding_id = chatreaksjoner_json.melding
    ) x
    join public.profiles p on p.id = x.bruker_id
    group by x.emoji
  ) r
$function$;

CREATE OR REPLACE FUNCTION intern.chatrolle(gruppe uuid, bruker uuid DEFAULT auth.uid())
 RETURNS text
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  miljo uuid;
begin
  select g.fagmiljo_id into miljo
  from public.grupper g
  where g.id = chatrolle.gruppe and g.hele_fagmiljoet and g.status = 'aktiv';
  if miljo is null then
    return intern.grupperolle(chatrolle.gruppe, chatrolle.bruker);
  end if;
  if miljo in (select intern.administrerte_fagmiljoer(chatrolle.bruker)) then
    return 'moderator';
  end if;
  if exists (
    select 1
    from public.medlemskap m
    join public.fagmiljoer f on f.id = m.fagmiljo_id and f.status = 'aktiv'
    where m.fagmiljo_id = miljo and m.bruker_id = chatrolle.bruker and m.status = 'aktiv'
  ) then
    return 'medlem';
  end if;
  return null;
end
$function$;

CREATE OR REPLACE FUNCTION intern.chatsitat_json(id uuid, nr bigint, forfatter uuid, skrevet_kl timestamp with time zone, tekst text, slettet boolean)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select jsonb_build_object(
    'id', chatsitat_json.id,
    'nr', chatsitat_json.nr,
    'forfatter', (
      select jsonb_build_object('id', p.id, 'first_name', p.first_name, 'last_name', p.last_name)
      from public.profiles p where p.id = chatsitat_json.forfatter
    ),
    'skrevet_kl', chatsitat_json.skrevet_kl,
    'tekst', case when not chatsitat_json.slettet then left(chatsitat_json.tekst, 140) end,
    'slettet', chatsitat_json.slettet
  )
$function$;

CREATE OR REPLACE FUNCTION intern.chatvarsel_avsendere(slag text, samtale uuid, bruker uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select coalesce(jsonb_agg(
    case when p.id is null then null
      else jsonb_build_object('id', p.id, 'first_name', p.first_name, 'last_name', p.last_name, 'username', p.username) end
    order by a.siste desc
  ), '[]'::jsonb)
  from (
    select u.forfatter_id, max(u.nr) as siste
    from intern.uleste_chatmeldinger(chatvarsel_avsendere.slag, chatvarsel_avsendere.samtale, chatvarsel_avsendere.bruker) u
    group by u.forfatter_id
  ) a
  left join public.profiles p on p.id = a.forfatter_id
$function$;

CREATE OR REPLACE FUNCTION intern.chatvarsel_frist()
 RETURNS interval
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$ select interval '10 minutes' $function$;

CREATE OR REPLACE FUNCTION intern.chatvarsel_har_tilgang(slag text, samtale uuid, bruker uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select coalesce(chatvarsel_har_tilgang.bruker in (
    select m.bruker_id
    from intern.chatvarselmottakere(
      chatvarsel_har_tilgang.slag,
      chatvarsel_har_tilgang.samtale,
      case when chatvarsel_har_tilgang.slag = 'direkte' then (
        select intern.direkte_motpart(s, chatvarsel_har_tilgang.bruker)
        from public.direktesamtaler s
        where s.id = chatvarsel_har_tilgang.samtale
          and chatvarsel_har_tilgang.bruker in (s.bruker_lav, s.bruker_hoy)
      ) end
    ) m(bruker_id)
  ), false)
$function$;

CREATE OR REPLACE FUNCTION intern.chatvarsel_laas()
 RETURNS interval
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$ select interval '1 minute' $function$;

CREATE OR REPLACE FUNCTION intern.chatvarsel_maks_forsok()
 RETURNS integer
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$ select 5 $function$;

CREATE OR REPLACE FUNCTION intern.chatvarsel_vekk()
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  adresse text;
  hemmelighet text;
begin
  if to_regclass('vault.decrypted_secrets') is null or to_regnamespace('net') is null then
    return;
  end if;
  execute $sql$
    select max(s.decrypted_secret) filter (where s.name = 'chatvarsel_adresse'),
           max(s.decrypted_secret) filter (where s.name = 'chatvarsel_utloser')
    from vault.decrypted_secrets s
    where s.name in ('chatvarsel_adresse', 'chatvarsel_utloser')
  $sql$ into adresse, hemmelighet;
  if adresse is null or hemmelighet is null then
    return;
  end if;
  execute 'select net.http_post(url => $1, body => $2, headers => $3, timeout_milliseconds => 5000)'
    using adresse, '{}'::jsonb, jsonb_build_object('Content-Type', 'application/json', 'x-chatvarsel-utloser', hemmelighet);
exception when others then
  raise warning 'chatvarsel_vekk: %', sqlstate;
end;
$function$;

CREATE OR REPLACE FUNCTION intern.chatvarsel_ventetid()
 RETURNS interval
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$ select interval '1.5 seconds' $function$;

CREATE OR REPLACE FUNCTION intern.chatvarselmottakere(slag text, samtale uuid, avsender uuid)
 RETURNS SETOF uuid
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select d.bruker_id
  from intern.chatdeltakere(chatvarselmottakere.samtale) as d(bruker_id)
  where chatvarselmottakere.slag = 'gruppe'
    and intern.gruppechat_aktivert()
    and d.bruker_id is distinct from chatvarselmottakere.avsender
    and intern.kan_lese_gruppechat(chatvarselmottakere.samtale, d.bruker_id)
    and intern.enhetsvarselvalg_pa('chat', d.bruker_id)
  union
  select motpart
  from public.direktesamtaler s
  cross join lateral (select intern.direkte_motpart(s, chatvarselmottakere.avsender) as motpart) x
  where chatvarselmottakere.slag = 'direkte'
    and intern.direktemeldinger_aktivert()
    and s.id = chatvarselmottakere.samtale
    and chatvarselmottakere.avsender in (s.bruker_lav, s.bruker_hoy)
    and intern.kan_motta_fra(x.motpart, chatvarselmottakere.avsender)
    and not coalesce((
      select st.dempet from public.direktesamtale_status st
      where st.samtale_id = s.id and st.bruker_id = x.motpart
    ), false)
    and intern.enhetsvarselvalg_pa('chat', x.motpart)
$function$;

CREATE OR REPLACE FUNCTION intern.chatvarselsvar(utfall jsonb)
 RETURNS TABLE(endepunkt text, slag text, samtale uuid, kl timestamp with time zone, svar text)
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$
  select x.endepunkt, x.slag, x.samtale, x.kl, x.svar
  from jsonb_to_recordset(chatvarselsvar.utfall) as x(endepunkt text, slag text, samtale uuid, kl timestamptz, svar text)
  where x.svar in ('sendt', 'hoppet', 'feil', 'borte')
$function$;

CREATE OR REPLACE FUNCTION intern.del_koblinger(p_objekt uuid)
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
begin
  update public.objekttilstander u set deler_koblinger = true
  from public.objekttilstander p, public.redigerbare_objekter o
  where u.objekt_id = p_objekt and u.tilstand = 'utkast' and not u.deler_koblinger
    and p.objekt_id = u.objekt_id and p.tilstand = 'publisert' and p.revisjon = u.revisjon
    and o.id = u.objekt_id and o.type in ('infoside', 'innholdselement');
  if found then
    delete from public.referansekoblinger k
    where k.objekt_id = p_objekt and k.tilstand = 'utkast';
  end if;
end;
$function$;

CREATE OR REPLACE FUNCTION intern.direkte_motpart(s direktesamtaler, bruker uuid)
 RETURNS uuid
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$
  select case when s.bruker_lav = bruker then s.bruker_hoy else s.bruker_lav end
$function$;

CREATE OR REPLACE FUNCTION intern.direkte_profilkort(bruker uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select jsonb_build_object(
    'id', p.id, 'username', p.username, 'first_name', p.first_name, 'last_name', p.last_name,
    'avatar_path', p.avatar_path, 'updated_at', p.updated_at
  )
  from public.profiles p where p.id = direkte_profilkort.bruker
$function$;

CREATE OR REPLACE FUNCTION intern.direktelenke_forfatter(bruker uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select jsonb_build_object('first_name', p.first_name, 'last_name', p.last_name, 'username', p.username)
  from public.profiles p
  where p.id = direktelenke_forfatter.bruker
$function$;

CREATE OR REPLACE FUNCTION intern.direktemelding_grenser()
 RETURNS jsonb
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$
  select jsonb_build_object(
    'maks_tegn', (intern.gruppechat_grenser() ->> 'maks_tegn')::int,
    'maks_per_minutt', 20,
    'maks_per_minutt_totalt', 60,
    'maks_nye_samtaler_per_time', 10
  )
$function$;

CREATE OR REPLACE FUNCTION intern.direktemelding_json(m direktemeldinger, kan_skrive boolean)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  with e as (
    select coalesce(m.forfatter_id = (select auth.uid()), false) as egen
  )
  select jsonb_build_object(
    'id', m.id,
    'nr', m.nr,
    'endring', m.endring,
    'forfatter', intern.direkte_profilkort(m.forfatter_id),
    'tekst', m.tekst,
    'skrevet_kl', m.skrevet_kl,
    'redigert_kl', m.redigert_kl,
    'slettet', case when m.slettet_kl is not null then jsonb_build_object('av', m.slettet_som, 'kl', m.slettet_kl) end,
    'egen', e.egen,
    'klient_id', case when e.egen then m.klient_id end,
    'kan_endre', e.egen and m.slettet_kl is null and coalesce(kan_skrive, false),
    -- Begge deltakerne kan slette, også når det ikke kan skrives (beslutning 5).
    'kan_slette', m.slettet_kl is null,
    'kan_reagere', m.slettet_kl is null and coalesce(kan_skrive, false),
    'svar_til', case when m.slettet_kl is null then (
      select intern.chatsitat_json(o.id, o.nr, o.forfatter_id, o.skrevet_kl, o.tekst, o.slettet_kl is not null)
      from public.direktemeldinger o
      where o.id = m.svar_til
        and o.samtale_id = m.samtale_id
        and o.skrevet_kl >= now() - intern.direktemelding_lagringstid()
    ) end,
    'reaksjoner', case when m.slettet_kl is null then intern.chatreaksjoner_json('direkte', m.id) else '[]'::jsonb end
  )
  from e
$function$;

CREATE OR REPLACE FUNCTION intern.direktemelding_lagringstid()
 RETURNS interval
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$
  select interval '12 months'
$function$;

CREATE OR REPLACE FUNCTION intern.direktemelding_svar(melding uuid, bruker uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select intern.direktemelding_json(m, intern.direktesperre(bruker, intern.direkte_motpart(s, bruker)) is null)
  from public.direktemeldinger m
  join public.direktesamtaler s on s.id = m.samtale_id
  where m.id = direktemelding_svar.melding
$function$;

CREATE OR REPLACE FUNCTION intern.direktemeldinger_aktivert()
 RETURNS boolean
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  select true
$function$;

CREATE OR REPLACE FUNCTION intern.direktesamtale_meta(s direktesamtaler, bruker uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  with x as (select intern.direkte_motpart(s, bruker) as motpart)
  select jsonb_build_object(
    'motpart', intern.direkte_profilkort(x.motpart),
    'sperre', intern.direktesperre(bruker, x.motpart),
    'dempet', coalesce((
      select st.dempet from public.direktesamtale_status st where st.samtale_id = s.id and st.bruker_id = bruker
    ), false)
  )
  from x
$function$;

CREATE OR REPLACE FUNCTION intern.direktesamtale_uleste(samtale uuid, bruker uuid)
 RETURNS integer
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select count(*)::integer from intern.uleste_chatmeldinger('direkte', direktesamtale_uleste.samtale, direktesamtale_uleste.bruker)
$function$;

CREATE OR REPLACE FUNCTION intern.direktesperre(bruker uuid, motpart uuid)
 RETURNS text
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select case
    when not intern.tillater_direktemeldinger(bruker) then 'selv_av'
    when motpart is not null and intern.har_blokkert(bruker, motpart) then 'selv_blokkert'
    when not intern.kan_motta_fra(motpart, bruker) then 'mottaker'
  end
$function$;

CREATE OR REPLACE FUNCTION intern.diskusjon_bare_egne(diskusjon uuid, bruker uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select not exists (
    select 1 from public.diskusjonskommentarer k
    where k.diskusjon_id = diskusjon_bare_egne.diskusjon
      and not k.slettet
      and k.forfatter_id is distinct from diskusjon_bare_egne.bruker
  )
$function$;

CREATE OR REPLACE FUNCTION intern.diskusjon_enhetsvarselkontroll(bruker uuid, nokkel text, data jsonb, fagmiljo uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select case
    when fagmiljo is not null
      or nokkel !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
      or coalesce(data ->> 'innlegg', '') !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then false
    else exists (
      select 1 from intern.diskusjonsvarselhendelser(bruker, nokkel::uuid) h
      where h.innlegg = (data ->> 'innlegg')::uuid
    )
  end
$function$;

CREATE OR REPLACE FUNCTION intern.diskusjon_glem_skjult_tekst()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if old.skjult_kl is not null and new.skjult_kl is null then
    if tg_table_name = 'diskusjoner' then
      delete from public.diskusjon_skjulte_tekster s
      where s.diskusjon_id = new.id and s.kommentar_id is null;
    else
      delete from public.diskusjon_skjulte_tekster s
      where s.diskusjon_id = new.diskusjon_id and s.kommentar_id = new.id;
    end if;
  end if;
  return null;
end;
$function$;

CREATE OR REPLACE FUNCTION intern.diskusjon_i_kategoriens_rom()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if new.kategori_id is not null and not intern.kategori_i_rom(new.kategori_id, new.side, new.fagmiljo_id) then
    raise exception 'Velg en kategori på siden for tråden.' using errcode = '23503';
  end if;
  return new;
end;
$function$;

CREATE OR REPLACE FUNCTION intern.diskusjoner_folg_nokkel()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  fra text := 'stoff:' || old.slug;
  til text := 'stoff:' || new.slug;
  gammel record;
  malet uuid;
begin
  if new.slug is null or old.slug is null or not intern.er_diskusjonsside(til) then
    return null;
  end if;
  for gammel in select k.* from public.diskusjonskategorier k where k.side = fra order by k.posisjon loop
    select k.id into malet
    from public.diskusjonskategorier k
    where k.side = til and (lower(k.navn) = lower(gammel.navn) or k.emoji = gammel.emoji)
    order by (lower(k.navn) = lower(gammel.navn)) desc
    limit 1;
    if malet is not null then
      update public.diskusjoner d
      set kategori_id = malet, side = til, posisjon = 1000000 + d.posisjon
      where d.kategori_id = gammel.id;
      delete from public.diskusjonskategorier k where k.id = gammel.id;
      perform intern.ordne_diskusjoner(til, null, malet);
    else
      update public.diskusjonskategorier k
      set side = til, posisjon = 1000000 + k.posisjon
      where k.id = gammel.id;
    end if;
  end loop;
  update public.diskusjoner d
  set side = til, posisjon = case when d.kategori_id is null then 1000000 + d.posisjon else d.posisjon end
  where d.side = fra;
  perform intern.ordne_diskusjonskategorier(til, null);
  perform intern.ordne_diskusjoner(til, null, null);
  return null;
end;
$function$;

CREATE OR REPLACE FUNCTION intern.diskusjonsbesok_les_varsler()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  update public.varsler v
  set lest_kl = now()
  where v.mottaker_id = new.bruker_id
    and v.diskusjon_id = new.diskusjon_id
    and v.lest_kl is null
    and v.oppdatert_kl <= new.sett_kl;
  return null;
end;
$function$;

CREATE OR REPLACE FUNCTION intern.diskusjonsgruppe(side text)
 RETURNS uuid
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select g.id from public.grupper g
  where diskusjonsgruppe.side ~ '^gruppe:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    and g.id = substr(diskusjonsgruppe.side, 8)::uuid
$function$;

CREATE OR REPLACE FUNCTION intern.diskusjonshjerte_kontroller()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
begin
  if new.kommentar_id is not null and not exists (
    select 1 from public.diskusjonskommentarer k
    where k.id = new.kommentar_id and k.diskusjon_id = new.diskusjon_id and not k.slettet
  ) then
    raise exception 'Kommentaren finnes ikke i denne tråden.' using errcode = '23503';
  end if;
  return new;
end;
$function$;

CREATE OR REPLACE FUNCTION intern.diskusjonsklokke_barn()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  rader jsonb := '[]'::jsonb;
begin
  if tg_op <> 'DELETE' then
    rader := rader || coalesce((
      select jsonb_agg(jsonb_build_object(
        'side', d.side, 'fagmiljo_id', d.fagmiljo_id, 'omfang', d.omfang, 'gruppe_id', d.gruppe_id, 'diskusjon_id', d.id))
      from nye n
      join public.diskusjoner d on d.id = n.diskusjon_id
    ), '[]'::jsonb);
  end if;
  if tg_op <> 'INSERT' then
    rader := rader || coalesce((
      select jsonb_agg(jsonb_build_object(
        'side', d.side, 'fagmiljo_id', d.fagmiljo_id, 'omfang', d.omfang, 'gruppe_id', d.gruppe_id, 'diskusjon_id', d.id))
      from gamle g
      join public.diskusjoner d on d.id = g.diskusjon_id
    ), '[]'::jsonb);
  end if;
  perform intern.ring_diskusjonsklokker(rader);
  return null;
end;
$function$;

CREATE OR REPLACE FUNCTION intern.diskusjonsklokke_egne()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  traad boolean := tg_table_name = 'diskusjoner';
  rader jsonb := '[]'::jsonb;
begin
  if tg_op <> 'DELETE' then
    rader := rader || coalesce((
      select jsonb_agg(jsonb_build_object(
        'side', n.side, 'fagmiljo_id', n.fagmiljo_id, 'omfang', n.omfang, 'gruppe_id', n.gruppe_id,
        'diskusjon_id', case when traad then n.id end))
      from nye n
    ), '[]'::jsonb);
  end if;
  if tg_op <> 'INSERT' then
    rader := rader || coalesce((
      select jsonb_agg(jsonb_build_object(
        'side', g.side, 'fagmiljo_id', g.fagmiljo_id, 'omfang', g.omfang, 'gruppe_id', g.gruppe_id,
        'diskusjon_id', case when traad then g.id end))
      from gamle g
    ), '[]'::jsonb);
  end if;
  perform intern.ring_diskusjonsklokker(rader);
  return null;
end;
$function$;

CREATE OR REPLACE FUNCTION intern.diskusjonskommentar_kontroller()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
begin
  if new.forelder_id is not null and not exists (
    select 1 from public.diskusjonskommentarer f
    where f.id = new.forelder_id and f.diskusjon_id = new.diskusjon_id and not f.slettet
  ) then
    raise exception 'Kommentaren det svares på, finnes ikke i denne tråden.' using errcode = '23503';
  end if;
  return new;
end;
$function$;

CREATE OR REPLACE FUNCTION intern.diskusjonskommentar_merk_endret()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
begin
  if new.tekst is distinct from old.tekst and not new.slettet and new.skjult_kl is null and old.skjult_kl is null then
    new.endret_kl := now();
  else
    new.endret_kl := old.endret_kl;
  end if;
  return new;
end;
$function$;

CREATE OR REPLACE FUNCTION intern.diskusjonskommentar_rydd()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if old.forelder_id is not null then
    delete from public.diskusjonskommentarer f
    where f.id = old.forelder_id
      and f.slettet
      and not exists (select 1 from public.diskusjonskommentarer s where s.forelder_id = f.id);
  end if;
  return null;
end;
$function$;

CREATE OR REPLACE FUNCTION intern.diskusjonskommentar_slett()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if pg_trigger_depth() > 1 then
    return old;
  end if;
  if exists (select 1 from public.diskusjonskommentarer s where s.forelder_id = old.id) then
    update public.diskusjonskommentarer
    set tekst = null, forfatter_id = null, skjult_kl = null, slettet = true
    where id = old.id;
    delete from public.diskusjonshjerter where kommentar_id = old.id;
    return null;
  end if;
  return old;
end;
$function$;

CREATE OR REPLACE FUNCTION intern.diskusjonsomfang(side text)
 RETURNS uuid
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  case split_part(diskusjonsomfang.side, ':', 1)
    when 'stoff', 'register' then
      return null;
    when 'fortolkning' then
      -- P4b: fortolkningen av en kode hører til hvert fagmiljø for seg.
      -- Siden er fortolkningen i den innloggedes arbeidskontekst; uten
      -- innlogget (migrasjoner) den opprinnelige.
      return intern.nytt_lokalt_fagmiljo();
    when 'personal' then
      if intern.diskusjonspersonal(diskusjonsomfang.side) is null then
        raise exception 'Finnes ikke.' using errcode = 'P0002';
      end if;
      return intern.diskusjonspersonal(diskusjonsomfang.side);
    else
      raise exception 'Diskusjonssiden % har ingen regel for rekkevidde (docs/diskusjoner.md).', diskusjonsomfang.side
        using errcode = '55000';
  end case;
end;
$function$;

CREATE OR REPLACE FUNCTION intern.diskusjonspersonal(side text)
 RETURNS uuid
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select f.id from public.fagmiljoer f
  where diskusjonspersonal.side ~ '^personal:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    and f.id = substr(diskusjonspersonal.side, 10)::uuid
$function$;

CREATE OR REPLACE FUNCTION intern.diskusjonsrom(side text)
 RETURNS uuid
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select case
    when split_part(diskusjonsrom.side, ':', 1) = 'gruppe' then null
    else intern.diskusjonsomfang(diskusjonsrom.side)
  end
$function$;

CREATE OR REPLACE FUNCTION intern.diskusjonssted(side text, fagmiljo uuid)
 RETURNS text
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  type text := split_part(diskusjonssted.side, ':', 1);
  del text := substr(diskusjonssted.side, char_length(type) + 2);
  navn text;
begin
  if type = 'stoff' then
    select i.navn into navn from public.infosider i where i.tilstand = 'publisert' and i.slug = del;
    return coalesce('om fagsiden til ' || intern.i_setning(navn), 'om en fagside');
  elsif type = 'fortolkning' then
    -- Nøkkelen er kodene i oppføringen satt sammen (`fortolkningsnokkel` i
    -- src/domain/rute.ts), navnet visningsnavnet uten «Sum: » (`utenSum`).
    select regexp_replace(o.visningsnavn, '^sum:\s*', '', 'i') into navn
    from public.analyttkatalog_oppforinger o
    where o.fagmiljo_id = diskusjonssted.fagmiljo
      and btrim(regexp_replace(lower((
        select string_agg(k.kode, ' ' order by k.posisjon) from public.analyttkatalog_koder k
        where k.fagmiljo_id = o.fagmiljo_id and k.nokkel = o.nokkel
      )), '[^a-z0-9]+', '-', 'g'), '-') = del
    order by o.posisjon
    limit 1;
    return coalesce('om fortolkningen til ' || intern.i_setning(nullif(navn, '')), 'om en fortolkning');
  elsif type = 'register' then
    return 'om stoffregisteret';
  elsif type = 'gruppe' then
    select g.navn into navn from public.grupper g where g.id = intern.diskusjonsgruppe(diskusjonssted.side);
    return coalesce('i gruppen ' || navn, 'i en gruppe');
  elsif type = 'personal' then
    return 'i Personal';
  end if;
  return null;
end;
$function$;

CREATE OR REPLACE FUNCTION intern.diskusjonsvarsel_pa_enheten()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  hendelse jsonb := new.hendelser -> -1;
  innlegg uuid := (hendelse ->> 'innlegg')::uuid;
  navn text[];
  sted text;
  egen boolean;
begin
  if tg_op = 'UPDATE' and (old.hendelser -> -1) is not distinct from hendelse then
    return null;
  end if;
  if innlegg is null or new.diskusjon_id is null or new.lest_kl is not null or new.arkivert_kl is not null
    or not intern.diskusjonsvarsel_valgt(new.mottaker_id, new.kategori)
    or not intern.enhetsvarselvalg_pa('diskusjon', new.mottaker_id)
    or not exists (select 1 from public.pushabonnementer a where a.bruker_id = new.mottaker_id) then
    return null;
  end if;

  -- De som har kommentert siden mottakeren sist leste tråden, den siste først.
  select intern.varselnavn(array_agg(x.av order by x.kl desc, x.av)) into navn
  from (
    select h.av, max(h.kl) as kl
    from intern.diskusjonsvarselhendelser(new.mottaker_id, new.diskusjon_id) h
    where h.av is not null
    group by h.av
  ) x;
  if coalesce(cardinality(navn), 0) = 0 then
    return null;
  end if;

  select intern.diskusjonssted(d.side, d.fagmiljo_id), d.forfatter_id is not distinct from new.mottaker_id into sted, egen
  from public.diskusjoner d where d.id = new.diskusjon_id;

  perform intern.planlegg_enhetsvarsler('diskusjon', jsonb_build_array(jsonb_build_object(
    'bruker', new.mottaker_id,
    'nokkel', new.diskusjon_id::text,
    'tittel', 'Nanomol',
    'tekst', left(intern.navneliste(navn), 120) || ' har kommentert '
      || case when egen then 'diskusjonen din' else 'en diskusjon du følger' end
      || coalesce(' ' || left(sted, 80), '') || '.',
    'sti', '#/diskusjon/' || new.diskusjon_id || '/' || innlegg,
    'kl', now(),
    'data', jsonb_build_object('innlegg', innlegg)
  )));
  return null;
end;
$function$;

CREATE OR REPLACE FUNCTION intern.diskusjonsvarsel_valgt(bruker uuid, kategori varselkategori)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select case diskusjonsvarsel_valgt.kategori::text
    when 'mine_diskusjoner' then true
    when 'aktive_diskusjoner' then coalesce((
      select b.verdi ->> 'aktive_diskusjoner' from public.brukerinnstillinger b
      where b.bruker_id = diskusjonsvarsel_valgt.bruker and b.nokkel = 'varsler.valg'
    ), '') <> 'false'
    else false
  end
$function$;

CREATE OR REPLACE FUNCTION intern.diskusjonsvarselhendelser(bruker uuid, diskusjon uuid)
 RETURNS TABLE(innlegg uuid, av uuid, kl timestamp with time zone)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select (h ->> 'innlegg')::uuid, (h ->> 'av')::uuid, (h ->> 'kl')::timestamptz
  from public.varsler v
  cross join lateral jsonb_array_elements(v.hendelser) h
  where v.mottaker_id = diskusjonsvarselhendelser.bruker
    and v.diskusjon_id = diskusjonsvarselhendelser.diskusjon
    and v.kategori in ('mine_diskusjoner', 'aktive_diskusjoner')
    and v.lest_kl is null
    and v.arkivert_kl is null
    and intern.diskusjonsvarsel_valgt(v.mottaker_id, v.kategori)
    and intern.kan_lese_rekkevidde(v.omfang, v.fagmiljo_id, v.gruppe_id, v.mottaker_id)
    and h ? 'innlegg'
    and exists (
      select 1 from public.diskusjonskommentarer k
      where k.id = (h ->> 'innlegg')::uuid and k.diskusjon_id = diskusjonsvarselhendelser.diskusjon and not k.slettet
    )
$function$;

CREATE OR REPLACE FUNCTION intern.egen_direktestatus(samtale uuid, bruker uuid)
 RETURNS void
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
  insert into public.direktesamtale_status (samtale_id, bruker_id)
  values (egen_direktestatus.samtale, egen_direktestatus.bruker)
  on conflict (samtale_id, bruker_id) do nothing
$function$;

CREATE OR REPLACE FUNCTION intern.eget_forslag(forslag uuid)
 RETURNS endringsforslag
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  rad public.endringsforslag;
begin
  select * into rad from public.endringsforslag f where f.id = eget_forslag.forslag;
  if not found or not intern.kan_se_forslag(rad.id) then
    raise exception 'Fant ikke forslaget.' using errcode = 'PT404';
  end if;
  if rad.stilt_av is distinct from (select auth.uid()) then
    raise exception 'Bare den som sendte forslaget, kan gjøre dette.' using errcode = '42501';
  end if;
  return rad;
end;
$function$;

CREATE OR REPLACE FUNCTION intern.egne_koblinger(p_objekt uuid, p_tilstand objekttilstand)
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
begin
  if p_tilstand = 'utkast' then
    update public.objekttilstander t set deler_koblinger = false
    where t.objekt_id = p_objekt and t.tilstand = 'utkast' and t.deler_koblinger;
  end if;
  delete from public.referansekoblinger k
  where k.objekt_id = p_objekt and k.tilstand = p_tilstand;
end;
$function$;

CREATE OR REPLACE FUNCTION intern.endrede_sidedeler(objekt uuid, typ objekttype, ny jsonb, gammel jsonb)
 RETURNS TABLE(side uuid, del text)
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  select distinct d.side, d.del
  from (
    select (u.innhold ->> 'infoside')::uuid as side, u.innhold ->> 'panel' as del
    from unnest(array[ny, gammel]) u(innhold)
    where typ::text = 'innholdselement' and u.innhold is not null

    union all
    select objekt, 'navn'
    where typ::text = 'infoside'
      and gammel is not null
      and (ny ->> 'navn' is distinct from gammel ->> 'navn' or ny -> 'slug' is distinct from gammel -> 'slug')

    union all
    select objekt, k.panel
    from jsonb_object_keys(coalesce(ny -> 'panelreferanser', '{}') || coalesce(gammel -> 'panelreferanser', '{}')) k(panel)
    where typ::text = 'infoside'
      and ny -> 'panelreferanser' -> k.panel is distinct from gammel -> 'panelreferanser' -> k.panel

    union all
    select coalesce(e.infoside_id, k.objekt_id), coalesce(k.panel, e.panel)
    from public.referansekoblinger k
    left join public.innholdselementer e on e.objekt_id = k.objekt_id and e.tilstand = k.tilstand
    where typ::text = 'referanse' and gammel is not null and k.tilstand = 'publisert' and k.referanse_id = objekt
  ) d
  join public.infosider s on s.objekt_id = d.side and s.tilstand = 'publisert'
  where d.del is not null and d.del <> 'fjernet'
$function$;

CREATE OR REPLACE FUNCTION intern.endring_rapport(p_agent text, p_migrasjon text, p_rapport jsonb)
 RETURNS uuid
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
  agent public.endringsagenter := intern.krev_agent(p_agent, p_migrasjon);
  endring uuid := nullif(current_setting('far.endring', true), '')::uuid;
  e public.innholdsendringer;
  ryddet jsonb;
begin
  if agent.art <> 'ki-agent' then
    raise exception 'Bare en KI-agent leverer rapporter, ikke «%».', p_agent using errcode = '22023';
  end if;
  if endring is null then
    raise notice 'Ingenting ble endret, så det føres ingen endring i loggen.';
    return null;
  end if;
  select * into e from public.innholdsendringer x where x.id = endring;
  if e.aktor = 'bruker' then
    raise exception 'Endringen er gjort av en bruker, ikke en agent.' using errcode = '22023';
  end if;
  if e.agent is not null and e.agent <> p_agent then
    raise exception 'Endringen er ført på «%», ikke «%». En agent oppgir seg med intern.endring_start før noe endres.', e.agent, p_agent
      using errcode = '22023';
  end if;
  if e.rapport is not null then
    raise exception 'Endringen har alt en rapport.' using errcode = '22023';
  end if;
  if e.migrasjon is not null and e.migrasjon <> p_migrasjon then
    raise exception 'Endringen hører til migrasjonen %, ikke %.', e.migrasjon, p_migrasjon using errcode = '22023';
  end if;

  ryddet := intern.kontroller_rapport(endring, p_rapport);
  update public.innholdsendringer x
  set agent = p_agent,
      migrasjon = p_migrasjon,
      oppsummering = ryddet ->> 'oppsummering',
      rapport = ryddet - 'oppsummering' - 'lenker',
      lenker = array(select distinct l from unnest(x.lenker || array(select jsonb_array_elements_text(coalesce(ryddet -> 'lenker', '[]'::jsonb)))) l order by l),
      deler_ved_rapport = intern.antall_deler(endring)
  where x.id = endring;
  return endring;
end;
$function$;

CREATE OR REPLACE FUNCTION intern.endring_som_system(p_agent text)
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
begin
  if not exists (select 1 from public.endringsagenter a where a.nokkel = p_agent and a.art = 'system') then
    raise exception '«%» er ikke en systemagent.', p_agent using errcode = '22023';
  end if;
  perform set_config('far.endring', '', true);
  perform set_config('far.endringsvalg', jsonb_build_object('agent', p_agent)::text, true);
end;
$function$;

CREATE OR REPLACE FUNCTION intern.endring_start(p_agent text, p_migrasjon text, p_oppsummering text, p_lenker text[] DEFAULT '{}'::text[])
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
  oppsummering text := btrim(regexp_replace(coalesce(p_oppsummering, ''), '\s+', ' ', 'g'));
begin
  perform intern.krev_agent(p_agent, p_migrasjon);
  if nullif(current_setting('far.endring', true), '') is not null then
    raise exception 'intern.endring_start må kalles før noe er endret i migrasjonen.' using errcode = '22023';
  end if;
  if char_length(oppsummering) not between 1 and 500 then
    raise exception 'Oppsummeringen må ha mellom 1 og 500 tegn.' using errcode = '22023';
  end if;
  if not intern.er_endringslenker(coalesce(p_lenker, '{}')) then
    raise exception 'Lenkene må være til en PR eller commit på GitHub.' using errcode = '22023';
  end if;
  perform set_config('far.endringsvalg', jsonb_build_object(
    'agent', p_agent, 'migrasjon', p_migrasjon, 'oppsummering', oppsummering, 'lenker', to_jsonb(coalesce(p_lenker, '{}'))
  )::text, true);
end;
$function$;

CREATE OR REPLACE FUNCTION intern.endringens_objekter(p_endring uuid)
 RETURNS TABLE(objekt_id uuid, type objekttype, fra integer, til integer, fra_innhold jsonb, til_innhold jsonb)
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  with deler as (
    select r.objekt_id, nullif(min(r.revisjon) - 1, 0) as fra, max(r.revisjon) as til
    from public.objektrevisjoner r
    where r.endring_id = p_endring
    group by r.objekt_id
  )
  select d.objekt_id, o.type, d.fra, d.til, f.innhold, t.innhold
  from deler d
  join public.redigerbare_objekter o on o.id = d.objekt_id
  join public.objektrevisjoner t on t.objekt_id = d.objekt_id and t.revisjon = d.til
  left join public.objektrevisjoner f on f.objekt_id = d.objekt_id and f.revisjon = d.fra
$function$;

CREATE OR REPLACE FUNCTION intern.endringens_seksjoner(p_endring uuid)
 RETURNS TABLE(seksjon text, art text)
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  with elementer as (
    select o.fra_innhold ->> 'panel' as fra, o.til_innhold ->> 'panel' as til,
      o.fra_innhold is distinct from o.til_innhold as ulik
    from intern.endringens_objekter(p_endring) o
    where o.type = 'innholdselement'
  ), sider as (
    select o.fra_innhold, o.til_innhold
    from intern.endringens_objekter(p_endring) o
    where o.type = 'infoside'
  )
  select til, 'nytt' from elementer
  where til <> 'fjernet' and (fra is null or fra = 'fjernet' or fra <> til)
  union
  select fra, 'fjernet' from elementer
  where fra is not null and fra <> 'fjernet' and (til = 'fjernet' or til <> fra)
  union
  select til, 'endret' from elementer
  where fra = til and til <> 'fjernet' and ulik
  union
  select p.panel, 'endret' from sider s
  cross join lateral (
    select jsonb_object_keys(coalesce(s.fra_innhold -> 'panelreferanser', '{}'::jsonb)) panel
    union
    select jsonb_object_keys(coalesce(s.til_innhold -> 'panelreferanser', '{}'::jsonb))
  ) p
  where s.fra_innhold -> 'panelreferanser' -> p.panel is distinct from s.til_innhold -> 'panelreferanser' -> p.panel
  union
  select 'identitet', 'endret' from sider s
  where s.fra_innhold is not null and s.fra_innhold ->> 'navn' is distinct from s.til_innhold ->> 'navn'
  union
  select 'bivirkninger', case when h.hendelse = 'bivirkning_trukket' then 'fjernet'
    when (h.data ->> 'erstatter')::boolean then 'endret' else 'nytt' end
  from public.innholdshendelser h
  where h.endring_id = p_endring and h.hendelse in ('bivirkning_importert', 'bivirkning_trukket')
$function$;

CREATE OR REPLACE FUNCTION intern.endringsdel(p_objekt uuid, p_type objekttype, p_fra integer, p_til integer, p_publisert boolean, p_fra_innhold jsonb, p_til_innhold jsonb)
 RETURNS jsonb
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$
  select jsonb_strip_nulls(jsonb_build_object(
    'objekt', p_objekt,
    'type', p_type,
    'fra', p_fra,
    'til', p_til,
    'publisert', p_publisert,
    'for', intern.kjennetegn(p_type, p_fra_innhold),
    'etter', intern.kjennetegn(p_type, p_til_innhold),
    'endret', case when p_fra_innhold is not null then intern.ulike_felt(p_fra_innhold, p_til_innhold) end,
    'data_endret', case when p_type = 'innholdselement' and p_fra_innhold is not null
      then intern.ulike_felt(p_fra_innhold -> 'data', p_til_innhold -> 'data') end,
    'referanser', case when p_type = 'innholdselement'
      then intern.listeendring(p_fra_innhold -> 'referanser', p_til_innhold -> 'referanser') end,
    'panelreferanser', case when p_type = 'infoside' then (
      select jsonb_object_agg(panel, intern.listeendring(p_fra_innhold -> 'panelreferanser' -> panel, p_til_innhold -> 'panelreferanser' -> panel))
      from (
        select jsonb_object_keys(coalesce(p_fra_innhold -> 'panelreferanser', '{}'::jsonb)) panel
        union
        select jsonb_object_keys(coalesce(p_til_innhold -> 'panelreferanser', '{}'::jsonb))
      ) p
      where p_fra_innhold -> 'panelreferanser' -> panel is distinct from p_til_innhold -> 'panelreferanser' -> panel) end
  ))
$function$;

CREATE OR REPLACE FUNCTION intern.endringsforslag_hendelser_varsle()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  f public.endringsforslag;
  mottakere uuid[];
  kategori public.varselkategori;
begin
  if new.art = 'konflikt_sett' then
    return null;
  end if;
  select * into f from public.endringsforslag e where e.id = new.forslag_id;

  if new.utfort_av = f.stilt_av and new.art in ('opprettet', 'presisering', 'kommentar', 'trukket') then
    kategori := 'forslag_til_behandling';
    select coalesce(array_agg(b), '{}') into mottakere
    from (
      select b from intern.forslagsbehandlere(f.ressurs_id) b
      where new.art = 'opprettet' or f.behandler_id is null
      union
      select f.behandler_id where new.art <> 'opprettet' and f.behandler_id is not null
    ) m(b)
    where b is distinct from new.utfort_av and intern.kan_behandle_forslag(f.ressurs_id, b);
  elsif new.art in ('tatt', 'kommentar', 'presisering_bedt', 'godkjent', 'avvist', 'innarbeidet') then
    kategori := 'mine_forslag';
    mottakere := array[f.stilt_av];
    if f.stilt_av is not distinct from new.utfort_av or not intern.kan_se_forslag(f.id, f.stilt_av) then
      return null;
    end if;
  else
    return null;
  end if;

  perform intern.varsle(
    mottakere,
    kategori,
    kategori::text || ':' || f.id::text,
    null,
    jsonb_build_object('kl', new.utfort_kl, 'av', new.utfort_av, 'forslag', f.id, 'art', new.art)
  );
  return null;
end;
$function$;

CREATE OR REPLACE FUNCTION intern.endringsrotter(p_side jsonb, p_admin boolean)
 RETURNS SETOF uuid
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  select s.objekt_id from public.infosider s
  where p_side ? 'stoff' and s.slug = p_side ->> 'stoff' and (p_admin or s.tilstand = 'publisert')
  union
  select s.objekt_id from public.infosider s
  where (p_side ->> 'stoffregister')::boolean is true and (p_admin or s.tilstand = 'publisert')
  union
  select r.objekt_id from public.intervallregelsett r
  where r.analyttkode in (select jsonb_array_elements_text(coalesce(p_side -> 'analyttkoder', '[]'::jsonb)))
    and (p_admin or r.tilstand = 'publisert')
    and r.fagmiljo_id = intern.arbeidsfagmiljo((select auth.uid()))
  union
  select a.objekt_id from public.laboratorieanalytter a
  where a.kode in (select jsonb_array_elements_text(coalesce(p_side -> 'analyttkoder', '[]'::jsonb)))
    and (p_admin or a.tilstand = 'publisert')
    and a.fagmiljo_id = intern.arbeidsfagmiljo((select auth.uid()))
  union
  select r.objekt_id from public.scenarioregelsett r
  where r.modul in (select jsonb_array_elements_text(coalesce(p_side -> 'moduler', '[]'::jsonb)))
    and (p_admin or r.tilstand = 'publisert')
    and r.fagmiljo_id = intern.arbeidsfagmiljo((select auth.uid()))
  union
  select r.objekt_id from public.thc_regelsett r
  where (p_side ->> 'thc')::boolean is true and (p_admin or r.tilstand = 'publisert')
    and r.fagmiljo_id = intern.arbeidsfagmiljo((select auth.uid()))
$function$;

CREATE OR REPLACE FUNCTION intern.enhetsvarsel_klokke()
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if intern.enhetsvarsler_klare() then
    perform intern.chatvarsel_vekk();
  end if;
  if extract(minute from now()) = 0 then
    perform intern.rydd_jobblogg();
  end if;
end;
$function$;

CREATE OR REPLACE FUNCTION intern.enhetsvarsel_oppbevaring()
 RETURNS interval
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$ select interval '1 day' $function$;

CREATE OR REPLACE FUNCTION intern.enhetsvarsel_prefiks(prefiks text)
 RETURNS text
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$ select replace(replace(replace(prefiks, '\', '\\'), '%', '\%'), '_', '\_') || '%' $function$;

CREATE OR REPLACE FUNCTION intern.enhetsvarsel_tillatt(v intern.enhetsvarsler)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select intern.varsel_tillatt(v.formal, v.bruker_id, v.nokkel, v.data, v.fagmiljo_id)
$function$;

CREATE OR REPLACE FUNCTION intern.enhetsvarselsvar(utfall jsonb)
 RETURNS TABLE(id uuid, versjon integer, endepunkt text, svar text)
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$
  select x.id, x.versjon, x.endepunkt, x.svar
  from jsonb_to_recordset(enhetsvarselsvar.utfall) as x(id uuid, versjon integer, endepunkt text, svar text)
  where x.svar in ('sendt', 'hoppet', 'feil', 'borte', 'stoppet') and x.id is not null and x.endepunkt is not null
$function$;

CREATE OR REPLACE FUNCTION intern.enhetsvarselvalg_pa(formal text, bruker uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select coalesce(
    (select true from intern.enhetsvarselformal f where f.formal = enhetsvarselvalg_pa.formal and f.obligatorisk),
    (select v.pa from public.enhetsvarselvalg v where v.bruker_id = enhetsvarselvalg_pa.bruker and v.formal = enhetsvarselvalg_pa.formal),
    (select f.standard from intern.enhetsvarselformal f where f.formal = enhetsvarselvalg_pa.formal),
    false
  )
$function$;

CREATE OR REPLACE FUNCTION intern.enhetsvarsler_klare()
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select exists (
    select 1 from intern.enhetsvarsler v
    where v.ferdig_kl is null and v.neste_kl <= now() and v.kl <= now() and v.senest_kl >= now()
      and v.forsok < intern.chatvarsel_maks_forsok()
  )
$function$;

CREATE OR REPLACE FUNCTION intern.enhetsvarsler_sti()
 RETURNS text
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$ select '^#/[A-Za-z0-9_./-]*$' $function$;

CREATE OR REPLACE FUNCTION intern.epost_bekreftet(bruker uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select exists (
    select 1 from intern.epostbekreftelser b
    join auth.users u on u.id = b.bruker_id
    where b.bruker_id = epost_bekreftet.bruker and b.epost = lower(u.email)
  )
$function$;

CREATE OR REPLACE FUNCTION intern.epost_normalisert(raatekst text)
 RETURNS text
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$ select lower(btrim(coalesce(raatekst, ''))) $function$;

CREATE OR REPLACE FUNCTION intern.epostoverforing_plan()
 RETURNS TABLE(bruker_id uuid, brukernavn text, gammel_epost text, ny_epost text, avvik text)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  with kandidater as (
    select p.id, p.username, lower(u.email) as gammel, p.username || '@' || intern.ous_domene() as ny, u.email_change
    from public.profiles p
    join auth.users u on u.id = p.id
    where lower(split_part(u.email, '@', 2)) = public.intern_auth_domene()
      and not intern.er_teknisk_konto(p.id)
      and exists (
        select 1 from public.medlemskap m
        join public.fagmiljoer f on f.id = m.fagmiljo_id
        where m.bruker_id = p.id and not f.testmiljo
      )
  )
  select k.id, k.username, k.gammel, k.ny,
    case
      when k.gammel <> k.username || '@' || public.intern_auth_domene() then 'den interne adressen svarer ikke til brukernavnet'
      when not public.epost_er_gyldig(k.ny) then 'adressen er ikke gyldig'
      when coalesce(k.email_change, '') <> '' then 'kontoen har en adresseendring som venter'
      when exists (select 1 from auth.users o where lower(o.email) = k.ny and o.id <> k.id) then 'adressen er i bruk av en annen konto'
      when exists (select 1 from public.kontoreservasjoner r where r.epost = k.ny) then 'adressen er reservert for en ny konto'
      when exists (select 1 from intern.epostoverforinger e where e.bruker_id = k.id) then 'kontoen er overført før'
    end
  from kandidater k
  order by k.username
$function$;

CREATE OR REPLACE FUNCTION intern.er_diskusjonsside(side text)
 RETURNS boolean
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$
  select char_length(side) <= 220 and (
    side ~ '^(stoff|fortolkning|register):[a-z0-9]+(-[a-z0-9]+)*$'
    or side ~ '^(gruppe|personal):[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
  )
$function$;

CREATE OR REPLACE FUNCTION intern.er_eget_medlem_i(fagmiljo uuid, bruker uuid DEFAULT auth.uid())
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  return er_eget_medlem_i.fagmiljo is not null and er_eget_medlem_i.bruker is not null and exists (
    select 1
    from public.medlemskap m
    join public.fagmiljoer f on f.id = m.fagmiljo_id
    where m.bruker_id = er_eget_medlem_i.bruker
      and m.fagmiljo_id = er_eget_medlem_i.fagmiljo
      and m.status = 'aktiv'
      and f.status = 'aktiv'
  );
end
$function$;

CREATE OR REPLACE FUNCTION intern.er_endringslenker(p_lenker text[])
 RETURNS boolean
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$
  select coalesce(cardinality(p_lenker), 0) <= 20 and coalesce(bool_and(
    char_length(l) <= 300
    and l ~ '^https://github\.com/[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+/(pull/[0-9]+|commit/[0-9a-f]{7,40})$'
  ), true)
  from unnest(p_lenker) l
$function$;

CREATE OR REPLACE FUNCTION intern.er_fortolkning(typ objekttype)
 RETURNS boolean
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$
  select typ::text in ('kommentar', 'intervallregelsett', 'scenarioregelsett', 'thc_regelsett')
$function$;

CREATE OR REPLACE FUNCTION intern.er_gruppesymbolemoji(verdi text)
 RETURNS boolean
 LANGUAGE sql
 IMMUTABLE PARALLEL SAFE STRICT
 SET search_path TO ''
AS $function$
  select verdi ~ '^(?:[\u00A9\u00AE\u203C\u2049\u2122\u2139\u2190-\u21FF\u2300-\u23FF\u24C2\u25A0-\u2775\u2794-\u27BF\u2934\u2935\u2B00-\u2BFF\u3030\u303D\u3297\u3299\U0001F000-\U0001F0FF\U0001F200-\U0001FAFF][\uFE0E\uFE0F\U0001F3FB-\U0001F3FF]{0,2}(?:\u200D[\u00A9\u00AE\u203C\u2049\u2122\u2139\u2190-\u21FF\u2300-\u23FF\u24C2\u25A0-\u2775\u2794-\u27BF\u2934\u2935\u2B00-\u2BFF\u3030\u303D\u3297\u3299\U0001F000-\U0001F0FF\U0001F200-\U0001FAFF][\uFE0E\uFE0F\U0001F3FB-\U0001F3FF]{0,2}){0,3}(?:[\U000E0020-\U000E007E]{1,8}\U000E007F)?|[\U0001F1E6-\U0001F1FF]{2})$'
$function$;

CREATE OR REPLACE FUNCTION intern.er_lokal_admin_i(fagmiljo uuid, bruker uuid DEFAULT auth.uid())
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select er_lokal_admin_i.fagmiljo is not null and er_lokal_admin_i.bruker is not null and (
    er_lokal_admin_i.fagmiljo in (select intern.administrerte_fagmiljoer(er_lokal_admin_i.bruker))
    or intern.er_systemarkitekt(er_lokal_admin_i.bruker)
  )
$function$;

CREATE OR REPLACE FUNCTION intern.er_medlem_i(fagmiljo uuid, bruker uuid DEFAULT auth.uid())
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  return er_medlem_i.fagmiljo is not null and er_medlem_i.bruker is not null and (
    exists (
      select 1
      from public.medlemskap m
      join public.fagmiljoer f on f.id = m.fagmiljo_id
      where m.bruker_id = er_medlem_i.bruker
        and m.fagmiljo_id = er_medlem_i.fagmiljo
        and m.status = 'aktiv'
        and f.status = 'aktiv'
    )
    or intern.er_systemarkitekt(er_medlem_i.bruker)
  );
end
$function$;

CREATE OR REPLACE FUNCTION intern.er_ressurstype(type objekttype)
 RETURNS boolean
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$
  select coalesce(er_ressurstype.type::text in ('infoside', 'intervallregelsett', 'scenarioregelsett', 'thc_regelsett'), false)
$function$;

CREATE OR REPLACE FUNCTION intern.er_stillingsnavn(navn text)
 RETURNS boolean
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$
  select er_stillingsnavn.navn is not null
    and er_stillingsnavn.navn = btrim(regexp_replace(er_stillingsnavn.navn, '\s+', ' ', 'g'))
    and char_length(er_stillingsnavn.navn) between 1 and 60
$function$;

CREATE OR REPLACE FUNCTION intern.er_systemarkitekt(bruker uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  return exists (
    select 1 from public.systemroller s
    where s.bruker_id = er_systemarkitekt.bruker
      and s.rolle = 'systemarkitekt'
      and s.tilbakekalt_kl is null
  );
end
$function$;

CREATE OR REPLACE FUNCTION intern.er_teknisk_konto(bruker uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$ select exists (select 1 from intern.tekniske_kontoer t where t.bruker_id = er_teknisk_konto.bruker) $function$;

CREATE OR REPLACE FUNCTION intern.erstatt_enhetsvarsler(formal text, prefiks text, varsler jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  avlyst integer;
  planlagt integer;
begin
  if coalesce(char_length(prefiks), 0) = 0 then
    raise exception 'Prefikset kan ikke være tomt.' using errcode = '22023';
  end if;
  if jsonb_typeof(varsler) is distinct from 'array' then
    raise exception 'Varslene må være en liste.' using errcode = '22023';
  end if;
  if exists (
    select 1 from jsonb_array_elements(varsler) e
    where not coalesce(e ->> 'nokkel' like intern.enhetsvarsel_prefiks(prefiks), false)
  ) then
    raise exception 'Alle nøklene må begynne med prefikset.' using errcode = '22023';
  end if;

  delete from intern.enhetsvarsler v
  where v.formal = erstatt_enhetsvarsler.formal
    and v.nokkel like intern.enhetsvarsel_prefiks(erstatt_enhetsvarsler.prefiks)
    and v.ferdig_kl is null
    and not exists (
      select 1 from jsonb_array_elements(varsler) e
      where e ->> 'nokkel' = v.nokkel and (e ->> 'bruker')::uuid = v.bruker_id
    );
  get diagnostics avlyst = row_count;
  planlagt := intern.planlegg_enhetsvarsler(erstatt_enhetsvarsler.formal, erstatt_enhetsvarsler.varsler);
  return jsonb_build_object('planlagt', planlagt, 'avlyst', avlyst);
end;
$function$;

CREATE OR REPLACE FUNCTION intern.fagmiljo_chat()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform intern.sikre_fagmiljochat(new);
  return null;
end
$function$;

CREATE OR REPLACE FUNCTION intern.fagmiljo_startport()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
begin
  if new.apent_for_medlemmer
     and (tg_op = 'INSERT' or not old.apent_for_medlemmer)
     and current_setting('ousfar.startport', true) is distinct from new.nokkel then
    raise exception 'Fagmiljøet «%» kan bare åpnes for medlemmer gjennom startporten S2, i en egen godkjent migrasjon.', new.navn
      using errcode = '42501';
  end if;
  return new;
end;
$function$;

CREATE OR REPLACE FUNCTION intern.fagmiljoreferanse(f fagmiljoer)
 RETURNS jsonb
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$
  select jsonb_build_object(
    'id', f.id, 'nokkel', f.nokkel, 'navn', f.navn,
    'standard', f.standard, 'apent', f.apent_for_medlemmer, 'ikon', f.ikon
  )
$function$;

CREATE OR REPLACE FUNCTION intern.fersk_innlogging(bruker uuid, krav jsonb)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select intern.fersk_innlogging_med(
    fersk_innlogging.bruker, krav, array['otp', 'passkey'],
    (select f.fersk from intern.nokkelregistrering_frister() f)
  )
$function$;

CREATE OR REPLACE FUNCTION intern.fersk_innlogging_med(bruker uuid, krav jsonb, metoder text[], frist interval)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select fersk_innlogging_med.bruker is not null
    and intern.epost_bekreftet(fersk_innlogging_med.bruker)
    and exists (
      select 1 from auth.users u
      where u.id = fersk_innlogging_med.bruker
        and lower(u.email) = lower(krav ->> 'email')
    )
    and intern.okt_gjelder(fersk_innlogging_med.bruker, krav)
    and exists (
      select 1
      from jsonb_array_elements(
        case when jsonb_typeof(krav -> 'amr') = 'array' then krav -> 'amr' else '[]'::jsonb end
      ) a
      where a ->> 'method' = any (fersk_innlogging_med.metoder)
        and jsonb_typeof(a -> 'timestamp') = 'number'
        and to_timestamp((a ->> 'timestamp')::double precision) >= now() - fersk_innlogging_med.frist
    )
$function$;

CREATE OR REPLACE FUNCTION intern.fest_kontrollert_kl()
 RETURNS timestamp with time zone
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  select max(s.avsluttet_kl) from legemiddeldata.synkroniseringer s
  where s.kilde = 'FEST' and s.status in ('fullfort', 'uendret')
$function$;

CREATE OR REPLACE FUNCTION intern.festkoblingsdata(p_fest jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
declare
  ider text[];
  status text := nullif(btrim(coalesce(p_fest ->> 'status', '')), '');
  begrunnelse text := nullif(btrim(regexp_replace(coalesce(p_fest ->> 'begrunnelse', ''), '\s+', ' ', 'g')), '');
begin
  if p_fest is null or jsonb_typeof(p_fest) <> 'object' then
    raise exception '`fest` må være et objekt: {fest_id: [...]} eller {status, begrunnelse}.' using errcode = '22023';
  end if;
  if p_fest ? 'fest_id' then
    if status is not null then
      raise exception '`fest` har enten fest_id eller status, ikke begge.' using errcode = '22023';
    end if;
    if jsonb_typeof(p_fest -> 'fest_id') = 'string' then
      ider := array[p_fest ->> 'fest_id'];
    elsif jsonb_typeof(p_fest -> 'fest_id') = 'array' then
      ider := array(select jsonb_array_elements_text(p_fest -> 'fest_id'));
    else
      raise exception '`fest.fest_id` er en FEST-ID eller en liste med dem.' using errcode = '22023';
    end if;
    return jsonb_build_object('virkestoff', intern.festvirkestoff(ider));
  end if;
  if coalesce(status, '') not in ('ingen_i_fest', 'trenger_vurdering') then
    raise exception '`fest.status` er ingen_i_fest eller trenger_vurdering, eller oppgi fest_id.' using errcode = '22023';
  end if;
  if begrunnelse is null or char_length(begrunnelse) > 1000 then
    raise exception '`fest.begrunnelse` kreves, høyst 1000 tegn.' using errcode = '22023';
  end if;
  return jsonb_build_object('virkestoff', '[]'::jsonb, 'vurdering', jsonb_build_object('status', status, 'begrunnelse', begrunnelse));
end;
$function$;

CREATE OR REPLACE FUNCTION intern.festtilstand(p_side uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
declare
  k jsonb;
  treff jsonb;
begin
  if not exists (select 1 from public.infosider s where s.objekt_id = p_side and s.tilstand = 'publisert') then
    return null;
  end if;
  select e.data into k from public.innholdselementer e
  where e.infoside_id = p_side and e.tilstand = 'publisert' and e.elementtype = 'legemiddelkobling' and e.panel <> 'fjernet'
  limit 1;
  if k is null then
    return jsonb_build_object('status', 'ikke_vurdert', 'virkestoff', '[]'::jsonb);
  end if;
  if jsonb_array_length(coalesce(k -> 'virkestoff', '[]')) = 0 then
    return jsonb_build_object(
      'status', coalesce(k -> 'vurdering' ->> 'status', 'ikke_vurdert'),
      'begrunnelse', k -> 'vurdering' -> 'begrunnelse',
      'virkestoff', '[]'::jsonb);
  end if;
  treff := intern.virkestofftreff(null, array(select x ->> 'fest_id' from jsonb_array_elements(k -> 'virkestoff') x), 10, true);
  return jsonb_build_object(
    'status', case when coalesce((select sum((t ->> 'preparater')::integer) from jsonb_array_elements(treff) t), 0) > 0
      then 'koblet' else 'koblet_uten_preparater' end,
    'virkestoff', coalesce((
      select jsonb_agg(jsonb_build_object(
        'fest_id', x ->> 'fest_id',
        'navn', x -> 'navn',
        'preparater', coalesce((t ->> 'preparater')::integer, 0),
        'utgatt', coalesce((t ->> 'utgatt')::boolean, true)) order by x.n)
      from jsonb_array_elements(k -> 'virkestoff') with ordinality as x(x, n)
      left join lateral (select t from jsonb_array_elements(treff) t where t ->> 'id' = x ->> 'fest_id') tt on true), '[]'::jsonb));
end;
$function$;

CREATE OR REPLACE FUNCTION intern.festvirkestoff(p_ider text[])
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
declare
  id text;
  v record;
  moder text;
  ut jsonb := '[]';
begin
  if coalesce(cardinality(p_ider), 0) = 0 or cardinality(p_ider) > 10 then
    raise exception 'En kobling har fra ett til ti virkestoff.' using errcode = '22023';
  end if;
  if (select count(distinct x) from unnest(p_ider) x) <> cardinality(p_ider) then
    raise exception 'Det samme virkestoffet står flere ganger i koblingen.' using errcode = '22023';
  end if;
  foreach id in array p_ider loop
    if id is null or id !~ '^ID_[0-9A-F]{8}-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{12}$' then
      raise exception '«%» er ingen FEST-ID for et virkestoff (ID_ og en GUID med store bokstaver).', id using errcode = '22023';
    end if;
    select x.fest_id, x.navn, x.utgatt_kl into v from legemiddeldata.virkestoff x where x.fest_id = id;
    if v.fest_id is null then
      raise exception 'Virkestoffet % finnes ikke i FEST-kopien.', id using errcode = '22023';
    end if;
    if v.utgatt_kl is not null then
      raise exception 'Virkestoffet % (%) er utgått fra FEST.', v.navn, id using errcode = '22023';
    end if;
    select string_agg(m.navn || ' (' || m.fest_id || ')', ', ' order by m.navn) into moder
    from legemiddeldata.virkestoff m where m.data -> 'salter' ? id and m.utgatt_kl is null;
    if moder is not null then
      raise exception '% (%) er et salt eller en ester av %. Koble moderstoffet; saltene følger med.', v.navn, id, moder using errcode = '22023';
    end if;
    ut := ut || jsonb_build_array(jsonb_build_object('fest_id', v.fest_id, 'navn', v.navn));
  end loop;
  return ut;
end;
$function$;

CREATE OR REPLACE FUNCTION intern.fjern_stoff(stoff text, bruker uuid)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  side uuid;
  sidenavn text;
  objekter uuid[];
  tekster text[];
begin
  select s.objekt_id, s.navn into side, sidenavn
  from public.infosider s
  where s.slug = fjern_stoff.stoff
  order by (s.tilstand = 'publisert') desc
  limit 1;

  if side is not null then
    perform 1 from public.redigerbare_objekter o where o.id = side for update;
    objekter := array[side] || coalesce(
      (select array_agg(distinct e.objekt_id) from public.innholdselementer e where e.infoside_id = side),
      '{}'
    );
    tekster := (select array_agg(o::text) from unnest(objekter) o);

    -- Det som skal kunne gjenopprettes, må finnes: står noen av objektene i
    -- historikken til noe annet, blir siden liggende.
    if exists (
      select 1
      from public.objektrevisjoner r
      cross join unnest(tekster) t(id)
      where r.objekt_id <> all (objekter)
        and strpos(r.innhold::text, t.id) > 0
    ) then
      raise exception 'Fagsiden kan ikke slettes for godt, fordi noe annet i historikken peker på den. Den blir liggende i papirkurven.'
        using errcode = '22023';
    end if;

    begin
      insert into public.slettede_stoffsider (stoff, navn, objekt_id, objekter, slettet_av)
      values (fjern_stoff.stoff, sidenavn, side, cardinality(objekter), bruker);

      delete from public.varsler v where v.gruppe = 'favoritter:' || side::text;

      delete from bivirkninger.bivirkninger b
      using bivirkninger.kilder k
      where b.kilde = k.id and k.infoside = side;
      delete from bivirkninger.kontekster x
      using bivirkninger.kilder k
      where x.kilde = k.id and k.infoside = side;
      delete from bivirkninger.kilder k where k.infoside = side;

      perform set_config('intern.sletter_stoffside', array_to_string(tekster, ','), true);
      delete from public.objektpubliseringer p where p.objekt_id = any (objekter);
      delete from public.objekttilstander t where t.objekt_id = any (objekter);
      delete from public.objektrevisjoner r where r.objekt_id = any (objekter);
      delete from public.redigerbare_objekter o where o.id = any (objekter);
      perform set_config('intern.sletter_stoffside', '', true);
    exception when foreign_key_violation then
      raise exception 'Fagsiden kan ikke slettes for godt, fordi noe annet peker på den. Den blir liggende i papirkurven.'
        using errcode = '22023';
    end;
  end if;

  delete from public.diskusjoner d where d.side = 'stoff:' || fjern_stoff.stoff;
  delete from public.diskusjonskategorier k where k.side = 'stoff:' || fjern_stoff.stoff;
  delete from public.stoffavoritter f where f.stoff = fjern_stoff.stoff;
  delete from public.stoffplasseringer p where p.stoff = fjern_stoff.stoff;
  insert into public.stoffstatus (stoff, status, endret_av)
  values (fjern_stoff.stoff, 'fjernet', bruker)
  on conflict on constraint stoffstatus_pkey do update set status = 'fjernet', endret_av = excluded.endret_av, endret_kl = now();

  return coalesce(cardinality(objekter), 0);
end;
$function$;

CREATE OR REPLACE FUNCTION intern.fjern_tilgangsnokler(bruker uuid, grunn text)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  antall integer;
begin
  if nullif(btrim(grunn), '') is null then
    raise exception 'Oppgi en grunn.' using errcode = '22023';
  end if;
  perform set_config('ousfar.tilgangsgrunn', grunn, true);
  perform set_config('nanomol.behold_okt', '', true);
  delete from intern.nokkelgodkjenninger g where g.bruker_id = fjern_tilgangsnokler.bruker;
  delete from intern.nokkelregistreringer r where r.bruker_id = fjern_tilgangsnokler.bruker;
  delete from auth.webauthn_credentials c where c.user_id = fjern_tilgangsnokler.bruker;
  get diagnostics antall = row_count;
  -- Alle nøkkeløktene, også når ingen nøkler er igjen (eieren kan ha fjernet
  -- den siste selv, og økten som gjorde det, står ellers).
  perform intern.slett_nokkeloekter(fjern_tilgangsnokler.bruker, null);
  perform set_config('ousfar.tilgangsgrunn', '', true);
  return antall;
end;
$function$;

CREATE OR REPLACE FUNCTION intern.fjern_tilgangsnokler_ved_ny_adresse()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  grunn text := intern.tilgangsgrunn();
begin
  delete from intern.nokkelregistreringer r where r.bruker_id = new.id;
  delete from intern.nokkelgodkjenninger g where g.bruker_id = new.id;
  -- Grunnen i loggen for nøklene, og bare for dem.
  perform set_config('ousfar.tilgangsgrunn', coalesce(grunn, 'Ny e-postadresse'), true);
  delete from auth.webauthn_credentials c where c.user_id = new.id;
  perform set_config('ousfar.tilgangsgrunn', coalesce(grunn, ''), true);
  return null;
end;
$function$;

CREATE OR REPLACE FUNCTION intern.fjerner_tekst()
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
begin
  return coalesce(current_setting('intern.fjerner_tekst', true), '') = 'on';
end;
$function$;

CREATE OR REPLACE FUNCTION intern.flytt_fortolkningsfagmiljo()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  case (select o.type from public.redigerbare_objekter o where o.id = new.objekt_id)
    when 'laboratorieanalytt' then
      update public.laboratorieanalytter t set fagmiljo_id = null where t.objekt_id = new.objekt_id;
    when 'intervallregelsett' then
      update public.intervallregelsett t set fagmiljo_id = null where t.objekt_id = new.objekt_id;
    when 'scenarioregelsett' then
      update public.scenarioregelsett t set fagmiljo_id = null where t.objekt_id = new.objekt_id;
      update public.scenarioanalytter t set fagmiljo_id = null where t.objekt_id = new.objekt_id;
    when 'thc_regelsett' then
      update public.thc_regelsett t set fagmiljo_id = null where t.objekt_id = new.objekt_id;
    else
      null;
  end case;
  if intern.kommentarer_paa_tvers(new.objekt_id) > 0 then
    raise exception 'Flyttingen ville latt et regelsett bruke kommentarer fra et annet fagmiljø. Flytt regelsettet og kommentarene sammen.'
      using errcode = '42501';
  end if;
  return null;
end;
$function$;

CREATE OR REPLACE FUNCTION intern.flyttall(p_innhold jsonb, p_felt text)
 RETURNS double precision
 LANGUAGE plpgsql
 IMMUTABLE
 SET search_path TO ''
AS $function$
begin
  if jsonb_typeof(p_innhold -> p_felt) is distinct from 'number' then
    raise exception 'Feltet % må være et tall.', p_felt using errcode = '22023';
  end if;
  return (p_innhold ->> p_felt)::double precision;
end;
$function$;

CREATE OR REPLACE FUNCTION intern.for_stilling(bruker uuid, stilling uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  dag date := intern.stillingsdag();
  forrige uuid;
begin
  select h.stilling_id into forrige
  from intern.stillingshistorikk h
  where h.bruker_id = for_stilling.bruker and (h.fra is null or h.fra < dag)
  order by h.fra desc nulls last
  limit 1;
  if forrige is not distinct from for_stilling.stilling then
    delete from intern.stillingshistorikk h where h.bruker_id = for_stilling.bruker and h.fra = dag;
  else
    insert into intern.stillingshistorikk as h (bruker_id, fra, stilling_id, endret_kl, endret_av)
    values (for_stilling.bruker, dag, for_stilling.stilling, now(), (select auth.uid()))
    on conflict on constraint stillingshistorikk_en_per_dag do update
    set stilling_id = excluded.stilling_id, endret_kl = excluded.endret_kl, endret_av = excluded.endret_av;
  end if;
end;
$function$;

CREATE OR REPLACE FUNCTION intern.foresporselsfelt(p_navn text)
 RETURNS text
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
begin
  return nullif(btrim(nullif(current_setting('request.headers', true), '')::jsonb ->> p_navn), '');
exception when others then
  return null;
end;
$function$;

CREATE OR REPLACE FUNCTION intern.forsidevarsler(kategorier varselkategori[], bare_uleste boolean, etter_kategori boolean DEFAULT false)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select coalesce(jsonb_agg(intern.varselsvar(v.rad, v.hendelser) order by v.nr), '[]'::jsonb)
  from (
    select k.rad, k.hendelser, row_number() over (order by k.nr) as nr
    from (
      select x as rad, intern.varselhendelser(x.hendelser) as hendelser,
        row_number() over (
          order by x.lest_kl is not null,
            case when etter_kategori then array_position(forsidevarsler.kategorier, x.kategori) end,
            x.oppdatert_kl desc, x.id
        ) as nr
      from public.varsler x
      where x.mottaker_id = (select auth.uid())
        and x.kategori = any (forsidevarsler.kategorier)
        and x.arkivert_kl is null
        and (x.lest_kl is null or (not bare_uleste and x.lest_kl > now() - intern.varselfrist()))
        and (x.fagmiljo_id is null or x.fagmiljo_id = intern.arbeidsfagmiljo((select auth.uid())))
        and intern.kan_lese_rekkevidde(x.omfang, x.fagmiljo_id, x.gruppe_id)
      order by nr
      -- Noen få ekstra, fordi et varsel uten hendelser som kan vises, faller bort.
      limit 12
    ) k
    where jsonb_array_length(k.hendelser) > 0
    order by k.nr
    limit 3
  ) v
$function$;

CREATE OR REPLACE FUNCTION intern.forslag_i_ko(f endringsforslag, synlige uuid[])
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select jsonb_build_object(
    'id', f.id,
    'status', f.status,
    'ressurs', intern.ressursbeskrivelse(f.ressurs_id),
    'element_id', f.element_id,
    'sted', f.sted,
    'sammendrag', left(f.forslag, 280),
    'stilt_av', intern.forslagsperson(f.stilt_av, (select auth.uid()), forslag_i_ko.synlige),
    'opprettet_kl', f.opprettet_kl,
    'oppdatert_kl', f.oppdatert_kl,
    'behandler_er_meg', f.behandler_id is not distinct from (select auth.uid()),
    'har_behandler', f.behandler_id is not null,
    'uten_redaktor', not exists (select 1 from intern.ressursens_redaktorer(f.ressurs_id)),
    'endret_siden', (
      select coalesce((k ->> 'endret_siden')::boolean, false) or coalesce((k ->> 'side_endret_siden')::boolean, false)
      from intern.forslagskonflikt(f.id) k
    )
  )
$function$;

CREATE OR REPLACE FUNCTION intern.forslagsbehandlere(ressurs uuid)
 RETURNS SETOF uuid
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  with redaktorer as (
    select r as bruker from intern.ressursens_redaktorer(forslagsbehandlere.ressurs) r
    where intern.har_aktivt_medlemskap(r)
  )
  select bruker from redaktorer
  union
  select k.bruker
  from (
    -- Kandidatene: de aktive medlemmene, og systemarkitektene, som har
    -- myndighet også uten medlemskap (`intern.har_aktivt_medlemskap`).
    select m.bruker_id as bruker from public.medlemskap m where m.status = 'aktiv'
    union
    select s.bruker_id from public.systemroller s where s.rolle = 'systemarkitekt' and s.tilbakekalt_kl is null
  ) k
  where not exists (select 1 from redaktorer)
    and intern.har_ressursmyndighet(forslagsbehandlere.ressurs, k.bruker)
$function$;

CREATE OR REPLACE FUNCTION intern.forslagskilder(kilder jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  kilde jsonb;
  tekst text;
  lenke text;
  referanse uuid;
  svar jsonb := '[]'::jsonb;
begin
  if kilder is null or kilder = 'null'::jsonb then
    return svar;
  end if;
  if jsonb_typeof(kilder) <> 'array' then
    raise exception 'Kildene må være en liste.' using errcode = '22023';
  end if;
  if jsonb_array_length(kilder) > 10 then
    raise exception 'Et forslag kan ha høyst ti kilder.' using errcode = '22023';
  end if;
  for kilde in select k from jsonb_array_elements(kilder) k loop
    if jsonb_typeof(kilde) <> 'object' then
      raise exception 'En kilde har feil form.' using errcode = '22023';
    end if;
    tekst := nullif(btrim(case when jsonb_typeof(kilde -> 'tekst') = 'string' then kilde ->> 'tekst' end), '');
    lenke := nullif(btrim(case when jsonb_typeof(kilde -> 'lenke') = 'string' then kilde ->> 'lenke' end), '');
    referanse := null;
    if char_length(tekst) > 500 then
      raise exception 'Teksten til en kilde kan være høyst 500 tegn.' using errcode = '22023';
    end if;
    if lenke is not null and (char_length(lenke) > 2000 or lenke !~* '^https://[^[:space:]]+$') then
      raise exception 'En lenke må begynne med https:// og kan ikke ha mellomrom.' using errcode = '22023';
    end if;
    if jsonb_typeof(kilde -> 'referanse') = 'string' then
      begin
        referanse := (kilde ->> 'referanse')::uuid;
      exception when invalid_text_representation then
        raise exception 'Fant ikke referansen.' using errcode = '22023';
      end;
      if not exists (
        select 1
        from public.redigerbare_objekter o
        join public.objekttilstander t on t.objekt_id = o.id and t.tilstand = 'publisert'
        where o.id = referanse and o.type = 'referanse' and intern.kan_lese_objekt(o.id)
      ) then
        raise exception 'Fant ikke referansen.' using errcode = '22023';
      end if;
    elsif kilde ? 'referanse' and kilde -> 'referanse' <> 'null'::jsonb then
      raise exception 'Fant ikke referansen.' using errcode = '22023';
    end if;
    if tekst is null and lenke is null and referanse is null then
      raise exception 'En kilde må ha en tekst, en lenke eller en referanse.' using errcode = '22023';
    end if;
    svar := svar || jsonb_build_array(jsonb_strip_nulls(jsonb_build_object('tekst', tekst, 'lenke', lenke, 'referanse', referanse)));
  end loop;
  return svar;
end;
$function$;

CREATE OR REPLACE FUNCTION intern.forslagskonflikt(forslag uuid, med_utkast boolean DEFAULT false)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  f public.endringsforslag;
  mal uuid;
  typ public.objekttype;
  publisert integer;
  siste_side integer;
  utkast_endret boolean;
begin
  select * into f from public.endringsforslag x where x.id = forslagskonflikt.forslag;
  if not found then
    return null;
  end if;
  mal := coalesce(f.element_id, f.ressurs_id);
  select o.type into typ from public.redigerbare_objekter o where o.id = f.ressurs_id;
  select t.revisjon into publisert from public.objekttilstander t where t.objekt_id = mal and t.tilstand = 'publisert';
  if typ = 'infoside' then
    select max(v.nr) into siste_side from public.sideversjoner v where v.infoside = f.ressurs_id;
  end if;
  if forslagskonflikt.med_utkast then
    select exists (
      select 1
      from public.objekttilstander u
      left join public.objekttilstander p on p.objekt_id = u.objekt_id and p.tilstand = 'publisert'
      where u.tilstand = 'utkast'
        and u.revisjon is distinct from p.revisjon
        and (
          u.objekt_id = mal
          or (f.element_id is null and typ = 'infoside'
              and u.objekt_id in (select e.objekt_id from public.innholdselementer e
                                  where e.infoside_id = f.ressurs_id and e.tilstand = 'utkast'))
        )
    ) into utkast_endret;
  end if;
  return jsonb_build_object(
    'grunnrevisjon', f.grunnrevisjon,
    'publisert_revisjon', publisert,
    'endret_siden', publisert is distinct from f.grunnrevisjon,
    'sideversjon', f.sideversjon,
    'publisert_sideversjon', siste_side,
    'side_endret_siden', f.sideversjon is not null and siste_side is distinct from f.sideversjon,
    'utkast_endret', utkast_endret
  );
end;
$function$;

CREATE OR REPLACE FUNCTION intern.forslagsovergang(forslag uuid, fra text[], til text, art text, tekst text DEFAULT NULL::text, data jsonb DEFAULT '{}'::jsonb)
 RETURNS endringsforslag
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  rad public.endringsforslag;
  ren text := nullif(btrim(forslagsovergang.tekst), '');
begin
  select * into rad from public.endringsforslag f where f.id = forslagsovergang.forslag for update;
  if not found then
    raise exception 'Fant ikke forslaget.' using errcode = 'PT404';
  end if;
  if not (rad.status = any (forslagsovergang.fra)) then
    raise exception 'Forslaget er endret i mellomtiden. Oppdater siden og prøv igjen.'
      using errcode = 'PT409', detail = rad.status;
  end if;
  if char_length(ren) > 4000 then
    raise exception 'Teksten kan være høyst 4000 tegn.' using errcode = '22023';
  end if;
  update public.endringsforslag f
  set status = coalesce(forslagsovergang.til, f.status), oppdatert_kl = now()
  where f.id = rad.id
  returning * into rad;
  insert into public.endringsforslag_hendelser (forslag_id, art, tekst, utfort_av, data)
  values (rad.id, forslagsovergang.art, ren, (select auth.uid()), coalesce(forslagsovergang.data, '{}'::jsonb));
  return rad;
end;
$function$;

CREATE OR REPLACE FUNCTION intern.forslagsperson(person uuid, seer uuid, synlige uuid[])
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select case
    when forslagsperson.person is null then null
    else jsonb_build_object(
      'er_meg', forslagsperson.person = forslagsperson.seer,
      'navn', (
        select nullif(btrim(concat_ws(' ', p.first_name, p.last_name)), '')
        from public.profiles p
        where p.id = forslagsperson.person and p.id = any (forslagsperson.synlige)
      )
    )
  end
$function$;

CREATE OR REPLACE FUNCTION intern.fortlopende_revisjon()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
begin
  if new.revisjon <> coalesce(
    (select max(r.revisjon) from public.objektrevisjoner r where r.objekt_id = new.objekt_id),
    0
  ) + 1 then
    raise exception 'Revisjonene skal nummereres fortløpende.' using errcode = '23514';
  end if;
  return new;
end;
$function$;

CREATE OR REPLACE FUNCTION intern.fortolkningsfagmiljo(objekt uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  r record;
begin
  select o.omfang, o.fagmiljo_id into r from public.ressursomfang o where o.objekt_id = fortolkningsfagmiljo.objekt;
  if not found then
    raise exception 'Fortolkningsobjektet % har ingen rekkevidde.', fortolkningsfagmiljo.objekt using errcode = '55000';
  end if;
  if r.omfang is distinct from 'fagmiljo' or r.fagmiljo_id is null then
    raise exception 'Fortolkningsregler, laboratorieanalytter og kommentarer hører til ett fagmiljø. Å dele dem krever en særskilt godkjent endring (D4).'
      using errcode = '42501';
  end if;
  return r.fagmiljo_id;
end;
$function$;

CREATE OR REPLACE FUNCTION intern.fortolkningsobjekt(objekt uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
declare
  typ public.objekttype;
  navn text;
  kode text;
begin
  select o.type into typ from public.redigerbare_objekter o where o.id = objekt;
  case typ::text
    when 'kommentar' then
      select k.navn into navn from public.kommentarer k where k.objekt_id = objekt and k.tilstand = 'publisert';
      kode := coalesce(
        (select s.analyttkode
         from public.intervallregelsett s
         where s.tilstand = 'publisert'
           and (objekt in (s.cutoff_innledning_id, s.cutoff_kommentar_id) or exists (
             select 1 from public.intervallregler r
             where r.regelsett_id = s.objekt_id and r.tilstand = s.tilstand and r.kommentar_id = objekt
           ))
         order by s.analyttkode
         limit 1),
        (select a.kode
         from public.scenarioplasseringer p
         join public.scenarioanalytter a on a.objekt_id = p.objekt_id and a.tilstand = p.tilstand
         where p.tilstand = 'publisert' and p.kommentar_id = objekt
         order by a.posisjon
         limit 1),
        (select 'IRCAK' from public.thc_tekstbolker b where b.tilstand = 'publisert' and b.kommentar_id = objekt limit 1)
      );
    when 'intervallregelsett' then
      select s.analyttkode, s.analyttkode into navn, kode
      from public.intervallregelsett s where s.objekt_id = objekt and s.tilstand = 'publisert';
    when 'scenarioregelsett' then
      select string_agg(a.kode, ' · ' order by a.posisjon), (array_agg(a.kode order by a.posisjon))[1] into navn, kode
      from public.scenarioanalytter a where a.objekt_id = objekt and a.tilstand = 'publisert';
    when 'thc_regelsett' then
      navn := 'IRCAK';
      kode := 'IRCAK';
    else
      return null;
  end case;
  return jsonb_build_object('id', objekt, 'type', typ, 'navn', navn, 'analyttkode', kode);
end;
$function$;

CREATE OR REPLACE FUNCTION intern.funksjon_tilgjengelig(funksjon text, fagmiljo uuid, bruker uuid DEFAULT auth.uid())
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  return (
    select coalesce(
      case intern.funksjonstilstand(funksjon_tilgjengelig.funksjon, funksjon_tilgjengelig.fagmiljo)
        when 'på' then intern.er_eget_medlem_i(funksjon_tilgjengelig.fagmiljo, funksjon_tilgjengelig.bruker)
        when 'utprøving' then
          intern.er_eget_medlem_i(funksjon_tilgjengelig.fagmiljo, funksjon_tilgjengelig.bruker)
          and intern.er_systemarkitekt(funksjon_tilgjengelig.bruker)
        else false
      end,
      false
    )
  );
end
$function$;

CREATE OR REPLACE FUNCTION intern.funksjonsbegrunnelse(begrunnelse text)
 RETURNS text
 LANGUAGE plpgsql
 IMMUTABLE
 SET search_path TO ''
AS $function$
declare
  ren text := btrim(regexp_replace(coalesce(funksjonsbegrunnelse.begrunnelse, ''), '\s+', ' ', 'g'));
begin
  if char_length(ren) < 5 or char_length(ren) > 500 then
    raise exception 'Skriv en begrunnelse på mellom 5 og 500 tegn.' using errcode = '22023';
  end if;
  return ren;
end;
$function$;

CREATE OR REPLACE FUNCTION intern.funksjonsbryteravslag(funksjon text, fagmiljo uuid, tilstand text)
 RETURNS text
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  return (
    select case
      when funksjonsbryteravslag.tilstand = 'av' then null
      when not exists (
        select 1 from public.fagmiljoer f where f.id = funksjonsbryteravslag.fagmiljo and f.status = 'aktiv'
      ) then 'Et arkivert fagmiljø kan bare ha funksjonene av.'
      when exists (select 1 from public.fagmiljoer f where f.id = funksjonsbryteravslag.fagmiljo and f.testmiljo) then null
      when exists (
        select 1 from public.funksjonsgodkjenninger g
        where g.funksjon = funksjonsbryteravslag.funksjon and g.fagmiljo_id = funksjonsbryteravslag.fagmiljo
      ) then null
      else 'Funksjonen er ikke godkjent for dette fagmiljøet, og kan bare prøves ut eller slås på i et testmiljø eller et fagmiljø den er godkjent for.'
    end
  );
end
$function$;

CREATE OR REPLACE FUNCTION intern.funksjonstilstand(funksjon text, fagmiljo uuid)
 RETURNS text
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  return (
    select coalesce((
      select b.tilstand
      from public.funksjonsbrytere b
      where b.funksjon = funksjonstilstand.funksjon
        and b.fagmiljo_id = funksjonstilstand.fagmiljo
        and intern.funksjonsbryteravslag(b.funksjon, b.fagmiljo_id, b.tilstand) is null
    ), 'av')
  );
end
$function$;

CREATE OR REPLACE FUNCTION intern.gi_diskusjonsomfang()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  f uuid;
  g uuid;
begin
  -- En side databasen ikke kjenner, stoppes av regelen på kolonnen
  -- (`diskusjoner_side`); den får ingen rekkevidde å lese.
  if not intern.er_diskusjonsside(new.side) then
    new.omfang := 'fagmiljo';
    new.fagmiljo_id := null;
    new.gruppe_id := null;
    return new;
  end if;
  if split_part(new.side, ':', 1) = 'gruppe' then
    g := intern.diskusjonsgruppe(new.side);
    if g is null then
      raise exception 'Gruppen finnes ikke.' using errcode = '23503';
    end if;
    if tg_op = 'UPDATE' and old.omfang is not null and old.gruppe_id is distinct from g then
      raise exception 'En tråd kan bare flyttes til en side med samme rekkevidde.' using errcode = '42501';
    end if;
    new.omfang := 'gruppe';
    new.fagmiljo_id := null;
    new.gruppe_id := g;
    return new;
  end if;
  if tg_op = 'UPDATE' and old.omfang = 'gruppe' then
    raise exception 'En tråd kan bare flyttes til en side med samme rekkevidde.' using errcode = '42501';
  end if;
  new.gruppe_id := null;
  if split_part(new.side, ':', 1) = 'personal' then
    f := intern.diskusjonspersonal(new.side);
    if f is null then
      raise exception 'Finnes ikke.' using errcode = '23503';
    end if;
    if tg_op = 'UPDATE' and old.omfang is not null and (old.omfang <> 'personal' or old.fagmiljo_id is distinct from f) then
      raise exception 'En tråd kan bare flyttes til en side med samme rekkevidde.' using errcode = '42501';
    end if;
    new.omfang := 'personal';
    new.fagmiljo_id := f;
    return new;
  end if;
  if tg_op = 'UPDATE' and old.omfang = 'personal' then
    raise exception 'En tråd kan bare flyttes til en side med samme rekkevidde.' using errcode = '42501';
  end if;
  -- P4b: en tråd som blir stående på samme side, beholder rekkevidden den
  -- fikk; rekkevidden til en fortolkningsside følger den innloggedes
  -- arbeidskontekst, som kan være en annen enn den som startet tråden.
  if tg_op = 'UPDATE' and old.omfang is not null and new.side = old.side then
    new.omfang := old.omfang;
    new.fagmiljo_id := old.fagmiljo_id;
    return new;
  end if;
  f := intern.diskusjonsomfang(new.side);
  if tg_op = 'UPDATE' and old.omfang is not null and old.fagmiljo_id is distinct from f then
    raise exception 'En tråd kan bare flyttes til en side med samme rekkevidde.' using errcode = '42501';
  end if;
  new.omfang := case when f is null then 'felles' else 'fagmiljo' end;
  new.fagmiljo_id := f;
  return new;
end;
$function$;

CREATE OR REPLACE FUNCTION intern.gi_fortolkningsfagmiljo()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  new.fagmiljo_id := intern.fortolkningsfagmiljo(new.objekt_id);
  return new;
end;
$function$;

CREATE OR REPLACE FUNCTION intern.gi_medlemskap(aktor uuid, bruker uuid, fagmiljo uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  ny_primaer boolean;
begin
  perform intern.las_tilgang(aktor, 'Medlemskap gitt i administrasjonen');
  perform intern.krev_medlemskapsmyndighet(aktor, bruker, fagmiljo, 'gi');

  if not exists (
    select 1 from public.medlemskap m
    where m.bruker_id = gi_medlemskap.bruker and m.fagmiljo_id = gi_medlemskap.fagmiljo and m.status = 'aktiv'
  ) then
    ny_primaer := not exists (
      select 1 from public.medlemskap m
      where m.bruker_id = gi_medlemskap.bruker and m.status = 'aktiv' and m.primaer
    );
    update public.medlemskap m set status = 'aktiv', primaer = ny_primaer
    where m.bruker_id = gi_medlemskap.bruker and m.fagmiljo_id = gi_medlemskap.fagmiljo and m.status = 'invitert';
    if not found then
      insert into public.medlemskap (bruker_id, fagmiljo_id, primaer, tildelt_av)
      values (gi_medlemskap.bruker, gi_medlemskap.fagmiljo, ny_primaer, aktor);
    end if;
  end if;

  return intern.medlemskapssvar(bruker, fagmiljo);
end;
$function$;

CREATE OR REPLACE FUNCTION intern.gi_ressursomfang()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  insert into public.ressursomfang (objekt_id, omfang, fagmiljo_id, regel)
  select new.id, r.omfang, r.fagmiljo_id, r.regel from intern.ressursomfang_for(new.id) r;
  return null;
end;
$function$;

CREATE OR REPLACE FUNCTION intern.gi_standardmedlemskap()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  fagmiljo uuid;
  bestiller uuid;
begin
  select r.fagmiljo_id, r.aktor into fagmiljo, bestiller
  from public.kontoreservasjoner r where r.username = new.username;

  insert into public.medlemskap (bruker_id, fagmiljo_id, primaer, tildelt_av)
  select new.id, f.id, true, bestiller
  from public.fagmiljoer f where f.id = intern.opprettelsesfagmiljo(fagmiljo);
  if not found then
    raise exception 'Det finnes ikke noe fagmiljø for den nye kontoen.'
      using errcode = '55000';
  end if;
  return null;
end;
$function$;

CREATE OR REPLACE FUNCTION intern.gjeldende_endring()
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  endring uuid := nullif(current_setting('far.endring', true), '')::uuid;
  valg jsonb := coalesce(nullif(current_setting('far.endringsvalg', true), ''), '{}')::jsonb;
  kuratering text := nullif(current_setting('far.kuratering', true), '');
  api boolean := intern.via_api();
  bruker uuid := (select auth.uid());
  profil public.profiles;
  v_aktor text;
  v_agent text;
  v_art text := 'redigering';
  v_oppsummering text := valg ->> 'oppsummering';
  operasjon text;
begin
  if endring is not null then
    return endring;
  end if;

  if bruker is not null then
    select p.* into profil from public.profiles p where p.id = bruker;
  end if;
  if kuratering is not null then
    v_art := 'kuratering';
  end if;

  if valg ? 'agent' then
    v_agent := valg ->> 'agent';
    v_aktor := case (select a.art from public.endringsagenter a where a.nokkel = v_agent) when 'ki-agent' then 'agent' else 'system' end;
  elsif kuratering is not null then
    v_aktor := 'agent';
  elsif api and bruker is not null then
    v_aktor := 'bruker';
    v_oppsummering := intern.oppsummering_fra_foresporsel();
    operasjon := intern.foresporselsfelt('x-far-endring');
    if operasjon is not null and operasjon ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
      insert into public.innholdsendringer (id, aktor, utfort_av, utfort_av_fornavn, utfort_av_etternavn, oppsummering)
      values (operasjon::uuid, 'bruker', bruker, profil.first_name, profil.last_name, v_oppsummering)
      on conflict (id) do nothing;
      select e.id into endring
      from public.innholdsendringer e
      where e.id = operasjon::uuid and e.aktor = 'bruker' and e.utfort_av = bruker
        and e.opprettet_kl > now() - interval '1 hour';
      -- En ID som tilhører noen andre, eller er gammel, gir en ny endring.
    end if;
  elsif api then
    v_aktor := 'system';
    v_agent := 'tjeneste';
  else
    v_aktor := 'system';
    v_agent := 'databasemigrasjon';
  end if;

  if endring is null then
    insert into public.innholdsendringer (
      aktor, agent, art, utfort_av, utfort_av_fornavn, utfort_av_etternavn, oppsummering, migrasjon, lenker
    )
    values (
      v_aktor, v_agent, v_art, bruker, profil.first_name, profil.last_name, v_oppsummering,
      valg ->> 'migrasjon', coalesce(array(select jsonb_array_elements_text(valg -> 'lenker')), '{}')
    )
    returning id into endring;
  end if;

  perform set_config('far.endring', endring::text, true);
  return endring;
end;
$function$;

CREATE OR REPLACE FUNCTION intern.gruppeavslag(aktor uuid, g grupper, mal uuid, handling text)
 RETURNS text
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  rad public.gruppemedlemskap;
  siste_ansvarlige boolean;
begin
  if aktor is null or not intern.har_aktivt_medlemskap(aktor) then
    return 'Bare innloggede med et aktivt medlemskap har tilgang.';
  end if;
  if g.id is null then
    return 'Gruppen finnes ikke, eller du har ikke tilgang til den.';
  end if;

  if mal is not null then
    select * into rad from public.gruppemedlemskap m
    where m.gruppe_id = g.id and m.bruker_id = mal and m.status <> 'avsluttet';
    siste_ansvarlige := rad.status = 'aktiv' and rad.rolle = 'ansvarlig' and g.status = 'aktiv'
      and not exists (
        select 1 from public.gruppemedlemskap m
        where m.gruppe_id = g.id and m.status = 'aktiv' and m.rolle = 'ansvarlig' and m.bruker_id <> mal
      );
  end if;

  if handling = 'forlat' then
    if mal is distinct from aktor or rad.id is null then
      return 'Du er ikke med i gruppen.';
    end if;
    if siste_ansvarlige then
      return 'Du er den siste ansvarlige i gruppen. Gjør en annen til ansvarlig først.';
    end if;
    return null;
  end if;

  if not intern.kan_styre_gruppe(g.id, aktor) then
    if intern.kan_lese_gruppe(g.id, aktor) then
      return 'Bare de ansvarlige i gruppen kan gjøre dette.';
    end if;
    return 'Gruppen finnes ikke, eller du har ikke tilgang til den.';
  end if;
  if g.status <> 'aktiv' then
    return 'Gruppen er arkivert.';
  end if;

  case handling
    when 'endre' then
      return null;
    when 'inviter' then
      if mal is null or mal = aktor or rad.id is not null
        or not intern.kan_vaere_med_i_gruppe(g, mal)
      then
        -- Samme svar for en ukjent konto, en som ikke kan være med, og en som
        -- alt er med eller invitert, så svaret ikke røper noe om kontoen.
        return 'Fant ingen som kan inviteres med det brukernavnet.';
      end if;
      return null;
    when 'fjern' then
      if mal is null or mal = aktor or rad.id is null then
        return 'Brukeren er ikke med i gruppen.';
      end if;
      if siste_ansvarlige then
        return 'Den siste ansvarlige i gruppen kan ikke fjernes. Gjør en annen til ansvarlig først.';
      end if;
      return null;
    when 'rolle' then
      if mal is null or rad.id is null or rad.status <> 'aktiv' then
        return 'Bare aktive medlemmer kan få en annen rolle.';
      end if;
      return null;
    else
      return 'Ukjent handling.';
  end case;
end;
$function$;

CREATE OR REPLACE FUNCTION intern.gruppechat_aktivert()
 RETURNS boolean
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  select true
$function$;

CREATE OR REPLACE FUNCTION intern.gruppechat_grenser()
 RETURNS jsonb
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$
  select jsonb_build_object('maks_tegn', 4000, 'maks_per_minutt', 20)
$function$;

CREATE OR REPLACE FUNCTION intern.gruppechat_lagringstid()
 RETURNS interval
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$
  select interval '12 months'
$function$;

CREATE OR REPLACE FUNCTION intern.gruppechat_uleste(gruppe uuid, bruker uuid DEFAULT auth.uid())
 RETURNS integer
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select count(*)::integer from intern.uleste_chatmeldinger('gruppe', gruppechat_uleste.gruppe, gruppechat_uleste.bruker)
$function$;

CREATE OR REPLACE FUNCTION intern.gruppemelding_json(m gruppemeldinger, kan_bidra boolean, kan_moderere boolean)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  with e as (
    select coalesce(m.forfatter_id = (select auth.uid()), false) as egen
  )
  select jsonb_build_object(
    'id', m.id,
    'nr', m.nr,
    'endring', m.endring,
    'forfatter', (
      select jsonb_build_object(
        'id', p.id, 'username', p.username, 'first_name', p.first_name, 'last_name', p.last_name,
        'avatar_path', p.avatar_path, 'updated_at', p.updated_at
      )
      from public.profiles p where p.id = m.forfatter_id
    ),
    'tekst', m.tekst,
    'skrevet_kl', m.skrevet_kl,
    'redigert_kl', m.redigert_kl,
    'slettet', case when m.slettet_kl is not null then jsonb_build_object('av', m.slettet_som, 'kl', m.slettet_kl) end,
    'egen', e.egen,
    'klient_id', case when e.egen then m.klient_id end,
    'kan_endre', e.egen and m.slettet_kl is null and coalesce(kan_bidra, false),
    'kan_slette', m.slettet_kl is null and ((e.egen and coalesce(kan_bidra, false)) or coalesce(kan_moderere, false)),
    'kan_reagere', m.slettet_kl is null and coalesce(kan_bidra, false),
    'svar_til', case when m.slettet_kl is null then (
      select intern.chatsitat_json(o.id, o.nr, o.forfatter_id, o.skrevet_kl, o.tekst, o.slettet_kl is not null)
      from public.gruppemeldinger o
      where o.id = m.svar_til
        and o.gruppe_id = m.gruppe_id
        and o.skrevet_kl >= now() - intern.gruppechat_lagringstid()
    ) end,
    'reaksjoner', case when m.slettet_kl is null then intern.chatreaksjoner_json('gruppe', m.id) else '[]'::jsonb end
  )
  from e
$function$;

CREATE OR REPLACE FUNCTION intern.gruppemelding_svar(melding uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select intern.gruppemelding_json(m, intern.kan_skrive_i_gruppechat(m.gruppe_id), intern.kan_moderere_gruppechat(m.gruppe_id))
  from public.gruppemeldinger m where m.id = gruppemelding_svar.melding
$function$;

CREATE OR REPLACE FUNCTION intern.gruppeoppgave_json(o gruppeoppgaver)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select jsonb_build_object(
    'id', o.id,
    'gruppe_id', o.gruppe_id,
    'tittel', o.tittel,
    'beskrivelse', o.beskrivelse,
    'ansvarlig_id', o.ansvarlig_id,
    'ansvarlig_har_tilgang', o.ansvarlig_id is not null and intern.kan_ha_gruppeoppgave(o.gruppe_id, o.ansvarlig_id),
    'prioritet', o.prioritet,
    'status', o.status,
    'foreslatt_av', o.foreslatt_av,
    'opprettet_av', o.opprettet_av,
    'opprettet_kl', o.opprettet_kl,
    'endret_kl', o.endret_kl,
    'status_kl', o.status_kl,
    'fullfort_kl', o.fullfort_kl,
    'ide', (
      select jsonb_build_object(
        'id', i.id,
        'tittel', i.tittel,
        'kommentarer', (select count(*) from public.idekommentarer k where k.ide_id = i.id and not k.slettet)
      )
      from public.ideer i where i.id = o.ide_id
    ),
    'kan_endre', intern.kan_styre_gruppe(o.gruppe_id) and intern.kan_bidra_i_gruppe(o.gruppe_id),
    'kan_sette_status', intern.kan_bidra_i_gruppe(o.gruppe_id) and (
      intern.kan_styre_gruppe(o.gruppe_id)
      or (o.ansvarlig_id = (select auth.uid()) and intern.kan_ha_gruppeoppgave(o.gruppe_id, o.ansvarlig_id))
    )
  )
$function$;

CREATE OR REPLACE FUNCTION intern.gruppeoppgave_kort(ide uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  select jsonb_build_object('id', o.id, 'status', o.status, 'tittel', o.tittel)
  from public.gruppeoppgaver o
  where o.ide_id = gruppeoppgave_kort.ide
$function$;

CREATE OR REPLACE FUNCTION intern.gruppeopprettelsesavslag(aktor uuid, fagmiljo uuid)
 RETURNS text
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select case
    when aktor is null or not intern.har_aktivt_medlemskap(aktor) then
      'Bare innloggede med et aktivt medlemskap har tilgang.'
    when fagmiljo is null then
      case when intern.er_systemarkitekt(aktor) then null
        else 'Bare systemarkitektene kan opprette grupper på tvers av fagmiljøene.' end
    when exists (select 1 from public.fagmiljoer f where f.id = fagmiljo and f.status = 'aktiv')
      and intern.er_lokal_admin_i(fagmiljo, aktor) then null
    else 'Du kan bare opprette grupper i fagmiljøer du administrerer.'
  end
$function$;

CREATE OR REPLACE FUNCTION intern.gruppereferanse(g grupper)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select jsonb_build_object(
    'id', g.id,
    'navn', g.navn,
    'beskrivelse', g.beskrivelse,
    'art', g.art,
    'status', g.status,
    'fagmiljo', (select jsonb_build_object('id', f.id, 'navn', f.navn) from public.fagmiljoer f where f.id = g.fagmiljo_id),
    'symbol', intern.gruppesymbol(g),
    'hele_fagmiljoet', g.hele_fagmiljoet
  )
$function$;

CREATE OR REPLACE FUNCTION intern.grupperolle(gruppe uuid, bruker uuid DEFAULT auth.uid())
 RETURNS text
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  funnet text;
begin
  select m.rolle
  into funnet
  from public.grupper g
  join public.gruppemedlemskap m on m.gruppe_id = g.id
  where g.id = grupperolle.gruppe
    and g.status = 'aktiv'
    and m.bruker_id = grupperolle.bruker
    and m.status = 'aktiv'
    and intern.kan_vaere_med_i_gruppe(g, grupperolle.bruker);
  return funnet;
end
$function$;

CREATE OR REPLACE FUNCTION intern.gruppesamhandling(gruppe uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select jsonb_build_object(
    'nye_ideer', (
      select count(*) from jsonb_array_elements(intern.ideliste(gruppesamhandling.gruppe)) i
      where i ->> 'arkivert_kl' is null
        and (not (i ->> 'sett')::boolean or (i ->> 'nye_kommentarer')::integer > 0)
    ),
    'venter', (
      select count(*) from public.ideer i
      where i.gruppe_id = gruppesamhandling.gruppe
        and i.arkivert_kl is null
        and not exists (select 1 from public.gruppeoppgaver o where o.ide_id = i.id)
    ),
    'mine_oppgaver', (
      select count(*) from public.gruppeoppgaver o
      where o.gruppe_id = gruppesamhandling.gruppe
        and o.ansvarlig_id = (select auth.uid())
        and o.status <> 'fullfort'
    ),
    'chat_uleste', case when intern.gruppechat_aktivert() then (
      select count(*) from public.gruppemeldinger m
      where m.gruppe_id = gruppesamhandling.gruppe
        and m.nr > coalesce((
          select l.lest_til_nr from public.gruppechat_lest l
          where l.gruppe_id = gruppesamhandling.gruppe and l.bruker_id = (select auth.uid())
        ), 0)
        and m.forfatter_id is distinct from (select auth.uid())
        and m.slettet_kl is null
        and m.skrevet_kl >= now() - intern.gruppechat_lagringstid()
    ) end
  )
$function$;

CREATE OR REPLACE FUNCTION intern.gruppesvar(gruppe uuid, bruker uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select jsonb_build_object(
    'gruppe', gruppesvar.gruppe,
    'bruker', gruppesvar.bruker,
    'status', coalesce((
      select m.status from public.gruppemedlemskap m
      where m.gruppe_id = gruppesvar.gruppe and m.bruker_id = gruppesvar.bruker and m.status <> 'avsluttet'
    ), 'avsluttet'),
    'rolle', (
      select m.rolle from public.gruppemedlemskap m
      where m.gruppe_id = gruppesvar.gruppe and m.bruker_id = gruppesvar.bruker and m.status <> 'avsluttet'
    )
  )
$function$;

CREATE OR REPLACE FUNCTION intern.gruppesymbol(g grupper)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select case
    when g.hele_fagmiljoet then (select jsonb_build_object('ikon', f.ikon) from public.fagmiljoer f where f.id = g.fagmiljo_id)
    when g.symbol_bilde is not null then jsonb_build_object('bilde', g.symbol_bilde, 'endret', g.symbol_endret_kl)
    when g.symbol_emoji is not null then jsonb_build_object('emoji', g.symbol_emoji)
  end
$function$;

CREATE OR REPLACE FUNCTION intern.gyldig_meldingstekst(tekst text)
 RETURNS text
 LANGUAGE plpgsql
 IMMUTABLE
 SET search_path TO ''
AS $function$
declare
  t text := btrim(coalesce(tekst, ''), E' \t\r\n');
  maks int := (intern.gruppechat_grenser() ->> 'maks_tegn')::int;
begin
  if t = '' then
    raise exception 'Meldingen er tom.' using errcode = '22023';
  end if;
  if char_length(t) > maks then
    raise exception 'Meldingen er for lang. Den kan ha høyst % tegn.', maks using errcode = '22023';
  end if;
  perform intern.krev_uten_personnummer(t);
  return t;
end;
$function$;

CREATE OR REPLACE FUNCTION intern.gyldig_nanoformat(format jsonb, lengde integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 IMMUTABLE
 SET search_path TO ''
AS $function$
declare
  f jsonb := coalesce(format, '[]'::jsonb);
  s jsonb;
  ut jsonb := '[]'::jsonb;
  ugyldig constant text := 'Formateringen i meldingen er ugyldig.';
  fra int;
  til int;
  url text;
begin
  if jsonb_typeof(f) <> 'array' or jsonb_array_length(f) > 40 then
    raise exception '%', ugyldig using errcode = '22023';
  end if;
  for s in select e from jsonb_array_elements(f) e loop
    if jsonb_typeof(s) <> 'object'
      or coalesce(s ->> 't', '') not in ('f', 'k', 's', 'l')
      or jsonb_typeof(s -> 'fra') is distinct from 'number'
      or jsonb_typeof(s -> 'til') is distinct from 'number'
      or (s ->> 'fra') !~ '^[0-9]{1,4}$'
      or (s ->> 'til') !~ '^[0-9]{1,4}$'
    then
      raise exception '%', ugyldig using errcode = '22023';
    end if;
    fra := (s ->> 'fra')::int;
    til := (s ->> 'til')::int;
    if fra >= til or til > lengde then
      raise exception '%', ugyldig using errcode = '22023';
    end if;
    if s ->> 't' = 'l' then
      url := s ->> 'url';
      if jsonb_typeof(s -> 'url') is distinct from 'string'
        or char_length(url) > 2000
        or url !~* '^https?://[^[:space:]<>"''`\\]+$'
        or url ~ '[\u0001-\u001F\u007F-\u009F\u2028\u2029\u202A-\u202E\u2066-\u2069]'
      then
        raise exception 'Lenken i meldingen er ugyldig. Bare adresser som begynner med http eller https, kan brukes.'
          using errcode = '22023';
      end if;
      perform intern.krev_uten_personnummer(url);
      ut := ut || jsonb_build_object('t', 'l', 'fra', fra, 'til', til, 'url', url);
    else
      ut := ut || jsonb_build_object('t', s ->> 't', 'fra', fra, 'til', til);
    end if;
  end loop;
  return ut;
end;
$function$;

CREATE OR REPLACE FUNCTION intern.gyldig_nanotekst(tekst text)
 RETURNS text
 LANGUAGE plpgsql
 IMMUTABLE
 SET search_path TO ''
AS $function$
declare
  t text := coalesce(tekst, '');
  maks int := (intern.nano_grenser() ->> 'maks_tegn')::int;
begin
  if btrim(t) = '' then
    raise exception 'Meldingen er tom.' using errcode = '22023';
  end if;
  if char_length(t) > maks then
    raise exception 'Meldingen er for lang. Den kan ha høyst % tegn.', maks using errcode = '22023';
  end if;
  -- Styretegn (også linjeskift og tabulator), linje- og avsnittsskilletegn,
  -- og tegnene som snur skriveretningen.
  if t <> btrim(t) or t ~ '[\u0001-\u001F\u007F-\u009F\u2028\u2029\u202A-\u202E\u2066-\u2069]' then
    raise exception 'Meldingen har linjeskift eller tegn som ikke kan brukes.' using errcode = '22023';
  end if;
  perform intern.krev_uten_personnummer(t);
  return t;
end;
$function$;

CREATE OR REPLACE FUNCTION intern.har_aktivt_medlemskap(bruker uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  return har_aktivt_medlemskap.bruker is not null and (
    exists (
      select 1
      from public.medlemskap m
      join public.fagmiljoer f on f.id = m.fagmiljo_id
      where m.bruker_id = har_aktivt_medlemskap.bruker
        and m.status = 'aktiv'
        and f.status = 'aktiv'
    )
    or intern.er_systemarkitekt(har_aktivt_medlemskap.bruker)
  );
end
$function$;

CREATE OR REPLACE FUNCTION intern.har_blokkert(blokkerer uuid, blokkert uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select exists (
    select 1 from public.direktemelding_blokkeringer b
    where b.blokkerer = har_blokkert.blokkerer and b.blokkert = har_blokkert.blokkert
  )
$function$;

CREATE OR REPLACE FUNCTION intern.har_endringsrett_noe(bruker uuid DEFAULT auth.uid())
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select har_endringsrett_noe.bruker is not null and (
    intern.er_systemarkitekt(har_endringsrett_noe.bruker)
    or exists (select 1 from intern.administrerte_fagmiljoer(har_endringsrett_noe.bruker))
    or exists (select 1 from intern.aktive_redaktoransvar(har_endringsrett_noe.bruker))
  )
$function$;

CREATE OR REPLACE FUNCTION intern.har_enhetsvarselformal(formal text, bruker uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  f intern.enhetsvarselformal;
  svar boolean;
begin
  select * into f from intern.enhetsvarselformal x where x.formal = har_enhetsvarselformal.formal;
  if not found or not intern.har_aktivt_medlemskap(bruker) then
    return false;
  end if;
  if f.funksjon is not null and not exists (
    select 1 from public.medlemskap m
    where m.bruker_id = har_enhetsvarselformal.bruker and m.status = 'aktiv'
      and intern.funksjon_tilgjengelig(f.funksjon, m.fagmiljo_id, har_enhetsvarselformal.bruker)
  ) then
    return false;
  end if;
  if f.tilgang is not null then
    execute format('select %s($1)', f.tilgang::regproc) into svar using bruker;
    return coalesce(svar, false);
  end if;
  return true;
end;
$function$;

CREATE OR REPLACE FUNCTION intern.har_registerrett(bruker uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select intern.har_aktivt_medlemskap(har_registerrett.bruker) and intern.er_systemarkitekt(har_registerrett.bruker)
$function$;

CREATE OR REPLACE FUNCTION intern.har_ressursmyndighet(ressurs uuid, bruker uuid DEFAULT auth.uid())
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select har_ressursmyndighet.bruker is not null
    and intern.har_aktivt_medlemskap(har_ressursmyndighet.bruker)
    and exists (
      select 1 from public.ressursomfang r
      where r.objekt_id = har_ressursmyndighet.ressurs
        and intern.kan_endre_omfang(r.omfang, r.fagmiljo_id, har_ressursmyndighet.bruker)
    )
$function$;

CREATE OR REPLACE FUNCTION intern.heltall(p_innhold jsonb, p_felt text)
 RETURNS integer
 LANGUAGE plpgsql
 IMMUTABLE
 SET search_path TO ''
AS $function$
declare
  tall numeric;
begin
  if jsonb_typeof(p_innhold -> p_felt) is distinct from 'number' then
    raise exception 'Feltet % må være et heltall.', p_felt using errcode = '22023';
  end if;
  tall := (p_innhold ->> p_felt)::numeric;
  if tall <> trunc(tall) or tall not between -2147483648 and 2147483647 then
    raise exception 'Feltet % må være et heltall.', p_felt using errcode = '22023';
  end if;
  return tall::integer;
end;
$function$;

CREATE OR REPLACE FUNCTION intern.hemmelighetshash(hemmelighet text)
 RETURNS bytea
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$ select sha256(convert_to(hemmelighet, 'UTF8')) $function$;

CREATE OR REPLACE FUNCTION intern.i_setning(navn text)
 RETURNS text
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$
  select case when i_setning.navn ~ '^[[:upper:]][[:lower:]]+([^[:alpha:]]|$)'
    then lower(left(i_setning.navn, 1)) || substr(i_setning.navn, 2)
    else i_setning.navn end
$function$;

CREATE OR REPLACE FUNCTION intern.id(p_innhold jsonb, p_felt text)
 RETURNS uuid
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$ select intern.id_verdi(p_innhold -> p_felt, p_felt) $function$;

CREATE OR REPLACE FUNCTION intern.id_liste(p_innhold jsonb, p_felt text)
 RETURNS uuid[]
 LANGUAGE plpgsql
 IMMUTABLE
 SET search_path TO ''
AS $function$
declare
  liste uuid[];
begin
  if jsonb_typeof(p_innhold -> p_felt) is distinct from 'array' then
    raise exception 'Feltet % må være en liste.', p_felt using errcode = '22023';
  end if;
  liste := array(
    select intern.id_verdi(e.verdi, p_felt)
    from jsonb_array_elements(p_innhold -> p_felt) with ordinality as e(verdi, nr)
    order by e.nr
  );
  if cardinality(liste) <> (select count(distinct x) from unnest(liste) x) then
    raise exception 'Feltet % har samme ID flere ganger.', p_felt using errcode = '22023';
  end if;
  return liste;
end;
$function$;

CREATE OR REPLACE FUNCTION intern.id_verdi(p_verdi jsonb, p_felt text)
 RETURNS uuid
 LANGUAGE plpgsql
 IMMUTABLE
 SET search_path TO ''
AS $function$
begin
  if jsonb_typeof(p_verdi) is distinct from 'string'
    or (p_verdi #>> '{}') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
  then
    raise exception 'Feltet % må inneholde ID-er.', p_felt using errcode = '22023';
  end if;
  return (p_verdi #>> '{}')::uuid;
end;
$function$;

CREATE OR REPLACE FUNCTION intern.ide_kan_kommenteres(ide uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select public.ide_er_apen(ide_kan_kommenteres.ide) or exists (
    select 1 from public.ideer i
    join public.gruppeoppgaver o on o.ide_id = i.id
    where i.id = ide_kan_kommenteres.ide
      and i.gruppe_id is not null
      and intern.kan_bidra_i_gruppe(i.gruppe_id)
  )
$function$;

CREATE OR REPLACE FUNCTION intern.ide_krev_apen()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  rad record := case when tg_op = 'DELETE' then old else new end;
begin
  if pg_trigger_depth() > 1 or intern.fjerner_tekst() then
    return rad;
  end if;
  if exists (select 1 from public.ideer i where i.id = rad.ide_id) and not intern.ide_kan_kommenteres(rad.ide_id) then
    raise exception 'Idéen er arkivert eller overført, og tråden er frosset.' using errcode = '42501';
  end if;
  return rad;
end;
$function$;

CREATE OR REPLACE FUNCTION intern.ide_krev_gruppe()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if new.gruppe_id is not null and (select auth.uid()) is not null and not intern.kan_bidra_i_gruppe(new.gruppe_id) then
    raise exception 'Gruppen finnes ikke, eller du har ikke tilgang til den.' using errcode = '42501';
  end if;
  return new;
end;
$function$;

CREATE OR REPLACE FUNCTION intern.ide_merk_endret()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
begin
  if to_jsonb(new) - array['endret_kl', 'arkivert_kl'] is distinct from to_jsonb(old) - array['endret_kl', 'arkivert_kl']
    and not coalesce((to_jsonb(new) ->> 'slettet')::boolean, false)
  then
    new.endret_kl := now();
  else
    new.endret_kl := old.endret_kl;
  end if;
  return new;
end;
$function$;

CREATE OR REPLACE FUNCTION intern.idebesok_les_varsler()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  update public.varsler v
  set lest_kl = now()
  where v.mottaker_id = new.bruker_id
    and v.ide_id = new.ide_id
    and v.lest_kl is null
    and v.oppdatert_kl <= new.sett_kl;
  return null;
end;
$function$;

CREATE OR REPLACE FUNCTION intern.idehjerte_kontroller()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
begin
  if new.kommentar_id is not null and not exists (
    select 1 from public.idekommentarer k
    where k.id = new.kommentar_id and k.ide_id = new.ide_id and not k.slettet
  ) then
    raise exception 'Kommentaren finnes ikke under denne idéen.' using errcode = '23503';
  end if;
  return new;
end;
$function$;

CREATE OR REPLACE FUNCTION intern.idekommentar_kontroller()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
begin
  if new.forelder_id is not null and not exists (
    select 1 from public.idekommentarer f
    where f.id = new.forelder_id and f.ide_id = new.ide_id and not f.slettet
  ) then
    raise exception 'Kommentaren det svares på, finnes ikke under denne idéen.' using errcode = '23503';
  end if;
  return new;
end;
$function$;

CREATE OR REPLACE FUNCTION intern.idekommentar_rydd()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if old.forelder_id is not null then
    delete from public.idekommentarer f
    where f.id = old.forelder_id
      and f.slettet
      and not exists (select 1 from public.idekommentarer s where s.forelder_id = f.id);
  end if;
  return null;
end;
$function$;

CREATE OR REPLACE FUNCTION intern.idekommentar_slett()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if pg_trigger_depth() > 1 then
    return old;
  end if;
  if exists (select 1 from public.idekommentarer s where s.forelder_id = old.id) then
    update public.idekommentarer set tekst = null, forfatter_id = null, slettet = true where id = old.id;
    delete from public.idehjerter where kommentar_id = old.id;
    return null;
  end if;
  return old;
end;
$function$;

CREATE OR REPLACE FUNCTION intern.ideliste(gruppe uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  with hjerter as (
    select h.ide_id, count(*) as antall, bool_or(h.bruker_id = (select auth.uid())) as mitt
    from public.idehjerter h
    join public.ideer i on i.id = h.ide_id and i.gruppe_id is not distinct from ideliste.gruppe
    where h.kommentar_id is null
    group by h.ide_id
  ),
  -- Nye er kommentarer fra andre etter at idéen sist ble åpnet, eller alle
  -- fra andre når den aldri er åpnet.
  kommentarer as (
    select
      k.ide_id,
      count(*) as antall,
      count(*) filter (
        where k.forfatter_id is distinct from (select auth.uid())
          and (b.sett_kl is null or k.opprettet_kl > b.sett_kl)
      ) as nye
    from public.idekommentarer k
    join public.ideer i on i.id = k.ide_id and i.gruppe_id is not distinct from ideliste.gruppe
    left join public.idebesok b on b.ide_id = k.ide_id and b.bruker_id = (select auth.uid())
    where not k.slettet
    group by k.ide_id
  )
  select coalesce(jsonb_agg(jsonb_build_object(
      'id', i.id,
      'forfatter_id', i.forfatter_id,
      'kategori', i.kategori,
      'gruppe_id', i.gruppe_id,
      'tittel', i.tittel,
      'arkivert_kl', i.arkivert_kl,
      'oppgave', intern.oppgave_kort(i.id),
      'gruppeoppgave', intern.gruppeoppgave_kort(i.id),
      'opprettet_kl', i.opprettet_kl,
      'endret_kl', i.endret_kl,
      'hjerter', coalesce(h.antall, 0),
      'mitt_hjerte', coalesce(h.mitt, false),
      'kommentarer', coalesce(k.antall, 0),
      'nye_kommentarer', coalesce(k.nye, 0),
      'sett', i.forfatter_id = (select auth.uid()) or exists (
        select 1 from public.idebesok b where b.ide_id = i.id and b.bruker_id = (select auth.uid())
      )
    ) order by i.opprettet_kl desc, i.id), '[]'::jsonb)
  from public.ideer i
  left join hjerter h on h.ide_id = i.id
  left join kommentarer k on k.ide_id = i.id
  where (select auth.uid()) is not null
    and i.gruppe_id is not distinct from ideliste.gruppe
    and (i.gruppe_id is not null or i.arkivert_kl is null or i.arkivert_kl > now() - intern.arkivfrist())
$function$;

CREATE OR REPLACE FUNCTION intern.innholdsendring_fylles_ut()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
begin
  if old.transaksjon <> pg_current_xact_id()
    or (new.id, new.opprettet_kl, new.transaksjon, new.aktor, new.art, new.utfort_av, new.utfort_av_fornavn, new.utfort_av_etternavn)
      is distinct from (old.id, old.opprettet_kl, old.transaksjon, old.aktor, old.art, old.utfort_av, old.utfort_av_fornavn, old.utfort_av_etternavn)
    or (old.agent is not null and new.agent is distinct from old.agent)
    or (old.rapport is not null and (new.rapport, new.deler_ved_rapport) is distinct from (old.rapport, old.deler_ved_rapport))
  then
    raise exception 'Endringsloggen kan ikke endres i ettertid.' using errcode = '42501';
  end if;
  return new;
end;
$function$;

CREATE OR REPLACE FUNCTION intern.innloggingsmodus()
 RETURNS text
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$ select coalesce((select m.modus from intern.innloggingsmodus m), 'passord') $function$;

CREATE OR REPLACE FUNCTION intern.kan_administrere_redaktoransvar(aktor uuid, fagmiljo uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select kan_administrere_redaktoransvar.aktor is not null
    and intern.har_aktivt_medlemskap(kan_administrere_redaktoransvar.aktor)
    and case
      when kan_administrere_redaktoransvar.fagmiljo is null then intern.er_systemarkitekt(kan_administrere_redaktoransvar.aktor)
      else intern.er_lokal_admin_i(kan_administrere_redaktoransvar.fagmiljo, kan_administrere_redaktoransvar.aktor)
    end
$function$;

CREATE OR REPLACE FUNCTION intern.kan_behandle_forslag(ressurs uuid, bruker uuid DEFAULT auth.uid())
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select kan_behandle_forslag.bruker is not null
    and intern.er_ressurstype((select o.type from public.redigerbare_objekter o where o.id = kan_behandle_forslag.ressurs))
    and intern.har_aktivt_medlemskap(kan_behandle_forslag.bruker)
    and (
      intern.har_ressursmyndighet(kan_behandle_forslag.ressurs, kan_behandle_forslag.bruker)
      or kan_behandle_forslag.bruker in (select intern.ressursens_redaktorer(kan_behandle_forslag.ressurs))
    )
$function$;

CREATE OR REPLACE FUNCTION intern.kan_bidra_i_gruppe(gruppe uuid, bruker uuid DEFAULT auth.uid())
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select coalesce(
    exists (select 1 from public.grupper g where g.id = kan_bidra_i_gruppe.gruppe and g.status = 'aktiv')
    and intern.kan_lese_gruppe(kan_bidra_i_gruppe.gruppe, kan_bidra_i_gruppe.bruker),
    false
  )
$function$;

CREATE OR REPLACE FUNCTION intern.kan_bruke_tilgangsnokler(bruker uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select kan_bruke_tilgangsnokler.bruker is not null
    and intern.tilgangsnokkel_pilot()
    and not intern.er_teknisk_konto(kan_bruke_tilgangsnokler.bruker)
    -- Aktivt medlemskap i et aktivt fagmiljø; en systemarkitekt regnes
    -- alltid som aktiv (`intern.har_aktivt_medlemskap`).
    and intern.har_aktivt_medlemskap(kan_bruke_tilgangsnokler.bruker)
    and (
      coalesce((select p.alle_medlemmer from intern.tilgangsnokkel_pilot p), false)
      or intern.er_systemarkitekt(kan_bruke_tilgangsnokler.bruker)
    )
$function$;

CREATE OR REPLACE FUNCTION intern.kan_endre_objekt(objekt uuid, bruker uuid DEFAULT auth.uid())
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select exists (
    select 1 from public.ressursomfang r
    where r.objekt_id = kan_endre_objekt.objekt
      and intern.kan_endre_omfang(r.omfang, r.fagmiljo_id, kan_endre_objekt.bruker)
  )
  or intern.redaktoransvar_dekker(kan_endre_objekt.bruker, kan_endre_objekt.objekt)
$function$;

CREATE OR REPLACE FUNCTION intern.kan_endre_omfang(omfang text, fagmiljo uuid, bruker uuid DEFAULT auth.uid())
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select kan_endre_omfang.bruker is not null and coalesce(
    case kan_endre_omfang.omfang
      when 'fagmiljo' then intern.er_lokal_admin_i(kan_endre_omfang.fagmiljo, kan_endre_omfang.bruker)
      when 'felles' then intern.er_systemarkitekt(kan_endre_omfang.bruker)
      when 'gruppe' then intern.er_systemarkitekt(kan_endre_omfang.bruker)
      else false
    end,
    false
  )
$function$;

CREATE OR REPLACE FUNCTION intern.kan_ha_gruppeoppgave(gruppe uuid, bruker uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select bruker is not null and intern.grupperolle(kan_ha_gruppeoppgave.gruppe, kan_ha_gruppeoppgave.bruker) is not null
$function$;

CREATE OR REPLACE FUNCTION intern.kan_lese_diskusjonsside(side text, bruker uuid DEFAULT auth.uid())
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  f uuid;
begin
  if split_part(kan_lese_diskusjonsside.side, ':', 1) = 'gruppe' then
    return intern.kan_lese_gruppe(intern.diskusjonsgruppe(kan_lese_diskusjonsside.side), kan_lese_diskusjonsside.bruker);
  end if;
  if split_part(kan_lese_diskusjonsside.side, ':', 1) = 'personal' then
    return intern.kan_lese_personal(intern.diskusjonspersonal(kan_lese_diskusjonsside.side), kan_lese_diskusjonsside.bruker);
  end if;
  f := intern.diskusjonsomfang(kan_lese_diskusjonsside.side);
  return intern.kan_lese_omfang(case when f is null then 'felles' else 'fagmiljo' end, f, kan_lese_diskusjonsside.bruker);
end;
$function$;

CREATE OR REPLACE FUNCTION intern.kan_lese_gruppe(gruppe uuid, bruker uuid DEFAULT auth.uid())
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  return coalesce(
    kan_lese_gruppe.gruppe is not null
    and intern.har_aktivt_medlemskap(kan_lese_gruppe.bruker)
    and (
      intern.grupperolle(kan_lese_gruppe.gruppe, kan_lese_gruppe.bruker) is not null
      or (intern.er_systemarkitekt(kan_lese_gruppe.bruker)
          and exists (select 1 from public.grupper g where g.id = kan_lese_gruppe.gruppe and not g.hele_fagmiljoet))
    ),
    false
  );
end
$function$;

CREATE OR REPLACE FUNCTION intern.kan_lese_gruppechat(gruppe uuid, bruker uuid DEFAULT auth.uid())
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  return coalesce(
    kan_lese_gruppechat.gruppe is not null
    and intern.har_aktivt_medlemskap(kan_lese_gruppechat.bruker)
    and (
      intern.chatrolle(kan_lese_gruppechat.gruppe, kan_lese_gruppechat.bruker) is not null
      or (intern.er_systemarkitekt(kan_lese_gruppechat.bruker)
          and exists (select 1 from public.grupper g where g.id = kan_lese_gruppechat.gruppe and not g.hele_fagmiljoet))
    ),
    false
  );
end
$function$;

CREATE OR REPLACE FUNCTION intern.kan_lese_ide(i ideer)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select case
    when i.id is null then false
    when i.gruppe_id is null then intern.har_aktivt_medlemskap((select auth.uid()))
    else intern.kan_lese_gruppe(i.gruppe_id)
  end
$function$;

CREATE OR REPLACE FUNCTION intern.kan_lese_nanosamtale(samtale uuid, bruker uuid DEFAULT auth.uid())
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select kan_lese_nanosamtale.samtale is not null and kan_lese_nanosamtale.bruker is not null and exists (
    select 1 from public.nanosamtaler c
    where c.id = kan_lese_nanosamtale.samtale
      and case
        when c.fagmiljo_id is null then intern.har_aktivt_medlemskap(kan_lese_nanosamtale.bruker)
        else intern.er_eget_medlem_i(c.fagmiljo_id, kan_lese_nanosamtale.bruker)
      end
  )
$function$;

CREATE OR REPLACE FUNCTION intern.kan_lese_objekt(objekt uuid, bruker uuid DEFAULT auth.uid())
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select exists (
    select 1 from public.ressursomfang r
    where r.objekt_id = kan_lese_objekt.objekt
      and intern.kan_lese_omfang(r.omfang, r.fagmiljo_id, kan_lese_objekt.bruker)
  )
$function$;

CREATE OR REPLACE FUNCTION intern.kan_lese_omfang(omfang text, fagmiljo uuid, bruker uuid DEFAULT auth.uid())
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  return coalesce(
    case kan_lese_omfang.omfang
      when 'felles' then intern.har_aktivt_medlemskap(kan_lese_omfang.bruker)
      when 'fagmiljo' then intern.er_medlem_i(kan_lese_omfang.fagmiljo, kan_lese_omfang.bruker)
      when 'gruppe' then kan_lese_omfang.bruker is not null and intern.er_systemarkitekt(kan_lese_omfang.bruker)
      else false
    end,
    false
  );
end
$function$;

CREATE OR REPLACE FUNCTION intern.kan_lese_personal(fagmiljo uuid, bruker uuid DEFAULT auth.uid())
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  return coalesce(
    kan_lese_personal.fagmiljo is not null
    and kan_lese_personal.bruker is not null
    and intern.har_aktivt_medlemskap(kan_lese_personal.bruker)
    and intern.funksjon_tilgjengelig('personal', kan_lese_personal.fagmiljo, kan_lese_personal.bruker),
    false
  );
end
$function$;

CREATE OR REPLACE FUNCTION intern.kan_lese_rekkevidde(omfang text, fagmiljo uuid, gruppe uuid, bruker uuid DEFAULT auth.uid())
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  return case
    when kan_lese_rekkevidde.omfang = 'personal' then
      intern.kan_lese_personal(kan_lese_rekkevidde.fagmiljo, kan_lese_rekkevidde.bruker)
    else intern.kan_lese_samhandling(kan_lese_rekkevidde.fagmiljo, kan_lese_rekkevidde.gruppe, kan_lese_rekkevidde.bruker)
  end;
end
$function$;

CREATE OR REPLACE FUNCTION intern.kan_lese_samhandling(fagmiljo uuid, gruppe uuid, bruker uuid DEFAULT auth.uid())
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  return case
    when kan_lese_samhandling.gruppe is not null then
      intern.kan_lese_gruppe(kan_lese_samhandling.gruppe, kan_lese_samhandling.bruker)
    when kan_lese_samhandling.fagmiljo is not null then
      intern.kan_lese_omfang('fagmiljo', kan_lese_samhandling.fagmiljo, kan_lese_samhandling.bruker)
    else intern.kan_lese_omfang('felles', null, kan_lese_samhandling.bruker)
  end;
end
$function$;

CREATE OR REPLACE FUNCTION intern.kan_moderere_diskusjon(traad diskusjoner)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select traad.id is not null
    and (traad.omfang is distinct from 'personal' or intern.kan_lese_personal(traad.fagmiljo_id))
    and intern.kan_moderere_rom(traad.fagmiljo_id, traad.gruppe_id)
$function$;

CREATE OR REPLACE FUNCTION intern.kan_moderere_diskusjonsside(side text, bruker uuid DEFAULT auth.uid())
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if not coalesce(intern.har_aktivt_medlemskap(kan_moderere_diskusjonsside.bruker), false) then
    return false;
  end if;
  if split_part(kan_moderere_diskusjonsside.side, ':', 1) = 'gruppe' then
    return intern.kan_moderere_gruppe(intern.diskusjonsgruppe(kan_moderere_diskusjonsside.side), kan_moderere_diskusjonsside.bruker);
  end if;
  if split_part(kan_moderere_diskusjonsside.side, ':', 1) = 'personal' then
    return intern.kan_lese_diskusjonsside(kan_moderere_diskusjonsside.side, kan_moderere_diskusjonsside.bruker)
      and intern.kan_moderere_rom(intern.diskusjonspersonal(kan_moderere_diskusjonsside.side), null, kan_moderere_diskusjonsside.bruker);
  end if;
  return intern.kan_moderere_rom(intern.diskusjonsrom(kan_moderere_diskusjonsside.side), null, kan_moderere_diskusjonsside.bruker);
end;
$function$;

CREATE OR REPLACE FUNCTION intern.kan_moderere_gruppe(gruppe uuid, bruker uuid DEFAULT auth.uid())
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select coalesce(
    intern.har_aktivt_medlemskap(kan_moderere_gruppe.bruker)
    and (
      intern.grupperolle(kan_moderere_gruppe.gruppe, kan_moderere_gruppe.bruker) in ('moderator', 'ansvarlig')
      or (intern.er_systemarkitekt(kan_moderere_gruppe.bruker)
          and exists (select 1 from public.grupper g where g.id = kan_moderere_gruppe.gruppe and not g.hele_fagmiljoet))
    ),
    false
  )
$function$;

CREATE OR REPLACE FUNCTION intern.kan_moderere_gruppechat(gruppe uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select coalesce(
    intern.kan_lese_gruppechat(kan_moderere_gruppechat.gruppe)
    and (
      intern.chatrolle(kan_moderere_gruppechat.gruppe) in ('moderator', 'ansvarlig')
      or intern.er_systemarkitekt((select auth.uid()))
    ),
    false
  )
$function$;

CREATE OR REPLACE FUNCTION intern.kan_moderere_nanosamtale(samtale uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select exists (
    select 1 from public.nanosamtaler c
    where c.id = kan_moderere_nanosamtale.samtale
      and case
        when c.fagmiljo_id is null then intern.er_systemarkitekt((select auth.uid()))
        else intern.er_eget_medlem_i(c.fagmiljo_id, (select auth.uid()))
          and intern.er_lokal_admin_i(c.fagmiljo_id, (select auth.uid()))
      end
  )
$function$;

CREATE OR REPLACE FUNCTION intern.kan_moderere_rom(fagmiljo uuid, gruppe uuid, bruker uuid DEFAULT auth.uid())
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select coalesce(
    intern.har_aktivt_medlemskap(kan_moderere_rom.bruker)
    and case
      when kan_moderere_rom.gruppe is not null then intern.kan_moderere_gruppe(kan_moderere_rom.gruppe, kan_moderere_rom.bruker)
      when kan_moderere_rom.fagmiljo is not null then intern.er_lokal_admin_i(kan_moderere_rom.fagmiljo, kan_moderere_rom.bruker)
      else intern.er_systemarkitekt(kan_moderere_rom.bruker)
    end,
    false
  )
$function$;

CREATE OR REPLACE FUNCTION intern.kan_motta_fra(mottaker uuid, avsender uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select mottaker is not null
    and intern.har_aktivt_medlemskap(mottaker)
    and intern.tillater_direktemeldinger(mottaker)
    and not intern.har_blokkert(mottaker, avsender)
$function$;

CREATE OR REPLACE FUNCTION intern.kan_se_forslag(forslag uuid, bruker uuid DEFAULT auth.uid())
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select coalesce((
    select kan_se_forslag.bruker is not null
      and intern.har_aktivt_medlemskap(kan_se_forslag.bruker)
      and (
        (f.stilt_av = kan_se_forslag.bruker and intern.kan_lese_objekt(f.ressurs_id, kan_se_forslag.bruker))
        or intern.kan_behandle_forslag(f.ressurs_id, kan_se_forslag.bruker)
      )
    from public.endringsforslag f
    where f.id = kan_se_forslag.forslag
  ), false)
$function$;

CREATE OR REPLACE FUNCTION intern.kan_skrive_i_gruppechat(gruppe uuid, bruker uuid DEFAULT auth.uid())
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  return exists (select 1 from public.grupper g where g.id = kan_skrive_i_gruppechat.gruppe and g.status = 'aktiv')
    and intern.kan_lese_gruppechat(kan_skrive_i_gruppechat.gruppe, kan_skrive_i_gruppechat.bruker);
end
$function$;

CREATE OR REPLACE FUNCTION intern.kan_styre_diskusjon(traad diskusjoner)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select coalesce(
    traad.forfatter_id = (select auth.uid()) or intern.kan_moderere_diskusjon(traad),
    false
  )
$function$;

CREATE OR REPLACE FUNCTION intern.kan_styre_gruppe(gruppe uuid, bruker uuid DEFAULT auth.uid())
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select coalesce(
    intern.har_aktivt_medlemskap(kan_styre_gruppe.bruker)
    and (
      intern.grupperolle(kan_styre_gruppe.gruppe, kan_styre_gruppe.bruker) = 'ansvarlig'
      or (intern.er_systemarkitekt(kan_styre_gruppe.bruker)
          and exists (select 1 from public.grupper g where g.id = kan_styre_gruppe.gruppe and not g.hele_fagmiljoet))
    ),
    false
  )
$function$;

CREATE OR REPLACE FUNCTION intern.kan_vaere_med_i_gruppe(g grupper, bruker uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  return coalesce(
    kan_vaere_med_i_gruppe.bruker is not null
    and intern.har_aktivt_medlemskap(kan_vaere_med_i_gruppe.bruker)
    and (g.art = 'tverrfaglig' or intern.er_medlem_i(g.fagmiljo_id, kan_vaere_med_i_gruppe.bruker)),
    false
  );
end
$function$;

CREATE OR REPLACE FUNCTION intern.kategori_i_rom(kategori uuid, side text, fagmiljo uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select exists (
    select 1 from public.diskusjonskategorier k
    where k.id = kategori_i_rom.kategori
      and k.side = kategori_i_rom.side
      and k.fagmiljo_id is not distinct from kategori_i_rom.fagmiljo
  )
$function$;

CREATE OR REPLACE FUNCTION intern.kategorinavn(p_kategori uuid)
 RETURNS text
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  select k.navn from public.stoffkategorier k where k.id = p_kategori
$function$;

CREATE OR REPLACE FUNCTION intern.kategorirekke(p_forelder uuid)
 RETURNS uuid[]
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  select coalesce(array_agg(k.id order by k.posisjon, k.opprettet_kl, k.id), '{}')
  from public.stoffkategorier k
  where k.forelder_id is not distinct from p_forelder and k.arkivert_kl is null
$function$;

CREATE OR REPLACE FUNCTION intern.kildeovervaking_kjoring(j kildeovervaking_kjoringer)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  select jsonb_build_object(
    'id', j.id,
    'kjort_kl', j.kjort_kl,
    'mottatt_kl', j.mottatt_kl,
    'utlost', j.utlost,
    'prove', j.prove,
    'grunnlag', j.grunnlag,
    'feil', j.feil,
    'informative', j.informative,
    'lenke', j.lenke
  )
$function$;

CREATE OR REPLACE FUNCTION intern.kildesak_avslutt(sak bigint, utfall text, av uuid, agent text, data jsonb)
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
  forrige text;
begin
  select k.tilstand into forrige from public.kildefunn k where k.id = sak;
  update public.kildefunn k
  set tilstand = 'avsluttet', utfall = kildesak_avslutt.utfall, avsluttet_kl = greatest(now(), k.opprettet_kl), brukervarsel = null,
      versjon = k.versjon + 1, endret_kl = now()
  where k.id = sak;
  perform intern.kildesak_hendelse(sak, 'avsluttet', forrige, 'avsluttet', av, agent, coalesce(data, '{}'::jsonb) || jsonb_build_object('utfall', utfall));
end;
$function$;

CREATE OR REPLACE FUNCTION intern.kildesak_fagsak(k kildefunn)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  with
    -- De berørte regelversjonene slik redaktøren ser dem, hver med om nødstoppen er satt for akkurat den regelen.
    berorte as (
      -- `sperret` er sann når en aktiv sperre gjelder regelen (for regelen, for et
      -- verktøy den hører til, eller for alle), og `null` (ukjent) når en
      -- verktøysperre er aktiv, men funnet ikke oppgir regelens verktøy (et funn
      -- fra før verktøyene ble tatt med; neste kontroll fyller det inn).
      select o, jsonb_build_object('regel', b ->> 'regel', 'versjon', (b ->> 'versjon')::integer, 'hva', b ->> 'hva') as b,
        case
          when exists (
            select 1 from public.verktoysperrer s
            where s.opphevet_kl is null and (
              s.omfang = 'alle'
              or (s.omfang = 'regel' and s.mal = b ->> 'regel')
              or (s.omfang = 'verktoy' and exists (
                select 1 from jsonb_array_elements(coalesce(k.innhold -> 'berorte', '[]'::jsonb)) g, jsonb_array_elements_text(coalesce(g -> 'verktoy', '[]'::jsonb)) v
                where g ->> 'regel' = b ->> 'regel' and v = s.mal)))
          ) then true
          when exists (select 1 from public.verktoysperrer s where s.opphevet_kl is null and s.omfang = 'verktoy')
           and not exists (
             select 1 from jsonb_array_elements(coalesce(k.innhold -> 'berorte', '[]'::jsonb)) g
             where g ->> 'regel' = b ->> 'regel' and jsonb_typeof(g -> 'verktoy') = 'array') then null
          else false
        end as sperret
      from jsonb_array_elements(coalesce(k.sporsmal -> 'berorte', (
        select coalesce(jsonb_agg(jsonb_build_object('regel', g ->> 'regel', 'versjon', (g ->> 'versjon')::integer, 'hva', g ->> 'hvorfor')), '[]'::jsonb)
        from jsonb_array_elements(coalesce(k.innhold -> 'berorte', '[]'::jsonb)) g))) with ordinality as x(b, o)
    ),
    sperring as (
      select count(*) as alle, count(*) filter (where sperret) as sperrede, count(*) filter (where sperret is null) as ukjente
      from berorte
    )
  select jsonb_build_object(
    'id', k.id::text,
    'versjon', k.versjon,
    'fase', case k.tilstand when 'oppfolging' then 'oppfolging' when 'avsluttet' then 'avsluttet' else 'beslutning' end,
    'alvor', k.alvor,
    'prove', k.prove,
    'tittel', coalesce(k.sporsmal ->> 'tittel', 'Mulig sikkerhetsproblem: ' || k.etikett),
    'endring', coalesce(k.sporsmal ->> 'endring', k.konklusjon_tekst),
    'kilde', coalesce(k.sporsmal -> 'kilde', jsonb_build_object(
      'navn', k.etikett, 'lenke', null,
      'sammenlignet_kl', (select j.kjort_kl from public.kildeovervaking_kjoringer j where j.id = k.sist_sett_kjoring))),
    'berorte', (select coalesce(jsonb_agg(b || jsonb_build_object('sperret', sperret) order by o), '[]'::jsonb) from berorte),
    'relevans', coalesce(k.sporsmal ->> 'relevans', 'En agent har vurdert at en eksisterende plan kan være uforsvarlig. Det faglige spørsmålet og valgene legges frem så snart vurderingen er ferdig. Ved konkret fare kan regelen sperres med nødstoppen straks.'),
    'anbefaling', k.sporsmal -> 'anbefaling',
    'valg', coalesce((
      select jsonb_agg(v || intern.kildesak_valgvirkning(v ->> 'valg') order by o)
      from jsonb_array_elements(k.sporsmal -> 'valg') with ordinality as x(v, o)), '[]'::jsonb),
    -- Nødstoppen omtales bare for reglene den faktisk gjelder; de andre gir fortsatt planer.
    'status_na', (
      select case
        when k.tilstand <> 'avsluttet' and p.ukjente > 0 then
          'En nødstopp for et helt verktøy er aktiv, og det kan ikke avgjøres her om den gjelder alle de berørte reglene. Se Adminmeny → Kliniske verktøy.'
        when k.tilstand = 'avsluttet' or p.sperrede = 0 then coalesce(k.sporsmal ->> 'status_na', 'Verktøyet virker som før til en eventuell nødstopp settes.')
        when p.sperrede = p.alle and p.alle = 1 then 'Den berørte regelen er sperret med nødstoppen og gir ingen plan.'
        when p.sperrede = p.alle then format('Alle de %s berørte reglene er sperret med nødstoppen og gir ingen plan.', p.alle)
        -- Hvilke det er, står på hver berørt regel (`sperret`); teksten har ingen interne nøkler.
        else format('Nødstoppen er satt for %s av %s berørte regler, som ikke gir noen plan. De andre berørte reglene gir fortsatt planer som før.',
          p.sperrede, p.alle)
      end
      from sperring p),
    'opprettet_kl', k.opprettet_kl,
    -- Kilden har fått nytt innhold som ennå ikke er vurdert; saken avsluttes ikke før det er gjort.
    'nytt_innhold_kl', k.nytt_innhold_kl,
    'beslutning', case when k.valg is null then null else jsonb_build_object('valg', k.valg, 'merknad', k.valg_merknad, 'av', intern.profilnavn(k.valg_av), 'kl', k.valg_kl) end,
    -- Tidligere beslutninger i saken, eldste først, uten den som gjelder nå (et nytt spørsmål eller nytt kildeinnhold nullstiller den gjeldende).
    'tidligere', (
      select coalesce(jsonb_agg(jsonb_build_object('valg', h.data ->> 'valg', 'merknad', h.data ->> 'merknad', 'av', coalesce(intern.profilnavn(h.av), h.agent, 'Ukjent'), 'kl', h.kl) order by h.id), '[]'::jsonb)
      from public.kildefunn_hendelser h
      where h.funn = k.id and h.art = 'beslutning'
        and (k.valg is null or h.id <> (select max(x.id) from public.kildefunn_hendelser x where x.funn = k.id and x.art = 'beslutning'))),
    'tiltak', (
      select coalesce(jsonb_agg(jsonb_build_object(
          'tekst', intern.kildesak_tiltakstekst(t.art), 'art', t.art, 'regel', t.regel, 'status', t.status, 'endret_kl', t.endret_kl, 'lenke', t.lenke
        ) order by t.id), '[]'::jsonb)
      from public.kildefunn_tiltak t where t.funn = k.id),
    'avsluttet', case when k.tilstand = 'avsluttet' then jsonb_build_object('kl', k.avsluttet_kl, 'utfall', k.utfall) end
  )
$function$;

CREATE OR REPLACE FUNCTION intern.kildesak_ferdig(sak bigint, av uuid, agent text)
 RETURNS boolean
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
begin
  if exists (select 1 from public.kildefunn k where k.id = sak and k.tilstand = 'oppfolging' and k.nytt_innhold_kl is null)
     and exists (select 1 from public.kildefunn_tiltak t where t.funn = sak)
     and not exists (select 1 from public.kildefunn_tiltak t where t.funn = sak and t.status <> 'kontrollert') then
    perform intern.kildesak_avslutt(sak, 'tiltak_kontrollert', av, agent, '{}'::jsonb);
    return true;
  end if;
  return false;
end;
$function$;

CREATE OR REPLACE FUNCTION intern.kildesak_for_agent(sak bigint, versjon integer, agent text)
 RETURNS kildefunn
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
  rad public.kildefunn;
begin
  if not intern.kildesak_tekst(agent, 2, 200) then
    raise exception 'Oppgi hvem som har gjort arbeidet (2–200 tegn).' using errcode = '22023';
  end if;
  select * into rad from public.kildefunn k where k.id = sak for update;
  if not found then
    raise exception 'Sak nr. % finnes ikke.', sak using errcode = 'PT409';
  elsif rad.tilstand = 'avsluttet' then
    raise exception 'Sak nr. % er avsluttet. Ingenting er endret.', sak using errcode = 'PT409';
  elsif rad.versjon <> versjon then
    raise exception 'Sak nr. % er endret siden versjon % (nå %); les den på nytt. Ingenting er endret.', sak, versjon, rad.versjon using errcode = 'PT409';
  end if;
  return rad;
end;
$function$;

CREATE OR REPLACE FUNCTION intern.kildesak_hendelse(funn bigint, art text, fra text, til text, av uuid, agent text, data jsonb)
 RETURNS void
 LANGUAGE sql
 SET search_path TO ''
AS $function$
  insert into public.kildefunn_hendelser (funn, art, fra, til, av, agent, data)
  values (funn, art, fra, til, av, agent, coalesce(data, '{}'::jsonb))
$function$;

CREATE OR REPLACE FUNCTION intern.kildesak_sporsmal(k kildefunn, s jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
declare
  ugyldig constant text := 'Spørsmålet til redaktøren mangler noe eller har en form databasen ikke kjenner: ';
  valgene text[];
  b jsonb;
  v jsonb;
  berorte jsonb := '[]'::jsonb;
  valg jsonb := '[]'::jsonb;
  sammenlignet timestamptz;
begin
  if jsonb_typeof(s) is distinct from 'object' then
    raise exception '%spørsmålet er ikke et objekt.', ugyldig using errcode = '22023';
  end if;
  if not intern.kildesak_tekst(s ->> 'tittel', 5, 200) then raise exception '%tittel (5–200 tegn, ingen kontrollsum).', ugyldig using errcode = '22023'; end if;
  if not intern.kildesak_tekst(s ->> 'endring', 10, 2000) then raise exception '%endring (10–2000 tegn, ingen kontrollsum).', ugyldig using errcode = '22023'; end if;
  if not intern.kildesak_tekst(s ->> 'relevans', 10, 2000) then raise exception '%relevans (10–2000 tegn, ingen kontrollsum).', ugyldig using errcode = '22023'; end if;
  if not intern.kildesak_tekst(s ->> 'status_na', 5, 500) then raise exception '%status_na (5–500 tegn, ingen kontrollsum).', ugyldig using errcode = '22023'; end if;
  if jsonb_typeof(s -> 'kilde') is distinct from 'object' or not intern.kildesak_tekst(s -> 'kilde' ->> 'navn', 2, 300)
     or (s -> 'kilde' ->> 'lenke' is not null and ((s -> 'kilde' ->> 'lenke') !~ '^https://[^[:space:]]+$' or char_length(s -> 'kilde' ->> 'lenke') > 500)) then
    raise exception '%kilde med navn og eventuelt en https-lenke.', ugyldig using errcode = '22023';
  end if;
  sammenlignet := (s -> 'kilde' ->> 'sammenlignet_kl')::timestamptz;

  if jsonb_typeof(s -> 'berorte') is distinct from 'array' then raise exception '%berorte.', ugyldig using errcode = '22023'; end if;
  for b in select x from jsonb_array_elements(s -> 'berorte') x loop
    if not intern.kildesak_tekst(b ->> 'hva', 3, 300) or jsonb_typeof(b -> 'versjon') is distinct from 'number'
       or not exists (
         select 1 from jsonb_array_elements(coalesce(k.innhold -> 'berorte', '[]'::jsonb)) g
         where g ->> 'regel' = b ->> 'regel' and (g ->> 'versjon')::integer = (b ->> 'versjon')::integer
       ) then
      raise exception '%en berørt regel som funnet faktisk gjelder (regel og versjon), med hva som treffes.', ugyldig using errcode = '22023';
    end if;
    berorte := berorte || jsonb_build_array(jsonb_build_object('regel', b ->> 'regel', 'versjon', (b ->> 'versjon')::integer, 'hva', btrim(b ->> 'hva')));
  end loop;
  if (select count(distinct x ->> 'regel') from jsonb_array_elements(berorte) x) <> jsonb_array_length(berorte) then
    raise exception '%hver berørt regel bare én gang.', ugyldig using errcode = '22023';
  end if;
  if jsonb_array_length(berorte) = 0 and not k.prove then
    raise exception '%minst én berørt regel.', ugyldig using errcode = '22023';
  end if;

  if jsonb_typeof(s -> 'valg') is distinct from 'array' or jsonb_array_length(s -> 'valg') not between 2 and 4 then
    raise exception '%to til fire valg.', ugyldig using errcode = '22023';
  end if;
  for v in select x from jsonb_array_elements(s -> 'valg') x loop
    if (v ->> 'valg') is null or (v ->> 'valg') not in ('behold', 'revider', 'deaktiver', 'utsett') or not intern.kildesak_tekst(v ->> 'verktoyet', 5, 500) then
      raise exception '%hvert valg er behold, revider, deaktiver eller utsett, med hvordan verktøyet virker imens.', ugyldig using errcode = '22023';
    end if;
    if v ->> 'valg' = 'deaktiver' and (k.prove or jsonb_array_length(berorte) = 0) then
      raise exception '%deaktiver kan bare tilbys for en reell sak med berørte regler.', ugyldig using errcode = '22023';
    end if;
    valg := valg || jsonb_build_array(jsonb_build_object('valg', v ->> 'valg', 'verktoyet', btrim(v ->> 'verktoyet')));
  end loop;
  select array_agg(x ->> 'valg') into valgene from jsonb_array_elements(valg) x;
  if (select count(distinct x) from unnest(valgene) x) <> cardinality(valgene) then
    raise exception '%hvert valg bare én gang.', ugyldig using errcode = '22023';
  end if;

  if jsonb_typeof(s -> 'anbefaling') is distinct from 'object' or not ((s -> 'anbefaling' ->> 'valg') = any (valgene))
     or not intern.kildesak_tekst(s -> 'anbefaling' ->> 'begrunnelse', 10, 2000) or not intern.kildesak_tekst(s -> 'anbefaling' ->> 'av', 2, 200) then
    raise exception '%en anbefaling blant valgene, med begrunnelse og hvem som anbefaler.', ugyldig using errcode = '22023';
  end if;

  return jsonb_build_object(
    'tittel', btrim(s ->> 'tittel'),
    'endring', btrim(s ->> 'endring'),
    'kilde', jsonb_build_object('navn', btrim(s -> 'kilde' ->> 'navn'), 'lenke', s -> 'kilde' ->> 'lenke', 'sammenlignet_kl', sammenlignet),
    'berorte', berorte,
    'relevans', btrim(s ->> 'relevans'),
    'anbefaling', jsonb_build_object('valg', s -> 'anbefaling' ->> 'valg', 'begrunnelse', btrim(s -> 'anbefaling' ->> 'begrunnelse'), 'av', btrim(s -> 'anbefaling' ->> 'av')),
    'valg', valg,
    'status_na', btrim(s ->> 'status_na')
  );
end;
$function$;

CREATE OR REPLACE FUNCTION intern.kildesak_tekst(t text, minst integer, maks integer)
 RETURNS boolean
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$
  select t is not null and char_length(btrim(t)) between minst and maks and t !~ '[0-9A-Fa-f]{32,}'
$function$;

CREATE OR REPLACE FUNCTION intern.kildesak_tiltakstekst(art text)
 RETURNS text
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$
  select case art
    when 'nytt_grunnlag' then 'Nytt kontrollert sammenligningsgrunnlag for kilden'
    when 'ny_regelversjon' then 'Ny regelversjon med uavhengig klinisk godkjenning'
    when 'sperre' then 'Nødstopp for den berørte regelen'
  end
$function$;

CREATE OR REPLACE FUNCTION intern.kildesak_valgvirkning(valg text)
 RETURNS jsonb
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$
  select case valg
    when 'behold' then jsonb_build_object(
      'na', '[]'::jsonb,
      'deretter', jsonb_build_array(
        'Et nytt sammenligningsgrunnlag for kilden legges inn i en kontrollert endring.',
        'Når en senere kildekontroll bekrefter at kilden stemmer med grunnlaget, avsluttes saken.'))
    when 'revider' then jsonb_build_object(
      'na', '[]'::jsonb,
      'deretter', jsonb_build_array(
        'En ny versjon av regelen utarbeides i en kontrollert endring.',
        'Den nye versjonen tas i bruk først etter uavhengig klinisk kontroll og godkjenning; da avsluttes saken.'))
    when 'deaktiver' then jsonb_build_object(
      'na', jsonb_build_array('De berørte reglene sperres straks med nødstoppen, så de ikke gir noen plan.'),
      'deretter', jsonb_build_array('Sperren kan oppheves i Adminmeny → Kliniske verktøy når regelen er vurdert på nytt.'))
    when 'utsett' then jsonb_build_object(
      'na', '[]'::jsonb,
      'deretter', jsonb_build_array('Saken står åpen og venter fortsatt på en beslutning.'))
  end
$function$;

CREATE OR REPLACE FUNCTION intern.kjennetegn(p_type objekttype, p_innhold jsonb)
 RETURNS jsonb
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$
  select case
    when p_innhold is null then null
    when p_type = 'innholdselement' then jsonb_strip_nulls(jsonb_build_object(
      'panel', p_innhold -> 'panel', 'elementtype', p_innhold -> 'elementtype', 'posisjon', p_innhold -> 'posisjon',
      'data', case when jsonb_typeof(p_innhold -> 'data') = 'object' then (p_innhold -> 'data') - 'dokument' - 'rader' end))
    when p_type = 'infoside' then jsonb_strip_nulls(jsonb_build_object('navn', p_innhold -> 'navn', 'slug', p_innhold -> 'slug'))
    when p_type = 'referanse' then jsonb_strip_nulls(jsonb_build_object(
      'tittel', p_innhold -> 'tittel', 'aar', p_innhold -> 'aar', 'arkivert', p_innhold -> 'arkivert'))
    when p_type = 'kommentar' then jsonb_strip_nulls(jsonb_build_object('navn', p_innhold -> 'navn'))
    when p_type = 'intervallregelsett' then jsonb_strip_nulls(jsonb_build_object('analyttkode', p_innhold -> 'analyttkode'))
    when p_type = 'scenarioregelsett' then jsonb_strip_nulls(jsonb_build_object('modul', p_innhold -> 'modul'))
    when p_type = 'laboratorieanalytt' then jsonb_strip_nulls(jsonb_build_object('kode', p_innhold -> 'kode'))
    else '{}'::jsonb
  end
$function$;

CREATE OR REPLACE FUNCTION intern.ko_chatvarsel()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  slag text;
  samtale uuid;
begin
  if new.forfatter_id is null or new.slettet_kl is not null then
    return null;
  end if;
  -- Feltene leses bare i grenen for tabellen de finnes i.
  if tg_table_name = 'gruppemeldinger' then
    slag := 'gruppe';
    samtale := new.gruppe_id;
  else
    slag := 'direkte';
    samtale := new.samtale_id;
  end if;
  if exists (
    select 1 from intern.chatvarselmottakere(slag, samtale, new.forfatter_id) m(bruker_id)
    join public.pushabonnementer p on p.bruker_id = m.bruker_id
  ) then
    perform intern.rydd_chatvarselko();
    insert into intern.chatvarselko (melding, slag, samtale, avsender)
    values (new.id, slag, samtale, new.forfatter_id)
    on conflict (melding) do nothing;
    perform intern.chatvarsel_vekk();
  end if;
  return null;
end;
$function$;

CREATE OR REPLACE FUNCTION intern.koble_side_til_fest(p_side uuid, p_data jsonb, p_forfatter profiles)
 RETURNS text
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
  element uuid;
  gammel jsonb;
  utkast integer;
  publisert integer;
  status public.objektstatus;
  grenkobling boolean;
begin
  perform pg_advisory_xact_lock(hashtextextended('festkobling:' || p_side::text, 0));
  if not exists (select 1 from public.infosider s where s.objekt_id = p_side and s.tilstand = 'publisert') then
    raise exception 'Fagsiden er ikke publisert.' using errcode = 'PT404';
  end if;
  -- En aktiv gren med sitt eget koblingskort eier koblingen til den er publisert
  -- eller forkastet; en kobling ved siden av ville gitt siden to.
  grenkobling := coalesce((kuratering.aktiv_gren_for(p_side) ->> 'har_kobling')::boolean, false);
  select e.objekt_id into element from public.innholdselementer e
  where e.infoside_id = p_side and e.elementtype = 'legemiddelkobling' and e.panel <> 'fjernet'
  order by e.tilstand = 'publisert' desc limit 1;

  if element is null then
    perform intern.krev_ingen_grenkobling(grenkobling);
    status := intern.opprett_objekt_som('innholdselement', gen_random_uuid(), jsonb_build_object(
      'infoside', p_side, 'panel', 'preparater', 'posisjon', 0, 'elementtype', 'legemiddelkobling', 'data', p_data
    ), p_forfatter);
    perform intern.publiser_objekt(status.id, status.revisjon, p_forfatter);
    return 'laget';
  end if;

  select s.revisjon, s.publisert_revisjon into utkast, publisert from public.objektstatus s where s.id = element;
  if utkast is distinct from publisert then
    raise exception 'Koblingen på siden har et upublisert utkast fra redigeringen. Det publiseres eller tilbakestilles i appen først.' using errcode = 'PT409';
  end if;
  select e.data into gammel from public.innholdselementer e where e.objekt_id = element and e.tilstand = 'publisert';
  if gammel -> 'virkestoff' = p_data -> 'virkestoff' and coalesce(gammel -> 'vurdering', 'null') = coalesce(p_data -> 'vurdering', 'null') then
    return 'uendret';
  end if;
  if jsonb_array_length(coalesce(gammel -> 'virkestoff', '[]')) > 0 then
    raise exception 'Siden er alt koblet til %. En kobling som står, endres i en kurateringsgren eller i redigeringen.',
      (select string_agg(coalesce(x ->> 'navn', x ->> 'fest_id'), ', ') from jsonb_array_elements(gammel -> 'virkestoff') x)
      using errcode = '22023';
  end if;
  perform intern.krev_ingen_grenkobling(grenkobling);
  status := intern.lagre_objekt(element, utkast, (
    select jsonb_set(r.innhold, '{data}', p_data) from public.objektrevisjoner r where r.objekt_id = element and r.revisjon = publisert
  ), p_forfatter);
  perform intern.publiser_objekt(element, status.revisjon, p_forfatter);
  return 'oppdatert';
end;
$function$;

CREATE OR REPLACE FUNCTION intern.kommentarer_paa_tvers(objekt uuid DEFAULT NULL::uuid)
 RETURNS bigint
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select count(*)
  from (
    select r.regelsett_id as eier, r.kommentar_id as kommentar from public.intervallregler r
    union all select s.objekt_id, s.cutoff_innledning_id from public.intervallregelsett s where s.cutoff_innledning_id is not null
    union all select s.objekt_id, s.cutoff_kommentar_id from public.intervallregelsett s where s.cutoff_kommentar_id is not null
    union all select p.objekt_id, p.kommentar_id from public.scenarioplasseringer p
    union all select b.objekt_id, b.kommentar_id from public.thc_tekstbolker b
  ) k
  join public.ressursomfang re on re.objekt_id = k.eier
  left join public.ressursomfang rk on rk.objekt_id = k.kommentar
  where (kommentarer_paa_tvers.objekt is null or kommentarer_paa_tvers.objekt in (k.eier, k.kommentar))
    and (rk.omfang is distinct from 'fagmiljo' or rk.fagmiljo_id is distinct from re.fagmiljo_id)
$function$;

CREATE OR REPLACE FUNCTION intern.kontoavslag(aktor uuid, mal uuid, handling text)
 RETURNS text[]
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  fremmed_fagmiljo text;
  hva text;
begin
  if handling is null or handling not in ('passord', 'rolle', 'epost') then
    return array['22023', 'Ukjent kontooperasjon.'];
  end if;
  hva := case handling when 'epost' then 'ny e-postadresse' else 'nytt passord' end;
  if aktor is null or not exists (select 1 from public.profiles p where p.id = aktor) then
    return array['42501', 'Kontoen din finnes ikke lenger.'];
  end if;
  if mal is null or not exists (select 1 from public.profiles p where p.id = mal) then
    return array['P0002', 'Ukjent bruker.'];
  end if;

  if aktor = mal then
    return array['42501', case handling
      when 'rolle' then 'Du kan ikke endre din egen rolle.'
      when 'epost' then 'Du kan ikke endre din egen e-postadresse. Be en administrator om det.'
      else 'Du kan ikke gi deg selv nytt passord her. Bytt det fra kontoen din.'
    end];
  end if;

  if intern.er_systemarkitekt(aktor) then
    if intern.myndighetsniva(mal) >= 3 then
      return array['42501', case handling
        when 'rolle' then 'Rollen til en systemarkitekt kan ikke endres her.'
        else format('En systemarkitekt kan ikke få %s av en annen.', hva)
      end];
    end if;
    return null;
  end if;

  if handling = 'rolle' then
    return array['42501', 'Bare en systemarkitekt kan gjøre noen til administrator eller fjerne adminstatus.'];
  end if;

  if not exists (select 1 from intern.administrerte_fagmiljoer(aktor)) then
    return array['42501', 'Handlingen krever at du er administrator i et fagmiljø.'];
  end if;

  if intern.myndighetsniva(mal) >= 2 then
    return array['42501', format('En administrator eller systemarkitekt kan ikke få %s av deg.', hva)];
  end if;

  if not exists (
    select 1 from public.medlemskap m where m.bruker_id = mal and m.status <> 'deaktivert'
  ) then
    return array['42501', 'Brukeren er ikke medlem av noe fagmiljø du administrerer.'];
  end if;

  select f.navn into fremmed_fagmiljo
  from public.medlemskap m
  join public.fagmiljoer f on f.id = m.fagmiljo_id
  where m.bruker_id = mal and m.status <> 'deaktivert'
    and m.fagmiljo_id not in (select intern.administrerte_fagmiljoer(aktor))
  order by f.navn
  limit 1;

  if fremmed_fagmiljo is not null then
    return array['42501', format(
      'Brukeren hører også til «%s», som du ikke administrerer. Be en systemarkitekt om hjelp.', fremmed_fagmiljo
    )];
  end if;

  return null;
end;
$function$;

CREATE OR REPLACE FUNCTION intern.kontosperre_etter_endring()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  rad jsonb := case tg_op when 'DELETE' then to_jsonb(old) else to_jsonb(new) end;
begin
  if tg_table_name = 'fagmiljoer' then
    perform intern.synkroniser_kontosperre(x.bruker_id)
    from (select distinct m.bruker_id from public.medlemskap m where m.fagmiljo_id = (rad ->> 'id')::uuid) x;
  else
    perform intern.synkroniser_kontosperre((rad ->> 'bruker_id')::uuid);
  end if;
  return null;
end;
$function$;

CREATE OR REPLACE FUNCTION intern.kontroller_enhetsvarselformal()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
begin
  if new.tilgang is not null and not exists (
    select 1 from pg_catalog.pg_proc p
    where p.oid = new.tilgang and pg_catalog.oidvectortypes(p.proargtypes) = 'uuid' and p.prorettype = 'boolean'::regtype
  ) then
    raise exception 'Tilgangen til et formål må være (uuid) returns boolean.' using errcode = '23514';
  end if;
  if new.kontroll is not null and not exists (
    select 1 from pg_catalog.pg_proc p
    where p.oid = new.kontroll
      and pg_catalog.oidvectortypes(p.proargtypes) = 'uuid, text, jsonb, uuid'
      and p.prorettype = 'boolean'::regtype
  ) then
    raise exception 'Kontrollen til et formål må være (uuid, text, jsonb, uuid) returns boolean.' using errcode = '23514';
  end if;
  perform '' ~ new.sti_monster;
  return new;
end;
$function$;

CREATE OR REPLACE FUNCTION intern.kontroller_funksjonsbrytere()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  rad constant jsonb := case tg_op when 'DELETE' then to_jsonb(old) else to_jsonb(new) end;
  -- Bryterne endringen kan gjelde: én bryter eller godkjenning, eller et fagmiljø.
  bare_funksjon constant text := case when tg_table_name <> 'fagmiljoer' then rad ->> 'funksjon' end;
  bare_fagmiljo constant uuid := (case when tg_table_name = 'fagmiljoer' then rad ->> 'id' else rad ->> 'fagmiljo_id' end)::uuid;
  avslag text;
begin
  -- Bryterne i et arkivert fagmiljø gjelder ikke (`intern.funksjonstilstand`)
  -- og hindrer ingenting; de kontrolleres om fagmiljøet gjenåpnes.
  select intern.funksjonsbryteravslag(b.funksjon, b.fagmiljo_id, b.tilstand) into avslag
  from public.funksjonsbrytere b
  join public.fagmiljoer f on f.id = b.fagmiljo_id and f.status = 'aktiv'
  where (bare_funksjon is null or b.funksjon = bare_funksjon)
    and (bare_fagmiljo is null or b.fagmiljo_id = bare_fagmiljo)
    and intern.funksjonsbryteravslag(b.funksjon, b.fagmiljo_id, b.tilstand) is not null
  limit 1;
  if avslag is not null then
    raise exception '%', case tg_table_name
      when 'funksjonsbrytere' then avslag
      when 'fagmiljoer' then 'Slå av funksjonene som prøves ut eller er på i fagmiljøet først. ' || avslag
      else 'Slå av funksjonen i fagmiljøet først, så den ikke står på uten godkjenning.'
    end using errcode = '23514';
  end if;
  return null;
end;
$function$;

CREATE OR REPLACE FUNCTION intern.kontroller_gruppeansvar()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  gruppe uuid := (case tg_table_name when 'grupper' then to_jsonb(new) ->> 'id' else to_jsonb(new) ->> 'gruppe_id' end)::uuid;
begin
  if exists (select 1 from public.grupper g where g.id = gruppe and g.status = 'aktiv' and not g.hele_fagmiljoet)
    and (select count(*) from (
          select 1 from public.gruppemedlemskap m
          where m.gruppe_id = gruppe and m.status = 'aktiv' and m.rolle = 'ansvarlig'
          for share
        ) x) = 0
  then
    raise exception 'En aktiv gruppe må ha minst én ansvarlig.' using errcode = '23514';
  end if;
  return null;
end;
$function$;

CREATE OR REPLACE FUNCTION intern.kontroller_innholdsendring()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  e public.innholdsendringer;
begin
  select * into e from public.innholdsendringer x where x.id = new.id;
  if e.aktor <> 'bruker' and e.agent is null then
    raise exception 'En kuratering må avsluttes med intern.kuratering_rapport(agent, migrasjon, rapport), som oppgir agenten (docs/innholdsendringer.md).'
      using errcode = '23514';
  end if;
  if e.art = 'kuratering' and (
    e.rapport is null or (e.migrasjon is null and e.gren is null)
    or not exists (select 1 from public.endringsagenter a where a.nokkel = e.agent and a.art = 'ki-agent')
  ) then
    raise exception 'En kuratering må avsluttes med en rapport fra en registrert KI-agent: intern.kuratering_rapport(agent, migrasjon, rapport) (docs/innholdsendringer.md).'
      using errcode = '23514';
  end if;
  if e.rapport is not null and intern.antall_deler(e.id) <> e.deler_ved_rapport then
    raise exception 'Faginnholdet ble endret etter at rapporten ble skrevet. Rapporten skal være det siste i migrasjonen.'
      using errcode = '23514';
  end if;
  return null;
end;
$function$;

CREATE OR REPLACE FUNCTION intern.kontroller_legemiddelkobling()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  -- Et kort uten liste (som et nytt, tomt kort fra appen) er en side uten virkestoff.
  liste jsonb := coalesce(new.data -> 'virkestoff', '[]');
  vurdering jsonb := new.data -> 'vurdering';
  for_ider text[];
  nye text[];
  kontrollert jsonb;
  v jsonb;
begin
  if new.elementtype <> 'legemiddelkobling' or new.panel = 'fjernet' then
    return new;
  end if;
  if jsonb_typeof(new.data) is distinct from 'object' or jsonb_typeof(liste) is distinct from 'array' then
    raise exception 'Koblingen til FEST må ha en liste med virkestoff.' using errcode = '22023';
  end if;
  for v in select x from jsonb_array_elements(liste) x loop
    if jsonb_typeof(v) <> 'object' or jsonb_typeof(v -> 'fest_id') is distinct from 'string'
       or (v ? 'navn' and jsonb_typeof(v -> 'navn') not in ('string', 'null')) then
      raise exception 'Hvert virkestoff i koblingen har fest_id og navn.' using errcode = '22023';
    end if;
  end loop;
  if vurdering is not null and (
       jsonb_typeof(vurdering) <> 'object'
       or coalesce(vurdering ->> 'status', '') not in ('ingen_i_fest', 'trenger_vurdering')
       or char_length(btrim(coalesce(vurdering ->> 'begrunnelse', ''))) not between 1 and 1000) then
    raise exception 'En vurdering uten kobling har status ingen_i_fest eller trenger_vurdering og en begrunnelse.' using errcode = '22023';
  end if;
  if jsonb_array_length(liste) = 0 then
    return new;
  end if;
  if vurdering is not null then
    raise exception 'En kobling med virkestoff har ingen vurdering uten kobling.' using errcode = '22023';
  end if;

  select coalesce(array_agg(distinct x ->> 'fest_id'), '{}') into for_ider
  from public.innholdselementer o, jsonb_array_elements(case when jsonb_typeof(o.data -> 'virkestoff') = 'array' then o.data -> 'virkestoff' else '[]' end) x
  where o.objekt_id = new.objekt_id and o.tilstand <> new.tilstand;
  if tg_op = 'UPDATE' and jsonb_typeof(old.data -> 'virkestoff') = 'array' then
    for_ider := for_ider || array(select x ->> 'fest_id' from jsonb_array_elements(old.data -> 'virkestoff') x);
  end if;
  nye := array(select x ->> 'fest_id' from jsonb_array_elements(liste) x);
  if (select count(distinct x) from unnest(nye) x) <> cardinality(nye) then
    raise exception 'Det samme virkestoffet står flere ganger i koblingen.' using errcode = '22023';
  end if;
  nye := array(select x from unnest(nye) x where not (x = any (for_ider)));
  if cardinality(nye) = 0 then
    return new;
  end if;
  kontrollert := intern.festvirkestoff(nye);
  for v in select x from jsonb_array_elements(kontrollert) x loop
    if not exists (
      select 1 from jsonb_array_elements(liste) x
      where x ->> 'fest_id' = v ->> 'fest_id' and x ->> 'navn' = v ->> 'navn'
    ) then
      raise exception 'Virkestoffet % heter «%» i FEST; koblingen bruker FESTs navn.', v ->> 'fest_id', v ->> 'navn' using errcode = '22023';
    end if;
  end loop;
  return new;
end;
$function$;

CREATE OR REPLACE FUNCTION intern.kontroller_opptak()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  f public.fagmiljoer;
begin
  if new.status = 'deaktivert' or (tg_op = 'UPDATE' and old.status <> 'deaktivert') then
    return new;
  end if;
  select * into f from public.fagmiljoer x where x.id = new.fagmiljo_id;
  if f.status <> 'aktiv' then
    raise exception 'Fagmiljøet er arkivert og tar ikke imot medlemmer.'
      using errcode = '42501';
  end if;
  if not f.apent_for_medlemmer and not intern.er_systemarkitekt(new.bruker_id) then
    raise exception 'Fagmiljøet «%» tar ikke imot medlemmer ennå (startport S2).', f.navn
      using errcode = '42501';
  end if;
  return new;
end;
$function$;

CREATE OR REPLACE FUNCTION intern.kontroller_rapport(p_endring uuid, p_rapport jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
declare
  ukjent text;
  oppsummering text;
  seksjon jsonb;
  navn text;
  seksjoner jsonb := '[]'::jsonb;
  oppgitt text[] := '{}';
  faktisk text[];
  mangler text;
  ekstra text;
  ut jsonb;
  art text;
  liste jsonb;
  ny_seksjon jsonb;
begin
  if p_rapport is null or jsonb_typeof(p_rapport) <> 'object' then
    raise exception 'Rapporten må være et JSON-objekt.' using errcode = '22023';
  end if;
  select string_agg(k, ', ') into ukjent from jsonb_object_keys(p_rapport) k
  where k not in ('oppsummering', 'seksjoner', 'nye_opplysninger', 'korrigeringer', 'kildegrunnlag', 'mangler', 'lenker');
  if ukjent is not null then
    raise exception 'Rapporten har ukjente felt: %.', ukjent using errcode = '22023';
  end if;

  oppsummering := btrim(regexp_replace(coalesce(p_rapport ->> 'oppsummering', ''), '\s+', ' ', 'g'));
  if jsonb_typeof(p_rapport -> 'oppsummering') is distinct from 'string' or char_length(oppsummering) not between 1 and 500 then
    raise exception 'Rapporten må ha en oppsummering på mellom 1 og 500 tegn.' using errcode = '22023';
  end if;

  if jsonb_typeof(p_rapport -> 'seksjoner') is distinct from 'array' then
    raise exception 'Rapporten må ha seksjoner: en liste med det som er nytt, endret og fjernet i hver seksjon.' using errcode = '22023';
  end if;
  for seksjon in select jsonb_array_elements(p_rapport -> 'seksjoner') loop
    if jsonb_typeof(seksjon) <> 'object' then
      raise exception 'Rapporten: hver seksjon må være et objekt.' using errcode = '22023';
    end if;
    select string_agg(k, ', ') into ukjent from jsonb_object_keys(seksjon) k where k not in ('seksjon', 'nytt', 'endret', 'fjernet');
    if ukjent is not null then
      raise exception 'Rapporten: en seksjon har ukjente felt: %.', ukjent using errcode = '22023';
    end if;
    navn := seksjon ->> 'seksjon';
    if navn is null or navn !~ '^[a-z][a-z0-9_]*$' or char_length(navn) > 60 then
      raise exception 'Rapporten: «seksjon» må være nøkkelen til et panel på fagsiden, ikke «%».', navn using errcode = '22023';
    end if;
    if exists (select 1 from jsonb_array_elements(seksjoner) s where s ->> 'seksjon' = navn) then
      raise exception 'Rapporten: seksjonen % står flere ganger.', navn using errcode = '22023';
    end if;
    ny_seksjon := jsonb_build_object('seksjon', navn);
    foreach art in array array['nytt', 'endret', 'fjernet'] loop
      liste := intern.rapportliste(seksjon, art, 'seksjoner.' || navn || '.');
      if jsonb_array_length(liste) > 0 then
        ny_seksjon := ny_seksjon || jsonb_build_object(art, liste);
        oppgitt := oppgitt || (navn || ' (' || art || ')');
      end if;
    end loop;
    if ny_seksjon = jsonb_build_object('seksjon', navn) then
      raise exception 'Rapporten: seksjonen % sier ikke hva som er nytt, endret eller fjernet.', navn using errcode = '22023';
    end if;
    seksjoner := seksjoner || ny_seksjon;
  end loop;

  select coalesce(array_agg(s.seksjon || ' (' || s.art || ')' order by s.seksjon, s.art), '{}') into faktisk
  from intern.endringens_seksjoner(p_endring) s;
  select string_agg(x, ', ' order by x) into mangler from unnest(faktisk) x where x <> all (oppgitt);
  select string_agg(x, ', ' order by x) into ekstra from unnest(oppgitt) x where x <> all (faktisk);
  if mangler is not null then
    raise exception 'Rapporten nevner ikke alt som er endret: %.', mangler using errcode = '22023';
  end if;
  if ekstra is not null then
    raise exception 'Rapporten oppgir endringer som ikke er gjort: %.', ekstra using errcode = '22023';
  end if;

  ut := jsonb_build_object('oppsummering', oppsummering, 'seksjoner', seksjoner);
  foreach art in array array['nye_opplysninger', 'korrigeringer', 'kildegrunnlag', 'mangler'] loop
    liste := intern.rapportliste(p_rapport, art, '');
    if jsonb_array_length(liste) > 0 then
      ut := ut || jsonb_build_object(art, liste);
    end if;
  end loop;
  if exists (select 1 from intern.endringens_objekter(p_endring) o where o.type = 'referanse' and o.fra is null)
    and not ut ? 'kildegrunnlag' then
    raise exception 'Kurateringen har lagt til nye kilder; de skal stå i rapportens kildegrunnlag.' using errcode = '22023';
  end if;

  liste := intern.rapportliste(p_rapport, 'lenker', '');
  if not intern.er_endringslenker(array(select jsonb_array_elements_text(liste))) then
    raise exception 'Rapporten: lenkene må være til en PR eller commit på GitHub.' using errcode = '22023';
  end if;
  if jsonb_array_length(liste) > 0 then
    ut := ut || jsonb_build_object('lenker', liste);
  end if;
  return ut;
end;
$function$;

CREATE OR REPLACE FUNCTION intern.kontroller_redaktoransvar()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  fagmiljo uuid;
begin
  if tg_op = 'INSERT' then
    if new.tilbakekalt_kl is not null or new.tilbakekalt_av is not null then
      raise exception 'Et nytt redaktøransvar kan ikke være tilbakekalt.' using errcode = '22023';
    end if;
    if new.omrade = 'ressurs' and not intern.er_ressurstype((select o.type from public.redigerbare_objekter o where o.id = new.ressurs_id)) then
      raise exception 'Bare en fagside eller et regelsett kan få en egen redaktør.' using errcode = '22023';
    end if;
    if intern.redaktoransvarets_fagmiljo(new.omrade, new.ressurs_id, new.fagmiljo_id) is null
      and not intern.nasjonale_redaktorer_aktivert()
    then
      raise exception 'Nasjonalt redaktøransvar for fagsidene er ikke slått på ennå. Det slås på når Nanomol Fag har avklart hvordan godkjente forslag går inn i kurateringen.'
        using errcode = '42501';
    end if;
    -- Også rett i tabellen: mottakeren må være aktivt medlem av fagmiljøet
    -- (lokalt) eller av et fagmiljø (nasjonalt). Setningen har tatt den felles
    -- låsen (`redaktoransvar_serialiser`), så et medlemskap som avsluttes
    -- samtidig, er enten ferdig her eller venter; `for share` stopper en
    -- `repeatable read` som ser et gammelt bilde, med en serialiseringsfeil.
    fagmiljo := intern.redaktoransvarets_fagmiljo(new.omrade, new.ressurs_id, new.fagmiljo_id);
    perform 1 from public.medlemskap m
    where m.bruker_id = new.bruker_id and m.status = 'aktiv' and (fagmiljo is null or m.fagmiljo_id = fagmiljo)
    for share;
    if not found then
      raise exception 'Redaktøren må være aktivt medlem av fagmiljøet.' using errcode = 'PT409';
    end if;
    return new;
  end if;
  if old.tilbakekalt_kl is not null
    and (new.tilbakekalt_kl is distinct from old.tilbakekalt_kl or new.tilbakekalt_av is distinct from old.tilbakekalt_av)
  then
    raise exception 'Et tilbakekalt redaktøransvar kan ikke gjenopprettes. Gi et nytt.' using errcode = '42501';
  end if;
  if new.tilbakekalt_kl is not null and new.tilbakekalt_av is null and (select auth.uid()) is not null then
    new.tilbakekalt_av := (select auth.uid());
  end if;
  return new;
end;
$function$;

CREATE OR REPLACE FUNCTION intern.kontroller_tilgangsinvarianter()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  rad jsonb := case tg_op when 'DELETE' then to_jsonb(old) else to_jsonb(new) end;
  bruker uuid := (rad ->> 'bruker_id')::uuid;
  fagmiljo uuid := (case tg_table_name when 'fagmiljoer' then rad ->> 'id' else rad ->> 'fagmiljo_id' end)::uuid;
  konto_finnes boolean := bruker is not null and exists (select 1 from public.profiles p where p.id = bruker);
  aktive integer;
  primaere integer;
begin
  if tg_table_name in ('medlemskap', 'fagmiljoadministratorer') and konto_finnes then
    select count(*), count(*) filter (where x.primaer) into aktive, primaere
    from (
      select m.primaer from public.medlemskap m
      where m.bruker_id = bruker and m.status = 'aktiv'
      for share
    ) x;
    if primaere <> least(aktive, 1) then
      raise exception 'En konto med aktive medlemskap må ha nøyaktig ett av dem som primærmedlemskap.'
        using errcode = '23514';
    end if;
    if exists (
      select 1 from public.fagmiljoadministratorer a
      where a.bruker_id = bruker and a.til is null
        and not exists (
          select 1 from public.medlemskap m
          where m.bruker_id = a.bruker_id and m.fagmiljo_id = a.fagmiljo_id and m.status = 'aktiv'
        )
    ) then
      raise exception 'En lokal administrator må ha aktivt medlemskap i fagmiljøet.'
        using errcode = '23514';
    end if;
  end if;

  if (tg_table_name = 'fagmiljoadministratorer'
      or (tg_table_name = 'fagmiljoer'
          and (tg_op = 'INSERT' or (to_jsonb(old) ->> 'status') is distinct from (rad ->> 'status'))))
    and exists (select 1 from public.fagmiljoer f where f.id = fagmiljo and f.status = 'aktiv')
    and (select count(*) from (
          select 1 from public.fagmiljoadministratorer a
          where a.fagmiljo_id = fagmiljo and a.til is null
          for share
        ) x) = 0
  then
    raise exception 'Et aktivt fagmiljø må ha minst én aktiv administrator.'
      using errcode = '23514';
  end if;

  if tg_table_name = 'fagmiljoer' and (select count(*) from public.fagmiljoer f where f.standard) <> 1 then
    raise exception 'Nøyaktig ett fagmiljø må være standard for nye kontoer.'
      using errcode = '23514';
  end if;

  if tg_table_name = 'systemroller'
    and (select count(*) from (
          select 1 from public.systemroller s
          where s.rolle = 'systemarkitekt' and s.tilbakekalt_kl is null
          for share
        ) x) = 0
  then
    raise exception 'Den siste systemarkitekten kan ikke fjernes.'
      using errcode = '23514';
  end if;

  return null;
end;
$function$;

CREATE OR REPLACE FUNCTION intern.krev_agent(p_agent text, p_migrasjon text)
 RETURNS endringsagenter
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
declare
  agent public.endringsagenter;
begin
  select a.* into agent from public.endringsagenter a where a.nokkel = p_agent;
  if not found then
    raise exception 'Agenten «%» er ikke registrert i endringsagenter.', p_agent using errcode = '22023';
  end if;
  if p_migrasjon is null or p_migrasjon !~ '^[0-9]{14}_[a-z0-9_]+\.sql$' then
    raise exception 'Migrasjonen må oppgis med sitt eget filnavn (<14 sifre>_<navn>.sql), ikke «%».', p_migrasjon
      using errcode = '22023';
  end if;
  return agent;
end;
$function$;

CREATE OR REPLACE FUNCTION intern.krev_aktivt_medlemskap()
 RETURNS void
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  bruker uuid := (select auth.uid());
  rolle text := nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role';
begin
  if bruker is null and coalesce(rolle, 'service_role') = 'service_role' then
    return;
  end if;
  if not intern.har_aktivt_medlemskap(bruker) then
    raise exception 'Du har ikke lenger et aktivt medlemskap i OUSFAR.' using errcode = '42501';
  end if;
end;
$function$;

CREATE OR REPLACE FUNCTION intern.krev_direktemelding(melding uuid, bruker uuid)
 RETURNS direktemeldinger
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  m public.direktemeldinger;
begin
  select x.* into m
  from public.direktemeldinger x
  join public.direktesamtaler s on s.id = x.samtale_id
  where x.id = krev_direktemelding.melding
    and krev_direktemelding.bruker in (s.bruker_lav, s.bruker_hoy)
    and x.skrevet_kl >= now() - intern.direktemelding_lagringstid();
  if m.id is null then
    raise exception 'Meldingen finnes ikke, eller du har ikke tilgang til den.' using errcode = '42501';
  end if;
  return m;
end;
$function$;

CREATE OR REPLACE FUNCTION intern.krev_direktemeldinger()
 RETURNS uuid
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  aktor uuid := (select auth.uid());
begin
  perform intern.krev_aktivt_medlemskap();
  if not intern.direktemeldinger_aktivert() then
    raise exception 'Direktemeldingene er ikke slått på.' using errcode = '42501';
  end if;
  if aktor is null then
    raise exception 'Du må være logget inn.' using errcode = '42501';
  end if;
  return aktor;
end;
$function$;

CREATE OR REPLACE FUNCTION intern.krev_direktesamtale(samtale uuid, bruker uuid)
 RETURNS direktesamtaler
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  s public.direktesamtaler;
begin
  select * into s from public.direktesamtaler x where x.id = krev_direktesamtale.samtale;
  if s.id is null or krev_direktesamtale.bruker is null or krev_direktesamtale.bruker not in (s.bruker_lav, s.bruker_hoy) then
    raise exception 'Samtalen finnes ikke, eller du har ikke tilgang til den.' using errcode = '42501';
  end if;
  return s;
end;
$function$;

CREATE OR REPLACE FUNCTION intern.krev_endringsrett(objekt uuid, ny boolean DEFAULT false)
 RETURNS void
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  bruker uuid := (select auth.uid());
begin
  if bruker is null or intern.kan_endre_objekt(krev_endringsrett.objekt, bruker) then
    return;
  end if;
  if not krev_endringsrett.ny and not intern.kan_lese_objekt(krev_endringsrett.objekt, bruker) then
    raise exception 'Fant ikke objektet.' using errcode = 'PT404';
  end if;
  raise exception 'Du har ikke rettighet til å endre dette. Felles innhold endres av systemarkitektene, lokalt innhold av administratorene i fagmiljøet det hører til, og redaktørene endrer det de har ansvar for.'
    using errcode = '42501';
end;
$function$;

CREATE OR REPLACE FUNCTION intern.krev_felt(p_innhold jsonb, p_felt text[])
 RETURNS void
 LANGUAGE plpgsql
 IMMUTABLE
 SET search_path TO ''
AS $function$
declare
  avvik text;
begin
  if p_innhold is null or jsonb_typeof(p_innhold) <> 'object' then
    raise exception 'Innholdet må være et objekt.' using errcode = '22023';
  end if;

  select string_agg(k, ', ' order by k) into avvik
  from jsonb_object_keys(p_innhold) k
  where k <> all (p_felt);
  if avvik is not null then
    raise exception 'Ukjente felt: %.', avvik using errcode = '22023';
  end if;

  select string_agg(k, ', ' order by k) into avvik
  from unnest(p_felt) k
  where not p_innhold ? k;
  if avvik is not null then
    raise exception 'Mangler felt: %.', avvik using errcode = '22023';
  end if;
end;
$function$;

CREATE OR REPLACE FUNCTION intern.krev_forslag_til_behandling(forslag uuid)
 RETURNS endringsforslag
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  f public.endringsforslag;
begin
  perform intern.krev_aktivt_medlemskap();
  select * into f from public.endringsforslag e where e.id = krev_forslag_til_behandling.forslag for update;
  if f.id is null or not intern.kan_se_forslag(f.id) then
    raise exception 'Fant ikke forslaget.' using errcode = 'PT404';
  end if;
  if not intern.kan_behandle_forslag(f.ressurs_id) then
    raise exception 'Bare de som behandler forslag til dette innholdet, kan gjøre dette.' using errcode = '42501';
  end if;
  return f;
end;
$function$;

CREATE OR REPLACE FUNCTION intern.krev_funksjon(funksjon text, fagmiljo uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform intern.krev_aktivt_medlemskap();
  if not intern.funksjon_tilgjengelig(krev_funksjon.funksjon, krev_funksjon.fagmiljo, (select auth.uid())) then
    raise exception 'Finnes ikke.' using errcode = 'P0002';
  end if;
  return (select auth.uid());
end;
$function$;

CREATE OR REPLACE FUNCTION intern.krev_gruppechat(gruppe uuid)
 RETURNS void
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform intern.krev_aktivt_medlemskap();
  if not intern.gruppechat_aktivert() then
    raise exception 'Gruppechatten er ikke slått på.' using errcode = '42501';
  end if;
  if krev_gruppechat.gruppe is null or not intern.kan_lese_gruppechat(krev_gruppechat.gruppe) then
    raise exception 'Gruppen finnes ikke, eller du har ikke tilgang til den.' using errcode = '42501';
  end if;
end;
$function$;

CREATE OR REPLACE FUNCTION intern.krev_gruppemelding(melding uuid)
 RETURNS gruppemeldinger
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  m public.gruppemeldinger;
begin
  perform intern.krev_aktivt_medlemskap();
  if not intern.gruppechat_aktivert() then
    raise exception 'Gruppechatten er ikke slått på.' using errcode = '42501';
  end if;
  select * into m from public.gruppemeldinger x
  where x.id = krev_gruppemelding.melding
    and x.skrevet_kl >= now() - intern.gruppechat_lagringstid();
  if m.id is null or not intern.kan_lese_gruppechat(m.gruppe_id) then
    raise exception 'Meldingen finnes ikke, eller du har ikke tilgang til den.' using errcode = '42501';
  end if;
  return m;
end;
$function$;

CREATE OR REPLACE FUNCTION intern.krev_gruppemyndighet(aktor uuid, g grupper, mal uuid, handling text)
 RETURNS void
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  avslag text := intern.gruppeavslag(aktor, g, mal, handling);
begin
  if avslag is not null then
    raise exception '%', avslag using errcode = '42501';
  end if;
end;
$function$;

CREATE OR REPLACE FUNCTION intern.krev_gyldig_gruppe(navn text, beskrivelse text)
 RETURNS void
 LANGUAGE plpgsql
 IMMUTABLE
 SET search_path TO ''
AS $function$
begin
  if char_length(btrim(coalesce(krev_gyldig_gruppe.navn, ''))) not between 1 and 80 then
    raise exception 'Gruppen må ha et navn på høyst 80 tegn.' using errcode = '22023';
  end if;
  if char_length(btrim(coalesce(krev_gyldig_gruppe.beskrivelse, ''))) > 1000 then
    raise exception 'Beskrivelsen kan ha høyst 1000 tegn.' using errcode = '22023';
  end if;
end;
$function$;

CREATE OR REPLACE FUNCTION intern.krev_gyldig_gruppeoppgave(tittel text, beskrivelse jsonb, prioritet text)
 RETURNS void
 LANGUAGE plpgsql
 IMMUTABLE
 SET search_path TO ''
AS $function$
begin
  if tittel is null or char_length(btrim(tittel)) not between 1 and 140 then
    raise exception 'Overskriften må ha mellom 1 og 140 tegn.' using errcode = '22023';
  end if;
  if beskrivelse is not null and (jsonb_typeof(beskrivelse) <> 'object' or octet_length(beskrivelse::text) > 100000) then
    raise exception 'Beskrivelsen er for lang.' using errcode = '22023';
  end if;
  if prioritet is null or prioritet not in ('hoy', 'normal', 'lav') then
    raise exception 'Ukjent prioritet.' using errcode = '22023';
  end if;
end;
$function$;

CREATE OR REPLACE FUNCTION intern.krev_gyldig_kobling()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
  forventet public.objekttype :=
    case when new.niva = 'panel' then 'infoside' else 'innholdselement' end;
begin
  if (select o.type from public.redigerbare_objekter o where o.id = new.objekt_id)
    is distinct from forventet
  then
    raise exception 'Referanser på nivået % hører til et objekt av typen %.', new.niva, forventet
      using errcode = '22023';
  end if;

  -- Låsene tas i samme rekkefølge som slett_referanse tar dem: først
  -- objektet — samme nøkkellås som fremmednøkkelen ellers tar etterpå — så
  -- referanseraden. Ellers kunne en sletting og en ny sitering av samme
  -- referanse vente på hverandre i en vranglås.
  --
  -- Låsen på referanseraden gjør at en samtidig arkivering enten venter på
  -- denne siteringen og ser den, eller er ferdig før og blir sett her.
  perform 1 from public.redigerbare_objekter o where o.id = new.referanse_id for key share;
  perform 1 from public.referanser r
  where r.objekt_id = new.referanse_id and r.tilstand = new.tilstand
  for share;
  if exists (
    select 1 from public.referanser r
    where r.objekt_id = new.referanse_id and r.tilstand = new.tilstand and r.arkivert
  ) then
    raise exception 'En av referansene er arkivert og kan ikke brukes som kilde. Hent den fram igjen først.'
      using errcode = '22023';
  end if;
  return new;
end;
$function$;

CREATE OR REPLACE FUNCTION intern.krev_idebehandling(ide uuid)
 RETURNS void
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform intern.krev_aktivt_medlemskap();
  if public.kan_behandle_ide(krev_idebehandling.ide) then
    return;
  end if;
  if exists (select 1 from public.ideer i where i.id = krev_idebehandling.ide and i.gruppe_id is not null) then
    raise exception 'Bare de ansvarlige i gruppen kan behandle idéen.' using errcode = '42501';
  end if;
  raise exception 'Bare en systemarkitekt kan gjøre dette.' using errcode = '42501';
end;
$function$;

CREATE OR REPLACE FUNCTION intern.krev_idevalg_admin()
 RETURNS void
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
begin
  perform intern.krev_aktivt_medlemskap();
  if not public.er_systemarkitekt() then
    raise exception 'Bare en systemarkitekt kan gjøre dette.' using errcode = '42501';
  end if;
end;
$function$;

CREATE OR REPLACE FUNCTION intern.krev_ingen_grenkobling(p_grenkobling boolean)
 RETURNS void
 LANGUAGE plpgsql
 IMMUTABLE
 SET search_path TO ''
AS $function$
begin
  if p_grenkobling then
    raise exception 'Kurateringsgrenen for siden har sitt eget koblingskort. Koblingen settes i grenen og publiseres med den, eller grenen forkastes først.' using errcode = 'PT409';
  end if;
end;
$function$;

CREATE OR REPLACE FUNCTION intern.krev_innlogget()
 RETURNS uuid
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
declare
  bruker uuid := (select auth.uid());
begin
  if bruker is null then
    raise exception 'Bare innloggede kan delta i diskusjonene.' using errcode = '42501';
  end if;
  perform intern.krev_aktivt_medlemskap();
  return bruker;
end;
$function$;

CREATE OR REPLACE FUNCTION intern.krev_kategoriforelder(forelder uuid)
 RETURNS void
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
begin
  if forelder is not null and not exists (
    select 1 from public.stoffkategorier k
    where k.id = krev_kategoriforelder.forelder and k.forelder_id is null and k.arkivert_kl is null
  ) then
    raise exception 'Kategorien underkategorien skulle stå under, finnes ikke lenger.' using errcode = 'P0002';
  end if;
end;
$function$;

CREATE OR REPLACE FUNCTION intern.krev_kommentarer_i_fagmiljoet()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  rad jsonb := to_jsonb(new);
  eier uuid := intern.fortolkningsfagmiljo((rad ->> tg_argv[0])::uuid);
  nr integer := 1;
  kobling uuid;
begin
  while nr < tg_nargs loop
    kobling := (rad ->> tg_argv[nr])::uuid;
    if kobling is not null and intern.fortolkningsfagmiljo(kobling) is distinct from eier then
      raise exception 'Regelsettet kan bare bruke kommentarer fra sitt eget fagmiljø.' using errcode = '42501';
    end if;
    nr := nr + 1;
  end loop;
  return new;
end;
$function$;

CREATE OR REPLACE FUNCTION intern.krev_kommentarer_uten_plassholdere(p_ider uuid[])
 RETURNS void
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
declare
  navn text;
  plassholdere text[];
begin
  select k.navn, k.plassholdere into navn, plassholdere
  from public.kommentarer k
  where k.objekt_id = any (p_ider) and cardinality(k.plassholdere) > 0
  limit 1;
  if found then
    raise exception 'Kommentaren «%» har plassholdere (%) og kan ikke brukes i en konsentrasjonsregel.',
      navn, array_to_string(plassholdere, ', ') using errcode = '22023';
  end if;
end;
$function$;

CREATE OR REPLACE FUNCTION intern.krev_ledig_kategorinavn(forelder uuid, navn text, unntatt uuid DEFAULT NULL::uuid)
 RETURNS void
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
begin
  if exists (
    select 1 from public.stoffkategorier k
    where k.forelder_id is not distinct from krev_ledig_kategorinavn.forelder
      and lower(k.navn) = lower(btrim(krev_ledig_kategorinavn.navn))
      and k.id is distinct from krev_ledig_kategorinavn.unntatt
  ) then
    raise exception 'Det finnes alt en kategori som heter «%» her.', btrim(navn) using errcode = '23505';
  end if;
end;
$function$;

CREATE OR REPLACE FUNCTION intern.krev_medlemskapsmyndighet(aktor uuid, mal uuid, fagmiljo uuid, handling text)
 RETURNS void
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  avslag text[] := intern.medlemskapsavslag(aktor, mal, fagmiljo, handling);
begin
  if avslag is not null then
    raise exception '%', avslag[2] using errcode = avslag[1];
  end if;
end;
$function$;

CREATE OR REPLACE FUNCTION intern.krev_mobilgodkjenner(bruker uuid, krav jsonb)
 RETURNS void
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if not intern.mobilinnlogging_pa() or bruker is null or not intern.kan_bruke_tilgangsnokler(bruker) then
    raise exception 'Innlogging med mobilen er ikke slått på for kontoen din.' using errcode = '42501';
  end if;
  if bruker::text is distinct from krav ->> 'sub'
    or not intern.fersk_innlogging_med(bruker, krav, array['passkey'], (select f.fersk from intern.mobilinnlogging_frister() f))
  then
    raise exception 'Bekreft med tilgangsnøkkelen på nytt.' using errcode = '28000';
  end if;
end;
$function$;

CREATE OR REPLACE FUNCTION intern.krev_moderering(diskusjon uuid)
 RETURNS void
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  traad public.diskusjoner;
begin
  perform intern.krev_innlogget();
  select d.* into traad
  from public.diskusjoner d
  where d.id = krev_moderering.diskusjon and intern.kan_lese_rekkevidde(d.omfang, d.fagmiljo_id, d.gruppe_id);
  if traad.id is null or not intern.kan_moderere_diskusjon(traad) then
    raise exception 'Bare en moderator for siden kan skjule, vise eller fjerne innhold.' using errcode = '42501';
  end if;
  -- En arkivert tråd er frosset til den er hentet tilbake.
  if traad.arkivert_kl is not null then
    raise exception 'Tråden er arkivert eller finnes ikke.' using errcode = '42501';
  end if;
end;
$function$;

CREATE OR REPLACE FUNCTION intern.krev_myndighet(objekt uuid, handling text)
 RETURNS void
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  bruker uuid := (select auth.uid());
begin
  if bruker is null or intern.har_ressursmyndighet(krev_myndighet.objekt, bruker) then
    return;
  end if;
  perform intern.krev_endringsrett(krev_myndighet.objekt);
  raise exception 'Redaktører kan ikke %. Det gjør administratorene i fagmiljøet for lokalt innhold og systemarkitektene for felles innhold.', krev_myndighet.handling
    using errcode = '42501';
end;
$function$;

CREATE OR REPLACE FUNCTION intern.krev_myndighet_over(aktor uuid, mal uuid, handling text)
 RETURNS void
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  avslag text[] := intern.kontoavslag(aktor, mal, handling);
begin
  if avslag is not null then
    raise exception '%', avslag[2] using errcode = avslag[1];
  end if;
end;
$function$;

CREATE OR REPLACE FUNCTION intern.krev_nanomelding(melding uuid)
 RETURNS nanomeldinger
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  m public.nanomeldinger;
begin
  perform intern.krev_aktivt_medlemskap();
  select * into m from public.nanomeldinger x
  where x.id = krev_nanomelding.melding
    and x.skrevet_kl >= now() - intern.nanomeldinger_levetid();
  if m.id is null or not intern.kan_lese_nanosamtale(m.samtale_id, (select auth.uid())) then
    raise exception 'Meldingen finnes ikke, eller du har ikke tilgang til den.' using errcode = '42501';
  end if;
  return m;
end;
$function$;

CREATE OR REPLACE FUNCTION intern.krev_nanosamtale(samtale uuid)
 RETURNS void
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform intern.krev_aktivt_medlemskap();
  if not intern.kan_lese_nanosamtale(krev_nanosamtale.samtale, (select auth.uid())) then
    raise exception 'Samtalen finnes ikke, eller du har ikke tilgang til den.' using errcode = '42501';
  end if;
end;
$function$;

CREATE OR REPLACE FUNCTION intern.krev_objekttype()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
  rad jsonb := to_jsonb(new);
  nr integer := 0;
  kolonne text;
  kobling uuid;
  forventet public.objekttype;
  faktisk public.objekttype;
begin
  while nr < tg_nargs loop
    kolonne := tg_argv[nr];
    kobling := (rad ->> kolonne)::uuid;
    forventet := tg_argv[nr + 1]::public.objekttype;

    select o.type into faktisk
    from public.redigerbare_objekter o
    where o.id = kobling;
    if faktisk is distinct from forventet then
      raise exception 'Koblingen % må peke på et objekt av typen %.', kolonne, forventet
        using errcode = '22023';
    end if;

    if kolonne <> 'objekt_id'
      and rad ->> 'tilstand' = 'publisert'
      and not exists (
        select 1 from public.objekttilstander t
        where t.objekt_id = kobling and t.tilstand = 'publisert'
      )
    then
      raise exception 'Koblingen % peker på noe som ikke er publisert. Publiser det først.', kolonne
        using errcode = '22023';
    end if;

    nr := nr + 2;
  end loop;
  return new;
end;
$function$;

CREATE OR REPLACE FUNCTION intern.krev_opprettelsesrett(p_type objekttype, p_objekt uuid, p_innhold jsonb)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  bruker uuid := (select auth.uid());
  side text := p_innhold ->> 'infoside';
  regelsett text := nullif(current_setting('intern.regelsett_under_lagring', true), '');
begin
  if bruker is null or intern.har_ressursmyndighet(p_objekt, bruker) then
    return;
  end if;
  if p_type in ('infoside', 'referanse') then
    if intern.redaktoransvar_dekker(bruker, p_objekt) then
      raise exception 'Redaktører kan ikke lage fagsider eller referanser. Det gjør systemarkitektene.' using errcode = '42501';
    end if;
  else
    if intern.redaktoransvar_dekker(bruker, p_objekt) then
      return;
    end if;
    if p_type = 'innholdselement' and side ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
      and intern.redaktoransvar_dekker(bruker, side::uuid)
    then
      return;
    end if;
    if p_type = 'kommentar' and regelsett is not null and intern.redaktoransvar_dekker(bruker, regelsett::uuid) then
      perform set_config(
        'intern.nye_kommentarer',
        concat_ws(',', nullif(current_setting('intern.nye_kommentarer', true), ''), p_objekt::text),
        true
      );
      return;
    end if;
  end if;
  perform intern.krev_endringsrett(p_objekt, true);
end;
$function$;

CREATE OR REPLACE FUNCTION intern.krev_reaksjonsvalg(emoji text)
 RETURNS void
 LANGUAGE plpgsql
 IMMUTABLE
 SET search_path TO ''
AS $function$
begin
  if krev_reaksjonsvalg.emoji is null or not (krev_reaksjonsvalg.emoji = any (intern.reaksjonsvalg())) then
    raise exception 'Reaksjonen kan ikke brukes.' using errcode = '22023';
  end if;
end;
$function$;

CREATE OR REPLACE FUNCTION intern.krev_redaktor()
 RETURNS profiles
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
declare
  innlogget public.profiles;
begin
  perform intern.krev_aktivt_medlemskap();
  select p.* into innlogget
  from public.profiles p
  where p.id = (select auth.uid()) and intern.har_endringsrett_noe(p.id);
  if not found then
    raise exception 'Bare systemarkitektene, administratorene i fagmiljøene og redaktørene kan endre faginnholdet.' using errcode = '42501';
  end if;
  return innlogget;
end;
$function$;

CREATE OR REPLACE FUNCTION intern.krev_registerbruker()
 RETURNS uuid
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
declare
  bruker uuid := (select auth.uid());
begin
  if bruker is null then
    raise exception 'Bare innloggede kan endre stoffregisteret.' using errcode = '42501';
  end if;
  perform intern.krev_aktivt_medlemskap();
  if not intern.har_registerrett(bruker) then
    raise exception 'Du har ikke rett til å endre stoffregisteret.' using errcode = '42501';
  end if;
  return bruker;
end;
$function$;

CREATE OR REPLACE FUNCTION intern.krev_ressursomfang()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if tg_level = 'STATEMENT' then
    raise exception 'Rekkevidden til objektene kan endres, ikke fjernes.' using errcode = '42501';
  end if;
  if exists (select 1 from public.redigerbare_objekter o where o.id = old.objekt_id)
    and not exists (select 1 from public.ressursomfang r where r.objekt_id = old.objekt_id)
  then
    raise exception 'Objektet % må ha en rekkevidde; den kan endres, ikke fjernes.', old.objekt_id
      using errcode = '23514';
  end if;
  return null;
end;
$function$;

CREATE OR REPLACE FUNCTION intern.krev_sammenhengende_intervaller(p_objekt uuid, p_tilstand objekttilstand)
 RETURNS void
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
declare
  forrige public.intervallregler;
  regel public.intervallregler;
  antall integer := 0;
begin
  for regel in
    select r.* from public.intervallregler r
    where r.regelsett_id = p_objekt and r.tilstand = p_tilstand
    order by r.posisjon
  loop
    antall := antall + 1;
    if regel.posisjon <> antall then
      raise exception 'Intervallene er ikke nummerert fortløpende.' using errcode = '22023';
    end if;
    if antall = 1 then
      if regel.fra is not null then
        raise exception 'Det første intervallet må være åpent nedover.' using errcode = '22023';
      end if;
    elsif forrige.til is null or regel.fra is null then
      raise exception 'Bare det første og det siste intervallet kan være åpne.' using errcode = '22023';
    elsif regel.fra < forrige.til then
      raise exception 'Intervallene overlapper ved %.', intern.vis_tall(regel.fra) using errcode = '22023';
    elsif regel.fra > forrige.til then
      raise exception 'Det er et hull mellom % og %.', intern.vis_tall(forrige.til), intern.vis_tall(regel.fra)
        using errcode = '22023';
    end if;
    forrige := regel;
  end loop;

  if antall = 0 then
    raise exception 'Regelsettet må ha minst ett intervall.' using errcode = '22023';
  end if;
  if forrige.til is not null then
    raise exception 'Det siste intervallet må være åpent oppover.' using errcode = '22023';
  end if;
end;
$function$;

CREATE OR REPLACE FUNCTION intern.krev_scenarioform(p_innhold jsonb)
 RETURNS void
 LANGUAGE plpgsql
 IMMUTABLE
 SET search_path TO ''
AS $function$
declare
  e jsonb;
  s jsonb;
  u jsonb;
begin
  perform intern.krev_felt(
    p_innhold, array['modul', 'analytter', 'verdihjelp', 'forhold', 'parametere', 'scenarier']
  );
  perform intern.ra_tekst(p_innhold, 'modul');
  perform intern.ra_tekst(p_innhold, 'verdihjelp');
  perform intern.tekstliste(p_innhold, 'analytter');

  for e in select x from jsonb_array_elements(intern.liste(p_innhold, 'forhold')) x loop
    perform intern.krev_felt(e, array['nokkel', 'teller', 'nevner', 'nullmelding']);
    perform intern.ra_tekst(e, 'nokkel');
    perform intern.ra_tekst(e, 'nullmelding');
    perform intern.tekstliste(e, 'teller');
    perform intern.tekstliste(e, 'nevner');
  end loop;

  for e in select x from jsonb_array_elements(intern.liste(p_innhold, 'parametere')) x loop
    perform intern.krev_felt(e, array['nokkel', 'navn', 'verdi']);
    perform intern.ra_tekst(e, 'nokkel');
    perform intern.ra_tekst(e, 'navn');
    perform intern.tall(e, 'verdi');
  end loop;

  for s in select x from jsonb_array_elements(intern.liste(p_innhold, 'scenarier')) x loop
    perform intern.krev_felt(s, array['nokkel', 'pavist', 'vilkar', 'utfall']);
    perform intern.ra_tekst(s, 'nokkel');
    perform intern.tekstliste(s, 'pavist');
    for e in select x from jsonb_array_elements(intern.liste(s, 'vilkar')) x loop
      perform intern.krev_felt(e, array['forhold', 'operator', 'parameter']);
      perform intern.ra_tekst(e, 'forhold');
      perform intern.ra_tekst(e, 'operator');
      perform intern.ra_tekst(e, 'parameter');
    end loop;

    u := intern.objekt(s, 'utfall');
    case intern.ra_tekst(u, 'type')
      when 'manuell' then
        perform intern.krev_felt(u, array['type', 'melding', 'veiledning']);
        perform intern.ra_tekst(u, 'melding');
        perform intern.tekstliste(u, 'veiledning');
      when 'kommentarer' then
        perform intern.krev_felt(u, array['type', 'plasseringer', 'notiser']);
        perform intern.tekstliste(u, 'notiser');
        for e in select x from jsonb_array_elements(intern.liste(u, 'plasseringer')) x loop
          perform intern.krev_felt(e, array['rolle', 'merke', 'kommentar', 'koder']);
          if intern.ra_tekst(e, 'rolle') not in ('hoved', 'tillegg') then
            raise exception 'Rollen må være hoved eller tillegg.' using errcode = '22023';
          end if;
          perform intern.ra_tekst(e, 'merke');
          perform intern.id(e, 'kommentar');
          perform intern.tekstliste(e, 'koder');
        end loop;
      else
        raise exception 'Utfallet må være kommentarer eller manuell.' using errcode = '22023';
    end case;
  end loop;
end;
$function$;

CREATE OR REPLACE FUNCTION intern.krev_styre_gruppeoppgaver(gruppe uuid)
 RETURNS void
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if not intern.kan_styre_gruppe(krev_styre_gruppeoppgaver.gruppe) then
    raise exception 'Bare de ansvarlige i gruppen kan gjøre dette.' using errcode = '42501';
  end if;
end;
$function$;

CREATE OR REPLACE FUNCTION intern.krev_systemarkitekt(melding text DEFAULT 'Bare systemarkitektene kan gjøre dette.'::text)
 RETURNS profiles
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
declare
  innlogget public.profiles;
begin
  perform intern.krev_aktivt_medlemskap();
  select p.* into innlogget
  from public.profiles p
  where p.id = (select auth.uid()) and intern.er_systemarkitekt(p.id);
  if not found then
    raise exception '%', coalesce(krev_systemarkitekt.melding, 'Bare systemarkitektene kan gjøre dette.')
      using errcode = '42501';
  end if;
  return innlogget;
end;
$function$;

CREATE OR REPLACE FUNCTION intern.krev_thc_laste_deler(p_objekt uuid, p_innhold jsonb)
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
  faktor double precision;
  kurver jsonb;
  kurve jsonb;
  k public.thc_kurver;
begin
  if current_setting('far.endre_thc_laste_deler', true) is not distinct from 'ja' then
    return;
  end if;

  select r.konverteringsfaktor into faktor
  from public.thc_regelsett r
  where r.objekt_id = p_objekt and r.tilstand = 'publisert';
  if not found then
    return;
  end if;

  if intern.flyttall(p_innhold, 'konverteringsfaktor') is distinct from faktor then
    raise exception 'Konverteringsfaktoren er låst og kan bare endres i koden.' using errcode = '22023';
  end if;

  kurver := intern.objekt(p_innhold, 'kurver');
  for k in
    select * from public.thc_kurver x where x.objekt_id = p_objekt and x.tilstand = 'publisert'
  loop
    kurve := intern.objekt(kurver, k.rolle::text);
    if intern.tekst(kurve, 'navn') is distinct from k.navn
      or intern.flyttall(kurve, 'a1') is distinct from k.a1
      or intern.flyttall(kurve, 'k1') is distinct from k.k1
      or intern.flyttall(kurve, 'a2') is distinct from k.a2
      or intern.flyttall(kurve, 'k2') is distinct from k.k2
    then
      raise exception 'Utskillelseskurvene er låst og kan bare endres i koden.' using errcode = '22023';
    end if;
  end loop;
end;
$function$;

CREATE OR REPLACE FUNCTION intern.krev_to_kategorinivaer()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
begin
  if new.forelder_id is not null and (
    exists (select 1 from public.stoffkategorier k where k.id = new.forelder_id and k.forelder_id is not null)
    or exists (select 1 from public.stoffkategorier k where k.forelder_id = new.id)
  ) then
    raise exception 'Stoffregisteret har bare kategorier og underkategorier, ikke flere nivåer.' using errcode = '22023';
  end if;
  return new;
end;
$function$;

CREATE OR REPLACE FUNCTION intern.krev_uten_direktesperre(bruker uuid, motpart uuid)
 RETURNS void
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  case intern.direktesperre(bruker, motpart)
    when 'selv_av' then
      raise exception 'Du har slått av direktemeldinger. Slå dem på for å skrive.' using errcode = 'PT409';
    when 'selv_blokkert' then
      raise exception 'Du har blokkert denne personen. Opphev blokkeringen for å skrive.' using errcode = 'PT409';
    when 'mottaker' then
      raise exception 'Kan ikke motta nye direktemeldinger.' using errcode = 'PT409';
    else
      return;
  end case;
end;
$function$;

CREATE OR REPLACE FUNCTION intern.krev_uten_personnummer(tekst text)
 RETURNS void
 LANGUAGE plpgsql
 IMMUTABLE
 SET search_path TO ''
AS $function$
begin
  if intern.ligner_personnummer(tekst) then
    raise exception 'Teksten ser ut til å inneholde et fødselsnummer. Pasientopplysninger er ikke tillatt i Nanomol.'
      using errcode = '22023';
  end if;
end;
$function$;

CREATE OR REPLACE FUNCTION intern.kuratering_antall(p_side uuid, p_panel text, p_elementtype text, p_forventet integer)
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
  antall integer;
begin
  select count(*) into antall from intern.kuratering_kandidater(p_side, p_panel, p_elementtype, '{}'::jsonb);
  if antall is distinct from p_forventet then
    raise exception 'Forventet % % i panelet %, fant %. Siden er endret etter preflighten.',
      p_forventet, p_elementtype, p_panel, antall;
  end if;
end;
$function$;

CREATE OR REPLACE FUNCTION intern.kuratering_element(p_side uuid, p_panel text, p_elementtype text, p_nokkel jsonb, p_revisjon integer, p_kilde text DEFAULT NULL::text)
 RETURNS uuid
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
  treff uuid[];
  objekt uuid;
  utkast integer;
  publisert integer;
  kilde text;
  beskrivelse text := format('%s %s %s', p_panel, p_elementtype, coalesce(p_nokkel, '{}'::jsonb));
begin
  select array_agg(k) into treff from intern.kuratering_kandidater(p_side, p_panel, p_elementtype, p_nokkel) k;
  if coalesce(cardinality(treff), 0) <> 1 then
    raise exception 'Forventet nøyaktig ett element % på siden, fant %. Et duplikat eller parallelt redaksjonelt element må avklares først.',
      beskrivelse, coalesce(cardinality(treff), 0);
  end if;
  objekt := treff[1];

  -- Låst til transaksjonen er ferdig, så ingen lagring kommer imellom.
  select t.revisjon into utkast
  from public.objekttilstander t
  where t.objekt_id = objekt and t.tilstand = 'utkast'
  for update;
  select t.revisjon into publisert
  from public.objekttilstander t
  where t.objekt_id = objekt and t.tilstand = 'publisert';

  if publisert is null then
    raise exception 'Elementet % er ikke publisert.', beskrivelse;
  end if;
  if utkast is distinct from publisert then
    raise exception 'Elementet % har et upublisert utkast (revisjon %, publisert %).', beskrivelse, utkast, publisert;
  end if;
  if publisert is distinct from p_revisjon then
    raise exception 'Elementet % står på revisjon %, ikke % som preflighten kontrollerte.', beskrivelse, publisert, p_revisjon;
  end if;

  if p_kilde is not null then
    select r.kilde into kilde from public.objektrevisjoner r where r.objekt_id = objekt and r.revisjon = publisert;
    if kilde is distinct from p_kilde then
      raise exception 'Revisjon % av elementet % har kilden «%», ikke «%».', publisert, beskrivelse, kilde, p_kilde;
    end if;
  end if;
  return objekt;
end;
$function$;

CREATE OR REPLACE FUNCTION intern.kuratering_kandidater(p_side uuid, p_panel text, p_elementtype text, p_nokkel jsonb)
 RETURNS SETOF uuid
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  select distinct e.objekt_id
  from public.innholdselementer e
  where e.infoside_id = p_side and e.panel = p_panel and e.elementtype = p_elementtype
    and e.data @> coalesce(p_nokkel, '{}'::jsonb)
$function$;

CREATE OR REPLACE FUNCTION intern.kuratering_lagre(p_objekt uuid, p_revisjon integer, p_endring jsonb, p_kilde text)
 RETURNS integer
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
  innhold jsonb;
  publisert integer;
  status public.objektstatus;
begin
  if nullif(btrim(p_kilde), '') is null then
    raise exception 'En kuratering må ha en kilde i historikken.';
  end if;

  select r.innhold into innhold from public.objektrevisjoner r where r.objekt_id = p_objekt and r.revisjon = p_revisjon;
  select t.revisjon into publisert from public.objekttilstander t where t.objekt_id = p_objekt and t.tilstand = 'publisert';
  if innhold is null or publisert is distinct from p_revisjon then
    raise exception 'Objektet % er ikke publisert på revisjon %.', p_objekt, p_revisjon;
  end if;

  perform set_config('far.revisjonskilde', p_kilde, true);
  -- `lagre_utkast` avviser med PT409 om utkastet ikke lenger står på revisjonen.
  status := public.lagre_utkast(p_objekt, p_revisjon, innhold || p_endring);
  if status.revisjon = p_revisjon then
    raise notice 'Objektet % sto allerede slik kurateringen gir det.', p_objekt;
    return p_revisjon;
  end if;
  status := public.publiser_utkast(p_objekt, status.revisjon);
  return status.revisjon;
end;
$function$;

CREATE OR REPLACE FUNCTION intern.kuratering_nytt(p_side uuid, p_innhold jsonb, p_nokkel jsonb, p_kilde text)
 RETURNS uuid
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
  antall integer;
  objekt uuid;
begin
  if nullif(btrim(p_kilde), '') is null then
    raise exception 'En kuratering må ha en kilde i historikken.';
  end if;
  select count(*) into antall
  from intern.kuratering_kandidater(p_side, p_innhold->>'panel', p_innhold->>'elementtype', p_nokkel);
  if antall > 0 then
    raise exception 'Det finnes alt % element(er) % % % på siden.',
      antall, p_innhold->>'panel', p_innhold->>'elementtype', p_nokkel;
  end if;

  perform set_config('far.revisjonskilde', p_kilde, true);
  objekt := (public.opprett_utkast('innholdselement', p_innhold || jsonb_build_object('infoside', p_side))).id;
  perform public.publiser_utkast(objekt, 1);
  return objekt;
end;
$function$;

CREATE OR REPLACE FUNCTION intern.kuratering_rapport(p_agent text, p_migrasjon text, p_rapport jsonb)
 RETURNS uuid
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
  endring uuid := nullif(current_setting('far.endring', true), '')::uuid;
begin
  if endring is not null and not exists (
    select 1 from public.innholdsendringer e where e.id = endring and e.art = 'kuratering'
  ) then
    raise exception 'Kurateringsrapporten hører til en kuratering som er åpnet med intern.kuratering_start.' using errcode = '22023';
  end if;
  return intern.endring_rapport(p_agent, p_migrasjon, p_rapport);
end;
$function$;

CREATE OR REPLACE FUNCTION intern.kuratering_referanse(p_innhold jsonb, p_kilde text)
 RETURNS uuid
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
  onsket text := nullif(btrim(p_innhold->>'lenke'), '');
  treff uuid[];
begin
  if nullif(btrim(p_kilde), '') is null then
    raise exception 'En kuratering må ha en kilde i historikken.';
  end if;
  if onsket is null then
    raise exception 'En kilde i en kuratering må ha en lenke.';
  end if;
  -- Utkast og publiserte sammen, arkiverte rader medregnet: en referanse som
  -- bare finnes som utkast, eller der et utkast både bytter lenke og
  -- arkiveres, er også redaksjonelt arbeid kurateringen ikke skal gå forbi.
  -- Bare en referanse som er arkivert både i utkastet og publisert, er lagt
  -- bort og telles ikke.
  select array_agg(distinct r.objekt_id) into treff
  from public.referanser r
  where btrim(r.lenke) = onsket
    and exists (select 1 from public.referanser x where x.objekt_id = r.objekt_id and not x.arkivert);

  if cardinality(treff) > 1 then
    raise exception 'Lenken % står på % referanser. Duplikatene må avklares først.', onsket, cardinality(treff);
  end if;
  if cardinality(treff) = 1 then
    -- Den publiserte utgaven og utkastet skal begge ha lenken og ikke være
    -- arkivert: ellers er referansen under redigering.
    if not exists (select 1 from public.referanser r where r.objekt_id = treff[1] and r.tilstand = 'publisert')
      or exists (
        select 1 from public.referanser r
        where r.objekt_id = treff[1] and (r.arkivert or btrim(r.lenke) is distinct from onsket)
      ) then
      raise exception 'Lenken % står på en referanse som ikke er publisert med den lenken, eller som har et upublisert utkast med en annen lenke eller en arkivering. Utkastet må avklares først.',
        onsket;
    end if;
    return treff[1];
  end if;

  perform set_config('far.revisjonskilde', p_kilde, true);
  treff := array[(public.opprett_utkast('referanse', p_innhold || jsonb_build_object('lenke', onsket))).id];
  perform public.publiser_utkast(treff[1], 1);
  return treff[1];
end;
$function$;

CREATE OR REPLACE FUNCTION intern.kuratering_start(p_slug text, p_kurator text DEFAULT 'peohol'::text)
 RETURNS uuid
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
  kurator uuid;
  side uuid;
begin
  select p.id into kurator from public.profiles p where p.username = p_kurator and p.role = 'admin';
  select s.objekt_id into side from public.infosider s where s.tilstand = 'publisert' and s.slug = p_slug;

  if kurator is null then
    if side is not null and exists (select 1 from public.profiles) then
      raise exception 'Stoffsiden «%» finnes, men ikke administratoren %, som kurateringen føres på.', p_slug, p_kurator;
    end if;
    raise notice 'Fant ingen administrator %, så kurateringen av «%» hoppes over.', p_kurator, p_slug;
    return null;
  end if;
  if side is null then
    raise exception 'Fant ingen publisert stoffside med nøkkelen «%».', p_slug;
  end if;

  -- Ingen andre kan legge til, endre eller fjerne elementer eller referanser
  -- før kurateringen er ferdig, så det preflighten fant, står til den er
  -- skrevet. Lesing går som før.
  lock table public.innholdselementer, public.referanser in share row exclusive mode;
  perform set_config('request.jwt.claims', jsonb_build_object('sub', kurator, 'role', 'authenticated')::text, true);
  -- Det kurateringen endrer, føres som én kuratering, som må avsluttes med
  -- intern.kuratering_rapport (docs/innholdsendringer.md).
  perform set_config('far.kuratering', p_slug, true);
  return side;
end;
$function$;

CREATE OR REPLACE FUNCTION intern.kuratering_utfort(p_kilde text)
 RETURNS boolean
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  select exists (select 1 from public.objektrevisjoner r where r.kilde = p_kilde)
$function$;

CREATE OR REPLACE FUNCTION intern.laas_stoffkategori(kategori uuid)
 RETURNS stoffkategorier
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
  rad public.stoffkategorier;
begin
  select * into rad from public.stoffkategorier k where k.id = laas_stoffkategori.kategori for update;
  if rad.id is null then
    raise exception 'Kategorien finnes ikke lenger.' using errcode = 'P0002';
  end if;
  return rad;
end;
$function$;

CREATE OR REPLACE FUNCTION intern.laas_utkast(p_objekt uuid, p_forventet_revisjon integer)
 RETURNS objektrevisjoner
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
  gjeldende integer;
  revisjonen public.objektrevisjoner;
begin
  perform intern.krev_endringsrett(p_objekt);

  if p_forventet_revisjon is null then
    raise exception 'Revisjonen som ble åpnet, mangler.' using errcode = '22023';
  end if;

  select t.revisjon into gjeldende
  from public.objekttilstander t
  where t.objekt_id = p_objekt and t.tilstand = 'utkast'
  for update;
  if not found then
    raise exception 'Fant ikke objektet.' using errcode = 'PT404';
  end if;

  if gjeldende <> p_forventet_revisjon then
    raise exception 'Innholdet er endret av noen andre siden det ble åpnet.'
      using
        errcode = 'PT409',
        detail = jsonb_build_object(
          'gjeldende_revisjon', gjeldende,
          'forventet_revisjon', p_forventet_revisjon
        )::text;
  end if;

  select r.* into strict revisjonen
  from public.objektrevisjoner r
  where r.objekt_id = p_objekt and r.revisjon = gjeldende;
  return revisjonen;
end;
$function$;

CREATE OR REPLACE FUNCTION intern.lagre_kommentarendringer(p_kommentarer jsonb)
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
  kommentar jsonb;
  kommentar_id uuid;
begin
  if jsonb_typeof(p_kommentarer) is distinct from 'array' then
    raise exception 'Kommentarene må være en liste.' using errcode = '22023';
  end if;
  if jsonb_array_length(p_kommentarer) > 50 then
    raise exception 'Høyst 50 kommentarer kan lagres sammen med et regelsett.' using errcode = '22023';
  end if;

  for kommentar in
    select e.v from jsonb_array_elements(p_kommentarer) with ordinality e(v, nr) order by e.nr
  loop
    if jsonb_typeof(kommentar) is distinct from 'object' then
      raise exception 'En kommentar må være et objekt.' using errcode = '22023';
    end if;
    perform intern.krev_felt(kommentar, array['id', 'revisjon', 'innhold']);
    kommentar_id := intern.id(kommentar, 'id');
    if jsonb_typeof(kommentar -> 'revisjon') = 'null' then
      perform intern.opprett_objekt('kommentar', kommentar_id, kommentar -> 'innhold');
    else
      if (select o.type from public.redigerbare_objekter o where o.id = kommentar_id) is distinct from 'kommentar' then
        raise exception 'Fant ikke kommentaren som skulle lagres.' using errcode = 'PT404';
      end if;
      perform public.lagre_utkast(kommentar_id, intern.heltall(kommentar, 'revisjon'), kommentar -> 'innhold');
    end if;
  end loop;
end;
$function$;

CREATE OR REPLACE FUNCTION intern.lagre_objekt(p_objekt uuid, p_forventet integer, p_innhold jsonb, p_forfatter profiles)
 RETURNS objektstatus
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
  gjeldende public.objektrevisjoner := intern.laas_utkast(p_objekt, p_forventet);
  lagret jsonb;
begin
  lagret := intern.skriv(
    (select o.type from public.redigerbare_objekter o where o.id = p_objekt),
    p_objekt,
    'utkast',
    p_innhold
  );

  -- Uendret innhold gir ingen ny revisjon.
  if lagret is distinct from gjeldende.innhold then
    perform intern.ny_revisjon(p_objekt, 'endret', lagret, p_forfatter);
  else
    perform intern.del_koblinger(p_objekt);
  end if;
  return intern.status(p_objekt);
end;
$function$;

CREATE OR REPLACE FUNCTION intern.lagre_regelsett(p_type objekttype, objekt uuid, forventet_revisjon integer, innhold jsonb, kommentarer jsonb)
 RETURNS objektstatus
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  status public.objektstatus;
  ubrukt uuid;
begin
  perform intern.krev_redaktor();
  if (select o.type from public.redigerbare_objekter o where o.id = objekt) is distinct from p_type then
    raise exception 'Fant ikke regelsettet.' using errcode = 'PT404';
  end if;
  perform intern.krev_endringsrett(objekt);

  perform set_config('intern.regelsett_under_lagring', objekt::text, true);
  perform set_config('intern.nye_kommentarer', '', true);
  perform intern.lagre_kommentarendringer(kommentarer);
  status := public.lagre_utkast(objekt, forventet_revisjon, innhold);

  select k into ubrukt
  from unnest(string_to_array(nullif(current_setting('intern.nye_kommentarer', true), ''), ',')::uuid[]) k
  where not intern.tilhorer_ressurs(k, objekt)
  limit 1;
  perform set_config('intern.regelsett_under_lagring', '', true);
  perform set_config('intern.nye_kommentarer', '', true);
  if ubrukt is not null then
    raise exception 'En ny kommentar må brukes av regelsettet den lagres sammen med.' using errcode = '22023';
  end if;
  return status;
end;
$function$;

CREATE OR REPLACE FUNCTION intern.las_apen_ide(ide uuid)
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
begin
  perform 1 from public.ideer i where i.id = las_apen_ide.ide for update;
  if not public.ide_er_apen(las_apen_ide.ide) then
    raise exception 'Idéen er alt arkivert eller overført.' using errcode = 'PT409';
  end if;
end;
$function$;

CREATE OR REPLACE FUNCTION intern.las_direkteavsender(bruker uuid)
 RETURNS void
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select pg_advisory_xact_lock(hashtextextended('ousfar.direktemeldinger:' || las_direkteavsender.bruker::text, 0))
$function$;

CREATE OR REPLACE FUNCTION intern.las_direktevilkar(en uuid, to_ uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform pg_advisory_xact_lock_shared(hashtextextended('ousfar.tilgang', 0));
  perform 1 from public.chatvalg v
  where v.bruker_id in (las_direktevilkar.en, las_direktevilkar.to_)
  order by v.bruker_id
  for share;
end;
$function$;

CREATE OR REPLACE FUNCTION intern.las_egne_chatvalg(bruker uuid)
 RETURNS chatvalg
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v public.chatvalg;
begin
  insert into public.chatvalg (bruker_id) values (las_egne_chatvalg.bruker) on conflict (bruker_id) do nothing;
  select * into v from public.chatvalg x where x.bruker_id = las_egne_chatvalg.bruker for update;
  return v;
end;
$function$;

CREATE OR REPLACE FUNCTION intern.las_gruppe(gruppe uuid, grunn text)
 RETURNS grupper
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  g public.grupper;
begin
  perform intern.krev_aktivt_medlemskap();
  perform set_config('ousfar.tilgangsgrunn', grunn, true);
  select * into g from public.grupper x where x.id = las_gruppe.gruppe for update;
  if g.id is null or not (
    intern.kan_lese_gruppe(g.id)
    or (
      exists (
        select 1 from public.gruppemedlemskap m
        where m.gruppe_id = g.id and m.bruker_id = (select auth.uid()) and m.status = 'invitert'
      )
      and intern.kan_vaere_med_i_gruppe(g, (select auth.uid()))
    )
  ) then
    raise exception 'Gruppen finnes ikke, eller du har ikke tilgang til den.' using errcode = 'P0002';
  end if;
  return g;
end;
$function$;

CREATE OR REPLACE FUNCTION intern.las_gruppe_for_samhandling(gruppe uuid)
 RETURNS grupper
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  g public.grupper;
begin
  perform intern.krev_aktivt_medlemskap();
  select * into g from public.grupper x where x.id = las_gruppe_for_samhandling.gruppe for share;
  if g.id is null or not intern.kan_lese_gruppe(g.id) then
    raise exception 'Gruppen finnes ikke, eller du har ikke tilgang til den.' using errcode = 'P0002';
  end if;
  if g.status <> 'aktiv' then
    raise exception 'Gruppen er arkivert. Ingenting i den kan endres.' using errcode = 'PT409';
  end if;
  return g;
end;
$function$;

CREATE OR REPLACE FUNCTION intern.las_gruppechat(gruppe uuid, sletting boolean DEFAULT false)
 RETURNS gruppechatter
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  c public.gruppechatter;
begin
  perform intern.krev_aktivt_medlemskap();
  perform 1 from public.grupper g where g.id = las_gruppechat.gruppe for share;
  perform intern.krev_gruppechat(las_gruppechat.gruppe);
  if not intern.kan_skrive_i_gruppechat(las_gruppechat.gruppe)
    and not (las_gruppechat.sletting and intern.kan_moderere_gruppechat(las_gruppechat.gruppe))
  then
    raise exception 'Gruppen er arkivert. Det kan ikke skrives noe i chatten.' using errcode = 'PT409';
  end if;
  insert into public.gruppechatter (gruppe_id) values (las_gruppechat.gruppe) on conflict (gruppe_id) do nothing;
  select * into c from public.gruppechatter x where x.gruppe_id = las_gruppechat.gruppe for update;
  perform intern.slett_utgatte_gruppemeldinger(c.gruppe_id);
  return c;
end;
$function$;

CREATE OR REPLACE FUNCTION intern.las_gruppeoppgave(oppgave uuid)
 RETURNS gruppeoppgaver
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  gruppe uuid := (select o.gruppe_id from public.gruppeoppgaver o where o.id = las_gruppeoppgave.oppgave);
  o public.gruppeoppgaver;
begin
  perform intern.krev_aktivt_medlemskap();
  if gruppe is null or not intern.kan_lese_gruppe(gruppe) then
    raise exception 'Oppgaven finnes ikke, eller du har ikke tilgang til den.' using errcode = 'P0002';
  end if;
  perform intern.las_gruppe_for_samhandling(gruppe);
  select * into o from public.gruppeoppgaver x where x.id = las_gruppeoppgave.oppgave for update;
  if o.id is null then
    raise exception 'Oppgaven finnes ikke, eller du har ikke tilgang til den.' using errcode = 'P0002';
  end if;
  return o;
end;
$function$;

CREATE OR REPLACE FUNCTION intern.las_nanosamtale(samtale uuid)
 RETURNS nanosamtaler
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  c public.nanosamtaler;
begin
  perform intern.krev_nanosamtale(las_nanosamtale.samtale);
  select * into c from public.nanosamtaler x where x.id = las_nanosamtale.samtale for update;
  -- Tilgangen leses på nytt med raden låst, så en samtidig endring av
  -- medlemskapet ikke slipper en skriving gjennom.
  perform intern.krev_nanosamtale(las_nanosamtale.samtale);
  delete from public.nanomeldinger m
  where m.samtale_id = c.id and m.skrevet_kl < now() - intern.nanomeldinger_levetid();
  return c;
end;
$function$;

CREATE OR REPLACE FUNCTION intern.las_oppgave_for_endring(oppgave uuid)
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
  naa public.oppgavestatus;
begin
  select o.status into naa from public.oppgaver o where o.id = las_oppgave_for_endring.oppgave for update;
  if naa is null or naa = 'utfort' then
    raise exception 'Oppgaven finnes ikke, eller er utført.' using errcode = 'PT409';
  elsif naa = 'haandteres' then
    raise exception 'Oppgaven håndteres av en agent. Frigi den først.' using errcode = 'PT409';
  end if;
end;
$function$;

CREATE OR REPLACE FUNCTION intern.las_stillingslisten()
 RETURNS void
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select pg_advisory_xact_lock(hashtextextended('ousfar.stillinger', 0))
$function$;

CREATE OR REPLACE FUNCTION intern.las_tilgang(aktor uuid, grunn text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if current_setting('transaction_isolation') <> 'read committed' then
    raise exception 'Kontooperasjonene må kjøres i read committed.' using errcode = '25001';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('ousfar.tilgang', 0));
  perform set_config('ousfar.tilgangsaktor', coalesce(aktor::text, ''), true);
  perform set_config('ousfar.tilgangsgrunn', grunn, true);
end;
$function$;

CREATE OR REPLACE FUNCTION intern.legg_i_epostko(formal text, eposter jsonb)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
$function$;

CREATE OR REPLACE FUNCTION intern.les(p_type objekttype, p_objekt uuid, p_tilstand objekttilstand)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
declare
  innhold jsonb;
begin
  execute format('select intern.%I($1, $2)', 'les_' || p_type::text)
    into innhold
    using p_objekt, p_tilstand;
  return innhold;
end;
$function$;

CREATE OR REPLACE FUNCTION intern.les_infoside(p_objekt uuid, p_tilstand objekttilstand)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  select jsonb_build_object('navn', s.navn)
    || case when s.slug = intern.stoffslug(s.navn) then '{}'::jsonb else jsonb_build_object('slug', s.slug) end
    || coalesce(
    (
      select jsonb_build_object('panelreferanser', jsonb_object_agg(p.panel, p.ider))
      from (
        select k.panel, jsonb_agg(k.referanse_id order by k.nr) as ider
        from public.gjeldende_referansekoblinger k
        where k.objekt_id = s.objekt_id and k.tilstand = s.tilstand and k.niva = 'panel'
        group by k.panel
      ) p
      having count(*) > 0
    ),
    '{}'::jsonb
  )
  from public.infosider s
  where s.objekt_id = p_objekt and s.tilstand = p_tilstand
$function$;

CREATE OR REPLACE FUNCTION intern.les_innholdselement(p_objekt uuid, p_tilstand objekttilstand)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  select jsonb_build_object(
    'infoside', e.infoside_id,
    'panel', e.panel,
    'posisjon', e.posisjon,
    'elementtype', e.elementtype,
    'data', e.data
  ) || coalesce(
    (
      select jsonb_build_object('referanser', jsonb_agg(k.referanse_id order by k.nr))
      from public.gjeldende_referansekoblinger k
      where k.objekt_id = e.objekt_id and k.tilstand = e.tilstand and k.niva = 'element'
      having count(*) > 0
    ),
    '{}'::jsonb
  )
  from public.innholdselementer e
  where e.objekt_id = p_objekt and e.tilstand = p_tilstand
$function$;

CREATE OR REPLACE FUNCTION intern.les_intervallregelsett(p_objekt uuid, p_tilstand objekttilstand)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  select jsonb_build_object(
    'analyttkode', s.analyttkode,
    'enhet', s.enhet,
    'desimaler', s.desimaler,
    'skillepunkter', coalesce(
      (
        select jsonb_agg(r.fra order by r.posisjon)
        from public.intervallregler r
        where r.regelsett_id = s.objekt_id and r.tilstand = s.tilstand and r.posisjon > 1
      ),
      '[]'::jsonb
    ),
    'intervaller', coalesce(
      (
        select jsonb_agg(
          jsonb_build_object('niva', r.niva, 'handling', r.handling, 'kommentar', r.kommentar_id)
          order by r.posisjon
        )
        from public.intervallregler r
        where r.regelsett_id = s.objekt_id and r.tilstand = s.tilstand
      ),
      '[]'::jsonb
    ),
    'ringegrense', s.ringegrense,
    'cutoff', case
      when s.cutoff_innledning_id is null then null
      else jsonb_build_object('innledning', s.cutoff_innledning_id, 'kommentar', s.cutoff_kommentar_id)
    end
  )
  from public.intervallregelsett s
  where s.objekt_id = p_objekt and s.tilstand = p_tilstand
$function$;

CREATE OR REPLACE FUNCTION intern.les_kommentar(p_objekt uuid, p_tilstand objekttilstand)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  select jsonb_build_object('navn', k.navn, 'tekst', k.tekst, 'plassholdere', to_jsonb(k.plassholdere))
  from public.kommentarer k
  where k.objekt_id = p_objekt and k.tilstand = p_tilstand
$function$;

CREATE OR REPLACE FUNCTION intern.les_laboratorieanalytt(p_objekt uuid, p_tilstand objekttilstand)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  select jsonb_build_object(
    'kode', a.kode,
    'hovedside', a.hovedside_id,
    'komponenter', coalesce(
      (
        select jsonb_agg(k.infoside_id order by k.posisjon)
        from public.analyttkomponenter k
        where k.analytt_id = a.objekt_id and k.tilstand = a.tilstand
      ),
      '[]'::jsonb
    )
  )
  from public.laboratorieanalytter a
  where a.objekt_id = p_objekt and a.tilstand = p_tilstand
$function$;

CREATE OR REPLACE FUNCTION intern.les_referanse(p_objekt uuid, p_tilstand objekttilstand)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  select jsonb_build_object(
    'tittel', r.tittel,
    'forfattere', r.forfattere,
    'aar', r.aar,
    'lenke', r.lenke,
    'arkivert', r.arkivert
  )
  from public.referanser r
  where r.objekt_id = p_objekt and r.tilstand = p_tilstand
$function$;

CREATE OR REPLACE FUNCTION intern.les_scenarioregelsett(p_objekt uuid, p_tilstand objekttilstand)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  select jsonb_build_object(
    'modul', r.modul,
    'analytter', coalesce(
      (select jsonb_agg(a.kode order by a.posisjon) from public.scenarioanalytter a
       where a.objekt_id = r.objekt_id and a.tilstand = r.tilstand),
      '[]'
    ),
    'verdihjelp', r.verdihjelp,
    'forhold', coalesce(
      (select jsonb_agg(jsonb_build_object(
         'nokkel', f.nokkel,
         'teller', coalesce((select jsonb_agg(l.kode order by l.posisjon) from public.scenarioforholdsledd l
           where l.objekt_id = f.objekt_id and l.tilstand = f.tilstand and l.forhold = f.nokkel and l.del = 'teller'), '[]'),
         'nevner', coalesce((select jsonb_agg(l.kode order by l.posisjon) from public.scenarioforholdsledd l
           where l.objekt_id = f.objekt_id and l.tilstand = f.tilstand and l.forhold = f.nokkel and l.del = 'nevner'), '[]'),
         'nullmelding', f.nullmelding
       ) order by f.posisjon)
       from public.scenarioforhold f where f.objekt_id = r.objekt_id and f.tilstand = r.tilstand),
      '[]'
    ),
    'parametere', coalesce(
      (select jsonb_agg(jsonb_build_object('nokkel', p.nokkel, 'navn', p.navn, 'verdi', p.verdi) order by p.posisjon)
       from public.scenarioparametere p where p.objekt_id = r.objekt_id and p.tilstand = r.tilstand),
      '[]'
    ),
    'scenarier', coalesce(
      (select jsonb_agg(jsonb_build_object(
         'nokkel', s.nokkel,
         'pavist', coalesce((select jsonb_agg(a.kode order by a.posisjon)
           from public.scenariopavist pa
           join public.scenarioanalytter a on a.objekt_id = pa.objekt_id and a.tilstand = pa.tilstand and a.kode = pa.kode
           where pa.objekt_id = s.objekt_id and pa.tilstand = s.tilstand and pa.scenario = s.nokkel), '[]'),
         'vilkar', coalesce((select jsonb_agg(jsonb_build_object(
             'forhold', v.forhold, 'operator', v.operator, 'parameter', v.parameter) order by v.posisjon)
           from public.scenariovilkar v
           where v.objekt_id = s.objekt_id and v.tilstand = s.tilstand and v.scenario = s.nokkel), '[]'),
         'utfall', case s.utfall
           when 'manuell' then jsonb_build_object(
             'type', 'manuell',
             'melding', s.melding,
             'veiledning', coalesce((select jsonb_agg(t.tekst order by t.posisjon) from public.scenariotekster t
               where t.objekt_id = s.objekt_id and t.tilstand = s.tilstand and t.scenario = s.nokkel
                 and t.art = 'veiledning'), '[]'))
           else jsonb_build_object(
             'type', 'kommentarer',
             'plasseringer', coalesce((select jsonb_agg(jsonb_build_object(
                 'rolle', pl.rolle,
                 'merke', pl.merke,
                 'kommentar', pl.kommentar_id,
                 'koder', coalesce((select jsonb_agg(k.kode order by k.posisjon) from public.scenarioplasseringskoder k
                   where k.objekt_id = pl.objekt_id and k.tilstand = pl.tilstand and k.scenario = pl.scenario
                     and k.plassering = pl.posisjon), '[]')
               ) order by pl.posisjon)
               from public.scenarioplasseringer pl
               where pl.objekt_id = s.objekt_id and pl.tilstand = s.tilstand and pl.scenario = s.nokkel), '[]'),
             'notiser', coalesce((select jsonb_agg(t.tekst order by t.posisjon) from public.scenariotekster t
               where t.objekt_id = s.objekt_id and t.tilstand = s.tilstand and t.scenario = s.nokkel
                 and t.art = 'notis'), '[]'))
         end
       ) order by s.posisjon)
       from public.scenarier s where s.objekt_id = r.objekt_id and s.tilstand = r.tilstand),
      '[]'
    )
  )
  from public.scenarioregelsett r
  where r.objekt_id = p_objekt and r.tilstand = p_tilstand
$function$;

CREATE OR REPLACE FUNCTION intern.les_thc_regelsett(p_objekt uuid, p_tilstand objekttilstand)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO ''
 SET extra_float_digits TO '1'
AS $function$
  select jsonb_build_object(
    'konverteringsfaktor', to_jsonb(r.konverteringsfaktor),
    'kurver', (
      select jsonb_object_agg(k.rolle::text, jsonb_build_object(
        'navn', k.navn, 'a1', to_jsonb(k.a1), 'k1', to_jsonb(k.k1), 'a2', to_jsonb(k.a2), 'k2', to_jsonb(k.k2)
      ))
      from public.thc_kurver k
      where k.objekt_id = r.objekt_id and k.tilstand = r.tilstand
    ),
    'maleusikkerhet', jsonb_build_object(
      'cv_thc', to_jsonb(r.cv_thc),
      'cv_kreatinin', to_jsonb(r.cv_kreatinin),
      'faktor_under_cutoff', to_jsonb(r.faktor_under_cutoff)
    ),
    'sikkerhetsmarginer', (
      select coalesce(jsonb_agg(jsonb_build_object('margin', to_jsonb(m.margin), 'z', to_jsonb(m.z)) order by m.margin), '[]'::jsonb)
      from public.thc_sikkerhetsmarginer m
      where m.objekt_id = r.objekt_id and m.tilstand = r.tilstand
    ),
    'standard_sikkerhetsmargin', to_jsonb(r.standard_sikkerhetsmargin),
    'konsentrasjonsnivaer', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'navn', n.navn, 'nedre', to_jsonb(n.nedre), 'nylig_inntak', n.nylig_inntak
      ) order by n.posisjon), '[]'::jsonb)
      from public.thc_konsentrasjonsnivaer n
      where n.objekt_id = r.objekt_id and n.tilstand = r.tilstand
    ),
    'bruksmonstre', (
      select jsonb_object_agg(
        case when b.kronisk then 'kronisk' else 'ikke_kronisk' end,
        jsonb_build_object('vanskelig_over', b.vanskelig_over, 'nytt_inntak_over', b.nytt_inntak_over)
      )
      from public.thc_bruksmonstre b
      where b.objekt_id = r.objekt_id and b.tilstand = r.tilstand
    ),
    'varsel_dager_mellom', r.varsel_dager_mellom,
    'kort_tid_dager', r.kort_tid_dager,
    'med_sporsmalsetning', to_jsonb(r.med_sporsmalsetning),
    'tekstbolker', (
      select jsonb_object_agg(t.nokkel, t.kommentar_id)
      from public.thc_tekstbolker t
      where t.objekt_id = r.objekt_id and t.tilstand = r.tilstand
    )
  )
  from public.thc_regelsett r
  where r.objekt_id = p_objekt and r.tilstand = p_tilstand
$function$;

CREATE OR REPLACE FUNCTION intern.lesbar_diskusjon(diskusjon uuid)
 RETURNS diskusjoner
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select d.* from public.diskusjoner d
  where d.id = lesbar_diskusjon.diskusjon
    and intern.kan_lese_rekkevidde(d.omfang, d.fagmiljo_id, d.gruppe_id)
  for update
$function$;

CREATE OR REPLACE FUNCTION intern.ligner_personnummer(tekst text)
 RETURNS boolean
 LANGUAGE plpgsql
 IMMUTABLE
 SET search_path TO ''
AS $function$
declare
  treff text[];
  s text;
  d int[];
  dag int;
  maaned int;
  sum1 int;
  sum2 int;
  v1 constant int[] := array[3, 7, 6, 1, 8, 9, 4, 5, 2, 1];
  v2 constant int[] := array[5, 4, 3, 2, 7, 6, 5, 4, 3, 2, 1];
begin
  if tekst is null or tekst !~ '[0-9]{5}' then
    return false;
  end if;
  for treff in
    select regexp_matches(tekst, '(?:^|[^0-9])([0-9]{6})[ .-]?([0-9]{5})(?=[^0-9]|$)', 'g')
  loop
    s := treff[1] || treff[2];
    d := array(select substr(s, i, 1)::int from generate_series(1, 11) i);
    dag := d[1] * 10 + d[2];
    maaned := d[3] * 10 + d[4];
    continue when not (dag between 1 and 31 or dag between 41 and 71);
    continue when not (maaned between 1 and 12 or maaned between 41 and 52);
    sum1 := 0;
    for i in 1 .. 10 loop
      sum1 := sum1 + v1[i] * d[i];
    end loop;
    sum2 := 0;
    for i in 1 .. 11 loop
      sum2 := sum2 + v2[i] * d[i];
    end loop;
    if sum1 % 11 between 0 and 3 and sum2 % 11 = 0 then
      return true;
    end if;
  end loop;
  return false;
end;
$function$;

CREATE OR REPLACE FUNCTION intern.liste(p_innhold jsonb, p_felt text)
 RETURNS jsonb
 LANGUAGE plpgsql
 IMMUTABLE
 SET search_path TO ''
AS $function$
begin
  if jsonb_typeof(p_innhold -> p_felt) is distinct from 'array' then
    raise exception 'Feltet % må være en liste.', p_felt using errcode = '22023';
  end if;
  return p_innhold -> p_felt;
end;
$function$;

CREATE OR REPLACE FUNCTION intern.listeendring(p_fra jsonb, p_til jsonb)
 RETURNS jsonb
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$
  with fra as (
    select jsonb_array_elements_text(case when jsonb_typeof(p_fra) = 'array' then p_fra else '[]'::jsonb end) id
  ), til as (
    select jsonb_array_elements_text(case when jsonb_typeof(p_til) = 'array' then p_til else '[]'::jsonb end) id
  )
  select jsonb_build_object(
    'lagt_til', (select count(distinct t.id) from til t where t.id not in (select f.id from fra f)),
    'fjernet', (select count(distinct f.id) from fra f where f.id not in (select t.id from til t)))
$function$;

CREATE OR REPLACE FUNCTION intern.logg_bivirkningskilde()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
  data jsonb := jsonb_build_object(
    'kilde', new.id, 'nokkel', new.nokkel, 'tittel', new.tittel, 'preparat', new.preparat,
    'publisert', exists (select 1 from public.infosider s where s.objekt_id = new.infoside and s.tilstand = 'publisert'));
begin
  if tg_op = 'INSERT' then
    perform intern.ny_hendelse('bivirkning_importert', new.infoside, false, data || jsonb_build_object(
      'erstatter', exists (select 1 from bivirkninger.kilder k where k.erstattet_av = new.id)));
  elsif new.trukket_kl is not null and old.trukket_kl is null then
    perform intern.ny_hendelse('bivirkning_trukket', new.infoside, false, data || jsonb_build_object(
      'begrunnelse', new.trukket_begrunnelse));
  end if;
  return null;
end;
$function$;

CREATE OR REPLACE FUNCTION intern.logg_stoffkategori()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
  kategori jsonb;
begin
  if pg_trigger_depth() > 1 then
    return coalesce(new, old);
  end if;
  if tg_op = 'INSERT' then
    perform intern.ny_hendelse('kategori_opprettet', null, true, jsonb_build_object(
      'kategori', new.id, 'navn', new.navn, 'forelder', intern.kategorinavn(new.forelder_id)));
    return new;
  end if;
  if tg_op = 'DELETE' then
    perform intern.ny_hendelse('kategori_slettet', null, true, jsonb_build_object(
      'kategori', old.id, 'navn', old.navn, 'forelder', intern.kategorinavn(old.forelder_id),
      'underkategorier', (select jsonb_agg(u.navn order by u.posisjon) from public.stoffkategorier u where u.forelder_id = old.id),
      'stoffer', (select count(distinct p.stoff) from public.stoffplasseringer p
        join public.stoffkategorier k on k.id = p.kategori_id where k.id = old.id or k.forelder_id = old.id)));
    return old;
  end if;

  kategori := jsonb_build_object('kategori', new.id, 'navn', new.navn);
  if new.navn is distinct from old.navn then
    perform intern.ny_hendelse('kategori_omdopt', null, true, kategori || jsonb_build_object('fra', old.navn));
  end if;
  if new.forelder_id is distinct from old.forelder_id then
    perform intern.ny_hendelse('kategori_flyttet', null, true, kategori || jsonb_build_object(
      'fra', intern.kategorinavn(old.forelder_id), 'til', intern.kategorinavn(new.forelder_id)));
  end if;
  if (new.arkivert_kl is null) <> (old.arkivert_kl is null) then
    perform intern.ny_hendelse(
      case when new.arkivert_kl is null then 'kategori_hentet' else 'kategori_arkivert' end, null, true, kategori);
  end if;
  if new.ikon is distinct from old.ikon then
    perform intern.ny_hendelse('kategori_ikon', null, true, kategori || jsonb_build_object('fra', old.ikon, 'til', new.ikon));
  end if;
  return new;
end;
$function$;

CREATE OR REPLACE FUNCTION intern.logg_stoffplassering()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
  rad public.stoffplasseringer := case when tg_op = 'DELETE' then old else new end;
  kategori public.stoffkategorier;
begin
  if pg_trigger_depth() > 1 then
    return null;
  end if;
  select k.* into kategori from public.stoffkategorier k where k.id = rad.kategori_id;
  perform intern.ny_hendelse(
    case when tg_op = 'DELETE' then 'stoff_tatt_ut' else 'stoff_plassert' end,
    intern.stoffets_side(rad.stoff),
    true,
    intern.stoffdata(rad.stoff) || jsonb_build_object(
      'kategori', rad.kategori_id, 'kategorinavn', kategori.navn, 'forelder', intern.kategorinavn(kategori.forelder_id)));
  return null;
end;
$function$;

CREATE OR REPLACE FUNCTION intern.logg_stoffstatus()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
  hendelse text;
  stoff text := coalesce(new.stoff, old.stoff);
begin
  if pg_trigger_depth() > 1 then
    return null;
  end if;
  if tg_op = 'DELETE' then
    hendelse := case old.status when 'arkivert' then 'stoff_hentet_fra_arkivet' when 'papirkurv' then 'stoff_gjenopprettet' end;
  elsif tg_op = 'INSERT' or new.status is distinct from old.status then
    hendelse := case new.status when 'arkivert' then 'stoff_arkivert' when 'papirkurv' then 'stoff_slettet'
      when 'fjernet' then 'stoff_slettet_for_godt' end;
  end if;
  if hendelse is not null then
    perform intern.ny_hendelse(hendelse, intern.stoffets_side(stoff), true, intern.stoffdata(stoff));
  end if;
  return null;
end;
$function$;

CREATE OR REPLACE FUNCTION intern.loggfor_innloggingsmodus()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if tg_op = 'DELETE' then
    raise exception 'Innloggingsmodusen kan ikke slettes.' using errcode = '42501';
  end if;
  new.endret_kl := now();
  insert into public.tilgangslogg (aktor, handling, grunn, foer, etter)
  values (
    intern.tilgangsaktor(),
    'innloggingsmodus.update',
    intern.tilgangsgrunn(),
    jsonb_build_object('modus', old.modus),
    jsonb_build_object('modus', new.modus)
  );
  return new;
end;
$function$;

CREATE OR REPLACE FUNCTION intern.loggfor_rolleendring()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  insert into public.tilgangslogg (aktor, handling, bruker_id, grunn, foer, etter)
  values (
    intern.tilgangsaktor(),
    'profiles.update',
    new.id,
    intern.tilgangsgrunn(),
    jsonb_build_object('role', old.role),
    jsonb_build_object('role', new.role)
  );
  return null;
end;
$function$;

CREATE OR REPLACE FUNCTION intern.loggfor_tilgang()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  rad jsonb := case tg_op when 'DELETE' then to_jsonb(old) else to_jsonb(new) end;
  foer jsonb := case tg_op when 'INSERT' then null else to_jsonb(old) end;
  etter jsonb := case tg_op when 'DELETE' then null else to_jsonb(new) end;
begin
  if tg_table_name = 'grupper' then
    etter := etter - 'beskrivelse'
      || case when tg_op = 'UPDATE' and foer -> 'beskrivelse' is distinct from to_jsonb(new) -> 'beskrivelse'
           then '{"beskrivelse_endret": true}'::jsonb else '{}'::jsonb end;
    foer := foer - 'beskrivelse';
  end if;
  insert into public.tilgangslogg (aktor, handling, bruker_id, fagmiljo_id, grunn, foer, etter)
  values (
    intern.tilgangsaktor(),
    tg_table_name || '.' || lower(tg_op),
    (rad ->> 'bruker_id')::uuid,
    (case tg_table_name when 'fagmiljoer' then rad ->> 'id' else rad ->> 'fagmiljo_id' end)::uuid,
    intern.tilgangsgrunn(),
    foer,
    etter
  );
  return null;
end;
$function$;

CREATE OR REPLACE FUNCTION intern.loggfor_tilgangsnokkel()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  ny boolean := tg_op = 'INSERT';
  bruker uuid := case when ny then new.user_id else old.user_id end;
  okt text := case when ny then nullif(current_setting('nanomol.nokkelokt', true), '') end;
  beskrivelse jsonb := case
    when ny then jsonb_build_object('id', new.id, 'navn', new.friendly_name, 'aaguid', new.aaguid)
    else jsonb_build_object('id', old.id, 'navn', old.friendly_name, 'aaguid', old.aaguid)
  end
  -- Ved en ny nøkkel også økten som bestod ferskhetskravet (vakten over).
  || case when okt is not null then jsonb_build_object('okt', okt) else '{}'::jsonb end;
begin
  insert into public.tilgangslogg (aktor, handling, bruker_id, grunn, foer, etter)
  values (
    -- Brukeren selv legger til nøkkelen (åpningen krever det). En nøkkel som
    -- fjernes gjennom Auth-API-et, har ingen aktør i databasen: brukeren
    -- selv eller en med den hemmelige nøkkelen.
    case when ny then bruker else intern.tilgangsaktor() end,
    'tilgangsnokkel.' || lower(tg_op),
    bruker,
    coalesce(intern.tilgangsgrunn(), case when ny then 'Ny tilgangsnøkkel' else 'Fjernet gjennom Supabase Auth' end),
    case when not ny then beskrivelse end,
    case when ny then beskrivelse end
  );
  return null;
end;
$function$;

CREATE OR REPLACE FUNCTION intern.loggfor_tilgangsnokkel_pilot()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if tg_op = 'DELETE' then
    raise exception 'Piloten kan ikke slettes.' using errcode = '42501';
  end if;
  new.endret_kl := now();
  insert into public.tilgangslogg (aktor, handling, grunn, foer, etter)
  values (
    intern.tilgangsaktor(),
    'tilgangsnokkel_pilot.update',
    intern.tilgangsgrunn(),
    jsonb_build_object('paa', old.paa, 'mobilinnlogging', old.mobilinnlogging, 'alle_medlemmer', old.alle_medlemmer),
    jsonb_build_object('paa', new.paa, 'mobilinnlogging', new.mobilinnlogging, 'alle_medlemmer', new.alle_medlemmer)
  );
  return new;
end;
$function$;

CREATE OR REPLACE FUNCTION intern.maks_apne_forslag()
 RETURNS integer
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$
  select 25
$function$;

CREATE OR REPLACE FUNCTION intern.maks_pushabonnementer()
 RETURNS integer
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$ select 10 $function$;

CREATE OR REPLACE FUNCTION intern.med_standard(p_innhold jsonb, p_felt text, p_standard jsonb)
 RETURNS jsonb
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$
  select case
    when jsonb_typeof(p_innhold) = 'object' and not p_innhold ? p_felt
      then p_innhold || jsonb_build_object(p_felt, p_standard)
    else p_innhold
  end
$function$;

CREATE OR REPLACE FUNCTION intern.medlemskapsavslag(aktor uuid, mal uuid, fagmiljo uuid, handling text)
 RETURNS text[]
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  f public.fagmiljoer;
  medlem_her boolean;
  gjeldende_her boolean;
  admin_her boolean;
  andre_admin boolean;
begin
  if handling is null or handling not in ('gi', 'avslutt', 'gi_admin', 'fjern_admin') then
    return array['22023', 'Ukjent handling.'];
  end if;
  if aktor is null or not exists (select 1 from public.profiles p where p.id = aktor) then
    return array['42501', 'Kontoen din finnes ikke lenger.'];
  end if;
  if not intern.har_aktivt_medlemskap(aktor) then
    return array['42501', 'Du har ikke lenger et aktivt medlemskap i OUSFAR.'];
  end if;

  select * into f from public.fagmiljoer x where x.id = fagmiljo;
  if not found then
    return array['P0002', 'Ukjent fagmiljø.'];
  end if;
  if not intern.er_lokal_admin_i(f.id, aktor) then
    return array['42501', format('Du administrerer ikke %s.', f.navn)];
  end if;
  if f.status <> 'aktiv' then
    return array['PT409', format('%s er arkivert.', f.navn)];
  end if;
  if mal is null or not exists (select 1 from public.profiles p where p.id = mal) then
    return array['P0002', 'Ukjent bruker.'];
  end if;
  if aktor = mal then
    return array['42501', 'Du kan ikke endre ditt eget medlemskap her. Be en annen administrator om det.'];
  end if;

  medlem_her := exists (
    select 1 from public.medlemskap m where m.bruker_id = mal and m.fagmiljo_id = f.id and m.status = 'aktiv'
  );
  gjeldende_her := exists (
    select 1 from public.medlemskap m where m.bruker_id = mal and m.fagmiljo_id = f.id and m.status <> 'deaktivert'
  );
  admin_her := exists (
    select 1 from public.fagmiljoadministratorer a where a.bruker_id = mal and a.fagmiljo_id = f.id and a.til is null
  );
  andre_admin := exists (
    select 1 from public.fagmiljoadministratorer a where a.fagmiljo_id = f.id and a.til is null and a.bruker_id <> mal
  );

  if handling in ('gi_admin', 'fjern_admin') then
    if not intern.er_systemarkitekt(aktor) then
      return array['42501', 'Bare en systemarkitekt kan utpeke eller fjerne administratorer.'];
    end if;
    if handling = 'gi_admin' then
      if admin_her then
        return null;
      end if;
      if not medlem_her then
        return array['PT409', format('Brukeren må være medlem av %s før den kan bli administrator der.', f.navn)];
      end if;
      -- Et midlertidig passord kan være kjent av den som laget det (P1.2a).
      if exists (
        select 1 from public.profiles p where p.id = mal and (p.must_change_password or not p.onboarding_completed)
      ) then
        return array['PT409', 'Brukeren må ha logget inn og valgt sitt eget passord før den kan bli administrator.'];
      end if;
      return null;
    end if;
    if admin_her and not andre_admin then
      return array['23514', format('Brukeren er den eneste administratoren i %s. Utpek en annen først.', f.navn)];
    end if;
    return null;
  end if;

  if not intern.er_systemarkitekt(aktor) and intern.myndighetsniva(mal) >= 2 then
    return array['42501', 'Medlemskapet til en administrator eller systemarkitekt kan bare endres av en systemarkitekt.'];
  end if;

  if handling = 'avslutt' then
    if not gjeldende_her then
      return null;
    end if;
    if admin_her and not andre_admin then
      return array['23514', format('Brukeren er den eneste administratoren i %s. Utpek en annen først.', f.navn)];
    end if;
    -- En systemarkitekt sperres aldri (P2.0-regelen), men skal heller ikke
    -- stå uten et fagmiljø å høre til.
    if intern.er_systemarkitekt(mal) and not exists (
      select 1 from public.medlemskap m
      join public.fagmiljoer x on x.id = m.fagmiljo_id and x.status = 'aktiv'
      where m.bruker_id = mal and m.status = 'aktiv' and m.fagmiljo_id <> f.id
    ) then
      return array['42501', 'En systemarkitekt må beholde minst ett medlemskap.'];
    end if;
    return null;
  end if;

  -- gi
  if medlem_her then
    return null;
  end if;
  if not f.apent_for_medlemmer and not intern.er_systemarkitekt(mal) then
    return array['42501', format('%s tar ikke imot medlemmer ennå (startport S2).', f.navn)];
  end if;
  if not intern.er_systemarkitekt(aktor) and not intern.har_aktivt_medlemskap(mal)
    and not exists (select 1 from public.medlemskap m where m.bruker_id = mal and m.fagmiljo_id = f.id)
  then
    return array['42501', 'Kontoen er sperret fordi den ikke er medlem noe sted. Be en systemarkitekt om å gi den tilgang.'];
  end if;
  return null;
end;
$function$;

CREATE OR REPLACE FUNCTION intern.medlemskapssvar(bruker uuid, fagmiljo uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select jsonb_build_object(
    'bruker', medlemskapssvar.bruker,
    'fagmiljo', medlemskapssvar.fagmiljo,
    'status', coalesce((
      select case m.status when 'deaktivert' then 'avsluttet' else m.status end
      from public.medlemskap m
      where m.bruker_id = medlemskapssvar.bruker and m.fagmiljo_id = medlemskapssvar.fagmiljo
      order by (m.status <> 'deaktivert') desc, m.fra desc, m.id desc
      limit 1
    ), 'ingen'),
    'administrator', exists (
      select 1 from public.fagmiljoadministratorer a
      where a.bruker_id = medlemskapssvar.bruker and a.fagmiljo_id = medlemskapssvar.fagmiljo and a.til is null
    ),
    'sperret', not intern.har_aktivt_medlemskap(medlemskapssvar.bruker)
  )
$function$;

CREATE OR REPLACE FUNCTION intern.merk_brukt_kode()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if tg_table_name = 'users' then
    if (coalesce(old.recovery_token, '') <> '' and coalesce(new.recovery_token, '') = '' and old.recovery_sent_at <= now())
      or (coalesce(old.confirmation_token, '') <> '' and coalesce(new.confirmation_token, '') = '' and old.confirmation_sent_at <= now())
    then
      perform set_config('nanomol.brukt_kode', new.id::text, true);
    end if;
    return new;
  end if;

  if old.token_type::text in ('confirmation_token', 'recovery_token')
    and old.created_at <= (now() at time zone 'utc')
    and lower(old.relates_to) = (select lower(u.email) from auth.users u where u.id = old.user_id)
  then
    perform set_config('nanomol.brukt_kode', old.user_id::text, true);
  end if;
  return old;
end;
$function$;

CREATE OR REPLACE FUNCTION intern.merk_innhold_endret()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform nextval('intern.publisert_innhold_versjon');
  return null;
end;
$function$;

CREATE OR REPLACE FUNCTION intern.merk_publisert_endring()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  endret boolean := false;
begin
  if tg_op in ('INSERT', 'UPDATE') then
    select exists (select 1 from ny where tilstand = 'publisert') into endret;
  end if;
  if not endret and tg_op in ('UPDATE', 'DELETE') then
    select exists (select 1 from gammel where tilstand = 'publisert') into endret;
  end if;
  if endret then
    perform nextval('intern.publisert_innhold_versjon');
  end if;
  return null;
end;
$function$;

CREATE OR REPLACE FUNCTION intern.mobilinnlogging_foresporsel(bruker uuid, kode text)
 RETURNS TABLE(opprettet_kl timestamp with time zone, utloper_kl timestamp with time zone)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if not intern.mobilinnlogging_pa() or bruker is null or not intern.kan_bruke_tilgangsnokler(bruker) then
    raise exception 'Innlogging med mobilen er ikke slått på for kontoen din.' using errcode = '42501';
  end if;
  return query
    select f.opprettet_kl, f.utloper_kl from intern.mobilinnlogginger f
    where f.kode = upper(mobilinnlogging_foresporsel.kode)
      and f.utloper_kl > now()
      and f.godkjent_kl is null;
end;
$function$;

CREATE OR REPLACE FUNCTION intern.mobilinnlogging_frister()
 RETURNS TABLE(gyldig interval, fersk interval, reservert interval, hentes interval, slettes interval, maks_apne integer)
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$ select interval '2 minutes', interval '2 minutes', interval '30 seconds', interval '1 minute', interval '10 minutes', 100 $function$;

CREATE OR REPLACE FUNCTION intern.mobilinnlogging_pa()
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$ select coalesce((select p.paa and p.mobilinnlogging from intern.tilgangsnokkel_pilot p), false) $function$;

CREATE OR REPLACE FUNCTION intern.mobilinnlogging_rydd()
 RETURNS void
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
  delete from intern.mobilinnlogginger m
  where m.utloper_kl < now() - (select f.slettes from intern.mobilinnlogging_frister() f)
$function$;

CREATE OR REPLACE FUNCTION intern.mobilinnlogging_start(hemmelighet text, nokkel text)
 RETURNS TABLE(id uuid, kode text, utloper_kl timestamp with time zone)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  frister record;
  tegn constant text := 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
  tilfeldig bytea;
  ny_kode text;
begin
  if not intern.mobilinnlogging_pa() then
    raise exception 'Innlogging med mobilen er ikke slått på.' using errcode = '42501';
  end if;
  if hemmelighet is null or hemmelighet !~ '^[A-Za-z0-9_-]{43}$'
    or nokkel is null or nokkel !~ '^[A-Za-z0-9_-]{87}$' then
    raise exception 'Ugyldig forespørsel.' using errcode = '22023';
  end if;
  select * into frister from intern.mobilinnlogging_frister();

  perform intern.mobilinnlogging_rydd();
  if (select count(*) from intern.mobilinnlogginger m where m.utloper_kl > now() and m.hentet_kl is null) >= frister.maks_apne then
    raise exception 'For mange venter på innlogging med mobilen nå. Prøv igjen om litt.' using errcode = '53400';
  end if;

  loop
    tilfeldig := uuid_send(gen_random_uuid());
    ny_kode := '';
    for i in 0..5 loop
      ny_kode := ny_kode || substr(tegn, get_byte(tilfeldig, i) % length(tegn) + 1, 1);
    end loop;
    begin
      return query
        insert into intern.mobilinnlogginger as m (hemmelighet, kode, nokkel, utloper_kl)
        values (intern.hemmelighetshash(hemmelighet), ny_kode, nokkel, now() + frister.gyldig)
        returning m.id, m.kode, m.utloper_kl;
      return;
    exception when unique_violation then
      -- Koden er tatt av en annen åpen forespørsel: trekk på nytt.
    end;
  end loop;
end;
$function$;

CREATE OR REPLACE FUNCTION intern.mobilinnlogging_status(id uuid, hemmelighet text)
 RETURNS TABLE(status text, chiffer text)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  m intern.mobilinnlogginger;
begin
  if not intern.mobilinnlogging_pa() then
    raise exception 'Innlogging med mobilen er ikke slått på.' using errcode = '42501';
  end if;
  select * into m from intern.mobilinnlogginger f
  where f.id = mobilinnlogging_status.id
    and mobilinnlogging_status.hemmelighet is not null
    and f.hemmelighet = intern.hemmelighetshash(mobilinnlogging_status.hemmelighet)
  for update;

  if not found or m.hentet_kl is not null then
    return query select 'utlopt'::text, null::text;
  elsif m.chiffer is null then
    return query select case when m.utloper_kl > now() then 'venter' else 'utlopt' end, null::text;
  else
    -- Innloggingen gis ut én gang, og bare mens kontoen fortsatt kan bruke den.
    update intern.mobilinnlogginger f set chiffer = null, hentet_kl = now() where f.id = m.id;
    if m.godkjent_kl < now() - (select fr.hentes from intern.mobilinnlogging_frister() fr)
      or not intern.kan_bruke_tilgangsnokler(m.bruker_id) then
      return query select 'utlopt'::text, null::text;
      return;
    end if;
    insert into public.tilgangslogg (aktor, handling, bruker_id, grunn, foer, etter)
    values (
      null, 'mobilinnlogging.update', m.bruker_id,
      'PC-en hentet innloggingen mobilen godkjente (#757)',
      jsonb_build_object('foresporsel', m.id, 'status', 'godkjent'),
      jsonb_build_object('foresporsel', m.id, 'status', 'hentet')
    );
    return query select 'godkjent'::text, m.chiffer;
  end if;
end;
$function$;

CREATE OR REPLACE FUNCTION intern.myndighetsniva(bruker uuid)
 RETURNS integer
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select case
    when intern.er_systemarkitekt(myndighetsniva.bruker) then 3
    when exists (
      select 1 from public.profiles p where p.id = myndighetsniva.bruker and p.role = 'admin'
    ) or exists (
      select 1 from public.fagmiljoadministratorer a
      where a.bruker_id = myndighetsniva.bruker and a.til is null
    ) then 2
    else 1
  end
$function$;

CREATE OR REPLACE FUNCTION intern.nano_grenser()
 RETURNS jsonb
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$
  select jsonb_build_object(
    'maks_tegn', 280,
    'maks_per_minutt', 10,
    'redigering_sekunder', 900,
    'levetid_sekunder', extract(epoch from intern.nanomeldinger_levetid())::bigint,
    'reaksjoner', to_jsonb(intern.nanoreaksjonsvalg())
  )
$function$;

CREATE OR REPLACE FUNCTION intern.nano_uleste(samtale uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  with lest as (
    select coalesce((
      select l.lest from public.nanolest l
      where l.samtale_id = nano_uleste.samtale and l.bruker_id = (select auth.uid())
    ), '{}'::int8multirange) as mengde
  ),
  u as (
    select m.nr, row_number() over (order by m.nr desc) as rang
    from public.nanomeldinger m, lest
    where m.samtale_id = nano_uleste.samtale
      and m.skrevet_kl >= now() - intern.nanomeldinger_levetid()
      and m.forfatter_id is distinct from (select auth.uid())
      and not (lest.mengde @> m.nr)
  )
  select jsonb_build_object(
    'uleste', coalesce(jsonb_agg(u.nr order by u.nr) filter (where u.rang <= 500), '[]'::jsonb),
    'uleste_antall', count(*)
  )
  from u
$function$;

CREATE OR REPLACE FUNCTION intern.nanoendringer(samtale uuid, etter bigint, fra_nr bigint)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  with c as materialized (
    select x.*, intern.kan_moderere_nanosamtale(x.id) as kan_moderere
    from public.nanosamtaler x where x.id = nanoendringer.samtale
  ),
  endret as (
    select m.*
    from public.nanomeldinger m
    where m.samtale_id = nanoendringer.samtale
      and m.endring > coalesce(nanoendringer.etter, 0)
      and (nanoendringer.fra_nr is null or m.nr >= nanoendringer.fra_nr)
      and m.skrevet_kl >= now() - intern.nanomeldinger_levetid()
    order by m.endring
    limit 201
  ),
  t as (
    select count(*) > 200 as forny from endret
  )
  select jsonb_build_object(
    'samtale', c.id,
    'tilgang', true,
    'forny', t.forny,
    'meldinger', case when t.forny then '[]'::jsonb else coalesce((
      select jsonb_agg(intern.nanomelding_json(s, c.fagmiljo_id is null, c.kan_moderere) order by s.nr) from endret s
    ), '[]'::jsonb) end,
    'siste_endring', c.siste_endring,
    'levende', case when c.siste_sletting > coalesce(nanoendringer.etter, 0) and not t.forny then coalesce((
      select jsonb_agg(m.nr order by m.nr)
      from public.nanomeldinger m
      where m.samtale_id = c.id
        and (nanoendringer.fra_nr is null or m.nr >= nanoendringer.fra_nr)
        and m.skrevet_kl >= now() - intern.nanomeldinger_levetid()
    ), '[]'::jsonb) end,
    'kan_moderere', c.kan_moderere
  ) || intern.nano_uleste(c.id)
  from c, t
$function$;

CREATE OR REPLACE FUNCTION intern.nanomelding_json(m nanomeldinger, nasjonal boolean, kan_moderere boolean)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  with e as (
    select coalesce(m.forfatter_id = (select auth.uid()), false) as egen
  )
  select jsonb_build_object(
    'id', m.id,
    'nr', m.nr,
    'endring', m.endring,
    'forfatter', (
      select jsonb_build_object(
        'id', p.id, 'username', p.username, 'first_name', p.first_name, 'last_name', p.last_name,
        'avatar_path', p.avatar_path, 'updated_at', p.updated_at
      )
      from public.profiles p where p.id = m.forfatter_id
    ),
    'fagmiljo', case when nasjonal then (select f.navn from public.fagmiljoer f where f.id = m.fagmiljo_id) end,
    'tekst', m.tekst,
    'format', m.format,
    'skrevet_kl', m.skrevet_kl,
    'redigert_kl', m.redigert_kl,
    'egen', e.egen,
    'klient_id', case when e.egen then m.klient_id end,
    'kan_endre_til', case when e.egen then m.skrevet_kl + make_interval(secs => (intern.nano_grenser() ->> 'redigering_sekunder')::int) end,
    'kan_slette', e.egen or coalesce(kan_moderere, false),
    'svar_til', (
      select jsonb_build_object(
        'id', o.id,
        'nr', o.nr,
        'forfatter', (
          select jsonb_build_object('id', p.id, 'first_name', p.first_name, 'last_name', p.last_name)
          from public.profiles p where p.id = o.forfatter_id
        ),
        'tekst', left(o.tekst, 140),
        'skrevet_kl', o.skrevet_kl
      )
      from public.nanomeldinger o
      where o.id = m.svar_til
        and o.samtale_id = m.samtale_id
        and o.skrevet_kl >= now() - intern.nanomeldinger_levetid()
    ),
    'reaksjoner', coalesce((
      select jsonb_agg(
        jsonb_build_object('emoji', r.emoji, 'antall', r.antall, 'min', r.min, 'hvem', r.hvem)
        order by array_position(intern.nanoreaksjonsvalg(), r.emoji)
      )
      from (
        select
          x.emoji,
          count(*) as antall,
          bool_or(x.bruker_id = (select auth.uid())) as min,
          coalesce(
            jsonb_agg(btrim(p.first_name || ' ' || p.last_name) order by x.kl)
              filter (where x.bruker_id is distinct from (select auth.uid())),
            '[]'::jsonb
          ) as hvem
        from public.nanoreaksjoner x
        join public.profiles p on p.id = x.bruker_id
        where x.melding_id = m.id
        group by x.emoji
      ) r
    ), '[]'::jsonb)
  )
  from e
$function$;

CREATE OR REPLACE FUNCTION intern.nanomelding_svar(melding uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select intern.nanomelding_json(
    m,
    (select c.fagmiljo_id is null from public.nanosamtaler c where c.id = m.samtale_id),
    intern.kan_moderere_nanosamtale(m.samtale_id)
  )
  from public.nanomeldinger m where m.id = nanomelding_svar.melding
$function$;

CREATE OR REPLACE FUNCTION intern.nanomeldinger_levetid()
 RETURNS interval
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$
  select interval '168 hours'
$function$;

CREATE OR REPLACE FUNCTION intern.nanoreaksjonsvalg()
 RETURNS text[]
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$
  select intern.reaksjonsvalg()
$function$;

CREATE OR REPLACE FUNCTION intern.nanoside(samtale uuid, for_nr bigint, antall integer)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  with c as materialized (
    select x.*, intern.kan_moderere_nanosamtale(x.id) as kan_moderere
    from public.nanosamtaler x where x.id = nanoside.samtale
  ),
  n as (
    select least(greatest(coalesce(nanoside.antall, 40), 1), 100) as antall
  ),
  side as (
    select m.*
    from public.nanomeldinger m
    where m.samtale_id = nanoside.samtale
      and (nanoside.for_nr is null or m.nr < nanoside.for_nr)
      and m.skrevet_kl >= now() - intern.nanomeldinger_levetid()
    order by m.nr desc
    limit (select n.antall + 1 from n)
  )
  select jsonb_build_object(
    'samtale', c.id,
    'meldinger', coalesce((
      select jsonb_agg(intern.nanomelding_json(s, c.fagmiljo_id is null, c.kan_moderere) order by s.nr)
      from (select * from side order by side.nr desc limit (select n.antall from n)) s
    ), '[]'::jsonb),
    'flere_eldre', (select count(*) from side) > (select n.antall from n),
    'siste_endring', c.siste_endring,
    'kan_moderere', c.kan_moderere
  ) || intern.nano_uleste(c.id)
  from c
$function$;

CREATE OR REPLACE FUNCTION intern.nanotilhorighet(bruker uuid)
 RETURNS uuid
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select coalesce(
    (select a.f from (select intern.arbeidsfagmiljo(nanotilhorighet.bruker) as f) a
     where intern.er_eget_medlem_i(a.f, nanotilhorighet.bruker)),
    (select m.fagmiljo_id
     from public.medlemskap m
     join public.fagmiljoer f on f.id = m.fagmiljo_id
     where m.bruker_id = nanotilhorighet.bruker and m.status = 'aktiv' and f.status = 'aktiv'
     order by m.primaer desc, f.navn
     limit 1)
  )
$function$;

CREATE OR REPLACE FUNCTION intern.nasjonale_redaktorer_aktivert()
 RETURNS boolean
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  select false
$function$;

CREATE OR REPLACE FUNCTION intern.navneliste(navn text[])
 RETURNS text
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$
  select case
    when coalesce(cardinality(navn), 0) = 0 then ''
    when cardinality(navn) = 1 then navn[1]
    when cardinality(navn) <= 3 then array_to_string(navn[1:cardinality(navn) - 1], ', ') || ' og ' || navn[cardinality(navn)]
    else array_to_string(navn[1:2], ', ') || ' og ' || (cardinality(navn) - 2) || ' andre'
  end
$function$;

CREATE OR REPLACE FUNCTION intern.neste_direkteendring(samtale uuid, ny_melding boolean)
 RETURNS direktesamtaler
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
  update public.direktesamtaler s
  set siste_nr = s.siste_nr + case when neste_direkteendring.ny_melding then 1 else 0 end,
      siste_endring = s.siste_endring + 1,
      siste_melding_kl = case when neste_direkteendring.ny_melding then now() else s.siste_melding_kl end,
      endret_kl = now()
  where s.id = neste_direkteendring.samtale
  returning s.*
$function$;

CREATE OR REPLACE FUNCTION intern.neste_gruppechatendring(gruppe uuid, ny_melding boolean)
 RETURNS gruppechatter
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
  update public.gruppechatter c
  set siste_nr = c.siste_nr + case when neste_gruppechatendring.ny_melding then 1 else 0 end,
      siste_endring = c.siste_endring + 1,
      endret_kl = now()
  where c.gruppe_id = neste_gruppechatendring.gruppe
  returning c.*
$function$;

CREATE OR REPLACE FUNCTION intern.neste_nanoendring(samtale uuid, ny_melding boolean DEFAULT false, sletting boolean DEFAULT false)
 RETURNS nanosamtaler
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
  update public.nanosamtaler c
  set siste_nr = c.siste_nr + case when neste_nanoendring.ny_melding then 1 else 0 end,
      siste_endring = c.siste_endring + 1,
      siste_sletting = case when neste_nanoendring.sletting then c.siste_endring + 1 else c.siste_sletting end,
      endret_kl = now()
  where c.id = neste_nanoendring.samtale
  returning c.*
$function$;

CREATE OR REPLACE FUNCTION intern.nevnte_ider(p_innhold jsonb)
 RETURNS uuid[]
 LANGUAGE sql
 IMMUTABLE PARALLEL SAFE
 SET search_path TO ''
AS $function$
  select coalesce(array_agg(distinct m[1]::uuid), '{}')
  from regexp_matches(p_innhold::text, '([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})', 'g') m
$function$;

CREATE OR REPLACE FUNCTION intern.nodendre_epost(brukernavn text, epost text, grunn text)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  bruker uuid;
begin
  if nullif(btrim(coalesce(grunn, '')), '') is null then
    raise exception 'Skriv en grunn.' using errcode = '22023';
  end if;
  select p.id into bruker from public.profiles p where p.username = public.brukernavn_normalisert(nodendre_epost.brukernavn);
  if bruker is null then
    raise exception 'Ukjent bruker.' using errcode = 'P0002';
  end if;
  perform intern.las_tilgang(null, 'Nødprosedyre: ' || btrim(grunn));
  return intern.sett_epost(bruker, nodendre_epost.epost, true);
end;
$function$;

CREATE OR REPLACE FUNCTION intern.nokkelregistrering_frister()
 RETURNS TABLE(fersk interval, apen interval)
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$ select interval '10 minutes', interval '1 minute' $function$;

CREATE OR REPLACE FUNCTION intern.normalkvantil(p double precision)
 RETURNS double precision
 LANGUAGE plpgsql
 IMMUTABLE
 SET search_path TO ''
AS $function$
declare
  q double precision := p - 0.5;
  r double precision;
  v double precision;
begin
  if p is null or not (p > 0 and p < 1) then
    return null;
  end if;
  if abs(q) <= 0.425 then
    r := 0.180625 - q * q;
    return q * (((((((r * 2509.0809287301226727 + 33430.575583588128105) * r + 67265.770927008700853) * r
      + 45921.953931549871457) * r + 13731.693765509461125) * r + 1971.5909503065514427) * r
      + 133.14166789178437745) * r + 3.387132872796366608)
      / (((((((r * 5226.495278852545925 + 28729.085735721942674) * r + 39307.89580009271061) * r
      + 21213.794301586595867) * r + 5394.1960214247511077) * r + 687.1870074920579083) * r
      + 42.313330701600911252) * r + 1);
  end if;
  r := sqrt(-ln(case when q < 0 then p else 1 - p end));
  if r <= 5 then
    r := r - 1.6;
    v := (((((((r * 7.7454501427834140764e-4 + 0.0227238449892691845833) * r + 0.24178072517745061177) * r
      + 1.27045825245236838258) * r + 3.64784832476320460504) * r + 5.7694972214606914055) * r
      + 4.6303378461565452959) * r + 1.42343711074968357734)
      / (((((((r * 1.05075007164441684324e-9 + 5.475938084995344946e-4) * r + 0.0151986665636164571966) * r
      + 0.14810397642748007459) * r + 0.68976733498510000455) * r + 1.6763848301838038494) * r
      + 2.05319162663775882187) * r + 1);
  else
    r := r - 5;
    v := (((((((r * 2.01033439929228813265e-7 + 2.71155556874348757815e-5) * r + 0.0012426609473880784386) * r
      + 0.026532189526576123093) * r + 0.29656057182850489123) * r + 1.7848265399172913358) * r
      + 5.4637849111641143699) * r + 6.6579046435011037772)
      / (((((((r * 2.04426310338993978564e-15 + 1.4215117583164458887e-7) * r + 1.8463183175100546818e-5) * r
      + 7.868691311456132591e-4) * r + 0.0148753612908506148525) * r + 0.13692988092273580531) * r
      + 0.59983220655588793769) * r + 1);
  end if;
  return case when q < 0 then -v else v end;
end;
$function$;

CREATE OR REPLACE FUNCTION intern.ny_endring_for_direktesvar(samtale uuid, melding uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  c public.direktesamtaler;
  svar uuid;
begin
  for svar in
    select x.id from public.direktemeldinger x
    where x.svar_til = ny_endring_for_direktesvar.melding
    order by x.nr
  loop
    c := intern.neste_direkteendring(ny_endring_for_direktesvar.samtale, false);
    update public.direktemeldinger x set endring = c.siste_endring where x.id = svar;
  end loop;
end;
$function$;

CREATE OR REPLACE FUNCTION intern.ny_endring_for_gruppesvar(gruppe uuid, melding uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  c public.gruppechatter;
  svar uuid;
begin
  for svar in
    select x.id from public.gruppemeldinger x
    where x.svar_til = ny_endring_for_gruppesvar.melding
    order by x.nr
  loop
    c := intern.neste_gruppechatendring(ny_endring_for_gruppesvar.gruppe, false);
    update public.gruppemeldinger x set endring = c.siste_endring where x.id = svar;
  end loop;
end;
$function$;

CREATE OR REPLACE FUNCTION intern.ny_hendelse(p_hendelse text, p_side uuid, p_stoffregister boolean, p_data jsonb)
 RETURNS void
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
  insert into public.innholdshendelser (hendelse, side, stoffregister, data)
  values (p_hendelse, p_side, p_stoffregister, jsonb_strip_nulls(p_data))
$function$;

CREATE OR REPLACE FUNCTION intern.ny_revisjon(p_objekt uuid, p_handling innholdshandling, p_innhold jsonb, p_forfatter profiles, p_gjenopprettet_fra integer DEFAULT NULL::integer)
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
  ny integer;
begin
  ny := coalesce(
    (select max(r.revisjon) from public.objektrevisjoner r where r.objekt_id = p_objekt),
    0
  ) + 1;

  insert into public.objektrevisjoner (
    objekt_id, revisjon, handling, innhold, gjenopprettet_fra,
    utfort_av, utfort_av_fornavn, utfort_av_etternavn, kilde
  )
  values (
    p_objekt, ny, p_handling, p_innhold, p_gjenopprettet_fra,
    p_forfatter.id, p_forfatter.first_name, p_forfatter.last_name,
    nullif(btrim(current_setting('far.revisjonskilde', true)), '')
  );

  insert into public.objekttilstander (objekt_id, tilstand, revisjon)
  values (p_objekt, 'utkast', ny)
  on conflict on constraint objekttilstander_pkey
  do update set revisjon = excluded.revisjon, endret_kl = now();
end;
$function$;

CREATE OR REPLACE FUNCTION intern.ny_stoffside_fjerner_gravstein()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  delete from public.stoffstatus s where s.stoff = new.slug and s.status = 'fjernet';
  return null;
end;
$function$;

CREATE OR REPLACE FUNCTION intern.nytt_lokalt_fagmiljo()
 RETURNS uuid
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  bruker uuid := (select auth.uid());
  f uuid;
begin
  if bruker is null then
    return intern.opprinnelig_fagmiljo();
  end if;
  f := intern.arbeidsfagmiljo(bruker);
  if f is null then
    raise exception 'Du har ikke noe aktivt fagmiljø å lage fortolkningsinnhold i.' using errcode = '42501';
  end if;
  return f;
end;
$function$;

CREATE OR REPLACE FUNCTION intern.objekt(p_innhold jsonb, p_felt text)
 RETURNS jsonb
 LANGUAGE plpgsql
 IMMUTABLE
 SET search_path TO ''
AS $function$
begin
  if jsonb_typeof(p_innhold -> p_felt) is distinct from 'object' then
    raise exception 'Feltet % må være et objekt.', p_felt using errcode = '22023';
  end if;
  return p_innhold -> p_felt;
end;
$function$;

CREATE OR REPLACE FUNCTION intern.okt_gjelder(bruker uuid, krav jsonb)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select okt_gjelder.bruker is not null
    and coalesce((krav ->> 'session_id') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$', false)
    and exists (
      select 1 from auth.sessions s
      where s.id = (krav ->> 'session_id')::uuid
        and s.user_id = okt_gjelder.bruker
        and (s.not_after is null or s.not_after > now())
    )
$function$;

CREATE OR REPLACE FUNCTION intern.okt_inaktiv_frist()
 RETURNS interval
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$ select interval '90 days' $function$;

CREATE OR REPLACE FUNCTION intern.okt_sist_brukt(opprettet timestamp with time zone, endret timestamp with time zone, fornyet timestamp without time zone)
 RETURNS timestamp with time zone
 LANGUAGE plpgsql
 IMMUTABLE
 SET search_path TO ''
AS $function$
begin
  return greatest(opprettet, endret, fornyet at time zone 'utc');
end;
$function$;

CREATE OR REPLACE FUNCTION intern.oppgave_kort(ide uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  select jsonb_build_object('id', o.id, 'status', o.status, 'nummer', o.nummer)
  from public.oppgaver o
  where o.ide_id = oppgave_kort.ide
$function$;

CREATE OR REPLACE FUNCTION intern.oppgavekode(nummer integer)
 RETURNS text
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$ select 'OPG-' || case when nummer < 1000 then lpad(nummer::text, 3, '0') else nummer::text end $function$;

CREATE OR REPLACE FUNCTION intern.opprett_objekt(p_type objekttype, p_objekt uuid, p_innhold jsonb)
 RETURNS objektstatus
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
  forfatter public.profiles := intern.krev_redaktor();
begin
  return intern.opprett_objekt_som(p_type, p_objekt, p_innhold, forfatter);
end;
$function$;

CREATE OR REPLACE FUNCTION intern.opprett_objekt_som(p_type objekttype, p_objekt uuid, p_innhold jsonb, p_forfatter profiles)
 RETURNS objektstatus
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
begin
  if p_type is null then
    raise exception 'Objekttypen mangler.' using errcode = '22023';
  end if;
  if p_objekt is null then
    raise exception 'ID-en til det nye objektet mangler.' using errcode = '22023';
  end if;
  if exists (select 1 from public.redigerbare_objekter o where o.id = p_objekt) then
    raise exception 'Det finnes alt et objekt med ID-en %.', p_objekt using errcode = '22023';
  end if;

  insert into public.redigerbare_objekter (id, type)
  values (p_objekt, p_type);

  perform intern.krev_opprettelsesrett(p_type, p_objekt, p_innhold);

  -- Utkastet må finnes før innholdet kan legges inn i det. Koblingen til
  -- revisjonen kontrolleres først når transaksjonen er ferdig.
  insert into public.objekttilstander (objekt_id, tilstand, revisjon)
  values (p_objekt, 'utkast', 1);

  perform intern.ny_revisjon(
    p_objekt,
    'opprettet',
    intern.skriv(p_type, p_objekt, 'utkast', p_innhold),
    p_forfatter
  );
  return intern.status(p_objekt);
end;
$function$;

CREATE OR REPLACE FUNCTION intern.opprettelsesavslag(aktor uuid, fagmiljo uuid)
 RETURNS text[]
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  f public.fagmiljoer;
begin
  if aktor is null or not exists (select 1 from public.profiles p where p.id = aktor) then
    return array['42501', 'Kontoen din finnes ikke lenger.'];
  end if;
  if not intern.har_aktivt_medlemskap(aktor) then
    return array['42501', 'Du har ikke lenger et aktivt medlemskap i OUSFAR.'];
  end if;
  select * into f from public.fagmiljoer x where x.id = fagmiljo;
  if not found or not intern.er_lokal_admin_i(f.id, aktor) then
    return array['42501', 'Du kan bare opprette brukere i fagmiljøer du administrerer.'];
  end if;
  if f.status <> 'aktiv' then
    return array['PT409', format('%s er arkivert og tar ikke imot nye brukere.', f.navn)];
  end if;
  -- En ny konto er aldri systemarkitekt, så et lukket fagmiljø kan ikke ta
  -- imot den (startporten S2, regel 6).
  if not f.apent_for_medlemmer then
    return array['42501', format('%s tar ikke imot medlemmer ennå (startport S2).', f.navn)];
  end if;
  return null;
end;
$function$;

CREATE OR REPLACE FUNCTION intern.opprettelsesfagmiljo(fagmiljo uuid)
 RETURNS uuid
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select coalesce(fagmiljo, (select f.id from public.fagmiljoer f where f.standard))
$function$;

CREATE OR REPLACE FUNCTION intern.opprinnelig_fagmiljo()
 RETURNS uuid
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  f uuid;
begin
  select id into f from public.fagmiljoer where nokkel = 'ous-klinisk-farmakologi';
  if f is null then
    raise exception 'Fagmiljøet ous-klinisk-farmakologi finnes ikke.' using errcode = '55000';
  end if;
  return f;
end;
$function$;

CREATE OR REPLACE FUNCTION intern.oppsummering_fra_foresporsel()
 RETURNS text
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
declare
  kodet text := intern.foresporselsfelt('x-far-oppsummering');
  tekst text;
begin
  if kodet is null or char_length(kodet) > 3000 then
    return null;
  end if;
  tekst := btrim(regexp_replace(convert_from(decode(kodet, 'base64'), 'UTF8'), '\s+', ' ', 'g'));
  return nullif(left(tekst, 500), '');
exception when others then
  return null;
end;
$function$;

CREATE OR REPLACE FUNCTION intern.ordne_diskusjoner(side text, fagmiljo uuid, kategori uuid, forst uuid DEFAULT NULL::uuid, indeks integer DEFAULT NULL::integer)
 RETURNS void
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
  with rekke as (
    select d.id, row_number() over (order by d.posisjon, d.opprettet_kl, d.id) - 1 as nr
    from public.diskusjoner d
    where d.side = ordne_diskusjoner.side
      and d.fagmiljo_id is not distinct from ordne_diskusjoner.fagmiljo
      and d.kategori_id is not distinct from ordne_diskusjoner.kategori
      and d.arkivert_kl is null
      and d.id is distinct from ordne_diskusjoner.forst
  ),
  ny as (
    select r.id, case when ordne_diskusjoner.indeks is not null and r.nr >= greatest(ordne_diskusjoner.indeks, 0) then r.nr + 1 else r.nr end as plass
    from rekke r
    union all
    select ordne_diskusjoner.forst, least(greatest(coalesce(ordne_diskusjoner.indeks, 2147483646), 0), (select count(*) from rekke))
    where ordne_diskusjoner.forst is not null
  )
  update public.diskusjoner d
  set posisjon = ny.plass
  from ny
  where d.id = ny.id and d.posisjon is distinct from ny.plass
$function$;

CREATE OR REPLACE FUNCTION intern.ordne_diskusjonskategorier(side text, fagmiljo uuid, forst uuid DEFAULT NULL::uuid, indeks integer DEFAULT NULL::integer)
 RETURNS void
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
  with rekke as (
    select k.id, row_number() over (order by k.posisjon, k.opprettet_kl, k.id) - 1 as nr
    from public.diskusjonskategorier k
    where k.side = ordne_diskusjonskategorier.side
      and k.fagmiljo_id is not distinct from ordne_diskusjonskategorier.fagmiljo
      and k.id is distinct from ordne_diskusjonskategorier.forst
  ),
  ny as (
    select r.id, case when ordne_diskusjonskategorier.indeks is not null and r.nr >= greatest(ordne_diskusjonskategorier.indeks, 0) then r.nr + 1 else r.nr end as plass
    from rekke r
    union all
    select ordne_diskusjonskategorier.forst, least(greatest(coalesce(ordne_diskusjonskategorier.indeks, 2147483646), 0), (select count(*) from rekke))
    where ordne_diskusjonskategorier.forst is not null
  )
  update public.diskusjonskategorier k
  set posisjon = ny.plass
  from ny
  where k.id = ny.id and k.posisjon is distinct from ny.plass
$function$;

CREATE OR REPLACE FUNCTION intern.ordne_stoffkategorier(forelder uuid, forst uuid DEFAULT NULL::uuid, indeks integer DEFAULT NULL::integer)
 RETURNS void
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
  with rekke as (
    select k.id, row_number() over (order by k.posisjon, k.opprettet_kl, k.id) - 1 as nr
    from public.stoffkategorier k
    where k.forelder_id is not distinct from ordne_stoffkategorier.forelder
      and k.arkivert_kl is null
      and k.id is distinct from ordne_stoffkategorier.forst
  ),
  ny as (
    select r.id, case when ordne_stoffkategorier.indeks is not null and r.nr >= greatest(ordne_stoffkategorier.indeks, 0) then r.nr + 1 else r.nr end as plass
    from rekke r
    union all
    select ordne_stoffkategorier.forst, least(greatest(coalesce(ordne_stoffkategorier.indeks, 2147483646), 0), (select count(*) from rekke))
    where ordne_stoffkategorier.forst is not null
  )
  update public.stoffkategorier k
  set posisjon = ny.plass
  from ny
  where k.id = ny.id and k.posisjon is distinct from ny.plass
$function$;

CREATE OR REPLACE FUNCTION intern.ous_domene()
 RETURNS text
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$ select 'ous-hf.no' $function$;

CREATE OR REPLACE FUNCTION intern.overfor_til_ous_adresser(grunn text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  avvik text;
  rad record;
  antall int := 0;
begin
  perform intern.las_tilgang(null, grunn);

  select string_agg(p.avvik || ' (' || p.bruker_id || ')', '; ') into avvik
  from intern.epostoverforing_plan() p where p.avvik is not null;
  if avvik is not null then
    raise exception 'Overføringen er stoppet: %', avvik using errcode = '23514';
  end if;

  for rad in select * from intern.epostoverforing_plan() loop
    perform 1 from auth.users u where u.id = rad.bruker_id for update;
    insert into intern.epostoverforinger (bruker_id, gammel_epost, ny_epost)
    values (rad.bruker_id, rad.gammel_epost, rad.ny_epost);
    perform intern.skriv_epost(rad.bruker_id, rad.ny_epost, rad.gammel_epost, false);
    antall := antall + 1;
  end loop;

  update intern.innloggingsmodus set modus = 'overgang', endret_kl = now() where modus = 'passord';
  return jsonb_build_object('overfort', antall, 'modus', intern.innloggingsmodus());
end;
$function$;

CREATE OR REPLACE FUNCTION intern.paa_siden(p_objekt uuid, p_innhold jsonb, p_rotter uuid[])
 RETURNS boolean
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$
  select p_objekt = any (p_rotter) or coalesce((p_innhold ->> 'infoside') = any (p_rotter::text[]), false)
$function$;

CREATE OR REPLACE FUNCTION intern.personsokbare(seer uuid)
 RETURNS uuid[]
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select case
    when intern.er_systemarkitekt(personsokbare.seer) then array(
      select p.id from public.profiles p where p.id <> personsokbare.seer
    )
    else array(
      select s from intern.synlige_profiler(personsokbare.seer) s where s <> personsokbare.seer
    )
  end
$function$;

CREATE OR REPLACE FUNCTION intern.personsokdeler(fornavn text, etternavn text, brukernavn text)
 RETURNS text[]
 LANGUAGE sql
 IMMUTABLE PARALLEL SAFE
 SET search_path TO ''
AS $function$
  select array(
    select distinct d
    from regexp_split_to_table(
      intern.personsokfold(concat_ws(' ', personsokdeler.fornavn, personsokdeler.etternavn, personsokdeler.brukernavn)),
      '[\s._-]+'
    ) d
    where d <> ''
    union
    select intern.personsokfold(personsokdeler.brukernavn)
    where coalesce(personsokdeler.brukernavn, '') <> ''
  )
$function$;

CREATE OR REPLACE FUNCTION intern.personsokfold(tekst text)
 RETURNS text
 LANGUAGE sql
 IMMUTABLE PARALLEL SAFE
 SET search_path TO ''
AS $function$
  select translate(
    lower(coalesce(personsokfold.tekst, '')),
    -- Store bokstaver også: `lower` gjør dem ikke små i alle lokaler.
    'æøåäöüéèêëáàâãíìîïóòôõúùûçñýšÆØÅÄÖÜÉÈÊËÁÀÂÃÍÌÎÏÓÒÔÕÚÙÛÇÑÝŠ',
    'aoaaoueeeeaaaaiiiioooouuucnysaoaaoueeeeaaaaiiiioooouuucnys'
  )
$function$;

CREATE OR REPLACE FUNCTION intern.personsokgodtar(formaal text, aktor uuid, kontekst uuid, kandidat uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select coalesce(case personsokgodtar.formaal
    when 'gruppe' then (
      select intern.kan_vaere_med_i_gruppe(g, personsokgodtar.kandidat)
      from public.grupper g where g.id = personsokgodtar.kontekst
    )
    when 'medlem' then
      intern.medlemskapsavslag(personsokgodtar.aktor, personsokgodtar.kandidat, personsokgodtar.kontekst, 'gi') is null
    when 'direkte' then intern.sokbar_for(personsokgodtar.kandidat, personsokgodtar.aktor)
  end, false)
$function$;

CREATE OR REPLACE FUNCTION intern.personsokord(sok text)
 RETURNS text[]
 LANGUAGE plpgsql
 IMMUTABLE PARALLEL SAFE
 SET search_path TO ''
AS $function$
declare
  ord text[];
begin
  select array(
    select o from (
      select o, min(nr) as nr
      from regexp_split_to_table(btrim(intern.personsokfold(left(coalesce(personsokord.sok, ''), 100))), '\s+')
        with ordinality as x (o, nr)
      where o <> ''
      group by o
    ) d
    order by nr
    limit 5
  ) into ord;
  if char_length(array_to_string(ord, '')) < 2 then
    raise exception 'Skriv minst to tegn.' using errcode = '22023';
  end if;
  return ord;
end;
$function$;

CREATE OR REPLACE FUNCTION intern.personsokpoeng(ord text[], deler text[])
 RETURNS integer
 LANGUAGE plpgsql
 IMMUTABLE PARALLEL SAFE
 SET search_path TO ''
AS $function$
declare
  o text;
  d text;
  t text;
  tripler text[];
  felles integer;
  beste integer;
  poeng integer;
  sum integer := 0;
begin
  if coalesce(cardinality(ord), 0) = 0 or coalesce(cardinality(deler), 0) = 0 then
    return null;
  end if;
  foreach o in array ord loop
    beste := 0;
    tripler := null;
    foreach d in array deler loop
      poeng := case
        when d = o then 4
        when starts_with(d, o) then 3
        when strpos(d, o) > 0 then 2
        else 0
      end;
      if poeng = 0 and beste = 0 and char_length(o) >= 4 then
        tripler := coalesce(tripler, intern.personsoktripler(o));
        felles := 0;
        foreach t in array tripler loop
          if strpos('  ' || d || ' ', t) > 0 then
            felles := felles + 1;
          end if;
        end loop;
        if 2 * felles >= cardinality(tripler) then
          poeng := 1;
        end if;
      end if;
      beste := greatest(beste, poeng);
      exit when beste = 4;
    end loop;
    if beste = 0 then
      return null;
    end if;
    sum := sum + beste;
  end loop;
  return sum;
end;
$function$;

CREATE OR REPLACE FUNCTION intern.personsoktreff(ord text[], kandidater uuid[], detaljer boolean, formaal text, aktor uuid, kontekst uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  k uuid;
  valgt uuid[] := '{}';
begin
  for k in
    select r.id
    from (
      select p.id, p.first_name, p.last_name, p.username,
        intern.personsokpoeng(personsoktreff.ord, intern.personsokdeler(p.first_name, p.last_name, p.username)) as poeng
      from public.profiles p
      where p.id = any(personsoktreff.kandidater)
    ) r
    where r.poeng is not null
    order by r.poeng desc, intern.personsokfold(r.first_name), intern.personsokfold(r.last_name), r.username
  loop
    if intern.personsokgodtar(personsoktreff.formaal, personsoktreff.aktor, personsoktreff.kontekst, k) then
      valgt := valgt || k;
      exit when cardinality(valgt) = 20;
    end if;
  end loop;

  return coalesce((
    select jsonb_agg(
      jsonb_build_object('id', p.id, 'username', p.username, 'first_name', p.first_name, 'last_name', p.last_name)
      || case when personsoktreff.detaljer then jsonb_build_object(
        'avatar_path', p.avatar_path,
        'updated_at', p.updated_at,
        'stilling', (select s.navn from public.stillinger s where s.id = p.stilling_id),
        'fagmiljo', (
          select f.navn
          from public.medlemskap m
          join public.fagmiljoer f on f.id = m.fagmiljo_id
          where m.bruker_id = p.id and m.status = 'aktiv' and f.status = 'aktiv'
          order by m.primaer desc, f.navn
          limit 1
        )
      ) else '{}'::jsonb end
      order by v.nr
    )
    from unnest(valgt) with ordinality v (id, nr)
    join public.profiles p on p.id = v.id
  ), '[]'::jsonb);
end;
$function$;

CREATE OR REPLACE FUNCTION intern.personsoktripler(ord text)
 RETURNS text[]
 LANGUAGE sql
 IMMUTABLE PARALLEL SAFE
 SET search_path TO ''
AS $function$
  select coalesce(array_agg(distinct substr(x.p, i, 3)), '{}'::text[])
  from (select '  ' || personsoktripler.ord || ' ' as p) x,
    generate_series(1, char_length(personsoktripler.ord) + 1) i
$function$;

CREATE OR REPLACE FUNCTION intern.planlegg_enhetsvarsler(formal text, varsler jsonb)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  f intern.enhetsvarselformal;
  r record;
  antall integer;
begin
  select * into f from intern.enhetsvarselformal x where x.formal = planlegg_enhetsvarsler.formal;
  if not found then
    raise exception 'Ukjent formål for varsler på enheten.' using errcode = '22023';
  end if;
  if jsonb_typeof(varsler) is distinct from 'array' then
    raise exception 'Varslene må være en liste.' using errcode = '22023';
  end if;

  for r in
    select x.*, count(*) over (partition by x.bruker, x.nokkel) as like_mange
    from jsonb_to_recordset(varsler) as x(bruker uuid, nokkel text, fagmiljo uuid, tittel text, tekst text, sti text, merke text, data jsonb, kl timestamptz, senest timestamptz)
  loop
    if r.bruker is null or r.nokkel is null or r.kl is null or r.tittel is null or r.tekst is null or r.sti is null then
      raise exception 'Et varsel mangler mottaker, nøkkel, tidspunkt, tittel, tekst eller adresse.' using errcode = '22023';
    end if;
    if r.like_mange > 1 then
      raise exception 'To varsler har samme mottaker og nøkkel.' using errcode = '22023';
    end if;
    if (f.funksjon is null) <> (r.fagmiljo is null) then
      raise exception 'Fagmiljøet må stå når formålet har en funksjon, og bare da.' using errcode = '22023';
    end if;
    if r.sti !~ f.sti_monster then
      raise exception 'Adressen hører ikke til formålet.' using errcode = '22023';
    end if;
    perform intern.krev_uten_personnummer(r.tittel);
    perform intern.krev_uten_personnummer(r.tekst);
  end loop;

  insert into intern.enhetsvarsler as v (formal, bruker_id, nokkel, fagmiljo_id, tittel, tekst, sti, merke, data, kl, senest_kl, neste_kl)
  select f.formal, x.bruker, x.nokkel, x.fagmiljo, x.tittel, x.tekst, x.sti,
         coalesce(x.merke, f.formal || ':' || x.nokkel), coalesce(x.data, '{}'::jsonb),
         x.kl, coalesce(x.senest, x.kl + f.frist), x.kl
  from jsonb_to_recordset(varsler) as x(bruker uuid, nokkel text, fagmiljo uuid, tittel text, tekst text, sti text, merke text, data jsonb, kl timestamptz, senest timestamptz)
  where coalesce(x.senest, x.kl + f.frist) >= now()
  on conflict on constraint enhetsvarsler_nokkel do update
    set fagmiljo_id = excluded.fagmiljo_id,
        tittel = excluded.tittel,
        tekst = excluded.tekst,
        sti = excluded.sti,
        merke = excluded.merke,
        data = excluded.data,
        kl = excluded.kl,
        senest_kl = excluded.senest_kl,
        -- Samme tidspunkt: utsendingen fortsetter som før. En utsending som
        -- pågår, beholder reservasjonen (`neste_kl`), så en annen ikke sender
        -- det samme samtidig; feiler den, sendes det nye innholdet etterpå.
        neste_kl = case when v.kl = excluded.kl then v.neste_kl else excluded.kl end,
        versjon = v.versjon + 1,
        tidsversjon = case when v.kl = excluded.kl then v.tidsversjon else v.versjon + 1 end,
        forsok = case when v.kl = excluded.kl then v.forsok else 0 end,
        -- Samme tidspunkt: enhetene som alt har fått det, får det ikke igjen.
        sendt_til = case when v.kl = excluded.kl then v.sendt_til else '{}' end,
        ferdig_kl = null,
        endret_kl = now()
    where (v.ferdig_kl is null or v.kl is distinct from excluded.kl)
      and (v.fagmiljo_id, v.tittel, v.tekst, v.sti, v.merke, v.data, v.kl, v.senest_kl)
        is distinct from (excluded.fagmiljo_id, excluded.tittel, excluded.tekst, excluded.sti, excluded.merke, excluded.data, excluded.kl, excluded.senest_kl);
  get diagnostics antall = row_count;

  if antall > 0 and intern.enhetsvarsler_klare() then
    perform intern.chatvarsel_vekk();
  end if;
  return antall;
end;
$function$;

CREATE OR REPLACE FUNCTION intern.plassholdere_i(p_tekst text)
 RETURNS text[]
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$
  select coalesce(array_agg(distinct m[1] collate "C" order by m[1] collate "C"), array[]::text[])
  from regexp_matches(p_tekst, '(\{[^{}]*\})', 'g') as m
$function$;

CREATE OR REPLACE FUNCTION intern.profil_stilling_endret()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform intern.for_stilling(new.id, new.stilling_id);
  return null;
end;
$function$;

CREATE OR REPLACE FUNCTION intern.profilnavn(bruker uuid)
 RETURNS text
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select coalesce(nullif(btrim(p.first_name || ' ' || p.last_name), ''), p.username)
  from public.profiles p
  where p.id = profilnavn.bruker
$function$;

CREATE OR REPLACE FUNCTION intern.provepunkter(p_grenser numeric[])
 RETURNS numeric[]
 LANGUAGE plpgsql
 IMMUTABLE
 SET search_path TO ''
AS $function$
declare
  punkter numeric[] := array[0::numeric];
  forrige numeric := 0;
  grense numeric;
begin
  for grense in select distinct g from unnest(p_grenser) g order by g loop
    if grense > forrige then
      punkter := punkter || ((forrige + grense) / 2);
    end if;
    punkter := punkter || grense;
    forrige := grense;
  end loop;
  punkter := punkter || (case when forrige > 0 then forrige * 2 else 1 end);
  return array(select distinct p from unnest(punkter) p order by p);
end;
$function$;

CREATE OR REPLACE FUNCTION intern.publiser_objekt(p_objekt uuid, p_forventet integer, p_forfatter profiles)
 RETURNS objektstatus
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
  gjeldende public.objektrevisjoner;
  objekttype public.objekttype;
  utkastet jsonb;
  publisert integer;
begin
  perform intern.krev_myndighet(p_objekt, 'publisere');
  gjeldende := intern.laas_utkast(p_objekt, p_forventet);

  select o.type into objekttype from public.redigerbare_objekter o where o.id = p_objekt;

  select t.revisjon into publisert
  from public.objekttilstander t
  where t.objekt_id = p_objekt and t.tilstand = 'publisert'
  for update;

  if publisert is distinct from gjeldende.revisjon then
    insert into public.objekttilstander (objekt_id, tilstand, revisjon)
    values (p_objekt, 'publisert', gjeldende.revisjon)
    on conflict on constraint objekttilstander_pkey
    do update set revisjon = excluded.revisjon, endret_kl = now();

    -- Det publiserte skrives av utkastet slik det står, gjennom den samme
    -- veien som all annen lagring, og skal bli nøyaktig likt det.
    utkastet := intern.les(objekttype, p_objekt, 'utkast');
    if intern.skriv(objekttype, p_objekt, 'publisert', utkastet) is distinct from utkastet then
      raise exception 'Det publiserte ble ikke likt utkastet. Ingenting er publisert.';
    end if;

    insert into public.objektpubliseringer (
      objekt_id, revisjon, forrige_revisjon,
      utfort_av, utfort_av_fornavn, utfort_av_etternavn
    )
    values (
      p_objekt, gjeldende.revisjon, publisert,
      p_forfatter.id, p_forfatter.first_name, p_forfatter.last_name
    );
    perform intern.del_koblinger(p_objekt);
  end if;
  return intern.status(p_objekt);
end;
$function$;

CREATE OR REPLACE FUNCTION intern.ra_tekst(p_innhold jsonb, p_felt text)
 RETURNS text
 LANGUAGE plpgsql
 IMMUTABLE
 SET search_path TO ''
AS $function$
begin
  if jsonb_typeof(p_innhold -> p_felt) is distinct from 'string' then
    raise exception 'Feltet % må være tekst.', p_felt using errcode = '22023';
  end if;
  return p_innhold ->> p_felt;
end;
$function$;

CREATE OR REPLACE FUNCTION intern.rapportliste(p_rapport jsonb, p_felt text, p_sti text)
 RETURNS jsonb
 LANGUAGE plpgsql
 IMMUTABLE
 SET search_path TO ''
AS $function$
declare
  liste jsonb := p_rapport -> p_felt;
  verdi jsonb;
  ut jsonb := '[]'::jsonb;
begin
  if liste is null or liste = 'null'::jsonb then
    return '[]'::jsonb;
  end if;
  if jsonb_typeof(liste) <> 'array' or jsonb_array_length(liste) > 50 then
    raise exception 'Rapporten: % må være en liste med høyst 50 tekster.', p_sti || p_felt using errcode = '22023';
  end if;
  for verdi in select jsonb_array_elements(liste) loop
    if jsonb_typeof(verdi) <> 'string' or char_length(btrim(verdi #>> '{}')) not between 1 and 1000 then
      raise exception 'Rapporten: hver tekst i % må ha mellom 1 og 1000 tegn.', p_sti || p_felt using errcode = '22023';
    end if;
    ut := ut || to_jsonb(btrim(verdi #>> '{}'));
  end loop;
  return ut;
end;
$function$;

CREATE OR REPLACE FUNCTION intern.reaksjonsvalg()
 RETURNS text[]
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$
  select array['👍', '❤️', '😂', '😮', '😢', '🎉']
$function$;

CREATE OR REPLACE FUNCTION intern.redaktoransvar_dekker(bruker uuid, objekt uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  with ansvar as materialized (select a from intern.aktive_redaktoransvar(redaktoransvar_dekker.bruker) a),
  ressurser as (select x.id from intern.ressurser_for(redaktoransvar_dekker.objekt) x(id))
  -- Fortolkningen i fagmiljøet dekker alle lokale objekter der.
  select exists (
    select 1 from ansvar join public.ressursomfang r on r.fagmiljo_id = (ansvar.a).fagmiljo_id
    where (ansvar.a).omrade = 'fortolkning' and r.objekt_id = redaktoransvar_dekker.objekt and r.omfang = 'fagmiljo'
  )
  -- Ellers må ansvarene dekke hver ressurs objektet hører til, så et element
  -- som deles med en ressurs uten ansvar (en kommentar flere regelsett
  -- bruker), ikke kan endres (docs/redaktorer-og-forslag.md, «Delte elementer»).
  or (
    exists (select 1 from ansvar)
    and exists (select 1 from ressurser)
    and not exists (
      select 1 from ressurser x
      where not exists (select 1 from ansvar where intern.ansvar_for_ressurs(ansvar.a, x.id))
    )
  )
$function$;

CREATE OR REPLACE FUNCTION intern.redaktoransvar_gjelder(a redaktoransvar)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select a.tilbakekalt_kl is null
    and intern.har_aktivt_medlemskap(a.bruker_id)
    and (x.fagmiljo is not null or intern.nasjonale_redaktorer_aktivert())
    and exists (
      select 1 from public.medlemskap m
      join public.fagmiljoer f on f.id = m.fagmiljo_id
      where m.bruker_id = a.bruker_id
        and m.status = 'aktiv'
        and f.status = 'aktiv'
        and m.fra <= a.tildelt_kl
        and (x.fagmiljo is null or m.fagmiljo_id = x.fagmiljo)
    )
  from (select intern.redaktoransvarets_fagmiljo(a.omrade, a.ressurs_id, a.fagmiljo_id) as fagmiljo) x
$function$;

CREATE OR REPLACE FUNCTION intern.redaktoransvarets_fagmiljo(omrade text, ressurs uuid, fagmiljo uuid)
 RETURNS uuid
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select case redaktoransvarets_fagmiljo.omrade
    when 'fortolkning' then redaktoransvarets_fagmiljo.fagmiljo
    when 'ressurs' then (
      select r.fagmiljo_id from public.ressursomfang r
      where r.objekt_id = redaktoransvarets_fagmiljo.ressurs and r.omfang = 'fagmiljo'
    )
  end
$function$;

CREATE OR REPLACE FUNCTION intern.redaktoransvarsbeskrivelse(a redaktoransvar, leser uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select jsonb_build_object(
    'id', a.id,
    'omrade', a.omrade,
    'nasjonalt', x.fagmiljo is null,
    'gjelder', intern.redaktoransvar_gjelder(a),
    'bruker', intern.redaktorperson(a.bruker_id),
    'ressurs', case when a.ressurs_id is not null and intern.kan_lese_objekt(a.ressurs_id, redaktoransvarsbeskrivelse.leser)
      then intern.redaktorressurs(a.ressurs_id) end,
    'fagmiljo', (select intern.fagmiljoreferanse(f) from public.fagmiljoer f where f.id = x.fagmiljo),
    'tildelt_av', intern.redaktorperson(a.tildelt_av),
    'tildelt_kl', a.tildelt_kl,
    'merknad', a.merknad
  )
  from (select intern.redaktoransvarets_fagmiljo(a.omrade, a.ressurs_id, a.fagmiljo_id) as fagmiljo) x
$function$;

CREATE OR REPLACE FUNCTION intern.redaktorperson(bruker uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select jsonb_build_object('id', p.id, 'fornavn', p.first_name, 'etternavn', p.last_name)
  from public.profiles p where p.id = redaktorperson.bruker
$function$;

CREATE OR REPLACE FUNCTION intern.redaktorressurs(ressurs uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select b || jsonb_build_object('analyttkoder', case b ->> 'type'
      when 'scenarioregelsett' then coalesce((
        select jsonb_agg(distinct a.kode) from public.scenarioanalytter a where a.objekt_id = redaktorressurs.ressurs
      ), '[]'::jsonb)
      when 'infoside' then '[]'::jsonb
      else case when b ->> 'analyttkode' is null then '[]'::jsonb else jsonb_build_array(b -> 'analyttkode') end
    end)
  from (select intern.ressursbeskrivelse(redaktorressurs.ressurs) as b) x
  where x.b is not null
$function$;

CREATE OR REPLACE FUNCTION intern.registrer_sideversjon(p_side uuid, p_opphav text DEFAULT 'publisering'::text)
 RETURNS bigint
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  manifestet jsonb;
  fingeravtrykket text;
  forrige public.sideversjoner;
  ny bigint;
begin
  if p_side is null then
    return null;
  end if;
  perform pg_advisory_xact_lock(hashtextextended('sideversjon:' || p_side::text, 0));

  manifestet := intern.sidemanifest(p_side);
  if manifestet is null then
    return null;
  end if;
  fingeravtrykket := md5(manifestet::text);

  select v.* into forrige
  from public.sideversjoner v
  where v.infoside = p_side
  order by v.nr desc
  limit 1;
  if found and forrige.fingeravtrykk = fingeravtrykket then
    return null;
  end if;

  insert into public.sideversjoner (infoside, nr, opphav, manifest, fingeravtrykk, endring_id)
  values (
    p_side,
    coalesce(forrige.nr, 0) + 1,
    coalesce(nullif(current_setting('far.sideversjonsopphav', true), ''), p_opphav),
    manifestet,
    fingeravtrykket,
    (
      select e.id from public.innholdsendringer e
      where e.id = nullif(current_setting('far.endring', true), '')::uuid
    )
  )
  returning id into ny;
  return ny;
end;
$function$;

CREATE OR REPLACE FUNCTION intern.ressursbeskrivelse(ressurs uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  typ public.objekttype;
  svar jsonb;
begin
  select o.type into typ from public.redigerbare_objekter o where o.id = ressursbeskrivelse.ressurs;
  if not intern.er_ressurstype(typ) then
    return null;
  end if;
  if typ = 'infoside' then
    select jsonb_build_object('navn', i.navn, 'stoff', i.slug, 'analyttkode', null)
      into svar
    from public.infosider i
    where i.objekt_id = ressursbeskrivelse.ressurs
    order by i.tilstand = 'publisert' desc
    limit 1;
  elsif typ = 'intervallregelsett' then
    select jsonb_build_object('navn', s.analyttkode, 'stoff', null, 'analyttkode', s.analyttkode)
      into svar
    from public.intervallregelsett s
    where s.objekt_id = ressursbeskrivelse.ressurs
    order by s.tilstand = 'publisert' desc
    limit 1;
  elsif typ = 'scenarioregelsett' then
    select jsonb_build_object(
             'navn', string_agg(a.kode, ' · ' order by a.posisjon),
             'stoff', null,
             'analyttkode', (array_agg(a.kode order by a.posisjon))[1]
           )
      into svar
    from public.scenarioanalytter a
    where a.objekt_id = ressursbeskrivelse.ressurs
      and a.tilstand = (
        select t.tilstand from public.objekttilstander t
        where t.objekt_id = ressursbeskrivelse.ressurs
        order by t.tilstand = 'publisert' desc
        limit 1
      )
    having count(*) > 0;
  else
    -- THC-syreregelsettet; det finnes bare ett (docs/thc-syre.md).
    svar := jsonb_build_object('navn', 'IRCAK', 'stoff', null, 'analyttkode', 'IRCAK');
  end if;
  return coalesce(svar, '{}'::jsonb) || jsonb_build_object(
    'id', ressursbeskrivelse.ressurs,
    'type', typ,
    'omfang', (select r.omfang from public.ressursomfang r where r.objekt_id = ressursbeskrivelse.ressurs),
    'fagmiljo_id', (select r.fagmiljo_id from public.ressursomfang r where r.objekt_id = ressursbeskrivelse.ressurs),
    'publisert_revisjon', (select t.revisjon from public.objekttilstander t where t.objekt_id = ressursbeskrivelse.ressurs and t.tilstand = 'publisert')
  );
end;
$function$;

CREATE OR REPLACE FUNCTION intern.ressursens_elementer(ressurs uuid)
 RETURNS SETOF uuid
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select e.objekt_id from public.innholdselementer e where e.infoside_id = ressursens_elementer.ressurs
  union
  select k.kommentar
  from (
    select r.regelsett_id as eier, r.kommentar_id as kommentar from public.intervallregler r
    union all select s.objekt_id, s.cutoff_innledning_id from public.intervallregelsett s
    union all select s.objekt_id, s.cutoff_kommentar_id from public.intervallregelsett s
    union all select p.objekt_id, p.kommentar_id from public.scenarioplasseringer p
    union all select b.objekt_id, b.kommentar_id from public.thc_tekstbolker b
  ) k
  where k.eier = ressursens_elementer.ressurs and k.kommentar is not null
$function$;

CREATE OR REPLACE FUNCTION intern.ressursens_redaktorer(ressurs uuid)
 RETURNS SETOF uuid
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select distinct a.bruker_id
  from public.redaktoransvar a
  where a.tilbakekalt_kl is null
    and intern.ansvar_for_ressurs(a, ressursens_redaktorer.ressurs)
    and intern.redaktoransvar_gjelder(a)
$function$;

CREATE OR REPLACE FUNCTION intern.ressurser_for(objekt uuid)
 RETURNS SETOF uuid
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select o.id
  from public.redigerbare_objekter o
  where o.id = ressurser_for.objekt and intern.er_ressurstype(o.type)
  union
  select e.infoside_id
  from public.innholdselementer e
  where e.objekt_id = ressurser_for.objekt
  union
  select k.eier
  from (
    select r.regelsett_id as eier, r.kommentar_id as kommentar from public.intervallregler r
    union all select s.objekt_id, s.cutoff_innledning_id from public.intervallregelsett s
    union all select s.objekt_id, s.cutoff_kommentar_id from public.intervallregelsett s
    union all select p.objekt_id, p.kommentar_id from public.scenarioplasseringer p
    union all select b.objekt_id, b.kommentar_id from public.thc_tekstbolker b
  ) k
  where k.kommentar = ressurser_for.objekt
$function$;

CREATE OR REPLACE FUNCTION intern.ressursomfang_for(objekt uuid)
 RETURNS TABLE(omfang text, fagmiljo_id uuid, regel text)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  t public.objekttype;
begin
  select o.type into t from public.redigerbare_objekter o where o.id = objekt;
  case
    when t is null then
      raise exception 'Objektet % finnes ikke.', objekt using errcode = 'P0002';
    when t in ('infoside', 'innholdselement', 'referanse') then
      return query select 'felles'::text, null::uuid, t::text;
    when t in ('laboratorieanalytt', 'intervallregelsett', 'scenarioregelsett', 'kommentar', 'thc_regelsett') then
      return query select 'fagmiljo'::text, intern.nytt_lokalt_fagmiljo(), t::text;
    else
      raise exception 'Objekttypen % har ingen regel for rekkevidde (docs/fagmiljoer.md).', t
        using errcode = '55000';
  end case;
end;
$function$;

CREATE OR REPLACE FUNCTION intern.revisjon_som_utgave(p_objekt uuid, p_revisjon integer)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  select jsonb_build_object(
    'id', r.objekt_id,
    'revisjon', r.revisjon,
    'publisert_revisjon', r.revisjon,
    'innhold', r.innhold,
    'endret_av_fornavn', r.utfort_av_fornavn,
    'endret_av_etternavn', r.utfort_av_etternavn,
    'endret_kl', r.utfort_kl
  ) || case when r.kilde is null then '{}'::jsonb else jsonb_build_object('kilde', r.kilde) end
  from public.objektrevisjoner r
  where r.objekt_id = p_objekt and r.revisjon = p_revisjon
$function$;

CREATE OR REPLACE FUNCTION intern.riktekst_som_tekst(node jsonb)
 RETURNS text
 LANGUAGE plpgsql
 IMMUTABLE
 SET search_path TO ''
AS $function$
declare
  slag text := node ->> 'type';
  barn jsonb := case when jsonb_typeof(node -> 'content') = 'array' then node -> 'content' else '[]'::jsonb end;
  start integer;
begin
  if node is null or jsonb_typeof(node) <> 'object' then
    return '';
  end if;

  if slag = 'text' then
    return coalesce(node ->> 'text', '');
  elsif slag = 'hardBreak' then
    return E'\n';
  elsif slag = 'direktelenke' then
    return coalesce(node -> 'attrs' ->> 'etikett', '');
  elsif slag = 'doc' then
    -- Blokkene med en tom linje mellom, uten de tomme.
    return coalesce((
      select string_agg(t, E'\n\n' order by n)
      from jsonb_array_elements(barn) with ordinality as b(blokk, n),
        lateral (select intern.riktekst_som_tekst(b.blokk) as t) x
      where btrim(t, E' \t\r\n') <> ''
    ), '');
  elsif slag = 'listItem' then
    return coalesce((
      select string_agg(intern.riktekst_som_tekst(b.blokk), E'\n' order by n)
      from jsonb_array_elements(barn) with ordinality as b(blokk, n)
    ), '');
  elsif slag in ('bulletList', 'orderedList') then
    start := case when node -> 'attrs' ->> 'start' ~ '^[0-9]{1,6}$' then (node -> 'attrs' ->> 'start')::integer else 1 end;
    -- Hvert punkt på sin linje, med linjene under innrykket til teksten.
    return coalesce((
      select string_agg(
        p.merke || replace(intern.riktekst_som_tekst(b.punkt), E'\n', E'\n' || repeat(' ', char_length(p.merke))),
        E'\n' order by n)
      from jsonb_array_elements(barn) with ordinality as b(punkt, n),
        lateral (select case when slag = 'bulletList' then '- ' else (start + n - 1)::text || '. ' end as merke) p
    ), '');
  else
    -- Tekst som står etter hverandre med samme lenke, er én lenke, også når
    -- deler av den er formatert: adressen kommer én gang, etter hele lenken.
    return coalesce((
      with deler as (
        select b.n, intern.riktekst_som_tekst(b.del) as t,
          (select m -> 'attrs' ->> 'href'
            from jsonb_array_elements(case when jsonb_typeof(b.del -> 'marks') = 'array' then b.del -> 'marks' else '[]'::jsonb end) m
            where b.del ->> 'type' = 'text' and m ->> 'type' = 'link'
            limit 1) as href
        from jsonb_array_elements(barn) with ordinality as b(del, n)
      ),
      grupper as (
        select d.n, d.t, d.href,
          count(*) filter (where d.href is distinct from d.forrige) over (order by d.n) as gruppe
        from (select deler.*, lag(deler.href) over (order by deler.n) as forrige from deler) d
      ),
      lenker as (
        select g.gruppe, max(g.href) as href, string_agg(g.t, '' order by g.n) as t
        from grupper g
        group by g.gruppe
      )
      select string_agg(
        l.t || case when l.href is not null and l.href <> l.t then ' (' || l.href || ')' else '' end,
        '' order by l.gruppe)
      from lenker l
    ), '');
  end if;
end;
$function$;

CREATE OR REPLACE FUNCTION intern.ring_diskusjonsklokker(rader jsonb)
 RETURNS void
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
  insert into public.diskusjonsklokker as k (side, fagmiljo_id, omfang, gruppe_id, diskusjon_id)
  select
    r.side,
    r.fagmiljo_id,
    min(r.omfang),
    (array_agg(r.gruppe_id))[1],
    case when count(distinct r.diskusjon_id) = 1 and bool_and(r.diskusjon_id is not null) then (array_agg(r.diskusjon_id))[1] end
  from jsonb_to_recordset(coalesce(rader, '[]'::jsonb)) as r(side text, fagmiljo_id uuid, omfang text, gruppe_id uuid, diskusjon_id uuid)
  where r.side is not null and r.omfang is not null
  group by r.side, r.fagmiljo_id
  order by r.side, r.fagmiljo_id nulls first
  on conflict on constraint diskusjonsklokker_rom do update
  set siste_endring = k.siste_endring + 1, diskusjon_id = excluded.diskusjon_id, endret_kl = now()
$function$;

CREATE OR REPLACE FUNCTION intern.rydd_chatvarselko()
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  antall integer;
  slettet integer;
begin
  delete from intern.chatvarselko k where k.kl < now() - intern.chatvarsel_frist();
  get diagnostics antall = row_count;
  delete from intern.chatvarselutsendinger u where u.kl < now() - intern.chatvarsel_frist();
  get diagnostics slettet = row_count;
  return antall + slettet;
end;
$function$;

CREATE OR REPLACE FUNCTION intern.rydd_direktemeldinger()
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  s uuid;
  antall integer := 0;
  slettet integer;
begin
  for s in
    select distinct m.samtale_id from public.direktemeldinger m
    where m.skrevet_kl < now() - intern.direktemelding_lagringstid()
  loop
    perform 1 from public.direktesamtaler x where x.id = s for update;
    delete from public.direktemeldinger m
    where m.samtale_id = s and m.skrevet_kl < now() - intern.direktemelding_lagringstid();
    get diagnostics slettet = row_count;
    antall := antall + slettet;
  end loop;
  delete from public.direktesamtaler x
  where (
      x.endret_kl < now() - intern.direktemelding_lagringstid()
      and not exists (select 1 from public.direktemeldinger m where m.samtale_id = x.id)
    )
    or (x.bruker_lav is null and x.bruker_hoy is null);
  return antall;
end;
$function$;

CREATE OR REPLACE FUNCTION intern.rydd_enhetsvarsler()
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  antall integer;
begin
  update intern.enhetsvarsler v
  set ferdig_kl = now()
  where v.ferdig_kl is null
    and (v.senest_kl < now() or (v.forsok >= intern.chatvarsel_maks_forsok() and v.neste_kl <= now()));
  delete from intern.enhetsvarsler v where v.senest_kl < now() - intern.enhetsvarsel_oppbevaring();
  get diagnostics antall = row_count;
  return antall;
end;
$function$;

CREATE OR REPLACE FUNCTION intern.rydd_gruppechat()
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  g uuid;
  antall integer := 0;
  slettet integer;
begin
  for g in
    select distinct m.gruppe_id from public.gruppemeldinger m
    where m.skrevet_kl < now() - intern.gruppechat_lagringstid()
  loop
    perform 1 from public.gruppechatter c where c.gruppe_id = g for update;
    delete from public.gruppemeldinger m
    where m.gruppe_id = g and m.skrevet_kl < now() - intern.gruppechat_lagringstid();
    get diagnostics slettet = row_count;
    antall := antall + slettet;
  end loop;
  return antall;
end;
$function$;

CREATE OR REPLACE FUNCTION intern.rydd_jobblogg()
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  antall integer := 0;
begin
  -- Uten pg_cron (testdatabasen og lokale miljøer) finnes ingen logg.
  if to_regclass('cron.job_run_details') is null then
    return 0;
  end if;
  execute $sql$
    with slettet as (
      delete from cron.job_run_details d
      where (d.status = 'succeeded' and d.end_time < now() - interval '1 day')
         or coalesce(d.end_time, d.start_time) < now() - interval '30 days'
      returning 1
    )
    select count(*) from slettet
  $sql$ into antall;
  return antall;
end;
$function$;

CREATE OR REPLACE FUNCTION intern.rydd_nanomeldinger()
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  s uuid;
  antall integer := 0;
  slettet integer;
begin
  for s in
    select distinct m.samtale_id from public.nanomeldinger m
    where m.skrevet_kl < now() - intern.nanomeldinger_levetid()
  loop
    perform 1 from public.nanosamtaler c where c.id = s for update;
    delete from public.nanomeldinger m
    where m.samtale_id = s and m.skrevet_kl < now() - intern.nanomeldinger_levetid();
    get diagnostics slettet = row_count;
    antall := antall + slettet;
  end loop;
  return antall;
end;
$function$;

CREATE OR REPLACE FUNCTION intern.rydd_okter()
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  antall integer;
begin
  delete from auth.sessions s
  where intern.okt_sist_brukt(s.created_at, s.updated_at, s.refreshed_at) < now() - intern.okt_inaktiv_frist();
  get diagnostics antall = row_count;
  return antall;
end;
$function$;

CREATE OR REPLACE FUNCTION intern.samme_diskusjonsrekkevidde(traad diskusjoner, side text)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if split_part(samme_diskusjonsrekkevidde.side, ':', 1) = 'gruppe' then
    return traad.omfang = 'gruppe' and traad.gruppe_id = intern.diskusjonsgruppe(samme_diskusjonsrekkevidde.side);
  end if;
  if split_part(samme_diskusjonsrekkevidde.side, ':', 1) = 'personal' then
    return traad.omfang = 'personal' and traad.fagmiljo_id = intern.diskusjonspersonal(samme_diskusjonsrekkevidde.side);
  end if;
  return traad.omfang not in ('gruppe', 'personal')
    and intern.diskusjonsomfang(samme_diskusjonsrekkevidde.side) is not distinct from traad.fagmiljo_id;
end;
$function$;

CREATE OR REPLACE FUNCTION intern.sannhetsverdi(p_innhold jsonb, p_felt text)
 RETURNS boolean
 LANGUAGE plpgsql
 IMMUTABLE
 SET search_path TO ''
AS $function$
begin
  if jsonb_typeof(p_innhold -> p_felt) is distinct from 'boolean' then
    raise exception 'Feltet % må være sant eller usant.', p_felt using errcode = '22023';
  end if;
  return (p_innhold -> p_felt)::boolean;
end;
$function$;

CREATE OR REPLACE FUNCTION intern.scenario_treffer(p_scenario jsonb, p_parametere jsonb, p_verdier jsonb)
 RETURNS boolean
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$
  select coalesce(bool_and(
    case v ->> 'operator'
      when '<' then (p_verdier ->> (v ->> 'forhold'))::numeric < (p_parametere ->> (v ->> 'parameter'))::numeric
      when '<=' then (p_verdier ->> (v ->> 'forhold'))::numeric <= (p_parametere ->> (v ->> 'parameter'))::numeric
      when '>' then (p_verdier ->> (v ->> 'forhold'))::numeric > (p_parametere ->> (v ->> 'parameter'))::numeric
      when '>=' then (p_verdier ->> (v ->> 'forhold'))::numeric >= (p_parametere ->> (v ->> 'parameter'))::numeric
    end
  ), true)
  from jsonb_array_elements(p_scenario -> 'vilkar') v
$function$;

CREATE OR REPLACE FUNCTION intern.scenariodekning(p_innhold jsonb)
 RETURNS SETOF text
 LANGUAGE plpgsql
 IMMUTABLE
 SET search_path TO ''
AS $function$
declare
  analytter text[] := intern.tekstliste(p_innhold, 'analytter');
  -- Grensene, som nøkkel → verdi.
  grenser jsonb := coalesce(
    (select jsonb_object_agg(p ->> 'nokkel', p -> 'verdi') from jsonb_array_elements(p_innhold -> 'parametere') p),
    '{}'
  );
  maske integer;
  pavist text[];
  navn text;
  kandidater jsonb;
  forhold text[];
  f text;
  kombinasjoner jsonb;
  verdier jsonb;
  treff text[];
  hvor text;
begin
  for maske in 1 .. (1 << cardinality(analytter)) - 1 loop
    pavist := array(
      select a from unnest(analytter) with ordinality as x(a, nr)
      where maske & (1 << (nr::integer - 1)) <> 0 order by nr
    );
    navn := array_to_string(pavist, ' + ');

    select coalesce(jsonb_agg(s order by nr), '[]') into kandidater
    from jsonb_array_elements(p_innhold -> 'scenarier') with ordinality as x(s, nr)
    where (select array_agg(k order by k) from jsonb_array_elements_text(s -> 'pavist') k)
      = (select array_agg(k order by k) from unnest(pavist) k);

    if jsonb_array_length(kandidater) = 0 then
      return next format('Ingen scenarier gjelder når %s er påvist.', navn);
      continue;
    end if;

    -- Forholdene scenariene bruker, i regelsettets rekkefølge.
    forhold := array(
      select fo ->> 'nokkel'
      from jsonb_array_elements(p_innhold -> 'forhold') with ordinality as x(fo, nr)
      where exists (
        select 1 from jsonb_array_elements(kandidater) s, jsonb_array_elements(s -> 'vilkar') v
        where v ->> 'forhold' = fo ->> 'nokkel'
      )
      order by nr
    );

    kombinasjoner := '[{}]';
    foreach f in array forhold loop
      select jsonb_agg(k || jsonb_build_object(f, p) order by kn, pn) into kombinasjoner
      from jsonb_array_elements(kombinasjoner) with ordinality as x(k, kn),
        unnest(intern.provepunkter(array(
          select (grenser ->> (v ->> 'parameter'))::numeric
          from jsonb_array_elements(kandidater) s, jsonb_array_elements(s -> 'vilkar') v
          where v ->> 'forhold' = f
        ))) with ordinality as y(p, pn);
    end loop;

    for verdier in select k from jsonb_array_elements(kombinasjoner) k loop
      treff := array(
        select s ->> 'nokkel'
        from jsonb_array_elements(kandidater) with ordinality as x(s, nr)
        where intern.scenario_treffer(s, grenser, verdier)
        order by nr
      );
      hvor := case when cardinality(forhold) = 0 then '' else ' og ' || (
        select string_agg(format('%s = %s %%', fo, intern.som_prosent((verdier ->> fo)::numeric)), ', ' order by nr)
        from unnest(forhold) with ordinality as x(fo, nr)
      ) end;
      if cardinality(treff) = 0 then
        return next format('Ingen scenarier gjelder når %s er påvist%s.', navn, hvor);
      elsif cardinality(treff) > 1 then
        return next format('Scenariene %s overlapper når %s er påvist%s.', array_to_string(treff, ' og '), navn, hvor);
      end if;
    end loop;
  end loop;
end;
$function$;

CREATE OR REPLACE FUNCTION intern.scenariofeil(p_innhold jsonb)
 RETURNS SETOF text
 LANGUAGE plpgsql
 IMMUTABLE
 SET search_path TO ''
AS $function$
declare
  modul text := p_innhold ->> 'modul';
  analytter text[] := intern.tekstliste(p_innhold, 'analytter');
  parametere text[] := array(select p ->> 'nokkel' from jsonb_array_elements(p_innhold -> 'parametere') p);
  feil text[] := '{}';
  fo jsonb;
  p jsonb;
  s jsonb;
  v jsonb;
  pl jsonb;
  teller text[];
  nevner text[];
  pavist text[];
  koder text[];
  dekket text[];
  hva text;
  forholdet jsonb;
  kommentaren public.kommentarer;
begin
  if modul !~ '^[a-z0-9]+(-[a-z0-9]+)*$' then
    feil := feil || format('Ugyldig modulnøkkel «%s».', modul);
  end if;
  if cardinality(analytter) = 0 then
    feil := feil || 'Regelsettet må gjelde minst én analytt.'::text;
  end if;
  if cardinality(analytter) > 6 then
    feil := feil || 'Regelsettet kan gjelde høyst seks analytter.'::text;
  end if;
  feil := feil || array(
    select format('Ugyldig analyttkode «%s».', a) from unnest(analytter) a
    where a !~ '^[A-Z0-9]+([._-][A-Z0-9]+)*$'
  );
  if cardinality(analytter) <> (select count(distinct a) from unnest(analytter) a) then
    feil := feil || 'En analyttkode står to ganger.'::text;
  end if;

  if p_innhold ->> 'verdihjelp' <> '' then
    feil := feil || array(select intern.scenariotekstfeil(p_innhold ->> 'verdihjelp', 'Hjelpeteksten', parametere));
  end if;

  -- Nøklene.
  feil := feil || array(
    select format('Ugyldig nøkkel for %s: «%s».', hvilke, e ->> 'nokkel')
    from (values ('forhold', 'forhold'), ('parametere', 'grenser'), ('scenarier', 'scenarier')) as x(felt, hvilke),
      jsonb_array_elements(p_innhold -> x.felt) e
    where e ->> 'nokkel' !~ '^[a-z0-9]+(_[a-z0-9]+)*$'
  );
  feil := feil || array(
    select format('To %s har samme nøkkel.', hvilke)
    from (values ('forhold', 'forhold'), ('parametere', 'grenser'), ('scenarier', 'scenarier')) as x(felt, hvilke)
    where (select count(*) from jsonb_array_elements(p_innhold -> x.felt))
      <> (select count(distinct e ->> 'nokkel') from jsonb_array_elements(p_innhold -> x.felt) e)
  );

  for fo in select e from jsonb_array_elements(p_innhold -> 'forhold') e loop
    hva := 'Forholdet ' || (fo ->> 'nokkel');
    teller := intern.tekstliste(fo, 'teller');
    nevner := intern.tekstliste(fo, 'nevner');
    if cardinality(teller) = 0 or cardinality(nevner) = 0 then
      feil := feil || (hva || ' må ha både teller og nevner.');
    end if;
    feil := feil || array(
      select format('%s bruker %s, som ikke hører til modulen.', hva, k)
      from unnest(teller || nevner) k where k <> all (analytter)
    );
    if teller && nevner then
      feil := feil || (hva || ' har samme analytt i teller og nevner.');
    end if;
    if cardinality(teller) <> (select count(distinct k) from unnest(teller) k)
      or cardinality(nevner) <> (select count(distinct k) from unnest(nevner) k)
    then
      feil := feil || (hva || ' har samme analytt to ganger.');
    end if;
    feil := feil || array(select intern.scenariotekstfeil(
      fo ->> 'nullmelding', format('Meldingen når nevneren i %s er 0', fo ->> 'nokkel'), parametere
    ));
  end loop;

  for p in select e from jsonb_array_elements(p_innhold -> 'parametere') e loop
    if btrim(p ->> 'navn') = '' then
      feil := feil || format('Grensen %s mangler navn.', p ->> 'nokkel');
    end if;
    if (p ->> 'verdi')::numeric <= 0 then
      feil := feil || format('Grensen %s må være et tall større enn 0.', p ->> 'nokkel');
    end if;
  end loop;

  for s in select e from jsonb_array_elements(p_innhold -> 'scenarier') e loop
    hva := 'Scenariet ' || (s ->> 'nokkel');
    pavist := intern.tekstliste(s, 'pavist');
    if cardinality(pavist) = 0 then
      feil := feil || (hva || ' må ha minst én påvist analytt.');
    end if;
    if cardinality(pavist) <> (select count(distinct k) from unnest(pavist) k) then
      feil := feil || (hva || ' har samme analytt to ganger.');
    end if;
    feil := feil || array(
      select format('%s bruker %s, som ikke hører til modulen.', hva, k)
      from unnest(pavist) k where k <> all (analytter)
    );

    for v in select e from jsonb_array_elements(s -> 'vilkar') e loop
      select e into forholdet
      from jsonb_array_elements(p_innhold -> 'forhold') e
      where e ->> 'nokkel' = v ->> 'forhold';
      if forholdet is null then
        feil := feil || format('%s viser til ukjent forhold %s.', hva, v ->> 'forhold');
      elsif not (intern.tekstliste(forholdet, 'teller') || intern.tekstliste(forholdet, 'nevner')) <@ pavist then
        feil := feil || format('%s regner %s av en analytt som ikke er påvist.', hva, v ->> 'forhold');
      end if;
      if (v ->> 'parameter') <> all (parametere) then
        feil := feil || format('%s viser til ukjent grense %s.', hva, v ->> 'parameter');
      end if;
      if (v ->> 'operator') not in ('<', '<=', '>', '>=') then
        feil := feil || (hva || ' har ugyldig sammenligning.');
      end if;
    end loop;

    if s -> 'utfall' ->> 'type' = 'manuell' then
      feil := feil || array(select intern.scenariotekstfeil(
        s -> 'utfall' ->> 'melding', 'Meldingen i ' || (s ->> 'nokkel'), parametere
      ));
      feil := feil || array(
        select intern.scenariotekstfeil(t, 'Veiledningen i ' || (s ->> 'nokkel'), parametere)
        from unnest(intern.tekstliste(s -> 'utfall', 'veiledning')) t
      );
      continue;
    end if;

    feil := feil || array(
      select intern.scenariotekstfeil(t, 'Notisen i ' || (s ->> 'nokkel'), parametere)
      from unnest(intern.tekstliste(s -> 'utfall', 'notiser')) t
    );
    if not exists (
      select 1 from jsonb_array_elements(s -> 'utfall' -> 'plasseringer') e where e ->> 'rolle' = 'hoved'
    ) then
      feil := feil || (hva || ' må ha minst én hovedkommentar.');
    end if;
    if (select count(*) from jsonb_array_elements(s -> 'utfall' -> 'plasseringer'))
      <> (select count(distinct e ->> 'merke') from jsonb_array_elements(s -> 'utfall' -> 'plasseringer') e)
    then
      feil := feil || (hva || ' har to kommentarer med samme merke.');
    end if;

    dekket := '{}';
    for pl in select e from jsonb_array_elements(s -> 'utfall' -> 'plasseringer') e loop
      feil := feil || array(select intern.scenariotekstfeil(pl ->> 'merke', 'Merket i ' || (s ->> 'nokkel'), parametere));
      -- Kommentaren slik den står i utkastet; plassholderne er de samme i alle
      -- revisjoner. Scenarioreglene limer inn teksten slik den står.
      select k.* into kommentaren from public.kommentarer k
      where k.objekt_id = (pl ->> 'kommentar')::uuid and k.tilstand = 'utkast';
      if not found then
        feil := feil || (hva || ' viser til en kommentar som ikke finnes.');
      elsif cardinality(kommentaren.plassholdere) > 0 then
        feil := feil || (hva || ' viser til en kommentar med plassholdere.');
      end if;
      koder := intern.tekstliste(pl, 'koder');
      if cardinality(koder) = 0 then
        feil := feil || (hva || ' har en kommentar uten analyttkode.');
      end if;
      dekket := dekket || koder;
    end loop;
    -- Hver påvist analytt får nøyaktig én kommentar, og ingen andre får noen.
    if cardinality(dekket) <> (select count(distinct k) from unnest(dekket) k)
      or not (dekket <@ pavist and pavist <@ dekket)
    then
      feil := feil || (hva || ' må gi hver påviste analytt nøyaktig én kommentar, og ingen andre.');
    end if;
  end loop;

  -- Bare når delene er i orden, gir det mening å prøve helheten.
  if cardinality(feil) = 0 then
    feil := array(select intern.scenariodekning(p_innhold));
  end if;

  return query select distinct on (m) m from unnest(feil) with ordinality as x(m, nr) order by m, nr;
end;
$function$;

CREATE OR REPLACE FUNCTION intern.scenariotekstfeil(p_tekst text, p_hva text, p_parametere text[])
 RETURNS SETOF text
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$
  select p_hva || ' mangler eller har mellomrom i endene.'
  where btrim(p_tekst) = '' or p_tekst <> btrim(p_tekst)
  union all
  select format('%s viser til ukjent grense {%s}.', p_hva, m[1])
  from regexp_matches(p_tekst, '\{([a-z0-9_]+)\}', 'g') as m
  where m[1] <> all (p_parametere)
$function$;

CREATE OR REPLACE FUNCTION intern.serialiser_tilgang()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform pg_advisory_xact_lock(hashtextextended('ousfar.tilgang', 0));
  return null;
end;
$function$;

CREATE OR REPLACE FUNCTION intern.sett_endring()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
begin
  new.endring_id := intern.gjeldende_endring();
  return new;
end;
$function$;

CREATE OR REPLACE FUNCTION intern.sett_epost(bruker uuid, epost text, logg_ut boolean)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  ny text := intern.epost_normalisert(epost);
  gammel text;
begin
  if not public.epost_er_gyldig(ny) then
    raise exception 'Skriv inn en gyldig e-postadresse.' using errcode = '22023';
  end if;

  select lower(u.email) into gammel from auth.users u where u.id = bruker for update;
  if not found then
    raise exception 'Ukjent bruker.' using errcode = 'P0002';
  end if;
  if gammel = ny then
    return ny;
  end if;

  if exists (select 1 from auth.users u where lower(u.email) = ny and u.id <> bruker) then
    raise exception 'E-postadressen er allerede i bruk.' using errcode = '23505';
  end if;

  perform intern.skriv_epost(bruker, ny, gammel, logg_ut);
  return ny;
end;
$function$;

CREATE OR REPLACE FUNCTION intern.sett_inn_i_rekke(ider uuid[], ny uuid, indeks integer)
 RETURNS uuid[]
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$
  select r[1:plass] || array[ny] || r[plass + 1:]
  from (select coalesce(ider, '{}') as r) x
  cross join lateral (select least(greatest(coalesce(indeks, 0), 0), cardinality(x.r)) as plass) p
$function$;

CREATE OR REPLACE FUNCTION intern.sidemanifest(p_side uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  with side as (
    select t.revisjon
    from public.objekttilstander t
    join public.infosider s on s.objekt_id = t.objekt_id and s.tilstand = 'publisert'
    where t.objekt_id = p_side and t.tilstand = 'publisert'
  ),
  elementer as (
    select e.objekt_id, t.revisjon
    from public.innholdselementer e
    join public.objekttilstander t on t.objekt_id = e.objekt_id and t.tilstand = 'publisert'
    where e.infoside_id = p_side and e.tilstand = 'publisert' and e.panel <> 'fjernet'
  ),
  referanser as (
    -- Siden og kortene som én liste, så koblingene slås opp i indeksen. Med
    -- «eller» leses hele koblingstabellen, for hvert objekt som publiseres.
    select distinct k.referanse_id as objekt_id
    from (select p_side as objekt_id union all select x.objekt_id from elementer x) o
    join public.referansekoblinger k on k.objekt_id = o.objekt_id and k.tilstand = 'publisert'
  )
  select case when exists (select 1 from side) then jsonb_build_object(
    'infoside', jsonb_build_object('id', p_side, 'revisjon', (select revisjon from side)),
    'elementer', coalesce(
      (select jsonb_agg(jsonb_build_object('id', e.objekt_id, 'revisjon', e.revisjon) order by e.objekt_id) from elementer e),
      '[]'::jsonb
    ),
    'referanser', coalesce(
      (
        select jsonb_agg(jsonb_build_object('id', r.objekt_id, 'revisjon', t.revisjon) order by r.objekt_id)
        from referanser r
        join public.objekttilstander t on t.objekt_id = r.objekt_id and t.tilstand = 'publisert'
      ),
      '[]'::jsonb
    ),
    'bivirkninger', coalesce(
      (
        select jsonb_agg(jsonb_build_object('id', k.id, 'nokkel', k.nokkel) order by k.nokkel, k.id)
        from bivirkninger.kilder k
        where k.infoside = p_side and k.erstattet_av is null and k.trukket_kl is null
      ),
      '[]'::jsonb
    )
  ) end
$function$;

CREATE OR REPLACE FUNCTION intern.sidens_utgaver(p_rotter uuid[], p_utkast boolean, p_register boolean)
 RETURNS TABLE(objekt_id uuid, revisjon integer, publisering bigint, delt boolean)
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  with egne as (
    select unnest(p_rotter) as id
    union
    select r.objekt_id from public.objektrevisjoner r
    where not p_register
      and r.innhold ? 'infoside' -- så indeksen objektrevisjoner_infoside_idx kan brukes
      and (r.innhold ->> 'infoside') = any (p_rotter::text[])
      and (p_utkast or exists (
        select 1 from public.objektpubliseringer p where p.objekt_id = r.objekt_id and p.revisjon = r.revisjon))
  ),
  -- Alt som skjedde med sidens egne objekter, med om utgaven etter og før sto på siden.
  egne_hendelser as (
    select r.objekt_id, r.revisjon, null::bigint as publisering, r.utfort_kl as kl,
      intern.paa_siden(r.objekt_id, r.innhold, p_rotter) as paa,
      coalesce(intern.paa_siden(f.objekt_id, f.innhold, p_rotter), false) as var_paa
    from public.objektrevisjoner r
    left join public.objektrevisjoner f on f.objekt_id = r.objekt_id and f.revisjon = r.revisjon - 1
    where p_utkast and r.objekt_id in (select id from egne)
    union all
    select p.objekt_id, p.revisjon, p.id, p.utfort_kl,
      intern.paa_siden(p.objekt_id, t.innhold, p_rotter),
      coalesce(intern.paa_siden(f.objekt_id, f.innhold, p_rotter), false)
    from public.objektpubliseringer p
    join public.objektrevisjoner t on t.objekt_id = p.objekt_id and t.revisjon = p.revisjon
    left join public.objektrevisjoner f on f.objekt_id = p.objekt_id and f.revisjon = p.forrige_revisjon
    where p.objekt_id in (select id from egne)
  ),
  -- Hvilken utgave av hvert eget objekt som gjaldt når: utkastet, eller det publiserte.
  tilstander as (
    select h.objekt_id, h.revisjon, h.kl,
      lead(h.kl) over (partition by h.objekt_id order by h.kl, h.revisjon) as neste_kl
    from egne_hendelser h
    where (h.publisering is null) = p_utkast
  ),
  -- Det siden pekte på, og i hvilket tidsrom.
  sitater as (
    select distinct m.id, t.kl, t.neste_kl
    from tilstander t
    join public.objektrevisjoner r on r.objekt_id = t.objekt_id and r.revisjon = t.revisjon
    cross join lateral unnest(intern.nevnte_ider(r.innhold)) m(id)
    where not p_register and intern.paa_siden(r.objekt_id, r.innhold, p_rotter)
  ),
  nevnte as (
    select o.id from public.redigerbare_objekter o
    where o.id in (select s.id from sitater s)
      and o.type in ('referanse', 'kommentar')
      and o.id not in (select id from egne)
  ),
  nevnte_hendelser as (
    select r.objekt_id, r.revisjon, null::bigint as publisering, r.utfort_kl as kl
    from public.objektrevisjoner r
    where p_utkast and r.objekt_id in (select id from nevnte)
    union all
    select p.objekt_id, p.revisjon, p.id, p.utfort_kl
    from public.objektpubliseringer p
    where p.objekt_id in (select id from nevnte)
  ),
  -- Objektene utenfor siden som noen gang har pekt på en av dem. Revisjonene
  -- som nevner noen av dem, finnes i indeksen `objektrevisjoner_nevnte_idx`
  -- med ett oppslag, ikke ved å lese alle revisjonene for hver av dem.
  andre as (
    select distinct m.id as nevnt, r.objekt_id
    from public.objektrevisjoner r
    cross join lateral unnest(intern.nevnte_ider(r.innhold)) m(id)
    where intern.nevnte_ider(r.innhold) && (select coalesce(array_agg(n.id), '{}') from nevnte n)
      and m.id in (select n.id from nevnte n)
      and r.objekt_id <> m.id
  ),
  -- Hvilken utgave av dem som gjaldt når, på samme måte som for sidens egne.
  andres_tilstander as (
    select a.nevnt, t.objekt_id, t.revisjon, t.kl,
      lead(t.kl) over (partition by a.nevnt, t.objekt_id order by t.kl, t.revisjon) as neste_kl
    from andre a
    cross join lateral (
      select r.objekt_id, r.revisjon, r.utfort_kl as kl
      from public.objektrevisjoner r
      where p_utkast and r.objekt_id = a.objekt_id
      union all
      select p.objekt_id, p.revisjon, p.utfort_kl
      from public.objektpubliseringer p
      where not p_utkast and p.objekt_id = a.objekt_id
    ) t
  ),
  -- Når en referanse eller kommentar også ble brukt av noe som ikke sto på siden.
  -- Regnes ut én gang, ikke på nytt for hver hendelse som slår den opp.
  delt_bruk as materialized (
    select a.nevnt, a.kl, a.neste_kl
    from andres_tilstander a
    join public.objektrevisjoner r on r.objekt_id = a.objekt_id and r.revisjon = a.revisjon
    where a.nevnt = any (intern.nevnte_ider(r.innhold))
      and not intern.paa_siden(r.objekt_id, r.innhold, p_rotter)
  )
  select h.objekt_id, h.revisjon, h.publisering, false
  from egne_hendelser h
  where p_register or h.paa or h.var_paa
  union all
  select h.objekt_id, h.revisjon, h.publisering, exists (
      select 1 from delt_bruk d
      where d.nevnt = h.objekt_id and d.kl <= h.kl and (d.neste_kl is null or h.kl < d.neste_kl))
  from nevnte_hendelser h
  where exists (
    select 1 from sitater s
    where s.id = h.objekt_id and s.kl <= h.kl and (s.neste_kl is null or h.kl < s.neste_kl))
$function$;

CREATE OR REPLACE FUNCTION intern.sider_for_publisering(p_objekt uuid, p_forrige_revisjon integer)
 RETURNS SETOF uuid
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  with typen as (
    select o.type from public.redigerbare_objekter o where o.id = p_objekt
  )
  select p_objekt where (select type from typen) = 'infoside'
  union
  select e.infoside_id
  from public.innholdselementer e
  where (select type from typen) = 'innholdselement' and e.objekt_id = p_objekt and e.tilstand = 'publisert'
  union
  select (r.innhold ->> 'infoside')::uuid
  from public.objektrevisjoner r
  where (select type from typen) = 'innholdselement'
    and r.objekt_id = p_objekt and r.revisjon = p_forrige_revisjon
    and r.innhold ? 'infoside'
  union
  select coalesce(e.infoside_id, k.objekt_id)
  from public.referansekoblinger k
  left join public.innholdselementer e on e.objekt_id = k.objekt_id and e.tilstand = 'publisert'
  where (select type from typen) = 'referanse' and k.referanse_id = p_objekt and k.tilstand = 'publisert'
$function$;

CREATE OR REPLACE FUNCTION intern.sideversjon_endring(p_endring uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select jsonb_strip_nulls(jsonb_build_object(
    'aktor', e.aktor,
    'art', e.art,
    'agent', a.navn,
    'fornavn', e.utfort_av_fornavn,
    'etternavn', e.utfort_av_etternavn,
    'oppsummering', e.oppsummering
  ))
  from public.innholdsendringer e
  left join public.endringsagenter a on a.nokkel = e.agent
  where e.id = p_endring
$function$;

CREATE OR REPLACE FUNCTION intern.sideversjon_etter_bivirkningsimport()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform intern.registrer_sideversjon(new.infoside);
  return null;
end;
$function$;

CREATE OR REPLACE FUNCTION intern.sideversjon_etter_publisering()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  side uuid;
begin
  for side in select s from intern.sider_for_publisering(new.objekt_id, new.forrige_revisjon) s where s is not null loop
    if exists (select 1 from public.infosider i where i.objekt_id = side and i.tilstand = 'publisert') then
      perform intern.registrer_sideversjon(side);
    end if;
  end loop;
  return null;
end;
$function$;

CREATE OR REPLACE FUNCTION intern.sikre_fagmiljochat(f fagmiljoer)
 RETURNS void
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
  insert into public.grupper as g (navn, art, fagmiljo_id, status, hele_fagmiljoet)
  values (rtrim(left(f.navn, 80)), 'fagmiljo', f.id, f.status, true)
  on conflict (fagmiljo_id) where hele_fagmiljoet do update
  set navn = excluded.navn, status = excluded.status, endret_kl = now()
  where (g.navn, g.status) is distinct from (excluded.navn, excluded.status)
$function$;

CREATE OR REPLACE FUNCTION intern.siteringer(p_data jsonb)
 RETURNS TABLE(nr integer, referanse_id uuid)
 LANGUAGE plpgsql
 IMMUTABLE
 SET search_path TO ''
AS $function$
declare
  node jsonb;
  verdi jsonb;
  ider uuid[];
  teller integer := 0;
begin
  for node in
    select v from jsonb_path_query(p_data, 'strict $.**') v
    where jsonb_typeof(v) = 'object' and v ->> 'type' = 'sitering'
  loop
    if jsonb_typeof(node -> 'attrs') is distinct from 'object' then
      raise exception 'En sitering mangler referansene sine.' using errcode = '22023';
    end if;
    ider := intern.id_liste(node -> 'attrs', 'referanser');
    if cardinality(ider) = 0 then
      raise exception 'En sitering må vise til minst én referanse.' using errcode = '22023';
    end if;
    for verdi in select jsonb_array_elements(node -> 'attrs' -> 'referanser') loop
      if (verdi #>> '{}') <> (verdi #>> '{}')::uuid::text then
        raise exception 'Referanse-ID-ene i en sitering skal skrives med små bokstaver og bindestreker.'
          using errcode = '22023';
      end if;
    end loop;

    for i in 1 .. cardinality(ider) loop
      teller := teller + 1;
      nr := teller;
      referanse_id := ider[i];
      return next;
    end loop;
  end loop;
end;
$function$;

CREATE OR REPLACE FUNCTION intern.skriv(p_type objekttype, p_objekt uuid, p_tilstand objekttilstand, p_innhold jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
begin
  execute format('select intern.%I($1, $2, $3)', 'skriv_' || p_type::text)
    using p_objekt, p_tilstand, p_innhold;
  return intern.les(p_type, p_objekt, p_tilstand);
end;
$function$;

CREATE OR REPLACE FUNCTION intern.skriv_epost(bruker uuid, ny text, gammel text, logg_ut boolean)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  -- Låsen kroken venter på (20261206063000): en kode som sjekkes samtidig,
  -- gir ikke noe token.
  perform 1 from auth.users u where u.id = bruker for update;
  perform set_config('nanomol.epostendring', bruker::text, true);
  update auth.users u
  set email = ny,
      email_change = '',
      email_confirmed_at = coalesce(u.email_confirmed_at, now()),
      updated_at = now()
  where u.id = bruker;
  update auth.identities i
  set identity_data = jsonb_set(i.identity_data, '{email}', to_jsonb(ny)), updated_at = now()
  where i.user_id = bruker and i.provider = 'email';
  perform set_config('nanomol.epostendring', '', true);
  perform intern.trekk_tilbake_koder(bruker);

  delete from intern.epostbekreftelser b where b.bruker_id = bruker;
  if logg_ut then
    delete from auth.sessions s where s.user_id = bruker;
  end if;

  insert into public.tilgangslogg (aktor, handling, bruker_id, grunn, foer, etter)
  values (
    intern.tilgangsaktor(),
    'epost.update',
    bruker,
    intern.tilgangsgrunn(),
    jsonb_build_object('epost', gammel),
    jsonb_build_object('epost', ny)
  );
end;
$function$;

CREATE OR REPLACE FUNCTION intern.skriv_infoside(p_objekt uuid, p_tilstand objekttilstand, p_innhold jsonb)
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
  nytt_navn text;
  ny_slug text;
  paneler jsonb;
  panelet text;
  teller integer := 0;
begin
  p_innhold := intern.med_standard(p_innhold, 'panelreferanser', '{}');
  if jsonb_typeof(p_innhold) = 'object' and not p_innhold ? 'slug' and jsonb_typeof(p_innhold -> 'navn') = 'string' then
    p_innhold := p_innhold || jsonb_build_object(
      'slug',
      coalesce(
        (
          select s.slug from public.infosider s
          where s.objekt_id = p_objekt
          order by s.tilstand = 'utkast' desc
          limit 1
        ),
        intern.stoffslug(p_innhold ->> 'navn')
      )
    );
  end if;
  perform intern.krev_felt(p_innhold, array['navn', 'slug', 'panelreferanser']);
  nytt_navn := intern.tekst(p_innhold, 'navn');
  ny_slug := intern.tekst(p_innhold, 'slug');
  paneler := intern.objekt(p_innhold, 'panelreferanser');

  -- Et tomt navn avvises av tabellen, som før; da er det ikke nøkkelen som er feil.
  if btrim(nytt_navn) <> '' and ny_slug = '' then
    raise exception 'Navnet % må ha minst én bokstav eller ett tall.', nytt_navn
      using errcode = '22023';
  end if;
  if ny_slug <> '' and (char_length(ny_slug) > 200 or ny_slug !~ '^[a-z0-9]+(-[a-z0-9]+)*$') then
    raise exception 'Adressen «%» kan bare ha små bokstaver a–z, tall og enkle bindestreker.', ny_slug
      using errcode = '22023';
  end if;

  if exists (
    select 1 from public.infosider s
    where s.tilstand = p_tilstand and lower(s.navn) = lower(nytt_navn) and s.objekt_id <> p_objekt
  ) then
    raise exception 'Det finnes alt en informasjonsside som heter %.', nytt_navn
      using errcode = '22023';
  end if;

  if exists (
    select 1 from public.infosider s
    where s.slug = ny_slug and s.objekt_id <> p_objekt
  ) then
    raise exception 'Det finnes alt en stoffside med adressen %.', ny_slug
      using errcode = '22023';
  end if;

  insert into public.infosider (objekt_id, tilstand, navn, slug)
  values (p_objekt, p_tilstand, nytt_navn, ny_slug)
  on conflict on constraint infosider_pkey do update set navn = excluded.navn, slug = excluded.slug;

  perform intern.egne_koblinger(p_objekt, p_tilstand);

  for panelet in select p from jsonb_object_keys(paneler) p order by p loop
    if char_length(panelet) > 60 or panelet !~ '^[a-z][a-z0-9_]*$' then
      raise exception 'Panelet % har ikke en gyldig nøkkel.', panelet using errcode = '22023';
    end if;

    insert into public.referansekoblinger (objekt_id, tilstand, nr, niva, panel, referanse_id)
    select p_objekt, p_tilstand, teller + r.nr, 'panel', panelet, r.id
    from unnest(intern.id_liste(paneler, panelet)) with ordinality as r(id, nr);
    teller := teller + jsonb_array_length(paneler -> panelet);
  end loop;
end;
$function$;

CREATE OR REPLACE FUNCTION intern.skriv_innholdselement(p_objekt uuid, p_tilstand objekttilstand, p_innhold jsonb)
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
  kortreferanser uuid[];
  dataene jsonb;
begin
  p_innhold := intern.med_standard(p_innhold, 'referanser', '[]');
  perform intern.krev_felt(
    p_innhold, array['infoside', 'panel', 'posisjon', 'elementtype', 'data', 'referanser']
  );
  kortreferanser := intern.id_liste(p_innhold, 'referanser');
  dataene := intern.objekt(p_innhold, 'data');

  insert into public.innholdselementer (
    objekt_id, tilstand, infoside_id, panel, posisjon, elementtype, data
  )
  values (
    p_objekt,
    p_tilstand,
    intern.id(p_innhold, 'infoside'),
    intern.tekst(p_innhold, 'panel'),
    intern.heltall(p_innhold, 'posisjon'),
    intern.tekst(p_innhold, 'elementtype'),
    dataene
  )
  on conflict on constraint innholdselementer_pkey do update set
    infoside_id = excluded.infoside_id,
    panel = excluded.panel,
    posisjon = excluded.posisjon,
    elementtype = excluded.elementtype,
    data = excluded.data;

  perform intern.egne_koblinger(p_objekt, p_tilstand);

  insert into public.referansekoblinger (objekt_id, tilstand, nr, niva, referanse_id)
  select p_objekt, p_tilstand, r.nr, 'element', r.id
  from unnest(kortreferanser) with ordinality as r(id, nr);

  insert into public.referansekoblinger (objekt_id, tilstand, nr, niva, referanse_id)
  select p_objekt, p_tilstand, cardinality(kortreferanser) + s.nr, 'inline', s.referanse_id
  from intern.siteringer(dataene) s;
end;
$function$;

CREATE OR REPLACE FUNCTION intern.skriv_intervallregelsett(p_objekt uuid, p_tilstand objekttilstand, p_innhold jsonb)
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
  eldre_kommentarer jsonb;
  eldre jsonb;
  eldre_ider uuid[] := array[]::uuid[];
  kode text;
  ny_enhet text;
  nye_desimaler integer;
  steg numeric;
  grenser numeric[];
  intervaller jsonb;
  intervall jsonb;
  antall integer;
  nr integer;
  niva public.konsentrasjonsniva;
  forrige_niva public.konsentrasjonsniva;
  handling public.regelhandling;
  ring_fra integer;
  ring_grense numeric;
  cutoff jsonb;
  innledning uuid;
  hovedkommentar uuid;
  brukte uuid[] := array[]::uuid[];
  kommentar uuid;
begin
  if jsonb_typeof(p_innhold) = 'object' and p_innhold ? 'kommentarer' then
    eldre_kommentarer := p_innhold -> 'kommentarer';
    p_innhold := p_innhold - 'kommentarer';
  end if;

  perform intern.krev_felt(
    p_innhold,
    array['analyttkode', 'enhet', 'desimaler', 'skillepunkter', 'intervaller', 'ringegrense', 'cutoff']
  );

  kode := intern.tekst(p_innhold, 'analyttkode');
  if char_length(kode) > 32 or kode !~ '^[A-Z0-9]+([._-][A-Z0-9]+)*$' then
    raise exception 'Analyttkoden «%» er ikke gyldig.', kode using errcode = '22023';
  end if;
  if exists (
    select 1 from public.intervallregelsett s
    where s.tilstand = p_tilstand and s.analyttkode = kode and s.objekt_id <> p_objekt
      and s.fagmiljo_id = intern.fortolkningsfagmiljo(p_objekt)
  ) then
    raise exception 'Analyttkoden % har alt et regelsett.', kode using errcode = '22023';
  end if;

  ny_enhet := intern.tekst(p_innhold, 'enhet');
  if ny_enhet = '' then
    raise exception 'Enheten mangler.' using errcode = '22023';
  end if;
  if not exists (select 1 from public.maleenheter m where m.enhet = ny_enhet) then
    raise exception 'Enheten «%» er ikke gyldig.', ny_enhet using errcode = '22023';
  end if;

  nye_desimaler := intern.heltall(p_innhold, 'desimaler');
  if nye_desimaler not between 0 and 6 then
    raise exception 'Antall desimaler må være mellom 0 og 6.' using errcode = '22023';
  end if;
  steg := power(10::numeric, -nye_desimaler);

  -- Grensene: positive, i hele steg, og strengt stigende.
  grenser := intern.tall_liste(p_innhold, 'skillepunkter');
  for nr in 1 .. coalesce(cardinality(grenser), 0) loop
    if grenser[nr] <= 0 then
      raise exception 'Grensene må være større enn null.' using errcode = '22023';
    end if;
    if grenser[nr] % steg <> 0 then
      raise exception 'Grensen % har flere desimaler enn regelsettet (%).',
        intern.vis_tall(grenser[nr]), nye_desimaler using errcode = '22023';
    end if;
    if nr > 1 and grenser[nr] <= grenser[nr - 1] then
      raise exception 'Grensene må stige: % kommer etter %.',
        intern.vis_tall(grenser[nr]), intern.vis_tall(grenser[nr - 1]) using errcode = '22023';
    end if;
  end loop;

  -- Intervallene: ett mer enn grensene, hvert med nivå, kommentar og
  -- eventuell handling.
  if jsonb_typeof(p_innhold -> 'intervaller') is distinct from 'array' then
    raise exception 'Feltet intervaller må være en liste.' using errcode = '22023';
  end if;
  intervaller := p_innhold -> 'intervaller';
  antall := jsonb_array_length(intervaller);
  if antall = 0 then
    raise exception 'Regelsettet må ha minst ett intervall.' using errcode = '22023';
  end if;
  if antall > 20 then
    raise exception 'Et regelsett kan ha høyst 20 intervaller.' using errcode = '22023';
  end if;
  if antall <> coalesce(cardinality(grenser), 0) + 1 then
    raise exception 'Det må være nøyaktig ett intervall mer enn det er grenser.' using errcode = '22023';
  end if;

  delete from public.intervallregler r where r.regelsett_id = p_objekt and r.tilstand = p_tilstand;

  -- Selve regelsettet først, så reglene. Cut-off og ringegrensen settes etter
  -- at intervallene er kontrollert.
  insert into public.intervallregelsett (objekt_id, tilstand, analyttkode, enhet, desimaler)
  values (p_objekt, p_tilstand, kode, ny_enhet, nye_desimaler)
  on conflict on constraint intervallregelsett_pkey do update set
    analyttkode = excluded.analyttkode,
    enhet = excluded.enhet,
    desimaler = excluded.desimaler,
    ringegrense = null,
    cutoff_innledning_id = null,
    cutoff_kommentar_id = null;

  for nr in 1 .. antall loop
    intervall := intervaller -> (nr - 1);
    if jsonb_typeof(intervall) is distinct from 'object' then
      raise exception 'Intervall % må være et objekt.', nr using errcode = '22023';
    end if;
    perform intern.krev_felt(intervall, array['niva', 'handling', 'kommentar']);

    if jsonb_typeof(intervall -> 'niva') is distinct from 'string'
      or (intervall ->> 'niva') <> all (enum_range(null::public.konsentrasjonsniva)::text[])
    then
      raise exception 'Intervall % har et ukjent nivå.', nr using errcode = '22023';
    end if;
    niva := (intervall ->> 'niva')::public.konsentrasjonsniva;
    if forrige_niva is not null and niva < forrige_niva then
      raise exception 'Nivåene må følge konsentrasjonen: «%» kan ikke komme etter «%».', niva, forrige_niva
        using errcode = '22023';
    end if;
    forrige_niva := niva;

    handling := null;
    if jsonb_typeof(intervall -> 'handling') <> 'null' then
      if jsonb_typeof(intervall -> 'handling') <> 'string'
        or (intervall ->> 'handling') <> all (enum_range(null::public.regelhandling)::text[])
      then
        raise exception 'Intervall % har en ukjent handling.', nr using errcode = '22023';
      end if;
      handling := (intervall ->> 'handling')::public.regelhandling;
    end if;

    if jsonb_typeof(intervall -> 'kommentar') is distinct from 'string' then
      raise exception 'Intervall % mangler kommentar.', nr using errcode = '22023';
    end if;
    kommentar := intern.id(intervall, 'kommentar');
    if kommentar <> all (brukte) then
      brukte := brukte || kommentar;
    end if;

    -- Ringegrensen gjelder alt over seg: fra det første intervallet med
    -- handlingen skal også alle over ha den.
    if handling = 'ring_rekvirent' then
      if nr = 1 then
        raise exception 'Det nederste intervallet kan ikke ha «ring rekvirent».' using errcode = '22023';
      end if;
      ring_fra := coalesce(ring_fra, nr);
    elsif ring_fra is not null then
      raise exception 'Alle intervallene over ringegrensen må ha «ring rekvirent».' using errcode = '22023';
    end if;

    -- Koblingen kontrolleres av intervallregler_kommentar: den må peke på en
    -- kommentar, og det publiserte på en publisert kommentar.
    insert into public.intervallregler (
      regelsett_id, tilstand, posisjon, fra, til, niva, handling, kommentar_id
    )
    values (
      p_objekt,
      p_tilstand,
      nr,
      case when nr = 1 then null else grenser[nr - 1] end,
      case when nr = antall then null else grenser[nr] end,
      niva,
      handling,
      kommentar
    );
  end loop;

  -- Ringegrensen som vises, må stemme med intervallene: den er grensen der
  -- ringingen begynner, eller tallet rett under når regelen er «over
  -- ringegrensen».
  if jsonb_typeof(p_innhold -> 'ringegrense') = 'null' then
    ring_grense := null;
  else
    ring_grense := intern.tall(p_innhold, 'ringegrense');
  end if;
  if ring_fra is null and ring_grense is not null then
    raise exception 'Ringegrensen er oppgitt, men ingen intervaller har «ring rekvirent».' using errcode = '22023';
  end if;
  if ring_fra is not null then
    if ring_grense is null then
      raise exception 'Ringegrensen mangler.' using errcode = '22023';
    end if;
    if ring_grense % steg <> 0 then
      raise exception 'Ringegrensen har flere desimaler enn regelsettet (%).', nye_desimaler using errcode = '22023';
    end if;
    if grenser[ring_fra - 1] not in (ring_grense, ring_grense + steg) then
      raise exception 'Ringegrensen % stemmer ikke med intervallet der ringingen begynner (%).',
        intern.vis_tall(ring_grense), intern.vis_tall(grenser[ring_fra - 1]) using errcode = '22023';
    end if;
  end if;

  -- Cut-off: en innledning satt foran en av kommentarene intervallene gir.
  cutoff := p_innhold -> 'cutoff';
  if jsonb_typeof(cutoff) = 'object' then
    perform intern.krev_felt(cutoff, array['innledning', 'kommentar']);
    innledning := intern.id(cutoff, 'innledning');
    hovedkommentar := intern.id(cutoff, 'kommentar');
    if innledning = hovedkommentar then
      raise exception 'Innledningen til cut-off må være en egen kommentar.' using errcode = '22023';
    end if;
    if hovedkommentar <> all (brukte) then
      raise exception 'Cut-off må bygge på en av kommentarene intervallene bruker.' using errcode = '22023';
    end if;
    if innledning <> all (brukte) then
      brukte := brukte || innledning;
    end if;
  elsif jsonb_typeof(cutoff) is distinct from 'null' then
    raise exception 'Feltet cutoff må være et objekt eller null.' using errcode = '22023';
  end if;

  update public.intervallregelsett s set
    ringegrense = ring_grense,
    cutoff_innledning_id = innledning,
    cutoff_kommentar_id = hovedkommentar
  where s.objekt_id = p_objekt and s.tilstand = p_tilstand;

  perform intern.krev_kommentarer_uten_plassholdere(brukte);
  perform intern.krev_sammenhengende_intervaller(p_objekt, p_tilstand);

  -- En eldre revisjon: listen må være nøyaktig kommentarene reglene bruker.
  if eldre_kommentarer is not null then
    if jsonb_typeof(eldre_kommentarer) is distinct from 'array' then
      raise exception 'Kommentarene må være en liste.' using errcode = '22023';
    end if;
    for eldre in select e.v from jsonb_array_elements(eldre_kommentarer) e(v) loop
      if jsonb_typeof(eldre) is distinct from 'object' then
        raise exception 'En kommentar må være et objekt.' using errcode = '22023';
      end if;
      perform intern.krev_felt(eldre, array['id', 'tekst']);
      perform intern.tekst(eldre, 'tekst');
      eldre_ider := eldre_ider || intern.id(eldre, 'id');
    end loop;
    if cardinality(eldre_ider) <> (select count(distinct e) from unnest(eldre_ider) e)
      or not (eldre_ider @> brukte and brukte @> eldre_ider)
    then
      raise exception 'Kommentarene i revisjonen stemmer ikke med dem reglene bruker.' using errcode = '22023';
    end if;
  end if;
end;
$function$;

CREATE OR REPLACE FUNCTION intern.skriv_kommentar(p_objekt uuid, p_tilstand objekttilstand, p_innhold jsonb)
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
  navn text;
  tekst text;
  oppgitt jsonb;
  plassholdere text[];
  brukte text[];
  tidligere text[];
  avvik text;
begin
  perform intern.krev_felt(p_innhold, array['navn', 'tekst', 'plassholdere']);

  navn := intern.tekst(p_innhold, 'navn');
  if navn = '' then
    raise exception 'Kommentaren mangler navn.' using errcode = '22023';
  end if;
  if char_length(navn) > 200 then
    raise exception 'Navnet på kommentaren kan ha høyst 200 tegn.' using errcode = '22023';
  end if;

  -- Teksten lagres slik den står: den limes inn som den er.
  if jsonb_typeof(p_innhold -> 'tekst') is distinct from 'string' then
    raise exception 'Feltet tekst må være tekst.' using errcode = '22023';
  end if;
  tekst := p_innhold ->> 'tekst';
  if btrim(tekst) = '' then
    raise exception 'Kommentaren mangler tekst.' using errcode = '22023';
  end if;
  if tekst <> btrim(tekst) then
    raise exception 'Kommentarteksten begynner eller slutter med mellomrom.' using errcode = '22023';
  end if;
  if tekst ~ '[\r\n]' then
    raise exception 'Kommentarteksten må stå på én linje.' using errcode = '22023';
  end if;
  if char_length(tekst) > 4000 then
    raise exception 'Kommentarteksten kan ha høyst 4000 tegn.' using errcode = '22023';
  end if;

  oppgitt := p_innhold -> 'plassholdere';
  if jsonb_typeof(oppgitt) is distinct from 'array'
    or exists (select 1 from jsonb_array_elements(oppgitt) e where jsonb_typeof(e) <> 'string')
  then
    raise exception 'Feltet plassholdere må være en liste med tekst.' using errcode = '22023';
  end if;
  plassholdere := array(select jsonb_array_elements_text(oppgitt));
  if exists (select 1 from unnest(plassholdere) p where p !~ '^\{[^{}\s]([^{}]*[^{}\s])?\}$') then
    raise exception 'En plassholder skrives som et navn i krøllparenteser, for eksempel {nivå}.'
      using errcode = '22023';
  end if;
  if cardinality(plassholdere) <> (select count(distinct p) from unnest(plassholdere) p) then
    raise exception 'Samme plassholder er oppgitt flere ganger.' using errcode = '22023';
  end if;
  plassholdere := array(select p from unnest(plassholdere) p order by p collate "C");

  brukte := intern.plassholdere_i(tekst);
  select string_agg(p, ', ' order by p collate "C") into avvik
  from unnest(brukte) p where p <> all (plassholdere);
  if avvik is not null then
    raise exception 'Kommentarteksten har plassholdere som ikke er oppgitt: %.', avvik using errcode = '22023';
  end if;
  select string_agg(p, ', ' order by p collate "C") into avvik
  from unnest(plassholdere) p where p <> all (brukte);
  if avvik is not null then
    raise exception 'Kommentarteksten mangler plassholderne den oppgir: %.', avvik using errcode = '22023';
  end if;
  if regexp_replace(tekst, '\{[^{}]*\}', '', 'g') ~ '[{}]' then
    raise exception 'Kommentarteksten har en krøllparentes som ikke hører til en plassholder.'
      using errcode = '22023';
  end if;

  -- Plassholderne er de samme i alle revisjoner. Utkastet finnes alltid når
  -- kommentaren først er opprettet, så det holder å se på radene.
  select k.plassholdere into tidligere
  from public.kommentarer k
  where k.objekt_id = p_objekt
  limit 1;
  if found and tidligere is distinct from plassholdere then
    raise exception 'Plassholderne i en kommentar kan ikke endres. Lag en ny kommentar i stedet.'
      using errcode = '22023';
  end if;

  insert into public.kommentarer (objekt_id, tilstand, navn, tekst, plassholdere)
  values (p_objekt, p_tilstand, navn, tekst, plassholdere)
  on conflict on constraint kommentarer_pkey do update set
    navn = excluded.navn,
    tekst = excluded.tekst,
    plassholdere = excluded.plassholdere;
end;
$function$;

CREATE OR REPLACE FUNCTION intern.skriv_laboratorieanalytt(p_objekt uuid, p_tilstand objekttilstand, p_innhold jsonb)
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
  ny_kode text;
  komponenter uuid[];
begin
  perform intern.krev_felt(p_innhold, array['kode', 'hovedside', 'komponenter']);
  ny_kode := intern.tekst(p_innhold, 'kode');
  komponenter := intern.id_liste(p_innhold, 'komponenter');

  if cardinality(komponenter) = 0 then
    raise exception 'En laboratorieanalytt må omfatte minst én komponent.' using errcode = '22023';
  end if;

  if exists (
    select 1 from public.laboratorieanalytter a
    where a.tilstand = p_tilstand and a.kode = ny_kode and a.objekt_id <> p_objekt
      and a.fagmiljo_id = intern.fortolkningsfagmiljo(p_objekt)
  ) then
    raise exception 'Analyttkoden % er alt i bruk.', ny_kode using errcode = '22023';
  end if;

  insert into public.laboratorieanalytter (objekt_id, tilstand, kode, hovedside_id)
  values (p_objekt, p_tilstand, ny_kode, intern.id(p_innhold, 'hovedside'))
  on conflict on constraint laboratorieanalytter_pkey
  do update set kode = excluded.kode, hovedside_id = excluded.hovedside_id;

  delete from public.analyttkomponenter k
  where k.analytt_id = p_objekt and k.tilstand = p_tilstand;

  insert into public.analyttkomponenter (analytt_id, tilstand, posisjon, infoside_id)
  select p_objekt, p_tilstand, k.nr, k.infoside
  from unnest(komponenter) with ordinality as k(infoside, nr);
end;
$function$;

CREATE OR REPLACE FUNCTION intern.skriv_referanse(p_objekt uuid, p_tilstand objekttilstand, p_innhold jsonb)
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
  arkiveres boolean;
  i_bruk integer;
begin
  p_innhold := intern.med_standard(p_innhold, 'arkivert', 'false');
  perform intern.krev_felt(p_innhold, array['tittel', 'forfattere', 'aar', 'lenke', 'arkivert']);
  arkiveres := intern.sannhetsverdi(p_innhold, 'arkivert');

  if intern.tekst(p_innhold, 'tittel') = ''
    and intern.tekst(p_innhold, 'forfattere') = ''
    and intern.tekst(p_innhold, 'lenke') = ''
  then
    raise exception 'En referanse må ha minst en tittel, en forfatter eller en lenke.'
      using errcode = '22023';
  end if;
  if intern.tekst(p_innhold, 'lenke') !~* '^(https?://[^[:space:]]+)?$' then
    raise exception 'Lenken må være en nettadresse som begynner med http:// eller https://.'
      using errcode = '22023';
  end if;

  insert into public.referanser (objekt_id, tilstand, tittel, forfattere, aar, lenke, arkivert)
  values (
    p_objekt,
    p_tilstand,
    intern.tekst(p_innhold, 'tittel'),
    intern.tekst(p_innhold, 'forfattere'),
    intern.tekst(p_innhold, 'aar'),
    intern.tekst(p_innhold, 'lenke'),
    arkiveres
  )
  on conflict on constraint referanser_pkey do update set
    tittel = excluded.tittel,
    forfattere = excluded.forfattere,
    aar = excluded.aar,
    lenke = excluded.lenke,
    arkivert = excluded.arkivert;

  -- Kontrollen kommer etter skrivingen, som låser raden: en samtidig
  -- sitering venter på låsen (se krev_gyldig_kobling) og ser deretter at
  -- referansen er arkivert, eller er alt skrevet og telles med her.
  if arkiveres then
    select count(*) into i_bruk
    from public.gjeldende_referansekoblinger k
    where k.referanse_id = p_objekt and k.tilstand = p_tilstand;
    if i_bruk > 0 then
      raise exception '%', case p_tilstand
        when 'utkast' then
          'Referansen er i bruk og kan ikke arkiveres. Fjern den fra innholdet først.'
        else
          'Referansen er fortsatt i bruk i det publiserte innholdet. Publiser innholdet der den er fjernet, først.'
        end
        using errcode = '22023';
    end if;
  end if;
end;
$function$;

CREATE OR REPLACE FUNCTION intern.skriv_scenarioregelsett(p_objekt uuid, p_tilstand objekttilstand, p_innhold jsonb)
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
  feil text;
  ny_modul text;
  opptatt text;
begin
  perform intern.krev_scenarioform(p_innhold);

  select string_agg(m, E'\n') into feil from intern.scenariofeil(p_innhold) m;
  if feil is not null then
    raise exception '%', feil using errcode = '22023';
  end if;

  ny_modul := p_innhold ->> 'modul';
  if exists (
    select 1 from public.scenarioregelsett r
    where r.tilstand = p_tilstand and r.modul = ny_modul and r.objekt_id <> p_objekt
      and r.fagmiljo_id = intern.fortolkningsfagmiljo(p_objekt)
  ) then
    raise exception 'Det finnes alt et regelsett for modulen %.', ny_modul using errcode = '22023';
  end if;
  select string_agg(a.kode, ', ' order by a.kode) into opptatt
  from public.scenarioanalytter a
  where a.tilstand = p_tilstand and a.objekt_id <> p_objekt
    and a.fagmiljo_id = intern.fortolkningsfagmiljo(p_objekt)
    and a.kode in (select jsonb_array_elements_text(p_innhold -> 'analytter'));
  if opptatt is not null then
    raise exception 'Analyttkodene % fortolkes alt av et annet regelsett.', opptatt using errcode = '22023';
  end if;

  insert into public.scenarioregelsett (objekt_id, tilstand, modul, verdihjelp)
  values (p_objekt, p_tilstand, ny_modul, p_innhold ->> 'verdihjelp')
  on conflict on constraint scenarioregelsett_pkey
  do update set modul = excluded.modul, verdihjelp = excluded.verdihjelp;

  -- Delene skrives på nytt. Det som hører til analyttene, forholdene og
  -- scenariene, forsvinner med dem.
  delete from public.scenarier s where s.objekt_id = p_objekt and s.tilstand = p_tilstand;
  delete from public.scenarioforhold f where f.objekt_id = p_objekt and f.tilstand = p_tilstand;
  delete from public.scenarioparametere p where p.objekt_id = p_objekt and p.tilstand = p_tilstand;
  delete from public.scenarioanalytter a where a.objekt_id = p_objekt and a.tilstand = p_tilstand;

  insert into public.scenarioanalytter (objekt_id, tilstand, kode, posisjon)
  select p_objekt, p_tilstand, a, nr
  from jsonb_array_elements_text(p_innhold -> 'analytter') with ordinality as x(a, nr);

  insert into public.scenarioforhold (objekt_id, tilstand, nokkel, posisjon, nullmelding)
  select p_objekt, p_tilstand, f ->> 'nokkel', nr, f ->> 'nullmelding'
  from jsonb_array_elements(p_innhold -> 'forhold') with ordinality as x(f, nr);

  insert into public.scenarioforholdsledd (objekt_id, tilstand, forhold, kode, del, posisjon)
  select p_objekt, p_tilstand, f ->> 'nokkel', k, d.del, knr
  from jsonb_array_elements(p_innhold -> 'forhold') f,
    (values ('teller'), ('nevner')) as d(del),
    jsonb_array_elements_text(f -> d.del) with ordinality as y(k, knr);

  insert into public.scenarioparametere (objekt_id, tilstand, nokkel, posisjon, navn, verdi)
  select p_objekt, p_tilstand, p ->> 'nokkel', nr, p ->> 'navn', (p ->> 'verdi')::numeric
  from jsonb_array_elements(p_innhold -> 'parametere') with ordinality as x(p, nr);

  insert into public.scenarier (objekt_id, tilstand, nokkel, posisjon, utfall, melding)
  select p_objekt, p_tilstand, s ->> 'nokkel', nr, s -> 'utfall' ->> 'type', s -> 'utfall' ->> 'melding'
  from jsonb_array_elements(p_innhold -> 'scenarier') with ordinality as x(s, nr);

  insert into public.scenariopavist (objekt_id, tilstand, scenario, kode)
  select p_objekt, p_tilstand, s ->> 'nokkel', k
  from jsonb_array_elements(p_innhold -> 'scenarier') s, jsonb_array_elements_text(s -> 'pavist') k;

  insert into public.scenariovilkar (objekt_id, tilstand, scenario, posisjon, forhold, operator, parameter)
  select p_objekt, p_tilstand, s ->> 'nokkel', nr, v ->> 'forhold', v ->> 'operator', v ->> 'parameter'
  from jsonb_array_elements(p_innhold -> 'scenarier') s,
    jsonb_array_elements(s -> 'vilkar') with ordinality as x(v, nr);

  insert into public.scenarioplasseringer (objekt_id, tilstand, scenario, posisjon, rolle, merke, kommentar_id)
  select p_objekt, p_tilstand, s ->> 'nokkel', nr, pl ->> 'rolle', pl ->> 'merke', (pl ->> 'kommentar')::uuid
  from jsonb_array_elements(p_innhold -> 'scenarier') s,
    jsonb_array_elements(coalesce(s -> 'utfall' -> 'plasseringer', '[]')) with ordinality as x(pl, nr);

  insert into public.scenarioplasseringskoder (objekt_id, tilstand, scenario, plassering, posisjon, kode)
  select p_objekt, p_tilstand, s ->> 'nokkel', pnr, knr, k
  from jsonb_array_elements(p_innhold -> 'scenarier') s,
    jsonb_array_elements(coalesce(s -> 'utfall' -> 'plasseringer', '[]')) with ordinality as x(pl, pnr),
    jsonb_array_elements_text(pl -> 'koder') with ordinality as y(k, knr);

  insert into public.scenariotekster (objekt_id, tilstand, scenario, art, posisjon, tekst)
  select p_objekt, p_tilstand, s ->> 'nokkel', d.art, nr, t
  from jsonb_array_elements(p_innhold -> 'scenarier') s,
    (values ('notis', 'notiser'), ('veiledning', 'veiledning')) as d(art, felt),
    jsonb_array_elements_text(coalesce(s -> 'utfall' -> d.felt, '[]')) with ordinality as x(t, nr);
end;
$function$;

CREATE OR REPLACE FUNCTION intern.skriv_thc_regelsett(p_objekt uuid, p_tilstand objekttilstand, p_innhold jsonb)
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
begin
  perform intern.krev_thc_laste_deler(p_objekt, p_innhold);
  perform intern.skriv_thc_regelsett_innhold(p_objekt, p_tilstand, p_innhold);
end;
$function$;

CREATE OR REPLACE FUNCTION intern.skriv_thc_regelsett_innhold(p_objekt uuid, p_tilstand objekttilstand, p_innhold jsonb)
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
  maleusikkerhet jsonb;
  kurver jsonb;
  kurve jsonb;
  rolle public.thc_kurverolle;
  element jsonb;
  nr integer;
  forrige_verdi double precision;
  verdi double precision;
  z double precision;
  standard double precision;
  varsel integer;
  monster text;
  monstre jsonb;
  vanskelig public.thc_kurverolle;
  nytt public.thc_kurverolle;
  bolker jsonb;
  nokkel text;
  kommentar uuid;
  plassholdere text[];
  avvik text;
  faktor double precision;
  kort_tid integer;
  sporsmal jsonb;
  sporsmalsliste text[];
  roller constant public.thc_kurverolle[] := enum_range(null::public.thc_kurverolle);
  hvor text;
begin
  -- Utgaver fra før de nåværende tekstene gjenopprettes med kommentarene
  -- regelsettet bruker nå (intern.thc_innhold_fra_eldre_utgave).
  p_innhold := intern.thc_innhold_fra_eldre_utgave(p_objekt, p_innhold);

  perform intern.krev_felt(p_innhold, array[
    'konverteringsfaktor', 'kurver', 'maleusikkerhet', 'sikkerhetsmarginer', 'standard_sikkerhetsmargin',
    'konsentrasjonsnivaer', 'bruksmonstre', 'varsel_dager_mellom', 'kort_tid_dager', 'med_sporsmalsetning',
    'tekstbolker'
  ]);

  faktor := intern.flyttall(p_innhold, 'konverteringsfaktor');
  if not faktor > 0 then
    raise exception 'Konverteringsfaktoren må være et tall større enn 0.' using errcode = '22023';
  end if;

  maleusikkerhet := intern.objekt(p_innhold, 'maleusikkerhet');
  perform intern.krev_felt(maleusikkerhet, array['cv_thc', 'cv_kreatinin', 'faktor_under_cutoff']);
  if not (intern.flyttall(maleusikkerhet, 'cv_thc') > 0 and intern.flyttall(maleusikkerhet, 'cv_thc') < 1) then
    raise exception 'CV for THC-syre må ligge mellom 0 og 1.' using errcode = '22023';
  end if;
  if not (intern.flyttall(maleusikkerhet, 'cv_kreatinin') > 0 and intern.flyttall(maleusikkerhet, 'cv_kreatinin') < 1) then
    raise exception 'CV for kreatinin må ligge mellom 0 og 1.' using errcode = '22023';
  end if;
  if not intern.flyttall(maleusikkerhet, 'faktor_under_cutoff') >= 1 then
    raise exception 'Faktoren for måleusikkerhet under cut-off må være minst 1.' using errcode = '22023';
  end if;

  -- Det finnes bare ett THC-syreregelsett i hvert fagmiljø (P4b).
  if exists (
    select 1 from public.thc_regelsett r
    where r.tilstand = p_tilstand and r.objekt_id <> p_objekt
      and r.fagmiljo_id = intern.fortolkningsfagmiljo(p_objekt)
  ) then
    raise exception 'Det finnes alt et THC-syreregelsett. Endre det i stedet for å lage et nytt.'
      using errcode = '22023';
  end if;

  standard := intern.flyttall(p_innhold, 'standard_sikkerhetsmargin');
  varsel := intern.heltall(p_innhold, 'varsel_dager_mellom');
  if varsel < 1 then
    raise exception 'Varselet om tid mellom prøvene må være et helt antall døgn, minst 1.' using errcode = '22023';
  end if;
  if jsonb_typeof(p_innhold -> 'kort_tid_dager') is distinct from 'number'
    or (p_innhold ->> 'kort_tid_dager')::numeric <> trunc((p_innhold ->> 'kort_tid_dager')::numeric)
    or (p_innhold ->> 'kort_tid_dager')::numeric < 1
  then
    raise exception 'Grensen for kort tid mellom prøvene må være et helt antall døgn, minst 1.' using errcode = '22023';
  end if;
  kort_tid := intern.heltall(p_innhold, 'kort_tid_dager');

  -- Kommentarene som avsluttes med spørsmålsetningen: kommentarer, hver én
  -- gang, i fast rekkefølge, som validerThcRegelsett i thcRegelsett.ts.
  sporsmal := intern.liste(p_innhold, 'med_sporsmalsetning');
  if exists (select 1 from jsonb_array_elements(sporsmal) e where jsonb_typeof(e) is distinct from 'string') then
    raise exception 'Det må oppgis hvilke kommentarer som avsluttes med spørsmålsetningen.' using errcode = '22023';
  end if;
  sporsmalsliste := array(select e from jsonb_array_elements_text(sporsmal) with ordinality as x(e, n) order by n);
  select string_agg(k, ', ' order by n) into avvik
  from unnest(sporsmalsliste) with ordinality as x(k, n)
  where k <> all (intern.thc_kommentarnokler());
  if avvik is not null then
    raise exception 'Spørsmålsetningen er satt for en ukjent kommentar: %.', avvik using errcode = '22023';
  end if;
  if sporsmalsliste is distinct from array(
    select k from unnest(intern.thc_kommentarnokler()) with ordinality as x(k, n)
    where k = any (sporsmalsliste) order by n
  ) then
    raise exception 'Spørsmålsetningen må være satt én gang per kommentar, i fast rekkefølge.' using errcode = '22023';
  end if;

  insert into public.thc_regelsett (
    objekt_id, tilstand, konverteringsfaktor, cv_thc, cv_kreatinin, faktor_under_cutoff,
    standard_sikkerhetsmargin, varsel_dager_mellom, kort_tid_dager, med_sporsmalsetning
  )
  values (
    p_objekt, p_tilstand, faktor,
    intern.flyttall(maleusikkerhet, 'cv_thc'),
    intern.flyttall(maleusikkerhet, 'cv_kreatinin'),
    intern.flyttall(maleusikkerhet, 'faktor_under_cutoff'),
    standard, varsel, kort_tid, sporsmalsliste
  )
  on conflict on constraint thc_regelsett_pkey do update set
    konverteringsfaktor = excluded.konverteringsfaktor,
    cv_thc = excluded.cv_thc,
    cv_kreatinin = excluded.cv_kreatinin,
    faktor_under_cutoff = excluded.faktor_under_cutoff,
    standard_sikkerhetsmargin = excluded.standard_sikkerhetsmargin,
    varsel_dager_mellom = excluded.varsel_dager_mellom,
    kort_tid_dager = excluded.kort_tid_dager,
    med_sporsmalsetning = excluded.med_sporsmalsetning;

  delete from public.thc_kurver k where k.objekt_id = p_objekt and k.tilstand = p_tilstand;
  delete from public.thc_sikkerhetsmarginer m where m.objekt_id = p_objekt and m.tilstand = p_tilstand;
  delete from public.thc_konsentrasjonsnivaer n where n.objekt_id = p_objekt and n.tilstand = p_tilstand;
  delete from public.thc_bruksmonstre b where b.objekt_id = p_objekt and b.tilstand = p_tilstand;
  delete from public.thc_tekstbolker t where t.objekt_id = p_objekt and t.tilstand = p_tilstand;

  -- Kurvene.
  kurver := intern.objekt(p_innhold, 'kurver');
  perform intern.krev_felt(kurver, array['gronn', 'gul', 'rod']);
  foreach rolle in array enum_range(null::public.thc_kurverolle) loop
    kurve := intern.objekt(kurver, rolle::text);
    perform intern.krev_felt(kurve, array['navn', 'a1', 'k1', 'a2', 'k2']);
    if intern.tekst(kurve, 'navn') = '' then
      raise exception 'Den % kurven mangler navn.', intern.thc_kurvefarge(rolle) using errcode = '22023';
    end if;
    if not (intern.flyttall(kurve, 'a1') > 0 and intern.flyttall(kurve, 'k1') > 0
      and intern.flyttall(kurve, 'a2') > 0 and intern.flyttall(kurve, 'k2') > 0)
    then
      raise exception '%: a1, k1, a2 og k2 må være tall større enn 0.', intern.tekst(kurve, 'navn')
        using errcode = '22023';
    end if;
    insert into public.thc_kurver (objekt_id, tilstand, rolle, navn, a1, k1, a2, k2)
    values (
      p_objekt, p_tilstand, rolle, intern.tekst(kurve, 'navn'),
      intern.flyttall(kurve, 'a1'), intern.flyttall(kurve, 'k1'),
      intern.flyttall(kurve, 'a2'), intern.flyttall(kurve, 'k2')
    );
  end loop;

  -- Grønn skal gi minst like rask utskillelse som gul, og gul som rød, ved
  -- alle konsentrasjoner: da forventer den minst like stor nedgang fra enhver
  -- forrige prøve over ethvert tidsrom. Avgjort for hele domenet, som
  -- sammenlign i src/domain/thcKurver.ts, der beviset står.
  for nr in 1 .. cardinality(roller) - 1 loop
    select intern.thc_rekkefolgebrudd(
      r.a1 * faktor, r.k1, r.a2 * faktor, r.k2,
      t.a1 * faktor, t.k1, t.a2 * faktor, t.k2
    ) into hvor
    from public.thc_kurver r, public.thc_kurver t
    where r.objekt_id = p_objekt and r.tilstand = p_tilstand and r.rolle = roller[nr]
      and t.objekt_id = p_objekt and t.tilstand = p_tilstand and t.rolle = roller[nr + 1];
    if hvor is not null then
      raise exception 'Den % kurven må gi minst like rask utskillelse som den % ved alle konsentrasjoner, men gjør det ikke %.',
        intern.thc_kurvefarge(roller[nr]), intern.thc_kurvefarge(roller[nr + 1]), hvor
        using errcode = '22023';
    end if;
  end loop;

  -- Sikkerhetsmarginene.
  if jsonb_array_length(intern.liste(p_innhold, 'sikkerhetsmarginer')) = 0 then
    raise exception 'Det må finnes minst én sikkerhetsmargin.' using errcode = '22023';
  end if;
  forrige_verdi := null;
  for element in select e from jsonb_array_elements(p_innhold -> 'sikkerhetsmarginer') e loop
    perform intern.krev_felt(element, array['margin', 'z']);
    verdi := intern.flyttall(element, 'margin');
    z := intern.flyttall(element, 'z');
    if not (verdi >= 0.5 and verdi < 1) then
      raise exception 'En sikkerhetsmargin må være minst 50 %% og under 100 %%.' using errcode = '22023';
    end if;
    if forrige_verdi is not null and not verdi > forrige_verdi then
      raise exception 'Sikkerhetsmarginene må stå stigende, uten like.' using errcode = '22023';
    end if;
    if not abs(z - intern.normalkvantil(1 - verdi)) <= 1e-9 then
      raise exception 'z-verdien for % %% stemmer ikke med marginen.', verdi * 100 using errcode = '22023';
    end if;
    insert into public.thc_sikkerhetsmarginer (objekt_id, tilstand, margin, z)
    values (p_objekt, p_tilstand, verdi, z);
    forrige_verdi := verdi;
  end loop;
  if not exists (
    select 1 from public.thc_sikkerhetsmarginer m
    where m.objekt_id = p_objekt and m.tilstand = p_tilstand and m.margin = standard
  ) then
    raise exception 'Standardmarginen må være en av sikkerhetsmarginene.' using errcode = '22023';
  end if;

  -- Konsentrasjonsnivåene.
  if jsonb_array_length(intern.liste(p_innhold, 'konsentrasjonsnivaer')) = 0 then
    raise exception 'Det må finnes minst ett konsentrasjonsnivå.' using errcode = '22023';
  end if;
  forrige_verdi := null;
  for element, nr in
    select e, n from jsonb_array_elements(p_innhold -> 'konsentrasjonsnivaer') with ordinality as x(e, n)
  loop
    perform intern.krev_felt(element, array['navn', 'nedre', 'nylig_inntak']);
    if intern.tekst(element, 'navn') = '' then
      raise exception 'Et konsentrasjonsnivå mangler navn.' using errcode = '22023';
    end if;
    if nr = 1 then
      if jsonb_typeof(element -> 'nedre') <> 'null' then
        raise exception 'Det laveste konsentrasjonsnivået skal ikke ha nedre grense.' using errcode = '22023';
      end if;
      verdi := null;
    else
      if jsonb_typeof(element -> 'nedre') is distinct from 'number' or not (element ->> 'nedre')::double precision > 0 then
        raise exception 'Skillepunktet under «%» må være et tall større enn 0.', intern.tekst(element, 'navn')
          using errcode = '22023';
      end if;
      verdi := (element ->> 'nedre')::double precision;
      if forrige_verdi is not null and not verdi > forrige_verdi then
        raise exception 'Skillepunktene mellom konsentrasjonsnivåene må være stigende.' using errcode = '22023';
      end if;
      forrige_verdi := verdi;
    end if;
    if exists (
      select 1 from public.thc_konsentrasjonsnivaer n
      where n.objekt_id = p_objekt and n.tilstand = p_tilstand and n.navn = intern.tekst(element, 'navn')
    ) then
      raise exception 'To konsentrasjonsnivåer har samme navn.' using errcode = '22023';
    end if;
    insert into public.thc_konsentrasjonsnivaer (objekt_id, tilstand, posisjon, navn, nedre, nylig_inntak)
    values (
      p_objekt, p_tilstand, nr, intern.tekst(element, 'navn'), verdi,
      intern.sannhetsverdi(element, 'nylig_inntak')
    );
  end loop;

  -- Bruksmønstrene.
  monstre := intern.objekt(p_innhold, 'bruksmonstre');
  perform intern.krev_felt(monstre, array['kronisk', 'ikke_kronisk']);
  foreach monster in array array['kronisk', 'ikke_kronisk'] loop
    element := intern.objekt(monstre, monster);
    perform intern.krev_felt(element, array['vanskelig_over', 'nytt_inntak_over']);
    if intern.tekst(element, 'vanskelig_over') <> all (enum_range(null::public.thc_kurverolle)::text[])
      or intern.tekst(element, 'nytt_inntak_over') <> all (enum_range(null::public.thc_kurverolle)::text[])
    then
      raise exception 'Grensene % peker på en ukjent kurve.', replace(replace(monster, 'ikke_kronisk', 'uten kronisk bruk'), 'kronisk', 'ved kronisk bruk')
        using errcode = '22023';
    end if;
    vanskelig := intern.tekst(element, 'vanskelig_over')::public.thc_kurverolle;
    nytt := intern.tekst(element, 'nytt_inntak_over')::public.thc_kurverolle;
    if not vanskelig < nytt then
      raise exception 'Grensene %: nytt inntak må ligge på en tregere kurve enn «kan ikke fastslås».', case monster when 'kronisk' then 'ved kronisk bruk' else 'uten kronisk bruk' end
        using errcode = '22023';
    end if;
    insert into public.thc_bruksmonstre (objekt_id, tilstand, kronisk, vanskelig_over, nytt_inntak_over)
    values (p_objekt, p_tilstand, monster = 'kronisk', vanskelig, nytt);
  end loop;

  -- Kommentaren hver tekst bruker. Plassholderne i en kommentar endres
  -- aldri, så det som godtas her, holder også etter senere tekstendringer.
  bolker := intern.objekt(p_innhold, 'tekstbolker');
  perform intern.krev_felt(bolker, intern.thc_tekstnokler());
  foreach nokkel in array intern.thc_tekstnokler() loop
    kommentar := intern.id(bolker, nokkel);
    select k.plassholdere into plassholdere
    from public.kommentarer k
    where k.objekt_id = kommentar
    limit 1;
    if not found then
      raise exception 'Teksten «%» må peke på en kommentar.', intern.thc_tekstbolktittel(nokkel)
        using errcode = '22023';
    end if;
    select string_agg(p, ', ' order by p collate "C") into avvik
    from unnest(plassholdere) p where p <> all (intern.thc_tekstbolk_kan(nokkel));
    if avvik is not null then
      raise exception 'Teksten «%» har plassholdere den ikke kan bruke: %.', intern.thc_tekstbolktittel(nokkel), avvik
        using errcode = '22023';
    end if;
    select p into avvik
    from unnest(intern.thc_tekstbolk_krever(nokkel)) with ordinality as x(p, n)
    where p <> all (plassholdere)
    order by n
    limit 1;
    if avvik is not null then
      raise exception 'Teksten «%» må inneholde %.', intern.thc_tekstbolktittel(nokkel), avvik
        using errcode = '22023';
    end if;
    insert into public.thc_tekstbolker (objekt_id, tilstand, nokkel, kommentar_id)
    values (p_objekt, p_tilstand, nokkel, kommentar);
  end loop;
end;
$function$;

CREATE OR REPLACE FUNCTION intern.slett_nokkeloekter(bruker uuid, behold uuid)
 RETURNS void
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
  delete from auth.sessions s
  where s.user_id = slett_nokkeloekter.bruker
    and (slett_nokkeloekter.behold is null or s.id <> slett_nokkeloekter.behold)
    and exists (
      select 1 from auth.mfa_amr_claims c
      where c.session_id = s.id and c.authentication_method = 'passkey'
    )
$function$;

CREATE OR REPLACE FUNCTION intern.slett_utgatte_direktemeldinger(samtale uuid)
 RETURNS void
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
  delete from public.direktemeldinger m
  where m.samtale_id = slett_utgatte_direktemeldinger.samtale
    and m.skrevet_kl < now() - intern.direktemelding_lagringstid()
$function$;

CREATE OR REPLACE FUNCTION intern.slett_utgatte_gruppemeldinger(gruppe uuid)
 RETURNS void
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
  delete from public.gruppemeldinger m
  where m.gruppe_id = slett_utgatte_gruppemeldinger.gruppe
    and m.skrevet_kl < now() - intern.gruppechat_lagringstid()
$function$;

CREATE OR REPLACE FUNCTION intern.sokbar_for(bruker uuid, seer uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select bruker is distinct from seer
    and intern.tillater_direktemeldinger(seer)
    and intern.kan_motta_fra(bruker, seer)
    and not intern.har_blokkert(seer, bruker)
$function$;

CREATE OR REPLACE FUNCTION intern.som_prosent(p_andel numeric)
 RETURNS text
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$ select replace(trim_scale(p_andel * 100)::text, '.', ',') $function$;

CREATE OR REPLACE FUNCTION intern.status(p_objekt uuid)
 RETURNS objektstatus
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  select s.* from public.objektstatus s where s.id = p_objekt
$function$;

CREATE OR REPLACE FUNCTION intern.stilling_fjernet()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if exists (select 1 from intern.stillingshistorikk h where h.stilling_id = old.id)
    or exists (select 1 from personal.tidligere_stillinger t where t.stilling_id = old.id) then
    insert into intern.fjernede_stillinger (id, navn, kategori, fjernet_av)
    values (
      old.id,
      old.navn,
      (select k.navn from public.stillingskategorier k where k.id = old.kategori_id),
      (select auth.uid())
    )
    on conflict (id) do update set navn = excluded.navn, kategori = excluded.kategori,
      fjernet_kl = excluded.fjernet_kl, fjernet_av = excluded.fjernet_av;
  end if;
  return null;
end;
$function$;

CREATE OR REPLACE FUNCTION intern.stilling_pa_dag(bruker uuid, dag date)
 RETURNS uuid
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select x.stilling_id from intern.stillingsperioder(array[stilling_pa_dag.bruker], stilling_pa_dag.dag, stilling_pa_dag.dag) x
$function$;

CREATE OR REPLACE FUNCTION intern.stillingsavslag(aktor uuid, mal uuid)
 RETURNS text[]
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  styrer uuid[];
begin
  if aktor is null or not exists (select 1 from public.profiles p where p.id = aktor) then
    return array['42501', 'Kontoen din finnes ikke lenger.'];
  end if;
  if mal is null or not exists (select 1 from public.profiles p where p.id = mal) then
    return array['P0002', 'Ukjent bruker.'];
  end if;

  select array_agg(f) into styrer from personal.stilling_styrer_vakter(mal) f;
  if styrer is not null then
    if aktor = mal then
      return array['42501', 'Stillingen din brukes i planleggingen i fagmiljøet og kan bare endres av en lokal administrator der.'];
    end if;
    if exists (
      select 1 from unnest(styrer) f
      where f not in (select intern.administrerte_fagmiljoer(aktor))
    ) then
      return array['42501', 'Stillingen til denne brukeren brukes i planleggingen og kan bare endres av en lokal administrator i hvert fagmiljø der den brukes.'];
    end if;
    if intern.er_systemarkitekt(mal) and not intern.er_systemarkitekt(aktor) then
      return array['42501', 'Stillingen til en systemarkitekt kan bare endres av en systemarkitekt.'];
    end if;
    return null;
  end if;

  if aktor = mal or intern.er_systemarkitekt(aktor) then
    return null;
  end if;
  if intern.er_systemarkitekt(mal) then
    return array['42501', 'Stillingen til en systemarkitekt kan bare endres av en systemarkitekt.'];
  end if;
  if exists (
    select 1 from public.medlemskap m
    where m.bruker_id = mal and m.status <> 'deaktivert'
      and m.fagmiljo_id in (select intern.administrerte_fagmiljoer(aktor))
  ) then
    return null;
  end if;
  return array['42501', 'Du kan bare endre stillingen til medlemmer i fagmiljøer du administrerer.'];
end;
$function$;

CREATE OR REPLACE FUNCTION intern.stillingsdag()
 RETURNS date
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  select (now() at time zone 'Europe/Oslo')::date
$function$;

CREATE OR REPLACE FUNCTION intern.stillingshistorikk_vakt()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  dag date := intern.stillingsdag();
begin
  if tg_op = 'DELETE' then
    if old.fra is not distinct from dag or not exists (select 1 from public.profiles p where p.id = old.bruker_id) then
      return old;
    end if;
    raise exception 'Stillingshistorikken kan ikke endres bakover i tid.' using errcode = '42501';
  end if;
  -- Slettes kontoen som gjorde en endring, tømmer fremmednøkkelen `endret_av`
  -- (`on delete set null`); det endrer ikke hvilken stilling som gjaldt.
  if tg_op = 'UPDATE' and new.endret_av is null
    and (new.bruker_id, new.fra, new.stilling_id, new.endret_kl) is not distinct from (old.bruker_id, old.fra, old.stilling_id, old.endret_kl)
    and not exists (select 1 from public.profiles p where p.id = old.endret_av) then
    return new;
  end if;
  if tg_op = 'UPDATE' and (
    old.fra is distinct from dag or new.fra is distinct from old.fra or new.bruker_id <> old.bruker_id
  ) then
    raise exception 'Stillingshistorikken kan ikke endres bakover i tid.' using errcode = '42501';
  end if;
  if tg_op = 'INSERT' and new.fra is distinct from dag then
    raise exception 'En ny stilling gjelder fra i dag.' using errcode = '42501';
  end if;
  if new.stilling_id is not null and not exists (select 1 from public.stillinger s where s.id = new.stilling_id) then
    raise exception 'Stillingen finnes ikke lenger. Velg en annen.' using errcode = 'P0002';
  end if;
  return new;
end;
$function$;

CREATE OR REPLACE FUNCTION intern.stillingsnavn(navn text)
 RETURNS text
 LANGUAGE plpgsql
 IMMUTABLE
 SET search_path TO ''
AS $function$
declare
  rent text := btrim(regexp_replace(coalesce(stillingsnavn.navn, ''), '\s+', ' ', 'g'));
begin
  if rent = '' then
    raise exception 'Navnet må fylles ut.' using errcode = '22023';
  end if;
  if char_length(rent) > 60 then
    raise exception 'Navnet kan ha høyst 60 tegn.' using errcode = '22023';
  end if;
  perform intern.krev_uten_personnummer(rent);
  return rent;
end;
$function$;

CREATE OR REPLACE FUNCTION intern.stillingsperioder(brukere uuid[], periode_fra date, periode_til date)
 RETURNS TABLE(bruker_id uuid, fra date, til date, stilling_id uuid, stilling text, fjernet boolean)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
#variable_conflict use_column
begin
  if periode_fra is null or periode_til is null or periode_til < periode_fra then
    raise exception 'Perioden må ha en start og en slutt, i den rekkefølgen.' using errcode = '22023';
  end if;
  return query
  with b as (
    select p.id from public.profiles p where p.id = any (stillingsperioder.brukere)
  ),
  rader as (
    select b.id as bruker, x.fra, x.stilling_id,
      lead(x.fra) over (partition by b.id order by x.fra nulls first) - 1 as til
    from b
    cross join lateral (
      select h.fra, h.stilling_id from intern.stillingshistorikk h where h.bruker_id = b.id
      union all
      -- Før den første endringen var man uten stilling.
      select null::date, null::uuid
      where not exists (select 1 from intern.stillingshistorikk h where h.bruker_id = b.id and h.fra is null)
    ) x
  )
  select r.bruker,
    greatest(coalesce(r.fra, stillingsperioder.periode_fra), stillingsperioder.periode_fra),
    least(coalesce(r.til, stillingsperioder.periode_til), stillingsperioder.periode_til),
    r.stilling_id,
    coalesce(s.navn, f.navn),
    s.id is null and f.id is not null
  from rader r
  left join public.stillinger s on s.id = r.stilling_id
  left join intern.fjernede_stillinger f on f.id = r.stilling_id
  where (r.fra is null or r.fra <= stillingsperioder.periode_til)
    and (r.til is null or r.til >= stillingsperioder.periode_fra)
  order by r.bruker, 2;
end;
$function$;

CREATE OR REPLACE FUNCTION intern.stoffavoritter_folg_nokkel()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  insert into public.stoffavoritter (bruker_id, stoff, lagt_til_kl)
  select f.bruker_id, new.slug, f.lagt_til_kl
  from public.stoffavoritter f
  where f.stoff = old.slug
  on conflict (bruker_id, stoff) do update
    set lagt_til_kl = least(public.stoffavoritter.lagt_til_kl, excluded.lagt_til_kl);

  delete from public.stoffavoritter f where f.stoff = old.slug;
  return null;
end
$function$;

CREATE OR REPLACE FUNCTION intern.stoffdata(p_stoff text)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  select jsonb_build_object(
    'stoff', p_stoff,
    'stoffnavn', coalesce(
      (select s.navn from public.infosider s where s.slug = p_stoff order by s.tilstand = 'publisert' desc limit 1),
      (select d.navn from public.slettede_stoffsider d where d.stoff = p_stoff order by d.slettet_kl desc limit 1),
      p_stoff),
    'publisert', exists (select 1 from public.infosider s where s.slug = p_stoff and s.tilstand = 'publisert'))
$function$;

CREATE OR REPLACE FUNCTION intern.stoffets_side(p_stoff text)
 RETURNS uuid
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  select coalesce(
    (select s.objekt_id from public.infosider s where s.slug = p_stoff order by s.tilstand = 'publisert' desc limit 1),
    (select d.objekt_id from public.slettede_stoffsider d where d.stoff = p_stoff order by d.slettet_kl desc limit 1))
$function$;

CREATE OR REPLACE FUNCTION intern.stoffregister_folg_nokkel()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  insert into public.stoffplasseringer (stoff, kategori_id, plassert_kl)
  select new.slug, p.kategori_id, p.plassert_kl
  from public.stoffplasseringer p
  where p.stoff = old.slug
  on conflict do nothing;
  delete from public.stoffplasseringer p where p.stoff = old.slug;

  update public.stoffstatus s
  set stoff = new.slug
  where s.stoff = old.slug
    and not exists (select 1 from public.stoffstatus t where t.stoff = new.slug);
  delete from public.stoffstatus s where s.stoff = old.slug;
  return null;
end;
$function$;

CREATE OR REPLACE FUNCTION intern.stoffside_har_innhold(side uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select exists (select 1 from public.innholdselementer e where e.infoside_id = side)
    or exists (select 1 from public.referansekoblinger k where k.objekt_id = side)
$function$;

CREATE OR REPLACE FUNCTION intern.stoffslug(navn text)
 RETURNS text
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$
  select btrim(
    regexp_replace(
      translate(
        replace(replace(replace(replace(lower(navn), 'æ', 'ae'), 'ø', 'o'), 'å', 'a'), 'ß', 'ss'),
        'áàâäãéèêëíìîïóòôöõúùûüýñç',
        'aaaaaeeeeiiiiooooouuuuync'
      ),
      '[^a-z0-9]+', '-', 'g'
    ),
    '-'
  )
$function$;

CREATE OR REPLACE FUNCTION intern.synkroniser_kontosperre(bruker uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  sperre intern.kontosperrer;
begin
  if bruker is null or not exists (select 1 from public.profiles p where p.id = bruker) then
    return false;
  end if;
  -- Loggen skal alltid si hvorfor. Uten en grunn fra den som endret
  -- medlemskapet, er det regelen selv.
  if intern.tilgangsgrunn() is null then
    perform set_config('ousfar.tilgangsgrunn', 'Sperren i Auth følger det aktive medlemskapet (P3)', true);
  end if;
  perform 1 from public.medlemskap m where m.bruker_id = bruker for share;
  perform 1 from public.systemroller s where s.bruker_id = bruker for share;
  select * into sperre from intern.kontosperrer k where k.bruker_id = bruker for update;

  if intern.har_aktivt_medlemskap(bruker) then
    if sperre.bruker_id is not null then
      delete from intern.kontosperrer k where k.bruker_id = bruker;
      update auth.users u set banned_until = sperre.forrige_sperre
      where u.id = bruker and u.banned_until = sperre.sperret_til;
    end if;
    return false;
  end if;

  if sperre.bruker_id is null then
    -- Som når Supabase sperrer for «alltid»: om lag hundre år.
    insert into intern.kontosperrer (bruker_id, sperret_til, forrige_sperre)
    select bruker, date_trunc('second', now()) + interval '100 years', u.banned_until
    from auth.users u where u.id = bruker
    returning * into sperre;
    if sperre.bruker_id is null then
      return false;
    end if;
  end if;
  update auth.users u set banned_until = sperre.sperret_til
  where u.id = bruker and (u.banned_until is null or u.banned_until < sperre.sperret_til);
  delete from auth.sessions s where s.user_id = bruker;
  delete from auth.refresh_tokens r where r.user_id = bruker::text;
  return true;
end;
$function$;

CREATE OR REPLACE FUNCTION intern.synlige_profiler(seer uuid)
 RETURNS SETOF uuid
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  -- Seg selv.
  select synlige_profiler.seer where synlige_profiler.seer is not null
  union
  -- De aktive medlemmene i fagmiljøene seeren selv er aktivt medlem av.
  select m.bruker_id
  from public.medlemskap m
  where m.status = 'aktiv'
    and m.fagmiljo_id in (select f.id from public.fagmiljoer f where intern.er_medlem_i(f.id, synlige_profiler.seer))
  union
  -- Medlemmene, også de inviterte, i fagmiljøene seeren administrerer: de
  -- samme kontoene administrasjonen kan handle på (`intern.kontoavslag`).
  select m.bruker_id
  from public.medlemskap m
  where m.status <> 'deaktivert'
    and m.fagmiljo_id in (select f.id from public.fagmiljoer f where intern.er_lokal_admin_i(f.id, synlige_profiler.seer))
  union
  -- P6: medlemmene og de inviterte i gruppene seeren er med i nå.
  select gm.bruker_id
  from public.gruppemedlemskap gm
  where gm.status <> 'avsluttet'
    and gm.gruppe_id in (
      select x.gruppe_id from public.gruppemedlemskap x
      where x.bruker_id = synlige_profiler.seer and x.status = 'aktiv'
        and intern.grupperolle(x.gruppe_id, synlige_profiler.seer) is not null
    )
  union
  -- D5: den andre i direktesamtalene seeren er med i.
  select case when s.bruker_lav = synlige_profiler.seer then s.bruker_hoy else s.bruker_lav end
  from public.direktesamtaler s
  where intern.direktemeldinger_aktivert()
    and synlige_profiler.seer in (s.bruker_lav, s.bruker_hoy)
    and s.bruker_lav is not null
    and s.bruker_hoy is not null
$function$;

CREATE OR REPLACE FUNCTION intern.ta_hvis_nytt(f endringsforslag)
 RETURNS endringsforslag
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if f.status <> 'ny' then
    return f;
  end if;
  perform intern.forslagsovergang(f.id, array['ny'], 'under_behandling', 'tatt');
  update public.endringsforslag e set behandler_id = auth.uid() where e.id = f.id returning * into f;
  return f;
end;
$function$;

CREATE OR REPLACE FUNCTION intern.ta_tilgangslasen()
 RETURNS void
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select pg_advisory_xact_lock(hashtextextended('ousfar.tilgang', 0))
$function$;

CREATE OR REPLACE FUNCTION intern.tall(p_innhold jsonb, p_felt text)
 RETURNS numeric
 LANGUAGE plpgsql
 IMMUTABLE
 SET search_path TO ''
AS $function$
begin
  if jsonb_typeof(p_innhold -> p_felt) is distinct from 'number' then
    raise exception 'Feltet % må være et tall.', p_felt using errcode = '22023';
  end if;
  return trim_scale((p_innhold ->> p_felt)::numeric);
end;
$function$;

CREATE OR REPLACE FUNCTION intern.tall_liste(p_innhold jsonb, p_felt text)
 RETURNS numeric[]
 LANGUAGE plpgsql
 IMMUTABLE
 SET search_path TO ''
AS $function$
begin
  if jsonb_typeof(p_innhold -> p_felt) is distinct from 'array' then
    raise exception 'Feltet % må være en liste.', p_felt using errcode = '22023';
  end if;
  if exists (
    select 1 from jsonb_array_elements(p_innhold -> p_felt) e(v) where jsonb_typeof(e.v) <> 'number'
  ) then
    raise exception 'Feltet % må inneholde tall.', p_felt using errcode = '22023';
  end if;
  return array(
    select trim_scale((e.v #>> '{}')::numeric)
    from jsonb_array_elements(p_innhold -> p_felt) with ordinality as e(v, nr)
    order by e.nr
  );
end;
$function$;

CREATE OR REPLACE FUNCTION intern.tekst(p_innhold jsonb, p_felt text)
 RETURNS text
 LANGUAGE plpgsql
 IMMUTABLE
 SET search_path TO ''
AS $function$
begin
  if jsonb_typeof(p_innhold -> p_felt) is distinct from 'string' then
    raise exception 'Feltet % må være tekst.', p_felt using errcode = '22023';
  end if;
  return btrim(p_innhold ->> p_felt);
end;
$function$;

CREATE OR REPLACE FUNCTION intern.tekst_i_verdi(verdi jsonb)
 RETURNS text
 LANGUAGE plpgsql
 IMMUTABLE
 SET search_path TO ''
AS $function$
begin
  if verdi is null or jsonb_typeof(verdi) = 'null' then
    return null;
  elsif jsonb_typeof(verdi) = 'string' then
    return verdi #>> '{}';
  elsif jsonb_typeof(verdi) = 'object' and verdi ->> 'type' = 'doc' then
    return intern.riktekst_som_tekst(verdi);
  end if;
  return (
    select string_agg(x #>> '{}', E'\n')
    from jsonb_path_query(verdi, 'strict $.**') x
    where jsonb_typeof(x) = 'string'
  );
end;
$function$;

CREATE OR REPLACE FUNCTION intern.tekstliste(p_innhold jsonb, p_felt text)
 RETURNS text[]
 LANGUAGE plpgsql
 IMMUTABLE
 SET search_path TO ''
AS $function$
declare
  liste jsonb := intern.liste(p_innhold, p_felt);
begin
  if exists (select 1 from jsonb_array_elements(liste) e where jsonb_typeof(e) <> 'string') then
    raise exception 'Feltet % må være en liste med tekster.', p_felt using errcode = '22023';
  end if;
  return array(select e from jsonb_array_elements_text(liste) with ordinality as x(e, nr) order by nr);
end;
$function$;

CREATE OR REPLACE FUNCTION intern.thc_exp(x double precision)
 RETURNS double precision
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$
  select case when x < -745 then 0::double precision when x > 709.78 then 'Infinity'::double precision else exp(x) end
$function$;

CREATE OR REPLACE FUNCTION intern.thc_innhold_fra_eldre_utgave(p_objekt uuid, p_innhold jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
declare
  -- Kommentarene som kom til etter 12.10.2026.
  nye constant text[] := array['under_cutoff_vanskelig'];
  manglende text[];
  bolker jsonb;
  utkast public.thc_regelsett;
begin
  if (p_innhold ? 'tekster' and not p_innhold ? 'tekstbolker')
    or (jsonb_typeof(p_innhold -> 'tekstbolker') = 'object' and not (p_innhold -> 'tekstbolker') ? 'introsetning')
  then
    manglende := intern.thc_tekstnokler();
  elsif jsonb_typeof(p_innhold -> 'tekstbolker') = 'object' and not (p_innhold -> 'tekstbolker') ?| nye then
    manglende := nye;
  else
    return p_innhold;
  end if;

  select jsonb_object_agg(b.nokkel, b.kommentar_id) into bolker
  from public.thc_tekstbolker b
  where b.objekt_id = p_objekt and b.tilstand = 'utkast' and b.nokkel = any (manglende);
  if bolker is null or (select count(*) from jsonb_object_keys(bolker)) <> cardinality(manglende) then
    raise exception 'Utgaven er fra før de nåværende tekstene, og regelsettet har ingen kommentarer å bruke i stedet.'
      using errcode = '22023';
  end if;
  select r.* into utkast from public.thc_regelsett r where r.objekt_id = p_objekt and r.tilstand = 'utkast';

  if manglende = nye then
    -- Spørsmålsetningen fra utgaven, og for de nye kommentarene fra nå, i fast rekkefølge.
    return jsonb_set(p_innhold, '{tekstbolker}', (p_innhold -> 'tekstbolker') || bolker)
      || jsonb_build_object('med_sporsmalsetning', (
        select coalesce(jsonb_agg(k order by n), '[]'::jsonb)
        from unnest(intern.thc_kommentarnokler()) with ordinality as x(k, n)
        where (jsonb_typeof(p_innhold -> 'med_sporsmalsetning') = 'array' and p_innhold -> 'med_sporsmalsetning' ? k)
          or (k = any (nye) and k = any (coalesce(utkast.med_sporsmalsetning, '{}')))
      ));
  end if;
  return (p_innhold - 'tekster') || jsonb_build_object('tekstbolker', bolker)
    || jsonb_build_object(
      'kort_tid_dager', coalesce(p_innhold -> 'kort_tid_dager', to_jsonb(coalesce(utkast.kort_tid_dager, 3))),
      'med_sporsmalsetning',
      coalesce(p_innhold -> 'med_sporsmalsetning', to_jsonb(utkast.med_sporsmalsetning), '[]'::jsonb));
end
$function$;

CREATE OR REPLACE FUNCTION intern.thc_kommentarnokler()
 RETURNS text[]
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$
  select array[
    'uten_forrige', 'uten_forrige_nylig', 'ikke_nodvendigvis', 'ikke_nodvendigvis_nylig',
    'vanskelig', 'vanskelig_nylig', 'nytt_inntak', 'nytt_inntak_nylig', 'samlet_vurdering',
    'under_cutoff_ikke_nodvendigvis', 'under_cutoff_vanskelig', 'kort_tid'
  ]
$function$;

CREATE OR REPLACE FUNCTION intern.thc_kurvefarge(p_rolle thc_kurverolle)
 RETURNS text
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$
  select case p_rolle when 'gronn' then 'grønne' when 'gul' then 'gule' else 'røde' end
$function$;

CREATE OR REPLACE FUNCTION intern.thc_lnz_for_andel(f intern.thc_rateform, q double precision)
 RETURNS double precision
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$
  select (u + f.p * intern.thc_softplus(u) - f.lnk) / f.p
  from (select ln(q) - intern.thc_log1p(-q) as u) s
$function$;

CREATE OR REPLACE FUNCTION intern.thc_log1p(x double precision)
 RETURNS double precision
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$
  select case when u = 1 then x else ln(u) * x / (u - 1) end
  from (select 1 + x as u) s
$function$;

CREATE OR REPLACE FUNCTION intern.thc_logistisk(u double precision)
 RETURNS double precision
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$
  select case when u >= 0 then 1 / (1 + intern.thc_exp(-u)) else intern.thc_exp(u) / (1 + intern.thc_exp(u)) end
$function$;

CREATE OR REPLACE FUNCTION intern.thc_rate(f intern.thc_rateform, lnz double precision)
 RETURNS double precision
 LANGUAGE plpgsql
 IMMUTABLE
 SET search_path TO ''
AS $function$
declare
  c double precision;
  start double precision;
  lav double precision;
  hoy double precision;
  midt double precision;
begin
  if f.enkel then
    return f.kf;
  end if;
  c := f.lnk + f.p * lnz;
  start := c - f.p * ln(2);
  lav := case when start <= 0 then start else start / (1 + f.p) end;
  hoy := c;
  for i in 1..200 loop
    midt := (lav + hoy) / 2;
    if midt + f.p * intern.thc_softplus(midt) < c then lav := midt; else hoy := midt; end if;
  end loop;
  return f.ks + (f.kf - f.ks) * intern.thc_logistisk((lav + hoy) / 2);
end;
$function$;

CREATE OR REPLACE FUNCTION intern.thc_rateform(a1 double precision, k1 double precision, a2 double precision, k2 double precision)
 RETURNS intern.thc_rateform
 LANGUAGE plpgsql
 IMMUTABLE
 SET search_path TO ''
AS $function$
declare
  kf double precision;
  ks double precision;
  a double precision;
  b double precision;
  p double precision;
begin
  if k1 = k2 then
    return row(true, k1, k1, 0, 0)::intern.thc_rateform;
  end if;
  if k1 > k2 then
    kf := k1; a := a1; ks := k2; b := a2;
  else
    kf := k2; a := a2; ks := k1; b := a1;
  end if;
  p := (kf - ks) / ks;
  return row(false, kf, ks, p, ln(a) - (1 + p) * ln(b))::intern.thc_rateform;
end;
$function$;

CREATE OR REPLACE FUNCTION intern.thc_rekkefolgebrudd(a1 double precision, k1 double precision, a2 double precision, k2 double precision, b1 double precision, l1 double precision, b2 double precision, l2 double precision)
 RETURNS text
 LANGUAGE plpgsql
 IMMUTABLE
 SET search_path TO ''
AS $function$
declare
  a intern.thc_rateform := intern.thc_rateform(a1, k1, a2, k2);
  b intern.thc_rateform := intern.thc_rateform(b1, l1, b2, l2);
  toleranse double precision := 1e-12 * greatest(a.kf, b.kf);
  qb double precision;
  lnz0 double precision;
  lnz1 double precision;
  steg double precision;
  fra double precision[] := array[]::double precision[];
  til double precision[] := array[]::double precision[];
  dybde integer[] := array[]::integer[];
  f double precision;
  t double precision;
  d integer;
  n integer;
  midt double precision;
  lave constant text := 'ved lave konsentrasjoner, altså lang tid etter inntak';
  hoye constant text := 'ved høye konsentrasjoner';
begin
  if a.enkel and b.enkel then
    return case when a.kf >= b.kf then null else lave end;
  end if;
  if a.enkel then
    return case when a.kf >= b.kf then null else hoye end;
  end if;
  if b.enkel then
    return case when a.ks >= b.kf then null else lave end;
  end if;
  if a.kf = b.kf and a.ks = b.ks then
    return case when a.lnk >= b.lnk then null else 'noe sted' end;
  end if;
  if not a.ks > b.ks then return lave; end if;
  if not a.kf > b.kf then return hoye; end if;

  qb := (a.ks - b.ks) / (b.kf - b.ks);
  if qb >= 1 then return null; end if;
  lnz0 := intern.thc_lnz_for_andel(b, qb);
  lnz1 := intern.thc_lnz_for_andel(a, (b.kf - a.ks) / (a.kf - a.ks));
  if not lnz0 < lnz1 then return null; end if;

  steg := (lnz1 - lnz0) / 256;
  for i in 0..255 loop
    fra := fra || (lnz0 + i * steg);
    til := til || (case when i = 255 then lnz1 else lnz0 + (i + 1) * steg end);
    dybde := dybde || 0;
  end loop;
  while cardinality(fra) > 0 loop
    n := cardinality(fra);
    f := fra[n]; t := til[n]; d := dybde[n];
    fra := fra[1:n - 1]; til := til[1:n - 1]; dybde := dybde[1:n - 1];
    continue when intern.thc_rate(a, f) >= intern.thc_rate(b, t) - toleranse;
    if not intern.thc_rate(a, f) >= intern.thc_rate(b, f) - toleranse or d >= 60 then
      return 'rundt IRCAK ' || intern.thc_vis_ircak(intern.thc_exp(f));
    end if;
    if not intern.thc_rate(a, t) >= intern.thc_rate(b, t) - toleranse then
      return 'rundt IRCAK ' || intern.thc_vis_ircak(intern.thc_exp(t));
    end if;
    midt := (f + t) / 2;
    fra := fra || f || midt;
    til := til || midt || t;
    dybde := dybde || (d + 1) || (d + 1);
  end loop;
  return null;
end;
$function$;

CREATE OR REPLACE FUNCTION intern.thc_softplus(u double precision)
 RETURNS double precision
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$
  select case when u > 0 then u + intern.thc_log1p(intern.thc_exp(-u)) else intern.thc_log1p(intern.thc_exp(u)) end
$function$;

CREATE OR REPLACE FUNCTION intern.thc_tekstbolk_kan(p_nokkel text)
 RETURNS text[]
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$
  select case
    when p_nokkel = 'sporsmalsetning' then array[]::text[]
    when p_nokkel in ('introsetning', 'uten_forrige', 'uten_forrige_nylig') then array['{nivå}']
    when p_nokkel = 'samlet_vurdering' then array['{nivå}', '{forrige prøvedato}', '{tidligere prøvedato}']
    else array['{nivå}', '{forrige prøvedato}']
  end
$function$;

CREATE OR REPLACE FUNCTION intern.thc_tekstbolk_krever(p_nokkel text)
 RETURNS text[]
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$
  select case
    when p_nokkel = 'introsetning' then array['{nivå}']
    when p_nokkel = 'samlet_vurdering' then array['{forrige prøvedato}', '{tidligere prøvedato}']
    when p_nokkel in (
      'ikke_nodvendigvis', 'ikke_nodvendigvis_nylig', 'vanskelig', 'vanskelig_nylig', 'nytt_inntak',
      'nytt_inntak_nylig', 'under_cutoff_ikke_nodvendigvis', 'under_cutoff_vanskelig'
    ) then array['{forrige prøvedato}']
    else array[]::text[]
  end
$function$;

CREATE OR REPLACE FUNCTION intern.thc_tekstbolktittel(p_nokkel text)
 RETURNS text
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$
  select case p_nokkel
    when 'introsetning' then 'Introsetning'
    when 'sporsmalsetning' then 'Spørsmålsetning'
    when 'uten_forrige' then 'Ikke vurdert mot tidligere prøve (øvrige nivåer)'
    when 'uten_forrige_nylig' then 'Ikke vurdert mot tidligere prøve (nivå som tyder på nylig inntak)'
    when 'ikke_nodvendigvis' then 'Ikke nødvendigvis nytt (øvrige nivåer)'
    when 'ikke_nodvendigvis_nylig' then 'Ikke nødvendigvis nytt (nivå som tyder på nylig inntak)'
    when 'vanskelig' then 'Kan ikke fastslås (øvrige nivåer)'
    when 'vanskelig_nylig' then 'Kan ikke fastslås (nivå som tyder på nylig inntak)'
    when 'nytt_inntak' then 'Nytt inntak (øvrige nivåer)'
    when 'nytt_inntak_nylig' then 'Nytt inntak (nivå som tyder på nylig inntak)'
    when 'samlet_vurdering' then 'Samlet vurdering av flere tidligere prøver'
    when 'under_cutoff_ikke_nodvendigvis' then 'Under cut-off i forrige prøve · ikke nødvendigvis nytt'
    when 'under_cutoff_vanskelig' then 'Under cut-off i forrige prøve · kan ikke fastslås'
    when 'kort_tid' then 'Kort tid mellom prøvene'
  end
$function$;

CREATE OR REPLACE FUNCTION intern.thc_tekstnokler()
 RETURNS text[]
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$
  select array['introsetning', 'sporsmalsetning'] || intern.thc_kommentarnokler()
$function$;

CREATE OR REPLACE FUNCTION intern.thc_vis_ircak(x double precision)
 RETURNS text
 LANGUAGE plpgsql
 IMMUTABLE
 SET search_path TO ''
AS $function$
declare
  e integer;
begin
  if not (x > 0 and x < 'Infinity') then
    return case when x > 0 then '∞' else '0' end;
  end if;
  e := floor(log(x));
  if e < -6 or e > 20 then
    return to_char(round((x / power(10::double precision, e) * 10)::numeric) / 10, 'FM990.0') || 'e' || e;
  end if;
  return round(
    round((x / power(10::double precision, e - 1))::numeric) * power(10::numeric, e - 1),
    greatest(0, 1 - e)
  )::text;
end;
$function$;

CREATE OR REPLACE FUNCTION intern.tilbakefor_ous_adresser(grunn text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  rad record;
  antall int := 0;
  sto int := 0;
  uten_passord int := 0;
  stenges_ute int;
begin
  if nullif(btrim(coalesce(grunn, '')), '') is null then
    raise exception 'Skriv en grunn.' using errcode = '22023';
  end if;
  perform intern.las_tilgang(null, 'Tilbakeføring av OUS-adressene: ' || btrim(grunn));

  for rad in
    select e.*, lower(u.email) as naa, coalesce(u.encrypted_password, '') <> '' as har_passord
    from intern.epostoverforinger e
    join auth.users u on u.id = e.bruker_id
    for update of u
  loop
    if rad.naa <> rad.ny_epost then
      sto := sto + 1;
    elsif not rad.har_passord then
      uten_passord := uten_passord + 1;
    else
      perform intern.skriv_epost(rad.bruker_id, rad.gammel_epost, rad.ny_epost, false);
      delete from auth.sessions s
      where s.user_id = rad.bruker_id
        and not exists (
          select 1 from auth.mfa_amr_claims c
          where c.session_id = s.id and c.authentication_method = 'password'
        );
      delete from intern.epostoverforinger e where e.bruker_id = rad.bruker_id;
      antall := antall + 1;
    end if;
  end loop;

  -- Menneskelige kontoer som bare kan logge inn med kode.
  select count(*) into stenges_ute
  from auth.users u
  where lower(split_part(u.email, '@', 2)) <> public.intern_auth_domene()
    and coalesce(u.encrypted_password, '') = ''
    and not intern.er_teknisk_konto(u.id);
  if stenges_ute = 0 then
    update intern.innloggingsmodus set modus = 'passord', endret_kl = now() where modus <> 'passord';
  end if;
  return jsonb_build_object(
    'tilbakefort', antall,
    'endret_siden', sto,
    'uten_passord', uten_passord,
    'bare_kode', stenges_ute,
    'modus', intern.innloggingsmodus()
  );
end;
$function$;

CREATE OR REPLACE FUNCTION intern.tilbakekall_redaktoransvar_med_medlemskapet()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  update public.redaktoransvar a
  set tilbakekalt_kl = now(), tilbakekalt_av = intern.tilgangsaktor()
  where a.bruker_id = new.bruker_id
    and a.tilbakekalt_kl is null
    and (
      intern.redaktoransvarets_fagmiljo(a.omrade, a.ressurs_id, a.fagmiljo_id) = new.fagmiljo_id
      or not intern.har_aktivt_medlemskap(new.bruker_id)
    );
  return null;
end;
$function$;

CREATE OR REPLACE FUNCTION intern.tilgang_faste_felter()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
  felt text;
begin
  if intern.fjerner_tekst() then
    return new;
  end if;
  foreach felt in array tg_argv loop
    if to_jsonb(new) -> felt is distinct from to_jsonb(old) -> felt then
      raise exception 'Feltet % kan ikke endres. Avslutt raden og lag en ny.', felt
        using errcode = '42501';
    end if;
  end loop;
  return new;
end;
$function$;

CREATE OR REPLACE FUNCTION intern.tilgangsaktor()
 RETURNS uuid
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  select coalesce(
    (select auth.uid()),
    nullif(btrim(current_setting('ousfar.tilgangsaktor', true)), '')::uuid
  )
$function$;

CREATE OR REPLACE FUNCTION intern.tilgangsgrunn()
 RETURNS text
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$ select nullif(btrim(current_setting('ousfar.tilgangsgrunn', true)), '') $function$;

CREATE OR REPLACE FUNCTION intern.tilgangsmerke(bruker uuid)
 RETURNS bigint
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select coalesce(max(l.id), 0) from public.tilgangslogg l where l.bruker_id = tilgangsmerke.bruker
$function$;

CREATE OR REPLACE FUNCTION intern.tilgangsnokkel_pilot()
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$ select coalesce((select p.paa from intern.tilgangsnokkel_pilot p), false) $function$;

CREATE OR REPLACE FUNCTION intern.tilhorer_ressurs(objekt uuid, ressurs uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select exists (select 1 from intern.ressurser_for(tilhorer_ressurs.objekt) r where r = tilhorer_ressurs.ressurs)
$function$;

CREATE OR REPLACE FUNCTION intern.tillater_direktemeldinger(bruker uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select coalesce((select v.tillat_direktemeldinger from public.chatvalg v where v.bruker_id = tillater_direktemeldinger.bruker), false)
$function$;

CREATE OR REPLACE FUNCTION intern.tom_papirkurv(alder interval, bruker uuid)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  rad record;
  antall integer := 0;
begin
  for rad in
    select s.stoff from public.stoffstatus s
    where s.status = 'papirkurv' and (tom_papirkurv.alder is null or s.endret_kl < now() - tom_papirkurv.alder)
    order by s.endret_kl
    for update skip locked
  loop
    begin
      perform intern.fjern_stoff(rad.stoff, tom_papirkurv.bruker);
      antall := antall + 1;
    exception when sqlstate '22023' then
      -- Noe annet peker på siden; den blir liggende.
      null;
    end;
  end loop;
  return antall;
end;
$function$;

CREATE OR REPLACE FUNCTION intern.trekk_tilbake_koder(bruker uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  update auth.users u
  set confirmation_token = '',
      confirmation_sent_at = null,
      recovery_token = '',
      recovery_sent_at = null,
      email_change = '',
      email_change_token_current = '',
      email_change_token_new = '',
      email_change_sent_at = null,
      email_change_confirm_status = 0,
      phone_change = '',
      phone_change_token = '',
      phone_change_sent_at = null,
      reauthentication_token = '',
      reauthentication_sent_at = null
  where u.id = bruker;
  delete from auth.one_time_tokens t where t.user_id = bruker;
  -- Påbegynte PKCE-innlogginger (kroken avviser dem uansett).
  delete from auth.flow_state f where f.user_id = bruker;
end;
$function$;

CREATE OR REPLACE FUNCTION intern.uleste_chatmeldinger(slag text, samtale uuid, bruker uuid)
 RETURNS TABLE(forfatter_id uuid, nr bigint)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select m.forfatter_id, m.nr from public.gruppemeldinger m
  where uleste_chatmeldinger.slag = 'gruppe'
    and m.gruppe_id = uleste_chatmeldinger.samtale
    and m.nr > coalesce((
      select l.lest_til_nr from public.gruppechat_lest l
      where l.gruppe_id = uleste_chatmeldinger.samtale and l.bruker_id = uleste_chatmeldinger.bruker
    ), 0)
    and m.forfatter_id is distinct from uleste_chatmeldinger.bruker
    and m.slettet_kl is null
    and m.skrevet_kl >= now() - intern.gruppechat_lagringstid()
  union all
  select m.forfatter_id, m.nr from public.direktemeldinger m
  where uleste_chatmeldinger.slag = 'direkte'
    and m.samtale_id = uleste_chatmeldinger.samtale
    and m.nr > coalesce((
      select st.lest_til_nr from public.direktesamtale_status st
      where st.samtale_id = uleste_chatmeldinger.samtale and st.bruker_id = uleste_chatmeldinger.bruker
    ), 0)
    and m.forfatter_id is distinct from uleste_chatmeldinger.bruker
    and m.slettet_kl is null
    and m.skrevet_kl >= now() - intern.direktemelding_lagringstid()
$function$;

CREATE OR REPLACE FUNCTION intern.ulike_felt(p_fra jsonb, p_til jsonb)
 RETURNS jsonb
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$
  select coalesce(jsonb_agg(k order by k), '[]'::jsonb)
  from (
    select jsonb_object_keys(case when jsonb_typeof(p_fra) = 'object' then p_fra else '{}'::jsonb end) k
    union
    select jsonb_object_keys(case when jsonb_typeof(p_til) = 'object' then p_til else '{}'::jsonb end)
  ) felt
  where p_fra -> k is distinct from p_til -> k
$function$;

CREATE OR REPLACE FUNCTION intern.varsel_tillatt(formal text, bruker uuid, nokkel text, data jsonb, fagmiljo uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
$function$;

CREATE OR REPLACE FUNCTION intern.varselforslag(forslag uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select jsonb_build_object('id', f.id, 'ressurs', intern.ressursbeskrivelse(f.ressurs_id))
  from public.endringsforslag f
  where f.id = varselforslag.forslag and intern.kan_se_forslag(f.id)
$function$;

CREATE OR REPLACE FUNCTION intern.varselfrist()
 RETURNS interval
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$
  select interval '30 days'
$function$;

CREATE OR REPLACE FUNCTION intern.varselgruppechat(gruppe uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select jsonb_build_object('id', g.id, 'navn', g.navn)
  from public.grupper g
  where g.id = varselgruppechat.gruppe
    and intern.gruppechat_aktivert()
    and intern.kan_lese_gruppechat(g.id)
$function$;

CREATE OR REPLACE FUNCTION intern.varselgruppeoppgave(oppgave uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select jsonb_build_object(
    'id', o.id,
    'tittel', o.tittel,
    'gruppe', jsonb_build_object('id', g.id, 'navn', g.navn)
  )
  from public.gruppeoppgaver o
  join public.grupper g on g.id = o.gruppe_id
  where o.id = varselgruppeoppgave.oppgave and intern.kan_lese_gruppe(g.id)
$function$;

CREATE OR REPLACE FUNCTION intern.varselhendelser(hendelser jsonb)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  select coalesce(jsonb_agg(
      case
        when h ? 'objekt' then h || jsonb_build_object('objekt', intern.fortolkningsobjekt((h ->> 'objekt')::uuid))
        when h ? 'side' then h || jsonb_build_object('side', intern.varselside((h ->> 'side')::uuid))
        when h ? 'forslag' then h || jsonb_build_object('forslag', intern.varselforslag((h ->> 'forslag')::uuid))
        when h ? 'gruppeoppgave' then h || jsonb_build_object('gruppeoppgave', intern.varselgruppeoppgave((h ->> 'gruppeoppgave')::uuid))
        when h ? 'gruppechat' then h || jsonb_build_object('gruppechat', intern.varselgruppechat((h ->> 'gruppechat')::uuid))
        else h
      end
      order by nr
    ), '[]'::jsonb)
  from jsonb_array_elements(hendelser) with ordinality t(h, nr)
  where (not h ? 'kommentar' or exists (
      select 1 from public.idekommentarer k where k.id = (h ->> 'kommentar')::uuid and not k.slettet
    ))
    and (not h ? 'innlegg' or exists (
      select 1 from public.diskusjonskommentarer k where k.id = (h ->> 'innlegg')::uuid and not k.slettet
    ))
    and (not h ? 'forslag' or intern.varselforslag((h ->> 'forslag')::uuid) is not null)
    and (not h ? 'gruppeoppgave' or intern.varselgruppeoppgave((h ->> 'gruppeoppgave')::uuid) is not null)
    and (not h ? 'gruppechat' or intern.varselgruppechat((h ->> 'gruppechat')::uuid) is not null)
$function$;

CREATE OR REPLACE FUNCTION intern.varselnavn(brukere uuid[])
 RETURNS text[]
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  with person as (
    select b.nr,
      regexp_replace(btrim(coalesce(p.first_name, '')), '\s+', ' ', 'g') as fornavn,
      upper(left(regexp_replace(btrim(coalesce(p.last_name, '')), '\s+', ' ', 'g'), 1)) as bokstav,
      coalesce(nullif(btrim(coalesce(p.first_name, '') || ' ' || coalesce(p.last_name, '')), ''), p.username) as fullt
    from unnest(varselnavn.brukere) with ordinality b(id, nr)
    join public.profiles p on p.id = b.id
  ),
  telt as (
    select x.*,
      count(*) over (partition by lower(x.fornavn)) as sammeFornavn,
      count(*) over (partition by lower(x.fornavn), x.bokstav) as sammeBokstav
    from person x
  )
  select coalesce(array_agg(
    case
      when t.fornavn = '' then t.fullt
      when t.sammeFornavn = 1 or t.bokstav = '' then t.fornavn
      when t.sammeBokstav = 1 then t.fornavn || ' ' || t.bokstav
      else t.fullt
    end
    order by t.nr), '{}')
  from telt t
$function$;

CREATE OR REPLACE FUNCTION intern.varselomfang(diskusjon uuid, hendelse jsonb)
 RETURNS uuid
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  r record;
  objekt uuid;
begin
  if varselomfang.diskusjon is not null then
    return (select d.fagmiljo_id from public.diskusjoner d where d.id = varselomfang.diskusjon);
  end if;
  if varselomfang.hendelse ? 'forslag' then
    objekt := (select f.ressurs_id from public.endringsforslag f where f.id = (varselomfang.hendelse ->> 'forslag')::uuid);
  elsif varselomfang.hendelse ? 'objekt' or varselomfang.hendelse ? 'side' then
    objekt := coalesce(varselomfang.hendelse ->> 'objekt', varselomfang.hendelse ->> 'side')::uuid;
  else
    return null;
  end if;
  select o.omfang, o.fagmiljo_id into r from public.ressursomfang o where o.objekt_id = objekt;
  if r.omfang = 'felles' then
    return null;
  elsif r.omfang = 'fagmiljo' then
    return r.fagmiljo_id;
  end if;
  raise exception 'Varselet gjelder et objekt uten rekkevidde for varsler.' using errcode = '55000';
end;
$function$;

CREATE OR REPLACE FUNCTION intern.varselside(side uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  select jsonb_build_object('id', s.objekt_id, 'navn', s.navn, 'stoff', s.slug)
  from public.infosider s
  where s.objekt_id = side and s.tilstand = 'publisert'
$function$;

CREATE OR REPLACE FUNCTION intern.varselsvar(v varsler, hendelser jsonb)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select jsonb_build_object(
    'id', v.id,
    'kategori', v.kategori,
    'ide', (select jsonb_build_object('id', i.id, 'tittel', i.tittel, 'forfatter_id', i.forfatter_id,
              'gruppe', (select jsonb_build_object('id', g.id, 'navn', g.navn) from public.grupper g where g.id = i.gruppe_id))
            from public.ideer i where i.id = v.ide_id),
    'diskusjon', (select jsonb_build_object('id', d.id, 'tittel', d.tittel, 'side', d.side, 'forfatter_id', d.forfatter_id)
                  from public.diskusjoner d where d.id = v.diskusjon_id),
    'hendelser', varselsvar.hendelser,
    'opprettet_kl', v.opprettet_kl,
    'oppdatert_kl', v.oppdatert_kl,
    'lest_kl', v.lest_kl,
    'arkivert_kl', v.arkivert_kl
  )
$function$;

CREATE OR REPLACE FUNCTION intern.varsle(mottakere uuid[], kategori varselkategori, gruppe text, ide uuid, hendelse jsonb, erstatt text DEFAULT NULL::text, diskusjon uuid DEFAULT NULL::uuid)
 RETURNS void
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
  with omfang as (
    select
      intern.varselomfang(varsle.diskusjon, varsle.hendelse) as f,
      coalesce(
        (select d.gruppe_id from public.diskusjoner d where d.id = varsle.diskusjon),
        (select i.gruppe_id from public.ideer i where i.id = varsle.ide),
        (select o.gruppe_id from public.gruppeoppgaver o
          where varsle.hendelse ? 'gruppeoppgave' and o.id = (varsle.hendelse ->> 'gruppeoppgave')::uuid)
      ) as g,
      (select d.omfang from public.diskusjoner d where d.id = varsle.diskusjon and d.omfang = 'personal') as r
  )
  insert into public.varsler as v (mottaker_id, kategori, gruppe, ide_id, diskusjon_id, fagmiljo_id, gruppe_id, omfang, hendelser)
  select distinct m, varsle.kategori, varsle.gruppe, varsle.ide, varsle.diskusjon, o.f, o.g, o.r, jsonb_build_array(varsle.hendelse)
  from unnest(varsle.mottakere) m, omfang o
  where m is not null
    and intern.kan_lese_rekkevidde(o.r, o.f, o.g, m)
  on conflict (mottaker_id, gruppe) where lest_kl is null do update
    set hendelser = (
        select coalesce(jsonb_agg(h.verdi order by h.nr), '[]'::jsonb)
        from (
          select t.verdi, t.nr
          from jsonb_array_elements(v.hendelser || excluded.hendelser) with ordinality t(verdi, nr)
          where varsle.erstatt is null
            or t.nr = jsonb_array_length(v.hendelser) + 1
            or t.verdi -> varsle.erstatt is distinct from varsle.hendelse -> varsle.erstatt
          order by t.nr desc
          limit 100
        ) h
      ),
      oppdatert_kl = now()
$function$;

CREATE OR REPLACE FUNCTION intern.varsle_diskusjonskommentar()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  traadforfatter uuid;
  svar_til uuid;
  hendelse jsonb;
begin
  select d.forfatter_id into traadforfatter from public.diskusjoner d where d.id = new.diskusjon_id;
  select k.forfatter_id into svar_til from public.diskusjonskommentarer k where k.id = new.forelder_id;
  hendelse := jsonb_build_object(
    'kl', new.opprettet_kl,
    'av', new.forfatter_id,
    'innlegg', new.id,
    'svar_til', svar_til
  );

  perform intern.varsle(
    array(
      select m from unnest(array[traadforfatter, svar_til]) m
      where m is distinct from new.forfatter_id
    ),
    'mine_diskusjoner', 'mine_diskusjoner:' || new.diskusjon_id, null, hendelse, null, new.diskusjon_id
  );

  perform intern.varsle(
    array(
      select k.forfatter_id
      from public.diskusjonskommentarer k
      where k.diskusjon_id = new.diskusjon_id
        and k.id <> new.id
        and not k.slettet
        and k.forfatter_id is distinct from new.forfatter_id
        and k.forfatter_id is distinct from traadforfatter
        and k.forfatter_id is distinct from svar_til
    ),
    'aktive_diskusjoner', 'aktive_diskusjoner:' || new.diskusjon_id, null, hendelse, null, new.diskusjon_id
  );
  return null;
end;
$function$;

CREATE OR REPLACE FUNCTION intern.varsle_drift(p_nokkel text, p_tekst text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if p_nokkel !~ '^[a-z0-9-]{1,40}$' or char_length(p_tekst) not between 1 and 500 then
    raise exception 'Ugyldig driftsvarsel.' using errcode = '22023';
  end if;
  perform intern.varsle(
    array(select s.bruker_id from public.systemroller s where s.rolle = 'systemarkitekt' and s.tilbakekalt_kl is null),
    'drift', 'drift:' || p_nokkel, null,
    jsonb_build_object('kl', now(), 'art', p_nokkel, 'tekst', p_tekst),
    erstatt => 'art'
  );
end;
$function$;

CREATE OR REPLACE FUNCTION intern.varsle_favoritter()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  typ public.objekttype := (select o.type from public.redigerbare_objekter o where o.id = new.objekt_id);
  endring record;
begin
  if typ::text not in ('infoside', 'innholdselement', 'referanse') then
    return null;
  end if;

  for endring in
    select d.side, jsonb_agg(d.del order by d.del) as deler
    from intern.endrede_sidedeler(
      new.objekt_id,
      typ,
      (select r.innhold from public.objektrevisjoner r where r.objekt_id = new.objekt_id and r.revisjon = new.revisjon),
      (select r.innhold from public.objektrevisjoner r where r.objekt_id = new.objekt_id and r.revisjon = new.forrige_revisjon)
    ) d
    group by d.side
  loop
    perform intern.varsle(
      array(
        select f.bruker_id
        from public.stoffavoritter f
        join public.infosider s on s.slug = f.stoff and s.tilstand = 'publisert'
        where s.objekt_id = endring.side and f.bruker_id <> new.utfort_av
      ),
      'favoritter', 'favoritter:' || endring.side, null,
      jsonb_build_object('kl', new.utfort_kl, 'av', new.utfort_av, 'side', endring.side, 'deler', endring.deler)
    );
  end loop;
  return null;
end;
$function$;

CREATE OR REPLACE FUNCTION intern.varsle_gruppeidebehandling(ide uuid, art text, oppgave uuid DEFAULT NULL::uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  i public.ideer;
begin
  select * into i from public.ideer x where x.id = varsle_gruppeidebehandling.ide;
  if i.gruppe_id is null or i.forfatter_id is not distinct from (select auth.uid()) then
    return;
  end if;
  perform intern.varsle(
    array[i.forfatter_id],
    'gruppeoppgaver', 'gruppeoppgaver:ide:' || i.id, i.id,
    jsonb_strip_nulls(jsonb_build_object(
      'kl', now(), 'av', (select auth.uid()), 'art', varsle_gruppeidebehandling.art,
      'gruppeoppgave', varsle_gruppeidebehandling.oppgave
    ))
  );
end;
$function$;

CREATE OR REPLACE FUNCTION intern.varsle_idekommentar()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  ideforfatter uuid;
  svar_til uuid;
  hendelse jsonb;
begin
  select i.forfatter_id into ideforfatter from public.ideer i where i.id = new.ide_id;
  select k.forfatter_id into svar_til from public.idekommentarer k where k.id = new.forelder_id;
  hendelse := jsonb_build_object(
    'kl', new.opprettet_kl,
    'av', new.forfatter_id,
    'kommentar', new.id,
    'svar_til', svar_til
  );

  perform intern.varsle(
    array(
      select m from unnest(array[ideforfatter, svar_til]) m
      where m is distinct from new.forfatter_id
    ),
    'mine_ideer', 'mine_ideer:' || new.ide_id, new.ide_id, hendelse
  );

  perform intern.varsle(
    array(
      select k.forfatter_id
      from public.idekommentarer k
      where k.ide_id = new.ide_id
        and k.id <> new.id
        and not k.slettet
        and k.forfatter_id is distinct from new.forfatter_id
        and k.forfatter_id is distinct from ideforfatter
        and k.forfatter_id is distinct from svar_til
    ),
    'aktive_ideer', 'aktive_ideer:' || new.ide_id, new.ide_id, hendelse
  );
  return null;
end;
$function$;

CREATE OR REPLACE FUNCTION intern.varsle_ny_diskusjon()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if new.side like 'stoff:%' then
    perform intern.varsle(
      array(
        select f.bruker_id from public.stoffavoritter f
        where f.stoff = substr(new.side, 7) and f.bruker_id is distinct from new.forfatter_id
      ),
      'favorittdiskusjoner', 'favorittdiskusjoner:' || new.id, null,
      jsonb_build_object('kl', new.opprettet_kl, 'av', new.forfatter_id), null, new.id
    );
  end if;
  return null;
end;
$function$;

CREATE OR REPLACE FUNCTION intern.varsle_ny_ide()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if new.gruppe_id is null then
    perform intern.varsle(
      array(select p.id from public.profiles p where p.id <> new.forfatter_id),
      'nye_ideer', 'nye_ideer:' || new.id, new.id,
      jsonb_build_object('kl', new.opprettet_kl, 'av', new.forfatter_id)
    );
  else
    perform intern.varsle(
      array(
        select m.bruker_id from public.gruppemedlemskap m
        where m.gruppe_id = new.gruppe_id and m.status = 'aktiv' and m.bruker_id <> new.forfatter_id
      ),
      'gruppeideer', 'gruppeideer:' || new.id, new.id,
      jsonb_build_object('kl', new.opprettet_kl, 'av', new.forfatter_id)
    );
  end if;
  return null;
end;
$function$;

CREATE OR REPLACE FUNCTION intern.varsle_publisering()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  hendelse jsonb;
begin
  if intern.er_fortolkning((select o.type from public.redigerbare_objekter o where o.id = new.objekt_id)) then
    hendelse := jsonb_build_object('kl', new.utfort_kl, 'av', new.utfort_av, 'objekt', new.objekt_id);
    perform intern.varsle(
      array(select p.id from public.profiles p where p.id <> new.utfort_av),
      'fortolkning',
      'fortolkning:' || coalesce(intern.varselomfang(null, hendelse)::text, 'felles'),
      null,
      hendelse,
      'objekt'
    );
  end if;
  return null;
end;
$function$;

CREATE OR REPLACE FUNCTION intern.varsle_tildelt_gruppeoppgave(o gruppeoppgaver)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if o.ansvarlig_id is null or o.ansvarlig_id = (select auth.uid()) then
    return;
  end if;
  perform intern.varsle(
    array[o.ansvarlig_id],
    'gruppeoppgaver', 'gruppeoppgaver:' || o.id, null,
    jsonb_build_object('kl', now(), 'av', (select auth.uid()), 'art', 'tildelt', 'gruppeoppgave', o.id)
  );
end;
$function$;

CREATE OR REPLACE FUNCTION intern.veksle_chatreaksjon(slag text, melding uuid, bruker uuid, emoji text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if veksle_chatreaksjon.slag = 'gruppe' then
    delete from public.gruppereaksjoner r
    where r.melding_id = veksle_chatreaksjon.melding and r.bruker_id = veksle_chatreaksjon.bruker and r.emoji = veksle_chatreaksjon.emoji;
    if not found then
      insert into public.gruppereaksjoner (melding_id, bruker_id, emoji)
      values (veksle_chatreaksjon.melding, veksle_chatreaksjon.bruker, veksle_chatreaksjon.emoji);
    end if;
  else
    delete from public.direktereaksjoner r
    where r.melding_id = veksle_chatreaksjon.melding and r.bruker_id = veksle_chatreaksjon.bruker and r.emoji = veksle_chatreaksjon.emoji;
    if not found then
      insert into public.direktereaksjoner (melding_id, bruker_id, emoji)
      values (veksle_chatreaksjon.melding, veksle_chatreaksjon.bruker, veksle_chatreaksjon.emoji);
    end if;
  end if;
end;
$function$;

CREATE OR REPLACE FUNCTION intern.via_api()
 RETURNS boolean
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  select coalesce(current_setting('role', true), '') in ('anon', 'authenticated', 'service_role')
    or coalesce(current_setting('request.method', true), '') <> ''
$function$;

CREATE OR REPLACE FUNCTION intern.virkestofftreff(p_sok text[], p_ider text[], p_antall integer, p_med_utgatte boolean)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  with sporring as (
    select distinct lower(btrim(s)) as s from unnest(coalesce(p_sok, '{}'::text[])) s where char_length(btrim(s)) >= 2
  ),
  ider as (
    select distinct upper(btrim(i)) as id from unnest(coalesce(p_ider, '{}'::text[])) i
  ),
  kandidater as (
    select v.fest_id, v.navn, v.data, v.utgatt_kl, q.s,
      case
        when q.s is null then 0
        when lower(v.navn) = q.s or lower(coalesce(v.data ->> 'navn_engelsk', '')) = q.s then 0
        when lower(v.navn) like q.s || '%' or lower(coalesce(v.data ->> 'navn_engelsk', '')) like q.s || '%' then 1
        else 2
      end as rang
    from legemiddeldata.virkestoff v
    join (
      select q.s, null::text as id from sporring q
      union all
      select null, i.id from ider i
    ) q on (q.id = v.fest_id)
        or (q.s is not null and (strpos(lower(v.navn), q.s) > 0 or strpos(lower(coalesce(v.data ->> 'navn_engelsk', '')), q.s) > 0))
    where p_med_utgatte or v.utgatt_kl is null
  ),
  treff as (
    select k.fest_id, min(k.navn) as navn, (array_agg(k.data))[1] as data, min(k.utgatt_kl) as utgatt_kl, min(k.rang) as rang,
      coalesce(jsonb_agg(distinct k.s) filter (where k.s is not null), '[]'::jsonb)
        || case when bool_or(k.s is null) then '["fest_id"]'::jsonb else '[]'::jsonb end as treff_pa
    from kandidater k
    group by k.fest_id
    order by min(k.rang), lower(min(k.navn))
    limit least(greatest(coalesce(p_antall, 20), 1), 50)
  )
  select coalesce(jsonb_agg(jsonb_build_object(
    'id', t.fest_id,
    'navn', t.navn,
    'navn_engelsk', t.data -> 'navn_engelsk',
    'utgatt', t.utgatt_kl is not null,
    'salt_av', coalesce((
      select jsonb_agg(m.navn order by m.navn)
      from legemiddeldata.virkestoff m
      where m.data -> 'salter' ? t.fest_id and m.utgatt_kl is null), '[]'),
    'moderstoff', coalesce((
      select jsonb_agg(jsonb_build_object('id', m.fest_id, 'navn', m.navn) order by m.navn)
      from legemiddeldata.virkestoff m
      where m.data -> 'salter' ? t.fest_id and m.utgatt_kl is null), '[]'),
    'salter', coalesce((
      select jsonb_agg(jsonb_build_object('id', s.fest_id, 'navn', s.navn) order by s.navn)
      from legemiddeldata.virkestoff s
      where coalesce(t.data -> 'salter', '[]') ? s.fest_id and s.utgatt_kl is null), '[]'),
    'preparater', cardinality(p.navn),
    'preparatnavn', coalesce((select jsonb_agg(x.n order by lower(x.n)) from (select distinct n from unnest(p.navn) n limit 5) x), '[]'),
    'treff_pa', t.treff_pa
  ) order by t.rang, lower(t.navn)), '[]')
  from treff t
  cross join lateral (
    select array(
      select coalesce(mv.data ->> 'varenavn', mv.data ->> 'navn_form_styrke', mv.fest_id)
      from legemiddeldata.merkevare mv
      where mv.utgatt_kl is null
        and (mv.data -> 'virkestoff_med_styrke' ?| array(
               select s.fest_id from legemiddeldata.virkestoff_styrke s
               where s.virkestoff_id in (select t.fest_id union select jsonb_array_elements_text(coalesce(t.data -> 'salter', '[]')))
                 and s.utgatt_kl is null)
             or mv.data -> 'virkestoff_uten_styrke' ?| array(
               select t.fest_id union select jsonb_array_elements_text(coalesce(t.data -> 'salter', '[]'))))
    ) as navn
  ) p
$function$;

CREATE OR REPLACE FUNCTION intern.vis_tall(p_tall numeric)
 RETURNS text
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$ select replace(trim_scale(p_tall)::text, '.', ',') $function$;

CREATE OR REPLACE FUNCTION intern.vokt_auth_bruker()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if tg_op = 'UPDATE' then
    if coalesce(new.email_change, '') <> '' and new.email_change is distinct from old.email_change then
      raise exception 'E-postadressen endres bare av en administrator i Nanomol.' using errcode = '42501';
    end if;
    if lower(new.email) is distinct from lower(old.email)
      and current_setting('nanomol.epostendring', true) is distinct from new.id::text
    then
      raise exception 'E-postadressen endres bare av en administrator i Nanomol.' using errcode = '42501';
    end if;
  end if;

  if coalesce(new.encrypted_password, '') <> ''
    and (tg_op = 'INSERT' or new.encrypted_password is distinct from old.encrypted_password)
    and intern.innloggingsmodus() = 'kode'
    and not intern.er_teknisk_konto(new.id)
  then
    -- Auth gir en ny konto et tilfeldig passord ingen kjenner når den
    -- opprettes uten (Admin-API-et, `createUser`); kontoen blir til uten.
    if tg_op = 'INSERT' then
      new.encrypted_password := '';
    else
      raise exception 'Nanomol bruker ikke passord. Logg inn med en engangskode på e-post.' using errcode = '42501';
    end if;
  end if;

  return new;
end;
$function$;

CREATE OR REPLACE FUNCTION intern.vokt_nokkelutfordring()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if new.challenge_type = 'authentication' then
    return new;
  end if;
  if new.challenge_type is distinct from 'registration'
    or not intern.kan_bruke_tilgangsnokler(new.user_id)
    or not exists (
      select 1 from intern.nokkelregistreringer r
      join auth.users u on u.id = r.bruker_id
      where r.bruker_id = new.user_id
        and r.epost = lower(u.email)
        and r.utloper_kl > now()
    )
  then
    raise exception 'En ny tilgangsnøkkel krever en fersk innlogging i Nanomol.' using errcode = '42501';
  end if;
  return new;
end;
$function$;

CREATE OR REPLACE FUNCTION intern.vokt_ny_kode()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  gjeldende text;
begin
  if new.token_type::text = 'email_change_token_new' then
    return new;
  end if;
  select lower(u.email) into gjeldende from auth.users u where u.id = new.user_id for key share;
  if gjeldende is distinct from lower(new.relates_to) then
    raise exception 'Kontoen har fått en ny e-postadresse.' using errcode = '42501';
  end if;
  return new;
end;
$function$;

CREATE OR REPLACE FUNCTION intern.vokt_ny_tilgangsnokkel()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  adresse text;
  okt uuid;
begin
  select lower(u.email) into adresse from auth.users u where u.id = new.user_id for key share;
  delete from intern.nokkelgodkjenninger g
  where g.bruker_id = new.user_id
    and g.epost = adresse
    and g.nokkel_id = new.credential_id
    and g.utloper_kl > now()
    and not exists (select 1 from auth.webauthn_challenges c where c.id = g.utfordring_id)
    and exists (
      select 1 from auth.sessions s
      where s.id = g.okt_id and s.user_id = new.user_id and (s.not_after is null or s.not_after > now())
    )
  returning g.okt_id into okt;
  if okt is null or not intern.kan_bruke_tilgangsnokler(new.user_id) then
    raise exception 'En ny tilgangsnøkkel krever en fersk innlogging i Nanomol.' using errcode = '42501';
  end if;
  delete from intern.nokkelregistreringer r where r.bruker_id = new.user_id;
  perform set_config('nanomol.nokkelokt', okt::text, true);
  return new;
end;
$function$;
