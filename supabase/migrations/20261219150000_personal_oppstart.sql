-- Oppstartsdato: første arbeidsdag for en medarbeider (#1067).
--
-- En nyansatt kan bli medlem av fagmiljøet, og dermed medarbeider i
-- kalenderen, før hen begynner. Dagene fra perioden begynte til og med dagen
-- før oppstartsdatoen er hen ikke med (`personal.aktiv_paa`): kalenderen viser
-- dem skravert («Ikke begynt»), og fordelingen, dekningen, bemanningen og
-- ferien regner ikke med hen der, uten at noen status «borte» må settes.
--
-- Vinduet er [oppstart_fra, oppstart): `oppstart_fra` er begynnelsen av
-- perioden datoen ble satt for (den siste medlemsperioden, eller `aktiv_fra`
-- for en syntetisk medarbeider). Tidligere perioder står da uendret, og en ny
-- periode etter oppstartsdatoen berøres ikke.
--
-- Bare utvidende endringer: to kolonner, en ny verdi i loggens `hva`, en ny
-- funksjon, og `aktiv_paa`, `perioder_json` og `innstillinger_json` på nytt
-- med det samme svaret som før når ingen oppstartsdato er satt. Svaret fra
-- `perioder_json` får nøkkelen `lagtTil` på delen som begynner på
-- oppstartsdatoen; forrige versjon av appen ser den ikke og viser dagene før
-- som «Ikke registrert».

alter table personal.medarbeidere
  add column oppstart date,
  add column oppstart_fra date,
  add constraint medarbeidere_oppstart check (
    (oppstart is null) = (oppstart_fra is null) and (oppstart is null or oppstart > oppstart_fra)
  );

comment on column personal.medarbeidere.oppstart is
  'Første arbeidsdag (#1067): fra og med oppstart_fra til dagen før er medarbeideren ikke med i kalenderen (personal.aktiv_paa).';
comment on column personal.medarbeidere.oppstart_fra is
  'Begynnelsen av perioden oppstartsdatoen ble satt for; vinduet uten arbeid er [oppstart_fra, oppstart).';

alter table personal.innstillingslogg drop constraint innstillingslogg_hva;
alter table personal.innstillingslogg add constraint innstillingslogg_hva
  check (hva in ('medlemskap', 'kvalifikasjoner', 'vaktandel', 'oppstart'));

-- Er medarbeideren med i kalenderen dagen? Som før, unntatt dagene før
-- oppstartsdatoen i perioden den ble satt for.
create or replace function personal.aktiv_paa(m personal.medarbeidere, dag date)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select case
    when m.syntetisk_navn is not null then dag >= m.aktiv_fra and (m.aktiv_til is null or dag <= m.aktiv_til)
    else exists (
      select 1 from personal.medarbeiderperioder p
      where p.medarbeider_id = m.id and p.fra <= dag and (p.til is null or dag <= p.til)
    )
  end
  and not (m.oppstart is not null and dag >= m.oppstart_fra and dag < m.oppstart)
$$;

-- Periodene medarbeideren er med, uten dagene før oppstartsdatoen. Delen som
-- begynner på oppstartsdatoen, har `lagtTil`: dagen den første dagen uten
-- arbeid (før den var hen ikke medlem), så appen kan vise «Ikke begynt».
create or replace function personal.perioder_json(m personal.medarbeidere)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  with perioder as (
    select p.fra, p.til from personal.medarbeiderperioder p
    where p.medarbeider_id = m.id and m.syntetisk_navn is null
    union all
    select m.aktiv_fra, m.aktiv_til where m.syntetisk_navn is not null
  ),
  deler as (
    -- Uten oppstartsdato hele perioden, ellers delen før vinduet.
    select p.fra, case when m.oppstart is null or p.til < m.oppstart_fra then p.til else m.oppstart_fra - 1 end as til, null::date as lagt_til
    from perioder p
    where m.oppstart is null or p.fra < m.oppstart_fra
    union all
    -- Delen fra oppstartsdatoen.
    select greatest(p.fra, m.oppstart), p.til, case when p.fra < m.oppstart then greatest(p.fra, m.oppstart_fra) end
    from perioder p
    where m.oppstart is not null and (p.til is null or p.til >= m.oppstart)
  )
  select coalesce(jsonb_agg(
    jsonb_build_object('fra', d.fra, 'til', d.til)
      || case when d.lagt_til is not null then jsonb_build_object('lagtTil', d.lagt_til) else '{}'::jsonb end
    order by d.fra
  ), '[]'::jsonb)
  from deler d
$$;

-- Innstillingene slik kommandoene gir dem tilbake, nå med periodene, så en
-- ny oppstartsdato vises før grunnlaget er hentet på nytt.
create or replace function personal.innstillinger_json(m personal.medarbeidere)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'id', m.id,
    'revisjon', m.revisjon,
    'ny', personal.er_ny(m),
    'perioder', personal.perioder_json(m),
    'kvalifikasjoner', coalesce((
      select jsonb_agg(jsonb_build_object('status', k.status_id, 'fra', k.fra, 'til', k.til) order by k.status_id, k.fra)
      from personal.kvalifikasjoner k where k.medarbeider_id = m.id
    ), '[]'::jsonb),
    'vaktandel', coalesce((select v.plan from personal.vaktandeler v where v.medarbeider_id = m.id), '{"ordinary": [], "temporary": []}'::jsonb)
  )
$$;

-- Setter, flytter eller fjerner (`oppstart` tom) oppstartsdatoen, med
-- `editPeople` (lokal administrator og vaktplanansvarlige). Datoen må være
-- etter at perioden begynte, og høyst to år frem i tid. Statusene og
-- kladdcellene fra i dag til dagen før datoen fjernes, som når et medlemskap
-- avsluttes; en status på en tidligere dag i vinduet stopper endringen, så
-- historikken ikke skrives om.
create function public.personal_sett_oppstart(fagmiljo uuid, medarbeider uuid, oppstart date, forventet_revisjon bigint)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  m personal.medarbeidere;
  dag date;
  start date;
  forste date;
  foer date;
  k uuid;
begin
  perform personal.krev_skrivetilgang(personal_sett_oppstart.fagmiljo, 'editPeople');
  m := personal.las_medarbeider(personal_sett_oppstart.fagmiljo, personal_sett_oppstart.medarbeider, personal_sett_oppstart.forventet_revisjon);
  dag := personal.i_dag(m.fagmiljo_id);
  if personal_sett_oppstart.oppstart is not distinct from m.oppstart then
    return personal.innstillinger_json(m);
  end if;
  foer := m.oppstart;

  if personal_sett_oppstart.oppstart is not null then
    start := case
      when m.syntetisk_navn is not null then m.aktiv_fra
      else (select max(p.fra) from personal.medarbeiderperioder p where p.medarbeider_id = m.id)
    end;
    if personal_sett_oppstart.oppstart <= start then
      raise exception 'Oppstartsdatoen må være etter % (da % ble lagt til).', to_char(start, 'DD.MM.YYYY'), personal.medarbeidernavn(m)
        using errcode = '22023';
    end if;
    if personal_sett_oppstart.oppstart > dag + 730 then
      raise exception 'Oppstartsdatoen kan være høyst to år frem i tid.' using errcode = '22023';
    end if;
    select min(o.dato) into forste from personal.oppforinger o
    where o.medarbeider_id = m.id and o.dato >= start and o.dato < least(personal_sett_oppstart.oppstart, dag);
    if forste is not null then
      raise exception '% har statuser i kalenderen fra %, så oppstartsdatoen kan ikke være senere enn det.',
        personal.medarbeidernavn(m), to_char(forste, 'DD.MM.YYYY') using errcode = '22023';
    end if;

    -- Det som er planlagt fra i dag til dagen før, fjernes. En forekomst i en
    -- gjentakelse blir et unntak i serien, så den ikke kommer tilbake.
    perform personal.las_dag(m.fagmiljo_id, d.dato)
    from (
      select distinct o.dato from personal.oppforinger o
      where o.medarbeider_id = m.id and o.dato >= greatest(start, dag) and o.dato < personal_sett_oppstart.oppstart
      order by 1
    ) d;
    delete from personal.oppforinger o
    where o.medarbeider_id = m.id and o.dato >= greatest(start, dag) and o.dato < personal_sett_oppstart.oppstart;
    for k in
      select distinct c.kladd_id from personal.kladdceller c
      where c.medarbeider_id = m.id and c.dato >= greatest(start, dag) and c.dato < personal_sett_oppstart.oppstart
    loop
      perform personal.las_kladd(m.fagmiljo_id);
      delete from personal.kladdceller c
      where c.kladd_id = k and c.medarbeider_id = m.id and c.dato >= greatest(start, dag) and c.dato < personal_sett_oppstart.oppstart;
      perform personal.etter_kladdendring(k);
    end loop;
  end if;

  update personal.medarbeidere x
  set oppstart = personal_sett_oppstart.oppstart,
    oppstart_fra = case when personal_sett_oppstart.oppstart is null then null else start end,
    revisjon = x.revisjon + 1
  where x.id = m.id
  returning * into m;
  perform personal.logg_innstilling(m, 'oppstart', jsonb_build_object('oppstart', foer), jsonb_build_object('oppstart', personal_sett_oppstart.oppstart));
  return personal.innstillinger_json(m);
end;
$$;

revoke all on function public.personal_sett_oppstart(uuid, uuid, date, bigint) from public, anon, authenticated, service_role;
grant execute on function public.personal_sett_oppstart(uuid, uuid, date, bigint) to authenticated;
