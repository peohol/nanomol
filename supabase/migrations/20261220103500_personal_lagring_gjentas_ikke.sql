-- Den samme lagringen sendt to ganger gjentar ikke handlingen (#1109, A3-01 og A3-02; del av #1072).
--
-- Før: «Legg til» av et møte sendt to ganger (dobbeltklikk, nytt forsøk etter
-- et tapt svar, «Prøv igjen» etter et tidsavbrudd) ga to like møter samme dag.
-- En periode eller gjentakelse lagret to ganger ga to serier: for Møte og
-- Undervisning to registreringer hver dag, og for et fravær på ubestemt tid en
-- serie uten registreringer som skrev statusen tilbake etter at perioden var
-- avsluttet.
--
-- Nå: en ny registrering av en status som kan stå flere ganger samme dag, lik
-- en som alt står (samme medarbeider, dato, status, klokkeslett, merknad og
-- lås), gjør ingenting og svarer med den som står. En ny serie lik en som står
-- (samme deler, unntak bare på datoene som utelates, og registreringene
-- skrevet), gjør ingenting og svarer med den. To møter med ulikt klokkeslett eller ulik merknad samme dag
-- kan legges inn som før. For statuser som ikke kan stå flere ganger, stopper
-- kombinasjonsregelen det andre forsøket som før.
--
-- Ingen data endres av migrasjonen. Tilbakeføring: en ny migrasjon som setter
-- `personal.skriv_kalender_rader` tilbake til
-- `20261217211000_personal_flere_statuser_lagring.sql` og
-- `public.personal_lagre_statusserie` til
-- `20261210100000_personal_generelle_perioder.sql`.

-- Som i `20261217211000_personal_flere_statuser_lagring.sql`, med tillegget merket #1109.
create or replace function personal.skriv_kalender_rader(fagmiljo uuid, endringer jsonb)
returns uuid[]
language plpgsql
security definer
set search_path = ''
as $$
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
        insert into personal.oppforinger (fagmiljo_id, medarbeider_id, dato, status_id, fra_min, til_min, merknad, laast, regelversjon)
        values (m.fagmiljo_id, m.id, dag, ny_status, (e -> 'tid' ->> 'start')::smallint, (e -> 'tid' ->> 'end')::smallint, ny_merknad,
          coalesce((e ->> 'laast')::boolean, false), (personal.oppsett_for(m.fagmiljo_id, dag)).versjon)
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
$$;

-- Som i `20261210100000_personal_generelle_perioder.sql`, med tillegget merket #1109.
create or replace function public.personal_lagre_statusserie(fagmiljo uuid, medarbeider uuid, deler jsonb, kilde jsonb, utelat jsonb)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  r constant text := personal.krev_skrivetilgang(personal_lagre_statusserie.fagmiljo, 'editOwnStatus');
  -- I tillegg funksjonen, med det samme svaret som for noe som ikke finnes.
  bruker constant uuid := intern.krev_funksjon('personal-gjentakelser', personal_lagre_statusserie.fagmiljo);
  meg constant uuid := case when not personal.kan(r, 'editCalendar') then personal.meg(personal_lagre_statusserie.fagmiljo, bruker) end;
  m personal.medarbeidere;
  nye personal.statusseriedeler[];
  bort constant date[] := personal.les_utelat(utelat);
  k constant jsonb := personal.les_kilde(kilde);
  s personal.statusserier;
begin
  perform personal.las_oppsett(personal_lagre_statusserie.fagmiljo);
  select * into m from personal.medarbeidere x
  where x.id = personal_lagre_statusserie.medarbeider and x.fagmiljo_id = personal_lagre_statusserie.fagmiljo;
  if not found then
    raise exception 'Ukjent medarbeider.' using errcode = '22023';
  end if;
  if not personal.kan(r, 'editCalendar') and m.id is distinct from meg then
    raise exception 'Du kan bare endre dine egne statuser.' using errcode = '42501';
  end if;
  nye := personal.les_seriedeler(personal_lagre_statusserie.fagmiljo, deler, '{}');
  if cardinality(nye) = 0 then
    raise exception 'Gjentakelsen har feil form.' using errcode = '22023';
  end if;
  if nye[1].fra < personal.i_dag(m.fagmiljo_id) then
    raise exception 'En gjentakelse kan bare begynne i dag eller senere.' using errcode = '22023';
  end if;
  -- Også når den første datoen er forbi horisonten og ingen dato prøves ennå.
  if not personal.aktiv_fremover(m, personal.i_dag(m.fagmiljo_id)) then
    raise exception 'Medarbeideren er ikke med i planleggingen fremover.' using errcode = '22023';
  end if;
  -- #1109 (A3-01, A3-02): den samme perioden eller gjentakelsen sendt på nytt (dobbeltklikk, nytt forsøk etter et
  -- tapt svar, to faner) gjentas ikke. En serie for medarbeideren som står nøyaktig slik denne lagringen ville
  -- gitt (de samme delene, unntak bare på datoene som utelates, og registreringene skrevet, eller ingen å skrive
  -- ennå), er svaret. Ellers ville den nye serien overtatt registreringene, og den gamle stått igjen uten og
  -- skrevet statusen tilbake senere. En serie uten registreringer er ikke svaret: da prøves lagringen som vanlig.
  select y.* into s from personal.statusserier y
  where y.medarbeider_id = m.id and y.fagmiljo_id = m.fagmiljo_id
    and array(select row(d.fra, d.til, d.anker, d.status_id, d.fra_min, d.til_min, d.merknad, d.regel)::text
              from personal.statusseriedeler d where d.serie_id = y.id order by d.fra)
      = array(select row(d.fra, d.til, d.anker, d.status_id, d.fra_min, d.til_min, d.merknad, d.regel)::text
              from unnest(nye) d order by d.fra)
    and array(select u.dato from personal.statusserieunntak u where u.serie_id = y.id order by u.dato)
      = array(select distinct x from unnest(bort) x order by x)
    and (nye[1].fra > y.materialisert_til or exists (select 1 from personal.oppforinger o where o.serie = y.id))
  order by y.id
  limit 1;
  if found then
    return jsonb_build_object('serie', personal.statusserie_json(s));
  end if;
  insert into personal.statusserier (fagmiljo_id, medarbeider_id, materialisert_til, laget_av, endret_av)
  values (m.fagmiljo_id, m.id, personal.seriehorisont(m.fagmiljo_id), bruker, bruker)
  returning * into s;
  perform set_config('personal.sammenslatt', '', true);
  s := personal.sett_seriedeler(s, nye, null, null, bort, k, meg);
  return jsonb_build_object('serie', personal.etter_serieskriving(s, '{}'));
end;
$$;
