-- Loggen etter de planlagte jobbene ryddes for alle jobbene, ikke bare én
-- (#1077).
--
-- pg_cron fører hver kjøring i `cron.job_run_details` og rydder aldri selv.
-- `intern.enhetsvarsel_klokke()` har siden 20261128094500 slettet radene etter
-- sin egen jobb når de er eldre enn et døgn. De fire jobbene som er kommet
-- til siden (mobilinnloggingen, nanomeldingene og Personals to), etterlot
-- derimot 360 rader i døgnet som aldri ble slettet.
--
-- Nå gjelder den samme regelen alle: en vellykket kjøring slettes etter et
-- døgn. En kjøring som ikke lyktes, står i 30 døgn, så den rekker å bli sett
-- (`npm run db:maling` viser dem, docs/db-maling.md). Ryddingen er skilt ut i
-- `intern.rydd_jobblogg()`, som klokken kaller én gang i timen som før.
--
-- Bare driftsloggen til pg_cron berøres; ingen data i appen. Første kjøring
-- sletter om lag 4 000 rader som er eldre enn et døgn.
--
-- Tilbakeføring: definisjonen av `intern.enhetsvarsel_klokke()` fra
-- 20261128094500_enhetsvarsler.sql, og `drop function intern.rydd_jobblogg()`.
-- Slettede loggrader kommer ikke tilbake.

create function intern.rydd_jobblogg()
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  antall integer := 0;
begin
  -- Uten pg_cron (testdatabasen og lokale miljøer) finnes ingen logg.
  if to_regclass('cron.job_run_details') is null then
    return 0;
  end if;
  execute $sql$
    with slettet as (
      delete from cron.job_run_details d
      where (d.status = 'succeeded' and d.end_time < now() - interval '1 day')
         or coalesce(d.end_time, d.start_time) < now() - interval '30 days'
      returning 1
    )
    select count(*) from slettet
  $sql$ into antall;
  return antall;
end;
$$;

revoke all on function intern.rydd_jobblogg() from public, anon, authenticated, service_role;

comment on function intern.rydd_jobblogg() is
  'Sletter loggen etter de planlagte jobbene (pg_cron): vellykkede kjøringer etter et døgn, andre etter 30 døgn. Gir antallet. Kalles av intern.enhetsvarsel_klokke() hver time. Se docs/db-maling.md.';

-- Som i 20261128094500_enhetsvarsler.sql, men ryddingen gjelder alle jobbene.
create or replace function intern.enhetsvarsel_klokke()
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if intern.enhetsvarsler_klare() then
    perform intern.chatvarsel_vekk();
  end if;
  if extract(minute from now()) = 0 then
    perform intern.rydd_jobblogg();
  end if;
end;
$$;
