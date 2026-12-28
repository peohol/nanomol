-- Kommentarene leses med langt færre oppslag (#1294).
--
-- `les_kommentarer` fant kommentarene ved å gå gjennom alle utgavene i
-- tilstanden (om lag 12 700, nesten bare fagsider og referanser), slå opp
-- typen og tilgangen for hver, og beholde de 272 som er kommentarer. Det var
-- om lag 59 000 blokker per kall i produksjonen, og hvert femte kall nådde
-- tidsgrensen (målt 28.12.2026).
--
-- Nå begynner den i `kommentarer`, som har nøyaktig én rad for hver utgave av
-- en kommentar: raden viser til utgaven (`kommentarer_tilstand_fkey`, slettes
-- med den), skrives sammen med den (`intern.skriv`), og gjelder alltid et
-- objekt av typen kommentar (`kommentarer_objekttype`). Utgavene leses gjennom
-- `objektutgaver` som før.
--
-- Svaret er det samme tegn for tegn, og den som kaller, ser de samme
-- kommentarene: `kommentarer` har de samme reglene for tilstand, medlemskap og
-- rekkevidde som `objekttilstander` (`rekkevidde.test.ts` sammenligner med den
-- gamle spørringen for hver rolle). Rettighetene og kommentaren til funksjonen
-- står.
--
-- Tilbakeføring: definisjonen i 20260923073220_kommentarer.sql.

create or replace function public.les_kommentarer(kommentartilstand public.objekttilstand, ider uuid[] default null)
returns jsonb
language sql
stable
set search_path = ''
as $$
  select coalesce(jsonb_agg(public.utgave_som_json(u) order by u.objekt_id), '[]'::jsonb)
  from public.kommentarer k
  join public.objektutgaver u on u.objekt_id = k.objekt_id and u.tilstand = k.tilstand
  where k.tilstand = kommentartilstand
    and (ider is null or k.objekt_id = any (ider))
$$;
