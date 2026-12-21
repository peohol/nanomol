-- Personal: Forskning, Undervisning og Ønske om fri gir vaktfritak (Peder
-- 21.12.2026, B24 i docs/personal.md §8.12 og tabellen i §6.2).
--
-- Hvert aktivt fagmiljø med et oppsett der Forskning, Undervisning eller
-- Ønske om fri står uten vaktfritak, får en ny versjon fra i dag der de gir
-- vaktfritak alltid (`withB24Exemptions` i catalog.ts; testen holder dem
-- like). Med vaktvalget (Undervisning i OUS Klinisk farmakologi og Sandkasse)
-- gjelder det bare svaret «Nei»; «Ja» og «Bare vakt 2» gir ikke vaktfritak
-- (kontrollen i `*_personal_vaktfritak_vaktvalg.sql`). En status som alt har
-- et vaktfritak, står. Tidligere versjoner står, så forventet vaktbelastning
-- før i dag regnes som før. Ingen registrering endres. Tåler å kjøres på nytt.
--
-- Bare i produksjonen: testdatabasen hopper over fila (`BARE_I_PRODUKSJON` i
-- src/__tests__/hjelp/migrasjonskjoring.ts), som de andre pilotmigrasjonene.
-- `vaktfritakb24.test.ts` kjører den mot en egen testdatabase.
--
-- Tilbakeføring: en ny versjon av oppsettet fra i dag uten vaktfritaket på de
-- tre statusene.

do $b24$
declare
  f record;
  forrige personal.oppsett;
  regler jsonb;
  feil text[];
begin
  perform set_config('ousfar.tilgangsgrunn', 'B24: Forskning, Undervisning og Ønske om fri gir vaktfritak, Peders bestilling 21.12.2026', true);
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
          when s ->> 'id' in ('forskning', 'undervisning', 'onske-fri') and not s ? 'variantOf'
            and coalesce(s ->> 'dutyExemption', '') = '' and coalesce(jsonb_array_length(s -> 'acceptsDuties'), 0) = 0
          then s || '{"dutyExemption": "always"}'::jsonb
          else s
        end order by n)
      from jsonb_array_elements(forrige.regler -> 'statuses') with ordinality e (s, n)));
    continue when regler = forrige.regler;
    feil := personal.oppsettfeil(regler);
    if cardinality(feil) > 0 then
      raise exception 'Oppsettet i % kan ikke få vaktfritak på Forskning, Undervisning og Ønske om fri: %', f.navn, array_to_string(feil, ' ') using errcode = '22023';
    end if;
    insert into personal.oppsett (fagmiljo_id, versjon, gjelder_fra, tidssone, arbeidsaar_start, skjul_helg, regler)
    values (f.id, forrige.versjon + 1, greatest(personal.i_dag(f.id), forrige.gjelder_fra), forrige.tidssone,
      forrige.arbeidsaar_start, forrige.skjul_helg, regler);
  end loop;
  perform set_config('ousfar.tilgangsgrunn', '', true);
end;
$b24$;
