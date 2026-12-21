-- Vaktforespørsler (#1242, varslene i Dev #1243): kategorien for varslene i
-- bjella. En ny verdi i en enum må stå i en egen migrasjon før den brukes
-- (docs/varsler.md, «Kategoriene»); `*_personal_vaktforesporsler.sql` bruker
-- den.
--
-- Tilbakeføring: ingen (en verdi kan ikke tas ut av en enum); kategorien er
-- ubrukt uten forespørslene.

alter type public.varselkategori add value 'vaktforesporsler';
