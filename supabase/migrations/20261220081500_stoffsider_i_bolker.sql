-- Søket i hele kunnskapsbasen leser fagsidene i bolker, og bare dem som er
-- endret (#696, `docs/faginnhold.md`, «Søket i hele kunnskapsbasen»).
--
-- `les_stoffer` bygger alle fagsidene i én setning. I produksjonen er det nå
-- om lag 16 MB JSON (146 sider, 5 700 kort, 5 400 referanser), og kallet når
-- tidsgrensen i tre av fire forsøk (målt 20.12.2026). Søket i innholdet
-- virket da bare i nettlesere som hadde et eldre mellomlager.
--
-- 1. `les_stoffsideversjoner` gir ID-en, nøkkelen og en versjon for hver
--    fagside i tilstanden, i samme rekkefølge som `les_stoffer` (etter
--    navnet). Versjonen er et avtrykk av alt svaret for siden bygges av:
--    nøkkelen og navnet, og revisjonen (og den publiserte revisjonen) av
--    siden, kortene på den og referansene de siterer. Revisjonene er
--    uforanderlige, så samme versjon betyr samme svar. Den leser bare de små
--    tabellene med tilstander og koblinger, aldri innholdet.
--
-- 2. `les_stoffer_utvalg` gir de valgte sidene på nøyaktig samme form som
--    `les_stoffer`, også figurene uten SVG-en. Høyst 25 sider per kall, så
--    hvert svar er lite og raskt. Satt sammen (sidene etter navnet,
--    referansene én gang, sortert på ID) er bolkene lik `les_stoffer`
--    (`src/__tests__/stoffsidebolker.test.ts`).
--
-- Begge kjører som den som kaller dem (ikke `security definer`), gjennom de
-- samme tabellene og den samme visningen som `les_stoffer`, så radsikkerheten
-- gjelder uendret: en vanlig bruker får det publiserte, og utkastene bare den
-- som kan se dem.
--
-- `les_stoffer` står urørt for åpne økter som kjører forrige versjon av
-- appen, og fjernes i en senere migrasjon.

create function public.les_stoffsideversjoner(sidetilstand public.objekttilstand)
returns jsonb
language plpgsql
stable
set search_path = ''
as $$
begin
  return (
    with sidene as (
      -- Som `stoffsider_som_json`: siden er med når utgaven av den finnes.
      select s.objekt_id, s.slug, s.navn
      from public.infosider s
      join public.objekttilstander t on t.objekt_id = s.objekt_id and t.tilstand = sidetilstand
      where s.tilstand = sidetilstand
    ),
    -- Siden selv og kortene på den.
    objekter as (
      select s.objekt_id as side, s.objekt_id as objekt
      from sidene s
      union all
      select e.infoside_id, e.objekt_id
      from public.innholdselementer e
      where e.tilstand = sidetilstand and e.infoside_id in (select s.objekt_id from sidene s)
    ),
    -- Referansene siden siterer: fra panelene (på siden), kortene og teksten.
    siterte as (
      select distinct o.side, k.referanse_id as objekt
      from objekter o
      join public.referansekoblinger k on k.objekt_id = o.objekt and k.tilstand = sidetilstand
    ),
    deler as (
      select o.side, o.objekt, 'o' as del from objekter o
      union all
      select r.side, r.objekt, 'r' from siterte r
    ),
    avtrykk as (
      select
        d.side,
        md5(string_agg(
          d.del || d.objekt::text || ':' || coalesce(t.revisjon::text, '') || ':' || coalesce(p.revisjon::text, ''),
          ',' order by d.del, d.objekt
        )) as avtrykk
      from deler d
      left join public.objekttilstander t on t.objekt_id = d.objekt and t.tilstand = sidetilstand
      left join public.objekttilstander p on p.objekt_id = d.objekt and p.tilstand = 'publisert'
      group by d.side
    )
    select coalesce(
      jsonb_agg(
        jsonb_build_object(
          'id', s.objekt_id,
          'slug', s.slug,
          'versjon', md5(s.slug || E'\n' || s.navn || E'\n' || a.avtrykk)
        )
        order by lower(s.navn), s.objekt_id
      ),
      '[]'::jsonb
    )
    from sidene s
    join avtrykk a on a.side = s.objekt_id
  );
end
$$;

comment on function public.les_stoffsideversjoner(public.objekttilstand) is
  'ID-en, nøkkelen og en versjon for hver fagside i én tilstand, etter navnet. Versjonen endres når noe i svaret fra les_stoff for siden endres. Radsikkerheten gjelder.';

create function public.les_stoffer_utvalg(sidetilstand public.objekttilstand, sider uuid[])
returns jsonb
language plpgsql
stable
set search_path = ''
as $$
declare
  ut jsonb;
begin
  if coalesce(cardinality(sider), 0) > 25 then
    raise exception 'For mange sider.' using errcode = '22023';
  end if;
  ut := public.stoffsider_som_json(coalesce(sider, '{}'), sidetilstand);
  -- Figurene uten SVG-en, som i `les_stoffer` (20261201083000_figurer_utenfor_sok).
  if jsonb_path_exists(ut, 'lax $.** ? (@.type == "figur")') then
    ut := regexp_replace(ut::text, '"svg": "[^"\\]*(?:\\.[^"\\]*)*"', '"svg": ""', 'g')::jsonb;
  end if;
  return ut;
end
$$;

comment on function public.les_stoffer_utvalg(public.objekttilstand, uuid[]) is
  'Fagsidene med disse ID-ene i én tilstand, på samme form som les_stoffer (figurene uten SVG), høyst 25 om gangen. Radsikkerheten gjelder.';

revoke all on function
  public.les_stoffsideversjoner(public.objekttilstand),
  public.les_stoffer_utvalg(public.objekttilstand, uuid[])
from public, anon, authenticated, service_role;

grant execute on function
  public.les_stoffsideversjoner(public.objekttilstand),
  public.les_stoffer_utvalg(public.objekttilstand, uuid[])
to authenticated;

notify pgrst, 'reload schema';
