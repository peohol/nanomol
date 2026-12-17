-- FEST-koblingen etableres når fagsiden lages, og Fag kan slå opp i FEST selv
-- (#960; docs/legemiddeldata.md, «Koblingen mellom fagsider og FEST», og
-- docs/kurateringsgrener.md, «Fagsidene og laboratoriene»).
--
-- * Søket etter virkestoff er ett, `intern.virkestofftreff`: appens søk i
--   redigeringen (`public.sok_virkestoff`) og agentenes nye handling
--   `sok_virkestoff` bruker det samme.
-- * Reglene for en kobling står ett sted, `intern.festkoblingsdata` og
--   utløseren på `public.innholdselementer`: appen, kurateringsgrenene,
--   `ny_fagside` og migrasjonene kan ikke koble et virkestoff som ikke finnes
--   i FEST-kopien, er utgått, er et salt eller en ester av et annet virkestoff,
--   eller har et annet navn enn FEST gir det.
-- * Koblingen kan også si at siden er vurdert uten kobling: `ingen_i_fest`
--   eller `trenger_vurdering`, med begrunnelsen. Det er det samme kortet, uten
--   virkestoff, så det har historikk og leses som resten av siden.
-- * `ny_fagside` tar `fest`, og lager siden og koblingen som én endring.
--   `fagsider` sier for hver side hvordan koblingen står (`fest`).
--
-- Ingen ny tabell, ingen ny rettighet for appens brukere, og ingenting endres
-- i data når migrasjonen kjøres. Alle koblingene som er publisert i dag,
-- følger reglene (kontrollert i produksjonen 17.12.2026).

-- --- Søket -------------------------------------------------------------------------

-- Virkestoffene i FEST-kopien som treffer et av søkeordene (norsk eller
-- engelsk navn, også delvis) eller har en av ID-ene. Likt navn først, så de
-- som begynner med søket, så resten. Hvert treff har stoffene det er salt
-- eller ester av (`moderstoff`, og navnene i `salt_av` som før), saltene og
-- esterne det har selv, antallet preparater som ikke er utgått og har det
-- (også gjennom saltene), opptil fem av varenavnene, og om det er utgått.
create function intern.virkestofftreff(p_sok text[], p_ider text[], p_antall integer, p_med_utgatte boolean)
returns jsonb
language sql
stable
set search_path = ''
as $$
  with sporring as (
    select distinct lower(btrim(s)) as s from unnest(coalesce(p_sok, '{}'::text[])) s where char_length(btrim(s)) >= 2
  ),
  ider as (
    select distinct upper(btrim(i)) as id from unnest(coalesce(p_ider, '{}'::text[])) i
  ),
  kandidater as (
    select v.fest_id, v.navn, v.data, v.utgatt_kl, q.s,
      case
        when q.s is null then 0
        when lower(v.navn) = q.s or lower(coalesce(v.data ->> 'navn_engelsk', '')) = q.s then 0
        when lower(v.navn) like q.s || '%' or lower(coalesce(v.data ->> 'navn_engelsk', '')) like q.s || '%' then 1
        else 2
      end as rang
    from legemiddeldata.virkestoff v
    join (
      select q.s, null::text as id from sporring q
      union all
      select null, i.id from ider i
    ) q on (q.id = v.fest_id)
        or (q.s is not null and (strpos(lower(v.navn), q.s) > 0 or strpos(lower(coalesce(v.data ->> 'navn_engelsk', '')), q.s) > 0))
    where p_med_utgatte or v.utgatt_kl is null
  ),
  treff as (
    select k.fest_id, min(k.navn) as navn, (array_agg(k.data))[1] as data, min(k.utgatt_kl) as utgatt_kl, min(k.rang) as rang,
      coalesce(jsonb_agg(distinct k.s) filter (where k.s is not null), '[]'::jsonb)
        || case when bool_or(k.s is null) then '["fest_id"]'::jsonb else '[]'::jsonb end as treff_pa
    from kandidater k
    group by k.fest_id
    order by min(k.rang), lower(min(k.navn))
    limit least(greatest(coalesce(p_antall, 20), 1), 50)
  )
  select coalesce(jsonb_agg(jsonb_build_object(
    'id', t.fest_id,
    'navn', t.navn,
    'navn_engelsk', t.data -> 'navn_engelsk',
    'utgatt', t.utgatt_kl is not null,
    'salt_av', coalesce((
      select jsonb_agg(m.navn order by m.navn)
      from legemiddeldata.virkestoff m
      where m.data -> 'salter' ? t.fest_id and m.utgatt_kl is null), '[]'),
    'moderstoff', coalesce((
      select jsonb_agg(jsonb_build_object('id', m.fest_id, 'navn', m.navn) order by m.navn)
      from legemiddeldata.virkestoff m
      where m.data -> 'salter' ? t.fest_id and m.utgatt_kl is null), '[]'),
    'salter', coalesce((
      select jsonb_agg(jsonb_build_object('id', s.fest_id, 'navn', s.navn) order by s.navn)
      from legemiddeldata.virkestoff s
      where coalesce(t.data -> 'salter', '[]') ? s.fest_id and s.utgatt_kl is null), '[]'),
    'preparater', cardinality(p.navn),
    'preparatnavn', coalesce((select jsonb_agg(x.n order by lower(x.n)) from (select distinct n from unnest(p.navn) n limit 5) x), '[]'),
    'treff_pa', t.treff_pa
  ) order by t.rang, lower(t.navn)), '[]')
  from treff t
  cross join lateral (
    select array(
      select coalesce(mv.data ->> 'varenavn', mv.data ->> 'navn_form_styrke', mv.fest_id)
      from legemiddeldata.merkevare mv
      where mv.utgatt_kl is null
        and (mv.data -> 'virkestoff_med_styrke' ?| array(
               select s.fest_id from legemiddeldata.virkestoff_styrke s
               where s.virkestoff_id in (select t.fest_id union select jsonb_array_elements_text(coalesce(t.data -> 'salter', '[]')))
                 and s.utgatt_kl is null)
             or mv.data -> 'virkestoff_uten_styrke' ?| array(
               select t.fest_id union select jsonb_array_elements_text(coalesce(t.data -> 'salter', '[]'))))
    ) as navn
  ) p
$$;

-- Søket i redigeringen, som før, men gjennom det felles søket. Svaret har de
-- samme feltene som før, og noen nye.
create or replace function public.sok_virkestoff(sok text, antall integer default 20)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select intern.krev_aktivt_medlemskap();
  select intern.virkestofftreff(array[sok], null, antall, false)
$$;

-- --- Reglene for en kobling --------------------------------------------------------

-- Når FEST-kopien sist ble kontrollert, som `les_legemidler` sier det.
create function intern.fest_kontrollert_kl()
returns timestamptz
language sql
stable
set search_path = ''
as $$
  select max(s.avsluttet_kl) from legemiddeldata.synkroniseringer s
  where s.kilde = 'FEST' and s.status in ('fullfort', 'uendret')
$$;

-- Kontrollerer virkestoffene en kobling skal ha, og gir dem med navnet FEST
-- gir dem, i den rekkefølgen de står: 1–10 ulike ID-er på formen `ID_<GUID>`,
-- som finnes i FEST-kopien, ikke er utgått, og ikke er et salt eller en ester
-- FEST fører under et annet virkestoff (da kobles moderstoffet, og saltene
-- følger med). Avviser med 22023 og grunnen.
create function intern.festvirkestoff(p_ider text[])
returns jsonb
language plpgsql
stable
set search_path = ''
as $$
declare
  id text;
  v record;
  moder text;
  ut jsonb := '[]';
begin
  if coalesce(cardinality(p_ider), 0) = 0 or cardinality(p_ider) > 10 then
    raise exception 'En kobling har fra ett til ti virkestoff.' using errcode = '22023';
  end if;
  if (select count(distinct x) from unnest(p_ider) x) <> cardinality(p_ider) then
    raise exception 'Det samme virkestoffet står flere ganger i koblingen.' using errcode = '22023';
  end if;
  foreach id in array p_ider loop
    if id is null or id !~ '^ID_[0-9A-F]{8}-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{12}$' then
      raise exception '«%» er ingen FEST-ID for et virkestoff (ID_ og en GUID med store bokstaver).', id using errcode = '22023';
    end if;
    select x.fest_id, x.navn, x.utgatt_kl into v from legemiddeldata.virkestoff x where x.fest_id = id;
    if v.fest_id is null then
      raise exception 'Virkestoffet % finnes ikke i FEST-kopien.', id using errcode = '22023';
    end if;
    if v.utgatt_kl is not null then
      raise exception 'Virkestoffet % (%) er utgått fra FEST.', v.navn, id using errcode = '22023';
    end if;
    select string_agg(m.navn || ' (' || m.fest_id || ')', ', ' order by m.navn) into moder
    from legemiddeldata.virkestoff m where m.data -> 'salter' ? id and m.utgatt_kl is null;
    if moder is not null then
      raise exception '% (%) er et salt eller en ester av %. Koble moderstoffet; saltene følger med.', v.navn, id, moder using errcode = '22023';
    end if;
    ut := ut || jsonb_build_array(jsonb_build_object('fest_id', v.fest_id, 'navn', v.navn));
  end loop;
  return ut;
end;
$$;

-- Dataene i kortet `legemiddelkobling` for det agenten eller migrasjonen
-- oppgir (`fest` i `ny_fagside`):
--   {"fest_id": ["ID_…", …]}                                    koblet
--   {"status": "ingen_i_fest" | "trenger_vurdering", "begrunnelse": "…"}  vurdert uten kobling
create function intern.festkoblingsdata(p_fest jsonb)
returns jsonb
language plpgsql
stable
set search_path = ''
as $$
declare
  ider text[];
  status text := nullif(btrim(coalesce(p_fest ->> 'status', '')), '');
  begrunnelse text := nullif(btrim(regexp_replace(coalesce(p_fest ->> 'begrunnelse', ''), '\s+', ' ', 'g')), '');
begin
  if p_fest is null or jsonb_typeof(p_fest) <> 'object' then
    raise exception '`fest` må være et objekt: {fest_id: [...]} eller {status, begrunnelse}.' using errcode = '22023';
  end if;
  if p_fest ? 'fest_id' then
    if status is not null then
      raise exception '`fest` har enten fest_id eller status, ikke begge.' using errcode = '22023';
    end if;
    if jsonb_typeof(p_fest -> 'fest_id') = 'string' then
      ider := array[p_fest ->> 'fest_id'];
    elsif jsonb_typeof(p_fest -> 'fest_id') = 'array' then
      ider := array(select jsonb_array_elements_text(p_fest -> 'fest_id'));
    else
      raise exception '`fest.fest_id` er en FEST-ID eller en liste med dem.' using errcode = '22023';
    end if;
    return jsonb_build_object('virkestoff', intern.festvirkestoff(ider));
  end if;
  if coalesce(status, '') not in ('ingen_i_fest', 'trenger_vurdering') then
    raise exception '`fest.status` er ingen_i_fest eller trenger_vurdering, eller oppgi fest_id.' using errcode = '22023';
  end if;
  if begrunnelse is null or char_length(begrunnelse) > 1000 then
    raise exception '`fest.begrunnelse` kreves, høyst 1000 tegn.' using errcode = '22023';
  end if;
  return jsonb_build_object('virkestoff', '[]'::jsonb, 'vurdering', jsonb_build_object('status', status, 'begrunnelse', begrunnelse));
end;
$$;

-- Utløseren holder hvert kort `legemiddelkobling` (utenom de fjernede) i
-- formen over (en tom liste uten vurdering er lov, som før: det er det samme
-- som ingen kobling), uansett hvem som skriver: appen, en kurateringsgren, en agent
-- eller en migrasjon. Et virkestoff som er nytt i kortet (ikke står i det
-- andre eksemplaret av samme kort), kontrolleres mot FEST-kopien og må ha
-- navnet FEST gir det; et som alt sto der, får stå, også om FEST senere har
-- utgått det (siden sier fra om det).
create function intern.kontroller_legemiddelkobling()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  -- Et kort uten liste (som et nytt, tomt kort fra appen) er en side uten virkestoff.
  liste jsonb := coalesce(new.data -> 'virkestoff', '[]');
  vurdering jsonb := new.data -> 'vurdering';
  for_ider text[];
  nye text[];
  kontrollert jsonb;
  v jsonb;
begin
  if new.elementtype <> 'legemiddelkobling' or new.panel = 'fjernet' then
    return new;
  end if;
  if jsonb_typeof(new.data) is distinct from 'object' or jsonb_typeof(liste) is distinct from 'array' then
    raise exception 'Koblingen til FEST må ha en liste med virkestoff.' using errcode = '22023';
  end if;
  for v in select x from jsonb_array_elements(liste) x loop
    if jsonb_typeof(v) <> 'object' or jsonb_typeof(v -> 'fest_id') is distinct from 'string'
       or (v ? 'navn' and jsonb_typeof(v -> 'navn') not in ('string', 'null')) then
      raise exception 'Hvert virkestoff i koblingen har fest_id og navn.' using errcode = '22023';
    end if;
  end loop;
  if vurdering is not null and (
       jsonb_typeof(vurdering) <> 'object'
       or coalesce(vurdering ->> 'status', '') not in ('ingen_i_fest', 'trenger_vurdering')
       or char_length(btrim(coalesce(vurdering ->> 'begrunnelse', ''))) not between 1 and 1000) then
    raise exception 'En vurdering uten kobling har status ingen_i_fest eller trenger_vurdering og en begrunnelse.' using errcode = '22023';
  end if;
  if jsonb_array_length(liste) = 0 then
    return new;
  end if;
  if vurdering is not null then
    raise exception 'En kobling med virkestoff har ingen vurdering uten kobling.' using errcode = '22023';
  end if;

  select coalesce(array_agg(distinct x ->> 'fest_id'), '{}') into for_ider
  from public.innholdselementer o, jsonb_array_elements(case when jsonb_typeof(o.data -> 'virkestoff') = 'array' then o.data -> 'virkestoff' else '[]' end) x
  where o.objekt_id = new.objekt_id and o.tilstand <> new.tilstand;
  if tg_op = 'UPDATE' and jsonb_typeof(old.data -> 'virkestoff') = 'array' then
    for_ider := for_ider || array(select x ->> 'fest_id' from jsonb_array_elements(old.data -> 'virkestoff') x);
  end if;
  nye := array(select x ->> 'fest_id' from jsonb_array_elements(liste) x);
  if (select count(distinct x) from unnest(nye) x) <> cardinality(nye) then
    raise exception 'Det samme virkestoffet står flere ganger i koblingen.' using errcode = '22023';
  end if;
  nye := array(select x from unnest(nye) x where not (x = any (for_ider)));
  if cardinality(nye) = 0 then
    return new;
  end if;
  kontrollert := intern.festvirkestoff(nye);
  for v in select x from jsonb_array_elements(kontrollert) x loop
    if not exists (
      select 1 from jsonb_array_elements(liste) x
      where x ->> 'fest_id' = v ->> 'fest_id' and x ->> 'navn' = v ->> 'navn'
    ) then
      raise exception 'Virkestoffet % heter «%» i FEST; koblingen bruker FESTs navn.', v ->> 'fest_id', v ->> 'navn' using errcode = '22023';
    end if;
  end loop;
  return new;
end;
$$;

create trigger innholdselementer_legemiddelkobling
  before insert or update of data, elementtype, panel on public.innholdselementer
  for each row
  when (new.elementtype = 'legemiddelkobling')
  execute function intern.kontroller_legemiddelkobling();

-- --- Koblingen på en side ----------------------------------------------------------

-- Hvordan koblingen til FEST står på den publiserte siden:
--   koblet                  virkestoff, og FEST har preparater med dem
--   koblet_uten_preparater  virkestoff, men ingen preparater som ikke er utgått
--   ingen_i_fest            vurdert: stoffet finnes ikke i FEST (begrunnelsen står)
--   trenger_vurdering       vurdert: koblingen må vurderes faglig
--   ikke_vurdert            ingen kobling, og ingen har vurdert det
-- `null` når siden ikke er publisert.
create function intern.festtilstand(p_side uuid)
returns jsonb
language plpgsql
stable
set search_path = ''
as $$
declare
  k jsonb;
  treff jsonb;
begin
  if not exists (select 1 from public.infosider s where s.objekt_id = p_side and s.tilstand = 'publisert') then
    return null;
  end if;
  select e.data into k from public.innholdselementer e
  where e.infoside_id = p_side and e.tilstand = 'publisert' and e.elementtype = 'legemiddelkobling' and e.panel <> 'fjernet'
  limit 1;
  if k is null then
    return jsonb_build_object('status', 'ikke_vurdert', 'virkestoff', '[]'::jsonb);
  end if;
  if jsonb_array_length(coalesce(k -> 'virkestoff', '[]')) = 0 then
    return jsonb_build_object(
      'status', coalesce(k -> 'vurdering' ->> 'status', 'ikke_vurdert'),
      'begrunnelse', k -> 'vurdering' -> 'begrunnelse',
      'virkestoff', '[]'::jsonb);
  end if;
  treff := intern.virkestofftreff(null, array(select x ->> 'fest_id' from jsonb_array_elements(k -> 'virkestoff') x), 10, true);
  return jsonb_build_object(
    'status', case when coalesce((select sum((t ->> 'preparater')::integer) from jsonb_array_elements(treff) t), 0) > 0
      then 'koblet' else 'koblet_uten_preparater' end,
    'virkestoff', coalesce((
      select jsonb_agg(jsonb_build_object(
        'fest_id', x ->> 'fest_id',
        'navn', x -> 'navn',
        'preparater', coalesce((t ->> 'preparater')::integer, 0),
        'utgatt', coalesce((t ->> 'utgatt')::boolean, true)) order by x.n)
      from jsonb_array_elements(k -> 'virkestoff') with ordinality as x(x, n)
      left join lateral (select t from jsonb_array_elements(treff) t where t ->> 'id' = x ->> 'fest_id') tt on true), '[]'::jsonb));
end;
$$;

-- Kobler den publiserte siden til FEST med `p_data` (fra
-- `intern.festkoblingsdata`), publisert, som `p_forfatter`. Svarer
--   laget      siden hadde ingen kobling, og har den nå
--   oppdatert  siden var vurdert uten kobling, og har den nye nå
--   uendret    siden har alt nøyaktig denne koblingen
-- og avviser (22023) en side som alt har en annen kobling med virkestoff,
-- eller (PT409) en kobling med et upublisert utkast: en kobling som står,
-- endres bare i redigeringen eller i en kurateringsgren, og andres utkast
-- publiseres aldri her.
create function intern.krev_ingen_grenkobling(p_grenkobling boolean)
returns void
language plpgsql
immutable
set search_path = ''
as $$
begin
  if p_grenkobling then
    raise exception 'Kurateringsgrenen for siden har sitt eget koblingskort. Koblingen settes i grenen og publiseres med den, eller grenen forkastes først.' using errcode = 'PT409';
  end if;
end;
$$;

create function intern.koble_side_til_fest(p_side uuid, p_data jsonb, p_forfatter public.profiles)
returns text
language plpgsql
set search_path = ''
as $$
declare
  element uuid;
  gammel jsonb;
  utkast integer;
  publisert integer;
  status public.objektstatus;
  grenkobling boolean;
begin
  perform pg_advisory_xact_lock(hashtextextended('festkobling:' || p_side::text, 0));
  if not exists (select 1 from public.infosider s where s.objekt_id = p_side and s.tilstand = 'publisert') then
    raise exception 'Fagsiden er ikke publisert.' using errcode = 'PT404';
  end if;
  -- En aktiv gren med sitt eget koblingskort eier koblingen til den er publisert
  -- eller forkastet; en kobling ved siden av ville gitt siden to.
  grenkobling := coalesce((kuratering.aktiv_gren_for(p_side) ->> 'har_kobling')::boolean, false);
  select e.objekt_id into element from public.innholdselementer e
  where e.infoside_id = p_side and e.elementtype = 'legemiddelkobling' and e.panel <> 'fjernet'
  order by e.tilstand = 'publisert' desc limit 1;

  if element is null then
    perform intern.krev_ingen_grenkobling(grenkobling);
    status := intern.opprett_objekt_som('innholdselement', gen_random_uuid(), jsonb_build_object(
      'infoside', p_side, 'panel', 'preparater', 'posisjon', 0, 'elementtype', 'legemiddelkobling', 'data', p_data
    ), p_forfatter);
    perform intern.publiser_objekt(status.id, status.revisjon, p_forfatter);
    return 'laget';
  end if;

  select s.revisjon, s.publisert_revisjon into utkast, publisert from public.objektstatus s where s.id = element;
  if utkast is distinct from publisert then
    raise exception 'Koblingen på siden har et upublisert utkast fra redigeringen. Det publiseres eller tilbakestilles i appen først.' using errcode = 'PT409';
  end if;
  select e.data into gammel from public.innholdselementer e where e.objekt_id = element and e.tilstand = 'publisert';
  if gammel -> 'virkestoff' = p_data -> 'virkestoff' and coalesce(gammel -> 'vurdering', 'null') = coalesce(p_data -> 'vurdering', 'null') then
    return 'uendret';
  end if;
  if jsonb_array_length(coalesce(gammel -> 'virkestoff', '[]')) > 0 then
    raise exception 'Siden er alt koblet til %. En kobling som står, endres i en kurateringsgren eller i redigeringen.',
      (select string_agg(coalesce(x ->> 'navn', x ->> 'fest_id'), ', ') from jsonb_array_elements(gammel -> 'virkestoff') x)
      using errcode = '22023';
  end if;
  perform intern.krev_ingen_grenkobling(grenkobling);
  status := intern.lagre_objekt(element, utkast, (
    select jsonb_set(r.innhold, '{data}', p_data) from public.objektrevisjoner r where r.objekt_id = element and r.revisjon = publisert
  ), p_forfatter);
  perform intern.publiser_objekt(element, status.revisjon, p_forfatter);
  return 'oppdatert';
end;
$$;

-- --- Agentene ----------------------------------------------------------------------

-- Den aktive kurateringsgrenen for siden, med om den har en egen kobling.
create function kuratering.aktiv_gren_for(p_side uuid)
returns jsonb
language sql
stable
set search_path = ''
as $$
  select jsonb_build_object(
    'id', g.id, 'status', g.status, 'revisjon', g.revisjon,
    'har_kobling', coalesce(jsonb_path_exists(r.innhold,
      '$.objekter.* ? (@.innhold.elementtype == "legemiddelkobling" && @.innhold.panel != "fjernet")'), false))
  from kuratering.grener g
  left join kuratering.grenrevisjoner r on r.gren = g.id and r.revisjon = g.revisjon
  where g.infoside = p_side and kuratering.er_aktiv(g.status)
$$;

-- Én fagside slik agentene ser den, nå med hvordan koblingen til FEST står.
create or replace function kuratering.fagsideomtale(p_slug text)
returns jsonb
language sql
stable
set search_path = ''
as $$
  select jsonb_build_object(
    'nokkel', p_slug,
    'navn', (select s.navn from public.infosider s where s.slug = p_slug order by s.tilstand = 'publisert' desc limit 1),
    'publisert', exists (select 1 from public.infosider s where s.slug = p_slug and s.tilstand = 'publisert'),
    'status', coalesce((select x.status from public.stoffstatus x where x.stoff = p_slug), 'aktiv'),
    'kort', (
      select count(*) from public.innholdselementer e
      join public.infosider s on s.objekt_id = e.infoside_id and s.tilstand = e.tilstand
      where s.slug = p_slug and s.tilstand = 'publisert'),
    'kategorier', coalesce((
      select jsonb_agg(k.sti order by k.sti)
      from public.stoffplasseringer p
      join kuratering.aktive_stoffkategorier() k on k.id = p.kategori_id
      where p.stoff = p_slug), '[]'::jsonb),
    'fest', (select intern.festtilstand(s.objekt_id) from public.infosider s where s.slug = p_slug and s.tilstand = 'publisert')
  )
$$;

-- `sok_virkestoff` ({sok?, fest_id?, antall?, med_utgatte?}): virkestoffene i
-- Nanomols FEST-kopien som treffer søkeordene (norsk navn, engelsk INN,
-- synonymer; ett eller en liste) eller ID-ene, med salt- og
-- esterrelasjonene, preparatene og om de er utgått, og når kopien sist ble
-- kontrollert. Bare lesing.
create function kuratering.h_sok_virkestoff(p_aktor kuratering.aktor, p_data jsonb)
returns jsonb
language plpgsql
stable
set search_path = ''
as $$
declare
  sok text[];
  ider text[];
begin
  if p_aktor.agent is null and not p_aktor.admin then
    raise exception 'Bare agentene og administratorene.' using errcode = '42501';
  end if;
  sok := case jsonb_typeof(p_data -> 'sok')
    when 'string' then array[p_data ->> 'sok']
    when 'array' then array(select jsonb_array_elements_text(p_data -> 'sok'))
    else '{}' end;
  ider := case jsonb_typeof(p_data -> 'fest_id')
    when 'string' then array[p_data ->> 'fest_id']
    when 'array' then array(select jsonb_array_elements_text(p_data -> 'fest_id'))
    else '{}' end;
  if cardinality(sok) + cardinality(ider) = 0 or cardinality(sok) > 10 or cardinality(ider) > 20 then
    raise exception 'Oppgi sok (ett søkeord eller høyst ti) eller fest_id (høyst tjue).' using errcode = '22023';
  end if;
  if exists (select 1 from unnest(sok) s where char_length(btrim(s)) < 2 or char_length(s) > 200) then
    raise exception 'Et søkeord har fra 2 til 200 tegn.' using errcode = '22023';
  end if;
  return jsonb_build_object(
    'kilde', jsonb_build_object('navn', 'FEST', 'kontrollert_kl', intern.fest_kontrollert_kl()),
    'treff', intern.virkestofftreff(sok, ider, coalesce((p_data ->> 'antall')::integer, 20), coalesce((p_data ->> 'med_utgatte')::boolean, false))
  );
end;
$$;

-- `ny_fagside` ({navn, nokkel?, kategori?, oppsummering?, fest?}): som før,
-- og med `fest` får siden koblingen (eller vurderingen uten kobling) i den
-- samme endringen. Et nytt forsøk endrer ingenting; en side som alt er
-- publisert, får koblingen bare når den ikke har noen (eller bare en
-- vurdering uten kobling). Uten `fest` er det som før, og svaret sier
-- hvordan koblingen står (`fest`).
create or replace function kuratering.h_ny_fagside(p_aktor kuratering.aktor, p_data jsonb)
returns jsonb
language plpgsql
set search_path = ''
as $$
declare
  v_navn text := btrim(coalesce(p_data ->> 'navn', ''));
  v_nokkel text := btrim(coalesce(p_data ->> 'nokkel', ''));
  v_sti text := nullif(btrim(coalesce(p_data ->> 'kategori', '')), '');
  oppsummering text := nullif(btrim(regexp_replace(coalesce(p_data ->> 'oppsummering', ''), '\s+', ' ', 'g')), '');
  festdata jsonb;
  kategori uuid;
  side uuid;
  utkast integer;
  publisert integer;
  eksisterende text;
  v_status text;
  laget boolean := false;
  aktivert boolean := false;
  kobling text;
  gren jsonb;
begin
  perform kuratering.krev_rolle(p_aktor, 'kurator');
  if p_aktor.agent is null then
    raise exception 'Bare en kurator lager fagsider her; administratorene gjør det i stoffregisteret.' using errcode = '42501';
  end if;
  if v_navn = '' or char_length(v_navn) > 200 then
    raise exception 'Navnet mangler eller er for langt.' using errcode = '22023';
  end if;
  if v_nokkel = '' then
    v_nokkel := intern.stoffslug(v_navn);
  end if;
  if v_nokkel !~ '^[a-z0-9]+(-[a-z0-9]+)*$' or char_length(v_nokkel) > 200 then
    raise exception 'Nøkkelen «%» kan bare ha små bokstaver a–z, tall og enkle bindestreker.', v_nokkel using errcode = '22023';
  end if;
  if char_length(coalesce(oppsummering, '')) > 500 then
    raise exception 'Oppsummeringen kan ha høyst 500 tegn.' using errcode = '22023';
  end if;
  if v_sti is not null then
    select k.id into kategori from kuratering.aktive_stoffkategorier() k where k.sti = v_sti;
    if kategori is null then
      raise exception 'Fant ingen kategori «%» i stoffregisteret. Kategoriene står i svaret på fagsider.', v_sti using errcode = '22023';
    end if;
  end if;
  -- Koblingen kontrolleres før noe lages, så en ugyldig kobling aldri gir en halv side.
  if p_data ? 'fest' then
    festdata := intern.festkoblingsdata(p_data -> 'fest');
  end if;

  -- Én om gangen per nøkkel, så to like kall ikke lager to sider.
  perform pg_advisory_xact_lock(hashtextextended('ny_fagside:' || v_nokkel, 0));

  select x.status into v_status from public.stoffstatus x where x.stoff = v_nokkel;
  if v_status in ('papirkurv', 'fjernet') then
    raise exception 'Fagsiden «%» er slettet%. En systemarkitekt henter den tilbake i stoffregisteret.', v_nokkel,
      case v_status when 'papirkurv' then ' og ligger i papirkurven' else ' for godt' end
      using errcode = '22023';
  end if;
  select s.objekt_id, s.navn into side, eksisterende
  from public.infosider s where s.slug = v_nokkel order by s.tilstand = 'publisert' desc limit 1;
  if side is not null and lower(eksisterende) <> lower(v_navn) then
    raise exception 'Nøkkelen «%» tilhører alt fagsiden «%».', v_nokkel, eksisterende using errcode = '22023';
  end if;
  if side is null and exists (select 1 from public.infosider s where lower(s.navn) = lower(v_navn)) then
    raise exception 'Det finnes alt en fagside som heter «%», med en annen nøkkel.', v_navn using errcode = '22023';
  end if;

  if side is not null then
    select s.revisjon, s.publisert_revisjon into utkast, publisert from public.objektstatus s where s.id = side;
    if publisert is not null and v_status is null and festdata is null then
      return kuratering.fagsideomtale(v_nokkel) || jsonb_build_object('alt_lagret', true);
    end if;
  end if;

  -- Det som skrives nå, føres som én endring på agenten, som en kuratering.
  perform set_config('far.endring', '', true);
  perform set_config('far.endringsvalg', jsonb_strip_nulls(jsonb_build_object(
    'agent', p_aktor.agentnokkel,
    'oppsummering', coalesce(oppsummering, case
      when side is null or publisert is null or v_status is not null then format('Ny fagside «%s» uten faginnhold, til kuratering', v_navn)
      else format('Fagsiden «%s» koblet til FEST', v_navn) end)
  ))::text, true);
  perform set_config('far.revisjonskilde', case
    when side is null or publisert is null or v_status is not null then 'Ny fagside uten faginnhold, til kuratering'
    else 'Koblet til virkestoffet i FEST' end, true);

  if side is null then
    side := gen_random_uuid();
    perform intern.opprett_objekt_som('infoside', side, jsonb_build_object('navn', v_navn, 'slug', v_nokkel), p_aktor.profil);
    perform intern.publiser_objekt(side, 1, p_aktor.profil);
    laget := true;
  elsif publisert is null then
    perform intern.publiser_objekt(side, utkast, p_aktor.profil);
    aktivert := true;
  end if;
  if v_status = 'arkivert' then
    delete from public.stoffstatus x where x.stoff = v_nokkel and x.status = 'arkivert';
    aktivert := true;
  end if;
  if kategori is not null and (laget or aktivert) then
    insert into public.stoffplasseringer (stoff, kategori_id) values (v_nokkel, kategori) on conflict do nothing;
  end if;

  if festdata is not null then
    kobling := intern.koble_side_til_fest(side, festdata, p_aktor.profil);
    gren := kuratering.aktiv_gren_for(side);
  end if;

  return kuratering.fagsideomtale(v_nokkel)
    || jsonb_build_object('laget', laget, 'aktivert', aktivert)
    || case when kobling is null then '{}'::jsonb else jsonb_build_object('kobling', kobling) end
    || case when kobling = 'uendret' and not (laget or aktivert) then jsonb_build_object('alt_lagret', true) else '{}'::jsonb end
    || case when gren is not null and kobling in ('laget', 'oppdatert') then jsonb_build_object('gren', gren || jsonb_build_object(
         'merknad', 'Fagsiden er publisert på nytt. Grenen oppdateres til den nye versjonen med oppdater_grunnlag før den sendes til kontroll.'))
       else '{}'::jsonb end;
end;
$$;

insert into kuratering.handlingsliste (handling, admin, agent) values ('sok_virkestoff', true, true);

revoke all on all functions in schema kuratering from public, anon, authenticated, service_role;
revoke all on function intern.virkestofftreff(text[], text[], integer, boolean) from public, anon, authenticated, service_role;
revoke all on function intern.fest_kontrollert_kl() from public, anon, authenticated, service_role;
revoke all on function intern.festvirkestoff(text[]) from public, anon, authenticated, service_role;
revoke all on function intern.festkoblingsdata(jsonb) from public, anon, authenticated, service_role;
revoke all on function intern.kontroller_legemiddelkobling() from public, anon, authenticated, service_role;
revoke all on function intern.festtilstand(uuid) from public, anon, authenticated, service_role;
revoke all on function intern.koble_side_til_fest(uuid, jsonb, public.profiles) from public, anon, authenticated, service_role;
revoke all on function intern.krev_ingen_grenkobling(boolean) from public, anon, authenticated, service_role;
