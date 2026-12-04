-- Personal: eierskapet til en aktivitet under «Vis som» (#701, §10.1 i
-- docs/personal-aktiviteter.md).
--
-- Feilen: i et testmiljø (Sandkasse) er alle medarbeiderne syntetiske, og den
-- som prøver kalenderen, bytter mellom dem med «Vis som». Eieren av en
-- aktivitet var bare kontoen, så en aktivitet laget «som» Alma var også
-- kontoens når den samme kontoen så kalenderen «som» Jonas, også med rollen
-- kollega: Jonas fikk redigeringsvinduet og kunne lagre, endre serien og
-- slette den. Andre kontoer ble avvist riktig hele tiden.
--
-- Rettingen: en aktivitet som lages under «Vis som» med en syntetisk
-- medarbeider i et testmiljø, husker medarbeideren (`eier_som`). Eierskapet
-- sammenlignes som en eieridentitet (`personal.eierident`): kontoen alene, eller
-- kontoen sammen med den syntetiske medarbeideren. Den innloggede har
-- identiteten til kontoen, eller kontoen sammen med medarbeideren «Vis som»
-- viser (`personal.aktivitetsident`). Utenfor et testmiljø, og uten «Vis som»,
-- er identiteten kontoen, som før. Rollen fra «Vis som» gjaldt alt.
--
-- Eierskapet overføres til en konto (identiteten kontoen alene), også fra den
-- samme kontoen «som» en medarbeider: overføringen sammenligner identiteter og
-- glemmer medarbeideren i alt den overfører. Endres kontoen ellers (kontoen
-- slettes), glemmes medarbeideren av utløseren under. Funksjonene som avgjør
-- myndigheten eller skriver eieren, erstattes med den samme koden, bortsett
-- fra eierskapet.
--
-- Aktivitetene som finnes fra før, gjettes ikke om: de har ingen medarbeider,
-- så kontoen som laget dem eier dem uten «Vis som»-medarbeider (rollen kan
-- fortsatt senkes), og den lokale administratoren forvalter dem og kan
-- overføre dem.

-- --- Kolonnen ------------------------------------------------------------------------

alter table personal.aktivitetsserier add column eier_som uuid;

alter table personal.aktivitetsserier
  add constraint aktivitetsserier_eier_som foreign key (eier_som, fagmiljo_id) references personal.medarbeidere (id, fagmiljo_id),
  add constraint aktivitetsserier_eier_som_konto check (eier_som is null or eier is not null);

comment on column personal.aktivitetsserier.eier_som is
  'Den syntetiske medarbeideren eieren så kalenderen «som» da aktiviteten ble laget, bare i et testmiljø; ellers tom (docs/personal-aktiviteter.md §9.5).';

-- Når kontoen som eier en rad, endres (overføring, eller kontoen slettes), er
-- medarbeideren fra «Vis som» ikke lenger eierens: den glemmes.
create function personal.glem_eier_som()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.eier is distinct from old.eier and new.eier_som is not distinct from old.eier_som then
    new.eier_som := null;
  end if;
  return new;
end;
$$;

create trigger aktivitetsserier_eier_som before update of eier on personal.aktivitetsserier
for each row execute function personal.glem_eier_som();

-- --- Identiteten -----------------------------------------------------------------------

-- Eieridentiteten til kontoen `konto` «som» den syntetiske medarbeideren
-- `som`: kontoen når `som` er tom, ellers en fast nøkkel for paret, ulik
-- kontoen og ulik paret med en annen konto eller medarbeider. Tom uten konto.
create function personal.eierident(konto uuid, som uuid)
returns uuid
language sql
immutable
set search_path = ''
as $$
  select case
    when konto is null then null
    when som is null then konto
    else md5('eier_som:' || konto::text || ':' || som::text)::uuid
  end
$$;

-- Den syntetiske medarbeideren `bruker` ser kalenderen «som» i fagmiljøet,
-- bare i et testmiljø; ellers tom.
create function personal.simulert_medarbeider(fagmiljo uuid, bruker uuid)
returns uuid
language sql
stable
security definer
set search_path = ''
as $$
  select v.medarbeider_id
  from personal.vis_som v
  join public.fagmiljoer f on f.id = v.fagmiljo_id and f.testmiljo
  where v.bruker_id = simulert_medarbeider.bruker and v.fagmiljo_id = simulert_medarbeider.fagmiljo
$$;

-- Eieridentiteten til `bruker` i fagmiljøet: kontoen, eller kontoen «som» den
-- syntetiske medarbeideren fra «Vis som» i et testmiljø.
create function personal.aktivitetsident(fagmiljo uuid, bruker uuid)
returns uuid
language sql
stable
security definer
set search_path = ''
as $$
  select personal.eierident(aktivitetsident.bruker, personal.simulert_medarbeider(aktivitetsident.fagmiljo, aktivitetsident.bruker))
$$;

-- Eieridentiteten til en rad i et bilde av roten (`personal.aktivitetsserie_json`).
create function personal.eierident_json(e jsonb)
returns uuid
language sql
immutable
set search_path = ''
as $$
  select personal.eierident((e -> 'eier' ->> 'id')::uuid, (e -> 'eier' ->> 'som')::uuid)
$$;

revoke all on function personal.glem_eier_som() from public, anon, authenticated, service_role;
revoke all on function personal.eierident(uuid, uuid) from public, anon, authenticated, service_role;
revoke all on function personal.simulert_medarbeider(uuid, uuid) from public, anon, authenticated, service_role;
revoke all on function personal.aktivitetsident(uuid, uuid) from public, anon, authenticated, service_role;
revoke all on function personal.eierident_json(jsonb) from public, anon, authenticated, service_role;

-- --- Funksjonene som bruker eierskapet ---------------------------------------------------
--
-- Som i 20261204160000_personal_aktiviteter.sql, med eieridentiteten i stedet
-- for kontoen. Rettighetene og kommentarene står (create or replace).

create or replace function personal.aktivitetsmyndighet(omfang_type text, fagmiljo uuid, gruppe uuid, eier uuid, bruker uuid,
  out administrere boolean, out overfore boolean)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  r text;
begin
  administrere := false;
  overfore := false;
  if aktivitetsmyndighet.omfang_type <> 'fagmiljo' or aktivitetsmyndighet.bruker is null then
    return;
  end if;
  r := personal.rolle(aktivitetsmyndighet.fagmiljo, aktivitetsmyndighet.bruker);
  if r is null or not intern.funksjon_tilgjengelig('personal-aktiviteter', aktivitetsmyndighet.fagmiljo, aktivitetsmyndighet.bruker) then
    return;
  end if;
  -- Alltid sann eller usann: en aktivitet uten eier (kontoen er slettet) forvaltes
  -- bare av den lokale administratoren.
  -- `eier` er eieridentiteten (`personal.eierident`): kontoen, eller kontoen
  -- «som» en syntetisk medarbeider i et testmiljø.
  administrere := coalesce(personal.kan(r, 'manageActivities'), false)
    or coalesce(aktivitetsmyndighet.eier = personal.aktivitetsident(aktivitetsmyndighet.fagmiljo, aktivitetsmyndighet.bruker), false);
  overfore := coalesce(personal.kan(r, 'transferActivity'), false);
end;
$$;

create or replace function personal.aktivitetsforekomster(fagmiljo uuid, fra date, til date)
returns table (
  serie_id uuid, rot uuid, opprinnelig date, dato date, dager smallint, fra_min smallint, til_min smallint,
  kategori_id uuid, tittel text, beskrivelse text, malgruppe jsonb, gjentas boolean, endret boolean, eier uuid
)
language sql
stable
security definer
set search_path = ''
as $$
  with s as (
    select x.* from personal.aktivitetsserier x
    where x.omfang_type = 'fagmiljo' and x.fagmiljo_id = aktivitetsforekomster.fagmiljo
      and x.start <= aktivitetsforekomster.til
      and (x.slutt is null or x.slutt >= aktivitetsforekomster.fra - 30)
  )
  select s.id, s.rot, coalesce(s.opprinnelig, d), d, s.dager, s.fra_min, s.til_min, s.kategori_id, s.tittel, s.beskrivelse, s.malgruppe,
    s.regel is not null or s.opprinnelig is not null, s.opprinnelig is not null, personal.eierident(s.eier, s.eier_som)
  from s
  cross join lateral personal.aktivitetsdatoer(s, aktivitetsforekomster.fra - (s.dager - 1), aktivitetsforekomster.til) d
  where not exists (select 1 from personal.aktivitetsunntak u where u.serie_id = s.id and u.dato = d)
  union all
  select x.id, x.rot, u.dato, u.ny_dato, u.dager, u.fra_min, u.til_min, u.kategori_id, u.tittel, u.beskrivelse, u.malgruppe,
    true, true, personal.eierident(x.eier, x.eier_som)
  from personal.aktivitetsunntak u
  join personal.aktivitetsserier x on x.id = u.serie_id
  where u.art = 'endret' and x.omfang_type = 'fagmiljo' and x.fagmiljo_id = aktivitetsforekomster.fagmiljo
    and u.ny_dato <= aktivitetsforekomster.til and u.ny_dato + (u.dager - 1) >= aktivitetsforekomster.fra
    and u.dato >= personal.aktivitetens_fra(x)
$$;

create or replace function personal.aktivitetsserie_json(s personal.aktivitetsserier, med_navn boolean default true)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'id', s.id,
    'rot', s.rot,
    'revisjon', (select r.revisjon from personal.aktivitetsrotter r where r.rot = s.rot),
    'opprinnelig', s.opprinnelig,
    'omfang', personal.omfang_json(s.omfang_type, s.fagmiljo_id, s.gruppe_id),
    'kategori', personal.kategori_json(s.kategori_id),
    'tittel', s.tittel,
    'beskrivelse', s.beskrivelse,
    'start', s.start,
    'gyldig_fra', s.gyldig_fra,
    'slutt', s.slutt,
    'dager', s.dager,
    'fra', s.fra_min,
    'til', s.til_min,
    'regel', s.regel,
    'malgruppe', s.malgruppe,
    'eier', case when s.eier is not null then jsonb_build_object('id', s.eier)
      || case when s.eier_som is not null then jsonb_build_object('som', s.eier_som) else '{}' end
      || case when med_navn then jsonb_build_object('navn', coalesce(
        (select m.syntetisk_navn from personal.medarbeidere m where m.id = s.eier_som), personal.kontonavn(s.eier))) else '{}' end end,
    'opprettet_av', case when s.opprettet_av is not null then jsonb_build_object('id', s.opprettet_av) || case when med_navn then jsonb_build_object('navn', personal.kontonavn(s.opprettet_av)) else '{}' end end,
    'opprettet_kl', s.opprettet_kl,
    'endret_kl', s.endret_kl,
    'unntak', coalesce((
      select jsonb_agg(jsonb_build_object(
        'dato', u.dato, 'art', u.art, 'ny_dato', u.ny_dato, 'dager', u.dager, 'fra', u.fra_min, 'til', u.til_min,
        'kategori', case when u.kategori_id is not null then personal.kategori_json(u.kategori_id) end,
        'tittel', u.tittel, 'beskrivelse', u.beskrivelse, 'malgruppe', u.malgruppe
      ) order by u.dato)
      from personal.aktivitetsunntak u where u.serie_id = s.id
    ), '[]'::jsonb)
  )
$$;

create or replace function personal.myndighetsgrense(s personal.aktivitetsserier)
returns date
language sql
stable
security definer
set search_path = ''
as $$
  select min(coalesce(y.gyldig_fra, y.start)) from personal.aktivitetsserier y
  where y.rot = s.rot and y.opprinnelig is null and coalesce(y.gyldig_fra, y.start) > coalesce(s.gyldig_fra, s.start)
    and (personal.aktivitetsmyndighet(y.omfang_type, y.fagmiljo_id, y.gruppe_id, personal.eierident(y.eier, y.eier_som), (select auth.uid()))).administrere is not true
$$;

create or replace function personal.i_myndighetsomrade(s personal.aktivitetsserier, x personal.aktivitetsserier)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select x.rot = s.rot and x.opprinnelig is null
    and (personal.aktivitetsmyndighet(x.omfang_type, x.fagmiljo_id, x.gruppe_id, personal.eierident(x.eier, x.eier_som), (select auth.uid()))).administrere
    and coalesce(x.gyldig_fra, x.start) < coalesce(personal.myndighetsgrense(s), date '9999-12-31')
    and coalesce(x.gyldig_fra, x.start) > coalesce((
      select max(coalesce(y.gyldig_fra, y.start)) from personal.aktivitetsserier y
      where y.rot = s.rot and y.opprinnelig is null and coalesce(y.gyldig_fra, y.start) < coalesce(s.gyldig_fra, s.start)
        and (personal.aktivitetsmyndighet(y.omfang_type, y.fagmiljo_id, y.gruppe_id, personal.eierident(y.eier, y.eier_som), (select auth.uid()))).administrere is not true
    ), date '0001-01-01')
$$;

create or replace function personal.rot_json_for(rot uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(jsonb_agg(personal.aktivitetsserie_for(s) order by coalesce(s.gyldig_fra, s.start), s.id), '[]'::jsonb)
  from personal.aktivitetsserier s
  where s.rot = rot_json_for.rot
    and (personal.aktivitetsmyndighet(s.omfang_type, s.fagmiljo_id, s.gruppe_id, personal.eierident(s.eier, s.eier_som), (select auth.uid()))).administrere
$$;

create or replace function personal.las_aktivitet(fagmiljo uuid, serie uuid, revisjon integer)
returns personal.aktivitetsserier
language plpgsql
security definer
set search_path = ''
as $$
declare
  s personal.aktivitetsserier;
  r uuid;
begin
  select x.rot into r from personal.aktivitetsserier x
  where x.id = las_aktivitet.serie and x.omfang_type = 'fagmiljo' and x.fagmiljo_id = las_aktivitet.fagmiljo;
  if r is null then
    raise exception 'Aktiviteten finnes ikke.' using errcode = 'P0002';
  end if;
  perform personal.las_rot(r);
  select * into s from personal.aktivitetsserier x where x.id = las_aktivitet.serie;
  if s.id is null then
    raise exception 'Aktiviteten er endret av en annen. Den er hentet på nytt.' using errcode = 'PT409';
  end if;
  if (personal.aktivitetsmyndighet(s.omfang_type, s.fagmiljo_id, s.gruppe_id, personal.eierident(s.eier, s.eier_som), (select auth.uid()))).administrere is not true then
    raise exception 'Du kan bare endre aktiviteter du eier.' using errcode = '42501';
  end if;
  if (select x.revisjon from personal.aktivitetsrotter x where x.rot = r) is distinct from las_aktivitet.revisjon then
    raise exception 'Aktiviteten er endret av en annen. Den er hentet på nytt.' using errcode = 'PT409';
  end if;
  return s;
end;
$$;

create or replace function personal.krev_segmentmyndighet(x personal.aktivitetsserier)
returns void
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if (personal.aktivitetsmyndighet(x.omfang_type, x.fagmiljo_id, x.gruppe_id, personal.eierident(x.eier, x.eier_som), (select auth.uid()))).administrere is not true then
    raise exception 'En annen del av serien har en annen eier. Velg en senere dato, eller be den lokale administratoren om å endre den.' using errcode = '42501';
  end if;
end;
$$;

create or replace function personal.segment_fra(s personal.aktivitetsserier, fra date)
returns personal.aktivitetsserier
language plpgsql
security definer
set search_path = ''
as $$
declare
  x personal.aktivitetsserier;
  forste personal.aktivitetsserier;
  passert boolean := false;
begin
  for x in
    select * from personal.aktivitetsserier y
    where y.rot = s.rot and y.opprinnelig is null
    order by coalesce(y.gyldig_fra, y.start)
    for update
  loop
    if (personal.aktivitetsmyndighet(x.omfang_type, x.fagmiljo_id, x.gruppe_id, personal.eierident(x.eier, x.eier_som), (select auth.uid()))).administrere is not true then
      exit when passert;
      forste := null;
      continue;
    end if;
    if forste.id is null and personal.forste_aktivitetsdato(x, segment_fra.fra) is not null then
      forste := x;
    end if;
    passert := passert or x.id = s.id;
    if passert and forste.id is not null then
      return forste;
    end if;
  end loop;
  return null;
end;
$$;

create or replace function personal.utloste_fra(s personal.aktivitetsserier, fra date)
returns setof personal.aktivitetsserier
language sql
stable
security definer
set search_path = ''
as $$
  select * from personal.aktivitetsserier x
  where x.rot = s.rot and x.opprinnelig is not null and x.start >= utloste_fra.fra
    and x.start < coalesce(personal.myndighetsgrense(s), date '9999-12-31')
    and (personal.aktivitetsmyndighet(x.omfang_type, x.fagmiljo_id, x.gruppe_id, personal.eierident(x.eier, x.eier_som), (select auth.uid()))).administrere
$$;

create or replace function personal.egne_deler(bilde jsonb, bruker uuid)
returns jsonb
language sql
immutable
set search_path = ''
as $$
  select coalesce(jsonb_agg(e - array['revisjon', 'endret_kl'] order by o), '[]'::jsonb)
  from jsonb_array_elements(case when jsonb_typeof(bilde) = 'array' then bilde else '[]'::jsonb end) with ordinality x(e, o)
  where personal.eierident_json(e) = egne_deler.bruker
$$;

create or replace function personal.los_forekomst(s personal.aktivitetsserier, dato date, eier uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  u personal.aktivitetsunntak;
begin
  select * into u from personal.aktivitetsunntak x where x.serie_id = s.id and x.dato = los_forekomst.dato and x.art = 'endret';
  if u.serie_id is null then
    return;
  end if;
  insert into personal.aktivitetsserier (rot, omfang_type, fagmiljo_id, gruppe_id, kategori_id, tittel, beskrivelse, start,
    dager, fra_min, til_min, regel, malgruppe, eier, eier_som, opprettet_av, opprettet_kl, endret_av, endret_kl, opprinnelig)
  values (s.rot, s.omfang_type, s.fagmiljo_id, s.gruppe_id, u.kategori_id, u.tittel, u.beskrivelse, u.ny_dato,
    u.dager, u.fra_min, u.til_min, null, u.malgruppe, los_forekomst.eier,
    -- Den samme kontoen: den samme eieren, også «som» en medarbeider. En ny konto (overføring): bare kontoen.
    case when los_forekomst.eier is not distinct from s.eier then s.eier_som end,
    s.opprettet_av, s.opprettet_kl, (select auth.uid()), now(), u.dato);
  update personal.aktivitetsunntak x
  set art = 'utlost', ny_dato = null, dager = null, fra_min = null, til_min = null, kategori_id = null, tittel = null, beskrivelse = null, malgruppe = null
  where x.serie_id = s.id and x.dato = los_forekomst.dato;
end;
$$;

create or replace function public.personal_aktiviteter(fagmiljo uuid, fra date, til date)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  meg constant uuid := (select auth.uid());
  m personal.medarbeidere;
  omfang jsonb;
  alle boolean;
  ident uuid;
begin
  perform personal.krev_tilgang(personal_aktiviteter.fagmiljo, 'view');
  perform intern.krev_funksjon('personal-aktiviteter', personal_aktiviteter.fagmiljo);
  perform personal.krev_tidsrom(personal_aktiviteter.fra, personal_aktiviteter.til);
  select * into m from personal.medarbeidere x where x.id = personal.meg(personal_aktiviteter.fagmiljo, meg);
  if m.id is null then
    return '[]'::jsonb;
  end if;
  omfang := personal.omfang_json('fagmiljo', personal_aktiviteter.fagmiljo, null);
  -- Myndigheten fra omfanget alene (uten eierskap): den lokale administratoren.
  alle := (personal.aktivitetsmyndighet('fagmiljo', personal_aktiviteter.fagmiljo, null, null, meg)).administrere;
  ident := personal.aktivitetsident(personal_aktiviteter.fagmiljo, meg);
  return coalesce((
    with perioder as (
      select p.fra, coalesce(p.til, date '2099-12-31') as til from personal.medarbeiderperioder p
      where p.medarbeider_id = m.id and m.syntetisk_navn is null
      union all
      select m.aktiv_fra, coalesce(m.aktiv_til, date '2099-12-31') where m.syntetisk_navn is not null
    ),
    stillinger as (
      select s.fra, s.til, s.stilling_id
      from intern.stillingsperioder(array[m.bruker_id], personal_aktiviteter.fra - 31, personal_aktiviteter.til) s
      where m.bruker_id is not null
      union all
      select date '2000-01-01', date '2099-12-31', m.syntetisk_stilling_id where m.bruker_id is null
    ),
    f as (
      select o.*,
        exists (select 1 from perioder p where o.dato between p.fra and p.til) as aktiv,
        (select st.stilling_id from stillinger st where o.dato between st.fra and st.til limit 1) as stilling
      from personal.aktivitetsforekomster(personal_aktiviteter.fagmiljo, personal_aktiviteter.fra, personal_aktiviteter.til) o
      where o.dato <= personal_aktiviteter.til and o.dato + (o.dager - 1) >= personal_aktiviteter.fra
    )
    select jsonb_agg(jsonb_build_object(
      'id', f.rot || ':' || f.opprinnelig,
      'dato', f.dato,
      'sluttdato', f.dato + (f.dager - 1),
      'fra', f.fra_min,
      'til', f.til_min,
      'tittel', f.tittel,
      'beskrivelse', f.beskrivelse,
      'kategori', personal.kategori_json(f.kategori_id),
      'gjentas', f.gjentas,
      'endret', f.endret,
      'omfang', omfang
    ) || case when alle or f.eier = ident then jsonb_build_object('kan_endre', true, 'serie', f.serie_id, 'opprinnelig', f.opprinnelig,
           'revisjon', (select r.revisjon from personal.aktivitetsrotter r where r.rot = f.rot))
         else '{"kan_endre": false}'::jsonb end
      order by f.dato, f.fra_min nulls first, f.tittel, f.rot, f.opprinnelig)
    from f
    where f.aktiv and personal.angaar(f.malgruppe, m.id, f.stilling)
  ), '[]'::jsonb);
end;
$$;

create or replace function public.personal_aktivitetsserier(fagmiljo uuid, fra date, til date)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  meg constant uuid := (select auth.uid());
  r constant text := personal.krev_tilgang(personal_aktivitetsserier.fagmiljo, 'createActivity');
  alle constant boolean := personal.kan(r, 'manageActivities');
  ident constant uuid := personal.aktivitetsident(personal_aktivitetsserier.fagmiljo, meg);
begin
  perform intern.krev_funksjon('personal-aktiviteter', personal_aktivitetsserier.fagmiljo);
  perform personal.krev_tidsrom(personal_aktivitetsserier.fra, personal_aktivitetsserier.til);
  return jsonb_build_object(
    'fra', personal_aktivitetsserier.fra,
    'til', personal_aktivitetsserier.til,
    'i_dag', personal.i_dag(personal_aktivitetsserier.fagmiljo),
    'kan', jsonb_build_object('administrere_alle', alle, 'overfore', personal.kan(r, 'transferActivity')),
    'kategorier', personal.kategorier_json(personal_aktivitetsserier.fagmiljo),
    'serier', coalesce((
      select jsonb_agg(personal.aktivitetsserie_for(s) order by s.start, s.rot, coalesce(s.gyldig_fra, s.start), s.id)
      from personal.aktivitetsserier s
      where s.omfang_type = 'fagmiljo' and s.fagmiljo_id = personal_aktivitetsserier.fagmiljo
        and (alle or personal.eierident(s.eier, s.eier_som) = ident)
        -- Datoene raden regner ut, eller en forekomst flyttet inn i tidsrommet, også til før ankeret.
        and ((s.start <= personal_aktivitetsserier.til
            and coalesce(s.slutt, case when s.regel is null then s.start + (s.dager - 1) end, date '2099-12-31') >= personal_aktivitetsserier.fra)
          or exists (
            select 1 from personal.aktivitetsunntak u
            where u.serie_id = s.id and u.art = 'endret' and u.ny_dato <= personal_aktivitetsserier.til
              and u.ny_dato + (u.dager - 1) >= personal_aktivitetsserier.fra
          ))
    ), '[]'::jsonb)
  );
end;
$$;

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
  ) then
    raise exception 'Aktiviteten finnes ikke.' using errcode = 'P0002';
  end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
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

create or replace function public.personal_opprett_aktivitet(fagmiljo uuid, aktivitet jsonb)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  meg constant uuid := (select auth.uid());
  s personal.aktivitetsserier;
begin
  perform personal.krev_skrivetilgang(personal_opprett_aktivitet.fagmiljo, 'createActivity');
  perform intern.krev_funksjon('personal-aktiviteter', personal_opprett_aktivitet.fagmiljo);
  perform personal.krev_gyldig_aktivitet(personal_opprett_aktivitet.fagmiljo, personal_opprett_aktivitet.aktivitet,
    personal.i_dag(personal_opprett_aktivitet.fagmiljo));
  s.id := gen_random_uuid();
  s.rot := s.id;
  s.omfang_type := 'fagmiljo';
  s.fagmiljo_id := personal_opprett_aktivitet.fagmiljo;
  s.eier := meg;
  -- I et testmiljø: medarbeideren fra «Vis som», så eierskapet følger den og ikke bare kontoen.
  s.eier_som := personal.simulert_medarbeider(personal_opprett_aktivitet.fagmiljo, meg);
  s.opprettet_av := meg;
  s.opprettet_kl := now();
  s := personal.med_aktivitet(s, personal_opprett_aktivitet.fagmiljo, personal_opprett_aktivitet.aktivitet);
  insert into personal.aktivitetsserier select s.*;
  return personal.logg_aktivitet(personal_opprett_aktivitet.fagmiljo, s.rot, 'opprettet', null, s.start, null);
end;
$$;

create or replace function public.personal_endre_aktivitet(fagmiljo uuid, serie uuid, revisjon integer, omfang text, dato date, aktivitet jsonb)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  i_dag date;
  s personal.aktivitetsserier;
  vist personal.aktivitetsserier;
  ny personal.aktivitetsserier;
  m personal.aktivitetsserier;
  n personal.aktivitetsserier;
  seg personal.aktivitetsserier;
  senere personal.aktivitetsserier[];
  felt text[];
  slutt date;
  foer jsonb;
  d date;
  o date;
  fra date;
  start constant date := (personal_endre_aktivitet.aktivitet ->> 'start')::date;
  gammel text;
begin
  perform personal.krev_skrivetilgang(personal_endre_aktivitet.fagmiljo, 'createActivity');
  perform intern.krev_funksjon('personal-aktiviteter', personal_endre_aktivitet.fagmiljo);
  perform personal.krev_endringsomfang(personal_endre_aktivitet.omfang);
  s := personal.las_aktivitet(personal_endre_aktivitet.fagmiljo, personal_endre_aktivitet.serie, personal_endre_aktivitet.revisjon);
  i_dag := personal.i_dag(personal_endre_aktivitet.fagmiljo);
  gammel := (select k.nokkel from personal.aktivitetskategorier k where k.id = s.kategori_id);
  foer := personal.rot_json(s.rot, false);

  if s.regel is null then
    if personal_endre_aktivitet.omfang <> 'hele' and personal_endre_aktivitet.omfang <> 'bare_denne' then
      raise exception 'En enkelt aktivitet endres i sin helhet.' using errcode = '22023';
    end if;
    if s.start < i_dag then
      raise exception 'En aktivitet før i dag kan ikke endres.' using errcode = '22023';
    end if;
    perform personal.krev_gyldig_aktivitet(personal_endre_aktivitet.fagmiljo, personal_endre_aktivitet.aktivitet, i_dag, gammel);
    n := personal.med_aktivitet(s, personal_endre_aktivitet.fagmiljo, personal_endre_aktivitet.aktivitet);
    n.regel := case when s.opprinnelig is null then n.regel end;
    n := personal.lagre_aktivitet(n);
    d := least(s.start, n.start);

  elsif personal_endre_aktivitet.omfang = 'bare_denne' then
    d := personal.effektiv_dato(s, personal_endre_aktivitet.dato);
    if d is null then
      raise exception 'Forekomsten finnes ikke i serien.' using errcode = '22023';
    end if;
    if d < i_dag then
      raise exception 'En forekomst før i dag kan ikke endres.' using errcode = '22023';
    end if;
    perform personal.krev_gyldig_aktivitet(personal_endre_aktivitet.fagmiljo, personal_endre_aktivitet.aktivitet - 'regel', i_dag, gammel);
    n := personal.med_aktivitet(s, personal_endre_aktivitet.fagmiljo, personal_endre_aktivitet.aktivitet);
    insert into personal.aktivitetsunntak as u (serie_id, dato, art, ny_dato, dager, fra_min, til_min, kategori_id, tittel, beskrivelse, malgruppe)
    values (s.id, personal_endre_aktivitet.dato, 'endret', n.start, n.dager, n.fra_min, n.til_min, n.kategori_id, n.tittel, n.beskrivelse, n.malgruppe)
    on conflict on constraint aktivitetsunntak_pkey do update
    set art = excluded.art, ny_dato = excluded.ny_dato, dager = excluded.dager, fra_min = excluded.fra_min, til_min = excluded.til_min,
      kategori_id = excluded.kategori_id, tittel = excluded.tittel, beskrivelse = excluded.beskrivelse, malgruppe = excluded.malgruppe;
    d := least(d, n.start);

  else
    -- Forekomsten som ble åpnet, slik den ble vist, og omfanget etter datoen
    -- den faktisk har («denne og alle fremtidige») eller fra i dag («hele»).
    o := coalesce(personal_endre_aktivitet.dato, personal.forste_aktivitetsdato(s, i_dag));
    vist := personal.forekomst(s, o);
    if vist.id is null then
      raise exception 'Forekomsten finnes ikke i serien.' using errcode = '22023';
    end if;
    if vist.start < i_dag then
      raise exception 'En forekomst før i dag kan ikke endres.' using errcode = '22023';
    end if;
    perform personal.krev_gyldig_aktivitet(personal_endre_aktivitet.fagmiljo, personal_endre_aktivitet.aktivitet, i_dag, gammel);
    fra := case when personal_endre_aktivitet.omfang = 'fremtidige' then vist.start else i_dag end;
    ny := personal.med_aktivitet(s, personal_endre_aktivitet.fagmiljo, personal_endre_aktivitet.aktivitet);
    felt := personal.endrede_felt(vist, ny);
    m := personal.segment_fra(s, fra);
    d := least(fra, start);
    if ny.regel is not distinct from s.regel and start = vist.start then
      -- Bare det som er endret: hver del fra datoen beholder sin regel, sitt
      -- anker og sin eier, og forekomstene som er flyttet eller står for seg
      -- selv, sin dato.
      if m.id is not null and cardinality(felt) > 0 then
        senere := array(select personal.senere_segmenter(m));
        n := personal.del_aktivitet(m, fra);
        perform personal.lagre_aktivitet(personal.med_felt(n, ny, felt));
        foreach seg in array senere loop
          perform personal.lagre_aktivitet(personal.med_felt(seg, ny, felt));
        end loop;
      end if;
      perform personal.endre_forekomster(s, fra, ny, felt);
    else
      if m.id is null then
        raise exception 'Serien har ingen forekomster å gi en ny gjentakelse eller dato. Lag en ny aktivitet.' using errcode = '22023';
      end if;
      senere := array(select personal.senere_segmenter(m));
      -- Eieridentiteten, ikke bare kontoen: den samme kontoen med og uten en medarbeider fra «Vis som» er to eiere.
      if exists (select 1 from unnest(senere) z where personal.eierident(z.eier, z.eier_som) is distinct from personal.eierident(m.eier, m.eier_som)) then
        raise exception 'Gjentakelsen og datoen kan ikke endres over et bytte av eier. Endre teksten og tiden, eller endre fra datoen den nye eieren begynner.' using errcode = '22023';
      end if;
      -- Forekomsten som ble åpnet, erstattes av den nye serien: står den i
      -- delen før (flyttet over datoen), slettes den; ellers følger den den
      -- nye regelen.
      if o < fra then
        update personal.aktivitetsunntak x
        set art = 'slettet', ny_dato = null, dager = null, fra_min = null, til_min = null, kategori_id = null, tittel = null, beskrivelse = null, malgruppe = null
        where x.serie_id = s.id and x.dato = o and x.art = 'endret';
      else
        delete from personal.aktivitetsunntak x where x.serie_id = s.id and x.dato = o and x.art = 'endret';
      end if;
      -- En forekomst flyttet fra datoen eller senere til før den står for seg selv.
      perform personal.los_forekomst(f.serie, f.dato, (f.serie).eier) from personal.flyttet_over(s, fra) f where not f.etter;
      n := personal.del_aktivitet((select x from personal.aktivitetsserier x where x.id = m.id), fra);
      if start < greatest(coalesce(n.gyldig_fra, i_dag), i_dag) then
        raise exception 'Datoen må være fra og med %.', to_char(greatest(coalesce(n.gyldig_fra, i_dag), i_dag), 'DD.MM.YYYY') using errcode = '22023';
      end if;
      -- De senere delene går inn i den nye (samme eier); unntakene som
      -- fortsatt er forekomster, og identitetene som er brukt, står. Slutten
      -- roten har fått (en sletting fra en dato), står.
      slutt := coalesce((select z.slutt from unnest(senere) z order by coalesce(z.gyldig_fra, z.start) desc limit 1), case when cardinality(senere) = 0 then n.slutt end);
      n := personal.med_aktivitet(n, personal_endre_aktivitet.fagmiljo, personal_endre_aktivitet.aktivitet);
      n.gyldig_fra := null;
      n.slutt := case when n.regel is not null then slutt end;
      if n.slutt < n.start then
        raise exception 'Datoen er etter seriens slutt (%).', to_char(n.slutt, 'DD.MM.YYYY') using errcode = '22023';
      end if;
      n := personal.lagre_aktivitet(n);
      update personal.aktivitetsunntak u set serie_id = n.id
      where u.serie_id = any (array(select z.id from unnest(senere) z))
        and (u.art = 'utlost' or (n.regel is not null and personal.er_aktivitetsdato(n, u.dato)));
      delete from personal.aktivitetsserier z where z.id = any (array(select w.id from unnest(senere) w));
      perform personal.endre_forekomster(n, fra, ny, felt);
    end if;
  end if;

  return personal.logg_aktivitet(personal_endre_aktivitet.fagmiljo, s.rot, 'endret', personal_endre_aktivitet.omfang, d, foer);
end;
$$;

create or replace function personal.lagre_aktivitet(n personal.aktivitetsserier)
returns personal.aktivitetsserier
language plpgsql
security definer
set search_path = ''
as $$
declare
  ut personal.aktivitetsserier;
begin
  delete from personal.aktivitetsunntak u
  where u.serie_id = n.id and u.art <> 'utlost' and (n.regel is null or not personal.er_aktivitetsdato(n, u.dato));
  update personal.aktivitetsserier x
  set kategori_id = n.kategori_id, tittel = n.tittel, beskrivelse = n.beskrivelse, start = n.start,
    gyldig_fra = n.gyldig_fra, slutt = n.slutt, dager = n.dager, fra_min = n.fra_min, til_min = n.til_min,
    regel = n.regel, malgruppe = n.malgruppe, eier = n.eier, eier_som = n.eier_som, endret_av = n.endret_av, endret_kl = n.endret_kl
  where x.id = n.id
  returning * into ut;
  return ut;
end;
$$;

create or replace function public.personal_overfor_aktivitet(fagmiljo uuid, serie uuid, revisjon integer, fra date, ny_eier uuid)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  i_dag date;
  s personal.aktivitetsserier;
  m personal.aktivitetsserier;
  n personal.aktivitetsserier;
  seg personal.aktivitetsserier;
  f record;
  foer jsonb;
  d date;
begin
  perform personal.krev_skrivetilgang(personal_overfor_aktivitet.fagmiljo, 'transferActivity');
  perform intern.krev_funksjon('personal-aktiviteter', personal_overfor_aktivitet.fagmiljo);
  s := personal.las_aktivitet(personal_overfor_aktivitet.fagmiljo, personal_overfor_aktivitet.serie, personal_overfor_aktivitet.revisjon);
  i_dag := personal.i_dag(personal_overfor_aktivitet.fagmiljo);
  if personal_overfor_aktivitet.fra is null or personal_overfor_aktivitet.fra < i_dag then
    raise exception 'Eierskapet kan overføres fra i dag eller senere.' using errcode = '22023';
  end if;
  if personal_overfor_aktivitet.ny_eier is null
     or not intern.er_eget_medlem_i(personal_overfor_aktivitet.fagmiljo, personal_overfor_aktivitet.ny_eier)
     or personal.rolle(personal_overfor_aktivitet.fagmiljo, personal_overfor_aktivitet.ny_eier) is null
     or not intern.funksjon_tilgjengelig('personal-aktiviteter', personal_overfor_aktivitet.fagmiljo, personal_overfor_aktivitet.ny_eier) then
    raise exception 'Den nye eieren må være et aktivt medlem med aktivitetene i fagmiljøet.' using errcode = '22023';
  end if;
  foer := personal.rot_json(s.rot, false);
  if s.regel is null then
    if s.start < personal_overfor_aktivitet.fra then
      raise exception 'Aktiviteten er før datoen og kan ikke overføres.' using errcode = '22023';
    end if;
    -- Etter eieridentiteten: kontoen «som» en medarbeider er en annen eier enn kontoen alene.
    if personal_overfor_aktivitet.ny_eier is not distinct from personal.eierident(s.eier, s.eier_som) then
      raise exception 'Aktiviteten har alt den eieren.' using errcode = '22023';
    end if;
    n := s;
    d := s.start;
  else
    d := personal_overfor_aktivitet.fra;
    m := personal.segment_fra(s, d);
    -- Forekomstene fra datoen som ikke alt har den nye eieren: delene fra
    -- delen med datoen, radene som står for seg selv, og de som er flyttet
    -- fra før datoen.
    if not exists (
      select 1 from personal.aktivitetsserier y
      where y.rot = s.rot and personal.eierident(y.eier, y.eier_som) is distinct from personal_overfor_aktivitet.ny_eier
        and ((y.opprinnelig is null and m.id is not null and coalesce(y.gyldig_fra, y.start) >= coalesce(m.gyldig_fra, m.start))
          or (y.opprinnelig is not null and y.start >= d))
    ) and not exists (
      select 1 from personal.flyttet_over(s, d) fo where fo.etter and personal.eierident((fo.serie).eier, (fo.serie).eier_som) is distinct from personal_overfor_aktivitet.ny_eier
    ) then
      raise exception '%', case when m.id is null and not exists (select 1 from personal.flyttet_over(s, d) fo where fo.etter)
          and not exists (select 1 from personal.aktivitetsserier y where y.rot = s.rot and y.opprinnelig is not null and y.start >= d)
        then 'Serien har ingen forekomster fra datoen.' else 'Aktiviteten har alt den eieren.' end using errcode = '22023';
    end if;
    -- Den faktiske datoen avgjør eieren til en flyttet forekomst.
    for f in select * from personal.flyttet_over(s, d) loop
      perform personal.los_forekomst(f.serie, f.dato, case when f.etter then personal_overfor_aktivitet.ny_eier else (f.serie).eier end);
    end loop;
    update personal.aktivitetsserier x
    set eier = personal_overfor_aktivitet.ny_eier, eier_som = null, endret_av = (select auth.uid()), endret_kl = now()
    where x.rot = s.rot and x.opprinnelig is not null and x.start >= d;
    if m.id is not null then
      for seg in select * from personal.senere_segmenter(m) loop
        seg.eier := personal_overfor_aktivitet.ny_eier;
        seg.eier_som := null;
        seg.endret_av := (select auth.uid());
        seg.endret_kl := now();
        perform personal.lagre_aktivitet(seg);
      end loop;
      n := personal.del_aktivitet((select x from personal.aktivitetsserier x where x.id = m.id), d);
    end if;
  end if;
  if n.id is not null then
    n.eier := personal_overfor_aktivitet.ny_eier;
    n.eier_som := null;
    n.endret_av := (select auth.uid());
    n.endret_kl := now();
    n := personal.lagre_aktivitet(n);
  end if;
  return personal.logg_aktivitet(personal_overfor_aktivitet.fagmiljo, s.rot, 'overfort', case when s.regel is null then null else 'fremtidige' end, d, foer);
end;
$$;

create or replace function personal.radinnhold(e jsonb)
returns jsonb
language sql
immutable
set search_path = ''
as $$
  select case when e is null then null else
    (e - array['revisjon', 'endret_kl', 'grense']) || jsonb_build_object(
      'kategori', e -> 'kategori' ->> 'nokkel',
      -- Et objekt `{id, som?}`, eller JSON null (ingen eier, kontoen er slettet).
      'eier', case when jsonb_typeof(e -> 'eier') = 'object' then (e -> 'eier') - 'navn' end,
      'opprettet_av', e -> 'opprettet_av' ->> 'id',
      'unntak', coalesce((
        select jsonb_agg(u || jsonb_build_object('kategori', u -> 'kategori' ->> 'nokkel') order by u ->> 'dato')
        from jsonb_array_elements(coalesce(e -> 'unntak', '[]'::jsonb)) u), '[]'::jsonb))
  end
$$;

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
  a jsonb;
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
  rader := array(
    select x.id from (
      select v ->> 'id' as id from jsonb_array_elements(coalesce(l.foer, '[]'::jsonb)) v
      union
      select v ->> 'id' from jsonb_array_elements(coalesce(l.etter, '[]'::jsonb)) v
    ) x
    where personal.radinnhold(personal.rad_i(l.foer, x.id)) is distinct from personal.radinnhold(personal.rad_i(l.etter, x.id))
    order by x.id
  );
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
  if l.dato is null or l.dato < personal.i_dag(personal_angre_aktivitet.fagmiljo) then
    raise exception 'Endringen gjaldt en dato før i dag og kan ikke angres.' using errcode = '22023';
  end if;
  delete from personal.aktivitetsserier y where y.id = any (rader::uuid[]);
  foreach r in array rader loop
    a := personal.rad_i(l.foer, r);
    continue when a is null;
    insert into personal.aktivitetsserier (id, rot, omfang_type, fagmiljo_id, kategori_id, tittel, beskrivelse, start, gyldig_fra, slutt,
      dager, fra_min, til_min, regel, malgruppe, eier, eier_som, opprettet_av, opprettet_kl, endret_av, endret_kl, opprinnelig)
    values (r::uuid, l.rot, 'fagmiljo', personal_angre_aktivitet.fagmiljo,
      personal.kategori_id(personal_angre_aktivitet.fagmiljo, a -> 'kategori' ->> 'nokkel'), a ->> 'tittel', a ->> 'beskrivelse',
      (a ->> 'start')::date, (a ->> 'gyldig_fra')::date, (a ->> 'slutt')::date, (a ->> 'dager')::smallint, (a ->> 'fra')::smallint, (a ->> 'til')::smallint,
      case when jsonb_typeof(a -> 'regel') = 'object' then a -> 'regel' end, a -> 'malgruppe',
      (a -> 'eier' ->> 'id')::uuid, (a -> 'eier' ->> 'som')::uuid, (a -> 'opprettet_av' ->> 'id')::uuid, coalesce((a ->> 'opprettet_kl')::timestamptz, now()),
      meg, now(), (a ->> 'opprinnelig')::date);
    insert into personal.aktivitetsunntak (serie_id, dato, art, ny_dato, dager, fra_min, til_min, kategori_id, tittel, beskrivelse, malgruppe)
    select r::uuid, (u ->> 'dato')::date, u ->> 'art', (u ->> 'ny_dato')::date, (u ->> 'dager')::smallint, (u ->> 'fra')::smallint, (u ->> 'til')::smallint,
      case when jsonb_typeof(u -> 'kategori') = 'object' then personal.kategori_id(personal_angre_aktivitet.fagmiljo, u -> 'kategori' ->> 'nokkel') end,
      u ->> 'tittel', u ->> 'beskrivelse', case when jsonb_typeof(u -> 'malgruppe') = 'object' then u -> 'malgruppe' end
    from jsonb_array_elements(coalesce(a -> 'unntak', '[]'::jsonb)) u;
  end loop;
  begin
    return personal.logg_aktivitet(personal_angre_aktivitet.fagmiljo, l.rot, 'angret', l.omfang, l.dato, naa);
  exception when sqlstate '23514' or sqlstate '22023' then
    -- Andre deler av serien er endret siden på en måte som ikke går sammen med angringen.
    raise exception 'Aktiviteten er endret siden. Den er hentet på nytt.' using errcode = 'PT409';
  end;
end;
$$;

