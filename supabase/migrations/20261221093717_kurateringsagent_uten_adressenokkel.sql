-- Agentnøkkelen tas bare i overskriften `Authorization: Bearer`, også i
-- MCP-inngangen (`/api/kuratering-mcp`); en nøkkel i adressen avvises, fordi
-- adresser havner i forespørselslogger (#1225, docs/kurateringsgrener.md).
--
-- ChatGPT-kontrolløren har ikke kalt inn siden 19.10.2026 (en nøkkel laget
-- senere er aldri brukt), og ChatGPT-koblingen var den eneste klienten som
-- brukte nøkkel i adressen. Den slås av, og nøkkelen dens slettes. En administrator kan slå den på
-- med «Lag ny nøkkel» under Kurateringer → Agentene, som før; klienten må da
-- sende nøkkelen som overskrift.

update kuratering.agenter
set aktiv = false, nokkel_sha256 = null
where agent = 'chatgpt-monografkurator';
