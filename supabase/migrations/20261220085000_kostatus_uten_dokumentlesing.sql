-- Kurateringskøens statuslesing leser ikke lenger arbeidsdokumentene (#1078).
--
-- `public.kuratering_kostatus()` hentet for hver gren som noen gang er laget,
-- hele den siste dekningsmatrisen og hele den siste evidensjournalen (store
-- jsonb-dokumenter) for å trekke ut to små lister: `utsatte` og
-- `kuratorjobber`. Målt i produksjonen 20.12.2026 med 672 grener: 0,07 s for å
-- finne dokumentene og 3,8 s for å pakke dem ut, 48 ganger i døgnet, og mer for
-- hver nye gren.
--
-- Nå står de to listene på grenen (`kuratering.grener`), satt når et dokument
-- lagres. Dokumentene kan bare legges til (`dokumenter_uforanderlig`), så
-- listene følger den siste versjonen av seg selv. Det som lagres, er det
-- dokumentet sier; hva som regnes som et kontrollpunkt, avgjøres fortsatt når
-- statusen leses (`kuratering.kontrollpunkter()` kan få nye punkter). Svaret
-- fra `kuratering_kostatus()` er det samme som før, og migrasjonen stopper
-- hvis det ikke er det. Ingen data endres ellers.

-- Nøklene dekningsmatrisen fører som stoppet av sikkerhetsfilteret. I plpgsql,
-- som hjelperne andre funksjoner kaller (`supabase/AGENTS.md`): planen
-- gjenbrukes da i økten.
create function kuratering.utsatte_i(p_dekningsmatrise jsonb)
returns text[]
language plpgsql
immutable
set search_path = ''
as $$
begin
  return (
    select coalesce(array_agg(distinct o ->> 'nokkel'), '{}')
    from jsonb_array_elements(
      case when jsonb_typeof(p_dekningsmatrise -> 'omrader') = 'array' then p_dekningsmatrise -> 'omrader' else '[]'::jsonb end
    ) o
    where o ->> 'status' = 'utsatt_sikkerhetsfilter' and o ->> 'nokkel' is not null
  );
end;
$$;

-- Navnene på kuratorjobbgrenene evidensjournalen viser til: bare det som står
-- først i hver oppføring og har formen til et grennavn under `kuratorjobb/`,
-- aldri resten av teksten.
create function kuratering.kuratorjobber_i(p_evidensjournal jsonb)
returns text[]
language plpgsql
immutable
set search_path = ''
as $$
begin
  return (
    select coalesce(array_agg(distinct x.navn), '{}')
    from (
      select substring(btrim(j.v) from '^kuratorjobb/[A-Za-z0-9._/-]{1,100}') navn
      from jsonb_array_elements_text(
        case when jsonb_typeof(p_evidensjournal -> 'kuratorjobber') = 'array' then p_evidensjournal -> 'kuratorjobber' else '[]'::jsonb end
      ) j(v)
    ) x
    where x.navn is not null
  );
end;
$$;

revoke all on function kuratering.utsatte_i(jsonb) from public, anon, authenticated, service_role;
revoke all on function kuratering.kuratorjobber_i(jsonb) from public, anon, authenticated, service_role;

alter table kuratering.grener
  add column utsatte text[] not null default '{}',
  add column kuratorjobber text[] not null default '{}';

comment on column kuratering.grener.utsatte is
  'Nøklene den siste dekningsmatrisen i grenen fører som stoppet av sikkerhetsfilteret. Avledet: settes når dokumentet lagres (dokumenter_til_grenen).';
comment on column kuratering.grener.kuratorjobber is
  'Navnene på kuratorjobbgrenene den siste evidensjournalen i grenen viser til. Avledet: settes når dokumentet lagres (dokumenter_til_grenen).';

-- Den siste versjonen av dokumentet bestemmer; en eldre versjon som legges
-- inn etterpå, endrer ingenting.
create function kuratering.dokument_til_grenen()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if exists (
    select 1 from kuratering.dokumenter d
    where d.gren = new.gren and d.art = new.art and d.versjon > new.versjon
  ) then
    return null;
  end if;
  if new.art = 'dekningsmatrise' then
    update kuratering.grener g set utsatte = kuratering.utsatte_i(new.innhold) where g.id = new.gren;
  else
    update kuratering.grener g set kuratorjobber = kuratering.kuratorjobber_i(new.innhold) where g.id = new.gren;
  end if;
  return null;
end;
$$;

revoke all on function kuratering.dokument_til_grenen() from public, anon, authenticated, service_role;

create trigger dokumenter_til_grenen after insert on kuratering.dokumenter
  for each row when (new.art in ('dekningsmatrise', 'evidensjournal'))
  execute function kuratering.dokument_til_grenen();

-- Svaret før endringen, til sammenligningen nederst. Ingen skriver i grenene
-- imellom: de nye kolonnene og utløseren over har alt tatt låsene, og de
-- holdes til migrasjonen er ferdig. (En egen låsesetning på toppnivå kan ikke
-- stå i en migrasjon: utrullingen sender setningene uten å åpne en
-- transaksjonsblokk, og da avviser PostgreSQL den.) Tabellen lever til
-- transaksjonen migrasjonen kjøres i, er ferdig.
create temporary table kostatus_for on commit drop as
select public.kuratering_kostatus() as svar;

-- Grenene som finnes: listene fra de siste dokumentene, lest én gang.
update kuratering.grener g
set utsatte = coalesce(kuratering.utsatte_i(m.innhold), '{}'),
    kuratorjobber = coalesce(kuratering.kuratorjobber_i(e.innhold), '{}')
from kuratering.grener x
left join lateral (
  select d.innhold from kuratering.dokumenter d
  where d.gren = x.id and d.art = 'dekningsmatrise'
  order by d.versjon desc limit 1
) m on true
left join lateral (
  select d.innhold from kuratering.dokumenter d
  where d.gren = x.id and d.art = 'evidensjournal'
  order by d.versjon desc limit 1
) e on true
where x.id = g.id and (m.innhold is not null or e.innhold is not null);

-- Som før, men listene leses fra grenen. `utsatte` gis i modellens rekkefølge
-- og bare for det som er et kontrollpunkt nå.
create or replace function public.kuratering_kostatus()
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'id', g.id,
    'stoff', g.stoff,
    'art', g.art,
    'status', g.status,
    'revisjon', g.revisjon,
    'runde', g.runde,
    'oppdatert_kl', g.oppdatert_kl,
    'publisert_kl', g.publisert_kl,
    'utsatte', coalesce((
      select jsonb_agg(p.nokkel order by p.i)
      from unnest(kuratering.kontrollpunkter()) with ordinality p(nokkel, i)
      where p.nokkel = any (g.utsatte)
    ), '[]'::jsonb),
    'kuratorjobber', to_jsonb(g.kuratorjobber)
  ) order by g.opprettet_kl), '[]'::jsonb)
  from kuratering.grener g
$$;

comment on function public.kuratering_kostatus() is
  'Kurateringsgrenene slik kurateringskøen og oppryddingen av kuratorjobbgrenene følger dem, med nøklene til de utsatte kontrollpunktene og navnene på kuratorjobbgrenene evidensjournalen viser til: ingen fagtekst, og uten å lese dokumentene. Bare for serveren (docs/kurateringsko.md).';

-- Grenene sammenlignes etter ID-en, så to grener med samme opprettelsestidspunkt
-- (rekkefølgen mellom dem er ikke bestemt, verken før eller nå) ikke stopper
-- migrasjonen.
do $$
declare
  for_ jsonb := (select jsonb_agg(x order by x ->> 'id') from kostatus_for f, jsonb_array_elements(f.svar) x);
  etter jsonb := (select jsonb_agg(x order by x ->> 'id') from jsonb_array_elements(public.kuratering_kostatus()) x);
begin
  if for_ is distinct from etter then
    raise exception 'kuratering_kostatus() svarer ikke det samme som før migrasjonen. Ingenting er endret.';
  end if;
end;
$$;
