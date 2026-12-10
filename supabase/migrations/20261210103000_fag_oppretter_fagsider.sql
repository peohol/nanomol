-- Fag oppretter og aktiverer fagsider selv, og leser analysene ved ett
-- laboratorium (Peder 10.12.2026, #868; docs/kurateringsgrener.md,
-- «Fagsidene og laboratoriene»).
--
-- Tre nye handlinger for agentene, gjennom den samme inngangen som
-- kurateringsgrenene (`public.kuratering_agent`, bare tjenesterollen, med
-- agentnøkkelen):
--
-- * `ny_fagside` (kurator): lager en fagside uten faginnhold med navnet og
--   nøkkelen, publiserer den og legger den i en kategori i stoffregisteret,
--   som «Ny fagside» i appen. En side som bare finnes som utkast, publiseres,
--   og en arkivert side hentes fram fra arkivet. Endringen føres i
--   endringsloggen på agenten, som en kuratering.
-- * `fagsider` (alle agentene): fagsidene og kategoriene i stoffregisteret,
--   uten fagtekst.
-- * `laboratorieanalyser` (alle agentene): laboratoriene i
--   Farmakologiportalen, eller analysene ved ett av dem, fra den nattlige
--   synkroniseringen. Bare lesing; portalen svarer bare Nanomols server.
--
-- Ingen ny tabell, ingen ny rettighet for appens brukere, og ingenting
-- endres i data når migrasjonen kjøres.

-- --- Fagsidene og kategoriene ------------------------------------------------------

-- Kategoriene som ikke er arkivert, med stien («Antidepressiver / SSRI»).
create function kuratering.aktive_stoffkategorier()
returns table (id uuid, navn text, forelder text, sti text)
language sql
stable
set search_path = ''
as $$
  select k.id, k.navn, f.navn, coalesce(f.navn || ' / ', '') || k.navn
  from public.stoffkategorier k
  left join public.stoffkategorier f on f.id = k.forelder_id
  where k.arkivert_kl is null and (f.id is null or f.arkivert_kl is null)
    and (k.forelder_id is null or f.id is not null)
$$;

-- Én fagside slik agentene ser den: nøkkelen, navnet, om den er publisert,
-- statusen i registeret, antallet kort og kategoriene. Ingen fagtekst.
create function kuratering.fagsideomtale(p_slug text)
returns jsonb
language sql
stable
set search_path = ''
as $$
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
      where p.stoff = p_slug), '[]'::jsonb)
  )
$$;

-- `fagsider` ({}): alle fagsidene i databasen, også utkast, arkiverte og de i
-- papirkurven, og kategoriene en ny side kan legges i.
create function kuratering.h_fagsider(p_aktor kuratering.aktor, p_data jsonb)
returns jsonb
language plpgsql
stable
set search_path = ''
as $$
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
$$;

-- `ny_fagside` ({navn, nokkel?, kategori?, oppsummering?}): fagsiden publisert
-- uten faginnhold, i kategorien (stien fra `fagsider`, som «Antiepileptika»
-- eller «Antidepressiver / SSRI»). Uten nøkkel får den nøkkelen navnet gir.
-- Et nytt forsøk når siden alt er publisert med det samme navnet, svarer
-- alt_lagret: true og endrer ingenting.
create function kuratering.h_ny_fagside(p_aktor kuratering.aktor, p_data jsonb)
returns jsonb
language plpgsql
set search_path = ''
as $$
declare
  v_navn text := btrim(coalesce(p_data ->> 'navn', ''));
  v_nokkel text := btrim(coalesce(p_data ->> 'nokkel', ''));
  v_sti text := nullif(btrim(coalesce(p_data ->> 'kategori', '')), '');
  oppsummering text := nullif(btrim(regexp_replace(coalesce(p_data ->> 'oppsummering', ''), '\s+', ' ', 'g')), '');
  kategori uuid;
  side uuid;
  utkast integer;
  publisert integer;
  eksisterende text;
  v_status text;
  laget boolean := false;
  aktivert boolean := false;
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
    if publisert is not null and v_status is null then
      return kuratering.fagsideomtale(v_nokkel) || jsonb_build_object('alt_lagret', true);
    end if;
  end if;

  -- Det som skrives nå, føres som én endring på agenten, som en kuratering.
  perform set_config('far.endring', '', true);
  perform set_config('far.endringsvalg', jsonb_strip_nulls(jsonb_build_object(
    'agent', p_aktor.agentnokkel,
    'oppsummering', coalesce(oppsummering, format('Ny fagside «%s» uten faginnhold, til kuratering', v_navn))
  ))::text, true);
  perform set_config('far.revisjonskilde', 'Ny fagside uten faginnhold, til kuratering', true);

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
  if kategori is not null then
    insert into public.stoffplasseringer (stoff, kategori_id) values (v_nokkel, kategori) on conflict do nothing;
  end if;

  return kuratering.fagsideomtale(v_nokkel) || jsonb_build_object('laget', laget, 'aktivert', aktivert);
end;
$$;

-- --- Laboratoriene -----------------------------------------------------------------

-- `laboratorieanalyser` ({laboratorium?, alle?}): uten laboratorium alle
-- laboratoriene i Farmakologiportalen; med det laboratoriet og analysene der,
-- hver med komponenten (ID, navn og CAS-nummer) og prøvematerialet. Som
-- standard bare analysene appen viser (aktive og ikke skjult, som `vises` i
-- `src/farmakologiportalen/stoffside.ts`); med alle: true også de som er
-- inaktive, avviklet eller under utprøving. Ingen analyse portalen har tatt
-- bort (`utgatt_kl`).
create function kuratering.h_laboratorieanalyser(p_aktor kuratering.aktor, p_data jsonb)
returns jsonb
language plpgsql
stable
set search_path = ''
as $$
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
$$;

-- --- Handlingene -------------------------------------------------------------------

insert into kuratering.handlingsliste (handling, admin, agent) values
  ('fagsider', true, true),
  ('ny_fagside', false, true),
  ('laboratorieanalyser', true, true);

revoke all on all functions in schema kuratering from public, anon, authenticated, service_role;
