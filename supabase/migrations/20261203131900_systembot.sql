-- Den tekniske kontoen «Kurator Bot» (`kuratortest`) blir System Bot
-- (`systembot`) med Sandkasse som eneste fagmiljø (#698, Peders bestilling
-- 3.12.2026: «Kontoen skal derfor beholdes, men den skal ikke lenger være
-- medlem av OUS Klinisk farmakologi»).
--
-- Kontoen er den automatikken leser appen med fra GitHub Actions:
-- kurateringskøen, kuratorjobbenes funksjonstest og kildeovervåkingen for
-- Verktøy (docs/kuratorjobber.md, «Sikkerheten»). Den har aldri gjort en
-- faglig endring selv; koblingen som viste ChatGPT monografikuratorens
-- endringer med profilen dens, er fjernet i
-- 20261203131800_agentprofil_uten_systemkonto.sql.
--
-- - Brukernavnet blir `systembot`, og den interne Auth-adressen følger med
--   (`<brukernavn>@<intern_auth_domene()>`, som innloggingen bygger den).
--   Visningsnavnet blir «System Bot». ID-en og passordet er de samme.
-- - Kontoen blir aktivt primærmedlem av Sandkasse, og alle andre medlemskap
--   avsluttes (deaktiveres, slettes aldri), slik administrasjonen avslutter
--   dem. Sandkasse må være et aktivt testmiljø som er åpent for medlemmer.
-- - Ingen rettigheter utvides: kontoen må være en vanlig bruker uten
--   systemrolle og uten å administrere noe fagmiljø, ellers stopper fila.
-- - Kontoen sperres ikke: sluttilstanden kontrolleres med en gang, med
--   aktivt medlemskap og uten sperre.
--
-- Alt føres i tilgangsloggen med grunnen under. Personalkalenderen følger
-- medlemskapene selv (`personal.synk_medarbeider`).
--
-- Bare for produksjonen: kontoen finnes bare der (`BARE_I_PRODUKSJON` i
-- src/__tests__/hjelp/migrasjonskjoring.ts). `src/__tests__/systembot.test.ts`
-- kjører den mot syntetiske kontoer. Den tåler å kjøres på nytt.
--
-- Tilbakeføring: en ny migrasjon som setter brukernavnet, adressen og navnet
-- tilbake og gir kontoen medlemskapet igjen. Innloggingen prøver det gamle
-- brukernavnet så lenge hemmeligheten OUSFAR_TESTBRUKER har det
-- (src/kuratorjobb/testbruker.ts).

do $$
declare
  grunn constant text := 'System Bot: teknisk konto med Sandkasse som eneste fagmiljø, etter Peders ønske 3.12.2026 (#698)';
  gammelt constant text := 'kuratortest';
  nytt constant text := 'systembot';
  adresse constant text := nytt || '@' || public.intern_auth_domene();
  bot public.profiles;
  sandkasse public.fagmiljoer;
begin
  perform set_config('ousfar.tilgangsgrunn', grunn, true);

  -- Kontoen, med det gamle eller (ved en ny kjøring) det nye brukernavnet.
  if (select count(*) from public.profiles where username in (gammelt, nytt)) <> 1 then
    raise exception 'System Bot: fant ikke nøyaktig én konto med brukernavnet % eller %.', gammelt, nytt;
  end if;
  select * into bot from public.profiles where username in (gammelt, nytt);
  if exists (select 1 from auth.users u where lower(u.email) = adresse and u.id <> bot.id) then
    raise exception 'System Bot: en annen konto har alt adressen til %.', nytt;
  end if;

  -- Ingen utvidede rettigheter: en vanlig bruker, slik den har vært.
  if bot.role <> 'user'
    or exists (select 1 from public.systemroller s where s.bruker_id = bot.id and s.tilbakekalt_kl is null)
    or exists (select 1 from public.fagmiljoadministratorer a where a.bruker_id = bot.id and a.til is null)
  then
    raise exception 'System Bot: kontoen er ikke en vanlig bruker. Ingenting er endret.';
  end if;

  select * into sandkasse from public.fagmiljoer where nokkel = 'sandkasse';
  if not found or sandkasse.status <> 'aktiv' or not sandkasse.testmiljo or sandkasse.standard or not sandkasse.apent_for_medlemmer then
    raise exception 'System Bot: Sandkasse må være et aktivt, åpent testmiljø.';
  end if;

  -- Navnet og innloggingen. Passordet (`encrypted_password`) røres ikke.
  update public.profiles
  set username = nytt, first_name = 'System', last_name = 'Bot'
  where id = bot.id
    and (username, first_name, last_name) is distinct from (nytt, 'System', 'Bot');
  update auth.users
  set email = adresse, updated_at = now()
  where id = bot.id and email is distinct from adresse;
  update auth.identities
  set identity_data = jsonb_set(identity_data, '{email}', to_jsonb(adresse)), updated_at = now()
  where user_id = bot.id and provider = 'email' and identity_data ->> 'email' is distinct from adresse;

  -- Sandkasse som eneste fagmiljø: de andre medlemskapene avsluttes først, så
  -- blir Sandkasse primærmedlemskapet (høyst ett aktivt primærmedlemskap).
  update public.medlemskap m
  set status = 'deaktivert', til = now()
  where m.bruker_id = bot.id and m.fagmiljo_id <> sandkasse.id and m.status <> 'deaktivert';
  update public.medlemskap m
  set status = 'aktiv', primaer = true
  where m.bruker_id = bot.id and m.fagmiljo_id = sandkasse.id and m.status <> 'deaktivert'
    and (m.status, m.primaer) is distinct from ('aktiv', true);
  insert into public.medlemskap (bruker_id, fagmiljo_id, primaer)
  select bot.id, sandkasse.id, true
  where not exists (
    select 1 from public.medlemskap m
    where m.bruker_id = bot.id and m.fagmiljo_id = sandkasse.id and m.status = 'aktiv'
  );

  -- Sluttilstanden, kontrollert med en gang i stedet for ved commit.
  set constraints all immediate;
  if (select count(*) from public.medlemskap m where m.bruker_id = bot.id and m.status <> 'deaktivert') <> 1
    or not exists (
      select 1 from public.medlemskap m
      where m.bruker_id = bot.id and m.fagmiljo_id = sandkasse.id and m.status = 'aktiv' and m.primaer
    )
    or not intern.har_aktivt_medlemskap(bot.id)
    or not exists (
      select 1 from public.profiles p
      where p.id = bot.id and p.username = nytt and p.first_name = 'System' and p.last_name = 'Bot' and p.role = 'user'
    )
    or not exists (
      select 1 from auth.users u
      where u.id = bot.id and u.email = adresse and (u.banned_until is null or u.banned_until <= now())
    )
  then
    raise exception 'System Bot: sluttilstanden er ikke som ventet.';
  end if;

  raise notice 'System Bot: brukernavn %, eneste fagmiljø %, aktivt primærmedlemskap, ikke sperret.', nytt, sandkasse.navn;
end;
$$;
