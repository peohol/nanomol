-- Personal: én felles lagring av periodeendringer (#862, #860 del B og B1,
-- den felles kontrakten §2.3, docs/personal-database.md).
--
-- `public.personal_endre_perioder(fagmiljo, endring, valg)` lagrer en
-- periodeendring fra statusboblen, dra, håndtakene eller markeringen
-- (`_delt/personal/periodeplan.ts`) i én transaksjon: cellene i kalenderen
-- (med kladdcellene den tar ut), endringene i kladden, og seriene, i den
-- rekkefølgen. Den gjør ingenting selv utover kontrollene under; hver del går
-- gjennom de vanlige funksjonene (`personal_endre_kalender(_med_kladd)`,
-- `personal_endre_kladd`, `personal_lagre_statusserie`,
-- `personal_endre_statusserie`), så rettighetene, reglene, egne statuser,
-- kladden, publiseringen, revisjonene og sammenslåingen
-- (`personal.normaliser_perioder`, del A) gjelder uendret. Feiler én del,
-- lagres ingenting.
--
-- Kontrollene for selve periodeendringen (B1):
--
-- - En endring rører bare en annen medarbeiders celle når cellen står i
--   `overtakelser`, og bare med `valg.overtakelse = 'bekreft'` (42501
--   ellers): vanlig lagring eller «Erstatt» er aldri en fullmakt til å ta
--   andres vakter. En overtakelse fjerner vakten hos den som har den.
-- - En annen status hos medarbeideren selv erstattes eller fjernes (også når
--   en serie tar datoen) bare med `valg.andre = 'erstatt'` (22023 ellers).
-- - Cellene og seriene gjelder periodens medarbeider og status.
--
-- `endring.angre` er angre og gjør om av en lagret periodeendring: den gir
-- cellene og seriene tilbake slik de var, og krever ingen ny bekreftelse
-- (rettighetene gjelder som ellers).
--
-- Rettighetene er de vanlige: en kollega endrer bare egne statuser fra i dag,
-- og bare vaktplanansvarlige endrer kladden og andres celler.
--
-- Tilbakeføring: `drop function public.personal_endre_perioder(uuid, jsonb, jsonb)`.

create function public.personal_endre_perioder(fagmiljo uuid, endring jsonb, valg jsonb)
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
begin
  if jsonb_typeof(endring) is distinct from 'object'
     or exists (select 1 from jsonb_object_keys(endring) k where k not in ('medarbeider', 'status', 'celler', 'kladd_ut', 'kladd_inn', 'kladd', 'serier', 'overtakelser', 'angre'))
     or (valg is not null and jsonb_typeof(valg) not in ('object', 'null')) then
    raise exception 'Periodeendringen har feil form.' using errcode = '22023';
  end if;
  if jsonb_typeof(valg) = 'object' and (
       exists (select 1 from jsonb_object_keys(valg) k where k not in ('andre', 'overtakelse', 'tid'))
       or coalesce(valg ->> 'andre', 'erstatt') not in ('erstatt', 'behold')
       or coalesce(valg ->> 'overtakelse', 'bekreft') not in ('bekreft', 'behold')
       or coalesce(valg ->> 'tid', 'ny') not in ('ny', 'eksisterende')) then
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
    if exists (
      select 1 from jsonb_array_elements(celler || kladd) ce
      where (ce ->> 'medarbeider')::uuid = m and ce ->> 'status' is not null and ce ->> 'status' <> status
    ) or exists (
      select 1 from jsonb_array_elements(serier) s, jsonb_array_elements(coalesce(s -> 'deler', '[]')) d
      where d ->> 'status' is distinct from status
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
      if nullif(gammel, '') is not null and gammel <> status and (valg ->> 'andre') is distinct from 'erstatt' then
        raise exception 'Andre statuser i tidsrommet erstattes bare etter et uttrykkelig valg.'
          using errcode = '22023', detail = jsonb_build_object('dato', x ->> 'dato')::text;
      end if;
    end loop;
  end if;

  -- Låsene i den felles rekkefølgen (docs/personal-database.md, «Låserekkefølgen») før noe skrives: oppsettet,
  -- seriene, alle datoene endringen kan røre sortert (cellene, kladden og seriene fra i dag til horisonten),
  -- så kladden. Funksjonene under tar de samme låsene igjen i samme transaksjon, så to periodeendringer, eller
  -- en periodeendring og en vanlig endring, venter på hverandre i stedet for å gi vranglås.
  perform personal.las_oppsett(f);
  perform 1 from (
    select ss.id from personal.statusserier ss
    where ss.fagmiljo_id = f and ss.id in (
      select (s ->> 'serie')::uuid from jsonb_array_elements(serier) s
      where s ->> 'serie' ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$')
    order by ss.id
    for no key update
  ) l;
  i_dag := personal.i_dag(f);
  horisont := personal.seriehorisont(f);
  perform personal.las_dag(f, x.d)
  from (
    select (e ->> 'dato')::date as d from jsonb_array_elements(celler || kladd) e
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
  if jsonb_array_length(kladd) + jsonb_array_length(kladd_ut) + jsonb_array_length(kladd_inn) > 0 then
    perform personal.las_kladd(f);
  end if;

  -- Cellene (med kladdcellene de tar ut eller setter inn igjen), kladden, så seriene. Når en endring angres,
  -- seriene først: de gir datoene sine tilbake, så cellene kan settes slik de var (med revisjonen `null`).
  for del in select unnest(case when angre then array['serier', 'celler', 'kladd'] else array['celler', 'kladd', 'serier'] end) loop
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
      for x, nr in select y, n from jsonb_array_elements(serier) with ordinality z (y, n) loop
        if jsonb_typeof(x) is distinct from 'object' or coalesce(x ->> 'art', '') not in ('ny', 'endre') then
          raise exception 'Serie % har feil form.', nr using errcode = '22023';
        end if;
        if x ->> 'art' = 'ny' then
          seriesvar := seriesvar || jsonb_build_array(
            public.personal_lagre_statusserie(f, m, x -> 'deler', null, x -> 'utelat') -> 'serie');
        else
          if not personal.er_heltall(x -> 'revisjon') or jsonb_typeof(x -> 'serie') is distinct from 'string'
             or (x ->> 'serie') !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
            raise exception 'Serie % har feil form.', nr using errcode = '22023';
          end if;
          seriesvar := seriesvar || jsonb_build_array(
            public.personal_endre_statusserie(f, (x ->> 'serie')::uuid, (x ->> 'revisjon')::bigint, x -> 'deler', null, x -> 'utelat', x -> 'unntak') -> 'serie');
        end if;
      end loop;
    end if;
  end loop;
  return svar || jsonb_build_object('serier', seriesvar);
end;
$$;

comment on function public.personal_endre_perioder(uuid, jsonb, jsonb) is
  'En periodeendring (opprette, flytte, endre start og slutt, fjerne) lagret samlet: cellene, kladden og seriene, med overtakelse av andres vakter bare etter uttrykkelig bekreftelse (docs/personal-database.md).';

revoke all on function public.personal_endre_perioder(uuid, jsonb, jsonb) from public, anon, authenticated, service_role;
grant execute on function public.personal_endre_perioder(uuid, jsonb, jsonb) to authenticated;
