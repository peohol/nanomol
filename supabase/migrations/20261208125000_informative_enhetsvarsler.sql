-- Informative varsler på enheten (#805, Peders beslutning 8.12.2026). Se
-- docs/chatvarsler.md, «Hva varselet viser», og docs/enhetsvarsler.md.
--
-- Varslene sier nå hva de gjelder («Testo har skrevet en melding i
-- Sandkasse.»), men bare på en enhet som er bundet til mottakeren: Edge-
-- funksjonen sender innholdet sammen med mottakerens konto-ID, kryptert for
-- den ene enheten, og tjenestearbeideren viser det bare når kontoen som er
-- logget inn på enheten, er den samme; ellers den nøytrale teksten. Derfor
-- gir utsendingene her også mottakeren:
--
--   1. `public.chatvarsel_hent()` gir `mottaker` (abonnementets eier) og
--      `avsendere`: navnene i profilen til dem som har skrevet de uleste
--      meldingene, den siste først, hver én gang (`null` for en slettet
--      konto). Aldri meldingsteksten. Teksten lages i
--      `supabase/functions/_delt/chatvarsel.ts`.
--   2. `public.enhetsvarsel_hent()` gir `mottaker`. Tittelen og teksten er
--      eierprosjektets, som før (for kalenderen styrt av
--      `personal.varselinnhold`, #691); ingenting av det endres her.
--
-- De uleste meldingene leses ett sted (`intern.uleste_chatmeldinger`), som
-- tellingen (`intern.gruppechat_uleste`, `intern.direktesamtale_uleste`) og
-- avsenderne bygger på; tellingen er uendret.
--
-- Ingen tabeller eller data endres. Tilbakeføring: en ny migrasjon med
-- `chatvarsel_hent`, `enhetsvarsel_hent` og de to tellefunksjonene slik de
-- står i 20261119124500_chatvarsler.sql, 20261128094500_enhetsvarsler.sql og
-- 20261118213000_chatmeny.sql / 20261118234500_direktemeldinger.sql, og
-- `drop function` på de to nye.

-- --- De uleste meldingene ------------------------------------------------------

-- De uleste meldingene fra andre i en samtale for `bruker`: forfatteren og
-- løpenummeret. Det samme utvalget som tellingen har brukt.
create function intern.uleste_chatmeldinger(slag text, samtale uuid, bruker uuid)
returns table (forfatter_id uuid, nr bigint)
language sql
stable
security definer
set search_path = ''
as $$
  select m.forfatter_id, m.nr from public.gruppemeldinger m
  where uleste_chatmeldinger.slag = 'gruppe'
    and m.gruppe_id = uleste_chatmeldinger.samtale
    and m.nr > coalesce((
      select l.lest_til_nr from public.gruppechat_lest l
      where l.gruppe_id = uleste_chatmeldinger.samtale and l.bruker_id = uleste_chatmeldinger.bruker
    ), 0)
    and m.forfatter_id is distinct from uleste_chatmeldinger.bruker
    and m.slettet_kl is null
    and m.skrevet_kl >= now() - intern.gruppechat_lagringstid()
  union all
  select m.forfatter_id, m.nr from public.direktemeldinger m
  where uleste_chatmeldinger.slag = 'direkte'
    and m.samtale_id = uleste_chatmeldinger.samtale
    and m.nr > coalesce((
      select st.lest_til_nr from public.direktesamtale_status st
      where st.samtale_id = uleste_chatmeldinger.samtale and st.bruker_id = uleste_chatmeldinger.bruker
    ), 0)
    and m.forfatter_id is distinct from uleste_chatmeldinger.bruker
    and m.slettet_kl is null
    and m.skrevet_kl >= now() - intern.direktemelding_lagringstid()
$$;

revoke all on function intern.uleste_chatmeldinger(text, uuid, uuid) from public, anon, authenticated, service_role;

comment on function intern.uleste_chatmeldinger(text, uuid, uuid) is
  'De uleste meldingene fra andre i en gruppechat eller direktesamtale for brukeren (forfatter og løpenummer), uten tekst. Felles for tellingen og avsenderne i chatvarslene (#805).';

create or replace function intern.gruppechat_uleste(gruppe uuid, bruker uuid default auth.uid())
returns integer
language sql
stable
security definer
set search_path = ''
as $$
  select count(*)::integer from intern.uleste_chatmeldinger('gruppe', gruppechat_uleste.gruppe, gruppechat_uleste.bruker)
$$;

create or replace function intern.direktesamtale_uleste(samtale uuid, bruker uuid)
returns integer
language sql
stable
security definer
set search_path = ''
as $$
  select count(*)::integer from intern.uleste_chatmeldinger('direkte', direktesamtale_uleste.samtale, direktesamtale_uleste.bruker)
$$;

-- Hvem som har skrevet de uleste meldingene: navnene i profilen, den siste
-- først, hver én gang, og `null` for en konto som er slettet. Bare til
-- teksten i varselet på mottakerens enhet.
create function intern.chatvarsel_avsendere(slag text, samtale uuid, bruker uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(jsonb_agg(
    case when p.id is null then null
      else jsonb_build_object('id', p.id, 'first_name', p.first_name, 'last_name', p.last_name, 'username', p.username) end
    order by a.siste desc
  ), '[]'::jsonb)
  from (
    select u.forfatter_id, max(u.nr) as siste
    from intern.uleste_chatmeldinger(chatvarsel_avsendere.slag, chatvarsel_avsendere.samtale, chatvarsel_avsendere.bruker) u
    group by u.forfatter_id
  ) a
  left join public.profiles p on p.id = a.forfatter_id
$$;

revoke all on function intern.chatvarsel_avsendere(text, uuid, uuid) from public, anon, authenticated, service_role;

comment on function intern.chatvarsel_avsendere(text, uuid, uuid) is
  'Navnene til dem som har skrevet de uleste meldingene i samtalen for mottakeren, den siste først; null for slettede kontoer. Bare til chatvarslene på enheten (#805, docs/chatvarsler.md).';

-- --- Utsendingene ----------------------------------------------------------------

create or replace function public.chatvarsel_hent()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  kandidater jsonb;
begin
  perform intern.rydd_chatvarselko();

  with tatt as (
    delete from intern.chatvarselko k
    where k.kl <= now() - intern.chatvarsel_ventetid()
    returning k.slag, k.samtale, k.avsender, k.kl
  )
  insert into intern.chatvarselutsendinger as u (endepunkt, slag, samtale, kl)
  select p.endepunkt, t.slag, t.samtale, max(t.kl)
  from tatt t
  cross join lateral intern.chatvarselmottakere(t.slag, t.samtale, t.avsender) m(bruker_id)
  join public.pushabonnementer p on p.bruker_id = m.bruker_id
  group by p.endepunkt, t.slag, t.samtale
  on conflict (endepunkt, slag, samtale) do update
    set kl = greatest(u.kl, excluded.kl), forsok = 0;

  with klare as (
    select u.endepunkt, u.slag, u.samtale
    from intern.chatvarselutsendinger u
    where u.neste_kl <= now() and u.forsok < intern.chatvarsel_maks_forsok()
    order by u.neste_kl
    limit 500
    for update skip locked
  ),
  tatt as (
    update intern.chatvarselutsendinger u
    set forsok = u.forsok + 1, neste_kl = now() + intern.chatvarsel_laas()
    from klare k
    where (u.endepunkt, u.slag, u.samtale) = (k.endepunkt, k.slag, k.samtale)
    returning u.endepunkt, u.slag, u.samtale, u.kl
  )
  select coalesce(jsonb_agg(
    jsonb_build_object(
      'endepunkt', t.endepunkt,
      'p256dh', p.p256dh,
      'auth', p.auth,
      'mottaker', p.bruker_id,
      'slag', t.slag,
      'samtale', t.samtale,
      'gruppenavn', g.navn,
      'kl', t.kl,
      'tilgang', intern.chatvarsel_har_tilgang(t.slag, t.samtale, p.bruker_id),
      'uleste', case t.slag
        when 'gruppe' then intern.gruppechat_uleste(t.samtale, p.bruker_id)
        else intern.direktesamtale_uleste(t.samtale, p.bruker_id)
      end
    )
    order by t.endepunkt, t.samtale
  ), '[]'::jsonb)
  into kandidater
  from tatt t
  join public.pushabonnementer p on p.endepunkt = t.endepunkt
  left join public.grupper g on t.slag = 'gruppe' and g.id = t.samtale;

  delete from intern.chatvarselutsendinger u
  using jsonb_to_recordset(kandidater) as x(endepunkt text, slag text, samtale uuid, kl timestamptz, tilgang boolean, uleste integer)
  where (u.endepunkt, u.slag, u.samtale) = (x.endepunkt, x.slag, x.samtale)
    and u.kl <= x.kl
    and (not x.tilgang or x.uleste <= 0);

  -- Avsenderne bare for varslene som sendes.
  return coalesce((
    select jsonb_agg((v - 'tilgang') || jsonb_build_object(
      'avsendere', intern.chatvarsel_avsendere(v ->> 'slag', (v ->> 'samtale')::uuid, (v ->> 'mottaker')::uuid)
    ))
    from jsonb_array_elements(kandidater) v
    where (v ->> 'tilgang')::boolean and (v ->> 'uleste')::integer > 0
  ), '[]'::jsonb);
end;
$$;

comment on function public.chatvarsel_hent() is
  'Gir varslene som skal sendes nå, med mottakeren og navnene på avsenderne av de uleste meldingene (aldri tekst), og holder dem mens de sendes. Bare for Edge-funksjonen chatvarsel-utsending. Se docs/chatvarsler.md.';

create or replace function public.enhetsvarsel_hent()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v intern.enhetsvarsler;
  enheter jsonb;
  ut jsonb := '[]'::jsonb;
begin
  perform intern.rydd_enhetsvarsler();
  for v in
    select * from intern.enhetsvarsler x
    where x.ferdig_kl is null and x.neste_kl <= now() and x.kl <= now() and x.senest_kl >= now()
      and x.forsok < intern.chatvarsel_maks_forsok()
    order by x.neste_kl, x.id
    limit 200
    for update skip locked
  loop
    select jsonb_agg(jsonb_build_object(
      'id', v.id, 'versjon', v.versjon, 'endepunkt', p.endepunkt, 'p256dh', p.p256dh, 'auth', p.auth,
      'mottaker', v.bruker_id, 'tittel', v.tittel, 'tekst', v.tekst, 'sti', v.sti, 'merke', v.merke
    ) order by p.endepunkt)
    into enheter
    from public.pushabonnementer p
    where p.bruker_id = v.bruker_id and p.endepunkt <> all (v.sendt_til);

    if enheter is null or not intern.enhetsvarsel_tillatt(v) then
      update intern.enhetsvarsler x set ferdig_kl = now() where x.id = v.id;
    else
      update intern.enhetsvarsler x
      set forsok = x.forsok + 1, neste_kl = now() + intern.chatvarsel_laas()
      where x.id = v.id;
      ut := ut || enheter;
    end if;
  end loop;
  return ut;
end;
$$;

comment on function public.enhetsvarsel_hent() is
  'Gir de planlagte varslene på enheten som skal sendes nå, med mottakeren, etter kontrollen, og holder dem mens de sendes (#600, #805). Bare for Edge-funksjonen chatvarsel-utsending. Se docs/enhetsvarsler.md.';
