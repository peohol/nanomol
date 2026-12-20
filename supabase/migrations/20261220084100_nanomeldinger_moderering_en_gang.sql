-- Nanomeldingene: «kan jeg moderere denne samtalen?» avgjøres én gang per
-- samtale, ikke én gang per melding (#1077).
--
-- `intern.nanoside` og `intern.nanoendringer` regner svaret ut i fellesuttrykket
-- `c` og bruker det både i svaret og som argument for hver melding. Postgres
-- fletter et fellesuttrykk som brukes ett sted, inn der det brukes, og da ble
-- `intern.kan_moderere_nanosamtale` kalt på nytt for hver melding: 81 ganger
-- per samtale når panelet åpnes med 80 meldinger (målt på Postgres 17).
-- `as materialized` gjør at `c` regnes ut én gang. Ellers er funksjonene ordrett
-- som i 20261215050000_nanomeldinger.sql, og svaret er det samme.
--
-- Tilbakeføring: de samme definisjonene uten `materialized`.

create or replace function intern.nanoside(samtale uuid, for_nr bigint, antall integer)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  with c as materialized (
    select x.*, intern.kan_moderere_nanosamtale(x.id) as kan_moderere
    from public.nanosamtaler x where x.id = nanoside.samtale
  ),
  n as (
    select least(greatest(coalesce(nanoside.antall, 40), 1), 100) as antall
  ),
  side as (
    select m.*
    from public.nanomeldinger m
    where m.samtale_id = nanoside.samtale
      and (nanoside.for_nr is null or m.nr < nanoside.for_nr)
      and m.skrevet_kl >= now() - intern.nanomeldinger_levetid()
    order by m.nr desc
    limit (select n.antall + 1 from n)
  )
  select jsonb_build_object(
    'samtale', c.id,
    'meldinger', coalesce((
      select jsonb_agg(intern.nanomelding_json(s, c.fagmiljo_id is null, c.kan_moderere) order by s.nr)
      from (select * from side order by side.nr desc limit (select n.antall from n)) s
    ), '[]'::jsonb),
    'flere_eldre', (select count(*) from side) > (select n.antall from n),
    'siste_endring', c.siste_endring,
    'kan_moderere', c.kan_moderere
  ) || intern.nano_uleste(c.id)
  from c
$$;

create or replace function intern.nanoendringer(samtale uuid, etter bigint, fra_nr bigint)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  with c as materialized (
    select x.*, intern.kan_moderere_nanosamtale(x.id) as kan_moderere
    from public.nanosamtaler x where x.id = nanoendringer.samtale
  ),
  endret as (
    select m.*
    from public.nanomeldinger m
    where m.samtale_id = nanoendringer.samtale
      and m.endring > coalesce(nanoendringer.etter, 0)
      and (nanoendringer.fra_nr is null or m.nr >= nanoendringer.fra_nr)
      and m.skrevet_kl >= now() - intern.nanomeldinger_levetid()
    order by m.endring
    limit 201
  ),
  t as (
    select count(*) > 200 as forny from endret
  )
  select jsonb_build_object(
    'samtale', c.id,
    'tilgang', true,
    'forny', t.forny,
    'meldinger', case when t.forny then '[]'::jsonb else coalesce((
      select jsonb_agg(intern.nanomelding_json(s, c.fagmiljo_id is null, c.kan_moderere) order by s.nr) from endret s
    ), '[]'::jsonb) end,
    'siste_endring', c.siste_endring,
    'levende', case when c.siste_sletting > coalesce(nanoendringer.etter, 0) and not t.forny then coalesce((
      select jsonb_agg(m.nr order by m.nr)
      from public.nanomeldinger m
      where m.samtale_id = c.id
        and (nanoendringer.fra_nr is null or m.nr >= nanoendringer.fra_nr)
        and m.skrevet_kl >= now() - intern.nanomeldinger_levetid()
    ), '[]'::jsonb) end,
    'kan_moderere', c.kan_moderere
  ) || intern.nano_uleste(c.id)
  from c, t
$$;
