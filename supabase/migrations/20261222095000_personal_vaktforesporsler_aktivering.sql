-- Personal: «Gi bort vakten» og «Bytt vakt» slått på i OUS Klinisk
-- farmakologi (#1242, docs/personal.md §6.7, docs/personal-pilot.md §1.13).
--
-- Peder bestilte 22.12.2026 at funksjonen slås på der, etter å ha prøvd den i
-- Sandkasse. Migrasjonen fører inn godkjenningen for akkurat dette
-- fagmiljøet og setter `personal-vaktforesporsler` til `på`, så alle aktive
-- medlemmer som er medarbeidere i kalenderen, kan gi bort og bytte egne,
-- publiserte vakter. Det gjøres med en migrasjon og ikke i appen fordi
-- godkjenninger bare føres inn slik (supabase/AGENTS.md).
--
-- Ingenting annet endres: ingen forespørsler lages, og vaktplanen, oppsettet
-- (Ferie, Avspasering og Borte skjermer alt, 20261221150300), de andre
-- bryterne og andre fagmiljøer, også Sandkasse, står som de er.
--
-- Bare i produksjonen: testdatabasen hopper over fila (`BARE_I_PRODUKSJON` i
-- src/__tests__/hjelp/migrasjonskjoring.ts), som de andre pilotmigrasjonene.
-- `vaktforesporselaktivering.test.ts` kjører den mot en egen testdatabase.
-- Uten fagmiljøet, eller når kalenderen der ikke står på, gjør den ingenting.
-- Den endrer aldri en bryter for funksjonen som alt er satt, og tåler å
-- kjøres på nytt.
--
-- Tilbakeføring: bryteren `av` i appen (Administrasjon → Funksjoner).
-- Knappene, banneret og vinduet forsvinner da med en gang. Vakter som alt er
-- overtatt eller byttet, står.
do $vaktforesporsler$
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
  perform set_config('ousfar.tilgangsgrunn', '#1242: vaktforespørslene, Peders ja 22.12.2026', true);

  insert into public.funksjonsgodkjenninger (funksjon, fagmiljo_id, grunnlag)
  values (
    'personal-vaktforesporsler',
    kf,
    'Peders ja 22.12.2026 etter prøving i Sandkasse (#1242, docs/personal-pilot.md §1.13)'
  )
  on conflict do nothing;

  insert into public.funksjonsbrytere (funksjon, fagmiljo_id, tilstand)
  values ('personal-vaktforesporsler', kf, 'på')
  on conflict on constraint funksjonsbrytere_pkey do nothing;

  perform set_config('ousfar.tilgangsgrunn', '', true);
end;
$vaktforesporsler$;
