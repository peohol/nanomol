-- Personal: Referent fordeles automatisk i OUS Klinisk farmakologi (#1026,
-- docs/personal.md §6.4, vedtatt av Peder 17.12.2026). Kjøres bare i
-- produksjonen (`BARE_I_PRODUKSJON` i src/__tests__/hjelp/migrasjonskjoring.ts);
-- testen `personalpilotreferent.test.ts` kjører den mot testdatabasen.
--
-- For OUS Klinisk farmakologi og Sandkasse (som følger pilotens oppsett, så
-- ordningen kan prøves med syntetiske medarbeidere):
--
-- 1. En ny versjon av oppsettet fra i dag der Referent krever kvalifikasjon og
--    har bemanningsbehov som lettere oppgave: én hver torsdag som er
--    arbeidsdag, ikke helligdager (`withReferentTask` i catalog.ts; testen
--    holder dem like). Tidligere dager vurderes etter oppsettet som gjaldt da,
--    så ingen historisk registrering blir ugyldig.
-- 2. Kvalifikasjonen Referent fra i dag til hver medarbeider som har vært
--    eller er satt opp som referent det siste året eller fremover, så ingen
--    eksisterende eller planlagt registrering blir ugyldig. I Sandkasse får
--    alle aktive medarbeidere den. Andre får den uttrykkelig i Medarbeidere.
--    Revisjonen økes, så et åpent skjema med de gamle kvalifikasjonene ikke
--    lagres over dem, og endringen står i innstillingsloggen.
--
-- Ingen registrering endres. Et fagmiljø uten statusen Referent, eller der
-- den alt har bemanningsbehov, står urørt, så migrasjonen kan kjøres på nytt.
--
-- Tilbakeføring: en ny versjon av oppsettet uten behovet (og eventuelt uten
-- kravet om kvalifikasjon); kvalifikasjonene kan stå.

do $referent$
declare
  f record;
  forrige personal.oppsett;
  regler jsonb;
  feil text[];
  dag date;
  m personal.medarbeidere;
  oppgave constant jsonb := '{"statusId": "referent", "perWeekday": [0, 0, 0, 1, 0, 0, 0], "onHolidays": false, "kind": "task"}';
begin
  for f in
    select x.id, x.nokkel from public.fagmiljoer x
    where x.status = 'aktiv'
      and ((x.nokkel = 'ous-klinisk-farmakologi' and not x.testmiljo) or (x.nokkel = 'sandkasse' and x.testmiljo and not x.standard))
    order by x.nokkel
  loop
    forrige := personal.gjeldende_oppsett(f.id);
    continue when forrige.versjon is null
      or not exists (select 1 from jsonb_array_elements(forrige.regler -> 'statuses') s where s ->> 'id' = 'referent')
      or exists (select 1 from jsonb_array_elements(forrige.regler -> 'staffing') b where b ->> 'statusId' = 'referent');
    dag := personal.i_dag(f.id);

    regler := jsonb_set(forrige.regler, '{statuses}', (
      select jsonb_agg(case when e.s ->> 'id' = 'referent' then e.s || '{"requiresQualification": true}'::jsonb else e.s end order by e.n)
      from jsonb_array_elements(forrige.regler -> 'statuses') with ordinality e(s, n)
    ));
    regler := jsonb_set(regler, '{staffing}', (regler -> 'staffing') || jsonb_build_array(oppgave));
    feil := personal.oppsettfeil(regler);
    if cardinality(feil) > 0 then
      raise exception 'Oppsettet for fagmiljøet % kan ikke få referentordningen: %', f.nokkel, array_to_string(feil, ' ') using errcode = '22023';
    end if;
    insert into personal.oppsett (fagmiljo_id, versjon, gjelder_fra, tidssone, arbeidsaar_start, skjul_helg, regler)
    values (f.id, forrige.versjon + 1, greatest(dag, forrige.gjelder_fra), forrige.tidssone, forrige.arbeidsaar_start, forrige.skjul_helg, regler);

    for m in
      select x.* from personal.medarbeidere x
      where x.fagmiljo_id = f.id
        and not exists (
          select 1 from personal.kvalifikasjoner k
          where k.medarbeider_id = x.id and k.status_id = 'referent' and (k.til is null or k.til >= dag)
        )
        and (
          (f.nokkel = 'sandkasse' and personal.aktiv_paa(x, dag))
          or exists (
            select 1 from personal.oppforinger o
            where o.fagmiljo_id = f.id and o.medarbeider_id = x.id and o.status_id = 'referent' and o.dato >= dag - 365
          )
        )
      order by x.id
    loop
      insert into personal.kvalifikasjoner (medarbeider_id, status_id, fra) values (m.id, 'referent', dag);
      update personal.medarbeidere x set revisjon = x.revisjon + 1 where x.id = m.id returning * into m;
      perform personal.logg_innstilling(
        m, 'kvalifikasjoner',
        to_jsonb(array_remove(personal.kvalifikasjoner_paa(m.id, dag), 'referent')),
        to_jsonb(personal.kvalifikasjoner_paa(m.id, dag))
      );
    end loop;
  end loop;
end;
$referent$;
