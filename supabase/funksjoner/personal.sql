-- Funksjonene i skjemaet personal, slik migrasjonene gir dem: den gjeldende
-- definisjonen av hver, én gang. Generert av `npm run db:bilde`; endres med en
-- ny migrasjon, aldri her (docs/migrasjoner.md, «Øyeblikksbildet av funksjonene»).

CREATE OR REPLACE FUNCTION personal.abonnementsvalg_feil(valg jsonb)
 RETURNS text
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$
  select case
    when valg is null or jsonb_typeof(valg) <> 'object' then 'Ukjente valg for abonnementet.'
    when exists (select 1 from jsonb_object_keys(valg) k where k not in ('vakter', 'statuser', 'aktiviteter', 'statusvalg')) then 'Ukjente valg for abonnementet.'
    when jsonb_typeof(valg -> 'vakter') is distinct from 'boolean'
      or jsonb_typeof(valg -> 'statuser') is distinct from 'boolean'
      or jsonb_typeof(valg -> 'aktiviteter') is distinct from 'boolean'
      or jsonb_typeof(valg -> 'statusvalg') is distinct from 'object' then 'Ukjente valg for abonnementet.'
    when (select count(*) from jsonb_object_keys(valg -> 'statusvalg')) > 100 then 'Ukjente valg for abonnementet.'
    when exists (
      select 1 from jsonb_each(valg -> 'statusvalg') s
      where not (s.key ~ '^[a-z0-9]+(-[a-z0-9]+)*$' and char_length(s.key) <= 40) or jsonb_typeof(s.value) <> 'boolean'
    ) then 'Ukjente valg for abonnementet.'
    when not ((valg ->> 'vakter')::boolean or (valg ->> 'statuser')::boolean or (valg ->> 'aktiviteter')::boolean) then 'Velg minst én ting å abonnere på.'
  end
$function$;

CREATE OR REPLACE FUNCTION personal.aktiv_fremover(m personal.medarbeidere, dag date)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select case
    when m.syntetisk_navn is not null then m.aktiv_til is null or m.aktiv_til > dag
    else exists (select 1 from personal.medarbeiderperioder p where p.medarbeider_id = m.id and (p.til is null or p.til > dag))
  end
$function$;

CREATE OR REPLACE FUNCTION personal.aktiv_paa(m personal.medarbeidere, dag date)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select case
    when m.syntetisk_navn is not null then dag >= greatest(m.aktiv_fra, m.oppstart) and (m.aktiv_til is null or dag <= m.aktiv_til)
      and (m.slutt is null or dag <= m.slutt)
    else exists (
      select 1 from personal.medarbeiderperioder p
      where p.medarbeider_id = m.id and greatest(p.fra, p.oppstart) <= dag and (p.til is null or dag <= p.til)
        and (p.slutt is null or dag <= p.slutt)
    )
  end
$function$;

CREATE OR REPLACE FUNCTION personal.aktivitet_fra_bilde(e jsonb, unntak jsonb DEFAULT NULL::jsonb)
 RETURNS jsonb
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$
  select case when unntak is null then jsonb_build_object(
    'kategori', e -> 'kategori' ->> 'nokkel', 'tittel', e -> 'tittel', 'beskrivelse', e -> 'beskrivelse',
    'start', e -> 'start', 'dager', e -> 'dager', 'fra', e -> 'fra', 'til', e -> 'til',
    'regel', e -> 'regel', 'malgruppe', e -> 'malgruppe'
  ) else jsonb_build_object(
    'kategori', coalesce(unntak -> 'kategori' ->> 'nokkel', e -> 'kategori' ->> 'nokkel'),
    'tittel', coalesce(nullif(unntak -> 'tittel', 'null'::jsonb), e -> 'tittel'), 'beskrivelse', unntak -> 'beskrivelse',
    'start', unntak -> 'ny_dato', 'dager', unntak -> 'dager', 'fra', unntak -> 'fra', 'til', unntak -> 'til',
    'regel', null, 'malgruppe', coalesce(nullif(unntak -> 'malgruppe', 'null'::jsonb), e -> 'malgruppe')
  ) end
$function$;

CREATE OR REPLACE FUNCTION personal.aktivitetens_fra(s personal.aktivitetsserier)
 RETURNS date
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$ select coalesce(s.gyldig_fra, s.start) $function$;

CREATE OR REPLACE FUNCTION personal.aktivitetens_sletting(fagmiljo uuid, rot uuid)
 RETURNS personal.aktivitetslogg
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select l from personal.aktivitetslogg l
  where l.fagmiljo_id = aktivitetens_sletting.fagmiljo and l.rot = aktivitetens_sletting.rot
    and not exists (select 1 from personal.aktivitetsserier s where s.rot = aktivitetens_sletting.rot)
  order by l.id desc
  limit 1
$function$;

CREATE OR REPLACE FUNCTION personal.aktivitetsdatoer(s personal.aktivitetsserier, fra date, til date)
 RETURNS SETOF date
 LANGUAGE plpgsql
 IMMUTABLE
 SET search_path TO ''
AS $function$
declare
  a date := greatest(fra, personal.aktivitetens_fra(s));
  b date := least(til, coalesce(s.slutt, date '2099-12-31'));
  c date;
begin
  if s.regel is null then
    if s.start between fra and til then
      return next s.start;
    end if;
    return;
  end if;
  while a <= b loop
    c := least(b, a + 299);
    return query select d from personal.gjentakelse_datoer(s.start, s.regel, a, c) d;
    a := c + 1;
  end loop;
end;
$function$;

CREATE OR REPLACE FUNCTION personal.aktivitetsfeil(fagmiljo uuid, a jsonb, gammel_kategori text DEFAULT NULL::text)
 RETURNS text[]
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  feil text[] := '{}';
  f text;
  start date;
  dager integer;
  k personal.aktivitetskategorier;
begin
  if jsonb_typeof(a) is distinct from 'object'
     or exists (select 1 from jsonb_object_keys(a) x where x not in ('kategori', 'tittel', 'beskrivelse', 'start', 'dager', 'fra', 'til', 'regel', 'malgruppe'))
     or jsonb_typeof(a -> 'kategori') is distinct from 'string'
     or jsonb_typeof(a -> 'tittel') is distinct from 'string'
     or coalesce(jsonb_typeof(a -> 'beskrivelse'), 'null') not in ('string', 'null')
     or jsonb_typeof(a -> 'start') is distinct from 'string'
     or (a ->> 'start') !~ '^\d{4}-\d{2}-\d{2}$'
     or jsonb_typeof(a -> 'dager') is distinct from 'number'
     or (a ->> 'dager') !~ '^[0-9]{1,2}$'
     or coalesce(jsonb_typeof(a -> 'fra'), 'null') not in ('number', 'null')
     or coalesce(jsonb_typeof(a -> 'til'), 'null') not in ('number', 'null')
     or coalesce(a ->> 'fra', '0') !~ '^[0-9]{1,4}$'
     or coalesce(a ->> 'til', '0') !~ '^[0-9]{1,4}$'
     or coalesce(jsonb_typeof(a -> 'regel'), 'null') not in ('object', 'null') then
    return array['Aktiviteten har feil form.'];
  end if;
  begin
    start := (a ->> 'start')::date;
  exception when others then
    return array['Aktiviteten har feil form.'];
  end;
  dager := (a ->> 'dager')::integer;

  select * into k from personal.aktivitetskategorier x
  where x.omfang_type = 'fagmiljo' and x.fagmiljo_id = aktivitetsfeil.fagmiljo and x.nokkel = a ->> 'kategori';
  if k.id is null and not exists (
    select 1 from jsonb_array_elements(personal.standardkategorier()) s where s ->> 'nokkel' = a ->> 'kategori'
  ) or (k.id is not null and not k.aktiv and (a ->> 'kategori') is distinct from aktivitetsfeil.gammel_kategori) then
    feil := array_append(feil, 'Velg en kategori.');
  end if;
  f := personal.aktivitetstekstfeil(a ->> 'tittel', 'Tittelen', 80, true);
  if f is not null then feil := array_append(feil, f); end if;
  f := personal.aktivitetstekstfeil(a ->> 'beskrivelse', 'Beskrivelsen', 2000, false);
  if f is not null then feil := array_append(feil, f); end if;
  if start not between date '2000-01-01' and date '2099-12-31' then
    feil := array_append(feil, 'Datoen må være i årene 2000–2099.');
  end if;
  if dager not between 1 and 31 then
    feil := array_append(feil, 'En aktivitet kan vare fra 1 til 31 dager.');
  end if;
  f := personal.aktivitetstidfeil(dager, (a ->> 'fra')::integer, (a ->> 'til')::integer);
  if f is not null then feil := array_append(feil, f); end if;
  if jsonb_typeof(a -> 'regel') = 'object' then
    f := personal.gjentakelsesfeil(start, a -> 'regel');
    if f is not null then feil := array_append(feil, f); end if;
  end if;
  f := personal.malgruppefeil(aktivitetsfeil.fagmiljo, a -> 'malgruppe');
  if f is not null then feil := array_append(feil, f); end if;
  return feil;
end;
$function$;

CREATE OR REPLACE FUNCTION personal.aktivitetsforekomster(fagmiljo uuid, fra date, til date)
 RETURNS TABLE(serie_id uuid, rot uuid, opprinnelig date, dato date, dager smallint, fra_min smallint, til_min smallint, kategori_id uuid, tittel text, beskrivelse text, malgruppe jsonb, gjentas boolean, endret boolean, eier uuid)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  with s as (
    select x.* from personal.aktivitetsserier x
    where x.omfang_type = 'fagmiljo' and x.fagmiljo_id = aktivitetsforekomster.fagmiljo
      and x.start <= aktivitetsforekomster.til
      and (x.slutt is null or x.slutt >= aktivitetsforekomster.fra - 30)
  ),
  -- Arbeidskalenderen som gjelder hver dato: ett oppslag per kall (#1112).
  sp as (
    select v.fra, v.til, v.regler from personal.oppsettspenn(aktivitetsforekomster.fagmiljo) v
  )
  select s.id, s.rot, coalesce(s.opprinnelig, d), d, s.dager, s.fra_min, s.til_min, s.kategori_id, s.tittel, s.beskrivelse, s.malgruppe,
    s.regel is not null or s.opprinnelig is not null, s.opprinnelig is not null, personal.eierident(s.eier, s.eier_som)
  from s
  cross join lateral personal.aktivitetsdatoer(s, aktivitetsforekomster.fra - (s.dager - 1), aktivitetsforekomster.til) d
  where not exists (select 1 from personal.aktivitetsunntak u where u.serie_id = s.id and u.dato = d)
    -- En gjentakelse går bare på arbeidsdager til «Også på fridager» er valgt (#1159).
    and not (s.regel is not null and exists (
      select 1 from sp where d >= sp.fra and d < sp.til and personal.hoppes_over(sp.regler, s.regel, d)))
  union all
  select x.id, x.rot, u.dato, u.ny_dato, u.dager, u.fra_min, u.til_min, u.kategori_id, u.tittel, u.beskrivelse, u.malgruppe,
    true, true, personal.eierident(x.eier, x.eier_som)
  from personal.aktivitetsunntak u
  join personal.aktivitetsserier x on x.id = u.serie_id
  where u.art = 'endret' and x.omfang_type = 'fagmiljo' and x.fagmiljo_id = aktivitetsforekomster.fagmiljo
    and u.ny_dato <= aktivitetsforekomster.til and u.ny_dato + (u.dager - 1) >= aktivitetsforekomster.fra
    and u.dato >= personal.aktivitetens_fra(x)
$function$;

CREATE OR REPLACE FUNCTION personal.aktivitetsforing_json(foring personal.aktivitetslogg, alle boolean, ident uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select jsonb_strip_nulls(jsonb_build_object(
    'gjenoppretting', (
      select jsonb_build_object('versjon', g.versjon, 'foer', nullif(g.versjon_foer, false), 'omfang', g.omfang)
      from personal.aktivitetsgjenopprettinger g where g.logg_id = (foring).id
    )
  )) || jsonb_build_object(
    'id', (foring).id, 'rot', (foring).rot, 'tid', (foring).tid, 'handling', (foring).handling, 'omfang', (foring).omfang, 'dato', (foring).dato,
    'aktor', case when (foring).aktor is not null then jsonb_strip_nulls(jsonb_build_object(
      'id', (foring).aktor,
      'navn', personal.kontonavn((foring).aktor),
      'medarbeider', (select m.id from personal.medarbeidere m where m.fagmiljo_id = (foring).fagmiljo_id and m.bruker_id = (foring).aktor)
    )) end,
    'foer', case when alle then (foring).foer else personal.egne_deler((foring).foer, ident) end,
    'etter', case when alle then (foring).etter else personal.egne_deler((foring).etter, ident) end
  )
$function$;

CREATE OR REPLACE FUNCTION personal.aktivitetsgjenoppretting_uforanderlig()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if tg_op = 'DELETE' and current_setting('personal.rydder_aktiviteter', true) = 'ja' then
    return old;
  end if;
  raise exception 'Gjenopprettingene kan ikke endres.' using errcode = '23514';
end;
$function$;

CREATE OR REPLACE FUNCTION personal.aktivitetsident(fagmiljo uuid, bruker uuid)
 RETURNS uuid
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select personal.eierident(aktivitetsident.bruker, personal.simulert_medarbeider(aktivitetsident.fagmiljo, aktivitetsident.bruker))
$function$;

CREATE OR REPLACE FUNCTION personal.aktivitetslogg_uforanderlig()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if tg_op = 'UPDATE' and personal.bare_kontosletting(to_jsonb(old), to_jsonb(new), array['aktor']) then
    return new;
  end if;
  -- Kontoen fjernes fra bildene før og etter når den slettes
  -- (`personal.aktivitetslogg_uten_konto`); ingenting annet endres.
  if tg_op = 'UPDATE' and current_setting('personal.anonymiserer_aktivitetslogg', true) = 'ja'
     and (to_jsonb(old) - array['foer', 'etter']) = (to_jsonb(new) - array['foer', 'etter']) then
    return new;
  end if;
  -- Oppbevaringstiden (`personal.rydd_aktiviteter`), bare fra serveren.
  if tg_op = 'DELETE' and current_setting('personal.rydder_aktiviteter', true) = 'ja' then
    return old;
  end if;
  raise exception 'Endringsloggen for aktivitetene kan ikke endres.' using errcode = '23514';
end;
$function$;

CREATE OR REPLACE FUNCTION personal.aktivitetslogg_uten_konto()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform set_config('personal.anonymiserer_aktivitetslogg', 'ja', true);
  update personal.aktivitetslogg l
  set foer = personal.uten_konto(l.foer, old.id), etter = personal.uten_konto(l.etter, old.id)
  where strpos(coalesce(l.foer::text, '') || coalesce(l.etter::text, ''), old.id::text) > 0;
  perform set_config('personal.anonymiserer_aktivitetslogg', '', true);
  return old;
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

CREATE OR REPLACE FUNCTION personal.aktivitetsserie_for(s personal.aktivitetsserier)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select personal.aktivitetsserie_json(s) || jsonb_build_object('grense', case when s.opprinnelig is null then personal.myndighetsgrense(s) end)
$function$;

CREATE OR REPLACE FUNCTION personal.aktivitetsserie_json(s personal.aktivitetsserier, med_navn boolean DEFAULT true)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select jsonb_build_object(
    'id', s.id,
    'rot', s.rot,
    'revisjon', (select r.revisjon from personal.aktivitetsrotter r where r.rot = s.rot),
    'opprinnelig', s.opprinnelig,
    'omfang', personal.omfang_json(s.omfang_type, s.fagmiljo_id, s.gruppe_id),
    'kategori', personal.kategori_json(s.kategori_id),
    'tittel', s.tittel,
    'beskrivelse', s.beskrivelse,
    'start', s.start,
    'gyldig_fra', s.gyldig_fra,
    'slutt', s.slutt,
    'dager', s.dager,
    'fra', s.fra_min,
    'til', s.til_min,
    'regel', s.regel,
    'malgruppe', s.malgruppe,
    'eier', case when s.eier is not null then jsonb_build_object('id', s.eier)
      || case when s.eier_som is not null then jsonb_build_object('som', s.eier_som) else '{}' end
      || case when med_navn then jsonb_build_object('navn', coalesce(
        (select m.syntetisk_navn from personal.medarbeidere m where m.id = s.eier_som), personal.kontonavn(s.eier))) else '{}' end end,
    'opprettet_av', case when s.opprettet_av is not null then jsonb_build_object('id', s.opprettet_av) || case when med_navn then jsonb_build_object('navn', personal.kontonavn(s.opprettet_av)) else '{}' end end,
    'opprettet_kl', s.opprettet_kl,
    'endret_kl', s.endret_kl,
    'unntak', coalesce((
      select jsonb_agg(jsonb_build_object(
        'dato', u.dato, 'art', u.art, 'ny_dato', u.ny_dato, 'dager', u.dager, 'fra', u.fra_min, 'til', u.til_min,
        'kategori', case when u.kategori_id is not null then personal.kategori_json(u.kategori_id) end,
        'tittel', u.tittel, 'beskrivelse', u.beskrivelse, 'malgruppe', u.malgruppe
      ) order by u.dato)
      from personal.aktivitetsunntak u where u.serie_id = s.id
    ), '[]'::jsonb)
  )
$function$;

CREATE OR REPLACE FUNCTION personal.aktivitetsstatus_etter_fjerning()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if current_setting('personal.aktivitetsoperasjon', true) is distinct from 'ja' then
    perform personal.avstem_aktivitetsstatuser(old.fagmiljo_id, array[old.dato], old.medarbeider_id);
  end if;
  return null;
end;
$function$;

CREATE OR REPLACE FUNCTION personal.aktivitetsstatus_etter_ny()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if current_setting('personal.aktivitetsoperasjon', true) is distinct from 'ja' and exists (
    select 1 from personal.oppforinger o
    where o.medarbeider_id = new.medarbeider_id and o.dato = new.dato and o.aktivitet_rot is not null
  ) then
    perform personal.avstem_aktivitetsstatuser(new.fagmiljo_id, array[new.dato], new.medarbeider_id);
  end if;
  return null;
end;
$function$;

CREATE OR REPLACE FUNCTION personal.aktivitetsstatus_for_endring()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  forrige text;
begin
  if current_setting('personal.aktivitetsoperasjon', true) = 'ja' then
    return new;
  end if;
  -- En registrering tar bort statusen fra aktivitetene i cellen når de ikke kan stå sammen (#1028; med én status
  -- per dag alltid), også når en registrering får en ny status.
  if tg_op = 'INSERT' or (old.aktivitet_rot is null and new.status_id is distinct from old.status_id) then
    if tg_op = 'INSERT' then
      new.aktivitet_rot := null;
      new.aktivitet_dato := null;
      new.overstyrer_rot := null;
      new.overstyrer_dato := null;
    end if;
    if exists (
      select 1 from personal.oppforinger o
      where o.medarbeider_id = new.medarbeider_id and o.dato = new.dato and o.aktivitet_rot is not null and o.id <> new.id
        and not personal.kan_kombineres(personal.regler_for(new.fagmiljo_id, new.dato), o.status_id, new.status_id)
    ) then
      forrige := coalesce(current_setting('personal.aktivitetsoperasjon', true), '');
      perform set_config('personal.aktivitetsoperasjon', 'ja', true);
      delete from personal.oppforinger o
      where o.medarbeider_id = new.medarbeider_id and o.dato = new.dato and o.aktivitet_rot is not null and o.id <> new.id
        and not personal.kan_kombineres(personal.regler_for(new.fagmiljo_id, new.dato), o.status_id, new.status_id);
      perform set_config('personal.aktivitetsoperasjon', forrige, true);
    end if;
    if tg_op = 'INSERT' then
      return new;
    end if;
  end if;
  if old.aktivitet_rot is not null
     and (new.id, new.status_id, new.fra_min, new.til_min, new.merknad, new.laast, new.medarbeider_id, new.dato)
       is distinct from (old.id, old.status_id, old.fra_min, old.til_min, old.merknad, old.laast, old.medarbeider_id, old.dato) then
    new.overstyrer_rot := old.aktivitet_rot;
    new.overstyrer_dato := old.aktivitet_dato;
    new.aktivitet_rot := null;
    new.aktivitet_dato := null;
  else
    new.aktivitet_rot := old.aktivitet_rot;
    new.aktivitet_dato := old.aktivitet_dato;
    new.overstyrer_rot := old.overstyrer_rot;
    new.overstyrer_dato := old.overstyrer_dato;
  end if;
  return new;
end;
$function$;

CREATE OR REPLACE FUNCTION personal.aktivitetsstatusdatoer(fagmiljo uuid, rotter uuid[] DEFAULT NULL::uuid[])
 RETURNS date[]
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  with g as (
    select personal.i_dag(aktivitetsstatusdatoer.fagmiljo) as fra, personal.seriehorisont(aktivitetsstatusdatoer.fagmiljo) as til
  ),
  r as (
    select s.rot from personal.aktivitetsserier s
    where s.omfang_type = 'fagmiljo' and s.fagmiljo_id = aktivitetsstatusdatoer.fagmiljo
      and (aktivitetsstatusdatoer.rotter is null or s.rot = any (aktivitetsstatusdatoer.rotter))
      and (s.malgruppe ? 'status' or exists (
        select 1 from personal.aktivitetsunntak u where u.serie_id = s.id and u.malgruppe ? 'status'
      ))
  )
  select coalesce(array_agg(distinct d.dato order by d.dato), '{}')
  from (
    select o.dato from personal.oppforinger o, g
    where o.fagmiljo_id = aktivitetsstatusdatoer.fagmiljo and o.aktivitet_rot is not null
      and (aktivitetsstatusdatoer.rotter is null or o.aktivitet_rot = any (aktivitetsstatusdatoer.rotter))
      and o.dato between g.fra and g.til
    union
    select (f.dato + n)::date
    from g
    cross join lateral personal.aktivitetsforekomster(aktivitetsstatusdatoer.fagmiljo, g.fra, g.til) f
    cross join lateral generate_series(0, f.dager - 1) n
    where exists (select 1 from r) and f.rot in (select r.rot from r) and f.malgruppe ? 'status'
  ) d, g
  where d.dato between g.fra and g.til
$function$;

CREATE OR REPLACE FUNCTION personal.aktivitetsstatuser(fagmiljo uuid, datoer date[], medarbeider uuid DEFAULT NULL::uuid)
 RETURNS TABLE(medarbeider_id uuid, dato date, status_id text, fra_min smallint, til_min smallint, rot uuid, opprinnelig date, merknad text)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  with grenser as (
    select min(d) as fra, max(d) as til from unnest(aktivitetsstatuser.datoer) d
  ),
  f as (
    select o.*, (o.dato + g)::date as dag
    from grenser
    cross join lateral personal.aktivitetsforekomster(aktivitetsstatuser.fagmiljo, grenser.fra, grenser.til) o
    cross join lateral generate_series(0, o.dager - 1) g
    where grenser.fra is not null and o.malgruppe ? 'status' and (o.dato + g)::date = any (aktivitetsstatuser.datoer)
      and intern.funksjonstilstand('personal-aktiviteter', aktivitetsstatuser.fagmiljo) <> 'av'
  ),
  st as (
    select s.bruker_id, s.fra, s.til, s.stilling_id
    from grenser
    cross join lateral intern.stillingsperioder(array(
      select x.bruker_id from personal.medarbeidere x
      where x.fagmiljo_id = aktivitetsstatuser.fagmiljo and x.bruker_id is not null
        and (aktivitetsstatuser.medarbeider is null or x.id = aktivitetsstatuser.medarbeider)
    ), grenser.fra, grenser.til) s
    where grenser.fra is not null and exists (select 1 from f where f.malgruppe ->> 'type' = 'stillinger')
  ),
  k as (
    select m.id as medarbeider_id, f.dag, f.malgruppe ->> 'status' as status_id,
      case when f.dager = 1 then f.fra_min end as fra_min,
      case when f.dager = 1 then f.til_min end as til_min,
      f.rot, f.opprinnelig,
      case when personal.merknadsfeil(f.tittel) is null then personal.merknad(f.tittel) end as merknad,
      row_number() over (partition by m.id, f.dag order by coalesce(f.fra_min, -1), f.tittel, f.rot, f.opprinnelig) as nr
    from f
    join personal.medarbeidere m on m.fagmiljo_id = aktivitetsstatuser.fagmiljo
      and (aktivitetsstatuser.medarbeider is null or m.id = aktivitetsstatuser.medarbeider)
    where personal.aktiv_paa(m, f.dag)
      and personal.angaar(f.malgruppe, m.id, case when f.malgruppe ->> 'type' = 'stillinger' then
        case when m.bruker_id is null then m.syntetisk_stilling_id
        else (select st.stilling_id from st where st.bruker_id = m.bruker_id and f.dag between st.fra and st.til limit 1) end end)
      and not exists (
        select 1 from personal.aktivitetsbortvalg b
        where b.rot = f.rot and b.medarbeider_id = m.id and (b.dato is null or b.dato = f.opprinnelig)
      )
      and not exists (
        select 1 from personal.oppforinger x
        where x.medarbeider_id = m.id and x.dato = f.dag and x.overstyrer_rot = f.rot and x.overstyrer_dato = f.opprinnelig
      )
      and personal.kan_gjentas(personal.regler_for(aktivitetsstatuser.fagmiljo, f.dag), f.malgruppe ->> 'status')
  )
  select k.medarbeider_id, k.dag,
    case when v.vakter is null then k.status_id
      else personal.svar_som_godtar(personal.regler_for(aktivitetsstatuser.fagmiljo, k.dag), k.status_id, v.vakter) end,
    k.fra_min::smallint, k.til_min::smallint, k.rot, k.opprinnelig, k.merknad
  from k
  -- Vaktene medarbeideren har den dagen (som `dutiesAt` i rules.ts: bemanningsbehov som ikke er en lettere oppgave).
  cross join lateral (
    select array_agg(x.status_id) as vakter
    from personal.oppforinger x
    cross join lateral (select personal.regler_for(aktivitetsstatuser.fagmiljo, k.dag) as regler) r
    where x.medarbeider_id = k.medarbeider_id and x.dato = k.dag and x.aktivitet_rot is null
      and exists (
        select 1 from jsonb_array_elements(r.regler -> 'staffing') b
        where b ->> 'statusId' = x.status_id and b ->> 'kind' is distinct from 'task'
      )
  ) v
  where not exists (
    select 1 from k i
    where i.medarbeider_id = k.medarbeider_id and i.dag = k.dag and i.nr < k.nr
      and not personal.kan_kombineres(personal.regler_for(aktivitetsstatuser.fagmiljo, k.dag), i.status_id, k.status_id)
  )
$function$;

CREATE OR REPLACE FUNCTION personal.aktivitetstekstfeil(tekst text, navn text, maks integer, paakrevd boolean)
 RETURNS text
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$
  select case
    when tekst is null or btrim(tekst) = '' then
      case when paakrevd then format('%s må fylles ut.', navn) end
    when char_length(tekst) + (select count(*) from regexp_matches(tekst, '[\U00010000-\U0010ffff]', 'g')) > maks then
      format('%s kan være høyst %s tegn.', navn, maks)
    when personal.ligner_fodselsnummer(tekst) then
      format('%s ligner et fødselsnummer og kan ikke lagres.', navn)
  end
$function$;

CREATE OR REPLACE FUNCTION personal.aktivitetstidfeil(dager integer, fra integer, til integer)
 RETURNS text
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$
  select case
    when (fra is null) <> (til is null) then 'Velg både start og slutt, eller heldag.'
    when fra is null then null
    when fra not between 0 and 1439 or til not between 1 and 1440 then 'Klokkeslettet er ugyldig.'
    when dager = 1 and til <= fra then 'Slutten må være etter starten.'
  end
$function$;

CREATE OR REPLACE FUNCTION personal.angaar(malgruppe jsonb, medarbeider uuid, stilling uuid)
 RETURNS boolean
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$
  select medarbeider is not null and case malgruppe ->> 'type'
    when 'alle' then true
    when 'personer' then malgruppe -> 'personer' ? medarbeider::text
    when 'stillinger' then stilling is not null and malgruppe -> 'stillinger' ? stilling::text
    else false
  end
$function$;

CREATE OR REPLACE FUNCTION personal.arbeidsdager_inntil(fagmiljo uuid, medarbeider uuid, status text, bro boolean, dato date, steg integer)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
$function$;

CREATE OR REPLACE FUNCTION personal.arbeidsdager_ved_opphold()
 RETURNS integer
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$
  select 2
$function$;

CREATE OR REPLACE FUNCTION personal.arbeidskalender(regler jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 IMMUTABLE
 SET search_path TO ''
AS $function$
begin
  return coalesce(regler -> 'workCalendar', '{"weekdays": [true, true, true, true, true, false, false], "holidays": false}'::jsonb);
end;
$function$;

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

CREATE OR REPLACE FUNCTION personal.avslutt_ferieansvar()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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

CREATE OR REPLACE FUNCTION personal.avslutt_statusserier(medarbeider uuid, dag date)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
$function$;

CREATE OR REPLACE FUNCTION personal.avslutt_vaktforesporsel(foresporsel uuid, utfall text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  f personal.vaktforesporsler;
  aktiv uuid;
  alle uuid[];
  ventet boolean;
begin
  select * into f from personal.vaktforesporsler x where x.id = foresporsel for update;
  if not found or f.tilstand <> 'aktiv' then
    return;
  end if;
  ventet := f.varsles_kl is not null;
  select m.medarbeider_id into aktiv from personal.vaktforesporsel_mottakere m where m.foresporsel_id = f.id and m.avsluttet is null;
  select coalesce(array_agg(m.medarbeider_id), '{}') into alle from personal.vaktforesporsel_mottakere m where m.foresporsel_id = f.id;
  update personal.vaktforesporsler x set tilstand = utfall, avsluttet_kl = now(), vurderes_kl = null, varsles_kl = null, forventet_frist = null where x.id = f.id
  returning * into f;
  delete from personal.vaktforesporsel_vakter v where v.foresporsel_id = f.id;
  delete from personal.vaktforesporsel_mottakere m where m.foresporsel_id = f.id;
  -- Også kollegaen som så den før hen ble varslet: raden i bjella tas bort, og hen får ingen beskjed.
  if ventet then
    aktiv := f.motpart;
  end if;
  if aktiv is not null then
    perform personal.vaktforesporsel_glem(f, aktiv);
  end if;
  case utfall
    when 'gjennomfort' then
      if f.art = 'overtakelse' then
        perform personal.vaktforesporsel_varsle(f, 'overtatt', f.initiativtaker);
        perform personal.vaktforesporsel_varsle(f, 'overtatt', f.overtatt_av);
      else
        perform personal.vaktforesporsel_varsle(f, 'byttet', f.initiativtaker);
        perform personal.vaktforesporsel_varsle(f, 'byttet', f.motpart);
      end if;
    when 'trukket' then
      null;
    else
      perform personal.vaktforesporsel_varsle(f, utfall, f.initiativtaker);
  end case;
  perform personal.ring_foresporsler(f.fagmiljo_id, alle || array[f.initiativtaker, f.motpart, f.overtatt_av]);
end;
$function$;

CREATE OR REPLACE FUNCTION personal.avslutt_vaktforesporsler(ider uuid[], utfall text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  x record;
  id uuid;
begin
  if coalesce(cardinality(ider), 0) = 0 then
    return;
  end if;
  perform 1 from personal.vaktforesporsler f where f.id = any (ider) order by f.id for update;
  for x in
    select f.fagmiljo_id, array_agg(m) as medarbeidere
    from personal.vaktforesporsler f cross join lateral unnest(array[f.initiativtaker, f.motpart]) m
    where f.id = any (ider) and f.tilstand = 'aktiv'
    group by f.fagmiljo_id order by f.fagmiljo_id
  loop
    perform personal.ring_foresporsler(x.fagmiljo_id, x.medarbeidere);
  end loop;
  foreach id in array ider loop
    perform personal.avslutt_vaktforesporsel(id, avslutt_vaktforesporsler.utfall);
  end loop;
end;
$function$;

CREATE OR REPLACE FUNCTION personal.avstem_aktivitetsstatuser(fagmiljo uuid, datoer date[], medarbeider uuid DEFAULT NULL::uuid)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  forrige constant text := coalesce(current_setting('personal.aktivitetsoperasjon', true), '');
  i_dag date;
  dager date[];
  x record;
  m personal.medarbeidere;
  antall integer := 0;
begin
  if datoer is null or cardinality(datoer) = 0 or not personal.har_aktivitetsstatuser(avstem_aktivitetsstatuser.fagmiljo) then
    return 0;
  end if;
  i_dag := personal.i_dag(avstem_aktivitetsstatuser.fagmiljo);
  select coalesce(array_agg(distinct d order by d), '{}') into dager
  from unnest(datoer) d
  where d between i_dag and personal.seriehorisont(avstem_aktivitetsstatuser.fagmiljo);
  if cardinality(dager) = 0 then
    return 0;
  end if;
  perform personal.las_oppsett(avstem_aktivitetsstatuser.fagmiljo);
  perform personal.las_dag(avstem_aktivitetsstatuser.fagmiljo, d.d) from (select y as d from unnest(dager) y order by 1) d;
  perform set_config('personal.aktivitetsoperasjon', 'ja', true);
  -- Statusen fra aktivitetene står i cellen ved siden av registreringene den kan kombineres med (#1028); en
  -- registrering den ikke kan stå sammen med, tar den bort. Med én status per dag er det enhver registrering.
  for x in
    with o as (
      select * from personal.aktivitetsstatuser(avstem_aktivitetsstatuser.fagmiljo, dager, avstem_aktivitetsstatuser.medarbeider) y
      where not exists (
        select 1 from personal.oppforinger z
        where z.medarbeider_id = y.medarbeider_id and z.dato = y.dato and z.aktivitet_rot is null
          and not personal.kan_kombineres(personal.regler_for(avstem_aktivitetsstatuser.fagmiljo, y.dato), z.status_id, y.status_id))
    ),
    r as (
      select * from personal.oppforinger y
      where y.fagmiljo_id = avstem_aktivitetsstatuser.fagmiljo and y.dato = any (dager) and y.aktivitet_rot is not null
        and (avstem_aktivitetsstatuser.medarbeider is null or y.medarbeider_id = avstem_aktivitetsstatuser.medarbeider)
    ),
    -- Hver status fra en aktivitet hører til sin forekomst (rot og dato); det som står igjen samme dag, pares i
    -- rekkefølge, slik at en endret aktivitet endrer registreringen den ga i stedet for å lage en ny.
    ok as (
      select o.*, row_number() over (partition by o.medarbeider_id, o.dato, o.rot, o.opprinnelig order by o.status_id) as n from o
    ),
    rk as (
      select r.*, row_number() over (partition by r.medarbeider_id, r.dato, r.aktivitet_rot, r.aktivitet_dato order by r.id) as n from r
    ),
    eksakt as (
      select ok.medarbeider_id, ok.dato, ok.rot, ok.opprinnelig, ok.n, rk.id
      from ok join rk on rk.medarbeider_id = ok.medarbeider_id and rk.dato = ok.dato
        and rk.aktivitet_rot = ok.rot and rk.aktivitet_dato = ok.opprinnelig and rk.n = ok.n
    ),
    ol as (
      select ok.*, row_number() over (partition by ok.medarbeider_id, ok.dato order by ok.rot, ok.opprinnelig, ok.n) as plass
      from ok where not exists (
        select 1 from eksakt e
        where e.medarbeider_id = ok.medarbeider_id and e.dato = ok.dato and e.rot = ok.rot and e.opprinnelig = ok.opprinnelig and e.n = ok.n)
    ),
    rl as (
      select rk.*, row_number() over (partition by rk.medarbeider_id, rk.dato order by rk.aktivitet_rot, rk.aktivitet_dato, rk.id) as plass
      from rk where not exists (select 1 from eksakt e where e.id = rk.id)
    ),
    par as (
      select ok.medarbeider_id, ok.dato, ok.rot, ok.opprinnelig, ok.n, e.id as rad
      from ok join eksakt e on e.medarbeider_id = ok.medarbeider_id and e.dato = ok.dato and e.rot = ok.rot
        and e.opprinnelig = ok.opprinnelig and e.n = ok.n
      union all
      select coalesce(ol.medarbeider_id, rl.medarbeider_id), coalesce(ol.dato, rl.dato), ol.rot, ol.opprinnelig, ol.n, rl.id
      from ol full join rl on rl.medarbeider_id = ol.medarbeider_id and rl.dato = ol.dato and rl.plass = ol.plass
    )
    select par.medarbeider_id, par.dato,
      o.status_id, o.fra_min, o.til_min, o.rot, o.opprinnelig, o.merknad, r.id as rad, r.status_id as har
    from par
    left join ok o on o.medarbeider_id = par.medarbeider_id and o.dato = par.dato and o.rot = par.rot
      and o.opprinnelig = par.opprinnelig and o.n = par.n
    left join r on r.id = par.rad
    where (r.id is null and o.medarbeider_id is not null)
       or (r.id is not null and (o.medarbeider_id is null
         or (o.status_id, o.fra_min, o.til_min, o.rot, o.opprinnelig, o.merknad)
           is distinct from (r.status_id, r.fra_min, r.til_min, r.aktivitet_rot, r.aktivitet_dato, r.merknad)))
    order by 2, 1
  loop
    select * into m from personal.medarbeidere y where y.id = x.medarbeider_id;
    if x.status_id is not null and x.har is distinct from x.status_id
       and cardinality(personal.statusbrudd(m, x.dato, x.status_id, true, null, false)) > 0 then
      x.status_id := null;
      continue when x.rad is null;
    end if;
    if x.status_id is null then
      delete from personal.oppforinger y where y.id = x.rad;
    elsif x.rad is null then
      insert into personal.oppforinger (fagmiljo_id, medarbeider_id, dato, status_id, fra_min, til_min, merknad, laast, regelversjon, aktivitet_rot, aktivitet_dato)
      values (m.fagmiljo_id, m.id, x.dato, x.status_id, x.fra_min, x.til_min, x.merknad, false,
        (personal.oppsett_for(m.fagmiljo_id, x.dato)).versjon, x.rot, x.opprinnelig);
    elsif x.har = x.status_id then
      update personal.oppforinger y
      set fra_min = x.fra_min, til_min = x.til_min, merknad = x.merknad, aktivitet_rot = x.rot, aktivitet_dato = x.opprinnelig
      where y.id = x.rad;
    else
      -- En ny status er en ny registrering, uten fritaket til den forrige.
      update personal.oppforinger y
      set id = gen_random_uuid(), status_id = x.status_id, fra_min = x.fra_min, til_min = x.til_min, merknad = x.merknad,
        fritak = false, regelversjon = (personal.oppsett_for(m.fagmiljo_id, x.dato)).versjon,
        aktivitet_rot = x.rot, aktivitet_dato = x.opprinnelig
      where y.id = x.rad;
    end if;
    antall := antall + 1;
  end loop;
  perform set_config('personal.aktivitetsoperasjon', forrige, true);
  return antall;
end;
$function$;

CREATE OR REPLACE FUNCTION personal.avstem_alle_aktivitetsstatuser()
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  f uuid;
  ventetid constant text := current_setting('lock_timeout');
  antall integer := 0;
begin
  for f in
    select distinct s.fagmiljo_id from personal.aktivitetsserier s where s.omfang_type = 'fagmiljo' and s.fagmiljo_id is not null
    union
    select distinct o.fagmiljo_id from personal.oppforinger o where o.aktivitet_rot is not null
    order by 1
  loop
    continue when not personal.har_aktivitetsstatuser(f);
    begin
      perform set_config('lock_timeout', '500ms', true);
      antall := antall + personal.avstem_aktivitetsstatuser(f, personal.aktivitetsstatusdatoer(f));
    exception when lock_not_available or deadlock_detected then
      null;
    end;
    perform set_config('lock_timeout', ventetid, true);
  end loop;
  return antall;
end;
$function$;

CREATE OR REPLACE FUNCTION personal.avstem_ved_slutt()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  f uuid;
  rotter uuid[];
begin
  for f, rotter in
    with tatt as (
      delete from personal.aktivitetsavstemminger a where a.transaksjon = pg_current_xact_id() returning a.fagmiljo_id, a.rot
    )
    select t.fagmiljo_id, array_agg(distinct t.rot) from tatt t group by t.fagmiljo_id order by t.fagmiljo_id
  loop
    perform personal.avstem_aktivitetsstatuser(f, personal.aktivitetsstatusdatoer(f, rotter));
  end loop;
  return null;
end;
$function$;

CREATE OR REPLACE FUNCTION personal.avtrykk(grunnlag jsonb)
 RETURNS text
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$
  select md5(avtrykk.grunnlag::text)
$function$;

CREATE OR REPLACE FUNCTION personal.bare_kontosletting(gammel jsonb, ny jsonb, felt text[])
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select gammel is distinct from ny and not exists (
    select 1 from jsonb_each(gammel) g
    where g.value is distinct from ny -> g.key
      and not case
        when g.key = any (bare_kontosletting.felt) and ny -> g.key = 'null'::jsonb
          then not exists (select 1 from public.profiles p where p.id = (g.value #>> '{}')::uuid)
        else false
      end
  )
$function$;

CREATE OR REPLACE FUNCTION personal.beholdt_las(c personal.kladdceller, o personal.oppforinger, status text)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select case
    when c.id is not null and not personal.i_konflikt(c) then c.laast and c.status_id is not distinct from status
    else coalesce(o.laast, false) and o.status_id is not distinct from status
  end
$function$;

CREATE OR REPLACE FUNCTION personal.behov(regler jsonb, status text, dato date)
 RETURNS integer
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$
  select coalesce((
    select case
      when (r -> 'onHolidays') is distinct from 'true'::jsonb
        and personal.helligdag(dato, coalesce(personal.arbeidskalender(regler) ->> 'holidayCalendar', 'no')) is not null then 0
      else coalesce((r -> 'perWeekday' ->> (extract(isodow from dato)::integer - 1))::integer, 0)
    end
    from jsonb_array_elements(regler -> 'staffing') with ordinality e (r, n)
    where r ->> 'statusId' = status order by n limit 1
  ), 0)
$function$;

CREATE OR REPLACE FUNCTION personal.bevar_stillinger()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
$function$;

CREATE OR REPLACE FUNCTION personal.bortvalg(rot uuid, opprinnelig date, medarbeider uuid)
 RETURNS text
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select case
    when exists (select 1 from personal.aktivitetsbortvalg b where b.rot = bortvalg.rot and b.medarbeider_id = bortvalg.medarbeider and b.dato is null) then 'alle'
    when exists (select 1 from personal.aktivitetsbortvalg b where b.rot = bortvalg.rot and b.medarbeider_id = bortvalg.medarbeider and b.dato = bortvalg.opprinnelig) then 'denne'
  end
$function$;

CREATE OR REPLACE FUNCTION personal.cellens_ider(medarbeider uuid, dato date)
 RETURNS uuid[]
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select coalesce(array_agg(o.id order by personal.visningsrang(r.regler, o.status_id), o.fra_min is not null, o.fra_min, o.til_min,
    personal.svarbredde(r.regler, o.status_id), o.status_id collate "C", o.id::text), '{}')
  from personal.oppforinger o
  cross join lateral (select personal.regler_for(o.fagmiljo_id, o.dato) as regler) r
  where o.medarbeider_id = cellens_ider.medarbeider and o.dato = cellens_ider.dato
$function$;

CREATE OR REPLACE FUNCTION personal.cellens_oppforinger(medarbeider uuid, dato date, med_fritak boolean)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select coalesce(jsonb_agg(personal.oppforing_json(o, cellens_oppforinger.med_fritak) order by u.n), '[]'::jsonb)
  from unnest(personal.cellens_ider(cellens_oppforinger.medarbeider, cellens_oppforinger.dato)) with ordinality u (id, n)
  join personal.oppforinger o on o.id = u.id
$function$;

CREATE OR REPLACE FUNCTION personal.dagfrase(dato date, dager integer)
 RETURNS text
 LANGUAGE plpgsql
 IMMUTABLE
 SET search_path TO ''
AS $function$
begin
  return case dager
    when 0 then 'i dag'
    when 1 then 'i morgen'
    else personal.datofrase(dato)
  end;
end;
$function$;

CREATE OR REPLACE FUNCTION personal.dagsti(fagmiljo uuid, dato date)
 RETURNS text
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$ select '#/kalender/dag/' || to_char(dato, 'YYYY-MM-DD') || '/' || fagmiljo $function$;

CREATE OR REPLACE FUNCTION personal.dagtype(regler jsonb, dato date)
 RETURNS text
 LANGUAGE plpgsql
 IMMUTABLE
 SET search_path TO ''
AS $function$
declare
  k constant jsonb := personal.arbeidskalender(regler);
begin
  return case
    when (k -> 'holidays') is distinct from 'true'::jsonb
      and personal.helligdag(dato, coalesce(k ->> 'holidayCalendar', 'no')) is not null then 'holiday'
    when (k -> 'weekdays' -> (extract(isodow from dato)::integer - 1)) = 'true'::jsonb then 'work'
    when extract(isodow from dato) >= 6 then 'weekend'
    else 'nonWorkday'
  end;
end;
$function$;

CREATE OR REPLACE FUNCTION personal.datofrase(dato date)
 RETURNS text
 LANGUAGE plpgsql
 IMMUTABLE
 SET search_path TO ''
AS $function$
begin
  return (array['mandag', 'tirsdag', 'onsdag', 'torsdag', 'fredag', 'lørdag', 'søndag'])[extract(isodow from dato)::integer]
    || ' ' || extract(day from dato)::integer || '. '
    || (array['januar', 'februar', 'mars', 'april', 'mai', 'juni', 'juli', 'august', 'september', 'oktober', 'november', 'desember'])[extract(month from dato)::integer];
end;
$function$;

CREATE OR REPLACE FUNCTION personal.datospenn(fagmiljo uuid, bro boolean, datoer date[], egne date[])
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  with x as (
    select d, lag(d) over (order by d) as f from (select distinct d from unnest(datoer) d) y
  ),
  y as (
    select x.d, sum(case
        when x.f is null then 1
        when x.d = x.f + 1 then 0
        when not exists (
          select 1 from generate_series(x.f + 1, x.d - 1, interval '1 day') g (z)
          where g.z::date = any (egne) or not personal.er_brodag(datospenn.fagmiljo, datospenn.bro, g.z::date)) then 0
        else 1 end) over (order by x.d) as nr
    from x
  )
  select jsonb_agg(jsonb_build_object('fra', z.a, 'til', z.b) order by z.a)
  from (select min(y.d) as a, max(y.d) as b from y group by y.nr) z
$function$;

CREATE OR REPLACE FUNCTION personal.del_aktivitet(s personal.aktivitetsserier, dato date)
 RETURNS personal.aktivitetsserier
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  n personal.aktivitetsserier;
begin
  if personal.forste_aktivitetsdato(s, personal.aktivitetens_fra(s)) >= del_aktivitet.dato then
    return s;
  end if;
  n := s;
  n.id := gen_random_uuid();
  n.gyldig_fra := del_aktivitet.dato;
  n.endret_av := (select auth.uid());
  n.endret_kl := now();
  update personal.aktivitetsserier x
  set slutt = del_aktivitet.dato - 1, endret_av = (select auth.uid()), endret_kl = now()
  where x.id = s.id;
  insert into personal.aktivitetsserier select n.*;
  update personal.aktivitetsunntak u set serie_id = n.id where u.serie_id = s.id and u.dato >= del_aktivitet.dato;
  return n;
end;
$function$;

CREATE OR REPLACE FUNCTION personal.delens_slutt(til date, regel jsonb)
 RETURNS date
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$
  select least(til, case when regel #>> '{slutt,type}' = 'dato' then (regel #>> '{slutt,dato}')::date end)
$function$;

CREATE OR REPLACE FUNCTION personal.effektiv_dato(s personal.aktivitetsserier, dato date)
 RETURNS date
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  u personal.aktivitetsunntak;
begin
  if dato is null or not personal.er_aktivitetsdato(s, dato) then
    return null;
  end if;
  select * into u from personal.aktivitetsunntak x where x.serie_id = s.id and x.dato = effektiv_dato.dato;
  if u.serie_id is null then
    return dato;
  end if;
  return case when u.art = 'endret' then u.ny_dato end;
end;
$function$;

CREATE OR REPLACE FUNCTION personal.egen_sperre(m personal.medarbeidere, dag date, gammel personal.oppforinger, e jsonb, meg uuid, i_dag date)
 RETURNS text
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  regler jsonb;
  oppgave text;
  vakt text;
  ny_status constant text := e ->> 'status';
  nytt_innhold constant boolean := ny_status is distinct from gammel.status_id
    or ((e -> 'tid' ->> 'start')::numeric, (e -> 'tid' ->> 'end')::numeric, personal.merknad(e ->> 'merknad'))
      is distinct from (gammel.fra_min, gammel.til_min, gammel.merknad);
begin
  if not nytt_innhold then
    return null;
  end if;
  if meg is null or m.id <> meg then
    return 'Du kan bare endre dine egne statuser.';
  end if;
  if dag < i_dag then
    return 'Tidligere dager rettes av vaktplanansvarlig.';
  end if;
  regler := personal.regler_for(m.fagmiljo_id, dag);
  if gammel.id is not null and personal.fordeles(regler, gammel.status_id) then
    oppgave := personal.oppgavenavn(regler, gammel.status_id);
    if oppgave is not null then
      return format('Du er satt opp som %s denne dagen. Endringer går via vaktplanansvarlig.', lower(oppgave));
    end if;
    return 'Du har en publisert vakt denne dagen. Bytte av vakt går via vaktplanansvarlig.';
  end if;
  if ny_status is not null and personal.fordeles(regler, ny_status) then
    oppgave := personal.oppgavenavn(regler, ny_status);
    if oppgave is not null then
      return format('%s fordeles av vaktplanansvarlig.', oppgave);
    end if;
    return 'Vakter fordeles av vaktplanansvarlig.';
  end if;
  -- En vakt vaktplanansvarlig har satt opp, kan ikke undergraves av et svar på
  -- vaktvalget samme dag (#1028): svaret må godta vakten.
  if ny_status is not null and personal.statusdef(regler, ny_status) ? 'acceptsDuties' then
    select personal.statusdef(regler, x.status_id) ->> 'name' into vakt
    from personal.oppforinger x
    where x.medarbeider_id = m.id and x.dato = dag and x.id is distinct from gammel.id
      and personal.fordeles(regler, x.status_id) and personal.oppgavenavn(regler, x.status_id) is null
      and not coalesce(personal.statusdef(regler, ny_status) -> 'acceptsDuties', '[]'::jsonb) ? x.status_id
    order by x.status_id
    limit 1;
    if vakt is not null then
      return format('Du har %s denne dagen. Svar at du kan ha den, eller ta det med vaktplanansvarlig.', lower(vakt));
    end if;
  end if;
  -- Låsen hører til planleggerne: den samme registreringen med ny tid eller
  -- merknad beholder den, og det kan bare de.
  if gammel.laast and ny_status = gammel.status_id then
    return 'Bare vaktplanansvarlige kan gjøre denne endringen.';
  end if;
  return null;
end;
$function$;

CREATE OR REPLACE FUNCTION personal.egne_deler(bilde jsonb, bruker uuid)
 RETURNS jsonb
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$
  select coalesce(jsonb_agg(e - array['revisjon', 'endret_kl'] order by o), '[]'::jsonb)
  from jsonb_array_elements(case when jsonb_typeof(bilde) = 'array' then bilde else '[]'::jsonb end) with ordinality x(e, o)
  where personal.eierident_json(e) = egne_deler.bruker
$function$;

CREATE OR REPLACE FUNCTION personal.eierident(konto uuid, som uuid)
 RETURNS uuid
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$
  select case
    when konto is null then null
    when som is null then konto
    else md5('eier_som:' || konto::text || ':' || som::text)::uuid
  end
$function$;

CREATE OR REPLACE FUNCTION personal.eierident_json(e jsonb)
 RETURNS uuid
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$
  select personal.eierident((e -> 'eier' ->> 'id')::uuid, (e -> 'eier' ->> 'som')::uuid)
$function$;

CREATE OR REPLACE FUNCTION personal.endre_forekomster(s personal.aktivitetsserier, fra date, ny personal.aktivitetsserier, felt text[])
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if cardinality(felt) = 0 then
    return;
  end if;
  update personal.aktivitetsunntak u
  set kategori_id = case when 'kategori' = any (felt) then ny.kategori_id else u.kategori_id end,
    tittel = case when 'tittel' = any (felt) then ny.tittel else u.tittel end,
    beskrivelse = case when 'beskrivelse' = any (felt) then ny.beskrivelse else u.beskrivelse end,
    dager = case when 'tidsrom' = any (felt) then ny.dager else u.dager end,
    fra_min = case when 'tidsrom' = any (felt) then ny.fra_min else u.fra_min end,
    til_min = case when 'tidsrom' = any (felt) then ny.til_min else u.til_min end,
    malgruppe = case when 'malgruppe' = any (felt) then ny.malgruppe else u.malgruppe end
  from personal.aktivitetsserier x
  where x.id = u.serie_id and u.art = 'endret' and u.ny_dato >= endre_forekomster.fra and personal.i_myndighetsomrade(s, x);
  update personal.aktivitetsserier x
  set kategori_id = case when 'kategori' = any (felt) then ny.kategori_id else x.kategori_id end,
    tittel = case when 'tittel' = any (felt) then ny.tittel else x.tittel end,
    beskrivelse = case when 'beskrivelse' = any (felt) then ny.beskrivelse else x.beskrivelse end,
    dager = case when 'tidsrom' = any (felt) then ny.dager else x.dager end,
    fra_min = case when 'tidsrom' = any (felt) then ny.fra_min else x.fra_min end,
    til_min = case when 'tidsrom' = any (felt) then ny.til_min else x.til_min end,
    malgruppe = case when 'malgruppe' = any (felt) then ny.malgruppe else x.malgruppe end,
    endret_av = (select auth.uid()), endret_kl = now()
  where x.id in (select y.id from personal.utloste_fra(s, endre_forekomster.fra) y);
end;
$function$;

CREATE OR REPLACE FUNCTION personal.endre_kladd(fagmiljo uuid, endringer jsonb, maks integer)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
  regler jsonb;
  annen text;
  rader uuid[];
  -- Registreringene hver endring erstatter, etter nummeret.
  erstattes jsonb := '{}';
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
    -- Det som vises i cellen før endringen: kladdcellen, eller den operative når den er i konflikt
    -- (statusen selv når dagen har den, ellers dagens hovedstatus).
    status := e ->> 'status';
    vist := vist || case
      when c.id is not null and not personal.i_konflikt(c) then c.status_id
      when exists (select 1 from personal.oppforinger x where x.medarbeider_id = m.id and x.dato = dag and x.status_id = status) then status
      else (personal.hovedoppforing(m.id, dag)).status_id end;
    continue when e ? 'fjern';
    if e ? 'erstatter' then
      -- Registreringsformen (#1028): registreringene som går ut, med revisjonene som ble vist.
      rader := array(
        select r.id from personal.oppforinger r
        join jsonb_array_elements(e -> 'erstatter') x on r.id = (x ->> 'oppforing')::uuid and r.revisjon = (x ->> 'revisjon')::bigint
        where r.medarbeider_id = m.id and r.dato = dag);
      if cardinality(rader) <> jsonb_array_length(e -> 'erstatter') then
        raise exception 'Kalenderen er endret av en annen siden den ble hentet. Hent den på nytt.'
          using errcode = 'PT409', detail = jsonb_build_object('endring', nr)::text;
      end if;
    else
      -- Celleformen gjelder hele dagen, som har høyst én registrering.
      if (select count(*) from personal.oppforinger x where x.medarbeider_id = m.id and x.dato = dag) > 1 then
        raise exception 'Dagen har flere statuser. Last inn siden på nytt for å endre dem.'
          using errcode = 'PT409', detail = jsonb_build_object('endring', nr)::text;
      end if;
      select * into o from personal.oppforinger x where x.medarbeider_id = m.id and x.dato = dag;
      if (o.id is null) <> (coalesce(jsonb_typeof(e -> 'erstatter_revisjon'), 'null') = 'null')
         or (o.id is not null and o.revisjon <> (e ->> 'erstatter_revisjon')::bigint) then
        raise exception 'Kalenderen er endret av en annen siden den ble hentet. Hent den på nytt.'
          using errcode = 'PT409', detail = jsonb_build_object('endring', nr)::text;
      end if;
      rader := case when o.id is not null then array[o.id] else '{}' end;
    end if;
    -- Det som står igjen, må kunne stå sammen med den nye statusen.
    if status is not null then
      regler := personal.regler_for(m.fagmiljo_id, dag);
      select x.status_id into annen from personal.oppforinger x
      where x.medarbeider_id = m.id and x.dato = dag and not x.id = any (rader)
        and not personal.kan_kombineres(regler, status, x.status_id)
      order by personal.katalogplass(regler, x.status_id), x.status_id
      limit 1;
      if annen is not null then
        raise exception '%', format('%s (%s).', coalesce(left((personal.kombinasjonsfeil(regler, array[status, annen]))[1], -1), 'Statusene kan ikke kombineres'), dag)
          using errcode = '22023', detail = jsonb_build_object('endring', nr, 'medarbeider', m.id, 'dato', dag)::text;
      end if;
    end if;
    erstattes := erstattes || jsonb_build_object(nr::text, to_jsonb(rader));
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

  -- Cellene lagres, og en celle som ikke endrer noe, tas ut.
  for e, nr in select x, n from jsonb_array_elements(endringer) with ordinality y (x, n) order by (x ->> 'dato')::date, (x ->> 'medarbeider')::uuid loop
    dag := (e ->> 'dato')::date;
    if e ? 'fjern' then
      delete from personal.kladdceller x where x.kladd_id = kladd.id and x.medarbeider_id = (e ->> 'medarbeider')::uuid and x.dato = dag;
      continue;
    end if;
    rader := array(select (jsonb_array_elements_text(erstattes -> nr::text))::uuid);
    -- Låsen følger den samme statusen blant det som erstattes.
    select * into o from personal.oppforinger x where x.id = any (rader) and x.status_id = e ->> 'status' limit 1;
    select * into c from personal.kladdceller x where x.kladd_id = kladd.id and x.medarbeider_id = (e ->> 'medarbeider')::uuid and x.dato = dag;
    insert into personal.kladdceller as x (kladd_id, fagmiljo_id, medarbeider_id, dato, status_id, fra_min, til_min, merknad, laast, erstatter)
    values (kladd.id, endre_kladd.fagmiljo, (e ->> 'medarbeider')::uuid, dag, e ->> 'status',
      (e -> 'tid' ->> 'start')::smallint, (e -> 'tid' ->> 'end')::smallint, personal.merknad(e ->> 'merknad'),
      coalesce((e ->> 'laast')::boolean, personal.beholdt_las(c, o, e ->> 'status')),
      personal.erstatterverdi(personal.erstatterliste(rader)))
    on conflict (kladd_id, medarbeider_id, dato) do update set
      status_id = excluded.status_id, fra_min = excluded.fra_min, til_min = excluded.til_min, merknad = excluded.merknad,
      laast = excluded.laast, erstatter = excluded.erstatter, revisjon = nextval('personal.kladdrevisjoner')
    returning * into c;
    if personal.kladd_uendret(c) then
      delete from personal.kladdceller x where x.id = c.id;
    end if;
  end loop;

  -- Reglene for planen slik den vises med kladden, med hele endringen: hver
  -- celle i endringen slik den nå vises. En celle som tas ut av kladden, viser
  -- de operative registreringene igjen, som vurderes som nye statuser når de
  -- ikke var det som ble vist (en kladdcelle i konflikt kan alltid tas ut).
  for e, nr in select x, n from jsonb_array_elements(endringer) with ordinality y (x, n) loop
    select * into m from personal.medarbeidere x where x.id = (e ->> 'medarbeider')::uuid;
    dag := (e ->> 'dato')::date;
    brudd := '{}';
    select coalesce(jsonb_agg(jsonb_build_object('medarbeider', x.medarbeider_id, 'dato', x.dato, 'status', x.status_id)), '[]'::jsonb)
    into overlegg
    from personal.kladdceller x where x.kladd_id = kladd.id and x.dato = dag and not personal.i_konflikt(x);
    if e ? 'fjern' then
      for o in select * from personal.oppforinger x where x.medarbeider_id = m.id and x.dato = dag order by x.status_id loop
        brudd := personal.statusbrudd(m, dag, o.status_id, true, null, vist[nr] is not distinct from o.status_id, overlegg);
        exit when cardinality(brudd) > 0;
      end loop;
    else
      status := e ->> 'status';
      continue when status is null;
      brudd := personal.statusbrudd(m, dag, status, personal.gyldig_tid(e -> 'tid'), e ->> 'merknad', vist[nr] is not distinct from status, overlegg);
    end if;
    if cardinality(brudd) > 0 then
      raise exception '%', array_to_string(brudd, ' ')
        using errcode = '22023', detail = jsonb_build_object('endring', nr, 'medarbeider', m.id, 'dato', dag)::text;
    end if;
  end loop;

  return kladd.id;
end;
$function$;

CREATE OR REPLACE FUNCTION personal.endrede_felt(vist personal.aktivitetsserier, ny personal.aktivitetsserier)
 RETURNS text[]
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$
  select array_remove(array[
    case when ny.kategori_id is distinct from vist.kategori_id then 'kategori' end,
    case when ny.tittel is distinct from vist.tittel then 'tittel' end,
    case when ny.beskrivelse is distinct from vist.beskrivelse then 'beskrivelse' end,
    case when (ny.dager, ny.fra_min, ny.til_min) is distinct from (vist.dager, vist.fra_min, vist.til_min) then 'tidsrom' end,
    case when ny.malgruppe is distinct from vist.malgruppe then 'malgruppe' end
  ], null)
$function$;

CREATE OR REPLACE FUNCTION personal.endringens_rad(medarbeider uuid, dato date, e jsonb)
 RETURNS personal.oppforinger
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  o personal.oppforinger;
begin
  if e ? 'oppforing' then
    if jsonb_typeof(e -> 'oppforing') = 'null' then
      return null;
    end if;
    select * into o from personal.oppforinger x
    where x.id = (e ->> 'oppforing')::uuid and x.medarbeider_id = endringens_rad.medarbeider and x.dato = endringens_rad.dato;
    if not found then
      raise exception 'Kalenderen er endret av en annen siden den ble hentet. Hent den på nytt.' using errcode = 'PT409';
    end if;
    return o;
  end if;
  select * into o from personal.oppforinger x
  where x.medarbeider_id = endringens_rad.medarbeider and x.dato = endringens_rad.dato and x.status_id = e ->> 'status';
  if found then
    return o;
  end if;
  return personal.hovedoppforing(endringens_rad.medarbeider, endringens_rad.dato);
end;
$function$;

CREATE OR REPLACE FUNCTION personal.endringsform(e jsonb)
 RETURNS boolean
 LANGUAGE plpgsql
 IMMUTABLE
 SET search_path TO ''
AS $function$
begin
  if jsonb_typeof(e) is distinct from 'object'
     or exists (select 1 from jsonb_object_keys(e) k where k not in ('medarbeider', 'dato', 'oppforing', 'revisjon', 'status', 'tid', 'merknad', 'laast', 'fritak', 'fritak_revisjon')) then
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
  -- Registreringsformen (#1028): `oppforing` er registreringen som endres
  -- eller fjernes, med revisjonen, eller null for en ny registrering ved
  -- siden av de andre samme dag (med status, uten revisjon).
  if e ? 'oppforing' then
    if jsonb_typeof(e -> 'oppforing') = 'null' then
      if coalesce(jsonb_typeof(e -> 'revisjon'), 'null') <> 'null' or coalesce(jsonb_typeof(e -> 'status'), 'null') = 'null'
         or e ? 'fritak_revisjon' then
        return false;
      end if;
    elsif jsonb_typeof(e -> 'oppforing') is distinct from 'string'
       or (e ->> 'oppforing') !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
       or not personal.er_heltall(e -> 'revisjon') then
      return false;
    end if;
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
$function$;

CREATE OR REPLACE FUNCTION personal.endringsvarsel(fagmiljo uuid, bruker uuid, medarbeider uuid, grunnlag jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  venter jsonb;
  fra_dag constant date := personal.i_dag(fagmiljo);
  alt jsonb;
  endringer jsonb;
  data jsonb;
  antall integer;
  forste jsonb;
  dag date;
  navn text;
  tekst text;
  sti text := personal.mine_vakter_sti(fagmiljo);
  noytral constant text := 'Vaktene eller oppgavene dine i kalenderen er endret. Trykk for å se dem.';
begin
  if personal.viser_oppgave(fagmiljo) then
    select v.data into venter from intern.enhetsvarsler v
    where v.formal = 'kalenderendring' and v.bruker_id = endringsvarsel.bruker and v.nokkel = 'e:' || endringsvarsel.fagmiljo
      and v.ferdig_kl is null;
    if coalesce((venter ->> 'stor')::boolean, false) then
      data := jsonb_build_object('medarbeider', medarbeider, 'stor', true);
    else
      alt := coalesce(grunnlag, '{}'::jsonb) || coalesce(case when jsonb_typeof(venter -> 'foer') = 'object' then venter -> 'foer' end, '{}'::jsonb);
      endringer := personal.oppgaveendringer(fagmiljo, medarbeider, alt, fra_dag);
      select coalesce(sum((e ->> 'antall')::integer), 0) into antall from jsonb_array_elements(endringer) e;
      if antall = 0 then
        return null;
      end if;
      data := jsonb_build_object('medarbeider', medarbeider, 'foer', alt, 'sjekk', md5(endringer::text), 'fra', fra_dag);
      if octet_length(data::text) > 1900 then
        data := jsonb_build_object('medarbeider', medarbeider, 'stor', true);
      else
        forste := endringer -> 0;
        dag := (forste ->> 'dato')::date;
        if not exists (select 1 from jsonb_array_elements(endringer) e where (e ->> 'dato')::date <> dag) then
          sti := personal.dagsti(fagmiljo, dag);
        end if;
        if antall = 1 then
          navn := personal.statusdef((personal.oppsett_for(fagmiljo, dag)).regler, forste ->> 'status') ->> 'name';
          tekst := case forste ->> 'endring'
            when 'fatt' then 'Du har fått ' || navn || ' ' || personal.datofrase(dag) || '.'
            when 'tatt' then navn || ' ' || personal.datofrase(dag) || ' er tatt bort fra deg.'
            else navn || ' ' || personal.datofrase(dag) || ' er endret.' end;
        else
          tekst := antall || ' av vaktene eller oppgavene dine er endret.';
        end if;
      end if;
    end if;
  end if;

  return jsonb_build_object(
    'bruker', bruker,
    'fagmiljo', fagmiljo,
    'nokkel', 'e:' || fagmiljo,
    'tittel', 'Planen din er endret',
    'tekst', coalesce(tekst, noytral),
    'sti', sti,
    'kl', now() + personal.endringsvarsel_venting(),
    'data', coalesce(data, jsonb_build_object('medarbeider', medarbeider))
  );
end;
$function$;

CREATE OR REPLACE FUNCTION personal.endringsvarsel_venting()
 RETURNS interval
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$ select interval '2 minutes' $function$;

CREATE OR REPLACE FUNCTION personal.enhet(fagmiljo uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select jsonb_build_object(
    'id', f.id,
    'name', f.navn,
    'workYearStartMonth', o.arbeidsaar_start,
    'timeZone', o.tidssone,
    'hideWeekendsByDefault', o.skjul_helg
  )
  from public.fagmiljoer f, personal.gjeldende_oppsett(enhet.fagmiljo) o
  where f.id = enhet.fagmiljo and o.versjon is not null
$function$;

CREATE OR REPLACE FUNCTION personal.er_aktivitetsdato(s personal.aktivitetsserier, dato date)
 RETURNS boolean
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$ select exists (select 1 from personal.aktivitetsdatoer(s, dato, dato)) $function$;

CREATE OR REPLACE FUNCTION personal.er_brodag(fagmiljo uuid, bro boolean, dato date)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  return er_brodag.bro and personal.dagtype(personal.regler_for(er_brodag.fagmiljo, er_brodag.dato), er_brodag.dato) <> 'work';
end;
$function$;

CREATE OR REPLACE FUNCTION personal.er_enkeltaktivitet(rot uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  return coalesce((
    select count(*) = 1 and bool_and(s.regel is null and s.opprinnelig is null)
    from personal.aktivitetsserier s where s.rot = er_enkeltaktivitet.rot
  ), false);
end;
$function$;

CREATE OR REPLACE FUNCTION personal.er_ferieansvarlig(fagmiljo uuid, bruker uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select coalesce(
    intern.funksjon_tilgjengelig('personal-ferie', er_ferieansvarlig.fagmiljo, er_ferieansvarlig.bruker)
    and personal.rolle(er_ferieansvarlig.fagmiljo, er_ferieansvarlig.bruker) is not null
    and exists (
      select 1
      from personal.ferieansvarlige a
      join personal.medarbeidere m on m.id = a.medarbeider_id
      where a.fagmiljo_id = er_ferieansvarlig.fagmiljo and a.til is null
        and a.medarbeider_id = personal.meg(er_ferieansvarlig.fagmiljo, er_ferieansvarlig.bruker)
        and personal.aktiv_paa(m, personal.i_dag(er_ferieansvarlig.fagmiljo))
    ), false)
$function$;

CREATE OR REPLACE FUNCTION personal.er_ferieart(art text)
 RETURNS boolean
 LANGUAGE plpgsql
 IMMUTABLE
 SET search_path TO ''
AS $function$
begin
  return art in ('onske', 'ferie') or art ~ '^status:[a-z0-9]+(-[a-z0-9]+)*$';
end;
$function$;

CREATE OR REPLACE FUNCTION personal.er_forekomst_i_bilderad(e jsonb, dato date)
 RETURNS boolean
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$
  select jsonb_typeof(e -> 'regel') = 'object'
    and er_forekomst_i_bilderad.dato between (personal.radens_dager(e)).fra and (personal.radens_dager(e)).til
    and exists (
      select 1 from personal.gjentakelse_datoer((e ->> 'start')::date, e -> 'regel', er_forekomst_i_bilderad.dato, er_forekomst_i_bilderad.dato)
    )
$function$;

CREATE OR REPLACE FUNCTION personal.er_heltall(v jsonb)
 RETURNS boolean
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$
  select jsonb_typeof(v) = 'number' and (v #>> '{}')::numeric = trunc((v #>> '{}')::numeric)
    and abs((v #>> '{}')::numeric) < 1e15
$function$;

CREATE OR REPLACE FUNCTION personal.er_ny(m personal.medarbeidere)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  start date;
  slutt date;
  dag date := personal.i_dag(m.fagmiljo_id);
begin
  select p.fra, p.til into start, slutt from personal.medarbeiderperioder p where p.medarbeider_id = m.id order by p.fra desc limit 1;
  if not found then
    start := m.aktiv_fra;
    slutt := m.aktiv_til;
  end if;
  return (m.vakter_valgt is null or m.vakter_valgt < start)
    and not exists (
      select 1 from personal.kvalifikasjoner k
      where k.medarbeider_id = m.id and k.fra >= start
        and (slutt is not null or k.til is null or k.til >= dag)
    );
end;
$function$;

CREATE OR REPLACE FUNCTION personal.er_oppgave(regler jsonb, status text)
 RETURNS boolean
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$
  select coalesce((s -> 'highlighted') = 'true'::jsonb and (s -> 'active') = 'true'::jsonb, false)
  from (select personal.statusdef(regler, status) as s) x
$function$;

CREATE OR REPLACE FUNCTION personal.er_periodedel(regel jsonb, regler jsonb)
 RETURNS boolean
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$
  select coalesce((regel ->> 'intervall') = '1', false)
    and (regel #>> '{slutt,type}') is distinct from 'antall'
    and (regel ->> 'frekvens' = 'dag' or (
      (regler -> 'periodsBridgeDaysOff') = 'true'::jsonb
      and regel ->> 'frekvens' = 'uke'
      and exists (select 1 from jsonb_array_elements(personal.arbeidskalender(regler) -> 'weekdays') w where w = 'true'::jsonb)
      and coalesce(regel -> 'ukedager', '[]'::jsonb) = (
        select coalesce(jsonb_agg(w.n order by w.n), '[]'::jsonb)
        from jsonb_array_elements(personal.arbeidskalender(regler) -> 'weekdays') with ordinality w (v, n)
        where w.v = 'true'::jsonb)))
$function$;

CREATE OR REPLACE FUNCTION personal.er_prosent(v jsonb)
 RETURNS boolean
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$
  select personal.er_heltall(v) and (v #>> '{}')::numeric between 0 and 100
$function$;

CREATE OR REPLACE FUNCTION personal.er_vaktplanansvarlig(fagmiljo uuid, bruker uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select exists (
    select 1
    from personal.vaktplanansvarlige v
    join public.medlemskap m
      on m.bruker_id = v.bruker_id and m.fagmiljo_id = v.fagmiljo_id and m.status = 'aktiv' and m.fra <= v.fra
    where v.fagmiljo_id = er_vaktplanansvarlig.fagmiljo and v.bruker_id = er_vaktplanansvarlig.bruker and v.til is null
  )
$function$;

CREATE OR REPLACE FUNCTION personal.erstattede(erstatter jsonb)
 RETURNS jsonb
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$
  select case jsonb_typeof(erstatter) when 'array' then erstatter when 'object' then jsonb_build_array(erstatter) else '[]'::jsonb end
$function$;

CREATE OR REPLACE FUNCTION personal.erstatterform(erstatter jsonb)
 RETURNS boolean
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$
  select erstatter is null
    or (jsonb_typeof(erstatter) = 'object' and not erstatter ? 'fritak')
    or (jsonb_typeof(erstatter) = 'array' and jsonb_array_length(erstatter) >= 2
      and not exists (select 1 from jsonb_array_elements(erstatter) x where jsonb_typeof(x) <> 'object' or x ? 'fritak'))
$function$;

CREATE OR REPLACE FUNCTION personal.erstatterliste(ider uuid[])
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select coalesce(jsonb_agg(personal.oppforing_json(o, false)
    order by personal.visningsrang(r.regler, o.status_id), o.fra_min is not null, o.fra_min, o.til_min,
      personal.svarbredde(r.regler, o.status_id), o.status_id collate "C", o.id::text), '[]'::jsonb)
  from personal.oppforinger o
  cross join lateral (select personal.regler_for(o.fagmiljo_id, o.dato) as regler) r
  where o.id = any (ider)
$function$;

CREATE OR REPLACE FUNCTION personal.erstatterverdi(liste jsonb)
 RETURNS jsonb
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$
  select case coalesce(jsonb_array_length(liste), 0) when 0 then null when 1 then liste -> 0 else liste end
$function$;

CREATE OR REPLACE FUNCTION personal.etter_kladdendring(kladd uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
$function$;

CREATE OR REPLACE FUNCTION personal.etter_serieskriving(s personal.statusserier, gamle personal.statusseriedeler[])
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  regler constant jsonb := (personal.gjeldende_oppsett(s.fagmiljo_id)).regler;
  svar constant jsonb := personal.statusserie_json(s);
  statuser text[];
begin
  if current_setting('personal.sammenslatt', true) = 'ja' then
    perform personal.ny_serierevisjon(s.id, 'endring');
    perform set_config('personal.sammenslatt', '', true);
  end if;
  statuser := array(
    select distinct x.status_id from (
      select d.status_id from unnest(gamle) d
      where personal.periodeform_deler(gamle, regler) is not null
      union all
      select d.status_id from personal.statusseriedeler d
      where d.serie_id = s.id and personal.periodeform(s.id, regler) is not null
    ) x);
  if cardinality(statuser) > 0 then
    perform personal.normaliser_perioder_kjerne(s.fagmiljo_id, s.medarbeider_id,
      least(personal.i_dag(s.fagmiljo_id), (select min(d.fra) from unnest(gamle) d),
        (select min(d.fra) from personal.statusseriedeler d where d.serie_id = s.id)),
      personal.seriehorisont(s.fagmiljo_id), statuser);
  end if;
  return svar;
end;
$function$;

CREATE OR REPLACE FUNCTION personal.fagmiljo_endret()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if not new.testmiljo then
    delete from personal.vis_som v where v.fagmiljo_id = new.id;
  end if;
  perform personal.synk_fagmiljo(new.id);
  return null;
end;
$function$;

CREATE OR REPLACE FUNCTION personal.feltfeil(x jsonb, felt jsonb, valg jsonb, hva text)
 RETURNS text[]
 LANGUAGE plpgsql
 IMMUTABLE
 SET search_path TO ''
AS $function$
declare
  feil text[] := '{}';
  k text;
  t text;
begin
  if jsonb_typeof(x) is distinct from 'object' then
    return array[format('Oppsettet har feil form: %s må være et objekt.', hva)];
  end if;
  for k, t in select key, value #>> '{}' from jsonb_each(felt) loop
    if not x ? k then
      feil := feil || format('Oppsettet har feil form: %s mangler «%s».', hva, k);
    elsif t <> '*' and jsonb_typeof(x -> k) is distinct from t then
      feil := feil || format('Oppsettet har feil form: «%s» i %s har feil type.', k, hva);
    end if;
  end loop;
  for k, t in select key, value #>> '{}' from jsonb_each(valg) loop
    if x ? k and t <> '*' and jsonb_typeof(x -> k) is distinct from t then
      feil := feil || format('Oppsettet har feil form: «%s» i %s har feil type.', k, hva);
    end if;
  end loop;
  for k in select key from jsonb_object_keys(x) key where not (felt ? key or valg ? key) loop
    feil := feil || format('Oppsettet har feil form: ukjent felt «%s» i %s.', k, hva);
  end loop;
  return feil;
end;
$function$;

CREATE OR REPLACE FUNCTION personal.ferie_art(v jsonb, status text)
 RETURNS text
 LANGUAGE plpgsql
 IMMUTABLE
 SET search_path TO ''
AS $function$
begin
  return case
    when v is null or status is null then null
    when status = v ->> 'wishStatus' then 'onske'
    when status = v ->> 'vacationStatus' then 'ferie'
    when status = any (personal.ferie_godkjenningsstatuser(v)) then 'status:' || status
  end;
end;
$function$;

CREATE OR REPLACE FUNCTION personal.ferie_artstatus(v jsonb, art text)
 RETURNS text
 LANGUAGE plpgsql
 IMMUTABLE
 SET search_path TO ''
AS $function$
begin
  return case
    when art = 'onske' then v ->> 'wishStatus'
    when art = 'ferie' then v ->> 'vacationStatus'
    when art like 'status:%' then substr(art, char_length('status:') + 1)
  end;
end;
$function$;

CREATE OR REPLACE FUNCTION personal.ferie_avvis(fagmiljo uuid, endringer jsonb)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform set_config('personal.opphav', 'ferieavslag', true);
  perform personal.skriv_kalender_internt(ferie_avvis.fagmiljo, ferie_avvis.endringer);
  perform set_config('personal.opphav', '', true);
  perform personal.ferie_gi_tilbake(ferie_avvis.fagmiljo);
end;
$function$;

CREATE OR REPLACE FUNCTION personal.ferie_delefeil(fra date, til date, deler jsonb)
 RETURNS text
 LANGUAGE plpgsql
 IMMUTABLE
 SET search_path TO ''
AS $function$
declare
  d jsonb;
  nr integer;
  forrige date;
  a date;
  b date;
begin
  if jsonb_typeof(deler) is distinct from 'array' or jsonb_array_length(deler) not between 1 and 60 then
    return 'Ønsket må ha 1–60 deler.';
  end if;
  for d, nr in select x, n from jsonb_array_elements(deler) with ordinality y (x, n) loop
    if jsonb_typeof(d) is distinct from 'object'
       or exists (select 1 from jsonb_object_keys(d) k where k not in ('fra', 'til', 'vurdering'))
       or coalesce(d ->> 'vurdering', 'godkjenn') not in ('godkjenn', 'avvis')
       or (d ? 'vurdering' and jsonb_typeof(d -> 'vurdering') not in ('string', 'null')) then
      return 'En del har feil form.';
    end if;
    a := personal.som_dato(case when jsonb_typeof(d -> 'fra') = 'string' then d ->> 'fra' end);
    b := personal.som_dato(case when jsonb_typeof(d -> 'til') = 'string' then d ->> 'til' end);
    if a is null or b is null then
      return 'En del har feil form.';
    end if;
    if nr = 1 and a <> ferie_delefeil.fra then
      return 'Delene må dekke hele ønsket.';
    end if;
    if a > b then
      return 'En del kan ikke slutte før den begynner.';
    end if;
    if forrige is not null and a <> forrige + 1 then
      return 'Delene må følge rett etter hverandre.';
    end if;
    forrige := b;
  end loop;
  if forrige <> ferie_delefeil.til then
    return 'Delene må dekke hele ønsket.';
  end if;
  return null;
end;
$function$;

CREATE OR REPLACE FUNCTION personal.ferie_etter_dagendring(fagmiljo uuid, medarbeider uuid, dato date)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
    -- Statusen vedtaket godkjente: feriestatusen, eller den andre statusen leder godkjente (#1236).
    select personal.ferie_godkjent_status(personal.ferieoppsett_sist(ferie_etter_dagendring.fagmiljo), v.art) into feriestatus
    from personal.ferievedtak v
    where v.id = g.vedtak_id;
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
$function$;

CREATE OR REPLACE FUNCTION personal.ferie_etter_endring()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if tg_op <> 'INSERT' then
    perform personal.ferie_etter_dagendring(old.fagmiljo_id, old.medarbeider_id, old.dato);
  end if;
  if tg_op = 'INSERT' or new.dato <> old.dato or new.medarbeider_id <> old.medarbeider_id then
    perform personal.ferie_etter_dagendring(new.fagmiljo_id, new.medarbeider_id, new.dato);
  end if;
  return null;
end;
$function$;

CREATE OR REPLACE FUNCTION personal.ferie_gi_tilbake(fagmiljo uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  f constant uuid := ferie_gi_tilbake.fagmiljo;
  feriestatuser constant text[] := array(
    select distinct v.status
    from personal.oppsett o
    cross join lateral unnest(personal.ferie_statuser(o.regler -> 'vacation')) v (status)
    where o.fagmiljo_id = f and o.regler ? 'vacation');
  medarbeider uuid;
  a record;
  x record;
  kjede uuid[];
  denne uuid;
  inn personal.endringer;
  status text;
  kandidater jsonb;
  k jsonb;
begin
  for medarbeider in
    select distinct e.medarbeider_id from personal.endringer e
    where e.fagmiljo_id = f and e.opphav = 'ferieavslag' and e.etter is null and e.kl = now() and e.oppforing_id is not null
    order by 1
  loop
    kandidater := '[]';
    for a in
      select e.dato, e.oppforing_id
      from personal.endringer e
      where e.fagmiljo_id = f and e.medarbeider_id = medarbeider
        and e.opphav = 'ferieavslag' and e.etter is null and e.kl = now() and e.oppforing_id is not null
      order by e.dato, e.id
    loop
      -- Kjeden bakover til registreringen som kom først: `inn` er raden den kom med.
      kjede := array[a.oppforing_id];
      denne := a.oppforing_id;
      loop
        inn := null;
        select * into inn from personal.endringer e
        where e.fagmiljo_id = f and e.medarbeider_id = medarbeider and e.dato = a.dato and e.oppforing_id = denne
        order by e.id
        limit 1;
        exit when inn.id is null or inn.foer is null or not (inn.foer ->> 'status' = any (feriestatuser));
        denne := null;
        select p.oppforing_id into denne from personal.endringer p
        where p.fagmiljo_id = f and p.medarbeider_id = medarbeider and p.dato = a.dato
          and p.id < inn.id and p.etter ->> 'status' = inn.foer ->> 'status'
        order by p.id desc
        limit 1;
        if denne is null or denne = any (kjede) then
          inn := null;
          exit;
        end if;
        kjede := kjede || denne;
      end loop;
      continue when inn.id is null;

      for x in
        select y.gammel, y.foer
        from (
          -- a) Byttet fra en annen status: registreringen før er den nyeste raden på dagen som endte i den statusen.
          select (
              select p.oppforing_id from personal.endringer p
              where p.fagmiljo_id = f and p.medarbeider_id = medarbeider and p.dato = a.dato
                and p.id < inn.id and p.etter ->> 'status' = inn.foer ->> 'status'
              order by p.id desc
              limit 1
            ) as gammel, inn.foer, inn.id
          where inn.foer is not null
          union all
          -- b) Fjernet av en bruker i samme lagring.
          select l.oppforing_id, l.foer, l.id
          from personal.endringer l
          where l.fagmiljo_id = f and l.medarbeider_id = medarbeider and l.dato = a.dato
            and l.kl = inn.kl and l.etter is null and l.opphav is null
            and l.oppforing_id <> all (kjede)
            and not (l.foer ->> 'status' = any (feriestatuser))
        ) y
        where y.gammel is not null
          and not exists (
            select 1 from personal.endringer q
            where q.fagmiljo_id = f and q.medarbeider_id = medarbeider and q.dato = a.dato
              and q.oppforing_id = y.gammel and q.opphav = 'aktivitet')
        order by y.id
      loop
        status := x.foer ->> 'status';
        continue when exists (
          select 1 from jsonb_array_elements(coalesce(personal.regler_for(f, a.dato) -> 'staffing', '[]'::jsonb)) s
          where s ->> 'statusId' = status);
        kandidater := kandidater || jsonb_build_object(
          'oppforing', x.gammel, 'medarbeider', medarbeider, 'dato', a.dato, 'status', status, 'foer', x.foer,
          -- En forekomst av en gjentakelse (ikke en periode): ønsket tok den ut av gjentakelsen da det kom.
          'gjentakelse', exists (
            select 1 from personal.statusserier s
            join personal.statusseriehistorikk h on h.serie_id = s.id
            where s.fagmiljo_id = f and s.medarbeider_id = medarbeider
              and h.hendelse = 'unntak' and h.dato = a.dato and h.kl = inn.kl
              and exists (
                select 1 from jsonb_array_elements(h.deler) d
                where d ->> 'status' = status
                  and (d -> 'regel' ->> 'frekvens' is distinct from 'dag' or d -> 'regel' ->> 'intervall' is distinct from '1'))));
      end loop;
    end loop;
    continue when jsonb_array_length(kandidater) = 0;
    if not personal.ferie_skriv_tilbake(f, kandidater) and jsonb_array_length(kandidater) > 1 then
      for k in select y from jsonb_array_elements(kandidater) y loop
        perform personal.ferie_skriv_tilbake(f, jsonb_build_array(k));
      end loop;
    end if;
  end loop;
end;
$function$;

CREATE OR REPLACE FUNCTION personal.ferie_godkjenningsstatuser(v jsonb)
 RETURNS text[]
 LANGUAGE plpgsql
 IMMUTABLE
 SET search_path TO ''
AS $function$
begin
  if v is null then
    return '{}'::text[];
  end if;
  return array(
    select t.s
    from unnest(array[v ->> 'vacationStatus'] || array(
      select jsonb_array_elements_text(case when jsonb_typeof(v -> 'approvalStatuses') = 'array' then v -> 'approvalStatuses' else '[]'::jsonb end)
    )) with ordinality t (s, n)
    where t.s is not null
    group by t.s
    order by min(t.n));
end;
$function$;

CREATE OR REPLACE FUNCTION personal.ferie_godkjent_status(v jsonb, art text)
 RETURNS text
 LANGUAGE plpgsql
 IMMUTABLE
 SET search_path TO ''
AS $function$
begin
  return case when art = 'onske' then v ->> 'vacationStatus' else personal.ferie_artstatus(v, art) end;
end;
$function$;

CREATE OR REPLACE FUNCTION personal.ferie_ledig(medarbeider uuid, dato date)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select not exists (
      select 1 from personal.oppforinger o
      where o.medarbeider_id = ferie_ledig.medarbeider and o.dato = ferie_ledig.dato and o.aktivitet_rot is null)
    and coalesce((select personal.aktiv_paa(m, ferie_ledig.dato) from personal.medarbeidere m where m.id = ferie_ledig.medarbeider), false)
$function$;

CREATE OR REPLACE FUNCTION personal.ferie_ledig_etter_avslag(v personal.ferievedtak, dato date)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  return coalesce((
      select personal.aktiv_paa(m, ferie_ledig_etter_avslag.dato) from personal.medarbeidere m where m.id = v.medarbeider_id
    ), false)
    and not exists (
      select 1 from personal.oppforinger o
      where o.medarbeider_id = v.medarbeider_id and o.dato = ferie_ledig_etter_avslag.dato and o.aktivitet_rot is null
        and not exists (
          select 1 from personal.endringer t
          where t.fagmiljo_id = v.fagmiljo_id and t.medarbeider_id = o.medarbeider_id and t.dato = o.dato
            and t.oppforing_id = o.id and t.gir_tilbake is not null and t.kl = v.vedtatt_kl
            and not exists (
              select 1 from personal.endringer n
              where n.fagmiljo_id = t.fagmiljo_id and n.medarbeider_id = t.medarbeider_id and n.dato = t.dato
                and n.oppforing_id = t.oppforing_id and n.id > t.id)));
end;
$function$;

CREATE OR REPLACE FUNCTION personal.ferie_omgjorbare(v personal.ferievedtak)
 RETURNS date[]
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select case
    when v.opphevet_kl is not null then '{}'::date[]
    when v.beslutning = 'godkjent' then
      array(select g.dato from personal.feriegodkjenninger g
            where g.vedtak_id = v.id and g.dato >= personal.i_dag(v.fagmiljo_id) order by g.dato)
    else array(select d from unnest(v.datoer) d
                where d >= personal.i_dag(v.fagmiljo_id) and personal.ferie_ledig_etter_avslag(v, d) order by d)
  end
$function$;

CREATE OR REPLACE FUNCTION personal.ferie_skriv_tilbake(fagmiljo uuid, kandidater jsonb)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  skrevet boolean := false;
begin
  perform set_config('personal.gir_tilbake', ferie_skriv_tilbake.kandidater::text, true);
  begin
    perform personal.skriv_kalender_internt(ferie_skriv_tilbake.fagmiljo, (
      select jsonb_agg(
          jsonb_strip_nulls(jsonb_build_object(
            'tid', k -> 'foer' -> 'tid', 'merknad', k -> 'foer' -> 'merknad', 'laast', k -> 'foer' -> 'laast', 'fritak', k -> 'foer' -> 'fritak'))
          || jsonb_build_object('medarbeider', k -> 'medarbeider', 'dato', k -> 'dato', 'oppforing', null, 'revisjon', null, 'status', k -> 'status')
        order by n)
      from jsonb_array_elements(ferie_skriv_tilbake.kandidater) with ordinality y (k, n)));
    if exists (
      select 1 from jsonb_array_elements(ferie_skriv_tilbake.kandidater) k
      where (k -> 'gjentakelse') = 'true'::jsonb and not exists (
        select 1 from personal.oppforinger o
        where o.medarbeider_id = (k ->> 'medarbeider')::uuid and o.dato = (k ->> 'dato')::date
          and o.status_id = k ->> 'status' and o.serie is not null)
    ) then
      raise exception 'Gjentakelsen har ikke lenger datoen.' using errcode = '22023';
    end if;
    skrevet := true;
  exception when sqlstate '22023' then
    -- Dagen står som den er etter avslaget.
    skrevet := false;
  end;
  perform set_config('personal.gir_tilbake', '', true);
  return skrevet;
end;
$function$;

CREATE OR REPLACE FUNCTION personal.ferie_statuser(v jsonb)
 RETURNS text[]
 LANGUAGE plpgsql
 IMMUTABLE
 SET search_path TO ''
AS $function$
begin
  if v is null then
    return '{}'::text[];
  end if;
  return array(select s from unnest(array[v ->> 'wishStatus'] || personal.ferie_godkjenningsstatuser(v)) s where s is not null);
end;
$function$;

CREATE OR REPLACE FUNCTION personal.ferie_uten_godkjenning(medarbeider uuid, dato date, feriestatus text)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  return exists (
      select 1 from personal.oppforinger o
      where o.medarbeider_id = ferie_uten_godkjenning.medarbeider and o.dato = ferie_uten_godkjenning.dato
        and o.status_id = ferie_uten_godkjenning.feriestatus and o.aktivitet_rot is null)
    and not exists (
      select 1 from personal.feriegodkjenninger g
      where g.medarbeider_id = ferie_uten_godkjenning.medarbeider and g.dato = ferie_uten_godkjenning.dato);
end;
$function$;

CREATE OR REPLACE FUNCTION personal.ferie_vedta(fagmiljo uuid, medarbeider uuid, art text, beslutning text, datoer date[], bekreftelse uuid, erstatter uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  aktor constant uuid := (select auth.uid());
  vid uuid;
begin
  insert into personal.ferievedtak (fagmiljo_id, medarbeider_id, bekreftelse_id, art, beslutning, fra, til, datoer, vedtatt_av, vedtatt_som, erstatter)
  values (ferie_vedta.fagmiljo, ferie_vedta.medarbeider, ferie_vedta.bekreftelse, ferie_vedta.art, ferie_vedta.beslutning,
    ferie_vedta.datoer[1], ferie_vedta.datoer[cardinality(ferie_vedta.datoer)], ferie_vedta.datoer, aktor,
    personal.meg(ferie_vedta.fagmiljo, aktor), ferie_vedta.erstatter)
  returning id into vid;
  if ferie_vedta.beslutning = 'godkjent' then
    insert into personal.feriegodkjenninger (medarbeider_id, dato, fagmiljo_id, vedtak_id)
    select ferie_vedta.medarbeider, d, ferie_vedta.fagmiljo, vid
    from unnest(ferie_vedta.datoer) d
    on conflict (medarbeider_id, dato) do update set vedtak_id = excluded.vedtak_id;
  else
    insert into personal.ferieavslag (vedtak_id, fagmiljo_id, medarbeider_id, datoer)
    values (vid, ferie_vedta.fagmiljo, ferie_vedta.medarbeider, ferie_vedta.datoer);
  end if;
  insert into personal.feriebeskjeder (fagmiljo_id, medarbeider_id, vedtak_id, beslutning)
  values (ferie_vedta.fagmiljo, ferie_vedta.medarbeider, vid, ferie_vedta.beslutning);
  return vid;
end;
$function$;

CREATE OR REPLACE FUNCTION personal.feriebeskjed_gjelder(vedtak uuid, beslutning text)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
$function$;

CREATE OR REPLACE FUNCTION personal.feriebeskjeder_varsle()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  r record;
begin
  for r in
    select n.fagmiljo_id, n.medarbeider_id, m.b, n.bare_ferie
    from (
      select t.fagmiljo_id, t.medarbeider_id,
        -- Gjelder alt ferieønsker eller ferie (ikke en annen status leder godkjenner, #1236)?
        bool_and(not exists (select 1 from personal.ferievedtak v where v.id = t.vedtak_id and v.art like 'status:%')) as bare_ferie
      from nye t
      group by t.fagmiljo_id, t.medarbeider_id
    ) n
    cross join lateral personal.varselmottakere(n.fagmiljo_id, n.medarbeider_id) m (b)
    where intern.enhetsvarselvalg_pa('ferie', m.b)
    order by n.fagmiljo_id, m.b
  loop
    perform intern.planlegg_enhetsvarsler('ferie', jsonb_build_array(jsonb_build_object(
      'bruker', r.b,
      'fagmiljo', r.fagmiljo_id,
      'nokkel', 'ferie:' || r.fagmiljo_id,
      'tittel', case when r.bare_ferie then 'Svar på ferieønske' else 'Svar fra leder' end,
      'tekst', case when r.bare_ferie then 'Leder har behandlet ferieønsket ditt. Trykk for å se svaret.'
        else 'Leder har behandlet fraværet ditt. Trykk for å se svaret.' end,
      'sti', personal.dagsti(r.fagmiljo_id, (
        select min(v.fra) from personal.feriebeskjeder b
        join personal.ferievedtak v on v.id = b.vedtak_id
        where b.fagmiljo_id = r.fagmiljo_id and b.medarbeider_id = r.medarbeider_id and b.kvittert_kl is null
          and personal.feriebeskjed_gjelder(b.vedtak_id, b.beslutning)
      )),
      'kl', now(),
      'data', jsonb_build_object('medarbeider', r.medarbeider_id)
    )));
  end loop;
  return null;
end;
$function$;

CREATE OR REPLACE FUNCTION personal.ferieonsker(fagmiljo uuid, medarbeider uuid DEFAULT NULL::uuid)
 RETURNS TABLE(medarbeider_id uuid, art text, fra date, til date, datoer date[], arbeidsdager integer, merknader text[])
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  with i as (
    select r -> 'vacation' ->> 'wishStatus' as onske, r -> 'vacation' ->> 'vacationStatus' as ferie,
      personal.ferie_godkjenningsstatuser(r -> 'vacation') as egne,
      coalesce((r -> 'periodsBridgeDaysOff') = 'true'::jsonb, false) as bro, r as regler,
      personal.i_dag(ferieonsker.fagmiljo) as i_dag
    from (select (personal.gjeldende_oppsett(ferieonsker.fagmiljo)).regler as r) x
    where x.r ? 'vacation'
  ),
  d as (
    select o.medarbeider_id, o.dato, o.merknad, o.serie, o.status_id,
      case when o.status_id = i.onske then 'onske' when o.status_id = i.ferie then 'ferie' else 'status:' || o.status_id end as art
    from i
    join personal.oppforinger o
      on o.fagmiljo_id = ferieonsker.fagmiljo
      and (ferieonsker.medarbeider is null or o.medarbeider_id = ferieonsker.medarbeider)
      and o.dato >= i.i_dag - 400
      and (o.status_id = i.onske or (o.status_id = any (i.egne) and not exists (
        select 1 from personal.feriegodkjenninger g where g.medarbeider_id = o.medarbeider_id and g.dato = o.dato)))
  ),
  n as (
    select d.*, lag(d.dato) over w as forrige, lag(d.serie) over w as forrige_serie
    from d
    window w as (partition by d.medarbeider_id, d.art order by d.dato)
  ),
  s as (
    select n.*,
      case
        when n.forrige is null then 1
        when n.forrige = n.dato - 1 then 0
        when (n.dato - n.forrige <= 10 or n.serie is not null or n.forrige_serie is not null)
          and personal.kjeden_bindes(ferieonsker.fagmiljo, n.medarbeider_id, n.status_id, (select i.bro from i), n.forrige, n.forrige_serie, n.dato, n.serie) then 0
        else 1
      end as ny
    from n
  ),
  o as (
    select s.*, sum(s.ny) over (partition by s.medarbeider_id, s.art order by s.dato) as gruppe
    from s
  ),
  f as (
    select o.medarbeider_id, o.art, min(o.dato) as fra, max(o.dato) as til, array_agg(o.dato order by o.dato) as datoer,
      coalesce(array_agg(distinct o.merknad) filter (where o.merknad is not null), '{}') as merknader
    from o
    group by o.medarbeider_id, o.art, o.gruppe
  )
  select f.medarbeider_id, f.art, f.fra, f.til, f.datoer,
    (select count(*)::integer from generate_series(f.fra, f.til, interval '1 day') g (x)
     where personal.dagtype((select i.regler from i), g.x::date) = 'work'),
    f.merknader
  from f
  where f.til >= (select i.i_dag from i)
$function$;

CREATE OR REPLACE FUNCTION personal.ferieoppsett(fagmiljo uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select (personal.gjeldende_oppsett(ferieoppsett.fagmiljo)).regler -> 'vacation'
$function$;

CREATE OR REPLACE FUNCTION personal.ferieoppsett_sist(fagmiljo uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  return (
    select o.regler -> 'vacation'
    from personal.oppsett o
    where o.fagmiljo_id = ferieoppsett_sist.fagmiljo and o.regler ? 'vacation'
    order by o.versjon desc
    limit 1);
end;
$function$;

CREATE OR REPLACE FUNCTION personal.feriesak_gjenopprettbare(s personal.feriesaker)
 RETURNS date[]
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  feriestatus constant text := personal.ferie_godkjent_status(personal.ferieoppsett(s.fagmiljo_id),
    (select v.art from personal.ferievedtak v where v.id = s.vedtak_id));
  i_dag constant date := personal.i_dag(s.fagmiljo_id);
begin
  if s.avklart_kl is not null
     or exists (select 1 from personal.ferievedtak v where v.id = s.vedtak_id and v.opphevet_kl is not null) then
    return '{}'::date[];
  end if;
  return array(
    select d from unnest(s.fjernet) d
    where not d = any (s.gjenopprettet) and d >= i_dag
      and (personal.ferie_ledig(s.medarbeider_id, d)
        or (feriestatus is not null and personal.ferie_uten_godkjenning(s.medarbeider_id, d, feriestatus)))
    order by d);
end;
$function$;

CREATE OR REPLACE FUNCTION personal.feriesak_json(s personal.feriesaker)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  kan constant date[] := personal.feriesak_gjenopprettbare(s);
begin
  return jsonb_build_object(
    'id', s.id, 'medarbeider', s.medarbeider_id,
    'vedtak', (select jsonb_build_object('id', v.id, 'art', v.art, 'fra', v.fra, 'til', v.til, 'datoer', to_jsonb(v.datoer))
               from personal.ferievedtak v where v.id = s.vedtak_id),
    'fjernet', to_jsonb(s.fjernet), 'gjenopprettet', to_jsonb(s.gjenopprettet),
    'kl', s.opprettet_kl, 'endret_som', s.endret_som,
    'avklart_kl', s.avklart_kl, 'avklart_som', s.avklart_som,
    'gjenopprettbare', to_jsonb(kan),
    'uten_godkjenning', to_jsonb(array(select d from unnest(kan) d where not personal.ferie_ledig(s.medarbeider_id, d) order by d)));
end;
$function$;

CREATE OR REPLACE FUNCTION personal.ferievarselkontroll(bruker uuid, nokkel text, data jsonb, fagmiljo uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  medarbeider uuid := (data ->> 'medarbeider')::uuid;
begin
  if fagmiljo is null or medarbeider is null or nokkel is distinct from 'ferie:' || fagmiljo
     or not personal.kan(personal.rolle(fagmiljo, bruker), 'view')
     or personal.meg(fagmiljo, bruker) is distinct from medarbeider then
    return false;
  end if;
  return exists (
    select 1 from personal.feriebeskjeder b
    where b.fagmiljo_id = fagmiljo and b.medarbeider_id = medarbeider and b.kvittert_kl is null
      and personal.feriebeskjed_gjelder(b.vedtak_id, b.beslutning)
  );
end;
$function$;

CREATE OR REPLACE FUNCTION personal.ferievedtak_json(v personal.ferievedtak)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select jsonb_build_object(
    'id', v.id, 'medarbeider', v.medarbeider_id, 'art', v.art, 'beslutning', v.beslutning,
    'fra', v.fra, 'til', v.til, 'datoer', to_jsonb(v.datoer),
    'vedtatt_som', v.vedtatt_som, 'vedtatt_kl', v.vedtatt_kl,
    'opphevet_som', v.opphevet_som, 'opphevet_kl', v.opphevet_kl,
    'erstatter', v.erstatter,
    'erstattet_av', (select x.id from personal.ferievedtak x where x.erstatter = v.id order by x.vedtatt_kl limit 1),
    'avslag_slettet', v.opphevet_kl is null and exists (
      select 1 from personal.ferieavslag a where a.vedtak_id = v.id and a.slettet_kl is not null),
    'omgjorbare', to_jsonb(personal.ferie_omgjorbare(v)))
$function$;

CREATE OR REPLACE FUNCTION personal.ferievurdering_json(v personal.ferievurderinger)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select case when v.id is not null then
    jsonb_build_object('id', v.id, 'deler', v.deler, 'revisjon', v.revisjon, 'vurdert_som', v.vurdert_som, 'vurdert_kl', v.vurdert_kl) end
$function$;

CREATE OR REPLACE FUNCTION personal.ferievurderinger_etter_godkjenning()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  g personal.feriegodkjenninger := coalesce(new, old);
begin
  perform personal.rydd_ferievurderinger(g.fagmiljo_id, g.medarbeider_id, g.dato);
  return null;
end;
$function$;

CREATE OR REPLACE FUNCTION personal.flytt_bortvalg(rot uuid, fra date, dager integer)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  rader personal.aktivitetsbortvalg[];
begin
  if dager is null or dager = 0 then
    return;
  end if;
  with tatt as (
    delete from personal.aktivitetsbortvalg b
    where b.rot = flytt_bortvalg.rot and b.dato >= flytt_bortvalg.fra
      -- En forekomst som står for seg selv eller er endret for seg, beholder identiteten sin når serien flyttes.
      and not exists (select 1 from personal.aktivitetsserier x where x.rot = b.rot and x.opprinnelig = b.dato)
      and not exists (
        select 1 from personal.aktivitetsunntak u
        join personal.aktivitetsserier x on x.id = u.serie_id
        where x.rot = b.rot and u.dato = b.dato and u.art = 'endret'
      )
    returning b.*
  )
  select array_agg(t) into rader from tatt t;
  insert into personal.aktivitetsbortvalg (fagmiljo_id, rot, dato, medarbeider_id, kl)
  select r.fagmiljo_id, r.rot, r.dato + flytt_bortvalg.dager, r.medarbeider_id, r.kl
  from unnest(rader) r
  on conflict do nothing;
end;
$function$;

CREATE OR REPLACE FUNCTION personal.flyttet_over(s personal.aktivitetsserier, fra date)
 RETURNS TABLE(serie personal.aktivitetsserier, dato date, etter boolean)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select x, u.dato, u.dato < flyttet_over.fra
  from personal.aktivitetsunntak u
  join personal.aktivitetsserier x on x.id = u.serie_id
  where x.rot = s.rot and u.art = 'endret' and personal.i_myndighetsomrade(s, x)
    and ((u.dato < flyttet_over.fra and u.ny_dato >= flyttet_over.fra) or (u.dato >= flyttet_over.fra and u.ny_dato < flyttet_over.fra))
  order by u.dato
$function$;

CREATE OR REPLACE FUNCTION personal.foer_antall(fagmiljo uuid, dato date, status text)
 RETURNS integer
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select coalesce((
    select (d.foer ->> foer_antall.status)::integer from personal.dager d
    where d.fagmiljo_id = foer_antall.fagmiljo and d.dato = foer_antall.dato and d.foer_xid = pg_current_xact_id()
  ), 0)
$function$;

CREATE OR REPLACE FUNCTION personal.folger_medlemmer(fagmiljo uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select personal.knytter_medlemmer(folger_medlemmer.fagmiljo)
    or (
      coalesce((select not f.testmiljo from public.fagmiljoer f where f.id = folger_medlemmer.fagmiljo), false)
      and exists (select 1 from personal.tilknyttede_fagmiljoer t where t.fagmiljo_id = folger_medlemmer.fagmiljo)
    )
$function$;

CREATE OR REPLACE FUNCTION personal.for_oppforing()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
  if (new.id, new.status_id, new.fra_min, new.til_min, new.merknad, new.laast, new.regelversjon, new.serie, new.aktivitet_rot, new.aktivitet_dato)
     is distinct from (old.id, old.status_id, old.fra_min, old.til_min, old.merknad, old.laast, old.regelversjon, old.serie, old.aktivitet_rot, old.aktivitet_dato) then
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
$function$;

CREATE OR REPLACE FUNCTION personal.fordeles(regler jsonb, status text)
 RETURNS boolean
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$
  select personal.statusdef(regler, status) is not null and exists (
    select 1 from jsonb_array_elements(regler -> 'staffing') r
    where r ->> 'statusId' = fordeles.status
      and exists (select 1 from jsonb_array_elements(r -> 'perWeekday') n where jsonb_typeof(n) = 'number' and (n #>> '{}')::numeric > 0)
  )
$function$;

CREATE OR REPLACE FUNCTION personal.fordelingsgrenser()
 RETURNS jsonb
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$
  select '{
    "historyFairness": null, "periodFairness": null, "shortTerm": null, "spacing": null, "weekday": null,
    "mixedCategories": null, "stability": null,
    "historyDays": {"min": 28, "max": 730, "label": "Tidshorisonten for historisk utjevning", "unit": "dager"},
    "shortWindowDays": {"min": 7, "max": 120, "label": "Det korte vinduet", "unit": "dager"},
    "catchUpLimit": {"min": 0, "max": 200, "label": "Største ekstra utjevning i én plan", "unit": "prosent"}
  }'::jsonb
$function$;

CREATE OR REPLACE FUNCTION personal.forekomst(s personal.aktivitetsserier, dato date)
 RETURNS personal.aktivitetsserier
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  u personal.aktivitetsunntak;
  tom personal.aktivitetsserier;
begin
  if dato is null or not personal.er_aktivitetsdato(s, dato) then
    return tom;
  end if;
  select * into u from personal.aktivitetsunntak x where x.serie_id = s.id and x.dato = forekomst.dato;
  if u.serie_id is null then
    s.start := dato;
    return s;
  end if;
  if u.art <> 'endret' then
    return tom;
  end if;
  s.start := u.ny_dato;
  s.dager := u.dager;
  s.fra_min := u.fra_min;
  s.til_min := u.til_min;
  s.kategori_id := u.kategori_id;
  s.tittel := u.tittel;
  s.beskrivelse := u.beskrivelse;
  s.malgruppe := u.malgruppe;
  return s;
end;
$function$;

CREATE OR REPLACE FUNCTION personal.forslag_foreldet(k personal.kladder)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select case when k.forslag_avtrykk is null then null
    else personal.avtrykk(personal.forslagsgrunnlag(k.fagmiljo_id, (k.forslag ->> 'grunnlagFra')::date, (k.forslag ->> 'grunnlagTil')::date))
      is distinct from k.forslag_avtrykk end
$function$;

CREATE OR REPLACE FUNCTION personal.forslagets_celleklokke()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  new.forslag := new.forslag || jsonb_build_object('celleklokke', nextval('personal.kladdrevisjoner'));
  return new;
end;
$function$;

CREATE OR REPLACE FUNCTION personal.forslagsgrunnlag(fagmiljo uuid, fra date, til date)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
      from (select personal.grunnlag_json(forslagsgrunnlag.fagmiljo, 'planner', null)
        - array['rolle', 'meg', 'simulering', 'vaktplanansvarlige', 'testmiljo', 'ferieansvarlig'] as g) x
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
$function$;

CREATE OR REPLACE FUNCTION personal.forste_aktivitetsdato(s personal.aktivitetsserier, fra date)
 RETURNS date
 LANGUAGE plpgsql
 IMMUTABLE
 SET search_path TO ''
AS $function$
declare
  a date := greatest(fra, personal.aktivitetens_fra(s));
  b constant date := coalesce(s.slutt, date '2099-12-31');
  d date;
begin
  while a <= b loop
    d := (select min(x) from personal.aktivitetsdatoer(s, a, least(b, a + 299)) x);
    if d is not null then
      return d;
    end if;
    a := a + 300;
  end loop;
  return null;
end;
$function$;

CREATE OR REPLACE FUNCTION personal.fridag_uten_feste(fagmiljo uuid, medarbeider uuid, status text, bro boolean, serier uuid[], dato date)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  steg integer;
  x date;
begin
  if not coalesce(fridag_uten_feste.bro, false)
     or not personal.er_brodag(fridag_uten_feste.fagmiljo, fridag_uten_feste.bro, fridag_uten_feste.dato) then
    return false;
  end if;
  if exists (
    select 1 from personal.uttrykkelige_perioder u
    where u.medarbeider_id = fridag_uten_feste.medarbeider and u.status_id = fridag_uten_feste.status
      and fridag_uten_feste.dato between u.fra and u.til
  ) then
    return false;
  end if;
  foreach steg in array array[-1, 1] loop
    x := fridag_uten_feste.dato + steg;
    -- Som `personal.kjeden_bindes`: høyst 31 fridager på rad.
    while abs(x - fridag_uten_feste.dato) < 31 and personal.er_brodag(fridag_uten_feste.fagmiljo, fridag_uten_feste.bro, x) loop
      x := x + steg;
    end loop;
    if exists (select 1 from personal.statusserieunntak u where u.serie_id = any (fridag_uten_feste.serier) and u.dato = x)
       and not exists (
         select 1 from personal.oppforinger o
         where o.medarbeider_id = fridag_uten_feste.medarbeider and o.dato = x and o.status_id = fridag_uten_feste.status
       ) then
      return true;
    end if;
  end loop;
  return false;
end;
$function$;

CREATE OR REPLACE FUNCTION personal.fristtekst(fagmiljo uuid, kl timestamp with time zone)
 RETURNS text
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select personal.dagfrase((fristtekst.kl at time zone t.tz)::date, 99) || ' kl. ' || to_char(fristtekst.kl at time zone t.tz, 'HH24.MI')
  from (select coalesce((personal.gjeldende_oppsett(fristtekst.fagmiljo)).tidssone, 'Europe/Oslo') as tz) t
$function$;

CREATE OR REPLACE FUNCTION personal.funksjonsbryter_endret()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform personal.synk_fagmiljo(new.fagmiljo_id);
  return null;
end;
$function$;

CREATE OR REPLACE FUNCTION personal.gjeldende_oppsett(fagmiljo uuid)
 RETURNS personal.oppsett
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select o.* from personal.oppsett o where o.fagmiljo_id = gjeldende_oppsett.fagmiljo order by o.versjon desc limit 1
$function$;

CREATE OR REPLACE FUNCTION personal.gjentakelse_alle(start date, regel jsonb, til date)
 RETURNS TABLE(dato date, nr bigint)
 LANGUAGE sql
 IMMUTABLE PARALLEL SAFE
 SET search_path TO ''
AS $function$
  with r as (
    select
      regel ->> 'frekvens' as frekvens,
      (regel ->> 'intervall')::int as n,
      least(
        til,
        date '2099-12-31',
        case when regel #>> '{slutt,type}' = 'dato' then personal.iso_dato(regel #>> '{slutt,dato}') end
      ) as grense,
      case when regel #>> '{slutt,type}' = 'antall' then (regel #>> '{slutt,antall}')::int end as antall,
      start - (extract(isodow from start)::int - 1) as uke0,
      extract(isodow from start)::int as ukedag,
      extract(day from start)::int as dag,
      coalesce((regel ->> 'siste')::boolean, false) as siste,
      (extract(day from start)::int - 1) / 7 + 1 as nummer
  ),
  maneder as (
    -- Den første dagen i hver N. måned fra startens måned, til grensen.
    select (date_trunc('month', start) + make_interval(months => i))::date as m
    from r, generate_series(0, ((extract(year from r.grense) - extract(year from start)) * 12 + extract(month from r.grense) - extract(month from start))::int, r.n) i
    where r.frekvens = 'maned' and r.grense >= start
  ),
  kandidater as (
    select start + i as d
    from r, generate_series(0, r.grense - start, r.n) i
    where r.frekvens = 'dag' and r.grense >= start
    union all
    select r.uke0 + i * 7 + (u.v::int - 1)
    from r, generate_series(0, (r.grense - r.uke0) / 7, r.n) i, jsonb_array_elements_text(regel -> 'ukedager') u(v)
    where r.frekvens = 'uke' and r.grense >= start
    union all
    select case
      when regel ->> 'manedsvalg' = 'ukedag' and r.siste then
        (m.m + interval '1 month - 1 day')::date
          - ((extract(isodow from (m.m + interval '1 month - 1 day'))::int - r.ukedag + 7) % 7)
      when regel ->> 'manedsvalg' = 'ukedag' then
        m.m + ((r.ukedag - extract(isodow from m.m)::int + 7) % 7) + (r.nummer - 1) * 7
      when r.dag <= extract(day from (m.m + interval '1 month - 1 day'))::int then
        m.m + (r.dag - 1)
    end
    from r, maneder m
    union all
    select case
      when extract(month from start) = 2 and extract(day from start) = 29
        and not (y % 4 = 0 and (y % 100 <> 0 or y % 400 = 0)) then null
      else make_date(y, extract(month from start)::int, extract(day from start)::int)
    end
    from r, generate_series(extract(year from start)::int, extract(year from r.grense)::int, r.n) y
    where r.frekvens = 'ar' and r.grense >= start
  ),
  nummerert as (
    select k.d, row_number() over (order by k.d) as nr
    from kandidater k, r
    where k.d is not null and k.d >= start and k.d <= r.grense
  )
  select nummerert.d, nummerert.nr
  from nummerert, r
  where r.antall is null or nummerert.nr <= r.antall
  order by nummerert.d
$function$;

CREATE OR REPLACE FUNCTION personal.gjentakelse_datoer(start date, regel jsonb, fra date, til date)
 RETURNS SETOF date
 LANGUAGE plpgsql
 IMMUTABLE PARALLEL SAFE
 SET search_path TO ''
AS $function$
declare
  feil text := personal.gjentakelsesfeil(start, regel);
begin
  if feil is not null then
    raise exception using errcode = '22023', message = feil;
  end if;
  if fra is null or til is null or fra > til or til - fra + 1 > 400 then
    raise exception using errcode = '22023', message = 'Tidsrommet må være fra 1 til 400 dager.';
  end if;
  return query
    select a.dato from personal.gjentakelse_alle(start, regel, til) a where a.dato >= fra order by a.dato;
end;
$function$;

CREATE OR REPLACE FUNCTION personal.gjentakelsesfeil(start date, regel jsonb)
 RETURNS text
 LANGUAGE plpgsql
 IMMUTABLE PARALLEL SAFE
 SET search_path TO ''
AS $function$
declare
  ugyldig constant text := 'Gjentakelsen er ugyldig.';
  ukedager constant text[] := array['mandag', 'tirsdag', 'onsdag', 'torsdag', 'fredag', 'lørdag', 'søndag'];
  frekvens text;
  tillatt text[];
  u jsonb;
  slutt jsonb;
  sluttdato date;
  navn text;
begin
  if start is null or start < date '2000-01-01' or start > date '2099-12-31' then
    return 'Startdatoen er ugyldig.';
  end if;
  if regel is null or jsonb_typeof(regel) <> 'object' then
    return ugyldig;
  end if;
  frekvens := case when jsonb_typeof(regel -> 'frekvens') = 'string' then regel ->> 'frekvens' end;
  if frekvens is null or frekvens not in ('dag', 'uke', 'maned', 'ar') then
    return 'Velg hvor ofte det skal gjentas.';
  end if;
  tillatt := case frekvens
    when 'uke' then array['frekvens', 'intervall', 'ukedager', 'fridager', 'slutt']
    when 'maned' then array['frekvens', 'intervall', 'manedsvalg', 'siste', 'fridager', 'slutt']
    else array['frekvens', 'intervall', 'fridager', 'slutt']
  end;
  if exists (select 1 from jsonb_object_keys(regel) k where k <> all (tillatt)) then
    return ugyldig;
  end if;
  if not personal.json_heltall(regel -> 'intervall', 1, 99) then
    return 'Intervallet må være et helt tall fra 1 til 99.';
  end if;
  -- «Også på fridager» (#1159) er valgt eller står ikke.
  if regel ? 'fridager' and (regel -> 'fridager') <> 'true'::jsonb then
    return ugyldig;
  end if;

  if frekvens = 'uke' then
    u := regel -> 'ukedager';
    if u is null or jsonb_typeof(u) <> 'array' or jsonb_array_length(u) = 0 then
      return 'Velg minst én ukedag.';
    end if;
    if exists (
      select 1
      from jsonb_array_elements(u) with ordinality e(v, i)
      where case
        when not personal.json_heltall(e.v, 1, 7) then true
        when e.i = 1 then false
        when not personal.json_heltall(u -> (e.i::int - 2), 1, 7) then true
        else (e.v #>> '{}')::numeric <= (u -> (e.i::int - 2) #>> '{}')::numeric
      end
    ) then
      return ugyldig;
    end if;
  end if;

  if frekvens = 'maned' then
    if jsonb_typeof(regel -> 'manedsvalg') is distinct from 'string' or regel ->> 'manedsvalg' not in ('dato', 'ukedag') then
      return 'Velg samme dato eller samme ukedag i måneden.';
    end if;
    if regel ? 'siste' and jsonb_typeof(regel -> 'siste') <> 'boolean' then
      return ugyldig;
    end if;
    if (regel -> 'siste') = 'true'::jsonb and regel ->> 'manedsvalg' <> 'ukedag' then
      return ugyldig;
    end if;
    navn := ukedager[extract(isodow from start)::int];
    if (regel -> 'siste') = 'true'::jsonb and start + 7 <= (date_trunc('month', start) + interval '1 month - 1 day')::date then
      return format('Startdatoen er ikke den siste %sen i måneden.', navn);
    end if;
    if regel ->> 'manedsvalg' = 'ukedag' and (regel -> 'siste') is distinct from 'true'::jsonb
      and (extract(day from start)::int - 1) / 7 + 1 > 4 then
      return format('Startdatoen er den femte %sen i måneden. Velg den siste.', navn);
    end if;
  end if;

  slutt := regel -> 'slutt';
  if slutt is null or jsonb_typeof(slutt) <> 'object' then
    return 'Velg når gjentakelsen slutter.';
  end if;
  if slutt -> 'type' = '"aldri"'::jsonb then
    if (select count(*) from jsonb_object_keys(slutt)) <> 1 then
      return ugyldig;
    end if;
  elsif slutt -> 'type' = '"dato"'::jsonb then
    if (select count(*) from jsonb_object_keys(slutt)) <> 2 then
      return ugyldig;
    end if;
    sluttdato := case when jsonb_typeof(slutt -> 'dato') = 'string' then personal.iso_dato(slutt ->> 'dato') end;
    if sluttdato is null or sluttdato > date '2099-12-31' then
      return 'Sluttdatoen er ugyldig.';
    end if;
    if sluttdato < start then
      return 'Sluttdatoen kan ikke være før startdatoen.';
    end if;
  elsif slutt -> 'type' = '"antall"'::jsonb then
    if (select count(*) from jsonb_object_keys(slutt)) <> 2 then
      return ugyldig;
    end if;
    if not personal.json_heltall(slutt -> 'antall', 1, 730) then
      return 'Antallet må være et helt tall fra 1 til 730.';
    end if;
  else
    return 'Velg når gjentakelsen slutter.';
  end if;

  if not exists (select 1 from personal.gjentakelse_alle(start, regel, date '2099-12-31')) then
    return 'Regelen gir ingen datoer.';
  end if;
  return null;
end;
$function$;

CREATE OR REPLACE FUNCTION personal.glem_eier_som()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if new.eier is distinct from old.eier and new.eier_som is not distinct from old.eier_som then
    new.eier_som := null;
  end if;
  return new;
end;
$function$;

CREATE OR REPLACE FUNCTION personal.grunnlag_json(fagmiljo uuid, r text, aktor uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  return jsonb_build_object(
    'rolle', r,
    'grunnlagsklokke', personal.grunnlagsklokke(grunnlag_json.fagmiljo),
    'i_dag', personal.i_dag(grunnlag_json.fagmiljo),
    'publisertTil', personal.publisert_til(grunnlag_json.fagmiljo),
    'enhet', personal.enhet(grunnlag_json.fagmiljo),
    'testmiljo', (select f.testmiljo from public.fagmiljoer f where f.id = grunnlag_json.fagmiljo),
    'meg', personal.meg(grunnlag_json.fagmiljo, aktor),
    'simulering', personal.vis_som_json(grunnlag_json.fagmiljo, aktor),
    'regelsett', coalesce((
      select jsonb_agg(personal.regelsett(o) order by o.versjon)
      from personal.oppsett o where o.fagmiljo_id = grunnlag_json.fagmiljo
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
      )
      -- Profilbildet slik resten av appen viser det: stien i den private bøtta, som
      -- nettleseren bare får en lenke til når den ser profilen (§1.6). Bare for
      -- de aktive medlemmene i fagmiljøet (personal-design.md §3).
      || case when p.avatar_path is not null and exists (
        select 1 from public.medlemskap ms
        where ms.bruker_id = m.bruker_id and ms.fagmiljo_id = m.fagmiljo_id and ms.status = 'aktiv'
      ) then jsonb_build_object('bilde', jsonb_build_object('sti', p.avatar_path, 'endret', p.updated_at)) else '{}'::jsonb end
      || case when personal.kan(r, 'editCalendar') then jsonb_build_object('kvalifikasjoner', coalesce((
        select jsonb_agg(jsonb_build_object('status', k.status_id, 'fra', k.fra, 'til', k.til) order by k.status_id, k.fra)
        from personal.kvalifikasjoner k where k.medarbeider_id = m.id
      ), '[]'::jsonb), 'ny', personal.er_ny(m)) else '{}'::jsonb end
      order by coalesce(m.syntetisk_navn, p.first_name || ' ' || p.last_name), m.id)
      from personal.medarbeidere m
      left join public.profiles p on p.id = m.bruker_id
      where m.fagmiljo_id = grunnlag_json.fagmiljo
    ), '[]'::jsonb),
    'vaktplanansvarlige', coalesce((
      select jsonb_agg(jsonb_build_object(
        'bruker', v.bruker_id,
        'navn', coalesce(nullif(btrim(concat_ws(' ', p.first_name, p.last_name)), ''), p.username),
        'fra', v.fra
      ) order by p.first_name, p.last_name, v.bruker_id)
      from personal.vaktplanansvarlige v
      join public.profiles p on p.id = v.bruker_id
      where v.fagmiljo_id = grunnlag_json.fagmiljo and v.til is null
        and personal.er_vaktplanansvarlig(v.fagmiljo_id, v.bruker_id)
        and personal.reell_rolle(v.fagmiljo_id, v.bruker_id) is not null
    ), '[]'::jsonb),
    'ferieansvarlig', personal.er_ferieansvarlig(grunnlag_json.fagmiljo, aktor)
  );
end;
$function$;

CREATE OR REPLACE FUNCTION personal.grunnlagsklokke(fagmiljo uuid)
 RETURNS timestamp with time zone
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  select k.siste_endring from public.personal_klokker k
  where k.fagmiljo_id = grunnlagsklokke.fagmiljo and k.maned is null and k.slag = 'kalender'
$function$;

CREATE OR REPLACE FUNCTION personal.gyldig_tid(tid jsonb)
 RETURNS boolean
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$
  select coalesce(jsonb_typeof(tid), 'null') = 'null' or (
    personal.er_heltall(tid -> 'start') and personal.er_heltall(tid -> 'end')
    and (tid ->> 'start')::numeric >= 0 and (tid ->> 'end')::numeric <= 1440
    and (tid ->> 'start')::numeric < (tid ->> 'end')::numeric
  )
$function$;

CREATE OR REPLACE FUNCTION personal.har_aktivitetsstatuser(fagmiljo uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select (intern.funksjonstilstand('personal-aktiviteter', har_aktivitetsstatuser.fagmiljo) <> 'av' and (exists (
    select 1 from personal.aktivitetsserier s
    where s.omfang_type = 'fagmiljo' and s.fagmiljo_id = har_aktivitetsstatuser.fagmiljo and s.malgruppe ? 'status'
  ) or exists (
    select 1 from personal.aktivitetsunntak u
    join personal.aktivitetsserier s on s.id = u.serie_id
    where s.omfang_type = 'fagmiljo' and s.fagmiljo_id = har_aktivitetsstatuser.fagmiljo and u.malgruppe ? 'status'
  ))) or exists (
    select 1 from personal.oppforinger o
    where o.fagmiljo_id = har_aktivitetsstatuser.fagmiljo and o.aktivitet_rot is not null
      and o.dato >= personal.i_dag(har_aktivitetsstatuser.fagmiljo)
  )
$function$;

CREATE OR REPLACE FUNCTION personal.har_handling(fagmiljo uuid, bruker uuid, handling text)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select case har_handling.handling
    when 'manageVacation' then personal.er_ferieansvarlig(har_handling.fagmiljo, har_handling.bruker)
    else personal.kan(personal.rolle(har_handling.fagmiljo, har_handling.bruker), har_handling.handling)
  end
$function$;

CREATE OR REPLACE FUNCTION personal.helligdag(dato date, kalender text DEFAULT 'no'::text)
 RETURNS text
 LANGUAGE plpgsql
 IMMUTABLE
 SET search_path TO ''
AS $function$
begin
  return (
    select h.navn
    from (select extract(year from dato)::integer as aar, personal.paaskedag(extract(year from dato)::integer) as p) x
    cross join lateral (values
      (1, make_date(x.aar, 1, 1), 'Første nyttårsdag'),
      (2, x.p - 3, 'Skjærtorsdag'),
      (3, x.p - 2, 'Langfredag'),
      (4, x.p, 'Første påskedag'),
      (5, x.p + 1, 'Andre påskedag'),
      (6, make_date(x.aar, 5, 1), 'Arbeidernes dag'),
      (7, make_date(x.aar, 5, 17), 'Grunnlovsdagen'),
      (8, x.p + 39, 'Kristi himmelfartsdag'),
      (9, x.p + 49, 'Første pinsedag'),
      (10, x.p + 50, 'Andre pinsedag'),
      (11, make_date(x.aar, 12, 25), 'Første juledag'),
      (12, make_date(x.aar, 12, 26), 'Andre juledag')
    ) h (n, d, navn)
    where kalender = 'no' and h.d = dato
    order by h.n desc
    limit 1
  );
end;
$function$;

CREATE OR REPLACE FUNCTION personal.historikksvar(fagmiljo uuid, ider bigint[], med_fritak boolean)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  with r as (
    select e.*,
      e.aktor is not null and exists (
        select 1 from personal.vaktplanansvarlige v
        where v.fagmiljo_id = historikksvar.fagmiljo and v.bruker_id = e.aktor and v.fra <= e.kl and (v.til is null or v.til > e.kl)
      ) as vpa
    from personal.synlige_endringer(historikksvar.fagmiljo, historikksvar.med_fritak) e
    where e.id = any (historikksvar.ider)
  ),
  a as (
    select x.aktor, x.aktor_medarbeider, x.vpa, row_number() over (order by x.aktor, x.aktor_medarbeider, x.vpa) - 1 as nr
    from (select distinct r.aktor, r.aktor_medarbeider, r.vpa from r where r.aktor is not null) x
  ),
  navn as (
    select a.nr, a.aktor, a.vpa, m.id as medarbeider, m as person
    from a
    left join personal.medarbeidere m
      on m.fagmiljo_id = historikksvar.fagmiljo
     and m.id = coalesce(a.aktor_medarbeider, (
       select x.id from personal.medarbeidere x where x.fagmiljo_id = historikksvar.fagmiljo and x.bruker_id = a.aktor
     ))
  )
  select jsonb_build_object(
    'rader', coalesce((
      select jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
        'id', r.id,
        'medarbeider', r.medarbeider_id,
        'dato', r.dato,
        'kl', r.kl,
        'aktor', (select a.nr from a where a.aktor = r.aktor and a.aktor_medarbeider is not distinct from r.aktor_medarbeider and a.vpa = r.vpa),
        'opphav', r.opphav,
        'foer', r.foer,
        'etter', r.etter,
        'oppforing', r.oppforing_id
      )) order by r.kl, r.id)
      from r
    ), '[]'::jsonb),
    'aktorer', coalesce((
      select jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
        'medarbeider', n.medarbeider,
        'navn', case
          when n.medarbeider is not null then personal.medarbeidernavn(n.person)
          else (select coalesce(nullif(btrim(concat_ws(' ', p.first_name, p.last_name)), ''), p.username) from public.profiles p where p.id = n.aktor)
        end,
        'rolle', case
          when personal.reell_rolle(historikksvar.fagmiljo, n.aktor) = 'localAdmin' then 'localAdmin'
          when n.vpa then 'planner'
        end
      )) order by n.nr)
      from navn n
    ), '[]'::jsonb)
  )
$function$;

CREATE OR REPLACE FUNCTION personal.hoppes_over(regler jsonb, regel jsonb, dato date)
 RETURNS boolean
 LANGUAGE plpgsql
 IMMUTABLE
 SET search_path TO ''
AS $function$
declare
  slag text;
begin
  if regel is null or (regel -> 'fridager') = 'true'::jsonb
     or (regel ->> 'frekvens' = 'dag' and regel ->> 'intervall' = '1') then
    return false;
  end if;
  slag := personal.dagtype(regler, dato);
  return case slag
    when 'work' then false
    when 'holiday' then true
    else not (regel ->> 'frekvens' = 'uke' or (regel ->> 'frekvens' = 'maned' and regel ->> 'manedsvalg' = 'ukedag'))
  end;
end;
$function$;

CREATE OR REPLACE FUNCTION personal.hovedoppforing(medarbeider uuid, dato date)
 RETURNS personal.oppforinger
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select * from personal.oppforinger o where o.id = (personal.cellens_ider(hovedoppforing.medarbeider, hovedoppforing.dato))[1]
$function$;

CREATE OR REPLACE FUNCTION personal.hovedstatusdef(regler jsonb, status text)
 RETURNS jsonb
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$
  select s from jsonb_array_elements(regler -> 'statuses') with ordinality e (s, n)
  where s ->> 'id' = hovedstatusdef.status and not s ? 'variantOf' order by n limit 1
$function$;

CREATE OR REPLACE FUNCTION personal.husk_foer(fagmiljo uuid, dato date, status text)
 RETURNS void
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
  update personal.dager d
  set foer = d.foer || jsonb_build_object(husk_foer.status, (
    select count(*) from personal.oppforinger o
    where o.fagmiljo_id = husk_foer.fagmiljo and o.dato = husk_foer.dato and o.status_id = husk_foer.status
  ))
  where d.fagmiljo_id = husk_foer.fagmiljo and d.dato = husk_foer.dato
    and d.foer_xid = pg_current_xact_id() and not d.foer ? husk_foer.status
$function$;

CREATE OR REPLACE FUNCTION personal.i_dag(fagmiljo uuid)
 RETURNS date
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select (now() at time zone coalesce((personal.gjeldende_oppsett(i_dag.fagmiljo)).tidssone, 'Europe/Oslo'))::date
$function$;

CREATE OR REPLACE FUNCTION personal.i_konflikt(c personal.kladdceller)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  erstattet constant jsonb := personal.erstattede(c.erstatter);
  regler jsonb;
begin
  if exists (
    select 1 from jsonb_array_elements(erstattet) x
    where not exists (
      select 1 from personal.oppforinger o
      where o.id = (x ->> 'id')::uuid and o.revisjon = (x ->> 'revisjon')::bigint
        and o.medarbeider_id = c.medarbeider_id and o.dato = c.dato
    )
  ) then
    return true;
  end if;
  if c.status_id is null then
    return false;
  end if;
  regler := personal.regler_for(c.fagmiljo_id, c.dato);
  return exists (
    select 1 from personal.oppforinger o
    where o.medarbeider_id = c.medarbeider_id and o.dato = c.dato
      and not exists (select 1 from jsonb_array_elements(erstattet) x where (x ->> 'id')::uuid = o.id)
      and (not personal.kan_kombineres(regler, c.status_id, o.status_id)
        or (personal.opptar(regler, c.status_id, o.status_id, o.aktivitet_rot is not null)
          and not exists (
            select 1 from jsonb_array_elements_text(c.sett) s
            where personal.sett_som(regler, c.status_id, s) = personal.sett_som(regler, c.status_id, o.status_id))))
  );
end;
$function$;

CREATE OR REPLACE FUNCTION personal.i_myndighetsomrade(s personal.aktivitetsserier, x personal.aktivitetsserier)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select x.rot = s.rot and x.opprinnelig is null
    and (personal.aktivitetsmyndighet(x.omfang_type, x.fagmiljo_id, x.gruppe_id, personal.eierident(x.eier, x.eier_som), (select auth.uid()))).administrere
    and coalesce(x.gyldig_fra, x.start) < coalesce(personal.myndighetsgrense(s), date '9999-12-31')
    and coalesce(x.gyldig_fra, x.start) > coalesce((
      select max(coalesce(y.gyldig_fra, y.start)) from personal.aktivitetsserier y
      where y.rot = s.rot and y.opprinnelig is null and coalesce(y.gyldig_fra, y.start) < coalesce(s.gyldig_fra, s.start)
        and (personal.aktivitetsmyndighet(y.omfang_type, y.fagmiljo_id, y.gruppe_id, personal.eierident(y.eier, y.eier_som), (select auth.uid()))).administrere is not true
    ), date '0001-01-01')
$function$;

CREATE OR REPLACE FUNCTION personal.innstillinger_json(m personal.medarbeidere)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select jsonb_build_object(
    'id', m.id,
    'revisjon', m.revisjon,
    'ny', personal.er_ny(m),
    'perioder', personal.perioder_json(m),
    'kvalifikasjoner', coalesce((
      select jsonb_agg(jsonb_build_object('status', k.status_id, 'fra', k.fra, 'til', k.til) order by k.status_id, k.fra)
      from personal.kvalifikasjoner k where k.medarbeider_id = m.id
    ), '[]'::jsonb),
    'vaktandel', coalesce((select v.plan from personal.vaktandeler v where v.medarbeider_id = m.id), '{"ordinary": [], "temporary": []}'::jsonb)
  )
$function$;

CREATE OR REPLACE FUNCTION personal.iso_dato(tekst text)
 RETURNS date
 LANGUAGE sql
 IMMUTABLE PARALLEL SAFE
 SET search_path TO ''
AS $function$
  select case
    when tekst ~ '^\d{4}-\d{2}-\d{2}$'
      and substr(tekst, 6, 2)::int between 1 and 12
      and substr(tekst, 9, 2)::int between 1 and extract(day from (make_date(substr(tekst, 1, 4)::int, substr(tekst, 6, 2)::int, 1) + interval '1 month - 1 day'))::int
      and substr(tekst, 1, 4)::int >= 1
    then make_date(substr(tekst, 1, 4)::int, substr(tekst, 6, 2)::int, substr(tekst, 9, 2)::int)
  end
$function$;

CREATE OR REPLACE FUNCTION personal.json_heltall(verdi jsonb, minst integer, mest integer)
 RETURNS boolean
 LANGUAGE sql
 IMMUTABLE PARALLEL SAFE
 SET search_path TO ''
AS $function$
  select case
    when jsonb_typeof(verdi) = 'number' then
      (verdi #>> '{}')::numeric = trunc((verdi #>> '{}')::numeric) and (verdi #>> '{}')::numeric between minst and mest
    else false
  end
$function$;

CREATE OR REPLACE FUNCTION personal.kalenderabonnement_json(a personal.kalenderabonnementer)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  select jsonb_build_object(
    'valg', a.valg,
    'opprettet', a.opprettet,
    'endret', a.endret,
    'lenkeLaget', a.lenke_laget,
    'sistHentet', a.sist_hentet
  )
$function$;

CREATE OR REPLACE FUNCTION personal.kalenderhentinger_per_vindu()
 RETURNS integer
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$
  select 30
$function$;

CREATE OR REPLACE FUNCTION personal.kalendernokkel_hash(nokkel text)
 RETURNS bytea
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$
  select sha256(convert_to(nokkel, 'UTF8'))
$function$;

CREATE OR REPLACE FUNCTION personal.kan(rolle text, handling text)
 RETURNS boolean
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$
  select coalesce(kan.handling = any (case kan.rolle
    when 'reader' then array['view', 'editOwnStatus', 'createActivity']
    when 'planner' then array['view', 'editOwnStatus', 'editCalendar', 'editPeople', 'editDutyShare', 'createActivity']
    when 'localAdmin' then array['view', 'editOwnStatus', 'editCalendar', 'editPeople', 'editDutyShare', 'editRules', 'manageExemption', 'managePlanners', 'createActivity', 'manageActivities', 'transferActivity']
  end), false)
$function$;

CREATE OR REPLACE FUNCTION personal.kan_gi_aktivitetsstatus(fagmiljo uuid, m jsonb)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select personal.kan(personal.rolle(kan_gi_aktivitetsstatus.fagmiljo, (select auth.uid())), 'editCalendar')
    or (m ->> 'type' = 'personer'
      and m -> 'personer' = jsonb_build_array(personal.meg(kan_gi_aktivitetsstatus.fagmiljo, (select auth.uid()))::text))
$function$;

CREATE OR REPLACE FUNCTION personal.kan_gjentas(regler jsonb, status text)
 RETURNS boolean
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$
  select coalesce(
    (personal.statusdef(regler, status) -> 'active') = 'true'::jsonb
      and (personal.statusdef(regler, status) -> 'uniquePerDay') is distinct from 'true'::jsonb
      and (personal.statusdef(regler, status) -> 'highlighted') is distinct from 'true'::jsonb
      and not exists (select 1 from jsonb_array_elements(regler -> 'staffing') r where r ->> 'statusId' = status),
    false)
$function$;

CREATE OR REPLACE FUNCTION personal.kan_kombineres(regler jsonb, a text, b text)
 RETURNS boolean
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$
  select case
    when da is null or db is null then false
    when fa = fb then coalesce((da -> 'repeatable') = 'true'::jsonb, false)
    else coalesce(da -> 'combinesWith', '[]'::jsonb) ? fb and coalesce(db -> 'combinesWith', '[]'::jsonb) ? fa
  end
  from (
    select coalesce(personal.statusdef(regler, kan_kombineres.a) ->> 'variantOf', kan_kombineres.a) as fa,
      coalesce(personal.statusdef(regler, kan_kombineres.b) ->> 'variantOf', kan_kombineres.b) as fb
  ) f
  cross join lateral (select personal.statusdef(regler, f.fa) as da, personal.statusdef(regler, f.fb) as db) d
$function$;

CREATE OR REPLACE FUNCTION personal.katalogplass(regler jsonb, status text)
 RETURNS integer
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$
  select coalesce(
    (select (n - 1)::integer from jsonb_array_elements(regler -> 'statuses') with ordinality e (s, n)
     where s ->> 'id' = coalesce(personal.statusdef(regler, katalogplass.status) ->> 'variantOf', katalogplass.status) order by n limit 1),
    jsonb_array_length(regler -> 'statuses'))
$function$;

CREATE OR REPLACE FUNCTION personal.kategori_i_omfang(kategori uuid, omfang_type text, fagmiljo uuid, gruppe uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select exists (
    select 1 from personal.aktivitetskategorier k
    where k.id = kategori_i_omfang.kategori and k.omfang_type = kategori_i_omfang.omfang_type
      and k.fagmiljo_id is not distinct from kategori_i_omfang.fagmiljo and k.gruppe_id is not distinct from kategori_i_omfang.gruppe
  )
$function$;

CREATE OR REPLACE FUNCTION personal.kategori_id(fagmiljo uuid, nokkel text)
 RETURNS uuid
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select personal.sikre_kategorier(kategori_id.fagmiljo);
  select k.id from personal.aktivitetskategorier k
  where k.omfang_type = 'fagmiljo' and k.fagmiljo_id = kategori_id.fagmiljo and k.nokkel = kategori_id.nokkel
$function$;

CREATE OR REPLACE FUNCTION personal.kategori_json(kategori uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select jsonb_build_object('nokkel', k.nokkel, 'navn', k.navn, 'ikon', k.ikon, 'aktiv', k.aktiv)
  from personal.aktivitetskategorier k where k.id = kategori_json.kategori
$function$;

CREATE OR REPLACE FUNCTION personal.kategorier_json(fagmiljo uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select coalesce(
    (
      select jsonb_agg(jsonb_build_object('nokkel', k.nokkel, 'navn', k.navn, 'ikon', k.ikon, 'aktiv', k.aktiv) order by k.rekkefolge, k.nokkel)
      from personal.aktivitetskategorier k
      where k.omfang_type = 'fagmiljo' and k.fagmiljo_id = kategorier_json.fagmiljo
    ),
    (select jsonb_agg(s || '{"aktiv": true}'::jsonb order by n) from jsonb_array_elements(personal.standardkategorier()) with ordinality e (s, n))
  )
$function$;

CREATE OR REPLACE FUNCTION personal.kjeden_bindes(fagmiljo uuid, medarbeider uuid, status text, bro boolean, a date, serie_a uuid, b date, serie_b uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  opphold boolean := false;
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
  return exists (
      select 1 from personal.uttrykkelige_perioder u
      where u.medarbeider_id = kjeden_bindes.medarbeider and u.status_id = kjeden_bindes.status
        and u.fra <= kjeden_bindes.a and u.til >= kjeden_bindes.b)
    or (personal.arbeidsdager_inntil(kjeden_bindes.fagmiljo, kjeden_bindes.medarbeider, kjeden_bindes.status, kjeden_bindes.bro, kjeden_bindes.a, -1)
      and personal.arbeidsdager_inntil(kjeden_bindes.fagmiljo, kjeden_bindes.medarbeider, kjeden_bindes.status, kjeden_bindes.bro, kjeden_bindes.b, 1));
end;
$function$;

CREATE OR REPLACE FUNCTION personal.kladd_etter_vaktforesporsel(fagmiljo uuid, endringer jsonb)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  k uuid;
  endret boolean;
begin
  select c.kladd_id into k from personal.kladdceller c
  join jsonb_array_elements(endringer) x on c.medarbeider_id = (x ->> 'medarbeider')::uuid and c.dato = (x ->> 'dato')::date
  where c.fagmiljo_id = kladd_etter_vaktforesporsel.fagmiljo
  limit 1;
  if k is null then
    return;
  end if;
  perform personal.las_kladd(kladd_etter_vaktforesporsel.fagmiljo);
  update personal.kladdceller c set sett = personal.sett_med(c.sett, n.statuser)
  from (
    select (y ->> 'medarbeider')::uuid as medarbeider, (y ->> 'dato')::date as dato, jsonb_agg(distinct y ->> 'status') as statuser
    from jsonb_array_elements(endringer) y
    where y ->> 'status' is not null
    group by 1, 2
  ) n
  where c.kladd_id = k and c.medarbeider_id = n.medarbeider and c.dato = n.dato and not c.sett @> n.statuser;
  endret := found;
  delete from personal.kladdceller c using jsonb_array_elements(endringer) x
  where c.kladd_id = k and c.medarbeider_id = (x ->> 'medarbeider')::uuid and c.dato = (x ->> 'dato')::date
    and personal.i_konflikt(c);
  if found or endret then
    perform personal.etter_kladdendring(k);
  end if;
end;
$function$;

CREATE OR REPLACE FUNCTION personal.kladd_json(fagmiljo uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
$function$;

CREATE OR REPLACE FUNCTION personal.kladd_uendret(c personal.kladdceller)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select case
    when c.status_id is null then personal.erstattede(c.erstatter) = '[]'::jsonb
    else jsonb_array_length(personal.erstattede(c.erstatter)) = 1 and exists (
      select 1 from personal.oppforinger o
      where o.id = (personal.erstattede(c.erstatter) -> 0 ->> 'id')::uuid
        and o.medarbeider_id = c.medarbeider_id and o.dato = c.dato and personal.samme_innhold(c, o))
  end
$function$;

CREATE OR REPLACE FUNCTION personal.kladdcelle_fra_forslag()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
begin
  if tg_op = 'UPDATE' and (new.status_id, new.fra_min, new.til_min, new.merknad, new.laast)
     is not distinct from (old.status_id, old.fra_min, old.til_min, old.merknad, old.laast) then
    new.fra_forslag := old.fra_forslag;
  else
    new.fra_forslag := coalesce(current_setting('personal.opphav', true), '') = 'fordeling';
  end if;
  return new;
end;
$function$;

CREATE OR REPLACE FUNCTION personal.kladdcelle_json(c personal.kladdceller)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  return jsonb_build_object(
    'medarbeider', c.medarbeider_id,
    'dato', c.dato,
    'revisjon', c.revisjon,
    'konflikt', personal.i_konflikt(c),
    'sett', c.sett,
    -- Den første for eldre versjoner av appen; alle bare når de er flere (#1028).
    'erstatter', personal.erstattede(c.erstatter) -> 0,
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
  ) || case when jsonb_typeof(c.erstatter) = 'array'
    then jsonb_build_object('erstatter_alle', c.erstatter) else '{}'::jsonb end;
end;
$function$;

CREATE OR REPLACE FUNCTION personal.kladdcelle_ser(c personal.kladdceller)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  regler constant jsonb := personal.regler_for(c.fagmiljo_id, c.dato);
begin
  return (
    select coalesce(jsonb_agg(s.status_id order by s.status_id), '[]'::jsonb)
    from (
      select distinct o.status_id from personal.oppforinger o
      where o.medarbeider_id = c.medarbeider_id and o.dato = c.dato
        and not exists (select 1 from jsonb_array_elements(personal.erstattede(c.erstatter)) x where (x ->> 'id')::uuid = o.id)
        and (o.aktivitet_rot is null or personal.opptar(regler, c.status_id, o.status_id, true))
    ) s
  );
end;
$function$;

CREATE OR REPLACE FUNCTION personal.kladdcelle_sett()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if tg_op = 'INSERT' or (new.status_id, new.erstatter, new.revisjon) is distinct from (old.status_id, old.erstatter, old.revisjon) then
    new.sett := personal.kladdcelle_ser(new);
  end if;
  return new;
end;
$function$;

CREATE OR REPLACE FUNCTION personal.kladdform(e jsonb)
 RETURNS boolean
 LANGUAGE plpgsql
 IMMUTABLE
 SET search_path TO ''
AS $function$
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
  if (e ? 'erstatter_revisjon') = (e ? 'erstatter') or e ? 'fritak' or e ? 'fritak_revisjon' then
    return false;
  end if;
  if e ? 'erstatter_revisjon' then
    if coalesce(jsonb_typeof(e -> 'erstatter_revisjon'), 'null') <> 'null' and not personal.er_heltall(e -> 'erstatter_revisjon') then
      return false;
    end if;
  elsif jsonb_typeof(e -> 'erstatter') is distinct from 'array'
     or jsonb_array_length(e -> 'erstatter') > 50
     or exists (
       select 1 from jsonb_array_elements(e -> 'erstatter') x
       where jsonb_typeof(x) is distinct from 'object'
         or exists (select 1 from jsonb_object_keys(x) k where k not in ('oppforing', 'revisjon'))
         or jsonb_typeof(x -> 'oppforing') is distinct from 'string'
         or (x ->> 'oppforing') !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
         or not personal.er_heltall(x -> 'revisjon'))
     or (select count(distinct x ->> 'oppforing') from jsonb_array_elements(e -> 'erstatter') x) <> jsonb_array_length(e -> 'erstatter') then
    return false;
  end if;
  return personal.endringsform((e - 'erstatter_revisjon' - 'erstatter') || jsonb_build_object('revisjon', null));
end;
$function$;

CREATE OR REPLACE FUNCTION personal.klokke_aktiviteter()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  f uuid[] := '{}';
begin
  if tg_table_name = 'aktivitetsunntak' then
    if tg_op <> 'DELETE' then
      f := f || (select array_agg(s.fagmiljo_id) from nye n join personal.aktivitetsserier s on s.id = n.serie_id);
    end if;
    if tg_op <> 'INSERT' then
      f := f || (select array_agg(s.fagmiljo_id) from gamle g join personal.aktivitetsserier s on s.id = g.serie_id);
    end if;
  else
    if tg_op <> 'DELETE' then
      f := f || (select array_agg(n.fagmiljo_id) from nye n);
    end if;
    if tg_op <> 'INSERT' then
      f := f || (select array_agg(g.fagmiljo_id) from gamle g);
    end if;
  end if;
  perform personal.ring_klokker(f, '{}', 'aktiviteter');
  return null;
end;
$function$;

CREATE OR REPLACE FUNCTION personal.klokke_ferie()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  f uuid[] := '{}';
begin
  if tg_op <> 'DELETE' then
    f := f || (select array_agg(distinct n.fagmiljo_id) from nye n);
  end if;
  if tg_op <> 'INSERT' then
    f := f || (select array_agg(distinct g.fagmiljo_id) from gamle g);
  end if;
  perform personal.ring_klokker(f, '{}', 'ferie');
  return null;
end;
$function$;

CREATE OR REPLACE FUNCTION personal.klokke_feriekalender()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  f uuid[] := '{}';
begin
  if tg_op <> 'DELETE' then
    f := f || (select array_agg(distinct n.fagmiljo_id) from nye n);
  end if;
  if tg_op <> 'INSERT' then
    f := f || (select array_agg(distinct g.fagmiljo_id) from gamle g);
  end if;
  perform personal.ring_klokker(f, '{}', 'feriekalender');
  return null;
end;
$function$;

CREATE OR REPLACE FUNCTION personal.klokke_grunnlag()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  f uuid[] := '{}';
begin
  if tg_argv[0] = 'fagmiljo' then
    if tg_op <> 'DELETE' then
      f := f || (select array_agg(n.fagmiljo_id) from nye n);
    end if;
    if tg_op <> 'INSERT' then
      f := f || (select array_agg(g.fagmiljo_id) from gamle g);
    end if;
  else
    if tg_op <> 'DELETE' then
      f := f || (select array_agg(m.fagmiljo_id) from nye n join personal.medarbeidere m on m.id = n.medarbeider_id);
    end if;
    if tg_op <> 'INSERT' then
      f := f || (select array_agg(m.fagmiljo_id) from gamle g join personal.medarbeidere m on m.id = g.medarbeider_id);
    end if;
  end if;
  perform personal.ring_klokker(f, '{}');
  return null;
end;
$function$;

CREATE OR REPLACE FUNCTION personal.klokke_kladd()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
$function$;

CREATE OR REPLACE FUNCTION personal.klokke_oppforinger()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if tg_op = 'INSERT' then
    perform personal.ring_klokker(array_agg(n.fagmiljo_id), array_agg(n.dato)) from nye n;
  elsif tg_op = 'DELETE' then
    perform personal.ring_klokker(array_agg(g.fagmiljo_id), array_agg(g.dato)) from gamle g;
  else
    perform personal.ring_klokker(array_agg(n.fagmiljo_id), array_agg(n.dato))
    from nye n
    join gamle g on g.medarbeider_id = n.medarbeider_id and g.dato = n.dato
    where (n.id, n.status_id, n.fra_min, n.til_min, n.merknad, n.laast, n.regelversjon, n.serie, n.aktivitet_rot, n.aktivitet_dato)
      is distinct from (g.id, g.status_id, g.fra_min, g.til_min, g.merknad, g.laast, g.regelversjon, g.serie, g.aktivitet_rot, g.aktivitet_dato);
    insert into personal.fritaksringer (fagmiljo_id, maned)
    select distinct n.fagmiljo_id, date_trunc('month', n.dato)::date
    from nye n
    join gamle g on g.medarbeider_id = n.medarbeider_id and g.dato = n.dato
    where (n.id, n.status_id, n.fra_min, n.til_min, n.merknad, n.laast, n.regelversjon, n.serie, n.aktivitet_rot, n.aktivitet_dato)
      is not distinct from (g.id, g.status_id, g.fra_min, g.til_min, g.merknad, g.laast, g.regelversjon, g.serie, g.aktivitet_rot, g.aktivitet_dato)
      and (n.fritak, n.fritak_revisjon) is distinct from (g.fritak, g.fritak_revisjon)
    on conflict do nothing;
  end if;
  return null;
end;
$function$;

CREATE OR REPLACE FUNCTION personal.klokke_profil()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform personal.ring_klokker(array(
    select m.fagmiljo_id from personal.medarbeidere m where m.bruker_id = new.id
    union
    select v.fagmiljo_id from personal.vaktplanansvarlige v where v.bruker_id = new.id and v.til is null
  ), '{}');
  return null;
end;
$function$;

CREATE OR REPLACE FUNCTION personal.knytt_til_gjentakelser(fagmiljo uuid, endringer jsonb)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  forrige_operasjon constant text := coalesce(current_setting('personal.serieoperasjon', true), '');
  regler constant jsonb := (personal.gjeldende_oppsett(knytt_til_gjentakelser.fagmiljo)).regler;
  r record;
begin
  for r in
    select o.id as oppforing, o.dato, u.serie_id as serie
    from jsonb_array_elements(knytt_til_gjentakelser.endringer) x
    join personal.oppforinger o
      on o.medarbeider_id = (x ->> 'medarbeider')::uuid and o.dato = (x ->> 'dato')::date and o.status_id = x ->> 'status'
    join personal.statusserier s on s.medarbeider_id = o.medarbeider_id and s.fagmiljo_id = knytt_til_gjentakelser.fagmiljo
    join personal.statusserieunntak u on u.serie_id = s.id and u.dato = o.dato and u.art in ('endret', 'slettet')
    where o.serie is null and o.aktivitet_rot is null
    order by o.dato, o.id, u.kl desc, s.id
  loop
    -- Registreringen er fortsatt løs, og er lik forekomsten gjentakelsen ville hatt den datoen.
    continue when not exists (
      select 1 from personal.oppforinger o
      join personal.seriedatoer(r.serie, r.dato, r.dato) t
        on (t.status_id, t.fra_min, t.til_min, t.merknad) is not distinct from (o.status_id, o.fra_min, o.til_min, o.merknad)
      where o.id = r.oppforing and o.serie is null);
    continue when exists (select 1 from personal.oppforinger o where o.serie = r.serie and o.dato = r.dato);
    continue when personal.periodeform(r.serie, regler) is not null;
    perform 1 from personal.statusserier y where y.id = r.serie for no key update skip locked;
    continue when not found;
    delete from personal.statusserieunntak u where u.serie_id = r.serie and u.dato = r.dato and u.art in ('endret', 'slettet');
    continue when not found;
    perform set_config('personal.serieoperasjon', 'ja', true);
    update personal.oppforinger o set serie = r.serie where o.id = r.oppforing;
    perform set_config('personal.serieoperasjon', forrige_operasjon, true);
    perform personal.ny_serierevisjon(r.serie, 'gjenopprettet', r.dato);
  end loop;
end;
$function$;

CREATE OR REPLACE FUNCTION personal.knytter_medlemmer(fagmiljo uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select coalesce((select not f.testmiljo from public.fagmiljoer f where f.id = knytter_medlemmer.fagmiljo), false)
    and intern.funksjonstilstand('personal', knytter_medlemmer.fagmiljo) <> 'av'
$function$;

CREATE OR REPLACE FUNCTION personal.koe_aktivitetsavstemming()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if tg_table_name = 'aktivitetsunntak' then
    if tg_op <> 'DELETE' then
      insert into personal.aktivitetsavstemminger (fagmiljo_id, rot)
      select distinct s.fagmiljo_id, s.rot from nye n join personal.aktivitetsserier s on s.id = n.serie_id
      where s.fagmiljo_id is not null
      on conflict do nothing;
    end if;
    if tg_op <> 'INSERT' then
      insert into personal.aktivitetsavstemminger (fagmiljo_id, rot)
      select distinct s.fagmiljo_id, s.rot from gamle g join personal.aktivitetsserier s on s.id = g.serie_id
      where s.fagmiljo_id is not null
      on conflict do nothing;
    end if;
  else
    if tg_op <> 'DELETE' then
      insert into personal.aktivitetsavstemminger (fagmiljo_id, rot)
      select distinct n.fagmiljo_id, n.rot from nye n where n.fagmiljo_id is not null
      on conflict do nothing;
    end if;
    if tg_op <> 'INSERT' then
      insert into personal.aktivitetsavstemminger (fagmiljo_id, rot)
      select distinct g.fagmiljo_id, g.rot from gamle g where g.fagmiljo_id is not null
      on conflict do nothing;
    end if;
  end if;
  return null;
end;
$function$;

CREATE OR REPLACE FUNCTION personal.koe_celler(celler jsonb, rader jsonb)
 RETURNS void
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
  insert into personal.varselko as k (fagmiljo_id, medarbeider_id, dato, oppgave_endret, aktor, oppgaver_endring)
  select c.fagmiljo_id, c.medarbeider_id, c.dato,
         coalesce((select bool_or(personal.er_oppgave(r.regler, s)) from unnest(c.statuser) s where s is not null), false),
         (select auth.uid()),
         coalesce((
           select jsonb_agg(jsonb_build_array(x.status_id, x.fra_min, x.til_min, x.fortegn))
           from jsonb_to_recordset(koe_celler.rader) x (fagmiljo_id uuid, medarbeider_id uuid, dato date, status_id text, fra_min smallint, til_min smallint, fortegn integer)
           where x.medarbeider_id = c.medarbeider_id and x.dato = c.dato and x.fagmiljo_id = c.fagmiljo_id
             and personal.er_oppgave(r.regler, x.status_id)
         ), '[]'::jsonb)
  from (
    select c.fagmiljo_id, c.medarbeider_id, c.dato, array_agg(c.foer) || array_agg(c.etter) as statuser
    from jsonb_to_recordset(koe_celler.celler) c (fagmiljo_id uuid, medarbeider_id uuid, dato date, foer text, etter text)
    group by c.fagmiljo_id, c.medarbeider_id, c.dato
  ) c
  cross join lateral (select (personal.oppsett_for(c.fagmiljo_id, c.dato)).regler) r
  on conflict (transaksjon, fagmiljo_id, medarbeider_id, dato) do update
    set oppgave_endret = k.oppgave_endret or excluded.oppgave_endret,
        aktor = case when k.aktor is not distinct from excluded.aktor then k.aktor end,
        oppgaver_endring = k.oppgaver_endring || excluded.oppgaver_endring
$function$;

CREATE OR REPLACE FUNCTION personal.kombinasjonsbrudd(oppforing uuid)
 RETURNS text
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  rad personal.oppforinger;
  regler jsonb;
  annen text;
  feil text[];
begin
  select * into rad from personal.oppforinger x where x.id = kombinasjonsbrudd.oppforing;
  if not found then
    return null;
  end if;
  regler := personal.regler_for(rad.fagmiljo_id, rad.dato);
  for annen in
    select x.status_id from personal.oppforinger x
    where x.medarbeider_id = rad.medarbeider_id and x.dato = rad.dato and x.id <> rad.id
    order by personal.katalogplass(regler, x.status_id), x.status_id
  loop
    continue when personal.kan_kombineres(regler, rad.status_id, annen);
    -- En status som ikke lenger finnes i oppsettet, kan ikke kombineres med noe.
    feil := personal.kombinasjonsfeil(regler, array[rad.status_id, annen]);
    return format('%s (%s).', coalesce(left(feil[1], -1), 'Statusene kan ikke kombineres'), rad.dato);
  end loop;
  return null;
end;
$function$;

CREATE OR REPLACE FUNCTION personal.kombinasjonsfeil(regler jsonb, statuser text[])
 RETURNS text[]
 LANGUAGE plpgsql
 IMMUTABLE
 SET search_path TO ''
AS $function$
declare
  kjente text[];
  feil text[] := '{}';
  a text;
  b text;
  melding text;
begin
  kjente := array(
    select u.s from unnest(statuser) with ordinality u (s, n)
    where personal.statusdef(regler, coalesce(personal.statusdef(regler, u.s) ->> 'variantOf', u.s)) is not null
    order by personal.katalogplass(regler, u.s), u.n
  );
  for i in 1 .. coalesce(cardinality(kjente), 0) loop
    for j in i + 1 .. cardinality(kjente) loop
      a := kjente[i];
      b := kjente[j];
      continue when personal.kan_kombineres(regler, a, b);
      melding := case
        when coalesce(personal.statusdef(regler, a) ->> 'variantOf', a) = coalesce(personal.statusdef(regler, b) ->> 'variantOf', b)
          then format('%s kan bare stå én gang samme dag.', personal.statusdef(regler, coalesce(personal.statusdef(regler, a) ->> 'variantOf', a)) ->> 'name')
        else format('%s kan ikke kombineres med %s.',
          personal.statusdef(regler, coalesce(personal.statusdef(regler, a) ->> 'variantOf', a)) ->> 'name',
          lower(personal.statusdef(regler, coalesce(personal.statusdef(regler, b) ->> 'variantOf', b)) ->> 'name'))
      end;
      if not melding = any (feil) then
        feil := feil || melding;
      end if;
    end loop;
  end loop;
  return feil;
end;
$function$;

CREATE OR REPLACE FUNCTION personal.konsolider_perioder(fagmiljo uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  m record;
  endret integer := 0;
  omkjoring integer := 0;
  avvik jsonb;
  kladd_for text;
  publisert_for text;
  spor_for text;
begin
  -- Øyeblikksbildet før (tabellene lages én gang per transaksjon og tømmes
  -- for hvert fagmiljø).
  create temporary table if not exists konsolidering_rader on commit drop as
  select o.id, o.medarbeider_id, o.dato, o.status_id, o.fra_min, o.til_min, o.merknad, o.laast, o.fritak,
    o.aktivitet_rot, o.regelversjon, o.serie
  from personal.oppforinger o with no data;
  delete from pg_temp.konsolidering_rader;
  insert into pg_temp.konsolidering_rader
  select o.id, o.medarbeider_id, o.dato, o.status_id, o.fra_min, o.til_min, o.merknad, o.laast, o.fritak,
    o.aktivitet_rot, o.regelversjon, o.serie
  from personal.oppforinger o
  where o.fagmiljo_id = konsolider_perioder.fagmiljo;

  create temporary table if not exists konsolidering_unntak on commit drop as
  select u.serie_id, x.medarbeider_id, u.dato, u.art, u.grunn, u.oppforing
  from personal.statusserieunntak u join personal.statusserier x on x.id = u.serie_id with no data;
  delete from pg_temp.konsolidering_unntak;
  insert into pg_temp.konsolidering_unntak
  select u.serie_id, x.medarbeider_id, u.dato, u.art, u.grunn, u.oppforing
  from personal.statusserieunntak u
  join personal.statusserier x on x.id = u.serie_id
  where x.fagmiljo_id = konsolider_perioder.fagmiljo;

  create temporary table if not exists konsolidering_spor on commit drop as
  select h.serie_id, h.revisjon, h.hendelse, h.dato, h.deler, h.unntak
  from personal.statusseriehistorikk h with no data;
  delete from pg_temp.konsolidering_spor;
  insert into pg_temp.konsolidering_spor
  select h.serie_id, h.revisjon, h.hendelse, h.dato, h.deler, h.unntak
  from personal.statusseriehistorikk h
  join personal.statusserier x on x.id = h.serie_id
  where x.fagmiljo_id = konsolider_perioder.fagmiljo;

  -- Seriene uten slutt: gjentakelser og perioder på ubestemt tid. Delene står,
  -- bortsett fra at starten kan flyttes bakover der en periode forlenges.
  create temporary table if not exists konsolidering_apne on commit drop as
  select d.serie_id, d.til, d.status_id, d.fra_min, d.til_min, d.merknad, d.regel
  from personal.statusseriedeler d with no data;
  delete from pg_temp.konsolidering_apne;
  insert into pg_temp.konsolidering_apne
  select d.serie_id, d.til, d.status_id, d.fra_min, d.til_min, d.merknad, d.regel
  from personal.statusseriedeler d
  join personal.statusserier x on x.id = d.serie_id
  where x.fagmiljo_id = konsolider_perioder.fagmiljo and personal.seriens_siste(x.id) is null;

  create temporary table if not exists konsolidering_starter on commit drop as
  select d.serie_id, d.fra from personal.statusseriedeler d with no data;
  delete from pg_temp.konsolidering_starter;
  insert into pg_temp.konsolidering_starter
  select a.serie_id, min(d.fra) from pg_temp.konsolidering_apne a
  join personal.statusseriedeler d on d.serie_id = a.serie_id
  group by a.serie_id;

  kladd_for := personal.konsolidering_avtrykk_kladd(konsolider_perioder.fagmiljo);
  publisert_for := personal.konsolidering_avtrykk_publisert(konsolider_perioder.fagmiljo);

  -- Normaliseringen, medarbeider for medarbeider over hele datoområdet.
  for m in
    select y.medarbeider_id, min(y.fra) as fra, max(y.til) as til
    from (
      select o.medarbeider_id, o.dato as fra, o.dato as til
      from personal.oppforinger o where o.fagmiljo_id = konsolider_perioder.fagmiljo
      union all
      select x.medarbeider_id, d.fra, coalesce(d.til, x.materialisert_til, d.fra)
      from personal.statusserier x join personal.statusseriedeler d on d.serie_id = x.id
      where x.fagmiljo_id = konsolider_perioder.fagmiljo
    ) y
    group by y.medarbeider_id
    order by y.medarbeider_id
  loop
    endret := endret + personal.normaliser_perioder(konsolider_perioder.fagmiljo, m.medarbeider_id, m.fra, m.til);
  end loop;

  -- Sammenligningen.
  avvik := jsonb_strip_nulls(jsonb_build_object(
    'forsvunnet', nullif((
      select count(*) from pg_temp.konsolidering_rader f
      where not exists (select 1 from personal.oppforinger o where o.id = f.id)
    ), 0),
    'endret', nullif((
      select count(*) from pg_temp.konsolidering_rader f
      join personal.oppforinger o on o.id = f.id
      where (o.medarbeider_id, o.dato, o.status_id, o.fra_min, o.til_min, o.merknad, o.laast, o.fritak, o.aktivitet_rot, o.regelversjon)
        is distinct from (f.medarbeider_id, f.dato, f.status_id, f.fra_min, f.til_min, f.merknad, f.laast, f.fritak, f.aktivitet_rot, f.regelversjon)
    ), 0),
    'nye_utenfor_perioder', nullif((
      select count(*) from personal.oppforinger o
      where o.fagmiljo_id = konsolider_perioder.fagmiljo
        and not exists (select 1 from pg_temp.konsolidering_rader f where f.id = o.id)
        and not (
          -- En tom dag inne i en serieperiode (en brodag eller en dag serien manglet),
          -- med periodens status og uten unntak.
          exists (
            select 1 from personal.statusseriedeler d
            where d.serie_id = o.serie and d.fra <= o.dato and (d.til is null or d.til >= o.dato)
              and d.status_id = o.status_id
          )
          and not exists (select 1 from personal.statusserieunntak u where u.serie_id = o.serie and u.dato = o.dato)
          and personal.kan_gjentas(personal.regler_for(konsolider_perioder.fagmiljo, o.dato), o.status_id)
        )
    ), 0),
    'unntak_borte', nullif((
      select count(*) from pg_temp.konsolidering_unntak f
      where not exists (
          select 1 from personal.statusserieunntak u join personal.statusserier x on x.id = u.serie_id
          where x.medarbeider_id = f.medarbeider_id and u.dato = f.dato
            and (u.art, u.grunn, u.oppforing) is not distinct from (f.art, f.grunn, f.oppforing)
        )
        -- Dagen er tatt inn i en periode med innholdet uendret (kontrollert over).
        and not exists (
          select 1 from personal.oppforinger o
          join personal.statusseriedeler d on d.serie_id = o.serie and d.fra <= o.dato and (d.til is null or d.til >= o.dato)
          where o.medarbeider_id = f.medarbeider_id and o.dato = f.dato and o.status_id = d.status_id
            and not o.laast and o.aktivitet_rot is null
        )
        -- Et kantunntak som er trimmet: datoen ligger ikke lenger innenfor perioden
        -- unntaket hørte til, det vil si serien selv eller serien registreringene
        -- dens er slått inn i (ikke en annen serie hos medarbeideren, som en
        -- gjentakelse på andre ukedager).
        and exists (
          select 1 from personal.statusserier x
          where (x.id = f.serie_id or x.id in (
              select o.serie from pg_temp.konsolidering_rader r join personal.oppforinger o on o.id = r.id
              where r.serie = f.serie_id))
            and f.dato >= (select min(d.fra) from personal.statusseriedeler d where d.serie_id = x.id)
            and f.dato <= coalesce(personal.seriens_siste(x.id), 'infinity'::date)
        )
    ), 0),
    'nye_unntak', nullif((
      select count(*) from personal.statusserieunntak u join personal.statusserier x on x.id = u.serie_id
      where x.fagmiljo_id = konsolider_perioder.fagmiljo
        and not exists (
          select 1 from pg_temp.konsolidering_unntak f
          where f.medarbeider_id = x.medarbeider_id and f.dato = u.dato
            and (f.art, f.grunn, f.oppforing) is not distinct from (u.art, u.grunn, u.oppforing)
        )
    ), 0),
    'spor_borte', nullif((
      select count(*) from pg_temp.konsolidering_spor f
      where not exists (
        select 1 from personal.statusseriehistorikk h
        where (h.serie_id, h.revisjon, h.hendelse, h.dato, h.deler, h.unntak)
          is not distinct from (f.serie_id, f.revisjon, f.hendelse, f.dato, f.deler, f.unntak)
      )
    ), 0),
    'ubestemt_endret', nullif((
      select count(*) from (
        (select * from pg_temp.konsolidering_apne
         except all
         select d.serie_id, d.til, d.status_id, d.fra_min, d.til_min, d.merknad, d.regel
         from personal.statusseriedeler d where d.serie_id in (select a.serie_id from pg_temp.konsolidering_apne a))
        union all
        -- Nye deler foran den gamle starten er lov (perioden forlenget bakover).
        (select d.serie_id, d.til, d.status_id, d.fra_min, d.til_min, d.merknad, d.regel
         from personal.statusseriedeler d
         where d.serie_id in (select a.serie_id from pg_temp.konsolidering_apne a)
           and (d.til is null or d.til >= (
             select min(f.fra) from pg_temp.konsolidering_starter f where f.serie_id = d.serie_id))
         except all
         select * from pg_temp.konsolidering_apne)
      ) y
    ), 0),
    'kladd', case when personal.konsolidering_avtrykk_kladd(konsolider_perioder.fagmiljo) is distinct from kladd_for then 1 end,
    'publisert', case when personal.konsolidering_avtrykk_publisert(konsolider_perioder.fagmiljo) is distinct from publisert_for then 1 end
  ));

  -- En ny kjøring skal ikke endre noe (heller ikke revisjonene).
  spor_for := personal.konsolidering_avtrykk_serier(konsolider_perioder.fagmiljo);
  for m in
    select o.medarbeider_id, min(o.dato) as fra, max(o.dato) as til
    from personal.oppforinger o where o.fagmiljo_id = konsolider_perioder.fagmiljo
    group by o.medarbeider_id
    order by o.medarbeider_id
  loop
    omkjoring := omkjoring + personal.normaliser_perioder(konsolider_perioder.fagmiljo, m.medarbeider_id, m.fra, m.til);
  end loop;
  if omkjoring <> 0 or personal.konsolidering_avtrykk_serier(konsolider_perioder.fagmiljo) is distinct from spor_for then
    avvik := avvik || jsonb_build_object('omkjoring', omkjoring);
  end if;

  if avvik <> '{}'::jsonb then
    raise exception 'Konsolideringen av periodene i fagmiljøet % ville endret mer enn koblingen til seriene: %',
      konsolider_perioder.fagmiljo, avvik::text
      using errcode = 'P0001';
  end if;

  return jsonb_build_object(
    'endret', endret,
    'registreringer', (select count(*) from pg_temp.konsolidering_rader),
    'koblet', (
      select count(*) from pg_temp.konsolidering_rader f join personal.oppforinger o on o.id = f.id
      where o.serie is distinct from f.serie
    ),
    'brodager', (
      select count(*) from personal.oppforinger o
      where o.fagmiljo_id = konsolider_perioder.fagmiljo
        and not exists (select 1 from pg_temp.konsolidering_rader f where f.id = o.id)
    ),
    'unntak_trimmet', (
      select count(*) from pg_temp.konsolidering_unntak f
      where not exists (
        select 1 from personal.statusserieunntak u join personal.statusserier x on x.id = u.serie_id
        where x.medarbeider_id = f.medarbeider_id and u.dato = f.dato
      )
    ),
    'serier', (select count(*) from personal.statusserier x where x.fagmiljo_id = konsolider_perioder.fagmiljo)
  );
end;
$function$;

CREATE OR REPLACE FUNCTION personal.konsolidering_avtrykk_kladd(fagmiljo uuid)
 RETURNS text
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select md5(coalesce(string_agg(
    concat_ws('|', c.id, c.kladd_id, c.medarbeider_id, c.dato, c.status_id, c.fra_min, c.til_min, c.merknad, c.laast, c.erstatter, c.revisjon),
    ',' order by c.id), ''))
  from personal.kladdceller c
  where c.fagmiljo_id = konsolidering_avtrykk_kladd.fagmiljo;
$function$;

CREATE OR REPLACE FUNCTION personal.konsolidering_avtrykk_publisert(fagmiljo uuid)
 RETURNS text
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select md5(coalesce(string_agg(
    concat_ws('|', c.publisering_id, c.medarbeider_id, c.dato, c.foer, c.etter, c.etter_id, c.etter_revisjon, c.etter_fritak_revisjon),
    ',' order by c.publisering_id, c.medarbeider_id, c.dato), ''))
  from personal.publiseringsceller c
  join personal.medarbeidere m on m.id = c.medarbeider_id
  where m.fagmiljo_id = konsolidering_avtrykk_publisert.fagmiljo;
$function$;

CREATE OR REPLACE FUNCTION personal.konsolidering_avtrykk_serier(fagmiljo uuid)
 RETURNS text
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select md5(concat_ws('#',
    (select string_agg(concat_ws('|', x.id, x.siste, x.materialisert_til, x.ryddet), ',' order by x.id)
     from personal.statusserier x where x.fagmiljo_id = konsolidering_avtrykk_serier.fagmiljo),
    (select string_agg(concat_ws('|', d.serie_id, d.fra, d.til, d.anker, d.status_id, d.fra_min, d.til_min, d.merknad, d.regel), ',' order by d.serie_id, d.fra)
     from personal.statusseriedeler d join personal.statusserier x on x.id = d.serie_id
     where x.fagmiljo_id = konsolidering_avtrykk_serier.fagmiljo),
    (select string_agg(concat_ws('|', u.serie_id, u.dato, u.art, u.grunn, u.oppforing), ',' order by u.serie_id, u.dato)
     from personal.statusserieunntak u join personal.statusserier x on x.id = u.serie_id
     where x.fagmiljo_id = konsolidering_avtrykk_serier.fagmiljo),
    (select string_agg(concat_ws('|', h.serie_id, h.revisjon), ',' order by h.serie_id, h.revisjon)
     from personal.statusseriehistorikk h join personal.statusserier x on x.id = h.serie_id
     where x.fagmiljo_id = konsolidering_avtrykk_serier.fagmiljo),
    (select string_agg(concat_ws('|', o.id, o.serie, o.revisjon), ',' order by o.id)
     from personal.oppforinger o where o.fagmiljo_id = konsolidering_avtrykk_serier.fagmiljo)
  ));
$function$;

CREATE OR REPLACE FUNCTION personal.kontonavn(bruker uuid)
 RETURNS text
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select coalesce(nullif(btrim(concat_ws(' ', p.first_name, p.last_name)), ''), p.username)
  from public.profiles p where p.id = kontonavn.bruker
$function$;

CREATE OR REPLACE FUNCTION personal.kontroller_aktiv_oppforing()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  m personal.medarbeidere;
begin
  if tg_op = 'UPDATE' and new.status_id = old.status_id then
    return new;
  end if;
  select * into m from personal.medarbeidere x where x.id = new.medarbeider_id;
  if not personal.aktiv_paa(m, new.dato) then
    raise exception '% var ikke registrert som medarbeider denne dagen.', personal.medarbeidernavn(m) using errcode = '23514';
  end if;
  return new;
end;
$function$;

CREATE OR REPLACE FUNCTION personal.kontroller_aktivitetsserie()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  f text;
begin
  if tg_op = 'UPDATE' and (
    new.rot <> old.rot or new.omfang_type <> old.omfang_type
    or new.fagmiljo_id is distinct from old.fagmiljo_id or new.gruppe_id is distinct from old.gruppe_id
    or new.opprettet_kl <> old.opprettet_kl
    or (new.opprettet_av is distinct from old.opprettet_av and new.opprettet_av is not null)
  ) then
    raise exception 'Omfanget og opprinnelsen til en aktivitet kan ikke endres.' using errcode = '23514';
  end if;
  if not personal.kategori_i_omfang(new.kategori_id, new.omfang_type, new.fagmiljo_id, new.gruppe_id) then
    raise exception 'Kategorien hører til et annet omfang.' using errcode = '23514';
  end if;
  f := coalesce(
    personal.aktivitetstekstfeil(new.tittel, 'Tittelen', 80, true),
    personal.aktivitetstekstfeil(new.beskrivelse, 'Beskrivelsen', 2000, false),
    case when new.fagmiljo_id is not null and (tg_op = 'INSERT' or new.malgruppe is distinct from old.malgruppe)
      then personal.malgruppefeil(new.fagmiljo_id, new.malgruppe) end,
    case when new.regel is not null then personal.gjentakelsesfeil(new.start, new.regel) end
  );
  if f is not null then
    raise exception '%', f using errcode = '23514';
  end if;
  -- Roten finnes så lenge noe har den (låsepunktet og revisjonen).
  if tg_op = 'INSERT' then
    insert into personal.aktivitetsrotter as r (rot) values (new.rot) on conflict (rot) do nothing;
  end if;
  return new;
end;
$function$;

CREATE OR REPLACE FUNCTION personal.kontroller_aktivitetsunntak()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  s personal.aktivitetsserier;
  f text;
begin
  select * into s from personal.aktivitetsserier x where x.id = new.serie_id;
  if s.opprinnelig is not null
     or (new.art <> 'utlost' and (s.regel is null or not personal.er_aktivitetsdato(s, new.dato))) then
    raise exception 'Unntaket gjelder ingen forekomst i serien.' using errcode = '23514';
  end if;
  if new.art = 'endret' then
    if not personal.kategori_i_omfang(new.kategori_id, s.omfang_type, s.fagmiljo_id, s.gruppe_id) then
      raise exception 'Kategorien hører til et annet omfang.' using errcode = '23514';
    end if;
    f := coalesce(
      personal.aktivitetstekstfeil(new.tittel, 'Tittelen', 80, true),
      personal.aktivitetstekstfeil(new.beskrivelse, 'Beskrivelsen', 2000, false),
      case when s.fagmiljo_id is not null and (tg_op = 'INSERT' or new.malgruppe is distinct from old.malgruppe)
        then personal.malgruppefeil(s.fagmiljo_id, new.malgruppe) end
    );
    if f is not null then
      raise exception '%', f using errcode = '23514';
    end if;
  end if;
  return new;
end;
$function$;

CREATE OR REPLACE FUNCTION personal.kontroller_bemanning()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  regler jsonb := personal.regler_for(new.fagmiljo_id, new.dato);
  tak integer := personal.tak(regler, new.status_id, new.dato);
  antall integer;
  foer integer;
  navn text;
begin
  if tak is null then
    return null;
  end if;
  select count(*) into antall from personal.oppforinger o
  where o.fagmiljo_id = new.fagmiljo_id and o.dato = new.dato and o.status_id = new.status_id;
  foer := personal.foer_antall(new.fagmiljo_id, new.dato, new.status_id);
  if antall > greatest(tak, foer) then
    navn := coalesce(personal.statusdef(regler, new.status_id) ->> 'name', 'Oppgaven');
    raise exception '%', case when tak = 1 then format('%s er tildelt flere %s.', navn, new.dato) else format('%s har flere enn %s %s.', navn, tak, new.dato) end
      using errcode = '23514';
  end if;
  return null;
end;
$function$;

CREATE OR REPLACE FUNCTION personal.kontroller_endring()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if tg_op = 'UPDATE' and personal.bare_kontosletting(to_jsonb(old), to_jsonb(new), array['aktor']) then
    return new;
  end if;
  raise exception 'Endringsloggen kan ikke endres.' using errcode = '42501';
end;
$function$;

CREATE OR REPLACE FUNCTION personal.kontroller_ferieansvarlig()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  felt text;
begin
  if personal.bare_kontosletting(to_jsonb(old), to_jsonb(new), array['tildelt_av', 'avsluttet_av']) then
    return new;
  end if;
  foreach felt in array array['id', 'fagmiljo_id', 'medarbeider_id', 'fra', 'tildelt_av']
    || case when old.til is not null then array['til', 'avsluttet_av'] else '{}'::text[] end
  loop
    if to_jsonb(new) -> felt is distinct from to_jsonb(old) -> felt then
      raise exception 'Feltet % kan ikke endres. Avslutt raden og lag en ny.', felt using errcode = '42501';
    end if;
  end loop;
  return new;
end;
$function$;

CREATE OR REPLACE FUNCTION personal.kontroller_fritak_i_oppsett()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  hvilken text;
begin
  perform personal.las_oppsett(new.fagmiljo_id, eksklusiv => true);
  select coalesce(personal.statusdef(new.regler, o.status_id) ->> 'name', o.status_id) into hvilken
  from personal.oppforinger o
  where o.fagmiljo_id = new.fagmiljo_id and o.dato >= new.gjelder_fra and o.fritak
    and (personal.statusdef(new.regler, o.status_id) ->> 'dutyExemption') is distinct from 'administrative'
  order by o.dato, o.status_id
  limit 1;
  if hvilken is not null then
    raise exception '«%» har administrativt vaktfritak i kalenderen fra og med %, og kan ikke miste adgangen til det. Fjern fritaket først.',
      hvilken, to_char(new.gjelder_fra, 'DD.MM.YYYY')
      using errcode = '22023';
  end if;
  return new;
end;
$function$;

CREATE OR REPLACE FUNCTION personal.kontroller_gjenoppretting()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if tg_op = 'UPDATE' and personal.bare_kontosletting(to_jsonb(old), to_jsonb(new), array['aktor']) then
    return new;
  end if;
  raise exception 'Gjenopprettingene kan ikke endres.' using errcode = '42501';
end;
$function$;

CREATE OR REPLACE FUNCTION personal.kontroller_kombinasjoner()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  feil constant text := personal.kombinasjonsbrudd(new.id);
begin
  if feil is not null then
    raise exception '%', feil using errcode = '23514';
  end if;
  return null;
end;
$function$;

CREATE OR REPLACE FUNCTION personal.kontroller_kvalifikasjon()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  fagmiljo uuid;
begin
  select m.fagmiljo_id into fagmiljo from personal.medarbeidere m where m.id = new.medarbeider_id;
  perform personal.las_oppsett(fagmiljo);
  perform 1 from personal.medarbeidere m where m.id = new.medarbeider_id for update;
  if exists (
    select 1 from personal.kvalifikasjoner k
    where k.medarbeider_id = new.medarbeider_id and k.status_id = new.status_id and k.id <> new.id
      and k.fra <= coalesce(new.til, 'infinity'::date) and new.fra <= coalesce(k.til, 'infinity'::date)
  ) then
    raise exception 'Kvalifikasjonsperiodene for samme oppgave kan ikke overlappe.' using errcode = '23P01';
  end if;
  return new;
end;
$function$;

CREATE OR REPLACE FUNCTION personal.kontroller_medarbeider()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
$function$;

CREATE OR REPLACE FUNCTION personal.kontroller_medarbeiderperiode()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
$function$;

CREATE OR REPLACE FUNCTION personal.kontroller_oppsett()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  forrige personal.oppsett;
begin
  if tg_op = 'UPDATE' and personal.bare_kontosletting(to_jsonb(old), to_jsonb(new), array['lagret_av']) then
    return new;
  end if;
  if tg_op <> 'INSERT' then
    raise exception 'Et lagret oppsett kan ikke endres. Lagre en ny versjon.' using errcode = '42501';
  end if;
  if not exists (select 1 from pg_catalog.pg_timezone_names z where z.name = new.tidssone) then
    raise exception 'Ukjent tidssone.' using errcode = '22023';
  end if;
  perform personal.las_oppsett(new.fagmiljo_id, eksklusiv => true);
  select o.* into forrige from personal.oppsett o where o.fagmiljo_id = new.fagmiljo_id order by o.versjon desc limit 1;
  if new.versjon <> coalesce(forrige.versjon, 0) + 1 then
    raise exception 'Oppsettet er endret av en annen. Hent det på nytt.' using errcode = 'PT409';
  end if;
  if new.gjelder_fra < forrige.gjelder_fra then
    raise exception 'En ny versjon av oppsettet kan ikke gjelde før den forrige.' using errcode = '22023';
  end if;
  return new;
end;
$function$;

CREATE OR REPLACE FUNCTION personal.kontroller_publisert()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
$function$;

CREATE OR REPLACE FUNCTION personal.kontroller_testmiljo()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if not new.testmiljo and exists (select 1 from personal.medarbeidere m where m.fagmiljo_id = new.id and m.syntetisk_navn is not null) then
    raise exception 'Testmerkingen kan ikke fjernes mens det finnes syntetiske medarbeidere i personalkalenderen.' using errcode = '23514';
  end if;
  if new.testmiljo and exists (select 1 from personal.medarbeidere m where m.fagmiljo_id = new.id and m.syntetisk_navn is null) then
    raise exception 'Et fagmiljø med virkelige medarbeidere i personalkalenderen kan ikke bli testmiljø.' using errcode = '23514';
  end if;
  return null;
end;
$function$;

CREATE OR REPLACE FUNCTION personal.kontroller_tilknytning()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
begin
  raise exception 'Tilknytningen kan ikke endres eller fjernes.' using errcode = '42501';
end;
$function$;

CREATE OR REPLACE FUNCTION personal.kontroller_vaktandel()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  tom constant jsonb := '{"ordinary": [], "temporary": []}';
  m personal.medarbeidere;
begin
  select * into m from personal.medarbeidere x where x.id = coalesce(new.medarbeider_id, old.medarbeider_id);
  if tg_op = 'UPDATE' and new.medarbeider_id <> old.medarbeider_id then
    raise exception 'Vaktandelen kan ikke flyttes til en annen medarbeider.' using errcode = '42501';
  end if;
  if personal.vaktandel_endrer_fortid(
    case when tg_op = 'INSERT' then tom else old.plan end,
    case when tg_op = 'DELETE' then tom else new.plan end,
    personal.i_dag(m.fagmiljo_id)
  ) then
    raise exception '%', personal.vaktandel_fortidsmelding() using errcode = '22023';
  end if;
  return coalesce(new, old);
end;
$function$;

CREATE OR REPLACE FUNCTION personal.kontroller_vaktplanansvarlig()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  felt text;
begin
  if personal.bare_kontosletting(to_jsonb(old), to_jsonb(new), array['tildelt_av', 'avsluttet_av']) then
    return new;
  end if;
  foreach felt in array array['id', 'fagmiljo_id', 'bruker_id', 'fra', 'tildelt_av']
    || case when old.til is not null then array['til', 'avsluttet_av'] else '{}'::text[] end
  loop
    if to_jsonb(new) -> felt is distinct from to_jsonb(old) -> felt then
      raise exception 'Feltet % kan ikke endres. Avslutt raden og lag en ny.', felt using errcode = '42501';
    end if;
  end loop;
  return new;
end;
$function$;

CREATE OR REPLACE FUNCTION personal.kontroller_vis_som()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if not coalesce((select f.testmiljo from public.fagmiljoer f where f.id = new.fagmiljo_id), false) then
    raise exception '«Vis som» finnes bare i et testmiljø.' using errcode = '23514';
  end if;
  if new.medarbeider_id is not null
     and not exists (select 1 from personal.medarbeidere m where m.id = new.medarbeider_id and m.syntetisk_navn is not null) then
    raise exception '«Vis som» gjelder bare syntetiske medarbeidere.' using errcode = '23514';
  end if;
  return new;
end;
$function$;

CREATE OR REPLACE FUNCTION personal.kortnavn(m personal.medarbeidere)
 RETURNS text
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  navn constant text := btrim(personal.medarbeidernavn(m));
  mine constant text[] := regexp_split_to_array(navn, '\s+');
  etternavn constant text := array_to_string(mine[2:], ' ');
  andre text[];
begin
  select array_agg(array_to_string(x.deler[2:], ' ')) into andre
  from (
    select regexp_split_to_array(btrim(personal.medarbeidernavn(y)), '\s+') as deler
    from personal.medarbeidere y
    where y.fagmiljo_id = m.fagmiljo_id and y.id <> m.id
  ) x
  where x.deler[1] = mine[1];
  if andre is null or etternavn = '' then
    return mine[1];
  end if;
  if exists (select 1 from unnest(andre) e where left(e, 1) = left(etternavn, 1)) then
    return navn;
  end if;
  return mine[1] || ' ' || left(etternavn, 1) || '.';
end;
$function$;

CREATE OR REPLACE FUNCTION personal.krev_endringsomfang(omfang text)
 RETURNS void
 LANGUAGE plpgsql
 IMMUTABLE
 SET search_path TO ''
AS $function$
begin
  if omfang is null or omfang not in ('bare_denne', 'fremtidige', 'hele') then
    raise exception 'Velg om endringen gjelder denne, denne og alle fremtidige, eller hele serien.' using errcode = '22023';
  end if;
end;
$function$;

CREATE OR REPLACE FUNCTION personal.krev_ferieansvar(fagmiljo uuid)
 RETURNS void
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform intern.krev_funksjon('personal-ferie', krev_ferieansvar.fagmiljo);
  if not personal.er_ferieansvarlig(krev_ferieansvar.fagmiljo, (select auth.uid())) then
    raise exception 'Bare ferieansvarlige kan behandle ferieønsker.' using errcode = '42501';
  end if;
end;
$function$;

CREATE OR REPLACE FUNCTION personal.krev_ferske_data()
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
begin
  if current_setting('transaction_isolation') <> 'read committed' then
    raise exception 'Personalkalenderen må endres i read committed.' using errcode = '25001';
  end if;
end;
$function$;

CREATE OR REPLACE FUNCTION personal.krev_gyldig_aktivitet(fagmiljo uuid, a jsonb, i_dag date, gammel_kategori text DEFAULT NULL::text)
 RETURNS void
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  feil constant text[] := personal.aktivitetsfeil(krev_gyldig_aktivitet.fagmiljo, krev_gyldig_aktivitet.a, krev_gyldig_aktivitet.gammel_kategori);
begin
  if cardinality(feil) > 0 then
    raise exception '%', array_to_string(feil, ' ') using errcode = '22023';
  end if;
  if (a ->> 'start')::date < krev_gyldig_aktivitet.i_dag then
    raise exception 'Aktiviteter kan bare legges inn fra i dag.' using errcode = '22023';
  end if;
  if a -> 'malgruppe' ? 'status' and not personal.kan_gi_aktivitetsstatus(krev_gyldig_aktivitet.fagmiljo, a -> 'malgruppe') then
    raise exception 'Bare vaktplanansvarlige kan la en aktivitet gi status til andre enn deg selv.' using errcode = '42501';
  end if;
end;
$function$;

CREATE OR REPLACE FUNCTION personal.krev_mottaker(fagmiljo uuid, foresporsel uuid, meg uuid)
 RETURNS personal.vaktforesporsler
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  f personal.vaktforesporsler;
  m personal.vaktforesporsel_mottakere;
begin
  -- En som ikke har forespørselen, får det samme svaret som når den er avsluttet: ingenting om hvem som har den.
  select * into f from personal.vaktforesporsler x where x.id = krev_mottaker.foresporsel and x.fagmiljo_id = krev_mottaker.fagmiljo for update;
  -- Kollegaen i et bytte som venter, kan svare før hen er varslet: fristen løper ikke ennå (#1258).
  if f.tilstand = 'aktiv' and f.varsles_kl is not null and f.motpart = meg and f.sluttfrist > now() then
    return f;
  end if;
  select * into m from personal.vaktforesporsel_mottakere x where x.foresporsel_id = f.id and x.medarbeider_id = meg and x.avsluttet is null;
  if f.id is null or f.tilstand <> 'aktiv' or meg is null or m.foresporsel_id is null then
    raise exception 'Forespørselen er ikke aktiv lenger.' using errcode = 'PT409';
  end if;
  if m.svarfrist <= now() then
    raise exception 'Fristen for å svare er ute.' using errcode = 'PT409';
  end if;
  return f;
end;
$function$;

CREATE OR REPLACE FUNCTION personal.krev_rotinvariant(rot uuid)
 RETURNS void
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if exists (
    select 1 from personal.aktivitetsserier a
    join personal.aktivitetsserier b on b.rot = a.rot and b.id > a.id and b.opprinnelig is null
    where a.rot = krev_rotinvariant.rot and a.opprinnelig is null
      and coalesce(a.gyldig_fra, a.start) <= case when b.regel is null then b.start else coalesce(b.slutt, date '2099-12-31') end
      and coalesce(b.gyldig_fra, b.start) <= case when a.regel is null then a.start else coalesce(a.slutt, date '2099-12-31') end
  ) then
    raise exception 'Delene av serien overlapper.' using errcode = '23514';
  end if;
  if exists (
    select 1 from personal.aktivitetsserier e
    join personal.aktivitetsserier x on x.rot = e.rot and x.opprinnelig is null and x.regel is null and x.start = e.opprinnelig
    where e.rot = krev_rotinvariant.rot and e.opprinnelig is not null
  ) then
    raise exception 'Datoen er alt brukt av en forekomst i serien som står for seg selv. Velg en annen dato.' using errcode = '22023';
  end if;
  if exists (
    select 1 from personal.aktivitetsserier e
    join personal.aktivitetsserier x on x.rot = e.rot and x.opprinnelig is null and x.regel is not null
    where e.rot = krev_rotinvariant.rot and e.opprinnelig is not null
      and personal.er_aktivitetsdato(x, e.opprinnelig)
      and not exists (
        select 1 from personal.aktivitetsunntak u where u.serie_id = x.id and u.dato = e.opprinnelig and u.art in ('utlost', 'slettet')
      )
  ) then
    raise exception 'Serien ville fått den samme forekomsten to ganger.' using errcode = '23514';
  end if;
end;
$function$;

CREATE OR REPLACE FUNCTION personal.krev_skrivetilgang(fagmiljo uuid, handling text)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform personal.krev_ferske_data();
  perform pg_advisory_xact_lock_shared(hashtextextended('ousfar.tilgang', 0));
  return personal.krev_tilgang(krev_skrivetilgang.fagmiljo, krev_skrivetilgang.handling);
end;
$function$;

CREATE OR REPLACE FUNCTION personal.krev_tidsrom(fra date, til date)
 RETURNS void
 LANGUAGE plpgsql
 IMMUTABLE
 SET search_path TO ''
AS $function$
begin
  if fra is null or til is null or til < fra or til - fra > 400 then
    raise exception 'Tidsrommet må være fra og med en dato til og med en senere, høyst 400 dager.' using errcode = '22023';
  end if;
end;
$function$;

CREATE OR REPLACE FUNCTION personal.krev_tilgang(fagmiljo uuid, handling text DEFAULT 'view'::text)
 RETURNS text
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  r text;
begin
  perform intern.krev_funksjon('personal', krev_tilgang.fagmiljo);
  r := personal.rolle(krev_tilgang.fagmiljo, (select auth.uid()));
  if not personal.kan(r, krev_tilgang.handling) then
    raise exception 'Rollen din i kalenderen gir ikke tilgang til dette.' using errcode = '42501';
  end if;
  return r;
end;
$function$;

CREATE OR REPLACE FUNCTION personal.krev_ulike_endringer(endringer jsonb)
 RETURNS void
 LANGUAGE plpgsql
 IMMUTABLE
 SET search_path TO ''
AS $function$
begin
  if exists (
    select 1 from jsonb_array_elements(endringer) x
    group by x ->> 'medarbeider', x ->> 'dato'
    having count(*) > 1 and bool_or(not x ? 'oppforing')
  ) then
    raise exception 'Samme celle er med flere ganger.' using errcode = '22023';
  end if;
  if exists (
    select 1 from jsonb_array_elements(endringer) x
    where x ->> 'oppforing' is not null
    group by x ->> 'oppforing'
    having count(*) > 1
  ) then
    raise exception 'Samme registrering er med flere ganger.' using errcode = '22023';
  end if;
end;
$function$;

CREATE OR REPLACE FUNCTION personal.krever_kvalifikasjon(fagmiljo uuid, dato date)
 RETURNS text[]
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
begin
  return personal.krever_kvalifikasjon(personal.regler_for(krever_kvalifikasjon.fagmiljo, krever_kvalifikasjon.dato));
end;
$function$;

CREATE OR REPLACE FUNCTION personal.krever_kvalifikasjon(regler jsonb)
 RETURNS text[]
 LANGUAGE plpgsql
 IMMUTABLE
 SET search_path TO ''
AS $function$
begin
  return (
    select coalesce(array_agg(s ->> 'id'), '{}')
    from jsonb_array_elements(coalesce(regler -> 'statuses', '[]'::jsonb)) s
    where (s -> 'requiresQualification') = 'true'::jsonb
  );
end;
$function$;

CREATE OR REPLACE FUNCTION personal.kvalifikasjoner_paa(medarbeider uuid, dag date)
 RETURNS text[]
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select coalesce(array_agg(distinct k.status_id order by k.status_id), '{}')
  from personal.kvalifikasjoner k
  where k.medarbeider_id = kvalifikasjoner_paa.medarbeider and k.fra <= kvalifikasjoner_paa.dag and (k.til is null or k.til >= kvalifikasjoner_paa.dag)
$function$;

CREATE OR REPLACE FUNCTION personal.kvalifisert(medarbeider uuid, status text, dato date)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  return exists (
    select 1 from personal.kvalifikasjoner k
    where k.medarbeider_id = kvalifisert.medarbeider and k.status_id = kvalifisert.status
      and k.fra <= kvalifisert.dato and (k.til is null or k.til >= kvalifisert.dato)
  );
end;
$function$;

CREATE OR REPLACE FUNCTION personal.lagre_aktivitet(n personal.aktivitetsserier)
 RETURNS personal.aktivitetsserier
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  ut personal.aktivitetsserier;
begin
  delete from personal.aktivitetsunntak u
  where u.serie_id = n.id and u.art <> 'utlost' and (n.regel is null or not personal.er_aktivitetsdato(n, u.dato));
  update personal.aktivitetsserier x
  set kategori_id = n.kategori_id, tittel = n.tittel, beskrivelse = n.beskrivelse, start = n.start,
    gyldig_fra = n.gyldig_fra, slutt = n.slutt, dager = n.dager, fra_min = n.fra_min, til_min = n.til_min,
    regel = n.regel, malgruppe = n.malgruppe, eier = n.eier, eier_som = n.eier_som, endret_av = n.endret_av, endret_kl = n.endret_kl
  where x.id = n.id
  returning * into ut;
  return ut;
end;
$function$;

CREATE OR REPLACE FUNCTION personal.las_aktivitet(fagmiljo uuid, serie uuid, revisjon integer)
 RETURNS personal.aktivitetsserier
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  s personal.aktivitetsserier;
  r uuid;
begin
  select x.rot into r from personal.aktivitetsserier x
  where x.id = las_aktivitet.serie and x.omfang_type = 'fagmiljo' and x.fagmiljo_id = las_aktivitet.fagmiljo;
  if r is null then
    raise exception 'Aktiviteten finnes ikke.' using errcode = 'P0002';
  end if;
  perform personal.las_rot(r);
  select * into s from personal.aktivitetsserier x where x.id = las_aktivitet.serie;
  if s.id is null then
    raise exception 'Aktiviteten er endret av en annen. Den er hentet på nytt.' using errcode = 'PT409';
  end if;
  if (personal.aktivitetsmyndighet(s.omfang_type, s.fagmiljo_id, s.gruppe_id, personal.eierident(s.eier, s.eier_som), (select auth.uid()))).administrere is not true then
    raise exception 'Du kan bare endre aktiviteter du eier.' using errcode = '42501';
  end if;
  if (select x.revisjon from personal.aktivitetsrotter x where x.rot = r) is distinct from las_aktivitet.revisjon then
    raise exception 'Aktiviteten er endret av en annen. Den er hentet på nytt.' using errcode = 'PT409';
  end if;
  return s;
end;
$function$;

CREATE OR REPLACE FUNCTION personal.las_dag(fagmiljo uuid, dato date)
 RETURNS void
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
  insert into personal.dager as d (fagmiljo_id, dato) values (las_dag.fagmiljo, las_dag.dato)
  on conflict (fagmiljo_id, dato) do update set
    endringer = d.endringer + 1,
    foer = case when d.foer_xid = pg_current_xact_id() then d.foer else '{}' end,
    foer_xid = pg_current_xact_id()
$function$;

CREATE OR REPLACE FUNCTION personal.las_ferieonsker(medarbeider uuid)
 RETURNS void
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select pg_advisory_xact_lock(hashtextextended('personal.ferie:' || las_ferieonsker.medarbeider::text, 0))
$function$;

CREATE OR REPLACE FUNCTION personal.las_for_stilling()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform pg_advisory_xact_lock_shared(hashtextextended('personal.oppsett:' || x.fagmiljo_id::text, 0))
  from (
    select distinct m.fagmiljo_id from personal.medarbeidere m
    where m.bruker_id in (new.bruker_id, old.bruker_id)
    order by 1
  ) x;
  return null;
end;
$function$;

CREATE OR REPLACE FUNCTION personal.las_kladd(fagmiljo uuid)
 RETURNS void
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select pg_advisory_xact_lock(hashtextextended('personal.kladd:' || las_kladd.fagmiljo::text, 0))
$function$;

CREATE OR REPLACE FUNCTION personal.las_medarbeider(fagmiljo uuid, medarbeider uuid, forventet_revisjon bigint)
 RETURNS personal.medarbeidere
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  m personal.medarbeidere;
begin
  perform personal.las_oppsett(las_medarbeider.fagmiljo);
  select * into m from personal.medarbeidere x
  where x.id = las_medarbeider.medarbeider and x.fagmiljo_id = las_medarbeider.fagmiljo
  for update;
  if not found then
    raise exception 'Ukjent medarbeider.' using errcode = '22023';
  end if;
  -- Avsluttet først: det sier mer enn en konflikt, og står også etter en ny henting.
  if not personal.aktiv_fremover(m, personal.i_dag(m.fagmiljo_id)) then
    raise exception '% er ikke lenger medarbeider.', personal.medarbeidernavn(m) using errcode = '22023';
  end if;
  if m.revisjon is distinct from las_medarbeider.forventet_revisjon then
    raise exception 'Medarbeideren er endret av en annen siden den ble hentet. Hent den på nytt.' using errcode = 'PT409';
  end if;
  return m;
end;
$function$;

CREATE OR REPLACE FUNCTION personal.las_oppsett(fagmiljo uuid, eksklusiv boolean DEFAULT false)
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
begin
  perform personal.krev_ferske_data();
  if las_oppsett.eksklusiv then
    perform pg_advisory_xact_lock(hashtextextended('personal.oppsett:' || las_oppsett.fagmiljo::text, 0));
  else
    perform pg_advisory_xact_lock_shared(hashtextextended('personal.oppsett:' || las_oppsett.fagmiljo::text, 0));
  end if;
end;
$function$;

CREATE OR REPLACE FUNCTION personal.las_paaminnelser(fagmiljo uuid, bruker uuid, eksklusiv boolean)
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
begin
  if las_paaminnelser.eksklusiv then
    perform pg_advisory_xact_lock(hashtextextended('personal.paaminnelser:' || las_paaminnelser.fagmiljo || ':' || las_paaminnelser.bruker, 0));
  else
    perform pg_advisory_xact_lock_shared(hashtextextended('personal.paaminnelser:' || las_paaminnelser.fagmiljo || ':' || las_paaminnelser.bruker, 0));
  end if;
end;
$function$;

CREATE OR REPLACE FUNCTION personal.las_periodeendringer(f uuid, endringer jsonb)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  i_dag constant date := personal.i_dag(f);
  horisont constant date := personal.seriehorisont(f);
  serier constant jsonb := coalesce((select jsonb_agg(s) from jsonb_array_elements(endringer) e, jsonb_array_elements(coalesce(e -> 'serier', '[]')) s), '[]');
  datoer constant jsonb := coalesce((select jsonb_agg(c) from jsonb_array_elements(endringer) e,
    jsonb_array_elements(coalesce(e -> 'celler', '[]') || coalesce(e -> 'kladd', '[]')) c), '[]');
begin
  perform personal.las_oppsett(f);
  perform 1 from (
    select ss.id from personal.statusserier ss
    where ss.fagmiljo_id = f and ss.id in (
      select (s ->> 'serie')::uuid from jsonb_array_elements(serier) s
      where s ->> 'serie' ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$')
    order by ss.id
    for no key update
  ) l;
  perform personal.las_dag(f, x.d)
  from (
    select (e ->> 'dato')::date as d from jsonb_array_elements(datoer) e
    union
    select g::date from jsonb_array_elements(serier) s
    cross join lateral (
      select
        greatest(i_dag, least(
          (select min((d ->> 'fra')::date) from jsonb_array_elements(coalesce(s -> 'deler', '[]')) d where d ->> 'fra' ~ '^\d{4}-\d{2}-\d{2}$'),
          (select min(sd.fra) from personal.statusseriedeler sd where sd.serie_id::text = s ->> 'serie'))) as lo,
        least(horisont, greatest(
          (select max(coalesce((d ->> 'til')::date, horisont)) from jsonb_array_elements(coalesce(s -> 'deler', '[]')) d
           where coalesce(d ->> 'til', '2000-01-01') ~ '^\d{4}-\d{2}-\d{2}$'),
          (select max(coalesce(sd.til, horisont)) from personal.statusseriedeler sd where sd.serie_id::text = s ->> 'serie'))) as hi
    ) r
    cross join generate_series(r.lo, r.hi, interval '1 day') g
    where r.lo <= r.hi
    order by 1
  ) x;
  if exists (select 1 from jsonb_array_elements(endringer) e
             where jsonb_array_length(coalesce(e -> 'kladd', '[]')) + jsonb_array_length(coalesce(e -> 'kladd_ut', '[]'))
                   + jsonb_array_length(coalesce(e -> 'kladd_inn', '[]')) > 0) then
    perform personal.las_kladd(f);
  end if;
end;
$function$;

CREATE OR REPLACE FUNCTION personal.las_rot(rot uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform 1 from personal.aktivitetsrotter x where x.rot = las_rot.rot for update;
  perform 1 from personal.aktivitetsserier x where x.rot = las_rot.rot order by x.id for update;
end;
$function$;

CREATE OR REPLACE FUNCTION personal.las_seriedager(s personal.statusserier, fra date, til date)
 RETURNS void
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select personal.las_dag(s.fagmiljo_id, x.dato)
  from (select d.dato from personal.las_seriedager_datoer(s, las_seriedager.fra, las_seriedager.til) d order by 1) x
$function$;

CREATE OR REPLACE FUNCTION personal.las_seriedager_datoer(s personal.statusserier, fra date, til date)
 RETURNS TABLE(dato date)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select t.dato from personal.seriedatoer(s.id, las_seriedager_datoer.fra, las_seriedager_datoer.til) t
  union
  select o.dato from personal.oppforinger o where o.serie = s.id and o.dato between las_seriedager_datoer.fra and las_seriedager_datoer.til
  union
  select u.dato from personal.statusserieunntak u where u.serie_id = s.id and u.dato between las_seriedager_datoer.fra and las_seriedager_datoer.til
$function$;

CREATE OR REPLACE FUNCTION personal.les_kilde(kilde jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 IMMUTABLE
 SET search_path TO ''
AS $function$
begin
  if kilde is null or jsonb_typeof(kilde) = 'null' then
    return null;
  end if;
  if jsonb_typeof(kilde) <> 'object'
     or exists (select 1 from jsonb_object_keys(kilde) k where k not in ('dato', 'revisjon', 'frigi'))
     or personal.som_dato(kilde ->> 'dato') is null
     or (kilde ? 'revisjon' and not personal.er_heltall(kilde -> 'revisjon'))
     or (kilde ? 'frigi' and kilde -> 'frigi' <> 'true'::jsonb) then
    raise exception 'Gjentakelsen har feil form.' using errcode = '22023';
  end if;
  return kilde;
end;
$function$;

CREATE OR REPLACE FUNCTION personal.les_seriedeler(fagmiljo uuid, deler jsonb, gamle personal.statusseriedeler[])
 RETURNS personal.statusseriedeler[]
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
$function$;

CREATE OR REPLACE FUNCTION personal.les_serieunntak(unntak jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 IMMUTABLE
 SET search_path TO ''
AS $function$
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
$function$;

CREATE OR REPLACE FUNCTION personal.les_utelat(utelat jsonb)
 RETURNS date[]
 LANGUAGE plpgsql
 IMMUTABLE
 SET search_path TO ''
AS $function$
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
$function$;

CREATE OR REPLACE FUNCTION personal.leser_aktivitetshistorikk(fagmiljo uuid, rot uuid, ident uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select exists (
    select 1 from personal.aktivitetsserier s
    where s.rot = leser_aktivitetshistorikk.rot and s.fagmiljo_id = leser_aktivitetshistorikk.fagmiljo
      and personal.eierident(s.eier, s.eier_som) = leser_aktivitetshistorikk.ident
  ) or jsonb_array_length(personal.egne_deler(
    (personal.aktivitetens_sletting(leser_aktivitetshistorikk.fagmiljo, leser_aktivitetshistorikk.rot)).foer,
    leser_aktivitetshistorikk.ident
  )) > 0
$function$;

CREATE OR REPLACE FUNCTION personal.ligner_fodselsnummer(tekst text)
 RETURNS boolean
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$
  select intern.ligner_personnummer(tekst) or tekst ~ '(?<![0-9])[0-9]{6}[\s.-]?[0-9]{5}(?![0-9])'
$function$;

CREATE OR REPLACE FUNCTION personal.logg_aktivitet(fagmiljo uuid, rot uuid, handling text, omfang text, dato date, foer jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  id bigint;
begin
  perform personal.krev_rotinvariant(logg_aktivitet.rot);
  perform personal.ny_rotrevisjon(logg_aktivitet.rot);
  insert into personal.aktivitetslogg as l (fagmiljo_id, rot, aktor, handling, omfang, dato, foer, etter)
  values (logg_aktivitet.fagmiljo, logg_aktivitet.rot, (select auth.uid()), logg_aktivitet.handling, logg_aktivitet.omfang,
    logg_aktivitet.dato, logg_aktivitet.foer, personal.rot_json(logg_aktivitet.rot, false))
  returning l.id into id;
  return jsonb_build_object('serier', personal.rot_json_for(logg_aktivitet.rot), 'logg', id);
end;
$function$;

CREATE OR REPLACE FUNCTION personal.logg_innstilling(m personal.medarbeidere, hva text, foer jsonb, etter jsonb)
 RETURNS void
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
  insert into personal.innstillingslogg (fagmiljo_id, medarbeider_id, aktor, hva, foer, etter)
  select m.fagmiljo_id, m.id, auth.uid(), logg_innstilling.hva, logg_innstilling.foer, logg_innstilling.etter
  where logg_innstilling.foer is distinct from logg_innstilling.etter
$function$;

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
      -- En overtakelse eller et bytte som en medarbeider har godtatt (`personal_godta_vaktforesporsel`, #1242).
      when current_setting('personal.opphav', true) = 'vaktforesporsel' then 'vaktforesporsel'
      -- En registrering som fjernes fordi medlemskapet avsluttes (`personal.avslutt_medarbeider`, #1114).
      when tg_op = 'DELETE' and current_setting('personal.opphav', true) = 'medlemskap' then 'medlemskap'
      -- Et ferieønske (eller egenregistrert ferie eller avspasering, #1236) som fjernes fordi det er avvist (`personal_bekreft_ferie`).
      when tg_op = 'DELETE' and current_setting('personal.opphav', true) = 'ferieavslag'
        and old.status_id = any (personal.ferie_statuser(personal.ferieoppsett(old.fagmiljo_id))) then 'ferieavslag'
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

CREATE OR REPLACE FUNCTION personal.loggrad(o personal.oppforinger)
 RETURNS jsonb
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$
  select case when o.id is not null then jsonb_strip_nulls(jsonb_build_object(
    'status', o.status_id,
    'tid', case when o.fra_min is not null then jsonb_build_object('start', o.fra_min, 'end', o.til_min) end,
    'merknad', o.merknad,
    'laast', nullif(o.laast, false),
    'fritak', nullif(o.fritak, false)
  )) end
$function$;

CREATE OR REPLACE FUNCTION personal.los_forekomst(s personal.aktivitetsserier, dato date, eier uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  u personal.aktivitetsunntak;
begin
  select * into u from personal.aktivitetsunntak x where x.serie_id = s.id and x.dato = los_forekomst.dato and x.art = 'endret';
  if u.serie_id is null then
    return;
  end if;
  insert into personal.aktivitetsserier (rot, omfang_type, fagmiljo_id, gruppe_id, kategori_id, tittel, beskrivelse, start,
    dager, fra_min, til_min, regel, malgruppe, eier, eier_som, opprettet_av, opprettet_kl, endret_av, endret_kl, opprinnelig)
  values (s.rot, s.omfang_type, s.fagmiljo_id, s.gruppe_id, u.kategori_id, u.tittel, u.beskrivelse, u.ny_dato,
    u.dager, u.fra_min, u.til_min, null, u.malgruppe, los_forekomst.eier,
    -- Den samme kontoen: den samme eieren, også «som» en medarbeider. En ny konto (overføring): bare kontoen.
    case when los_forekomst.eier is not distinct from s.eier then s.eier_som end,
    s.opprettet_av, s.opprettet_kl, (select auth.uid()), now(), u.dato);
  update personal.aktivitetsunntak x
  set art = 'utlost', ny_dato = null, dager = null, fra_min = null, til_min = null, kategori_id = null, tittel = null, beskrivelse = null, malgruppe = null
  where x.serie_id = s.id and x.dato = los_forekomst.dato;
end;
$function$;

CREATE OR REPLACE FUNCTION personal.malgruppefeil(fagmiljo uuid, m jsonb)
 RETURNS text
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  t constant text := m ->> 'type';
  liste jsonb;
begin
  if jsonb_typeof(m) is distinct from 'object' or t is null or t not in ('alle', 'stillinger', 'personer') then
    return 'Velg hvem aktiviteten gjelder.';
  end if;
  if exists (select 1 from jsonb_object_keys(m) k where k not in ('type', t, 'synlig', 'status'))
     or (m ? 'synlig' and (t = 'alle' or m -> 'synlig' <> 'true'::jsonb))
     or (m ? 'status' and (jsonb_typeof(m -> 'status') <> 'string'
       or (m ->> 'status') !~ '^[a-z0-9]+(-[a-z0-9]+)*$' or char_length(m ->> 'status') > 40)) then
    return 'Målgruppen har feil form.';
  end if;
  if m ? 'status' and not personal.kan_gjentas(personal.regler_for(malgruppefeil.fagmiljo, personal.i_dag(malgruppefeil.fagmiljo)), m ->> 'status') then
    return 'Aktiviteten kan bare gi en status uten bemanning. Velg en annen status.';
  end if;
  if t = 'alle' then
    return null;
  end if;
  if jsonb_typeof(m -> t) is distinct from 'array' then
    return 'Målgruppen har feil form.';
  end if;
  liste := m -> t;
  if jsonb_array_length(liste) = 0 then
    return case t when 'stillinger' then 'Velg minst én stilling.' else 'Velg minst én medarbeider.' end;
  end if;
  if jsonb_array_length(liste) > 500
     or exists (
       select 1 from jsonb_array_elements(liste) e
       where jsonb_typeof(e) <> 'string' or (e #>> '{}') !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
     )
     or (select count(distinct e #>> '{}') from jsonb_array_elements(liste) e) <> jsonb_array_length(liste) then
    return 'Målgruppen har feil form.';
  end if;
  if t = 'stillinger' then
    if exists (
      select 1 from jsonb_array_elements_text(liste) e
      where not exists (select 1 from public.stillinger s where s.id = e::uuid)
    ) then
      return 'En valgt stilling finnes ikke.';
    end if;
  elsif exists (
    select 1 from jsonb_array_elements_text(liste) e
    where not exists (
      select 1 from personal.medarbeidere x where x.id = e::uuid and x.fagmiljo_id = malgruppefeil.fagmiljo
    )
  ) then
    return 'Bare medarbeidere i fagmiljøet kan velges.';
  end if;
  return null;
end;
$function$;

CREATE OR REPLACE FUNCTION personal.med_aktivitet(s personal.aktivitetsserier, fagmiljo uuid, a jsonb)
 RETURNS personal.aktivitetsserier
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  s.kategori_id := personal.kategori_id(med_aktivitet.fagmiljo, a ->> 'kategori');
  s.tittel := btrim(a ->> 'tittel');
  s.beskrivelse := nullif(btrim(coalesce(a ->> 'beskrivelse', '')), '');
  s.start := (a ->> 'start')::date;
  s.dager := (a ->> 'dager')::smallint;
  s.fra_min := (a ->> 'fra')::smallint;
  s.til_min := (a ->> 'til')::smallint;
  s.regel := case when jsonb_typeof(a -> 'regel') = 'object' then a -> 'regel' end;
  s.malgruppe := a -> 'malgruppe';
  s.endret_av := (select auth.uid());
  s.endret_kl := now();
  return s;
end;
$function$;

CREATE OR REPLACE FUNCTION personal.med_felt(x personal.aktivitetsserier, ny personal.aktivitetsserier, felt text[])
 RETURNS personal.aktivitetsserier
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if 'kategori' = any (felt) then x.kategori_id := ny.kategori_id; end if;
  if 'tittel' = any (felt) then x.tittel := ny.tittel; end if;
  if 'beskrivelse' = any (felt) then x.beskrivelse := ny.beskrivelse; end if;
  if 'tidsrom' = any (felt) then
    x.dager := ny.dager;
    x.fra_min := ny.fra_min;
    x.til_min := ny.til_min;
  end if;
  if 'malgruppe' = any (felt) then x.malgruppe := ny.malgruppe; end if;
  x.endret_av := (select auth.uid());
  x.endret_kl := now();
  return x;
end;
$function$;

CREATE OR REPLACE FUNCTION personal.medarbeider_frakoblet()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
$function$;

CREATE OR REPLACE FUNCTION personal.medarbeiderbilde(medarbeider uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  return (select jsonb_build_object('sti', p.avatar_path, 'endret', p.updated_at)
  from personal.medarbeidere m
  join public.profiles p on p.id = m.bruker_id
  where m.id = medarbeiderbilde.medarbeider and p.avatar_path is not null
    and exists (
      select 1 from public.medlemskap ms
      where ms.bruker_id = m.bruker_id and ms.fagmiljo_id = m.fagmiljo_id and ms.status = 'aktiv'
    ));
end
$function$;

CREATE OR REPLACE FUNCTION personal.medarbeidernavn(m personal.medarbeidere)
 RETURNS text
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select coalesce(m.syntetisk_navn, (
    select coalesce(nullif(btrim(concat_ws(' ', p.first_name, p.last_name)), ''), p.username) from public.profiles p where p.id = m.bruker_id
  ), 'Tidligere medarbeider')
$function$;

CREATE OR REPLACE FUNCTION personal.medlemskap_avslutter_kalenderabonnement()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  delete from personal.kalenderabonnementer a where a.medlemskap_id = new.id;
  return null;
end;
$function$;

CREATE OR REPLACE FUNCTION personal.medlemskap_endret()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform personal.synk_medarbeider(coalesce(new.fagmiljo_id, old.fagmiljo_id), coalesce(new.bruker_id, old.bruker_id));
  return null;
end;
$function$;

CREATE OR REPLACE FUNCTION personal.meg(fagmiljo uuid, bruker uuid)
 RETURNS uuid
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select case
    when (select f.testmiljo from public.fagmiljoer f where f.id = meg.fagmiljo) then (
      select v.medarbeider_id from personal.vis_som v where v.bruker_id = meg.bruker and v.fagmiljo_id = meg.fagmiljo
    )
    else (select m.id from personal.medarbeidere m where m.fagmiljo_id = meg.fagmiljo and m.bruker_id = meg.bruker)
  end
$function$;

CREATE OR REPLACE FUNCTION personal.merknad(tekst text)
 RETURNS text
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$
  select nullif(btrim(regexp_replace(coalesce(tekst, ''), '[\s   -     　﻿]+', ' ', 'g')), '')
$function$;

CREATE OR REPLACE FUNCTION personal.merknadsfeil(tekst text)
 RETURNS text
 LANGUAGE plpgsql
 IMMUTABLE
 SET search_path TO ''
AS $function$
declare
  v constant text := personal.merknad(tekst);
  bokstav constant text := '[[:alpha:]]';
begin
  if v is null then
    return null;
  end if;
  if char_length(v) + (select count(*) from regexp_matches(v, '[\U00010000-\U0010ffff]', 'g')) > 120 then
    return 'Merknaden kan være høyst 120 tegn.';
  end if;
  if personal.ligner_fodselsnummer(v) then
    return 'Merknaden ligner et fødselsnummer og kan ikke lagres.';
  end if;
  if v ~* replace(
    '(?<!B)(sykB*|B+syk(?:e|dom)B*|influensa|forkjølB*|feber|korona|covidB*|diagnosB*|lege(time|besøk)?|operasjonB*|gravidB*|svangerskapB*|begravelseB*|psykB*|innlagt|kreftB*|depresjB*|behandlingB*|terapiB*)(?!B)',
    'B', bokstav
  ) then
    return 'Merknaden ser ut til å beskrive fraværsgrunn eller helse. Skriv bare praktisk planleggingsinformasjon.';
  end if;
  return null;
end;
$function$;

CREATE OR REPLACE FUNCTION personal.mine_vakter_sti(fagmiljo uuid)
 RETURNS text
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$ select '#/kalender/mine/' || fagmiljo $function$;

CREATE OR REPLACE FUNCTION personal.mitt_kalenderabonnement(fagmiljo uuid, bruker uuid)
 RETURNS personal.kalenderabonnementer
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select a.* from personal.kalenderabonnementer a
  join public.medlemskap m on m.id = a.medlemskap_id and m.status = 'aktiv'
  where a.fagmiljo_id = mitt_kalenderabonnement.fagmiljo and a.bruker_id = mitt_kalenderabonnement.bruker
$function$;

CREATE OR REPLACE FUNCTION personal.myndighetsgrense(s personal.aktivitetsserier)
 RETURNS date
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select min(coalesce(y.gyldig_fra, y.start)) from personal.aktivitetsserier y
  where y.rot = s.rot and y.opprinnelig is null and coalesce(y.gyldig_fra, y.start) > coalesce(s.gyldig_fra, s.start)
    and (personal.aktivitetsmyndighet(y.omfang_type, y.fagmiljo_id, y.gruppe_id, personal.eierident(y.eier, y.eier_som), (select auth.uid()))).administrere is not true
$function$;

CREATE OR REPLACE FUNCTION personal.normaliser_perioder(fagmiljo uuid, medarbeider uuid, fra date, til date)
 RETURNS integer
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select coalesce(sum((personal.normaliser_perioder_kjerne(m.fagmiljo_id, m.id, normaliser_perioder.fra, normaliser_perioder.til) ->> 'antall')::integer), 0)::integer
  from (
    select y.fagmiljo_id, y.id from personal.medarbeidere y
    where y.fagmiljo_id = normaliser_perioder.fagmiljo
      and (normaliser_perioder.medarbeider is null or y.id = normaliser_perioder.medarbeider)
    order by y.id
  ) m
$function$;

CREATE OR REPLACE FUNCTION personal.normaliser_perioder_kjerne(fagmiljo uuid, medarbeider uuid, fra date, til date, statuser text[] DEFAULT NULL::text[])
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  daglig constant jsonb := '{"frekvens": "dag", "intervall": 1, "slutt": {"type": "aldri"}}';
  vindu_fra constant date := coalesce(normaliser_perioder_kjerne.fra, '-infinity'::date) - 1;
  vindu_til constant date := coalesce(normaliser_perioder_kjerne.til, 'infinity'::date) + 1;
  forrige_operasjon constant text := coalesce(current_setting('personal.serieoperasjon', true), '');
  ingenting constant jsonb := '{"antall": 0, "datoer": []}';
  regler jsonb;
  bro boolean;
  m personal.medarbeidere;
  horisont date;
  st text;
  k record;
  s personal.statusserier;
  z personal.statusserier;
  z_slutt date;
  hale boolean;
  apen boolean;
  zf date;
  periodestart date;
  slutt date;
  beholdt uuid;
  inn uuid[];
  skrevet_til date;
  deler personal.statusseriedeler[];
  hode personal.statusseriedeler;
  sist personal.statusseriedeler;
  bruer date[];
  knyttes date[];
  x date;
  sid uuid;
  antall integer := 0;
  datoer date[] := '{}';
  -- Fridagene som har mistet arbeidsdagen de var bundet til (#1109).
  losrevne date[];
begin
  if vindu_fra > vindu_til
     or coalesce(intern.funksjonstilstand('personal-gjentakelser', normaliser_perioder_kjerne.fagmiljo), 'av') not in ('på', 'utprøving') then
    return ingenting;
  end if;
  select * into m from personal.medarbeidere y
  where y.id = normaliser_perioder_kjerne.medarbeider and y.fagmiljo_id = normaliser_perioder_kjerne.fagmiljo;
  regler := (personal.gjeldende_oppsett(normaliser_perioder_kjerne.fagmiljo)).regler;
  if m.id is null or regler is null then
    return ingenting;
  end if;
  bro := coalesce((regler -> 'periodsBridgeDaysOff') = 'true'::jsonb, false);
  horisont := personal.seriehorisont(m.fagmiljo_id);
  perform set_config('personal.serieoperasjon', 'ja', true);

  -- Statusene som berører tidsrommet: registreringene, seriedelene og unntakene der.
  for st in
    select distinct y.status_id from (
      select o.status_id from personal.oppforinger o
      where o.medarbeider_id = m.id and o.dato between vindu_fra and vindu_til
      union all
      select d.status_id from personal.statusserier y2 join personal.statusseriedeler d on d.serie_id = y2.id
      where y2.medarbeider_id = m.id and d.fra <= vindu_til and coalesce(personal.delens_slutt(d.til, d.regel), 'infinity') >= vindu_fra
      union all
      select d.status_id from personal.statusserieunntak u
      join personal.statusserier y2 on y2.id = u.serie_id
      join personal.statusseriedeler d on d.serie_id = u.serie_id
      where y2.medarbeider_id = m.id and u.dato between vindu_fra and vindu_til
    ) y
    where (normaliser_perioder_kjerne.statuser is null or y.status_id = any (normaliser_perioder_kjerne.statuser))
      and personal.kan_gjentas(regler, y.status_id)
      -- En status som kan stå flere ganger samme dag (Møte), er aldri en periode: hver registrering står for seg (#1028).
      and not personal.kan_kombineres(regler, y.status_id, y.status_id)
    order by 1
  loop
    -- #1109: en fridag i en serieperiode som bare bandt arbeidsdagene sammen, går ut når den nærmeste arbeidsdagen
    -- er tatt ut av perioden (`personal.fridag_uten_feste`). Uten unntak i serien, så den kommer tilbake med
    -- arbeidsdagen (`bruer` under).
    if bro then
      losrevne := array(
        select o.dato from personal.oppforinger o
        where o.medarbeider_id = m.id and o.status_id = st and not o.laast and o.aktivitet_rot is null
          and o.serie is not null and o.dato between vindu_fra - 14 and vindu_til + 14
          and exists (select 1 from personal.statusserieunntak u
                      where u.serie_id = o.serie and u.dato between o.dato - 31 and o.dato + 31)
          and personal.periodeform(o.serie, regler) = st
          and personal.fridag_uten_feste(m.fagmiljo_id, m.id, st, bro, array[o.serie], o.dato)
        order by o.dato);
      if cardinality(losrevne) > 0 then
        perform personal.las_dag(m.fagmiljo_id, y.d) from (select distinct d from unnest(losrevne) d order by 1) y;
        delete from personal.oppforinger o
        where o.medarbeider_id = m.id and o.status_id = st and o.dato = any (losrevne)
          and not o.laast and o.aktivitet_rot is null and o.serie is not null;
        antall := antall + cardinality(losrevne);
        datoer := datoer || losrevne;
      end if;
    end if;

    for k in
      with ps as (
        select y.id from personal.statusserier y where y.medarbeider_id = m.id and personal.periodeform(y.id, regler) = st
      ),
      mem as (
        select o.id, o.dato, o.serie from personal.oppforinger o
        where o.medarbeider_id = m.id and o.status_id = st and not o.laast and o.aktivitet_rot is null
          and (o.serie is null or o.serie in (select ps.id from ps))
      ),
      n as (
        select mem.*, lag(mem.dato) over w as fd, lag(mem.serie) over w as fs
        from mem window w as (order by mem.dato)
      ),
      g as (
        select n.*, sum(case when n.fd is not null
            and personal.kjeden_bindes(m.fagmiljo_id, m.id, st, bro, n.fd, n.fs, n.dato, n.serie) then 0 else 1 end)
          over (order by n.dato) as kjede
        from n
      ),
      ks as (
        select g.kjede, g.serie, min(g.dato) as forst from g where g.serie is not null group by g.kjede, g.serie
      ),
      urort as (
        select ks.serie from ks group by ks.serie having count(*) > 1
        union
        select o.serie from personal.oppforinger o join ps on ps.id = o.serie
        where not exists (select 1 from mem where mem.id = o.id)
      )
      select g.kjede,
        array_agg(g.id order by g.dato) as ider,
        array_agg(g.dato order by g.dato) as datoer,
        coalesce((select array_agg(ks.serie order by ks.forst) from ks where ks.kjede = g.kjede), '{}') as serier,
        coalesce(bool_or(g.serie in (select urort.serie from urort)), false) as urort
      from g
      group by g.kjede
      order by g.kjede
    loop
      continue when k.urort;
      -- Halen: serien i kjeden som fortsetter lengst forbi den siste registreringen og det som er skrevet (eller på
      -- ubestemt tid), også når den siste registreringen er en enkeltdag uten serie. Som `halen` i perioder.ts.
      select y.id, h.slutt into sid, z_slutt
      from personal.statusserier y
      cross join lateral (
        select personal.delens_slutt(d.til, d.regel) as slutt from personal.statusseriedeler d
        where d.serie_id = y.id order by d.fra desc limit 1) h
      where y.id = any (k.serier)
        and (h.slutt is null or (h.slutt > y.materialisert_til and h.slutt > k.datoer[cardinality(k.datoer)]))
      order by coalesce(h.slutt, 'infinity') desc, y.id
      limit 1;
      z := null;
      select * into z from personal.statusserier y where y.id = sid;
      hale := z.id is not null;
      slutt := case when hale then z_slutt else k.datoer[cardinality(k.datoer)] end;
      -- En serie på ubestemt tid står som den er og kan bare forlenges bakover (kontrakten §1.5): den beholdes,
      -- med delene og unntakene fra sin første del.
      apen := hale and z_slutt is null;
      zf := case when apen then (select min(d.fra) from personal.statusseriedeler d where d.serie_id = z.id) end;
      periodestart := least(k.datoer[1], zf);
      continue when not (
        (k.datoer[1] <= vindu_til and coalesce(slutt, 'infinity') >= vindu_fra)
        or exists (select 1 from personal.statusseriedeler d where d.serie_id = any (k.serier)
                   and d.fra <= vindu_til and coalesce(personal.delens_slutt(d.til, d.regel), 'infinity') >= vindu_fra)
        or exists (select 1 from personal.statusserieunntak u where u.serie_id = any (k.serier) and u.dato between vindu_fra and vindu_til));
      -- Seriene og datoene, uten å vente på en annen transaksjon.
      continue when (select count(*) from (
          select 1 from personal.statusserier y where y.id = any (k.serier) for no key update skip locked) l) < cardinality(k.serier);
      continue when (select count(*) from personal.dager d
                     where d.fagmiljo_id = m.fagmiljo_id and d.dato between k.datoer[1] and k.datoer[cardinality(k.datoer)])
        > (select count(*) from (
             select 1 from personal.dager d
             where d.fagmiljo_id = m.fagmiljo_id and d.dato between k.datoer[1] and k.datoer[cardinality(k.datoer)]
             for update skip locked) l);

      -- Én dag er en vanlig registrering: serieperioden den var igjen av, tømmes.
      if not hale and cardinality(k.datoer) = 1 then
        if cardinality(k.serier) > 0 then
          perform personal.las_dag(m.fagmiljo_id, k.datoer[1]);
          foreach sid in array k.serier loop
            perform personal.tom_serie(sid);
          end loop;
          update personal.oppforinger o set serie = null where o.id = k.ider[1];
          antall := antall + cardinality(k.serier) + 1;
          datoer := datoer || k.datoer[1];
        end if;
        continue;
      end if;

      if apen then
        beholdt := z.id;
      else
        select y.id into beholdt from personal.statusserier y
        where y.id = any (k.serier)
        order by (select min(d.fra) from personal.statusseriedeler d where d.serie_id = y.id), y.id
        limit 1;
      end if;
      inn := array(
        select y.id from personal.statusserier y
        where y.id = any (k.serier) and y.id <> beholdt
        order by (select min(d.fra) from personal.statusseriedeler d where d.serie_id = y.id), y.id);

      -- Delene: innholdet hver dag, sammenhengende likt innhold som én del.
      deler := array(
        with dager as (
          select g.x::date as dato from generate_series(k.datoer[1], least(k.datoer[cardinality(k.datoer)], zf - 1), interval '1 day') g (x)
        ),
        innhold as (
          select dg.dato, c.fra_min, c.til_min, c.merknad
          from dager dg
          cross join lateral (
            select y.fra_min, y.til_min, y.merknad from (
              select 1 as p, o.fra_min, o.til_min, o.merknad
              from personal.oppforinger o where o.id = any (k.ider) and o.dato = dg.dato
              union all
              (select 2, d.fra_min, d.til_min, d.merknad
               from unnest(k.serier) with ordinality u (id, nr)
               join personal.statusseriedeler d on d.serie_id = u.id
               where d.fra <= dg.dato and coalesce(personal.delens_slutt(d.til, d.regel), 'infinity') >= dg.dato
               order by u.nr, d.fra
               limit 1)
              union all
              select 3, a.fra_min, a.til_min, a.merknad
              from (select o.fra_min, o.til_min, o.merknad from personal.oppforinger o
                    where o.id = any (k.ider) and o.dato < dg.dato order by o.dato desc limit 1) a,
                   (select o.fra_min, o.til_min, o.merknad from personal.oppforinger o
                    where o.id = any (k.ider) and o.dato > dg.dato order by o.dato limit 1) b
              where (a.fra_min, a.til_min, a.merknad) is not distinct from (b.fra_min, b.til_min, b.merknad)
              union all
              select 4, null, null, null
            ) y
            order by y.p
            limit 1
          ) c
        ),
        lop as (
          select i.*, i.dato - (row_number() over (partition by i.fra_min, i.til_min, i.merknad order by i.dato))::integer as nr
          from innhold i
        )
        select row(null, min(l.dato), max(l.dato), min(l.dato), st, l.fra_min, l.til_min, l.merknad, daglig)::personal.statusseriedeler
        from lop l
        group by l.nr, l.fra_min, l.til_min, l.merknad
        order by min(l.dato));

      -- Serien på ubestemt tid: delene står, den første forlenget bakover der innholdet er det samme.
      if apen then
        for hode in select d.* from personal.statusseriedeler d where d.serie_id = z.id order by d.fra loop
          sist := deler[cardinality(deler)];
          if hode.fra = zf and hode.regel ->> 'frekvens' = 'dag' and sist.til = hode.fra - 1
             and (sist.fra_min, sist.til_min, sist.merknad) is not distinct from (hode.fra_min, hode.til_min, hode.merknad) then
            sist.til := personal.delens_slutt(hode.til, hode.regel);
            deler[cardinality(deler)] := sist;
          else
            deler := deler || hode;
          end if;
        end loop;
      end if;

      -- Halen: delene etter den siste registreringen står (en ukentlig del beholder takten).
      if hale and not apen then
        for hode in
          select d.serie_id, greatest(d.fra, k.datoer[cardinality(k.datoer)] + 1),
            personal.delens_slutt(d.til, d.regel),
            case when d.regel ->> 'frekvens' = 'dag' then greatest(d.fra, k.datoer[cardinality(k.datoer)] + 1) else d.anker end,
            d.status_id, d.fra_min, d.til_min, d.merknad,
            case when d.regel ->> 'frekvens' = 'dag' then daglig else d.regel end
          from personal.statusseriedeler d
          where d.serie_id = z.id and coalesce(personal.delens_slutt(d.til, d.regel), 'infinity') > k.datoer[cardinality(k.datoer)]
          order by d.fra
        loop
          sist := deler[cardinality(deler)];
          if hode.regel = daglig and sist.regel = daglig and sist.til = hode.fra - 1
             and (sist.fra_min, sist.til_min, sist.merknad) is not distinct from (hode.fra_min, hode.til_min, hode.merknad) then
            sist.til := hode.til;
            deler[cardinality(deler)] := sist;
          else
            deler := deler || hode;
          end if;
        end loop;
      end if;

      -- Tomme dager i perioden uten unntak (brodagene, og en dag en serie mangler), til dit seriene er skrevet,
      -- der medarbeideren er med.
      skrevet_til := case when cardinality(k.serier) > 0
        then (select min(y.materialisert_til) from personal.statusserier y where y.id = any (k.serier))
        else k.datoer[cardinality(k.datoer)] end;
      bruer := array(
        select g.x::date from generate_series(k.datoer[1], k.datoer[cardinality(k.datoer)], interval '1 day') g (x)
        where not g.x::date = any (k.datoer) and g.x::date <= skrevet_til and g.x::date < coalesce(zf, 'infinity')
          and not exists (select 1 from personal.oppforinger o where o.medarbeider_id = m.id and o.dato = g.x::date)
          and not exists (select 1 from personal.statusserieunntak u where u.serie_id = any (k.serier) and u.dato = g.x::date)
          and personal.aktiv_paa(m, g.x::date)
          -- #1109: ikke en fridag uten arbeidsdagen den var bundet til.
          and not personal.fridag_uten_feste(m.fagmiljo_id, m.id, st, bro, k.serier, g.x::date)
        order by 1);
      knyttes := array(
        select o.dato from personal.oppforinger o where o.id = any (k.ider) and o.serie is distinct from beholdt order by o.dato);

      -- Står normalformen alt, endres ingenting (heller ingen ny revisjon).
      continue when beholdt is not null and cardinality(inn) = 0 and cardinality(bruer) = 0 and cardinality(knyttes) = 0
        and array(select personal.periodedelnokkel(d) from personal.statusseriedeler d where d.serie_id = beholdt order by d.fra)
          = array(select personal.periodedelnokkel(d) from unnest(deler) d order by d.fra)
        and not exists (select 1 from personal.statusserieunntak u where u.serie_id = beholdt
                        and (u.dato < periodestart or u.dato > coalesce(slutt, 'infinity') or u.dato = any (k.datoer)));

      if beholdt is null then
        insert into personal.statusserier (fagmiljo_id, medarbeider_id, materialisert_til)
        values (m.fagmiljo_id, m.id, horisont)
        returning statusserier.id into beholdt;
        knyttes := k.datoer;
      end if;
      perform personal.las_dag(m.fagmiljo_id, y.d) from (select distinct d from unnest(knyttes || bruer) d order by 1) y;
      delete from personal.statusseriedeler d where d.serie_id = beholdt;
      insert into personal.statusseriedeler (serie_id, fra, til, anker, status_id, fra_min, til_min, merknad, regel)
      select beholdt, d.fra, d.til, d.anker, d.status_id, d.fra_min, d.til_min, d.merknad, d.regel from unnest(deler) d;
      delete from personal.statusserieunntak u
      where u.serie_id = beholdt and (u.dato < periodestart or u.dato > coalesce(slutt, 'infinity') or u.dato = any (k.datoer));
      insert into personal.statusserieunntak (serie_id, dato, art, grunn, oppforing, kl)
      select distinct on (u.dato) beholdt, u.dato, u.art, u.grunn, u.oppforing, u.kl
      from unnest(inn) with ordinality i (id, nr)
      join personal.statusserieunntak u on u.serie_id = i.id
      where u.dato >= periodestart and u.dato <= coalesce(slutt, 'infinity') and not u.dato = any (k.datoer)
      order by u.dato, i.nr
      on conflict (serie_id, dato) do nothing;
      foreach sid in array inn loop
        perform personal.tom_serie(sid);
      end loop;
      update personal.oppforinger o set serie = beholdt where o.id = any (k.ider) and o.serie is distinct from beholdt;
      update personal.statusserier y
      set siste = personal.seriens_siste(y.id),
        materialisert_til = case when cardinality(k.serier) > 0 then skrevet_til else y.materialisert_til end,
        endret_kl = now()
      where y.id = beholdt
      returning * into s;
      foreach x in array bruer loop
        perform personal.skriv_statusserie(s, x, x, '{}', true, null, null, '{}');
        perform set_config('personal.serieoperasjon', 'ja', true);
      end loop;
      perform personal.ny_serierevisjon(beholdt, 'endring');
      antall := antall + 1 + cardinality(inn) + cardinality(knyttes) + cardinality(bruer);
      datoer := datoer || knyttes || bruer;
    end loop;

    -- En serieperiode uten registreringer igjen, skrevet helt ut (alle dagene er unntak), tømmes.
    for sid in
      select y.id from personal.statusserier y
      where y.medarbeider_id = m.id and personal.periodeform(y.id, regler) = st
        and not exists (select 1 from personal.oppforinger o where o.serie = y.id)
        and exists (select 1 from personal.statusseriedeler d where d.serie_id = y.id
                    and d.fra <= vindu_til and coalesce(personal.delens_slutt(d.til, d.regel), 'infinity') >= vindu_fra)
        and (select personal.delens_slutt(d.til, d.regel) from personal.statusseriedeler d
             where d.serie_id = y.id order by d.fra desc limit 1) <= y.materialisert_til
      for no key update skip locked
    loop
      perform personal.tom_serie(sid);
      antall := antall + 1;
    end loop;
  end loop;

  perform set_config('personal.serieoperasjon', forrige_operasjon, true);
  return jsonb_build_object('antall', antall,
    'datoer', coalesce((select jsonb_agg(distinct d order by d) from unnest(datoer) d), '[]'::jsonb));
end;
$function$;

CREATE OR REPLACE FUNCTION personal.ny_kalendernokkel()
 RETURNS text
 LANGUAGE sql
 SET search_path TO ''
AS $function$
  select replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '')
$function$;

CREATE OR REPLACE FUNCTION personal.ny_rotrevisjon(rot uuid)
 RETURNS void
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
  insert into personal.aktivitetsrotter as r (rot, revisjon) values (ny_rotrevisjon.rot, 1)
  on conflict (rot) do update set revisjon = r.revisjon + 1
$function$;

CREATE OR REPLACE FUNCTION personal.ny_serierevisjon(serie uuid, hendelse text, dato date DEFAULT NULL::date)
 RETURNS bigint
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
$function$;

CREATE OR REPLACE FUNCTION personal.omfang_json(omfang_type text, fagmiljo uuid, gruppe uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select case omfang_json.omfang_type
    when 'fagmiljo' then jsonb_build_object('type', 'fagmiljo', 'id', omfang_json.fagmiljo, 'navn', (select f.navn from public.fagmiljoer f where f.id = omfang_json.fagmiljo))
    else jsonb_build_object('type', 'gruppe', 'id', omfang_json.gruppe, 'navn', (select g.navn from public.grupper g where g.id = omfang_json.gruppe))
  end
$function$;

CREATE OR REPLACE FUNCTION personal.oppforing_json(o personal.oppforinger, med_fritak boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  return personal.oppforing_json(o, med_fritak,
    o.serie is not null and intern.funksjon_tilgjengelig('personal-gjentakelser', o.fagmiljo_id, (select auth.uid())));
end;
$function$;

CREATE OR REPLACE FUNCTION personal.oppforing_json(o personal.oppforinger, med_fritak boolean, med_serie boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
begin
  return jsonb_strip_nulls(jsonb_build_object(
    'id', o.id,
    'medarbeider', o.medarbeider_id,
    'dato', o.dato,
    'status', o.status_id,
    'tid', case when o.fra_min is not null then jsonb_build_object('start', o.fra_min, 'end', o.til_min) end,
    'merknad', o.merknad,
    'laast', nullif(o.laast, false),
    'regelversjon', o.regelversjon,
    'revisjon', o.revisjon,
    'serie', case when med_serie then o.serie end,
    'aktivitet', case when o.aktivitet_rot is not null then o.aktivitet_rot || ':' || o.aktivitet_dato end,
    'overstyrer', case when o.overstyrer_rot is not null then o.overstyrer_rot || ':' || o.overstyrer_dato end
  )) || case when med_fritak then jsonb_build_object('fritak', o.fritak, 'fritak_revisjon', o.fritak_revisjon) else '{}'::jsonb end;
end;
$function$;

CREATE OR REPLACE FUNCTION personal.oppgaveendringer(fagmiljo uuid, medarbeider uuid, grunnlag jsonb, fra date)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  with dager as (
    select d.key::date as dato, d.value as foer, (personal.oppsett_for(oppgaveendringer.fagmiljo, d.key::date)).regler
    from jsonb_each(coalesce(oppgaveendringer.grunnlag, '{}'::jsonb)) d
    where d.key::date >= oppgaveendringer.fra
  ),
  rader as (
    select x.dato, e ->> 0 as status, (e ->> 1)::smallint as fra, (e ->> 2)::smallint as til, 1 as foer, 0 as naa
    from dager x cross join jsonb_array_elements(x.foer) e
    union all
    select x.dato, o.status_id, o.fra_min, o.til_min, 0, 1
    from dager x
    join personal.oppforinger o
      on o.medarbeider_id = oppgaveendringer.medarbeider and o.fagmiljo_id = oppgaveendringer.fagmiljo and o.dato = x.dato
    where personal.er_oppgave(x.regler, o.status_id)
  ),
  per_tid as (
    select r.dato, r.status, sum(r.foer) as f, sum(r.naa) as n
    from rader r group by r.dato, r.status, r.fra, r.til
  ),
  per_status as (
    select t.dato, t.status, sum(t.f) as f, sum(t.n) as n, sum(greatest(t.f - t.n, 0)) as ulike
    from per_tid t group by t.dato, t.status
  )
  select coalesce(jsonb_agg(jsonb_build_object(
    'dato', s.dato,
    'status', s.status,
    'endring', case when s.n > s.f then 'fatt' when s.f > s.n then 'tatt' else 'endret' end,
    'antall', case when s.n <> s.f then abs(s.n - s.f) else s.ulike end
  ) order by s.dato, personal.katalogplass(x.regler, s.status), s.status), '[]'::jsonb)
  from per_status s
  join dager x on x.dato = s.dato
  where s.n <> s.f or s.ulike > 0
$function$;

CREATE OR REPLACE FUNCTION personal.oppgavenavn(regler jsonb, status text)
 RETURNS text
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$
  select personal.statusdef(regler, oppgavenavn.status) ->> 'name'
  where exists (
    select 1 from jsonb_array_elements(regler -> 'staffing') r
    where r ->> 'statusId' = oppgavenavn.status and r ->> 'kind' = 'task'
  )
$function$;

CREATE OR REPLACE FUNCTION personal.oppgaver_foer(fagmiljo uuid, medarbeider uuid, dato date, endring jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  regler constant jsonb := (personal.oppsett_for(fagmiljo, dato)).regler;
  svar jsonb;
begin
  select coalesce(jsonb_agg(jsonb_build_array(s.status_id, s.fra_min, s.til_min) order by s.status_id, s.fra_min, s.til_min), '[]'::jsonb)
  into svar
  from (
    select x.status_id, x.fra_min, x.til_min, sum(x.fortegn) as antall
    from (
      select o.status_id, o.fra_min, o.til_min, 1 as fortegn
      from personal.oppforinger o
      where o.medarbeider_id = oppgaver_foer.medarbeider and o.dato = oppgaver_foer.dato and o.fagmiljo_id = oppgaver_foer.fagmiljo
        and personal.er_oppgave(regler, o.status_id)
      union all
      select e ->> 0, (e ->> 1)::smallint, (e ->> 2)::smallint, (e ->> 3)::integer
      from jsonb_array_elements(coalesce(endring, '[]'::jsonb)) e
    ) x
    group by x.status_id, x.fra_min, x.til_min
  ) s
  -- En status som står flere ganger samme dag, telles hver gang.
  cross join generate_series(1, greatest(s.antall, 0)::integer);
  return svar;
end;
$function$;

CREATE OR REPLACE FUNCTION personal.oppgaver_json(fagmiljo uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select coalesce(jsonb_agg(jsonb_build_object('status', s ->> 'id', 'navn', s ->> 'name', 'ikon', s ->> 'icon', 'tone', s ->> 'tone') order by n), '[]'::jsonb)
  from personal.gjeldende_oppsett(oppgaver_json.fagmiljo) o, jsonb_array_elements(o.regler -> 'statuses') with ordinality e (s, n)
  where personal.er_oppgave(o.regler, s ->> 'id')
$function$;

CREATE OR REPLACE FUNCTION personal.opphavsrad(e personal.endringer, serie uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  person personal.medarbeidere;
  konto uuid := e.aktor;
  slag text;
begin
  -- En forekomst føres som den som la inn den gjentakende statusen, også når en planleggers økt skrev den.
  if e.opphav = 'gjentakelse' then
    select s.laget_av into konto from personal.statusserier s where s.id = opphavsrad.serie;
  end if;
  select m.* into person from personal.medarbeidere m
  where m.fagmiljo_id = e.fagmiljo_id
    and m.id = coalesce(case when konto is not distinct from e.aktor then e.aktor_medarbeider end,
      (select x.id from personal.medarbeidere x where x.fagmiljo_id = e.fagmiljo_id and x.bruker_id = konto));
  slag := case
    when e.opphav is not null then e.opphav
    when person.id = e.medarbeider_id then 'egen'
    when person.id is not null or konto is not null then 'planlegger'
    else 'ukjent'
  end;
  return jsonb_strip_nulls(jsonb_build_object(
    'kl', e.kl,
    'slag', slag,
    'medarbeider', person.id,
    'navn', case
      when person.id is not null then personal.medarbeidernavn(person)
      when konto is not null then (
        select coalesce(nullif(btrim(concat_ws(' ', p.first_name, p.last_name)), ''), p.username) from public.profiles p where p.id = konto
      )
    end,
    'rolle', case
      when konto is null or slag = 'egen' then null
      when personal.reell_rolle(e.fagmiljo_id, konto) = 'localAdmin' then 'localAdmin'
      when exists (
        select 1 from personal.vaktplanansvarlige v
        where v.fagmiljo_id = e.fagmiljo_id and v.bruker_id = konto and v.fra <= e.kl and (v.til is null or v.til > e.kl)
      ) then 'planner'
    end
  ));
end;
$function$;

CREATE OR REPLACE FUNCTION personal.oppramsing(innhold jsonb)
 RETURNS text
 LANGUAGE plpgsql
 IMMUTABLE
 SET search_path TO ''
AS $function$
declare
  deler text[] := '{}';
  d record;
  n integer;
begin
  for d in
    select * from (values
      ('vakter', '1 publisert vakt', '%s publiserte vakter'),
      ('oppgaver', '1 publisert oppgave', '%s publiserte oppgaver'),
      ('feriedager', '1 godkjent feriedag', '%s godkjente feriedager'),
      ('kladdvakter', '1 vakt i kladden', '%s vakter i kladden')
    ) v (nokkel, en, flere)
  loop
    n := coalesce((innhold ->> d.nokkel)::integer, 0);
    if n > 0 then
      deler := array_append(deler, case when n = 1 then d.en else format(d.flere, n) end);
    end if;
  end loop;
  n := coalesce((innhold ->> 'andre')::integer, 0);
  if n > 0 then
    deler := array_append(deler, case
      when cardinality(deler) = 0 then case when n = 1 then '1 registrering' else format('%s registreringer', n) end
      when n = 1 then '1 annen registrering'
      else format('%s andre registreringer', n)
    end);
  end if;
  n := coalesce((innhold ->> 'gjentakelser')::integer, 0);
  if n > 0 then
    deler := array_append(deler, case when n = 1 then '1 gjentakelse som går videre' else format('%s gjentakelser som går videre', n) end);
  end if;
  return case cardinality(deler)
    when 0 then null
    when 1 then deler[1]
    else array_to_string(deler[1:cardinality(deler) - 1], ', ') || ' og ' || deler[cardinality(deler)]
  end;
end;
$function$;

CREATE OR REPLACE FUNCTION personal.oppsett_feriestatus()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  ny constant text := new.regler -> 'vacation' ->> 'vacationStatus';
  forrige text;
begin
  if ny is null then
    return new;
  end if;
  select o.regler -> 'vacation' ->> 'vacationStatus' into forrige
  from personal.oppsett o
  where o.fagmiljo_id = new.fagmiljo_id and o.versjon < new.versjon and o.regler ? 'vacation'
  order by o.versjon desc
  limit 1;
  if forrige is not null and forrige <> ny and exists (
    select 1 from personal.feriegodkjenninger g
    where g.fagmiljo_id = new.fagmiljo_id and g.dato >= personal.i_dag(new.fagmiljo_id)
  ) then
    raise exception 'Statusen et godkjent ønske blir, kan ikke byttes så lenge det finnes godkjent ferie fra i dag.'
      using errcode = '22023';
  end if;
  return new;
end;
$function$;

CREATE OR REPLACE FUNCTION personal.oppsett_for(fagmiljo uuid, dato date)
 RETURNS personal.oppsett
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  svar personal.oppsett;
begin
  select o.* into svar from personal.oppsett o
  where o.fagmiljo_id = oppsett_for.fagmiljo
  order by (o.gjelder_fra <= oppsett_for.dato) desc, case when o.gjelder_fra <= oppsett_for.dato then -o.versjon else o.versjon end
  limit 1;
  -- Uten oppsett svarte SQL-funksjonen null, ikke en rad med bare tomme felt.
  if not found then
    return null;
  end if;
  return svar;
end;
$function$;

CREATE OR REPLACE FUNCTION personal.oppsett_onskestatus()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  ny constant jsonb := new.regler -> 'vacation';
  forrige jsonb;
begin
  if ny is null then
    return null;
  end if;
  select o.regler -> 'vacation' into forrige
  from personal.oppsett o
  where o.fagmiljo_id = new.fagmiljo_id and o.versjon < new.versjon and o.regler ? 'vacation'
  order by o.versjon desc
  limit 1;
  if forrige is null then
    return null;
  end if;
  -- En vurdering gjelder ønsker av én status (arten): har statusen fått en annen art, eller
  -- behandles den ikke lenger (#1236), er det nye ønsker, og vurderingen nullstilles.
  -- Samme lås som vurderingen og bekreftelsen, medarbeiderne i fast rekkefølge.
  perform personal.las_ferieonsker(x.id)
  from (select distinct r.medarbeider_id as id from personal.ferievurderinger r
        where r.fagmiljo_id = new.fagmiljo_id
          and personal.ferie_art(ny, personal.ferie_artstatus(forrige, r.art)) is distinct from r.art
        order by 1) x;
  delete from personal.ferievurderinger r
  where r.fagmiljo_id = new.fagmiljo_id
    and personal.ferie_art(ny, personal.ferie_artstatus(forrige, r.art)) is distinct from r.art;
  return null;
end;
$function$;

CREATE OR REPLACE FUNCTION personal.oppsettfeil(regler jsonb)
 RETURNS text[]
 LANGUAGE plpgsql
 IMMUTABLE
 SET search_path TO ''
AS $function$
declare
  feil text[] := personal.oppsettfeil_1028(regler);
  v jsonb := regler -> 'vacation';
  l jsonb := regler -> 'staffingLevels';
  onske jsonb;
  ferie jsonb;
  g jsonb;
  ider text[] := '{}';
  stillinger text[] := '{}';
  c jsonb;
  terskel constant int := 50;
  ekstra text[];
  sett text[];
  alle text[];
  sx text;
  d jsonb;
  e jsonb;
begin
  -- Den semantiske kontrollen bare når formen er riktig.
  if cardinality(personal.oppsettformfeil(regler)) > 0 then
    return feil;
  end if;
  if v is not null then
    onske := personal.hovedstatusdef(regler, v ->> 'wishStatus');
    ferie := personal.hovedstatusdef(regler, v ->> 'vacationStatus');
    if onske is null or ferie is null then
      feil := feil || 'Ferieplanleggingen viser til en status som ikke finnes.'::text;
    end if;
    if onske is not null and (onske -> 'wish') is distinct from 'true'::jsonb then
      feil := feil || format('«%s» er ikke et ønske og kan ikke være ferieønsket.', onske ->> 'name');
    end if;
    if ferie is not null and ((ferie -> 'wish') = 'true'::jsonb or v ->> 'vacationStatus' = v ->> 'wishStatus') then
      feil := feil || format('«%s» er et ønske og kan ikke være ferien et ønske blir.', ferie ->> 'name');
    end if;
    if exists (
      select 1 from (values (onske), (ferie)) s (d)
      where s.d is not null and ((s.d -> 'uniquePerDay') = 'true'::jsonb
        or exists (select 1 from jsonb_array_elements(regler -> 'staffing') b where b ->> 'statusId' = s.d ->> 'id'))
    ) then
      feil := feil || 'Ferieplanleggingen kan ikke gjelde en status som bemannes.'::text;
    end if;
    -- De andre statusene leder godkjenner (#1236), som `approvalStatusErrors` i ferie.ts.
    ekstra := array(select jsonb_array_elements_text(coalesce(v -> 'approvalStatuses', '[]'::jsonb)));
    sett := array[v ->> 'wishStatus', v ->> 'vacationStatus'];
    foreach sx in array ekstra loop
      d := personal.hovedstatusdef(regler, sx);
      if d is null then
        feil := feil || 'Ferieplanleggingen viser til en status som ikke finnes.'::text;
      elsif (d -> 'wish') = 'true'::jsonb then
        feil := feil || format('«%s» er et ønske og kan ikke være en status leder godkjenner.', d ->> 'name');
      elsif (d -> 'uniquePerDay') = 'true'::jsonb
         or exists (select 1 from jsonb_array_elements(regler -> 'staffing') b where b ->> 'statusId' = sx) then
        feil := feil || 'Ferieplanleggingen kan ikke gjelde en status som bemannes.'::text;
      end if;
      if d is not null and sx = any (sett) then
        feil := feil || format('«%s» står flere ganger i ferieplanleggingen.', d ->> 'name');
      end if;
      sett := sett || sx;
    end loop;
    -- Ingen av dem kan stå samme dag som en annen status leder godkjenner, eller som seg selv.
    alle := array(select t.x from unnest(array[v ->> 'vacationStatus'] || ekstra) with ordinality t (x, n) group by t.x order by min(t.n));
    for i in 1 .. coalesce(cardinality(alle), 0) loop
      for j in i .. cardinality(alle) loop
        continue when cardinality(ekstra) = 0 or not (alle[i] = any (ekstra) or alle[j] = any (ekstra));
        d := personal.hovedstatusdef(regler, alle[i]);
        e := personal.hovedstatusdef(regler, alle[j]);
        continue when d is null or e is null;
        if i = j and (d -> 'repeatable') = 'true'::jsonb then
          feil := feil || format('«%s» kan stå flere ganger samme dag og kan ikke være en status leder godkjenner.', d ->> 'name');
        elsif i <> j and coalesce(d -> 'combinesWith', '[]'::jsonb) ? alle[j] and coalesce(e -> 'combinesWith', '[]'::jsonb) ? alle[i] then
          feil := feil || format('«%s» og «%s» kan stå samme dag og kan ikke begge være statuser leder godkjenner.', d ->> 'name', e ->> 'name');
        end if;
      end loop;
    end loop;
    if v ? 'changeNotice' and (btrim(v ->> 'changeNotice') = '' or char_length(v ->> 'changeNotice') > 300) then
      feil := feil || 'Teksten ved endring av godkjent ferie må ha 1–300 tegn.'::text;
    end if;
  end if;
  if l is not null then
    for g in select value from jsonb_array_elements(l -> 'groups') loop
      if g ->> 'id' = any (ider) then
        feil := feil || format('Stillingsgruppen «%s» finnes flere ganger.', g ->> 'id');
      end if;
      ider := ider || (g ->> 'id');
      if btrim(g ->> 'name') = '' or char_length(g ->> 'name') > 60 then
        feil := feil || 'En stillingsgruppe må ha et navn på 1–60 tegn.'::text;
      end if;
      if jsonb_array_length(g -> 'categories') = 0 or jsonb_array_length(g -> 'categories') > 60
         or exists (select 1 from jsonb_array_elements(g -> 'categories') x
                    where jsonb_typeof(x) <> 'string' or char_length(x #>> '{}') not between 1 and 60) then
        feil := feil || format('«%s» må ha minst én stilling.', g ->> 'name');
      end if;
      for c in select value from jsonb_array_elements(g -> 'categories') loop
        if c #>> '{}' = any (stillinger) then
          feil := feil || 'En stilling kan bare høre til én stillingsgruppe.'::text;
        end if;
        stillinger := stillinger || (c #>> '{}');
      end loop;
      if not (personal.json_heltall(g -> 'vulnerableBelow', 0, terskel) and personal.json_heltall(g -> 'criticalBelow', 0, terskel)) then
        feil := feil || format('Tersklene for «%s» må være hele tall mellom 0 og %s.', g ->> 'name', terskel);
      elsif (g ->> 'criticalBelow')::int > (g ->> 'vulnerableBelow')::int then
        feil := feil || format('«%s»: grensen for svært sårbar kan ikke være over grensen for sårbar.', g ->> 'name');
      end if;
    end loop;
  end if;
  return array(select distinct f from unnest(feil) f order by f);
end;
$function$;

CREATE OR REPLACE FUNCTION personal.oppsettfeil_1028(regler jsonb)
 RETURNS text[]
 LANGUAGE plpgsql
 IMMUTABLE
 SET search_path TO ''
AS $function$
declare
  feil text[] := personal.oppsettformfeil(regler);
  g jsonb;
  s jsonb;
  b jsonb;
  kal jsonb;
  def jsonb;
  navn text;
  maks integer;
  gruppeider text[] := '{}';
  ider text[] := '{}';
  navnene text[] := '{}';
  bemannede text[];
  k text;
  v jsonb;
  grense jsonb;
  fri boolean[];
  helligdager_arbeid boolean;
  ingen_helligdager boolean;
  trim_re constant text := '^\s+|\s+$';
  noekkel_re constant text := '^[a-zA-Z][a-zA-Z0-9-]{0,39}$';
begin
  if cardinality(feil) > 0 then
    return feil;
  end if;

  -- Visningsgruppene og arbeidskalenderen (layoutErrors).
  if jsonb_array_length(regler -> 'groups') = 0 then
    feil := feil || 'Oppsettet mangler visningsgrupper.'::text;
  end if;
  for g in select value from jsonb_array_elements(regler -> 'groups') loop
    if regexp_replace(g ->> 'id', trim_re, '', 'g') = '' or regexp_replace(g ->> 'name', trim_re, '', 'g') = '' then
      feil := feil || 'En visningsgruppe mangler ID eller navn.'::text;
    end if;
    if (g ->> 'id') = any (gruppeider) then
      feil := feil || format('Visningsgruppen «%s» finnes flere ganger.', g ->> 'id');
    end if;
    gruppeider := gruppeider || (g ->> 'id');
  end loop;
  for s in select value from jsonb_array_elements(regler -> 'statuses') loop
    if not (s ->> 'group') = any (gruppeider) then
      feil := feil || format('«%s» har ukjent visningsgruppe.', s ->> 'name');
    end if;
  end loop;
  kal := regler -> 'workCalendar';
  if kal is not null then
    if jsonb_typeof(kal -> 'weekdays') is distinct from 'array' or jsonb_array_length(kal -> 'weekdays') <> 7
       or exists (select 1 from jsonb_array_elements(kal -> 'weekdays') w where jsonb_typeof(w) <> 'boolean') then
      feil := feil || 'Arbeidskalenderen må si for hver ukedag om den er arbeidsdag.'::text;
    end if;
    if jsonb_typeof(kal -> 'holidays') is distinct from 'boolean' then
      feil := feil || 'Arbeidskalenderen må si om helligdager er arbeidsdager.'::text;
    end if;
    if kal ? 'holidayCalendar' and coalesce(kal ->> 'holidayCalendar', '') not in ('no', 'none') then
      feil := feil || 'Ukjent helligdagskalender.'::text;
    end if;
  end if;

  -- Statusene (validateRules).
  bemannede := array(select e.value ->> 'statusId' from jsonb_array_elements(regler -> 'staffing') e);
  for s in select value from jsonb_array_elements(regler -> 'statuses') loop
    navn := s ->> 'name';
    if regexp_replace(s ->> 'id', trim_re, '', 'g') = '' then
      feil := feil || 'En status mangler ID.'::text;
    end if;
    if (s ->> 'id') = any (ider) then
      feil := feil || format('Status-ID-en «%s» finnes flere ganger.', s ->> 'id');
    end if;
    ider := ider || (s ->> 'id');
    if regexp_replace(navn, trim_re, '', 'g') = '' then
      feil := feil || 'En status mangler navn.'::text;
    end if;
    -- En variant av vaktvalget har navnet til statusen den er en variant av (#878).
    if not s ? 'variantOf' then
      if lower(regexp_replace(navn, trim_re, '', 'g')) = any (navnene) then
        feil := feil || format('Navnet «%s» er brukt flere ganger.', navn);
      end if;
      navnene := navnene || lower(regexp_replace(navn, trim_re, '', 'g'));
    end if;
    if jsonb_typeof(s -> 'present') is distinct from 'boolean' then
      feil := feil || format('«%s» må si om statusen regnes som fysisk til stede.', navn);
    end if;
    if not (s ->> 'icon') ~ noekkel_re then
      feil := feil || format('«%s» har ukjent ikon.', navn);
    end if;
    if not (s ->> 'tone') ~ noekkel_re then
      feil := feil || format('«%s» har ukjent farge.', navn);
    end if;
    -- Hard garanti: en vakttype krever fysisk tilstedeværelse (A-STA-09).
    if (s -> 'uniquePerDay') = 'true' and (s -> 'present') is distinct from 'true' then
      feil := feil || format('«%s» er én per dag og må regnes som fysisk til stede.', navn);
    end if;
    if s ? 'dutyExemption' and (s ->> 'dutyExemption') not in ('always', 'administrative') then
      feil := feil || format('«%s» har ukjent vaktfritak.', navn);
    end if;
    -- En vakt kan aldri samtidig være vaktfritak.
    if coalesce(s ->> 'dutyExemption', '') <> '' and ((s -> 'uniquePerDay') = 'true' or (s ->> 'id') = any (bemannede)) then
      feil := feil || format('«%s» bemannes og kan ikke gi vaktfritak.', navn);
    end if;
  end loop;

  -- Bemanningsbehovene, med arbeidskalenderen som gjelder (workCalendarOf):
  -- uten arbeidskalender mandag–fredag og ikke helligdager.
  fri := case when kal is null then array[false, false, false, false, false, true, true]
    else array(select coalesce((kal -> 'weekdays' -> i) = 'false'::jsonb, false) from generate_series(0, 6) i) end;
  helligdager_arbeid := coalesce((kal -> 'holidays') = 'true'::jsonb, false);
  ingen_helligdager := coalesce(kal ->> 'holidayCalendar', '') = 'none';
  for b in select value from jsonb_array_elements(regler -> 'staffing') loop
    select x into def from jsonb_array_elements(regler -> 'statuses') with ordinality e(x, n)
    where x ->> 'id' = b ->> 'statusId' order by n limit 1;
    if def is null then
      feil := feil || 'Et bemanningsbehov viser til en status som ikke finnes.'::text;
      continue;
    end if;
    navn := def ->> 'name';
    -- Fravær skal aldri kunne gi gyldig bemanning (A-STA-09).
    if (def -> 'present') is distinct from 'true' then
      feil := feil || format('«%s» brukes i bemanningsbehov og må regnes som fysisk til stede.', navn);
    end if;
    maks := case when (def -> 'uniquePerDay') = 'true' then 1 else 20 end;
    if jsonb_array_length(b -> 'perWeekday') <> 7 or exists (
      select 1 from jsonb_array_elements(b -> 'perWeekday') n
      where jsonb_typeof(n) <> 'number' or (n #>> '{}')::numeric <> trunc((n #>> '{}')::numeric)
         or (n #>> '{}')::numeric < 0 or (n #>> '{}')::numeric > maks
    ) then
      feil := feil || format('Bemanningsbehovet for «%s» må være hele tall mellom 0 og %s.', navn, maks);
    end if;
    -- Et behov på en dag som ikke er arbeidsdag, kunne aldri dekkes.
    if exists (
      select 1 from jsonb_array_elements(b -> 'perWeekday') with ordinality e(n, i)
      where jsonb_typeof(n) = 'number' and (n #>> '{}')::numeric > 0 and i <= 7
        and fri[i]
    ) then
      feil := feil || format('Bemanningsbehovet for «%s» gjelder en ukedag som ikke er arbeidsdag i arbeidskalenderen.', navn);
    end if;
    if (b -> 'onHolidays') = 'true' and not helligdager_arbeid and not ingen_helligdager then
      feil := feil || format('Bemanningsbehovet for «%s» gjelder helligdager, men helligdager er ikke arbeidsdager i arbeidskalenderen.', navn);
    end if;
    if b ? 'categoryWeights' and exists (
      select 1 from jsonb_each(b -> 'categoryWeights') w
      where jsonb_typeof(w.value) <> 'number' or (w.value #>> '{}')::numeric not between 0 and 10
    ) then
      feil := feil || 'Rollevekter må være tall mellom 0 og 10.'::text;
    end if;
    if b ? 'load' and (jsonb_typeof(b -> 'load') <> 'number' or ((b ->> 'load')::numeric not between 0.1 and 10)) then
      feil := feil || 'Belastning må være et tall mellom 0,1 og 10.'::text;
    end if;
    -- Fordelingsmåten (#1026, docs/personal.md §6.4): en lettere oppgave fordeles likt blant de kvalifiserte, uten rollevekter.
    if b ? 'kind' and (b ->> 'kind') not in ('duty', 'task') then
      feil := feil || format('Fordelingsmåten for «%s» må være vakt eller lettere oppgave.', navn);
    end if;
    if (b ->> 'kind') = 'task' and exists (select 1 from jsonb_object_keys(coalesce(b -> 'categoryWeights', '{}'::jsonb))) then
      feil := feil || format('«%s» er en lettere oppgave; rollevekter gjelder bare vakter.', navn);
    end if;
  end loop;
  if (select count(distinct x) from unnest(bemannede) x) <> cardinality(bemannede) then
    feil := feil || 'Samme status har flere bemanningsbehov.'::text;
  end if;

  -- Vektene i vaktfordelingen.
  if regler ? 'allocation' then
    for k, v in select key, value from jsonb_each(regler -> 'allocation') loop
      if not personal.fordelingsgrenser() ? k then
        feil := feil || format('Ukjent innstilling i vaktfordelingen: %s.', k);
        continue;
      end if;
      grense := personal.fordelingsgrenser() -> k;
      if jsonb_typeof(grense) = 'object' then
        if jsonb_typeof(v) <> 'number' or (v #>> '{}')::numeric <> trunc((v #>> '{}')::numeric)
           or (v #>> '{}')::numeric < (grense ->> 'min')::numeric or (v #>> '{}')::numeric > (grense ->> 'max')::numeric then
          feil := feil || format('%s må være mellom %s og %s %s.', grense ->> 'label', grense ->> 'min', grense ->> 'max',
            case grense ->> 'unit' when 'prosent' then '%' else 'dager' end);
        end if;
      elsif jsonb_typeof(v) <> 'number' or (v #>> '{}')::numeric not between 0 and 100 then
        feil := feil || 'Vektene i vaktfordelingen må være tall mellom 0 og 100.'::text;
      end if;
    end loop;
  end if;

  -- Ubestemt tid (#860 A), som `validateRules`: bare for statuser som kan
  -- gjentas (ikke én per dag, ikke fremhevet og ikke bemannet). Alle statuser
  -- kan være endelige perioder.
  for s in select value from jsonb_array_elements(regler -> 'statuses') loop
    if (s -> 'indefinite') = 'true'::jsonb and (
      (s -> 'uniquePerDay') = 'true'::jsonb or (s -> 'highlighted') = 'true'::jsonb
      or exists (select 1 from jsonb_array_elements(regler -> 'staffing') x where x ->> 'statusId' = s ->> 'id')
    ) then
      feil := feil || format('«%s» kan ikke gjelde på ubestemt tid: bare statuser som kan gjentas.', s ->> 'name');
    end if;
  end loop;

  -- Vaktvalget (#878, docs/personal.md §6.3), som `dutyChoiceErrors` og
  -- `duplicateChoiceErrors` i commands.ts.
  for s in select value from jsonb_array_elements(regler -> 'statuses') loop
    navn := s ->> 'name';
    if s ? 'acceptsDuties' then
      -- En vakt som ikke lenger har bemanningsbehov, kan stå: svaret godtar den bare ikke før behovet er der igjen.
      if exists (
        select 1 from jsonb_array_elements_text(s -> 'acceptsDuties') d
        where not exists (
          select 1 from jsonb_array_elements(regler -> 'statuses') x
          where x ->> 'id' = d and not x ? 'variantOf' and not x ? 'acceptsDuties'
        )
      ) then
        feil := feil || format('«%s» kan bare godta vakter som finnes.', navn);
      end if;
      if (s -> 'uniquePerDay') = 'true'::jsonb or (s ->> 'id') = any (bemannede) then
        feil := feil || format('«%s» bemannes og kan ikke godta vakter.', navn);
      end if;
      if exists (
        select 1 from jsonb_array_elements_text(s -> 'acceptsDuties') d
        join jsonb_array_elements(regler -> 'staffing') x on x.value ->> 'statusId' = d
        where x.value ->> 'kind' = 'task'
      ) then
        feil := feil || format('«%s» kan bare godta vakter, ikke lettere oppgaver.', navn);
      end if;
      -- Vaktfritak bare på svaret «Nei», som ikke godtar noen vakt (B24).
      if coalesce(s ->> 'dutyExemption', '') <> '' and jsonb_array_length(s -> 'acceptsDuties') > 0 then
        feil := feil || format('«%s» gir vaktfritak og kan ikke godta vakter.', navn);
      end if;
    end if;
    if s ? 'variantOf' then
      select x into def from jsonb_array_elements(regler -> 'statuses') with ordinality e(x, n)
      where x ->> 'id' = s ->> 'variantOf' order by n limit 1;
      if def is null or def ? 'variantOf' or not def ? 'acceptsDuties' then
        feil := feil || format('«%s» er en variant av en status uten vaktvalg.', navn);
      elsif exists (
        select 1 from unnest(array['name', 'group', 'icon', 'tone', 'present', 'active', 'highlighted', 'wish', 'indefinite', 'uniquePerDay', 'requiresQualification', 'repeatable', 'combinesWith']) felt
        where (s -> felt) is distinct from (def -> felt)
      ) then
        feil := feil || format('«%s» må se ut som statusen den er en variant av.', navn);
      end if;
      if not s ? 'acceptsDuties' then
        feil := feil || format('«%s» er et svar på vaktvalget og må si hvilke vakter det godtar.', navn);
      end if;
    end if;
  end loop;
  feil := feil || array(
    select format('«%s» har to svar på vaktvalget som godtar de samme vaktene.', svar.x ->> 'name')
    from (
      select a.x, row_number() over (partition by a.familie, a.vakter order by a.n) as nr
      from (
        select e.x, e.n, coalesce(e.x ->> 'variantOf', e.x ->> 'id') as familie,
          (select coalesce(array_agg(distinct d order by d), '{}') from jsonb_array_elements_text(e.x -> 'acceptsDuties') d) as vakter
        from jsonb_array_elements(regler -> 'statuses') with ordinality e(x, n)
        where e.x ? 'acceptsDuties'
      ) a
    ) svar
    where svar.nr > 1
  );

  -- Kombinasjonene (#1028), som `combinationRuleErrors` i kombinasjoner.ts.
  for s in select value from jsonb_array_elements(regler -> 'statuses') loop
    navn := s ->> 'name';
    if (s -> 'repeatable') = 'true'::jsonb and ((s -> 'uniquePerDay') = 'true'::jsonb or (s ->> 'id') = any (bemannede)) then
      feil := feil || format('«%s» bemannes og kan ikke stå flere ganger samme dag.', navn);
    end if;
    continue when s ? 'variantOf';
    for k in select jsonb_array_elements_text(coalesce(s -> 'combinesWith', '[]'::jsonb)) loop
      if k = s ->> 'id' then
        feil := feil || format('«%s» kan ikke stå i sin egen liste over kombinasjoner.', navn);
        continue;
      end if;
      def := personal.hovedstatusdef(regler, k);
      if def is null then
        feil := feil || format('«%s» kan bare kombineres med statuser som finnes.', navn);
        continue;
      end if;
      if not coalesce(def -> 'combinesWith', '[]'::jsonb) ? (s ->> 'id') then
        feil := feil || format('«%s» kan kombineres med «%s», men ikke omvendt.', navn, def ->> 'name');
      end if;
      if ((s -> 'uniquePerDay') = 'true'::jsonb or (s ->> 'id') = any (bemannede))
         and ((def -> 'uniquePerDay') = 'true'::jsonb or (def ->> 'id') = any (bemannede))
         and personal.katalogplass(regler, s ->> 'id') < personal.katalogplass(regler, def ->> 'id') then
        feil := feil || format('«%s» og «%s» bemannes begge og kan ikke kombineres.', navn, def ->> 'name');
      end if;
    end loop;
  end loop;
  -- Vaktvalget gjelder bare vakter statusen kan kombineres med, når katalogen har kombinasjonene for den.
  for s in select value from jsonb_array_elements(regler -> 'statuses') loop
    continue when not s ? 'acceptsDuties';
    def := personal.hovedstatusdef(regler, coalesce(s ->> 'variantOf', s ->> 'id'));
    continue when def is null or not def ? 'combinesWith';
    if exists (select 1 from jsonb_array_elements_text(s -> 'acceptsDuties') d where not (def -> 'combinesWith') ? d) then
      feil := feil || format('«%s» kan bare godta vakter den kan kombineres med.', s ->> 'name');
    end if;
  end loop;
  if regler ? 'displayPriority' then
    if exists (select 1 from jsonb_array_elements_text(regler -> 'displayPriority') d where personal.hovedstatusdef(regler, d) is null) then
      feil := feil || 'Prioriteten viser til en status som ikke finnes.'::text;
    elsif (select count(distinct d) from jsonb_array_elements_text(regler -> 'displayPriority') d) <> jsonb_array_length(regler -> 'displayPriority') then
      feil := feil || 'Prioriteten har samme status flere ganger.'::text;
    end if;
  end if;

  return array(select distinct f from unnest(feil) f order by f);
end;
$function$;

CREATE OR REPLACE FUNCTION personal.oppsettformfeil(regler jsonb)
 RETURNS text[]
 LANGUAGE plpgsql
 IMMUTABLE
 SET search_path TO ''
AS $function$
declare
  feil text[];
  s jsonb;
begin
  if jsonb_typeof(regler) is distinct from 'object' or jsonb_typeof(regler -> 'statuses') is distinct from 'array' then
    return personal.oppsettformfeil_1243(regler);
  end if;
  feil := personal.oppsettformfeil_1243(jsonb_set(regler, '{statuses}', (
    select coalesce(jsonb_agg(case when jsonb_typeof(x) = 'object' then x - 'shieldsFromRequests' else x end order by n), '[]'::jsonb)
    from jsonb_array_elements(regler -> 'statuses') with ordinality e (x, n))));
  for s in select x from jsonb_array_elements(regler -> 'statuses') x loop
    if jsonb_typeof(s) = 'object' and s ? 'shieldsFromRequests' and jsonb_typeof(s -> 'shieldsFromRequests') is distinct from 'boolean' then
      feil := feil || format('«%s» har ukjent valg for skjerming fra vaktforespørsler.', s ->> 'name');
    end if;
  end loop;
  return array(select distinct f from unnest(feil) f order by f);
end;
$function$;

CREATE OR REPLACE FUNCTION personal.oppsettformfeil_1028(regler jsonb)
 RETURNS text[]
 LANGUAGE plpgsql
 IMMUTABLE
 SET search_path TO ''
AS $function$
declare
  feil text[] := '{}';
  x jsonb;
  k text;
  id_form constant text := '^([a-z0-9]+(-[a-z0-9]+)*)?$';
  -- Typene til feltene: obligatoriske og valgfrie.
  gruppefelt constant jsonb := '{"id": "string", "name": "string"}';
  statusfelt constant jsonb := '{"id": "string", "name": "string", "group": "string", "icon": "string", "tone": "string", "uniquePerDay": "boolean", "requiresQualification": "boolean", "active": "boolean"}';
  statusvalg constant jsonb := '{"present": "*", "highlighted": "boolean", "wish": "boolean", "description": "string", "dutyExemption": "string", "indefinite": "*", "acceptsDuties": "array", "variantOf": "string", "combinesWith": "*", "repeatable": "*"}';
  behovfelt constant jsonb := '{"statusId": "string", "perWeekday": "array", "onHolidays": "boolean"}';
  behovvalg constant jsonb := '{"categoryWeights": "object", "load": "*", "kind": "string"}';
  kalenderfelt constant jsonb := '{"weekdays": "*", "holidays": "*"}';
  kalendervalg constant jsonb := '{"holidayCalendar": "*"}';
begin
  if jsonb_typeof(regler) is distinct from 'object' then
    return array['Oppsettet har feil form: reglene må være et objekt.'];
  end if;
  feil := feil || personal.feltfeil(regler, '{"groups": "array", "statuses": "array", "staffing": "array"}', '{"workCalendar": "object", "allocation": "object", "fixedStaffing": "boolean", "periodsBridgeDaysOff": "boolean", "displayPriority": "*"}', 'reglene');
  if cardinality(feil) > 0 then
    return feil;
  end if;
  if jsonb_array_length(regler -> 'groups') > 12 or jsonb_array_length(regler -> 'statuses') > 60 or jsonb_array_length(regler -> 'staffing') > 60 then
    feil := feil || 'Oppsettet har feil form: for mange visningsgrupper, statuser eller bemanningsbehov.'::text;
  end if;
  for x in select value from jsonb_array_elements(regler -> 'groups') loop
    feil := feil || personal.feltfeil(x, gruppefelt, '{}', 'en visningsgruppe');
    if jsonb_typeof(x -> 'id') = 'string' and not (x ->> 'id' ~ id_form and char_length(x ->> 'id') <= 40) then
      feil := feil || 'Oppsettet har feil form: en ID kan bare ha små bokstaver, sifre og bindestrek.'::text;
    end if;
    if jsonb_typeof(x -> 'name') = 'string' and char_length(x ->> 'name') > 60 then
      feil := feil || 'Oppsettet har feil form: et navn kan være høyst 60 tegn.'::text;
    end if;
  end loop;
  for x in select value from jsonb_array_elements(regler -> 'statuses') loop
    feil := feil || personal.feltfeil(x, statusfelt, statusvalg, 'en status');
    if jsonb_typeof(x -> 'id') = 'string' and not (x ->> 'id' ~ id_form and char_length(x ->> 'id') <= 40) then
      feil := feil || 'Oppsettet har feil form: en ID kan bare ha små bokstaver, sifre og bindestrek.'::text;
    end if;
    if jsonb_typeof(x -> 'name') = 'string' and char_length(x ->> 'name') > 60 then
      feil := feil || 'Oppsettet har feil form: et navn kan være høyst 60 tegn.'::text;
    end if;
    if jsonb_typeof(x -> 'description') = 'string' and char_length(x ->> 'description') > 300 then
      feil := feil || 'Oppsettet har feil form: en beskrivelse kan være høyst 300 tegn.'::text;
    end if;
    -- Vaktvalget (#878): vaktene svaret godtar, som ID-er, og høyst så mange som det kan være statuser.
    if jsonb_typeof(x -> 'acceptsDuties') = 'array' and (jsonb_array_length(x -> 'acceptsDuties') > 60
       or exists (select 1 from jsonb_array_elements(x -> 'acceptsDuties') d where jsonb_typeof(d) <> 'string' or not (d #>> '{}' ~ id_form and char_length(d #>> '{}') <= 40))) then
      feil := feil || 'Oppsettet har feil form: vaktene et svar på vaktvalget godtar, må være status-ID-er.'::text;
    end if;
    if jsonb_typeof(x -> 'variantOf') = 'string' and not (x ->> 'variantOf' ~ id_form and char_length(x ->> 'variantOf') <= 40) then
      feil := feil || 'Oppsettet har feil form: en ID kan bare ha små bokstaver, sifre og bindestrek.'::text;
    end if;
    -- Ubestemt tid (#860 A): et kjent valg (om statusen kan gjelde på ubestemt
    -- tid, avgjør `personal.oppsettfeil`).
    if x ? 'indefinite' and jsonb_typeof(x -> 'indefinite') is distinct from 'boolean' then
      feil := feil || format('«%s» har ukjent valg for ubestemt tid.', x ->> 'name');
    end if;
    -- Kombinasjonene (#1028): status-ID-er og et kjent valg (hva de viser
    -- til, avgjør `personal.oppsettfeil`).
    if x ? 'combinesWith' and (jsonb_typeof(x -> 'combinesWith') is distinct from 'array' or jsonb_array_length(x -> 'combinesWith') > 60
       or exists (select 1 from jsonb_array_elements(x -> 'combinesWith') d where jsonb_typeof(d) <> 'string')) then
      feil := feil || format('«%s» har kombinasjoner med feil form.', x ->> 'name');
    end if;
    if x ? 'repeatable' and jsonb_typeof(x -> 'repeatable') is distinct from 'boolean' then
      feil := feil || format('«%s» har ukjent valg for flere ganger samme dag.', x ->> 'name');
    end if;
  end loop;
  for x in select value from jsonb_array_elements(regler -> 'staffing') loop
    feil := feil || personal.feltfeil(x, behovfelt, behovvalg, 'et bemanningsbehov');
    if jsonb_typeof(x -> 'perWeekday') = 'array' and jsonb_array_length(x -> 'perWeekday') > 7 then
      feil := feil || 'Oppsettet har feil form: et bemanningsbehov har for mange ukedager.'::text;
    end if;
    if jsonb_typeof(x -> 'categoryWeights') = 'object' then
      if (select count(*) from jsonb_object_keys(x -> 'categoryWeights')) > 60
         or exists (select 1 from jsonb_object_keys(x -> 'categoryWeights') n where char_length(n) not between 1 and 60) then
        feil := feil || 'Oppsettet har feil form: rollevektene har for mange eller for lange nøkler.'::text;
      end if;
    end if;
  end loop;
  -- Den visuelle prioriteten (#1028): en liste med status-ID-er.
  if regler ? 'displayPriority' and (jsonb_typeof(regler -> 'displayPriority') is distinct from 'array' or jsonb_array_length(regler -> 'displayPriority') > 60
     or exists (select 1 from jsonb_array_elements(regler -> 'displayPriority') d where jsonb_typeof(d) <> 'string')) then
    feil := feil || 'Prioriteten viser til en status som ikke finnes.'::text;
  end if;
  if regler ? 'workCalendar' then
    feil := feil || personal.feltfeil(regler -> 'workCalendar', kalenderfelt, kalendervalg, 'arbeidskalenderen');
  end if;
  if regler ? 'allocation' and (select count(*) from jsonb_object_keys(regler -> 'allocation')) > 30 then
    feil := feil || 'Oppsettet har feil form: for mange innstillinger i vaktfordelingen.'::text;
  end if;
  -- Ingen tekst i oppsettet kan ligne et fødselsnummer (docs/pasientopplysninger.md).
  for k in select v #>> '{}' from jsonb_path_query(regler, 'strict $.**') v where jsonb_typeof(v) = 'string' loop
    if personal.ligner_fodselsnummer(k) then
      feil := feil || 'Oppsettet kan ikke inneholde tekst som ligner et fødselsnummer.'::text;
      exit;
    end if;
  end loop;
  return array(select distinct f from unnest(feil) f order by f);
end;
$function$;

CREATE OR REPLACE FUNCTION personal.oppsettformfeil_1243(regler jsonb)
 RETURNS text[]
 LANGUAGE plpgsql
 IMMUTABLE
 SET search_path TO ''
AS $function$
declare
  feil text[];
  v jsonb;
  l jsonb;
  g jsonb;
  k text;
  id_form constant text := '^[a-z0-9]+(-[a-z0-9]+)*$';
  uuid_form constant text := '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$';
begin
  if jsonb_typeof(regler) is distinct from 'object' then
    return personal.oppsettformfeil_1028(regler);
  end if;
  feil := personal.oppsettformfeil_1028(regler - 'vacation' - 'staffingLevels');
  v := regler -> 'vacation';
  if v is not null and (jsonb_typeof(v) is distinct from 'object'
     or jsonb_typeof(v -> 'wishStatus') is distinct from 'string' or jsonb_typeof(v -> 'vacationStatus') is distinct from 'string'
     or (v ? 'changeNotice' and jsonb_typeof(v -> 'changeNotice') is distinct from 'string')
     or (v ? 'approvalStatuses' and (jsonb_typeof(v -> 'approvalStatuses') is distinct from 'array'
       or jsonb_array_length(v -> 'approvalStatuses') > 20
       or exists (select 1 from jsonb_array_elements(v -> 'approvalStatuses') x where jsonb_typeof(x) <> 'string')))
     or exists (select 1 from jsonb_object_keys(v) x where x not in ('wishStatus', 'vacationStatus', 'approvalStatuses', 'changeNotice'))) then
    feil := feil || 'Ferieplanleggingen har feil form.'::text;
  end if;
  l := regler -> 'staffingLevels';
  if l is not null then
    if jsonb_typeof(l) is distinct from 'object' or jsonb_typeof(l -> 'groups') is distinct from 'array'
       or jsonb_array_length(l -> 'groups') > 12
       or exists (select 1 from jsonb_object_keys(l) x where x <> 'groups') then
      feil := feil || 'Stillingsgruppene har feil form.'::text;
    else
      for g in select value from jsonb_array_elements(l -> 'groups') loop
        if jsonb_typeof(g) is distinct from 'object' or jsonb_typeof(g -> 'id') is distinct from 'string'
           or jsonb_typeof(g -> 'name') is distinct from 'string' or jsonb_typeof(g -> 'categories') is distinct from 'array'
           or exists (select 1 from jsonb_object_keys(g) x where x not in ('id', 'name', 'categories', 'vulnerableBelow', 'criticalBelow')) then
          feil := feil || 'Stillingsgruppene har feil form.'::text;
        elsif not (g ->> 'id' ~ id_form and char_length(g ->> 'id') <= 40) then
          feil := feil || 'Oppsettet har feil form: en ID kan bare ha små bokstaver, sifre og bindestrek.'::text;
        end if;
      end loop;
    end if;
  end if;
  -- Ingen tekst i ferieplanleggingen kan ligne et fødselsnummer (som resten av oppsettet).
  for k in
    select x #>> '{}' from jsonb_path_query(jsonb_build_array(v, l), 'strict $.**') x
    where jsonb_typeof(x) = 'string' and (x #>> '{}') !~ uuid_form
  loop
    if personal.ligner_fodselsnummer(k) then
      feil := feil || 'Oppsettet kan ikke inneholde tekst som ligner et fødselsnummer.'::text;
      exit;
    end if;
  end loop;
  return array(select distinct f from unnest(feil) f order by f);
end;
$function$;

CREATE OR REPLACE FUNCTION personal.oppsettspenn(fagmiljo uuid)
 RETURNS TABLE(fra date, til date, regler jsonb, flere text[])
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  return query
    with v as (
      select o.versjon, o.gjelder_fra, o.regler,
        min(o.gjelder_fra) over (order by o.versjon desc rows between unbounded preceding and 1 preceding) as neste,
        row_number() over (order by o.versjon) as nr
      from personal.oppsett o
      where o.fagmiljo_id = oppsettspenn.fagmiljo
    )
    select case when v.nr = 1 then date '-infinity' else v.gjelder_fra end,
      coalesce(v.neste, date 'infinity'),
      v.regler,
      array(
        select distinct s ->> 'id'
        from jsonb_array_elements(coalesce(v.regler -> 'statuses', '[]'::jsonb)) s
        where personal.kan_kombineres(v.regler, s ->> 'id', s ->> 'id'))
    from v
    where v.neste is null or v.nr = 1 or v.gjelder_fra < v.neste;
end;
$function$;

CREATE OR REPLACE FUNCTION personal.opptar(regler jsonb, ny text, status text, fra_aktivitet boolean)
 RETURNS boolean
 LANGUAGE plpgsql
 IMMUTABLE
 SET search_path TO ''
AS $function$
declare
  def constant jsonb := personal.statusdef(regler, status);
begin
  if ny is null or not personal.fordeles(regler, ny) then
    return false;
  end if;
  if personal.oppgavenavn(regler, ny) is not null then
    return true;
  end if;
  if coalesce(def -> 'acceptsDuties', '[]'::jsonb) ? ny then
    return false;
  end if;
  return not (fra_aktivitet and exists (
    select 1 from jsonb_array_elements(regler -> 'statuses') s
    where coalesce(s ->> 'variantOf', s ->> 'id') = coalesce(def ->> 'variantOf', status)
      and coalesce(s -> 'acceptsDuties', '[]'::jsonb) ? ny
  ));
end;
$function$;

CREATE OR REPLACE FUNCTION personal.paaminnelser_fagmiljo_endret()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  -- Den samme låsen som en ny versjon av oppsettet holder (eksklusivt), også
  -- for innholdet på låseskjermen.
  perform personal.las_oppsett(coalesce(new.fagmiljo_id, old.fagmiljo_id), true);
  perform personal.planlegg_alle_paaminnelser(coalesce(new.fagmiljo_id, old.fagmiljo_id));
  return null;
end;
$function$;

CREATE OR REPLACE FUNCTION personal.paaminnelser_json(fagmiljo uuid, bruker uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select coalesce(jsonb_agg(jsonb_build_object('status', p.status_id, 'dager', p.dager_foer, 'kl', to_char(p.kl, 'HH24:MI'))
    order by p.status_id, p.dager_foer desc, p.kl), '[]'::jsonb)
  from personal.paaminnelser p
  where p.fagmiljo_id = paaminnelser_json.fagmiljo and p.bruker_id = paaminnelser_json.bruker
$function$;

CREATE OR REPLACE FUNCTION personal.paaminnelser_vis_som_endret()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform personal.planlegg_paaminnelser(coalesce(new.fagmiljo_id, old.fagmiljo_id), coalesce(new.bruker_id, old.bruker_id));
  return null;
end;
$function$;

CREATE OR REPLACE FUNCTION personal.paaminnelsesfeil(liste jsonb, oppgaver text[])
 RETURNS text[]
 LANGUAGE plpgsql
 IMMUTABLE
 SET search_path TO ''
AS $function$
declare
  g constant jsonb := personal.paaminnelsesgrenser();
  feil text[] := '{}';
  p jsonb;
  sett text[] := '{}';
  nokkel text;
begin
  if jsonb_typeof(liste) is distinct from 'array' then
    return array['Påminnelsene må være en liste.'];
  end if;
  for p in select * from jsonb_array_elements(liste) loop
    if jsonb_typeof(p) is distinct from 'object'
       or exists (select 1 from jsonb_object_keys(p) k where k not in ('status', 'dager', 'kl'))
       or jsonb_typeof(p -> 'status') is distinct from 'string'
       or jsonb_typeof(p -> 'dager') is distinct from 'number'
       or jsonb_typeof(p -> 'kl') is distinct from 'string' then
      feil := array_append(feil, 'En påminnelse har feil form.');
      continue;
    end if;
    if not (p ->> 'status' = any (oppgaver)) then
      feil := array_append(feil, 'Påminnelser kan bare gjelde vaktene og oppgavene i kalenderen.');
    end if;
    if (p ->> 'dager') !~ '^[0-9]+$' or (p ->> 'dager')::numeric > (g ->> 'maxDaysBefore')::numeric then
      feil := array_append(feil, format('Dagene før må være et helt tall fra 0 til %s.', g ->> 'maxDaysBefore'));
    end if;
    if (p ->> 'kl') !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' then
      feil := array_append(feil, 'Klokkeslettet må være på formen tt:mm.');
    end if;
    nokkel := concat_ws('|', p ->> 'status', p ->> 'dager', p ->> 'kl');
    if nokkel = any (sett) then
      feil := array_append(feil, 'To påminnelser er like.');
    end if;
    sett := array_append(sett, nokkel);
  end loop;
  if exists (
    select 1 from jsonb_array_elements(liste) e
    where jsonb_typeof(e) = 'object'
    group by e ->> 'status' having count(*) > (g ->> 'perTask')::integer
  ) then
    feil := array_append(feil, format('Høyst %s påminnelser per oppgave.', g ->> 'perTask'));
  end if;
  -- Hver melding én gang, i rekkefølgen den først kom.
  return array(select u.f from unnest(feil) with ordinality u (f, n) group by u.f order by min(u.n));
end;
$function$;

CREATE OR REPLACE FUNCTION personal.paaminnelsesgrenser()
 RETURNS jsonb
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$ select '{"perTask": 3, "maxDaysBefore": 7}'::jsonb $function$;

CREATE OR REPLACE FUNCTION personal.paaminnelsesprefiks(fagmiljo uuid, bruker uuid, dato date DEFAULT NULL::date)
 RETURNS text
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$
  select 'p:' || fagmiljo || ':' || bruker || ':' || coalesce(to_char(dato, 'YYYY-MM-DD') || ':', '')
$function$;

CREATE OR REPLACE FUNCTION personal.paaminnelsessvar(fagmiljo uuid, bruker uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select jsonb_build_object(
    'oppgaver', o.oppgaver,
    -- Bare for oppgavene som finnes nå, i deres rekkefølge.
    'paaminnelser', coalesce((
      select jsonb_agg(p order by x.n, (p ->> 'dager')::integer desc, p ->> 'kl')
      from jsonb_array_elements(personal.paaminnelser_json(paaminnelsessvar.fagmiljo, paaminnelsessvar.bruker)) p
      join jsonb_array_elements(o.oppgaver) with ordinality x (oppgave, n) on x.oppgave ->> 'status' = p ->> 'status'
    ), '[]'::jsonb),
    'versjon', personal.paaminnelsesversjon(paaminnelsessvar.fagmiljo, paaminnelsessvar.bruker),
    'medarbeider', personal.meg(paaminnelsessvar.fagmiljo, paaminnelsessvar.bruker) is not null,
    'grenser', personal.paaminnelsesgrenser()
  )
  from (select personal.oppgaver_json(paaminnelsessvar.fagmiljo) as oppgaver) o
$function$;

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
    -- Datoen står i teksten når tittelen sier «i dag» eller «i morgen» (#691).
    'tekst', case
      when not vis.oppgave then 'Du har en vakt eller oppgave i kalenderen. Trykk for å se den.'
      when p.dager_foer <= 1 then initcap(left(personal.datofrase(o.dato), 1)) || substr(personal.datofrase(o.dato), 2) || '. Trykk for å se dagen.'
      else 'Trykk for å se dagen.' end,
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

CREATE OR REPLACE FUNCTION personal.paaminnelsesversjon(fagmiljo uuid, bruker uuid)
 RETURNS text
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select md5(paaminnelsesversjon.bruker || ':' || paaminnelsesversjon.fagmiljo || ':'
    || personal.paaminnelser_json(paaminnelsesversjon.fagmiljo, paaminnelsesversjon.bruker)::text)
$function$;

CREATE OR REPLACE FUNCTION personal.paaskedag(aar integer)
 RETURNS date
 LANGUAGE plpgsql
 IMMUTABLE
 SET search_path TO ''
AS $function$
declare
  a constant integer := aar % 19;
  b constant integer := aar / 100;
  c constant integer := aar % 100;
  d constant integer := b / 4;
  e constant integer := b % 4;
  f constant integer := (b + 8) / 25;
  g constant integer := (b - f + 1) / 3;
  h constant integer := (19 * a + b - d - g + 15) % 30;
  i constant integer := c / 4;
  k constant integer := c % 4;
  l constant integer := (32 + 2 * e + 2 * i - h - k) % 7;
  m constant integer := (a + 11 * h + 22 * l) / 451;
begin
  return make_date(aar, (h + l - 7 * m + 114) / 31, (h + l - 7 * m + 114) % 31 + 1);
end;
$function$;

CREATE OR REPLACE FUNCTION personal.periodedelnokkel(d personal.statusseriedeler)
 RETURNS text
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$
  select concat_ws('|', d.fra, personal.delens_slutt(d.til, d.regel), d.regel ->> 'frekvens', d.regel ->> 'intervall',
    case when d.regel ->> 'frekvens' = 'uke' then coalesce(d.regel -> 'ukedager', '[]'::jsonb)::text end,
    d.status_id, d.fra_min, d.til_min, d.merknad)
$function$;

CREATE OR REPLACE FUNCTION personal.periodeform(serie uuid, regler jsonb)
 RETURNS text
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select personal.periodeform_deler(
    array(select d from personal.statusseriedeler d where d.serie_id = periodeform.serie order by d.fra), periodeform.regler)
$function$;

CREATE OR REPLACE FUNCTION personal.periodeform_deler(deler personal.statusseriedeler[], regler jsonb)
 RETURNS text
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$
  with d as (
    select x.fra, x.status_id, x.regel,
      first_value(x.status_id) over w as forste,
      lag(personal.delens_slutt(x.til, x.regel)) over w as forrige_slutt,
      personal.delens_slutt(x.til, x.regel) as slutt,
      row_number() over w as n,
      count(*) over () as antall
    from unnest(deler) x
    window w as (order by x.fra)
  )
  select min(d.forste) from d
  having count(*) > 0
    and bool_and(personal.er_periodedel(d.regel, regler) and d.status_id = d.forste
      and (d.n = 1 or (d.forrige_slutt is not null and d.fra = d.forrige_slutt + 1))
      and (d.n < d.antall or d.slutt is not null or personal.ubestemt_tid(regler, d.forste)))
$function$;

CREATE OR REPLACE FUNCTION personal.periodeopplysninger(fagmiljo uuid, bro boolean, medarbeider uuid, status text, fra date, til date)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  with d as (
    select o.dato, o.merknad,
      case when o.fra_min is not null then jsonb_build_object('start', o.fra_min, 'end', o.til_min) end as tid
    from personal.oppforinger o
    where o.medarbeider_id = periodeopplysninger.medarbeider and o.status_id = periodeopplysninger.status
      and o.dato between periodeopplysninger.fra and periodeopplysninger.til
  ),
  e as (
    select array_agg(d.dato order by d.dato) as datoer, count(*) as n, min(d.dato) as a, max(d.dato) as b from d
  ),
  v as (
    select 'merknader' as art, to_jsonb(d.merknad) as verdi, array_agg(d.dato order by d.dato) as datoer
    from d where d.merknad is not null group by d.merknad
    union all
    select 'tider', d.tid, array_agg(d.dato order by d.dato) from d where d.tid is not null group by d.tid
  ),
  s as (
    select v.art, v.verdi, v.datoer[1] as forst,
      case when cardinality(v.datoer) = e.n and count(*) over (partition by v.art) = 1
        then jsonb_build_array(jsonb_build_object('fra', e.a, 'til', e.b))
        else personal.datospenn(periodeopplysninger.fagmiljo, periodeopplysninger.bro, v.datoer, e.datoer) end as spenn
    from v cross join e
  )
  select jsonb_object_agg(x.art, x.liste)
  from (
    select s.art, jsonb_agg(jsonb_build_object('verdi', s.verdi, 'spenn', s.spenn) order by s.forst) as liste
    from s group by s.art
  ) x
$function$;

CREATE OR REPLACE FUNCTION personal.perioder_json(m personal.medarbeidere)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  with perioder as (
    select p.fra, p.til, p.oppstart, p.slutt from personal.medarbeiderperioder p
    where p.medarbeider_id = m.id and m.syntetisk_navn is null
    union all
    select m.aktiv_fra, m.aktiv_til, m.oppstart, m.slutt where m.syntetisk_navn is not null
  ),
  effektive as (
    select p.*, s.sluttet, case when s.sluttet then p.slutt else p.til end as sist
    from perioder p
    cross join lateral (select p.slutt is not null and (p.til is null or p.slutt < p.til) as sluttet) s
  )
  select coalesce(jsonb_agg(
    jsonb_build_object('fra', greatest(p.fra, p.oppstart), 'til', p.sist)
      || case when p.oppstart is not null then jsonb_build_object('lagtTil', p.fra) else '{}'::jsonb end
      || case when p.sluttet then jsonb_build_object('medlemTil', p.til) else '{}'::jsonb end
    order by p.fra
  ), '[]'::jsonb)
  from effektive p
  where p.sist is null or p.sist >= greatest(p.fra, p.oppstart)
$function$;

CREATE OR REPLACE FUNCTION personal.planlagt(medarbeider uuid, fra date, til date)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  m personal.medarbeidere;
  svar jsonb;
begin
  select * into m from personal.medarbeidere x where x.id = planlagt.medarbeider;
  select jsonb_build_object(
    'vakter', count(*) filter (where x.slag = 'vakt'),
    'oppgaver', count(*) filter (where x.slag = 'oppgave'),
    'feriedager', count(*) filter (where x.slag = 'ferie'),
    'andre', count(*) filter (where x.slag = 'annet')
  )
  into svar
  from (
    select case
      when o.status_id = r.regler -> 'vacation' ->> 'vacationStatus' and exists (
        select 1 from personal.feriegodkjenninger g where g.medarbeider_id = o.medarbeider_id and g.dato = o.dato
      ) then 'ferie'
      else coalesce(b.slag, 'annet')
    end as slag
    from personal.oppforinger o
    cross join lateral (select personal.regler_for(m.fagmiljo_id, o.dato) as regler) r
    left join lateral (
      select case when k ->> 'kind' = 'task' then 'oppgave' else 'vakt' end as slag
      from jsonb_array_elements(r.regler -> 'staffing') k
      where k ->> 'statusId' = o.status_id
      limit 1
    ) b on true
    where o.medarbeider_id = m.id and o.aktivitet_rot is null
      and o.dato >= planlagt.fra and (planlagt.til is null or o.dato <= planlagt.til)
  ) x;
  return svar || jsonb_build_object('kladdvakter', (
    select count(*) from personal.kladdceller c
    where c.medarbeider_id = m.id and c.status_id is not null
      and c.dato >= planlagt.fra and (planlagt.til is null or c.dato <= planlagt.til)
  ));
end;
$function$;

CREATE OR REPLACE FUNCTION personal.planlegg_alle_paaminnelser(fagmiljo uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  b uuid;
begin
  -- Oppsettet er låst eksklusivt (en ny versjon eller nytt innhold på
  -- låseskjermen), og hver lagring av valgene tar den samme låsen delt før
  -- sin egen, så ingen første påminnelse er underveis når mottakerne leses.
  for b in
    select distinct p.bruker_id from personal.paaminnelser p where p.fagmiljo_id = planlegg_alle_paaminnelser.fagmiljo order by p.bruker_id
  loop
    perform personal.planlegg_paaminnelser(planlegg_alle_paaminnelser.fagmiljo, b);
  end loop;
end;
$function$;

CREATE OR REPLACE FUNCTION personal.planlegg_paaminnelser(fagmiljo uuid, bruker uuid, dato date DEFAULT NULL::date)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform personal.las_paaminnelser(planlegg_paaminnelser.fagmiljo, planlegg_paaminnelser.bruker, planlegg_paaminnelser.dato is null);
  perform intern.erstatt_enhetsvarsler(
    'kalender',
    personal.paaminnelsesprefiks(planlegg_paaminnelser.fagmiljo, planlegg_paaminnelser.bruker, planlegg_paaminnelser.dato),
    personal.paaminnelsesvarsler(planlegg_paaminnelser.fagmiljo, planlegg_paaminnelser.bruker, planlegg_paaminnelser.dato)
  );
end;
$function$;

CREATE OR REPLACE FUNCTION personal.publisert_til(fagmiljo uuid)
 RETURNS date
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select v.publisert_til from personal.vaktplaner v where v.fagmiljo_id = publisert_til.fagmiljo
$function$;

CREATE OR REPLACE FUNCTION personal.rad_i(bilde jsonb, id text)
 RETURNS jsonb
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$
  select e from jsonb_array_elements(case when jsonb_typeof(bilde) = 'array' then bilde else '[]'::jsonb end) e where e ->> 'id' = rad_i.id limit 1
$function$;

CREATE OR REPLACE FUNCTION personal.radens_dager(e jsonb, OUT fra date, OUT til date)
 RETURNS record
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$
  select coalesce((e ->> 'gyldig_fra')::date, (e ->> 'start')::date),
    case when jsonb_typeof(e -> 'regel') = 'object' then coalesce((e ->> 'slutt')::date, date '2099-12-31')
      else (e ->> 'start')::date + ((e ->> 'dager')::integer - 1) end
$function$;

CREATE OR REPLACE FUNCTION personal.radinnhold(e jsonb)
 RETURNS jsonb
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$
  select case when e is null then null else
    (e - array['revisjon', 'endret_kl', 'grense']) || jsonb_build_object(
      'kategori', e -> 'kategori' ->> 'nokkel',
      -- Et objekt `{id, som?}`, eller JSON null (ingen eier, kontoen er slettet).
      'eier', case when jsonb_typeof(e -> 'eier') = 'object' then (e -> 'eier') - 'navn' end,
      'opprettet_av', e -> 'opprettet_av' ->> 'id',
      'unntak', coalesce((
        select jsonb_agg(u || jsonb_build_object('kategori', u -> 'kategori' ->> 'nokkel') order by u ->> 'dato')
        from jsonb_array_elements(coalesce(e -> 'unntak', '[]'::jsonb)) u), '[]'::jsonb))
  end
$function$;

CREATE OR REPLACE FUNCTION personal.reell_rolle(fagmiljo uuid, bruker uuid)
 RETURNS text
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select case
    when not intern.funksjon_tilgjengelig('personal', reell_rolle.fagmiljo, reell_rolle.bruker) then null
    when reell_rolle.fagmiljo in (select intern.administrerte_fagmiljoer(reell_rolle.bruker)) then 'localAdmin'
    when personal.er_vaktplanansvarlig(reell_rolle.fagmiljo, reell_rolle.bruker) then 'planner'
    else 'reader'
  end
$function$;

CREATE OR REPLACE FUNCTION personal.regelsett(o personal.oppsett)
 RETURNS jsonb
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$
  select o.regler || jsonb_build_object('version', o.versjon, 'effectiveFrom', o.gjelder_fra)
$function$;

CREATE OR REPLACE FUNCTION personal.regler_for(fagmiljo uuid, dato date)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
begin
  return (personal.oppsett_for(regler_for.fagmiljo, regler_for.dato)).regler;
end;
$function$;

CREATE OR REPLACE FUNCTION personal.reserver_vakter(foresporsel uuid, vakter uuid[])
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  insert into personal.vaktforesporsel_vakter (oppforing_id, foresporsel_id)
  select x, reserver_vakter.foresporsel from unnest(vakter) x where x is not null;
  perform personal.avslutt_vaktforesporsler(array(
    select f.id from personal.vaktforesporsler f
    where f.tilstand = 'aktiv' and f.varsles_kl is not null and f.motpart_oppforing_id = any (vakter) and f.id <> reserver_vakter.foresporsel
    order by f.opprettet_kl, f.id
  ), 'bortfalt');
end;
$function$;

CREATE OR REPLACE FUNCTION personal.ring_foresporsler(fagmiljo uuid, medarbeidere uuid[])
 RETURNS void
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
  insert into public.personal_foresporselklokker as k (medarbeider_id, fagmiljo_id)
  select distinct m, ring_foresporsler.fagmiljo from unnest(ring_foresporsler.medarbeidere) m where m is not null
  order by 1
  on conflict (medarbeider_id) do update set siste_endring = now()
  where k.xmin <> pg_current_xact_id()::xid
$function$;

CREATE OR REPLACE FUNCTION personal.ring_fritak_ved_slutt()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
$function$;

CREATE OR REPLACE FUNCTION personal.ring_klokker(fagmiljoer uuid[], maneder date[], slag text DEFAULT 'kalender'::text)
 RETURNS void
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
  insert into public.personal_klokker as k (fagmiljo_id, maned, slag)
  select distinct x.f, date_trunc('month', x.m)::date, ring_klokker.slag
  from unnest(coalesce(ring_klokker.fagmiljoer, '{}'::uuid[]), coalesce(ring_klokker.maneder, '{}'::date[])) x (f, m)
  where x.f is not null
  order by 1, 2 nulls first
  on conflict on constraint personal_klokker_omfang do update
  set siste_endring = now()
  where k.xmin <> pg_current_xact_id()::xid
$function$;

CREATE OR REPLACE FUNCTION personal.rolle(fagmiljo uuid, bruker uuid)
 RETURNS text
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select case
    when r.reell is null then null
    when v.rolle is not null and personal.rolle_rang(v.rolle) < personal.rolle_rang(r.reell) then v.rolle
    else r.reell
  end
  from (select personal.reell_rolle(rolle.fagmiljo, rolle.bruker) as reell) r
  left join personal.vis_som v
    on v.bruker_id = rolle.bruker and v.fagmiljo_id = rolle.fagmiljo
    and exists (select 1 from public.fagmiljoer f where f.id = rolle.fagmiljo and f.testmiljo)
$function$;

CREATE OR REPLACE FUNCTION personal.rolle_rang(rolle text)
 RETURNS integer
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$
  select case rolle when 'reader' then 1 when 'planner' then 2 when 'localAdmin' then 3 end
$function$;

CREATE OR REPLACE FUNCTION personal.rot_json(rot uuid, med_navn boolean DEFAULT true)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select coalesce(jsonb_agg(personal.aktivitetsserie_json(s, rot_json.med_navn) order by coalesce(s.gyldig_fra, s.start), s.id), '[]'::jsonb)
  from personal.aktivitetsserier s where s.rot = rot_json.rot
$function$;

CREATE OR REPLACE FUNCTION personal.rot_json_for(rot uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select coalesce(jsonb_agg(personal.aktivitetsserie_for(s) order by coalesce(s.gyldig_fra, s.start), s.id), '[]'::jsonb)
  from personal.aktivitetsserier s
  where s.rot = rot_json_for.rot
    and (personal.aktivitetsmyndighet(s.omfang_type, s.fagmiljo_id, s.gruppe_id, personal.eierident(s.eier, s.eier_som), (select auth.uid()))).administrere
$function$;

CREATE OR REPLACE FUNCTION personal.rydd_aktiviteter(grense date, logg_grense timestamp with time zone)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  f record;
begin
  -- 1. En forekomst flyttet fra før grensen til en dato den fortsatt har innenfor
  --    perioden, står for seg selv (den samme identiteten); en flyttet fra
  --    grensen eller senere til en dato som er utløpt, slettes uten å komme
  --    tilbake på den opprinnelige datoen.
  for f in
    select x as serie, u.dato, u.dato < rydd_aktiviteter.grense - (x.dager - 1) as for_grensen
    from personal.aktivitetsunntak u
    join personal.aktivitetsserier x on x.id = u.serie_id
    where u.art = 'endret' and x.opprinnelig is null
      and ((u.dato < rydd_aktiviteter.grense - (x.dager - 1) and u.ny_dato + (u.dager - 1) >= rydd_aktiviteter.grense)
        or (u.dato >= rydd_aktiviteter.grense - (x.dager - 1) and u.ny_dato + (u.dager - 1) < rydd_aktiviteter.grense))
  loop
    if f.for_grensen then
      perform personal.los_forekomst(f.serie, f.dato, (f.serie).eier);
    else
      update personal.aktivitetsunntak x
      set art = 'utlost', ny_dato = null, dager = null, fra_min = null, til_min = null, kategori_id = null, tittel = null, beskrivelse = null, malgruppe = null
      where x.serie_id = (f.serie).id and x.dato = f.dato;
    end if;
  end loop;
  -- 2. Enkeltaktiviteter (også utløste forekomster) som er slutt før grensen.
  delete from personal.aktivitetsserier s
  where s.regel is null and s.start + (s.dager - 1) < rydd_aktiviteter.grense;
  -- 3. Serier uten forekomster som når grensen (også ferdige etter antall).
  delete from personal.aktivitetsserier s
  where s.regel is not null and coalesce(s.gyldig_fra, s.start) < rydd_aktiviteter.grense
    and personal.forste_aktivitetsdato(s, rydd_aktiviteter.grense - (s.dager - 1)) is null;
  -- 4. Seriene som fortsetter, begynner ved grensen (en forekomst over flere
  --    dager som når grensen, står), og unntakene før faller bort, så de
  --    tidligere forekomstene aldri regnes ut på nytt.
  delete from personal.aktivitetsunntak u
  using personal.aktivitetsserier s
  where s.id = u.serie_id and u.dato < rydd_aktiviteter.grense - (s.dager - 1);
  update personal.aktivitetsserier s
  set gyldig_fra = rydd_aktiviteter.grense - (s.dager - 1)
  where s.regel is not null and coalesce(s.gyldig_fra, s.start) < rydd_aktiviteter.grense - (s.dager - 1);
  -- Loggen er uforanderlig for alle andre.
  perform set_config('personal.rydder_aktiviteter', 'ja', true);
  delete from personal.aktivitetslogg l where l.tid < rydd_aktiviteter.logg_grense;
  perform set_config('personal.rydder_aktiviteter', '', true);
  -- 5. Røttene uten rader og logg.
  delete from personal.aktivitetsrotter r
  where not exists (select 1 from personal.aktivitetsserier s where s.rot = r.rot)
    and not exists (select 1 from personal.aktivitetslogg l where l.rot = r.rot);
end;
$function$;

CREATE OR REPLACE FUNCTION personal.rydd_ferievurderinger(fagmiljo uuid, medarbeider uuid, dato date)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
$function$;

CREATE OR REPLACE FUNCTION personal.rydd_kladd()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
$function$;

CREATE OR REPLACE FUNCTION personal.rydd_statusserier(grense date, logg_grense timestamp with time zone DEFAULT NULL::timestamp with time zone)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  antall integer;
begin
  perform 1 from personal.statusserier s order by s.id for no key update;
  delete from personal.statusseriedeler d where d.til is not null and d.til < grense;
  delete from personal.statusserieunntak u where u.dato < grense;
  with borte as (
    delete from personal.statusseriehistorikk h where h.kl < coalesce(logg_grense, grense::timestamptz) returning h.serie_id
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
$function$;

CREATE OR REPLACE FUNCTION personal.rydd_uttrykkelige_perioder()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  delete from personal.uttrykkelige_perioder u
  where u.medarbeider_id = old.medarbeider_id and u.status_id = old.status_id and old.dato between u.fra and u.til
    and not personal.uttrykkelig_har_dager(u.medarbeider_id, u.status_id, u.fra, u.til);
  return null;
end;
$function$;

CREATE OR REPLACE FUNCTION personal.samme_innhold(c personal.kladdceller, o personal.oppforinger)
 RETURNS boolean
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$
  select case when c.status_id is null or o.id is null then c.status_id is null and o.id is null
    else (c.status_id, c.fra_min, c.til_min, c.merknad, c.laast) is not distinct from (o.status_id, o.fra_min, o.til_min, o.merknad, o.laast) end
$function$;

CREATE OR REPLACE FUNCTION personal.segment_fra(s personal.aktivitetsserier, fra date)
 RETURNS personal.aktivitetsserier
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  x personal.aktivitetsserier;
  forste personal.aktivitetsserier;
  passert boolean := false;
begin
  for x in
    select * from personal.aktivitetsserier y
    where y.rot = s.rot and y.opprinnelig is null
    order by coalesce(y.gyldig_fra, y.start)
    for update
  loop
    if (personal.aktivitetsmyndighet(x.omfang_type, x.fagmiljo_id, x.gruppe_id, personal.eierident(x.eier, x.eier_som), (select auth.uid()))).administrere is not true then
      exit when passert;
      forste := null;
      continue;
    end if;
    if forste.id is null and personal.forste_aktivitetsdato(x, segment_fra.fra) is not null then
      forste := x;
    end if;
    passert := passert or x.id = s.id;
    if passert and forste.id is not null then
      return forste;
    end if;
  end loop;
  return null;
end;
$function$;

CREATE OR REPLACE FUNCTION personal.senere_segmenter(s personal.aktivitetsserier)
 RETURNS SETOF personal.aktivitetsserier
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select * from personal.aktivitetsserier y
  where y.rot = s.rot and y.id <> s.id and y.opprinnelig is null and coalesce(y.gyldig_fra, y.start) > coalesce(s.gyldig_fra, s.start)
    and coalesce(y.gyldig_fra, y.start) < coalesce(personal.myndighetsgrense(s), date '9999-12-31')
  order by coalesce(y.gyldig_fra, y.start)
  for update
$function$;

CREATE OR REPLACE FUNCTION personal.serie_kan_ikke_endre(m personal.medarbeidere, o personal.oppforinger, samme boolean, fra_min smallint, til_min smallint, merknad text, meg uuid, i_dag date)
 RETURNS text
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
$function$;

CREATE OR REPLACE FUNCTION personal.serie_maal(serie uuid, fra date, til date)
 RETURNS TABLE(dato date, status_id text, fra_min smallint, til_min smallint, merknad text)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select t.* from personal.seriedatoer(serie_maal.serie, serie_maal.fra, serie_maal.til) t
  where not exists (select 1 from personal.statusserieunntak u where u.serie_id = serie_maal.serie and u.dato = t.dato)
$function$;

CREATE OR REPLACE FUNCTION personal.seriebilder(fagmiljo uuid, medarbeider uuid, fra_kl timestamp with time zone, til_kl timestamp with time zone)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  with skjult as materialized (
    select distinct s.id
    from personal.skjulte_ferieavslag(seriebilder.fagmiljo) a
    join personal.statusserier s on s.fagmiljo_id = seriebilder.fagmiljo and s.medarbeider_id = a.medarbeider_id
    join personal.statusseriehistorikk h on h.serie_id = s.id and h.kl <= a.kl
    where (seriebilder.medarbeider is null or a.medarbeider_id = seriebilder.medarbeider)
      and exists (
        select 1 from jsonb_array_elements(h.deler) d
        where d ->> 'status' = a.status
          and (d ->> 'fra')::date <= a.dato
          and coalesce((d ->> 'til')::date, 'infinity'::date) >= a.dato
      )
  ),
  tilbake as materialized (
    select h.serie_id, h.dato, h.kl as til_kl, (
        select max(u.kl) from personal.statusseriehistorikk u
        where u.serie_id = h.serie_id and u.hendelse = 'unntak' and u.dato = h.dato and u.kl < h.kl
      ) as fra_kl
    from personal.endringer t
    join personal.statusserier s on s.fagmiljo_id = t.fagmiljo_id and s.medarbeider_id = t.medarbeider_id
    join personal.statusseriehistorikk h on h.serie_id = s.id and h.hendelse = 'gjenopprettet' and h.dato = t.dato and h.kl = t.kl
    where t.fagmiljo_id = seriebilder.fagmiljo and t.gir_tilbake is not null
      and (seriebilder.medarbeider is null or t.medarbeider_id = seriebilder.medarbeider)
      and not personal.er_ferieansvarlig(seriebilder.fagmiljo, (select auth.uid()))
  )
  select coalesce((
    select jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
      'serie', s.id,
      'medarbeider', s.medarbeider_id,
      'kl', h.kl,
      'hendelse', h.hendelse,
      'dato', h.dato,
      'deler', case when seriebilder.medarbeider is not null and h.hendelse <> 'utvidelse' then h.deler end,
      'unntak', case when seriebilder.medarbeider is not null and h.hendelse <> 'utvidelse' then (
        select coalesce(jsonb_agg(jsonb_build_object('dato', u -> 'dato', 'art', u -> 'art') order by u ->> 'dato'), '[]'::jsonb)
        from jsonb_array_elements(h.unntak) u
        where not exists (
          select 1 from tilbake b
          where b.serie_id = s.id and b.dato = (u ->> 'dato')::date and h.kl >= b.fra_kl and h.kl < b.til_kl)
      ) end
    )) order by h.kl, h.revisjon)
    from personal.statusserier s
    join personal.statusseriehistorikk h on h.serie_id = s.id
    where s.fagmiljo_id = seriebilder.fagmiljo
      and (seriebilder.medarbeider is null or s.medarbeider_id = seriebilder.medarbeider)
      and (seriebilder.fra_kl is null or h.kl >= seriebilder.fra_kl)
      and (seriebilder.til_kl is null or h.kl < seriebilder.til_kl)
      and s.id not in (select x.id from skjult x)
      and not exists (
        select 1 from tilbake b
        where b.serie_id = s.id and b.dato = h.dato
          and ((h.hendelse = 'gjenopprettet' and h.kl = b.til_kl) or (h.hendelse = 'unntak' and h.kl = b.fra_kl)))
  ), '[]'::jsonb)
$function$;

CREATE OR REPLACE FUNCTION personal.seriedato_hoppes_over(serie uuid, fagmiljo uuid, dato date)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  r jsonb;
begin
  select d.regel into r from personal.statusseriedeler d
  where d.serie_id = seriedato_hoppes_over.serie and d.fra <= seriedato_hoppes_over.dato
    and (d.til is null or d.til >= seriedato_hoppes_over.dato)
  order by d.fra desc
  limit 1;
  return r is not null
    and personal.hoppes_over(personal.regler_for(seriedato_hoppes_over.fagmiljo, seriedato_hoppes_over.dato), r, seriedato_hoppes_over.dato);
end;
$function$;

CREATE OR REPLACE FUNCTION personal.seriedatoer(serie uuid, fra date, til date)
 RETURNS TABLE(dato date, status_id text, fra_min smallint, til_min smallint, merknad text)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select g.d, d.status_id, d.fra_min, d.til_min, d.merknad
  from personal.statusseriedeler d
  cross join lateral personal.gjentakelse_datoer(
    d.anker, d.regel, greatest(seriedatoer.fra, d.fra), least(seriedatoer.til, coalesce(d.til, seriedatoer.til))) g(d)
  where d.serie_id = seriedatoer.serie
    and greatest(seriedatoer.fra, d.fra) <= least(seriedatoer.til, coalesce(d.til, seriedatoer.til))
$function$;

CREATE OR REPLACE FUNCTION personal.seriedekning(fagmiljo uuid)
 RETURNS date
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select case when personal.serier_i_drift(seriedekning.fagmiljo) then (
    select min(s.materialisert_til) from personal.statusserier s
    where s.fagmiljo_id = seriedekning.fagmiljo and (s.siste is null or s.siste > s.materialisert_til)
  ) end
$function$;

CREATE OR REPLACE FUNCTION personal.seriedel_json(d personal.statusseriedeler)
 RETURNS jsonb
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$
  select jsonb_strip_nulls(jsonb_build_object(
    'fra', d.fra,
    'til', d.til,
    'anker', d.anker,
    'status', d.status_id,
    'tid', case when d.fra_min is not null then jsonb_build_object('start', d.fra_min, 'end', d.til_min) end,
    'merknad', d.merknad,
    'regel', d.regel
  ))
$function$;

CREATE OR REPLACE FUNCTION personal.seriedeler_json(serie uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select coalesce(jsonb_agg(personal.seriedel_json(d) order by d.fra), '[]'::jsonb)
  from personal.statusseriedeler d
  where d.serie_id = seriedeler_json.serie
$function$;

CREATE OR REPLACE FUNCTION personal.seriedelfeil(fagmiljo uuid, d jsonb, med_regler boolean)
 RETURNS text
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
$function$;

CREATE OR REPLACE FUNCTION personal.seriegrunnlag(fagmiljo uuid, til date)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select case when personal.serier_i_drift(seriegrunnlag.fagmiljo)
    then jsonb_build_object('seriedekning', least(personal.seriedekning(seriegrunnlag.fagmiljo), seriegrunnlag.til))
    else '{}'::jsonb end
$function$;

CREATE OR REPLACE FUNCTION personal.seriehorisont(fagmiljo uuid)
 RETURNS date
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select personal.i_dag(seriehorisont.fagmiljo) + 366
$function$;

CREATE OR REPLACE FUNCTION personal.seriens_siste(serie uuid)
 RETURNS date
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
$function$;

CREATE OR REPLACE FUNCTION personal.serier_i_drift(fagmiljo uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select intern.funksjonstilstand('personal', serier_i_drift.fagmiljo) <> 'av'
    and intern.funksjonstilstand('personal-gjentakelser', serier_i_drift.fagmiljo) <> 'av'
$function$;

CREATE OR REPLACE FUNCTION personal.serierevisjon(serie uuid)
 RETURNS bigint
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select s.ryddet + (select count(*) from personal.statusseriehistorikk h where h.serie_id = s.id)
  from personal.statusserier s where s.id = serierevisjon.serie
$function$;

CREATE OR REPLACE FUNCTION personal.serieunntak_i_kalenderen()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
$function$;

CREATE OR REPLACE FUNCTION personal.sett_med(sett jsonb, nye jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 IMMUTABLE
 SET search_path TO ''
AS $function$
begin
  return (
    select coalesce(jsonb_agg(s.x order by s.x), '[]'::jsonb)
    from (select distinct e.x from jsonb_array_elements_text(sett_med.sett || sett_med.nye) e (x)) s
  );
end;
$function$;

CREATE OR REPLACE FUNCTION personal.sett_sammen_deler(gamle personal.statusseriedeler[], nye personal.statusseriedeler[], i_dag date)
 RETURNS personal.statusseriedeler[]
 LANGUAGE plpgsql
 IMMUTABLE
 SET search_path TO ''
AS $function$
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
$function$;

CREATE OR REPLACE FUNCTION personal.sett_seriedeler(s personal.statusserier, nye personal.statusseriedeler[], forventet bigint, unntak jsonb, utelat date[], kilde jsonb, meg uuid)
 RETURNS personal.statusserier
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
$function$;

CREATE OR REPLACE FUNCTION personal.sett_som(regler jsonb, ny text, status text)
 RETURNS text
 LANGUAGE plpgsql
 IMMUTABLE
 SET search_path TO ''
AS $function$
begin
  return case when personal.oppgavenavn(regler, ny) is not null
    then coalesce(personal.statusdef(regler, status) ->> 'variantOf', status) else status end;
end;
$function$;

CREATE OR REPLACE FUNCTION personal.sikre_kategorier(fagmiljo uuid)
 RETURNS void
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
  insert into personal.aktivitetskategorier (omfang_type, fagmiljo_id, nokkel, navn, ikon, rekkefolge)
  select 'fagmiljo', sikre_kategorier.fagmiljo, k ->> 'nokkel', k ->> 'navn', k ->> 'ikon', n
  from jsonb_array_elements(personal.standardkategorier()) with ordinality e (k, n)
  where not exists (
    select 1 from personal.aktivitetskategorier a
    where a.omfang_type = 'fagmiljo' and a.fagmiljo_id = sikre_kategorier.fagmiljo
  )
  on conflict do nothing
$function$;

CREATE OR REPLACE FUNCTION personal.simulert_medarbeider(fagmiljo uuid, bruker uuid)
 RETURNS uuid
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select v.medarbeider_id
  from personal.vis_som v
  join public.fagmiljoer f on f.id = v.fagmiljo_id and f.testmiljo
  where v.bruker_id = simulert_medarbeider.bruker and v.fagmiljo_id = simulert_medarbeider.fagmiljo
$function$;

CREATE OR REPLACE FUNCTION personal.skjulte_ferieavslag(fagmiljo uuid)
 RETURNS TABLE(oppforing_id uuid, medarbeider_id uuid, dato date, status text, kl timestamp with time zone)
 LANGUAGE sql
 STABLE
AS $function$
  with recursive feriestatuser as (
    select distinct v.status
    from personal.oppsett o
    cross join lateral (
      values (o.regler -> 'vacation' ->> 'wishStatus'), (o.regler -> 'vacation' ->> 'vacationStatus')
      union all
      -- I spørringen, ikke gjennom personal.ferie_statuser: funksjonen legges da fortsatt rett inn i
      -- personal.synlige_endringer, som leser endringsloggen gjennom indeksene.
      select jsonb_array_elements_text(case when jsonb_typeof(o.regler -> 'vacation' -> 'approvalStatuses') = 'array' then o.regler -> 'vacation' -> 'approvalStatuses' else '[]'::jsonb end)
    ) v (status)
    where o.fagmiljo_id = skjulte_ferieavslag.fagmiljo and o.regler ? 'vacation' and v.status is not null
  ),
  kjede as (
    select a.oppforing_id, a.medarbeider_id, a.dato, a.foer ->> 'status' as status, a.kl
    from personal.endringer a
    where a.fagmiljo_id = skjulte_ferieavslag.fagmiljo and a.opphav = 'ferieavslag'
      and not personal.er_ferieansvarlig(skjulte_ferieavslag.fagmiljo, (select auth.uid()))
    union
    select forrige.oppforing_id, k.medarbeider_id, k.dato, o.foer ->> 'status', k.kl
    from kjede k
    join personal.endringer o
      on o.fagmiljo_id = skjulte_ferieavslag.fagmiljo and o.medarbeider_id = k.medarbeider_id and o.dato = k.dato
     and o.oppforing_id = k.oppforing_id
     and o.foer ->> 'status' <> o.etter ->> 'status'
     and o.foer ->> 'status' in (select f.status from feriestatuser f)
    cross join lateral (
      select p.oppforing_id from personal.endringer p
      where p.fagmiljo_id = o.fagmiljo_id and p.medarbeider_id = o.medarbeider_id and p.dato = o.dato
        and p.id < o.id and p.etter ->> 'status' = o.foer ->> 'status'
      order by p.id desc limit 1
    ) forrige
  )
  select k.oppforing_id, k.medarbeider_id, k.dato, k.status, k.kl from kjede k
$function$;

CREATE OR REPLACE FUNCTION personal.skriv_aktivitetsrader(fagmiljo uuid, rot uuid, bilde jsonb, rader text[])
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  meg constant uuid := (select auth.uid());
  r text;
  a jsonb;
begin
  delete from personal.aktivitetsserier y where y.id = any (skriv_aktivitetsrader.rader::uuid[]);
  foreach r in array skriv_aktivitetsrader.rader loop
    a := personal.rad_i(skriv_aktivitetsrader.bilde, r);
    continue when a is null;
    insert into personal.aktivitetsserier (id, rot, omfang_type, fagmiljo_id, kategori_id, tittel, beskrivelse, start, gyldig_fra, slutt,
      dager, fra_min, til_min, regel, malgruppe, eier, eier_som, opprettet_av, opprettet_kl, endret_av, endret_kl, opprinnelig)
    values (r::uuid, skriv_aktivitetsrader.rot, 'fagmiljo', skriv_aktivitetsrader.fagmiljo,
      personal.kategori_id(skriv_aktivitetsrader.fagmiljo, a -> 'kategori' ->> 'nokkel'), a ->> 'tittel', a ->> 'beskrivelse',
      (a ->> 'start')::date, (a ->> 'gyldig_fra')::date, (a ->> 'slutt')::date, (a ->> 'dager')::smallint, (a ->> 'fra')::smallint, (a ->> 'til')::smallint,
      case when jsonb_typeof(a -> 'regel') = 'object' then a -> 'regel' end, a -> 'malgruppe',
      (a -> 'eier' ->> 'id')::uuid, (a -> 'eier' ->> 'som')::uuid, (a -> 'opprettet_av' ->> 'id')::uuid, coalesce((a ->> 'opprettet_kl')::timestamptz, now()),
      meg, now(), (a ->> 'opprinnelig')::date);
    perform personal.skriv_aktivitetsunntak(skriv_aktivitetsrader.fagmiljo, r::uuid, a -> 'unntak');
  end loop;
end;
$function$;

CREATE OR REPLACE FUNCTION personal.skriv_aktivitetsunntak(fagmiljo uuid, serie uuid, unntak jsonb)
 RETURNS void
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
  insert into personal.aktivitetsunntak (serie_id, dato, art, ny_dato, dager, fra_min, til_min, kategori_id, tittel, beskrivelse, malgruppe)
  select skriv_aktivitetsunntak.serie, (u ->> 'dato')::date, u ->> 'art', (u ->> 'ny_dato')::date, (u ->> 'dager')::smallint, (u ->> 'fra')::smallint, (u ->> 'til')::smallint,
    case when jsonb_typeof(u -> 'kategori') = 'object' then personal.kategori_id(skriv_aktivitetsunntak.fagmiljo, u -> 'kategori' ->> 'nokkel') end,
    u ->> 'tittel', u ->> 'beskrivelse', case when jsonb_typeof(u -> 'malgruppe') = 'object' then u -> 'malgruppe' end
  from jsonb_array_elements(case when jsonb_typeof(skriv_aktivitetsunntak.unntak) = 'array' then skriv_aktivitetsunntak.unntak else '[]'::jsonb end) u
$function$;

CREATE OR REPLACE FUNCTION personal.skriv_kalender_internt(fagmiljo uuid, endringer jsonb)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  p record;
begin
  if coalesce(jsonb_array_length(endringer), 0) = 0 then
    return;
  end if;
  perform personal.krev_ulike_endringer(endringer);
  perform personal.las_oppsett(skriv_kalender_internt.fagmiljo);
  perform personal.las_dag(skriv_kalender_internt.fagmiljo, s.d)
  from (select distinct (x ->> 'dato')::date as d from jsonb_array_elements(endringer) x order by 1) s;
  -- #1155: kladden røres ikke. En kladdcelle som ikke lenger kan legges over dagen, står i kladden
  -- og er i konflikt (`personal.i_konflikt` regner det ut ved lesing og publisering), som når
  -- medarbeideren selv endrer dagen (K-KLA-2). Den som vedtar ferien, ser ikke nødvendigvis kladden.
  perform personal.skriv_kalender_rader(skriv_kalender_internt.fagmiljo, endringer);
  -- #1145: det flyten gir tilbake, hører til gjentakelsen det ble tatt ut av. Før normaliseringen,
  -- som ellers lager en ny periode av de løse registreringene.
  perform personal.knytt_til_gjentakelser(skriv_kalender_internt.fagmiljo, endringer);
  for p in
    select (x ->> 'medarbeider')::uuid as medarbeider, min((x ->> 'dato')::date) as fra, max((x ->> 'dato')::date) as til
    from jsonb_array_elements(endringer) x
    group by 1
    order by 1
  loop
    perform personal.normaliser_perioder_kjerne(skriv_kalender_internt.fagmiljo, p.medarbeider, p.fra, p.til);
  end loop;
end;
$function$;

CREATE OR REPLACE FUNCTION personal.skriv_kalender_rader(fagmiljo uuid, endringer jsonb)
 RETURNS uuid[]
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  e jsonb;
  nr integer;
  m personal.medarbeidere;
  dag date;
  ny_status text;
  gammel personal.oppforinger;
  ny_merknad text;
  brudd text[];
  ny_id uuid;
  ider uuid[] := '{}';
  feil text;
begin
  -- Publisert omfang står til transaksjonen er ferdig (en publisering eller
  -- tilbaketrekking venter, `personal.kontroller_publisert` leser det).
  perform 1 from personal.vaktplaner v where v.fagmiljo_id = skriv_kalender_rader.fagmiljo for share;
  for e, nr in select x, n from jsonb_array_elements(endringer) with ordinality y (x, n) loop
    ny_status := e ->> 'status';
    continue when ny_status is null;
    select * into m from personal.medarbeidere x where x.id = (e ->> 'medarbeider')::uuid and x.fagmiljo_id = skriv_kalender_rader.fagmiljo;
    dag := (e ->> 'dato')::date;
    gammel := personal.endringens_rad(m.id, dag, e);
    brudd := personal.statusbrudd(m, dag, ny_status, personal.gyldig_tid(e -> 'tid'), e ->> 'merknad',
      gammel.status_id is not distinct from ny_status, endringer);
    if cardinality(brudd) > 0 then
      raise exception '%', array_to_string(brudd, ' ')
        using errcode = '22023', detail = jsonb_build_object('endring', nr, 'medarbeider', m.id, 'dato', dag)::text;
    end if;
  end loop;

  -- Det som fjernes, før det som legges inn, så en ny registrering ikke
  -- prøves mot en som går ut i samme endring.
  for e, nr in
    select x, n from jsonb_array_elements(endringer) with ordinality y (x, n)
    order by (x ->> 'dato')::date, (x ->> 'medarbeider')::uuid, (x ->> 'status') is not null, n
  loop
    dag := (e ->> 'dato')::date;
    ny_status := e ->> 'status';
    select * into m from personal.medarbeidere x where x.id = (e ->> 'medarbeider')::uuid and x.fagmiljo_id = skriv_kalender_rader.fagmiljo;
    gammel := personal.endringens_rad(m.id, dag, e);
    -- Celleformen (uten `oppforing`) gjelder hele dagen: det som ellers står der, fjernes.
    if not e ? 'oppforing' then
      delete from personal.oppforinger o where o.medarbeider_id = m.id and o.dato = dag and o.id is distinct from gammel.id;
    end if;
    if ny_status is null then
      delete from personal.oppforinger o where o.id = gammel.id;
      continue;
    end if;
    ny_merknad := personal.merknad(e ->> 'merknad');
    if gammel.id is null then
      -- #1109 (A3-01): en ny registrering av en status som kan stå flere ganger samme dag (Møte), lik en som
      -- alt står der, er den samme lagringen sendt på nytt (dobbeltklikk, nytt forsøk etter et tapt svar). Den
      -- gjentas ikke, og svaret er registreringen som står.
      ny_id := null;
      if e ? 'oppforing' and personal.kan_kombineres(personal.regler_for(m.fagmiljo_id, dag), ny_status, ny_status) then
        select o.id into ny_id from personal.oppforinger o
        where o.medarbeider_id = m.id and o.dato = dag and o.status_id = ny_status and o.aktivitet_rot is null
          and o.fra_min is not distinct from (e -> 'tid' ->> 'start')::smallint
          and o.til_min is not distinct from (e -> 'tid' ->> 'end')::smallint
          and o.merknad is not distinct from ny_merknad
          and o.laast = coalesce((e ->> 'laast')::boolean, false)
        order by o.id
        limit 1;
      end if;
      if ny_id is null then
        -- #1194: fritaket følger med den nye registreringen, så den er én rad i loggen.
        insert into personal.oppforinger (fagmiljo_id, medarbeider_id, dato, status_id, fra_min, til_min, merknad, laast, fritak, regelversjon)
        values (m.fagmiljo_id, m.id, dag, ny_status, (e -> 'tid' ->> 'start')::smallint, (e -> 'tid' ->> 'end')::smallint, ny_merknad,
          coalesce((e ->> 'laast')::boolean, false), coalesce((e -> 'fritak')::boolean, false), (personal.oppsett_for(m.fagmiljo_id, dag)).versjon)
        returning id into ny_id;
      end if;
    elsif gammel.status_id = ny_status then
      update personal.oppforinger o
      set fra_min = (e -> 'tid' ->> 'start')::smallint, til_min = (e -> 'tid' ->> 'end')::smallint, merknad = ny_merknad,
        laast = coalesce((e ->> 'laast')::boolean, gammel.laast)
      where o.id = gammel.id
      returning id into ny_id;
    else
      update personal.oppforinger o
      set id = gen_random_uuid(), status_id = ny_status,
        fra_min = (e -> 'tid' ->> 'start')::smallint, til_min = (e -> 'tid' ->> 'end')::smallint, merknad = ny_merknad,
        laast = coalesce((e ->> 'laast')::boolean, false), fritak = false, regelversjon = (personal.oppsett_for(m.fagmiljo_id, dag)).versjon
      where o.id = gammel.id
      returning id into ny_id;
    end if;
    if e ? 'fritak' then
      update personal.oppforinger o set fritak = (e -> 'fritak')::boolean
      where o.id = ny_id and o.fritak is distinct from (e -> 'fritak')::boolean;
    end if;
    ider[nr] := ny_id;
  end loop;

  -- Statusene samme dag kan kombineres (#1028), med en melding til endringen;
  -- utløseren `oppforinger_kombinasjoner` holder det samme for alle veier inn.
  for nr in select n from generate_subscripts(ider, 1) n where ider[n] is not null order by n loop
    feil := personal.kombinasjonsbrudd(ider[nr]);
    if feil is not null then
      raise exception '%', feil
        using errcode = '22023', detail = jsonb_build_object('endring', nr, 'medarbeider', (endringer -> (nr - 1)) ->> 'medarbeider', 'dato', (endringer -> (nr - 1)) ->> 'dato')::text;
    end if;
  end loop;
  return ider;
end;
$function$;

CREATE OR REPLACE FUNCTION personal.skriv_statusserie(s personal.statusserier, fra date, til date, utelat date[], utvidelse boolean, kilde jsonb, meg uuid, egne uuid[])
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  m personal.medarbeidere;
  t record;
  har boolean;
  o personal.oppforinger;
  i_dag date;
  grunn text;
  brudd text[];
  kildedato constant date := personal.som_dato(kilde ->> 'dato');
  -- Angre av opprettelsen: forekomsten på kildens dato gis tilbake som den
  -- vanlige registreringen den var, i stedet for å fjernes.
  frigi constant boolean := coalesce((kilde ->> 'frigi')::boolean, false);
  kilderad uuid := s.kilde;
  konflikter jsonb := '[]';
  nye integer := 0;
  periode boolean;
  regler jsonb;
  ny_merknad text;
  ny_fra smallint;
  ny_til smallint;
  ulik_tid boolean;
  ulik_merknad boolean;
  -- Valgene fra periodeendringen (`personal_endre_perioder`) for ulike klokkeslett og merknader samme dag.
  valg constant jsonb := coalesce(nullif(current_setting('personal.periodevalg', true), ''), '{}')::jsonb;
  -- En annen status samme dag som forekomsten ikke kan stå sammen med (#1028).
  annen text;
begin
  if fra > til then
    return 0;
  end if;
  select * into m from personal.medarbeidere x where x.id = s.medarbeider_id;
  i_dag := personal.i_dag(s.fagmiljo_id);
  perform 1 from personal.vaktplaner v where v.fagmiljo_id = s.fagmiljo_id for share;
  perform set_config('personal.serieoperasjon', 'ja', true);
  -- En serieperiode tar inn en registrering med den samme statusen (#860 A).
  regler := (personal.gjeldende_oppsett(s.fagmiljo_id)).regler;
  periode := personal.periodeform(s.id, regler) is not null;
  -- En serie laget fra en registrering begynner på den (#752): en regel som
  -- hopper over datoen (hver ukedag fra en lørdag, eller en fridag uten «Også
  -- på fridager», #1159), ville latt den stå utenfor serien, også når hele
  -- serien slettes.
  if kilde ? 'revisjon' and not frigi and kilderad is null
     and (not exists (select 1 from personal.serie_maal(s.id, kildedato, kildedato))
       or (not periode and personal.seriedato_hoppes_over(s.id, s.fagmiljo_id, kildedato))) then
    raise exception 'Gjentakelsen må ta med datoen den lages fra.' using errcode = '22023';
  end if;

  -- 1. Forekomstene serien har.
  for o in
    select * from personal.oppforinger o2
    where o2.serie = s.id and o2.dato between fra and til
    order by o2.dato
  loop
    select * into t from personal.serie_maal(s.id, o.dato, o.dato) x;
    -- En forekomst på en fridag gjentakelsen hopper over (#1159), hører ikke til serien lenger.
    har := found and (periode or not personal.seriedato_hoppes_over(s.id, s.fagmiljo_id, o.dato));
    continue when har
      and (t.status_id, t.fra_min, t.til_min, t.merknad) is not distinct from (o.status_id, o.fra_min, o.til_min, o.merknad);
    grunn := personal.serie_kan_ikke_endre(m, o, har and t.status_id = o.status_id, t.fra_min, t.til_min, t.merknad, meg, i_dag);
    if o.laast or (frigi and o.dato = kildedato) or grunn is not null then
      update personal.oppforinger x set serie = null where x.id = o.id;
      -- Serien husker raden den ga tilbake, så gjør om tar den igjen.
      if frigi and o.dato = kildedato then
        kilderad := o.id;
        update personal.statusserier x set kilde = o.id where x.id = s.id;
      end if;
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

  -- 2. De nye datoene. En avledet status fra en aktivitet regnes som en tom
  -- celle: den nye forekomsten overstyrer den, unntatt på en dato som er valgt
  -- bort (`utelat`).
  for t in select * from personal.serie_maal(s.id, fra, til) x order by x.dato loop
    continue when utvidelse and not personal.aktiv_paa(m, t.dato);
    continue when exists (select 1 from personal.oppforinger x where x.medarbeider_id = m.id and x.dato = t.dato and x.serie = s.id);
    -- En gjentakelse går bare på arbeidsdager til «Også på fridager» er valgt (#1159): fridagen hoppes over
    -- uten å være en konflikt, og unntaket viser hvorfor datoen mangler. En periode følger sine egne regler.
    if not periode and personal.seriedato_hoppes_over(s.id, s.fagmiljo_id, t.dato) then
      insert into personal.statusserieunntak (serie_id, dato, art, grunn) values (s.id, t.dato, 'hoppet_over', 'Dagen er en fridag.');
      nye := nye + 1;
      continue;
    end if;
    -- Registreringen dagen har med den samme statusen (en lik registrering serien kan ta inn), ellers en som
    -- ikke kan stå sammen med statusen; de andre står ved siden av forekomsten (#1028).
    o := null;
    select * into o from personal.oppforinger x
    where x.medarbeider_id = m.id and x.dato = t.dato and x.aktivitet_rot is null
      and (x.status_id = t.status_id or not personal.kan_kombineres(personal.regler_for(m.fagmiljo_id, t.dato), x.status_id, t.status_id))
    order by x.status_id = t.status_id desc,
      (x.fra_min, x.til_min, x.merknad) is not distinct from (t.fra_min, t.til_min, t.merknad) desc,
      x.serie is null desc, x.id
    limit 1;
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
      -- En serieperiode legges over en registrering med den samme statusen som
      -- står for seg eller i en annen serieperiode (#860 A og tillegg 2,
      -- `overlappsinnhold` i perioder.ts): hver dag beholder sin egen merknad,
      -- og en opplysning gjelder når bare den ene har den. To ulike klokkeslett
      -- eller to ulike merknader er en konflikt brukeren må velge i
      -- (`valg.tid`, `valg.merknad`). Normaliseringen slår periodene sammen etterpå. En status som kan stå
      -- flere ganger samme dag (Møte, #1028), slås ikke sammen, men legges ved siden av (som `planleggPeriode`).
      if periode and not utvidelse and o.status_id = t.status_id and not o.laast
         and not personal.kan_kombineres(personal.regler_for(m.fagmiljo_id, t.dato), o.status_id, t.status_id)
         and (o.serie is null or personal.periodeform(o.serie, regler) = o.status_id)
         and not t.dato = any (coalesce(utelat, '{}')) then
        ulik_tid := o.fra_min is not null and t.fra_min is not null and (o.fra_min, o.til_min) is distinct from (t.fra_min, t.til_min);
        ulik_merknad := nullif(btrim(o.merknad), '') is not null and nullif(btrim(t.merknad), '') is not null
          and btrim(o.merknad) <> btrim(t.merknad);
        if ulik_tid and coalesce(valg ->> 'tid', '') not in ('eksisterende', 'ny') then
          grunn := format('Dagen har alt %s med et annet klokkeslett (%s).',
            coalesce(personal.statusdef(personal.regler_for(m.fagmiljo_id, t.dato), o.status_id) ->> 'name', 'statusen'),
            lpad((o.fra_min / 60)::text, 2, '0') || ':' || lpad((o.fra_min % 60)::text, 2, '0') || '–'
              || lpad((o.til_min / 60)::text, 2, '0') || ':' || lpad((o.til_min % 60)::text, 2, '0'));
        elsif ulik_merknad and coalesce(valg ->> 'merknad', '') not in ('eksisterende', 'ny') then
          grunn := format('Dagen har alt %s med en annen merknad. Velg hvilken som skal gjelde.',
            coalesce(personal.statusdef(personal.regler_for(m.fagmiljo_id, t.dato), o.status_id) ->> 'name', 'statusen'));
        else
          if ulik_tid and valg ->> 'tid' = 'eksisterende' or t.fra_min is null then
            ny_fra := o.fra_min;
            ny_til := o.til_min;
          else
            ny_fra := t.fra_min;
            ny_til := t.til_min;
          end if;
          ny_merknad := case when ulik_merknad and valg ->> 'merknad' = 'eksisterende' then o.merknad
            else coalesce(nullif(btrim(t.merknad), ''), o.merknad) end;
          grunn := personal.serie_kan_ikke_endre(m, o, true, ny_fra, ny_til, ny_merknad, meg, i_dag);
          if grunn is null then
            update personal.oppforinger x
            set serie = s.id, fra_min = ny_fra, til_min = ny_til, merknad = ny_merknad
            where x.id = o.id;
            -- Angre av lagringen kan ikke fjerne en registrering som sto der fra før
            -- (`personal.etter_serieskriving`).
            perform set_config('personal.sammenslatt', 'ja', true);
            continue;
          end if;
        end if;
      elsif o.status_id = t.status_id and personal.kan_kombineres(personal.regler_for(m.fagmiljo_id, t.dato), o.status_id, t.status_id) then
        -- En status som kan stå flere ganger samme dag (Møte, #1028), kommer ved siden av den andre.
        o := null;
      else
        grunn := format('Dagen har alt en registrering (%s).',
          coalesce(personal.statusdef(personal.regler_for(m.fagmiljo_id, t.dato), o.status_id) ->> 'name', 'en annen status'));
      end if;
    end if;
    if o.id is null and grunn is null then
      select x.status_id into annen from personal.oppforinger x
      where x.medarbeider_id = m.id and x.dato = t.dato and x.aktivitet_rot is null
        and not personal.kan_kombineres(personal.regler_for(m.fagmiljo_id, t.dato), x.status_id, t.status_id)
      order by x.status_id
      limit 1;
      if annen is not null then
        grunn := format('Dagen har alt en registrering (%s).',
          coalesce(personal.statusdef(personal.regler_for(m.fagmiljo_id, t.dato), annen) ->> 'name', 'en annen status'));
      end if;
    end if;
    -- En dato brukeren har valgt bort («Behold som unntak»), eller som en gjenoppretting lar stå, med en status
    -- fra en felles aktivitet som forekomsten ikke kan stå sammen med: statusen fra aktiviteten står, og datoen
    -- blir et unntak (#1154). Ellers viker den for forekomsten som før.
    if o.id is null and grunn is null and t.dato = any (coalesce(utelat, '{}')) and exists (
      select 1 from personal.oppforinger x
      where x.medarbeider_id = m.id and x.dato = t.dato and x.aktivitet_rot is not null
        and not personal.kan_kombineres(personal.regler_for(m.fagmiljo_id, t.dato), x.status_id, t.status_id)
    ) then
      grunn := 'Dagen har en status fra en felles aktivitet.';
    end if;
    if o.id is null and grunn is null then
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
$function$;

CREATE OR REPLACE FUNCTION personal.som_bruker(bruker uuid)
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
begin
  if bruker is null then
    raise exception 'Brukeren mangler.' using errcode = '22023';
  end if;
  perform set_config('request.jwt.claims', jsonb_build_object('sub', bruker, 'role', 'authenticated')::text, true);
end;
$function$;

CREATE OR REPLACE FUNCTION personal.som_dato(tekst text)
 RETURNS date
 LANGUAGE plpgsql
 IMMUTABLE
 SET search_path TO ''
AS $function$
declare
  d date;
begin
  if tekst is null or tekst !~ '^\d{4}-\d{2}-\d{2}$' then
    return null;
  end if;
  d := tekst::date;
  return case when to_char(d, 'YYYY-MM-DD') = tekst and d between '2000-01-01' and '2099-12-31' then d end;
exception when others then
  return null;
end;
$function$;

CREATE OR REPLACE FUNCTION personal.spor_vaktforesporsel(f personal.vaktforesporsler, medarbeider uuid, svarfrist timestamp with time zone)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if svarfrist is null or svarfrist <= now() or svarfrist > f.sluttfrist then
    raise exception 'Svarfristen må være etter nå og senest ved sluttfristen.' using errcode = '22023';
  end if;
  if medarbeider = f.initiativtaker or not exists (
    select 1 from personal.medarbeidere m where m.id = spor_vaktforesporsel.medarbeider and m.fagmiljo_id = f.fagmiljo_id
  ) then
    raise exception 'Ukjent mottaker.' using errcode = '22023';
  end if;
  insert into personal.vaktforesporsel_mottakere (foresporsel_id, fagmiljo_id, medarbeider_id, svarfrist)
  values (f.id, f.fagmiljo_id, medarbeider, svarfrist);
  if f.art = 'overtakelse' then
    insert into personal.mottatte_vaktforesporsler (fagmiljo_id, medarbeider_id) values (f.fagmiljo_id, medarbeider);
  end if;
  update personal.vaktforesporsler x set vurderes_kl = null where x.id = f.id;
  perform personal.vaktforesporsel_varsle(f, 'ny', medarbeider);
  perform personal.ring_foresporsler(f.fagmiljo_id, array[medarbeider]);
end;
$function$;

CREATE OR REPLACE FUNCTION personal.standardkategorier()
 RETURNS jsonb
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$
  select '[
    {"nokkel": "mote", "navn": "Møter", "ikon": "kaffe"},
    {"nokkel": "sosialt", "navn": "Sosialt", "ikon": "heart"},
    {"nokkel": "paaminnelse", "navn": "Påminnelser", "ikon": "bell"},
    {"nokkel": "informasjon", "navn": "Informasjon", "ikon": "info2"}
  ]'::jsonb
$function$;

CREATE OR REPLACE FUNCTION personal.statusbrudd(m personal.medarbeidere, dag date, status text, tid_ok boolean, merknad text, samme boolean)
 RETURNS text[]
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select personal.statusbrudd(m, dag, status, tid_ok, merknad, samme, '[]'::jsonb)
$function$;

CREATE OR REPLACE FUNCTION personal.statusbrudd(m personal.medarbeidere, dag date, status text, tid_ok boolean, merknad text, samme boolean, endringer jsonb)
 RETURNS text[]
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  regler constant jsonb := personal.regler_for(m.fagmiljo_id, dag);
  def constant jsonb := personal.statusdef(regler, status);
  navn constant text := personal.medarbeidernavn(m);
  brudd text[] := '{}';
  detaljer text[] := '{}';
  slag text;
  andre integer;
  tak integer;
  feil text;
begin
  if not personal.aktiv_paa(m, dag) then
    return array[format('%s var ikke registrert som medarbeider denne dagen.', navn)];
  end if;
  if def is null then
    return array['Ukjent status.'];
  end if;
  if (def -> 'active') is distinct from 'true'::jsonb then
    brudd := brudd || format('%s er utgått og kan ikke velges.', def ->> 'name');
  end if;
  if (def -> 'requiresQualification') = 'true'::jsonb and not personal.kvalifisert(m.id, status, dag) then
    brudd := brudd || format('%s er ikke kvalifisert for %s.', navn, lower(def ->> 'name'));
  end if;
  if (def -> 'present') = 'true'::jsonb then
    slag := personal.dagtype(regler, dag);
    if slag <> 'work' then
      brudd := brudd || format('%s gjelder arbeidsdager, og dagen er: %s.', def ->> 'name',
        case slag when 'holiday' then 'helligdag' when 'weekend' then 'helg' else 'ikke arbeidsdag' end);
    end if;
  end if;
  if not tid_ok then
    detaljer := detaljer || 'Klokkeslettene er ugyldige: «Til» må være etter «Fra».'::text;
  end if;
  feil := personal.merknadsfeil(merknad);
  if feil is not null then
    detaljer := detaljer || feil;
  end if;
  brudd := case when samme then detaljer else brudd || detaljer end;

  with endret as (
    select (x ->> 'medarbeider')::uuid as medarbeider, x ->> 'status' as status, x ? 'oppforing' as registrering, (x ->> 'oppforing')::uuid as oppforing
    from jsonb_array_elements(coalesce(endringer, '[]'::jsonb)) x
    where (x ->> 'dato')::date = dag
  )
  select count(*) into andre from (
    select o.medarbeider_id from personal.oppforinger o
    where o.fagmiljo_id = m.fagmiljo_id and o.dato = dag and o.status_id = statusbrudd.status and o.medarbeider_id <> m.id
      and not exists (select 1 from endret x where x.medarbeider = o.medarbeider_id and (not x.registrering or x.oppforing = o.id))
    union all
    select x.medarbeider from endret x where x.status = statusbrudd.status and x.medarbeider <> m.id
  ) y;
  if (def -> 'uniquePerDay') = 'true'::jsonb then
    if andre > 0 then
      brudd := brudd || format('%s er alt tildelt samme dag.', def ->> 'name');
    end if;
  elsif not samme then
    tak := personal.tak(regler, status, dag);
    if tak is not null and andre >= tak then
      brudd := brudd || case when tak = 0 then format('%s har ikke bemanningsbehov denne dagen.', def ->> 'name')
        else format('Alle %s plassene for %s er fylt samme dag.', tak, lower(def ->> 'name')) end;
    end if;
  end if;
  return brudd;
end;
$function$;

CREATE OR REPLACE FUNCTION personal.statusdef(regler jsonb, status text)
 RETURNS jsonb
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$
  select s from jsonb_array_elements(regler -> 'statuses') with ordinality e (s, n)
  where s ->> 'id' = status order by n limit 1
$function$;

CREATE OR REPLACE FUNCTION personal.statuser_i_bruk(fagmiljo uuid)
 RETURNS SETOF text
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select k.status_id
  from personal.kvalifikasjoner k
  join personal.medarbeidere m on m.id = k.medarbeider_id
  where m.fagmiljo_id = statuser_i_bruk.fagmiljo
  union
  select o.status_id from personal.oppforinger o where o.fagmiljo_id = statuser_i_bruk.fagmiljo
$function$;

CREATE OR REPLACE FUNCTION personal.statusmerke(regler jsonb, status text)
 RETURNS jsonb
 LANGUAGE plpgsql
 IMMUTABLE
 SET search_path TO ''
AS $function$
declare
  d jsonb := personal.statusdef(regler, status);
begin
  return jsonb_build_object('navn', d ->> 'name', 'tone', d ->> 'tone', 'ikon', d ->> 'icon', 'onske', coalesce((d ->> 'wish')::boolean, false));
end
$function$;

CREATE OR REPLACE FUNCTION personal.statusserie_json(s personal.statusserier)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select jsonb_strip_nulls(jsonb_build_object(
    'id', s.id,
    'medarbeider', s.medarbeider_id,
    'revisjon', personal.serierevisjon(s.id),
    'siste', case when isfinite(s.siste) then s.siste end
  )) || jsonb_build_object(
    'deler', personal.seriedeler_json(s.id),
    'unntak', coalesce((
      select jsonb_agg(jsonb_strip_nulls(jsonb_build_object('dato', u.dato, 'art', u.art, 'grunn', u.grunn, 'oppforing', u.oppforing)) order by u.dato)
      from personal.statusserieunntak u
      where u.serie_id = s.id and u.dato >= personal.i_dag(s.fagmiljo_id)
    ), '[]'::jsonb))
$function$;

CREATE OR REPLACE FUNCTION personal.stilling_styrer_vakter(bruker uuid)
 RETURNS SETOF uuid
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select distinct x.fagmiljo_id
  from personal.medarbeidere x
  join personal.medarbeiderperioder p on p.medarbeider_id = x.id and p.til is null
  where x.bruker_id = stilling_styrer_vakter.bruker
    and personal.knytter_medlemmer(x.fagmiljo_id)
    and intern.funksjonstilstand('personal', x.fagmiljo_id) = 'på'
$function$;

CREATE OR REPLACE FUNCTION personal.svar_som_godtar(regler jsonb, status text, vakter text[])
 RETURNS text
 LANGUAGE plpgsql
 IMMUTABLE
 SET search_path TO ''
AS $function$
declare
  familie constant text := coalesce(personal.statusdef(regler, status) ->> 'variantOf', status);
  svar text;
begin
  if vakter is null or cardinality(vakter) = 0 or not coalesce(personal.statusdef(regler, familie) ? 'acceptsDuties', false) then
    return status;
  end if;
  select s ->> 'id' into svar
  from jsonb_array_elements(regler -> 'statuses') with ordinality e (s, n)
  where s ? 'acceptsDuties' and coalesce(s ->> 'variantOf', s ->> 'id') = familie
    and (s -> 'acceptsDuties') ?& vakter
  order by jsonb_array_length(s -> 'acceptsDuties'), n desc
  limit 1;
  return coalesce(svar, status);
end;
$function$;

CREATE OR REPLACE FUNCTION personal.svarbredde(regler jsonb, status text)
 RETURNS integer
 LANGUAGE plpgsql
 IMMUTABLE
 SET search_path TO ''
AS $function$
declare
  godtar constant jsonb := personal.statusdef(svarbredde.regler, svarbredde.status) -> 'acceptsDuties';
begin
  return case when jsonb_typeof(godtar) = 'array' then jsonb_array_length(godtar) else 0 end;
end;
$function$;

CREATE OR REPLACE FUNCTION personal.synk_fagmiljo(fagmiljo uuid)
 RETURNS void
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select personal.tilknytt(synk_fagmiljo.fagmiljo);
  select personal.synk_medarbeider(synk_fagmiljo.fagmiljo, b.bruker_id)
  from (
    select m.bruker_id from public.medlemskap m where m.fagmiljo_id = synk_fagmiljo.fagmiljo and m.status = 'aktiv'
    union
    select x.bruker_id from personal.medarbeidere x
    join personal.medarbeiderperioder p on p.medarbeider_id = x.id and p.til is null
    where x.fagmiljo_id = synk_fagmiljo.fagmiljo
  ) b
  order by b.bruker_id
$function$;

CREATE OR REPLACE FUNCTION personal.synk_medarbeider(fagmiljo uuid, bruker uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
    if exists (select 1 from personal.kvalifikasjoner k where k.medarbeider_id = m.id and k.til = dag) then
      delete from personal.kvalifikasjoner k where k.medarbeider_id = m.id and k.til = dag and k.fra = dag;
      update personal.kvalifikasjoner k set til = dag - 1 where k.medarbeider_id = m.id and k.til = dag;
      update personal.medarbeidere x set vakter_valgt = null, revisjon = x.revisjon + 1 where x.id = m.id;
    end if;
  else
    insert into personal.medarbeiderperioder (medarbeider_id, fra) values (m.id, dag);
  end if;
  update personal.medarbeidere x set aktiv_til = null where x.id = m.id;
  perform personal.logg_innstilling(m, 'medlemskap', jsonb_build_object('aktiv', false), jsonb_build_object('aktiv', true, 'fra', dag));
end;
$function$;

CREATE OR REPLACE FUNCTION personal.synlig_endring(o personal.oppforinger, e jsonb)
 RETURNS boolean
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$
  select o.id is null
    or o.status_id is distinct from e ->> 'status'
    or o.fra_min is distinct from (e -> 'tid' ->> 'start')::smallint
    or o.til_min is distinct from (e -> 'tid' ->> 'end')::smallint
    or o.merknad is distinct from personal.merknad(e ->> 'merknad')
    or (e ? 'laast' and (e ->> 'laast')::boolean is distinct from o.laast)
$function$;

CREATE OR REPLACE FUNCTION personal.synlige_endringer(fagmiljo uuid, med_fritak boolean)
 RETURNS TABLE(id bigint, medarbeider_id uuid, dato date, kl timestamp with time zone, aktor uuid, aktor_medarbeider uuid, opphav text, foer jsonb, etter jsonb, oppforing_id uuid)
 LANGUAGE sql
 STABLE
AS $function$
  with recursive avvist as materialized (
    select * from personal.skjulte_ferieavslag(synlige_endringer.fagmiljo)
  ),
  gitt as materialized (
    select t.id, t.gir_tilbake as gammel, t.oppforing_id as ny
    from personal.endringer t
    where t.fagmiljo_id = synlige_endringer.fagmiljo and t.gir_tilbake is not null
      and not personal.er_ferieansvarlig(synlige_endringer.fagmiljo, (select auth.uid()))
  ),
  ledd as (
    select g.gammel, g.ny from gitt g
    union all
    select l.gammel, g.ny from ledd l join gitt g on g.gammel = l.ny
  ),
  -- Registreringen som står der nå, for hver som er gitt tilbake.
  videre as materialized (
    select l.gammel, l.ny from ledd l where not exists (select 1 from gitt g where g.gammel = l.ny)
  )
  select x.id, x.medarbeider_id, x.dato, x.kl, x.aktor, x.aktor_medarbeider, x.opphav, x.foer, x.etter, x.oppforing_id
  from (
    select e.id, e.medarbeider_id, e.dato, e.kl, e.aktor, e.aktor_medarbeider,
      case when a.oppforing_id is null then e.opphav end as opphav,
      case when synlige_endringer.med_fritak then e.foer else e.foer - 'fritak' end as foer,
      case
        when a.oppforing_id is not null then null
        when synlige_endringer.med_fritak then e.etter
        else e.etter - 'fritak'
      end as etter,
      coalesce(v.ny, r.oppforing_id) as oppforing_id
    from personal.endringer e
    left join (select distinct s.oppforing_id from avvist s where s.oppforing_id is not null) a on a.oppforing_id = e.oppforing_id
    -- Registreringen raden gjelder: for overgangen inn i en avvist registrering den som sto der før.
    cross join lateral (
      select case
        when a.oppforing_id is null then e.oppforing_id
        else (
          select p.oppforing_id from personal.endringer p
          where p.fagmiljo_id = e.fagmiljo_id and p.medarbeider_id = e.medarbeider_id and p.dato = e.dato
            and p.id < e.id and p.etter ->> 'status' = e.foer ->> 'status'
          order by p.id desc limit 1
        )
      end as oppforing_id
    ) r
    left join videre v on v.gammel = r.oppforing_id
    where e.fagmiljo_id = synlige_endringer.fagmiljo
      and (
        a.oppforing_id is null
        or (
          e.foer ->> 'status' <> e.etter ->> 'status'
          and not exists (
            select 1 from avvist s
            where s.medarbeider_id = e.medarbeider_id and s.dato = e.dato and s.status = e.foer ->> 'status'
          )
        )
      )
      -- Eldre loggrader uten registreringens ID: etter medarbeider, dato og status.
      and not exists (
        select 1 from avvist s
        where e.oppforing_id is null and s.medarbeider_id = e.medarbeider_id and s.dato = e.dato
          and s.status in (e.foer ->> 'status', e.etter ->> 'status')
      )
      -- Det et avslag ga tilbake: verken tilbakeføringen eller fjerningen den opphever.
      and not exists (select 1 from gitt g where g.id = e.id)
      and not (v.gammel is not null and (a.oppforing_id is not null or e.etter is null))
  ) x
  where x.foer is distinct from x.etter
$function$;

CREATE OR REPLACE FUNCTION personal.tak(regler jsonb, status text, dato date)
 RETURNS integer
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$
  select case
    when (personal.statusdef(regler, status) -> 'uniquePerDay') = 'true'::jsonb then 1
    when exists (select 1 from jsonb_array_elements(regler -> 'staffing') r where r ->> 'statusId' = status)
      then personal.behov(regler, status, dato)
  end
$function$;

CREATE OR REPLACE FUNCTION personal.tidligere_unntak(serie uuid, dato date, art text)
 RETURNS TABLE(grunn text, oppforing uuid)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select x ->> 'grunn', (x ->> 'oppforing')::uuid
  from personal.statusseriehistorikk h
  cross join lateral jsonb_array_elements(h.unntak) x
  where h.serie_id = tidligere_unntak.serie and x ->> 'dato' = tidligere_unntak.dato::text and x ->> 'art' = tidligere_unntak.art
  order by h.revisjon desc
  limit 1
$function$;

CREATE OR REPLACE FUNCTION personal.tilknytt(fagmiljo uuid)
 RETURNS void
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
  insert into personal.tilknyttede_fagmiljoer (fagmiljo_id, fra)
  select tilknytt.fagmiljo, personal.i_dag(tilknytt.fagmiljo)
  where personal.knytter_medlemmer(tilknytt.fagmiljo)
  on conflict (fagmiljo_id) do nothing
$function$;

CREATE OR REPLACE FUNCTION personal.tom_serie(serie uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  delete from personal.statusseriedeler d where d.serie_id = tom_serie.serie;
  delete from personal.statusserieunntak u where u.serie_id = tom_serie.serie;
  update personal.statusserier x set siste = personal.seriens_siste(x.id), endret_kl = now() where x.id = tom_serie.serie;
  perform personal.ny_serierevisjon(tom_serie.serie, 'endring');
end;
$function$;

CREATE OR REPLACE FUNCTION personal.ubestemt_tid(regler jsonb, status text)
 RETURNS boolean
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$
  select coalesce((personal.statusdef(regler, status) -> 'indefinite') = 'true'::jsonb, false)
    and personal.kan_gjentas(regler, status)
$function$;

CREATE OR REPLACE FUNCTION personal.udekket(fagmiljo uuid, fra date, til date)
 RETURNS integer
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
$function$;

CREATE OR REPLACE FUNCTION personal.ulike_aktivitetsrader(a jsonb, b jsonb)
 RETURNS text[]
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$
  select coalesce(array_agg(x.id order by x.id), '{}')
  from (
    select v ->> 'id' as id from jsonb_array_elements(case when jsonb_typeof(a) = 'array' then a else '[]'::jsonb end) v
    union
    select v ->> 'id' from jsonb_array_elements(case when jsonb_typeof(b) = 'array' then b else '[]'::jsonb end) v
  ) x
  where personal.radinnhold(personal.rad_i(a, x.id)) is distinct from personal.radinnhold(personal.rad_i(b, x.id))
$function$;

CREATE OR REPLACE FUNCTION personal.uten_konto(bilde jsonb, konto uuid)
 RETURNS jsonb
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$
  select case when jsonb_typeof(bilde) is distinct from 'array' then bilde else coalesce((
    select jsonb_agg(e
      || case when e -> 'eier' ->> 'id' = uten_konto.konto::text then '{"eier": null}'::jsonb else '{}'::jsonb end
      || case when e -> 'opprettet_av' ->> 'id' = uten_konto.konto::text then '{"opprettet_av": null}'::jsonb else '{}'::jsonb end
      order by o)
    from jsonb_array_elements(bilde) with ordinality x(e, o)), '[]'::jsonb) end
$function$;

CREATE OR REPLACE FUNCTION personal.utloste_fra(s personal.aktivitetsserier, fra date)
 RETURNS SETOF personal.aktivitetsserier
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select * from personal.aktivitetsserier x
  where x.rot = s.rot and x.opprinnelig is not null and x.start >= utloste_fra.fra
    and x.start < coalesce(personal.myndighetsgrense(s), date '9999-12-31')
    and (personal.aktivitetsmyndighet(x.omfang_type, x.fagmiljo_id, x.gruppe_id, personal.eierident(x.eier, x.eier_som), (select auth.uid()))).administrere
$function$;

CREATE OR REPLACE FUNCTION personal.uttrykkelig_har_dager(medarbeider uuid, status text, fra date, til date)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select exists (
      select 1 from personal.oppforinger o
      where o.medarbeider_id = uttrykkelig_har_dager.medarbeider and o.dato between uttrykkelig_har_dager.fra and uttrykkelig_har_dager.til
        and o.status_id = uttrykkelig_har_dager.status)
    or exists (
      select 1 from personal.kladdceller c
      where c.medarbeider_id = uttrykkelig_har_dager.medarbeider and c.dato between uttrykkelig_har_dager.fra and uttrykkelig_har_dager.til
        and c.status_id = uttrykkelig_har_dager.status)
$function$;

CREATE OR REPLACE FUNCTION personal.utvid_fagmiljoets_serier(fagmiljo uuid)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
  perform set_config('personal.opphav', 'gjentakelse', true); -- #955
  foreach s in array serier loop
    if personal.skriv_statusserie(s, greatest(s.materialisert_til + 1, i_dag), horisont, '{}', true, null, null, '{}') > 0 then
      perform personal.ny_serierevisjon(s.id, 'utvidelse');
    end if;
    update personal.statusserier x set materialisert_til = horisont where x.id = s.id;
    antall := antall + 1;
  end loop;
  perform set_config('personal.opphav', '', true); -- #955
  return antall;
end;
$function$;

CREATE OR REPLACE FUNCTION personal.utvid_statusserier(fagmiljo uuid DEFAULT NULL::uuid)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
$function$;

CREATE OR REPLACE FUNCTION personal.vaktandel_endrer_fortid(foer jsonb, etter jsonb, i_dag date)
 RETURNS boolean
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$
  select exists (
    select 1
    from (
      select '0001-01-01'::date as d
      union select (o ->> 'from')::date from jsonb_array_elements(foer -> 'ordinary') o
      union select (o ->> 'from')::date from jsonb_array_elements(etter -> 'ordinary') o
      union select (t ->> 'from')::date from jsonb_array_elements(foer -> 'temporary') t
      union select (t ->> 'from')::date from jsonb_array_elements(etter -> 'temporary') t
      union select (t ->> 'to')::date + 1 from jsonb_array_elements(foer -> 'temporary') t
      union select (t ->> 'to')::date + 1 from jsonb_array_elements(etter -> 'temporary') t
    ) punkt
    where punkt.d < vaktandel_endrer_fortid.i_dag
      and personal.vaktandel_paa(foer, punkt.d) <> personal.vaktandel_paa(etter, punkt.d)
  )
$function$;

CREATE OR REPLACE FUNCTION personal.vaktandel_fortidsmelding()
 RETURNS text
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$
  select 'Vaktandelen for tidligere dager kan ikke endres, så tidligere forventet vaktbelastning ikke skrives om. Velg en dato i dag eller senere.'::text
$function$;

CREATE OR REPLACE FUNCTION personal.vaktandel_paa(plan jsonb, dato date)
 RETURNS integer
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$
  select coalesce(
    (select (t ->> 'percent')::integer from jsonb_array_elements(plan -> 'temporary') t
     where (t ->> 'from')::date <= dato and dato <= (t ->> 'to')::date limit 1),
    (select (o ->> 'percent')::integer from jsonb_array_elements(plan -> 'ordinary') with ordinality y (o, n)
     where (o ->> 'from')::date <= dato order by n desc limit 1),
    100
  )
$function$;

CREATE OR REPLACE FUNCTION personal.vaktandelfeil(plan jsonb)
 RETURNS text[]
 LANGUAGE plpgsql
 IMMUTABLE
 SET search_path TO ''
AS $function$
declare
  feil text[] := '{}';
  x jsonb;
  forrige_til text;
  sist text := '';
  ider text[] := '{}';
  dato_form constant text := '^\d{4}-\d{2}-\d{2}$';
begin
  if jsonb_typeof(plan) is distinct from 'object'
     or (select array_agg(k order by k) from jsonb_object_keys(plan) k) is distinct from array['ordinary', 'temporary']
     or jsonb_typeof(plan -> 'ordinary') is distinct from 'array' or jsonb_typeof(plan -> 'temporary') is distinct from 'array'
     or jsonb_array_length(plan -> 'ordinary') > 100 or jsonb_array_length(plan -> 'temporary') > 100
     or exists (
       select 1 from jsonb_array_elements(plan -> 'ordinary') o
       where jsonb_typeof(o) is distinct from 'object'
         or (select array_agg(k order by k) from jsonb_object_keys(o) k) is distinct from array['from', 'percent']
         or jsonb_typeof(o -> 'from') is distinct from 'string' or (o ->> 'from') !~ dato_form
     )
     or exists (
       select 1 from jsonb_array_elements(plan -> 'temporary') t
       where jsonb_typeof(t) is distinct from 'object'
         or (select array_agg(k order by k) from jsonb_object_keys(t) k) is distinct from array['from', 'id', 'percent', 'to']
         or jsonb_typeof(t -> 'id') is distinct from 'string' or char_length(t ->> 'id') > 60
         or jsonb_typeof(t -> 'from') is distinct from 'string' or (t ->> 'from') !~ dato_form
         or jsonb_typeof(t -> 'to') is distinct from 'string' or (t ->> 'to') !~ dato_form
     ) then
    return array['Vaktandelen har feil form.'];
  end if;

  for x in select o from jsonb_array_elements(plan -> 'ordinary') with ordinality y (o, n) order by n loop
    if personal.som_dato(x ->> 'from') is null then
      feil := feil || 'En ordinær vaktandel mangler gyldig dato.'::text;
    elsif (x ->> 'from') collate "C" <= sist collate "C" then
      feil := feil || 'To ordinære vaktandeler kan ikke gjelde fra samme dato.'::text;
    end if;
    sist := x ->> 'from';
    if not personal.er_prosent(x -> 'percent') then
      feil := feil || 'Vaktandelen må være et helt tall mellom 0 og 100 %.'::text;
    end if;
  end loop;

  for x in select t from jsonb_array_elements(plan -> 'temporary') with ordinality y (t, n) order by t ->> 'from' collate "C", n loop
    if (x ->> 'id') = '' or (x ->> 'id') = any (ider) then
      feil := feil || 'En midlertidig periode mangler en entydig ID.'::text;
    end if;
    ider := ider || (x ->> 'id');
    if personal.som_dato(x ->> 'from') is null or personal.som_dato(x ->> 'to') is null then
      feil := feil || 'En midlertidig periode mangler gyldige datoer.'::text;
    elsif (x ->> 'to') collate "C" < (x ->> 'from') collate "C" then
      feil := feil || 'Tildatoen må være på eller etter fradatoen.'::text;
    end if;
    if not personal.er_prosent(x -> 'percent') then
      feil := feil || 'Vaktandelen må være et helt tall mellom 0 og 100 %.'::text;
    end if;
    if forrige_til is not null and (x ->> 'from') collate "C" <= forrige_til collate "C" then
      feil := feil || 'Midlertidige perioder kan ikke overlappe hverandre.'::text;
    end if;
    forrige_til := x ->> 'to';
  end loop;

  return array(select f from unnest(feil) with ordinality u (f, n) group by f order by min(n));
end;
$function$;

CREATE OR REPLACE FUNCTION personal.vaktforesporsel_glem(f personal.vaktforesporsler, mottaker uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  nokkel constant text := personal.vaktforesporsel_nokkel(f, mottaker, 'ny');
begin
  delete from public.varsler v where v.gruppe = 'vaktforesporsel:' || f.id || ':' || mottaker and v.kategori = 'vaktforesporsler';
  perform intern.avlys_enhetsvarsler('vaktforesporsel', array[nokkel]);
  perform intern.avlys_eposter('vaktforesporsel', array[nokkel]);
end;
$function$;

CREATE OR REPLACE FUNCTION personal.vaktforesporsel_json(f personal.vaktforesporsler, meg uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  mitt personal.vaktforesporsel_mottakere;
  rolle text;
  vaktdag date;
  ut jsonb;
begin
  select * into mitt from personal.vaktforesporsel_mottakere m where m.foresporsel_id = f.id and m.medarbeider_id = meg;
  rolle := case
    when f.initiativtaker = meg then 'initiativtaker'
    when mitt.avsluttet is null and mitt.foresporsel_id is not null then 'mottaker'
    when f.tilstand = 'aktiv' and f.varsles_kl is not null and f.motpart = meg then 'mottaker'
    when f.tilstand = 'gjennomfort' and meg in (f.overtatt_av, f.motpart) then 'mottaker'
    when f.tilstand <> 'aktiv' and f.art = 'bytte' and f.motpart = meg then 'mottaker'
  end;
  if rolle is null then
    return jsonb_build_object('id', f.id, 'rolle', 'ingen', 'tilstand', case when f.tilstand = 'aktiv' then 'besvart' else 'avsluttet' end);
  end if;
  ut := jsonb_build_object(
    'id', f.id, 'art', f.art, 'rolle', rolle, 'tilstand', f.tilstand, 'fagmiljo', f.fagmiljo_id,
    'dato', f.dato, 'status', f.status_id,
    'oppforing', f.oppforing_id, 'sluttfrist', f.sluttfrist, 'opprettet', f.opprettet_kl, 'avsluttet', f.avsluttet_kl)
    || personal.statusmerke(personal.regler_for(f.fagmiljo_id, f.dato), f.status_id);
  if f.art = 'bytte' then
    ut := ut || jsonb_build_object('motpart', jsonb_build_object(
      'dato', f.motpart_dato, 'oppforing', f.motpart_oppforing_id,
      'navn', (select personal.medarbeidernavn(x) from personal.medarbeidere x where x.id = f.motpart),
      'kort', (select personal.kortnavn(x) from personal.medarbeidere x where x.id = f.motpart),
      'bilde', personal.medarbeiderbilde(f.motpart)),
      'initiativtaker', (select personal.medarbeidernavn(x) from personal.medarbeidere x where x.id = f.initiativtaker),
      'initiativtaker_kort', (select personal.kortnavn(x) from personal.medarbeidere x where x.id = f.initiativtaker),
      'initiativtaker_bilde', personal.medarbeiderbilde(f.initiativtaker));
    if rolle = 'initiativtaker' then
      ut := ut || jsonb_build_object('svarfrist', (
        select m.svarfrist from personal.vaktforesporsel_mottakere m where m.foresporsel_id = f.id and m.avsluttet is null));
    end if;
  end if;
  -- Kollegaen har fri og er ikke varslet ennå: når det ventes, og fristen da. Aldri om hen har sett den.
  if f.varsles_kl is not null then
    ut := ut || jsonb_build_object('varsling', jsonb_build_object('kl', f.varsles_kl, 'frist', f.forventet_frist));
  end if;
  if rolle = 'mottaker' and mitt.foresporsel_id is not null then
    ut := ut || jsonb_build_object('svarfrist', mitt.svarfrist, 'vist', mitt.vist_kl);
  end if;
  -- Mottakerens egen kalender rundt dagen hen ville fått vakten: det som står den dagen, og de nærmeste vaktene.
  if rolle = 'mottaker' and f.tilstand = 'aktiv' then
    vaktdag := f.dato;
    ut := ut || jsonb_build_object(
      'dagen', coalesce((
        select jsonb_agg(jsonb_build_object('status', o.status_id,
          'tid', case when o.fra_min is not null then jsonb_build_object('start', o.fra_min, 'end', o.til_min) end)
          || personal.statusmerke(personal.regler_for(o.fagmiljo_id, o.dato), o.status_id)
          order by o.fra_min nulls first, o.status_id)
        from personal.oppforinger o
        where o.medarbeider_id = meg and o.dato = vaktdag and o.id is distinct from f.motpart_oppforing_id
      ), '[]'::jsonb),
      'naermeste', coalesce((
        select jsonb_agg(jsonb_build_object('dato', x.dato, 'status', x.status_id) || personal.statusmerke(x.regler, x.status_id) order by x.dato)
        from (
          (select o.dato, o.status_id, personal.regler_for(o.fagmiljo_id, o.dato) as regler
           from personal.oppforinger o
           where o.medarbeider_id = meg and o.dato < vaktdag and o.dato >= personal.i_dag(f.fagmiljo_id) - 14
             and personal.fordeles(personal.regler_for(o.fagmiljo_id, o.dato), o.status_id)
             and o.id is distinct from f.motpart_oppforing_id
           order by o.dato desc limit 2)
          union all
          (select o.dato, o.status_id, personal.regler_for(o.fagmiljo_id, o.dato)
           from personal.oppforinger o
           where o.medarbeider_id = meg and o.dato > vaktdag
             and personal.fordeles(personal.regler_for(o.fagmiljo_id, o.dato), o.status_id)
             and o.id is distinct from f.motpart_oppforing_id
           order by o.dato limit 2)
        ) x
      ), '[]'::jsonb));
  end if;
  return ut;
end;
$function$;

CREATE OR REPLACE FUNCTION personal.vaktforesporsel_melding(f personal.vaktforesporsler, art text, mottaker uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  vakt constant jsonb := jsonb_build_object('vakt', personal.statusmerke(personal.regler_for(f.fagmiljo_id, f.dato), f.status_id));
  dag constant text := personal.datofrase(f.dato);
  motdag constant text := case when f.art = 'bytte' then personal.datofrase(f.motpart_dato) end;
  frist timestamptz;
  deler jsonb;
  inne text;
  kort text;
begin
  if art in ('ny', 'tilgjengelig') then
    select m.svarfrist into frist from personal.vaktforesporsel_mottakere m
    where m.foresporsel_id = f.id and m.medarbeider_id = mottaker and m.avsluttet is null;
    select personal.kortnavn(x) into kort from personal.medarbeidere x where x.id = f.initiativtaker;
    deler := case f.art
      when 'overtakelse' then jsonb_build_array(jsonb_build_object('t', 'Kan du overta '), vakt, jsonb_build_object('t', format(' %s?', dag)))
      else jsonb_build_array(jsonb_build_object('t', format('%s spør om du kan ta ', kort)), vakt,
        jsonb_build_object('t', format(' %s i stedet for %s.', dag, motdag)
          || case when art = 'tilgjengelig' then ' Svarfristen løper først når du er tilbake på jobb.' else '' end))
    end;
  else
    deler := case art
      when 'overtatt' then case when mottaker = f.initiativtaker
        then jsonb_build_array(jsonb_build_object('t', 'En kollega har overtatt '), vakt, jsonb_build_object('t', format(' %s.', dag)))
        else jsonb_build_array(jsonb_build_object('t', 'Du har overtatt '), vakt, jsonb_build_object('t', format(' %s.', dag))) end
      when 'byttet' then case when mottaker = f.initiativtaker
        then jsonb_build_array(jsonb_build_object('t', 'Du har nå '), vakt, jsonb_build_object('t', format(' %s i stedet for %s.', motdag, dag)))
        else jsonb_build_array(jsonb_build_object('t', 'Du har nå '), vakt, jsonb_build_object('t', format(' %s i stedet for %s.', dag, motdag))) end
      when 'avslatt' then jsonb_build_array(jsonb_build_object('t', 'Byttet ble ikke godtatt. Du har fortsatt '), vakt, jsonb_build_object('t', format(' %s.', dag)))
      when 'utlopt' then jsonb_build_array(jsonb_build_object('t', 'Byttet ble ikke besvart i tide. Du har fortsatt '), vakt, jsonb_build_object('t', format(' %s.', dag)))
      when 'ingen' then jsonb_build_array(jsonb_build_object('t', 'Ingen kunne overta '), vakt,
        jsonb_build_object('t', format(' %s. Du har den fortsatt. Kontakt vaktplanansvarlig om du ikke kan ha den.', dag)))
      -- Vakten kollegaen hadde, ble borte før hen ble varslet, eller hen får ikke nok tid: aldri hvem eller hvorfor.
      when 'bortfalt' then jsonb_build_array(
        jsonb_build_object('t', 'Vaktbyttet er ikke lenger mulig. Vakten du ønsket å bytte med, er ikke lenger tilgjengelig. Din egen '), vakt,
        jsonb_build_object('t', format(' %s er uendret.', dag)))
      when 'for_sent' then jsonb_build_array(
        jsonb_build_object('t', format('Vaktbyttet er ikke lenger mulig. %s vil ikke ha tilstrekkelig tid til å svare før vakten. Din egen ',
          (select personal.kortnavn(x) from personal.medarbeidere x where x.id = f.motpart))), vakt,
        jsonb_build_object('t', format(' %s er uendret.', dag)))
      else case f.art
        when 'bytte' then jsonb_build_array(jsonb_build_object('t', 'Byttet av '), vakt,
          jsonb_build_object('t', format(' %s kan ikke gjennomføres lenger. Se vaktplanen for hvem som har vaktene.', dag)))
        else jsonb_build_array(jsonb_build_object('t', 'Forespørselen om '), vakt,
          jsonb_build_object('t', format(' %s gjelder ikke lenger. Se vaktplanen for hvem som har vakten.', dag))) end
    end;
  end if;
  inne := (select string_agg(coalesce(d ->> 't', d -> 'vakt' ->> 'navn', 'Vakten'), '' order by i) from jsonb_array_elements(deler) with ordinality x(d, i));
  if art = 'ny' then
    return jsonb_build_object(
      'inne', inne,
      'deler', deler,
      'tittel', 'Vaktforespørsel',
      'push', format('Du har fått en vaktforespørsel. Svar innen %s.', personal.fristtekst(f.fagmiljo_id, frist)),
      'emne', 'Vaktforespørsel i Nanomol',
      'epost', format('Du har fått en vaktforespørsel i Nanomol. Svar innen %s.', personal.fristtekst(f.fagmiljo_id, frist)),
      'lenke', 'Se og besvar forespørselen',
      'senest', frist);
  end if;
  return jsonb_build_object(
    'inne', inne,
    'deler', deler,
    'tittel', 'Vaktforespørsel',
    'push', 'Det er nytt om en vaktforespørsel. Trykk for å se.',
    'emne', 'Vaktforespørsel i Nanomol',
    -- E-posten forlater appen og navngir aldri kollegaen.
    'epost', case art when 'for_sent' then format('Vaktbyttet er ikke lenger mulig. Din egen %s %s er uendret.', coalesce(vakt -> 'vakt' ->> 'navn', 'vakt'), dag) else inne end,
    'lenke', 'Se forespørselen',
    'senest', now() + interval '1 day');
end;
$function$;

CREATE OR REPLACE FUNCTION personal.vaktforesporsel_nokkel(f personal.vaktforesporsler, mottaker uuid, art text)
 RETURNS text
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$ select 'vf:' || f.id || ':' || mottaker || ':' || art $function$;

CREATE OR REPLACE FUNCTION personal.vaktforesporsel_sti(f personal.vaktforesporsler)
 RETURNS text
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$ select '#/personal/foresporsel/' || f.id || '/' || f.fagmiljo_id $function$;

CREATE OR REPLACE FUNCTION personal.vaktforesporsel_varselkontroll(bruker uuid, nokkel text, data jsonb, fagmiljo uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  medarbeider constant uuid := (data ->> 'medarbeider')::uuid;
  foresporsel constant uuid := (data ->> 'foresporsel')::uuid;
begin
  if fagmiljo is null or medarbeider is null or foresporsel is null
     or not personal.kan(personal.rolle(fagmiljo, bruker), 'view')
     or personal.meg(fagmiljo, bruker) is distinct from medarbeider then
    return false;
  end if;
  if data ->> 'art' = 'ny' then
    return exists (
      select 1 from personal.vaktforesporsel_mottakere m
      join personal.vaktforesporsler f on f.id = m.foresporsel_id
      where m.foresporsel_id = foresporsel and m.medarbeider_id = medarbeider and m.avsluttet is null
        and m.svarfrist > now() and f.tilstand = 'aktiv' and f.fagmiljo_id = vaktforesporsel_varselkontroll.fagmiljo
    );
  end if;
  return exists (select 1 from personal.vaktforesporsler f where f.id = foresporsel and f.fagmiljo_id = vaktforesporsel_varselkontroll.fagmiljo);
end;
$function$;

CREATE OR REPLACE FUNCTION personal.vaktforesporsel_varsle(f personal.vaktforesporsler, art text, mottaker uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  m constant jsonb := personal.vaktforesporsel_melding(f, art, mottaker);
  sti constant text := personal.vaktforesporsel_sti(f);
  nokkel constant text := personal.vaktforesporsel_nokkel(f, mottaker, art);
  bjellegruppe constant text := 'vaktforesporsel:' || f.id || ':' || mottaker;
  -- Bare syntetiske medarbeidere har et syntetisk navn, og de finnes bare i et testmiljø.
  til constant text := (select x.syntetisk_navn from personal.medarbeidere x where x.id = mottaker);
  b uuid;
begin
  delete from public.varsler v where v.gruppe = bjellegruppe and v.kategori = 'vaktforesporsler';
  for b in select x from personal.varselmottakere(f.fagmiljo_id, mottaker) x loop
    insert into public.varsler (mottaker_id, kategori, gruppe, fagmiljo_id, omfang, hendelser)
    values (b, 'vaktforesporsler', bjellegruppe, f.fagmiljo_id, 'personal', jsonb_build_array(jsonb_strip_nulls(jsonb_build_object(
      'kl', now(), 'art', art, 'tekst', m ->> 'inne', 'tekstdeler', m -> 'deler', 'til', til, 'sti', sti, 'vaktforesporsel', f.id))));
    -- Kollegaen har fri: bare raden i bjella, ingenting på enheten og ingen e-post (#1258).
    continue when art = 'tilgjengelig';
    perform intern.planlegg_enhetsvarsler('vaktforesporsel', jsonb_build_array(jsonb_build_object(
      'bruker', b, 'fagmiljo', f.fagmiljo_id, 'nokkel', nokkel, 'tittel', m ->> 'tittel', 'tekst', m ->> 'push',
      'sti', sti, 'kl', now(), 'data', jsonb_build_object('foresporsel', f.id, 'medarbeider', mottaker, 'art', art))));
    perform intern.legg_i_epostko('vaktforesporsel', jsonb_build_array(jsonb_build_object(
      'bruker', b, 'fagmiljo', f.fagmiljo_id, 'nokkel', nokkel, 'emne', m ->> 'emne', 'tekst', m ->> 'epost',
      'lenketekst', m ->> 'lenke', 'sti', sti, 'senest', m ->> 'senest',
      'data', jsonb_build_object('foresporsel', f.id, 'medarbeider', mottaker, 'art', art))));
  end loop;
end;
$function$;

CREATE OR REPLACE FUNCTION personal.vaktforesporsler_endret()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform personal.vaktforesporsler_etter_endring(
    (select coalesce(jsonb_agg(distinct jsonb_build_object('fagmiljo', x.fagmiljo_id, 'medarbeider', x.medarbeider_id)), '[]'::jsonb)
     from (select fagmiljo_id, medarbeider_id from nye union select fagmiljo_id, medarbeider_id from gamle) x),
    array(select g.id from gamle g
          where not exists (select 1 from nye n where n.id = g.id and n.medarbeider_id = g.medarbeider_id and n.dato = g.dato and n.status_id = g.status_id)));
  return null;
end;
$function$;

CREATE OR REPLACE FUNCTION personal.vaktforesporsler_etter_endring(celler jsonb, borte uuid[])
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  egen constant boolean := coalesce(current_setting('personal.opphav', true), '') = 'vaktforesporsel';
begin
  if not exists (
    select 1 from personal.vaktforesporsler f
    where f.tilstand = 'aktiv' and f.fagmiljo_id in (select (c ->> 'fagmiljo')::uuid from jsonb_array_elements(celler) c)
  ) then
    return;
  end if;
  -- Forespørslene som skal vurderes på nytt. Et bytte som venter på kollegaen, merkes alltid med det nye tidspunktet:
  -- et steg regnet før endringen avvises da (`forventet` i `personal_vaktforesporsel_steg`). En godtatt forespørsel
  -- (`egen`) flytter ingen i rekken for de andre, men et ventende bytte kan ha blitt umulig.
  update personal.vaktforesporsler f set vurderes_kl = clock_timestamp()
  where f.id in (
    select x.id from personal.vaktforesporsler x
    where x.tilstand = 'aktiv'
      and x.fagmiljo_id in (select (c ->> 'fagmiljo')::uuid from jsonb_array_elements(celler) c)
      and case
        when x.varsles_kl is not null then exists (
          select 1 from jsonb_array_elements(celler) c where (c ->> 'medarbeider')::uuid in (x.initiativtaker, x.motpart))
        else not egen and (x.vurderes_kl is null or x.vurderes_kl > now()) and (
          exists (
            select 1 from personal.vaktforesporsel_mottakere m
            join jsonb_array_elements(celler) c on (c ->> 'medarbeider')::uuid in (m.medarbeider_id, case when x.art = 'bytte' then x.initiativtaker end)
            where m.foresporsel_id = x.id and m.avsluttet is null
          )
          or (x.art = 'overtakelse' and not exists (
            select 1 from personal.vaktforesporsel_mottakere m where m.foresporsel_id = x.id and m.avsluttet is null)))
      end
    order by x.id for update
  );
  if egen then
    return;
  end if;
  perform personal.avslutt_vaktforesporsler(array(
    select distinct v.foresporsel_id from personal.vaktforesporsel_vakter v where v.oppforing_id = any (borte) order by 1), 'ugyldig');
  -- Kollegaens vakt er ikke reservert mens byttet venter, men byttet faller bort med en gang den er borte.
  perform personal.avslutt_vaktforesporsler(array(
    select x.id from personal.vaktforesporsler x
    where x.tilstand = 'aktiv' and x.varsles_kl is not null and x.motpart_oppforing_id = any (borte) order by x.id), 'bortfalt');
end;
$function$;

CREATE OR REPLACE FUNCTION personal.vaktforesporsler_ny()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform personal.vaktforesporsler_etter_endring(
    (select coalesce(jsonb_agg(distinct jsonb_build_object('fagmiljo', n.fagmiljo_id, 'medarbeider', n.medarbeider_id)), '[]'::jsonb) from nye n),
    '{}');
  return null;
end;
$function$;

CREATE OR REPLACE FUNCTION personal.vaktforesporsler_slettet()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform personal.vaktforesporsler_etter_endring(
    (select coalesce(jsonb_agg(distinct jsonb_build_object('fagmiljo', g.fagmiljo_id, 'medarbeider', g.medarbeider_id)), '[]'::jsonb) from gamle g),
    array(select g.id from gamle g));
  return null;
end;
$function$;

CREATE OR REPLACE FUNCTION personal.vakttekst(fagmiljo uuid, dato date, status text)
 RETURNS text
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select coalesce(personal.statusdef(personal.regler_for(vakttekst.fagmiljo, vakttekst.dato), vakttekst.status) ->> 'name', 'Vakten')
    || ' ' || personal.dagfrase(vakttekst.dato, 99)
$function$;

CREATE OR REPLACE FUNCTION personal.varselkontroll(bruker uuid, nokkel text, data jsonb, fagmiljo uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  medarbeider uuid := (data ->> 'medarbeider')::uuid;
  dag date;
begin
  if fagmiljo is null or medarbeider is null
     or not personal.kan(personal.rolle(fagmiljo, bruker), 'view')
     or personal.meg(fagmiljo, bruker) is distinct from medarbeider then
    return false;
  end if;
  if nokkel like 'e:%' then
    return nokkel = 'e:' || fagmiljo
      and (not data ? 'sjekk'
           or (personal.viser_oppgave(fagmiljo)
               and data ->> 'sjekk' = md5(personal.oppgaveendringer(fagmiljo, medarbeider, data -> 'foer', coalesce((data ->> 'fra')::date, personal.i_dag(fagmiljo)))::text)));
  end if;
  if nokkel not like 'p:%' then
    return false;
  end if;
  dag := (data ->> 'dato')::date;
  return dag >= personal.i_dag(fagmiljo)
    and personal.er_oppgave((personal.oppsett_for(fagmiljo, dag)).regler, data ->> 'status')
    and exists (
      select 1 from personal.oppforinger o
      where o.medarbeider_id = medarbeider and o.dato = dag and o.fagmiljo_id = fagmiljo and o.status_id = data ->> 'status'
    )
    and exists (
      select 1 from personal.paaminnelser p
      where p.fagmiljo_id = fagmiljo and p.bruker_id = bruker and p.status_id = data ->> 'status'
        and p.dager_foer = (data ->> 'dager')::smallint and p.kl = (data ->> 'kl')::time
    );
end;
$function$;

CREATE OR REPLACE FUNCTION personal.varselmottakere(fagmiljo uuid, medarbeider uuid)
 RETURNS SETOF uuid
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select x.b from (
    select m.bruker_id as b from personal.medarbeidere m
    where m.id = varselmottakere.medarbeider and m.fagmiljo_id = varselmottakere.fagmiljo and m.bruker_id is not null
    union
    select v.bruker_id from personal.vis_som v
    where v.fagmiljo_id = varselmottakere.fagmiljo and v.medarbeider_id = varselmottakere.medarbeider
  ) x
  where personal.meg(varselmottakere.fagmiljo, x.b) = varselmottakere.medarbeider
  order by x.b
$function$;

CREATE OR REPLACE FUNCTION personal.varsler_oppforinger()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  celler jsonb;
  rader jsonb;
begin
  if tg_op = 'INSERT' then
    select jsonb_agg(jsonb_build_object('fagmiljo_id', n.fagmiljo_id, 'medarbeider_id', n.medarbeider_id, 'dato', n.dato, 'etter', n.status_id)),
           jsonb_agg(to_jsonb(n) || '{"fortegn": -1}'::jsonb)
    into celler, rader from nye n;
  elsif tg_op = 'DELETE' then
    select jsonb_agg(jsonb_build_object('fagmiljo_id', g.fagmiljo_id, 'medarbeider_id', g.medarbeider_id, 'dato', g.dato, 'foer', g.status_id)),
           jsonb_agg(to_jsonb(g) || '{"fortegn": 1}'::jsonb)
    into celler, rader from gamle g;
  else
    -- Flyttes en registrering til en annen celle, er begge cellene endret.
    select jsonb_agg(c.celle) into celler
    from nye n
    join gamle g on g.id = n.id
    cross join lateral (
      select jsonb_build_object('fagmiljo_id', n.fagmiljo_id, 'medarbeider_id', n.medarbeider_id, 'dato', n.dato, 'etter', n.status_id,
                                'foer', case when (g.medarbeider_id, g.dato) = (n.medarbeider_id, n.dato) then g.status_id end)
      union all
      select jsonb_build_object('fagmiljo_id', g.fagmiljo_id, 'medarbeider_id', g.medarbeider_id, 'dato', g.dato, 'foer', g.status_id)
      where (g.medarbeider_id, g.dato) <> (n.medarbeider_id, n.dato)
    ) c (celle)
    where (n.medarbeider_id, n.dato, n.status_id, n.fra_min, n.til_min) is distinct from (g.medarbeider_id, g.dato, g.status_id, g.fra_min, g.til_min);
    -- En ny status får en ny ID (`personal.skriv_kalender_rader`): den gamle
    -- raden er da borte og den nye ny, som ved sletting og innlegging. Før
    -- #691 ga det ingenting i køen, så påminnelsene ble ikke planlagt på nytt.
    select coalesce(celler, '[]'::jsonb) || coalesce(jsonb_agg(c.celle), '[]'::jsonb) into celler
    from (
      select jsonb_build_object('fagmiljo_id', n.fagmiljo_id, 'medarbeider_id', n.medarbeider_id, 'dato', n.dato, 'etter', n.status_id)
      from nye n where not exists (select 1 from gamle g where g.id = n.id)
      union all
      select jsonb_build_object('fagmiljo_id', g.fagmiljo_id, 'medarbeider_id', g.medarbeider_id, 'dato', g.dato, 'foer', g.status_id)
      from gamle g where not exists (select 1 from nye n where n.id = g.id)
    ) c (celle);
    if jsonb_array_length(celler) = 0 then
      celler := null;
    end if;
    if celler is not null then
      select jsonb_agg(x.r) into rader from (
        select to_jsonb(n) || '{"fortegn": -1}'::jsonb from nye n
        union all
        select to_jsonb(g) || '{"fortegn": 1}'::jsonb from gamle g
      ) x (r);
    end if;
  end if;
  if celler is not null then
    perform personal.koe_celler(celler, coalesce(rader, '[]'::jsonb));
  end if;
  return null;
end;
$function$;

CREATE OR REPLACE FUNCTION personal.varsler_ved_slutt()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  celler jsonb;
  r record;
  varsel jsonb;
begin
  with tatt as (
    delete from personal.varselko k where k.transaksjon = pg_current_xact_id()
    returning k.fagmiljo_id, k.medarbeider_id, k.dato, k.oppgave_endret, k.aktor, k.oppgaver_endring
  )
  select jsonb_agg(to_jsonb(t)) into celler
  from tatt t
  where t.dato >= personal.i_dag(t.fagmiljo_id);
  if celler is null then
    return null;
  end if;

  for r in
    select k.fagmiljo_id, b.b, k.dato
    from jsonb_to_recordset(celler) k (fagmiljo_id uuid, medarbeider_id uuid, dato date, oppgave_endret boolean, aktor uuid)
    cross join lateral personal.varselmottakere(k.fagmiljo_id, k.medarbeider_id) b (b)
    group by k.fagmiljo_id, b.b, k.dato
    order by k.fagmiljo_id, b.b, k.dato
  loop
    perform personal.las_paaminnelser(r.fagmiljo_id, r.b, false);
    if exists (select 1 from personal.paaminnelser p where p.fagmiljo_id = r.fagmiljo_id and p.bruker_id = r.b) then
      perform personal.planlegg_paaminnelser(r.fagmiljo_id, r.b, r.dato);
    end if;
  end loop;

  for r in
    select k.fagmiljo_id, b.b, min(k.medarbeider_id::text)::uuid as medarbeider,
           jsonb_object_agg(k.dato::text, personal.oppgaver_foer(k.fagmiljo_id, k.medarbeider_id, k.dato, k.oppgaver_endring)) as grunnlag
    from jsonb_to_recordset(celler) k (fagmiljo_id uuid, medarbeider_id uuid, dato date, oppgave_endret boolean, aktor uuid, oppgaver_endring jsonb)
    cross join lateral personal.varselmottakere(k.fagmiljo_id, k.medarbeider_id) b (b)
    where k.oppgave_endret and k.aktor is distinct from b.b and intern.enhetsvarselvalg_pa('kalenderendring', b.b)
      -- En vaktforespørsel som er gjennomført, har sine egne varsler (#1242), så ingen får to.
      and current_setting('personal.opphav', true) is distinct from 'vaktforesporsel'
    group by k.fagmiljo_id, b.b
    order by k.fagmiljo_id, b.b
  loop
    perform pg_advisory_xact_lock(hashtextextended('personal.endringsvarsel:' || r.fagmiljo_id || ':' || r.b, 0));
    varsel := personal.endringsvarsel(r.fagmiljo_id, r.b, r.medarbeider, r.grunnlag);
    if varsel is not null then
      perform intern.planlegg_enhetsvarsler('kalenderendring', jsonb_build_array(varsel));
    end if;
  end loop;
  return null;
end;
$function$;

CREATE OR REPLACE FUNCTION personal.virkningsstempel(fagmiljo uuid)
 RETURNS text
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  with dag as (select personal.i_dag(virkningsstempel.fagmiljo) as d)
  select md5(concat_ws('|',
    (select d from dag),
    (personal.gjeldende_oppsett(virkningsstempel.fagmiljo)).versjon,
    (
      select string_agg(k.slag || ':' || coalesce(k.maned::text, '') || ':' || k.siste_endring::text, ',' order by k.slag, k.maned nulls first)
      from public.personal_klokker k
      where k.fagmiljo_id = virkningsstempel.fagmiljo
        and k.slag <> 'aktiviteter'
        and (k.maned is null or k.maned >= date_trunc('month', (select d from dag))::date)
    )
  ))
$function$;

CREATE OR REPLACE FUNCTION personal.vis_som_json(fagmiljo uuid, bruker uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select case when f.testmiljo then jsonb_build_object(
    'rolle', personal.rolle(f.id, vis_som_json.bruker),
    'reell_rolle', personal.reell_rolle(f.id, vis_som_json.bruker),
    'vis_som', (
      select jsonb_build_object('rolle', v.rolle, 'medarbeider', v.medarbeider_id)
      from personal.vis_som v where v.bruker_id = vis_som_json.bruker and v.fagmiljo_id = f.id
    ),
    'meg', personal.meg(f.id, vis_som_json.bruker)
  ) end
  from public.fagmiljoer f where f.id = vis_som_json.fagmiljo
$function$;

CREATE OR REPLACE FUNCTION personal.viser_oppgave(fagmiljo uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select coalesce((select v.oppgave_og_dag from personal.varselinnhold v where v.fagmiljo_id = viser_oppgave.fagmiljo), false)
$function$;

CREATE OR REPLACE FUNCTION personal.visningsrang(regler jsonb, status text)
 RETURNS integer
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$
  select coalesce(
    (select (p.n - 1)::integer from jsonb_array_elements_text(coalesce(regler -> 'displayPriority', '[]'::jsonb)) with ordinality p (s, n)
     where p.s = coalesce(personal.statusdef(regler, visningsrang.status) ->> 'variantOf', visningsrang.status) limit 1),
    jsonb_array_length(coalesce(regler -> 'displayPriority', '[]'::jsonb)) + personal.katalogplass(regler, visningsrang.status))
$function$;
