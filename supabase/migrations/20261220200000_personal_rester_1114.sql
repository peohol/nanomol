-- Restene i sak 1114 fra kvalitetsrevisjonen (#1072), databasedelen:
--
-- A2H-07  Registreringene som fjernes når et medlemskap avsluttes, får opphavet
--         «medlemskap» i endringsloggen, så historikken forklarer hvorfor dagene
--         ble tomme (og fortsatt hvem som avsluttet).
-- A2V-04  En gjentakende aktivitet for utvalgte der ingen av dem er med i
--         kalenderen fremover, avsluttes fra dagen etter (som «Slett denne og
--         fremtidige»), med en føring i aktivitetsloggen.
-- A1-04   `personal_sett_fritak` tar statusen, så fritaket aldri settes på en
--         tilfeldig av flere registreringer samme dag.
-- A1-08   Påminnelsesnøkkelen har statusen, så to uthevede statuser samme dag
--         gir hver sin påminnelse.
-- A5-10   Vernet «andre statuser erstattes bare etter uttrykkelig valg» i
--         `personal_endre_perioder` velger en annen status enn den som byttes
--         (#900) når dagen har flere; før var valget alfabetisk.
-- A2H-06  `personal_gjenopprett` avviser det samme kallet to ganger uten noen
--         endring imellom, og registreringer utenfor tidsrommet (fridagene rundt
--         er tillatt, de følger perioden, #1109).

-- A2H-07 ------------------------------------------------------------------------------------------

-- validerer-eksisterende-rader: regelen godtar en verdi til ('medlemskap'); alle eldre rader har en av verdiene den gamle regelen godtok.
alter table personal.endringer drop constraint endringer_opphav;
alter table personal.endringer add constraint endringer_opphav
  check (opphav in ('fordeling', 'aktivitet', 'gjentakelse', 'system', 'ferieavslag', 'medlemskap'));

CREATE OR REPLACE FUNCTION personal.logg_oppforing()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  rad personal.oppforinger := coalesce(new, old);
  foer jsonb := case when tg_op <> 'INSERT' then personal.loggrad(old) end;
  etter jsonb := case when tg_op <> 'DELETE' then personal.loggrad(new) end;
  bruker constant uuid := (select auth.uid());
  publiserer constant text := nullif(current_setting('personal.publiserer', true), '');
  tilbake constant jsonb := nullif(current_setting('personal.gir_tilbake', true), '')::jsonb;
  opphav text;
begin
  if foer is distinct from etter then
    opphav := case
      -- En registrering som fjernes fordi medlemskapet avsluttes (`personal.avslutt_medarbeider`, #1114).
      when tg_op = 'DELETE' and current_setting('personal.opphav', true) = 'medlemskap' then 'medlemskap'
      -- Et ferieønske (eller egenregistrert ferie) som fjernes fordi det er avvist (`personal_bekreft_ferie`).
      when tg_op = 'DELETE' and current_setting('personal.opphav', true) = 'ferieavslag'
        and old.status_id in (
          select personal.ferieoppsett(old.fagmiljo_id) ->> 'wishStatus'
          union all select personal.ferieoppsett(old.fagmiljo_id) ->> 'vacationStatus'
        ) then 'ferieavslag'
      when tg_op <> 'DELETE' and publiserer is not null and exists (
        select 1 from personal.kladdceller c
        where c.kladd_id = publiserer::uuid and c.medarbeider_id = rad.medarbeider_id and c.dato = rad.dato and c.fra_forslag
      ) then 'fordeling'
      when tg_op <> 'DELETE' and new.aktivitet_rot is not null then 'aktivitet'
      when tg_op <> 'DELETE' and new.serie is not null
        and (bruker is null or current_setting('personal.opphav', true) = 'gjentakelse') then 'gjentakelse'
      when bruker is null then 'system'
    end;
    insert into personal.endringer (fagmiljo_id, medarbeider_id, dato, aktor, aktor_medarbeider, opphav, foer, etter, oppforing_id, gir_tilbake)
    values (rad.fagmiljo_id, rad.medarbeider_id, rad.dato, bruker,
      case when bruker is not null then personal.meg(rad.fagmiljo_id, bruker) end, opphav, foer, etter, rad.id,
      case when tg_op = 'INSERT' and tilbake is not null and new.aktivitet_rot is null then (
        select (t ->> 'oppforing')::uuid from jsonb_array_elements(tilbake) t
        where new.medarbeider_id = (t ->> 'medarbeider')::uuid and new.dato = (t ->> 'dato')::date and new.status_id = t ->> 'status'
        -- Flere like statuser samme dag (to møter): den med samme merknad og klokkeslett.
        order by new.merknad is not distinct from t -> 'foer' ->> 'merknad' desc,
          new.fra_min is not distinct from (t -> 'foer' -> 'tid' ->> 'start')::smallint desc
        limit 1) end);
  end if;
  return null;
end;
$function$;

-- A2V-04 ------------------------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION personal.avslutt_aktivitetsserie(s personal.aktivitetsserier, fra date)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
-- Serien slutter før `fra`: forekomstene fra datoen fjernes, de flyttede etter den faktiske datoen (felles for
-- «Slett denne og fremtidige» og et avsluttet medlemskap, #1114). Sant når noe ble fjernet.
declare
  m personal.aktivitetsserier;
  f record;
  noe boolean := false;
begin
  m := personal.segment_fra(s, avslutt_aktivitetsserie.fra);
  -- De flyttede forekomstene følger den faktiske datoen.
  for f in select * from personal.flyttet_over(s, avslutt_aktivitetsserie.fra) loop
    noe := noe or f.etter;
    if f.etter then
      update personal.aktivitetsunntak x
      set art = 'slettet', ny_dato = null, dager = null, fra_min = null, til_min = null, kategori_id = null, tittel = null, beskrivelse = null, malgruppe = null
      where x.serie_id = (f.serie).id and x.dato = f.dato;
    else
      perform personal.los_forekomst(f.serie, f.dato, (f.serie).eier);
    end if;
  end loop;
  delete from personal.aktivitetsserier x where x.id in (select y.id from personal.utloste_fra(s, avslutt_aktivitetsserie.fra) y);
  noe := noe or found;
  if m.id is not null then
    noe := true;
    delete from personal.aktivitetsserier x where x.id = any (array(select y.id from personal.senere_segmenter(m) y));
    delete from personal.aktivitetsunntak u where u.serie_id = m.id and u.dato >= avslutt_aktivitetsserie.fra;
    if personal.forste_aktivitetsdato(m, personal.aktivitetens_fra(m)) >= avslutt_aktivitetsserie.fra then
      delete from personal.aktivitetsserier x where x.id = m.id;
    else
      update personal.aktivitetsserier x
      set slutt = avslutt_aktivitetsserie.fra - 1, endret_av = (select auth.uid()), endret_kl = now()
      where x.id = m.id;
    end if;
  end if;
  return noe;
end;
$function$;

revoke all on function personal.avslutt_aktivitetsserie(personal.aktivitetsserier, date) from public, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.personal_slett_aktivitet(fagmiljo uuid, serie uuid, revisjon integer, omfang text, dato date)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  i_dag date;
  s personal.aktivitetsserier;
  vist personal.aktivitetsserier;
  foer jsonb;
  d date;
  fra date;
  noe boolean := false;
begin
  perform personal.krev_skrivetilgang(personal_slett_aktivitet.fagmiljo, 'createActivity');
  perform intern.krev_funksjon('personal-aktiviteter', personal_slett_aktivitet.fagmiljo);
  perform personal.krev_endringsomfang(personal_slett_aktivitet.omfang);
  s := personal.las_aktivitet(personal_slett_aktivitet.fagmiljo, personal_slett_aktivitet.serie, personal_slett_aktivitet.revisjon);
  i_dag := personal.i_dag(personal_slett_aktivitet.fagmiljo);
  foer := personal.rot_json(s.rot, false);

  if s.regel is null then
    delete from personal.aktivitetsserier x where x.id = s.id;
    d := s.start;
  elsif personal_slett_aktivitet.omfang = 'bare_denne' then
    d := personal.effektiv_dato(s, personal_slett_aktivitet.dato);
    if d is null then
      raise exception 'Forekomsten finnes ikke i serien.' using errcode = '22023';
    end if;
    insert into personal.aktivitetsunntak as u (serie_id, dato, art) values (s.id, personal_slett_aktivitet.dato, 'slettet')
    on conflict on constraint aktivitetsunntak_pkey do update
    set art = 'slettet', ny_dato = null, dager = null, fra_min = null, til_min = null, kategori_id = null, tittel = null, beskrivelse = null, malgruppe = null;
  else
    if personal_slett_aktivitet.omfang = 'fremtidige' then
      vist := personal.forekomst(s, personal_slett_aktivitet.dato);
      if vist.id is null then
        raise exception 'Forekomsten finnes ikke i serien.' using errcode = '22023';
      end if;
      fra := vist.start;
    else
      fra := i_dag;
    end if;
    d := fra;
    noe := personal.avslutt_aktivitetsserie(s, fra);
    if not noe then
      raise exception 'Serien har ingen forekomster fra datoen.' using errcode = '22023';
    end if;
  end if;

  return personal.logg_aktivitet(personal_slett_aktivitet.fagmiljo, s.rot, 'slettet', personal_slett_aktivitet.omfang, d, foer);
end;
$function$;

CREATE OR REPLACE FUNCTION personal.avslutt_medarbeider(medarbeider uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  m personal.medarbeidere;
  dag date;
  siste personal.medarbeiderperioder;
  s personal.aktivitetsserier;
  foer jsonb;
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
  -- Det som fjernes, føres med opphavet «medlemskap» (#1114).
  perform set_config('personal.opphav', 'medlemskap', true);
  perform personal.avslutt_statusserier(m.id, dag);
  perform set_config('personal.serieoperasjon', 'ja', true);
  delete from personal.oppforinger o where o.medarbeider_id = m.id and o.dato > dag;
  perform set_config('personal.serieoperasjon', '', true);
  perform set_config('personal.opphav', '', true);
  delete from personal.kvalifikasjoner k where k.medarbeider_id = m.id and k.fra > dag;
  update personal.kvalifikasjoner k set til = dag where k.medarbeider_id = m.id and (k.til is null or k.til > dag);
  update personal.medarbeidere x set revisjon = x.revisjon + 1 where x.id = m.id;
  perform personal.logg_innstilling(m, 'medlemskap', jsonb_build_object('aktiv', true), jsonb_build_object('aktiv', false, 'til', dag));
  -- En gjentakende aktivitet for utvalgte der ingen er med fremover, slutter i dag (#1114, A2V-04): den siste delen
  -- av serien avgjør. Ryddingen er systemets, ikke den som avslutter: den gjelder hele serien
  -- (`personal.aktivitetsopprydding`, `personal.aktivitetsmyndighet`).
  perform set_config('personal.aktivitetsopprydding', 'ja', true);
  for s in
    -- Seriens siste del først, så målgruppen: en senere del med andre deltakere står (avslutningen tar de senere delene).
    select * from (
      select distinct on (x.rot) x.* from personal.aktivitetsserier x
      where x.fagmiljo_id = m.fagmiljo_id and x.omfang_type = 'fagmiljo' and x.regel is not null and x.opprinnelig is null
      order by x.rot, coalesce(x.gyldig_fra, x.start) desc
    ) x
    where x.malgruppe ->> 'type' = 'personer' and coalesce(x.malgruppe -> 'personer', '[]'::jsonb) ? m.id::text
  loop
    continue when (s.slutt is not null and s.slutt <= dag) or exists (
      select 1 from jsonb_array_elements_text(s.malgruppe -> 'personer') p (id)
      join personal.medarbeidere y on y.id::text = p.id
      where personal.aktiv_fremover(y, dag)
    );
    perform personal.las_rot(s.rot);
    foer := personal.rot_json(s.rot, false);
    if personal.avslutt_aktivitetsserie(s, dag + 1) then
      perform personal.logg_aktivitet(m.fagmiljo_id, s.rot, 'slettet', 'fremtidige', dag + 1, foer);
    end if;
  end loop;
  perform set_config('personal.aktivitetsopprydding', '', true);
end;
$function$;

CREATE OR REPLACE FUNCTION personal.aktivitetsmyndighet(omfang_type text, fagmiljo uuid, gruppe uuid, eier uuid, bruker uuid, OUT administrere boolean, OUT overfore boolean)
 RETURNS record
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  r text;
begin
  administrere := false;
  overfore := false;
  -- Ryddingen når et medlemskap avsluttes (`personal.avslutt_medarbeider`, #1114) gjelder hele serien, uansett hvem
  -- som avslutter; innstillingen settes bare der, for resten av transaksjonen og tilbake etterpå.
  if aktivitetsmyndighet.omfang_type = 'fagmiljo' and current_setting('personal.aktivitetsopprydding', true) = 'ja' then
    administrere := true;
    return;
  end if;
  if aktivitetsmyndighet.omfang_type <> 'fagmiljo' or aktivitetsmyndighet.bruker is null then
    return;
  end if;
  r := personal.rolle(aktivitetsmyndighet.fagmiljo, aktivitetsmyndighet.bruker);
  if r is null or not intern.funksjon_tilgjengelig('personal-aktiviteter', aktivitetsmyndighet.fagmiljo, aktivitetsmyndighet.bruker) then
    return;
  end if;
  -- Alltid sann eller usann: en aktivitet uten eier (kontoen er slettet) forvaltes
  -- bare av den lokale administratoren.
  -- `eier` er eieridentiteten (`personal.eierident`): kontoen, eller kontoen
  -- «som» en syntetisk medarbeider i et testmiljø.
  administrere := coalesce(personal.kan(r, 'manageActivities'), false)
    or coalesce(aktivitetsmyndighet.eier = personal.aktivitetsident(aktivitetsmyndighet.fagmiljo, aktivitetsmyndighet.bruker), false);
  overfore := coalesce(personal.kan(r, 'transferActivity'), false);
end;
$function$;

-- A1-04 ------------------------------------------------------------------------------------------

drop function public.personal_sett_fritak(uuid, uuid, date, boolean, bigint, bigint);

CREATE OR REPLACE FUNCTION public.personal_sett_fritak(fagmiljo uuid, medarbeider uuid, dato date, fritak boolean, forventet_revisjon bigint, forventet_fritak_revisjon bigint, status text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  r constant text := personal.krev_skrivetilgang(personal_sett_fritak.fagmiljo, 'manageExemption');
  o personal.oppforinger;
  kandidater integer;
begin
  if personal_sett_fritak.fritak is null then
    raise exception 'Fritaket må være ja eller nei.' using errcode = '22023';
  end if;
  if personal_sett_fritak.dato is null then
    raise exception 'Fant ikke registreringen.' using errcode = '22023';
  end if;
  -- Låsene i samme rekkefølge som endringene: oppsettet, datoen, så raden.
  perform personal.las_oppsett(personal_sett_fritak.fagmiljo);
  perform personal.las_dag(personal_sett_fritak.fagmiljo, personal_sett_fritak.dato);
  -- Registreringen med statusen; uten status den eneste den dagen som kan ha administrativt vaktfritak (#1114, A1-04).
  select count(*) into kandidater from personal.oppforinger x
  where x.fagmiljo_id = personal_sett_fritak.fagmiljo and x.medarbeider_id = personal_sett_fritak.medarbeider
    and x.dato = personal_sett_fritak.dato
    and (personal_sett_fritak.status is null or x.status_id = personal_sett_fritak.status)
    and (personal_sett_fritak.status is not null
      or (personal.statusdef(personal.regler_for(x.fagmiljo_id, x.dato), x.status_id) ->> 'dutyExemption') = 'administrative');
  if kandidater > 1 then
    raise exception 'Dagen har flere statuser som kan ha vaktfritak. Velg statusen.' using errcode = '22023';
  end if;
  select * into o from personal.oppforinger x
  where x.fagmiljo_id = personal_sett_fritak.fagmiljo and x.medarbeider_id = personal_sett_fritak.medarbeider
    and x.dato = personal_sett_fritak.dato
    and (personal_sett_fritak.status is null or x.status_id = personal_sett_fritak.status)
  order by (personal.statusdef(personal.regler_for(x.fagmiljo_id, x.dato), x.status_id) ->> 'dutyExemption') is distinct from 'administrative', x.id
  limit 1
  for update;
  if not found then
    raise exception 'Fant ikke registreringen.' using errcode = '22023';
  end if;
  if o.revisjon is distinct from forventet_revisjon or o.fritak_revisjon is distinct from forventet_fritak_revisjon then
    raise exception 'Kalenderen er endret av en annen siden den ble hentet. Hent den på nytt.' using errcode = 'PT409';
  end if;
  if (personal.statusdef(personal.regler_for(o.fagmiljo_id, o.dato), o.status_id) ->> 'dutyExemption') is distinct from 'administrative' then
    raise exception 'Statusen kan ikke ha administrativt vaktfritak.' using errcode = '22023';
  end if;
  update personal.oppforinger x set fritak = personal_sett_fritak.fritak where x.id = o.id returning * into o;
  return personal.oppforing_json(o, true);
end;
$function$;

revoke all on function public.personal_sett_fritak(uuid, uuid, date, boolean, bigint, bigint, text) from public, anon, authenticated, service_role;
grant execute on function public.personal_sett_fritak(uuid, uuid, date, boolean, bigint, bigint, text) to authenticated;

-- A1-08 ------------------------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION personal.paaminnelsesvarsler(fagmiljo uuid, bruker uuid, dato date DEFAULT NULL::date)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select coalesce(jsonb_agg(jsonb_build_object(
    'bruker', paaminnelsesvarsler.bruker,
    'fagmiljo', paaminnelsesvarsler.fagmiljo,
    -- Med statusen: to uthevede statuser samme dag gir hver sin påminnelse (#1114, A1-08).
    'nokkel', personal.paaminnelsesprefiks(paaminnelsesvarsler.fagmiljo, paaminnelsesvarsler.bruker, o.dato) || p.dager_foer || ':' || to_char(p.kl, 'HH24MI') || ':' || o.status_id,
    'tittel', case when vis.oppgave
      then (personal.statusdef(r.regler, o.status_id) ->> 'name') || ' ' || personal.dagfrase(o.dato, p.dager_foer)
      else 'Påminnelse fra kalenderen' end,
    'tekst', case when vis.oppgave
      then 'Påminnelse fra kalenderen.'
      else 'Du har en vakt eller oppgave i kalenderen. Trykk for å se den.' end,
    'sti', personal.dagsti(paaminnelsesvarsler.fagmiljo, o.dato),
    'kl', ((o.dato - p.dager_foer) + p.kl) at time zone g.tidssone,
    'data', jsonb_build_object('medarbeider', o.medarbeider_id, 'dato', o.dato, 'status', o.status_id, 'dager', p.dager_foer, 'kl', to_char(p.kl, 'HH24:MI'))
  ) order by o.dato, p.dager_foer desc, p.kl), '[]'::jsonb)
  from personal.gjeldende_oppsett(paaminnelsesvarsler.fagmiljo) g
  cross join (select personal.viser_oppgave(paaminnelsesvarsler.fagmiljo) as oppgave) vis
  cross join (select personal.meg(paaminnelsesvarsler.fagmiljo, paaminnelsesvarsler.bruker) as id) meg
  join personal.oppforinger o
    on o.fagmiljo_id = paaminnelsesvarsler.fagmiljo and o.medarbeider_id = meg.id
  cross join lateral (select (personal.oppsett_for(o.fagmiljo_id, o.dato)).regler) r
  join personal.paaminnelser p
    on p.fagmiljo_id = o.fagmiljo_id and p.bruker_id = paaminnelsesvarsler.bruker and p.status_id = o.status_id
  where g.versjon is not null
    and o.dato >= personal.i_dag(paaminnelsesvarsler.fagmiljo)
    and (paaminnelsesvarsler.dato is null or o.dato = paaminnelsesvarsler.dato)
    and personal.er_oppgave(r.regler, o.status_id)
$function$;

-- Påminnelsene som alt er planlagt eller sendt, får det nye leddet, så planleggingen etter utrullingen
-- kjenner dem igjen og ikke sender en påminnelse som alt er sendt, en gang til.
update intern.enhetsvarsler v set nokkel = v.nokkel || ':' || (v.data ->> 'status')
where v.formal = 'kalender' and v.nokkel like 'p:%' and v.data ? 'status'
  and v.nokkel not like '%:' || (v.data ->> 'status');


-- A5-10 ------------------------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.personal_endre_perioder(fagmiljo uuid, endring jsonb, valg jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
      -- I registreringsformen (#1028) er det registreringen endringen gjelder (`oppforing`) eller dem kladdcellen
      -- erstatter (`erstatter`); de andre den dagen står. Ellers hele dagen, som før.
      if x ? 'oppforing' then
        select o.status_id into gammel from personal.oppforinger o
        where o.fagmiljo_id = f and o.medarbeider_id = m and o.id = case when x ->> 'oppforing' ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then (x ->> 'oppforing')::uuid end;
      elsif x ? 'erstatter' and jsonb_typeof(x -> 'erstatter') = 'array' then
        select o.status_id into gammel from personal.oppforinger o
        where o.fagmiljo_id = f and o.medarbeider_id = m and o.dato = (x ->> 'dato')::date and o.status_id <> status
          and o.id in (select (e ->> 'oppforing')::uuid from jsonb_array_elements(x -> 'erstatter') e where e ->> 'oppforing' ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$')
        order by o.status_id is not distinct from b_status, o.status_id
        limit 1;
      else
        select coalesce(
          (select coalesce(c.status_id, '') from personal.kladdceller c
           where c.fagmiljo_id = f and c.medarbeider_id = m and c.dato = (x ->> 'dato')::date and c.dato >= personal.i_dag(f)),
          (select o.status_id from personal.oppforinger o
           where o.fagmiljo_id = f and o.medarbeider_id = m and o.dato = (x ->> 'dato')::date and o.status_id <> status
           -- Med flere statuser samme dag: en annen enn den som byttes (#900), så vernet ikke hoppes over (#1114, A5-10).
           order by o.status_id is not distinct from b_status, o.status_id limit 1),
          (select o.status_id from personal.oppforinger o where o.fagmiljo_id = f and o.medarbeider_id = m and o.dato = (x ->> 'dato')::date limit 1))
        into gammel;
      end if;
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
$function$;

-- A2H-06 -----------------------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.personal_gjenopprett(fagmiljo uuid, endringer jsonb, gjenoppretting jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  f constant uuid := personal_gjenopprett.fagmiljo;
  r constant text := personal.krev_skrivetilgang(f, 'editCalendar');
  med_fritak constant boolean := personal.kan(r, 'manageExemption');
  g constant jsonb := personal_gjenopprett.gjenoppretting;
  m uuid;
  g_omfang text;
  g_fra date;
  g_til date;
  g_tilstand timestamptz;
  g_foer boolean;
  svar jsonb;
  rene jsonb;
  bort jsonb;
  fra_aktivitet jsonb;
begin
  if jsonb_typeof(g) is distinct from 'object'
     or exists (select 1 from jsonb_object_keys(g) k where k not in ('medarbeider', 'omfang', 'fra', 'til', 'tilstand_kl', 'tilstand_foer'))
     or jsonb_typeof(coalesce(g -> 'tilstand_foer', 'false'::jsonb)) <> 'boolean' then
    raise exception 'Gjenopprettingen har feil form.' using errcode = '22023';
  end if;
  begin
    m := (g ->> 'medarbeider')::uuid;
    g_omfang := g ->> 'omfang';
    g_fra := (g ->> 'fra')::date;
    g_til := (g ->> 'til')::date;
    g_tilstand := (g ->> 'tilstand_kl')::timestamptz;
    g_foer := coalesce((g ->> 'tilstand_foer')::boolean, false);
  exception when others then
    raise exception 'Gjenopprettingen har feil form.' using errcode = '22023';
  end;
  if m is null or g_fra is null or g_tilstand is null or (g_til is not null and g_til < g_fra)
     or g_omfang is null or g_omfang not in ('dag', 'periode', 'forekomst', 'fremtidige', 'gjentakelse') then
    raise exception 'Gjenopprettingen har feil form.' using errcode = '22023';
  end if;
  if not exists (select 1 from personal.medarbeidere x where x.id = m and x.fagmiljo_id = f) then
    raise exception 'Ukjent medarbeider.' using errcode = '22023';
  end if;
  if jsonb_typeof(endringer) is distinct from 'array'
     or exists (
       select 1 from jsonb_array_elements(endringer) x
       where jsonb_typeof(x) is distinct from 'object' or x -> 'endring' ->> 'medarbeider' is distinct from m::text
     ) then
    raise exception 'En gjenoppretting gjelder én medarbeider.' using errcode = '22023';
  end if;
  if exists (
    select 1 from jsonb_array_elements(endringer) x
    where x ? 'tomme' and (
      jsonb_typeof(x -> 'tomme') <> 'array' or jsonb_array_length(x -> 'tomme') > 400
      or exists (select 1 from jsonb_array_elements(x -> 'tomme') d where jsonb_typeof(d) <> 'string' or personal.som_dato(d #>> '{}') is null)
    )
  ) then
    raise exception 'Gjenopprettingen har feil form.' using errcode = '22023';
  end if;
  if g_tilstand > now() or not (
    exists (select 1 from personal.synlige_endringer(f, med_fritak) e where e.medarbeider_id = m and e.kl = g_tilstand)
    or exists (
      select 1 from personal.statusserier s join personal.statusseriehistorikk h on h.serie_id = s.id
      where s.fagmiljo_id = f and s.medarbeider_id = m and h.kl = g_tilstand
    )
  ) then
    raise exception 'Tilstanden som skal gjenopprettes, finnes ikke i historikken.' using errcode = '22023';
  end if;

  -- Det samme kallet to ganger uten noen endring imellom (#1114, A2H-06): et kall med bare nye serier har ingen
  -- revisjon som stopper det, så en ny serie ville ellers tatt over forekomstene og gitt to merker.
  if not exists (
    select 1 from jsonb_array_elements(endringer) x
    where jsonb_array_length(coalesce(x -> 'endring' -> 'celler', '[]'::jsonb)) > 0
      or jsonb_array_length(coalesce(x -> 'endring' -> 'kladd', '[]'::jsonb)) > 0
      or exists (select 1 from jsonb_array_elements(coalesce(x -> 'endring' -> 'serier', '[]'::jsonb)) s where s ->> 'art' is distinct from 'ny')
  ) and exists (
    select 1 from personal.gjenopprettinger x
    where x.fagmiljo_id = f and x.medarbeider_id = m and x.omfang = g_omfang and x.fra = g_fra
      and x.til is not distinct from g_til and x.tilstand_kl = g_tilstand and x.tilstand_foer = g_foer
      and not exists (select 1 from personal.endringer e where e.fagmiljo_id = f and e.medarbeider_id = m and e.kl > x.kl)
      and not exists (
        select 1 from personal.statusserier s join personal.statusseriehistorikk h on h.serie_id = s.id
        where s.fagmiljo_id = f and s.medarbeider_id = m and h.kl > x.kl
      )
  ) then
    raise exception 'Dette er alt gjenopprettet. Hent kalenderen på nytt.' using errcode = 'PT409';
  end if;
  -- Registreringene endringen rører, ligger i tidsrommet; fridagene rundt følger perioden (#1109).
  if exists (
    select 1 from jsonb_array_elements(endringer) x
    cross join lateral (
      select (c ->> 'dato')::date as dato from jsonb_array_elements(coalesce(x -> 'endring' -> 'celler', '[]'::jsonb)) c
      where (c ->> 'medarbeider')::uuid = m
      union all
      select personal.som_dato(d #>> '{}') from jsonb_array_elements(coalesce(x -> 'tomme', '[]'::jsonb)) d
    ) c
    where c.dato is not null and (c.dato < g_fra or c.dato > coalesce(g_til, 'infinity'::date))
      and personal.dagtype(personal.regler_for(f, c.dato), c.dato) = 'work'
  ) then
    raise exception 'Gjenopprettingen endrer dager utenfor tidsrommet.' using errcode = '22023';
  end if;

  -- Statusene medarbeideren har fra felles aktiviteter: en gjenoppretting fjerner eller erstatter dem aldri
  -- (docs/personal.md §8.7, A-REV-14). Planen utelater dagene; kontrollen til slutt holder regelen også for en
  -- plan som er regnet uten den.
  select coalesce(jsonb_agg(jsonb_build_array(o.dato, o.aktivitet_rot, o.aktivitet_dato, o.status_id)), '[]'::jsonb)
  into fra_aktivitet
  from personal.oppforinger o
  where o.medarbeider_id = m and o.aktivitet_rot is not null;

  select jsonb_agg(x - 'tomme' order by n) into rene from jsonb_array_elements(endringer) with ordinality z (x, n);
  svar := public.personal_endre_perioder_flere(f, rene);

  -- Dagene som skal stå tomme i en serie endringen skrev: forekomstene fjernes som vanlige endringer (de samme
  -- kontrollene og den samme loggføringen), og seriene i svaret leses på nytt med unntakene og revisjonene.
  select jsonb_agg(jsonb_build_object('medarbeider', o.medarbeider_id, 'dato', o.dato, 'revisjon', o.revisjon, 'status', null) order by o.dato)
  into bort
  from jsonb_array_elements(endringer) with ordinality z (x, n)
  cross join lateral jsonb_array_elements_text(coalesce(x -> 'tomme', '[]'::jsonb)) d (dato)
  join personal.oppforinger o
    on o.fagmiljo_id = f and o.medarbeider_id = m and o.dato = d.dato::date and o.dato >= personal.i_dag(f)
   and o.status_id = x -> 'endring' ->> 'status'
   and o.serie in (
     select (sv ->> 'id')::uuid from jsonb_array_elements(coalesce(svar -> (n - 1)::integer -> 'serier', '[]'::jsonb)) sv
     where jsonb_typeof(sv) = 'object'
   );
  if bort is not null then
    perform public.personal_endre_kalender_med_kladd(f, bort, '[]'::jsonb, '[]'::jsonb);
    select jsonb_agg(
      el.v || jsonb_build_object('serier', coalesce((
        select jsonb_agg(case when st.id is not null then personal.statusserie_json(st) else sv.v end order by sv.n)
        from jsonb_array_elements(coalesce(el.v -> 'serier', '[]'::jsonb)) with ordinality sv (v, n)
        left join personal.statusserier st on st.id = case when jsonb_typeof(sv.v) = 'object' then (sv.v ->> 'id')::uuid end
      ), '[]'::jsonb))
      order by el.n)
    into svar
    from jsonb_array_elements(svar) with ordinality el (v, n);
  end if;

  if exists (
    select 1 from jsonb_array_elements(fra_aktivitet) x
    where not exists (
      select 1 from personal.oppforinger o
      where o.medarbeider_id = m and o.dato = (x ->> 0)::date and o.aktivitet_rot = (x ->> 1)::uuid
        and o.aktivitet_dato = (x ->> 2)::date and o.status_id = x ->> 3
    )
  ) then
    raise exception 'En gjenoppretting erstatter ikke en status fra en felles aktivitet. Hent kalenderen på nytt og prøv igjen.'
      using errcode = '22023';
  end if;

  insert into personal.gjenopprettinger (fagmiljo_id, medarbeider_id, aktor, omfang, fra, til, tilstand_kl, tilstand_foer)
  values (f, m, (select auth.uid()), g_omfang, g_fra, g_til, g_tilstand, g_foer);
  return svar;
end;
$function$;
