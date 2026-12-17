-- Personal: flere statuser per medarbeider per dag i OUS Klinisk farmakologi
-- (#1028, etappe H, docs/personal.md §6.5, bestilt av Peder 17.12.2026).
-- Kjøres bare i produksjonen (`BARE_I_PRODUKSJON` i
-- src/__tests__/hjelp/migrasjonskjoring.ts); testen
-- `personalpilotflerestatuser.test.ts` kjører den mot testdatabasen.
--
-- For OUS Klinisk farmakologi og Sandkasse (som følger pilotens oppsett, så
-- ordningen kan prøves med syntetiske medarbeidere) får oppsettet en ny
-- versjon fra i dag (`withMultipleStatuses` i catalog.ts; testen holder dem
-- like):
--
-- 1. Undervisning får «Kan du ha vakt denne dagen?» som Møte (#878):
--    Undervisning er svaret «Nei» (standard), og variantene
--    `undervisning-vakt2` («Bare vakt 2») og `undervisning-vakt` («Ja») står
--    sist i katalogen med utseendet til Undervisning.
-- 2. Kombinasjonene (`combinesWith`, symmetrisk), statusene som kan stå flere
--    ganger samme dag (`repeatable`: Møte og Undervisning) og den visuelle
--    prioriteten (`displayPriority`). Variantene av vaktvalget får
--    hovedstatusens regler. Bare statusene katalogen har, nevnes.
--
-- Tidligere dager vurderes etter oppsettet som gjaldt da. Ingen registrering
-- endres; merknadene eldre vakter fikk da de erstattet et møte («Møte
-- 12:00–14:00»), står. Et fagmiljø som alt har en visuell prioritet, står
-- urørt, så migrasjonen kan kjøres på nytt.
--
-- Tilbakeføring: en ny versjon av oppsettet uten `combinesWith`,
-- `repeatable` og `displayPriority` (mulig så lenge ingen dag har flere
-- statuser; ellers må de ryddes først). Variantene av Undervisning kan stå.

do $flere$
declare
  f record;
  forrige personal.oppsett;
  regler jsonb;
  feil text[];
  dag date;
  undervisning jsonb;
  utseende jsonb;
  finnes text[];
  beskrivelse constant text := 'Undervisning i løpet av dagen. Svaret på «Kan du ha vakt denne dagen?» avgjør om den automatiske fordelingen kan gi vakt.';
  -- Som PILOT_COMBINATIONS, PILOT_REPEATABLE og PILOT_DISPLAY_PRIORITY i catalog.ts.
  kombinasjoner constant jsonb := '{
    "hjemmekontor": ["forskning", "undervisning", "mote"],
    "forskning": ["hjemmekontor", "undervisning", "mote"],
    "undervisning": ["hjemmekontor", "forskning", "mote", "opplaering", "referent", "vakt1", "vakt2"],
    "opplaering": ["mote", "undervisning"],
    "mote": ["hjemmekontor", "forskning", "undervisning", "opplaering", "referent", "vakt1", "vakt2"],
    "referent": ["mote", "undervisning"],
    "vakt1": ["mote", "undervisning"],
    "vakt2": ["mote", "undervisning"]
  }';
  gjentas constant text[] := array['mote', 'undervisning'];
  prioritet constant text[] := array['vakt1', 'vakt2', 'referent', 'ferie', 'borte', 'avspasering', 'onske-fri', 'opplaering', 'hjemmekontor', 'forskning', 'undervisning', 'mote'];
begin
  for f in
    select x.id, x.nokkel from public.fagmiljoer x
    where x.status = 'aktiv'
      and ((x.nokkel = 'ous-klinisk-farmakologi' and not x.testmiljo) or (x.nokkel = 'sandkasse' and x.testmiljo and not x.standard))
    order by x.nokkel
  loop
    forrige := personal.gjeldende_oppsett(f.id);
    continue when forrige.versjon is null or forrige.regler ? 'displayPriority';
    dag := personal.i_dag(f.id);
    regler := forrige.regler;

    -- 1. Undervisning med vaktvalget (`withTeachingDutyChoice`).
    undervisning := (select s from jsonb_array_elements(regler -> 'statuses') s where s ->> 'id' = 'undervisning' limit 1);
    if undervisning is not null
       and not undervisning ? 'acceptsDuties'
       and exists (select 1 from jsonb_array_elements(regler -> 'statuses') s where s ->> 'id' = 'vakt1')
       and exists (select 1 from jsonb_array_elements(regler -> 'statuses') s where s ->> 'id' = 'vakt2')
       and not exists (select 1 from jsonb_array_elements(regler -> 'statuses') s where s ->> 'variantOf' = 'undervisning') then
      undervisning := undervisning || '{"acceptsDuties": []}'::jsonb
        || case when undervisning ? 'description' then '{}'::jsonb else jsonb_build_object('description', beskrivelse) end;
      utseende := undervisning - 'description';
      regler := jsonb_set(regler, '{statuses}', (
        select jsonb_agg(case when e.s ->> 'id' = 'undervisning' then undervisning else e.s end order by e.n)
        from jsonb_array_elements(regler -> 'statuses') with ordinality e(s, n)
      ) || jsonb_build_array(
        utseende || '{"id": "undervisning-vakt2", "acceptsDuties": ["vakt2"], "variantOf": "undervisning"}'::jsonb,
        utseende || '{"id": "undervisning-vakt", "acceptsDuties": ["vakt1", "vakt2"], "variantOf": "undervisning"}'::jsonb
      ));
    end if;

    -- 2. Kombinasjonene, gjentakelsene og prioriteten (`withCombinations`).
    finnes := array(select s ->> 'id' from jsonb_array_elements(regler -> 'statuses') s where not s ? 'variantOf');
    regler := jsonb_set(regler, '{statuses}', (
      select jsonb_agg(
        (e.s - 'combinesWith' - 'repeatable')
        || coalesce((
          select jsonb_build_object('combinesWith', jsonb_agg(k.x order by k.o))
          from jsonb_array_elements_text(kombinasjoner -> coalesce(e.s ->> 'variantOf', e.s ->> 'id')) with ordinality k(x, o)
          where k.x = any (finnes)
          having count(*) > 0
        ), '{}'::jsonb)
        || case when coalesce(e.s ->> 'variantOf', e.s ->> 'id') = any (gjentas) then '{"repeatable": true}'::jsonb else '{}'::jsonb end
        order by e.n)
      from jsonb_array_elements(regler -> 'statuses') with ordinality e(s, n)
    ));
    regler := regler || jsonb_build_object('displayPriority', coalesce((
      select jsonb_agg(p.x order by p.o) from unnest(prioritet) with ordinality p(x, o) where p.x = any (finnes)
    ), '[]'::jsonb));

    feil := personal.oppsettfeil(regler);
    if cardinality(feil) > 0 then
      raise exception 'Oppsettet for fagmiljøet % kan ikke få flere statuser per dag: %', f.nokkel, array_to_string(feil, ' ') using errcode = '22023';
    end if;
    insert into personal.oppsett (fagmiljo_id, versjon, gjelder_fra, tidssone, arbeidsaar_start, skjul_helg, regler)
    values (f.id, forrige.versjon + 1, greatest(dag, forrige.gjelder_fra), forrige.tidssone, forrige.arbeidsaar_start, forrige.skjul_helg, regler);
  end loop;
end
$flere$;
