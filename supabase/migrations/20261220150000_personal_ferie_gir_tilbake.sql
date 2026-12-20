-- Avslaget gir tilbake det ønsket erstattet (#1153, vedtak 2 i #1115 etter
-- revisjonen #1072; docs/personal.md §6.6, A-REV-02).
--
-- Før: et ønske om fri som erstattet en annen status (for eksempel en
-- forekomst av «Hjemmekontor hver fredag»), tok statusen med seg når det ble
-- avvist. Dagen sto tom, forekomsten sto som et unntak i gjentakelsen, og
-- historikken for andre enn de ferieansvarlige viste bare at den gamle
-- statusen var fjernet.
--
-- Nå: når en registrering avvises (bekreftelsen, eller en godkjent ferie som
-- omgjøres til avvist), gis det den erstattet, tilbake slik det sto: statusen
-- med klokkeslettet, merknaden, låsen og fritaket. «Erstattet» er statusen
-- registreringen ble byttet fra, og det som ble fjernet samme dag i lagringen
-- ønsket kom i. En forekomst av en gjentakelse knyttes til gjentakelsen igjen
-- (#1145). Loggraden for tilbakeføringen peker på registreringen den gir
-- tilbake (`personal.endringer.gir_tilbake`), så:
--
-- - opphavet («hvem la inn statusen») er det samme som før ønsket,
-- - historikken for andre viser statusen som om den sto hele tiden (verken
--   fjerningen eller tilbakeføringen vises, og gjentakelsens historikk viser
--   ikke unntaket), og
-- - avslaget kan omgjøres også den dagen: det som ble gitt tilbake og ikke er
--   endret siden, viker for ferien (eller ønsket) igjen.
--
-- Ikke gitt tilbake: en vakt eller oppgave som fordeles (den hører til
-- vaktplanen), en status fra en felles aktivitet (den kommer tilbake av seg
-- selv), en status reglene ikke lenger tillater der, og en forekomst av en
-- gjentakelse som ikke lenger har datoen.
--
-- Eksisterende rader røres ikke; avslag fattet før denne migrasjonen står som
-- de er. Tilbakeføring: en ny migrasjon som setter funksjonene tilbake til
-- definisjonene navngitt ved hver av dem under. Kolonnen kan stå.

-- --- 1. Loggen: tilbakeføringen peker på registreringen den gir tilbake -----------

alter table personal.endringer add column gir_tilbake uuid;

comment on column personal.endringer.gir_tilbake is
  'Satt på raden der et ferieavslag ga tilbake det ønsket erstattet: ID-en til registreringen som sto der før (docs/personal-database.md).';

create index endringer_gir_tilbake_idx on personal.endringer (fagmiljo_id) where gir_tilbake is not null;

-- Som 20261218100000_personal_ferie_grunnmur.sql, med `gir_tilbake`:
-- `personal.ferie_skriv_tilbake` oppgir registreringene den gir tilbake i
-- `personal.gir_tilbake` (en liste med medarbeider, dato, status, innholdet og
-- den gamle ID-en) mens den skriver, og bare radene for akkurat de
-- registreringene får merket.
create or replace function personal.logg_oppforing()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  rad personal.oppforinger := coalesce(new, old);
  foer jsonb := case when tg_op <> 'INSERT' then personal.loggrad(old) end;
  etter jsonb := case when tg_op <> 'DELETE' then personal.loggrad(new) end;
  bruker constant uuid := (select auth.uid());
  publiserer constant text := nullif(current_setting('personal.publiserer', true), '');
  tilbake constant jsonb := nullif(current_setting('personal.gir_tilbake', true), '')::jsonb;
  opphav text;
begin
  if foer is distinct from etter then
    opphav := case
      -- Et ferieønske (eller egenregistrert ferie) som fjernes fordi det er avvist (`personal_bekreft_ferie`).
      when tg_op = 'DELETE' and current_setting('personal.opphav', true) = 'ferieavslag'
        and old.status_id in (
          select personal.ferieoppsett(old.fagmiljo_id) ->> 'wishStatus'
          union all select personal.ferieoppsett(old.fagmiljo_id) ->> 'vacationStatus'
        ) then 'ferieavslag'
      when tg_op <> 'DELETE' and publiserer is not null and exists (
        select 1 from personal.kladdceller c
        where c.kladd_id = publiserer::uuid and c.medarbeider_id = rad.medarbeider_id and c.dato = rad.dato and c.fra_forslag
      ) then 'fordeling'
      when tg_op <> 'DELETE' and new.aktivitet_rot is not null then 'aktivitet'
      when tg_op <> 'DELETE' and new.serie is not null
        and (bruker is null or current_setting('personal.opphav', true) = 'gjentakelse') then 'gjentakelse'
      when bruker is null then 'system'
    end;
    insert into personal.endringer (fagmiljo_id, medarbeider_id, dato, aktor, aktor_medarbeider, opphav, foer, etter, oppforing_id, gir_tilbake)
    values (rad.fagmiljo_id, rad.medarbeider_id, rad.dato, bruker,
      case when bruker is not null then personal.meg(rad.fagmiljo_id, bruker) end, opphav, foer, etter, rad.id,
      case when tg_op = 'INSERT' and tilbake is not null and new.aktivitet_rot is null then (
        select (t ->> 'oppforing')::uuid from jsonb_array_elements(tilbake) t
        where new.medarbeider_id = (t ->> 'medarbeider')::uuid and new.dato = (t ->> 'dato')::date and new.status_id = t ->> 'status'
        -- Flere like statuser samme dag (to møter): den med samme merknad og klokkeslett.
        order by new.merknad is not distinct from t -> 'foer' ->> 'merknad' desc,
          new.fra_min is not distinct from (t -> 'foer' -> 'tid' ->> 'start')::smallint desc
        limit 1) end);
  end if;
  return null;
end;
$$;

-- --- 2. Det avslaget gir tilbake ---------------------------------------------------

-- Skriver registreringene i `kandidater` (fra `personal.ferie_gi_tilbake`:
-- medarbeider, dato, status, innholdet `foer`, den gamle ID-en `oppforing` og
-- `gjentakelse`) som nye registreringer gjennom `personal.skriv_kalender_internt`,
-- som knytter en forekomst til gjentakelsen igjen (#1145) og normaliserer
-- periodene. Alt eller ingenting: tillater ikke kalenderens regler en av dem
-- (utgått status, kvalifikasjonen, en status som ikke kan stå sammen med det
-- som står der), eller blir en forekomst av en gjentakelse stående løs fordi
-- gjentakelsen ikke lenger har datoen, skrives ingen av dem, og svaret er usant.
create function personal.ferie_skriv_tilbake(fagmiljo uuid, kandidater jsonb)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  skrevet boolean := false;
begin
  perform set_config('personal.gir_tilbake', ferie_skriv_tilbake.kandidater::text, true);
  begin
    perform personal.skriv_kalender_internt(ferie_skriv_tilbake.fagmiljo, (
      select jsonb_agg(
          jsonb_strip_nulls(jsonb_build_object(
            'tid', k -> 'foer' -> 'tid', 'merknad', k -> 'foer' -> 'merknad', 'laast', k -> 'foer' -> 'laast', 'fritak', k -> 'foer' -> 'fritak'))
          || jsonb_build_object('medarbeider', k -> 'medarbeider', 'dato', k -> 'dato', 'oppforing', null, 'revisjon', null, 'status', k -> 'status')
        order by n)
      from jsonb_array_elements(ferie_skriv_tilbake.kandidater) with ordinality y (k, n)));
    if exists (
      select 1 from jsonb_array_elements(ferie_skriv_tilbake.kandidater) k
      where (k -> 'gjentakelse') = 'true'::jsonb and not exists (
        select 1 from personal.oppforinger o
        where o.medarbeider_id = (k ->> 'medarbeider')::uuid and o.dato = (k ->> 'dato')::date
          and o.status_id = k ->> 'status' and o.serie is not null)
    ) then
      raise exception 'Gjentakelsen har ikke lenger datoen.' using errcode = '22023';
    end if;
    skrevet := true;
  exception when sqlstate '22023' then
    -- Dagen står som den er etter avslaget.
    skrevet := false;
  end;
  perform set_config('personal.gir_tilbake', '', true);
  return skrevet;
end;
$$;

revoke all on function personal.ferie_skriv_tilbake(uuid, jsonb) from public, anon, authenticated, service_role;

-- Gir tilbake det registreringene som er avvist i denne transaksjonen
-- (loggradene med opphavet `ferieavslag`), erstattet. For hver avvist
-- registrering følges kjeden av ønske- og ferieregistreringer bakover
-- (godkjenningen og «Ikke vurdert» gir registreringen en ny ID, som i
-- `personal.skjulte_ferieavslag`) til den som kom først. Det den erstattet, er
--   a) statusen den ble byttet fra (loggraden med to ulike statuser), og
--   b) det en bruker fjernet samme dag i samme lagring (celleformen og
--      flervalget fjerner det som ellers sto der).
-- Ikke gitt tilbake:
-- - en registrering uten ID i loggen (eldre enn #1028),
-- - en status fra en felles aktivitet (den kommer tilbake av seg selv, også
--   når den var overstyrt for hånd uten ny status),
-- - en vakt eller oppgave som fordeles (`staffing`),
-- - det kalenderens regler ikke tillater der nå, og en forekomst av en
--   gjentakelse (ikke en periode) som ikke lenger har datoen som unntak,
--   fordi gjentakelsen er endret eller slettet siden
--   (`personal.ferie_skriv_tilbake`).
-- Hver medarbeiders registreringer skrives samlet, så en periode kommer
-- tilbake som én periode; går ikke det, hver for seg.
create function personal.ferie_gi_tilbake(fagmiljo uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  f constant uuid := ferie_gi_tilbake.fagmiljo;
  feriestatuser constant text[] := array(
    select distinct v.status
    from personal.oppsett o
    cross join lateral (values (o.regler -> 'vacation' ->> 'wishStatus'), (o.regler -> 'vacation' ->> 'vacationStatus')) v (status)
    where o.fagmiljo_id = f and o.regler ? 'vacation' and v.status is not null);
  medarbeider uuid;
  a record;
  x record;
  kjede uuid[];
  denne uuid;
  inn personal.endringer;
  status text;
  kandidater jsonb;
  k jsonb;
begin
  for medarbeider in
    select distinct e.medarbeider_id from personal.endringer e
    where e.fagmiljo_id = f and e.opphav = 'ferieavslag' and e.etter is null and e.kl = now() and e.oppforing_id is not null
    order by 1
  loop
    kandidater := '[]';
    for a in
      select e.dato, e.oppforing_id
      from personal.endringer e
      where e.fagmiljo_id = f and e.medarbeider_id = medarbeider
        and e.opphav = 'ferieavslag' and e.etter is null and e.kl = now() and e.oppforing_id is not null
      order by e.dato, e.id
    loop
      -- Kjeden bakover til registreringen som kom først: `inn` er raden den kom med.
      kjede := array[a.oppforing_id];
      denne := a.oppforing_id;
      loop
        inn := null;
        select * into inn from personal.endringer e
        where e.fagmiljo_id = f and e.medarbeider_id = medarbeider and e.dato = a.dato and e.oppforing_id = denne
        order by e.id
        limit 1;
        exit when inn.id is null or inn.foer is null or not (inn.foer ->> 'status' = any (feriestatuser));
        denne := null;
        select p.oppforing_id into denne from personal.endringer p
        where p.fagmiljo_id = f and p.medarbeider_id = medarbeider and p.dato = a.dato
          and p.id < inn.id and p.etter ->> 'status' = inn.foer ->> 'status'
        order by p.id desc
        limit 1;
        if denne is null or denne = any (kjede) then
          inn := null;
          exit;
        end if;
        kjede := kjede || denne;
      end loop;
      continue when inn.id is null;

      for x in
        select y.gammel, y.foer
        from (
          -- a) Byttet fra en annen status: registreringen før er den nyeste raden på dagen som endte i den statusen.
          select (
              select p.oppforing_id from personal.endringer p
              where p.fagmiljo_id = f and p.medarbeider_id = medarbeider and p.dato = a.dato
                and p.id < inn.id and p.etter ->> 'status' = inn.foer ->> 'status'
              order by p.id desc
              limit 1
            ) as gammel, inn.foer, inn.id
          where inn.foer is not null
          union all
          -- b) Fjernet av en bruker i samme lagring.
          select l.oppforing_id, l.foer, l.id
          from personal.endringer l
          where l.fagmiljo_id = f and l.medarbeider_id = medarbeider and l.dato = a.dato
            and l.kl = inn.kl and l.etter is null and l.opphav is null
            and l.oppforing_id <> all (kjede)
            and not (l.foer ->> 'status' = any (feriestatuser))
        ) y
        where y.gammel is not null
          and not exists (
            select 1 from personal.endringer q
            where q.fagmiljo_id = f and q.medarbeider_id = medarbeider and q.dato = a.dato
              and q.oppforing_id = y.gammel and q.opphav = 'aktivitet')
        order by y.id
      loop
        status := x.foer ->> 'status';
        continue when exists (
          select 1 from jsonb_array_elements(coalesce(personal.regler_for(f, a.dato) -> 'staffing', '[]'::jsonb)) s
          where s ->> 'statusId' = status);
        kandidater := kandidater || jsonb_build_object(
          'oppforing', x.gammel, 'medarbeider', medarbeider, 'dato', a.dato, 'status', status, 'foer', x.foer,
          -- En forekomst av en gjentakelse (ikke en periode): ønsket tok den ut av gjentakelsen da det kom.
          'gjentakelse', exists (
            select 1 from personal.statusserier s
            join personal.statusseriehistorikk h on h.serie_id = s.id
            where s.fagmiljo_id = f and s.medarbeider_id = medarbeider
              and h.hendelse = 'unntak' and h.dato = a.dato and h.kl = inn.kl
              and exists (
                select 1 from jsonb_array_elements(h.deler) d
                where d ->> 'status' = status
                  and (d -> 'regel' ->> 'frekvens' is distinct from 'dag' or d -> 'regel' ->> 'intervall' is distinct from '1'))));
      end loop;
    end loop;
    continue when jsonb_array_length(kandidater) = 0;
    if not personal.ferie_skriv_tilbake(f, kandidater) and jsonb_array_length(kandidater) > 1 then
      for k in select y from jsonb_array_elements(kandidater) y loop
        perform personal.ferie_skriv_tilbake(f, jsonb_build_array(k));
      end loop;
    end if;
  end loop;
end;
$$;

revoke all on function personal.ferie_gi_tilbake(uuid) from public, anon, authenticated, service_role;

-- Avviser registreringene i `endringer` (registreringsformen, status null):
-- fjernet med opphavet `ferieavslag` i loggen, og det de erstattet, gis tilbake.
create function personal.ferie_avvis(fagmiljo uuid, endringer jsonb)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform set_config('personal.opphav', 'ferieavslag', true);
  perform personal.skriv_kalender_internt(ferie_avvis.fagmiljo, ferie_avvis.endringer);
  perform set_config('personal.opphav', '', true);
  perform personal.ferie_gi_tilbake(ferie_avvis.fagmiljo);
end;
$$;

revoke all on function personal.ferie_avvis(uuid, jsonb) from public, anon, authenticated, service_role;

-- --- 3. Bekreftelsen ---------------------------------------------------------------

-- Som 20261220123000_personal_ferie_ledig_og_fra_i_dag.sql, med avvisningene gjennom `personal.ferie_avvis`.
create or replace function public.personal_bekreft_ferie(fagmiljo uuid, bekreftelse uuid, vurderinger jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  aktor constant uuid := (select auth.uid());
  innst jsonb;
  tidligere personal.feriebekreftelser;
  x jsonb;
  v personal.ferievurderinger;
  vs personal.ferievurderinger[] := '{}';
  del jsonb;
  dfra date;
  dtil date;
  status_i_art text;
  i_dag date;
  datoer date[];
  alle_datoer date[] := '{}';
  endringer jsonb := '[]';
  planer jsonb := '[]';
  pl jsonb;
  vid uuid;
  vedtak uuid[] := '{}';
  godkjent integer := 0;
  avvist integer := 0;
  resultat jsonb;
begin
  perform personal.krev_skrivetilgang(personal_bekreft_ferie.fagmiljo, 'view');
  perform personal.krev_ferieansvar(personal_bekreft_ferie.fagmiljo);
  if personal_bekreft_ferie.bekreftelse is null then
    raise exception 'Bekreftelsen mangler.' using errcode = '22023';
  end if;
  if jsonb_typeof(personal_bekreft_ferie.vurderinger) is distinct from 'array'
     or jsonb_array_length(personal_bekreft_ferie.vurderinger) not between 1 and 500
     or exists (
       select 1 from jsonb_array_elements(personal_bekreft_ferie.vurderinger) y
       where jsonb_typeof(y) is distinct from 'object' or jsonb_typeof(y -> 'id') is distinct from 'string'
         or (y ->> 'id') !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
         or not personal.er_heltall(y -> 'revisjon')
     ) then
    raise exception 'Vurderingene må være en liste med 1–500 vurderinger med ID og revisjon.' using errcode = '22023';
  end if;
  if (select count(distinct y ->> 'id') from jsonb_array_elements(personal_bekreft_ferie.vurderinger) y)
     <> jsonb_array_length(personal_bekreft_ferie.vurderinger) then
    raise exception 'Samme vurdering er med flere ganger.' using errcode = '22023';
  end if;

  -- Et nytt forsøk med den samme bekreftelsen gir det første svaret.
  perform pg_advisory_xact_lock(hashtextextended('personal.feriebekreftelse:' || personal_bekreft_ferie.bekreftelse::text, 0));
  select * into tidligere from personal.feriebekreftelser b where b.id = personal_bekreft_ferie.bekreftelse;
  if found then
    if tidligere.fagmiljo_id <> personal_bekreft_ferie.fagmiljo or tidligere.aktor is distinct from aktor then
      raise exception 'Bekreftelsen er brukt før.' using errcode = '22023';
    end if;
    return tidligere.svar;
  end if;

  innst := personal.ferieoppsett(personal_bekreft_ferie.fagmiljo);
  if innst is null then
    raise exception 'Fagmiljøet har ikke ferieplanlegging i oppsettet.' using errcode = '22023';
  end if;
  -- Endringene fra fanen lager ingen oppfølgingssak (utløseren under).
  perform set_config('personal.ferievedtak', 'ja', true);

  -- Låsene i samme rekkefølge som en endring i kalenderen (oppsettet, datoene, så ønskene, i
  -- `personal.ferie_etter_dagendring`), så de aldri venter på hverandre i ring. Datoene er
  -- vurderingenes, som aldri endrer endene sine; en vurdering som er borte eller endret, stoppes under.
  select coalesce(array_agg(distinct g::date order by g::date), '{}') into alle_datoer
  from jsonb_array_elements(personal_bekreft_ferie.vurderinger) y
  join personal.ferievurderinger r on r.id = (y ->> 'id')::uuid and r.fagmiljo_id = personal_bekreft_ferie.fagmiljo
  cross join generate_series(r.fra, r.til, interval '1 day') g;
  perform personal.las_oppsett(personal_bekreft_ferie.fagmiljo);
  perform personal.las_dag(personal_bekreft_ferie.fagmiljo, d) from unnest(alle_datoer) d;
  -- Medarbeiderne i fast rekkefølge, så to bekreftelser ikke venter på hverandre.
  perform personal.las_ferieonsker(m.id)
  from (
    select distinct r.medarbeider_id as id
    from jsonb_array_elements(personal_bekreft_ferie.vurderinger) y
    join personal.ferievurderinger r on r.id = (y ->> 'id')::uuid
    order by 1
  ) m;

  for x in select y from jsonb_array_elements(personal_bekreft_ferie.vurderinger) y order by y ->> 'id' loop
    select * into v from personal.ferievurderinger r
    where r.id = (x ->> 'id')::uuid and r.fagmiljo_id = personal_bekreft_ferie.fagmiljo
    for update;
    if not found or v.revisjon <> (x ->> 'revisjon')::integer or not exists (
      select 1 from personal.ferieonsker(personal_bekreft_ferie.fagmiljo, v.medarbeider_id) w
      where w.art = v.art and w.fra = v.fra and w.til = v.til and w.datoer = v.datoer
    ) then
      raise exception 'Vurderingene er endret siden de ble hentet. Hent dem på nytt og bekreft igjen.' using errcode = 'PT409';
    end if;
    vs := vs || v;
  end loop;

  -- Planen per del: hvilke registreringer som endres, og datoene vedtaket gjelder. Bare fra i dag:
  -- passerte dager i et ønske som har begynt, står som de ble.
  i_dag := personal.i_dag(personal_bekreft_ferie.fagmiljo);
  foreach v in array vs loop
    status_i_art := case v.art when 'onske' then innst ->> 'wishStatus' else innst ->> 'vacationStatus' end;
    for del in select d from jsonb_array_elements(v.deler) d loop
      continue when del ->> 'vurdering' is null;
      dfra := (del ->> 'fra')::date;
      dtil := (del ->> 'til')::date;
      datoer := array(
        select o.dato from personal.oppforinger o
        where o.medarbeider_id = v.medarbeider_id and o.status_id = status_i_art and o.dato between greatest(dfra, i_dag) and dtil
          and not exists (select 1 from personal.feriegodkjenninger g where g.medarbeider_id = o.medarbeider_id and g.dato = o.dato)
        order by o.dato);
      continue when cardinality(datoer) = 0;
      planer := planer || jsonb_build_array(jsonb_build_object(
        'vurdering', v.id, 'medarbeider', v.medarbeider_id, 'art', v.art, 'beslutning', case del ->> 'vurdering' when 'godkjenn' then 'godkjent' else 'avvist' end,
        'fra', datoer[1], 'til', datoer[cardinality(datoer)], 'datoer', to_jsonb(datoer)));
      -- Et ønske som godkjennes, får feriestatusen; det som avvises, fjernes. Egenregistrert ferie som godkjennes, står.
      if not (v.art = 'ferie' and del ->> 'vurdering' = 'godkjenn') then
        endringer := endringer || coalesce((
          select jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
              'medarbeider', o.medarbeider_id, 'dato', o.dato, 'oppforing', o.id, 'revisjon', o.revisjon,
              'status', case del ->> 'vurdering' when 'godkjenn' then innst ->> 'vacationStatus' end,
              'tid', case when del ->> 'vurdering' = 'godkjenn' and o.fra_min is not null then jsonb_build_object('start', o.fra_min, 'end', o.til_min) end,
              'merknad', case when del ->> 'vurdering' = 'godkjenn' then o.merknad end,
              'laast', case when del ->> 'vurdering' = 'godkjenn' then o.laast end)) || jsonb_build_object('status',
                case del ->> 'vurdering' when 'godkjenn' then to_jsonb(innst ->> 'vacationStatus') else 'null'::jsonb end,
                'revisjon', o.revisjon)
            order by o.dato)
          from personal.oppforinger o
          where o.medarbeider_id = v.medarbeider_id and o.status_id = status_i_art and o.dato = any (datoer)
        ), '[]'::jsonb);
      end if;
    end loop;
  end loop;

  -- Godkjenningene først; så avvisningene, som loggen merker (`ferieavslag`) og som gir tilbake det de erstattet.
  perform personal.skriv_kalender_internt(personal_bekreft_ferie.fagmiljo, (
    select coalesce(jsonb_agg(e order by n), '[]'::jsonb) from jsonb_array_elements(endringer) with ordinality y (e, n) where e -> 'status' <> 'null'::jsonb));
  perform personal.ferie_avvis(personal_bekreft_ferie.fagmiljo, (
    select coalesce(jsonb_agg(e order by n), '[]'::jsonb) from jsonb_array_elements(endringer) with ordinality y (e, n) where e -> 'status' = 'null'::jsonb));

  insert into personal.feriebekreftelser (id, fagmiljo_id, aktor, svar)
  values (personal_bekreft_ferie.bekreftelse, personal_bekreft_ferie.fagmiljo, aktor, '{}');

  for pl in select y from jsonb_array_elements(planer) y loop
    vid := personal.ferie_vedta(personal_bekreft_ferie.fagmiljo, (pl ->> 'medarbeider')::uuid, pl ->> 'art', pl ->> 'beslutning',
      array(select d::date from jsonb_array_elements_text(pl -> 'datoer') d), personal_bekreft_ferie.bekreftelse, null);
    vedtak := vedtak || vid;
    if pl ->> 'beslutning' = 'godkjent' then
      godkjent := godkjent + 1;
    else
      avvist := avvist + 1;
    end if;
  end loop;

  delete from personal.ferievurderinger r where r.id = any (array(select (y ->> 'id')::uuid from jsonb_array_elements(personal_bekreft_ferie.vurderinger) y));

  resultat := jsonb_build_object('godkjent', godkjent, 'avvist', avvist, 'vedtak', to_jsonb(vedtak));
  update personal.feriebekreftelser b set svar = resultat where b.id = personal_bekreft_ferie.bekreftelse;
  return resultat;
end;
$$;

comment on function public.personal_bekreft_ferie(uuid, uuid, jsonb) is
  'Bekrefter de foreløpige vurderingene samlet, alt eller ingenting, én gang per bekreftelse; bare datoene fra i dag, og et avslag gir tilbake det ønsket erstattet (docs/personal.md §6.6).';

-- --- 4. Omgjøringen ----------------------------------------------------------------

-- Om et avslag kan omgjøres den dagen: medarbeideren er med, og det eneste som
-- står der utenom statuser fra felles aktiviteter, er det avslaget selv ga
-- tilbake og som ikke er endret siden (ingen senere loggrad). En tom dag er
-- ledig som før (`personal.ferie_ledig`). I plpgsql, siden den kalles per dato
-- fra `personal.ferie_omgjorbare` (supabase/AGENTS.md).
create function personal.ferie_ledig_etter_avslag(v personal.ferievedtak, dato date)
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  return coalesce((
      select personal.aktiv_paa(m, ferie_ledig_etter_avslag.dato) from personal.medarbeidere m where m.id = v.medarbeider_id
    ), false)
    and not exists (
      select 1 from personal.oppforinger o
      where o.medarbeider_id = v.medarbeider_id and o.dato = ferie_ledig_etter_avslag.dato and o.aktivitet_rot is null
        and not exists (
          select 1 from personal.endringer t
          where t.fagmiljo_id = v.fagmiljo_id and t.medarbeider_id = o.medarbeider_id and t.dato = o.dato
            and t.oppforing_id = o.id and t.gir_tilbake is not null and t.kl = v.vedtatt_kl
            and not exists (
              select 1 from personal.endringer n
              where n.fagmiljo_id = t.fagmiljo_id and n.medarbeider_id = t.medarbeider_id and n.dato = t.dato
                and n.oppforing_id = t.oppforing_id and n.id > t.id)));
end;
$$;

revoke all on function personal.ferie_ledig_etter_avslag(personal.ferievedtak, date) from public, anon, authenticated, service_role;

-- Som 20261218140000_personal_ferie_endringer.sql, men et avslag kan omgjøres
-- også der det ga tilbake det ønsket erstattet.
create or replace function personal.ferie_omgjorbare(v personal.ferievedtak)
returns date[]
language sql
stable
security definer
set search_path = ''
as $$
  select case
    when v.opphevet_kl is not null then '{}'::date[]
    when v.beslutning = 'godkjent' then
      array(select g.dato from personal.feriegodkjenninger g
            where g.vedtak_id = v.id and g.dato >= personal.i_dag(v.fagmiljo_id) order by g.dato)
    else array(select d from unnest(v.datoer) d
                where d >= personal.i_dag(v.fagmiljo_id) and personal.ferie_ledig_etter_avslag(v, d) order by d)
  end
$$;

-- Som 20261220094600_personal_ferie_overlever.sql, med to endringer:
-- - en godkjent ferie som omgjøres til avvist, avvises gjennom
--   `personal.ferie_avvis`, så det ønsket erstattet, gis tilbake, og
-- - et avslag som omgjøres, tar ut det avslaget ga tilbake (dagene er
--   omgjørbare bare når ingenting annet står der), før registreringene legges
--   inn igjen. Avvises de på nytt, gis det samme tilbake igjen.
create or replace function public.personal_omgjor_ferievedtak(fagmiljo uuid, vedtak uuid, beslutning text, datoer date[])
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  aktor constant uuid := (select auth.uid());
  som uuid;
  innst jsonb;
  v personal.ferievedtak;
  ds date[];
  ny uuid;
begin
  perform personal.krev_skrivetilgang(personal_omgjor_ferievedtak.fagmiljo, 'view');
  perform personal.krev_ferieansvar(personal_omgjor_ferievedtak.fagmiljo);
  if personal_omgjor_ferievedtak.beslutning is null or personal_omgjor_ferievedtak.beslutning not in ('godkjent', 'avvist', 'ikke_vurdert') then
    raise exception 'Ukjent beslutning.' using errcode = '22023';
  end if;
  innst := personal.ferieoppsett(personal_omgjor_ferievedtak.fagmiljo);
  if innst is null then
    raise exception 'Fagmiljøet har ikke ferieplanlegging i oppsettet.' using errcode = '22023';
  end if;
  select * into v from personal.ferievedtak x
  where x.id = personal_omgjor_ferievedtak.vedtak and x.fagmiljo_id = personal_omgjor_ferievedtak.fagmiljo;
  if not found then
    raise exception 'Ukjent vedtak.' using errcode = '22023';
  end if;
  if v.beslutning = personal_omgjor_ferievedtak.beslutning then
    raise exception 'Vedtaket har alt den beslutningen.' using errcode = '22023';
  end if;

  perform set_config('personal.ferievedtak', 'ja', true);
  -- Låsene i samme rekkefølge som en endring i kalenderen: oppsettet, datoene, så ønskene.
  perform personal.las_oppsett(personal_omgjor_ferievedtak.fagmiljo);
  perform personal.las_dag(personal_omgjor_ferievedtak.fagmiljo, d) from (select distinct d from unnest(v.datoer) d order by 1) x;
  perform personal.las_ferieonsker(v.medarbeider_id);
  select * into v from personal.ferievedtak x where x.id = v.id for update;
  if v.opphevet_kl is not null then
    raise exception 'Vedtaket er alt omgjort. Hent arkivet på nytt.' using errcode = 'PT409';
  end if;
  ds := personal.ferie_omgjorbare(v);
  if ds is distinct from array(select distinct d from unnest(personal_omgjor_ferievedtak.datoer) d order by 1) then
    raise exception 'Kalenderen er endret siden arkivet ble hentet. Hent det på nytt.' using errcode = 'PT409';
  end if;
  if cardinality(ds) = 0 then
    raise exception 'Ingen av dagene kan endres: kalenderen er endret siden vedtaket.' using errcode = '22023';
  end if;

  som := personal.meg(personal_omgjor_ferievedtak.fagmiljo, aktor);
  update personal.ferievedtak x set opphevet_kl = now(), opphevet_av = aktor, opphevet_som = som where x.id = v.id;

  if v.beslutning = 'godkjent' then
    delete from personal.feriegodkjenninger g where g.vedtak_id = v.id and g.dato = any (ds);
    update personal.feriesaker s set avklart_kl = now(), avklart_av = aktor, avklart_som = som
    where s.vedtak_id = v.id and s.avklart_kl is null;
    if personal_omgjor_ferievedtak.beslutning = 'avvist' then
      -- Fjernet som en avvisning (`ferieavslag` i loggen, skjult i historikken for andre).
      perform personal.ferie_avvis(personal_omgjor_ferievedtak.fagmiljo, (
        select jsonb_agg(jsonb_build_object('medarbeider', o.medarbeider_id, 'dato', o.dato, 'oppforing', o.id, 'revisjon', o.revisjon, 'status', null)
          order by o.dato)
        from personal.oppforinger o
        where o.medarbeider_id = v.medarbeider_id and o.dato = any (ds) and o.status_id = innst ->> 'vacationStatus'));
      ny := personal.ferie_vedta(personal_omgjor_ferievedtak.fagmiljo, v.medarbeider_id, v.art, 'avvist', ds, null, v.id);
    elsif v.art = 'onske' then
      perform personal.skriv_kalender_internt(personal_omgjor_ferievedtak.fagmiljo, (
        select jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
            'medarbeider', o.medarbeider_id, 'dato', o.dato, 'oppforing', o.id, 'revisjon', o.revisjon, 'status', innst ->> 'wishStatus',
            'tid', case when o.fra_min is not null then jsonb_build_object('start', o.fra_min, 'end', o.til_min) end,
            'merknad', o.merknad, 'laast', o.laast))
          order by o.dato)
        from personal.oppforinger o
        where o.medarbeider_id = v.medarbeider_id and o.dato = any (ds) and o.status_id = innst ->> 'vacationStatus'));
    end if;
  else
    update personal.ferieavslag a set slettet_kl = coalesce(a.slettet_kl, now()) where a.vedtak_id = v.id;
    -- Det avslaget ga tilbake, går ut; så legges hver registrering inn som ny (registreringsformen).
    perform personal.skriv_kalender_internt(personal_omgjor_ferievedtak.fagmiljo, (
      select jsonb_agg(y.endring order by y.dato, y.nr)
      from (
        select o.dato, 0::bigint as nr,
          jsonb_build_object('medarbeider', o.medarbeider_id, 'dato', o.dato, 'oppforing', o.id, 'revisjon', o.revisjon, 'status', null) as endring
        from personal.oppforinger o
        where o.medarbeider_id = v.medarbeider_id and o.dato = any (ds) and o.aktivitet_rot is null
        union all
        select d, coalesce(e.id, 1),
          jsonb_strip_nulls(jsonb_build_object('tid', e.foer -> 'tid', 'merknad', e.foer -> 'merknad', 'laast', e.foer -> 'laast'))
          || jsonb_build_object('medarbeider', v.medarbeider_id, 'dato', d, 'oppforing', null, 'revisjon', null, 'status',
            case when personal_omgjor_ferievedtak.beslutning = 'godkjent' or v.art = 'ferie' then innst ->> 'vacationStatus' else innst ->> 'wishStatus' end)
        from unnest(ds) d
        left join personal.endringer e
          on e.fagmiljo_id = v.fagmiljo_id and e.medarbeider_id = v.medarbeider_id and e.dato = d
         and e.opphav = 'ferieavslag' and e.etter is null and e.kl = v.vedtatt_kl
      ) y));
    if personal_omgjor_ferievedtak.beslutning = 'godkjent' then
      ny := personal.ferie_vedta(personal_omgjor_ferievedtak.fagmiljo, v.medarbeider_id, v.art, 'godkjent', ds, null, v.id);
    end if;
  end if;
  return jsonb_build_object('vedtak', ny, 'datoer', to_jsonb(ds));
end;
$$;

comment on function public.personal_omgjor_ferievedtak(uuid, uuid, text, date[]) is
  'Omgjør et ferievedtak for dagene som kan endres; et avslag gir tilbake det ønsket erstattet, og det viker igjen når avslaget omgjøres (docs/personal.md §6.6).';

-- --- 5. Opphavet følger med --------------------------------------------------------

-- Som 20261217233000_personal_flere_statuser_historikk.sql, men en registrering
-- et ferieavslag ga tilbake, er for opphavet den samme som sto der før ønsket:
-- «lagt inn» er den som la inn statusen den gangen, for alle som spør.
create or replace function public.personal_statusopphav(fagmiljo uuid, medarbeider uuid, dato date, oppforing uuid default null)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  f constant uuid := personal_statusopphav.fagmiljo;
  m constant uuid := personal_statusopphav.medarbeider;
  d constant date := personal_statusopphav.dato;
  r constant text := personal.krev_tilgang(f);
  med_fritak constant boolean := personal.kan(r, 'manageExemption');
  o personal.oppforinger;
  ider uuid[];
  forrige uuid;
begin
  if not (personal.kan(r, 'editCalendar') or coalesce(personal.meg(f, (select auth.uid())) = m, false)) then
    raise exception 'Bare vaktplanansvarlige, lokale administratorer og medarbeideren selv ser hvem som la inn en status.' using errcode = '42501';
  end if;
  if m is null or d is null then
    raise exception 'Medarbeideren og datoen må stå der.' using errcode = '22023';
  end if;
  -- Registreringen; uten ID (en eldre app) den som vises først på dagen (#1028).
  select * into o from personal.oppforinger x
  where x.fagmiljo_id = f and x.medarbeider_id = m and x.dato = d
    and (personal_statusopphav.oppforing is null or x.id = personal_statusopphav.oppforing)
  order by personal.visningsrang(personal.regler_for(x.fagmiljo_id, x.dato), x.status_id), x.id
  limit 1;
  if o.id is null then
    return '{}'::jsonb;
  end if;
  -- Registreringen og dem den er gitt tilbake etter (#1153), den eldste sist.
  ider := array[o.id];
  loop
    forrige := null;
    select e.gir_tilbake into forrige from personal.endringer e
    where e.fagmiljo_id = f and e.medarbeider_id = m and e.dato = d
      and e.oppforing_id = ider[cardinality(ider)] and e.gir_tilbake is not null
    order by e.id
    limit 1;
    exit when forrige is null or forrige = any (ider);
    ider := ider || forrige;
  end loop;

  return (
    -- De synlige endringene av cellen.
    with logg as (
      select x.rad, x.foer, x.etter from (
        select e as rad,
          case when med_fritak then e.foer else e.foer - 'fritak' end as foer,
          case when med_fritak then e.etter else e.etter - 'fritak' end as etter
        from personal.endringer e
        where e.fagmiljo_id = f and e.medarbeider_id = m and e.dato = d
          and e.gir_tilbake is null
          -- Registreringens egne endringer, og de eldre uten ID når den fantes før de fikk ID (én status per dag da).
          and (e.oppforing_id = any (ider) or (e.oppforing_id is null and not exists (
            select 1 from personal.endringer y
            where y.fagmiljo_id = f and y.medarbeider_id = m and y.dato = d and y.oppforing_id = ider[cardinality(ider)] and y.foer is null
          )))
      ) x
      where x.foer is distinct from x.etter
    ),
    inn as (
      select l.rad from logg l
      where l.etter is not null and (l.foer is null or l.foer ->> 'status' is distinct from l.etter ->> 'status')
      order by (l.rad).id desc limit 1
    ),
    sist as (
      select l.rad from logg l
      where l.etter is not null and (l.rad).id > coalesce((select (i.rad).id from inn i), 0)
      order by (l.rad).id desc limit 1
    )
    select jsonb_strip_nulls(jsonb_build_object(
      'lagt_inn', (select personal.opphavsrad(i.rad, o.serie) from inn i),
      'endret', (select personal.opphavsrad(s.rad, o.serie) from sist s)
    ))
  );
end;
$$;

-- --- 6. Historikken for andre enn de ferieansvarlige -------------------------------

-- Som 20261220085300_personal_ferieavslag_historikk.sql, men det et avslag ga
-- tilbake, har for andre enn de ferieansvarlige stått der hele tiden:
-- - raden der statusen ble fjernet for ønsket (overgangen, eller fjerningen i
--   samme lagring), vises ikke,
-- - raden der den ble gitt tilbake, vises ikke, og
-- - radene til registreringen som sto der før, får ID-en til den som står der
--   nå (gjennom flere avslag etter hverandre), så historikken er én registrering.
-- De ferieansvarlige ser alt som det er ført.
create or replace function personal.synlige_endringer(fagmiljo uuid, med_fritak boolean)
returns table (id bigint, medarbeider_id uuid, dato date, kl timestamptz, aktor uuid, aktor_medarbeider uuid, opphav text, foer jsonb, etter jsonb, oppforing_id uuid)
language sql
stable
as $$
  with recursive avvist as materialized (
    select * from personal.skjulte_ferieavslag(synlige_endringer.fagmiljo)
  ),
  gitt as materialized (
    select t.id, t.gir_tilbake as gammel, t.oppforing_id as ny
    from personal.endringer t
    where t.fagmiljo_id = synlige_endringer.fagmiljo and t.gir_tilbake is not null
      and not personal.er_ferieansvarlig(synlige_endringer.fagmiljo, (select auth.uid()))
  ),
  ledd as (
    select g.gammel, g.ny from gitt g
    union all
    select l.gammel, g.ny from ledd l join gitt g on g.gammel = l.ny
  ),
  -- Registreringen som står der nå, for hver som er gitt tilbake.
  videre as materialized (
    select l.gammel, l.ny from ledd l where not exists (select 1 from gitt g where g.gammel = l.ny)
  )
  select x.id, x.medarbeider_id, x.dato, x.kl, x.aktor, x.aktor_medarbeider, x.opphav, x.foer, x.etter, x.oppforing_id
  from (
    select e.id, e.medarbeider_id, e.dato, e.kl, e.aktor, e.aktor_medarbeider,
      case when a.oppforing_id is null then e.opphav end as opphav,
      case when synlige_endringer.med_fritak then e.foer else e.foer - 'fritak' end as foer,
      case
        when a.oppforing_id is not null then null
        when synlige_endringer.med_fritak then e.etter
        else e.etter - 'fritak'
      end as etter,
      coalesce(v.ny, r.oppforing_id) as oppforing_id
    from personal.endringer e
    left join (select distinct s.oppforing_id from avvist s where s.oppforing_id is not null) a on a.oppforing_id = e.oppforing_id
    -- Registreringen raden gjelder: for overgangen inn i en avvist registrering den som sto der før.
    cross join lateral (
      select case
        when a.oppforing_id is null then e.oppforing_id
        else (
          select p.oppforing_id from personal.endringer p
          where p.fagmiljo_id = e.fagmiljo_id and p.medarbeider_id = e.medarbeider_id and p.dato = e.dato
            and p.id < e.id and p.etter ->> 'status' = e.foer ->> 'status'
          order by p.id desc limit 1
        )
      end as oppforing_id
    ) r
    left join videre v on v.gammel = r.oppforing_id
    where e.fagmiljo_id = synlige_endringer.fagmiljo
      and (
        a.oppforing_id is null
        or (
          e.foer ->> 'status' <> e.etter ->> 'status'
          and not exists (
            select 1 from avvist s
            where s.medarbeider_id = e.medarbeider_id and s.dato = e.dato and s.status = e.foer ->> 'status'
          )
        )
      )
      -- Eldre loggrader uten registreringens ID: etter medarbeider, dato og status.
      and not exists (
        select 1 from avvist s
        where e.oppforing_id is null and s.medarbeider_id = e.medarbeider_id and s.dato = e.dato
          and s.status in (e.foer ->> 'status', e.etter ->> 'status')
      )
      -- Det et avslag ga tilbake: verken tilbakeføringen eller fjerningen den opphever.
      and not exists (select 1 from gitt g where g.id = e.id)
      and not (v.gammel is not null and (a.oppforing_id is not null or e.etter is null))
  ) x
  where x.foer is distinct from x.etter
$$;

-- Som 20261220085300_personal_ferieavslag_historikk.sql, men en forekomst et
-- avslag ga tilbake, har for andre enn de ferieansvarlige aldri vært ute av
-- gjentakelsen: revisjonen som tok den ut (`unntak`) og den som knyttet den
-- til igjen (`gjenopprettet`), utelates, og datoen er ikke med blant
-- unntakene i revisjonene imellom.
create or replace function personal.seriebilder(fagmiljo uuid, medarbeider uuid, fra_kl timestamptz, til_kl timestamptz)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  with skjult as materialized (
    select distinct s.id
    from personal.skjulte_ferieavslag(seriebilder.fagmiljo) a
    join personal.statusserier s on s.fagmiljo_id = seriebilder.fagmiljo and s.medarbeider_id = a.medarbeider_id
    join personal.statusseriehistorikk h on h.serie_id = s.id and h.kl <= a.kl
    where (seriebilder.medarbeider is null or a.medarbeider_id = seriebilder.medarbeider)
      and exists (
        select 1 from jsonb_array_elements(h.deler) d
        where d ->> 'status' = a.status
          and (d ->> 'fra')::date <= a.dato
          and coalesce((d ->> 'til')::date, 'infinity'::date) >= a.dato
      )
  ),
  tilbake as materialized (
    select h.serie_id, h.dato, h.kl as til_kl, (
        select max(u.kl) from personal.statusseriehistorikk u
        where u.serie_id = h.serie_id and u.hendelse = 'unntak' and u.dato = h.dato and u.kl < h.kl
      ) as fra_kl
    from personal.endringer t
    join personal.statusserier s on s.fagmiljo_id = t.fagmiljo_id and s.medarbeider_id = t.medarbeider_id
    join personal.statusseriehistorikk h on h.serie_id = s.id and h.hendelse = 'gjenopprettet' and h.dato = t.dato and h.kl = t.kl
    where t.fagmiljo_id = seriebilder.fagmiljo and t.gir_tilbake is not null
      and (seriebilder.medarbeider is null or t.medarbeider_id = seriebilder.medarbeider)
      and not personal.er_ferieansvarlig(seriebilder.fagmiljo, (select auth.uid()))
  )
  select coalesce((
    select jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
      'serie', s.id,
      'medarbeider', s.medarbeider_id,
      'kl', h.kl,
      'hendelse', h.hendelse,
      'dato', h.dato,
      'deler', case when seriebilder.medarbeider is not null and h.hendelse <> 'utvidelse' then h.deler end,
      'unntak', case when seriebilder.medarbeider is not null and h.hendelse <> 'utvidelse' then (
        select coalesce(jsonb_agg(jsonb_build_object('dato', u -> 'dato', 'art', u -> 'art') order by u ->> 'dato'), '[]'::jsonb)
        from jsonb_array_elements(h.unntak) u
        where not exists (
          select 1 from tilbake b
          where b.serie_id = s.id and b.dato = (u ->> 'dato')::date and h.kl >= b.fra_kl and h.kl < b.til_kl)
      ) end
    )) order by h.kl, h.revisjon)
    from personal.statusserier s
    join personal.statusseriehistorikk h on h.serie_id = s.id
    where s.fagmiljo_id = seriebilder.fagmiljo
      and (seriebilder.medarbeider is null or s.medarbeider_id = seriebilder.medarbeider)
      and (seriebilder.fra_kl is null or h.kl >= seriebilder.fra_kl)
      and (seriebilder.til_kl is null or h.kl < seriebilder.til_kl)
      and s.id not in (select x.id from skjult x)
      and not exists (
        select 1 from tilbake b
        where b.serie_id = s.id and b.dato = h.dato
          and ((h.hendelse = 'gjenopprettet' and h.kl = b.til_kl) or (h.hendelse = 'unntak' and h.kl = b.fra_kl)))
  ), '[]'::jsonb)
$$;
