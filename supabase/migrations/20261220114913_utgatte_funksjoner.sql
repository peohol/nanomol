-- Utgåtte og ubrukte funksjoner fjernes (#1082, opprydding etappe 3).
--
-- Ingen data berøres: bare funksjoner som verken appen, API-ene,
-- edge-funksjonene, skriptene, arbeidsflytene, utløserne, policyene,
-- visningene, de planlagte jobbene eller andre funksjoner kaller.
-- Definisjonene står i migrasjonene der de ble laget, og kan hentes derfra.
--
-- 1. De sju leserne som ble utgått da stoffet ble fagsidens identitet
--    (29.09.2026, `20260929111940_stoffidentitet.sql`, kommentaren «Utgått: …
--    Står for eldre klienter»). Appen har ikke kalt dem siden da, og en fane
--    med så gammel kode finnes ikke lenger (oppdateringen tas i bruk ved neste
--    sidebytte, `docs/oppdatering.md`). Produksjonens spørringsstatistikk
--    (`pg_stat_statements`, nullstilt 05.11.2026) har ingen kall til dem
--    gjennom API-et. De ble likevel skrevet om 14.11 da fortolkningen ble delt
--    per fagmiljø; det er kostnaden de har.
-- 2. `public.valider_scenarioregelsett`: redigeringen kontrollerer regelsettet
--    selv, og lagringen (`lagre_scenarioregelsett` gjennom
--    `intern.skriv_scenarioregelsett`) avviser et ugyldig sett med de samme
--    kontrollene (`intern.krev_scenarioform`, `intern.scenariofeil`), som står.
-- 3. `public.brukeroversikt` (erstattet av `medlemsoversikt` i P3) og
--    `public.mine_kontohandlinger` (appen sluttet å kalle den i P3, 15.11).
--    Myndigheten de viste, kontrolleres fortsatt av operasjonene selv
--    (`intern.kontoavslag`, `intern.medlemskapsavslag`).
-- 4. `intern.krev_admin`: den gamle adminrollens port, uten kall siden P2.
--
-- Står med vilje, selv om ingenting kaller dem i dag: `intern.stilling_pa_dag`
-- (Dev tilbyr den Personal, `docs/personal-database.md`) og
-- `intern.avlys_enhetsvarsler` / `…_med_prefiks` (en del av grensesnittet for
-- enhetsvarsler som formålenes eiere bruker, `docs/enhetsvarsler.md`).

drop function public.les_stoffside(text, public.objekttilstand);
drop function public.les_analyttside(text, public.objekttilstand);
drop function public.les_analyttsider(public.objekttilstand);
drop function public.les_stoffsider(public.objekttilstand);
drop function public.les_stoffsidenavn(public.objekttilstand);
drop function public.les_referanseomrader(public.objekttilstand);
drop function public.finn_infosider(text[], public.objekttilstand);

drop function public.valider_scenarioregelsett(jsonb);

drop function public.brukeroversikt();
drop function public.mine_kontohandlinger();

drop function intern.krev_admin();
