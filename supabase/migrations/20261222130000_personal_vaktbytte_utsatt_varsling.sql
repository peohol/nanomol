-- Personal: vaktbytte med kolleger som har fri (#1258, docs/personal.md §6.7,
-- «Bytte med en som har fri», Peder 22.12.2026).
--
-- Et bytte med en kollega som er skjermet nå, lages med en gang, og kollegaen
-- kan se og besvare det i «Min plan» og bjella. Varselet (e-post, enhet,
-- banner og vindu) kommer først når hen er tilbake, og svarfristen løper først
-- da (`varsles_kl`, `forventet_frist`). Til da er bare initiativtakerens vakt
-- reservert, og flere kan foreslå bytte med den samme vakten. Når en vakt
-- reserveres, faller byttene som ventet på den, bort (`reserver_vakter`).
--
-- Forespørsler som er sendt før dette, har `varsles_kl` null og går som før.
-- «Gi bort vakten» er uendret. Ingen data slettes.
--
-- Tilbakeføring: avslutt forespørslene med `varsles_kl`, og gjenopprett
-- funksjonene fra 20261221150100_personal_vaktforesporsler.sql,
-- 20261222050000_personal_vaktforesporsler_visning.sql og
-- 20261222083000_personal_vaktforesporsler_enklere.sql.

alter table personal.vaktforesporsler add column varsles_kl timestamptz, add column forventet_frist timestamptz;
-- validerer-eksisterende-rader: kolonnene er nye og null i alle eldre rader, og tilstandene er de samme som før pluss to nye.
alter table personal.vaktforesporsler add constraint vaktforesporsler_venter check (
  (varsles_kl is null) = (forventet_frist is null) and (varsles_kl is null or (art = 'bytte' and tilstand = 'aktiv')));
alter table personal.vaktforesporsler drop constraint vaktforesporsler_tilstand;
alter table personal.vaktforesporsler add constraint vaktforesporsler_tilstand
  check (tilstand in ('aktiv', 'gjennomfort', 'avslatt', 'utlopt', 'ingen', 'trukket', 'ugyldig', 'bortfalt', 'for_sent'));

comment on column personal.vaktforesporsler.varsles_kl is
  'Et bytte der kollegaen har fri: når hen ventes å bli varslet. Null når hen er varslet. Bare initiativtakerens vakt er reservert til da (#1258).';
comment on column personal.vaktforesporsler.forventet_frist is
  'Svarfristen kollegaen ventes å få når hen varsles; den endelige regnes fra det faktiske tidspunktet (#1258).';

create index vaktforesporsler_ventende_idx on personal.vaktforesporsler (motpart_oppforing_id) where varsles_kl is not null;
create index vaktforesporsler_motpart_idx on personal.vaktforesporsler (motpart) where varsles_kl is not null;

-- Den som kan svare: mottakeren som har den nå, og kollegaen i et bytte som venter.
create or replace function personal.krev_mottaker(fagmiljo uuid, foresporsel uuid, meg uuid)
returns personal.vaktforesporsler
language plpgsql
security definer
set search_path = ''
as $$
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
$$;

-- Avslutter en forespørsel, også mens den venter på at kollegaen er tilbake.
create or replace function personal.avslutt_vaktforesporsel(foresporsel uuid, utfall text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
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
$$;

-- Avslutter flere forespørsler med det samme utfallet. Radene og dørklokkene låses i fast rekkefølge før noe
-- avsluttes, så to samtidige avslutninger ikke kan vente på hverandre.
create function personal.avslutt_vaktforesporsler(ider uuid[], utfall text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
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
$$;

revoke all on function personal.avslutt_vaktforesporsler(uuid[], text) from public, anon, authenticated, service_role;

-- Reserverer vaktene for forespørselen (primærnøkkelen gir høyst én per vakt). Bytter som venter på at eieren av en
-- av dem er tilbake, faller bort med en gang (#1258): det er ingen venteliste, og de kommer ikke igjen.
create function personal.reserver_vakter(foresporsel uuid, vakter uuid[])
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into personal.vaktforesporsel_vakter (oppforing_id, foresporsel_id)
  select x, reserver_vakter.foresporsel from unnest(vakter) x where x is not null;
  perform personal.avslutt_vaktforesporsler(array(
    select f.id from personal.vaktforesporsler f
    where f.tilstand = 'aktiv' and f.varsles_kl is not null and f.motpart_oppforing_id = any (vakter) and f.id <> reserver_vakter.foresporsel
    order by f.opprettet_kl, f.id
  ), 'bortfalt');
end;
$$;

revoke all on function personal.reserver_vakter(uuid, uuid[]) from public, anon, authenticated, service_role;

-- Tekstene: også raden i bjella mens kollegaen har fri (`tilgjengelig`), og de to nye utfallene.
create or replace function personal.vaktforesporsel_melding(f personal.vaktforesporsler, art text, mottaker uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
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
$$;

-- Varslene: `tilgjengelig` gir bare raden i bjella.
create or replace function personal.vaktforesporsel_varsle(f personal.vaktforesporsler, art text, mottaker uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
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
$$;

-- Forespørselen slik partene ser den, med når kollegaen ventes å bli varslet.
create or replace function personal.vaktforesporsel_json(f personal.vaktforesporsler, meg uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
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
$$;

-- Endringer i kalenderen: også byttene som venter på at kollegaen er tilbake.
create or replace function personal.vaktforesporsler_etter_endring(celler jsonb, borte uuid[])
returns void
language plpgsql
security definer
set search_path = ''
as $$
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
$$;

-- Å godta, også før kollegaen er varslet.
create or replace function public.personal_godta_vaktforesporsel(fagmiljo uuid, bruker uuid, foresporsel uuid, avtrykk jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  fm constant uuid := personal_godta_vaktforesporsel.fagmiljo;
  meg uuid;
  f personal.vaktforesporsler;
  a personal.oppforinger;
  b personal.oppforinger;
  naa jsonb;
  endringer jsonb;
  d date;
begin
  perform personal.som_bruker(bruker);
  perform intern.krev_funksjon('personal-vaktforesporsler', fm);
  perform personal.krev_skrivetilgang(fm, 'view');
  meg := personal.meg(fm, bruker);
  select * into f from personal.vaktforesporsler x where x.id = personal_godta_vaktforesporsel.foresporsel and x.fagmiljo_id = fm;
  if not found then
    raise exception 'Finnes ikke.' using errcode = 'P0002';
  end if;
  perform personal.las_oppsett(fm);
  for d in select distinct x from unnest(array[f.dato, f.motpart_dato]) x where x is not null order by 1 loop
    perform personal.las_dag(fm, d);
  end loop;
  f := personal.krev_mottaker(fm, f.id, meg);
  select coalesce(jsonb_agg(jsonb_build_object('id', o.id, 'revisjon', o.revisjon) order by o.id), '[]'::jsonb) into naa
  from personal.oppforinger o
  where o.fagmiljo_id = fm and o.medarbeider_id in (f.initiativtaker, meg) and o.dato in (f.dato, f.motpart_dato);
  if naa is distinct from (
    select coalesce(jsonb_agg(jsonb_build_object('id', (x ->> 'id')::uuid, 'revisjon', (x ->> 'revisjon')::bigint) order by (x ->> 'id')::uuid), '[]'::jsonb)
    from jsonb_array_elements(coalesce(avtrykk, '[]'::jsonb)) x
  ) then
    raise exception 'Kalenderen er endret. Prøv igjen.' using errcode = 'PT409';
  end if;
  select * into a from personal.oppforinger o where o.id = f.oppforing_id and o.medarbeider_id = f.initiativtaker for update;
  if f.art = 'bytte' then
    select * into b from personal.oppforinger o where o.id = f.motpart_oppforing_id and o.medarbeider_id = meg for update;
  end if;
  if a.id is null or (f.art = 'bytte' and b.id is null) then
    raise exception 'Vakten er endret. Forespørselen gjelder ikke lenger.' using errcode = 'PT409';
  end if;
  perform set_config('personal.opphav', 'vaktforesporsel', true);
  endringer := jsonb_build_array(
    jsonb_build_object('medarbeider', f.initiativtaker, 'dato', a.dato, 'oppforing', a.id, 'status', null),
    jsonb_build_object('medarbeider', meg, 'dato', a.dato, 'oppforing', null, 'status', a.status_id, 'laast', a.laast));
  if f.art = 'bytte' then
    endringer := endringer || jsonb_build_array(
      jsonb_build_object('medarbeider', meg, 'dato', b.dato, 'oppforing', b.id, 'status', null),
      jsonb_build_object('medarbeider', f.initiativtaker, 'dato', b.dato, 'oppforing', null, 'status', b.status_id, 'laast', b.laast));
  end if;
  perform personal.skriv_kalender_rader(fm, endringer);
  perform personal.kladd_etter_vaktforesporsel(fm, endringer);
  if f.art = 'overtakelse' then
    update personal.vaktforesporsler x set overtatt_av = meg where x.id = f.id;
  end if;
  -- Godtatt før kollegaen var varslet: vakten hens var ikke reservert, og de andre byttene som ventet på den, faller bort.
  if f.varsles_kl is not null then
    perform personal.reserver_vakter(f.id, array[f.motpart_oppforing_id]);
  end if;
  perform personal.avslutt_vaktforesporsel(f.id, 'gjennomfort');
  select * into f from personal.vaktforesporsler x where x.id = f.id;
  return personal.vaktforesporsel_json(f, meg);
end;
$$;

-- Å lage en forespørsel: et bytte med en kollega som har fri, reserverer bare den egne vakten.
create or replace function public.personal_opprett_vaktforesporsel(fagmiljo uuid, bruker uuid, foresporsel jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  fm constant uuid := personal_opprett_vaktforesporsel.fagmiljo;
  art constant text := foresporsel ->> 'art';
  meg uuid;
  a personal.oppforinger;
  b personal.oppforinger;
  grense date;
  i_dag date;
  f personal.vaktforesporsler;
  d date;
begin
  perform personal.som_bruker(bruker);
  perform intern.krev_funksjon('personal-vaktforesporsler', fm);
  perform personal.krev_skrivetilgang(fm, 'view');
  meg := personal.meg(fm, bruker);
  if meg is null then
    raise exception 'Du kan bare spørre om dine egne vakter.' using errcode = '42501';
  end if;
  if art is null or art not in ('overtakelse', 'bytte') or jsonb_typeof(foresporsel -> 'sluttfrist') is distinct from 'string'
     or (art = 'bytte') <> (foresporsel ? 'motpart_oppforing')
     or (foresporsel ? 'varsling' and (art <> 'bytte' or foresporsel ? 'mottaker')) then
    raise exception 'Forespørselen har feil form.' using errcode = '22023';
  end if;
  select * into a from personal.oppforinger o where o.id = (foresporsel ->> 'oppforing')::uuid and o.fagmiljo_id = fm;
  if art = 'bytte' then
    select * into b from personal.oppforinger o where o.id = (foresporsel ->> 'motpart_oppforing')::uuid and o.fagmiljo_id = fm;
  end if;
  if a.id is null or (art = 'bytte' and b.id is null) then
    raise exception 'Vakten er endret. Hent kalenderen på nytt.' using errcode = 'PT409';
  end if;
  perform personal.las_oppsett(fm);
  for d in select distinct x from unnest(array[a.dato, b.dato]) x where x is not null order by 1 loop
    perform personal.las_dag(fm, d);
  end loop;
  select * into a from personal.oppforinger o where o.id = a.id for update;
  if art = 'bytte' then
    select * into b from personal.oppforinger o where o.id = b.id for update;
  end if;
  if a.id is null or a.revisjon <> (foresporsel ->> 'revisjon')::bigint
     or (art = 'bytte' and (b.id is null or b.revisjon <> (foresporsel ->> 'motpart_revisjon')::bigint)) then
    raise exception 'Vakten er endret. Hent kalenderen på nytt.' using errcode = 'PT409';
  end if;
  if a.medarbeider_id <> meg then
    raise exception 'Du kan bare spørre om dine egne vakter.' using errcode = '42501';
  end if;
  grense := personal.publisert_til(fm);
  i_dag := personal.i_dag(fm);
  if a.dato < i_dag or grense is null or a.dato > grense
     or (art = 'bytte' and (b.dato < i_dag or b.dato > grense or b.medarbeider_id = meg or b.status_id <> a.status_id or b.dato = a.dato)) then
    raise exception 'Vakten kan ikke gis bort eller byttes.' using errcode = '22023';
  end if;
  if exists (select 1 from personal.vaktforesporsel_vakter v where v.oppforing_id = a.id) then
    raise exception 'Vakten har alt en aktiv forespørsel.' using errcode = 'PT409';
  end if;
  -- Kollegaens vakt: som enhver annen vakt som ikke kan byttes, så ingen ser forespørselen den har (§6.7).
  if b.id is not null and exists (select 1 from personal.vaktforesporsel_vakter v where v.oppforing_id = b.id) then
    raise exception 'Vakten kan ikke gis bort eller byttes.' using errcode = '22023';
  end if;
  if (foresporsel ->> 'sluttfrist')::timestamptz <= now() then
    raise exception 'Det er for kort tid til vakten. Kontakt vaktplanansvarlig.' using errcode = '22023';
  end if;
  insert into personal.vaktforesporsler (fagmiljo_id, art, initiativtaker, oppforing_id, dato, status_id, motpart, motpart_oppforing_id, motpart_dato, sluttfrist, vurderes_kl, varsles_kl, forventet_frist)
  values (fm, art, meg, a.id, a.dato, a.status_id, b.medarbeider_id, b.id, b.dato, (foresporsel ->> 'sluttfrist')::timestamptz,
    coalesce((foresporsel ->> 'vurderes')::timestamptz, now()),
    (foresporsel -> 'varsling' ->> 'kl')::timestamptz, (foresporsel -> 'varsling' ->> 'frist')::timestamptz)
  returning * into f;
  -- Bare den egne vakten til kollegaen er varslet: til da disponerer hen vakten sin fritt (#1258).
  perform personal.reserver_vakter(f.id, array[a.id, case when f.varsles_kl is null then b.id end]);
  if foresporsel ? 'mottaker' then
    if art = 'bytte' and (foresporsel -> 'mottaker' ->> 'medarbeider')::uuid <> b.medarbeider_id then
      raise exception 'Forespørselen har feil form.' using errcode = '22023';
    end if;
    perform personal.spor_vaktforesporsel(f, (foresporsel -> 'mottaker' ->> 'medarbeider')::uuid, (foresporsel -> 'mottaker' ->> 'svarfrist')::timestamptz);
  elsif f.varsles_kl is not null then
    if f.varsles_kl <= now() or f.forventet_frist is null or f.forventet_frist <= f.varsles_kl or f.forventet_frist > f.sluttfrist then
      raise exception 'Forespørselen har feil form.' using errcode = '22023';
    end if;
    perform personal.vaktforesporsel_varsle(f, 'tilgjengelig', f.motpart);
    perform personal.ring_foresporsler(fm, array[f.motpart]);
  elsif art = 'bytte' then
    raise exception 'Forespørselen har feil form.' using errcode = '22023';
  end if;
  perform personal.ring_foresporsler(fm, array[meg]);
  select * into f from personal.vaktforesporsler x where x.id = f.id;
  return personal.vaktforesporsel_json(f, meg);
end;
$$;

-- Serverens steg: å varsle kollegaen når hen er tilbake, flytte varselet, eller forlenge fristen.
create or replace function public.personal_vaktforesporsel_steg(fagmiljo uuid, foresporsel uuid, forventet jsonb, steg jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  f personal.vaktforesporsler;
  aktiv uuid;
  spurt integer;
  d date;
begin
  -- Kollegaen varsles, og vakten hens reserveres: dagene låses før forespørselen, som når en ny lages eller godtas,
  -- så to forespørsler om den samme vakten aldri reserverer den samtidig.
  if steg ? 'varsle' then
    perform personal.las_oppsett(personal_vaktforesporsel_steg.fagmiljo);
    for d in
      select distinct y from personal.vaktforesporsler x cross join lateral unnest(array[x.dato, x.motpart_dato]) y
      where x.id = personal_vaktforesporsel_steg.foresporsel and x.fagmiljo_id = personal_vaktforesporsel_steg.fagmiljo and y is not null order by 1
    loop
      perform personal.las_dag(personal_vaktforesporsel_steg.fagmiljo, d);
    end loop;
  end if;
  select * into f from personal.vaktforesporsler x
  where x.id = personal_vaktforesporsel_steg.foresporsel and x.fagmiljo_id = personal_vaktforesporsel_steg.fagmiljo for update;
  if not found or f.tilstand <> 'aktiv' then
    return jsonb_build_object('tilstand', coalesce(f.tilstand, 'borte'));
  end if;
  select m.medarbeider_id into aktiv from personal.vaktforesporsel_mottakere m where m.foresporsel_id = f.id and m.avsluttet is null;
  select count(*) into spurt from personal.vaktforesporsel_mottakere m where m.foresporsel_id = f.id;
  if aktiv is distinct from (forventet ->> 'aktiv')::uuid or spurt <> coalesce((forventet ->> 'spurt')::integer, -1)
     or f.varsles_kl is distinct from (forventet -> 'venter' ->> 'varsles')::timestamptz
     or (f.varsles_kl is not null and f.vurderes_kl is distinct from (forventet -> 'venter' ->> 'vurderes')::timestamptz) then
    raise exception 'Forespørselen er endret imens.' using errcode = 'PT409';
  end if;
  if steg ? 'avslutt_mottaker' and aktiv is not null then
    if steg ->> 'avslutt_mottaker' not in ('uaktuell', 'utlopt') then
      raise exception 'Ukjent steg.' using errcode = '22023';
    end if;
    update personal.vaktforesporsel_mottakere m set avsluttet = steg ->> 'avslutt_mottaker' where m.foresporsel_id = f.id and m.medarbeider_id = aktiv;
    perform personal.vaktforesporsel_glem(f, aktiv);
    perform personal.ring_foresporsler(f.fagmiljo_id, array[aktiv]);
  end if;
  if steg ? 'avslutt' then
    if steg ->> 'avslutt' not in ('ingen', 'ugyldig', 'utlopt', 'avslatt', 'bortfalt', 'for_sent') then
      raise exception 'Ukjent steg.' using errcode = '22023';
    end if;
    perform personal.avslutt_vaktforesporsel(f.id, steg ->> 'avslutt');
  elsif steg ? 'spor' then
    perform personal.spor_vaktforesporsel(f, (steg -> 'spor' ->> 'medarbeider')::uuid, (steg -> 'spor' ->> 'svarfrist')::timestamptz);
  elsif steg ? 'varsle' then
    if f.varsles_kl is null
       -- En eldre forespørsel om den samme vakten som ikke er vurdert, går foran.
       or exists (
         select 1 from personal.vaktforesporsler x
         where x.tilstand = 'aktiv' and x.varsles_kl is not null and x.motpart_oppforing_id = f.motpart_oppforing_id
           and (x.opprettet_kl, x.id) < (f.opprettet_kl, f.id)
           and not coalesce(steg -> 'varsle' -> 'forbi', '[]'::jsonb) ? x.id::text)
       or not exists (
         select 1 from personal.oppforinger o where o.id = f.oppforing_id and o.medarbeider_id = f.initiativtaker
           and o.revisjon = (steg -> 'varsle' ->> 'revisjon')::bigint)
       or not exists (
         select 1 from personal.oppforinger o where o.id = f.motpart_oppforing_id and o.medarbeider_id = f.motpart
           and o.revisjon = (steg -> 'varsle' ->> 'motpart_revisjon')::bigint)
       or exists (select 1 from personal.vaktforesporsel_vakter v where v.oppforing_id = f.motpart_oppforing_id) then
      raise exception 'Forespørselen er endret imens.' using errcode = 'PT409';
    end if;
    update personal.vaktforesporsler x set varsles_kl = null, forventet_frist = null where x.id = f.id returning * into f;
    perform personal.reserver_vakter(f.id, array[f.motpart_oppforing_id]);
    perform personal.spor_vaktforesporsel(f, f.motpart, (steg -> 'varsle' ->> 'svarfrist')::timestamptz);
    perform personal.ring_foresporsler(f.fagmiljo_id, array[f.initiativtaker]);
  elsif steg ? 'varsling' then
    if f.varsles_kl is null then
      raise exception 'Ukjent steg.' using errcode = '22023';
    end if;
    -- Partene ser det nye tidspunktet uten å laste på nytt, men får ingen beskjed om at det er flyttet.
    if (f.varsles_kl, f.forventet_frist) is distinct from ((steg -> 'varsling' ->> 'kl')::timestamptz, (steg -> 'varsling' ->> 'frist')::timestamptz) then
      perform personal.ring_foresporsler(f.fagmiljo_id, array[f.initiativtaker, f.motpart]);
    end if;
    update personal.vaktforesporsler x set varsles_kl = (steg -> 'varsling' ->> 'kl')::timestamptz,
      forventet_frist = (steg -> 'varsling' ->> 'frist')::timestamptz, vurderes_kl = (steg ->> 'vurderes')::timestamptz
    where x.id = f.id;
  elsif steg ? 'svarfrist' then
    -- Fri registrert etter varselet: fristen kan bare bli lengre, og aldri senere enn sluttfristen.
    if (steg ->> 'svarfrist')::timestamptz > f.sluttfrist then
      raise exception 'Svarfristen må være senest ved sluttfristen.' using errcode = '22023';
    end if;
    update personal.vaktforesporsel_mottakere m set svarfrist = greatest(m.svarfrist, (steg ->> 'svarfrist')::timestamptz)
    where m.foresporsel_id = f.id and m.avsluttet is null;
    update personal.vaktforesporsler x set vurderes_kl = null where x.id = f.id;
    perform personal.ring_foresporsler(f.fagmiljo_id, array[f.initiativtaker, f.motpart]);
  else
    update personal.vaktforesporsler x set vurderes_kl = (steg ->> 'vurderes')::timestamptz where x.id = f.id;
  end if;
  select * into f from personal.vaktforesporsler x where x.id = f.id;
  return jsonb_build_object('tilstand', f.tilstand);
end;
$$;

-- Klokken: et bytte kollegaen aldri ble varslet om, er for sent, ikke ubesvart.
create or replace function public.personal_vaktforesporsler_forfalt()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  r record;
begin
  for r in
    select f.id, f.art, m.medarbeider_id from personal.vaktforesporsel_mottakere m
    join personal.vaktforesporsler f on f.id = m.foresporsel_id
    where m.avsluttet is null and m.svarfrist <= now() and f.tilstand = 'aktiv'
    order by f.id
  loop
    if r.art = 'bytte' then
      perform personal.avslutt_vaktforesporsel(r.id, 'utlopt');
    else
      perform 1 from personal.vaktforesporsler x where x.id = r.id for update;
      update personal.vaktforesporsel_mottakere m set avsluttet = 'utlopt'
      where m.foresporsel_id = r.id and m.medarbeider_id = r.medarbeider_id and m.avsluttet is null;
      if found then
        perform personal.vaktforesporsel_glem((select x from personal.vaktforesporsler x where x.id = r.id), r.medarbeider_id);
        perform personal.ring_foresporsler((select x.fagmiljo_id from personal.vaktforesporsler x where x.id = r.id), array[r.medarbeider_id]);
        update personal.vaktforesporsler x set vurderes_kl = now() where x.id = r.id;
      end if;
    end if;
  end loop;
  for r in select f.id, f.art, f.varsles_kl from personal.vaktforesporsler f where f.tilstand = 'aktiv' and f.sluttfrist <= now() order by f.id loop
    perform personal.avslutt_vaktforesporsel(r.id, case when r.art <> 'bytte' then 'ingen' when r.varsles_kl is not null then 'for_sent' else 'utlopt' end);
  end loop;
  delete from personal.vaktforesporsler f where f.tilstand <> 'aktiv' and f.avsluttet_kl < now() - interval '30 days';
  delete from personal.mottatte_vaktforesporsler x where x.mottatt_kl < now() - interval '30 days';
  return coalesce((
    select jsonb_agg(jsonb_build_object('fagmiljo', f.fagmiljo_id, 'id', f.id) order by f.vurderes_kl, f.id)
    from (
      select x.* from personal.vaktforesporsler x
      where x.tilstand = 'aktiv' and x.vurderes_kl <= now()
      order by x.vurderes_kl, x.id limit 50
    ) f
  ), '[]'::jsonb);
end;
$$;

-- Grunnlaget: også byttene som venter på at kollegaen er tilbake.
create or replace function public.personal_vaktforesporsel_grunnlag(fagmiljo uuid, bruker uuid, foresporsel uuid, fra date, til date)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  f constant uuid := personal_vaktforesporsel_grunnlag.fagmiljo;
  meg uuid;
  i_dag constant date := personal.i_dag(f);
  start date := personal_vaktforesporsel_grunnlag.fra;
  slutt date := personal_vaktforesporsel_grunnlag.til;
begin
  if bruker is not null then
    perform personal.som_bruker(bruker);
    perform intern.krev_funksjon('personal-vaktforesporsler', f);
    perform personal.krev_tilgang(f, 'view');
    meg := personal.meg(f, bruker);
  end if;
  if start is null or slutt is null then
    -- Med de andre byttene som venter på den samme vakten: de vurderes sammen (#1258).
    select least(min(y.dato), min(coalesce(y.motpart_dato, y.dato)), i_dag) - 400, greatest(max(y.dato), max(coalesce(y.motpart_dato, y.dato))) + 60
    into start, slutt
    from personal.vaktforesporsler x
    join personal.vaktforesporsler y on y.id = x.id or (x.varsles_kl is not null and y.varsles_kl is not null
      and y.tilstand = 'aktiv' and y.motpart_oppforing_id = x.motpart_oppforing_id)
    where x.id = personal_vaktforesporsel_grunnlag.foresporsel and x.fagmiljo_id = f
    having count(*) > 0;
    if start is null then
      raise exception 'Finnes ikke.' using errcode = 'P0002';
    end if;
  end if;
  return jsonb_build_object(
    'naa', now(),
    'meg', meg,
    'i_dag', i_dag,
    'publisertTil', personal.publisert_til(f),
    'forslagsgrunnlag', personal.forslagsgrunnlag(f, start, slutt),
    'foresporsel', (
      select to_jsonb(x) || jsonb_build_object('mottakere', coalesce((
        select jsonb_agg(jsonb_build_object('medarbeider', m.medarbeider_id, 'spurt', m.spurt_kl, 'svarfrist', m.svarfrist, 'avsluttet', m.avsluttet) order by m.spurt_kl)
        from personal.vaktforesporsel_mottakere m where m.foresporsel_id = x.id
      ), '[]'::jsonb))
      from personal.vaktforesporsler x where x.id = personal_vaktforesporsel_grunnlag.foresporsel and x.fagmiljo_id = f
    ),
    'ventende', coalesce((
      select jsonb_agg(to_jsonb(x) order by x.opprettet_kl, x.id) from personal.vaktforesporsler x
      where x.fagmiljo_id = f and x.tilstand = 'aktiv' and x.varsles_kl is not null
    ), '[]'::jsonb),
    'mottatt', coalesce((
      select jsonb_agg(jsonb_build_object('medarbeider', r.medarbeider_id, 'kl', r.mottatt_kl) order by r.mottatt_kl)
      from personal.mottatte_vaktforesporsler r where r.fagmiljo_id = f and r.mottatt_kl > now() - interval '30 days'
    ), '[]'::jsonb),
    'kanSvare', coalesce((
      select jsonb_agg(m.id order by m.id)
      from personal.medarbeidere m
      join public.fagmiljoer fm on fm.id = m.fagmiljo_id
      where m.fagmiljo_id = f and (
        (m.bruker_id is not null and intern.funksjon_tilgjengelig('personal-vaktforesporsler', f, m.bruker_id)
          and personal.meg(f, m.bruker_id) = m.id)
        or (m.syntetisk_navn is not null and fm.testmiljo))
    ), '[]'::jsonb),
    'bundne', coalesce((
      select jsonb_agg(jsonb_build_object('oppforing', v.oppforing_id, 'foresporsel', v.foresporsel_id) order by v.oppforing_id)
      from personal.vaktforesporsel_vakter v join personal.vaktforesporsler x on x.id = v.foresporsel_id
      where x.fagmiljo_id = f and x.tilstand = 'aktiv'
    ), '[]'::jsonb)
  );
end;
$$;

-- Den innloggedes forespørsler: også byttene som venter på at hen er tilbake.
create or replace function public.personal_vaktforesporsler(fagmiljo uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  meg uuid;
  testmiljo boolean;
begin
  perform intern.krev_funksjon('personal-vaktforesporsler', personal_vaktforesporsler.fagmiljo);
  perform personal.krev_tilgang(personal_vaktforesporsler.fagmiljo, 'view');
  meg := personal.meg(personal_vaktforesporsler.fagmiljo, (select auth.uid()));
  testmiljo := coalesce((select f.testmiljo from public.fagmiljoer f where f.id = personal_vaktforesporsler.fagmiljo), false);
  return jsonb_build_object(
    'naa', now(),
    'i_dag', personal.i_dag(personal_vaktforesporsler.fagmiljo),
    'tidssone', coalesce((personal.gjeldende_oppsett(personal_vaktforesporsler.fagmiljo)).tidssone, 'Europe/Oslo'),
    -- Et testmiljø: appen viser prøvehjelpen for systemarkitekter der; `personal_vaktforesporsel_hopp` krever det selv.
    'testmiljo', testmiljo,
    'innkommende', coalesce((
      select jsonb_agg(personal.vaktforesporsel_json(f, meg) order by m.svarfrist, f.id)
      from personal.vaktforesporsel_mottakere m
      join personal.vaktforesporsler f on f.id = m.foresporsel_id
      where meg is not null and m.medarbeider_id = meg and m.avsluttet is null and f.tilstand = 'aktiv'
        and f.fagmiljo_id = personal_vaktforesporsler.fagmiljo
    ), '[]'::jsonb),
    -- Byttene hen kan se og svare på mens hen har fri, eldst først. For seg, så banneret og vinduet ikke tar dem med.
    'ventende', coalesce((
      select jsonb_agg(personal.vaktforesporsel_json(f, meg) order by f.opprettet_kl, f.id)
      from personal.vaktforesporsler f
      where meg is not null and f.motpart = meg and f.tilstand = 'aktiv' and f.varsles_kl is not null
        and f.fagmiljo_id = personal_vaktforesporsler.fagmiljo
    ), '[]'::jsonb),
    'utgaende', coalesce((
      select jsonb_agg(personal.vaktforesporsel_json(f, meg)
        -- Bare i et testmiljø, der alle er syntetiske: hvem som har forespørselen nå, så den som prøver vet
        -- hvem hen skal vise som for å svare (prøvehjelpen). Ellers får den som spurte aldri vite det (§6.7).
        || case when testmiljo then coalesce((
          select jsonb_build_object('testmottaker', jsonb_build_object('navn', x.syntetisk_navn, 'svarfrist', m.svarfrist))
          from personal.medarbeidere x
          left join personal.vaktforesporsel_mottakere m on m.foresporsel_id = f.id and m.medarbeider_id = x.id and m.avsluttet is null
          where (m.foresporsel_id is not null or (f.varsles_kl is not null and x.id = f.motpart)) and x.syntetisk_navn is not null
        ), '{}'::jsonb) else '{}'::jsonb end
        order by f.dato, f.id)
      from personal.vaktforesporsler f
      where meg is not null and f.initiativtaker = meg and f.tilstand = 'aktiv'
        and f.fagmiljo_id = personal_vaktforesporsler.fagmiljo
    ), '[]'::jsonb),
    'bundne', coalesce((
      select jsonb_agg(v.oppforing_id order by v.oppforing_id)
      from personal.vaktforesporsel_vakter v
      join personal.vaktforesporsler f on f.id = v.foresporsel_id
      join personal.oppforinger o on o.id = v.oppforing_id
      where f.fagmiljo_id = personal_vaktforesporsler.fagmiljo and f.tilstand = 'aktiv' and meg is not null and o.medarbeider_id = meg
    ), '[]'::jsonb)
  );
end;
$$;

-- Prøvehjelpen i et testmiljø: også til varslingen.
create or replace function public.personal_vaktforesporsel_hopp(fagmiljo uuid, bruker uuid, foresporsel uuid, til text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  f constant uuid := personal_vaktforesporsel_hopp.fagmiljo;
begin
  if not coalesce((select x.testmiljo from public.fagmiljoer x where x.id = f), false)
     or not intern.er_systemarkitekt(bruker) then
    raise exception 'Finnes ikke.' using errcode = 'P0002';
  end if;
  perform 1 from personal.vaktforesporsler x
  where x.id = personal_vaktforesporsel_hopp.foresporsel and x.fagmiljo_id = f and x.tilstand = 'aktiv'
  for update;
  if not found then
    raise exception 'Forespørselen er ikke aktiv.' using errcode = 'PT409';
  end if;
  if til = 'sluttfrist' then
    update personal.vaktforesporsler x set sluttfrist = least(x.sluttfrist, now())
    where x.id = personal_vaktforesporsel_hopp.foresporsel;
  elsif til = 'svarfrist' then
    update personal.vaktforesporsel_mottakere m set svarfrist = least(m.svarfrist, now())
    where m.foresporsel_id = personal_vaktforesporsel_hopp.foresporsel and m.avsluttet is null;
    -- Venter den på en mottaker (alle skjermet nå), vurderes den på nytt med en gang.
    update personal.vaktforesporsler x set vurderes_kl = least(x.vurderes_kl, now())
    where x.id = personal_vaktforesporsel_hopp.foresporsel and x.vurderes_kl is not null;
  elsif til = 'varsling' then
    -- Serveren regner kollegaen som tilbake nå, og tar steget rett etterpå.
    if not exists (select 1 from personal.vaktforesporsler x where x.id = personal_vaktforesporsel_hopp.foresporsel and x.varsles_kl is not null) then
      raise exception 'Forespørselen venter ikke på varsling.' using errcode = 'PT409';
    end if;
  else
    raise exception 'Ukjent frist.' using errcode = '22023';
  end if;
end;
$$;
