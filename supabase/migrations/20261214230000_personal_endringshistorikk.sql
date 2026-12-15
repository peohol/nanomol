-- Endringshistorikk og selektiv gjenoppretting i kalenderen (#957,
-- docs/personal-database.md «Endringshistorikken og gjenopprettingen»).
--
-- Lokale administratorer og vaktplanansvarlige kan se hva som har skjedd med
-- en registrering (en dag, en periode, en gjentakende status), hvem som gjorde
-- det og når, og gjenopprette én bestemt tidligere tilstand uten å rulle
-- tilbake noe annet. Ingenting nytt loggføres om selve endringene: historikken
-- leses av det som alt føres,
--
-- - `personal.endringer` (cellene, før og etter, med aktør og opphav, #955),
-- - `personal.statusseriehistorikk` (delene og unntakene per revisjon), og
-- - `personal.publiseringer` (publiseringene og tilbaketrekkingene).
--
-- Alt en handling skriver i én transaksjon, har det samme tidspunktet (`kl` er
-- `now()`), så radene fra én handling finner hverandre uten en egen nøkkel.
-- Grupperingen (samme person, to minutter), versjonene av en registrering og
-- forhåndsvisningen regnes i `_delt/personal/historikk.ts`; databasen gir de
-- skjermede radene.
--
-- 1. To indekser på `personal.endringer` for oppslagene (medarbeider og dato,
--    og tidspunktet).
-- 2. `personal.gjenopprettinger`: én rad per gjenoppretting, med henvisningen
--    til tilstanden som ble valgt (tidspunktet i historikken), omfanget og
--    datoene. Ingen kopi av innholdet: cellene føres i `endringer` som enhver
--    annen endring. Raden følger loggenes oppbevaringstid (12 måneder,
--    docs/personal-oppbevaring.md), og kontoen nulles når den slettes.
-- 3. `public.personal_registreringshistorikk(fagmiljø, medarbeider, fra, til)`:
--    radene for én medarbeider rundt et tidsrom, utvidet til hele handlingene
--    som rører det (en flytting viser begge plasseringene), cellene slik de står
--    nå, og revisjonene av medarbeiderens gjentakende statuser.
-- 4. `public.personal_endringshistorikk(fagmiljø, søk)`: radene i fagmiljøet
--    etter tidspunktet de ble gjort, for den samlede oversikten, med filtre og
--    sidevis henting.
-- 5. `public.personal_gjenopprett(fagmiljø, endringer, gjenoppretting)`:
--    lagrer gjenopprettingen som en vanlig periodeendring
--    (`personal_endre_perioder_flere`, med alle kontrollene der) og fører raden
--    i `gjenopprettinger` i den samme transaksjonen.
--
-- Tilgangen er den samme som for historikken ellers (`editCalendar`): lokale
-- administratorer og vaktplanansvarlige i fagmiljøet. Administrativt
-- vaktfritak er skjermet som i `personal_historikk`: uten `manageExemption`
-- er fritaket tatt ut av radene, og en endring av bare fritaket finnes ikke i
-- svaret, heller ikke i utvidelsen av tidsrommet eller i antallene (K-TIL-4,
-- K-DAT-1).
--
-- Bare utvidende endringer: to indekser, én ny tabell og nye funksjoner.
-- Ingen eksisterende funksjon eller rad endres, så eldre klientversjoner
-- virker som før.
--
-- Tilbakeføring: en ny migrasjon som fjerner de tre funksjonene i `public`,
-- hjelpefunksjonene `personal.synlige_endringer`, `personal.historikksvar` og
-- `personal.seriebilder`, tabellen `personal.gjenopprettinger` og indeksene.

-- --- 1. Indeksene ---------------------------------------------------------------------------

create index endringer_medarbeider_idx on personal.endringer (fagmiljo_id, medarbeider_id, dato);
create index endringer_kl_idx on personal.endringer (fagmiljo_id, kl);

-- --- 2. Gjenopprettingene -------------------------------------------------------------------

create table personal.gjenopprettinger (
  id bigint generated always as identity primary key,
  fagmiljo_id uuid not null references public.fagmiljoer (id),
  medarbeider_id uuid not null references personal.medarbeidere (id),
  -- Transaksjonens tidspunkt: det samme som radene gjenopprettingen skrev i `endringer`.
  kl timestamptz not null default now(),
  aktor uuid references public.profiles (id) on delete set null,
  omfang text not null,
  fra date not null,
  til date,
  -- Tilstanden som ble valgt: slik registreringen sto etter handlingen på
  -- tidspunktet, eller rett før den (`tilstand_foer`).
  tilstand_kl timestamptz not null,
  tilstand_foer boolean not null default false,
  constraint gjenopprettinger_omfang check (omfang in ('dag', 'periode', 'forekomst', 'fremtidige', 'gjentakelse')),
  constraint gjenopprettinger_datoer check (til is null or til >= fra),
  constraint gjenopprettinger_tilstand check (tilstand_kl <= kl)
);

create index gjenopprettinger_medarbeider_idx on personal.gjenopprettinger (fagmiljo_id, medarbeider_id, kl);

alter table personal.gjenopprettinger enable row level security;

comment on table personal.gjenopprettinger is
  'Gjenopprettingene i personalkalenderen (#957, docs/personal-database.md): hvem, når, omfanget og henvisningen til tilstanden som ble valgt. Innholdet står i endringsloggen. Ingen rader endres; loggenes oppbevaringstid gjelder.';

-- Raden står: bare slettingen av en konto nuller `aktor`.
create function personal.kontroller_gjenoppretting()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'UPDATE' and personal.bare_kontosletting(to_jsonb(old), to_jsonb(new), array['aktor']) then
    return new;
  end if;
  raise exception 'Gjenopprettingene kan ikke endres.' using errcode = '42501';
end;
$$;

revoke all on function personal.kontroller_gjenoppretting() from public, anon, authenticated, service_role;

create trigger gjenopprettinger_uendret
before update or delete on personal.gjenopprettinger
for each row execute function personal.kontroller_gjenoppretting();

-- --- 3. Det historikken leser -----------------------------------------------------------------

-- Endringsloggen slik rollen får se den: uten `manageExemption` er fritaket
-- tatt ut, og en endring av bare fritaket er ikke med (som `personal_historikk`).
-- Alle oppslagene i historikken går gjennom denne, så fritaket heller ikke
-- synes i hvilke rader eller hvor mange som finnes.
--
-- Funksjonen er med vilje uten `security definer` og uten `set search_path`:
-- bare da legger Postgres spørringen rett inn i den som kaller, så
-- indeksene på medarbeider, dato og tidspunkt brukes i stedet for at hele
-- fagmiljøets logg leses ved hvert kall. Alt i den er skjemakvalifisert, og
-- bare funksjonene under (alle med `set search_path = ''`) får kalle den.
create function personal.synlige_endringer(fagmiljo uuid, med_fritak boolean)
returns table (
  id bigint,
  medarbeider_id uuid,
  dato date,
  kl timestamptz,
  aktor uuid,
  aktor_medarbeider uuid,
  opphav text,
  foer jsonb,
  etter jsonb
)
language sql
stable
as $$
  select x.id, x.medarbeider_id, x.dato, x.kl, x.aktor, x.aktor_medarbeider, x.opphav, x.foer, x.etter
  from (
    select e.id, e.medarbeider_id, e.dato, e.kl, e.aktor, e.aktor_medarbeider, e.opphav,
      case when synlige_endringer.med_fritak then e.foer else e.foer - 'fritak' end as foer,
      case when synlige_endringer.med_fritak then e.etter else e.etter - 'fritak' end as etter
    from personal.endringer e
    where e.fagmiljo_id = synlige_endringer.fagmiljo
  ) x
  where x.foer is distinct from x.etter
$$;

revoke all on function personal.synlige_endringer(uuid, boolean) from public, anon, authenticated, service_role;

-- Radene med de gitte numrene som svaret gir dem, og aktørene de viser til.
-- En aktør er kontoen, medarbeideren kontoen var i kalenderen (#955), og om
-- kontoen var vaktplanansvarlig da; navnet og rollen slås opp én gang per
-- aktør. `aktor` i en rad er plassen i `aktorer`; uten: ingen konto (en eldre
-- rad, en slettet konto eller systemet).
create function personal.historikksvar(fagmiljo uuid, ider bigint[], med_fritak boolean)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  with r as (
    select e.*,
      e.aktor is not null and exists (
        select 1 from personal.vaktplanansvarlige v
        where v.fagmiljo_id = historikksvar.fagmiljo and v.bruker_id = e.aktor and v.fra <= e.kl and (v.til is null or v.til > e.kl)
      ) as vpa
    from personal.synlige_endringer(historikksvar.fagmiljo, historikksvar.med_fritak) e
    where e.id = any (historikksvar.ider)
  ),
  a as (
    select x.aktor, x.aktor_medarbeider, x.vpa, row_number() over (order by x.aktor, x.aktor_medarbeider, x.vpa) - 1 as nr
    from (select distinct r.aktor, r.aktor_medarbeider, r.vpa from r where r.aktor is not null) x
  ),
  navn as (
    select a.nr, a.aktor, a.vpa, m.id as medarbeider, m as person
    from a
    left join personal.medarbeidere m
      on m.fagmiljo_id = historikksvar.fagmiljo
     and m.id = coalesce(a.aktor_medarbeider, (
       select x.id from personal.medarbeidere x where x.fagmiljo_id = historikksvar.fagmiljo and x.bruker_id = a.aktor
     ))
  )
  select jsonb_build_object(
    'rader', coalesce((
      select jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
        'id', r.id,
        'medarbeider', r.medarbeider_id,
        'dato', r.dato,
        'kl', r.kl,
        'aktor', (select a.nr from a where a.aktor = r.aktor and a.aktor_medarbeider is not distinct from r.aktor_medarbeider and a.vpa = r.vpa),
        'opphav', r.opphav,
        'foer', r.foer,
        'etter', r.etter
      )) order by r.kl, r.id)
      from r
    ), '[]'::jsonb),
    'aktorer', coalesce((
      select jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
        'medarbeider', n.medarbeider,
        'navn', case
          when n.medarbeider is not null then personal.medarbeidernavn(n.person)
          else (select coalesce(nullif(btrim(concat_ws(' ', p.first_name, p.last_name)), ''), p.username) from public.profiles p where p.id = n.aktor)
        end,
        'rolle', case
          when personal.reell_rolle(historikksvar.fagmiljo, n.aktor) = 'localAdmin' then 'localAdmin'
          when n.vpa then 'planner'
        end
      )) order by n.nr)
      from navn n
    ), '[]'::jsonb)
  )
$$;

revoke all on function personal.historikksvar(uuid, bigint[], boolean) from public, anon, authenticated, service_role;

-- Revisjonene av de gjentakende statusene (og periodene som er lagret som
-- serier): når, hva slags hendelse, og listen av deler og unntakene etter
-- revisjonen. En utvidelse av horisonten endrer ikke delene og står uten dem.
-- `medarbeider`: bare den medarbeiderens serier; `fra_kl`–`til_kl`: bare
-- revisjonene i tidsrommet, uten listene (oversikten trenger bare hendelsen).
create function personal.seriebilder(fagmiljo uuid, medarbeider uuid, fra_kl timestamptz, til_kl timestamptz)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce((
    select jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
      'serie', s.id,
      'medarbeider', s.medarbeider_id,
      'kl', h.kl,
      'hendelse', h.hendelse,
      'dato', h.dato,
      'deler', case when seriebilder.medarbeider is not null and h.hendelse <> 'utvidelse' then h.deler end,
      'unntak', case when seriebilder.medarbeider is not null and h.hendelse <> 'utvidelse' then (
        select coalesce(jsonb_agg(jsonb_build_object('dato', u -> 'dato', 'art', u -> 'art') order by u ->> 'dato'), '[]'::jsonb)
        from jsonb_array_elements(h.unntak) u
      ) end
    )) order by h.kl, h.revisjon)
    from personal.statusserier s
    join personal.statusseriehistorikk h on h.serie_id = s.id
    where s.fagmiljo_id = seriebilder.fagmiljo
      and (seriebilder.medarbeider is null or s.medarbeider_id = seriebilder.medarbeider)
      and (seriebilder.fra_kl is null or h.kl >= seriebilder.fra_kl)
      and (seriebilder.til_kl is null or h.kl < seriebilder.til_kl)
  ), '[]'::jsonb)
$$;

revoke all on function personal.seriebilder(uuid, uuid, timestamptz, timestamptz) from public, anon, authenticated, service_role;

-- Historikken for én registrering: endringene av medarbeiderens celler rundt
-- tidsrommet `fra`–`til` (dagen, eller perioden slik den står nå). Tidsrommet
-- utvides til hele handlingene som rører det, i flere runder, så en periode
-- som er flyttet, forkortet eller slettet, kommer med der den sto (høyst 400
-- dager til hver side). Svaret har også radene for andre medarbeidere på de
-- samme datoene i de samme handlingene når statusen er den samme (hvem en
-- vakt ble tatt over fra), cellene slik de står nå, revisjonene av
-- medarbeiderens serier, publiseringene og gjenopprettingene.
create function public.personal_registreringshistorikk(fagmiljo uuid, medarbeider uuid, fra date, til date)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  f constant uuid := personal_registreringshistorikk.fagmiljo;
  m constant uuid := personal_registreringshistorikk.medarbeider;
  r constant text := personal.krev_tilgang(f, 'editCalendar');
  med_fritak constant boolean := personal.kan(r, 'manageExemption');
  -- Så langt går forløpene over fridager (`LENGSTE_FRIDAGSRUNDE`), med litt til.
  kant constant integer := 35;
  lengst constant integer := 400;
  lo date := personal_registreringshistorikk.fra;
  hi date := personal_registreringshistorikk.til;
  a date;
  b date;
  ider bigint[];
  svar jsonb;
begin
  if m is null or lo is null or hi is null or hi < lo or hi - lo > lengst then
    raise exception 'Medarbeideren og et tidsrom på høyst % dager må stå der.', lengst using errcode = '22023';
  end if;
  if not exists (select 1 from personal.medarbeidere x where x.id = m and x.fagmiljo_id = f) then
    raise exception 'Ukjent medarbeider.' using errcode = '22023';
  end if;
  for i in 1..8 loop
    select min(e.dato), max(e.dato) into a, b
    from personal.synlige_endringer(f, med_fritak) e
    where e.medarbeider_id = m
      and e.kl in (
        select x.kl from personal.synlige_endringer(f, med_fritak) x
        where x.medarbeider_id = m and x.dato between lo - kant and hi + kant
      );
    a := greatest(least(coalesce(a, lo), lo), personal_registreringshistorikk.fra - lengst);
    b := least(greatest(coalesce(b, hi), hi), personal_registreringshistorikk.til + lengst);
    exit when a = lo and b = hi;
    lo := a;
    hi := b;
  end loop;
  lo := lo - kant;
  hi := hi + kant;

  select coalesce(array_agg(x.id), '{}') into ider from (
    select e.id from personal.synlige_endringer(f, med_fritak) e
    where e.medarbeider_id = m and e.dato between lo and hi
    union
    -- Motparten i den samme handlingen: en annen medarbeider med den samme statusen på den samme datoen.
    select o.id
    from personal.synlige_endringer(f, med_fritak) e
    join personal.synlige_endringer(f, med_fritak) o
      on o.kl = e.kl and o.dato = e.dato and o.medarbeider_id <> m
     and (
       o.foer ->> 'status' in (e.foer ->> 'status', e.etter ->> 'status')
       or o.etter ->> 'status' in (e.foer ->> 'status', e.etter ->> 'status')
     )
    where e.medarbeider_id = m and e.dato between lo and hi
  ) x;

  svar := personal.historikksvar(f, ider, med_fritak);
  return svar || jsonb_build_object(
    'medarbeider', m,
    'fra', lo,
    'til', hi,
    'celler', coalesce((
      select jsonb_agg(personal.oppforing_json(o, med_fritak) - 'id' - 'medarbeider' - 'regelversjon' - 'revisjon' - 'fritak_revisjon' order by o.dato)
      from personal.oppforinger o
      where o.fagmiljo_id = f and o.medarbeider_id = m and o.dato between lo and hi
    ), '[]'::jsonb),
    'serier', case
      when intern.funksjon_tilgjengelig('personal-gjentakelser', f, (select auth.uid())) then personal.seriebilder(f, m, null, null)
      else '[]'::jsonb
    end,
    'publiseringer', coalesce((
      select jsonb_agg(jsonb_strip_nulls(jsonb_build_object('kl', p.kl, 'trukket', p.trukket_tilbake_kl)) order by p.id)
      from personal.publiseringer p where p.fagmiljo_id = f
    ), '[]'::jsonb),
    'gjenopprettinger', coalesce((
      select jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
        'medarbeider', g.medarbeider_id, 'kl', g.kl, 'omfang', g.omfang, 'fra', g.fra, 'til', g.til,
        'tilstand', g.tilstand_kl, 'foer', nullif(g.tilstand_foer, false)
      )) order by g.id)
      from personal.gjenopprettinger g where g.fagmiljo_id = f and g.medarbeider_id = m
    ), '[]'::jsonb)
  );
end;
$$;

comment on function public.personal_registreringshistorikk(uuid, uuid, date, date) is
  'Historikken for én registrering: endringene av medarbeiderens celler rundt tidsrommet, med handlingene i sin helhet, cellene nå og serienes revisjoner; for lokale administratorer og vaktplanansvarlige, med fritaket skjermet (#957, docs/personal-database.md).';

revoke all on function public.personal_registreringshistorikk(uuid, uuid, date, date) from public, anon, authenticated, service_role;
grant execute on function public.personal_registreringshistorikk(uuid, uuid, date, date) to authenticated;

-- Den samlede endringshistorikken: endringene i fagmiljøet etter tidspunktet
-- de ble gjort. `sok`: `kl_fra` og `kl_til` (til, men ikke med; høyst 92
-- døgn), og valgfritt `medarbeidere` (en liste), `dato_fra` og `dato_til`
-- (datoene endringene gjelder) og `grense` (antall rader, 1–5000, ellers
-- 2000). De nyeste radene kommer først til grensen er nådd, og alltid hele
-- handlinger: `neste` er tidspunktet neste henting går til (som `kl_til`),
-- eller står tom når alt er med.
create function public.personal_endringshistorikk(fagmiljo uuid, sok jsonb)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  f constant uuid := personal_endringshistorikk.fagmiljo;
  r constant text := personal.krev_tilgang(f, 'editCalendar');
  med_fritak constant boolean := personal.kan(r, 'manageExemption');
  s constant jsonb := personal_endringshistorikk.sok;
  kl_fra timestamptz;
  kl_til timestamptz;
  dato_fra date;
  dato_til date;
  hvem uuid[];
  grense integer;
  kutt timestamptz;
  ider bigint[];
  svar jsonb;
begin
  if jsonb_typeof(s) is distinct from 'object'
     or exists (select 1 from jsonb_object_keys(s) k where k not in ('kl_fra', 'kl_til', 'medarbeidere', 'dato_fra', 'dato_til', 'grense'))
     or jsonb_typeof(coalesce(s -> 'medarbeidere', '[]'::jsonb)) <> 'array' then
    raise exception 'Søket har feil form.' using errcode = '22023';
  end if;
  begin
    kl_fra := (s ->> 'kl_fra')::timestamptz;
    kl_til := (s ->> 'kl_til')::timestamptz;
    dato_fra := (s ->> 'dato_fra')::date;
    dato_til := (s ->> 'dato_til')::date;
    grense := coalesce((s ->> 'grense')::integer, 2000);
    if s ? 'medarbeidere' and jsonb_array_length(s -> 'medarbeidere') > 0 then
      select array_agg(x::uuid) into hvem from jsonb_array_elements_text(s -> 'medarbeidere') x;
    end if;
  exception when others then
    raise exception 'Søket har feil form.' using errcode = '22023';
  end;
  if kl_fra is null or kl_til is null or kl_til <= kl_fra or kl_til - kl_fra > interval '92 days' or grense not between 1 and 5000 then
    raise exception 'Søket må ha et tidsrom på høyst 92 døgn og en grense på 1–5000 rader.' using errcode = '22023';
  end if;

  -- Tidspunktet for raden ved grensen: alt fra og med det er med, så ingen handling deles.
  select e.kl into kutt
  from personal.synlige_endringer(f, med_fritak) e
  where e.kl >= kl_fra and e.kl < kl_til
    and (hvem is null or e.medarbeider_id = any (hvem))
    and (dato_fra is null or e.dato >= dato_fra)
    and (dato_til is null or e.dato <= dato_til)
  order by e.kl desc, e.id desc
  offset grense - 1 limit 1;

  select coalesce(array_agg(e.id), '{}') into ider
  from personal.synlige_endringer(f, med_fritak) e
  where e.kl >= coalesce(kutt, kl_fra) and e.kl < kl_til
    and (hvem is null or e.medarbeider_id = any (hvem))
    and (dato_fra is null or e.dato >= dato_fra)
    and (dato_til is null or e.dato <= dato_til);

  svar := personal.historikksvar(f, ider, med_fritak);
  return svar || jsonb_strip_nulls(jsonb_build_object(
    'kl_fra', coalesce(kutt, kl_fra),
    'kl_til', kl_til,
    'neste', case when kutt is not null and exists (
      select 1 from personal.synlige_endringer(f, med_fritak) e
      where e.kl >= kl_fra and e.kl < kutt
        and (hvem is null or e.medarbeider_id = any (hvem))
        and (dato_fra is null or e.dato >= dato_fra)
        and (dato_til is null or e.dato <= dato_til)
    ) then kutt end
  )) || jsonb_build_object(
    'serier', case
      when intern.funksjon_tilgjengelig('personal-gjentakelser', f, (select auth.uid())) then personal.seriebilder(f, null, coalesce(kutt, kl_fra), kl_til)
      else '[]'::jsonb
    end,
    'publiseringer', coalesce((
      select jsonb_agg(jsonb_strip_nulls(jsonb_build_object('kl', p.kl, 'trukket', p.trukket_tilbake_kl)) order by p.id)
      from personal.publiseringer p
      where p.fagmiljo_id = f
        and ((p.kl >= coalesce(kutt, kl_fra) and p.kl < kl_til) or (p.trukket_tilbake_kl >= coalesce(kutt, kl_fra) and p.trukket_tilbake_kl < kl_til))
    ), '[]'::jsonb),
    'gjenopprettinger', coalesce((
      select jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
        'medarbeider', g.medarbeider_id, 'kl', g.kl, 'omfang', g.omfang, 'fra', g.fra, 'til', g.til,
        'tilstand', g.tilstand_kl, 'foer', nullif(g.tilstand_foer, false)
      )) order by g.id)
      from personal.gjenopprettinger g
      where g.fagmiljo_id = f and g.kl >= coalesce(kutt, kl_fra) and g.kl < kl_til
    ), '[]'::jsonb)
  );
end;
$$;

comment on function public.personal_endringshistorikk(uuid, jsonb) is
  'Den samlede endringshistorikken i fagmiljøet etter tidspunktet endringene ble gjort, med filtre og sidevis henting; for lokale administratorer og vaktplanansvarlige, med fritaket skjermet (#957, docs/personal-database.md).';

revoke all on function public.personal_endringshistorikk(uuid, jsonb) from public, anon, authenticated, service_role;
grant execute on function public.personal_endringshistorikk(uuid, jsonb) to authenticated;

-- --- 4. Gjenopprettingen ----------------------------------------------------------------------

-- Lagrer en gjenoppretting: periodeendringene (`personal_endre_perioder_flere`,
-- som kontrollerer rettighetene, reglene, revisjonene, bekreftelsene og
-- bemanningen som for enhver annen endring) og raden som sier at de var en
-- gjenoppretting og av hvilken tilstand. Alt i én transaksjon, eller ingenting.
-- `gjenoppretting`: `{medarbeider, omfang, fra, til?, tilstand_kl, tilstand_foer?}`.
-- Endringene må gjelde medarbeideren, og tilstanden må finnes i historikken
-- slik rollen ser den (et tidspunkt i endringsloggen, lest gjennom den samme
-- skjermingen som historikken, eller i revisjonene av medarbeiderens serier).
--
-- En endring kan ha `tomme` ved siden av `endring` og `valg`: datoene i en
-- periode som skal stå uten registrering (et unntak perioden hadde, eller en
-- dag brukeren har valgt å la stå tom). En ny serie fyller alle ledige dager
-- i tidsrommet, så forekomstene på de datoene fjernes igjen som vanlige
-- endringer av kalenderen, og blir unntak i serien slik en sletting av én dag
-- blir. Svaret har seriene slik de står etterpå, så angre har revisjonene.
create function public.personal_gjenopprett(fagmiljo uuid, endringer jsonb, gjenoppretting jsonb)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  f constant uuid := personal_gjenopprett.fagmiljo;
  r constant text := personal.krev_skrivetilgang(f, 'editCalendar');
  med_fritak constant boolean := personal.kan(r, 'manageExemption');
  g constant jsonb := personal_gjenopprett.gjenoppretting;
  m uuid;
  g_omfang text;
  g_fra date;
  g_til date;
  g_tilstand timestamptz;
  g_foer boolean;
  svar jsonb;
  rene jsonb;
  bort jsonb;
begin
  if jsonb_typeof(g) is distinct from 'object'
     or exists (select 1 from jsonb_object_keys(g) k where k not in ('medarbeider', 'omfang', 'fra', 'til', 'tilstand_kl', 'tilstand_foer'))
     or jsonb_typeof(coalesce(g -> 'tilstand_foer', 'false'::jsonb)) <> 'boolean' then
    raise exception 'Gjenopprettingen har feil form.' using errcode = '22023';
  end if;
  begin
    m := (g ->> 'medarbeider')::uuid;
    g_omfang := g ->> 'omfang';
    g_fra := (g ->> 'fra')::date;
    g_til := (g ->> 'til')::date;
    g_tilstand := (g ->> 'tilstand_kl')::timestamptz;
    g_foer := coalesce((g ->> 'tilstand_foer')::boolean, false);
  exception when others then
    raise exception 'Gjenopprettingen har feil form.' using errcode = '22023';
  end;
  if m is null or g_fra is null or g_tilstand is null or (g_til is not null and g_til < g_fra)
     or g_omfang is null or g_omfang not in ('dag', 'periode', 'forekomst', 'fremtidige', 'gjentakelse') then
    raise exception 'Gjenopprettingen har feil form.' using errcode = '22023';
  end if;
  if not exists (select 1 from personal.medarbeidere x where x.id = m and x.fagmiljo_id = f) then
    raise exception 'Ukjent medarbeider.' using errcode = '22023';
  end if;
  if jsonb_typeof(endringer) is distinct from 'array'
     or exists (
       select 1 from jsonb_array_elements(endringer) x
       where jsonb_typeof(x) is distinct from 'object' or x -> 'endring' ->> 'medarbeider' is distinct from m::text
     ) then
    raise exception 'En gjenoppretting gjelder én medarbeider.' using errcode = '22023';
  end if;
  if exists (
    select 1 from jsonb_array_elements(endringer) x
    where x ? 'tomme' and (
      jsonb_typeof(x -> 'tomme') <> 'array' or jsonb_array_length(x -> 'tomme') > 400
      or exists (select 1 from jsonb_array_elements(x -> 'tomme') d where jsonb_typeof(d) <> 'string' or personal.som_dato(d #>> '{}') is null)
    )
  ) then
    raise exception 'Gjenopprettingen har feil form.' using errcode = '22023';
  end if;
  if g_tilstand > now() or not (
    exists (select 1 from personal.synlige_endringer(f, med_fritak) e where e.medarbeider_id = m and e.kl = g_tilstand)
    or exists (
      select 1 from personal.statusserier s join personal.statusseriehistorikk h on h.serie_id = s.id
      where s.fagmiljo_id = f and s.medarbeider_id = m and h.kl = g_tilstand
    )
  ) then
    raise exception 'Tilstanden som skal gjenopprettes, finnes ikke i historikken.' using errcode = '22023';
  end if;

  select jsonb_agg(x - 'tomme' order by n) into rene from jsonb_array_elements(endringer) with ordinality z (x, n);
  svar := public.personal_endre_perioder_flere(f, rene);

  -- Dagene som skal stå tomme i en serie endringen skrev: forekomstene fjernes som vanlige endringer (de samme
  -- kontrollene og den samme loggføringen), og seriene i svaret leses på nytt med unntakene og revisjonene.
  select jsonb_agg(jsonb_build_object('medarbeider', o.medarbeider_id, 'dato', o.dato, 'revisjon', o.revisjon, 'status', null) order by o.dato)
  into bort
  from jsonb_array_elements(endringer) with ordinality z (x, n)
  cross join lateral jsonb_array_elements_text(coalesce(x -> 'tomme', '[]'::jsonb)) d (dato)
  join personal.oppforinger o
    on o.fagmiljo_id = f and o.medarbeider_id = m and o.dato = d.dato::date and o.dato >= personal.i_dag(f)
   and o.status_id = x -> 'endring' ->> 'status'
   and o.serie in (
     select (sv ->> 'id')::uuid from jsonb_array_elements(coalesce(svar -> (n - 1)::integer -> 'serier', '[]'::jsonb)) sv
     where jsonb_typeof(sv) = 'object'
   );
  if bort is not null then
    perform public.personal_endre_kalender_med_kladd(f, bort, '[]'::jsonb, '[]'::jsonb);
    select jsonb_agg(
      el.v || jsonb_build_object('serier', coalesce((
        select jsonb_agg(case when st.id is not null then personal.statusserie_json(st) else sv.v end order by sv.n)
        from jsonb_array_elements(coalesce(el.v -> 'serier', '[]'::jsonb)) with ordinality sv (v, n)
        left join personal.statusserier st on st.id = case when jsonb_typeof(sv.v) = 'object' then (sv.v ->> 'id')::uuid end
      ), '[]'::jsonb))
      order by el.n)
    into svar
    from jsonb_array_elements(svar) with ordinality el (v, n);
  end if;

  insert into personal.gjenopprettinger (fagmiljo_id, medarbeider_id, aktor, omfang, fra, til, tilstand_kl, tilstand_foer)
  values (f, m, (select auth.uid()), g_omfang, g_fra, g_til, g_tilstand, g_foer);
  return svar;
end;
$$;

comment on function public.personal_gjenopprett(uuid, jsonb, jsonb) is
  'Gjenoppretter en tidligere tilstand for én medarbeider som en vanlig periodeendring, og fører gjenopprettingen med henvisningen til tilstanden; for lokale administratorer og vaktplanansvarlige (#957, docs/personal-database.md).';

revoke all on function public.personal_gjenopprett(uuid, jsonb, jsonb) from public, anon, authenticated, service_role;
grant execute on function public.personal_gjenopprett(uuid, jsonb, jsonb) to authenticated;
