-- Vaktplankladden, publiseringen og tilbaketrekkingen med flere statuser per
-- dag (#1028, etappe C; docs/personal-database.md, «Kladden»).
--
-- En kladdcelle gjelder én ny status (eller ingen) og registreringene den
-- erstatter. Med høyst én status per dag er det hele den operative cellen,
-- som før; ellers står de andre registreringene den dagen urørt, og de må
-- kunne stå sammen med den nye. `kladdceller.erstatter` er som før `null`
-- eller én registrering, og en liste når den erstatter flere. Publiseringen
-- og tilbaketrekkingen skriver i registreringsformen, og
-- `publiseringsceller.foer` er en liste når publiseringen fjernet flere.
-- Uten kombinasjoner i oppsettet er alt som før.

-- --- Det kladdcellen erstatter -------------------------------------------------------

-- Registreringene kladdcellen erstatter, som en liste.
create function personal.erstattede(erstatter jsonb)
returns jsonb
language sql
immutable
set search_path = ''
as $$
  select case jsonb_typeof(erstatter) when 'array' then erstatter when 'object' then jsonb_build_array(erstatter) else '[]'::jsonb end
$$;

-- Listen slik den lagres: `null` for ingen, registreringen for én, listen for flere.
create function personal.erstatterverdi(liste jsonb)
returns jsonb
language sql
immutable
set search_path = ''
as $$
  select case coalesce(jsonb_array_length(liste), 0) when 0 then null when 1 then liste -> 0 else liste end
$$;

create function personal.erstatterform(erstatter jsonb)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select erstatter is null
    or (jsonb_typeof(erstatter) = 'object' and not erstatter ? 'fritak')
    or (jsonb_typeof(erstatter) = 'array' and jsonb_array_length(erstatter) >= 2
      and not exists (select 1 from jsonb_array_elements(erstatter) x where jsonb_typeof(x) <> 'object' or x ? 'fritak'))
$$;

alter table personal.kladdceller drop constraint kladdceller_uten_fritak;
alter table personal.kladdceller add constraint kladdceller_uten_fritak check (personal.erstatterform(erstatter));

-- I konflikt: en registrering kladdcellen erstatter, er borte eller endret, eller
-- dagen har noe som ikke kan stå sammen med den nye statusen (`kladdensFjerning`).
create or replace function personal.i_konflikt(c personal.kladdceller)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
      select 1 from jsonb_array_elements(personal.erstattede(c.erstatter)) x
      where not exists (
        select 1 from personal.oppforinger o
        where o.id = (x ->> 'id')::uuid and o.revisjon = (x ->> 'revisjon')::bigint
          and o.medarbeider_id = c.medarbeider_id and o.dato = c.dato
      )
    )
    or (c.status_id is not null and exists (
      select 1 from personal.oppforinger o
      where o.medarbeider_id = c.medarbeider_id and o.dato = c.dato
        and not exists (select 1 from jsonb_array_elements(personal.erstattede(c.erstatter)) x where (x ->> 'id')::uuid = o.id)
        and not personal.kan_kombineres(personal.regler_for(c.fagmiljo_id, c.dato), c.status_id, o.status_id)
    ))
$$;

-- Kladdcellen endrer ingenting: den erstatter ingenting og har ingen ny status,
-- eller den erstatter én registrering med det samme innholdet.
create function personal.kladd_uendret(c personal.kladdceller)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select case
    when c.status_id is null then personal.erstattede(c.erstatter) = '[]'::jsonb
    else jsonb_array_length(personal.erstattede(c.erstatter)) = 1 and exists (
      select 1 from personal.oppforinger o
      where o.id = (personal.erstattede(c.erstatter) -> 0 ->> 'id')::uuid
        and o.medarbeider_id = c.medarbeider_id and o.dato = c.dato and personal.samme_innhold(c, o))
  end
$$;

-- Registreringene som JSON for kladden, i visningsrekkefølgen.
create function personal.erstatterliste(ider uuid[])
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(jsonb_agg(personal.oppforing_json(o, false)
    order by personal.visningsrang(personal.regler_for(o.fagmiljo_id, o.dato), o.status_id), o.fra_min is not null, o.fra_min, o.til_min, o.id::text), '[]'::jsonb)
  from personal.oppforinger o where o.id = any (ider)
$$;

create or replace function personal.kladdcelle_json(c personal.kladdceller)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'medarbeider', c.medarbeider_id,
    'dato', c.dato,
    'revisjon', c.revisjon,
    'konflikt', personal.i_konflikt(c),
    -- Den første for eldre versjoner av appen; alle bare når de er flere (#1028).
    'erstatter', personal.erstattede(c.erstatter) -> 0,
    'ny', case when c.status_id is not null then jsonb_strip_nulls(jsonb_build_object(
      'id', c.id,
      'medarbeider', c.medarbeider_id,
      'dato', c.dato,
      'status', c.status_id,
      'tid', case when c.fra_min is not null then jsonb_build_object('start', c.fra_min, 'end', c.til_min) end,
      'merknad', c.merknad,
      'laast', nullif(c.laast, false),
      'regelversjon', (personal.oppsett_for(c.fagmiljo_id, c.dato)).versjon
    )) end
  ) || case when jsonb_typeof(c.erstatter) = 'array'
    then jsonb_build_object('erstatter_alle', c.erstatter) else '{}'::jsonb end
$$;

-- Celleformen (`erstatter_revisjon`: den ordinære revisjonen til dagens ene
-- registrering, `null` for en tom dag) eller registreringsformen (`erstatter`:
-- registreringene som går ut, med revisjonene).
create or replace function personal.kladdform(e jsonb)
returns boolean
language plpgsql
immutable
set search_path = ''
as $$
begin
  if jsonb_typeof(e) is distinct from 'object' or not e ? 'revisjon'
     or (coalesce(jsonb_typeof(e -> 'revisjon'), 'null') <> 'null' and not personal.er_heltall(e -> 'revisjon')) then
    return false;
  end if;
  if e ? 'fjern' then
    return (e -> 'fjern') = 'true'::jsonb
      and not exists (select 1 from jsonb_object_keys(e) k where k not in ('medarbeider', 'dato', 'revisjon', 'fjern'))
      and personal.endringsform(jsonb_build_object('medarbeider', e -> 'medarbeider', 'dato', e -> 'dato', 'revisjon', null, 'status', null));
  end if;
  if (e ? 'erstatter_revisjon') = (e ? 'erstatter') or e ? 'fritak' or e ? 'fritak_revisjon' then
    return false;
  end if;
  if e ? 'erstatter_revisjon' then
    if coalesce(jsonb_typeof(e -> 'erstatter_revisjon'), 'null') <> 'null' and not personal.er_heltall(e -> 'erstatter_revisjon') then
      return false;
    end if;
  elsif jsonb_typeof(e -> 'erstatter') is distinct from 'array'
     or jsonb_array_length(e -> 'erstatter') > 50
     or exists (
       select 1 from jsonb_array_elements(e -> 'erstatter') x
       where jsonb_typeof(x) is distinct from 'object'
         or exists (select 1 from jsonb_object_keys(x) k where k not in ('oppforing', 'revisjon'))
         or jsonb_typeof(x -> 'oppforing') is distinct from 'string'
         or (x ->> 'oppforing') !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
         or not personal.er_heltall(x -> 'revisjon'))
     or (select count(distinct x ->> 'oppforing') from jsonb_array_elements(e -> 'erstatter') x) <> jsonb_array_length(e -> 'erstatter') then
    return false;
  end if;
  return personal.endringsform((e - 'erstatter_revisjon' - 'erstatter') || jsonb_build_object('revisjon', null));
end;
$$;

-- --- Endringene i kladden --------------------------------------------------------------

create or replace function personal.endre_kladd(fagmiljo uuid, endringer jsonb, maks integer)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  i_dag date;
  grense date;
  kladd personal.kladder;
  e jsonb;
  nr integer;
  m personal.medarbeidere;
  dag date;
  c personal.kladdceller;
  o personal.oppforinger;
  vist text[] := '{}';
  status text;
  brudd text[];
  overlegg jsonb;
  regler jsonb;
  annen text;
  rader uuid[];
  -- Registreringene hver endring erstatter, etter nummeret.
  erstattes jsonb := '{}';
begin
  if jsonb_typeof(endringer) is distinct from 'array' or jsonb_array_length(endringer) not between 1 and endre_kladd.maks then
    raise exception 'Endringene må være en liste med 1–% endringer.', endre_kladd.maks using errcode = '22023';
  end if;
  for e, nr in select x, n from jsonb_array_elements(endringer) with ordinality y (x, n) loop
    if not personal.kladdform(e) then
      raise exception 'Endring % har feil form.', nr using errcode = '22023', detail = jsonb_build_object('endring', nr)::text;
    end if;
  end loop;
  if (select count(*) from jsonb_array_elements(endringer))
     <> (select count(distinct (x ->> 'medarbeider', x ->> 'dato')) from jsonb_array_elements(endringer) x) then
    raise exception 'Samme celle er med flere ganger.' using errcode = '22023';
  end if;

  perform personal.las_oppsett(endre_kladd.fagmiljo);
  perform personal.las_dag(endre_kladd.fagmiljo, s.d)
  from (select distinct (x ->> 'dato')::date as d from jsonb_array_elements(endringer) x order by 1) s;
  perform personal.las_kladd(endre_kladd.fagmiljo);
  i_dag := personal.i_dag(endre_kladd.fagmiljo);
  grense := personal.publisert_til(endre_kladd.fagmiljo);
  select * into kladd from personal.kladder k where k.fagmiljo_id = endre_kladd.fagmiljo;

  for e, nr in select x, n from jsonb_array_elements(endringer) with ordinality y (x, n) loop
    select * into m from personal.medarbeidere x
    where x.id = (e ->> 'medarbeider')::uuid and x.fagmiljo_id = endre_kladd.fagmiljo;
    if not found then
      raise exception 'Ukjent medarbeider.' using errcode = '22023', detail = jsonb_build_object('endring', nr)::text;
    end if;
    dag := (e ->> 'dato')::date;
    select * into c from personal.kladdceller x where x.kladd_id = kladd.id and x.medarbeider_id = m.id and x.dato = dag;
    if (c.id is null) <> (coalesce(jsonb_typeof(e -> 'revisjon'), 'null') = 'null')
       or (c.id is not null and c.revisjon <> (e ->> 'revisjon')::bigint) then
      raise exception 'Kladden er endret av en annen siden den ble hentet. Hent den på nytt.'
        using errcode = 'PT409', detail = jsonb_build_object('endring', nr)::text;
    end if;
    if dag < i_dag then
      raise exception 'Kladden endrer ikke tidligere dager. Endre den tidligere dagen i kalenderen.'
        using errcode = '22023', detail = jsonb_build_object('endring', nr, 'medarbeider', m.id, 'dato', dag)::text;
    end if;
    -- Det som vises i cellen før endringen: kladdcellen, eller den operative når den er i konflikt
    -- (statusen selv når dagen har den, ellers dagens hovedstatus).
    status := e ->> 'status';
    vist := vist || case
      when c.id is not null and not personal.i_konflikt(c) then c.status_id
      when exists (select 1 from personal.oppforinger x where x.medarbeider_id = m.id and x.dato = dag and x.status_id = status) then status
      else (personal.hovedoppforing(m.id, dag)).status_id end;
    continue when e ? 'fjern';
    if e ? 'erstatter' then
      -- Registreringsformen (#1028): registreringene som går ut, med revisjonene som ble vist.
      rader := array(
        select r.id from personal.oppforinger r
        join jsonb_array_elements(e -> 'erstatter') x on r.id = (x ->> 'oppforing')::uuid and r.revisjon = (x ->> 'revisjon')::bigint
        where r.medarbeider_id = m.id and r.dato = dag);
      if cardinality(rader) <> jsonb_array_length(e -> 'erstatter') then
        raise exception 'Kalenderen er endret av en annen siden den ble hentet. Hent den på nytt.'
          using errcode = 'PT409', detail = jsonb_build_object('endring', nr)::text;
      end if;
    else
      -- Celleformen gjelder hele dagen, som har høyst én registrering.
      if (select count(*) from personal.oppforinger x where x.medarbeider_id = m.id and x.dato = dag) > 1 then
        raise exception 'Dagen har flere statuser. Last inn siden på nytt for å endre dem.'
          using errcode = 'PT409', detail = jsonb_build_object('endring', nr)::text;
      end if;
      select * into o from personal.oppforinger x where x.medarbeider_id = m.id and x.dato = dag;
      if (o.id is null) <> (coalesce(jsonb_typeof(e -> 'erstatter_revisjon'), 'null') = 'null')
         or (o.id is not null and o.revisjon <> (e ->> 'erstatter_revisjon')::bigint) then
        raise exception 'Kalenderen er endret av en annen siden den ble hentet. Hent den på nytt.'
          using errcode = 'PT409', detail = jsonb_build_object('endring', nr)::text;
      end if;
      rader := case when o.id is not null then array[o.id] else '{}' end;
    end if;
    -- Det som står igjen, må kunne stå sammen med den nye statusen.
    if status is not null then
      regler := personal.regler_for(m.fagmiljo_id, dag);
      select x.status_id into annen from personal.oppforinger x
      where x.medarbeider_id = m.id and x.dato = dag and not x.id = any (rader)
        and not personal.kan_kombineres(regler, status, x.status_id)
      order by personal.katalogplass(regler, x.status_id), x.status_id
      limit 1;
      if annen is not null then
        raise exception '%', format('%s (%s).', coalesce(left((personal.kombinasjonsfeil(regler, array[status, annen]))[1], -1), 'Statusene kan ikke kombineres'), dag)
          using errcode = '22023', detail = jsonb_build_object('endring', nr, 'medarbeider', m.id, 'dato', dag)::text;
      end if;
    end if;
    erstattes := erstattes || jsonb_build_object(nr::text, to_jsonb(rader));
    if dag <= grense and c.id is null and not (coalesce(kladd.tillat_publisert, false) and dag between kladd.fra and kladd.til) then
      raise exception '% % er i publisert plan, som kladden ikke har lov til å endre.', personal.medarbeidernavn(m), dag
        using errcode = '22023', detail = jsonb_build_object('endring', nr, 'medarbeider', m.id, 'dato', dag)::text;
    end if;
  end loop;

  if kladd.id is null then
    insert into personal.kladder (fagmiljo_id, fra, til, opprettet_av, endret_av)
    select endre_kladd.fagmiljo, min((x ->> 'dato')::date), max((x ->> 'dato')::date), (select auth.uid()), (select auth.uid())
    from jsonb_array_elements(endringer) x
    returning * into kladd;
  end if;

  -- Cellene lagres, og en celle som ikke endrer noe, tas ut.
  for e, nr in select x, n from jsonb_array_elements(endringer) with ordinality y (x, n) order by (x ->> 'dato')::date, (x ->> 'medarbeider')::uuid loop
    dag := (e ->> 'dato')::date;
    if e ? 'fjern' then
      delete from personal.kladdceller x where x.kladd_id = kladd.id and x.medarbeider_id = (e ->> 'medarbeider')::uuid and x.dato = dag;
      continue;
    end if;
    rader := array(select (jsonb_array_elements_text(erstattes -> nr::text))::uuid);
    -- Låsen følger den samme statusen blant det som erstattes.
    select * into o from personal.oppforinger x where x.id = any (rader) and x.status_id = e ->> 'status' limit 1;
    select * into c from personal.kladdceller x where x.kladd_id = kladd.id and x.medarbeider_id = (e ->> 'medarbeider')::uuid and x.dato = dag;
    insert into personal.kladdceller as x (kladd_id, fagmiljo_id, medarbeider_id, dato, status_id, fra_min, til_min, merknad, laast, erstatter)
    values (kladd.id, endre_kladd.fagmiljo, (e ->> 'medarbeider')::uuid, dag, e ->> 'status',
      (e -> 'tid' ->> 'start')::smallint, (e -> 'tid' ->> 'end')::smallint, personal.merknad(e ->> 'merknad'),
      coalesce((e ->> 'laast')::boolean, personal.beholdt_las(c, o, e ->> 'status')),
      personal.erstatterverdi(personal.erstatterliste(rader)))
    on conflict (kladd_id, medarbeider_id, dato) do update set
      status_id = excluded.status_id, fra_min = excluded.fra_min, til_min = excluded.til_min, merknad = excluded.merknad,
      laast = excluded.laast, erstatter = excluded.erstatter, revisjon = nextval('personal.kladdrevisjoner')
    returning * into c;
    if personal.kladd_uendret(c) then
      delete from personal.kladdceller x where x.id = c.id;
    end if;
  end loop;

  -- Reglene for planen slik den vises med kladden, med hele endringen: hver
  -- celle i endringen slik den nå vises. En celle som tas ut av kladden, viser
  -- de operative registreringene igjen, som vurderes som nye statuser når de
  -- ikke var det som ble vist (en kladdcelle i konflikt kan alltid tas ut).
  for e, nr in select x, n from jsonb_array_elements(endringer) with ordinality y (x, n) loop
    select * into m from personal.medarbeidere x where x.id = (e ->> 'medarbeider')::uuid;
    dag := (e ->> 'dato')::date;
    brudd := '{}';
    select coalesce(jsonb_agg(jsonb_build_object('medarbeider', x.medarbeider_id, 'dato', x.dato, 'status', x.status_id)), '[]'::jsonb)
    into overlegg
    from personal.kladdceller x where x.kladd_id = kladd.id and x.dato = dag and not personal.i_konflikt(x);
    if e ? 'fjern' then
      for o in select * from personal.oppforinger x where x.medarbeider_id = m.id and x.dato = dag order by x.status_id loop
        brudd := personal.statusbrudd(m, dag, o.status_id, true, null, vist[nr] is not distinct from o.status_id, overlegg);
        exit when cardinality(brudd) > 0;
      end loop;
    else
      status := e ->> 'status';
      continue when status is null;
      brudd := personal.statusbrudd(m, dag, status, personal.gyldig_tid(e -> 'tid'), e ->> 'merknad', vist[nr] is not distinct from status, overlegg);
    end if;
    if cardinality(brudd) > 0 then
      raise exception '%', array_to_string(brudd, ' ')
        using errcode = '22023', detail = jsonb_build_object('endring', nr, 'medarbeider', m.id, 'dato', dag)::text;
    end if;
  end loop;

  return kladd.id;
end;
$$;

-- --- Publiseringen ----------------------------------------------------------------------

create or replace function public.personal_publiser_kladd(fagmiljo uuid, forventet_revisjon bigint, bekreftet_udekket integer)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  i_dag date;
  kladd personal.kladder;
  forrige date;
  fra date;
  til date;
  konflikter integer;
  publisert text;
  endringer jsonb := '[]';
  -- Hvilken endring som gir hver kladdcelles nye registrering (nummeret i `endringer`).
  plasser jsonb := '[]';
  kc personal.kladdceller;
  m personal.medarbeidere;
  rad personal.oppforinger;
  beholdt personal.oppforinger;
  ider uuid[];
  p bigint;
  udekket integer;
begin
  perform personal.krev_skrivetilgang(personal_publiser_kladd.fagmiljo, 'editCalendar');
  -- Med et forslag eksklusivt, så grunnlaget står fra kontrollen til slutten.
  -- Får kladden et forslag imens, er revisjonen en annen (`PT409` under).
  perform personal.las_oppsett(personal_publiser_kladd.fagmiljo,
    eksklusiv => exists (select 1 from personal.kladder k where k.fagmiljo_id = personal_publiser_kladd.fagmiljo and k.forslag is not null));
  i_dag := personal.i_dag(personal_publiser_kladd.fagmiljo);
  select * into kladd from personal.kladder k where k.fagmiljo_id = personal_publiser_kladd.fagmiljo;
  if kladd.id is null or kladd.revisjon is distinct from forventet_revisjon then
    raise exception 'Kladden er endret av en annen siden den ble hentet. Hent den på nytt.' using errcode = 'PT409';
  end if;
  -- Datoene før kladden (låserekkefølgen), og så kladden på nytt.
  perform personal.las_dag(personal_publiser_kladd.fagmiljo, s.d)
  from (select distinct c.dato as d from personal.kladdceller c where c.kladd_id = kladd.id and c.dato >= i_dag order by 1) s;
  perform personal.las_kladd(personal_publiser_kladd.fagmiljo);
  select * into kladd from personal.kladder k where k.fagmiljo_id = personal_publiser_kladd.fagmiljo;
  if kladd.id is null or kladd.revisjon is distinct from forventet_revisjon then
    raise exception 'Kladden er endret av en annen siden den ble hentet. Hent den på nytt.' using errcode = 'PT409';
  end if;

  select count(*) into konflikter from personal.kladdceller c where c.kladd_id = kladd.id and c.dato >= i_dag and personal.i_konflikt(c);
  if konflikter > 0 then
    raise exception '% i kladden er i konflikt med endringer i kalenderen. Oppdater forslaget eller fjern konfliktene før publisering.',
      case when konflikter = 1 then '1 vakt' else konflikter || ' vakter' end
      using errcode = '22023', detail = jsonb_build_object('konflikter', konflikter)::text;
  end if;
  -- Grunnlaget slik det er før publiseringens egne endringer.
  if personal.forslag_foreldet(kladd) then
    raise exception 'Kalenderen er endret siden forslaget ble laget. Oppdater forslaget for en ny vurdering før publisering.'
      using errcode = '22023', detail = jsonb_build_object('foreldet', true)::text;
  end if;

  insert into personal.vaktplaner (fagmiljo_id) values (personal_publiser_kladd.fagmiljo) on conflict do nothing;
  select v.publisert_til into forrige from personal.vaktplaner v where v.fagmiljo_id = personal_publiser_kladd.fagmiljo for update;

  fra := greatest(i_dag, least(kladd.fra, coalesce(forrige + 1, kladd.fra)));
  til := greatest(forrige, kladd.til);

  -- Cellene som endrer noe, fra i dag, i registreringsformen (#1028): det kladdcellen erstatter, går ut
  -- (den samme statusen beholder registreringen, låsen og fritaket, som før), og den nye legges til ved
  -- siden av det som står.
  for kc in
    select x.* from personal.kladdceller x
    where x.kladd_id = kladd.id and x.dato >= i_dag and not personal.kladd_uendret(x)
    order by x.dato, x.medarbeider_id
  loop
    if kc.dato <= forrige and not kladd.tillat_publisert then
      select * into m from personal.medarbeidere x where x.id = kc.medarbeider_id;
      publisert := concat_ws(' ', publisert, format('%s %s er i publisert plan, som kladden ikke har lov til å endre.', personal.medarbeidernavn(m), kc.dato));
      continue;
    end if;
    -- Den nye statusen overtar en erstattet registrering, som når cellen ble byttet før #1028: helst en med samme
    -- status, ellers den første. Da blir det ett statusbytte (med serieunntaket «endret» og én rad i loggen), ikke
    -- en sletting og en ny registrering.
    beholdt := null;
    if kc.status_id is not null then
      select x.* into beholdt from personal.oppforinger x
      join jsonb_array_elements(personal.erstattede(kc.erstatter)) y on x.id = (y ->> 'id')::uuid
      where x.medarbeider_id = kc.medarbeider_id and x.dato = kc.dato
      order by x.status_id = kc.status_id desc, personal.visningsrang(personal.regler_for(x.fagmiljo_id, x.dato), x.status_id), x.id
      limit 1;
    end if;
    for rad in
      select x.* from personal.oppforinger x
      join jsonb_array_elements(personal.erstattede(kc.erstatter)) y on x.id = (y ->> 'id')::uuid
      where x.medarbeider_id = kc.medarbeider_id and x.dato = kc.dato and x.id is distinct from beholdt.id
      order by personal.visningsrang(personal.regler_for(x.fagmiljo_id, x.dato), x.status_id), x.id
    loop
      endringer := endringer || jsonb_build_object('medarbeider', rad.medarbeider_id, 'dato', rad.dato, 'oppforing', rad.id, 'revisjon', rad.revisjon, 'status', null);
    end loop;
    if kc.status_id is not null then
      endringer := endringer || (jsonb_strip_nulls(jsonb_build_object(
          'medarbeider', kc.medarbeider_id,
          'dato', kc.dato,
          'tid', case when kc.fra_min is not null then jsonb_build_object('start', kc.fra_min, 'end', kc.til_min) end,
          'merknad', kc.merknad
        )) || jsonb_build_object('oppforing', beholdt.id, 'revisjon', beholdt.revisjon, 'status', kc.status_id, 'laast', kc.laast));
      plasser := plasser || jsonb_build_object('medarbeider', kc.medarbeider_id, 'dato', kc.dato, 'n', jsonb_array_length(endringer));
    end if;
  end loop;
  if publisert is not null then
    raise exception 'Forslaget kan ikke publiseres: %', publisert using errcode = '22023';
  end if;

  update personal.vaktplaner v set publisert_til = til where v.fagmiljo_id = personal_publiser_kladd.fagmiljo and v.publisert_til is distinct from til;

  insert into personal.publiseringer (fagmiljo_id, aktor, fra, til, forrige_publisert_til, publisert_til)
  values (personal_publiser_kladd.fagmiljo, (select auth.uid()), fra, til, forrige, til)
  returning id into p;
  -- Det publiseringen fjerner (en liste når det er flere), før det skrives.
  insert into personal.publiseringsceller (publisering_id, medarbeider_id, dato, foer)
  select p, x.medarbeider_id, x.dato, personal.erstatterverdi((
    select jsonb_agg(personal.loggrad(o) order by personal.visningsrang(personal.regler_for(o.fagmiljo_id, o.dato), o.status_id), o.id)
    from personal.oppforinger o
    join jsonb_array_elements(personal.erstattede(x.erstatter)) y on o.id = (y ->> 'id')::uuid
    where o.medarbeider_id = x.medarbeider_id and o.dato = x.dato))
  from personal.kladdceller x
  where x.kladd_id = kladd.id and x.dato >= i_dag and not personal.kladd_uendret(x);

  begin
    -- Cellene fra fordelingen føres med opphavet `fordeling` i endringsloggen (#955).
    perform set_config('personal.publiserer', kladd.id::text, true);
    ider := personal.skriv_kalender_rader(personal_publiser_kladd.fagmiljo, endringer);
    perform set_config('personal.publiserer', '', true);
  exception when sqlstate '22023' then
    raise exception 'Forslaget kan ikke publiseres: %', sqlerrm using errcode = '22023';
  end;

  update personal.publiseringsceller pc set
    etter = personal.loggrad(o), etter_id = o.id, etter_revisjon = o.revisjon, etter_fritak_revisjon = o.fritak_revisjon
  from jsonb_array_elements(plasser) y
  join personal.oppforinger o on o.id = ider[(y ->> 'n')::integer]
  where pc.publisering_id = p and pc.medarbeider_id = (y ->> 'medarbeider')::uuid and pc.dato = (y ->> 'dato')::date;

  udekket := case when fra <= til then personal.udekket(personal_publiser_kladd.fagmiljo, fra, til) else 0 end;
  if udekket is distinct from bekreftet_udekket then
    raise exception '%', case when udekket = 1 then '1 plass er udekket.' else udekket || ' plasser er udekket.' end
      || ' Bekreft at forslaget publiseres med dem.'
      using errcode = 'PT428', detail = jsonb_build_object('udekket', udekket)::text;
  end if;

  delete from personal.kladder k where k.id = kladd.id;
  return personal.kladd_json(personal_publiser_kladd.fagmiljo);
end;
$$;

-- --- Tilbaketrekkingen ------------------------------------------------------------------

create or replace function public.personal_trekk_tilbake(fagmiljo uuid, publisering bigint)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  frist constant text := 'Bare siste publisering kan trekkes tilbake, og bare de første 24 timene.';
  i_dag date;
  pub personal.publiseringer;
  siste bigint;
  ny_grense date;
  endret text[];
  nyere text[];
  endringer jsonb := '[]';
  -- Hvilke endringer som gir hver celles gjenopprettede registreringer (numrene i `endringer`).
  plasser jsonb := '[]';
  cel personal.publiseringsceller;
  f jsonb;
  beholdt boolean;
  samme boolean;
  ider uuid[];
  k uuid;
  r constant text := personal.krev_skrivetilgang(personal_trekk_tilbake.fagmiljo, 'editCalendar');
begin
  perform personal.las_oppsett(personal_trekk_tilbake.fagmiljo);
  i_dag := personal.i_dag(personal_trekk_tilbake.fagmiljo);
  perform personal.las_dag(personal_trekk_tilbake.fagmiljo, s.d)
  from (
    select distinct pc.dato as d from personal.publiseringsceller pc
    join personal.publiseringer x on x.id = pc.publisering_id
    where x.id = personal_trekk_tilbake.publisering and x.fagmiljo_id = personal_trekk_tilbake.fagmiljo and pc.dato >= i_dag
    order by 1
  ) s;
  perform personal.las_kladd(personal_trekk_tilbake.fagmiljo);
  perform 1 from personal.vaktplaner v where v.fagmiljo_id = personal_trekk_tilbake.fagmiljo for update;

  select * into pub from personal.publiseringer x where x.id = personal_trekk_tilbake.publisering and x.fagmiljo_id = personal_trekk_tilbake.fagmiljo;
  select max(x.id) into siste from personal.publiseringer x where x.fagmiljo_id = personal_trekk_tilbake.fagmiljo;
  if pub.id is null or pub.id <> siste or pub.trukket_tilbake_kl is not null or now() >= pub.kl + interval '24 hours' then
    raise exception '%', frist using errcode = '22023';
  end if;

  -- Ingen av cellene fra i dag er endret siden publiseringen: den publiserte registreringen står som den ble
  -- publisert, og der publiseringen bare fjernet, har dagen ikke fått noe som ikke kan stå sammen med det
  -- som gjenopprettes (#1028; uten kombinasjoner: ingenting).
  select array_agg(format('%s %s', coalesce(personal.statusdef(personal.regler_for(pub.fagmiljo_id, pc.dato),
      coalesce(pc.etter, personal.erstattede(pc.foer) -> 0) ->> 'status') ->> 'name', 'vakt'), pc.dato)
    order by pc.dato, pc.medarbeider_id)
  into endret
  from personal.publiseringsceller pc
  where pc.publisering_id = pub.id and pc.dato >= i_dag
    and case when pc.etter_id is not null then not exists (
        select 1 from personal.oppforinger o
        where o.id = pc.etter_id and o.revisjon = pc.etter_revisjon and o.fritak_revisjon is not distinct from pc.etter_fritak_revisjon)
      else exists (
        select 1 from personal.oppforinger o
        where o.medarbeider_id = pc.medarbeider_id and o.dato = pc.dato
          and (pc.foer is null or exists (
            select 1 from jsonb_array_elements(personal.erstattede(pc.foer)) y
            where not personal.kan_kombineres(personal.regler_for(pub.fagmiljo_id, pc.dato), y ->> 'status', o.status_id))))
      end;
  if endret is not null and not personal.kan(r, 'manageExemption') then
    raise exception 'Publiseringen kan ikke trekkes tilbake fordi kalenderen er endret etter publiseringen. Rett vaktene manuelt.'
      using errcode = '22023';
  end if;
  if endret is not null then
    raise exception 'Publiseringen kan ikke trekkes tilbake fordi % er endret etter publiseringen (%). Rett vaktene manuelt.',
      case when cardinality(endret) = 1 then '1 vakt' else cardinality(endret) || ' vakter' end,
      array_to_string(endret[1:3], ', ') || case when cardinality(endret) > 3 then ' …' else '' end
      using errcode = '22023';
  end if;

  ny_grense := least(greatest(pub.forrige_publisert_til, i_dag - 1), pub.publisert_til);
  update personal.vaktplaner v set publisert_til = ny_grense
  where v.fagmiljo_id = pub.fagmiljo_id and v.publisert_til is distinct from ny_grense;

  -- Registreringsformen (#1028): den publiserte registreringen får tilbake innholdet til en av dem publiseringen
  -- fjernet, helst en med samme status, ellers den første (et statusbytte, som før), og resten legges inn igjen.
  -- Fjernet publiseringen ingenting, går den ut.
  for cel in select * from personal.publiseringsceller x where x.publisering_id = pub.id and x.dato >= i_dag order by x.dato, x.medarbeider_id loop
    beholdt := false;
    samme := exists (select 1 from jsonb_array_elements(personal.erstattede(cel.foer)) y where y ->> 'status' = cel.etter ->> 'status');
    for f in select y from jsonb_array_elements(personal.erstattede(cel.foer)) y loop
      if not beholdt and cel.etter_id is not null and (f ->> 'status' = cel.etter ->> 'status' or not samme) then
        beholdt := true;
        endringer := endringer || (f || jsonb_build_object('medarbeider', cel.medarbeider_id, 'dato', cel.dato, 'oppforing', cel.etter_id,
          'revisjon', cel.etter_revisjon, 'laast', coalesce((f ->> 'laast')::boolean, false), 'fritak', coalesce((f ->> 'fritak')::boolean, false)));
      else
        endringer := endringer || (f || jsonb_build_object('medarbeider', cel.medarbeider_id, 'dato', cel.dato, 'oppforing', null,
          'revisjon', null, 'laast', coalesce((f ->> 'laast')::boolean, false), 'fritak', coalesce((f ->> 'fritak')::boolean, false)));
      end if;
      plasser := plasser || jsonb_build_object('medarbeider', cel.medarbeider_id, 'dato', cel.dato, 'n', jsonb_array_length(endringer));
    end loop;
    if cel.etter_id is not null and not beholdt then
      endringer := endringer || jsonb_build_object('medarbeider', cel.medarbeider_id, 'dato', cel.dato, 'oppforing', cel.etter_id,
        'revisjon', cel.etter_revisjon, 'status', null);
    end if;
  end loop;

  begin
    ider := personal.skriv_kalender_rader(pub.fagmiljo_id, endringer);
  exception when sqlstate '22023' then
    raise exception 'Publiseringen kan ikke trekkes tilbake: % Rett vaktene manuelt. Ingenting er endret.', sqlerrm using errcode = '22023';
  end;

  -- Ingen nyere vakt etter den nye grensen (den ville vært en upublisert vakt i den operative planen).
  select array_agg(format('%s %s, %s', personal.statusdef(personal.regler_for(o.fagmiljo_id, o.dato), o.status_id) ->> 'name', o.dato, personal.medarbeidernavn(m))
    order by o.dato, o.medarbeider_id)
  into nyere
  from personal.oppforinger o join personal.medarbeidere m on m.id = o.medarbeider_id
  where o.fagmiljo_id = pub.fagmiljo_id and o.dato >= i_dag and (ny_grense is null or o.dato > ny_grense)
    and personal.fordeles(personal.regler_for(o.fagmiljo_id, o.dato), o.status_id);
  if nyere is not null then
    raise exception 'Publiseringen kan ikke trekkes tilbake: % er lagt inn etter publiseringen. Rett vaktene manuelt. Ingenting er endret.',
      array_to_string(nyere[1:3], '; ') || case when cardinality(nyere) > 3 then ' …' else '' end
      using errcode = '22023';
  end if;

  update personal.publiseringer x set trukket_tilbake_kl = now(), trukket_av = (select auth.uid()) where x.id = pub.id;

  -- Det tilbaketrukne forslaget blir kladd igjen når det ikke finnes en annen kladd: den publiserte
  -- registreringen som ny, over det som ble gjenopprettet.
  if not exists (select 1 from personal.kladder x where x.fagmiljo_id = pub.fagmiljo_id) then
    with celler as (
      select pc.* from personal.publiseringsceller pc
      where pc.publisering_id = pub.id and pc.dato >= i_dag
        and not (pc.foer is null and pc.etter is null)
        and not (jsonb_array_length(personal.erstattede(pc.foer)) = 1 and (personal.erstattede(pc.foer) -> 0) - 'fritak' is not distinct from pc.etter - 'fritak')
    )
    insert into personal.kladder (fagmiljo_id, fra, til, tillat_publisert, opprettet_av, endret_av)
    select pub.fagmiljo_id, min(c.dato), max(c.dato), coalesce(bool_or(c.dato <= ny_grense), false), (select auth.uid()), (select auth.uid())
    from celler c
    having count(*) > 0
    returning id into k;
    if k is not null then
      insert into personal.kladdceller (kladd_id, fagmiljo_id, medarbeider_id, dato, status_id, fra_min, til_min, merknad, laast, erstatter)
      select k, pub.fagmiljo_id, pc.medarbeider_id, pc.dato, pc.etter ->> 'status',
        (pc.etter -> 'tid' ->> 'start')::smallint, (pc.etter -> 'tid' ->> 'end')::smallint, pc.etter ->> 'merknad',
        coalesce((pc.etter ->> 'laast')::boolean, false),
        personal.erstatterverdi(personal.erstatterliste(array(
          select ider[(y ->> 'n')::integer] from jsonb_array_elements(plasser) y
          where (y ->> 'medarbeider')::uuid = pc.medarbeider_id and (y ->> 'dato')::date = pc.dato)))
      from personal.publiseringsceller pc
      where pc.publisering_id = pub.id and pc.dato >= i_dag
        and not (pc.foer is null and pc.etter is null)
        and not (jsonb_array_length(personal.erstattede(pc.foer)) = 1 and (personal.erstattede(pc.foer) -> 0) - 'fritak' is not distinct from pc.etter - 'fritak');
    end if;
  end if;

  return personal.kladd_json(personal_trekk_tilbake.fagmiljo);
end;
$$;

-- --- Endringer i kalenderen: bare kladdceller som ikke lenger kan legges over, går ut (#1028) ---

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

  -- Kladdcellene i de cellene som endres for andre enn fritaket, kan gå ut av kladden (under). Datoene er
  -- låst, så ingen andre legger til eller fjerner kladdceller der imens; kladden låses
  -- før radene og dørklokkene (låserekkefølgen øverst).
  if not egne then
    select c.kladd_id into k from personal.kladdceller c
    join jsonb_array_elements(endret) x on c.medarbeider_id = (x ->> 'medarbeider')::uuid and c.dato = (x ->> 'dato')::date
    where c.fagmiljo_id = personal_endre_kalender.fagmiljo
    limit 1;
    if k is not null then
      perform personal.las_kladd(personal_endre_kalender.fagmiljo);
    end if;
  end if;

  ider := personal.skriv_kalender_rader(personal_endre_kalender.fagmiljo, endringer);

  -- Det som går ut, er kladdcellene som ikke lenger kan legges over cellen (#1028): det de erstatter, er
  -- endret, eller det nye kan ikke stå sammen med kladdens status. Med én status per dag er det alle.
  if k is not null then
    delete from personal.kladdceller c using jsonb_array_elements(endret) x
    where c.kladd_id = k and c.medarbeider_id = (x ->> 'medarbeider')::uuid and c.dato = (x ->> 'dato')::date
      and personal.i_konflikt(c);
    if found then
      perform personal.etter_kladdendring(k);
    end if;
  end if;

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

-- --- Endringer i kalenderen som tar kladdceller ut eller setter dem inn igjen ---------------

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
  -- Kladdcellene i de cellene som står (#1028).
  blir uuid[];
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

  -- Kladdcellene endringen tar ut, er i cellene der det andre ser, endres, med revisjonene som ble vist. Et
  -- fritak alene tar ingenting ut av kladden (K-TIL-7).
  if exists (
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
  -- De andre kladdcellene fra i dag i de cellene står, og må kunne legges over cellen også etter endringen
  -- (#1028); med én status per dag er det ingen. En kladdcelle endringen ikke tok med, tas aldri ut.
  blir := array(
    select c.id from personal.kladdceller c
    join jsonb_array_elements(synlig) x on c.medarbeider_id = (x ->> 'medarbeider')::uuid and c.dato = (x ->> 'dato')::date
    where c.kladd_id = kladd.id and c.dato >= i_dag
      and not exists (
        select 1 from jsonb_array_elements(kladd_ut) u
        where (u ->> 'medarbeider')::uuid = c.medarbeider_id and (u ->> 'dato')::date = c.dato
      ));

  if jsonb_array_length(kladd_ut) > 0 then
    delete from personal.kladdceller c using jsonb_array_elements(kladd_ut) u
    where c.kladd_id = kladd.id and c.medarbeider_id = (u ->> 'medarbeider')::uuid and c.dato = (u ->> 'dato')::date;
    perform personal.etter_kladdendring(kladd.id);
  end if;

  svar := public.personal_endre_kalender(f, endringer);
  if exists (select 1 from unnest(blir) b where not exists (select 1 from personal.kladdceller c where c.id = b)) then
    raise exception 'Kladden er endret av en annen siden den ble hentet. Hent den på nytt.' using errcode = 'PT409';
  end if;

  if jsonb_array_length(kladd_inn) > 0 then
    -- Uten det den erstatter, bygger kladdcellen på den operative cellen slik endringen etterlot den: det som
    -- ikke kan stå sammen med den nye statusen (#1028), eller dagens hovedstatus når den ikke har noen.
    select jsonb_agg(
      case when x ? 'erstatter_revisjon' or x ? 'erstatter' or x ? 'fjern' then x
      else x || jsonb_build_object('erstatter', coalesce((
        select jsonb_agg(jsonb_build_object('oppforing', o.id, 'revisjon', o.revisjon) order by o.id)
        from personal.oppforinger o
        where o.medarbeider_id = (x ->> 'medarbeider')::uuid and o.dato = (x ->> 'dato')::date
          and case when x ->> 'status' is null
            then o.id = (personal.hovedoppforing((x ->> 'medarbeider')::uuid, (x ->> 'dato')::date)).id
            else not personal.kan_kombineres(personal.regler_for(o.fagmiljo_id, o.dato), x ->> 'status', o.status_id) end
      ), '[]'::jsonb)) end
      order by n)
    into inn
    from jsonb_array_elements(kladd_inn) with ordinality y (x, n);
    perform public.personal_endre_kladd(f, inn);
  end if;

  return svar || jsonb_build_object('kladd', personal.kladd_json(f));
end;
$$;

revoke all on function personal.erstattede(jsonb) from public, anon, authenticated, service_role;
revoke all on function personal.erstatterverdi(jsonb) from public, anon, authenticated, service_role;
revoke all on function personal.erstatterform(jsonb) from public, anon, authenticated, service_role;
revoke all on function personal.kladd_uendret(personal.kladdceller) from public, anon, authenticated, service_role;
revoke all on function personal.erstatterliste(uuid[]) from public, anon, authenticated, service_role;
