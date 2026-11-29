-- Personalkalenderen P4c, serverdelen av det automatiske forslaget (#633,
-- docs/personal.md §8.7, docs/personal-database.md «Forslaget»,
-- personal-design.md §5, B19, A-PUB-03).
--
-- Fordelingen kjøres på serveren (`api/personal-fordeling`), fordi den leser
-- vaktfritaket, som vaktplanansvarlig ikke skal se (A-FRI-04). Endepunktet
-- kontrollerer innloggingen med brukerens eget token og bruker så
-- tjenesterollen mot funksjonene her, som tar brukeren med og kontrollerer
-- rollen på nytt som om brukeren kalte selv (`personal.som_bruker`):
--
-- 1. **Grunnlaget** (`personal.forslagsgrunnlag`): alt et forslag bygger på i
--    et tidsrom, som deterministisk JSON. Oppsettet, medarbeiderne med
--    kvalifikasjoner, perioder, vaktandel og stilling per dag (#602), dagen i
--    dag og registreringene med fritak. **Avtrykket** er md5 av det.
-- 2. **Lesingen** (`public.personal_fordelingsgrunnlag`, bare tjenesterollen):
--    grunnlaget, avtrykket, rollen og kladden.
-- 3. **Lagringen** (`public.personal_lagre_forslag`, bare tjenesterollen):
--    endringene legges i kladden med de vanlige kontrollene (kjernen i
--    `personal_endre_kladd`, nå `personal.endre_kladd`), og forslaget lagres
--    på kladden med avtrykket.
--    Avvises (`PT409`) når kladden er endret siden brukeren så den (revisjonen
--    kommer fra nettleseren) eller grunnlaget er endret siden lesingen. Gir
--    også rollen slik den er ved lagringen, så svaret med forslaget filtreres
--    etter den og ikke etter rollen før beregningen (K-DAT-1, K-TIL-7).
-- 4. **Foreldelsen**: kladden viser om grunnlaget er endret siden forslaget
--    ble laget (`foreldet`), og publiseringen avviser et foreldet forslag
--    (A-PUB-03), så det må oppdateres før det publiseres.
--
-- Låserekkefølgen er som før: tilgangen, oppsettet, datoene sortert, kladden.
-- Lagringen av et forslag og publiseringen av en kladd med forslag tar
-- oppsettet eksklusivt, så ingenting i grunnlaget kan endres i fagmiljøet
-- mellom kontrollen av avtrykket og slutten av transaksjonen: alt som endrer
-- grunnlaget, tar oppsettet delt (kalenderen, fritaket, medarbeiderne,
-- kvalifikasjonene og oppsettet selv), og en ny stilling gjør det også
-- (`personal.las_for_stilling`). Andre fagmiljøer venter ikke.
--
-- Et forslag uten endringer står i kladden med tidsrommet og vurderingen
-- (`personal.etter_kladdendring`), så de udekkede plassene kan bekreftes og
-- publiseres. Et nytt forslag på en kladd må dekke hele kladden fra i dag og
-- beholde tillatelsen til å endre publisert plan, så hele kladden er vurdert
-- på grunnlaget i avtrykket og tillatelsen aldri utvides til dager som ikke
-- er valgt (B19). Av samme grunn kan en manuell endring ikke gjøre en kladd
-- med forslag lengre enn et forslag kan være, eller utvide en kladd med
-- tillatelsen over publiserte dager (`personal.etter_kladdendring`).
--
-- Ingen personalopplysninger: forslaget har bare perioden, modusen og
-- notatene fra fordelingen, og grunnlaget leses bare av tjenesterollen.
--
-- Tilbakeføring: en ny migrasjon som fjerner utløseren på
-- `intern.stillingshistorikk`, funksjonene her og kolonnene `forslag` og
-- `forslag_avtrykk`, og legger `personal.kladd_json`,
-- `public.personal_endre_kladd` og `public.personal_publiser_kladd` tilbake
-- slik de var (20261129080000), og `personal.etter_kladdendring` slik den var
-- (20261129100000).

-- --- 1. Forslaget på kladden ----------------------------------------------------------

alter table personal.kladder
  add column forslag jsonb,
  add column forslag_avtrykk text,
  add constraint kladder_forslag check (
    (forslag is null) = (forslag_avtrykk is null)
    and (forslag is null or (
      jsonb_typeof(forslag) = 'object'
      and jsonb_typeof(forslag -> 'request') = 'object'
      and (forslag ->> 'grunnlagFra') ~ '^\d{4}-\d{2}-\d{2}$'
      and (forslag ->> 'grunnlagTil') ~ '^\d{4}-\d{2}-\d{2}$'
      and pg_column_size(forslag) <= 16384
    ))
    and (forslag_avtrykk is null or forslag_avtrykk ~ '^[0-9a-f]{32}$')
  );

comment on column personal.kladder.forslag is
  'Det automatiske forslaget kladden kommer fra: perioden og modusen (`request`), notatene, når det ble laget og tidsrommet grunnlaget ble lest for (docs/personal-database.md).';
comment on column personal.kladder.forslag_avtrykk is
  'md5 av `personal.forslagsgrunnlag` da forslaget ble laget; et annet avtrykk nå betyr at forslaget er foreldet (A-PUB-03).';

-- --- 2. Brukeren tjenesterollen kaller for ---------------------------------------------

-- Gjør resten av transaksjonen til et kall fra `bruker`, så de vanlige
-- kontrollene (`auth.uid()`) gjelder. Bare for funksjonene tjenesterollen
-- kaller her.
create function personal.som_bruker(bruker uuid)
returns void
language plpgsql
set search_path = ''
as $$
begin
  if bruker is null then
    raise exception 'Brukeren mangler.' using errcode = '22023';
  end if;
  perform set_config('request.jwt.claims', jsonb_build_object('sub', bruker, 'role', 'authenticated')::text, true);
end;
$$;

revoke all on function personal.som_bruker(uuid) from public, anon, authenticated, service_role;

-- --- 3. Grunnlaget og avtrykket --------------------------------------------------------

-- Alt et forslag for tidsrommet bygger på, som den innloggede (med
-- `editCalendar`) ser grunnlaget, men uten det som avhenger av hvem som
-- spør, og med fritaket på registreringene. Publisert omfang er med: det
-- avgjør hvilke dager fordelingen kan endre, og en tilbaketrekking kan endre
-- det uten at registreringene i tidsrommet endres.
create function personal.forslagsgrunnlag(fagmiljo uuid, fra date, til date)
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
    'grunnlag', public.personal_grunnlag(forslagsgrunnlag.fagmiljo)
      - array['rolle', 'meg', 'simulering', 'vaktplanansvarlige', 'testmiljo'],
    'fra', forslagsgrunnlag.fra,
    'til', forslagsgrunnlag.til,
    'stillinger', coalesce((
      select jsonb_agg(jsonb_build_object('medarbeider', m.id, 'fra', s.fra, 'til', s.til, 'stilling', s.stilling_id)
        -- En stilling som er fjernet fra lista, står med navnet, så tidligere vekter står (#602).
        || case when s.fjernet then jsonb_build_object('fjernet', s.stilling) else '{}'::jsonb end
        order by m.id, s.fra)
      from personal.medarbeidere m
      join intern.stillingsperioder(
        array(select x.bruker_id from personal.medarbeidere x
              where x.fagmiljo_id = forslagsgrunnlag.fagmiljo and x.syntetisk_navn is null and x.bruker_id is not null),
        forslagsgrunnlag.fra, forslagsgrunnlag.til
      ) s on s.bruker_id = m.bruker_id
      where m.fagmiljo_id = forslagsgrunnlag.fagmiljo and m.syntetisk_navn is null
    ), '[]'::jsonb),
    'oppforinger', coalesce((
      select jsonb_agg(personal.oppforing_json(o, true) order by o.dato, o.medarbeider_id)
      from personal.oppforinger o
      where o.fagmiljo_id = forslagsgrunnlag.fagmiljo and o.dato between forslagsgrunnlag.fra and forslagsgrunnlag.til
    ), '[]'::jsonb)
  );
end;
$$;

revoke all on function personal.forslagsgrunnlag(uuid, date, date) from public, anon, authenticated, service_role;

create function personal.avtrykk(grunnlag jsonb)
returns text
language sql
immutable
set search_path = ''
as $$
  select md5(avtrykk.grunnlag::text)
$$;

revoke all on function personal.avtrykk(jsonb) from public, anon, authenticated, service_role;

-- Er grunnlaget for kladdens forslag endret siden forslaget ble laget? Null
-- uten forslag.
create function personal.forslag_foreldet(k personal.kladder)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select case when k.forslag_avtrykk is null then null
    else personal.avtrykk(personal.forslagsgrunnlag(k.fagmiljo_id, (k.forslag ->> 'grunnlagFra')::date, (k.forslag ->> 'grunnlagTil')::date))
      is distinct from k.forslag_avtrykk end
$$;

revoke all on function personal.forslag_foreldet(personal.kladder) from public, anon, authenticated, service_role;

-- --- 4. Kladden med forslaget -----------------------------------------------------------

create or replace function personal.kladd_json(fagmiljo uuid)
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
      ) || case when k.forslag is null then '{}'::jsonb else jsonb_build_object('forslag', jsonb_build_object(
        'request', k.forslag -> 'request',
        'notater', coalesce(k.forslag -> 'notater', '[]'::jsonb),
        'laget', k.forslag -> 'laget',
        'foreldet', personal.forslag_foreldet(k)
      )) end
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

-- --- 5. Lesingen for fordelingen -------------------------------------------------------------

-- Grunnlaget for et forslag, for endepunktet: bare tjenesterollen, for en
-- bruker som redigerer kalenderen. Svaret har fritaket og forlater aldri
-- serveren; nettleseren får bare forslaget etter lesemodellen.
create function public.personal_fordelingsgrunnlag(fagmiljo uuid, bruker uuid, fra date, til date)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  r text;
  g jsonb;
begin
  perform personal.som_bruker(bruker);
  r := personal.krev_tilgang(personal_fordelingsgrunnlag.fagmiljo, 'editCalendar');
  g := personal.forslagsgrunnlag(personal_fordelingsgrunnlag.fagmiljo, personal_fordelingsgrunnlag.fra, personal_fordelingsgrunnlag.til);
  return jsonb_build_object(
    'rolle', r,
    'publisertTil', personal.publisert_til(personal_fordelingsgrunnlag.fagmiljo),
    'forslagsgrunnlag', g,
    'avtrykk', personal.avtrykk(g)
  ) || personal.kladd_json(personal_fordelingsgrunnlag.fagmiljo) - 'publisertTil';
end;
$$;

comment on function public.personal_fordelingsgrunnlag(uuid, uuid, date, date) is
  'Grunnlaget for et automatisk forslag med fritaket, avtrykket og kladden, for serverendepunktet (bare tjenesterollen; docs/personal-database.md).';

-- --- 6. Endringen av kladden, delt -------------------------------------------------------

-- Kjernen i `personal_endre_kladd` (20261129080000), uendret, men uten
-- tilgangskontrollen og avslutningen, og med høyst `maks` endringer: den
-- brukes både av nettleserens kommando (500) og av lagringen av et forslag
-- (5000), som må legge hele forslaget i kladden i ett, så reglene vurderes
-- med hele dagen og kladden ikke forsvinner underveis. Gir kladdens id.
-- `fordeling.test.ts` holder den lik kommandoen i 20261129080000.
create function personal.endre_kladd(fagmiljo uuid, endringer jsonb, maks integer)
returns uuid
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
  if jsonb_typeof(endringer) is distinct from 'array' or jsonb_array_length(endringer) not between 1 and endre_kladd.maks then
    raise exception 'Endringene må være en liste med 1–% endringer.', endre_kladd.maks using errcode = '22023';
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

  perform personal.las_oppsett(endre_kladd.fagmiljo);
  perform personal.las_dag(endre_kladd.fagmiljo, s.d)
  from (select distinct (x ->> 'dato')::date as d from jsonb_array_elements(endringer) x order by 1) s;
  perform personal.las_kladd(endre_kladd.fagmiljo);
  i_dag := personal.i_dag(endre_kladd.fagmiljo);
  grense := personal.publisert_til(endre_kladd.fagmiljo);
  select * into kladd from personal.kladder k where k.fagmiljo_id = endre_kladd.fagmiljo;

  for e, nr in select x, n from jsonb_array_elements(endringer) with ordinality y (x, n) loop
    select * into m from personal.medarbeidere x
    where x.id = (e ->> 'medarbeider')::uuid and x.fagmiljo_id = endre_kladd.fagmiljo;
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
    select endre_kladd.fagmiljo, min((x ->> 'dato')::date), max((x ->> 'dato')::date), (select auth.uid()), (select auth.uid())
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
    values (kladd.id, endre_kladd.fagmiljo, (e ->> 'medarbeider')::uuid, dag, e ->> 'status',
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

  return kladd.id;
end;
$$;

revoke all on function personal.endre_kladd(uuid, jsonb, integer) from public, anon, authenticated, service_role;

create or replace function public.personal_endre_kladd(fagmiljo uuid, endringer jsonb)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
begin
  perform personal.krev_skrivetilgang(personal_endre_kladd.fagmiljo, 'editCalendar');
  perform personal.etter_kladdendring(personal.endre_kladd(personal_endre_kladd.fagmiljo, personal_endre_kladd.endringer, 500));
  return personal.kladd_json(personal_endre_kladd.fagmiljo);
end;
$$;

-- --- 7. Lagringen av forslaget -------------------------------------------------------------

-- Legger forslagets endringer i kladden og lagrer forslaget på den, som
-- `bruker`. `forventet_revisjon` er kladdens revisjon slik brukeren så den
-- (null uten kladd), `avtrykk` grunnlagets. `endringer` er kladdendringer som
-- i `personal_endre_kladd` (kan være tom). `forslag` har `request` (perioden,
-- modusen og tillatelsen), `notater` og tidsrommet grunnlaget ble lest for
-- (`grunnlagFra`, `grunnlagTil`). Kladden dekker perioden fra i dag, og
-- tillatelsen til å endre publisert plan følger med før endringene vurderes.
-- Oppsettet låses eksklusivt, så grunnlaget står til lagringen er ferdig. På
-- en kladd må forslaget dekke hele kladden fra i dag og beholde tillatelsen
-- (`22023`), som `nyttForslagHinder` i domenet. Gir kladden og rollen.
create function public.personal_lagre_forslag(
  fagmiljo uuid, bruker uuid, forventet_revisjon bigint, endringer jsonb, forslag jsonb, avtrykk text
)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  f constant uuid := personal_lagre_forslag.fagmiljo;
  e constant jsonb := personal_lagre_forslag.endringer;
  inn constant jsonb := personal_lagre_forslag.forslag;
  periode_fra date;
  periode_til date;
  tillat boolean;
  kladd personal.kladder;
  start date;
  rolle text;
begin
  perform personal.som_bruker(personal_lagre_forslag.bruker);
  -- Rollen står til lagringen er ferdig (tilgangslåsen); svaret til nettleseren filtreres etter den.
  rolle := personal.krev_skrivetilgang(f, 'editCalendar');
  if jsonb_typeof(e) is distinct from 'array' then
    raise exception 'Endringene må være en liste.' using errcode = '22023';
  end if;
  if jsonb_typeof(inn) is distinct from 'object' or jsonb_typeof(inn -> 'request') is distinct from 'object'
     or coalesce(inn -> 'request' ->> 'from', '') !~ '^\d{4}-\d{2}-\d{2}$' or coalesce(inn -> 'request' ->> 'to', '') !~ '^\d{4}-\d{2}-\d{2}$'
     or coalesce(inn -> 'request' ->> 'mode', '') not in ('repair', 'new')
     or coalesce(jsonb_typeof(inn -> 'request' -> 'allowPublished'), 'boolean') <> 'boolean'
     or coalesce(inn ->> 'grunnlagFra', '') !~ '^\d{4}-\d{2}-\d{2}$' or coalesce(inn ->> 'grunnlagTil', '') !~ '^\d{4}-\d{2}-\d{2}$'
     or coalesce(jsonb_typeof(inn -> 'notater'), 'array') <> 'array'
     or coalesce(personal_lagre_forslag.avtrykk, '') !~ '^[0-9a-f]{32}$' then
    raise exception 'Forslaget har feil form.' using errcode = '22023';
  end if;

  perform personal.las_oppsett(f, eksklusiv => true);
  perform personal.las_dag(f, s.d)
  from (select distinct (x ->> 'dato')::date as d from jsonb_array_elements(e) x order by 1) s;
  perform personal.las_kladd(f);

  select * into kladd from personal.kladder k where k.fagmiljo_id = f;
  if kladd.revisjon is distinct from personal_lagre_forslag.forventet_revisjon then
    raise exception 'Kladden er endret mens forslaget ble laget. Lag forslaget på nytt.' using errcode = 'PT409';
  end if;
  if personal.avtrykk(personal.forslagsgrunnlag(f, (inn ->> 'grunnlagFra')::date, (inn ->> 'grunnlagTil')::date))
     is distinct from personal_lagre_forslag.avtrykk then
    raise exception 'Kalenderen er endret mens forslaget ble laget. Lag forslaget på nytt.' using errcode = 'PT409';
  end if;

  periode_fra := greatest(personal.i_dag(f), (inn -> 'request' ->> 'from')::date);
  periode_til := (inn -> 'request' ->> 'to')::date;
  tillat := coalesce((inn -> 'request' ->> 'allowPublished')::boolean, false);
  if periode_til < periode_fra then
    raise exception 'Perioden er passert.' using errcode = '22023';
  end if;
  if kladd.id is not null then
    start := greatest(personal.i_dag(f), kladd.fra);
    if start <= kladd.til and (periode_fra > start or periode_til < kladd.til) then
      raise exception 'Kladden gjelder % til %. Et nytt forslag må dekke hele kladden fra i dag, så hele kladden vurderes på nytt. Velg en periode som dekker den, eller avbryt kladden først.',
        to_char(start, 'DD.MM.YYYY'), to_char(kladd.til, 'DD.MM.YYYY') using errcode = '22023';
    end if;
    if kladd.tillat_publisert and not tillat then
      raise exception 'Kladden har lov til å endre publisert plan. Tillat endringer i publisert plan også for det nye forslaget, eller avbryt kladden først.'
        using errcode = '22023';
    end if;
  end if;
  if kladd.id is null then
    insert into personal.kladder (fagmiljo_id, fra, til, tillat_publisert, opprettet_av, endret_av)
    values (f, periode_fra, periode_til, tillat, personal_lagre_forslag.bruker, personal_lagre_forslag.bruker)
    returning * into kladd;
  else
    update personal.kladder k set
      fra = least(k.fra, periode_fra),
      til = greatest(k.til, periode_til),
      tillat_publisert = tillat
    where k.id = kladd.id;
  end if;

  if jsonb_array_length(e) > 0 then
    perform personal.endre_kladd(f, e, 5000);
  end if;
  update personal.kladder k set
    forslag = jsonb_build_object(
      'request', inn -> 'request',
      'notater', coalesce(inn -> 'notater', '[]'::jsonb),
      'grunnlagFra', inn -> 'grunnlagFra',
      'grunnlagTil', inn -> 'grunnlagTil',
      'laget', now()
    ),
    forslag_avtrykk = personal_lagre_forslag.avtrykk
  where k.id = kladd.id;
  -- Ny revisjon; kladden står også uten celler, med forslaget.
  perform personal.etter_kladdendring(kladd.id);
  return personal.kladd_json(f) || jsonb_build_object('rolle', rolle);
end;
$$;

comment on function public.personal_lagre_forslag(uuid, uuid, bigint, jsonb, jsonb, text) is
  'Legger et automatisk forslag i kladden med avtrykket av grunnlaget, for serverendepunktet (bare tjenesterollen; docs/personal-database.md).';

-- --- 8. Publiseringen avviser et foreldet forslag ----------------------------------------------

-- `personal_publiser_kladd` fra 20261129080000, med to tillegg: oppsettet
-- låses eksklusivt når kladden har et forslag, og forslaget kontrolleres mot
-- grunnlaget slik det er før publiseringen selv endrer noe (publisert omfang
-- og registreringene), etter kontrollen av konfliktene. Ellers uendret.
create or replace function public.personal_publiser_kladd(fagmiljo uuid, forventet_revisjon bigint, bekreftet_udekket integer)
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
  -- Med et forslag eksklusivt, så grunnlaget står fra kontrollen til slutten.
  -- Får kladden et forslag imens, er revisjonen en annen (`PT409` under).
  perform personal.las_oppsett(personal_publiser_kladd.fagmiljo,
    eksklusiv => exists (select 1 from personal.kladder k where k.fagmiljo_id = personal_publiser_kladd.fagmiljo and k.forslag is not null));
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
  -- Grunnlaget slik det er før publiseringens egne endringer.
  if personal.forslag_foreldet(kladd) then
    raise exception 'Kalenderen er endret siden forslaget ble laget. Oppdater forslaget for en ny vurdering før publisering.'
      using errcode = '22023', detail = jsonb_build_object('foreldet', true)::text;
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


-- Etter at kladdceller er lagt til, endret eller tatt ut: som i
-- 20261129100000, men en kladd med et forslag står også uten celler. Et
-- forslag uten endringer er en vurdering av tidsrommet, med de udekkede
-- plassene, som kan publiseres med bekreftelse, oppdateres eller avbrytes.
--
-- En endring som utvider kladden, avvises når (som `utvidelseHinder` i
-- `_delt/personal/kladd.ts`, B19):
-- - kladden har et forslag og delen som ikke har passert, ville blitt lengre
--   enn et forslag kan være (366 dager, `MAX_PERIOD_DAYS`), så forslaget
--   alltid kan oppdateres samlet;
-- - kladden har lov til å endre publisert plan og ville tatt med publiserte
--   dager utenfor tidsrommet, så tillatelsen aldri utvides lydløst.
-- Hele endringen rulles da tilbake, så kladden står som før. Lagringen av et
-- forslag setter tidsrommet før den kaller denne, så den utvides aldri her.
create or replace function personal.etter_kladdendring(kladd uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  k personal.kladder;
  ny_fra date;
  ny_til date;
  i_dag date;
  grense date;
  start date;
begin
  select * into k from personal.kladder x where x.id = etter_kladdendring.kladd;
  if not exists (select 1 from personal.kladdceller c where c.kladd_id = etter_kladdendring.kladd)
     and not (k.tillat_publisert or k.forslag is not null) then
    delete from personal.kladder x where x.id = etter_kladdendring.kladd;
    return;
  end if;
  select least(k.fra, min(c.dato)), greatest(k.til, max(c.dato)) into ny_fra, ny_til
  from personal.kladdceller c where c.kladd_id = etter_kladdendring.kladd;

  if ny_fra is distinct from k.fra or ny_til is distinct from k.til then
    i_dag := personal.i_dag(k.fagmiljo_id);
    start := greatest(i_dag, ny_fra);
    if k.forslag is not null and start <= ny_til and ny_til - start + 1 > 366 then
      raise exception 'Kladden har et automatisk forslag, og da kan den delen som ikke har passert, være høyst 366 dager, så forslaget kan oppdateres samlet. Endringen ville gjort den % til %. Publiser eller avbryt forslaget først.',
        to_char(start, 'DD.MM.YYYY'), to_char(ny_til, 'DD.MM.YYYY') using errcode = '22023';
    end if;
    grense := personal.publisert_til(k.fagmiljo_id);
    if k.tillat_publisert and grense is not null
       and ((ny_til > k.til and greatest(i_dag, k.til + 1) <= least(ny_til, grense))
            or (ny_fra < k.fra and greatest(i_dag, ny_fra) <= least(grense, k.fra - 1))) then
      raise exception 'Kladden har lov til å endre publisert plan % til %. Endringen ville tatt med publiserte dager utenfor, som tillatelsen ikke er valgt for. Lag et nytt forslag for hele perioden, eller publiser kladden først.',
        to_char(k.fra, 'DD.MM.YYYY'), to_char(k.til, 'DD.MM.YYYY') using errcode = '22023';
    end if;
  end if;

  update personal.kladder x set
    fra = ny_fra,
    til = ny_til,
    revisjon = nextval('personal.kladdrevisjoner'),
    endret_kl = now(),
    endret_av = (select auth.uid())
  where x.id = etter_kladdendring.kladd;
end;
$$;

-- En ny stilling (#602) er grunnlag for forslaget i fagmiljøene der
-- brukeren er medarbeider: oppsettet låses delt i hvert av dem, sortert, som
-- alt annet som endrer grunnlaget. Uten kontrollen av isolasjonsnivået
-- (`personal.las_oppsett`), så en stilling kan endres som før.
create function personal.las_for_stilling()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform pg_advisory_xact_lock_shared(hashtextextended('personal.oppsett:' || x.fagmiljo_id::text, 0))
  from (
    select distinct m.fagmiljo_id from personal.medarbeidere m
    where m.bruker_id in (new.bruker_id, old.bruker_id)
    order by 1
  ) x;
  return null;
end;
$$;

revoke all on function personal.las_for_stilling() from public, anon, authenticated, service_role;

create trigger stillingshistorikk_personal_las
after insert or update or delete on intern.stillingshistorikk
for each row execute function personal.las_for_stilling();

-- --- 9. Rettighetene -------------------------------------------------------------------------

revoke all on function public.personal_fordelingsgrunnlag(uuid, uuid, date, date) from public, anon, authenticated, service_role;
grant execute on function public.personal_fordelingsgrunnlag(uuid, uuid, date, date) to service_role;
revoke all on function public.personal_lagre_forslag(uuid, uuid, bigint, jsonb, jsonb, text) from public, anon, authenticated, service_role;
grant execute on function public.personal_lagre_forslag(uuid, uuid, bigint, jsonb, jsonb, text) to service_role;
