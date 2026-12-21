-- Forventede avslag gir 409/429, ikke 500 (#470).
--
-- PostgREST svarer med HTTP 500 på SQLSTATE i klassene 54 og 55. Funksjonene
-- under bruker `55000` (feil tilstand: arkivert gruppe, slettet melding, sak
-- som er endret) og `54000` (for fort i chatten) for vanlige avslag med en
-- melding til brukeren, så de så ut som serverfeil i loggene. Nå gir de
-- `PT409` og `PT429`, som PostgREST gjør til 409 og 429 (som
-- direktemeldingene, D5). Appen viser meldingen som før; den godtar begge
-- kodene.
--
-- Funksjonene skrives om fra sin gjeldende definisjon, så ingenting annet i
-- dem endres. Funksjonene som melder et brudd på en fast regel i databasen
-- (rekkevidden til en side eller et objekt, et fagmiljø som mangler), står
-- ikke på lista: der er en 500 riktig.
do $$
declare
  navn text;
  f record;
  foer text;
  etter text;
begin
  foreach navn in array array[
    'intern.kildesak_for_agent', 'intern.kontroller_redaktoransvar', 'intern.las_apen_ide',
    'intern.las_gruppe_for_samhandling', 'intern.las_gruppechat', 'intern.las_oppgave_for_endring',
    'intern.medlemskapsavslag', 'intern.opprettelsesavslag',
    'public.angre_oppgave_utfort', 'public.beslutt_fagsak', 'public.endre_gruppemelding', 'public.endre_nanomelding',
    'public.fjern_stilling', 'public.fjern_stillingskategori', 'public.frigi_oppgave', 'public.fullfor_oppgave',
    'public.gjenopprett_ide', 'public.gjor_om_til_gruppeoppgave', 'public.kildesak_avslutt_prove',
    'public.kildesak_brukervarsel', 'public.kildesak_faglig_sporsmal', 'public.kildesak_teknisk_konklusjon',
    'public.kildesak_tiltak', 'public.kontooperasjon_sett_rolle', 'public.merk_oppgave_utfort',
    'public.opphev_verktoysperre', 'public.reager_gruppemelding', 'public.send_gruppemelding',
    'public.send_nanomelding', 'public.ta_oppgaver', 'public.tildel_redaktoransvar'
  ] loop
    for f in
      select p.oid from pg_proc p join pg_namespace n on n.oid = p.pronamespace
      where n.nspname = split_part(navn, '.', 1) and p.proname = split_part(navn, '.', 2)
    loop
      foer := pg_get_functiondef(f.oid);
      etter := replace(replace(replace(foer,
        $q$errcode = '55000'$q$, $q$errcode = 'PT409'$q$),
        $q$errcode = '54000'$q$, $q$errcode = 'PT429'$q$),
        $q$array['55000',$q$, $q$array['PT409',$q$);
      if etter <> foer then
        execute etter;
      end if;
    end loop;
    -- Hver funksjon på lista skal ha hatt et avslag å skrive om; ellers er lista utdatert.
    if not exists (
      select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
      where n.nspname = split_part(navn, '.', 1) and p.proname = split_part(navn, '.', 2)
        and (p.prosrc like '%''PT409''%' or p.prosrc like '%''PT429''%')
    ) then
      raise exception 'Fant ikke avslaget som skulle skrives om i %.', navn;
    end if;
    if exists (
      select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
      where n.nspname = split_part(navn, '.', 1) and p.proname = split_part(navn, '.', 2)
        and (p.prosrc like '%''55000''%' or p.prosrc like '%''54000''%')
    ) then
      raise exception 'Et avslag i % ble ikke skrevet om.', navn;
    end if;
  end loop;
end;
$$;
