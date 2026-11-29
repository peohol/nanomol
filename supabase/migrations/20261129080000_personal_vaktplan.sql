-- Personalkalenderen P4a, serverdelen (#633, docs/personal.md §8.4, §8.7 og
-- §8.8, docs/personal-database.md, personal-design.md §5, B19).
--
-- 1. **Publisert omfang** (`personal.vaktplaner`): datoen planen er publisert
--    til og med per fagmiljø. En fordelt vakt (en status med bemanningsbehov,
--    `personal.fordeles`) fra i dag kan bare stå i den operative planen til og
--    med den datoen (`personal.kontroller_publisert`); etter den hører den til
--    kladden, så kollegene aldri ser en upublisert vakt. Grunnlaget har datoen
--    (`publisertTil`), så alle skiller udekket fra upublisert. Migrasjonen
--    setter den til den siste datoen med en fordelt vakt, så ingenting endrer
--    synlighet.
-- 2. **Vaktplankladden** (`personal.kladder`, `personal.kladdceller`): én
--    aktiv, delt kladd per fagmiljø, bare for dem som redigerer kalenderen.
--    En kladdcelle har den nye statusen (eller ingen) og et øyeblikksbilde av
--    det den erstatter i den operative planen, med id og ordinær revisjon.
--    Står den operative cellen ikke lenger slik, er kladdcellen i konflikt.
--    Vaktfritaket har sin egen revisjon, så et fritak gir aldri konflikt, og
--    kladden har aldri fritak (K-TIL-7). Kladden endrer aldri passerte dager
--    (K-DAT-5). En vaktplanansvarligs endring i den operative planen tar
--    kladdcellen i samme celle ut av kladden; en kollegas egen status gjør den
--    til en konflikt (K-KLA-2).
-- 3. **Publisering og tilbaketrekking** (`personal.publiseringer`,
--    `personal.publiseringsceller`): «Publiser forslag» gjør kladden operativ
--    i én transaksjon og utvider publisert omfang. Udekkede plasser må
--    bekreftes (`PT428` med antallet). Den siste publiseringen kan trekkes
--    tilbake de første 24 timene når ingen av cellene er endret siden; den
--    forrige planen gjenopprettes, også fritaket, og publiseringen blir kladd
--    igjen når ingen annen kladd finnes.
-- 4. **Låsen** (A-PUB-04): endringene kan låse og låse opp en registrering
--    (`laast`), bare med `editCalendar`.
-- 5. **Dørklokken** får et tredje slag, `kladd` (`maned` tom), som ringes når
--    kladden endres, og som bare de som redigerer kalenderen i fagmiljøet, ser.
--
-- Låserekkefølgen er den samme overalt: tilgangen (delt), oppsettet (delt),
-- datoene sortert, kladden (`personal.las_kladd`), publisert omfang, så
-- radene og dørklokkene. Publiseringen leser derfor kladdens datoer før den
-- låser kladden, og avviser den når kladden er endret imens.
--
-- Ingen personalopplysninger: bare syntetiske medarbeidere er i bruk
-- (Sandkasse), og ingenting her har fritekst utover merknaden.
--
-- Tilbakeføring: en ny migrasjon som setter `personal.endringsform`,
-- `public.personal_endre_kalender`, `public.personal_grunnlag` og dørklokkens
-- regel og kontroll tilbake til `20261128190000_personal_egne_statuser.sql`
-- og `20261128080000_personal_ny_medarbeider.sql`, fjerner utløserne
-- `oppforinger_publisert`, `vaktplaner_klokke_*`, `kladder_klokke_*` og
-- `medarbeidere_kladd`, og fjerner de nye funksjonene og tabellene. Kladdene og
-- publiseringene går da tapt; kalenderen står.

-- --- 1. Publisert omfang ------------------------------------------------------------

create table personal.vaktplaner (
  fagmiljo_id uuid primary key references public.fagmiljoer (id),
  publisert_til date,
  constraint vaktplaner_dato check (publisert_til is null or publisert_til between '2000-01-01' and '2099-12-31')
);

comment on table personal.vaktplaner is
  'Publisert omfang per fagmiljø i personalkalenderen: vaktene er publisert til og med datoen (docs/personal-database.md).';

-- Datoen planen er publisert til og med, eller null.
create function personal.publisert_til(fagmiljo uuid)
returns date
language sql
stable
security definer
set search_path = ''
as $$
  select v.publisert_til from personal.vaktplaner v where v.fagmiljo_id = publisert_til.fagmiljo
$$;

-- En fordelt vakt fra i dag står i den operative planen bare til og med
-- publisert dato. Kontrolleres for en ny registrering og en ny status; en ny
-- merknad på en vakt som alt står, avvises ikke.
create function personal.kontroller_publisert()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  grense date;
begin
  if tg_op = 'UPDATE' and new.status_id = old.status_id then
    return new;
  end if;
  if new.dato < personal.i_dag(new.fagmiljo_id) or not personal.fordeles(personal.regler_for(new.fagmiljo_id, new.dato), new.status_id) then
    return new;
  end if;
  grense := personal.publisert_til(new.fagmiljo_id);
  if grense is null or new.dato > grense then
    raise exception 'Vakter etter publisert plan hører til kladden og blir synlige for kollegene først når kladden publiseres.'
      using errcode = '22023', detail = jsonb_build_object('medarbeider', new.medarbeider_id, 'dato', new.dato)::text;
  end if;
  return new;
end;
$$;

create trigger oppforinger_publisert
before insert or update on personal.oppforinger
for each row execute function personal.kontroller_publisert();

-- Grunnlaget (`publisertTil`) ringer dørklokken for fagmiljøet.
create trigger vaktplaner_klokke_ny after insert on personal.vaktplaner
referencing new table as nye for each statement execute function personal.klokke_grunnlag('fagmiljo');
create trigger vaktplaner_klokke_endret after update on personal.vaktplaner
referencing old table as gamle new table as nye for each statement execute function personal.klokke_grunnlag('fagmiljo');

-- Publiseringene av kladden (del 3) og tilbaketrekkingene.
create table personal.publiseringer (
  id bigint generated always as identity primary key,
  fagmiljo_id uuid not null references public.fagmiljoer (id),
  kl timestamptz not null default now(),
  aktor uuid references public.profiles (id) on delete set null,
  fra date not null,
  til date not null,
  forrige_publisert_til date,
  publisert_til date not null,
  trukket_tilbake_kl timestamptz,
  trukket_av uuid references public.profiles (id) on delete set null
);

create index publiseringer_fagmiljo_idx on personal.publiseringer (fagmiljo_id, id desc);

comment on table personal.publiseringer is
  'Publiseringene av vaktplankladden og tilbaketrekkingene (docs/personal-database.md). Ingenting slettes.';

-- Cellene en publisering endret: før (med fritaket) og etter, og hvordan
-- cellen sto etter publiseringen (id og begge revisjonene), så en
-- tilbaketrekking ser om den er endret siden. Leses bare på serveren.
create table personal.publiseringsceller (
  publisering_id bigint not null references personal.publiseringer (id),
  medarbeider_id uuid not null references personal.medarbeidere (id),
  dato date not null,
  foer jsonb,
  etter jsonb,
  etter_id uuid,
  etter_revisjon bigint,
  etter_fritak_revisjon bigint,
  primary key (publisering_id, medarbeider_id, dato)
);

comment on table personal.publiseringsceller is
  'Cellene en publisering av vaktplankladden endret, før og etter, for tilbaketrekkingen (docs/personal-database.md).';

-- --- 2. Kladden ------------------------------------------------------------------------

create sequence personal.kladdrevisjoner;

create table personal.kladder (
  id uuid primary key default gen_random_uuid(),
  fagmiljo_id uuid not null references public.fagmiljoer (id),
  fra date not null,
  til date not null,
  tillat_publisert boolean not null default false,
  revisjon bigint not null default nextval('personal.kladdrevisjoner'),
  opprettet_kl timestamptz not null default now(),
  opprettet_av uuid references public.profiles (id) on delete set null,
  endret_kl timestamptz not null default now(),
  endret_av uuid references public.profiles (id) on delete set null,
  constraint kladder_en_per_fagmiljo unique (fagmiljo_id),
  constraint kladder_tidsrom check (fra <= til and fra >= '2000-01-01' and til <= '2099-12-31')
);

comment on table personal.kladder is
  'Den aktive, delte vaktplankladden per fagmiljø, bare for dem som redigerer kalenderen (docs/personal-database.md).';

-- Én celle i kladden: den nye statusen (`status_id`, tom: ingen) med tid,
-- merknad og lås, aldri fritak, og det den erstatter (`erstatter`, som
-- `personal.oppforing_json` uten fritak, eller null for en tom celle).
create table personal.kladdceller (
  id uuid primary key default gen_random_uuid(),
  kladd_id uuid not null references personal.kladder (id) on delete cascade,
  fagmiljo_id uuid not null,
  medarbeider_id uuid not null,
  dato date not null,
  status_id text,
  fra_min smallint,
  til_min smallint,
  merknad text,
  laast boolean not null default false,
  erstatter jsonb,
  revisjon bigint not null default nextval('personal.kladdrevisjoner'),
  constraint kladdceller_celle unique (kladd_id, medarbeider_id, dato),
  constraint kladdceller_medarbeider foreign key (medarbeider_id, fagmiljo_id) references personal.medarbeidere (id, fagmiljo_id),
  constraint kladdceller_status_form check (status_id is null or (status_id ~ '^[a-z0-9]+(-[a-z0-9]+)*$' and char_length(status_id) <= 40)),
  constraint kladdceller_dato check (dato between '2000-01-01' and '2099-12-31'),
  constraint kladdceller_tom check (status_id is not null or (fra_min is null and merknad is null and not laast)),
  constraint kladdceller_tid check (
    (fra_min is null) = (til_min is null) and (fra_min is null or (fra_min >= 0 and til_min <= 1440 and fra_min < til_min))
  ),
  constraint kladdceller_merknad check (merknad is null or (merknad = personal.merknad(merknad) and personal.merknadsfeil(merknad) is null)),
  constraint kladdceller_uten_fritak check (erstatter is null or (jsonb_typeof(erstatter) = 'object' and not erstatter ? 'fritak'))
);

create index kladdceller_dato_idx on personal.kladdceller (fagmiljo_id, dato);

comment on table personal.kladdceller is
  'Cellene i vaktplankladden: den nye statusen og det den erstatter, aldri fritak (docs/personal-database.md).';

-- Låsen for fagmiljøets kladd, etter oppsettet og datoene. Rådgivende, så den
-- gjelder også før kladden finnes.
create function personal.las_kladd(fagmiljo uuid)
returns void
language sql
security definer
set search_path = ''
as $$
  select pg_advisory_xact_lock(hashtextextended('personal.kladd:' || las_kladd.fagmiljo::text, 0))
$$;

-- Er kladdcellen i konflikt: står den operative cellen ikke lenger slik den
-- var (id og ordinær revisjon, eller tom)? Fritaket avgjør ingenting.
create function personal.i_konflikt(c personal.kladdceller)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce((
    select (o.id, o.revisjon) is distinct from ((c.erstatter ->> 'id')::uuid, (c.erstatter ->> 'revisjon')::bigint)
    from personal.oppforinger o where o.medarbeider_id = c.medarbeider_id and o.dato = c.dato
  ), c.erstatter is not null)
$$;

-- Samme innhold i det kladden kan endre: status, tid, merknad og lås.
create function personal.samme_innhold(c personal.kladdceller, o personal.oppforinger)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select case when c.status_id is null or o.id is null then c.status_id is null and o.id is null
    else (c.status_id, c.fra_min, c.til_min, c.merknad, c.laast) is not distinct from (o.status_id, o.fra_min, o.til_min, o.merknad, o.laast) end
$$;

create function personal.kladdcelle_json(c personal.kladdceller)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'medarbeider', c.medarbeider_id,
    'dato', c.dato,
    'revisjon', c.revisjon,
    'konflikt', personal.i_konflikt(c),
    'erstatter', c.erstatter,
    'ny', case when c.status_id is not null then jsonb_strip_nulls(jsonb_build_object(
      'id', c.id,
      'medarbeider', c.medarbeider_id,
      'dato', c.dato,
      'status', c.status_id,
      'tid', case when c.fra_min is not null then jsonb_build_object('start', c.fra_min, 'end', c.til_min) end,
      'merknad', c.merknad,
      'laast', nullif(c.laast, false),
      'regelversjon', (personal.oppsett_for(c.fagmiljo_id, c.dato)).versjon
    )) end
  )
$$;

-- Kladden, publisert omfang og den siste publiseringen når den fortsatt kan
-- trekkes tilbake, slik kommandoene svarer.
create function personal.kladd_json(fagmiljo uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'publisertTil', personal.publisert_til(kladd_json.fagmiljo),
    'kladd', (
      select jsonb_build_object(
        'id', k.id,
        'fra', k.fra,
        'til', k.til,
        'tillatPublisert', k.tillat_publisert,
        'revisjon', k.revisjon,
        'celler', coalesce((
          select jsonb_agg(personal.kladdcelle_json(c) order by c.dato, c.medarbeider_id)
          from personal.kladdceller c where c.kladd_id = k.id
        ), '[]'::jsonb)
      )
      from personal.kladder k where k.fagmiljo_id = kladd_json.fagmiljo
    ),
    'sistePublisering', (
      select jsonb_build_object('id', p.id, 'kl', p.kl, 'fra', p.fra, 'til', p.til, 'frist', p.kl + interval '24 hours')
      from (
        select * from personal.publiseringer x where x.fagmiljo_id = kladd_json.fagmiljo order by x.id desc limit 1
      ) p
      where p.trukket_tilbake_kl is null and now() < p.kl + interval '24 hours'
    )
  )
$$;

-- Etter at kladdceller er lagt til, endret eller tatt ut: ny revisjon og
-- tidsrommet utvidet til cellene, eller ingen kladd når den er tom.
create function personal.etter_kladdendring(kladd uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not exists (select 1 from personal.kladdceller c where c.kladd_id = etter_kladdendring.kladd) then
    delete from personal.kladder k where k.id = etter_kladdendring.kladd;
    return;
  end if;
  update personal.kladder k set
    fra = least(k.fra, (select min(c.dato) from personal.kladdceller c where c.kladd_id = k.id)),
    til = greatest(k.til, (select max(c.dato) from personal.kladdceller c where c.kladd_id = k.id)),
    revisjon = nextval('personal.kladdrevisjoner'),
    endret_kl = now(),
    endret_av = (select auth.uid())
  where k.id = etter_kladdendring.kladd;
end;
$$;

-- Dørklokkens tredje slag: kladden, for fagmiljøet (`maned` tom).
alter table public.personal_klokker drop constraint personal_klokker_slag;
alter table public.personal_klokker add constraint personal_klokker_slag check (
  slag in ('kalender', 'fritak', 'kladd') and (maned is not null or slag <> 'fritak') and (maned is null or slag <> 'kladd')
);

create function personal.klokke_kladd()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  f uuid[] := '{}';
begin
  if tg_op <> 'DELETE' then
    f := f || (select array_agg(n.fagmiljo_id) from nye n);
  end if;
  if tg_op <> 'INSERT' then
    f := f || (select array_agg(g.fagmiljo_id) from gamle g);
  end if;
  perform personal.ring_klokker(f, '{}', 'kladd');
  return null;
end;
$$;

create trigger kladder_klokke_ny after insert on personal.kladder
referencing new table as nye for each statement execute function personal.klokke_kladd();
create trigger kladder_klokke_endret after update on personal.kladder
referencing old table as gamle new table as nye for each statement execute function personal.klokke_kladd();
create trigger kladder_klokke_slettet after delete on personal.kladder
referencing old table as gamle for each statement execute function personal.klokke_kladd();

-- Fagmiljøene der den innloggede nå har handlingen i kalenderen (med «Vis
-- som»), for dørklokkens fritaks- og kladdrader.
create function public.mine_personalfagmiljoer(handling text)
returns uuid[]
language sql
stable
security definer
set search_path = ''
as $$
  select case
    when not intern.har_aktivt_medlemskap((select auth.uid())) then '{}'::uuid[]
    else coalesce((
      select array_agg(f order by f)
      from unnest(public.mine_fagmiljoer_med_funksjon('personal')) f
      where personal.kan(personal.rolle(f, (select auth.uid())), mine_personalfagmiljoer.handling)
    ), '{}'::uuid[])
  end
$$;

comment on function public.mine_personalfagmiljoer(text) is
  'Fagmiljøene der den innloggede har handlingen i personalkalenderen, for dørklokken (docs/personal-database.md).';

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
  )
);

-- Den som er ute av den fremtidige planleggingen (`personal.synk_medarbeider`),
-- er også ute av kladden etter sin siste dag.
create function personal.rydd_kladd()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  k uuid;
begin
  for k in
    select distinct c.kladd_id from personal.kladdceller c
    where c.medarbeider_id = new.id and c.dato > new.aktiv_til
  loop
    perform personal.las_kladd(new.fagmiljo_id);
    delete from personal.kladdceller c where c.kladd_id = k and c.medarbeider_id = new.id and c.dato > new.aktiv_til;
    perform personal.etter_kladdendring(k);
  end loop;
  return null;
end;
$$;

create trigger medarbeidere_kladd
after update of aktiv_til on personal.medarbeidere
for each row when (new.aktiv_til is not null and new.aktiv_til is distinct from old.aktiv_til)
execute function personal.rydd_kladd();

-- --- 3. Publiseringene -----------------------------------------------------------------

-- Udekkede plasser i tidsrommet etter den operative planen (`dayCoverage`):
-- for hver bemannet status behovet minus registreringene som dekker det (en
-- status som er til stede, på en arbeidsdag, for en aktiv og kvalifisert
-- medarbeider).
create function personal.udekket(fagmiljo uuid, fra date, til date)
returns integer
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(sum(greatest(0, b.behov - b.dekket)), 0)::integer
  from (
    select personal.behov(x.regler, r ->> 'statusId', d.dag) as behov,
      case when (personal.statusdef(x.regler, r ->> 'statusId') -> 'present') = 'true'::jsonb
        and personal.dagtype(x.regler, d.dag) = 'work' then (
        select count(*) from personal.oppforinger o
        join personal.medarbeidere m on m.id = o.medarbeider_id
        where o.fagmiljo_id = udekket.fagmiljo and o.dato = d.dag and o.status_id = r ->> 'statusId'
          and personal.aktiv_paa(m, d.dag)
          and ((personal.statusdef(x.regler, r ->> 'statusId') -> 'requiresQualification') is distinct from 'true'::jsonb
            or personal.kvalifisert(m.id, o.status_id, d.dag))
      ) else 0 end as dekket
    from generate_series(udekket.fra, udekket.til, interval '1 day') g (t)
    cross join lateral (select g.t::date as dag) d
    cross join lateral (select personal.regler_for(udekket.fagmiljo, d.dag) as regler) x
    cross join lateral jsonb_array_elements(x.regler -> 'staffing') r
    where personal.statusdef(x.regler, r ->> 'statusId') is not null
  ) b
$$;

-- --- 4. Endringene i kalenderen ------------------------------------------------------

-- Formen på en endring, som før, og med låsen (`laast`, ja eller nei), som
-- ikke hører til å fjerne en status.
create or replace function personal.endringsform(e jsonb)
returns boolean
language plpgsql
immutable
set search_path = ''
as $$
begin
  if jsonb_typeof(e) is distinct from 'object'
     or exists (select 1 from jsonb_object_keys(e) k where k not in ('medarbeider', 'dato', 'revisjon', 'status', 'tid', 'merknad', 'laast', 'fritak', 'fritak_revisjon')) then
    return false;
  end if;
  -- Revisjonen og statusen må stå der, også som null: en manglende status
  -- skal ikke kunne leses som å fjerne registreringen.
  if not (e ? 'revisjon' and e ? 'status') then
    return false;
  end if;
  if jsonb_typeof(e -> 'medarbeider') is distinct from 'string'
     or (e ->> 'medarbeider') !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
     or personal.som_dato(case when jsonb_typeof(e -> 'dato') = 'string' then e ->> 'dato' end) is null then
    return false;
  end if;
  if coalesce(jsonb_typeof(e -> 'revisjon'), 'null') <> 'null' and not personal.er_heltall(e -> 'revisjon') then
    return false;
  end if;
  if coalesce(jsonb_typeof(e -> 'status'), 'null') not in ('null', 'string')
     or coalesce(jsonb_typeof(e -> 'merknad'), 'null') not in ('null', 'string')
     or coalesce(jsonb_typeof(e -> 'tid'), 'null') not in ('null', 'object') then
    return false;
  end if;
  -- Å fjerne en status har ingen merknad, tid, lås eller fritak (men kan verne fritaket den fjerner, `fritak_revisjon`).
  if coalesce(jsonb_typeof(e -> 'status'), 'null') = 'null'
     and (coalesce(jsonb_typeof(e -> 'tid'), jsonb_typeof(e -> 'merknad'), 'null') <> 'null' or e ? 'fritak' or e ? 'laast') then
    return false;
  end if;
  if jsonb_typeof(e -> 'tid') = 'object' then
    if exists (select 1 from jsonb_object_keys(e -> 'tid') k where k not in ('start', 'end'))
       or jsonb_typeof(e -> 'tid' -> 'start') is distinct from 'number'
       or jsonb_typeof(e -> 'tid' -> 'end') is distinct from 'number' then
      return false;
    end if;
  end if;
  -- Låsen og fritaket er ja eller nei, og fritaksrevisjonen et heltall.
  if (e ? 'laast' and jsonb_typeof(e -> 'laast') is distinct from 'boolean')
     or (e ? 'fritak' and jsonb_typeof(e -> 'fritak') is distinct from 'boolean')
     or (e ? 'fritak_revisjon' and not personal.er_heltall(e -> 'fritak_revisjon')) then
    return false;
  end if;
  return true;
end;
$$;

-- Kalenderreglene for hver endring og lagringen, felles for endringene,
-- publiseringen og tilbaketrekkingen. Kalleren har kontrollert formen,
-- rollen og revisjonene og låst oppsettet og datoene. Plassene vurderes etter
-- hele endringen (`personal.statusbrudd` med lista), og cellene lagres i fast
-- rekkefølge (dato, medarbeider). Uten `laast` beholder den samme
-- registreringen låsen; en ny status er en ny registrering, uten låsen og
-- fritaket til den forrige (`entryFromPlan`). Fritaket settes til slutt, på
-- registreringen slik den nå er.
create function personal.skriv_kalender(fagmiljo uuid, endringer jsonb)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  e jsonb;
  nr integer;
  m personal.medarbeidere;
  dag date;
  ny_status text;
  gammel personal.oppforinger;
  ny_merknad text;
  brudd text[];
begin
  -- Publisert omfang står til transaksjonen er ferdig (en publisering eller
  -- tilbaketrekking venter, `personal.kontroller_publisert` leser det).
  perform 1 from personal.vaktplaner v where v.fagmiljo_id = skriv_kalender.fagmiljo for share;
  for e, nr in select x, n from jsonb_array_elements(endringer) with ordinality y (x, n) loop
    ny_status := e ->> 'status';
    continue when ny_status is null;
    select * into m from personal.medarbeidere x where x.id = (e ->> 'medarbeider')::uuid and x.fagmiljo_id = skriv_kalender.fagmiljo;
    dag := (e ->> 'dato')::date;
    select * into gammel from personal.oppforinger o where o.medarbeider_id = m.id and o.dato = dag;
    brudd := personal.statusbrudd(m, dag, ny_status, personal.gyldig_tid(e -> 'tid'), e ->> 'merknad',
      gammel.status_id is not distinct from ny_status, endringer);
    if cardinality(brudd) > 0 then
      raise exception '%', array_to_string(brudd, ' ')
        using errcode = '22023', detail = jsonb_build_object('endring', nr, 'medarbeider', m.id, 'dato', dag)::text;
    end if;
  end loop;

  for e in select x from jsonb_array_elements(endringer) x order by (x ->> 'dato')::date, (x ->> 'medarbeider')::uuid loop
    dag := (e ->> 'dato')::date;
    ny_status := e ->> 'status';
    select * into m from personal.medarbeidere x where x.id = (e ->> 'medarbeider')::uuid and x.fagmiljo_id = skriv_kalender.fagmiljo;
    select * into gammel from personal.oppforinger o where o.medarbeider_id = m.id and o.dato = dag;
    if ny_status is null then
      delete from personal.oppforinger o where o.id = gammel.id;
      continue;
    end if;
    ny_merknad := personal.merknad(e ->> 'merknad');
    if gammel.id is null then
      insert into personal.oppforinger (fagmiljo_id, medarbeider_id, dato, status_id, fra_min, til_min, merknad, laast, regelversjon)
      values (m.fagmiljo_id, m.id, dag, ny_status, (e -> 'tid' ->> 'start')::smallint, (e -> 'tid' ->> 'end')::smallint, ny_merknad,
        coalesce((e ->> 'laast')::boolean, false), (personal.oppsett_for(m.fagmiljo_id, dag)).versjon);
    elsif gammel.status_id = ny_status then
      update personal.oppforinger o
      set fra_min = (e -> 'tid' ->> 'start')::smallint, til_min = (e -> 'tid' ->> 'end')::smallint, merknad = ny_merknad,
        laast = coalesce((e ->> 'laast')::boolean, gammel.laast)
      where o.id = gammel.id;
    else
      update personal.oppforinger o
      set id = gen_random_uuid(), status_id = ny_status,
        fra_min = (e -> 'tid' ->> 'start')::smallint, til_min = (e -> 'tid' ->> 'end')::smallint, merknad = ny_merknad,
        laast = coalesce((e ->> 'laast')::boolean, false), fritak = false, regelversjon = (personal.oppsett_for(m.fagmiljo_id, dag)).versjon
      where o.id = gammel.id;
    end if;
    if e ? 'fritak' then
      update personal.oppforinger o set fritak = (e -> 'fritak')::boolean
      where o.medarbeider_id = m.id and o.dato = dag and o.fritak is distinct from (e -> 'fritak')::boolean;
    end if;
  end loop;
end;
$$;

-- Endringer i kalenderen, lagret samlet eller ikke i det hele tatt (K-DAT-2),
-- som før (`20261128190000_personal_egne_statuser.sql`), med det P4 legger til:
--
-- - Låsen (`laast`) kan bare de som redigerer kalenderen, sette og fjerne
--   (42501 ellers).
-- - En vaktplanansvarligs endring tar kladdcellene i de samme cellene ut av
--   kladden, i samme transaksjon. En kollegas egen status gjør dem til
--   konflikter i stedet.
-- - En fordelt vakt fra i dag må stå til og med publisert dato
--   (`personal.kontroller_publisert`); ellers hører den til kladden.
create or replace function public.personal_endre_kalender(fagmiljo uuid, endringer jsonb)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  r constant text := personal.krev_skrivetilgang(personal_endre_kalender.fagmiljo, 'editOwnStatus');
  egne constant boolean := not personal.kan(r, 'editCalendar');
  meg uuid;
  i_dag date;
  e jsonb;
  nr integer;
  m personal.medarbeidere;
  dag date;
  gammel personal.oppforinger;
  sperre text;
  k uuid;
  -- Cellene der det andre ser (status, tid, merknad eller lås), endres; et fritak alene endrer aldri kladden (K-TIL-7).
  endret jsonb := '[]';
begin
  if jsonb_typeof(endringer) is distinct from 'array' or jsonb_array_length(endringer) not between 1 and 500 then
    raise exception 'Endringene må være en liste med 1–500 endringer.' using errcode = '22023';
  end if;
  for e, nr in select x, n from jsonb_array_elements(endringer) with ordinality y (x, n) loop
    if not personal.endringsform(e) then
      raise exception 'Endring % har feil form.', nr using errcode = '22023', detail = jsonb_build_object('endring', nr)::text;
    end if;
  end loop;
  if (select count(*) from jsonb_array_elements(endringer))
     <> (select count(distinct (x ->> 'medarbeider', x ->> 'dato')) from jsonb_array_elements(endringer) x) then
    raise exception 'Samme celle er med flere ganger.' using errcode = '22023';
  end if;

  perform personal.las_oppsett(personal_endre_kalender.fagmiljo);
  perform personal.las_dag(personal_endre_kalender.fagmiljo, s.d)
  from (select distinct (x ->> 'dato')::date as d from jsonb_array_elements(endringer) x order by 1) s;
  if egne then
    meg := personal.meg(personal_endre_kalender.fagmiljo, (select auth.uid()));
    i_dag := personal.i_dag(personal_endre_kalender.fagmiljo);
  end if;

  for e, nr in select x, n from jsonb_array_elements(endringer) with ordinality y (x, n) loop
    select * into m from personal.medarbeidere x
    where x.id = (e ->> 'medarbeider')::uuid and x.fagmiljo_id = personal_endre_kalender.fagmiljo;
    if not found then
      raise exception 'Ukjent medarbeider.' using errcode = '22023', detail = jsonb_build_object('endring', nr)::text;
    end if;
    dag := (e ->> 'dato')::date;
    select * into gammel from personal.oppforinger o where o.medarbeider_id = m.id and o.dato = dag for update;
    if (gammel.id is null) <> (coalesce(jsonb_typeof(e -> 'revisjon'), 'null') = 'null')
       or (gammel.id is not null and gammel.revisjon <> (e ->> 'revisjon')::bigint) then
      raise exception 'Kalenderen er endret av en annen siden den ble hentet. Hent den på nytt.'
        using errcode = 'PT409', detail = jsonb_build_object('endring', nr)::text;
    end if;
    if e ? 'laast' and egne then
      raise exception 'Bare vaktplanansvarlige kan låse en registrering.'
        using errcode = '42501', detail = jsonb_build_object('endring', nr, 'medarbeider', m.id, 'dato', dag)::text;
    end if;
    if (e ? 'fritak' or e ? 'fritak_revisjon') and not personal.kan(r, 'manageExemption') then
      raise exception 'Bare lokal administrator kan gi vaktfritak.'
        using errcode = '42501', detail = jsonb_build_object('endring', nr, 'medarbeider', m.id, 'dato', dag)::text;
    end if;
    if e ? 'fritak_revisjon' and gammel.id is null then
      raise exception 'Endring % har feil form.', nr using errcode = '22023', detail = jsonb_build_object('endring', nr)::text;
    end if;
    if (e ? 'fritak_revisjon' or (e ? 'fritak' and gammel.status_id = (e ->> 'status')))
       and gammel.fritak_revisjon is distinct from (e ->> 'fritak_revisjon')::bigint then
      raise exception 'Kalenderen er endret av en annen siden den ble hentet. Hent den på nytt.'
        using errcode = 'PT409', detail = jsonb_build_object('endring', nr)::text;
    end if;
    if e ? 'fritak' then
      if (e -> 'fritak')::boolean
         and (personal.statusdef(personal.regler_for(m.fagmiljo_id, dag), e ->> 'status') ->> 'dutyExemption') is distinct from 'administrative' then
        raise exception 'Statusen kan ikke ha administrativt vaktfritak.'
          using errcode = '22023', detail = jsonb_build_object('endring', nr, 'medarbeider', m.id, 'dato', dag)::text;
      end if;
    end if;
    if egne then
      sperre := personal.egen_sperre(m, dag, gammel, e, meg, i_dag);
      if sperre is not null then
        raise exception '%', sperre using errcode = '42501', detail = jsonb_build_object('endring', nr, 'medarbeider', m.id, 'dato', dag)::text;
      end if;
    end if;
    if gammel.id is null
       or gammel.status_id is distinct from e ->> 'status'
       or gammel.fra_min is distinct from (e -> 'tid' ->> 'start')::smallint
       or gammel.til_min is distinct from (e -> 'tid' ->> 'end')::smallint
       or gammel.merknad is distinct from personal.merknad(e ->> 'merknad')
       or (e ? 'laast' and (e ->> 'laast')::boolean is distinct from gammel.laast) then
      endret := endret || jsonb_build_array(jsonb_build_object('medarbeider', m.id, 'dato', dag));
    end if;
  end loop;

  -- Kladdcellene i de cellene som endres for andre enn fritaket, går ut av kladden. Datoene er låst, så
  -- ingen andre legger til eller fjerner kladdceller der imens; kladden låses
  -- før radene og dørklokkene (låserekkefølgen øverst).
  if not egne then
    select c.kladd_id into k from personal.kladdceller c
    join jsonb_array_elements(endret) x on c.medarbeider_id = (x ->> 'medarbeider')::uuid and c.dato = (x ->> 'dato')::date
    where c.fagmiljo_id = personal_endre_kalender.fagmiljo
    limit 1;
    if k is not null then
      perform personal.las_kladd(personal_endre_kalender.fagmiljo);
      delete from personal.kladdceller c using jsonb_array_elements(endret) x
      where c.kladd_id = k and c.medarbeider_id = (x ->> 'medarbeider')::uuid and c.dato = (x ->> 'dato')::date;
      perform personal.etter_kladdendring(k);
    end if;
  end if;

  perform personal.skriv_kalender(personal_endre_kalender.fagmiljo, endringer);

  return jsonb_build_object('oppforinger', (
    select jsonb_agg(jsonb_build_object(
      'medarbeider', (x ->> 'medarbeider')::uuid,
      'dato', (x ->> 'dato')::date,
      'oppforing', (
        select personal.oppforing_json(o, personal.kan(r, 'manageExemption')) from personal.oppforinger o
        where o.medarbeider_id = (x ->> 'medarbeider')::uuid and o.dato = (x ->> 'dato')::date
      )
    ) order by n)
    from jsonb_array_elements(endringer) with ordinality y (x, n)
  ));
end;
$$;

comment on function public.personal_endre_kalender(uuid, jsonb) is
  'Endringer i personalkalenderen, kontrollert mot rollen, egne statuser, kalenderreglene, publisert omfang og revisjonene og lagret samlet (docs/personal-database.md).';

-- --- 5. Kommandoene for kladden -----------------------------------------------------

-- Formen på en kladdendring: cellen (`medarbeider`, `dato`), kladdcellens
-- revisjon (`revisjon`, null for en ny celle), og enten `fjern: true` (cellen
-- tas ut av kladden) eller den nye statusen som i kalenderen, uten fritak, med
-- den ordinære revisjonen til den operative cellen klienten så
-- (`erstatter_revisjon`, null for en tom celle).
create function personal.kladdform(e jsonb)
returns boolean
language plpgsql
immutable
set search_path = ''
as $$
begin
  if jsonb_typeof(e) is distinct from 'object' or not e ? 'revisjon'
     or (coalesce(jsonb_typeof(e -> 'revisjon'), 'null') <> 'null' and not personal.er_heltall(e -> 'revisjon')) then
    return false;
  end if;
  if e ? 'fjern' then
    return (e -> 'fjern') = 'true'::jsonb
      and not exists (select 1 from jsonb_object_keys(e) k where k not in ('medarbeider', 'dato', 'revisjon', 'fjern'))
      and personal.endringsform(jsonb_build_object('medarbeider', e -> 'medarbeider', 'dato', e -> 'dato', 'revisjon', null, 'status', null));
  end if;
  if not e ? 'erstatter_revisjon' or e ? 'fritak' or e ? 'fritak_revisjon'
     or (coalesce(jsonb_typeof(e -> 'erstatter_revisjon'), 'null') <> 'null' and not personal.er_heltall(e -> 'erstatter_revisjon')) then
    return false;
  end if;
  return personal.endringsform((e - 'erstatter_revisjon') || jsonb_build_object('revisjon', null));
end;
$$;

-- Kladden for den som redigerer kalenderen (`editCalendar`), med publisert
-- omfang og den siste publiseringen.
create function public.personal_kladd(fagmiljo uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform personal.krev_tilgang(personal_kladd.fagmiljo, 'editCalendar');
  return personal.kladd_json(personal_kladd.fagmiljo);
end;
$$;

comment on function public.personal_kladd(uuid) is
  'Vaktplankladden, publisert omfang og den siste publiseringen, for dem som redigerer personalkalenderen (docs/personal-database.md).';

-- Låsen en kladdendring uten `laast` beholder: den samme statusen beholder
-- låsen i cellen slik den ble vist (kladdcellen, eller den operative når
-- kladdcellen mangler eller er i konflikt); en ny status er ulåst
-- (`entryFromPlan`).
create function personal.beholdt_las(c personal.kladdceller, o personal.oppforinger, status text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select case
    when c.id is not null and not personal.i_konflikt(c) then c.laast and c.status_id is not distinct from status
    else coalesce(o.laast, false) and o.status_id is not distinct from status
  end
$$;

-- Endringer i kladden, samlet eller ikke i det hele tatt. Kladden opprettes
-- ved den første cellen og forsvinner når den siste tas ut. For hver celle:
-- kladdcellens revisjon (`PT409`), den operative cellen slik klienten så den
-- (`erstatter_revisjon`, `PT409`), ingen tidligere dag, og en publisert dag
-- bare når cellen alt er i kladden eller kladden har tillatelse i sitt
-- tidsrom. Kalenderreglene vurderes for planen slik den vises med kladden
-- (de operative cellene med kladdcellene som ikke er i konflikt), for hver
-- celle i endringen slik den nå vises, også når en kladdcelle tas ut og den
-- operative registreringen kommer tilbake. En celle som blir lik den
-- operative, tas ut av kladden. Uten `laast` beholder den samme statusen
-- låsen den hadde i cellen slik den ble vist (kladdcellen, ellers den
-- operative); en ny status er ulåst, som i kalenderen.
create function public.personal_endre_kladd(fagmiljo uuid, endringer jsonb)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  i_dag date;
  grense date;
  kladd personal.kladder;
  e jsonb;
  nr integer;
  m personal.medarbeidere;
  dag date;
  c personal.kladdceller;
  o personal.oppforinger;
  vist text[] := '{}';
  status text;
  brudd text[];
  overlegg jsonb;
begin
  perform personal.krev_skrivetilgang(personal_endre_kladd.fagmiljo, 'editCalendar');
  if jsonb_typeof(endringer) is distinct from 'array' or jsonb_array_length(endringer) not between 1 and 500 then
    raise exception 'Endringene må være en liste med 1–500 endringer.' using errcode = '22023';
  end if;
  for e, nr in select x, n from jsonb_array_elements(endringer) with ordinality y (x, n) loop
    if not personal.kladdform(e) then
      raise exception 'Endring % har feil form.', nr using errcode = '22023', detail = jsonb_build_object('endring', nr)::text;
    end if;
  end loop;
  if (select count(*) from jsonb_array_elements(endringer))
     <> (select count(distinct (x ->> 'medarbeider', x ->> 'dato')) from jsonb_array_elements(endringer) x) then
    raise exception 'Samme celle er med flere ganger.' using errcode = '22023';
  end if;

  perform personal.las_oppsett(personal_endre_kladd.fagmiljo);
  perform personal.las_dag(personal_endre_kladd.fagmiljo, s.d)
  from (select distinct (x ->> 'dato')::date as d from jsonb_array_elements(endringer) x order by 1) s;
  perform personal.las_kladd(personal_endre_kladd.fagmiljo);
  i_dag := personal.i_dag(personal_endre_kladd.fagmiljo);
  grense := personal.publisert_til(personal_endre_kladd.fagmiljo);
  select * into kladd from personal.kladder k where k.fagmiljo_id = personal_endre_kladd.fagmiljo;

  for e, nr in select x, n from jsonb_array_elements(endringer) with ordinality y (x, n) loop
    select * into m from personal.medarbeidere x
    where x.id = (e ->> 'medarbeider')::uuid and x.fagmiljo_id = personal_endre_kladd.fagmiljo;
    if not found then
      raise exception 'Ukjent medarbeider.' using errcode = '22023', detail = jsonb_build_object('endring', nr)::text;
    end if;
    dag := (e ->> 'dato')::date;
    select * into c from personal.kladdceller x where x.kladd_id = kladd.id and x.medarbeider_id = m.id and x.dato = dag;
    if (c.id is null) <> (coalesce(jsonb_typeof(e -> 'revisjon'), 'null') = 'null')
       or (c.id is not null and c.revisjon <> (e ->> 'revisjon')::bigint) then
      raise exception 'Kladden er endret av en annen siden den ble hentet. Hent den på nytt.'
        using errcode = 'PT409', detail = jsonb_build_object('endring', nr)::text;
    end if;
    if dag < i_dag then
      raise exception 'Kladden endrer ikke tidligere dager. Endre den tidligere dagen i kalenderen.'
        using errcode = '22023', detail = jsonb_build_object('endring', nr, 'medarbeider', m.id, 'dato', dag)::text;
    end if;
    select * into o from personal.oppforinger x where x.medarbeider_id = m.id and x.dato = dag;
    -- Det som vises i cellen før endringen: kladdcellen, eller den operative når den er i konflikt.
    vist := vist || case when c.id is not null and not personal.i_konflikt(c) then c.status_id else o.status_id end;
    continue when e ? 'fjern';
    if (o.id is null) <> (coalesce(jsonb_typeof(e -> 'erstatter_revisjon'), 'null') = 'null')
       or (o.id is not null and o.revisjon <> (e ->> 'erstatter_revisjon')::bigint) then
      raise exception 'Kalenderen er endret av en annen siden den ble hentet. Hent den på nytt.'
        using errcode = 'PT409', detail = jsonb_build_object('endring', nr)::text;
    end if;
    if dag <= grense and c.id is null and not (coalesce(kladd.tillat_publisert, false) and dag between kladd.fra and kladd.til) then
      raise exception '% % er i publisert plan, som kladden ikke har lov til å endre.', personal.medarbeidernavn(m), dag
        using errcode = '22023', detail = jsonb_build_object('endring', nr, 'medarbeider', m.id, 'dato', dag)::text;
    end if;
  end loop;

  if kladd.id is null then
    insert into personal.kladder (fagmiljo_id, fra, til, opprettet_av, endret_av)
    select personal_endre_kladd.fagmiljo, min((x ->> 'dato')::date), max((x ->> 'dato')::date), (select auth.uid()), (select auth.uid())
    from jsonb_array_elements(endringer) x
    returning * into kladd;
  end if;

  -- Cellene lagres, og en celle som blir lik den operative, tas ut.
  for e in select x from jsonb_array_elements(endringer) x order by (x ->> 'dato')::date, (x ->> 'medarbeider')::uuid loop
    dag := (e ->> 'dato')::date;
    if e ? 'fjern' then
      delete from personal.kladdceller x where x.kladd_id = kladd.id and x.medarbeider_id = (e ->> 'medarbeider')::uuid and x.dato = dag;
      continue;
    end if;
    select * into o from personal.oppforinger x where x.medarbeider_id = (e ->> 'medarbeider')::uuid and x.dato = dag;
    select * into c from personal.kladdceller x where x.kladd_id = kladd.id and x.medarbeider_id = (e ->> 'medarbeider')::uuid and x.dato = dag;
    insert into personal.kladdceller as x (kladd_id, fagmiljo_id, medarbeider_id, dato, status_id, fra_min, til_min, merknad, laast, erstatter)
    values (kladd.id, personal_endre_kladd.fagmiljo, (e ->> 'medarbeider')::uuid, dag, e ->> 'status',
      (e -> 'tid' ->> 'start')::smallint, (e -> 'tid' ->> 'end')::smallint, personal.merknad(e ->> 'merknad'),
      coalesce((e ->> 'laast')::boolean, personal.beholdt_las(c, o, e ->> 'status')),
      case when o.id is not null then personal.oppforing_json(o, false) end)
    on conflict (kladd_id, medarbeider_id, dato) do update set
      status_id = excluded.status_id, fra_min = excluded.fra_min, til_min = excluded.til_min, merknad = excluded.merknad,
      laast = excluded.laast, erstatter = excluded.erstatter, revisjon = nextval('personal.kladdrevisjoner')
    returning * into c;
    if personal.samme_innhold(c, o) then
      delete from personal.kladdceller x where x.id = c.id;
    end if;
  end loop;

  -- Reglene for planen slik den vises med kladden, med hele endringen: hver
  -- celle i endringen slik den nå vises. En celle som tas ut av kladden, viser
  -- den operative registreringen igjen, som vurderes som en ny status når den
  -- ikke var det som ble vist (en kladdcelle i konflikt kan alltid tas ut).
  for e, nr in select x, n from jsonb_array_elements(endringer) with ordinality y (x, n) loop
    select * into m from personal.medarbeidere x where x.id = (e ->> 'medarbeider')::uuid;
    dag := (e ->> 'dato')::date;
    if e ? 'fjern' then
      select * into o from personal.oppforinger x where x.medarbeider_id = m.id and x.dato = dag;
      status := o.status_id;
    else
      status := e ->> 'status';
    end if;
    continue when status is null;
    select coalesce(jsonb_agg(jsonb_build_object('medarbeider', x.medarbeider_id, 'dato', x.dato, 'status', x.status_id)), '[]'::jsonb)
    into overlegg
    from personal.kladdceller x where x.kladd_id = kladd.id and x.dato = dag and not personal.i_konflikt(x);
    brudd := case when e ? 'fjern'
      then personal.statusbrudd(m, dag, status, true, null, vist[nr] is not distinct from status, overlegg)
      else personal.statusbrudd(m, dag, status, personal.gyldig_tid(e -> 'tid'), e ->> 'merknad', vist[nr] is not distinct from status, overlegg) end;
    if cardinality(brudd) > 0 then
      raise exception '%', array_to_string(brudd, ' ')
        using errcode = '22023', detail = jsonb_build_object('endring', nr, 'medarbeider', m.id, 'dato', dag)::text;
    end if;
  end loop;

  perform personal.etter_kladdendring(kladd.id);
  return personal.kladd_json(personal_endre_kladd.fagmiljo);
end;
$$;

comment on function public.personal_endre_kladd(uuid, jsonb) is
  'Endringer i vaktplankladden, kontrollert mot revisjonene, publisert omfang og kalenderreglene og lagret samlet (docs/personal-database.md).';

-- «Avbryt»: forkaster kladden slik den ble hentet (`PT409` når den er endret
-- siden). Den operative planen står.
create function public.personal_avbryt_kladd(fagmiljo uuid, forventet_revisjon bigint)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  kladd personal.kladder;
begin
  perform personal.krev_skrivetilgang(personal_avbryt_kladd.fagmiljo, 'editCalendar');
  perform personal.las_oppsett(personal_avbryt_kladd.fagmiljo);
  perform personal.las_kladd(personal_avbryt_kladd.fagmiljo);
  select * into kladd from personal.kladder k where k.fagmiljo_id = personal_avbryt_kladd.fagmiljo;
  if kladd.id is null or kladd.revisjon is distinct from forventet_revisjon then
    raise exception 'Kladden er endret av en annen siden den ble hentet. Hent den på nytt.' using errcode = 'PT409';
  end if;
  delete from personal.kladder k where k.id = kladd.id;
  return personal.kladd_json(personal_avbryt_kladd.fagmiljo);
end;
$$;

comment on function public.personal_avbryt_kladd(uuid, bigint) is
  'Forkaster vaktplankladden; den operative planen står (docs/personal-database.md).';

-- «Publiser forslag»: kladden slik den ble hentet (`forventet_revisjon`) blir
-- operativ i én transaksjon, fra i dag (utløpte celler før i dag publiseres
-- ikke). Avvises i sin helhet ved en konflikt, en celle i publisert plan uten
-- tillatelse og en ugyldig kandidat (kalenderreglene), og med `PT428` og
-- antallet når de udekkede plassene i publiseringens tidsrom ikke er det som
-- ble bekreftet. Publisert omfang utvides til kladdens slutt.
create function public.personal_publiser_kladd(fagmiljo uuid, forventet_revisjon bigint, bekreftet_udekket integer)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  i_dag date;
  kladd personal.kladder;
  forrige date;
  fra date;
  til date;
  konflikter integer;
  publisert text;
  endringer jsonb;
  p bigint;
  udekket integer;
begin
  perform personal.krev_skrivetilgang(personal_publiser_kladd.fagmiljo, 'editCalendar');
  perform personal.las_oppsett(personal_publiser_kladd.fagmiljo);
  i_dag := personal.i_dag(personal_publiser_kladd.fagmiljo);
  select * into kladd from personal.kladder k where k.fagmiljo_id = personal_publiser_kladd.fagmiljo;
  if kladd.id is null or kladd.revisjon is distinct from forventet_revisjon then
    raise exception 'Kladden er endret av en annen siden den ble hentet. Hent den på nytt.' using errcode = 'PT409';
  end if;
  -- Datoene før kladden (låserekkefølgen), og så kladden på nytt.
  perform personal.las_dag(personal_publiser_kladd.fagmiljo, s.d)
  from (select distinct c.dato as d from personal.kladdceller c where c.kladd_id = kladd.id and c.dato >= i_dag order by 1) s;
  perform personal.las_kladd(personal_publiser_kladd.fagmiljo);
  select * into kladd from personal.kladder k where k.fagmiljo_id = personal_publiser_kladd.fagmiljo;
  if kladd.id is null or kladd.revisjon is distinct from forventet_revisjon then
    raise exception 'Kladden er endret av en annen siden den ble hentet. Hent den på nytt.' using errcode = 'PT409';
  end if;

  select count(*) into konflikter from personal.kladdceller c where c.kladd_id = kladd.id and c.dato >= i_dag and personal.i_konflikt(c);
  if konflikter > 0 then
    raise exception '% i kladden er i konflikt med endringer i kalenderen. Oppdater forslaget eller fjern konfliktene før publisering.',
      case when konflikter = 1 then '1 vakt' else konflikter || ' vakter' end
      using errcode = '22023', detail = jsonb_build_object('konflikter', konflikter)::text;
  end if;

  insert into personal.vaktplaner (fagmiljo_id) values (personal_publiser_kladd.fagmiljo) on conflict do nothing;
  select v.publisert_til into forrige from personal.vaktplaner v where v.fagmiljo_id = personal_publiser_kladd.fagmiljo for update;

  -- Cellene som endrer noe, fra i dag.
  select coalesce(jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
      'medarbeider', c.medarbeider_id,
      'dato', c.dato,
      'status', c.status_id,
      'tid', case when c.fra_min is not null then jsonb_build_object('start', c.fra_min, 'end', c.til_min) end,
      'merknad', c.merknad
    )) || jsonb_build_object('status', c.status_id) || case when c.status_id is not null then jsonb_build_object('laast', c.laast) else '{}'::jsonb end
    order by c.dato, c.medarbeider_id), '[]'::jsonb),
    string_agg(case when c.dato <= forrige and not kladd.tillat_publisert
      then format('%s %s er i publisert plan, som kladden ikke har lov til å endre.', personal.medarbeidernavn(m), c.dato) end, ' ')
  into endringer, publisert
  from personal.kladdceller c
  join personal.medarbeidere m on m.id = c.medarbeider_id
  left join personal.oppforinger o on o.medarbeider_id = c.medarbeider_id and o.dato = c.dato
  where c.kladd_id = kladd.id and c.dato >= i_dag and not personal.samme_innhold(c, o);
  if publisert is not null then
    raise exception 'Forslaget kan ikke publiseres: %', publisert using errcode = '22023';
  end if;

  fra := greatest(i_dag, least(kladd.fra, coalesce(forrige + 1, kladd.fra)));
  til := greatest(forrige, kladd.til);
  update personal.vaktplaner v set publisert_til = til where v.fagmiljo_id = personal_publiser_kladd.fagmiljo and v.publisert_til is distinct from til;

  insert into personal.publiseringer (fagmiljo_id, aktor, fra, til, forrige_publisert_til, publisert_til)
  values (personal_publiser_kladd.fagmiljo, (select auth.uid()), fra, til, forrige, til)
  returning id into p;
  insert into personal.publiseringsceller (publisering_id, medarbeider_id, dato, foer)
  select p, (x ->> 'medarbeider')::uuid, (x ->> 'dato')::date, personal.loggrad(o)
  from jsonb_array_elements(endringer) x
  left join personal.oppforinger o on o.medarbeider_id = (x ->> 'medarbeider')::uuid and o.dato = (x ->> 'dato')::date;

  begin
    perform personal.skriv_kalender(personal_publiser_kladd.fagmiljo, endringer);
  exception when sqlstate '22023' then
    raise exception 'Forslaget kan ikke publiseres: %', sqlerrm using errcode = '22023';
  end;

  update personal.publiseringsceller pc set
    etter = personal.loggrad(o), etter_id = o.id, etter_revisjon = o.revisjon, etter_fritak_revisjon = o.fritak_revisjon
  from personal.oppforinger o
  where pc.publisering_id = p and o.medarbeider_id = pc.medarbeider_id and o.dato = pc.dato;

  udekket := case when fra <= til then personal.udekket(personal_publiser_kladd.fagmiljo, fra, til) else 0 end;
  if udekket is distinct from bekreftet_udekket then
    raise exception '%', case when udekket = 1 then '1 plass er udekket.' else udekket || ' plasser er udekket.' end
      || ' Bekreft at forslaget publiseres med dem.'
      using errcode = 'PT428', detail = jsonb_build_object('udekket', udekket)::text;
  end if;

  delete from personal.kladder k where k.id = kladd.id;
  return personal.kladd_json(personal_publiser_kladd.fagmiljo);
end;
$$;

comment on function public.personal_publiser_kladd(uuid, bigint, integer) is
  'Publiserer vaktplankladden i én transaksjon og utvider publisert omfang; udekkede plasser må bekreftes (docs/personal-database.md).';

-- «Trekk tilbake siste publisering»: bare den siste, ikke alt trukket
-- tilbake, de første 24 timene etter serverens tidspunkt. Cellene fra i dag
-- gjenopprettes slik de var før publiseringen, også fritaket; passerte dager
-- står. Avvises i sin helhet når en av cellene er endret siden (også bare
-- fritaket). Årsaken nevner antallet, statusen og datoen bare for dem som har
-- myndighet over vaktfritak; andre får den samme korte årsaken uansett hva
-- som er endret, så en endring av et skjermet fritak ikke kan knyttes til en
-- celle (`endretEtterPublisering`). Avvises også når en nyere vakt ville stått
-- etter den nye publiseringsgrensen, og når den gjenopprettede planen bryter
-- kalenderreglene. Publiseringen blir kladd igjen når ingen kladd finnes.
create function public.personal_trekk_tilbake(fagmiljo uuid, publisering bigint)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  frist constant text := 'Bare siste publisering kan trekkes tilbake, og bare de første 24 timene.';
  i_dag date;
  pub personal.publiseringer;
  siste bigint;
  ny_grense date;
  endret text[];
  nyere text[];
  endringer jsonb;
  k uuid;
  r constant text := personal.krev_skrivetilgang(personal_trekk_tilbake.fagmiljo, 'editCalendar');
begin
  perform personal.las_oppsett(personal_trekk_tilbake.fagmiljo);
  i_dag := personal.i_dag(personal_trekk_tilbake.fagmiljo);
  perform personal.las_dag(personal_trekk_tilbake.fagmiljo, s.d)
  from (
    select distinct pc.dato as d from personal.publiseringsceller pc
    join personal.publiseringer x on x.id = pc.publisering_id
    where x.id = personal_trekk_tilbake.publisering and x.fagmiljo_id = personal_trekk_tilbake.fagmiljo and pc.dato >= i_dag
    order by 1
  ) s;
  perform personal.las_kladd(personal_trekk_tilbake.fagmiljo);
  perform 1 from personal.vaktplaner v where v.fagmiljo_id = personal_trekk_tilbake.fagmiljo for update;

  select * into pub from personal.publiseringer x where x.id = personal_trekk_tilbake.publisering and x.fagmiljo_id = personal_trekk_tilbake.fagmiljo;
  select max(x.id) into siste from personal.publiseringer x where x.fagmiljo_id = personal_trekk_tilbake.fagmiljo;
  if pub.id is null or pub.id <> siste or pub.trukket_tilbake_kl is not null or now() >= pub.kl + interval '24 hours' then
    raise exception '%', frist using errcode = '22023';
  end if;

  -- Ingen av cellene fra i dag er endret siden publiseringen.
  select array_agg(format('%s %s', coalesce(personal.statusdef(personal.regler_for(pub.fagmiljo_id, pc.dato), coalesce(pc.etter, pc.foer) ->> 'status') ->> 'name', 'vakt'), pc.dato)
    order by pc.dato, pc.medarbeider_id)
  into endret
  from personal.publiseringsceller pc
  left join personal.oppforinger o on o.medarbeider_id = pc.medarbeider_id and o.dato = pc.dato
  where pc.publisering_id = pub.id and pc.dato >= i_dag
    and (o.id, o.revisjon, o.fritak_revisjon) is distinct from (pc.etter_id, pc.etter_revisjon, pc.etter_fritak_revisjon);
  if endret is not null and not personal.kan(r, 'manageExemption') then
    raise exception 'Publiseringen kan ikke trekkes tilbake fordi kalenderen er endret etter publiseringen. Rett vaktene manuelt.'
      using errcode = '22023';
  end if;
  if endret is not null then
    raise exception 'Publiseringen kan ikke trekkes tilbake fordi % er endret etter publiseringen (%). Rett vaktene manuelt.',
      case when cardinality(endret) = 1 then '1 vakt' else cardinality(endret) || ' vakter' end,
      array_to_string(endret[1:3], ', ') || case when cardinality(endret) > 3 then ' …' else '' end
      using errcode = '22023';
  end if;

  ny_grense := least(greatest(pub.forrige_publisert_til, i_dag - 1), pub.publisert_til);
  update personal.vaktplaner v set publisert_til = ny_grense
  where v.fagmiljo_id = pub.fagmiljo_id and v.publisert_til is distinct from ny_grense;

  select coalesce(jsonb_agg(coalesce(pc.foer, '{}'::jsonb) || jsonb_build_object('medarbeider', pc.medarbeider_id, 'dato', pc.dato, 'status', pc.foer ->> 'status')
      || case when pc.foer is not null then jsonb_build_object('laast', coalesce((pc.foer ->> 'laast')::boolean, false), 'fritak', coalesce((pc.foer ->> 'fritak')::boolean, false)) else '{}'::jsonb end
    order by pc.dato, pc.medarbeider_id), '[]'::jsonb)
  into endringer
  from personal.publiseringsceller pc where pc.publisering_id = pub.id and pc.dato >= i_dag;

  begin
    perform personal.skriv_kalender(pub.fagmiljo_id, endringer);
  exception when sqlstate '22023' then
    raise exception 'Publiseringen kan ikke trekkes tilbake: % Rett vaktene manuelt. Ingenting er endret.', sqlerrm using errcode = '22023';
  end;

  -- Ingen nyere vakt etter den nye grensen (den ville vært en upublisert vakt i den operative planen).
  select array_agg(format('%s %s, %s', personal.statusdef(personal.regler_for(o.fagmiljo_id, o.dato), o.status_id) ->> 'name', o.dato, personal.medarbeidernavn(m))
    order by o.dato, o.medarbeider_id)
  into nyere
  from personal.oppforinger o join personal.medarbeidere m on m.id = o.medarbeider_id
  where o.fagmiljo_id = pub.fagmiljo_id and o.dato >= i_dag and (ny_grense is null or o.dato > ny_grense)
    and personal.fordeles(personal.regler_for(o.fagmiljo_id, o.dato), o.status_id);
  if nyere is not null then
    raise exception 'Publiseringen kan ikke trekkes tilbake: % er lagt inn etter publiseringen. Rett vaktene manuelt. Ingenting er endret.',
      array_to_string(nyere[1:3], '; ') || case when cardinality(nyere) > 3 then ' …' else '' end
      using errcode = '22023';
  end if;

  update personal.publiseringer x set trukket_tilbake_kl = now(), trukket_av = (select auth.uid()) where x.id = pub.id;

  -- Det tilbaketrukne forslaget blir kladd igjen når det ikke finnes en annen kladd.
  if not exists (select 1 from personal.kladder x where x.fagmiljo_id = pub.fagmiljo_id) then
    with celler as (
      select pc.* from personal.publiseringsceller pc
      where pc.publisering_id = pub.id and pc.dato >= i_dag and (pc.foer - 'fritak') is distinct from (pc.etter - 'fritak')
    )
    insert into personal.kladder (fagmiljo_id, fra, til, tillat_publisert, opprettet_av, endret_av)
    select pub.fagmiljo_id, min(c.dato), max(c.dato), coalesce(bool_or(c.dato <= ny_grense), false), (select auth.uid()), (select auth.uid())
    from celler c
    having count(*) > 0
    returning id into k;
    if k is not null then
      insert into personal.kladdceller (kladd_id, fagmiljo_id, medarbeider_id, dato, status_id, fra_min, til_min, merknad, laast, erstatter)
      select k, pub.fagmiljo_id, pc.medarbeider_id, pc.dato, pc.etter ->> 'status',
        (pc.etter -> 'tid' ->> 'start')::smallint, (pc.etter -> 'tid' ->> 'end')::smallint, pc.etter ->> 'merknad',
        coalesce((pc.etter ->> 'laast')::boolean, false),
        case when o.id is not null then personal.oppforing_json(o, false) end
      from personal.publiseringsceller pc
      left join personal.oppforinger o on o.medarbeider_id = pc.medarbeider_id and o.dato = pc.dato
      where pc.publisering_id = pub.id and pc.dato >= i_dag and (pc.foer - 'fritak') is distinct from (pc.etter - 'fritak');
    end if;
  end if;

  return personal.kladd_json(personal_trekk_tilbake.fagmiljo);
end;
$$;

comment on function public.personal_trekk_tilbake(uuid, bigint) is
  'Trekker tilbake den siste publiseringen av vaktplankladden de første 24 timene, når ingenting er endret siden (docs/personal-database.md).';

-- --- 6. Grunnlaget -------------------------------------------------------------------

-- Som før (`20261128080000_personal_ny_medarbeider.sql`), med publisert omfang
-- (`publisertTil`), som alle rollene trenger for å skille udekket fra
-- upublisert.
create or replace function public.personal_grunnlag(fagmiljo uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  r text;
  aktor constant uuid := (select auth.uid());
begin
  r := personal.krev_tilgang(personal_grunnlag.fagmiljo, 'view');
  return jsonb_build_object(
    'rolle', r,
    'i_dag', personal.i_dag(personal_grunnlag.fagmiljo),
    'publisertTil', personal.publisert_til(personal_grunnlag.fagmiljo),
    'enhet', personal.enhet(personal_grunnlag.fagmiljo),
    'testmiljo', (select f.testmiljo from public.fagmiljoer f where f.id = personal_grunnlag.fagmiljo),
    'meg', personal.meg(personal_grunnlag.fagmiljo, aktor),
    'simulering', personal.vis_som_json(personal_grunnlag.fagmiljo, aktor),
    'regelsett', coalesce((
      select jsonb_agg(personal.regelsett(o) order by o.versjon)
      from personal.oppsett o where o.fagmiljo_id = personal_grunnlag.fagmiljo
    ), '[]'::jsonb),
    'kategorier', coalesce((
      select jsonb_agg(jsonb_build_object('id', s.id, 'name', s.navn, 'short', s.navn) order by k.rekkefolge, s.rekkefolge, s.navn)
      from public.stillinger s join public.stillingskategorier k on k.id = s.kategori_id
    ), '[]'::jsonb),
    'medarbeidere', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', m.id,
        'navn', coalesce(m.syntetisk_navn, nullif(btrim(concat_ws(' ', p.first_name, p.last_name)), ''), p.username),
        'stilling', case when m.syntetisk_navn is not null then m.syntetisk_stilling_id else p.stilling_id end,
        'syntetisk', m.syntetisk_navn is not null,
        'aktiv_fra', m.aktiv_fra,
        'aktiv_til', m.aktiv_til,
        'perioder', personal.perioder_json(m),
        'revisjon', m.revisjon,
        'vaktandel', coalesce((select v.plan from personal.vaktandeler v where v.medarbeider_id = m.id), '{"ordinary": [], "temporary": []}'::jsonb)
      ) || case when personal.kan(r, 'editCalendar') then jsonb_build_object('kvalifikasjoner', coalesce((
        select jsonb_agg(jsonb_build_object('status', k.status_id, 'fra', k.fra, 'til', k.til) order by k.status_id, k.fra)
        from personal.kvalifikasjoner k where k.medarbeider_id = m.id
      ), '[]'::jsonb), 'ny', personal.er_ny(m)) else '{}'::jsonb end
      order by coalesce(m.syntetisk_navn, p.first_name || ' ' || p.last_name), m.id)
      from personal.medarbeidere m
      left join public.profiles p on p.id = m.bruker_id
      where m.fagmiljo_id = personal_grunnlag.fagmiljo
    ), '[]'::jsonb),
    'vaktplanansvarlige', coalesce((
      select jsonb_agg(jsonb_build_object(
        'bruker', v.bruker_id,
        'navn', coalesce(nullif(btrim(concat_ws(' ', p.first_name, p.last_name)), ''), p.username),
        'fra', v.fra
      ) order by p.first_name, p.last_name, v.bruker_id)
      from personal.vaktplanansvarlige v
      join public.profiles p on p.id = v.bruker_id
      where v.fagmiljo_id = personal_grunnlag.fagmiljo and v.til is null
        and personal.er_vaktplanansvarlig(v.fagmiljo_id, v.bruker_id)
        and personal.reell_rolle(v.fagmiljo_id, v.bruker_id) is not null
    ), '[]'::jsonb)
  );
end;
$$;

-- --- 7. Publisert omfang for kalenderne som finnes ---------------------------------

-- Den siste datoen med en fordelt vakt i den operative planen, så ingenting
-- endrer synlighet; uten vakter ingen (blanke ark). I dag bare Sandkasse, med
-- syntetiske medarbeidere.
insert into personal.vaktplaner (fagmiljo_id, publisert_til)
select o.fagmiljo_id, max(o.dato)
from personal.oppforinger o
where personal.fordeles(personal.regler_for(o.fagmiljo_id, o.dato), o.status_id)
group by o.fagmiljo_id;

-- --- Rettighetene -----------------------------------------------------------------

revoke all on all tables in schema personal from public, anon, authenticated, service_role;
revoke all on all sequences in schema personal from public, anon, authenticated, service_role;
revoke all on all functions in schema personal from public, anon, authenticated, service_role;

do $$
declare
  f text;
begin
  foreach f in array array[
    'public.personal_endre_kalender(uuid, jsonb)',
    'public.personal_grunnlag(uuid)',
    'public.personal_kladd(uuid)',
    'public.personal_endre_kladd(uuid, jsonb)',
    'public.personal_avbryt_kladd(uuid, bigint)',
    'public.personal_publiser_kladd(uuid, bigint, integer)',
    'public.personal_trekk_tilbake(uuid, bigint)',
    'public.mine_personalfagmiljoer(text)'
  ] loop
    execute format('revoke all on function %s from public, anon, authenticated, service_role', f);
    execute format('grant execute on function %s to authenticated', f);
  end loop;
end;
$$;
