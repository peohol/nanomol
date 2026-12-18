-- Ferieplanleggingen, etappe E (#1046, del av #1041): underfanene
-- «Endringer» og «Arkiv».
--
-- 1. Kolonnene: hvilket vedtak et nytt vedtak erstatter (`erstatter`), og
--    hvem som omgjorde, endret, gjenopprettet og avklarte, som medarbeider
--    (som `vedtatt_som`), så navnene står slik de var.
-- 2. `personal.ferie_vedta`: ett vedtak med godkjenningene eller avslaget og
--    beskjeden til medarbeideren, brukt av bekreftelsen og omgjøringen.
-- 3. Oppfølgingssakene: `public.personal_ferie_saker` (de åpne, med datoene
--    som kan gjenopprettes), `public.personal_avklar_feriesak` og
--    `public.personal_gjenopprett_feriesak`.
-- 4. Arkivet: `public.personal_ferie_arkiv` (vedtakene og de avklarte sakene
--    i et tidsrom) og `public.personal_omgjor_ferievedtak` (tilbake til «Ikke
--    vurdert», godkjent til avvist og omvendt).
-- 5. Fødselsnummerkontrollen i oppsettet hopper over UUID-er (stillingene i
--    `staffingLevels`), som ellers av og til har elleve sifre på rad.
--
-- Omgjøringen og gjenopprettingen rører bare dager som står slik vedtaket
-- etterlot dem: en godkjent dato som fortsatt har godkjenningen fra vedtaket,
-- eller en ledig dag (ingen registrering) etter et avslag. Klienten sender
-- datoene den viste; er kalenderen endret siden, gir det PT409 og ingenting
-- gjøres. Nyere registreringer og publiserte vakter overskrives aldri.
-- Endringene fra fanen lager ingen oppfølgingssak (`personal.ferievedtak`).

-- --- 1. Kolonnene ---------------------------------------------------------------------

alter table personal.ferievedtak
  add column erstatter uuid references personal.ferievedtak (id) on delete set null,
  add column opphevet_som uuid references personal.medarbeidere (id) on delete set null;

create index ferievedtak_erstatter_idx on personal.ferievedtak (erstatter) where erstatter is not null;

comment on column personal.ferievedtak.erstatter is 'Vedtaket dette omgjorde (null: fra bekreftelsen).';
comment on column personal.ferievedtak.opphevet_som is 'Medarbeideren som omgjorde vedtaket.';

alter table personal.feriesaker
  add column endret_som uuid references personal.medarbeidere (id) on delete set null,
  add column avklart_som uuid references personal.medarbeidere (id) on delete set null,
  add column gjenopprettet date[] not null default '{}';

comment on column personal.feriesaker.endret_som is 'Medarbeideren som endret ferien (null: ukjent eller en uten medarbeider i fagmiljøet).';
comment on column personal.feriesaker.gjenopprettet is 'Datoene blant `fjernet` som er gjenopprettet fra fanen.';

-- Hvem som endret ferien, som medarbeider, i sakene fra nå av.
create or replace function personal.ferie_etter_dagendring(fagmiljo uuid, medarbeider uuid, dato date)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  innst constant jsonb := personal.ferieoppsett(ferie_etter_dagendring.fagmiljo);
  g personal.feriegodkjenninger;
  m personal.medarbeidere;
  aktor constant uuid := (select auth.uid());
  avklart boolean;
  som uuid;
begin
  if innst is null then
    return;
  end if;
  select * into g from personal.feriegodkjenninger x
  where x.medarbeider_id = ferie_etter_dagendring.medarbeider and x.dato = ferie_etter_dagendring.dato
  for update;
  if found and not exists (
    select 1 from personal.oppforinger o
    where o.medarbeider_id = ferie_etter_dagendring.medarbeider and o.dato = ferie_etter_dagendring.dato
      and o.status_id = innst ->> 'vacationStatus'
  ) then
    delete from personal.feriegodkjenninger x where x.medarbeider_id = g.medarbeider_id and x.dato = g.dato;
    select * into m from personal.medarbeidere x where x.id = g.medarbeider_id;
    if coalesce(current_setting('personal.ferievedtak', true), '') <> 'ja'
       and g.dato >= personal.i_dag(g.fagmiljo_id)
       and personal.aktiv_paa(m, g.dato) then
      avklart := aktor is not null and personal.er_ferieansvarlig(g.fagmiljo_id, aktor);
      som := case when aktor is not null then personal.meg(g.fagmiljo_id, aktor) end;
      insert into personal.feriesaker as s (fagmiljo_id, medarbeider_id, vedtak_id, fjernet, endret_av, endret_som, avklart_kl, avklart_av, avklart_som)
      values (g.fagmiljo_id, g.medarbeider_id, g.vedtak_id, array[g.dato], aktor, som,
        case when avklart then now() end, case when avklart then aktor end, case when avklart then som end)
      on conflict on constraint feriesaker_en_per_transaksjon do update
      set fjernet = array(select distinct u from unnest(s.fjernet || excluded.fjernet) u order by 1);
    end if;
  end if;

  if exists (
    select 1 from personal.ferievurderinger r
    where r.medarbeider_id = ferie_etter_dagendring.medarbeider
      and ferie_etter_dagendring.dato between r.fra - 31 and r.til + 31
  ) then
    perform personal.las_ferieonsker(ferie_etter_dagendring.medarbeider);
    delete from personal.ferievurderinger r
    where r.medarbeider_id = ferie_etter_dagendring.medarbeider
      and ferie_etter_dagendring.dato between r.fra - 31 and r.til + 31
      and not exists (
        select 1 from personal.ferieonsker(ferie_etter_dagendring.fagmiljo, ferie_etter_dagendring.medarbeider) w
        where w.art = r.art and w.fra = r.fra and w.til = r.til and w.datoer = r.datoer);
  end if;
end;
$$;

-- --- 2. Ett vedtak ---------------------------------------------------------------------

-- Fører inn et vedtak for datoene: godkjent gir godkjenningene, avvist den
-- private markeringen; begge gir en beskjed til medarbeideren. Kalenderen
-- endres av den som kaller. Gir vedtakets ID.
create function personal.ferie_vedta(fagmiljo uuid, medarbeider uuid, art text, beslutning text, datoer date[], bekreftelse uuid, erstatter uuid)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  aktor constant uuid := (select auth.uid());
  vid uuid;
begin
  insert into personal.ferievedtak (fagmiljo_id, medarbeider_id, bekreftelse_id, art, beslutning, fra, til, datoer, vedtatt_av, vedtatt_som, erstatter)
  values (ferie_vedta.fagmiljo, ferie_vedta.medarbeider, ferie_vedta.bekreftelse, ferie_vedta.art, ferie_vedta.beslutning,
    ferie_vedta.datoer[1], ferie_vedta.datoer[cardinality(ferie_vedta.datoer)], ferie_vedta.datoer, aktor,
    personal.meg(ferie_vedta.fagmiljo, aktor), ferie_vedta.erstatter)
  returning id into vid;
  if ferie_vedta.beslutning = 'godkjent' then
    insert into personal.feriegodkjenninger (medarbeider_id, dato, fagmiljo_id, vedtak_id)
    select ferie_vedta.medarbeider, d, ferie_vedta.fagmiljo, vid
    from unnest(ferie_vedta.datoer) d
    on conflict (medarbeider_id, dato) do update set vedtak_id = excluded.vedtak_id;
  else
    insert into personal.ferieavslag (vedtak_id, fagmiljo_id, medarbeider_id, datoer)
    values (vid, ferie_vedta.fagmiljo, ferie_vedta.medarbeider, ferie_vedta.datoer);
  end if;
  insert into personal.feriebeskjeder (fagmiljo_id, medarbeider_id, vedtak_id, beslutning)
  values (ferie_vedta.fagmiljo, ferie_vedta.medarbeider, vid, ferie_vedta.beslutning);
  return vid;
end;
$$;


-- Bekreftelsen fører inn vedtakene med `personal.ferie_vedta`; ellers uendret.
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

  -- Planen per del: hvilke registreringer som endres, og datoene vedtaket gjelder.
  foreach v in array vs loop
    status_i_art := case v.art when 'onske' then innst ->> 'wishStatus' else innst ->> 'vacationStatus' end;
    for del in select d from jsonb_array_elements(v.deler) d loop
      continue when del ->> 'vurdering' is null;
      dfra := (del ->> 'fra')::date;
      dtil := (del ->> 'til')::date;
      datoer := array(
        select o.dato from personal.oppforinger o
        where o.medarbeider_id = v.medarbeider_id and o.status_id = status_i_art and o.dato between dfra and dtil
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

  -- Godkjenningene først; så avvisningene, som loggen merker (`ferieavslag`, avsnitt 7b).
  perform personal.skriv_kalender_internt(personal_bekreft_ferie.fagmiljo, (
    select coalesce(jsonb_agg(e order by n), '[]'::jsonb) from jsonb_array_elements(endringer) with ordinality y (e, n) where e -> 'status' <> 'null'::jsonb));
  perform set_config('personal.opphav', 'ferieavslag', true);
  perform personal.skriv_kalender_internt(personal_bekreft_ferie.fagmiljo, (
    select coalesce(jsonb_agg(e order by n), '[]'::jsonb) from jsonb_array_elements(endringer) with ordinality y (e, n) where e -> 'status' = 'null'::jsonb));
  perform set_config('personal.opphav', '', true);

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
  'Bekrefter de foreløpige vurderingene samlet, alt eller ingenting, én gang per bekreftelse (docs/personal.md §6.6).';

-- --- 3. Dagene som kan endres -------------------------------------------------------------

-- Om dagen er ledig hos medarbeideren: ingen registrering, og medarbeideren er
-- aktiv i fagmiljøet den dagen.
create function personal.ferie_ledig(medarbeider uuid, dato date)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select not exists (
      select 1 from personal.oppforinger o where o.medarbeider_id = ferie_ledig.medarbeider and o.dato = ferie_ledig.dato)
    and coalesce((select personal.aktiv_paa(m, ferie_ledig.dato) from personal.medarbeidere m where m.id = ferie_ledig.medarbeider), false)
$$;

-- Datoene en omgjøring av vedtaket rører, fra i dag (det passerte står som
-- det ble): for et godkjent vedtak datoene som fortsatt har godkjenningen fra
-- det, for et avslag de ledige dagene. Et omgjort vedtak har ingen.
create function personal.ferie_omgjorbare(v personal.ferievedtak)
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
                where d >= personal.i_dag(v.fagmiljo_id) and personal.ferie_ledig(v.medarbeider_id, d) order by d)
  end
$$;

-- Datoene i en åpen sak som kan gjenopprettes: fjernet, ikke gjenopprettet,
-- fra i dag og ledige, så lenge vedtaket står.
create function personal.feriesak_gjenopprettbare(s personal.feriesaker)
returns date[]
language sql
stable
security definer
set search_path = ''
as $$
  select case
    when s.avklart_kl is not null
      or exists (select 1 from personal.ferievedtak v where v.id = s.vedtak_id and v.opphevet_kl is not null) then '{}'::date[]
    else array(
      select d from unnest(s.fjernet) d
      where not d = any (s.gjenopprettet) and d >= personal.i_dag(s.fagmiljo_id) and personal.ferie_ledig(s.medarbeider_id, d)
      order by d)
  end
$$;

-- En sak og et vedtak som JSON, til fanen.
create function personal.feriesak_json(s personal.feriesaker)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'id', s.id, 'medarbeider', s.medarbeider_id,
    'vedtak', (select jsonb_build_object('id', v.id, 'art', v.art, 'fra', v.fra, 'til', v.til, 'datoer', to_jsonb(v.datoer))
               from personal.ferievedtak v where v.id = s.vedtak_id),
    'fjernet', to_jsonb(s.fjernet), 'gjenopprettet', to_jsonb(s.gjenopprettet),
    'kl', s.opprettet_kl, 'endret_som', s.endret_som,
    'avklart_kl', s.avklart_kl, 'avklart_som', s.avklart_som,
    'gjenopprettbare', to_jsonb(personal.feriesak_gjenopprettbare(s)))
$$;

create function personal.ferievedtak_json(v personal.ferievedtak)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'id', v.id, 'medarbeider', v.medarbeider_id, 'art', v.art, 'beslutning', v.beslutning,
    'fra', v.fra, 'til', v.til, 'datoer', to_jsonb(v.datoer),
    'vedtatt_som', v.vedtatt_som, 'vedtatt_kl', v.vedtatt_kl,
    'opphevet_som', v.opphevet_som, 'opphevet_kl', v.opphevet_kl,
    'erstatter', v.erstatter,
    'erstattet_av', (select x.id from personal.ferievedtak x where x.erstatter = v.id order by x.vedtatt_kl limit 1),
    'avslag_slettet', v.opphevet_kl is null and exists (
      select 1 from personal.ferieavslag a where a.vedtak_id = v.id and a.slettet_kl is not null),
    'omgjorbare', to_jsonb(personal.ferie_omgjorbare(v)))
$$;

-- --- 4. Oppfølgingssakene ----------------------------------------------------------------

-- De åpne sakene i fagmiljøet, eldste først, bare for de ferieansvarlige.
create function public.personal_ferie_saker(fagmiljo uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform personal.krev_tilgang(personal_ferie_saker.fagmiljo, 'view');
  perform personal.krev_ferieansvar(personal_ferie_saker.fagmiljo);
  return coalesce((
    select jsonb_agg(personal.feriesak_json(s) order by s.opprettet_kl, s.id)
    from personal.feriesaker s
    where s.fagmiljo_id = personal_ferie_saker.fagmiljo and s.avklart_kl is null
  ), '[]'::jsonb);
end;
$$;

comment on function public.personal_ferie_saker(uuid) is
  'De åpne oppfølgingssakene om endret godkjent ferie, bare for de ferieansvarlige (docs/personal.md §6.6).';

-- «Avklart»: saken flyttes til arkivet. Gir om den ble avklart nå (false: alt
-- avklart, eller ikke i fagmiljøet).
create function public.personal_avklar_feriesak(fagmiljo uuid, sak uuid)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  aktor constant uuid := (select auth.uid());
begin
  perform personal.krev_skrivetilgang(personal_avklar_feriesak.fagmiljo, 'view');
  perform personal.krev_ferieansvar(personal_avklar_feriesak.fagmiljo);
  update personal.feriesaker s
  set avklart_kl = now(), avklart_av = aktor, avklart_som = personal.meg(personal_avklar_feriesak.fagmiljo, aktor)
  where s.id = personal_avklar_feriesak.sak and s.fagmiljo_id = personal_avklar_feriesak.fagmiljo and s.avklart_kl is null;
  return found;
end;
$$;

comment on function public.personal_avklar_feriesak(uuid, uuid) is
  'Markerer en oppfølgingssak som avklart, uten kommentar (docs/personal.md §6.6).';

-- Gjenoppretter den godkjente ferien på datoene klienten viste (`datoer`, de
-- som kan gjenopprettes): feriestatusen igjen, med godkjenningen fra det samme
-- vedtaket. Er saken eller kalenderen endret siden, PT409. Er alle de fjernede
-- datoene gjenopprettet, er saken avklart. Gir saken.
create function public.personal_gjenopprett_feriesak(fagmiljo uuid, sak uuid, datoer date[])
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  aktor constant uuid := (select auth.uid());
  innst jsonb;
  s personal.feriesaker;
  ds date[];
begin
  perform personal.krev_skrivetilgang(personal_gjenopprett_feriesak.fagmiljo, 'view');
  perform personal.krev_ferieansvar(personal_gjenopprett_feriesak.fagmiljo);
  if coalesce(cardinality(personal_gjenopprett_feriesak.datoer), 0) = 0 then
    raise exception 'Datoene mangler.' using errcode = '22023';
  end if;
  innst := personal.ferieoppsett(personal_gjenopprett_feriesak.fagmiljo);
  if innst is null then
    raise exception 'Fagmiljøet har ikke ferieplanlegging i oppsettet.' using errcode = '22023';
  end if;
  select * into s from personal.feriesaker x
  where x.id = personal_gjenopprett_feriesak.sak and x.fagmiljo_id = personal_gjenopprett_feriesak.fagmiljo;
  if not found then
    raise exception 'Ukjent sak.' using errcode = '22023';
  end if;

  perform set_config('personal.ferievedtak', 'ja', true);
  -- Låsene i samme rekkefølge som en endring i kalenderen: oppsettet, datoene, så ønskene.
  perform personal.las_oppsett(personal_gjenopprett_feriesak.fagmiljo);
  perform personal.las_dag(personal_gjenopprett_feriesak.fagmiljo, d) from (select distinct d from unnest(s.fjernet) d order by 1) x;
  perform personal.las_ferieonsker(s.medarbeider_id);
  select * into s from personal.feriesaker x where x.id = s.id for update;

  ds := personal.feriesak_gjenopprettbare(s);
  if ds is distinct from array(select distinct d from unnest(personal_gjenopprett_feriesak.datoer) d order by 1) then
    raise exception 'Kalenderen eller saken er endret siden den ble hentet. Hent den på nytt.' using errcode = 'PT409';
  end if;

  perform personal.skriv_kalender_internt(personal_gjenopprett_feriesak.fagmiljo, (
    select jsonb_agg(jsonb_build_object('medarbeider', s.medarbeider_id, 'dato', d, 'status', innst ->> 'vacationStatus') order by d)
    from unnest(ds) d));
  insert into personal.feriegodkjenninger (medarbeider_id, dato, fagmiljo_id, vedtak_id)
  select s.medarbeider_id, d, personal_gjenopprett_feriesak.fagmiljo, s.vedtak_id from unnest(ds) d
  on conflict (medarbeider_id, dato) do update set vedtak_id = excluded.vedtak_id;

  update personal.feriesaker x
  set gjenopprettet = array(select distinct d from unnest(x.gjenopprettet || ds) d order by 1),
    avklart_kl = case when x.fjernet <@ (x.gjenopprettet || ds) then now() end,
    avklart_av = case when x.fjernet <@ (x.gjenopprettet || ds) then aktor end,
    avklart_som = case when x.fjernet <@ (x.gjenopprettet || ds) then personal.meg(personal_gjenopprett_feriesak.fagmiljo, aktor) end
  where x.id = s.id
  returning * into s;
  return personal.feriesak_json(s);
end;
$$;

comment on function public.personal_gjenopprett_feriesak(uuid, uuid, date[]) is
  'Gjenoppretter godkjent ferie som ble fjernet, på ledige dager fra i dag (docs/personal.md §6.6).';

-- --- 5. Arkivet og omgjøringen -----------------------------------------------------------

-- Vedtakene og de avklarte sakene som gjelder datoer i tidsrommet (høyst 800
-- dager), nyeste først, bare for de ferieansvarlige.
create function public.personal_ferie_arkiv(fagmiljo uuid, fra date, til date)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform personal.krev_tilgang(personal_ferie_arkiv.fagmiljo, 'view');
  perform personal.krev_ferieansvar(personal_ferie_arkiv.fagmiljo);
  if personal_ferie_arkiv.fra is null or personal_ferie_arkiv.til is null or personal_ferie_arkiv.til < personal_ferie_arkiv.fra
     or personal_ferie_arkiv.til - personal_ferie_arkiv.fra > 800 then
    raise exception 'Velg et tidsrom på høyst 800 dager.' using errcode = '22023';
  end if;
  return jsonb_build_object(
    'vedtak', coalesce((
      select jsonb_agg(personal.ferievedtak_json(v) order by v.fra desc, v.vedtatt_kl desc, v.id)
      from personal.ferievedtak v
      where v.fagmiljo_id = personal_ferie_arkiv.fagmiljo and v.fra <= personal_ferie_arkiv.til and v.til >= personal_ferie_arkiv.fra
    ), '[]'::jsonb),
    'saker', coalesce((
      select jsonb_agg(personal.feriesak_json(s) order by s.avklart_kl desc, s.id)
      from personal.feriesaker s
      where s.fagmiljo_id = personal_ferie_arkiv.fagmiljo and s.avklart_kl is not null
        and s.fjernet[1] <= personal_ferie_arkiv.til and s.fjernet[cardinality(s.fjernet)] >= personal_ferie_arkiv.fra
    ), '[]'::jsonb));
end;
$$;

comment on function public.personal_ferie_arkiv(uuid, date, date) is
  'Arkivet: ferievedtakene og de avklarte sakene i et tidsrom, bare for de ferieansvarlige (docs/personal.md §6.6).';

-- Omgjør et vedtak på datoene klienten viste (`datoer`, de omgjøringen rører,
-- `personal.ferie_omgjorbare`):
--
-- - godkjent → avvist: feriestatusen fjernes (som en avvisning), og et nytt
--   vedtak gir markeringen og beskjeden;
-- - godkjent → ikke vurdert: godkjenningen går bort; et ønske får
--   ønskestatusen igjen, egenregistrert ferie står;
-- - avvist → godkjent: de ledige dagene får feriestatusen, og et nytt vedtak
--   gir godkjenningen og beskjeden;
-- - avvist → ikke vurdert: de ledige dagene får statusen ønsket hadde.
--
-- Det gamle vedtaket oppheves (beskjeden og varselet om det går bort), og et
-- avslag mister markeringen. Åpne saker om vedtaket er avklart. Er vedtaket
-- alt omgjort eller kalenderen endret siden, PT409. Gir `{vedtak, datoer}`
-- (det nye vedtaket, eller null ved «Ikke vurdert»).
create function public.personal_omgjor_ferievedtak(fagmiljo uuid, vedtak uuid, beslutning text, datoer date[])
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
      perform set_config('personal.opphav', 'ferieavslag', true);
      perform personal.skriv_kalender_internt(personal_omgjor_ferievedtak.fagmiljo, (
        select jsonb_agg(jsonb_build_object('medarbeider', o.medarbeider_id, 'dato', o.dato, 'oppforing', o.id, 'revisjon', o.revisjon, 'status', null)
          order by o.dato)
        from personal.oppforinger o
        where o.medarbeider_id = v.medarbeider_id and o.dato = any (ds) and o.status_id = innst ->> 'vacationStatus'));
      perform set_config('personal.opphav', '', true);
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
    perform personal.skriv_kalender_internt(personal_omgjor_ferievedtak.fagmiljo, (
      select jsonb_agg(jsonb_build_object('medarbeider', v.medarbeider_id, 'dato', d, 'status',
          case when personal_omgjor_ferievedtak.beslutning = 'godkjent' or v.art = 'ferie' then innst ->> 'vacationStatus' else innst ->> 'wishStatus' end)
        order by d)
      from unnest(ds) d));
    if personal_omgjor_ferievedtak.beslutning = 'godkjent' then
      ny := personal.ferie_vedta(personal_omgjor_ferievedtak.fagmiljo, v.medarbeider_id, v.art, 'godkjent', ds, null, v.id);
    end if;
  end if;
  return jsonb_build_object('vedtak', ny, 'datoer', to_jsonb(ds));
end;
$$;

comment on function public.personal_omgjor_ferievedtak(uuid, uuid, text, date[]) is
  'Omgjør et ferievedtak (til «Ikke vurdert», godkjent til avvist og omvendt) på dagene som står slik vedtaket etterlot dem (docs/personal.md §6.6).';

-- --- 6. Rettighetene ---------------------------------------------------------------------

revoke all on function personal.ferie_etter_dagendring(uuid, uuid, date) from public, anon, authenticated, service_role;
revoke all on function personal.ferie_vedta(uuid, uuid, text, text, date[], uuid, uuid) from public, anon, authenticated, service_role;
revoke all on function personal.ferie_ledig(uuid, date) from public, anon, authenticated, service_role;
revoke all on function personal.ferie_omgjorbare(personal.ferievedtak) from public, anon, authenticated, service_role;
revoke all on function personal.feriesak_gjenopprettbare(personal.feriesaker) from public, anon, authenticated, service_role;
revoke all on function personal.feriesak_json(personal.feriesaker) from public, anon, authenticated, service_role;
revoke all on function personal.ferievedtak_json(personal.ferievedtak) from public, anon, authenticated, service_role;
revoke all on function public.personal_bekreft_ferie(uuid, uuid, jsonb) from public, anon, authenticated, service_role;
revoke all on function public.personal_ferie_saker(uuid) from public, anon, authenticated, service_role;
revoke all on function public.personal_avklar_feriesak(uuid, uuid) from public, anon, authenticated, service_role;
revoke all on function public.personal_gjenopprett_feriesak(uuid, uuid, date[]) from public, anon, authenticated, service_role;
revoke all on function public.personal_ferie_arkiv(uuid, date, date) from public, anon, authenticated, service_role;
revoke all on function public.personal_omgjor_ferievedtak(uuid, uuid, text, date[]) from public, anon, authenticated, service_role;
grant execute on function public.personal_bekreft_ferie(uuid, uuid, jsonb) to authenticated;
grant execute on function public.personal_ferie_saker(uuid) to authenticated;
grant execute on function public.personal_avklar_feriesak(uuid, uuid) to authenticated;
grant execute on function public.personal_gjenopprett_feriesak(uuid, uuid, date[]) to authenticated;
grant execute on function public.personal_ferie_arkiv(uuid, date, date) to authenticated;
grant execute on function public.personal_omgjor_ferievedtak(uuid, uuid, text, date[]) to authenticated;

-- --- 7. Stillings-ID-ene i oppsettet ---------------------------------------------------------

-- Som i 20261218100000_personal_ferie_grunnmur.sql, men en UUID (stillingene
-- i `staffingLevels.groups[].categories`) er en ID og ingen tekst: den kan ha
-- elleve sifre på rad uten å ligne et fødselsnummer. `create or replace`
-- beholder funksjonen, så kontrollen `oppsett_regler_gyldige` følger med.
create or replace function personal.oppsettformfeil(regler jsonb)
returns text[]
language plpgsql
immutable
set search_path = ''
as $$
declare
  feil text[];
  v jsonb;
  l jsonb;
  g jsonb;
  k text;
  id_form constant text := '^[a-z0-9]+(-[a-z0-9]+)*$';
  uuid_form constant text := '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$';
begin
  if jsonb_typeof(regler) is distinct from 'object' then
    return personal.oppsettformfeil_1028(regler);
  end if;
  feil := personal.oppsettformfeil_1028(regler - 'vacation' - 'staffingLevels');
  v := regler -> 'vacation';
  if v is not null and (jsonb_typeof(v) is distinct from 'object'
     or jsonb_typeof(v -> 'wishStatus') is distinct from 'string' or jsonb_typeof(v -> 'vacationStatus') is distinct from 'string'
     or (v ? 'changeNotice' and jsonb_typeof(v -> 'changeNotice') is distinct from 'string')
     or exists (select 1 from jsonb_object_keys(v) x where x not in ('wishStatus', 'vacationStatus', 'changeNotice'))) then
    feil := feil || 'Ferieplanleggingen har feil form.'::text;
  end if;
  l := regler -> 'staffingLevels';
  if l is not null then
    if jsonb_typeof(l) is distinct from 'object' or jsonb_typeof(l -> 'groups') is distinct from 'array'
       or jsonb_array_length(l -> 'groups') > 12
       or exists (select 1 from jsonb_object_keys(l) x where x <> 'groups') then
      feil := feil || 'Stillingsgruppene har feil form.'::text;
    else
      for g in select value from jsonb_array_elements(l -> 'groups') loop
        if jsonb_typeof(g) is distinct from 'object' or jsonb_typeof(g -> 'id') is distinct from 'string'
           or jsonb_typeof(g -> 'name') is distinct from 'string' or jsonb_typeof(g -> 'categories') is distinct from 'array'
           or exists (select 1 from jsonb_object_keys(g) x where x not in ('id', 'name', 'categories', 'vulnerableBelow', 'criticalBelow')) then
          feil := feil || 'Stillingsgruppene har feil form.'::text;
        elsif not (g ->> 'id' ~ id_form and char_length(g ->> 'id') <= 40) then
          feil := feil || 'Oppsettet har feil form: en ID kan bare ha små bokstaver, sifre og bindestrek.'::text;
        end if;
      end loop;
    end if;
  end if;
  -- Ingen tekst i ferieplanleggingen kan ligne et fødselsnummer (som resten av oppsettet).
  for k in
    select x #>> '{}' from jsonb_path_query(jsonb_build_array(v, l), 'strict $.**') x
    where jsonb_typeof(x) = 'string' and (x #>> '{}') !~ uuid_form
  loop
    if personal.ligner_fodselsnummer(k) then
      feil := feil || 'Oppsettet kan ikke inneholde tekst som ligner et fødselsnummer.'::text;
      exit;
    end if;
  end loop;
  return array(select distinct f from unnest(feil) f order by f);
end;
$$;
