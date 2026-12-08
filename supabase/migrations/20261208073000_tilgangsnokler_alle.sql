-- Tilgangsnøkler og innlogging med mobilen for alle medarbeiderne (#779,
-- Peders ja 08.12.2026; docs/tilgangsnokler.md, docs/mobilinnlogging.md).
--
-- Til nå kunne bare systemarkitektene bruke dem (piloten, #736 og #757).
-- Hvem som kan, avgjøres fortsatt bare av `intern.kan_bruke_tilgangsnokler`,
-- som kroken, åpningen, godkjenningen, vaktene og mobilinnloggingen bruker.
-- Den får en tredje bryter i samme rad som de to andre, `alle_medlemmer`:
--
--  * av: bare systemarkitektene, som før;
--  * på: alle med aktivt medlemskap i et aktivt fagmiljø (systemarkitektene
--    regnes alltid som aktive), fortsatt ikke de tekniske kontoene.
--
-- Bryterne `paa` (og `mobilinnlogging` for innloggingen med mobilen) gjelder
-- som før; `alle_medlemmer` virker bare mens de står på. Et avsluttet
-- medlemskap, eller et fagmiljø som stenges, stenger nøklene: kroken avviser
-- neste innlogging og fornyelse med nøkkel. Alt annet (fersk innlogging med
-- kode for en ny nøkkel, vaktene, loggen, ny adresse fjerner nøklene) er
-- uendret.
--
-- Tilbakeføring: en ny migrasjon med `alle_medlemmer = false` (tilbake til
-- systemarkitektene), eller `paa = false` (ingen). Nøklene til de andre står
-- da, men kan ikke brukes; se docs/tilgangsnokler.md.

-- --- Bryteren -------------------------------------------------------------------

alter table intern.tilgangsnokkel_pilot
  add column alle_medlemmer boolean not null default false;

comment on table intern.tilgangsnokkel_pilot is
  'Bryterne for tilgangsnøklene (#736), innloggingen med mobilen (#757) og om de gjelder alle medlemmene (#779). Endres bare med en migrasjon. Se docs/tilgangsnokler.md.';

comment on column intern.tilgangsnokkel_pilot.alle_medlemmer is
  'Om alle med aktivt medlemskap kan bruke tilgangsnøkler og innloggingen med mobilen, ikke bare systemarkitektene (#779). Virker bare mens paa står på. Endres bare med en migrasjon.';

-- Loggføringen tar med alle bryterne.
create or replace function intern.loggfor_tilgangsnokkel_pilot()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'DELETE' then
    raise exception 'Piloten kan ikke slettes.' using errcode = '42501';
  end if;
  new.endret_kl := now();
  insert into public.tilgangslogg (aktor, handling, grunn, foer, etter)
  values (
    intern.tilgangsaktor(),
    'tilgangsnokkel_pilot.update',
    intern.tilgangsgrunn(),
    jsonb_build_object('paa', old.paa, 'mobilinnlogging', old.mobilinnlogging, 'alle_medlemmer', old.alle_medlemmer),
    jsonb_build_object('paa', new.paa, 'mobilinnlogging', new.mobilinnlogging, 'alle_medlemmer', new.alle_medlemmer)
  );
  return new;
end;
$$;

revoke all on function intern.loggfor_tilgangsnokkel_pilot() from public, anon, authenticated, service_role;

-- --- Hvem som kan bruke tilgangsnøkler ---------------------------------------------

create or replace function intern.kan_bruke_tilgangsnokler(bruker uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select kan_bruke_tilgangsnokler.bruker is not null
    and intern.tilgangsnokkel_pilot()
    and not intern.er_teknisk_konto(kan_bruke_tilgangsnokler.bruker)
    -- Aktivt medlemskap i et aktivt fagmiljø; en systemarkitekt regnes
    -- alltid som aktiv (`intern.har_aktivt_medlemskap`).
    and intern.har_aktivt_medlemskap(kan_bruke_tilgangsnokler.bruker)
    and (
      coalesce((select p.alle_medlemmer from intern.tilgangsnokkel_pilot p), false)
      or intern.er_systemarkitekt(kan_bruke_tilgangsnokler.bruker)
    )
$$;

revoke all on function intern.kan_bruke_tilgangsnokler(uuid) from public, anon, authenticated, service_role;

comment on function public.kan_bruke_tilgangsnokler() is
  '#736/#779: om den innloggede kan legge til og bruke tilgangsnøkler nå (bryteren på; aktivt medlem eller systemarkitekt etter alle_medlemmer; ikke teknisk konto).';

-- --- Åpningen for alle (Peders ja 08.12.2026) --------------------------------------

select set_config('ousfar.tilgangsgrunn', 'Tilgangsnøkler og innlogging med mobilen åpnes for alle medarbeiderne (#779, Peders ja 08.12.2026)', true);
update intern.tilgangsnokkel_pilot set alle_medlemmer = true;
select set_config('ousfar.tilgangsgrunn', '', true);
