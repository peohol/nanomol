-- Flere statuser per medarbeider per dag, etappe A (#1028, docs/personal.md §6.5,
-- docs/personal-database.md «Kalenderen»): regelgrunnlaget og invarianten.
--
-- 1. Statuskatalogen kan si hvilke statuser som kan stå sammen samme dag
--    (`combinesWith`, symmetrisk), om en status kan stå flere ganger samme dag
--    (`repeatable`), og regelsettet den visuelle prioriteten
--    (`displayPriority`). `personal.oppsettformfeil` og `personal.oppsettfeil`
--    kontrollerer dem som `validateRules` (`combinationRuleErrors` i
--    kombinasjoner.ts), og variantene av vaktvalget har hovedstatusens regler.
-- 2. `personal.kan_kombineres` og `personal.kombinasjonsfeil` holder de samme
--    reglene som `canCombine` og `combinationErrors`.
-- 3. Den unike begrensningen `oppforinger_celle` (én status per medarbeider og
--    dato) erstattes av en kontroll ved slutten av transaksjonen
--    (`personal.kontroller_kombinasjoner`): hver registrering som legges inn
--    eller får en ny status, dato eller medarbeider, må kunne kombineres med de
--    andre den dagen etter oppsettet som gjelder datoen. To registreringer som
--    sto fra før, prøves ikke mot hverandre (som bemanningsgrensen).
--
-- Ingen oppsett har kombinasjoner ennå, så alt er som før: høyst én status per
-- medarbeider og dato. Låsen per dato (`personal.dager`) som alle skrivestier
-- tar, gjør at kontrollen ser det andre har committet samme dag.

-- --- 1. Oppsettet ------------------------------------------------------------------

-- Hovedstatusen med ID-en (ikke en variant av vaktvalget), eller null.
create function personal.hovedstatusdef(regler jsonb, status text)
returns jsonb
language sql
immutable
set search_path = ''
as $$
  select s from jsonb_array_elements(regler -> 'statuses') with ordinality e (s, n)
  where s ->> 'id' = hovedstatusdef.status and not s ? 'variantOf' order by n limit 1
$$;

-- Plassen til statusens hovedstatus i katalogen (fra 0), for en fast
-- rekkefølge i meldingene; etter alle for en ukjent status.
create function personal.katalogplass(regler jsonb, status text)
returns integer
language sql
immutable
set search_path = ''
as $$
  select coalesce(
    (select (n - 1)::integer from jsonb_array_elements(regler -> 'statuses') with ordinality e (s, n)
     where s ->> 'id' = coalesce(personal.statusdef(regler, katalogplass.status) ->> 'variantOf', katalogplass.status) order by n limit 1),
    jsonb_array_length(regler -> 'statuses'))
$$;

create or replace function personal.oppsettformfeil(regler jsonb)
returns text[]
language plpgsql
immutable
set search_path = ''
AS $$
declare
  feil text[] := '{}';
  x jsonb;
  k text;
  id_form constant text := '^([a-z0-9]+(-[a-z0-9]+)*)?$';
  -- Typene til feltene: obligatoriske og valgfrie.
  gruppefelt constant jsonb := '{"id": "string", "name": "string"}';
  statusfelt constant jsonb := '{"id": "string", "name": "string", "group": "string", "icon": "string", "tone": "string", "uniquePerDay": "boolean", "requiresQualification": "boolean", "active": "boolean"}';
  statusvalg constant jsonb := '{"present": "*", "highlighted": "boolean", "wish": "boolean", "description": "string", "dutyExemption": "string", "indefinite": "*", "acceptsDuties": "array", "variantOf": "string", "combinesWith": "*", "repeatable": "*"}';
  behovfelt constant jsonb := '{"statusId": "string", "perWeekday": "array", "onHolidays": "boolean"}';
  behovvalg constant jsonb := '{"categoryWeights": "object", "load": "*", "kind": "string"}';
  kalenderfelt constant jsonb := '{"weekdays": "*", "holidays": "*"}';
  kalendervalg constant jsonb := '{"holidayCalendar": "*"}';
begin
  if jsonb_typeof(regler) is distinct from 'object' then
    return array['Oppsettet har feil form: reglene må være et objekt.'];
  end if;
  feil := feil || personal.feltfeil(regler, '{"groups": "array", "statuses": "array", "staffing": "array"}', '{"workCalendar": "object", "allocation": "object", "fixedStaffing": "boolean", "periodsBridgeDaysOff": "boolean", "displayPriority": "*"}', 'reglene');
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
    -- Vaktvalget (#878): vaktene svaret godtar, som ID-er, og høyst så mange som det kan være statuser.
    if jsonb_typeof(x -> 'acceptsDuties') = 'array' and (jsonb_array_length(x -> 'acceptsDuties') > 60
       or exists (select 1 from jsonb_array_elements(x -> 'acceptsDuties') d where jsonb_typeof(d) <> 'string' or not (d #>> '{}' ~ id_form and char_length(d #>> '{}') <= 40))) then
      feil := feil || 'Oppsettet har feil form: vaktene et svar på vaktvalget godtar, må være status-ID-er.'::text;
    end if;
    if jsonb_typeof(x -> 'variantOf') = 'string' and not (x ->> 'variantOf' ~ id_form and char_length(x ->> 'variantOf') <= 40) then
      feil := feil || 'Oppsettet har feil form: en ID kan bare ha små bokstaver, sifre og bindestrek.'::text;
    end if;
    -- Ubestemt tid (#860 A): et kjent valg (om statusen kan gjelde på ubestemt
    -- tid, avgjør `personal.oppsettfeil`).
    if x ? 'indefinite' and jsonb_typeof(x -> 'indefinite') is distinct from 'boolean' then
      feil := feil || format('«%s» har ukjent valg for ubestemt tid.', x ->> 'name');
    end if;
    -- Kombinasjonene (#1028): status-ID-er og et kjent valg (hva de viser
    -- til, avgjør `personal.oppsettfeil`).
    if x ? 'combinesWith' and (jsonb_typeof(x -> 'combinesWith') is distinct from 'array' or jsonb_array_length(x -> 'combinesWith') > 60
       or exists (select 1 from jsonb_array_elements(x -> 'combinesWith') d where jsonb_typeof(d) <> 'string')) then
      feil := feil || format('«%s» har kombinasjoner med feil form.', x ->> 'name');
    end if;
    if x ? 'repeatable' and jsonb_typeof(x -> 'repeatable') is distinct from 'boolean' then
      feil := feil || format('«%s» har ukjent valg for flere ganger samme dag.', x ->> 'name');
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
  -- Den visuelle prioriteten (#1028): en liste med status-ID-er.
  if regler ? 'displayPriority' and (jsonb_typeof(regler -> 'displayPriority') is distinct from 'array' or jsonb_array_length(regler -> 'displayPriority') > 60
     or exists (select 1 from jsonb_array_elements(regler -> 'displayPriority') d where jsonb_typeof(d) <> 'string')) then
    feil := feil || 'Prioriteten viser til en status som ikke finnes.'::text;
  end if;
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
$$
;

create or replace function personal.oppsettfeil(regler jsonb)
returns text[]
language plpgsql
immutable
set search_path = ''
AS $$
declare
  feil text[] := personal.oppsettformfeil(regler);
  g jsonb;
  s jsonb;
  b jsonb;
  kal jsonb;
  def jsonb;
  navn text;
  maks integer;
  gruppeider text[] := '{}';
  ider text[] := '{}';
  navnene text[] := '{}';
  bemannede text[];
  k text;
  v jsonb;
  grense jsonb;
  fri boolean[];
  helligdager_arbeid boolean;
  ingen_helligdager boolean;
  trim_re constant text := '^\s+|\s+$';
  noekkel_re constant text := '^[a-zA-Z][a-zA-Z0-9-]{0,39}$';
begin
  if cardinality(feil) > 0 then
    return feil;
  end if;

  -- Visningsgruppene og arbeidskalenderen (layoutErrors).
  if jsonb_array_length(regler -> 'groups') = 0 then
    feil := feil || 'Oppsettet mangler visningsgrupper.'::text;
  end if;
  for g in select value from jsonb_array_elements(regler -> 'groups') loop
    if regexp_replace(g ->> 'id', trim_re, '', 'g') = '' or regexp_replace(g ->> 'name', trim_re, '', 'g') = '' then
      feil := feil || 'En visningsgruppe mangler ID eller navn.'::text;
    end if;
    if (g ->> 'id') = any (gruppeider) then
      feil := feil || format('Visningsgruppen «%s» finnes flere ganger.', g ->> 'id');
    end if;
    gruppeider := gruppeider || (g ->> 'id');
  end loop;
  for s in select value from jsonb_array_elements(regler -> 'statuses') loop
    if not (s ->> 'group') = any (gruppeider) then
      feil := feil || format('«%s» har ukjent visningsgruppe.', s ->> 'name');
    end if;
  end loop;
  kal := regler -> 'workCalendar';
  if kal is not null then
    if jsonb_typeof(kal -> 'weekdays') is distinct from 'array' or jsonb_array_length(kal -> 'weekdays') <> 7
       or exists (select 1 from jsonb_array_elements(kal -> 'weekdays') w where jsonb_typeof(w) <> 'boolean') then
      feil := feil || 'Arbeidskalenderen må si for hver ukedag om den er arbeidsdag.'::text;
    end if;
    if jsonb_typeof(kal -> 'holidays') is distinct from 'boolean' then
      feil := feil || 'Arbeidskalenderen må si om helligdager er arbeidsdager.'::text;
    end if;
    if kal ? 'holidayCalendar' and coalesce(kal ->> 'holidayCalendar', '') not in ('no', 'none') then
      feil := feil || 'Ukjent helligdagskalender.'::text;
    end if;
  end if;

  -- Statusene (validateRules).
  bemannede := array(select e.value ->> 'statusId' from jsonb_array_elements(regler -> 'staffing') e);
  for s in select value from jsonb_array_elements(regler -> 'statuses') loop
    navn := s ->> 'name';
    if regexp_replace(s ->> 'id', trim_re, '', 'g') = '' then
      feil := feil || 'En status mangler ID.'::text;
    end if;
    if (s ->> 'id') = any (ider) then
      feil := feil || format('Status-ID-en «%s» finnes flere ganger.', s ->> 'id');
    end if;
    ider := ider || (s ->> 'id');
    if regexp_replace(navn, trim_re, '', 'g') = '' then
      feil := feil || 'En status mangler navn.'::text;
    end if;
    -- En variant av vaktvalget har navnet til statusen den er en variant av (#878).
    if not s ? 'variantOf' then
      if lower(regexp_replace(navn, trim_re, '', 'g')) = any (navnene) then
        feil := feil || format('Navnet «%s» er brukt flere ganger.', navn);
      end if;
      navnene := navnene || lower(regexp_replace(navn, trim_re, '', 'g'));
    end if;
    if jsonb_typeof(s -> 'present') is distinct from 'boolean' then
      feil := feil || format('«%s» må si om statusen regnes som fysisk til stede.', navn);
    end if;
    if not (s ->> 'icon') ~ noekkel_re then
      feil := feil || format('«%s» har ukjent ikon.', navn);
    end if;
    if not (s ->> 'tone') ~ noekkel_re then
      feil := feil || format('«%s» har ukjent farge.', navn);
    end if;
    -- Hard garanti: en vakttype krever fysisk tilstedeværelse (A-STA-09).
    if (s -> 'uniquePerDay') = 'true' and (s -> 'present') is distinct from 'true' then
      feil := feil || format('«%s» er én per dag og må regnes som fysisk til stede.', navn);
    end if;
    if s ? 'dutyExemption' and (s ->> 'dutyExemption') not in ('always', 'administrative') then
      feil := feil || format('«%s» har ukjent vaktfritak.', navn);
    end if;
    -- En vakt kan aldri samtidig være vaktfritak.
    if coalesce(s ->> 'dutyExemption', '') <> '' and ((s -> 'uniquePerDay') = 'true' or (s ->> 'id') = any (bemannede)) then
      feil := feil || format('«%s» bemannes og kan ikke gi vaktfritak.', navn);
    end if;
  end loop;

  -- Bemanningsbehovene, med arbeidskalenderen som gjelder (workCalendarOf):
  -- uten arbeidskalender mandag–fredag og ikke helligdager.
  fri := case when kal is null then array[false, false, false, false, false, true, true]
    else array(select coalesce((kal -> 'weekdays' -> i) = 'false'::jsonb, false) from generate_series(0, 6) i) end;
  helligdager_arbeid := coalesce((kal -> 'holidays') = 'true'::jsonb, false);
  ingen_helligdager := coalesce(kal ->> 'holidayCalendar', '') = 'none';
  for b in select value from jsonb_array_elements(regler -> 'staffing') loop
    select x into def from jsonb_array_elements(regler -> 'statuses') with ordinality e(x, n)
    where x ->> 'id' = b ->> 'statusId' order by n limit 1;
    if def is null then
      feil := feil || 'Et bemanningsbehov viser til en status som ikke finnes.'::text;
      continue;
    end if;
    navn := def ->> 'name';
    -- Fravær skal aldri kunne gi gyldig bemanning (A-STA-09).
    if (def -> 'present') is distinct from 'true' then
      feil := feil || format('«%s» brukes i bemanningsbehov og må regnes som fysisk til stede.', navn);
    end if;
    maks := case when (def -> 'uniquePerDay') = 'true' then 1 else 20 end;
    if jsonb_array_length(b -> 'perWeekday') <> 7 or exists (
      select 1 from jsonb_array_elements(b -> 'perWeekday') n
      where jsonb_typeof(n) <> 'number' or (n #>> '{}')::numeric <> trunc((n #>> '{}')::numeric)
         or (n #>> '{}')::numeric < 0 or (n #>> '{}')::numeric > maks
    ) then
      feil := feil || format('Bemanningsbehovet for «%s» må være hele tall mellom 0 og %s.', navn, maks);
    end if;
    -- Et behov på en dag som ikke er arbeidsdag, kunne aldri dekkes.
    if exists (
      select 1 from jsonb_array_elements(b -> 'perWeekday') with ordinality e(n, i)
      where jsonb_typeof(n) = 'number' and (n #>> '{}')::numeric > 0 and i <= 7
        and fri[i]
    ) then
      feil := feil || format('Bemanningsbehovet for «%s» gjelder en ukedag som ikke er arbeidsdag i arbeidskalenderen.', navn);
    end if;
    if (b -> 'onHolidays') = 'true' and not helligdager_arbeid and not ingen_helligdager then
      feil := feil || format('Bemanningsbehovet for «%s» gjelder helligdager, men helligdager er ikke arbeidsdager i arbeidskalenderen.', navn);
    end if;
    if b ? 'categoryWeights' and exists (
      select 1 from jsonb_each(b -> 'categoryWeights') w
      where jsonb_typeof(w.value) <> 'number' or (w.value #>> '{}')::numeric not between 0 and 10
    ) then
      feil := feil || 'Rollevekter må være tall mellom 0 og 10.'::text;
    end if;
    if b ? 'load' and (jsonb_typeof(b -> 'load') <> 'number' or ((b ->> 'load')::numeric not between 0.1 and 10)) then
      feil := feil || 'Belastning må være et tall mellom 0,1 og 10.'::text;
    end if;
    -- Fordelingsmåten (#1026, docs/personal.md §6.4): en lettere oppgave fordeles likt blant de kvalifiserte, uten rollevekter.
    if b ? 'kind' and (b ->> 'kind') not in ('duty', 'task') then
      feil := feil || format('Fordelingsmåten for «%s» må være vakt eller lettere oppgave.', navn);
    end if;
    if (b ->> 'kind') = 'task' and exists (select 1 from jsonb_object_keys(coalesce(b -> 'categoryWeights', '{}'::jsonb))) then
      feil := feil || format('«%s» er en lettere oppgave; rollevekter gjelder bare vakter.', navn);
    end if;
  end loop;
  if (select count(distinct x) from unnest(bemannede) x) <> cardinality(bemannede) then
    feil := feil || 'Samme status har flere bemanningsbehov.'::text;
  end if;

  -- Vektene i vaktfordelingen.
  if regler ? 'allocation' then
    for k, v in select key, value from jsonb_each(regler -> 'allocation') loop
      if not personal.fordelingsgrenser() ? k then
        feil := feil || format('Ukjent innstilling i vaktfordelingen: %s.', k);
        continue;
      end if;
      grense := personal.fordelingsgrenser() -> k;
      if jsonb_typeof(grense) = 'object' then
        if jsonb_typeof(v) <> 'number' or (v #>> '{}')::numeric <> trunc((v #>> '{}')::numeric)
           or (v #>> '{}')::numeric < (grense ->> 'min')::numeric or (v #>> '{}')::numeric > (grense ->> 'max')::numeric then
          feil := feil || format('%s må være mellom %s og %s %s.', grense ->> 'label', grense ->> 'min', grense ->> 'max',
            case grense ->> 'unit' when 'prosent' then '%' else 'dager' end);
        end if;
      elsif jsonb_typeof(v) <> 'number' or (v #>> '{}')::numeric not between 0 and 100 then
        feil := feil || 'Vektene i vaktfordelingen må være tall mellom 0 og 100.'::text;
      end if;
    end loop;
  end if;

  -- Ubestemt tid (#860 A), som `validateRules`: bare for statuser som kan
  -- gjentas (ikke én per dag, ikke fremhevet og ikke bemannet). Alle statuser
  -- kan være endelige perioder.
  for s in select value from jsonb_array_elements(regler -> 'statuses') loop
    if (s -> 'indefinite') = 'true'::jsonb and (
      (s -> 'uniquePerDay') = 'true'::jsonb or (s -> 'highlighted') = 'true'::jsonb
      or exists (select 1 from jsonb_array_elements(regler -> 'staffing') x where x ->> 'statusId' = s ->> 'id')
    ) then
      feil := feil || format('«%s» kan ikke gjelde på ubestemt tid: bare statuser som kan gjentas.', s ->> 'name');
    end if;
  end loop;

  -- Vaktvalget (#878, docs/personal.md §6.3), som `dutyChoiceErrors` og
  -- `duplicateChoiceErrors` i commands.ts.
  for s in select value from jsonb_array_elements(regler -> 'statuses') loop
    navn := s ->> 'name';
    if s ? 'acceptsDuties' then
      -- En vakt som ikke lenger har bemanningsbehov, kan stå: svaret godtar den bare ikke før behovet er der igjen.
      if exists (
        select 1 from jsonb_array_elements_text(s -> 'acceptsDuties') d
        where not exists (
          select 1 from jsonb_array_elements(regler -> 'statuses') x
          where x ->> 'id' = d and not x ? 'variantOf' and not x ? 'acceptsDuties'
        )
      ) then
        feil := feil || format('«%s» kan bare godta vakter som finnes.', navn);
      end if;
      if (s -> 'uniquePerDay') = 'true'::jsonb or (s ->> 'id') = any (bemannede) then
        feil := feil || format('«%s» bemannes og kan ikke godta vakter.', navn);
      end if;
      if exists (
        select 1 from jsonb_array_elements_text(s -> 'acceptsDuties') d
        join jsonb_array_elements(regler -> 'staffing') x on x.value ->> 'statusId' = d
        where x.value ->> 'kind' = 'task'
      ) then
        feil := feil || format('«%s» kan bare godta vakter, ikke lettere oppgaver.', navn);
      end if;
      if coalesce(s ->> 'dutyExemption', '') <> '' then
        feil := feil || format('«%s» gir vaktfritak og kan ikke godta vakter.', navn);
      end if;
    end if;
    if s ? 'variantOf' then
      select x into def from jsonb_array_elements(regler -> 'statuses') with ordinality e(x, n)
      where x ->> 'id' = s ->> 'variantOf' order by n limit 1;
      if def is null or def ? 'variantOf' or not def ? 'acceptsDuties' then
        feil := feil || format('«%s» er en variant av en status uten vaktvalg.', navn);
      elsif exists (
        select 1 from unnest(array['name', 'group', 'icon', 'tone', 'present', 'active', 'highlighted', 'wish', 'dutyExemption', 'indefinite', 'uniquePerDay', 'requiresQualification', 'repeatable', 'combinesWith']) felt
        where (s -> felt) is distinct from (def -> felt)
      ) then
        feil := feil || format('«%s» må se ut som statusen den er en variant av.', navn);
      end if;
      if not s ? 'acceptsDuties' then
        feil := feil || format('«%s» er et svar på vaktvalget og må si hvilke vakter det godtar.', navn);
      end if;
    end if;
  end loop;
  feil := feil || array(
    select format('«%s» har to svar på vaktvalget som godtar de samme vaktene.', svar.x ->> 'name')
    from (
      select a.x, row_number() over (partition by a.familie, a.vakter order by a.n) as nr
      from (
        select e.x, e.n, coalesce(e.x ->> 'variantOf', e.x ->> 'id') as familie,
          (select coalesce(array_agg(distinct d order by d), '{}') from jsonb_array_elements_text(e.x -> 'acceptsDuties') d) as vakter
        from jsonb_array_elements(regler -> 'statuses') with ordinality e(x, n)
        where e.x ? 'acceptsDuties'
      ) a
    ) svar
    where svar.nr > 1
  );

  -- Kombinasjonene (#1028), som `combinationRuleErrors` i kombinasjoner.ts.
  for s in select value from jsonb_array_elements(regler -> 'statuses') loop
    navn := s ->> 'name';
    if (s -> 'repeatable') = 'true'::jsonb and ((s -> 'uniquePerDay') = 'true'::jsonb or (s ->> 'id') = any (bemannede)) then
      feil := feil || format('«%s» bemannes og kan ikke stå flere ganger samme dag.', navn);
    end if;
    continue when s ? 'variantOf';
    for k in select jsonb_array_elements_text(coalesce(s -> 'combinesWith', '[]'::jsonb)) loop
      if k = s ->> 'id' then
        feil := feil || format('«%s» kan ikke stå i sin egen liste over kombinasjoner.', navn);
        continue;
      end if;
      def := personal.hovedstatusdef(regler, k);
      if def is null then
        feil := feil || format('«%s» kan bare kombineres med statuser som finnes.', navn);
        continue;
      end if;
      if not coalesce(def -> 'combinesWith', '[]'::jsonb) ? (s ->> 'id') then
        feil := feil || format('«%s» kan kombineres med «%s», men ikke omvendt.', navn, def ->> 'name');
      end if;
      if ((s -> 'uniquePerDay') = 'true'::jsonb or (s ->> 'id') = any (bemannede))
         and ((def -> 'uniquePerDay') = 'true'::jsonb or (def ->> 'id') = any (bemannede))
         and personal.katalogplass(regler, s ->> 'id') < personal.katalogplass(regler, def ->> 'id') then
        feil := feil || format('«%s» og «%s» bemannes begge og kan ikke kombineres.', navn, def ->> 'name');
      end if;
    end loop;
  end loop;
  -- Vaktvalget gjelder bare vakter statusen kan kombineres med, når katalogen har kombinasjonene for den.
  for s in select value from jsonb_array_elements(regler -> 'statuses') loop
    continue when not s ? 'acceptsDuties';
    def := personal.hovedstatusdef(regler, coalesce(s ->> 'variantOf', s ->> 'id'));
    continue when def is null or not def ? 'combinesWith';
    if exists (select 1 from jsonb_array_elements_text(s -> 'acceptsDuties') d where not (def -> 'combinesWith') ? d) then
      feil := feil || format('«%s» kan bare godta vakter den kan kombineres med.', s ->> 'name');
    end if;
  end loop;
  if regler ? 'displayPriority' then
    if exists (select 1 from jsonb_array_elements_text(regler -> 'displayPriority') d where personal.hovedstatusdef(regler, d) is null) then
      feil := feil || 'Prioriteten viser til en status som ikke finnes.'::text;
    elsif (select count(distinct d) from jsonb_array_elements_text(regler -> 'displayPriority') d) <> jsonb_array_length(regler -> 'displayPriority') then
      feil := feil || 'Prioriteten har samme status flere ganger.'::text;
    end if;
  end if;

  return array(select distinct f from unnest(feil) f order by f);
end;
$$
;

-- --- 2. Kombinasjonene ---------------------------------------------------------------

-- Kan statusene stå hos samme medarbeider samme dag? Som `canCombine`.
create function personal.kan_kombineres(regler jsonb, a text, b text)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select case
    when da is null or db is null then false
    when fa = fb then coalesce((da -> 'repeatable') = 'true'::jsonb, false)
    else coalesce(da -> 'combinesWith', '[]'::jsonb) ? fb and coalesce(db -> 'combinesWith', '[]'::jsonb) ? fa
  end
  from (
    select coalesce(personal.statusdef(regler, kan_kombineres.a) ->> 'variantOf', kan_kombineres.a) as fa,
      coalesce(personal.statusdef(regler, kan_kombineres.b) ->> 'variantOf', kan_kombineres.b) as fb
  ) f
  cross join lateral (select personal.statusdef(regler, f.fa) as da, personal.statusdef(regler, f.fb) as db) d
$$;

-- Feilene i en dags statuser hos én medarbeider, som `combinationErrors`.
create function personal.kombinasjonsfeil(regler jsonb, statuser text[])
returns text[]
language plpgsql
immutable
set search_path = ''
as $$
declare
  kjente text[];
  feil text[] := '{}';
  a text;
  b text;
  melding text;
begin
  kjente := array(
    select u.s from unnest(statuser) with ordinality u (s, n)
    where personal.statusdef(regler, coalesce(personal.statusdef(regler, u.s) ->> 'variantOf', u.s)) is not null
    order by personal.katalogplass(regler, u.s), u.n
  );
  for i in 1 .. coalesce(cardinality(kjente), 0) loop
    for j in i + 1 .. cardinality(kjente) loop
      a := kjente[i];
      b := kjente[j];
      continue when personal.kan_kombineres(regler, a, b);
      melding := case
        when coalesce(personal.statusdef(regler, a) ->> 'variantOf', a) = coalesce(personal.statusdef(regler, b) ->> 'variantOf', b)
          then format('%s kan bare stå én gang samme dag.', personal.statusdef(regler, coalesce(personal.statusdef(regler, a) ->> 'variantOf', a)) ->> 'name')
        else format('%s kan ikke kombineres med %s.',
          personal.statusdef(regler, coalesce(personal.statusdef(regler, a) ->> 'variantOf', a)) ->> 'name',
          lower(personal.statusdef(regler, coalesce(personal.statusdef(regler, b) ->> 'variantOf', b)) ->> 'name'))
      end;
      if not melding = any (feil) then
        feil := feil || melding;
      end if;
    end loop;
  end loop;
  return feil;
end;
$$;

-- --- 3. Invarianten -------------------------------------------------------------------

alter table personal.oppforinger drop constraint oppforinger_celle;
create index oppforinger_celle_idx on personal.oppforinger (medarbeider_id, dato);

comment on table personal.oppforinger is
  'Personalkalenderen: registreringene per medarbeider og dato, som kan kombineres etter oppsettet (#1028, docs/personal-database.md). Fritaket ses bare med myndighet.';

-- Registreringen (slik den står ved slutten av transaksjonen) kan kombineres
-- med de andre samme dag hos medarbeideren. En registrering som er fjernet
-- eller har fått ny ID siden, prøves av sin egen utløser.
create function personal.kontroller_kombinasjoner()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  rad personal.oppforinger;
  regler jsonb;
  feil text[];
  annen text;
begin
  select * into rad from personal.oppforinger x where x.id = new.id;
  if not found then
    return null;
  end if;
  regler := personal.regler_for(rad.fagmiljo_id, rad.dato);
  for annen in
    select x.status_id from personal.oppforinger x
    where x.medarbeider_id = rad.medarbeider_id and x.dato = rad.dato and x.id <> rad.id
    order by personal.katalogplass(regler, x.status_id), x.status_id
  loop
    continue when personal.kan_kombineres(regler, rad.status_id, annen);
    -- En status som ikke lenger finnes i oppsettet, kan ikke kombineres med noe.
    feil := personal.kombinasjonsfeil(regler, array[rad.status_id, annen]);
    raise exception '%', format('%s (%s).', coalesce(left(feil[1], -1), 'Statusene kan ikke kombineres'), rad.dato) using errcode = '23514';
  end loop;
  return null;
end;
$$;

revoke all on function personal.hovedstatusdef(jsonb, text) from public, anon, authenticated, service_role;
revoke all on function personal.katalogplass(jsonb, text) from public, anon, authenticated, service_role;
revoke all on function personal.kan_kombineres(jsonb, text, text) from public, anon, authenticated, service_role;
revoke all on function personal.kombinasjonsfeil(jsonb, text[]) from public, anon, authenticated, service_role;
revoke all on function personal.kontroller_kombinasjoner() from public, anon, authenticated, service_role;

create constraint trigger oppforinger_kombinasjoner after insert on personal.oppforinger
deferrable initially deferred
for each row execute function personal.kontroller_kombinasjoner();

create constraint trigger oppforinger_kombinasjoner_endret after update on personal.oppforinger
deferrable initially deferred
for each row
when (new.status_id is distinct from old.status_id or new.dato is distinct from old.dato or new.medarbeider_id is distinct from old.medarbeider_id)
execute function personal.kontroller_kombinasjoner();
