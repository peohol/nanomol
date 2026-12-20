-- Personal: to interne funksjoner uten kall fjernes (#1114, A5-11 i
-- kvalitetsrevisjonen #1072).
--
-- Ingen data berøres. Begge ligger i skjemaet `personal`, som ikke er åpent
-- gjennom API-et, og ingen rolle har rett til å kjøre dem, så ingen
-- appversjon kan ha kalt dem. Ingen funksjon, utløser, policy, visning,
-- vilkår, standardverdi eller planlagt jobb viser til dem (kontrollert mot
-- katalogen i en database bygd av migrasjonene). Definisjonene står i
-- migrasjonene der de ble laget, og kan hentes derfra.
--
-- 1. `personal.skriv_kalender(uuid, jsonb)`: den første skriveren bak
--    `personal_endre_kalender`. Fra #1028 og #1041 går alle skrivestiene
--    gjennom `personal.skriv_kalender_rader` (kalenderen, kladden) eller
--    `personal.skriv_kalender_internt` (ferievedtakene).
-- 2. `personal.krev_segmentmyndighet(personal.aktivitetsserier)`: myndigheten
--    over en del av en aktivitetsserie. Den ble laget i #701, men aldri kalt:
--    aktivitetsfunksjonene spør `personal.aktivitetsmyndighet` selv.
--
-- Står med vilje: `personal.fordelingsgrenser()` (kalles av oppsettskontrollen
-- `personal.oppsettfeil_1028`) og `personal.konsolider_perioder(uuid)` (for
-- migrasjonene og prøvene, docs/personal-database.md).

drop function personal.skriv_kalender(uuid, jsonb);
drop function personal.krev_segmentmyndighet(personal.aktivitetsserier);
