-- Personal: ferien i kalenderen (#1044, C av #1041, docs/personal.md §6.6).
--
-- Kalenderen viser en liten grønn hake på feriedager leder har godkjent, og
-- medarbeideren ser sin egen private markering av et avslått ferieønske til
-- hen sletter den. Tre nye innganger, alle bak funksjonen `personal-ferie`
-- (P0002 uten den) og kalenderens port:
--
-- - `personal_ferie_kalender(fagmiljø)`: de godkjente datoene (medarbeider og
--   dato) for alle med tilgang til kalenderen, og den innloggedes egne
--   avslag som ikke er slettet. Haken vises der datoen har feriestatusen og en
--   godkjenning; at ferien er godkjent, er ingen ny opplysning om noen.
-- - `personal_feriegodkjenning(fagmiljø, medarbeider, dato)`: om datoen er
--   godkjent (`godkjent`), og hvem som godkjente og når (`av`, `kl`) bare for
--   medarbeideren selv og de ferieansvarlige.
-- - `personal_slett_ferieavslag(fagmiljø, vedtak)`: medarbeideren sletter sin
--   egen markering. Vedtaket i arkivet står.
--
-- Dørklokken `feriekalender` ringer for alle med ferieplanleggingen i
-- fagmiljøet når en godkjenning eller et avslag endres, så en åpen kalender
-- henter ferien på nytt også når ingen registrering er endret (godkjent
-- egenregistrert ferie, et slettet avslag).
--
-- Tilbakeføring: `drop function` for de tre, utløserne og funksjonen
-- `personal.klokke_feriekalender`, og dørklokkens regel og radsikkerhet slik
-- grunnmuren (20261218100000) satte dem.

create function public.personal_ferie_kalender(fagmiljo uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  aktor constant uuid := (select auth.uid());
  meg uuid;
begin
  perform intern.krev_funksjon('personal-ferie', personal_ferie_kalender.fagmiljo);
  perform personal.krev_tilgang(personal_ferie_kalender.fagmiljo, 'view');
  meg := personal.meg(personal_ferie_kalender.fagmiljo, aktor);
  return jsonb_build_object(
    'godkjente', coalesce((
      select jsonb_agg(jsonb_build_object('medarbeider', g.medarbeider_id, 'dato', g.dato) order by g.dato, g.medarbeider_id)
      from personal.feriegodkjenninger g
      where g.fagmiljo_id = personal_ferie_kalender.fagmiljo
    ), '[]'::jsonb),
    'avslag', coalesce((
      select jsonb_agg(jsonb_build_object('vedtak', a.vedtak_id, 'datoer', to_jsonb(a.datoer), 'art', v.art) order by v.fra, a.vedtak_id)
      from personal.ferieavslag a
      join personal.ferievedtak v on v.id = a.vedtak_id
      where a.fagmiljo_id = personal_ferie_kalender.fagmiljo
        and a.medarbeider_id = meg
        and a.slettet_kl is null
    ), '[]'::jsonb)
  );
end;
$$;

comment on function public.personal_ferie_kalender(uuid) is
  'Ferien i kalenderen: de godkjente datoene, og den innloggedes egne avslag (docs/personal.md §6.6).';

create function public.personal_feriegodkjenning(fagmiljo uuid, medarbeider uuid, dato date)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  aktor constant uuid := (select auth.uid());
  innsyn boolean;
begin
  perform intern.krev_funksjon('personal-ferie', personal_feriegodkjenning.fagmiljo);
  perform personal.krev_tilgang(personal_feriegodkjenning.fagmiljo, 'view');
  innsyn := personal_feriegodkjenning.medarbeider is not distinct from personal.meg(personal_feriegodkjenning.fagmiljo, aktor)
    or personal.er_ferieansvarlig(personal_feriegodkjenning.fagmiljo, aktor);
  return coalesce((
    select jsonb_build_object('godkjent', true)
      || case when innsyn then jsonb_build_object(
        'av', coalesce(personal.medarbeidernavn(s), nullif(btrim(concat_ws(' ', p.first_name, p.last_name)), ''), p.username),
        'kl', v.vedtatt_kl
      ) else '{}'::jsonb end
    from personal.feriegodkjenninger g
    join personal.ferievedtak v on v.id = g.vedtak_id
    left join personal.medarbeidere s on s.id = v.vedtatt_som
    left join public.profiles p on p.id = v.vedtatt_av
    where g.fagmiljo_id = personal_feriegodkjenning.fagmiljo
      and g.medarbeider_id = personal_feriegodkjenning.medarbeider
      and g.dato = personal_feriegodkjenning.dato
  ), jsonb_build_object('godkjent', false));
end;
$$;

comment on function public.personal_feriegodkjenning(uuid, uuid, date) is
  'Om ferien datoen er godkjent, og hvem som godkjente og når bare for medarbeideren selv og de ferieansvarlige (docs/personal.md §6.6).';

create function public.personal_slett_ferieavslag(fagmiljo uuid, vedtak uuid)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  aktor constant uuid := (select auth.uid());
  n integer;
begin
  perform intern.krev_funksjon('personal-ferie', personal_slett_ferieavslag.fagmiljo);
  perform personal.krev_tilgang(personal_slett_ferieavslag.fagmiljo, 'view');
  update personal.ferieavslag a set slettet_kl = now()
  where a.vedtak_id = personal_slett_ferieavslag.vedtak
    and a.fagmiljo_id = personal_slett_ferieavslag.fagmiljo
    and a.medarbeider_id = personal.meg(personal_slett_ferieavslag.fagmiljo, aktor)
    and a.slettet_kl is null;
  get diagnostics n = row_count;
  return n > 0;
end;
$$;

comment on function public.personal_slett_ferieavslag(uuid, uuid) is
  'Medarbeideren sletter sin egen markering av et avslått ferieønske; vedtaket står (docs/personal.md §6.6).';

revoke all on function public.personal_ferie_kalender(uuid) from public, anon, authenticated, service_role;
revoke all on function public.personal_feriegodkjenning(uuid, uuid, date) from public, anon, authenticated, service_role;
revoke all on function public.personal_slett_ferieavslag(uuid, uuid) from public, anon, authenticated, service_role;
grant execute on function public.personal_ferie_kalender(uuid) to authenticated;
grant execute on function public.personal_feriegodkjenning(uuid, uuid, date) to authenticated;
grant execute on function public.personal_slett_ferieavslag(uuid, uuid) to authenticated;

-- --- Dørklokken ------------------------------------------------------------------------

alter table public.personal_klokker drop constraint personal_klokker_slag;
alter table public.personal_klokker add constraint personal_klokker_slag check (
  slag in ('kalender', 'fritak', 'kladd', 'serier', 'aktiviteter', 'ferie', 'feriekalender')
  and (maned is not null or slag <> 'fritak')
  and (maned is null or slag not in ('kladd', 'serier', 'aktiviteter', 'ferie', 'feriekalender'))
);

drop policy "Den som har kalenderen, ser dørklokken" on public.personal_klokker;
create policy "Den som har kalenderen, ser dørklokken" on public.personal_klokker
for select
to authenticated
using (
  fagmiljo_id = any ((select public.mine_fagmiljoer_med_funksjon('personal'))::uuid[])
  and (
    slag = 'kalender'
    or (slag = 'fritak' and fagmiljo_id = any ((select public.mine_personalfagmiljoer('manageExemption'))::uuid[]))
    or (slag = 'kladd' and fagmiljo_id = any ((select public.mine_personalfagmiljoer('editCalendar'))::uuid[]))
    or (slag = 'serier' and fagmiljo_id = any ((select public.mine_fagmiljoer_med_funksjon('personal-gjentakelser'))::uuid[]))
    or (slag = 'aktiviteter' and fagmiljo_id = any ((select public.mine_fagmiljoer_med_funksjon('personal-aktiviteter'))::uuid[]))
    or (slag = 'ferie' and fagmiljo_id = any ((select public.mine_personalfagmiljoer('manageVacation'))::uuid[]))
    or (slag = 'feriekalender' and fagmiljo_id = any ((select public.mine_fagmiljoer_med_funksjon('personal-ferie'))::uuid[]))
  )
);

-- Ringer `feriekalender` for fagmiljøene der godkjenningene eller avslagene er endret.
create function personal.klokke_feriekalender()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  f uuid[] := '{}';
begin
  if tg_op <> 'DELETE' then
    f := f || (select array_agg(distinct n.fagmiljo_id) from nye n);
  end if;
  if tg_op <> 'INSERT' then
    f := f || (select array_agg(distinct g.fagmiljo_id) from gamle g);
  end if;
  perform personal.ring_klokker(f, '{}', 'feriekalender');
  return null;
end;
$$;

revoke all on function personal.klokke_feriekalender() from public, anon, authenticated, service_role;

do $$
declare
  t text;
begin
  foreach t in array array['feriegodkjenninger', 'ferieavslag'] loop
    execute format('create trigger %1$s_klokke_ny after insert on personal.%1$s referencing new table as nye for each statement execute function personal.klokke_feriekalender()', t);
    execute format('create trigger %1$s_klokke_endret after update on personal.%1$s referencing old table as gamle new table as nye for each statement execute function personal.klokke_feriekalender()', t);
    execute format('create trigger %1$s_klokke_slettet after delete on personal.%1$s referencing old table as gamle for each statement execute function personal.klokke_feriekalender()', t);
  end loop;
end;
$$;
