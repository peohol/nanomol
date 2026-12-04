-- Personal: gjentakende medarbeiderstatuser (#701, A2,
-- docs/personal-aktiviteter.md §2.3 og §9.3–9.4, docs/personal-database.md,
-- «Gjentakende statuser»).
--
-- Begrenset materialisering: forekomstene er vanlige registreringer i
-- `personal.oppforinger` med `serie`, fra i dag til og med i dag + 366 dager i
-- fagmiljøets tidssone. Kalenderen, invariantene, kladden, fordelingen,
-- vaktbelastningen, påminnelsene, endringsloggen og dørklokken virker dermed
-- uendret. Serien har regelen (`personal.gjentakelse_datoer`), og unntakene
-- sier hvilke datoer som er tatt ut eller endret:
--
-- - `utelatt`: valgt bort ved lagringen fordi datoen var opptatt eller brøt
--   reglene (konflikten vises før lagring, og ingenting skrives over);
-- - `slettet` og `endret`: en enkelt forekomst er slettet eller endret i
--   kalenderen («Bare denne»), og raden er løsrevet fra serien;
-- - `hoppet_over`: datoen var opptatt eller ugyldig da den kom innenfor
--   horisonten (`personal.utvid_statusserier`, hver time med pg_cron).
--
-- Ingen serieendring rører en dato før i dag. Bare statuser uten
-- bemanningsbehov kan gjentas (`personal.kan_gjentas`), aldri lås eller
-- administrativt fritak. Kollegaen lager og endrer bare egne serier
-- (`personal.meg`), planleggerne alle. Alt krever funksjonen
-- `personal-gjentakelser` i tillegg til `personal`.
--
-- Tilbakeføring: en ny migrasjon som fjerner pg_cron-jobben, funksjonene
-- `public.personal_*statusserie*`, utløseren, kolonnen `serie` (radene står
-- som enkeltregistreringer) og de to tabellene.

-- --- 1. Tabellene ------------------------------------------------------------------

create table personal.statusserier (
  id uuid primary key default gen_random_uuid(),
  rot uuid not null,
  fagmiljo_id uuid not null,
  medarbeider_id uuid not null,
  status_id text not null,
  fra_min smallint,
  til_min smallint,
  merknad text,
  startdato date not null,
  regel jsonb not null,
  -- Siste dato etter «Denne og alle fremtidige» eller en sletting fra en dato.
  til date,
  -- Hvor langt forekomstene er skrevet i kalenderen.
  materialisert_til date not null,
  revisjon bigint not null default nextval('personal.revisjoner'),
  laget_av uuid references public.profiles (id) on delete set null,
  laget_kl timestamptz not null default now(),
  endret_av uuid references public.profiles (id) on delete set null,
  endret_kl timestamptz not null default now(),
  constraint statusserier_medarbeider foreign key (medarbeider_id, fagmiljo_id) references personal.medarbeidere (id, fagmiljo_id),
  constraint statusserier_status_form check (status_id ~ '^[a-z0-9]+(-[a-z0-9]+)*$' and char_length(status_id) <= 40),
  constraint statusserier_regel check (personal.gjentakelsesfeil(startdato, regel) is null),
  constraint statusserier_tid check (
    (fra_min is null) = (til_min is null) and (fra_min is null or (fra_min >= 0 and til_min <= 1440 and fra_min < til_min))
  ),
  constraint statusserier_merknad check (merknad is null or (merknad = personal.merknad(merknad) and personal.merknadsfeil(merknad) is null))
);

create index statusserier_fagmiljo_idx on personal.statusserier (fagmiljo_id, medarbeider_id);
create index statusserier_rot_idx on personal.statusserier (rot);

comment on table personal.statusserier is
  'Gjentakende medarbeiderstatuser: regelen og hvor langt forekomstene er skrevet i personal.oppforinger (docs/personal-aktiviteter.md §9.4).';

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

alter table personal.oppforinger add column serie uuid references personal.statusserier (id) on delete set null;
create index oppforinger_serie_idx on personal.oppforinger (serie) where serie is not null;

-- --- 2. Bare denne: en enkelt forekomst løsrives ----------------------------------

-- En forekomst som endres eller slettes i kalenderen, utenfor en
-- seriekommando, blir et unntak: den slettede kommer ikke tilbake, og den
-- endrede står som en vanlig registrering. Låsen og fritaket alene endrer
-- ikke forekomsten.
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
      on conflict (serie_id, dato) do update set art = 'slettet', grunn = null, kl = now();
    end if;
    return old;
  end if;
  if old.serie is not null and new.serie is not distinct from old.serie
     and (new.status_id, new.fra_min, new.til_min, new.merknad, new.dato, new.medarbeider_id)
       is distinct from (old.status_id, old.fra_min, old.til_min, old.merknad, old.dato, old.medarbeider_id) then
    new.serie := null;
    insert into personal.statusserieunntak (serie_id, dato, art) values (old.serie, old.dato, 'endret')
    on conflict (serie_id, dato) do update set art = 'endret', grunn = null, kl = now();
  end if;
  return new;
end;
$$;

create trigger oppforinger_serieunntak
before update or delete on personal.oppforinger
for each row execute function personal.serieunntak_i_kalenderen();

-- --- 3. Hjelperne -------------------------------------------------------------------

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

-- Horisonten for forekomstene: i dag + 366 dager i fagmiljøets tidssone.
create function personal.seriehorisont(fagmiljo uuid)
returns date
language sql
stable
security definer
set search_path = ''
as $$
  select personal.i_dag(seriehorisont.fagmiljo) + 366
$$;

create function personal.statusserie_json(s personal.statusserier)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_strip_nulls(jsonb_build_object(
    'id', s.id,
    'rot', s.rot,
    'medarbeider', s.medarbeider_id,
    'status', s.status_id,
    'tid', case when s.fra_min is not null then jsonb_build_object('start', s.fra_min, 'end', s.til_min) end,
    'merknad', s.merknad,
    'start', s.startdato,
    'til', s.til,
    'regel', s.regel,
    'revisjon', s.revisjon
  )) || jsonb_build_object('unntak', coalesce((
    select jsonb_agg(jsonb_strip_nulls(jsonb_build_object('dato', u.dato, 'art', u.art, 'grunn', u.grunn)) order by u.dato)
    from personal.statusserieunntak u
    where u.serie_id = s.id and u.dato >= personal.i_dag(s.fagmiljo_id)
  ), '[]'::jsonb))
$$;

-- Hvorfor serien ikke kan få datoen, eller null når den kan det. En opptatt
-- celle er aldri en forekomst: ingenting skrives over (§2.3).
create function personal.seriekonflikt(s personal.statusserier, m personal.medarbeidere, dag date)
returns text
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  gammel personal.oppforinger;
  brudd text[];
begin
  select * into gammel from personal.oppforinger o where o.medarbeider_id = m.id and o.dato = dag;
  if gammel.id is not null then
    if gammel.serie = s.id
       or (gammel.serie is null and not gammel.laast and gammel.status_id = s.status_id
           and (gammel.fra_min, gammel.til_min, gammel.merknad) is not distinct from (s.fra_min, s.til_min, s.merknad)) then
      return null;
    end if;
    return format('Dagen har alt en registrering (%s).',
      coalesce(personal.statusdef(personal.regler_for(m.fagmiljo_id, dag), gammel.status_id) ->> 'name', 'en annen status'));
  end if;
  brudd := personal.statusbrudd(m, dag, s.status_id, true, s.merknad, false);
  if cardinality(brudd) > 0 then
    return array_to_string(brudd, ' ');
  end if;
  if not personal.kan_gjentas(personal.regler_for(m.fagmiljo_id, dag), s.status_id) then
    return 'Vakter og andre bemannede oppgaver kan ikke gjentas.';
  end if;
  return null;
end;
$$;

-- Skriver forekomstene fra og med `fra` til og med `til` i kalenderen.
-- Ved lagringen (`utvidelse` usann) gir datoene med konflikt 22023 med
-- `konflikter` i detaljen, til alle er valgt bort i `utelat`, og blir da
-- `utelatt`. Ved utvidelsen blir de `hoppet_over`, og datoer utenfor
-- medlemskapet hoppes over uten unntak. En lik registrering uten serie og uten
-- lås blir forekomsten. Kalleren har låst oppsettet; datoene låses her i fast
-- rekkefølge, og serien er låst og lest på nytt av kalleren.
create function personal.skriv_statusserie(s personal.statusserier, fra date, til date, utelat date[], utvidelse boolean)
returns integer
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  m personal.medarbeidere;
  dag date;
  grunn text;
  konflikter jsonb := '[]';
  skrives date[] := '{}';
  antall integer := 0;
begin
  if fra > til then
    return 0;
  end if;
  select * into m from personal.medarbeidere x where x.id = s.medarbeider_id;
  perform 1 from personal.vaktplaner v where v.fagmiljo_id = s.fagmiljo_id for share;

  for dag in
    select d from personal.gjentakelse_datoer(s.startdato, s.regel, fra, til) d
    where (s.til is null or d <= s.til)
      and not exists (select 1 from personal.statusserieunntak u where u.serie_id = s.id and u.dato = d)
    order by d
  loop
    perform personal.las_dag(s.fagmiljo_id, dag);
    if utvidelse and not personal.aktiv_paa(m, dag) then
      continue;
    end if;
    grunn := personal.seriekonflikt(s, m, dag);
    if grunn is null then
      skrives := skrives || dag;
    elsif utvidelse or dag = any (coalesce(utelat, '{}')) then
      insert into personal.statusserieunntak (serie_id, dato, art, grunn)
      values (s.id, dag, case when utvidelse then 'hoppet_over' else 'utelatt' end, left(grunn, 500));
    else
      konflikter := konflikter || jsonb_build_object('dato', dag, 'grunn', grunn);
    end if;
  end loop;

  if jsonb_array_length(konflikter) > 0 then
    raise exception 'Noen av datoene er opptatt eller kan ikke få statusen. Velg dem bort for å lagre.'
      using errcode = '22023', detail = jsonb_build_object('konflikter', konflikter)::text;
  end if;

  perform set_config('personal.serieoperasjon', 'ja', true);
  foreach dag in array skrives loop
    update personal.oppforinger o set serie = s.id
    where o.medarbeider_id = s.medarbeider_id and o.dato = dag and o.serie is null;
    if not found and not exists (select 1 from personal.oppforinger o where o.medarbeider_id = s.medarbeider_id and o.dato = dag) then
      insert into personal.oppforinger (fagmiljo_id, medarbeider_id, dato, status_id, fra_min, til_min, merknad, laast, regelversjon, serie)
      values (s.fagmiljo_id, s.medarbeider_id, dag, s.status_id, s.fra_min, s.til_min, s.merknad, false,
        (personal.oppsett_for(s.fagmiljo_id, dag)).versjon, s.id);
    end if;
    antall := antall + 1;
  end loop;
  perform set_config('personal.serieoperasjon', '', true);
  return antall;
end;
$$;

-- Tar forekomstene fra og med `fra` ut av kalenderen. En låst forekomst
-- (planleggernes) slettes aldri av en serieendring: den løsrives og står.
create function personal.fjern_statusserie_fra(s personal.statusserier, fra date)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  dag date;
begin
  for dag in select o.dato from personal.oppforinger o where o.serie = s.id and o.dato >= fra order by o.dato loop
    perform personal.las_dag(s.fagmiljo_id, dag);
  end loop;
  insert into personal.statusserieunntak (serie_id, dato, art)
  select s.id, o.dato, 'endret' from personal.oppforinger o where o.serie = s.id and o.dato >= fra and o.laast
  on conflict (serie_id, dato) do update set art = 'endret', grunn = null, kl = now();
  perform set_config('personal.serieoperasjon', 'ja', true);
  update personal.oppforinger o set serie = null where o.serie = s.id and o.dato >= fra and o.laast;
  delete from personal.oppforinger o where o.serie = s.id and o.dato >= fra;
  perform set_config('personal.serieoperasjon', '', true);
end;
$$;

-- Formen og reglene for innholdet i en serie (`status`, `tid`, `merknad`,
-- `regel`) fra `start`. Gir feilen, eller null.
create function personal.seriefeil(fagmiljo uuid, innhold jsonb, start date)
returns text
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  regler jsonb;
  feil text;
begin
  if jsonb_typeof(innhold) is distinct from 'object'
     or exists (select 1 from jsonb_object_keys(innhold) k where k not in ('medarbeider', 'status', 'tid', 'merknad', 'start', 'regel'))
     or jsonb_typeof(innhold -> 'status') is distinct from 'string'
     or coalesce(jsonb_typeof(innhold -> 'merknad'), 'null') not in ('null', 'string')
     or coalesce(jsonb_typeof(innhold -> 'tid'), 'null') not in ('null', 'object') then
    return 'Gjentakelsen har feil form.';
  end if;
  if not personal.gyldig_tid(innhold -> 'tid')
     or (jsonb_typeof(innhold -> 'tid') = 'object' and exists (select 1 from jsonb_object_keys(innhold -> 'tid') k where k not in ('start', 'end'))) then
    return 'Klokkeslettene er ugyldige: «Til» må være etter «Fra».';
  end if;
  feil := personal.merknadsfeil(innhold ->> 'merknad');
  if feil is not null then
    return feil;
  end if;
  feil := personal.gjentakelsesfeil(start, innhold -> 'regel');
  if feil is not null then
    return feil;
  end if;
  if start < personal.i_dag(seriefeil.fagmiljo) then
    return 'En gjentakelse kan bare begynne i dag eller senere.';
  end if;
  regler := personal.regler_for(seriefeil.fagmiljo, start);
  if personal.statusdef(regler, innhold ->> 'status') is null then
    return 'Ukjent status.';
  end if;
  if not personal.kan_gjentas(regler, innhold ->> 'status') then
    return 'Vakter og andre bemannede oppgaver kan ikke gjentas.';
  end if;
  return null;
end;
$$;

-- --- 4. Kommandoene ---------------------------------------------------------------

-- Ny serie: `serie` = {medarbeider, status, tid, merknad, start, regel}.
-- `utelat` er datoene brukeren har valgt bort etter konflikten.
create function public.personal_lagre_statusserie(fagmiljo uuid, serie jsonb, utelat jsonb)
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
  egne constant boolean := not personal.kan(r, 'editCalendar');
  m personal.medarbeidere;
  start date;
  feil text;
  bort date[];
  s personal.statusserier;
begin
  start := personal.som_dato(case when jsonb_typeof(serie -> 'start') = 'string' then serie ->> 'start' end);
  if start is null or jsonb_typeof(serie -> 'medarbeider') is distinct from 'string'
     or (serie ->> 'medarbeider') !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
     or coalesce(jsonb_typeof(utelat), 'null') not in ('null', 'array') then
    raise exception 'Gjentakelsen har feil form.' using errcode = '22023';
  end if;
  select array_agg(personal.som_dato(x)) into bort from jsonb_array_elements_text(coalesce(utelat, '[]')) x;
  if array_position(bort, null) is not null then
    raise exception 'Gjentakelsen har feil form.' using errcode = '22023';
  end if;
  perform personal.las_oppsett(personal_lagre_statusserie.fagmiljo);
  select * into m from personal.medarbeidere x
  where x.id = (serie ->> 'medarbeider')::uuid and x.fagmiljo_id = personal_lagre_statusserie.fagmiljo;
  if not found then
    raise exception 'Ukjent medarbeider.' using errcode = '22023';
  end if;
  if egne and m.id is distinct from personal.meg(personal_lagre_statusserie.fagmiljo, (select auth.uid())) then
    raise exception 'Du kan bare endre dine egne statuser.' using errcode = '42501';
  end if;
  feil := personal.seriefeil(personal_lagre_statusserie.fagmiljo, serie, start);
  if feil is not null then
    raise exception '%', feil using errcode = '22023';
  end if;

  insert into personal.statusserier (id, rot, fagmiljo_id, medarbeider_id, status_id, fra_min, til_min, merknad, startdato, regel,
    materialisert_til, laget_av, endret_av)
  select g, g, m.fagmiljo_id, m.id, serie ->> 'status', (serie -> 'tid' ->> 'start')::smallint, (serie -> 'tid' ->> 'end')::smallint,
    personal.merknad(serie ->> 'merknad'), start, serie -> 'regel', personal.seriehorisont(m.fagmiljo_id), (select auth.uid()), (select auth.uid())
  from (select gen_random_uuid() as g) n
  returning * into s;
  perform personal.skriv_statusserie(s, start, personal.seriehorisont(m.fagmiljo_id), bort, false);
  return jsonb_build_object('serie', personal.statusserie_json(s));
end;
$$;

comment on function public.personal_lagre_statusserie(uuid, jsonb, jsonb) is
  'Ny gjentakende medarbeiderstatus fra i dag eller senere, uten å skrive over noe; konflikter må velges bort (docs/personal-aktiviteter.md §9.4).';

-- Endrer serien fra og med `fra` («Denne og alle fremtidige», eller «Hele
-- serien» med `fra` = i dag eller starten), eller sletter den derfra når
-- `ny` er null. `ny` = {status, tid, merknad, regel}, med `fra` som ny start.
-- Ingenting før i dag endres.
create function public.personal_endre_statusserie(fagmiljo uuid, serie uuid, forventet_revisjon bigint, fra date, ny jsonb, utelat jsonb)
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
  egne constant boolean := not personal.kan(r, 'editCalendar');
  s personal.statusserier;
  ut personal.statusserier;
  feil text;
  bort date[];
begin
  if fra is null or coalesce(jsonb_typeof(ny), 'null') not in ('null', 'object') or coalesce(jsonb_typeof(utelat), 'null') not in ('null', 'array') then
    raise exception 'Gjentakelsen har feil form.' using errcode = '22023';
  end if;
  select array_agg(personal.som_dato(x)) into bort from jsonb_array_elements_text(coalesce(utelat, '[]')) x;
  if array_position(bort, null) is not null then
    raise exception 'Gjentakelsen har feil form.' using errcode = '22023';
  end if;
  perform personal.las_oppsett(personal_endre_statusserie.fagmiljo);
  select * into s from personal.statusserier x
  where x.id = personal_endre_statusserie.serie and x.fagmiljo_id = personal_endre_statusserie.fagmiljo
  for update;
  if not found then
    raise exception 'Ukjent gjentakelse.' using errcode = '22023';
  end if;
  if egne and s.medarbeider_id is distinct from personal.meg(personal_endre_statusserie.fagmiljo, (select auth.uid())) then
    raise exception 'Du kan bare endre dine egne statuser.' using errcode = '42501';
  end if;
  if s.revisjon is distinct from forventet_revisjon then
    raise exception 'Gjentakelsen er endret av en annen siden den ble hentet. Hent den på nytt.' using errcode = 'PT409';
  end if;
  if fra < greatest(personal.i_dag(s.fagmiljo_id), s.startdato) or (s.til is not null and fra > s.til) then
    raise exception 'Endringen kan bare gjelde fra i dag.' using errcode = '22023';
  end if;
  if ny is not null then
    feil := personal.seriefeil(personal_endre_statusserie.fagmiljo, ny - 'medarbeider' - 'start', fra);
    if feil is not null then
      raise exception '%', feil using errcode = '22023';
    end if;
  end if;

  perform personal.fjern_statusserie_fra(s, fra);

  if ny is null then
    update personal.statusserier x set til = fra - 1, revisjon = nextval('personal.revisjoner'), endret_av = (select auth.uid()), endret_kl = now()
    where x.id = s.id returning * into s;
    delete from personal.statusserieunntak u where u.serie_id = s.id and u.dato >= fra and u.art in ('utelatt', 'hoppet_over');
    return jsonb_build_object('serie', null, 'forrige', personal.statusserie_json(s));
  end if;

  if fra = s.startdato then
    delete from personal.statusserieunntak u where u.serie_id = s.id and u.dato >= fra and u.art in ('utelatt', 'hoppet_over');
    update personal.statusserier x set status_id = ny ->> 'status', fra_min = (ny -> 'tid' ->> 'start')::smallint,
      til_min = (ny -> 'tid' ->> 'end')::smallint, merknad = personal.merknad(ny ->> 'merknad'), regel = ny -> 'regel', til = null,
      materialisert_til = personal.seriehorisont(s.fagmiljo_id), revisjon = nextval('personal.revisjoner'),
      endret_av = (select auth.uid()), endret_kl = now()
    where x.id = s.id returning * into ut;
  else
    update personal.statusserier x set til = fra - 1, revisjon = nextval('personal.revisjoner'), endret_av = (select auth.uid()), endret_kl = now()
    where x.id = s.id returning * into s;
    insert into personal.statusserier (rot, fagmiljo_id, medarbeider_id, status_id, fra_min, til_min, merknad, startdato, regel,
      materialisert_til, laget_av, endret_av)
    values (s.rot, s.fagmiljo_id, s.medarbeider_id, ny ->> 'status', (ny -> 'tid' ->> 'start')::smallint, (ny -> 'tid' ->> 'end')::smallint,
      personal.merknad(ny ->> 'merknad'), fra, ny -> 'regel', personal.seriehorisont(s.fagmiljo_id), (select auth.uid()), (select auth.uid()))
    returning * into ut;
    -- Forekomstene som er slettet eller endret for seg, følger den nye delen.
    update personal.statusserieunntak u set serie_id = ut.id where u.serie_id = s.id and u.dato >= fra and u.art in ('slettet', 'endret');
    delete from personal.statusserieunntak u where u.serie_id = s.id and u.dato >= fra;
  end if;
  perform personal.skriv_statusserie(ut, fra, personal.seriehorisont(ut.fagmiljo_id), bort, false);
  return jsonb_build_object('serie', personal.statusserie_json(ut), 'forrige', case when ut.id <> s.id then personal.statusserie_json(s) end);
end;
$$;

comment on function public.personal_endre_statusserie(uuid, uuid, bigint, date, jsonb, jsonb) is
  'Endrer eller sletter en gjentakende medarbeiderstatus fra og med en dato fra i dag; tidligere datoer står (docs/personal-aktiviteter.md §9.3–9.4).';

-- Seriene som gjelder i dag eller senere, med unntakene fra i dag: egne for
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
  meg uuid;
begin
  if not personal.kan(r, 'editCalendar') then
    meg := personal.meg(personal_statusserier.fagmiljo, (select auth.uid()));
  end if;
  return coalesce((
    select jsonb_agg(personal.statusserie_json(s) order by s.medarbeider_id, s.startdato, s.id)
    from personal.statusserier s
    where s.fagmiljo_id = personal_statusserier.fagmiljo
      and (s.til is null or s.til >= personal.i_dag(s.fagmiljo_id))
      and (personal.kan(r, 'editCalendar') or s.medarbeider_id = meg)
  ), '[]'::jsonb);
end;
$$;

comment on function public.personal_statusserier(uuid) is
  'De gjentakende medarbeiderstatusene som gjelder fra i dag: egne for kollegaen, alle for planleggerne (docs/personal-aktiviteter.md §9.4).';

revoke all on function public.personal_lagre_statusserie(uuid, jsonb, jsonb) from public, anon;
revoke all on function public.personal_endre_statusserie(uuid, uuid, bigint, date, jsonb, jsonb) from public, anon;
revoke all on function public.personal_statusserier(uuid) from public, anon;
grant execute on function public.personal_lagre_statusserie(uuid, jsonb, jsonb) to authenticated;
grant execute on function public.personal_endre_statusserie(uuid, uuid, bigint, date, jsonb, jsonb) to authenticated;
grant execute on function public.personal_statusserier(uuid) to authenticated;

-- --- 5. Horisonten flyttes frem ----------------------------------------------------

-- Skriver forekomstene som er kommet innenfor horisonten. En opptatt eller
-- ugyldig dato skrives aldri over, men blir `hoppet_over`. Gir antallet
-- serier som ble utvidet.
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
      and (x.til is null or x.til > x.materialisert_til)
    order by x.fagmiljo_id, x.id
  loop
    perform personal.las_oppsett(kandidat.fagmiljo_id);
    select * into s from personal.statusserier x where x.id = kandidat.id for update;
    horisont := personal.seriehorisont(s.fagmiljo_id);
    continue when s.materialisert_til >= horisont;
    perform personal.skriv_statusserie(s, greatest(s.materialisert_til + 1, personal.i_dag(s.fagmiljo_id)), horisont, '{}', true);
    update personal.statusserier x set materialisert_til = horisont where x.id = s.id;
    antall := antall + 1;
  end loop;
  return antall;
end;
$$;

comment on function personal.utvid_statusserier(uuid) is
  'Skriver forekomstene av statusseriene som er kommet innenfor horisonten (i dag + 366 dager); kjøres hver time med pg_cron.';

revoke all on function personal.utvid_statusserier(uuid) from public, anon, authenticated, service_role;

do $$
begin
  if to_regnamespace('cron') is not null then
    execute $sql$ select cron.schedule('personal-statusserier', '7 * * * *', 'select personal.utvid_statusserier()') $sql$;
  end if;
end
$$;

-- --- 6. Serien i kalenderen --------------------------------------------------------

-- Som før, med serien forekomsten hører til (`serie`), så kalenderen kan vise
-- at den gjentas. Ingen fritaksopplysning.
create or replace function personal.oppforing_json(o personal.oppforinger, med_fritak boolean)
returns jsonb
language sql
immutable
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
    'serie', o.serie
  )) || case when med_fritak then jsonb_build_object('fritak', o.fritak, 'fritak_revisjon', o.fritak_revisjon) else '{}'::jsonb end
$$;

-- Ingenting i `personal` kan kalles eller leses av API-rollene.
revoke all on all functions in schema personal from public, anon, authenticated, service_role;
revoke all on all tables in schema personal from public, anon, authenticated, service_role;
