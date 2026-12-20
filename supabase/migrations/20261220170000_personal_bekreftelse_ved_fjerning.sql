-- Det som fjernes fra kalenderen når en første arbeidsdag settes senere eller
-- et medlemskap avsluttes, sies før det skjer (#1157, vedtak 9 og 10 i #1115,
-- revisjonens A2V-02 og A2V-07).
--
-- 1. `personal.planlagt` teller det en medarbeider har i kalenderen i et
--    tidsrom, og `personal.oppramsing` sier det i en setning («1 publisert
--    vakt, 3 godkjente feriedager og 2 andre registreringer»). Begge brukes
--    av de to stedene under, så tallene og ordene er de samme.
-- 2. `public.personal_sett_oppstart` får parameteren `bekreftet`: fjerner den
--    nye datoen noe, avvises lagringen med `PT428`, oppramsingen i meldingen
--    og tallene i detaljene, til de samme tallene sendes tilbake. Uten noe å
--    fjerne lagres datoen som før. Statuser fra felles aktiviteter telles
--    ikke: de følger aktiviteten og kommer tilbake når dagene blir med igjen.
--    Den forrige utgaven av appen sender ingen bekreftelse og får meldingen
--    som en feil, så ingenting fjernes uten at det er sagt.
-- 3. `public.personal_fjernes_ved_avslutning` er oppslaget medlemsadministrasjonen
--    (Nanomol Dev) viser før et medlemskap avsluttes: det samme som over for
--    alle dagene etter i dag, og antallet vakter medarbeideren kan ta.
-- 4. Et medlemskap som avsluttes og åpnes igjen samme dag, har mistet
--    kvalifikasjonene fra og med i morgen, uten at noe sa det: i dag så de ut
--    til å gjelde, og et nytt valg av de samme vaktene endret ingenting.
--    `personal.synk_medarbeider` lar dem nå slutte dagen før og nullstiller
--    valget av vakter, og `personal.er_ny` regner ikke med kvalifikasjoner som
--    er avsluttet, så medarbeideren står som «ny» uten vakter til de er valgt
--    på nytt (da gjelder de fra i dag).
--
-- Ingen data endres av migrasjonen.

-- Det medarbeideren har i kalenderen fra og med `fra` til og med `til` (uten
-- `til`: alt fremover): publiserte vakter og lettere oppgaver (statusene med
-- bemanningsbehov), godkjente feriedager, andre registreringer og vaktene i
-- kladden. Statuser fra felles aktiviteter er ikke med.
create function personal.planlagt(medarbeider uuid, fra date, til date)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  m personal.medarbeidere;
  svar jsonb;
begin
  select * into m from personal.medarbeidere x where x.id = planlagt.medarbeider;
  select jsonb_build_object(
    'vakter', count(*) filter (where x.slag = 'vakt'),
    'oppgaver', count(*) filter (where x.slag = 'oppgave'),
    'feriedager', count(*) filter (where x.slag = 'ferie'),
    'andre', count(*) filter (where x.slag = 'annet')
  )
  into svar
  from (
    select case
      when o.status_id = r.regler -> 'vacation' ->> 'vacationStatus' and exists (
        select 1 from personal.feriegodkjenninger g where g.medarbeider_id = o.medarbeider_id and g.dato = o.dato
      ) then 'ferie'
      else coalesce(b.slag, 'annet')
    end as slag
    from personal.oppforinger o
    cross join lateral (select personal.regler_for(m.fagmiljo_id, o.dato) as regler) r
    left join lateral (
      select case when k ->> 'kind' = 'task' then 'oppgave' else 'vakt' end as slag
      from jsonb_array_elements(r.regler -> 'staffing') k
      where k ->> 'statusId' = o.status_id
      limit 1
    ) b on true
    where o.medarbeider_id = m.id and o.aktivitet_rot is null
      and o.dato >= planlagt.fra and (planlagt.til is null or o.dato <= planlagt.til)
  ) x;
  return svar || jsonb_build_object('kladdvakter', (
    select count(*) from personal.kladdceller c
    where c.medarbeider_id = m.id and c.status_id is not null
      and c.dato >= planlagt.fra and (planlagt.til is null or c.dato <= planlagt.til)
  ));
end;
$$;

revoke all on function personal.planlagt(uuid, date, date) from public, anon, authenticated, service_role;

-- Tallene fra `personal.planlagt` i en setning, eller null når alle er null.
create function personal.oppramsing(innhold jsonb)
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
  return case cardinality(deler)
    when 0 then null
    when 1 then deler[1]
    else array_to_string(deler[1:cardinality(deler) - 1], ', ') || ' og ' || deler[cardinality(deler)]
  end;
end;
$$;

revoke all on function personal.oppramsing(jsonb) from public, anon, authenticated, service_role;

-- Setter, flytter eller fjerner (`oppstart` tom) oppstartsdatoen, som før
-- (`20261219150000_personal_oppstart.sql`), men det som fjernes fra i dag til
-- dagen før datoen, må være bekreftet: `bekreftet` er tallene fra
-- `personal.planlagt` slik de ble vist. Mangler de, eller er kalenderen endret
-- siden, avvises lagringen med `PT428`, oppramsingen i meldingen og tallene i
-- detaljene (`{"fjernes": {...}}`), som ved udekkede plasser i publiseringen.
drop function public.personal_sett_oppstart(uuid, uuid, date, bigint);

create function public.personal_sett_oppstart(fagmiljo uuid, medarbeider uuid, oppstart date, forventet_revisjon bigint, bekreftet jsonb default null)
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

revoke all on function public.personal_sett_oppstart(uuid, uuid, date, bigint, jsonb) from public, anon, authenticated, service_role;
grant execute on function public.personal_sett_oppstart(uuid, uuid, date, bigint, jsonb) to authenticated;

-- Det som fjernes i personalkalenderen når medlemskapet til `bruker` i
-- `fagmiljo` avsluttes (`personal.avslutt_medarbeider`): alt etter i dag, og
-- vaktene medarbeideren kan ta. For medlemsadministrasjonen, som viser det før
-- avslutningen. Bare den lokale administratoren i kalenderen, og bare for et
-- medlemskap hen kan avslutte; uten kalenderen i fagmiljøet finnes funksjonen
-- ikke (P0002), som resten av Personal.
--   {"fjernes": {vakter, oppgaver, feriedager, andre, kladdvakter}, "kvalifikasjoner": n, "tekst": "…"}
-- `tekst` er setningene som kan vises, og null når ingenting fjernes (også
-- når brukeren ikke er en medarbeider som er med; da er `fjernes` null).
create function public.personal_fjernes_ved_avslutning(fagmiljo uuid, bruker uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  aktor uuid := (select auth.uid());
  m personal.medarbeidere;
  dag date;
  fjernes jsonb;
  liste text;
  kan integer;
begin
  perform personal.krev_tilgang(personal_fjernes_ved_avslutning.fagmiljo, 'managePlanners');
  perform intern.krev_medlemskapsmyndighet(aktor, personal_fjernes_ved_avslutning.bruker, personal_fjernes_ved_avslutning.fagmiljo, 'avslutt');
  select * into m from personal.medarbeidere x
  where x.fagmiljo_id = personal_fjernes_ved_avslutning.fagmiljo and x.bruker_id = personal_fjernes_ved_avslutning.bruker;
  if not found or not personal.folger_medlemmer(personal_fjernes_ved_avslutning.fagmiljo)
    or not exists (select 1 from personal.medarbeiderperioder p where p.medarbeider_id = m.id and p.til is null)
  then
    return jsonb_build_object('fjernes', null, 'kvalifikasjoner', 0, 'tekst', null);
  end if;
  dag := personal.i_dag(m.fagmiljo_id);
  fjernes := personal.planlagt(m.id, dag + 1, null);
  liste := personal.oppramsing(fjernes);
  select count(distinct k.status_id) into kan from personal.kvalifikasjoner k
  where k.medarbeider_id = m.id and (k.til is null or k.til > dag);
  return jsonb_build_object(
    'fjernes', fjernes,
    'kvalifikasjoner', kan,
    'tekst', case when liste is not null or kan > 0 then concat_ws(' ',
      case when liste is not null then format('I personalkalenderen fjernes %s for %s.', liste, personal.medarbeidernavn(m)) end,
      case when kan > 0 then format('Vaktene %s kan ta, må velges på nytt hvis medlemskapet opprettes igjen.', personal.medarbeidernavn(m)) end,
      'Det kan ikke angres.'
    ) end
  );
end;
$$;

revoke all on function public.personal_fjernes_ved_avslutning(uuid, uuid) from public, anon, authenticated, service_role;
grant execute on function public.personal_fjernes_ved_avslutning(uuid, uuid) to authenticated;

comment on function public.personal_fjernes_ved_avslutning(uuid, uuid) is
  'Det som fjernes i personalkalenderen når medlemskapet avsluttes, for den lokale administratoren som kan avslutte det (docs/personal-database.md, «Innstillingene»).';

-- Ny i kalenderen: vaktene er ikke valgt i den gjeldende perioden, som før.
-- I en periode som er åpen, teller bare kvalifikasjonene som gjelder i dag
-- eller senere: de som er avsluttet uten et valg, ble det da medlemskapet ble
-- avsluttet, og perioden er åpnet igjen samme dag (`personal.synk_medarbeider`).
-- I en avsluttet periode er svaret som før.
create or replace function personal.er_ny(m personal.medarbeidere)
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  start date;
  slutt date;
  dag date := personal.i_dag(m.fagmiljo_id);
begin
  select p.fra, p.til into start, slutt from personal.medarbeiderperioder p where p.medarbeider_id = m.id order by p.fra desc limit 1;
  if not found then
    start := m.aktiv_fra;
    slutt := m.aktiv_til;
  end if;
  return (m.vakter_valgt is null or m.vakter_valgt < start)
    and not exists (
      select 1 from personal.kvalifikasjoner k
      where k.medarbeider_id = m.id and k.fra >= start
        and (slutt is not null or k.til is null or k.til >= dag)
    );
end;
$$;

-- Følger medlemskapet, som før (`20261203090000_personal_kontosletting.sql`).
-- Åpnes perioden igjen samme dag som den ble avsluttet, er kvalifikasjonene
-- avsluttet til og med i dag (`personal.avslutt_medarbeider`) og kommer ikke
-- tilbake. De slutter da dagen før, og valget av vakter nullstilles, så
-- medarbeideren står som «ny» uten vakter til de er valgt på nytt.
create or replace function personal.synk_medarbeider(fagmiljo uuid, bruker uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  dag date;
  aktiv boolean;
  m personal.medarbeidere;
  siste personal.medarbeiderperioder;
begin
  if not personal.folger_medlemmer(synk_medarbeider.fagmiljo) then
    return;
  end if;
  perform personal.las_oppsett(synk_medarbeider.fagmiljo, true);
  dag := personal.i_dag(synk_medarbeider.fagmiljo);
  perform personal.tilknytt(synk_medarbeider.fagmiljo);
  aktiv := intern.er_eget_medlem_i(synk_medarbeider.fagmiljo, synk_medarbeider.bruker);
  select * into m from personal.medarbeidere x
  where x.fagmiljo_id = synk_medarbeider.fagmiljo and x.bruker_id = synk_medarbeider.bruker
  for update;
  if not found then
    if not aktiv then
      return;
    end if;
    insert into personal.medarbeidere (fagmiljo_id, bruker_id, aktiv_fra)
    values (synk_medarbeider.fagmiljo, synk_medarbeider.bruker, dag)
    returning * into m;
  end if;

  if not aktiv then
    perform personal.avslutt_medarbeider(m.id);
    return;
  end if;
  select * into siste from personal.medarbeiderperioder p where p.medarbeider_id = m.id order by p.fra desc limit 1;
  if siste.id is not null and siste.til is null then
    return;
  end if;
  if siste.id is not null and siste.til >= dag then
    -- Avsluttet i dag og aktiv igjen samme dag: samme periode.
    update personal.medarbeiderperioder p set til = null where p.id = siste.id;
    if exists (select 1 from personal.kvalifikasjoner k where k.medarbeider_id = m.id and k.til = dag) then
      delete from personal.kvalifikasjoner k where k.medarbeider_id = m.id and k.til = dag and k.fra = dag;
      update personal.kvalifikasjoner k set til = dag - 1 where k.medarbeider_id = m.id and k.til = dag;
      update personal.medarbeidere x set vakter_valgt = null, revisjon = x.revisjon + 1 where x.id = m.id;
    end if;
  else
    insert into personal.medarbeiderperioder (medarbeider_id, fra) values (m.id, dag);
  end if;
  update personal.medarbeidere x set aktiv_til = null where x.id = m.id;
  perform personal.logg_innstilling(m, 'medlemskap', jsonb_build_object('aktiv', false), jsonb_build_object('aktiv', true, 'fra', dag));
end;
$$;
