-- Nanomol N1 (docs/nanomol-navnebytte.md §3.1 og §6, #720): meldingene
-- databasefunksjonene viser brukeren, får det nye appnavnet.
--
-- Bare teksten byttes. Hver funksjon skrives på nytt fra sin egen gjeldende
-- definisjon (`pg_get_functiondef`), med nøyaktig de gamle setningene erstattet,
-- så logikken, eieren, rettighetene og innstillingene står uendret. Står en
-- setning ikke der den skal, stopper migrasjonen i stedet for å gjøre noe
-- halvt.
--
-- Står bevisst uendret:
-- - protokollteksten for avsluttet medlemskap («Du har ikke lenger et aktivt
--   medlemskap i OUSFAR.») i `intern.krev_aktivt_medlemskap`,
--   `intern.medlemskapsavslag` og `intern.opprettelsesavslag`: faner med en
--   eldre versjon av appen kjenner bare den, og appen viser den aldri rått
--   (§3.4, `_delt/profil.ts`);
-- - «OUSFAR Fag» i `intern.kontroller_redaktoransvar` og
--   `public.tildel_redaktoransvar`: prosjektnavnet, som endres med de andre
--   prosjektnavnene (N4).
do $$
declare
  r record;
  def text;
  ny text;
begin
  for r in
    select *
    from (values
      ('intern.krev_uten_personnummer(text)'::regprocedure,
        'Pasientopplysninger er ikke tillatt i OUSFAR.', 'Pasientopplysninger er ikke tillatt i Nanomol.', 1),
      ('public.handter_ny_auth_bruker()'::regprocedure,
        'OUSFAR er lukket. Kontoer opprettes bare av en administrator.', 'Nanomol er lukket. Kontoer opprettes bare av en administrator.', 2),
      ('public.tildel_redaktoransvar(uuid, text, uuid, uuid, text)'::regprocedure,
        'Brukeren har ikke et aktivt medlemskap i OUSFAR.', 'Brukeren har ikke et aktivt medlemskap i Nanomol.', 1)
    ) as t (funksjon, gammel, ny, antall)
  loop
    def := pg_get_functiondef(r.funksjon);
    if (length(def) - length(replace(def, r.gammel, ''))) / length(r.gammel) <> r.antall then
      raise exception 'Fant ikke «%» % gang(er) i %; ingenting er endret.', r.gammel, r.antall, r.funksjon;
    end if;
    ny := replace(def, r.gammel, r.ny);
    execute ny;
  end loop;
end
$$;
