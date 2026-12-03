-- FEST-byttet skriver bare radene som er nye, endret eller kommer tilbake
-- (docs/legemiddeldata.md, «Slik synkroniseringen går»).
--
-- Før skrev `legemiddeldata_fullfor_synk` hver eneste rad i alle FEST-tabellene
-- hver gang en ny fil ble byttet inn, også de som var helt like (FEST er et
-- fullt uttrekk, og bare en liten del endres mellom to filer). Grunnen var at
-- `sist_sett_synk` skulle settes på alle radene som var med, så de som manglet,
-- kunne merkes som utgått etterpå. Hver slik skriving lager en ny utgave av
-- raden med JSON-en, nye oppføringer i indeksene (også GIN-indeksene), WAL og
-- døde rader som må ryddes, og for interaksjonene en overgangstabell med alle
-- radene til utløseren som bygger oppslaget. Det koster disk-I/O på databasen,
-- som er den knappeste ressursen.
--
-- Nå:
--   * En rad som finnes, skrives bare når posten (`hash`), FESTs tidspunkt
--     eller `utgatt_kl` er endret. Da settes de samme kolonnene til de samme
--     verdiene som før.
--   * Utgått er det som er aktivt og ikke er med i uttrekket, slått opp i
--     mellomlageret (primærnøkkelen `synk_id, entitet, fest_id`) i stedet for
--     ved `sist_sett_synk`.
--   * `sist_sett_synk` er derfor den siste synkroniseringen som skrev raden,
--     ikke den siste den var med i. Ingenting annet leser kolonnen.
--
-- Alt annet er som før: de samme radene blir nye, endret og utgått, med de
-- samme verdiene, tellingene og kontrollene, i én transaksjon.
-- `src/__tests__/legemiddeldatabytte.test.ts` sammenligner med den forrige
-- utgaven av funksjonen.

create or replace function public.legemiddeldata_fullfor_synk(synk bigint, fil jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  e record;
  inn integer;
  aktive integer;
  nye integer;
  endrede integer;
  utgatte integer;
  opptelling jsonb := '{}';
begin
  perform legemiddeldata.pagaende(synk);

  for e in select navn, minste_andel from legemiddeldata.entiteter order by navn loop
    select count(*) into inn
    from legemiddeldata.innlasting i
    where i.synk_id = synk and i.entitet = e.navn;

    execute format('select count(*) from legemiddeldata.%I where utgatt_kl is null', e.navn) into aktive;

    if inn = 0 or inn < ceil(aktive * e.minste_andel) then
      raise exception 'Uttrekket ser ufullstendig ut: % rader av typen %, mot % i dag.', inn, e.navn, aktive
        using errcode = '22023';
    end if;

    execute format(
      $sql$
        select
          count(*) filter (where t.fest_id is null),
          count(*) filter (where t.fest_id is not null
                             and (t.hash <> md5(i.data::text) or t.utgatt_kl is not null))
        from legemiddeldata.innlasting i
        left join legemiddeldata.%I t on t.fest_id = i.fest_id
        where i.synk_id = $1 and i.entitet = $2
      $sql$, e.navn)
    into nye, endrede
    using synk, e.navn;

    execute format(
      $sql$
        insert into legemiddeldata.%1$I as t
          (fest_id, data, hash, fest_tidspunkt, forst_sett_kl, sist_endret_kl, sist_sett_synk)
        select i.fest_id, i.data, md5(i.data::text), i.tidspunkt, now(), now(), $1
        from legemiddeldata.innlasting i
        where i.synk_id = $1 and i.entitet = $2
        on conflict (fest_id) do update set
          data = excluded.data,
          hash = excluded.hash,
          fest_tidspunkt = excluded.fest_tidspunkt,
          sist_endret_kl = case
            when t.hash is distinct from excluded.hash or t.utgatt_kl is not null then now()
            else t.sist_endret_kl
          end,
          sist_sett_synk = $1,
          utgatt_kl = null
        where t.hash is distinct from excluded.hash
           or t.utgatt_kl is not null
           or t.fest_tidspunkt is distinct from excluded.fest_tidspunkt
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

comment on function public.legemiddeldata_fullfor_synk(bigint, jsonb) is
  'Bytter inn et FEST-uttrekk fra mellomlageret i én transaksjon: nye rader legges til, bare endrede skrives, og de som mangler, merkes som utgått.';
