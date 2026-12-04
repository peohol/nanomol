-- Personal: gjentakelsene og de to nye funksjonene (#701, A1,
-- docs/personal-aktiviteter.md §9.1–9.2, docs/personal-database.md,
-- «Gjentakelsene»).
--
-- 1. Funksjonene `personal-gjentakelser` (gjentakende medarbeiderstatuser) og
--    `personal-aktiviteter` (felles aktiviteter) føres inn i katalogen uten
--    noen godkjenning. Databasen nekter dem da `utprøving` og `på` i alle
--    fagmiljøer som ikke er testmiljøer, også OUS Klinisk farmakologi, der
--    `personal` står på `utprøving` i pilotens trinn A (#690). Sandkasse settes
--    på `utprøving` i `*_personal_gjentakelse_utproving.sql`.
-- 2. Gjentakelsesregelen på serveren: `personal.gjentakelsesfeil` og
--    `personal.gjentakelse_datoer`, de samme reglene og meldingene som
--    `supabase/functions/_delt/personal/gjentakelse.ts`. Den felles fasiten
--    (`src/__tests__/personal/gjentakelsesfasit.ts`) kjøres mot begge.
--
-- Ingen tabeller og ingenting nettleseren kan kalle: funksjonene ligger i
-- skjemaet `personal`, som nettleseren ikke har rettigheter til.
--
-- Tilbakeføring: en ny migrasjon som slår av de to funksjonene der de står
-- på, fjerner dem fra katalogen og fjerner funksjonene under.

-- --- 1. Funksjonene i katalogen ------------------------------------------------

do $$
begin
  perform set_config('ousfar.tilgangsgrunn', '#701: gjentakelser og felles aktiviteter i personalkalenderen føres inn i katalogen, uten godkjenning for noe fagmiljø', true);
  insert into public.funksjoner (nokkel, navn, beskrivelse) values
    (
      'personal-gjentakelser',
      'Gjentakende statuser i personalkalenderen',
      'Gjentakende medarbeiderstatuser i personalkalenderen (OUSFAR Personal). Krever også funksjonen personal. Under utvikling: kan bare prøves ut i testmiljøer til den er godkjent for et fagmiljø (docs/personal-aktiviteter.md §9.1).'
    ),
    (
      'personal-aktiviteter',
      'Felles aktiviteter i personalkalenderen',
      'Felles aktiviteter med målgrupper og eierskap i personalkalenderen og på forsiden (OUSFAR Personal). Krever også funksjonen personal. Under utvikling: kan bare prøves ut i testmiljøer til den er godkjent for et fagmiljø (docs/personal-aktiviteter.md §9.1).'
    );
end;
$$;

-- --- 2. Gjentakelsesregelen ----------------------------------------------------

-- En ISO-dato (åååå-mm-dd) som tekst, eller null når teksten ikke er en
-- gyldig dato. Som `isIsoDate` i dates.ts.
create function personal.iso_dato(tekst text)
returns date
language sql
immutable
parallel safe
set search_path = ''
as $$
  select case
    when tekst ~ '^\d{4}-\d{2}-\d{2}$'
      and substr(tekst, 6, 2)::int between 1 and 12
      and substr(tekst, 9, 2)::int between 1 and extract(day from (make_date(substr(tekst, 1, 4)::int, substr(tekst, 6, 2)::int, 1) + interval '1 month - 1 day'))::int
      and substr(tekst, 1, 4)::int >= 1
    then make_date(substr(tekst, 1, 4)::int, substr(tekst, 6, 2)::int, substr(tekst, 9, 2)::int)
  end
$$;

-- Om en JSON-verdi er et helt tall fra `minst` til `mest`, som `heltall` i
-- gjentakelse.ts.
create function personal.json_heltall(verdi jsonb, minst int, mest int)
returns boolean
language sql
immutable
parallel safe
set search_path = ''
as $$
  select case
    when jsonb_typeof(verdi) = 'number' then
      (verdi #>> '{}')::numeric = trunc((verdi #>> '{}')::numeric) and (verdi #>> '{}')::numeric between minst and mest
    else false
  end
$$;

-- Alle forekomstene fra starten til og med `til`, med sluttvilkåret og
-- nummeret fra starten, uten kontroll av regelen (`personal.gjentakelse_datoer`
-- kontrollerer). Ukedagene er 1 = mandag … 7 = søndag; ukene regnes fra
-- mandagen i startens uke; en måned eller et år uten datoen hoppes over og
-- telles ikke.
create function personal.gjentakelse_alle(start date, regel jsonb, til date)
returns table (dato date, nr bigint)
language sql
immutable
parallel safe
set search_path = ''
as $$
  with r as (
    select
      regel ->> 'frekvens' as frekvens,
      (regel ->> 'intervall')::int as n,
      least(
        til,
        date '2099-12-31',
        case when regel #>> '{slutt,type}' = 'dato' then personal.iso_dato(regel #>> '{slutt,dato}') end
      ) as grense,
      case when regel #>> '{slutt,type}' = 'antall' then (regel #>> '{slutt,antall}')::int end as antall,
      start - (extract(isodow from start)::int - 1) as uke0,
      extract(isodow from start)::int as ukedag,
      extract(day from start)::int as dag,
      coalesce((regel ->> 'siste')::boolean, false) as siste,
      (extract(day from start)::int - 1) / 7 + 1 as nummer
  ),
  maneder as (
    -- Den første dagen i hver N. måned fra startens måned, til grensen.
    select (date_trunc('month', start) + make_interval(months => i))::date as m
    from r, generate_series(0, ((extract(year from r.grense) - extract(year from start)) * 12 + extract(month from r.grense) - extract(month from start))::int, r.n) i
    where r.frekvens = 'maned' and r.grense >= start
  ),
  kandidater as (
    select start + i as d
    from r, generate_series(0, r.grense - start, r.n) i
    where r.frekvens = 'dag' and r.grense >= start
    union all
    select r.uke0 + i * 7 + (u.v::int - 1)
    from r, generate_series(0, (r.grense - r.uke0) / 7, r.n) i, jsonb_array_elements_text(regel -> 'ukedager') u(v)
    where r.frekvens = 'uke' and r.grense >= start
    union all
    select case
      when regel ->> 'manedsvalg' = 'ukedag' and r.siste then
        (m.m + interval '1 month - 1 day')::date
          - ((extract(isodow from (m.m + interval '1 month - 1 day'))::int - r.ukedag + 7) % 7)
      when regel ->> 'manedsvalg' = 'ukedag' then
        m.m + ((r.ukedag - extract(isodow from m.m)::int + 7) % 7) + (r.nummer - 1) * 7
      when r.dag <= extract(day from (m.m + interval '1 month - 1 day'))::int then
        m.m + (r.dag - 1)
    end
    from r, maneder m
    union all
    select case
      when extract(month from start) = 2 and extract(day from start) = 29
        and not (y % 4 = 0 and (y % 100 <> 0 or y % 400 = 0)) then null
      else make_date(y, extract(month from start)::int, extract(day from start)::int)
    end
    from r, generate_series(extract(year from start)::int, extract(year from r.grense)::int, r.n) y
    where r.frekvens = 'ar' and r.grense >= start
  ),
  nummerert as (
    select k.d, row_number() over (order by k.d) as nr
    from kandidater k, r
    where k.d is not null and k.d >= start and k.d <= r.grense
  )
  select nummerert.d, nummerert.nr
  from nummerert, r
  where r.antall is null or nummerert.nr <= r.antall
  order by nummerert.d
$$;

comment on function personal.gjentakelse_alle(date, jsonb, date) is
  'Forekomstene av en gjentakelse fra starten til og med en dato, uten kontroll av regelen. Bruk personal.gjentakelse_datoer (docs/personal-aktiviteter.md §9.2).';

-- Hvorfor regelen ikke kan brukes med startdatoen, som en kort norsk melding,
-- eller null når den er gyldig. Samme rekkefølge og meldinger som
-- `gjentakelsesfeil` i gjentakelse.ts.
create function personal.gjentakelsesfeil(start date, regel jsonb)
returns text
language plpgsql
immutable
parallel safe
set search_path = ''
as $$
declare
  ugyldig constant text := 'Gjentakelsen er ugyldig.';
  ukedager constant text[] := array['mandag', 'tirsdag', 'onsdag', 'torsdag', 'fredag', 'lørdag', 'søndag'];
  frekvens text;
  tillatt text[];
  u jsonb;
  slutt jsonb;
  sluttdato date;
  navn text;
begin
  if start is null or start < date '2000-01-01' or start > date '2099-12-31' then
    return 'Startdatoen er ugyldig.';
  end if;
  if regel is null or jsonb_typeof(regel) <> 'object' then
    return ugyldig;
  end if;
  frekvens := case when jsonb_typeof(regel -> 'frekvens') = 'string' then regel ->> 'frekvens' end;
  if frekvens is null or frekvens not in ('dag', 'uke', 'maned', 'ar') then
    return 'Velg hvor ofte det skal gjentas.';
  end if;
  tillatt := case frekvens
    when 'uke' then array['frekvens', 'intervall', 'ukedager', 'slutt']
    when 'maned' then array['frekvens', 'intervall', 'manedsvalg', 'siste', 'slutt']
    else array['frekvens', 'intervall', 'slutt']
  end;
  if exists (select 1 from jsonb_object_keys(regel) k where k <> all (tillatt)) then
    return ugyldig;
  end if;
  if not personal.json_heltall(regel -> 'intervall', 1, 99) then
    return 'Intervallet må være et helt tall fra 1 til 99.';
  end if;

  if frekvens = 'uke' then
    u := regel -> 'ukedager';
    if u is null or jsonb_typeof(u) <> 'array' or jsonb_array_length(u) = 0 then
      return 'Velg minst én ukedag.';
    end if;
    if exists (
      select 1
      from jsonb_array_elements(u) with ordinality e(v, i)
      where case
        when not personal.json_heltall(e.v, 1, 7) then true
        when e.i = 1 then false
        when not personal.json_heltall(u -> (e.i::int - 2), 1, 7) then true
        else (e.v #>> '{}')::numeric <= (u -> (e.i::int - 2) #>> '{}')::numeric
      end
    ) then
      return ugyldig;
    end if;
  end if;

  if frekvens = 'maned' then
    if jsonb_typeof(regel -> 'manedsvalg') is distinct from 'string' or regel ->> 'manedsvalg' not in ('dato', 'ukedag') then
      return 'Velg samme dato eller samme ukedag i måneden.';
    end if;
    if regel ? 'siste' and jsonb_typeof(regel -> 'siste') <> 'boolean' then
      return ugyldig;
    end if;
    if (regel -> 'siste') = 'true'::jsonb and regel ->> 'manedsvalg' <> 'ukedag' then
      return ugyldig;
    end if;
    navn := ukedager[extract(isodow from start)::int];
    if (regel -> 'siste') = 'true'::jsonb and start + 7 <= (date_trunc('month', start) + interval '1 month - 1 day')::date then
      return format('Startdatoen er ikke den siste %sen i måneden.', navn);
    end if;
    if regel ->> 'manedsvalg' = 'ukedag' and (regel -> 'siste') is distinct from 'true'::jsonb
      and (extract(day from start)::int - 1) / 7 + 1 > 4 then
      return format('Startdatoen er den femte %sen i måneden. Velg den siste.', navn);
    end if;
  end if;

  slutt := regel -> 'slutt';
  if slutt is null or jsonb_typeof(slutt) <> 'object' then
    return 'Velg når gjentakelsen slutter.';
  end if;
  if slutt -> 'type' = '"aldri"'::jsonb then
    if (select count(*) from jsonb_object_keys(slutt)) <> 1 then
      return ugyldig;
    end if;
  elsif slutt -> 'type' = '"dato"'::jsonb then
    if (select count(*) from jsonb_object_keys(slutt)) <> 2 then
      return ugyldig;
    end if;
    sluttdato := case when jsonb_typeof(slutt -> 'dato') = 'string' then personal.iso_dato(slutt ->> 'dato') end;
    if sluttdato is null or sluttdato > date '2099-12-31' then
      return 'Sluttdatoen er ugyldig.';
    end if;
    if sluttdato < start then
      return 'Sluttdatoen kan ikke være før startdatoen.';
    end if;
  elsif slutt -> 'type' = '"antall"'::jsonb then
    if (select count(*) from jsonb_object_keys(slutt)) <> 2 then
      return ugyldig;
    end if;
    if not personal.json_heltall(slutt -> 'antall', 1, 730) then
      return 'Antallet må være et helt tall fra 1 til 730.';
    end if;
  else
    return 'Velg når gjentakelsen slutter.';
  end if;

  if not exists (select 1 from personal.gjentakelse_alle(start, regel, date '2099-12-31')) then
    return 'Regelen gir ingen datoer.';
  end if;
  return null;
end;
$$;

comment on function personal.gjentakelsesfeil(date, jsonb) is
  'Hvorfor en gjentakelsesregel ikke kan brukes med startdatoen, eller null når den er gyldig. Samme regler og meldinger som gjentakelse.ts (docs/personal-aktiviteter.md §9.2).';

-- Forekomstene i tidsrommet `fra`–`til` (inklusivt, høyst 400 dager), stigende.
-- Ugyldig regel eller tidsrom gir 22023 med meldingen. Som `forekomster` i
-- gjentakelse.ts; den autoritative beregningen for statusseriene og
-- aktivitetene.
create function personal.gjentakelse_datoer(start date, regel jsonb, fra date, til date)
returns setof date
language plpgsql
immutable
parallel safe
set search_path = ''
as $$
declare
  feil text := personal.gjentakelsesfeil(start, regel);
begin
  if feil is not null then
    raise exception using errcode = '22023', message = feil;
  end if;
  if fra is null or til is null or fra > til or til - fra + 1 > 400 then
    raise exception using errcode = '22023', message = 'Tidsrommet må være fra 1 til 400 dager.';
  end if;
  return query
    select a.dato from personal.gjentakelse_alle(start, regel, til) a where a.dato >= fra order by a.dato;
end;
$$;

comment on function personal.gjentakelse_datoer(date, jsonb, date, date) is
  'Forekomstene av en gjentakelse i et tidsrom på høyst 400 dager; 22023 for en ugyldig regel (docs/personal-aktiviteter.md §9.2).';

-- Ingenting i `personal` kan kalles eller leses av API-rollene.
revoke all on all functions in schema personal from public, anon, authenticated, service_role;
revoke all on all tables in schema personal from public, anon, authenticated, service_role;
