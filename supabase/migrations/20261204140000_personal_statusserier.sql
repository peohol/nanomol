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
--   forekomst og kilden løsrives også (`endret`) i stedet for å endres;
-- - `hoppet_over`: datoen var opptatt eller ugyldig da den kom innenfor
--   horisonten (`personal.utvid_statusserier`, hver time med pg_cron).
--
-- Reglene:
--
-- - Ingen serieendring rører en dato før i dag: delene før i dag står, og bare
--   forekomstene fra i dag stemmes av mot den nye listen.
-- - Hver forekomst endres som en vanlig celle (§6.2 og §8.4 i personal.md),
--   så det synlige resultatet aldri avhenger av et skjult vaktfritak: den som
--   stemmer, står; den samme statusen med ny tid eller merknad endres der den
--   står og beholder fritaket; en annen status eller en dato serien ikke
--   lenger har, fjerner forekomsten (en ny status er en ny registrering uten
--   fritak). Serien gir aldri lås eller fritak, og ingen svar nevner fritaket.
-- - Ingenting skrives over. En registrering som står der, blir bare en
--   forekomst når den er seriens egen: cellen serien ble laget fra (`kilde`,
--   med revisjonen brukeren så; serien husker den), eller en rad serien selv
--   løsrev og får tilbake ved angre og gjør om. Ellers er datoen en konflikt.
-- - Bare statuser uten bemanningsbehov kan gjentas (`personal.kan_gjentas`),
--   og bare for medarbeidere som er med i planleggingen fremover. Kollegaen
--   lager og endrer bare egne serier (`personal.meg`, og `personal.egen_sperre`
--   for hver ny forekomst), planleggerne alle. Alt krever funksjonen
--   `personal-gjentakelser` i tillegg til `personal`. En del som bare
--   fortsetter det serien har, prøves ikke på nytt mot dagens oppsett.
-- - Hver kommando tar revisjonen klienten så (`PT409` ellers). Seriens
--   revisjon er antallet revisjoner den har fått (radene i revisjonssporet,
--   `personal.statusseriehistorikk`, pluss dem som er ryddet bort), så den
--   øker med hver lagret endring uansett rekkefølgen transaksjonene lagres i,
--   og hver ny revisjon er en rad der med hendelsen, hele listen og
--   unntakene: en
--   kommando, en enkelt forekomst endret i kalenderen, en forekomst knyttet til
--   serien igjen, en dato hoppet over, et avsluttet medlemskap. Dørklokken
--   ringer for hver (`serier`), også uten endrede celler.
-- - Angre og gjør om er nye kommandoer med den forrige eller neste listen og
--   det forrige eller neste settet av unntak (dato og art; grunnen og raden
--   fra revisjonssporet). En ny registrering knyttes aldri
--   til en serie av seg selv; angre av «Bare denne» gjør det uttrykkelig
--   (`public.personal_gjenopprett_serieforekomst`).
-- - Låserekkefølgen er oppsettet, seriene (etter id, alle før noen dato),
--   datoene i stigende rekkefølge, og så radene (`personal.las_seriedager`),
--   også i utvidelsen og avslutningen; kalenderkommandoene låser aldri
--   serieraden.
-- - En eksisterende forekomst endres eller fjernes bare der en vanlig
--   kalenderkommando kunne gjort det etter dagens oppsett
--   (`personal.serie_kan_ikke_endre`); ellers løsrives den og står.
-- - Horisonten flyttes bare der funksjonen ikke er av, og bare for aktive
--   medarbeidere. Grunnlaget for et forslag har dekningen
--   (`personal.seriegrunnlag`, i avtrykket), og fordelingen avviser en
--   periode forbi den; en senere endring av dekningen gjør forslaget foreldet.
-- - Et avsluttet medlemskap avslutter seriene samme dag
--   (`personal.avslutt_medarbeider`); de gjenopptas aldri av seg selv. En
--   serie som er ferdig (sluttdato eller antall), er ikke lenger i listen og
--   utvides ikke. `personal.rydd_statusserier` fjerner det som er eldre enn
--   oppbevaringstiden, når den kjøres.
--
-- Tilbakeføring: en ny migrasjon som fjerner pg_cron-jobben, funksjonene
-- `public.personal_*statusserie*`, `public.personal_gjenopprett_serieforekomst`
-- og `public.personal_seriedekning`, utløseren, kolonnen `serie` (radene står
-- som enkeltregistreringer), de fem tabellene, slaget `serier` i dørklokken,
-- og setter `personal.oppforing_json`, `personal.for_oppforing`,
-- `personal.klokke_oppforinger`, `personal.ring_fritak_ved_slutt`,
-- `personal.forslagsgrunnlag` og `personal.avslutt_medarbeider` tilbake.

-- --- 1. Tabellene ------------------------------------------------------------------

create table personal.statusserier (
  id uuid primary key default gen_random_uuid(),
  fagmiljo_id uuid not null,
  medarbeider_id uuid not null,
  -- Hvor langt forekomstene er skrevet i kalenderen.
  materialisert_til date not null,
  -- Den siste datoen delene kan gi; tom når serien ikke slutter.
  siste date,
  -- Registreringen serien ble laget fra (`kilde`), så den aldri slettes av
  -- serien, og kan knyttes til den igjen ved angre og gjør om.
  kilde uuid,
  -- Revisjonene som er ryddet bort fra revisjonssporet; seriens revisjon er
  -- dette pluss radene som står (`personal.serierevisjon`).
  ryddet bigint not null default 0,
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
  -- `endret`: registreringen som står på datoen, løsrevet fra serien (så
  -- angre og gjør om kan knytte nettopp den til serien igjen).
  oppforing uuid,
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
  -- Hva som ga revisjonen: en seriekommando, en enkelt forekomst endret i
  -- kalenderen (`dato`), en forekomst knyttet til serien igjen, en dato
  -- hoppet over ved utvidelsen, eller et avsluttet medlemskap.
  hendelse text not null,
  dato date,
  deler jsonb not null,
  -- Unntakene etter revisjonen, med art og grunn og raden som ble løsrevet,
  -- så angre og gjør om kan gi et unntak tilbake slik det var.
  unntak jsonb not null default '[]',
  av uuid references public.profiles (id) on delete set null,
  kl timestamptz not null default now(),
  primary key (serie_id, revisjon),
  constraint statusseriehistorikk_hendelse check (hendelse in ('endring', 'unntak', 'gjenopprettet', 'utvidelse', 'avsluttet'))
);

comment on table personal.statusseriehistorikk is
  'Revisjonssporet for statusseriene: hver revisjon serien får, med hendelsen, hele listen av deler og unntakene, hvem og når; antallet er seriens revisjon (docs/personal-aktiviteter.md §9.3).';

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

-- Seriens revisjon: antallet revisjoner den har fått, det vil si radene i
-- revisjonssporet pluss dem som er ryddet bort. Hver ny revisjon er en rad der
-- (`personal.ny_serierevisjon`), så tallet øker med hver lagret endring
-- uansett i hvilken rekkefølge transaksjonene lagres: to enkelte forekomster
-- endret i kalenderen på hver sin dag, uten å låse serieraden
-- (låserekkefølgen i `personal.las_seriedager`), gir to nye revisjoner, og en
-- klient som har sett bare den ene, har en annen revisjon enn serien når
-- begge er lagret. Rekkefølgenummeret på raden (`revisjon` i sporet) er bare
-- rekkefølgen, ikke seriens revisjon.
create function personal.serierevisjon(serie uuid)
returns bigint
language sql
stable
security definer
set search_path = ''
as $$
  select s.ryddet + (select count(*) from personal.statusseriehistorikk h where h.serie_id = s.id)
  from personal.statusserier s where s.id = serierevisjon.serie
$$;

-- Seriene som er endret i transaksjonen, per fagmiljø: dørklokken ringer for
-- dem når transaksjonen avsluttes (`personal.ring_fritak_ved_slutt`), så også
-- en endring uten nye eller endrede celler når de andre.
create table personal.serieringer (
  transaksjon xid8 not null default pg_current_xact_id(),
  fagmiljo_id uuid not null,
  primary key (transaksjon, fagmiljo_id)
);

alter table personal.serieringer enable row level security;

comment on table personal.serieringer is
  'Seriene som venter på dørklokken til transaksjonen avsluttes (docs/personal-database.md). Tom utenfor en transaksjon.';

-- Gir serien en ny revisjon: en rad i revisjonssporet med hendelsen og listen
-- av deler og unntakene, og en ringing når transaksjonen avsluttes. Gir
-- radens rekkefølgenummer.
create function personal.ny_serierevisjon(serie uuid, hendelse text, dato date default null)
returns bigint
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  nr bigint;
begin
  insert into personal.statusseriehistorikk (serie_id, revisjon, hendelse, dato, deler, unntak, av)
  values (ny_serierevisjon.serie, nextval('personal.revisjoner'), ny_serierevisjon.hendelse, ny_serierevisjon.dato,
    personal.seriedeler_json(ny_serierevisjon.serie),
    coalesce((
      select jsonb_agg(jsonb_strip_nulls(jsonb_build_object('dato', u.dato, 'art', u.art, 'grunn', u.grunn, 'oppforing', u.oppforing)) order by u.dato)
      from personal.statusserieunntak u where u.serie_id = ny_serierevisjon.serie
    ), '[]'::jsonb),
    (select auth.uid()))
  returning revisjon into nr;
  insert into personal.serieringer (fagmiljo_id)
  select s.fagmiljo_id from personal.statusserier s where s.id = ny_serierevisjon.serie
  on conflict do nothing;
  return nr;
end;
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
    'revisjon', personal.serierevisjon(s.id),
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

-- Formen for én del (`fra`, `til`, `anker`, `status`, `tid`, `merknad` og
-- `regel`), og med `med_regler` også om statusen kan gjentas etter
-- oppsettet fra delens første dato fra i dag. Gir feilen, eller null.
create function personal.seriedelfeil(fagmiljo uuid, d jsonb, med_regler boolean)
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
  if feil is not null or not med_regler then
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

-- Listen av deler fra klienten, kontrollert: formen for hver del, i stigende
-- rekkefølge uten overlapp, og reglene for det som er nytt. En del som bare
-- fortsetter (eller korter av) en del serien har (`gamle`, med det samme
-- innholdet, regelen og ankeret), er historikk og prøves ikke mot dagens
-- oppsett: en status som senere er tatt ut av bruk, hindrer ikke at serien
-- endres eller stoppes. En del som slutter før i dag, brukes ikke
-- (`personal.sett_sammen_deler`). 22023 med meldingen ellers.
create function personal.les_seriedeler(fagmiljo uuid, deler jsonb, gamle personal.statusseriedeler[])
returns personal.statusseriedeler[]
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  i_dag constant date := personal.i_dag(les_seriedeler.fagmiljo);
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
    feil := personal.seriedelfeil(les_seriedeler.fagmiljo, d, false);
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
    if (x.til is null or x.til >= i_dag) and not exists (
      select 1 from unnest(les_seriedeler.gamle) g
      where (g.anker, g.status_id, g.fra_min, g.til_min, g.merknad, g.regel)
          is not distinct from (x.anker, x.status_id, x.fra_min, x.til_min, x.merknad, x.regel)
        and g.fra <= greatest(x.fra, i_dag) and (g.til is null or g.til >= greatest(x.fra, i_dag))
    ) then
      feil := personal.seriedelfeil(les_seriedeler.fagmiljo, d, true);
      if feil is not null then
        raise exception '%', feil using errcode = '22023';
      end if;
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

-- Grunnen og den løsrevne raden et unntak hadde i den siste revisjonen som
-- hadde det med den samme datoen og arten (revisjonssporet), så angre og gjør
-- om kan gi det tilbake slik det var.
create function personal.tidligere_unntak(serie uuid, dato date, art text)
returns table (grunn text, oppforing uuid)
language sql
stable
security definer
set search_path = ''
as $$
  select x ->> 'grunn', (x ->> 'oppforing')::uuid
  from personal.statusseriehistorikk h
  cross join lateral jsonb_array_elements(h.unntak) x
  where h.serie_id = tidligere_unntak.serie and x ->> 'dato' = tidligere_unntak.dato::text and x ->> 'art' = tidligere_unntak.art
  order by h.revisjon desc
  limit 1
$$;

-- --- 3. Forekomstene stemmes av ----------------------------------------------------

-- Låserekkefølgen for alt som rører en serie: oppsettet (delt), serieraden
-- (`for no key update`, som tillater fremmednøkkelkontrollene fra
-- kalenderen), så datoene i stigende rekkefølge (`personal.las_dag`), og først
-- deretter forekomstene og unntakene. Kalenderkommandoene låser oppsettet og
-- datoene og aldri serieraden: en enkelt forekomst endret i kalenderen gir
-- serien et unntak og en ny revisjon (`personal.ny_serierevisjon`) under
-- låsen på datoen. Dermed venter ingen kommandoer på hverandre i ring.
--
-- Låser datoene serien har eller kan få fra og med `fra` til og med `til`:
-- datoene delene gir, forekomstene og unntakene. Kalleren har låst oppsettet
-- og serieraden, og revisjonen leses først etter dette.
create function personal.las_seriedager_datoer(s personal.statusserier, fra date, til date)
returns table (dato date)
language sql
stable
security definer
set search_path = ''
as $$
  select t.dato from personal.seriedatoer(s.id, las_seriedager_datoer.fra, las_seriedager_datoer.til) t
  union
  select o.dato from personal.oppforinger o where o.serie = s.id and o.dato between las_seriedager_datoer.fra and las_seriedager_datoer.til
  union
  select u.dato from personal.statusserieunntak u where u.serie_id = s.id and u.dato between las_seriedager_datoer.fra and las_seriedager_datoer.til
$$;

create function personal.las_seriedager(s personal.statusserier, fra date, til date)
returns void
language sql
volatile
security definer
set search_path = ''
as $$
  select personal.las_dag(s.fagmiljo_id, x.dato)
  from (select d.dato from personal.las_seriedager_datoer(s, las_seriedager.fra, las_seriedager.til) d order by 1) x
$$;

-- Hvorfor serien ikke kan endre eller fjerne forekomsten `o`, slik en vanlig
-- kalenderkommando ikke kunne det heller, eller null. `samme`: forekomsten får
-- ny tid eller merknad med den samme statusen; ellers fjernes den. Etter oppsettet som gjelder datoen nå, ikke da serien
-- ble laget: en status som nå fordeles (en vakt), endres aldri av en serie;
-- kollegaen følger sine egne sperrer; ny tid eller merknad følger reglene for
-- statusen. Avgjøres aldri av fritaket.
create function personal.serie_kan_ikke_endre(
  m personal.medarbeidere, o personal.oppforinger, samme boolean, fra_min smallint, til_min smallint, merknad text, meg uuid, i_dag date
)
returns text
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  brudd text[];
begin
  if personal.fordeles(personal.regler_for(m.fagmiljo_id, o.dato), o.status_id) then
    return 'Datoen har en vakt, som gjentakelsen ikke endrer.';
  end if;
  if meg is not null then
    return personal.egen_sperre(m, o.dato, o,
      case when not samme then jsonb_build_object('status', null)
      else jsonb_strip_nulls(jsonb_build_object('status', o.status_id, 'merknad', serie_kan_ikke_endre.merknad,
        'tid', case when serie_kan_ikke_endre.fra_min is not null
          then jsonb_build_object('start', serie_kan_ikke_endre.fra_min, 'end', serie_kan_ikke_endre.til_min) end)) end,
      meg, i_dag);
  end if;
  if samme then
    brudd := personal.statusbrudd(m, o.dato, o.status_id, true, serie_kan_ikke_endre.merknad, true);
    if cardinality(brudd) > 0 then
      return array_to_string(brudd, ' ');
    end if;
  end if;
  return null;
end;
$$;

-- Stemmer forekomstene fra og med `fra` til og med `til` av mot delene, som
-- en vanlig endring av hver celle (§6.2 og §8.4 i personal.md), så det synlige
-- resultatet aldri avhenger av et skjult fritak:
--
-- 1. En forekomst som allerede stemmer, står (samme rad, revisjon og fritak).
--    Med den samme statusen og ny tid eller merknad endres raden der den står
--    og beholder sitt fritak. En annen status, eller en dato serien ikke
--    lenger har, fjerner forekomsten; den nye statusen skrives som en ny
--    registrering (et fritak følger aldri en ny status). En forekomst serien
--    ikke kan endre slik en vanlig kalenderkommando heller ikke kunne, slettes
--    eller endres aldri, men løsrives og står (`endret`, med raden og grunnen,
--    når serien fortsatt har datoen): en låst forekomst, kilden (`kilde` på
--    serien), en status som etter dagens oppsett fordeles (en vakt, som
--    publisert står), kollegaens egne sperrer (`personal.egen_sperre`), og ny
--    tid eller merknad som bryter reglene (`personal.statusbrudd`). Alt dette
--    avgjøres av det alle med kalenderen ser, aldri av et skjult fritak.
-- 2. En ny dato skrives når cellen er tom og reglene tillater det. En
--    registrering som står der, blir bare en forekomst med det samme
--    innholdet og når den er seriens egen: kilden, en rad serien selv har
--    løsrevet og nå får tilbake (`egne`, ved angre og gjør om), eller cellen
--    en ny serie lages fra (`kilde` med revisjonen brukeren så; `PT409`
--    ellers). Ellers er datoen en konflikt: ved lagringen 22023 med
--    `konflikter` i detaljen til den er valgt bort i `utelat` (blir
--    `utelatt`), ved utvidelsen `hoppet_over`.
--
-- `meg` er kollegaen som endrer egne statuser (null for planleggerne og
-- utvidelsen). Kalleren har låst datoene (`personal.las_seriedager`). Gir
-- antallet nye unntak.
create function personal.skriv_statusserie(s personal.statusserier, fra date, til date, utelat date[], utvidelse boolean, kilde jsonb, meg uuid, egne uuid[])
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
    if o.laast or o.id = kilderad or grunn is not null then
      update personal.oppforinger x set serie = null where x.id = o.id;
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

  -- 2. De nye datoene.
  for t in select * from personal.serie_maal(s.id, fra, til) x order by x.dato loop
    continue when utvidelse and not personal.aktiv_paa(m, t.dato);
    select * into o from personal.oppforinger x where x.medarbeider_id = m.id and x.dato = t.dato;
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

-- Gir serien listen `nye` fra og med i dag og stemmer forekomstene av til
-- horisonten, med en ny revisjon (`endring`) i revisjonssporet. Kalleren har
-- låst oppsettet og serieraden; datoene låses her, og revisjonen kontrolleres
-- etter det (`forventet`, null for en ny serie), så en enkelt forekomst endret
-- i kalenderen like før alltid er med (`PT409`).
--
-- `unntak` er unntakene fra i dag serien skal ha, som `[{dato, art}]` (null:
-- som de er). Angre og gjør om sender settet slik det var før og etter
-- kommandoen: et unntak som ikke er med med den samme arten, fjernes, så
-- serien får datoen igjen (og raden den selv løsrev, `egne`), og et som er
-- med, men mangler, gis tilbake med arten, og med grunnen og den løsrevne
-- raden fra den siste revisjonen som hadde det (`personal.tidligere_unntak`);
-- grunnen kommer aldri fra klienten. Raden løsrives igjen og står, og et
-- `hoppet_over` står som det var, uten ny vurdering. Datoene i `utelat` er konfliktene
-- brukeren har valgt bort.
create function personal.sett_seriedeler(
  s personal.statusserier, nye personal.statusseriedeler[], forventet bigint, unntak jsonb, utelat date[], kilde jsonb, meg uuid
)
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
  del personal.statusseriedeler;
  egne uuid[] := '{}';
begin
  select coalesce(array_agg(d order by d.fra), '{}') into gamle from personal.statusseriedeler d where d.serie_id = s.id;
  -- Delene endres bare under låsen på serieraden. Datoene låses så i én
  -- omgang i stigende rekkefølge: de nye delenes, forekomstene og unntakene
  -- (alt avstemmingen kan røre), før noe annet endres.
  delete from personal.statusseriedeler d where d.serie_id = s.id;
  foreach del in array personal.sett_sammen_deler(gamle, nye, i_dag) loop
    del.serie_id := s.id;
    insert into personal.statusseriedeler select (del).*;
  end loop;
  perform personal.las_seriedager(s, i_dag, horisont);
  if forventet is not null and personal.serierevisjon(s.id) is distinct from forventet then
    raise exception 'Gjentakelsen er endret av en annen siden den ble hentet. Hent den på nytt.' using errcode = 'PT409';
  end if;

  if unntak is not null then
    with borte as (
      delete from personal.statusserieunntak u
      where u.serie_id = s.id and u.dato >= i_dag
        and not exists (select 1 from jsonb_array_elements(unntak) x where (x ->> 'dato')::date = u.dato and x ->> 'art' = u.art)
      returning u.oppforing
    )
    select coalesce(array_agg(b.oppforing) filter (where b.oppforing is not null), '{}') into egne from borte b;
    insert into personal.statusserieunntak (serie_id, dato, art, grunn, oppforing)
    select s.id, t.dato, x ->> 'art', f.grunn,
      (select o.id from personal.oppforinger o
       where o.id = f.oppforing and o.medarbeider_id = s.medarbeider_id and o.dato = t.dato and (o.serie is null or o.serie = s.id))
    from personal.seriedatoer(s.id, i_dag, horisont) t
    join jsonb_array_elements(unntak) x on (x ->> 'dato')::date = t.dato
    left join lateral personal.tidligere_unntak(s.id, t.dato, x ->> 'art') f on true
    on conflict (serie_id, dato) do nothing;
    -- En rad serien gir tilbake et unntak for, er ikke dens egen lenger: den
    -- står for seg selv med det den har nå (også etter en ny lås eller et
    -- fritak, som ikke gir serien ny revisjon), og avstemmingen rører den ikke.
    egne := array(select e from unnest(egne) e
      where not exists (select 1 from personal.statusserieunntak u where u.serie_id = s.id and u.oppforing = e));
    update personal.oppforinger o set serie = null
    from personal.statusserieunntak u
    where u.serie_id = s.id and u.dato >= i_dag and u.oppforing = o.id and o.serie = s.id;
  end if;
  -- Ved en vanlig endring vurderes det som ble hoppet over, på nytt (og vises
  -- som konflikt); det brukeren valgte bort, står. Angre og gjør om gir
  -- unntakene slik de var, også det som var hoppet over.
  delete from personal.statusserieunntak u
  where u.serie_id = s.id and u.dato >= i_dag and u.art = 'hoppet_over'
    and not exists (select 1 from jsonb_array_elements(coalesce(unntak, '[]')) x where (x ->> 'dato')::date = u.dato and x ->> 'art' = 'hoppet_over');
  update personal.statusserier x
  set siste = personal.seriens_siste(s.id), materialisert_til = horisont, endret_av = (select auth.uid()), endret_kl = now()
  where x.id = s.id
  returning * into s;
  perform personal.skriv_statusserie(s, i_dag, horisont, utelat, false, kilde, meg, egne);
  perform personal.ny_serierevisjon(s.id, 'endring');
  select * into s from personal.statusserier x where x.id = s.id;
  return s;
end;
$$;

-- --- 4. Bare denne: en enkelt forekomst i kalenderen -------------------------------

-- En forekomst som slettes eller endres i kalenderen, utenfor en
-- seriekommando, blir et unntak med en ny revisjon for serien: den slettede
-- kommer ikke tilbake, og den endrede står som en vanlig registrering
-- (`endret`, med raden). Låsen og fritaket alene endrer ikke forekomsten.
-- En ny registrering knyttes aldri til en serie av seg selv, heller ikke med
-- seriens innhold: bare et uttrykkelig valg gjør det (angre av «Bare denne»,
-- `public.personal_gjenopprett_serieforekomst`, og angre og gjør om av en
-- seriekommando). Under låsen på datoen, uten å låse serieraden.
create function personal.serieunntak_i_kalenderen()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if current_setting('personal.serieoperasjon', true) = 'ja' then
    return coalesce(new, old);
  end if;
  if tg_op = 'DELETE' then
    if old.serie is not null then
      insert into personal.statusserieunntak (serie_id, dato, art) values (old.serie, old.dato, 'slettet')
      on conflict (serie_id, dato) do update set art = 'slettet', grunn = null, oppforing = null, kl = now();
      perform personal.ny_serierevisjon(old.serie, 'unntak', old.dato);
    end if;
    return old;
  end if;
  if tg_op = 'UPDATE' and old.serie is not null and new.serie is not distinct from old.serie
     and (new.status_id, new.fra_min, new.til_min, new.merknad, new.dato, new.medarbeider_id)
       is distinct from (old.status_id, old.fra_min, old.til_min, old.merknad, old.dato, old.medarbeider_id) then
    new.serie := null;
    insert into personal.statusserieunntak (serie_id, dato, art, oppforing) values (old.serie, old.dato, 'endret', new.id)
    on conflict (serie_id, dato) do update set art = 'endret', grunn = null, oppforing = excluded.oppforing, kl = now();
    perform personal.ny_serierevisjon(old.serie, 'unntak', old.dato);
  end if;
  if tg_op = 'INSERT' then
    new.serie := null;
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

-- Dørklokkens fjerde slag: seriene i fagmiljøet (`maned` tom), for dem som
-- har gjentakelsene der. Den ringer for hver ny revisjon, også når ingen
-- celle er endret (en ny serie forbi horisonten, en regel lenger frem, en dato
-- som er hoppet over), så listen over gjentakelser og forslagets avtrykk
-- holdes ferske. Ingen innhold, og ingenting om fritak.
alter table public.personal_klokker drop constraint personal_klokker_slag;
alter table public.personal_klokker add constraint personal_klokker_slag check (
  slag in ('kalender', 'fritak', 'kladd', 'serier') and (maned is not null or slag <> 'fritak') and (maned is null or slag not in ('kladd', 'serier'))
);

drop policy "Den som har kalenderen, ser dørklokken" on public.personal_klokker;
create policy "Den som har kalenderen, ser dørklokken" on public.personal_klokker
for select
to authenticated
using (
  fagmiljo_id = any ((select public.mine_fagmiljoer_med_funksjon('personal'))::uuid[])
  and (
    slag = 'kalender'
    or (slag = 'fritak' and fagmiljo_id = any ((select public.mine_personalfagmiljoer('manageExemption'))::uuid[]))
    or (slag = 'kladd' and fagmiljo_id = any ((select public.mine_personalfagmiljoer('editCalendar'))::uuid[]))
    or (slag = 'serier' and fagmiljo_id = any ((select public.mine_fagmiljoer_med_funksjon('personal-gjentakelser'))::uuid[]))
  )
);

-- Som før (20261128190000_personal_egne_statuser.sql), og med seriene: ved
-- slutten av transaksjonen ringes først fritaksradene og så serieradene, hver
-- gruppe sortert, uansett hvilken utløser som kommer først. Rekkefølgen er
-- dermed den samme for alle transaksjoner (de vanlige radene underveis, så
-- fritaket, så seriene), og ingen venter på hverandre i ring.
create or replace function personal.ring_fritak_ved_slutt()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  f uuid[];
  m date[];
begin
  with tatt as (
    delete from personal.fritaksringer r where r.transaksjon = pg_current_xact_id() returning r.fagmiljo_id, r.maned
  )
  select array_agg(t.fagmiljo_id), array_agg(t.maned) into f, m from tatt t;
  if f is not null then
    perform personal.ring_klokker(f, m, 'fritak');
  end if;
  with tatt as (
    delete from personal.serieringer r where r.transaksjon = pg_current_xact_id() returning r.fagmiljo_id
  )
  select array_agg(t.fagmiljo_id) into f from tatt t;
  if f is not null then
    perform personal.ring_klokker(f, '{}', 'serier');
  end if;
  return null;
end;
$$;

create constraint trigger serieringer_ved_slutt
after insert on personal.serieringer
deferrable initially deferred
for each row execute function personal.ring_fritak_ved_slutt();

-- --- 5. Kommandoene ---------------------------------------------------------------

-- Unntakene angre og gjør om sender, `[{dato, art}]`, kontrollert; null når
-- de ikke er med. Bare datoen og arten brukes.
create function personal.les_serieunntak(unntak jsonb)
returns jsonb
language plpgsql
immutable
set search_path = ''
as $$
declare
  e jsonb;
begin
  if unntak is null or jsonb_typeof(unntak) = 'null' then
    return null;
  end if;
  if jsonb_typeof(unntak) <> 'array' then
    raise exception 'Gjentakelsen har feil form.' using errcode = '22023';
  end if;
  for e in select * from jsonb_array_elements(unntak) loop
    if jsonb_typeof(e) <> 'object' or personal.som_dato(e ->> 'dato') is null
       or coalesce(e ->> 'art', '') not in ('utelatt', 'slettet', 'endret', 'hoppet_over') then
      raise exception 'Gjentakelsen har feil form.' using errcode = '22023';
    end if;
  end loop;
  return (select coalesce(jsonb_agg(jsonb_build_object('dato', x ->> 'dato', 'art', x ->> 'art')), '[]') from jsonb_array_elements(unntak) x);
end;
$$;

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
-- eller senere, bare for en medarbeider som er med i planleggingen fremover.
-- `kilde` er cellen brukeren startet fra ({dato, revisjon}), og `utelat`
-- datoene brukeren har valgt bort etter konflikten.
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
  nye := personal.les_seriedeler(personal_lagre_statusserie.fagmiljo, deler, '{}');
  if cardinality(nye) = 0 then
    raise exception 'Gjentakelsen har feil form.' using errcode = '22023';
  end if;
  if nye[1].fra < personal.i_dag(m.fagmiljo_id) then
    raise exception 'En gjentakelse kan bare begynne i dag eller senere.' using errcode = '22023';
  end if;
  -- Også når den første datoen er forbi horisonten og ingen dato prøves ennå.
  if not personal.aktiv_fremover(m, personal.i_dag(m.fagmiljo_id)) then
    raise exception 'Medarbeideren er ikke med i planleggingen fremover.' using errcode = '22023';
  end if;
  insert into personal.statusserier (fagmiljo_id, medarbeider_id, materialisert_til, laget_av, endret_av)
  values (m.fagmiljo_id, m.id, personal.seriehorisont(m.fagmiljo_id), bruker, bruker)
  returning * into s;
  s := personal.sett_seriedeler(s, nye, null, null, bort, k, meg);
  return jsonb_build_object('serie', personal.statusserie_json(s));
end;
$$;

comment on function public.personal_lagre_statusserie(uuid, uuid, jsonb, jsonb, jsonb) is
  'Ny gjentakende medarbeiderstatus fra i dag eller senere, uten å skrive over noe; konflikter må velges bort (docs/personal-aktiviteter.md §9.4).';

-- Gir serien listen `deler` fra og med i dag: «Denne og alle fremtidige»,
-- «Hele serien», «Stopp» (en kortere eller tom liste), angre og gjør om.
-- Delene før i dag står uansett hva listen sier. `unntak` er datoene fra i
-- dag serien ikke skal ha (bare angre og gjør om; null ellers), se
-- `personal.sett_seriedeler`. En medarbeider som ikke lenger er med i
-- planleggingen, får ingen nye datoer; serien kan bare stoppes.
create function public.personal_endre_statusserie(fagmiljo uuid, serie uuid, forventet_revisjon bigint, deler jsonb, kilde jsonb, utelat jsonb, unntak jsonb)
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
  onsket constant jsonb := personal.les_serieunntak(unntak);
  k constant jsonb := personal.les_kilde(kilde);
  gamle personal.statusseriedeler[];
  nye personal.statusseriedeler[];
  s personal.statusserier;
  m personal.medarbeidere;
begin
  if forventet_revisjon is null then
    raise exception 'Gjentakelsen har feil form.' using errcode = '22023';
  end if;
  perform personal.las_oppsett(personal_endre_statusserie.fagmiljo);
  select * into s from personal.statusserier x
  where x.id = personal_endre_statusserie.serie and x.fagmiljo_id = personal_endre_statusserie.fagmiljo
  for no key update;
  if not found then
    raise exception 'Ukjent gjentakelse.' using errcode = '22023';
  end if;
  if not personal.kan(r, 'editCalendar') and s.medarbeider_id is distinct from meg then
    raise exception 'Du kan bare endre dine egne statuser.' using errcode = '42501';
  end if;
  -- En utdatert revisjon avvises før delene prøves (de kan bygge på et annet
  -- oppsett); `sett_seriedeler` kontrollerer den igjen når dagene er låst.
  if personal.serierevisjon(s.id) is distinct from forventet_revisjon then
    raise exception 'Gjentakelsen er endret av en annen siden den ble hentet. Hent den på nytt.' using errcode = 'PT409';
  end if;
  select coalesce(array_agg(d order by d.fra), '{}') into gamle from personal.statusseriedeler d where d.serie_id = s.id;
  nye := personal.les_seriedeler(personal_endre_statusserie.fagmiljo, deler, gamle);
  select * into m from personal.medarbeidere x where x.id = s.medarbeider_id;
  if not personal.aktiv_fremover(m, personal.i_dag(m.fagmiljo_id))
     and exists (select 1 from unnest(nye) x where x.til is null or x.til >= personal.i_dag(m.fagmiljo_id)) then
    raise exception 'Medarbeideren er ikke med i planleggingen fremover.' using errcode = '22023';
  end if;
  s := personal.sett_seriedeler(s, nye, forventet_revisjon, onsket, bort, k, meg);
  return jsonb_build_object('serie', personal.statusserie_json(s));
end;
$$;

comment on function public.personal_endre_statusserie(uuid, uuid, bigint, jsonb, jsonb, jsonb, jsonb) is
  'Gir en gjentakende medarbeiderstatus en ny liste av deler fra og med i dag; tidligere datoer står (docs/personal-aktiviteter.md §9.3–9.4).';

-- Angre av «Bare denne»: knytter registreringen på datoen til serien igjen,
-- etter at kalenderen har gitt cellen seriens innhold tilbake. Et uttrykkelig
-- valg, med revisjonen cellen fikk (`PT409` ellers), og bare når datoen er et
-- unntak fordi forekomsten ble slettet eller endret i kalenderen, og
-- innholdet er det serien har (22023 ellers). Serien får en ny revisjon
-- (`gjenopprettet`). Gir cellen og serien.
create function public.personal_gjenopprett_serieforekomst(fagmiljo uuid, serie uuid, dato date, revisjon bigint)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  r constant text := personal.krev_skrivetilgang(personal_gjenopprett_serieforekomst.fagmiljo, 'editOwnStatus');
  bruker constant uuid := intern.krev_funksjon('personal-gjentakelser', personal_gjenopprett_serieforekomst.fagmiljo);
  meg constant uuid := case when not personal.kan(r, 'editCalendar') then personal.meg(personal_gjenopprett_serieforekomst.fagmiljo, bruker) end;
  s personal.statusserier;
  o personal.oppforinger;
begin
  if personal_gjenopprett_serieforekomst.dato is null or personal_gjenopprett_serieforekomst.revisjon is null then
    raise exception 'Gjentakelsen har feil form.' using errcode = '22023';
  end if;
  perform personal.las_oppsett(personal_gjenopprett_serieforekomst.fagmiljo);
  select * into s from personal.statusserier x
  where x.id = personal_gjenopprett_serieforekomst.serie and x.fagmiljo_id = personal_gjenopprett_serieforekomst.fagmiljo
  for no key update;
  if not found then
    raise exception 'Ukjent gjentakelse.' using errcode = '22023';
  end if;
  if not personal.kan(r, 'editCalendar') and s.medarbeider_id is distinct from meg then
    raise exception 'Du kan bare endre dine egne statuser.' using errcode = '42501';
  end if;
  perform personal.las_dag(s.fagmiljo_id, personal_gjenopprett_serieforekomst.dato);
  select * into o from personal.oppforinger x where x.medarbeider_id = s.medarbeider_id and x.dato = personal_gjenopprett_serieforekomst.dato;
  if o.id is null or o.revisjon is distinct from personal_gjenopprett_serieforekomst.revisjon then
    raise exception 'Kalenderen er endret av en annen siden den ble hentet. Hent den på nytt.' using errcode = 'PT409';
  end if;
  if o.serie is not null or personal_gjenopprett_serieforekomst.dato < personal.i_dag(s.fagmiljo_id)
     or not exists (select 1 from personal.statusserieunntak u
                    where u.serie_id = s.id and u.dato = personal_gjenopprett_serieforekomst.dato and u.art in ('slettet', 'endret'))
     or not exists (select 1 from personal.seriedatoer(s.id, personal_gjenopprett_serieforekomst.dato, personal_gjenopprett_serieforekomst.dato) t
                    where (t.status_id, t.fra_min, t.til_min, t.merknad) is not distinct from (o.status_id, o.fra_min, o.til_min, o.merknad)) then
    raise exception 'Datoen kan ikke knyttes til gjentakelsen igjen.' using errcode = '22023';
  end if;
  perform set_config('personal.serieoperasjon', 'ja', true);
  update personal.oppforinger x set serie = s.id where x.id = o.id returning * into o;
  perform set_config('personal.serieoperasjon', '', true);
  delete from personal.statusserieunntak u where u.serie_id = s.id and u.dato = personal_gjenopprett_serieforekomst.dato;
  perform personal.ny_serierevisjon(s.id, 'gjenopprettet', personal_gjenopprett_serieforekomst.dato);
  return jsonb_build_object(
    'oppforinger', jsonb_build_array(jsonb_build_object(
      'medarbeider', o.medarbeider_id, 'dato', o.dato,
      'oppforing', personal.oppforing_json(o, personal.kan(r, 'manageExemption')))),
    'serie', personal.statusserie_json(s));
end;
$$;

comment on function public.personal_gjenopprett_serieforekomst(uuid, uuid, date, bigint) is
  'Angre av «Bare denne»: knytter en registrering med seriens innhold til serien igjen, uttrykkelig og med revisjonen (docs/personal-aktiviteter.md §9.4).';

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
--
-- Ett fagmiljø om gangen, med den samme låserekkefølgen som kommandoene:
-- oppsettet, så alle seriene som skal utvides (etter id), så alle datoene i
-- stigende rekkefølge, og først deretter forekomstene. Ingen dato låses før
-- alle seriene er låst, så en kommando som har låst én serie og venter på en
-- dato, aldri venter på utvidelsen i ring. Uten fagmiljø (pg_cron) går hvert
-- fagmiljø i sin egen deltransaksjon med en kort ventetid på låsene: et
-- fagmiljø som er opptatt, hoppes over til neste gang (eller til fordelingen
-- utvider det selv). Låsene fra et fagmiljø som er utvidet, holdes til jobben
-- er ferdig (en deltransaksjon frigir dem ikke), men jobben venter aldri mer
-- enn den korte ventetiden på noen lås, så ingen venter på den i ring, og
-- ingen venter lenger enn jobben varer.
create function personal.utvid_statusserier(fagmiljo uuid default null)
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
  if utvid_statusserier.fagmiljo is not null then
    return personal.utvid_fagmiljoets_serier(utvid_statusserier.fagmiljo);
  end if;
  for f in
    select distinct x.fagmiljo_id from personal.statusserier x
    where x.materialisert_til < personal.seriehorisont(x.fagmiljo_id)
    order by 1
  loop
    begin
      perform set_config('lock_timeout', '500ms', true);
      antall := antall + personal.utvid_fagmiljoets_serier(f);
    exception when lock_not_available or deadlock_detected then
      null;
    end;
    perform set_config('lock_timeout', ventetid, true);
  end loop;
  return antall;
end;
$$;

create function personal.utvid_fagmiljoets_serier(fagmiljo uuid)
returns integer
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  s personal.statusserier;
  serier personal.statusserier[];
  i_dag date;
  horisont date;
  antall integer := 0;
begin
  if not personal.serier_i_drift(utvid_fagmiljoets_serier.fagmiljo) then
    return 0;
  end if;
  perform personal.las_oppsett(utvid_fagmiljoets_serier.fagmiljo);
  i_dag := personal.i_dag(utvid_fagmiljoets_serier.fagmiljo);
  horisont := personal.seriehorisont(utvid_fagmiljoets_serier.fagmiljo);
  -- 1. Seriene, etter id.
  select coalesce(array_agg(x order by x.id), '{}') into serier from (
    select * from personal.statusserier x
    where x.fagmiljo_id = utvid_fagmiljoets_serier.fagmiljo
      and x.materialisert_til < horisont
      and (x.siste is null or x.siste > greatest(x.materialisert_til, i_dag - 1))
    order by x.id
    for no key update
  ) x;
  -- 2. Alle datoene, i stigende rekkefølge.
  perform personal.las_dag(utvid_fagmiljoets_serier.fagmiljo, d.dato)
  from (
    select distinct t.dato
    from unnest(serier) x
    cross join lateral personal.las_seriedager_datoer(x, greatest(x.materialisert_til + 1, i_dag), horisont) t
    order by 1
  ) d;
  -- 3. Forekomstene.
  foreach s in array serier loop
    if personal.skriv_statusserie(s, greatest(s.materialisert_til + 1, i_dag), horisont, '{}', true, null, null, '{}') > 0 then
      perform personal.ny_serierevisjon(s.id, 'utvidelse');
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

-- Til og med hvilken dato de gjentakende statusene står i kalenderen: den
-- laveste horisonten blant seriene som pågår, null uten noen (eller når
-- seriene ikke er i drift). Uten å flytte horisonten.
create function personal.seriedekning(fagmiljo uuid)
returns date
language sql
stable
security definer
set search_path = ''
as $$
  select case when personal.serier_i_drift(seriedekning.fagmiljo) then (
    select min(s.materialisert_til) from personal.statusserier s
    where s.fagmiljo_id = seriedekning.fagmiljo and (s.siste is null or s.siste > s.materialisert_til)
  ) end
$$;

-- Det samme (`{dekning}`) etter at horisonten er flyttet frem nå, uten å
-- vente på pg_cron, til fordelingen før den leser grunnlaget. Grunnlaget har
-- dekningen selv (`personal.forslagsgrunnlag`, i avtrykket), og det er den
-- forslaget kontrolleres mot. Krever ikke gjentakelsesfunksjonen: fordelingen
-- virker som før der den er av.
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
  if personal.serier_i_drift(personal_seriedekning.fagmiljo) then
    perform personal.utvid_statusserier(personal_seriedekning.fagmiljo);
  end if;
  return jsonb_build_object('dekning', personal.seriedekning(personal_seriedekning.fagmiljo));
end;
$$;

comment on function public.personal_seriedekning(uuid) is
  'Til og med hvilken dato de gjentakende statusene står i kalenderen, etter at horisonten er flyttet frem; null uten serier i drift (docs/personal-aktiviteter.md §9.4).';

revoke all on function public.personal_lagre_statusserie(uuid, uuid, jsonb, jsonb, jsonb) from public, anon;
revoke all on function public.personal_endre_statusserie(uuid, uuid, bigint, jsonb, jsonb, jsonb, jsonb) from public, anon;
revoke all on function public.personal_statusserier(uuid) from public, anon;
revoke all on function public.personal_gjenopprett_serieforekomst(uuid, uuid, date, bigint) from public, anon;
revoke all on function public.personal_seriedekning(uuid) from public, anon;
grant execute on function public.personal_lagre_statusserie(uuid, uuid, jsonb, jsonb, jsonb) to authenticated;
grant execute on function public.personal_endre_statusserie(uuid, uuid, bigint, jsonb, jsonb, jsonb, jsonb) to authenticated;
grant execute on function public.personal_statusserier(uuid) to authenticated;
grant execute on function public.personal_gjenopprett_serieforekomst(uuid, uuid, date, bigint) to authenticated;
grant execute on function public.personal_seriedekning(uuid) to authenticated;

-- Det et forslag bygger på av seriene, i grunnlaget og dermed i avtrykket:
-- hvor langt de gjentakende statusene står (`personal.seriedekning`), avkortet
-- til slutten av tidsrommet, så den bare endres når dekningen havner innenfor.
-- Innenfor dekningen står alt seriene gir, som vanlige registreringer i
-- grunnlaget. Uten serier i drift er grunnlaget og avtrykket som før.
create function personal.seriegrunnlag(fagmiljo uuid, til date)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select case when personal.serier_i_drift(seriegrunnlag.fagmiljo)
    then jsonb_build_object('seriedekning', least(personal.seriedekning(seriegrunnlag.fagmiljo), seriegrunnlag.til))
    else '{}'::jsonb end
$$;

-- Grunnlaget for forslaget og belastningen, som i
-- 20261203130000_personal_profilbilder.sql, med seriedekningen
-- (`personal.seriegrunnlag`): et forslag som er laget før en serie endret
-- dekningen, er foreldet, og lagringen (`personal_lagre_forslag`) og
-- publiseringen avviser det.
create or replace function personal.forslagsgrunnlag(fagmiljo uuid, fra date, til date)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if fra is null or til is null or til < fra or til - fra > 1500 then
    raise exception 'Tidsrommet for grunnlaget må ha en start og en slutt, høyst 1500 dager fra hverandre.' using errcode = '22023';
  end if;
  return jsonb_build_object(
    'grunnlag', (
      select x.g || jsonb_build_object('medarbeidere', coalesce((
        -- Profilbildet er bare visning: et nytt bilde gjør ikke forslaget foreldet.
        select jsonb_agg(m - 'bilde' order by n) from jsonb_array_elements(x.g -> 'medarbeidere') with ordinality e(m, n)
      ), '[]'::jsonb))
      from (select public.personal_grunnlag(forslagsgrunnlag.fagmiljo)
        - array['rolle', 'meg', 'simulering', 'vaktplanansvarlige', 'testmiljo'] as g) x
    ),
    'fra', forslagsgrunnlag.fra,
    'til', forslagsgrunnlag.til,
    'stillinger', coalesce((
      select jsonb_agg(jsonb_build_object('medarbeider', x.medarbeider, 'fra', x.fra, 'til', x.til, 'stilling', x.stilling_id)
        -- En stilling som er fjernet fra lista, står med navnet, så tidligere vekter står (#602).
        || case when x.fjernet then jsonb_build_object('fjernet', x.stilling) else '{}'::jsonb end
        order by x.medarbeider, x.fra)
      from (
        select m.id as medarbeider, s.fra, s.til, s.stilling_id, s.stilling, s.fjernet
        from personal.medarbeidere m
        join intern.stillingsperioder(
          array(select x.bruker_id from personal.medarbeidere x
                where x.fagmiljo_id = forslagsgrunnlag.fagmiljo and x.syntetisk_navn is null and x.bruker_id is not null),
          forslagsgrunnlag.fra, forslagsgrunnlag.til
        ) s on s.bruker_id = m.bruker_id
        where m.fagmiljo_id = forslagsgrunnlag.fagmiljo and m.syntetisk_navn is null
        union all
        -- Tidligere medarbeidere: stillingen kalenderen tok vare på (B9).
        select t.medarbeider_id, greatest(t.fra, forslagsgrunnlag.fra), least(t.til, forslagsgrunnlag.til), t.stilling_id,
          coalesce(st.navn, fj.navn), st.id is null and fj.id is not null
        from personal.tidligere_stillinger t
        join personal.medarbeidere m on m.id = t.medarbeider_id
        left join public.stillinger st on st.id = t.stilling_id
        left join intern.fjernede_stillinger fj on fj.id = t.stilling_id
        where m.fagmiljo_id = forslagsgrunnlag.fagmiljo and m.bruker_id is null and m.syntetisk_navn is null
          and t.fra <= forslagsgrunnlag.til and t.til >= forslagsgrunnlag.fra
      ) x
    ), '[]'::jsonb),
    'oppforinger', coalesce((
      select jsonb_agg(personal.oppforing_json(o, true) order by o.dato, o.medarbeider_id)
      from personal.oppforinger o
      where o.fagmiljo_id = forslagsgrunnlag.fagmiljo and o.dato between forslagsgrunnlag.fra and forslagsgrunnlag.til
    ), '[]'::jsonb)
  ) || personal.seriegrunnlag(forslagsgrunnlag.fagmiljo, forslagsgrunnlag.til);
end;
$$;

-- --- 7. Medlemskapet og oppbevaringen ----------------------------------------------

-- Avslutter medarbeiderens serier etter `dag`: delene slutter da, unntakene
-- etter fjernes, og serien får en ny revisjon (`avsluttet`). En avsluttet
-- serie gjenopptas aldri av seg selv. Seriene låses før datoene
-- (`personal.las_seriedager`); datoene medarbeideren har registreringer på
-- etter dagen, låses her, i stigende rekkefølge, før de fjernes.
create function personal.avslutt_statusserier(medarbeider uuid, dag date)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  s personal.statusserier;
  f uuid;
begin
  perform 1 from personal.statusserier x where x.medarbeider_id = avslutt_statusserier.medarbeider order by x.id for no key update;
  select x.fagmiljo_id into f from personal.medarbeidere x where x.id = avslutt_statusserier.medarbeider;
  perform personal.las_dag(f, d.dato)
  from (
    select o.dato from personal.oppforinger o where o.medarbeider_id = avslutt_statusserier.medarbeider and o.dato > dag
    union
    select u.dato from personal.statusserieunntak u join personal.statusserier x on x.id = u.serie_id
    where x.medarbeider_id = avslutt_statusserier.medarbeider and u.dato > dag
    order by 1
  ) d;
  for s in select * from personal.statusserier x where x.medarbeider_id = avslutt_statusserier.medarbeider order by x.id loop
    continue when s.siste is not null and s.siste <= dag;
    delete from personal.statusseriedeler d where d.serie_id = s.id and d.fra > dag;
    update personal.statusseriedeler d set til = dag where d.serie_id = s.id and (d.til is null or d.til > dag);
    delete from personal.statusserieunntak u where u.serie_id = s.id and u.dato > dag;
    update personal.statusserier x
    set siste = coalesce(personal.seriens_siste(s.id), dag), materialisert_til = least(x.materialisert_til, dag),
      endret_av = (select auth.uid()), endret_kl = now()
    where x.id = s.id;
    perform personal.ny_serierevisjon(s.id, 'avsluttet');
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
-- revisjoner som sluttet før `grense`, også fra listene i revisjonene som
-- står, og serier uten noe igjen. Seriens revisjon er et tall uten innhold
-- (`ryddet` pluss radene som står), så en serie som fortsetter, har den samme
-- revisjonen og kan endres som før. Kjøres av den samme oppryddingen som
-- sletter de gamle registreringene, når den er vedtatt. Seriene låses først
-- (etter id), som i kommandoene. Gir antallet serier som ble fjernet.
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
  perform 1 from personal.statusserier s order by s.id for no key update;
  delete from personal.statusseriedeler d where d.til is not null and d.til < grense;
  delete from personal.statusserieunntak u where u.dato < grense;
  with borte as (
    delete from personal.statusseriehistorikk h where h.kl < grense returning h.serie_id
  )
  update personal.statusserier s set ryddet = s.ryddet + b.n
  from (select b.serie_id, count(*) as n from borte b group by b.serie_id) b
  where s.id = b.serie_id;
  update personal.statusseriehistorikk h
  set deler = coalesce((select jsonb_agg(d) from jsonb_array_elements(h.deler) d
                        where d ->> 'til' is null or (d ->> 'til')::date >= grense), '[]'),
      unntak = coalesce((select jsonb_agg(u) from jsonb_array_elements(h.unntak) u
                         where (u ->> 'dato')::date >= grense), '[]')
  where exists (select 1 from jsonb_array_elements(h.deler) d where (d ->> 'til')::date < grense)
     or exists (select 1 from jsonb_array_elements(h.unntak) u where (u ->> 'dato')::date < grense);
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
