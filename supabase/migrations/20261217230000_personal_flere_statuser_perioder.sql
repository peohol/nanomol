-- Flere statuser per medarbeider per dag, etappe D (#1028, docs/personal-database.md
-- «Perioder, gjentakelser og aktiviteter med flere statuser samme dag»): en periode og en
-- gjentakelse gjelder sin egen status og lar statusene den kan kombineres med, stå; en status fra
-- en aktivitet står ved siden av dem, og flere aktiviteter samme dag gir hver sin; en status som kan stå
-- flere ganger samme dag, er ett forløp bare i sin egen serie; abonnementet viser hver registrering for
-- seg, og statusen fra en aktivitet ikke i tillegg til aktiviteten.
--
-- Uten kombinasjoner i katalogen er alt som før: enhver annen registrering er en som ikke kan stå
-- sammen med statusen.

-- --- Gjentakelsene: forekomsten kommer ved siden av det den kan kombineres med -------------------

CREATE OR REPLACE FUNCTION personal.skriv_statusserie(s personal.statusserier, fra date, til date, utelat date[], utvidelse boolean, kilde jsonb, meg uuid, egne uuid[])
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  m personal.medarbeidere;
  t record;
  har boolean;
  o personal.oppforinger;
  i_dag date;
  grunn text;
  brudd text[];
  kildedato constant date := personal.som_dato(kilde ->> 'dato');
  -- Angre av opprettelsen: forekomsten på kildens dato gis tilbake som den
  -- vanlige registreringen den var, i stedet for å fjernes.
  frigi constant boolean := coalesce((kilde ->> 'frigi')::boolean, false);
  kilderad uuid := s.kilde;
  konflikter jsonb := '[]';
  nye integer := 0;
  periode boolean;
  regler jsonb;
  ny_merknad text;
  ny_fra smallint;
  ny_til smallint;
  ulik_tid boolean;
  ulik_merknad boolean;
  -- Valgene fra periodeendringen (`personal_endre_perioder`) for ulike klokkeslett og merknader samme dag.
  valg constant jsonb := coalesce(nullif(current_setting('personal.periodevalg', true), ''), '{}')::jsonb;
  -- En annen status samme dag som forekomsten ikke kan stå sammen med (#1028).
  annen text;
begin
  if fra > til then
    return 0;
  end if;
  select * into m from personal.medarbeidere x where x.id = s.medarbeider_id;
  i_dag := personal.i_dag(s.fagmiljo_id);
  perform 1 from personal.vaktplaner v where v.fagmiljo_id = s.fagmiljo_id for share;
  perform set_config('personal.serieoperasjon', 'ja', true);
  -- En serie laget fra en registrering begynner på den (#752): en regel som
  -- hopper over datoen (hver ukedag fra en lørdag), ville latt den stå utenfor
  -- serien, også når hele serien slettes.
  if kilde ? 'revisjon' and not frigi and kilderad is null
     and not exists (select 1 from personal.serie_maal(s.id, kildedato, kildedato)) then
    raise exception 'Gjentakelsen må ta med datoen den lages fra.' using errcode = '22023';
  end if;

  -- En serieperiode tar inn en registrering med den samme statusen (#860 A).
  regler := (personal.gjeldende_oppsett(s.fagmiljo_id)).regler;
  periode := personal.periodeform(s.id, regler) is not null;

  -- 1. Forekomstene serien har.
  for o in
    select * from personal.oppforinger o2
    where o2.serie = s.id and o2.dato between fra and til
    order by o2.dato
  loop
    select * into t from personal.serie_maal(s.id, o.dato, o.dato) x;
    har := found;
    continue when har
      and (t.status_id, t.fra_min, t.til_min, t.merknad) is not distinct from (o.status_id, o.fra_min, o.til_min, o.merknad);
    grunn := personal.serie_kan_ikke_endre(m, o, har and t.status_id = o.status_id, t.fra_min, t.til_min, t.merknad, meg, i_dag);
    if o.laast or (frigi and o.dato = kildedato) or grunn is not null then
      update personal.oppforinger x set serie = null where x.id = o.id;
      -- Serien husker raden den ga tilbake, så gjør om tar den igjen.
      if frigi and o.dato = kildedato then
        kilderad := o.id;
        update personal.statusserier x set kilde = o.id where x.id = s.id;
      end if;
      if har then
        insert into personal.statusserieunntak (serie_id, dato, art, grunn, oppforing) values (s.id, o.dato, 'endret', left(grunn, 500), o.id)
        on conflict (serie_id, dato) do update set art = 'endret', grunn = excluded.grunn, oppforing = excluded.oppforing, kl = now();
        nye := nye + 1;
      end if;
    elsif har and t.status_id = o.status_id then
      update personal.oppforinger x set fra_min = t.fra_min, til_min = t.til_min, merknad = t.merknad where x.id = o.id;
    else
      delete from personal.oppforinger x where x.id = o.id;
    end if;
  end loop;

  -- 2. De nye datoene. En avledet status fra en aktivitet regnes som en tom
  -- celle: den nye forekomsten overstyrer den.
  for t in select * from personal.serie_maal(s.id, fra, til) x order by x.dato loop
    continue when utvidelse and not personal.aktiv_paa(m, t.dato);
    continue when exists (select 1 from personal.oppforinger x where x.medarbeider_id = m.id and x.dato = t.dato and x.serie = s.id);
    -- Registreringen dagen har med den samme statusen (en lik registrering serien kan ta inn), ellers en som
    -- ikke kan stå sammen med statusen; de andre står ved siden av forekomsten (#1028).
    o := null;
    select * into o from personal.oppforinger x
    where x.medarbeider_id = m.id and x.dato = t.dato and x.aktivitet_rot is null
      and (x.status_id = t.status_id or not personal.kan_kombineres(personal.regler_for(m.fagmiljo_id, t.dato), x.status_id, t.status_id))
    order by x.status_id = t.status_id desc,
      (x.fra_min, x.til_min, x.merknad) is not distinct from (t.fra_min, t.til_min, t.merknad) desc,
      x.serie is null desc, x.id
    limit 1;
    grunn := null;
    if o.id is not null then
      if o.serie is null
         and (o.status_id, o.fra_min, o.til_min, o.merknad) is not distinct from (t.status_id, t.fra_min, t.til_min, t.merknad)
         and (o.id = kilderad or o.id = any (coalesce(egne, '{}')) or (t.dato = kildedato and kilde ? 'revisjon' and kilderad is null)) then
        if o.id is distinct from kilderad and not (o.id = any (coalesce(egne, '{}')))
           and (kilde ->> 'revisjon') is distinct from o.revisjon::text then
          raise exception 'Kalenderen er endret av en annen siden den ble hentet. Hent den på nytt.' using errcode = 'PT409';
        end if;
        if t.dato = kildedato and kilderad is null then
          kilderad := o.id;
          update personal.statusserier x set kilde = o.id where x.id = s.id;
        end if;
        update personal.oppforinger x set serie = s.id where x.id = o.id;
        continue;
      end if;
      -- En serieperiode legges over en registrering med den samme statusen som
      -- står for seg eller i en annen serieperiode (#860 A og tillegg 2,
      -- `overlappsinnhold` i perioder.ts): hver dag beholder sin egen merknad,
      -- og en opplysning gjelder når bare den ene har den. To ulike klokkeslett
      -- eller to ulike merknader er en konflikt brukeren må velge i
      -- (`valg.tid`, `valg.merknad`). Normaliseringen slår periodene sammen etterpå. En status som kan stå
      -- flere ganger samme dag (Møte, #1028), slås ikke sammen, men legges ved siden av (som `planleggPeriode`).
      if periode and not utvidelse and o.status_id = t.status_id and not o.laast
         and not personal.kan_kombineres(personal.regler_for(m.fagmiljo_id, t.dato), o.status_id, t.status_id)
         and (o.serie is null or personal.periodeform(o.serie, regler) = o.status_id)
         and not t.dato = any (coalesce(utelat, '{}')) then
        ulik_tid := o.fra_min is not null and t.fra_min is not null and (o.fra_min, o.til_min) is distinct from (t.fra_min, t.til_min);
        ulik_merknad := nullif(btrim(o.merknad), '') is not null and nullif(btrim(t.merknad), '') is not null
          and btrim(o.merknad) <> btrim(t.merknad);
        if ulik_tid and coalesce(valg ->> 'tid', '') not in ('eksisterende', 'ny') then
          grunn := format('Dagen har alt %s med et annet klokkeslett (%s).',
            coalesce(personal.statusdef(personal.regler_for(m.fagmiljo_id, t.dato), o.status_id) ->> 'name', 'statusen'),
            lpad((o.fra_min / 60)::text, 2, '0') || ':' || lpad((o.fra_min % 60)::text, 2, '0') || '–'
              || lpad((o.til_min / 60)::text, 2, '0') || ':' || lpad((o.til_min % 60)::text, 2, '0'));
        elsif ulik_merknad and coalesce(valg ->> 'merknad', '') not in ('eksisterende', 'ny') then
          grunn := format('Dagen har alt %s med en annen merknad. Velg hvilken som skal gjelde.',
            coalesce(personal.statusdef(personal.regler_for(m.fagmiljo_id, t.dato), o.status_id) ->> 'name', 'statusen'));
        else
          if ulik_tid and valg ->> 'tid' = 'eksisterende' or t.fra_min is null then
            ny_fra := o.fra_min;
            ny_til := o.til_min;
          else
            ny_fra := t.fra_min;
            ny_til := t.til_min;
          end if;
          ny_merknad := case when ulik_merknad and valg ->> 'merknad' = 'eksisterende' then o.merknad
            else coalesce(nullif(btrim(t.merknad), ''), o.merknad) end;
          grunn := personal.serie_kan_ikke_endre(m, o, true, ny_fra, ny_til, ny_merknad, meg, i_dag);
          if grunn is null then
            update personal.oppforinger x
            set serie = s.id, fra_min = ny_fra, til_min = ny_til, merknad = ny_merknad
            where x.id = o.id;
            -- Angre av lagringen kan ikke fjerne en registrering som sto der fra før
            -- (`personal.etter_serieskriving`).
            perform set_config('personal.sammenslatt', 'ja', true);
            continue;
          end if;
        end if;
      elsif o.status_id = t.status_id and personal.kan_kombineres(personal.regler_for(m.fagmiljo_id, t.dato), o.status_id, t.status_id) then
        -- En status som kan stå flere ganger samme dag (Møte, #1028), kommer ved siden av den andre.
        o := null;
      else
        grunn := format('Dagen har alt en registrering (%s).',
          coalesce(personal.statusdef(personal.regler_for(m.fagmiljo_id, t.dato), o.status_id) ->> 'name', 'en annen status'));
      end if;
    end if;
    if o.id is null and grunn is null then
      select x.status_id into annen from personal.oppforinger x
      where x.medarbeider_id = m.id and x.dato = t.dato and x.aktivitet_rot is null
        and not personal.kan_kombineres(personal.regler_for(m.fagmiljo_id, t.dato), x.status_id, t.status_id)
      order by x.status_id
      limit 1;
      if annen is not null then
        grunn := format('Dagen har alt en registrering (%s).',
          coalesce(personal.statusdef(personal.regler_for(m.fagmiljo_id, t.dato), annen) ->> 'name', 'en annen status'));
      end if;
    end if;
    if o.id is null and grunn is null then
      brudd := personal.statusbrudd(m, t.dato, t.status_id, true, t.merknad, false);
      if cardinality(brudd) > 0 then
        grunn := array_to_string(brudd, ' ');
      elsif not personal.kan_gjentas(personal.regler_for(m.fagmiljo_id, t.dato), t.status_id) then
        grunn := 'Vakter og andre bemannede oppgaver kan ikke gjentas.';
      elsif meg is not null then
        grunn := personal.egen_sperre(m, t.dato, null::personal.oppforinger,
          jsonb_build_object('status', t.status_id, 'merknad', t.merknad), meg, i_dag);
      end if;
    end if;
    if grunn is null then
      insert into personal.oppforinger (fagmiljo_id, medarbeider_id, dato, status_id, fra_min, til_min, merknad, laast, regelversjon, serie)
      values (s.fagmiljo_id, s.medarbeider_id, t.dato, t.status_id, t.fra_min, t.til_min, t.merknad, false,
        (personal.oppsett_for(s.fagmiljo_id, t.dato)).versjon, s.id);
    elsif utvidelse or t.dato = any (coalesce(utelat, '{}')) then
      insert into personal.statusserieunntak (serie_id, dato, art, grunn)
      values (s.id, t.dato, case when utvidelse then 'hoppet_over' else 'utelatt' end, left(grunn, 500));
      nye := nye + 1;
    else
      konflikter := konflikter || jsonb_build_object('dato', t.dato, 'grunn', grunn);
    end if;
  end loop;

  if jsonb_array_length(konflikter) > 0 then
    raise exception 'Noen av datoene er opptatt eller kan ikke få statusen. Velg dem bort for å lagre.'
      using errcode = '22023', detail = jsonb_build_object('konflikter', konflikter)::text;
  end if;
  perform set_config('personal.serieoperasjon', '', true);
  return nye;
end;
$function$
;

-- --- Periodene: kjeden gjelder én status, og en status som kan stå flere ganger samme dag, er aldri en periode ---

CREATE FUNCTION personal.kjeden_bindes(fagmiljo uuid, medarbeider uuid, status text, bro boolean, a date, serie_a uuid, b date, serie_b uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  opphold boolean := false;
  x date;
begin
  if kjeden_bindes.b = kjeden_bindes.a + 1 then
    return true;
  end if;
  for i in 1 .. kjeden_bindes.b - kjeden_bindes.a - 1 loop
    x := kjeden_bindes.a + i;
    continue when exists (
      select 1 from personal.statusserieunntak u
      where u.serie_id in (kjeden_bindes.serie_a, kjeden_bindes.serie_b) and u.dato = x);
    if exists (select 1 from personal.oppforinger o where o.medarbeider_id = kjeden_bindes.medarbeider and o.dato = x)
       or not personal.er_brodag(kjeden_bindes.fagmiljo, kjeden_bindes.bro, x) then
      return false;
    end if;
    opphold := true;
  end loop;
  if not opphold or kjeden_bindes.serie_a = kjeden_bindes.serie_b then
    return true;
  end if;
  return exists (
      select 1 from personal.uttrykkelige_perioder u
      where u.medarbeider_id = kjeden_bindes.medarbeider and u.status_id = kjeden_bindes.status
        and u.fra <= kjeden_bindes.a and u.til >= kjeden_bindes.b)
    or (personal.arbeidsdager_inntil(kjeden_bindes.fagmiljo, kjeden_bindes.medarbeider, kjeden_bindes.status, kjeden_bindes.bro, kjeden_bindes.a, -1)
      and personal.arbeidsdager_inntil(kjeden_bindes.fagmiljo, kjeden_bindes.medarbeider, kjeden_bindes.status, kjeden_bindes.bro, kjeden_bindes.b, 1));
end;
$function$
;

CREATE OR REPLACE FUNCTION personal.normaliser_perioder_kjerne(fagmiljo uuid, medarbeider uuid, fra date, til date, statuser text[] DEFAULT NULL::text[])
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
$function$
;

CREATE OR REPLACE FUNCTION public.personal_forlop(fagmiljo uuid, fra date, til date)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
    with g as (
      select x.*, case when serier then x.serie end as egen_serie,
        case when personal.kan_kombineres(personal.regler_for(personal_forlop.fagmiljo, x.dato), x.status_id, x.status_id)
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
$function$
;

-- --- Statusene fra aktivitetene står ved siden av det de kan kombineres med ----------------------

-- Som 20261211081000_personal_aktivitetsmerknad.sql, men hver aktivitet samme dag gir sin status så lenge den
-- kan stå sammen med statusene fra aktivitetene foran den (samme rekkefølge som før: klokkeslett, tittel). Uten
-- kombinasjoner kan ingen to stå sammen, og bare den første gis, som før.
create or replace function personal.aktivitetsstatuser(fagmiljo uuid, datoer date[], medarbeider uuid default null)
returns table (medarbeider_id uuid, dato date, status_id text, fra_min smallint, til_min smallint, rot uuid, opprinnelig date, merknad text)
language sql
stable
security definer
set search_path = ''
as $$
  with grenser as (
    select min(d) as fra, max(d) as til from unnest(aktivitetsstatuser.datoer) d
  ),
  f as (
    select o.*, (o.dato + g)::date as dag
    from grenser
    cross join lateral personal.aktivitetsforekomster(aktivitetsstatuser.fagmiljo, grenser.fra, grenser.til) o
    cross join lateral generate_series(0, o.dager - 1) g
    where grenser.fra is not null and o.malgruppe ? 'status' and (o.dato + g)::date = any (aktivitetsstatuser.datoer)
      and intern.funksjonstilstand('personal-aktiviteter', aktivitetsstatuser.fagmiljo) <> 'av'
  ),
  st as (
    select s.bruker_id, s.fra, s.til, s.stilling_id
    from grenser
    cross join lateral intern.stillingsperioder(array(
      select x.bruker_id from personal.medarbeidere x
      where x.fagmiljo_id = aktivitetsstatuser.fagmiljo and x.bruker_id is not null
        and (aktivitetsstatuser.medarbeider is null or x.id = aktivitetsstatuser.medarbeider)
    ), grenser.fra, grenser.til) s
    where grenser.fra is not null and exists (select 1 from f where f.malgruppe ->> 'type' = 'stillinger')
  ),
  k as (
    select m.id as medarbeider_id, f.dag, f.malgruppe ->> 'status' as status_id,
      case when f.dager = 1 then f.fra_min end as fra_min,
      case when f.dager = 1 then f.til_min end as til_min,
      f.rot, f.opprinnelig,
      case when personal.merknadsfeil(f.tittel) is null then personal.merknad(f.tittel) end as merknad,
      row_number() over (partition by m.id, f.dag order by coalesce(f.fra_min, -1), f.tittel, f.rot, f.opprinnelig) as nr
    from f
    join personal.medarbeidere m on m.fagmiljo_id = aktivitetsstatuser.fagmiljo
      and (aktivitetsstatuser.medarbeider is null or m.id = aktivitetsstatuser.medarbeider)
    where personal.aktiv_paa(m, f.dag)
      and personal.angaar(f.malgruppe, m.id, case when f.malgruppe ->> 'type' = 'stillinger' then
        case when m.bruker_id is null then m.syntetisk_stilling_id
        else (select st.stilling_id from st where st.bruker_id = m.bruker_id and f.dag between st.fra and st.til limit 1) end end)
      and not exists (
        select 1 from personal.aktivitetsbortvalg b
        where b.rot = f.rot and b.medarbeider_id = m.id and (b.dato is null or b.dato = f.opprinnelig)
      )
      and personal.kan_gjentas(personal.regler_for(aktivitetsstatuser.fagmiljo, f.dag), f.malgruppe ->> 'status')
  )
  select k.medarbeider_id, k.dag, k.status_id, k.fra_min::smallint, k.til_min::smallint, k.rot, k.opprinnelig, k.merknad
  from k
  where not exists (
    select 1 from k i
    where i.medarbeider_id = k.medarbeider_id and i.dag = k.dag and i.nr < k.nr
      and not personal.kan_kombineres(personal.regler_for(aktivitetsstatuser.fagmiljo, k.dag), i.status_id, k.status_id)
  )
$$;

revoke all on function personal.aktivitetsstatuser(uuid, date[], uuid) from public, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION personal.avstem_aktivitetsstatuser(fagmiljo uuid, datoer date[], medarbeider uuid DEFAULT NULL::uuid)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  forrige constant text := coalesce(current_setting('personal.aktivitetsoperasjon', true), '');
  i_dag date;
  dager date[];
  x record;
  m personal.medarbeidere;
  antall integer := 0;
begin
  if datoer is null or cardinality(datoer) = 0 or not personal.har_aktivitetsstatuser(avstem_aktivitetsstatuser.fagmiljo) then
    return 0;
  end if;
  i_dag := personal.i_dag(avstem_aktivitetsstatuser.fagmiljo);
  select coalesce(array_agg(distinct d order by d), '{}') into dager
  from unnest(datoer) d
  where d between i_dag and personal.seriehorisont(avstem_aktivitetsstatuser.fagmiljo);
  if cardinality(dager) = 0 then
    return 0;
  end if;
  perform personal.las_oppsett(avstem_aktivitetsstatuser.fagmiljo);
  perform personal.las_dag(avstem_aktivitetsstatuser.fagmiljo, d.d) from (select y as d from unnest(dager) y order by 1) d;
  perform set_config('personal.aktivitetsoperasjon', 'ja', true);
  -- Statusen fra aktivitetene står i cellen ved siden av registreringene den kan kombineres med (#1028); en
  -- registrering den ikke kan stå sammen med, tar den bort. Med én status per dag er det enhver registrering.
  for x in
    with o as (
      select * from personal.aktivitetsstatuser(avstem_aktivitetsstatuser.fagmiljo, dager, avstem_aktivitetsstatuser.medarbeider) y
      where not exists (
        select 1 from personal.oppforinger z
        where z.medarbeider_id = y.medarbeider_id and z.dato = y.dato and z.aktivitet_rot is null
          and not personal.kan_kombineres(personal.regler_for(avstem_aktivitetsstatuser.fagmiljo, y.dato), z.status_id, y.status_id))
    ),
    r as (
      select * from personal.oppforinger y
      where y.fagmiljo_id = avstem_aktivitetsstatuser.fagmiljo and y.dato = any (dager) and y.aktivitet_rot is not null
        and (avstem_aktivitetsstatuser.medarbeider is null or y.medarbeider_id = avstem_aktivitetsstatuser.medarbeider)
    ),
    -- Hver status fra en aktivitet hører til sin forekomst (rot og dato); det som står igjen samme dag, pares i
    -- rekkefølge, slik at en endret aktivitet endrer registreringen den ga i stedet for å lage en ny.
    ok as (
      select o.*, row_number() over (partition by o.medarbeider_id, o.dato, o.rot, o.opprinnelig order by o.status_id) as n from o
    ),
    rk as (
      select r.*, row_number() over (partition by r.medarbeider_id, r.dato, r.aktivitet_rot, r.aktivitet_dato order by r.id) as n from r
    ),
    eksakt as (
      select ok.medarbeider_id, ok.dato, ok.rot, ok.opprinnelig, ok.n, rk.id
      from ok join rk on rk.medarbeider_id = ok.medarbeider_id and rk.dato = ok.dato
        and rk.aktivitet_rot = ok.rot and rk.aktivitet_dato = ok.opprinnelig and rk.n = ok.n
    ),
    ol as (
      select ok.*, row_number() over (partition by ok.medarbeider_id, ok.dato order by ok.rot, ok.opprinnelig, ok.n) as plass
      from ok where not exists (
        select 1 from eksakt e
        where e.medarbeider_id = ok.medarbeider_id and e.dato = ok.dato and e.rot = ok.rot and e.opprinnelig = ok.opprinnelig and e.n = ok.n)
    ),
    rl as (
      select rk.*, row_number() over (partition by rk.medarbeider_id, rk.dato order by rk.aktivitet_rot, rk.aktivitet_dato, rk.id) as plass
      from rk where not exists (select 1 from eksakt e where e.id = rk.id)
    ),
    par as (
      select ok.medarbeider_id, ok.dato, ok.rot, ok.opprinnelig, ok.n, e.id as rad
      from ok join eksakt e on e.medarbeider_id = ok.medarbeider_id and e.dato = ok.dato and e.rot = ok.rot
        and e.opprinnelig = ok.opprinnelig and e.n = ok.n
      union all
      select coalesce(ol.medarbeider_id, rl.medarbeider_id), coalesce(ol.dato, rl.dato), ol.rot, ol.opprinnelig, ol.n, rl.id
      from ol full join rl on rl.medarbeider_id = ol.medarbeider_id and rl.dato = ol.dato and rl.plass = ol.plass
    )
    select par.medarbeider_id, par.dato,
      o.status_id, o.fra_min, o.til_min, o.rot, o.opprinnelig, o.merknad, r.id as rad, r.status_id as har
    from par
    left join ok o on o.medarbeider_id = par.medarbeider_id and o.dato = par.dato and o.rot = par.rot
      and o.opprinnelig = par.opprinnelig and o.n = par.n
    left join r on r.id = par.rad
    where (r.id is null and o.medarbeider_id is not null)
       or (r.id is not null and (o.medarbeider_id is null
         or (o.status_id, o.fra_min, o.til_min, o.rot, o.opprinnelig, o.merknad)
           is distinct from (r.status_id, r.fra_min, r.til_min, r.aktivitet_rot, r.aktivitet_dato, r.merknad)))
    order by 2, 1
  loop
    select * into m from personal.medarbeidere y where y.id = x.medarbeider_id;
    if x.status_id is not null and x.har is distinct from x.status_id
       and cardinality(personal.statusbrudd(m, x.dato, x.status_id, true, null, false)) > 0 then
      x.status_id := null;
      continue when x.rad is null;
    end if;
    if x.status_id is null then
      delete from personal.oppforinger y where y.id = x.rad;
    elsif x.rad is null then
      insert into personal.oppforinger (fagmiljo_id, medarbeider_id, dato, status_id, fra_min, til_min, merknad, laast, regelversjon, aktivitet_rot, aktivitet_dato)
      values (m.fagmiljo_id, m.id, x.dato, x.status_id, x.fra_min, x.til_min, x.merknad, false,
        (personal.oppsett_for(m.fagmiljo_id, x.dato)).versjon, x.rot, x.opprinnelig);
    elsif x.har = x.status_id then
      update personal.oppforinger y
      set fra_min = x.fra_min, til_min = x.til_min, merknad = x.merknad, aktivitet_rot = x.rot, aktivitet_dato = x.opprinnelig
      where y.id = x.rad;
    else
      -- En ny status er en ny registrering, uten fritaket til den forrige.
      update personal.oppforinger y
      set id = gen_random_uuid(), status_id = x.status_id, fra_min = x.fra_min, til_min = x.til_min, merknad = x.merknad,
        fritak = false, regelversjon = (personal.oppsett_for(m.fagmiljo_id, x.dato)).versjon,
        aktivitet_rot = x.rot, aktivitet_dato = x.opprinnelig
      where y.id = x.rad;
    end if;
    antall := antall + 1;
  end loop;
  perform set_config('personal.aktivitetsoperasjon', forrige, true);
  return antall;
end;
$function$
;

CREATE OR REPLACE FUNCTION personal.aktivitetsstatus_for_endring()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  forrige text;
begin
  if current_setting('personal.aktivitetsoperasjon', true) = 'ja' then
    return new;
  end if;
  -- En registrering tar bort statusen fra aktivitetene i cellen når de ikke kan stå sammen (#1028; med én status
  -- per dag alltid), også når en registrering får en ny status.
  if tg_op = 'INSERT' or (old.aktivitet_rot is null and new.status_id is distinct from old.status_id) then
    if tg_op = 'INSERT' then
      new.aktivitet_rot := null;
      new.aktivitet_dato := null;
    end if;
    if exists (
      select 1 from personal.oppforinger o
      where o.medarbeider_id = new.medarbeider_id and o.dato = new.dato and o.aktivitet_rot is not null and o.id <> new.id
        and not personal.kan_kombineres(personal.regler_for(new.fagmiljo_id, new.dato), o.status_id, new.status_id)
    ) then
      forrige := coalesce(current_setting('personal.aktivitetsoperasjon', true), '');
      perform set_config('personal.aktivitetsoperasjon', 'ja', true);
      delete from personal.oppforinger o
      where o.medarbeider_id = new.medarbeider_id and o.dato = new.dato and o.aktivitet_rot is not null and o.id <> new.id
        and not personal.kan_kombineres(personal.regler_for(new.fagmiljo_id, new.dato), o.status_id, new.status_id);
      perform set_config('personal.aktivitetsoperasjon', forrige, true);
    end if;
    if tg_op = 'INSERT' then
      return new;
    end if;
  end if;
  if old.aktivitet_rot is not null
     and (new.id, new.status_id, new.fra_min, new.til_min, new.merknad, new.laast, new.medarbeider_id, new.dato)
       is distinct from (old.id, old.status_id, old.fra_min, old.til_min, old.merknad, old.laast, old.medarbeider_id, old.dato) then
    new.aktivitet_rot := null;
    new.aktivitet_dato := null;
  else
    new.aktivitet_rot := old.aktivitet_rot;
    new.aktivitet_dato := old.aktivitet_dato;
  end if;
  return new;
end;
$function$
;

-- Når en registrering får en ny status, kan statusen fra aktivitetene komme tilbake ved siden av den.
create trigger oppforinger_aktivitetsstatus_etter_bytte
after update of status_id on personal.oppforinger
for each row when (old.aktivitet_rot is null and old.status_id is distinct from new.status_id)
execute function personal.aktivitetsstatus_etter_fjerning();

-- --- Periodeendringene i registreringsformen ----------------------------------------------------

CREATE OR REPLACE FUNCTION public.personal_endre_perioder(fagmiljo uuid, endring jsonb, valg jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
  -- Et bytte av status for hele perioden (#900).
  bytter jsonb;
  b_status text;
  b_fra date;
  b_til date;
  fase text;
  fasesvar jsonb := '{}';
  -- Periodene brukeren uttrykkelig lager dag for dag over fridager (#951).
  uttrykkelig jsonb;
begin
  if jsonb_typeof(endring) is distinct from 'object'
     or exists (select 1 from jsonb_object_keys(endring) k where k not in ('medarbeider', 'status', 'celler', 'kladd_ut', 'kladd_inn', 'kladd', 'serier', 'overtakelser', 'angre', 'bytter', 'uttrykkelig'))
     or (valg is not null and jsonb_typeof(valg) not in ('object', 'null')) then
    raise exception 'Periodeendringen har feil form.' using errcode = '22023';
  end if;
  if jsonb_typeof(valg) = 'object' and (
       exists (select 1 from jsonb_object_keys(valg) k where k not in ('andre', 'overtakelse', 'tid', 'merknad'))
       or coalesce(valg ->> 'andre', 'erstatt') not in ('erstatt', 'behold')
       or coalesce(valg ->> 'overtakelse', 'bekreft') not in ('bekreft', 'behold')
       or coalesce(valg ->> 'tid', 'ny') not in ('ny', 'eksisterende')
       or coalesce(valg ->> 'merknad', 'ny') not in ('ny', 'eksisterende')) then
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
  -- Bytte: { status, fra, til? }, den gamle statusen og tidsrommet den erstattes i (#900).
  bytter := endring -> 'bytter';
  if bytter is not null and jsonb_typeof(bytter) <> 'null' then
    if jsonb_typeof(bytter) <> 'object'
       or exists (select 1 from jsonb_object_keys(bytter) k where k not in ('status', 'fra', 'til'))
       or jsonb_typeof(bytter -> 'status') is distinct from 'string' or bytter ->> 'status' = status
       or personal.som_dato(bytter ->> 'fra') is null
       or (bytter ? 'til' and (personal.som_dato(bytter ->> 'til') is null or personal.som_dato(bytter ->> 'til') < personal.som_dato(bytter ->> 'fra'))) then
      raise exception 'Periodeendringen har feil form.' using errcode = '22023';
    end if;
    b_status := bytter ->> 'status';
    b_fra := personal.som_dato(bytter ->> 'fra');
    b_til := personal.som_dato(bytter ->> 'til');
  end if;
  -- Uttrykkelig: [{ status, fra, til }], periodens status og sammenhengende datoer (#951).
  uttrykkelig := endring -> 'uttrykkelig';
  if uttrykkelig is not null and jsonb_typeof(uttrykkelig) <> 'null' then
    if jsonb_typeof(uttrykkelig) <> 'array' or jsonb_array_length(uttrykkelig) > 20 or exists (
      select 1 from jsonb_array_elements(uttrykkelig) u
      where jsonb_typeof(u) is distinct from 'object'
        or exists (select 1 from jsonb_object_keys(u) k where k not in ('status', 'fra', 'til'))
        or u ->> 'status' is distinct from status
        or personal.som_dato(u ->> 'fra') is null or personal.som_dato(u ->> 'til') is null
        or personal.som_dato(u ->> 'til') < personal.som_dato(u ->> 'fra')
    ) then
      raise exception 'Periodeendringen har feil form.' using errcode = '22023';
    end if;
  else
    uttrykkelig := null;
  end if;
  -- Seriene: `fase` er 'for' (før cellene) eller 'etter'; bare en endring av en serie som finnes.
  for x, nr in select y, n from jsonb_array_elements(serier) with ordinality z (y, n) loop
    if jsonb_typeof(x) is distinct from 'object'
       or (x ? 'fase' and (x ->> 'art' is distinct from 'endre' or coalesce(x ->> 'fase', '') not in ('for', 'etter'))) then
      raise exception 'Serie % har feil form.', nr using errcode = '22023';
    end if;
  end loop;
  i_dag := personal.i_dag(f);
  horisont := personal.seriehorisont(f);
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
    -- Ved et bytte kan den gamle statusens serie skrives før cellene (den frigis, #900).
    if exists (
      select 1 from jsonb_array_elements(celler || kladd) ce
      where (ce ->> 'medarbeider')::uuid = m and ce ->> 'status' is not null and ce ->> 'status' <> status
    ) or exists (
      select 1 from jsonb_array_elements(serier) s, jsonb_array_elements(coalesce(s -> 'deler', '[]')) d
      where d ->> 'status' is distinct from status
        and not coalesce(b_status is not null and d ->> 'status' = b_status and s ->> 'art' = 'endre' and s ->> 'fase' = 'for', false)
    ) then
      raise exception 'Endringen gjelder en annen status enn perioden.' using errcode = '22023';
    end if;
    -- En annen status hos medarbeideren selv erstattes eller fjernes (en serie som tar datoen) bare etter et
    -- uttrykkelig valg.
    for x in select y from jsonb_array_elements(celler || kladd) y where (y ->> 'medarbeider')::uuid = m loop
      -- I registreringsformen (#1028) er det registreringen endringen gjelder (`oppforing`) eller dem kladdcellen
      -- erstatter (`erstatter`); de andre den dagen står. Ellers hele dagen, som før.
      if x ? 'oppforing' then
        select o.status_id into gammel from personal.oppforinger o
        where o.fagmiljo_id = f and o.medarbeider_id = m and o.id = case when x ->> 'oppforing' ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then (x ->> 'oppforing')::uuid end;
      elsif x ? 'erstatter' and jsonb_typeof(x -> 'erstatter') = 'array' then
        select o.status_id into gammel from personal.oppforinger o
        where o.fagmiljo_id = f and o.medarbeider_id = m and o.dato = (x ->> 'dato')::date and o.status_id <> status
          and o.id in (select (e ->> 'oppforing')::uuid from jsonb_array_elements(x -> 'erstatter') e where e ->> 'oppforing' ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$')
        order by o.status_id
        limit 1;
      else
        select coalesce(
          (select coalesce(c.status_id, '') from personal.kladdceller c
           where c.fagmiljo_id = f and c.medarbeider_id = m and c.dato = (x ->> 'dato')::date and c.dato >= personal.i_dag(f)),
          (select o.status_id from personal.oppforinger o
           where o.fagmiljo_id = f and o.medarbeider_id = m and o.dato = (x ->> 'dato')::date and o.status_id <> status
           order by o.status_id limit 1),
          (select o.status_id from personal.oppforinger o where o.fagmiljo_id = f and o.medarbeider_id = m and o.dato = (x ->> 'dato')::date limit 1))
        into gammel;
      end if;
      -- Ved et bytte er den gamle statusen i tidsrommet periodens egen, ikke en annen status.
      if nullif(gammel, '') is not null and gammel <> status and (valg ->> 'andre') is distinct from 'erstatt'
         and not coalesce(gammel = b_status and (x ->> 'dato')::date between b_fra and coalesce(b_til, horisont), false) then
        raise exception 'Andre statuser i tidsrommet erstattes bare etter et uttrykkelig valg.'
          using errcode = '22023', detail = jsonb_build_object('dato', x ->> 'dato')::text;
      end if;
    end loop;
  end if;

  -- Låsene i den felles rekkefølgen (docs/personal-database.md, «Låserekkefølgen») før noe skrives: oppsettet,
  -- seriene, alle datoene endringen kan røre sortert (cellene, kladden og seriene fra i dag til horisonten),
  -- så kladden. Funksjonene under tar de samme låsene igjen i samme transaksjon, så to periodeendringer, eller
  -- en periodeendring og en vanlig endring, venter på hverandre i stedet for å gi vranglås.
  perform personal.las_periodeendringer(f, jsonb_build_array(endring));

  -- Seriene med fasen 'for', cellene (med kladdcellene de tar ut eller setter inn igjen), kladden, så seriene
  -- med fasen 'etter'. Uten fase skrives seriene etter cellene, og når en endring angres, før: de gir datoene
  -- sine tilbake, så cellene kan settes slik de var (med revisjonen `null`). Ved et bytte (#900) frigis den
  -- gamle statusens serie først, og når det angres, settes den tilbake sist. Svaret har seriene i rekkefølgen
  -- de ble sendt.
  -- En uttrykkelig periode over fridagene lagres før cellene, så normaliseringen og forløpene binder dagene
  -- sammen over fridagene uansett antallet arbeidsdager på hver side (`personal.kjeden_bindes`, #951). Den går
  -- bort med den siste dagen med statusen (`personal.rydd_uttrykkelige_perioder`).
  insert into personal.uttrykkelige_perioder (fagmiljo_id, medarbeider_id, status_id, fra, til)
  select f, m, status, (u ->> 'fra')::date, (u ->> 'til')::date from jsonb_array_elements(coalesce(uttrykkelig, '[]')) u
  on conflict do nothing;
  for del in select unnest(array['for', 'celler', 'kladd', 'etter']) loop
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
      -- Valgene for ulike klokkeslett og merknader samme dag gjelder når en serie tar inn en lik registrering
      -- (`personal.skriv_statusserie`); uten valg avvises de.
      perform set_config('personal.periodevalg', case when angre then '' else coalesce(valg, '{}')::text end, true);
      for x, nr in select y, n from jsonb_array_elements(serier) with ordinality z (y, n) loop
        fase := coalesce(x ->> 'fase', case when angre then 'for' else 'etter' end);
        continue when fase <> del;
        if coalesce(x ->> 'art', '') not in ('ny', 'endre') then
          raise exception 'Serie % har feil form.', nr using errcode = '22023';
        end if;
        if x ->> 'art' = 'ny' then
          fasesvar := fasesvar || jsonb_build_object(nr::text,
            public.personal_lagre_statusserie(f, m, x -> 'deler', null, x -> 'utelat') -> 'serie');
        else
          if not personal.er_heltall(x -> 'revisjon') or jsonb_typeof(x -> 'serie') is distinct from 'string'
             or (x ->> 'serie') !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
            raise exception 'Serie % har feil form.', nr using errcode = '22023';
          end if;
          fasesvar := fasesvar || jsonb_build_object(nr::text,
            public.personal_endre_statusserie(f, (x ->> 'serie')::uuid, (x ->> 'revisjon')::bigint, x -> 'deler', null, x -> 'utelat', x -> 'unntak') -> 'serie');
        end if;
      end loop;
      perform set_config('personal.periodevalg', '', true);
    end if;
  end loop;
  -- En uttrykkelig periode uten dager med statusen i kalenderen eller kladden står ikke.
  delete from personal.uttrykkelige_perioder u
  where u.medarbeider_id = m and u.status_id = status
    and not personal.uttrykkelig_har_dager(u.medarbeider_id, u.status_id, u.fra, u.til);
  seriesvar := coalesce((select jsonb_agg(fasesvar -> n::text order by n) from generate_series(1, jsonb_array_length(serier)) n), '[]');
  return svar || jsonb_build_object('serier', seriesvar);
end;
$function$
;

-- --- Kalenderabonnementet ----------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.personal_kalenderabonnement_hent(nokkel_hash text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  a personal.kalenderabonnementer;
  meg uuid;
  i_dag date;
  fra date;
  til date;
  oppforinger jsonb := '[]'::jsonb;
  forlop jsonb := '[]'::jsonb;
  endringer jsonb := '{}'::jsonb;
  aktiviteter jsonb := '[]'::jsonb;
  med_aktiviteter boolean;
begin
  if nokkel_hash is null or nokkel_hash !~ '^[0-9a-f]{64}$' then
    return null;
  end if;
  select * into a from personal.kalenderabonnementer x where x.nokkel_hash = decode(personal_kalenderabonnement_hent.nokkel_hash, 'hex') for update;
  if a.id is null then
    return null;
  end if;
  if not exists (select 1 from public.medlemskap m where m.id = a.medlemskap_id and m.status = 'aktiv') then
    delete from personal.kalenderabonnementer x where x.id = a.id;
    return null;
  end if;

  -- Bremsen, før noe annet leses.
  if a.hentinger_fra is not null and a.hentinger_fra > now() - interval '10 minutes' then
    if a.hentinger >= personal.kalenderhentinger_per_vindu() then
      return jsonb_build_object('for_mange', true);
    end if;
    update personal.kalenderabonnementer x set hentinger = x.hentinger + 1 where x.id = a.id;
  else
    update personal.kalenderabonnementer x set hentinger_fra = now(), hentinger = 1 where x.id = a.id;
  end if;

  -- Fra nå som medarbeideren (bare i denne transaksjonen), så porten og
  -- kalenderens funksjoner svarer som de gjør for hen i appen.
  perform set_config('request.jwt.claims', jsonb_build_object('sub', a.bruker_id, 'role', 'authenticated')::text, true);
  perform set_config('request.jwt.claim.sub', a.bruker_id::text, true);
  begin
    perform personal.krev_tilgang(a.fagmiljo_id, 'view');
    perform intern.krev_funksjon('personal-kalenderabonnement', a.fagmiljo_id);
  exception when sqlstate '42501' or sqlstate 'P0002' then
    return null;
  end;
  meg := personal.meg(a.fagmiljo_id, a.bruker_id);
  if meg is null then
    return null;
  end if;

  -- En måned bakover og tolv fremover (høyst 400 dager, `personal.krev_tidsrom`).
  i_dag := personal.i_dag(a.fagmiljo_id);
  fra := (i_dag - interval '1 month')::date;
  til := (i_dag + interval '12 months')::date - 1;
  med_aktiviteter := (a.valg ->> 'aktiviteter')::boolean and intern.funksjon_tilgjengelig('personal-aktiviteter', a.fagmiljo_id, a.bruker_id);

  if (a.valg ->> 'vakter')::boolean or (a.valg ->> 'statuser')::boolean then
    -- Egne registreringer i den operative kalenderen, der en upublisert vakt
    -- ikke kan stå (`personal.kontroller_publisert`), uten merknad og fritak.
    select coalesce(jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
        'dato', o.dato,
        'status', o.status_id,
        'tid', case when o.fra_min is not null then jsonb_build_object('start', o.fra_min, 'end', o.til_min) end,
        'endret', o.endret_kl
        -- Flere registreringer samme dag i visningsrekkefølgen, så UID-ene for samme status samme dag er stabile (#1028).
      )) order by o.dato, personal.visningsrang(personal.regler_for(o.fagmiljo_id, o.dato), o.status_id), o.id), '[]'::jsonb)
    into oppforinger
    from personal.oppforinger o
    where o.fagmiljo_id = a.fagmiljo_id and o.medarbeider_id = meg and o.dato between fra and til
      -- En status fra en aktivitet står ikke i tillegg til aktiviteten selv (#1028 §9).
      and not (med_aktiviteter and o.aktivitet_rot is not null);
    -- Forløpene (periodene) slik kalenderen viser dem, bare egne, og med aktivitetene bare de som har en egen
    -- registrering (ikke bare statuser fra aktivitetene).
    select coalesce(jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
        'status', f ->> 'status',
        'fra', f ->> 'fra',
        'til', f ->> 'til',
        'unntak', f -> 'unntak'
      ))), '[]'::jsonb)
    into forlop
    from jsonb_array_elements(public.personal_forlop(a.fagmiljo_id, fra, til)) f
    where f ->> 'medarbeider' = meg::text
      and (not med_aktiviteter or exists (
        select 1 from personal.oppforinger o
        where o.medarbeider_id = meg and o.status_id = f ->> 'status' and o.aktivitet_rot is null
          and o.dato between (f ->> 'fra')::date and (f ->> 'til')::date));
    -- Siste endring per dag (også slettinger), så en periode som krymper,
    -- får et nytt endringstidspunkt og appene oppdaterer den.
    select coalesce(jsonb_object_agg(e.dato, e.kl), '{}'::jsonb)
    into endringer
    from (
      select x.dato, max(x.kl) as kl from personal.endringer x
      where x.fagmiljo_id = a.fagmiljo_id and x.medarbeider_id = meg and x.dato between fra - 1 and til + 1
      group by x.dato
    ) e;
  end if;

  if med_aktiviteter then
    -- Bare aktivitetene som gjelder medarbeideren etter målgruppen, ikke dem
    -- hen bare ser (`synlig`) eller administrerer; uten beskrivelse.
    select coalesce(jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
        'id', x ->> 'id',
        'dato', x ->> 'dato',
        'sluttdato', x ->> 'sluttdato',
        'fra', x -> 'fra',
        'til', x -> 'til',
        'tittel', x ->> 'tittel',
        'endret', x ->> 'endret'
      ))), '[]'::jsonb)
    into aktiviteter
    from jsonb_array_elements(public.personal_aktiviteter(a.fagmiljo_id, fra, til)) x
    where (x -> 'gjelder_meg') = 'true'::jsonb;
  end if;

  -- Når en kalenderapp sist fikk innholdet, så brukeren kan se at abonnementet virker.
  update personal.kalenderabonnementer x set sist_hentet = now() where x.id = a.id;
  return jsonb_build_object(
    'abonnement', a.id,
    'fagmiljo', a.fagmiljo_id,
    'i_dag', i_dag,
    'fra', fra,
    'til', til,
    'enhet', personal.enhet(a.fagmiljo_id),
    'valg', a.valg,
    'regelsett', coalesce((
      select jsonb_agg(personal.regelsett(o) order by o.versjon)
      from personal.oppsett o where o.fagmiljo_id = a.fagmiljo_id
    ), '[]'::jsonb),
    'oppforinger', oppforinger,
    'forlop', forlop,
    'endringer', endringer,
    'grunnendret', greatest(a.endret, (select max(o.lagret_kl) from personal.oppsett o where o.fagmiljo_id = a.fagmiljo_id)),
    'aktiviteter', aktiviteter
  );
end;
$function$
;

-- Den gamle formen uten status; ingen andre bruker den.
drop function personal.kjeden_bindes(uuid, uuid, boolean, date, uuid, date, uuid);

revoke all on function personal.kjeden_bindes(uuid, uuid, text, boolean, date, uuid, date, uuid) from public, anon, authenticated, service_role;
