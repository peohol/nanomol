-- Gjenopprettingen (#1154, del av revisjonen #1072; Peders vedtak 20.12.2026
-- til spørsmål 6 og 14 i #1115, A-REV-06 og A-REV-14).
--
-- 1. «Gjenopprett» i Endringer (fanen Ferie) godkjenner også datoene der
--    ferien står igjen uten godkjenning, for eksempel etter at en publisert
--    vakt erstattet godkjent ferie og publiseringen ble trukket tilbake
--    (A2F-08). Registreringen som står, røres ikke; datoen får godkjenningen
--    fra vedtaket igjen. `personal.feriesak_json` sier hvilke av de
--    gjenopprettbare datoene det gjelder (`uten_godkjenning`), så dialogen
--    kan si det.
-- 2. En gjenoppretting fra endringshistorikken erstatter ikke en status fra
--    en felles aktivitet (docs/personal.md §8.7, A2H-08). Planen
--    (`planleggPeriode`) utelater dagene, også med «Erstatt».
--    `personal.skriv_statusserie` lar statusen fra aktiviteten stå på en dato
--    som er valgt bort (`utelat`): før fylte serien datoen likevel, så også
--    «Behold som unntak» i en vanlig periodeendring overstyrte statusen fra
--    aktiviteten. `public.personal_gjenopprett` avviser en gjenoppretting som
--    ville tatt ut en status fra en aktivitet, uansett hvordan planen er
--    regnet.
--
-- Funksjonene er skrevet fra gjeldende definisjon (`npm run db:vis`), med
-- bare endringene over.

-- --- 1. «Gjenopprett» i Endringer -------------------------------------------------------------

-- Om feriestatusen står hos medarbeideren på datoen uten godkjenning. I
-- plpgsql, siden den kalles per dato fra andre funksjoner.
create function personal.ferie_uten_godkjenning(medarbeider uuid, dato date, feriestatus text)
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  return exists (
      select 1 from personal.oppforinger o
      where o.medarbeider_id = ferie_uten_godkjenning.medarbeider and o.dato = ferie_uten_godkjenning.dato
        and o.status_id = ferie_uten_godkjenning.feriestatus and o.aktivitet_rot is null)
    and not exists (
      select 1 from personal.feriegodkjenninger g
      where g.medarbeider_id = ferie_uten_godkjenning.medarbeider and g.dato = ferie_uten_godkjenning.dato);
end;
$$;

revoke all on function personal.ferie_uten_godkjenning(uuid, date, text) from public, anon, authenticated, service_role;

-- Datoene i en åpen sak som kan gjenopprettes: fjernet, ikke gjenopprettet og
-- fra i dag, og enten ledige eller med ferien stående uten godkjenning, så
-- lenge vedtaket står.
create or replace function personal.feriesak_gjenopprettbare(s personal.feriesaker)
returns date[]
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  feriestatus constant text := personal.ferieoppsett(s.fagmiljo_id) ->> 'vacationStatus';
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
$$;

-- En sak som JSON, til fanen: `uten_godkjenning` er de av datoene som kan
-- gjenopprettes, der ferien alt står og bare godkjenningen kommer tilbake.
create or replace function personal.feriesak_json(s personal.feriesaker)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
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
$$;

-- Gjenoppretter den godkjente ferien på datoene klienten viste (`datoer`, de
-- som kan gjenopprettes): feriestatusen igjen på de ledige datoene, og
-- godkjenningen fra det samme vedtaket på alle, også der ferien alt står uten
-- godkjenning (den registreringen røres ikke). Er saken eller kalenderen
-- endret siden, PT409. Er alle de fjernede datoene gjenopprettet, er saken
-- avklart. Gir saken.
create or replace function public.personal_gjenopprett_feriesak(fagmiljo uuid, sak uuid, datoer date[])
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  aktor constant uuid := (select auth.uid());
  innst jsonb;
  s personal.feriesaker;
  ds date[];
  ledige date[];
begin
  perform personal.krev_skrivetilgang(personal_gjenopprett_feriesak.fagmiljo, 'view');
  perform personal.krev_ferieansvar(personal_gjenopprett_feriesak.fagmiljo);
  if coalesce(cardinality(personal_gjenopprett_feriesak.datoer), 0) = 0 then
    raise exception 'Datoene mangler.' using errcode = '22023';
  end if;
  innst := personal.ferieoppsett(personal_gjenopprett_feriesak.fagmiljo);
  if innst is null then
    raise exception 'Fagmiljøet har ikke ferieplanlegging i oppsettet.' using errcode = '22023';
  end if;
  select * into s from personal.feriesaker x
  where x.id = personal_gjenopprett_feriesak.sak and x.fagmiljo_id = personal_gjenopprett_feriesak.fagmiljo;
  if not found then
    raise exception 'Ukjent sak.' using errcode = '22023';
  end if;

  perform set_config('personal.ferievedtak', 'ja', true);
  -- Låsene i samme rekkefølge som en endring i kalenderen: oppsettet, datoene, så ønskene.
  perform personal.las_oppsett(personal_gjenopprett_feriesak.fagmiljo);
  perform personal.las_dag(personal_gjenopprett_feriesak.fagmiljo, d) from (select distinct d from unnest(s.fjernet) d order by 1) x;
  perform personal.las_ferieonsker(s.medarbeider_id);
  select * into s from personal.feriesaker x where x.id = s.id for update;

  ds := personal.feriesak_gjenopprettbare(s);
  if ds is distinct from array(select distinct d from unnest(personal_gjenopprett_feriesak.datoer) d order by 1) then
    raise exception 'Kalenderen eller saken er endret siden den ble hentet. Hent den på nytt.' using errcode = 'PT409';
  end if;

  -- Bare de ledige datoene skrives: der ferien alt står, beholder registreringen klokkeslettet og merknaden.
  ledige := array(select d from unnest(ds) d where personal.ferie_ledig(s.medarbeider_id, d) order by d);
  if cardinality(ledige) > 0 then
    perform personal.skriv_kalender_internt(personal_gjenopprett_feriesak.fagmiljo, (
      select jsonb_agg(jsonb_build_object('medarbeider', s.medarbeider_id, 'dato', d, 'status', innst ->> 'vacationStatus') order by d)
      from unnest(ledige) d));
  end if;
  insert into personal.feriegodkjenninger (medarbeider_id, dato, fagmiljo_id, vedtak_id)
  select s.medarbeider_id, d, personal_gjenopprett_feriesak.fagmiljo, s.vedtak_id from unnest(ds) d
  on conflict (medarbeider_id, dato) do update set vedtak_id = excluded.vedtak_id;

  update personal.feriesaker x
  set gjenopprettet = array(select distinct d from unnest(x.gjenopprettet || ds) d order by 1),
    avklart_kl = case when x.fjernet <@ (x.gjenopprettet || ds) then now() end,
    avklart_av = case when x.fjernet <@ (x.gjenopprettet || ds) then aktor end,
    avklart_som = case when x.fjernet <@ (x.gjenopprettet || ds) then personal.meg(personal_gjenopprett_feriesak.fagmiljo, aktor) end
  where x.id = s.id
  returning * into s;
  return personal.feriesak_json(s);
end;
$$;

-- --- 2. Gjenopprettingen fra historikken og statusene fra felles aktiviteter ------------------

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
  -- En serie laget fra en registrering begynner på den (#752): en regel som
  -- hopper over datoen (hver ukedag fra en lørdag), ville latt den stå utenfor
  -- serien, også når hele serien slettes.
  if kilde ? 'revisjon' and not frigi and kilderad is null
     and not exists (select 1 from personal.serie_maal(s.id, kildedato, kildedato)) then
    raise exception 'Gjentakelsen må ta med datoen den lages fra.' using errcode = '22023';
  end if;

  -- En serieperiode tar inn en registrering med den samme statusen (#860 A).
  regler := (personal.gjeldende_oppsett(s.fagmiljo_id)).regler;
  periode := personal.periodeform(s.id, regler) is not null;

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
