-- En ny registrering skrives med vaktfritaket i samme operasjon (#1194; oppfølging etter #1153).
--
-- Før: `personal.skriv_kalender_rader` la inn en ny registrering uten fritaket
-- og satte fritaket i en egen oppdatering rett etterpå. Det ga to rader i
-- endringsloggen. Når et avslått ferieønske ga tilbake en status med
-- administrativt vaktfritak (`personal.ferie_gi_tilbake`), så den andre raden ut
-- som en endring etter avslaget:
-- - dagen falt ut av datoene avslaget kan omgjøres for
--   (`personal.ferie_ledig_etter_avslag`), selv om ingen hadde rørt den, og
-- - en lokal administrator som ikke er ferieansvarlig, så i historikken at
--   fritaket ble satt på tidspunktet for avslaget.
--
-- Nå: fritaket står i innsettingen, så en ny registrering er én rad i loggen,
-- også i tilbakeføringen. Det gjelder alle veier inn som legger inn en ny
-- status med fritak. Oppdateringen etterpå står for registreringer som alt
-- fantes (samme status, byttet status, og den samme lagringen sendt på nytt).
--
-- Ingen data endres av migrasjonen. Tilbakeføring: en ny migrasjon som setter
-- `personal.skriv_kalender_rader` tilbake til
-- `20261220103500_personal_lagring_gjentas_ikke.sql`.

-- Som i `20261220103500_personal_lagring_gjentas_ikke.sql`, med endringen merket #1194.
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
$$;
