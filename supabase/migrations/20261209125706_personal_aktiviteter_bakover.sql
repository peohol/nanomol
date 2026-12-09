-- Personal: aktiviteter kan legges til, endres og slettes også på datoer før
-- i dag (#841, docs/personal-aktiviteter.md §13).
--
-- Før gjaldt «ingen dato før i dag» for alle aktivitetskommandoene (punkt 5 i
-- 20261204160000_personal_aktiviteter.sql). Nå gjelder de samme rettighetene
-- bakover som fremover: alle med funksjonen kan opprette, eieren og den
-- lokale administratoren endrer, sletter, lar en forekomst følge serien igjen
-- og angrer. Bare dette står igjen av grensen ved i dag:
--
-- - «Hele serien» gjelder fortsatt fra i dag, og velges bare fra en
--   forekomst som faktisk er fra i dag (22023 ellers). Fra en tidligere
--   forekomst gjelder «Denne og alle fremtidige» fra datoen den har, også de
--   tidligere datoene etter den.
-- - En ny gjentakelse eller dato kan ikke begynne før delen den erstatter
--   (`gyldig_fra`), så delene ikke overlapper, og i «Hele serien» ikke før i
--   dag.
-- - Overføringen av eierskapet gjelder fortsatt fra i dag
--   (`personal_overfor_aktivitet` er uendret).
-- - Statusene en aktivitet gir, regnes fortsatt bare fra i dag.
--
-- `personal.krev_gyldig_aktivitet` får `null` som dagen den kontrollerer
-- starten mot: da kontrolleres bare innholdet (funksjonen er uendret, så en
-- annen migrasjon kan erstatte den uten å ta tilbake grensen).
--
-- Funksjonene erstattes med den samme koden bortsett fra datogrensene;
-- rettighetene (grant) står. Ingen data endres.
--
-- Tilbakeføring: en ny migrasjon med funksjonene slik de står i
-- 20261204190000_personal_aktivitetseier_vis_som.sql
-- (`personal_opprett_aktivitet`, `personal_endre_aktivitet`,
-- `personal_angre_aktivitet`) og 20261204160000_personal_aktiviteter.sql
-- (`personal_slett_aktivitet`, `personal_gjenopprett_aktivitet`).

create or replace function public.personal_opprett_aktivitet(fagmiljo uuid, aktivitet jsonb)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  meg constant uuid := (select auth.uid());
  s personal.aktivitetsserier;
begin
  perform personal.krev_skrivetilgang(personal_opprett_aktivitet.fagmiljo, 'createActivity');
  perform intern.krev_funksjon('personal-aktiviteter', personal_opprett_aktivitet.fagmiljo);
  perform personal.krev_gyldig_aktivitet(personal_opprett_aktivitet.fagmiljo, personal_opprett_aktivitet.aktivitet, null);
  s.id := gen_random_uuid();
  s.rot := s.id;
  s.omfang_type := 'fagmiljo';
  s.fagmiljo_id := personal_opprett_aktivitet.fagmiljo;
  s.eier := meg;
  -- I et testmiljø: medarbeideren fra «Vis som», så eierskapet følger den og ikke bare kontoen.
  s.eier_som := personal.simulert_medarbeider(personal_opprett_aktivitet.fagmiljo, meg);
  s.opprettet_av := meg;
  s.opprettet_kl := now();
  s := personal.med_aktivitet(s, personal_opprett_aktivitet.fagmiljo, personal_opprett_aktivitet.aktivitet);
  insert into personal.aktivitetsserier select s.*;
  return personal.logg_aktivitet(personal_opprett_aktivitet.fagmiljo, s.rot, 'opprettet', null, s.start, null);
end;
$$;

create or replace function public.personal_endre_aktivitet(fagmiljo uuid, serie uuid, revisjon integer, omfang text, dato date, aktivitet jsonb)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  i_dag date;
  s personal.aktivitetsserier;
  vist personal.aktivitetsserier;
  ny personal.aktivitetsserier;
  m personal.aktivitetsserier;
  n personal.aktivitetsserier;
  seg personal.aktivitetsserier;
  senere personal.aktivitetsserier[];
  felt text[];
  slutt date;
  foer jsonb;
  d date;
  o date;
  fra date;
  start constant date := (personal_endre_aktivitet.aktivitet ->> 'start')::date;
  gammel text;
begin
  perform personal.krev_skrivetilgang(personal_endre_aktivitet.fagmiljo, 'createActivity');
  perform intern.krev_funksjon('personal-aktiviteter', personal_endre_aktivitet.fagmiljo);
  perform personal.krev_endringsomfang(personal_endre_aktivitet.omfang);
  s := personal.las_aktivitet(personal_endre_aktivitet.fagmiljo, personal_endre_aktivitet.serie, personal_endre_aktivitet.revisjon);
  i_dag := personal.i_dag(personal_endre_aktivitet.fagmiljo);
  gammel := (select k.nokkel from personal.aktivitetskategorier k where k.id = s.kategori_id);
  foer := personal.rot_json(s.rot, false);

  if s.regel is null then
    if personal_endre_aktivitet.omfang <> 'hele' and personal_endre_aktivitet.omfang <> 'bare_denne' then
      raise exception 'En enkelt aktivitet endres i sin helhet.' using errcode = '22023';
    end if;
    perform personal.krev_gyldig_aktivitet(personal_endre_aktivitet.fagmiljo, personal_endre_aktivitet.aktivitet, null, gammel);
    n := personal.med_aktivitet(s, personal_endre_aktivitet.fagmiljo, personal_endre_aktivitet.aktivitet);
    n.regel := case when s.opprinnelig is null then n.regel end;
    n := personal.lagre_aktivitet(n);
    d := least(s.start, n.start);

  elsif personal_endre_aktivitet.omfang = 'bare_denne' then
    d := personal.effektiv_dato(s, personal_endre_aktivitet.dato);
    if d is null then
      raise exception 'Forekomsten finnes ikke i serien.' using errcode = '22023';
    end if;
    perform personal.krev_gyldig_aktivitet(personal_endre_aktivitet.fagmiljo, personal_endre_aktivitet.aktivitet - 'regel', null, gammel);
    n := personal.med_aktivitet(s, personal_endre_aktivitet.fagmiljo, personal_endre_aktivitet.aktivitet);
    insert into personal.aktivitetsunntak as u (serie_id, dato, art, ny_dato, dager, fra_min, til_min, kategori_id, tittel, beskrivelse, malgruppe)
    values (s.id, personal_endre_aktivitet.dato, 'endret', n.start, n.dager, n.fra_min, n.til_min, n.kategori_id, n.tittel, n.beskrivelse, n.malgruppe)
    on conflict on constraint aktivitetsunntak_pkey do update
    set art = excluded.art, ny_dato = excluded.ny_dato, dager = excluded.dager, fra_min = excluded.fra_min, til_min = excluded.til_min,
      kategori_id = excluded.kategori_id, tittel = excluded.tittel, beskrivelse = excluded.beskrivelse, malgruppe = excluded.malgruppe;
    d := least(d, n.start);

  else
    -- Forekomsten som ble åpnet, slik den ble vist, og omfanget etter datoen
    -- den faktisk har («denne og alle fremtidige») eller fra i dag («hele»).
    o := coalesce(personal_endre_aktivitet.dato, personal.forste_aktivitetsdato(s, i_dag));
    vist := personal.forekomst(s, o);
    if vist.id is null then
      raise exception 'Forekomsten finnes ikke i serien.' using errcode = '22023';
    end if;
    if personal_endre_aktivitet.omfang = 'hele' and vist.start < i_dag then
      raise exception 'Hele serien endres fra i dag. Velg «Denne og alle fremtidige» for en tidligere dato.' using errcode = '22023';
    end if;
    perform personal.krev_gyldig_aktivitet(personal_endre_aktivitet.fagmiljo, personal_endre_aktivitet.aktivitet, null, gammel);
    fra := case when personal_endre_aktivitet.omfang = 'fremtidige' then vist.start else i_dag end;
    ny := personal.med_aktivitet(s, personal_endre_aktivitet.fagmiljo, personal_endre_aktivitet.aktivitet);
    felt := personal.endrede_felt(vist, ny);
    m := personal.segment_fra(s, fra);
    d := least(fra, start);
    if ny.regel is not distinct from s.regel and start = vist.start then
      -- Bare det som er endret: hver del fra datoen beholder sin regel, sitt
      -- anker og sin eier, og forekomstene som er flyttet eller står for seg
      -- selv, sin dato.
      if m.id is not null and cardinality(felt) > 0 then
        senere := array(select personal.senere_segmenter(m));
        n := personal.del_aktivitet(m, fra);
        perform personal.lagre_aktivitet(personal.med_felt(n, ny, felt));
        foreach seg in array senere loop
          perform personal.lagre_aktivitet(personal.med_felt(seg, ny, felt));
        end loop;
      end if;
      perform personal.endre_forekomster(s, fra, ny, felt);
    else
      if m.id is null then
        raise exception 'Serien har ingen forekomster å gi en ny gjentakelse eller dato. Lag en ny aktivitet.' using errcode = '22023';
      end if;
      senere := array(select personal.senere_segmenter(m));
      -- Eieridentiteten, ikke bare kontoen: den samme kontoen med og uten en medarbeider fra «Vis som» er to eiere.
      if exists (select 1 from unnest(senere) z where personal.eierident(z.eier, z.eier_som) is distinct from personal.eierident(m.eier, m.eier_som)) then
        raise exception 'Gjentakelsen og datoen kan ikke endres over et bytte av eier. Endre teksten og tiden, eller endre fra datoen den nye eieren begynner.' using errcode = '22023';
      end if;
      -- Forekomsten som ble åpnet, erstattes av den nye serien: står den i
      -- delen før (flyttet over datoen), slettes den; ellers følger den den
      -- nye regelen.
      if o < fra then
        update personal.aktivitetsunntak x
        set art = 'slettet', ny_dato = null, dager = null, fra_min = null, til_min = null, kategori_id = null, tittel = null, beskrivelse = null, malgruppe = null
        where x.serie_id = s.id and x.dato = o and x.art = 'endret';
      else
        delete from personal.aktivitetsunntak x where x.serie_id = s.id and x.dato = o and x.art = 'endret';
      end if;
      -- En forekomst flyttet fra datoen eller senere til før den står for seg selv.
      perform personal.los_forekomst(f.serie, f.dato, (f.serie).eier) from personal.flyttet_over(s, fra) f where not f.etter;
      n := personal.del_aktivitet((select x from personal.aktivitetsserier x where x.id = m.id), fra);
      -- Den nye delen begynner ikke før delen den erstatter, og «hele serien» ikke før i dag.
      if start < greatest(n.gyldig_fra, case when personal_endre_aktivitet.omfang = 'hele' then i_dag end) then
        raise exception 'Datoen må være fra og med %.', to_char(greatest(n.gyldig_fra, case when personal_endre_aktivitet.omfang = 'hele' then i_dag end), 'DD.MM.YYYY') using errcode = '22023';
      end if;
      -- De senere delene går inn i den nye (samme eier); unntakene som
      -- fortsatt er forekomster, og identitetene som er brukt, står. Slutten
      -- roten har fått (en sletting fra en dato), står.
      slutt := coalesce((select z.slutt from unnest(senere) z order by coalesce(z.gyldig_fra, z.start) desc limit 1), case when cardinality(senere) = 0 then n.slutt end);
      n := personal.med_aktivitet(n, personal_endre_aktivitet.fagmiljo, personal_endre_aktivitet.aktivitet);
      n.gyldig_fra := null;
      n.slutt := case when n.regel is not null then slutt end;
      if n.slutt < n.start then
        raise exception 'Datoen er etter seriens slutt (%).', to_char(n.slutt, 'DD.MM.YYYY') using errcode = '22023';
      end if;
      n := personal.lagre_aktivitet(n);
      update personal.aktivitetsunntak u set serie_id = n.id
      where u.serie_id = any (array(select z.id from unnest(senere) z))
        and (u.art = 'utlost' or (n.regel is not null and personal.er_aktivitetsdato(n, u.dato)));
      delete from personal.aktivitetsserier z where z.id = any (array(select w.id from unnest(senere) w));
      perform personal.endre_forekomster(n, fra, ny, felt);
    end if;
  end if;

  return personal.logg_aktivitet(personal_endre_aktivitet.fagmiljo, s.rot, 'endret', personal_endre_aktivitet.omfang, d, foer);
end;
$$;

create or replace function public.personal_slett_aktivitet(fagmiljo uuid, serie uuid, revisjon integer, omfang text, dato date)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  i_dag date;
  s personal.aktivitetsserier;
  m personal.aktivitetsserier;
  vist personal.aktivitetsserier;
  f record;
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
    m := personal.segment_fra(s, fra);
    -- De flyttede forekomstene følger den faktiske datoen.
    for f in select * from personal.flyttet_over(s, fra) loop
      noe := noe or f.etter;
      if f.etter then
        update personal.aktivitetsunntak x
        set art = 'slettet', ny_dato = null, dager = null, fra_min = null, til_min = null, kategori_id = null, tittel = null, beskrivelse = null, malgruppe = null
        where x.serie_id = (f.serie).id and x.dato = f.dato;
      else
        perform personal.los_forekomst(f.serie, f.dato, (f.serie).eier);
      end if;
    end loop;
    delete from personal.aktivitetsserier x where x.id in (select y.id from personal.utloste_fra(s, fra) y);
    noe := noe or found;
    if m.id is not null then
      noe := true;
      delete from personal.aktivitetsserier x where x.id = any (array(select y.id from personal.senere_segmenter(m) y));
      delete from personal.aktivitetsunntak u where u.serie_id = m.id and u.dato >= fra;
      if personal.forste_aktivitetsdato(m, personal.aktivitetens_fra(m)) >= fra then
        delete from personal.aktivitetsserier x where x.id = m.id;
      else
        update personal.aktivitetsserier x
        set slutt = fra - 1, endret_av = (select auth.uid()), endret_kl = now()
        where x.id = m.id;
      end if;
    end if;
    if not noe then
      raise exception 'Serien har ingen forekomster fra datoen.' using errcode = '22023';
    end if;
  end if;

  return personal.logg_aktivitet(personal_slett_aktivitet.fagmiljo, s.rot, 'slettet', personal_slett_aktivitet.omfang, d, foer);
end;
$$;

create or replace function public.personal_gjenopprett_aktivitet(fagmiljo uuid, serie uuid, revisjon integer, dato date)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  s personal.aktivitetsserier;
  foer jsonb;
  u personal.aktivitetsunntak;
begin
  perform personal.krev_skrivetilgang(personal_gjenopprett_aktivitet.fagmiljo, 'createActivity');
  perform intern.krev_funksjon('personal-aktiviteter', personal_gjenopprett_aktivitet.fagmiljo);
  s := personal.las_aktivitet(personal_gjenopprett_aktivitet.fagmiljo, personal_gjenopprett_aktivitet.serie, personal_gjenopprett_aktivitet.revisjon);
  select * into u from personal.aktivitetsunntak x where x.serie_id = s.id and x.dato = personal_gjenopprett_aktivitet.dato;
  if u.serie_id is null then
    raise exception 'Forekomsten følger alt serien.' using errcode = '22023';
  end if;
  if u.art = 'utlost' or exists (select 1 from personal.aktivitetsserier x where x.rot = s.rot and x.opprinnelig = u.dato) then
    raise exception 'Forekomsten står for seg selv og endres der.' using errcode = '22023';
  end if;
  foer := personal.rot_json(s.rot, false);
  delete from personal.aktivitetsunntak x where x.serie_id = s.id and x.dato = u.dato;
  return personal.logg_aktivitet(personal_gjenopprett_aktivitet.fagmiljo, s.rot, 'gjenopprettet', 'bare_denne', u.dato, foer);
end;
$$;

create or replace function public.personal_angre_aktivitet(fagmiljo uuid, logg bigint)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  meg constant uuid := (select auth.uid());
  l personal.aktivitetslogg;
  naa jsonb;
  rader text[];
  r text;
  a jsonb;
  e jsonb;
begin
  perform personal.krev_skrivetilgang(personal_angre_aktivitet.fagmiljo, 'createActivity');
  perform intern.krev_funksjon('personal-aktiviteter', personal_angre_aktivitet.fagmiljo);
  select * into l from personal.aktivitetslogg y where y.id = personal_angre_aktivitet.logg and y.fagmiljo_id = personal_angre_aktivitet.fagmiljo;
  if l.id is null then
    raise exception 'Endringen finnes ikke.' using errcode = 'P0002';
  end if;
  perform personal.las_rot(l.rot);
  naa := personal.rot_json(l.rot, false);
  rader := array(
    select x.id from (
      select v ->> 'id' as id from jsonb_array_elements(coalesce(l.foer, '[]'::jsonb)) v
      union
      select v ->> 'id' from jsonb_array_elements(coalesce(l.etter, '[]'::jsonb)) v
    ) x
    where personal.radinnhold(personal.rad_i(l.foer, x.id)) is distinct from personal.radinnhold(personal.rad_i(l.etter, x.id))
    order by x.id
  );
  foreach r in array rader loop
    if personal.radinnhold(personal.rad_i(naa, r)) is distinct from personal.radinnhold(personal.rad_i(l.etter, r)) then
      raise exception 'Aktiviteten er endret siden. Den er hentet på nytt.' using errcode = 'PT409';
    end if;
    foreach e in array array_remove(array[personal.rad_i(naa, r), personal.rad_i(l.foer, r)], null) loop
      if (personal.aktivitetsmyndighet('fagmiljo', personal_angre_aktivitet.fagmiljo, null, personal.eierident_json(e), meg)).administrere is not true then
        raise exception 'En annen del av serien har en annen eier. Be den lokale administratoren om å endre den.' using errcode = '42501';
      end if;
    end loop;
  end loop;
  if l.dato is null then
    raise exception 'Endringen kan ikke angres.' using errcode = '22023';
  end if;
  delete from personal.aktivitetsserier y where y.id = any (rader::uuid[]);
  foreach r in array rader loop
    a := personal.rad_i(l.foer, r);
    continue when a is null;
    insert into personal.aktivitetsserier (id, rot, omfang_type, fagmiljo_id, kategori_id, tittel, beskrivelse, start, gyldig_fra, slutt,
      dager, fra_min, til_min, regel, malgruppe, eier, eier_som, opprettet_av, opprettet_kl, endret_av, endret_kl, opprinnelig)
    values (r::uuid, l.rot, 'fagmiljo', personal_angre_aktivitet.fagmiljo,
      personal.kategori_id(personal_angre_aktivitet.fagmiljo, a -> 'kategori' ->> 'nokkel'), a ->> 'tittel', a ->> 'beskrivelse',
      (a ->> 'start')::date, (a ->> 'gyldig_fra')::date, (a ->> 'slutt')::date, (a ->> 'dager')::smallint, (a ->> 'fra')::smallint, (a ->> 'til')::smallint,
      case when jsonb_typeof(a -> 'regel') = 'object' then a -> 'regel' end, a -> 'malgruppe',
      (a -> 'eier' ->> 'id')::uuid, (a -> 'eier' ->> 'som')::uuid, (a -> 'opprettet_av' ->> 'id')::uuid, coalesce((a ->> 'opprettet_kl')::timestamptz, now()),
      meg, now(), (a ->> 'opprinnelig')::date);
    insert into personal.aktivitetsunntak (serie_id, dato, art, ny_dato, dager, fra_min, til_min, kategori_id, tittel, beskrivelse, malgruppe)
    select r::uuid, (u ->> 'dato')::date, u ->> 'art', (u ->> 'ny_dato')::date, (u ->> 'dager')::smallint, (u ->> 'fra')::smallint, (u ->> 'til')::smallint,
      case when jsonb_typeof(u -> 'kategori') = 'object' then personal.kategori_id(personal_angre_aktivitet.fagmiljo, u -> 'kategori' ->> 'nokkel') end,
      u ->> 'tittel', u ->> 'beskrivelse', case when jsonb_typeof(u -> 'malgruppe') = 'object' then u -> 'malgruppe' end
    from jsonb_array_elements(coalesce(a -> 'unntak', '[]'::jsonb)) u;
  end loop;
  begin
    return personal.logg_aktivitet(personal_angre_aktivitet.fagmiljo, l.rot, 'angret', l.omfang, l.dato, naa);
  exception when sqlstate '23514' or sqlstate '22023' then
    -- Andre deler av serien er endret siden på en måte som ikke går sammen med angringen.
    raise exception 'Aktiviteten er endret siden. Den er hentet på nytt.' using errcode = 'PT409';
  end;
end;
$$;

comment on function public.personal_endre_aktivitet(uuid, uuid, integer, text, date, jsonb) is
  'Endrer én forekomst, denne og alle fremtidige (også fra en tidligere dato), eller hele serien fra i dag (docs/personal-aktiviteter.md §9.3 og §13).';

comment on function public.personal_slett_aktivitet(uuid, uuid, integer, text, date) is
  'Sletter én forekomst, denne og alle fremtidige (også fra en tidligere dato), eller hele serien fra i dag (docs/personal-aktiviteter.md §9.3 og §13).';

comment on function public.personal_gjenopprett_aktivitet(uuid, uuid, integer, date) is
  'Lar én forekomst følge serien igjen (angrer en endring eller sletting av denne), også på en tidligere dato (docs/personal-aktiviteter.md §9.3 og §13).';
