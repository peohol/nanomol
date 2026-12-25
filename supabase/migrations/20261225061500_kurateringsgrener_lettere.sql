-- Lettere lagring, publisering og lesing av kurateringsgrener (#1280).
--
-- Databasen går tom for diskkapasitet når mange grener kurateres samtidig:
-- maskinen har lite minne, så hver blokk en spørring går gjennom, kan koste en
-- lesing. Svarene er de samme som før, bortsett fra ett nytt felt i `status`.
--
--   * `intern.sidemanifest`: slår opp referansekoblingene til siden og kortene
--     i indeksen. Før leste den hele koblingstabellen, én gang for hvert objekt
--     en gren endrer, ved hver lagring (prøvepubliseringen) og publisering.
--   * `kuratering.dokumentfeil`: teller kontrollpunktene i dekningsmatrisen én
--     gang. Før ble hele matrisen lest på nytt for hvert punkt, ved hver
--     lesing av en gren.
--   * `status` sier også om siden er publisert på nytt etter grunnversjonen
--     (`konflikt`, som i sammendraget), så agentklienten kan se på statusen
--     alene om en gren den alt har lest, er uendret
--     (`src/kuratorprotokoll/grenlager.ts`).

create or replace function intern.sidemanifest(p_side uuid)
 returns jsonb
 language sql
 stable
 set search_path to ''
as $function$
  with side as (
    select t.revisjon
    from public.objekttilstander t
    join public.infosider s on s.objekt_id = t.objekt_id and s.tilstand = 'publisert'
    where t.objekt_id = p_side and t.tilstand = 'publisert'
  ),
  elementer as (
    select e.objekt_id, t.revisjon
    from public.innholdselementer e
    join public.objekttilstander t on t.objekt_id = e.objekt_id and t.tilstand = 'publisert'
    where e.infoside_id = p_side and e.tilstand = 'publisert' and e.panel <> 'fjernet'
  ),
  referanser as (
    -- Siden og kortene som én liste, så koblingene slås opp i indeksen. Med
    -- «eller» leses hele koblingstabellen, for hvert objekt som publiseres.
    select distinct k.referanse_id as objekt_id
    from (select p_side as objekt_id union all select x.objekt_id from elementer x) o
    join public.referansekoblinger k on k.objekt_id = o.objekt_id and k.tilstand = 'publisert'
  )
  select case when exists (select 1 from side) then jsonb_build_object(
    'infoside', jsonb_build_object('id', p_side, 'revisjon', (select revisjon from side)),
    'elementer', coalesce(
      (select jsonb_agg(jsonb_build_object('id', e.objekt_id, 'revisjon', e.revisjon) order by e.objekt_id) from elementer e),
      '[]'::jsonb
    ),
    'referanser', coalesce(
      (
        select jsonb_agg(jsonb_build_object('id', r.objekt_id, 'revisjon', t.revisjon) order by r.objekt_id)
        from referanser r
        join public.objekttilstander t on t.objekt_id = r.objekt_id and t.tilstand = 'publisert'
      ),
      '[]'::jsonb
    ),
    'bivirkninger', coalesce(
      (
        select jsonb_agg(jsonb_build_object('id', k.id, 'nokkel', k.nokkel) order by k.nokkel, k.id)
        from bivirkninger.kilder k
        where k.infoside = p_side and k.erstattet_av is null and k.trukket_kl is null
      ),
      '[]'::jsonb
    )
  ) end
$function$;

create or replace function kuratering.dokumentfeil(p_art text, p_innhold jsonb)
 returns text[]
 language plpgsql
 immutable
 set search_path to ''
as $function$
declare
  feil text[] := '{}';
  o jsonb;
  n integer;
  punkt text;
  status text;
  tellinger jsonb;
begin
  if jsonb_typeof(p_innhold) is distinct from 'object' then
    return array[p_art || ': må være et JSON-objekt.'];
  end if;
  case p_art
  when 'evidensjournal' then
    if not (kuratering.er_tekst(p_innhold -> 'kunnskapsgrense') and p_innhold ->> 'kunnskapsgrense' ~ '^\d{4}-\d{2}-\d{2}$') then
      feil := feil || 'evidensjournal: kunnskapsgrense må være en dato (ÅÅÅÅ-MM-DD).'::text;
    end if;
    if not kuratering.er_liste(p_innhold -> 'hovedkilder', array['omrade', 'kilde']) then
      feil := feil || 'evidensjournal: hovedkilder må ha minst én kilde, hver med omrade og kilde.'::text;
    end if;
    if not kuratering.er_liste(p_innhold -> 'sok', array['domene', 'hva']) then
      feil := feil || 'evidensjournal: sok må beskrive minst ett søk, hvert med domene og hva.'::text;
    end if;
    if not kuratering.er_liste(p_innhold -> 'pastander', array['pastand', 'grunnlag', 'evidensstyrke']) then
      feil := feil || 'evidensjournal: pastander må ha minst én påstand, hver med pastand, grunnlag og evidensstyrke.'::text;
    end if;
  when 'blindprotokoll' then
    if not kuratering.er_liste(p_innhold -> 'kontrollpunkter') then
      feil := feil || 'blindprotokoll: kontrollpunkter må liste kontrollpunktene som er søkt for.'::text;
    end if;
    if not kuratering.er_liste(p_innhold -> 'kilder', array['domene', 'kilde']) then
      feil := feil || 'blindprotokoll: kilder må ha minst én kilde fra det egne søket, hver med domene og kilde.'::text;
    end if;
    if not kuratering.er_liste(p_innhold -> 'konklusjoner') then
      feil := feil || 'blindprotokoll: konklusjoner må ha hovedkonklusjonene før avstemmingen.'::text;
    end if;
    if not kuratering.er_tekst(p_innhold -> 'adversarial') then
      feil := feil || 'blindprotokoll: adversarial må beskrive den adversariale kontrollen.'::text;
    end if;
  when 'dekningsmatrise' then
    if p_innhold ->> 'modus' is null or p_innhold ->> 'modus' not in ('de_novo', 'kuratering', 'evidensovervaking') then
      feil := feil || 'dekningsmatrise: modus må være de_novo, kuratering eller evidensovervaking.'::text;
    end if;
    if jsonb_typeof(p_innhold -> 'omrader') is distinct from 'array' then
      return feil || 'dekningsmatrise: omrader må være en liste.'::text;
    end if;
    -- Alle nøklene telles i én lesing av matrisen; den er stor, og kontrolleres
    -- hver gang grenen leses.
    select coalesce(jsonb_object_agg(t.nokkel, t.antall), '{}'::jsonb) into tellinger
    from (
      select x ->> 'nokkel' as nokkel, count(*) as antall
      from jsonb_array_elements(p_innhold -> 'omrader') x
      where x ->> 'nokkel' is not null
      group by 1
    ) t;
    foreach punkt in array kuratering.kontrollpunkter() loop
      n := coalesce((tellinger ->> punkt)::integer, 0);
      if n <> 1 then
        feil := feil || format('dekningsmatrise: %s står %s ganger (skal stå én gang).', punkt, n);
      end if;
    end loop;
    for o in select x from jsonb_array_elements(p_innhold -> 'omrader') x loop
      punkt := coalesce(o ->> 'nokkel', '(uten nøkkel)');
      status := o ->> 'status';
      if not (punkt = any (kuratering.kontrollpunkter())) then
        feil := feil || format('dekningsmatrise: %s er ikke et kontrollpunkt.', punkt);
      elsif status is null or status not in ('nytt_eller_oppdatert', 'beholdt_etter_kontroll', 'automatisk_verifisert', 'tomt_begrunnet', 'utsatt_sikkerhetsfilter') then
        feil := feil || format('dekningsmatrise: %s har ukjent status.', punkt);
      elsif not kuratering.er_tekst(o -> 'begrunnelse') then
        feil := feil || format('dekningsmatrise: %s mangler begrunnelse.', punkt);
      elsif jsonb_typeof(o -> 'kilder') is distinct from 'array' or jsonb_typeof(o -> 'sok') is distinct from 'array'
        or (jsonb_array_length(o -> 'kilder') > 0 and not kuratering.er_liste(o -> 'kilder'))
        or (jsonb_array_length(o -> 'sok') > 0 and not kuratering.er_liste(o -> 'sok'))
      then
        feil := feil || format('dekningsmatrise: %s: kilder og sok må være lister med tekst, uten tomme oppføringer.', punkt);
      elsif status = 'tomt_begrunnet' and jsonb_array_length(o -> 'sok') = 0 then
        feil := feil || format('dekningsmatrise: %s: et tomt område må si hva det ble søkt etter.', punkt);
      elsif status = 'utsatt_sikkerhetsfilter' and jsonb_array_length(o -> 'sok') = 0 then
        feil := feil || format('dekningsmatrise: %s: et område sikkerhetsfilteret stoppet, må si hva som ble forsøkt (sok).', punkt);
      elsif status in ('nytt_eller_oppdatert', 'beholdt_etter_kontroll')
        and (jsonb_array_length(o -> 'kilder') = 0 or not kuratering.er_tekst(o -> 'bevis'))
      then
        feil := feil || format('dekningsmatrise: %s: det som er skrevet eller beholdt, må ha kilder og bevis.', punkt);
      end if;
    end loop;
  when 'selvtest' then
    feil := kuratering.selvtestfeil(p_innhold -> 'krav', 'krav', kuratering.selvtestkrav(), kuratering.selvtestkrav_kan_vaere_ikke_relevant())
      || kuratering.selvtestfeil(p_innhold -> 'porter', 'port', kuratering.selvtestporter());
  else
    null;
  end case;
  return feil;
end;
$function$;

create or replace function kuratering.h_status(p_aktor kuratering.aktor, p_data jsonb)
 returns jsonb
 language plpgsql
 stable
 set search_path to ''
as $function$
declare
  g kuratering.grener;
begin
  if coalesce(p_data ->> 'gren', '') !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
    raise exception 'Grenen mangler.' using errcode = '22023';
  end if;
  select x.* into g from kuratering.grener x where x.id = (p_data ->> 'gren')::uuid;
  if g.id is null then
    raise exception 'Fant ikke kurateringsgrenen.' using errcode = 'PT404';
  end if;
  perform kuratering.krev_leser(p_aktor, g);
  return jsonb_strip_nulls(jsonb_build_object(
    'id', g.id,
    'status', g.status,
    'revisjon', g.revisjon,
    'runde', g.runde,
    'blindfase', g.blindfase,
    'aktivitet', g.aktivitet,
    'oppdatert_kl', g.oppdatert_kl,
    -- Sist kuratoren gjorde noe i nettopp denne grenen (en revisjon, en
    -- kommentar, et dokument, en aktivitet), ikke i en annen gren den har.
    'kurator_sist_kl', greatest(
      (select max(h.kl) from kuratering.hendelser h where h.gren = g.id and h.agent = g.kurator),
      (select max(r.opprettet_kl) from kuratering.grenrevisjoner r where r.gren = g.id and r.agent = g.kurator)
    ),
    'apne_sperrer', (
      select count(*) from jsonb_array_elements(kuratering.traader(g)) t
      where t ->> 'status' = 'apen' and t ->> 'art' = 'sperrende'
    ),
    'endring', kuratering.endring(g),
    -- Siden kan publiseres på nytt uten at noe skjer i grenen. Den som har lest
    -- grenen, ser her om det den har, fortsatt gjelder.
    'konflikt', kuratering.er_aktiv(g.status) and (kuratering.siste_versjon(g.infoside)).id is distinct from g.grunnversjon
  ));
end;
$function$;
