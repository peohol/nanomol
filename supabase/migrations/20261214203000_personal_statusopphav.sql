-- Hvem som la inn en status, og når (#955, docs/personal-database.md
-- «Opphavet til en status»).
--
-- Lokale administratorer, vaktplanansvarlige og medarbeideren selv kan se om
-- statusen på en dag er lagt inn av medarbeideren selv, av en administrator
-- eller vaktplanansvarlig, eller automatisk (vaktfordelingen, en aktivitet,
-- en gjentakende status eller systemet), når den ble lagt inn, og når den
-- sist ble endret og av hvem. Alt leses av endringsloggen
-- (`personal.endringer`), som fra nå også fører opphavet:
--
-- 1. `endringer.aktor_medarbeider`: medarbeideren den som endret, var i
--    kalenderen (`personal.meg`), så «Vis som» i et testmiljø gir den
--    syntetiske medarbeideren. `endringer.opphav`: `fordeling`, `aktivitet`,
--    `gjentakelse` eller `system` når ingen person gjorde endringen selv;
--    tom ellers. Eldre rader har begge tomme og leses av kontoen alene.
-- 2. `kladdceller.fra_forslag`: cellen står slik det automatiske forslaget
--    la den (`personal_lagre_forslag` setter `personal.opphav`); en manuell
--    endring av innholdet tar det bort. Publiseringen sier hvilken kladd som
--    publiseres (`personal.publiserer`), så loggen kan føre de cellene med
--    opphavet `fordeling` og publisereren som aktør.
--    Utvidelsen av de gjentakende statusene (`personal.utvid_fagmiljoets_serier`,
--    fra pg_cron eller `personal_seriedekning` i en planleggers økt) setter
--    `personal.opphav` = `gjentakelse`, så forekomstene den skriver føres som
--    gjentakelsens, ikke planleggerens.
-- 3. `public.personal_statusopphav(fagmiljø, medarbeider, dato)`: «lagt inn»
--    (siste gang cellen fikk den statusen den har nå) og «sist endret» (siste
--    synlige endring etter det). Uten myndighet over vaktfritak teller en
--    endring av bare fritaket ikke (K-TIL-4, K-DAT-1).
--
-- Bare utvidende endringer: to nye kolonner uten standardverdi og én med,
-- ingen omskriving av tabellene. Funksjonene som er skrevet på nytt, er like
-- de forrige utenom linjene merket #955.
--
-- Tilbakeføring: en ny migrasjon som fjerner `personal_statusopphav`,
-- utløseren `kladdceller_fra_forslag` med funksjonen, kolonnene, og legger
-- `personal.logg_oppforing` (20261127220000), `personal_lagre_forslag`,
-- `personal_publiser_kladd` (20261129120000) og
-- `personal.utvid_fagmiljoets_serier` (20261204140000) tilbake slik de var.

-- --- 1. Opphavet i endringsloggen ----------------------------------------------------------

alter table personal.endringer
  add column aktor_medarbeider uuid,
  add column opphav text,
  add constraint endringer_opphav check (opphav in ('fordeling', 'aktivitet', 'gjentakelse', 'system'));

comment on column personal.endringer.aktor_medarbeider is
  'Medarbeideren den som endret, var i kalenderen (`personal.meg`, også «Vis som»), eller tom (#955).';
comment on column personal.endringer.opphav is
  'Hvor endringen kom fra når ingen person gjorde den selv: fordeling, aktivitet, gjentakelse eller system; tom ellers og i eldre rader (#955).';

alter table personal.kladdceller add column fra_forslag boolean not null default false;

comment on column personal.kladdceller.fra_forslag is
  'Cellen står slik det automatiske forslaget la den; en manuell endring av innholdet tar det bort (#955).';

-- Et nytt innhold i en kladdcelle er fordelingens når forslaget lagres
-- (`personal.opphav` = `fordeling`), ellers en manuell endring. En endring av
-- bare det cellen erstatter eller revisjonen beholder opphavet.
create function personal.kladdcelle_fra_forslag()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'UPDATE' and (new.status_id, new.fra_min, new.til_min, new.merknad, new.laast)
     is not distinct from (old.status_id, old.fra_min, old.til_min, old.merknad, old.laast) then
    new.fra_forslag := old.fra_forslag;
  else
    new.fra_forslag := coalesce(current_setting('personal.opphav', true), '') = 'fordeling';
  end if;
  return new;
end;
$$;

revoke all on function personal.kladdcelle_fra_forslag() from public, anon, authenticated, service_role;

create trigger kladdceller_fra_forslag
before insert or update on personal.kladdceller
for each row execute function personal.kladdcelle_fra_forslag();

-- Som i 20261127220000, med opphavet og medarbeideren den som endret, var (#955).
create or replace function personal.logg_oppforing()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  rad personal.oppforinger := coalesce(new, old);
  foer jsonb := case when tg_op <> 'INSERT' then personal.loggrad(old) end;
  etter jsonb := case when tg_op <> 'DELETE' then personal.loggrad(new) end;
  bruker constant uuid := (select auth.uid());
  publiserer constant text := nullif(current_setting('personal.publiserer', true), '');
  opphav text;
begin
  if foer is distinct from etter then
    opphav := case
      when tg_op <> 'DELETE' and publiserer is not null and exists (
        select 1 from personal.kladdceller c
        where c.kladd_id = publiserer::uuid and c.medarbeider_id = rad.medarbeider_id and c.dato = rad.dato and c.fra_forslag
      ) then 'fordeling'
      when tg_op <> 'DELETE' and new.aktivitet_rot is not null then 'aktivitet'
      when tg_op <> 'DELETE' and new.serie is not null
        and (bruker is null or current_setting('personal.opphav', true) = 'gjentakelse') then 'gjentakelse'
      when bruker is null then 'system'
    end;
    insert into personal.endringer (fagmiljo_id, medarbeider_id, dato, aktor, aktor_medarbeider, opphav, foer, etter)
    values (rad.fagmiljo_id, rad.medarbeider_id, rad.dato, bruker,
      case when bruker is not null then personal.meg(rad.fagmiljo_id, bruker) end, opphav, foer, etter);
  end if;
  return null;
end;
$$;

-- --- 2. Forslaget, publiseringen og gjentakelsene ---------------------------------------

-- `personal_lagre_forslag` fra 20261129120000: cellene forslaget legger i
-- kladden, merkes som fordelingens (#955). Ellers uendret.
create or replace function public.personal_lagre_forslag(
  fagmiljo uuid, bruker uuid, forventet_revisjon bigint, endringer jsonb, forslag jsonb, avtrykk text
)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  f constant uuid := personal_lagre_forslag.fagmiljo;
  e constant jsonb := personal_lagre_forslag.endringer;
  inn constant jsonb := personal_lagre_forslag.forslag;
  periode_fra date;
  periode_til date;
  tillat boolean;
  kladd personal.kladder;
  start date;
  rolle text;
begin
  perform personal.som_bruker(personal_lagre_forslag.bruker);
  -- Rollen står til lagringen er ferdig (tilgangslåsen); svaret til nettleseren filtreres etter den.
  rolle := personal.krev_skrivetilgang(f, 'editCalendar');
  if jsonb_typeof(e) is distinct from 'array' then
    raise exception 'Endringene må være en liste.' using errcode = '22023';
  end if;
  if jsonb_typeof(inn) is distinct from 'object' or jsonb_typeof(inn -> 'request') is distinct from 'object'
     or coalesce(inn -> 'request' ->> 'from', '') !~ '^\d{4}-\d{2}-\d{2}$' or coalesce(inn -> 'request' ->> 'to', '') !~ '^\d{4}-\d{2}-\d{2}$'
     or coalesce(inn -> 'request' ->> 'mode', '') not in ('repair', 'new')
     or coalesce(jsonb_typeof(inn -> 'request' -> 'allowPublished'), 'boolean') <> 'boolean'
     or coalesce(inn ->> 'grunnlagFra', '') !~ '^\d{4}-\d{2}-\d{2}$' or coalesce(inn ->> 'grunnlagTil', '') !~ '^\d{4}-\d{2}-\d{2}$'
     or coalesce(jsonb_typeof(inn -> 'notater'), 'array') <> 'array'
     or coalesce(personal_lagre_forslag.avtrykk, '') !~ '^[0-9a-f]{32}$' then
    raise exception 'Forslaget har feil form.' using errcode = '22023';
  end if;

  perform personal.las_oppsett(f, eksklusiv => true);
  perform personal.las_dag(f, s.d)
  from (select distinct (x ->> 'dato')::date as d from jsonb_array_elements(e) x order by 1) s;
  perform personal.las_kladd(f);

  select * into kladd from personal.kladder k where k.fagmiljo_id = f;
  if kladd.revisjon is distinct from personal_lagre_forslag.forventet_revisjon then
    raise exception 'Kladden er endret mens forslaget ble laget. Lag forslaget på nytt.' using errcode = 'PT409';
  end if;
  if personal.avtrykk(personal.forslagsgrunnlag(f, (inn ->> 'grunnlagFra')::date, (inn ->> 'grunnlagTil')::date))
     is distinct from personal_lagre_forslag.avtrykk then
    raise exception 'Kalenderen er endret mens forslaget ble laget. Lag forslaget på nytt.' using errcode = 'PT409';
  end if;

  periode_fra := greatest(personal.i_dag(f), (inn -> 'request' ->> 'from')::date);
  periode_til := (inn -> 'request' ->> 'to')::date;
  tillat := coalesce((inn -> 'request' ->> 'allowPublished')::boolean, false);
  if periode_til < periode_fra then
    raise exception 'Perioden er passert.' using errcode = '22023';
  end if;
  if kladd.id is not null then
    start := greatest(personal.i_dag(f), kladd.fra);
    if start <= kladd.til and (periode_fra > start or periode_til < kladd.til) then
      raise exception 'Kladden gjelder % til %. Et nytt forslag må dekke hele kladden fra i dag, så hele kladden vurderes på nytt. Velg en periode som dekker den, eller avbryt kladden først.',
        to_char(start, 'DD.MM.YYYY'), to_char(kladd.til, 'DD.MM.YYYY') using errcode = '22023';
    end if;
    if kladd.tillat_publisert and not tillat then
      raise exception 'Kladden har lov til å endre publisert plan. Tillat endringer i publisert plan også for det nye forslaget, eller avbryt kladden først.'
        using errcode = '22023';
    end if;
  end if;
  if kladd.id is null then
    insert into personal.kladder (fagmiljo_id, fra, til, tillat_publisert, opprettet_av, endret_av)
    values (f, periode_fra, periode_til, tillat, personal_lagre_forslag.bruker, personal_lagre_forslag.bruker)
    returning * into kladd;
  else
    update personal.kladder k set
      fra = least(k.fra, periode_fra),
      til = greatest(k.til, periode_til),
      tillat_publisert = tillat
    where k.id = kladd.id;
  end if;

  if jsonb_array_length(e) > 0 then
    -- Cellene er fordelingens egne (`kladdceller.fra_forslag`, #955).
    perform set_config('personal.opphav', 'fordeling', true);
    perform personal.endre_kladd(f, e, 5000);
    perform set_config('personal.opphav', '', true);
  end if;
  update personal.kladder k set
    forslag = jsonb_build_object(
      'request', inn -> 'request',
      'notater', coalesce(inn -> 'notater', '[]'::jsonb),
      'grunnlagFra', inn -> 'grunnlagFra',
      'grunnlagTil', inn -> 'grunnlagTil',
      'laget', now()
    ),
    forslag_avtrykk = personal_lagre_forslag.avtrykk
  where k.id = kladd.id;
  -- Ny revisjon; kladden står også uten celler, med forslaget.
  perform personal.etter_kladdendring(kladd.id);
  return personal.kladd_json(f) || jsonb_build_object('rolle', rolle);
end;
$$;

-- `personal_publiser_kladd` fra 20261129120000: publiseringen sier hvilken
-- kladd som publiseres, så loggen fører fordelingens celler med opphavet
-- `fordeling` (#955). Ellers uendret.
create or replace function public.personal_publiser_kladd(fagmiljo uuid, forventet_revisjon bigint, bekreftet_udekket integer)
returns jsonb
language plpgsql
volatile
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
  endringer jsonb;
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

  -- Cellene som endrer noe, fra i dag.
  select coalesce(jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
      'medarbeider', c.medarbeider_id,
      'dato', c.dato,
      'status', c.status_id,
      'tid', case when c.fra_min is not null then jsonb_build_object('start', c.fra_min, 'end', c.til_min) end,
      'merknad', c.merknad
    )) || jsonb_build_object('status', c.status_id) || case when c.status_id is not null then jsonb_build_object('laast', c.laast) else '{}'::jsonb end
    order by c.dato, c.medarbeider_id), '[]'::jsonb),
    string_agg(case when c.dato <= forrige and not kladd.tillat_publisert
      then format('%s %s er i publisert plan, som kladden ikke har lov til å endre.', personal.medarbeidernavn(m), c.dato) end, ' ')
  into endringer, publisert
  from personal.kladdceller c
  join personal.medarbeidere m on m.id = c.medarbeider_id
  left join personal.oppforinger o on o.medarbeider_id = c.medarbeider_id and o.dato = c.dato
  where c.kladd_id = kladd.id and c.dato >= i_dag and not personal.samme_innhold(c, o);
  if publisert is not null then
    raise exception 'Forslaget kan ikke publiseres: %', publisert using errcode = '22023';
  end if;

  fra := greatest(i_dag, least(kladd.fra, coalesce(forrige + 1, kladd.fra)));
  til := greatest(forrige, kladd.til);
  update personal.vaktplaner v set publisert_til = til where v.fagmiljo_id = personal_publiser_kladd.fagmiljo and v.publisert_til is distinct from til;

  insert into personal.publiseringer (fagmiljo_id, aktor, fra, til, forrige_publisert_til, publisert_til)
  values (personal_publiser_kladd.fagmiljo, (select auth.uid()), fra, til, forrige, til)
  returning id into p;
  insert into personal.publiseringsceller (publisering_id, medarbeider_id, dato, foer)
  select p, (x ->> 'medarbeider')::uuid, (x ->> 'dato')::date, personal.loggrad(o)
  from jsonb_array_elements(endringer) x
  left join personal.oppforinger o on o.medarbeider_id = (x ->> 'medarbeider')::uuid and o.dato = (x ->> 'dato')::date;

  begin
    -- Cellene fra fordelingen føres med opphavet `fordeling` i endringsloggen (#955).
    perform set_config('personal.publiserer', kladd.id::text, true);
    perform personal.skriv_kalender(personal_publiser_kladd.fagmiljo, endringer);
    perform set_config('personal.publiserer', '', true);
  exception when sqlstate '22023' then
    raise exception 'Forslaget kan ikke publiseres: %', sqlerrm using errcode = '22023';
  end;

  update personal.publiseringsceller pc set
    etter = personal.loggrad(o), etter_id = o.id, etter_revisjon = o.revisjon, etter_fritak_revisjon = o.fritak_revisjon
  from personal.oppforinger o
  where pc.publisering_id = p and o.medarbeider_id = pc.medarbeider_id and o.dato = pc.dato;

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

-- `personal.utvid_fagmiljoets_serier` fra 20261204140000: forekomstene
-- utvidelsen skriver, føres med opphavet `gjentakelse` (#955), også når
-- `personal_seriedekning` kjører den i en planleggers økt. Ellers uendret.
create or replace function personal.utvid_fagmiljoets_serier(fagmiljo uuid)
returns integer
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  s personal.statusserier;
  serier personal.statusserier[];
  i_dag date;
  horisont date;
  antall integer := 0;
begin
  if not personal.serier_i_drift(utvid_fagmiljoets_serier.fagmiljo) then
    return 0;
  end if;
  perform personal.las_oppsett(utvid_fagmiljoets_serier.fagmiljo);
  i_dag := personal.i_dag(utvid_fagmiljoets_serier.fagmiljo);
  horisont := personal.seriehorisont(utvid_fagmiljoets_serier.fagmiljo);
  -- 1. Seriene, etter id.
  select coalesce(array_agg(x order by x.id), '{}') into serier from (
    select * from personal.statusserier x
    where x.fagmiljo_id = utvid_fagmiljoets_serier.fagmiljo
      and x.materialisert_til < horisont
      and (x.siste is null or x.siste > greatest(x.materialisert_til, i_dag - 1))
    order by x.id
    for no key update
  ) x;
  -- 2. Alle datoene, i stigende rekkefølge.
  perform personal.las_dag(utvid_fagmiljoets_serier.fagmiljo, d.dato)
  from (
    select distinct t.dato
    from unnest(serier) x
    cross join lateral personal.las_seriedager_datoer(x, greatest(x.materialisert_til + 1, i_dag), horisont) t
    order by 1
  ) d;
  -- 3. Forekomstene.
  perform set_config('personal.opphav', 'gjentakelse', true); -- #955
  foreach s in array serier loop
    if personal.skriv_statusserie(s, greatest(s.materialisert_til + 1, i_dag), horisont, '{}', true, null, null, '{}') > 0 then
      perform personal.ny_serierevisjon(s.id, 'utvidelse');
    end if;
    update personal.statusserier x set materialisert_til = horisont where x.id = s.id;
    antall := antall + 1;
  end loop;
  perform set_config('personal.opphav', '', true); -- #955
  return antall;
end;
$$;

-- --- 3. Oppslaget ----------------------------------------------------------------------------

-- Én rad i endringsloggen som det oppslaget viser: når, hva slags opphav,
-- navnet og rollen til den som gjorde det. `slag`: `egen` (medarbeideren
-- selv), `planlegger` (en annen, altså en administrator eller
-- vaktplanansvarlig), `fordeling`, `aktivitet`, `gjentakelse`, `system`, eller
-- `ukjent` (en eldre rad uten konto, eller en slettet konto). For en
-- gjentakelse uten person er navnet den som la inn den gjentakende statusen.
create function personal.opphavsrad(e personal.endringer, serie uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  person personal.medarbeidere;
  konto uuid := e.aktor;
  slag text;
begin
  -- En forekomst føres som den som la inn den gjentakende statusen, også når en planleggers økt skrev den.
  if e.opphav = 'gjentakelse' then
    select s.laget_av into konto from personal.statusserier s where s.id = opphavsrad.serie;
  end if;
  select m.* into person from personal.medarbeidere m
  where m.fagmiljo_id = e.fagmiljo_id
    and m.id = coalesce(case when konto is not distinct from e.aktor then e.aktor_medarbeider end,
      (select x.id from personal.medarbeidere x where x.fagmiljo_id = e.fagmiljo_id and x.bruker_id = konto));
  slag := case
    when e.opphav is not null then e.opphav
    when person.id = e.medarbeider_id then 'egen'
    when person.id is not null or konto is not null then 'planlegger'
    else 'ukjent'
  end;
  return jsonb_strip_nulls(jsonb_build_object(
    'kl', e.kl,
    'slag', slag,
    'medarbeider', person.id,
    'navn', case
      when person.id is not null then personal.medarbeidernavn(person)
      when konto is not null then (
        select coalesce(nullif(btrim(concat_ws(' ', p.first_name, p.last_name)), ''), p.username) from public.profiles p where p.id = konto
      )
    end,
    'rolle', case
      when konto is null or slag = 'egen' then null
      when personal.reell_rolle(e.fagmiljo_id, konto) = 'localAdmin' then 'localAdmin'
      when exists (
        select 1 from personal.vaktplanansvarlige v
        where v.fagmiljo_id = e.fagmiljo_id and v.bruker_id = konto and v.fra <= e.kl and (v.til is null or v.til > e.kl)
      ) then 'planner'
    end
  ));
end;
$$;

revoke all on function personal.opphavsrad(personal.endringer, uuid) from public, anon, authenticated, service_role;

-- Hvem som la inn statusen medarbeideren har på dagen, og når, og når den
-- sist ble endret og av hvem. For lokale administratorer og
-- vaktplanansvarlige, og for medarbeideren selv (også «Vis som» i et
-- testmiljø); andre får 42501. «Lagt inn» er siste gang cellen fikk statusen
-- den har nå (fra tom eller en annen status), «endret» den siste synlige
-- endringen etter det. Uten `manageExemption` teller en endring av bare
-- fritaket ikke, som i `personal_historikk`. Uten status: `{}`. Uten rader i
-- loggen (bare data fra før loggen) står «lagt inn» tom.
create function public.personal_statusopphav(fagmiljo uuid, medarbeider uuid, dato date)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  f constant uuid := personal_statusopphav.fagmiljo;
  m constant uuid := personal_statusopphav.medarbeider;
  d constant date := personal_statusopphav.dato;
  r constant text := personal.krev_tilgang(f);
  med_fritak constant boolean := personal.kan(r, 'manageExemption');
  o personal.oppforinger;
begin
  if not (personal.kan(r, 'editCalendar') or coalesce(personal.meg(f, (select auth.uid())) = m, false)) then
    raise exception 'Bare vaktplanansvarlige, lokale administratorer og medarbeideren selv ser hvem som la inn en status.' using errcode = '42501';
  end if;
  if m is null or d is null then
    raise exception 'Medarbeideren og datoen må stå der.' using errcode = '22023';
  end if;
  select * into o from personal.oppforinger x where x.fagmiljo_id = f and x.medarbeider_id = m and x.dato = d;
  if o.id is null then
    return '{}'::jsonb;
  end if;

  return (
    -- De synlige endringene av cellen.
    with logg as (
      select x.rad, x.foer, x.etter from (
        select e as rad,
          case when med_fritak then e.foer else e.foer - 'fritak' end as foer,
          case when med_fritak then e.etter else e.etter - 'fritak' end as etter
        from personal.endringer e
        where e.fagmiljo_id = f and e.medarbeider_id = m and e.dato = d
      ) x
      where x.foer is distinct from x.etter
    ),
    inn as (
      select l.rad from logg l
      where l.etter is not null and (l.foer is null or l.foer ->> 'status' is distinct from l.etter ->> 'status')
      order by (l.rad).id desc limit 1
    ),
    sist as (
      select l.rad from logg l
      where l.etter is not null and (l.rad).id > coalesce((select (i.rad).id from inn i), 0)
      order by (l.rad).id desc limit 1
    )
    select jsonb_strip_nulls(jsonb_build_object(
      'lagt_inn', (select personal.opphavsrad(i.rad, o.serie) from inn i),
      'endret', (select personal.opphavsrad(s.rad, o.serie) from sist s)
    ))
  );
end;
$$;

comment on function public.personal_statusopphav(uuid, uuid, date) is
  'Hvem som la inn statusen på dagen, og når, og når den sist ble endret og av hvem; for planleggerne og medarbeideren selv (#955, docs/personal-database.md).';

revoke all on function public.personal_statusopphav(uuid, uuid, date) from public, anon, authenticated, service_role;
grant execute on function public.personal_statusopphav(uuid, uuid, date) to authenticated;
