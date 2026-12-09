-- Personal (#828): aktiviteter som gir status, er synlige for alle og kan
-- velges bort (docs/personal-aktiviteter.md §12).
--
-- 1. **Målgruppens tillegg.** Målgruppen (`malgruppe`, også i unntakene for én
--    forekomst) kan ha to tillegg: `synlig: true` (bare når den ikke er
--    «alle»): alle aktive medlemmer i fellesskapet ser aktiviteten, også de
--    den ikke gjelder; og `status`: statusen alle den gjelder, får de dagene
--    aktiviteten varer. Bare statuser som kan gjentas
--    (`personal.kan_gjentas`: aktive, uten bemanning, ikke «én per dag» og
--    ikke fremhevet) kan gis. Tilleggene følger målgruppen gjennom
--    «Bare denne», «Denne og alle fremtidige», delingene og angre, uten egne
--    felt i tabellene.
-- 2. **Statusen fra aktiviteten** er en vanlig registrering i
--    `personal.oppforinger` som husker forekomsten den kommer fra
--    (`aktivitet_rot`, `aktivitet_dato`), fra i dag til horisonten for de
--    gjentakende statusene (i dag + 366 dager). Kalenderen, invariantene,
--    kladden, fordelingen, vaktbelastningen, påminnelsene, endringsloggen og
--    dørklokken virker dermed uendret: en aktivitet som gir «Borte», gjør
--    medarbeideren fraværende i vaktfordelingen.
-- 3. **Én beregning** (`personal.aktivitetsstatuser`) sier hvilken status hver
--    medarbeider skal ha fra aktivitetene en dag: forekomstene med en status,
--    målgruppen den dagen (stillingen og aktivt medlemskap), uten forekomster
--    medarbeideren har valgt bort, og bare statuser som kan gjentas etter
--    oppsettet den dagen. Har flere aktiviteter en status samme dag, gjelder
--    den første i kalenderens rekkefølge (heldag før klokkeslett, så tid,
--    tittel og identitet). Statusen får aktivitetens klokkeslett når
--    aktiviteten varer én dag.
-- 4. **Avstemmingen** (`personal.avstem_aktivitetsstatuser`) skriver den
--    beregnede statusen der cellen er tom, endrer eller fjerner en avledet
--    status som ikke lenger stemmer, og rører aldri en registrering
--    medarbeideren eller planleggeren har lagt inn. Den låser oppsettet og
--    datoene i stigende rekkefølge, som kalenderkommandoene, og kjøres
--    - ved slutten av transaksjonen for hver rot som er endret (aktiviteten,
--      et unntak, et bortvalg), for datoene den hadde og har;
--    - straks en registrering fjernes (også en overstyring), for den cellen;
--    - hver time for hele horisonten (nye datoer, medlemskap og stillinger).
-- 5. **Overstyring.** En ny registrering i en celle med en avledet status
--    erstatter den, og en endring av en avledet status (status, tid, merknad
--    eller lås) gjør den til en vanlig registrering. Fjernes den igjen, gir
--    avstemmingen aktivitetens status tilbake. En avledet status som fjernes
--    direkte, kommer tilbake: den slås av med et bortvalg. Bare databasen
--    skriver `aktivitet_rot`/`aktivitet_dato`. En gjentakende status
--    (`personal.skriv_statusserie`) ser bort fra en avledet status og
--    overstyrer den som en vanlig registrering.
-- 6. **Bortvalg** (`personal.aktivitetsbortvalg`): medarbeideren velger bort
--    én forekomst eller alle i roten for seg selv
--    (`public.personal_velg_bort_aktivitet`). Aktiviteten vises fortsatt, men
--    statusen fra den faller bort.
-- 7. **Lesingen** (`public.personal_aktiviteter`) gir også forekomstene som er
--    synlige for alle, med `gjelder_meg`, `status` og `bortvalgt`
--    (`denne`/`alle`), og kalenderens registreringer sier hvilken forekomst en
--    avledet status kommer fra (`aktivitet`: identiteten, ingen tittel).
--
-- Ingen personalopplysninger: ingen aktivitet har en status ennå, og ingen
-- registreringer endres ved utrullingen.
--
-- Tilbakeføring: en ny migrasjon som fjerner pg_cron-jobben
-- `personal-aktivitetsstatuser`, de nye funksjonene, utløserne og tabellene,
-- gjør de avledede statusene til vanlige registreringer (eller fjerner dem fra
-- i dag), fjerner kolonnene, og setter `personal.malgruppefeil`,
-- `personal.krev_gyldig_aktivitet`,
-- `personal.for_oppforing`, `personal.klokke_oppforinger`,
-- `personal.oppforing_json`, `personal.skriv_statusserie` og
-- `public.personal_aktiviteter` tilbake til definisjonene i 20261204160000,
-- 20261204140000, 20261207160000 og 20261204190000.

-- --- 1. Målgruppens tillegg ---------------------------------------------------------

-- Som før (20261204160000), med tilleggene `synlig` (bare `true`, og ikke for
-- «alle») og `status` (en status som kan gjentas etter oppsettet i dag), som
-- `malgruppeformfeil` i aktiviteter.ts.
create or replace function personal.malgruppefeil(fagmiljo uuid, m jsonb)
returns text
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  t constant text := m ->> 'type';
  liste jsonb;
begin
  if jsonb_typeof(m) is distinct from 'object' or t is null or t not in ('alle', 'stillinger', 'personer') then
    return 'Velg hvem aktiviteten gjelder.';
  end if;
  if exists (select 1 from jsonb_object_keys(m) k where k not in ('type', t, 'synlig', 'status'))
     or (m ? 'synlig' and (t = 'alle' or m -> 'synlig' <> 'true'::jsonb))
     or (m ? 'status' and (jsonb_typeof(m -> 'status') <> 'string'
       or (m ->> 'status') !~ '^[a-z0-9]+(-[a-z0-9]+)*$' or char_length(m ->> 'status') > 40)) then
    return 'Målgruppen har feil form.';
  end if;
  if m ? 'status' and not personal.kan_gjentas(personal.regler_for(malgruppefeil.fagmiljo, personal.i_dag(malgruppefeil.fagmiljo)), m ->> 'status') then
    return 'Aktiviteten kan bare gi en status uten bemanning. Velg en annen status.';
  end if;
  if t = 'alle' then
    return null;
  end if;
  if jsonb_typeof(m -> t) is distinct from 'array' then
    return 'Målgruppen har feil form.';
  end if;
  liste := m -> t;
  if jsonb_array_length(liste) = 0 then
    return case t when 'stillinger' then 'Velg minst én stilling.' else 'Velg minst én medarbeider.' end;
  end if;
  if jsonb_array_length(liste) > 500
     or exists (
       select 1 from jsonb_array_elements(liste) e
       where jsonb_typeof(e) <> 'string' or (e #>> '{}') !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
     )
     or (select count(distinct e #>> '{}') from jsonb_array_elements(liste) e) <> jsonb_array_length(liste) then
    return 'Målgruppen har feil form.';
  end if;
  if t = 'stillinger' then
    if exists (
      select 1 from jsonb_array_elements_text(liste) e
      where not exists (select 1 from public.stillinger s where s.id = e::uuid)
    ) then
      return 'En valgt stilling finnes ikke.';
    end if;
  elsif exists (
    select 1 from jsonb_array_elements_text(liste) e
    where not exists (
      select 1 from personal.medarbeidere x where x.id = e::uuid and x.fagmiljo_id = malgruppefeil.fagmiljo
    )
  ) then
    return 'Bare medarbeidere i fagmiljøet kan velges.';
  end if;
  return null;
end;
$$;

-- Om den innloggede kan la en aktivitet gi målgruppen en status, som
-- `kanGiStatusTil` i aktiviteter.ts: med retten til å redigere alles statuser
-- (`editCalendar`, docs/personal.md §8.4), eller når målgruppen bare er en
-- selv («Vis som» virker, `personal.meg`).
create function personal.kan_gi_aktivitetsstatus(fagmiljo uuid, m jsonb)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select personal.kan(personal.rolle(kan_gi_aktivitetsstatus.fagmiljo, (select auth.uid())), 'editCalendar')
    or (m ->> 'type' = 'personer'
      and m -> 'personer' = jsonb_build_array(personal.meg(kan_gi_aktivitetsstatus.fagmiljo, (select auth.uid()))::text))
$$;

revoke all on function personal.kan_gi_aktivitetsstatus(uuid, jsonb) from public, anon, authenticated, service_role;

-- Som før (20261204160000), og en status til andre enn en selv krever retten
-- til å redigere alles statuser (42501, samme melding som `STATUS_BARE_EGEN`).
create or replace function personal.krev_gyldig_aktivitet(fagmiljo uuid, a jsonb, i_dag date, gammel_kategori text default null)
returns void
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  feil constant text[] := personal.aktivitetsfeil(krev_gyldig_aktivitet.fagmiljo, krev_gyldig_aktivitet.a, krev_gyldig_aktivitet.gammel_kategori);
begin
  if cardinality(feil) > 0 then
    raise exception '%', array_to_string(feil, ' ') using errcode = '22023';
  end if;
  if (a ->> 'start')::date < krev_gyldig_aktivitet.i_dag then
    raise exception 'Aktiviteter kan bare legges inn fra i dag.' using errcode = '22023';
  end if;
  if a -> 'malgruppe' ? 'status' and not personal.kan_gi_aktivitetsstatus(krev_gyldig_aktivitet.fagmiljo, a -> 'malgruppe') then
    raise exception 'Bare vaktplanansvarlige kan la en aktivitet gi status til andre enn deg selv.' using errcode = '42501';
  end if;
end;
$$;

-- --- 2. Registreringene som kommer fra en aktivitet ---------------------------------

-- Forekomsten en avledet status kommer fra: roten og den opprinnelige datoen
-- (identiteten `<rot>:<dato>`). Begge tomme for en vanlig registrering. Ingen
-- fremmednøkkel: en status før i dag står som historikk også når aktiviteten
-- er ryddet bort.
alter table personal.oppforinger
  add column aktivitet_rot uuid,
  add column aktivitet_dato date,
  add constraint oppforinger_aktivitet check (
    (aktivitet_rot is null) = (aktivitet_dato is null) and (aktivitet_rot is null or (serie is null and not laast))
  );

create index oppforinger_aktivitet_idx on personal.oppforinger (aktivitet_rot) where aktivitet_rot is not null;

-- Medarbeidernes bortvalg: én forekomst (`dato` er den opprinnelige datoen)
-- eller alle forekomstene i roten (`dato` tom).
create table personal.aktivitetsbortvalg (
  fagmiljo_id uuid not null,
  rot uuid not null references personal.aktivitetsrotter (rot) on delete cascade,
  dato date,
  medarbeider_id uuid not null,
  kl timestamptz not null default now(),
  constraint aktivitetsbortvalg_medarbeider foreign key (medarbeider_id, fagmiljo_id)
    references personal.medarbeidere (id, fagmiljo_id) on delete cascade
);

create unique index aktivitetsbortvalg_alle on personal.aktivitetsbortvalg (rot, medarbeider_id) where dato is null;
create unique index aktivitetsbortvalg_denne on personal.aktivitetsbortvalg (rot, medarbeider_id, dato) where dato is not null;
create index aktivitetsbortvalg_medarbeider on personal.aktivitetsbortvalg (medarbeider_id);

alter table personal.aktivitetsbortvalg enable row level security;

comment on table personal.aktivitetsbortvalg is
  'Aktiviteter en medarbeider har valgt bort for seg selv: aktiviteten vises, men statusen den gir, faller bort (docs/personal-aktiviteter.md §12).';

-- Røtter som er endret i transaksjonen: statusene fra dem stemmes av når
-- transaksjonen avsluttes (`personal.avstem_ved_slutt`). Tom utenfor en
-- transaksjon.
create table personal.aktivitetsavstemminger (
  transaksjon xid8 not null default pg_current_xact_id(),
  fagmiljo_id uuid not null,
  rot uuid not null,
  primary key (transaksjon, fagmiljo_id, rot)
);

alter table personal.aktivitetsavstemminger enable row level security;

comment on table personal.aktivitetsavstemminger is
  'Aktivitetene som venter på avstemmingen av statusene sine til transaksjonen avsluttes (docs/personal-aktiviteter.md §12).';

-- --- 3. Beregningen ------------------------------------------------------------------

-- Statusen hver medarbeider skal ha fra aktivitetene på datoene (alle, eller
-- bare `medarbeider`): én per medarbeider og dato, etter regelen øverst (3).
create function personal.aktivitetsstatuser(fagmiljo uuid, datoer date[], medarbeider uuid default null)
returns table (medarbeider_id uuid, dato date, status_id text, fra_min smallint, til_min smallint, rot uuid, opprinnelig date)
language sql
stable
security definer
set search_path = ''
as $$
  with grenser as (
    select min(d) as fra, max(d) as til from unnest(aktivitetsstatuser.datoer) d
  ),
  f as (
    select o.*, (o.dato + g)::date as dag
    from grenser
    cross join lateral personal.aktivitetsforekomster(aktivitetsstatuser.fagmiljo, grenser.fra, grenser.til) o
    cross join lateral generate_series(0, o.dager - 1) g
    where grenser.fra is not null and o.malgruppe ? 'status' and (o.dato + g)::date = any (aktivitetsstatuser.datoer)
      -- Med aktivitetene slått av gir de ingen status; avstemmingen tar bort dem som står fra i dag.
      and intern.funksjonstilstand('personal-aktiviteter', aktivitetsstatuser.fagmiljo) <> 'av'
  ),
  st as (
    select s.bruker_id, s.fra, s.til, s.stilling_id
    from grenser
    cross join lateral intern.stillingsperioder(array(
      select x.bruker_id from personal.medarbeidere x
      where x.fagmiljo_id = aktivitetsstatuser.fagmiljo and x.bruker_id is not null
        and (aktivitetsstatuser.medarbeider is null or x.id = aktivitetsstatuser.medarbeider)
    ), grenser.fra, grenser.til) s
    where grenser.fra is not null and exists (select 1 from f where f.malgruppe ->> 'type' = 'stillinger')
  ),
  k as (
    select m.id as medarbeider_id, f.dag, f.malgruppe ->> 'status' as status_id,
      case when f.dager = 1 then f.fra_min end as fra_min,
      case when f.dager = 1 then f.til_min end as til_min,
      f.rot, f.opprinnelig,
      row_number() over (partition by m.id, f.dag order by coalesce(f.fra_min, -1), f.tittel, f.rot, f.opprinnelig) as nr
    from f
    join personal.medarbeidere m on m.fagmiljo_id = aktivitetsstatuser.fagmiljo
      and (aktivitetsstatuser.medarbeider is null or m.id = aktivitetsstatuser.medarbeider)
    where personal.aktiv_paa(m, f.dag)
      and personal.angaar(f.malgruppe, m.id, case when f.malgruppe ->> 'type' = 'stillinger' then
        case when m.bruker_id is null then m.syntetisk_stilling_id
        else (select st.stilling_id from st where st.bruker_id = m.bruker_id and f.dag between st.fra and st.til limit 1) end end)
      and not exists (
        select 1 from personal.aktivitetsbortvalg b
        where b.rot = f.rot and b.medarbeider_id = m.id and (b.dato is null or b.dato = f.opprinnelig)
      )
      and personal.kan_gjentas(personal.regler_for(aktivitetsstatuser.fagmiljo, f.dag), f.malgruppe ->> 'status')
  )
  select k.medarbeider_id, k.dag, k.status_id, k.fra_min::smallint, k.til_min::smallint, k.rot, k.opprinnelig from k where k.nr = 1
$$;

-- Har fagmiljøet noe å stemme av: en aktivitet med en status (når
-- aktivitetene ikke er slått av), eller en avledet status fra i dag?
create function personal.har_aktivitetsstatuser(fagmiljo uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select (intern.funksjonstilstand('personal-aktiviteter', har_aktivitetsstatuser.fagmiljo) <> 'av' and (exists (
    select 1 from personal.aktivitetsserier s
    where s.omfang_type = 'fagmiljo' and s.fagmiljo_id = har_aktivitetsstatuser.fagmiljo and s.malgruppe ? 'status'
  ) or exists (
    select 1 from personal.aktivitetsunntak u
    join personal.aktivitetsserier s on s.id = u.serie_id
    where s.omfang_type = 'fagmiljo' and s.fagmiljo_id = har_aktivitetsstatuser.fagmiljo and u.malgruppe ? 'status'
  ))) or exists (
    select 1 from personal.oppforinger o
    where o.fagmiljo_id = har_aktivitetsstatuser.fagmiljo and o.aktivitet_rot is not null
      and o.dato >= personal.i_dag(har_aktivitetsstatuser.fagmiljo)
  )
$$;

-- Datoene fra i dag til horisonten der røttene (alle når `rotter` er tom) gir
-- eller har gitt en status: de avledede statusene som står, og dagene
-- forekomstene med en status varer.
create function personal.aktivitetsstatusdatoer(fagmiljo uuid, rotter uuid[] default null)
returns date[]
language sql
stable
security definer
set search_path = ''
as $$
  with g as (
    select personal.i_dag(aktivitetsstatusdatoer.fagmiljo) as fra, personal.seriehorisont(aktivitetsstatusdatoer.fagmiljo) as til
  ),
  r as (
    select s.rot from personal.aktivitetsserier s
    where s.omfang_type = 'fagmiljo' and s.fagmiljo_id = aktivitetsstatusdatoer.fagmiljo
      and (aktivitetsstatusdatoer.rotter is null or s.rot = any (aktivitetsstatusdatoer.rotter))
      and (s.malgruppe ? 'status' or exists (
        select 1 from personal.aktivitetsunntak u where u.serie_id = s.id and u.malgruppe ? 'status'
      ))
  )
  select coalesce(array_agg(distinct d.dato order by d.dato), '{}')
  from (
    select o.dato from personal.oppforinger o, g
    where o.fagmiljo_id = aktivitetsstatusdatoer.fagmiljo and o.aktivitet_rot is not null
      and (aktivitetsstatusdatoer.rotter is null or o.aktivitet_rot = any (aktivitetsstatusdatoer.rotter))
      and o.dato between g.fra and g.til
    union
    select (f.dato + n)::date
    from g
    cross join lateral personal.aktivitetsforekomster(aktivitetsstatusdatoer.fagmiljo, g.fra, g.til) f
    cross join lateral generate_series(0, f.dager - 1) n
    where exists (select 1 from r) and f.rot in (select r.rot from r) and f.malgruppe ? 'status'
  ) d, g
  where d.dato between g.fra and g.til
$$;

-- --- 4. Avstemmingen ------------------------------------------------------------------

-- Stemmer de avledede statusene av mot beregningen på datoene (fra i dag til
-- horisonten), for alle medarbeiderne eller bare `medarbeider`: skriver der
-- cellen er tom, endrer eller fjerner en avledet status som ikke stemmer, og
-- rører aldri en annen registrering. En status som bryter reglene for
-- medarbeideren den dagen (`personal.statusbrudd`), skrives ikke. Låser
-- oppsettet og datoene i stigende rekkefølge. Gir antallet celler som er
-- endret.
create function personal.avstem_aktivitetsstatuser(fagmiljo uuid, datoer date[], medarbeider uuid default null)
returns integer
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  forrige constant text := coalesce(current_setting('personal.aktivitetsoperasjon', true), '');
  i_dag date;
  dager date[];
  x record;
  m personal.medarbeidere;
  antall integer := 0;
begin
  if datoer is null or cardinality(datoer) = 0 or not personal.har_aktivitetsstatuser(avstem_aktivitetsstatuser.fagmiljo) then
    return 0;
  end if;
  i_dag := personal.i_dag(avstem_aktivitetsstatuser.fagmiljo);
  select coalesce(array_agg(distinct d order by d), '{}') into dager
  from unnest(datoer) d
  where d between i_dag and personal.seriehorisont(avstem_aktivitetsstatuser.fagmiljo);
  if cardinality(dager) = 0 then
    return 0;
  end if;
  perform personal.las_oppsett(avstem_aktivitetsstatuser.fagmiljo);
  perform personal.las_dag(avstem_aktivitetsstatuser.fagmiljo, d.d) from (select y as d from unnest(dager) y order by 1) d;
  perform set_config('personal.aktivitetsoperasjon', 'ja', true);
  for x in
    with o as (
      select * from personal.aktivitetsstatuser(avstem_aktivitetsstatuser.fagmiljo, dager, avstem_aktivitetsstatuser.medarbeider)
    ),
    r as (
      select * from personal.oppforinger y
      where y.fagmiljo_id = avstem_aktivitetsstatuser.fagmiljo and y.dato = any (dager)
        and (avstem_aktivitetsstatuser.medarbeider is null or y.medarbeider_id = avstem_aktivitetsstatuser.medarbeider)
    )
    select coalesce(o.medarbeider_id, r.medarbeider_id) as medarbeider_id, coalesce(o.dato, r.dato) as dato,
      o.status_id, o.fra_min, o.til_min, o.rot, o.opprinnelig, r.id as rad, r.status_id as har
    from o
    full join r on r.medarbeider_id = o.medarbeider_id and r.dato = o.dato
    where (r.id is null and o.medarbeider_id is not null)
       or (r.aktivitet_rot is not null and (o.medarbeider_id is null
         or (o.status_id, o.fra_min, o.til_min, o.rot, o.opprinnelig)
           is distinct from (r.status_id, r.fra_min, r.til_min, r.aktivitet_rot, r.aktivitet_dato)))
    order by 2, 1
  loop
    select * into m from personal.medarbeidere y where y.id = x.medarbeider_id;
    if x.status_id is not null and x.har is distinct from x.status_id
       and cardinality(personal.statusbrudd(m, x.dato, x.status_id, true, null, false)) > 0 then
      x.status_id := null;
      continue when x.rad is null;
    end if;
    if x.status_id is null then
      delete from personal.oppforinger y where y.id = x.rad;
    elsif x.rad is null then
      insert into personal.oppforinger (fagmiljo_id, medarbeider_id, dato, status_id, fra_min, til_min, laast, regelversjon, aktivitet_rot, aktivitet_dato)
      values (m.fagmiljo_id, m.id, x.dato, x.status_id, x.fra_min, x.til_min, false,
        (personal.oppsett_for(m.fagmiljo_id, x.dato)).versjon, x.rot, x.opprinnelig);
    elsif x.har = x.status_id then
      update personal.oppforinger y
      set fra_min = x.fra_min, til_min = x.til_min, aktivitet_rot = x.rot, aktivitet_dato = x.opprinnelig
      where y.id = x.rad;
    else
      -- En ny status er en ny registrering, uten fritaket til den forrige.
      update personal.oppforinger y
      set id = gen_random_uuid(), status_id = x.status_id, fra_min = x.fra_min, til_min = x.til_min, merknad = null,
        fritak = false, regelversjon = (personal.oppsett_for(m.fagmiljo_id, x.dato)).versjon,
        aktivitet_rot = x.rot, aktivitet_dato = x.opprinnelig
      where y.id = x.rad;
    end if;
    antall := antall + 1;
  end loop;
  perform set_config('personal.aktivitetsoperasjon', forrige, true);
  return antall;
end;
$$;

-- Avstemmer røttene som er endret i transaksjonen, per fagmiljø, når den
-- avsluttes: én gang, uansett hvor mange rader kommandoen rørte.
create function personal.avstem_ved_slutt()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  f uuid;
  rotter uuid[];
begin
  for f, rotter in
    with tatt as (
      delete from personal.aktivitetsavstemminger a where a.transaksjon = pg_current_xact_id() returning a.fagmiljo_id, a.rot
    )
    select t.fagmiljo_id, array_agg(distinct t.rot) from tatt t group by t.fagmiljo_id order by t.fagmiljo_id
  loop
    perform personal.avstem_aktivitetsstatuser(f, personal.aktivitetsstatusdatoer(f, rotter));
  end loop;
  return null;
end;
$$;

create constraint trigger aktivitetsavstemminger_ved_slutt
after insert on personal.aktivitetsavstemminger
deferrable initially deferred
for each row execute function personal.avstem_ved_slutt();

-- Legger røttene en endring av aktivitetene eller bortvalgene rører, i køen.
-- Overgangstabellene finnes bare i utløserne som har dem, så hver hendelse
-- leser bare sine.
create function personal.koe_aktivitetsavstemming()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_table_name = 'aktivitetsunntak' then
    if tg_op <> 'DELETE' then
      insert into personal.aktivitetsavstemminger (fagmiljo_id, rot)
      select distinct s.fagmiljo_id, s.rot from nye n join personal.aktivitetsserier s on s.id = n.serie_id
      where s.fagmiljo_id is not null
      on conflict do nothing;
    end if;
    if tg_op <> 'INSERT' then
      insert into personal.aktivitetsavstemminger (fagmiljo_id, rot)
      select distinct s.fagmiljo_id, s.rot from gamle g join personal.aktivitetsserier s on s.id = g.serie_id
      where s.fagmiljo_id is not null
      on conflict do nothing;
    end if;
  else
    if tg_op <> 'DELETE' then
      insert into personal.aktivitetsavstemminger (fagmiljo_id, rot)
      select distinct n.fagmiljo_id, n.rot from nye n where n.fagmiljo_id is not null
      on conflict do nothing;
    end if;
    if tg_op <> 'INSERT' then
      insert into personal.aktivitetsavstemminger (fagmiljo_id, rot)
      select distinct g.fagmiljo_id, g.rot from gamle g where g.fagmiljo_id is not null
      on conflict do nothing;
    end if;
  end if;
  return null;
end;
$$;

-- Én utløser per hendelse (Postgres tillater ikke overgangstabeller på en
-- utløser for flere hendelser), etter hver setning.
create trigger aktivitetsserier_avstemming_ny after insert on personal.aktivitetsserier
referencing new table as nye for each statement execute function personal.koe_aktivitetsavstemming();
create trigger aktivitetsserier_avstemming_endret after update on personal.aktivitetsserier
referencing old table as gamle new table as nye for each statement execute function personal.koe_aktivitetsavstemming();
create trigger aktivitetsserier_avstemming_slettet after delete on personal.aktivitetsserier
referencing old table as gamle for each statement execute function personal.koe_aktivitetsavstemming();
create trigger aktivitetsunntak_avstemming_ny after insert on personal.aktivitetsunntak
referencing new table as nye for each statement execute function personal.koe_aktivitetsavstemming();
create trigger aktivitetsunntak_avstemming_endret after update on personal.aktivitetsunntak
referencing old table as gamle new table as nye for each statement execute function personal.koe_aktivitetsavstemming();
create trigger aktivitetsunntak_avstemming_slettet after delete on personal.aktivitetsunntak
referencing old table as gamle for each statement execute function personal.koe_aktivitetsavstemming();
create trigger aktivitetsbortvalg_avstemming_ny after insert on personal.aktivitetsbortvalg
referencing new table as nye for each statement execute function personal.koe_aktivitetsavstemming();
create trigger aktivitetsbortvalg_avstemming_endret after update on personal.aktivitetsbortvalg
referencing old table as gamle new table as nye for each statement execute function personal.koe_aktivitetsavstemming();
create trigger aktivitetsbortvalg_avstemming_slettet after delete on personal.aktivitetsbortvalg
referencing old table as gamle for each statement execute function personal.koe_aktivitetsavstemming();

-- --- 5. Overstyringen i kalenderen ---------------------------------------------------

-- Før en ny eller endret registrering: bare avstemmingen skriver forekomsten
-- en status kommer fra. En ny registrering i en celle med en avledet status
-- erstatter den (overstyrer aktiviteten), og en endring av en avledet status
-- gjør den til en vanlig registrering. Et administrativt fritak alene endrer
-- ingenting.
create function personal.aktivitetsstatus_for_endring()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  forrige text;
begin
  if current_setting('personal.aktivitetsoperasjon', true) = 'ja' then
    return new;
  end if;
  if tg_op = 'INSERT' then
    new.aktivitet_rot := null;
    new.aktivitet_dato := null;
    if exists (
      select 1 from personal.oppforinger o
      where o.medarbeider_id = new.medarbeider_id and o.dato = new.dato and o.aktivitet_rot is not null
    ) then
      forrige := coalesce(current_setting('personal.aktivitetsoperasjon', true), '');
      perform set_config('personal.aktivitetsoperasjon', 'ja', true);
      delete from personal.oppforinger o
      where o.medarbeider_id = new.medarbeider_id and o.dato = new.dato and o.aktivitet_rot is not null;
      perform set_config('personal.aktivitetsoperasjon', forrige, true);
    end if;
    return new;
  end if;
  if old.aktivitet_rot is not null
     and (new.id, new.status_id, new.fra_min, new.til_min, new.merknad, new.laast, new.medarbeider_id, new.dato)
       is distinct from (old.id, old.status_id, old.fra_min, old.til_min, old.merknad, old.laast, old.medarbeider_id, old.dato) then
    new.aktivitet_rot := null;
    new.aktivitet_dato := null;
  else
    new.aktivitet_rot := old.aktivitet_rot;
    new.aktivitet_dato := old.aktivitet_dato;
  end if;
  return new;
end;
$$;

create trigger oppforinger_aktivitetsstatus
before insert or update on personal.oppforinger
for each row execute function personal.aktivitetsstatus_for_endring();

-- Etter at en registrering er fjernet: cellen får statusen fra aktivitetene
-- tilbake, om noen gir den (en overstyring som fjernes, eller en avledet
-- status som fjernes direkte). Ikke under avstemmingen selv.
create function personal.aktivitetsstatus_etter_fjerning()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if current_setting('personal.aktivitetsoperasjon', true) is distinct from 'ja' then
    perform personal.avstem_aktivitetsstatuser(old.fagmiljo_id, array[old.dato], old.medarbeider_id);
  end if;
  return null;
end;
$$;

create trigger oppforinger_aktivitetsstatus_tilbake
after delete on personal.oppforinger
for each row execute function personal.aktivitetsstatus_etter_fjerning();

-- Som før (20261204140000_personal_statusserier.sql), med forekomsten en
-- avledet status kommer fra blant det som gir registreringen en ny revisjon.
create or replace function personal.for_oppforing()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  rad personal.oppforinger := coalesce(new, old);
  status text;
  def jsonb;
begin
  if tg_op = 'UPDATE' and personal.bare_kontosletting(to_jsonb(old), to_jsonb(new), array['endret_av']) then
    return new;
  end if;
  if tg_op = 'UPDATE' and (new.fagmiljo_id, new.medarbeider_id, new.dato) is distinct from (old.fagmiljo_id, old.medarbeider_id, old.dato) then
    raise exception 'En oppføring kan ikke flyttes. Fjern den og legg den inn på nytt.' using errcode = '42501';
  end if;
  perform personal.las_oppsett(rad.fagmiljo_id);
  perform personal.las_dag(rad.fagmiljo_id, rad.dato);
  foreach status in array array_remove(array[old.status_id, new.status_id], null) loop
    perform personal.husk_foer(rad.fagmiljo_id, rad.dato, status);
  end loop;
  if tg_op = 'DELETE' then
    return old;
  end if;

  def := personal.statusdef(personal.regler_for(new.fagmiljo_id, new.dato), new.status_id);
  if def is null and (tg_op = 'INSERT' or new.status_id <> old.status_id) then
    raise exception 'Ukjent status.' using errcode = '23514';
  end if;
  -- Et administrativt fritak hører til én registrering av en status som kan ha
  -- det, og følger aldri en ny status.
  if new.fritak then
    if (def ->> 'dutyExemption') is distinct from 'administrative' or (tg_op = 'UPDATE' and new.status_id <> old.status_id) then
      raise exception 'Statusen kan ikke ha administrativt vaktfritak.' using errcode = '23514';
    end if;
  end if;

  if tg_op = 'INSERT' then
    new.revisjon := nextval('personal.revisjoner');
    new.fritak_revisjon := nextval('personal.fritaksrevisjoner');
    new.endret_kl := now();
    new.endret_av := auth.uid();
    return new;
  end if;
  if (new.id, new.status_id, new.fra_min, new.til_min, new.merknad, new.laast, new.regelversjon, new.serie, new.aktivitet_rot, new.aktivitet_dato)
     is distinct from (old.id, old.status_id, old.fra_min, old.til_min, old.merknad, old.laast, old.regelversjon, old.serie, old.aktivitet_rot, old.aktivitet_dato) then
    new.revisjon := nextval('personal.revisjoner');
    new.endret_kl := now();
    new.endret_av := auth.uid();
  else
    new.revisjon := old.revisjon;
    new.endret_kl := old.endret_kl;
    new.endret_av := old.endret_av;
  end if;
  new.fritak_revisjon := case when new.fritak <> old.fritak then nextval('personal.fritaksrevisjoner') else old.fritak_revisjon end;
  return new;
end;
$$;

-- Som før (20261204140000_personal_statusserier.sql), med forekomsten en
-- avledet status kommer fra: en ny kilde ringer dørklokken.
create or replace function personal.klokke_oppforinger()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    perform personal.ring_klokker(array_agg(n.fagmiljo_id), array_agg(n.dato)) from nye n;
  elsif tg_op = 'DELETE' then
    perform personal.ring_klokker(array_agg(g.fagmiljo_id), array_agg(g.dato)) from gamle g;
  else
    perform personal.ring_klokker(array_agg(n.fagmiljo_id), array_agg(n.dato))
    from nye n
    join gamle g on g.medarbeider_id = n.medarbeider_id and g.dato = n.dato
    where (n.id, n.status_id, n.fra_min, n.til_min, n.merknad, n.laast, n.regelversjon, n.serie, n.aktivitet_rot, n.aktivitet_dato)
      is distinct from (g.id, g.status_id, g.fra_min, g.til_min, g.merknad, g.laast, g.regelversjon, g.serie, g.aktivitet_rot, g.aktivitet_dato);
    insert into personal.fritaksringer (fagmiljo_id, maned)
    select distinct n.fagmiljo_id, date_trunc('month', n.dato)::date
    from nye n
    join gamle g on g.medarbeider_id = n.medarbeider_id and g.dato = n.dato
    where (n.id, n.status_id, n.fra_min, n.til_min, n.merknad, n.laast, n.regelversjon, n.serie, n.aktivitet_rot, n.aktivitet_dato)
      is not distinct from (g.id, g.status_id, g.fra_min, g.til_min, g.merknad, g.laast, g.regelversjon, g.serie, g.aktivitet_rot, g.aktivitet_dato)
      and (n.fritak, n.fritak_revisjon) is distinct from (g.fritak, g.fritak_revisjon)
    on conflict do nothing;
  end if;
  return null;
end;
$$;

-- Som før (20261204140000_personal_statusserier.sql), med forekomsten en
-- avledet status kommer fra (`aktivitet`, `<rot>:<dato>`): bare identiteten.
-- Tittelen og ikonet finner klienten i aktivitetene den innloggede ser.
create or replace function personal.oppforing_json(o personal.oppforinger, med_fritak boolean)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_strip_nulls(jsonb_build_object(
    'id', o.id,
    'medarbeider', o.medarbeider_id,
    'dato', o.dato,
    'status', o.status_id,
    'tid', case when o.fra_min is not null then jsonb_build_object('start', o.fra_min, 'end', o.til_min) end,
    'merknad', o.merknad,
    'laast', nullif(o.laast, false),
    'regelversjon', o.regelversjon,
    'revisjon', o.revisjon,
    'serie', case when o.serie is not null and intern.funksjon_tilgjengelig('personal-gjentakelser', o.fagmiljo_id, (select auth.uid())) then o.serie end,
    'aktivitet', case when o.aktivitet_rot is not null then o.aktivitet_rot || ':' || o.aktivitet_dato end
  )) || case when med_fritak then jsonb_build_object('fritak', o.fritak, 'fritak_revisjon', o.fritak_revisjon) else '{}'::jsonb end
$$;

-- Som før (20261207160000_personal_forste_forekomst.sql), med én forskjell: en
-- avledet status fra en aktivitet er ingen konflikt. Den gjentakende statusen
-- er medarbeiderens egen og overstyrer den som en vanlig registrering
-- (`personal.aktivitetsstatus_for_endring`).
create or replace function personal.skriv_statusserie(s personal.statusserier, fra date, til date, utelat date[], utvidelse boolean, kilde jsonb, meg uuid, egne uuid[])
returns integer
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  m personal.medarbeidere;
  t record;
  har boolean;
  o personal.oppforinger;
  i_dag date;
  grunn text;
  brudd text[];
  kildedato constant date := personal.som_dato(kilde ->> 'dato');
  -- Angre av opprettelsen: forekomsten på kildens dato gis tilbake som den
  -- vanlige registreringen den var, i stedet for å fjernes.
  frigi constant boolean := coalesce((kilde ->> 'frigi')::boolean, false);
  kilderad uuid := s.kilde;
  konflikter jsonb := '[]';
  nye integer := 0;
begin
  if fra > til then
    return 0;
  end if;
  select * into m from personal.medarbeidere x where x.id = s.medarbeider_id;
  i_dag := personal.i_dag(s.fagmiljo_id);
  perform 1 from personal.vaktplaner v where v.fagmiljo_id = s.fagmiljo_id for share;
  perform set_config('personal.serieoperasjon', 'ja', true);
  -- En serie laget fra en registrering begynner på den (#752): en regel som
  -- hopper over datoen (hver ukedag fra en lørdag), ville latt den stå utenfor
  -- serien, også når hele serien slettes.
  if kilde ? 'revisjon' and not frigi and kilderad is null
     and not exists (select 1 from personal.serie_maal(s.id, kildedato, kildedato)) then
    raise exception 'Gjentakelsen må ta med datoen den lages fra.' using errcode = '22023';
  end if;

  -- 1. Forekomstene serien har.
  for o in
    select * from personal.oppforinger o2
    where o2.serie = s.id and o2.dato between fra and til
    order by o2.dato
  loop
    select * into t from personal.serie_maal(s.id, o.dato, o.dato) x;
    har := found;
    continue when har
      and (t.status_id, t.fra_min, t.til_min, t.merknad) is not distinct from (o.status_id, o.fra_min, o.til_min, o.merknad);
    grunn := personal.serie_kan_ikke_endre(m, o, har and t.status_id = o.status_id, t.fra_min, t.til_min, t.merknad, meg, i_dag);
    if o.laast or (frigi and o.dato = kildedato) or grunn is not null then
      update personal.oppforinger x set serie = null where x.id = o.id;
      -- Serien husker raden den ga tilbake, så gjør om tar den igjen.
      if frigi and o.dato = kildedato then
        kilderad := o.id;
        update personal.statusserier x set kilde = o.id where x.id = s.id;
      end if;
      if har then
        insert into personal.statusserieunntak (serie_id, dato, art, grunn, oppforing) values (s.id, o.dato, 'endret', left(grunn, 500), o.id)
        on conflict (serie_id, dato) do update set art = 'endret', grunn = excluded.grunn, oppforing = excluded.oppforing, kl = now();
        nye := nye + 1;
      end if;
    elsif har and t.status_id = o.status_id then
      update personal.oppforinger x set fra_min = t.fra_min, til_min = t.til_min, merknad = t.merknad where x.id = o.id;
    else
      delete from personal.oppforinger x where x.id = o.id;
    end if;
  end loop;

  -- 2. De nye datoene. En avledet status fra en aktivitet regnes som en tom
  -- celle: den nye forekomsten overstyrer den.
  for t in select * from personal.serie_maal(s.id, fra, til) x order by x.dato loop
    continue when utvidelse and not personal.aktiv_paa(m, t.dato);
    select * into o from personal.oppforinger x where x.medarbeider_id = m.id and x.dato = t.dato and x.aktivitet_rot is null;
    continue when o.serie = s.id;
    grunn := null;
    if o.id is not null then
      if o.serie is null
         and (o.status_id, o.fra_min, o.til_min, o.merknad) is not distinct from (t.status_id, t.fra_min, t.til_min, t.merknad)
         and (o.id = kilderad or o.id = any (coalesce(egne, '{}')) or (t.dato = kildedato and kilde ? 'revisjon' and kilderad is null)) then
        if o.id is distinct from kilderad and not (o.id = any (coalesce(egne, '{}')))
           and (kilde ->> 'revisjon') is distinct from o.revisjon::text then
          raise exception 'Kalenderen er endret av en annen siden den ble hentet. Hent den på nytt.' using errcode = 'PT409';
        end if;
        if t.dato = kildedato and kilderad is null then
          kilderad := o.id;
          update personal.statusserier x set kilde = o.id where x.id = s.id;
        end if;
        update personal.oppforinger x set serie = s.id where x.id = o.id;
        continue;
      end if;
      grunn := format('Dagen har alt en registrering (%s).',
        coalesce(personal.statusdef(personal.regler_for(m.fagmiljo_id, t.dato), o.status_id) ->> 'name', 'en annen status'));
    else
      brudd := personal.statusbrudd(m, t.dato, t.status_id, true, t.merknad, false);
      if cardinality(brudd) > 0 then
        grunn := array_to_string(brudd, ' ');
      elsif not personal.kan_gjentas(personal.regler_for(m.fagmiljo_id, t.dato), t.status_id) then
        grunn := 'Vakter og andre bemannede oppgaver kan ikke gjentas.';
      elsif meg is not null then
        grunn := personal.egen_sperre(m, t.dato, null::personal.oppforinger,
          jsonb_build_object('status', t.status_id, 'merknad', t.merknad), meg, i_dag);
      end if;
    end if;
    if grunn is null then
      insert into personal.oppforinger (fagmiljo_id, medarbeider_id, dato, status_id, fra_min, til_min, merknad, laast, regelversjon, serie)
      values (s.fagmiljo_id, s.medarbeider_id, t.dato, t.status_id, t.fra_min, t.til_min, t.merknad, false,
        (personal.oppsett_for(s.fagmiljo_id, t.dato)).versjon, s.id);
    elsif utvidelse or t.dato = any (coalesce(utelat, '{}')) then
      insert into personal.statusserieunntak (serie_id, dato, art, grunn)
      values (s.id, t.dato, case when utvidelse then 'hoppet_over' else 'utelatt' end, left(grunn, 500));
      nye := nye + 1;
    else
      konflikter := konflikter || jsonb_build_object('dato', t.dato, 'grunn', grunn);
    end if;
  end loop;

  if jsonb_array_length(konflikter) > 0 then
    raise exception 'Noen av datoene er opptatt eller kan ikke få statusen. Velg dem bort for å lagre.'
      using errcode = '22023', detail = jsonb_build_object('konflikter', konflikter)::text;
  end if;
  perform set_config('personal.serieoperasjon', '', true);
  return nye;
end;
$$;

-- --- 6. Lesingen og bortvalget --------------------------------------------------------

-- Bortvalget den innloggede har for forekomsten: `alle`, `denne` eller null.
create function personal.bortvalg(rot uuid, opprinnelig date, medarbeider uuid)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select case
    when exists (select 1 from personal.aktivitetsbortvalg b where b.rot = bortvalg.rot and b.medarbeider_id = bortvalg.medarbeider and b.dato is null) then 'alle'
    when exists (select 1 from personal.aktivitetsbortvalg b where b.rot = bortvalg.rot and b.medarbeider_id = bortvalg.medarbeider and b.dato = bortvalg.opprinnelig) then 'denne'
  end
$$;

-- Som før (20261204190000_personal_aktivitetseier_vis_som.sql), og med
-- forekomstene som er synlige for alle (`synlig` i målgruppen) for alle
-- aktive medlemmer: `gjelder_meg` sier om forekomsten angår den innloggede,
-- `status` hvilken status den gir dem den gjelder, og `bortvalgt` om den
-- innloggede har valgt den bort.
create or replace function public.personal_aktiviteter(fagmiljo uuid, fra date, til date)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  meg constant uuid := (select auth.uid());
  m personal.medarbeidere;
  omfang jsonb;
  alle boolean;
  ident uuid;
begin
  perform personal.krev_tilgang(personal_aktiviteter.fagmiljo, 'view');
  perform intern.krev_funksjon('personal-aktiviteter', personal_aktiviteter.fagmiljo);
  perform personal.krev_tidsrom(personal_aktiviteter.fra, personal_aktiviteter.til);
  select * into m from personal.medarbeidere x where x.id = personal.meg(personal_aktiviteter.fagmiljo, meg);
  if m.id is null then
    return '[]'::jsonb;
  end if;
  omfang := personal.omfang_json('fagmiljo', personal_aktiviteter.fagmiljo, null);
  -- Myndigheten fra omfanget alene (uten eierskap): den lokale administratoren.
  alle := (personal.aktivitetsmyndighet('fagmiljo', personal_aktiviteter.fagmiljo, null, null, meg)).administrere;
  ident := personal.aktivitetsident(personal_aktiviteter.fagmiljo, meg);
  return coalesce((
    with perioder as (
      select p.fra, coalesce(p.til, date '2099-12-31') as til from personal.medarbeiderperioder p
      where p.medarbeider_id = m.id and m.syntetisk_navn is null
      union all
      select m.aktiv_fra, coalesce(m.aktiv_til, date '2099-12-31') where m.syntetisk_navn is not null
    ),
    stillinger as (
      select s.fra, s.til, s.stilling_id
      from intern.stillingsperioder(array[m.bruker_id], personal_aktiviteter.fra - 31, personal_aktiviteter.til) s
      where m.bruker_id is not null
      union all
      select date '2000-01-01', date '2099-12-31', m.syntetisk_stilling_id where m.bruker_id is null
    ),
    f as (
      select o.*,
        exists (select 1 from perioder p where o.dato between p.fra and p.til) as aktiv,
        (select st.stilling_id from stillinger st where o.dato between st.fra and st.til limit 1) as stilling
      from personal.aktivitetsforekomster(personal_aktiviteter.fagmiljo, personal_aktiviteter.fra, personal_aktiviteter.til) o
      where o.dato <= personal_aktiviteter.til and o.dato + (o.dager - 1) >= personal_aktiviteter.fra
    ),
    g as (
      select f.*, personal.angaar(f.malgruppe, m.id, f.stilling) as gjelder_meg from f where f.aktiv
    )
    select jsonb_agg(jsonb_build_object(
      'id', g.rot || ':' || g.opprinnelig,
      'dato', g.dato,
      'sluttdato', g.dato + (g.dager - 1),
      'fra', g.fra_min,
      'til', g.til_min,
      'tittel', g.tittel,
      'beskrivelse', g.beskrivelse,
      'kategori', personal.kategori_json(g.kategori_id),
      'gjentas', g.gjentas,
      'endret', g.endret,
      'omfang', omfang,
      'gjelder_meg', g.gjelder_meg
    ) || jsonb_strip_nulls(jsonb_build_object(
      'synlig', g.malgruppe -> 'synlig',
      'status', g.malgruppe -> 'status',
      'bortvalgt', case when g.gjelder_meg then personal.bortvalg(g.rot, g.opprinnelig, m.id) end
    )) || case when alle or g.eier = ident then jsonb_build_object('kan_endre', true, 'serie', g.serie_id, 'opprinnelig', g.opprinnelig,
           'revisjon', (select r.revisjon from personal.aktivitetsrotter r where r.rot = g.rot))
         else '{"kan_endre": false}'::jsonb end
      order by g.dato, g.fra_min nulls first, g.tittel, g.rot, g.opprinnelig)
    from g
    where g.gjelder_meg or g.malgruppe -> 'synlig' = 'true'::jsonb
  ), '[]'::jsonb);
end;
$$;

-- Velger forekomsten `forekomst` (`<rot>:<opprinnelig dato>`, som har datoen
-- `dato`) bort for den innloggede (`bort`), eller tar den med igjen: bare den
-- (`alle` usann) eller alle forekomstene i roten. Forekomsten må angå den
-- innloggede den datoen; en enkelt forekomst før i dag endres ikke. Å ta med
-- igjen alle fjerner også bortvalgene for enkelte forekomster. Gir
-- `{bortvalgt}` slik lesingen gir det. Statusen stemmes av når transaksjonen
-- avsluttes.
create function public.personal_velg_bort_aktivitet(fagmiljo uuid, forekomst text, dato date, alle boolean, bort boolean)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  r constant text := personal.krev_skrivetilgang(personal_velg_bort_aktivitet.fagmiljo, 'editOwnStatus');
  valgt_rot uuid;
  valgt_dato date;
  m personal.medarbeidere;
  stilling uuid;
  dager integer;
begin
  perform intern.krev_funksjon('personal-aktiviteter', personal_velg_bort_aktivitet.fagmiljo);
  if forekomst is null or forekomst !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}:\d{4}-\d{2}-\d{2}$'
     or dato is null or alle is null or bort is null or personal.som_dato(split_part(forekomst, ':', 2)) is null then
    raise exception 'Bortvalget har feil form.' using errcode = '22023';
  end if;
  valgt_rot := split_part(forekomst, ':', 1)::uuid;
  valgt_dato := split_part(forekomst, ':', 2)::date;
  select * into m from personal.medarbeidere x
  where x.id = personal.meg(personal_velg_bort_aktivitet.fagmiljo, (select auth.uid()));
  if m.id is null then
    raise exception 'Bare medarbeidere i kalenderen kan velge bort en aktivitet.' using errcode = '42501';
  end if;
  stilling := case when m.bruker_id is null then m.syntetisk_stilling_id
    else (select s.stilling_id from intern.stillingsperioder(array[m.bruker_id], dato, dato) s limit 1) end;
  select o.dager into dager from personal.aktivitetsforekomster(personal_velg_bort_aktivitet.fagmiljo, dato, dato) o
  where o.rot = valgt_rot and o.opprinnelig = valgt_dato
    and o.dato = personal_velg_bort_aktivitet.dato and personal.angaar(o.malgruppe, m.id, stilling);
  if not personal.aktiv_paa(m, dato) or dager is null then
    raise exception 'Aktiviteten finnes ikke.' using errcode = 'P0002';
  end if;
  -- En forekomst som er over, endres ikke; en som pågår over flere dager, kan velges bort for dagene som står igjen
  -- (avstemmingen rører aldri en dato før i dag).
  if not alle and dato + (dager - 1) < personal.i_dag(personal_velg_bort_aktivitet.fagmiljo) then
    raise exception 'En aktivitet før i dag kan ikke endres.' using errcode = '22023';
  end if;

  if bort then
    if alle then
      delete from personal.aktivitetsbortvalg b where b.rot = valgt_rot and b.medarbeider_id = m.id and b.dato is not null;
    end if;
    insert into personal.aktivitetsbortvalg (fagmiljo_id, rot, dato, medarbeider_id)
    values (m.fagmiljo_id, valgt_rot, case when not alle then valgt_dato end, m.id)
    on conflict do nothing;
  else
    delete from personal.aktivitetsbortvalg b
    where b.rot = valgt_rot and b.medarbeider_id = m.id
      and (alle or b.dato = valgt_dato);
  end if;
  perform personal.ring_klokker(array[m.fagmiljo_id], '{}', 'aktiviteter');
  return jsonb_strip_nulls(jsonb_build_object('bortvalgt', personal.bortvalg(valgt_rot, valgt_dato, m.id)));
end;
$$;

comment on function public.personal_velg_bort_aktivitet(uuid, text, date, boolean, boolean) is
  'Velger en aktivitet bort for den innloggede (én forekomst eller alle), eller tar den med igjen; statusen den gir, faller bort (docs/personal-aktiviteter.md §12).';

-- --- 7. Hver time ---------------------------------------------------------------------

-- Avstemmer hele horisonten i hvert fagmiljø med statuser fra aktiviteter:
-- nye datoer innenfor horisonten, medlemskap som begynner eller slutter, og
-- stillinger som endres. Et fagmiljø som er låst, tas neste gang.
create function personal.avstem_alle_aktivitetsstatuser()
returns integer
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  f uuid;
  ventetid constant text := current_setting('lock_timeout');
  antall integer := 0;
begin
  for f in
    select distinct s.fagmiljo_id from personal.aktivitetsserier s where s.omfang_type = 'fagmiljo' and s.fagmiljo_id is not null
    union
    select distinct o.fagmiljo_id from personal.oppforinger o where o.aktivitet_rot is not null
    order by 1
  loop
    continue when not personal.har_aktivitetsstatuser(f);
    begin
      perform set_config('lock_timeout', '500ms', true);
      antall := antall + personal.avstem_aktivitetsstatuser(f, personal.aktivitetsstatusdatoer(f));
    exception when lock_not_available or deadlock_detected then
      null;
    end;
    perform set_config('lock_timeout', ventetid, true);
  end loop;
  return antall;
end;
$$;

comment on function personal.avstem_alle_aktivitetsstatuser() is
  'Stemmer statusene fra aktivitetene av for hele horisonten (i dag + 366 dager) i hvert fagmiljø; kjøres hver time med pg_cron.';

do $$
begin
  if to_regnamespace('cron') is not null then
    execute $sql$ select cron.schedule('personal-aktivitetsstatuser', '17 * * * *', 'select personal.avstem_alle_aktivitetsstatuser()') $sql$;
  end if;
end
$$;

-- --- Rettighetene ----------------------------------------------------------------------

revoke all on all tables in schema personal from public, anon, authenticated, service_role;
revoke all on all functions in schema personal from public, anon, authenticated, service_role;

revoke all on function public.personal_velg_bort_aktivitet(uuid, text, date, boolean, boolean) from public, anon, authenticated, service_role;
grant execute on function public.personal_velg_bort_aktivitet(uuid, text, date, boolean, boolean) to authenticated;
revoke all on function public.personal_aktiviteter(uuid, date, date) from public, anon, authenticated, service_role;
grant execute on function public.personal_aktiviteter(uuid, date, date) to authenticated;
