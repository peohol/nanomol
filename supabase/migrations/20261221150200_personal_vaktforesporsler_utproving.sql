-- Personal: vaktforespørslene til utprøving i Sandkasse (#1242,
-- docs/personal.md §6.7).
--
-- Sandkasse er testmiljøet (#598). Her får funksjonen
-- `personal-vaktforesporsler` `utprøving`, slik at systemarkitekter som selv
-- er medlemmer, kan prøve «Gi bort vakten» og «Bytt vakt» med de syntetiske
-- medarbeiderne («Vis som»). Ingen godkjenning opprettes, så alle virkelige
-- fagmiljøer, også OUS Klinisk farmakologi, står av til Peder godkjenner den
-- der.
--
-- Uten et aktivt Sandkasse merket som testmiljø gjør den ingenting, slik den
-- gjør i en ny database; `src/__tests__/personal/database.ts` kjører den mot
-- et syntetisk Sandkasse. Den tåler å kjøres på nytt, og slår aldri på en
-- funksjon noen har satt til noe annet enn `av`.
--
-- Tilbakeføring: slå av funksjonen i Sandkasse i appen (Administrasjon →
-- Funksjoner).

do $$
declare
  sandkasse uuid;
begin
  select f.id into sandkasse from public.fagmiljoer f
  where f.nokkel = 'sandkasse' and f.status = 'aktiv' and f.testmiljo and not f.standard;
  if sandkasse is null then
    return;
  end if;
  perform set_config('ousfar.tilgangsgrunn', '#1242: Sandkasse til utprøving av vaktforespørslene med syntetiske medarbeidere', true);

  insert into public.funksjonsbrytere (funksjon, fagmiljo_id, tilstand)
  values ('personal-vaktforesporsler', sandkasse, 'utprøving')
  on conflict on constraint funksjonsbrytere_pkey do update set tilstand = excluded.tilstand, endret_kl = now()
  where public.funksjonsbrytere.tilstand = 'av';
  perform set_config('ousfar.tilgangsgrunn', '', true);
end;
$$;
