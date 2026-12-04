-- Personal: gjentakelser og felles aktiviteter til utprøving i Sandkasse (#701,
-- docs/personal-aktiviteter.md §9.1).
--
-- Sandkasse er testmiljøet (#598) og har personalkalenderen på `utprøving`.
-- Her får den de to nye funksjonene på `utprøving` også, slik at bare
-- systemarkitekter som selv er medlemmer, kan prøve dem, med de syntetiske
-- medarbeiderne. Ingen godkjenning opprettes, så alle virkelige fagmiljøer,
-- også OUS Klinisk farmakologi i pilotens trinn A, står av for de nye
-- funksjonene.
--
-- Uten et aktivt Sandkasse merket som testmiljø gjør den ingenting, slik den
-- gjør i en ny database; `src/__tests__/personal/database.ts` kjører den mot
-- et syntetisk Sandkasse. Den tåler å kjøres på nytt, og slår aldri på en
-- funksjon noen har satt til noe annet enn `av`.
--
-- Tilbakeføring: slå av funksjonene i Sandkasse i appen (Administrasjon →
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
  perform set_config('ousfar.tilgangsgrunn', '#701: Sandkasse til utprøving av gjentakelser og felles aktiviteter med syntetiske medarbeidere', true);

  insert into public.funksjonsbrytere (funksjon, fagmiljo_id, tilstand)
  values ('personal-gjentakelser', sandkasse, 'utprøving'), ('personal-aktiviteter', sandkasse, 'utprøving')
  on conflict on constraint funksjonsbrytere_pkey do update set tilstand = excluded.tilstand, endret_kl = now()
  where public.funksjonsbrytere.tilstand = 'av';
end;
$$;
