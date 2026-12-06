-- Innlogging med engangskode, del 3 (#731, docs/innlogging.md, «Overgangen»):
-- de reelle medlemmene får `brukernavn@ous-hf.no` på den samme kontoen, og
-- innloggingen går over i modus `overgang` (både kode og passord virker).
-- Bare i produksjonen; testene kjører den mot syntetiske kontoer
-- (src/__tests__/epostoverforing.test.ts).
--
-- Stopper uten å endre noe ved avvik (`intern.epostoverforing_plan`).
-- Tilbakeføring: `select intern.tilbakefor_ous_adresser('<grunn>');` i
-- SQL-editoren.
select intern.overfor_til_ous_adresser('Overgangen til innlogging med engangskode (#731)');
