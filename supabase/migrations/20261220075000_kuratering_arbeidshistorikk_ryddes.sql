-- destruktiv-godkjent: Peder 2026-12-20, arbeidshistorikken i avsluttede kurateringer og forhåndsvisningene i publiserte kurateringer slettes og ryddes fortløpende (#1078)
--
-- Arbeidshistorikken i avsluttede kurateringer slettes, og ryddes deretter
-- fortløpende (Peder 20.12.2026, #1078). Databasen var 585 MB mot kvoten på
-- 500 MB, og 259 MB av det var kurateringsgrenene, der 669 av 672 var
-- avsluttet.
--
-- Når en gren har vært avsluttet (publisert eller arkivert) i to døgn
-- (`kuratering.arbeidshistorikk_frist()`), fjernes innholdet i det som bare
-- var arbeid underveis:
--
-- 1. grentilstanden (`innhold`) og forhåndsvisningen i revisjonene som verken
--    er den siste (i en publisert gren: den publiserte), er vurdert eller er
--    sendt til kontroll;
-- 2. innholdet i de eldre versjonene av arbeidsdokumentene. Den siste
--    versjonen av hvert dokument står;
-- 3. i en publisert gren også forhåndsvisningen i revisjonene som beholdes
--    (Peder 20.12.2026 09:00: «Slett forhåndsvisningene også»). Den er en
--    lagret kopi av siden slik den ville blitt publisert; det som ble
--    publisert, står som sideversjonen. I en arkivert (forkastet) gren står
--    den, for der er den den eneste visningen som finnes.
--
-- Radene selv står, med fingeravtrykket, meldingen, hvem og når, og resultatet
-- av prøvepubliseringen. Tilstanden i den siste revisjonen og i hver vurderte
-- eller kontrollsendte revisjon står urørt, og det samme gjør vurderingene,
-- hendelsene, kommentarene og alt i grener som ikke er avsluttet. Publisert
-- faginnhold berøres ikke. En revisjon uten tilstand har
-- `teknisk.tilstand_fjernet` (og `forhandsvisning_fjernet`, som fra 6.11.2026)
-- med datoen, og et dokument uten innhold har `fjernet_kl`, så den som leser,
-- får vite hvorfor.
--
-- Migrasjonen sletter ingenting selv. Den legger inn regelen:
-- `kuratering.rydd_arbeidshistorikk()` rydder noen grener om gangen og kalles
-- hver natt av lagringstidsjobben
-- (`.github/workflows/gruppechat-lagringstid.yml`), som også kontrollerer at
-- ingenting står igjen. De 669 grenene som alt er avsluttet, ryddes av den
-- samme funksjonen den første natten, noen grener per kall.

-- Hvor lenge arbeidshistorikken står etter at grenen er avsluttet. Ingen leser
-- den etter avslutningen (kontrollen er ferdig, og den siste versjonen av alt
-- står); de to døgnene er til feilsøking rett etter en publisering.
create function kuratering.arbeidshistorikk_frist()
returns interval
language sql
immutable
set search_path = ''
as $$ select interval '2 days' $$;

revoke all on function kuratering.arbeidshistorikk_frist() from public, anon, authenticated, service_role;

comment on function kuratering.arbeidshistorikk_frist() is
  'Hvor lenge arbeidshistorikken i en kurateringsgren står etter at grenen er publisert eller arkivert (docs/kurateringsgrener.md, «Historikken»).';

-- Den nattlige kontrollen går med lesetilgang (som i
-- 20261206053517_lagringstid_kontrollrettighet.sql). Rollen leser alle
-- tabeller, men kaller bare funksjonene den har fått: fristen, og
-- `er_aktiv`, som visningen under bruker (en ren regel om statusene).
do $$
begin
  if exists (select from pg_roles where rolname = 'supabase_read_only_user') then
    grant usage on schema kuratering to supabase_read_only_user;
    grant execute on function kuratering.arbeidshistorikk_frist() to supabase_read_only_user;
    grant execute on function kuratering.er_aktiv(text) to supabase_read_only_user;
  end if;
end
$$;

alter table kuratering.grener add column ryddet_kl timestamptz;

comment on column kuratering.grener.ryddet_kl is
  'Når arbeidshistorikken i den avsluttede grenen ble ryddet (kuratering.rydd_arbeidshistorikk). Tom til da.';

-- Regelen, ett sted: grenene som er avsluttet, har stått ut fristen og ikke er
-- ryddet. Ryddingen tar dem herfra, og den nattlige kontrollen teller dem her.
-- `oppdatert_kl` er tidspunktet grenen ble avsluttet (`kuratering.sett_status`);
-- en avsluttet gren endres ikke siden.
create view kuratering.arbeidshistorikk_venter as
select g.id, g.revisjon, g.publisert_kl is not null as publisert, g.oppdatert_kl as avsluttet_kl
from kuratering.grener g
where not kuratering.er_aktiv(g.status)
  and g.ryddet_kl is null
  and g.oppdatert_kl < now() - kuratering.arbeidshistorikk_frist();

revoke all on kuratering.arbeidshistorikk_venter from public, anon, authenticated, service_role;

comment on view kuratering.arbeidshistorikk_venter is
  'Avsluttede kurateringsgrener der arbeidshistorikken har stått ut fristen og ikke er ryddet. Bare ID, revisjon, om grenen ble publisert, og tidspunkt; ingen fagtekst.';

-- Revisjonene som beholdes med tilstanden når grenen er avsluttet: den siste
-- (i en publisert gren: den publiserte), og hver som er vurdert eller sendt
-- til kontroll. Resten var arbeid underveis.
create function kuratering.revisjon_beholdes(p_gren uuid, p_siste integer, p_revisjon integer)
returns boolean
language sql
stable
set search_path = ''
as $$
  select p_revisjon = p_siste
    or exists (select 1 from kuratering.vurderinger v where v.gren = p_gren and v.revisjon = p_revisjon)
    or exists (
      select 1 from kuratering.hendelser h
      where h.gren = p_gren and h.hendelse = 'til_kontroll' and h.revisjon = p_revisjon
    )
$$;

revoke all on function kuratering.revisjon_beholdes(uuid, integer, integer) from public, anon, authenticated, service_role;

-- En revisjon kan mangle tilstanden bare når den er merket som ryddet.
-- validerer-eksisterende-rader: alle radene har tilstand i dag (kolonnen var «not null»), og tabellen har under 2000 rader
alter table kuratering.grenrevisjoner
  alter column innhold drop not null,
  add constraint grenrevisjoner_tilstand check (innhold is not null or teknisk ? 'tilstand_fjernet');

-- Et dokument mangler innholdet nøyaktig når det er ryddet.
-- validerer-eksisterende-rader: alle radene har innhold i dag (kolonnen var «not null»), og tabellen har under 4000 rader
alter table kuratering.dokumenter
  alter column innhold drop not null,
  add column fjernet_kl timestamptz,
  add constraint dokumenter_fjernet check ((innhold is null) = (fjernet_kl is not null));

comment on column kuratering.dokumenter.fjernet_kl is
  'Når innholdet i en eldre versjon ble slettet etter at grenen var avsluttet (kuratering.rydd_arbeidshistorikk). Tom når innholdet står.';

-- Historikken i grenene kan ikke endres eller slettes, unntatt sammen med
-- fagsiden når den slettes for godt (`fjern_stoff`), og unntatt ryddingen av
-- arbeidshistorikken: mens `kuratering.rydd_arbeidshistorikk()` arbeider, kan
-- nettopp det regelen sier, tømmes i en avsluttet gren, og ingenting annet i
-- raden kan endres, heller ikke da:
--
-- - i en revisjon som ikke beholdes: tilstanden og forhåndsvisningen;
-- - i en revisjon i en publisert gren: forhåndsvisningen alene;
-- - i et dokument som har en nyere versjon: innholdet.
create or replace function kuratering.avvis_endring()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  siste integer;
  publisert boolean;
begin
  if tg_op = 'DELETE'
    and old.infoside::text = any (string_to_array(nullif(current_setting('intern.sletter_stoffside', true), ''), ','))
  then
    return old;
  end if;
  if tg_op = 'UPDATE' and current_setting('kuratering.rydder_arbeidshistorikk', true) = 'ja' then
    select g.revisjon, g.publisert_kl is not null into siste, publisert
    from kuratering.grener g
    where g.id = old.gren and not kuratering.er_aktiv(g.status);
    if not found then
      null;
    elsif tg_table_name = 'grenrevisjoner' then
      if new.forhandsvisning is null
        and (new.gren, new.infoside, new.revisjon, new.grunnversjon, new.fingeravtrykk, new.melding, new.agent, new.profil, new.profil_navn, new.opprettet_kl)
          is not distinct from
          (old.gren, old.infoside, old.revisjon, old.grunnversjon, old.fingeravtrykk, old.melding, old.agent, old.profil, old.profil_navn, old.opprettet_kl)
        and new.teknisk - 'tilstand_fjernet' - 'forhandsvisning_fjernet' = old.teknisk - 'tilstand_fjernet' - 'forhandsvisning_fjernet'
        and (
          (new.innhold is null and not kuratering.revisjon_beholdes(old.gren, siste, old.revisjon))
          or (publisert and new.innhold is not distinct from old.innhold)
        )
      then
        return new;
      end if;
    elsif tg_table_name = 'dokumenter' then
      if new.innhold is null and new.fjernet_kl is not null and old.innhold is not null
        and (new.id, new.gren, new.infoside, new.art, new.versjon, new.agent, new.opprettet_kl)
          is not distinct from
          (old.id, old.gren, old.infoside, old.art, old.versjon, old.agent, old.opprettet_kl)
        and exists (
          select 1 from kuratering.dokumenter d
          where d.gren = old.gren and d.art = old.art and d.versjon > old.versjon
        )
      then
        return new;
      end if;
    end if;
  end if;
  raise exception 'Historikken i kurateringsgrenene kan ikke endres eller slettes.' using errcode = '42501';
end;
$$;

-- Rydder arbeidshistorikken i de avsluttede grenene som har stått ut fristen,
-- de eldste først og høyst `p_grener` om gangen, så hver transaksjon er liten.
-- Gir antallet grener som ble ryddet; 0 når ingen venter. En gren ryddes én
-- gang: en avsluttet gren får aldri nye revisjoner eller dokumenter. To kall
-- samtidig skader ikke: det andre venter på raden og finner den ryddet.
create function kuratering.rydd_arbeidshistorikk(p_grener integer default 25)
returns integer
language plpgsql
set search_path = ''
as $$
declare
  g record;
  dato constant text := to_char(now() at time zone 'utc', 'YYYY-MM-DD');
  antall integer := 0;
begin
  perform set_config('kuratering.rydder_arbeidshistorikk', 'ja', true);
  for g in
    select v.id, v.revisjon, v.publisert
    from kuratering.arbeidshistorikk_venter v
    order by v.avsluttet_kl, v.id
    limit least(greatest(coalesce(p_grener, 25), 1), 100)
  loop
    update kuratering.grenrevisjoner r
    set innhold = null,
        forhandsvisning = null,
        teknisk = r.teknisk
          || jsonb_build_object('tilstand_fjernet', dato)
          || case when r.forhandsvisning is null then '{}'::jsonb else jsonb_build_object('forhandsvisning_fjernet', dato) end
    where r.gren = g.id
      and r.innhold is not null
      and not kuratering.revisjon_beholdes(g.id, g.revisjon, r.revisjon);

    if g.publisert then
      update kuratering.grenrevisjoner r
      set forhandsvisning = null,
          teknisk = r.teknisk || jsonb_build_object('forhandsvisning_fjernet', dato)
      where r.gren = g.id and r.forhandsvisning is not null;
    end if;

    update kuratering.dokumenter d
    set innhold = null, fjernet_kl = now()
    where d.gren = g.id
      and d.innhold is not null
      and exists (
        select 1 from kuratering.dokumenter n
        where n.gren = d.gren and n.art = d.art and n.versjon > d.versjon
      );

    update kuratering.grener x set ryddet_kl = now() where x.id = g.id and x.ryddet_kl is null;
    antall := antall + 1;
  end loop;
  perform set_config('kuratering.rydder_arbeidshistorikk', '', true);
  return antall;
end;
$$;

revoke all on function kuratering.rydd_arbeidshistorikk(integer) from public, anon, authenticated, service_role;

comment on function kuratering.rydd_arbeidshistorikk(integer) is
  'Sletter arbeidshistorikken (mellomrevisjonenes tilstand og forhåndsvisning, eldre dokumentversjoner, og i publiserte grener alle forhåndsvisningene) i grener som har vært avsluttet lenger enn fristen, noen grener om gangen. Kalles av den nattlige lagringstidsjobben (docs/kurateringsgrener.md, «Historikken»).';

-- Et dokument i grenen, den siste versjonen eller en bestemt. Som før, og en
-- eldre versjon der innholdet er slettet, gis uten innhold og med grunnen.
create or replace function kuratering.h_les_dokument(p_aktor kuratering.aktor, p_data jsonb)
returns jsonb
language plpgsql
stable
set search_path = ''
as $$
declare
  g kuratering.grener;
  d kuratering.dokumenter;
begin
  select x.* into g from kuratering.grener x where x.id = (p_data ->> 'gren')::uuid;
  if g.id is null then
    raise exception 'Fant ikke kurateringsgrenen.' using errcode = 'PT404';
  end if;
  if not p_aktor.admin and not ('kontrollor' = any (p_aktor.roller)) then
    perform kuratering.krev_kurator(p_aktor, g);
  end if;
  select x.* into d from kuratering.dokumenter x
  where x.gren = g.id and x.art = p_data ->> 'art'
    and (p_data ->> 'versjon' is null or x.versjon = (p_data ->> 'versjon')::integer)
  order by x.versjon desc limit 1;
  if d.id is null then
    raise exception 'Grenen har ikke dokumentet.' using errcode = 'PT404';
  end if;
  if d.innhold is null then
    return jsonb_build_object(
      'art', d.art, 'versjon', d.versjon, 'kl', d.opprettet_kl, 'innhold', null,
      'innhold_fjernet', to_char(d.fjernet_kl at time zone 'utc', 'YYYY-MM-DD'),
      'grunn', 'Innholdet i eldre versjoner av arbeidsdokumentene slettes når kurateringen er avsluttet. Den siste versjonen står.'
    );
  end if;
  return jsonb_build_object('art', d.art, 'versjon', d.versjon, 'kl', d.opprettet_kl, 'innhold', d.innhold);
end;
$$;
