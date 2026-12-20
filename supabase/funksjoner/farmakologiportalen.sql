-- Funksjonene i skjemaet farmakologiportalen, slik migrasjonene gir dem: den gjeldende
-- definisjonen av hver, én gang. Generert av `npm run db:bilde`; endres med en
-- ny migrasjon, aldri her (docs/migrasjoner.md, «Øyeblikksbildet av funksjonene»).

CREATE OR REPLACE FUNCTION farmakologiportalen.pagaende(synk bigint)
 RETURNS farmakologiportalen.synkroniseringer
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
  s farmakologiportalen.synkroniseringer;
begin
  select * into s from farmakologiportalen.synkroniseringer where id = synk for update;
  if not found then
    raise exception 'Synkroniseringen % finnes ikke.', synk using errcode = 'PT404';
  end if;
  if s.status <> 'pagar' then
    raise exception 'Synkroniseringen % er allerede avsluttet.', synk using errcode = '22023';
  end if;
  return s;
end;
$function$;
