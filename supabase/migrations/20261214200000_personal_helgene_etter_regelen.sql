-- Personal: helgene i kalenderen som står, etter den nye regelen for
-- sammenslåing over fridager (#953, oppfølging av #951; docs/personal-aktiviteter.md
-- §14.1).
--
-- Før #951 ble like statuser på hver side av en helg alltid slått sammen, og
-- helgen ble skrevet inn i perioden. Peder 14.12.2026: ingen har faktiske
-- statuser i helgene, så en registrering på en lørdag eller søndag fjernes når
-- ikke de to dagene før helgen (torsdag og fredag) og de to etter (mandag og
-- tirsdag) har den samme statusen. Bare der periodene går over fridagene
-- (`periodsBridgeDaysOff`), og ikke en låst registrering eller en fra en
-- aktivitet.
--
-- En periode (serie) som mister en helg, deles der: dagene etter den første
-- fjernede helgen løsrives fra serien, og normaliseringen
-- (`personal.normaliser_perioder_kjerne`) gjør dem til perioder etter den nye
-- regelen. Innholdet i de andre registreringene endres ikke.
--
-- Kontrollene (avbryter med P0001, så ingenting er endret): en periode uten
-- slutt mister ingen helg; registreringene som står, har det samme innholdet;
-- nye registreringer står bare på fridager; ingen helg som skal fjernes, står
-- igjen; normaliseringen er ferdig (en ny kjøring endrer ingenting).
--
-- Tilbakeføring: ingen; registreringene som er fjernet, er helgedager uten
-- egen betydning (bestillingen).

do $helger$
declare
  r record;
  n integer;
  avvik text[] := '{}';
begin
  create temp table helg_fjern on commit drop as
  select o.id, o.fagmiljo_id, o.medarbeider_id, o.dato, o.status_id, o.serie
  from personal.oppforinger o
  cross join lateral (select o.dato - (extract(isodow from o.dato)::integer - 6) as lordag) h
  where extract(isodow from o.dato) in (6, 7)
    and not o.laast and o.aktivitet_rot is null
    and coalesce(((personal.gjeldende_oppsett(o.fagmiljo_id)).regler -> 'periodsBridgeDaysOff') = 'true'::jsonb, false)
    and (select count(*) from personal.oppforinger x
         where x.medarbeider_id = o.medarbeider_id and x.status_id = o.status_id
           and x.dato in (h.lordag - 2, h.lordag - 1, h.lordag + 2, h.lordag + 3)) < 4;

  -- Seriene som mister en helg, og tidsrommet de dekket.
  create temp table helg_serier on commit drop as
  select f.serie, f.fagmiljo_id, f.medarbeider_id, min(f.dato) as forste_helg,
    (select min(o.dato) from personal.oppforinger o where o.serie = f.serie) as fra,
    (select max(o.dato) from personal.oppforinger o where o.serie = f.serie) as til
  from helg_fjern f where f.serie is not null
  group by f.serie, f.fagmiljo_id, f.medarbeider_id;

  if exists (select 1 from helg_serier s join personal.statusserier x on x.id = s.serie where x.siste is null) then
    raise exception 'En periode uten slutt ville miste en helg.' using errcode = 'P0001';
  end if;

  -- Registreringene som skal stå, slik de er nå.
  create temp table helg_for on commit drop as
  select o.id, o.medarbeider_id, o.dato, o.status_id, o.fra_min, o.til_min, o.merknad
  from personal.oppforinger o
  where o.medarbeider_id in (select f.medarbeider_id from helg_fjern f)
    and o.id not in (select f.id from helg_fjern f);

  -- Som en serieoperasjon: helgene som fjernes, blir ikke unntak i perioden (som ville bundet dagene sammen igjen).
  perform set_config('personal.serieoperasjon', 'ja', true);
  -- Dagene etter den første fjernede helgen løsrives, så normaliseringen ikke binder dem til serien over helgen.
  update personal.oppforinger o set serie = null
  from helg_serier s
  where o.serie = s.serie and o.dato > s.forste_helg and o.id not in (select f.id from helg_fjern f);

  delete from personal.oppforinger o where o.id in (select f.id from helg_fjern f);
  perform set_config('personal.serieoperasjon', '', true);

  for r in
    select x.fagmiljo_id, x.medarbeider_id, min(x.fra) - 1 as fra, max(x.til) + 1 as til
    from (
      select s.fagmiljo_id, s.medarbeider_id, s.fra, s.til from helg_serier s
      union all
      select f.fagmiljo_id, f.medarbeider_id, f.dato, f.dato from helg_fjern f
    ) x
    group by x.fagmiljo_id, x.medarbeider_id
    order by x.fagmiljo_id, x.medarbeider_id
  loop
    perform personal.normaliser_perioder_kjerne(r.fagmiljo_id, r.medarbeider_id, r.fra, r.til);
  end loop;

  -- Kontrollene.
  select count(*) into n from helg_for b
  where not exists (
    select 1 from personal.oppforinger o
    where o.id = b.id and o.dato = b.dato and o.status_id = b.status_id
      and o.fra_min is not distinct from b.fra_min and o.til_min is not distinct from b.til_min
      and o.merknad is not distinct from b.merknad);
  if n > 0 then
    avvik := avvik || format('%s registreringer endret eller borte', n);
  end if;
  select count(*) into n from personal.oppforinger o
  where o.medarbeider_id in (select f.medarbeider_id from helg_fjern f)
    and o.id not in (select b.id from helg_for b)
    and not personal.er_brodag(o.fagmiljo_id, true, o.dato);
  if n > 0 then
    avvik := avvik || format('%s nye registreringer på arbeidsdager', n);
  end if;
  select count(*) into n from personal.oppforinger o
  cross join lateral (select o.dato - (extract(isodow from o.dato)::integer - 6) as lordag) h
  where o.medarbeider_id in (select f.medarbeider_id from helg_fjern f)
    and extract(isodow from o.dato) in (6, 7) and not o.laast and o.aktivitet_rot is null
    and (select count(*) from personal.oppforinger x
         where x.medarbeider_id = o.medarbeider_id and x.status_id = o.status_id
           and x.dato in (h.lordag - 2, h.lordag - 1, h.lordag + 2, h.lordag + 3)) < 4;
  if n > 0 then
    avvik := avvik || format('%s helgedager uten to like dager på hver side står igjen', n);
  end if;
  for r in
    select x.fagmiljo_id, x.medarbeider_id, min(x.fra) - 1 as fra, max(x.til) + 1 as til
    from (
      select s.fagmiljo_id, s.medarbeider_id, s.fra, s.til from helg_serier s
      union all
      select f.fagmiljo_id, f.medarbeider_id, f.dato, f.dato from helg_fjern f
    ) x
    group by x.fagmiljo_id, x.medarbeider_id
  loop
    n := (personal.normaliser_perioder_kjerne(r.fagmiljo_id, r.medarbeider_id, r.fra, r.til) ->> 'antall')::integer;
    if n > 0 then
      avvik := avvik || format('normaliseringen endret %s til ved en ny kjøring', n);
    end if;
  end loop;
  if cardinality(avvik) > 0 then
    raise exception 'Helgene ble ikke ryddet: %', array_to_string(avvik, '; ') using errcode = 'P0001';
  end if;

  raise notice 'Helgene etter regelen (#951): % registreringer fjernet, % perioder delt eller kortet inn.',
    (select count(*) from helg_fjern), (select count(*) from helg_serier);
end;
$helger$;
