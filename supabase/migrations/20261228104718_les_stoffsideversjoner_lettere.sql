-- Fagsidenes versjoner leses med langt færre oppslag (#696).
--
-- `les_stoffsideversjoner` regner ut versjonen av alle fagsidene i ett kall:
-- revisjonene av om lag 6 500 kort og 5 700 referanser, og 60 000 koblinger
-- mellom dem. Radsikkerheten gjør at planleggeren venter seg noen titalls
-- rader, og den slo derfor opp hver av dem for seg i hver tabell. Det var
-- 210 000–260 000 blokker per kall i produksjonen, og hvert fjerde kall nådde
-- tidsgrensen (målt 28.12.2026).
--
-- Spørringen er den samme. Bare for denne funksjonen får planleggeren beskjed
-- om å lese hver tabell én gang og sette dem sammen i minnet, som i
-- `datakilder.cypinfo_etter_bytte` og de andre funksjonene som behandler hele
-- tabeller. `plan_cache_mode` gjør at den planlegger for tilstanden den får,
-- ikke for begge, når en tilkobling brukes om igjen: for det publiserte
-- faller da oppslaget i `deler_koblinger` bort.
--
-- Versjonene er de samme tegn for tegn, så ingen nettleser må lese sidene på
-- nytt. En tabell med ferdige versjoner, holdt ved like av utløsere, ble
-- vurdert og valgt bort: den måtte fulgt hver lagring, publisering og sletting
-- og hatt egne tilgangsregler, for å spare noen få tusen blokker til.
--
-- Tilbakeføring: `alter function … reset enable_nestloop`, `reset
-- enable_mergejoin` og `reset plan_cache_mode`.

alter function public.les_stoffsideversjoner(public.objekttilstand) set enable_nestloop = off;
alter function public.les_stoffsideversjoner(public.objekttilstand) set enable_mergejoin = off;
alter function public.les_stoffsideversjoner(public.objekttilstand) set plan_cache_mode = force_custom_plan;
