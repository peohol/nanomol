-- Personal: enklere vaktforespørsler med vaktene som piller også i bjella
-- (#1242, docs/personal-design.md «Vaktforespørsler», Peder 22.12.2026).
--
-- - `personal.kortnavn`: fornavnet, med etternavnets initial når en annen i
--   fagmiljøet har samme fornavn, og hele navnet når også initialen er lik
--   (som `kortnavn` i kalenderen). Vinduet og bjella sier «Alma spør om …».
-- - `personal.vaktforesporsel_json` gir kortnavnet til begge i et bytte.
-- - `personal.vaktforesporsel_melding` gir teksten i bjella også i deler
--   (`deler`, i hendelsen `tekstdeler`: tekst, og vakten med navn, tone og ikon), så appen tegner vakten
--   som en pille. Tekstene er kortere. På enheten og i e-posten er de som før:
--   ren tekst, uten andres navn.
-- - `personal.vaktforesporsel_varsle` legger delene i hendelsen, og i et
--   testmiljø navnet på den syntetiske medarbeideren varselet gjelder (`til`),
--   så den som prøver med «Vis som» ser hvem det var til.
--
-- Ingen data endres. Tilbakeføring: gjenopprett de tre funksjonene fra
-- 20261222050000_personal_vaktforesporsler_visning.sql og
-- 20261221150100_personal_vaktforesporsler.sql, og fjern `personal.kortnavn`.

-- Kortnavnet til medarbeideren i fagmiljøet. Kalles per forespørsel, derfor plpgsql (supabase/AGENTS.md).
create function personal.kortnavn(m personal.medarbeidere)
returns text
language plpgsql
stable
security definer
set search_path = ''
as $$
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
$$;

revoke all on function personal.kortnavn(personal.medarbeidere) from public, anon, authenticated, service_role;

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

-- Tekstene til en hendelse for mottakeren. `deler` er teksten i bjella og
-- appen, med vakten som pille ({"t": tekst} eller {"vakt": statusmerke});
-- `inne` er den samme som ren tekst. `push` og `epost`: på enheten og i
-- e-posten, med minst mulig (ingen andres navn, og for en ny forespørsel bare
-- fristen).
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
  if art = 'ny' then
    select m.svarfrist into frist from personal.vaktforesporsel_mottakere m
    where m.foresporsel_id = f.id and m.medarbeider_id = mottaker and m.avsluttet is null;
    select personal.kortnavn(x) into kort from personal.medarbeidere x where x.id = f.initiativtaker;
    deler := case f.art
      when 'overtakelse' then jsonb_build_array(jsonb_build_object('t', 'Kan du overta '), vakt, jsonb_build_object('t', format(' %s?', dag)))
      else jsonb_build_array(jsonb_build_object('t', format('%s spør om du kan ta ', kort)), vakt,
        jsonb_build_object('t', format(' %s i stedet for %s.', dag, motdag)))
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
    'epost', inne,
    'lenke', 'Se forespørselen',
    'senest', now() + interval '1 day');
end;
$$;

-- Varsler mottakeren om hendelsen: i bjella (med delene, og i et testmiljø
-- hvem den gjelder), på enhetene og med e-post, til alle kontoene som er
-- medarbeideren (`personal.varselmottakere`, også «Vis som» i et testmiljø).
-- Varselet i bjella om forespørselen erstattes av det nye.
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
