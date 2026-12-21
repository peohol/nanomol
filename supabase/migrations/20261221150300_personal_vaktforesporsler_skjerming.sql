-- Personal: «Skjerm fra vaktforespørsler» på Ferie, Avspasering og Borte
-- (Peder 21.12.2026, #1242, docs/personal.md §6.7, «Skjerming av
-- medarbeidere som har fri»).
--
-- Hvert aktivt fagmiljø med et oppsett der Ferie, Avspasering eller Borte
-- står uten valget, får en ny versjon fra i dag der de skjermer
-- (`withRequestShielding` i catalog.ts; testen holder dem like). En status som
-- alt har valget (ja eller nei), står. Tidligere versjoner står. Ingen
-- registrering endres. Tåler å kjøres på nytt.
--
-- Bare i produksjonen: testdatabasen hopper over fila (`BARE_I_PRODUKSJON` i
-- src/__tests__/hjelp/migrasjonskjoring.ts), som de andre pilotmigrasjonene.
-- `vaktforesporselskjerming.test.ts` kjører den mot en egen testdatabase.
--
-- Tilbakeføring: en ny versjon av oppsettet fra i dag uten valget.

do $skjerming$
declare
  f record;
  forrige personal.oppsett;
  regler jsonb;
  feil text[];
begin
  perform set_config('ousfar.tilgangsgrunn', '#1242: Ferie, Avspasering og Borte skjermer fra vaktforespørsler, Peders bestilling 21.12.2026', true);
  for f in
    select x.id, x.navn from public.fagmiljoer x
    where x.status = 'aktiv' and exists (select 1 from personal.oppsett o where o.fagmiljo_id = x.id)
    order by x.nokkel
  loop
    forrige := personal.gjeldende_oppsett(f.id);
    continue when forrige.versjon is null;
    regler := jsonb_set(forrige.regler, '{statuses}', (
      select jsonb_agg(
        case
          when s ->> 'id' in ('borte', 'ferie', 'avspasering') and not s ? 'shieldsFromRequests'
          then s || '{"shieldsFromRequests": true}'::jsonb
          else s
        end order by n)
      from jsonb_array_elements(forrige.regler -> 'statuses') with ordinality e (s, n)));
    continue when regler = forrige.regler;
    feil := personal.oppsettfeil(regler);
    if cardinality(feil) > 0 then
      raise exception 'Oppsettet i % kan ikke få skjermingen fra vaktforespørsler: %', f.navn, array_to_string(feil, ' ') using errcode = '22023';
    end if;
    insert into personal.oppsett (fagmiljo_id, versjon, gjelder_fra, tidssone, arbeidsaar_start, skjul_helg, regler)
    values (f.id, forrige.versjon + 1, greatest(personal.i_dag(f.id), forrige.gjelder_fra), forrige.tidssone,
      forrige.arbeidsaar_start, forrige.skjul_helg, regler);
  end loop;
  perform set_config('ousfar.tilgangsgrunn', '', true);
end;
$skjerming$;
