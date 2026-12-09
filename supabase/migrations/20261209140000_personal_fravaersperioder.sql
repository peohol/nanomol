-- Personal: fraværsperioder og sammenhengende statuser (#843,
-- docs/personal-aktiviteter.md §13, docs/personal-database.md,
-- «Fraværsperioder og forløp»).
--
-- En fraværsperiode er en gjentakende status (personal-aktiviteter.md
-- §9.3–9.4) med regelen «hver dag» og en til-dato eller uten slutt. Lagringen,
-- unntakene, konfliktene, angre og materialiseringen er de samme som for
-- andre gjentakelser, så migrasjonen endrer ingen kommando for seriene og
-- ingen registrering. Den gjør tre ting:
--
-- 1. `personal.oppsettformfeil` godtar det valgfrie feltet `period` på en
--    status (`fixed`: med til-dato, `open`: også på ubestemt tid), som
--    `StatusDefinition` i types.ts, og bare for fravær som kan gjentas (som
--    `validateRules`). Ellers uendret fra
--    20261201160000_personal_fast_bemanning.sql.
-- 2. Hvert fagmiljø med et oppsett der Borte, Ferie eller Ønske om fri finnes
--    uten feltet, får en ny versjon fra i dag med `period` på dem: Borte
--    `open`, Ferie og Ønske om fri `fixed`, som i standardkatalogen
--    (catalog.ts). En status som ikke kan gjentas der (bemannet o.l.), får
--    ikke feltet. Ingen registrering, serie, kladd eller publisert plan
--    endres.
-- 3. `public.personal_forlop(fagmiljo, fra, til)`: forløpene av samme status
--    på påfølgende dager som berører tidsrommet, med den faktiske starten og
--    slutten også utenfor det, og om forløpet fortsetter på ubestemt tid (den
--    siste dagen er en forekomst av en serie uten slutt, og forløpet når så
--    langt serien er skrevet). Lesing med rollen `view`, som
--    `personal_kalender`: bare den operative kalenderen, aldri kladden.
--
-- Tilbakeføring: en ny versjon av oppsettet uten feltet, og en migrasjon som
-- fjerner funksjonen. Ingenting slettes.

-- --- 1. Formen på oppsettet --------------------------------------------------------

create or replace function personal.oppsettformfeil(regler jsonb)
returns text[]
language plpgsql
immutable
set search_path = ''
as $$
declare
  feil text[] := '{}';
  x jsonb;
  k text;
  id_form constant text := '^([a-z0-9]+(-[a-z0-9]+)*)?$';
  -- Typene til feltene: obligatoriske og valgfrie.
  gruppefelt constant jsonb := '{"id": "string", "name": "string"}';
  statusfelt constant jsonb := '{"id": "string", "name": "string", "group": "string", "icon": "string", "tone": "string", "uniquePerDay": "boolean", "requiresQualification": "boolean", "active": "boolean"}';
  statusvalg constant jsonb := '{"present": "*", "highlighted": "boolean", "wish": "boolean", "description": "string", "dutyExemption": "string", "period": "string"}';
  behovfelt constant jsonb := '{"statusId": "string", "perWeekday": "array", "onHolidays": "boolean"}';
  behovvalg constant jsonb := '{"categoryWeights": "object", "load": "*"}';
  kalenderfelt constant jsonb := '{"weekdays": "*", "holidays": "*"}';
  kalendervalg constant jsonb := '{"holidayCalendar": "*"}';
begin
  if jsonb_typeof(regler) is distinct from 'object' then
    return array['Oppsettet har feil form: reglene må være et objekt.'];
  end if;
  feil := feil || personal.feltfeil(regler, '{"groups": "array", "statuses": "array", "staffing": "array"}', '{"workCalendar": "object", "allocation": "object", "fixedStaffing": "boolean"}', 'reglene');
  if cardinality(feil) > 0 then
    return feil;
  end if;
  if jsonb_array_length(regler -> 'groups') > 12 or jsonb_array_length(regler -> 'statuses') > 60 or jsonb_array_length(regler -> 'staffing') > 60 then
    feil := feil || 'Oppsettet har feil form: for mange visningsgrupper, statuser eller bemanningsbehov.'::text;
  end if;
  for x in select value from jsonb_array_elements(regler -> 'groups') loop
    feil := feil || personal.feltfeil(x, gruppefelt, '{}', 'en visningsgruppe');
    if jsonb_typeof(x -> 'id') = 'string' and not (x ->> 'id' ~ id_form and char_length(x ->> 'id') <= 40) then
      feil := feil || 'Oppsettet har feil form: en ID kan bare ha små bokstaver, sifre og bindestrek.'::text;
    end if;
    if jsonb_typeof(x -> 'name') = 'string' and char_length(x ->> 'name') > 60 then
      feil := feil || 'Oppsettet har feil form: et navn kan være høyst 60 tegn.'::text;
    end if;
  end loop;
  for x in select value from jsonb_array_elements(regler -> 'statuses') loop
    feil := feil || personal.feltfeil(x, statusfelt, statusvalg, 'en status');
    if jsonb_typeof(x -> 'id') = 'string' and not (x ->> 'id' ~ id_form and char_length(x ->> 'id') <= 40) then
      feil := feil || 'Oppsettet har feil form: en ID kan bare ha små bokstaver, sifre og bindestrek.'::text;
    end if;
    if jsonb_typeof(x -> 'name') = 'string' and char_length(x ->> 'name') > 60 then
      feil := feil || 'Oppsettet har feil form: et navn kan være høyst 60 tegn.'::text;
    end if;
    if jsonb_typeof(x -> 'description') = 'string' and char_length(x ->> 'description') > 300 then
      feil := feil || 'Oppsettet har feil form: en beskrivelse kan være høyst 300 tegn.'::text;
    end if;
    -- Fraværsperioder (#843), som `validateRules`: et kjent valg, og bare for
    -- fravær som kan gjentas (ikke til stede, ikke én per dag, ikke fremhevet
    -- og ikke bemannet).
    if x ? 'period' then
      if (x ->> 'period') is distinct from 'fixed' and (x ->> 'period') is distinct from 'open' then
        feil := feil || format('«%s» har ukjent periodevalg.', x ->> 'name');
      elsif (x -> 'present') = 'true'::jsonb or (x -> 'uniquePerDay') = 'true'::jsonb or (x -> 'highlighted') = 'true'::jsonb
         or exists (select 1 from jsonb_array_elements(regler -> 'staffing') b where b ->> 'statusId' = x ->> 'id') then
        feil := feil || format('«%s» kan ikke registreres som periode: bare fravær som kan gjentas.', x ->> 'name');
      end if;
    end if;
  end loop;
  for x in select value from jsonb_array_elements(regler -> 'staffing') loop
    feil := feil || personal.feltfeil(x, behovfelt, behovvalg, 'et bemanningsbehov');
    if jsonb_typeof(x -> 'perWeekday') = 'array' and jsonb_array_length(x -> 'perWeekday') > 7 then
      feil := feil || 'Oppsettet har feil form: et bemanningsbehov har for mange ukedager.'::text;
    end if;
    if jsonb_typeof(x -> 'categoryWeights') = 'object' then
      if (select count(*) from jsonb_object_keys(x -> 'categoryWeights')) > 60
         or exists (select 1 from jsonb_object_keys(x -> 'categoryWeights') n where char_length(n) not between 1 and 60) then
        feil := feil || 'Oppsettet har feil form: rollevektene har for mange eller for lange nøkler.'::text;
      end if;
    end if;
  end loop;
  if regler ? 'workCalendar' then
    feil := feil || personal.feltfeil(regler -> 'workCalendar', kalenderfelt, kalendervalg, 'arbeidskalenderen');
  end if;
  if regler ? 'allocation' and (select count(*) from jsonb_object_keys(regler -> 'allocation')) > 30 then
    feil := feil || 'Oppsettet har feil form: for mange innstillinger i vaktfordelingen.'::text;
  end if;
  -- Ingen tekst i oppsettet kan ligne et fødselsnummer (docs/pasientopplysninger.md).
  for k in select v #>> '{}' from jsonb_path_query(regler, 'strict $.**') v where jsonb_typeof(v) = 'string' loop
    if personal.ligner_fodselsnummer(k) then
      feil := feil || 'Oppsettet kan ikke inneholde tekst som ligner et fødselsnummer.'::text;
      exit;
    end if;
  end loop;
  return array(select distinct f from unnest(feil) f order by f);
end;
$$;

revoke all on function personal.oppsettformfeil(jsonb) from public, anon, authenticated, service_role;

-- --- 2. Statusene som kan være perioder ---------------------------------------------

do $fravaersperioder$
declare
  f record;
  forrige personal.oppsett;
  regler jsonb;
  feil text[];
  arter constant jsonb := '{"borte": "open", "ferie": "fixed", "onske-fri": "fixed"}';
begin
  for f in select distinct o.fagmiljo_id as id from personal.oppsett o order by 1 loop
    forrige := personal.gjeldende_oppsett(f.id);
    continue when forrige.versjon is null;
    continue when not exists (
      select 1 from jsonb_array_elements(forrige.regler -> 'statuses') s
      where arter ? (s ->> 'id') and not s ? 'period' and personal.kan_gjentas(forrige.regler, s ->> 'id')
    );
    regler := jsonb_set(forrige.regler, '{statuses}', (
      select jsonb_agg(case
          when arter ? (s ->> 'id') and not s ? 'period' and personal.kan_gjentas(forrige.regler, s ->> 'id') and (s -> 'present') is distinct from 'true'::jsonb
            then s || jsonb_build_object('period', arter ->> (s ->> 'id'))
          else s
        end order by n)
      from jsonb_array_elements(forrige.regler -> 'statuses') with ordinality x(s, n)
    ));
    feil := personal.oppsettfeil(regler);
    if cardinality(feil) > 0 then
      raise exception 'Oppsettet for fagmiljøet % kan ikke få fraværsperioder: %', f.id, array_to_string(feil, ' ') using errcode = '22023';
    end if;
    insert into personal.oppsett (fagmiljo_id, versjon, gjelder_fra, tidssone, arbeidsaar_start, skjul_helg, regler)
    values (f.id, forrige.versjon + 1, greatest(personal.i_dag(f.id), forrige.gjelder_fra), forrige.tidssone,
      forrige.arbeidsaar_start, forrige.skjul_helg, regler);
  end loop;
end;
$fravaersperioder$;

-- --- 3. Forløpene ----------------------------------------------------------------------

-- Forløpene som berører tidsrommet: påfølgende kalenderdager med den samme
-- statusen for den samme medarbeideren (uansett om dagene kommer fra en
-- periode, en gjentakelse eller enkeltregistreringer). Starten og slutten
-- letes opp høyst 400 dager utenfor tidsrommet og til dagen seriene er skrevet
-- til; `apen` når den siste dagen er en forekomst av en serie uten slutt og
-- forløpet når til der serien er skrevet. Bare med funksjonen
-- `personal-gjentakelser` sier svaret noe om seriene.
create function public.personal_forlop(fagmiljo uuid, fra date, til date)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  r constant text := personal.krev_tilgang(personal_forlop.fagmiljo, 'view');
  serier constant boolean := intern.funksjon_tilgjengelig('personal-gjentakelser', personal_forlop.fagmiljo);
  start date;
  slutt date;
begin
  perform personal.krev_tidsrom(personal_forlop.fra, personal_forlop.til);
  start := greatest(date '2000-01-01', personal_forlop.fra - 400);
  slutt := least(date '2099-12-31', greatest(personal_forlop.til, personal.seriehorisont(personal_forlop.fagmiljo)) + 1);
  return coalesce((
    with o as (
      select x.medarbeider_id, x.status_id, x.dato, x.serie,
        x.dato - (row_number() over (partition by x.medarbeider_id, x.status_id order by x.dato))::integer as gruppe
      from personal.oppforinger x
      where x.fagmiljo_id = personal_forlop.fagmiljo and x.dato between start and slutt
    ),
    f as (
      select o.medarbeider_id, o.status_id, min(o.dato) as fra, max(o.dato) as til
      from o
      group by o.medarbeider_id, o.status_id, o.gruppe
      having min(o.dato) <= personal_forlop.til and max(o.dato) >= personal_forlop.fra
    )
    select jsonb_agg(jsonb_build_object(
        'medarbeider', f.medarbeider_id,
        'status', f.status_id,
        'fra', f.fra,
        'til', f.til
      ) || case when serier and exists (
          select 1 from personal.oppforinger x
          join personal.statusserier s on s.id = x.serie
          where x.fagmiljo_id = personal_forlop.fagmiljo and x.medarbeider_id = f.medarbeider_id and x.dato = f.til
            and s.siste is null and f.til >= s.materialisert_til
        ) then '{"apen": true}'::jsonb else '{}'::jsonb end
      order by f.medarbeider_id, f.fra)
    from f
  ), '[]'::jsonb);
end;
$$;

comment on function public.personal_forlop(uuid, date, date) is
  'Forløpene av samme status på påfølgende dager som berører tidsrommet, med start, slutt og om de fortsetter på ubestemt tid (#843, docs/personal-database.md).';

revoke all on function public.personal_forlop(uuid, date, date) from public, anon;
grant execute on function public.personal_forlop(uuid, date, date) to authenticated;
