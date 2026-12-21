-- Personal: vaktvarslene sier hvilken vakt og dag (#691, docs/personal.md
-- §8.9 og §8.12 B7, docs/personal-database.md «Påminnelser og
-- endringsvarsel»).
--
-- Peder avklarte innholdet som behandlingsansvarlig 9.12.2026 og godkjente
-- ordlyden 21.12.2026. Kollegers navn, hvem som endret, fravær, fritak og
-- merknader vises aldri.
--
-- 1. Påminnelsen: tittelen er som før («Vakt 1 i morgen»); teksten har datoen
--    når tittelen sier «i dag» eller «i morgen» («Tirsdag 22. desember. Trykk
--    for å se dagen.»), ellers «Trykk for å se dagen.».
-- 2. Endringsvarselet sier hva som er endret siden forrige varsel: «Du har fått
--    Vakt 1 tirsdag 29. desember.», «Vakt 1 tirsdag 29. desember er tatt bort
--    fra deg.», «Vakt 1 tirsdag 29. desember er endret.» (ny tid), eller ved
--    flere: «3 av vaktene eller oppgavene dine er endret.». Gjelder én dag, åpner
--    varselet dagen; ellers «Min plan». Grunnlaget er oppgavene i hver endret
--    celle før den første endringen siden forrige varsel. Køen samler hva
--    transaksjonen gjør med dem (`varselko.oppgaver_endring`), og varselet som
--    venter, har grunnlaget i `data`,
--    så en serie endringer innen to minutter gir ett varsel om summen. Blir
--    summen ingen endring (endret og endret tilbake), sendes ingenting:
--    kontrollen rett før utsending regner endringene på nytt og stopper et
--    varsel som ikke lenger stemmer.
-- 3. OUS Klinisk farmakologi og Sandkasse får `personal.varselinnhold`.
--    Fagmiljøer uten rad har de nøytrale tekstene som før.
--
-- Tilbakeføring: slett radene i `personal.varselinnhold` (en migrasjon); da
-- er alle tekstene nøytrale igjen.

-- --- Datoen i tekst -------------------------------------------------------------------

-- «tirsdag 22. desember». Kalles per rad, så i plpgsql (supabase/AGENTS.md):
-- en SQL-funksjon med `set search_path` planlegges på nytt for hvert kall på
-- Postgres 17.
create function personal.datofrase(dato date)
returns text
language plpgsql
immutable
set search_path = ''
as $$
begin
  return (array['mandag', 'tirsdag', 'onsdag', 'torsdag', 'fredag', 'lørdag', 'søndag'])[extract(isodow from dato)::integer]
    || ' ' || extract(day from dato)::integer || '. '
    || (array['januar', 'februar', 'mars', 'april', 'mai', 'juni', 'juli', 'august', 'september', 'oktober', 'november', 'desember'])[extract(month from dato)::integer];
end;
$$;

revoke all on function personal.datofrase(date) from public, anon, authenticated, service_role;

-- Også per rad: nå i plpgsql, av samme grunn.
create or replace function personal.dagfrase(dato date, dager integer)
returns text
language plpgsql
immutable
set search_path = ''
as $$
begin
  return case dager
    when 0 then 'i dag'
    when 1 then 'i morgen'
    else personal.datofrase(dato)
  end;
end;
$$;

-- --- 1. Påminnelsen ------------------------------------------------------------------

create or replace function personal.paaminnelsesvarsler(fagmiljo uuid, bruker uuid, dato date default null)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'bruker', paaminnelsesvarsler.bruker,
    'fagmiljo', paaminnelsesvarsler.fagmiljo,
    -- Med statusen: to uthevede statuser samme dag gir hver sin påminnelse (#1114, A1-08).
    'nokkel', personal.paaminnelsesprefiks(paaminnelsesvarsler.fagmiljo, paaminnelsesvarsler.bruker, o.dato) || p.dager_foer || ':' || to_char(p.kl, 'HH24MI') || ':' || o.status_id,
    'tittel', case when vis.oppgave
      then (personal.statusdef(r.regler, o.status_id) ->> 'name') || ' ' || personal.dagfrase(o.dato, p.dager_foer)
      else 'Påminnelse fra kalenderen' end,
    -- Datoen står i teksten når tittelen sier «i dag» eller «i morgen» (#691).
    'tekst', case
      when not vis.oppgave then 'Du har en vakt eller oppgave i kalenderen. Trykk for å se den.'
      when p.dager_foer <= 1 then initcap(left(personal.datofrase(o.dato), 1)) || substr(personal.datofrase(o.dato), 2) || '. Trykk for å se dagen.'
      else 'Trykk for å se dagen.' end,
    'sti', personal.dagsti(paaminnelsesvarsler.fagmiljo, o.dato),
    'kl', ((o.dato - p.dager_foer) + p.kl) at time zone g.tidssone,
    'data', jsonb_build_object('medarbeider', o.medarbeider_id, 'dato', o.dato, 'status', o.status_id, 'dager', p.dager_foer, 'kl', to_char(p.kl, 'HH24:MI'))
  ) order by o.dato, p.dager_foer desc, p.kl), '[]'::jsonb)
  from personal.gjeldende_oppsett(paaminnelsesvarsler.fagmiljo) g
  cross join (select personal.viser_oppgave(paaminnelsesvarsler.fagmiljo) as oppgave) vis
  cross join (select personal.meg(paaminnelsesvarsler.fagmiljo, paaminnelsesvarsler.bruker) as id) meg
  join personal.oppforinger o
    on o.fagmiljo_id = paaminnelsesvarsler.fagmiljo and o.medarbeider_id = meg.id
  cross join lateral (select (personal.oppsett_for(o.fagmiljo_id, o.dato)).regler) r
  join personal.paaminnelser p
    on p.fagmiljo_id = o.fagmiljo_id and p.bruker_id = paaminnelsesvarsler.bruker and p.status_id = o.status_id
  where g.versjon is not null
    and o.dato >= personal.i_dag(paaminnelsesvarsler.fagmiljo)
    and (paaminnelsesvarsler.dato is null or o.dato = paaminnelsesvarsler.dato)
    and personal.er_oppgave(r.regler, o.status_id)
$$;

-- --- 2. Endringsvarselet: grunnlaget i køen -------------------------------------------

-- Hva transaksjonen har gjort med oppgavene i cellen, som
-- [status, fra_min, til_min, fortegn]: +1 for en rad som er fjernet eller
-- endret (den gamle), -1 for en som er lagt inn eller endret (den nye).
-- Oppgavene før er da det som står ved slutten, pluss summen. Det gjelder
-- uansett rekkefølgen utløserne går i, også når én setning både fjerner og
-- legger inn. Tom utenfor en transaksjon, som køen.
alter table personal.varselko add column oppgaver_endring jsonb not null default '[]'::jsonb;

create function personal.koe_celler(celler jsonb, rader jsonb)
returns void
language sql
security definer
set search_path = ''
as $$
  insert into personal.varselko as k (fagmiljo_id, medarbeider_id, dato, oppgave_endret, aktor, oppgaver_endring)
  select c.fagmiljo_id, c.medarbeider_id, c.dato,
         coalesce((select bool_or(personal.er_oppgave(r.regler, s)) from unnest(c.statuser) s where s is not null), false),
         (select auth.uid()),
         coalesce((
           select jsonb_agg(jsonb_build_array(x.status_id, x.fra_min, x.til_min, x.fortegn))
           from jsonb_to_recordset(koe_celler.rader) x (fagmiljo_id uuid, medarbeider_id uuid, dato date, status_id text, fra_min smallint, til_min smallint, fortegn integer)
           where x.medarbeider_id = c.medarbeider_id and x.dato = c.dato and x.fagmiljo_id = c.fagmiljo_id
             and personal.er_oppgave(r.regler, x.status_id)
         ), '[]'::jsonb)
  from (
    select c.fagmiljo_id, c.medarbeider_id, c.dato, array_agg(c.foer) || array_agg(c.etter) as statuser
    from jsonb_to_recordset(koe_celler.celler) c (fagmiljo_id uuid, medarbeider_id uuid, dato date, foer text, etter text)
    group by c.fagmiljo_id, c.medarbeider_id, c.dato
  ) c
  cross join lateral (select (personal.oppsett_for(c.fagmiljo_id, c.dato)).regler) r
  on conflict (transaksjon, fagmiljo_id, medarbeider_id, dato) do update
    set oppgave_endret = k.oppgave_endret or excluded.oppgave_endret,
        aktor = case when k.aktor is not distinct from excluded.aktor then k.aktor end,
        oppgaver_endring = k.oppgaver_endring || excluded.oppgaver_endring
$$;

revoke all on function personal.koe_celler(jsonb, jsonb) from public, anon, authenticated, service_role;

create or replace function personal.varsler_oppforinger()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  celler jsonb;
  rader jsonb;
begin
  if tg_op = 'INSERT' then
    select jsonb_agg(jsonb_build_object('fagmiljo_id', n.fagmiljo_id, 'medarbeider_id', n.medarbeider_id, 'dato', n.dato, 'etter', n.status_id)),
           jsonb_agg(to_jsonb(n) || '{"fortegn": -1}'::jsonb)
    into celler, rader from nye n;
  elsif tg_op = 'DELETE' then
    select jsonb_agg(jsonb_build_object('fagmiljo_id', g.fagmiljo_id, 'medarbeider_id', g.medarbeider_id, 'dato', g.dato, 'foer', g.status_id)),
           jsonb_agg(to_jsonb(g) || '{"fortegn": 1}'::jsonb)
    into celler, rader from gamle g;
  else
    -- Flyttes en registrering til en annen celle, er begge cellene endret.
    select jsonb_agg(c.celle) into celler
    from nye n
    join gamle g on g.id = n.id
    cross join lateral (
      select jsonb_build_object('fagmiljo_id', n.fagmiljo_id, 'medarbeider_id', n.medarbeider_id, 'dato', n.dato, 'etter', n.status_id,
                                'foer', case when (g.medarbeider_id, g.dato) = (n.medarbeider_id, n.dato) then g.status_id end)
      union all
      select jsonb_build_object('fagmiljo_id', g.fagmiljo_id, 'medarbeider_id', g.medarbeider_id, 'dato', g.dato, 'foer', g.status_id)
      where (g.medarbeider_id, g.dato) <> (n.medarbeider_id, n.dato)
    ) c (celle)
    where (n.medarbeider_id, n.dato, n.status_id, n.fra_min, n.til_min) is distinct from (g.medarbeider_id, g.dato, g.status_id, g.fra_min, g.til_min);
    -- En ny status får en ny ID (`personal.skriv_kalender_rader`): den gamle
    -- raden er da borte og den nye ny, som ved sletting og innlegging. Før
    -- #691 ga det ingenting i køen, så påminnelsene ble ikke planlagt på nytt.
    select coalesce(celler, '[]'::jsonb) || coalesce(jsonb_agg(c.celle), '[]'::jsonb) into celler
    from (
      select jsonb_build_object('fagmiljo_id', n.fagmiljo_id, 'medarbeider_id', n.medarbeider_id, 'dato', n.dato, 'etter', n.status_id)
      from nye n where not exists (select 1 from gamle g where g.id = n.id)
      union all
      select jsonb_build_object('fagmiljo_id', g.fagmiljo_id, 'medarbeider_id', g.medarbeider_id, 'dato', g.dato, 'foer', g.status_id)
      from gamle g where not exists (select 1 from nye n where n.id = g.id)
    ) c (celle);
    if jsonb_array_length(celler) = 0 then
      celler := null;
    end if;
    if celler is not null then
      select jsonb_agg(x.r) into rader from (
        select to_jsonb(n) || '{"fortegn": -1}'::jsonb from nye n
        union all
        select to_jsonb(g) || '{"fortegn": 1}'::jsonb from gamle g
      ) x (r);
    end if;
  end if;
  if celler is not null then
    perform personal.koe_celler(celler, coalesce(rader, '[]'::jsonb));
  end if;
  return null;
end;
$$;

drop function personal.koe_celler(jsonb);

-- Oppgavene i cellen før transaksjonen, som [status, fra_min, til_min],
-- sortert: det som står nå, pluss det køen har samlet (`oppgaver_endring`).
create function personal.oppgaver_foer(fagmiljo uuid, medarbeider uuid, dato date, endring jsonb)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  regler constant jsonb := (personal.oppsett_for(fagmiljo, dato)).regler;
  svar jsonb;
begin
  select coalesce(jsonb_agg(jsonb_build_array(s.status_id, s.fra_min, s.til_min) order by s.status_id, s.fra_min, s.til_min), '[]'::jsonb)
  into svar
  from (
    select x.status_id, x.fra_min, x.til_min, sum(x.fortegn) as antall
    from (
      select o.status_id, o.fra_min, o.til_min, 1 as fortegn
      from personal.oppforinger o
      where o.medarbeider_id = oppgaver_foer.medarbeider and o.dato = oppgaver_foer.dato and o.fagmiljo_id = oppgaver_foer.fagmiljo
        and personal.er_oppgave(regler, o.status_id)
      union all
      select e ->> 0, (e ->> 1)::smallint, (e ->> 2)::smallint, (e ->> 3)::integer
      from jsonb_array_elements(coalesce(endring, '[]'::jsonb)) e
    ) x
    group by x.status_id, x.fra_min, x.til_min
  ) s
  -- En status som står flere ganger samme dag, telles hver gang.
  cross join generate_series(1, greatest(s.antall, 0)::integer);
  return svar;
end;
$$;

revoke all on function personal.oppgaver_foer(uuid, uuid, date, jsonb) from public, anon, authenticated, service_role;

-- --- 2. Endringsvarselet: hva som er endret --------------------------------------------

-- Endringene i medarbeiderens oppgaver fra grunnlaget (dato → oppgavene før,
-- som i køen) til nå, for dagene fra i dag: per dag og status
-- {dato, status, endring: fatt | tatt | endret, antall}. Flere av en status
-- enn før er «fått», færre «tatt bort», like mange med andre tider «endret».
-- Sortert etter dag og statusens plass i katalogen, så to utregninger av det
-- samme er like.
create function personal.oppgaveendringer(fagmiljo uuid, medarbeider uuid, grunnlag jsonb)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  with dager as (
    select d.key::date as dato, d.value as foer, (personal.oppsett_for(oppgaveendringer.fagmiljo, d.key::date)).regler
    from jsonb_each(coalesce(oppgaveendringer.grunnlag, '{}'::jsonb)) d
    where d.key::date >= personal.i_dag(oppgaveendringer.fagmiljo)
  ),
  rader as (
    select x.dato, e ->> 0 as status, (e ->> 1)::smallint as fra, (e ->> 2)::smallint as til, 1 as foer, 0 as naa
    from dager x cross join jsonb_array_elements(x.foer) e
    union all
    select x.dato, o.status_id, o.fra_min, o.til_min, 0, 1
    from dager x
    join personal.oppforinger o
      on o.medarbeider_id = oppgaveendringer.medarbeider and o.fagmiljo_id = oppgaveendringer.fagmiljo and o.dato = x.dato
    where personal.er_oppgave(x.regler, o.status_id)
  ),
  per_tid as (
    select r.dato, r.status, sum(r.foer) as f, sum(r.naa) as n
    from rader r group by r.dato, r.status, r.fra, r.til
  ),
  per_status as (
    select t.dato, t.status, sum(t.f) as f, sum(t.n) as n, sum(greatest(t.f - t.n, 0)) as ulike
    from per_tid t group by t.dato, t.status
  )
  select coalesce(jsonb_agg(jsonb_build_object(
    'dato', s.dato,
    'status', s.status,
    'endring', case when s.n > s.f then 'fatt' when s.f > s.n then 'tatt' else 'endret' end,
    'antall', case when s.n <> s.f then abs(s.n - s.f) else s.ulike end
  ) order by s.dato, personal.katalogplass(x.regler, s.status), s.status), '[]'::jsonb)
  from per_status s
  join dager x on x.dato = s.dato
  where s.n <> s.f or s.ulike > 0
$$;

revoke all on function personal.oppgaveendringer(uuid, uuid, jsonb) from public, anon, authenticated, service_role;

-- Varselet til `bruker` om endringene i grunnlaget (dato → oppgavene før),
-- eller null når summen er ingen endring. Varselet som venter (ikke sendt),
-- har grunnlaget fra før; det eldste for hver dag gjelder. `data` har
-- grunnlaget og en kontrollsum av endringene (`sjekk`), som kontrollen rett
-- før utsending regner ut på nytt. `data` kan ha høyst 2000 byte
-- (`enhetsvarsler_data`): blir grunnlaget større (en lang plan publisert på
-- én gang), er teksten nøytral til varselet er sendt (`stor`). Uten
-- avklaringen for fagmiljøet (B7) er teksten nøytral, som før.
create function personal.endringsvarsel(fagmiljo uuid, bruker uuid, medarbeider uuid, grunnlag jsonb)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  venter jsonb;
  alt jsonb;
  endringer jsonb;
  data jsonb;
  antall integer;
  forste jsonb;
  dag date;
  navn text;
  tekst text;
  sti text := personal.mine_vakter_sti(fagmiljo);
  noytral constant text := 'Vaktene eller oppgavene dine i kalenderen er endret. Trykk for å se dem.';
begin
  if personal.viser_oppgave(fagmiljo) then
    select v.data into venter from intern.enhetsvarsler v
    where v.formal = 'kalenderendring' and v.bruker_id = endringsvarsel.bruker and v.nokkel = 'e:' || endringsvarsel.fagmiljo
      and v.ferdig_kl is null;
    if coalesce((venter ->> 'stor')::boolean, false) then
      data := jsonb_build_object('medarbeider', medarbeider, 'stor', true);
    else
      alt := coalesce(grunnlag, '{}'::jsonb) || coalesce(case when jsonb_typeof(venter -> 'foer') = 'object' then venter -> 'foer' end, '{}'::jsonb);
      endringer := personal.oppgaveendringer(fagmiljo, medarbeider, alt);
      select coalesce(sum((e ->> 'antall')::integer), 0) into antall from jsonb_array_elements(endringer) e;
      if antall = 0 then
        return null;
      end if;
      data := jsonb_build_object('medarbeider', medarbeider, 'foer', alt, 'sjekk', md5(endringer::text));
      if octet_length(data::text) > 1900 then
        data := jsonb_build_object('medarbeider', medarbeider, 'stor', true);
      else
        forste := endringer -> 0;
        dag := (forste ->> 'dato')::date;
        if not exists (select 1 from jsonb_array_elements(endringer) e where (e ->> 'dato')::date <> dag) then
          sti := personal.dagsti(fagmiljo, dag);
        end if;
        if antall = 1 then
          navn := personal.statusdef((personal.oppsett_for(fagmiljo, dag)).regler, forste ->> 'status') ->> 'name';
          tekst := case forste ->> 'endring'
            when 'fatt' then 'Du har fått ' || navn || ' ' || personal.datofrase(dag) || '.'
            when 'tatt' then navn || ' ' || personal.datofrase(dag) || ' er tatt bort fra deg.'
            else navn || ' ' || personal.datofrase(dag) || ' er endret.' end;
        else
          tekst := antall || ' av vaktene eller oppgavene dine er endret.';
        end if;
      end if;
    end if;
  end if;

  return jsonb_build_object(
    'bruker', bruker,
    'fagmiljo', fagmiljo,
    'nokkel', 'e:' || fagmiljo,
    'tittel', 'Planen din er endret',
    'tekst', coalesce(tekst, noytral),
    'sti', sti,
    'kl', now() + personal.endringsvarsel_venting(),
    'data', coalesce(data, jsonb_build_object('medarbeider', medarbeider))
  );
end;
$$;

revoke all on function personal.endringsvarsel(uuid, uuid, uuid, jsonb) from public, anon, authenticated, service_role;

-- Ved slutten av transaksjonen: som før, men endringsvarselet får oppgavene
-- før i hver celle en annen endret, og planlegges bare når det er noe å si.
-- Låsen per mottaker og fagmiljø gjør at to transaksjoner ikke slår sammen
-- grunnlaget fra varselet som venter, samtidig.
create or replace function personal.varsler_ved_slutt()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  celler jsonb;
  r record;
  varsel jsonb;
begin
  with tatt as (
    delete from personal.varselko k where k.transaksjon = pg_current_xact_id()
    returning k.fagmiljo_id, k.medarbeider_id, k.dato, k.oppgave_endret, k.aktor, k.oppgaver_endring
  )
  select jsonb_agg(to_jsonb(t)) into celler
  from tatt t
  where t.dato >= personal.i_dag(t.fagmiljo_id);
  if celler is null then
    return null;
  end if;

  for r in
    select k.fagmiljo_id, b.b, k.dato
    from jsonb_to_recordset(celler) k (fagmiljo_id uuid, medarbeider_id uuid, dato date, oppgave_endret boolean, aktor uuid)
    cross join lateral personal.varselmottakere(k.fagmiljo_id, k.medarbeider_id) b (b)
    group by k.fagmiljo_id, b.b, k.dato
    order by k.fagmiljo_id, b.b, k.dato
  loop
    perform personal.las_paaminnelser(r.fagmiljo_id, r.b, false);
    if exists (select 1 from personal.paaminnelser p where p.fagmiljo_id = r.fagmiljo_id and p.bruker_id = r.b) then
      perform personal.planlegg_paaminnelser(r.fagmiljo_id, r.b, r.dato);
    end if;
  end loop;

  for r in
    select k.fagmiljo_id, b.b, min(k.medarbeider_id::text)::uuid as medarbeider,
           jsonb_object_agg(k.dato::text, personal.oppgaver_foer(k.fagmiljo_id, k.medarbeider_id, k.dato, k.oppgaver_endring)) as grunnlag
    from jsonb_to_recordset(celler) k (fagmiljo_id uuid, medarbeider_id uuid, dato date, oppgave_endret boolean, aktor uuid, oppgaver_endring jsonb)
    cross join lateral personal.varselmottakere(k.fagmiljo_id, k.medarbeider_id) b (b)
    where k.oppgave_endret and k.aktor is distinct from b.b and intern.enhetsvarselvalg_pa('kalenderendring', b.b)
      -- En vaktforespørsel som er gjennomført, har sine egne varsler (#1242), så ingen får to.
      and current_setting('personal.opphav', true) is distinct from 'vaktforesporsel'
    group by k.fagmiljo_id, b.b
    order by k.fagmiljo_id, b.b
  loop
    perform pg_advisory_xact_lock(hashtextextended('personal.endringsvarsel:' || r.fagmiljo_id || ':' || r.b, 0));
    varsel := personal.endringsvarsel(r.fagmiljo_id, r.b, r.medarbeider, r.grunnlag);
    if varsel is not null then
      perform intern.planlegg_enhetsvarsler('kalenderendring', jsonb_build_array(varsel));
    end if;
  end loop;
  return null;
end;
$$;

drop function personal.endringsvarsel(uuid, uuid, uuid);

-- --- Kontrollen rett før utsending --------------------------------------------------------

-- Som før, og et endringsvarsel som sier hva som er endret, sendes bare når
-- endringene regnet på nytt fortsatt er de samme (kontrollsummen), og
-- fagmiljøet fortsatt viser oppgave og dag.
create or replace function personal.varselkontroll(bruker uuid, nokkel text, data jsonb, fagmiljo uuid)
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  medarbeider uuid := (data ->> 'medarbeider')::uuid;
  dag date;
begin
  if fagmiljo is null or medarbeider is null
     or not personal.kan(personal.rolle(fagmiljo, bruker), 'view')
     or personal.meg(fagmiljo, bruker) is distinct from medarbeider then
    return false;
  end if;
  if nokkel like 'e:%' then
    return nokkel = 'e:' || fagmiljo
      and (not data ? 'sjekk'
           or (personal.viser_oppgave(fagmiljo)
               and data ->> 'sjekk' = md5(personal.oppgaveendringer(fagmiljo, medarbeider, data -> 'foer')::text)));
  end if;
  if nokkel not like 'p:%' then
    return false;
  end if;
  dag := (data ->> 'dato')::date;
  return dag >= personal.i_dag(fagmiljo)
    and personal.er_oppgave((personal.oppsett_for(fagmiljo, dag)).regler, data ->> 'status')
    and exists (
      select 1 from personal.oppforinger o
      where o.medarbeider_id = medarbeider and o.dato = dag and o.fagmiljo_id = fagmiljo and o.status_id = data ->> 'status'
    )
    and exists (
      select 1 from personal.paaminnelser p
      where p.fagmiljo_id = fagmiljo and p.bruker_id = bruker and p.status_id = data ->> 'status'
        and p.dager_foer = (data ->> 'dager')::smallint and p.kl = (data ->> 'kl')::time
    );
end;
$$;

-- Et endringsvarsel om én dag åpner dagen.
update intern.enhetsvarselformal
set sti_monster = '^#/kalender/(mine/|dag/[0-9]{4}-[0-9]{2}-[0-9]{2}/)[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
where formal = 'kalenderendring';

-- --- 3. Fagmiljøene ---------------------------------------------------------------------

-- Planlegger påminnelsene i fagmiljøet på nytt (utløseren på tabellen), så de
-- som venter, får den nye teksten.
insert into personal.varselinnhold as v (fagmiljo_id, oppgave_og_dag, grunnlag)
select f.id, true, 'Peder (behandlingsansvarlig) avklarte innholdet 9.12.2026 og godkjente ordlyden 21.12.2026 (#691).'
from public.fagmiljoer f
where f.status = 'aktiv'
  and ((f.nokkel = 'ous-klinisk-farmakologi' and not f.testmiljo) or (f.nokkel = 'sandkasse' and f.testmiljo and not f.standard))
on conflict (fagmiljo_id) do update set oppgave_og_dag = excluded.oppgave_og_dag, grunnlag = excluded.grunnlag, endret_kl = now()
where v.oppgave_og_dag is distinct from excluded.oppgave_og_dag;
