-- Varslene på enheten om diskusjonene sier hvor diskusjonen er (Peder
-- 9.12.2026, #805: «Innhold i meldinger og diskusjoner skal fortsatt ikke
-- vises, men alt annet bør være relativt spesifikt»). Oppfølging av
-- 20261208130000_diskusjonsvarsler_pa_enheten.
--
-- Teksten sier nå hvilken side diskusjonen står på, og om mottakeren startet
-- den: «Bo har kommentert diskusjonen din om fagsiden til
-- citalopram.», «Bo har kommentert en diskusjon du følger i gruppen
-- Lithiumgruppen.». Fortsatt aldri kommentarteksten eller trådens overskrift,
-- som brukerne skriver selv. Navnet på siden er det appen viser i overskriften
-- over diskusjonene (`diskusjonsoverskrift` i src/diskusjoner/modell.ts); en
-- test holder dem like.

-- Stoff- og analyttnavn med liten forbokstav der det er et vanlig ord, som
-- `iSetning` i src/domain/names.ts («Citalopram» → «citalopram», THC står).
create function intern.i_setning(navn text)
returns text
language sql
immutable
set search_path = ''
as $$
  select case when i_setning.navn ~ '^[[:upper:]][[:lower:]]+([^[:alpha:]]|$)'
    then lower(left(i_setning.navn, 1)) || substr(i_setning.navn, 2)
    else i_setning.navn end
$$;

revoke all on function intern.i_setning(text) from public, anon, authenticated, service_role;

-- Hvor en diskusjon står, som en del av en setning: «om fagsiden til
-- citalopram», «om fortolkningen til litium», «om stoffregisteret», «i gruppen
-- Lithiumgruppen». En side som ikke finnes (lenger), gir den generelle formen
-- («om en fagside»). `fagmiljo` er fagmiljøet en fortolkning hører til.
create function intern.diskusjonssted(side text, fagmiljo uuid)
returns text
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  type text := split_part(diskusjonssted.side, ':', 1);
  del text := substr(diskusjonssted.side, char_length(type) + 2);
  navn text;
begin
  if type = 'stoff' then
    select i.navn into navn from public.infosider i where i.tilstand = 'publisert' and i.slug = del;
    return coalesce('om fagsiden til ' || intern.i_setning(navn), 'om en fagside');
  elsif type = 'fortolkning' then
    -- Nøkkelen er kodene i oppføringen satt sammen (`fortolkningsnokkel` i
    -- src/domain/rute.ts), navnet visningsnavnet uten «Sum: » (`utenSum`).
    select regexp_replace(o.visningsnavn, '^sum:\s*', '', 'i') into navn
    from public.analyttkatalog_oppforinger o
    where o.fagmiljo_id = diskusjonssted.fagmiljo
      and btrim(regexp_replace(lower((
        select string_agg(k.kode, ' ' order by k.posisjon) from public.analyttkatalog_koder k
        where k.fagmiljo_id = o.fagmiljo_id and k.nokkel = o.nokkel
      )), '[^a-z0-9]+', '-', 'g'), '-') = del
    order by o.posisjon
    limit 1;
    return coalesce('om fortolkningen til ' || intern.i_setning(nullif(navn, '')), 'om en fortolkning');
  elsif type = 'register' then
    return 'om stoffregisteret';
  elsif type = 'gruppe' then
    select g.navn into navn from public.grupper g where g.id = intern.diskusjonsgruppe(diskusjonssted.side);
    return coalesce('i gruppen ' || navn, 'i en gruppe');
  end if;
  return null;
end;
$$;

revoke all on function intern.diskusjonssted(text, uuid) from public, anon, authenticated, service_role;

-- Som før, med stedet og om mottakeren startet diskusjonen («diskusjonen
-- din»; ellers, også ved svar på egen kommentar, «en diskusjon du følger»).
-- Navnene får høyst 120 tegn og stedet høyst 80, så teksten holder seg
-- innenfor de 240 tegnene tjenestearbeideren viser.
create or replace function intern.diskusjonsvarsel_pa_enheten()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  hendelse jsonb := new.hendelser -> -1;
  innlegg uuid := (hendelse ->> 'innlegg')::uuid;
  navn text[];
  sted text;
  egen boolean;
begin
  if tg_op = 'UPDATE' and (old.hendelser -> -1) is not distinct from hendelse then
    return null;
  end if;
  if innlegg is null or new.diskusjon_id is null or new.lest_kl is not null or new.arkivert_kl is not null
    or not intern.diskusjonsvarsel_valgt(new.mottaker_id, new.kategori)
    or not intern.enhetsvarselvalg_pa('diskusjon', new.mottaker_id)
    or not exists (select 1 from public.pushabonnementer a where a.bruker_id = new.mottaker_id) then
    return null;
  end if;

  -- De som har kommentert siden mottakeren sist leste tråden, den siste først.
  select intern.varselnavn(array_agg(x.av order by x.kl desc, x.av)) into navn
  from (
    select h.av, max(h.kl) as kl
    from intern.diskusjonsvarselhendelser(new.mottaker_id, new.diskusjon_id) h
    where h.av is not null
    group by h.av
  ) x;
  if coalesce(cardinality(navn), 0) = 0 then
    return null;
  end if;

  select intern.diskusjonssted(d.side, d.fagmiljo_id), d.forfatter_id is not distinct from new.mottaker_id into sted, egen
  from public.diskusjoner d where d.id = new.diskusjon_id;

  perform intern.planlegg_enhetsvarsler('diskusjon', jsonb_build_array(jsonb_build_object(
    'bruker', new.mottaker_id,
    'nokkel', new.diskusjon_id::text,
    'tittel', 'Nanomol',
    'tekst', left(intern.navneliste(navn), 120) || ' har kommentert '
      || case when egen then 'diskusjonen din' else 'en diskusjon du følger' end
      || coalesce(' ' || left(sted, 80), '') || '.',
    'sti', '#/diskusjon/' || new.diskusjon_id || '/' || innlegg,
    'kl', now(),
    'data', jsonb_build_object('innlegg', innlegg)
  )));
  return null;
end;
$$;

revoke all on function intern.diskusjonsvarsel_pa_enheten() from public, anon, authenticated, service_role;
