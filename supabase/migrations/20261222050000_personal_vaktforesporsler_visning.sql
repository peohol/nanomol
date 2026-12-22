-- Personal: vaktene og kollegaen i vaktforespørslene vises som i kalenderen
-- (#1242, docs/personal-design.md «Vaktforespørsler», Peder 22.12.2026).
--
-- `personal.vaktforesporsel_json` gir nå tonen og ikonet til hver status
-- (vakten, det mottakeren har den dagen, de nærmeste vaktene), så nettleseren
-- kan tegne dem som fargede piller uten oppsettet, og profilbildet til begge i
-- et bytte. Profilbildet følger regelen fra kalenderen (§1.6): stien i den
-- private bøtta, bare for et aktivt medlem av fagmiljøet; nettleseren får en
-- lenke bare når den ser profilen. En overtakelse sier fortsatt aldri hvem som
-- gir vakten bort.
--
-- I et testmiljø får den som har sendt en forespørsel også vite hvem som har
-- den nå, så den som prøver vet hvem hen skal vise som (Peder 22.12.2026).
--
-- Ingen data endres. Tilbakeføring: gjenopprett de to funksjonene fra
-- 20261221150100_personal_vaktforesporsler.sql og fjern de to hjelperne.

-- Navnet, tonen og ikonet til en status i et oppsett, slik pillene i kalenderen viser den.
-- Begge hjelperne kalles per rad og er derfor plpgsql (supabase/AGENTS.md).
create function personal.statusmerke(regler jsonb, status text)
returns jsonb
language plpgsql
immutable
set search_path = ''
as $$
declare
  d jsonb := personal.statusdef(regler, status);
begin
  return jsonb_build_object('navn', d ->> 'name', 'tone', d ->> 'tone', 'ikon', d ->> 'icon', 'onske', coalesce((d ->> 'wish')::boolean, false));
end
$$;

-- Profilbildet til medarbeideren, eller null: bare for et aktivt medlem av fagmiljøet (personal-design.md §3).
create function personal.medarbeiderbilde(medarbeider uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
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
$$;

revoke all on function personal.statusmerke(jsonb, text), personal.medarbeiderbilde(uuid) from public, anon, authenticated, service_role;

-- Forespørselen slik medarbeideren `meg` får se den: som den som spurte, som
-- mottakeren (nå, eller den som overtok eller byttet), eller ingenting.
-- Den som spurte, får aldri vite hvem som er spurt om en overtakelse.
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
      'bilde', personal.medarbeiderbilde(f.motpart)),
      'initiativtaker', (select personal.medarbeidernavn(x) from personal.medarbeidere x where x.id = f.initiativtaker),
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

-- Testmiljøet: den som har sendt en forespørsel, får vite hvem som har den nå
-- (`testmottaker`), bare der alle medarbeiderne er syntetiske, så den som
-- prøver kan vise som mottakeren (docs/personal.md §6.7 «Prøving»). Alle
-- virkelige fagmiljøer er uendret: den som spurte, får aldri vite hvem som er
-- spurt om en overtakelse.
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
    'utgaende', coalesce((
      select jsonb_agg(personal.vaktforesporsel_json(f, meg)
        -- Bare i et testmiljø, der alle er syntetiske: hvem som har forespørselen nå, så den som prøver vet
        -- hvem hen skal vise som for å svare (prøvehjelpen). Ellers får den som spurte aldri vite det (§6.7).
        || case when testmiljo then coalesce((
          select jsonb_build_object('testmottaker', jsonb_build_object('navn', x.syntetisk_navn, 'svarfrist', m.svarfrist))
          from personal.vaktforesporsel_mottakere m
          join personal.medarbeidere x on x.id = m.medarbeider_id
          where m.foresporsel_id = f.id and m.avsluttet is null and x.syntetisk_navn is not null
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
$$;;
