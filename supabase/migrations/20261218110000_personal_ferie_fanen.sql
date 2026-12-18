-- Personal: fanen Ferie (#1043, B av #1041, docs/personal.md §6.6).
--
-- Grunnlaget sier om den innloggede er ferieansvarlig (`ferieansvarlig`), så
-- siden viser fanen Ferie uten et eget kall. Det følger utpekingen av
-- medarbeideren, også med «Vis som» i et testmiljø (`personal.er_ferieansvarlig`),
-- og er alltid usant uten funksjonen `personal-ferie`. Det er et grensesnitt:
-- hvert kall fra fanen kontrollerer ferieansvaret på nytt.
--
-- Forslagsgrunnlaget tar flagget ut igjen, som rollen, så avtrykket av et
-- forslag er det samme for alle planleggere.
--
-- Tilbakeføring: en ny migrasjon med definisjonene fra
-- 20261203130000_personal_profilbilder.sql og 20261204140000_personal_statusserier.sql.

-- Grunnlaget, som i 20261203130000_personal_profilbilder.sql, med `ferieansvarlig`.
create or replace function public.personal_grunnlag(fagmiljo uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  r text;
  aktor constant uuid := (select auth.uid());
begin
  r := personal.krev_tilgang(personal_grunnlag.fagmiljo, 'view');
  return jsonb_build_object(
    'rolle', r,
    'grunnlagsklokke', personal.grunnlagsklokke(personal_grunnlag.fagmiljo),
    'i_dag', personal.i_dag(personal_grunnlag.fagmiljo),
    'publisertTil', personal.publisert_til(personal_grunnlag.fagmiljo),
    'enhet', personal.enhet(personal_grunnlag.fagmiljo),
    'testmiljo', (select f.testmiljo from public.fagmiljoer f where f.id = personal_grunnlag.fagmiljo),
    'meg', personal.meg(personal_grunnlag.fagmiljo, aktor),
    'simulering', personal.vis_som_json(personal_grunnlag.fagmiljo, aktor),
    'regelsett', coalesce((
      select jsonb_agg(personal.regelsett(o) order by o.versjon)
      from personal.oppsett o where o.fagmiljo_id = personal_grunnlag.fagmiljo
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
      where m.fagmiljo_id = personal_grunnlag.fagmiljo
    ), '[]'::jsonb),
    'vaktplanansvarlige', coalesce((
      select jsonb_agg(jsonb_build_object(
        'bruker', v.bruker_id,
        'navn', coalesce(nullif(btrim(concat_ws(' ', p.first_name, p.last_name)), ''), p.username),
        'fra', v.fra
      ) order by p.first_name, p.last_name, v.bruker_id)
      from personal.vaktplanansvarlige v
      join public.profiles p on p.id = v.bruker_id
      where v.fagmiljo_id = personal_grunnlag.fagmiljo and v.til is null
        and personal.er_vaktplanansvarlig(v.fagmiljo_id, v.bruker_id)
        and personal.reell_rolle(v.fagmiljo_id, v.bruker_id) is not null
    ), '[]'::jsonb),
    'ferieansvarlig', personal.er_ferieansvarlig(personal_grunnlag.fagmiljo, aktor)
  );
end;
$$;

-- Forslagsgrunnlaget, som i 20261204140000_personal_statusserier.sql, uten `ferieansvarlig`.
create or replace function personal.forslagsgrunnlag(fagmiljo uuid, fra date, til date)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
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
      from (select public.personal_grunnlag(forslagsgrunnlag.fagmiljo)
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
$$;
