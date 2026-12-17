-- Flere statuser per medarbeider per dag, etappe B (#1028, docs/personal.md §6.5,
-- docs/personal-database.md «Kommandoene»): lagringen av hver registrering.
--
-- 1. `personal_endre_kalender` (og med kladden) tar også registreringsformen:
--    `oppforing` er registreringen som endres eller fjernes (med revisjonen),
--    eller null for en ny registrering ved siden av de andre samme dag. Uten
--    `oppforing` (celleformen, eldre versjoner av appen) gjelder endringen hele
--    dagen som før, og avvises med `PT409` når dagen har flere registreringer.
-- 2. Det som ellers står samme dag, fjernes aldri av seg selv i
--    registreringsformen: det som ikke kan kombineres med den nye statusen,
--    må fjernes med en egen endring, ellers avvises endringen (`22023`).
-- 3. Svaret har alle registreringene den dagen (`alle`) i visningsrekkefølgen,
--    og `oppforing` som før: registreringen endringen ga, eller dagens
--    hovedstatus.
-- 4. En medarbeider kan ikke svare på vaktvalget slik at en vakt
--    vaktplanansvarlig har satt opp samme dag, ikke godtas (`egen_sperre`).
--
-- Uten kombinasjoner i oppsettet har hver dag høyst én registrering, og alt er
-- som før.

-- --- Hjelperne ------------------------------------------------------------------------

-- Plassen statusen har i den visuelle prioriteten, som `displayRank`: lavere er viktigere.
create function personal.visningsrang(regler jsonb, status text)
returns integer
language sql
immutable
set search_path = ''
as $$
  select coalesce(
    (select (p.n - 1)::integer from jsonb_array_elements_text(coalesce(regler -> 'displayPriority', '[]'::jsonb)) with ordinality p (s, n)
     where p.s = coalesce(personal.statusdef(regler, visningsrang.status) ->> 'variantOf', visningsrang.status) limit 1),
    jsonb_array_length(coalesce(regler -> 'displayPriority', '[]'::jsonb)) + personal.katalogplass(regler, visningsrang.status))
$$;

-- Registreringene hos medarbeideren på datoen i visningsrekkefølgen, som
-- `byDisplayPriority`: prioriteten, hele dagen før klokkeslett, klokkeslettet, ID-en.
create function personal.cellens_ider(medarbeider uuid, dato date)
returns uuid[]
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(array_agg(o.id order by personal.visningsrang(personal.regler_for(o.fagmiljo_id, o.dato), o.status_id),
    o.fra_min is not null, o.fra_min, o.til_min, o.id::text), '{}')
  from personal.oppforinger o
  where o.medarbeider_id = cellens_ider.medarbeider and o.dato = cellens_ider.dato
$$;

-- Dagens hovedstatus: den viktigste registreringen (#1028, personal.md §6.5), eller null.
create function personal.hovedoppforing(medarbeider uuid, dato date)
returns personal.oppforinger
language sql
stable
security definer
set search_path = ''
as $$
  select * from personal.oppforinger o where o.id = (personal.cellens_ider(hovedoppforing.medarbeider, hovedoppforing.dato))[1]
$$;

-- Registreringene den dagen som JSON, i visningsrekkefølgen.
create function personal.cellens_oppforinger(medarbeider uuid, dato date, med_fritak boolean)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(jsonb_agg(personal.oppforing_json(o, cellens_oppforinger.med_fritak) order by u.n), '[]'::jsonb)
  from unnest(personal.cellens_ider(cellens_oppforinger.medarbeider, cellens_oppforinger.dato)) with ordinality u (id, n)
  join personal.oppforinger o on o.id = u.id
$$;

-- Registreringen en endring gjelder: i registreringsformen den med ID-en
-- (`PT409` når den er borte), en ny (null), og i celleformen den som har
-- statusen fra før, ellers dagens hovedstatus.
create function personal.endringens_rad(medarbeider uuid, dato date, e jsonb)
returns personal.oppforinger
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  o personal.oppforinger;
begin
  if e ? 'oppforing' then
    if jsonb_typeof(e -> 'oppforing') = 'null' then
      return null;
    end if;
    select * into o from personal.oppforinger x
    where x.id = (e ->> 'oppforing')::uuid and x.medarbeider_id = endringens_rad.medarbeider and x.dato = endringens_rad.dato;
    if not found then
      raise exception 'Kalenderen er endret av en annen siden den ble hentet. Hent den på nytt.' using errcode = 'PT409';
    end if;
    return o;
  end if;
  select * into o from personal.oppforinger x
  where x.medarbeider_id = endringens_rad.medarbeider and x.dato = endringens_rad.dato and x.status_id = e ->> 'status';
  if found then
    return o;
  end if;
  return personal.hovedoppforing(endringens_rad.medarbeider, endringens_rad.dato);
end;
$$;

-- Hver registrering høyst én gang i en endring, og en endring i celleformen
-- alene om dagen.
create function personal.krev_ulike_endringer(endringer jsonb)
returns void
language plpgsql
immutable
set search_path = ''
as $$
begin
  if exists (
    select 1 from jsonb_array_elements(endringer) x
    group by x ->> 'medarbeider', x ->> 'dato'
    having count(*) > 1 and bool_or(not x ? 'oppforing')
  ) then
    raise exception 'Samme celle er med flere ganger.' using errcode = '22023';
  end if;
  if exists (
    select 1 from jsonb_array_elements(endringer) x
    where x ->> 'oppforing' is not null
    group by x ->> 'oppforing'
    having count(*) > 1
  ) then
    raise exception 'Samme registrering er med flere ganger.' using errcode = '22023';
  end if;
end;
$$;

-- Det første bruddet på kombinasjonsreglene mellom registreringen og de andre
-- samme dag, med datoen; null når den kan stå der.
create function personal.kombinasjonsbrudd(oppforing uuid)
returns text
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  rad personal.oppforinger;
  regler jsonb;
  annen text;
  feil text[];
begin
  select * into rad from personal.oppforinger x where x.id = kombinasjonsbrudd.oppforing;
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
    return format('%s (%s).', coalesce(left(feil[1], -1), 'Statusene kan ikke kombineres'), rad.dato);
  end loop;
  return null;
end;
$$;

-- Utløseren bruker den samme kontrollen.
create or replace function personal.kontroller_kombinasjoner()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  feil constant text := personal.kombinasjonsbrudd(new.id);
begin
  if feil is not null then
    raise exception '%', feil using errcode = '23514';
  end if;
  return null;
end;
$$;

-- Bemanningen i en endring: registreringene endringen fjerner eller endrer,
-- telles ikke (i celleformen hele dagen hos medarbeideren), de nye telles.
create or replace function personal.statusbrudd(m personal.medarbeidere, dag date, status text, tid_ok boolean, merknad text, samme boolean, endringer jsonb)
returns text[]
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  regler constant jsonb := personal.regler_for(m.fagmiljo_id, dag);
  def constant jsonb := personal.statusdef(regler, status);
  navn constant text := personal.medarbeidernavn(m);
  brudd text[] := '{}';
  detaljer text[] := '{}';
  slag text;
  andre integer;
  tak integer;
  feil text;
begin
  if not personal.aktiv_paa(m, dag) then
    return array[format('%s var ikke registrert som medarbeider denne dagen.', navn)];
  end if;
  if def is null then
    return array['Ukjent status.'];
  end if;
  if (def -> 'active') is distinct from 'true'::jsonb then
    brudd := brudd || format('%s er utgått og kan ikke velges.', def ->> 'name');
  end if;
  if (def -> 'requiresQualification') = 'true'::jsonb and not personal.kvalifisert(m.id, status, dag) then
    brudd := brudd || format('%s er ikke kvalifisert for %s.', navn, lower(def ->> 'name'));
  end if;
  if (def -> 'present') = 'true'::jsonb then
    slag := personal.dagtype(regler, dag);
    if slag <> 'work' then
      brudd := brudd || format('%s gjelder arbeidsdager, og dagen er: %s.', def ->> 'name',
        case slag when 'holiday' then 'helligdag' when 'weekend' then 'helg' else 'ikke arbeidsdag' end);
    end if;
  end if;
  if not tid_ok then
    detaljer := detaljer || 'Klokkeslettene er ugyldige: «Til» må være etter «Fra».'::text;
  end if;
  feil := personal.merknadsfeil(merknad);
  if feil is not null then
    detaljer := detaljer || feil;
  end if;
  brudd := case when samme then detaljer else brudd || detaljer end;

  with endret as (
    select (x ->> 'medarbeider')::uuid as medarbeider, x ->> 'status' as status, x ? 'oppforing' as registrering, (x ->> 'oppforing')::uuid as oppforing
    from jsonb_array_elements(coalesce(endringer, '[]'::jsonb)) x
    where (x ->> 'dato')::date = dag
  )
  select count(*) into andre from (
    select o.medarbeider_id from personal.oppforinger o
    where o.fagmiljo_id = m.fagmiljo_id and o.dato = dag and o.status_id = statusbrudd.status and o.medarbeider_id <> m.id
      and not exists (select 1 from endret x where x.medarbeider = o.medarbeider_id and (not x.registrering or x.oppforing = o.id))
    union all
    select x.medarbeider from endret x where x.status = statusbrudd.status and x.medarbeider <> m.id
  ) y;
  if (def -> 'uniquePerDay') = 'true'::jsonb then
    if andre > 0 then
      brudd := brudd || format('%s er alt tildelt samme dag.', def ->> 'name');
    end if;
  elsif not samme then
    tak := personal.tak(regler, status, dag);
    if tak is not null and andre >= tak then
      brudd := brudd || case when tak = 0 then format('%s har ikke bemanningsbehov denne dagen.', def ->> 'name')
        else format('Alle %s plassene for %s er fylt samme dag.', tak, lower(def ->> 'name')) end;
    end if;
  end if;
  return brudd;
end;
$$;

create or replace function personal.endringsform(e jsonb)
returns boolean
language plpgsql
immutable
set search_path = ''
as $$
begin
  if jsonb_typeof(e) is distinct from 'object'
     or exists (select 1 from jsonb_object_keys(e) k where k not in ('medarbeider', 'dato', 'oppforing', 'revisjon', 'status', 'tid', 'merknad', 'laast', 'fritak', 'fritak_revisjon')) then
    return false;
  end if;
  -- Revisjonen og statusen må stå der, også som null: en manglende status
  -- skal ikke kunne leses som å fjerne registreringen.
  if not (e ? 'revisjon' and e ? 'status') then
    return false;
  end if;
  if jsonb_typeof(e -> 'medarbeider') is distinct from 'string'
     or (e ->> 'medarbeider') !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
     or personal.som_dato(case when jsonb_typeof(e -> 'dato') = 'string' then e ->> 'dato' end) is null then
    return false;
  end if;
  if coalesce(jsonb_typeof(e -> 'revisjon'), 'null') <> 'null' and not personal.er_heltall(e -> 'revisjon') then
    return false;
  end if;
  -- Registreringsformen (#1028): `oppforing` er registreringen som endres
  -- eller fjernes, med revisjonen, eller null for en ny registrering ved
  -- siden av de andre samme dag (med status, uten revisjon).
  if e ? 'oppforing' then
    if jsonb_typeof(e -> 'oppforing') = 'null' then
      if coalesce(jsonb_typeof(e -> 'revisjon'), 'null') <> 'null' or coalesce(jsonb_typeof(e -> 'status'), 'null') = 'null'
         or e ? 'fritak_revisjon' then
        return false;
      end if;
    elsif jsonb_typeof(e -> 'oppforing') is distinct from 'string'
       or (e ->> 'oppforing') !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
       or not personal.er_heltall(e -> 'revisjon') then
      return false;
    end if;
  end if;
  if coalesce(jsonb_typeof(e -> 'status'), 'null') not in ('null', 'string')
     or coalesce(jsonb_typeof(e -> 'merknad'), 'null') not in ('null', 'string')
     or coalesce(jsonb_typeof(e -> 'tid'), 'null') not in ('null', 'object') then
    return false;
  end if;
  -- Å fjerne en status har ingen merknad, tid, lås eller fritak (men kan verne fritaket den fjerner, `fritak_revisjon`).
  if coalesce(jsonb_typeof(e -> 'status'), 'null') = 'null'
     and (coalesce(jsonb_typeof(e -> 'tid'), jsonb_typeof(e -> 'merknad'), 'null') <> 'null' or e ? 'fritak' or e ? 'laast') then
    return false;
  end if;
  if jsonb_typeof(e -> 'tid') = 'object' then
    if exists (select 1 from jsonb_object_keys(e -> 'tid') k where k not in ('start', 'end'))
       or jsonb_typeof(e -> 'tid' -> 'start') is distinct from 'number'
       or jsonb_typeof(e -> 'tid' -> 'end') is distinct from 'number' then
      return false;
    end if;
  end if;
  -- Låsen og fritaket er ja eller nei, og fritaksrevisjonen et heltall.
  if (e ? 'laast' and jsonb_typeof(e -> 'laast') is distinct from 'boolean')
     or (e ? 'fritak' and jsonb_typeof(e -> 'fritak') is distinct from 'boolean')
     or (e ? 'fritak_revisjon' and not personal.er_heltall(e -> 'fritak_revisjon')) then
    return false;
  end if;
  return true;
end;
$$;

create or replace function personal.egen_sperre(m personal.medarbeidere, dag date, gammel personal.oppforinger, e jsonb, meg uuid, i_dag date)
returns text
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  regler jsonb;
  oppgave text;
  vakt text;
  ny_status constant text := e ->> 'status';
  nytt_innhold constant boolean := ny_status is distinct from gammel.status_id
    or ((e -> 'tid' ->> 'start')::numeric, (e -> 'tid' ->> 'end')::numeric, personal.merknad(e ->> 'merknad'))
      is distinct from (gammel.fra_min, gammel.til_min, gammel.merknad);
begin
  if not nytt_innhold then
    return null;
  end if;
  if meg is null or m.id <> meg then
    return 'Du kan bare endre dine egne statuser.';
  end if;
  if dag < i_dag then
    return 'Tidligere dager rettes av vaktplanansvarlig.';
  end if;
  regler := personal.regler_for(m.fagmiljo_id, dag);
  if gammel.id is not null and personal.fordeles(regler, gammel.status_id) then
    oppgave := personal.oppgavenavn(regler, gammel.status_id);
    if oppgave is not null then
      return format('Du er satt opp som %s denne dagen. Endringer går via vaktplanansvarlig.', lower(oppgave));
    end if;
    return 'Du har en publisert vakt denne dagen. Bytte av vakt går via vaktplanansvarlig.';
  end if;
  if ny_status is not null and personal.fordeles(regler, ny_status) then
    oppgave := personal.oppgavenavn(regler, ny_status);
    if oppgave is not null then
      return format('%s fordeles av vaktplanansvarlig.', oppgave);
    end if;
    return 'Vakter fordeles av vaktplanansvarlig.';
  end if;
  -- En vakt vaktplanansvarlig har satt opp, kan ikke undergraves av et svar på
  -- vaktvalget samme dag (#1028): svaret må godta vakten.
  if ny_status is not null and personal.statusdef(regler, ny_status) ? 'acceptsDuties' then
    select personal.statusdef(regler, x.status_id) ->> 'name' into vakt
    from personal.oppforinger x
    where x.medarbeider_id = m.id and x.dato = dag and x.id is distinct from gammel.id
      and personal.fordeles(regler, x.status_id) and personal.oppgavenavn(regler, x.status_id) is null
      and not coalesce(personal.statusdef(regler, ny_status) -> 'acceptsDuties', '[]'::jsonb) ? x.status_id
    order by x.status_id
    limit 1;
    if vakt is not null then
      return format('Du har %s denne dagen. Svar at du kan ha den, eller ta det med vaktplanansvarlig.', lower(vakt));
    end if;
  end if;
  -- Låsen hører til planleggerne: den samme registreringen med ny tid eller
  -- merknad beholder den, og det kan bare de.
  if gammel.laast and ny_status = gammel.status_id then
    return 'Bare vaktplanansvarlige kan gjøre denne endringen.';
  end if;
  return null;
end;
$$;

create function personal.skriv_kalender_rader(fagmiljo uuid, endringer jsonb)
returns uuid[]
language plpgsql
security definer
set search_path = ''
as $$
declare
  e jsonb;
  nr integer;
  m personal.medarbeidere;
  dag date;
  ny_status text;
  gammel personal.oppforinger;
  ny_merknad text;
  brudd text[];
  ny_id uuid;
  ider uuid[] := '{}';
  feil text;
begin
  -- Publisert omfang står til transaksjonen er ferdig (en publisering eller
  -- tilbaketrekking venter, `personal.kontroller_publisert` leser det).
  perform 1 from personal.vaktplaner v where v.fagmiljo_id = skriv_kalender_rader.fagmiljo for share;
  for e, nr in select x, n from jsonb_array_elements(endringer) with ordinality y (x, n) loop
    ny_status := e ->> 'status';
    continue when ny_status is null;
    select * into m from personal.medarbeidere x where x.id = (e ->> 'medarbeider')::uuid and x.fagmiljo_id = skriv_kalender_rader.fagmiljo;
    dag := (e ->> 'dato')::date;
    gammel := personal.endringens_rad(m.id, dag, e);
    brudd := personal.statusbrudd(m, dag, ny_status, personal.gyldig_tid(e -> 'tid'), e ->> 'merknad',
      gammel.status_id is not distinct from ny_status, endringer);
    if cardinality(brudd) > 0 then
      raise exception '%', array_to_string(brudd, ' ')
        using errcode = '22023', detail = jsonb_build_object('endring', nr, 'medarbeider', m.id, 'dato', dag)::text;
    end if;
  end loop;

  -- Det som fjernes, før det som legges inn, så en ny registrering ikke
  -- prøves mot en som går ut i samme endring.
  for e, nr in
    select x, n from jsonb_array_elements(endringer) with ordinality y (x, n)
    order by (x ->> 'dato')::date, (x ->> 'medarbeider')::uuid, (x ->> 'status') is not null, n
  loop
    dag := (e ->> 'dato')::date;
    ny_status := e ->> 'status';
    select * into m from personal.medarbeidere x where x.id = (e ->> 'medarbeider')::uuid and x.fagmiljo_id = skriv_kalender_rader.fagmiljo;
    gammel := personal.endringens_rad(m.id, dag, e);
    -- Celleformen (uten `oppforing`) gjelder hele dagen: det som ellers står der, fjernes.
    if not e ? 'oppforing' then
      delete from personal.oppforinger o where o.medarbeider_id = m.id and o.dato = dag and o.id is distinct from gammel.id;
    end if;
    if ny_status is null then
      delete from personal.oppforinger o where o.id = gammel.id;
      continue;
    end if;
    ny_merknad := personal.merknad(e ->> 'merknad');
    if gammel.id is null then
      insert into personal.oppforinger (fagmiljo_id, medarbeider_id, dato, status_id, fra_min, til_min, merknad, laast, regelversjon)
      values (m.fagmiljo_id, m.id, dag, ny_status, (e -> 'tid' ->> 'start')::smallint, (e -> 'tid' ->> 'end')::smallint, ny_merknad,
        coalesce((e ->> 'laast')::boolean, false), (personal.oppsett_for(m.fagmiljo_id, dag)).versjon)
      returning id into ny_id;
    elsif gammel.status_id = ny_status then
      update personal.oppforinger o
      set fra_min = (e -> 'tid' ->> 'start')::smallint, til_min = (e -> 'tid' ->> 'end')::smallint, merknad = ny_merknad,
        laast = coalesce((e ->> 'laast')::boolean, gammel.laast)
      where o.id = gammel.id
      returning id into ny_id;
    else
      update personal.oppforinger o
      set id = gen_random_uuid(), status_id = ny_status,
        fra_min = (e -> 'tid' ->> 'start')::smallint, til_min = (e -> 'tid' ->> 'end')::smallint, merknad = ny_merknad,
        laast = coalesce((e ->> 'laast')::boolean, false), fritak = false, regelversjon = (personal.oppsett_for(m.fagmiljo_id, dag)).versjon
      where o.id = gammel.id
      returning id into ny_id;
    end if;
    if e ? 'fritak' then
      update personal.oppforinger o set fritak = (e -> 'fritak')::boolean
      where o.id = ny_id and o.fritak is distinct from (e -> 'fritak')::boolean;
    end if;
    ider[nr] := ny_id;
  end loop;

  -- Statusene samme dag kan kombineres (#1028), med en melding til endringen;
  -- utløseren `oppforinger_kombinasjoner` holder det samme for alle veier inn.
  for nr in select n from generate_subscripts(ider, 1) n where ider[n] is not null order by n loop
    feil := personal.kombinasjonsbrudd(ider[nr]);
    if feil is not null then
      raise exception '%', feil
        using errcode = '22023', detail = jsonb_build_object('endring', nr, 'medarbeider', (endringer -> (nr - 1)) ->> 'medarbeider', 'dato', (endringer -> (nr - 1)) ->> 'dato')::text;
    end if;
  end loop;
  return ider;
end;
$$;

-- Som før, for publiseringen og tilbaketrekkingen (celleformen).
create or replace function personal.skriv_kalender(fagmiljo uuid, endringer jsonb)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform personal.skriv_kalender_rader(skriv_kalender.fagmiljo, skriv_kalender.endringer);
end;
$$;

create or replace function public.personal_endre_kalender(fagmiljo uuid, endringer jsonb)
returns jsonb
language plpgsql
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
  ider uuid[];
begin
  if jsonb_typeof(endringer) is distinct from 'array' or jsonb_array_length(endringer) not between 1 and 500 then
    raise exception 'Endringene må være en liste med 1–500 endringer.' using errcode = '22023';
  end if;
  for e, nr in select x, n from jsonb_array_elements(endringer) with ordinality y (x, n) loop
    if not personal.endringsform(e) then
      raise exception 'Endring % har feil form.', nr using errcode = '22023', detail = jsonb_build_object('endring', nr)::text;
    end if;
  end loop;
  perform personal.krev_ulike_endringer(endringer);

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
    perform 1 from personal.oppforinger o where o.medarbeider_id = m.id and o.dato = dag for update;
    -- Celleformen fra en eldre versjon av appen ser bare én status; med flere
    -- samme dag (#1028) må kalenderen hentes på nytt.
    if not e ? 'oppforing' and (select count(*) from personal.oppforinger o where o.medarbeider_id = m.id and o.dato = dag) > 1 then
      raise exception 'Dagen har flere statuser. Last inn siden på nytt for å endre dem.'
        using errcode = 'PT409', detail = jsonb_build_object('endring', nr)::text;
    end if;
    gammel := personal.endringens_rad(m.id, dag, e);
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

  ider := personal.skriv_kalender_rader(personal_endre_kalender.fagmiljo, endringer);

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

  -- Hver endring med cellen etterpå: `oppforing` er registreringen endringen
  -- ga (i celleformen dagens hovedstatus), `alle` alle registreringene den dagen
  -- i visningsrekkefølgen (#1028).
  return jsonb_build_object('oppforinger', (
    select jsonb_agg(jsonb_build_object(
      'medarbeider', (x ->> 'medarbeider')::uuid,
      'dato', (x ->> 'dato')::date,
      'oppforing', (
        select personal.oppforing_json(o, personal.kan(r, 'manageExemption')) from personal.oppforinger o
        where case when x ? 'oppforing' then o.id = ider[n]
          else o.id = (personal.hovedoppforing((x ->> 'medarbeider')::uuid, (x ->> 'dato')::date)).id end
      ),
      'alle', personal.cellens_oppforinger((x ->> 'medarbeider')::uuid, (x ->> 'dato')::date, personal.kan(r, 'manageExemption'))
    ) order by n)
    from jsonb_array_elements(endringer || ekstra) with ordinality y (x, n)
  ));
end;
$$;

create or replace function public.personal_endre_kalender_med_kladd(fagmiljo uuid, endringer jsonb, kladd_ut jsonb, kladd_inn jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  f constant uuid := personal_endre_kalender_med_kladd.fagmiljo;
  i_dag date;
  kladd personal.kladder;
  e jsonb;
  nr integer;
  inn jsonb;
  svar jsonb;
  -- Cellene der det andre ser, endres; bare der kan kladdceller tas ut.
  synlig jsonb;
begin
  perform personal.krev_skrivetilgang(f, 'editCalendar');
  if jsonb_typeof(endringer) is distinct from 'array' or jsonb_array_length(endringer) not between 1 and 500 then
    raise exception 'Endringene må være en liste med 1–500 endringer.' using errcode = '22023';
  end if;
  for e, nr in select x, n from jsonb_array_elements(endringer) with ordinality y (x, n) loop
    if not personal.endringsform(e) then
      raise exception 'Endring % har feil form.', nr using errcode = '22023', detail = jsonb_build_object('endring', nr)::text;
    end if;
  end loop;
  if jsonb_typeof(kladd_ut) is distinct from 'array' or jsonb_typeof(kladd_inn) is distinct from 'array'
     or jsonb_array_length(kladd_ut) > 500 or jsonb_array_length(kladd_inn) > 500 then
    raise exception 'Kladdcellene må være lister med høyst 500 celler.' using errcode = '22023';
  end if;
  for e, nr in select x, n from jsonb_array_elements(kladd_ut) with ordinality y (x, n) loop
    if jsonb_typeof(e) is distinct from 'object' or not personal.er_heltall(e -> 'revisjon')
       or exists (select 1 from jsonb_object_keys(e) k where k not in ('medarbeider', 'dato', 'revisjon'))
       or not personal.endringsform(jsonb_build_object('medarbeider', e -> 'medarbeider', 'dato', e -> 'dato', 'revisjon', null, 'status', null)) then
      raise exception 'Kladdcelle % har feil form.', nr using errcode = '22023', detail = jsonb_build_object('kladdcelle', nr)::text;
    end if;
  end loop;
  for e, nr in select x, n from jsonb_array_elements(kladd_inn) with ordinality y (x, n) loop
    if jsonb_typeof(e) is distinct from 'object'
       or not personal.endringsform(jsonb_build_object('medarbeider', e -> 'medarbeider', 'dato', e -> 'dato', 'revisjon', null, 'status', null)) then
      raise exception 'Kladdcelle % har feil form.', nr using errcode = '22023', detail = jsonb_build_object('kladdcelle', nr)::text;
    end if;
  end loop;
  -- Kladdcellene hører til cellene som endres.
  if exists (
    select 1 from jsonb_array_elements(kladd_ut || kladd_inn) u
    where not exists (
      select 1 from jsonb_array_elements(endringer) x
      where (x ->> 'medarbeider')::uuid = (u ->> 'medarbeider')::uuid and (x ->> 'dato')::date = (u ->> 'dato')::date
    )
  ) then
    raise exception 'Kladdcellene må være i cellene som endres.' using errcode = '22023';
  end if;

  perform personal.las_oppsett(f);
  perform personal.las_dag(f, s.d)
  from (select distinct (x ->> 'dato')::date as d from jsonb_array_elements(endringer) x order by 1) s;
  perform personal.las_kladd(f);
  i_dag := personal.i_dag(f);
  select * into kladd from personal.kladder k where k.fagmiljo_id = f;

  select coalesce(jsonb_agg(x), '[]') into synlig
  from jsonb_array_elements(endringer) x
  where personal.synlig_endring(personal.endringens_rad((x ->> 'medarbeider')::uuid, (x ->> 'dato')::date, x), x);

  -- Kladdcellene fra i dag i cellene der det andre ser, endres, er nøyaktig dem endringen tar ut, med revisjonene
  -- som ble vist. Et fritak alene tar ingenting ut av kladden (K-TIL-7).
  if exists (
    select 1 from personal.kladdceller c
    join jsonb_array_elements(synlig) x on c.medarbeider_id = (x ->> 'medarbeider')::uuid and c.dato = (x ->> 'dato')::date
    where c.kladd_id = kladd.id and c.dato >= i_dag
      and not exists (
        select 1 from jsonb_array_elements(kladd_ut) u
        where (u ->> 'medarbeider')::uuid = c.medarbeider_id and (u ->> 'dato')::date = c.dato and (u ->> 'revisjon')::bigint = c.revisjon
      )
  ) or exists (
    select 1 from jsonb_array_elements(kladd_ut) u
    where not exists (
      select 1 from personal.kladdceller c
      join jsonb_array_elements(synlig) x on c.medarbeider_id = (x ->> 'medarbeider')::uuid and c.dato = (x ->> 'dato')::date
      where c.kladd_id = kladd.id and c.medarbeider_id = (u ->> 'medarbeider')::uuid and c.dato = (u ->> 'dato')::date
        and c.revisjon = (u ->> 'revisjon')::bigint
    )
  ) then
    raise exception 'Kladden er endret av en annen siden den ble hentet. Hent den på nytt.' using errcode = 'PT409';
  end if;

  if jsonb_array_length(kladd_ut) > 0 then
    delete from personal.kladdceller c using jsonb_array_elements(kladd_ut) u
    where c.kladd_id = kladd.id and c.medarbeider_id = (u ->> 'medarbeider')::uuid and c.dato = (u ->> 'dato')::date;
    perform personal.etter_kladdendring(kladd.id);
  end if;

  svar := public.personal_endre_kalender(f, endringer);

  if jsonb_array_length(kladd_inn) > 0 then
    -- Uten `erstatter_revisjon` bygger kladdcellen på den operative cellen slik endringen etterlot den.
    select jsonb_agg(
      case when x ? 'erstatter_revisjon' or x ? 'fjern' then x
      else x || jsonb_build_object('erstatter_revisjon', (personal.hovedoppforing((x ->> 'medarbeider')::uuid, (x ->> 'dato')::date)).revisjon) end
      order by n)
    into inn
    from jsonb_array_elements(kladd_inn) with ordinality y (x, n);
    perform public.personal_endre_kladd(f, inn);
  end if;

  return svar || jsonb_build_object('kladd', personal.kladd_json(f));
end;
$$;

revoke all on function personal.visningsrang(jsonb, text) from public, anon, authenticated, service_role;
revoke all on function personal.cellens_ider(uuid, date) from public, anon, authenticated, service_role;
revoke all on function personal.hovedoppforing(uuid, date) from public, anon, authenticated, service_role;
revoke all on function personal.cellens_oppforinger(uuid, date, boolean) from public, anon, authenticated, service_role;
revoke all on function personal.endringens_rad(uuid, date, jsonb) from public, anon, authenticated, service_role;
revoke all on function personal.krev_ulike_endringer(jsonb) from public, anon, authenticated, service_role;
revoke all on function personal.kombinasjonsbrudd(uuid) from public, anon, authenticated, service_role;
revoke all on function personal.skriv_kalender_rader(uuid, jsonb) from public, anon, authenticated, service_role;
