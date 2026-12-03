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
-- - Personalkalenderen: kontoen ble knyttet til kalenderen i OUS Klinisk
--   farmakologi som medarbeider da piloten startet 3.12.2026, fordi den var
--   medlem. Den har aldri vært ansatt, så registreringen er feil, ikke
--   historikk: medarbeideren, perioden og den automatiske loggføringen av
--   medlemskapet fjernes for kontoen i alle fagmiljøer som ikke er testmiljøer,
--   før medlemskapet avsluttes (ellers ville avslutningen latt den stå som
--   tidligere medarbeider). Det gjøres bare når kontoen ikke har noe annet i
--   kalenderen (registreringer, vakter, kvalifikasjoner, stillinger, kladder,
--   publiseringer, vaktandeler, «vis som» eller loggføringer av andre enn
--   medlemskapet, eller et lagret forslag som nevner den); ellers stopper fila
--   uten å endre noe. Kontrollen og slettingen skjer under tilgangslåsen og
--   den eksklusive låsen for kalenderens oppsett, i den faste rekkefølgen. Vernet mot å endre
--   loggen og fjerne perioder slås av bare for disse radene, i samme
--   transaksjon, slik 20261106190000_slett_cpic_og_gamle_forhandsvisninger.sql
--   gjør. Ingen andre medarbeidere eller deres historikk røres.
--
-- Alt føres i tilgangsloggen med grunnen under.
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
  kalender uuid;
begin
  -- Tilgangslåsen eksklusivt først, slik tilgangsendringene tar den: ingen
  -- medlemskap, roller eller kalenderkommandoer endres mens fila kontrollerer
  -- og endrer (docs/fagmiljoer.md, «Samtidige tilgangsendringer»).
  perform intern.las_tilgang(null, grunn);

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

  -- Den feilaktige medarbeiderregistreringen i personalkalenderen (over):
  -- oppsettet i hvert fagmiljø den står i, låses eksklusivt etter
  -- tilgangslåsen og i fast rekkefølge (K-DAT-3, docs/personal-database.md),
  -- så ingen registrering, kvalifikasjon eller innstilling kan lagres mellom
  -- kontrollen og slettingen under.
  for kalender in
    select distinct m.fagmiljo_id from personal.medarbeidere m
    join public.fagmiljoer f on f.id = m.fagmiljo_id
    where m.bruker_id = bot.id and not f.testmiljo
    order by 1
  loop
    perform personal.las_oppsett(kalender, true);
  end loop;
  if exists (
    select 1 from personal.medarbeidere m
    join public.fagmiljoer f on f.id = m.fagmiljo_id
    where m.bruker_id = bot.id and not f.testmiljo
      and (
        exists (select 1 from personal.endringer x where x.medarbeider_id = m.id)
        or exists (select 1 from personal.oppforinger x where x.medarbeider_id = m.id)
        or exists (select 1 from personal.kladdceller x where x.medarbeider_id = m.id)
        or exists (select 1 from personal.publiseringsceller x where x.medarbeider_id = m.id)
        or exists (select 1 from personal.vaktandeler x where x.medarbeider_id = m.id)
        or exists (select 1 from personal.vis_som x where x.medarbeider_id = m.id)
        or exists (select 1 from personal.kvalifikasjoner x where x.medarbeider_id = m.id)
        or exists (select 1 from personal.tidligere_stillinger x where x.medarbeider_id = m.id)
        or exists (
          select 1 from personal.innstillingslogg x
          where x.medarbeider_id = m.id and (x.aktor is not null or x.hva <> 'medlemskap')
        )
        -- Et lagret forslag kan nevne medarbeideren i teksten ({{person:<id>}})
        -- uten en kladdcelle; da stoppes det heller enn å etterlate «Ukjent».
        or exists (
          select 1 from personal.kladder k
          where k.fagmiljo_id = m.fagmiljo_id and position(m.id::text in coalesce(k.forslag::text, '')) > 0
        )
        -- Bare den automatiske registreringen: ingen valg gjort for den.
        or m.syntetisk_navn is not null or m.syntetisk_stilling_id is not null or m.vakter_valgt is not null
      )
  ) then
    raise exception 'System Bot: kontoen har mer enn medlemskapet i en personalkalender. Ingenting er endret.';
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

  -- Fjernes mens låsene over holdes.
  alter table personal.innstillingslogg disable trigger innstillingslogg_uendret;
  alter table personal.medarbeiderperioder disable trigger medarbeiderperioder_kontroll;
  delete from personal.innstillingslogg x
  using personal.medarbeidere m, public.fagmiljoer f
  where x.medarbeider_id = m.id and f.id = m.fagmiljo_id and m.bruker_id = bot.id and not f.testmiljo;
  delete from personal.medarbeiderperioder x
  using personal.medarbeidere m, public.fagmiljoer f
  where x.medarbeider_id = m.id and f.id = m.fagmiljo_id and m.bruker_id = bot.id and not f.testmiljo;
  -- De andre tabellene med medarbeideren er kontrollert tomme over; en ny
  -- tabell med en referanse stopper slettingen og dermed hele fila.
  delete from personal.medarbeidere m
  using public.fagmiljoer f
  where f.id = m.fagmiljo_id and m.bruker_id = bot.id and not f.testmiljo;
  alter table personal.medarbeiderperioder enable trigger medarbeiderperioder_kontroll;
  alter table personal.innstillingslogg enable trigger innstillingslogg_uendret;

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
    or exists (
      select 1 from personal.medarbeidere m
      join public.fagmiljoer f on f.id = m.fagmiljo_id
      where m.bruker_id = bot.id and not f.testmiljo
    )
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

  raise notice 'System Bot: brukernavn %, eneste fagmiljø %, aktivt primærmedlemskap, ikke sperret, ikke medarbeider i en personalkalender.', nytt, sandkasse.navn;
end;
$$;
