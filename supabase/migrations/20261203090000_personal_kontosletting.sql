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
--    som før.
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
begin
  perform personal.las_oppsett(new.fagmiljo_id, true);
  perform personal.avslutt_medarbeider(new.id);
  return null;
end;
$$;

revoke all on function personal.medarbeider_frakoblet() from public, anon, authenticated, service_role;

create trigger medarbeidere_frakoblet
after update of bruker_id on personal.medarbeidere
for each row when (old.bruker_id is not null and new.bruker_id is null)
execute function personal.medarbeider_frakoblet();
