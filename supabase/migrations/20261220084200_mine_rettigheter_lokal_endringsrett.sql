-- `public.mine_rettigheter()` får feltet `lokal_endringsrett` (#1077, bestilt
-- av #1076): det samme svaret som `public.kan_endre_lokalt_innhold()`, så
-- appen kan hente det i kallet den alt gjør ved oppstart og ved fokus, i
-- stedet for i et eget kall hver gang.
--
-- Feltet kaller funksjonen, så de to kan ikke komme i utakt.
-- `public.kan_endre_lokalt_innhold()` står urørt for åpne økter og for
-- klienter som ikke leser feltet. Ellers er funksjonen ordrett som i
-- 20261127193000_funksjonsbrytere.sql.
--
-- Tilbakeføring: definisjonen fra 20261127193000 (uten feltet). En klient som
-- ikke finner feltet, spør `kan_endre_lokalt_innhold()` som før.

create or replace function public.mine_rettigheter()
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select intern.krev_aktivt_medlemskap();
  with opprett as (
    select coalesce(jsonb_agg(intern.fagmiljoreferanse(f) order by f.navn), '[]'::jsonb) as i
    from public.fagmiljoer f
    where intern.opprettelsesavslag((select auth.uid()), f.id) is null
  ),
  arkitekt as (
    select public.er_systemarkitekt() as er
  ),
  egne as (
    select public.mine_egne_fagmiljoer() as ider
  )
  select jsonb_build_object(
    'systemarkitekt', arkitekt.er,
    'administrerer', coalesce((
      select jsonb_agg(intern.fagmiljoreferanse(f) order by f.navn)
      from public.fagmiljoer f
      where f.id = any (public.mine_administrerte_fagmiljoer())
    ), '[]'::jsonb),
    'arbeidsfagmiljo', (
      select intern.fagmiljoreferanse(f)
      from public.fagmiljoer f
      where f.id = intern.arbeidsfagmiljo((select auth.uid()))
    ),
    'mine_fagmiljoer', coalesce((
      select jsonb_agg(intern.fagmiljoreferanse(f) order by f.navn)
      from public.fagmiljoer f
      where f.id = any (egne.ider)
    ), '[]'::jsonb),
    'velgbare_fagmiljoer', coalesce((
      select jsonb_agg(intern.fagmiljoreferanse(f) order by f.navn)
      from public.fagmiljoer f
      where f.status = 'aktiv' and (arkitekt.er or f.id = any (egne.ider))
    ), '[]'::jsonb),
    'stoffregister', intern.har_registerrett((select auth.uid())),
    'opprett_bruker', jsonb_array_length(opprett.i) > 0,
    'opprett_bruker_i', opprett.i,
    'redaktor', exists (select 1 from intern.aktive_redaktoransvar((select auth.uid()))),
    'behandler_forslag', intern.har_endringsrett_noe((select auth.uid())),
    'funksjoner', public.mine_funksjoner(),
    'lokal_endringsrett', public.kan_endre_lokalt_innhold()
  )
  from opprett, arkitekt, egne
$$;
