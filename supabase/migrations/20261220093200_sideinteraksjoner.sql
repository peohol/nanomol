-- Interaksjonene på en fagside leses i ett kall fra virkestoffene siden er
-- koblet til (#695), og oppslaget leser ikke lenger hele interaksjonstabellen
-- (#478). Se `docs/legemiddeldata.md`, «Slik interaksjonene vises».
--
-- Før: nettleseren ventet på `les_legemidler`, regnet ut ATC-kodene av
-- preparatene (`interaksjonsnokler`) og kalte så `les_interaksjoner` med dem.
-- De tre kallene `les_stoff` → `les_legemidler` → `les_interaksjoner` gikk
-- etter hverandre. `les_interaksjoner` tok dessuten 2–9 s i produksjonen og
-- nådde tidsgrensen for metadon: planleggeren anslo ni tusen treff for
-- prefiksene og leste derfor hele `interaksjon` (11 000 rader, 45 MB) for å
-- finne 89 (målt 20.12.2026: 2,3 s av 2,4 s gikk med til det). De to stegene
-- under tok hver for seg 1 ms og 9–25 ms.
--
-- `les_sideinteraksjoner(virkestoff_ider)` gir nøklene og interaksjonene for
-- én side i ett kall, så appen kan starte det samtidig med `les_legemidler`:
--
-- 1. Nøklene er ATC-kodene til preparatene med bare sidens virkestoff, og
--    virkestoffene selv (de koblede og saltene deres) — regelen fra
--    `interaksjonsnokler` i appen, på de samme radene `les_legemidler` gir.
--    `legemiddeldata.test.ts` sammenligner de to for hvert virkestoff.
-- 2. ID-ene til interaksjonene finnes i oppslaget og legges i en variabel.
--    Da slås interaksjonene opp på dem, i stedet for at tabellen leses i sin
--    helhet.
-- 3. Bare relevansene seksjonen viser («Bør unngås» og «Forholdsregler bør
--    tas») er med: de andre ble lest og kastet.
--
-- `les_interaksjoner` står urørt for åpne økter som kjører forrige versjon av
-- appen, og fjernes i en senere migrasjon. `les_interaksjonssok`, som gir
-- søket navnene for alle sidene i ett kall, er ikke endret.

create function public.les_sideinteraksjoner(virkestoff_ider text[])
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  koblet text[] := coalesce(virkestoff_ider, '{}'::text[]);
  egne text[];
  styrker text[];
  atc_koder text[];
  prefikser text[];
  interaksjons_ider text[];
begin
  perform intern.krev_aktivt_medlemskap();
  if array_position(koblet, null) is not null then
    raise exception 'Ugyldig liste over virkestoff.' using errcode = '22023';
  end if;
  -- Samme grenser som søkedataene: høyst 50 virkestoff, hver ID høyst 100 tegn.
  perform legemiddeldata.kontroller_sider(jsonb_build_array(to_jsonb(koblet)));

  -- Sidens virkestoff: de koblede og saltene deres. Listene sorteres etter
  -- tegnkodene, som appen sorterte dem, uansett databasens språkoppsett.
  select coalesce(array_agg(x.id order by x.id), '{}')
  into egne
  from (
    select k.id collate "C" as id from unnest(koblet) as k(id)
    union
    select salt.id collate "C"
    from legemiddeldata.virkestoff v
    cross join lateral jsonb_array_elements_text(
      case when jsonb_typeof(v.data -> 'salter') = 'array' then v.data -> 'salter' else '[]'::jsonb end
    ) as salt(id)
    where v.fest_id = any (koblet)
  ) x;

  -- Preparatene siden viser, som `les_legemidler`: de som ikke er utgått, med
  -- et av sidens virkestoff med en styrke som ikke er utgått, eller uten styrke.
  select coalesce(array_agg(s.fest_id), '{}')
  into styrker
  from legemiddeldata.virkestoff_styrke s
  where s.virkestoff_id = any (egne) and s.utgatt_kl is null;

  -- ATC-kodene til dem som bare har sidens virkestoff: kombinasjonspreparatenes
  -- koder ville tatt med interaksjonene til de andre virkestoffene.
  select coalesce(array_agg(a.kode order by a.kode), '{}')
  into atc_koder
  from (
    select distinct (m.data -> 'atc' ->> 'kode') collate "C" as kode
    from legemiddeldata.merkevare m
    where m.utgatt_kl is null
      and (m.data -> 'virkestoff_med_styrke' ?| styrker or m.data -> 'virkestoff_uten_styrke' ?| egne)
      and coalesce(m.data -> 'atc' ->> 'kode', '') <> ''
      and not exists (
        select 1
        from jsonb_array_elements_text(m.data -> 'virkestoff_uten_styrke') as u(id)
        where u.id <> all (egne)
      )
      and not exists (
        select 1
        from jsonb_array_elements_text(m.data -> 'virkestoff_med_styrke') as ms(id)
        join legemiddeldata.virkestoff_styrke s on s.fest_id = ms.id
        where s.virkestoff_id <> all (egne)
      )
  ) a;

  -- En kode gjelder også interaksjonene som er ført på et overordnet nivå.
  select coalesce(array_agg(distinct left(a.kode, lengde.n)), '{}')
  into prefikser
  from unnest(atc_koder) as a(kode)
  cross join lateral generate_series(1, length(a.kode)) as lengde(n);

  -- ID-ene først, i en variabel. Oppslaget har bare de aktive interaksjonene.
  select coalesce(array_agg(t.interaksjon_id), '{}')
  into interaksjons_ider
  from (
    select s.interaksjon_id from legemiddeldata.interaksjonssubstanser s where s.atc = any (prefikser)
    union
    select s.interaksjon_id from legemiddeldata.interaksjonssubstanser s where s.virkestoff_id = any (egne)
  ) t;

  return jsonb_build_object(
    'nokler', jsonb_build_object('atc', to_jsonb(atc_koder), 'virkestoff', to_jsonb(egne)),
    'interaksjoner', coalesce((
      select jsonb_agg(jsonb_build_object('id', i.fest_id) || i.data order by i.fest_id)
      from legemiddeldata.interaksjon i
      where i.fest_id = any (interaksjons_ider)
        and i.relevans in ('1', '2')
        and i.utgatt_kl is null
    ), '[]'::jsonb),
    'ikke_vurdert', coalesce((
      select jsonb_agg(jsonb_build_object('id', v.fest_id) || v.data order by v.fest_id)
      from legemiddeldata.interaksjon_ikke_vurdert v
      where v.utgatt_kl is null
        and exists (
          select 1 from unnest(prefikser) as p(kode)
          where v.data @> jsonb_build_object('atc', jsonb_build_array(jsonb_build_object('kode', p.kode)))
        )
    ), '[]'::jsonb)
  );
end;
$$;

comment on function public.les_sideinteraksjoner(text[]) is
  'Interaksjonene i FEST for en fagside, gitt virkestoffene den er koblet til: nøklene (ATC-kodene til preparatene med bare sidens virkestoff, og virkestoffene), interaksjonene med relevans 1 og 2, og ATC-kodene DMP ikke har vurdert. For aktive medlemmer.';

revoke all on function public.les_sideinteraksjoner(text[])
  from public, anon, authenticated, service_role;

grant execute on function public.les_sideinteraksjoner(text[]) to authenticated;

notify pgrst, 'reload schema';
