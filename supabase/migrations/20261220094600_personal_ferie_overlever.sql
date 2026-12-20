-- Godkjenninger, ferieansvar, vurderinger og beskjeder som overlevde det de
-- gjaldt (#1105, del av revisjonen #1072; docs/personal.md §6.6).
--
-- 1. Vurderingene nullstilles ett sted (`personal.rydd_ferievurderinger`), også
--    når et ønske endres uten at kalenderen endres: en godkjenning som går
--    bort eller kommer til, endrer hvilke datoer som er «Ferie uten
--    ledergodkjenning» (A2F-11).
-- 2. En godkjent dato som mister ferien mens ferieplanleggingen er slått av i
--    oppsettet, mister godkjenningen og gir en sak som ellers (A2F-01).
-- 3. Et avslag som omgjøres, gir registreringene tilbake med klokkeslettet,
--    merknaden og låsen de hadde (A2F-05).
-- 4. Beskjeden «godkjent» gjelder bare så lenge minst én dato har
--    godkjenningen fra vedtaket (A2F-12).
-- 5. En ny ønskestatus nullstiller de foreløpige vurderingene av ønsker
--    (A2F-09).
-- 6. Ferieansvaret opphører når medlemskapet avsluttes, og må gis på nytt
--    (A2V-03, A2F-04; samme regel som for de vaktplanansvarlige, K-TIL-5).

-- --- 1. Vurderingene nullstilles ett sted ------------------------------------------

-- Fjerner vurderingene hos medarbeideren som ikke lenger har et ønske med de
-- samme datoene, i nærheten av datoen (et forløp kan gå over fridager, så en
-- endring kan flytte endene til et ønske ved siden av). Uten ferieplanlegging
-- i oppsettet finnes ingen ønsker å måle mot, og vurderingene står til den er
-- på igjen.
create function personal.rydd_ferievurderinger(fagmiljo uuid, medarbeider uuid, dato date)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not exists (
    select 1 from personal.ferievurderinger r
    where r.medarbeider_id = rydd_ferievurderinger.medarbeider
      and rydd_ferievurderinger.dato between r.fra - 31 and r.til + 31
  ) or personal.ferieoppsett(rydd_ferievurderinger.fagmiljo) is null then
    return;
  end if;
  perform personal.las_ferieonsker(rydd_ferievurderinger.medarbeider);
  delete from personal.ferievurderinger r
  where r.medarbeider_id = rydd_ferievurderinger.medarbeider
    and rydd_ferievurderinger.dato between r.fra - 31 and r.til + 31
    and not exists (
      select 1 from personal.ferieonsker(rydd_ferievurderinger.fagmiljo, rydd_ferievurderinger.medarbeider) w
      where w.art = r.art and w.fra = r.fra and w.til = r.til and w.datoer = r.datoer);
end;
$$;

revoke all on function personal.rydd_ferievurderinger(uuid, uuid, date) from public, anon, authenticated, service_role;

-- En godkjenning som går bort eller kommer til, endrer ønskene av arten
-- `ferie` uten at noen registrering endres (omgjøringen i Arkiv, vedtakene),
-- så utløseren på registreringene ser det ikke. Utløseren er utsatt til
-- transaksjonen er ferdig, som utløserne på `oppforinger`: omgjøringen
-- sletter godkjenningene før den endrer registreringene, og bekreftelsen
-- skriver kalenderen før godkjenningene, så ønskene underveis er ikke de som
-- blir stående. Oppryddingen måles mot slutt-tilstanden.
create function personal.ferievurderinger_etter_godkjenning()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  g personal.feriegodkjenninger := coalesce(new, old);
begin
  perform personal.rydd_ferievurderinger(g.fagmiljo_id, g.medarbeider_id, g.dato);
  return null;
end;
$$;

revoke all on function personal.ferievurderinger_etter_godkjenning() from public, anon, authenticated, service_role;

create constraint trigger feriegodkjenninger_vurderinger
after insert or delete on personal.feriegodkjenninger
deferrable initially deferred
for each row execute function personal.ferievurderinger_etter_godkjenning();

-- --- 2. Godkjenningen følger datoen også når planleggingen er av --------------------

-- Som 20261218140000_personal_ferie_endringer.sql, men feriestatusen er den
-- fra den siste versjonen av oppsettet som hadde ferieplanleggingen (den
-- `personal.oppsett_feriestatus` holder fast), så en godkjent dato som mister
-- ferien mens planleggingen er slått av, mister godkjenningen og gir saken.
-- Før gikk funksjonen ut uten å gjøre noe, og godkjenningen ble liggende og
-- gjaldt en ny, uvurdert ferie på datoen når planleggingen kom på igjen.
create or replace function personal.ferie_etter_dagendring(fagmiljo uuid, medarbeider uuid, dato date)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  g personal.feriegodkjenninger;
  m personal.medarbeidere;
  aktor constant uuid := (select auth.uid());
  feriestatus text;
  avklart boolean;
  som uuid;
begin
  select * into g from personal.feriegodkjenninger x
  where x.medarbeider_id = ferie_etter_dagendring.medarbeider and x.dato = ferie_etter_dagendring.dato
  for update;
  if found then
    select o.regler -> 'vacation' ->> 'vacationStatus' into feriestatus
    from personal.oppsett o
    where o.fagmiljo_id = ferie_etter_dagendring.fagmiljo and o.regler ? 'vacation'
    order by o.versjon desc
    limit 1;
  end if;
  if feriestatus is not null and not exists (
    select 1 from personal.oppforinger o
    where o.medarbeider_id = ferie_etter_dagendring.medarbeider and o.dato = ferie_etter_dagendring.dato
      and o.status_id = feriestatus
  ) then
    delete from personal.feriegodkjenninger x where x.medarbeider_id = g.medarbeider_id and x.dato = g.dato;
    select * into m from personal.medarbeidere x where x.id = g.medarbeider_id;
    if coalesce(current_setting('personal.ferievedtak', true), '') <> 'ja'
       and g.dato >= personal.i_dag(g.fagmiljo_id)
       and personal.aktiv_paa(m, g.dato) then
      avklart := aktor is not null and personal.er_ferieansvarlig(g.fagmiljo_id, aktor);
      som := case when aktor is not null then personal.meg(g.fagmiljo_id, aktor) end;
      insert into personal.feriesaker as s (fagmiljo_id, medarbeider_id, vedtak_id, fjernet, endret_av, endret_som, avklart_kl, avklart_av, avklart_som)
      values (g.fagmiljo_id, g.medarbeider_id, g.vedtak_id, array[g.dato], aktor, som,
        case when avklart then now() end, case when avklart then aktor end, case when avklart then som end)
      on conflict on constraint feriesaker_en_per_transaksjon do update
      set fjernet = array(select distinct u from unnest(s.fjernet || excluded.fjernet) u order by 1);
    end if;
  end if;

  perform personal.rydd_ferievurderinger(ferie_etter_dagendring.fagmiljo, ferie_etter_dagendring.medarbeider, ferie_etter_dagendring.dato);
end;
$$;

-- --- 3. Omgjøringen av et avslag gir registreringene tilbake slik de var ------------

-- Som 20261218140000_personal_ferie_endringer.sql, men et avslag som omgjøres
-- (til «Ikke vurdert» eller godkjent), gir hver registrering tilbake med
-- klokkeslettet, merknaden og låsen den hadde da avslaget fjernet den:
-- loggraden med opphavet `ferieavslag` fra vedtakets transaksjon. Før kom et
-- halvdagsønske tilbake som en hel dag uten merknaden. Uten loggrad (ryddet
-- av oppbevaringstiden): bare statusen, som før.
create or replace function public.personal_omgjor_ferievedtak(fagmiljo uuid, vedtak uuid, beslutning text, datoer date[])
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  aktor constant uuid := (select auth.uid());
  som uuid;
  innst jsonb;
  v personal.ferievedtak;
  ds date[];
  ny uuid;
begin
  perform personal.krev_skrivetilgang(personal_omgjor_ferievedtak.fagmiljo, 'view');
  perform personal.krev_ferieansvar(personal_omgjor_ferievedtak.fagmiljo);
  if personal_omgjor_ferievedtak.beslutning is null or personal_omgjor_ferievedtak.beslutning not in ('godkjent', 'avvist', 'ikke_vurdert') then
    raise exception 'Ukjent beslutning.' using errcode = '22023';
  end if;
  innst := personal.ferieoppsett(personal_omgjor_ferievedtak.fagmiljo);
  if innst is null then
    raise exception 'Fagmiljøet har ikke ferieplanlegging i oppsettet.' using errcode = '22023';
  end if;
  select * into v from personal.ferievedtak x
  where x.id = personal_omgjor_ferievedtak.vedtak and x.fagmiljo_id = personal_omgjor_ferievedtak.fagmiljo;
  if not found then
    raise exception 'Ukjent vedtak.' using errcode = '22023';
  end if;
  if v.beslutning = personal_omgjor_ferievedtak.beslutning then
    raise exception 'Vedtaket har alt den beslutningen.' using errcode = '22023';
  end if;

  perform set_config('personal.ferievedtak', 'ja', true);
  -- Låsene i samme rekkefølge som en endring i kalenderen: oppsettet, datoene, så ønskene.
  perform personal.las_oppsett(personal_omgjor_ferievedtak.fagmiljo);
  perform personal.las_dag(personal_omgjor_ferievedtak.fagmiljo, d) from (select distinct d from unnest(v.datoer) d order by 1) x;
  perform personal.las_ferieonsker(v.medarbeider_id);
  select * into v from personal.ferievedtak x where x.id = v.id for update;
  if v.opphevet_kl is not null then
    raise exception 'Vedtaket er alt omgjort. Hent arkivet på nytt.' using errcode = 'PT409';
  end if;
  ds := personal.ferie_omgjorbare(v);
  if ds is distinct from array(select distinct d from unnest(personal_omgjor_ferievedtak.datoer) d order by 1) then
    raise exception 'Kalenderen er endret siden arkivet ble hentet. Hent det på nytt.' using errcode = 'PT409';
  end if;
  if cardinality(ds) = 0 then
    raise exception 'Ingen av dagene kan endres: kalenderen er endret siden vedtaket.' using errcode = '22023';
  end if;

  som := personal.meg(personal_omgjor_ferievedtak.fagmiljo, aktor);
  update personal.ferievedtak x set opphevet_kl = now(), opphevet_av = aktor, opphevet_som = som where x.id = v.id;

  if v.beslutning = 'godkjent' then
    delete from personal.feriegodkjenninger g where g.vedtak_id = v.id and g.dato = any (ds);
    update personal.feriesaker s set avklart_kl = now(), avklart_av = aktor, avklart_som = som
    where s.vedtak_id = v.id and s.avklart_kl is null;
    if personal_omgjor_ferievedtak.beslutning = 'avvist' then
      -- Fjernet som en avvisning (`ferieavslag` i loggen, skjult i historikken for andre).
      perform set_config('personal.opphav', 'ferieavslag', true);
      perform personal.skriv_kalender_internt(personal_omgjor_ferievedtak.fagmiljo, (
        select jsonb_agg(jsonb_build_object('medarbeider', o.medarbeider_id, 'dato', o.dato, 'oppforing', o.id, 'revisjon', o.revisjon, 'status', null)
          order by o.dato)
        from personal.oppforinger o
        where o.medarbeider_id = v.medarbeider_id and o.dato = any (ds) and o.status_id = innst ->> 'vacationStatus'));
      perform set_config('personal.opphav', '', true);
      ny := personal.ferie_vedta(personal_omgjor_ferievedtak.fagmiljo, v.medarbeider_id, v.art, 'avvist', ds, null, v.id);
    elsif v.art = 'onske' then
      perform personal.skriv_kalender_internt(personal_omgjor_ferievedtak.fagmiljo, (
        select jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
            'medarbeider', o.medarbeider_id, 'dato', o.dato, 'oppforing', o.id, 'revisjon', o.revisjon, 'status', innst ->> 'wishStatus',
            'tid', case when o.fra_min is not null then jsonb_build_object('start', o.fra_min, 'end', o.til_min) end,
            'merknad', o.merknad, 'laast', o.laast))
          order by o.dato)
        from personal.oppforinger o
        where o.medarbeider_id = v.medarbeider_id and o.dato = any (ds) and o.status_id = innst ->> 'vacationStatus'));
    end if;
  else
    update personal.ferieavslag a set slettet_kl = coalesce(a.slettet_kl, now()) where a.vedtak_id = v.id;
    -- Dagene er ledige, så hver registrering legges inn som ny (registreringsformen).
    perform personal.skriv_kalender_internt(personal_omgjor_ferievedtak.fagmiljo, (
      select jsonb_agg(
          jsonb_strip_nulls(jsonb_build_object('tid', e.foer -> 'tid', 'merknad', e.foer -> 'merknad', 'laast', e.foer -> 'laast'))
          || jsonb_build_object('medarbeider', v.medarbeider_id, 'dato', d, 'oppforing', null, 'revisjon', null, 'status',
            case when personal_omgjor_ferievedtak.beslutning = 'godkjent' or v.art = 'ferie' then innst ->> 'vacationStatus' else innst ->> 'wishStatus' end)
        order by d, e.id)
      from unnest(ds) d
      left join personal.endringer e
        on e.fagmiljo_id = v.fagmiljo_id and e.medarbeider_id = v.medarbeider_id and e.dato = d
       and e.opphav = 'ferieavslag' and e.etter is null and e.kl = v.vedtatt_kl));
    if personal_omgjor_ferievedtak.beslutning = 'godkjent' then
      ny := personal.ferie_vedta(personal_omgjor_ferievedtak.fagmiljo, v.medarbeider_id, v.art, 'godkjent', ds, null, v.id);
    end if;
  end if;
  return jsonb_build_object('vedtak', ny, 'datoer', to_jsonb(ds));
end;
$$;

-- --- 4. Beskjeden «godkjent» følger godkjenningen ----------------------------------

-- Som 20261218130000_personal_ferie_beskjeder.sql, men en beskjed om en
-- godkjenning gjelder bare så lenge minst én dato har godkjenningen fra
-- vedtaket. Før sto «Ferieønsket ditt er godkjent» etter at ferien og
-- godkjenningene var borte (medlemskapet avsluttet, første arbeidsdag flyttet
-- over ferien, eller medarbeideren selv fjernet ferien). I plpgsql, siden den
-- kalles per beskjed fra andre funksjoner (supabase/AGENTS.md).
create or replace function personal.feriebeskjed_gjelder(vedtak uuid, beslutning text)
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  return exists (
    select 1 from personal.ferievedtak v
    where v.id = feriebeskjed_gjelder.vedtak and v.opphevet_kl is null
  ) and case feriebeskjed_gjelder.beslutning
    when 'avvist' then exists (
      select 1 from personal.ferieavslag a
      where a.vedtak_id = feriebeskjed_gjelder.vedtak and a.slettet_kl is null)
    when 'godkjent' then exists (
      select 1 from personal.feriegodkjenninger g
      where g.vedtak_id = feriebeskjed_gjelder.vedtak)
    else true
  end;
end;
$$;

comment on function personal.feriebeskjed_gjelder(uuid, text) is
  'Om beskjeden om et ferievedtak fortsatt er aktuell: vedtaket er ikke omgjort, et avslag har fortsatt markeringen sin, og en godkjenning gjelder fortsatt minst én dato (docs/personal.md §6.6).';

-- --- 5. En ny ønskestatus nullstiller vurderingene av ønsker -------------------------

-- §6.6: «En ny ønskestatus gir nye ønsker, så de foreløpige vurderingene som
-- ikke er bekreftet, nullstilles; gjennomgangen sier det.» Før ble de liggende
-- skjult og gjaldt igjen om statusen ble byttet tilbake. Sammenlignes med den
-- siste versjonen som hadde ferieplanleggingen, som `personal.oppsett_feriestatus`.
create function personal.oppsett_onskestatus()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  ny constant text := new.regler -> 'vacation' ->> 'wishStatus';
  forrige text;
begin
  if ny is null then
    return null;
  end if;
  select o.regler -> 'vacation' ->> 'wishStatus' into forrige
  from personal.oppsett o
  where o.fagmiljo_id = new.fagmiljo_id and o.versjon < new.versjon and o.regler ? 'vacation'
  order by o.versjon desc
  limit 1;
  if forrige is not null and forrige <> ny then
    -- Samme lås som vurderingen og bekreftelsen, medarbeiderne i fast rekkefølge.
    perform personal.las_ferieonsker(x.id)
    from (select distinct r.medarbeider_id as id from personal.ferievurderinger r
          where r.fagmiljo_id = new.fagmiljo_id and r.art = 'onske' order by 1) x;
    delete from personal.ferievurderinger r where r.fagmiljo_id = new.fagmiljo_id and r.art = 'onske';
  end if;
  return null;
end;
$$;

revoke all on function personal.oppsett_onskestatus() from public, anon, authenticated, service_role;

create trigger oppsett_onskestatus
after insert or update of regler on personal.oppsett
for each row execute function personal.oppsett_onskestatus();

-- --- 6. Ferieansvaret opphører med medlemskapet --------------------------------------

-- Utpekingen avsluttes når medarbeideren slutter (`aktiv_til` settes), og føres
-- i tilgangsloggen. Før sto raden åpen, så den som kom tilbake, var
-- ferieansvarlig igjen uten at noen hadde bestemt det, og listen over
-- ferieansvarlige viste en som ikke var medarbeider. Som for de
-- vaktplanansvarlige (K-TIL-5) må utpekingen gis på nytt.
create function personal.avslutt_ferieansvar()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  grunn constant text := current_setting('ousfar.tilgangsgrunn', true);
begin
  if exists (select 1 from personal.ferieansvarlige a where a.medarbeider_id = new.id and a.til is null) then
    perform set_config('ousfar.tilgangsgrunn', 'Personal: ikke lenger ferieansvarlig (medarbeideren har sluttet)', true);
    update personal.ferieansvarlige a set til = now(), avsluttet_av = intern.tilgangsaktor()
    where a.medarbeider_id = new.id and a.til is null;
    perform set_config('ousfar.tilgangsgrunn', coalesce(grunn, ''), true);
  end if;
  return null;
end;
$$;

revoke all on function personal.avslutt_ferieansvar() from public, anon, authenticated, service_role;

create trigger medarbeidere_ferieansvar
after update of aktiv_til on personal.medarbeidere
for each row when (new.aktiv_til is not null and new.aktiv_til is distinct from old.aktiv_til)
execute function personal.avslutt_ferieansvar();

-- Utpekingene som alt har overlevd: medarbeideren har sluttet, eller har
-- kommet tilbake i en periode som begynte etter utpekingen. Føres i
-- tilgangsloggen som de andre (uten aktør, som i migrasjoner ellers).
select set_config('ousfar.tilgangsgrunn', 'Personal: ikke lenger ferieansvarlig (medarbeideren hadde sluttet; #1105)', true);

update personal.ferieansvarlige a
set til = now()
from personal.medarbeidere m
where m.id = a.medarbeider_id
  and a.til is null
  and (
    m.aktiv_til is not null
    or (
      m.bruker_id is not null
      and not exists (
        select 1 from personal.medarbeiderperioder p
        where p.medarbeider_id = m.id and p.til is null
          and p.fra <= (a.fra at time zone coalesce((personal.gjeldende_oppsett(a.fagmiljo_id)).tidssone, 'Europe/Oslo'))::date
      )
    )
  );

select set_config('ousfar.tilgangsgrunn', '', true);
