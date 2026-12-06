-- Nanomol N4 (docs/nanomol-navnebytte.md §6 N4, #720): prosjektområdene heter
-- Nanomol Dev, Fag, Verktøy og Personal. Tekstene i databasen som nevner et
-- prosjektnavn, får det nye.
--
-- 1. «OUSFAR Fag» i meldingen om nasjonalt redaktøransvar i
--    `intern.kontroller_redaktoransvar` og `public.tildel_redaktoransvar`.
--    Som i N1 (20261205182346_nanomol_meldinger.sql) skrives hver funksjon på
--    nytt fra sin egen gjeldende definisjon, med nøyaktig den gamle teksten
--    erstattet, så logikken, eieren, rettighetene og innstillingene står
--    uendret. Står teksten ikke der den skal, stopper migrasjonen.
-- 2. «(OUSFAR Personal)» i beskrivelsen av personalfunksjonene i
--    `public.funksjoner`, med tilgangsloggen som for andre endringer der.
--
-- Står bevisst uendret: protokollteksten for avsluttet medlemskap (§3.4),
-- tabellkommentarer og historikk (§3.6).
do $$
declare
  r record;
  def text;
begin
  for r in
    select *
    from (values
      ('intern.kontroller_redaktoransvar()'::regprocedure),
      ('public.tildel_redaktoransvar(uuid, text, uuid, uuid, text)'::regprocedure)
    ) as t (funksjon)
  loop
    def := pg_get_functiondef(r.funksjon);
    if (length(def) - length(replace(def, 'OUSFAR Fag', ''))) / length('OUSFAR Fag') <> 1 then
      raise exception 'Fant ikke «OUSFAR Fag» nøyaktig én gang i %; ingenting er endret.', r.funksjon;
    end if;
    execute replace(def, 'OUSFAR Fag', 'Nanomol Fag');
  end loop;

  perform set_config('ousfar.tilgangsgrunn', '#720: prosjektområdet heter Nanomol Personal (N4)', true);
  update public.funksjoner
  set beskrivelse = replace(beskrivelse, '(OUSFAR Personal)', '(Nanomol Personal)')
  where beskrivelse like '%(OUSFAR Personal)%';
end
$$;
