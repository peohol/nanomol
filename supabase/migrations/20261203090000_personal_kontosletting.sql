-- Personal: en konto som har vært medarbeider, kan slettes (B9, #690,
-- docs/personal-pilot.md §1.3, docs/personal.md §3.4).
--
-- Til nå stoppet `personal.medarbeidere.bruker_id` (`on delete restrict`)
-- slettingen av enhver konto som noen gang hadde vært medarbeider i et
-- virkelig fagmiljø, også etter at medlemskapet var avsluttet. Den skjermede
-- piloten (trinn A, B21) knytter alle medlemmene i OUS Klinisk farmakologi til
-- kalenderen, så ordningen må være på plass før den.
--
-- Ordningen: når kontoen slettes,
--
-- 1. kobles medarbeideren fra kontoen (`on delete set null`), og perioden
--    avsluttes i dag: registreringene etter i dag fjernes og kvalifikasjonene
--    avsluttes, som ved ethvert avsluttet medlemskap. Det skjer i samme
--    transaksjon, uansett om kaskaden sletter medlemskapene før eller etter
--    frakoblingen (`personal.avslutt_medarbeider`, brukt av begge);
-- 2. står raden uten navn og konto, som «Tidligere medarbeider», så de
--    andres historikk, vaktbelastning og fordeling over tid står uendret. Ingenting i kalenderen
--    peker lenger på personen: navnet og stillingen ble alltid lest fra
--    profilen, og loggene har bare hvem som endret, som alt nulles;
-- 3. slettes påminnelsesvalgene, «Vis som» og vaktplanansvaret med kontoen,
--    som før;
-- 4. tas stillingen i medlemsperiodene vare på bakover, datert og knyttet
--    bare til medarbeideren (`personal.tidligere_stillinger`), før kaskaden sletter
--    stillingshistorikken med profilen. Fordelingen og vaktbelastningen regner
--    da kollegenes forventede vakter som før (ChatGPT-kontrollen av PR #693);
-- 5. fjernes vaktandelene etter i dag, også når medlemskapet var avsluttet
--    fra før. Vaktandelen til og med i dag står.
--
-- Navnet står heller ikke i lagrede forslag: notatene der viser til
-- medarbeideren, og navnet slås opp når de vises (`personRef` i
-- supabase/functions/_delt/personal/allocation/proposal.ts).
--
-- Registreringene som står igjen, slettes med den ordinære oppbevaringstiden
-- (§1.3). En medarbeider kan bare miste kontoen på denne måten: en rad uten
-- konto og uten syntetisk navn kan ikke legges inn, og kontoen kan ikke
-- fjernes fra en medarbeider så lenge den finnes.
--
-- Tilbakeføring: en ny migrasjon med `on delete restrict` og den gamle
-- kontrollen, etter at radene uten konto er håndtert.

-- Frakoblingen: fremmednøkkelen nuller kontoen, og en rad uten konto og uten
-- syntetisk navn er en tidligere medarbeider.
alter table personal.medarbeidere drop constraint medarbeidere_bruker_id_fkey;
alter table personal.medarbeidere
  add constraint medarbeidere_bruker_id_fkey foreign key (bruker_id) references public.profiles (id) on delete set null;
alter table personal.medarbeidere drop constraint medarbeidere_slag;
alter table personal.medarbeidere
  add constraint medarbeidere_slag check (bruker_id is null or syntetisk_navn is null);

comment on column personal.medarbeidere.bruker_id is
  'Kontoen i ordinær drift. Tom sammen med syntetisk_navn: en tidligere medarbeider hvis konto er slettet (B9).';

-- En syntetisk medarbeider kjennes på det syntetiske navnet, ikke på at kontoen
-- mangler: en tidligere medarbeider (uten konto) har fortsatt periodene sine.
-- Ellers som før (20261128050000_personal_medarbeidere.sql).
create or replace function personal.kontroller_medarbeiderperiode()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  m personal.medarbeidere;
  dag date;
begin
  select * into m from personal.medarbeidere x where x.id = coalesce(new.medarbeider_id, old.medarbeider_id) for update;
  dag := personal.i_dag(m.fagmiljo_id);
  if tg_op = 'DELETE' then
    raise exception 'En aktiv periode kan ikke fjernes.' using errcode = '42501';
  end if;
  if m.syntetisk_navn is not null then
    raise exception 'En syntetisk medarbeider har ingen medlemskapsperioder.' using errcode = '23514';
  end if;
  if tg_op = 'INSERT' and new.fra < dag then
    raise exception 'En aktiv periode kan ikke begynne før i dag.' using errcode = '42501';
  end if;
  if tg_op = 'UPDATE' and (new.medarbeider_id <> old.medarbeider_id or new.fra <> old.fra
     or (old.til is not null and old.til < dag) or (new.til is not null and new.til < dag)) then
    raise exception 'Tidligere dager i en aktiv periode kan ikke endres.' using errcode = '42501';
  end if;
  if exists (
    select 1 from personal.medarbeiderperioder p
    where p.medarbeider_id = new.medarbeider_id and p.id <> new.id
      and p.fra <= coalesce(new.til, 'infinity'::date) and new.fra <= coalesce(p.til, 'infinity'::date)
  ) then
    raise exception 'De aktive periodene til en medarbeider kan ikke overlappe.' using errcode = '23P01';
  end if;
  return new;
end;
$$;


-- Som før, med det samme skillet.
create or replace function personal.aktiv_paa(m personal.medarbeidere, dag date)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select case
    when m.syntetisk_navn is not null then dag >= m.aktiv_fra and (m.aktiv_til is null or dag <= m.aktiv_til)
    else exists (
      select 1 from personal.medarbeiderperioder p
      where p.medarbeider_id = m.id and p.fra <= dag and (p.til is null or dag <= p.til)
    )
  end
$$;

-- Er medarbeideren med i planleggingen etter dagen? Den som har sin siste
-- dag i dag, er ute av den fremtidige planleggingen, og innstillingene kan
-- ikke lenger endres.
create or replace function personal.aktiv_fremover(m personal.medarbeidere, dag date)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select case
    when m.syntetisk_navn is not null then m.aktiv_til is null or m.aktiv_til > dag
    else exists (select 1 from personal.medarbeiderperioder p where p.medarbeider_id = m.id and (p.til is null or p.til > dag))
  end
$$;

-- Periodene som JSON: `[{fra, til}]`, eldst først.
create or replace function personal.perioder_json(m personal.medarbeidere)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select case
    when m.syntetisk_navn is not null then jsonb_build_array(jsonb_build_object('fra', m.aktiv_fra, 'til', m.aktiv_til))
    else coalesce((
      select jsonb_agg(jsonb_build_object('fra', p.fra, 'til', p.til) order by p.fra)
      from personal.medarbeiderperioder p where p.medarbeider_id = m.id
    ), '[]'::jsonb)
  end
$$;

-- Som før (20261127210000_personal_grunnmur.sql), og i tillegg:
-- - en ny medarbeider har enten en konto eller et syntetisk navn;
-- - kontoen kan bare tas bort ved at den slettes (`personal.bare_kontosletting`).
create or replace function personal.kontroller_medarbeider()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  testmiljo boolean;
begin
  if tg_op = 'INSERT' and new.bruker_id is null and new.syntetisk_navn is null then
    raise exception 'En medarbeider må ha en konto eller et syntetisk navn.' using errcode = '23514';
  end if;
  if tg_op = 'UPDATE' and personal.bare_kontosletting(to_jsonb(old), to_jsonb(new), array['bruker_id']) then
    return new;
  end if;
  if tg_op = 'UPDATE' and (
    new.fagmiljo_id is distinct from old.fagmiljo_id
    or new.bruker_id is distinct from old.bruker_id
    or (new.syntetisk_navn is null) <> (old.syntetisk_navn is null)
  ) then
    raise exception 'En medarbeider kan ikke flyttes til et annet fagmiljø eller byttes ut.' using errcode = '42501';
  end if;
  select f.testmiljo into testmiljo from public.fagmiljoer f where f.id = new.fagmiljo_id for share;
  if testmiljo and new.syntetisk_navn is null then
    raise exception 'Et testmiljø har bare syntetiske medarbeidere.' using errcode = '23514';
  end if;
  if not testmiljo and new.syntetisk_navn is not null then
    raise exception 'Syntetiske medarbeidere kan bare finnes i et testmiljø.' using errcode = '23514';
  end if;
  return new;
end;
$$;

-- Som før, men en tidligere medarbeider teller som virkelig: et fagmiljø der
-- noen har vært medarbeidere, kan aldri bli testmiljø (K-SKJ-10, K-MED-4).
create or replace function personal.kontroller_testmiljo()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not new.testmiljo and exists (select 1 from personal.medarbeidere m where m.fagmiljo_id = new.id and m.syntetisk_navn is not null) then
    raise exception 'Testmerkingen kan ikke fjernes mens det finnes syntetiske medarbeidere i personalkalenderen.' using errcode = '23514';
  end if;
  if new.testmiljo and exists (select 1 from personal.medarbeidere m where m.fagmiljo_id = new.id and m.syntetisk_navn is null) then
    raise exception 'Et fagmiljø med virkelige medarbeidere i personalkalenderen kan ikke bli testmiljø.' using errcode = '23514';
  end if;
  return null;
end;
$$;

-- Navnet på medarbeideren, «Tidligere medarbeider» når kontoen er slettet.
create or replace function personal.medarbeidernavn(m personal.medarbeidere)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(m.syntetisk_navn, (
    select coalesce(nullif(btrim(concat_ws(' ', p.first_name, p.last_name)), ''), p.username) from public.profiles p where p.id = m.bruker_id
  ), 'Tidligere medarbeider')
$$;

-- Avslutter perioden til medarbeideren i dag: registreringene etter dagen
-- fjernes (og står i kalenderens logg), og kvalifikasjonene avsluttes, så et
-- nytt medlemskap senere begynner uten. Gjør ingenting uten en åpen periode.
-- Flyttet ut av `personal.synk_medarbeider` (20261128050000), uendret, så
-- både et avsluttet medlemskap og en slettet konto bruker den.
create function personal.avslutt_medarbeider(medarbeider uuid)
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
  delete from personal.oppforinger o where o.medarbeider_id = m.id and o.dato > dag;
  delete from personal.kvalifikasjoner k where k.medarbeider_id = m.id and k.fra > dag;
  update personal.kvalifikasjoner k set til = dag where k.medarbeider_id = m.id and (k.til is null or k.til > dag);
  update personal.medarbeidere x set revisjon = x.revisjon + 1 where x.id = m.id;
  perform personal.logg_innstilling(m, 'medlemskap', jsonb_build_object('aktiv', true), jsonb_build_object('aktiv', false, 'til', dag));
end;
$$;

revoke all on function personal.avslutt_medarbeider(uuid) from public, anon, authenticated, service_role;

-- Som før (20261128050000_personal_medarbeidere.sql), med avslutningen i
-- `personal.avslutt_medarbeider`.
create or replace function personal.synk_medarbeider(fagmiljo uuid, bruker uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  dag date;
  aktiv boolean;
  m personal.medarbeidere;
  siste personal.medarbeiderperioder;
begin
  if not personal.folger_medlemmer(synk_medarbeider.fagmiljo) then
    return;
  end if;
  perform personal.las_oppsett(synk_medarbeider.fagmiljo, true);
  dag := personal.i_dag(synk_medarbeider.fagmiljo);
  perform personal.tilknytt(synk_medarbeider.fagmiljo);
  aktiv := intern.er_eget_medlem_i(synk_medarbeider.fagmiljo, synk_medarbeider.bruker);
  select * into m from personal.medarbeidere x
  where x.fagmiljo_id = synk_medarbeider.fagmiljo and x.bruker_id = synk_medarbeider.bruker
  for update;
  if not found then
    if not aktiv then
      return;
    end if;
    insert into personal.medarbeidere (fagmiljo_id, bruker_id, aktiv_fra)
    values (synk_medarbeider.fagmiljo, synk_medarbeider.bruker, dag)
    returning * into m;
  end if;

  if not aktiv then
    perform personal.avslutt_medarbeider(m.id);
    return;
  end if;
  select * into siste from personal.medarbeiderperioder p where p.medarbeider_id = m.id order by p.fra desc limit 1;
  if siste.id is not null and siste.til is null then
    return;
  end if;
  if siste.id is not null and siste.til >= dag then
    -- Avsluttet i dag og aktiv igjen samme dag: samme periode.
    update personal.medarbeiderperioder p set til = null where p.id = siste.id;
  else
    insert into personal.medarbeiderperioder (medarbeider_id, fra) values (m.id, dag);
  end if;
  update personal.medarbeidere x set aktiv_til = null where x.id = m.id;
  perform personal.logg_innstilling(m, 'medlemskap', jsonb_build_object('aktiv', false), jsonb_build_object('aktiv', true, 'fra', dag));
end;
$$;

-- Når kontoen er slettet og medarbeideren koblet fra: perioden avsluttes i
-- dag, med låsen for oppsettet som ved et avsluttet medlemskap. Har kaskaden
-- alt slettet medlemskapet, er perioden avsluttet, og ingenting skjer.
create function personal.medarbeider_frakoblet()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  dag date;
begin
  perform personal.las_oppsett(new.fagmiljo_id, true);
  perform personal.avslutt_medarbeider(new.id);
  -- Vaktandelene etter i dag fjernes; det som gjaldt til og med i dag, står,
  -- så tidligere forventet vaktbelastning ikke skrives om.
  dag := personal.i_dag(new.fagmiljo_id);
  update personal.vaktandeler v
  set plan = v.plan || jsonb_build_object(
    'ordinary', coalesce((
      select jsonb_agg(o order by n) from jsonb_array_elements(v.plan -> 'ordinary') with ordinality e(o, n)
      where (o ->> 'from')::date <= dag
    ), '[]'::jsonb),
    'temporary', coalesce((
      select jsonb_agg(case when (t ->> 'to')::date > dag then jsonb_set(t, '{to}', to_jsonb(dag::text)) else t end order by n)
      from jsonb_array_elements(v.plan -> 'temporary') with ordinality e(t, n)
      where (t ->> 'from')::date <= dag
    ), '[]'::jsonb)
  )
  where v.medarbeider_id = new.id
    and (exists (select 1 from jsonb_array_elements(v.plan -> 'ordinary') o where (o ->> 'from')::date > dag)
      or exists (select 1 from jsonb_array_elements(v.plan -> 'temporary') t where (t ->> 'to')::date > dag));
  if found then
    update personal.medarbeidere x set revisjon = x.revisjon + 1 where x.id = new.id;
  end if;
  return null;
end;
$$;

revoke all on function personal.medarbeider_frakoblet() from public, anon, authenticated, service_role;

create trigger medarbeidere_frakoblet
after update of bruker_id on personal.medarbeidere
for each row when (old.bruker_id is not null and new.bruker_id is null)
execute function personal.medarbeider_frakoblet();

-- --- Stillingen bakover (B9) ------------------------------------------------------------

-- Stillingen en tidligere medarbeider hadde, datert, uten navn og konto.
-- Skrives bare når kontoen slettes, og slettes med medarbeideren
-- (oppbevaringstiden, personal-pilot.md §1.3).
create table personal.tidligere_stillinger (
  medarbeider_id uuid not null references personal.medarbeidere (id) on delete cascade,
  fra date not null,
  til date not null,
  -- Uten fremmednøkkel, som i stillingshistorikken: en stilling som fjernes
  -- fra lista, står (`intern.fjernede_stillinger`).
  stilling_id uuid,
  primary key (medarbeider_id, fra),
  constraint tidligere_stillinger_periode check (til >= fra)
);

comment on table personal.tidligere_stillinger is
  'Stillingen per dag for medarbeidere hvis konto er slettet (B9): tatt vare på fra stillingshistorikken før den slettes med profilen, så fordelingen og vaktbelastningen for kollegene står uendret (docs/personal-database.md).';

revoke all on personal.tidligere_stillinger from public, anon, authenticated, service_role;

-- Før profilen slettes, og dermed før kaskaden sletter stillingshistorikken og
-- kobler medarbeiderne fra kontoen: stillingen i hver medarbeiders
-- medlemsperioder i fagmiljøet, til og med i dag. Ingenting fra tiden
-- utenfor (et opphold, eller etter at medlemskapet ble avsluttet).
create function personal.bevar_stillinger()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  m personal.medarbeidere;
  dag date;
begin
  for m in
    select * from personal.medarbeidere x where x.bruker_id = old.id and x.syntetisk_navn is null
  loop
    dag := personal.i_dag(m.fagmiljo_id);
    insert into personal.tidligere_stillinger (medarbeider_id, fra, til, stilling_id)
    select m.id, s.fra, s.til, s.stilling_id
    from personal.medarbeiderperioder p
    cross join lateral intern.stillingsperioder(array[old.id], p.fra, least(coalesce(p.til, dag), dag)) s
    where p.medarbeider_id = m.id and p.fra <= dag
    on conflict do nothing;
  end loop;
  return old;
end;
$$;

revoke all on function personal.bevar_stillinger() from public, anon, authenticated, service_role;

create trigger personal_bevar_stillinger
before delete on public.profiles
for each row execute function personal.bevar_stillinger();

-- Grunnlaget for forslaget og vaktbelastningen, som i
-- 20261129120000_personal_fordeling.sql, med stillingen til tidligere
-- medarbeidere. Ellers uendret, så avtrykket for alt annet står.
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
    'grunnlag', public.personal_grunnlag(forslagsgrunnlag.fagmiljo)
      - array['rolle', 'meg', 'simulering', 'vaktplanansvarlige', 'testmiljo'],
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
  );
end;
$$;


-- Grunnlaget, som i 20261130140000_personal_dekning_for_kolleger.sql, med
-- «Tidligere medarbeider» og den siste stillingen kalenderen tok vare på.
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
    'grunnlagsklokke', personal.grunnlagsklokke(personal_grunnlag.fagmiljo),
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
        'navn', coalesce(m.syntetisk_navn, nullif(btrim(concat_ws(' ', p.first_name, p.last_name)), ''), p.username, 'Tidligere medarbeider'),
        'stilling', case
          when m.syntetisk_navn is not null then m.syntetisk_stilling_id
          -- En tidligere medarbeider: den siste stillingen kalenderen tok vare på (B9).
          when m.bruker_id is null then (
            select t.stilling_id from personal.tidligere_stillinger t where t.medarbeider_id = m.id order by t.fra desc limit 1
          )
          else p.stilling_id
        end,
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

-- En stilling som fjernes fra lista, huskes også når bare en tidligere
-- medarbeider i personalkalenderen har hatt den (B9): stillingshistorikken
-- gikk med kontoen, men `personal.tidligere_stillinger` viser fortsatt til
-- den, og vekten og navnet trengs for kollegenes historikk. Ellers som i
-- 20261128094000_stillingshistorikk.sql.
create or replace function intern.stilling_fjernet()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if exists (select 1 from intern.stillingshistorikk h where h.stilling_id = old.id)
    or exists (select 1 from personal.tidligere_stillinger t where t.stilling_id = old.id) then
    insert into intern.fjernede_stillinger (id, navn, kategori, fjernet_av)
    values (
      old.id,
      old.navn,
      (select k.navn from public.stillingskategorier k where k.id = old.kategori_id),
      (select auth.uid())
    )
    on conflict (id) do update set navn = excluded.navn, kategori = excluded.kategori,
      fjernet_kl = excluded.fjernet_kl, fjernet_av = excluded.fjernet_av;
  end if;
  return null;
end;
$$;
