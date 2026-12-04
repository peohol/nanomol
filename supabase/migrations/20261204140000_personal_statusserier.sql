-- Personal: gjentakende medarbeiderstatuser (#701, A2,
-- docs/personal-aktiviteter.md §2.3 og §9.3–9.4, docs/personal-database.md,
-- «Gjentakende statuser»).
--
-- En serie (`personal.statusserier`) har én identitet og én revisjon for alt
-- den gjelder, og innholdet som en ordnet liste av deler
-- (`personal.statusseriedeler`): fra og med, eventuelt til og med, ankeret
-- regelen telles fra, status, tidsrom, merknad og regel. «Denne og alle
-- fremtidige» lager en ny del, så hele serien, også delene etter, alltid
-- endres samlet og under én lås. Når brukeren ikke endrer selve regelen,
-- beholder den nye delen ankeret, så takten (annenhver uke, den 15. hver
-- måned) og antallet som er igjen, står.
--
-- Begrenset materialisering: forekomstene er vanlige registreringer i
-- `personal.oppforinger` med `serie`, fra i dag til og med i dag + 366 dager i
-- fagmiljøets tidssone. Kalenderen, invariantene, kladden, fordelingen,
-- vaktbelastningen, påminnelsene, endringsloggen og dørklokken virker dermed
-- uendret. Unntakene (`personal.statusserieunntak`) sier hvilke datoer serien
-- ikke har:
--
-- - `utelatt`: valgt bort ved lagringen fordi datoen var opptatt eller brøt
--   reglene (konflikten vises før lagring, og ingenting skrives over);
-- - `slettet` og `endret`: en enkelt forekomst er slettet eller endret i
--   kalenderen («Bare denne»), og raden er løsrevet fra serien; en låst
--   forekomst eller en med fritak som serien ikke lenger skal ha, løsrives
--   også (`endret`) i stedet for å slettes;
-- - `hoppet_over`: datoen var opptatt eller ugyldig da den kom innenfor
--   horisonten (`personal.utvid_statusserier`, hver time med pg_cron).
--
-- Reglene:
--
-- - Ingen serieendring rører en dato før i dag: delene før i dag står, og bare
--   forekomstene fra i dag stemmes av mot den nye listen. En forekomst som
--   allerede stemmer, står (samme rad, samme revisjon og fritak).
-- - Ingenting skrives over. En eksisterende registrering blir aldri en
--   forekomst, unntatt cellen brukeren startet fra (`kilde`, med revisjonen
--   som ble sett): den er et uttrykkelig valg.
-- - Et administrativt vaktfritak følger aldri en serie, og en serie fjerner
--   det aldri: en forekomst med fritak (eller lås) slettes eller endres ikke
--   av en serieendring, men løsrives og står. Ingen svar eller feil nevner
--   fritaket.
-- - Bare statuser uten bemanningsbehov kan gjentas (`personal.kan_gjentas`).
--   Kollegaen lager og endrer bare egne serier (`personal.meg`, og
--   `personal.egen_sperre` for hver ny forekomst), planleggerne alle. Alt
--   krever funksjonen `personal-gjentakelser` i tillegg til `personal`.
-- - Hver kommando tar revisjonen klienten så (`PT409` ellers), gir serien en
--   ny revisjon og skriver hele listen i revisjonssporet
--   (`personal.statusseriehistorikk`). Angre og gjør om er nye kommandoer med
--   den forrige eller neste listen. Et nytt unntak (en enkelt forekomst
--   endret i kalenderen, en dato hoppet over) gir også serien en ny revisjon,
--   og en registrering som får seriens innhold igjen på en slik dato (en
--   angring av «Bare denne»), knyttes til serien igjen.
-- - Horisonten flyttes bare der funksjonen ikke er av, og bare for aktive
--   medarbeidere. Fordelingen sikrer den før den regner
--   (`public.personal_seriedekning`), og avviser en periode forbi den.
-- - Et avsluttet medlemskap avslutter seriene samme dag
--   (`personal.avslutt_medarbeider`); de gjenopptas aldri av seg selv. En
--   serie som er ferdig (sluttdato eller antall), er ikke lenger i listen og
--   utvides ikke. `personal.rydd_statusserier` fjerner det som er eldre enn
--   oppbevaringstiden, når den kjøres.
--
-- Tilbakeføring: en ny migrasjon som fjerner pg_cron-jobben, funksjonene
-- `public.personal_*statusserie*` og `public.personal_seriedekning`, utløseren,
-- kolonnen `serie` (radene står som enkeltregistreringer), de fire tabellene,
-- og setter `personal.oppforing_json`, `personal.for_oppforing`,
-- `personal.klokke_oppforinger` og `personal.avslutt_medarbeider` tilbake.

-- --- 1. Tabellene ------------------------------------------------------------------

create table personal.statusserier (
  id uuid primary key default gen_random_uuid(),
  fagmiljo_id uuid not null,
  medarbeider_id uuid not null,
  -- Hvor langt forekomstene er skrevet i kalenderen.
  materialisert_til date not null,
  -- Den siste datoen delene kan gi; tom når serien ikke slutter.
  siste date,
  revisjon bigint not null default nextval('personal.revisjoner'),
  laget_av uuid references public.profiles (id) on delete set null,
  laget_kl timestamptz not null default now(),
  endret_av uuid references public.profiles (id) on delete set null,
  endret_kl timestamptz not null default now(),
  constraint statusserier_medarbeider foreign key (medarbeider_id, fagmiljo_id)
    references personal.medarbeidere (id, fagmiljo_id) on delete cascade
);

create index statusserier_fagmiljo_idx on personal.statusserier (fagmiljo_id, medarbeider_id);

comment on table personal.statusserier is
  'Gjentakende medarbeiderstatuser: identiteten, revisjonen og hvor langt forekomstene er skrevet i personal.oppforinger (docs/personal-aktiviteter.md §9.4).';

create table personal.statusseriedeler (
  serie_id uuid not null references personal.statusserier (id) on delete cascade,
  fra date not null,
  til date,
  -- Datoen regelen telles fra (takten og antallet); høyst `fra`.
  anker date not null,
  status_id text not null,
  fra_min smallint,
  til_min smallint,
  merknad text,
  regel jsonb not null,
  primary key (serie_id, fra),
  constraint statusseriedeler_tidsrom check (til is null or til >= fra),
  constraint statusseriedeler_anker check (anker <= fra),
  constraint statusseriedeler_regel check (personal.gjentakelsesfeil(anker, regel) is null),
  constraint statusseriedeler_status_form check (status_id ~ '^[a-z0-9]+(-[a-z0-9]+)*$' and char_length(status_id) <= 40),
  constraint statusseriedeler_tid check (
    (fra_min is null) = (til_min is null) and (fra_min is null or (fra_min >= 0 and til_min <= 1440 and fra_min < til_min))
  ),
  constraint statusseriedeler_merknad check (merknad is null or (merknad = personal.merknad(merknad) and personal.merknadsfeil(merknad) is null))
);

comment on table personal.statusseriedeler is
  'Innholdet i en statusserie som en ordnet liste av deler uten overlapp; «Denne og alle fremtidige» lager en ny del (docs/personal-aktiviteter.md §9.3).';

create table personal.statusserieunntak (
  serie_id uuid not null references personal.statusserier (id) on delete cascade,
  dato date not null,
  art text not null,
  grunn text,
  kl timestamptz not null default now(),
  primary key (serie_id, dato),
  constraint statusserieunntak_art check (art in ('utelatt', 'slettet', 'endret', 'hoppet_over')),
  constraint statusserieunntak_grunn check (grunn is null or char_length(grunn) <= 500)
);

comment on table personal.statusserieunntak is
  'Datoene en statusserie ikke har som vanlig forekomst, og hvorfor (docs/personal-aktiviteter.md §9.4).';

create table personal.statusseriehistorikk (
  serie_id uuid not null references personal.statusserier (id) on delete cascade,
  revisjon bigint not null,
  deler jsonb not null,
  av uuid references public.profiles (id) on delete set null,
  kl timestamptz not null default now(),
  primary key (serie_id, revisjon)
);

comment on table personal.statusseriehistorikk is
  'Revisjonssporet for statusseriene: hele listen av deler etter hver kommando, hvem og når (docs/personal-aktiviteter.md §9.3).';

alter table personal.oppforinger add column serie uuid references personal.statusserier (id) on delete set null;
create index oppforinger_serie_idx on personal.oppforinger (serie) where serie is not null;

-- --- 2. Hjelperne -------------------------------------------------------------------

-- Om statusen kan gjentas (§2.3): kjent og aktiv, uten bemanning i oppsettet,
-- ikke «én per dag» og ikke fremhevet. Som `kanGjentas` i statusserier.ts.
create function personal.kan_gjentas(regler jsonb, status text)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select coalesce(
    (personal.statusdef(regler, status) -> 'active') = 'true'::jsonb
      and (personal.statusdef(regler, status) -> 'uniquePerDay') is distinct from 'true'::jsonb
      and (personal.statusdef(regler, status) -> 'highlighted') is distinct from 'true'::jsonb
      and not exists (select 1 from jsonb_array_elements(regler -> 'staffing') r where r ->> 'statusId' = status),
    false)
$$;

-- Horisonten for forekomstene: i dag + 366 dager i fagmiljøets tidssone
-- (`SERIEHORISONT_DAGER` i statusserier.ts; en prøve holder dem like).
create function personal.seriehorisont(fagmiljo uuid)
returns date
language sql
stable
security definer
set search_path = ''
as $$
  select personal.i_dag(seriehorisont.fagmiljo) + 366
$$;

create function personal.seriedel_json(d personal.statusseriedeler)
returns jsonb
language sql
immutable
set search_path = ''
as $$
  select jsonb_strip_nulls(jsonb_build_object(
    'fra', d.fra,
    'til', d.til,
    'anker', d.anker,
    'status', d.status_id,
    'tid', case when d.fra_min is not null then jsonb_build_object('start', d.fra_min, 'end', d.til_min) end,
    'merknad', d.merknad,
    'regel', d.regel
  ))
$$;

create function personal.seriedeler_json(serie uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(jsonb_agg(personal.seriedel_json(d) order by d.fra), '[]'::jsonb)
  from personal.statusseriedeler d
  where d.serie_id = seriedeler_json.serie
$$;

-- Serien slik klienten får den: delene, revisjonen og unntakene fra i dag.
create function personal.statusserie_json(s personal.statusserier)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_strip_nulls(jsonb_build_object(
    'id', s.id,
    'medarbeider', s.medarbeider_id,
    'revisjon', s.revisjon,
    'siste', case when isfinite(s.siste) then s.siste end
  )) || jsonb_build_object(
    'deler', personal.seriedeler_json(s.id),
    'unntak', coalesce((
      select jsonb_agg(jsonb_strip_nulls(jsonb_build_object('dato', u.dato, 'art', u.art, 'grunn', u.grunn)) order by u.dato)
      from personal.statusserieunntak u
      where u.serie_id = s.id and u.dato >= personal.i_dag(s.fagmiljo_id)
    ), '[]'::jsonb))
$$;

-- Datoene delene gir i tidsrommet (høyst 400 dager), med innholdet for hver,
-- uten unntakene.
create function personal.seriedatoer(serie uuid, fra date, til date)
returns table (dato date, status_id text, fra_min smallint, til_min smallint, merknad text)
language sql
stable
security definer
set search_path = ''
as $$
  select g.d, d.status_id, d.fra_min, d.til_min, d.merknad
  from personal.statusseriedeler d
  cross join lateral personal.gjentakelse_datoer(
    d.anker, d.regel, greatest(seriedatoer.fra, d.fra), least(seriedatoer.til, coalesce(d.til, seriedatoer.til))) g(d)
  where d.serie_id = seriedatoer.serie
    and greatest(seriedatoer.fra, d.fra) <= least(seriedatoer.til, coalesce(d.til, seriedatoer.til))
$$;

-- Forekomstene serien skal ha i tidsrommet: datoene uten unntak.
create function personal.serie_maal(serie uuid, fra date, til date)
returns table (dato date, status_id text, fra_min smallint, til_min smallint, merknad text)
language sql
stable
security definer
set search_path = ''
as $$
  select t.* from personal.seriedatoer(serie_maal.serie, serie_maal.fra, serie_maal.til) t
  where not exists (select 1 from personal.statusserieunntak u where u.serie_id = serie_maal.serie and u.dato = t.dato)
$$;

-- Den siste datoen delene kan gi, null når en del aldri slutter, og
-- `-infinity` uten deler.
create function personal.seriens_siste(serie uuid)
returns date
language sql
stable
security definer
set search_path = ''
as $$
  with deler as (
    select d.*, d.til is null and d.regel #>> '{slutt,type}' = 'aldri' as aapen
    from personal.statusseriedeler d
    where d.serie_id = seriens_siste.serie
  ),
  slutt as (
    -- Den siste forekomsten i delen (regelens egen slutt og delens til og med).
    select d.aapen, case when not d.aapen then (
      select max(a.dato) from personal.gjentakelse_alle(d.anker, d.regel, coalesce(d.til, date '2099-12-31')) a where a.dato >= d.fra
    ) end as dato
    from deler d
  )
  select case
    when count(*) = 0 then '-infinity'::date
    when bool_or(aapen) then null
    else max(coalesce(dato, '-infinity'::date))
  end
  from slutt
$$;

-- Formen og reglene for én del: `fra`, `til`, `anker`, `status`, `tid`,
-- `merknad` og `regel`. Gir feilen, eller null.
create function personal.seriedelfeil(fagmiljo uuid, d jsonb)
returns text
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  fra date;
  anker date;
  regler jsonb;
  feil text;
begin
  if jsonb_typeof(d) is distinct from 'object'
     or exists (select 1 from jsonb_object_keys(d) k where k not in ('fra', 'til', 'anker', 'status', 'tid', 'merknad', 'regel'))
     or jsonb_typeof(d -> 'status') is distinct from 'string'
     or jsonb_typeof(d -> 'fra') is distinct from 'string'
     or jsonb_typeof(d -> 'anker') is distinct from 'string'
     or coalesce(jsonb_typeof(d -> 'til'), 'null') not in ('null', 'string')
     or coalesce(jsonb_typeof(d -> 'merknad'), 'null') not in ('null', 'string')
     or coalesce(jsonb_typeof(d -> 'tid'), 'null') not in ('null', 'object') then
    return 'Gjentakelsen har feil form.';
  end if;
  fra := personal.som_dato(d ->> 'fra');
  anker := personal.som_dato(d ->> 'anker');
  if fra is null or anker is null or anker > fra
     or (jsonb_typeof(d -> 'til') = 'string' and (personal.som_dato(d ->> 'til') is null or personal.som_dato(d ->> 'til') < fra)) then
    return 'Gjentakelsen har feil form.';
  end if;
  if not personal.gyldig_tid(d -> 'tid')
     or (jsonb_typeof(d -> 'tid') = 'object' and exists (select 1 from jsonb_object_keys(d -> 'tid') k where k not in ('start', 'end'))) then
    return 'Klokkeslettene er ugyldige: «Til» må være etter «Fra».';
  end if;
  feil := personal.merknadsfeil(d ->> 'merknad');
  if feil is not null then
    return feil;
  end if;
  feil := personal.gjentakelsesfeil(anker, d -> 'regel');
  if feil is not null then
    return feil;
  end if;
  regler := personal.regler_for(seriedelfeil.fagmiljo, greatest(fra, personal.i_dag(seriedelfeil.fagmiljo)));
  if personal.statusdef(regler, d ->> 'status') is null then
    return 'Ukjent status.';
  end if;
  if not personal.kan_gjentas(regler, d ->> 'status') then
    return 'Vakter og andre bemannede oppgaver kan ikke gjentas.';
  end if;
  return null;
end;
$$;

-- Listen av deler fra klienten, kontrollert: hver del for seg, og i stigende
-- rekkefølge uten overlapp. 22023 med meldingen ellers.
create function personal.les_seriedeler(fagmiljo uuid, deler jsonb)
returns personal.statusseriedeler[]
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  ut personal.statusseriedeler[] := '{}';
  d jsonb;
  x personal.statusseriedeler;
  forrige personal.statusseriedeler;
  feil text;
begin
  if jsonb_typeof(deler) is distinct from 'array' or jsonb_array_length(deler) > 100 then
    raise exception 'Gjentakelsen har feil form.' using errcode = '22023';
  end if;
  for d in select v from jsonb_array_elements(deler) v loop
    feil := personal.seriedelfeil(les_seriedeler.fagmiljo, d);
    if feil is not null then
      raise exception '%', feil using errcode = '22023';
    end if;
    x := null;
    x.fra := personal.som_dato(d ->> 'fra');
    x.til := personal.som_dato(d ->> 'til');
    x.anker := personal.som_dato(d ->> 'anker');
    x.status_id := d ->> 'status';
    x.fra_min := (d -> 'tid' ->> 'start')::smallint;
    x.til_min := (d -> 'tid' ->> 'end')::smallint;
    x.merknad := personal.merknad(d ->> 'merknad');
    x.regel := d -> 'regel';
    if forrige.fra is not null and (forrige.til is null or forrige.til >= x.fra) then
      raise exception 'Delene i gjentakelsen overlapper.' using errcode = '22023';
    end if;
    ut := ut || x;
    forrige := x;
  end loop;
  return ut;
end;
$$;

-- `nye` gjelder fra og med i dag: delene før i dag står som de var, og en del
-- som fortsetter uendret over i dag, er fortsatt én del.
create function personal.sett_sammen_deler(gamle personal.statusseriedeler[], nye personal.statusseriedeler[], i_dag date)
returns personal.statusseriedeler[]
language plpgsql
immutable
set search_path = ''
as $$
declare
  ut personal.statusseriedeler[] := '{}';
  x personal.statusseriedeler;
  siste personal.statusseriedeler;
begin
  foreach x in array gamle loop
    continue when x.fra >= i_dag;
    x.til := least(coalesce(x.til, i_dag - 1), i_dag - 1);
    ut := ut || x;
  end loop;
  foreach x in array nye loop
    continue when x.til is not null and x.til < i_dag;
    x.fra := greatest(x.fra, i_dag);
    siste := ut[cardinality(ut)];
    if siste.fra is not null and siste.til = x.fra - 1
       and (siste.anker, siste.status_id, siste.fra_min, siste.til_min, siste.merknad, siste.regel)
         is not distinct from (x.anker, x.status_id, x.fra_min, x.til_min, x.merknad, x.regel) then
      siste.til := x.til;
      ut[cardinality(ut)] := siste;
    else
      ut := ut || x;
    end if;
  end loop;
  return ut;
end;
$$;

-- --- 3. Forekomstene stemmes av ----------------------------------------------------

-- Stemmer forekomstene fra og med `fra` til og med `til` av mot delene:
--
-- 1. en forekomst serien ikke lenger skal ha (eller med annet innhold),
--    slettes; er den låst, har den fritak, eller er den kilden, løsrives den og
--    står (`endret` når serien fortsatt har datoen);
-- 2. en ny dato skrives når cellen er tom og reglene tillater det. Kilden
--    (cellen brukeren startet fra, med revisjonen som ble sett) blir
--    forekomsten når innholdet er det samme. Ellers er datoen en konflikt:
--    ved lagringen 22023 med `konflikter` i detaljen til den er valgt bort i
--    `utelat` (blir `utelatt`), ved utvidelsen `hoppet_over`.
--
-- `meg` er kollegaen som endrer egne statuser (null for planleggerne og
-- utvidelsen). Kalleren har låst oppsettet og serien; datoene låses her i fast
-- rekkefølge. Gir antallet nye unntak.
create function personal.skriv_statusserie(s personal.statusserier, fra date, til date, utelat date[], utvidelse boolean, kilde jsonb, meg uuid)
returns integer
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  m personal.medarbeidere;
  dag date;
  t record;
  o personal.oppforinger;
  i_dag date;
  grunn text;
  brudd text[];
  kildedato constant date := personal.som_dato(kilde ->> 'dato');
  konflikter jsonb := '[]';
  nye integer := 0;
begin
  if fra > til then
    return 0;
  end if;
  select * into m from personal.medarbeidere x where x.id = s.medarbeider_id;
  i_dag := personal.i_dag(s.fagmiljo_id);
  perform 1 from personal.vaktplaner v where v.fagmiljo_id = s.fagmiljo_id for share;
  for dag in
    select x.dato from personal.serie_maal(s.id, fra, til) x
    union
    select o2.dato from personal.oppforinger o2 where o2.serie = s.id and o2.dato between fra and til
    order by 1
  loop
    perform personal.las_dag(s.fagmiljo_id, dag);
  end loop;

  perform set_config('personal.serieoperasjon', 'ja', true);

  -- 1. Det serien ikke lenger skal ha.
  for o in
    select * from personal.oppforinger o2
    where o2.serie = s.id and o2.dato between fra and til
      and not exists (
        select 1 from personal.serie_maal(s.id, o2.dato, o2.dato) x
        where (x.status_id, x.fra_min, x.til_min, x.merknad) is not distinct from (o2.status_id, o2.fra_min, o2.til_min, o2.merknad))
    order by o2.dato
  loop
    if o.laast or o.fritak or o.dato = kildedato then
      update personal.oppforinger x set serie = null where x.id = o.id;
      if exists (select 1 from personal.serie_maal(s.id, o.dato, o.dato)) then
        insert into personal.statusserieunntak (serie_id, dato, art) values (s.id, o.dato, 'endret')
        on conflict (serie_id, dato) do update set art = 'endret', grunn = null, kl = now();
        nye := nye + 1;
      end if;
    else
      delete from personal.oppforinger x where x.id = o.id;
    end if;
  end loop;

  -- 2. De nye datoene.
  for t in select * from personal.serie_maal(s.id, fra, til) x order by x.dato loop
    continue when utvidelse and not personal.aktiv_paa(m, t.dato);
    select * into o from personal.oppforinger x where x.medarbeider_id = m.id and x.dato = t.dato;
    continue when o.serie = s.id;
    grunn := null;
    if o.id is not null then
      if t.dato = kildedato and kilde ? 'revisjon' and o.serie is null
         and (o.status_id, o.fra_min, o.til_min, o.merknad) is not distinct from (t.status_id, t.fra_min, t.til_min, t.merknad) then
        if (kilde ->> 'revisjon') is distinct from o.revisjon::text then
          raise exception 'Kalenderen er endret av en annen siden den ble hentet. Hent den på nytt.' using errcode = 'PT409';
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

-- Gir serien listen `nye` fra og med i dag, med ny revisjon og en rad i
-- revisjonssporet, og stemmer forekomstene av til horisonten. Kalleren har
-- låst oppsettet og serien.
create function personal.sett_seriedeler(s personal.statusserier, nye personal.statusseriedeler[], utelat date[], kilde jsonb, meg uuid)
returns personal.statusserier
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  i_dag constant date := personal.i_dag(s.fagmiljo_id);
  horisont constant date := personal.seriehorisont(s.fagmiljo_id);
  gamle personal.statusseriedeler[];
  alle personal.statusseriedeler[];
  del personal.statusseriedeler;
begin
  select coalesce(array_agg(d order by d.fra), '{}') into gamle from personal.statusseriedeler d where d.serie_id = s.id;
  alle := personal.sett_sammen_deler(gamle, nye, i_dag);
  delete from personal.statusseriedeler d where d.serie_id = s.id;
  foreach del in array alle loop
    del.serie_id := s.id;
    insert into personal.statusseriedeler select (del).*;
  end loop;
  -- Det som ble hoppet over, vurderes på nytt (og vises som konflikt); det brukeren valgte bort, står.
  delete from personal.statusserieunntak u where u.serie_id = s.id and u.dato >= i_dag and u.art = 'hoppet_over';
  update personal.statusserier x
  set siste = personal.seriens_siste(s.id), materialisert_til = horisont, revisjon = nextval('personal.revisjoner'),
    endret_av = (select auth.uid()), endret_kl = now()
  where x.id = s.id
  returning * into s;
  insert into personal.statusseriehistorikk (serie_id, revisjon, deler, av)
  values (s.id, s.revisjon, personal.seriedeler_json(s.id), (select auth.uid()));
  perform personal.skriv_statusserie(s, i_dag, horisont, utelat, false, kilde, meg);
  return s;
end;
$$;

-- --- 4. Bare denne: en enkelt forekomst i kalenderen -------------------------------

-- En forekomst som endres eller slettes i kalenderen, utenfor en
-- seriekommando, blir et unntak: den slettede kommer ikke tilbake, og den
-- endrede står som en vanlig registrering. Låsen og fritaket alene endrer
-- ikke forekomsten. Får en registrering seriens innhold igjen på en slik dato
-- (for eksempel når «Bare denne» angres), knyttes den til serien igjen.
-- Serien får en ny revisjon i begge tilfellene.
create function personal.serieunntak_i_kalenderen()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  igjen uuid;
begin
  if current_setting('personal.serieoperasjon', true) = 'ja' then
    return coalesce(new, old);
  end if;
  if tg_op = 'DELETE' then
    if old.serie is not null then
      insert into personal.statusserieunntak (serie_id, dato, art) values (old.serie, old.dato, 'slettet')
      on conflict (serie_id, dato) do update set art = 'slettet', grunn = null, kl = now();
      update personal.statusserier x set revisjon = nextval('personal.revisjoner') where x.id = old.serie;
    end if;
    return old;
  end if;
  if tg_op = 'UPDATE' and old.serie is not null and new.serie is not distinct from old.serie
     and (new.status_id, new.fra_min, new.til_min, new.merknad, new.dato, new.medarbeider_id)
       is distinct from (old.status_id, old.fra_min, old.til_min, old.merknad, old.dato, old.medarbeider_id) then
    new.serie := null;
    insert into personal.statusserieunntak (serie_id, dato, art) values (old.serie, old.dato, 'endret')
    on conflict (serie_id, dato) do update set art = 'endret', grunn = null, kl = now();
    update personal.statusserier x set revisjon = nextval('personal.revisjoner') where x.id = old.serie;
  end if;
  if new.serie is null and not new.laast and not new.fritak
     and (tg_op = 'INSERT' or (new.status_id, new.fra_min, new.til_min, new.merknad) is distinct from (old.status_id, old.fra_min, old.til_min, old.merknad)) then
    select u.serie_id into igjen
    from personal.statusserieunntak u
    join personal.statusserier s on s.id = u.serie_id
    where s.medarbeider_id = new.medarbeider_id and u.dato = new.dato and u.art in ('slettet', 'endret')
      and exists (
        select 1 from personal.seriedatoer(u.serie_id, new.dato, new.dato) x
        where (x.status_id, x.fra_min, x.til_min, x.merknad) is not distinct from (new.status_id, new.fra_min, new.til_min, new.merknad))
    limit 1;
    if igjen is not null then
      new.serie := igjen;
      delete from personal.statusserieunntak u where u.serie_id = igjen and u.dato = new.dato;
      update personal.statusserier x set revisjon = nextval('personal.revisjoner') where x.id = igjen;
    end if;
  end if;
  return new;
end;
$$;

create trigger oppforinger_serieunntak
before insert or update or delete on personal.oppforinger
for each row execute function personal.serieunntak_i_kalenderen();

-- Som før (20261127220000_personal_kalender.sql), med `serie` blant det som gir
-- registreringen en ny revisjon: en forekomst som knyttes til eller løsrives fra
-- en serie, er en endring andre klienter må se, og en eldre klient kan ikke
-- skrive over den.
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
  if (new.id, new.status_id, new.fra_min, new.til_min, new.merknad, new.laast, new.regelversjon, new.serie)
     is distinct from (old.id, old.status_id, old.fra_min, old.til_min, old.merknad, old.laast, old.regelversjon, old.serie) then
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

-- Som før (20261128190000_personal_egne_statuser.sql), med `serie`: en
-- forekomst som knyttes til eller løsrives fra en serie, ringer dørklokken.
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
    where (n.id, n.status_id, n.fra_min, n.til_min, n.merknad, n.laast, n.regelversjon, n.serie)
      is distinct from (g.id, g.status_id, g.fra_min, g.til_min, g.merknad, g.laast, g.regelversjon, g.serie);
    insert into personal.fritaksringer (fagmiljo_id, maned)
    select distinct n.fagmiljo_id, date_trunc('month', n.dato)::date
    from nye n
    join gamle g on g.medarbeider_id = n.medarbeider_id and g.dato = n.dato
    where (n.id, n.status_id, n.fra_min, n.til_min, n.merknad, n.laast, n.regelversjon, n.serie)
      is not distinct from (g.id, g.status_id, g.fra_min, g.til_min, g.merknad, g.laast, g.regelversjon, g.serie)
      and (n.fritak, n.fritak_revisjon) is distinct from (g.fritak, g.fritak_revisjon)
    on conflict do nothing;
  end if;
  return null;
end;
$$;

-- --- 5. Kommandoene ---------------------------------------------------------------

-- Utelatte datoer og kilden fra klienten, kontrollert.
create function personal.les_utelat(utelat jsonb)
returns date[]
language plpgsql
immutable
set search_path = ''
as $$
declare
  ut date[];
begin
  if coalesce(jsonb_typeof(utelat), 'null') not in ('null', 'array') then
    raise exception 'Gjentakelsen har feil form.' using errcode = '22023';
  end if;
  select coalesce(array_agg(personal.som_dato(x)), '{}') into ut from jsonb_array_elements_text(coalesce(utelat, '[]')) x;
  if array_position(ut, null) is not null then
    raise exception 'Gjentakelsen har feil form.' using errcode = '22023';
  end if;
  return ut;
end;
$$;

create function personal.les_kilde(kilde jsonb)
returns jsonb
language plpgsql
immutable
set search_path = ''
as $$
begin
  if kilde is null or jsonb_typeof(kilde) = 'null' then
    return null;
  end if;
  if jsonb_typeof(kilde) <> 'object'
     or exists (select 1 from jsonb_object_keys(kilde) k where k not in ('dato', 'revisjon'))
     or personal.som_dato(kilde ->> 'dato') is null
     or (kilde ? 'revisjon' and not personal.er_heltall(kilde -> 'revisjon')) then
    raise exception 'Gjentakelsen har feil form.' using errcode = '22023';
  end if;
  return kilde;
end;
$$;

-- Ny serie for medarbeideren med listen av deler (som regel én), fra i dag
-- eller senere. `kilde` er cellen brukeren startet fra ({dato, revisjon}), og
-- `utelat` datoene brukeren har valgt bort etter konflikten.
create function public.personal_lagre_statusserie(fagmiljo uuid, medarbeider uuid, deler jsonb, kilde jsonb, utelat jsonb)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  r constant text := personal.krev_skrivetilgang(personal_lagre_statusserie.fagmiljo, 'editOwnStatus');
  -- I tillegg funksjonen, med det samme svaret som for noe som ikke finnes.
  bruker constant uuid := intern.krev_funksjon('personal-gjentakelser', personal_lagre_statusserie.fagmiljo);
  meg constant uuid := case when not personal.kan(r, 'editCalendar') then personal.meg(personal_lagre_statusserie.fagmiljo, bruker) end;
  m personal.medarbeidere;
  nye personal.statusseriedeler[];
  bort constant date[] := personal.les_utelat(utelat);
  k constant jsonb := personal.les_kilde(kilde);
  s personal.statusserier;
begin
  perform personal.las_oppsett(personal_lagre_statusserie.fagmiljo);
  select * into m from personal.medarbeidere x
  where x.id = personal_lagre_statusserie.medarbeider and x.fagmiljo_id = personal_lagre_statusserie.fagmiljo;
  if not found then
    raise exception 'Ukjent medarbeider.' using errcode = '22023';
  end if;
  if not personal.kan(r, 'editCalendar') and m.id is distinct from meg then
    raise exception 'Du kan bare endre dine egne statuser.' using errcode = '42501';
  end if;
  nye := personal.les_seriedeler(personal_lagre_statusserie.fagmiljo, deler);
  if cardinality(nye) = 0 then
    raise exception 'Gjentakelsen har feil form.' using errcode = '22023';
  end if;
  if nye[1].fra < personal.i_dag(m.fagmiljo_id) then
    raise exception 'En gjentakelse kan bare begynne i dag eller senere.' using errcode = '22023';
  end if;
  insert into personal.statusserier (fagmiljo_id, medarbeider_id, materialisert_til, laget_av, endret_av)
  values (m.fagmiljo_id, m.id, personal.seriehorisont(m.fagmiljo_id), bruker, bruker)
  returning * into s;
  s := personal.sett_seriedeler(s, nye, bort, k, meg);
  return jsonb_build_object('serie', personal.statusserie_json(s));
end;
$$;

comment on function public.personal_lagre_statusserie(uuid, uuid, jsonb, jsonb, jsonb) is
  'Ny gjentakende medarbeiderstatus fra i dag eller senere, uten å skrive over noe; konflikter må velges bort (docs/personal-aktiviteter.md §9.4).';

-- Gir serien listen `deler` fra og med i dag: «Denne og alle fremtidige»,
-- «Hele serien», «Stopp» (en kortere eller tom liste), angre og gjør om.
-- Delene før i dag står uansett hva listen sier.
create function public.personal_endre_statusserie(fagmiljo uuid, serie uuid, forventet_revisjon bigint, deler jsonb, kilde jsonb, utelat jsonb)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  r constant text := personal.krev_skrivetilgang(personal_endre_statusserie.fagmiljo, 'editOwnStatus');
  -- I tillegg funksjonen, med det samme svaret som for noe som ikke finnes.
  bruker constant uuid := intern.krev_funksjon('personal-gjentakelser', personal_endre_statusserie.fagmiljo);
  meg constant uuid := case when not personal.kan(r, 'editCalendar') then personal.meg(personal_endre_statusserie.fagmiljo, bruker) end;
  bort constant date[] := personal.les_utelat(utelat);
  k constant jsonb := personal.les_kilde(kilde);
  nye personal.statusseriedeler[];
  s personal.statusserier;
begin
  perform personal.las_oppsett(personal_endre_statusserie.fagmiljo);
  select * into s from personal.statusserier x
  where x.id = personal_endre_statusserie.serie and x.fagmiljo_id = personal_endre_statusserie.fagmiljo
  for update;
  if not found then
    raise exception 'Ukjent gjentakelse.' using errcode = '22023';
  end if;
  if not personal.kan(r, 'editCalendar') and s.medarbeider_id is distinct from meg then
    raise exception 'Du kan bare endre dine egne statuser.' using errcode = '42501';
  end if;
  if s.revisjon is distinct from forventet_revisjon then
    raise exception 'Gjentakelsen er endret av en annen siden den ble hentet. Hent den på nytt.' using errcode = 'PT409';
  end if;
  nye := personal.les_seriedeler(personal_endre_statusserie.fagmiljo, deler);
  s := personal.sett_seriedeler(s, nye, bort, k, meg);
  return jsonb_build_object('serie', personal.statusserie_json(s));
end;
$$;

comment on function public.personal_endre_statusserie(uuid, uuid, bigint, jsonb, jsonb, jsonb) is
  'Gir en gjentakende medarbeiderstatus en ny liste av deler fra og med i dag; tidligere datoer står (docs/personal-aktiviteter.md §9.3–9.4).';

-- Seriene som har datoer i dag eller senere, med unntakene fra i dag: egne for
-- kollegaen, alle for planleggerne.
create function public.personal_statusserier(fagmiljo uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  r constant text := personal.krev_tilgang(personal_statusserier.fagmiljo, 'view');
  -- I tillegg funksjonen, med det samme svaret som for noe som ikke finnes.
  bruker constant uuid := intern.krev_funksjon('personal-gjentakelser', personal_statusserier.fagmiljo);
  i_dag constant date := personal.i_dag(personal_statusserier.fagmiljo);
  meg uuid;
begin
  if not personal.kan(r, 'editCalendar') then
    meg := personal.meg(personal_statusserier.fagmiljo, bruker);
  end if;
  return coalesce((
    select jsonb_agg(personal.statusserie_json(s) order by s.medarbeider_id, s.laget_kl, s.id)
    from personal.statusserier s
    where s.fagmiljo_id = personal_statusserier.fagmiljo
      and (s.siste is null or s.siste >= i_dag)
      and exists (select 1 from personal.statusseriedeler d where d.serie_id = s.id and (d.til is null or d.til >= i_dag))
      and (personal.kan(r, 'editCalendar') or s.medarbeider_id = meg)
  ), '[]'::jsonb);
end;
$$;

comment on function public.personal_statusserier(uuid) is
  'De gjentakende medarbeiderstatusene som har datoer fra i dag: egne for kollegaen, alle for planleggerne (docs/personal-aktiviteter.md §9.4).';

-- --- 6. Horisonten og dekningen ----------------------------------------------------

-- Om seriene i fagmiljøet skal holdes ved like: ikke når personalkalenderen
-- eller gjentakelsene er slått av der.
create function personal.serier_i_drift(fagmiljo uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select intern.funksjonstilstand('personal', serier_i_drift.fagmiljo) <> 'av'
    and intern.funksjonstilstand('personal-gjentakelser', serier_i_drift.fagmiljo) <> 'av'
$$;

-- Skriver forekomstene som er kommet innenfor horisonten. En opptatt eller
-- ugyldig dato skrives aldri over, men blir `hoppet_over` (ny revisjon for
-- serien). Bare der funksjonen ikke er av, og bare på dager medarbeideren er
-- aktiv. Gir antallet serier som ble utvidet.
create function personal.utvid_statusserier(fagmiljo uuid default null)
returns integer
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  kandidat personal.statusserier;
  s personal.statusserier;
  horisont date;
  antall integer := 0;
begin
  for kandidat in
    select * from personal.statusserier x
    where (utvid_statusserier.fagmiljo is null or x.fagmiljo_id = utvid_statusserier.fagmiljo)
      and x.materialisert_til < personal.seriehorisont(x.fagmiljo_id)
      and (x.siste is null or x.siste > greatest(x.materialisert_til, personal.i_dag(x.fagmiljo_id) - 1))
      and personal.serier_i_drift(x.fagmiljo_id)
    order by x.fagmiljo_id, x.id
  loop
    perform personal.las_oppsett(kandidat.fagmiljo_id);
    select * into s from personal.statusserier x where x.id = kandidat.id for update;
    horisont := personal.seriehorisont(s.fagmiljo_id);
    continue when s.materialisert_til >= horisont;
    if personal.skriv_statusserie(s, greatest(s.materialisert_til + 1, personal.i_dag(s.fagmiljo_id)), horisont, '{}', true, null, null) > 0 then
      update personal.statusserier x set revisjon = nextval('personal.revisjoner') where x.id = s.id;
    end if;
    update personal.statusserier x set materialisert_til = horisont where x.id = s.id;
    antall := antall + 1;
  end loop;
  return antall;
end;
$$;

comment on function personal.utvid_statusserier(uuid) is
  'Skriver forekomstene av statusseriene som er kommet innenfor horisonten (i dag + 366 dager) der funksjonen ikke er av; kjøres hver time med pg_cron.';

do $$
begin
  if to_regnamespace('cron') is not null then
    execute $sql$ select cron.schedule('personal-statusserier', '7 * * * *', 'select personal.utvid_statusserier()') $sql$;
  end if;
end
$$;

-- Til og med hvilken dato de gjentakende statusene står i kalenderen
-- (`{dekning}`), etter at horisonten er flyttet frem nå (uten å vente på
-- pg_cron); null når fagmiljøet ikke har serier i drift. Fordelingen bruker den før den regner, og avviser
-- en periode som går lenger (`allocationPeriodError`). Krever ikke
-- gjentakelsesfunksjonen: fordelingen virker som før der den er av.
create function public.personal_seriedekning(fagmiljo uuid)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  r constant text := personal.krev_skrivetilgang(personal_seriedekning.fagmiljo, 'editCalendar');
begin
  if not personal.serier_i_drift(personal_seriedekning.fagmiljo) then
    return jsonb_build_object('dekning', null);
  end if;
  perform personal.utvid_statusserier(personal_seriedekning.fagmiljo);
  return jsonb_build_object('dekning', (
    select min(s.materialisert_til) from personal.statusserier s
    where s.fagmiljo_id = personal_seriedekning.fagmiljo and (s.siste is null or s.siste > s.materialisert_til)
  ));
end;
$$;

comment on function public.personal_seriedekning(uuid) is
  'Til og med hvilken dato de gjentakende statusene står i kalenderen, etter at horisonten er flyttet frem; null uten serier i drift (docs/personal-aktiviteter.md §9.4).';

revoke all on function public.personal_lagre_statusserie(uuid, uuid, jsonb, jsonb, jsonb) from public, anon;
revoke all on function public.personal_endre_statusserie(uuid, uuid, bigint, jsonb, jsonb, jsonb) from public, anon;
revoke all on function public.personal_statusserier(uuid) from public, anon;
revoke all on function public.personal_seriedekning(uuid) from public, anon;
grant execute on function public.personal_lagre_statusserie(uuid, uuid, jsonb, jsonb, jsonb) to authenticated;
grant execute on function public.personal_endre_statusserie(uuid, uuid, bigint, jsonb, jsonb, jsonb) to authenticated;
grant execute on function public.personal_statusserier(uuid) to authenticated;
grant execute on function public.personal_seriedekning(uuid) to authenticated;

-- --- 7. Medlemskapet og oppbevaringen ----------------------------------------------

-- Avslutter medarbeiderens serier etter `dag`: delene slutter da, unntakene
-- etter fjernes, og serien får en ny revisjon og en rad i revisjonssporet. En
-- avsluttet serie gjenopptas aldri av seg selv.
create function personal.avslutt_statusserier(medarbeider uuid, dag date)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  s personal.statusserier;
begin
  for s in select * from personal.statusserier x where x.medarbeider_id = avslutt_statusserier.medarbeider order by x.id for update loop
    continue when s.siste is not null and s.siste <= dag;
    delete from personal.statusseriedeler d where d.serie_id = s.id and d.fra > dag;
    update personal.statusseriedeler d set til = dag where d.serie_id = s.id and (d.til is null or d.til > dag);
    delete from personal.statusserieunntak u where u.serie_id = s.id and u.dato > dag;
    update personal.statusserier x
    set siste = coalesce(personal.seriens_siste(s.id), dag), materialisert_til = least(x.materialisert_til, dag),
      revisjon = nextval('personal.revisjoner'), endret_av = (select auth.uid()), endret_kl = now()
    where x.id = s.id
    returning * into s;
    insert into personal.statusseriehistorikk (serie_id, revisjon, deler, av)
    values (s.id, s.revisjon, personal.seriedeler_json(s.id), (select auth.uid()));
  end loop;
end;
$$;

-- Som før (20261203090000_personal_kontosletting.sql), med seriene avsluttet
-- samme dag og registreringene etter i dag fjernet som en del av det (ingen
-- unntak for dem).
create or replace function personal.avslutt_medarbeider(medarbeider uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  m personal.medarbeidere;
  dag date;
  siste personal.medarbeiderperioder;
begin
  select * into m from personal.medarbeidere x where x.id = avslutt_medarbeider.medarbeider for update;
  if not found then
    return;
  end if;
  dag := personal.i_dag(m.fagmiljo_id);
  select * into siste from personal.medarbeiderperioder p where p.medarbeider_id = m.id order by p.fra desc limit 1;
  if siste.id is null or siste.til is not null then
    return;
  end if;
  update personal.medarbeiderperioder p set til = dag where p.id = siste.id;
  update personal.medarbeidere x set aktiv_til = dag where x.id = m.id;
  perform personal.avslutt_statusserier(m.id, dag);
  perform set_config('personal.serieoperasjon', 'ja', true);
  delete from personal.oppforinger o where o.medarbeider_id = m.id and o.dato > dag;
  perform set_config('personal.serieoperasjon', '', true);
  delete from personal.kvalifikasjoner k where k.medarbeider_id = m.id and k.fra > dag;
  update personal.kvalifikasjoner k set til = dag where k.medarbeider_id = m.id and (k.til is null or k.til > dag);
  update personal.medarbeidere x set revisjon = x.revisjon + 1 where x.id = m.id;
  perform personal.logg_innstilling(m, 'medlemskap', jsonb_build_object('aktiv', true), jsonb_build_object('aktiv', false, 'til', dag));
end;
$$;

-- For oppbevaringstiden (docs/personal.md §1.3): fjerner deler, unntak og
-- revisjonsspor som sluttet før `grense`, og serier uten noe igjen. Kjøres av
-- den samme oppryddingen som sletter de gamle registreringene, når den er
-- vedtatt. Gir antallet serier som ble fjernet.
create function personal.rydd_statusserier(grense date)
returns integer
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  antall integer;
begin
  delete from personal.statusseriedeler d where d.til is not null and d.til < grense;
  delete from personal.statusserieunntak u where u.dato < grense;
  delete from personal.statusseriehistorikk h where h.kl < grense;
  with borte as (
    delete from personal.statusserier s
    where not exists (select 1 from personal.statusseriedeler d where d.serie_id = s.id)
      and s.laget_kl < grense
    returning 1
  )
  select count(*) into antall from borte;
  return antall;
end;
$$;

-- --- 8. Serien i kalenderen --------------------------------------------------------

-- Som før, med serien forekomsten hører til (`serie`), så kalenderen kan vise
-- at den gjentas, men bare for den som har funksjonen i fagmiljøet: uten den
-- er en forekomst en vanlig registrering. Ingen fritaksopplysning.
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
    'serie', case when o.serie is not null and intern.funksjon_tilgjengelig('personal-gjentakelser', o.fagmiljo_id, (select auth.uid())) then o.serie end
  )) || case when med_fritak then jsonb_build_object('fritak', o.fritak, 'fritak_revisjon', o.fritak_revisjon) else '{}'::jsonb end
$$;

-- Ingenting i `personal` kan kalles eller leses av API-rollene.
revoke all on all functions in schema personal from public, anon, authenticated, service_role;
revoke all on all tables in schema personal from public, anon, authenticated, service_role;
