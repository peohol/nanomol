-- Personalkalenderen P6: påminnelser om egne vakter og oppgaver, og varsel ved
-- endring i egen publisert plan (#640, docs/personal.md §8.9,
-- docs/personal-database.md, «Påminnelser og endringsvarsel»). Bygger på de
-- felles varslene på enheten (#600, docs/enhetsvarsler.md).
--
-- 1. **To formål** i `intern.enhetsvarselformal`, begge bundet til funksjonen
--    `personal` og av som standard: `kalender` (påminnelsene, A-NY-11) og
--    `kalenderendring` (varsel ved endring i egen publisert plan, B10).
-- 2. **Påminnelsesvalgene** (`personal.paaminnelser`): per bruker, fagmiljø og
--    oppgavetype (statusene med `highlighted` i oppsettet, som vaktene og
--    Referent), hvor mange dager før og klokkeslettet i fagmiljøets tidssone.
--    Høyst tre per oppgavetype. Lest og lagret av den enkelte selv
--    (`public.personal_paaminnelser`, `public.personal_lagre_paaminnelser`),
--    med versjonen lagringen bygger på, så en eldre liste aldri skriver over
--    en nyere (`PT409`).
-- 3. **Planleggingen.** Bare den operative kalenderen (`personal.oppforinger`)
--    gir påminnelser, og der står bare det som er publisert: en fordelt vakt
--    etter publisert omfang hører til kladden (P4a), og kladden
--    (`personal.kladdceller`) leses aldri her (K-VAR-2, K-KLA-1). Når en
--    registrering endres, samles cellen i en kø for transaksjonen, og ved
--    slutten planlegges påminnelsene for hver mottaker og dag på nytt
--    (`intern.erstatt_enhetsvarsler`), sortert, så samtidige endringer aldri
--    låser hverandre. Om mottakeren har valgt påminnelser, avgjøres under
--    låsen for mottakerens valg, så en første påminnelse som lagres samtidig,
--    aldri hopper over en ny vakt. Varslene åpner kalenderen i sitt eget
--    fagmiljø (adressen har fagmiljøets ID). En endring eller et bytte avlyser det gamle og planlegger
--    det nye (K-VAR-1). Nye valg, et nytt oppsett, «Vis som» og innholdet på
--    låseskjermen planlegger alt for brukeren eller fagmiljøet på nytt.
-- 4. **Kontrollen rett før utsending** (`personal.varselkontroll`): at
--    registreringen fortsatt er mottakerens, med den samme oppgaven, at dagen
--    ikke er passert, og at valget fortsatt står. Infrastrukturen kontrollerer
--    medlemskapet i fagmiljøet, funksjonen, valget for formålet og enheten
--    (utlogging), så alt stopper ved utlogging, sperring og opphørt
--    medlemskap (K-VAR-3).
-- 5. **Endringsvarselet** går når en annen enn mottakeren endrer en av
--    mottakerens vakter eller oppgaver fra i dag (status eller tid), også ved
--    publisering og tilbaketrekking. Et fritak, en merknad eller en lås alene
--    gir ikke varsel. Det er ett varsel per mottaker og fagmiljø, to minutter
--    etter den siste endringen, så en serie endringer gir ett varsel.
-- 6. **Låseskjermen** (B7, §3.4): teksten er nøytral og viser aldri noen
--    oppgave, dag, kollega, fravær, merknad eller fritak. Egen oppgave og dag
--    («Vakt 1 i morgen») vises bare i fagmiljøer der det er ført inn i
--    `personal.varselinnhold`, som bare en migrasjon gjør, etter avklaringen
--    i §3.4. Endringsvarselet er alltid nøytralt.
--
-- Ingen personalopplysninger: tabellene er tomme, og varslene har bare
-- statusens ID, datoen og valget i `data`.
--
-- Tilbakeføring: en ny migrasjon som sletter formålene `kalender` og
-- `kalenderendring` (valgene og de planlagte varslene følger med), fjerner
-- utløserne `*_varsler*` og `oppsett_paaminnelser`, `vis_som_paaminnelser`, og
-- de nye tabellene og funksjonene.

-- --- Oppgavene, tidspunktene og tekstene -------------------------------------------

-- En oppgave påminnelsene kan gjelde: en aktiv status med `highlighted` i
-- reglene (`reminderTasks` i reminders.ts).
create function personal.er_oppgave(regler jsonb, status text)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select coalesce((s -> 'highlighted') = 'true'::jsonb and (s -> 'active') = 'true'::jsonb, false)
  from (select personal.statusdef(regler, status) as s) x
$$;

revoke all on function personal.er_oppgave(jsonb, text) from public, anon, authenticated, service_role;

-- Oppgavene i det gjeldende oppsettet, i oppsettets rekkefølge:
-- `[{status, navn, ikon, tone}]`.
create function personal.oppgaver_json(fagmiljo uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(jsonb_agg(jsonb_build_object('status', s ->> 'id', 'navn', s ->> 'name', 'ikon', s ->> 'icon', 'tone', s ->> 'tone') order by n), '[]'::jsonb)
  from personal.gjeldende_oppsett(oppgaver_json.fagmiljo) o, jsonb_array_elements(o.regler -> 'statuses') with ordinality e (s, n)
  where personal.er_oppgave(o.regler, s ->> 'id')
$$;

revoke all on function personal.oppgaver_json(uuid) from public, anon, authenticated, service_role;

-- Grensene, som `REMINDER_LIMITS` i reminders.ts.
create function personal.paaminnelsesgrenser()
returns jsonb
language sql
immutable
set search_path = ''
as $$ select '{"perTask": 3, "maxDaysBefore": 7}'::jsonb $$;

revoke all on function personal.paaminnelsesgrenser() from public, anon, authenticated, service_role;

-- Feilene i en liste med påminnelser `[{status, dager, kl}]`, med de samme
-- meldingene som `reminderErrors` i reminders.ts (en test holder dem like).
-- `oppgaver` er statusene påminnelsene kan gjelde.
create function personal.paaminnelsesfeil(liste jsonb, oppgaver text[])
returns text[]
language plpgsql
immutable
set search_path = ''
as $$
declare
  g constant jsonb := personal.paaminnelsesgrenser();
  feil text[] := '{}';
  p jsonb;
  sett text[] := '{}';
  nokkel text;
begin
  if jsonb_typeof(liste) is distinct from 'array' then
    return array['Påminnelsene må være en liste.'];
  end if;
  for p in select * from jsonb_array_elements(liste) loop
    if jsonb_typeof(p) is distinct from 'object'
       or exists (select 1 from jsonb_object_keys(p) k where k not in ('status', 'dager', 'kl'))
       or jsonb_typeof(p -> 'status') is distinct from 'string'
       or jsonb_typeof(p -> 'dager') is distinct from 'number'
       or jsonb_typeof(p -> 'kl') is distinct from 'string' then
      feil := array_append(feil, 'En påminnelse har feil form.');
      continue;
    end if;
    if not (p ->> 'status' = any (oppgaver)) then
      feil := array_append(feil, 'Påminnelser kan bare gjelde vaktene og oppgavene i kalenderen.');
    end if;
    if (p ->> 'dager') !~ '^[0-9]+$' or (p ->> 'dager')::numeric > (g ->> 'maxDaysBefore')::numeric then
      feil := array_append(feil, format('Dagene før må være et helt tall fra 0 til %s.', g ->> 'maxDaysBefore'));
    end if;
    if (p ->> 'kl') !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' then
      feil := array_append(feil, 'Klokkeslettet må være på formen tt:mm.');
    end if;
    nokkel := concat_ws('|', p ->> 'status', p ->> 'dager', p ->> 'kl');
    if nokkel = any (sett) then
      feil := array_append(feil, 'To påminnelser er like.');
    end if;
    sett := array_append(sett, nokkel);
  end loop;
  if exists (
    select 1 from jsonb_array_elements(liste) e
    where jsonb_typeof(e) = 'object'
    group by e ->> 'status' having count(*) > (g ->> 'perTask')::integer
  ) then
    feil := array_append(feil, format('Høyst %s påminnelser per oppgave.', g ->> 'perTask'));
  end if;
  -- Hver melding én gang, i rekkefølgen den først kom.
  return array(select u.f from unnest(feil) with ordinality u (f, n) group by u.f order by min(u.n));
end;
$$;

revoke all on function personal.paaminnelsesfeil(jsonb, text[]) from public, anon, authenticated, service_role;

-- Adressen til en dag i kalenderen, og til «Mine vakter», i fagmiljøet
-- varselet gjelder (`kalenderadresse` i src/domain/rute.ts): et varsel om
-- fagmiljø A åpner aldri kalenderen i fagmiljø B, også når brukeren arbeider
-- i B. Appen tilbyr byttet til A bare når brukeren fortsatt kan velge A og har
-- kalenderen der; ellers er adressen ukjent (K-SKJ-2).
create function personal.dagsti(fagmiljo uuid, dato date)
returns text
language sql
immutable
set search_path = ''
as $$ select '#/kalender/dag/' || to_char(dato, 'YYYY-MM-DD') || '/' || fagmiljo $$;

create function personal.mine_vakter_sti(fagmiljo uuid)
returns text
language sql
immutable
set search_path = ''
as $$ select '#/kalender/mine/' || fagmiljo $$;

revoke all on function personal.dagsti(uuid, date) from public, anon, authenticated, service_role;
revoke all on function personal.mine_vakter_sti(uuid) from public, anon, authenticated, service_role;

-- Dagen sett fra påminnelsen: «i dag», «i morgen» eller «torsdag 3. desember».
create function personal.dagfrase(dato date, dager integer)
returns text
language sql
immutable
set search_path = ''
as $$
  select case dagfrase.dager
    when 0 then 'i dag'
    when 1 then 'i morgen'
    else (array['mandag', 'tirsdag', 'onsdag', 'torsdag', 'fredag', 'lørdag', 'søndag'])[extract(isodow from dato)::integer]
      || ' ' || extract(day from dato)::integer || '. '
      || (array['januar', 'februar', 'mars', 'april', 'mai', 'juni', 'juli', 'august', 'september', 'oktober', 'november', 'desember'])[extract(month from dato)::integer]
  end
$$;

revoke all on function personal.dagfrase(date, integer) from public, anon, authenticated, service_role;

-- Hva varslene kan vise på låseskjermen (B7, docs/personal.md §3.4 og §8.13).
-- Uten rad: ingenting om oppgaven eller dagen. En rad med `oppgave_og_dag`
-- føres inn av en migrasjon først når avklaringen med ansvarlig virksomhet
-- tillater det for fagmiljøet; nettleseren har ingen vei hit.
create table personal.varselinnhold (
  fagmiljo_id uuid primary key references public.fagmiljoer (id),
  oppgave_og_dag boolean not null,
  grunnlag text not null,
  endret_kl timestamptz not null default now(),
  constraint varselinnhold_grunnlag check (char_length(btrim(grunnlag)) between 10 and 500)
);

alter table personal.varselinnhold enable row level security;
revoke all on personal.varselinnhold from public, anon, authenticated, service_role;

comment on table personal.varselinnhold is
  'Om påminnelsene kan vise egen oppgave og dag på låseskjermen (B7), per fagmiljø, etter avklaringen i docs/personal.md §3.4. Bare migrasjoner.';

create function personal.viser_oppgave(fagmiljo uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce((select v.oppgave_og_dag from personal.varselinnhold v where v.fagmiljo_id = viser_oppgave.fagmiljo), false)
$$;

revoke all on function personal.viser_oppgave(uuid) from public, anon, authenticated, service_role;

-- --- Valgene --------------------------------------------------------------------

-- Påminnelsene den enkelte har valgt: oppgavetypen, hvor mange dager før og
-- klokkeslettet i fagmiljøets tidssone. Brukerens egne; fjernes med kontoen.
create table personal.paaminnelser (
  fagmiljo_id uuid not null references public.fagmiljoer (id),
  bruker_id uuid not null references public.profiles (id) on delete cascade,
  status_id text not null,
  dager_foer smallint not null,
  kl time not null,
  primary key (fagmiljo_id, bruker_id, status_id, dager_foer, kl),
  constraint paaminnelser_status_form check (status_id ~ '^[a-z0-9]+(-[a-z0-9]+)*$' and char_length(status_id) <= 40),
  constraint paaminnelser_dager check (dager_foer between 0 and 7),
  constraint paaminnelser_kl check (date_trunc('minute', kl) = kl)
);

alter table personal.paaminnelser enable row level security;
revoke all on personal.paaminnelser from public, anon, authenticated, service_role;

comment on table personal.paaminnelser is
  'Påminnelsene den enkelte har valgt i personalkalenderen: oppgavetype, dager før og klokkeslett (docs/personal-database.md, «Påminnelser og endringsvarsel»).';

-- Valgene som `[{status, dager, kl}]`, i fast rekkefølge.
create function personal.paaminnelser_json(fagmiljo uuid, bruker uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(jsonb_agg(jsonb_build_object('status', p.status_id, 'dager', p.dager_foer, 'kl', to_char(p.kl, 'HH24:MI'))
    order by p.status_id, p.dager_foer desc, p.kl), '[]'::jsonb)
  from personal.paaminnelser p
  where p.fagmiljo_id = paaminnelser_json.fagmiljo and p.bruker_id = paaminnelser_json.bruker
$$;

revoke all on function personal.paaminnelser_json(uuid, uuid) from public, anon, authenticated, service_role;

-- --- Mottakerne og låsen ------------------------------------------------------------

-- Brukerne som er medarbeideren i kalenderen (`personal.meg`): kontoen i
-- ordinær drift, i et testmiljø dem som har valgt den syntetiske medarbeideren
-- med «Vis som».
create function personal.varselmottakere(fagmiljo uuid, medarbeider uuid)
returns setof uuid
language sql
stable
security definer
set search_path = ''
as $$
  select x.b from (
    select m.bruker_id as b from personal.medarbeidere m
    where m.id = varselmottakere.medarbeider and m.fagmiljo_id = varselmottakere.fagmiljo and m.bruker_id is not null
    union
    select v.bruker_id from personal.vis_som v
    where v.fagmiljo_id = varselmottakere.fagmiljo and v.medarbeider_id = varselmottakere.medarbeider
  ) x
  where personal.meg(varselmottakere.fagmiljo, x.b) = varselmottakere.medarbeider
  order by x.b
$$;

revoke all on function personal.varselmottakere(uuid, uuid) from public, anon, authenticated, service_role;

-- Låsen for én mottakers påminnelser i fagmiljøet. Planleggingen av enkelte
-- dager tar den delt (mange samtidig, ingen dag to ganger, siden dagen er
-- låst); planleggingen av alt for mottakeren tar den eksklusivt og leser
-- kalenderen etterpå, så den aldri planlegger etter en kalender som endres
-- imens. Tas alltid i sortert rekkefølge.
create function personal.las_paaminnelser(fagmiljo uuid, bruker uuid, eksklusiv boolean)
returns void
language plpgsql
set search_path = ''
as $$
begin
  if las_paaminnelser.eksklusiv then
    perform pg_advisory_xact_lock(hashtextextended('personal.paaminnelser:' || las_paaminnelser.fagmiljo || ':' || las_paaminnelser.bruker, 0));
  else
    perform pg_advisory_xact_lock_shared(hashtextextended('personal.paaminnelser:' || las_paaminnelser.fagmiljo || ':' || las_paaminnelser.bruker, 0));
  end if;
end;
$$;

revoke all on function personal.las_paaminnelser(uuid, uuid, boolean) from public, anon, authenticated, service_role;

-- --- Påminnelsene som varsler ----------------------------------------------------------

-- Nøklene: `p:<fagmiljø>:<bruker>:<dato>:<dager>:<ttmm>`. Prefikset uten dato
-- samler alt for mottakeren i fagmiljøet, med dato alt for én dag.
create function personal.paaminnelsesprefiks(fagmiljo uuid, bruker uuid, dato date default null)
returns text
language sql
immutable
set search_path = ''
as $$
  select 'p:' || fagmiljo || ':' || bruker || ':' || coalesce(to_char(dato, 'YYYY-MM-DD') || ':', '')
$$;

revoke all on function personal.paaminnelsesprefiks(uuid, uuid, date) from public, anon, authenticated, service_role;

-- Påminnelsene mottakeren skal ha i fagmiljøet, fra i dag (eller bare `dato`),
-- i formen til `intern.planlegg_enhetsvarsler`: én per egen registrering med en
-- oppgave og hvert valg for den oppgaven. Tidspunktet er dagen minus `dager`
-- med klokkeslettet i fagmiljøets tidssone, også ved sommertid. Et tidspunkt
-- som ikke finnes den natten klokken stilles frem, blir det samme klokkeslettet
-- etter overgangen (Postgres). Infrastrukturen planlegger ikke det som har
-- passert fristen.
create function personal.paaminnelsesvarsler(fagmiljo uuid, bruker uuid, dato date default null)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'bruker', paaminnelsesvarsler.bruker,
    'fagmiljo', paaminnelsesvarsler.fagmiljo,
    'nokkel', personal.paaminnelsesprefiks(paaminnelsesvarsler.fagmiljo, paaminnelsesvarsler.bruker, o.dato) || p.dager_foer || ':' || to_char(p.kl, 'HH24MI'),
    'tittel', case when vis.oppgave
      then (personal.statusdef(r.regler, o.status_id) ->> 'name') || ' ' || personal.dagfrase(o.dato, p.dager_foer)
      else 'Påminnelse fra kalenderen' end,
    'tekst', case when vis.oppgave
      then 'Påminnelse fra kalenderen.'
      else 'Du har en vakt eller oppgave i kalenderen. Trykk for å se den.' end,
    'sti', personal.dagsti(paaminnelsesvarsler.fagmiljo, o.dato),
    'kl', ((o.dato - p.dager_foer) + p.kl) at time zone g.tidssone,
    'data', jsonb_build_object('medarbeider', o.medarbeider_id, 'dato', o.dato, 'status', o.status_id, 'dager', p.dager_foer, 'kl', to_char(p.kl, 'HH24:MI'))
  ) order by o.dato, p.dager_foer desc, p.kl), '[]'::jsonb)
  from personal.gjeldende_oppsett(paaminnelsesvarsler.fagmiljo) g
  cross join (select personal.viser_oppgave(paaminnelsesvarsler.fagmiljo) as oppgave) vis
  cross join (select personal.meg(paaminnelsesvarsler.fagmiljo, paaminnelsesvarsler.bruker) as id) meg
  join personal.oppforinger o
    on o.fagmiljo_id = paaminnelsesvarsler.fagmiljo and o.medarbeider_id = meg.id
  cross join lateral (select (personal.oppsett_for(o.fagmiljo_id, o.dato)).regler) r
  join personal.paaminnelser p
    on p.fagmiljo_id = o.fagmiljo_id and p.bruker_id = paaminnelsesvarsler.bruker and p.status_id = o.status_id
  where g.versjon is not null
    and o.dato >= personal.i_dag(paaminnelsesvarsler.fagmiljo)
    and (paaminnelsesvarsler.dato is null or o.dato = paaminnelsesvarsler.dato)
    and personal.er_oppgave(r.regler, o.status_id)
$$;

revoke all on function personal.paaminnelsesvarsler(uuid, uuid, date) from public, anon, authenticated, service_role;

-- Planlegger påminnelsene for mottakeren i fagmiljøet på nytt: alle fra i dag,
-- eller bare dagen. Det som ikke gjelder lenger, avlyses; det som er uendret,
-- røres ikke (`intern.erstatt_enhetsvarsler`).
create function personal.planlegg_paaminnelser(fagmiljo uuid, bruker uuid, dato date default null)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform personal.las_paaminnelser(planlegg_paaminnelser.fagmiljo, planlegg_paaminnelser.bruker, planlegg_paaminnelser.dato is null);
  perform intern.erstatt_enhetsvarsler(
    'kalender',
    personal.paaminnelsesprefiks(planlegg_paaminnelser.fagmiljo, planlegg_paaminnelser.bruker, planlegg_paaminnelser.dato),
    personal.paaminnelsesvarsler(planlegg_paaminnelser.fagmiljo, planlegg_paaminnelser.bruker, planlegg_paaminnelser.dato)
  );
end;
$$;

revoke all on function personal.planlegg_paaminnelser(uuid, uuid, date) from public, anon, authenticated, service_role;

-- Alt for alle i fagmiljøet som har valgt påminnelser, sortert. Når oppsettet
-- (statusene, tidssonen) eller innholdet på låseskjermen endres.
create function personal.planlegg_alle_paaminnelser(fagmiljo uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  b uuid;
begin
  -- Oppsettet er låst eksklusivt (en ny versjon eller nytt innhold på
  -- låseskjermen), og hver lagring av valgene tar den samme låsen delt før
  -- sin egen, så ingen første påminnelse er underveis når mottakerne leses.
  for b in
    select distinct p.bruker_id from personal.paaminnelser p where p.fagmiljo_id = planlegg_alle_paaminnelser.fagmiljo order by p.bruker_id
  loop
    perform personal.planlegg_paaminnelser(planlegg_alle_paaminnelser.fagmiljo, b);
  end loop;
end;
$$;

revoke all on function personal.planlegg_alle_paaminnelser(uuid) from public, anon, authenticated, service_role;

-- --- Endringsvarselet ------------------------------------------------------------------

-- Hvor lenge endringsvarselet venter etter den siste endringen, så en serie
-- endringer (en publisering, flere justeringer etter hverandre) gir ett.
create function personal.endringsvarsel_venting()
returns interval
language sql
immutable
set search_path = ''
as $$ select interval '2 minutes' $$;

revoke all on function personal.endringsvarsel_venting() from public, anon, authenticated, service_role;

-- Endringsvarselet til mottakeren, i formen til `intern.planlegg_enhetsvarsler`.
-- Nøytralt: det sier ikke hva som er endret, hvem som endret det eller når.
create function personal.endringsvarsel(fagmiljo uuid, bruker uuid, medarbeider uuid)
returns jsonb
language sql
stable
set search_path = ''
as $$
  select jsonb_build_object(
    'bruker', bruker,
    'fagmiljo', fagmiljo,
    'nokkel', 'e:' || fagmiljo,
    'tittel', 'Planen din er endret',
    'tekst', 'Vaktene eller oppgavene dine i kalenderen er endret. Trykk for å se dem.',
    'sti', personal.mine_vakter_sti(fagmiljo),
    'kl', now() + personal.endringsvarsel_venting(),
    'data', jsonb_build_object('medarbeider', medarbeider)
  )
$$;

revoke all on function personal.endringsvarsel(uuid, uuid, uuid) from public, anon, authenticated, service_role;

-- --- Kontrollen rett før utsending ----------------------------------------------------

-- Formålenes kontroll (`intern.enhetsvarsel_tillatt`): om grunnlaget for
-- varselet fortsatt gjelder. En påminnelse: registreringen er fortsatt
-- mottakerens, med den samme oppgaven, dagen er ikke passert, og valget står.
-- Et endringsvarsel: mottakeren er fortsatt medarbeideren. Begge: mottakeren
-- har fortsatt kalenderen i fagmiljøet. Alt annet stopper varselet.
create function personal.varselkontroll(bruker uuid, nokkel text, data jsonb, fagmiljo uuid)
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  medarbeider uuid := (data ->> 'medarbeider')::uuid;
  dag date;
begin
  if fagmiljo is null or medarbeider is null
     or not personal.kan(personal.rolle(fagmiljo, bruker), 'view')
     or personal.meg(fagmiljo, bruker) is distinct from medarbeider then
    return false;
  end if;
  if nokkel like 'e:%' then
    return nokkel = 'e:' || fagmiljo;
  end if;
  if nokkel not like 'p:%' then
    return false;
  end if;
  dag := (data ->> 'dato')::date;
  return dag >= personal.i_dag(fagmiljo)
    and personal.er_oppgave((personal.oppsett_for(fagmiljo, dag)).regler, data ->> 'status')
    and exists (
      select 1 from personal.oppforinger o
      where o.medarbeider_id = medarbeider and o.dato = dag and o.fagmiljo_id = fagmiljo and o.status_id = data ->> 'status'
    )
    and exists (
      select 1 from personal.paaminnelser p
      where p.fagmiljo_id = fagmiljo and p.bruker_id = bruker and p.status_id = data ->> 'status'
        and p.dager_foer = (data ->> 'dager')::smallint and p.kl = (data ->> 'kl')::time
    );
end;
$$;

revoke all on function personal.varselkontroll(uuid, text, jsonb, uuid) from public, anon, authenticated, service_role;

-- --- Formålene --------------------------------------------------------------------------

insert into intern.enhetsvarselformal (formal, funksjon, tilgang, kontroll, standard, frist, sti_monster, rekkefolge)
values
  ('kalender', 'personal', null, 'personal.varselkontroll(uuid, text, jsonb, uuid)'::regprocedure, false,
   interval '1 hour', '^#/kalender/dag/[0-9]{4}-[0-9]{2}-[0-9]{2}/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$', 30),
  ('kalenderendring', 'personal', null, 'personal.varselkontroll(uuid, text, jsonb, uuid)'::regprocedure, false,
   interval '6 hours', '^#/kalender/mine/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$', 31);

-- --- Køen for transaksjonen -------------------------------------------------------------

-- Cellene en transaksjon har endret, og om endringen gjelder en vakt eller
-- oppgave (status eller tid). Den tømmes ved slutten (og forsvinner med en
-- avbrutt transaksjon), som `personal.fritaksringer`.
create table personal.varselko (
  transaksjon xid8 not null default pg_current_xact_id(),
  fagmiljo_id uuid not null,
  medarbeider_id uuid not null,
  dato date not null,
  oppgave_endret boolean not null,
  aktor uuid,
  primary key (transaksjon, fagmiljo_id, medarbeider_id, dato)
);

alter table personal.varselko enable row level security;
revoke all on personal.varselko from public, anon, authenticated, service_role;

comment on table personal.varselko is
  'Cellene som venter på at påminnelsene og endringsvarselet planlegges når transaksjonen avsluttes (docs/personal-database.md). Tom utenfor en transaksjon.';

-- Ved slutten av transaksjonen: planlegg påminnelsene for hver mottaker og dag
-- som er endret, og endringsvarselet til mottakerne som har valgt det, i
-- sortert rekkefølge, og tøm køen. Den første utløsningen tar alt; de neste
-- finner ingenting. Påminnelser planlegges bare for dem som har valgt noen,
-- og det avgjøres etter at låsen for mottakeren er tatt (delt): en samtidig
-- lagring av valgene holder den eksklusivt til den er ferdig, så et første
-- valg som ikke er synlig ennå, aldri hopper over en ny vakt. Hver setning
-- etter låsen leser det som er lagret til da (read committed).
create function personal.varsler_ved_slutt()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  celler jsonb;
  r record;
begin
  with tatt as (
    delete from personal.varselko k where k.transaksjon = pg_current_xact_id()
    returning k.fagmiljo_id, k.medarbeider_id, k.dato, k.oppgave_endret, k.aktor
  )
  select jsonb_agg(to_jsonb(t)) into celler
  from tatt t
  where t.dato >= personal.i_dag(t.fagmiljo_id);
  if celler is null then
    return null;
  end if;

  for r in
    select k.fagmiljo_id, b.b, k.dato
    from jsonb_to_recordset(celler) k (fagmiljo_id uuid, medarbeider_id uuid, dato date, oppgave_endret boolean, aktor uuid)
    cross join lateral personal.varselmottakere(k.fagmiljo_id, k.medarbeider_id) b (b)
    group by k.fagmiljo_id, b.b, k.dato
    order by k.fagmiljo_id, b.b, k.dato
  loop
    perform personal.las_paaminnelser(r.fagmiljo_id, r.b, false);
    if exists (select 1 from personal.paaminnelser p where p.fagmiljo_id = r.fagmiljo_id and p.bruker_id = r.b) then
      perform personal.planlegg_paaminnelser(r.fagmiljo_id, r.b, r.dato);
    end if;
  end loop;

  for r in
    select k.fagmiljo_id, b.b, min(k.medarbeider_id::text)::uuid as medarbeider
    from jsonb_to_recordset(celler) k (fagmiljo_id uuid, medarbeider_id uuid, dato date, oppgave_endret boolean, aktor uuid)
    cross join lateral personal.varselmottakere(k.fagmiljo_id, k.medarbeider_id) b (b)
    where k.oppgave_endret and k.aktor is distinct from b.b and intern.enhetsvarselvalg_pa('kalenderendring', b.b)
    group by k.fagmiljo_id, b.b
    order by k.fagmiljo_id, b.b
  loop
    perform intern.planlegg_enhetsvarsler('kalenderendring', jsonb_build_array(personal.endringsvarsel(r.fagmiljo_id, r.b, r.medarbeider)));
  end loop;
  return null;
end;
$$;

revoke all on function personal.varsler_ved_slutt() from public, anon, authenticated, service_role;

create constraint trigger varselko_ved_slutt
after insert on personal.varselko
deferrable initially deferred
for each row execute function personal.varsler_ved_slutt();

-- Legger de endrede cellene i køen: `celler` er `[{fagmiljo_id, medarbeider_id,
-- dato, foer, etter}]` med statusen før og etter (tom for en ny eller fjernet
-- registrering).
create function personal.koe_celler(celler jsonb)
returns void
language sql
security definer
set search_path = ''
as $$
  insert into personal.varselko as k (fagmiljo_id, medarbeider_id, dato, oppgave_endret, aktor)
  select c.fagmiljo_id, c.medarbeider_id, c.dato,
         bool_or(personal.er_oppgave(r.regler, c.foer) or personal.er_oppgave(r.regler, c.etter)), (select auth.uid())
  from jsonb_to_recordset(celler) c (fagmiljo_id uuid, medarbeider_id uuid, dato date, foer text, etter text)
  cross join lateral (select (personal.oppsett_for(c.fagmiljo_id, c.dato)).regler) r
  group by c.fagmiljo_id, c.medarbeider_id, c.dato
  on conflict (transaksjon, fagmiljo_id, medarbeider_id, dato) do update
    set oppgave_endret = k.oppgave_endret or excluded.oppgave_endret,
        aktor = case when k.aktor is not distinct from excluded.aktor then k.aktor end
$$;

revoke all on function personal.koe_celler(jsonb) from public, anon, authenticated, service_role;

-- Kalenderoppføringene legger cellene i køen når statusen eller tiden er
-- endret, eller registreringen er ny eller fjernet. Merknaden, låsen og
-- fritaket alene gir ingenting: påminnelsene avhenger ikke av dem, og fritaket
-- gir aldri varsel (K-VAR-2). Kontoslettingens nulling av hvem som endret,
-- gir heller ingenting.
create function personal.varsler_oppforinger()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  celler jsonb;
begin
  if tg_op = 'INSERT' then
    select jsonb_agg(jsonb_build_object('fagmiljo_id', n.fagmiljo_id, 'medarbeider_id', n.medarbeider_id, 'dato', n.dato, 'etter', n.status_id))
    into celler from nye n;
  elsif tg_op = 'DELETE' then
    select jsonb_agg(jsonb_build_object('fagmiljo_id', g.fagmiljo_id, 'medarbeider_id', g.medarbeider_id, 'dato', g.dato, 'foer', g.status_id))
    into celler from gamle g;
  else
    -- Flyttes en registrering til en annen celle, er begge cellene endret.
    select jsonb_agg(c.celle) into celler
    from nye n
    join gamle g on g.id = n.id
    cross join lateral (
      select jsonb_build_object('fagmiljo_id', n.fagmiljo_id, 'medarbeider_id', n.medarbeider_id, 'dato', n.dato, 'etter', n.status_id,
                                'foer', case when (g.medarbeider_id, g.dato) = (n.medarbeider_id, n.dato) then g.status_id end)
      union all
      select jsonb_build_object('fagmiljo_id', g.fagmiljo_id, 'medarbeider_id', g.medarbeider_id, 'dato', g.dato, 'foer', g.status_id)
      where (g.medarbeider_id, g.dato) <> (n.medarbeider_id, n.dato)
    ) c (celle)
    where (n.medarbeider_id, n.dato, n.status_id, n.fra_min, n.til_min) is distinct from (g.medarbeider_id, g.dato, g.status_id, g.fra_min, g.til_min);
  end if;
  if celler is not null then
    perform personal.koe_celler(celler);
  end if;
  return null;
end;
$$;

revoke all on function personal.varsler_oppforinger() from public, anon, authenticated, service_role;

-- Én utløser per hendelse (Postgres tillater ikke overgangstabeller på en
-- utløser for flere hendelser), etter hver setning.
create trigger oppforinger_varsler_ny after insert on personal.oppforinger
referencing new table as nye for each statement execute function personal.varsler_oppforinger();
create trigger oppforinger_varsler_endret after update on personal.oppforinger
referencing old table as gamle new table as nye for each statement execute function personal.varsler_oppforinger();
create trigger oppforinger_varsler_slettet after delete on personal.oppforinger
referencing old table as gamle for each statement execute function personal.varsler_oppforinger();

-- --- Det som planlegger alt på nytt ------------------------------------------------------

-- Et nytt oppsett (statusene, navnene og tidssonen) og nytt innhold på
-- låseskjermen planlegger påminnelsene i fagmiljøet på nytt. Oppsettet holder
-- låsen sin eksklusivt, så ingen kalenderendring pågår imens.
create function personal.paaminnelser_fagmiljo_endret()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  -- Den samme låsen som en ny versjon av oppsettet holder (eksklusivt), også
  -- for innholdet på låseskjermen.
  perform personal.las_oppsett(coalesce(new.fagmiljo_id, old.fagmiljo_id), true);
  perform personal.planlegg_alle_paaminnelser(coalesce(new.fagmiljo_id, old.fagmiljo_id));
  return null;
end;
$$;

revoke all on function personal.paaminnelser_fagmiljo_endret() from public, anon, authenticated, service_role;

create trigger oppsett_paaminnelser after insert on personal.oppsett
for each row execute function personal.paaminnelser_fagmiljo_endret();
create trigger varselinnhold_paaminnelser after insert or update or delete on personal.varselinnhold
for each row execute function personal.paaminnelser_fagmiljo_endret();

-- «Vis som» bytter hvem brukeren er i testmiljøet (`personal.meg`), og dermed
-- hvilke registreringer som er brukerens egne.
create function personal.paaminnelser_vis_som_endret()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform personal.planlegg_paaminnelser(coalesce(new.fagmiljo_id, old.fagmiljo_id), coalesce(new.bruker_id, old.bruker_id));
  return null;
end;
$$;

revoke all on function personal.paaminnelser_vis_som_endret() from public, anon, authenticated, service_role;

create trigger vis_som_paaminnelser after insert or update of medarbeider_id or delete on personal.vis_som
for each row execute function personal.paaminnelser_vis_som_endret();

-- --- Funksjonene nettleseren når ------------------------------------------------------------

-- Versjonen av valgene: den samme for de samme valgene til den samme
-- kontoen. En lagring oppgir versjonen den bygger på, så en side som har en
-- eldre liste (en annen fane, en annen enhet), aldri skriver over en nyere
-- (`PT409`). Kontoen og fagmiljøet er med, så en lagring som en tidligere
-- økt satte i gang, aldri godtas for en annen konto eller et annet fagmiljø,
-- heller ikke når valgene er like (for eksempel ingen).
create function personal.paaminnelsesversjon(fagmiljo uuid, bruker uuid)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select md5(paaminnelsesversjon.bruker || ':' || paaminnelsesversjon.fagmiljo || ':'
    || personal.paaminnelser_json(paaminnelsesversjon.fagmiljo, paaminnelsesversjon.bruker)::text)
$$;

revoke all on function personal.paaminnelsesversjon(uuid, uuid) from public, anon, authenticated, service_role;

-- Svaret til begge: oppgavene påminnelsene kan gjelde, valgene for dem og
-- versjonen av dem, om den innloggede er medarbeider i kalenderen, og grensene.
create function personal.paaminnelsessvar(fagmiljo uuid, bruker uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'oppgaver', o.oppgaver,
    -- Bare for oppgavene som finnes nå, i deres rekkefølge.
    'paaminnelser', coalesce((
      select jsonb_agg(p order by x.n, (p ->> 'dager')::integer desc, p ->> 'kl')
      from jsonb_array_elements(personal.paaminnelser_json(paaminnelsessvar.fagmiljo, paaminnelsessvar.bruker)) p
      join jsonb_array_elements(o.oppgaver) with ordinality x (oppgave, n) on x.oppgave ->> 'status' = p ->> 'status'
    ), '[]'::jsonb),
    'versjon', personal.paaminnelsesversjon(paaminnelsessvar.fagmiljo, paaminnelsessvar.bruker),
    'medarbeider', personal.meg(paaminnelsessvar.fagmiljo, paaminnelsessvar.bruker) is not null,
    'grenser', personal.paaminnelsesgrenser()
  )
  from (select personal.oppgaver_json(paaminnelsessvar.fagmiljo) as oppgaver) o
$$;

revoke all on function personal.paaminnelsessvar(uuid, uuid) from public, anon, authenticated, service_role;

-- Den innloggedes påminnelser i fagmiljøet (A-NY-11). Alle som har kalenderen,
-- har sine egne; ingen ser andres.
create function public.personal_paaminnelser(fagmiljo uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform personal.krev_tilgang(personal_paaminnelser.fagmiljo, 'view');
  return personal.paaminnelsessvar(personal_paaminnelser.fagmiljo, (select auth.uid()));
end;
$$;

comment on function public.personal_paaminnelser(uuid) is
  'Den innloggedes påminnelser i personalkalenderen: oppgavene, valgene og grensene (docs/personal-database.md, «Påminnelser og endringsvarsel»).';

-- Lagrer den innloggedes påminnelser i fagmiljøet: hele lista `[{status,
-- dager, kl}]` erstatter den forrige, og påminnelsene planlegges på nytt i
-- samme transaksjon. Bare oppgavene i det gjeldende oppsettet (`22023`).
-- `forventet_versjon` er versjonen lista bygger på (fra det siste svaret);
-- er valgene lagret et annet sted siden, lagres ingenting (`PT409`).
create function public.personal_lagre_paaminnelser(fagmiljo uuid, paaminnelser jsonb, forventet_versjon text)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  meg constant uuid := (select auth.uid());
  feil text[];
begin
  perform personal.krev_skrivetilgang(personal_lagre_paaminnelser.fagmiljo, 'view');
  perform personal.las_oppsett(personal_lagre_paaminnelser.fagmiljo);
  perform personal.las_paaminnelser(personal_lagre_paaminnelser.fagmiljo, meg, true);
  if personal.paaminnelsesversjon(personal_lagre_paaminnelser.fagmiljo, meg) is distinct from personal_lagre_paaminnelser.forventet_versjon then
    raise exception 'Påminnelsene er endret et annet sted. Valgene er hentet på nytt.' using errcode = 'PT409';
  end if;
  feil := personal.paaminnelsesfeil(
    personal_lagre_paaminnelser.paaminnelser,
    array(select x ->> 'status' from jsonb_array_elements(personal.oppgaver_json(personal_lagre_paaminnelser.fagmiljo)) x)
  );
  if cardinality(feil) > 0 then
    raise exception '%', array_to_string(feil, ' ') using errcode = '22023';
  end if;
  delete from personal.paaminnelser p where p.fagmiljo_id = personal_lagre_paaminnelser.fagmiljo and p.bruker_id = meg;
  insert into personal.paaminnelser (fagmiljo_id, bruker_id, status_id, dager_foer, kl)
  select personal_lagre_paaminnelser.fagmiljo, meg, x.status, x.dager, x.kl::time
  from jsonb_to_recordset(personal_lagre_paaminnelser.paaminnelser) x (status text, dager smallint, kl text);
  perform personal.planlegg_paaminnelser(personal_lagre_paaminnelser.fagmiljo, meg);
  return personal.paaminnelsessvar(personal_lagre_paaminnelser.fagmiljo, meg);
end;
$$;

comment on function public.personal_lagre_paaminnelser(uuid, jsonb, text) is
  'Lagrer den innloggedes påminnelser i personalkalenderen og planlegger dem på nytt (docs/personal-database.md, «Påminnelser og endringsvarsel»).';

-- --- Rettighetene -----------------------------------------------------------------

revoke all on all tables in schema personal from public, anon, authenticated, service_role;
revoke all on all functions in schema personal from public, anon, authenticated, service_role;

do $$
declare
  f text;
begin
  foreach f in array array[
    'public.personal_paaminnelser(uuid)',
    'public.personal_lagre_paaminnelser(uuid, jsonb, text)'
  ] loop
    execute format('revoke all on function %s from public, anon, authenticated, service_role', f);
    execute format('grant execute on function %s to authenticated', f);
  end loop;
end;
$$;
