-- Diskusjonene i Personal (#970, Peder 15.12.2026): ett felles sett med
-- diskusjonstråder for alt i Personal i et fagmiljø, på siden
-- `personal:<fagmiljøets ID>`.
--
-- Personalfunksjonene er skjermet (docs/personal.md, K-SKJ-2 og K-SKJ-3): den
-- som ikke har funksjonen `personal` i fagmiljøet, skal ikke se noe spor av
-- dem, og databasen skal svare som om de ikke fantes. Diskusjonene der får
-- derfor en egen rekkevidde, `personal`, med fagmiljøet i `fagmiljo_id`:
--
--   * Bare de som har funksjonen i fagmiljøet nå (`intern.funksjon_tilgjengelig`),
--     ser trådene, kategoriene, dørklokken og varslene, ikke alle medlemmene
--     slik rekkevidden `fagmiljo` gir. Slås funksjonen av, forsvinner de med
--     den; ingenting slettes.
--   * Rommet er siden og fagmiljøet, som på en fortolkningsside
--     (`intern.diskusjonsomfang` gir fagmiljøet i siden).
--   * Moderatorene er de lokale administratorene i fagmiljøet og
--     systemarkitektene, som på fagmiljøets andre sider, og bare når de selv
--     ser diskusjonene.
--   * En tråd kan verken flyttes inn i eller ut av Personal.
--
-- Funksjonene som leste forbi radsikkerheten med
-- `intern.kan_lese_samhandling(fagmiljø, gruppe)`, kjenner ikke rekkevidden.
-- De leser nå med `intern.kan_lese_rekkevidde(rekkevidde, fagmiljø, gruppe)`,
-- som er den samme for alt annet. Varslene får kolonnen `omfang` (null, eller
-- `personal` for et varsel om en tråd i Personal) til det.
--
-- Ingen data endres. Tilbakeføring: en ny migrasjon som setter funksjonene og
-- reglene tilbake til definisjonene i 20261114202000, 20261114232000,
-- 20261115110000, 20261117040100, 20261118211000, 20261120120000,
-- 20261208130000 og 20261209034618; først når ingen tråder eller kategorier
-- med rekkevidden `personal` finnes, og uten kolonnen `varsler.omfang`.

-- --- Siden og hvem som ser den -------------------------------------------------------

-- Siden til Personal i et fagmiljø er `personal:<fagmiljøets ID>`.
create or replace function intern.er_diskusjonsside(side text)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select char_length(side) <= 220 and (
    side ~ '^(stoff|fortolkning|register):[a-z0-9]+(-[a-z0-9]+)*$'
    or side ~ '^(gruppe|personal):[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
  )
$$;

-- Fagmiljøet en side i Personal hører til, når siden er det og fagmiljøet
-- finnes, ellers null.
create function intern.diskusjonspersonal(side text)
returns uuid
language sql
stable
security definer
set search_path = ''
as $$
  select f.id from public.fagmiljoer f
  where diskusjonspersonal.side ~ '^personal:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    and f.id = substr(diskusjonspersonal.side, 10)::uuid
$$;

revoke all on function intern.diskusjonspersonal(text) from public, anon, authenticated, service_role;

comment on function intern.diskusjonspersonal(text) is
  '#970: fagmiljøet diskusjonssiden til Personal hører til (`personal:<ID>`), eller null. Se docs/diskusjoner.md.';

-- Den som har personalfunksjonen i fagmiljøet nå, med et aktivt medlemskap:
-- de samme som ser Personal (`personal.krev_tilgang`).
create function intern.kan_lese_personal(fagmiljo uuid, bruker uuid default auth.uid())
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(
    kan_lese_personal.fagmiljo is not null
    and kan_lese_personal.bruker is not null
    and intern.har_aktivt_medlemskap(kan_lese_personal.bruker)
    and intern.funksjon_tilgjengelig('personal', kan_lese_personal.fagmiljo, kan_lese_personal.bruker),
    false
  )
$$;

revoke all on function intern.kan_lese_personal(uuid, uuid) from public, anon, authenticated, service_role;

comment on function intern.kan_lese_personal(uuid, uuid) is
  '#970: om brukeren ser diskusjonene i Personal i fagmiljøet: personalfunksjonen der nå. Se docs/diskusjoner.md.';

-- Kan brukeren lese noe med denne rekkevidden, dette fagmiljøet og denne
-- gruppen? `personal`: funksjonen i fagmiljøet. Ellers som
-- `intern.kan_lese_samhandling` (en rekkevidde som er null, som på de fleste
-- varslene, går dit).
create function intern.kan_lese_rekkevidde(omfang text, fagmiljo uuid, gruppe uuid, bruker uuid default auth.uid())
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select case
    when kan_lese_rekkevidde.omfang = 'personal' then
      intern.kan_lese_personal(kan_lese_rekkevidde.fagmiljo, kan_lese_rekkevidde.bruker)
    else intern.kan_lese_samhandling(kan_lese_rekkevidde.fagmiljo, kan_lese_rekkevidde.gruppe, kan_lese_rekkevidde.bruker)
  end
$$;

revoke all on function intern.kan_lese_rekkevidde(text, uuid, uuid, uuid) from public, anon, authenticated, service_role;

comment on function intern.kan_lese_rekkevidde(text, uuid, uuid, uuid) is
  '#970: om brukeren kan lese en tråd, kategori eller et varsel med rekkevidden, fagmiljøet og gruppen. Se docs/diskusjoner.md.';

-- Som i P4b, med Personal: rommet er fagmiljøet i siden. En side for et
-- fagmiljø som ikke finnes, har ingen rekkevidde.
create or replace function intern.diskusjonsomfang(side text)
returns uuid
language plpgsql
stable
security definer
set search_path = ''
as $$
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
$$;

-- Som i P6, med Personal: siden leses av dem som har funksjonen.
create or replace function intern.kan_lese_diskusjonsside(side text, bruker uuid default auth.uid())
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $$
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
$$;

-- Som i #395, med Personal: moderatorene i fagmiljøets rom, når de selv ser
-- diskusjonene.
create or replace function intern.kan_moderere_diskusjonsside(side text, bruker uuid default auth.uid())
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $$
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
$$;

-- Som i P6, med tråden: en tråd i Personal moderes av moderatorene i
-- fagmiljøet som ser den.
create or replace function intern.kan_moderere_diskusjon(traad public.diskusjoner)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select traad.id is not null
    and (traad.omfang is distinct from 'personal' or intern.kan_lese_personal(traad.fagmiljo_id))
    and intern.kan_moderere_rom(traad.fagmiljo_id, traad.gruppe_id)
$$;

-- Om tråden kan stå på siden: samme gruppe, samme Personal, eller begge
-- utenfor grupper og Personal med samme fagmiljø (P2b).
create or replace function intern.samme_diskusjonsrekkevidde(traad public.diskusjoner, side text)
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $$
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
$$;

-- --- Rekkevidden på trådene og kategoriene -------------------------------------------

-- Som i P6, med Personal: siden gir rekkevidden `personal` og fagmiljøet, og en
-- tråd eller kategori kan verken flyttes inn i eller ut av Personal.
create or replace function intern.gi_diskusjonsomfang()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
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
$$;

alter table public.diskusjoner
  drop constraint diskusjoner_omfang,
  add constraint diskusjoner_omfang check (
    (omfang = 'felles' and fagmiljo_id is null and gruppe_id is null)
    or (omfang in ('fagmiljo', 'personal') and fagmiljo_id is not null and gruppe_id is null)
    or (omfang = 'gruppe' and fagmiljo_id is null and gruppe_id is not null)
  );

alter table public.diskusjonskategorier
  drop constraint diskusjonskategorier_omfang,
  add constraint diskusjonskategorier_omfang check (
    (omfang = 'felles' and fagmiljo_id is null and gruppe_id is null)
    or (omfang in ('fagmiljo', 'personal') and fagmiljo_id is not null and gruppe_id is null)
    or (omfang = 'gruppe' and fagmiljo_id is null and gruppe_id is not null)
  );

comment on column public.diskusjoner.omfang is
  'P2b/P6/#970: rekkevidden (felles, fagmiljo, gruppe, personal), avledet av siden. Settes av databasen.';
comment on column public.diskusjonskategorier.omfang is
  'P2b/P6/#970: rekkevidden (felles, fagmiljo, gruppe, personal), avledet av siden. Settes av databasen.';

-- Radsikkerheten: som i P6, og trådene og kategoriene i Personal bare for dem
-- som har funksjonen i fagmiljøet. Barnetabellene følger tråden og er uendret.
drop policy rekkevidde on public.diskusjoner;
create policy rekkevidde on public.diskusjoner
as restrictive for all to authenticated
using (
  omfang = 'felles'
  or (omfang = 'fagmiljo' and fagmiljo_id = any ((select public.mine_lesbare_fagmiljoer())::uuid[]))
  or gruppe_id = any ((select public.mine_lesbare_grupper())::uuid[])
  or (omfang = 'personal' and fagmiljo_id = any ((select public.mine_fagmiljoer_med_funksjon('personal'))::uuid[]))
)
with check (
  omfang = 'felles'
  or (omfang = 'fagmiljo' and fagmiljo_id = any ((select public.mine_lesbare_fagmiljoer())::uuid[]))
  or gruppe_id = any ((select public.mine_lesbare_grupper())::uuid[])
  or (omfang = 'personal' and fagmiljo_id = any ((select public.mine_fagmiljoer_med_funksjon('personal'))::uuid[]))
);

drop policy rekkevidde on public.diskusjonskategorier;
create policy rekkevidde on public.diskusjonskategorier
as restrictive for all to authenticated
using (
  omfang = 'felles'
  or (omfang = 'fagmiljo' and fagmiljo_id = any ((select public.mine_lesbare_fagmiljoer())::uuid[]))
  or gruppe_id = any ((select public.mine_lesbare_grupper())::uuid[])
  or (omfang = 'personal' and fagmiljo_id = any ((select public.mine_fagmiljoer_med_funksjon('personal'))::uuid[]))
)
with check (
  omfang = 'felles'
  or (omfang = 'fagmiljo' and fagmiljo_id = any ((select public.mine_lesbare_fagmiljoer())::uuid[]))
  or gruppe_id = any ((select public.mine_lesbare_grupper())::uuid[])
  or (omfang = 'personal' and fagmiljo_id = any ((select public.mine_fagmiljoer_med_funksjon('personal'))::uuid[]))
);

-- Dørklokken: den samme regelen (20261120120000).
drop policy "Den som ser rommet, ser dørklokken" on public.diskusjonsklokker;
create policy "Den som ser rommet, ser dørklokken" on public.diskusjonsklokker
for select
to authenticated
using (
  omfang = 'felles'
  or (omfang = 'fagmiljo' and fagmiljo_id = any ((select public.mine_lesbare_fagmiljoer())::uuid[]))
  or gruppe_id = any ((select public.mine_lesbare_grupper())::uuid[])
  or (omfang = 'personal' and fagmiljo_id = any ((select public.mine_fagmiljoer_med_funksjon('personal'))::uuid[]))
);

-- --- Varslene ----------------------------------------------------------------------

alter table public.varsler
  add column omfang text,
  add constraint varsler_omfang check (omfang is null or (omfang = 'personal' and fagmiljo_id is not null and gruppe_id is null));

comment on column public.varsler.omfang is
  '#970: `personal` for et varsel om en tråd i Personal (bare de med personalfunksjonen i fagmiljøet ser det), ellers null. Settes av databasen.';

drop policy rekkevidde on public.varsler;
create policy rekkevidde on public.varsler
as restrictive for all to authenticated
using (
  (
    (fagmiljo_id is null and gruppe_id is null)
    or fagmiljo_id = any ((select public.mine_lesbare_fagmiljoer())::uuid[])
    or gruppe_id = any ((select public.mine_lesbare_grupper())::uuid[])
  )
  and (omfang is null or fagmiljo_id = any ((select public.mine_fagmiljoer_med_funksjon('personal'))::uuid[]))
)
with check (
  (
    (fagmiljo_id is null and gruppe_id is null)
    or fagmiljo_id = any ((select public.mine_lesbare_fagmiljoer())::uuid[])
    or gruppe_id = any ((select public.mine_lesbare_grupper())::uuid[])
  )
  and (omfang is null or fagmiljo_id = any ((select public.mine_fagmiljoer_med_funksjon('personal'))::uuid[]))
);

-- Som i P6b, og et varsel om en tråd i Personal får rekkevidden og går bare
-- til dem som har funksjonen i fagmiljøet.
create or replace function intern.varsle(
  mottakere uuid[],
  kategori public.varselkategori,
  gruppe text,
  ide uuid,
  hendelse jsonb,
  erstatt text default null,
  diskusjon uuid default null
)
returns void
language sql
security definer
set search_path = ''
as $$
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
$$;

-- Stedet i varselet på enheten (20261209034618), med Personal: «i Personal»,
-- som overskriften over diskusjonene i appen.
create or replace function intern.diskusjonssted(side text, fagmiljo uuid)
returns text
language plpgsql
stable
security definer
set search_path = ''
as $$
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
$$;

-- --- Funksjonene som leser forbi radsikkerheten: også Personal -----------------------
--
-- Som før, med `intern.kan_lese_rekkevidde(omfang, fagmiljø, gruppe)` i stedet
-- for `intern.kan_lese_samhandling(fagmiljø, gruppe)`. Ellers uendret.

-- 20261114232000_grupper.sql
create or replace function intern.lesbar_diskusjon(diskusjon uuid)
returns public.diskusjoner
language sql
volatile
security definer
set search_path = ''
as $$
  select d.* from public.diskusjoner d
  where d.id = lesbar_diskusjon.diskusjon
    and intern.kan_lese_rekkevidde(d.omfang, d.fagmiljo_id, d.gruppe_id)
  for update
$$;

-- 20261114232000_grupper.sql
create or replace function public.diskusjon_er_apen(diskusjon uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select intern.krev_aktivt_medlemskap();
  select exists (
    select 1 from public.diskusjoner d
    where d.id = diskusjon and d.arkivert_kl is null and intern.kan_lese_rekkevidde(d.omfang, d.fagmiljo_id, d.gruppe_id)
  )
$$;

-- 20261114232000_grupper.sql
create or replace function public.merk_diskusjon_sett(diskusjon uuid, lest_kl timestamptz)
returns void
language sql
security definer
set search_path = ''
as $$
  select intern.krev_aktivt_medlemskap();
  insert into public.diskusjonsbesok (bruker_id, diskusjon_id, sett_kl)
  select (select auth.uid()), d.id, least(merk_diskusjon_sett.lest_kl, now())
  from public.diskusjoner d
  where d.id = merk_diskusjon_sett.diskusjon
    and (select auth.uid()) is not null
    and intern.kan_lese_rekkevidde(d.omfang, d.fagmiljo_id, d.gruppe_id)
  on conflict (bruker_id, diskusjon_id) do update
    set sett_kl = greatest(public.diskusjonsbesok.sett_kl, excluded.sett_kl)
$$;

-- 20261114232000_grupper.sql
create or replace function public.endre_diskusjonskategori(kategori uuid, navn text, emoji text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform intern.krev_innlogget();
  update public.diskusjonskategorier k
  set navn = btrim(endre_diskusjonskategori.navn), emoji = btrim(endre_diskusjonskategori.emoji)
  where k.id = endre_diskusjonskategori.kategori and intern.kan_lese_rekkevidde(k.omfang, k.fagmiljo_id, k.gruppe_id);
  if not found then
    raise exception 'Kategorien finnes ikke lenger.' using errcode = 'P0002';
  end if;
end;
$$;

-- 20261115110000_diskusjonskategorier_per_fagmiljo.sql
create or replace function public.flytt_diskusjonskategori(kategori uuid, indeks integer)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  rad public.diskusjonskategorier;
begin
  perform intern.krev_innlogget();
  select k.* into rad
  from public.diskusjonskategorier k
  where k.id = flytt_diskusjonskategori.kategori and intern.kan_lese_rekkevidde(k.omfang, k.fagmiljo_id, k.gruppe_id)
  for update;
  if rad.id is null then
    raise exception 'Kategorien finnes ikke lenger.' using errcode = 'P0002';
  end if;
  perform intern.ordne_diskusjonskategorier(rad.side, rad.fagmiljo_id, rad.id, flytt_diskusjonskategori.indeks);
end;
$$;

-- 20261115110000_diskusjonskategorier_per_fagmiljo.sql
create or replace function public.los_opp_diskusjonskategori(kategori uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  rad public.diskusjonskategorier;
  forste integer;
begin
  perform intern.krev_innlogget();
  select k.* into rad
  from public.diskusjonskategorier k
  where k.id = los_opp_diskusjonskategori.kategori and intern.kan_lese_rekkevidde(k.omfang, k.fagmiljo_id, k.gruppe_id)
  for update;
  if rad.id is null then
    raise exception 'Kategorien finnes ikke lenger.' using errcode = 'P0002';
  end if;
  select coalesce(max(d.posisjon) + 1, 0) into forste
  from public.diskusjoner d
  where d.side = rad.side and d.fagmiljo_id is not distinct from rad.fagmiljo_id
    and d.kategori_id is null and d.arkivert_kl is null;
  update public.diskusjoner d
  set posisjon = forste + d.posisjon
  where d.kategori_id = rad.id;
  delete from public.diskusjonskategorier k where k.id = rad.id;
  perform intern.ordne_diskusjoner(rad.side, rad.fagmiljo_id, null);
  perform intern.ordne_diskusjonskategorier(rad.side, rad.fagmiljo_id);
end;
$$;

-- 20261114232000_grupper.sql
create or replace function public.sett_diskusjonstekst(diskusjon uuid, tekst jsonb)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform intern.krev_innlogget();
  update public.diskusjoner d
  set tekst = sett_diskusjonstekst.tekst, skjult_kl = null, endret_kl = now()
  where d.id = sett_diskusjonstekst.diskusjon
    and d.arkivert_kl is null
    and d.forfatter_id = (select auth.uid())
    and intern.kan_lese_rekkevidde(d.omfang, d.fagmiljo_id, d.gruppe_id);
  if not found then
    raise exception 'Bare den som skrev tråden, kan endre innlegget, og ikke i en arkivert tråd.' using errcode = '42501';
  end if;
end;
$$;

-- 20261115110000_diskusjonskategorier_per_fagmiljo.sql
create or replace function intern.krev_moderering(diskusjon uuid)
returns void
language plpgsql
stable
security definer
set search_path = ''
as $$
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
$$;

-- 20261115110000_diskusjonskategorier_per_fagmiljo.sql
create or replace function public.kan_moderere_diskusjon(diskusjon uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce((
    select intern.kan_moderere_diskusjon(d)
    from public.diskusjoner d
    where d.id = kan_moderere_diskusjon.diskusjon
      and intern.har_aktivt_medlemskap((select auth.uid()))
      and intern.kan_lese_rekkevidde(d.omfang, d.fagmiljo_id, d.gruppe_id)
  ), false)
$$;

-- 20261117040100_gruppeideer_og_gruppeoppgaver.sql
create or replace function public.direktelenke(slag text, id uuid, kommentar uuid default null)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select intern.krev_aktivt_medlemskap();
  select case direktelenke.slag
    when 'diskusjon' then (
      select jsonb_build_object(
        'slag', 'diskusjon',
        'id', d.id,
        'side', d.side,
        'tittel', d.tittel,
        'kategori', (
          select jsonb_build_object('navn', k.navn, 'emoji', k.emoji)
          from public.diskusjonskategorier k where k.id = d.kategori_id
        ),
        'forfatter', intern.direktelenke_forfatter(d.forfatter_id),
        'opprettet_kl', d.opprettet_kl,
        'tekst', d.tekst,
        'skjult', d.skjult_kl is not null,
        'arkivert_kl', d.arkivert_kl,
        'kommentarer', (
          select count(*) from public.diskusjonskommentarer k
          where k.diskusjon_id = d.id and not k.slettet
        ),
        'kommentar', (
          select jsonb_build_object(
            'id', k.id,
            'forfatter', intern.direktelenke_forfatter(k.forfatter_id),
            'opprettet_kl', k.opprettet_kl,
            'tekst', k.tekst,
            'slettet', k.slettet,
            'skjult', k.skjult_kl is not null
          )
          from public.diskusjonskommentarer k
          where k.id = direktelenke.kommentar and k.diskusjon_id = d.id
        )
      )
      from public.diskusjoner d
      where d.id = direktelenke.id
        and intern.kan_lese_rekkevidde(d.omfang, d.fagmiljo_id, d.gruppe_id)
        and (direktelenke.kommentar is null or exists (
          select 1 from public.diskusjonskommentarer k
          where k.id = direktelenke.kommentar and k.diskusjon_id = d.id
        ))
    )
    when 'ide' then (
      select jsonb_build_object(
        'slag', 'ide',
        'id', i.id,
        'tittel', i.tittel,
        'idekategori', i.kategori,
        'gruppe', (select jsonb_build_object('id', g.id, 'navn', g.navn) from public.grupper g where g.id = i.gruppe_id),
        'forfatter', intern.direktelenke_forfatter(i.forfatter_id),
        'opprettet_kl', i.opprettet_kl,
        'tekst', i.tekst,
        'arkivert_kl', i.arkivert_kl,
        'overfort', exists (select 1 from public.oppgaver o where o.ide_id = i.id),
        'gruppeoppgave', exists (select 1 from public.gruppeoppgaver o where o.ide_id = i.id),
        'kommentarer', (
          select count(*) from public.idekommentarer k
          where k.ide_id = i.id and not k.slettet
        ),
        'kommentar', (
          select jsonb_build_object(
            'id', k.id,
            'forfatter', intern.direktelenke_forfatter(k.forfatter_id),
            'opprettet_kl', k.opprettet_kl,
            'tekst', k.tekst,
            'slettet', k.slettet,
            'skjult', false
          )
          from public.idekommentarer k
          where k.id = direktelenke.kommentar and k.ide_id = i.id
        )
      )
      from public.ideer i
      where i.id = direktelenke.id
        and intern.kan_lese_ide(i)
        and (i.gruppe_id is not null or i.arkivert_kl is null or i.arkivert_kl > now() - intern.arkivfrist())
        and (direktelenke.kommentar is null or exists (
          select 1 from public.idekommentarer k
          where k.id = direktelenke.kommentar and k.ide_id = i.id
        ))
    )
  end
  where (select auth.uid()) is not null
$$;

-- 20261118211000_forsideoppsummering.sql
create or replace function public.mine_varsler()
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select intern.krev_aktivt_medlemskap();
  select jsonb_build_object(
    'lest_kl', now(),
    'varsler', coalesce((
      select jsonb_agg(intern.varselsvar(v.rad, v.hendelser) order by (v.rad).oppdatert_kl desc, (v.rad).id)
      from (
        select x as rad, intern.varselhendelser(x.hendelser) as hendelser
        from public.varsler x
        where x.mottaker_id = (select auth.uid())
          and (x.lest_kl is null or x.lest_kl > now() - intern.varselfrist())
          and intern.kan_lese_rekkevidde(x.omfang, x.fagmiljo_id, x.gruppe_id)
        order by x.lest_kl is not null, x.oppdatert_kl desc, x.id
        limit 200
      ) v
      where jsonb_array_length(v.hendelser) > 0
    ), '[]'::jsonb)
  )
$$;

-- 20261118211000_forsideoppsummering.sql
create or replace function intern.forsidevarsler(kategorier public.varselkategori[], bare_uleste boolean, etter_kategori boolean default false)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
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
$$;

-- 20261208130000_diskusjonsvarsler_pa_enheten.sql
create or replace function intern.diskusjonsvarselhendelser(bruker uuid, diskusjon uuid)
returns table (innlegg uuid, av uuid, kl timestamptz)
language sql
stable
security definer
set search_path = ''
as $$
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
$$;
