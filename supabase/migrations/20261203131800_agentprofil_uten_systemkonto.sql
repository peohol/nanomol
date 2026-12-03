-- ChatGPT monografikurator vises ikke lenger med den tekniske kontoens profil
-- i endringsloggen (#698, docs/innholdsendringer.md).
--
-- Koblingen fra 20261014033100_endringslogg_profiler.sql ga kuratoragenten
-- profilen `kuratortest` («Kurator Bot»). Kontoen blir den tekniske kontoen
-- System Bot (`systembot`, 20261203131900_systembot.sql), som aldri har gjort
-- en faglig endring selv. Med koblingen ville System Bot stått som den som
-- gjorde ChatGPT monografikuratorens endringer. Uten den viser loggen agentens
-- eget navn fra `endringsagenter`, med forbokstavene, slik den viser de andre
-- agentene. Endringene, agenten de står på og rapportene er urørt; bare
-- visningen endres.
--
-- Tabellen beholdes for agenter som senere får en egen profil.
--
-- Tilbakeføring: legg koblingen inn igjen med en ny migrasjon.

delete from public.agentprofiler
where agent = 'chatgpt-monografkurator'
  and brukernavn in ('kuratortest', 'systembot');
