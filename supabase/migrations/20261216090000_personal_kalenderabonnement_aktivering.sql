-- Personal: kalenderabonnementet for alle i OUS Klinisk farmakologi (#993,
-- docs/personal-kalenderabonnement.md §5).
--
-- Peder sa ja 16.12.2026 til å slå funksjonen på med anbefalingene i §5:
-- medarbeiderne kan sende egne vakter, statuser og aktiviteter til en
-- kalendertjeneste de selv velger, veiledningen anbefaler Outlook på
-- jobbkontoen, lenken får stå ett døgn i Vercels kjøringslogg, og behandlingen
-- føres i behandlingsoversikten og informasjonen til kollegene (§5.1). Prøven
-- med prøvekalenderen samme dag viste at Outlook på nett med OUS-kontoen
-- virker.
--
-- Migrasjonen fører inn godkjenningen for akkurat dette fagmiljøet og setter
-- bryteren til `på`, så alle aktive medlemmer som er medarbeidere i kalenderen,
-- kan lage et abonnement. Det gjøres med en migrasjon og ikke i appen fordi
-- godkjenninger bare føres inn slik, og agentene ikke har en konto i appen
-- (supabase/AGENTS.md).
--
-- Ingenting annet endres: ingen abonnementer lages, og kalenderen, de andre
-- bryterne og andre fagmiljøer, også Sandkasse, står som de er. Tilgangen
-- til innholdet er den samme som i kalenderen, og den prøves igjen ved hver
-- henting.
--
-- Bare i produksjonen: testdatabasen hopper over fila (`BARE_I_PRODUKSJON` i
-- src/__tests__/hjelp/migrasjonskjoring.ts), som pilotmigrasjonene.
-- `kalenderabonnementaktivering.test.ts` kjører den mot en egen testdatabase,
-- og brukerveiledningen (`kalenderguideData.ts`) kjører den i sitt syntetiske
-- laboratorium. Uten fagmiljøet, eller når kalenderen der ikke står på, gjør
-- den ingenting. Den endrer aldri en bryter for funksjonen som alt er satt, og
-- tåler å kjøres på nytt.
--
-- Tilbakeføring: bryteren `av` i appen (Administrasjon → Funksjoner). Alle
-- lenkene svarer da 404 med en gang, og abonnementene står til den slås på
-- igjen. Godkjenningen kan fjernes med en ny migrasjon når bryteren står av.
do $kalenderabonnement$
declare
  kf uuid;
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
  perform set_config('ousfar.tilgangsgrunn', '#993: kalenderabonnementet, Peders ja 16.12.2026', true);

  insert into public.funksjonsgodkjenninger (funksjon, fagmiljo_id, grunnlag)
  values (
    'personal-kalenderabonnement',
    kf,
    'Peders ja 16.12.2026 med anbefalingene i docs/personal-kalenderabonnement.md §5 (#993)'
  )
  on conflict do nothing;

  insert into public.funksjonsbrytere (funksjon, fagmiljo_id, tilstand)
  values ('personal-kalenderabonnement', kf, 'på')
  on conflict on constraint funksjonsbrytere_pkey do nothing;

  perform set_config('ousfar.tilgangsgrunn', '', true);
end;
$kalenderabonnement$;
