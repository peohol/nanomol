-- Personal: ferieplanleggingen til utprøving i Sandkasse (#1041, etappe A
-- #1042, docs/personal.md §6.6).
--
-- Sandkasse er testmiljøet (#598). Her får funksjonen `personal-ferie`
-- `utprøving`, slik at systemarkitekter som selv er medlemmer, kan prøve den
-- med de syntetiske medarbeiderne («Vis som»), og oppsettet får en ny versjon
-- fra i dag med ferieplanleggingen slik OUS Klinisk farmakologi skal ha den
-- (`withVacationPlanning` i ferie.ts; testen holder dem like): Ønske om fri
-- blir Ferie, GAT-henvisningen ved endring av godkjent ferie, og
-- stillingsgruppene LIS og overleger med sårbar under 3 og svært sårbar under
-- 2. Ingen godkjenning opprettes, så alle virkelige fagmiljøer, også OUS
-- Klinisk farmakologi, står av til Peder godkjenner den der (etappe H).
--
-- Uten et aktivt Sandkasse merket som testmiljø gjør den ingenting, slik den
-- gjør i en ny database; ferietestene kjører den mot et syntetisk Sandkasse.
-- Den tåler å kjøres på nytt: den slår aldri på en funksjon noen har satt til
-- noe annet enn `av`, og et oppsett som alt har ferieplanleggingen, står.
--
-- Tilbakeføring: slå av funksjonen i Sandkasse i appen (Administrasjon →
-- Funksjoner); oppsettet kan stå.

do $ferie$
declare
  sandkasse uuid;
  forrige personal.oppsett;
  regler jsonb;
  feil text[];
  lis uuid;
  overlege uuid;
  grupper jsonb;
begin
  select f.id into sandkasse from public.fagmiljoer f
  where f.nokkel = 'sandkasse' and f.status = 'aktiv' and f.testmiljo and not f.standard;
  if sandkasse is null then
    return;
  end if;
  perform set_config('ousfar.tilgangsgrunn', '#1041: Sandkasse til utprøving av ferieplanleggingen med syntetiske medarbeidere', true);

  insert into public.funksjonsbrytere (funksjon, fagmiljo_id, tilstand)
  values ('personal-ferie', sandkasse, 'utprøving')
  on conflict on constraint funksjonsbrytere_pkey do update set tilstand = excluded.tilstand, endret_kl = now()
  where public.funksjonsbrytere.tilstand = 'av';

  forrige := personal.gjeldende_oppsett(sandkasse);
  if forrige.versjon is null or forrige.regler ? 'vacation'
     or not exists (select 1 from jsonb_array_elements(forrige.regler -> 'statuses') s where s ->> 'id' = 'onske-fri')
     or not exists (select 1 from jsonb_array_elements(forrige.regler -> 'statuses') s where s ->> 'id' = 'ferie') then
    return;
  end if;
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
  if jsonb_array_length(grupper) > 0 then
    regler := regler || jsonb_build_object('staffingLevels', jsonb_build_object('groups', grupper));
  end if;
  feil := personal.oppsettfeil(regler);
  if cardinality(feil) > 0 then
    raise exception 'Oppsettet i Sandkasse kan ikke få ferieplanleggingen: %', array_to_string(feil, ' ') using errcode = '22023';
  end if;
  insert into personal.oppsett (fagmiljo_id, versjon, gjelder_fra, tidssone, arbeidsaar_start, skjul_helg, regler)
  values (sandkasse, forrige.versjon + 1, greatest(personal.i_dag(sandkasse), forrige.gjelder_fra), forrige.tidssone,
    forrige.arbeidsaar_start, forrige.skjul_helg, regler);
end
$ferie$;
