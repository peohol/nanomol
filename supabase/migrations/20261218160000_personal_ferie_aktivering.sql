-- Personal: ferieplanleggingen slått på i OUS Klinisk farmakologi (#1041,
-- docs/personal.md §6.6, docs/personal-pilot.md §1.12).
--
-- Peder valgte 18.12.2026 å ta ferieplanleggingen i bruk i OUS Klinisk
-- farmakologi med en gang, etter at alle etappene (A–H) var kontrollert og
-- slått sammen. Valget forutsetter at ledelsen har godkjent den nye
-- behandlingen (§1.12), slik det ble gjort for aktivitetene 4.12.2026.
--
-- Migrasjonen
--
-- 1. gir oppsettet en ny versjon fra i dag med ferieplanleggingen slik
--    Sandkasse har den (`withVacationPlanning` i ferie.ts; testen holder dem
--    like): Ønske om fri blir Ferie, GAT-henvisningen ved endring av godkjent
--    ferie, og stillingsgruppene LIS og overleger med sårbar under 3 og svært
--    sårbar under 2. Har oppsettet alt ferieplanleggingen, eller mangler det
--    statusene, står det; da settes det i fanen Regler.
-- 2. fører inn godkjenningen for akkurat dette fagmiljøet og setter
--    funksjonen `personal-ferie` til `på`, så den lokale administratoren kan
--    peke ut ferieansvarlige, og medarbeidere får haken, bannerne og
--    spørsmålet ved endring av godkjent ferie.
--
-- Ingen ferieansvarlige pekes ut: det gjør den lokale administratoren i
-- fanen Medarbeidere. Ingen registreringer endres, og ingen vurderinger
-- finnes før noen gjør dem. Andre fagmiljøer, også Sandkasse, berøres ikke.
--
-- Bare i produksjonen: testdatabasen hopper over fila (`BARE_I_PRODUKSJON` i
-- src/__tests__/hjelp/migrasjonskjoring.ts), som de andre pilotmigrasjonene.
-- `ferieaktivering.test.ts` kjører den mot en egen testdatabase. Uten
-- fagmiljøet, eller når kalenderen der ikke står på, gjør den ingenting. Den
-- endrer aldri en bryter for funksjonen som alt er satt, og tåler å kjøres på
-- nytt.
--
-- Tilbakeføring: bryteren `av` i appen (Administrasjon → Funksjoner). Fanen,
-- hakene, bannerne og bemanningen forsvinner da med en gang; vurderingene,
-- vedtakene og godkjent ferie står til den slås på igjen. Oppsettet kan stå.
do $ferie_aktivering$
declare
  kf uuid;
  forrige personal.oppsett;
  regler jsonb;
  feil text[];
  lis uuid;
  overlege uuid;
  grupper jsonb;
begin
  select f.id into kf from public.fagmiljoer f
  where f.nokkel = 'ous-klinisk-farmakologi' and f.status = 'aktiv' and not f.testmiljo;
  if kf is null then
    return;
  end if;
  -- Bare når kalenderen er i ordinær bruk (trinn B).
  if not exists (
    select 1 from public.funksjonsbrytere b
    where b.funksjon = 'personal' and b.fagmiljo_id = kf and b.tilstand = 'på'
  ) then
    return;
  end if;
  perform set_config('ousfar.tilgangsgrunn', '#1041: ferieplanleggingen, Peders valg 18.12.2026', true);

  -- 1. Oppsettet først, så funksjonen aldri står på uten det når det kan få det.
  forrige := personal.gjeldende_oppsett(kf);
  if forrige.versjon is not null and not forrige.regler ? 'vacation'
     and exists (select 1 from jsonb_array_elements(forrige.regler -> 'statuses') s where s ->> 'id' = 'onske-fri')
     and exists (select 1 from jsonb_array_elements(forrige.regler -> 'statuses') s where s ->> 'id' = 'ferie') then
    -- Som PILOT_STAFFING_LEVELS i ferie.ts, med stillingene i appen.
    select s.id into lis from public.stillinger s where lower(s.navn) = 'lis';
    select s.id into overlege from public.stillinger s where lower(s.navn) = 'overlege';
    grupper := coalesce((
      select jsonb_agg(jsonb_build_object('id', g.id, 'name', g.navn, 'categories', jsonb_build_array(g.stilling), 'vulnerableBelow', 3, 'criticalBelow', 2) order by g.nr)
      from (values (1, 'lis', 'LIS', lis), (2, 'overleger', 'Overleger', overlege)) g (nr, id, navn, stilling)
      where g.stilling is not null
    ), '[]'::jsonb);
    regler := forrige.regler || jsonb_build_object('vacation', jsonb_build_object(
      'wishStatus', 'onske-fri', 'vacationStatus', 'ferie',
      'changeNotice', 'Du må informere leder og sørge for at endringen også registreres i GAT.'));
    if jsonb_array_length(grupper) > 0 and not forrige.regler ? 'staffingLevels' then
      regler := regler || jsonb_build_object('staffingLevels', jsonb_build_object('groups', grupper));
    end if;
    feil := personal.oppsettfeil(regler);
    if cardinality(feil) > 0 then
      raise exception 'Oppsettet i OUS Klinisk farmakologi kan ikke få ferieplanleggingen: %', array_to_string(feil, ' ') using errcode = '22023';
    end if;
    insert into personal.oppsett (fagmiljo_id, versjon, gjelder_fra, tidssone, arbeidsaar_start, skjul_helg, regler)
    values (kf, forrige.versjon + 1, greatest(personal.i_dag(kf), forrige.gjelder_fra), forrige.tidssone,
      forrige.arbeidsaar_start, forrige.skjul_helg, regler);
  end if;

  -- 2. Godkjenningen og bryteren.
  insert into public.funksjonsgodkjenninger (funksjon, fagmiljo_id, grunnlag)
  values (
    'personal-ferie',
    kf,
    'Peders valg 18.12.2026 om å ta ferieplanleggingen i bruk etter ledelsens godkjenning av behandlingen (#1041, docs/personal-pilot.md §1.12)'
  )
  on conflict do nothing;

  insert into public.funksjonsbrytere (funksjon, fagmiljo_id, tilstand)
  values ('personal-ferie', kf, 'på')
  on conflict on constraint funksjonsbrytere_pkey do nothing;

  perform set_config('ousfar.tilgangsgrunn', '', true);
end;
$ferie_aktivering$;
