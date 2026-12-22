-- Hvert fagmiljø har en tilhørende gruppechat (Peder 22.12.2026, #1259).
-- Reglene står i docs/gruppechat.md, «Fagmiljøenes chatter».
--
--  * Chatten er en rad i `grupper` med `hele_fagmiljoet`, én per fagmiljø, så
--    meldingene, reaksjonene, lest-merkingen, sanntiden, varslene på enheten og
--    lagringstiden er de samme som i de andre gruppechattene.
--  * Deltakerne regnes ut av medlemskapene i fagmiljøet ved hvert oppslag
--    (`intern.chatrolle`), ikke kopiert til `gruppemedlemskap`: den som blir
--    medlem, er med i chatten, og den som slutter, er ute, med en gang.
--    Lokale administratorer er moderatorer.
--  * Den er bare en chat. Gruppehjelperne (`grupperolle`, `kan_lese_gruppe`,
--    `kan_moderere_gruppe`, `kan_styre_gruppe`, `mine_lesbare_grupper`) kjenner
--    den ikke, så gruppesiden, invitasjonene, idéene, oppgavene og diskusjonene
--    svarer som for en gruppe som ikke finnes. Chatfunksjonene spør i stedet
--    `kan_lese_gruppechat` og `kan_skrive_i_gruppechat`, som gir det samme som
--    før for de andre gruppene.
--  * Som fagmiljøets samtale i nanomeldingene (#972) leses den bare av
--    medlemmene: en systemarkitekt som ikke er medlem, leser den ikke.
--  * Chatten lages, får navn og arkiveres med fagmiljøet
--    (utløseren `fagmiljoer_chat`).
--
-- Ingen meldinger eller medlemskap endres, og ingen setninger er destruktive.
--
-- Tilbakeføring: en ny migrasjon som fjerner utløseren og arkiverer gruppene
-- med `hele_fagmiljoet`; da står de ikke lenger i lista og kan ikke skrives i.

alter table public.grupper add column hele_fagmiljoet boolean not null default false;

-- validerer-eksisterende-rader: kolonnen er ny og usann i alle radene, så regelen gjelder ingen av dem.
alter table public.grupper add constraint grupper_hele_fagmiljoet check (not hele_fagmiljoet or art = 'fagmiljo');

-- validerer-eksisterende-rader: ingen eksisterende rad har `hele_fagmiljoet`, så den delvise indeksen er tom.
create unique index grupper_hele_fagmiljoet_idx on public.grupper (fagmiljo_id) where hele_fagmiljoet;

comment on column public.grupper.hele_fagmiljoet is
  'Fagmiljøets egen chat (#1259): deltakerne er medlemmene i fagmiljøet, og gruppen er bare en chat. Se docs/gruppechat.md, «Fagmiljøenes chatter».';

create or replace trigger grupper_faste_felter
before update on public.grupper
for each row execute function intern.tilgang_faste_felter('id', 'art', 'fagmiljo_id', 'opprettet_kl', 'hele_fagmiljoet');

-- --- Gruppehjelperne: fagmiljøenes chatter er ikke grupper ------------------------
-- Uendret utenom `not g.hele_fagmiljoet` der systemarkitektene leser alle gruppene.

create or replace function intern.kan_lese_gruppe(gruppe uuid, bruker uuid DEFAULT auth.uid())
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

create or replace function intern.kan_moderere_gruppe(gruppe uuid, bruker uuid DEFAULT auth.uid())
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

create or replace function intern.kan_styre_gruppe(gruppe uuid, bruker uuid DEFAULT auth.uid())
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

create or replace function public.mine_lesbare_grupper()
 RETURNS uuid[]
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select case
    when not intern.har_aktivt_medlemskap((select auth.uid())) then '{}'::uuid[]
    when intern.er_systemarkitekt((select auth.uid())) then
      coalesce((select array_agg(g.id order by g.id) from public.grupper g where not g.hele_fagmiljoet), '{}'::uuid[])
    else coalesce((
      select array_agg(g.id order by g.id)
      from public.grupper g
      join public.gruppemedlemskap m on m.gruppe_id = g.id
      where g.status = 'aktiv'
        and m.bruker_id = (select auth.uid())
        and m.status = 'aktiv'
        and intern.kan_vaere_med_i_gruppe(g, (select auth.uid()))
    ), '{}'::uuid[])
  end
$function$;

-- Fagmiljøets chat har ingen ansvarlige: fagmiljøets administratorer modererer den.
create or replace function intern.kontroller_gruppeansvar()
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

-- Fagmiljøets chat vises med fagmiljøets ikon.
create or replace function intern.gruppesymbol(g public.grupper)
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

create or replace function intern.gruppereferanse(g public.grupper)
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

-- --- Hvem som er med i en chat -----------------------------------------------------

-- Deltakerne i en gruppechat, uten systemarkitektene som ikke selv er med:
-- medlemmene i gruppen, eller i fagmiljøet når chatten er fagmiljøets.
create function intern.chatdeltakere(gruppe uuid)
returns setof uuid
language plpgsql
stable
security definer
set search_path = ''
as $$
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
$$;

revoke all on function intern.chatdeltakere(uuid) from public, anon, authenticated, service_role;

comment on function intern.chatdeltakere(uuid) is
  'Deltakerne i en gruppechat nå: gruppens medlemmer, eller fagmiljøets når chatten er fagmiljøets (#1259).';

-- Rollen i chatten: grupperollen, eller i fagmiljøets chat «moderator» for de
-- lokale administratorene og «medlem» for de andre medlemmene. `null` for den
-- som ikke er med, også en systemarkitekt.
create function intern.chatrolle(gruppe uuid, bruker uuid default auth.uid())
returns text
language plpgsql
stable
security definer
set search_path = ''
as $$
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
$$;

revoke all on function intern.chatrolle(uuid, uuid) from public, anon, authenticated, service_role;

comment on function intern.chatrolle(uuid, uuid) is
  'Rollen i en gruppechat, også i fagmiljøets (#1259); null for den som ikke er med. Se docs/gruppechat.md.';

create function intern.kan_lese_gruppechat(gruppe uuid, bruker uuid default auth.uid())
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $$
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
$$;

revoke all on function intern.kan_lese_gruppechat(uuid, uuid) from public, anon, authenticated, service_role;

create function intern.kan_skrive_i_gruppechat(gruppe uuid, bruker uuid default auth.uid())
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  return exists (select 1 from public.grupper g where g.id = kan_skrive_i_gruppechat.gruppe and g.status = 'aktiv')
    and intern.kan_lese_gruppechat(kan_skrive_i_gruppechat.gruppe, kan_skrive_i_gruppechat.bruker);
end
$$;

revoke all on function intern.kan_skrive_i_gruppechat(uuid, uuid) from public, anon, authenticated, service_role;

comment on function intern.kan_lese_gruppechat(uuid, uuid) is
  'Om brukeren leser chatten: deltakerne (`intern.chatrolle`), og systemarkitektene i alle utenom fagmiljøenes egne.';
comment on function intern.kan_skrive_i_gruppechat(uuid, uuid) is
  'Om brukeren skriver i chatten: den som leser den, så lenge gruppen er aktiv.';

create or replace function intern.kan_moderere_gruppechat(gruppe uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(
    intern.kan_lese_gruppechat(kan_moderere_gruppechat.gruppe)
    and (
      intern.chatrolle(kan_moderere_gruppechat.gruppe) in ('moderator', 'ansvarlig')
      or intern.er_systemarkitekt((select auth.uid()))
    ),
    false
  )
$$;

-- Chattene den innloggede kan lese, til radsikkerheten på `gruppechatter`:
-- gruppene, og chattene til fagmiljøene hen er medlem av.
create or replace function public.mine_lesbare_gruppechatter()
returns uuid[]
language sql
stable
security definer
set search_path = ''
as $$
  select case
    when (select auth.uid()) is null
      or not intern.har_aktivt_medlemskap((select auth.uid()))
      or not intern.gruppechat_aktivert()
    then '{}'::uuid[]
    else public.mine_lesbare_grupper() || coalesce((
      select array_agg(g.id order by g.id)
      from public.grupper g
      where g.hele_fagmiljoet and intern.kan_lese_gruppechat(g.id)
    ), '{}'::uuid[])
  end
$$;

-- --- Chatfunksjonene ---------------------------------------------------------------
-- Uendret utenom at tilgangen spørres med chathjelperne over.

create or replace function intern.krev_gruppechat(gruppe uuid)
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

create or replace function intern.krev_gruppemelding(melding uuid)
 RETURNS public.gruppemeldinger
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

create or replace function intern.varselgruppechat(gruppe uuid)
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

create or replace function intern.gruppemelding_svar(melding uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select intern.gruppemelding_json(m, intern.kan_skrive_i_gruppechat(m.gruppe_id), intern.kan_moderere_gruppechat(m.gruppe_id))
  from public.gruppemeldinger m where m.id = gruppemelding_svar.melding
$function$;

create or replace function intern.las_gruppechat(gruppe uuid, sletting boolean DEFAULT false)
 RETURNS public.gruppechatter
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

create or replace function public.gruppechat_endringer(gruppe uuid, etter bigint, antall integer DEFAULT 200)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  n int := least(greatest(coalesce(gruppechat_endringer.antall, 200), 1), 500);
  kan_bidra boolean;
  kan_moderere boolean;
begin
  perform intern.krev_aktivt_medlemskap();
  perform intern.krev_gruppechat(gruppechat_endringer.gruppe);
  kan_bidra := intern.kan_skrive_i_gruppechat(gruppechat_endringer.gruppe);
  kan_moderere := intern.kan_moderere_gruppechat(gruppechat_endringer.gruppe);
  return (
    with endret as (
      select m.*
      from public.gruppemeldinger m
      where m.gruppe_id = gruppechat_endringer.gruppe
        and m.endring > coalesce(gruppechat_endringer.etter, 0)
        and m.skrevet_kl >= now() - intern.gruppechat_lagringstid()
      order by m.endring
      limit n + 1
    ),
    svar as (
      select * from endret order by endret.endring limit n
    )
    select jsonb_build_object(
      'meldinger', coalesce((
        select jsonb_agg(intern.gruppemelding_json(s, kan_bidra, kan_moderere) order by s.endring) from svar s
      ), '[]'::jsonb),
      'siste_endring', case
        when (select count(*) from endret) > n then (select max(s.endring) from svar s)
        else greatest(
          coalesce((select c.siste_endring from public.gruppechatter c where c.gruppe_id = gruppechat_endringer.gruppe), 0),
          coalesce(gruppechat_endringer.etter, 0)
        )
      end,
      'flere', (select count(*) from endret) > n
    )
  );
end;
$function$;

create or replace function public.slett_gruppemelding(melding uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  aktor uuid := (select auth.uid());
  m public.gruppemeldinger;
  c public.gruppechatter;
begin
  perform intern.krev_aktivt_medlemskap();
  m := intern.krev_gruppemelding(slett_gruppemelding.melding);
  c := intern.las_gruppechat(m.gruppe_id, true);
  m := intern.krev_gruppemelding(slett_gruppemelding.melding);
  if m.slettet_kl is not null then
    return intern.gruppemelding_svar(m.id);
  end if;
  if not ((m.forfatter_id = aktor and intern.kan_skrive_i_gruppechat(m.gruppe_id)) or intern.kan_moderere_gruppechat(m.gruppe_id)) then
    raise exception 'Bare den som skrev meldingen, og moderatorene i gruppen, kan slette den.' using errcode = '42501';
  end if;
  c := intern.neste_gruppechatendring(c.gruppe_id, false);
  update public.gruppemeldinger x
  set tekst = null,
      slettet_kl = now(),
      slettet_av = aktor,
      slettet_som = case when m.forfatter_id is not distinct from aktor then 'forfatter' else 'moderator' end,
      endring = c.siste_endring
  where x.id = m.id;
  delete from public.gruppereaksjoner r where r.melding_id = m.id;
  perform intern.ny_endring_for_gruppesvar(c.gruppe_id, m.id);
  return intern.gruppemelding_svar(m.id);
end;
$function$;

create or replace function public.les_gruppechat(gruppe uuid, for_nr bigint DEFAULT NULL::bigint, antall integer DEFAULT 50)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  n int := least(greatest(coalesce(les_gruppechat.antall, 50), 1), 100);
  frist timestamptz := now() - intern.gruppechat_lagringstid();
  kan_bidra boolean;
  kan_moderere boolean;
begin
  perform intern.krev_aktivt_medlemskap();
  perform intern.krev_gruppechat(les_gruppechat.gruppe);
  if not exists (select 1 from public.gruppechatter c where c.gruppe_id = les_gruppechat.gruppe) then
    insert into public.gruppechatter (gruppe_id) values (les_gruppechat.gruppe) on conflict (gruppe_id) do nothing;
  end if;
  -- Den eldste meldingen står først etter løpenummeret; bare når den er
  -- utgått, låses gruppen for ryddingen.
  if (select m.skrevet_kl from public.gruppemeldinger m where m.gruppe_id = les_gruppechat.gruppe order by m.nr limit 1) < frist then
    perform 1 from public.grupper g where g.id = les_gruppechat.gruppe for share;
    perform 1 from public.gruppechatter c where c.gruppe_id = les_gruppechat.gruppe for update;
    perform intern.slett_utgatte_gruppemeldinger(les_gruppechat.gruppe);
  end if;
  kan_bidra := intern.kan_skrive_i_gruppechat(les_gruppechat.gruppe);
  kan_moderere := intern.kan_moderere_gruppechat(les_gruppechat.gruppe);
  return (
    with side as (
      select m.*
      from public.gruppemeldinger m
      where m.gruppe_id = les_gruppechat.gruppe
        and (les_gruppechat.for_nr is null or m.nr < les_gruppechat.for_nr)
        and m.skrevet_kl >= frist
      order by m.nr desc
      limit n + 1
    )
    select jsonb_build_object(
      'meldinger', coalesce((
        select jsonb_agg(intern.gruppemelding_json(s, kan_bidra, kan_moderere) order by s.nr)
        from (select * from side order by side.nr desc limit n) s
      ), '[]'::jsonb),
      'flere_eldre', (select count(*) from side) > n,
      'siste_endring', coalesce((select c.siste_endring from public.gruppechatter c where c.gruppe_id = les_gruppechat.gruppe), 0),
      'lest_til_nr', coalesce((
        select l.lest_til_nr from public.gruppechat_lest l
        where l.gruppe_id = les_gruppechat.gruppe and l.bruker_id = (select auth.uid())
      ), 0),
      'kan_skrive', kan_bidra,
      'kan_moderere', kan_moderere,
      'lesere', jsonb_build_object(
        'medlemmer', (select count(*) from intern.chatdeltakere(les_gruppechat.gruppe)),
        'systemarkitekter', not exists (select 1 from public.grupper g where g.id = les_gruppechat.gruppe and g.hele_fagmiljoet)
      ),
      'grenser', intern.gruppechat_grenser()
    )
  );
end;
$function$;

create or replace function public.mine_gruppesamtaler()
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select intern.krev_aktivt_medlemskap();
  select coalesce(
    jsonb_agg(
      jsonb_build_object(
        'gruppe', intern.gruppereferanse(s.g),
        'siste_kl', s.siste_kl,
        'uleste', intern.gruppechat_uleste((s.g).id)
      )
      order by s.siste_kl desc nulls last, lower((s.g).navn), (s.g).id
    ),
    '[]'::jsonb
  )
  from (
    select g, (
      select m.skrevet_kl from public.gruppemeldinger m
      where m.gruppe_id = g.id
        and m.slettet_kl is null
        and m.skrevet_kl >= now() - intern.gruppechat_lagringstid()
      order by m.nr desc
      limit 1
    ) as siste_kl
    from public.grupper g
    -- Chatten er på og lesbar (og gruppen ikke arkivert), og den innloggede er
    -- selv med: en systemarkitekt utenfor gruppen eller fagmiljøet får den ikke i lista.
    where g.id = any (public.mine_lesbare_gruppechatter())
      and intern.kan_lese_gruppechat(g.id)
      and intern.chatrolle(g.id) is not null
  ) s
$function$;

create or replace function intern.chatvarselmottakere(slag text, samtale uuid, avsender uuid)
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

-- --- Chatten følger fagmiljøet ------------------------------------------------------

-- Sørger for at fagmiljøet har chatten sin, med fagmiljøets navn (kuttet til
-- gruppenavnets lengde) og status.
create function intern.sikre_fagmiljochat(f public.fagmiljoer)
returns void
language sql
security definer
set search_path = ''
as $$
  insert into public.grupper as g (navn, art, fagmiljo_id, status, hele_fagmiljoet)
  values (rtrim(left(f.navn, 80)), 'fagmiljo', f.id, f.status, true)
  on conflict (fagmiljo_id) where hele_fagmiljoet do update
  set navn = excluded.navn, status = excluded.status, endret_kl = now()
  where (g.navn, g.status) is distinct from (excluded.navn, excluded.status)
$$;

revoke all on function intern.sikre_fagmiljochat(public.fagmiljoer) from public, anon, authenticated, service_role;

create function intern.fagmiljo_chat()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform intern.sikre_fagmiljochat(new);
  return null;
end
$$;

revoke all on function intern.fagmiljo_chat() from public, anon, authenticated, service_role;

create trigger fagmiljoer_chat
after insert or update of navn, status on public.fagmiljoer
for each row execute function intern.fagmiljo_chat();

comment on function intern.sikre_fagmiljochat(public.fagmiljoer) is
  'Lager eller oppdaterer fagmiljøets egen chat (#1259). Kalles av utløseren `fagmiljoer_chat`.';

-- Fagmiljøene som finnes fra før.
do $$
begin
  perform set_config('ousfar.tilgangsgrunn', 'Fagmiljøets chat opprettet (#1259)', true);
  perform intern.sikre_fagmiljochat(f) from public.fagmiljoer f;
  perform set_config('ousfar.tilgangsgrunn', '', true);
end
$$;
