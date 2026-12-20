-- En status som kommer etter en håndlagt kladdevakt, gir konflikt når den opptar
-- medarbeideren for vakten (#1108, del av #1072; docs/personal.md K-KLA-2, §6.3–§6.5).
--
-- Før: `personal.i_konflikt` så bare på om statusene kan kombineres. En
-- medarbeider som registrerte Møte med svaret «Nei» på en dag der planleggeren
-- hadde lagt en vakt i kladden for hånd, ga derfor ingen konflikt, og vakten ble
-- publisert oppå svaret. Det samme gjaldt Referent i kladden og en hvilken som
-- helst status etterpå (§6.4). Et automatisk forslag var vernet ved at det blir
-- foreldet.
--
-- Nå: kladdcellen husker statusene dagens andre registreringer hadde da den ble
-- lagt (`kladdceller.sett`), og dem planleggerne selv legger ved siden av den
-- siden. En registrering ved siden av med en status cellen ikke har sett, gir
-- konflikt når den opptar medarbeideren for kladdens status, som i
-- fordelingen (`freeForNew`):
--   * en vakt: statusen godtar ikke vakten (`acceptsDuties`, §6.3 og §6.5). Et
--     møte fra en felles aktivitet er ikke medarbeiderens svar og regnes ikke;
--   * en lettere oppgave (Referent, `kind: 'task'`): alltid (§6.4). Svarene på
--     vaktvalget er der samme status.
-- En vakt planleggeren selv legger ved siden av et «Nei» hen ser, står som
-- før (§6.5): cellen lagres etter svaret og har sett det. Domenet har den
-- samme regelen (`kladdensFjerning` i `kladd.ts`).
--
-- Eldre versjoner av appen kjenner ikke `sett`: de viser ikke konflikten selv,
-- og får den som før fra `personal_publiser_kladd` («… i konflikt med endringer
-- i kalenderen …») og `konflikt` i `personal_kladd`.
--
-- Tilbakeføring: en ny migrasjon som setter `personal.i_konflikt`,
-- `personal.kladdcelle_json` og `public.personal_endre_kalender` tilbake til
-- `20261217220000_personal_flere_statuser_kladd.sql` og fjerner utløseren
-- `kladdceller_sett`. Kolonnen kan stå.

-- --- Det kladdcellen har sett -------------------------------------------------------

-- validerer-eksisterende-rader: kolonnen er ny i denne fila, alle rader har standardverdien
alter table personal.kladdceller
  add column sett jsonb not null default '[]',
  add constraint kladdceller_sett_form check (jsonb_typeof(sett) = 'array');

comment on column personal.kladdceller.sett is
  'Statusene dagens andre registreringer hadde da cellen ble lagt, og dem planleggerne har lagt ved siden av den siden; en status utenfor kan gi konflikt (#1108, `personal.i_konflikt`).';

-- Opptar en registrering med statusen `status` medarbeideren for den fordelte
-- statusen `ny` (`opptar` i `kladd.ts`, som `freeForNew`)? En lettere oppgave:
-- alltid. En vakt: når statusen ikke godtar den – unntatt en status fra en
-- felles aktivitet der vaktvalget har et svar som godtar vakten: aktiviteten
-- spør ikke medarbeideren, så den statusen er ikke et svar (§6.5). Aldri for en
-- status uten bemanningsbehov. Hjelperne her er i plpgsql, fordi de kalles per
-- rad fra andre funksjoner (supabase/AGENTS.md).
create function personal.opptar(regler jsonb, ny text, status text, fra_aktivitet boolean)
returns boolean
language plpgsql
immutable
set search_path = ''
as $$
declare
  def constant jsonb := personal.statusdef(regler, status);
begin
  if ny is null or not personal.fordeles(regler, ny) then
    return false;
  end if;
  if personal.oppgavenavn(regler, ny) is not null then
    return true;
  end if;
  if coalesce(def -> 'acceptsDuties', '[]'::jsonb) ? ny then
    return false;
  end if;
  return not (fra_aktivitet and exists (
    select 1 from jsonb_array_elements(regler -> 'statuses') s
    where coalesce(s ->> 'variantOf', s ->> 'id') = coalesce(def ->> 'variantOf', status)
      and coalesce(s -> 'acceptsDuties', '[]'::jsonb) ? ny
  ));
end;
$$;

-- Statusen slik kladdcellen kjenner den igjen (`settSom` i `kladd.ts`): for en
-- lettere oppgave er svarene på vaktvalget samme status (§6.4).
create function personal.sett_som(regler jsonb, ny text, status text)
returns text
language plpgsql
immutable
set search_path = ''
as $$
begin
  return case when personal.oppgavenavn(regler, ny) is not null
    then coalesce(personal.statusdef(regler, status) ->> 'variantOf', status) else status end;
end;
$$;

-- Statusene til dagens registreringer ved siden av kladdcellen (dem den ikke
-- erstatter), sortert. En status fra en aktivitet som ikke opptar medarbeideren
-- for cellens vakt, er ikke med: blir den medarbeiderens eget svar, er svaret nytt.
create function personal.kladdcelle_ser(c personal.kladdceller)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  regler constant jsonb := personal.regler_for(c.fagmiljo_id, c.dato);
begin
  return (
    select coalesce(jsonb_agg(s.status_id order by s.status_id), '[]'::jsonb)
    from (
      select distinct o.status_id from personal.oppforinger o
      where o.medarbeider_id = c.medarbeider_id and o.dato = c.dato
        and not exists (select 1 from jsonb_array_elements(personal.erstattede(c.erstatter)) x where (x ->> 'id')::uuid = o.id)
        and (o.aktivitet_rot is null or personal.opptar(regler, c.status_id, o.status_id, true))
    ) s
  );
end;
$$;

-- `sett` med statusene i `nye`, sortert og uten gjentakelser.
create function personal.sett_med(sett jsonb, nye jsonb)
returns jsonb
language plpgsql
immutable
set search_path = ''
as $$
begin
  return (
    select coalesce(jsonb_agg(s.x order by s.x), '[]'::jsonb)
    from (select distinct e.x from jsonb_array_elements_text(sett_med.sett || sett_med.nye) e (x)) s
  );
end;
$$;

-- En ny celle, og en celle som lagres på nytt (ny status, noe annet den
-- erstatter eller ny revisjon), har sett det som står der nå: en konflikt er
-- løst når planleggeren lagrer cellen igjen. Ellers står `sett` som den settes.
create function personal.kladdcelle_sett()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' or (new.status_id, new.erstatter, new.revisjon) is distinct from (old.status_id, old.erstatter, old.revisjon) then
    new.sett := personal.kladdcelle_ser(new);
  end if;
  return new;
end;
$$;

create trigger kladdceller_sett
before insert or update on personal.kladdceller
for each row execute function personal.kladdcelle_sett();

-- Kladdcellene som finnes, har sett det som står der i dag: ingen av dem kommer i
-- konflikt av denne migrasjonen.
update personal.kladdceller c set sett = personal.kladdcelle_ser(c);

-- --- Konflikten -----------------------------------------------------------------------

-- I konflikt: en registrering kladdcellen erstatter, er borte eller endret, dagen
-- har noe som ikke kan stå sammen med den nye statusen, eller dagen har fått en
-- status cellen ikke har sett, som opptar medarbeideren for den
-- (`kladdensFjerning`).
create or replace function personal.i_konflikt(c personal.kladdceller)
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  erstattet constant jsonb := personal.erstattede(c.erstatter);
  regler jsonb;
begin
  if exists (
    select 1 from jsonb_array_elements(erstattet) x
    where not exists (
      select 1 from personal.oppforinger o
      where o.id = (x ->> 'id')::uuid and o.revisjon = (x ->> 'revisjon')::bigint
        and o.medarbeider_id = c.medarbeider_id and o.dato = c.dato
    )
  ) then
    return true;
  end if;
  if c.status_id is null then
    return false;
  end if;
  regler := personal.regler_for(c.fagmiljo_id, c.dato);
  return exists (
    select 1 from personal.oppforinger o
    where o.medarbeider_id = c.medarbeider_id and o.dato = c.dato
      and not exists (select 1 from jsonb_array_elements(erstattet) x where (x ->> 'id')::uuid = o.id)
      and (not personal.kan_kombineres(regler, c.status_id, o.status_id)
        or (personal.opptar(regler, c.status_id, o.status_id, o.aktivitet_rot is not null)
          and not exists (
            select 1 from jsonb_array_elements_text(c.sett) s
            where personal.sett_som(regler, c.status_id, s) = personal.sett_som(regler, c.status_id, o.status_id))))
  );
end;
$$;

-- Som før, med `sett`, så appen vurderer konflikten selv når kalenderen endres.
create or replace function personal.kladdcelle_json(c personal.kladdceller)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  return jsonb_build_object(
    'medarbeider', c.medarbeider_id,
    'dato', c.dato,
    'revisjon', c.revisjon,
    'konflikt', personal.i_konflikt(c),
    'sett', c.sett,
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
    then jsonb_build_object('erstatter_alle', c.erstatter) else '{}'::jsonb end;
end;
$$;

-- --- Endringer i kalenderen: planleggernes egne statuser er sett av kladden ---------------
--
-- Som i `20261217220000_personal_flere_statuser_kladd.sql`, med ett tillegg
-- etter at radene er skrevet (merket #1108).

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
  -- Kladdcellene har sett noe nytt (#1108): kladden får ny revisjon, så de som har den åpen, henter den.
  kladd_endret boolean := false;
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

  if k is not null then
    -- Planleggerne ser kladden: statusene endringen la i cellene, har kladdcellene der sett (#1108), så de
    -- gir ikke konflikt etter `personal.i_konflikt`.
    update personal.kladdceller c set sett = personal.sett_med(c.sett, n.statuser)
    from (
      select (x ->> 'medarbeider')::uuid as medarbeider, (x ->> 'dato')::date as dato,
        jsonb_agg(distinct y ->> 'status') as statuser
      from jsonb_array_elements(endret) x
      join jsonb_array_elements(endringer) y
        on (y ->> 'medarbeider')::uuid = (x ->> 'medarbeider')::uuid and (y ->> 'dato')::date = (x ->> 'dato')::date
      where y ->> 'status' is not null
      group by 1, 2
    ) n
    where c.kladd_id = k and c.medarbeider_id = n.medarbeider and c.dato = n.dato
      and not c.sett @> n.statuser;
    kladd_endret := found;
    -- Det som går ut, er kladdcellene som ikke lenger kan legges over cellen (#1028): det de erstatter, er
    -- endret, eller det nye kan ikke stå sammen med kladdens status. Med én status per dag er det alle.
    delete from personal.kladdceller c using jsonb_array_elements(endret) x
    where c.kladd_id = k and c.medarbeider_id = (x ->> 'medarbeider')::uuid and c.dato = (x ->> 'dato')::date
      and personal.i_konflikt(c);
    if found or kladd_endret then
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

revoke all on function personal.kladdcelle_ser(personal.kladdceller) from public, anon, authenticated, service_role;
revoke all on function personal.sett_med(jsonb, jsonb) from public, anon, authenticated, service_role;
revoke all on function personal.kladdcelle_sett() from public, anon, authenticated, service_role;
revoke all on function personal.opptar(jsonb, text, text, boolean) from public, anon, authenticated, service_role;
revoke all on function personal.sett_som(jsonb, text, text) from public, anon, authenticated, service_role;
