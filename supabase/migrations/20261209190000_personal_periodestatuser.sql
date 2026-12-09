-- Personal: periodene tar med helgene også før i dag, og Opplæring og
-- Forskning kan være perioder (#849, Peders oppfølging av #843 9.12;
-- docs/personal-aktiviteter.md §14).
--
-- Migrasjonen gjør fire ting:
--
-- 1. `personal.oppsettfeil` godtar `period` på alle statuser som kan gjentas
--    (ikke én per dag, ikke fremhevet og ikke bemannet), også tilstedeværelse
--    som Opplæring, som `validateRules` i commands.ts. Ellers uendret fra
--    20261209140000_personal_fravaersperioder.sql.
-- 2. `personal.gjor_om_til_perioder` gjør det samme som før, men også bakover:
--    serier og like enkeltregistreringer på rad som sluttet før i dag, blir
--    perioder, og datoene en periode mangler fra starten (helgene der
--    periodene går over fridagene), skrives også før i dag. En opptatt dato
--    hoppes over, som ved utvidelsen. Ulikt innhold slås fortsatt aldri
--    sammen, og ingen registrering slettes eller endres utenom koblingen til
--    serien. En periode som alt har den faste formen og ingen manglende
--    datoer, får ingen ny revisjon.
-- 3. `public.personal_forlop`: der periodene går over fridagene, fortsetter
--    et forløp over dager uten arbeid som er tomme for medarbeideren (en
--    periode med Opplæring, som bare gjelder arbeidsdager, over helgen).
-- 4. Hvert fagmiljø med et oppsett der Opplæring eller Forskning finnes uten
--    `period`, får en ny versjon fra i dag med `period: fixed` på dem (som
--    standardkatalogen, catalog.ts), der statusen kan gjentas. Så gjøres
--    periodene om (2) der `personal-gjentakelser` er på eller i utprøving,
--    også i fagmiljøer uten nytt oppsett (helgene bakover).
--
-- Tilbakeføring: en ny versjon av oppsettet uten feltene. Omgjøringen rulles
-- ikke tilbake av seg selv, men sletter ingenting: periodene endres og
-- avsluttes som andre gjentakelser, og revisjonssporet har seriene slik de
-- var.

-- --- 1. Oppsettet ------------------------------------------------------------------

-- Som før (20261209140000_personal_fravaersperioder.sql), med `period` på alle
-- statuser som kan gjentas.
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

  -- Perioder (#843, #849), som `validateRules`: bare for statuser som kan
  -- gjentas (ikke én per dag, ikke fremhevet og ikke bemannet), også
  -- tilstedeværelse som Opplæring.
  for s in select value from jsonb_array_elements(regler -> 'statuses') loop
    if s ? 'period' and (
      (s -> 'uniquePerDay') = 'true'::jsonb or (s -> 'highlighted') = 'true'::jsonb
      or exists (select 1 from jsonb_array_elements(regler -> 'staffing') x where x ->> 'statusId' = s ->> 'id')
    ) then
      feil := feil || format('«%s» kan ikke registreres som periode: bare statuser som kan gjentas.', s ->> 'name');
    end if;
  end loop;

  return array(select distinct f from unnest(feil) f order by f);
end;
$$;


-- --- 2. Gjøre om til perioder, også bakover ---------------------------------------

-- Som før (20261209140000_personal_fravaersperioder.sql), men uten grensen ved
-- i dag (Peder 9.12, #849):
--
-- 1. En serie der hver del gjentas hver dag (eller hver uke alle
--    arbeidsdagene, der `periodsBridgeDaysOff` er på), med det samme
--    innholdet og uten hull mellom delene, får én del i periodens faste form,
--    også når den sluttet før i dag. Datoene den mangler fra starten til dit
--    den er skrevet (helgene), skrives, også før i dag; en opptatt dato
--    hoppes over.
-- 2. Enkeltregistreringer med nøyaktig det samme innholdet på påfølgende
--    dager, minst to, blir én periode med registreringene som forekomster,
--    også før i dag. Med `periodsBridgeDaysOff` binder også tomme fridager
--    sammen, og de skrives inn i perioden.
--
-- Gir antallet perioder som er laget, gjort om eller fylt ut. Bare for
-- migrasjonene og testene.
create or replace function personal.gjor_om_til_perioder(fagmiljo uuid)
returns integer
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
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
  for_ bigint;
  antall integer := 0;
begin
  if regler is null then
    return 0;
  end if;
  perform set_config('personal.serieoperasjon', 'ja', true);

  -- 1. Seriene som er perioder i praksis.
  for s in
    select * from personal.statusserier x
    where x.fagmiljo_id = gjor_om_til_perioder.fagmiljo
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
    -- Den faste formen, så de manglende datoene fra starten (helgene også før i dag).
    if not (d.regel = daglig and d.anker = d.fra and d.til is not distinct from til
      and (select count(*) from personal.statusseriedeler x where x.serie_id = s.id) = 1) then
      delete from personal.statusseriedeler x where x.serie_id = s.id;
      insert into personal.statusseriedeler (serie_id, fra, til, anker, status_id, fra_min, til_min, merknad, regel)
      values (s.id, d.fra, til, d.fra, d.status_id, d.fra_min, d.til_min, d.merknad, daglig);
      update personal.statusserier x set siste = personal.seriens_siste(s.id), materialisert_til = horisont, endret_kl = now()
      where x.id = s.id
      returning * into s;
      for_ := -1;
    else
      for_ := (select count(*) from personal.oppforinger o where o.serie = s.id)
        + (select count(*) from personal.statusserieunntak u where u.serie_id = s.id);
    end if;
    perform personal.las_seriedager(s, d.fra, s.materialisert_til);
    perform personal.skriv_statusserie(s, d.fra, s.materialisert_til, '{}', true, null, null, '{}');
    if for_ <> (select count(*) from personal.oppforinger o where o.serie = s.id)
      + (select count(*) from personal.statusserieunntak u where u.serie_id = s.id) then
      perform personal.ny_serierevisjon(s.id, 'endring');
      antall := antall + 1;
    end if;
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
    having count(*) >= 2
    order by l.medarbeider_id, min(l.dato)
  loop
    insert into personal.statusserier (fagmiljo_id, medarbeider_id, materialisert_til, siste)
    values (gjor_om_til_perioder.fagmiljo, r.medarbeider_id, horisont, r.til)
    returning * into s;
    insert into personal.statusseriedeler (serie_id, fra, til, anker, status_id, fra_min, til_min, merknad, regel)
    values (s.id, r.fra, r.til, r.fra, r.status_id, r.fra_min, r.til_min, r.merknad, daglig);
    update personal.oppforinger o set serie = s.id where o.id = any (r.ider);
    perform personal.las_seriedager(s, r.fra, horisont);
    perform personal.skriv_statusserie(s, r.fra, horisont, '{}', true, null, null, '{}');
    perform personal.ny_serierevisjon(s.id, 'endring');
    antall := antall + 1;
  end loop;
  return antall;
end;
$$;

revoke all on function personal.gjor_om_til_perioder(uuid) from public, anon, authenticated, service_role;

-- --- 3. Forløpene over helgene ------------------------------------------------------

-- Som før (20261209140000_personal_fravaersperioder.sql), og der periodene går
-- over fridagene (`periodsBridgeDaysOff`), fortsetter et forløp over dager uten
-- arbeid som er tomme for medarbeideren: Opplæring, som bare gjelder
-- arbeidsdager, i to uker er ett forløp (#849), som `forlopRundt` i appen.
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
      select x.medarbeider_id, x.status_id, x.dato,
        lag(x.dato) over (partition by x.medarbeider_id, x.status_id order by x.dato) as forrige
      from personal.oppforinger x
      where x.fagmiljo_id = personal_forlop.fagmiljo and x.dato between start and slutt
    ),
    -- Et nytt forløp der det er et hull, men ikke over tomme dager uten arbeid
    -- der periodene går over fridagene (#849, `broDag` i forlop.ts).
    s as (
      select n.*,
        case
          when n.forrige = n.dato - 1 then 0
          when bro and n.dato - n.forrige <= 10 and not exists (
            select 1 from generate_series(n.forrige + 1, n.dato - 1, interval '1 day') g (x)
            where personal.dagtype(personal.regler_for(personal_forlop.fagmiljo, g.x::date), g.x::date) = 'work'
              or exists (select 1 from personal.oppforinger o2 where o2.medarbeider_id = n.medarbeider_id and o2.dato = g.x::date)
          ) then 0
          else 1
        end as ny
      from n
    ),
    o as (
      select s.medarbeider_id, s.status_id, s.dato,
        sum(s.ny) over (partition by s.medarbeider_id, s.status_id order by s.dato) as gruppe
      from s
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


-- --- 4. Opplæring og Forskning, og omgjøringen i hvert fagmiljø ------------------

do $periodestatuser$
declare
  f record;
  forrige personal.oppsett;
  regler jsonb;
  feil text[];
  arter constant jsonb := '{"opplaering": "fixed", "forskning": "fixed"}';
begin
  for f in
    select distinct o.fagmiljo_id as id
    from personal.oppsett o
    order by 1
  loop
    forrige := personal.gjeldende_oppsett(f.id);
    continue when forrige.versjon is null;
    regler := jsonb_set(forrige.regler, '{statuses}', (
      select jsonb_agg(case
          when arter ? (s ->> 'id') and not s ? 'period' and personal.kan_gjentas(forrige.regler, s ->> 'id')
            then s || jsonb_build_object('period', arter ->> (s ->> 'id'))
          else s
        end order by n)
      from jsonb_array_elements(forrige.regler -> 'statuses') with ordinality x (s, n)
    ));
    if regler is distinct from forrige.regler then
      feil := personal.oppsettfeil(regler);
      if cardinality(feil) > 0 then
        raise exception 'Oppsettet for fagmiljøet % kan ikke få periodene: %', f.id, array_to_string(feil, ' ') using errcode = '22023';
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
$periodestatuser$;
