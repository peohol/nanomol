-- Kildekoblingene lagres én gang når arbeidskopien er lik det publiserte, og
-- indeksene for bivirkningene blir mindre (#1285, #1280; Peder 26.12.2026).
--
-- `referansekoblinger` er avledet av innholdet: hvilke kilder hver side og hvert
-- kort siterer. Den hadde alle radene to ganger, for det publiserte og for
-- arbeidskopien (utkastet), og 6461 av 6462 utkast var like det publiserte.
-- Nå har et utkast egne rader bare når det er et annet enn det publiserte. Når
-- de er like, sier `objekttilstander.deler_koblinger` det, og visningen
-- `gjeldende_referansekoblinger` gir de samme koblingene for begge. Alt som leser
-- koblingene til et utkast, leser visningen. Innholdet, historikken og kildene
-- selv er ikke berørt, og et kort som endres, får sine egne rader med det samme,
-- så ingen endring når et annet objekt eller det publiserte.

-- --- Merket og visningen ----------------------------------------------------------

-- validerer-eksisterende-rader: alle radene får `false`, som oppfyller regelen
alter table public.objekttilstander add column deler_koblinger boolean not null default false
  constraint objekttilstander_deler_koblinger check (not deler_koblinger or tilstand = 'utkast');

comment on column public.objekttilstander.deler_koblinger is
  'Utkastet er den samme revisjonen som det publiserte og har ikke egne rader i referansekoblinger; de publiserte gjelder for begge (gjeldende_referansekoblinger).';

-- Én enkel join, uten `union all`: da kan Postgres slå opp på ett objekt også når
-- visningen står i en join (som i `stoffsider_som_json`), i stedet for å lese alle
-- koblingene.
create view public.gjeldende_referansekoblinger
with (security_invoker = true)
as
select k.objekt_id, t.tilstand, k.nr, k.niva, k.panel, k.referanse_id
from public.objekttilstander t
join public.referansekoblinger k
  on k.objekt_id = t.objekt_id
  and k.tilstand = case when t.deler_koblinger then 'publisert'::public.objekttilstand else t.tilstand end;

comment on view public.gjeldende_referansekoblinger is
  'Kildekoblingene i hver tilstand. Et utkast som er likt det publiserte, har ikke egne rader i referansekoblinger; her står de for begge. Radsikkerheten gjelder.';

revoke all on table public.gjeldende_referansekoblinger from anon, authenticated, service_role;
grant select on table public.gjeldende_referansekoblinger to authenticated, service_role;

create or replace view public.referansebruk
with (security_invoker = true)
as
select
  k.referanse_id,
  k.tilstand,
  coalesce(e.infoside_id, k.objekt_id) as infoside_id,
  count(*)::integer as forekomster
from public.gjeldende_referansekoblinger k
left join public.innholdselementer e on e.objekt_id = k.objekt_id and e.tilstand = k.tilstand
group by k.referanse_id, k.tilstand, coalesce(e.infoside_id, k.objekt_id);

-- --- Skrivingen ---------------------------------------------------------------------

-- Tømmer koblingene i en tilstand før de skrives på nytt. Fra da har utkastet
-- egne rader, også når det er ingen.
create function intern.egne_koblinger(p_objekt uuid, p_tilstand public.objekttilstand)
returns void
language plpgsql
set search_path = ''
as $$
begin
  if p_tilstand = 'utkast' then
    update public.objekttilstander t set deler_koblinger = false
    where t.objekt_id = p_objekt and t.tilstand = 'utkast' and t.deler_koblinger;
  end if;
  delete from public.referansekoblinger k
  where k.objekt_id = p_objekt and k.tilstand = p_tilstand;
end;
$$;

-- Et utkast som er den publiserte revisjonen, trenger ikke egne rader.
create function intern.del_koblinger(p_objekt uuid)
returns void
language plpgsql
set search_path = ''
as $$
begin
  update public.objekttilstander u set deler_koblinger = true
  from public.objekttilstander p, public.redigerbare_objekter o
  where u.objekt_id = p_objekt and u.tilstand = 'utkast' and not u.deler_koblinger
    and p.objekt_id = u.objekt_id and p.tilstand = 'publisert' and p.revisjon = u.revisjon
    and o.id = u.objekt_id and o.type in ('infoside', 'innholdselement');
  if found then
    delete from public.referansekoblinger k
    where k.objekt_id = p_objekt and k.tilstand = 'utkast';
  end if;
end;
$$;

revoke all on function intern.egne_koblinger(uuid, public.objekttilstand), intern.del_koblinger(uuid)
from public, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION intern.skriv_innholdselement(p_objekt uuid, p_tilstand objekttilstand, p_innhold jsonb)
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
  kortreferanser uuid[];
  dataene jsonb;
begin
  p_innhold := intern.med_standard(p_innhold, 'referanser', '[]');
  perform intern.krev_felt(
    p_innhold, array['infoside', 'panel', 'posisjon', 'elementtype', 'data', 'referanser']
  );
  kortreferanser := intern.id_liste(p_innhold, 'referanser');
  dataene := intern.objekt(p_innhold, 'data');

  insert into public.innholdselementer (
    objekt_id, tilstand, infoside_id, panel, posisjon, elementtype, data
  )
  values (
    p_objekt,
    p_tilstand,
    intern.id(p_innhold, 'infoside'),
    intern.tekst(p_innhold, 'panel'),
    intern.heltall(p_innhold, 'posisjon'),
    intern.tekst(p_innhold, 'elementtype'),
    dataene
  )
  on conflict on constraint innholdselementer_pkey do update set
    infoside_id = excluded.infoside_id,
    panel = excluded.panel,
    posisjon = excluded.posisjon,
    elementtype = excluded.elementtype,
    data = excluded.data;

  perform intern.egne_koblinger(p_objekt, p_tilstand);

  insert into public.referansekoblinger (objekt_id, tilstand, nr, niva, referanse_id)
  select p_objekt, p_tilstand, r.nr, 'element', r.id
  from unnest(kortreferanser) with ordinality as r(id, nr);

  insert into public.referansekoblinger (objekt_id, tilstand, nr, niva, referanse_id)
  select p_objekt, p_tilstand, cardinality(kortreferanser) + s.nr, 'inline', s.referanse_id
  from intern.siteringer(dataene) s;
end;
$function$;

CREATE OR REPLACE FUNCTION intern.skriv_infoside(p_objekt uuid, p_tilstand objekttilstand, p_innhold jsonb)
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
  nytt_navn text;
  ny_slug text;
  paneler jsonb;
  panelet text;
  teller integer := 0;
begin
  p_innhold := intern.med_standard(p_innhold, 'panelreferanser', '{}');
  if jsonb_typeof(p_innhold) = 'object' and not p_innhold ? 'slug' and jsonb_typeof(p_innhold -> 'navn') = 'string' then
    p_innhold := p_innhold || jsonb_build_object(
      'slug',
      coalesce(
        (
          select s.slug from public.infosider s
          where s.objekt_id = p_objekt
          order by s.tilstand = 'utkast' desc
          limit 1
        ),
        intern.stoffslug(p_innhold ->> 'navn')
      )
    );
  end if;
  perform intern.krev_felt(p_innhold, array['navn', 'slug', 'panelreferanser']);
  nytt_navn := intern.tekst(p_innhold, 'navn');
  ny_slug := intern.tekst(p_innhold, 'slug');
  paneler := intern.objekt(p_innhold, 'panelreferanser');

  -- Et tomt navn avvises av tabellen, som før; da er det ikke nøkkelen som er feil.
  if btrim(nytt_navn) <> '' and ny_slug = '' then
    raise exception 'Navnet % må ha minst én bokstav eller ett tall.', nytt_navn
      using errcode = '22023';
  end if;
  if ny_slug <> '' and (char_length(ny_slug) > 200 or ny_slug !~ '^[a-z0-9]+(-[a-z0-9]+)*$') then
    raise exception 'Adressen «%» kan bare ha små bokstaver a–z, tall og enkle bindestreker.', ny_slug
      using errcode = '22023';
  end if;

  if exists (
    select 1 from public.infosider s
    where s.tilstand = p_tilstand and lower(s.navn) = lower(nytt_navn) and s.objekt_id <> p_objekt
  ) then
    raise exception 'Det finnes alt en informasjonsside som heter %.', nytt_navn
      using errcode = '22023';
  end if;

  if exists (
    select 1 from public.infosider s
    where s.slug = ny_slug and s.objekt_id <> p_objekt
  ) then
    raise exception 'Det finnes alt en stoffside med adressen %.', ny_slug
      using errcode = '22023';
  end if;

  insert into public.infosider (objekt_id, tilstand, navn, slug)
  values (p_objekt, p_tilstand, nytt_navn, ny_slug)
  on conflict on constraint infosider_pkey do update set navn = excluded.navn, slug = excluded.slug;

  perform intern.egne_koblinger(p_objekt, p_tilstand);

  for panelet in select p from jsonb_object_keys(paneler) p order by p loop
    if char_length(panelet) > 60 or panelet !~ '^[a-z][a-z0-9_]*$' then
      raise exception 'Panelet % har ikke en gyldig nøkkel.', panelet using errcode = '22023';
    end if;

    insert into public.referansekoblinger (objekt_id, tilstand, nr, niva, panel, referanse_id)
    select p_objekt, p_tilstand, teller + r.nr, 'panel', panelet, r.id
    from unnest(intern.id_liste(paneler, panelet)) with ordinality as r(id, nr);
    teller := teller + jsonb_array_length(paneler -> panelet);
  end loop;
end;
$function$;

CREATE OR REPLACE FUNCTION intern.lagre_objekt(p_objekt uuid, p_forventet integer, p_innhold jsonb, p_forfatter profiles)
 RETURNS objektstatus
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
  gjeldende public.objektrevisjoner := intern.laas_utkast(p_objekt, p_forventet);
  lagret jsonb;
begin
  lagret := intern.skriv(
    (select o.type from public.redigerbare_objekter o where o.id = p_objekt),
    p_objekt,
    'utkast',
    p_innhold
  );

  -- Uendret innhold gir ingen ny revisjon.
  if lagret is distinct from gjeldende.innhold then
    perform intern.ny_revisjon(p_objekt, 'endret', lagret, p_forfatter);
  else
    perform intern.del_koblinger(p_objekt);
  end if;
  return intern.status(p_objekt);
end;
$function$;

CREATE OR REPLACE FUNCTION intern.publiser_objekt(p_objekt uuid, p_forventet integer, p_forfatter profiles)
 RETURNS objektstatus
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
  gjeldende public.objektrevisjoner;
  objekttype public.objekttype;
  utkastet jsonb;
  publisert integer;
begin
  perform intern.krev_myndighet(p_objekt, 'publisere');
  gjeldende := intern.laas_utkast(p_objekt, p_forventet);

  select o.type into objekttype from public.redigerbare_objekter o where o.id = p_objekt;

  select t.revisjon into publisert
  from public.objekttilstander t
  where t.objekt_id = p_objekt and t.tilstand = 'publisert'
  for update;

  if publisert is distinct from gjeldende.revisjon then
    insert into public.objekttilstander (objekt_id, tilstand, revisjon)
    values (p_objekt, 'publisert', gjeldende.revisjon)
    on conflict on constraint objekttilstander_pkey
    do update set revisjon = excluded.revisjon, endret_kl = now();

    -- Det publiserte skrives av utkastet slik det står, gjennom den samme
    -- veien som all annen lagring, og skal bli nøyaktig likt det.
    utkastet := intern.les(objekttype, p_objekt, 'utkast');
    if intern.skriv(objekttype, p_objekt, 'publisert', utkastet) is distinct from utkastet then
      raise exception 'Det publiserte ble ikke likt utkastet. Ingenting er publisert.';
    end if;

    insert into public.objektpubliseringer (
      objekt_id, revisjon, forrige_revisjon,
      utfort_av, utfort_av_fornavn, utfort_av_etternavn
    )
    values (
      p_objekt, gjeldende.revisjon, publisert,
      p_forfatter.id, p_forfatter.first_name, p_forfatter.last_name
    );
    perform intern.del_koblinger(p_objekt);
  end if;
  return intern.status(p_objekt);
end;
$function$;

-- --- Lesingen -------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION intern.les_innholdselement(p_objekt uuid, p_tilstand objekttilstand)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  select jsonb_build_object(
    'infoside', e.infoside_id,
    'panel', e.panel,
    'posisjon', e.posisjon,
    'elementtype', e.elementtype,
    'data', e.data
  ) || coalesce(
    (
      select jsonb_build_object('referanser', jsonb_agg(k.referanse_id order by k.nr))
      from public.gjeldende_referansekoblinger k
      where k.objekt_id = e.objekt_id and k.tilstand = e.tilstand and k.niva = 'element'
      having count(*) > 0
    ),
    '{}'::jsonb
  )
  from public.innholdselementer e
  where e.objekt_id = p_objekt and e.tilstand = p_tilstand
$function$;

CREATE OR REPLACE FUNCTION intern.les_infoside(p_objekt uuid, p_tilstand objekttilstand)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  select jsonb_build_object('navn', s.navn)
    || case when s.slug = intern.stoffslug(s.navn) then '{}'::jsonb else jsonb_build_object('slug', s.slug) end
    || coalesce(
    (
      select jsonb_build_object('panelreferanser', jsonb_object_agg(p.panel, p.ider))
      from (
        select k.panel, jsonb_agg(k.referanse_id order by k.nr) as ider
        from public.gjeldende_referansekoblinger k
        where k.objekt_id = s.objekt_id and k.tilstand = s.tilstand and k.niva = 'panel'
        group by k.panel
      ) p
      having count(*) > 0
    ),
    '{}'::jsonb
  )
  from public.infosider s
  where s.objekt_id = p_objekt and s.tilstand = p_tilstand
$function$;

CREATE OR REPLACE FUNCTION intern.skriv_referanse(p_objekt uuid, p_tilstand objekttilstand, p_innhold jsonb)
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
  arkiveres boolean;
  i_bruk integer;
begin
  p_innhold := intern.med_standard(p_innhold, 'arkivert', 'false');
  perform intern.krev_felt(p_innhold, array['tittel', 'forfattere', 'aar', 'lenke', 'arkivert']);
  arkiveres := intern.sannhetsverdi(p_innhold, 'arkivert');

  if intern.tekst(p_innhold, 'tittel') = ''
    and intern.tekst(p_innhold, 'forfattere') = ''
    and intern.tekst(p_innhold, 'lenke') = ''
  then
    raise exception 'En referanse må ha minst en tittel, en forfatter eller en lenke.'
      using errcode = '22023';
  end if;
  if intern.tekst(p_innhold, 'lenke') !~* '^(https?://[^[:space:]]+)?$' then
    raise exception 'Lenken må være en nettadresse som begynner med http:// eller https://.'
      using errcode = '22023';
  end if;

  insert into public.referanser (objekt_id, tilstand, tittel, forfattere, aar, lenke, arkivert)
  values (
    p_objekt,
    p_tilstand,
    intern.tekst(p_innhold, 'tittel'),
    intern.tekst(p_innhold, 'forfattere'),
    intern.tekst(p_innhold, 'aar'),
    intern.tekst(p_innhold, 'lenke'),
    arkiveres
  )
  on conflict on constraint referanser_pkey do update set
    tittel = excluded.tittel,
    forfattere = excluded.forfattere,
    aar = excluded.aar,
    lenke = excluded.lenke,
    arkivert = excluded.arkivert;

  -- Kontrollen kommer etter skrivingen, som låser raden: en samtidig
  -- sitering venter på låsen (se krev_gyldig_kobling) og ser deretter at
  -- referansen er arkivert, eller er alt skrevet og telles med her.
  if arkiveres then
    select count(*) into i_bruk
    from public.gjeldende_referansekoblinger k
    where k.referanse_id = p_objekt and k.tilstand = p_tilstand;
    if i_bruk > 0 then
      raise exception '%', case p_tilstand
        when 'utkast' then
          'Referansen er i bruk og kan ikke arkiveres. Fjern den fra innholdet først.'
        else
          'Referansen er fortsatt i bruk i det publiserte innholdet. Publiser innholdet der den er fjernet, først.'
        end
        using errcode = '22023';
    end if;
  end if;
end;
$function$;

CREATE OR REPLACE FUNCTION public.les_stoffsideversjoner(sidetilstand objekttilstand)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
begin
  return (
    with sidene as (
      -- Som `stoffsider_som_json`: siden er med når utgaven av den finnes.
      select s.objekt_id, s.slug, s.navn
      from public.infosider s
      join public.objekttilstander t on t.objekt_id = s.objekt_id and t.tilstand = sidetilstand
      where s.tilstand = sidetilstand
    ),
    -- Siden selv og kortene på den.
    objekter as (
      select s.objekt_id as side, s.objekt_id as objekt
      from sidene s
      union all
      select e.infoside_id, e.objekt_id
      from public.innholdselementer e
      where e.tilstand = sidetilstand and e.infoside_id in (select s.objekt_id from sidene s)
    ),
    -- Referansene siden siterer: fra panelene (på siden), kortene og teksten.
    -- Et utkast som deler koblingene, har dem i den publiserte tilstanden (som
    -- `gjeldende_referansekoblinger`); for det publiserte faller oppslaget bort.
    siterte as (
      select distinct o.side, k.referanse_id as objekt
      from objekter o
      left join public.objekttilstander d
        on sidetilstand <> 'publisert' and d.objekt_id = o.objekt and d.tilstand = sidetilstand and d.deler_koblinger
      join public.referansekoblinger k
        on k.objekt_id = o.objekt and k.tilstand = case when d.deler_koblinger then 'publisert' else sidetilstand end
    ),
    deler as (
      select o.side, o.objekt, 'o' as del from objekter o
      union all
      select r.side, r.objekt, 'r' from siterte r
    ),
    avtrykk as (
      select
        d.side,
        md5(string_agg(
          d.del || d.objekt::text || ':' || coalesce(t.revisjon::text, '') || ':' || coalesce(p.revisjon::text, ''),
          ',' order by d.del, d.objekt
        )) as avtrykk
      from deler d
      left join public.objekttilstander t on t.objekt_id = d.objekt and t.tilstand = sidetilstand
      left join public.objekttilstander p on p.objekt_id = d.objekt and p.tilstand = 'publisert'
      group by d.side
    )
    select coalesce(
      jsonb_agg(
        jsonb_build_object(
          'id', s.objekt_id,
          'slug', s.slug,
          'versjon', md5(s.slug || E'\n' || s.navn || E'\n' || a.avtrykk)
        )
        order by lower(s.navn), s.objekt_id
      ),
      '[]'::jsonb
    )
    from sidene s
    join avtrykk a on a.side = s.objekt_id
  );
end
$function$;

CREATE OR REPLACE FUNCTION public.stoffsider_som_json(sider uuid[], sidetilstand objekttilstand)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
begin
  return (
    with valgte as (
      select s.objekt_id, s.navn, s.slug
      from public.infosider s
      where s.tilstand = sidetilstand and s.objekt_id = any (stoffsider_som_json.sider)
    ),
    elementer as (
      select e.infoside_id, e.objekt_id
      from valgte v
      join public.innholdselementer e on e.infoside_id = v.objekt_id and e.tilstand = sidetilstand
    ),
    -- Referansene siden siterer: fra panelene (på siden), kortene og teksten.
    -- Et utkast som deler koblingene, har dem i den publiserte tilstanden (som
    -- `gjeldende_referansekoblinger`); for det publiserte faller oppslaget bort.
    siteringer as (
      select distinct o.infoside_id, k.referanse_id
      from (
        select v.objekt_id as infoside_id, v.objekt_id from valgte v
        union all
        select e.infoside_id, e.objekt_id from elementer e
      ) o
      left join public.objekttilstander d
        on sidetilstand <> 'publisert' and d.objekt_id = o.objekt_id and d.tilstand = sidetilstand and d.deler_koblinger
      join public.referansekoblinger k
        on k.objekt_id = o.objekt_id and k.tilstand = case when d.deler_koblinger then 'publisert' else sidetilstand end
    ),
    referanser_per_side as (
      select s.infoside_id, jsonb_agg(s.referanse_id order by s.referanse_id) as referanser
      from siteringer s
      group by s.infoside_id
    )
    select jsonb_build_object(
      'sider', coalesce(
        (
          select jsonb_agg(
            jsonb_build_object(
              'stoff', jsonb_build_object('id', v.objekt_id, 'slug', v.slug, 'navn', v.navn),
              'infoside', ui.json,
              -- Elementene bygges her, etter sorteringen av sidene, så sorteringen
              -- ikke bærer med seg alt innholdet.
              'elementer', coalesce(
                (
                  select jsonb_agg(public.utgave_som_json(u) order by u.objekt_id)
                  from public.innholdselementer e
                  join public.objektutgaver u on u.objekt_id = e.objekt_id and u.tilstand = sidetilstand
                  where e.infoside_id = v.objekt_id and e.tilstand = sidetilstand
                ),
                '[]'::jsonb
              ),
              'referanser', coalesce(r.referanser, '[]'::jsonb)
            )
            order by lower(v.navn)
          )
          from valgte v
          join lateral (
            select public.utgave_som_json(u) as json
            from public.objektutgaver u
            where u.objekt_id = v.objekt_id and u.tilstand = sidetilstand
          ) ui on true
          left join referanser_per_side r on r.infoside_id = v.objekt_id
        ),
        '[]'::jsonb
      ),
      'referanser', coalesce(
        (
          select jsonb_agg(public.utgave_som_json(u) order by u.objekt_id)
          from public.objektutgaver u
          where u.tilstand = sidetilstand and u.objekt_id in (select referanse_id from siteringer)
        ),
        '[]'::jsonb
      )
    )
  );
end
$function$;

-- --- Radene som står dobbelt ----------------------------------------------------------

do $$
declare
  ulike integer;
  for_antall bigint;
  etter_antall bigint;
begin
  select count(*) into for_antall from public.gjeldende_referansekoblinger;

  -- Like revisjoner skal ha like koblinger. Gjør de ikke det, røres ingenting.
  with like_utgaver as (
    select u.objekt_id
    from public.objekttilstander u
    join public.objekttilstander p on p.objekt_id = u.objekt_id and p.tilstand = 'publisert' and p.revisjon = u.revisjon
    where u.tilstand = 'utkast'
  )
  select count(*) into ulike
  from (select k.* from public.referansekoblinger k join like_utgaver l using (objekt_id) where k.tilstand = 'utkast') u
  full join (select k.* from public.referansekoblinger k join like_utgaver l using (objekt_id) where k.tilstand = 'publisert') p
    on p.objekt_id = u.objekt_id and p.nr = u.nr
  where (u.niva, u.panel, u.referanse_id) is distinct from (p.niva, p.panel, p.referanse_id);
  if ulike > 0 then
    raise exception '% koblinger er ulike i utkast og publisert utgave av samme revisjon.', ulike;
  end if;

  update public.objekttilstander u set deler_koblinger = true
  from public.objekttilstander p, public.redigerbare_objekter o
  where u.tilstand = 'utkast'
    and p.objekt_id = u.objekt_id and p.tilstand = 'publisert' and p.revisjon = u.revisjon
    and o.id = u.objekt_id and o.type in ('infoside', 'innholdselement');

  delete from public.referansekoblinger k
  using public.objekttilstander u
  where k.tilstand = 'utkast' and u.objekt_id = k.objekt_id and u.tilstand = 'utkast' and u.deler_koblinger;

  select count(*) into etter_antall from public.gjeldende_referansekoblinger;
  if etter_antall <> for_antall then
    raise exception 'Koblingene er ikke de samme etterpå: % før, % etter.', for_antall, etter_antall;
  end if;
end;
$$;

-- --- Bivirkningene ------------------------------------------------------------------------

-- De samme to reglene (ingen rad to ganger, og én rad per plass), med en sum av
-- tekstene i indeksen i stedet for tekstene selv. Indeksene var tre ganger så
-- store som tabellen.
drop index bivirkninger.bivirkninger_bivirkninger_plass_idx;
drop index bivirkninger.bivirkninger_bivirkninger_tekst_idx;

-- validerer-eksisterende-rader: reglene er de samme som før; kontrollert i produksjonen 26.12.2026: 23 064 rader, ingen like etter de nye nøklene
create unique index bivirkninger_bivirkninger_plass_idx
  on bivirkninger.bivirkninger (kilde, coalesce(kontekst, 0), posisjon, hashtextextended(organsystem || chr(31) || frekvens, 0));

create unique index bivirkninger_bivirkninger_tekst_idx
  on bivirkninger.bivirkninger (kilde, coalesce(kontekst, 0), hashtextextended(organsystem || chr(31) || frekvens || chr(31) || lower(tekst), 0));
