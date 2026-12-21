-- Pasientopplysninger: databasen avviser fødselsnumre også på de eldre
-- skrivefeltene (#446 punkt 1, docs/pasientopplysninger.md).
--
-- Gruppechatten og nanomeldingene avviser alt tekst som ligner et fødsels-,
-- D- eller H-nummer (`intern.krev_uten_personnummer`, `22023` med teksten i
-- `PASIENTREGEL.avvist`). Nå gjør diskusjonene, idéene, gruppene,
-- gruppeoppgavene og endringsforslagene det samme, i en utløser før hver
-- innsetting og endring. Bare en tekst som er ny eller endret, kontrolleres:
-- rader som finnes, og endringer av andre kolonner (arkivering, skjuling,
-- flytting), berøres ikke. Riktekst kontrolleres som den leses
-- (`intern.riktekst_som_tekst`), så et nummer som er delt av formatering,
-- finnes også.
--
-- Appens API-er viser databasens begrunnelse når den begynner med stor
-- forbokstav (`lesbarFeil`), så avslaget når brukeren uten endringer der.

-- Teksten i en kolonne: riktekst som den leses, en vanlig tekst som den er,
-- og ellers alle tekstene i verdien (for eksempel kildene til et forslag),
-- én per linje.
create function intern.tekst_i_verdi(verdi jsonb)
returns text
language plpgsql
immutable
set search_path = ''
as $$
begin
  if verdi is null or jsonb_typeof(verdi) = 'null' then
    return null;
  elsif jsonb_typeof(verdi) = 'string' then
    return verdi #>> '{}';
  elsif jsonb_typeof(verdi) = 'object' and verdi ->> 'type' = 'doc' then
    return intern.riktekst_som_tekst(verdi);
  end if;
  return (
    select string_agg(x #>> '{}', E'\n')
    from jsonb_path_query(verdi, 'strict $.**') x
    where jsonb_typeof(x) = 'string'
  );
end;
$$;

revoke all on function intern.tekst_i_verdi(jsonb) from public, anon, authenticated, service_role;

-- Utløseren: argumentene er kolonnene som kontrolleres. En kolonne som er
-- tom eller ikke er endret, hoppes over. `security definer`, siden noen av
-- tabellene skrives direkte av den innloggede (idéene og kommentarene), som
-- ikke kan kalle funksjonene i `intern`.
create function intern.avvis_personnummer()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  ny jsonb := to_jsonb(new);
  gammel jsonb := case when tg_op = 'UPDATE' then to_jsonb(old) end;
  kolonne text;
begin
  foreach kolonne in array tg_argv loop
    continue when ny -> kolonne is null
      or jsonb_typeof(ny -> kolonne) = 'null'
      or (gammel is not null and ny -> kolonne = gammel -> kolonne);
    perform intern.krev_uten_personnummer(intern.tekst_i_verdi(ny -> kolonne));
  end loop;
  return new;
end;
$$;

revoke all on function intern.avvis_personnummer() from public, anon, authenticated, service_role;

create trigger avvis_personnummer before insert or update of tittel, tekst on public.diskusjoner
  for each row execute function intern.avvis_personnummer('tittel', 'tekst');
create trigger avvis_personnummer before insert or update of tekst on public.diskusjonskommentarer
  for each row execute function intern.avvis_personnummer('tekst');
create trigger avvis_personnummer before insert or update of tittel, tekst on public.ideer
  for each row execute function intern.avvis_personnummer('tittel', 'tekst');
create trigger avvis_personnummer before insert or update of tekst on public.idekommentarer
  for each row execute function intern.avvis_personnummer('tekst');
create trigger avvis_personnummer before insert or update of tittel, beskrivelse on public.gruppeoppgaver
  for each row execute function intern.avvis_personnummer('tittel', 'beskrivelse');
create trigger avvis_personnummer before insert or update of navn, beskrivelse on public.grupper
  for each row execute function intern.avvis_personnummer('navn', 'beskrivelse');
create trigger avvis_personnummer before insert or update of forslag, begrunnelse, kilder, vedtak_begrunnelse on public.endringsforslag
  for each row execute function intern.avvis_personnummer('forslag', 'begrunnelse', 'kilder', 'vedtak_begrunnelse');
create trigger avvis_personnummer before insert or update of tekst on public.endringsforslag_hendelser
  for each row execute function intern.avvis_personnummer('tekst');
