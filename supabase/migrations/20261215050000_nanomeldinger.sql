-- Nanomeldinger (Issue #972, docs/nanomeldinger.md): den åpne, løpende og
-- forgjengelige meldingstråden på forsiden. To samtaler for hver bruker: den
-- lokale i fagmiljøet hen arbeider i, og den nasjonale («Hele Nanomol»).
--
--  * `nanosamtaler` har én rad per samtale: låsen skrivingene tar, og
--    dørklokken sanntiden lytter på. Den har ingen tekst og ingen avsender.
--    Raden uten fagmiljø er den nasjonale; de lokale lages første gang noen
--    åpner dem.
--  * Meldingene (`nanomeldinger`), reaksjonene (`nanoreaksjoner`) og
--    lesingen (`nanolest`) når nettleseren bare gjennom funksjonene.
--  * Tilgangen regnes ut på nytt ved hvert kall. Den lokale samtalen leses
--    bare av aktive medlemmer i fagmiljøet (`intern.er_eget_medlem_i`, uten
--    unntak for systemarkitekter), den nasjonale av alle med aktivt
--    medlemskap. Den som mister medlemskapet, mister alt med en gang.
--  * Levetiden er 168 timer fra publiseringen (Peder 15.12.2026, #972). En
--    melding eldre enn det leses aldri ut, og raden slettes under samtalens
--    lås ved neste skriving, hver time av databasen selv og i den nattlige
--    kontrollen. Redigering forlenger ikke levetiden.
--  * Slettingen er hard: ingen plassholder, og reaksjonene og henvisningene
--    fra svar forsvinner med meldingen. `siste_sletting` sier til klientene
--    at noe er borte, så de fjerner det uten å vente på levetiden.
--  * Lesingen er en mengde løpenumre per bruker og samtale, ikke et
--    vannmerke: å se den nyeste meldingen gjør ikke eldre, usette meldinger
--    lest.
--  * Meldingsteksten skrives aldri i tilgangsloggen, i feilmeldinger eller i
--    varsler. Tabellene har ingen loggutløser, og nanomeldingene gir ingen
--    varsler av noe slag.
--  * Innholdet holdes utenfor sikkerhetskopiene (`UTELATTE_TABELLER` i
--    src/drift/sikkerhetskopi/manifest.ts).
--
-- Ingen eksisterende data endres. Eldre appversjoner kjenner ikke
-- funksjonene og merker ingenting.
--
-- Tilbakeføring: en ny migrasjon som fjerner den planlagte jobben
-- `nanomeldinger-rydd`, leseregelen «Innloggede ser forfatterne av
-- nanomeldingene de leser» på `profiles`, `nanosamtaler` fra publikasjonen
-- `supabase_realtime` og funksjonene herfra. Tabellene kan stå; uten
-- funksjonene leses ingenting i dem.

-- --- Tabellene ------------------------------------------------------------------

create table public.nanosamtaler (
  id uuid primary key default gen_random_uuid(),
  -- Null: den nasjonale samtalen.
  fagmiljo_id uuid references public.fagmiljoer (id) on delete cascade,
  -- Det høyeste løpenummeret som er gitt i samtalen.
  siste_nr bigint not null default 0,
  -- Samtalens endringsteller: økes ved hver ny melding, endring, reaksjon og sletting.
  siste_endring bigint not null default 0,
  -- Endringstelleren da en melding sist ble slettet for hånd (ikke av levetiden).
  siste_sletting bigint not null default 0,
  endret_kl timestamptz not null default now(),
  constraint nanosamtaler_tellere check (
    siste_nr >= 0 and siste_endring >= siste_nr and siste_sletting between 0 and siste_endring
  )
);

comment on table public.nanosamtaler is
  'Nanomeldinger: én rad per samtale (uten fagmiljø: den nasjonale): låsen skrivingene tar, og dørklokken sanntiden lytter på. Ingen tekst. Se docs/nanomeldinger.md.';

-- Én samtale per fagmiljø, og én nasjonal.
create unique index nanosamtaler_fagmiljo_idx on public.nanosamtaler (fagmiljo_id) nulls not distinct;

create table public.nanomeldinger (
  id uuid primary key default gen_random_uuid(),
  samtale_id uuid not null references public.nanosamtaler (id) on delete cascade,
  nr bigint not null,
  forfatter_id uuid references public.profiles (id) on delete set null,
  -- Tilhørigheten den nasjonale samtalen viser: fagmiljøet forfatteren
  -- arbeidet i (eller hørte hjemme i) da meldingen ble publisert.
  fagmiljo_id uuid references public.fagmiljoer (id) on delete set null,
  -- Fra nettleseren: samme ID på nytt gir den samme meldingen.
  klient_id uuid not null,
  -- Ren tekst på én linje. Formateringen står for seg i `format`.
  tekst text not null,
  -- Spenn i teksten, i Unicode-kodepunkter: [{"t": "f"|"k"|"s"|"l", "fra", "til", "url"?}].
  format jsonb not null default '[]'::jsonb,
  -- Meldingen denne svarer på. Forsvinner med originalen.
  svar_til uuid references public.nanomeldinger (id) on delete set null,
  skrevet_kl timestamptz not null default now(),
  redigert_kl timestamptz,
  endring bigint not null,
  constraint nanomeldinger_nr check (nr >= 1 and endring >= nr),
  constraint nanomeldinger_tekst check (char_length(tekst) between 1 and 280),
  constraint nanomeldinger_format check (jsonb_typeof(format) = 'array'),
  constraint nanomeldinger_nr_unik unique (samtale_id, nr)
);

comment on table public.nanomeldinger is
  'Nanomeldinger: meldingene. Leses og skrives bare gjennom funksjonene. Slettes helt 168 timer etter publiseringen (Peder 15.12.2026). Holdes utenfor sikkerhetskopiene. Se docs/nanomeldinger.md.';

-- Endringene siden et tidspunkt (`nanomeldinger_endringer`).
create index nanomeldinger_endring_idx on public.nanomeldinger (samtale_id, endring);
-- Dobbeltinnsending gir den samme meldingen.
create unique index nanomeldinger_klient_idx on public.nanomeldinger (samtale_id, forfatter_id, klient_id);
-- Takten: de nye meldingene til én bruker, og fremmednøkkelen til profilene.
create index nanomeldinger_forfatter_idx on public.nanomeldinger (forfatter_id, skrevet_kl) where forfatter_id is not null;
-- Levetiden.
create index nanomeldinger_skrevet_idx on public.nanomeldinger (skrevet_kl);
-- Svarene på en melding, når den endres eller slettes.
create index nanomeldinger_svar_idx on public.nanomeldinger (svar_til) where svar_til is not null;
create index nanomeldinger_fagmiljo_idx on public.nanomeldinger (fagmiljo_id) where fagmiljo_id is not null;

create table public.nanoreaksjoner (
  melding_id uuid not null references public.nanomeldinger (id) on delete cascade,
  bruker_id uuid not null references public.profiles (id) on delete cascade,
  emoji text not null,
  kl timestamptz not null default now(),
  primary key (melding_id, bruker_id, emoji)
);

comment on table public.nanoreaksjoner is
  'Nanomeldinger: reaksjonene, høyst én av hvert valg per bruker og melding. Forsvinner med meldingen. Bare gjennom funksjonene.';

create index nanoreaksjoner_bruker_idx on public.nanoreaksjoner (bruker_id);

create table public.nanolest (
  samtale_id uuid not null references public.nanosamtaler (id) on delete cascade,
  bruker_id uuid not null references public.profiles (id) on delete cascade,
  -- Løpenumrene brukeren har sett.
  lest int8multirange not null default '{}'::int8multirange,
  primary key (samtale_id, bruker_id)
);

comment on table public.nanolest is
  'Nanomeldinger: hvilke meldinger hver bruker har sett i hver samtale, til tallet på uleste. Bare gjennom funksjonene.';

create index nanolest_bruker_idx on public.nanolest (bruker_id);

alter table public.nanosamtaler enable row level security;
alter table public.nanomeldinger enable row level security;
alter table public.nanoreaksjoner enable row level security;
alter table public.nanolest enable row level security;

-- Nettleseren leser og skriver meldingene, reaksjonene og lesingen bare
-- gjennom funksjonene; samtaleradene kan den lese (under).
revoke all on public.nanosamtaler, public.nanomeldinger, public.nanoreaksjoner, public.nanolest from anon, authenticated;

-- Den nasjonale samtalen finnes fra starten.
insert into public.nanosamtaler (fagmiljo_id) values (null);

-- --- Grensene ---------------------------------------------------------------------

-- Hvor lenge en melding står: 168 timer fra publiseringen (Peder 15.12.2026).
create function intern.nanomeldinger_levetid()
returns interval
language sql
immutable
set search_path = ''
as $$
  select interval '168 hours'
$$;

revoke all on function intern.nanomeldinger_levetid() from public, anon, authenticated, service_role;

comment on function intern.nanomeldinger_levetid() is
  'Nanomeldinger eldre enn dette slettes helt (168 timer, Peder 15.12.2026, #972). Se docs/nanomeldinger.md, «Levetiden».';

-- Reaksjonene som kan velges, i rekkefølgen de vises.
create function intern.nanoreaksjonsvalg()
returns text[]
language sql
immutable
set search_path = ''
as $$
  select array['👍', '❤️', '😂', '😮', '😢', '🎉']
$$;

revoke all on function intern.nanoreaksjonsvalg() from public, anon, authenticated, service_role;

-- Grensene databasen håndhever, og som `apne_nanomeldinger` gir appen
-- (`NANOGRENSER` i src/nanomeldinger/modell.ts står likt).
create function intern.nano_grenser()
returns jsonb
language sql
immutable
set search_path = ''
as $$
  select jsonb_build_object(
    'maks_tegn', 280,
    'maks_per_minutt', 10,
    'redigering_sekunder', 900,
    'levetid_sekunder', extract(epoch from intern.nanomeldinger_levetid())::bigint,
    'reaksjoner', to_jsonb(intern.nanoreaksjonsvalg())
  )
$$;

revoke all on function intern.nano_grenser() from public, anon, authenticated, service_role;

-- --- Tilgangen --------------------------------------------------------------------

-- Om brukeren leser samtalen nå: den nasjonale med aktivt medlemskap (eller
-- som systemarkitekt, som modererer den), en lokal bare som aktivt medlem av
-- fagmiljøet. En systemarkitekt som ser på et fagmiljø uten å være medlem,
-- leser ikke den lokale samtalen der.
create function intern.kan_lese_nanosamtale(samtale uuid, bruker uuid default auth.uid())
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select kan_lese_nanosamtale.samtale is not null and kan_lese_nanosamtale.bruker is not null and exists (
    select 1 from public.nanosamtaler c
    where c.id = kan_lese_nanosamtale.samtale
      and case
        when c.fagmiljo_id is null then intern.har_aktivt_medlemskap(kan_lese_nanosamtale.bruker)
        else intern.er_eget_medlem_i(c.fagmiljo_id, kan_lese_nanosamtale.bruker)
      end
  )
$$;

revoke all on function intern.kan_lese_nanosamtale(uuid, uuid) from public, anon, authenticated, service_role;

-- Om den innloggede kan slette andres meldinger i samtalen nå:
-- systemarkitektene i den nasjonale, de lokale administratorene i sitt eget
-- fagmiljø i den lokale.
create function intern.kan_moderere_nanosamtale(samtale uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.nanosamtaler c
    where c.id = kan_moderere_nanosamtale.samtale
      and case
        when c.fagmiljo_id is null then intern.er_systemarkitekt((select auth.uid()))
        else intern.er_eget_medlem_i(c.fagmiljo_id, (select auth.uid()))
          and intern.er_lokal_admin_i(c.fagmiljo_id, (select auth.uid()))
      end
  )
$$;

revoke all on function intern.kan_moderere_nanosamtale(uuid) from public, anon, authenticated, service_role;

-- Samtalene den innloggede leser nå. Brukes av radsikkerheten på
-- `nanosamtaler`, og dermed av sanntiden, for hver hendelse.
create function public.mine_nanosamtaler()
returns uuid[]
language sql
stable
security definer
set search_path = ''
as $$
  select case
    when not intern.har_aktivt_medlemskap((select auth.uid())) then '{}'::uuid[]
    else coalesce((
      select array_agg(c.id order by c.id)
      from public.nanosamtaler c
      where intern.kan_lese_nanosamtale(c.id, (select auth.uid()))
    ), '{}'::uuid[])
  end
$$;

revoke all on function public.mine_nanosamtaler() from public, anon, authenticated, service_role;
grant execute on function public.mine_nanosamtaler() to authenticated;

comment on function public.mine_nanosamtaler() is
  'Nanomeldinger: samtalene den innloggede leser nå (den nasjonale, og de lokale i egne fagmiljøer). Brukes av radsikkerheten. Se docs/nanomeldinger.md.';

grant select on public.nanosamtaler to authenticated;

create policy "Den som leser samtalen, ser samtaleraden" on public.nanosamtaler
for select
to authenticated
using (id = any ((select public.mine_nanosamtaler())::uuid[]));

-- Som på de andre tabellene nettleseren når (P2.0, 20261114103000).
create policy aktivt_medlemskap on public.nanosamtaler as restrictive for all to authenticated
using ((select public.har_aktivt_medlemskap()))
with check ((select public.har_aktivt_medlemskap()));

-- Krever at den innloggede leser samtalen nå. Det samme svaret for en samtale
-- som ikke finnes og en den innloggede ikke leser.
create function intern.krev_nanosamtale(samtale uuid)
returns void
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform intern.krev_aktivt_medlemskap();
  if not intern.kan_lese_nanosamtale(krev_nanosamtale.samtale, (select auth.uid())) then
    raise exception 'Samtalen finnes ikke, eller du har ikke tilgang til den.' using errcode = '42501';
  end if;
end;
$$;

revoke all on function intern.krev_nanosamtale(uuid) from public, anon, authenticated, service_role;

-- Samtaleraden, låst for endring, etter at tilgangen er kontrollert. Rydder
-- de utgåtte meldingene i samtalen.
create function intern.las_nanosamtale(samtale uuid)
returns public.nanosamtaler
language plpgsql
security definer
set search_path = ''
as $$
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
$$;

revoke all on function intern.las_nanosamtale(uuid) from public, anon, authenticated, service_role;

-- Meldingen, når den innloggede leser samtalen den står i og den ikke er
-- utgått. Ellers det samme svaret som for en melding som ikke finnes.
create function intern.krev_nanomelding(melding uuid)
returns public.nanomeldinger
language plpgsql
stable
security definer
set search_path = ''
as $$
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
$$;

revoke all on function intern.krev_nanomelding(uuid) from public, anon, authenticated, service_role;

-- Øker samtalens endringsteller (og løpenummeret for en ny melding) og gir
-- den nye samtaleraden. Kalles med raden låst.
create function intern.neste_nanoendring(samtale uuid, ny_melding boolean default false, sletting boolean default false)
returns public.nanosamtaler
language sql
security definer
set search_path = ''
as $$
  update public.nanosamtaler c
  set siste_nr = c.siste_nr + case when neste_nanoendring.ny_melding then 1 else 0 end,
      siste_endring = c.siste_endring + 1,
      siste_sletting = case when neste_nanoendring.sletting then c.siste_endring + 1 else c.siste_sletting end,
      endret_kl = now()
  where c.id = neste_nanoendring.samtale
  returning c.*
$$;

revoke all on function intern.neste_nanoendring(uuid, boolean, boolean) from public, anon, authenticated, service_role;

-- --- Vaktene ------------------------------------------------------------------------

-- Teksten som lagres: én linje, uten tomrom først og sist, uten styretegn og
-- innenfor grensen. Teksten endres ikke her (spennene i `format` peker inn i
-- den); appen gjør linjeskift om til mellomrom før sendingen. Så
-- fødselsnumrene (grunnmuren). Teksten tas aldri med i feilmeldingen.
create function intern.gyldig_nanotekst(tekst text)
returns text
language plpgsql
immutable
set search_path = ''
as $$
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
$$;

revoke all on function intern.gyldig_nanotekst(text) from public, anon, authenticated, service_role;

-- Formateringen som lagres: høyst 40 spenn innenfor teksten, bare fet (f),
-- kursiv (k), gjennomstreking (s) og lenke (l), og lenker bare til http og
-- https. Alt annet i spennene kastes, så ingenting uventet lagres.
create function intern.gyldig_nanoformat(format jsonb, lengde integer)
returns jsonb
language plpgsql
immutable
set search_path = ''
as $$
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
$$;

revoke all on function intern.gyldig_nanoformat(jsonb, integer) from public, anon, authenticated, service_role;

-- Fagmiljøet en ny melding i den nasjonale samtalen vises med: det
-- brukeren arbeider i når hen selv er medlem der, ellers primærfagmiljøet,
-- ellers et annet eget. Andre medlemskap vises ikke. Null uten egne
-- medlemskap (en systemarkitekt uten).
create function intern.nanotilhorighet(bruker uuid)
returns uuid
language sql
stable
security definer
set search_path = ''
as $$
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
$$;

revoke all on function intern.nanotilhorighet(uuid) from public, anon, authenticated, service_role;

-- --- Formen på svarene ----------------------------------------------------------------

-- De uleste i samtalen for den innloggede: meldingene fra andre som ikke er
-- sett, uten de utgåtte. `uleste` er løpenumrene (de 500 nyeste, stigende),
-- `uleste_antall` alle.
create function intern.nano_uleste(samtale uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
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
$$;

revoke all on function intern.nano_uleste(uuid) from public, anon, authenticated, service_role;

-- Én melding slik appen får den (`Nanomelding` i src/nanomeldinger/modell.ts).
-- `nasjonal` og `kan_moderere` regnes ut én gang av kalleren. Fagmiljøet
-- følger bare med i den nasjonale samtalen. Henvisningen til meldingen det
-- svares på, leses fra originalen slik den er nå, og bare mens den lever; en
-- endret original gir derfor aldri gammel tekst i sitatet. `klient_id` bare
-- på egne meldinger.
create function intern.nanomelding_json(m public.nanomeldinger, nasjonal boolean, kan_moderere boolean)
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
$$;

revoke all on function intern.nanomelding_json(public.nanomeldinger, boolean, boolean) from public, anon, authenticated, service_role;

-- Meldingen etter en skriving, med den innloggedes rett i samtalen nå.
create function intern.nanomelding_svar(melding uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select intern.nanomelding_json(
    m,
    (select c.fagmiljo_id is null from public.nanosamtaler c where c.id = m.samtale_id),
    intern.kan_moderere_nanosamtale(m.samtale_id)
  )
  from public.nanomeldinger m where m.id = nanomelding_svar.melding
$$;

revoke all on function intern.nanomelding_svar(uuid) from public, anon, authenticated, service_role;

-- En side av samtalen: meldingene før `for_nr` (uten: de nyeste), høyst
-- `antall`, stigende etter `nr`, med de uleste. Kalleren har kontrollert
-- tilgangen. Alt leses i én spørring, så `siste_endring` og meldingene
-- stemmer med hverandre.
create function intern.nanoside(samtale uuid, for_nr bigint, antall integer)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  with c as (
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
$$;

revoke all on function intern.nanoside(uuid, bigint, integer) from public, anon, authenticated, service_role;

-- --- Lesingen ----------------------------------------------------------------------------

-- Det forsiden trenger for å åpne nanomeldingene: den lokale samtalen i
-- fagmiljøet den innloggede arbeider i (null når hen ikke selv er medlem
-- der), fagmiljøet, den nasjonale samtalen, grensene og serverens klokke.
-- Lager den lokale samtaleraden når den mangler, så sanntiden har noe å
-- lytte på.
create function public.apne_nanomeldinger(antall integer default 40)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  aktor uuid := (select auth.uid());
  f uuid;
  lokal uuid;
  nasjonal uuid;
begin
  perform intern.krev_aktivt_medlemskap();
  if aktor is null then
    raise exception 'Samtalen finnes ikke, eller du har ikke tilgang til den.' using errcode = '42501';
  end if;
  f := intern.arbeidsfagmiljo(aktor);
  if f is not null and intern.er_eget_medlem_i(f, aktor) then
    select c.id into lokal from public.nanosamtaler c where c.fagmiljo_id = f;
    if lokal is null then
      insert into public.nanosamtaler (fagmiljo_id) values (f) on conflict (fagmiljo_id) do nothing;
      select c.id into lokal from public.nanosamtaler c where c.fagmiljo_id = f;
    end if;
  end if;
  select c.id into nasjonal from public.nanosamtaler c where c.fagmiljo_id is null;
  return jsonb_build_object(
    'fagmiljo', (select jsonb_build_object('id', x.id, 'navn', x.navn, 'ikon', x.ikon) from public.fagmiljoer x where x.id = f),
    'lokal', case when lokal is not null then intern.nanoside(lokal, null, apne_nanomeldinger.antall) end,
    'nasjonal', intern.nanoside(nasjonal, null, apne_nanomeldinger.antall),
    'grenser', intern.nano_grenser(),
    'tid', clock_timestamp()
  );
end;
$$;

-- Eldre meldinger i samtalen: de før `for_nr` (uten: de nyeste).
create function public.les_nanomeldinger(samtale uuid, for_nr bigint default null, antall integer default 40)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform intern.krev_aktivt_medlemskap();
  perform intern.krev_nanosamtale(les_nanomeldinger.samtale);
  return intern.nanoside(les_nanomeldinger.samtale, les_nanomeldinger.for_nr, les_nanomeldinger.antall)
    || jsonb_build_object('tid', clock_timestamp());
end;
$$;

-- Det som er nytt i én samtale siden endringstelleren `etter`, for
-- meldingene fra og med `fra_nr` (den eldste klienten har hentet; uten: alle).
-- `levende` er løpenumrene som fortsatt finnes, når noe er slettet siden
-- `etter`; klienten fjerner resten. Er det mer enn 200 endringer, er `forny`
-- sann, og klienten henter samtalen på nytt. Kalleren har kontrollert
-- tilgangen. Én spørring, som over.
create function intern.nanoendringer(samtale uuid, etter bigint, fra_nr bigint)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  with c as (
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
$$;

revoke all on function intern.nanoendringer(uuid, bigint, bigint) from public, anon, authenticated, service_role;

-- Det som er nytt i samtalene klienten har åpne, i ett kall:
-- `tilstand` er [{"samtale", "etter", "fra_nr"}], høyst fire. En samtale den
-- innloggede ikke (lenger) leser, eller som ikke finnes, svarer bare
-- `tilgang: false`, så klienten tømmer den.
create function public.nanomeldinger_endringer(tilstand jsonb)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  e jsonb;
  s uuid;
  svar jsonb := '[]'::jsonb;
begin
  perform intern.krev_aktivt_medlemskap();
  if (select auth.uid()) is null then
    raise exception 'Samtalen finnes ikke, eller du har ikke tilgang til den.' using errcode = '42501';
  end if;
  if jsonb_typeof(coalesce(nanomeldinger_endringer.tilstand, 'null'::jsonb)) <> 'array'
    or jsonb_array_length(nanomeldinger_endringer.tilstand) > 4
  then
    raise exception 'Ugyldig tilstand.' using errcode = '22023';
  end if;
  for e in select x from jsonb_array_elements(nanomeldinger_endringer.tilstand) x loop
    if jsonb_typeof(e) <> 'object'
      or coalesce(e ->> 'samtale', '') !~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'
      or coalesce(e ->> 'etter', '0') !~ '^[0-9]{1,15}$'
      or coalesce(e ->> 'fra_nr', '0') !~ '^[0-9]{1,15}$'
    then
      raise exception 'Ugyldig tilstand.' using errcode = '22023';
    end if;
    s := (e ->> 'samtale')::uuid;
    if intern.kan_lese_nanosamtale(s, (select auth.uid())) then
      svar := svar || jsonb_build_array(intern.nanoendringer(s, (e ->> 'etter')::bigint, (e ->> 'fra_nr')::bigint));
    else
      svar := svar || jsonb_build_array(jsonb_build_object('samtale', s, 'tilgang', false));
    end if;
  end loop;
  return jsonb_build_object('samtaler', svar, 'tid', clock_timestamp());
end;
$$;

-- --- Skrivingen --------------------------------------------------------------------------

-- Sender en melding. Samme `klient_id` fra samme bruker i samme samtale gir
-- den samme meldingen tilbake, uten vaktene og uten å telle i takten. Et
-- svar på en melding som er borte, sendes som en vanlig melding.
create function public.send_nanomelding(
  samtale uuid,
  klient_id uuid,
  tekst text,
  format jsonb default '[]'::jsonb,
  svar_til uuid default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  aktor uuid := (select auth.uid());
  c public.nanosamtaler;
  t text;
  f jsonb;
  original uuid;
  ny uuid;
begin
  perform intern.krev_aktivt_medlemskap();
  c := intern.las_nanosamtale(send_nanomelding.samtale);
  if send_nanomelding.klient_id is null then
    raise exception 'Meldingen mangler klient-ID.' using errcode = '22023';
  end if;
  select m.id into ny from public.nanomeldinger m
  where m.samtale_id = c.id and m.forfatter_id = aktor and m.klient_id = send_nanomelding.klient_id;
  if ny is not null then
    return intern.nanomelding_svar(ny);
  end if;
  t := intern.gyldig_nanotekst(send_nanomelding.tekst);
  f := intern.gyldig_nanoformat(send_nanomelding.format, char_length(t));
  -- Takten gjelder brukeren, på tvers av samtalene.
  if (
    select count(*) from public.nanomeldinger m
    where m.forfatter_id = aktor and m.skrevet_kl > now() - interval '60 seconds'
  ) >= (intern.nano_grenser() ->> 'maks_per_minutt')::int then
    raise exception 'Du sender meldinger for fort. Vent litt og prøv igjen.' using errcode = '54000';
  end if;
  select o.id into original from public.nanomeldinger o
  where o.id = send_nanomelding.svar_til and o.samtale_id = c.id;
  c := intern.neste_nanoendring(c.id, ny_melding => true);
  insert into public.nanomeldinger (samtale_id, nr, forfatter_id, fagmiljo_id, klient_id, tekst, format, svar_til, endring)
  values (c.id, c.siste_nr, aktor, intern.nanotilhorighet(aktor), send_nanomelding.klient_id, t, f, original, c.siste_endring)
  returning id into ny;
  return intern.nanomelding_svar(ny);
end;
$$;

-- Erstatter teksten i en egen melding de første 15 minuttene. Den gamle
-- teksten lagres ikke, og levetiden regnes fortsatt fra publiseringen.
-- Svarene på meldingen får ny endring, så sitatene følger den nye teksten.
-- Uendret tekst gir meldingen som den er.
create function public.endre_nanomelding(melding uuid, tekst text, format jsonb default '[]'::jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  m public.nanomeldinger;
  c public.nanosamtaler;
  t text;
  f jsonb;
begin
  perform intern.krev_aktivt_medlemskap();
  m := intern.krev_nanomelding(endre_nanomelding.melding);
  c := intern.las_nanosamtale(m.samtale_id);
  m := intern.krev_nanomelding(endre_nanomelding.melding);
  if m.forfatter_id is distinct from (select auth.uid()) then
    raise exception 'Bare den som skrev meldingen, kan endre den.' using errcode = '42501';
  end if;
  if now() > m.skrevet_kl + make_interval(secs => (intern.nano_grenser() ->> 'redigering_sekunder')::int) then
    raise exception 'Meldingen kan ikke endres lenger.' using errcode = '55000';
  end if;
  t := intern.gyldig_nanotekst(endre_nanomelding.tekst);
  f := intern.gyldig_nanoformat(endre_nanomelding.format, char_length(t));
  if t is distinct from m.tekst or f is distinct from m.format then
    c := intern.neste_nanoendring(c.id);
    update public.nanomeldinger x
    set tekst = t, format = f, redigert_kl = now(), endring = c.siste_endring
    where x.id = m.id;
    update public.nanomeldinger x set endring = c.siste_endring where x.svar_til = m.id;
  end if;
  return intern.nanomelding_svar(m.id);
end;
$$;

-- Sletter en melding helt: forfatteren selv, eller den som modererer
-- samtalen. Reaksjonene forsvinner med den, og svarene mister henvisningen
-- og får ny endring. Ingenting står igjen.
create function public.slett_nanomelding(melding uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  m public.nanomeldinger;
  c public.nanosamtaler;
begin
  perform intern.krev_aktivt_medlemskap();
  m := intern.krev_nanomelding(slett_nanomelding.melding);
  c := intern.las_nanosamtale(m.samtale_id);
  m := intern.krev_nanomelding(slett_nanomelding.melding);
  if not (m.forfatter_id is not distinct from (select auth.uid()) or intern.kan_moderere_nanosamtale(m.samtale_id)) then
    raise exception 'Bare den som skrev meldingen, og de som modererer samtalen, kan slette den.' using errcode = '42501';
  end if;
  c := intern.neste_nanoendring(c.id, sletting => true);
  update public.nanomeldinger x set endring = c.siste_endring where x.svar_til = m.id;
  delete from public.nanomeldinger x where x.id = m.id;
end;
$$;

-- Legger til reaksjonen, eller fjerner den når den innloggede alt har gitt
-- den. Gir meldingen slik den er etterpå. Påvirker ikke lesestatus og gir
-- ingen varsler.
create function public.reager_nanomelding(melding uuid, emoji text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  aktor uuid := (select auth.uid());
  m public.nanomeldinger;
  c public.nanosamtaler;
begin
  perform intern.krev_aktivt_medlemskap();
  m := intern.krev_nanomelding(reager_nanomelding.melding);
  if reager_nanomelding.emoji is null or not (reager_nanomelding.emoji = any (intern.nanoreaksjonsvalg())) then
    raise exception 'Reaksjonen kan ikke brukes.' using errcode = '22023';
  end if;
  c := intern.las_nanosamtale(m.samtale_id);
  m := intern.krev_nanomelding(reager_nanomelding.melding);
  delete from public.nanoreaksjoner r
  where r.melding_id = m.id and r.bruker_id = aktor and r.emoji = reager_nanomelding.emoji;
  if not found then
    insert into public.nanoreaksjoner (melding_id, bruker_id, emoji) values (m.id, aktor, reager_nanomelding.emoji);
  end if;
  c := intern.neste_nanoendring(c.id);
  update public.nanomeldinger x set endring = c.siste_endring where x.id = m.id;
  return intern.nanomelding_svar(m.id);
end;
$$;

-- Merker meldingene med løpenumrene `nr` (høyst 500 om gangen) sett av den
-- innloggede, eller alle i samtalen uten `nr`. Gir de uleste etterpå.
-- Mengden holdes kort: alt før den eldste levende meldingen regnes som sett.
create function public.merk_nanomeldinger_lest(samtale uuid, nr bigint[] default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  aktor uuid := (select auth.uid());
  siste bigint;
  eldste bigint;
  ny int8multirange;
begin
  perform intern.krev_aktivt_medlemskap();
  perform intern.krev_nanosamtale(merk_nanomeldinger_lest.samtale);
  select c.siste_nr into siste from public.nanosamtaler c where c.id = merk_nanomeldinger_lest.samtale;
  if merk_nanomeldinger_lest.nr is null then
    ny := int8multirange(int8range(1, siste + 1));
  else
    select coalesce(range_agg(int8range(n, n + 1)), '{}'::int8multirange) into ny
    from unnest(merk_nanomeldinger_lest.nr[1:500]) n
    where n between 1 and siste;
  end if;
  if not isempty(ny) then
    select coalesce(min(m.nr), siste + 1) into eldste
    from public.nanomeldinger m
    where m.samtale_id = merk_nanomeldinger_lest.samtale
      and m.skrevet_kl >= now() - intern.nanomeldinger_levetid();
    ny := ny + int8multirange(int8range(1, eldste));
    insert into public.nanolest as l (samtale_id, bruker_id, lest)
    values (merk_nanomeldinger_lest.samtale, aktor, ny)
    on conflict (samtale_id, bruker_id) do update set lest = l.lest + excluded.lest;
  end if;
  return intern.nano_uleste(merk_nanomeldinger_lest.samtale);
end;
$$;

revoke all on function public.apne_nanomeldinger(integer) from public, anon;
revoke all on function public.les_nanomeldinger(uuid, bigint, integer) from public, anon;
revoke all on function public.nanomeldinger_endringer(jsonb) from public, anon;
revoke all on function public.send_nanomelding(uuid, uuid, text, jsonb, uuid) from public, anon;
revoke all on function public.endre_nanomelding(uuid, text, jsonb) from public, anon;
revoke all on function public.slett_nanomelding(uuid) from public, anon;
revoke all on function public.reager_nanomelding(uuid, text) from public, anon;
revoke all on function public.merk_nanomeldinger_lest(uuid, bigint[]) from public, anon;

grant execute on function public.apne_nanomeldinger(integer) to authenticated;
grant execute on function public.les_nanomeldinger(uuid, bigint, integer) to authenticated;
grant execute on function public.nanomeldinger_endringer(jsonb) to authenticated;
grant execute on function public.send_nanomelding(uuid, uuid, text, jsonb, uuid) to authenticated;
grant execute on function public.endre_nanomelding(uuid, text, jsonb) to authenticated;
grant execute on function public.slett_nanomelding(uuid) to authenticated;
grant execute on function public.reager_nanomelding(uuid, text) to authenticated;
grant execute on function public.merk_nanomeldinger_lest(uuid, bigint[]) to authenticated;

comment on function public.apne_nanomeldinger(integer) is
  'Nanomeldinger: den lokale og den nasjonale samtalen for den innloggede, med de nyeste meldingene, de uleste og grensene. Se docs/nanomeldinger.md.';
comment on function public.les_nanomeldinger(uuid, bigint, integer) is
  'Nanomeldinger: eldre meldinger i en samtale den innloggede leser. Se docs/nanomeldinger.md.';
comment on function public.nanomeldinger_endringer(jsonb) is
  'Nanomeldinger: det som er nytt i samtalene klienten har åpne, og de uleste. Se docs/nanomeldinger.md.';
comment on function public.send_nanomelding(uuid, uuid, text, jsonb, uuid) is
  'Nanomeldinger: sender en melding (høyst 280 tegn på én linje), også som svar på en annen. Se docs/nanomeldinger.md.';
comment on function public.endre_nanomelding(uuid, text, jsonb) is
  'Nanomeldinger: endrer en egen melding de første 15 minuttene. Se docs/nanomeldinger.md.';
comment on function public.slett_nanomelding(uuid) is
  'Nanomeldinger: sletter en melding helt (forfatteren, eller den som modererer samtalen). Se docs/nanomeldinger.md.';
comment on function public.reager_nanomelding(uuid, text) is
  'Nanomeldinger: legger til eller fjerner en reaksjon fra det faste utvalget. Se docs/nanomeldinger.md.';
comment on function public.merk_nanomeldinger_lest(uuid, bigint[]) is
  'Nanomeldinger: merker meldinger sett for den innloggede (uten numre: alle). Se docs/nanomeldinger.md.';

-- --- Profilene ----------------------------------------------------------------------------

-- Forfatterne av de levende meldingene i samtalene den innloggede leser.
-- Gir navnet og bildet til dem man leser i nanomeldingene, også nasjonalt,
-- som for forfatterne i diskusjonene (docs/fagmiljoer.md, «Profiler og
-- profilbilder»). Profilkortet ved hovering (`profilkortdetaljer`, med
-- stilling og alle fagmiljøene) følger fortsatt bare
-- `intern.synlige_profiler`, så andre medlemskap vises ikke.
create function public.mine_nanoforfattere()
returns uuid[]
language sql
stable
security definer
set search_path = ''
as $$
  select case
    when not intern.har_aktivt_medlemskap((select auth.uid())) then '{}'::uuid[]
    else coalesce((
      select array_agg(distinct m.forfatter_id)
      from public.nanomeldinger m
      where m.forfatter_id is not null
        and m.skrevet_kl >= now() - intern.nanomeldinger_levetid()
        and m.samtale_id in (
          select c.id from public.nanosamtaler c where intern.kan_lese_nanosamtale(c.id, (select auth.uid()))
        )
    ), '{}'::uuid[])
  end
$$;

revoke all on function public.mine_nanoforfattere() from public, anon, authenticated, service_role;
grant execute on function public.mine_nanoforfattere() to authenticated;

comment on function public.mine_nanoforfattere() is
  'Nanomeldinger: forfatterne av de levende meldingene i samtalene den innloggede leser. Brukes av leseregelen på profiles. Se docs/nanomeldinger.md.';

create policy "Innloggede ser forfatterne av nanomeldingene de leser"
on public.profiles for select to authenticated
using (id in (select unnest((select public.mine_nanoforfattere()))));

-- --- Sanntiden ----------------------------------------------------------------------------

-- Dørklokken: raden har ingen tekst og ingen avsender, og radsikkerheten på
-- den avgjør hvem som får hendelsene. Ingen andre tabeller legges til.
alter publication supabase_realtime add table public.nanosamtaler;

-- --- Levetiden for alle samtaler ------------------------------------------------------

-- Sletter de utgåtte meldingene i alle samtaler, én samtale om gangen under
-- samtalens lås, og gir hvor mange. Kalles av databasen selv (hver time) og
-- av den nattlige kontrollen, ikke fra nettleseren.
create function intern.rydd_nanomeldinger()
returns integer
language plpgsql
security definer
set search_path = ''
as $$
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
$$;

revoke all on function intern.rydd_nanomeldinger() from public, anon, authenticated, service_role;

comment on function intern.rydd_nanomeldinger() is
  'Sletter nanomeldinger eldre enn levetiden (168 timer, Peder 15.12.2026) i alle samtaler. Se docs/nanomeldinger.md.';

-- Den nattlige kontrollen leser fristen med lesetilgang (se
-- 20261206053517_lagringstid_kontrollrettighet.sql).
do $$
begin
  if exists (select from pg_roles where rolname = 'supabase_read_only_user') then
    grant execute on function intern.nanomeldinger_levetid() to supabase_read_only_user;
  end if;
end
$$;

-- Hver time, der databasen har planlagte jobber (produksjonen).
do $$
begin
  if to_regnamespace('cron') is not null then
    execute $sql$ select cron.schedule('nanomeldinger-rydd', '23 * * * *', 'select intern.rydd_nanomeldinger()') $sql$;
  end if;
end
$$;
