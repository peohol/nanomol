-- Personalkalenderen P3, serverdelen (#631, docs/personal.md §8.4, §8.7 og
-- §8.11, docs/personal-database.md).
--
-- 1. **Egne statuser** (B15, B15b, B16, K-TIL-6): den nye handlingen
--    `editOwnStatus` (`permissions.ts`) har alle rollene. Kalenderendringene
--    krever den, og en rolle uten `editCalendar` får reglene i `own.ts`
--    håndhevet her, med de samme meldingene (`personal.egen_sperre`): bare
--    egen medarbeider (`personal.meg`), bare fra i dag i fagmiljøet, ikke på
--    en dag med egen vakt, ikke en vakt, og ikke låsen. Fritaket ses ikke av
--    kollegaen og avgjør derfor ingenting (K-TIL-4). Planleggerne er som før.
-- 2. **Bytte samme dag** (A-STA-02): plassene og «én per dag» vurderes etter
--    kalenderen slik hele endringen etterlater den, så to kan bytte vakter
--    samme dag i én endring. Etter endringen har fortsatt ingen to den samme
--    vakten, og ingen oppgave flere enn plassene. Fortsatt alt eller
--    ingenting.
-- 3. **Dørklokken** (personal.md §8.7, «Sanntid»): `public.personal_klokker`
--    har én rad per fagmiljø og måned, og én for grunnlaget (`maned` tom),
--    uten innhold. Utløsere ringer den når det kollegaene ser i kalenderen,
--    eller grunnlaget, endres. Bare den som har kalenderen i fagmiljøet, får
--    hendelsene. Et fritak alene ringer ikke den raden (A-FRI-04), men en egen
--    rad for måneden (`slag = 'fritak'`), som bare de som kan gi vaktfritak i
--    fagmiljøet, ser, så en annen administrator får det i sanntid (A-FRI-06).
--    De andre får ingen hendelse. Fritaksradene ringes når transaksjonen
--    avsluttes, etter alle de vanlige radene, så de to slagene alltid låses i
--    samme rekkefølge (ingen vranglås mellom uavhengige endringer).
-- 4. **Vaktikonene**: Vakt 1 og Vakt 2 får sine egne ikoner i Sandkasse
--    (`shield-1` og `shield-2`, som `defaultRuleSet()`), med en ny versjon av
--    oppsettet som gjelder fra i dag.
--
-- Ingen personalopplysninger: dørklokken har bare fagmiljøet, måneden og
-- tidspunktet.
--
-- Tilbakeføring: en ny migrasjon som setter `personal.kan`,
-- `personal.statusbrudd` og `public.personal_endre_kalender` tilbake til
-- `20261127210000_personal_grunnmur.sql`, `20261128050000_personal_medarbeidere.sql`
-- og `20261127220000_personal_kalender.sql`, fjerner utløserne `*_klokke_*`,
-- tar `public.personal_klokker` ut av publikasjonen og fjerner den og de nye
-- funksjonene (også `public.mine_fritaksfagmiljoer`) og `personal.fritaksringer`.
-- Vaktikonene står (en ny versjon av oppsettet kan sette dem tilbake).

-- --- 1. Handlingene ---------------------------------------------------------------

-- Som `MATRIX` i `permissions.ts` (uten demooperasjonen `resetDemo`); en test
-- holder dem like.
create or replace function personal.kan(rolle text, handling text)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select coalesce(kan.handling = any (case kan.rolle
    when 'reader' then array['view', 'editOwnStatus']
    when 'planner' then array['view', 'editOwnStatus', 'editCalendar', 'editPeople', 'editDutyShare']
    when 'localAdmin' then array['view', 'editOwnStatus', 'editCalendar', 'editPeople', 'editDutyShare', 'editRules', 'manageExemption', 'managePlanners']
  end), false)
$$;

-- --- Egne statuser (own.ts) ----------------------------------------------------------

-- Fordeles statusen i reglene, altså har den et bemanningsbehov minst én
-- ukedag (`allocatedStatusIds`)?
create function personal.fordeles(regler jsonb, status text)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select personal.statusdef(regler, status) is not null and exists (
    select 1 from jsonb_array_elements(regler -> 'staffing') r
    where r ->> 'statusId' = fordeles.status
      and exists (select 1 from jsonb_array_elements(r -> 'perWeekday') n where jsonb_typeof(n) = 'number' and (n #>> '{}')::numeric > 0)
  )
$$;

-- Hvorfor medarbeideren `meg` ikke kan gjøre endringen `e` i cellen selv, med
-- teksten fra `OWN_BLOCK` i own.ts, eller null (`ownChangeBlocker` for én
-- celle): en annens celle, en tidligere dag, en dag med egen vakt, en ny vakt,
-- og en låst registrering. En endring som ikke endrer noe, sperres ikke, som
-- der. `gammel` er cellen før endringen, låst. Fritaket ser ikke kollegaen, så
-- det avgjør ingenting her: en ny merknad beholder det, og en ny status eller
-- å fjerne statusen er en vanlig egen endring.
create function personal.egen_sperre(m personal.medarbeidere, dag date, gammel personal.oppforinger, e jsonb, meg uuid, i_dag date)
returns text
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  regler jsonb;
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
    return 'Du har en publisert vakt denne dagen. Bytte av vakt går via vaktplanansvarlig.';
  end if;
  if ny_status is not null and personal.fordeles(regler, ny_status) then
    return 'Vakter fordeles av vaktplanansvarlig.';
  end if;
  -- Låsen hører til planleggerne: den samme registreringen med ny tid eller
  -- merknad beholder den, og det kan bare de.
  if gammel.laast and ny_status = gammel.status_id then
    return 'Bare vaktplanansvarlige kan gjøre denne endringen.';
  end if;
  return null;
end;
$$;

-- --- 2. Bruddene etter hele endringen ---------------------------------------------------

-- Som før (`planSet`), men plassene og «én per dag» telles i kalenderen slik
-- `endringer` (lista til `personal_endre_kalender`) etterlater den: de andre
-- med statusen på dagen, med cellene i endringen etter endringen. Så kan to
-- bytte vakter samme dag i én endring, mens to som får den samme vakten,
-- avvises.
create function personal.statusbrudd(m personal.medarbeidere, dag date, status text, tid_ok boolean, merknad text, samme boolean, endringer jsonb)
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
    select (x ->> 'medarbeider')::uuid as medarbeider, x ->> 'status' as status
    from jsonb_array_elements(coalesce(endringer, '[]'::jsonb)) x
    where (x ->> 'dato')::date = dag
  )
  select count(*) into andre from (
    select o.medarbeider_id from personal.oppforinger o
    where o.fagmiljo_id = m.fagmiljo_id and o.dato = dag and o.status_id = statusbrudd.status and o.medarbeider_id <> m.id
      and not exists (select 1 from endret x where x.medarbeider = o.medarbeider_id)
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

-- Én endring for seg, mot kalenderen slik den er.
create or replace function personal.statusbrudd(m personal.medarbeidere, dag date, status text, tid_ok boolean, merknad text, samme boolean)
returns text[]
language sql
stable
security definer
set search_path = ''
as $$
  select personal.statusbrudd(m, dag, status, tid_ok, merknad, samme, '[]'::jsonb)
$$;

-- Formen på en endring, som før, og med det administrative vaktfritaket i
-- samme endring (`fritak`), så en status og fritaket lagres sammen eller ikke i
-- det hele tatt, og med fritaksrevisjonen som ble hentet (`fritak_revisjon`).
create or replace function personal.endringsform(e jsonb)
returns boolean
language plpgsql
immutable
set search_path = ''
as $$
begin
  if jsonb_typeof(e) is distinct from 'object'
     or exists (select 1 from jsonb_object_keys(e) k where k not in ('medarbeider', 'dato', 'revisjon', 'status', 'tid', 'merknad', 'fritak', 'fritak_revisjon')) then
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
  if coalesce(jsonb_typeof(e -> 'status'), 'null') not in ('null', 'string')
     or coalesce(jsonb_typeof(e -> 'merknad'), 'null') not in ('null', 'string')
     or coalesce(jsonb_typeof(e -> 'tid'), 'null') not in ('null', 'object') then
    return false;
  end if;
  -- Å fjerne en status har ingen merknad, tid eller fritak (men kan verne fritaket den fjerner, `fritak_revisjon`).
  if coalesce(jsonb_typeof(e -> 'status'), 'null') = 'null'
     and (coalesce(jsonb_typeof(e -> 'tid'), jsonb_typeof(e -> 'merknad'), 'null') <> 'null' or e ? 'fritak') then
    return false;
  end if;
  if jsonb_typeof(e -> 'tid') = 'object' then
    if exists (select 1 from jsonb_object_keys(e -> 'tid') k where k not in ('start', 'end'))
       or jsonb_typeof(e -> 'tid' -> 'start') is distinct from 'number'
       or jsonb_typeof(e -> 'tid' -> 'end') is distinct from 'number' then
      return false;
    end if;
  end if;
  -- Fritaket er ja eller nei, og fritaksrevisjonen et heltall.
  if (e ? 'fritak' and jsonb_typeof(e -> 'fritak') is distinct from 'boolean')
     or (e ? 'fritak_revisjon' and not personal.er_heltall(e -> 'fritak_revisjon')) then
    return false;
  end if;
  return true;
end;
$$;

-- Endringer i kalenderen, lagret samlet eller ikke i det hele tatt (K-DAT-2),
-- som før, med det P3 legger til:
--
-- - Kalenderen krever `editOwnStatus`. Uten `editCalendar` gjelder reglene for
--   egne statuser for hver celle (`personal.egen_sperre`, 42501 med meldingen
--   fra own.ts), etter revisjonene, så en celle som er endret imens, gir
--   konflikt (`PT409`) som for alle andre.
-- - Alle endringene vurderes før noe lagres, med plassene etter hele endringen
--   (`personal.statusbrudd` med lista), så rekkefølgen i lista ikke avgjør
--   noe. Cellene lagres så i fast rekkefølge (dato, medarbeider), så
--   dørklokkene ringes i samme rekkefølge av alle og ingen venter i ring.
-- - Det administrative vaktfritaket kan stå i samme endring (`fritak`), bare
--   med `manageExemption` og bare for en status som kan ha det. Statusen og
--   fritaket lagres i samme transaksjon, også når angre gjenoppretter en
--   status med fritak.
-- - `fritak_revisjon` er fritaksrevisjonen den som kan gi vaktfritak, hentet
--   for registreringen som står i cellen. Er den endret siden (et fritak gitt
--   eller fjernet, som ikke endrer den ordinære revisjonen), avvises hele
--   endringen (`PT409`), også en ny merknad eller tid, og når registreringen
--   fjernes eller får en annen status, så en foreldet endring eller en
--   angring av den aldri sletter eller gjenoppretter et fritak. For den
--   samme registreringen med et endret fritak er den påkrevd. En ny
--   registrering har ingen (22023), og uten `manageExemption` er den ikke
--   tillatt (42501): de andre ser ikke fritaket og får ingen konflikt av det.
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
  ny_status text;
  gammel personal.oppforinger;
  ny_merknad text;
  brudd text[];
  sperre text;
begin
  -- Formen på alle endringene først.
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

  -- Oppsettet låses delt og datoene i fast rekkefølge, før radene, så ingen
  -- kommandoer venter på hverandre i ring, og reglene ikke endres underveis.
  perform personal.las_oppsett(personal_endre_kalender.fagmiljo);
  perform personal.las_dag(personal_endre_kalender.fagmiljo, s.d)
  from (select distinct (x ->> 'dato')::date as d from jsonb_array_elements(endringer) x order by 1) s;
  if egne then
    meg := personal.meg(personal_endre_kalender.fagmiljo, (select auth.uid()));
    i_dag := personal.i_dag(personal_endre_kalender.fagmiljo);
  end if;

  -- Så revisjonene: alle cellene må være slik de var da de ble hentet. Uten
  -- `editCalendar` også reglene for egne statuser.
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
    if (e ? 'fritak' or e ? 'fritak_revisjon') and not personal.kan(r, 'manageExemption') then
      raise exception 'Bare lokal administrator kan gi vaktfritak.'
        using errcode = '42501', detail = jsonb_build_object('endring', nr, 'medarbeider', m.id, 'dato', dag)::text;
    end if;
    if e ? 'fritak_revisjon' and gammel.id is null then
      raise exception 'Endring % har feil form.', nr using errcode = '22023', detail = jsonb_build_object('endring', nr)::text;
    end if;
    -- Fritaket som ble hentet, er fortsatt det som står: også når registreringen fjernes eller erstattes.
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
  end loop;

  -- Kalenderreglene for hver endring, med plassene slik hele endringen
  -- etterlater dagen.
  for e, nr in select x, n from jsonb_array_elements(endringer) with ordinality y (x, n) loop
    ny_status := e ->> 'status';
    continue when ny_status is null;
    select * into m from personal.medarbeidere x where x.id = (e ->> 'medarbeider')::uuid;
    dag := (e ->> 'dato')::date;
    select * into gammel from personal.oppforinger o where o.medarbeider_id = m.id and o.dato = dag;
    brudd := personal.statusbrudd(m, dag, ny_status, personal.gyldig_tid(e -> 'tid'), e ->> 'merknad',
      gammel.status_id is not distinct from ny_status, endringer);
    if cardinality(brudd) > 0 then
      raise exception '%', array_to_string(brudd, ' ')
        using errcode = '22023', detail = jsonb_build_object('endring', nr, 'medarbeider', m.id, 'dato', dag)::text;
    end if;
  end loop;

  -- Så lagres alt, i fast rekkefølge. Grensene for dagen kontrolleres igjen
  -- ved slutten av transaksjonen (`personal.kontroller_bemanning`).
  for e in select x from jsonb_array_elements(endringer) x order by (x ->> 'dato')::date, (x ->> 'medarbeider')::uuid loop
    dag := (e ->> 'dato')::date;
    ny_status := e ->> 'status';
    select * into m from personal.medarbeidere x where x.id = (e ->> 'medarbeider')::uuid;
    select * into gammel from personal.oppforinger o where o.medarbeider_id = m.id and o.dato = dag;
    if ny_status is null then
      delete from personal.oppforinger o where o.id = gammel.id;
      continue;
    end if;
    ny_merknad := personal.merknad(e ->> 'merknad');
    if gammel.id is null then
      insert into personal.oppforinger (fagmiljo_id, medarbeider_id, dato, status_id, fra_min, til_min, merknad, regelversjon)
      values (m.fagmiljo_id, m.id, dag, ny_status, (e -> 'tid' ->> 'start')::smallint, (e -> 'tid' ->> 'end')::smallint, ny_merknad,
        (personal.oppsett_for(m.fagmiljo_id, dag)).versjon);
    elsif gammel.status_id = ny_status then
      update personal.oppforinger o
      set fra_min = (e -> 'tid' ->> 'start')::smallint, til_min = (e -> 'tid' ->> 'end')::smallint, merknad = ny_merknad
      where o.id = gammel.id;
    else
      -- En ny status er en ny registrering, uten låsen og fritaket til den forrige (`entryFromPlan`).
      update personal.oppforinger o
      set id = gen_random_uuid(), status_id = ny_status,
        fra_min = (e -> 'tid' ->> 'start')::smallint, til_min = (e -> 'tid' ->> 'end')::smallint, merknad = ny_merknad,
        laast = false, fritak = false, regelversjon = (personal.oppsett_for(m.fagmiljo_id, dag)).versjon
      where o.id = gammel.id;
    end if;
    -- Fritaket til slutt, på registreringen slik den nå er (en ny status får
    -- aldri fritaket til den forrige, `personal.for_oppforing`).
    if e ? 'fritak' then
      update personal.oppforinger o set fritak = (e -> 'fritak')::boolean
      where o.medarbeider_id = m.id and o.dato = dag and o.fritak is distinct from (e -> 'fritak')::boolean;
    end if;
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
    from jsonb_array_elements(endringer) with ordinality y (x, n)
  ));
end;
$$;

comment on function public.personal_endre_kalender(uuid, jsonb) is
  'Endringer i personalkalenderen, kontrollert mot rollen, egne statuser, kalenderreglene og revisjonene og lagret samlet (docs/personal-database.md).';

-- --- 3. Dørklokken -----------------------------------------------------------------

-- Én rad per fagmiljø og måned (`maned` er den første dagen i måneden), og én
-- for grunnlaget (`maned` tom: oppsettet, medarbeiderne og innstillingene,
-- de vaktplanansvarlige). Ingen innhold: den som har kalenderen åpen, henter
-- måneden eller grunnlaget på nytt (src/personal/kalender/Kalenderdata.tsx).
-- `slag` er `kalender` for det alle med kalenderen ser, og `fritak` for et
-- fritak alene, som bare de som kan gi vaktfritak i fagmiljøet, ser. Klienten
-- abonnerer på tabellen én gang og får det rollen gir. Skrives bare av
-- utløserne.
create table public.personal_klokker (
  -- Ugjennomsiktig nøkkel, ingen teller: en stigende id ville telle også fritaksradene og
  -- forsøkene som ender i en ringing av en eksisterende rad (`on conflict`), og røpe dem.
  id uuid primary key default gen_random_uuid(),
  fagmiljo_id uuid not null references public.fagmiljoer (id),
  maned date,
  slag text not null default 'kalender',
  siste_endring timestamptz not null default now(),
  constraint personal_klokker_omfang unique nulls not distinct (fagmiljo_id, maned, slag),
  constraint personal_klokker_maned check (maned is null or extract(day from maned) = 1),
  constraint personal_klokker_slag check (slag in ('kalender', 'fritak') and (maned is not null or slag = 'kalender'))
);

comment on table public.personal_klokker is
  'Dørklokken sanntiden lytter på for personalkalenderen: én rad per fagmiljø og måned, og én for grunnlaget, uten innhold; fritaksradene bare for dem som kan gi vaktfritak. Skrives av utløserne. Se docs/personal-database.md.';

alter table public.personal_klokker enable row level security;
revoke all on public.personal_klokker from anon, authenticated;
grant select on public.personal_klokker to authenticated;

-- Fagmiljøene der den innloggede nå kan gi vaktfritak (`manageExemption`, med
-- «Vis som»), for fritaksradene i dørklokken. Vurderes for hver hendelse, så
-- den som mister rollen, får ingen flere.
create function public.mine_fritaksfagmiljoer()
returns uuid[]
language sql
stable
security definer
set search_path = ''
as $$
  select case
    when not intern.har_aktivt_medlemskap((select auth.uid())) then '{}'::uuid[]
    else coalesce((
      select array_agg(f order by f)
      from unnest(public.mine_fagmiljoer_med_funksjon('personal')) f
      where personal.kan(personal.rolle(f, (select auth.uid())), 'manageExemption')
    ), '{}'::uuid[])
  end
$$;

comment on function public.mine_fritaksfagmiljoer() is
  'Fagmiljøene der den innloggede kan gi administrativt vaktfritak i personalkalenderen, for dørklokkens fritaksrader (docs/personal-database.md).';

create policy "Den som har kalenderen, ser dørklokken" on public.personal_klokker
for select
to authenticated
using (
  fagmiljo_id = any ((select public.mine_fagmiljoer_med_funksjon('personal'))::uuid[])
  and (slag = 'kalender' or fagmiljo_id = any ((select public.mine_fritaksfagmiljoer())::uuid[]))
);

-- Som på de andre tabellene nettleseren når (P2.0, 20261114103000).
create policy aktivt_medlemskap on public.personal_klokker as restrictive for all to authenticated
using ((select public.har_aktivt_medlemskap()))
with check ((select public.har_aktivt_medlemskap()));

-- Ringer for hvert par (fagmiljø, måned) én gang, i fast rekkefølge, så to
-- transaksjoner som ringer de samme, ikke venter på hverandre i hver sin ende.
-- `maneder` tom eller kortere: grunnlaget (null). Én transaksjon ringer hver
-- rad bare én gang, så en stor endring gir én hendelse per måned.
create function personal.ring_klokker(fagmiljoer uuid[], maneder date[], slag text default 'kalender')
returns void
language sql
security definer
set search_path = ''
as $$
  insert into public.personal_klokker as k (fagmiljo_id, maned, slag)
  select distinct x.f, date_trunc('month', x.m)::date, ring_klokker.slag
  from unnest(coalesce(ring_klokker.fagmiljoer, '{}'::uuid[]), coalesce(ring_klokker.maneder, '{}'::date[])) x (f, m)
  where x.f is not null
  order by 1, 2 nulls first
  on conflict on constraint personal_klokker_omfang do update
  set siste_endring = now()
  where k.xmin <> pg_current_xact_id()::xid
$$;

-- Fritaksradene ringes først når transaksjonen avsluttes. Låserekkefølgen er da
-- den samme for alle: de vanlige radene underveis, i stigende måned (cellene
-- lagres i stigende dato), og så fritaksradene samlet, sortert, ved slutten.
-- En transaksjon som venter på en fritaksrad, holder alle sine vanlige rader og
-- venter ikke på flere, og en som venter på en vanlig rad, holder ingen
-- fritaksrad, så to uavhengige endringer i samme måned venter på hverandre i
-- stedet for å gi vranglås (40P01), også når den ene endrer bare fritaket og
-- den andre det de andre ser, i én eller flere kommandoer. Et fritak låser
-- heller aldri den vanlige raden, så kolleger merker ikke noe til det.
-- Tabellen holder månedene som skal ringes, per transaksjon; den tømmes ved
-- slutten (og forsvinner med en avbrutt transaksjon).
create table personal.fritaksringer (
  transaksjon xid8 not null default pg_current_xact_id(),
  fagmiljo_id uuid not null,
  maned date not null,
  primary key (transaksjon, fagmiljo_id, maned)
);

alter table personal.fritaksringer enable row level security;
revoke all on personal.fritaksringer from public, anon, authenticated;

comment on table personal.fritaksringer is
  'Fritaksringingene som venter til transaksjonen avsluttes (dørklokken, docs/personal-database.md). Tom utenfor en transaksjon.';

-- Ved slutten av transaksjonen: ring alle fritaksradene den har samlet, i fast
-- rekkefølge (`ring_klokker`), og tøm den. Den første utløsningen tar alle; de
-- neste finner ingen.
create function personal.ring_fritak_ved_slutt()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  f uuid[];
  m date[];
begin
  with tatt as (
    delete from personal.fritaksringer r where r.transaksjon = pg_current_xact_id() returning r.fagmiljo_id, r.maned
  )
  select array_agg(t.fagmiljo_id), array_agg(t.maned) into f, m from tatt t;
  if f is not null then
    perform personal.ring_klokker(f, m, 'fritak');
  end if;
  return null;
end;
$$;

create constraint trigger fritaksringer_ved_slutt
after insert on personal.fritaksringer
deferrable initially deferred
for each row execute function personal.ring_fritak_ved_slutt();

-- Kalenderoppføringene ringer måneden når noe kollegaene ser, er endret: en
-- ny eller fjernet registrering, statusen, tiden, merknaden, låsen eller
-- regelversjonen. Fritaket alene ringer bare fritaksraden for måneden, som
-- bare de som kan gi vaktfritak, ser, så hendelsene for de andre er like med
-- og uten fritak (A-FRI-04, A-FRI-06, K-TIL-4), og først når transaksjonen
-- avsluttes (over). Kontoslettingens nulling av hvem som endret, ringer ingen.
create function personal.klokke_oppforinger()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    perform personal.ring_klokker(array_agg(n.fagmiljo_id), array_agg(n.dato)) from nye n;
  elsif tg_op = 'DELETE' then
    perform personal.ring_klokker(array_agg(g.fagmiljo_id), array_agg(g.dato)) from gamle g;
  else
    perform personal.ring_klokker(array_agg(n.fagmiljo_id), array_agg(n.dato))
    from nye n
    join gamle g on g.medarbeider_id = n.medarbeider_id and g.dato = n.dato
    where (n.id, n.status_id, n.fra_min, n.til_min, n.merknad, n.laast, n.regelversjon)
      is distinct from (g.id, g.status_id, g.fra_min, g.til_min, g.merknad, g.laast, g.regelversjon);
    insert into personal.fritaksringer (fagmiljo_id, maned)
    select distinct n.fagmiljo_id, date_trunc('month', n.dato)::date
    from nye n
    join gamle g on g.medarbeider_id = n.medarbeider_id and g.dato = n.dato
    where (n.id, n.status_id, n.fra_min, n.til_min, n.merknad, n.laast, n.regelversjon)
      is not distinct from (g.id, g.status_id, g.fra_min, g.til_min, g.merknad, g.laast, g.regelversjon)
      and (n.fritak, n.fritak_revisjon) is distinct from (g.fritak, g.fritak_revisjon)
    on conflict do nothing;
  end if;
  return null;
end;
$$;

-- Grunnlaget ringer fagmiljøet (`maned` tom). Argumentet sier hvor fagmiljøet
-- står: i raden (`fagmiljo_id`) eller hos medarbeideren (`medarbeider_id`).
create function personal.klokke_grunnlag()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  f uuid[] := '{}';
begin
  if tg_argv[0] = 'fagmiljo' then
    if tg_op <> 'DELETE' then
      f := f || (select array_agg(n.fagmiljo_id) from nye n);
    end if;
    if tg_op <> 'INSERT' then
      f := f || (select array_agg(g.fagmiljo_id) from gamle g);
    end if;
  else
    if tg_op <> 'DELETE' then
      f := f || (select array_agg(m.fagmiljo_id) from nye n join personal.medarbeidere m on m.id = n.medarbeider_id);
    end if;
    if tg_op <> 'INSERT' then
      f := f || (select array_agg(m.fagmiljo_id) from gamle g join personal.medarbeidere m on m.id = g.medarbeider_id);
    end if;
  end if;
  perform personal.ring_klokker(f, '{}');
  return null;
end;
$$;

-- Navnet og stillingen i profilen står i grunnlaget for fagmiljøene der
-- brukeren er medarbeider eller vaktplanansvarlig.
create function personal.klokke_profil()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform personal.ring_klokker(array(
    select m.fagmiljo_id from personal.medarbeidere m where m.bruker_id = new.id
    union
    select v.fagmiljo_id from personal.vaktplanansvarlige v where v.bruker_id = new.id and v.til is null
  ), '{}');
  return null;
end;
$$;

-- Én utløser per hendelse (Postgres tillater ikke overgangstabeller på en
-- utløser for flere hendelser), etter hver setning.
create trigger oppforinger_klokke_ny after insert on personal.oppforinger
referencing new table as nye for each statement execute function personal.klokke_oppforinger();
create trigger oppforinger_klokke_endret after update on personal.oppforinger
referencing old table as gamle new table as nye for each statement execute function personal.klokke_oppforinger();
create trigger oppforinger_klokke_slettet after delete on personal.oppforinger
referencing old table as gamle for each statement execute function personal.klokke_oppforinger();

do $$
declare
  t record;
begin
  for t in select * from (values
    ('oppsett', 'fagmiljo', array['insert']),
    ('medarbeidere', 'fagmiljo', array['insert', 'update', 'delete']),
    ('vaktplanansvarlige', 'fagmiljo', array['insert', 'update', 'delete']),
    ('kvalifikasjoner', 'medarbeider', array['insert', 'update', 'delete']),
    ('medarbeiderperioder', 'medarbeider', array['insert', 'update']),
    ('vaktandeler', 'medarbeider', array['insert', 'update', 'delete'])
  ) x (tabell, kilde, hendelser) loop
    if 'insert' = any (t.hendelser) then
      execute format(
        'create trigger %1$s_klokke_ny after insert on personal.%1$s referencing new table as nye for each statement execute function personal.klokke_grunnlag(%2$L)',
        t.tabell, t.kilde);
    end if;
    if 'update' = any (t.hendelser) then
      execute format(
        'create trigger %1$s_klokke_endret after update on personal.%1$s referencing old table as gamle new table as nye for each statement execute function personal.klokke_grunnlag(%2$L)',
        t.tabell, t.kilde);
    end if;
    if 'delete' = any (t.hendelser) then
      execute format(
        'create trigger %1$s_klokke_slettet after delete on personal.%1$s referencing old table as gamle for each statement execute function personal.klokke_grunnlag(%2$L)',
        t.tabell, t.kilde);
    end if;
  end loop;
end;
$$;

create trigger profiles_personal_klokke
after update of first_name, last_name, username, stilling_id on public.profiles
for each row
when ((old.first_name, old.last_name, old.username, old.stilling_id) is distinct from (new.first_name, new.last_name, new.username, new.stilling_id))
execute function personal.klokke_profil();

alter publication supabase_realtime add table public.personal_klokker;

-- --- 4. Vaktikonene i Sandkasse ------------------------------------------------------

-- Vakt 1 og Vakt 2 hadde det samme skjoldet i pilotoppsettet; nå har de hver
-- sitt (`shield-1`, `shield-2`), som `defaultRuleSet()`. Bare i Sandkasse, og
-- bare når de fortsatt har det felles: en ny versjon av oppsettet, fra i dag.
-- Uten Sandkasse gjør den ingenting. Testene kjører blokken mot et syntetisk
-- Sandkasse.
do $vaktikoner$
declare
  sandkasse uuid;
  forrige personal.oppsett;
  regler jsonb;
begin
  select f.id into sandkasse from public.fagmiljoer f
  where f.nokkel = 'sandkasse' and f.status = 'aktiv' and f.testmiljo and not f.standard;
  if sandkasse is null then
    return;
  end if;
  forrige := personal.gjeldende_oppsett(sandkasse);
  if forrige.versjon is null then
    return;
  end if;
  regler := jsonb_set(forrige.regler, '{statuses}', (
    select jsonb_agg(case when s ->> 'icon' = 'shield' and s ->> 'id' in ('vakt1', 'vakt2')
      then s || jsonb_build_object('icon', case s ->> 'id' when 'vakt1' then 'shield-1' else 'shield-2' end)
      else s end order by n)
    from jsonb_array_elements(forrige.regler -> 'statuses') with ordinality x (s, n)
  ));
  if regler = forrige.regler then
    return;
  end if;
  insert into personal.oppsett (fagmiljo_id, versjon, gjelder_fra, tidssone, arbeidsaar_start, skjul_helg, regler)
  values (sandkasse, forrige.versjon + 1, greatest(personal.i_dag(sandkasse), forrige.gjelder_fra), forrige.tidssone,
    forrige.arbeidsaar_start, forrige.skjul_helg, regler);
end;
$vaktikoner$;

-- --- Rettighetene -----------------------------------------------------------------

revoke all on all tables in schema personal from public, anon, authenticated, service_role;
revoke all on all sequences in schema personal from public, anon, authenticated, service_role;
revoke all on all functions in schema personal from public, anon, authenticated, service_role;

revoke all on function public.personal_endre_kalender(uuid, jsonb) from public, anon, authenticated, service_role;
grant execute on function public.personal_endre_kalender(uuid, jsonb) to authenticated;
revoke all on function public.mine_fritaksfagmiljoer() from public, anon, authenticated, service_role;
grant execute on function public.mine_fritaksfagmiljoer() to authenticated;
