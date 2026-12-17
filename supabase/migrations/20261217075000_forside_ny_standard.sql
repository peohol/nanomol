-- Ny standard for forsiden, tatt i bruk for alle (#1014, docs/forside.md).
--
-- destruktiv-godkjent: Peder 2026-12-17, sletter alle lagrede forsideoppsett (forside.moduler) én gang for å ta i bruk den nye standarden (#1014)
--
-- Peder bestilte 17.12.2026: «Dagen i dag» i venstre kolonne, «Ukens
-- aktiviteter» og «Nanomeldinger» i høyre, som standard, og brukt på alle
-- brukere nå; etterpå velger brukerne selv. Standarden står i appen
-- (`src/forside/standard.ts`). Her slettes oppsettet hver bruker har lagret,
-- så alle får standarden neste gang forsiden hentes. Bestillingen dekker
-- uttrykkelig akkurat dette (supabase/AGENTS.md).
--
-- Bare nøkkelen `forside.moduler` røres: ingen andre brukerinnstillinger,
-- ingen skjemaendring. Raden er et valg av paneler, ikke innhold, og
-- brukeren kan stille det inn igjen rett på forsiden.

delete from public.brukerinnstillinger
where nokkel = 'forside.moduler';
