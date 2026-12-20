-- Raskere lesing i kalenderen (#1112): `personal_forlop` og `personal_kalender`.
--
-- Ingen av svarene endres. Det som før ble regnet én gang per registrering
-- eller per dato, regnes nå én gang per kall:
--
-- 1. `personal_forlop` slo opp oppsettet for datoen på hver registrering den
--    leste (`personal.kan_kombineres(personal.regler_for(fagmiljo, dato), …)`),
--    for å vite om statusen kan stå flere ganger samme dag (#1028). Funksjonen
--    leser alltid fra 400 dager før tidsrommet til seriehorisonten, så det var
--    nesten hele tiden den brukte (A5-01). Nå leses oppsettversjonene én gang
--    med datoene de gjelder for (`personal.oppsettspenn`), og datoen slås opp
--    der. Et hull i et forløp med en arbeidsdag i avgjøres på samme måte, uten
--    oppslagene per dag i `personal.kjeden_bindes`.
-- 2. `personal.oppforing_json` slo opp funksjonsbryteren for gjentakelser for
--    hver registrering i en serie (A3-06). `personal_kalender` slår den nå opp
--    én gang og sender svaret inn (det nye tredje argumentet).
-- 3. `personal_kalender` regnet kvalifikasjonskravet per dato også for rollene
--    med innsyn, der det ikke brukes, og planen for koblingen var avhengig av
--    statistikken (A5-06). Rollene med innsyn går nå en egen vei uten kravet.
--    For de andre regnes kravet én gang per oppsettversjon, ferdig
--    (`materialized`) før det kobles.
-- 4. Hjelperne som kalles per rad eller per dag herfra, er i plpgsql
--    (supabase/AGENTS.md): en SQL-funksjon med `set search_path` planlegges på
--    nytt for hvert kall på Postgres 17.
--
-- `personal.oppforing_json(o, med_fritak)` har samme signatur og samme svar som
-- før, og er fortsatt det de andre funksjonene kaller.
--
-- Bare `create or replace` og tre nye funksjoner; ingen tabeller, rettigheter
-- eller data endres. Forrige versjon av appen får de samme svarene.

-- --- Oppsettversjonene med datoene de gjelder for ------------------------------------------------

-- Spennene følger `personal.oppsett_for`: for en dato gjelder den høyeste
-- versjonen med `gjelder_fra` på eller før datoen, og før alle versjonene den
-- laveste. En versjon gjelder altså fra `gjelder_fra` til den tidligste
-- `gjelder_fra` blant de høyere versjonene (`til`, ikke medregnet), og den
-- laveste også alt før. En versjon som en høyere versjon dekker helt, gir
-- ingen rad. `flere` er statusene `personal.kan_kombineres(regler, s, s)` er
-- sann for: de som kan stå flere ganger samme dag (#1028).
create function personal.oppsettspenn(fagmiljo uuid)
returns table (fra date, til date, regler jsonb, flere text[])
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  return query
    with v as (
      select o.versjon, o.gjelder_fra, o.regler,
        min(o.gjelder_fra) over (order by o.versjon desc rows between unbounded preceding and 1 preceding) as neste,
        row_number() over (order by o.versjon) as nr
      from personal.oppsett o
      where o.fagmiljo_id = oppsettspenn.fagmiljo
    )
    select case when v.nr = 1 then date '-infinity' else v.gjelder_fra end,
      coalesce(v.neste, date 'infinity'),
      v.regler,
      array(
        select distinct s ->> 'id'
        from jsonb_array_elements(coalesce(v.regler -> 'statuses', '[]'::jsonb)) s
        where personal.kan_kombineres(v.regler, s ->> 'id', s ->> 'id'))
    from v
    where v.neste is null or v.nr = 1 or v.gjelder_fra < v.neste;
end;
$$;

revoke all on function personal.oppsettspenn(uuid) from public, anon, authenticated, service_role;

comment on function personal.oppsettspenn(uuid) is
  'Oppsettversjonene med datoene de gjelder for (fra og med fra, til og ikke med til, som personal.oppsett_for), og statusene som kan stå flere ganger samme dag (#1028). For lesing som trenger oppsettet for mange datoer: ett oppslag per kall i stedet for ett per dato (#1112).';

-- Forrige definisjon: 20261217230000_personal_flere_statuser_perioder.sql.
-- To endringer, ingen i svaret: `gren` slås opp i `spenn` i stedet for i
-- oppsettet per rad, og et hull med en arbeidsdag i avgjøres uten
-- `personal.kjeden_bindes` når ingen av sidene er i en serie.
create or replace function public.personal_forlop(fagmiljo uuid, fra date, til date)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  r constant text := personal.krev_tilgang(personal_forlop.fagmiljo, 'view');
  serier constant boolean := intern.funksjon_tilgjengelig('personal-gjentakelser', personal_forlop.fagmiljo);
  bro constant boolean := coalesce(((personal.gjeldende_oppsett(personal_forlop.fagmiljo)).regler -> 'periodsBridgeDaysOff') = 'true'::jsonb, false);
  start date;
  slutt date;
begin
  perform personal.krev_tidsrom(personal_forlop.fra, personal_forlop.til);
  start := greatest(date '2000-01-01', personal_forlop.fra - 400);
  slutt := least(date '2099-12-31', greatest(personal_forlop.til, personal.seriehorisont(personal_forlop.fagmiljo)) + 1);
  return coalesce((
    -- En status som kan stå flere ganger samme dag (Møte, Undervisning), er ett forløp bare i den samme serien;
    -- registreringene hver for seg er hvert sitt (#1028, `gren`). Ellers er `gren` null, som før.
    with spenn as materialized (
      select v.fra, v.til, v.regler, v.flere from personal.oppsettspenn(personal_forlop.fagmiljo) v
    ),
    g as (
      select x.*, case when serier then x.serie end as egen_serie,
        case when exists (select 1 from spenn v where x.dato >= v.fra and x.dato < v.til and x.status_id = any (v.flere))
          then coalesce((case when serier then x.serie end)::text, x.id::text) end as gren
      from personal.oppforinger x
      where x.fagmiljo_id = personal_forlop.fagmiljo and x.dato between start and slutt
    ),
    n as (
      select x.medarbeider_id, x.status_id, x.gren, x.dato, x.egen_serie as serie,
        lag(x.dato) over w as forrige,
        lag(x.egen_serie) over w as forrige_serie
      from g x
      window w as (partition by x.medarbeider_id, x.status_id, x.gren order by x.dato)
    ),
    -- Et nytt forløp der det er et hull, men ikke over tomme dager uten arbeid
    -- der periodene går over fridagene (#849), og ikke over unntak i serien
    -- til registreringen på en av sidene (#860).
    s as (
      select n.*,
        case
          when n.forrige is null then 1
          when n.forrige = n.dato - 1 then 0
          when (n.dato - n.forrige <= 10 or n.serie is not null or n.forrige_serie is not null)
            -- Uten serie på noen av sidene binder kjeden bare over dager uten arbeid, og bare der periodene
            -- går over fridagene. En arbeidsdag i hullet gir derfor alltid nei i `kjeden_bindes`; her
            -- ses det uten oppslagene per dag. `kjeden_bindes` avgjør fortsatt alt som slipper gjennom.
            and (n.serie is not null or n.forrige_serie is not null
              or (bro and not exists (
                select 1 from generate_series(1, n.dato - n.forrige - 1) i
                join spenn v on n.forrige + i >= v.fra and n.forrige + i < v.til
                where personal.dagtype(v.regler, n.forrige + i) = 'work')))
            and personal.kjeden_bindes(personal_forlop.fagmiljo, n.medarbeider_id, n.status_id, bro, n.forrige, n.forrige_serie, n.dato, n.serie) then 0
          else 1
        end as ny
      from n
    ),
    o as (
      select s.*, sum(s.ny) over (partition by s.medarbeider_id, s.status_id, s.gren order by s.dato) as gruppe
      from s
    ),
    f as (
      select o.medarbeider_id, o.status_id, min(o.dato) as fra, max(o.dato) as til, count(*) as antall,
        array_agg(o.dato order by o.dato) as datoer,
        case when count(o.serie) = count(*) and count(distinct o.serie) = 1 then (array_agg(o.serie))[1] end as serie,
        array_agg(distinct o.serie) filter (where o.serie is not null) as alle_serier
      from o
      group by o.medarbeider_id, o.status_id, o.gren, o.gruppe
      having min(o.dato) <= personal_forlop.til and max(o.dato) >= personal_forlop.fra
    )
    -- Når forløpet når dagen serien er skrevet til, gir serien slutten: den siste
    -- forekomsten (`siste`) for en serie med slutt, ellers «inntil videre».
    select jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
        'medarbeider', f.medarbeider_id,
        'status', f.status_id,
        'fra', f.fra,
        'til', case when k.kant and k.siste > f.til then k.siste else f.til end,
        'apen', case when k.kant and k.siste is null then true end,
        'serie', f.serie,
        'unntak', (
          select jsonb_agg(distinct u.dato order by u.dato) from personal.statusserieunntak u
          where u.serie_id = any (f.alle_serier) and u.dato between f.fra and f.til and not u.dato = any (f.datoer)),
        'opplysninger', case when f.antall > 1 then
          personal.periodeopplysninger(personal_forlop.fagmiljo, bro, f.medarbeider_id, f.status_id, f.fra, f.til) end,
        'uttrykkelig', case when f.antall > 1 then (
          select jsonb_agg(jsonb_build_object('fra', u.fra, 'til', u.til) order by u.fra, u.til)
          from personal.uttrykkelige_perioder u
          where u.medarbeider_id = f.medarbeider_id and u.status_id = f.status_id and u.fra < f.til and u.til > f.fra) end
      )) order by f.medarbeider_id, f.fra)
    from f
    left join lateral (
      select s.siste, true as kant
      from personal.oppforinger x
      join personal.statusserier s on s.id = x.serie
      where serier and x.fagmiljo_id = personal_forlop.fagmiljo and x.medarbeider_id = f.medarbeider_id and x.dato = f.til
        and x.status_id = f.status_id and x.serie = any (f.alle_serier)
        and f.til >= s.materialisert_til
    ) k on true
  ), '[]'::jsonb);
end;
$function$;

-- --- Registreringen som JSON, med bryteren for gjentakelser slått opp av den som kaller ----------

-- `med_serie`: funksjonen for gjentakelser er tilgjengelig for den innloggede
-- i fagmiljøet, så serien registreringen hører til, kan vises. Ellers som
-- `personal.oppforing_json(o, med_fritak)`.
create function personal.oppforing_json(o personal.oppforinger, med_fritak boolean, med_serie boolean)
returns jsonb
language plpgsql
stable
set search_path = ''
as $$
begin
  return jsonb_strip_nulls(jsonb_build_object(
    'id', o.id,
    'medarbeider', o.medarbeider_id,
    'dato', o.dato,
    'status', o.status_id,
    'tid', case when o.fra_min is not null then jsonb_build_object('start', o.fra_min, 'end', o.til_min) end,
    'merknad', o.merknad,
    'laast', nullif(o.laast, false),
    'regelversjon', o.regelversjon,
    'revisjon', o.revisjon,
    'serie', case when med_serie then o.serie end,
    'aktivitet', case when o.aktivitet_rot is not null then o.aktivitet_rot || ':' || o.aktivitet_dato end,
    'overstyrer', case when o.overstyrer_rot is not null then o.overstyrer_rot || ':' || o.overstyrer_dato end
  )) || case when med_fritak then jsonb_build_object('fritak', o.fritak, 'fritak_revisjon', o.fritak_revisjon) else '{}'::jsonb end;
end;
$$;

revoke all on function personal.oppforing_json(personal.oppforinger, boolean, boolean) from public, anon, authenticated, service_role;

comment on function personal.oppforing_json(personal.oppforinger, boolean, boolean) is
  'Registreringen slik appen leser den. med_serie: gjentakelsene er tilgjengelige for den innloggede (slått opp én gang av den som kaller, #1112).';

-- Forrige definisjon: 20261220094000_personal_aktivitetsoverstyring.sql. Samme
-- svar: bryteren slås fortsatt opp her, og bare for en registrering i en serie.
create or replace function personal.oppforing_json(o personal.oppforinger, med_fritak boolean)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  return personal.oppforing_json(o, med_fritak,
    o.serie is not null and intern.funksjon_tilgjengelig('personal-gjentakelser', o.fagmiljo_id, (select auth.uid())));
end;
$$;

-- Forrige definisjon: 20261127210000_personal_grunnmur.sql. Samme uttrykk;
-- kalles per registrering fra `personal_kalender` for rollene uten innsyn.
create or replace function personal.kvalifisert(medarbeider uuid, status text, dato date)
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  return exists (
    select 1 from personal.kvalifikasjoner k
    where k.medarbeider_id = kvalifisert.medarbeider and k.status_id = kvalifisert.status
      and k.fra <= kvalifisert.dato and (k.til is null or k.til >= kvalifisert.dato)
  );
end;
$$;

-- --- Kalenderen ----------------------------------------------------------------------------------

-- Statusene som krever kvalifikasjon i et regelsett. Samme uttrykk som
-- `personal.krever_kvalifikasjon(fagmiljo, dato)` hadde; den kaller nå denne.
create function personal.krever_kvalifikasjon(regler jsonb)
returns text[]
language plpgsql
immutable
set search_path = ''
as $$
begin
  return (
    select coalesce(array_agg(s ->> 'id'), '{}')
    from jsonb_array_elements(coalesce(regler -> 'statuses', '[]'::jsonb)) s
    where (s -> 'requiresQualification') = 'true'::jsonb
  );
end;
$$;

revoke all on function personal.krever_kvalifikasjon(jsonb) from public, anon, authenticated, service_role;

comment on function personal.krever_kvalifikasjon(jsonb) is
  'Statusene som krever kvalifikasjon i regelsettet (P7b).';

-- Forrige definisjon: 20261130140000_personal_dekning_for_kolleger.sql. Samme
-- svar for alle rollene.
create or replace function public.personal_kalender(fagmiljo uuid, fra date, til date)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  r constant text := personal.krev_tilgang(personal_kalender.fagmiljo, 'view');
  innsyn constant boolean := personal.kan(r, 'editCalendar');
  vis_fritak constant boolean := personal.kan(r, 'manageExemption');
  vis_serie constant boolean := intern.funksjon_tilgjengelig('personal-gjentakelser', personal_kalender.fagmiljo, (select auth.uid()));
  oppforinger jsonb;
begin
  perform personal.krev_tidsrom(personal_kalender.fra, personal_kalender.til);
  if innsyn then
    -- Rollene med innsyn ser kvalifikasjonene i grunnlaget og regner dekningen selv.
    select jsonb_agg(personal.oppforing_json(o, vis_fritak, vis_serie) order by o.dato, o.medarbeider_id) into oppforinger
    from personal.oppforinger o
    where o.fagmiljo_id = personal_kalender.fagmiljo and o.dato between personal_kalender.fra and personal_kalender.til;
  else
    with o as (
      select * from personal.oppforinger x
      where x.fagmiljo_id = personal_kalender.fagmiljo and x.dato between personal_kalender.fra and personal_kalender.til
    ),
    -- Kravet regnes én gang per oppsettversjon, ferdig før det kobles til registreringene.
    krav as materialized (
      select v.fra, v.til, personal.krever_kvalifikasjon(v.regler) as statuser
      from personal.oppsettspenn(personal_kalender.fagmiljo) v
    )
    select jsonb_agg(
      personal.oppforing_json(o, vis_fritak, vis_serie)
        || case
          when k.statuser is not null and o.status_id = any (k.statuser) then
            case when personal.kvalifisert(o.medarbeider_id, o.status_id, o.dato) then '{}'::jsonb else jsonb_build_object('ukvalifisert', true) end
          else '{}'::jsonb
        end
      order by o.dato, o.medarbeider_id) into oppforinger
    from o
    left join krav k on o.dato >= k.fra and o.dato < k.til;
  end if;
  return jsonb_build_object(
    'fra', personal_kalender.fra,
    'til', personal_kalender.til,
    'grunnlagsklokke', personal.grunnlagsklokke(personal_kalender.fagmiljo),
    'oppforinger', coalesce(oppforinger, '[]'::jsonb)
  );
end;
$$;

-- --- Hjelperne som kalles per rad eller per dag i lesestien, i plpgsql -------------------------

-- Mekanisk, som 20261220073500_tilgangshjelpere_plpgsql.sql: samme signatur,
-- samme uttrykk, samme `stable`/`immutable`, `security definer` og
-- `search_path` som før; bare språket er byttet. `personal.kjeden_bindes` og
-- `personal.arbeidsdager_inntil` slår opp arbeidskalenderen for hver dag i et
-- opphold (`er_brodag` → `regler_for` → `oppsett_for` → `dagtype`), og
-- `personal_kalender` kvalifikasjonskravet for hver dato. Hele kjeden gjøres om
-- samlet: står én SQL-funksjon igjen midt i den, planlegges alt under den
-- fortsatt på nytt for hvert kall.

-- Forrige definisjon: 20261127210000_personal_grunnmur.sql
create or replace function personal.oppsett_for(fagmiljo uuid, dato date)
returns personal.oppsett
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  svar personal.oppsett;
begin
  select o.* into svar from personal.oppsett o
  where o.fagmiljo_id = oppsett_for.fagmiljo
  order by (o.gjelder_fra <= oppsett_for.dato) desc, case when o.gjelder_fra <= oppsett_for.dato then -o.versjon else o.versjon end
  limit 1;
  -- Uten oppsett svarte SQL-funksjonen null, ikke en rad med bare tomme felt.
  if not found then
    return null;
  end if;
  return svar;
end;
$$;

-- Forrige definisjon: 20261127220000_personal_kalender.sql
create or replace function personal.regler_for(fagmiljo uuid, dato date)
returns jsonb
language plpgsql
stable
set search_path = ''
as $$
begin
  return (personal.oppsett_for(regler_for.fagmiljo, regler_for.dato)).regler;
end;
$$;

-- Forrige definisjon: 20261127220000_personal_kalender.sql
create or replace function personal.helligdag(dato date, kalender text default 'no')
returns text
language plpgsql
immutable
set search_path = ''
as $$
begin
  return (
    select h.navn
    from (select extract(year from dato)::integer as aar, personal.paaskedag(extract(year from dato)::integer) as p) x
    cross join lateral (values
      (1, make_date(x.aar, 1, 1), 'Første nyttårsdag'),
      (2, x.p - 3, 'Skjærtorsdag'),
      (3, x.p - 2, 'Langfredag'),
      (4, x.p, 'Første påskedag'),
      (5, x.p + 1, 'Andre påskedag'),
      (6, make_date(x.aar, 5, 1), 'Arbeidernes dag'),
      (7, make_date(x.aar, 5, 17), 'Grunnlovsdagen'),
      (8, x.p + 39, 'Kristi himmelfartsdag'),
      (9, x.p + 49, 'Første pinsedag'),
      (10, x.p + 50, 'Andre pinsedag'),
      (11, make_date(x.aar, 12, 25), 'Første juledag'),
      (12, make_date(x.aar, 12, 26), 'Andre juledag')
    ) h (n, d, navn)
    where kalender = 'no' and h.d = dato
    order by h.n desc
    limit 1
  );
end;
$$;

-- Forrige definisjon: 20261127220000_personal_kalender.sql
create or replace function personal.arbeidskalender(regler jsonb)
returns jsonb
language plpgsql
immutable
set search_path = ''
as $$
begin
  return coalesce(regler -> 'workCalendar', '{"weekdays": [true, true, true, true, true, false, false], "holidays": false}'::jsonb);
end;
$$;

-- Forrige definisjon: 20261127220000_personal_kalender.sql
create or replace function personal.dagtype(regler jsonb, dato date)
returns text
language plpgsql
immutable
set search_path = ''
as $$
declare
  k constant jsonb := personal.arbeidskalender(regler);
begin
  return case
    when (k -> 'holidays') is distinct from 'true'::jsonb
      and personal.helligdag(dato, coalesce(k ->> 'holidayCalendar', 'no')) is not null then 'holiday'
    when (k -> 'weekdays' -> (extract(isodow from dato)::integer - 1)) = 'true'::jsonb then 'work'
    when extract(isodow from dato) >= 6 then 'weekend'
    else 'nonWorkday'
  end;
end;
$$;

-- Forrige definisjon: 20261210100000_personal_generelle_perioder.sql
create or replace function personal.er_brodag(fagmiljo uuid, bro boolean, dato date)
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  return er_brodag.bro and personal.dagtype(personal.regler_for(er_brodag.fagmiljo, er_brodag.dato), er_brodag.dato) <> 'work';
end;
$$;

-- Forrige definisjon: 20261130140000_personal_dekning_for_kolleger.sql.
-- Uttrykket står nå i varianten som tar reglene (øverst i migrasjonen).
create or replace function personal.krever_kvalifikasjon(fagmiljo uuid, dato date)
returns text[]
language plpgsql
stable
set search_path = ''
as $$
begin
  return personal.krever_kvalifikasjon(personal.regler_for(krever_kvalifikasjon.fagmiljo, krever_kvalifikasjon.dato));
end;
$$;
