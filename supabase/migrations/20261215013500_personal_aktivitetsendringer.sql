-- Aktivitetene i den samlede endringshistorikken (#957 del 3,
-- docs/personal.md §8.7, docs/personal-aktiviteter.md §15).
--
-- «Endringshistorikk» i kalenderen viser endringene av statusene etter
-- tidspunktet de ble gjort (`public.personal_endringshistorikk`). Her kommer
-- endringene av de felles aktivitetene med, lest av den samme loggen som
-- historikken for én aktivitet (`personal.aktivitetslogg`). Ingenting nytt
-- lagres, og ingen får se mer enn før:
--
-- 1. `personal.leser_aktivitetshistorikk(fagmiljø, rot, ident)`: hvem som
--    leser loggen for en aktivitet uten å være lokal administrator (eieren
--    av en del, og den som eide en del da aktiviteten ble slettet). Regelen
--    sto i `personal_aktivitetslogg`, og står nå ett sted.
-- 2. `personal.aktivitetsforing_json(føring, alle, ident)`: en føring slik
--    svarene gir den, med bare den innloggedes deler når hen ikke er lokal
--    administrator.
-- 3. `public.personal_aktivitetslogg`: det samme svaret, bygd av de to. Hver
--    føring har i tillegg roten, og aktøren medarbeideren kontoen er i
--    fagmiljøet (så «Utført av» i oversikten er den samme personen for
--    statuser og aktiviteter).
-- 4. `public.personal_aktivitetsendringer(fagmiljø, søk)`: føringene i et
--    tidsrom, på tvers av aktivitetene: alle for den lokale administratoren,
--    og for andre bare endringene av delene de eier (de samme som
--    `personal_aktivitetslogg` gir dem, aktivitet for aktivitet). En
--    vaktplanansvarlig får altså ingen generell tilgang til aktivitetene.
--    Sidevis som `personal_endringshistorikk`: de nyeste først til grensen,
--    og `neste` der neste henting begynner.
-- 5. En indeks på tidspunktet i loggen, for oppslaget i 4.
-- 6. `public.personal_gjenopprett_aktivitetsforekomst`: en forekomst som
--    «fulgte serien» i versjonen, gjenopprettes bare når datoen var en
--    forekomst etter regelen raden hadde da (kontrollen av #961). Er regelen
--    endret imellom, fantes ikke forekomsten i versjonen, og en sletting av
--    den ble før opphevet uten grunnlag.
--
-- Bare utvidende, bortsett fra 6, som avviser mer enn før (`22023`, som de
-- andre avvisningene der). Eldre klientversjoner virker som før: svaret fra
-- `personal_aktivitetslogg` har bare fått nye felt.
--
-- Tilbakeføring: en ny migrasjon som fjerner `personal_aktivitetsendringer`,
-- indeksen og de tre hjelpefunksjonene, og setter `personal_aktivitetslogg`
-- og `personal_gjenopprett_aktivitetsforekomst` tilbake til definisjonene i
-- 20261215010000_personal_aktivitetshistorikk.sql.

-- --- 1. Hvem som leser loggen for en aktivitet --------------------------------------------------

-- Den som eier en del av aktiviteten nå, eller eide en del da den ble slettet
-- i sin helhet (føringen som slettet den, har delene slik de sto). Den lokale
-- administratoren leser alle og spørres ikke her.
create function personal.leser_aktivitetshistorikk(fagmiljo uuid, rot uuid, ident uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from personal.aktivitetsserier s
    where s.rot = leser_aktivitetshistorikk.rot and s.fagmiljo_id = leser_aktivitetshistorikk.fagmiljo
      and personal.eierident(s.eier, s.eier_som) = leser_aktivitetshistorikk.ident
  ) or jsonb_array_length(personal.egne_deler(
    (personal.aktivitetens_sletting(leser_aktivitetshistorikk.fagmiljo, leser_aktivitetshistorikk.rot)).foer,
    leser_aktivitetshistorikk.ident
  )) > 0
$$;

revoke all on function personal.leser_aktivitetshistorikk(uuid, uuid, uuid) from public, anon, authenticated, service_role;

-- --- 2. En føring slik svarene gir den ---------------------------------------------------------

-- Føringen med roten, merket for en gjenoppretting (`gjenoppretting`, bare
-- når den var det), aktøren (kontoen, navnet og medarbeideren kontoen er i
-- fagmiljøet) og aktiviteten før og etter: hele for den lokale
-- administratoren (`alle`), ellers bare delene `ident` eier. Bildene gis som
-- de er lagret, også de tomme feltene i dem.
create function personal.aktivitetsforing_json(foring personal.aktivitetslogg, alle boolean, ident uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_strip_nulls(jsonb_build_object(
    'gjenoppretting', (
      select jsonb_build_object('versjon', g.versjon, 'foer', nullif(g.versjon_foer, false), 'omfang', g.omfang)
      from personal.aktivitetsgjenopprettinger g where g.logg_id = (foring).id
    )
  )) || jsonb_build_object(
    'id', (foring).id, 'rot', (foring).rot, 'tid', (foring).tid, 'handling', (foring).handling, 'omfang', (foring).omfang, 'dato', (foring).dato,
    'aktor', case when (foring).aktor is not null then jsonb_strip_nulls(jsonb_build_object(
      'id', (foring).aktor,
      'navn', personal.kontonavn((foring).aktor),
      'medarbeider', (select m.id from personal.medarbeidere m where m.fagmiljo_id = (foring).fagmiljo_id and m.bruker_id = (foring).aktor)
    )) end,
    'foer', case when alle then (foring).foer else personal.egne_deler((foring).foer, ident) end,
    'etter', case when alle then (foring).etter else personal.egne_deler((foring).etter, ident) end
  )
$$;

revoke all on function personal.aktivitetsforing_json(personal.aktivitetslogg, boolean, uuid) from public, anon, authenticated, service_role;

-- --- 3. Loggen for én aktivitet ----------------------------------------------------------------

-- Som i 20261215010000_personal_aktivitetshistorikk.sql. Endret: hvem som
-- leser, og føringene, kommer fra de to felles funksjonene over.
create or replace function public.personal_aktivitetslogg(fagmiljo uuid, rot uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  meg constant uuid := (select auth.uid());
  r constant text := personal.krev_tilgang(personal_aktivitetslogg.fagmiljo, 'createActivity');
  alle boolean;
  ident uuid;
begin
  perform intern.krev_funksjon('personal-aktiviteter', personal_aktivitetslogg.fagmiljo);
  ident := personal.aktivitetsident(personal_aktivitetslogg.fagmiljo, meg);
  alle := personal.kan(r, 'manageActivities');
  if not alle and not personal.leser_aktivitetshistorikk(personal_aktivitetslogg.fagmiljo, personal_aktivitetslogg.rot, ident) then
    raise exception 'Aktiviteten finnes ikke.' using errcode = 'P0002';
  end if;
  return coalesce((
    select jsonb_agg(personal.aktivitetsforing_json(l, alle, ident) order by l.id)
    from personal.aktivitetslogg l
    where l.fagmiljo_id = personal_aktivitetslogg.fagmiljo and l.rot = personal_aktivitetslogg.rot
      -- Andre enn den lokale administratoren ser bare endringene av delene de eide.
      and (alle or personal.egne_deler(l.foer, ident) is distinct from personal.egne_deler(l.etter, ident))
  ), '[]'::jsonb);
end;
$$;

-- --- 4. Føringene i et tidsrom -----------------------------------------------------------------

create index aktivitetslogg_tid on personal.aktivitetslogg (fagmiljo_id, tid);

-- Endringene av aktivitetene i fagmiljøet etter tidspunktet de ble gjort.
-- `sok`: `kl_fra` og `kl_til` (til, men ikke med; høyst 92 døgn) og valgfritt
-- `grense` (antall føringer, 1–1000, ellers 200). De nyeste føringene kommer
-- først til grensen er nådd, og alltid alle med det samme tidspunktet:
-- `neste` er tidspunktet neste henting går til (som `kl_til`), eller står tom
-- når alt er med. `revisjoner` har revisjonen hver aktivitet i svaret har nå
-- (til en gjenoppretting fra historikken).
create function public.personal_aktivitetsendringer(fagmiljo uuid, sok jsonb)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  f constant uuid := personal_aktivitetsendringer.fagmiljo;
  meg constant uuid := (select auth.uid());
  r constant text := personal.krev_tilgang(f, 'createActivity');
  s constant jsonb := personal_aktivitetsendringer.sok;
  alle boolean;
  ident uuid;
  kl_fra timestamptz;
  kl_til timestamptz;
  grense integer;
  svar jsonb;
begin
  perform intern.krev_funksjon('personal-aktiviteter', f);
  if jsonb_typeof(s) is distinct from 'object'
     or exists (select 1 from jsonb_object_keys(s) k where k not in ('kl_fra', 'kl_til', 'grense')) then
    raise exception 'Søket har feil form.' using errcode = '22023';
  end if;
  begin
    kl_fra := (s ->> 'kl_fra')::timestamptz;
    kl_til := (s ->> 'kl_til')::timestamptz;
    grense := coalesce((s ->> 'grense')::integer, 200);
  exception when others then
    raise exception 'Søket har feil form.' using errcode = '22023';
  end;
  if kl_fra is null or kl_til is null or kl_til <= kl_fra or kl_til - kl_fra > interval '92 days' or grense not between 1 and 1000 then
    raise exception 'Søket må ha et tidsrom på høyst 92 døgn og en grense på 1–1000 føringer.' using errcode = '22023';
  end if;
  ident := personal.aktivitetsident(f, meg);
  alle := personal.kan(r, 'manageActivities');

  with i_tidsrommet as materialized (
    select l as foring, l.id, l.rot, l.tid
    from personal.aktivitetslogg l
    where l.fagmiljo_id = f and l.tid >= kl_fra and l.tid < kl_til
  ),
  -- Aktivitetene den innloggede leser loggen for, avgjort én gang per aktivitet.
  lesbare as materialized (
    select x.rot from (select distinct y.rot from i_tidsrommet y) x
    where alle or personal.leser_aktivitetshistorikk(f, x.rot, ident)
  ),
  synlige as materialized (
    select l.foring, l.id, l.rot, l.tid, row_number() over (order by l.tid desc, l.id desc) as nr
    from i_tidsrommet l
    where l.rot in (select b.rot from lesbare b)
      -- Andre enn den lokale administratoren ser bare endringene av delene de eide.
      and (alle or personal.egne_deler((l.foring).foer, ident) is distinct from personal.egne_deler((l.foring).etter, ident))
  ),
  -- Tidspunktet for føringen ved grensen: alt fra og med det er med.
  kutt as (select x.tid from synlige x where x.nr = grense),
  med as (select x.* from synlige x where x.tid >= coalesce((select k.tid from kutt k), kl_fra))
  select jsonb_build_object(
    'rader', coalesce((select jsonb_agg(personal.aktivitetsforing_json(m.foring, alle, ident) order by m.id) from med m), '[]'::jsonb),
    'revisjoner', coalesce((
      select jsonb_object_agg(y.rot, y.revisjon) from personal.aktivitetsrotter y where y.rot in (select m.rot from med m)
    ), '{}'::jsonb),
    'kl_fra', coalesce((select k.tid from kutt k), kl_fra),
    'kl_til', kl_til
  ) || coalesce((
    select jsonb_build_object('neste', k.tid) from kutt k where exists (select 1 from synlige x where x.tid < k.tid)
  ), '{}'::jsonb)
  into svar;
  return svar;
end;
$$;

comment on function public.personal_aktivitetsendringer(uuid, jsonb) is
  'Endringene av de felles aktivitetene i fagmiljøet etter tidspunktet de ble gjort, sidevis: alle for den lokale administratoren, ellers bare endringene av delene den innloggede eier (#957, docs/personal-aktiviteter.md §15).';

revoke all on function public.personal_aktivitetsendringer(uuid, jsonb) from public, anon, authenticated, service_role;
grant execute on function public.personal_aktivitetsendringer(uuid, jsonb) to authenticated;

-- --- 6. Én forekomst: bare en dato regelen i versjonen hadde -----------------------------------

-- Er datoen en opprinnelig forekomst i raden slik den står i et bilde av
-- aktiviteten: innenfor radens dager, og regnet ut av regelen raden hadde?
create function personal.er_forekomst_i_bilderad(e jsonb, dato date)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select jsonb_typeof(e -> 'regel') = 'object'
    and er_forekomst_i_bilderad.dato between (personal.radens_dager(e)).fra and (personal.radens_dager(e)).til
    and exists (
      select 1 from personal.gjentakelse_datoer((e ->> 'start')::date, e -> 'regel', er_forekomst_i_bilderad.dato, er_forekomst_i_bilderad.dato)
    )
$$;

revoke all on function personal.er_forekomst_i_bilderad(jsonb, date) from public, anon, authenticated, service_role;

-- Som i 20261215010000_personal_aktivitetshistorikk.sql. Endret: raden
-- forekomsten fulgte i versjonen, er den der datoen var en forekomst etter
-- regelen (`er_forekomst_i_bilderad`), ikke bare en dato innenfor radens dager.
create or replace function public.personal_gjenopprett_aktivitetsforekomst(fagmiljo uuid, logg bigint, foer boolean, serie uuid, dato date, revisjon integer)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  f constant uuid := personal_gjenopprett_aktivitetsforekomst.fagmiljo;
  meg constant uuid := (select auth.uid());
  hvilken constant date := personal_gjenopprett_aktivitetsforekomst.dato;
  fra_foer constant boolean := coalesce(personal_gjenopprett_aktivitetsforekomst.foer, false);
  l personal.aktivitetslogg;
  s personal.aktivitetsserier;
  naa personal.aktivitetsunntak;
  bilde jsonb;
  e jsonb;
  u jsonb;
  svar jsonb;
begin
  perform personal.krev_skrivetilgang(f, 'createActivity');
  perform intern.krev_funksjon('personal-aktiviteter', f);
  if hvilken is null then
    raise exception 'Gjenopprettingen har feil form.' using errcode = '22023';
  end if;
  s := personal.las_aktivitet(f, personal_gjenopprett_aktivitetsforekomst.serie, personal_gjenopprett_aktivitetsforekomst.revisjon);
  select * into l from personal.aktivitetslogg y
  where y.id = personal_gjenopprett_aktivitetsforekomst.logg and y.fagmiljo_id = f and y.rot = s.rot;
  if l.id is null then
    raise exception 'Versjonen finnes ikke i historikken.' using errcode = 'P0002';
  end if;
  -- Raden forekomsten hørte til i versjonen: den med et unntak for datoen, ellers den som gjaldt datoen.
  select x.e, x.u into e, u
  from (
    select v.e, (
      select w from jsonb_array_elements(coalesce(v.e -> 'unntak', '[]'::jsonb)) w where (w ->> 'dato')::date = hvilken limit 1
    ) as u
    from jsonb_array_elements(coalesce(case when fra_foer then l.foer else l.etter end, '[]'::jsonb)) v(e)
    where v.e ->> 'opprinnelig' is null and jsonb_typeof(v.e -> 'regel') = 'object'
  ) x
  where x.u is not null or personal.er_forekomst_i_bilderad(x.e, hvilken)
  order by (x.u is not null) desc
  limit 1;
  if e is null or u ->> 'art' = 'utlost' then
    raise exception 'Forekomsten kan ikke gjenopprettes fra denne versjonen.' using errcode = '22023';
  end if;
  if (personal.aktivitetsmyndighet('fagmiljo', f, null, personal.eierident_json(e), meg)).administrere is not true then
    raise exception 'Du kan bare gjenopprette aktiviteter du eier. Be den lokale administratoren om å gjenopprette denne.' using errcode = '42501';
  end if;
  -- Forekomsten slik den står nå: en dato i serien som ikke står for seg selv.
  select * into naa from personal.aktivitetsunntak x where x.serie_id = s.id and x.dato = hvilken;
  if naa.art = 'utlost' or exists (select 1 from personal.aktivitetsserier x where x.rot = s.rot and x.opprinnelig = hvilken) then
    raise exception 'Forekomsten står for seg selv og endres der.' using errcode = '22023';
  end if;
  if s.regel is null or not personal.er_aktivitetsdato(s, hvilken) then
    raise exception 'Forekomsten finnes ikke i serien.' using errcode = '22023';
  end if;
  if u ->> 'art' = 'endret' then
    perform personal.krev_gyldig_aktivitet(f, personal.aktivitet_fra_bilde(e, u) - 'regel', null,
      (select k.nokkel from personal.aktivitetskategorier k where k.id = s.kategori_id));
  end if;
  bilde := personal.rot_json(s.rot, false);
  delete from personal.aktivitetsunntak x where x.serie_id = s.id and x.dato = hvilken;
  if u is not null then
    perform personal.skriv_aktivitetsunntak(f, s.id, jsonb_build_array(u));
  end if;
  if cardinality(personal.ulike_aktivitetsrader(bilde, personal.rot_json(s.rot, false))) = 0 then
    raise exception 'Forekomsten står allerede slik.' using errcode = '22023';
  end if;
  begin
    svar := personal.logg_aktivitet(f, s.rot, 'gjenopprettet', 'bare_denne',
      least(coalesce(naa.ny_dato, hvilken), coalesce((u ->> 'ny_dato')::date, hvilken)), bilde);
  exception when sqlstate '23514' or sqlstate '22023' then
    raise exception 'Forekomsten går ikke sammen med det som står i serien nå. Den kan ikke gjenopprettes.' using errcode = '22023';
  end;
  insert into personal.aktivitetsgjenopprettinger (logg_id, versjon, versjon_foer, omfang)
  values ((svar ->> 'logg')::bigint, l.id, fra_foer, 'bare_denne');
  return svar;
end;
$$;
