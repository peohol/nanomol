-- destruktiv-godkjent: Peder 2026-12-26, fjerner hjelpetabellene interaksjonssubstanser og interaksjonsoppslag, som bare har avledede kopier (#1283)
-- validerer-eksisterende-rader: hash er text og aldri null fra før; hash || '' gir samme verdi, og typen er den samme.
-- FEST-kopien lagrer det samme mindre plasskrevende (#1283, docs/legemiddeldata.md,
-- «Slik interaksjonene lagres» og «Slik synkroniseringen går»). Svarene til
-- appen, søket og verktøyene er de samme som før.
--
-- 1. Interaksjonenes substansgrupper lagres én gang. De 11 159 interaksjonene
--    viser til 22 318 grupper, men bare 1 107 er ulike (FEST 21.12.2026), og de
--    var to tredeler av innholdet. Oppslagstabellene som gjentok ATC-kodene per
--    interaksjon (77 732 rader), erstattes av kodene på gruppene.
-- 2. Mellomlageret for et uttrekk får bare innholdet i postene som er nye eller
--    endret; for de andre er ID-en nok. Før lå hele FEST der to ganger under
--    hver innlasting, og ble liggende til neste natt når en kjøring ble avbrutt.
--    Mellomlageret har heller ingen indeks: den ble stående på 9 MB når
--    tabellen var tom.
-- 3. `les_interaksjoner` og indeksen bare den brukte, fjernes: appen sluttet å
--    kalle den 20.12.2026, og ingen har kalt den siden (#1082).

-- --- Substansgruppene ---------------------------------------------------------

create table legemiddeldata.substansgruppe (
  id integer generated always as identity primary key,
  -- md5 av gruppen slik FEST har den, så den samme gruppen lagres én gang.
  hash uuid not null unique,
  navn text not null,
  -- Kodene og virkestoffene i gruppen, som sidene slår opp på.
  atc text[] not null,
  virkestoff text[] not null,
  data jsonb not null
);

comment on table legemiddeldata.substansgruppe is
  'De ulike substansgruppene i interaksjonene fra FEST, hver lagret én gang. En rad endres aldri; interaksjonene viser til den i interaksjon.grupper.';

revoke all on table legemiddeldata.substansgruppe from public, anon, authenticated, service_role;

-- Lagrer gruppene som ikke finnes fra før.
create function legemiddeldata.lagre_substansgrupper(grupper jsonb)
returns void
language sql
set search_path = ''
as $$
  insert into legemiddeldata.substansgruppe (hash, navn, atc, virkestoff, data)
  select u.hash, legemiddeldata.gruppenavn(u.gruppe),
    array(select distinct s.x -> 'atc' ->> 'kode' from jsonb_array_elements(u.substanser) as s(x)
          where s.x -> 'atc' ->> 'kode' <> '' order by 1),
    array(select distinct s.x ->> 'virkestoff_id' from jsonb_array_elements(u.substanser) as s(x)
          where s.x ->> 'virkestoff_id' <> '' order by 1),
    u.gruppe
  from (
    select distinct on (hash) md5(g.gruppe::text)::uuid as hash, g.gruppe,
      case when jsonb_typeof(g.gruppe -> 'substanser') = 'array' then g.gruppe -> 'substanser' else '[]'::jsonb end as substanser
    from jsonb_array_elements(grupper) as g(gruppe)
    order by hash
  ) u
  where not exists (select 1 from legemiddeldata.substansgruppe f where f.hash = u.hash)
  on conflict (hash) do nothing;
$$;

-- Gruppene først, før noe låser interaksjonene.
select legemiddeldata.lagre_substansgrupper(coalesce(jsonb_agg(distinct g.gruppe), '[]'::jsonb))
from legemiddeldata.interaksjon i
cross join lateral jsonb_array_elements(
  case when jsonb_typeof(i.data -> 'substansgrupper') = 'array' then i.data -> 'substansgrupper' else '[]'::jsonb end
) as g(gruppe);

-- ID-ene til gruppene, i rekkefølge; null for en gruppe som ikke er lagret.
create function legemiddeldata.finn_substansgrupper(grupper jsonb)
returns integer[]
language plpgsql
stable
set search_path = ''
as $$
begin
  return array(
    select s.id
    from jsonb_array_elements(grupper) with ordinality as g(gruppe, n)
    left join legemiddeldata.substansgruppe s on s.hash = md5(g.gruppe::text)::uuid
    order by g.n
  );
end;
$$;

-- Flytter substansgruppene ut av posten når en interaksjon skrives. En post uten
-- feltet beholder gruppene den har: lesingen av FEST gir det alltid, så en slik
-- post er en som alt er delt.
create function legemiddeldata.del_interaksjon()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if jsonb_typeof(new.data -> 'substansgrupper') = 'array' then
    -- Nesten alltid finnes gruppene fra før; da lagres ingenting.
    new.grupper := legemiddeldata.finn_substansgrupper(new.data -> 'substansgrupper');
    if array_position(new.grupper, null) is not null then
      perform legemiddeldata.lagre_substansgrupper(new.data -> 'substansgrupper');
      new.grupper := legemiddeldata.finn_substansgrupper(new.data -> 'substansgrupper');
    end if;
    new.data := new.data - 'substansgrupper';
  end if;
  return new;
end;
$$;

-- --- Interaksjonene over på gruppene --------------------------------------------

drop trigger interaksjon_oppslag_nye on legemiddeldata.interaksjon;
drop trigger interaksjon_oppslag_endrede on legemiddeldata.interaksjon;
drop function legemiddeldata.oppdater_interaksjonsoppslag();
drop function legemiddeldata.bygg_interaksjonsoppslag(text[]);
drop table legemiddeldata.interaksjonssubstanser;
drop table legemiddeldata.interaksjonsoppslag;

drop function public.les_interaksjoner(text[], text[]);
drop index legemiddeldata.interaksjon_data_aktive_gin;

alter table legemiddeldata.interaksjon add column grupper integer[] not null default '{}';

comment on column legemiddeldata.interaksjon.grupper is
  'Substansgruppene, i FESTs rekkefølge (substansgruppe.id). Tatt ut av data av triggeren interaksjon_del; hash er av hele posten.';

update legemiddeldata.interaksjon i
set grupper = legemiddeldata.finn_substansgrupper(i.data -> 'substansgrupper'), data = i.data - 'substansgrupper'
where jsonb_typeof(i.data -> 'substansgrupper') = 'array';

create trigger interaksjon_del
  before insert or update of data on legemiddeldata.interaksjon
  for each row execute function legemiddeldata.del_interaksjon();

create index interaksjon_grupper_idx on legemiddeldata.interaksjon using gin (grupper);

-- Fjerner gruppene ingen interaksjon viser til lenger, heller ikke en utgått.
create function legemiddeldata.rydd_substansgrupper()
returns void
language sql
set search_path = ''
as $$
  delete from legemiddeldata.substansgruppe g
  where not exists (
    select 1 from legemiddeldata.interaksjon i cross join lateral unnest(i.grupper) as u(id) where u.id = g.id
  );
$$;

revoke all on function
  legemiddeldata.lagre_substansgrupper(jsonb),
  legemiddeldata.finn_substansgrupper(jsonb),
  legemiddeldata.del_interaksjon(),
  legemiddeldata.rydd_substansgrupper()
  from public, anon, authenticated, service_role;

-- --- Mellomlageret ----------------------------------------------------------------

alter table legemiddeldata.innlasting drop constraint innlasting_pkey;
alter table legemiddeldata.innlasting alter column data drop not null;

comment on column legemiddeldata.innlasting.data is
  'Posten når den er ny eller endret, og null når den er lik den som er lagret: da trengs bare ID-en, for å se hva som er utgått.';

create or replace function public.legemiddeldata_last_inn(synk bigint, entitet text, rader jsonb)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  antall integer;
begin
  perform legemiddeldata.pagaende(synk);
  if not exists (select 1 from legemiddeldata.entiteter e where e.navn = legemiddeldata_last_inn.entitet) then
    raise exception 'Ukjent type: %.', entitet using errcode = '22023';
  end if;
  if jsonb_typeof(rader) <> 'array' then
    raise exception 'Radene skal være en liste.' using errcode = '22023';
  end if;
  if exists (
    select 1 from jsonb_array_elements(rader) r
    where jsonb_typeof(r -> 'data') is distinct from 'object' or r ->> 'fest_id' is null
  ) then
    raise exception 'En rad mangler ID-en eller posten.' using errcode = '22023';
  end if;

  execute format(
    $sql$
      insert into legemiddeldata.innlasting (synk_id, entitet, fest_id, tidspunkt, data)
      select $1, $2, r.fest_id, r.tidspunkt,
        case when t.hash = md5(r.data::text) and t.utgatt_kl is null and t.fest_tidspunkt is not distinct from r.tidspunkt
          then null else r.data end
      from (
        select x ->> 'fest_id' as fest_id, (x ->> 'tidspunkt')::timestamp as tidspunkt, x -> 'data' as data
        from jsonb_array_elements($3) x
      ) r
      left join legemiddeldata.%I t on t.fest_id = r.fest_id
    $sql$, entitet)
  using synk, entitet, rader;
  get diagnostics antall = row_count;
  return antall;
end;
$$;

create or replace function public.legemiddeldata_fullfor_synk(synk bigint, fil jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  e record;
  inn integer;
  ulike integer;
  aktive integer;
  nye integer;
  endrede integer;
  utgatte integer;
  uten_post integer;
  opptelling jsonb := '{}';
begin
  perform legemiddeldata.pagaende(synk);

  -- Mellomlageret er nettopp fylt og har ingen indeks: uten ferske tall leser
  -- databasen det om igjen for hver rad i stedet for å slå det sammen én gang.
  analyze legemiddeldata.innlasting;

  for e in select navn, minste_andel from legemiddeldata.entiteter order by navn loop
    select count(*), count(distinct i.fest_id) into inn, ulike
    from legemiddeldata.innlasting i
    where i.synk_id = synk and i.entitet = e.navn;

    if ulike <> inn then
      raise exception 'Uttrekket har samme ID flere ganger for typen %.', e.navn using errcode = '22023';
    end if;

    execute format('select count(*) from legemiddeldata.%I where utgatt_kl is null', e.navn) into aktive;

    if inn = 0 or inn < ceil(aktive * e.minste_andel) then
      raise exception 'Uttrekket ser ufullstendig ut: % rader av typen %, mot % i dag.', inn, e.navn, aktive
        using errcode = '22023';
    end if;

    -- Radene uten post er like de lagrede (`legemiddeldata_last_inn`).
    execute format(
      $sql$
        select
          count(*) filter (where t.fest_id is null),
          count(*) filter (where i.data is not null and (t.hash <> md5(i.data::text) or t.utgatt_kl is not null)),
          count(*) filter (where i.data is null and (t.fest_id is null or t.utgatt_kl is not null))
        from legemiddeldata.innlasting i
        left join legemiddeldata.%I t on t.fest_id = i.fest_id
        where i.synk_id = $1 and i.entitet = $2
      $sql$, e.navn)
    into nye, endrede, uten_post
    using synk, e.navn;

    if uten_post > 0 then
      raise exception '% rader av typen % er endret siden uttrekket ble lastet inn.', uten_post, e.navn
        using errcode = '22023';
    end if;

    -- Bare radene som er nye, endret eller kommer tilbake, skrives.
    execute format(
      $sql$
        update legemiddeldata.%I t set
          data = i.data,
          hash = md5(i.data::text),
          fest_tidspunkt = i.tidspunkt,
          sist_endret_kl = case
            when t.hash is distinct from md5(i.data::text) or t.utgatt_kl is not null then now()
            else t.sist_endret_kl
          end,
          sist_sett_synk = $1,
          utgatt_kl = null
        from legemiddeldata.innlasting i
        where i.synk_id = $1 and i.entitet = $2 and i.data is not null and t.fest_id = i.fest_id
      $sql$, e.navn)
    using synk, e.navn;

    execute format(
      $sql$
        insert into legemiddeldata.%1$I
          (fest_id, data, hash, fest_tidspunkt, forst_sett_kl, sist_endret_kl, sist_sett_synk)
        select i.fest_id, i.data, md5(i.data::text), i.tidspunkt, now(), now(), $1
        from legemiddeldata.innlasting i
        where i.synk_id = $1 and i.entitet = $2 and i.data is not null
          and not exists (select 1 from legemiddeldata.%1$I t where t.fest_id = i.fest_id)
      $sql$, e.navn)
    using synk, e.navn;

    -- Det som er aktivt og ikke er med i uttrekket, er utgått.
    execute format(
      $sql$
        update legemiddeldata.%I t set utgatt_kl = now(), sist_endret_kl = now()
        where t.utgatt_kl is null
          and not exists (
            select 1 from legemiddeldata.innlasting i
            where i.synk_id = $1 and i.entitet = $2 and i.fest_id = t.fest_id
          )
      $sql$, e.navn)
    using synk, e.navn;
    get diagnostics utgatte = row_count;

    opptelling := opptelling || jsonb_build_object(e.navn, jsonb_build_object(
      'inn', inn, 'nye', nye, 'endrede', endrede, 'utgatte', utgatte));
  end loop;

  if (opptelling -> 'interaksjon' ->> 'endrede')::integer > 0 then
    perform legemiddeldata.rydd_substansgrupper();
  end if;

  delete from legemiddeldata.innlasting where synk_id = synk;

  update legemiddeldata.synkroniseringer set
    status = 'fullfort',
    avsluttet_kl = now(),
    etag = fil ->> 'etag',
    sist_endret = fil ->> 'sist_endret',
    sha256 = fil ->> 'sha256',
    kildedato = (fil ->> 'kildedato')::timestamp,
    parserversjon = (fil ->> 'parserversjon')::integer,
    antall = opptelling
  where id = synk;

  return opptelling;
end;
$$;

-- --- Lesingen ------------------------------------------------------------------------

create or replace function public.les_interaksjonssok(sider jsonb)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform intern.krev_aktivt_medlemskap();
  perform legemiddeldata.kontroller_sider(sider);

  return (
    with
    egne as (select * from legemiddeldata.sidenes_virkestoff(sider)),
    preparater as (select * from legemiddeldata.sidenes_preparater(sider)),
    stoff as (
      select p.side, p.merkevare_id, s.virkestoff_id
      from preparater p
      join legemiddeldata.merkevare m on m.fest_id = p.merkevare_id
      cross join lateral jsonb_array_elements_text(m.data -> 'virkestoff_med_styrke') as ms(id)
      join legemiddeldata.virkestoff_styrke s on s.fest_id = ms.id
      union all
      select p.side, p.merkevare_id, u.id
      from preparater p
      join legemiddeldata.merkevare m on m.fest_id = p.merkevare_id
      cross join lateral jsonb_array_elements_text(m.data -> 'virkestoff_uten_styrke') as u(id)
    ),
    rene as (
      select st.side, st.merkevare_id
      from stoff st
      left join egne e on e.side = st.side and e.virkestoff_id = st.virkestoff_id
      group by st.side, st.merkevare_id
      having bool_and(e.virkestoff_id is not null)
    ),
    atc as (
      select distinct r.side, m.data -> 'atc' ->> 'kode' as kode
      from rene r
      join legemiddeldata.merkevare m on m.fest_id = r.merkevare_id
      where coalesce(m.data -> 'atc' ->> 'kode', '') <> ''
    ),
    prefikser as (
      select distinct a.side, left(a.kode, n.n) as kode
      from atc a
      cross join lateral generate_series(1, length(a.kode)) as n(n)
    ),
    -- Substansgruppene sidene treffer: gruppene er få, og hver står i mange interaksjoner.
    treff as (
      select p.side, g.id as gruppe_id
      from legemiddeldata.substansgruppe g
      cross join lateral unnest(g.atc) as a(kode)
      join prefikser p on p.kode = a.kode
      union
      select e.side, g.id
      from legemiddeldata.substansgruppe g
      cross join lateral unnest(g.virkestoff) as v(id)
      join egne e on e.virkestoff_id = v.id
    ),
    -- Interaksjonene seksjonen viser, med plassen sidens gruppe har: den første av dem den treffer.
    egen as (
      select distinct on (t.side, i.fest_id) t.side, i.fest_id, i.relevans, i.grupper, u.n
      from legemiddeldata.interaksjon i
      cross join lateral unnest(i.grupper) with ordinality as u(gruppe_id, n)
      join treff t on t.gruppe_id = u.gruppe_id
      where i.utgatt_kl is null and i.relevans in ('1', '2')
      order by t.side, i.fest_id, u.n
    ),
    per_side as (
      select e.side, jsonb_agg(jsonb_build_array(
        e.fest_id,
        e.relevans,
        -- Navnet på den første av de andre gruppene.
        coalesce((
          select g.navn
          from unnest(e.grupper) with ordinality as a(gruppe_id, n)
          join legemiddeldata.substansgruppe g on g.id = a.gruppe_id
          where a.n <> e.n
          order by a.n
          limit 1
        ), '')
      ) order by e.fest_id) as liste
      from egen e
      group by e.side
    )
    select coalesce(jsonb_agg(coalesce(ps.liste, '[]'::jsonb) order by s.n), '[]'::jsonb)
    from generate_series(0, jsonb_array_length(sider) - 1) as s(n)
    left join per_side ps on ps.side = s.n
  );
end;
$$;

create or replace function public.les_sideinteraksjoner(virkestoff_ider text[])
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  koblet text[] := coalesce(virkestoff_ider, '{}'::text[]);
  egne text[];
  styrker text[];
  atc_koder text[];
  prefikser text[];
  gruppe_ider integer[];
begin
  perform intern.krev_aktivt_medlemskap();
  if array_position(koblet, null) is not null then
    raise exception 'Ugyldig liste over virkestoff.' using errcode = '22023';
  end if;
  -- Samme grenser som søkedataene: høyst 50 virkestoff, hver ID høyst 100 tegn.
  perform legemiddeldata.kontroller_sider(jsonb_build_array(to_jsonb(koblet)));

  -- Sidens virkestoff: de koblede og saltene deres. Listene sorteres etter
  -- tegnkodene, som appen sorterte dem, uansett databasens språkoppsett.
  select coalesce(array_agg(x.id order by x.id), '{}')
  into egne
  from (
    select k.id collate "C" as id from unnest(koblet) as k(id)
    union
    select salt.id collate "C"
    from legemiddeldata.virkestoff v
    cross join lateral jsonb_array_elements_text(
      case when jsonb_typeof(v.data -> 'salter') = 'array' then v.data -> 'salter' else '[]'::jsonb end
    ) as salt(id)
    where v.fest_id = any (koblet)
  ) x;

  -- Preparatene siden viser, som `les_legemidler`: de som ikke er utgått, med
  -- et av sidens virkestoff med en styrke som ikke er utgått, eller uten styrke.
  select coalesce(array_agg(s.fest_id), '{}')
  into styrker
  from legemiddeldata.virkestoff_styrke s
  where s.virkestoff_id = any (egne) and s.utgatt_kl is null;

  -- ATC-kodene til dem som bare har sidens virkestoff: kombinasjonspreparatenes
  -- koder ville tatt med interaksjonene til de andre virkestoffene.
  select coalesce(array_agg(a.kode order by a.kode), '{}')
  into atc_koder
  from (
    select distinct (m.data -> 'atc' ->> 'kode') collate "C" as kode
    from legemiddeldata.merkevare m
    where m.utgatt_kl is null
      and (m.data -> 'virkestoff_med_styrke' ?| styrker or m.data -> 'virkestoff_uten_styrke' ?| egne)
      and coalesce(m.data -> 'atc' ->> 'kode', '') <> ''
      and not exists (
        select 1
        from jsonb_array_elements_text(m.data -> 'virkestoff_uten_styrke') as u(id)
        where u.id <> all (egne)
      )
      and not exists (
        select 1
        from jsonb_array_elements_text(m.data -> 'virkestoff_med_styrke') as ms(id)
        join legemiddeldata.virkestoff_styrke s on s.fest_id = ms.id
        where s.virkestoff_id <> all (egne)
      )
  ) a;

  -- En kode gjelder også interaksjonene som er ført på et overordnet nivå.
  select coalesce(array_agg(distinct left(a.kode, lengde.n)), '{}')
  into prefikser
  from unnest(atc_koder) as a(kode)
  cross join lateral generate_series(1, length(a.kode)) as lengde(n);

  -- Substansgruppene stoffet er i, først, i en variabel.
  select coalesce(array_agg(g.id), '{}')
  into gruppe_ider
  from legemiddeldata.substansgruppe g
  where g.atc && prefikser or g.virkestoff && egne;

  return jsonb_build_object(
    'nokler', jsonb_build_object('atc', to_jsonb(atc_koder), 'virkestoff', to_jsonb(egne)),
    'interaksjoner', coalesce((
      select jsonb_agg(
        jsonb_build_object('id', i.fest_id) || i.data || jsonb_build_object('substansgrupper', (
          select coalesce(jsonb_agg(g.data order by u.n), '[]'::jsonb)
          from unnest(i.grupper) with ordinality as u(gruppe_id, n)
          join legemiddeldata.substansgruppe g on g.id = u.gruppe_id
        ))
        order by i.fest_id
      )
      from legemiddeldata.interaksjon i
      where i.grupper && gruppe_ider
        and i.relevans in ('1', '2')
        and i.utgatt_kl is null
    ), '[]'::jsonb),
    'ikke_vurdert', coalesce((
      select jsonb_agg(jsonb_build_object('id', v.fest_id) || v.data order by v.fest_id)
      from legemiddeldata.interaksjon_ikke_vurdert v
      where v.utgatt_kl is null
        and exists (
          select 1 from unnest(prefikser) as p(kode)
          where v.data @> jsonb_build_object('atc', jsonb_build_array(jsonb_build_object('kode', p.kode)))
        )
    ), '[]'::jsonb)
  );
end;
$$;

-- --- Plassen tilbake -----------------------------------------------------------------

-- Skriver tabellene på nytt uten den ubrukte plassen etter tidligere fulle
-- skrivinger (som `vacuum full`, som ikke kan stå i en migrasjon). Innholdet er
-- uendret. Om lag 5 MB per tabell eller mindre, så låsen varer kort. Merkevarene
-- og pakningene pakkes av nattjobben (docs/db-maling.md, «Ledig plass»).
alter table legemiddeldata.interaksjon alter column hash type text using hash || '';
alter table legemiddeldata.virkestoff alter column hash type text using hash || '';
alter table legemiddeldata.virkestoff_styrke alter column hash type text using hash || '';
alter table legemiddeldata.byttegruppe alter column hash type text using hash || '';
