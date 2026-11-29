-- Personalkalenderen P4b (#633, docs/personal-database.md, personal-design.md
-- §5): en vaktplanansvarligs endring i den operative planen sammen med
-- kladdcellene den tar ut av kladden, i én transaksjon
-- (`personal_endre_kalender_med_kladd`).
--
-- `personal_endre_kalender` tar kladdcellene i cellene der det andre ser
-- (status, tid, merknad eller lås), endres, ut av kladden uten å se på
-- revisjonene deres; et fritak alene endrer aldri kladden (K-TIL-7). Appen
-- sender derfor en vaktplanansvarligs endring hit, med kladdcellene den tar ut
-- slik de ble vist (`kladd_ut`, med revisjonen). En annen kladdcelle fra i dag
-- i de samme cellene, en kladdcelle med en annen revisjon, eller en kladdcelle
-- i en celle der bare fritaket endres, avviser hele endringen (`PT409`), så en
-- annen planleggers nyere arbeid i kladden aldri forsvinner lydløst
-- (A-PUB-10, K-DAT-2), og et fritak aldri tar noe ut av kladden.
--
-- `personal.synlig_endring` er det samme vilkåret som `personal_endre_kalender`
-- bruker for cellene den tar ut av kladden (P4a, uendret); `kladdlag.test.tsx`
-- prøver at de to er enige om et fritak alene.
--
-- Når endringen angres, settes kladdcellene inn igjen i samme transaksjon
-- (`kladd_inn`, i formen til `personal_endre_kladd`). En celle uten
-- `erstatter_revisjon` bygger på den operative cellen slik endringen nettopp
-- etterlot den. Kalenderreglene, publisert omfang og revisjonene
-- kontrolleres som i de to kommandoene, og alt lagres samlet eller ikke i det
-- hele tatt (A-ANG-01, A-ANG-02).
--
-- En kladd med lov til å endre den publiserte planen (etter en
-- tilbaketrekking) forsvinner ikke lenger når den siste cellen tas ut
-- (`personal.etter_kladdendring`, erstattet her): den står tom, med
-- tillatelsen og en ny revisjon, til den publiseres eller avbrytes. Ellers
-- kunne en endring som tok den siste vakten ut, ikke angres, for uten
-- tillatelsen settes ingen celle inn i publisert plan. Tillatelsen kan ikke
-- gjenopprettes på annen måte: er kladden avbrutt imens, eller har en annen
-- lagt en celle der, avvises angringen samlet (`22023`, `PT409`).
--
-- Låserekkefølgen er den fra P4a: tilgangen, oppsettet, datoene sortert,
-- kladden, så radene og dørklokkene. De to kommandoene tar de samme låsene
-- igjen, i samme transaksjon.
--
-- Ingen personalopplysninger: bare syntetiske medarbeidere er i bruk
-- (Sandkasse).
--
-- Tilbakeføring: en ny migrasjon som fjerner funksjonen. Appen må da sende
-- endringene til `personal_endre_kalender` igjen.

-- Etter at kladdceller er lagt til, endret eller tatt ut: ny revisjon og
-- tidsrommet utvidet til cellene, eller ingen kladd når den er tom og ikke har
-- lov til å endre den publiserte planen (P4a, med det unntaket).
create or replace function personal.etter_kladdendring(kladd uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not exists (select 1 from personal.kladdceller c where c.kladd_id = etter_kladdendring.kladd)
     and not exists (select 1 from personal.kladder k where k.id = etter_kladdendring.kladd and k.tillat_publisert) then
    delete from personal.kladder k where k.id = etter_kladdendring.kladd;
    return;
  end if;
  update personal.kladder k set
    fra = least(k.fra, (select min(c.dato) from personal.kladdceller c where c.kladd_id = k.id)),
    til = greatest(k.til, (select max(c.dato) from personal.kladdceller c where c.kladd_id = k.id)),
    revisjon = nextval('personal.kladdrevisjoner'),
    endret_kl = now(),
    endret_av = (select auth.uid())
  where k.id = etter_kladdendring.kladd;
end;
$$;

-- Endrer endringen det andre ser i cellen (status, tid, merknad eller lås)? Som i `personal_endre_kalender`.
create function personal.synlig_endring(o personal.oppforinger, e jsonb)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select o.id is null
    or o.status_id is distinct from e ->> 'status'
    or o.fra_min is distinct from (e -> 'tid' ->> 'start')::smallint
    or o.til_min is distinct from (e -> 'tid' ->> 'end')::smallint
    or o.merknad is distinct from personal.merknad(e ->> 'merknad')
    or (e ? 'laast' and (e ->> 'laast')::boolean is distinct from o.laast)
$$;

revoke all on function personal.synlig_endring(personal.oppforinger, jsonb) from public, anon, authenticated, service_role;

create function public.personal_endre_kalender_med_kladd(fagmiljo uuid, endringer jsonb, kladd_ut jsonb, kladd_inn jsonb)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  f constant uuid := personal_endre_kalender_med_kladd.fagmiljo;
  i_dag date;
  kladd personal.kladder;
  e jsonb;
  nr integer;
  inn jsonb;
  svar jsonb;
  -- Cellene der det andre ser, endres; bare der kan kladdceller tas ut.
  synlig jsonb;
begin
  perform personal.krev_skrivetilgang(f, 'editCalendar');
  if jsonb_typeof(endringer) is distinct from 'array' or jsonb_array_length(endringer) not between 1 and 500 then
    raise exception 'Endringene må være en liste med 1–500 endringer.' using errcode = '22023';
  end if;
  for e, nr in select x, n from jsonb_array_elements(endringer) with ordinality y (x, n) loop
    if not personal.endringsform(e) then
      raise exception 'Endring % har feil form.', nr using errcode = '22023', detail = jsonb_build_object('endring', nr)::text;
    end if;
  end loop;
  if jsonb_typeof(kladd_ut) is distinct from 'array' or jsonb_typeof(kladd_inn) is distinct from 'array'
     or jsonb_array_length(kladd_ut) > 500 or jsonb_array_length(kladd_inn) > 500 then
    raise exception 'Kladdcellene må være lister med høyst 500 celler.' using errcode = '22023';
  end if;
  for e, nr in select x, n from jsonb_array_elements(kladd_ut) with ordinality y (x, n) loop
    if jsonb_typeof(e) is distinct from 'object' or not personal.er_heltall(e -> 'revisjon')
       or exists (select 1 from jsonb_object_keys(e) k where k not in ('medarbeider', 'dato', 'revisjon'))
       or not personal.endringsform(jsonb_build_object('medarbeider', e -> 'medarbeider', 'dato', e -> 'dato', 'revisjon', null, 'status', null)) then
      raise exception 'Kladdcelle % har feil form.', nr using errcode = '22023', detail = jsonb_build_object('kladdcelle', nr)::text;
    end if;
  end loop;
  for e, nr in select x, n from jsonb_array_elements(kladd_inn) with ordinality y (x, n) loop
    if jsonb_typeof(e) is distinct from 'object'
       or not personal.endringsform(jsonb_build_object('medarbeider', e -> 'medarbeider', 'dato', e -> 'dato', 'revisjon', null, 'status', null)) then
      raise exception 'Kladdcelle % har feil form.', nr using errcode = '22023', detail = jsonb_build_object('kladdcelle', nr)::text;
    end if;
  end loop;
  -- Kladdcellene hører til cellene som endres.
  if exists (
    select 1 from jsonb_array_elements(kladd_ut || kladd_inn) u
    where not exists (
      select 1 from jsonb_array_elements(endringer) x
      where (x ->> 'medarbeider')::uuid = (u ->> 'medarbeider')::uuid and (x ->> 'dato')::date = (u ->> 'dato')::date
    )
  ) then
    raise exception 'Kladdcellene må være i cellene som endres.' using errcode = '22023';
  end if;

  perform personal.las_oppsett(f);
  perform personal.las_dag(f, s.d)
  from (select distinct (x ->> 'dato')::date as d from jsonb_array_elements(endringer) x order by 1) s;
  perform personal.las_kladd(f);
  i_dag := personal.i_dag(f);
  select * into kladd from personal.kladder k where k.fagmiljo_id = f;

  select coalesce(jsonb_agg(x), '[]') into synlig
  from jsonb_array_elements(endringer) x
  left join personal.oppforinger o on o.medarbeider_id = (x ->> 'medarbeider')::uuid and o.dato = (x ->> 'dato')::date
  where personal.synlig_endring(o, x);

  -- Kladdcellene fra i dag i cellene der det andre ser, endres, er nøyaktig dem endringen tar ut, med revisjonene
  -- som ble vist. Et fritak alene tar ingenting ut av kladden (K-TIL-7).
  if exists (
    select 1 from personal.kladdceller c
    join jsonb_array_elements(synlig) x on c.medarbeider_id = (x ->> 'medarbeider')::uuid and c.dato = (x ->> 'dato')::date
    where c.kladd_id = kladd.id and c.dato >= i_dag
      and not exists (
        select 1 from jsonb_array_elements(kladd_ut) u
        where (u ->> 'medarbeider')::uuid = c.medarbeider_id and (u ->> 'dato')::date = c.dato and (u ->> 'revisjon')::bigint = c.revisjon
      )
  ) or exists (
    select 1 from jsonb_array_elements(kladd_ut) u
    where not exists (
      select 1 from personal.kladdceller c
      join jsonb_array_elements(synlig) x on c.medarbeider_id = (x ->> 'medarbeider')::uuid and c.dato = (x ->> 'dato')::date
      where c.kladd_id = kladd.id and c.medarbeider_id = (u ->> 'medarbeider')::uuid and c.dato = (u ->> 'dato')::date
        and c.revisjon = (u ->> 'revisjon')::bigint
    )
  ) then
    raise exception 'Kladden er endret av en annen siden den ble hentet. Hent den på nytt.' using errcode = 'PT409';
  end if;

  if jsonb_array_length(kladd_ut) > 0 then
    delete from personal.kladdceller c using jsonb_array_elements(kladd_ut) u
    where c.kladd_id = kladd.id and c.medarbeider_id = (u ->> 'medarbeider')::uuid and c.dato = (u ->> 'dato')::date;
    perform personal.etter_kladdendring(kladd.id);
  end if;

  svar := public.personal_endre_kalender(f, endringer);

  if jsonb_array_length(kladd_inn) > 0 then
    -- Uten `erstatter_revisjon` bygger kladdcellen på den operative cellen slik endringen etterlot den.
    select jsonb_agg(
      case when x ? 'erstatter_revisjon' or x ? 'fjern' then x
      else x || jsonb_build_object('erstatter_revisjon', (
        select o.revisjon from personal.oppforinger o
        where o.medarbeider_id = (x ->> 'medarbeider')::uuid and o.dato = (x ->> 'dato')::date
      )) end
      order by n)
    into inn
    from jsonb_array_elements(kladd_inn) with ordinality y (x, n);
    perform public.personal_endre_kladd(f, inn);
  end if;

  return svar || jsonb_build_object('kladd', personal.kladd_json(f));
end;
$$;

comment on function public.personal_endre_kalender_med_kladd(uuid, jsonb, jsonb, jsonb) is
  'En vaktplanansvarligs endring i personalkalenderen med kladdcellene den tar ut av kladden (revisjonene kontrollert) og, når den angres, setter inn igjen, lagret samlet (docs/personal-database.md).';

revoke all on function public.personal_endre_kalender_med_kladd(uuid, jsonb, jsonb, jsonb) from public, anon, authenticated, service_role;
grant execute on function public.personal_endre_kalender_med_kladd(uuid, jsonb, jsonb, jsonb) to authenticated;
