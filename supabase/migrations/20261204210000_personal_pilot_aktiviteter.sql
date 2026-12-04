-- Personal: gjentakende statuser og felles aktiviteter i den skjermede piloten
-- i OUS Klinisk farmakologi, trinn A (#690, #701, docs/personal-pilot.md
-- §1.11 og §2.3, docs/personal-aktiviteter.md §9.1).
--
-- Peder vedtok 4.12.2026, etter at ledelsen hadde gitt grønt lys også for det
-- utvidede behandlingsomfanget, å ta begge funksjonene i bruk i trinn A
-- (personal.md §3.4). Migrasjonen
--
-- 1. fører inn godkjenningen for akkurat dette fagmiljøet for
--    `personal-gjentakelser` og `personal-aktiviteter` (K-SKJ-6, K-SKJ-10);
-- 2. setter begge til `utprøving`, som `personal` står: bare systemarkitekter
--    som selv er aktive medlemmer av fagmiljøet, har dem, med sin lokale rolle
--    der, og serveren krever både `personal` og funksjonen i hver funksjon
--    (§9.1). Øvrige ansatte ser ingen spor (K-SKJ-2).
--
-- Ingenting kopieres fra Sandkasse: ingen aktiviteter, serier eller
-- kategorier. Kategoriene legges inn første gang noen oppretter en aktivitet
-- (`personal.sikre_kategorier`). Kalenderens oppsett, medarbeidere og
-- registreringer endres ikke, og heller ikke bryteren og godkjenningen for
-- `personal`. Andre fagmiljøer, gruppene og fortolkningen berøres ikke.
--
-- Trinn B (`på` for alle) krever Peders nye, uttrykkelige ja og settes i appen;
-- ingenting her gjør det.
--
-- Bare i produksjonen: testdatabasen hopper over fila (`BARE_I_PRODUKSJON` i
-- src/__tests__/hjelp/migrasjonskjoring.ts), fordi standardfagmiljøet der er
-- fagmiljø A i nesten alle testene. `personalpilot.test.ts` kjører den mot en
-- egen testdatabase. Uten fagmiljøet gjør den ingenting. Den tåler å kjøres på
-- nytt, endrer aldri en bryter som ikke står av, og slår ingenting på der
-- `personal` står av.
--
-- Tilbakeføring: slå funksjonene av i appen (Administrasjon → Funksjoner),
-- hver for seg. Ingenting slettes, og alt er tilbake når de slås på igjen.
-- Godkjenningene kan fjernes med en ny migrasjon når bryterne står av.
do $pilot_akt$
declare
  kf uuid;
begin
  select f.id into kf from public.fagmiljoer f
  where f.nokkel = 'ous-klinisk-farmakologi' and f.status = 'aktiv' and not f.testmiljo;
  if kf is null then
    return;
  end if;
  -- Piloten for kalenderen må stå (trinn A eller senere); ellers ingenting.
  if not exists (
    select 1 from public.funksjonsbrytere b
    where b.funksjon = 'personal' and b.fagmiljo_id = kf and b.tilstand <> 'av'
  ) then
    return;
  end if;
  perform set_config('ousfar.tilgangsgrunn', '#690/#701: gjentakelser og felles aktiviteter i trinn A, Peders vedtak 4.12.2026 etter ledelsens grønne lys', true);

  insert into public.funksjonsgodkjenninger (funksjon, fagmiljo_id, grunnlag)
  select f, kf, 'Trinn A, skjermet pilot: Peders vedtak 4.12.2026 etter ledelsens grønne lys for det utvidede behandlingsomfanget (#690, #701, docs/personal-pilot.md §1.11)'
  from unnest(array['personal-gjentakelser', 'personal-aktiviteter']) f
  on conflict do nothing;

  insert into public.funksjonsbrytere (funksjon, fagmiljo_id, tilstand)
  select f, kf, 'utprøving'
  from unnest(array['personal-gjentakelser', 'personal-aktiviteter']) f
  on conflict on constraint funksjonsbrytere_pkey do update set tilstand = excluded.tilstand, endret_kl = now()
  where public.funksjonsbrytere.tilstand = 'av';
end;
$pilot_akt$;
