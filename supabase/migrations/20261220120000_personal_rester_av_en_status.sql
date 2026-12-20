-- Rester av «én status per dag» etter #1028 (#1107, del av revisjonen #1072).
--
-- 1. `public.personal_gjenopprett_serieforekomst` (angre av «Bare denne» og
--    «Fjern unntak») slo opp «registreringen på datoen» med medarbeider og dato
--    alene. Med flere statuser samme dag fikk den en tilfeldig av dem, så
--    gjenknyttingen ble avvist (PT409 eller 22023) og forekomsten sto igjen
--    løsrevet. Nå velges registreringen etter det den skal være: den med
--    seriens innhold som ikke alt er i en serie; revisjonen skiller to like.
--    Svaret har hele dagen (`alle`), som de andre cellekommandoene, så appen
--    ikke mister de andre statusene samme dag til neste henting.
-- 2. Visningsrekkefølgen (`personal.cellens_ider`, `personal.erstatterliste`,
--    som `byDisplayPriority`) skilte to like møter med ulike svar på
--    vaktvalget på registreringens tilfeldige ID. Nå skilles de på svaret, det
--    smaleste først («Nei», «Bare vakt 2», «Ja»), så statusens ID, og først
--    til slutt registreringens ID. Hovedstatusen for en dag er dermed den
--    samme uansett hvilken av registreringene som ble lagt inn først.
--
-- Ingen data endres. Uten kombinasjoner i oppsettet har hver dag høyst én
-- registrering, og alt er som før.

-- --- 1. Visningsrekkefølgen -----------------------------------------------------------

-- Hvor mye svaret på vaktvalget åpner for, som `answerWidth`: antallet vakter
-- statusen godtar («Nei» 0, «Bare vakt 2» 1, «Ja» 2). En status uten vaktvalg
-- gir 0. I plpgsql fordi den kalles per rad (supabase/AGENTS.md).
create function personal.svarbredde(regler jsonb, status text)
returns integer
language plpgsql
immutable
set search_path = ''
as $$
declare
  godtar constant jsonb := personal.statusdef(svarbredde.regler, svarbredde.status) -> 'acceptsDuties';
begin
  return case when jsonb_typeof(godtar) = 'array' then jsonb_array_length(godtar) else 0 end;
end;
$$;

revoke all on function personal.svarbredde(jsonb, text) from public, anon, authenticated, service_role;

-- Registreringene hos medarbeideren på datoen i visningsrekkefølgen, som
-- `byDisplayPriority`: prioriteten, hele dagen før klokkeslett, klokkeslettet,
-- svaret på vaktvalget (det smaleste først), statusens ID og registreringens ID.
create or replace function personal.cellens_ider(medarbeider uuid, dato date)
returns uuid[]
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(array_agg(o.id order by personal.visningsrang(r.regler, o.status_id), o.fra_min is not null, o.fra_min, o.til_min,
    personal.svarbredde(r.regler, o.status_id), o.status_id collate "C", o.id::text), '{}')
  from personal.oppforinger o
  cross join lateral (select personal.regler_for(o.fagmiljo_id, o.dato) as regler) r
  where o.medarbeider_id = cellens_ider.medarbeider and o.dato = cellens_ider.dato
$$;

-- Registreringene som JSON for kladden, i den samme rekkefølgen.
create or replace function personal.erstatterliste(ider uuid[])
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(jsonb_agg(personal.oppforing_json(o, false)
    order by personal.visningsrang(r.regler, o.status_id), o.fra_min is not null, o.fra_min, o.til_min,
      personal.svarbredde(r.regler, o.status_id), o.status_id collate "C", o.id::text), '[]'::jsonb)
  from personal.oppforinger o
  cross join lateral (select personal.regler_for(o.fagmiljo_id, o.dato) as regler) r
  where o.id = any (ider)
$$;

-- --- 2. Forekomsten tilbake til serien ------------------------------------------------

-- Som i 20261209140000_personal_fravaersperioder.sql, bortsett fra hvilken
-- registrering som velges når dagen har flere (#1028), og at svaret har hele
-- dagen (`alle`).
create or replace function public.personal_gjenopprett_serieforekomst(fagmiljo uuid, serie uuid, dato date, revisjon bigint)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  r constant text := personal.krev_skrivetilgang(personal_gjenopprett_serieforekomst.fagmiljo, 'editOwnStatus');
  bruker constant uuid := intern.krev_funksjon('personal-gjentakelser', personal_gjenopprett_serieforekomst.fagmiljo);
  meg constant uuid := case when not personal.kan(r, 'editCalendar') then personal.meg(personal_gjenopprett_serieforekomst.fagmiljo, bruker) end;
  s personal.statusserier;
  o personal.oppforinger;
begin
  if personal_gjenopprett_serieforekomst.dato is null or personal_gjenopprett_serieforekomst.revisjon is null then
    raise exception 'Gjentakelsen har feil form.' using errcode = '22023';
  end if;
  perform personal.las_oppsett(personal_gjenopprett_serieforekomst.fagmiljo);
  select * into s from personal.statusserier x
  where x.id = personal_gjenopprett_serieforekomst.serie and x.fagmiljo_id = personal_gjenopprett_serieforekomst.fagmiljo
  for no key update;
  if not found then
    raise exception 'Ukjent gjentakelse.' using errcode = '22023';
  end if;
  if not personal.kan(r, 'editCalendar') and s.medarbeider_id is distinct from meg then
    raise exception 'Du kan bare endre dine egne statuser.' using errcode = '42501';
  end if;
  perform personal.las_dag(s.fagmiljo_id, personal_gjenopprett_serieforekomst.dato);
  -- Dagen kan ha flere registreringer (#1028): den som skal tilbake, har seriens innhold og er ikke i en serie.
  -- Revisjonen skiller to like (to møter); uten noen med seriens innhold er det den klienten viser til.
  select x.* into o
  from personal.oppforinger x
  where x.medarbeider_id = s.medarbeider_id and x.dato = personal_gjenopprett_serieforekomst.dato
  order by exists (select 1 from personal.seriedatoer(s.id, x.dato, x.dato) t
                   where (t.status_id, t.fra_min, t.til_min, t.merknad) is not distinct from (x.status_id, x.fra_min, x.til_min, x.merknad)) desc,
           x.serie is null desc,
           x.revisjon is not distinct from personal_gjenopprett_serieforekomst.revisjon desc,
           x.id
  limit 1;
  if o.id is null or o.revisjon is distinct from personal_gjenopprett_serieforekomst.revisjon then
    raise exception 'Kalenderen er endret av en annen siden den ble hentet. Hent den på nytt.' using errcode = 'PT409';
  end if;
  if o.serie is not null or personal_gjenopprett_serieforekomst.dato < personal.i_dag(s.fagmiljo_id)
     or not exists (select 1 from personal.statusserieunntak u
                    where u.serie_id = s.id and u.dato = personal_gjenopprett_serieforekomst.dato and u.art in ('slettet', 'endret', 'utelatt', 'hoppet_over'))
     or not exists (select 1 from personal.seriedatoer(s.id, personal_gjenopprett_serieforekomst.dato, personal_gjenopprett_serieforekomst.dato) t
                    where (t.status_id, t.fra_min, t.til_min, t.merknad) is not distinct from (o.status_id, o.fra_min, o.til_min, o.merknad)) then
    raise exception 'Datoen kan ikke knyttes til gjentakelsen igjen.' using errcode = '22023';
  end if;
  perform set_config('personal.serieoperasjon', 'ja', true);
  update personal.oppforinger x set serie = s.id where x.id = o.id returning * into o;
  perform set_config('personal.serieoperasjon', '', true);
  delete from personal.statusserieunntak u where u.serie_id = s.id and u.dato = personal_gjenopprett_serieforekomst.dato;
  perform personal.ny_serierevisjon(s.id, 'gjenopprettet', personal_gjenopprett_serieforekomst.dato);
  return jsonb_build_object(
    'oppforinger', jsonb_build_array(jsonb_build_object(
      'medarbeider', o.medarbeider_id, 'dato', o.dato,
      'oppforing', personal.oppforing_json(o, personal.kan(r, 'manageExemption')),
      'alle', personal.cellens_oppforinger(o.medarbeider_id, o.dato, personal.kan(r, 'manageExemption')))),
    'serie', personal.statusserie_json(s));
end;
$$;
