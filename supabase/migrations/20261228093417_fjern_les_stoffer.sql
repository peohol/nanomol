-- `les_stoffer`, alle fagsidene i ett kall, fjernes (#1082, #696).
--
-- Appen sluttet å kalle den 20.12.2026 (#1099): søket leser nå sidene i bolker
-- med `les_stoffsideversjoner` og `les_stoffer_utvalg`. Produksjonens
-- spørringsstatistikk har ingen fullførte kall til den siden da. API-et fikk én
-- forespørsel 23.12. (450 ms, uten serverfeil), som ikke ga noe kall i
-- statistikken. En fane med så gammel kode får «funksjonen finnes
-- ikke» i stedet for tidsavbruddet den fikk i tre av fire forsøk, og viser som
-- da at innholdet mangler i søket; navnene finnes fortsatt.
--
-- Ingen data berøres, og ingen andre funksjoner kaller den.
--
-- Tilbakeføring: definisjonen, kommentaren og rettighetene står i
-- 20261201083000_figurer_utenfor_sok.sql og 20260929111940_stoffidentitet.sql.

drop function public.les_stoffer(public.objekttilstand);
