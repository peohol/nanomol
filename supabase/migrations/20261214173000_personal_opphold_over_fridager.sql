-- Personal: sammenslåing over fridager krever minst to arbeidsdager på hver
-- side (#951; docs/personal-aktiviteter.md §14.1 og §14.6,
-- docs/personal-database.md, «Den felles periodemodellen»).
--
-- - `personal.kjeden_bindes` (normaliseringen og `personal_forlop`): to
--   registreringer med den samme statusen og tomme fridager imellom er én
--   periode bare i den samme serien (en lagret periode, også en sammenslåing
--   som alt står), i en periode brukeren uttrykkelig lager i den samme
--   endringen, eller med minst `personal.arbeidsdager_ved_opphold()`
--   sammenhengende arbeidsdager med statusen på hver side. Dager imellom som
--   bare er unntak i serien, og direkte etterfølgende dager, binder som før.
--   Som `overOpphold` i forlop.ts.
-- - `public.personal_endre_perioder` tar imot `uttrykkelig`
--   ([{ status, fra, til }]): periodene brukeren lager, flytter eller utvider
--   dag for dag (bakover i tid). De gis til normaliseringen i transaksjonen
--   gjennom `personal.uttrykkelige_perioder`. Uten er alt som før.
--
-- Eksisterende perioder røres ikke: dagene i en serie binder som før, og
-- ingenting kjøres over dataene som alt står.
--
-- Tilbakeføring: `personal.kjeden_bindes` som i
-- 20261210100000_personal_generelle_perioder.sql og
-- `personal_endre_perioder` som i
-- 20261211110000_personal_perioder_som_en_status.sql; den nye funksjonen
-- fjernes.

-- --- 1. Regelen for oppholdet -------------------------------------------------------

-- Arbeidsdagene med statusen som må stå rett før og rett etter et opphold av
-- tomme fridager (`ARBEIDSDAGER_VED_OPPHOLD` i forlop.ts, holdt lik av en prøve).
create function personal.arbeidsdager_ved_opphold()
returns integer
language sql
immutable
set search_path = ''
as $$
  select 2
$$;

revoke all on function personal.arbeidsdager_ved_opphold() from public, anon, authenticated, service_role;

-- Om to registreringer med den samme statusen hører til den samme perioden:
-- hver dag imellom er et unntak i serien til en av dem, eller en tom brodag.
-- Over tomme brodager (#951) bare i den samme serien, i en uttrykkelig periode
-- i transaksjonen (`personal.uttrykkelige_perioder`), eller med minst
-- `personal.arbeidsdager_ved_opphold()` sammenhengende arbeidsdager med
-- statusen rett inntil fridagene på hver side. Fridager i kanten som alt har
-- statusen (en helligdag i en ferieperiode), hører til oppholdet; tellingen
-- stopper ved neste fridag, så en sammenslåing over en annen helg teller ikke.
-- Fridagene letes gjennom i inntil 31 dager (`LENGSTE_FRIDAGSRUNDE`).
create or replace function personal.kjeden_bindes(fagmiljo uuid, medarbeider uuid, bro boolean, a date, serie_a uuid, b date, serie_b uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  with dager as (
    select g.x::date as x,
      exists (
        select 1 from personal.statusserieunntak u
        where u.serie_id in (kjeden_bindes.serie_a, kjeden_bindes.serie_b) and u.dato = g.x::date) as unntak
    from generate_series(kjeden_bindes.a + 1, kjeden_bindes.b - 1, interval '1 day') g (x)
  ),
  st as (
    select o.status_id from personal.oppforinger o
    where o.medarbeider_id = kjeden_bindes.medarbeider and o.dato = kjeden_bindes.a
  ),
  uttr as (
    select nullif(current_setting('personal.uttrykkelige_perioder', true), '')::jsonb as v
  ),
  -- Arbeidsdagene rett inntil fridagene på hver side.
  kanter as (
    select
      (select max(g.x::date) from generate_series(kjeden_bindes.a - 31, kjeden_bindes.a, interval '1 day') g (x)
        where not personal.er_brodag(kjeden_bindes.fagmiljo, kjeden_bindes.bro, g.x::date)) as foran,
      (select min(g.x::date) from generate_series(kjeden_bindes.b, kjeden_bindes.b + 31, interval '1 day') g (x)
        where not personal.er_brodag(kjeden_bindes.fagmiljo, kjeden_bindes.bro, g.x::date)) as etter
  )
  select kjeden_bindes.b = kjeden_bindes.a + 1 or (
    not exists (
      select 1 from dager d
      where not d.unntak
        and not (personal.er_brodag(kjeden_bindes.fagmiljo, kjeden_bindes.bro, d.x)
          and not exists (select 1 from personal.oppforinger o where o.medarbeider_id = kjeden_bindes.medarbeider and o.dato = d.x))
    )
    and (
      not exists (select 1 from dager d where not d.unntak)
      or kjeden_bindes.serie_a = kjeden_bindes.serie_b
      or exists (
        select 1 from uttr, st, jsonb_array_elements(uttr.v -> 'perioder') p
        where (uttr.v ->> 'medarbeider')::uuid = kjeden_bindes.medarbeider and p ->> 'status' = st.status_id
          and (p ->> 'fra')::date <= kjeden_bindes.a and (p ->> 'til')::date >= kjeden_bindes.b)
      or (
        select count(*) from st
        cross join kanter
        cross join generate_series(0, personal.arbeidsdager_ved_opphold() - 1) i (n)
        cross join lateral (values (kanter.foran - i.n), (kanter.etter + i.n)) y (dato)
        join personal.oppforinger o
          on o.medarbeider_id = kjeden_bindes.medarbeider and o.dato = y.dato and o.status_id = st.status_id
        where not personal.er_brodag(kjeden_bindes.fagmiljo, kjeden_bindes.bro, y.dato)
      ) = 2 * personal.arbeidsdager_ved_opphold()
    )
  )
$$;

revoke all on function personal.kjeden_bindes(uuid, uuid, boolean, date, uuid, date, uuid) from public, anon, authenticated, service_role;

-- --- 2. Periodeendringen med de uttrykkelige periodene ------------------------------------

-- Som i 20261211110000_personal_perioder_som_en_status.sql, med `uttrykkelig`.
create or replace function public.personal_endre_perioder(fagmiljo uuid, endring jsonb, valg jsonb)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  f constant uuid := personal_endre_perioder.fagmiljo;
  r constant text := personal.krev_skrivetilgang(f, 'editOwnStatus');
  celler jsonb;
  kladd_ut jsonb;
  kladd_inn jsonb;
  kladd jsonb;
  serier jsonb;
  overtak jsonb;
  angre boolean;
  m uuid;
  status text;
  x jsonb;
  nr integer;
  gammel text;
  svar jsonb := '{}';
  seriesvar jsonb := '[]';
  del text;
  i_dag date;
  horisont date;
  -- Et bytte av status for hele perioden (#900).
  bytter jsonb;
  b_status text;
  b_fra date;
  b_til date;
  fase text;
  fasesvar jsonb := '{}';
  -- Periodene brukeren uttrykkelig lager dag for dag over fridager (#951).
  uttrykkelig jsonb;
begin
  if jsonb_typeof(endring) is distinct from 'object'
     or exists (select 1 from jsonb_object_keys(endring) k where k not in ('medarbeider', 'status', 'celler', 'kladd_ut', 'kladd_inn', 'kladd', 'serier', 'overtakelser', 'angre', 'bytter', 'uttrykkelig'))
     or (valg is not null and jsonb_typeof(valg) not in ('object', 'null')) then
    raise exception 'Periodeendringen har feil form.' using errcode = '22023';
  end if;
  if jsonb_typeof(valg) = 'object' and (
       exists (select 1 from jsonb_object_keys(valg) k where k not in ('andre', 'overtakelse', 'tid', 'merknad'))
       or coalesce(valg ->> 'andre', 'erstatt') not in ('erstatt', 'behold')
       or coalesce(valg ->> 'overtakelse', 'bekreft') not in ('bekreft', 'behold')
       or coalesce(valg ->> 'tid', 'ny') not in ('ny', 'eksisterende')
       or coalesce(valg ->> 'merknad', 'ny') not in ('ny', 'eksisterende')) then
    raise exception 'Valgene har feil form.' using errcode = '22023';
  end if;
  celler := coalesce(endring -> 'celler', '[]');
  kladd_ut := coalesce(endring -> 'kladd_ut', '[]');
  kladd_inn := coalesce(endring -> 'kladd_inn', '[]');
  kladd := coalesce(endring -> 'kladd', '[]');
  serier := coalesce(endring -> 'serier', '[]');
  overtak := coalesce(endring -> 'overtakelser', '[]');
  angre := coalesce(endring -> 'angre', 'false'::jsonb) = 'true'::jsonb;
  if jsonb_typeof(celler) <> 'array' or jsonb_typeof(kladd_ut) <> 'array' or jsonb_typeof(kladd_inn) <> 'array'
     or jsonb_typeof(kladd) <> 'array' or jsonb_typeof(serier) <> 'array' or jsonb_typeof(overtak) <> 'array'
     or (endring ? 'angre' and jsonb_typeof(endring -> 'angre') <> 'boolean')
     or jsonb_array_length(serier) > 4 or jsonb_array_length(overtak) > 500
     or jsonb_array_length(celler) + jsonb_array_length(kladd) + jsonb_array_length(serier) = 0 then
    raise exception 'Periodeendringen har feil form.' using errcode = '22023';
  end if;
  if jsonb_typeof(endring -> 'medarbeider') is distinct from 'string'
     or (endring ->> 'medarbeider') !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
     or jsonb_typeof(endring -> 'status') is distinct from 'string' then
    raise exception 'Periodeendringen har feil form.' using errcode = '22023';
  end if;
  m := (endring ->> 'medarbeider')::uuid;
  status := endring ->> 'status';
  -- Bytte: { status, fra, til? }, den gamle statusen og tidsrommet den erstattes i (#900).
  bytter := endring -> 'bytter';
  if bytter is not null and jsonb_typeof(bytter) <> 'null' then
    if jsonb_typeof(bytter) <> 'object'
       or exists (select 1 from jsonb_object_keys(bytter) k where k not in ('status', 'fra', 'til'))
       or jsonb_typeof(bytter -> 'status') is distinct from 'string' or bytter ->> 'status' = status
       or personal.som_dato(bytter ->> 'fra') is null
       or (bytter ? 'til' and (personal.som_dato(bytter ->> 'til') is null or personal.som_dato(bytter ->> 'til') < personal.som_dato(bytter ->> 'fra'))) then
      raise exception 'Periodeendringen har feil form.' using errcode = '22023';
    end if;
    b_status := bytter ->> 'status';
    b_fra := personal.som_dato(bytter ->> 'fra');
    b_til := personal.som_dato(bytter ->> 'til');
  end if;
  -- Uttrykkelig: [{ status, fra, til }], periodens status og sammenhengende datoer (#951).
  uttrykkelig := endring -> 'uttrykkelig';
  if uttrykkelig is not null and jsonb_typeof(uttrykkelig) <> 'null' then
    if jsonb_typeof(uttrykkelig) <> 'array' or jsonb_array_length(uttrykkelig) > 20 or exists (
      select 1 from jsonb_array_elements(uttrykkelig) u
      where jsonb_typeof(u) is distinct from 'object'
        or exists (select 1 from jsonb_object_keys(u) k where k not in ('status', 'fra', 'til'))
        or u ->> 'status' is distinct from status
        or personal.som_dato(u ->> 'fra') is null or personal.som_dato(u ->> 'til') is null
        or personal.som_dato(u ->> 'til') < personal.som_dato(u ->> 'fra')
    ) then
      raise exception 'Periodeendringen har feil form.' using errcode = '22023';
    end if;
  else
    uttrykkelig := null;
  end if;
  -- Seriene: `fase` er 'for' (før cellene) eller 'etter'; bare en endring av en serie som finnes.
  for x, nr in select y, n from jsonb_array_elements(serier) with ordinality z (y, n) loop
    if jsonb_typeof(x) is distinct from 'object'
       or (x ? 'fase' and (x ->> 'art' is distinct from 'endre' or coalesce(x ->> 'fase', '') not in ('for', 'etter'))) then
      raise exception 'Serie % har feil form.', nr using errcode = '22023';
    end if;
  end loop;
  i_dag := personal.i_dag(f);
  horisont := personal.seriehorisont(f);
  for x, nr in select y, n from jsonb_array_elements(overtak) with ordinality z (y, n) loop
    if jsonb_typeof(x) is distinct from 'object'
       or exists (select 1 from jsonb_object_keys(x) k where k not in ('medarbeider', 'dato'))
       or not personal.endringsform(jsonb_build_object('medarbeider', x -> 'medarbeider', 'dato', x -> 'dato', 'revisjon', null, 'status', null)) then
      raise exception 'Overtakelse % har feil form.', nr using errcode = '22023';
    end if;
  end loop;
  for x, nr in select y, n from jsonb_array_elements(celler || kladd) with ordinality z (y, n) loop
    if jsonb_typeof(x) is distinct from 'object'
       or not personal.endringsform(jsonb_build_object('medarbeider', x -> 'medarbeider', 'dato', x -> 'dato', 'revisjon', null, 'status', null)) then
      raise exception 'Endring % har feil form.', nr using errcode = '22023', detail = jsonb_build_object('endring', nr)::text;
    end if;
  end loop;

  -- En annen medarbeiders celle fjernes bare som en bekreftet overtakelse, også når en endring angres.
  -- Ellers settes den bare når en endring angres (vakten gis tilbake).
  if exists (
    select 1 from jsonb_array_elements(celler || kladd) ce
    where (ce ->> 'medarbeider')::uuid <> m
      and (ce ->> 'status' is not null and not angre
        or ce ->> 'status' is null and not exists (
          select 1 from jsonb_array_elements(overtak) o
          where (o ->> 'medarbeider')::uuid = (ce ->> 'medarbeider')::uuid and (o ->> 'dato')::date = (ce ->> 'dato')::date
        ))
  ) then
    raise exception 'Endringen rører en annen medarbeiders celle uten at den er en overtakelse.' using errcode = '42501';
  end if;
  if exists (
    select 1 from jsonb_array_elements(overtak) o
    where (o ->> 'medarbeider')::uuid = m
      or not exists (
        select 1 from jsonb_array_elements(celler || kladd) ce
        where (ce ->> 'medarbeider')::uuid = (o ->> 'medarbeider')::uuid and (ce ->> 'dato')::date = (o ->> 'dato')::date
      )
  ) then
    raise exception 'Overtakelsene må være i cellene som endres.' using errcode = '22023';
  end if;
  if jsonb_array_length(overtak) > 0 and (valg ->> 'overtakelse') is distinct from 'bekreft' then
    raise exception 'Overtakelse av andres vakter krever en uttrykkelig bekreftelse.' using errcode = '42501';
  end if;
  if exists (
    select 1 from jsonb_array_elements(serier) s
    join personal.statusserier ss on ss.id = case when s ->> 'serie' ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then (s ->> 'serie')::uuid end
    where ss.medarbeider_id <> m or ss.fagmiljo_id <> f
  ) then
    raise exception 'Endringen rører en annen medarbeiders serie.' using errcode = '42501';
  end if;

  if not angre then
    -- Cellene og seriene gjelder periodens status.
    -- Ved et bytte kan den gamle statusens serie skrives før cellene (den frigis, #900).
    if exists (
      select 1 from jsonb_array_elements(celler || kladd) ce
      where (ce ->> 'medarbeider')::uuid = m and ce ->> 'status' is not null and ce ->> 'status' <> status
    ) or exists (
      select 1 from jsonb_array_elements(serier) s, jsonb_array_elements(coalesce(s -> 'deler', '[]')) d
      where d ->> 'status' is distinct from status
        and not coalesce(b_status is not null and d ->> 'status' = b_status and s ->> 'art' = 'endre' and s ->> 'fase' = 'for', false)
    ) then
      raise exception 'Endringen gjelder en annen status enn perioden.' using errcode = '22023';
    end if;
    -- En annen status hos medarbeideren selv erstattes eller fjernes (en serie som tar datoen) bare etter et
    -- uttrykkelig valg.
    for x in select y from jsonb_array_elements(celler || kladd) y where (y ->> 'medarbeider')::uuid = m loop
      select coalesce(
        (select coalesce(c.status_id, '') from personal.kladdceller c
         where c.fagmiljo_id = f and c.medarbeider_id = m and c.dato = (x ->> 'dato')::date and c.dato >= personal.i_dag(f)),
        (select o.status_id from personal.oppforinger o where o.fagmiljo_id = f and o.medarbeider_id = m and o.dato = (x ->> 'dato')::date))
      into gammel;
      -- Ved et bytte er den gamle statusen i tidsrommet periodens egen, ikke en annen status.
      if nullif(gammel, '') is not null and gammel <> status and (valg ->> 'andre') is distinct from 'erstatt'
         and not coalesce(gammel = b_status and (x ->> 'dato')::date between b_fra and coalesce(b_til, horisont), false) then
        raise exception 'Andre statuser i tidsrommet erstattes bare etter et uttrykkelig valg.'
          using errcode = '22023', detail = jsonb_build_object('dato', x ->> 'dato')::text;
      end if;
    end loop;
  end if;

  -- Låsene i den felles rekkefølgen (docs/personal-database.md, «Låserekkefølgen») før noe skrives: oppsettet,
  -- seriene, alle datoene endringen kan røre sortert (cellene, kladden og seriene fra i dag til horisonten),
  -- så kladden. Funksjonene under tar de samme låsene igjen i samme transaksjon, så to periodeendringer, eller
  -- en periodeendring og en vanlig endring, venter på hverandre i stedet for å gi vranglås.
  perform personal.las_periodeendringer(f, jsonb_build_array(endring));

  -- Seriene med fasen 'for', cellene (med kladdcellene de tar ut eller setter inn igjen), kladden, så seriene
  -- med fasen 'etter'. Uten fase skrives seriene etter cellene, og når en endring angres, før: de gir datoene
  -- sine tilbake, så cellene kan settes slik de var (med revisjonen `null`). Ved et bytte (#900) frigis den
  -- gamle statusens serie først, og når det angres, settes den tilbake sist. Svaret har seriene i rekkefølgen
  -- de ble sendt.
  -- Normaliseringen i samme transaksjon slår dagene i en uttrykkelig periode sammen over fridagene uansett
  -- antallet arbeidsdager på hver side (`personal.kjeden_bindes`, #951).
  perform set_config('personal.uttrykkelige_perioder',
    case when uttrykkelig is null then '' else jsonb_build_object('medarbeider', m, 'perioder', uttrykkelig)::text end, true);
  for del in select unnest(array['for', 'celler', 'kladd', 'etter']) loop
    if del = 'celler' then
      if jsonb_array_length(celler) > 0 then
        if personal.kan(r, 'editCalendar') then
          svar := svar || public.personal_endre_kalender_med_kladd(f, celler, kladd_ut, kladd_inn);
        elsif jsonb_array_length(kladd_ut) + jsonb_array_length(kladd_inn) > 0 then
          raise exception 'Bare vaktplanansvarlige kan endre kladden.' using errcode = '42501';
        else
          svar := svar || public.personal_endre_kalender(f, celler);
        end if;
      elsif jsonb_array_length(kladd_ut) + jsonb_array_length(kladd_inn) > 0 then
        raise exception 'Periodeendringen har feil form.' using errcode = '22023';
      end if;
    elsif del = 'kladd' then
      if jsonb_array_length(kladd) > 0 then
        svar := svar || jsonb_build_object('kladd', public.personal_endre_kladd(f, kladd));
      end if;
    else
      -- Valgene for ulike klokkeslett og merknader samme dag gjelder når en serie tar inn en lik registrering
      -- (`personal.skriv_statusserie`); uten valg avvises de.
      perform set_config('personal.periodevalg', case when angre then '' else coalesce(valg, '{}')::text end, true);
      for x, nr in select y, n from jsonb_array_elements(serier) with ordinality z (y, n) loop
        fase := coalesce(x ->> 'fase', case when angre then 'for' else 'etter' end);
        continue when fase <> del;
        if coalesce(x ->> 'art', '') not in ('ny', 'endre') then
          raise exception 'Serie % har feil form.', nr using errcode = '22023';
        end if;
        if x ->> 'art' = 'ny' then
          fasesvar := fasesvar || jsonb_build_object(nr::text,
            public.personal_lagre_statusserie(f, m, x -> 'deler', null, x -> 'utelat') -> 'serie');
        else
          if not personal.er_heltall(x -> 'revisjon') or jsonb_typeof(x -> 'serie') is distinct from 'string'
             or (x ->> 'serie') !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
            raise exception 'Serie % har feil form.', nr using errcode = '22023';
          end if;
          fasesvar := fasesvar || jsonb_build_object(nr::text,
            public.personal_endre_statusserie(f, (x ->> 'serie')::uuid, (x ->> 'revisjon')::bigint, x -> 'deler', null, x -> 'utelat', x -> 'unntak') -> 'serie');
        end if;
      end loop;
      perform set_config('personal.periodevalg', '', true);
    end if;
  end loop;
  perform set_config('personal.uttrykkelige_perioder', '', true);
  seriesvar := coalesce((select jsonb_agg(fasesvar -> n::text order by n) from generate_series(1, jsonb_array_length(serier)) n), '[]');
  return svar || jsonb_build_object('serier', seriesvar);
end;
$$;

comment on function public.personal_endre_perioder(uuid, jsonb, jsonb) is
  'En periodeendring (opprette, flytte, endre start og slutt, bytte status, fjerne) lagret samlet: cellene, kladden og seriene, med overtakelse av andres vakter bare etter uttrykkelig bekreftelse (docs/personal-database.md).';
