-- Gruppechatten slutter å kalle den tomme varselmerkingen, og funksjonen
-- fjernes (#1082, opprydding etappe 3; ønsket i #1080).
--
-- Chatten har ikke laget varsler i bjella siden
-- 20261118224500_chatvarsler_ut_av_bjella.sql, og
-- `intern.merk_gruppechat_varsler_lest` har vært tom siden
-- 20261220084300_gruppechat_varselmerking_tom.sql. `public.merk_gruppechat_lest`
-- er ellers uendret: samme signatur, rettigheter og kontroller, og den flytter
-- fortsatt bare lesemerket framover. Ingen data berøres.
--
-- Tilbakeføring: definisjonene i 20261117130000_gruppechat.sql og
-- 20261117131600_gruppechat_varsler.sql, hvis chatten noen gang skal lage
-- varsler i bjella igjen.

create or replace function public.merk_gruppechat_lest(gruppe uuid, til_nr bigint)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  aktor uuid := (select auth.uid());
  til bigint;
begin
  perform intern.krev_aktivt_medlemskap();
  perform intern.krev_gruppechat(merk_gruppechat_lest.gruppe);
  select least(coalesce(merk_gruppechat_lest.til_nr, 0), c.siste_nr) into til
  from public.gruppechatter c where c.gruppe_id = merk_gruppechat_lest.gruppe;
  if coalesce(til, 0) <= 0 then
    return;
  end if;
  insert into public.gruppechat_lest as l (gruppe_id, bruker_id, lest_til_nr)
  values (merk_gruppechat_lest.gruppe, aktor, til)
  on conflict (gruppe_id, bruker_id) do update
    set lest_til_nr = greatest(l.lest_til_nr, excluded.lest_til_nr);
end;
$$;

drop function intern.merk_gruppechat_varsler_lest(uuid, uuid, bigint);
