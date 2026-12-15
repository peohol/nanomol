-- Personal: kalenderabonnementet til utprøving i Sandkasse (#993,
-- docs/personal-kalenderabonnement.md).
--
-- Sandkasse er testmiljøet (#598). Her får den nye funksjonen
-- `personal-kalenderabonnement` `utprøving`, slik at systemarkitekter som selv
-- er medlemmer, kan prøve den med de syntetiske medarbeiderne («Vis som»).
-- Ingen godkjenning opprettes, så alle virkelige fagmiljøer, også OUS Klinisk
-- farmakologi, står av til Peder godkjenner den der.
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
  perform set_config('ousfar.tilgangsgrunn', '#993: Sandkasse til utprøving av kalenderabonnementet med syntetiske medarbeidere', true);

  insert into public.funksjonsbrytere (funksjon, fagmiljo_id, tilstand)
  values ('personal-kalenderabonnement', sandkasse, 'utprøving')
  on conflict on constraint funksjonsbrytere_pkey do update set tilstand = excluded.tilstand, endret_kl = now()
  where public.funksjonsbrytere.tilstand = 'av';
end;
$$;
