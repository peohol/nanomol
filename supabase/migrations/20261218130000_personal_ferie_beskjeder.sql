-- Ferieplanleggingen, etappe D (#1045, del av #1041): beskjedene om
-- vedtakene til medarbeideren.
--
-- 1. `personal.feriebeskjed_gjelder`: om en beskjed fortsatt er aktuell
--    (vedtaket står, og et avslag har fortsatt markeringen sin).
-- 2. `public.personal_feriebeskjeder(fagmiljo)`: bannerne på forsiden, bare
--    den innloggedes egne, ukvitterte og aktuelle beskjeder, med dagens dato
--    i fagmiljøet (`i_dag`, til datoene i «Vis i kalenderen»).
-- 3. `public.personal_kvitter_feriebeskjeder(fagmiljo, beskjeder)`:
--    kvitteringen (×), lagret på tvers av enheter.
-- 4. Formålet `ferie` for varsler på enheten (av som standard, bundet til
--    funksjonen `personal-ferie`): ett nøytralt varsel per mottaker og
--    fagmiljø når nye beskjeder kommer, stoppet av kontrollen når
--    beskjedene er kvittert eller ikke lenger aktuelle.
--
-- Teksten på enheten sier ikke om ønsket er godkjent eller avvist
-- (låseskjermen, docs/enhetsvarsler.md, «Innholdet»).

-- --- 1. Aktuell beskjed --------------------------------------------------------------

create function personal.feriebeskjed_gjelder(vedtak uuid, beslutning text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from personal.ferievedtak v
    where v.id = feriebeskjed_gjelder.vedtak and v.opphevet_kl is null
  ) and (
    feriebeskjed_gjelder.beslutning <> 'avvist'
    or exists (
      select 1 from personal.ferieavslag a
      where a.vedtak_id = feriebeskjed_gjelder.vedtak and a.slettet_kl is null
    )
  )
$$;

revoke all on function personal.feriebeskjed_gjelder(uuid, text) from public, anon, authenticated, service_role;

comment on function personal.feriebeskjed_gjelder(uuid, text) is
  'Om beskjeden om et ferievedtak fortsatt er aktuell: vedtaket er ikke omgjort, og et avslag har fortsatt markeringen sin (docs/personal.md §6.6).';

-- --- 2. Bannerne ---------------------------------------------------------------------

create function public.personal_feriebeskjeder(fagmiljo uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  meg uuid;
begin
  perform intern.krev_funksjon('personal-ferie', personal_feriebeskjeder.fagmiljo);
  perform personal.krev_tilgang(personal_feriebeskjeder.fagmiljo, 'view');
  meg := personal.meg(personal_feriebeskjeder.fagmiljo, (select auth.uid()));
  return jsonb_build_object('i_dag', personal.i_dag(personal_feriebeskjeder.fagmiljo), 'beskjeder', coalesce((
    select jsonb_agg(jsonb_build_object(
      'id', b.id, 'beslutning', b.beslutning, 'fra', v.fra, 'til', v.til, 'kl', b.opprettet_kl
    ) order by v.fra, b.id)
    from personal.feriebeskjeder b
    join personal.ferievedtak v on v.id = b.vedtak_id
    where b.fagmiljo_id = personal_feriebeskjeder.fagmiljo
      and b.medarbeider_id = meg
      and b.kvittert_kl is null
      and personal.feriebeskjed_gjelder(b.vedtak_id, b.beslutning)
  ), '[]'::jsonb));
end;
$$;

comment on function public.personal_feriebeskjeder(uuid) is
  'Den innloggedes ukvitterte og aktuelle beskjeder om ferievedtak, til bannerne på forsiden (docs/personal.md §6.6).';

-- --- 3. Kvitteringen -----------------------------------------------------------------

create function public.personal_kvitter_feriebeskjeder(fagmiljo uuid, beskjeder uuid[])
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  n integer;
begin
  perform intern.krev_funksjon('personal-ferie', personal_kvitter_feriebeskjeder.fagmiljo);
  perform personal.krev_tilgang(personal_kvitter_feriebeskjeder.fagmiljo, 'view');
  update personal.feriebeskjeder b set kvittert_kl = now()
  where b.id = any (personal_kvitter_feriebeskjeder.beskjeder)
    and b.fagmiljo_id = personal_kvitter_feriebeskjeder.fagmiljo
    and b.medarbeider_id = personal.meg(personal_kvitter_feriebeskjeder.fagmiljo, (select auth.uid()))
    and b.kvittert_kl is null;
  get diagnostics n = row_count;
  return n;
end;
$$;

comment on function public.personal_kvitter_feriebeskjeder(uuid, uuid[]) is
  'Medarbeideren kvitterer for sine egne beskjeder om ferievedtak; kalenderen røres ikke (docs/personal.md §6.6).';

revoke all on function public.personal_feriebeskjeder(uuid) from public, anon, authenticated, service_role;
revoke all on function public.personal_kvitter_feriebeskjeder(uuid, uuid[]) from public, anon, authenticated, service_role;
grant execute on function public.personal_feriebeskjeder(uuid) to authenticated;
grant execute on function public.personal_kvitter_feriebeskjeder(uuid, uuid[]) to authenticated;

-- --- 4. Varselet på enheten ----------------------------------------------------------

-- Kontrollen rett før utsending: mottakeren er fortsatt medarbeideren, har
-- kalenderen i fagmiljøet, og har minst én ukvittert og aktuell beskjed.
create function personal.ferievarselkontroll(bruker uuid, nokkel text, data jsonb, fagmiljo uuid)
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  medarbeider uuid := (data ->> 'medarbeider')::uuid;
begin
  if fagmiljo is null or medarbeider is null or nokkel is distinct from 'ferie:' || fagmiljo
     or not personal.kan(personal.rolle(fagmiljo, bruker), 'view')
     or personal.meg(fagmiljo, bruker) is distinct from medarbeider then
    return false;
  end if;
  return exists (
    select 1 from personal.feriebeskjeder b
    where b.fagmiljo_id = fagmiljo and b.medarbeider_id = medarbeider and b.kvittert_kl is null
      and personal.feriebeskjed_gjelder(b.vedtak_id, b.beslutning)
  );
end;
$$;

revoke all on function personal.ferievarselkontroll(uuid, text, jsonb, uuid) from public, anon, authenticated, service_role;

insert into intern.enhetsvarselformal (formal, funksjon, tilgang, kontroll, standard, frist, sti_monster, rekkefolge)
values
  ('ferie', 'personal-ferie', null, 'personal.ferievarselkontroll(uuid, text, jsonb, uuid)'::regprocedure, false,
   interval '6 hours', '^#/kalender/dag/[0-9]{4}-[0-9]{2}-[0-9]{2}/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$', 32);

-- Nye beskjeder planlegger ett varsel per mottaker og fagmiljø (nøkkelen
-- `ferie:<fagmiljø>`), til dem som har valgt formålet. Varselet åpner den
-- første datoen blant de ukvitterte og aktuelle beskjedene, så innholdet er det samme
-- uansett rekkefølgen beskjedene kom i (et uendret varsel skriver ingenting).
create function personal.feriebeskjeder_varsle()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  r record;
begin
  for r in
    select n.fagmiljo_id, n.medarbeider_id, m.b
    from (select distinct t.fagmiljo_id, t.medarbeider_id from nye t) n
    cross join lateral personal.varselmottakere(n.fagmiljo_id, n.medarbeider_id) m (b)
    where intern.enhetsvarselvalg_pa('ferie', m.b)
    order by n.fagmiljo_id, m.b
  loop
    perform intern.planlegg_enhetsvarsler('ferie', jsonb_build_array(jsonb_build_object(
      'bruker', r.b,
      'fagmiljo', r.fagmiljo_id,
      'nokkel', 'ferie:' || r.fagmiljo_id,
      'tittel', 'Svar på ferieønske',
      'tekst', 'Leder har behandlet ferieønsket ditt. Trykk for å se svaret.',
      'sti', personal.dagsti(r.fagmiljo_id, (
        select min(v.fra) from personal.feriebeskjeder b
        join personal.ferievedtak v on v.id = b.vedtak_id
        where b.fagmiljo_id = r.fagmiljo_id and b.medarbeider_id = r.medarbeider_id and b.kvittert_kl is null
          and personal.feriebeskjed_gjelder(b.vedtak_id, b.beslutning)
      )),
      'kl', now(),
      'data', jsonb_build_object('medarbeider', r.medarbeider_id)
    )));
  end loop;
  return null;
end;
$$;

revoke all on function personal.feriebeskjeder_varsle() from public, anon, authenticated, service_role;

create trigger feriebeskjeder_varsle
after insert on personal.feriebeskjeder
referencing new table as nye
for each statement execute function personal.feriebeskjeder_varsle();
