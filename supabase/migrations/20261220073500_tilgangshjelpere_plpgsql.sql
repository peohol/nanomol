-- Tilgangshjelperne som kalles per rad, i plpgsql (#1077, funn F1)
--
-- Elleve små tilgangshjelpere kalles per rad, i flere lag, fra de vanligste
-- kallene i appen (bjella, gruppene, forsidepanelene). De var skrevet i
-- `language sql`. En SQL-funksjon med `set search_path` kan ikke flettes inn i
-- spørringen som kaller den, og på Postgres 17 (produksjonen) blir den tolket
-- og planlagt på nytt hver gang den kalles fra en annen funksjon. Det meste av
-- tiden gikk derfor til planlegging, ikke til data. plpgsql beholder planen i
-- økten. Testdatabasen (Postgres 18) viser ikke forskjellen.
--
-- Endringen er mekanisk. Hver funksjon har samme signatur, samme uttrykk,
-- samme `stable`, `security definer` og `search_path` som før; bare språket er
-- byttet. `create or replace` beholder rettighetene, kommentarene og alt som
-- viser til funksjonene. Ingen tilgangsregel er endret.
--
-- Hele kjeden gjøres om samlet: står én SQL-funksjon igjen midt i kjeden,
-- planlegges alt under den fortsatt på nytt. Forrige definisjon av hver
-- funksjon står i kommentaren over den.

-- Forrige definisjon: 20261113140000_fagmiljoer.sql
create or replace function intern.er_systemarkitekt(bruker uuid)
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  return exists (
    select 1 from public.systemroller s
    where s.bruker_id = er_systemarkitekt.bruker
      and s.rolle = 'systemarkitekt'
      and s.tilbakekalt_kl is null
  );
end
$$;

-- Forrige definisjon: 20261114103000_aktivt_medlemskap.sql
create or replace function intern.har_aktivt_medlemskap(bruker uuid)
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  return har_aktivt_medlemskap.bruker is not null and (
    exists (
      select 1
      from public.medlemskap m
      join public.fagmiljoer f on f.id = m.fagmiljo_id
      where m.bruker_id = har_aktivt_medlemskap.bruker
        and m.status = 'aktiv'
        and f.status = 'aktiv'
    )
    or intern.er_systemarkitekt(har_aktivt_medlemskap.bruker)
  );
end
$$;

-- Forrige definisjon: 20261114113500_rettighetshjelpere.sql
create or replace function intern.er_medlem_i(fagmiljo uuid, bruker uuid default auth.uid())
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  return er_medlem_i.fagmiljo is not null and er_medlem_i.bruker is not null and (
    exists (
      select 1
      from public.medlemskap m
      join public.fagmiljoer f on f.id = m.fagmiljo_id
      where m.bruker_id = er_medlem_i.bruker
        and m.fagmiljo_id = er_medlem_i.fagmiljo
        and m.status = 'aktiv'
        and f.status = 'aktiv'
    )
    or intern.er_systemarkitekt(er_medlem_i.bruker)
  );
end
$$;

-- Forrige definisjon: 20261127190000_eget_medlemskap.sql
create or replace function intern.er_eget_medlem_i(fagmiljo uuid, bruker uuid default auth.uid())
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  return er_eget_medlem_i.fagmiljo is not null and er_eget_medlem_i.bruker is not null and exists (
    select 1
    from public.medlemskap m
    join public.fagmiljoer f on f.id = m.fagmiljo_id
    where m.bruker_id = er_eget_medlem_i.bruker
      and m.fagmiljo_id = er_eget_medlem_i.fagmiljo
      and m.status = 'aktiv'
      and f.status = 'aktiv'
  );
end
$$;

-- Forrige definisjon: 20261114113500_rettighetshjelpere.sql
create or replace function intern.kan_lese_omfang(omfang text, fagmiljo uuid, bruker uuid default auth.uid())
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  return coalesce(
    case kan_lese_omfang.omfang
      when 'felles' then intern.har_aktivt_medlemskap(kan_lese_omfang.bruker)
      when 'fagmiljo' then intern.er_medlem_i(kan_lese_omfang.fagmiljo, kan_lese_omfang.bruker)
      when 'gruppe' then kan_lese_omfang.bruker is not null and intern.er_systemarkitekt(kan_lese_omfang.bruker)
      else false
    end,
    false
  );
end
$$;

-- Forrige definisjon: 20261114232000_grupper.sql
create or replace function intern.kan_vaere_med_i_gruppe(g public.grupper, bruker uuid)
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  return coalesce(
    kan_vaere_med_i_gruppe.bruker is not null
    and intern.har_aktivt_medlemskap(kan_vaere_med_i_gruppe.bruker)
    and (g.art = 'tverrfaglig' or intern.er_medlem_i(g.fagmiljo_id, kan_vaere_med_i_gruppe.bruker)),
    false
  );
end
$$;

-- Forrige definisjon: 20261114232000_grupper.sql. Den ga rollen fra den første
-- raden spørringen fant, eller null uten treff; `select … into` uten `strict`
-- gjør det samme.
create or replace function intern.grupperolle(gruppe uuid, bruker uuid default auth.uid())
returns text
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  funnet text;
begin
  select m.rolle
  into funnet
  from public.grupper g
  join public.gruppemedlemskap m on m.gruppe_id = g.id
  where g.id = grupperolle.gruppe
    and g.status = 'aktiv'
    and m.bruker_id = grupperolle.bruker
    and m.status = 'aktiv'
    and intern.kan_vaere_med_i_gruppe(g, grupperolle.bruker);
  return funnet;
end
$$;

-- Forrige definisjon: 20261114232000_grupper.sql
create or replace function intern.kan_lese_gruppe(gruppe uuid, bruker uuid default auth.uid())
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  return coalesce(
    kan_lese_gruppe.gruppe is not null
    and intern.har_aktivt_medlemskap(kan_lese_gruppe.bruker)
    and (
      intern.grupperolle(kan_lese_gruppe.gruppe, kan_lese_gruppe.bruker) is not null
      or (intern.er_systemarkitekt(kan_lese_gruppe.bruker)
          and exists (select 1 from public.grupper g where g.id = kan_lese_gruppe.gruppe))
    ),
    false
  );
end
$$;

-- Forrige definisjon: 20261114232000_grupper.sql
create or replace function intern.kan_lese_samhandling(fagmiljo uuid, gruppe uuid, bruker uuid default auth.uid())
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  return case
    when kan_lese_samhandling.gruppe is not null then
      intern.kan_lese_gruppe(kan_lese_samhandling.gruppe, kan_lese_samhandling.bruker)
    when kan_lese_samhandling.fagmiljo is not null then
      intern.kan_lese_omfang('fagmiljo', kan_lese_samhandling.fagmiljo, kan_lese_samhandling.bruker)
    else intern.kan_lese_omfang('felles', null, kan_lese_samhandling.bruker)
  end;
end
$$;

-- Forrige definisjon: 20261215040000_personal_diskusjoner.sql
create or replace function intern.kan_lese_personal(fagmiljo uuid, bruker uuid default auth.uid())
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  return coalesce(
    kan_lese_personal.fagmiljo is not null
    and kan_lese_personal.bruker is not null
    and intern.har_aktivt_medlemskap(kan_lese_personal.bruker)
    and intern.funksjon_tilgjengelig('personal', kan_lese_personal.fagmiljo, kan_lese_personal.bruker),
    false
  );
end
$$;

-- Forrige definisjon: 20261215040000_personal_diskusjoner.sql
create or replace function intern.kan_lese_rekkevidde(
  omfang text,
  fagmiljo uuid,
  gruppe uuid,
  bruker uuid default auth.uid()
)
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  return case
    when kan_lese_rekkevidde.omfang = 'personal' then
      intern.kan_lese_personal(kan_lese_rekkevidde.fagmiljo, kan_lese_rekkevidde.bruker)
    else intern.kan_lese_samhandling(kan_lese_rekkevidde.fagmiljo, kan_lese_rekkevidde.gruppe, kan_lese_rekkevidde.bruker)
  end;
end
$$;
