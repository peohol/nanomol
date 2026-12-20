-- Funksjonsbryterhjelperne i plpgsql (#1077)
--
-- `intern.funksjon_tilgjengelig` avgjør om en bruker har en funksjon i et
-- fagmiljø. Den kalles per rad fra Personal (`intern.kan_lese_personal`,
-- `personal.oppforing_json` og flere), og kaller selv
-- `intern.funksjonstilstand`, som kaller `intern.funksjonsbryteravslag`. Alle
-- tre var `language sql` med `set search_path`, og ble derfor planlagt på nytt
-- for hvert kall på Postgres 17 (produksjonen), slik tilgangshjelperne ble før
-- 20261220073500_tilgangshjelpere_plpgsql.sql. Regelen står i
-- supabase/AGENTS.md.
--
-- Målt på lokal Postgres 17.12 med syntetiske data, per kall i en spørring som
-- kaller funksjonen for hver rad: `funksjon_tilgjengelig` 80 → 19 µs,
-- `funksjonstilstand` 46 → 11 µs, `kan_lese_personal` 87 → 24 µs.
--
-- Endringen er mekanisk som sist: samme signatur, samme uttrykk, samme
-- `stable`, `security definer` og `search_path`; bare språket er byttet.
-- `create or replace` beholder rettighetene, kommentarene og utløserne som
-- bruker funksjonene. Ingen tilgangsregel er endret. Forrige definisjon av alle
-- tre står i 20261127193000_funksjonsbrytere.sql.
--
-- Tilbakeføring: definisjonene derfra.

create or replace function intern.funksjonsbryteravslag(funksjon text, fagmiljo uuid, tilstand text)
returns text
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  return (
    select case
      when funksjonsbryteravslag.tilstand = 'av' then null
      when not exists (
        select 1 from public.fagmiljoer f where f.id = funksjonsbryteravslag.fagmiljo and f.status = 'aktiv'
      ) then 'Et arkivert fagmiljø kan bare ha funksjonene av.'
      when exists (select 1 from public.fagmiljoer f where f.id = funksjonsbryteravslag.fagmiljo and f.testmiljo) then null
      when exists (
        select 1 from public.funksjonsgodkjenninger g
        where g.funksjon = funksjonsbryteravslag.funksjon and g.fagmiljo_id = funksjonsbryteravslag.fagmiljo
      ) then null
      else 'Funksjonen er ikke godkjent for dette fagmiljøet, og kan bare prøves ut eller slås på i et testmiljø eller et fagmiljø den er godkjent for.'
    end
  );
end
$$;

create or replace function intern.funksjonstilstand(funksjon text, fagmiljo uuid)
returns text
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  return (
    select coalesce((
      select b.tilstand
      from public.funksjonsbrytere b
      where b.funksjon = funksjonstilstand.funksjon
        and b.fagmiljo_id = funksjonstilstand.fagmiljo
        and intern.funksjonsbryteravslag(b.funksjon, b.fagmiljo_id, b.tilstand) is null
    ), 'av')
  );
end
$$;

create or replace function intern.funksjon_tilgjengelig(funksjon text, fagmiljo uuid, bruker uuid default auth.uid())
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  return (
    select coalesce(
      case intern.funksjonstilstand(funksjon_tilgjengelig.funksjon, funksjon_tilgjengelig.fagmiljo)
        when 'på' then intern.er_eget_medlem_i(funksjon_tilgjengelig.fagmiljo, funksjon_tilgjengelig.bruker)
        when 'utprøving' then
          intern.er_eget_medlem_i(funksjon_tilgjengelig.fagmiljo, funksjon_tilgjengelig.bruker)
          and intern.er_systemarkitekt(funksjon_tilgjengelig.bruker)
        else false
      end,
      false
    )
  );
end
$$;
