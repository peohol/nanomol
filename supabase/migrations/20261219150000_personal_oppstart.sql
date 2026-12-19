-- Oppstartsdato: første arbeidsdag for en medarbeider (#1067).
--
-- En nyansatt kan bli medlem av fagmiljøet, og dermed medarbeider i
-- kalenderen, før hen begynner. Dagene fra perioden begynte til og med dagen
-- før oppstartsdatoen er hen ikke med (`personal.aktiv_paa`): kalenderen viser
-- dem skravert («Ikke begynt»), og fordelingen, dekningen, bemanningen og
-- ferien regner ikke med hen der, uten at noen status «borte» må settes.
--
-- Datoen hører til medlemsperioden den ble satt for
-- (`personal.medarbeiderperioder.oppstart`), så vinduet uten arbeid er
-- [periodens første dag, oppstart). Slutter medarbeideren og blir medlem igjen,
-- får den nye perioden sin egen dato, og den forrige perioden står uendret. En
-- syntetisk medarbeider har ingen medlemsperioder, men én periode fra
-- `aktiv_fra`; den har datoen på `personal.medarbeidere.oppstart`.
--
-- Bare utvidende endringer: to kolonner, en ny verdi i loggens `hva`, en ny
-- funksjon, og `aktiv_paa`, `perioder_json` og `innstillinger_json` på nytt
-- med det samme svaret som før når ingen oppstartsdato er satt. Svaret fra
-- `perioder_json` får nøkkelen `lagtTil` på en periode med oppstartsdato;
-- forrige versjon av appen ser den ikke og viser dagene før som
-- «Ikke registrert».

alter table personal.medarbeiderperioder
  add column oppstart date,
  add constraint medarbeiderperioder_oppstart check (oppstart is null or oppstart > fra);

comment on column personal.medarbeiderperioder.oppstart is
  'Første arbeidsdag i perioden (#1067): fra og med fra til dagen før er medarbeideren ikke med i kalenderen (personal.aktiv_paa).';

alter table personal.medarbeidere
  add column oppstart date,
  add constraint medarbeidere_oppstart check (oppstart is null or syntetisk_navn is not null);

comment on column personal.medarbeidere.oppstart is
  'Første arbeidsdag for en syntetisk medarbeider (#1067); de virkelige har den på medlemsperioden.';

alter table personal.innstillingslogg drop constraint innstillingslogg_hva;
alter table personal.innstillingslogg add constraint innstillingslogg_hva
  check (hva in ('medlemskap', 'kvalifikasjoner', 'vaktandel', 'oppstart'));

-- Er medarbeideren med i kalenderen dagen? Som før, unntatt dagene før
-- oppstartsdatoen i perioden.
create or replace function personal.aktiv_paa(m personal.medarbeidere, dag date)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select case
    when m.syntetisk_navn is not null then dag >= greatest(m.aktiv_fra, m.oppstart) and (m.aktiv_til is null or dag <= m.aktiv_til)
    else exists (
      select 1 from personal.medarbeiderperioder p
      where p.medarbeider_id = m.id and greatest(p.fra, p.oppstart) <= dag and (p.til is null or dag <= p.til)
    )
  end
$$;

-- Periodene medarbeideren er med, fra oppstartsdatoen der den er satt. En
-- periode med oppstartsdato har `lagtTil`: dagen den begynte, så appen kan
-- vise «Ikke begynt» dagene før. En periode som sluttet før oppstartsdatoen,
-- har ingen dager med.
create or replace function personal.perioder_json(m personal.medarbeidere)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  with perioder as (
    select p.fra, p.til, p.oppstart from personal.medarbeiderperioder p
    where p.medarbeider_id = m.id and m.syntetisk_navn is null
    union all
    select m.aktiv_fra, m.aktiv_til, m.oppstart where m.syntetisk_navn is not null
  )
  select coalesce(jsonb_agg(
    jsonb_build_object('fra', greatest(p.fra, p.oppstart), 'til', p.til)
      || case when p.oppstart is not null then jsonb_build_object('lagtTil', p.fra) else '{}'::jsonb end
    order by p.fra
  ), '[]'::jsonb)
  from perioder p
  where p.til is null or p.til >= greatest(p.fra, p.oppstart)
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

-- Setter, flytter eller fjerner (`oppstart` tom) oppstartsdatoen i
-- medarbeiderens siste periode, med `editPeople` (lokal administrator og
-- vaktplanansvarlige). Datoen må være etter at perioden begynte, og høyst to
-- år frem i tid. Statusene og kladdcellene fra i dag til dagen før datoen
-- fjernes, som når et medlemskap avsluttes; en status på en tidligere dag i
-- vinduet stopper endringen, så historikken ikke skrives om. Oppsettet låses
-- eksklusivt, som når en medlemsperiode endres (`personal.synk_medarbeider`),
-- så ingen kalenderendring prøves mot den gamle datoen samtidig.
create function public.personal_sett_oppstart(fagmiljo uuid, medarbeider uuid, oppstart date, forventet_revisjon bigint)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  m personal.medarbeidere;
  periode personal.medarbeiderperioder;
  dag date;
  start date;
  forste date;
  foer date;
  k uuid;
begin
  perform personal.krev_skrivetilgang(personal_sett_oppstart.fagmiljo, 'editPeople');
  perform personal.las_oppsett(personal_sett_oppstart.fagmiljo, true);
  m := personal.las_medarbeider(personal_sett_oppstart.fagmiljo, personal_sett_oppstart.medarbeider, personal_sett_oppstart.forventet_revisjon);
  dag := personal.i_dag(m.fagmiljo_id);
  if m.syntetisk_navn is not null then
    start := m.aktiv_fra;
    foer := m.oppstart;
  else
    select * into periode from personal.medarbeiderperioder p where p.medarbeider_id = m.id order by p.fra desc limit 1;
    start := periode.fra;
    foer := periode.oppstart;
  end if;
  if personal_sett_oppstart.oppstart is not distinct from foer then
    return personal.innstillinger_json(m);
  end if;

  if personal_sett_oppstart.oppstart is not null then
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
  end if;

  -- Datoen først, så det som fjernes nedenfor, ikke legges inn igjen av
  -- avstemmingen av aktivitetsstatusene (den regner med `aktiv_paa`).
  if m.syntetisk_navn is null then
    update personal.medarbeiderperioder p set oppstart = personal_sett_oppstart.oppstart where p.id = periode.id;
  end if;
  update personal.medarbeidere x
  set oppstart = case when x.syntetisk_navn is not null then personal_sett_oppstart.oppstart end,
    revisjon = x.revisjon + 1
  where x.id = m.id
  returning * into m;

  if personal_sett_oppstart.oppstart is not null then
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
  -- Dager som blir med igjen (datoen flyttet frem eller fjernet), får
  -- statusene fra felles aktiviteter.
  if foer > coalesce(personal_sett_oppstart.oppstart, start) then
    perform personal.avstem_aktivitetsstatuser(m.fagmiljo_id,
      array(select g::date from generate_series(greatest(start, dag), foer - 1, interval '1 day') g), m.id);
  end if;
  perform personal.logg_innstilling(m, 'oppstart', jsonb_build_object('oppstart', foer), jsonb_build_object('oppstart', personal_sett_oppstart.oppstart));
  return personal.innstillinger_json(m);
end;
$$;

revoke all on function public.personal_sett_oppstart(uuid, uuid, date, bigint) from public, anon, authenticated, service_role;
grant execute on function public.personal_sett_oppstart(uuid, uuid, date, bigint) to authenticated;
