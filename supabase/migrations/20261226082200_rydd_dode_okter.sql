-- Innlogginger ingen har brukt på 90 døgn, slettes hver natt (#1286,
-- docs/innlogging.md, «Hold meg innlogget»). Supabase Auth rydder dem ikke selv
-- på gratisplanen, og en økt som aldri ble logget ut, ble stående for alltid:
-- 26.12.2026 var det 2567, de fleste etter automatiske innlogginger som varte i
-- under en time. En økt som er i bruk, fornyes hver time og berøres ikke. Den som
-- ikke har åpnet appen på 90 døgn, logger inn på nytt.
--
-- Tilbakeføring: drop function intern.rydd_okter(), intern.okt_inaktiv_frist().

create function intern.okt_inaktiv_frist()
returns interval
language sql
immutable
set search_path = ''
as $$ select interval '90 days' $$;

-- Når økten sist var i bruk. Auth fører fornyelsen i UTC uten tidssone.
-- plpgsql, siden den kalles per rad (supabase/AGENTS.md).
create function intern.okt_sist_brukt(opprettet timestamptz, endret timestamptz, fornyet timestamp)
returns timestamptz
language plpgsql
immutable
set search_path = ''
as $$
begin
  return greatest(opprettet, endret, fornyet at time zone 'utc');
end;
$$;

create function intern.rydd_okter()
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  antall integer;
begin
  delete from auth.sessions s
  where intern.okt_sist_brukt(s.created_at, s.updated_at, s.refreshed_at) < now() - intern.okt_inaktiv_frist();
  get diagnostics antall = row_count;
  return antall;
end;
$$;

revoke all on function intern.okt_inaktiv_frist(), intern.okt_sist_brukt(timestamptz, timestamptz, timestamp), intern.rydd_okter()
  from public, anon, authenticated, service_role;
-- Den nattlige kontrollen er skrivebeskyttet og leser bare antall og alder.
do $$
begin
  if exists (select from pg_roles where rolname = 'supabase_read_only_user') then
    grant execute on function intern.okt_inaktiv_frist(), intern.okt_sist_brukt(timestamptz, timestamptz, timestamp) to supabase_read_only_user;
  end if;
end $$;
