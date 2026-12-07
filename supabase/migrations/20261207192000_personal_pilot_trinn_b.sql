-- Personal: trinn B i OUS Klinisk farmakologi, ordinær tilgjengelighet (#690,
-- docs/personal-pilot.md §2.4, B21 i docs/personal.md §8.12).
--
-- Forutsetningene i §2.4 er oppfylt 7.12.2026: produktaksepten av #752,
-- planen for automatisk sletting (#754), avtalene med leverandørene (#763) og
-- Peders ja til trinn B (gitt på forhånd 7.12.2026, gjeldende fra samme dag).
-- Migrasjonen setter de tre personalfunksjonene i akkurat dette fagmiljøet fra
-- `utprøving` til `på`, i rekkefølgen §2.4 krever: først kalenderen
-- (`personal`), så gjentakende statuser og felles aktiviteter, hver med
-- begrunnelsen «Trinn B, Peders ja 7.12.2026» i tilgangsloggen.
--
-- Det gjøres med en migrasjon og ikke i appen fordi agentene ikke har en
-- konto i appen og data i produksjonen bare endres med en migrasjon
-- (supabase/AGENTS.md). Endringen blir dermed kontrollert som resten av PR-en,
-- og den kommer samtidig med føringen i endringsloggen for alle.
--
-- Ingenting annet endres: godkjenningene, oppsettet, medarbeiderne,
-- registreringene, gjentakelsene, aktivitetene og loggene står som de er, og
-- tilgangsreglene er de samme (rollene, vaktfritaket, målgruppene og
-- skillet mellom fagmiljøene håndheves på serveren som før). Andre fagmiljøer,
-- Sandkasse, gruppene og fortolkningen berøres ikke.
--
-- Bare i produksjonen: testdatabasen hopper over fila (`BARE_I_PRODUKSJON` i
-- src/__tests__/hjelp/migrasjonskjoring.ts), som de andre pilotmigrasjonene.
-- `personalpilottrinnb.test.ts` kjører den mot en egen testdatabase. Den
-- endrer bare en bryter som står på `utprøving`, aldri en som er slått av
-- eller alt står på, og en funksjon bare når kalenderen står på. Den tåler å
-- kjøres på nytt.
--
-- Tilbakeføring: bryterne tilbake til `utprøving` (piloten) eller `av` i
-- appen (Administrasjon → Funksjoner). Ingenting slettes.
do $trinn_b$
declare
  kf uuid;
  neste text;
begin
  select f.id into kf from public.fagmiljoer f
  where f.nokkel = 'ous-klinisk-farmakologi' and f.status = 'aktiv' and not f.testmiljo;
  if kf is null then
    return;
  end if;
  perform set_config('ousfar.tilgangsgrunn', 'Trinn B, Peders ja 7.12.2026', true);

  foreach neste in array array['personal', 'personal-gjentakelser', 'personal-aktiviteter'] loop
    update public.funksjonsbrytere b
    set tilstand = 'på', endret_kl = now(), endret_av = null
    where b.funksjon = neste
      and b.fagmiljo_id = kf
      and b.tilstand = 'utprøving'
      and exists (
        select 1 from public.funksjonsbrytere k
        where k.funksjon = 'personal' and k.fagmiljo_id = kf
          and (k.tilstand = 'på' or b.funksjon = 'personal')
      );
  end loop;

  perform set_config('ousfar.tilgangsgrunn', '', true);
end;
$trinn_b$;
