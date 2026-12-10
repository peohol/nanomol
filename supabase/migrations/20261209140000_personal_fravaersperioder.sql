-- Personal: fraværsperioder og sammenhengende statuser (#843,
-- docs/personal-aktiviteter.md §14, docs/personal-database.md,
-- «Fraværsperioder og forløp»).
--
-- En fraværsperiode er en gjentakende status (personal-aktiviteter.md
-- §9.3–9.4) med regelen «hver dag» og en til-dato eller uten slutt. Lagringen,
-- unntakene, konfliktene, angre og materialiseringen er de samme som for
-- andre gjentakelser, så migrasjonen endrer ingen kommando for seriene. Den
-- gjør fem ting:
--
-- 1. `personal.oppsettformfeil` godtar det valgfrie feltet `period` på en
--    status (`fixed`: med til-dato, `open`: også på ubestemt tid) og
--    `periodsBridgeDaysOff` i reglene (periodene går over dagene uten
--    arbeid), som `StatusDefinition` og `RuleSet` i types.ts. Ellers uendret
--    fra 20261201160000_personal_fast_bemanning.sql. `personal.oppsettfeil`
--    godtar `period` bare for fravær som kan gjentas (som `validateRules`).
-- 2. `personal.gjor_om_til_perioder(fagmiljo)`: serier som i praksis er
--    perioder (hver dag, eller alle arbeidsdager der periodene går over
--    fridagene, med likt innhold og uten hull) får den faste formen, og minst
--    to like enkeltregistreringer på rad (samme status, klokkeslett og
--    merknad) som varer til i dag eller senere, blir én periode. Ulikt
--    innhold slås aldri sammen. Ingenting før i dag skrives om, ingen
--    registrering slettes, og statuser fra aktiviteter, låste registreringer
--    og registreringer i en serie fra før er ikke med.
-- 3. Hvert fagmiljø med et oppsett der Borte, Ferie eller Ønske om fri finnes
--    uten feltet, får en ny versjon fra i dag med `period` på dem: Borte
--    `open`, Ferie og Ønske om fri `fixed`, som i standardkatalogen
--    (catalog.ts). En status som ikke kan gjentas der, får ikke feltet. OUS
--    Klinisk farmakologi (der ingen jobber i helgen) og Sandkasse får
--    `periodsBridgeDaysOff`. Der `personal-gjentakelser` er på eller i
--    utprøving, kjøres omgjøringen (2).
-- 4. `public.personal_forlop(fagmiljo, fra, til)`: forløpene av samme status
--    på påfølgende dager som berører tidsrommet, med den faktiske starten og
--    slutten også utenfor det, og om forløpet fortsetter på ubestemt tid (den
--    siste dagen er en forekomst av en serie uten slutt). Lesing med rollen
--    `view`, som `personal_kalender`: bare den operative kalenderen. Når
--    forløpet når dit en serie er skrevet, gir serien slutten.
-- 5. `public.personal_gjenopprett_serieforekomst` godtar også datoer som ble
--    valgt bort eller hoppet over («Fjern unntak» i en periode).
--
-- Tilbakeføring: en ny versjon av oppsettet uten feltene, og en migrasjon som
-- fjerner funksjonene. Omgjøringen (2) rulles ikke tilbake av seg selv, men
-- sletter ingenting: periodene endres og avsluttes som andre gjentakelser,
-- og revisjonssporet har seriene slik de var.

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
    -- Fraværsperioder (#843): et kjent valg (om statusen kan være en periode,
    -- avgjør `personal.oppsettfeil`).
    if x ? 'period' and (x ->> 'period') is distinct from 'fixed' and (x ->> 'period') is distinct from 'open' then
      feil := feil || format('«%s» har ukjent periodevalg.', x ->> 'name');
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

-- Som før (20261127210000_personal_grunnmur.sql), med om en status kan være
-- en periode til slutt.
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

  -- Fraværsperioder (#843), som `validateRules`: bare for fravær som kan
  -- gjentas (ikke til stede, ikke én per dag, ikke fremhevet og ikke bemannet).
  for s in select value from jsonb_array_elements(regler -> 'statuses') loop
    if s ? 'period' and (
      (s -> 'present') = 'true'::jsonb or (s -> 'uniquePerDay') = 'true'::jsonb or (s -> 'highlighted') = 'true'::jsonb
      or exists (select 1 from jsonb_array_elements(regler -> 'staffing') x where x ->> 'statusId' = s ->> 'id')
    ) then
      feil := feil || format('«%s» kan ikke registreres som periode: bare fravær som kan gjentas.', s ->> 'name');
    end if;
  end loop;

  return array(select distinct f from unnest(feil) f order by f);
end;
$$;

-- --- 2. Gjøre om til perioder ----------------------------------------------------------

-- Gjør om det som i praksis er fraværsperioder i fagmiljøet, til perioder
-- (#843, Peders tillegg 9.12): etter oppsettet som gjelder nå, for statusene
-- som kan være perioder (`period`), fra i dag og fremover.
--
-- 1. En serie der hver del gjentas hver dag (eller hver uke alle
--    arbeidsdagene, der `periodsBridgeDaysOff` er på), med det samme
--    innholdet og uten hull mellom delene, får én del i periodens faste form:
--    «hver dag» fra den første dagen til den siste forekomsten (uten slutt
--    bare for en status som tillater ubestemt tid). Unntakene står; datoene
--    som nå kommer med (helgene), skrives fra i dag som ved utvidelsen, og en
--    opptatt dato hoppes over.
-- 2. Enkeltregistreringer med nøyaktig det samme innholdet (status,
--    klokkeslett og merknad; ikke låst, ikke fra en aktivitet, ikke i en
--    serie) på påfølgende dager, minst to, som varer til i dag eller senere,
--    blir én periode med registreringene som forekomster. Med
--    `periodsBridgeDaysOff` binder også dager som ikke er arbeidsdager og er
--    tomme for medarbeideren, sammen (helgen mellom to uker med Ferie). Ulikt
--    innhold slås aldri sammen.
--
-- Gir antallet perioder som er laget eller gjort om. Ingen registrering
-- slettes eller endres utenom koblingen til serien, og ingenting før i dag
-- skrives. Bare for migrasjonen og testene.
create function personal.gjor_om_til_perioder(fagmiljo uuid)
returns integer
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  i_dag constant date := personal.i_dag(gjor_om_til_perioder.fagmiljo);
  horisont constant date := personal.seriehorisont(gjor_om_til_perioder.fagmiljo);
  regler constant jsonb := (personal.gjeldende_oppsett(gjor_om_til_perioder.fagmiljo)).regler;
  over_fridager constant boolean := coalesce((regler -> 'periodsBridgeDaysOff') = 'true'::jsonb, false);
  arbeidsdager constant jsonb := (
    select coalesce(jsonb_agg(w.n order by w.n), '[]'::jsonb)
    from jsonb_array_elements(personal.arbeidskalender(regler) -> 'weekdays') with ordinality w (v, n)
    where w.v = 'true'::jsonb
  );
  daglig constant jsonb := '{"frekvens": "dag", "intervall": 1, "slutt": {"type": "aldri"}}';
  s personal.statusserier;
  d personal.statusseriedeler;
  r record;
  til date;
  art text;
  antall integer := 0;
begin
  if regler is null then
    return 0;
  end if;
  perform set_config('personal.serieoperasjon', 'ja', true);

  -- 1. Seriene som er perioder i praksis.
  for s in
    select * from personal.statusserier x
    where x.fagmiljo_id = gjor_om_til_perioder.fagmiljo and (x.siste is null or x.siste >= i_dag)
    order by x.id
    for update
  loop
    select * into d from personal.statusseriedeler x where x.serie_id = s.id order by x.fra limit 1;
    continue when not found;
    art := personal.statusdef(regler, d.status_id) ->> 'period';
    continue when art is null or not personal.kan_gjentas(regler, d.status_id);
    continue when exists (
      select 1 from personal.statusseriedeler x
      where x.serie_id = s.id and (
        (x.status_id, x.fra_min, x.til_min, x.merknad) is distinct from (d.status_id, d.fra_min, d.til_min, d.merknad)
        or (x.regel ->> 'intervall') is distinct from '1'
        or not (x.regel ->> 'frekvens' = 'dag' or (over_fridager and x.regel ->> 'frekvens' = 'uke' and x.regel -> 'ukedager' = arbeidsdager))
      )
    );
    continue when exists (
      select 1 from (
        select x.fra, lag(x.til) over (order by x.fra) as forrige, row_number() over (order by x.fra) as n
        from personal.statusseriedeler x where x.serie_id = s.id
      ) y
      where y.n > 1 and (y.forrige is null or y.fra <> y.forrige + 1)
    );
    til := personal.seriens_siste(s.id);
    continue when til is null and art <> 'open';
    -- Alt i den faste formen.
    continue when d.regel = daglig and d.anker = d.fra and d.til is not distinct from til
      and (select count(*) from personal.statusseriedeler x where x.serie_id = s.id) = 1;
    delete from personal.statusseriedeler x where x.serie_id = s.id;
    insert into personal.statusseriedeler (serie_id, fra, til, anker, status_id, fra_min, til_min, merknad, regel)
    values (s.id, d.fra, til, d.fra, d.status_id, d.fra_min, d.til_min, d.merknad, daglig);
    update personal.statusserier x set siste = personal.seriens_siste(s.id), materialisert_til = horisont, endret_kl = now()
    where x.id = s.id
    returning * into s;
    perform personal.las_seriedager(s, i_dag, horisont);
    perform personal.skriv_statusserie(s, i_dag, horisont, '{}', true, null, null, '{}');
    perform personal.ny_serierevisjon(s.id, 'endring');
    antall := antall + 1;
  end loop;

  -- 2. Like enkeltregistreringer på rad.
  for r in
    with kandidat as (
      select o.id, o.medarbeider_id, o.dato, o.status_id, o.fra_min, o.til_min, o.merknad
      from personal.oppforinger o
      join personal.medarbeidere m on m.id = o.medarbeider_id
      where o.fagmiljo_id = gjor_om_til_perioder.fagmiljo
        and o.serie is null and o.aktivitet_rot is null and not o.laast
        and (personal.statusdef(regler, o.status_id) ->> 'period') is not null
        and personal.kan_gjentas(regler, o.status_id)
        and personal.aktiv_fremover(m, i_dag)
    ),
    naboer as (
      select k.*, lag(k.dato) over w as forrige
      from kandidat k
      window w as (partition by k.medarbeider_id, k.status_id, k.fra_min, k.til_min, k.merknad order by k.dato)
    ),
    starter as (
      select n.*,
        case
          when n.forrige = n.dato - 1 then 0
          -- Bare fridager imellom, alle uten registrering for medarbeideren.
          when over_fridager and n.dato - n.forrige <= 10 and not exists (
            select 1 from generate_series(n.forrige + 1, n.dato - 1, interval '1 day') g (x)
            where personal.dagtype(personal.regler_for(gjor_om_til_perioder.fagmiljo, g.x::date), g.x::date) = 'work'
              or exists (select 1 from personal.oppforinger o2 where o2.medarbeider_id = n.medarbeider_id and o2.dato = g.x::date)
          ) then 0
          else 1
        end as ny
      from naboer n
    ),
    lop as (
      select st.*, sum(st.ny) over (
        partition by st.medarbeider_id, st.status_id, st.fra_min, st.til_min, st.merknad order by st.dato
      ) as nr
      from starter st
    )
    select l.medarbeider_id, l.status_id, l.fra_min, l.til_min, l.merknad, min(l.dato) as fra, max(l.dato) as til,
      array_agg(l.id order by l.dato) as ider
    from lop l
    group by l.medarbeider_id, l.status_id, l.fra_min, l.til_min, l.merknad, l.nr
    having count(*) >= 2 and max(l.dato) >= i_dag
    order by l.medarbeider_id, min(l.dato)
  loop
    insert into personal.statusserier (fagmiljo_id, medarbeider_id, materialisert_til, siste)
    values (gjor_om_til_perioder.fagmiljo, r.medarbeider_id, horisont, r.til)
    returning * into s;
    insert into personal.statusseriedeler (serie_id, fra, til, anker, status_id, fra_min, til_min, merknad, regel)
    values (s.id, r.fra, r.til, r.fra, r.status_id, r.fra_min, r.til_min, r.merknad, daglig);
    update personal.oppforinger o set serie = s.id where o.id = any (r.ider);
    perform personal.las_seriedager(s, i_dag, horisont);
    perform personal.skriv_statusserie(s, i_dag, horisont, '{}', true, null, null, '{}');
    perform personal.ny_serierevisjon(s.id, 'endring');
    antall := antall + 1;
  end loop;
  return antall;
end;
$$;

revoke all on function personal.gjor_om_til_perioder(uuid) from public, anon, authenticated, service_role;

-- --- 3. Oppsettet og omgjøringen i hvert fagmiljø --------------------------------------

-- Hvert fagmiljø med et oppsett der Borte, Ferie eller Ønske om fri finnes
-- uten `period`, får en ny versjon fra i dag med feltet: Borte `open`, Ferie
-- og Ønske om fri `fixed`, som standardkatalogen (catalog.ts); en status som
-- ikke kan gjentas der, får det ikke. OUS Klinisk farmakologi (og Sandkasse,
-- som speiler piloten) får `periodsBridgeDaysOff`: der jobber ingen i helgen,
-- så alle hverdager er det samme som alle dager (Peder 9.12). Så gjøres
-- periodene om (`personal.gjor_om_til_perioder`) der gjentakelsene ikke er av.
do $fravaersperioder$
declare
  f record;
  forrige personal.oppsett;
  regler jsonb;
  feil text[];
  arter constant jsonb := '{"borte": "open", "ferie": "fixed", "onske-fri": "fixed"}';
begin
  for f in
    select distinct o.fagmiljo_id as id, m.nokkel
    from personal.oppsett o
    left join public.fagmiljoer m on m.id = o.fagmiljo_id
    order by 1
  loop
    forrige := personal.gjeldende_oppsett(f.id);
    continue when forrige.versjon is null;
    regler := jsonb_set(forrige.regler, '{statuses}', (
      select jsonb_agg(case
          when arter ? (s ->> 'id') and not s ? 'period' and personal.kan_gjentas(forrige.regler, s ->> 'id')
            and (s -> 'present') is distinct from 'true'::jsonb
            then s || jsonb_build_object('period', arter ->> (s ->> 'id'))
          else s
        end order by n)
      from jsonb_array_elements(forrige.regler -> 'statuses') with ordinality x (s, n)
    ));
    if f.nokkel in ('ous-klinisk-farmakologi', 'sandkasse') then
      regler := regler || '{"periodsBridgeDaysOff": true}'::jsonb;
    end if;
    if regler is distinct from forrige.regler then
      feil := personal.oppsettfeil(regler);
      if cardinality(feil) > 0 then
        raise exception 'Oppsettet for fagmiljøet % kan ikke få fraværsperioder: %', f.id, array_to_string(feil, ' ') using errcode = '22023';
      end if;
      insert into personal.oppsett (fagmiljo_id, versjon, gjelder_fra, tidssone, arbeidsaar_start, skjul_helg, regler)
      values (f.id, forrige.versjon + 1, greatest(personal.i_dag(f.id), forrige.gjelder_fra), forrige.tidssone,
        forrige.arbeidsaar_start, forrige.skjul_helg, regler);
    end if;
    if intern.funksjonstilstand('personal-gjentakelser', f.id) in ('på', 'utprøving') then
      perform personal.gjor_om_til_perioder(f.id);
    end if;
  end loop;
end;
$fravaersperioder$;

-- --- 4. Forløpene ----------------------------------------------------------------------

-- Forløpene som berører tidsrommet: påfølgende kalenderdager med den samme
-- statusen for den samme medarbeideren (uansett om dagene kommer fra en
-- periode, en gjentakelse eller enkeltregistreringer). Starten og slutten
-- letes opp høyst 400 dager utenfor tidsrommet og til dagen seriene er skrevet
-- til. Når forløpet når dit en serie er skrevet, gir serien slutten: dens
-- siste forekomst (`siste`) når den har slutt, og ellers `apen` (inntil
-- videre). Bare med funksjonen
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
    -- Når forløpet når dagen serien er skrevet til, gir serien slutten: den siste
    -- forekomsten (`siste`) for en serie med slutt, ellers «inntil videre».
    select jsonb_agg(jsonb_build_object(
        'medarbeider', f.medarbeider_id,
        'status', f.status_id,
        'fra', f.fra,
        'til', case when k.kant and k.siste > f.til then k.siste else f.til end
      ) || case when k.kant and k.siste is null then '{"apen": true}'::jsonb else '{}'::jsonb end
      order by f.medarbeider_id, f.fra)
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

comment on function public.personal_forlop(uuid, date, date) is
  'Forløpene av samme status på påfølgende dager som berører tidsrommet, med start, slutt og om de fortsetter på ubestemt tid (#843, docs/personal-database.md).';

revoke all on function public.personal_forlop(uuid, date, date) from public, anon;
grant execute on function public.personal_forlop(uuid, date, date) to authenticated;

-- --- 5. «Fjern unntak» ------------------------------------------------------------------

-- «Fjern unntak» i en fraværsperiode (#843) knytter en dato til serien igjen
-- også når den ble valgt bort ved lagringen (`utelatt`) eller hoppet over ved
-- utvidelsen (`hoppet_over`), ikke bare etter «Bare denne» (`slettet`,
-- `endret`). Cellen har da alt fått seriens innhold med en vanlig endring, med
-- de vanlige kontrollene; funksjonen kontrollerer fortsatt revisjonen, datoen
-- og at innholdet er seriens. Ellers uendret fra
-- 20261204140000_personal_statusserier.sql.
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
  select * into o from personal.oppforinger x where x.medarbeider_id = s.medarbeider_id and x.dato = personal_gjenopprett_serieforekomst.dato;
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
      'oppforing', personal.oppforing_json(o, personal.kan(r, 'manageExemption')))),
    'serie', personal.statusserie_json(s));
end;
$$;

comment on function public.personal_gjenopprett_serieforekomst(uuid, uuid, date, bigint) is
  'Angre av «Bare denne» og «Fjern unntak» i en fraværsperiode: knytter en registrering med seriens innhold til serien igjen, uttrykkelig og med revisjonen (docs/personal-aktiviteter.md §9.4 og §14).';
