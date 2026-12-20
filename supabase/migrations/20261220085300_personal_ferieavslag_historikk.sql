-- Avviste ferieregistreringer i historikken (#1104, del av revisjonen #1072).
--
-- docs/personal.md §6.6: bare de ferieansvarlige ser en avvist registrering i
-- historikken; for alle andre har den aldri stått der. Skjermingen i
-- `personal.synlige_endringer` (20261218100000_personal_ferie_grunnmur.sql)
-- dekket bare endringsloggen. Tre spor viste likevel avslaget til
-- vaktplanansvarlige og lokale administratorer uten ferieansvar:
--
-- 1. Seriebildene (`personal.seriebilder`, i `personal_registreringshistorikk`
--    og `personal_endringshistorikk`): et ønske over flere dager lagres som en
--    serie, og revisjonene ga hele ønsket med merknaden og dagene som ble
--    fjernet ved avslaget. Nå utelates seriene som har båret en avvist
--    registrering, for andre enn de ferieansvarlige.
-- 2. Den eldre `public.personal_historikk` leste loggen direkte. Nå leser den
--    gjennom `personal.synlige_endringer`, som de andre oppslagene.
-- 3. Et ønske som erstattet en annen status (Hjemmekontor → Ønske om fri):
--    hele registreringen ble skjult, også overgangen, så historikken sluttet
--    med «Hjemmekontor» mens dagen var tom. Nå vises overgangen som at den
--    gamle statusen ble fjernet, uten spor av ønsket.
--
-- Avvist er også ønsket bak en godkjent ferie som senere omgjøres til avvist
-- (`personal_omgjor_ferievedtak`): godkjenningen ga registreringen en ny ID, så
-- avslaget følges bakover gjennom kjeden av ønske- og ferieregistreringer.
--
-- De ferieansvarlige ser alt som før. Ingen data endres.

-- --- 1. Avslagene som er skjult for den innloggede ---------------------------------

-- Registreringene som er avvist, når den innloggede ikke er ferieansvarlig (for
-- de ferieansvarlige: ingen): hver registrering som er fjernet med opphavet
-- `ferieavslag`, og kjeden av ønske- og ferieregistreringer den ble til fra.
-- En godkjenning (Ønske om fri → Ferie) og en tilbakestilling til «Ikke
-- vurdert» (Ferie → Ønske om fri) er statusbytter som gir registreringen en
-- ny ID, så en godkjent ferie som omgjøres til avvist, er en annen
-- registrering enn ønsket den kom fra. Kjeden følges bakover gjennom
-- overgangsradene så lenge statusen før er en ønske- eller feriestatus i en
-- versjon av oppsettet; registreringen før er den nyeste raden på dagen som
-- endte i den statusen. `kl` er tidspunktet for avslaget, for hele kjeden.
-- Uten `security definer`, som `personal.synlige_endringer`, så Postgres
-- legger den rett inn i spørringen; ingen rolle kan kalle den.
create function personal.skjulte_ferieavslag(fagmiljo uuid)
returns table (oppforing_id uuid, medarbeider_id uuid, dato date, status text, kl timestamptz)
language sql
stable
as $$
  with recursive feriestatuser as (
    select distinct v.status
    from personal.oppsett o
    cross join lateral (values (o.regler -> 'vacation' ->> 'wishStatus'), (o.regler -> 'vacation' ->> 'vacationStatus')) v (status)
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
$$;

revoke all on function personal.skjulte_ferieavslag(uuid) from public, anon, authenticated, service_role;

-- --- 2. Den skjermede loggen -------------------------------------------------------

-- Som 20261218100000_personal_ferie_grunnmur.sql, men overgangen inn i en
-- avvist registrering fra en annen status vises som en fjerning av den gamle
-- statusen: et statusbytte gir registreringen en ny ID
-- (`personal.skriv_kalender_rader`), så raden med to ulike statuser og den
-- avviste registreringens ID er overgangen. Den får ID-en til registreringen
-- som sto der før (den nyeste raden som endte i den statusen), slik en vanlig
-- sletting ville fått. En overgang inne i kjeden (ønsket som ble ferie) er
-- skjult som resten: statusen før er da selv en avvist registrering på dagen.
create or replace function personal.synlige_endringer(fagmiljo uuid, med_fritak boolean)
returns table (id bigint, medarbeider_id uuid, dato date, kl timestamptz, aktor uuid, aktor_medarbeider uuid, opphav text, foer jsonb, etter jsonb, oppforing_id uuid)
language sql
stable
as $$
  with avvist as materialized (
    select * from personal.skjulte_ferieavslag(synlige_endringer.fagmiljo)
  )
  select x.id, x.medarbeider_id, x.dato, x.kl, x.aktor, x.aktor_medarbeider, x.opphav, x.foer, x.etter, x.oppforing_id
  from (
    select e.id, e.medarbeider_id, e.dato, e.kl, e.aktor, e.aktor_medarbeider,
      case when a.oppforing_id is null then e.opphav end as opphav,
      case when synlige_endringer.med_fritak then e.foer else e.foer - 'fritak' end as foer,
      case
        when a.oppforing_id is not null then null
        when synlige_endringer.med_fritak then e.etter
        else e.etter - 'fritak'
      end as etter,
      case
        when a.oppforing_id is null then e.oppforing_id
        else (
          select p.oppforing_id from personal.endringer p
          where p.fagmiljo_id = e.fagmiljo_id and p.medarbeider_id = e.medarbeider_id and p.dato = e.dato
            and p.id < e.id and p.etter ->> 'status' = e.foer ->> 'status'
          order by p.id desc limit 1
        )
      end as oppforing_id
    from personal.endringer e
    left join (select distinct v.oppforing_id from avvist v where v.oppforing_id is not null) a on a.oppforing_id = e.oppforing_id
    where e.fagmiljo_id = synlige_endringer.fagmiljo
      and (
        a.oppforing_id is null
        or (
          e.foer ->> 'status' <> e.etter ->> 'status'
          and not exists (
            select 1 from avvist v
            where v.medarbeider_id = e.medarbeider_id and v.dato = e.dato and v.status = e.foer ->> 'status'
          )
        )
      )
      -- Eldre loggrader uten registreringens ID: etter medarbeider, dato og status.
      and not exists (
        select 1 from avvist v
        where e.oppforing_id is null and v.medarbeider_id = e.medarbeider_id and v.dato = e.dato
          and v.status in (e.foer ->> 'status', e.etter ->> 'status')
      )
  ) x
  where x.foer is distinct from x.etter
$$;

-- --- 3. Seriebildene ---------------------------------------------------------------

-- Som 20261214230000_personal_endringshistorikk.sql, uten seriene som har båret
-- en avvist ferieregistrering, for andre enn de ferieansvarlige: en serie som
-- før avslaget hadde en del med den avviste statusen over den avviste datoen
-- (for hele kjeden: både ønsket og ferien det ble til).
-- Hele serien utelates (også revisjonene før og etter), så verken ønskets
-- utstrekning, merknaden, unntakene eller tidspunktet for avslaget følger med.
-- Radene for dagene som ikke ble avvist, står i loggen som før.
create or replace function personal.seriebilder(fagmiljo uuid, medarbeider uuid, fra_kl timestamptz, til_kl timestamptz)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  with skjult as materialized (
    select distinct s.id
    from personal.skjulte_ferieavslag(seriebilder.fagmiljo) a
    join personal.statusserier s on s.fagmiljo_id = seriebilder.fagmiljo and s.medarbeider_id = a.medarbeider_id
    join personal.statusseriehistorikk h on h.serie_id = s.id and h.kl <= a.kl
    where (seriebilder.medarbeider is null or a.medarbeider_id = seriebilder.medarbeider)
      and exists (
        select 1 from jsonb_array_elements(h.deler) d
        where d ->> 'status' = a.status
          and (d ->> 'fra')::date <= a.dato
          and coalesce((d ->> 'til')::date, 'infinity'::date) >= a.dato
      )
  )
  select coalesce((
    select jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
      'serie', s.id,
      'medarbeider', s.medarbeider_id,
      'kl', h.kl,
      'hendelse', h.hendelse,
      'dato', h.dato,
      'deler', case when seriebilder.medarbeider is not null and h.hendelse <> 'utvidelse' then h.deler end,
      'unntak', case when seriebilder.medarbeider is not null and h.hendelse <> 'utvidelse' then (
        select coalesce(jsonb_agg(jsonb_build_object('dato', u -> 'dato', 'art', u -> 'art') order by u ->> 'dato'), '[]'::jsonb)
        from jsonb_array_elements(h.unntak) u
      ) end
    )) order by h.kl, h.revisjon)
    from personal.statusserier s
    join personal.statusseriehistorikk h on h.serie_id = s.id
    where s.fagmiljo_id = seriebilder.fagmiljo
      and (seriebilder.medarbeider is null or s.medarbeider_id = seriebilder.medarbeider)
      and (seriebilder.fra_kl is null or h.kl >= seriebilder.fra_kl)
      and (seriebilder.til_kl is null or h.kl < seriebilder.til_kl)
      and s.id not in (select x.id from skjult x)
  ), '[]'::jsonb)
$$;

-- --- 4. Den eldre endringsloggen ---------------------------------------------------

-- Som 20261127220000_personal_kalender.sql, lest gjennom den skjermede loggen.
create or replace function public.personal_historikk(fagmiljo uuid, fra date, til date)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  r constant text := personal.krev_tilgang(personal_historikk.fagmiljo, 'editCalendar');
  med_fritak constant boolean := personal.kan(r, 'manageExemption');
begin
  perform personal.krev_tidsrom(personal_historikk.fra, personal_historikk.til);
  return coalesce((
    select jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
      'medarbeider', x.medarbeider_id,
      'dato', x.dato,
      'kl', x.kl,
      'aktor', x.aktor,
      'aktor_navn', (select coalesce(nullif(btrim(concat_ws(' ', p.first_name, p.last_name)), ''), p.username) from public.profiles p where p.id = x.aktor),
      'foer', x.foer,
      'etter', x.etter
    )) order by x.kl desc, x.id desc)
    from personal.synlige_endringer(personal_historikk.fagmiljo, med_fritak) x
    where x.dato between personal_historikk.fra and personal_historikk.til
  ), '[]'::jsonb);
end;
$$;

comment on function public.personal_historikk(uuid, date, date) is
  'Endringsloggen for personalkalenderen i et tidsrom, for planleggerne; fritaket bare med myndighet, og avviste ferieregistreringer bare for de ferieansvarlige (docs/personal-database.md).';
