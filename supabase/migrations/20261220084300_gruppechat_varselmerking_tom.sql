-- `intern.merk_gruppechat_varsler_lest` blir tom igjen (#1077, bestilt av
-- #1080).
--
-- Siden 20261118224500_chatvarsler_ut_av_bjella.sql lages det ingen varsler i
-- kategorien `gruppechat`, og de som fantes, ble merket lest. Funksjonen
-- oppdaterte likevel `public.varsler` hver gang noen leste i en gruppechat, en
-- skriving som aldri traff noe. Nå gjør den ingenting, som i grunnmuren
-- (20261117125500_p7_grunnmur.sql). Signaturen og rettighetene er de samme, og
-- `public.merk_gruppechat_lest` kaller den som før.
--
-- Tilbakeføring: definisjonen fra 20261117131600_gruppechat_varsler.sql, hvis
-- chatten noen gang skal lage varsler i bjella igjen.

create or replace function intern.merk_gruppechat_varsler_lest(gruppe uuid, bruker uuid, til_nr bigint)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
begin
end
$$;

comment on function intern.merk_gruppechat_varsler_lest(uuid, uuid, bigint) is
  'Tom: chatten lager ikke varsler i bjella (20261118224500). Står for at merk_gruppechat_lest skal være uendret. Se docs/gruppechat.md.';
