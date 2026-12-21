-- Pasientopplysninger: systemarkitektene kan fjerne teksten der appen ellers
-- ikke lar noen fjerne den (#446 punkt 2, K1–K4 i docs/pasientopplysninger.md).
--
-- K1 En felles idé som er overført til de planlagte oppgavene.
-- K2 Idéer, kommentarer og oppgaver i en arkivert gruppe.
-- K4 Endringsforslag og tidslinjen deres.
--    Én funksjon, `public.fjern_tekst(slag, id)` (id som tekst: hendelsene
--    har tall, resten uuid), bare for systemarkitektene:
--    teksten byttes med «Teksten er fjernet.» (titler, forslag og
--    hendelser, så det står hva som har skjedd), en idékommentar står som
--    «Slettet» som når forfatteren sletter den, og kildene til et forslag
--    tømmes. Raden står ellers, så sporet til oppgaven, gruppen og
--    forslaget er urørt. Hver fjerning føres i tilgangsloggen med hvem og
--    hvilken rad, aldri teksten.
-- K3 Tilgangsloggen tar ikke lenger en kopi av gruppens beskrivelse, bare om
--    den ble endret. Kopiene som alt står der, fjernes bare etter rutinen i
--    dokumentet (K5-sporet, krever Peders ja).
--
-- K5 (låste revisjoner av fagsider og fortolkning) er ikke med: den krever
-- Peders ja (docs/pasientopplysninger.md, «Det som gjenstår å avgjøre»).

-- Låsene som ellers stopper endringen, slipper gjennom mens fjern_tekst
-- arbeider (satt bare der, for transaksjonen).
create or replace function intern.fjerner_tekst()
returns boolean
language plpgsql
stable
set search_path = ''
as $$
begin
  return coalesce(current_setting('intern.fjerner_tekst', true), '') = 'on';
end;
$$;

revoke all on function intern.fjerner_tekst() from public, anon, authenticated, service_role;

create or replace function intern.tilgang_faste_felter()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  felt text;
begin
  if intern.fjerner_tekst() then
    return new;
  end if;
  foreach felt in array tg_argv loop
    if to_jsonb(new) -> felt is distinct from to_jsonb(old) -> felt then
      raise exception 'Feltet % kan ikke endres. Avslutt raden og lag en ny.', felt
        using errcode = '42501';
    end if;
  end loop;
  return new;
end;
$$;

create or replace function intern.ide_krev_apen()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  rad record := case when tg_op = 'DELETE' then old else new end;
begin
  if pg_trigger_depth() > 1 or intern.fjerner_tekst() then
    return rad;
  end if;
  if exists (select 1 from public.ideer i where i.id = rad.ide_id) and not intern.ide_kan_kommenteres(rad.ide_id) then
    raise exception 'Idéen er arkivert eller overført, og tråden er frosset.' using errcode = '42501';
  end if;
  return rad;
end;
$$;

-- K3: gruppens beskrivelse står ikke i loggen, bare at den ble endret.
create or replace function intern.loggfor_tilgang()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  rad jsonb := case tg_op when 'DELETE' then to_jsonb(old) else to_jsonb(new) end;
  foer jsonb := case tg_op when 'INSERT' then null else to_jsonb(old) end;
  etter jsonb := case tg_op when 'DELETE' then null else to_jsonb(new) end;
begin
  if tg_table_name = 'grupper' then
    etter := etter - 'beskrivelse'
      || case when tg_op = 'UPDATE' and foer -> 'beskrivelse' is distinct from to_jsonb(new) -> 'beskrivelse'
           then '{"beskrivelse_endret": true}'::jsonb else '{}'::jsonb end;
    foer := foer - 'beskrivelse';
  end if;
  insert into public.tilgangslogg (aktor, handling, bruker_id, fagmiljo_id, grunn, foer, etter)
  values (
    intern.tilgangsaktor(),
    tg_table_name || '.' || lower(tg_op),
    (rad ->> 'bruker_id')::uuid,
    (case tg_table_name when 'fagmiljoer' then rad ->> 'id' else rad ->> 'fagmiljo_id' end)::uuid,
    intern.tilgangsgrunn(),
    foer,
    etter
  );
  return null;
end;
$$;

create function public.fjern_tekst(slag text, id text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  fjernet constant text := 'Teksten er fjernet.';
  tabell text;
  funnet boolean;
begin
  perform intern.krev_systemarkitekt('Bare systemarkitektene kan fjerne teksten.');
  perform set_config('intern.fjerner_tekst', 'on', true);
  case fjern_tekst.slag
    when 'ide' then
      tabell := 'ideer';
      update public.ideer i set tittel = fjernet, tekst = null where i.id = fjern_tekst.id::uuid;
      funnet := found;
    when 'idekommentar' then
      tabell := 'idekommentarer';
      update public.idekommentarer k set tekst = null, forfatter_id = null, slettet = true where k.id = fjern_tekst.id::uuid;
      funnet := found;
      delete from public.idehjerter h where h.kommentar_id = fjern_tekst.id::uuid;
    when 'gruppeoppgave' then
      tabell := 'gruppeoppgaver';
      update public.gruppeoppgaver o set tittel = fjernet, beskrivelse = null where o.id = fjern_tekst.id::uuid;
      funnet := found;
    when 'endringsforslag' then
      tabell := 'endringsforslag';
      update public.endringsforslag f
      set forslag = fjernet, begrunnelse = fjernet, kilder = '[]'::jsonb,
        vedtak_begrunnelse = case when f.vedtak_begrunnelse is null then null else fjernet end
      where f.id = fjern_tekst.id::uuid;
      funnet := found;
    when 'forslagshendelse' then
      tabell := 'endringsforslag_hendelser';
      update public.endringsforslag_hendelser h set tekst = fjernet
      where h.id::text = fjern_tekst.id and h.tekst is not null;
      funnet := found;
    else
      raise exception 'Ukjent slag: %.', fjern_tekst.slag using errcode = '22023';
  end case;
  perform set_config('intern.fjerner_tekst', '', true);
  if not funnet then
    raise exception 'Fant ikke teksten som skulle fjernes.' using errcode = 'P0002';
  end if;
  insert into public.tilgangslogg (aktor, handling, grunn, foer, etter)
  values (
    intern.tilgangsaktor(), tabell || '.update', 'Teksten er fjernet av en systemarkitekt.',
    jsonb_build_object('id', fjern_tekst.id), jsonb_build_object('id', fjern_tekst.id, 'tekst_fjernet', true)
  );
end;
$$;

revoke all on function public.fjern_tekst(text, text) from public, anon, authenticated, service_role;
grant execute on function public.fjern_tekst(text, text) to authenticated;
