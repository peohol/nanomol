-- Personal P7c (#672): fast bemanning i fagmiljøoppsettet.
--
-- Bemanningsbehovene kan være et fast fagmiljøoppsett (docs/personal.md §8.6):
-- hvilke statuser som bemannes, og antallet per ukedag og helligdager, endres
-- da i konfigurasjonen (en migrasjon som denne), ikke i fanen Regler.
-- Rollevekten og belastningen kan fortsatt endres der. Flagget
-- `fixedStaffing` i reglene styrer bare hva fanen viser; motoren,
-- valideringen og tilgangen er de samme.
--
-- 1. `personal.oppsettformfeil` godtar det valgfrie feltet `fixedStaffing`
--    (sannhetsverdi), som `RuleSet` i types.ts. Ellers uendret fra
--    20261127210000_personal_grunnmur.sql.
-- 2. Sandkasse følger pilotens oppsett (OUS Klinisk farmakologi: én Vakt 1 og
--    én Vakt 2 hver ordinære ukedag, ikke helligdager): en ny versjon fra i
--    dag med `fixedStaffing` og pilotens bemanning, med rollevektene og
--    belastningen som står, når den ikke har det. Et behov for en annen
--    status, lagt til under utprøvingen, tas bort. Uten Sandkasse eller uten
--    statusene Vakt 1 og Vakt 2 gjør den ingenting. Testene kjører blokken mot
--    et syntetisk Sandkasse. Ingen registrering, historikk eller publisert
--    plan endres; en registrering utover det nye behovet står som før.
--
-- Tilbakeføring: en ny versjon av oppsettet uten feltet.

-- --- 1. Formen på oppsettet --------------------------------------------------------

-- Feil i formen på et oppsett: det TypeScript-typene sikrer i appen. Strengere
-- enn typene på det som ellers kunne gitt rare data (ukjente felt, ID-er,
-- lengder, antall), og uten fødselsnummerlignende tekst.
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
  statusvalg constant jsonb := '{"present": "*", "highlighted": "boolean", "wish": "boolean", "description": "string", "dutyExemption": "string"}';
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

-- --- 2. Sandkasse følger piloten ----------------------------------------------------

do $fast_bemanning$
declare
  sandkasse uuid;
  forrige personal.oppsett;
  regler jsonb;
  feil text[];
  pilot constant jsonb := '{"perWeekday": [1, 1, 1, 1, 1, 0, 0], "onHolidays": false}';
begin
  select f.id into sandkasse from public.fagmiljoer f
  where f.nokkel = 'sandkasse' and f.status = 'aktiv' and f.testmiljo and not f.standard;
  if sandkasse is null then
    return;
  end if;
  forrige := personal.gjeldende_oppsett(sandkasse);
  if forrige.versjon is null or (forrige.regler -> 'fixedStaffing') = 'true'::jsonb
     or (select count(*) from jsonb_array_elements(forrige.regler -> 'statuses') s where s ->> 'id' in ('vakt1', 'vakt2')) <> 2 then
    return;
  end if;
  regler := forrige.regler || jsonb_build_object(
    'fixedStaffing', true,
    'staffing', (
      select jsonb_agg(coalesce(
        (select b from jsonb_array_elements(forrige.regler -> 'staffing') b where b ->> 'statusId' = v.id limit 1),
        jsonb_build_object('statusId', v.id)
      ) || pilot order by v.n)
      from (values ('vakt1', 1), ('vakt2', 2)) v (id, n)
    )
  );
  feil := personal.oppsettfeil(regler);
  if cardinality(feil) > 0 then
    raise exception 'Sandkasse kan ikke få fast bemanning: %', array_to_string(feil, ' ') using errcode = '22023';
  end if;
  insert into personal.oppsett (fagmiljo_id, versjon, gjelder_fra, tidssone, arbeidsaar_start, skjul_helg, regler)
  values (sandkasse, forrige.versjon + 1, greatest(personal.i_dag(sandkasse), forrige.gjelder_fra), forrige.tidssone,
    forrige.arbeidsaar_start, forrige.skjul_helg, regler);
end;
$fast_bemanning$;
