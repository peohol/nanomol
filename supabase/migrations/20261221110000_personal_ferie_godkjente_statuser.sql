-- Personal: avspasering og andre statuser leder godkjenner, behandlet i fanen
-- Ferie som ferie lagt inn selv (#1236, Peder 21.12.2026 etter lederens ønske,
-- docs/personal.md §6.6).
--
-- Oppsettet får `vacation.approvalStatuses`: andre statuser enn feriestatusen
-- som leder godkjenner når medarbeideren legger dem inn selv (som
-- Avspasering). Et forløp av en slik status på datoer uten godkjenning er et
-- ønske av arten `status:<id>` (som `ferie` for feriestatusen), med de samme
-- vurderingene, den samme samlede bekreftelsen og det samme arkivet:
-- godkjent står statusen med haken, avvist fjernes den som ferie lagt inn
-- selv, og avslaget gir tilbake det den erstattet. Godkjenningen gjelder
-- statusen vedtaket godkjente (`personal.ferie_godkjent_status`): en dato som
-- får en annen status, mister den, med oppfølgingssaken som før.
--
-- 1. Arten i vurderingene og vedtakene kan også være `status:<id>`.
-- 2. Hjelperne som oversetter mellom art og status.
-- 3. Kontrollen av oppsettet (som `vacationRuleErrors` i ferie.ts): statusene
--    finnes, er ikke ønsker, bemannes ikke, står ikke to ganger og kan ikke stå
--    samme dag som en annen status leder godkjenner, så en dato har høyst én
--    godkjenning å gjelde.
-- 4. Vurderingene nullstilles når statusen deres får en annen art eller ikke
--    lenger behandles (før bare ønskestatusen).
-- 5.–8. Ønskene, vurderingen, bekreftelsen, godkjenningen, gjenopprettingen,
--    omgjøringen, avslaget, historikken, kalenderen og beskjedene gjelder alle
--    statusene, ikke bare feriestatusen.
--
-- Uten `approvalStatuses` i oppsettet er alt som før. Ingen registrering
-- endres; fagmiljøene får Avspasering i `*_personal_ferie_avspasering.sql`.
--
-- Tilbakeføring: fjern `approvalStatuses` i fanen Regler (vurderingene av
-- statusene nullstilles, vedtakene og godkjenningene står), og en ny
-- migrasjon som gjenoppretter funksjonene fra 20261220200000_personal_rester_1114.sql
-- og migrasjonene før den (`npm run db:vis -- <funksjon>`), og de to
-- kontrollene av arten.

-- --- 1. Arten -----------------------------------------------------------------------

-- Er teksten en art: `onske`, `ferie` eller `status:<id>` (#1236)?
create function personal.er_ferieart(art text)
returns boolean
language plpgsql
immutable
set search_path = ''
as $$
begin
  return art in ('onske', 'ferie') or art ~ '^status:[a-z0-9]+(-[a-z0-9]+)*$';
end;
$$;

-- validerer-eksisterende-rader: radene har `onske` eller `ferie`, som kontrollen fortsatt godtar.
alter table personal.ferievurderinger drop constraint ferievurderinger_art;
alter table personal.ferievurderinger add constraint ferievurderinger_art check (personal.er_ferieart(art));
alter table personal.ferievedtak drop constraint ferievedtak_art;
alter table personal.ferievedtak add constraint ferievedtak_art check (personal.er_ferieart(art));

-- --- 2. Hjelperne --------------------------------------------------------------------

-- Statusene medarbeiderne legger inn selv og leder godkjenner: feriestatusen og de andre
-- (`approvalStatuses`), som `approvalStatusesOf` i ferie.ts.
create function personal.ferie_godkjenningsstatuser(v jsonb)
returns text[]
language plpgsql
immutable
set search_path = ''
as $$
begin
  if v is null then
    return '{}'::text[];
  end if;
  return array(
    select t.s
    from unnest(array[v ->> 'vacationStatus'] || array(
      select jsonb_array_elements_text(case when jsonb_typeof(v -> 'approvalStatuses') = 'array' then v -> 'approvalStatuses' else '[]'::jsonb end)
    )) with ordinality t (s, n)
    where t.s is not null
    group by t.s
    order by min(t.n));
end;
$$;

-- Alle statusene ferieplanleggingen behandler: ønskestatusen og dem leder godkjenner.
create function personal.ferie_statuser(v jsonb)
returns text[]
language plpgsql
immutable
set search_path = ''
as $$
begin
  if v is null then
    return '{}'::text[];
  end if;
  return array(select s from unnest(array[v ->> 'wishStatus'] || personal.ferie_godkjenningsstatuser(v)) s where s is not null);
end;
$$;

-- Arten et forløp av statusen er, eller null når statusen ikke behandles (`artFor` i ferie.ts).
create function personal.ferie_art(v jsonb, status text)
returns text
language plpgsql
immutable
set search_path = ''
as $$
begin
  return case
    when v is null or status is null then null
    when status = v ->> 'wishStatus' then 'onske'
    when status = v ->> 'vacationStatus' then 'ferie'
    when status = any (personal.ferie_godkjenningsstatuser(v)) then 'status:' || status
  end;
end;
$$;

-- Statusen ønsket står med i kalenderen (`statusIArt` i ferie.ts). For `status:<id>` er det
-- statusen selv, også uten oppsettet.
create function personal.ferie_artstatus(v jsonb, art text)
returns text
language plpgsql
immutable
set search_path = ''
as $$
begin
  return case
    when art = 'onske' then v ->> 'wishStatus'
    when art = 'ferie' then v ->> 'vacationStatus'
    when art like 'status:%' then substr(art, char_length('status:') + 1)
  end;
end;
$$;

-- Statusen datoene har når ønsket er godkjent (`godkjentStatus` i ferie.ts): et ønske om fri blir
-- feriestatusen; det medarbeideren har lagt inn selv, står.
create function personal.ferie_godkjent_status(v jsonb, art text)
returns text
language plpgsql
immutable
set search_path = ''
as $$
begin
  return case when art = 'onske' then v ->> 'vacationStatus' else personal.ferie_artstatus(v, art) end;
end;
$$;

-- Ferieplanleggingen i den nyeste versjonen av oppsettet som har den, også når den er slått av
-- siden: godkjenningene gjelder fortsatt (som før i `personal.ferie_etter_dagendring`).
create function personal.ferieoppsett_sist(fagmiljo uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  return (
    select o.regler -> 'vacation'
    from personal.oppsett o
    where o.fagmiljo_id = ferieoppsett_sist.fagmiljo and o.regler ? 'vacation'
    order by o.versjon desc
    limit 1);
end;
$$;

-- --- 3. Kontrollen av oppsettet ------------------------------------------------------

CREATE OR REPLACE FUNCTION personal.oppsettformfeil(regler jsonb)
 RETURNS text[]
 LANGUAGE plpgsql
 IMMUTABLE
 SET search_path TO ''
AS $function$
declare
  feil text[];
  v jsonb;
  l jsonb;
  g jsonb;
  k text;
  id_form constant text := '^[a-z0-9]+(-[a-z0-9]+)*$';
  uuid_form constant text := '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$';
begin
  if jsonb_typeof(regler) is distinct from 'object' then
    return personal.oppsettformfeil_1028(regler);
  end if;
  feil := personal.oppsettformfeil_1028(regler - 'vacation' - 'staffingLevels');
  v := regler -> 'vacation';
  if v is not null and (jsonb_typeof(v) is distinct from 'object'
     or jsonb_typeof(v -> 'wishStatus') is distinct from 'string' or jsonb_typeof(v -> 'vacationStatus') is distinct from 'string'
     or (v ? 'changeNotice' and jsonb_typeof(v -> 'changeNotice') is distinct from 'string')
     or (v ? 'approvalStatuses' and (jsonb_typeof(v -> 'approvalStatuses') is distinct from 'array'
       or jsonb_array_length(v -> 'approvalStatuses') > 20
       or exists (select 1 from jsonb_array_elements(v -> 'approvalStatuses') x where jsonb_typeof(x) <> 'string')))
     or exists (select 1 from jsonb_object_keys(v) x where x not in ('wishStatus', 'vacationStatus', 'approvalStatuses', 'changeNotice'))) then
    feil := feil || 'Ferieplanleggingen har feil form.'::text;
  end if;
  l := regler -> 'staffingLevels';
  if l is not null then
    if jsonb_typeof(l) is distinct from 'object' or jsonb_typeof(l -> 'groups') is distinct from 'array'
       or jsonb_array_length(l -> 'groups') > 12
       or exists (select 1 from jsonb_object_keys(l) x where x <> 'groups') then
      feil := feil || 'Stillingsgruppene har feil form.'::text;
    else
      for g in select value from jsonb_array_elements(l -> 'groups') loop
        if jsonb_typeof(g) is distinct from 'object' or jsonb_typeof(g -> 'id') is distinct from 'string'
           or jsonb_typeof(g -> 'name') is distinct from 'string' or jsonb_typeof(g -> 'categories') is distinct from 'array'
           or exists (select 1 from jsonb_object_keys(g) x where x not in ('id', 'name', 'categories', 'vulnerableBelow', 'criticalBelow')) then
          feil := feil || 'Stillingsgruppene har feil form.'::text;
        elsif not (g ->> 'id' ~ id_form and char_length(g ->> 'id') <= 40) then
          feil := feil || 'Oppsettet har feil form: en ID kan bare ha små bokstaver, sifre og bindestrek.'::text;
        end if;
      end loop;
    end if;
  end if;
  -- Ingen tekst i ferieplanleggingen kan ligne et fødselsnummer (som resten av oppsettet).
  for k in
    select x #>> '{}' from jsonb_path_query(jsonb_build_array(v, l), 'strict $.**') x
    where jsonb_typeof(x) = 'string' and (x #>> '{}') !~ uuid_form
  loop
    if personal.ligner_fodselsnummer(k) then
      feil := feil || 'Oppsettet kan ikke inneholde tekst som ligner et fødselsnummer.'::text;
      exit;
    end if;
  end loop;
  return array(select distinct f from unnest(feil) f order by f);
end;
$function$;

CREATE OR REPLACE FUNCTION personal.oppsettfeil(regler jsonb)
 RETURNS text[]
 LANGUAGE plpgsql
 IMMUTABLE
 SET search_path TO ''
AS $function$
declare
  feil text[] := personal.oppsettfeil_1028(regler);
  v jsonb := regler -> 'vacation';
  l jsonb := regler -> 'staffingLevels';
  onske jsonb;
  ferie jsonb;
  g jsonb;
  ider text[] := '{}';
  stillinger text[] := '{}';
  c jsonb;
  terskel constant int := 50;
  ekstra text[];
  sett text[];
  alle text[];
  sx text;
  d jsonb;
  e jsonb;
begin
  -- Den semantiske kontrollen bare når formen er riktig.
  if cardinality(personal.oppsettformfeil(regler)) > 0 then
    return feil;
  end if;
  if v is not null then
    onske := personal.hovedstatusdef(regler, v ->> 'wishStatus');
    ferie := personal.hovedstatusdef(regler, v ->> 'vacationStatus');
    if onske is null or ferie is null then
      feil := feil || 'Ferieplanleggingen viser til en status som ikke finnes.'::text;
    end if;
    if onske is not null and (onske -> 'wish') is distinct from 'true'::jsonb then
      feil := feil || format('«%s» er ikke et ønske og kan ikke være ferieønsket.', onske ->> 'name');
    end if;
    if ferie is not null and ((ferie -> 'wish') = 'true'::jsonb or v ->> 'vacationStatus' = v ->> 'wishStatus') then
      feil := feil || format('«%s» er et ønske og kan ikke være ferien et ønske blir.', ferie ->> 'name');
    end if;
    if exists (
      select 1 from (values (onske), (ferie)) s (d)
      where s.d is not null and ((s.d -> 'uniquePerDay') = 'true'::jsonb
        or exists (select 1 from jsonb_array_elements(regler -> 'staffing') b where b ->> 'statusId' = s.d ->> 'id'))
    ) then
      feil := feil || 'Ferieplanleggingen kan ikke gjelde en status som bemannes.'::text;
    end if;
    -- De andre statusene leder godkjenner (#1236), som `approvalStatusErrors` i ferie.ts.
    ekstra := array(select jsonb_array_elements_text(coalesce(v -> 'approvalStatuses', '[]'::jsonb)));
    sett := array[v ->> 'wishStatus', v ->> 'vacationStatus'];
    foreach sx in array ekstra loop
      d := personal.hovedstatusdef(regler, sx);
      if d is null then
        feil := feil || 'Ferieplanleggingen viser til en status som ikke finnes.'::text;
      elsif (d -> 'wish') = 'true'::jsonb then
        feil := feil || format('«%s» er et ønske og kan ikke være en status leder godkjenner.', d ->> 'name');
      elsif (d -> 'uniquePerDay') = 'true'::jsonb
         or exists (select 1 from jsonb_array_elements(regler -> 'staffing') b where b ->> 'statusId' = sx) then
        feil := feil || 'Ferieplanleggingen kan ikke gjelde en status som bemannes.'::text;
      end if;
      if d is not null and sx = any (sett) then
        feil := feil || format('«%s» står flere ganger i ferieplanleggingen.', d ->> 'name');
      end if;
      sett := sett || sx;
    end loop;
    -- Ingen av dem kan stå samme dag som en annen status leder godkjenner, eller som seg selv.
    alle := array(select t.x from unnest(array[v ->> 'vacationStatus'] || ekstra) with ordinality t (x, n) group by t.x order by min(t.n));
    for i in 1 .. coalesce(cardinality(alle), 0) loop
      for j in i .. cardinality(alle) loop
        continue when cardinality(ekstra) = 0 or not (alle[i] = any (ekstra) or alle[j] = any (ekstra));
        d := personal.hovedstatusdef(regler, alle[i]);
        e := personal.hovedstatusdef(regler, alle[j]);
        continue when d is null or e is null;
        if i = j and (d -> 'repeatable') = 'true'::jsonb then
          feil := feil || format('«%s» kan stå flere ganger samme dag og kan ikke være en status leder godkjenner.', d ->> 'name');
        elsif i <> j and coalesce(d -> 'combinesWith', '[]'::jsonb) ? alle[j] and coalesce(e -> 'combinesWith', '[]'::jsonb) ? alle[i] then
          feil := feil || format('«%s» og «%s» kan stå samme dag og kan ikke begge være statuser leder godkjenner.', d ->> 'name', e ->> 'name');
        end if;
      end loop;
    end loop;
    if v ? 'changeNotice' and (btrim(v ->> 'changeNotice') = '' or char_length(v ->> 'changeNotice') > 300) then
      feil := feil || 'Teksten ved endring av godkjent ferie må ha 1–300 tegn.'::text;
    end if;
  end if;
  if l is not null then
    for g in select value from jsonb_array_elements(l -> 'groups') loop
      if g ->> 'id' = any (ider) then
        feil := feil || format('Stillingsgruppen «%s» finnes flere ganger.', g ->> 'id');
      end if;
      ider := ider || (g ->> 'id');
      if btrim(g ->> 'name') = '' or char_length(g ->> 'name') > 60 then
        feil := feil || 'En stillingsgruppe må ha et navn på 1–60 tegn.'::text;
      end if;
      if jsonb_array_length(g -> 'categories') = 0 or jsonb_array_length(g -> 'categories') > 60
         or exists (select 1 from jsonb_array_elements(g -> 'categories') x
                    where jsonb_typeof(x) <> 'string' or char_length(x #>> '{}') not between 1 and 60) then
        feil := feil || format('«%s» må ha minst én stilling.', g ->> 'name');
      end if;
      for c in select value from jsonb_array_elements(g -> 'categories') loop
        if c #>> '{}' = any (stillinger) then
          feil := feil || 'En stilling kan bare høre til én stillingsgruppe.'::text;
        end if;
        stillinger := stillinger || (c #>> '{}');
      end loop;
      if not (personal.json_heltall(g -> 'vulnerableBelow', 0, terskel) and personal.json_heltall(g -> 'criticalBelow', 0, terskel)) then
        feil := feil || format('Tersklene for «%s» må være hele tall mellom 0 og %s.', g ->> 'name', terskel);
      elsif (g ->> 'criticalBelow')::int > (g ->> 'vulnerableBelow')::int then
        feil := feil || format('«%s»: grensen for svært sårbar kan ikke være over grensen for sårbar.', g ->> 'name');
      end if;
    end loop;
  end if;
  return array(select distinct f from unnest(feil) f order by f);
end;
$function$;

-- --- 4. Vurderingene når statusene i oppsettet endres --------------------------------

CREATE OR REPLACE FUNCTION personal.oppsett_onskestatus()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  ny constant jsonb := new.regler -> 'vacation';
  forrige jsonb;
begin
  if ny is null then
    return null;
  end if;
  select o.regler -> 'vacation' into forrige
  from personal.oppsett o
  where o.fagmiljo_id = new.fagmiljo_id and o.versjon < new.versjon and o.regler ? 'vacation'
  order by o.versjon desc
  limit 1;
  if forrige is null then
    return null;
  end if;
  -- En vurdering gjelder ønsker av én status (arten): har statusen fått en annen art, eller
  -- behandles den ikke lenger (#1236), er det nye ønsker, og vurderingen nullstilles.
  -- Samme lås som vurderingen og bekreftelsen, medarbeiderne i fast rekkefølge.
  perform personal.las_ferieonsker(x.id)
  from (select distinct r.medarbeider_id as id from personal.ferievurderinger r
        where r.fagmiljo_id = new.fagmiljo_id
          and personal.ferie_art(ny, personal.ferie_artstatus(forrige, r.art)) is distinct from r.art
        order by 1) x;
  delete from personal.ferievurderinger r
  where r.fagmiljo_id = new.fagmiljo_id
    and personal.ferie_art(ny, personal.ferie_artstatus(forrige, r.art)) is distinct from r.art;
  return null;
end;
$function$;

-- --- 5. Ønskene, vurderingen og bekreftelsen ------------------------------------------

CREATE OR REPLACE FUNCTION personal.ferieonsker(fagmiljo uuid, medarbeider uuid DEFAULT NULL::uuid)
 RETURNS TABLE(medarbeider_id uuid, art text, fra date, til date, datoer date[], arbeidsdager integer, merknader text[])
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  with i as (
    select r -> 'vacation' ->> 'wishStatus' as onske, r -> 'vacation' ->> 'vacationStatus' as ferie,
      personal.ferie_godkjenningsstatuser(r -> 'vacation') as egne,
      coalesce((r -> 'periodsBridgeDaysOff') = 'true'::jsonb, false) as bro, r as regler,
      personal.i_dag(ferieonsker.fagmiljo) as i_dag
    from (select (personal.gjeldende_oppsett(ferieonsker.fagmiljo)).regler as r) x
    where x.r ? 'vacation'
  ),
  d as (
    select o.medarbeider_id, o.dato, o.merknad, o.serie, o.status_id,
      case when o.status_id = i.onske then 'onske' when o.status_id = i.ferie then 'ferie' else 'status:' || o.status_id end as art
    from i
    join personal.oppforinger o
      on o.fagmiljo_id = ferieonsker.fagmiljo
      and (ferieonsker.medarbeider is null or o.medarbeider_id = ferieonsker.medarbeider)
      and o.dato >= i.i_dag - 400
      and (o.status_id = i.onske or (o.status_id = any (i.egne) and not exists (
        select 1 from personal.feriegodkjenninger g where g.medarbeider_id = o.medarbeider_id and g.dato = o.dato)))
  ),
  n as (
    select d.*, lag(d.dato) over w as forrige, lag(d.serie) over w as forrige_serie
    from d
    window w as (partition by d.medarbeider_id, d.art order by d.dato)
  ),
  s as (
    select n.*,
      case
        when n.forrige is null then 1
        when n.forrige = n.dato - 1 then 0
        when (n.dato - n.forrige <= 10 or n.serie is not null or n.forrige_serie is not null)
          and personal.kjeden_bindes(ferieonsker.fagmiljo, n.medarbeider_id, n.status_id, (select i.bro from i), n.forrige, n.forrige_serie, n.dato, n.serie) then 0
        else 1
      end as ny
    from n
  ),
  o as (
    select s.*, sum(s.ny) over (partition by s.medarbeider_id, s.art order by s.dato) as gruppe
    from s
  ),
  f as (
    select o.medarbeider_id, o.art, min(o.dato) as fra, max(o.dato) as til, array_agg(o.dato order by o.dato) as datoer,
      coalesce(array_agg(distinct o.merknad) filter (where o.merknad is not null), '{}') as merknader
    from o
    group by o.medarbeider_id, o.art, o.gruppe
  )
  select f.medarbeider_id, f.art, f.fra, f.til, f.datoer,
    (select count(*)::integer from generate_series(f.fra, f.til, interval '1 day') g (x)
     where personal.dagtype((select i.regler from i), g.x::date) = 'work'),
    f.merknader
  from f
  where f.til >= (select i.i_dag from i)
$function$;

CREATE OR REPLACE FUNCTION public.personal_vurder_ferie(fagmiljo uuid, medarbeider uuid, art text, fra date, til date, deler jsonb, revisjon integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  feil text;
  v personal.ferievurderinger;
  ingen boolean;
  ds date[];
begin
  perform personal.krev_skrivetilgang(personal_vurder_ferie.fagmiljo, 'view');
  perform personal.krev_ferieansvar(personal_vurder_ferie.fagmiljo);
  if not coalesce(personal.er_ferieart(personal_vurder_ferie.art), false) then
    raise exception 'Ukjent art.' using errcode = '22023';
  end if;
  feil := personal.ferie_delefeil(personal_vurder_ferie.fra, personal_vurder_ferie.til, personal_vurder_ferie.deler);
  if feil is not null then
    raise exception '%', feil using errcode = '22023';
  end if;
  if not exists (select 1 from personal.medarbeidere m where m.id = personal_vurder_ferie.medarbeider and m.fagmiljo_id = personal_vurder_ferie.fagmiljo) then
    raise exception 'Ukjent medarbeider.' using errcode = '22023';
  end if;

  perform personal.las_ferieonsker(personal_vurder_ferie.medarbeider);
  select w.datoer into ds
  from personal.ferieonsker(personal_vurder_ferie.fagmiljo, personal_vurder_ferie.medarbeider) w
  where w.art = personal_vurder_ferie.art and w.fra = personal_vurder_ferie.fra and w.til = personal_vurder_ferie.til;
  if ds is null then
    raise exception 'Ønsket er endret siden det ble hentet. Hent det på nytt.' using errcode = 'PT409';
  end if;
  select * into v from personal.ferievurderinger x
  where x.medarbeider_id = personal_vurder_ferie.medarbeider and x.art = personal_vurder_ferie.art
    and x.fra = personal_vurder_ferie.fra and x.til = personal_vurder_ferie.til
  for update;
  -- En vurdering av andre datoer med de samme endene gjelder ikke lenger (fanen viste den ikke).
  if v.id is not null and v.datoer <> ds then
    delete from personal.ferievurderinger x where x.id = v.id;
    v := null;
  end if;
  if (v.id is null) <> (personal_vurder_ferie.revisjon is null) or v.revisjon <> personal_vurder_ferie.revisjon then
    raise exception 'Vurderingen er endret av en annen siden den ble hentet. Hent den på nytt.' using errcode = 'PT409';
  end if;

  ingen := jsonb_array_length(personal_vurder_ferie.deler) = 1 and (personal_vurder_ferie.deler -> 0 ->> 'vurdering') is null;
  -- Delene lagres i samme form uansett hva klienten sendte: `{fra, til}` og vurderingen når den finnes.
  personal_vurder_ferie.deler := (
    select jsonb_agg(jsonb_strip_nulls(jsonb_build_object('fra', d ->> 'fra', 'til', d ->> 'til', 'vurdering', d ->> 'vurdering')) order by n)
    from jsonb_array_elements(personal_vurder_ferie.deler) with ordinality y (d, n)
  );
  if ingen then
    delete from personal.ferievurderinger x where x.id = v.id;
    return null;
  elsif v.id is null then
    insert into personal.ferievurderinger (fagmiljo_id, medarbeider_id, art, fra, til, datoer, deler, vurdert_av, vurdert_som)
    values (personal_vurder_ferie.fagmiljo, personal_vurder_ferie.medarbeider, personal_vurder_ferie.art, personal_vurder_ferie.fra,
      personal_vurder_ferie.til, ds, personal_vurder_ferie.deler, (select auth.uid()), personal.meg(personal_vurder_ferie.fagmiljo, (select auth.uid())))
    returning * into v;
  else
    update personal.ferievurderinger x
    set deler = personal_vurder_ferie.deler, revisjon = x.revisjon + 1, vurdert_av = (select auth.uid()),
      vurdert_som = personal.meg(personal_vurder_ferie.fagmiljo, (select auth.uid())), vurdert_kl = now()
    where x.id = v.id
    returning * into v;
  end if;
  return personal.ferievurdering_json(v);
exception when unique_violation then
  raise exception 'Vurderingen er endret av en annen siden den ble hentet. Hent den på nytt.' using errcode = 'PT409';
end;
$function$;

CREATE OR REPLACE FUNCTION public.personal_bekreft_ferie(fagmiljo uuid, bekreftelse uuid, vurderinger jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  aktor constant uuid := (select auth.uid());
  innst jsonb;
  tidligere personal.feriebekreftelser;
  x jsonb;
  v personal.ferievurderinger;
  vs personal.ferievurderinger[] := '{}';
  del jsonb;
  dfra date;
  dtil date;
  status_i_art text;
  i_dag date;
  datoer date[];
  alle_datoer date[] := '{}';
  endringer jsonb := '[]';
  planer jsonb := '[]';
  pl jsonb;
  vid uuid;
  vedtak uuid[] := '{}';
  godkjent integer := 0;
  avvist integer := 0;
  resultat jsonb;
begin
  perform personal.krev_skrivetilgang(personal_bekreft_ferie.fagmiljo, 'view');
  perform personal.krev_ferieansvar(personal_bekreft_ferie.fagmiljo);
  if personal_bekreft_ferie.bekreftelse is null then
    raise exception 'Bekreftelsen mangler.' using errcode = '22023';
  end if;
  if jsonb_typeof(personal_bekreft_ferie.vurderinger) is distinct from 'array'
     or jsonb_array_length(personal_bekreft_ferie.vurderinger) not between 1 and 500
     or exists (
       select 1 from jsonb_array_elements(personal_bekreft_ferie.vurderinger) y
       where jsonb_typeof(y) is distinct from 'object' or jsonb_typeof(y -> 'id') is distinct from 'string'
         or (y ->> 'id') !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
         or not personal.er_heltall(y -> 'revisjon')
     ) then
    raise exception 'Vurderingene må være en liste med 1–500 vurderinger med ID og revisjon.' using errcode = '22023';
  end if;
  if (select count(distinct y ->> 'id') from jsonb_array_elements(personal_bekreft_ferie.vurderinger) y)
     <> jsonb_array_length(personal_bekreft_ferie.vurderinger) then
    raise exception 'Samme vurdering er med flere ganger.' using errcode = '22023';
  end if;

  -- Et nytt forsøk med den samme bekreftelsen gir det første svaret.
  perform pg_advisory_xact_lock(hashtextextended('personal.feriebekreftelse:' || personal_bekreft_ferie.bekreftelse::text, 0));
  select * into tidligere from personal.feriebekreftelser b where b.id = personal_bekreft_ferie.bekreftelse;
  if found then
    if tidligere.fagmiljo_id <> personal_bekreft_ferie.fagmiljo or tidligere.aktor is distinct from aktor then
      raise exception 'Bekreftelsen er brukt før.' using errcode = '22023';
    end if;
    return tidligere.svar;
  end if;

  innst := personal.ferieoppsett(personal_bekreft_ferie.fagmiljo);
  if innst is null then
    raise exception 'Fagmiljøet har ikke ferieplanlegging i oppsettet.' using errcode = '22023';
  end if;
  -- Endringene fra fanen lager ingen oppfølgingssak (utløseren under).
  perform set_config('personal.ferievedtak', 'ja', true);

  -- Låsene i samme rekkefølge som en endring i kalenderen (oppsettet, datoene, så ønskene, i
  -- `personal.ferie_etter_dagendring`), så de aldri venter på hverandre i ring. Datoene er
  -- vurderingenes, som aldri endrer endene sine; en vurdering som er borte eller endret, stoppes under.
  select coalesce(array_agg(distinct g::date order by g::date), '{}') into alle_datoer
  from jsonb_array_elements(personal_bekreft_ferie.vurderinger) y
  join personal.ferievurderinger r on r.id = (y ->> 'id')::uuid and r.fagmiljo_id = personal_bekreft_ferie.fagmiljo
  cross join generate_series(r.fra, r.til, interval '1 day') g;
  perform personal.las_oppsett(personal_bekreft_ferie.fagmiljo);
  perform personal.las_dag(personal_bekreft_ferie.fagmiljo, d) from unnest(alle_datoer) d;
  -- Medarbeiderne i fast rekkefølge, så to bekreftelser ikke venter på hverandre.
  perform personal.las_ferieonsker(m.id)
  from (
    select distinct r.medarbeider_id as id
    from jsonb_array_elements(personal_bekreft_ferie.vurderinger) y
    join personal.ferievurderinger r on r.id = (y ->> 'id')::uuid
    order by 1
  ) m;

  for x in select y from jsonb_array_elements(personal_bekreft_ferie.vurderinger) y order by y ->> 'id' loop
    select * into v from personal.ferievurderinger r
    where r.id = (x ->> 'id')::uuid and r.fagmiljo_id = personal_bekreft_ferie.fagmiljo
    for update;
    if not found or v.revisjon <> (x ->> 'revisjon')::integer or not exists (
      select 1 from personal.ferieonsker(personal_bekreft_ferie.fagmiljo, v.medarbeider_id) w
      where w.art = v.art and w.fra = v.fra and w.til = v.til and w.datoer = v.datoer
    ) then
      raise exception 'Vurderingene er endret siden de ble hentet. Hent dem på nytt og bekreft igjen.' using errcode = 'PT409';
    end if;
    vs := vs || v;
  end loop;

  -- Planen per del: hvilke registreringer som endres, og datoene vedtaket gjelder. Bare fra i dag:
  -- passerte dager i et ønske som har begynt, står som de ble.
  i_dag := personal.i_dag(personal_bekreft_ferie.fagmiljo);
  foreach v in array vs loop
    status_i_art := personal.ferie_artstatus(innst, v.art);
    for del in select d from jsonb_array_elements(v.deler) d loop
      continue when del ->> 'vurdering' is null;
      dfra := (del ->> 'fra')::date;
      dtil := (del ->> 'til')::date;
      datoer := array(
        select o.dato from personal.oppforinger o
        where o.medarbeider_id = v.medarbeider_id and o.status_id = status_i_art and o.dato between greatest(dfra, i_dag) and dtil
          and not exists (select 1 from personal.feriegodkjenninger g where g.medarbeider_id = o.medarbeider_id and g.dato = o.dato)
        order by o.dato);
      continue when cardinality(datoer) = 0;
      planer := planer || jsonb_build_array(jsonb_build_object(
        'vurdering', v.id, 'medarbeider', v.medarbeider_id, 'art', v.art, 'beslutning', case del ->> 'vurdering' when 'godkjenn' then 'godkjent' else 'avvist' end,
        'fra', datoer[1], 'til', datoer[cardinality(datoer)], 'datoer', to_jsonb(datoer)));
      -- Et ønske som godkjennes, får feriestatusen; det som avvises, fjernes. Det medarbeideren har lagt inn selv
      -- (ferie eller en annen status leder godkjenner, #1236) og som godkjennes, står.
      if not (v.art <> 'onske' and del ->> 'vurdering' = 'godkjenn') then
        endringer := endringer || coalesce((
          select jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
              'medarbeider', o.medarbeider_id, 'dato', o.dato, 'oppforing', o.id, 'revisjon', o.revisjon,
              'status', case del ->> 'vurdering' when 'godkjenn' then innst ->> 'vacationStatus' end,
              'tid', case when del ->> 'vurdering' = 'godkjenn' and o.fra_min is not null then jsonb_build_object('start', o.fra_min, 'end', o.til_min) end,
              'merknad', case when del ->> 'vurdering' = 'godkjenn' then o.merknad end,
              'laast', case when del ->> 'vurdering' = 'godkjenn' then o.laast end)) || jsonb_build_object('status',
                case del ->> 'vurdering' when 'godkjenn' then to_jsonb(innst ->> 'vacationStatus') else 'null'::jsonb end,
                'revisjon', o.revisjon)
            order by o.dato)
          from personal.oppforinger o
          where o.medarbeider_id = v.medarbeider_id and o.status_id = status_i_art and o.dato = any (datoer)
        ), '[]'::jsonb);
      end if;
    end loop;
  end loop;

  -- Godkjenningene først; så avvisningene, som loggen merker (`ferieavslag`) og som gir tilbake det de erstattet.
  perform personal.skriv_kalender_internt(personal_bekreft_ferie.fagmiljo, (
    select coalesce(jsonb_agg(e order by n), '[]'::jsonb) from jsonb_array_elements(endringer) with ordinality y (e, n) where e -> 'status' <> 'null'::jsonb));
  perform personal.ferie_avvis(personal_bekreft_ferie.fagmiljo, (
    select coalesce(jsonb_agg(e order by n), '[]'::jsonb) from jsonb_array_elements(endringer) with ordinality y (e, n) where e -> 'status' = 'null'::jsonb));

  insert into personal.feriebekreftelser (id, fagmiljo_id, aktor, svar)
  values (personal_bekreft_ferie.bekreftelse, personal_bekreft_ferie.fagmiljo, aktor, '{}');

  for pl in select y from jsonb_array_elements(planer) y loop
    vid := personal.ferie_vedta(personal_bekreft_ferie.fagmiljo, (pl ->> 'medarbeider')::uuid, pl ->> 'art', pl ->> 'beslutning',
      array(select d::date from jsonb_array_elements_text(pl -> 'datoer') d), personal_bekreft_ferie.bekreftelse, null);
    vedtak := vedtak || vid;
    if pl ->> 'beslutning' = 'godkjent' then
      godkjent := godkjent + 1;
    else
      avvist := avvist + 1;
    end if;
  end loop;

  delete from personal.ferievurderinger r where r.id = any (array(select (y ->> 'id')::uuid from jsonb_array_elements(personal_bekreft_ferie.vurderinger) y));

  resultat := jsonb_build_object('godkjent', godkjent, 'avvist', avvist, 'vedtak', to_jsonb(vedtak));
  update personal.feriebekreftelser b set svar = resultat where b.id = personal_bekreft_ferie.bekreftelse;
  return resultat;
end;
$function$;

-- --- 6. Godkjenningen gjelder statusen vedtaket godkjente ----------------------------

CREATE OR REPLACE FUNCTION personal.ferie_etter_dagendring(fagmiljo uuid, medarbeider uuid, dato date)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  g personal.feriegodkjenninger;
  m personal.medarbeidere;
  aktor constant uuid := (select auth.uid());
  feriestatus text;
  avklart boolean;
  som uuid;
begin
  select * into g from personal.feriegodkjenninger x
  where x.medarbeider_id = ferie_etter_dagendring.medarbeider and x.dato = ferie_etter_dagendring.dato
  for update;
  if found then
    -- Statusen vedtaket godkjente: feriestatusen, eller den andre statusen leder godkjente (#1236).
    select personal.ferie_godkjent_status(personal.ferieoppsett_sist(ferie_etter_dagendring.fagmiljo), v.art) into feriestatus
    from personal.ferievedtak v
    where v.id = g.vedtak_id;
  end if;
  if feriestatus is not null and not exists (
    select 1 from personal.oppforinger o
    where o.medarbeider_id = ferie_etter_dagendring.medarbeider and o.dato = ferie_etter_dagendring.dato
      and o.status_id = feriestatus
  ) then
    delete from personal.feriegodkjenninger x where x.medarbeider_id = g.medarbeider_id and x.dato = g.dato;
    select * into m from personal.medarbeidere x where x.id = g.medarbeider_id;
    if coalesce(current_setting('personal.ferievedtak', true), '') <> 'ja'
       and g.dato >= personal.i_dag(g.fagmiljo_id)
       and personal.aktiv_paa(m, g.dato) then
      avklart := aktor is not null and personal.er_ferieansvarlig(g.fagmiljo_id, aktor);
      som := case when aktor is not null then personal.meg(g.fagmiljo_id, aktor) end;
      insert into personal.feriesaker as s (fagmiljo_id, medarbeider_id, vedtak_id, fjernet, endret_av, endret_som, avklart_kl, avklart_av, avklart_som)
      values (g.fagmiljo_id, g.medarbeider_id, g.vedtak_id, array[g.dato], aktor, som,
        case when avklart then now() end, case when avklart then aktor end, case when avklart then som end)
      on conflict on constraint feriesaker_en_per_transaksjon do update
      set fjernet = array(select distinct u from unnest(s.fjernet || excluded.fjernet) u order by 1);
    end if;
  end if;

  perform personal.rydd_ferievurderinger(ferie_etter_dagendring.fagmiljo, ferie_etter_dagendring.medarbeider, ferie_etter_dagendring.dato);
end;
$function$;

CREATE OR REPLACE FUNCTION personal.feriesak_gjenopprettbare(s personal.feriesaker)
 RETURNS date[]
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  feriestatus constant text := personal.ferie_godkjent_status(personal.ferieoppsett(s.fagmiljo_id),
    (select v.art from personal.ferievedtak v where v.id = s.vedtak_id));
  i_dag constant date := personal.i_dag(s.fagmiljo_id);
begin
  if s.avklart_kl is not null
     or exists (select 1 from personal.ferievedtak v where v.id = s.vedtak_id and v.opphevet_kl is not null) then
    return '{}'::date[];
  end if;
  return array(
    select d from unnest(s.fjernet) d
    where not d = any (s.gjenopprettet) and d >= i_dag
      and (personal.ferie_ledig(s.medarbeider_id, d)
        or (feriestatus is not null and personal.ferie_uten_godkjenning(s.medarbeider_id, d, feriestatus)))
    order by d);
end;
$function$;

CREATE OR REPLACE FUNCTION public.personal_gjenopprett_feriesak(fagmiljo uuid, sak uuid, datoer date[])
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  aktor constant uuid := (select auth.uid());
  innst jsonb;
  s personal.feriesaker;
  ds date[];
  ledige date[];
begin
  perform personal.krev_skrivetilgang(personal_gjenopprett_feriesak.fagmiljo, 'view');
  perform personal.krev_ferieansvar(personal_gjenopprett_feriesak.fagmiljo);
  if coalesce(cardinality(personal_gjenopprett_feriesak.datoer), 0) = 0 then
    raise exception 'Datoene mangler.' using errcode = '22023';
  end if;
  innst := personal.ferieoppsett(personal_gjenopprett_feriesak.fagmiljo);
  if innst is null then
    raise exception 'Fagmiljøet har ikke ferieplanlegging i oppsettet.' using errcode = '22023';
  end if;
  select * into s from personal.feriesaker x
  where x.id = personal_gjenopprett_feriesak.sak and x.fagmiljo_id = personal_gjenopprett_feriesak.fagmiljo;
  if not found then
    raise exception 'Ukjent sak.' using errcode = '22023';
  end if;

  perform set_config('personal.ferievedtak', 'ja', true);
  -- Låsene i samme rekkefølge som en endring i kalenderen: oppsettet, datoene, så ønskene.
  perform personal.las_oppsett(personal_gjenopprett_feriesak.fagmiljo);
  perform personal.las_dag(personal_gjenopprett_feriesak.fagmiljo, d) from (select distinct d from unnest(s.fjernet) d order by 1) x;
  perform personal.las_ferieonsker(s.medarbeider_id);
  select * into s from personal.feriesaker x where x.id = s.id for update;

  ds := personal.feriesak_gjenopprettbare(s);
  if ds is distinct from array(select distinct d from unnest(personal_gjenopprett_feriesak.datoer) d order by 1) then
    raise exception 'Kalenderen eller saken er endret siden den ble hentet. Hent den på nytt.' using errcode = 'PT409';
  end if;

  -- Bare de ledige datoene skrives: der ferien alt står, beholder registreringen klokkeslettet og merknaden.
  ledige := array(select d from unnest(ds) d where personal.ferie_ledig(s.medarbeider_id, d) order by d);
  if cardinality(ledige) > 0 then
    perform personal.skriv_kalender_internt(personal_gjenopprett_feriesak.fagmiljo, (
      select jsonb_agg(jsonb_build_object('medarbeider', s.medarbeider_id, 'dato', d,
          'status', personal.ferie_godkjent_status(innst, (select v.art from personal.ferievedtak v where v.id = s.vedtak_id))) order by d)
      from unnest(ledige) d));
  end if;
  insert into personal.feriegodkjenninger (medarbeider_id, dato, fagmiljo_id, vedtak_id)
  select s.medarbeider_id, d, personal_gjenopprett_feriesak.fagmiljo, s.vedtak_id from unnest(ds) d
  on conflict (medarbeider_id, dato) do update set vedtak_id = excluded.vedtak_id;

  update personal.feriesaker x
  set gjenopprettet = array(select distinct d from unnest(x.gjenopprettet || ds) d order by 1),
    avklart_kl = case when x.fjernet <@ (x.gjenopprettet || ds) then now() end,
    avklart_av = case when x.fjernet <@ (x.gjenopprettet || ds) then aktor end,
    avklart_som = case when x.fjernet <@ (x.gjenopprettet || ds) then personal.meg(personal_gjenopprett_feriesak.fagmiljo, aktor) end
  where x.id = s.id
  returning * into s;
  return personal.feriesak_json(s);
end;
$function$;

CREATE OR REPLACE FUNCTION public.personal_omgjor_ferievedtak(fagmiljo uuid, vedtak uuid, beslutning text, datoer date[])
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  aktor constant uuid := (select auth.uid());
  som uuid;
  innst jsonb;
  v personal.ferievedtak;
  ds date[];
  ny uuid;
  godkjent_status text;
begin
  perform personal.krev_skrivetilgang(personal_omgjor_ferievedtak.fagmiljo, 'view');
  perform personal.krev_ferieansvar(personal_omgjor_ferievedtak.fagmiljo);
  if personal_omgjor_ferievedtak.beslutning is null or personal_omgjor_ferievedtak.beslutning not in ('godkjent', 'avvist', 'ikke_vurdert') then
    raise exception 'Ukjent beslutning.' using errcode = '22023';
  end if;
  innst := personal.ferieoppsett(personal_omgjor_ferievedtak.fagmiljo);
  if innst is null then
    raise exception 'Fagmiljøet har ikke ferieplanlegging i oppsettet.' using errcode = '22023';
  end if;
  select * into v from personal.ferievedtak x
  where x.id = personal_omgjor_ferievedtak.vedtak and x.fagmiljo_id = personal_omgjor_ferievedtak.fagmiljo;
  if not found then
    raise exception 'Ukjent vedtak.' using errcode = '22023';
  end if;
  if v.beslutning = personal_omgjor_ferievedtak.beslutning then
    raise exception 'Vedtaket har alt den beslutningen.' using errcode = '22023';
  end if;
  -- Statusen datoene har som godkjent: feriestatusen, eller den andre statusen leder godkjente (#1236).
  godkjent_status := personal.ferie_godkjent_status(innst, v.art);

  perform set_config('personal.ferievedtak', 'ja', true);
  -- Låsene i samme rekkefølge som en endring i kalenderen: oppsettet, datoene, så ønskene.
  perform personal.las_oppsett(personal_omgjor_ferievedtak.fagmiljo);
  perform personal.las_dag(personal_omgjor_ferievedtak.fagmiljo, d) from (select distinct d from unnest(v.datoer) d order by 1) x;
  perform personal.las_ferieonsker(v.medarbeider_id);
  select * into v from personal.ferievedtak x where x.id = v.id for update;
  if v.opphevet_kl is not null then
    raise exception 'Vedtaket er alt omgjort. Hent arkivet på nytt.' using errcode = 'PT409';
  end if;
  ds := personal.ferie_omgjorbare(v);
  if ds is distinct from array(select distinct d from unnest(personal_omgjor_ferievedtak.datoer) d order by 1) then
    raise exception 'Kalenderen er endret siden arkivet ble hentet. Hent det på nytt.' using errcode = 'PT409';
  end if;
  if cardinality(ds) = 0 then
    raise exception 'Ingen av dagene kan endres: kalenderen er endret siden vedtaket.' using errcode = '22023';
  end if;

  som := personal.meg(personal_omgjor_ferievedtak.fagmiljo, aktor);
  update personal.ferievedtak x set opphevet_kl = now(), opphevet_av = aktor, opphevet_som = som where x.id = v.id;

  if v.beslutning = 'godkjent' then
    delete from personal.feriegodkjenninger g where g.vedtak_id = v.id and g.dato = any (ds);
    update personal.feriesaker s set avklart_kl = now(), avklart_av = aktor, avklart_som = som
    where s.vedtak_id = v.id and s.avklart_kl is null;
    if personal_omgjor_ferievedtak.beslutning = 'avvist' then
      -- Fjernet som en avvisning (`ferieavslag` i loggen, skjult i historikken for andre).
      perform personal.ferie_avvis(personal_omgjor_ferievedtak.fagmiljo, (
        select jsonb_agg(jsonb_build_object('medarbeider', o.medarbeider_id, 'dato', o.dato, 'oppforing', o.id, 'revisjon', o.revisjon, 'status', null)
          order by o.dato)
        from personal.oppforinger o
        where o.medarbeider_id = v.medarbeider_id and o.dato = any (ds) and o.status_id = godkjent_status));
      ny := personal.ferie_vedta(personal_omgjor_ferievedtak.fagmiljo, v.medarbeider_id, v.art, 'avvist', ds, null, v.id);
    elsif v.art = 'onske' then
      perform personal.skriv_kalender_internt(personal_omgjor_ferievedtak.fagmiljo, (
        select jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
            'medarbeider', o.medarbeider_id, 'dato', o.dato, 'oppforing', o.id, 'revisjon', o.revisjon, 'status', innst ->> 'wishStatus',
            'tid', case when o.fra_min is not null then jsonb_build_object('start', o.fra_min, 'end', o.til_min) end,
            'merknad', o.merknad, 'laast', o.laast))
          order by o.dato)
        from personal.oppforinger o
        where o.medarbeider_id = v.medarbeider_id and o.dato = any (ds) and o.status_id = godkjent_status));
    end if;
  else
    update personal.ferieavslag a set slettet_kl = coalesce(a.slettet_kl, now()) where a.vedtak_id = v.id;
    -- Det avslaget ga tilbake, går ut; så legges hver registrering inn som ny (registreringsformen).
    perform personal.skriv_kalender_internt(personal_omgjor_ferievedtak.fagmiljo, (
      select jsonb_agg(y.endring order by y.dato, y.nr)
      from (
        select o.dato, 0::bigint as nr,
          jsonb_build_object('medarbeider', o.medarbeider_id, 'dato', o.dato, 'oppforing', o.id, 'revisjon', o.revisjon, 'status', null) as endring
        from personal.oppforinger o
        where o.medarbeider_id = v.medarbeider_id and o.dato = any (ds) and o.aktivitet_rot is null
        union all
        select d, coalesce(e.id, 1),
          jsonb_strip_nulls(jsonb_build_object('tid', e.foer -> 'tid', 'merknad', e.foer -> 'merknad', 'laast', e.foer -> 'laast'))
          || jsonb_build_object('medarbeider', v.medarbeider_id, 'dato', d, 'oppforing', null, 'revisjon', null, 'status',
            case when personal_omgjor_ferievedtak.beslutning = 'godkjent' or v.art <> 'onske' then godkjent_status else innst ->> 'wishStatus' end)
        from unnest(ds) d
        left join personal.endringer e
          on e.fagmiljo_id = v.fagmiljo_id and e.medarbeider_id = v.medarbeider_id and e.dato = d
         and e.opphav = 'ferieavslag' and e.etter is null and e.kl = v.vedtatt_kl
      ) y));
    if personal_omgjor_ferievedtak.beslutning = 'godkjent' then
      ny := personal.ferie_vedta(personal_omgjor_ferievedtak.fagmiljo, v.medarbeider_id, v.art, 'godkjent', ds, null, v.id);
    end if;
  end if;
  return jsonb_build_object('vedtak', ny, 'datoer', to_jsonb(ds));
end;
$function$;

CREATE OR REPLACE FUNCTION public.personal_ferie_kalender(fagmiljo uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  aktor constant uuid := (select auth.uid());
  meg uuid;
begin
  perform intern.krev_funksjon('personal-ferie', personal_ferie_kalender.fagmiljo);
  perform personal.krev_tilgang(personal_ferie_kalender.fagmiljo, 'view');
  meg := personal.meg(personal_ferie_kalender.fagmiljo, aktor);
  return jsonb_build_object(
    'godkjente', coalesce((
      select jsonb_agg(jsonb_build_object('medarbeider', g.medarbeider_id, 'dato', g.dato,
          'status', personal.ferie_godkjent_status(oppsett, v.art)) order by g.dato, g.medarbeider_id)
      from personal.feriegodkjenninger g
      join personal.ferievedtak v on v.id = g.vedtak_id
      cross join (select personal.ferieoppsett_sist(personal_ferie_kalender.fagmiljo) as oppsett) o
      where g.fagmiljo_id = personal_ferie_kalender.fagmiljo
    ), '[]'::jsonb),
    'avslag', coalesce((
      select jsonb_agg(jsonb_build_object('vedtak', a.vedtak_id, 'datoer', to_jsonb(a.datoer), 'art', v.art) order by v.fra, a.vedtak_id)
      from personal.ferieavslag a
      join personal.ferievedtak v on v.id = a.vedtak_id
      where a.fagmiljo_id = personal_ferie_kalender.fagmiljo
        and a.medarbeider_id = meg
        and a.slettet_kl is null
    ), '[]'::jsonb)
  );
end;
$function$;

-- --- 7. Avslaget og historikken gjelder alle statusene som behandles ------------------

CREATE OR REPLACE FUNCTION personal.ferie_gi_tilbake(fagmiljo uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  f constant uuid := ferie_gi_tilbake.fagmiljo;
  feriestatuser constant text[] := array(
    select distinct v.status
    from personal.oppsett o
    cross join lateral unnest(personal.ferie_statuser(o.regler -> 'vacation')) v (status)
    where o.fagmiljo_id = f and o.regler ? 'vacation');
  medarbeider uuid;
  a record;
  x record;
  kjede uuid[];
  denne uuid;
  inn personal.endringer;
  status text;
  kandidater jsonb;
  k jsonb;
begin
  for medarbeider in
    select distinct e.medarbeider_id from personal.endringer e
    where e.fagmiljo_id = f and e.opphav = 'ferieavslag' and e.etter is null and e.kl = now() and e.oppforing_id is not null
    order by 1
  loop
    kandidater := '[]';
    for a in
      select e.dato, e.oppforing_id
      from personal.endringer e
      where e.fagmiljo_id = f and e.medarbeider_id = medarbeider
        and e.opphav = 'ferieavslag' and e.etter is null and e.kl = now() and e.oppforing_id is not null
      order by e.dato, e.id
    loop
      -- Kjeden bakover til registreringen som kom først: `inn` er raden den kom med.
      kjede := array[a.oppforing_id];
      denne := a.oppforing_id;
      loop
        inn := null;
        select * into inn from personal.endringer e
        where e.fagmiljo_id = f and e.medarbeider_id = medarbeider and e.dato = a.dato and e.oppforing_id = denne
        order by e.id
        limit 1;
        exit when inn.id is null or inn.foer is null or not (inn.foer ->> 'status' = any (feriestatuser));
        denne := null;
        select p.oppforing_id into denne from personal.endringer p
        where p.fagmiljo_id = f and p.medarbeider_id = medarbeider and p.dato = a.dato
          and p.id < inn.id and p.etter ->> 'status' = inn.foer ->> 'status'
        order by p.id desc
        limit 1;
        if denne is null or denne = any (kjede) then
          inn := null;
          exit;
        end if;
        kjede := kjede || denne;
      end loop;
      continue when inn.id is null;

      for x in
        select y.gammel, y.foer
        from (
          -- a) Byttet fra en annen status: registreringen før er den nyeste raden på dagen som endte i den statusen.
          select (
              select p.oppforing_id from personal.endringer p
              where p.fagmiljo_id = f and p.medarbeider_id = medarbeider and p.dato = a.dato
                and p.id < inn.id and p.etter ->> 'status' = inn.foer ->> 'status'
              order by p.id desc
              limit 1
            ) as gammel, inn.foer, inn.id
          where inn.foer is not null
          union all
          -- b) Fjernet av en bruker i samme lagring.
          select l.oppforing_id, l.foer, l.id
          from personal.endringer l
          where l.fagmiljo_id = f and l.medarbeider_id = medarbeider and l.dato = a.dato
            and l.kl = inn.kl and l.etter is null and l.opphav is null
            and l.oppforing_id <> all (kjede)
            and not (l.foer ->> 'status' = any (feriestatuser))
        ) y
        where y.gammel is not null
          and not exists (
            select 1 from personal.endringer q
            where q.fagmiljo_id = f and q.medarbeider_id = medarbeider and q.dato = a.dato
              and q.oppforing_id = y.gammel and q.opphav = 'aktivitet')
        order by y.id
      loop
        status := x.foer ->> 'status';
        continue when exists (
          select 1 from jsonb_array_elements(coalesce(personal.regler_for(f, a.dato) -> 'staffing', '[]'::jsonb)) s
          where s ->> 'statusId' = status);
        kandidater := kandidater || jsonb_build_object(
          'oppforing', x.gammel, 'medarbeider', medarbeider, 'dato', a.dato, 'status', status, 'foer', x.foer,
          -- En forekomst av en gjentakelse (ikke en periode): ønsket tok den ut av gjentakelsen da det kom.
          'gjentakelse', exists (
            select 1 from personal.statusserier s
            join personal.statusseriehistorikk h on h.serie_id = s.id
            where s.fagmiljo_id = f and s.medarbeider_id = medarbeider
              and h.hendelse = 'unntak' and h.dato = a.dato and h.kl = inn.kl
              and exists (
                select 1 from jsonb_array_elements(h.deler) d
                where d ->> 'status' = status
                  and (d -> 'regel' ->> 'frekvens' is distinct from 'dag' or d -> 'regel' ->> 'intervall' is distinct from '1'))));
      end loop;
    end loop;
    continue when jsonb_array_length(kandidater) = 0;
    if not personal.ferie_skriv_tilbake(f, kandidater) and jsonb_array_length(kandidater) > 1 then
      for k in select y from jsonb_array_elements(kandidater) y loop
        perform personal.ferie_skriv_tilbake(f, jsonb_build_array(k));
      end loop;
    end if;
  end loop;
end;
$function$;

CREATE OR REPLACE FUNCTION personal.skjulte_ferieavslag(fagmiljo uuid)
 RETURNS TABLE(oppforing_id uuid, medarbeider_id uuid, dato date, status text, kl timestamp with time zone)
 LANGUAGE sql
 STABLE
AS $function$
  with recursive feriestatuser as (
    select distinct v.status
    from personal.oppsett o
    cross join lateral (
      values (o.regler -> 'vacation' ->> 'wishStatus'), (o.regler -> 'vacation' ->> 'vacationStatus')
      union all
      -- I spørringen, ikke gjennom personal.ferie_statuser: funksjonen legges da fortsatt rett inn i
      -- personal.synlige_endringer, som leser endringsloggen gjennom indeksene.
      select jsonb_array_elements_text(case when jsonb_typeof(o.regler -> 'vacation' -> 'approvalStatuses') = 'array' then o.regler -> 'vacation' -> 'approvalStatuses' else '[]'::jsonb end)
    ) v (status)
    where o.fagmiljo_id = skjulte_ferieavslag.fagmiljo and o.regler ? 'vacation' and v.status is not null
  ),
  kjede as (
    select a.oppforing_id, a.medarbeider_id, a.dato, a.foer ->> 'status' as status, a.kl
    from personal.endringer a
    where a.fagmiljo_id = skjulte_ferieavslag.fagmiljo and a.opphav = 'ferieavslag'
      and not personal.er_ferieansvarlig(skjulte_ferieavslag.fagmiljo, (select auth.uid()))
    union
    select forrige.oppforing_id, k.medarbeider_id, k.dato, o.foer ->> 'status', k.kl
    from kjede k
    join personal.endringer o
      on o.fagmiljo_id = skjulte_ferieavslag.fagmiljo and o.medarbeider_id = k.medarbeider_id and o.dato = k.dato
     and o.oppforing_id = k.oppforing_id
     and o.foer ->> 'status' <> o.etter ->> 'status'
     and o.foer ->> 'status' in (select f.status from feriestatuser f)
    cross join lateral (
      select p.oppforing_id from personal.endringer p
      where p.fagmiljo_id = o.fagmiljo_id and p.medarbeider_id = o.medarbeider_id and p.dato = o.dato
        and p.id < o.id and p.etter ->> 'status' = o.foer ->> 'status'
      order by p.id desc limit 1
    ) forrige
  )
  select k.oppforing_id, k.medarbeider_id, k.dato, k.status, k.kl from kjede k
$function$;

CREATE OR REPLACE FUNCTION personal.logg_oppforing()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  rad personal.oppforinger := coalesce(new, old);
  foer jsonb := case when tg_op <> 'INSERT' then personal.loggrad(old) end;
  etter jsonb := case when tg_op <> 'DELETE' then personal.loggrad(new) end;
  bruker constant uuid := (select auth.uid());
  publiserer constant text := nullif(current_setting('personal.publiserer', true), '');
  tilbake constant jsonb := nullif(current_setting('personal.gir_tilbake', true), '')::jsonb;
  opphav text;
begin
  if foer is distinct from etter then
    opphav := case
      -- En registrering som fjernes fordi medlemskapet avsluttes (`personal.avslutt_medarbeider`, #1114).
      when tg_op = 'DELETE' and current_setting('personal.opphav', true) = 'medlemskap' then 'medlemskap'
      -- Et ferieønske (eller egenregistrert ferie eller avspasering, #1236) som fjernes fordi det er avvist (`personal_bekreft_ferie`).
      when tg_op = 'DELETE' and current_setting('personal.opphav', true) = 'ferieavslag'
        and old.status_id = any (personal.ferie_statuser(personal.ferieoppsett(old.fagmiljo_id))) then 'ferieavslag'
      when tg_op <> 'DELETE' and publiserer is not null and exists (
        select 1 from personal.kladdceller c
        where c.kladd_id = publiserer::uuid and c.medarbeider_id = rad.medarbeider_id and c.dato = rad.dato and c.fra_forslag
      ) then 'fordeling'
      when tg_op <> 'DELETE' and new.aktivitet_rot is not null then 'aktivitet'
      when tg_op <> 'DELETE' and new.serie is not null
        and (bruker is null or current_setting('personal.opphav', true) = 'gjentakelse') then 'gjentakelse'
      when bruker is null then 'system'
    end;
    insert into personal.endringer (fagmiljo_id, medarbeider_id, dato, aktor, aktor_medarbeider, opphav, foer, etter, oppforing_id, gir_tilbake)
    values (rad.fagmiljo_id, rad.medarbeider_id, rad.dato, bruker,
      case when bruker is not null then personal.meg(rad.fagmiljo_id, bruker) end, opphav, foer, etter, rad.id,
      case when tg_op = 'INSERT' and tilbake is not null and new.aktivitet_rot is null then (
        select (t ->> 'oppforing')::uuid from jsonb_array_elements(tilbake) t
        where new.medarbeider_id = (t ->> 'medarbeider')::uuid and new.dato = (t ->> 'dato')::date and new.status_id = t ->> 'status'
        -- Flere like statuser samme dag (to møter): den med samme merknad og klokkeslett.
        order by new.merknad is not distinct from t -> 'foer' ->> 'merknad' desc,
          new.fra_min is not distinct from (t -> 'foer' -> 'tid' ->> 'start')::smallint desc
        limit 1) end);
  end if;
  return null;
end;
$function$;

-- --- 8. Beskjedene til medarbeideren ------------------------------------------------

CREATE OR REPLACE FUNCTION public.personal_feriebeskjeder(fagmiljo uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  meg uuid;
begin
  perform intern.krev_funksjon('personal-ferie', personal_feriebeskjeder.fagmiljo);
  perform personal.krev_tilgang(personal_feriebeskjeder.fagmiljo, 'view');
  meg := personal.meg(personal_feriebeskjeder.fagmiljo, (select auth.uid()));
  return jsonb_build_object('i_dag', personal.i_dag(personal_feriebeskjeder.fagmiljo), 'beskjeder', coalesce((
    select jsonb_agg(jsonb_build_object(
      'id', b.id, 'beslutning', b.beslutning, 'fra', v.fra, 'til', v.til, 'kl', b.opprettet_kl, 'art', v.art,
      -- Navnet på den andre statusen leder godkjente (#1236), så banneret kan si «Avspasering 2. feb. er godkjent.».
      'navn', case when v.art like 'status:%' then personal.hovedstatusdef(
        (personal.gjeldende_oppsett(personal_feriebeskjeder.fagmiljo)).regler, personal.ferie_artstatus(null, v.art)) ->> 'name' end
    ) order by v.fra, b.id)
    from personal.feriebeskjeder b
    join personal.ferievedtak v on v.id = b.vedtak_id
    where b.fagmiljo_id = personal_feriebeskjeder.fagmiljo
      and b.medarbeider_id = meg
      and b.kvittert_kl is null
      and personal.feriebeskjed_gjelder(b.vedtak_id, b.beslutning)
  ), '[]'::jsonb));
end;
$function$;

CREATE OR REPLACE FUNCTION personal.feriebeskjeder_varsle()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  r record;
begin
  for r in
    select n.fagmiljo_id, n.medarbeider_id, m.b, n.bare_ferie
    from (
      select t.fagmiljo_id, t.medarbeider_id,
        -- Gjelder alt ferieønsker eller ferie (ikke en annen status leder godkjenner, #1236)?
        bool_and(not exists (select 1 from personal.ferievedtak v where v.id = t.vedtak_id and v.art like 'status:%')) as bare_ferie
      from nye t
      group by t.fagmiljo_id, t.medarbeider_id
    ) n
    cross join lateral personal.varselmottakere(n.fagmiljo_id, n.medarbeider_id) m (b)
    where intern.enhetsvarselvalg_pa('ferie', m.b)
    order by n.fagmiljo_id, m.b
  loop
    perform intern.planlegg_enhetsvarsler('ferie', jsonb_build_array(jsonb_build_object(
      'bruker', r.b,
      'fagmiljo', r.fagmiljo_id,
      'nokkel', 'ferie:' || r.fagmiljo_id,
      'tittel', case when r.bare_ferie then 'Svar på ferieønske' else 'Svar fra leder' end,
      'tekst', case when r.bare_ferie then 'Leder har behandlet ferieønsket ditt. Trykk for å se svaret.'
        else 'Leder har behandlet fraværet ditt. Trykk for å se svaret.' end,
      'sti', personal.dagsti(r.fagmiljo_id, (
        select min(v.fra) from personal.feriebeskjeder b
        join personal.ferievedtak v on v.id = b.vedtak_id
        where b.fagmiljo_id = r.fagmiljo_id and b.medarbeider_id = r.medarbeider_id and b.kvittert_kl is null
          and personal.feriebeskjed_gjelder(b.vedtak_id, b.beslutning)
      )),
      'kl', now(),
      'data', jsonb_build_object('medarbeider', r.medarbeider_id)
    )));
  end loop;
  return null;
end;
$function$;

-- --- 9. Rettighetene -----------------------------------------------------------------

-- Hjelperne kalles bare fra databasens egne funksjoner og kontroller.
revoke all on function personal.er_ferieart(text) from public, anon, authenticated, service_role;
revoke all on function personal.ferie_godkjenningsstatuser(jsonb) from public, anon, authenticated, service_role;
revoke all on function personal.ferie_statuser(jsonb) from public, anon, authenticated, service_role;
revoke all on function personal.ferie_art(jsonb, text) from public, anon, authenticated, service_role;
revoke all on function personal.ferie_artstatus(jsonb, text) from public, anon, authenticated, service_role;
revoke all on function personal.ferie_godkjent_status(jsonb, text) from public, anon, authenticated, service_role;
revoke all on function personal.ferieoppsett_sist(uuid) from public, anon, authenticated, service_role;
