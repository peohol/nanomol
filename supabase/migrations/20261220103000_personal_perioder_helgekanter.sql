-- Helgedager blir ikke stående når en periode over helgen forkortes (#1109, A2S-04; del av #1072).
--
-- Før: normaliseringen (`personal.normaliser_perioder_kjerne`) tok kjedens
-- første og siste registrering som periodens kanter, også når de var fridager
-- som bare var skrevet for å binde arbeidsdagene sammen (#951). Ferie
-- torsdag–fredag + mandag–tirsdag ble én periode med lørdag og søndag; ble
-- mandag og tirsdag fjernet igjen, sto lørdag og søndag igjen med Ferie, og
-- det samme inntil en dag som ble tatt ut midt i perioden.
--
-- Nå: en fridag i en serieperiode går ut når den nærmeste arbeidsdagen før
-- eller etter er tatt ut av perioden (et unntak i serien) og ikke har
-- statusen. Den slettes uten unntak, så den kommer tilbake hvis arbeidsdagen
-- får statusen igjen, og fylles ikke inn så lenge arbeidsdagen mangler.
-- En uttrykkelig periode over fridager (`personal.uttrykkelige_perioder`,
-- #951) står, og en periode brukeren selv lar begynne eller slutte på en
-- fridag, røres ikke (dagen utenfor perioden er ikke et unntak). Bare der
-- `periodsBridgeDaysOff` er på. Domenet kutter perioden på den siste
-- arbeidsdagen når resten fjernes (`tolkSerie` i `periodeplan.ts`).
--
-- Eksisterende registreringer røres ikke av migrasjonen; regelen virker fra
-- neste endring i perioden. Tilbakeføring: en ny migrasjon som setter
-- `personal.normaliser_perioder_kjerne` tilbake til
-- `20261217230000_personal_flere_statuser_perioder.sql`.

-- Har fridagen `dato` mistet arbeidsdagen den var bundet til? Den nærmeste
-- arbeidsdagen før eller etter er et unntak i en av seriene og har ikke
-- statusen. Aldri for en arbeidsdag eller en dag i en uttrykkelig periode.
-- I plpgsql, fordi den kalles per rad (supabase/AGENTS.md).
create function personal.fridag_uten_feste(fagmiljo uuid, medarbeider uuid, status text, bro boolean, serier uuid[], dato date)
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  steg integer;
  x date;
begin
  if not coalesce(fridag_uten_feste.bro, false)
     or not personal.er_brodag(fridag_uten_feste.fagmiljo, fridag_uten_feste.bro, fridag_uten_feste.dato) then
    return false;
  end if;
  if exists (
    select 1 from personal.uttrykkelige_perioder u
    where u.medarbeider_id = fridag_uten_feste.medarbeider and u.status_id = fridag_uten_feste.status
      and fridag_uten_feste.dato between u.fra and u.til
  ) then
    return false;
  end if;
  foreach steg in array array[-1, 1] loop
    x := fridag_uten_feste.dato + steg;
    -- Som `personal.kjeden_bindes`: høyst 31 fridager på rad.
    while abs(x - fridag_uten_feste.dato) < 31 and personal.er_brodag(fridag_uten_feste.fagmiljo, fridag_uten_feste.bro, x) loop
      x := x + steg;
    end loop;
    if exists (select 1 from personal.statusserieunntak u where u.serie_id = any (fridag_uten_feste.serier) and u.dato = x)
       and not exists (
         select 1 from personal.oppforinger o
         where o.medarbeider_id = fridag_uten_feste.medarbeider and o.dato = x and o.status_id = fridag_uten_feste.status
       ) then
      return true;
    end if;
  end loop;
  return false;
end;
$$;

revoke all on function personal.fridag_uten_feste(uuid, uuid, text, boolean, uuid[], date) from public, anon, authenticated, service_role;

-- Som i `20261217230000_personal_flere_statuser_perioder.sql`, med tilleggene merket #1109.
create or replace function personal.normaliser_perioder_kjerne(fagmiljo uuid, medarbeider uuid, fra date, til date, statuser text[] default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  daglig constant jsonb := '{"frekvens": "dag", "intervall": 1, "slutt": {"type": "aldri"}}';
  vindu_fra constant date := coalesce(normaliser_perioder_kjerne.fra, '-infinity'::date) - 1;
  vindu_til constant date := coalesce(normaliser_perioder_kjerne.til, 'infinity'::date) + 1;
  forrige_operasjon constant text := coalesce(current_setting('personal.serieoperasjon', true), '');
  ingenting constant jsonb := '{"antall": 0, "datoer": []}';
  regler jsonb;
  bro boolean;
  m personal.medarbeidere;
  horisont date;
  st text;
  k record;
  s personal.statusserier;
  z personal.statusserier;
  z_slutt date;
  hale boolean;
  apen boolean;
  zf date;
  periodestart date;
  slutt date;
  beholdt uuid;
  inn uuid[];
  skrevet_til date;
  deler personal.statusseriedeler[];
  hode personal.statusseriedeler;
  sist personal.statusseriedeler;
  bruer date[];
  knyttes date[];
  x date;
  sid uuid;
  antall integer := 0;
  datoer date[] := '{}';
  -- Fridagene som har mistet arbeidsdagen de var bundet til (#1109).
  losrevne date[];
begin
  if vindu_fra > vindu_til
     or coalesce(intern.funksjonstilstand('personal-gjentakelser', normaliser_perioder_kjerne.fagmiljo), 'av') not in ('på', 'utprøving') then
    return ingenting;
  end if;
  select * into m from personal.medarbeidere y
  where y.id = normaliser_perioder_kjerne.medarbeider and y.fagmiljo_id = normaliser_perioder_kjerne.fagmiljo;
  regler := (personal.gjeldende_oppsett(normaliser_perioder_kjerne.fagmiljo)).regler;
  if m.id is null or regler is null then
    return ingenting;
  end if;
  bro := coalesce((regler -> 'periodsBridgeDaysOff') = 'true'::jsonb, false);
  horisont := personal.seriehorisont(m.fagmiljo_id);
  perform set_config('personal.serieoperasjon', 'ja', true);

  -- Statusene som berører tidsrommet: registreringene, seriedelene og unntakene der.
  for st in
    select distinct y.status_id from (
      select o.status_id from personal.oppforinger o
      where o.medarbeider_id = m.id and o.dato between vindu_fra and vindu_til
      union all
      select d.status_id from personal.statusserier y2 join personal.statusseriedeler d on d.serie_id = y2.id
      where y2.medarbeider_id = m.id and d.fra <= vindu_til and coalesce(personal.delens_slutt(d.til, d.regel), 'infinity') >= vindu_fra
      union all
      select d.status_id from personal.statusserieunntak u
      join personal.statusserier y2 on y2.id = u.serie_id
      join personal.statusseriedeler d on d.serie_id = u.serie_id
      where y2.medarbeider_id = m.id and u.dato between vindu_fra and vindu_til
    ) y
    where (normaliser_perioder_kjerne.statuser is null or y.status_id = any (normaliser_perioder_kjerne.statuser))
      and personal.kan_gjentas(regler, y.status_id)
      -- En status som kan stå flere ganger samme dag (Møte), er aldri en periode: hver registrering står for seg (#1028).
      and not personal.kan_kombineres(regler, y.status_id, y.status_id)
    order by 1
  loop
    -- #1109: en fridag i en serieperiode som bare bandt arbeidsdagene sammen, går ut når den nærmeste arbeidsdagen
    -- er tatt ut av perioden (`personal.fridag_uten_feste`). Uten unntak i serien, så den kommer tilbake med
    -- arbeidsdagen (`bruer` under).
    if bro then
      losrevne := array(
        select o.dato from personal.oppforinger o
        where o.medarbeider_id = m.id and o.status_id = st and not o.laast and o.aktivitet_rot is null
          and o.serie is not null and o.dato between vindu_fra - 14 and vindu_til + 14
          and exists (select 1 from personal.statusserieunntak u
                      where u.serie_id = o.serie and u.dato between o.dato - 31 and o.dato + 31)
          and personal.periodeform(o.serie, regler) = st
          and personal.fridag_uten_feste(m.fagmiljo_id, m.id, st, bro, array[o.serie], o.dato)
        order by o.dato);
      if cardinality(losrevne) > 0 then
        perform personal.las_dag(m.fagmiljo_id, y.d) from (select distinct d from unnest(losrevne) d order by 1) y;
        delete from personal.oppforinger o
        where o.medarbeider_id = m.id and o.status_id = st and o.dato = any (losrevne)
          and not o.laast and o.aktivitet_rot is null and o.serie is not null;
        antall := antall + cardinality(losrevne);
        datoer := datoer || losrevne;
      end if;
    end if;

    for k in
      with ps as (
        select y.id from personal.statusserier y where y.medarbeider_id = m.id and personal.periodeform(y.id, regler) = st
      ),
      mem as (
        select o.id, o.dato, o.serie from personal.oppforinger o
        where o.medarbeider_id = m.id and o.status_id = st and not o.laast and o.aktivitet_rot is null
          and (o.serie is null or o.serie in (select ps.id from ps))
      ),
      n as (
        select mem.*, lag(mem.dato) over w as fd, lag(mem.serie) over w as fs
        from mem window w as (order by mem.dato)
      ),
      g as (
        select n.*, sum(case when n.fd is not null
            and personal.kjeden_bindes(m.fagmiljo_id, m.id, st, bro, n.fd, n.fs, n.dato, n.serie) then 0 else 1 end)
          over (order by n.dato) as kjede
        from n
      ),
      ks as (
        select g.kjede, g.serie, min(g.dato) as forst from g where g.serie is not null group by g.kjede, g.serie
      ),
      urort as (
        select ks.serie from ks group by ks.serie having count(*) > 1
        union
        select o.serie from personal.oppforinger o join ps on ps.id = o.serie
        where not exists (select 1 from mem where mem.id = o.id)
      )
      select g.kjede,
        array_agg(g.id order by g.dato) as ider,
        array_agg(g.dato order by g.dato) as datoer,
        coalesce((select array_agg(ks.serie order by ks.forst) from ks where ks.kjede = g.kjede), '{}') as serier,
        coalesce(bool_or(g.serie in (select urort.serie from urort)), false) as urort
      from g
      group by g.kjede
      order by g.kjede
    loop
      continue when k.urort;
      -- Halen: serien i kjeden som fortsetter lengst forbi den siste registreringen og det som er skrevet (eller på
      -- ubestemt tid), også når den siste registreringen er en enkeltdag uten serie. Som `halen` i perioder.ts.
      select y.id, h.slutt into sid, z_slutt
      from personal.statusserier y
      cross join lateral (
        select personal.delens_slutt(d.til, d.regel) as slutt from personal.statusseriedeler d
        where d.serie_id = y.id order by d.fra desc limit 1) h
      where y.id = any (k.serier)
        and (h.slutt is null or (h.slutt > y.materialisert_til and h.slutt > k.datoer[cardinality(k.datoer)]))
      order by coalesce(h.slutt, 'infinity') desc, y.id
      limit 1;
      z := null;
      select * into z from personal.statusserier y where y.id = sid;
      hale := z.id is not null;
      slutt := case when hale then z_slutt else k.datoer[cardinality(k.datoer)] end;
      -- En serie på ubestemt tid står som den er og kan bare forlenges bakover (kontrakten §1.5): den beholdes,
      -- med delene og unntakene fra sin første del.
      apen := hale and z_slutt is null;
      zf := case when apen then (select min(d.fra) from personal.statusseriedeler d where d.serie_id = z.id) end;
      periodestart := least(k.datoer[1], zf);
      continue when not (
        (k.datoer[1] <= vindu_til and coalesce(slutt, 'infinity') >= vindu_fra)
        or exists (select 1 from personal.statusseriedeler d where d.serie_id = any (k.serier)
                   and d.fra <= vindu_til and coalesce(personal.delens_slutt(d.til, d.regel), 'infinity') >= vindu_fra)
        or exists (select 1 from personal.statusserieunntak u where u.serie_id = any (k.serier) and u.dato between vindu_fra and vindu_til));
      -- Seriene og datoene, uten å vente på en annen transaksjon.
      continue when (select count(*) from (
          select 1 from personal.statusserier y where y.id = any (k.serier) for no key update skip locked) l) < cardinality(k.serier);
      continue when (select count(*) from personal.dager d
                     where d.fagmiljo_id = m.fagmiljo_id and d.dato between k.datoer[1] and k.datoer[cardinality(k.datoer)])
        > (select count(*) from (
             select 1 from personal.dager d
             where d.fagmiljo_id = m.fagmiljo_id and d.dato between k.datoer[1] and k.datoer[cardinality(k.datoer)]
             for update skip locked) l);

      -- Én dag er en vanlig registrering: serieperioden den var igjen av, tømmes.
      if not hale and cardinality(k.datoer) = 1 then
        if cardinality(k.serier) > 0 then
          perform personal.las_dag(m.fagmiljo_id, k.datoer[1]);
          foreach sid in array k.serier loop
            perform personal.tom_serie(sid);
          end loop;
          update personal.oppforinger o set serie = null where o.id = k.ider[1];
          antall := antall + cardinality(k.serier) + 1;
          datoer := datoer || k.datoer[1];
        end if;
        continue;
      end if;

      if apen then
        beholdt := z.id;
      else
        select y.id into beholdt from personal.statusserier y
        where y.id = any (k.serier)
        order by (select min(d.fra) from personal.statusseriedeler d where d.serie_id = y.id), y.id
        limit 1;
      end if;
      inn := array(
        select y.id from personal.statusserier y
        where y.id = any (k.serier) and y.id <> beholdt
        order by (select min(d.fra) from personal.statusseriedeler d where d.serie_id = y.id), y.id);

      -- Delene: innholdet hver dag, sammenhengende likt innhold som én del.
      deler := array(
        with dager as (
          select g.x::date as dato from generate_series(k.datoer[1], least(k.datoer[cardinality(k.datoer)], zf - 1), interval '1 day') g (x)
        ),
        innhold as (
          select dg.dato, c.fra_min, c.til_min, c.merknad
          from dager dg
          cross join lateral (
            select y.fra_min, y.til_min, y.merknad from (
              select 1 as p, o.fra_min, o.til_min, o.merknad
              from personal.oppforinger o where o.id = any (k.ider) and o.dato = dg.dato
              union all
              (select 2, d.fra_min, d.til_min, d.merknad
               from unnest(k.serier) with ordinality u (id, nr)
               join personal.statusseriedeler d on d.serie_id = u.id
               where d.fra <= dg.dato and coalesce(personal.delens_slutt(d.til, d.regel), 'infinity') >= dg.dato
               order by u.nr, d.fra
               limit 1)
              union all
              select 3, a.fra_min, a.til_min, a.merknad
              from (select o.fra_min, o.til_min, o.merknad from personal.oppforinger o
                    where o.id = any (k.ider) and o.dato < dg.dato order by o.dato desc limit 1) a,
                   (select o.fra_min, o.til_min, o.merknad from personal.oppforinger o
                    where o.id = any (k.ider) and o.dato > dg.dato order by o.dato limit 1) b
              where (a.fra_min, a.til_min, a.merknad) is not distinct from (b.fra_min, b.til_min, b.merknad)
              union all
              select 4, null, null, null
            ) y
            order by y.p
            limit 1
          ) c
        ),
        lop as (
          select i.*, i.dato - (row_number() over (partition by i.fra_min, i.til_min, i.merknad order by i.dato))::integer as nr
          from innhold i
        )
        select row(null, min(l.dato), max(l.dato), min(l.dato), st, l.fra_min, l.til_min, l.merknad, daglig)::personal.statusseriedeler
        from lop l
        group by l.nr, l.fra_min, l.til_min, l.merknad
        order by min(l.dato));

      -- Serien på ubestemt tid: delene står, den første forlenget bakover der innholdet er det samme.
      if apen then
        for hode in select d.* from personal.statusseriedeler d where d.serie_id = z.id order by d.fra loop
          sist := deler[cardinality(deler)];
          if hode.fra = zf and hode.regel ->> 'frekvens' = 'dag' and sist.til = hode.fra - 1
             and (sist.fra_min, sist.til_min, sist.merknad) is not distinct from (hode.fra_min, hode.til_min, hode.merknad) then
            sist.til := personal.delens_slutt(hode.til, hode.regel);
            deler[cardinality(deler)] := sist;
          else
            deler := deler || hode;
          end if;
        end loop;
      end if;

      -- Halen: delene etter den siste registreringen står (en ukentlig del beholder takten).
      if hale and not apen then
        for hode in
          select d.serie_id, greatest(d.fra, k.datoer[cardinality(k.datoer)] + 1),
            personal.delens_slutt(d.til, d.regel),
            case when d.regel ->> 'frekvens' = 'dag' then greatest(d.fra, k.datoer[cardinality(k.datoer)] + 1) else d.anker end,
            d.status_id, d.fra_min, d.til_min, d.merknad,
            case when d.regel ->> 'frekvens' = 'dag' then daglig else d.regel end
          from personal.statusseriedeler d
          where d.serie_id = z.id and coalesce(personal.delens_slutt(d.til, d.regel), 'infinity') > k.datoer[cardinality(k.datoer)]
          order by d.fra
        loop
          sist := deler[cardinality(deler)];
          if hode.regel = daglig and sist.regel = daglig and sist.til = hode.fra - 1
             and (sist.fra_min, sist.til_min, sist.merknad) is not distinct from (hode.fra_min, hode.til_min, hode.merknad) then
            sist.til := hode.til;
            deler[cardinality(deler)] := sist;
          else
            deler := deler || hode;
          end if;
        end loop;
      end if;

      -- Tomme dager i perioden uten unntak (brodagene, og en dag en serie mangler), til dit seriene er skrevet,
      -- der medarbeideren er med.
      skrevet_til := case when cardinality(k.serier) > 0
        then (select min(y.materialisert_til) from personal.statusserier y where y.id = any (k.serier))
        else k.datoer[cardinality(k.datoer)] end;
      bruer := array(
        select g.x::date from generate_series(k.datoer[1], k.datoer[cardinality(k.datoer)], interval '1 day') g (x)
        where not g.x::date = any (k.datoer) and g.x::date <= skrevet_til and g.x::date < coalesce(zf, 'infinity')
          and not exists (select 1 from personal.oppforinger o where o.medarbeider_id = m.id and o.dato = g.x::date)
          and not exists (select 1 from personal.statusserieunntak u where u.serie_id = any (k.serier) and u.dato = g.x::date)
          and personal.aktiv_paa(m, g.x::date)
          -- #1109: ikke en fridag uten arbeidsdagen den var bundet til.
          and not personal.fridag_uten_feste(m.fagmiljo_id, m.id, st, bro, k.serier, g.x::date)
        order by 1);
      knyttes := array(
        select o.dato from personal.oppforinger o where o.id = any (k.ider) and o.serie is distinct from beholdt order by o.dato);

      -- Står normalformen alt, endres ingenting (heller ingen ny revisjon).
      continue when beholdt is not null and cardinality(inn) = 0 and cardinality(bruer) = 0 and cardinality(knyttes) = 0
        and array(select personal.periodedelnokkel(d) from personal.statusseriedeler d where d.serie_id = beholdt order by d.fra)
          = array(select personal.periodedelnokkel(d) from unnest(deler) d order by d.fra)
        and not exists (select 1 from personal.statusserieunntak u where u.serie_id = beholdt
                        and (u.dato < periodestart or u.dato > coalesce(slutt, 'infinity') or u.dato = any (k.datoer)));

      if beholdt is null then
        insert into personal.statusserier (fagmiljo_id, medarbeider_id, materialisert_til)
        values (m.fagmiljo_id, m.id, horisont)
        returning statusserier.id into beholdt;
        knyttes := k.datoer;
      end if;
      perform personal.las_dag(m.fagmiljo_id, y.d) from (select distinct d from unnest(knyttes || bruer) d order by 1) y;
      delete from personal.statusseriedeler d where d.serie_id = beholdt;
      insert into personal.statusseriedeler (serie_id, fra, til, anker, status_id, fra_min, til_min, merknad, regel)
      select beholdt, d.fra, d.til, d.anker, d.status_id, d.fra_min, d.til_min, d.merknad, d.regel from unnest(deler) d;
      delete from personal.statusserieunntak u
      where u.serie_id = beholdt and (u.dato < periodestart or u.dato > coalesce(slutt, 'infinity') or u.dato = any (k.datoer));
      insert into personal.statusserieunntak (serie_id, dato, art, grunn, oppforing, kl)
      select distinct on (u.dato) beholdt, u.dato, u.art, u.grunn, u.oppforing, u.kl
      from unnest(inn) with ordinality i (id, nr)
      join personal.statusserieunntak u on u.serie_id = i.id
      where u.dato >= periodestart and u.dato <= coalesce(slutt, 'infinity') and not u.dato = any (k.datoer)
      order by u.dato, i.nr
      on conflict (serie_id, dato) do nothing;
      foreach sid in array inn loop
        perform personal.tom_serie(sid);
      end loop;
      update personal.oppforinger o set serie = beholdt where o.id = any (k.ider) and o.serie is distinct from beholdt;
      update personal.statusserier y
      set siste = personal.seriens_siste(y.id),
        materialisert_til = case when cardinality(k.serier) > 0 then skrevet_til else y.materialisert_til end,
        endret_kl = now()
      where y.id = beholdt
      returning * into s;
      foreach x in array bruer loop
        perform personal.skriv_statusserie(s, x, x, '{}', true, null, null, '{}');
        perform set_config('personal.serieoperasjon', 'ja', true);
      end loop;
      perform personal.ny_serierevisjon(beholdt, 'endring');
      antall := antall + 1 + cardinality(inn) + cardinality(knyttes) + cardinality(bruer);
      datoer := datoer || knyttes || bruer;
    end loop;

    -- En serieperiode uten registreringer igjen, skrevet helt ut (alle dagene er unntak), tømmes.
    for sid in
      select y.id from personal.statusserier y
      where y.medarbeider_id = m.id and personal.periodeform(y.id, regler) = st
        and not exists (select 1 from personal.oppforinger o where o.serie = y.id)
        and exists (select 1 from personal.statusseriedeler d where d.serie_id = y.id
                    and d.fra <= vindu_til and coalesce(personal.delens_slutt(d.til, d.regel), 'infinity') >= vindu_fra)
        and (select personal.delens_slutt(d.til, d.regel) from personal.statusseriedeler d
             where d.serie_id = y.id order by d.fra desc limit 1) <= y.materialisert_til
      for no key update skip locked
    loop
      perform personal.tom_serie(sid);
      antall := antall + 1;
    end loop;
  end loop;

  perform set_config('personal.serieoperasjon', forrige_operasjon, true);
  return jsonb_build_object('antall', antall,
    'datoer', coalesce((select jsonb_agg(distinct d order by d) from unnest(datoer) d), '[]'::jsonb));
end;
$$;
