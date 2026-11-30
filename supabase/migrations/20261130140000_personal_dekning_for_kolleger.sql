-- Dekningen for roller som ikke ser kvalifikasjonene (P7b, #659).
--
-- `personal_grunnlag` gir kvalifikasjonene bare rollene som redigerer
-- kalenderen. De andre så derfor hver besatte vakt som krever kvalifikasjon,
-- som udekket. Nå sier kalenderen selv fra, for disse rollene, om en
-- registrering står på en medarbeider som ikke er kvalifisert for statusen den
-- dagen (`ukvalifisert`), etter kvalifikasjonene slik de er lagret nå og
-- oppsettet som gjelder dagen. Mer enn dette ene flagget per registrering
-- utleveres ikke: verken periodene, historikken eller fritaket.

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

revoke all on function personal.krever_kvalifikasjon(uuid, date) from public, anon, authenticated, service_role;
