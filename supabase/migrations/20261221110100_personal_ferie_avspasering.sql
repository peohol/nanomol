-- Personal: Avspasering godkjennes av leder i OUS Klinisk farmakologi og
-- Sandkasse (#1236, docs/personal.md §6.6).
--
-- Peder bestilte 21.12.2026, etter lederens ønske, at Avspasering skal inngå i
-- ferieplanleggingen: lagt inn i kalenderen står den som avspasering uten
-- ledergodkjenning, og de ferieansvarlige godkjenner eller avviser den i fanen
-- Ferie sammen med ferieønskene og ferien. Migrasjonen gir oppsettet i hvert
-- av de to fagmiljøene en ny versjon fra i dag med Avspasering blant statusene
-- leder godkjenner (`withTimeOffApproval` i ferie.ts; testen holder dem like).
--
-- Bare når fagmiljøet har ferieplanleggingen og statusen Avspasering, og ikke
-- alt har valgt statusene selv; ellers står oppsettet, og den lokale
-- administratoren velger dem i fanen Regler. Ingen registreringer endres:
-- avspasering som alt står i kalenderen fra i dag, blir stående og vises i
-- fanen Ferie som avspasering uten ledergodkjenning. Tåler å kjøres på nytt.
--
-- Bare i produksjonen: testdatabasen hopper over fila (`BARE_I_PRODUKSJON` i
-- src/__tests__/hjelp/migrasjonskjoring.ts), som de andre pilotmigrasjonene.
-- `ferieaktivering.test.ts` kjører den mot en egen testdatabase.
--
-- Tilbakeføring: fjern Avspasering under «Ferieplanlegging» i fanen Regler.
do $avspasering$
declare
  f record;
  forrige personal.oppsett;
  regler jsonb;
  feil text[];
begin
  perform set_config('ousfar.tilgangsgrunn', '#1236: Avspasering godkjennes av leder i ferieplanleggingen, Peders bestilling 21.12.2026', true);
  for f in
    select x.id, x.navn from public.fagmiljoer x
    where x.status = 'aktiv'
      and ((x.nokkel = 'ous-klinisk-farmakologi' and not x.testmiljo)
        or (x.nokkel = 'sandkasse' and x.testmiljo and not x.standard))
    order by x.nokkel
  loop
    forrige := personal.gjeldende_oppsett(f.id);
    continue when forrige.versjon is null
      or not forrige.regler ? 'vacation'
      or forrige.regler -> 'vacation' ? 'approvalStatuses'
      or personal.hovedstatusdef(forrige.regler, 'avspasering') is null;
    regler := jsonb_set(forrige.regler, '{vacation,approvalStatuses}', '["avspasering"]'::jsonb);
    feil := personal.oppsettfeil(regler);
    if cardinality(feil) > 0 then
      raise exception 'Oppsettet i % kan ikke få Avspasering i ferieplanleggingen: %', f.navn, array_to_string(feil, ' ') using errcode = '22023';
    end if;
    insert into personal.oppsett (fagmiljo_id, versjon, gjelder_fra, tidssone, arbeidsaar_start, skjul_helg, regler)
    values (f.id, forrige.versjon + 1, greatest(personal.i_dag(f.id), forrige.gjelder_fra), forrige.tidssone,
      forrige.arbeidsaar_start, forrige.skjul_helg, regler);
  end loop;
  perform set_config('ousfar.tilgangsgrunn', '', true);
end;
$avspasering$;
