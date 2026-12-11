-- Personal: en periodestatus redigeres og slettes som én status (#900, del C
-- av #897; docs/personal-database.md, «Den felles periodemodellen»).
--
-- - `public.personal_endre_perioder` tar imot `bytter` ({ status, fra, til? }):
--   en annen status for hele perioden. Medarbeiderens egne registreringer med
--   den gamle statusen i tidsrommet erstattes da uten valget `andre`, og den
--   gamle statusens serie kan skrives i samme endring. Seriene kan ha `fase`
--   ('for' | 'etter'): den gamle statusens serie frigis før cellene, og når
--   endringen angres, settes den tilbake etter dem. Uten `bytter` og `fase`
--   er alt som før. Svaret har seriene i rekkefølgen de ble sendt.
-- - `public.personal_endre_perioder_flere` lagrer flere periodeendringer i én
--   transaksjon (flervalget: hver valgt periode eller dag er én), alt eller
--   ingenting, og angres som ett steg i appen.
-- - `personal.las_periodeendringer`: låsene for én eller flere
--   periodeendringer i den felles rekkefølgen, tatt én gang for alle.
--
-- Tilbakeføring: `personal_endre_perioder` slik den står i
-- 20261210115000_personal_merknad_per_dag.sql; de to nye funksjonene fjernes.

-- --- 1. Låsene -------------------------------------------------------------------

-- Låsene i den felles rekkefølgen (docs/personal-database.md, «Låserekkefølgen»)
-- for alle endringene før noe skrives: oppsettet, seriene, alle datoene
-- endringene kan røre sortert (cellene, kladden og seriene fra i dag til
-- horisonten), så kladden. Funksjonene som skriver, tar de samme låsene igjen
-- i samme transaksjon, så to periodeendringer, eller en periodeendring og en
-- vanlig endring, venter på hverandre i stedet for å gi vranglås. Formen er
-- kontrollert av den som kaller.
create function personal.las_periodeendringer(f uuid, endringer jsonb)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  i_dag constant date := personal.i_dag(f);
  horisont constant date := personal.seriehorisont(f);
  serier constant jsonb := coalesce((select jsonb_agg(s) from jsonb_array_elements(endringer) e, jsonb_array_elements(coalesce(e -> 'serier', '[]')) s), '[]');
  datoer constant jsonb := coalesce((select jsonb_agg(c) from jsonb_array_elements(endringer) e,
    jsonb_array_elements(coalesce(e -> 'celler', '[]') || coalesce(e -> 'kladd', '[]')) c), '[]');
begin
  perform personal.las_oppsett(f);
  perform 1 from (
    select ss.id from personal.statusserier ss
    where ss.fagmiljo_id = f and ss.id in (
      select (s ->> 'serie')::uuid from jsonb_array_elements(serier) s
      where s ->> 'serie' ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$')
    order by ss.id
    for no key update
  ) l;
  perform personal.las_dag(f, x.d)
  from (
    select (e ->> 'dato')::date as d from jsonb_array_elements(datoer) e
    union
    select g::date from jsonb_array_elements(serier) s
    cross join lateral (
      select
        greatest(i_dag, least(
          (select min((d ->> 'fra')::date) from jsonb_array_elements(coalesce(s -> 'deler', '[]')) d where d ->> 'fra' ~ '^\d{4}-\d{2}-\d{2}$'),
          (select min(sd.fra) from personal.statusseriedeler sd where sd.serie_id::text = s ->> 'serie'))) as lo,
        least(horisont, greatest(
          (select max(coalesce((d ->> 'til')::date, horisont)) from jsonb_array_elements(coalesce(s -> 'deler', '[]')) d
           where coalesce(d ->> 'til', '2000-01-01') ~ '^\d{4}-\d{2}-\d{2}$'),
          (select max(coalesce(sd.til, horisont)) from personal.statusseriedeler sd where sd.serie_id::text = s ->> 'serie'))) as hi
    ) r
    cross join generate_series(r.lo, r.hi, interval '1 day') g
    where r.lo <= r.hi
    order by 1
  ) x;
  if exists (select 1 from jsonb_array_elements(endringer) e
             where jsonb_array_length(coalesce(e -> 'kladd', '[]')) + jsonb_array_length(coalesce(e -> 'kladd_ut', '[]'))
                   + jsonb_array_length(coalesce(e -> 'kladd_inn', '[]')) > 0) then
    perform personal.las_kladd(f);
  end if;
end;
$$;

revoke all on function personal.las_periodeendringer(uuid, jsonb) from public, anon, authenticated, service_role;

-- --- 2. Periodeendringen med bytte og faser ------------------------------------------

-- Som i 20261210115000_personal_merknad_per_dag.sql, med `bytter`, `fase` og
-- låsene i `personal.las_periodeendringer`.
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
begin
  if jsonb_typeof(endring) is distinct from 'object'
     or exists (select 1 from jsonb_object_keys(endring) k where k not in ('medarbeider', 'status', 'celler', 'kladd_ut', 'kladd_inn', 'kladd', 'serier', 'overtakelser', 'angre', 'bytter'))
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
  seriesvar := coalesce((select jsonb_agg(fasesvar -> n::text order by n) from generate_series(1, jsonb_array_length(serier)) n), '[]');
  return svar || jsonb_build_object('serier', seriesvar);
end;
$$;

comment on function public.personal_endre_perioder(uuid, jsonb, jsonb) is
  'En periodeendring (opprette, flytte, endre start og slutt, bytte status, fjerne) lagret samlet: cellene, kladden og seriene, med overtakelse av andres vakter bare etter uttrykkelig bekreftelse (docs/personal-database.md).';

-- --- 3. Flere periodeendringer i én transaksjon ----------------------------------------

-- `endringer`: en liste med 1–50 { endring, valg }, lagret i rekkefølge med
-- `personal_endre_perioder` (som kontrollerer hver av dem som alltid). Låsene
-- for alle tas først, i den felles rekkefølgen. Feiler én, lagres ingenting.
-- Svaret er listen med svarene.
create function public.personal_endre_perioder_flere(fagmiljo uuid, endringer jsonb)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  f constant uuid := personal_endre_perioder_flere.fagmiljo;
  r constant text := personal.krev_skrivetilgang(f, 'editOwnStatus');
  x jsonb;
  nr integer;
  svar jsonb := '[]';
begin
  if jsonb_typeof(endringer) is distinct from 'array' or jsonb_array_length(endringer) not between 1 and 50 then
    raise exception 'Endringene må være en liste med 1–50 periodeendringer.' using errcode = '22023';
  end if;
  for x, nr in select y, n from jsonb_array_elements(endringer) with ordinality z (y, n) loop
    if jsonb_typeof(x) is distinct from 'object'
       or exists (select 1 from jsonb_object_keys(x) k where k not in ('endring', 'valg'))
       or jsonb_typeof(x -> 'endring') is distinct from 'object'
       or jsonb_typeof(coalesce(x -> 'endring' -> 'serier', '[]')) <> 'array'
       or jsonb_typeof(coalesce(x -> 'endring' -> 'celler', '[]')) <> 'array'
       or jsonb_typeof(coalesce(x -> 'endring' -> 'kladd', '[]')) <> 'array'
       or jsonb_typeof(coalesce(x -> 'endring' -> 'kladd_ut', '[]')) <> 'array'
       or jsonb_typeof(coalesce(x -> 'endring' -> 'kladd_inn', '[]')) <> 'array' then
      raise exception 'Periodeendring % har feil form.', nr using errcode = '22023';
    end if;
  end loop;
  perform personal.las_periodeendringer(f, (select jsonb_agg(y -> 'endring') from jsonb_array_elements(endringer) y));
  for x in select y from jsonb_array_elements(endringer) with ordinality z (y, n) order by n loop
    svar := svar || jsonb_build_array(public.personal_endre_perioder(f, x -> 'endring', nullif(x -> 'valg', 'null'::jsonb)));
  end loop;
  return svar;
end;
$$;

comment on function public.personal_endre_perioder_flere(uuid, jsonb) is
  'Flere periodeendringer lagret i én transaksjon, i rekkefølge, alt eller ingenting (flervalget, #900; docs/personal-database.md).';

revoke all on function public.personal_endre_perioder_flere(uuid, jsonb) from public, anon, authenticated, service_role;
grant execute on function public.personal_endre_perioder_flere(uuid, jsonb) to authenticated;
