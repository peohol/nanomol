-- Personal: statusen Møte med «Kan du ha vakt denne dagen?» (#878,
-- docs/personal.md §6.3).
--
-- Vaktvalget er data i statuskatalogen, ikke nye kolonner: en status kan si
-- hvilke vakter den automatiske fordelingen kan legge over den
-- (`acceptsDuties`), og hvert svar er en egen status. Møte er hovedstatusen
-- (svaret «Nei», tom liste) med to varianter (`variantOf`) for «Bare vakt 2»
-- og «Ja». Variantene ser ut som Møte og vises og velges som den. Slik virker
-- gjentakelser, perioder, kladden, publiseringen, angre og endringsloggen
-- uendret. Fordelingen og merknaden på vakten som erstatter møtet, er i
-- domenekoden (`freeForNew`, `displacedNote` i rules.ts).
--
-- Migrasjonen gjør dette:
--
-- 1. Formen på oppsettet (`personal.oppsettformfeil`): de to valgfrie feltene.
-- 2. Valideringen (`personal.oppsettfeil`), med de samme meldingene som
--    `validateRules` i commands.ts: vaktene et svar godtar, finnes; en status som bemannes eller gir vaktfritak, kan ikke
--    godta vakter; en variant ser ut som statusen den er en variant av, som
--    har vaktvalg; ingen to svar godtar de samme vaktene; og navnet til en
--    variant teller ikke som et nytt navn.
-- 3. Hvert fagmiljø der Vakt 1 og Vakt 2 bemannes og Møte ikke finnes, får en
--    ny versjon av oppsettet fra i dag med de tre statusene sist i katalogen
--    (som `DEFAULT_STATUSES` i catalog.ts; en test holder dem like). Ingen
--    registrering endres.
--
-- Tilbakeføring: en ny versjon av oppsettet uten statusene (mulig så lenge
-- ingen registrering bruker dem; ellers gjøres de inaktive) og de forrige
-- funksjonene.

-- --- 1. Formen på oppsettet -------------------------------------------------------------

-- Som før (20261210100000_personal_generelle_perioder.sql), med `acceptsDuties`
-- og `variantOf` blant valgene for en status.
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
  statusvalg constant jsonb := '{"present": "*", "highlighted": "boolean", "wish": "boolean", "description": "string", "dutyExemption": "string", "indefinite": "*", "acceptsDuties": "array", "variantOf": "string"}';
  behovfelt constant jsonb := '{"statusId": "string", "perWeekday": "array", "onHolidays": "boolean"}';
  behovvalg constant jsonb := '{"categoryWeights": "object", "load": "*"}';
  kalenderfelt constant jsonb := '{"weekdays": "*", "holidays": "*"}';
  kalendervalg constant jsonb := '{"holidayCalendar": "*"}';
begin
  if jsonb_typeof(regler) is distinct from 'object' then
    return array['Oppsettet har feil form: reglene må være et objekt.'];
  end if;
  feil := feil || personal.feltfeil(regler, '{"groups": "array", "statuses": "array", "staffing": "array"}', '{"workCalendar": "object", "allocation": "object", "fixedStaffing": "boolean", "periodsBridgeDaysOff": "boolean"}', 'reglene');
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


-- --- 2. Valideringen ---------------------------------------------------------------------

-- Som før (20261210100000_personal_generelle_perioder.sql), med vaktvalget til
-- slutt og navnet til en variant unntatt fra kravet om unike navn.
create or replace function personal.oppsettfeil(regler jsonb)
returns text[]
language plpgsql
immutable
set search_path = ''
as $$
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
        select 1 from unnest(array['name', 'group', 'icon', 'tone', 'present', 'active', 'highlighted', 'wish', 'dutyExemption', 'indefinite', 'uniquePerDay', 'requiresQualification']) felt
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

  return array(select distinct f from unnest(feil) f order by f);
end;
$$;


-- --- 3. Møte i hvert fagmiljø med vakt 1 og vakt 2 -------------------------------------

do $mote$
declare
  f record;
  forrige personal.oppsett;
  regler jsonb;
  feil text[];
  mote constant jsonb := '[
    {"id": "mote", "name": "Møte", "group": "tilstede", "present": true, "icon": "kaffe", "tone": "amber", "uniquePerDay": false, "requiresQualification": false, "active": true, "acceptsDuties": [], "description": "Et møte i løpet av dagen. Svaret på «Kan du ha vakt denne dagen?» avgjør om den automatiske fordelingen kan gi vakt."},
    {"id": "mote-vakt2", "name": "Møte", "group": "tilstede", "present": true, "icon": "kaffe", "tone": "amber", "uniquePerDay": false, "requiresQualification": false, "active": true, "acceptsDuties": ["vakt2"], "variantOf": "mote"},
    {"id": "mote-vakt", "name": "Møte", "group": "tilstede", "present": true, "icon": "kaffe", "tone": "amber", "uniquePerDay": false, "requiresQualification": false, "active": true, "acceptsDuties": ["vakt1", "vakt2"], "variantOf": "mote"}
  ]';
begin
  for f in select distinct o.fagmiljo_id as id from personal.oppsett o order by 1 loop
    forrige := personal.gjeldende_oppsett(f.id);
    continue when forrige.versjon is null
      or not exists (select 1 from jsonb_array_elements(forrige.regler -> 'groups') g where g ->> 'id' = 'tilstede')
      or (select count(*) from jsonb_array_elements(forrige.regler -> 'staffing') b where b ->> 'statusId' in ('vakt1', 'vakt2')) <> 2
      or exists (
        select 1 from jsonb_array_elements(forrige.regler -> 'statuses') s
        where s ->> 'id' in ('mote', 'mote-vakt2', 'mote-vakt') or lower(s ->> 'name') = 'møte'
      );
    regler := jsonb_set(forrige.regler, '{statuses}', (forrige.regler -> 'statuses') || mote);
    feil := personal.oppsettfeil(regler);
    if cardinality(feil) > 0 then
      raise exception 'Oppsettet for fagmiljøet % kan ikke få Møte: %', f.id, array_to_string(feil, ' ') using errcode = '22023';
    end if;
    insert into personal.oppsett (fagmiljo_id, versjon, gjelder_fra, tidssone, arbeidsaar_start, skjul_helg, regler)
    values (f.id, forrige.versjon + 1, greatest(personal.i_dag(f.id), forrige.gjelder_fra), forrige.tidssone,
      forrige.arbeidsaar_start, forrige.skjul_helg, regler);
  end loop;
end;
$mote$;
