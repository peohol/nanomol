-- Personal: den felles periodemodellen (#860 del A, #861; kontrakten i
-- issuecomment-7580183499 og tillegg 1; docs/personal-aktiviteter.md §14).
--
-- Enkeltdag og periode er varigheter av den samme statusen. Migrasjonen gjør
-- dette:
--
-- 1. Oppsettet: periodesperren (`period`: `fixed`/`open`) fjernes. Alle
--    statuser kan være endelige perioder; bare valget om en periode kan
--    gjelde på ubestemt tid (`indefinite`) er forbeholdt statuser som kan
--    gjentas, som `validateRules` i commands.ts.
-- 2. Hvert fagmiljø med `period` i oppsettet får en ny versjon fra i dag uten
--    feltet, med `indefinite: true` der perioden kunne gjelde på ubestemt tid.
-- 3. Hjelperne for periodene: periodeformen, slutten på en del, sammenslåtte
--    merknader og om to registreringer hører til den samme perioden.
-- 4. Normaliseringen (`personal.normaliser_perioder`, som `normaliserPerioder`
--    i perioder.ts): like, tilstøtende registreringer og serieperioder av en
--    status som kan gjentas, blir én serieperiode med daglige deler, én del
--    for hvert sammenhengende like innhold. Den endrer aldri innholdet i en
--    registrering, sletter ingen og fyller aldri inn et unntak.
-- 5. En serieperiode som lagres over en registrering med den samme statusen,
--    tar den inn (merknadene slås sammen; ulike klokkeslett er en konflikt).
-- 6. Kalenderkommandoene og lagringen og endringen av en serie normaliserer
--    periodene rundt i den samme transaksjonen.
-- 7. `public.personal_forlop`: forløpet er den logiske perioden. Det går over
--    eksplisitte unntak i serien, og gir serien, unntakene og de daterte
--    merknadene og klokkeslettene.
--
-- `personal.gjor_om_til_perioder` står urørt (del E fjerner den). Ingen data
-- normaliseres her; det gjør konsolideringen i del E.
--
-- Tilbakeføring: en ny versjon av oppsettet med `period` igjen, og en
-- migrasjon med de forrige funksjonene. Normaliseringen sletter ingenting:
-- revisjonssporet har seriene slik de var.

-- --- 1. Oppsettet: ubestemt tid i stedet for periodesperren ----------------------

-- Som før (20261209140000_personal_fravaersperioder.sql), med `indefinite`
-- (boolsk) i stedet for `period` blant valgene for en status.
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
  statusvalg constant jsonb := '{"present": "*", "highlighted": "boolean", "wish": "boolean", "description": "string", "dutyExemption": "string", "indefinite": "*"}';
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

-- Som før (20261209190000_personal_periodestatuser.sql), med ubestemt tid til
-- slutt i stedet for periodesperren.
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
    if lower(regexp_replace(navn, trim_re, '', 'g')) = any (navnene) then
      feil := feil || format('Navnet «%s» er brukt flere ganger.', navn);
    end if;
    navnene := navnene || lower(regexp_replace(navn, trim_re, '', 'g'));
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

  return array(select distinct f from unnest(feil) f order by f);
end;
$$;

-- --- 2. Oppsettet i hvert fagmiljø ----------------------------------------------------

-- Hvert fagmiljø med `period` på en status får en ny versjon fra i dag uten
-- feltet, og med `indefinite: true` der perioden kunne gjelde på ubestemt tid
-- (`open`, Borte i standardkatalogen, catalog.ts). Eldre versjoner står.
do $ubestemt$
declare
  f record;
  forrige personal.oppsett;
  regler jsonb;
  feil text[];
begin
  for f in select distinct o.fagmiljo_id as id from personal.oppsett o order by 1 loop
    forrige := personal.gjeldende_oppsett(f.id);
    continue when forrige.versjon is null
      or not exists (select 1 from jsonb_array_elements(forrige.regler -> 'statuses') s where s ? 'period');
    regler := jsonb_set(forrige.regler, '{statuses}', (
      select jsonb_agg(case
          when s ->> 'period' = 'open' then (s - 'period') || '{"indefinite": true}'::jsonb
          else s - 'period'
        end order by n)
      from jsonb_array_elements(forrige.regler -> 'statuses') with ordinality x (s, n)
    ));
    feil := personal.oppsettfeil(regler);
    if cardinality(feil) > 0 then
      raise exception 'Oppsettet for fagmiljøet % kan ikke få ubestemt tid: %', f.id, array_to_string(feil, ' ') using errcode = '22023';
    end if;
    insert into personal.oppsett (fagmiljo_id, versjon, gjelder_fra, tidssone, arbeidsaar_start, skjul_helg, regler)
    values (f.id, forrige.versjon + 1, greatest(personal.i_dag(f.id), forrige.gjelder_fra), forrige.tidssone,
      forrige.arbeidsaar_start, forrige.skjul_helg, regler);
  end loop;
end;
$ubestemt$;
-- --- 3. Hjelperne for periodene ----------------------------------------------------

-- Den siste dagen delen kan gi: delens til og med og regelens egen sluttdato;
-- null uten slutt. Som `delensSlutt` i perioder.ts.
create function personal.delens_slutt(til date, regel jsonb)
returns date
language sql
immutable
set search_path = ''
as $$
  select least(til, case when regel #>> '{slutt,type}' = 'dato' then (regel #>> '{slutt,dato}')::date end)
$$;

revoke all on function personal.delens_slutt(date, jsonb) from public, anon, authenticated, service_role;

-- En del som er en periode: hver dag, eller hver uke alle arbeidsdagene der
-- periodene går over fridagene; uten fast antall. Som `erPeriodedel`.
create function personal.er_periodedel(regel jsonb, regler jsonb)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select coalesce((regel ->> 'intervall') = '1', false)
    and (regel #>> '{slutt,type}') is distinct from 'antall'
    and (regel ->> 'frekvens' = 'dag' or (
      (regler -> 'periodsBridgeDaysOff') = 'true'::jsonb
      and regel ->> 'frekvens' = 'uke'
      and exists (select 1 from jsonb_array_elements(personal.arbeidskalender(regler) -> 'weekdays') w where w = 'true'::jsonb)
      and coalesce(regel -> 'ukedager', '[]'::jsonb) = (
        select coalesce(jsonb_agg(w.n order by w.n), '[]'::jsonb)
        from jsonb_array_elements(personal.arbeidskalender(regler) -> 'weekdays') with ordinality w (v, n)
        where w.v = 'true'::jsonb)))
$$;

revoke all on function personal.er_periodedel(jsonb, jsonb) from public, anon, authenticated, service_role;

-- Om en periode av statusen kan gjelde på ubestemt tid (`indefinite`, bare
-- for statuser som kan gjentas). Som `ubestemtTid` i perioder.ts.
create function personal.ubestemt_tid(regler jsonb, status text)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select coalesce((personal.statusdef(regler, status) -> 'indefinite') = 'true'::jsonb, false)
    and personal.kan_gjentas(regler, status)
$$;

revoke all on function personal.ubestemt_tid(jsonb, text) from public, anon, authenticated, service_role;

-- Statusen når delene er en serieperiode: hver del er en periode, delene har
-- den samme statusen og følger rett etter hverandre, og bare den siste kan
-- være uten slutt, og bare der statusen kan gjelde på ubestemt tid (ellers
-- er serien uten slutt en vanlig gjentakelse). Ellers null (en vanlig
-- gjentakelse, eller en periode som gjentas). Som `periodeform` i perioder.ts.
create function personal.periodeform_deler(deler personal.statusseriedeler[], regler jsonb)
returns text
language sql
immutable
set search_path = ''
as $$
  with d as (
    select x.fra, x.status_id, x.regel,
      first_value(x.status_id) over w as forste,
      lag(personal.delens_slutt(x.til, x.regel)) over w as forrige_slutt,
      personal.delens_slutt(x.til, x.regel) as slutt,
      row_number() over w as n,
      count(*) over () as antall
    from unnest(deler) x
    window w as (order by x.fra)
  )
  select min(d.forste) from d
  having count(*) > 0
    and bool_and(personal.er_periodedel(d.regel, regler) and d.status_id = d.forste
      and (d.n = 1 or (d.forrige_slutt is not null and d.fra = d.forrige_slutt + 1))
      and (d.n < d.antall or d.slutt is not null or personal.ubestemt_tid(regler, d.forste)))
$$;

revoke all on function personal.periodeform_deler(personal.statusseriedeler[], jsonb) from public, anon, authenticated, service_role;

-- Det samme for serien slik den står.
create function personal.periodeform(serie uuid, regler jsonb)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select personal.periodeform_deler(
    array(select d from personal.statusseriedeler d where d.serie_id = periodeform.serie order by d.fra), periodeform.regler)
$$;

revoke all on function personal.periodeform(uuid, jsonb) from public, anon, authenticated, service_role;

-- Det som gjør to periodedeler like: datoene, takten og innholdet (ankeret
-- teller ikke). Som `sammeDeler` i perioder.ts.
create function personal.periodedelnokkel(d personal.statusseriedeler)
returns text
language sql
immutable
set search_path = ''
as $$
  select concat_ws('|', d.fra, personal.delens_slutt(d.til, d.regel), d.regel ->> 'frekvens', d.regel ->> 'intervall',
    case when d.regel ->> 'frekvens' = 'uke' then coalesce(d.regel -> 'ukedager', '[]'::jsonb)::text end,
    d.status_id, d.fra_min, d.til_min, d.merknad)
$$;

revoke all on function personal.periodedelnokkel(personal.statusseriedeler) from public, anon, authenticated, service_role;

-- To merknader på den samme dagen og med den samme statusen som én: «A · B»,
-- uten dubletter, i den rekkefølgen de kom; null uten merknad. Som
-- `slaaSammenMerknader` i perioder.ts.
create function personal.slaa_sammen_merknader(a text, b text)
returns text
language sql
immutable
set search_path = ''
as $$
  select string_agg(y.del, ' · ' order by y.nr)
  from (
    select x.del, min(x.nr) as nr
    from (
      select personal.merknad(u.v) as del, u.nr
      from unnest(string_to_array(coalesce(a, ''), ' · ') || string_to_array(coalesce(b, ''), ' · ')) with ordinality u (v, nr)
    ) x
    where x.del is not null
    group by x.del
  ) y
$$;

revoke all on function personal.slaa_sammen_merknader(text, text) from public, anon, authenticated, service_role;

-- Hvorfor to merknader ikke kan slås sammen, eller null. Som
-- `merknadsfeilVedSammenslaaing` i perioder.ts.
create function personal.merknadsfeil_ved_sammenslaaing(a text, b text)
returns text
language sql
immutable
set search_path = ''
as $$
  select case
    when m is null then null
    when char_length(m) + (select count(*) from regexp_matches(m, '[\U00010000-\U0010ffff]', 'g')) > 120
      then 'Merknadene blir for lange sammen (høyst 120 tegn). Kort ned en av dem først.'
    else personal.merknadsfeil(m)
  end
  from (select personal.slaa_sammen_merknader(a, b) as m) x
$$;

revoke all on function personal.merknadsfeil_ved_sammenslaaing(text, text) from public, anon, authenticated, service_role;

-- En dag uten arbeid som forløpene og periodene går over når den er tom, der
-- periodene går over fridagene (`broDag` i forlop.ts): bare etter
-- arbeidskalenderen, ikke om dagen er tom.
create function personal.er_brodag(fagmiljo uuid, bro boolean, dato date)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select bro and personal.dagtype(personal.regler_for(er_brodag.fagmiljo, er_brodag.dato), er_brodag.dato) <> 'work'
$$;

revoke all on function personal.er_brodag(uuid, boolean, date) from public, anon, authenticated, service_role;

-- Om to registreringer med den samme statusen hører til den samme perioden:
-- hver dag imellom er et unntak i serien til en av dem, eller en tom brodag.
create function personal.kjeden_bindes(fagmiljo uuid, medarbeider uuid, bro boolean, a date, serie_a uuid, b date, serie_b uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select b = a + 1 or not exists (
    select 1 from generate_series(a + 1, b - 1, interval '1 day') g (x)
    where not exists (
        select 1 from personal.statusserieunntak u
        where u.serie_id in (kjeden_bindes.serie_a, kjeden_bindes.serie_b) and u.dato = g.x::date)
      and not (personal.er_brodag(kjeden_bindes.fagmiljo, kjeden_bindes.bro, g.x::date)
        and not exists (select 1 from personal.oppforinger o where o.medarbeider_id = kjeden_bindes.medarbeider and o.dato = g.x::date))
  )
$$;

revoke all on function personal.kjeden_bindes(uuid, uuid, boolean, date, uuid, date, uuid) from public, anon, authenticated, service_role;
-- --- 4. Normaliseringen ------------------------------------------------------------

-- Tømmer en serie for deler og unntak (slått inn i en annen periode, blitt én
-- dag, eller uten registreringer igjen), med en ny revisjon. Serien slettes
-- aldri, så revisjonssporet står.
create function personal.tom_serie(serie uuid)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
begin
  delete from personal.statusseriedeler d where d.serie_id = tom_serie.serie;
  delete from personal.statusserieunntak u where u.serie_id = tom_serie.serie;
  update personal.statusserier x set siste = personal.seriens_siste(x.id), endret_kl = now() where x.id = tom_serie.serie;
  perform personal.ny_serierevisjon(tom_serie.serie, 'endring');
end;
$$;

revoke all on function personal.tom_serie(uuid) from public, anon, authenticated, service_role;

-- Normalformen for én medarbeiders perioder rundt tidsrommet `fra`–`til`
-- (§1 i kontrakten for #860, `normaliserPerioder` i perioder.ts, som en
-- prøve holder lik): hver kjede av tilstøtende registreringer av en status
-- som kan gjentas, blir én serieperiode med daglige deler, én del for hvert
-- sammenhengende like innhold.
--
-- - Et medlem er en registrering med statusen som ikke er låst, ikke kommer
--   fra en aktivitet, og står for seg eller i en serieperiode med statusen.
-- - To medlemmer er i den samme kjeden når hver dag imellom er et unntak i
--   serien til en av dem, eller en tom brodag (`personal.kjeden_bindes`).
-- - Serien med den tidligste delen står; de andre i kjeden tømmes
--   (`personal.tom_serie`). Delene bygges av medlemmenes innhold, og
--   ellers av delen som dekket dagen, og en ny brodag får innholdet bare når
--   dagene på begge sider har det samme. Halen av en serie som fortsetter
--   forbi det som er skrevet (eller på ubestemt tid), står.
-- - Unntakene i kjedens serier innenfor perioden står og flyttes til den
--   beholdte serien; et unntak der en registrering med statusen nå står, tas
--   inn, og unntak utenfor periodens kanter fjernes. Et unntak fylles aldri
--   inn: et slettet eller utelatt unntak, eller en annen status, står.
-- - Tomme dager i perioden uten unntak (brodagene, og en dag en serie
--   mangler) skrives som ved utvidelsen (`personal.skriv_statusserie`), eller
--   hoppes over der statusen ikke kan stå.
-- - Én dag igjen av en serieperiode står for seg; serien tømmes. En
--   serieperiode uten registreringer, skrevet helt ut, tømmes.
--
-- Innholdet i en registrering endres aldri, og ingen slettes. En kjede med
-- en serie som har registreringer i en annen kjede eller som ikke er
-- medlemmer (en låst dag), røres ikke, og heller ikke en serie eller en dato
-- en annen transaksjon holder (`skip locked`): den normaliseres neste gang.
-- Bare der gjentakelsene er på eller i utprøving. Gir antallet endrede
-- serier og registreringer, og datoene der en registrering er endret.
create function personal.normaliser_perioder_kjerne(fagmiljo uuid, medarbeider uuid, fra date, til date, statuser text[] default null)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  daglig constant jsonb := '{"frekvens": "dag", "intervall": 1, "slutt": {"type": "aldri"}}';
  vindu_fra constant date := coalesce(normaliser_perioder_kjerne.fra, '-infinity'::date) - 1;
  vindu_til constant date := coalesce(normaliser_perioder_kjerne.til, 'infinity'::date) + 1;
  forrige_operasjon constant text := coalesce(current_setting('personal.serieoperasjon', true), '');
  ingenting constant jsonb := '{"antall": 0, "datoer": []}';
  regler jsonb;
  bro boolean;
  m personal.medarbeidere;
  horisont date;
  st text;
  k record;
  s personal.statusserier;
  z personal.statusserier;
  z_slutt date;
  hale boolean;
  apen boolean;
  zf date;
  periodestart date;
  slutt date;
  beholdt uuid;
  inn uuid[];
  skrevet_til date;
  deler personal.statusseriedeler[];
  hode personal.statusseriedeler;
  sist personal.statusseriedeler;
  bruer date[];
  knyttes date[];
  x date;
  sid uuid;
  antall integer := 0;
  datoer date[] := '{}';
begin
  if vindu_fra > vindu_til
     or coalesce(intern.funksjonstilstand('personal-gjentakelser', normaliser_perioder_kjerne.fagmiljo), 'av') not in ('på', 'utprøving') then
    return ingenting;
  end if;
  select * into m from personal.medarbeidere y
  where y.id = normaliser_perioder_kjerne.medarbeider and y.fagmiljo_id = normaliser_perioder_kjerne.fagmiljo;
  regler := (personal.gjeldende_oppsett(normaliser_perioder_kjerne.fagmiljo)).regler;
  if m.id is null or regler is null then
    return ingenting;
  end if;
  bro := coalesce((regler -> 'periodsBridgeDaysOff') = 'true'::jsonb, false);
  horisont := personal.seriehorisont(m.fagmiljo_id);
  perform set_config('personal.serieoperasjon', 'ja', true);

  -- Statusene som berører tidsrommet: registreringene, seriedelene og unntakene der.
  for st in
    select distinct y.status_id from (
      select o.status_id from personal.oppforinger o
      where o.medarbeider_id = m.id and o.dato between vindu_fra and vindu_til
      union all
      select d.status_id from personal.statusserier y2 join personal.statusseriedeler d on d.serie_id = y2.id
      where y2.medarbeider_id = m.id and d.fra <= vindu_til and coalesce(personal.delens_slutt(d.til, d.regel), 'infinity') >= vindu_fra
      union all
      select d.status_id from personal.statusserieunntak u
      join personal.statusserier y2 on y2.id = u.serie_id
      join personal.statusseriedeler d on d.serie_id = u.serie_id
      where y2.medarbeider_id = m.id and u.dato between vindu_fra and vindu_til
    ) y
    where (normaliser_perioder_kjerne.statuser is null or y.status_id = any (normaliser_perioder_kjerne.statuser))
      and personal.kan_gjentas(regler, y.status_id)
    order by 1
  loop
    for k in
      with ps as (
        select y.id from personal.statusserier y where y.medarbeider_id = m.id and personal.periodeform(y.id, regler) = st
      ),
      mem as (
        select o.id, o.dato, o.serie from personal.oppforinger o
        where o.medarbeider_id = m.id and o.status_id = st and not o.laast and o.aktivitet_rot is null
          and (o.serie is null or o.serie in (select ps.id from ps))
      ),
      n as (
        select mem.*, lag(mem.dato) over w as fd, lag(mem.serie) over w as fs
        from mem window w as (order by mem.dato)
      ),
      g as (
        select n.*, sum(case when n.fd is not null
            and personal.kjeden_bindes(m.fagmiljo_id, m.id, bro, n.fd, n.fs, n.dato, n.serie) then 0 else 1 end)
          over (order by n.dato) as kjede
        from n
      ),
      ks as (
        select g.kjede, g.serie, min(g.dato) as forst from g where g.serie is not null group by g.kjede, g.serie
      ),
      urort as (
        select ks.serie from ks group by ks.serie having count(*) > 1
        union
        select o.serie from personal.oppforinger o join ps on ps.id = o.serie
        where not exists (select 1 from mem where mem.id = o.id)
      )
      select g.kjede,
        array_agg(g.id order by g.dato) as ider,
        array_agg(g.dato order by g.dato) as datoer,
        coalesce((select array_agg(ks.serie order by ks.forst) from ks where ks.kjede = g.kjede), '{}') as serier,
        coalesce(bool_or(g.serie in (select urort.serie from urort)), false) as urort
      from g
      group by g.kjede
      order by g.kjede
    loop
      continue when k.urort;
      -- Halen: serien i kjeden som fortsetter lengst forbi den siste registreringen og det som er skrevet (eller på
      -- ubestemt tid), også når den siste registreringen er en enkeltdag uten serie. Som `halen` i perioder.ts.
      select y.id, h.slutt into sid, z_slutt
      from personal.statusserier y
      cross join lateral (
        select personal.delens_slutt(d.til, d.regel) as slutt from personal.statusseriedeler d
        where d.serie_id = y.id order by d.fra desc limit 1) h
      where y.id = any (k.serier)
        and (h.slutt is null or (h.slutt > y.materialisert_til and h.slutt > k.datoer[cardinality(k.datoer)]))
      order by coalesce(h.slutt, 'infinity') desc, y.id
      limit 1;
      z := null;
      select * into z from personal.statusserier y where y.id = sid;
      hale := z.id is not null;
      slutt := case when hale then z_slutt else k.datoer[cardinality(k.datoer)] end;
      -- En serie på ubestemt tid står som den er og kan bare forlenges bakover (kontrakten §1.5): den beholdes,
      -- med delene og unntakene fra sin første del.
      apen := hale and z_slutt is null;
      zf := case when apen then (select min(d.fra) from personal.statusseriedeler d where d.serie_id = z.id) end;
      periodestart := least(k.datoer[1], zf);
      continue when not (
        (k.datoer[1] <= vindu_til and coalesce(slutt, 'infinity') >= vindu_fra)
        or exists (select 1 from personal.statusseriedeler d where d.serie_id = any (k.serier)
                   and d.fra <= vindu_til and coalesce(personal.delens_slutt(d.til, d.regel), 'infinity') >= vindu_fra)
        or exists (select 1 from personal.statusserieunntak u where u.serie_id = any (k.serier) and u.dato between vindu_fra and vindu_til));
      -- Seriene og datoene, uten å vente på en annen transaksjon.
      continue when (select count(*) from (
          select 1 from personal.statusserier y where y.id = any (k.serier) for no key update skip locked) l) < cardinality(k.serier);
      continue when (select count(*) from personal.dager d
                     where d.fagmiljo_id = m.fagmiljo_id and d.dato between k.datoer[1] and k.datoer[cardinality(k.datoer)])
        > (select count(*) from (
             select 1 from personal.dager d
             where d.fagmiljo_id = m.fagmiljo_id and d.dato between k.datoer[1] and k.datoer[cardinality(k.datoer)]
             for update skip locked) l);

      -- Én dag er en vanlig registrering: serieperioden den var igjen av, tømmes.
      if not hale and cardinality(k.datoer) = 1 then
        if cardinality(k.serier) > 0 then
          perform personal.las_dag(m.fagmiljo_id, k.datoer[1]);
          foreach sid in array k.serier loop
            perform personal.tom_serie(sid);
          end loop;
          update personal.oppforinger o set serie = null where o.id = k.ider[1];
          antall := antall + cardinality(k.serier) + 1;
          datoer := datoer || k.datoer[1];
        end if;
        continue;
      end if;

      if apen then
        beholdt := z.id;
      else
        select y.id into beholdt from personal.statusserier y
        where y.id = any (k.serier)
        order by (select min(d.fra) from personal.statusseriedeler d where d.serie_id = y.id), y.id
        limit 1;
      end if;
      inn := array(
        select y.id from personal.statusserier y
        where y.id = any (k.serier) and y.id <> beholdt
        order by (select min(d.fra) from personal.statusseriedeler d where d.serie_id = y.id), y.id);

      -- Delene: innholdet hver dag, sammenhengende likt innhold som én del.
      deler := array(
        with dager as (
          select g.x::date as dato from generate_series(k.datoer[1], least(k.datoer[cardinality(k.datoer)], zf - 1), interval '1 day') g (x)
        ),
        innhold as (
          select dg.dato, c.fra_min, c.til_min, c.merknad
          from dager dg
          cross join lateral (
            select y.fra_min, y.til_min, y.merknad from (
              select 1 as p, o.fra_min, o.til_min, o.merknad
              from personal.oppforinger o where o.id = any (k.ider) and o.dato = dg.dato
              union all
              (select 2, d.fra_min, d.til_min, d.merknad
               from unnest(k.serier) with ordinality u (id, nr)
               join personal.statusseriedeler d on d.serie_id = u.id
               where d.fra <= dg.dato and coalesce(personal.delens_slutt(d.til, d.regel), 'infinity') >= dg.dato
               order by u.nr, d.fra
               limit 1)
              union all
              select 3, a.fra_min, a.til_min, a.merknad
              from (select o.fra_min, o.til_min, o.merknad from personal.oppforinger o
                    where o.id = any (k.ider) and o.dato < dg.dato order by o.dato desc limit 1) a,
                   (select o.fra_min, o.til_min, o.merknad from personal.oppforinger o
                    where o.id = any (k.ider) and o.dato > dg.dato order by o.dato limit 1) b
              where (a.fra_min, a.til_min, a.merknad) is not distinct from (b.fra_min, b.til_min, b.merknad)
              union all
              select 4, null, null, null
            ) y
            order by y.p
            limit 1
          ) c
        ),
        lop as (
          select i.*, i.dato - (row_number() over (partition by i.fra_min, i.til_min, i.merknad order by i.dato))::integer as nr
          from innhold i
        )
        select row(null, min(l.dato), max(l.dato), min(l.dato), st, l.fra_min, l.til_min, l.merknad, daglig)::personal.statusseriedeler
        from lop l
        group by l.nr, l.fra_min, l.til_min, l.merknad
        order by min(l.dato));

      -- Serien på ubestemt tid: delene står, den første forlenget bakover der innholdet er det samme.
      if apen then
        for hode in select d.* from personal.statusseriedeler d where d.serie_id = z.id order by d.fra loop
          sist := deler[cardinality(deler)];
          if hode.fra = zf and hode.regel ->> 'frekvens' = 'dag' and sist.til = hode.fra - 1
             and (sist.fra_min, sist.til_min, sist.merknad) is not distinct from (hode.fra_min, hode.til_min, hode.merknad) then
            sist.til := personal.delens_slutt(hode.til, hode.regel);
            deler[cardinality(deler)] := sist;
          else
            deler := deler || hode;
          end if;
        end loop;
      end if;

      -- Halen: delene etter den siste registreringen står (en ukentlig del beholder takten).
      if hale and not apen then
        for hode in
          select d.serie_id, greatest(d.fra, k.datoer[cardinality(k.datoer)] + 1),
            personal.delens_slutt(d.til, d.regel),
            case when d.regel ->> 'frekvens' = 'dag' then greatest(d.fra, k.datoer[cardinality(k.datoer)] + 1) else d.anker end,
            d.status_id, d.fra_min, d.til_min, d.merknad,
            case when d.regel ->> 'frekvens' = 'dag' then daglig else d.regel end
          from personal.statusseriedeler d
          where d.serie_id = z.id and coalesce(personal.delens_slutt(d.til, d.regel), 'infinity') > k.datoer[cardinality(k.datoer)]
          order by d.fra
        loop
          sist := deler[cardinality(deler)];
          if hode.regel = daglig and sist.regel = daglig and sist.til = hode.fra - 1
             and (sist.fra_min, sist.til_min, sist.merknad) is not distinct from (hode.fra_min, hode.til_min, hode.merknad) then
            sist.til := hode.til;
            deler[cardinality(deler)] := sist;
          else
            deler := deler || hode;
          end if;
        end loop;
      end if;

      -- Tomme dager i perioden uten unntak (brodagene, og en dag en serie mangler), til dit seriene er skrevet,
      -- der medarbeideren er med.
      skrevet_til := case when cardinality(k.serier) > 0
        then (select min(y.materialisert_til) from personal.statusserier y where y.id = any (k.serier))
        else k.datoer[cardinality(k.datoer)] end;
      bruer := array(
        select g.x::date from generate_series(k.datoer[1], k.datoer[cardinality(k.datoer)], interval '1 day') g (x)
        where not g.x::date = any (k.datoer) and g.x::date <= skrevet_til and g.x::date < coalesce(zf, 'infinity')
          and not exists (select 1 from personal.oppforinger o where o.medarbeider_id = m.id and o.dato = g.x::date)
          and not exists (select 1 from personal.statusserieunntak u where u.serie_id = any (k.serier) and u.dato = g.x::date)
          and personal.aktiv_paa(m, g.x::date)
        order by 1);
      knyttes := array(
        select o.dato from personal.oppforinger o where o.id = any (k.ider) and o.serie is distinct from beholdt order by o.dato);

      -- Står normalformen alt, endres ingenting (heller ingen ny revisjon).
      continue when beholdt is not null and cardinality(inn) = 0 and cardinality(bruer) = 0 and cardinality(knyttes) = 0
        and array(select personal.periodedelnokkel(d) from personal.statusseriedeler d where d.serie_id = beholdt order by d.fra)
          = array(select personal.periodedelnokkel(d) from unnest(deler) d order by d.fra)
        and not exists (select 1 from personal.statusserieunntak u where u.serie_id = beholdt
                        and (u.dato < periodestart or u.dato > coalesce(slutt, 'infinity') or u.dato = any (k.datoer)));

      if beholdt is null then
        insert into personal.statusserier (fagmiljo_id, medarbeider_id, materialisert_til)
        values (m.fagmiljo_id, m.id, horisont)
        returning statusserier.id into beholdt;
        knyttes := k.datoer;
      end if;
      perform personal.las_dag(m.fagmiljo_id, y.d) from (select distinct d from unnest(knyttes || bruer) d order by 1) y;
      delete from personal.statusseriedeler d where d.serie_id = beholdt;
      insert into personal.statusseriedeler (serie_id, fra, til, anker, status_id, fra_min, til_min, merknad, regel)
      select beholdt, d.fra, d.til, d.anker, d.status_id, d.fra_min, d.til_min, d.merknad, d.regel from unnest(deler) d;
      delete from personal.statusserieunntak u
      where u.serie_id = beholdt and (u.dato < periodestart or u.dato > coalesce(slutt, 'infinity') or u.dato = any (k.datoer));
      insert into personal.statusserieunntak (serie_id, dato, art, grunn, oppforing, kl)
      select distinct on (u.dato) beholdt, u.dato, u.art, u.grunn, u.oppforing, u.kl
      from unnest(inn) with ordinality i (id, nr)
      join personal.statusserieunntak u on u.serie_id = i.id
      where u.dato >= periodestart and u.dato <= coalesce(slutt, 'infinity') and not u.dato = any (k.datoer)
      order by u.dato, i.nr
      on conflict (serie_id, dato) do nothing;
      foreach sid in array inn loop
        perform personal.tom_serie(sid);
      end loop;
      update personal.oppforinger o set serie = beholdt where o.id = any (k.ider) and o.serie is distinct from beholdt;
      update personal.statusserier y
      set siste = personal.seriens_siste(y.id),
        materialisert_til = case when cardinality(k.serier) > 0 then skrevet_til else y.materialisert_til end,
        endret_kl = now()
      where y.id = beholdt
      returning * into s;
      foreach x in array bruer loop
        perform personal.skriv_statusserie(s, x, x, '{}', true, null, null, '{}');
        perform set_config('personal.serieoperasjon', 'ja', true);
      end loop;
      perform personal.ny_serierevisjon(beholdt, 'endring');
      antall := antall + 1 + cardinality(inn) + cardinality(knyttes) + cardinality(bruer);
      datoer := datoer || knyttes || bruer;
    end loop;

    -- En serieperiode uten registreringer igjen, skrevet helt ut (alle dagene er unntak), tømmes.
    for sid in
      select y.id from personal.statusserier y
      where y.medarbeider_id = m.id and personal.periodeform(y.id, regler) = st
        and not exists (select 1 from personal.oppforinger o where o.serie = y.id)
        and exists (select 1 from personal.statusseriedeler d where d.serie_id = y.id
                    and d.fra <= vindu_til and coalesce(personal.delens_slutt(d.til, d.regel), 'infinity') >= vindu_fra)
        and (select personal.delens_slutt(d.til, d.regel) from personal.statusseriedeler d
             where d.serie_id = y.id order by d.fra desc limit 1) <= y.materialisert_til
      for no key update skip locked
    loop
      perform personal.tom_serie(sid);
      antall := antall + 1;
    end loop;
  end loop;

  perform set_config('personal.serieoperasjon', forrige_operasjon, true);
  return jsonb_build_object('antall', antall,
    'datoer', coalesce((select jsonb_agg(distinct d order by d) from unnest(datoer) d), '[]'::jsonb));
end;
$$;

revoke all on function personal.normaliser_perioder_kjerne(uuid, uuid, date, date, text[]) from public, anon, authenticated, service_role;

-- Normaliseringen for kontrakten (tillegg 1 til #860): én medarbeider, eller
-- alle i fagmiljøet uten `medarbeider`, i tidsrommet (uten grenser: alt).
-- Kan kalles fra en migrasjon uten innlogget bruker, aldri fra nettleseren.
-- Gir antallet endrede serier og registreringer; en ny kjøring gir 0.
create function personal.normaliser_perioder(fagmiljo uuid, medarbeider uuid, fra date, til date)
returns integer
language sql
volatile
security definer
set search_path = ''
as $$
  select coalesce(sum((personal.normaliser_perioder_kjerne(m.fagmiljo_id, m.id, normaliser_perioder.fra, normaliser_perioder.til) ->> 'antall')::integer), 0)::integer
  from (
    select y.fagmiljo_id, y.id from personal.medarbeidere y
    where y.fagmiljo_id = normaliser_perioder.fagmiljo
      and (normaliser_perioder.medarbeider is null or y.id = normaliser_perioder.medarbeider)
    order by y.id
  ) m
$$;

revoke all on function personal.normaliser_perioder(uuid, uuid, date, date) from public, anon, authenticated, service_role;
-- --- 5. Serieperiodene tar inn den samme statusen -------------------------------------

-- Som før (20261209100000_personal_aktivitetsstatuser.sql), med én forskjell:
-- en serieperiode (`personal.periodeform`) som lagres over en registrering
-- med den samme statusen (for seg eller i en annen serieperiode), tar den
-- inn i stedet for å gi en konflikt (#860 A). Merknadene slås sammen, og et
-- klokkeslett gjelder når
-- bare den ene har det; to ulike klokkeslett er en konflikt. En dato som er
-- valgt bort (`utelat`), blir et unntak som før, og utvidelsen hopper over
-- datoen som før.
create or replace function personal.skriv_statusserie(s personal.statusserier, fra date, til date, utelat date[], utvidelse boolean, kilde jsonb, meg uuid, egne uuid[])
returns integer
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  m personal.medarbeidere;
  t record;
  har boolean;
  o personal.oppforinger;
  i_dag date;
  grunn text;
  brudd text[];
  kildedato constant date := personal.som_dato(kilde ->> 'dato');
  -- Angre av opprettelsen: forekomsten på kildens dato gis tilbake som den
  -- vanlige registreringen den var, i stedet for å fjernes.
  frigi constant boolean := coalesce((kilde ->> 'frigi')::boolean, false);
  kilderad uuid := s.kilde;
  konflikter jsonb := '[]';
  nye integer := 0;
  periode boolean;
  regler jsonb;
  ny_merknad text;
begin
  if fra > til then
    return 0;
  end if;
  select * into m from personal.medarbeidere x where x.id = s.medarbeider_id;
  i_dag := personal.i_dag(s.fagmiljo_id);
  perform 1 from personal.vaktplaner v where v.fagmiljo_id = s.fagmiljo_id for share;
  perform set_config('personal.serieoperasjon', 'ja', true);
  -- En serie laget fra en registrering begynner på den (#752): en regel som
  -- hopper over datoen (hver ukedag fra en lørdag), ville latt den stå utenfor
  -- serien, også når hele serien slettes.
  if kilde ? 'revisjon' and not frigi and kilderad is null
     and not exists (select 1 from personal.serie_maal(s.id, kildedato, kildedato)) then
    raise exception 'Gjentakelsen må ta med datoen den lages fra.' using errcode = '22023';
  end if;

  -- En serieperiode tar inn en registrering med den samme statusen (#860 A).
  regler := (personal.gjeldende_oppsett(s.fagmiljo_id)).regler;
  periode := personal.periodeform(s.id, regler) is not null;

  -- 1. Forekomstene serien har.
  for o in
    select * from personal.oppforinger o2
    where o2.serie = s.id and o2.dato between fra and til
    order by o2.dato
  loop
    select * into t from personal.serie_maal(s.id, o.dato, o.dato) x;
    har := found;
    continue when har
      and (t.status_id, t.fra_min, t.til_min, t.merknad) is not distinct from (o.status_id, o.fra_min, o.til_min, o.merknad);
    grunn := personal.serie_kan_ikke_endre(m, o, har and t.status_id = o.status_id, t.fra_min, t.til_min, t.merknad, meg, i_dag);
    if o.laast or (frigi and o.dato = kildedato) or grunn is not null then
      update personal.oppforinger x set serie = null where x.id = o.id;
      -- Serien husker raden den ga tilbake, så gjør om tar den igjen.
      if frigi and o.dato = kildedato then
        kilderad := o.id;
        update personal.statusserier x set kilde = o.id where x.id = s.id;
      end if;
      if har then
        insert into personal.statusserieunntak (serie_id, dato, art, grunn, oppforing) values (s.id, o.dato, 'endret', left(grunn, 500), o.id)
        on conflict (serie_id, dato) do update set art = 'endret', grunn = excluded.grunn, oppforing = excluded.oppforing, kl = now();
        nye := nye + 1;
      end if;
    elsif har and t.status_id = o.status_id then
      update personal.oppforinger x set fra_min = t.fra_min, til_min = t.til_min, merknad = t.merknad where x.id = o.id;
    else
      delete from personal.oppforinger x where x.id = o.id;
    end if;
  end loop;

  -- 2. De nye datoene. En avledet status fra en aktivitet regnes som en tom
  -- celle: den nye forekomsten overstyrer den.
  for t in select * from personal.serie_maal(s.id, fra, til) x order by x.dato loop
    continue when utvidelse and not personal.aktiv_paa(m, t.dato);
    select * into o from personal.oppforinger x where x.medarbeider_id = m.id and x.dato = t.dato and x.aktivitet_rot is null;
    continue when o.serie = s.id;
    grunn := null;
    if o.id is not null then
      if o.serie is null
         and (o.status_id, o.fra_min, o.til_min, o.merknad) is not distinct from (t.status_id, t.fra_min, t.til_min, t.merknad)
         and (o.id = kilderad or o.id = any (coalesce(egne, '{}')) or (t.dato = kildedato and kilde ? 'revisjon' and kilderad is null)) then
        if o.id is distinct from kilderad and not (o.id = any (coalesce(egne, '{}')))
           and (kilde ->> 'revisjon') is distinct from o.revisjon::text then
          raise exception 'Kalenderen er endret av en annen siden den ble hentet. Hent den på nytt.' using errcode = 'PT409';
        end if;
        if t.dato = kildedato and kilderad is null then
          kilderad := o.id;
          update personal.statusserier x set kilde = o.id where x.id = s.id;
        end if;
        update personal.oppforinger x set serie = s.id where x.id = o.id;
        continue;
      end if;
      -- En serieperiode legges over en registrering med den samme statusen som
      -- står for seg eller i en annen serieperiode (#860 A, `overlappsinnhold`
      -- i perioder.ts): merknadene slås sammen («A · B»), og et klokkeslett
      -- gjelder når bare den ene har det. To ulike klokkeslett er en konflikt
      -- brukeren må velge mellom. Normaliseringen slår periodene sammen etterpå.
      if periode and not utvidelse and o.status_id = t.status_id and not o.laast
         and (o.serie is null or personal.periodeform(o.serie, regler) = o.status_id)
         and not t.dato = any (coalesce(utelat, '{}')) then
        if o.fra_min is not null and t.fra_min is not null and (o.fra_min, o.til_min) is distinct from (t.fra_min, t.til_min) then
          grunn := format('Dagen har alt %s med et annet klokkeslett (%s).',
            coalesce(personal.statusdef(personal.regler_for(m.fagmiljo_id, t.dato), o.status_id) ->> 'name', 'statusen'),
            lpad((o.fra_min / 60)::text, 2, '0') || ':' || lpad((o.fra_min % 60)::text, 2, '0') || '–'
              || lpad((o.til_min / 60)::text, 2, '0') || ':' || lpad((o.til_min % 60)::text, 2, '0'));
        else
          ny_merknad := personal.slaa_sammen_merknader(o.merknad, t.merknad);
          grunn := coalesce(personal.merknadsfeil_ved_sammenslaaing(o.merknad, t.merknad),
            personal.serie_kan_ikke_endre(m, o, true, coalesce(o.fra_min, t.fra_min), coalesce(o.til_min, t.til_min), ny_merknad, meg, i_dag));
          if grunn is null then
            update personal.oppforinger x
            set serie = s.id, fra_min = coalesce(o.fra_min, t.fra_min), til_min = coalesce(o.til_min, t.til_min), merknad = ny_merknad
            where x.id = o.id;
            -- Angre av lagringen kan ikke fjerne en registrering som sto der fra før
            -- (`personal.etter_serieskriving`).
            perform set_config('personal.sammenslatt', 'ja', true);
            continue;
          end if;
        end if;
      else
        grunn := format('Dagen har alt en registrering (%s).',
          coalesce(personal.statusdef(personal.regler_for(m.fagmiljo_id, t.dato), o.status_id) ->> 'name', 'en annen status'));
      end if;
    else
      brudd := personal.statusbrudd(m, t.dato, t.status_id, true, t.merknad, false);
      if cardinality(brudd) > 0 then
        grunn := array_to_string(brudd, ' ');
      elsif not personal.kan_gjentas(personal.regler_for(m.fagmiljo_id, t.dato), t.status_id) then
        grunn := 'Vakter og andre bemannede oppgaver kan ikke gjentas.';
      elsif meg is not null then
        grunn := personal.egen_sperre(m, t.dato, null::personal.oppforinger,
          jsonb_build_object('status', t.status_id, 'merknad', t.merknad), meg, i_dag);
      end if;
    end if;
    if grunn is null then
      insert into personal.oppforinger (fagmiljo_id, medarbeider_id, dato, status_id, fra_min, til_min, merknad, laast, regelversjon, serie)
      values (s.fagmiljo_id, s.medarbeider_id, t.dato, t.status_id, t.fra_min, t.til_min, t.merknad, false,
        (personal.oppsett_for(s.fagmiljo_id, t.dato)).versjon, s.id);
    elsif utvidelse or t.dato = any (coalesce(utelat, '{}')) then
      insert into personal.statusserieunntak (serie_id, dato, art, grunn)
      values (s.id, t.dato, case when utvidelse then 'hoppet_over' else 'utelatt' end, left(grunn, 500));
      nye := nye + 1;
    else
      konflikter := konflikter || jsonb_build_object('dato', t.dato, 'grunn', grunn);
    end if;
  end loop;

  if jsonb_array_length(konflikter) > 0 then
    raise exception 'Noen av datoene er opptatt eller kan ikke få statusen. Velg dem bort for å lagre.'
      using errcode = '22023', detail = jsonb_build_object('konflikter', konflikter)::text;
  end if;
  perform set_config('personal.serieoperasjon', '', true);
  return nye;
end;
$$;

-- --- 6. Skrivestiene normaliserer ---------------------------------------------------

-- Som før (20261129080000_personal_vaktplan.sql), med normaliseringen av
-- periodene til slutt: svaret har også cellene den endret (koblingen til en
-- serie, og nye brodager).
create or replace function public.personal_endre_kalender(fagmiljo uuid, endringer jsonb)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  r constant text := personal.krev_skrivetilgang(personal_endre_kalender.fagmiljo, 'editOwnStatus');
  egne constant boolean := not personal.kan(r, 'editCalendar');
  meg uuid;
  i_dag date;
  e jsonb;
  nr integer;
  m personal.medarbeidere;
  dag date;
  gammel personal.oppforinger;
  sperre text;
  k uuid;
  -- Cellene der det andre ser (status, tid, merknad eller lås), endres; et fritak alene endrer aldri kladden (K-TIL-7).
  endret jsonb := '[]';
  -- Cellene normaliseringen av periodene endret i tillegg (#860 A).
  ekstra jsonb := '[]';
  p record;
begin
  if jsonb_typeof(endringer) is distinct from 'array' or jsonb_array_length(endringer) not between 1 and 500 then
    raise exception 'Endringene må være en liste med 1–500 endringer.' using errcode = '22023';
  end if;
  for e, nr in select x, n from jsonb_array_elements(endringer) with ordinality y (x, n) loop
    if not personal.endringsform(e) then
      raise exception 'Endring % har feil form.', nr using errcode = '22023', detail = jsonb_build_object('endring', nr)::text;
    end if;
  end loop;
  if (select count(*) from jsonb_array_elements(endringer))
     <> (select count(distinct (x ->> 'medarbeider', x ->> 'dato')) from jsonb_array_elements(endringer) x) then
    raise exception 'Samme celle er med flere ganger.' using errcode = '22023';
  end if;

  perform personal.las_oppsett(personal_endre_kalender.fagmiljo);
  perform personal.las_dag(personal_endre_kalender.fagmiljo, s.d)
  from (select distinct (x ->> 'dato')::date as d from jsonb_array_elements(endringer) x order by 1) s;
  if egne then
    meg := personal.meg(personal_endre_kalender.fagmiljo, (select auth.uid()));
    i_dag := personal.i_dag(personal_endre_kalender.fagmiljo);
  end if;

  for e, nr in select x, n from jsonb_array_elements(endringer) with ordinality y (x, n) loop
    select * into m from personal.medarbeidere x
    where x.id = (e ->> 'medarbeider')::uuid and x.fagmiljo_id = personal_endre_kalender.fagmiljo;
    if not found then
      raise exception 'Ukjent medarbeider.' using errcode = '22023', detail = jsonb_build_object('endring', nr)::text;
    end if;
    dag := (e ->> 'dato')::date;
    select * into gammel from personal.oppforinger o where o.medarbeider_id = m.id and o.dato = dag for update;
    if (gammel.id is null) <> (coalesce(jsonb_typeof(e -> 'revisjon'), 'null') = 'null')
       or (gammel.id is not null and gammel.revisjon <> (e ->> 'revisjon')::bigint) then
      raise exception 'Kalenderen er endret av en annen siden den ble hentet. Hent den på nytt.'
        using errcode = 'PT409', detail = jsonb_build_object('endring', nr)::text;
    end if;
    if e ? 'laast' and egne then
      raise exception 'Bare vaktplanansvarlige kan låse en registrering.'
        using errcode = '42501', detail = jsonb_build_object('endring', nr, 'medarbeider', m.id, 'dato', dag)::text;
    end if;
    if (e ? 'fritak' or e ? 'fritak_revisjon') and not personal.kan(r, 'manageExemption') then
      raise exception 'Bare lokal administrator kan gi vaktfritak.'
        using errcode = '42501', detail = jsonb_build_object('endring', nr, 'medarbeider', m.id, 'dato', dag)::text;
    end if;
    if e ? 'fritak_revisjon' and gammel.id is null then
      raise exception 'Endring % har feil form.', nr using errcode = '22023', detail = jsonb_build_object('endring', nr)::text;
    end if;
    if (e ? 'fritak_revisjon' or (e ? 'fritak' and gammel.status_id = (e ->> 'status')))
       and gammel.fritak_revisjon is distinct from (e ->> 'fritak_revisjon')::bigint then
      raise exception 'Kalenderen er endret av en annen siden den ble hentet. Hent den på nytt.'
        using errcode = 'PT409', detail = jsonb_build_object('endring', nr)::text;
    end if;
    if e ? 'fritak' then
      if (e -> 'fritak')::boolean
         and (personal.statusdef(personal.regler_for(m.fagmiljo_id, dag), e ->> 'status') ->> 'dutyExemption') is distinct from 'administrative' then
        raise exception 'Statusen kan ikke ha administrativt vaktfritak.'
          using errcode = '22023', detail = jsonb_build_object('endring', nr, 'medarbeider', m.id, 'dato', dag)::text;
      end if;
    end if;
    if egne then
      sperre := personal.egen_sperre(m, dag, gammel, e, meg, i_dag);
      if sperre is not null then
        raise exception '%', sperre using errcode = '42501', detail = jsonb_build_object('endring', nr, 'medarbeider', m.id, 'dato', dag)::text;
      end if;
    end if;
    if gammel.id is null
       or gammel.status_id is distinct from e ->> 'status'
       or gammel.fra_min is distinct from (e -> 'tid' ->> 'start')::smallint
       or gammel.til_min is distinct from (e -> 'tid' ->> 'end')::smallint
       or gammel.merknad is distinct from personal.merknad(e ->> 'merknad')
       or (e ? 'laast' and (e ->> 'laast')::boolean is distinct from gammel.laast) then
      endret := endret || jsonb_build_array(jsonb_build_object('medarbeider', m.id, 'dato', dag));
    end if;
  end loop;

  -- Kladdcellene i de cellene som endres for andre enn fritaket, går ut av kladden. Datoene er låst, så
  -- ingen andre legger til eller fjerner kladdceller der imens; kladden låses
  -- før radene og dørklokkene (låserekkefølgen øverst).
  if not egne then
    select c.kladd_id into k from personal.kladdceller c
    join jsonb_array_elements(endret) x on c.medarbeider_id = (x ->> 'medarbeider')::uuid and c.dato = (x ->> 'dato')::date
    where c.fagmiljo_id = personal_endre_kalender.fagmiljo
    limit 1;
    if k is not null then
      perform personal.las_kladd(personal_endre_kalender.fagmiljo);
      delete from personal.kladdceller c using jsonb_array_elements(endret) x
      where c.kladd_id = k and c.medarbeider_id = (x ->> 'medarbeider')::uuid and c.dato = (x ->> 'dato')::date;
      perform personal.etter_kladdendring(k);
    end if;
  end if;

  perform personal.skriv_kalender(personal_endre_kalender.fagmiljo, endringer);

  -- Periodene rundt cellene normaliseres i den samme transaksjonen (#860 A):
  -- like statuser ved siden av hverandre blir én periode, og en dag som er
  -- endret i en periode, får sin egen del.
  for p in
    select (x ->> 'medarbeider')::uuid as medarbeider, min((x ->> 'dato')::date) as fra, max((x ->> 'dato')::date) as til
    from jsonb_array_elements(endringer) x
    group by 1
    order by 1
  loop
    ekstra := ekstra || coalesce((
      select jsonb_agg(jsonb_build_object('medarbeider', p.medarbeider, 'dato', d.d::date) order by d.d)
      from jsonb_array_elements_text(personal.normaliser_perioder_kjerne(personal_endre_kalender.fagmiljo, p.medarbeider, p.fra, p.til) -> 'datoer') d (d)
      where not exists (select 1 from jsonb_array_elements(endringer) x
                        where (x ->> 'medarbeider')::uuid = p.medarbeider and (x ->> 'dato')::date = d.d::date)
    ), '[]'::jsonb);
  end loop;

  return jsonb_build_object('oppforinger', (
    select jsonb_agg(jsonb_build_object(
      'medarbeider', (x ->> 'medarbeider')::uuid,
      'dato', (x ->> 'dato')::date,
      'oppforing', (
        select personal.oppforing_json(o, personal.kan(r, 'manageExemption')) from personal.oppforinger o
        where o.medarbeider_id = (x ->> 'medarbeider')::uuid and o.dato = (x ->> 'dato')::date
      )
    ) order by n)
    from jsonb_array_elements(endringer || ekstra) with ordinality y (x, n)
  ));
end;
$$;

-- Etter at en serie er lagret eller endret: serien slik klienten får den, og
-- så normaliseringen av periodene rundt (#860 A) når serien var eller er en
-- serieperiode. Svaret er serien før normaliseringen: endrer den serien,
-- er revisjonen klienten får utdatert, så angre avvises (`PT409`) i stedet
-- for å fjerne registreringer serien har tatt inn. Har serien tatt inn en
-- registrering som sto der fra før (`personal.skriv_statusserie`), får den
-- en ny revisjon av samme grunn.
create function personal.etter_serieskriving(s personal.statusserier, gamle personal.statusseriedeler[])
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  regler constant jsonb := (personal.gjeldende_oppsett(s.fagmiljo_id)).regler;
  svar constant jsonb := personal.statusserie_json(s);
  statuser text[];
begin
  if current_setting('personal.sammenslatt', true) = 'ja' then
    perform personal.ny_serierevisjon(s.id, 'endring');
    perform set_config('personal.sammenslatt', '', true);
  end if;
  statuser := array(
    select distinct x.status_id from (
      select d.status_id from unnest(gamle) d
      where personal.periodeform_deler(gamle, regler) is not null
      union all
      select d.status_id from personal.statusseriedeler d
      where d.serie_id = s.id and personal.periodeform(s.id, regler) is not null
    ) x);
  if cardinality(statuser) > 0 then
    perform personal.normaliser_perioder_kjerne(s.fagmiljo_id, s.medarbeider_id,
      least(personal.i_dag(s.fagmiljo_id), (select min(d.fra) from unnest(gamle) d),
        (select min(d.fra) from personal.statusseriedeler d where d.serie_id = s.id)),
      personal.seriehorisont(s.fagmiljo_id), statuser);
  end if;
  return svar;
end;
$$;

revoke all on function personal.etter_serieskriving(personal.statusserier, personal.statusseriedeler[]) from public, anon, authenticated, service_role;

-- Som før (20261204140000_personal_statusserier.sql), med normaliseringen
-- etter lagringen (`personal.etter_serieskriving`).
create or replace function public.personal_lagre_statusserie(fagmiljo uuid, medarbeider uuid, deler jsonb, kilde jsonb, utelat jsonb)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  r constant text := personal.krev_skrivetilgang(personal_lagre_statusserie.fagmiljo, 'editOwnStatus');
  -- I tillegg funksjonen, med det samme svaret som for noe som ikke finnes.
  bruker constant uuid := intern.krev_funksjon('personal-gjentakelser', personal_lagre_statusserie.fagmiljo);
  meg constant uuid := case when not personal.kan(r, 'editCalendar') then personal.meg(personal_lagre_statusserie.fagmiljo, bruker) end;
  m personal.medarbeidere;
  nye personal.statusseriedeler[];
  bort constant date[] := personal.les_utelat(utelat);
  k constant jsonb := personal.les_kilde(kilde);
  s personal.statusserier;
begin
  perform personal.las_oppsett(personal_lagre_statusserie.fagmiljo);
  select * into m from personal.medarbeidere x
  where x.id = personal_lagre_statusserie.medarbeider and x.fagmiljo_id = personal_lagre_statusserie.fagmiljo;
  if not found then
    raise exception 'Ukjent medarbeider.' using errcode = '22023';
  end if;
  if not personal.kan(r, 'editCalendar') and m.id is distinct from meg then
    raise exception 'Du kan bare endre dine egne statuser.' using errcode = '42501';
  end if;
  nye := personal.les_seriedeler(personal_lagre_statusserie.fagmiljo, deler, '{}');
  if cardinality(nye) = 0 then
    raise exception 'Gjentakelsen har feil form.' using errcode = '22023';
  end if;
  if nye[1].fra < personal.i_dag(m.fagmiljo_id) then
    raise exception 'En gjentakelse kan bare begynne i dag eller senere.' using errcode = '22023';
  end if;
  -- Også når den første datoen er forbi horisonten og ingen dato prøves ennå.
  if not personal.aktiv_fremover(m, personal.i_dag(m.fagmiljo_id)) then
    raise exception 'Medarbeideren er ikke med i planleggingen fremover.' using errcode = '22023';
  end if;
  insert into personal.statusserier (fagmiljo_id, medarbeider_id, materialisert_til, laget_av, endret_av)
  values (m.fagmiljo_id, m.id, personal.seriehorisont(m.fagmiljo_id), bruker, bruker)
  returning * into s;
  perform set_config('personal.sammenslatt', '', true);
  s := personal.sett_seriedeler(s, nye, null, null, bort, k, meg);
  return jsonb_build_object('serie', personal.etter_serieskriving(s, '{}'));
end;
$$;

-- Som før (20261204140000_personal_statusserier.sql), med normaliseringen
-- etter endringen (`personal.etter_serieskriving`).
create or replace function public.personal_endre_statusserie(fagmiljo uuid, serie uuid, forventet_revisjon bigint, deler jsonb, kilde jsonb, utelat jsonb, unntak jsonb)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  r constant text := personal.krev_skrivetilgang(personal_endre_statusserie.fagmiljo, 'editOwnStatus');
  -- I tillegg funksjonen, med det samme svaret som for noe som ikke finnes.
  bruker constant uuid := intern.krev_funksjon('personal-gjentakelser', personal_endre_statusserie.fagmiljo);
  meg constant uuid := case when not personal.kan(r, 'editCalendar') then personal.meg(personal_endre_statusserie.fagmiljo, bruker) end;
  bort constant date[] := personal.les_utelat(utelat);
  onsket constant jsonb := personal.les_serieunntak(unntak);
  k constant jsonb := personal.les_kilde(kilde);
  gamle personal.statusseriedeler[];
  nye personal.statusseriedeler[];
  s personal.statusserier;
  m personal.medarbeidere;
begin
  if forventet_revisjon is null then
    raise exception 'Gjentakelsen har feil form.' using errcode = '22023';
  end if;
  perform personal.las_oppsett(personal_endre_statusserie.fagmiljo);
  select * into s from personal.statusserier x
  where x.id = personal_endre_statusserie.serie and x.fagmiljo_id = personal_endre_statusserie.fagmiljo
  for no key update;
  if not found then
    raise exception 'Ukjent gjentakelse.' using errcode = '22023';
  end if;
  if not personal.kan(r, 'editCalendar') and s.medarbeider_id is distinct from meg then
    raise exception 'Du kan bare endre dine egne statuser.' using errcode = '42501';
  end if;
  -- En utdatert revisjon avvises før delene prøves (de kan bygge på et annet
  -- oppsett); `sett_seriedeler` kontrollerer den igjen når dagene er låst.
  if personal.serierevisjon(s.id) is distinct from forventet_revisjon then
    raise exception 'Gjentakelsen er endret av en annen siden den ble hentet. Hent den på nytt.' using errcode = 'PT409';
  end if;
  select coalesce(array_agg(d order by d.fra), '{}') into gamle from personal.statusseriedeler d where d.serie_id = s.id;
  nye := personal.les_seriedeler(personal_endre_statusserie.fagmiljo, deler, gamle);
  select * into m from personal.medarbeidere x where x.id = s.medarbeider_id;
  if not personal.aktiv_fremover(m, personal.i_dag(m.fagmiljo_id))
     and exists (select 1 from unnest(nye) x where x.til is null or x.til >= personal.i_dag(m.fagmiljo_id)) then
    raise exception 'Medarbeideren er ikke med i planleggingen fremover.' using errcode = '22023';
  end if;
  perform set_config('personal.sammenslatt', '', true);
  s := personal.sett_seriedeler(s, nye, forventet_revisjon, onsket, bort, k, meg);
  return jsonb_build_object('serie', personal.etter_serieskriving(s, gamle));
end;
$$;

-- --- 7. Forløpet: den logiske perioden ----------------------------------------------

-- Datoene som spenn: sammenhengende dager, og dager med bare brodager imellom
-- som ikke selv er dager i perioden (`egne`). Som `somSpenn` i perioder.ts.
create function personal.datospenn(fagmiljo uuid, bro boolean, datoer date[], egne date[])
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  with x as (
    select d, lag(d) over (order by d) as f from (select distinct d from unnest(datoer) d) y
  ),
  y as (
    select x.d, sum(case
        when x.f is null then 1
        when x.d = x.f + 1 then 0
        when not exists (
          select 1 from generate_series(x.f + 1, x.d - 1, interval '1 day') g (z)
          where g.z::date = any (egne) or not personal.er_brodag(datospenn.fagmiljo, datospenn.bro, g.z::date)) then 0
        else 1 end) over (order by x.d) as nr
    from x
  )
  select jsonb_agg(jsonb_build_object('fra', z.a, 'til', z.b) order by z.a)
  from (select min(y.d) as a, max(y.d) as b from y group by y.nr) z
$$;

revoke all on function personal.datospenn(uuid, boolean, date[], date[]) from public, anon, authenticated, service_role;

-- Merknadene og klokkeslettene i forløpet `fra`–`til` (registreringene med
-- statusen der), hver med dagene den gjelder, sortert etter den første dagen.
-- En opplysning som gjelder hver dag, og er den eneste, gjelder hele
-- perioden. Som `opplysninger` i perioder.ts. Null uten noen.
create function personal.periodeopplysninger(fagmiljo uuid, bro boolean, medarbeider uuid, status text, fra date, til date)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  with d as (
    select o.dato, o.merknad,
      case when o.fra_min is not null then jsonb_build_object('start', o.fra_min, 'end', o.til_min) end as tid
    from personal.oppforinger o
    where o.medarbeider_id = periodeopplysninger.medarbeider and o.status_id = periodeopplysninger.status
      and o.dato between periodeopplysninger.fra and periodeopplysninger.til
  ),
  e as (
    select array_agg(d.dato order by d.dato) as datoer, count(*) as n, min(d.dato) as a, max(d.dato) as b from d
  ),
  v as (
    select 'merknader' as art, to_jsonb(d.merknad) as verdi, array_agg(d.dato order by d.dato) as datoer
    from d where d.merknad is not null group by d.merknad
    union all
    select 'tider', d.tid, array_agg(d.dato order by d.dato) from d where d.tid is not null group by d.tid
  ),
  s as (
    select v.art, v.verdi, v.datoer[1] as forst,
      case when cardinality(v.datoer) = e.n and count(*) over (partition by v.art) = 1
        then jsonb_build_array(jsonb_build_object('fra', e.a, 'til', e.b))
        else personal.datospenn(periodeopplysninger.fagmiljo, periodeopplysninger.bro, v.datoer, e.datoer) end as spenn
    from v cross join e
  )
  select jsonb_object_agg(x.art, x.liste)
  from (
    select s.art, jsonb_agg(jsonb_build_object('verdi', s.verdi, 'spenn', s.spenn) order by s.forst) as liste
    from s group by s.art
  ) x
$$;

revoke all on function personal.periodeopplysninger(uuid, boolean, uuid, text, date, date) from public, anon, authenticated, service_role;

-- Som før (20261209190000_personal_periodestatuser.sql), med forløpet som den
-- logiske perioden (#860 A, `forlopRundt` i forlop.ts): det går også over
-- eksplisitte unntak i serien til registreringen før eller etter (en dag med
-- en annen status eller ingen), og gir serien når hele forløpet er én
-- serieperiode, unntakene det går over, og de daterte merknadene og
-- klokkeslettene når det har flere dager.
create or replace function public.personal_forlop(fagmiljo uuid, fra date, til date)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  r constant text := personal.krev_tilgang(personal_forlop.fagmiljo, 'view');
  serier constant boolean := intern.funksjon_tilgjengelig('personal-gjentakelser', personal_forlop.fagmiljo);
  bro constant boolean := coalesce(((personal.gjeldende_oppsett(personal_forlop.fagmiljo)).regler -> 'periodsBridgeDaysOff') = 'true'::jsonb, false);
  start date;
  slutt date;
begin
  perform personal.krev_tidsrom(personal_forlop.fra, personal_forlop.til);
  start := greatest(date '2000-01-01', personal_forlop.fra - 400);
  slutt := least(date '2099-12-31', greatest(personal_forlop.til, personal.seriehorisont(personal_forlop.fagmiljo)) + 1);
  return coalesce((
    with n as (
      select x.medarbeider_id, x.status_id, x.dato, case when serier then x.serie end as serie,
        lag(x.dato) over w as forrige,
        lag(case when serier then x.serie end) over w as forrige_serie
      from personal.oppforinger x
      where x.fagmiljo_id = personal_forlop.fagmiljo and x.dato between start and slutt
      window w as (partition by x.medarbeider_id, x.status_id order by x.dato)
    ),
    -- Et nytt forløp der det er et hull, men ikke over tomme dager uten arbeid
    -- der periodene går over fridagene (#849), og ikke over unntak i serien
    -- til registreringen på en av sidene (#860).
    s as (
      select n.*,
        case
          when n.forrige is null then 1
          when n.forrige = n.dato - 1 then 0
          when (n.dato - n.forrige <= 10 or n.serie is not null or n.forrige_serie is not null)
            and personal.kjeden_bindes(personal_forlop.fagmiljo, n.medarbeider_id, bro, n.forrige, n.forrige_serie, n.dato, n.serie) then 0
          else 1
        end as ny
      from n
    ),
    o as (
      select s.*, sum(s.ny) over (partition by s.medarbeider_id, s.status_id order by s.dato) as gruppe
      from s
    ),
    f as (
      select o.medarbeider_id, o.status_id, min(o.dato) as fra, max(o.dato) as til, count(*) as antall,
        array_agg(o.dato order by o.dato) as datoer,
        case when count(o.serie) = count(*) and count(distinct o.serie) = 1 then (array_agg(o.serie))[1] end as serie,
        array_agg(distinct o.serie) filter (where o.serie is not null) as alle_serier
      from o
      group by o.medarbeider_id, o.status_id, o.gruppe
      having min(o.dato) <= personal_forlop.til and max(o.dato) >= personal_forlop.fra
    )
    -- Når forløpet når dagen serien er skrevet til, gir serien slutten: den siste
    -- forekomsten (`siste`) for en serie med slutt, ellers «inntil videre».
    select jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
        'medarbeider', f.medarbeider_id,
        'status', f.status_id,
        'fra', f.fra,
        'til', case when k.kant and k.siste > f.til then k.siste else f.til end,
        'apen', case when k.kant and k.siste is null then true end,
        'serie', f.serie,
        'unntak', (
          select jsonb_agg(distinct u.dato order by u.dato) from personal.statusserieunntak u
          where u.serie_id = any (f.alle_serier) and u.dato between f.fra and f.til and not u.dato = any (f.datoer)),
        'opplysninger', case when f.antall > 1 then
          personal.periodeopplysninger(personal_forlop.fagmiljo, bro, f.medarbeider_id, f.status_id, f.fra, f.til) end
      )) order by f.medarbeider_id, f.fra)
    from f
    left join lateral (
      select s.siste, true as kant
      from personal.oppforinger x
      join personal.statusserier s on s.id = x.serie
      where serier and x.fagmiljo_id = personal_forlop.fagmiljo and x.medarbeider_id = f.medarbeider_id and x.dato = f.til
        and f.til >= s.materialisert_til
    ) k on true
  ), '[]'::jsonb);
end;
$$;
