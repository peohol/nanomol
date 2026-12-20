-- Regelen for hvilke revisjoner som beholdes når arbeidshistorikken ryddes,
-- skrives i plpgsql (#1078, merknad fra kontrollen av #1100).
--
-- `kuratering.revisjon_beholdes` kalles for hver revisjon fra ryddingen og fra
-- vernet (`kuratering.avvis_endring`). En SQL-funksjon med `set search_path`
-- flettes aldri inn, og på Postgres 17 planlegges den på nytt for hvert kall
-- fra en annen funksjon (`supabase/AGENTS.md`). Regelen selv er uendret: den
-- siste revisjonen, og hver som er vurdert eller sendt til kontroll.

create or replace function kuratering.revisjon_beholdes(p_gren uuid, p_siste integer, p_revisjon integer)
returns boolean
language plpgsql
stable
set search_path = ''
as $$
begin
  return p_revisjon = p_siste
    or exists (select 1 from kuratering.vurderinger v where v.gren = p_gren and v.revisjon = p_revisjon)
    or exists (
      select 1 from kuratering.hendelser h
      where h.gren = p_gren and h.hendelse = 'til_kontroll' and h.revisjon = p_revisjon
    );
end;
$$;
