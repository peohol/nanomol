-- Reaksjoner og svar i chatten (Issue #976, Peder 15.12.2026): det samme som
-- nanomeldingene har, nå også i gruppechatten og direktemeldingene
-- (docs/gruppechat.md, «Reaksjoner og svar»).
--
--  * Reaksjonene står i `gruppereaksjoner` og `direktereaksjoner`, høyst én
--    av hvert valg per bruker og melding, fra det samme faste utvalget som
--    nanomeldingene (`intern.reaksjonsvalg()`, ett sted for begge). De
--    forsvinner med meldingen (lagringstiden) og når den slettes.
--  * Et svar viser til en melding i den samme samtalen (`svar_til`). Sitatet
--    leses fra originalen slik den er nå: endres eller slettes originalen,
--    får hvert svar sitt eget nye endringsnummer, så åpne klienter henter
--    det nye sitatet uten at et sideskifte hopper over noe. Går
--    originalen ut av lagringstiden, står svaret igjen uten sitat.
--  * Tilgangen er den samme som for å skrive i samtalen: en arkivert gruppe
--    eller en sperret direktesamtale tar ingen nye reaksjoner.
--  * Reaksjonene gir ingen varsler og endrer ikke hva som er lest: de øker
--    bare endringstelleren, ikke løpenummeret, og utløserne for chatvarslene
--    gjelder bare nye meldinger.
--  * Direktereaksjonene er, som meldingene, utenfor sikkerhetskopiene
--    (`UTELATTE_TABELLER` i src/drift/sikkerhetskopi/manifest.ts).
--
-- Forrige versjon av appen kaller `send_gruppemelding` og
-- `send_direktemelding` med tre argumenter; de nye har `svar_til` med
-- standardverdi, så de gamle kallene virker som før, og de nye feltene i
-- svarene overses av den gamle lesingen.
--
-- Tilbakeføring: en ny migrasjon som legger tilbake funksjonene fra
-- 20261117130000_gruppechat.sql og 20261118234500_direktemeldinger.sql og
-- fjerner reaksjonsfunksjonene herfra. Tabellene og kolonnene kan stå; uten
-- funksjonene leses ingenting i dem.

-- --- Reaksjonsvalgene, ett sted ------------------------------------------------------

-- Reaksjonene som kan velges overalt, i rekkefølgen de vises
-- (`REAKSJONER` i src/gruppechat/modell.ts står likt).
create function intern.reaksjonsvalg()
returns text[]
language sql
immutable
set search_path = ''
as $$
  select array['👍', '❤️', '😂', '😮', '😢', '🎉']
$$;

revoke all on function intern.reaksjonsvalg() from public, anon, authenticated, service_role;

-- Nanomeldingene bruker de samme.
create or replace function intern.nanoreaksjonsvalg()
returns text[]
language sql
immutable
set search_path = ''
as $$
  select intern.reaksjonsvalg()
$$;

-- --- Tabellene ---------------------------------------------------------------------------

alter table public.gruppemeldinger
  add column svar_til uuid references public.gruppemeldinger (id) on delete set null;

comment on column public.gruppemeldinger.svar_til is
  'Meldingen i samme gruppe denne svarer på. Blir null når originalen går ut av lagringstiden. Se docs/gruppechat.md.';

create index gruppemeldinger_svar_idx on public.gruppemeldinger (svar_til) where svar_til is not null;

alter table public.direktemeldinger
  add column svar_til uuid references public.direktemeldinger (id) on delete set null;

comment on column public.direktemeldinger.svar_til is
  'Meldingen i samme samtale denne svarer på. Blir null når originalen går ut av lagringstiden. Se docs/gruppechat.md.';

create index direktemeldinger_svar_idx on public.direktemeldinger (svar_til) where svar_til is not null;

create table public.gruppereaksjoner (
  melding_id uuid not null references public.gruppemeldinger (id) on delete cascade,
  bruker_id uuid not null references public.profiles (id) on delete cascade,
  emoji text not null,
  kl timestamptz not null default now(),
  primary key (melding_id, bruker_id, emoji)
);

comment on table public.gruppereaksjoner is
  'Reaksjonene i gruppechatten, høyst én av hvert valg per bruker og melding. Forsvinner med meldingen. Bare gjennom funksjonene. Se docs/gruppechat.md.';

create index gruppereaksjoner_bruker_idx on public.gruppereaksjoner (bruker_id);

create table public.direktereaksjoner (
  melding_id uuid not null references public.direktemeldinger (id) on delete cascade,
  bruker_id uuid not null references public.profiles (id) on delete cascade,
  emoji text not null,
  kl timestamptz not null default now(),
  primary key (melding_id, bruker_id, emoji)
);

comment on table public.direktereaksjoner is
  'Reaksjonene i direktemeldingene, høyst én av hvert valg per bruker og melding. Forsvinner med meldingen. Bare gjennom funksjonene, og bare for de to. Holdes utenfor sikkerhetskopiene.';

create index direktereaksjoner_bruker_idx on public.direktereaksjoner (bruker_id);

alter table public.gruppereaksjoner enable row level security;
alter table public.direktereaksjoner enable row level security;

revoke all on public.gruppereaksjoner, public.direktereaksjoner from anon, authenticated;

-- --- Felles for begge slagene chat ----------------------------------------------------

-- Reaksjonene på en melding slik appen får dem (`Reaksjon` i
-- src/gruppechat/modell.ts): tegnet, antallet, om den innloggede har gitt
-- den, og navnene på de andre i rekkefølgen de kom. `slag` er 'gruppe' eller
-- 'direkte'. Kalleren har kontrollert tilgangen til meldingen.
create function intern.chatreaksjoner_json(slag text, melding uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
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
$$;

revoke all on function intern.chatreaksjoner_json(text, uuid) from public, anon, authenticated, service_role;

-- Sitatet over et svar (`Meldingssvar` i src/gruppechat/modell.ts): hvem som
-- skrev originalen, når (så en åpen klient tar bort sitatet når originalen
-- går ut av lagringstiden), de første tegnene, og om den er slettet.
create function intern.chatsitat_json(id uuid, nr bigint, forfatter uuid, skrevet_kl timestamptz, tekst text, slettet boolean)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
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
$$;

revoke all on function intern.chatsitat_json(uuid, bigint, uuid, timestamptz, text, boolean) from public, anon, authenticated, service_role;

-- Gir reaksjonen eller tar den bort når brukeren alt har gitt den. Kalleren
-- har låst samtalen og kontrollert tilgangen og at meldingen ikke er slettet.
create function intern.veksle_chatreaksjon(slag text, melding uuid, bruker uuid, emoji text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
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
$$;

revoke all on function intern.veksle_chatreaksjon(text, uuid, uuid, text) from public, anon, authenticated, service_role;

-- Avviser en reaksjon som ikke er blant valgene.
create function intern.krev_reaksjonsvalg(emoji text)
returns void
language plpgsql
immutable
set search_path = ''
as $$
begin
  if krev_reaksjonsvalg.emoji is null or not (krev_reaksjonsvalg.emoji = any (intern.reaksjonsvalg())) then
    raise exception 'Reaksjonen kan ikke brukes.' using errcode = '22023';
  end if;
end;
$$;

revoke all on function intern.krev_reaksjonsvalg(text) from public, anon, authenticated, service_role;

-- --- Gruppechatten -------------------------------------------------------------------------

-- Som før, med sitatet og reaksjonene. En slettet melding har ingen av dem.
-- Sitatet bare mens originalen står i samme gruppe innenfor lagringstiden.
create or replace function intern.gruppemelding_json(m public.gruppemeldinger, kan_bidra boolean, kan_moderere boolean)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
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
$$;

-- Sender en melding, som før, og nå eventuelt som svar på en annen i samme
-- gruppe. Et svar på en melding som er slettet eller borte, sendes som en
-- vanlig melding.
drop function public.send_gruppemelding(uuid, uuid, text);

create function public.send_gruppemelding(gruppe uuid, klient_id uuid, tekst text, svar_til uuid default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  aktor uuid := (select auth.uid());
  c public.gruppechatter;
  t text;
  original uuid;
  ny uuid;
begin
  perform intern.krev_aktivt_medlemskap();
  c := intern.las_gruppechat(send_gruppemelding.gruppe);
  if send_gruppemelding.klient_id is null then
    raise exception 'Meldingen mangler klient-ID.' using errcode = '22023';
  end if;
  select m.id into ny from public.gruppemeldinger m
  where m.gruppe_id = c.gruppe_id and m.forfatter_id = aktor and m.klient_id = send_gruppemelding.klient_id;
  if ny is not null then
    return intern.gruppemelding_svar(ny);
  end if;
  t := intern.gyldig_meldingstekst(send_gruppemelding.tekst);
  if (
    select count(*) from public.gruppemeldinger m
    where m.gruppe_id = c.gruppe_id and m.forfatter_id = aktor and m.skrevet_kl > now() - interval '60 seconds'
  ) >= (intern.gruppechat_grenser() ->> 'maks_per_minutt')::int then
    raise exception 'Du sender meldinger for fort. Vent litt og prøv igjen.' using errcode = '54000';
  end if;
  select o.id into original from public.gruppemeldinger o
  where o.id = send_gruppemelding.svar_til
    and o.gruppe_id = c.gruppe_id
    and o.slettet_kl is null
    and o.skrevet_kl >= now() - intern.gruppechat_lagringstid();
  c := intern.neste_gruppechatendring(c.gruppe_id, true);
  insert into public.gruppemeldinger (gruppe_id, nr, forfatter_id, klient_id, tekst, svar_til, endring)
  values (c.gruppe_id, c.siste_nr, aktor, send_gruppemelding.klient_id, t, original, c.siste_endring)
  returning id into ny;
  return intern.gruppemelding_svar(ny);
end;
$$;

revoke all on function public.send_gruppemelding(uuid, uuid, text, uuid) from public, anon;
grant execute on function public.send_gruppemelding(uuid, uuid, text, uuid) to authenticated;

-- Gir hvert svar på meldingen sitt eget, nye endringsnummer, så sitatene
-- følger originalen. Ett nummer per rad: henting av endringer deler sidene
-- etter antall rader og fortsetter etter det høyeste nummeret, så rader med
-- samme nummer kunne blitt hoppet over ved et sideskifte. Kalles med
-- gruppens chatrad låst.
create function intern.ny_endring_for_gruppesvar(gruppe uuid, melding uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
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
$$;

revoke all on function intern.ny_endring_for_gruppesvar(uuid, uuid) from public, anon, authenticated, service_role;

-- Som før; svarene på meldingen får ny endring, så sitatene følger den nye teksten.
create or replace function public.endre_gruppemelding(melding uuid, tekst text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  m public.gruppemeldinger;
  c public.gruppechatter;
  t text;
begin
  perform intern.krev_aktivt_medlemskap();
  m := intern.krev_gruppemelding(endre_gruppemelding.melding);
  c := intern.las_gruppechat(m.gruppe_id);
  m := intern.krev_gruppemelding(endre_gruppemelding.melding);
  if m.forfatter_id is distinct from (select auth.uid()) then
    raise exception 'Bare den som skrev meldingen, kan endre den.' using errcode = '42501';
  end if;
  if m.slettet_kl is not null then
    raise exception 'Meldingen er slettet og kan ikke endres.' using errcode = '55000';
  end if;
  t := intern.gyldig_meldingstekst(endre_gruppemelding.tekst);
  if t is distinct from m.tekst then
    c := intern.neste_gruppechatendring(c.gruppe_id, false);
    update public.gruppemeldinger x
    set tekst = t, redigert_kl = now(), endring = c.siste_endring
    where x.id = m.id;
    perform intern.ny_endring_for_gruppesvar(c.gruppe_id, m.id);
  end if;
  return intern.gruppemelding_svar(m.id);
end;
$$;

-- Som før; reaksjonene fjernes med teksten, og svarene får ny endring, så
-- sitatene viser at originalen er slettet.
create or replace function public.slett_gruppemelding(melding uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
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
  if not ((m.forfatter_id = aktor and intern.kan_bidra_i_gruppe(m.gruppe_id)) or intern.kan_moderere_gruppechat(m.gruppe_id)) then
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
$$;

-- Gir reaksjonen, eller tar den bort når den innloggede alt har gitt den. Den
-- samme retten som for å skrive i gruppen (ikke i en arkivert gruppe), og
-- ikke på en slettet melding. Gir meldingen slik den er etterpå. Påvirker
-- ikke lesingen og gir ingen varsler.
create function public.reager_gruppemelding(melding uuid, emoji text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  m public.gruppemeldinger;
  c public.gruppechatter;
begin
  perform intern.krev_aktivt_medlemskap();
  m := intern.krev_gruppemelding(reager_gruppemelding.melding);
  perform intern.krev_reaksjonsvalg(reager_gruppemelding.emoji);
  c := intern.las_gruppechat(m.gruppe_id);
  m := intern.krev_gruppemelding(reager_gruppemelding.melding);
  if m.slettet_kl is not null then
    raise exception 'Meldingen er slettet.' using errcode = '55000';
  end if;
  perform intern.veksle_chatreaksjon('gruppe', m.id, (select auth.uid()), reager_gruppemelding.emoji);
  c := intern.neste_gruppechatendring(c.gruppe_id, false);
  update public.gruppemeldinger x set endring = c.siste_endring where x.id = m.id;
  return intern.gruppemelding_svar(m.id);
end;
$$;

revoke all on function public.reager_gruppemelding(uuid, text) from public, anon;
grant execute on function public.reager_gruppemelding(uuid, text) to authenticated;

comment on function public.reager_gruppemelding(uuid, text) is
  'Gruppechatten: gir eller tar bort en reaksjon fra det faste utvalget. Se docs/gruppechat.md, «Reaksjoner og svar».';

-- --- Direktemeldingene ---------------------------------------------------------------------

create or replace function intern.direktemelding_json(m public.direktemeldinger, kan_skrive boolean)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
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
$$;

drop function public.send_direktemelding(uuid, uuid, text);

-- Som før, og nå eventuelt som svar på en annen melding i samme samtale. Et
-- svar på en melding som er slettet eller borte, sendes som en vanlig melding.
create function public.send_direktemelding(samtale uuid, klient_id uuid, tekst text, svar_til uuid default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  aktor uuid := intern.krev_direktemeldinger();
  s public.direktesamtaler := intern.krev_direktesamtale(send_direktemelding.samtale, aktor);
  grenser jsonb := intern.direktemelding_grenser();
  t text;
  original uuid;
  ny uuid;
begin
  if send_direktemelding.klient_id is null then
    raise exception 'Meldingen mangler klient-ID.' using errcode = '22023';
  end if;
  -- 0: én om gangen per avsender, før takten telles.
  perform intern.las_direkteavsender(aktor);
  -- En utgått melding gis aldri tilbake: den slettes under før den nye settes inn.
  select m.id into ny from public.direktemeldinger m
  where m.samtale_id = s.id and m.forfatter_id = aktor and m.klient_id = send_direktemelding.klient_id
    and m.skrevet_kl >= now() - intern.direktemelding_lagringstid();
  if ny is not null then
    return intern.direktemelding_svar(ny, aktor);
  end if;
  t := intern.gyldig_meldingstekst(send_direktemelding.tekst);
  if (
    select count(*) from public.direktemeldinger m
    where m.samtale_id = s.id and m.forfatter_id = aktor and m.skrevet_kl > now() - interval '60 seconds'
  ) >= (grenser ->> 'maks_per_minutt')::int
  or (
    select count(*) from public.direktemeldinger m
    where m.forfatter_id = aktor and m.skrevet_kl > now() - interval '60 seconds'
  ) >= (grenser ->> 'maks_per_minutt_totalt')::int then
    raise exception 'Du sender meldinger for fort. Vent litt og prøv igjen.' using errcode = 'PT429';
  end if;
  -- 1 og 2: medlemskapene og begge deltakernes valg; 3: samtalen.
  perform intern.las_direktevilkar(s.bruker_lav, s.bruker_hoy);
  select * into s from public.direktesamtaler x where x.id = s.id for update;
  perform intern.slett_utgatte_direktemeldinger(s.id);
  -- 4: først nå leses medlemskapene, bryterne og blokkeringene.
  perform intern.krev_aktivt_medlemskap();
  perform intern.krev_uten_direktesperre(aktor, intern.direkte_motpart(s, aktor));
  select o.id into original from public.direktemeldinger o
  where o.id = send_direktemelding.svar_til
    and o.samtale_id = s.id
    and o.slettet_kl is null;
  s := intern.neste_direkteendring(s.id, true);
  insert into public.direktemeldinger (samtale_id, nr, forfatter_id, klient_id, tekst, svar_til, endring)
  values (s.id, s.siste_nr, aktor, send_direktemelding.klient_id, t, original, s.siste_endring)
  returning id into ny;
  return intern.direktemelding_svar(ny, aktor);
end;
$$;

-- Gir hvert svar på meldingen sitt eget, nye endringsnummer, så sitatene
-- følger originalen. Ett nummer per rad: henting av endringer deler sidene
-- etter antall rader og fortsetter etter det høyeste nummeret, så rader med
-- samme nummer kunne blitt hoppet over ved et sideskifte. Kalles med
-- samtalens rad låst.
create function intern.ny_endring_for_direktesvar(samtale uuid, melding uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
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
$$;

revoke all on function intern.ny_endring_for_direktesvar(uuid, uuid) from public, anon, authenticated, service_role;

revoke all on function public.send_direktemelding(uuid, uuid, text, uuid) from public, anon;
grant execute on function public.send_direktemelding(uuid, uuid, text, uuid) to authenticated;

-- Som før; svarene på meldingen får ny endring, så sitatene følger den nye teksten.
create or replace function public.endre_direktemelding(melding uuid, tekst text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  aktor uuid := intern.krev_direktemeldinger();
  m public.direktemeldinger := intern.krev_direktemelding(endre_direktemelding.melding, aktor);
  s public.direktesamtaler;
  t text;
begin
  if m.forfatter_id is distinct from aktor then
    raise exception 'Bare den som skrev meldingen, kan endre den.' using errcode = '42501';
  end if;
  t := intern.gyldig_meldingstekst(endre_direktemelding.tekst);
  s := intern.krev_direktesamtale(m.samtale_id, aktor);
  perform intern.las_direktevilkar(s.bruker_lav, s.bruker_hoy);
  select * into s from public.direktesamtaler x where x.id = s.id for update;
  m := intern.krev_direktemelding(endre_direktemelding.melding, aktor);
  if m.slettet_kl is not null then
    raise exception 'Meldingen er slettet og kan ikke endres.' using errcode = 'PT409';
  end if;
  perform intern.krev_aktivt_medlemskap();
  perform intern.krev_uten_direktesperre(aktor, intern.direkte_motpart(s, aktor));
  if t is distinct from m.tekst then
    s := intern.neste_direkteendring(s.id, false);
    update public.direktemeldinger x
    set tekst = t, redigert_kl = now(), endring = s.siste_endring
    where x.id = m.id;
    perform intern.ny_endring_for_direktesvar(s.id, m.id);
  end if;
  return intern.direktemelding_svar(m.id, aktor);
end;
$$;

-- Som før; reaksjonene fjernes med teksten, og svarene får ny endring.
create or replace function public.slett_direktemelding(melding uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  aktor uuid := intern.krev_direktemeldinger();
  m public.direktemeldinger := intern.krev_direktemelding(slett_direktemelding.melding, aktor);
  s public.direktesamtaler;
begin
  select * into s from public.direktesamtaler x where x.id = m.samtale_id for update;
  m := intern.krev_direktemelding(slett_direktemelding.melding, aktor);
  if m.slettet_kl is null then
    s := intern.neste_direkteendring(s.id, false);
    update public.direktemeldinger x
    set tekst = null,
        slettet_kl = now(),
        slettet_som = case when m.forfatter_id is not distinct from aktor then 'forfatter' else 'motpart' end,
        endring = s.siste_endring
    where x.id = m.id;
    delete from public.direktereaksjoner r where r.melding_id = m.id;
    perform intern.ny_endring_for_direktesvar(s.id, m.id);
  end if;
  return intern.direktemelding_svar(m.id, aktor);
end;
$$;

-- Gir reaksjonen, eller tar den bort når den innloggede alt har gitt den.
-- Bare så lenge det kan skrives i samtalen (som `endre_direktemelding`), og
-- ikke på en slettet melding. Påvirker ikke lesingen og gir ingen varsler.
create function public.reager_direktemelding(melding uuid, emoji text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  aktor uuid := intern.krev_direktemeldinger();
  m public.direktemeldinger := intern.krev_direktemelding(reager_direktemelding.melding, aktor);
  s public.direktesamtaler;
begin
  perform intern.krev_reaksjonsvalg(reager_direktemelding.emoji);
  s := intern.krev_direktesamtale(m.samtale_id, aktor);
  perform intern.las_direktevilkar(s.bruker_lav, s.bruker_hoy);
  select * into s from public.direktesamtaler x where x.id = s.id for update;
  m := intern.krev_direktemelding(reager_direktemelding.melding, aktor);
  if m.slettet_kl is not null then
    raise exception 'Meldingen er slettet.' using errcode = 'PT409';
  end if;
  perform intern.krev_aktivt_medlemskap();
  perform intern.krev_uten_direktesperre(aktor, intern.direkte_motpart(s, aktor));
  perform intern.veksle_chatreaksjon('direkte', m.id, aktor, reager_direktemelding.emoji);
  s := intern.neste_direkteendring(s.id, false);
  update public.direktemeldinger x set endring = s.siste_endring where x.id = m.id;
  return intern.direktemelding_svar(m.id, aktor);
end;
$$;

revoke all on function public.reager_direktemelding(uuid, text) from public, anon;
grant execute on function public.reager_direktemelding(uuid, text) to authenticated;

comment on function public.reager_direktemelding(uuid, text) is
  'Direktemeldingene: gir eller tar bort en reaksjon fra det faste utvalget. Se docs/gruppechat.md, «Reaksjoner og svar».';
