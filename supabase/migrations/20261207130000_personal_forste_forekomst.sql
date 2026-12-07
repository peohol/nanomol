-- Personal: den første forekomsten av en gjentakende status er en vanlig
-- forekomst (#752, docs/personal-aktiviteter.md §9.4).
--
-- Før: registreringen en serie ble laget fra (`statusserier.kilde`) var unntatt
-- fra serien. En endring eller sletting av hele serien løsrev den og lot den
-- stå, så den første forekomsten ble igjen etter en sletting. Nå er den en
-- vanlig forekomst: en uttrykkelig endring eller sletting av «Denne og alle
-- fremtidige» eller «Hele serien» gjelder den på lik linje med de andre,
-- innenfor de samme rettighetene, historikksperrene og låsene (en låst
-- forekomst og en forekomst serien ikke kan endre etter dagens oppsett,
-- løsrives og står som før, og ingenting før i dag endres).
--
-- Angre av opprettelsen er noe annet enn en sletting: den gir registreringen
-- tilbake som den vanlige enkeltstatusen den var. Kommandoen sender da
-- `kilde` `{dato, frigi: true}` (`personal.les_kilde`), og forekomsten på den
-- datoen løsrives og står i stedet for å fjernes; serien husker raden
-- (`statusserier.kilde`), så gjør om tar den igjen uten å nevne den.
--
-- En ny serie må ta med datoen den lages fra (den blir den første
-- forekomsten); en regel som hopper over den, avvises med 22023.
--
-- Serier som finnes, får den samme behandlingen for den første forekomsten så
-- lenge den fortsatt er knyttet til serien (`oppforinger.serie`). En
-- registrering som alt er løsrevet, står for seg selv og tas ikke inn igjen.
-- Migrasjonen endrer bare funksjonene: ingen registreringer, serier eller
-- unntak endres ved utrullingen.
--
-- Tilbakeføring: en ny migrasjon med definisjonene fra
-- 20261204140000_personal_statusserier.sql.

-- Kilden fra klienten, kontrollert: `{dato, revisjon}` for cellen en ny serie
-- lages fra, eller `{dato, frigi: true}` for angre av opprettelsen.
create or replace function personal.les_kilde(kilde jsonb)
returns jsonb
language plpgsql
immutable
set search_path = ''
as $$
begin
  if kilde is null or jsonb_typeof(kilde) = 'null' then
    return null;
  end if;
  if jsonb_typeof(kilde) <> 'object'
     or exists (select 1 from jsonb_object_keys(kilde) k where k not in ('dato', 'revisjon', 'frigi'))
     or personal.som_dato(kilde ->> 'dato') is null
     or (kilde ? 'revisjon' and not personal.er_heltall(kilde -> 'revisjon'))
     or (kilde ? 'frigi' and kilde -> 'frigi' <> 'true'::jsonb) then
    raise exception 'Gjentakelsen har feil form.' using errcode = '22023';
  end if;
  return kilde;
end;
$$;

-- Stemmer forekomstene fra og med `fra` til og med `til` av mot delene, som
-- en vanlig endring av hver celle (§6.2 og §8.4 i personal.md), så det synlige
-- resultatet aldri avhenger av et skjult fritak:
--
-- 1. En forekomst som allerede stemmer, står (samme rad, revisjon og fritak).
--    Med den samme statusen og ny tid eller merknad endres raden der den står
--    og beholder sitt fritak. En annen status, eller en dato serien ikke
--    lenger har, fjerner forekomsten; den nye statusen skrives som en ny
--    registrering (et fritak følger aldri en ny status). Den første
--    forekomsten (kilden) er en forekomst som de andre (#752). En forekomst
--    serien ikke kan endre slik en vanlig kalenderkommando heller ikke kunne,
--    slettes eller endres aldri, men løsrives og står (`endret`, med raden og
--    grunnen, når serien fortsatt har datoen): en låst forekomst, en status
--    som etter dagens oppsett fordeles (en vakt, som publisert står),
--    kollegaens egne sperrer (`personal.egen_sperre`), og ny tid eller merknad
--    som bryter reglene (`personal.statusbrudd`). Alt dette avgjøres av det
--    alle med kalenderen ser, aldri av et skjult fritak. Ved angre av
--    opprettelsen (`kilde` med `frigi`) løsrives forekomsten på kildens dato
--    og står som den vanlige registreringen den var.
-- 2. En ny dato skrives når cellen er tom og reglene tillater det. En
--    registrering som står der, blir bare en forekomst med det samme
--    innholdet og når den er seriens egen: kilden, en rad serien selv har
--    løsrevet og nå får tilbake (`egne`, ved angre og gjør om), eller cellen
--    en ny serie lages fra (`kilde` med revisjonen brukeren så; `PT409`
--    ellers). Ellers er datoen en konflikt: ved lagringen 22023 med
--    `konflikter` i detaljen til den er valgt bort i `utelat` (blir
--    `utelatt`), ved utvidelsen `hoppet_over`.
--
-- `meg` er kollegaen som endrer egne statuser (null for planleggerne og
-- utvidelsen). Kalleren har låst datoene (`personal.las_seriedager`). Gir
-- antallet nye unntak.
create or replace function personal.skriv_statusserie(s personal.statusserier, fra date, til date, utelat date[], utvidelse boolean, kilde jsonb, meg uuid, egne uuid[])
returns integer
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  m personal.medarbeidere;
  t record;
  har boolean;
  o personal.oppforinger;
  i_dag date;
  grunn text;
  brudd text[];
  kildedato constant date := personal.som_dato(kilde ->> 'dato');
  -- Angre av opprettelsen: forekomsten på kildens dato gis tilbake som den
  -- vanlige registreringen den var, i stedet for å fjernes.
  frigi constant boolean := coalesce((kilde ->> 'frigi')::boolean, false);
  kilderad uuid := s.kilde;
  konflikter jsonb := '[]';
  nye integer := 0;
begin
  if fra > til then
    return 0;
  end if;
  select * into m from personal.medarbeidere x where x.id = s.medarbeider_id;
  i_dag := personal.i_dag(s.fagmiljo_id);
  perform 1 from personal.vaktplaner v where v.fagmiljo_id = s.fagmiljo_id for share;
  perform set_config('personal.serieoperasjon', 'ja', true);
  -- En serie laget fra en registrering begynner på den (#752): en regel som
  -- hopper over datoen (hver ukedag fra en lørdag), ville latt den stå utenfor
  -- serien, også når hele serien slettes.
  if kilde ? 'revisjon' and not frigi and kilderad is null
     and not exists (select 1 from personal.serie_maal(s.id, kildedato, kildedato)) then
    raise exception 'Gjentakelsen må ta med datoen den lages fra.' using errcode = '22023';
  end if;

  -- 1. Forekomstene serien har.
  for o in
    select * from personal.oppforinger o2
    where o2.serie = s.id and o2.dato between fra and til
    order by o2.dato
  loop
    select * into t from personal.serie_maal(s.id, o.dato, o.dato) x;
    har := found;
    continue when har
      and (t.status_id, t.fra_min, t.til_min, t.merknad) is not distinct from (o.status_id, o.fra_min, o.til_min, o.merknad);
    grunn := personal.serie_kan_ikke_endre(m, o, har and t.status_id = o.status_id, t.fra_min, t.til_min, t.merknad, meg, i_dag);
    if o.laast or (frigi and o.dato = kildedato) or grunn is not null then
      update personal.oppforinger x set serie = null where x.id = o.id;
      -- Serien husker raden den ga tilbake, så gjør om tar den igjen.
      if frigi and o.dato = kildedato then
        kilderad := o.id;
        update personal.statusserier x set kilde = o.id where x.id = s.id;
      end if;
      if har then
        insert into personal.statusserieunntak (serie_id, dato, art, grunn, oppforing) values (s.id, o.dato, 'endret', left(grunn, 500), o.id)
        on conflict (serie_id, dato) do update set art = 'endret', grunn = excluded.grunn, oppforing = excluded.oppforing, kl = now();
        nye := nye + 1;
      end if;
    elsif har and t.status_id = o.status_id then
      update personal.oppforinger x set fra_min = t.fra_min, til_min = t.til_min, merknad = t.merknad where x.id = o.id;
    else
      delete from personal.oppforinger x where x.id = o.id;
    end if;
  end loop;

  -- 2. De nye datoene.
  for t in select * from personal.serie_maal(s.id, fra, til) x order by x.dato loop
    continue when utvidelse and not personal.aktiv_paa(m, t.dato);
    select * into o from personal.oppforinger x where x.medarbeider_id = m.id and x.dato = t.dato;
    continue when o.serie = s.id;
    grunn := null;
    if o.id is not null then
      if o.serie is null
         and (o.status_id, o.fra_min, o.til_min, o.merknad) is not distinct from (t.status_id, t.fra_min, t.til_min, t.merknad)
         and (o.id = kilderad or o.id = any (coalesce(egne, '{}')) or (t.dato = kildedato and kilde ? 'revisjon' and kilderad is null)) then
        if o.id is distinct from kilderad and not (o.id = any (coalesce(egne, '{}')))
           and (kilde ->> 'revisjon') is distinct from o.revisjon::text then
          raise exception 'Kalenderen er endret av en annen siden den ble hentet. Hent den på nytt.' using errcode = 'PT409';
        end if;
        if t.dato = kildedato and kilderad is null then
          kilderad := o.id;
          update personal.statusserier x set kilde = o.id where x.id = s.id;
        end if;
        update personal.oppforinger x set serie = s.id where x.id = o.id;
        continue;
      end if;
      grunn := format('Dagen har alt en registrering (%s).',
        coalesce(personal.statusdef(personal.regler_for(m.fagmiljo_id, t.dato), o.status_id) ->> 'name', 'en annen status'));
    else
      brudd := personal.statusbrudd(m, t.dato, t.status_id, true, t.merknad, false);
      if cardinality(brudd) > 0 then
        grunn := array_to_string(brudd, ' ');
      elsif not personal.kan_gjentas(personal.regler_for(m.fagmiljo_id, t.dato), t.status_id) then
        grunn := 'Vakter og andre bemannede oppgaver kan ikke gjentas.';
      elsif meg is not null then
        grunn := personal.egen_sperre(m, t.dato, null::personal.oppforinger,
          jsonb_build_object('status', t.status_id, 'merknad', t.merknad), meg, i_dag);
      end if;
    end if;
    if grunn is null then
      insert into personal.oppforinger (fagmiljo_id, medarbeider_id, dato, status_id, fra_min, til_min, merknad, laast, regelversjon, serie)
      values (s.fagmiljo_id, s.medarbeider_id, t.dato, t.status_id, t.fra_min, t.til_min, t.merknad, false,
        (personal.oppsett_for(s.fagmiljo_id, t.dato)).versjon, s.id);
    elsif utvidelse or t.dato = any (coalesce(utelat, '{}')) then
      insert into personal.statusserieunntak (serie_id, dato, art, grunn)
      values (s.id, t.dato, case when utvidelse then 'hoppet_over' else 'utelatt' end, left(grunn, 500));
      nye := nye + 1;
    else
      konflikter := konflikter || jsonb_build_object('dato', t.dato, 'grunn', grunn);
    end if;
  end loop;

  if jsonb_array_length(konflikter) > 0 then
    raise exception 'Noen av datoene er opptatt eller kan ikke få statusen. Velg dem bort for å lagre.'
      using errcode = '22023', detail = jsonb_build_object('konflikter', konflikter)::text;
  end if;
  perform set_config('personal.serieoperasjon', '', true);
  return nye;
end;
$$;
