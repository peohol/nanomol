-- En registrering ferieflyten gir tilbake, hører til gjentakelsen den ble tatt ut av
-- (#1145, funnet av forløpssimulatoren i revisjonen #1072; docs/personal.md §6.6).
--
-- Før: når et vedtak ble omgjort til «Ikke vurdert», fikk registreringene
-- statusen tilbake som løse registreringer. Var de forekomster av en
-- gjentakelse da vedtaket ble fattet (et ønske som gjentas hver uke, eller en
-- periode som siden er endret som en gjentakelse), sto datoene igjen som
-- unntak der, og normaliseringen laget en ny periode av de løse
-- registreringene oppå den gamle delen. Ønsket sto to steder: i den nye
-- perioden, og i gjentakelsen med et unntak på hver dato.
--
-- Nå: når ferieflyten (`personal.skriv_kalender_internt`: bekreftelsen,
-- omgjøringen og gjenopprettingen etter en sak) har skrevet en registrering
-- som er lik forekomsten en gjentakelse ville hatt den datoen, og datoen er
-- et unntak der fordi forekomsten ble endret eller fjernet, knyttes
-- registreringen til gjentakelsen igjen og unntaket fjernes. Det er den samme
-- regelen som «Knytt til gjentakelsen igjen» (`personal_gjenopprett_serieforekomst`),
-- gjort av flyten selv, før periodene normaliseres. En vanlig periode
-- (alle delene daglige) styres som før av normaliseringen alene.
--
-- Eksisterende rader røres ikke: i produksjonen er ingen periode endret som
-- en gjentakelse og siden omgjort (ferieplanleggingen er ny). Tilbakeføring:
-- en ny migrasjon som setter `personal.skriv_kalender_internt` tilbake til
-- `20261218100000_personal_ferie_grunnmur.sql` og fjerner hjelperen.

-- Knytter registreringene i `endringer` (registreringsformen: medarbeider,
-- dato og status) til gjentakelsen de er lik en forekomst av, der datoen er
-- et unntak av arten `endret` eller `slettet`. Bare løse registreringer, og
-- bare gjentakelser som ikke er perioder (dem styrer
-- `personal.normaliser_perioder_kjerne`). En gjentakelse en annen transaksjon
-- holder, hoppes over uten å vente, som i normaliseringen.
create function personal.knytt_til_gjentakelser(fagmiljo uuid, endringer jsonb)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  forrige_operasjon constant text := coalesce(current_setting('personal.serieoperasjon', true), '');
  regler constant jsonb := (personal.gjeldende_oppsett(knytt_til_gjentakelser.fagmiljo)).regler;
  r record;
begin
  for r in
    select o.id as oppforing, o.dato, u.serie_id as serie
    from jsonb_array_elements(knytt_til_gjentakelser.endringer) x
    join personal.oppforinger o
      on o.medarbeider_id = (x ->> 'medarbeider')::uuid and o.dato = (x ->> 'dato')::date and o.status_id = x ->> 'status'
    join personal.statusserier s on s.medarbeider_id = o.medarbeider_id and s.fagmiljo_id = knytt_til_gjentakelser.fagmiljo
    join personal.statusserieunntak u on u.serie_id = s.id and u.dato = o.dato and u.art in ('endret', 'slettet')
    where o.serie is null and o.aktivitet_rot is null
    order by o.dato, o.id, u.kl desc, s.id
  loop
    -- Registreringen er fortsatt løs, og er lik forekomsten gjentakelsen ville hatt den datoen.
    continue when not exists (
      select 1 from personal.oppforinger o
      join personal.seriedatoer(r.serie, r.dato, r.dato) t
        on (t.status_id, t.fra_min, t.til_min, t.merknad) is not distinct from (o.status_id, o.fra_min, o.til_min, o.merknad)
      where o.id = r.oppforing and o.serie is null);
    continue when exists (select 1 from personal.oppforinger o where o.serie = r.serie and o.dato = r.dato);
    continue when personal.periodeform(r.serie, regler) is not null;
    perform 1 from personal.statusserier y where y.id = r.serie for no key update skip locked;
    continue when not found;
    delete from personal.statusserieunntak u where u.serie_id = r.serie and u.dato = r.dato and u.art in ('endret', 'slettet');
    continue when not found;
    perform set_config('personal.serieoperasjon', 'ja', true);
    update personal.oppforinger o set serie = r.serie where o.id = r.oppforing;
    perform set_config('personal.serieoperasjon', forrige_operasjon, true);
    perform personal.ny_serierevisjon(r.serie, 'gjenopprettet', r.dato);
  end loop;
end;
$$;

revoke all on function personal.knytt_til_gjentakelser(uuid, jsonb) from public, anon, authenticated, service_role;

-- Som i `20261218100000_personal_ferie_grunnmur.sql`, med tillegget merket #1145.
create or replace function personal.skriv_kalender_internt(fagmiljo uuid, endringer jsonb)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  k uuid;
  p record;
begin
  if coalesce(jsonb_array_length(endringer), 0) = 0 then
    return;
  end if;
  perform personal.krev_ulike_endringer(endringer);
  perform personal.las_oppsett(skriv_kalender_internt.fagmiljo);
  perform personal.las_dag(skriv_kalender_internt.fagmiljo, s.d)
  from (select distinct (x ->> 'dato')::date as d from jsonb_array_elements(endringer) x order by 1) s;
  select c.kladd_id into k from personal.kladdceller c
  join jsonb_array_elements(endringer) x on c.medarbeider_id = (x ->> 'medarbeider')::uuid and c.dato = (x ->> 'dato')::date
  where c.fagmiljo_id = skriv_kalender_internt.fagmiljo
  limit 1;
  if k is not null then
    perform personal.las_kladd(skriv_kalender_internt.fagmiljo);
  end if;
  perform personal.skriv_kalender_rader(skriv_kalender_internt.fagmiljo, endringer);
  if k is not null then
    delete from personal.kladdceller c using jsonb_array_elements(endringer) x
    where c.kladd_id = k and c.medarbeider_id = (x ->> 'medarbeider')::uuid and c.dato = (x ->> 'dato')::date
      and personal.i_konflikt(c);
    if found then
      perform personal.etter_kladdendring(k);
    end if;
  end if;
  -- #1145: det flyten gir tilbake, hører til gjentakelsen det ble tatt ut av. Før normaliseringen,
  -- som ellers lager en ny periode av de løse registreringene.
  perform personal.knytt_til_gjentakelser(skriv_kalender_internt.fagmiljo, endringer);
  for p in
    select (x ->> 'medarbeider')::uuid as medarbeider, min((x ->> 'dato')::date) as fra, max((x ->> 'dato')::date) as til
    from jsonb_array_elements(endringer) x
    group by 1
    order by 1
  loop
    perform personal.normaliser_perioder_kjerne(skriv_kalender_internt.fagmiljo, p.medarbeider, p.fra, p.til);
  end loop;
end;
$$;
