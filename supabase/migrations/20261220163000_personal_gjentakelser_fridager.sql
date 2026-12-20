-- Gjentakelser hopper over fagmiljøets fridager (#1159, vedtak 20.12.2026 i #1115 spørsmål 12,
-- revisjonens A2V-08; docs/personal-aktiviteter.md §2.2 og §9.2).
--
-- «Hjemmekontor hver fredag» ble registrert 1. juledag, og «Morgenmøte hver hverdag» sto på
-- helligdagene. En gjentakelse går nå bare på arbeidsdager, til «Også på fridager» er valgt i
-- regelen (`fridager: true`). Regelen selv gir de samme datoene som før (`personal.gjentakelse_datoer`,
-- den felles fasiten); hvilke av dem som hoppes over, avgjøres der forekomstene skrives eller leses,
-- med arbeidskalenderen som gjelder datoen:
--
-- - en helligdag hoppes over;
-- - en helgedag eller en annen fast fridag hoppes over når regelen ikke selv peker på ukedagen
--   (hver 2. dag, hver måned den 15., hvert år): «hver uke på lørdag» står;
-- - «hver dag» gjelder alle dager, som en periode.
--
-- En dato som hoppes over, teller med i «N ganger», som en dato som er valgt bort.
--
-- Statusene: `personal.skriv_statusserie` fører fridagen som unntaket `hoppet_over`, uten konflikt.
-- En forekomst som alt står på en slik dag, tas ut neste gang gjentakelsen endres, ikke av denne
-- migrasjonen. Periodene er som før. Aktivitetene: `personal.aktivitetsforekomster` viser ikke
-- forekomsten; `personal.aktivitetsdatoer` er uendret, så forekomstenes identitet og unntakene står.
-- Ingen data endres her.

-- --- Regelen: nøkkelen `fridager` ------------------------------------------------------------

-- Forrige definisjon: 20261204100000_personal_gjentakelse.sql.
CREATE OR REPLACE FUNCTION personal.gjentakelsesfeil(start date, regel jsonb)
 RETURNS text
 LANGUAGE plpgsql
 IMMUTABLE PARALLEL SAFE
 SET search_path TO ''
AS $$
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
$$;

-- --- Fridagene -------------------------------------------------------------------------------

-- plpgsql: kalles per dato fra andre funksjoner (supabase/AGENTS.md).
create function personal.hoppes_over(regler jsonb, regel jsonb, dato date)
returns boolean
language plpgsql
immutable
set search_path = ''
as $$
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
$$;

revoke all on function personal.hoppes_over(jsonb, jsonb, date) from public, anon, authenticated, service_role;

comment on function personal.hoppes_over(jsonb, jsonb, date) is
  'Om en gjentakelse med denne regelen hopper over datoen fordi den er en fridag i arbeidskalenderen (#1159), som hopperOver i gjentakelse.ts: helligdager, og helg og andre faste fridager når regelen ikke selv peker på ukedagen; aldri for «hver dag» eller med «Også på fridager» (fridager: true).';

create function personal.seriedato_hoppes_over(serie uuid, fagmiljo uuid, dato date)
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $$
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
$$;

revoke all on function personal.seriedato_hoppes_over(uuid, uuid, date) from public, anon, authenticated, service_role;

comment on function personal.seriedato_hoppes_over(uuid, uuid, date) is
  'Om delen av statusserien som gjelder datoen, hopper over den som fridag (personal.hoppes_over). Periodene avgjør kalleren.';

-- --- Statusene: fridagen er et unntak, ikke en konflikt -----------------------------------------

-- Forrige definisjon: 20261220160000_personal_gjenoppretting_uten_godkjenning_og_aktivitet.sql (#1154).
CREATE OR REPLACE FUNCTION personal.skriv_statusserie(s personal.statusserier, fra date, til date, utelat date[], utvidelse boolean, kilde jsonb, meg uuid, egne uuid[])
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $$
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
$$;

-- --- Aktivitetene: forekomsten på en fridag vises ikke -------------------------------------------

-- Forrige definisjon: 20261204190000_personal_aktivitetseier_vis_som.sql.
CREATE OR REPLACE FUNCTION personal.aktivitetsforekomster(fagmiljo uuid, fra date, til date)
 RETURNS TABLE(serie_id uuid, rot uuid, opprinnelig date, dato date, dager smallint, fra_min smallint, til_min smallint, kategori_id uuid, tittel text, beskrivelse text, malgruppe jsonb, gjentas boolean, endret boolean, eier uuid)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $$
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
$$;
