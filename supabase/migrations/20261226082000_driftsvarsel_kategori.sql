-- Varsler om driften av appen til systemarkitektene (#1286): kategorien for
-- varslene i bjella. En ny verdi i en enum må stå i en egen migrasjon før den
-- brukes (docs/varsler.md, «Kategoriene»); `*_driftsvarsel.sql` bruker den.
--
-- Tilbakeføring: ingen (en verdi kan ikke tas ut av en enum); kategorien er
-- ubrukt uten funksjonen.

alter type public.varselkategori add value 'drift';
