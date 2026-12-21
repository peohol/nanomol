-- Siste arbeidsdag for en medarbeider (#1237), motstykket til første
-- arbeidsdag (#1067, `20261219150000_personal_oppstart.sql`).
--
-- Dagene etter siste arbeidsdag er medarbeideren ikke med i kalenderen
-- (`personal.aktiv_paa`): ingen vakter eller statuser kan legges inn der, og
-- fordelingen, dekningen, bemanningen og ferien regner ikke med hen, uten egne
-- regler. Medlemskapet i fagmiljøet endres ikke: medarbeideren står fortsatt i
-- lista (`personal.aktiv_fremover` er som før), så datoen kan flyttes og
-- fjernes, og da er dagene med igjen.
--
-- Datoen hører til medlemsperioden den ble satt for
-- (`personal.medarbeiderperioder.slutt`; en syntetisk medarbeider har den på
-- `personal.medarbeidere.slutt`), som oppstartsdatoen, så en ny periode
-- begynner uten.
--
-- Bare utvidende endringer: to kolonner, en ny verdi i loggens `hva`, en ny
-- funksjon, og `aktiv_paa`, `perioder_json`, `oppramsing` og `personal_sett_oppstart` på nytt
-- med det samme svaret som før når ingen siste arbeidsdag er satt. Med datoen
-- gir `perioder_json` perioden til og med den, og nøkkelen `medlemTil` med
-- medlemskapets egen slutt (tom: åpent). Forrige versjon av appen ser ikke
-- nøkkelen og viser dagene etter som «Ikke aktiv».

-- validerer-eksisterende-rader: kolonnen er ny og tom i alle eldre rader, og regelen gjelder bare rader som har den.
alter table personal.medarbeiderperioder
  add column slutt date,
  add constraint medarbeiderperioder_slutt check (slutt is null or slutt >= greatest(fra, oppstart));

comment on column personal.medarbeiderperioder.slutt is
  'Siste arbeidsdag i perioden (#1237): dagene etter er medarbeideren ikke med i kalenderen (personal.aktiv_paa), selv om medlemskapet varer.';

-- validerer-eksisterende-rader: kolonnen er ny og tom i alle eldre rader, og regelen gjelder bare rader som har den.
alter table personal.medarbeidere
  add column slutt date,
  add constraint medarbeidere_slutt check (slutt is null or (syntetisk_navn is not null and slutt >= greatest(aktiv_fra, oppstart)));

comment on column personal.medarbeidere.slutt is
  'Siste arbeidsdag for en syntetisk medarbeider (#1237); de virkelige har den på medlemsperioden.';

alter table personal.innstillingslogg drop constraint innstillingslogg_hva;
-- validerer-eksisterende-rader: regelen godtar en verdi til ('slutt'); alle eldre rader har en av verdiene den gamle regelen godtok.
alter table personal.innstillingslogg add constraint innstillingslogg_hva
  check (hva in ('medlemskap', 'kvalifikasjoner', 'vaktandel', 'oppstart', 'slutt'));

-- Er medarbeideren med i kalenderen dagen? Som før, unntatt dagene etter
-- siste arbeidsdag i perioden.
create or replace function personal.aktiv_paa(m personal.medarbeidere, dag date)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select case
    when m.syntetisk_navn is not null then dag >= greatest(m.aktiv_fra, m.oppstart) and (m.aktiv_til is null or dag <= m.aktiv_til)
      and (m.slutt is null or dag <= m.slutt)
    else exists (
      select 1 from personal.medarbeiderperioder p
      where p.medarbeider_id = m.id and greatest(p.fra, p.oppstart) <= dag and (p.til is null or dag <= p.til)
        and (p.slutt is null or dag <= p.slutt)
    )
  end
$$;

-- Periodene medarbeideren er med, fra oppstartsdatoen og til og med siste
-- arbeidsdag der de er satt. En periode med oppstartsdato har `lagtTil`: dagen
-- den begynte. En periode som slutter på siste arbeidsdag før medlemskapet,
-- har `medlemTil`: medlemskapets siste dag, tom når det er åpent, så appen kan
-- vise «Sluttet» dagene etter og fortsatt regne medarbeideren med i lista.
create or replace function personal.perioder_json(m personal.medarbeidere)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  with perioder as (
    select p.fra, p.til, p.oppstart, p.slutt from personal.medarbeiderperioder p
    where p.medarbeider_id = m.id and m.syntetisk_navn is null
    union all
    select m.aktiv_fra, m.aktiv_til, m.oppstart, m.slutt where m.syntetisk_navn is not null
  ),
  effektive as (
    select p.*, s.sluttet, case when s.sluttet then p.slutt else p.til end as sist
    from perioder p
    cross join lateral (select p.slutt is not null and (p.til is null or p.slutt < p.til) as sluttet) s
  )
  select coalesce(jsonb_agg(
    jsonb_build_object('fra', greatest(p.fra, p.oppstart), 'til', p.sist)
      || case when p.oppstart is not null then jsonb_build_object('lagtTil', p.fra) else '{}'::jsonb end
      || case when p.sluttet then jsonb_build_object('medlemTil', p.til) else '{}'::jsonb end
    order by p.fra
  ), '[]'::jsonb)
  from effektive p
  where p.sist is null or p.sist >= greatest(p.fra, p.oppstart)
$$;

-- Oppramsingen som før (`20261220170000_personal_bekreftelse_ved_fjerning.sql`),
-- og gjentakelsene som avsluttes (`gjentakelser`, bare fra siste arbeidsdag):
-- de kan gå lenger enn det som alt står i kalenderen.
create or replace function personal.oppramsing(innhold jsonb)
returns text
language plpgsql
immutable
set search_path = ''
as $$
declare
  deler text[] := '{}';
  d record;
  n integer;
begin
  for d in
    select * from (values
      ('vakter', '1 publisert vakt', '%s publiserte vakter'),
      ('oppgaver', '1 publisert oppgave', '%s publiserte oppgaver'),
      ('feriedager', '1 godkjent feriedag', '%s godkjente feriedager'),
      ('kladdvakter', '1 vakt i kladden', '%s vakter i kladden')
    ) v (nokkel, en, flere)
  loop
    n := coalesce((innhold ->> d.nokkel)::integer, 0);
    if n > 0 then
      deler := array_append(deler, case when n = 1 then d.en else format(d.flere, n) end);
    end if;
  end loop;
  n := coalesce((innhold ->> 'andre')::integer, 0);
  if n > 0 then
    deler := array_append(deler, case
      when cardinality(deler) = 0 then case when n = 1 then '1 registrering' else format('%s registreringer', n) end
      when n = 1 then '1 annen registrering'
      else format('%s andre registreringer', n)
    end);
  end if;
  n := coalesce((innhold ->> 'gjentakelser')::integer, 0);
  if n > 0 then
    deler := array_append(deler, case when n = 1 then '1 gjentakelse som går videre' else format('%s gjentakelser som går videre', n) end);
  end if;
  return case cardinality(deler)
    when 0 then null
    when 1 then deler[1]
    else array_to_string(deler[1:cardinality(deler) - 1], ', ') || ' og ' || deler[cardinality(deler)]
  end;
end;
$$;

-- Setter, flytter eller fjerner (`slutt` tom) siste arbeidsdag i
-- medarbeiderens gjeldende periode, med den samme myndigheten som første
-- arbeidsdag (`editPeople`). Alt som er planlagt fra og med dagen etter (og
-- tidligst i dag), fjernes: registreringene og kladdcellene, og gjentakelsene
-- slutter på datoen. Fjerner det noe, må det være bekreftet med tallene fra
-- `personal.planlagt` og antallet gjentakelser som går forbi datoen (`bekreftet`), ellers avvises lagringen med `PT428`,
-- oppramsingen i meldingen og tallene i detaljene, som for første arbeidsdag
-- (#1157). En status på en tidligere dag etter datoen stopper endringen, så
-- historikken ikke skrives om. Dager som blir med igjen (datoen flyttet
-- senere eller fjernet), får statusene fra felles aktiviteter.
create function public.personal_sett_slutt(fagmiljo uuid, medarbeider uuid, slutt date, forventet_revisjon bigint, bekreftet jsonb default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  m personal.medarbeidere;
  periode personal.medarbeiderperioder;
  dag date;
  forste date;
  foer date;
  fra date;
  siste date;
  k uuid;
  fjernes jsonb;
  liste text;
begin
  perform personal.krev_skrivetilgang(personal_sett_slutt.fagmiljo, 'editPeople');
  perform personal.las_oppsett(personal_sett_slutt.fagmiljo, true);
  m := personal.las_medarbeider(personal_sett_slutt.fagmiljo, personal_sett_slutt.medarbeider, personal_sett_slutt.forventet_revisjon);
  dag := personal.i_dag(m.fagmiljo_id);
  if m.syntetisk_navn is not null then
    forste := greatest(m.aktiv_fra, m.oppstart);
    foer := m.slutt;
  else
    select * into periode from personal.medarbeiderperioder p where p.medarbeider_id = m.id order by p.fra desc limit 1;
    forste := greatest(periode.fra, periode.oppstart);
    foer := periode.slutt;
  end if;
  if personal_sett_slutt.slutt is not distinct from foer then
    return personal.innstillinger_json(m);
  end if;

  if personal_sett_slutt.slutt is not null then
    if personal_sett_slutt.slutt < forste then
      raise exception 'Siste arbeidsdag kan ikke være før første arbeidsdag (%).', to_char(forste, 'DD.MM.YYYY')
        using errcode = '22023';
    end if;
    select max(o.dato) into siste from personal.oppforinger o
    where o.medarbeider_id = m.id and o.dato > personal_sett_slutt.slutt and o.dato < dag;
    if siste is not null then
      raise exception '% har statuser i kalenderen til %, så siste arbeidsdag kan ikke være tidligere enn det.',
        personal.medarbeidernavn(m), to_char(siste, 'DD.MM.YYYY') using errcode = '22023';
    end if;
    fra := greatest(personal_sett_slutt.slutt + 1, dag);
    -- Det som fjernes under, må være bekreftet slik det er nå. Oppsettet er
    -- låst over, så ingenting kommer til mellom tellingen og slettingen.
    -- Gjentakelsene avsluttes under, også dagene som ennå ikke står i
    -- kalenderen (etter `materialisert_til`); de som går forbi både datoen og
    -- det som står der, telles for seg.
    fjernes := personal.planlagt(m.id, fra, null) || jsonb_build_object('gjentakelser', (
      select count(*) from personal.statusserier s
      where s.medarbeider_id = m.id and (s.siste is null or s.siste > greatest(s.materialisert_til, fra - 1))
    ));
    liste := personal.oppramsing(fjernes);
    if liste is not null and personal_sett_slutt.bekreftet is distinct from fjernes then
      raise exception 'Siste arbeidsdag % fjerner % fra kalenderen til %. Det kan ikke angres. Bekreft for å lagre datoen.',
        to_char(personal_sett_slutt.slutt, 'DD.MM.YYYY'), liste, personal.medarbeidernavn(m)
        using errcode = 'PT428', detail = jsonb_build_object('fjernes', fjernes)::text;
    end if;
  end if;

  -- Datoen først, så det som fjernes nedenfor, ikke legges inn igjen av
  -- avstemmingen av aktivitetsstatusene (den regner med `aktiv_paa`).
  if m.syntetisk_navn is null then
    update personal.medarbeiderperioder p set slutt = personal_sett_slutt.slutt where p.id = periode.id;
  end if;
  update personal.medarbeidere x
  set slutt = case when x.syntetisk_navn is not null then personal_sett_slutt.slutt end,
    revisjon = x.revisjon + 1
  where x.id = m.id
  returning * into m;

  if personal_sett_slutt.slutt is not null then
    -- Gjentakelsene slutter på datoen (tidligst i går, siden ingen dag i
    -- vinduet før i dag har statuser), så de ikke prøver å skrive dager
    -- medarbeideren ikke er med. Det som står fra `fra`, fjernes uten unntak i
    -- seriene, som når medlemskapet avsluttes.
    perform personal.avslutt_statusserier(m.id, fra - 1);
    perform personal.las_dag(m.fagmiljo_id, d.dato)
    from (select distinct o.dato from personal.oppforinger o where o.medarbeider_id = m.id and o.dato >= fra order by 1) d;
    perform set_config('personal.serieoperasjon', 'ja', true);
    delete from personal.oppforinger o where o.medarbeider_id = m.id and o.dato >= fra;
    perform set_config('personal.serieoperasjon', '', true);
    for k in
      select distinct c.kladd_id from personal.kladdceller c where c.medarbeider_id = m.id and c.dato >= fra
    loop
      perform personal.las_kladd(m.fagmiljo_id);
      delete from personal.kladdceller c where c.kladd_id = k and c.medarbeider_id = m.id and c.dato >= fra;
      perform personal.etter_kladdendring(k);
    end loop;
  end if;
  -- Dager som blir med igjen, får statusene fra felles aktiviteter
  -- (avstemmingen tar bare dagene fra i dag til horisonten).
  if foer < coalesce(personal_sett_slutt.slutt, 'infinity'::date) then
    perform personal.avstem_aktivitetsstatuser(m.fagmiljo_id,
      array(select g::date from generate_series(greatest(foer + 1, dag),
        least(coalesce(personal_sett_slutt.slutt, 'infinity'::date), personal.seriehorisont(m.fagmiljo_id)), interval '1 day') g), m.id);
  end if;
  perform personal.logg_innstilling(m, 'slutt', jsonb_build_object('slutt', foer), jsonb_build_object('slutt', personal_sett_slutt.slutt));
  return personal.innstillinger_json(m);
end;
$$;

revoke all on function public.personal_sett_slutt(uuid, uuid, date, bigint, jsonb) from public, anon, authenticated, service_role;
grant execute on function public.personal_sett_slutt(uuid, uuid, date, bigint, jsonb) to authenticated;

comment on function public.personal_sett_slutt(uuid, uuid, date, bigint, jsonb) is
  'Setter, flytter eller fjerner siste arbeidsdag (#1237); det som fjernes etter datoen, må bekreftes (PT428).';

-- Første arbeidsdag som før (`20261220170000_personal_bekreftelse_ved_fjerning.sql`),
-- men ikke etter siste arbeidsdag.
create or replace function public.personal_sett_oppstart(fagmiljo uuid, medarbeider uuid, oppstart date, forventet_revisjon bigint, bekreftet jsonb default null)
returns jsonb
language plpgsql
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
  sist date;
  k uuid;
  fjernes jsonb;
  liste text;
begin
  perform personal.krev_skrivetilgang(personal_sett_oppstart.fagmiljo, 'editPeople');
  perform personal.las_oppsett(personal_sett_oppstart.fagmiljo, true);
  m := personal.las_medarbeider(personal_sett_oppstart.fagmiljo, personal_sett_oppstart.medarbeider, personal_sett_oppstart.forventet_revisjon);
  dag := personal.i_dag(m.fagmiljo_id);
  if m.syntetisk_navn is not null then
    start := m.aktiv_fra;
    foer := m.oppstart;
    sist := m.slutt;
  else
    select * into periode from personal.medarbeiderperioder p where p.medarbeider_id = m.id order by p.fra desc limit 1;
    start := periode.fra;
    foer := periode.oppstart;
    sist := periode.slutt;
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
    if personal_sett_oppstart.oppstart > sist then
      raise exception 'Første arbeidsdag kan ikke være etter siste arbeidsdag (%).', to_char(sist, 'DD.MM.YYYY')
        using errcode = '22023';
    end if;
    select min(o.dato) into forste from personal.oppforinger o
    where o.medarbeider_id = m.id and o.dato >= start and o.dato < least(personal_sett_oppstart.oppstart, dag);
    if forste is not null then
      raise exception '% har statuser i kalenderen fra %, så oppstartsdatoen kan ikke være senere enn det.',
        personal.medarbeidernavn(m), to_char(forste, 'DD.MM.YYYY') using errcode = '22023';
    end if;
    -- Det som fjernes under, må være bekreftet slik det er nå. Oppsettet er
    -- låst over, så ingenting kommer til mellom tellingen og slettingen.
    fjernes := personal.planlagt(m.id, greatest(start, dag), personal_sett_oppstart.oppstart - 1);
    liste := personal.oppramsing(fjernes);
    if liste is not null and personal_sett_oppstart.bekreftet is distinct from fjernes then
      raise exception 'Første arbeidsdag % fjerner % fra kalenderen til %. Det kan ikke angres. Bekreft for å lagre datoen.',
        to_char(personal_sett_oppstart.oppstart, 'DD.MM.YYYY'), liste, personal.medarbeidernavn(m)
        using errcode = 'PT428', detail = jsonb_build_object('fjernes', fjernes)::text;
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
