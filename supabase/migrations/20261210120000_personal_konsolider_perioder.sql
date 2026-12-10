-- Personal: eksisterende registreringer og perioder slås sammen etter den
-- felles periodemodellen (#860 del E, #865; docs/personal-aktiviteter.md §14).
--
-- Fra #861 slår `personal.normaliser_perioder` sammen like, sammenhengende
-- registreringer av samme status hver gang noe lagres. Denne migrasjonen gjør
-- det samme én gang for det som alt ligger i kalenderen, også bakover i tid,
-- og gjør tre ting:
--
-- 1. `personal.konsolider_perioder(fagmiljo)` kjører normaliseringen for hver
--    medarbeider over hele datoområdet deres, og kontrollerer i samme
--    transaksjon at ingenting går tapt. Den tar et øyeblikksbilde før og
--    sammenligner etter:
--    - ingen registrering forsvinner eller får nytt id, og innholdet per
--      registrering (status, klokkeslett, merknad, lås, fritak, aktivitet,
--      oppsettversjon) er uendret; bare koblingen til serien og revisjonen
--      kan endres;
--    - nye registreringer finnes bare på tomme dager inne i en serieperiode,
--      med periodens status og uten unntak: brodagene der periodene går over
--      fridagene (§14.1), og dager en serie manglet;
--    - unntakene står (medarbeider, dato, art, grunn og registreringen), også
--      når de flyttes til serien en annen er slått inn i, så nær som et
--      unntak i ytterkanten av en periode, som normalformen trimmer bort
--      (perioden blir kortere), og et unntak der dagen med uendret innhold
--      nå er tatt inn i perioden (nøyaktig samme status, ikke låst og ikke
--      fra en aktivitet; bare annen merknad eller annet klokkeslett). Et
--      slettet eller utelatt unntak og en annen status fylles aldri inn;
--    - en serie uten slutt (en gjentakelse som «alle arbeidsdager», eller en
--      periode på ubestemt tid) beholder delene sine: regelen, slutten og
--      innholdet; bare starten kan flyttes bakover (den første delen forlenget
--      eller nye deler foran). En gjentakelse blir aldri
--      en periode med helgene skrevet inn;
--    - ingen serie slettes, og revisjonssporet (`statusseriehistorikk`) har
--      alle radene det hadde;
--    - kladden og publiseringene er uendret;
--    - en ny kjøring endrer ingenting.
--    Ved et avvik avbrytes hele migrasjonen med antallet per kontroll (ingen
--    enkeltrader i meldingen). Gir et sammendrag med bare samletall.
-- 2. `personal.gjor_om_til_perioder` (#843/#849) fjernes. Den gjorde det
--    samme for en smalere modell (bare like registreringer uten ulike
--    opplysninger); `normaliser_perioder` er nå den eneste sammenslåingen
--    (kontrakten for #860, tillegg 1).
-- 3. Konsolideringen kjøres der `personal-gjentakelser` er på eller i
--    utprøving, som omgjøringene i #843 og #849.
--
-- Tilbakeføring: ingen registrering slettes eller endres i innhold, så en
-- tilbakeføring er ikke nødvendig for å få dataene tilbake. Seriene endres
-- og avsluttes som andre perioder, og revisjonssporet har dem slik de var.

-- --- 1. Konsolideringen med kontrollen ---------------------------------------------

create or replace function personal.konsolider_perioder(fagmiljo uuid)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  m record;
  endret integer := 0;
  omkjoring integer := 0;
  avvik jsonb;
  kladd_for text;
  publisert_for text;
  spor_for text;
begin
  -- Øyeblikksbildet før (tabellene lages én gang per transaksjon og tømmes
  -- for hvert fagmiljø).
  create temporary table if not exists konsolidering_rader on commit drop as
  select o.id, o.medarbeider_id, o.dato, o.status_id, o.fra_min, o.til_min, o.merknad, o.laast, o.fritak,
    o.aktivitet_rot, o.regelversjon, o.serie
  from personal.oppforinger o with no data;
  delete from pg_temp.konsolidering_rader;
  insert into pg_temp.konsolidering_rader
  select o.id, o.medarbeider_id, o.dato, o.status_id, o.fra_min, o.til_min, o.merknad, o.laast, o.fritak,
    o.aktivitet_rot, o.regelversjon, o.serie
  from personal.oppforinger o
  where o.fagmiljo_id = konsolider_perioder.fagmiljo;

  create temporary table if not exists konsolidering_unntak on commit drop as
  select u.serie_id, x.medarbeider_id, u.dato, u.art, u.grunn, u.oppforing
  from personal.statusserieunntak u join personal.statusserier x on x.id = u.serie_id with no data;
  delete from pg_temp.konsolidering_unntak;
  insert into pg_temp.konsolidering_unntak
  select u.serie_id, x.medarbeider_id, u.dato, u.art, u.grunn, u.oppforing
  from personal.statusserieunntak u
  join personal.statusserier x on x.id = u.serie_id
  where x.fagmiljo_id = konsolider_perioder.fagmiljo;

  create temporary table if not exists konsolidering_spor on commit drop as
  select h.serie_id, h.revisjon, h.hendelse, h.dato, h.deler, h.unntak
  from personal.statusseriehistorikk h with no data;
  delete from pg_temp.konsolidering_spor;
  insert into pg_temp.konsolidering_spor
  select h.serie_id, h.revisjon, h.hendelse, h.dato, h.deler, h.unntak
  from personal.statusseriehistorikk h
  join personal.statusserier x on x.id = h.serie_id
  where x.fagmiljo_id = konsolider_perioder.fagmiljo;

  -- Seriene uten slutt: gjentakelser og perioder på ubestemt tid. Delene står,
  -- bortsett fra at starten kan flyttes bakover der en periode forlenges.
  create temporary table if not exists konsolidering_apne on commit drop as
  select d.serie_id, d.til, d.status_id, d.fra_min, d.til_min, d.merknad, d.regel
  from personal.statusseriedeler d with no data;
  delete from pg_temp.konsolidering_apne;
  insert into pg_temp.konsolidering_apne
  select d.serie_id, d.til, d.status_id, d.fra_min, d.til_min, d.merknad, d.regel
  from personal.statusseriedeler d
  join personal.statusserier x on x.id = d.serie_id
  where x.fagmiljo_id = konsolider_perioder.fagmiljo and personal.seriens_siste(x.id) is null;

  create temporary table if not exists konsolidering_starter on commit drop as
  select d.serie_id, d.fra from personal.statusseriedeler d with no data;
  delete from pg_temp.konsolidering_starter;
  insert into pg_temp.konsolidering_starter
  select a.serie_id, min(d.fra) from pg_temp.konsolidering_apne a
  join personal.statusseriedeler d on d.serie_id = a.serie_id
  group by a.serie_id;

  kladd_for := personal.konsolidering_avtrykk_kladd(konsolider_perioder.fagmiljo);
  publisert_for := personal.konsolidering_avtrykk_publisert(konsolider_perioder.fagmiljo);

  -- Normaliseringen, medarbeider for medarbeider over hele datoområdet.
  for m in
    select y.medarbeider_id, min(y.fra) as fra, max(y.til) as til
    from (
      select o.medarbeider_id, o.dato as fra, o.dato as til
      from personal.oppforinger o where o.fagmiljo_id = konsolider_perioder.fagmiljo
      union all
      select x.medarbeider_id, d.fra, coalesce(d.til, x.materialisert_til, d.fra)
      from personal.statusserier x join personal.statusseriedeler d on d.serie_id = x.id
      where x.fagmiljo_id = konsolider_perioder.fagmiljo
    ) y
    group by y.medarbeider_id
    order by y.medarbeider_id
  loop
    endret := endret + personal.normaliser_perioder(konsolider_perioder.fagmiljo, m.medarbeider_id, m.fra, m.til);
  end loop;

  -- Sammenligningen.
  avvik := jsonb_strip_nulls(jsonb_build_object(
    'forsvunnet', nullif((
      select count(*) from pg_temp.konsolidering_rader f
      where not exists (select 1 from personal.oppforinger o where o.id = f.id)
    ), 0),
    'endret', nullif((
      select count(*) from pg_temp.konsolidering_rader f
      join personal.oppforinger o on o.id = f.id
      where (o.medarbeider_id, o.dato, o.status_id, o.fra_min, o.til_min, o.merknad, o.laast, o.fritak, o.aktivitet_rot, o.regelversjon)
        is distinct from (f.medarbeider_id, f.dato, f.status_id, f.fra_min, f.til_min, f.merknad, f.laast, f.fritak, f.aktivitet_rot, f.regelversjon)
    ), 0),
    'nye_utenfor_perioder', nullif((
      select count(*) from personal.oppforinger o
      where o.fagmiljo_id = konsolider_perioder.fagmiljo
        and not exists (select 1 from pg_temp.konsolidering_rader f where f.id = o.id)
        and not (
          -- En tom dag inne i en serieperiode (en brodag eller en dag serien manglet),
          -- med periodens status og uten unntak.
          exists (
            select 1 from personal.statusseriedeler d
            where d.serie_id = o.serie and d.fra <= o.dato and (d.til is null or d.til >= o.dato)
              and d.status_id = o.status_id
          )
          and not exists (select 1 from personal.statusserieunntak u where u.serie_id = o.serie and u.dato = o.dato)
          and personal.kan_gjentas(personal.regler_for(konsolider_perioder.fagmiljo, o.dato), o.status_id)
        )
    ), 0),
    'unntak_borte', nullif((
      select count(*) from pg_temp.konsolidering_unntak f
      where not exists (
          select 1 from personal.statusserieunntak u join personal.statusserier x on x.id = u.serie_id
          where x.medarbeider_id = f.medarbeider_id and u.dato = f.dato
            and (u.art, u.grunn, u.oppforing) is not distinct from (f.art, f.grunn, f.oppforing)
        )
        -- Dagen er tatt inn i en periode med innholdet uendret (kontrollert over).
        and not exists (
          select 1 from personal.oppforinger o
          join personal.statusseriedeler d on d.serie_id = o.serie and d.fra <= o.dato and (d.til is null or d.til >= o.dato)
          where o.medarbeider_id = f.medarbeider_id and o.dato = f.dato and o.status_id = d.status_id
            and not o.laast and o.aktivitet_rot is null
        )
        -- Et kantunntak som er trimmet: datoen ligger ikke lenger innenfor perioden
        -- unntaket hørte til, det vil si serien selv eller serien registreringene
        -- dens er slått inn i (ikke en annen serie hos medarbeideren, som en
        -- gjentakelse på andre ukedager).
        and exists (
          select 1 from personal.statusserier x
          where (x.id = f.serie_id or x.id in (
              select o.serie from pg_temp.konsolidering_rader r join personal.oppforinger o on o.id = r.id
              where r.serie = f.serie_id))
            and f.dato >= (select min(d.fra) from personal.statusseriedeler d where d.serie_id = x.id)
            and f.dato <= coalesce(personal.seriens_siste(x.id), 'infinity'::date)
        )
    ), 0),
    'nye_unntak', nullif((
      select count(*) from personal.statusserieunntak u join personal.statusserier x on x.id = u.serie_id
      where x.fagmiljo_id = konsolider_perioder.fagmiljo
        and not exists (
          select 1 from pg_temp.konsolidering_unntak f
          where f.medarbeider_id = x.medarbeider_id and f.dato = u.dato
            and (f.art, f.grunn, f.oppforing) is not distinct from (u.art, u.grunn, u.oppforing)
        )
    ), 0),
    'spor_borte', nullif((
      select count(*) from pg_temp.konsolidering_spor f
      where not exists (
        select 1 from personal.statusseriehistorikk h
        where (h.serie_id, h.revisjon, h.hendelse, h.dato, h.deler, h.unntak)
          is not distinct from (f.serie_id, f.revisjon, f.hendelse, f.dato, f.deler, f.unntak)
      )
    ), 0),
    'ubestemt_endret', nullif((
      select count(*) from (
        (select * from pg_temp.konsolidering_apne
         except all
         select d.serie_id, d.til, d.status_id, d.fra_min, d.til_min, d.merknad, d.regel
         from personal.statusseriedeler d where d.serie_id in (select a.serie_id from pg_temp.konsolidering_apne a))
        union all
        -- Nye deler foran den gamle starten er lov (perioden forlenget bakover).
        (select d.serie_id, d.til, d.status_id, d.fra_min, d.til_min, d.merknad, d.regel
         from personal.statusseriedeler d
         where d.serie_id in (select a.serie_id from pg_temp.konsolidering_apne a)
           and (d.til is null or d.til >= (
             select min(f.fra) from pg_temp.konsolidering_starter f where f.serie_id = d.serie_id))
         except all
         select * from pg_temp.konsolidering_apne)
      ) y
    ), 0),
    'kladd', case when personal.konsolidering_avtrykk_kladd(konsolider_perioder.fagmiljo) is distinct from kladd_for then 1 end,
    'publisert', case when personal.konsolidering_avtrykk_publisert(konsolider_perioder.fagmiljo) is distinct from publisert_for then 1 end
  ));

  -- En ny kjøring skal ikke endre noe (heller ikke revisjonene).
  spor_for := personal.konsolidering_avtrykk_serier(konsolider_perioder.fagmiljo);
  for m in
    select o.medarbeider_id, min(o.dato) as fra, max(o.dato) as til
    from personal.oppforinger o where o.fagmiljo_id = konsolider_perioder.fagmiljo
    group by o.medarbeider_id
    order by o.medarbeider_id
  loop
    omkjoring := omkjoring + personal.normaliser_perioder(konsolider_perioder.fagmiljo, m.medarbeider_id, m.fra, m.til);
  end loop;
  if omkjoring <> 0 or personal.konsolidering_avtrykk_serier(konsolider_perioder.fagmiljo) is distinct from spor_for then
    avvik := avvik || jsonb_build_object('omkjoring', omkjoring);
  end if;

  if avvik <> '{}'::jsonb then
    raise exception 'Konsolideringen av periodene i fagmiljøet % ville endret mer enn koblingen til seriene: %',
      konsolider_perioder.fagmiljo, avvik::text
      using errcode = 'P0001';
  end if;

  return jsonb_build_object(
    'endret', endret,
    'registreringer', (select count(*) from pg_temp.konsolidering_rader),
    'koblet', (
      select count(*) from pg_temp.konsolidering_rader f join personal.oppforinger o on o.id = f.id
      where o.serie is distinct from f.serie
    ),
    'brodager', (
      select count(*) from personal.oppforinger o
      where o.fagmiljo_id = konsolider_perioder.fagmiljo
        and not exists (select 1 from pg_temp.konsolidering_rader f where f.id = o.id)
    ),
    'unntak_trimmet', (
      select count(*) from pg_temp.konsolidering_unntak f
      where not exists (
        select 1 from personal.statusserieunntak u join personal.statusserier x on x.id = u.serie_id
        where x.medarbeider_id = f.medarbeider_id and u.dato = f.dato
      )
    ),
    'serier', (select count(*) from personal.statusserier x where x.fagmiljo_id = konsolider_perioder.fagmiljo)
  );
end;
$$;

-- Avtrykkene: én tekst for alt som skal stå uendret, så sammenligningen ikke
-- trenger enda en kopi.
create or replace function personal.konsolidering_avtrykk_kladd(fagmiljo uuid)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select md5(coalesce(string_agg(
    concat_ws('|', c.id, c.kladd_id, c.medarbeider_id, c.dato, c.status_id, c.fra_min, c.til_min, c.merknad, c.laast, c.erstatter, c.revisjon),
    ',' order by c.id), ''))
  from personal.kladdceller c
  where c.fagmiljo_id = konsolidering_avtrykk_kladd.fagmiljo;
$$;

create or replace function personal.konsolidering_avtrykk_publisert(fagmiljo uuid)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select md5(coalesce(string_agg(
    concat_ws('|', c.publisering_id, c.medarbeider_id, c.dato, c.foer, c.etter, c.etter_id, c.etter_revisjon, c.etter_fritak_revisjon),
    ',' order by c.publisering_id, c.medarbeider_id, c.dato), ''))
  from personal.publiseringsceller c
  join personal.medarbeidere m on m.id = c.medarbeider_id
  where m.fagmiljo_id = konsolidering_avtrykk_publisert.fagmiljo;
$$;

-- Seriene, delene, unntakene, revisjonssporet og koblingene med revisjonene:
-- uendret ved en ny kjøring.
create or replace function personal.konsolidering_avtrykk_serier(fagmiljo uuid)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select md5(concat_ws('#',
    (select string_agg(concat_ws('|', x.id, x.siste, x.materialisert_til, x.ryddet), ',' order by x.id)
     from personal.statusserier x where x.fagmiljo_id = konsolidering_avtrykk_serier.fagmiljo),
    (select string_agg(concat_ws('|', d.serie_id, d.fra, d.til, d.anker, d.status_id, d.fra_min, d.til_min, d.merknad, d.regel), ',' order by d.serie_id, d.fra)
     from personal.statusseriedeler d join personal.statusserier x on x.id = d.serie_id
     where x.fagmiljo_id = konsolidering_avtrykk_serier.fagmiljo),
    (select string_agg(concat_ws('|', u.serie_id, u.dato, u.art, u.grunn, u.oppforing), ',' order by u.serie_id, u.dato)
     from personal.statusserieunntak u join personal.statusserier x on x.id = u.serie_id
     where x.fagmiljo_id = konsolidering_avtrykk_serier.fagmiljo),
    (select string_agg(concat_ws('|', h.serie_id, h.revisjon), ',' order by h.serie_id, h.revisjon)
     from personal.statusseriehistorikk h join personal.statusserier x on x.id = h.serie_id
     where x.fagmiljo_id = konsolidering_avtrykk_serier.fagmiljo),
    (select string_agg(concat_ws('|', o.id, o.serie, o.revisjon), ',' order by o.id)
     from personal.oppforinger o where o.fagmiljo_id = konsolidering_avtrykk_serier.fagmiljo)
  ));
$$;

revoke all on function personal.konsolider_perioder(uuid) from public, anon, authenticated, service_role;
revoke all on function personal.konsolidering_avtrykk_kladd(uuid) from public, anon, authenticated, service_role;
revoke all on function personal.konsolidering_avtrykk_publisert(uuid) from public, anon, authenticated, service_role;
revoke all on function personal.konsolidering_avtrykk_serier(uuid) from public, anon, authenticated, service_role;

-- --- 2. Den gamle omgjøringen ------------------------------------------------------

drop function personal.gjor_om_til_perioder(uuid);

-- --- 3. Konsolideringen i hvert fagmiljø ---------------------------------------------

do $konsolider_perioder$
declare
  f record;
  sammendrag jsonb;
begin
  for f in
    select x.id from public.fagmiljoer x
    where intern.funksjonstilstand('personal-gjentakelser', x.id) in ('på', 'utprøving')
    order by x.id
  loop
    sammendrag := personal.konsolider_perioder(f.id);
    raise notice 'Periodene i fagmiljøet % er konsolidert: %', f.id, sammendrag::text;
  end loop;
end;
$konsolider_perioder$;
