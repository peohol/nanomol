-- Personal: sammenslåing over fridager krever minst to arbeidsdager på hver
-- side (#951; docs/personal-aktiviteter.md §14.1 og §14.6,
-- docs/personal-database.md, «Den felles periodemodellen»).
--
-- - `personal.kjeden_bindes` (normaliseringen og `personal_forlop`): to
--   registreringer med den samme statusen og tomme fridager imellom er én
--   periode bare i den samme serien (en lagret periode, også en sammenslåing
--   som alt står), i en periode brukeren uttrykkelig har laget
--   (`personal.uttrykkelige_perioder`), eller med minst
--   `personal.arbeidsdager_ved_opphold()` sammenhengende arbeidsdager med
--   statusen rett inntil fridagene på hver side (`personal.arbeidsdager_inntil`).
--   Dager imellom som bare er unntak i serien, og direkte etterfølgende dager,
--   binder som før. Som `overOpphold` i forlop.ts.
-- - `public.personal_endre_perioder` tar imot `uttrykkelig`
--   ([{ status, fra, til }]): periodene brukeren lager, flytter eller utvider
--   dag for dag over fridagene (bakover i tid, og vakter). De lagres i
--   `personal.uttrykkelige_perioder`, så de står som én periode også for
--   statuser uten serie. Uten er alt som før.
-- - `public.personal_forlop` gir de uttrykkelige periodene som berører hvert
--   forløp (`uttrykkelig`), og kladden (`personal.kladd_json`) dem med dager i
--   kladden (`uttrykkelige`), så appen binder dagene likt. En periode står så
--   lenge kalenderen eller kladden har en dag med statusen i den.
--
-- Eksisterende perioder røres ikke: dagene i en serie binder som før, og
-- ingenting kjøres over dataene som alt står.
--
-- Tilbakeføring: `personal.kjeden_bindes` og `personal_forlop` som i
-- 20261210100000_personal_generelle_perioder.sql og
-- `personal_endre_perioder` som i
-- 20261211110000_personal_perioder_som_en_status.sql, `personal.kladd_json`
-- som i 20261201150000_personal_forslagets_celleklokke.sql; triggerne,
-- tabellen og de nye funksjonene fjernes.

-- --- 1. Regelen for oppholdet -------------------------------------------------------

-- Arbeidsdagene med statusen som må stå rett før og rett etter et opphold av
-- tomme fridager (`ARBEIDSDAGER_VED_OPPHOLD` i forlop.ts, holdt lik av en prøve).
create function personal.arbeidsdager_ved_opphold()
returns integer
language sql
immutable
set search_path = ''
as $$
  select 2
$$;

revoke all on function personal.arbeidsdager_ved_opphold() from public, anon, authenticated, service_role;

-- De uttrykkelige periodene over fridager: én rad per periode brukeren lager,
-- flytter eller utvider dag for dag over tomme fridager (`uttrykkelig` i
-- `personal_endre_perioder`), så den står som én periode også etter lagringen.
-- For statuser uten serie (vakter) er raden det eneste som holder perioden
-- sammen; statuser som kan gjentas, får i tillegg en serie av normaliseringen.
-- En rad gjelder så lenge minst én dag i tidsrommet har statusen i kalenderen
-- eller kladden (som en serie), og ryddes av `personal.rydd_uttrykkelige_perioder` når den siste er
-- borte.
create table personal.uttrykkelige_perioder (
  fagmiljo_id uuid not null,
  medarbeider_id uuid not null,
  status_id text not null,
  fra date not null,
  til date not null,
  primary key (medarbeider_id, status_id, fra, til),
  constraint uttrykkelige_perioder_tidsrom check (til >= fra),
  constraint uttrykkelige_perioder_medarbeider foreign key (medarbeider_id, fagmiljo_id)
    references personal.medarbeidere (id, fagmiljo_id) on delete cascade
);

alter table personal.uttrykkelige_perioder enable row level security;
revoke all on personal.uttrykkelige_perioder from public, anon, authenticated, service_role;

comment on table personal.uttrykkelige_perioder is
  'Periodene over fridager brukeren uttrykkelig har laget dag for dag, som binder dagene sammen over fridagene, også for statuser uten serie (#951, docs/personal-database.md).';

-- Om en uttrykkelig periode har dager: minst én dag i tidsrommet med statusen
-- i kalenderen eller i kladden (vakter etter det publiserte står bare der).
create function personal.uttrykkelig_har_dager(medarbeider uuid, status text, fra date, til date)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
      select 1 from personal.oppforinger o
      where o.medarbeider_id = uttrykkelig_har_dager.medarbeider and o.dato between uttrykkelig_har_dager.fra and uttrykkelig_har_dager.til
        and o.status_id = uttrykkelig_har_dager.status)
    or exists (
      select 1 from personal.kladdceller c
      where c.medarbeider_id = uttrykkelig_har_dager.medarbeider and c.dato between uttrykkelig_har_dager.fra and uttrykkelig_har_dager.til
        and c.status_id = uttrykkelig_har_dager.status)
$$;

revoke all on function personal.uttrykkelig_har_dager(uuid, text, date, date) from public, anon, authenticated, service_role;

-- En uttrykkelig periode går bort med den siste dagen med statusen i
-- tidsrommet, i kalenderen og i kladden (sletting, en annen status,
-- publiseringen som flytter kladdcellene, en kladd som forkastes,
-- oppbevaringsryddingen). Utsatt til slutten av transaksjonen, så en dag som
-- flyttes fra kladden til kalenderen, ikke tar perioden med seg.
create function personal.rydd_uttrykkelige_perioder()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  delete from personal.uttrykkelige_perioder u
  where u.medarbeider_id = old.medarbeider_id and u.status_id = old.status_id and old.dato between u.fra and u.til
    and not personal.uttrykkelig_har_dager(u.medarbeider_id, u.status_id, u.fra, u.til);
  return null;
end;
$$;

revoke all on function personal.rydd_uttrykkelige_perioder() from public, anon, authenticated, service_role;

create constraint trigger oppforinger_uttrykkelige_perioder
after delete or update of status_id, dato, medarbeider_id on personal.oppforinger
deferrable initially deferred
for each row execute function personal.rydd_uttrykkelige_perioder();

create constraint trigger kladdceller_uttrykkelige_perioder
after delete or update of status_id, dato, medarbeider_id on personal.kladdceller
deferrable initially deferred
for each row execute function personal.rydd_uttrykkelige_perioder();

-- Om det står minst `personal.arbeidsdager_ved_opphold()` sammenhengende
-- arbeidsdager med statusen rett inntil fridagene på den ene siden av et
-- opphold: fra kanten `dato` i retningen `steg` (-1 bakover, 1 framover),
-- forbi fridagene i kanten (en helligdag med statusen hører til oppholdet,
-- letet gjennom i inntil 31 dager), og så dag for dag til neste fridag eller
-- en dag uten statusen. Som `telledager`/`oppholdBindes` i forlop.ts.
create function personal.arbeidsdager_inntil(fagmiljo uuid, medarbeider uuid, status text, bro boolean, dato date, steg integer)
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  x date := arbeidsdager_inntil.dato;
  i integer := 0;
begin
  while personal.er_brodag(arbeidsdager_inntil.fagmiljo, arbeidsdager_inntil.bro, x) loop
    i := i + 1;
    if i >= 31 then
      return false;
    end if;
    x := x + arbeidsdager_inntil.steg;
  end loop;
  -- `x` er en arbeidsdag; de neste må ha statusen før de slås opp i arbeidskalenderen.
  for n in 1 .. personal.arbeidsdager_ved_opphold() loop
    if not exists (
      select 1 from personal.oppforinger o
      where o.medarbeider_id = arbeidsdager_inntil.medarbeider and o.dato = x and o.status_id = arbeidsdager_inntil.status) then
      return false;
    end if;
    if n > 1 and personal.er_brodag(arbeidsdager_inntil.fagmiljo, arbeidsdager_inntil.bro, x) then
      return false;
    end if;
    x := x + arbeidsdager_inntil.steg;
  end loop;
  return true;
end;
$$;

revoke all on function personal.arbeidsdager_inntil(uuid, uuid, text, boolean, date, integer) from public, anon, authenticated, service_role;

-- Om to registreringer med den samme statusen hører til den samme perioden:
-- hver dag imellom er et unntak i serien til en av dem, eller en tom brodag.
-- Over tomme brodager (#951) bare i den samme serien, i en uttrykkelig periode
-- (`personal.uttrykkelige_perioder`), eller med minst
-- `personal.arbeidsdager_ved_opphold()` arbeidsdager med statusen rett inntil
-- fridagene på hver side (`personal.arbeidsdager_inntil`). Det billige
-- avgjøres først, og hver del stopper ved første dag som avgjør den.
create or replace function personal.kjeden_bindes(fagmiljo uuid, medarbeider uuid, bro boolean, a date, serie_a uuid, b date, serie_b uuid)
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  opphold boolean := false;
  status text;
  x date;
begin
  if kjeden_bindes.b = kjeden_bindes.a + 1 then
    return true;
  end if;
  for i in 1 .. kjeden_bindes.b - kjeden_bindes.a - 1 loop
    x := kjeden_bindes.a + i;
    continue when exists (
      select 1 from personal.statusserieunntak u
      where u.serie_id in (kjeden_bindes.serie_a, kjeden_bindes.serie_b) and u.dato = x);
    if exists (select 1 from personal.oppforinger o where o.medarbeider_id = kjeden_bindes.medarbeider and o.dato = x)
       or not personal.er_brodag(kjeden_bindes.fagmiljo, kjeden_bindes.bro, x) then
      return false;
    end if;
    opphold := true;
  end loop;
  if not opphold or kjeden_bindes.serie_a = kjeden_bindes.serie_b then
    return true;
  end if;
  select o.status_id into status from personal.oppforinger o
  where o.medarbeider_id = kjeden_bindes.medarbeider and o.dato = kjeden_bindes.a;
  return exists (
      select 1 from personal.uttrykkelige_perioder u
      where u.medarbeider_id = kjeden_bindes.medarbeider and u.status_id = status
        and u.fra <= kjeden_bindes.a and u.til >= kjeden_bindes.b)
    or (personal.arbeidsdager_inntil(kjeden_bindes.fagmiljo, kjeden_bindes.medarbeider, status, kjeden_bindes.bro, kjeden_bindes.a, -1)
      and personal.arbeidsdager_inntil(kjeden_bindes.fagmiljo, kjeden_bindes.medarbeider, status, kjeden_bindes.bro, kjeden_bindes.b, 1));
end;
$$;

revoke all on function personal.kjeden_bindes(uuid, uuid, boolean, date, uuid, date, uuid) from public, anon, authenticated, service_role;

-- --- 2. Periodeendringen med de uttrykkelige periodene ------------------------------------

-- Som i 20261211110000_personal_perioder_som_en_status.sql, med `uttrykkelig`.
create or replace function public.personal_endre_perioder(fagmiljo uuid, endring jsonb, valg jsonb)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  f constant uuid := personal_endre_perioder.fagmiljo;
  r constant text := personal.krev_skrivetilgang(f, 'editOwnStatus');
  celler jsonb;
  kladd_ut jsonb;
  kladd_inn jsonb;
  kladd jsonb;
  serier jsonb;
  overtak jsonb;
  angre boolean;
  m uuid;
  status text;
  x jsonb;
  nr integer;
  gammel text;
  svar jsonb := '{}';
  seriesvar jsonb := '[]';
  del text;
  i_dag date;
  horisont date;
  -- Et bytte av status for hele perioden (#900).
  bytter jsonb;
  b_status text;
  b_fra date;
  b_til date;
  fase text;
  fasesvar jsonb := '{}';
  -- Periodene brukeren uttrykkelig lager dag for dag over fridager (#951).
  uttrykkelig jsonb;
begin
  if jsonb_typeof(endring) is distinct from 'object'
     or exists (select 1 from jsonb_object_keys(endring) k where k not in ('medarbeider', 'status', 'celler', 'kladd_ut', 'kladd_inn', 'kladd', 'serier', 'overtakelser', 'angre', 'bytter', 'uttrykkelig'))
     or (valg is not null and jsonb_typeof(valg) not in ('object', 'null')) then
    raise exception 'Periodeendringen har feil form.' using errcode = '22023';
  end if;
  if jsonb_typeof(valg) = 'object' and (
       exists (select 1 from jsonb_object_keys(valg) k where k not in ('andre', 'overtakelse', 'tid', 'merknad'))
       or coalesce(valg ->> 'andre', 'erstatt') not in ('erstatt', 'behold')
       or coalesce(valg ->> 'overtakelse', 'bekreft') not in ('bekreft', 'behold')
       or coalesce(valg ->> 'tid', 'ny') not in ('ny', 'eksisterende')
       or coalesce(valg ->> 'merknad', 'ny') not in ('ny', 'eksisterende')) then
    raise exception 'Valgene har feil form.' using errcode = '22023';
  end if;
  celler := coalesce(endring -> 'celler', '[]');
  kladd_ut := coalesce(endring -> 'kladd_ut', '[]');
  kladd_inn := coalesce(endring -> 'kladd_inn', '[]');
  kladd := coalesce(endring -> 'kladd', '[]');
  serier := coalesce(endring -> 'serier', '[]');
  overtak := coalesce(endring -> 'overtakelser', '[]');
  angre := coalesce(endring -> 'angre', 'false'::jsonb) = 'true'::jsonb;
  if jsonb_typeof(celler) <> 'array' or jsonb_typeof(kladd_ut) <> 'array' or jsonb_typeof(kladd_inn) <> 'array'
     or jsonb_typeof(kladd) <> 'array' or jsonb_typeof(serier) <> 'array' or jsonb_typeof(overtak) <> 'array'
     or (endring ? 'angre' and jsonb_typeof(endring -> 'angre') <> 'boolean')
     or jsonb_array_length(serier) > 4 or jsonb_array_length(overtak) > 500
     or jsonb_array_length(celler) + jsonb_array_length(kladd) + jsonb_array_length(serier) = 0 then
    raise exception 'Periodeendringen har feil form.' using errcode = '22023';
  end if;
  if jsonb_typeof(endring -> 'medarbeider') is distinct from 'string'
     or (endring ->> 'medarbeider') !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
     or jsonb_typeof(endring -> 'status') is distinct from 'string' then
    raise exception 'Periodeendringen har feil form.' using errcode = '22023';
  end if;
  m := (endring ->> 'medarbeider')::uuid;
  status := endring ->> 'status';
  -- Bytte: { status, fra, til? }, den gamle statusen og tidsrommet den erstattes i (#900).
  bytter := endring -> 'bytter';
  if bytter is not null and jsonb_typeof(bytter) <> 'null' then
    if jsonb_typeof(bytter) <> 'object'
       or exists (select 1 from jsonb_object_keys(bytter) k where k not in ('status', 'fra', 'til'))
       or jsonb_typeof(bytter -> 'status') is distinct from 'string' or bytter ->> 'status' = status
       or personal.som_dato(bytter ->> 'fra') is null
       or (bytter ? 'til' and (personal.som_dato(bytter ->> 'til') is null or personal.som_dato(bytter ->> 'til') < personal.som_dato(bytter ->> 'fra'))) then
      raise exception 'Periodeendringen har feil form.' using errcode = '22023';
    end if;
    b_status := bytter ->> 'status';
    b_fra := personal.som_dato(bytter ->> 'fra');
    b_til := personal.som_dato(bytter ->> 'til');
  end if;
  -- Uttrykkelig: [{ status, fra, til }], periodens status og sammenhengende datoer (#951).
  uttrykkelig := endring -> 'uttrykkelig';
  if uttrykkelig is not null and jsonb_typeof(uttrykkelig) <> 'null' then
    if jsonb_typeof(uttrykkelig) <> 'array' or jsonb_array_length(uttrykkelig) > 20 or exists (
      select 1 from jsonb_array_elements(uttrykkelig) u
      where jsonb_typeof(u) is distinct from 'object'
        or exists (select 1 from jsonb_object_keys(u) k where k not in ('status', 'fra', 'til'))
        or u ->> 'status' is distinct from status
        or personal.som_dato(u ->> 'fra') is null or personal.som_dato(u ->> 'til') is null
        or personal.som_dato(u ->> 'til') < personal.som_dato(u ->> 'fra')
    ) then
      raise exception 'Periodeendringen har feil form.' using errcode = '22023';
    end if;
  else
    uttrykkelig := null;
  end if;
  -- Seriene: `fase` er 'for' (før cellene) eller 'etter'; bare en endring av en serie som finnes.
  for x, nr in select y, n from jsonb_array_elements(serier) with ordinality z (y, n) loop
    if jsonb_typeof(x) is distinct from 'object'
       or (x ? 'fase' and (x ->> 'art' is distinct from 'endre' or coalesce(x ->> 'fase', '') not in ('for', 'etter'))) then
      raise exception 'Serie % har feil form.', nr using errcode = '22023';
    end if;
  end loop;
  i_dag := personal.i_dag(f);
  horisont := personal.seriehorisont(f);
  for x, nr in select y, n from jsonb_array_elements(overtak) with ordinality z (y, n) loop
    if jsonb_typeof(x) is distinct from 'object'
       or exists (select 1 from jsonb_object_keys(x) k where k not in ('medarbeider', 'dato'))
       or not personal.endringsform(jsonb_build_object('medarbeider', x -> 'medarbeider', 'dato', x -> 'dato', 'revisjon', null, 'status', null)) then
      raise exception 'Overtakelse % har feil form.', nr using errcode = '22023';
    end if;
  end loop;
  for x, nr in select y, n from jsonb_array_elements(celler || kladd) with ordinality z (y, n) loop
    if jsonb_typeof(x) is distinct from 'object'
       or not personal.endringsform(jsonb_build_object('medarbeider', x -> 'medarbeider', 'dato', x -> 'dato', 'revisjon', null, 'status', null)) then
      raise exception 'Endring % har feil form.', nr using errcode = '22023', detail = jsonb_build_object('endring', nr)::text;
    end if;
  end loop;

  -- En annen medarbeiders celle fjernes bare som en bekreftet overtakelse, også når en endring angres.
  -- Ellers settes den bare når en endring angres (vakten gis tilbake).
  if exists (
    select 1 from jsonb_array_elements(celler || kladd) ce
    where (ce ->> 'medarbeider')::uuid <> m
      and (ce ->> 'status' is not null and not angre
        or ce ->> 'status' is null and not exists (
          select 1 from jsonb_array_elements(overtak) o
          where (o ->> 'medarbeider')::uuid = (ce ->> 'medarbeider')::uuid and (o ->> 'dato')::date = (ce ->> 'dato')::date
        ))
  ) then
    raise exception 'Endringen rører en annen medarbeiders celle uten at den er en overtakelse.' using errcode = '42501';
  end if;
  if exists (
    select 1 from jsonb_array_elements(overtak) o
    where (o ->> 'medarbeider')::uuid = m
      or not exists (
        select 1 from jsonb_array_elements(celler || kladd) ce
        where (ce ->> 'medarbeider')::uuid = (o ->> 'medarbeider')::uuid and (ce ->> 'dato')::date = (o ->> 'dato')::date
      )
  ) then
    raise exception 'Overtakelsene må være i cellene som endres.' using errcode = '22023';
  end if;
  if jsonb_array_length(overtak) > 0 and (valg ->> 'overtakelse') is distinct from 'bekreft' then
    raise exception 'Overtakelse av andres vakter krever en uttrykkelig bekreftelse.' using errcode = '42501';
  end if;
  if exists (
    select 1 from jsonb_array_elements(serier) s
    join personal.statusserier ss on ss.id = case when s ->> 'serie' ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then (s ->> 'serie')::uuid end
    where ss.medarbeider_id <> m or ss.fagmiljo_id <> f
  ) then
    raise exception 'Endringen rører en annen medarbeiders serie.' using errcode = '42501';
  end if;

  if not angre then
    -- Cellene og seriene gjelder periodens status.
    -- Ved et bytte kan den gamle statusens serie skrives før cellene (den frigis, #900).
    if exists (
      select 1 from jsonb_array_elements(celler || kladd) ce
      where (ce ->> 'medarbeider')::uuid = m and ce ->> 'status' is not null and ce ->> 'status' <> status
    ) or exists (
      select 1 from jsonb_array_elements(serier) s, jsonb_array_elements(coalesce(s -> 'deler', '[]')) d
      where d ->> 'status' is distinct from status
        and not coalesce(b_status is not null and d ->> 'status' = b_status and s ->> 'art' = 'endre' and s ->> 'fase' = 'for', false)
    ) then
      raise exception 'Endringen gjelder en annen status enn perioden.' using errcode = '22023';
    end if;
    -- En annen status hos medarbeideren selv erstattes eller fjernes (en serie som tar datoen) bare etter et
    -- uttrykkelig valg.
    for x in select y from jsonb_array_elements(celler || kladd) y where (y ->> 'medarbeider')::uuid = m loop
      select coalesce(
        (select coalesce(c.status_id, '') from personal.kladdceller c
         where c.fagmiljo_id = f and c.medarbeider_id = m and c.dato = (x ->> 'dato')::date and c.dato >= personal.i_dag(f)),
        (select o.status_id from personal.oppforinger o where o.fagmiljo_id = f and o.medarbeider_id = m and o.dato = (x ->> 'dato')::date))
      into gammel;
      -- Ved et bytte er den gamle statusen i tidsrommet periodens egen, ikke en annen status.
      if nullif(gammel, '') is not null and gammel <> status and (valg ->> 'andre') is distinct from 'erstatt'
         and not coalesce(gammel = b_status and (x ->> 'dato')::date between b_fra and coalesce(b_til, horisont), false) then
        raise exception 'Andre statuser i tidsrommet erstattes bare etter et uttrykkelig valg.'
          using errcode = '22023', detail = jsonb_build_object('dato', x ->> 'dato')::text;
      end if;
    end loop;
  end if;

  -- Låsene i den felles rekkefølgen (docs/personal-database.md, «Låserekkefølgen») før noe skrives: oppsettet,
  -- seriene, alle datoene endringen kan røre sortert (cellene, kladden og seriene fra i dag til horisonten),
  -- så kladden. Funksjonene under tar de samme låsene igjen i samme transaksjon, så to periodeendringer, eller
  -- en periodeendring og en vanlig endring, venter på hverandre i stedet for å gi vranglås.
  perform personal.las_periodeendringer(f, jsonb_build_array(endring));

  -- Seriene med fasen 'for', cellene (med kladdcellene de tar ut eller setter inn igjen), kladden, så seriene
  -- med fasen 'etter'. Uten fase skrives seriene etter cellene, og når en endring angres, før: de gir datoene
  -- sine tilbake, så cellene kan settes slik de var (med revisjonen `null`). Ved et bytte (#900) frigis den
  -- gamle statusens serie først, og når det angres, settes den tilbake sist. Svaret har seriene i rekkefølgen
  -- de ble sendt.
  -- En uttrykkelig periode over fridagene lagres før cellene, så normaliseringen og forløpene binder dagene
  -- sammen over fridagene uansett antallet arbeidsdager på hver side (`personal.kjeden_bindes`, #951). Den går
  -- bort med den siste dagen med statusen (`personal.rydd_uttrykkelige_perioder`).
  insert into personal.uttrykkelige_perioder (fagmiljo_id, medarbeider_id, status_id, fra, til)
  select f, m, status, (u ->> 'fra')::date, (u ->> 'til')::date from jsonb_array_elements(coalesce(uttrykkelig, '[]')) u
  on conflict do nothing;
  for del in select unnest(array['for', 'celler', 'kladd', 'etter']) loop
    if del = 'celler' then
      if jsonb_array_length(celler) > 0 then
        if personal.kan(r, 'editCalendar') then
          svar := svar || public.personal_endre_kalender_med_kladd(f, celler, kladd_ut, kladd_inn);
        elsif jsonb_array_length(kladd_ut) + jsonb_array_length(kladd_inn) > 0 then
          raise exception 'Bare vaktplanansvarlige kan endre kladden.' using errcode = '42501';
        else
          svar := svar || public.personal_endre_kalender(f, celler);
        end if;
      elsif jsonb_array_length(kladd_ut) + jsonb_array_length(kladd_inn) > 0 then
        raise exception 'Periodeendringen har feil form.' using errcode = '22023';
      end if;
    elsif del = 'kladd' then
      if jsonb_array_length(kladd) > 0 then
        svar := svar || jsonb_build_object('kladd', public.personal_endre_kladd(f, kladd));
      end if;
    else
      -- Valgene for ulike klokkeslett og merknader samme dag gjelder når en serie tar inn en lik registrering
      -- (`personal.skriv_statusserie`); uten valg avvises de.
      perform set_config('personal.periodevalg', case when angre then '' else coalesce(valg, '{}')::text end, true);
      for x, nr in select y, n from jsonb_array_elements(serier) with ordinality z (y, n) loop
        fase := coalesce(x ->> 'fase', case when angre then 'for' else 'etter' end);
        continue when fase <> del;
        if coalesce(x ->> 'art', '') not in ('ny', 'endre') then
          raise exception 'Serie % har feil form.', nr using errcode = '22023';
        end if;
        if x ->> 'art' = 'ny' then
          fasesvar := fasesvar || jsonb_build_object(nr::text,
            public.personal_lagre_statusserie(f, m, x -> 'deler', null, x -> 'utelat') -> 'serie');
        else
          if not personal.er_heltall(x -> 'revisjon') or jsonb_typeof(x -> 'serie') is distinct from 'string'
             or (x ->> 'serie') !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
            raise exception 'Serie % har feil form.', nr using errcode = '22023';
          end if;
          fasesvar := fasesvar || jsonb_build_object(nr::text,
            public.personal_endre_statusserie(f, (x ->> 'serie')::uuid, (x ->> 'revisjon')::bigint, x -> 'deler', null, x -> 'utelat', x -> 'unntak') -> 'serie');
        end if;
      end loop;
      perform set_config('personal.periodevalg', '', true);
    end if;
  end loop;
  -- En uttrykkelig periode uten dager med statusen i kalenderen eller kladden står ikke.
  delete from personal.uttrykkelige_perioder u
  where u.medarbeider_id = m and u.status_id = status
    and not personal.uttrykkelig_har_dager(u.medarbeider_id, u.status_id, u.fra, u.til);
  seriesvar := coalesce((select jsonb_agg(fasesvar -> n::text order by n) from generate_series(1, jsonb_array_length(serier)) n), '[]');
  return svar || jsonb_build_object('serier', seriesvar);
end;
$$;

comment on function public.personal_endre_perioder(uuid, jsonb, jsonb) is
  'En periodeendring (opprette, flytte, endre start og slutt, bytte status, fjerne) lagret samlet: cellene, kladden og seriene, med overtakelse av andres vakter bare etter uttrykkelig bekreftelse (docs/personal-database.md).';

-- --- 3. Forløpene med de uttrykkelige periodene -------------------------------------------

-- Som i 20261210100000_personal_generelle_perioder.sql, med `uttrykkelig`: de
-- uttrykkelige periodene som berører forløpet, så appen binder dagene likt
-- (`forlopRundt`).
create or replace function public.personal_forlop(fagmiljo uuid, fra date, til date)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  r constant text := personal.krev_tilgang(personal_forlop.fagmiljo, 'view');
  serier constant boolean := intern.funksjon_tilgjengelig('personal-gjentakelser', personal_forlop.fagmiljo);
  bro constant boolean := coalesce(((personal.gjeldende_oppsett(personal_forlop.fagmiljo)).regler -> 'periodsBridgeDaysOff') = 'true'::jsonb, false);
  start date;
  slutt date;
begin
  perform personal.krev_tidsrom(personal_forlop.fra, personal_forlop.til);
  start := greatest(date '2000-01-01', personal_forlop.fra - 400);
  slutt := least(date '2099-12-31', greatest(personal_forlop.til, personal.seriehorisont(personal_forlop.fagmiljo)) + 1);
  return coalesce((
    with n as (
      select x.medarbeider_id, x.status_id, x.dato, case when serier then x.serie end as serie,
        lag(x.dato) over w as forrige,
        lag(case when serier then x.serie end) over w as forrige_serie
      from personal.oppforinger x
      where x.fagmiljo_id = personal_forlop.fagmiljo and x.dato between start and slutt
      window w as (partition by x.medarbeider_id, x.status_id order by x.dato)
    ),
    -- Et nytt forløp der det er et hull, men ikke over tomme dager uten arbeid
    -- der periodene går over fridagene (#849), og ikke over unntak i serien
    -- til registreringen på en av sidene (#860).
    s as (
      select n.*,
        case
          when n.forrige is null then 1
          when n.forrige = n.dato - 1 then 0
          when (n.dato - n.forrige <= 10 or n.serie is not null or n.forrige_serie is not null)
            and personal.kjeden_bindes(personal_forlop.fagmiljo, n.medarbeider_id, bro, n.forrige, n.forrige_serie, n.dato, n.serie) then 0
          else 1
        end as ny
      from n
    ),
    o as (
      select s.*, sum(s.ny) over (partition by s.medarbeider_id, s.status_id order by s.dato) as gruppe
      from s
    ),
    f as (
      select o.medarbeider_id, o.status_id, min(o.dato) as fra, max(o.dato) as til, count(*) as antall,
        array_agg(o.dato order by o.dato) as datoer,
        case when count(o.serie) = count(*) and count(distinct o.serie) = 1 then (array_agg(o.serie))[1] end as serie,
        array_agg(distinct o.serie) filter (where o.serie is not null) as alle_serier
      from o
      group by o.medarbeider_id, o.status_id, o.gruppe
      having min(o.dato) <= personal_forlop.til and max(o.dato) >= personal_forlop.fra
    )
    -- Når forløpet når dagen serien er skrevet til, gir serien slutten: den siste
    -- forekomsten (`siste`) for en serie med slutt, ellers «inntil videre».
    select jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
        'medarbeider', f.medarbeider_id,
        'status', f.status_id,
        'fra', f.fra,
        'til', case when k.kant and k.siste > f.til then k.siste else f.til end,
        'apen', case when k.kant and k.siste is null then true end,
        'serie', f.serie,
        'unntak', (
          select jsonb_agg(distinct u.dato order by u.dato) from personal.statusserieunntak u
          where u.serie_id = any (f.alle_serier) and u.dato between f.fra and f.til and not u.dato = any (f.datoer)),
        'opplysninger', case when f.antall > 1 then
          personal.periodeopplysninger(personal_forlop.fagmiljo, bro, f.medarbeider_id, f.status_id, f.fra, f.til) end,
        'uttrykkelig', case when f.antall > 1 then (
          select jsonb_agg(jsonb_build_object('fra', u.fra, 'til', u.til) order by u.fra, u.til)
          from personal.uttrykkelige_perioder u
          where u.medarbeider_id = f.medarbeider_id and u.status_id = f.status_id and u.fra < f.til and u.til > f.fra) end
      )) order by f.medarbeider_id, f.fra)
    from f
    left join lateral (
      select s.siste, true as kant
      from personal.oppforinger x
      join personal.statusserier s on s.id = x.serie
      where serier and x.fagmiljo_id = personal_forlop.fagmiljo and x.medarbeider_id = f.medarbeider_id and x.dato = f.til
        and f.til >= s.materialisert_til
    ) k on true
  ), '[]'::jsonb);
end;
$$;

-- --- 4. Kladden med de uttrykkelige periodene ---------------------------------------------

-- Som i 20261201150000_personal_forslagets_celleklokke.sql, med `uttrykkelige`:
-- periodene med dager i kladden, for kladdvisningen (`useForlop`).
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
      ) || case when k.forslag ? 'celleklokke' then jsonb_build_object('celleklokke', k.forslag -> 'celleklokke') else '{}'::jsonb end) end
      from personal.kladder k where k.fagmiljo_id = kladd_json.fagmiljo
    ),
    'sistePublisering', (
      select jsonb_build_object('id', p.id, 'kl', p.kl, 'fra', p.fra, 'til', p.til, 'frist', p.kl + interval '24 hours')
      from (
        select * from personal.publiseringer x where x.fagmiljo_id = kladd_json.fagmiljo order by x.id desc limit 1
      ) p
      where p.trukket_tilbake_kl is null and now() < p.kl + interval '24 hours'
    ),
    -- De uttrykkelige periodene over fridager med dager i kladden (#951), så kladdvisningen binder dem.
    'uttrykkelige', coalesce((
      select jsonb_agg(jsonb_build_object('medarbeider', u.medarbeider_id, 'status', u.status_id, 'fra', u.fra, 'til', u.til)
        order by u.medarbeider_id, u.fra)
      from personal.uttrykkelige_perioder u
      where u.fagmiljo_id = kladd_json.fagmiljo
        and exists (
          select 1 from personal.kladdceller c
          where c.fagmiljo_id = kladd_json.fagmiljo and c.medarbeider_id = u.medarbeider_id and c.status_id = u.status_id
            and c.dato between u.fra and u.til)
    ), '[]'::jsonb)
  )
$$;
