-- Personal: et endringsvarsel som planlegges før midnatt og sendes etter, stoppes
-- ikke lenger (#691, funn i PR-kontrollen av #1247).
--
-- Kontrollen rett før utsending regnet endringene fra «i dag» på nytt. Gikk
-- midnatt imellom, falt gårsdagen ut, kontrollsummen stemte ikke, og hele
-- varselet ble stoppet, også endringene for dagene etter. Nå står dagen
-- endringene ble regnet fra, i varselet (`data.fra`), og kontrollen regner fra
-- den. Varsler planlagt før denne migrasjonen har ikke `fra` og regnes fra i dag,
-- som før.

CREATE FUNCTION personal.oppgaveendringer(fagmiljo uuid, medarbeider uuid, grunnlag jsonb, fra date)
 returns jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $$
  with dager as (
    select d.key::date as dato, d.value as foer, (personal.oppsett_for(oppgaveendringer.fagmiljo, d.key::date)).regler
    from jsonb_each(coalesce(oppgaveendringer.grunnlag, '{}'::jsonb)) d
    where d.key::date >= oppgaveendringer.fra
  ),
  rader as (
    select x.dato, e ->> 0 as status, (e ->> 1)::smallint as fra, (e ->> 2)::smallint as til, 1 as foer, 0 as naa
    from dager x cross join jsonb_array_elements(x.foer) e
    union all
    select x.dato, o.status_id, o.fra_min, o.til_min, 0, 1
    from dager x
    join personal.oppforinger o
      on o.medarbeider_id = oppgaveendringer.medarbeider and o.fagmiljo_id = oppgaveendringer.fagmiljo and o.dato = x.dato
    where personal.er_oppgave(x.regler, o.status_id)
  ),
  per_tid as (
    select r.dato, r.status, sum(r.foer) as f, sum(r.naa) as n
    from rader r group by r.dato, r.status, r.fra, r.til
  ),
  per_status as (
    select t.dato, t.status, sum(t.f) as f, sum(t.n) as n, sum(greatest(t.f - t.n, 0)) as ulike
    from per_tid t group by t.dato, t.status
  )
  select coalesce(jsonb_agg(jsonb_build_object(
    'dato', s.dato,
    'status', s.status,
    'endring', case when s.n > s.f then 'fatt' when s.f > s.n then 'tatt' else 'endret' end,
    'antall', case when s.n <> s.f then abs(s.n - s.f) else s.ulike end
  ) order by s.dato, personal.katalogplass(x.regler, s.status), s.status), '[]'::jsonb)
  from per_status s
  join dager x on x.dato = s.dato
  where s.n <> s.f or s.ulike > 0
$$;

revoke all on function personal.oppgaveendringer(uuid, uuid, jsonb, date) from public, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION personal.endringsvarsel(fagmiljo uuid, bruker uuid, medarbeider uuid, grunnlag jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $$
declare
  venter jsonb;
  fra_dag constant date := personal.i_dag(fagmiljo);
  alt jsonb;
  endringer jsonb;
  data jsonb;
  antall integer;
  forste jsonb;
  dag date;
  navn text;
  tekst text;
  sti text := personal.mine_vakter_sti(fagmiljo);
  noytral constant text := 'Vaktene eller oppgavene dine i kalenderen er endret. Trykk for å se dem.';
begin
  if personal.viser_oppgave(fagmiljo) then
    select v.data into venter from intern.enhetsvarsler v
    where v.formal = 'kalenderendring' and v.bruker_id = endringsvarsel.bruker and v.nokkel = 'e:' || endringsvarsel.fagmiljo
      and v.ferdig_kl is null;
    if coalesce((venter ->> 'stor')::boolean, false) then
      data := jsonb_build_object('medarbeider', medarbeider, 'stor', true);
    else
      alt := coalesce(grunnlag, '{}'::jsonb) || coalesce(case when jsonb_typeof(venter -> 'foer') = 'object' then venter -> 'foer' end, '{}'::jsonb);
      endringer := personal.oppgaveendringer(fagmiljo, medarbeider, alt, fra_dag);
      select coalesce(sum((e ->> 'antall')::integer), 0) into antall from jsonb_array_elements(endringer) e;
      if antall = 0 then
        return null;
      end if;
      data := jsonb_build_object('medarbeider', medarbeider, 'foer', alt, 'sjekk', md5(endringer::text), 'fra', fra_dag);
      if octet_length(data::text) > 1900 then
        data := jsonb_build_object('medarbeider', medarbeider, 'stor', true);
      else
        forste := endringer -> 0;
        dag := (forste ->> 'dato')::date;
        if not exists (select 1 from jsonb_array_elements(endringer) e where (e ->> 'dato')::date <> dag) then
          sti := personal.dagsti(fagmiljo, dag);
        end if;
        if antall = 1 then
          navn := personal.statusdef((personal.oppsett_for(fagmiljo, dag)).regler, forste ->> 'status') ->> 'name';
          tekst := case forste ->> 'endring'
            when 'fatt' then 'Du har fått ' || navn || ' ' || personal.datofrase(dag) || '.'
            when 'tatt' then navn || ' ' || personal.datofrase(dag) || ' er tatt bort fra deg.'
            else navn || ' ' || personal.datofrase(dag) || ' er endret.' end;
        else
          tekst := antall || ' av vaktene eller oppgavene dine er endret.';
        end if;
      end if;
    end if;
  end if;

  return jsonb_build_object(
    'bruker', bruker,
    'fagmiljo', fagmiljo,
    'nokkel', 'e:' || fagmiljo,
    'tittel', 'Planen din er endret',
    'tekst', coalesce(tekst, noytral),
    'sti', sti,
    'kl', now() + personal.endringsvarsel_venting(),
    'data', coalesce(data, jsonb_build_object('medarbeider', medarbeider))
  );
end;
$$;

CREATE OR REPLACE FUNCTION personal.varselkontroll(bruker uuid, nokkel text, data jsonb, fagmiljo uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $$
declare
  medarbeider uuid := (data ->> 'medarbeider')::uuid;
  dag date;
begin
  if fagmiljo is null or medarbeider is null
     or not personal.kan(personal.rolle(fagmiljo, bruker), 'view')
     or personal.meg(fagmiljo, bruker) is distinct from medarbeider then
    return false;
  end if;
  if nokkel like 'e:%' then
    return nokkel = 'e:' || fagmiljo
      and (not data ? 'sjekk'
           or (personal.viser_oppgave(fagmiljo)
               and data ->> 'sjekk' = md5(personal.oppgaveendringer(fagmiljo, medarbeider, data -> 'foer', coalesce((data ->> 'fra')::date, personal.i_dag(fagmiljo)))::text)));
  end if;
  if nokkel not like 'p:%' then
    return false;
  end if;
  dag := (data ->> 'dato')::date;
  return dag >= personal.i_dag(fagmiljo)
    and personal.er_oppgave((personal.oppsett_for(fagmiljo, dag)).regler, data ->> 'status')
    and exists (
      select 1 from personal.oppforinger o
      where o.medarbeider_id = medarbeider and o.dato = dag and o.fagmiljo_id = fagmiljo and o.status_id = data ->> 'status'
    )
    and exists (
      select 1 from personal.paaminnelser p
      where p.fagmiljo_id = fagmiljo and p.bruker_id = bruker and p.status_id = data ->> 'status'
        and p.dager_foer = (data ->> 'dager')::smallint and p.kl = (data ->> 'kl')::time
    );
end;
$$;

drop function personal.oppgaveendringer(uuid, uuid, jsonb);
