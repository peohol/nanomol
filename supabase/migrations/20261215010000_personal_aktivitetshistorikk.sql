-- Historikk og gjenoppretting for felles aktiviteter (#957 del 2,
-- docs/personal-aktiviteter.md §15).
--
-- Aktivitetene har alt en uforanderlig logg (`personal.aktivitetslogg`) med
-- hele roten før og etter hver kommando, og `public.personal_aktivitetslogg`
-- gir den til eieren og den lokale administratoren. Ingenting nytt loggføres:
-- historikken, grupperingen og forhåndsvisningen regnes av de bildene i
-- `_delt/personal/aktivitetshistorikk.ts`. Denne migrasjonen legger til det
-- som mangler for å gjenopprette en tidligere versjon:
--
-- 1. `personal.aktivitetsgjenopprettinger`: merket som sier at en loggføring
--    var en gjenoppretting, og av hvilken versjon (loggføringen den viser
--    til). Ingen kopi av innholdet; raden følger loggføringen (cascade), så
--    oppbevaringstiden er loggens.
-- 2. `personal.skriv_aktivitetsrader`: setter radene i en rot til det de er i
--    et bilde. Brukes av angringen (som før) og av gjenopprettingen.
-- 3. `public.personal_aktivitetslogg`: som før, og i tillegg merket for
--    gjenopprettinger og lesing av en rot som er slettet, for den som eide
--    den da den ble slettet (ellers kunne bare den lokale administratoren
--    gjenopprette en slettet aktivitet).
-- 4. `public.personal_slettede_aktiviteter(fagmiljø)`: røttene uten rader som
--    den innloggede kunne administrere da de ble slettet, slik de sto.
-- 5. `public.personal_gjenopprett_aktivitetsversjon(fagmiljø, logg, foer,
--    revisjon)`: setter aktiviteten tilbake til versjonen i loggføringen, som
--    en ny, validert og loggført kommando.
-- 6. `public.personal_gjenopprett_aktivitetsforekomst(fagmiljø, logg, foer,
--    serie, dato, revisjon)`: setter én forekomst tilbake til det den var i
--    versjonen, som én kommando med én føring i loggen. Hva forekomsten var,
--    leser databasen selv av versjonen.
--
-- Rettighetene er de aktivitetene har (§9.5): eieren og den lokale
-- administratoren. En gjenoppretting endrer aldri eierskapet, og innholdet
-- kontrolleres som ved en vanlig lagring (målgruppen, kategorien, og retten
-- til å la aktiviteten gi andre en status). Statusene en aktivitet gir,
-- stemmes av når transaksjonen avsluttes, som ved enhver annen endring (§12.3):
-- egne statuser, bortvalg og rekkefølgen mellom aktiviteter står.
--
-- Bare utvidende: én ny tabell og nye funksjoner. `personal_angre_aktivitet`
-- og `personal_aktivitetslogg` er de samme som i
-- 20261209125706_personal_aktiviteter_bakover.sql og
-- 20261204190000_personal_aktivitetseier_vis_som.sql, med endringene som er
-- merket under. Eldre klientversjoner virker som før: svaret fra
-- `personal_aktivitetslogg` har bare fått et nytt felt.
--
-- Tilbakeføring: en ny migrasjon som fjerner de tre nye funksjonene i
-- `public`, tabellen og hjelpefunksjonene, og setter `personal_angre_aktivitet`
-- og `personal_aktivitetslogg` tilbake til de forrige definisjonene.

-- --- 1. Merket for en gjenoppretting ----------------------------------------------------------

create table personal.aktivitetsgjenopprettinger (
  logg_id bigint primary key references personal.aktivitetslogg (id) on delete cascade,
  -- Loggføringen versjonen står i: slik aktiviteten sto etter den, eller rett før den (`versjon_foer`).
  versjon bigint not null,
  versjon_foer boolean not null default false,
  omfang text not null,
  constraint aktivitetsgjenopprettinger_omfang check (omfang in ('hele', 'bare_denne'))
);

alter table personal.aktivitetsgjenopprettinger enable row level security;

comment on table personal.aktivitetsgjenopprettinger is
  'Merker en loggføring i aktivitetsloggen som en gjenoppretting av en tidligere versjon (#957, docs/personal-aktiviteter.md §15). Følger loggføringen og oppbevaringstiden dens.';

-- Merket står som loggen: det fjernes bare sammen med loggføringen, av ryddingen.
create function personal.aktivitetsgjenoppretting_uforanderlig()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'DELETE' and current_setting('personal.rydder_aktiviteter', true) = 'ja' then
    return old;
  end if;
  raise exception 'Gjenopprettingene kan ikke endres.' using errcode = '23514';
end;
$$;

revoke all on function personal.aktivitetsgjenoppretting_uforanderlig() from public, anon, authenticated, service_role;

create trigger aktivitetsgjenopprettinger_uforanderlig before update or delete on personal.aktivitetsgjenopprettinger
for each row execute function personal.aktivitetsgjenoppretting_uforanderlig();

-- --- 2. Radene i en rot fra et bilde ------------------------------------------------------------

-- Legger inn unntakene `unntak` (slik et bilde av roten har dem) for raden
-- `serie`. Den som kaller, har fjernet dem som skal erstattes.
create function personal.skriv_aktivitetsunntak(fagmiljo uuid, serie uuid, unntak jsonb)
returns void
language sql
security definer
set search_path = ''
as $$
  insert into personal.aktivitetsunntak (serie_id, dato, art, ny_dato, dager, fra_min, til_min, kategori_id, tittel, beskrivelse, malgruppe)
  select skriv_aktivitetsunntak.serie, (u ->> 'dato')::date, u ->> 'art', (u ->> 'ny_dato')::date, (u ->> 'dager')::smallint, (u ->> 'fra')::smallint, (u ->> 'til')::smallint,
    case when jsonb_typeof(u -> 'kategori') = 'object' then personal.kategori_id(skriv_aktivitetsunntak.fagmiljo, u -> 'kategori' ->> 'nokkel') end,
    u ->> 'tittel', u ->> 'beskrivelse', case when jsonb_typeof(u -> 'malgruppe') = 'object' then u -> 'malgruppe' end
  from jsonb_array_elements(case when jsonb_typeof(skriv_aktivitetsunntak.unntak) = 'array' then skriv_aktivitetsunntak.unntak else '[]'::jsonb end) u
$$;

revoke all on function personal.skriv_aktivitetsunntak(uuid, uuid, jsonb) from public, anon, authenticated, service_role;

-- Setter radene `rader` i roten til det de er i `bilde` (et bilde av roten som
-- `personal.rot_json` gir): radene fjernes, og de som står i bildet, legges
-- inn igjen med unntakene sine. Den som kaller, har låst roten, kontrollert
-- myndigheten og fører kommandoen i loggen etterpå.
create function personal.skriv_aktivitetsrader(fagmiljo uuid, rot uuid, bilde jsonb, rader text[])
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  meg constant uuid := (select auth.uid());
  r text;
  a jsonb;
begin
  delete from personal.aktivitetsserier y where y.id = any (skriv_aktivitetsrader.rader::uuid[]);
  foreach r in array skriv_aktivitetsrader.rader loop
    a := personal.rad_i(skriv_aktivitetsrader.bilde, r);
    continue when a is null;
    insert into personal.aktivitetsserier (id, rot, omfang_type, fagmiljo_id, kategori_id, tittel, beskrivelse, start, gyldig_fra, slutt,
      dager, fra_min, til_min, regel, malgruppe, eier, eier_som, opprettet_av, opprettet_kl, endret_av, endret_kl, opprinnelig)
    values (r::uuid, skriv_aktivitetsrader.rot, 'fagmiljo', skriv_aktivitetsrader.fagmiljo,
      personal.kategori_id(skriv_aktivitetsrader.fagmiljo, a -> 'kategori' ->> 'nokkel'), a ->> 'tittel', a ->> 'beskrivelse',
      (a ->> 'start')::date, (a ->> 'gyldig_fra')::date, (a ->> 'slutt')::date, (a ->> 'dager')::smallint, (a ->> 'fra')::smallint, (a ->> 'til')::smallint,
      case when jsonb_typeof(a -> 'regel') = 'object' then a -> 'regel' end, a -> 'malgruppe',
      (a -> 'eier' ->> 'id')::uuid, (a -> 'eier' ->> 'som')::uuid, (a -> 'opprettet_av' ->> 'id')::uuid, coalesce((a ->> 'opprettet_kl')::timestamptz, now()),
      meg, now(), (a ->> 'opprinnelig')::date);
    perform personal.skriv_aktivitetsunntak(skriv_aktivitetsrader.fagmiljo, r::uuid, a -> 'unntak');
  end loop;
end;
$$;

revoke all on function personal.skriv_aktivitetsrader(uuid, uuid, jsonb, text[]) from public, anon, authenticated, service_role;

-- Radene som er ulike i to bilder av roten (lagt til, fjernet eller endret).
create function personal.ulike_aktivitetsrader(a jsonb, b jsonb)
returns text[]
language sql
immutable
set search_path = ''
as $$
  select coalesce(array_agg(x.id order by x.id), '{}')
  from (
    select v ->> 'id' as id from jsonb_array_elements(case when jsonb_typeof(a) = 'array' then a else '[]'::jsonb end) v
    union
    select v ->> 'id' from jsonb_array_elements(case when jsonb_typeof(b) = 'array' then b else '[]'::jsonb end) v
  ) x
  where personal.radinnhold(personal.rad_i(a, x.id)) is distinct from personal.radinnhold(personal.rad_i(b, x.id))
$$;

revoke all on function personal.ulike_aktivitetsrader(jsonb, jsonb) from public, anon, authenticated, service_role;

-- Som i 20261209125706_personal_aktiviteter_bakover.sql. Endret: radene som
-- er ulike, og skrivingen av dem, går gjennom de to felles funksjonene over.
create or replace function public.personal_angre_aktivitet(fagmiljo uuid, logg bigint)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  meg constant uuid := (select auth.uid());
  l personal.aktivitetslogg;
  naa jsonb;
  rader text[];
  r text;
  e jsonb;
begin
  perform personal.krev_skrivetilgang(personal_angre_aktivitet.fagmiljo, 'createActivity');
  perform intern.krev_funksjon('personal-aktiviteter', personal_angre_aktivitet.fagmiljo);
  select * into l from personal.aktivitetslogg y where y.id = personal_angre_aktivitet.logg and y.fagmiljo_id = personal_angre_aktivitet.fagmiljo;
  if l.id is null then
    raise exception 'Endringen finnes ikke.' using errcode = 'P0002';
  end if;
  perform personal.las_rot(l.rot);
  naa := personal.rot_json(l.rot, false);
  rader := personal.ulike_aktivitetsrader(l.foer, l.etter);
  foreach r in array rader loop
    if personal.radinnhold(personal.rad_i(naa, r)) is distinct from personal.radinnhold(personal.rad_i(l.etter, r)) then
      raise exception 'Aktiviteten er endret siden. Den er hentet på nytt.' using errcode = 'PT409';
    end if;
    foreach e in array array_remove(array[personal.rad_i(naa, r), personal.rad_i(l.foer, r)], null) loop
      if (personal.aktivitetsmyndighet('fagmiljo', personal_angre_aktivitet.fagmiljo, null, personal.eierident_json(e), meg)).administrere is not true then
        raise exception 'En annen del av serien har en annen eier. Be den lokale administratoren om å endre den.' using errcode = '42501';
      end if;
    end loop;
  end loop;
  if l.dato is null then
    raise exception 'Endringen kan ikke angres.' using errcode = '22023';
  end if;
  perform personal.skriv_aktivitetsrader(personal_angre_aktivitet.fagmiljo, l.rot, l.foer, rader);
  begin
    return personal.logg_aktivitet(personal_angre_aktivitet.fagmiljo, l.rot, 'angret', l.omfang, l.dato, naa);
  exception when sqlstate '23514' or sqlstate '22023' then
    -- Andre deler av serien er endret siden på en måte som ikke går sammen med angringen.
    raise exception 'Aktiviteten er endret siden. Den er hentet på nytt.' using errcode = 'PT409';
  end;
end;
$$;

-- --- 3. Loggen: merket, og en slettet aktivitet for den som eide den ----------------------------

-- Føringen roten sist fikk, når roten ikke har noen rader igjen: aktiviteten
-- er slettet, og `foer` i føringen er slik den sto.
create function personal.aktivitetens_sletting(fagmiljo uuid, rot uuid)
returns personal.aktivitetslogg
language sql
stable
security definer
set search_path = ''
as $$
  select l from personal.aktivitetslogg l
  where l.fagmiljo_id = aktivitetens_sletting.fagmiljo and l.rot = aktivitetens_sletting.rot
    and not exists (select 1 from personal.aktivitetsserier s where s.rot = aktivitetens_sletting.rot)
  order by l.id desc
  limit 1
$$;

revoke all on function personal.aktivitetens_sletting(uuid, uuid) from public, anon, authenticated, service_role;

-- Som i 20261204190000_personal_aktivitetseier_vis_som.sql. Endret: den som
-- eide en del av aktiviteten da den ble slettet, leser fortsatt loggen (ellers
-- kunne hen ikke gjenopprette den), og en gjenoppretting har `gjenoppretting`
-- (versjonen den viser til, og omfanget).
create or replace function public.personal_aktivitetslogg(fagmiljo uuid, rot uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  meg constant uuid := (select auth.uid());
  r constant text := personal.krev_tilgang(personal_aktivitetslogg.fagmiljo, 'createActivity');
  alle boolean;
  ident uuid;
begin
  perform intern.krev_funksjon('personal-aktiviteter', personal_aktivitetslogg.fagmiljo);
  ident := personal.aktivitetsident(personal_aktivitetslogg.fagmiljo, meg);
  alle := personal.kan(r, 'manageActivities');
  if not alle and not exists (
    select 1 from personal.aktivitetsserier s
    where s.rot = personal_aktivitetslogg.rot and s.fagmiljo_id = personal_aktivitetslogg.fagmiljo
      and personal.eierident(s.eier, s.eier_som) = ident
  ) and jsonb_array_length(personal.egne_deler(
    (personal.aktivitetens_sletting(personal_aktivitetslogg.fagmiljo, personal_aktivitetslogg.rot)).foer, ident)) = 0 then
    raise exception 'Aktiviteten finnes ikke.' using errcode = 'P0002';
  end if;
  return coalesce((
    select jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
      'gjenoppretting', (
        select jsonb_strip_nulls(jsonb_build_object('versjon', g.versjon, 'foer', nullif(g.versjon_foer, false), 'omfang', g.omfang))
        from personal.aktivitetsgjenopprettinger g where g.logg_id = l.id
      )
    )) || jsonb_build_object(
      'id', l.id, 'tid', l.tid, 'handling', l.handling, 'omfang', l.omfang, 'dato', l.dato,
      'aktor', case when l.aktor is not null then jsonb_build_object('id', l.aktor, 'navn', personal.kontonavn(l.aktor)) end,
      'foer', case when alle then l.foer else personal.egne_deler(l.foer, ident) end,
      'etter', case when alle then l.etter else personal.egne_deler(l.etter, ident) end
    ) order by l.id)
    from personal.aktivitetslogg l
    where l.fagmiljo_id = personal_aktivitetslogg.fagmiljo and l.rot = personal_aktivitetslogg.rot
      -- Andre enn den lokale administratoren ser bare endringene av delene de eide.
      and (alle or personal.egne_deler(l.foer, ident) is distinct from personal.egne_deler(l.etter, ident))
  ), '[]'::jsonb);
end;
$$;

-- --- 4. De slettede aktivitetene ---------------------------------------------------------------

-- Aktivitetene i fagmiljøet som er slettet i sin helhet (roten har ingen
-- rader), så lenge loggen har dem: for den lokale administratoren alle, for
-- andre dem de eide en del av da de ble slettet, og bare de delene. Hver med
-- roten og revisjonen (til gjenopprettingen), føringen som slettet den, når og
-- av hvem, og radene slik de sto. Nyeste først.
create function public.personal_slettede_aktiviteter(fagmiljo uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  f constant uuid := personal_slettede_aktiviteter.fagmiljo;
  meg constant uuid := (select auth.uid());
  r constant text := personal.krev_tilgang(f, 'createActivity');
  alle boolean;
  ident uuid;
begin
  perform intern.krev_funksjon('personal-aktiviteter', f);
  ident := personal.aktivitetsident(f, meg);
  alle := personal.kan(r, 'manageActivities');
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'rot', x.rot,
      'revisjon', (select y.revisjon from personal.aktivitetsrotter y where y.rot = x.rot),
      'logg', x.id,
      'tid', x.tid,
      'aktor', case when x.aktor is not null then jsonb_build_object('id', x.aktor, 'navn', personal.kontonavn(x.aktor)) end,
      'serier', x.deler
    ) order by x.id desc)
    from (
      select l.id, l.rot, l.tid, l.aktor,
        case when alle then coalesce(l.foer, '[]'::jsonb) else personal.egne_deler(l.foer, ident) end as deler
      from (
        select distinct on (y.rot) y.* from personal.aktivitetslogg y
        where y.fagmiljo_id = f
        order by y.rot, y.id desc
      ) l
      where not exists (select 1 from personal.aktivitetsserier s where s.rot = l.rot)
    ) x
    where jsonb_array_length(x.deler) > 0
  ), '[]'::jsonb);
end;
$$;

comment on function public.personal_slettede_aktiviteter(uuid) is
  'Aktivitetene som er slettet i sin helhet og kan gjenopprettes fra loggen, for eieren da og den lokale administratoren (#957, docs/personal-aktiviteter.md §15).';

revoke all on function public.personal_slettede_aktiviteter(uuid) from public, anon, authenticated, service_role;
grant execute on function public.personal_slettede_aktiviteter(uuid) to authenticated;

-- --- 5. Gjenopprett en versjon -----------------------------------------------------------------

-- Det en kommando tar imot for en aktivitet (`Aktivitetsinndata`), fra en rad
-- i et bilde av roten; med `unntak` fra forekomsten som er endret for seg.
create function personal.aktivitet_fra_bilde(e jsonb, unntak jsonb default null)
returns jsonb
language sql
immutable
set search_path = ''
as $$
  select case when unntak is null then jsonb_build_object(
    'kategori', e -> 'kategori' ->> 'nokkel', 'tittel', e -> 'tittel', 'beskrivelse', e -> 'beskrivelse',
    'start', e -> 'start', 'dager', e -> 'dager', 'fra', e -> 'fra', 'til', e -> 'til',
    'regel', e -> 'regel', 'malgruppe', e -> 'malgruppe'
  ) else jsonb_build_object(
    'kategori', coalesce(unntak -> 'kategori' ->> 'nokkel', e -> 'kategori' ->> 'nokkel'),
    'tittel', coalesce(nullif(unntak -> 'tittel', 'null'::jsonb), e -> 'tittel'), 'beskrivelse', unntak -> 'beskrivelse',
    'start', unntak -> 'ny_dato', 'dager', unntak -> 'dager', 'fra', unntak -> 'fra', 'til', unntak -> 'til',
    'regel', null, 'malgruppe', coalesce(nullif(unntak -> 'malgruppe', 'null'::jsonb), e -> 'malgruppe')
  ) end
$$;

revoke all on function personal.aktivitet_fra_bilde(jsonb, jsonb) from public, anon, authenticated, service_role;

-- Dagene en rad i et bilde av roten kan ha forekomster: fra og med, til og med.
create function personal.radens_dager(e jsonb, out fra date, out til date)
language sql
immutable
set search_path = ''
as $$
  select coalesce((e ->> 'gyldig_fra')::date, (e ->> 'start')::date),
    case when jsonb_typeof(e -> 'regel') = 'object' then coalesce((e ->> 'slutt')::date, date '2099-12-31')
      else (e ->> 'start')::date + ((e ->> 'dager')::integer - 1) end
$$;

revoke all on function personal.radens_dager(jsonb) from public, anon, authenticated, service_role;

-- Setter aktiviteten (roten) tilbake til versjonen i loggføringen `logg`: slik
-- den sto etter føringen, eller rett før den (`foer`). En ny kommando som alle
-- andre: roten låses, `revisjon` må være den klienten så (`PT409`), og
-- endringen føres i loggen og kan angres.
--
-- - Bare radene som er ulike nå og da, røres, og av dem bare de den innloggede
--   kan administrere, både som de står og som de sto: den som eier en del av
--   en serie, gjenoppretter sin del, slik loggen viser den for hen. Uten
--   myndighet over noen av dem: `42501`.
-- - Noe må komme tilbake: en versjon der aktiviteten (eller den innloggedes
--   del av den) ikke fantes, gjenopprettes ikke (`22023`); det er en sletting.
-- - Eierskapet endres aldri: der en rad som gjenopprettes, og aktiviteten nå
--   har rader for de samme dagene, må eieren være den samme (`22023`). En
--   aktivitet som er slettet, får eieren den hadde.
-- - Innholdet kontrolleres som ved en vanlig lagring (`22023`, og `42501` for
--   en status til andre uten retten til det); en kategori som er tatt ut av
--   bruk, godtas bare når raden har den nå. Roten må henge sammen etterpå
--   (`22023`).
create function public.personal_gjenopprett_aktivitetsversjon(fagmiljo uuid, logg bigint, foer boolean, revisjon integer)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  f constant uuid := personal_gjenopprett_aktivitetsversjon.fagmiljo;
  meg constant uuid := (select auth.uid());
  l personal.aktivitetslogg;
  bilde jsonb;
  naa jsonb;
  ulike text[];
  rader text[];
  r text;
  a jsonb;
  u jsonb;
  d date;
  svar jsonb;
begin
  perform personal.krev_skrivetilgang(f, 'createActivity');
  perform intern.krev_funksjon('personal-aktiviteter', f);
  select * into l from personal.aktivitetslogg y where y.id = personal_gjenopprett_aktivitetsversjon.logg and y.fagmiljo_id = f;
  if l.id is null then
    raise exception 'Versjonen finnes ikke i historikken.' using errcode = 'P0002';
  end if;
  perform personal.las_rot(l.rot);
  if (select x.revisjon from personal.aktivitetsrotter x where x.rot = l.rot) is distinct from personal_gjenopprett_aktivitetsversjon.revisjon then
    raise exception 'Aktiviteten er endret av en annen. Den er hentet på nytt.' using errcode = 'PT409';
  end if;
  bilde := coalesce(case when coalesce(personal_gjenopprett_aktivitetsversjon.foer, false) then l.foer else l.etter end, '[]'::jsonb);
  naa := personal.rot_json(l.rot, false);
  ulike := personal.ulike_aktivitetsrader(naa, bilde);
  select coalesce(array_agg(y.id order by y.id), '{}') into rader
  from unnest(ulike) y(id)
  where not exists (
    select 1 from (values (personal.rad_i(naa, y.id)), (personal.rad_i(bilde, y.id))) x(e)
    where x.e is not null
      and (personal.aktivitetsmyndighet('fagmiljo', f, null, personal.eierident_json(x.e), meg)).administrere is not true
  );
  if cardinality(rader) = 0 and cardinality(ulike) > 0 then
    raise exception 'Du kan bare gjenopprette aktiviteter du eier. Be den lokale administratoren om å gjenopprette denne.' using errcode = '42501';
  end if;
  if cardinality(rader) = 0 then
    raise exception 'Aktiviteten står allerede slik.' using errcode = '22023';
  end if;
  -- En gjenoppretting henter alltid noe tilbake: en versjon der aktiviteten ikke fantes, er en sletting.
  if not exists (select 1 from unnest(rader) y(id) where personal.rad_i(bilde, y.id) is not null) then
    raise exception 'Aktiviteten fantes ikke i denne versjonen. Slett den i stedet.' using errcode = '22023';
  end if;
  if exists (
    select 1
    from unnest(rader) y(id)
    cross join lateral (select personal.rad_i(bilde, y.id) as e) b
    cross join jsonb_array_elements(naa) n
    where b.e is not null
      and (personal.radens_dager(b.e)).fra <= (personal.radens_dager(n)).til
      and (personal.radens_dager(n)).fra <= (personal.radens_dager(b.e)).til
      and personal.eierident_json(b.e) is distinct from personal.eierident_json(n)
  ) then
    raise exception 'Eierskapet er endret etter denne versjonen. Den kan ikke gjenopprettes.' using errcode = '22023';
  end if;
  foreach r in array rader loop
    a := personal.rad_i(bilde, r);
    continue when a is null;
    if personal.kategori_id(f, a -> 'kategori' ->> 'nokkel') is null then
      raise exception 'Kategorien aktiviteten hadde, finnes ikke lenger.' using errcode = '22023';
    end if;
    perform personal.krev_gyldig_aktivitet(f, personal.aktivitet_fra_bilde(a), null, personal.rad_i(naa, r) -> 'kategori' ->> 'nokkel');
    for u in select x from jsonb_array_elements(coalesce(a -> 'unntak', '[]'::jsonb)) x where x ->> 'art' = 'endret' loop
      perform personal.krev_gyldig_aktivitet(f, personal.aktivitet_fra_bilde(a, u), null, personal.rad_i(naa, r) -> 'kategori' ->> 'nokkel');
    end loop;
  end loop;
  -- Den første dagen endringen gjelder (som de andre kommandoene fører).
  select min((personal.radens_dager(x.e)).fra) into d
  from unnest(rader) y(id)
  cross join lateral (values (personal.rad_i(naa, y.id)), (personal.rad_i(bilde, y.id))) x(e)
  where x.e is not null;
  perform personal.skriv_aktivitetsrader(f, l.rot, bilde, rader);
  begin
    svar := personal.logg_aktivitet(f, l.rot, 'gjenopprettet', 'hele', d, naa);
  exception when sqlstate '23514' or sqlstate '22023' then
    raise exception 'Versjonen går ikke sammen med det som står i serien nå. Den kan ikke gjenopprettes.' using errcode = '22023';
  end;
  insert into personal.aktivitetsgjenopprettinger (logg_id, versjon, versjon_foer, omfang)
  values ((svar ->> 'logg')::bigint, l.id, coalesce(personal_gjenopprett_aktivitetsversjon.foer, false), 'hele');
  return svar;
end;
$$;

comment on function public.personal_gjenopprett_aktivitetsversjon(uuid, bigint, boolean, integer) is
  'Setter en aktivitet tilbake til en tidligere versjon fra loggen, som en ny validert kommando (#957, docs/personal-aktiviteter.md §15).';

revoke all on function public.personal_gjenopprett_aktivitetsversjon(uuid, bigint, boolean, integer) from public, anon, authenticated, service_role;
grant execute on function public.personal_gjenopprett_aktivitetsversjon(uuid, bigint, boolean, integer) to authenticated;

-- --- 6. Gjenopprett én forekomst ---------------------------------------------------------------

-- Setter forekomsten `dato` (den opprinnelige datoen) i serien `serie` tilbake
-- til det den var i versjonen i loggføringen `logg` (etter føringen, eller
-- rett før den med `foer`): den fulgte serien (unntaket fjernes), var slettet,
-- eller var endret for seg (med innholdet den hadde). Databasen leser selv av
-- versjonen hva forekomsten var. Én kommando som alle andre: roten låses,
-- `revisjon` må være den klienten så (`PT409`), innholdet kontrolleres som når
-- en forekomst endres for seg, og endringen føres én gang i loggen, merket som
-- en gjenoppretting, og kan angres som ett steg.
--
-- Versjonen må høre til den samme aktiviteten (`P0002`), og den innloggede må
-- kunne administrere raden forekomsten hører til nå og den hørte til i
-- versjonen (`42501`). En forekomst som ikke fantes i versjonen, som står for
-- seg selv (`utlost`) da eller nå, som ikke lenger er en dato i serien, eller
-- som alt står slik, kan ikke gjenopprettes (`22023`).
create function public.personal_gjenopprett_aktivitetsforekomst(fagmiljo uuid, logg bigint, foer boolean, serie uuid, dato date, revisjon integer)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  f constant uuid := personal_gjenopprett_aktivitetsforekomst.fagmiljo;
  meg constant uuid := (select auth.uid());
  hvilken constant date := personal_gjenopprett_aktivitetsforekomst.dato;
  fra_foer constant boolean := coalesce(personal_gjenopprett_aktivitetsforekomst.foer, false);
  l personal.aktivitetslogg;
  s personal.aktivitetsserier;
  naa personal.aktivitetsunntak;
  bilde jsonb;
  e jsonb;
  u jsonb;
  svar jsonb;
begin
  perform personal.krev_skrivetilgang(f, 'createActivity');
  perform intern.krev_funksjon('personal-aktiviteter', f);
  if hvilken is null then
    raise exception 'Gjenopprettingen har feil form.' using errcode = '22023';
  end if;
  s := personal.las_aktivitet(f, personal_gjenopprett_aktivitetsforekomst.serie, personal_gjenopprett_aktivitetsforekomst.revisjon);
  select * into l from personal.aktivitetslogg y
  where y.id = personal_gjenopprett_aktivitetsforekomst.logg and y.fagmiljo_id = f and y.rot = s.rot;
  if l.id is null then
    raise exception 'Versjonen finnes ikke i historikken.' using errcode = 'P0002';
  end if;
  -- Raden forekomsten hørte til i versjonen: den med et unntak for datoen, ellers den som gjaldt datoen.
  select x.e, x.u into e, u
  from (
    select v.e, (
      select w from jsonb_array_elements(coalesce(v.e -> 'unntak', '[]'::jsonb)) w where (w ->> 'dato')::date = hvilken limit 1
    ) as u
    from jsonb_array_elements(coalesce(case when fra_foer then l.foer else l.etter end, '[]'::jsonb)) v(e)
    where v.e ->> 'opprinnelig' is null and jsonb_typeof(v.e -> 'regel') = 'object'
  ) x
  where x.u is not null or ((personal.radens_dager(x.e)).fra <= hvilken and hvilken <= (personal.radens_dager(x.e)).til)
  order by (x.u is not null) desc
  limit 1;
  if e is null or u ->> 'art' = 'utlost' then
    raise exception 'Forekomsten kan ikke gjenopprettes fra denne versjonen.' using errcode = '22023';
  end if;
  if (personal.aktivitetsmyndighet('fagmiljo', f, null, personal.eierident_json(e), meg)).administrere is not true then
    raise exception 'Du kan bare gjenopprette aktiviteter du eier. Be den lokale administratoren om å gjenopprette denne.' using errcode = '42501';
  end if;
  -- Forekomsten slik den står nå: en dato i serien som ikke står for seg selv.
  select * into naa from personal.aktivitetsunntak x where x.serie_id = s.id and x.dato = hvilken;
  if naa.art = 'utlost' or exists (select 1 from personal.aktivitetsserier x where x.rot = s.rot and x.opprinnelig = hvilken) then
    raise exception 'Forekomsten står for seg selv og endres der.' using errcode = '22023';
  end if;
  if s.regel is null or not personal.er_aktivitetsdato(s, hvilken) then
    raise exception 'Forekomsten finnes ikke i serien.' using errcode = '22023';
  end if;
  if u ->> 'art' = 'endret' then
    perform personal.krev_gyldig_aktivitet(f, personal.aktivitet_fra_bilde(e, u) - 'regel', null,
      (select k.nokkel from personal.aktivitetskategorier k where k.id = s.kategori_id));
  end if;
  bilde := personal.rot_json(s.rot, false);
  delete from personal.aktivitetsunntak x where x.serie_id = s.id and x.dato = hvilken;
  if u is not null then
    perform personal.skriv_aktivitetsunntak(f, s.id, jsonb_build_array(u));
  end if;
  if cardinality(personal.ulike_aktivitetsrader(bilde, personal.rot_json(s.rot, false))) = 0 then
    raise exception 'Forekomsten står allerede slik.' using errcode = '22023';
  end if;
  begin
    svar := personal.logg_aktivitet(f, s.rot, 'gjenopprettet', 'bare_denne',
      least(coalesce(naa.ny_dato, hvilken), coalesce((u ->> 'ny_dato')::date, hvilken)), bilde);
  exception when sqlstate '23514' or sqlstate '22023' then
    raise exception 'Forekomsten går ikke sammen med det som står i serien nå. Den kan ikke gjenopprettes.' using errcode = '22023';
  end;
  insert into personal.aktivitetsgjenopprettinger (logg_id, versjon, versjon_foer, omfang)
  values ((svar ->> 'logg')::bigint, l.id, fra_foer, 'bare_denne');
  return svar;
end;
$$;

comment on function public.personal_gjenopprett_aktivitetsforekomst(uuid, bigint, boolean, uuid, date, integer) is
  'Setter én forekomst i en aktivitetsserie tilbake til det den var i en tidligere versjon, som én validert og loggført kommando (#957, docs/personal-aktiviteter.md §15).';

revoke all on function public.personal_gjenopprett_aktivitetsforekomst(uuid, bigint, boolean, uuid, date, integer) from public, anon, authenticated, service_role;
grant execute on function public.personal_gjenopprett_aktivitetsforekomst(uuid, bigint, boolean, uuid, date, integer) to authenticated;
