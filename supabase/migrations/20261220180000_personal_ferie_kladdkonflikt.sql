-- Personal: et ferievedtak lar planleggerens vakt stå i kladden som en konflikt (#1155).
--
-- Peders vedtak 20.12.2026 (#1115, spørsmål 4; revisjonen #1072, A2F-07). Planleggeren har lagt
-- en vakt i kladden på en dag med et ubehandlet ferieønske. Når den ferieansvarlige godkjente
-- ønsket, slettet `personal.skriv_kalender_internt` kladdcellen uten spor, også når den
-- ferieansvarlige ikke er planlegger og ikke ser kladden. Planleggeren fikk da en udekket dag uten
-- å få vite hvorfor.
--
-- Nå står kladdcellen, og den er i konflikt, som når medarbeideren selv endrer dagen (K-KLA-2):
-- kladden kan ikke publiseres før planleggeren har lagt vakten på nytt eller tatt den ut. Det
-- gjelder alt fanen Ferie skriver i kalenderen (bekreftelsen, avslaget som gir tilbake, omgjøringen
-- og «Gjenopprett»), som alle går gjennom denne funksjonen. Planleggernes egne endringer i
-- kalenderen (`personal_endre_kalender`) tar fortsatt ut kladdcellene de gjør ugyldige.
--
-- Funksjonen er ellers uendret fra `20261220114500_personal_ferie_gjentakelse.sql`. Ingen data
-- endres, og kladden låses ikke lenger her, siden den ikke skrives.

CREATE OR REPLACE FUNCTION personal.skriv_kalender_internt(fagmiljo uuid, endringer jsonb)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  p record;
begin
  if coalesce(jsonb_array_length(endringer), 0) = 0 then
    return;
  end if;
  perform personal.krev_ulike_endringer(endringer);
  perform personal.las_oppsett(skriv_kalender_internt.fagmiljo);
  perform personal.las_dag(skriv_kalender_internt.fagmiljo, s.d)
  from (select distinct (x ->> 'dato')::date as d from jsonb_array_elements(endringer) x order by 1) s;
  -- #1155: kladden røres ikke. En kladdcelle som ikke lenger kan legges over dagen, står i kladden
  -- og er i konflikt (`personal.i_konflikt` regner det ut ved lesing og publisering), som når
  -- medarbeideren selv endrer dagen (K-KLA-2). Den som vedtar ferien, ser ikke nødvendigvis kladden.
  perform personal.skriv_kalender_rader(skriv_kalender_internt.fagmiljo, endringer);
  -- #1145: det flyten gir tilbake, hører til gjentakelsen det ble tatt ut av. Før normaliseringen,
  -- som ellers lager en ny periode av de løse registreringene.
  perform personal.knytt_til_gjentakelser(skriv_kalender_internt.fagmiljo, endringer);
  for p in
    select (x ->> 'medarbeider')::uuid as medarbeider, min((x ->> 'dato')::date) as fra, max((x ->> 'dato')::date) as til
    from jsonb_array_elements(endringer) x
    group by 1
    order by 1
  loop
    perform personal.normaliser_perioder_kjerne(skriv_kalender_internt.fagmiljo, p.medarbeider, p.fra, p.til);
  end loop;
end;
$function$;
