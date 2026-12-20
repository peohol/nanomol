-- Et gammelt utkast fra vanlig redigering som stopper en kurateringsgren, sier
-- nå hva det er (#1078, #518).
--
-- Grenpubliseringen går gjennom det vanlige utkastet, så alle kontrollene
-- gjelder (`docs/kurateringsgrener.md`, prinsipp 1). Har et objekt grenen
-- endrer, et upublisert utkast fra redigering i appen, overtas det ikke, og
-- publiseringen stopper. Koden var den samme som for en vanlig
-- samtidighetskonflikt (`PT409`), som ellers løses ved å lese grenen på nytt,
-- og bare det første objektet ble nevnt.
--
-- Nå:
--   * Alle objektene med et slikt utkast nevnes samlet.
--   * Svaret sier årsaken maskinlesbart: `aarsak: 'utkast_i_veien'` og
--     `objekter: [{id, type}]`, i prøvepubliseringen (`teknisk`), i svaret fra
--     `publiser` og i hendelsen `publisering_feilet`.
--   * `kode` er fortsatt `PT409` (det er en konflikt, og HTTP-svaret er 409),
--     og meldingen har samme ordlyd for ett objekt som før. Ingen felt er
--     fjernet eller har endret betydning.
--   * Et utkast som er tilbakestilt til det publiserte innholdet, står ikke
--     lenger i veien. Før stoppet det også, fordi en tilbakestilling er en ny
--     revisjon og kontrollen sammenlignet revisjonsnumrene; den eneste veien
--     ut var å publisere utkastet og kontrollere grenen på nytt.
--   * En godkjent gren som stopper på et slikt utkast, blokkeres ikke. Den
--     står som godkjent, med hendelsen `publisering_feilet`, og publiseres
--     uten ny kontroll når utkastet er borte. Godkjenningen gjelder fortsatt
--     samme revisjon, fingeravtrykk og grunnversjon; publiseres utkastet i
--     stedet, er siden publisert på nytt, og grenen stopper på det som før.
--
-- Ellers er funksjonene uendret. En side som er publisert på nytt etter
-- grunnversjonen, meldes fortsatt først, og blokkerer grenen som før.

-- Årsaken, ett sted.
create function kuratering.aarsak_utkast_i_veien()
returns text
language sql
immutable
as $$ select 'utkast_i_veien' $$;

revoke all on function kuratering.aarsak_utkast_i_veien() from public, anon, authenticated, service_role;

-- Detaljen i en feil fra kurateringen når den er et JSON-objekt, ellers
-- ingenting. Detaljen i andre feil (en brutt begrensning, for eksempel) er
-- vanlig tekst og skal ikke stoppe feilhåndteringen.
create function kuratering.feildetalj(p_detalj text)
returns jsonb
language plpgsql
immutable
set search_path = ''
as $$
declare
  d jsonb;
begin
  if p_detalj is null or left(ltrim(p_detalj), 1) <> '{' then
    return null;
  end if;
  begin
    d := p_detalj::jsonb;
  exception when others then
    return null;
  end;
  return case when jsonb_typeof(d) = 'object' then d end;
end;
$$;

revoke all on function kuratering.feildetalj(text) from public, anon, authenticated, service_role;

create or replace function kuratering.utfor(
  p_gren kuratering.grener, p_tilstand jsonb, p_publiserer public.profiles, p_prov boolean
)
returns jsonb
language plpgsql
set search_path = ''
as $$
declare
  side uuid := p_gren.infoside;
  siste public.sideversjoner;
  forfatter public.profiles := kuratering.forfatter(p_gren);
  o record;
  t public.objekttilstander;
  utkast integer;
  publisert integer;
  status public.objektstatus;
  imp jsonb;
  endring uuid;
  ryddet jsonb;
  rapportfeil text;
  agentnokkel text;
  grentilstand jsonb := p_tilstand;
  delt uuid;
  treff uuid[];
  v_lenke text;
  i_veien jsonb := '[]';
begin
  perform pg_advisory_xact_lock(hashtextextended('sideversjon:' || side::text, 0));
  siste := kuratering.siste_versjon(side);
  if siste.id is distinct from p_gren.grunnversjon then
    raise exception 'Fagsiden er publisert på nytt etter at grenen ble laget. Grenen må oppdateres til den nye versjonen og kontrolleres på nytt.'
      using errcode = 'PT409', detail = jsonb_build_object('grunnversjon', p_gren.grunnversjon, 'gjeldende', siste.id)::text;
  end if;

  -- En ny referanse i grenen kan være publisert i mellomtiden av en annen gren
  -- som la inn den samme kilden; referansene deles mellom sidene. Da brukes den
  -- publiserte i stedet for å lage referansen på nytt. Med samme ID siterer
  -- kortene den alt. Med en annen ID byttes grenens ID med den publiserte i
  -- objektene grenen skriver: siteringene (panelreferanser, kortenes
  -- referanser og siteringsnodene i dataene) er ID-en som en hel JSON-tekst,
  -- og en UUID står ikke for noe annet. Den publiserte referansen står som den
  -- er; den kan ikke endres i en gren.
  --
  -- Lenken slås opp etter samme regel som intern.kuratering_referanse (som
  -- ikke kan brukes her, siden den lager referansen når den mangler): utkast og
  -- publiserte sammen, og bare en referanse som er arkivert i begge, er lagt
  -- bort. Den som brukes, må være publisert, og både utkastet og den publiserte
  -- må ha lenken og ikke være arkivert; ellers er referansen under redigering.
  -- Det, flere referanser med lenken, og en ID som er tatt av noe annet, er
  -- konflikter.
  --
  -- Oppslaget og opprettelsen låses per lenke på tvers av sidene (låsen på
  -- siden over gjelder bare én side), så to grener med den samme nye kilden
  -- ikke kan publiseres samtidig og begge lage den. Låsene tas i sortert
  -- rekkefølge, så to publiseringer ikke venter på hverandre.
  for v_lenke in
    select distinct lower(btrim(x.value -> 'innhold' ->> 'lenke'))
    from jsonb_each(p_tilstand -> 'objekter') x
    where x.value ->> 'type' = 'referanse' and (x.value ->> 'ny')::boolean
      and nullif(btrim(x.value -> 'innhold' ->> 'lenke'), '') is not null
    order by 1
  loop
    perform pg_advisory_xact_lock(hashtextextended('referanselenke:' || v_lenke, 0));
  end loop;

  for o in
    select (x.key)::uuid as id, x.value as v
    from jsonb_each(p_tilstand -> 'objekter') x
    where x.value ->> 'type' = 'referanse' and (x.value ->> 'ny')::boolean
  loop
    v_lenke := nullif(btrim(o.v -> 'innhold' ->> 'lenke'), '');
    select array_agg(distinct r.objekt_id) into treff
    from public.referanser r
    where btrim(r.lenke) = v_lenke
      and exists (select 1 from public.referanser x where x.objekt_id = r.objekt_id and not x.arkivert);
    delt := null;
    if cardinality(treff) > 1 then
      raise exception 'Lenken til den nye referansen % står alt på % referanser. Duplikatene må avklares før grenen kan publiseres.', o.id, cardinality(treff)
        using errcode = 'PT409';
    elsif cardinality(treff) = 1 then
      if not exists (select 1 from public.referanser r where r.objekt_id = treff[1] and r.tilstand = 'publisert')
        or exists (
          select 1 from public.referanser r
          where r.objekt_id = treff[1] and (r.arkivert or btrim(r.lenke) is distinct from v_lenke)
        )
      then
        raise exception 'Lenken til den nye referansen % står på en referanse som er under redigering (et upublisert utkast med en annen lenke eller en arkivering). Utkastet må avklares før grenen kan publiseres.', o.id
          using errcode = 'PT409';
      end if;
      delt := treff[1];
    end if;
    if exists (select 1 from public.redigerbare_objekter x where x.id = o.id) and delt is distinct from o.id then
      raise exception 'Den nye referansen % i grenen har en ID som alt er i bruk, men ikke av en publisert referanse med samme lenke. Grenen må oppdateres med en ny ID for referansen.', o.id
        using errcode = 'PT409';
    end if;
    if delt is not null then
      grentilstand := grentilstand #- array['objekter', o.id::text];
      if delt <> o.id then
        grentilstand := jsonb_set(grentilstand, '{objekter}', regexp_replace(
          (grentilstand -> 'objekter')::text, '"' || o.id::text || '"', '"' || delt::text || '"', 'gi'
        )::jsonb);
      end if;
    end if;
  end loop;

  for o in
    select (x.key)::uuid as id, x.value as v
    from jsonb_each(grentilstand -> 'objekter') x
    where not (x.value ->> 'ny')::boolean
  loop
    select s.revisjon, s.publisert_revisjon into utkast, publisert
    from public.objektstatus s where s.id = o.id;
    if publisert is distinct from kuratering.forventet_revisjon(siste, o.id, o.v) then
      raise exception 'Objektet % er publisert på nytt etter grunnversjonen.', o.id using errcode = 'PT409';
    end if;
    -- Et utkast med samme innhold som det publiserte (tilbakestilt i appen)
    -- er ikke arbeid noen kan miste, og står ikke i veien.
    if utkast is distinct from publisert and not coalesce((
      select u.innhold = p.innhold
      from public.objektrevisjoner u, public.objektrevisjoner p
      where u.objekt_id = o.id and u.revisjon = utkast and p.objekt_id = o.id and p.revisjon = publisert
    ), false) then
      i_veien := i_veien || jsonb_build_object('id', o.id, 'type', o.v ->> 'type');
    end if;
  end loop;
  -- Et utkast fra vanlig redigering overtas ikke. Alle nevnes samlet, med
  -- årsaken i detaljen, så den som leser svaret, ser at dette ikke er en
  -- vanlig samtidighetskonflikt som løses ved å lese grenen på nytt.
  if jsonb_array_length(i_veien) > 0 then
    raise exception '% har et upublisert utkast fra vanlig redigering. Det må publiseres eller tilbakestilles i appen før grenen kan publiseres.',
        case when jsonb_array_length(i_veien) = 1 then 'Objektet ' else 'Objektene ' end
          || (select string_agg(x ->> 'id', ', ' order by x ->> 'id') from jsonb_array_elements(i_veien) x)
      using errcode = 'PT409',
        detail = jsonb_build_object('aarsak', kuratering.aarsak_utkast_i_veien(), 'objekter', i_veien)::text;
  end if;

  if p_gren.kurator is not null then
    select a.agent into agentnokkel from kuratering.agenter a where a.id = p_gren.kurator;
    perform set_config('far.kuratering', p_gren.stoff, true);
    perform set_config('far.endring', '', true);
    perform set_config('far.endringsvalg', jsonb_build_object('agent', agentnokkel)::text, true);
  end if;
  perform set_config('far.revisjonskilde', kuratering.revisjonskilde(p_gren.formaal, p_gren.revisjon), true);
  perform set_config('far.sideversjonsopphav', case when p_gren.art = 'gjenoppretting' then 'gjenoppretting' else 'gren' end, true);

  -- Nye referanser først, så kortene kan sitere dem; deretter siden, og
  -- kortene som fjernes før de som endres og de nye, så et kort som erstatter
  -- et annet på en fast plass, får plassen.
  for o in
    select (x.key)::uuid as id, x.value as v,
      case
        when x.value ->> 'type' = 'referanse' then 0
        when x.value ->> 'type' = 'infoside' then 1
        when x.value -> 'innhold' ->> 'panel' = 'fjernet' then 2
        when not (x.value ->> 'ny')::boolean then 3
        else 4
      end as rekke
    from jsonb_each(grentilstand -> 'objekter') x
    order by 3, 1
  loop
    if (o.v ->> 'ny')::boolean then
      perform intern.opprett_objekt_som((o.v ->> 'type')::public.objekttype, o.id, o.v -> 'innhold', forfatter);
      status := intern.publiser_objekt(o.id, 1, p_publiserer);
    else
      select x.* into t from public.objekttilstander x where x.objekt_id = o.id and x.tilstand = 'utkast';
      status := intern.lagre_objekt(o.id, t.revisjon, o.v -> 'innhold', forfatter);
      status := intern.publiser_objekt(o.id, status.revisjon, p_publiserer);
    end if;
  end loop;

  for imp in select x from jsonb_array_elements(coalesce(grentilstand -> 'bivirkninger' -> 'trekk', '[]')) x loop
    perform bivirkninger.trekk_tilbake(p_gren.stoff, imp ->> 'nokkel', imp ->> 'begrunnelse');
  end loop;
  for imp in select x from jsonb_array_elements(coalesce(grentilstand -> 'bivirkninger' -> 'importer', '[]')) x loop
    perform bivirkninger.importer(imp);
  end loop;

  endring := nullif(current_setting('far.endring', true), '')::uuid;
  if endring is null then
    raise exception 'Grenen endrer ingenting på fagsiden.' using errcode = '22023';
  end if;

  if p_gren.kurator is not null then
    begin
      ryddet := intern.kontroller_rapport(endring, grentilstand -> 'rapport');
    exception when others then
      if not p_prov then
        raise;
      end if;
      get stacked diagnostics rapportfeil = message_text;
    end;
    update public.innholdsendringer x
    set agent = agentnokkel,
        oppsummering = coalesce(ryddet ->> 'oppsummering', left(p_gren.formaal, 500)),
        rapport = coalesce(ryddet - 'oppsummering' - 'lenker', '{}'::jsonb),
        lenker = array(
          select distinct l
          from unnest(x.lenker || array(select jsonb_array_elements_text(coalesce(ryddet -> 'lenker', '[]'::jsonb)))) l
          order by l),
        gren = p_gren.id,
        deler_ved_rapport = intern.antall_deler(endring)
    where x.id = endring;
  else
    update public.innholdsendringer x
    set gren = p_gren.id, oppsummering = coalesce(x.oppsummering, left(p_gren.formaal, 500))
    where x.id = endring;
  end if;

  return jsonb_strip_nulls(jsonb_build_object(
    'endring', endring,
    'seksjoner', (
      select coalesce(jsonb_agg(jsonb_build_object('seksjon', s.seksjon, 'art', s.art) order by s.seksjon, s.art), '[]'::jsonb)
      from intern.endringens_seksjoner(endring) s
    ),
    'rapport_ok', p_gren.kurator is null or rapportfeil is null,
    'rapportfeil', rapportfeil
  ));
end;
$$;

create or replace function kuratering.prov(p_gren kuratering.grener, p_tilstand jsonb)
returns jsonb
language plpgsql
set search_path = ''
as $$
declare
  resultat jsonb;
  visning jsonb;
  ok boolean := false;
  feil text;
  kode text;
  detalj text;
begin
  begin
    resultat := kuratering.utfor(p_gren, p_tilstand, kuratering.forfatter(p_gren), true);
    set constraints all immediate;
    visning := jsonb_build_object(
      'stoff', public.les_stoff(p_gren.stoff, 'publisert'),
      'bivirkninger', public.les_bivirkninger(p_gren.stoff));
    raise exception 'prøvepublisering' using errcode = 'KU000';
  exception
    when sqlstate 'KU000' then
      ok := true;
    when others then
      get stacked diagnostics feil = message_text, kode = returned_sqlstate, detalj = pg_exception_detail;
  end;

  return jsonb_build_object(
    'teknisk', jsonb_strip_nulls(jsonb_build_object(
      'ok', ok,
      'feil', feil,
      'kode', kode,
      'detalj', nullif(detalj, ''),
      'aarsak', kuratering.feildetalj(detalj) ->> 'aarsak',
      'objekter', kuratering.feildetalj(detalj) -> 'objekter',
      'seksjoner', resultat -> 'seksjoner',
      'rapport_ok', coalesce((resultat ->> 'rapport_ok')::boolean, false),
      'rapportfeil', resultat ->> 'rapportfeil',
      'kontrollert_kl', now()
    )),
    'forhandsvisning', visning
  );
end;
$$;

create or replace function kuratering.publiser(p_gren kuratering.grener, p_aktor kuratering.aktor)
returns jsonb
language plpgsql
set search_path = ''
as $$
declare
  g kuratering.grener := p_gren;
  hindret text[];
  resultat jsonb;
  feil text;
  kode text;
  detaljtekst text;
  detalj jsonb;
  versjon public.sideversjoner;
begin
  -- En gjenoppretting tar tilbake noe som alt har vært publisert, og
  -- publiseres av en administrator uten en ny faglig vurdering.
  if g.status <> 'godkjent' and not (g.art = 'gjenoppretting' and g.status = 'arbeid' and p_aktor.admin) then
    raise exception 'Bare en godkjent gren kan publiseres; denne er «%».', g.status using errcode = '22023';
  end if;
  -- En konflikt med hovedversjonen oppdages også under publiseringen, og
  -- blokkerer da grenen med grunnen.
  hindret := array_remove(kuratering.hindringer(g), kuratering.konflikthindring());
  if cardinality(hindret) > 0 then
    raise exception 'Grenen kan ikke publiseres: %', array_to_string(hindret, ' ') using errcode = '22023';
  end if;

  begin
    resultat := kuratering.utfor(g, kuratering.tilstand(g), p_aktor.profil, false);
    set constraints all immediate;
  exception when others then
    get stacked diagnostics feil = message_text, kode = returned_sqlstate, detaljtekst = pg_exception_detail;
    detalj := kuratering.feildetalj(detaljtekst);
    -- Et utkast fra vanlig redigering i veien sier ingenting om grenen: den
    -- står som godkjent og kan publiseres når utkastet er publisert eller
    -- tilbakestilt i appen. Blir utkastet publisert, er siden publisert på
    -- nytt, og neste forsøk stopper på det (under). Hendelsen føres én gang,
    -- ikke for hvert nye forsøk.
    if detalj ->> 'aarsak' = kuratering.aarsak_utkast_i_veien() then
      if not coalesce((
        select h.hendelse = 'publisering_feilet' and h.data ->> 'aarsak' = detalj ->> 'aarsak'
        from kuratering.hendelser h where h.gren = g.id order by h.id desc limit 1
      ), false) then
        perform kuratering.ny_hendelse(g, 'publisering_feilet', p_aktor, g.status, g.status,
          jsonb_build_object('kode', kode, 'aarsak', detalj ->> 'aarsak', 'objekter', detalj -> 'objekter', 'grunn', feil));
      end if;
      return jsonb_build_object(
        'ok', false, 'status', g.status, 'feil', feil, 'kode', kode,
        'aarsak', detalj ->> 'aarsak', 'objekter', detalj -> 'objekter');
    end if;
    g := kuratering.sett_status(g, 'blokkert', p_aktor, 'publisering_feilet',
      case when kode = 'PT409' then 'Konflikt: ' else 'Teknisk feil: ' end || feil,
      jsonb_strip_nulls(jsonb_build_object('kode', kode, 'aarsak', detalj ->> 'aarsak', 'objekter', detalj -> 'objekter')));
    return jsonb_strip_nulls(jsonb_build_object(
      'ok', false, 'status', g.status, 'feil', feil, 'kode', kode,
      'aarsak', detalj ->> 'aarsak', 'objekter', detalj -> 'objekter'));
  end;

  versjon := kuratering.siste_versjon(g.infoside);
  update kuratering.grener x
  set status = 'publisert', status_grunn = null, publisert_kl = now(), publisert_versjon = versjon.id,
      endring_id = (resultat ->> 'endring')::uuid, oppdatert_kl = now(), aktivitet = null
  where x.id = g.id;
  perform kuratering.ny_hendelse(g, 'publisert', p_aktor, g.status, 'publisert',
    jsonb_build_object('versjon', versjon.nr, 'endring', resultat ->> 'endring'));
  return jsonb_build_object('ok', true, 'status', 'publisert', 'versjon', versjon.nr);
end;
$$;
