-- Dekningen for roller som ikke ser kvalifikasjonene (P7b, #659).
--
-- `personal_grunnlag` gir kvalifikasjonene bare rollene som redigerer
-- kalenderen. De andre så derfor hver besatte vakt som krever kvalifikasjon,
-- som udekket. Nå sier kalenderen selv fra, for disse rollene, om en
-- registrering står på en medarbeider som ikke er kvalifisert for statusen den
-- dagen (`ukvalifisert`), etter kvalifikasjonene slik de er lagret nå og
-- oppsettet som gjelder dagen. Mer enn dette ene flagget per registrering
-- utleveres ikke: verken periodene, historikken eller fritaket.
--
-- Dekningen for disse rollene bygger da både på grunnlaget (hvilke statuser
-- oppsettet krever kvalifikasjon for) og på kalenderen (flagget), som hentes
-- hver for seg. Begge svarer derfor med grunnlagets dørklokke
-- (`grunnlagsklokke`, tidspunktet i `public.personal_klokker` for grunnlaget),
-- lest i samme uttrykk som resten av svaret. Like klokker betyr at begge er
-- lest fra samme versjon av oppsettet og kvalifikasjonene (dørklokken skrives
-- i samme transaksjon som endringen), så appen kan vise dem sammen.

-- Grunnlagets dørklokke: når oppsettet, medarbeiderne eller kvalifikasjonene sist ble endret (`null` før første endring).
create function personal.grunnlagsklokke(fagmiljo uuid)
returns timestamptz
language sql
stable
set search_path = ''
as $$
  select k.siste_endring from public.personal_klokker k
  where k.fagmiljo_id = grunnlagsklokke.fagmiljo and k.maned is null and k.slag = 'kalender'
$$;

-- Statusene som krever kvalifikasjon i oppsettet som gjelder dagen.
create function personal.krever_kvalifikasjon(fagmiljo uuid, dato date)
returns text[]
language sql
stable
set search_path = ''
as $$
  select coalesce(array_agg(s ->> 'id'), '{}')
  from jsonb_array_elements(coalesce(personal.regler_for(krever_kvalifikasjon.fagmiljo, krever_kvalifikasjon.dato) -> 'statuses', '[]'::jsonb)) s
  where (s -> 'requiresQualification') = 'true'::jsonb
$$;

create or replace function public.personal_kalender(fagmiljo uuid, fra date, til date)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  r constant text := personal.krev_tilgang(personal_kalender.fagmiljo, 'view');
  innsyn constant boolean := personal.kan(r, 'editCalendar');
begin
  perform personal.krev_tidsrom(personal_kalender.fra, personal_kalender.til);
  return jsonb_build_object(
    'fra', personal_kalender.fra,
    'til', personal_kalender.til,
    'grunnlagsklokke', personal.grunnlagsklokke(personal_kalender.fagmiljo),
    'oppforinger', coalesce((
      with o as (
        select * from personal.oppforinger x
        where x.fagmiljo_id = personal_kalender.fagmiljo and x.dato between personal_kalender.fra and personal_kalender.til
      ),
      -- Oppsettet slås opp én gang per dag, og bare for rollene uten innsyn.
      krav as (
        select d.dato, personal.krever_kvalifikasjon(personal_kalender.fagmiljo, d.dato) as statuser
        from (select distinct o.dato from o) d
        where not innsyn
      )
      select jsonb_agg(
        personal.oppforing_json(o, personal.kan(r, 'manageExemption'))
          || case
            when k.statuser is not null and o.status_id = any (k.statuser) then
              case when personal.kvalifisert(o.medarbeider_id, o.status_id, o.dato) then '{}'::jsonb else jsonb_build_object('ukvalifisert', true) end
            else '{}'::jsonb
          end
        order by o.dato, o.medarbeider_id)
      from o
      left join krav k on k.dato = o.dato
    ), '[]'::jsonb)
  );
end;
$$;

comment on function public.personal_kalender(uuid, date, date) is
  'Personalkalenderen i et tidsrom for den innloggedes rolle; fritaket bare med myndighet, og for roller uten innsyn i kvalifikasjonene om medarbeideren er ukvalifisert for statusen dagen (docs/personal-database.md).';

-- Grunnlaget, som i `20261129080000_personal_vaktplan.sql`, med grunnlagets dørklokke.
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
        'navn', coalesce(m.syntetisk_navn, nullif(btrim(concat_ws(' ', p.first_name, p.last_name)), ''), p.username),
        'stilling', case when m.syntetisk_navn is not null then m.syntetisk_stilling_id else p.stilling_id end,
        'syntetisk', m.syntetisk_navn is not null,
        'aktiv_fra', m.aktiv_fra,
        'aktiv_til', m.aktiv_til,
        'perioder', personal.perioder_json(m),
        'revisjon', m.revisjon,
        'vaktandel', coalesce((select v.plan from personal.vaktandeler v where v.medarbeider_id = m.id), '{"ordinary": [], "temporary": []}'::jsonb)
      ) || case when personal.kan(r, 'editCalendar') then jsonb_build_object('kvalifikasjoner', coalesce((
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
    ), '[]'::jsonb)
  );
end;
$$;

comment on function public.personal_grunnlag(uuid) is
  'Grunnlaget for personalkalenderen i fagmiljøet: rollen, i dag, enheten, oppsettet, stillingene, medarbeiderne og de vaktplanansvarlige, med grunnlagets dørklokke (docs/personal-database.md).';

revoke all on function personal.krever_kvalifikasjon(uuid, date) from public, anon, authenticated, service_role;
revoke all on function personal.grunnlagsklokke(uuid) from public, anon, authenticated, service_role;
