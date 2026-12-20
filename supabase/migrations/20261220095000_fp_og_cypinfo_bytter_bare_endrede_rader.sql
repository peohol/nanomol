-- Byttene fra Farmakologiportalen og CYPinfo skriver bare radene som er nye,
-- endret eller kommer tilbake (#1078), som FEST-byttet fikk 7.12.2026
-- (`20261207063000_fest_bytter_bare_endrede_rader.sql`).
--
-- Før skrev `fp_fullfor_synk` og `cypinfo_fullfor_synk` hver rad i en type på
-- nytt, med dataene og rådataene, så snart typen var med i byttet, også radene
-- som var helt like. Grunnen var at `sist_sett_synk` skulle settes på alle
-- radene som var med, så de som manglet, kunne merkes som utgått etterpå.
-- Portalen har en endring i minst én type de fleste netter, og hver slik
-- skriving lager en ny utgave av raden, nye oppføringer i indeksene, WAL og
-- døde rader som må ryddes. Det er disk-I/O på en database uten margin.
--
-- Nå:
--   * En rad som finnes, skrives bare når innholdet (`hash`, som dekker både
--     dataene og rådataene), parserversjonen eller `utgatt_kl` er endret. Da
--     settes de samme kolonnene til de samme verdiene som før.
--   * Utgått er det som er aktivt og ikke er med i uttrekket, slått opp i
--     uttrekket selv (mellomlageret for portalen, radene i kallet for
--     CYPinfo) i stedet for ved `sist_sett_synk`.
--   * `sist_sett_synk` er derfor den siste synkroniseringen som skrev raden,
--     ikke den siste den var med i. Ingenting annet leser kolonnen.
--
-- Alt annet er som før: de samme radene blir nye, endret og utgått, med de
-- samme verdiene, tellingene, kontrollene og føringene i
-- `datakilder.endringer` (utløserne ser bare på rader som faktisk er endret),
-- i én transaksjon. `src/__tests__/synkbytte.test.ts` sammenligner med de
-- forrige utgavene av funksjonene.

create or replace function public.fp_fullfor_synk(synk bigint, innhold jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  e record;
  h record;
  oppgitt jsonb;
  pv integer := (innhold ->> 'parserversjon')::integer;
  inn integer;
  aktive integer;
  nye integer;
  endrede integer;
  utgatte integer;
  brudd integer;
  eksempler jsonb;
  noe_lastet boolean := false;
  ny_status text;
  opptelling jsonb := '{}';
  bruddliste jsonb := '[]';
  rapport jsonb := case when jsonb_typeof(innhold -> 'rapport') = 'object' then innhold -> 'rapport' else '{}' end;
begin
  perform farmakologiportalen.pagaende(synk);
  if pv is null then
    raise exception 'Parserversjonen mangler.' using errcode = '22023';
  end if;

  for e in select navn, minste_andel, sha256, parserversjon from farmakologiportalen.entiteter order by navn loop
    oppgitt := innhold -> 'entiteter' -> e.navn;
    if oppgitt is null or oppgitt ->> 'sha256' is null then
      raise exception 'Uttrekket mangler typen %.', e.navn using errcode = '22023';
    end if;

    if not coalesce((oppgitt ->> 'lastet')::boolean, true) then
      if e.sha256 is distinct from oppgitt ->> 'sha256' or e.parserversjon is distinct from pv then
        raise exception 'Typen % er meldt uendret, men kontrollsummen stemmer ikke med siste bytte.', e.navn
          using errcode = '22023';
      end if;
      opptelling := opptelling || jsonb_build_object(e.navn, jsonb_build_object(
        'uendret', true, 'inn', (oppgitt ->> 'antall')::integer,
        'forkastet', coalesce((oppgitt ->> 'forkastet')::integer, 0)));
      continue;
    end if;
    noe_lastet := true;

    select count(*) into inn from farmakologiportalen.innlasting i where i.synk_id = synk and i.entitet = e.navn;
    if inn is distinct from (oppgitt ->> 'antall')::integer then
      raise exception 'Innlastingen av % er ufullstendig: % rader, mot % meldt.', e.navn, inn, oppgitt ->> 'antall'
        using errcode = '22023';
    end if;

    execute format('select count(*) from farmakologiportalen.%I where utgatt_kl is null', e.navn) into aktive;
    if inn = 0 or inn < ceil(aktive * e.minste_andel) then
      raise exception 'Uttrekket ser ufullstendig ut: % rader av typen %, mot % i dag.', inn, e.navn, aktive
        using errcode = '22023';
    end if;

    execute format(
      $sql$
        select
          count(*) filter (where t.fp_id is null),
          count(*) filter (where t.fp_id is not null
                             and (t.hash <> md5(i.data::text || coalesce(i.raa::text, '')) or t.utgatt_kl is not null))
        from farmakologiportalen.innlasting i
        left join farmakologiportalen.%I t on t.fp_id = i.fp_id
        where i.synk_id = $1 and i.entitet = $2
      $sql$, e.navn)
    into nye, endrede
    using synk, e.navn;

    execute format(
      $sql$
        insert into farmakologiportalen.%1$I as t
          (fp_id, data, raa, hash, parserversjon, forst_sett_kl, sist_endret_kl, sist_sett_synk)
        select i.fp_id, i.data, i.raa, md5(i.data::text || coalesce(i.raa::text, '')), $3, now(), now(), $1
        from farmakologiportalen.innlasting i
        where i.synk_id = $1 and i.entitet = $2
        on conflict (fp_id) do update set
          data = excluded.data,
          raa = excluded.raa,
          hash = excluded.hash,
          parserversjon = excluded.parserversjon,
          sist_endret_kl = case
            when t.hash is distinct from excluded.hash or t.utgatt_kl is not null then now()
            else t.sist_endret_kl
          end,
          sist_sett_synk = $1,
          utgatt_kl = null
        where t.hash is distinct from excluded.hash
           or t.utgatt_kl is not null
           or t.parserversjon is distinct from excluded.parserversjon
      $sql$, e.navn)
    using synk, e.navn, pv;

    -- Det som er aktivt og ikke er med i uttrekket, er utgått.
    execute format(
      $sql$
        update farmakologiportalen.%I t set utgatt_kl = now(), sist_endret_kl = now()
        where t.utgatt_kl is null
          and not exists (
            select 1 from farmakologiportalen.innlasting i
            where i.synk_id = $1 and i.entitet = $2 and i.fp_id = t.fp_id
          )
      $sql$, e.navn)
    using synk, e.navn;
    get diagnostics utgatte = row_count;

    update farmakologiportalen.entiteter set sha256 = oppgitt ->> 'sha256', parserversjon = pv where navn = e.navn;

    opptelling := opptelling || jsonb_build_object(e.navn, jsonb_build_object(
      'inn', inn, 'nye', nye, 'endrede', endrede, 'utgatte', utgatte,
      'forkastet', coalesce((oppgitt ->> 'forkastet')::integer, 0)));
  end loop;

  -- Henvisninger fra en aktiv rad som ikke treffer en aktiv rad: meldes, avviser ikke.
  for h in select fra, kolonne, til from farmakologiportalen.henvisninger order by fra, kolonne loop
    execute format(
      $sql$
        select count(*), coalesce(jsonb_agg(x.id order by x.id) filter (where x.nr <= 5), '[]')
        from (
          select f.fp_id as id, row_number() over (order by f.fp_id) as nr
          from farmakologiportalen.%1$I f
          where f.utgatt_kl is null and f.%2$I is not null
            and not exists (select 1 from farmakologiportalen.%3$I t where t.fp_id = f.%2$I and t.utgatt_kl is null)
        ) x
      $sql$, h.fra, h.kolonne, h.til)
    into brudd, eksempler;
    if brudd > 0 then
      bruddliste := bruddliste || jsonb_build_array(jsonb_build_object(
        'fra', h.fra, 'til', h.til, 'antall', brudd, 'eksempler', eksempler));
    end if;
  end loop;

  delete from farmakologiportalen.innlasting where synk_id = synk;

  ny_status := case when noe_lastet then 'fullfort' else 'uendret' end;
  opptelling := opptelling || jsonb_build_object(
    'uavklarte', case when jsonb_typeof(rapport -> 'uavklarte') = 'array' then rapport -> 'uavklarte' else '[]' end,
    'merknader', case when jsonb_typeof(rapport -> 'merknader') = 'array' then rapport -> 'merknader' else '[]' end,
    'brudd', bruddliste);
  update farmakologiportalen.synkroniseringer set
    status = ny_status,
    avsluttet_kl = now(),
    parserversjon = pv,
    antall = opptelling
  where id = synk;

  return jsonb_build_object('status', ny_status, 'antall', opptelling);
end;
$$;

comment on function public.fp_fullfor_synk(bigint, jsonb) is
  'Bytter inn et uttrekk fra Farmakologiportalen fra mellomlageret i én transaksjon: nye rader legges til, bare endrede skrives, og de som mangler, merkes som utgått.';

create or replace function public.cypinfo_fullfor_synk(synk bigint, innhold jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  e record;
  rader jsonb;
  pv integer := (innhold ->> 'parserversjon')::integer;
  inn integer;
  unike integer;
  aktive integer;
  nye integer;
  endrede integer;
  utgatte integer;
  noe_endret boolean := false;
  ny_status text;
  opptelling jsonb := '{}';
  rapport jsonb := case when jsonb_typeof(innhold -> 'rapport') = 'object' then innhold -> 'rapport' else '{}' end;
  merknader jsonb := case when jsonb_typeof(rapport -> 'merknader') = 'array' then rapport -> 'merknader' else '[]' end;
begin
  perform cypinfo.pagaende(synk);
  if pv is null then
    raise exception 'Parserversjonen mangler.' using errcode = '22023';
  end if;

  for e in select navn, minste_andel from cypinfo.entiteter order by navn loop
    rader := innhold -> 'entiteter' -> e.navn -> 'rader';
    if jsonb_typeof(rader) is distinct from 'array' then
      raise exception 'Uttrekket mangler typen %.', e.navn using errcode = '22023';
    end if;
    if exists (
      select 1 from jsonb_array_elements(rader) r
      where jsonb_typeof(r -> 'id') is distinct from 'string'
         or char_length(r ->> 'id') not between 1 and 200
         or jsonb_typeof(r -> 'data') is distinct from 'object'
    ) then
      raise exception 'Radene av typen % har feil form.', e.navn using errcode = '22023';
    end if;

    select count(*), count(distinct r ->> 'id') into inn, unike from jsonb_array_elements(rader) r;
    if inn <> unike then
      raise exception 'Typen % har samme ID flere ganger.', e.navn using errcode = '22023';
    end if;

    execute format('select count(*) from cypinfo.%I where utgatt_kl is null', e.navn) into aktive;
    if inn = 0 or inn < ceil(aktive * e.minste_andel) then
      raise exception 'Uttrekket ser ufullstendig ut: % rader av typen %, mot % i dag.', inn, e.navn, aktive
        using errcode = '22023';
    end if;

    execute format(
      $sql$
        select
          count(*) filter (where t.cypinfo_id is null),
          count(*) filter (where t.cypinfo_id is not null
                             and (t.hash <> md5((r -> 'data')::text || coalesce(nullif(r -> 'raa', 'null')::text, ''))
                                  or t.utgatt_kl is not null))
        from jsonb_array_elements($1) r
        left join cypinfo.%I t on t.cypinfo_id = r ->> 'id'
      $sql$, e.navn)
    into nye, endrede
    using rader;

    execute format(
      $sql$
        insert into cypinfo.%1$I as t
          (cypinfo_id, data, raa, hash, parserversjon, forst_sett_kl, sist_endret_kl, sist_sett_synk)
        select r ->> 'id', r -> 'data', nullif(r -> 'raa', 'null'),
               md5((r -> 'data')::text || coalesce(nullif(r -> 'raa', 'null')::text, '')), $3, now(), now(), $1
        from jsonb_array_elements($2) r
        on conflict (cypinfo_id) do update set
          data = excluded.data,
          raa = excluded.raa,
          hash = excluded.hash,
          parserversjon = excluded.parserversjon,
          sist_endret_kl = case
            when t.hash is distinct from excluded.hash or t.utgatt_kl is not null then now()
            else t.sist_endret_kl
          end,
          sist_sett_synk = $1,
          utgatt_kl = null
        where t.hash is distinct from excluded.hash
           or t.utgatt_kl is not null
           or t.parserversjon is distinct from excluded.parserversjon
      $sql$, e.navn)
    using synk, rader, pv;

    -- Det som er aktivt og ikke er med i uttrekket, er utgått.
    execute format(
      $sql$
        update cypinfo.%I t set utgatt_kl = now(), sist_endret_kl = now()
        where t.utgatt_kl is null
          and not exists (select 1 from jsonb_array_elements($1) r where r ->> 'id' = t.cypinfo_id)
      $sql$, e.navn)
    using rader;
    get diagnostics utgatte = row_count;

    noe_endret := noe_endret or nye > 0 or endrede > 0 or utgatte > 0;
    opptelling := opptelling || jsonb_build_object(e.navn, jsonb_build_object(
      'inn', inn, 'nye', nye, 'endrede', endrede, 'utgatte', utgatte,
      'forkastet', coalesce((innhold -> 'entiteter' -> e.navn ->> 'forkastet')::integer, 0)));
  end loop;

  -- FEST-ID-er CYPinfo oppgir som ikke er et aktivt virkestoff i FEST-kopien.
  -- Bare når kopien har noe; ellers er det ingenting å sammenligne med.
  if exists (select 1 from legemiddeldata.virkestoff) then
    merknader := merknader || coalesce((
      select jsonb_agg(format('FEST-ID-en %s for «%s» er ikke et aktivt virkestoff i FEST.', f.id, l.data ->> 'navn')
                       order by l.data ->> 'navn', f.id)
      from cypinfo.legemiddel l
      cross join lateral jsonb_array_elements_text(coalesce(l.data -> 'fest', '[]')) f (id)
      where l.utgatt_kl is null
        and not exists (select 1 from legemiddeldata.virkestoff v where v.fest_id = f.id and v.utgatt_kl is null)), '[]');
  end if;

  ny_status := case when noe_endret then 'fullfort' else 'uendret' end;
  opptelling := opptelling || jsonb_build_object(
    'kall', coalesce((innhold ->> 'kall')::integer, 0),
    'uavklarte', case when jsonb_typeof(rapport -> 'uavklarte') = 'array' then rapport -> 'uavklarte' else '[]' end,
    'merknader', merknader);
  update cypinfo.synkroniseringer set
    status = ny_status,
    avsluttet_kl = now(),
    parserversjon = pv,
    antall = opptelling
  where id = synk;

  return jsonb_build_object('status', ny_status, 'antall', opptelling);
end;
$$;

comment on function public.cypinfo_fullfor_synk(bigint, jsonb) is
  'Bytter inn et uttrekk fra CYPinfo i én transaksjon: nye rader legges til, bare endrede skrives, og de som mangler, merkes som utgått.';
