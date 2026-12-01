-- Figurene (SVG) på fagsidene (#655, `docs/faginnhold.md`, «Figurene»).
--
-- 1. Søket i hele kunnskapsbasen leser alle fagsidene med `les_stoffer` og
--    trenger bare teksten, også bildetekstene. En figur kan være opptil
--    500 kB, så SVG-en i hver figur blir tom her. `les_stoff` (siden som
--    vises, historikken og kurateringsgrenene) gir den som før. Svaret har
--    ellers samme form, rekkefølge og innhold, og en side uten figurer gir
--    nøyaktig det samme som før.
--
--    JSON-teksten Postgres skriver, har alltid formen `"svg": "…"` for
--    nøkkelen, med anførselstegnene og skråstrekene i strengen escapet, så
--    uttrykket finner bare verdien til nøkkelen `svg`. Det kjøres bare når
--    svaret har en figur, og tar omtrent like lang tid som å skrive svaret
--    som tekst én gang (målt i testdatabasen: 0,2 s for 12 MB med 20 figurer
--    på 500 kB); uten det ville hver figur gått til hver bruker med søket.
--
-- 2. Serveren renser figurene en agent skriver, før databasen ser dem
--    (`src/kuratering/endepunkt.ts`). `kuratering_agent_kjent` lar den først
--    kontrollere agentnøkkelen, så rensingen bare gjøres for en kjent agent.
--    Den sier bare ja eller nei, og bare til serveren (tjenesterollen).

create or replace function public.les_stoffer(sidetilstand public.objekttilstand)
returns jsonb
language plpgsql
stable
set search_path = ''
as $$
declare
  ut jsonb;
begin
  ut := public.stoffsider_som_json(
    (select coalesce(array_agg(s.objekt_id), '{}') from public.infosider s where s.tilstand = les_stoffer.sidetilstand),
    les_stoffer.sidetilstand
  );
  if jsonb_path_exists(ut, 'lax $.** ? (@.type == "figur")') then
    ut := regexp_replace(ut::text, '"svg": "[^"\\]*(?:\\.[^"\\]*)*"', '"svg": ""', 'g')::jsonb;
  end if;
  return ut;
end
$$;

create function public.kuratering_agent_kjent(nokkel text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(char_length(nokkel) between 32 and 200, false) and exists (
    select 1
    from kuratering.agenter x
    where x.aktiv and x.nokkel_sha256 = encode(sha256(convert_to(nokkel, 'UTF8')), 'hex')
  );
$$;

comment on function public.kuratering_agent_kjent(text) is
  'Sant når agentnøkkelen tilhører en aktiv agent. Bare for serveren, før den renser figurene en agent skriver (docs/kurateringsgrener.md).';

revoke all on function public.kuratering_agent_kjent(text) from public, anon, authenticated, service_role;
grant execute on function public.kuratering_agent_kjent(text) to service_role;
