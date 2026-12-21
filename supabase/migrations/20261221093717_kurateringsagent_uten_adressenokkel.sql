-- Agentnøkkelen tas bare i overskriften `Authorization: Bearer`, også i
-- MCP-inngangen (`/api/kuratering-mcp`); en nøkkel i adressen avvises, fordi
-- adresser havner i forespørselslogger (#1225, docs/kurateringsgrener.md).
--
-- ChatGPT-kontrolløren har ikke vært i bruk siden den ble slått av 19.10.2026,
-- og ChatGPT-koblingen var den eneste klienten som brukte nøkkel i adressen.
-- Den slås av igjen, og nøkkelen dens slettes. En administrator kan slå den på
-- med «Lag ny nøkkel» under Kurateringer → Agentene, som før; klienten må da
-- sende nøkkelen som overskrift.

update kuratering.agenter
set aktiv = false, nokkel_sha256 = null
where agent = 'chatgpt-monografkurator';
