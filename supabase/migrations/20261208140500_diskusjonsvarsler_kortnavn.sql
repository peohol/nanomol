-- Navnene i varslene om diskusjonene på enheten (#805, oppfølging av
-- 20261208130000_diskusjonsvarsler_pa_enheten): som de korte navnene i
-- chatten (`kortnavn` i `@delt/profil`, Peder 19.11.2026). Fornavnet; har
-- flere i lista samme fornavn, forbokstaven i etternavnet («Ola N»); har de
-- også samme forbokstav, hele navnet. Uten fornavn: `visningsnavn` (fullt
-- navn, ellers brukernavnet). En test holder den lik `kortnavn`.
create or replace function intern.varselnavn(brukere uuid[])
returns text[]
language sql
stable
security definer
set search_path = ''
as $$
  with person as (
    select b.nr,
      regexp_replace(btrim(coalesce(p.first_name, '')), '\s+', ' ', 'g') as fornavn,
      upper(left(regexp_replace(btrim(coalesce(p.last_name, '')), '\s+', ' ', 'g'), 1)) as bokstav,
      coalesce(nullif(btrim(coalesce(p.first_name, '') || ' ' || coalesce(p.last_name, '')), ''), p.username) as fullt
    from unnest(varselnavn.brukere) with ordinality b(id, nr)
    join public.profiles p on p.id = b.id
  ),
  telt as (
    select x.*,
      count(*) over (partition by lower(x.fornavn)) as sammeFornavn,
      count(*) over (partition by lower(x.fornavn), x.bokstav) as sammeBokstav
    from person x
  )
  select coalesce(array_agg(
    case
      when t.fornavn = '' then t.fullt
      when t.sammeFornavn = 1 or t.bokstav = '' then t.fornavn
      when t.sammeBokstav = 1 then t.fornavn || ' ' || t.bokstav
      else t.fullt
    end
    order by t.nr), '{}')
  from telt t
$$;

revoke all on function intern.varselnavn(uuid[]) from public, anon, authenticated, service_role;
