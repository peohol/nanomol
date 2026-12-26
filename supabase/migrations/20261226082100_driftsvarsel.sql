-- Varsler systemarkitektene i bjella om driften av appen, som at databasen
-- nærmer seg grensen på 500 MB (#1286, Peder 26.12.2026; docs/db-maling.md,
-- «Plassen og varslene»). Kalles bare av databasemålingen med tilgangstokenet;
-- verken appen eller tjenesterollen når den. Et nytt varsel om det samme
-- erstatter teksten i et ulest, så bjella viser ett med de nyeste tallene.
--
-- Tilbakeføring: drop function intern.varsle_drift(text, text).

create function intern.varsle_drift(p_nokkel text, p_tekst text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if p_nokkel !~ '^[a-z0-9-]{1,40}$' or char_length(p_tekst) not between 1 and 500 then
    raise exception 'Ugyldig driftsvarsel.' using errcode = '22023';
  end if;
  perform intern.varsle(
    array(select s.bruker_id from public.systemroller s where s.rolle = 'systemarkitekt' and s.tilbakekalt_kl is null),
    'drift', 'drift:' || p_nokkel, null,
    jsonb_build_object('kl', now(), 'art', p_nokkel, 'tekst', p_tekst),
    erstatt => 'art'
  );
end;
$$;

revoke all on function intern.varsle_drift(text, text) from public, anon, authenticated, service_role;
