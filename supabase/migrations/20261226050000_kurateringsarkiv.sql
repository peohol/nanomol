-- Arkivet for avsluttede kurateringer (#1284, #1280; Peder 26.12.2026).
--
-- Arbeidsdokumentene og tilstandene i de avsluttede grenene er det største i
-- databasen, leses sjelden og vokser med hver kuratering. Når en avsluttet gren
-- er ryddet (`kuratering.rydd_arbeidshistorikk`), flyttes innholdet til en fil i
-- den private bøtta `kurateringsarkiv`, som ikke teller med i databasens
-- størrelse. Radene, vurderingene, kommentarene, hendelsene og
-- fingeravtrykkene står, og `les` og `les_dokument` viser hvor resten ligger;
-- den som kaller databasen for agentene og appen, fyller inn innholdet
-- (`src/kuratering/arkiv.ts`), så svarene er de samme som før.
--
-- Ingenting tømmes før databasen selv har kontrollert at fila har nøyaktig det
-- innholdet som står i grenen. Nattjobben som flytter
-- (`src/drift/kurateringsarkiv.ts`), har da lest fila tilbake og lagt en
-- kryptert kopi i kopilageret. Avbrytes den, står alt i databasen til neste gang.
-- Beskrevet i docs/kurateringsgrener.md, «Arkivet».

-- --- Bøtta --------------------------------------------------------------------

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('kurateringsarkiv', 'kurateringsarkiv', false, 20971520, array['application/gzip'])
on conflict (id) do update
set public = excluded.public,
    file_size_limit = excluded.file_size_limit,
    allowed_mime_types = excluded.allowed_mime_types;

-- Systemarkitektene leser grenene i appen og kan derfor lese arkivet. Ingen kan
-- skrive i det gjennom appen; agentene når det bare gjennom serveren.
create policy "Systemarkitektene leser kurateringsarkivet"
on storage.objects for select to authenticated
using (bucket_id = 'kurateringsarkiv' and (select public.er_systemarkitekt()));

-- --- Tabellen -----------------------------------------------------------------

create table kuratering.arkiv (
  gren uuid primary key references kuratering.grener (id) on delete cascade,
  infoside uuid not null,
  sha256 text not null,
  sti text not null unique,
  fil_sha256 text not null,
  bytes bigint not null,
  kopi text not null,
  arkivert_kl timestamptz not null default now(),
  constraint arkiv_summer check (sha256 ~ '^[0-9a-f]{64}$' and fil_sha256 ~ '^[0-9a-f]{64}$'),
  constraint arkiv_sti check (sti = gren::text || '/' || sha256 || '.json.gz'),
  constraint arkiv_bytes check (bytes > 0),
  constraint arkiv_kopi check (kopi ~ '^[A-Za-z0-9._-]{1,200}$')
);

comment on table kuratering.arkiv is
  'Avsluttede grener der innholdet er flyttet til bøtta kurateringsarkiv: fila, summene og pakken med den krypterte kopien i kopilageret.';
comment on column kuratering.arkiv.sha256 is 'Summen av teksten i fila, som er kuratering.arkivtekst for grenen da den ble arkivert.';
comment on column kuratering.arkiv.fil_sha256 is 'Summen av den komprimerte fila, slik den ble lest tilbake.';
comment on column kuratering.arkiv.kopi is 'Pakken i kopilageret (arkiv/) som har den krypterte kopien av fila.';

create trigger arkiv_uforanderlig before update or delete on kuratering.arkiv
for each row execute function kuratering.avvis_endring();
create trigger arkiv_ikke_tom before truncate on kuratering.arkiv
for each statement execute function intern.avvis_endring();
alter table kuratering.arkiv enable row level security;
revoke all on kuratering.arkiv from public, anon, authenticated, service_role;

-- --- Radene som mister innholdet ------------------------------------------------

alter table kuratering.dokumenter add column arkivert boolean not null default false;
comment on column kuratering.dokumenter.arkivert is 'Innholdet ligger i arkivet (kuratering.arkiv).';

-- validerer-eksisterende-rader: ingen rader er arkivert, så regelen er den samme som før for dem; tabellen har under 4000 rader
alter table kuratering.dokumenter
  drop constraint dokumenter_fjernet,
  add constraint dokumenter_fjernet check ((innhold is null) = (fjernet_kl is not null or arkivert));

-- validerer-eksisterende-rader: utvider regelen, så alle radene består; tabellen har under 3000 rader
alter table kuratering.grenrevisjoner
  drop constraint grenrevisjoner_tilstand,
  add constraint grenrevisjoner_tilstand check (innhold is not null or teknisk ?| array['tilstand_fjernet', 'arkivert']);

create or replace function kuratering.avvis_endring()
 returns trigger
 language plpgsql
 set search_path to ''
as $function$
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

-- --- Det som arkiveres ----------------------------------------------------------

-- Grenen slik den arkiveres: raden, og alle revisjonene og dokumentene med det
-- innholdet som står. Teksten er fila i arkivet, tegn for tegn, så summen av den
-- kan regnes ut på nytt her før noe tømmes.
create function kuratering.arkivtekst(p_gren uuid)
returns text
language sql
stable
set search_path = ''
set timezone = 'UTC'
as $$
  select jsonb_build_object(
    'format', 1,
    'gren', to_jsonb(g),
    'revisjoner', coalesce((select jsonb_agg(to_jsonb(r) order by r.revisjon) from kuratering.grenrevisjoner r where r.gren = g.id), '[]'::jsonb),
    'dokumenter', coalesce((select jsonb_agg(to_jsonb(d) order by d.id) from kuratering.dokumenter d where d.gren = g.id), '[]'::jsonb)
  )::text
  from kuratering.grener g where g.id = p_gren
$$;

create function kuratering.arkivsum(p_tekst text)
returns text
language sql
immutable
set search_path = ''
as $$ select encode(sha256(convert_to(p_tekst, 'UTF8')), 'hex') $$;

-- Henvisningen `les` og `les_dokument` gir i stedet for innholdet.
create function kuratering.arkivhenvisning(p_gren uuid)
returns jsonb
language sql
stable
set search_path = ''
as $$ select jsonb_build_object('sti', a.sti, 'sha256', a.sha256) from kuratering.arkiv a where a.gren = p_gren $$;

-- Avsluttede og ryddede grener som fortsatt har innhold i databasen.
create view kuratering.arkivering_venter as
select g.id, g.ryddet_kl
from kuratering.grener g
where not kuratering.er_aktiv(g.status)
  and g.ryddet_kl is not null
  and not exists (select 1 from kuratering.arkiv a where a.gren = g.id)
  and (
    exists (select 1 from kuratering.grenrevisjoner r where r.gren = g.id and (r.innhold is not null or r.forhandsvisning is not null))
    or exists (select 1 from kuratering.dokumenter d where d.gren = g.id and d.innhold is not null)
  );

comment on view kuratering.arkivering_venter is
  'Avsluttede, ryddede kurateringsgrener som ikke er arkivert ennå. Bare ID og tidspunkt; ingen fagtekst.';

-- --- Arkiveringen ---------------------------------------------------------------

create function kuratering.arkiver(p_gren uuid, p_sha256 text, p_fil_sha256 text, p_bytes bigint, p_kopi text)
returns boolean
language plpgsql
set search_path = ''
as $$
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
$$;

create or replace function kuratering.dokumentfeil_i_grenen(p_gren kuratering.grener, p_arter text[])
 returns text[]
 language sql
 stable
 set search_path to ''
as $function$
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

create or replace function kuratering.detaljer(p_gren kuratering.grener, p_revisjon integer, p_blind boolean)
 returns jsonb
 language plpgsql
 stable
 set search_path to ''
as $function$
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

create or replace function kuratering.h_les(p_aktor kuratering.aktor, p_data jsonb)
 returns jsonb
 language plpgsql
 stable
 set search_path to ''
as $function$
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

create or replace function kuratering.h_les_dokument(p_aktor kuratering.aktor, p_data jsonb)
 returns jsonb
 language plpgsql
 stable
 set search_path to ''
as $function$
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

revoke all on function kuratering.arkivtekst(uuid) from public, anon, authenticated, service_role;
revoke all on function kuratering.arkivsum(text) from public, anon, authenticated, service_role;
revoke all on function kuratering.arkivhenvisning(uuid) from public, anon, authenticated, service_role;
revoke all on function kuratering.arkiver(uuid, text, text, bigint, text) from public, anon, authenticated, service_role;
revoke all on kuratering.arkivering_venter from public, anon, authenticated, service_role;

-- --- Inngangene for nattjobben -----------------------------------------------------

-- Bare for tjenesterollen (`src/drift/kurateringsarkiv.ts`).

-- Hvordan det står til med arkivet, uten fagtekst: hvor mye som er arkivert og
-- venter, arkiverte grener der fila er borte, og filer uten gren.
create function public.kuratering_arkiv_status()
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'arkivert', (select count(*) from kuratering.arkiv),
    'bytes', (select coalesce(sum(a.bytes), 0) from kuratering.arkiv a),
    'venter', (select count(*) from kuratering.arkivering_venter),
    'uten_fil', (
      select count(*) from kuratering.arkiv a
      where not exists (
        select 1 from storage.objects o
        where o.bucket_id = 'kurateringsarkiv' and o.name = a.sti and (o.metadata ->> 'size')::bigint = a.bytes
      )
    ),
    'uten_gren', (
      select count(*) from storage.objects o
      where o.bucket_id = 'kurateringsarkiv' and not exists (select 1 from kuratering.arkiv a where a.sti = o.name)
    )
  )
$$;

-- De neste grenene som skal arkiveres, de som har ventet lengst først.
create function public.kuratering_arkiv_neste(antall integer)
returns uuid[]
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(array_agg(v.id order by v.ryddet_kl, v.id), '{}')
  from (
    select x.id, x.ryddet_kl from kuratering.arkivering_venter x order by x.ryddet_kl, x.id
    limit least(greatest(coalesce(antall, 1), 1), 100)
  ) v
$$;

-- Teksten som skal arkiveres, og summen av den.
create function public.kuratering_arkiv_tekst(gren uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object('tekst', t.tekst, 'sha256', kuratering.arkivsum(t.tekst))
  from (select kuratering.arkivtekst(kuratering_arkiv_tekst.gren) as tekst) t
$$;

-- Tømmer innholdet når fila er bekreftet. `false` når grenen alt var arkivert med det samme innholdet.
create function public.kuratering_arkiver(gren uuid, sha256 text, fil_sha256 text, bytes bigint, kopi text)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
begin
  return kuratering.arkiver(gren, sha256, fil_sha256, bytes, kopi);
end;
$$;

-- Arkiverte grener som mangler en gyldig kopi i kopilageret: pakken er borte,
-- eller den er kryptert til nøkler som er byttet.
create function public.kuratering_arkiv_uten_kopi(gyldige text[], antall integer)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(jsonb_agg(jsonb_build_object('gren', v.gren, 'sti', v.sti, 'sha256', v.sha256)), '[]'::jsonb)
  from (
    select a.gren, a.sti, a.sha256 from kuratering.arkiv a
    where a.kopi <> all (gyldige)
    order by a.arkivert_kl, a.gren
    limit least(greatest(coalesce(antall, 1), 1), 100)
  ) v
$$;

-- Fører inn den nye pakken for grenene. Bare kopien kan endres.
create function public.kuratering_arkiv_ny_kopi(grener uuid[], kopi text)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  n integer;
begin
  perform set_config('kuratering.arkiverer', 'kopi', true);
  update kuratering.arkiv a set kopi = kuratering_arkiv_ny_kopi.kopi where a.gren = any (grener);
  get diagnostics n = row_count;
  perform set_config('kuratering.arkiverer', '', true);
  return n;
end;
$$;

revoke all on function public.kuratering_arkiv_uten_kopi(text[], integer) from public, anon, authenticated, service_role;
revoke all on function public.kuratering_arkiv_ny_kopi(uuid[], text) from public, anon, authenticated, service_role;
grant execute on function public.kuratering_arkiv_uten_kopi(text[], integer) to service_role;
grant execute on function public.kuratering_arkiv_ny_kopi(uuid[], text) to service_role;
revoke all on function public.kuratering_arkiv_status() from public, anon, authenticated, service_role;
revoke all on function public.kuratering_arkiv_neste(integer) from public, anon, authenticated, service_role;
revoke all on function public.kuratering_arkiv_tekst(uuid) from public, anon, authenticated, service_role;
revoke all on function public.kuratering_arkiver(uuid, text, text, bigint, text) from public, anon, authenticated, service_role;
grant execute on function public.kuratering_arkiv_status() to service_role;
grant execute on function public.kuratering_arkiv_neste(integer) to service_role;
grant execute on function public.kuratering_arkiv_tekst(uuid) to service_role;
grant execute on function public.kuratering_arkiver(uuid, text, text, bigint, text) to service_role;
