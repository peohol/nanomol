-- Personal: vaktfritak på svaret «Nei» i vaktvalget (B24, Peder 21.12.2026,
-- docs/personal.md §6.2 og §8.12).
--
-- Kontrollen av oppsettet (som `dutyChoiceErrors` i commands.ts): en status
-- med vaktvalget kan gi vaktfritak når den ikke godtar noen vakt (svaret
-- «Nei»), og svarene på vaktvalget trenger ikke ha samme vaktfritak som
-- hovedstatusen. Et svar som godtar vakter, kan fortsatt aldri gi vaktfritak.
-- Det trengs for at Undervisning med vaktvalget kan gi vaktfritak med «Nei»
-- (`*_personal_vaktfritak_b24.sql`). Ingen data endres.
--
-- Tilbakeføring: en ny migrasjon som gjenoppretter `personal.oppsettfeil_1028`
-- fra migrasjonen før denne (`npm run db:vis -- personal.oppsettfeil_1028`),
-- når ingen oppsett lenger har vaktfritak på en status med vaktvalg.

CREATE OR REPLACE FUNCTION personal.oppsettfeil_1028(regler jsonb)
 RETURNS text[]
 LANGUAGE plpgsql
 IMMUTABLE
 SET search_path TO ''
AS $function$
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
      -- Vaktfritak bare på svaret «Nei», som ikke godtar noen vakt (B24).
      if coalesce(s ->> 'dutyExemption', '') <> '' and jsonb_array_length(s -> 'acceptsDuties') > 0 then
        feil := feil || format('«%s» gir vaktfritak og kan ikke godta vakter.', navn);
      end if;
    end if;
    if s ? 'variantOf' then
      select x into def from jsonb_array_elements(regler -> 'statuses') with ordinality e(x, n)
      where x ->> 'id' = s ->> 'variantOf' order by n limit 1;
      if def is null or def ? 'variantOf' or not def ? 'acceptsDuties' then
        feil := feil || format('«%s» er en variant av en status uten vaktvalg.', navn);
      elsif exists (
        select 1 from unnest(array['name', 'group', 'icon', 'tone', 'present', 'active', 'highlighted', 'wish', 'indefinite', 'uniquePerDay', 'requiresQualification', 'repeatable', 'combinesWith']) felt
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
$function$;
