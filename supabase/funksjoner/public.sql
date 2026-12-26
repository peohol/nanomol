-- Funksjonene i skjemaet public, slik migrasjonene gir dem: den gjeldende
-- definisjonen av hver, én gang. Generert av `npm run db:bilde`; endres med en
-- ny migrasjon, aldri her (docs/migrasjoner.md, «Øyeblikksbildet av funksjonene»).

CREATE OR REPLACE FUNCTION public.aapne_direktesamtale(mottaker uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  aktor uuid := intern.krev_direktemeldinger();
  lav uuid := least(aktor, aapne_direktesamtale.mottaker);
  hoy uuid := greatest(aktor, aapne_direktesamtale.mottaker);
  ny uuid;
begin
  if aapne_direktesamtale.mottaker = aktor then
    raise exception 'Du kan ikke sende direktemeldinger til deg selv.' using errcode = '22023';
  end if;
  if aapne_direktesamtale.mottaker is null then
    raise exception 'Personen finnes ikke, eller kan ikke motta direktemeldinger.' using errcode = '42501';
  end if;
  select s.id into ny from public.direktesamtaler s where s.bruker_lav = lav and s.bruker_hoy = hoy;
  if ny is not null then
    return ny;
  end if;
  perform intern.las_direkteavsender(aktor);
  if not intern.tillater_direktemeldinger(aktor) then
    raise exception 'Slå på «Tillat direktemeldinger» for å starte en samtale.' using errcode = 'PT409';
  end if;
  if (
    select count(*) from public.direktesamtaler s
    where s.opprettet_av = aktor and s.opprettet_kl > now() - interval '1 hour'
  ) >= (intern.direktemelding_grenser() ->> 'maks_nye_samtaler_per_time')::int then
    raise exception 'Du har startet mange nye samtaler. Vent litt og prøv igjen.' using errcode = 'PT429';
  end if;
  perform intern.las_direktevilkar(lav, hoy);
  if intern.direktesperre(aktor, aapne_direktesamtale.mottaker) is not null then
    raise exception 'Personen finnes ikke, eller kan ikke motta direktemeldinger.' using errcode = '42501';
  end if;
  insert into public.direktesamtaler (bruker_lav, bruker_hoy, opprettet_av)
  values (lav, hoy, aktor)
  on conflict (bruker_lav, bruker_hoy) do nothing
  returning id into ny;
  if ny is null then
    select s.id into ny from public.direktesamtaler s where s.bruker_lav = lav and s.bruker_hoy = hoy;
  end if;
  return ny;
end;
$function$;

CREATE OR REPLACE FUNCTION public.aktive_motparter()
 RETURNS uuid[]
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  aktor uuid := intern.krev_direktemeldinger();
begin
  delete from public.chataktivitet a where a.aktiv_til < now();
  return coalesce((
    select array_agg(distinct x.motpart order by x.motpart)
    from (
      select intern.direkte_motpart(s, aktor) as motpart
      from public.direktesamtaler s
      where aktor in (s.bruker_lav, s.bruker_hoy)
    ) x
    join public.chataktivitet a on a.bruker_id = x.motpart and a.aktiv_til >= now()
    join public.chatvalg v on v.bruker_id = x.motpart and v.vis_aktiv
    where intern.har_aktivt_medlemskap(x.motpart)
      and not intern.har_blokkert(aktor, x.motpart)
      and not intern.har_blokkert(x.motpart, aktor)
  ), '{}'::uuid[]);
end;
$function$;

CREATE OR REPLACE FUNCTION public.angre_oppgave_utfort(oppgave uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform intern.krev_idevalg_admin();
  update public.oppgaver o
  set status = o.utfort_fra,
    klar_kl = case when o.utfort_fra in ('ikke_paabegynt', 'under_arbeid') then null else o.klar_kl end,
    endringslogg = null,
    utfort_kl = null,
    utfort_fra = null
  where o.id = angre_oppgave_utfort.oppgave and o.status = 'utfort' and o.utfort_fra is not null;
  if not found then
    raise exception 'Bare en oppgave som er merket utført i appen, kan gjøres om.' using errcode = 'PT409';
  end if;
end;
$function$;

CREATE OR REPLACE FUNCTION public.apne_nanomeldinger(antall integer DEFAULT 40)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  aktor uuid := (select auth.uid());
  f uuid;
  lokal uuid;
  nasjonal uuid;
begin
  perform intern.krev_aktivt_medlemskap();
  if aktor is null then
    raise exception 'Samtalen finnes ikke, eller du har ikke tilgang til den.' using errcode = '42501';
  end if;
  f := intern.arbeidsfagmiljo(aktor);
  if f is not null and intern.er_eget_medlem_i(f, aktor) then
    select c.id into lokal from public.nanosamtaler c where c.fagmiljo_id = f;
    if lokal is null then
      insert into public.nanosamtaler (fagmiljo_id) values (f) on conflict (fagmiljo_id) do nothing;
      select c.id into lokal from public.nanosamtaler c where c.fagmiljo_id = f;
    end if;
  end if;
  select c.id into nasjonal from public.nanosamtaler c where c.fagmiljo_id is null;
  return jsonb_build_object(
    'fagmiljo', (select jsonb_build_object('id', x.id, 'navn', x.navn, 'ikon', x.ikon) from public.fagmiljoer x where x.id = f),
    'lokal', case when lokal is not null then intern.nanoside(lokal, null, apne_nanomeldinger.antall) end,
    'nasjonal', intern.nanoside(nasjonal, null, apne_nanomeldinger.antall),
    'grenser', intern.nano_grenser(),
    'tid', clock_timestamp()
  );
end;
$function$;

CREATE OR REPLACE FUNCTION public.apne_nokkelregistrering()
 RETURNS timestamp with time zone
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  bruker uuid := (select auth.uid());
  krav jsonb := nullif(current_setting('request.jwt.claims', true), '')::jsonb;
  adresse text;
  utloper timestamptz;
begin
  perform intern.krev_aktivt_medlemskap();
  if bruker is null or not intern.kan_bruke_tilgangsnokler(bruker) then
    raise exception 'Tilgangsnøkler er ikke slått på for kontoen din.' using errcode = '42501';
  end if;
  select lower(u.email) into adresse from auth.users u where u.id = bruker for key share;
  if not intern.fersk_innlogging(bruker, krav) then
    raise exception 'Bekreft at det er deg med en ny engangskode.' using errcode = '28000';
  end if;

  utloper := now() + (select f.apen from intern.nokkelregistrering_frister() f);
  insert into intern.nokkelregistreringer as r (bruker_id, epost, utloper_kl)
  values (bruker, adresse, utloper)
  on conflict (bruker_id) do update
    set epost = excluded.epost, apnet_kl = now(), utloper_kl = excluded.utloper_kl;
  return utloper;
end;
$function$;

CREATE OR REPLACE FUNCTION public.arkiver_diskusjon(diskusjon uuid, arkivert boolean)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  traad public.diskusjoner;
begin
  perform intern.krev_innlogget();
  traad := intern.lesbar_diskusjon(arkiver_diskusjon.diskusjon);
  if traad.id is null then
    raise exception 'Tråden finnes ikke.' using errcode = 'P0002';
  end if;
  if (traad.arkivert_kl is not null) = arkiver_diskusjon.arkivert then
    return;
  end if;
  if not intern.kan_styre_diskusjon(traad) then
    raise exception 'Bare den som startet tråden, eller en moderator, kan arkivere den eller hente den tilbake.' using errcode = '42501';
  end if;
  if arkiver_diskusjon.arkivert then
    update public.diskusjoner d set arkivert_kl = now() where d.id = traad.id;
    perform intern.ordne_diskusjoner(traad.side, traad.fagmiljo_id, traad.kategori_id);
  else
    update public.diskusjoner d set arkivert_kl = null where d.id = traad.id;
    perform intern.ordne_diskusjoner(traad.side, traad.fagmiljo_id, traad.kategori_id, traad.id, null);
  end if;
end;
$function$;

CREATE OR REPLACE FUNCTION public.arkiver_gruppe(gruppe uuid, arkivert boolean)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  g public.grupper := intern.las_gruppe(arkiver_gruppe.gruppe, case when arkiver_gruppe.arkivert then 'Gruppen arkivert' else 'Gruppen åpnet igjen' end);
begin
  if (g.status = 'arkivert') = arkiver_gruppe.arkivert then
    return;
  end if;
  if arkiver_gruppe.arkivert then
    perform intern.krev_gruppemyndighet((select auth.uid()), g, null, 'endre');
  elsif not intern.er_systemarkitekt((select auth.uid())) then
    raise exception 'Bare systemarkitektene kan åpne en arkivert gruppe igjen.' using errcode = '42501';
  end if;
  update public.grupper x
  set status = case when arkiver_gruppe.arkivert then 'arkivert' else 'aktiv' end, endret_kl = now()
  where x.id = g.id;
end;
$function$;

CREATE OR REPLACE FUNCTION public.arkiver_ide(ide uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform intern.krev_idebehandling(arkiver_ide.ide);
  perform intern.las_apen_ide(arkiver_ide.ide);
  update public.ideer set arkivert_kl = now() where id = arkiver_ide.ide;
  perform intern.varsle_gruppeidebehandling(arkiver_ide.ide, 'ikke_aktuell');
end;
$function$;

CREATE OR REPLACE FUNCTION public.arkiver_stoff(stoff text, arkivert boolean)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  bruker uuid := intern.krev_registerbruker();
  naa text := (select s.status from public.stoffstatus s where s.stoff = arkiver_stoff.stoff for update);
begin
  if naa is not null and naa <> 'arkivert' then
    raise exception 'Fagsiden er slettet.' using errcode = '22023';
  end if;
  if arkiver_stoff.arkivert then
    insert into public.stoffstatus (stoff, status, endret_av)
    values (arkiver_stoff.stoff, 'arkivert', bruker)
    on conflict on constraint stoffstatus_pkey do nothing;
  else
    delete from public.stoffstatus s where s.stoff = arkiver_stoff.stoff and s.status = 'arkivert';
  end if;
end;
$function$;

CREATE OR REPLACE FUNCTION public.arkiver_stoffkategori(kategori uuid, arkivert boolean)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  rad public.stoffkategorier;
begin
  perform intern.krev_registerbruker();
  rad := intern.laas_stoffkategori(arkiver_stoffkategori.kategori);
  if arkiver_stoffkategori.arkivert = (rad.arkivert_kl is not null) then
    return;
  end if;
  if not arkiver_stoffkategori.arkivert and rad.forelder_id is not null then
    perform intern.krev_kategoriforelder(rad.forelder_id);
  end if;
  update public.stoffkategorier k
  set arkivert_kl = case when arkiver_stoffkategori.arkivert then now() end,
      posisjon = case when arkiver_stoffkategori.arkivert then k.posisjon else 2147483646 end
  where k.id = rad.id;
  perform intern.ordne_stoffkategorier(rad.forelder_id);
end;
$function$;

CREATE OR REPLACE FUNCTION public.arkiver_varsler(varsler uuid[], til timestamp with time zone)
 RETURNS uuid[]
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  bruker uuid := (select auth.uid());
  arkiverte uuid[];
begin
  perform intern.krev_aktivt_medlemskap();
  if bruker is null then
    raise exception 'Bare innloggede har varsler.' using errcode = '42501';
  end if;
  with arkivert as (
    update public.varsler v
    set arkivert_kl = now(),
        lest_kl = coalesce(v.lest_kl, now())
    where v.mottaker_id = bruker
      and v.arkivert_kl is null
      and v.id = any (arkiver_varsler.varsler)
      and (v.lest_kl is not null or v.oppdatert_kl <= least(arkiver_varsler.til, now()))
    returning v.id
  )
  select coalesce(array_agg(a.id), '{}') into arkiverte from arkivert a;
  return arkiverte;
end;
$function$;

CREATE OR REPLACE FUNCTION public.avslutt_gruppemedlemskap(gruppe uuid, bruker uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  g public.grupper := intern.las_gruppe(avslutt_gruppemedlemskap.gruppe, 'Medlemskap i gruppen avsluttet');
begin
  if not exists (
    select 1 from public.gruppemedlemskap m
    where m.gruppe_id = g.id and m.bruker_id = avslutt_gruppemedlemskap.bruker and m.status <> 'avsluttet'
  ) and (avslutt_gruppemedlemskap.bruker = (select auth.uid()) or intern.kan_styre_gruppe(g.id)) then
    return intern.gruppesvar(g.id, avslutt_gruppemedlemskap.bruker);
  end if;
  perform intern.krev_gruppemyndighet(
    (select auth.uid()), g, avslutt_gruppemedlemskap.bruker,
    case when avslutt_gruppemedlemskap.bruker = (select auth.uid()) then 'forlat' else 'fjern' end
  );
  update public.gruppemedlemskap m set status = 'avsluttet', til = now()
  where m.gruppe_id = g.id and m.bruker_id = avslutt_gruppemedlemskap.bruker and m.status <> 'avsluttet';
  return intern.gruppesvar(g.id, avslutt_gruppemedlemskap.bruker);
end;
$function$;

CREATE OR REPLACE FUNCTION public.avslutt_medlemskap(bruker uuid, fagmiljo uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  aktor uuid := (select auth.uid());
begin
  perform intern.krev_aktivt_medlemskap();
  perform intern.las_tilgang(aktor, 'Medlemskap avsluttet i administrasjonen');
  perform intern.krev_medlemskapsmyndighet(aktor, avslutt_medlemskap.bruker, avslutt_medlemskap.fagmiljo, 'avslutt');

  update public.fagmiljoadministratorer a set til = now()
  where a.bruker_id = avslutt_medlemskap.bruker and a.fagmiljo_id = avslutt_medlemskap.fagmiljo and a.til is null;

  update public.medlemskap m set status = 'deaktivert', til = now()
  where m.bruker_id = avslutt_medlemskap.bruker and m.fagmiljo_id = avslutt_medlemskap.fagmiljo
    and m.status <> 'deaktivert';

  update public.medlemskap m set primaer = true
  where m.id = (
      select x.id from public.medlemskap x
      join public.fagmiljoer f on f.id = x.fagmiljo_id
      where x.bruker_id = avslutt_medlemskap.bruker and x.status = 'aktiv'
      order by (f.status = 'aktiv') desc, x.fra, x.id
      limit 1
    )
    and not exists (
      select 1 from public.medlemskap y
      where y.bruker_id = avslutt_medlemskap.bruker and y.status = 'aktiv' and y.primaer
    );

  return intern.medlemskapssvar(bruker, fagmiljo);
end;
$function$;

CREATE OR REPLACE FUNCTION public.avvis_forslag(forslag uuid, begrunnelse text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  t text := intern.behandlertekst(avvis_forslag.begrunnelse, true, 'Begrunnelsen');
  f public.endringsforslag := intern.krev_forslag_til_behandling(avvis_forslag.forslag);
begin
  f := intern.ta_hvis_nytt(f);
  perform intern.forslagsovergang(f.id, array['under_behandling', 'venter_pa_forslagsstiller'], 'avvist', 'avvist', t);
  update public.endringsforslag e
    set vedtak_av = auth.uid(), vedtak_kl = now(), vedtak_begrunnelse = t, behandler_id = coalesce(e.behandler_id, auth.uid())
    where e.id = f.id;
end;
$function$;

CREATE OR REPLACE FUNCTION public.be_om_presisering(forslag uuid, tekst text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  t text := intern.behandlertekst(be_om_presisering.tekst, true, 'Spørsmålet');
  f public.endringsforslag := intern.krev_forslag_til_behandling(be_om_presisering.forslag);
begin
  f := intern.ta_hvis_nytt(f);
  perform intern.forslagsovergang(f.id, array['under_behandling'], 'venter_pa_forslagsstiller', 'presisering_bedt', t);
end;
$function$;

CREATE OR REPLACE FUNCTION public.beslutt_fagsak(sak bigint, versjon integer, valg text, merknad text DEFAULT NULL::text)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  rad public.kildefunn;
  v text := beslutt_fagsak.valg;
  m text := nullif(btrim(coalesce(beslutt_fagsak.merknad, '')), '');
  b jsonb;
  sperren uuid;
  til text;
begin
  perform intern.krev_systemarkitekt('Bare systemarkitektene kan ta stilling til kildesakene.');
  select * into rad from public.kildefunn k where k.id = beslutt_fagsak.sak for update;
  if not found then
    raise exception 'Saken finnes ikke.' using errcode = 'PT409';
  end if;
  if rad.versjon <> beslutt_fagsak.versjon then
    return 'endret';
  end if;
  if rad.tilstand <> 'beslutning' or rad.sporsmal is null or rad.nytt_innhold_kl is not null then
    raise exception 'Saken venter ikke på en beslutning. Hent sakene på nytt.' using errcode = 'PT409';
  end if;
  if v is null or not exists (select 1 from jsonb_array_elements(rad.sporsmal -> 'valg') x where x ->> 'valg' = v) then
    raise exception 'Valget tilbys ikke i denne saken.' using errcode = '22023';
  end if;
  if m is not null and char_length(m) > 2000 then
    raise exception 'Merknaden kan ha høyst 2000 tegn.' using errcode = '22023';
  end if;

  til := case when v = 'utsett' then 'beslutning' else 'oppfolging' end;
  update public.kildefunn k
  set valg = v, valg_merknad = m, valg_av = (select auth.uid()), valg_kl = now(), tilstand = til, versjon = k.versjon + 1, endret_kl = now()
  where k.id = rad.id;
  perform intern.kildesak_hendelse(rad.id, 'beslutning', rad.tilstand, til, (select auth.uid()), null,
    jsonb_build_object('valg', v, 'merknad', m, 'sporsmal', rad.sporsmal));

  if v = 'behold' then
    insert into public.kildefunn_tiltak (funn, art) values (rad.id, 'nytt_grunnlag');
  elsif v = 'revider' then
    insert into public.kildefunn_tiltak (funn, art) values (rad.id, 'ny_regelversjon');
  elsif v = 'deaktiver' then
    for b in select x from jsonb_array_elements(rad.sporsmal -> 'berorte') x loop
      select s.id into sperren from public.verktoysperrer s where s.omfang = 'regel' and s.mal = b ->> 'regel' and s.opphevet_kl is null;
      if not found then
        insert into public.verktoysperrer (omfang, mal, grunn, satt_av)
        values ('regel', b ->> 'regel', left(format('Kildesak nr. %s: %s', rad.id, rad.sporsmal ->> 'tittel'), 500), (select auth.uid()))
        returning id into sperren;
      end if;
      insert into public.kildefunn_tiltak (funn, art, regel, sperre, status, bevis, endret_av)
      values (rad.id, 'sperre', b ->> 'regel', sperren, 'kontrollert', 'Nødstoppen for regelen er aktiv.', (select auth.uid()));
    end loop;
    perform intern.kildesak_ferdig(rad.id, (select auth.uid()), null);
  end if;
  return 'registrert';
end;
$function$;

CREATE OR REPLACE FUNCTION public.blokker_bruker(bruker uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  aktor uuid := intern.krev_direktemeldinger();
begin
  if blokker_bruker.bruker = aktor then
    raise exception 'Du kan ikke blokkere deg selv.' using errcode = '22023';
  end if;
  perform intern.las_egne_chatvalg(aktor);
  if blokker_bruker.bruker is null or not (
    intern.har_blokkert(aktor, blokker_bruker.bruker)
    or exists (
      select 1 from public.direktesamtaler s
      where s.bruker_lav = least(aktor, blokker_bruker.bruker) and s.bruker_hoy = greatest(aktor, blokker_bruker.bruker)
    )
    or intern.sokbar_for(blokker_bruker.bruker, aktor)
  ) then
    raise exception 'Personen finnes ikke, eller kan ikke motta direktemeldinger.' using errcode = '42501';
  end if;
  insert into public.direktemelding_blokkeringer (blokkerer, blokkert)
  values (aktor, blokker_bruker.bruker)
  on conflict (blokkerer, blokkert) do nothing;
end;
$function$;

CREATE OR REPLACE FUNCTION public.brukere_med_stilling(stilling uuid)
 RETURNS TABLE(id uuid, username text, first_name text, last_name text, avatar_path text, updated_at timestamp with time zone, stilling_id uuid, fagmiljoer text[])
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform intern.krev_systemarkitekt();
  return query
  select p.id, p.username, p.first_name, p.last_name, p.avatar_path, p.updated_at, p.stilling_id,
    coalesce((
      select array_agg(f.navn order by f.navn)
      from public.medlemskap m
      join public.fagmiljoer f on f.id = m.fagmiljo_id
      where m.bruker_id = p.id and m.status = 'aktiv'
    ), '{}')
  from public.profiles p
  where p.stilling_id = brukere_med_stilling.stilling
  order by p.first_name, p.last_name, p.username;
end;
$function$;

CREATE OR REPLACE FUNCTION public.brukernavn_er_gyldig(brukernavn text)
 RETURNS boolean
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$
  select brukernavn is not null
     and char_length(brukernavn) between 3 and 32
     and brukernavn ~ '^[a-z0-9]+([._-][a-z0-9]+)*$'
$function$;

CREATE OR REPLACE FUNCTION public.brukernavn_normalisert(raatekst text)
 RETURNS text
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$ select lower(btrim(coalesce(raatekst, ''))) $function$;

CREATE OR REPLACE FUNCTION public.chatvarsel_hent()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  kandidater jsonb;
begin
  perform intern.rydd_chatvarselko();

  with tatt as (
    delete from intern.chatvarselko k
    where k.kl <= now() - intern.chatvarsel_ventetid()
    returning k.slag, k.samtale, k.avsender, k.kl
  )
  insert into intern.chatvarselutsendinger as u (endepunkt, slag, samtale, kl)
  select p.endepunkt, t.slag, t.samtale, max(t.kl)
  from tatt t
  cross join lateral intern.chatvarselmottakere(t.slag, t.samtale, t.avsender) m(bruker_id)
  join public.pushabonnementer p on p.bruker_id = m.bruker_id
  group by p.endepunkt, t.slag, t.samtale
  on conflict (endepunkt, slag, samtale) do update
    set kl = greatest(u.kl, excluded.kl), forsok = 0;

  with klare as (
    select u.endepunkt, u.slag, u.samtale
    from intern.chatvarselutsendinger u
    where u.neste_kl <= now() and u.forsok < intern.chatvarsel_maks_forsok()
    order by u.neste_kl
    limit 500
    for update skip locked
  ),
  tatt as (
    update intern.chatvarselutsendinger u
    set forsok = u.forsok + 1, neste_kl = now() + intern.chatvarsel_laas()
    from klare k
    where (u.endepunkt, u.slag, u.samtale) = (k.endepunkt, k.slag, k.samtale)
    returning u.endepunkt, u.slag, u.samtale, u.kl
  )
  select coalesce(jsonb_agg(
    jsonb_build_object(
      'endepunkt', t.endepunkt,
      'p256dh', p.p256dh,
      'auth', p.auth,
      'mottaker', p.bruker_id,
      'slag', t.slag,
      'samtale', t.samtale,
      'gruppenavn', g.navn,
      'kl', t.kl,
      'tilgang', intern.chatvarsel_har_tilgang(t.slag, t.samtale, p.bruker_id),
      'uleste', case t.slag
        when 'gruppe' then intern.gruppechat_uleste(t.samtale, p.bruker_id)
        else intern.direktesamtale_uleste(t.samtale, p.bruker_id)
      end
    )
    order by t.endepunkt, t.samtale
  ), '[]'::jsonb)
  into kandidater
  from tatt t
  join public.pushabonnementer p on p.endepunkt = t.endepunkt
  left join public.grupper g on t.slag = 'gruppe' and g.id = t.samtale;

  delete from intern.chatvarselutsendinger u
  using jsonb_to_recordset(kandidater) as x(endepunkt text, slag text, samtale uuid, kl timestamptz, tilgang boolean, uleste integer)
  where (u.endepunkt, u.slag, u.samtale) = (x.endepunkt, x.slag, x.samtale)
    and u.kl <= x.kl
    and (not x.tilgang or x.uleste <= 0);

  -- Avsenderne bare for varslene som sendes.
  return coalesce((
    select jsonb_agg((v - 'tilgang') || jsonb_build_object(
      'avsendere', intern.chatvarsel_avsendere(v ->> 'slag', (v ->> 'samtale')::uuid, (v ->> 'mottaker')::uuid)
    ))
    from jsonb_array_elements(kandidater) v
    where (v ->> 'tilgang')::boolean and (v ->> 'uleste')::integer > 0
  ), '[]'::jsonb);
end;
$function$;

CREATE OR REPLACE FUNCTION public.chatvarsel_kvitter(utfall jsonb)
 RETURNS void
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
  delete from public.pushabonnementer p
  using intern.chatvarselsvar(chatvarsel_kvitter.utfall) r
  where r.svar = 'borte' and p.endepunkt = r.endepunkt;

  delete from intern.chatvarselutsendinger u
  using intern.chatvarselsvar(chatvarsel_kvitter.utfall) r
  where r.svar in ('sendt', 'hoppet')
    and (u.endepunkt, u.slag, u.samtale) = (r.endepunkt, r.slag, r.samtale)
    and u.kl <= r.kl;

  update intern.chatvarselutsendinger u
  set neste_kl = case when r.svar = 'feil' then now() + u.forsok * u.forsok * interval '1 second' else now() end,
      forsok = case when r.svar = 'feil' then u.forsok else 0 end
  from intern.chatvarselsvar(chatvarsel_kvitter.utfall) r
  where r.svar in ('sendt', 'hoppet', 'feil')
    and (u.endepunkt, u.slag, u.samtale) = (r.endepunkt, r.slag, r.samtale);
$function$;

CREATE OR REPLACE FUNCTION public.cypinfo_avbryt_synk(synk bigint, feil text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform cypinfo.pagaende(synk);
  update cypinfo.synkroniseringer set
    status = 'feilet',
    avsluttet_kl = now(),
    feil = left(cypinfo_avbryt_synk.feil, 2000)
  where id = synk;
end;
$function$;

CREATE OR REPLACE FUNCTION public.cypinfo_forrige_synk()
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select jsonb_build_object('gener', coalesce(jsonb_object_agg(l.cypinfo_id, coalesce(l.data -> 'gener', '[]')), '{}'))
  from cypinfo.legemiddel l
  where l.utgatt_kl is null
$function$;

CREATE OR REPLACE FUNCTION public.cypinfo_fullfor_synk(synk bigint, innhold jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  e record;
  rader jsonb;
  pv integer := (innhold ->> 'parserversjon')::integer;
  inn integer;
  unike integer;
  aktive integer;
  nye integer;
  endrede integer;
  utgatte integer;
  noe_endret boolean := false;
  ny_status text;
  opptelling jsonb := '{}';
  rapport jsonb := case when jsonb_typeof(innhold -> 'rapport') = 'object' then innhold -> 'rapport' else '{}' end;
  merknader jsonb := case when jsonb_typeof(rapport -> 'merknader') = 'array' then rapport -> 'merknader' else '[]' end;
begin
  perform cypinfo.pagaende(synk);
  if pv is null then
    raise exception 'Parserversjonen mangler.' using errcode = '22023';
  end if;

  for e in select navn, minste_andel from cypinfo.entiteter order by navn loop
    rader := innhold -> 'entiteter' -> e.navn -> 'rader';
    if jsonb_typeof(rader) is distinct from 'array' then
      raise exception 'Uttrekket mangler typen %.', e.navn using errcode = '22023';
    end if;
    if exists (
      select 1 from jsonb_array_elements(rader) r
      where jsonb_typeof(r -> 'id') is distinct from 'string'
         or char_length(r ->> 'id') not between 1 and 200
         or jsonb_typeof(r -> 'data') is distinct from 'object'
    ) then
      raise exception 'Radene av typen % har feil form.', e.navn using errcode = '22023';
    end if;

    select count(*), count(distinct r ->> 'id') into inn, unike from jsonb_array_elements(rader) r;
    if inn <> unike then
      raise exception 'Typen % har samme ID flere ganger.', e.navn using errcode = '22023';
    end if;

    execute format('select count(*) from cypinfo.%I where utgatt_kl is null', e.navn) into aktive;
    if inn = 0 or inn < ceil(aktive * e.minste_andel) then
      raise exception 'Uttrekket ser ufullstendig ut: % rader av typen %, mot % i dag.', inn, e.navn, aktive
        using errcode = '22023';
    end if;

    execute format(
      $sql$
        select
          count(*) filter (where t.cypinfo_id is null),
          count(*) filter (where t.cypinfo_id is not null
                             and (t.hash <> md5((r -> 'data')::text || coalesce(nullif(r -> 'raa', 'null')::text, ''))
                                  or t.utgatt_kl is not null))
        from jsonb_array_elements($1) r
        left join cypinfo.%I t on t.cypinfo_id = r ->> 'id'
      $sql$, e.navn)
    into nye, endrede
    using rader;

    execute format(
      $sql$
        insert into cypinfo.%1$I as t
          (cypinfo_id, data, raa, hash, parserversjon, forst_sett_kl, sist_endret_kl, sist_sett_synk)
        select r ->> 'id', r -> 'data', nullif(r -> 'raa', 'null'),
               md5((r -> 'data')::text || coalesce(nullif(r -> 'raa', 'null')::text, '')), $3, now(), now(), $1
        from jsonb_array_elements($2) r
        on conflict (cypinfo_id) do update set
          data = excluded.data,
          raa = excluded.raa,
          hash = excluded.hash,
          parserversjon = excluded.parserversjon,
          sist_endret_kl = case
            when t.hash is distinct from excluded.hash or t.utgatt_kl is not null then now()
            else t.sist_endret_kl
          end,
          sist_sett_synk = $1,
          utgatt_kl = null
        where t.hash is distinct from excluded.hash
           or t.utgatt_kl is not null
           or t.parserversjon is distinct from excluded.parserversjon
      $sql$, e.navn)
    using synk, rader, pv;

    -- Det som er aktivt og ikke er med i uttrekket, er utgått.
    execute format(
      $sql$
        update cypinfo.%I t set utgatt_kl = now(), sist_endret_kl = now()
        where t.utgatt_kl is null
          and not exists (select 1 from jsonb_array_elements($1) r where r ->> 'id' = t.cypinfo_id)
      $sql$, e.navn)
    using rader;
    get diagnostics utgatte = row_count;

    noe_endret := noe_endret or nye > 0 or endrede > 0 or utgatte > 0;
    opptelling := opptelling || jsonb_build_object(e.navn, jsonb_build_object(
      'inn', inn, 'nye', nye, 'endrede', endrede, 'utgatte', utgatte,
      'forkastet', coalesce((innhold -> 'entiteter' -> e.navn ->> 'forkastet')::integer, 0)));
  end loop;

  -- FEST-ID-er CYPinfo oppgir som ikke er et aktivt virkestoff i FEST-kopien.
  -- Bare når kopien har noe; ellers er det ingenting å sammenligne med.
  if exists (select 1 from legemiddeldata.virkestoff) then
    merknader := merknader || coalesce((
      select jsonb_agg(format('FEST-ID-en %s for «%s» er ikke et aktivt virkestoff i FEST.', f.id, l.data ->> 'navn')
                       order by l.data ->> 'navn', f.id)
      from cypinfo.legemiddel l
      cross join lateral jsonb_array_elements_text(coalesce(l.data -> 'fest', '[]')) f (id)
      where l.utgatt_kl is null
        and not exists (select 1 from legemiddeldata.virkestoff v where v.fest_id = f.id and v.utgatt_kl is null)), '[]');
  end if;

  ny_status := case when noe_endret then 'fullfort' else 'uendret' end;
  opptelling := opptelling || jsonb_build_object(
    'kall', coalesce((innhold ->> 'kall')::integer, 0),
    'uavklarte', case when jsonb_typeof(rapport -> 'uavklarte') = 'array' then rapport -> 'uavklarte' else '[]' end,
    'merknader', merknader);
  update cypinfo.synkroniseringer set
    status = ny_status,
    avsluttet_kl = now(),
    parserversjon = pv,
    antall = opptelling
  where id = synk;

  return jsonb_build_object('status', ny_status, 'antall', opptelling);
end;
$function$;

CREATE OR REPLACE FUNCTION public.cypinfo_start_synk(utlost_av text DEFAULT 'cron'::text)
 RETURNS bigint
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  ny bigint;
begin
  update cypinfo.synkroniseringer
  set status = 'feilet', avsluttet_kl = now(), feil = 'Avbrutt uten å bli fullført.'
  where status = 'pagar' and startet_kl < now() - interval '30 minutes';

  begin
    insert into cypinfo.synkroniseringer (utlost_av) values (coalesce(cypinfo_start_synk.utlost_av, 'cron'))
    returning id into ny;
  exception when unique_violation then
    raise exception 'En synkronisering fra CYPinfo pågår allerede.' using errcode = 'PT409';
  end;
  return ny;
end;
$function$;

CREATE OR REPLACE FUNCTION public.datakilder_status(antall integer DEFAULT 200)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform intern.krev_systemarkitekt('Bare for systemarkitektene.');

  return (
    with kjoringer as (
      -- FEST: versjonen er når DMP laget uttrekket (`HentetDato`).
      select 'fest' as kilde, s.id, s.status, s.utlost_av, s.startet_kl, s.avsluttet_kl,
             to_char(s.kildedato, 'YYYY-MM-DD"T"HH24:MI:SS') as versjon, s.antall, s.feil
      from legemiddeldata.synkroniseringer s
      where s.kilde = 'FEST'
      union all
      select 'pubchem', s.id, s.status, s.utlost_av, s.startet_kl, s.avsluttet_kl,
             s.parserversjon::text, s.antall, s.feil
      from pubchem.synkroniseringer s
      union all
      select 'farmakologiportalen', s.id, s.status, s.utlost_av, s.startet_kl, s.avsluttet_kl,
             s.parserversjon::text, s.antall, s.feil
      from farmakologiportalen.synkroniseringer s
      union all
      select 'cypinfo', s.id, s.status, s.utlost_av, s.startet_kl, s.avsluttet_kl,
             s.parserversjon::text, s.antall, s.feil
      from cypinfo.synkroniseringer s
    ),
    siste as (
      select k.*, row_number() over (partition by k.kilde order by k.id desc) as nr
      from kjoringer k
    ),
    opptalt as (
      select e.kilde, e.synk_id,
             jsonb_build_object(
               'klinisk', count(*) filter (where e.niva = 'klinisk' and e.art <> 'grunnlag'),
               'metadata', count(*) filter (where e.niva = 'metadata' and e.art <> 'grunnlag'),
               'grunnlag', count(*) filter (where e.art = 'grunnlag')) as endringer
      from datakilder.endringer e
      where e.synk_id is not null
      group by e.kilde, e.synk_id
    )
    select jsonb_build_object(
      'kjoringer', coalesce((
        select jsonb_agg(jsonb_build_object(
          'kilde', s.kilde, 'id', s.id, 'status', s.status, 'utlost_av', s.utlost_av,
          'startet_kl', s.startet_kl, 'avsluttet_kl', s.avsluttet_kl,
          'versjon', s.versjon, 'antall', s.antall, 'feil', s.feil,
          'endringer', coalesce(o.endringer, '{"klinisk": 0, "metadata": 0, "grunnlag": 0}'))
          order by s.kilde, s.id desc)
        from siste s
        left join opptalt o on o.kilde = s.kilde and o.synk_id = s.id
        where s.nr <= 10), '[]'),
      -- Det siste som er kjent om hver kilde, også når siste kjøring ikke
      -- fikk oppgitt versjonen.
      'kilder', coalesce((
        select jsonb_object_agg(k.kilde, jsonb_build_object(
          'versjon', (select v.versjon from kjoringer v
                      where v.kilde = k.kilde and v.status not in ('pagar', 'feilet') and v.versjon is not null
                      order by v.id desc limit 1),
          -- Også når den er eldre enn de ti kjøringene over. Bare en henting
          -- som lyktes helt, teller; en delvis er en feil i «Datakilder».
          'sist_vellykket_kl', (select coalesce(v.avsluttet_kl, v.startet_kl) from kjoringer v
                                where v.kilde = k.kilde and v.status in ('fullfort', 'uendret')
                                order by v.id desc limit 1)))
        from (select distinct kilde from kjoringer) k), '{}'),
      -- Grensen gjelder hver kilde for seg, så mange endringer i den ene ikke
      -- skyver den andre ut. Bare kildene over er med: endringene fra kilder
      -- som er tatt ut (ClinPGx og CPIC), står i tabellen, men sendes ikke.
      'endringer', coalesce((
        select jsonb_agg(to_jsonb(e) - 'txid' - 'nr' order by e.registrert_kl desc, e.id desc)
        from (
          select e.*, row_number() over (partition by e.kilde order by e.registrert_kl desc, e.id desc) as nr
          from datakilder.endringer e
          where e.kilde in (select k.kilde from kjoringer k)
        ) e
        where e.nr <= least(greatest(coalesce(datakilder_status.antall, 200), 1), 1000)), '[]')
    )
  );
end;
$function$;

CREATE OR REPLACE FUNCTION public.demp_direktesamtale(samtale uuid, dempet boolean)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  aktor uuid := intern.krev_direktemeldinger();
  s public.direktesamtaler := intern.krev_direktesamtale(demp_direktesamtale.samtale, aktor);
begin
  perform intern.egen_direktestatus(s.id, aktor);
  update public.direktesamtale_status st
  set dempet = coalesce(demp_direktesamtale.dempet, false)
  where st.samtale_id = s.id and st.bruker_id = aktor;
end;
$function$;

CREATE OR REPLACE FUNCTION public.direktelenke(slag text, id uuid, kommentar uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select intern.krev_aktivt_medlemskap();
  select case direktelenke.slag
    when 'diskusjon' then (
      select jsonb_build_object(
        'slag', 'diskusjon',
        'id', d.id,
        'side', d.side,
        'tittel', d.tittel,
        'kategori', (
          select jsonb_build_object('navn', k.navn, 'emoji', k.emoji)
          from public.diskusjonskategorier k where k.id = d.kategori_id
        ),
        'forfatter', intern.direktelenke_forfatter(d.forfatter_id),
        'opprettet_kl', d.opprettet_kl,
        'tekst', d.tekst,
        'skjult', d.skjult_kl is not null,
        'arkivert_kl', d.arkivert_kl,
        'kommentarer', (
          select count(*) from public.diskusjonskommentarer k
          where k.diskusjon_id = d.id and not k.slettet
        ),
        'kommentar', (
          select jsonb_build_object(
            'id', k.id,
            'forfatter', intern.direktelenke_forfatter(k.forfatter_id),
            'opprettet_kl', k.opprettet_kl,
            'tekst', k.tekst,
            'slettet', k.slettet,
            'skjult', k.skjult_kl is not null
          )
          from public.diskusjonskommentarer k
          where k.id = direktelenke.kommentar and k.diskusjon_id = d.id
        )
      )
      from public.diskusjoner d
      where d.id = direktelenke.id
        and intern.kan_lese_rekkevidde(d.omfang, d.fagmiljo_id, d.gruppe_id)
        and (direktelenke.kommentar is null or exists (
          select 1 from public.diskusjonskommentarer k
          where k.id = direktelenke.kommentar and k.diskusjon_id = d.id
        ))
    )
    when 'ide' then (
      select jsonb_build_object(
        'slag', 'ide',
        'id', i.id,
        'tittel', i.tittel,
        'idekategori', i.kategori,
        'gruppe', (select jsonb_build_object('id', g.id, 'navn', g.navn) from public.grupper g where g.id = i.gruppe_id),
        'forfatter', intern.direktelenke_forfatter(i.forfatter_id),
        'opprettet_kl', i.opprettet_kl,
        'tekst', i.tekst,
        'arkivert_kl', i.arkivert_kl,
        'overfort', exists (select 1 from public.oppgaver o where o.ide_id = i.id),
        'gruppeoppgave', exists (select 1 from public.gruppeoppgaver o where o.ide_id = i.id),
        'kommentarer', (
          select count(*) from public.idekommentarer k
          where k.ide_id = i.id and not k.slettet
        ),
        'kommentar', (
          select jsonb_build_object(
            'id', k.id,
            'forfatter', intern.direktelenke_forfatter(k.forfatter_id),
            'opprettet_kl', k.opprettet_kl,
            'tekst', k.tekst,
            'slettet', k.slettet,
            'skjult', false
          )
          from public.idekommentarer k
          where k.id = direktelenke.kommentar and k.ide_id = i.id
        )
      )
      from public.ideer i
      where i.id = direktelenke.id
        and intern.kan_lese_ide(i)
        and (i.gruppe_id is not null or i.arkivert_kl is null or i.arkivert_kl > now() - intern.arkivfrist())
        and (direktelenke.kommentar is null or exists (
          select 1 from public.idekommentarer k
          where k.id = direktelenke.kommentar and k.ide_id = i.id
        ))
    )
  end
  where (select auth.uid()) is not null
$function$;

CREATE OR REPLACE FUNCTION public.direktesamtale_endringer(samtale uuid, etter bigint, antall integer DEFAULT 200)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  aktor uuid := intern.krev_direktemeldinger();
  n int := least(greatest(coalesce(direktesamtale_endringer.antall, 200), 1), 500);
  s public.direktesamtaler := intern.krev_direktesamtale(direktesamtale_endringer.samtale, aktor);
  kan_skrive boolean := intern.direktesperre(aktor, intern.direkte_motpart(s, aktor)) is null;
begin
  return (
    with endret as (
      select m.*
      from public.direktemeldinger m
      where m.samtale_id = s.id
        and m.endring > coalesce(direktesamtale_endringer.etter, 0)
        and m.skrevet_kl >= now() - intern.direktemelding_lagringstid()
      order by m.endring
      limit n + 1
    ),
    svar as (
      select * from endret order by endret.endring limit n
    )
    select jsonb_build_object(
      'meldinger', coalesce((
        select jsonb_agg(intern.direktemelding_json(x, kan_skrive) order by x.endring) from svar x
      ), '[]'::jsonb),
      'siste_endring', case
        when (select count(*) from endret) > n then (select max(x.endring) from svar x)
        else greatest(s.siste_endring, coalesce(direktesamtale_endringer.etter, 0))
      end,
      'flere', (select count(*) from endret) > n,
      -- Meldinger skrevet før dette er utgått; en åpen samtale fjerner dem.
      'frist', now() - intern.direktemelding_lagringstid(),
      'kan_skrive', kan_skrive,
      'direkte', intern.direktesamtale_meta(s, aktor)
    )
  );
end;
$function$;

CREATE OR REPLACE FUNCTION public.diskusjon_er_apen(diskusjon uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select intern.krev_aktivt_medlemskap();
  select exists (
    select 1 from public.diskusjoner d
    where d.id = diskusjon and d.arkivert_kl is null and intern.kan_lese_rekkevidde(d.omfang, d.fagmiljo_id, d.gruppe_id)
  )
$function$;

CREATE OR REPLACE FUNCTION public.diskusjonsoversikt(side text)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  with traader as (
    select d.*, b.sett_kl
    from public.diskusjoner d
    left join public.diskusjonsbesok b on b.diskusjon_id = d.id and b.bruker_id = (select auth.uid())
    where d.side = diskusjonsoversikt.side
      and d.fagmiljo_id is not distinct from (select public.diskusjonsrom(diskusjonsoversikt.side))
  ),
  kommentarer as (
    select
      k.diskusjon_id,
      count(*) as antall,
      count(*) filter (
        where k.forfatter_id is distinct from (select auth.uid())
          and (t.sett_kl is null or k.opprettet_kl > t.sett_kl)
      ) as nye,
      max(k.opprettet_kl) as siste
    from public.diskusjonskommentarer k
    join traader t on t.id = k.diskusjon_id
    where not k.slettet
    group by k.diskusjon_id
  ),
  hjerter as (
    select h.diskusjon_id, count(*) as antall, bool_or(h.bruker_id = (select auth.uid())) as mitt
    from public.diskusjonshjerter h
    join traader t on t.id = h.diskusjon_id
    where h.kommentar_id is null
    group by h.diskusjon_id
  )
  select jsonb_build_object(
    'kan_moderere', public.kan_moderere_diskusjoner(diskusjonsoversikt.side),
    'kategorier', coalesce((
      select jsonb_agg(jsonb_build_object(
          'id', k.id,
          'navn', k.navn,
          'emoji', k.emoji,
          'posisjon', k.posisjon
        ) order by k.posisjon, k.opprettet_kl, k.id)
      from public.diskusjonskategorier k
      where k.side = diskusjonsoversikt.side
        and k.fagmiljo_id is not distinct from (select public.diskusjonsrom(diskusjonsoversikt.side))
    ), '[]'::jsonb),
    'diskusjoner', coalesce((
      select jsonb_agg(jsonb_build_object(
          'id', t.id,
          'kategori_id', t.kategori_id,
          'forfatter_id', t.forfatter_id,
          'tittel', t.tittel,
          'posisjon', t.posisjon,
          'opprettet_kl', t.opprettet_kl,
          'arkivert_kl', t.arkivert_kl,
          'siste_kl', greatest(t.opprettet_kl, k.siste),
          'kommentarer', coalesce(k.antall, 0),
          'nye_kommentarer', coalesce(k.nye, 0),
          'usett', (t.sett_kl is null and t.forfatter_id is distinct from (select auth.uid())) or coalesce(k.nye, 0) > 0,
          'hjerter', coalesce(h.antall, 0),
          'mitt_hjerte', coalesce(h.mitt, false)
        ) order by t.posisjon, t.opprettet_kl, t.id)
      from traader t
      left join kommentarer k on k.diskusjon_id = t.id
      left join hjerter h on h.diskusjon_id = t.id
    ), '[]'::jsonb)
  )
$function$;

CREATE OR REPLACE FUNCTION public.diskusjonsrom(side text)
 RETURNS uuid
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select case
    when intern.er_diskusjonsside(diskusjonsrom.side) and intern.har_aktivt_medlemskap((select auth.uid()))
      then intern.diskusjonsrom(diskusjonsrom.side)
  end
$function$;

CREATE OR REPLACE FUNCTION public.diskusjonstekster(side text)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  select coalesce(jsonb_agg(jsonb_build_object(
      'id', d.id,
      'tittel', d.tittel,
      'tekster', to_jsonb(array_remove(array[d.tekst], null)) || coalesce((
        select jsonb_agg(k.tekst order by k.opprettet_kl, k.id)
        from public.diskusjonskommentarer k
        where k.diskusjon_id = d.id and k.tekst is not null
      ), '[]'::jsonb)
    ) order by d.posisjon, d.opprettet_kl, d.id), '[]'::jsonb)
  from public.diskusjoner d
  where d.side = diskusjonstekster.side
    and d.fagmiljo_id is not distinct from (select public.diskusjonsrom(diskusjonstekster.side))
$function$;

CREATE OR REPLACE FUNCTION public.diskusjonstraad(diskusjon uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  with hjerter as (
    select h.kommentar_id, count(*) as antall, bool_or(h.bruker_id = (select auth.uid())) as mitt
    from public.diskusjonshjerter h
    where h.diskusjon_id = diskusjonstraad.diskusjon
    group by h.kommentar_id
  ),
  skjulte as (
    select s.kommentar_id
    from public.diskusjon_skjulte_tekster s
    where s.diskusjon_id = diskusjonstraad.diskusjon
  )
  select jsonb_build_object(
    'id', d.id,
    'side', d.side,
    'kan_moderere', public.kan_moderere_diskusjon(d.id),
    'kategori_id', d.kategori_id,
    'forfatter_id', d.forfatter_id,
    'tittel', d.tittel,
    'tekst', d.tekst,
    'skjult', d.skjult_kl is not null,
    'kan_vises', d.skjult_kl is not null and exists (select 1 from skjulte s where s.kommentar_id is null),
    'opprettet_kl', d.opprettet_kl,
    'endret_kl', d.endret_kl,
    'arkivert_kl', d.arkivert_kl,
    'lest_kl', now(),
    'sist_sett', (
      select b.sett_kl from public.diskusjonsbesok b
      where b.diskusjon_id = d.id and b.bruker_id = (select auth.uid())
    ),
    'hjerter', coalesce((select h.antall from hjerter h where h.kommentar_id is null), 0),
    'mitt_hjerte', coalesce((select h.mitt from hjerter h where h.kommentar_id is null), false),
    'kommentarer', coalesce((
      select jsonb_agg(jsonb_build_object(
          'id', k.id,
          'forelder_id', k.forelder_id,
          'forfatter_id', k.forfatter_id,
          'tekst', k.tekst,
          'slettet', k.slettet,
          'skjult', k.skjult_kl is not null,
          'kan_vises', k.skjult_kl is not null and exists (select 1 from skjulte s where s.kommentar_id = k.id),
          'opprettet_kl', k.opprettet_kl,
          'endret_kl', k.endret_kl,
          'hjerter', case when k.slettet then 0 else coalesce(h.antall, 0) end,
          'mitt_hjerte', case when k.slettet then false else coalesce(h.mitt, false) end
        ) order by k.opprettet_kl, k.id)
      from public.diskusjonskommentarer k
      left join hjerter h on h.kommentar_id = k.id
      where k.diskusjon_id = d.id
    ), '[]'::jsonb)
  )
  from public.diskusjoner d
  where d.id = diskusjonstraad.diskusjon
$function$;

CREATE OR REPLACE FUNCTION public.endre_direktemelding(melding uuid, tekst text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  aktor uuid := intern.krev_direktemeldinger();
  m public.direktemeldinger := intern.krev_direktemelding(endre_direktemelding.melding, aktor);
  s public.direktesamtaler;
  t text;
begin
  if m.forfatter_id is distinct from aktor then
    raise exception 'Bare den som skrev meldingen, kan endre den.' using errcode = '42501';
  end if;
  t := intern.gyldig_meldingstekst(endre_direktemelding.tekst);
  s := intern.krev_direktesamtale(m.samtale_id, aktor);
  perform intern.las_direktevilkar(s.bruker_lav, s.bruker_hoy);
  select * into s from public.direktesamtaler x where x.id = s.id for update;
  m := intern.krev_direktemelding(endre_direktemelding.melding, aktor);
  if m.slettet_kl is not null then
    raise exception 'Meldingen er slettet og kan ikke endres.' using errcode = 'PT409';
  end if;
  perform intern.krev_aktivt_medlemskap();
  perform intern.krev_uten_direktesperre(aktor, intern.direkte_motpart(s, aktor));
  if t is distinct from m.tekst then
    s := intern.neste_direkteendring(s.id, false);
    update public.direktemeldinger x
    set tekst = t, redigert_kl = now(), endring = s.siste_endring
    where x.id = m.id;
    perform intern.ny_endring_for_direktesvar(s.id, m.id);
  end if;
  return intern.direktemelding_svar(m.id, aktor);
end;
$function$;

CREATE OR REPLACE FUNCTION public.endre_diskusjonskategori(kategori uuid, navn text, emoji text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform intern.krev_innlogget();
  update public.diskusjonskategorier k
  set navn = btrim(endre_diskusjonskategori.navn), emoji = btrim(endre_diskusjonskategori.emoji)
  where k.id = endre_diskusjonskategori.kategori and intern.kan_lese_rekkevidde(k.omfang, k.fagmiljo_id, k.gruppe_id);
  if not found then
    raise exception 'Kategorien finnes ikke lenger.' using errcode = 'P0002';
  end if;
end;
$function$;

CREATE OR REPLACE FUNCTION public.endre_epost(bruker uuid, epost text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  aktor uuid := (select auth.uid());
  ny text;
begin
  perform intern.krev_aktivt_medlemskap();
  perform intern.las_tilgang(aktor, 'Ny e-postadresse til kontoen');
  perform intern.krev_myndighet_over(aktor, endre_epost.bruker, 'epost');
  ny := intern.sett_epost(endre_epost.bruker, endre_epost.epost, true);
  return jsonb_build_object('bruker', endre_epost.bruker, 'epost', ny, 'bekreftet', intern.epost_bekreftet(endre_epost.bruker));
end;
$function$;

CREATE OR REPLACE FUNCTION public.endre_gruppe(gruppe uuid, navn text, beskrivelse text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  g public.grupper := intern.las_gruppe(endre_gruppe.gruppe, 'Gruppen endret');
begin
  perform intern.krev_gruppemyndighet((select auth.uid()), g, null, 'endre');
  perform intern.krev_gyldig_gruppe(endre_gruppe.navn, endre_gruppe.beskrivelse);
  update public.grupper x
  set navn = btrim(coalesce(endre_gruppe.navn, '')),
      beskrivelse = btrim(coalesce(endre_gruppe.beskrivelse, '')),
      endret_kl = now()
  where x.id = g.id
    and (x.navn, x.beskrivelse) is distinct from (btrim(coalesce(endre_gruppe.navn, '')), btrim(coalesce(endre_gruppe.beskrivelse, '')));
end;
$function$;

CREATE OR REPLACE FUNCTION public.endre_gruppemelding(melding uuid, tekst text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  m public.gruppemeldinger;
  c public.gruppechatter;
  t text;
begin
  perform intern.krev_aktivt_medlemskap();
  m := intern.krev_gruppemelding(endre_gruppemelding.melding);
  c := intern.las_gruppechat(m.gruppe_id);
  m := intern.krev_gruppemelding(endre_gruppemelding.melding);
  if m.forfatter_id is distinct from (select auth.uid()) then
    raise exception 'Bare den som skrev meldingen, kan endre den.' using errcode = '42501';
  end if;
  if m.slettet_kl is not null then
    raise exception 'Meldingen er slettet og kan ikke endres.' using errcode = 'PT409';
  end if;
  t := intern.gyldig_meldingstekst(endre_gruppemelding.tekst);
  if t is distinct from m.tekst then
    c := intern.neste_gruppechatendring(c.gruppe_id, false);
    update public.gruppemeldinger x
    set tekst = t, redigert_kl = now(), endring = c.siste_endring
    where x.id = m.id;
    perform intern.ny_endring_for_gruppesvar(c.gruppe_id, m.id);
  end if;
  return intern.gruppemelding_svar(m.id);
end;
$function$;

CREATE OR REPLACE FUNCTION public.endre_gruppeoppgave(oppgave uuid, tittel text, beskrivelse jsonb, prioritet text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  o public.gruppeoppgaver := intern.las_gruppeoppgave(endre_gruppeoppgave.oppgave);
begin
  perform intern.krev_styre_gruppeoppgaver(o.gruppe_id);
  perform intern.krev_gyldig_gruppeoppgave(endre_gruppeoppgave.tittel, endre_gruppeoppgave.beskrivelse, endre_gruppeoppgave.prioritet);
  update public.gruppeoppgaver x
  set tittel = btrim(endre_gruppeoppgave.tittel),
      beskrivelse = endre_gruppeoppgave.beskrivelse,
      prioritet = endre_gruppeoppgave.prioritet,
      endret_kl = now()
  where x.id = o.id
    and (x.tittel, x.beskrivelse, x.prioritet)
      is distinct from (btrim(endre_gruppeoppgave.tittel), endre_gruppeoppgave.beskrivelse, endre_gruppeoppgave.prioritet);
end;
$function$;

CREATE OR REPLACE FUNCTION public.endre_nanomelding(melding uuid, tekst text, format jsonb DEFAULT '[]'::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  m public.nanomeldinger;
  c public.nanosamtaler;
  t text;
  f jsonb;
begin
  perform intern.krev_aktivt_medlemskap();
  m := intern.krev_nanomelding(endre_nanomelding.melding);
  c := intern.las_nanosamtale(m.samtale_id);
  m := intern.krev_nanomelding(endre_nanomelding.melding);
  if m.forfatter_id is distinct from (select auth.uid()) then
    raise exception 'Bare den som skrev meldingen, kan endre den.' using errcode = '42501';
  end if;
  if now() > m.skrevet_kl + make_interval(secs => (intern.nano_grenser() ->> 'redigering_sekunder')::int) then
    raise exception 'Meldingen kan ikke endres lenger.' using errcode = 'PT409';
  end if;
  t := intern.gyldig_nanotekst(endre_nanomelding.tekst);
  f := intern.gyldig_nanoformat(endre_nanomelding.format, char_length(t));
  if t is distinct from m.tekst or f is distinct from m.format then
    c := intern.neste_nanoendring(c.id);
    update public.nanomeldinger x
    set tekst = t, format = f, redigert_kl = now(), endring = c.siste_endring
    where x.id = m.id;
    update public.nanomeldinger x set endring = c.siste_endring where x.svar_til = m.id;
  end if;
  return intern.nanomelding_svar(m.id);
end;
$function$;

CREATE OR REPLACE FUNCTION public.endre_stoffkategori(kategori uuid, navn text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  rad public.stoffkategorier;
begin
  perform intern.krev_registerbruker();
  rad := intern.laas_stoffkategori(endre_stoffkategori.kategori);
  perform intern.krev_ledig_kategorinavn(rad.forelder_id, endre_stoffkategori.navn, rad.id);
  update public.stoffkategorier k set navn = btrim(endre_stoffkategori.navn) where k.id = rad.id;
end;
$function$;

CREATE OR REPLACE FUNCTION public.enhetsvarsel_bekreft(varsler jsonb)
 RETURNS jsonb
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
  with onsket as (
    select x.nr, x.id, x.versjon, x.endepunkt
    from jsonb_to_recordset(case when jsonb_typeof(enhetsvarsel_bekreft.varsler) = 'array' then enhetsvarsel_bekreft.varsler else '[]' end)
      as x(nr integer, id uuid, versjon integer, endepunkt text)
    where x.nr is not null and x.id is not null and x.endepunkt is not null
  ), gjeldende as materialized (
    select v.id, v.versjon, v.bruker_id, v.sendt_til,
           floor(extract(epoch from v.senest_kl - now()))::integer as levetid
    from intern.enhetsvarsler v
    where v.id in (select o.id from onsket o)
      and v.ferdig_kl is null and v.kl <= now() and v.senest_kl >= now() + interval '1 second'
      and intern.enhetsvarsel_tillatt(v)
  )
  select coalesce(jsonb_agg(jsonb_build_object('nr', o.nr, 'levetid', g.levetid) order by o.nr), '[]'::jsonb)
  from onsket o
  join gjeldende g on g.id = o.id and g.versjon = o.versjon and o.endepunkt <> all (g.sendt_til)
  where exists (select 1 from public.pushabonnementer p where p.bruker_id = g.bruker_id and p.endepunkt = o.endepunkt)
$function$;

CREATE OR REPLACE FUNCTION public.enhetsvarsel_hent()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v intern.enhetsvarsler;
  enheter jsonb;
  ut jsonb := '[]'::jsonb;
begin
  perform intern.rydd_enhetsvarsler();
  for v in
    select * from intern.enhetsvarsler x
    where x.ferdig_kl is null and x.neste_kl <= now() and x.kl <= now() and x.senest_kl >= now()
      and x.forsok < intern.chatvarsel_maks_forsok()
    order by x.neste_kl, x.id
    limit 200
    for update skip locked
  loop
    select jsonb_agg(jsonb_build_object(
      'id', v.id, 'versjon', v.versjon, 'endepunkt', p.endepunkt, 'p256dh', p.p256dh, 'auth', p.auth,
      'mottaker', v.bruker_id, 'tittel', v.tittel, 'tekst', v.tekst, 'sti', v.sti, 'merke', v.merke
    ) order by p.endepunkt)
    into enheter
    from public.pushabonnementer p
    where p.bruker_id = v.bruker_id and p.endepunkt <> all (v.sendt_til);

    if enheter is null or not intern.enhetsvarsel_tillatt(v) then
      update intern.enhetsvarsler x set ferdig_kl = now() where x.id = v.id;
    else
      update intern.enhetsvarsler x
      set forsok = x.forsok + 1, neste_kl = now() + intern.chatvarsel_laas()
      where x.id = v.id;
      ut := ut || enheter;
    end if;
  end loop;
  return ut;
end;
$function$;

CREATE OR REPLACE FUNCTION public.enhetsvarsel_kvitter(utfall jsonb)
 RETURNS void
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
  delete from public.pushabonnementer p
  using intern.enhetsvarselsvar(enhetsvarsel_kvitter.utfall) r
  where r.svar = 'borte' and p.endepunkt = r.endepunkt;

  update intern.enhetsvarsler v
  set sendt_til = (
    select coalesce(array_agg(distinct e order by e), '{}')
    from unnest(v.sendt_til || array(
      select r.endepunkt from intern.enhetsvarselsvar(enhetsvarsel_kvitter.utfall) r
      where r.id = v.id and r.versjon between v.tidsversjon and v.versjon and r.svar in ('sendt', 'hoppet')
    )) e
  )
  where v.ferdig_kl is null
    and exists (select 1 from intern.enhetsvarselsvar(enhetsvarsel_kvitter.utfall) r where r.id = v.id and r.versjon between v.tidsversjon and v.versjon);

  update intern.enhetsvarsler v
  set ferdig_kl = case when not exists (
        select 1 from public.pushabonnementer p
        where p.bruker_id = v.bruker_id and p.endepunkt <> all (v.sendt_til)
      ) then now() end,
      neste_kl = case
        when exists (
          select 1 from intern.enhetsvarselsvar(enhetsvarsel_kvitter.utfall) r
          where r.id = v.id and r.versjon between v.tidsversjon and v.versjon and r.svar = 'feil'
        ) then now() + v.forsok * v.forsok * interval '1 second'
        else now()
      end
  where v.ferdig_kl is null
    and exists (select 1 from intern.enhetsvarselsvar(enhetsvarsel_kvitter.utfall) r where r.id = v.id and r.versjon between v.tidsversjon and v.versjon);
$function$;

CREATE OR REPLACE FUNCTION public.epost_er_gyldig(epost text)
 RETURNS boolean
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$
  select epost is not null
     and char_length(epost) between 6 and 254
     and epost ~ '^[a-z0-9]+([._%+-][a-z0-9]+)*@[a-z0-9]+(-[a-z0-9]+)*(\.[a-z0-9]+(-[a-z0-9]+)*)*\.[a-z]{2,}$'
     and char_length(split_part(epost, '@', 1)) <= 64
     and lower(split_part(epost, '@', 2)) <> public.intern_auth_domene()
$function$;

CREATE OR REPLACE FUNCTION public.epost_hent()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  e intern.epostko;
  adresse text;
  ut jsonb := '[]'::jsonb;
begin
  delete from intern.epostko x where x.ferdig_kl < now() - interval '1 day';
  update intern.epostko x set ferdig_kl = now(), utfall = 'utlopt' where x.ferdig_kl is null and x.senest_kl < now();
  for e in
    select * from intern.epostko x
    where x.ferdig_kl is null and x.neste_kl <= now() and x.forsok < 5
    order by x.neste_kl, x.id
    limit 50
    for update skip locked
  loop
    select u.email into adresse from auth.users u where u.id = e.bruker_id;
    if adresse is null or adresse !~ '^[^@\s]+@[^@\s]+$'
       or not intern.varsel_tillatt(e.formal, e.bruker_id, e.nokkel, e.data, e.fagmiljo_id) then
      update intern.epostko x set ferdig_kl = now(), utfall = 'stoppet' where x.id = e.id;
    else
      update intern.epostko x set forsok = x.forsok + 1, neste_kl = now() + interval '5 minutes' where x.id = e.id;
      ut := ut || jsonb_build_array(jsonb_build_object(
        'id', e.id, 'nokkel', e.formal || ':' || e.bruker_id || ':' || e.nokkel, 'til', adresse,
        'emne', e.emne, 'tekst', e.tekst, 'lenketekst', e.lenketekst, 'sti', e.sti));
    end if;
  end loop;
  -- Fem forsøk uten svar: gis opp.
  update intern.epostko x set ferdig_kl = now(), utfall = 'feilet' where x.ferdig_kl is null and x.forsok >= 5 and x.neste_kl <= now();
  return ut;
end;
$function$;

CREATE OR REPLACE FUNCTION public.epost_klar()
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select exists (select 1 from intern.epostko x where x.ferdig_kl is null and x.neste_kl <= now())
$function$;

CREATE OR REPLACE FUNCTION public.epost_kvitter(utfall jsonb)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  update intern.epostko e
  set ferdig_kl = case when u.sendt then now() end,
      utfall = case when u.sendt then 'sendt' end,
      neste_kl = case when u.sendt then e.neste_kl else now() + (e.forsok * e.forsok) * interval '1 minute' end
  from jsonb_to_recordset(epost_kvitter.utfall) u (id uuid, sendt boolean)
  where e.id = u.id and e.ferdig_kl is null;
end;
$function$;

CREATE OR REPLACE FUNCTION public.er_admin()
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select intern.har_aktivt_medlemskap((select auth.uid())) and exists (
    select 1 from public.profiles p
    where p.id = (select auth.uid()) and p.role = 'admin'
  )
$function$;

CREATE OR REPLACE FUNCTION public.er_gruppesymbolsti(gruppe text, sti text)
 RETURNS boolean
 LANGUAGE sql
 IMMUTABLE PARALLEL SAFE STRICT
 SET search_path TO ''
AS $function$
  select split_part(sti, '/', 1) = gruppe
    and sti ~ '^[^/]+/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}[.]webp$'
$function$;

CREATE OR REPLACE FUNCTION public.er_systemarkitekt()
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select intern.har_aktivt_medlemskap((select auth.uid())) and intern.er_systemarkitekt((select auth.uid()))
$function$;

CREATE OR REPLACE FUNCTION public.finn_intervallregelsett(analyttkode text, sidetilstand objekttilstand)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  select public.utgave_som_json(u)
  from public.intervallregelsett s
  join public.objektutgaver u on u.objekt_id = s.objekt_id and u.tilstand = s.tilstand
  where s.analyttkode = finn_intervallregelsett.analyttkode and s.tilstand = sidetilstand
    and s.fagmiljo_id = (select public.mitt_arbeidsfagmiljo())
$function$;

CREATE OR REPLACE FUNCTION public.fjern_gruppeoppgave(oppgave uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  o public.gruppeoppgaver;
begin
  perform intern.krev_aktivt_medlemskap();
  if not exists (select 1 from public.gruppeoppgaver x where x.id = fjern_gruppeoppgave.oppgave) then
    return;
  end if;
  o := intern.las_gruppeoppgave(fjern_gruppeoppgave.oppgave);
  perform intern.krev_styre_gruppeoppgaver(o.gruppe_id);
  -- Varslene om oppgaven forsvinner av seg selv: en hendelse om en oppgave
  -- som ikke finnes, vises ikke (`intern.varselhendelser`).
  delete from public.gruppeoppgaver x where x.id = o.id;
end;
$function$;

CREATE OR REPLACE FUNCTION public.fjern_skjult_i_diskusjon(diskusjon uuid, kommentar uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform intern.krev_moderering(fjern_skjult_i_diskusjon.diskusjon);
  delete from public.diskusjon_skjulte_tekster s
  where s.diskusjon_id = fjern_skjult_i_diskusjon.diskusjon
    and s.kommentar_id is not distinct from fjern_skjult_i_diskusjon.kommentar;
end;
$function$;

CREATE OR REPLACE FUNCTION public.fjern_stilling(stilling uuid, erstatning uuid DEFAULT NULL::uuid)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  antall integer;
  nektet integer;
begin
  perform intern.krev_systemarkitekt();
  perform intern.las_stillingslisten();
  -- Låsen holder ute en samtidig `sett_stilling` til denne (se der).
  perform 1 from public.stillinger s where s.id = fjern_stilling.stilling for update;
  if not found then
    raise exception 'Stillingen finnes ikke lenger.' using errcode = 'P0002';
  end if;
  select count(*) into antall from public.profiles p where p.stilling_id = fjern_stilling.stilling;
  if antall > 0 then
    if fjern_stilling.erstatning is null then
      raise exception '% har denne stillingen. Velg hvilken stilling de skal ha i stedet.',
        case antall when 1 then 'Én bruker' else antall || ' brukere' end
        using errcode = 'PT409';
    end if;
    if fjern_stilling.erstatning = fjern_stilling.stilling then
      raise exception 'Velg en annen stilling som erstatning.' using errcode = '22023';
    end if;
    perform 1 from public.stillinger s where s.id = fjern_stilling.erstatning for key share;
    if not found then
      raise exception 'Stillingen du valgte som erstatning, finnes ikke lenger.' using errcode = 'P0002';
    end if;
    select count(*) into nektet from public.profiles p
    where p.stilling_id = fjern_stilling.stilling
      and intern.stillingsavslag((select auth.uid()), p.id) is not null;
    if nektet > 0 then
      raise exception '% med denne stillingen kan bare få en annen stilling av en lokal administrator i fagmiljøet. Den må endres der først.',
        case nektet when 1 then 'Én bruker' else nektet || ' brukere' end
        using errcode = '42501';
    end if;
    update public.profiles p set stilling_id = fjern_stilling.erstatning
    where p.stilling_id = fjern_stilling.stilling;
  end if;
  delete from public.stillinger s where s.id = fjern_stilling.stilling;
  return antall;
end;
$function$;

CREATE OR REPLACE FUNCTION public.fjern_stillingskategori(kategori uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform intern.krev_systemarkitekt();
  perform intern.las_stillingslisten();
  if exists (select 1 from public.stillinger s where s.kategori_id = fjern_stillingskategori.kategori) then
    raise exception 'Kategorien har stillinger. Flytt eller fjern dem først.' using errcode = 'PT409';
  end if;
  delete from public.stillingskategorier k where k.id = fjern_stillingskategori.kategori;
  if not found then
    raise exception 'Kategorien finnes ikke lenger.' using errcode = 'P0002';
  end if;
end;
$function$;

CREATE OR REPLACE FUNCTION public.fjern_tekst(slag text, id text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
$function$;

CREATE OR REPLACE FUNCTION public.fjern_tilgangsnokkel(nokkel uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  bruker uuid := (select auth.uid());
  krav jsonb := nullif(current_setting('request.jwt.claims', true), '')::jsonb;
begin
  perform intern.krev_aktivt_medlemskap();
  if not intern.okt_gjelder(bruker, krav) then
    raise exception 'Innloggingen gjelder ikke lenger. Logg inn på nytt.' using errcode = '28000';
  end if;
  perform set_config('nanomol.behold_okt', krav ->> 'session_id', true);
  perform set_config('ousfar.tilgangsgrunn', 'Fjernet av brukeren', true);
  delete from auth.webauthn_credentials c where c.id = fjern_tilgangsnokkel.nokkel and c.user_id = bruker;
  if not found then
    raise exception 'Fant ikke nøkkelen.' using errcode = 'P0002';
  end if;
  perform set_config('nanomol.behold_okt', '', true);
  perform set_config('ousfar.tilgangsgrunn', '', true);
end;
$function$;

CREATE OR REPLACE FUNCTION public.flytt_diskusjon(diskusjon uuid, kategori uuid, indeks integer)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  traad public.diskusjoner;
begin
  perform intern.krev_innlogget();
  traad := intern.lesbar_diskusjon(flytt_diskusjon.diskusjon);
  if traad.id is null or traad.arkivert_kl is not null then
    raise exception 'Tråden er arkivert eller finnes ikke.' using errcode = '42501';
  end if;
  if not intern.kan_styre_diskusjon(traad) then
    raise exception 'Bare den som startet tråden, eller en moderator, kan flytte den.' using errcode = '42501';
  end if;
  if flytt_diskusjon.kategori is null or not intern.kategori_i_rom(flytt_diskusjon.kategori, traad.side, traad.fagmiljo_id) then
    raise exception 'Tråden kan bare flyttes til en kategori på samme side.' using errcode = '23503';
  end if;
  update public.diskusjoner d set kategori_id = flytt_diskusjon.kategori where d.id = traad.id;
  perform intern.ordne_diskusjoner(traad.side, traad.fagmiljo_id, flytt_diskusjon.kategori, traad.id, flytt_diskusjon.indeks);
  if traad.kategori_id is distinct from flytt_diskusjon.kategori then
    perform intern.ordne_diskusjoner(traad.side, traad.fagmiljo_id, traad.kategori_id);
  end if;
end;
$function$;

CREATE OR REPLACE FUNCTION public.flytt_diskusjon_til_side(diskusjon uuid, side text, kategori uuid, ny_kategori text DEFAULT NULL::text, ny_emoji text DEFAULT NULL::text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  traad public.diskusjoner;
  valgt uuid := flytt_diskusjon_til_side.kategori;
begin
  perform intern.krev_innlogget();
  traad := intern.lesbar_diskusjon(flytt_diskusjon_til_side.diskusjon);
  if traad.id is null or traad.arkivert_kl is not null then
    raise exception 'Tråden er arkivert eller finnes ikke.' using errcode = '42501';
  end if;
  if not intern.kan_styre_diskusjon(traad) then
    raise exception 'Bare den som startet tråden, eller en moderator, kan flytte den.' using errcode = '42501';
  end if;
  if traad.side = flytt_diskusjon_til_side.side then
    raise exception 'Tråden står alt på den siden.' using errcode = '22023';
  end if;
  if not intern.er_diskusjonsside(flytt_diskusjon_til_side.side)
    or not intern.samme_diskusjonsrekkevidde(traad, flytt_diskusjon_til_side.side)
  then
    raise exception 'En tråd kan bare flyttes til en side med samme rekkevidde.' using errcode = '42501';
  end if;
  if flytt_diskusjon_til_side.ny_kategori is not null then
    valgt := public.opprett_diskusjonskategori(
      flytt_diskusjon_til_side.side,
      flytt_diskusjon_til_side.ny_kategori,
      coalesce(flytt_diskusjon_til_side.ny_emoji, '')
    );
  elsif valgt is null or not intern.kategori_i_rom(valgt, flytt_diskusjon_til_side.side, traad.fagmiljo_id) then
    raise exception 'Velg en kategori på siden tråden skal flyttes til.' using errcode = '23503';
  end if;

  update public.diskusjoner d
  set side = flytt_diskusjon_til_side.side, kategori_id = valgt
  where d.id = traad.id;
  perform intern.ordne_diskusjoner(flytt_diskusjon_til_side.side, traad.fagmiljo_id, valgt, traad.id, null);
  perform intern.ordne_diskusjoner(traad.side, traad.fagmiljo_id, traad.kategori_id);
end;
$function$;

CREATE OR REPLACE FUNCTION public.flytt_diskusjonskategori(kategori uuid, indeks integer)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  rad public.diskusjonskategorier;
begin
  perform intern.krev_innlogget();
  select k.* into rad
  from public.diskusjonskategorier k
  where k.id = flytt_diskusjonskategori.kategori and intern.kan_lese_rekkevidde(k.omfang, k.fagmiljo_id, k.gruppe_id)
  for update;
  if rad.id is null then
    raise exception 'Kategorien finnes ikke lenger.' using errcode = 'P0002';
  end if;
  perform intern.ordne_diskusjonskategorier(rad.side, rad.fagmiljo_id, rad.id, flytt_diskusjonskategori.indeks);
end;
$function$;

CREATE OR REPLACE FUNCTION public.flytt_oppgave_tilbake(oppgave uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform intern.krev_idevalg_admin();
  perform intern.las_oppgave_for_endring(flytt_oppgave_tilbake.oppgave);
  delete from public.oppgaver o where o.id = flytt_oppgave_tilbake.oppgave;
end;
$function$;

CREATE OR REPLACE FUNCTION public.flytt_stilling(stilling uuid, indeks integer)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  kategori uuid;
  ider uuid[];
begin
  perform intern.krev_systemarkitekt();
  perform intern.las_stillingslisten();
  select s.kategori_id into kategori from public.stillinger s where s.id = flytt_stilling.stilling;
  if kategori is null then
    raise exception 'Stillingen finnes ikke lenger.' using errcode = 'P0002';
  end if;
  select array_agg(s.id order by s.rekkefolge, s.navn) into ider
  from public.stillinger s where s.kategori_id = kategori and s.id <> flytt_stilling.stilling;
  ider := intern.sett_inn_i_rekke(ider, flytt_stilling.stilling, flytt_stilling.indeks);
  update public.stillinger s set rekkefolge = array_position(ider, s.id) - 1
  where s.kategori_id = kategori and s.rekkefolge is distinct from array_position(ider, s.id) - 1;
end;
$function$;

CREATE OR REPLACE FUNCTION public.flytt_stillingskategori(kategori uuid, indeks integer)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  ider uuid[];
begin
  perform intern.krev_systemarkitekt();
  perform intern.las_stillingslisten();
  if not exists (select 1 from public.stillingskategorier k where k.id = flytt_stillingskategori.kategori) then
    raise exception 'Kategorien finnes ikke lenger.' using errcode = 'P0002';
  end if;
  select array_agg(k.id order by k.rekkefolge, k.navn) into ider
  from public.stillingskategorier k where k.id <> flytt_stillingskategori.kategori;
  ider := intern.sett_inn_i_rekke(ider, flytt_stillingskategori.kategori, flytt_stillingskategori.indeks);
  update public.stillingskategorier k set rekkefolge = array_position(ider, k.id) - 1
  where k.rekkefolge is distinct from array_position(ider, k.id) - 1;
end;
$function$;

CREATE OR REPLACE FUNCTION public.flytt_stoffkategori(kategori uuid, forelder uuid, indeks integer)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  rad public.stoffkategorier;
  for_rekke uuid[];
  etter_rekke uuid[];
begin
  perform intern.krev_registerbruker();
  rad := intern.laas_stoffkategori(flytt_stoffkategori.kategori);
  if rad.arkivert_kl is not null then
    raise exception 'Kategorien er arkivert. Hent den tilbake før den flyttes.' using errcode = '22023';
  end if;
  if rad.forelder_id is distinct from flytt_stoffkategori.forelder then
    perform intern.krev_kategoriforelder(flytt_stoffkategori.forelder);
    perform intern.krev_ledig_kategorinavn(flytt_stoffkategori.forelder, rad.navn, rad.id);
    update public.stoffkategorier k set forelder_id = flytt_stoffkategori.forelder where k.id = rad.id;
    perform intern.ordne_stoffkategorier(rad.forelder_id);
    perform intern.ordne_stoffkategorier(flytt_stoffkategori.forelder, rad.id, flytt_stoffkategori.indeks);
    return;
  end if;
  for_rekke := intern.kategorirekke(rad.forelder_id);
  perform intern.ordne_stoffkategorier(flytt_stoffkategori.forelder, rad.id, flytt_stoffkategori.indeks);
  etter_rekke := intern.kategorirekke(rad.forelder_id);
  if array_position(for_rekke, rad.id) is distinct from array_position(etter_rekke, rad.id) then
    perform intern.ny_hendelse('kategori_omordnet', null, true, jsonb_build_object(
      'kategori', rad.id, 'navn', rad.navn, 'forelder', intern.kategorinavn(rad.forelder_id),
      'fra', array_position(for_rekke, rad.id), 'til', array_position(etter_rekke, rad.id),
      'antall', cardinality(etter_rekke)));
  end if;
end;
$function$;

CREATE OR REPLACE FUNCTION public.foresla_endring(ressurs uuid, element uuid, grunnrevisjon integer, sideversjon integer, sted text, utdrag text, forslag text, begrunnelse text, kilder jsonb)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  bruker uuid := (select auth.uid());
  typ public.objekttype;
  el uuid := nullif(foresla_endring.element, foresla_endring.ressurs);
  mal uuid;
  side integer;
  ny_id uuid;
  ren_forslag text := btrim(coalesce(foresla_endring.forslag, ''));
  ren_begrunnelse text := btrim(coalesce(foresla_endring.begrunnelse, ''));
  rent_sted text := nullif(btrim(foresla_endring.sted), '');
  rent_utdrag text := nullif(btrim(foresla_endring.utdrag), '');
  rene_kilder jsonb;
begin
  perform intern.krev_aktivt_medlemskap();

  -- Ressursen: en fagside eller et regelsett som finnes, er publisert og
  -- kan leses. Alt annet gir samme svar.
  select o.type into typ from public.redigerbare_objekter o where o.id = foresla_endring.ressurs;
  if not coalesce(intern.er_ressurstype(typ), false)
    or not intern.kan_lese_objekt(foresla_endring.ressurs, bruker)
    or not exists (
      select 1 from public.objekttilstander t
      where t.objekt_id = foresla_endring.ressurs and t.tilstand = 'publisert'
    )
  then
    raise exception 'Fant ikke innholdet forslaget gjelder.' using errcode = 'PT404';
  end if;

  -- Elementet: et kort eller en kommentar i ressursen, publisert og lesbart.
  -- Ressursen selv som element er det samme som ingen (`el`).
  if el is not null and not (
    intern.tilhorer_ressurs(el, foresla_endring.ressurs)
    and intern.kan_lese_objekt(el, bruker)
    and exists (
      select 1 from public.objekttilstander t
      where t.objekt_id = el and t.tilstand = 'publisert'
    )
  ) then
    raise exception 'Fant ikke delen av innholdet forslaget gjelder.' using errcode = 'PT404';
  end if;

  -- Versjonen forslaget bygger på, må være en som er publisert.
  mal := coalesce(el, foresla_endring.ressurs);
  if foresla_endring.grunnrevisjon is null or not (
    exists (
      select 1 from public.objektpubliseringer p
      where p.objekt_id = mal and p.revisjon = foresla_endring.grunnrevisjon
    )
    or exists (
      select 1 from public.objekttilstander t
      where t.objekt_id = mal and t.tilstand = 'publisert' and t.revisjon = foresla_endring.grunnrevisjon
    )
  ) then
    raise exception 'Versjonen forslaget bygger på, er ikke publisert. Oppdater siden og prøv igjen.' using errcode = '22023';
  end if;

  -- Uten sideversjon for en fagside gjelder forslaget den nyeste, den
  -- forslagsstilleren ser når siden nettopp er lastet.
  side := foresla_endring.sideversjon;
  if side is null and typ = 'infoside' then
    select max(v.nr) into side from public.sideversjoner v where v.infoside = foresla_endring.ressurs;
  end if;
  if foresla_endring.sideversjon is not null and (
    typ <> 'infoside'
    or not exists (
      select 1 from public.sideversjoner v
      where v.infoside = foresla_endring.ressurs and v.nr = foresla_endring.sideversjon
    )
  ) then
    raise exception 'Fant ikke versjonen av fagsiden forslaget bygger på.' using errcode = '22023';
  end if;

  if ren_forslag = '' then
    raise exception 'Skriv hva du foreslår.' using errcode = '22023';
  end if;
  if char_length(ren_forslag) > 8000 then
    raise exception 'Forslaget kan være høyst 8000 tegn.' using errcode = '22023';
  end if;
  if ren_begrunnelse = '' then
    raise exception 'Skriv hvorfor du foreslår endringen.' using errcode = '22023';
  end if;
  if char_length(ren_begrunnelse) > 4000 then
    raise exception 'Begrunnelsen kan være høyst 4000 tegn.' using errcode = '22023';
  end if;
  if char_length(rent_sted) > 200 then
    raise exception 'Stedet kan være høyst 200 tegn.' using errcode = '22023';
  end if;
  if char_length(rent_utdrag) > 2000 then
    raise exception 'Sitatet kan være høyst 2000 tegn.' using errcode = '22023';
  end if;
  rene_kilder := intern.forslagskilder(foresla_endring.kilder);

  -- Grensen for åpne forslag, én om gangen per person, så to samtidige
  -- innsendinger ikke begge kommer forbi den.
  perform pg_advisory_xact_lock(hashtextextended('endringsforslag:' || bruker::text, 0));
  if (
    select count(*) from public.endringsforslag f
    where f.stilt_av = bruker and f.status = any (intern.apne_forslagsstatuser())
  ) >= intern.maks_apne_forslag() then
    raise exception 'Du har % forslag som ikke er avgjort ennå. Vent til noen av dem er behandlet, eller trekk et av dem.',
      intern.maks_apne_forslag() using errcode = '22023';
  end if;

  insert into public.endringsforslag (
    ressurs_id, element_id, grunnrevisjon, sideversjon, sted, utdrag, forslag, begrunnelse, kilder, stilt_av
  )
  values (
    foresla_endring.ressurs, el, foresla_endring.grunnrevisjon, side,
    rent_sted, rent_utdrag, ren_forslag, ren_begrunnelse, rene_kilder, bruker
  )
  returning id into ny_id;

  insert into public.endringsforslag_hendelser (forslag_id, art, utfort_av)
  values (ny_id, 'opprettet', bruker);

  return ny_id;
end;
$function$;

CREATE OR REPLACE FUNCTION public.forsideoppsummering(modul text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  meg uuid := (select auth.uid());
  valg jsonb;
  svar jsonb;
begin
  perform intern.krev_aktivt_medlemskap();

  case modul
  when 'viktig_nytt' then
    svar := jsonb_build_object('varsler', intern.forsidevarsler(array['fortolkning']::public.varselkategori[], false));

  when 'aktuelt' then
    -- Kategoriene brukeren har slått av i varselinnstillingene, står ikke her
    -- heller. Alle disse er på som standard.
    select b.verdi into valg from public.brukerinnstillinger b where b.bruker_id = meg and b.nokkel = 'varsler.valg';
    svar := jsonb_build_object(
      'invitasjoner', coalesce((
        select jsonb_agg(i.verdi order by i.nr)
        from jsonb_array_elements(public.mine_grupper() -> 'invitasjoner') with ordinality i(verdi, nr)
        where i.nr <= 3
      ), '[]'::jsonb),
      'varsler', intern.forsidevarsler(
        array(
          select k from unnest(array['forslag_til_behandling', 'gruppeoppgaver', 'mine_forslag', 'mine_ideer', 'mine_diskusjoner']::public.varselkategori[]) with ordinality u(k, nr)
          where coalesce(valg ->> k::text, '') <> 'false'
          order by u.nr
        ),
        true,
        true
      )
    );

  when 'grupper' then
    svar := jsonb_build_object('grupper', coalesce((
      select jsonb_agg(x.svar order by x.nye desc, x.navn, x.id)
      from (
        select g.id, lower(g.navn) as navn,
          intern.gruppereferanse(g) || jsonb_build_object(
            'medlemmer', (select count(*) from public.gruppemedlemskap a where a.gruppe_id = g.id and a.status = 'aktiv'),
            'samhandling', s.verdi
          ) as svar,
          coalesce((s.verdi ->> 'nye_ideer')::integer, 0) + coalesce((s.verdi ->> 'chat_uleste')::integer, 0) as nye
        from public.grupper g
        join public.gruppemedlemskap m on m.gruppe_id = g.id
        cross join lateral (select intern.gruppesamhandling(g.id) as verdi) s
        where g.status = 'aktiv'
          and m.bruker_id = meg
          and m.status = 'aktiv'
          and intern.kan_vaere_med_i_gruppe(g, meg)
        order by nye desc, lower(g.navn), g.id
        limit 3
      ) x
    ), '[]'::jsonb));

  when 'fagsider' then
    -- Sidene og delene publiseringene gjaldt, slik de står publisert nå. Det
    -- rutinene gjorde (ryddingen, tjenestene), regnes ikke; et kort som er
    -- fjernet, er ingen del å lenke til.
    svar := jsonb_build_object('fagsider', coalesce((
      with pub as (
        select p.objekt_id, p.utfort_kl as kl
        from public.objektpubliseringer p
        where p.utfort_kl > now() - intern.varselfrist()
          and not exists (
            select 1 from public.innholdsendringer e
            join public.endringsagenter a on a.nokkel = e.agent
            where e.id = p.endring_id and a.rutine
          )
      ),
      deler as (
        select e.infoside_id as side, e.panel as del, p.kl
        from pub p join public.innholdselementer e on e.objekt_id = p.objekt_id and e.tilstand = 'publisert'
        union all
        select s.objekt_id, null, p.kl
        from pub p join public.infosider s on s.objekt_id = p.objekt_id and s.tilstand = 'publisert'
        union all
        select coalesce(e.infoside_id, k.objekt_id), coalesce(k.panel, e.panel), p.kl
        from pub p
        join public.referansekoblinger k on k.referanse_id = p.objekt_id and k.tilstand = 'publisert'
        left join public.innholdselementer e on e.objekt_id = k.objekt_id and e.tilstand = k.tilstand
      ),
      sider as (
        select d.side, max(d.kl) as kl
        from deler d
        join public.infosider s on s.objekt_id = d.side and s.tilstand = 'publisert'
        group by d.side
        order by max(d.kl) desc, d.side
        limit 3
      )
      select jsonb_agg(jsonb_build_object(
          'side', intern.varselside(s.side),
          'kl', s.kl,
          -- Delene som ble endret samme dag som den siste endringen.
          'deler', (
            select coalesce(jsonb_agg(distinct d.del), '[]'::jsonb)
            from deler d
            where d.side = s.side and d.del is not null and d.del <> 'fjernet' and d.kl > s.kl - interval '1 day'
          )
        ) order by s.kl desc, s.side)
      from sider s
    ), '[]'::jsonb));

  when 'ideer' then
    svar := jsonb_build_object('varsler', intern.forsidevarsler(array['nye_ideer', 'gruppeideer']::public.varselkategori[], false));

  when 'oppgaver' then
    svar := jsonb_build_object('oppgaver', coalesce((
      select jsonb_agg(jsonb_build_object(
          'id', o.id,
          'tittel', o.tittel,
          'prioritet', o.prioritet,
          'status', o.status,
          'kl', o.kl,
          'gruppe', jsonb_build_object('id', o.gruppe_id, 'navn', o.gruppe_navn)
        ) order by o.rang, o.kl desc, o.id)
      from (
        select o.id, o.tittel, o.prioritet, o.status, g.id as gruppe_id, g.navn as gruppe_navn,
          case o.prioritet when 'hoy' then 0 when 'normal' then 1 else 2 end as rang,
          greatest(o.status_kl, coalesce(o.endret_kl, o.opprettet_kl)) as kl
        from public.gruppeoppgaver o
        join public.grupper g on g.id = o.gruppe_id
        where o.ansvarlig_id = meg
          and o.status <> 'fullfort'
          and g.status = 'aktiv'
          and intern.kan_lese_gruppe(g.id, meg)
        order by rang, kl desc, o.id
        limit 3
      ) o
    ), '[]'::jsonb));

  when 'diskusjoner' then
    svar := jsonb_build_object('varsler', intern.forsidevarsler(array['aktive_diskusjoner', 'favorittdiskusjoner']::public.varselkategori[], false));

  else
    raise exception 'Ukjent modul på forsiden: %', modul using errcode = '22023';
  end case;
  return svar || jsonb_build_object('lest_kl', now());
end;
$function$;

CREATE OR REPLACE FUNCTION public.fp_avbryt_synk(synk bigint, feil text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform farmakologiportalen.pagaende(synk);
  delete from farmakologiportalen.innlasting where synk_id = synk;
  update farmakologiportalen.synkroniseringer set
    status = 'feilet',
    avsluttet_kl = now(),
    feil = left(fp_avbryt_synk.feil, 2000)
  where id = synk;
end;
$function$;

CREATE OR REPLACE FUNCTION public.fp_forrige_synk()
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select jsonb_build_object(
    'entiteter', coalesce(jsonb_object_agg(e.navn, e.sha256) filter (where e.sha256 is not null), '{}'),
    'parserversjoner', coalesce(jsonb_object_agg(e.navn, e.parserversjon) filter (where e.parserversjon is not null), '{}'))
  from farmakologiportalen.entiteter e
$function$;

CREATE OR REPLACE FUNCTION public.fp_fullfor_synk(synk bigint, innhold jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  e record;
  h record;
  oppgitt jsonb;
  pv integer := (innhold ->> 'parserversjon')::integer;
  inn integer;
  aktive integer;
  nye integer;
  endrede integer;
  utgatte integer;
  brudd integer;
  eksempler jsonb;
  noe_lastet boolean := false;
  ny_status text;
  opptelling jsonb := '{}';
  bruddliste jsonb := '[]';
  rapport jsonb := case when jsonb_typeof(innhold -> 'rapport') = 'object' then innhold -> 'rapport' else '{}' end;
begin
  perform farmakologiportalen.pagaende(synk);
  if pv is null then
    raise exception 'Parserversjonen mangler.' using errcode = '22023';
  end if;

  for e in select navn, minste_andel, sha256, parserversjon from farmakologiportalen.entiteter order by navn loop
    oppgitt := innhold -> 'entiteter' -> e.navn;
    if oppgitt is null or oppgitt ->> 'sha256' is null then
      raise exception 'Uttrekket mangler typen %.', e.navn using errcode = '22023';
    end if;

    if not coalesce((oppgitt ->> 'lastet')::boolean, true) then
      if e.sha256 is distinct from oppgitt ->> 'sha256' or e.parserversjon is distinct from pv then
        raise exception 'Typen % er meldt uendret, men kontrollsummen stemmer ikke med siste bytte.', e.navn
          using errcode = '22023';
      end if;
      opptelling := opptelling || jsonb_build_object(e.navn, jsonb_build_object(
        'uendret', true, 'inn', (oppgitt ->> 'antall')::integer,
        'forkastet', coalesce((oppgitt ->> 'forkastet')::integer, 0)));
      continue;
    end if;
    noe_lastet := true;

    select count(*) into inn from farmakologiportalen.innlasting i where i.synk_id = synk and i.entitet = e.navn;
    if inn is distinct from (oppgitt ->> 'antall')::integer then
      raise exception 'Innlastingen av % er ufullstendig: % rader, mot % meldt.', e.navn, inn, oppgitt ->> 'antall'
        using errcode = '22023';
    end if;

    execute format('select count(*) from farmakologiportalen.%I where utgatt_kl is null', e.navn) into aktive;
    if inn = 0 or inn < ceil(aktive * e.minste_andel) then
      raise exception 'Uttrekket ser ufullstendig ut: % rader av typen %, mot % i dag.', inn, e.navn, aktive
        using errcode = '22023';
    end if;

    execute format(
      $sql$
        select
          count(*) filter (where t.fp_id is null),
          count(*) filter (where t.fp_id is not null
                             and (t.hash <> md5(i.data::text || coalesce(i.raa::text, '')) or t.utgatt_kl is not null))
        from farmakologiportalen.innlasting i
        left join farmakologiportalen.%I t on t.fp_id = i.fp_id
        where i.synk_id = $1 and i.entitet = $2
      $sql$, e.navn)
    into nye, endrede
    using synk, e.navn;

    execute format(
      $sql$
        insert into farmakologiportalen.%1$I as t
          (fp_id, data, raa, hash, parserversjon, forst_sett_kl, sist_endret_kl, sist_sett_synk)
        select i.fp_id, i.data, i.raa, md5(i.data::text || coalesce(i.raa::text, '')), $3, now(), now(), $1
        from farmakologiportalen.innlasting i
        where i.synk_id = $1 and i.entitet = $2
        on conflict (fp_id) do update set
          data = excluded.data,
          raa = excluded.raa,
          hash = excluded.hash,
          parserversjon = excluded.parserversjon,
          sist_endret_kl = case
            when t.hash is distinct from excluded.hash or t.utgatt_kl is not null then now()
            else t.sist_endret_kl
          end,
          sist_sett_synk = $1,
          utgatt_kl = null
        where t.hash is distinct from excluded.hash
           or t.utgatt_kl is not null
           or t.parserversjon is distinct from excluded.parserversjon
      $sql$, e.navn)
    using synk, e.navn, pv;

    -- Det som er aktivt og ikke er med i uttrekket, er utgått.
    execute format(
      $sql$
        update farmakologiportalen.%I t set utgatt_kl = now(), sist_endret_kl = now()
        where t.utgatt_kl is null
          and not exists (
            select 1 from farmakologiportalen.innlasting i
            where i.synk_id = $1 and i.entitet = $2 and i.fp_id = t.fp_id
          )
      $sql$, e.navn)
    using synk, e.navn;
    get diagnostics utgatte = row_count;

    update farmakologiportalen.entiteter set sha256 = oppgitt ->> 'sha256', parserversjon = pv where navn = e.navn;

    opptelling := opptelling || jsonb_build_object(e.navn, jsonb_build_object(
      'inn', inn, 'nye', nye, 'endrede', endrede, 'utgatte', utgatte,
      'forkastet', coalesce((oppgitt ->> 'forkastet')::integer, 0)));
  end loop;

  -- Henvisninger fra en aktiv rad som ikke treffer en aktiv rad: meldes, avviser ikke.
  for h in select fra, kolonne, til from farmakologiportalen.henvisninger order by fra, kolonne loop
    execute format(
      $sql$
        select count(*), coalesce(jsonb_agg(x.id order by x.id) filter (where x.nr <= 5), '[]')
        from (
          select f.fp_id as id, row_number() over (order by f.fp_id) as nr
          from farmakologiportalen.%1$I f
          where f.utgatt_kl is null and f.%2$I is not null
            and not exists (select 1 from farmakologiportalen.%3$I t where t.fp_id = f.%2$I and t.utgatt_kl is null)
        ) x
      $sql$, h.fra, h.kolonne, h.til)
    into brudd, eksempler;
    if brudd > 0 then
      bruddliste := bruddliste || jsonb_build_array(jsonb_build_object(
        'fra', h.fra, 'til', h.til, 'antall', brudd, 'eksempler', eksempler));
    end if;
  end loop;

  delete from farmakologiportalen.innlasting where synk_id = synk;

  ny_status := case when noe_lastet then 'fullfort' else 'uendret' end;
  opptelling := opptelling || jsonb_build_object(
    'uavklarte', case when jsonb_typeof(rapport -> 'uavklarte') = 'array' then rapport -> 'uavklarte' else '[]' end,
    'merknader', case when jsonb_typeof(rapport -> 'merknader') = 'array' then rapport -> 'merknader' else '[]' end,
    'brudd', bruddliste);
  update farmakologiportalen.synkroniseringer set
    status = ny_status,
    avsluttet_kl = now(),
    parserversjon = pv,
    antall = opptelling
  where id = synk;

  return jsonb_build_object('status', ny_status, 'antall', opptelling);
end;
$function$;

CREATE OR REPLACE FUNCTION public.fp_last_inn(synk bigint, entitet text, rader jsonb)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  antall integer;
begin
  perform farmakologiportalen.pagaende(synk);
  if not exists (select 1 from farmakologiportalen.entiteter e where e.navn = fp_last_inn.entitet) then
    raise exception 'Ukjent type: %.', entitet using errcode = '22023';
  end if;
  if jsonb_typeof(rader) <> 'array' then
    raise exception 'Radene skal være en liste.' using errcode = '22023';
  end if;
  if exists (
    select 1 from jsonb_array_elements(rader) r
    where coalesce(r ->> 'id', '') = '' or jsonb_typeof(r -> 'data') is distinct from 'object'
  ) then
    raise exception 'Radene av typen % har feil form.', entitet using errcode = '22023';
  end if;

  insert into farmakologiportalen.innlasting (synk_id, entitet, fp_id, data, raa)
  select synk, fp_last_inn.entitet, r ->> 'id', r -> 'data', nullif(r -> 'raa', 'null')
  from jsonb_array_elements(rader) r;
  get diagnostics antall = row_count;
  return antall;
end;
$function$;

CREATE OR REPLACE FUNCTION public.fp_start_synk(utlost_av text DEFAULT 'cron'::text)
 RETURNS bigint
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  ny bigint;
begin
  delete from farmakologiportalen.innlasting i
  using farmakologiportalen.synkroniseringer s
  where s.id = i.synk_id and s.status = 'pagar' and s.startet_kl < now() - interval '30 minutes';
  update farmakologiportalen.synkroniseringer
  set status = 'feilet', avsluttet_kl = now(), feil = 'Avbrutt uten å bli fullført.'
  where status = 'pagar' and startet_kl < now() - interval '30 minutes';

  begin
    insert into farmakologiportalen.synkroniseringer (utlost_av) values (coalesce(fp_start_synk.utlost_av, 'cron'))
    returning id into ny;
  exception when unique_violation then
    raise exception 'En synkronisering fra Farmakologiportalen pågår allerede.' using errcode = 'PT409';
  end;
  return ny;
end;
$function$;

CREATE OR REPLACE FUNCTION public.frigi_oppgave(oppgave uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform intern.krev_idevalg_admin();
  update public.oppgaver o set status = 'klar', tatt_kl = null
  where o.id = frigi_oppgave.oppgave and o.status = 'haandteres';
  if not found then
    raise exception 'Oppgaven håndteres ikke av en agent.' using errcode = 'PT409';
  end if;
end;
$function$;

CREATE OR REPLACE FUNCTION public.fullfor_oppgave(nummer integer, endringslogg text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  update public.oppgaver o
  set status = 'utfort', endringslogg = fullfor_oppgave.endringslogg, utfort_kl = now(), tatt_kl = coalesce(o.tatt_kl, now())
  where o.nummer = fullfor_oppgave.nummer and o.status in ('klar', 'haandteres');
  if not found then
    raise exception '% finnes ikke, eller er ikke klar til implementering.', intern.oppgavekode(fullfor_oppgave.nummer)
      using errcode = 'PT409';
  end if;
end;
$function$;

CREATE OR REPLACE FUNCTION public.funksjonsoversikt()
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select intern.krev_systemarkitekt('Bare systemarkitektene kan se funksjonsbryterne.');
  select jsonb_build_object(
    'funksjoner', coalesce((
      select jsonb_agg(jsonb_build_object(
        'nokkel', k.nokkel,
        'navn', k.navn,
        'beskrivelse', k.beskrivelse,
        'godkjente_fagmiljoer', coalesce((
          select jsonb_agg(g.fagmiljo_id order by g.fagmiljo_id)
          from public.funksjonsgodkjenninger g
          join public.fagmiljoer f on f.id = g.fagmiljo_id and f.status = 'aktiv'
          where g.funksjon = k.nokkel
        ), '[]'::jsonb),
        'brytere', coalesce((
          select jsonb_agg(jsonb_build_object(
            'fagmiljo', b.fagmiljo_id,
            'tilstand', b.tilstand,
            'endret_kl', b.endret_kl,
            'endret_av', nullif(btrim(concat_ws(' ', p.first_name, p.last_name)), '')
          ) order by b.fagmiljo_id)
          from public.funksjonsbrytere b
          left join public.profiles p on p.id = b.endret_av
          where b.funksjon = k.nokkel and b.tilstand <> 'av'
        ), '[]'::jsonb)
      ) order by k.navn)
      from public.funksjoner k
    ), '[]'::jsonb),
    'fagmiljoer', coalesce((
      select jsonb_agg(intern.fagmiljoreferanse(f) || jsonb_build_object('testmiljo', f.testmiljo) order by f.navn)
      from public.fagmiljoer f
      where f.status = 'aktiv'
    ), '[]'::jsonb)
  )
$function$;

CREATE OR REPLACE FUNCTION public.gi_medlemskap(bruker uuid, fagmiljo uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform intern.krev_aktivt_medlemskap();
  return intern.gi_medlemskap((select auth.uid()), gi_medlemskap.bruker, gi_medlemskap.fagmiljo);
end;
$function$;

CREATE OR REPLACE FUNCTION public.gjenopprett_ide(ide uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform intern.krev_idebehandling(gjenopprett_ide.ide);
  update public.ideer set arkivert_kl = null
  where id = gjenopprett_ide.ide
    and arkivert_kl is not null
    and (gruppe_id is not null or arkivert_kl > now() - intern.arkivfrist());
  if not found then
    raise exception 'Idéen står ikke i arkivet.' using errcode = 'PT409';
  end if;
  perform intern.varsle_gruppeidebehandling(gjenopprett_ide.ide, 'gjenapnet');
end;
$function$;

CREATE OR REPLACE FUNCTION public.gjenopprett_revisjon(objekt uuid, forventet_revisjon integer, fra_revisjon integer)
 RETURNS objektstatus
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  forfatter public.profiles := intern.krev_redaktor();
  gjeldende public.objektrevisjoner := intern.laas_utkast(objekt, forventet_revisjon);
  kilde jsonb;
begin
  if fra_revisjon is null or fra_revisjon >= gjeldende.revisjon then
    raise exception 'Bare en tidligere revisjon kan gjenopprettes.' using errcode = '22023';
  end if;

  select r.innhold into kilde
  from public.objektrevisjoner r
  where r.objekt_id = objekt and r.revisjon = fra_revisjon;
  if not found then
    raise exception 'Fant ikke revisjon %.', fra_revisjon using errcode = '22023';
  end if;

  perform intern.ny_revisjon(
    objekt,
    'gjenopprettet',
    intern.skriv(
      (select o.type from public.redigerbare_objekter o where o.id = objekt),
      objekt,
      'utkast',
      kilde
    ),
    forfatter,
    fra_revisjon
  );
  return intern.status(objekt);
end;
$function$;

CREATE OR REPLACE FUNCTION public.gjenopprett_stoff(stoff text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  bruker uuid := intern.krev_registerbruker();
  rad public.stoffstatus;
begin
  select * into rad from public.stoffstatus s
  where s.stoff = gjenopprett_stoff.stoff and s.status = 'papirkurv'
  for update;
  if rad.stoff is null then
    raise exception 'Fagsiden ligger ikke i papirkurven.' using errcode = 'P0002';
  end if;
  if not intern.er_systemarkitekt(bruker) and rad.endret_av is distinct from bruker then
    raise exception 'Bare systemarkitektene kan hente fagsider tilbake fra papirkurven.' using errcode = '42501';
  end if;
  delete from public.stoffstatus s where s.stoff = rad.stoff;
end;
$function$;

CREATE OR REPLACE FUNCTION public.gjenopprett_varsler(varsler uuid[])
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  bruker uuid := (select auth.uid());
begin
  perform intern.krev_aktivt_medlemskap();
  if bruker is null then
    raise exception 'Bare innloggede har varsler.' using errcode = '42501';
  end if;
  update public.varsler v
  set arkivert_kl = null
  where v.mottaker_id = bruker
    and v.arkivert_kl is not null
    and v.id = any (gjenopprett_varsler.varsler);
end;
$function$;

CREATE OR REPLACE FUNCTION public.gjor_om_til_gruppeoppgave(ide uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  i public.ideer;
  g public.grupper;
  ny uuid;
begin
  perform intern.krev_aktivt_medlemskap();
  select * into i from public.ideer x where x.id = gjor_om_til_gruppeoppgave.ide;
  if i.id is null or i.gruppe_id is null or not intern.kan_lese_ide(i) then
    raise exception 'Idéen finnes ikke i en gruppe du har tilgang til.' using errcode = 'P0002';
  end if;
  g := intern.las_gruppe_for_samhandling(i.gruppe_id);
  perform intern.krev_styre_gruppeoppgaver(g.id);
  -- Idéen låses, så to som gjør den om samtidig, får samme oppgave.
  perform 1 from public.ideer x where x.id = i.id for update;
  select o.id into ny from public.gruppeoppgaver o where o.ide_id = i.id;
  if ny is not null then
    return ny;
  end if;
  if not public.ide_er_apen(i.id) then
    raise exception 'Idéen er alt behandlet.' using errcode = 'PT409';
  end if;
  insert into public.gruppeoppgaver (gruppe_id, ide_id, tittel, beskrivelse, foreslatt_av, opprettet_av)
  select x.gruppe_id, x.id, x.tittel, x.tekst, x.forfatter_id, (select auth.uid())
  from public.ideer x where x.id = i.id
  returning id into ny;
  perform intern.varsle_gruppeidebehandling(i.id, 'gjort_om', ny);
  return ny;
end;
$function$;

CREATE OR REPLACE FUNCTION public.godkjenn_forslag(forslag uuid, begrunnelse text DEFAULT NULL::text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  t text := intern.behandlertekst(godkjenn_forslag.begrunnelse, false, 'Begrunnelsen');
  f public.endringsforslag := intern.krev_forslag_til_behandling(godkjenn_forslag.forslag);
  konflikt jsonb;
begin
  f := intern.ta_hvis_nytt(f);
  konflikt := intern.forslagskonflikt(f.id, true);
  if f.status = 'under_behandling' and (
    coalesce((konflikt ->> 'endret_siden')::boolean, false) or coalesce((konflikt ->> 'side_endret_siden')::boolean, false)
  ) then
    perform intern.forslagsovergang(f.id, array['under_behandling'], null, 'konflikt_sett', null, konflikt);
  end if;
  perform intern.forslagsovergang(f.id, array['under_behandling'], 'godkjent', 'godkjent', t);
  update public.endringsforslag e
    set vedtak_av = auth.uid(), vedtak_kl = now(), vedtak_begrunnelse = t, behandler_id = coalesce(e.behandler_id, auth.uid())
    where e.id = f.id;
end;
$function$;

CREATE OR REPLACE FUNCTION public.godkjenn_tilgangsnokkel(utfordring uuid, nokkel text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  bruker uuid := (select auth.uid());
  krav jsonb := nullif(current_setting('request.jwt.claims', true), '')::jsonb;
  adresse text;
  id bytea;
begin
  perform intern.krev_aktivt_medlemskap();
  if bruker is null or not intern.kan_bruke_tilgangsnokler(bruker) then
    raise exception 'Tilgangsnøkler er ikke slått på for kontoen din.' using errcode = '42501';
  end if;
  select lower(u.email) into adresse from auth.users u where u.id = bruker for key share;
  if not intern.fersk_innlogging(bruker, krav) then
    raise exception 'Bekreft at det er deg med en ny engangskode.' using errcode = '28000';
  end if;
  if not exists (
    select 1 from auth.webauthn_challenges c
    where c.id = godkjenn_tilgangsnokkel.utfordring
      and c.user_id = bruker
      and c.challenge_type = 'registration'
      and c.expires_at > now()
  ) then
    raise exception 'Utfordringen gjelder ikke lenger. Prøv igjen.' using errcode = '42501';
  end if;
  if nokkel is null or length(nokkel) not between 16 and 1366 or nokkel !~ '^[A-Za-z0-9_-]+$' then
    raise exception 'Ugyldig nøkkel.' using errcode = '22023';
  end if;
  id := decode(
    rpad(translate(nokkel, '-_', '+/'), (length(nokkel) + 3) / 4 * 4, '='),
    'base64'
  );

  insert into intern.nokkelgodkjenninger as g (bruker_id, epost, okt_id, utfordring_id, nokkel_id, utloper_kl)
  values (
    bruker, adresse, (krav ->> 'session_id')::uuid, godkjenn_tilgangsnokkel.utfordring, id,
    now() + (select f.apen from intern.nokkelregistrering_frister() f)
  )
  on conflict (bruker_id) do update
    set epost = excluded.epost, okt_id = excluded.okt_id, utfordring_id = excluded.utfordring_id,
        nokkel_id = excluded.nokkel_id, godkjent_kl = now(), utloper_kl = excluded.utloper_kl;
end;
$function$;

CREATE OR REPLACE FUNCTION public.gruppeaktivitet(gruppe uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  aktor uuid := (select auth.uid());
  g public.grupper;
  chat boolean;
begin
  perform intern.krev_aktivt_medlemskap();
  select * into g from public.grupper x where x.id = gruppeaktivitet.gruppe;
  if g.id is null or not intern.kan_lese_gruppe(g.id, aktor) then
    raise exception 'Gruppen finnes ikke, eller du har ikke tilgang til den.' using errcode = 'P0002';
  end if;
  chat := intern.gruppechat_aktivert();

  return coalesce((
    select jsonb_agg(h.rad order by h.tid desc, h.nokkel)
    from (
      select a.rad, a.tid, a.nokkel
      from (
        -- Nye idéer fra andre.
        (select
            jsonb_build_object(
              'slag', 'ide',
              'ide', i.id,
              'tittel', i.tittel,
              'aktor', intern.aktivitetsperson(i.forfatter_id),
              'tid', i.opprettet_kl,
              'ulest', not exists (select 1 from public.idebesok b where b.ide_id = i.id and b.bruker_id = aktor)
            ) as rad,
            i.opprettet_kl as tid,
            'ide:' || i.id as nokkel
          from public.ideer i
          where i.gruppe_id = g.id and i.arkivert_kl is null and i.forfatter_id <> aktor
          order by i.opprettet_kl desc
          limit 3)
        union all
        -- Nye kommentarer fra andre til idéene.
        (select
            jsonb_build_object(
              'slag', 'idekommentar',
              'ide', i.id,
              'kommentar', k.id,
              'tittel', i.tittel,
              'aktor', intern.aktivitetsperson(k.forfatter_id),
              'tid', k.opprettet_kl,
              'ulest', not exists (
                select 1 from public.idebesok b
                where b.ide_id = i.id and b.bruker_id = aktor and b.sett_kl >= k.opprettet_kl
              )
            ),
            k.opprettet_kl,
            'idekommentar:' || k.id
          from public.idekommentarer k
          join public.ideer i on i.id = k.ide_id
          where i.gruppe_id = g.id and i.arkivert_kl is null
            and not k.slettet and k.forfatter_id <> aktor
          order by k.opprettet_kl desc
          limit 3)
        union all
        -- Gruppeoppgavene, etter det siste som skjedde med dem. Den som
        -- endret en oppgave, lagres ikke; bare en oppgave den innloggede selv
        -- opprettet og ingen har rørt siden, står ikke der.
        (select
            jsonb_build_object(
              'slag', 'oppgave',
              'oppgave', o.id,
              'tittel', o.tittel,
              'hva', case
                when o.status = 'fullfort' and o.status_kl = s.tid then 'fullfort'
                when s.tid = o.opprettet_kl then 'opprettet'
                else 'endret'
              end,
              'tildelt_meg', o.ansvarlig_id = aktor,
              'tid', s.tid,
              'ulest', exists (
                select 1 from public.varsler v
                where v.mottaker_id = aktor and v.gruppe = 'gruppeoppgaver:' || o.id and v.lest_kl is null
              )
            ),
            s.tid,
            'oppgave:' || o.id
          from public.gruppeoppgaver o
          cross join lateral (select greatest(o.opprettet_kl, o.endret_kl, o.status_kl) as tid) s
          where o.gruppe_id = g.id
            and not (o.opprettet_av = aktor and s.tid = o.opprettet_kl)
          order by s.tid desc
          limit 3)
        union all
        -- Nye tråder fra andre på gruppens diskusjonsside. Mens gruppen er
        -- arkivert, er diskusjonene lukket, og de står ikke her.
        (select
            jsonb_build_object(
              'slag', 'diskusjon',
              'diskusjon', d.id,
              'tittel', d.tittel,
              'aktor', intern.aktivitetsperson(d.forfatter_id),
              'tid', d.opprettet_kl,
              'ulest', not exists (select 1 from public.diskusjonsbesok b where b.diskusjon_id = d.id and b.bruker_id = aktor)
            ),
            d.opprettet_kl,
            'diskusjon:' || d.id
          from public.diskusjoner d
          where d.gruppe_id = g.id and g.status = 'aktiv' and d.arkivert_kl is null
            and d.forfatter_id is distinct from aktor
          order by d.opprettet_kl desc
          limit 3)
        union all
        -- Nye kommentarer fra andre i trådene.
        (select
            jsonb_build_object(
              'slag', 'diskusjonskommentar',
              'diskusjon', d.id,
              'kommentar', k.id,
              'tittel', d.tittel,
              'aktor', intern.aktivitetsperson(k.forfatter_id),
              'tid', k.opprettet_kl,
              'ulest', not exists (
                select 1 from public.diskusjonsbesok b
                where b.diskusjon_id = d.id and b.bruker_id = aktor and b.sett_kl >= k.opprettet_kl
              )
            ),
            k.opprettet_kl,
            'diskusjonskommentar:' || k.id
          from public.diskusjonskommentarer k
          join public.diskusjoner d on d.id = k.diskusjon_id
          where d.gruppe_id = g.id and g.status = 'aktiv' and d.arkivert_kl is null
            and not k.slettet and k.skjult_kl is null and k.forfatter_id is distinct from aktor
          order by k.opprettet_kl desc
          limit 3)
        union all
        -- Gruppechatten: én rad med tallet på uleste fra andre og tiden for
        -- den siste av dem, eller for den siste meldingen fra andre når alt
        -- er lest. Aldri tekst eller avsender.
        (select
            jsonb_build_object('slag', 'chat', 'uleste', c.uleste, 'tid', c.tid, 'ulest', c.uleste > 0),
            c.tid,
            'chat'
          from (
            select
              max(m.skrevet_kl) as tid,
              count(*) filter (where m.nr > coalesce(l.lest_til_nr, 0)) as uleste
            from public.gruppemeldinger m
            left join public.gruppechat_lest l on l.gruppe_id = g.id and l.bruker_id = aktor
            where chat and m.gruppe_id = g.id
              and m.forfatter_id is distinct from aktor
              and m.slettet_kl is null
              and m.skrevet_kl >= now() - intern.gruppechat_lagringstid()
          ) c
          where c.tid is not null)
      ) a
      order by a.tid desc, a.nokkel
      limit 3
    ) h
  ), '[]'::jsonb);
end;
$function$;

CREATE OR REPLACE FUNCTION public.gruppechat_endringer(gruppe uuid, etter bigint, antall integer DEFAULT 200)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  n int := least(greatest(coalesce(gruppechat_endringer.antall, 200), 1), 500);
  kan_bidra boolean;
  kan_moderere boolean;
begin
  perform intern.krev_aktivt_medlemskap();
  perform intern.krev_gruppechat(gruppechat_endringer.gruppe);
  kan_bidra := intern.kan_skrive_i_gruppechat(gruppechat_endringer.gruppe);
  kan_moderere := intern.kan_moderere_gruppechat(gruppechat_endringer.gruppe);
  return (
    with endret as (
      select m.*
      from public.gruppemeldinger m
      where m.gruppe_id = gruppechat_endringer.gruppe
        and m.endring > coalesce(gruppechat_endringer.etter, 0)
        and m.skrevet_kl >= now() - intern.gruppechat_lagringstid()
      order by m.endring
      limit n + 1
    ),
    svar as (
      select * from endret order by endret.endring limit n
    )
    select jsonb_build_object(
      'meldinger', coalesce((
        select jsonb_agg(intern.gruppemelding_json(s, kan_bidra, kan_moderere) order by s.endring) from svar s
      ), '[]'::jsonb),
      'siste_endring', case
        when (select count(*) from endret) > n then (select max(s.endring) from svar s)
        else greatest(
          coalesce((select c.siste_endring from public.gruppechatter c where c.gruppe_id = gruppechat_endringer.gruppe), 0),
          coalesce(gruppechat_endringer.etter, 0)
        )
      end,
      'flere', (select count(*) from endret) > n
    )
  );
end;
$function$;

CREATE OR REPLACE FUNCTION public.gruppeideer(gruppe uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform intern.krev_aktivt_medlemskap();
  if not intern.kan_lese_gruppe(gruppeideer.gruppe) then
    raise exception 'Gruppen finnes ikke, eller du har ikke tilgang til den.' using errcode = 'P0002';
  end if;
  return jsonb_build_object(
    'kan_skrive', intern.kan_bidra_i_gruppe(gruppeideer.gruppe),
    'kan_behandle', intern.kan_styre_gruppe(gruppeideer.gruppe) and intern.kan_bidra_i_gruppe(gruppeideer.gruppe),
    'ideer', intern.ideliste(gruppeideer.gruppe)
  );
end;
$function$;

CREATE OR REPLACE FUNCTION public.gruppeoppgave(oppgave uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select intern.krev_aktivt_medlemskap();
  -- `lest_kl`: når oppgaven ble lest, for `merk_gruppeoppgave_sett`.
  select intern.gruppeoppgave_json(o) || jsonb_build_object('lest_kl', now())
  from public.gruppeoppgaver o
  where o.id = gruppeoppgave.oppgave and intern.kan_lese_gruppe(o.gruppe_id)
$function$;

CREATE OR REPLACE FUNCTION public.gruppeoppgaveoversikt(gruppe uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform intern.krev_aktivt_medlemskap();
  if not intern.kan_lese_gruppe(gruppeoppgaveoversikt.gruppe) then
    raise exception 'Gruppen finnes ikke, eller du har ikke tilgang til den.' using errcode = 'P0002';
  end if;
  return jsonb_build_object(
    'kan_opprette', intern.kan_styre_gruppe(gruppeoppgaveoversikt.gruppe) and intern.kan_bidra_i_gruppe(gruppeoppgaveoversikt.gruppe),
    'oppgaver', coalesce((
      select jsonb_agg(intern.gruppeoppgave_json(o) order by
          o.status = 'fullfort',
          case when o.status = 'fullfort' then null else case o.prioritet when 'hoy' then 0 when 'normal' then 1 else 2 end end,
          o.fullfort_kl desc nulls last,
          o.opprettet_kl desc,
          o.id)
      from public.gruppeoppgaver o
      where o.gruppe_id = gruppeoppgaveoversikt.gruppe
    ), '[]'::jsonb)
  );
end;
$function$;

CREATE OR REPLACE FUNCTION public.gruppeoversikt(gruppe uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  aktor uuid := (select auth.uid());
  g public.grupper;
begin
  perform intern.krev_aktivt_medlemskap();
  select * into g from public.grupper x where x.id = gruppeoversikt.gruppe;
  if g.id is null or not intern.kan_lese_gruppe(g.id, aktor) then
    raise exception 'Gruppen finnes ikke, eller du har ikke tilgang til den.' using errcode = 'P0002';
  end if;
  return intern.gruppereferanse(g) || jsonb_build_object(
    'opprettet_kl', g.opprettet_kl,
    'rolle', intern.grupperolle(g.id, aktor),
    'kan_styre', intern.gruppeavslag(aktor, g, null, 'endre') is null,
    'kan_moderere', intern.kan_moderere_gruppe(g.id, aktor),
    'kan_forlate', intern.gruppeavslag(aktor, g, aktor, 'forlat') is null,
    'kan_gjenapne', g.status = 'arkivert' and intern.er_systemarkitekt(aktor),
    'samhandling', intern.gruppesamhandling(g.id),
    'medlemmer', coalesce((
      select jsonb_agg(jsonb_build_object(
          'id', p.id,
          'username', p.username,
          'first_name', p.first_name,
          'last_name', p.last_name,
          'avatar_path', p.avatar_path,
          'updated_at', p.updated_at,
          'rolle', m.rolle,
          'status', m.status,
          'fra', m.fra,
          'aktiv_fra', m.aktiv_fra,
          'har_tilgang', m.status = 'aktiv' and intern.grupperolle(g.id, p.id) is not null,
          'kan_fjerne', p.id <> aktor and intern.gruppeavslag(aktor, g, p.id, 'fjern') is null,
          'kan_endre_rolle', intern.gruppeavslag(aktor, g, p.id, 'rolle') is null,
          'siste_ansvarlige', m.status = 'aktiv' and m.rolle = 'ansvarlig' and not exists (
            select 1 from public.gruppemedlemskap o
            where o.gruppe_id = g.id and o.status = 'aktiv' and o.rolle = 'ansvarlig' and o.bruker_id <> p.id
          )
        ) order by m.status, case m.rolle when 'ansvarlig' then 0 when 'moderator' then 1 else 2 end,
          p.first_name, p.last_name, p.username)
      from public.gruppemedlemskap m
      join public.profiles p on p.id = m.bruker_id
      where m.gruppe_id = g.id and m.status <> 'avsluttet'
    ), '[]'::jsonb)
  );
end;
$function$;

CREATE OR REPLACE FUNCTION public.handter_ny_auth_bruker()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  nytt_brukernavn text;
  bestiller uuid;
  fagmiljo uuid;
  avslag text[];
  adresse text := lower(coalesce(new.email, ''));
begin
  if split_part(adresse, '@', 2) = public.intern_auth_domene() then
    nytt_brukernavn := public.brukernavn_normalisert(split_part(adresse, '@', 1));
  else
    select r.username into nytt_brukernavn
    from public.kontoreservasjoner r
    where r.epost = adresse and r.reservert_kl >= now() - interval '15 minutes';
  end if;
  if nytt_brukernavn is null then
    raise exception 'Nanomol er lukket. Kontoer opprettes bare av en administrator.'
      using errcode = '42501';
  end if;
  if not public.brukernavn_er_gyldig(nytt_brukernavn) then
    raise exception 'Ugyldig brukernavn: %', nytt_brukernavn using errcode = '22023';
  end if;

  perform intern.ta_tilgangslasen();

  delete from public.kontoreservasjoner
  where reservert_kl < now() - interval '15 minutes';

  select r.aktor, r.fagmiljo_id into bestiller, fagmiljo
  from public.kontoreservasjoner r
  where r.username = nytt_brukernavn
    -- En reservasjon for en ekte adresse gjelder bare den adressen.
    and (r.epost is null or r.epost = adresse)
  for update;
  if not found then
    raise exception 'Nanomol er lukket. Kontoer opprettes bare av en administrator.'
      using errcode = '42501';
  end if;

  if bestiller is not null then
    perform intern.las_tilgang(bestiller, 'Ny konto opprettet i fagmiljøet');
    avslag := intern.opprettelsesavslag(bestiller, intern.opprettelsesfagmiljo(fagmiljo));
    if avslag is not null then
      raise exception '%', avslag[2] using errcode = avslag[1];
    end if;
  end if;

  insert into public.profiles (id, username) values (new.id, nytt_brukernavn);
  delete from public.kontoreservasjoner where username = nytt_brukernavn;
  return new;
end;
$function$;

CREATE OR REPLACE FUNCTION public.har_aktivt_medlemskap()
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select intern.har_aktivt_medlemskap((select auth.uid()))
$function$;

CREATE OR REPLACE FUNCTION public.ide_er_apen(ide uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select intern.krev_aktivt_medlemskap();
  select exists (
    select 1 from public.ideer i
    where i.id = ide_er_apen.ide
      and i.arkivert_kl is null
      and not exists (select 1 from public.oppgaver o where o.ide_id = i.id)
      and not exists (select 1 from public.gruppeoppgaver o where o.ide_id = i.id)
      and (i.gruppe_id is null or intern.kan_bidra_i_gruppe(i.gruppe_id))
  )
$function$;

CREATE OR REPLACE FUNCTION public.ideer_med_nytt()
 RETURNS integer
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  select count(*)::integer
  from jsonb_array_elements(public.ideoversikt()) i
  where (i ->> 'nye_kommentarer')::integer > 0
$function$;

CREATE OR REPLACE FUNCTION public.ideoversikt()
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select intern.krev_aktivt_medlemskap();
  select intern.ideliste(null)
$function$;

CREATE OR REPLACE FUNCTION public.idetraad(ide uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select intern.krev_aktivt_medlemskap();
  with hjerter as (
    select h.kommentar_id, count(*) as antall, bool_or(h.bruker_id = (select auth.uid())) as mitt
    from public.idehjerter h
    where h.ide_id = ide
    group by h.kommentar_id
  )
  select jsonb_build_object(
    'id', i.id,
    'forfatter_id', i.forfatter_id,
    'kategori', i.kategori,
    'gruppe_id', i.gruppe_id,
    'tittel', i.tittel,
    'tekst', i.tekst,
    'arkivert_kl', i.arkivert_kl,
    'oppgave', intern.oppgave_kort(i.id),
    'gruppeoppgave', intern.gruppeoppgave_kort(i.id),
    'opprettet_kl', i.opprettet_kl,
    'endret_kl', i.endret_kl,
    'lest_kl', now(),
    'sist_sett', (
      select b.sett_kl from public.idebesok b
      where b.ide_id = i.id and b.bruker_id = (select auth.uid())
    ),
    'kan_behandle', public.kan_behandle_ide(i.id),
    'kan_moderere', public.kan_moderere_ide(i.id),
    'kan_kommentere', intern.ide_kan_kommenteres(i.id),
    'hjerter', coalesce((select h.antall from hjerter h where h.kommentar_id is null), 0),
    'mitt_hjerte', coalesce((select h.mitt from hjerter h where h.kommentar_id is null), false),
    'kommentarer', coalesce((
      select jsonb_agg(jsonb_build_object(
          'id', k.id,
          'forelder_id', k.forelder_id,
          'forfatter_id', k.forfatter_id,
          'tekst', k.tekst,
          'slettet', k.slettet,
          'opprettet_kl', k.opprettet_kl,
          'endret_kl', k.endret_kl,
          'hjerter', case when k.slettet then 0 else coalesce(h.antall, 0) end,
          'mitt_hjerte', case when k.slettet then false else coalesce(h.mitt, false) end
        ) order by k.opprettet_kl, k.id)
      from public.idekommentarer k
      left join hjerter h on h.kommentar_id = k.id
      where k.ide_id = i.id
    ), '[]'::jsonb)
  )
  from public.ideer i
  where i.id = ide
    and (select auth.uid()) is not null
    and intern.kan_lese_ide(i)
    and (i.gruppe_id is not null or i.arkivert_kl is null or i.arkivert_kl > now() - intern.arkivfrist())
$function$;

CREATE OR REPLACE FUNCTION public.innloggingsmodus()
 RETURNS text
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$ select intern.innloggingsmodus() $function$;

CREATE OR REPLACE FUNCTION public.intern_auth_domene()
 RETURNS text
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$ select 'auth.ousfar.invalid'::text $function$;

CREATE OR REPLACE FUNCTION public.inviter_til_gruppe(gruppe uuid, brukernavn text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  g public.grupper := intern.las_gruppe(inviter_til_gruppe.gruppe, 'Invitert til gruppen');
  bruker uuid;
begin
  select p.id into bruker from public.profiles p
  where p.username = public.brukernavn_normalisert(coalesce(inviter_til_gruppe.brukernavn, ''));
  -- Alt invitert eller med: samme svar som før, uten å endre noe. Bare den
  -- som styrer gruppen, får vite det.
  if bruker is not null and intern.kan_styre_gruppe(g.id) and exists (
    select 1 from public.gruppemedlemskap m
    where m.gruppe_id = g.id and m.bruker_id = bruker and m.status <> 'avsluttet'
  ) then
    return intern.gruppesvar(g.id, bruker);
  end if;
  perform intern.krev_gruppemyndighet((select auth.uid()), g, bruker, 'inviter');
  insert into public.gruppemedlemskap (gruppe_id, bruker_id, rolle, status, invitert_av)
  values (g.id, bruker, 'medlem', 'invitert', (select auth.uid()));
  return intern.gruppesvar(g.id, bruker);
end;
$function$;

CREATE OR REPLACE FUNCTION public.kan_behandle_ide(ide uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select intern.krev_aktivt_medlemskap();
  select coalesce((
    select case
      when i.gruppe_id is null then public.er_systemarkitekt()
      else intern.kan_styre_gruppe(i.gruppe_id) and intern.kan_bidra_i_gruppe(i.gruppe_id)
    end
    from public.ideer i where i.id = kan_behandle_ide.ide
  ), false)
$function$;

CREATE OR REPLACE FUNCTION public.kan_bruke_direktemeldinger()
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select (select auth.uid()) is not null
    and intern.har_aktivt_medlemskap((select auth.uid()))
    and intern.direktemeldinger_aktivert()
$function$;

CREATE OR REPLACE FUNCTION public.kan_bruke_tilgangsnokler()
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select intern.har_aktivt_medlemskap((select auth.uid()))
    and intern.kan_bruke_tilgangsnokler((select auth.uid()))
$function$;

CREATE OR REPLACE FUNCTION public.kan_endre_lokalt_innhold()
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select intern.har_aktivt_medlemskap(auth.uid()) and (
    intern.kan_endre_omfang('fagmiljo', intern.arbeidsfagmiljo(auth.uid()), auth.uid())
    or exists (
      select 1 from intern.aktive_redaktoransvar(auth.uid()) a
      where a.omrade = 'fortolkning' and a.fagmiljo_id = intern.arbeidsfagmiljo(auth.uid())
    )
  )
$function$;

CREATE OR REPLACE FUNCTION public.kan_moderere_diskusjon(diskusjon uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select coalesce((
    select intern.kan_moderere_diskusjon(d)
    from public.diskusjoner d
    where d.id = kan_moderere_diskusjon.diskusjon
      and intern.har_aktivt_medlemskap((select auth.uid()))
      and intern.kan_lese_rekkevidde(d.omfang, d.fagmiljo_id, d.gruppe_id)
  ), false)
$function$;

CREATE OR REPLACE FUNCTION public.kan_moderere_diskusjoner(side text)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select coalesce(
    intern.har_aktivt_medlemskap((select auth.uid()))
    and intern.er_diskusjonsside(kan_moderere_diskusjoner.side)
    and intern.kan_moderere_diskusjonsside(kan_moderere_diskusjoner.side, (select auth.uid())),
    false
  )
$function$;

CREATE OR REPLACE FUNCTION public.kan_moderere_ide(ide uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select intern.krev_aktivt_medlemskap();
  select coalesce((
    select case
      when i.gruppe_id is null then public.er_systemarkitekt()
      else intern.kan_moderere_gruppe(i.gruppe_id)
    end
    from public.ideer i where i.id = kan_moderere_ide.ide
  ), false)
$function$;

CREATE OR REPLACE FUNCTION public.kan_se_utkast()
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select intern.har_aktivt_medlemskap(auth.uid()) and intern.har_endringsrett_noe(auth.uid())
$function$;

CREATE OR REPLACE FUNCTION public.kildesak_avslutt_prove(funn bigint, versjon integer, bevis text, agent text)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  rad public.kildefunn := intern.kildesak_for_agent(kildesak_avslutt_prove.funn, kildesak_avslutt_prove.versjon, kildesak_avslutt_prove.agent);
begin
  if not rad.prove then
    raise exception 'Sak nr. % er ikke en prøve.', rad.id using errcode = 'PT409';
  end if;
  if bevis is null or char_length(btrim(bevis)) not between 10 and 5000 then
    raise exception 'Testbeviset må ha 10–5000 tegn.' using errcode = '22023';
  end if;
  update public.kildefunn_tiltak t
  set status = 'kontrollert', bevis = 'Prøven er avsluttet; tiltaket var en del av prøven.', endret_kl = now(), endret_agent = btrim(agent)
  where t.funn = rad.id and t.status <> 'kontrollert';
  perform intern.kildesak_avslutt(rad.id, 'prove', null, btrim(agent), jsonb_build_object('bevis', btrim(bevis)));
  return rad.versjon + 1;
end;
$function$;

CREATE OR REPLACE FUNCTION public.kildesak_brukervarsel(funn bigint, versjon integer, tekst text, regler jsonb, agent text)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  rad public.kildefunn := intern.kildesak_for_agent(kildesak_brukervarsel.funn, kildesak_brukervarsel.versjon, kildesak_brukervarsel.agent);
  varsel jsonb;
begin
  if rad.prove or rad.tilstand not in ('faglig_gjennomgang', 'beslutning', 'oppfolging') then
    raise exception 'Et varsel i verktøyene kan bare settes for en reell sak i det faglige sporet.' using errcode = 'PT409';
  end if;
  if tekst is not null then
    if not intern.kildesak_tekst(tekst, 10, 300) then
      raise exception 'Varselet må ha 10–300 tegn og ingen kontrollsum.' using errcode = '22023';
    end if;
    if jsonb_typeof(regler) is distinct from 'array' or jsonb_array_length(regler) = 0
       or exists (
         select 1 from jsonb_array_elements(regler) r
         where jsonb_typeof(r -> 'versjon') is distinct from 'number' or not exists (
           select 1 from jsonb_array_elements(coalesce(rad.innhold -> 'berorte', '[]'::jsonb)) g
           where g ->> 'regel' = r ->> 'regel' and (g ->> 'versjon')::integer = (r ->> 'versjon')::integer)
       ) then
      raise exception 'Varselet må gjelde én eller flere regelversjoner saken faktisk berører.' using errcode = '22023';
    end if;
    varsel := jsonb_build_object(
      'tekst', btrim(tekst),
      'regler', (select jsonb_agg(distinct jsonb_build_object('regel', r ->> 'regel', 'versjon', (r ->> 'versjon')::integer)) from jsonb_array_elements(regler) r),
      'kl', now());
  end if;
  update public.kildefunn x set brukervarsel = varsel, versjon = x.versjon + 1, endret_kl = now() where x.id = rad.id;
  perform intern.kildesak_hendelse(rad.id, 'brukervarsel', rad.tilstand, rad.tilstand, null, btrim(agent), jsonb_build_object('varsel', varsel, 'forrige', rad.brukervarsel));
  return rad.versjon + 1;
end;
$function$;

CREATE OR REPLACE FUNCTION public.kildesak_faglig_sporsmal(funn bigint, versjon integer, sporsmal jsonb, agent text)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  rad public.kildefunn := intern.kildesak_for_agent(kildesak_faglig_sporsmal.funn, kildesak_faglig_sporsmal.versjon, kildesak_faglig_sporsmal.agent);
  s jsonb;
begin
  if not (rad.tilstand in ('faglig_gjennomgang', 'beslutning') or (rad.tilstand = 'oppfolging' and rad.nytt_innhold_kl is not null)) then
    raise exception 'Sak nr. % må ha en teknisk konklusjon om faglig relevans (eller nytt kildeinnhold under oppfølging) før et spørsmål legges frem for redaktøren.', rad.id using errcode = 'PT409';
  end if;
  s := intern.kildesak_sporsmal(rad, sporsmal);
  update public.kildefunn x
  set sporsmal = s, tilstand = 'beslutning', valg = null, valg_merknad = null, valg_av = null, valg_kl = null,
      nytt_innhold_kl = null, versjon = x.versjon + 1, endret_kl = now()
  where x.id = rad.id;
  perform intern.kildesak_hendelse(rad.id, 'faglig_sporsmal', rad.tilstand, 'beslutning', null, btrim(agent),
    jsonb_build_object('sporsmal', s, 'erstattet', rad.sporsmal));
  return rad.versjon + 1;
end;
$function$;

CREATE OR REPLACE FUNCTION public.kildesak_teknisk_konklusjon(funn bigint, versjon integer, konklusjon text, begrunnelse text, bevis jsonb, agent text)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  rad public.kildefunn := intern.kildesak_for_agent(kildesak_teknisk_konklusjon.funn, kildesak_teknisk_konklusjon.versjon, kildesak_teknisk_konklusjon.agent);
  k text := kildesak_teknisk_konklusjon.konklusjon;
  b jsonb := kildesak_teknisk_konklusjon.bevis;
  til text;
begin
  if k is null or k not in ('uten_faglig_betydning', 'uavklart', 'faglig_relevant', 'mulig_alvorlig_risiko', 'dekket_av_beslutning') then
    raise exception 'Ukjent konklusjon; bruk uten_faglig_betydning, uavklart, faglig_relevant, mulig_alvorlig_risiko eller dekket_av_beslutning.' using errcode = '22023';
  end if;
  if begrunnelse is null or char_length(btrim(begrunnelse)) not between 10 and 5000 then
    raise exception 'Begrunnelsen må ha 10–5000 tegn.' using errcode = '22023';
  end if;
  if b is not null and jsonb_typeof(b) <> 'object' then
    raise exception 'Beviset må være et objekt.' using errcode = '22023';
  end if;
  if rad.tilstand not in ('teknisk_utredning', 'uavklart') and k not in ('faglig_relevant', 'mulig_alvorlig_risiko', 'dekket_av_beslutning') then
    raise exception 'Sak nr. % er allerede i det faglige sporet; den kan bare bekreftes som faglig relevant, løftes som mulig alvorlig risiko eller, under oppfølging, avgjøres som dekket av beslutningen.', rad.id using errcode = 'PT409';
  end if;
  if k = 'dekket_av_beslutning' then
    if rad.tilstand <> 'oppfolging' or rad.nytt_innhold_kl is null then
      raise exception 'Dekket av beslutningen gjelder bare nytt kildeinnhold i en sak under oppfølging.' using errcode = 'PT409';
    end if;
    if b is null or b ->> 'kontroll' is null or char_length(btrim(b ->> 'kontroll')) not between 5 and 500 then
      raise exception 'Dekket av beslutningen krever bevis med hvor vurderingen kan etterprøves (kontroll).' using errcode = '22023';
    end if;
  end if;

  if k = 'uten_faglig_betydning' then
    if rad.prove or rad.kilde <> 'dokument' or rad.art <> 'endret' then
      raise exception 'Bare et endret kildedokument kan avsluttes teknisk; en prøve, en kilde som er borte eller ikke svarer, FEST og Psychiatrienet krever faglig vurdering.' using errcode = 'PT409';
    end if;
    if b is null
       or (b ->> 'metode') is null or (b ->> 'metode') not in ('avsnittsavtrykk', 'kildeversjon', 'manuell_sammenligning')
       or b ->> 'sammenlignet' is null or char_length(btrim(b ->> 'sammenlignet')) not between 20 and 2000
       or b ->> 'grunnlag' is null or char_length(btrim(b ->> 'grunnlag')) not between 5 and 1000
       or b ->> 'kontroll' is null or char_length(btrim(b ->> 'kontroll')) not between 5 and 500 then
      raise exception 'Uten faglig betydning krever bevis: metode (avsnittsavtrykk, kildeversjon eller manuell_sammenligning, aldri en kontrollsum alene), sammenlignet, grunnlag og kontroll.' using errcode = '22023';
    end if;
  end if;
  if k = 'mulig_alvorlig_risiko' and not intern.kildesak_tekst(begrunnelse, 10, 2000) then
    raise exception 'Begrunnelsen for en mulig alvorlig risiko vises for redaktøren: 10–2000 tegn uten kontrollsummer.' using errcode = '22023';
  end if;

  -- Et mulig sikkerhetsproblem mens et spørsmål venter eller en beslutning følges
  -- opp, gjør saken til et sikkerhetsproblem under faglig vurdering igjen:
  -- spørsmålet og anbefalingen ble formulert før risikovurderingen, så de
  -- trekkes tilbake (med historikken), og saken verken besluttes på dem,
  -- avsluttes eller blir liggende uten prikk.
  til := case
    when k = 'uten_faglig_betydning' then 'avsluttet'
    when k = 'uavklart' then 'uavklart'
    when rad.tilstand in ('teknisk_utredning', 'uavklart') then 'faglig_gjennomgang'
    when k = 'mulig_alvorlig_risiko' and rad.tilstand in ('beslutning', 'oppfolging') then 'faglig_gjennomgang'
    else rad.tilstand
  end;

  update public.kildefunn x
  set konklusjon = k, konklusjon_kl = now(), konklusjon_tekst = btrim(begrunnelse),
      alvor = case when k = 'mulig_alvorlig_risiko' then 'sikkerhet' else x.alvor end,
      tilstand = case when til = 'avsluttet' then x.tilstand else til end,
      -- Tilbake til faglig vurdering: spørsmålet og beslutningen står i hendelsene, tiltakene står.
      sporsmal = case when x.tilstand in ('beslutning', 'oppfolging') and til = 'faglig_gjennomgang' then null else x.sporsmal end,
      valg = case when x.tilstand in ('beslutning', 'oppfolging') and til = 'faglig_gjennomgang' then null else x.valg end,
      valg_merknad = case when x.tilstand in ('beslutning', 'oppfolging') and til = 'faglig_gjennomgang' then null else x.valg_merknad end,
      valg_av = case when x.tilstand in ('beslutning', 'oppfolging') and til = 'faglig_gjennomgang' then null else x.valg_av end,
      valg_kl = case when x.tilstand in ('beslutning', 'oppfolging') and til = 'faglig_gjennomgang' then null else x.valg_kl end,
      -- Under oppfølging er nytt innhold bare vurdert med en eksplisitt avgjørelse om dekning (eller et nytt spørsmål).
      nytt_innhold_kl = case when x.tilstand = 'oppfolging' and k <> 'dekket_av_beslutning' then x.nytt_innhold_kl end,
      versjon = x.versjon + 1, endret_kl = now()
  where x.id = rad.id;
  perform intern.kildesak_hendelse(rad.id, 'teknisk_konklusjon', rad.tilstand, til, null, btrim(agent),
    jsonb_build_object('konklusjon', k, 'begrunnelse', btrim(begrunnelse), 'bevis', b, 'avtrykk', rad.avtrykk)
    || case when rad.tilstand in ('beslutning', 'oppfolging') and til = 'faglig_gjennomgang' then jsonb_build_object(
         'sporsmal_tilbaketrukket', rad.sporsmal,
         'valg_for', case when rad.valg is null then null else jsonb_build_object('valg', rad.valg, 'merknad', rad.valg_merknad, 'av', rad.valg_av, 'kl', rad.valg_kl) end)
       else '{}'::jsonb end);
  if til = 'avsluttet' then
    perform intern.kildesak_avslutt(rad.id, 'teknisk_avklart', null, btrim(agent), jsonb_build_object('bevis', b));
  elsif k = 'dekket_av_beslutning' then
    -- Det nye innholdet er vurdert og dekket av beslutningen; er tiltakene allerede kontrollert, er saken ferdig.
    perform intern.kildesak_ferdig(rad.id, null, btrim(agent));
  end if;
  return (select x.versjon from public.kildefunn x where x.id = rad.id);
end;
$function$;

CREATE OR REPLACE FUNCTION public.kildesak_tiltak(tiltak bigint, versjon integer, status text, bevis text, lenke text, agent text)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  t public.kildefunn_tiltak;
  sak bigint;
  rad public.kildefunn;
  ny text := kildesak_tiltak.status;
begin
  select x.funn into sak from public.kildefunn_tiltak x where x.id = kildesak_tiltak.tiltak;
  if not found then
    raise exception 'Tiltak nr. % finnes ikke.', kildesak_tiltak.tiltak using errcode = 'PT409';
  end if;
  -- Saken låses først, som i beslutningen, og versjonen må være den agenten leste.
  rad := intern.kildesak_for_agent(sak, kildesak_tiltak.versjon, kildesak_tiltak.agent);
  if rad.tilstand <> 'oppfolging' then
    raise exception 'Saken til tiltak nr. % følges ikke opp lenger.', kildesak_tiltak.tiltak using errcode = 'PT409';
  end if;
  select * into t from public.kildefunn_tiltak x where x.id = kildesak_tiltak.tiltak for update;
  if ny is null or ny not in ('pagar', 'utfort', 'kontrollert', 'feilet')
     or t.status = 'kontrollert'
     or (ny = 'kontrollert' and t.status <> 'utfort')
     or ny = t.status then
    raise exception 'Tiltak nr. % kan ikke gå fra % til %.', t.id, t.status, coalesce(ny, '–') using errcode = 'PT409';
  end if;
  update public.kildefunn_tiltak x
  set status = ny, bevis = coalesce(nullif(btrim(kildesak_tiltak.bevis), ''), x.bevis), lenke = coalesce(nullif(btrim(kildesak_tiltak.lenke), ''), x.lenke),
      endret_kl = now(), endret_av = null, endret_agent = btrim(agent)
  where x.id = t.id;
  update public.kildefunn k set versjon = k.versjon + 1, endret_kl = now() where k.id = t.funn;
  perform intern.kildesak_hendelse(t.funn, 'tiltak', t.status, ny, null, btrim(agent),
    jsonb_build_object('tiltak', t.id, 'art', t.art, 'bevis', kildesak_tiltak.bevis, 'lenke', kildesak_tiltak.lenke));
  perform intern.kildesak_ferdig(t.funn, null, btrim(agent));
  return ny;
end;
$function$;

CREATE OR REPLACE FUNCTION public.kommenter_forslag(forslag uuid, tekst text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  t text := intern.behandlertekst(kommenter_forslag.tekst, true, 'Kommentaren');
  f public.endringsforslag := intern.krev_forslag_til_behandling(kommenter_forslag.forslag);
begin
  if f.status = 'trukket' then
    raise exception 'Forslaget er trukket.' using errcode = 'PT409';
  end if;
  f := intern.ta_hvis_nytt(f);
  perform intern.forslagsovergang(
    f.id, array['under_behandling', 'venter_pa_forslagsstiller', 'godkjent', 'innarbeidet', 'avvist'], null, 'kommentar', t
  );
end;
$function$;

CREATE OR REPLACE FUNCTION public.kontooperasjon_aktivt_medlemskap(bruker uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select intern.har_aktivt_medlemskap(kontooperasjon_aktivt_medlemskap.bruker)
$function$;

CREATE OR REPLACE FUNCTION public.kontooperasjon_fjern_midlertidig_passord(bruker uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if not exists (
    select 1 from public.profiles p
    where p.id = kontooperasjon_fjern_midlertidig_passord.bruker and p.must_change_password
  ) or intern.er_teknisk_konto(bruker) then
    raise exception 'Kontoen har ikke noe midlertidig passord.' using errcode = '42501';
  end if;
  update auth.users u set encrypted_password = ''
  where u.id = kontooperasjon_fjern_midlertidig_passord.bruker;
  -- Fornyelsesnøklene og metodene følger øktene (on delete cascade).
  delete from auth.sessions s
  where s.user_id = kontooperasjon_fjern_midlertidig_passord.bruker
    and exists (
      select 1 from auth.mfa_amr_claims c
      where c.session_id = s.id and c.authentication_method = 'password'
    );
end;
$function$;

CREATE OR REPLACE FUNCTION public.kontooperasjon_forste_administrator(bruker uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform intern.las_tilgang(null, 'første administrator (bootstrap)');
  if not exists (select 1 from public.profiles p where p.id = bruker) then
    raise exception 'Ukjent bruker.' using errcode = 'P0002';
  end if;

  update public.profiles p set role = 'admin' where p.id = bruker and p.role <> 'admin';

  insert into public.fagmiljoadministratorer (bruker_id, fagmiljo_id)
  select m.bruker_id, m.fagmiljo_id
  from public.medlemskap m
  where m.bruker_id = bruker and m.primaer and m.status = 'aktiv'
    and not exists (
      select 1 from public.fagmiljoadministratorer a
      where a.bruker_id = m.bruker_id and a.fagmiljo_id = m.fagmiljo_id and a.til is null
    );

  if not exists (
    select 1 from public.systemroller s where s.rolle = 'systemarkitekt' and s.tilbakekalt_kl is null
  ) then
    insert into public.systemroller (bruker_id, rolle) values (bruker, 'systemarkitekt');
  end if;
end;
$function$;

CREATE OR REPLACE FUNCTION public.kontooperasjon_frigi_passord(aktor uuid, mal uuid, reservasjon uuid)
 RETURNS void
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
  delete from intern.passordreservasjoner r
  where r.bruker_id = kontooperasjon_frigi_passord.mal
    and r.aktor = kontooperasjon_frigi_passord.aktor
    and r.nokkel = kontooperasjon_frigi_passord.reservasjon
$function$;

CREATE OR REPLACE FUNCTION public.kontooperasjon_fullfor_passord(aktor uuid, mal uuid, reservasjon uuid)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  merke bigint;
  brukernavn text;
begin
  perform intern.las_tilgang(aktor, 'nytt-passord');
  perform intern.krev_myndighet_over(aktor, mal, 'passord');

  -- Er reservasjonen ute og tatt over av en annen, har den andre kanskje
  -- skrevet sitt passord etter dette; da gis ikke dette ut.
  delete from intern.passordreservasjoner r
  where r.bruker_id = mal and r.aktor = kontooperasjon_fullfor_passord.aktor and r.nokkel = reservasjon
  returning r.merke into merke;

  if merke is null then
    raise exception 'Tilbakestillingen ble avbrutt eller tatt over av en annen, så passordet ble ikke gitt ut. Prøv igjen.'
      using errcode = '40001';
  end if;

  if merke <> intern.tilgangsmerke(mal) then
    raise exception 'Tilgangene til brukeren ble endret mens passordet ble laget, så det ble ikke gitt ut. Prøv igjen.'
      using errcode = '40001';
  end if;

  update public.profiles p set must_change_password = true
  where p.id = mal
  returning p.username into brukernavn;

  insert into public.tilgangslogg (aktor, handling, bruker_id, grunn)
  values (aktor, 'passord.update', mal, intern.tilgangsgrunn());

  return brukernavn;
end;
$function$;

CREATE OR REPLACE FUNCTION public.kontooperasjon_klarer_konto(aktor uuid, brukernavn text, fagmiljo uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  mal uuid := intern.opprettelsesfagmiljo(kontooperasjon_klarer_konto.fagmiljo);
  avslag text[];
  annen public.kontoreservasjoner;
  ny_nokkel uuid;
begin
  perform intern.las_tilgang(aktor, 'opprett-bruker: kontroll');
  avslag := intern.opprettelsesavslag(aktor, mal);
  if avslag is not null then
    raise exception '%', avslag[2] using errcode = avslag[1];
  end if;

  select * into annen from public.kontoreservasjoner r
  where r.username = kontooperasjon_klarer_konto.brukernavn
    and r.reservert_kl >= now() - interval '15 minutes'
    and (r.aktor is distinct from kontooperasjon_klarer_konto.aktor or r.fagmiljo_id is distinct from mal);
  if found then
    raise exception 'Brukernavnet er i ferd med å bli opprettet av en annen. Prøv igjen om litt.'
      using errcode = '55P03';
  end if;

  insert into public.kontoreservasjoner as r (username, reservert_kl, aktor, fagmiljo_id)
  values (kontooperasjon_klarer_konto.brukernavn, now(), kontooperasjon_klarer_konto.aktor, mal)
  on conflict (username) do update
    set reservert_kl = excluded.reservert_kl, aktor = excluded.aktor, fagmiljo_id = excluded.fagmiljo_id,
        nokkel = gen_random_uuid()
  returning r.nokkel into ny_nokkel;

  return (select intern.fagmiljoreferanse(f) || jsonb_build_object('reservasjon', ny_nokkel) from public.fagmiljoer f where f.id = mal);
end;
$function$;

CREATE OR REPLACE FUNCTION public.kontooperasjon_klarer_konto(aktor uuid, brukernavn text, fagmiljo uuid, epost text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  adresse text := intern.epost_normalisert(epost);
  svar jsonb;
begin
  if not public.epost_er_gyldig(adresse) then
    raise exception 'Skriv inn en gyldig e-postadresse.' using errcode = '22023';
  end if;
  svar := public.kontooperasjon_klarer_konto(aktor, brukernavn, fagmiljo);
  if exists (select 1 from auth.users u where lower(u.email) = adresse)
    or exists (
      select 1 from public.kontoreservasjoner r
      where r.epost = adresse and r.username <> kontooperasjon_klarer_konto.brukernavn
        and r.reservert_kl >= now() - interval '15 minutes'
    )
  then
    raise exception 'E-postadressen er allerede i bruk.' using errcode = '23505';
  end if;
  update public.kontoreservasjoner r set epost = null
  where r.epost = adresse and r.username <> kontooperasjon_klarer_konto.brukernavn;
  update public.kontoreservasjoner r set epost = adresse
  where r.username = kontooperasjon_klarer_konto.brukernavn;
  return svar;
end;
$function$;

CREATE OR REPLACE FUNCTION public.kontooperasjon_klarer_passord(aktor uuid, mal uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  nokkel uuid;
begin
  perform intern.las_tilgang(aktor, 'nytt-passord: kontroll');
  perform intern.krev_myndighet_over(aktor, mal, 'passord');

  if exists (
    select 1 from intern.passordreservasjoner r
    where r.bruker_id = mal and r.reservert_kl > now() - interval '10 minutes'
  ) then
    raise exception 'Brukeren får allerede nytt passord av en annen administrator. Prøv igjen om litt.'
      using errcode = '55P03';
  end if;

  insert into intern.passordreservasjoner as r (bruker_id, aktor, merke)
  values (mal, aktor, intern.tilgangsmerke(mal))
  on conflict (bruker_id) do update
    set aktor = excluded.aktor, merke = excluded.merke,
        nokkel = gen_random_uuid(), reservert_kl = now()
  returning r.nokkel into nokkel;

  return nokkel;
end;
$function$;

CREATE OR REPLACE FUNCTION public.kontooperasjon_mobilinnlogging_forbered(bruker uuid, krav jsonb, kode text)
 RETURNS TABLE(id uuid, nokkel text, epost text)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  m intern.mobilinnlogginger;
  okt uuid;
  adresse text;
begin
  perform intern.krev_mobilgodkjenner(bruker, krav);
  okt := (krav ->> 'session_id')::uuid;
  select lower(u.email) into adresse from auth.users u where u.id = bruker for key share;

  select * into m from intern.mobilinnlogginger f
  where f.kode = upper(kontooperasjon_mobilinnlogging_forbered.kode)
    and f.utloper_kl > now()
    and f.godkjent_kl is null
  for update;
  if not found then
    raise exception 'Koden er ukjent eller utløpt. Be om en ny kode på PC-en.' using errcode = 'P0002';
  end if;
  if m.reservert_til > now() and m.reservert_okt is distinct from okt then
    raise exception 'Koden godkjennes allerede fra en annen enhet.' using errcode = '55P03';
  end if;

  update intern.mobilinnlogginger f
  set reservert_okt = okt,
      reservert_til = now() + (select fr.reservert from intern.mobilinnlogging_frister() fr)
  where f.id = m.id;
  return query select m.id, m.nokkel, adresse;
end;
$function$;

CREATE OR REPLACE FUNCTION public.kontooperasjon_mobilinnlogging_godkjenn(bruker uuid, krav jsonb, foresporsel uuid, chiffer text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  m intern.mobilinnlogginger;
begin
  perform intern.krev_mobilgodkjenner(bruker, krav);
  if chiffer is null or length(chiffer) > 1024 or chiffer !~ '^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$' then
    raise exception 'Ugyldig forespørsel.' using errcode = '22023';
  end if;

  select * into m from intern.mobilinnlogginger f
  where f.id = foresporsel
    and f.utloper_kl > now()
    and f.godkjent_kl is null
    and f.reservert_okt = (krav ->> 'session_id')::uuid
    and f.reservert_til > now()
  for update;
  if not found then
    raise exception 'Koden er ukjent eller utløpt. Be om en ny kode på PC-en.' using errcode = 'P0002';
  end if;

  update intern.mobilinnlogginger f
  set bruker_id = bruker,
      godkjent_okt = m.reservert_okt,
      godkjent_kl = now(),
      chiffer = kontooperasjon_mobilinnlogging_godkjenn.chiffer,
      reservert_okt = null,
      reservert_til = null
  where f.id = m.id;

  insert into public.tilgangslogg (aktor, handling, bruker_id, grunn, foer, etter)
  values (
    bruker, 'mobilinnlogging.update', bruker,
    'Innlogging på en PC godkjent med tilgangsnøkkel på mobilen (#757)',
    jsonb_build_object('foresporsel', m.id, 'status', 'venter'),
    jsonb_build_object('foresporsel', m.id, 'status', 'godkjent', 'okt', m.reservert_okt)
  );
end;
$function$;

CREATE OR REPLACE FUNCTION public.kontooperasjon_mobilinnlogging_slipp(bruker uuid, krav jsonb, foresporsel uuid)
 RETURNS void
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
  update intern.mobilinnlogginger f
  set reservert_okt = null, reservert_til = null
  where f.id = foresporsel
    and f.godkjent_kl is null
    and f.reservert_okt = (krav ->> 'session_id')::uuid
    and bruker::text = krav ->> 'sub'
$function$;

CREATE OR REPLACE FUNCTION public.kontooperasjon_sett_rolle(aktor uuid, mal uuid, rolle brukerrolle)
 RETURNS profiles
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  profil public.profiles;
begin
  perform intern.las_tilgang(aktor, 'sett-rolle: ' || rolle::text);
  perform intern.krev_myndighet_over(aktor, mal, 'rolle');

  select * into profil from public.profiles p where p.id = mal for update;

  if rolle = 'admin' then
    -- Et midlertidig passord kan være kjent av den som laget det. Kontoen
    -- skal ikke få mer enn den har, før eieren har valgt sitt eget.
    if profil.role <> 'admin' and (profil.must_change_password or not profil.onboarding_completed) then
      raise exception 'Brukeren må ha logget inn og valgt sitt eget passord først.'
        using errcode = 'PT409';
    end if;
  elsif profil.role = 'admin' and not exists (
    select 1 from public.profiles p where p.role = 'admin' and p.id <> mal
  ) then
    raise exception 'Den siste med adminrollen kan ikke miste den.' using errcode = '23514';
  end if;

  update public.profiles p set role = rolle where p.id = mal returning * into profil;
  return profil;
end;
$function$;

CREATE OR REPLACE FUNCTION public.kuratering_admin(handling text, data jsonb DEFAULT '{}'::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  return kuratering.utfor_handling(kuratering.admin_aktor(), handling, data);
end;
$function$;

CREATE OR REPLACE FUNCTION public.kuratering_agent(nokkel text, handling text, data jsonb DEFAULT '{}'::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  return kuratering.utfor_handling(kuratering.agent_med_nokkel(nokkel), handling, data);
end;
$function$;

CREATE OR REPLACE FUNCTION public.kuratering_agent_kjent(nokkel text)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select coalesce(char_length(nokkel) between 32 and 200, false) and exists (
    select 1
    from kuratering.agenter x
    where x.aktiv and x.nokkel_sha256 = encode(sha256(convert_to(nokkel, 'UTF8')), 'hex')
  );
$function$;

CREATE OR REPLACE FUNCTION public.kuratering_arkiv_neste(antall integer)
 RETURNS uuid[]
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select coalesce(array_agg(v.id order by v.ryddet_kl, v.id), '{}')
  from (
    select x.id, x.ryddet_kl from kuratering.arkivering_venter x order by x.ryddet_kl, x.id
    limit least(greatest(coalesce(antall, 1), 1), 100)
  ) v
$function$;

CREATE OR REPLACE FUNCTION public.kuratering_arkiv_ny_kopi(grener uuid[], kopi text)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  n integer;
begin
  perform set_config('kuratering.arkiverer', 'kopi', true);
  update kuratering.arkiv a set kopi = kuratering_arkiv_ny_kopi.kopi where a.gren = any (grener);
  get diagnostics n = row_count;
  perform set_config('kuratering.arkiverer', '', true);
  return n;
end;
$function$;

CREATE OR REPLACE FUNCTION public.kuratering_arkiv_status()
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select jsonb_build_object(
    'arkivert', (select count(*) from kuratering.arkiv),
    'bytes', (select coalesce(sum(a.bytes), 0) from kuratering.arkiv a),
    'venter', (select count(*) from kuratering.arkivering_venter),
    'uten_fil', (
      select count(*) from kuratering.arkiv a
      where not exists (
        select 1 from storage.objects o
        where o.bucket_id = 'kurateringsarkiv' and o.name = a.sti and (o.metadata ->> 'size')::bigint = a.bytes
      )
    ),
    'uten_gren', (
      select count(*) from storage.objects o
      where o.bucket_id = 'kurateringsarkiv' and not exists (select 1 from kuratering.arkiv a where a.sti = o.name)
    )
  )
$function$;

CREATE OR REPLACE FUNCTION public.kuratering_arkiv_tekst(gren uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select jsonb_build_object('tekst', t.tekst, 'sha256', kuratering.arkivsum(t.tekst))
  from (select kuratering.arkivtekst(kuratering_arkiv_tekst.gren) as tekst) t
$function$;

CREATE OR REPLACE FUNCTION public.kuratering_arkiv_uten_kopi(gyldige text[], antall integer)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select coalesce(jsonb_agg(jsonb_build_object('gren', v.gren, 'sti', v.sti, 'sha256', v.sha256)), '[]'::jsonb)
  from (
    select a.gren, a.sti, a.sha256 from kuratering.arkiv a
    where a.kopi <> all (gyldige)
    order by a.arkivert_kl, a.gren
    limit least(greatest(coalesce(antall, 1), 1), 100)
  ) v
$function$;

CREATE OR REPLACE FUNCTION public.kuratering_arkiver(gren uuid, sha256 text, fil_sha256 text, bytes bigint, kopi text)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  return kuratering.arkiver(gren, sha256, fil_sha256, bytes, kopi);
end;
$function$;

CREATE OR REPLACE FUNCTION public.kuratering_kostatus()
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select coalesce(jsonb_agg(jsonb_build_object(
    'id', g.id,
    'stoff', g.stoff,
    'art', g.art,
    'status', g.status,
    'revisjon', g.revisjon,
    'runde', g.runde,
    'oppdatert_kl', g.oppdatert_kl,
    'publisert_kl', g.publisert_kl,
    'utsatte', coalesce((
      select jsonb_agg(p.nokkel order by p.i)
      from unnest(kuratering.kontrollpunkter()) with ordinality p(nokkel, i)
      where p.nokkel = any (g.utsatte)
    ), '[]'::jsonb),
    'kuratorjobber', to_jsonb(g.kuratorjobber)
  ) order by g.opprettet_kl), '[]'::jsonb)
  from kuratering.grener g
$function$;

CREATE OR REPLACE FUNCTION public.lagre_intervallregelsett(objekt uuid, forventet_revisjon integer, innhold jsonb, kommentarer jsonb)
 RETURNS objektstatus
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform intern.krev_redaktor();
  return intern.lagre_regelsett('intervallregelsett', objekt, forventet_revisjon, innhold, kommentarer);
end;
$function$;

CREATE OR REPLACE FUNCTION public.lagre_oppgave(oppgave uuid, tittel text, prompt text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  ren_tittel text := btrim(coalesce(lagre_oppgave.tittel, ''));
  tom boolean := btrim(coalesce(lagre_oppgave.prompt, '')) = '';
begin
  perform intern.krev_idevalg_admin();
  if ren_tittel = '' then
    raise exception 'Skriv en overskrift.' using errcode = '23514';
  end if;
  perform intern.las_oppgave_for_endring(lagre_oppgave.oppgave);
  update public.oppgaver o
  set tittel = ren_tittel,
    prompt = coalesce(lagre_oppgave.prompt, ''),
    endret_kl = now(),
    status = case when o.status = 'klar' and not tom then 'klar' else 'under_arbeid' end::public.oppgavestatus,
    klar_kl = case when o.status = 'klar' and not tom then o.klar_kl end
  where o.id = lagre_oppgave.oppgave;
end;
$function$;

CREATE OR REPLACE FUNCTION public.lagre_pushabonnement(endepunkt text, p256dh text, auth text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  aktor uuid := (select auth.uid());
begin
  perform intern.krev_aktivt_medlemskap();
  insert into public.pushabonnementer as p (endepunkt, bruker_id, p256dh, auth)
  values (lagre_pushabonnement.endepunkt, aktor, lagre_pushabonnement.p256dh, lagre_pushabonnement.auth)
  on conflict on constraint pushabonnementer_pkey do update
    set p256dh = excluded.p256dh, auth = excluded.auth, endret_kl = now()
    where p.bruker_id = aktor and (p.p256dh, p.auth) is distinct from (excluded.p256dh, excluded.auth);
  if not exists (
    select 1 from public.pushabonnementer p
    where p.endepunkt = lagre_pushabonnement.endepunkt and p.bruker_id = aktor
  ) then
    raise exception 'Endepunktet står på en annen konto.' using errcode = 'PT409';
  end if;
  delete from public.pushabonnementer x
  where x.bruker_id = aktor
    and x.endepunkt in (
      select y.endepunkt from public.pushabonnementer y
      where y.bruker_id = aktor
      order by y.endret_kl desc, y.endepunkt
      offset intern.maks_pushabonnementer()
    );
end;
$function$;

CREATE OR REPLACE FUNCTION public.lagre_scenarioregelsett(objekt uuid, forventet_revisjon integer, innhold jsonb, kommentarer jsonb)
 RETURNS objektstatus
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform intern.krev_redaktor();
  return intern.lagre_regelsett('scenarioregelsett', objekt, forventet_revisjon, innhold, kommentarer);
end;
$function$;

CREATE OR REPLACE FUNCTION public.lagre_stilling(stilling uuid, kategori uuid, navn text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  rent text;
  ny_id uuid;
begin
  perform intern.krev_systemarkitekt();
  perform intern.las_stillingslisten();
  rent := intern.stillingsnavn(lagre_stilling.navn);
  if not exists (select 1 from public.stillingskategorier k where k.id = lagre_stilling.kategori) then
    raise exception 'Kategorien finnes ikke lenger.' using errcode = 'P0002';
  end if;
  if exists (
    select 1 from public.stillinger s
    where lower(s.navn) = lower(rent) and s.id is distinct from lagre_stilling.stilling
  ) then
    raise exception 'Det finnes alt en stilling som heter «%».', rent using errcode = '23505';
  end if;
  if lagre_stilling.stilling is null then
    insert into public.stillinger (kategori_id, navn, rekkefolge)
    select lagre_stilling.kategori, rent, coalesce(max(s.rekkefolge) + 1, 0)
    from public.stillinger s where s.kategori_id = lagre_stilling.kategori
    returning stillinger.id into ny_id;
  else
    update public.stillinger s
    set navn = rent,
      kategori_id = lagre_stilling.kategori,
      rekkefolge = case
        when s.kategori_id = lagre_stilling.kategori then s.rekkefolge
        else (select coalesce(max(o.rekkefolge) + 1, 0) from public.stillinger o where o.kategori_id = lagre_stilling.kategori)
      end
    where s.id = lagre_stilling.stilling
    returning s.id into ny_id;
    if ny_id is null then
      raise exception 'Stillingen finnes ikke lenger.' using errcode = 'P0002';
    end if;
  end if;
  return ny_id;
end;
$function$;

CREATE OR REPLACE FUNCTION public.lagre_stillingskategori(kategori uuid, navn text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  rent text;
  ny_id uuid;
begin
  perform intern.krev_systemarkitekt();
  perform intern.las_stillingslisten();
  rent := intern.stillingsnavn(lagre_stillingskategori.navn);
  if exists (
    select 1 from public.stillingskategorier k
    where lower(k.navn) = lower(rent) and k.id is distinct from lagre_stillingskategori.kategori
  ) then
    raise exception 'Det finnes alt en kategori som heter «%».', rent using errcode = '23505';
  end if;
  if lagre_stillingskategori.kategori is null then
    insert into public.stillingskategorier (navn, rekkefolge)
    select rent, coalesce(max(k.rekkefolge) + 1, 0) from public.stillingskategorier k
    returning stillingskategorier.id into ny_id;
  else
    update public.stillingskategorier k set navn = rent
    where k.id = lagre_stillingskategori.kategori
    returning k.id into ny_id;
    if ny_id is null then
      raise exception 'Kategorien finnes ikke lenger.' using errcode = 'P0002';
    end if;
  end if;
  return ny_id;
end;
$function$;

CREATE OR REPLACE FUNCTION public.lagre_thc_regelsett(objekt uuid, forventet_revisjon integer, innhold jsonb, kommentarer jsonb)
 RETURNS objektstatus
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform intern.krev_redaktor();
  return intern.lagre_regelsett('thc_regelsett', objekt, forventet_revisjon, innhold, kommentarer);
end;
$function$;

CREATE OR REPLACE FUNCTION public.lagre_utkast(objekt uuid, forventet_revisjon integer, innhold jsonb)
 RETURNS objektstatus
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  forfatter public.profiles := intern.krev_redaktor();
begin
  return intern.lagre_objekt(lagre_utkast.objekt, lagre_utkast.forventet_revisjon, lagre_utkast.innhold, forfatter);
end;
$function$;

CREATE OR REPLACE FUNCTION public.legemiddeldata_avbryt_synk(synk bigint, feil text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform legemiddeldata.pagaende(synk);
  delete from legemiddeldata.innlasting where synk_id = synk;
  update legemiddeldata.synkroniseringer set
    status = 'feilet',
    avsluttet_kl = now(),
    feil = left(legemiddeldata_avbryt_synk.feil, 2000)
  where id = synk;
end;
$function$;

CREATE OR REPLACE FUNCTION public.legemiddeldata_avbryt_synk(synk bigint, feil text, fil jsonb)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform legemiddeldata.pagaende(synk);
  delete from legemiddeldata.innlasting where synk_id = synk;
  update legemiddeldata.synkroniseringer set
    status = 'feilet',
    avsluttet_kl = now(),
    feil = left(legemiddeldata_avbryt_synk.feil, 2000),
    trinn = case when fil ->> 'trinn' in ('kontakt', 'nedlasting', 'lesing', 'innbytte') then fil ->> 'trinn' end,
    ny_fil = case when jsonb_typeof(fil -> 'ny_fil') = 'boolean' then (fil ->> 'ny_fil')::boolean end,
    etag = left(fil ->> 'etag', 500),
    sist_endret = left(fil ->> 'sist_endret', 200),
    sha256 = case when fil ->> 'sha256' ~ '^[0-9a-f]{64}$' then fil ->> 'sha256' end,
    parserversjon = case when jsonb_typeof(fil -> 'parserversjon') = 'number' then (fil ->> 'parserversjon')::integer end
  where id = synk;
end;
$function$;

CREATE OR REPLACE FUNCTION public.legemiddeldata_forrige_synk(kilde text)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select jsonb_build_object('etag', s.etag, 'sha256', s.sha256, 'parserversjon', s.parserversjon)
  from legemiddeldata.synkroniseringer s
  where s.kilde = legemiddeldata_forrige_synk.kilde
    and s.status in ('fullfort', 'uendret')
    and s.sha256 is not null
  order by s.id desc
  limit 1
$function$;

CREATE OR REPLACE FUNCTION public.legemiddeldata_fullfor_synk(synk bigint, fil jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  e record;
  inn integer;
  aktive integer;
  nye integer;
  endrede integer;
  utgatte integer;
  opptelling jsonb := '{}';
begin
  perform legemiddeldata.pagaende(synk);

  for e in select navn, minste_andel from legemiddeldata.entiteter order by navn loop
    select count(*) into inn
    from legemiddeldata.innlasting i
    where i.synk_id = synk and i.entitet = e.navn;

    execute format('select count(*) from legemiddeldata.%I where utgatt_kl is null', e.navn) into aktive;

    if inn = 0 or inn < ceil(aktive * e.minste_andel) then
      raise exception 'Uttrekket ser ufullstendig ut: % rader av typen %, mot % i dag.', inn, e.navn, aktive
        using errcode = '22023';
    end if;

    execute format(
      $sql$
        select
          count(*) filter (where t.fest_id is null),
          count(*) filter (where t.fest_id is not null
                             and (t.hash <> md5(i.data::text) or t.utgatt_kl is not null))
        from legemiddeldata.innlasting i
        left join legemiddeldata.%I t on t.fest_id = i.fest_id
        where i.synk_id = $1 and i.entitet = $2
      $sql$, e.navn)
    into nye, endrede
    using synk, e.navn;

    execute format(
      $sql$
        insert into legemiddeldata.%1$I as t
          (fest_id, data, hash, fest_tidspunkt, forst_sett_kl, sist_endret_kl, sist_sett_synk)
        select i.fest_id, i.data, md5(i.data::text), i.tidspunkt, now(), now(), $1
        from legemiddeldata.innlasting i
        where i.synk_id = $1 and i.entitet = $2
        on conflict (fest_id) do update set
          data = excluded.data,
          hash = excluded.hash,
          fest_tidspunkt = excluded.fest_tidspunkt,
          sist_endret_kl = case
            when t.hash is distinct from excluded.hash or t.utgatt_kl is not null then now()
            else t.sist_endret_kl
          end,
          sist_sett_synk = $1,
          utgatt_kl = null
        where t.hash is distinct from excluded.hash
           or t.utgatt_kl is not null
           or t.fest_tidspunkt is distinct from excluded.fest_tidspunkt
      $sql$, e.navn)
    using synk, e.navn;

    -- Det som er aktivt og ikke er med i uttrekket, er utgått.
    execute format(
      $sql$
        update legemiddeldata.%I t set utgatt_kl = now(), sist_endret_kl = now()
        where t.utgatt_kl is null
          and not exists (
            select 1 from legemiddeldata.innlasting i
            where i.synk_id = $1 and i.entitet = $2 and i.fest_id = t.fest_id
          )
      $sql$, e.navn)
    using synk, e.navn;
    get diagnostics utgatte = row_count;

    opptelling := opptelling || jsonb_build_object(e.navn, jsonb_build_object(
      'inn', inn, 'nye', nye, 'endrede', endrede, 'utgatte', utgatte));
  end loop;

  delete from legemiddeldata.innlasting where synk_id = synk;

  update legemiddeldata.synkroniseringer set
    status = 'fullfort',
    avsluttet_kl = now(),
    etag = fil ->> 'etag',
    sist_endret = fil ->> 'sist_endret',
    sha256 = fil ->> 'sha256',
    kildedato = (fil ->> 'kildedato')::timestamp,
    parserversjon = (fil ->> 'parserversjon')::integer,
    antall = opptelling
  where id = synk;

  return opptelling;
end;
$function$;

CREATE OR REPLACE FUNCTION public.legemiddeldata_last_inn(synk bigint, entitet text, rader jsonb)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  antall integer;
begin
  perform legemiddeldata.pagaende(synk);
  if not exists (select 1 from legemiddeldata.entiteter e where e.navn = legemiddeldata_last_inn.entitet) then
    raise exception 'Ukjent type: %.', entitet using errcode = '22023';
  end if;
  if jsonb_typeof(rader) <> 'array' then
    raise exception 'Radene skal være en liste.' using errcode = '22023';
  end if;

  insert into legemiddeldata.innlasting (synk_id, entitet, fest_id, tidspunkt, data)
  select synk, legemiddeldata_last_inn.entitet, r ->> 'fest_id', (r ->> 'tidspunkt')::timestamp, r -> 'data'
  from jsonb_array_elements(rader) r;
  get diagnostics antall = row_count;
  return antall;
end;
$function$;

CREATE OR REPLACE FUNCTION public.legemiddeldata_start_synk(kilde text, utlost_av text DEFAULT 'cron'::text)
 RETURNS bigint
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  ny bigint;
begin
  update legemiddeldata.synkroniseringer s
  set status = 'feilet', avsluttet_kl = now(), feil = 'Avbrutt uten å bli fullført.'
  where s.kilde = legemiddeldata_start_synk.kilde
    and s.status = 'pagar'
    and s.startet_kl < now() - interval '30 minutes';

  delete from legemiddeldata.innlasting i
  using legemiddeldata.synkroniseringer s
  where i.synk_id = s.id and s.status <> 'pagar';

  begin
    insert into legemiddeldata.synkroniseringer (kilde, utlost_av)
    values (legemiddeldata_start_synk.kilde, coalesce(legemiddeldata_start_synk.utlost_av, 'cron'))
    returning id into ny;
  exception when unique_violation then
    raise exception 'En synkronisering fra % pågår allerede.', legemiddeldata_start_synk.kilde
      using errcode = 'PT409';
  end;
  return ny;
end;
$function$;

CREATE OR REPLACE FUNCTION public.legemiddeldata_status()
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select intern.krev_aktivt_medlemskap();
  select coalesce(jsonb_agg(to_jsonb(s) - 'etag' - 'sist_endret' order by s.id desc), '[]')
  from (
    select id, kilde, status, startet_kl, avsluttet_kl, etag, sist_endret, kildedato, antall, feil, trinn, ny_fil
    from legemiddeldata.synkroniseringer
    order by id desc
    limit 20
  ) s
$function$;

CREATE OR REPLACE FUNCTION public.legemiddeldata_uendret_synk(synk bigint, fil jsonb)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform legemiddeldata.pagaende(synk);
  delete from legemiddeldata.innlasting where synk_id = synk;
  update legemiddeldata.synkroniseringer set
    status = 'uendret',
    avsluttet_kl = now(),
    etag = fil ->> 'etag',
    sist_endret = fil ->> 'sist_endret',
    sha256 = fil ->> 'sha256',
    parserversjon = (fil ->> 'parserversjon')::integer
  where id = synk;
end;
$function$;

CREATE OR REPLACE FUNCTION public.legg_til_medlem(brukernavn text, fagmiljo uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  aktor uuid := (select auth.uid());
  bruker uuid;
begin
  perform intern.krev_aktivt_medlemskap();
  perform intern.las_tilgang(aktor, 'Medlem lagt til i administrasjonen');
  select p.id into bruker from public.profiles p
  where p.username = public.brukernavn_normalisert(coalesce(legg_til_medlem.brukernavn, ''));
  if bruker is null then
    -- Den som ikke administrerer fagmiljøet, får det samme svaret som før.
    perform intern.krev_medlemskapsmyndighet(aktor, null, legg_til_medlem.fagmiljo, 'gi');
  end if;
  return intern.gi_medlemskap(aktor, bruker, legg_til_medlem.fagmiljo);
end;
$function$;

CREATE OR REPLACE FUNCTION public.les_analyttkatalog()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  oppgitt text := intern.foresporselsfelt('x-far-fortolkningstyper');
  typer text[] := case
    when oppgitt is null then array['konsentrasjon', 'scenario', 'thc', 'etg']
    else array(select btrim(t) from unnest(string_to_array(oppgitt, ',')) t where btrim(t) <> '')
  end;
begin
  perform intern.krev_aktivt_medlemskap();
  return (
  with kontekst as (
    select f.id, f.navn
    from public.fagmiljoer f
    where intern.har_aktivt_medlemskap((select auth.uid()))
      and f.id = intern.arbeidsfagmiljo((select auth.uid()))
  ), synlige as (
    select o.*
    from public.analyttkatalog_oppforinger o
    where o.fagmiljo_id = (select id from kontekst)
      and o.type = any (typer)
  )
  select jsonb_build_object(
    'fagmiljo', (select jsonb_build_object('id', k.id, 'navn', k.navn) from kontekst k),
    'metoder', coalesce((
      select jsonb_agg(jsonb_build_object('kode', m.kode, 'beskrivelse', m.beskrivelse) order by m.posisjon)
      from public.analyttkatalog_metoder m
      where m.fagmiljo_id = (select id from kontekst)
        and (
          exists (select 1 from synlige s where s.analysemetode = m.kode)
          or not exists (
            select 1 from public.analyttkatalog_oppforinger o
            where o.fagmiljo_id = m.fagmiljo_id and o.analysemetode = m.kode
          )
        )
    ), '[]'::jsonb),
    'oppforinger', coalesce((
      select jsonb_agg(jsonb_build_object(
        'nokkel', o.nokkel,
        'type', o.type,
        'navn', o.navn,
        'visningsnavn', o.visningsnavn,
        'undertittel', o.undertittel,
        'komponenter', to_jsonb(o.komponenter),
        'gruppe', o.gruppe,
        'analysemetode', o.analysemetode,
        'kategori', o.kategori,
        'enhet', o.enhet,
        'maleomrade', o.maleomrade,
        'antihypertensiv', o.antihypertensiv,
        'aliaser', to_jsonb(o.aliaser),
        'koder', coalesce((
          select jsonb_agg(jsonb_build_object(
            'kode', k.kode, 'navn', k.navn, 'referanseomrade', k.referanseomrade
          ) order by k.posisjon)
          from public.analyttkatalog_koder k
          where k.fagmiljo_id = o.fagmiljo_id and k.nokkel = o.nokkel
        ), '[]'::jsonb)
      ) order by o.posisjon)
      from synlige o
    ), '[]'::jsonb)
  )
  );
end;
$function$;

CREATE OR REPLACE FUNCTION public.les_be_urin_modell()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  oppgitt text := intern.foresporselsfelt('x-far-be-urin-modellformer');
  former integer[] := case
    when oppgitt is null then array[1]
    else array(select btrim(f)::integer from unnest(string_to_array(oppgitt, ',')) f where btrim(f) ~ '^[0-9]{1,3}$')
  end;
  svar jsonb;
begin
  perform intern.krev_aktivt_medlemskap();
  svar := (
    with kontekst as (
      select f.id, f.navn
      from public.fagmiljoer f
      where intern.har_aktivt_medlemskap((select auth.uid()))
        and f.id = intern.arbeidsfagmiljo((select auth.uid()))
    )
    select jsonb_build_object(
      'fagmiljo', (select jsonb_build_object('id', k.id, 'navn', k.navn) from kontekst k),
      'modell', (select m.modell from public.be_urin_modeller m where m.fagmiljo_id = (select id from kontekst))
    )
  );
  if jsonb_typeof(svar -> 'modell') = 'object'
    and not coalesce(intern.be_urin_modellform(svar -> 'modell') = any (former), false) then
    raise exception 'Fortolkningen av benzoylekgonin i urin er oppdatert og krever en nyere utgave av appen. Last inn siden på nytt for å oppdatere.'
      using errcode = '22023';
  end if;
  return svar;
end;
$function$;

CREATE OR REPLACE FUNCTION public.les_bivirkninger(stoff text)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select intern.krev_aktivt_medlemskap();
  select bivirkninger.les_kilder(array(
    select k.id
    from bivirkninger.kilder k
    where k.erstattet_av is null
      and k.trukket_kl is null
      and k.infoside in (select s.objekt_id from public.infosider s where s.slug = les_bivirkninger.stoff)
  ))
$function$;

CREATE OR REPLACE FUNCTION public.les_cypinfo(fest_ider text[], cypinfo_ider text[] DEFAULT '{}'::text[])
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform intern.krev_aktivt_medlemskap();
  if coalesce(cardinality(fest_ider), 0) + coalesce(cardinality(cypinfo_ider), 0) > 200 then
    raise exception 'For mange legemidler.' using errcode = '22023';
  end if;

  return (
    with valgte as (
      select l.cypinfo_id, l.data
      from cypinfo.legemiddel l
      where l.utgatt_kl is null
        and (l.cypinfo_id = any (coalesce(cypinfo_ider, '{}')) or (l.data -> 'fest') ?| coalesce(fest_ider, '{}'))
    ),
    gener as (
      select distinct g.slug
      from valgte v
      cross join lateral jsonb_array_elements_text(coalesce(v.data -> 'gener', '[]')) g (slug)
    )
    select jsonb_build_object(
      'kilde', jsonb_build_object(
        'navn', 'CYPinfo',
        'endret_kl', (select max(s.avsluttet_kl) from cypinfo.synkroniseringer s where s.status = 'fullfort'),
        'kontrollert_kl', (select max(s.avsluttet_kl) from cypinfo.synkroniseringer s where s.status in ('fullfort', 'uendret'))),
      'legemidler', coalesce((select jsonb_agg(jsonb_build_object('id', v.cypinfo_id, 'data', v.data) order by v.cypinfo_id) from valgte v), '[]'),
      'anbefalinger', coalesce((
        select jsonb_agg(jsonb_build_object(
                 'id', a.cypinfo_id,
                 'legemiddel_id', a.legemiddel_id,
                 'kombinasjoner', a.data -> 'kombinasjoner',
                 'niva', a.data ->> 'niva',
                 -- Rader fra før parserversjon 2 har ingen tekst; de byttes ut ved neste henting.
                 'avsnitt', coalesce(a.data -> 'avsnitt', '[]'))
               order by a.legemiddel_id, a.cypinfo_id)
        from cypinfo.anbefaling a
        where a.utgatt_kl is null and a.legemiddel_id in (select v.cypinfo_id from valgte v)), '[]'),
      'genresultater', coalesce((
        select jsonb_agg(jsonb_build_object('id', g.cypinfo_id, 'data', g.data) order by g.cypinfo_id)
        from cypinfo.genresultat g
        where g.utgatt_kl is null and g.gen_slug in (select slug from gener)), '[]')
    )
  );
end;
$function$;

CREATE OR REPLACE FUNCTION public.les_direktesamtale(samtale uuid, for_nr bigint DEFAULT NULL::bigint, antall integer DEFAULT 50)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  aktor uuid := intern.krev_direktemeldinger();
  n int := least(greatest(coalesce(les_direktesamtale.antall, 50), 1), 100);
  frist timestamptz := now() - intern.direktemelding_lagringstid();
  s public.direktesamtaler := intern.krev_direktesamtale(les_direktesamtale.samtale, aktor);
  kan_skrive boolean;
begin
  -- Bare når den eldste meldingen er utgått, låses samtalen for ryddingen.
  if (select m.skrevet_kl from public.direktemeldinger m where m.samtale_id = s.id order by m.nr limit 1) < frist then
    perform 1 from public.direktesamtaler x where x.id = s.id for update;
    perform intern.slett_utgatte_direktemeldinger(s.id);
  end if;
  kan_skrive := intern.direktesperre(aktor, intern.direkte_motpart(s, aktor)) is null;
  return (
    with side as (
      select m.*
      from public.direktemeldinger m
      where m.samtale_id = s.id
        and (les_direktesamtale.for_nr is null or m.nr < les_direktesamtale.for_nr)
        and m.skrevet_kl >= frist
      order by m.nr desc
      limit n + 1
    )
    select jsonb_build_object(
      'meldinger', coalesce((
        select jsonb_agg(intern.direktemelding_json(x, kan_skrive) order by x.nr)
        from (select * from side order by side.nr desc limit n) x
      ), '[]'::jsonb),
      'flere_eldre', (select count(*) from side) > n,
      'siste_endring', coalesce((select x.siste_endring from public.direktesamtaler x where x.id = s.id), 0),
      'lest_til_nr', coalesce((
        select st.lest_til_nr from public.direktesamtale_status st where st.samtale_id = s.id and st.bruker_id = aktor
      ), 0),
      'kan_skrive', kan_skrive,
      'kan_moderere', false,
      'lesere', jsonb_build_object('medlemmer', 2, 'systemarkitekter', false),
      'grenser', jsonb_build_object(
        'maks_tegn', intern.direktemelding_grenser() -> 'maks_tegn',
        'maks_per_minutt', intern.direktemelding_grenser() -> 'maks_per_minutt'
      ),
      'direkte', intern.direktesamtale_meta(s, aktor)
    )
  );
end;
$function$;

CREATE OR REPLACE FUNCTION public.les_endringslogg(side jsonb, med_utkast boolean DEFAULT false, med_rutiner boolean DEFAULT false, etter jsonb DEFAULT NULL::jsonb, antall integer DEFAULT 30)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  -- P2a: utkastene for den som har endringsrett, ikke den gamle adminrollen.
  admin boolean := intern.har_endringsrett_noe((select auth.uid()));
  utkast boolean := admin and coalesce(les_endringslogg.med_utkast, false);
  register boolean := (les_endringslogg.side ->> 'stoffregister')::boolean is true;
  rotter uuid[];
  grense integer := least(greatest(coalesce(les_endringslogg.antall, 30), 1), 100);
  etter_kl timestamptz := (les_endringslogg.etter ->> 'kl')::timestamptz;
  etter_id text := coalesce(les_endringslogg.etter ->> 'id', '');
  resultat jsonb;
begin
  perform intern.krev_aktivt_medlemskap();
  if (select auth.uid()) is null then
    raise exception 'Logg inn for å lese endringsloggen.' using errcode = '42501';
  end if;
  if les_endringslogg.side is null or jsonb_typeof(les_endringslogg.side) <> 'object' then
    raise exception 'Siden mangler.' using errcode = '22023';
  end if;

  rotter := array(select intern.endringsrotter(les_endringslogg.side, admin));

  -- P2a: bare det den innloggede kan lese, og utkastene bare med endringsrett.
  rotter := array(
    select r from unnest(rotter) r
    where intern.kan_lese_objekt(r)
      and (intern.kan_endre_objekt(r) or exists (
        select 1 from public.objekttilstander t where t.objekt_id = r and t.tilstand = 'publisert'
      ))
  );
  utkast := utkast and not exists (select 1 from unnest(rotter) r where not intern.kan_endre_objekt(r));

  -- Revisjonene og publiseringene som angikk siden da de ble gjort
  -- (`intern.sidens_utgaver`).
  with utgaver as materialized (
    select * from intern.sidens_utgaver(rotter, utkast, register) u
    where intern.kan_lese_objekt(u.objekt_id)
  ), medlemmer as (
    select coalesce(r.endring_id::text, 'eldre:' || r.utfort_kl::text || ':' || r.utfort_av::text) as nokkel,
      r.objekt_id, r.revisjon, null::integer as forrige, false as publisering,
      r.utfort_kl, r.utfort_av, r.utfort_av_fornavn, r.utfort_av_etternavn, r.kilde, u.delt
    from utgaver u
    join public.objektrevisjoner r on r.objekt_id = u.objekt_id and r.revisjon = u.revisjon
    where u.publisering is null
    union all
    select coalesce(p.endring_id::text, 'eldre:' || p.utfort_kl::text || ':' || p.utfort_av::text),
      p.objekt_id, p.revisjon, p.forrige_revisjon, true,
      p.utfort_kl, p.utfort_av, p.utfort_av_fornavn, p.utfort_av_etternavn,
      (select r.kilde from public.objektrevisjoner r where r.objekt_id = p.objekt_id and r.revisjon = p.revisjon), u.delt
    from utgaver u
    join public.objektpubliseringer p on p.id = u.publisering
  ), samlet as (
    select m.nokkel, m.objekt_id,
      bool_or(m.publisering) as publisert,
      bool_and(m.delt) as delt,
      case when bool_or(not m.publisering) then nullif(min(m.revisjon) filter (where not m.publisering) - 1, 0)
        else (array_agg(m.forrige order by m.revisjon) filter (where m.publisering))[1] end as fra,
      coalesce(max(m.revisjon) filter (where not m.publisering), max(m.revisjon)) as til,
      min(m.utfort_kl) as kl
    from medlemmer m
    group by m.nokkel, m.objekt_id
  ), deler as (
    select s.nokkel, s.kl, o.type, s.publisert, s.delt,
      intern.endringsdel(s.objekt_id, o.type, s.fra, s.til, s.publisert, f.innhold, t.innhold)
        || case when s.delt then '{"delt": true}'::jsonb else '{}'::jsonb end as del
    from samlet s
    join public.redigerbare_objekter o on o.id = s.objekt_id
    join public.objektrevisjoner t on t.objekt_id = s.objekt_id and t.revisjon = s.til
    left join public.objektrevisjoner f on f.objekt_id = s.objekt_id and f.revisjon = s.fra
    -- Stoffregisteret viser bare at fagsider er opprettet eller har fått nytt navn.
    where not register or (o.type = 'infoside' and (f.innhold is null
      or f.innhold ->> 'navn' is distinct from t.innhold ->> 'navn'))
  ), hendelser as (
    select h.endring_id::text as nokkel, h.utfort_kl as kl, h.id,
      jsonb_build_object('hendelse', h.hendelse, 'kl', h.utfort_kl, 'data', h.data - 'publisert') as hendelse
    from public.innholdshendelser h
    where ((register and h.stoffregister) or (not register and h.side = any (rotter)))
      and (utkast or (h.data ->> 'publisert')::boolean is not false)
  ), eldre as (
    select m.nokkel,
      (array_agg(m.utfort_av))[1] as utfort_av,
      (array_agg(m.utfort_av_fornavn))[1] as fornavn,
      (array_agg(m.utfort_av_etternavn))[1] as etternavn,
      max(m.kilde) as kilde
    from medlemmer m
    where m.nokkel like 'eldre:%'
    group by m.nokkel
  ), nokler as (
    select x.nokkel, min(x.kl) as kl
    from (select d.nokkel, d.kl from deler d union all select h.nokkel, h.kl from hendelser h) x
    group by x.nokkel
  ), endringer as (
    select n.nokkel,
      coalesce(e.opprettet_kl, n.kl) as kl,
      e.id, e.aktor, e.agent, e.art, coalesce(e.utfort_av, l.utfort_av) as utfort_av, e.utfort_av_fornavn, e.utfort_av_etternavn, e.oppsummering, e.rapport,
      e.migrasjon, e.lenker,
      case when e.id is null and l.kilde is not null then 'system' when e.id is null then 'bruker' else e.aktor end as hvem,
      l.fornavn as eldre_fornavn, l.etternavn as eldre_etternavn, l.kilde as eldre_kilde,
      -- Bare endringer i delte referanser og kommentarer: hva endringen ellers
      -- gjaldt (som en kuratering av en annen fagside), hører ikke til siden.
      not exists (select 1 from deler d where d.nokkel = n.nokkel and not d.delt)
        and not exists (select 1 from hendelser h where h.nokkel = n.nokkel) as bare_delt
    from nokler n
    left join public.innholdsendringer e on e.id::text = n.nokkel
    left join eldre l on l.nokkel = n.nokkel
  ), valgte as (
    select * from endringer x
    where (les_endringslogg.med_rutiner or not coalesce(
        (select a.rutine from public.endringsagenter a where a.nokkel = x.agent), false))
      and (etter_kl is null or (x.kl, x.nokkel) < (etter_kl, etter_id))
    order by x.kl desc, x.nokkel desc
    limit grense + 1
  )
  select jsonb_build_object(
    'endringer', coalesce(jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
      'id', v.nokkel,
      'kl', v.kl,
      'aktor', v.hvem,
      'eldre', v.id is null,
      'art', case when v.bare_delt then 'redigering' else coalesce(v.art, 'redigering') end,
      'delt', case when v.bare_delt then true end,
      'agent', case
        when v.agent is not null then (select jsonb_build_object('nokkel', a.nokkel, 'navn', a.navn, 'art', a.art, 'beskrivelse', a.beskrivelse, 'rutine', a.rutine)
          from public.endringsagenter a where a.nokkel = v.agent)
        when v.id is null and v.eldre_kilde is not null then (select jsonb_build_object('nokkel', a.nokkel, 'navn', a.navn, 'art', a.art, 'beskrivelse', a.beskrivelse, 'rutine', a.rutine)
          from public.endringsagenter a where a.nokkel = 'databasemigrasjon') end,
      -- Profilen og profilbildet: personens, eller agentens egen profil.
      'profil', (select jsonb_build_object('id', p.id, 'username', p.username, 'first_name', p.first_name,
          'last_name', p.last_name, 'avatar_path', p.avatar_path, 'updated_at', p.updated_at)
        from public.profiles p
        where case
          when v.agent is not null then p.username = (select ap.brukernavn from public.agentprofiler ap where ap.agent = v.agent)
          when v.hvem = 'bruker' then p.id = v.utfort_av end),
      'person', case when coalesce(v.utfort_av_fornavn, v.eldre_fornavn) is not null then jsonb_build_object(
        'fornavn', coalesce(v.utfort_av_fornavn, v.eldre_fornavn), 'etternavn', coalesce(v.utfort_av_etternavn, v.eldre_etternavn)) end,
      'oppsummering', case when not v.bare_delt then coalesce(v.oppsummering, v.eldre_kilde) end,
      'rapport', case when not v.bare_delt then v.rapport end,
      'migrasjon', v.migrasjon,
      -- Migrasjonen er kjørt og registrert i databasens migrasjonshistorikk.
      'verifisert', case when v.migrasjon is not null then exists (
        select 1 from supabase_migrations.schema_migrations s where s.version || '_' || s.name || '.sql' = v.migrasjon) end,
      'lenker', case when cardinality(v.lenker) > 0 then to_jsonb(v.lenker) end,
      'deler', (select jsonb_agg(d.del order by d.type, d.del ->> 'objekt') from deler d where d.nokkel = v.nokkel),
      'hendelser', (select jsonb_agg(h.hendelse order by h.id) from hendelser h where h.nokkel = v.nokkel),
      'utkast', not exists (select 1 from deler d where d.nokkel = v.nokkel and d.publisert)
        and not exists (select 1 from hendelser h where h.nokkel = v.nokkel)
    )) order by v.kl desc, v.nokkel desc) filter (where v.rad <= grense), '[]'::jsonb),
    'flere', count(*) > grense
  ) into resultat
  from (select x.*, row_number() over (order by x.kl desc, x.nokkel desc) as rad from valgte x) v;

  return resultat;
end;
$function$;

CREATE OR REPLACE FUNCTION public.les_fagsaker()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  siste public.kildeovervaking_kjoringer;
begin
  perform intern.krev_systemarkitekt('Bare systemarkitektene kan se kildesakene.');
  select * into siste from public.kildeovervaking_kjoringer j where not j.prove order by j.id desc limit 1;
  return jsonb_build_object(
    'saker', (
      select coalesce(jsonb_agg(intern.kildesak_fagsak(k) order by k.id desc), '[]'::jsonb)
      from (
        select * from public.kildefunn a
        where a.tilstand in ('beslutning', 'oppfolging') or (a.tilstand = 'faglig_gjennomgang' and a.alvor = 'sikkerhet')
        union all
        (select * from public.kildefunn b
         where b.tilstand = 'avsluttet' and b.sporsmal is not null and b.utfall in ('tiltak_kontrollert', 'prove')
         order by b.avsluttet_kl desc, b.id desc limit 20)
      ) k
    ),
    'teknisk', case
      when siste.id is null or jsonb_array_length(siste.feil) > 0 or siste.kjort_kl < now() - interval '8 days' then 'ukjent'
      when exists (
        select 1 from public.kildefunn k
        where not k.prove and k.tilstand <> 'avsluttet' and (k.tilstand in ('teknisk_utredning', 'uavklart', 'faglig_gjennomgang') or k.nytt_innhold_kl is not null)
      ) then 'oppfolging'
      else 'normal'
    end,
    'sist_kontrollert_kl', siste.kjort_kl
  );
end;
$function$;

CREATE OR REPLACE FUNCTION public.les_forslag(forslag uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  bruker uuid := (select auth.uid());
  f public.endringsforslag;
  behandler boolean;
  synlige uuid[];
begin
  perform intern.krev_aktivt_medlemskap();
  select * into f from public.endringsforslag x where x.id = les_forslag.forslag;
  if not found or not intern.kan_se_forslag(f.id, bruker) then
    raise exception 'Fant ikke forslaget.' using errcode = 'PT404';
  end if;
  behandler := intern.kan_behandle_forslag(f.ressurs_id, bruker);
  synlige := array(select intern.synlige_profiler(bruker));

  return jsonb_build_object(
    'id', f.id,
    'status', f.status,
    'ressurs', intern.ressursbeskrivelse(f.ressurs_id),
    'element', case when f.element_id is null then null else jsonb_build_object(
      'id', f.element_id,
      'type', (select o.type from public.redigerbare_objekter o where o.id = f.element_id)
    ) end,
    'grunnrevisjon', f.grunnrevisjon,
    'sideversjon', f.sideversjon,
    'sted', f.sted,
    'utdrag', f.utdrag,
    'forslag', f.forslag,
    'begrunnelse', f.begrunnelse,
    'kilder', coalesce((
      select jsonb_agg(
        k.kilde || case when k.kilde ? 'referanse' then jsonb_build_object('referansetittel', (
          select r.tittel from public.referanser r
          where r.objekt_id = (k.kilde ->> 'referanse')::uuid and r.tilstand = 'publisert'
            and intern.kan_lese_objekt(r.objekt_id, bruker)
        )) else '{}'::jsonb end
        order by k.nr
      )
      from jsonb_array_elements(f.kilder) with ordinality k(kilde, nr)
    ), '[]'::jsonb),
    'opprettet_kl', f.opprettet_kl,
    'oppdatert_kl', f.oppdatert_kl,
    'stilt_av', intern.forslagsperson(f.stilt_av, bruker, synlige),
    'behandler', intern.forslagsperson(f.behandler_id, bruker, synlige),
    'vedtak', case when f.vedtak_kl is null then null else jsonb_build_object(
      'av', intern.forslagsperson(f.vedtak_av, bruker, synlige),
      'kl', f.vedtak_kl,
      'begrunnelse', f.vedtak_begrunnelse
    ) end,
    'innarbeidet', case when f.innarbeidet_objekt is null then null else jsonb_build_object(
      'objekt', f.innarbeidet_objekt,
      'revisjon', f.innarbeidet_revisjon
    ) end,
    'hendelser', coalesce((
      select jsonb_agg(
        jsonb_build_object(
          'id', h.id,
          'art', h.art,
          'tekst', h.tekst,
          'utfort_av', intern.forslagsperson(h.utfort_av, bruker, synlige),
          'utfort_kl', h.utfort_kl,
          'data', h.data
        )
        order by h.id
      )
      from public.endringsforslag_hendelser h
      where h.forslag_id = f.id
    ), '[]'::jsonb),
    'er_mitt', f.stilt_av = bruker,
    'kan_behandle', behandler,
    'kan_trekke', f.stilt_av = bruker and f.status = any (intern.apne_forslagsstatuser()),
    'kan_svare', f.stilt_av = bruker and f.status = any (intern.apne_forslagsstatuser()),
    'konflikt', intern.forslagskonflikt(f.id, behandler)
  );
end;
$function$;

CREATE OR REPLACE FUNCTION public.les_forslagsko(filter text DEFAULT 'aktive'::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  ider uuid[];
  synlige uuid[] := array(select intern.synlige_profiler((select auth.uid())));
  aktive boolean := les_forslagsko.filter in ('aktive', 'alle');
  ferdige boolean := les_forslagsko.filter in ('ferdige', 'alle');
  liste jsonb := '[]'::jsonb;
begin
  perform intern.krev_aktivt_medlemskap();
  if les_forslagsko.filter is null or les_forslagsko.filter not in ('aktive', 'ferdige', 'alle', 'antall') then
    raise exception 'Ukjent utvalg av forslagskøen.' using errcode = '22023';
  end if;

  select coalesce(array_agg(f.id), '{}') into ider
  from public.endringsforslag f
  where intern.kan_behandle_forslag(f.ressurs_id);

  return jsonb_build_object(
    'antall', (
      select jsonb_build_object(
        'nye', count(*) filter (where f.status = 'ny'),
        'pagaende', count(*) filter (where f.status <> 'ny'),
        'uten_redaktor', count(*) filter (where not exists (select 1 from intern.ressursens_redaktorer(f.ressurs_id))),
        'mine', count(*) filter (where f.behandler_id = (select auth.uid()) and f.status in ('under_behandling', 'godkjent'))
      )
      from public.endringsforslag f
      where f.id = any (ider) and f.status in ('ny', 'under_behandling', 'venter_pa_forslagsstiller', 'godkjent')
    ),
    'nye', case when aktive then coalesce((
      select jsonb_agg(intern.forslag_i_ko(f, synlige) order by f.opprettet_kl, f.id)
      from public.endringsforslag f
      where f.id = any (ider) and f.status = 'ny'
    ), liste) else liste end,
    'pagaende', case when aktive then coalesce((
      select jsonb_agg(intern.forslag_i_ko(f, synlige) order by f.oppdatert_kl desc, f.id)
      from public.endringsforslag f
      where f.id = any (ider) and f.status in ('under_behandling', 'venter_pa_forslagsstiller', 'godkjent')
    ), liste) else liste end,
    'ferdige', case when ferdige then coalesce((
      select jsonb_agg(intern.forslag_i_ko(x.f, synlige) order by (x.f).oppdatert_kl desc, (x.f).id)
      from (
        select f from public.endringsforslag f
        where f.id = any (ider) and f.status in ('innarbeidet', 'avvist', 'trukket')
        order by f.oppdatert_kl desc, f.id
        limit 100
      ) x
    ), liste) else liste end
  );
end;
$function$;

CREATE OR REPLACE FUNCTION public.les_gruppechat(gruppe uuid, for_nr bigint DEFAULT NULL::bigint, antall integer DEFAULT 50)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  n int := least(greatest(coalesce(les_gruppechat.antall, 50), 1), 100);
  frist timestamptz := now() - intern.gruppechat_lagringstid();
  kan_bidra boolean;
  kan_moderere boolean;
begin
  perform intern.krev_aktivt_medlemskap();
  perform intern.krev_gruppechat(les_gruppechat.gruppe);
  if not exists (select 1 from public.gruppechatter c where c.gruppe_id = les_gruppechat.gruppe) then
    insert into public.gruppechatter (gruppe_id) values (les_gruppechat.gruppe) on conflict (gruppe_id) do nothing;
  end if;
  -- Den eldste meldingen står først etter løpenummeret; bare når den er
  -- utgått, låses gruppen for ryddingen.
  if (select m.skrevet_kl from public.gruppemeldinger m where m.gruppe_id = les_gruppechat.gruppe order by m.nr limit 1) < frist then
    perform 1 from public.grupper g where g.id = les_gruppechat.gruppe for share;
    perform 1 from public.gruppechatter c where c.gruppe_id = les_gruppechat.gruppe for update;
    perform intern.slett_utgatte_gruppemeldinger(les_gruppechat.gruppe);
  end if;
  kan_bidra := intern.kan_skrive_i_gruppechat(les_gruppechat.gruppe);
  kan_moderere := intern.kan_moderere_gruppechat(les_gruppechat.gruppe);
  return (
    with side as (
      select m.*
      from public.gruppemeldinger m
      where m.gruppe_id = les_gruppechat.gruppe
        and (les_gruppechat.for_nr is null or m.nr < les_gruppechat.for_nr)
        and m.skrevet_kl >= frist
      order by m.nr desc
      limit n + 1
    )
    select jsonb_build_object(
      'meldinger', coalesce((
        select jsonb_agg(intern.gruppemelding_json(s, kan_bidra, kan_moderere) order by s.nr)
        from (select * from side order by side.nr desc limit n) s
      ), '[]'::jsonb),
      'flere_eldre', (select count(*) from side) > n,
      'siste_endring', coalesce((select c.siste_endring from public.gruppechatter c where c.gruppe_id = les_gruppechat.gruppe), 0),
      'lest_til_nr', coalesce((
        select l.lest_til_nr from public.gruppechat_lest l
        where l.gruppe_id = les_gruppechat.gruppe and l.bruker_id = (select auth.uid())
      ), 0),
      'kan_skrive', kan_bidra,
      'kan_moderere', kan_moderere,
      'lesere', jsonb_build_object(
        'medlemmer', (select count(*) from intern.chatdeltakere(les_gruppechat.gruppe)),
        'systemarkitekter', not exists (select 1 from public.grupper g where g.id = les_gruppechat.gruppe and g.hele_fagmiljoet)
      ),
      'grenser', intern.gruppechat_grenser()
    )
  );
end;
$function$;

CREATE OR REPLACE FUNCTION public.les_historikk(objekt uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  select jsonb_build_object(
    'hendelser',
    coalesce(
      (
        select jsonb_agg(
          jsonb_strip_nulls(jsonb_build_object(
            'handling', h.handling,
            'revisjon', h.revisjon,
            'gjenopprettet_fra', h.gjenopprettet_fra,
            'forrige_revisjon', h.forrige_revisjon,
            'utfort_av_fornavn', h.utfort_av_fornavn,
            'utfort_av_etternavn', h.utfort_av_etternavn,
            'utfort_kl', h.utfort_kl,
            'kilde', h.kilde
          ))
          order by h.utfort_kl, h.revisjon, h.handling = 'publisert'
        )
        from public.objekthistorikk h
        where h.objekt_id = les_historikk.objekt
      ),
      '[]'::jsonb
    ),
    'revisjoner',
    coalesce(
      (
        select jsonb_agg(jsonb_build_object('revisjon', r.revisjon, 'innhold', r.innhold) order by r.revisjon)
        from public.objektrevisjoner r
        where r.objekt_id = les_historikk.objekt
      ),
      '[]'::jsonb
    )
  )
$function$;

CREATE OR REPLACE FUNCTION public.les_interaksjoner(atc_koder text[], virkestoff_ider text[] DEFAULT '{}'::text[])
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin

  perform intern.krev_aktivt_medlemskap();
  if coalesce(cardinality(atc_koder), 0) > 100 or coalesce(cardinality(virkestoff_ider), 0) > 100 then
    raise exception 'For mange ATC-koder eller virkestoff.' using errcode = '22023';
  end if;

  if exists (
    select 1
    from unnest(coalesce(atc_koder, '{}'::text[])) a(kode)
    where a.kode is null
       or a.kode !~ '^[A-Z0-9]{1,7}$'
  ) then
    raise exception 'Ugyldig ATC-kode.' using errcode = '22023';
  end if;

  return (
    with
    sok_atc as (
      select distinct left(a.kode, n.n) as kode
      from unnest(coalesce(atc_koder, '{}'::text[])) as a(kode)
      cross join lateral generate_series(1, length(a.kode)) as n(n)
      where a.kode is not null and a.kode <> ''
    ),
    interaksjons_ider as (
      select s.interaksjon_id as fest_id
      from legemiddeldata.interaksjonssubstanser s
      where s.virkestoff_id = any (coalesce(virkestoff_ider, '{}'::text[]))
      union
      select s.interaksjon_id
      from sok_atc a
      join legemiddeldata.interaksjonssubstanser s on s.atc = a.kode
    ),
    ikke_vurdert_ider as (
      select distinct v.fest_id
      from sok_atc a
      cross join lateral (
        select x.fest_id
        from legemiddeldata.interaksjon_ikke_vurdert x
        where x.utgatt_kl is null
          and x.data @> jsonb_build_object(
            'atc',
            jsonb_build_array(jsonb_build_object('kode', a.kode))
          )
      ) v
    )
    select jsonb_build_object(
      'interaksjoner', coalesce((
        select jsonb_agg(jsonb_build_object('id', i.fest_id) || i.data order by i.fest_id)
        from legemiddeldata.interaksjon i
        join interaksjons_ider f on f.fest_id = i.fest_id
        where i.utgatt_kl is null
      ), '[]'::jsonb),
      'ikke_vurdert', coalesce((
        select jsonb_agg(jsonb_build_object('id', v.fest_id) || v.data order by v.fest_id)
        from legemiddeldata.interaksjon_ikke_vurdert v
        join ikke_vurdert_ider f on f.fest_id = v.fest_id
      ), '[]'::jsonb)
    )
  );
end;
$function$;

CREATE OR REPLACE FUNCTION public.les_interaksjonssok(sider jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin

  perform intern.krev_aktivt_medlemskap();
  perform legemiddeldata.kontroller_sider(sider);

  return (
    with
    egne as (select * from legemiddeldata.sidenes_virkestoff(sider)),
    preparater as (select * from legemiddeldata.sidenes_preparater(sider)),
    stoff as (
      select p.side, p.merkevare_id, s.virkestoff_id
      from preparater p
      join legemiddeldata.merkevare m on m.fest_id = p.merkevare_id
      cross join lateral jsonb_array_elements_text(m.data -> 'virkestoff_med_styrke') as ms(id)
      join legemiddeldata.virkestoff_styrke s on s.fest_id = ms.id
      union all
      select p.side, p.merkevare_id, u.id
      from preparater p
      join legemiddeldata.merkevare m on m.fest_id = p.merkevare_id
      cross join lateral jsonb_array_elements_text(m.data -> 'virkestoff_uten_styrke') as u(id)
    ),
    rene as (
      select st.side, st.merkevare_id
      from stoff st
      left join egne e on e.side = st.side and e.virkestoff_id = st.virkestoff_id
      group by st.side, st.merkevare_id
      having bool_and(e.virkestoff_id is not null)
    ),
    atc as (
      select distinct r.side, m.data -> 'atc' ->> 'kode' as kode
      from rene r
      join legemiddeldata.merkevare m on m.fest_id = r.merkevare_id
      where coalesce(m.data -> 'atc' ->> 'kode', '') <> ''
    ),
    prefikser as (
      select distinct a.side, left(a.kode, n.n) as kode
      from atc a
      cross join lateral generate_series(1, length(a.kode)) as n(n)
    ),
    treff as (
      select p.side, s.interaksjon_id, s.gruppe
      from prefikser p
      join legemiddeldata.interaksjonssubstanser s on s.atc = p.kode
      union
      select e.side, s.interaksjon_id, s.gruppe
      from egne e
      join legemiddeldata.interaksjonssubstanser s on s.virkestoff_id = e.virkestoff_id
    ),
    egen as (
      select t.side, t.interaksjon_id, min(t.gruppe) as gruppe
      from treff t
      group by t.side, t.interaksjon_id
    ),
    per_side as (
      select e.side, jsonb_agg(jsonb_build_array(
        o.interaksjon_id,
        o.relevans,
        coalesce((
          select g.navn
          from unnest(o.gruppenavn) with ordinality as g(navn, n)
          where g.n <> e.gruppe
          order by g.n
          limit 1
        ), '')
      ) order by o.interaksjon_id) as liste
      from egen e
      join legemiddeldata.interaksjonsoppslag o on o.interaksjon_id = e.interaksjon_id
      where o.relevans in ('1', '2')
      group by e.side
    )
    select coalesce(jsonb_agg(coalesce(ps.liste, '[]'::jsonb) order by s.n), '[]'::jsonb)
    from generate_series(0, jsonb_array_length(sider) - 1) as s(n)
    left join per_side ps on ps.side = s.n
  );
end;
$function$;

CREATE OR REPLACE FUNCTION public.les_intervallregelsett(sidetilstand objekttilstand)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  select coalesce(jsonb_agg(public.utgave_som_json(u) order by s.analyttkode), '[]'::jsonb)
  from public.intervallregelsett s
  join public.objektutgaver u on u.objekt_id = s.objekt_id and u.tilstand = s.tilstand
  where s.tilstand = sidetilstand
    and s.fagmiljo_id = (select public.mitt_arbeidsfagmiljo())
$function$;

CREATE OR REPLACE FUNCTION public.les_kildeovervaking(historikk integer DEFAULT 20)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  antall integer := least(greatest(coalesce(historikk, 0), 0), 200);
begin
  perform intern.krev_systemarkitekt('Bare systemarkitektene kan se kildeovervåkingen.');
  return jsonb_build_object(
    'funn', (
      select coalesce(jsonb_agg(jsonb_build_object(
          'id', k.id,
          'funn', k.funn,
          'kilde', k.kilde,
          'art', k.art,
          'prioritet', k.prioritet,
          'prove', k.prove,
          'etikett', k.etikett,
          'detaljer', coalesce(k.innhold -> 'detaljer', '[]'::jsonb),
          'berorte', coalesce(k.innhold -> 'berorte', '[]'::jsonb),
          'opprettet_kl', k.opprettet_kl,
          'sist_sett_kl', (select j.kjort_kl from public.kildeovervaking_kjoringer j where j.id = k.sist_sett_kjoring),
          'borte_kl', (select j.kjort_kl from public.kildeovervaking_kjoringer j where j.id = k.borte_kjoring),
          'erstatter', k.erstatter,
          'tilstand', k.tilstand,
          'versjon', k.versjon,
          'alvor', k.alvor,
          'konklusjon', k.konklusjon,
          'konklusjon_tekst', k.konklusjon_tekst,
          'konklusjon_kl', k.konklusjon_kl,
          'nytt_innhold_kl', k.nytt_innhold_kl,
          'utfall', k.utfall,
          'avsluttet_kl', k.avsluttet_kl,
          'teknisk_vurdering', k.teknisk_vurdering,
          'teknisk_av', coalesce(intern.profilnavn(k.teknisk_av), k.teknisk_agent),
          'beslutning', k.beslutning,
          'beslutning_av', intern.profilnavn(k.beslutning_av),
          'tiltak', (select coalesce(jsonb_agg(jsonb_build_object('id', t.id, 'art', t.art, 'regel', t.regel, 'status', t.status, 'lenke', t.lenke, 'bevis', t.bevis, 'endret_kl', t.endret_kl) order by t.id), '[]'::jsonb)
                     from public.kildefunn_tiltak t where t.funn = k.id),
          'hendelser', (select coalesce(jsonb_agg(jsonb_build_object('kl', h.kl, 'art', h.art, 'fra', h.fra, 'til', h.til, 'av', coalesce(intern.profilnavn(h.av), h.agent)) order by h.id), '[]'::jsonb)
                        from public.kildefunn_hendelser h where h.funn = k.id)
        ) order by k.id desc), '[]'::jsonb)
      from (
        select * from public.kildefunn a where a.tilstand <> 'avsluttet'
        union all
        (select * from public.kildefunn b where b.tilstand = 'avsluttet' order by b.id desc limit antall)
      ) k
    ),
    'kjoringer', (
      select coalesce(jsonb_agg(intern.kildeovervaking_kjoring(j) order by j.id desc), '[]'::jsonb)
      from public.kildeovervaking_kjoringer j
      where j.id in (select x.id from public.kildeovervaking_kjoringer x order by x.id desc limit antall)
    ),
    'siste', (
      select intern.kildeovervaking_kjoring(j)
      from public.kildeovervaking_kjoringer j
      where not j.prove
      order by j.id desc
      limit 1
    )
  );
end;
$function$;

CREATE OR REPLACE FUNCTION public.les_kjemi(cider integer[])
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin

  perform intern.krev_aktivt_medlemskap();
  if coalesce(cardinality(cider), 0) > 200 then
    raise exception 'For mange forbindelser.' using errcode = '22023';
  end if;

  return jsonb_build_object(
    'kilde', 'PubChem',
    'forbindelser', coalesce((
      select jsonb_agg(jsonb_build_object(
        'cid', p.cid,
        'data', p.data,
        'sist_hentet_kl', p.sist_hentet_kl,
        'sist_endret_kl', p.sist_endret_kl) order by p.cid)
      from pubchem.forbindelser p
      where p.cid = any (cider) and p.data is not null), '[]')
  );
end;
$function$;

CREATE OR REPLACE FUNCTION public.les_kommentarer(kommentartilstand objekttilstand, ider uuid[] DEFAULT NULL::uuid[])
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  select coalesce(jsonb_agg(public.utgave_som_json(u) order by u.objekt_id), '[]'::jsonb)
  from public.objektutgaver u
  join public.redigerbare_objekter o on o.id = u.objekt_id
  where o.type = 'kommentar'
    and u.tilstand = kommentartilstand
    and (ider is null or u.objekt_id = any (ider))
$function$;

CREATE OR REPLACE FUNCTION public.les_kurateringer()
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select intern.krev_aktivt_medlemskap();
  select coalesce(jsonb_agg(k.rad order by k.opprettet_kl, k.stoff), '[]'::jsonb)
  from (
    select g.opprettet_kl, g.stoff, jsonb_strip_nulls(jsonb_build_object(
      'stoff', g.stoff,
      'art', g.art,
      'status', g.status,
      'opprettet_kl', g.opprettet_kl,
      'status_kl', (select max(h.kl) from kuratering.hendelser h where h.gren = g.id and h.til = g.status),
      'publisert_kl', g.publisert_kl
    )) as rad
    from kuratering.grener g
    where g.status <> 'arkivert'
    union all
    select m.kl, m.stoff, jsonb_build_object(
      'stoff', m.stoff,
      'art', 'kuratering',
      'status', 'publisert',
      'opprettet_kl', m.kl,
      'publisert_kl', m.kl
    )
    from (
      select x.stoff, make_timestamptz(
        substr(x.migrasjon, 1, 4)::int, substr(x.migrasjon, 5, 2)::int, substr(x.migrasjon, 7, 2)::int,
        substr(x.migrasjon, 9, 2)::int, substr(x.migrasjon, 11, 2)::int, substr(x.migrasjon, 13, 2)::int, 'UTC'
      ) as kl
      from kuratering.migrasjonskurateringer x
    ) m
  ) k
$function$;

CREATE OR REPLACE FUNCTION public.les_laboratorieanalyser(komponenter text[])
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin

  perform intern.krev_aktivt_medlemskap();
  if coalesce(cardinality(komponenter), 0) > 200 then
    raise exception 'For mange komponenter.' using errcode = '22023';
  end if;

  return (
    with valgte as (
      select k.fp_id, k.data
      from farmakologiportalen.komponent k
      where k.utgatt_kl is null
        and (k.fp_id = any (komponenter) or (k.data -> 'gruppe') ?| coalesce(komponenter, '{}'))
    ),
    analyser as (
      select a.fp_id, a.data, a.laboratorium_id
      from farmakologiportalen.analyse a
      where a.utgatt_kl is null and a.komponent_id in (select fp_id from valgte)
    ),
    laboratorier as (
      select l.fp_id, l.data, l.institusjon_id
      from farmakologiportalen.laboratorium l
      where l.utgatt_kl is null and l.fp_id in (select laboratorium_id from analyser)
    )
    select jsonb_build_object(
      'kilde', jsonb_build_object(
        'navn', 'Farmakologiportalen',
        'endret_kl', (select max(s.avsluttet_kl) from farmakologiportalen.synkroniseringer s where s.status = 'fullfort'),
        'kontrollert_kl', (select max(s.avsluttet_kl) from farmakologiportalen.synkroniseringer s where s.status in ('fullfort', 'uendret'))),
      'komponenter', coalesce((select jsonb_agg(jsonb_build_object('id', v.fp_id, 'data', v.data) order by v.fp_id) from valgte v), '[]'),
      'analyser', coalesce((select jsonb_agg(jsonb_build_object('id', a.fp_id, 'data', a.data) order by a.fp_id) from analyser a), '[]'),
      'laboratorier', coalesce((select jsonb_agg(jsonb_build_object('id', l.fp_id, 'data', l.data) order by l.fp_id) from laboratorier l), '[]'),
      'institusjoner', coalesce((
        select jsonb_agg(jsonb_build_object('id', i.fp_id, 'data', i.data) order by i.fp_id)
        from farmakologiportalen.institusjon i
        where i.utgatt_kl is null and i.fp_id in (select institusjon_id from laboratorier)), '[]')
    )
  );
end;
$function$;

CREATE OR REPLACE FUNCTION public.les_laboratoriesok(komponenter text[])
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin

  perform intern.krev_aktivt_medlemskap();
  if coalesce(cardinality(komponenter), 0) > 1000 then
    raise exception 'For mange komponenter.' using errcode = '22023';
  end if;

  return (
    with valgte as (
      select k.fp_id, k.data
      from farmakologiportalen.komponent k
      where k.utgatt_kl is null
        and (k.fp_id = any (komponenter) or (k.data -> 'gruppe') ?| coalesce(komponenter, '{}'))
    ),
    analyser as (
      select a.fp_id, a.data, a.laboratorium_id
      from farmakologiportalen.analyse a
      where a.utgatt_kl is null and a.komponent_id in (select fp_id from valgte)
    ),
    laboratorier as (
      select l.fp_id, l.data
      from farmakologiportalen.laboratorium l
      where l.utgatt_kl is null and l.fp_id in (select laboratorium_id from analyser)
    )
    select jsonb_build_object(
      'komponenter', coalesce((
        select jsonb_agg(jsonb_build_object('id', v.fp_id, 'data', jsonb_build_object(
          'navn', v.data -> 'navn', 'gruppe', coalesce(v.data -> 'gruppe', '[]'))) order by v.fp_id)
        from valgte v), '[]'),
      'analyser', coalesce((
        select jsonb_agg(jsonb_build_object('id', a.fp_id, 'data', jsonb_strip_nulls(jsonb_build_object(
          'komponent_id', a.data -> 'komponent_id',
          'laboratorium_id', a.data -> 'laboratorium_id',
          'metode', a.data -> 'metode',
          'status', a.data -> 'status',
          'synlighet', a.data -> 'synlighet',
          'laboratorium', case when l.fp_id is null then a.data -> 'laboratorium' end))) order by a.fp_id)
        from analyser a
        left join laboratorier l on l.fp_id = a.laboratorium_id), '[]'),
      'laboratorier', coalesce((
        select jsonb_agg(jsonb_build_object('id', l.fp_id, 'data', jsonb_strip_nulls(jsonb_build_object(
          'navn', l.data -> 'navn',
          'aktiv', l.data -> 'aktiv'))) order by l.fp_id)
        from laboratorier l), '[]')
    )
  );
end;
$function$;

CREATE OR REPLACE FUNCTION public.les_legemidler(virkestoff_ider text[])
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select intern.krev_aktivt_medlemskap();
  with koblet as (
    select v.fest_id, v.data, v.utgatt_kl
    from legemiddeldata.virkestoff v
    where v.fest_id = any (virkestoff_ider)
  ),
  stoff as (
    select k.fest_id from koblet k
    union
    select jsonb_array_elements_text(k.data -> 'salter') from koblet k
  ),
  styrker as (
    select s.fest_id
    from legemiddeldata.virkestoff_styrke s
    where s.virkestoff_id in (select fest_id from stoff) and s.utgatt_kl is null
  ),
  merkevarer as (
    select m.fest_id, m.data
    from legemiddeldata.merkevare m
    where m.utgatt_kl is null
      and (m.data -> 'virkestoff_med_styrke' ?| array(select fest_id from styrker)
           or m.data -> 'virkestoff_uten_styrke' ?| array(select fest_id from stoff))
  ),
  alle_styrker as (
    select s.fest_id, s.data
    from legemiddeldata.virkestoff_styrke s
    where s.fest_id in (select jsonb_array_elements_text(m.data -> 'virkestoff_med_styrke') from merkevarer m)
  ),
  alle_stoff as (
    select v.fest_id, v.data, v.utgatt_kl
    from legemiddeldata.virkestoff v
    where v.fest_id in (
      select fest_id from koblet
      union select data ->> 'virkestoff_id' from alle_styrker
      union select jsonb_array_elements_text(m.data -> 'virkestoff_uten_styrke') from merkevarer m
    )
  ),
  pakninger as (
    select p.fest_id, p.data
    from legemiddeldata.pakning p
    where p.utgatt_kl is null
      and p.data -> 'merkevarer' ?| array(select fest_id from merkevarer)
  ),
  byttegrupper as (
    select b.fest_id, b.data
    from legemiddeldata.byttegruppe b
    where b.utgatt_kl is null
      and b.fest_id in (select jsonb_array_elements_text(p.data -> 'byttegrupper') from pakninger p)
  )
  select jsonb_build_object(
    'kilde', 'FEST',
    'kontrollert_kl', (
      select max(s.avsluttet_kl) from legemiddeldata.synkroniseringer s
      where s.kilde = 'FEST' and s.status in ('fullfort', 'uendret')),
    'kildedato', (
      select s.kildedato from legemiddeldata.synkroniseringer s
      where s.kilde = 'FEST' and s.status = 'fullfort'
      order by s.id desc limit 1),
    'virkestoff', coalesce((
      select jsonb_agg(jsonb_build_object('id', a.fest_id, 'utgatt', a.utgatt_kl is not null) || a.data order by a.fest_id)
      from alle_stoff a), '[]'),
    'styrker', coalesce((
      select jsonb_agg(jsonb_build_object('id', s.fest_id) || s.data order by s.fest_id) from alle_styrker s), '[]'),
    'merkevarer', coalesce((
      select jsonb_agg(jsonb_build_object('id', m.fest_id) || m.data order by m.fest_id) from merkevarer m), '[]'),
    'pakninger', coalesce((
      select jsonb_agg(jsonb_build_object('id', p.fest_id) || p.data order by p.fest_id) from pakninger p), '[]'),
    'byttegrupper', coalesce((
      select jsonb_agg(jsonb_build_object('id', b.fest_id) || b.data order by b.fest_id) from byttegrupper b), '[]')
  )
$function$;

CREATE OR REPLACE FUNCTION public.les_mine_forslag()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  bruker uuid := (select auth.uid());
begin
  perform intern.krev_aktivt_medlemskap();
  return coalesce((
    select jsonb_agg(
      jsonb_build_object(
        'id', f.id,
        'status', f.status,
        'ressurs', intern.ressursbeskrivelse(f.ressurs_id),
        'element_id', f.element_id,
        'sted', f.sted,
        'sammendrag', left(f.forslag, 280),
        'opprettet_kl', f.opprettet_kl,
        'oppdatert_kl', f.oppdatert_kl,
        'venter_pa_meg', f.status = 'venter_pa_forslagsstiller'
      )
      order by f.opprettet_kl desc, f.id
    )
    from (
      select f.* from public.endringsforslag f
      where f.stilt_av = bruker and intern.kan_lese_objekt(f.ressurs_id, bruker)
      order by f.opprettet_kl desc, f.id
      limit 500
    ) f
  ), '[]'::jsonb);
end;
$function$;

CREATE OR REPLACE FUNCTION public.les_nanomeldinger(samtale uuid, for_nr bigint DEFAULT NULL::bigint, antall integer DEFAULT 40)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform intern.krev_aktivt_medlemskap();
  perform intern.krev_nanosamtale(les_nanomeldinger.samtale);
  return intern.nanoside(les_nanomeldinger.samtale, les_nanomeldinger.for_nr, les_nanomeldinger.antall)
    || jsonb_build_object('tid', clock_timestamp());
end;
$function$;

CREATE OR REPLACE FUNCTION public.les_preparatsok(sider jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin

  perform intern.krev_aktivt_medlemskap();
  perform legemiddeldata.kontroller_sider(sider);

  return (
    with
    rader as (
      select p.side,
             m.data -> 'legemiddelform' ->> 'kode' as kode,
             m.data -> 'legemiddelform' ->> 'tekst' as tekst,
             m.data ->> 'varenavn' as navn,
             min(m.fest_id) as forst
      from legemiddeldata.sidenes_preparater(sider) p
      join legemiddeldata.merkevare m on m.fest_id = p.merkevare_id
      group by p.side, 2, 3, 4
    ),
    per_side as (
      select r.side, jsonb_agg(jsonb_build_array(r.kode, r.tekst, r.navn) order by r.forst, r.kode, r.tekst, r.navn) as liste
      from rader r
      group by r.side
    )
    select coalesce(jsonb_agg(coalesce(ps.liste, '[]'::jsonb) order by s.n), '[]'::jsonb)
    from generate_series(0, jsonb_array_length(sider) - 1) as s(n)
    left join per_side ps on ps.side = s.n
  );
end;
$function$;

CREATE OR REPLACE FUNCTION public.les_redaktoransvar(fagmiljo uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  aktor uuid := (select auth.uid());
  arkitekt boolean;
  omrader uuid[];
  nasjonalt boolean;
begin
  perform intern.krev_aktivt_medlemskap();
  arkitekt := aktor is not null and intern.er_systemarkitekt(aktor);
  if les_redaktoransvar.fagmiljo is not null then
    if not intern.kan_administrere_redaktoransvar(aktor, les_redaktoransvar.fagmiljo)
      or not exists (select 1 from public.fagmiljoer f where f.id = les_redaktoransvar.fagmiljo)
    then
      raise exception 'Du administrerer ikke dette fagmiljøet.' using errcode = '42501';
    end if;
    omrader := array[les_redaktoransvar.fagmiljo];
  else
    omrader := array(
      select f.id from public.fagmiljoer f
      where f.status = 'aktiv' and intern.kan_administrere_redaktoransvar(aktor, f.id)
    );
  end if;
  if not arkitekt and cardinality(omrader) = 0 then
    raise exception 'Bare administratorene i fagmiljøene og systemarkitektene kan gi redaktøransvar.' using errcode = '42501';
  end if;
  nasjonalt := arkitekt and les_redaktoransvar.fagmiljo is null;

  return jsonb_build_object(
    'nasjonalt', jsonb_build_object('vises', nasjonalt, 'aktivert', intern.nasjonale_redaktorer_aktivert()),
    'fagmiljoer', coalesce((
      select jsonb_agg(intern.fagmiljoreferanse(f) order by f.navn)
      from public.fagmiljoer f where f.id = any (omrader)
    ), '[]'::jsonb),
    'ansvar', coalesce((
      select jsonb_agg(intern.redaktoransvarsbeskrivelse(a, aktor) order by f.navn nulls first, a.omrade, p.last_name, p.first_name, a.tildelt_kl)
      from public.redaktoransvar a
      cross join lateral (select intern.redaktoransvarets_fagmiljo(a.omrade, a.ressurs_id, a.fagmiljo_id) as id) m
      left join public.fagmiljoer f on f.id = m.id
      left join public.profiles p on p.id = a.bruker_id
      where a.tilbakekalt_kl is null
        and (m.id = any (omrader) or (m.id is null and nasjonalt))
    ), '[]'::jsonb),
    'ressurser', coalesce((
      select jsonb_agg(b.beskrivelse || jsonb_build_object('har_redaktor', b.har_redaktor)
        order by b.beskrivelse ->> 'fagmiljo_id', b.beskrivelse ->> 'type', b.beskrivelse ->> 'navn')
      from (
        select intern.redaktorressurs(o.id) as beskrivelse,
          exists (select 1 from intern.ressursens_redaktorer(o.id)) as har_redaktor
        from public.redigerbare_objekter o
        join public.ressursomfang r on r.objekt_id = o.id
        where intern.er_ressurstype(o.type)
          and r.omfang = 'fagmiljo'
          and r.fagmiljo_id = any (omrader)
      ) b
      where b.beskrivelse is not null
    ), '[]'::jsonb),
    'fagsider_uten_redaktor', case when nasjonalt then (
      select count(*) from public.redigerbare_objekter o
      where o.type = 'infoside' and not exists (select 1 from intern.ressursens_redaktorer(o.id))
    ) end
  );
end;
$function$;

CREATE OR REPLACE FUNCTION public.les_referanser(sidetilstand objekttilstand)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  select coalesce(jsonb_agg(public.utgave_som_json(u) order by u.objekt_id), '[]'::jsonb)
  from public.objektutgaver u
  join public.redigerbare_objekter o on o.id = u.objekt_id
  where u.tilstand = sidetilstand and o.type = 'referanse'
$function$;

CREATE OR REPLACE FUNCTION public.les_regelvarsler()
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select intern.krev_aktivt_medlemskap();
  select coalesce(jsonb_agg(jsonb_build_object('regel', r ->> 'regel', 'versjon', (r ->> 'versjon')::integer, 'tekst', k.brukervarsel ->> 'tekst', 'siden', k.brukervarsel ->> 'kl') order by k.id, r ->> 'regel'), '[]'::jsonb)
  from public.kildefunn k, jsonb_array_elements(k.brukervarsel -> 'regler') r
  where (select auth.uid()) is not null
    and not k.prove and k.brukervarsel is not null and k.tilstand in ('faglig_gjennomgang', 'beslutning', 'oppfolging')
$function$;

CREATE OR REPLACE FUNCTION public.les_scenarioregler(regeltilstand objekttilstand)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  with regelsett as (
    select r.objekt_id
    from public.scenarioregelsett r
    where r.tilstand = regeltilstand
      and r.fagmiljo_id = (select public.mitt_arbeidsfagmiljo())
  )
  select jsonb_build_object(
    'regelsett', coalesce((
      select jsonb_agg(public.utgave_som_json(u) order by u.innhold ->> 'modul')
      from public.objektutgaver u
      where u.tilstand = regeltilstand and u.objekt_id in (select objekt_id from regelsett)
    ), '[]'::jsonb),
    'kommentarer', coalesce((
      select jsonb_agg(public.utgave_som_json(u) order by u.objekt_id)
      from public.objektutgaver u
      where u.tilstand = regeltilstand
        and u.objekt_id in (
          select pl.kommentar_id from public.scenarioplasseringer pl
          where pl.tilstand = regeltilstand and pl.objekt_id in (select objekt_id from regelsett)
        )
    ), '[]'::jsonb)
  )
$function$;

CREATE OR REPLACE FUNCTION public.les_sideinteraksjoner(virkestoff_ider text[])
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  koblet text[] := coalesce(virkestoff_ider, '{}'::text[]);
  egne text[];
  styrker text[];
  atc_koder text[];
  prefikser text[];
  interaksjons_ider text[];
begin
  perform intern.krev_aktivt_medlemskap();
  if array_position(koblet, null) is not null then
    raise exception 'Ugyldig liste over virkestoff.' using errcode = '22023';
  end if;
  -- Samme grenser som søkedataene: høyst 50 virkestoff, hver ID høyst 100 tegn.
  perform legemiddeldata.kontroller_sider(jsonb_build_array(to_jsonb(koblet)));

  -- Sidens virkestoff: de koblede og saltene deres. Listene sorteres etter
  -- tegnkodene, som appen sorterte dem, uansett databasens språkoppsett.
  select coalesce(array_agg(x.id order by x.id), '{}')
  into egne
  from (
    select k.id collate "C" as id from unnest(koblet) as k(id)
    union
    select salt.id collate "C"
    from legemiddeldata.virkestoff v
    cross join lateral jsonb_array_elements_text(
      case when jsonb_typeof(v.data -> 'salter') = 'array' then v.data -> 'salter' else '[]'::jsonb end
    ) as salt(id)
    where v.fest_id = any (koblet)
  ) x;

  -- Preparatene siden viser, som `les_legemidler`: de som ikke er utgått, med
  -- et av sidens virkestoff med en styrke som ikke er utgått, eller uten styrke.
  select coalesce(array_agg(s.fest_id), '{}')
  into styrker
  from legemiddeldata.virkestoff_styrke s
  where s.virkestoff_id = any (egne) and s.utgatt_kl is null;

  -- ATC-kodene til dem som bare har sidens virkestoff: kombinasjonspreparatenes
  -- koder ville tatt med interaksjonene til de andre virkestoffene.
  select coalesce(array_agg(a.kode order by a.kode), '{}')
  into atc_koder
  from (
    select distinct (m.data -> 'atc' ->> 'kode') collate "C" as kode
    from legemiddeldata.merkevare m
    where m.utgatt_kl is null
      and (m.data -> 'virkestoff_med_styrke' ?| styrker or m.data -> 'virkestoff_uten_styrke' ?| egne)
      and coalesce(m.data -> 'atc' ->> 'kode', '') <> ''
      and not exists (
        select 1
        from jsonb_array_elements_text(m.data -> 'virkestoff_uten_styrke') as u(id)
        where u.id <> all (egne)
      )
      and not exists (
        select 1
        from jsonb_array_elements_text(m.data -> 'virkestoff_med_styrke') as ms(id)
        join legemiddeldata.virkestoff_styrke s on s.fest_id = ms.id
        where s.virkestoff_id <> all (egne)
      )
  ) a;

  -- En kode gjelder også interaksjonene som er ført på et overordnet nivå.
  select coalesce(array_agg(distinct left(a.kode, lengde.n)), '{}')
  into prefikser
  from unnest(atc_koder) as a(kode)
  cross join lateral generate_series(1, length(a.kode)) as lengde(n);

  -- ID-ene først, i en variabel. Oppslaget har bare de aktive interaksjonene.
  select coalesce(array_agg(t.interaksjon_id), '{}')
  into interaksjons_ider
  from (
    select s.interaksjon_id from legemiddeldata.interaksjonssubstanser s where s.atc = any (prefikser)
    union
    select s.interaksjon_id from legemiddeldata.interaksjonssubstanser s where s.virkestoff_id = any (egne)
  ) t;

  return jsonb_build_object(
    'nokler', jsonb_build_object('atc', to_jsonb(atc_koder), 'virkestoff', to_jsonb(egne)),
    'interaksjoner', coalesce((
      select jsonb_agg(jsonb_build_object('id', i.fest_id) || i.data order by i.fest_id)
      from legemiddeldata.interaksjon i
      where i.fest_id = any (interaksjons_ider)
        and i.relevans in ('1', '2')
        and i.utgatt_kl is null
    ), '[]'::jsonb),
    'ikke_vurdert', coalesce((
      select jsonb_agg(jsonb_build_object('id', v.fest_id) || v.data order by v.fest_id)
      from legemiddeldata.interaksjon_ikke_vurdert v
      where v.utgatt_kl is null
        and exists (
          select 1 from unnest(prefikser) as p(kode)
          where v.data @> jsonb_build_object('atc', jsonb_build_array(jsonb_build_object('kode', p.kode)))
        )
    ), '[]'::jsonb)
  );
end;
$function$;

CREATE OR REPLACE FUNCTION public.les_sideversjon(stoff text, nr integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  versjonen public.sideversjoner;
  side_id uuid;
begin
  perform intern.krev_aktivt_medlemskap();
  select s.objekt_id into side_id
  from public.infosider s
  where s.tilstand = 'publisert' and s.slug = btrim(les_sideversjon.stoff);
  if side_id is null then
    return null;
  end if;

  select v.* into versjonen
  from public.sideversjoner v
  where v.infoside = side_id and v.nr = les_sideversjon.nr;
  if not found then
    return null;
  end if;

  return jsonb_build_object(
    'versjon', jsonb_strip_nulls(jsonb_build_object(
      'nr', versjonen.nr,
      'opphav', versjonen.opphav,
      'opprettet_kl', versjonen.opprettet_kl,
      'fingeravtrykk', versjonen.fingeravtrykk,
      'endring', intern.sideversjon_endring(versjonen.endring_id)
    )),
    'stoff', (
      -- Nøkkelen siden hadde da, ikke den den har nå: revisjonen har den bare
      -- når den er en annen enn den navnet gir (intern.les_infoside).
      select jsonb_build_object('id', side_id, 'slug', coalesce(r.innhold ->> 'slug', intern.stoffslug(r.innhold ->> 'navn')), 'navn', r.innhold ->> 'navn')
      from public.objektrevisjoner r
      where r.objekt_id = side_id
        and r.revisjon = (versjonen.manifest -> 'infoside' ->> 'revisjon')::integer
    ),
    'infoside', intern.revisjon_som_utgave(side_id, (versjonen.manifest -> 'infoside' ->> 'revisjon')::integer),
    'elementer', coalesce(
      (
        select jsonb_agg(intern.revisjon_som_utgave((e ->> 'id')::uuid, (e ->> 'revisjon')::integer) order by e ->> 'id')
        from jsonb_array_elements(versjonen.manifest -> 'elementer') e
      ),
      '[]'::jsonb
    ),
    'referanser', coalesce(
      (
        select jsonb_agg(intern.revisjon_som_utgave((r ->> 'id')::uuid, (r ->> 'revisjon')::integer) order by r ->> 'id')
        from jsonb_array_elements(versjonen.manifest -> 'referanser') r
      ),
      '[]'::jsonb
    ),
    'bivirkninger', versjonen.manifest -> 'bivirkninger'
  );
end;
$function$;

CREATE OR REPLACE FUNCTION public.les_sideversjon_bivirkninger(stoff text, nr integer)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select intern.krev_aktivt_medlemskap();
  select bivirkninger.les_kilder(array(
    select (x ->> 'id')::uuid from jsonb_array_elements(v.manifest -> 'bivirkninger') x
  ))
  from public.sideversjoner v
  join public.infosider s on s.objekt_id = v.infoside and s.tilstand = 'publisert'
  where s.slug = btrim(les_sideversjon_bivirkninger.stoff) and v.nr = les_sideversjon_bivirkninger.nr
$function$;

CREATE OR REPLACE FUNCTION public.les_sideversjoner(stoff text)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select intern.krev_aktivt_medlemskap();
  select coalesce(jsonb_agg(
    jsonb_strip_nulls(jsonb_build_object(
      'nr', v.nr,
      'opphav', v.opphav,
      'opprettet_kl', v.opprettet_kl,
      'fingeravtrykk', v.fingeravtrykk,
      'endring', intern.sideversjon_endring(v.endring_id),
      'antall', jsonb_build_object(
        'elementer', jsonb_array_length(v.manifest -> 'elementer'),
        'referanser', jsonb_array_length(v.manifest -> 'referanser'),
        'bivirkninger', jsonb_array_length(v.manifest -> 'bivirkninger')
      )
    ))
    order by v.nr desc
  ), '[]'::jsonb)
  from public.sideversjoner v
  join public.infosider s on s.objekt_id = v.infoside and s.tilstand = 'publisert'
  where s.slug = btrim(les_sideversjoner.stoff)
$function$;

CREATE OR REPLACE FUNCTION public.les_stoff(stoff text, sidetilstand objekttilstand)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
declare
  side_id uuid;
  sider jsonb;
begin
  select s.objekt_id into side_id
  from public.infosider s
  where s.tilstand = sidetilstand and s.slug = btrim(les_stoff.stoff);
  if side_id is null then
    return null;
  end if;

  sider := public.stoffsider_som_json(array[side_id], sidetilstand);
  return (sider -> 'sider' -> 0) || jsonb_build_object('referanser', sider -> 'referanser');
end
$function$;

CREATE OR REPLACE FUNCTION public.les_stoffavoritter()
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  select coalesce(jsonb_agg(f.stoff order by f.lagt_til_kl, f.stoff), '[]'::jsonb)
  from public.stoffavoritter f
  where f.bruker_id = (select auth.uid())
$function$;

CREATE OR REPLACE FUNCTION public.les_stoffer(sidetilstand objekttilstand)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
declare
  ut jsonb;
begin
  ut := public.stoffsider_som_json(
    (select coalesce(array_agg(s.objekt_id), '{}') from public.infosider s where s.tilstand = les_stoffer.sidetilstand),
    les_stoffer.sidetilstand
  );
  if jsonb_path_exists(ut, 'lax $.** ? (@.type == "figur")') then
    ut := regexp_replace(ut::text, '"svg": "[^"\\]*(?:\\.[^"\\]*)*"', '"svg": ""', 'g')::jsonb;
  end if;
  return ut;
end
$function$;

CREATE OR REPLACE FUNCTION public.les_stoffer_utvalg(sidetilstand objekttilstand, sider uuid[])
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
declare
  ut jsonb;
begin
  if coalesce(cardinality(sider), 0) > 25 then
    raise exception 'For mange sider.' using errcode = '22023';
  end if;
  ut := public.stoffsider_som_json(coalesce(sider, '{}'), sidetilstand);
  -- Figurene uten SVG-en, som i `les_stoffer` (20261201083000_figurer_utenfor_sok).
  if jsonb_path_exists(ut, 'lax $.** ? (@.type == "figur")') then
    ut := regexp_replace(ut::text, '"svg": "[^"\\]*(?:\\.[^"\\]*)*"', '"svg": ""', 'g')::jsonb;
  end if;
  return ut;
end
$function$;

CREATE OR REPLACE FUNCTION public.les_stoffliste(sidetilstand objekttilstand)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  select coalesce(
    jsonb_agg(jsonb_build_object('id', s.objekt_id, 'slug', s.slug, 'navn', s.navn) order by lower(s.navn)),
    '[]'::jsonb
  )
  from public.infosider s
  where s.tilstand = sidetilstand
$function$;

CREATE OR REPLACE FUNCTION public.les_stoffregister(sidetilstand objekttilstand)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select intern.krev_aktivt_medlemskap();
  with tilstand as (
    select case when intern.er_systemarkitekt((select auth.uid())) then les_stoffregister.sidetilstand else 'publisert'::public.objekttilstand end as t
  )
  select jsonb_build_object(
    'kategorier', coalesce((
      select jsonb_agg(
        jsonb_build_object(
          'id', k.id, 'forelder', k.forelder_id, 'navn', k.navn, 'posisjon', k.posisjon,
          'ikon', k.ikon, 'arkivert_kl', k.arkivert_kl
        )
        order by k.posisjon, k.opprettet_kl, k.id
      )
      from public.stoffkategorier k
    ), '[]'::jsonb),
    'plasseringer', coalesce((
      select jsonb_agg(jsonb_build_object('stoff', p.stoff, 'kategori', p.kategori_id) order by p.stoff collate "C", p.kategori_id)
      from public.stoffplasseringer p
    ), '[]'::jsonb),
    'status', coalesce((
      select jsonb_agg(
        jsonb_build_object(
          'stoff', s.stoff, 'status', s.status, 'endret_kl', s.endret_kl,
          'endret_av', nullif(btrim(concat_ws(' ', p.first_name, p.last_name)), '')
        )
        order by s.stoff collate "C"
      )
      from public.stoffstatus s
      left join public.profiles p on p.id = s.endret_av
    ), '[]'::jsonb),
    'sider', coalesce((
      select jsonb_agg(
        jsonb_build_object(
          'id', s.objekt_id, 'slug', s.slug, 'navn', s.navn,
          'innhold', intern.stoffside_har_innhold(s.objekt_id),
          'oppsummering', (
            select e.data -> 'dokument'
            from public.innholdselementer e
            where e.infoside_id = s.objekt_id and e.tilstand = s.tilstand
              and e.panel = 'identitet' and e.elementtype = 'riktekst'
            limit 1
          )
        )
        order by lower(s.navn)
      )
      from public.infosider s, tilstand
      where s.tilstand = tilstand.t
    ), '[]'::jsonb)
  )
$function$;

CREATE OR REPLACE FUNCTION public.les_stoffsideversjoner(sidetilstand objekttilstand)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
begin
  return (
    with sidene as (
      -- Som `stoffsider_som_json`: siden er med når utgaven av den finnes.
      select s.objekt_id, s.slug, s.navn
      from public.infosider s
      join public.objekttilstander t on t.objekt_id = s.objekt_id and t.tilstand = sidetilstand
      where s.tilstand = sidetilstand
    ),
    -- Siden selv og kortene på den.
    objekter as (
      select s.objekt_id as side, s.objekt_id as objekt
      from sidene s
      union all
      select e.infoside_id, e.objekt_id
      from public.innholdselementer e
      where e.tilstand = sidetilstand and e.infoside_id in (select s.objekt_id from sidene s)
    ),
    -- Referansene siden siterer: fra panelene (på siden), kortene og teksten.
    -- Et utkast som deler koblingene, har dem i den publiserte tilstanden (som
    -- `gjeldende_referansekoblinger`); for det publiserte faller oppslaget bort.
    siterte as (
      select distinct o.side, k.referanse_id as objekt
      from objekter o
      left join public.objekttilstander d
        on sidetilstand <> 'publisert' and d.objekt_id = o.objekt and d.tilstand = sidetilstand and d.deler_koblinger
      join public.referansekoblinger k
        on k.objekt_id = o.objekt and k.tilstand = case when d.deler_koblinger then 'publisert' else sidetilstand end
    ),
    deler as (
      select o.side, o.objekt, 'o' as del from objekter o
      union all
      select r.side, r.objekt, 'r' from siterte r
    ),
    avtrykk as (
      select
        d.side,
        md5(string_agg(
          d.del || d.objekt::text || ':' || coalesce(t.revisjon::text, '') || ':' || coalesce(p.revisjon::text, ''),
          ',' order by d.del, d.objekt
        )) as avtrykk
      from deler d
      left join public.objekttilstander t on t.objekt_id = d.objekt and t.tilstand = sidetilstand
      left join public.objekttilstander p on p.objekt_id = d.objekt and p.tilstand = 'publisert'
      group by d.side
    )
    select coalesce(
      jsonb_agg(
        jsonb_build_object(
          'id', s.objekt_id,
          'slug', s.slug,
          'versjon', md5(s.slug || E'\n' || s.navn || E'\n' || a.avtrykk)
        )
        order by lower(s.navn), s.objekt_id
      ),
      '[]'::jsonb
    )
    from sidene s
    join avtrykk a on a.side = s.objekt_id
  );
end
$function$;

CREATE OR REPLACE FUNCTION public.les_thc_regelsett(regelsettilstand objekttilstand)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  select public.utgave_som_json(u)
  from public.thc_regelsett r
  join public.objektutgaver u on u.objekt_id = r.objekt_id and u.tilstand = r.tilstand
  where r.tilstand = regelsettilstand
    and r.fagmiljo_id = (select public.mitt_arbeidsfagmiljo())
$function$;

CREATE OR REPLACE FUNCTION public.les_verktoysperrer()
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select intern.krev_aktivt_medlemskap();
  select coalesce(jsonb_agg(jsonb_build_object(
      'id', s.id,
      'omfang', s.omfang,
      'mal', s.mal,
      'grunn', s.grunn,
      'satt_kl', s.satt_kl,
      'satt_av', intern.profilnavn(s.satt_av)
    ) order by s.satt_kl, s.id), '[]'::jsonb)
  from public.verktoysperrer s
  where s.opphevet_kl is null and (select auth.uid()) is not null
$function$;

CREATE OR REPLACE FUNCTION public.leser_alt_lokale_innhold()
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select intern.har_aktivt_medlemskap(auth.uid()) and not exists (
    select 1 from public.fagmiljoer f
    where exists (select 1 from public.ressursomfang r where r.fagmiljo_id = f.id)
      and not intern.er_medlem_i(f.id, auth.uid())
  )
$function$;

CREATE OR REPLACE FUNCTION public.los_opp_diskusjonskategori(kategori uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  rad public.diskusjonskategorier;
  forste integer;
begin
  perform intern.krev_innlogget();
  select k.* into rad
  from public.diskusjonskategorier k
  where k.id = los_opp_diskusjonskategori.kategori and intern.kan_lese_rekkevidde(k.omfang, k.fagmiljo_id, k.gruppe_id)
  for update;
  if rad.id is null then
    raise exception 'Kategorien finnes ikke lenger.' using errcode = 'P0002';
  end if;
  select coalesce(max(d.posisjon) + 1, 0) into forste
  from public.diskusjoner d
  where d.side = rad.side and d.fagmiljo_id is not distinct from rad.fagmiljo_id
    and d.kategori_id is null and d.arkivert_kl is null;
  update public.diskusjoner d
  set posisjon = forste + d.posisjon
  where d.kategori_id = rad.id;
  delete from public.diskusjonskategorier k where k.id = rad.id;
  perform intern.ordne_diskusjoner(rad.side, rad.fagmiljo_id, null);
  perform intern.ordne_diskusjonskategorier(rad.side, rad.fagmiljo_id);
end;
$function$;

CREATE OR REPLACE FUNCTION public.marker_chataktivitet()
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  aktor uuid := intern.krev_direktemeldinger();
begin
  delete from public.chataktivitet a where a.aktiv_til < now();
  if coalesce((select v.vis_aktiv from public.chatvalg v where v.bruker_id = aktor), false) then
    insert into public.chataktivitet as a (bruker_id, aktiv_til)
    values (aktor, now() + interval '2 minutes')
    on conflict (bruker_id) do update set aktiv_til = excluded.aktiv_til;
  end if;
end;
$function$;

CREATE OR REPLACE FUNCTION public.marker_forslag_innarbeidet(forslag uuid, objekt uuid DEFAULT NULL::uuid, revisjon integer DEFAULT NULL::integer)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  f public.endringsforslag := intern.krev_forslag_til_behandling(marker_forslag_innarbeidet.forslag);
  mal uuid := coalesce(marker_forslag_innarbeidet.objekt, f.element_id, f.ressurs_id);
  rev integer := marker_forslag_innarbeidet.revisjon;
begin
  if not intern.tilhorer_ressurs(mal, f.ressurs_id) then
    raise exception 'Revisjonen hører ikke til innholdet forslaget gjelder.' using errcode = '22023';
  end if;
  if rev is null then
    select t.revisjon into rev from public.objekttilstander t where t.objekt_id = mal and t.tilstand = 'utkast';
  end if;
  if rev is null or not exists (
    select 1 from public.objektrevisjoner r where r.objekt_id = mal and r.revisjon = rev
  ) then
    raise exception 'Fant ikke revisjonen.' using errcode = '22023';
  end if;
  perform intern.forslagsovergang(
    f.id, array['godkjent'], 'innarbeidet', 'innarbeidet', null,
    jsonb_build_object('objekt', mal, 'revisjon', rev)
  );
  update public.endringsforslag e
    set innarbeidet_objekt = mal, innarbeidet_revisjon = rev
    where e.id = f.id;
end;
$function$;

CREATE OR REPLACE FUNCTION public.medlemsoversikt(fagmiljo uuid)
 RETURNS TABLE(bruker_id uuid, username text, first_name text, last_name text, avatar_path text, updated_at timestamp with time zone, stilling_id uuid, status text, fra timestamp with time zone, til timestamp with time zone, administrator boolean, systemarkitekt boolean, rolle brukerrolle, maa_bytte_passord boolean, epost text, epost_bekreftet boolean, sperret boolean, eneste_medlemskap boolean, kan_avslutte boolean, kan_gi_tilgang boolean, kan_gjore_til_administrator boolean, kan_fjerne_som_administrator boolean, nytt_passord boolean, endre_epost boolean, endre_rolle boolean, endre_stilling boolean)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
#variable_conflict use_column
declare
  aktor uuid := (select auth.uid());
  f public.fagmiljoer;
  -- Bare en systemarkitekt kan utpeke eller fjerne administratorer og endre
  -- roller: for andre sier `intern.medlemskapsavslag` og `intern.kontoavslag`
  -- alltid nei til det, så de spørres ikke for hver rad.
  sa boolean := intern.er_systemarkitekt(aktor);
begin
  perform intern.krev_aktivt_medlemskap();
  select * into f from public.fagmiljoer x where x.id = medlemsoversikt.fagmiljo;
  if not found or not intern.er_lokal_admin_i(f.id, aktor) then
    raise exception 'Du administrerer ikke dette fagmiljøet.' using errcode = '42501';
  end if;

  return query
  with siste as (
    select distinct on (m.bruker_id) m.*
    from public.medlemskap m
    where m.fagmiljo_id = f.id
    order by m.bruker_id, (m.status <> 'deaktivert') desc, m.fra desc, m.id desc
  )
  select
    p.id, p.username, p.first_name, p.last_name, p.avatar_path, p.updated_at, p.stilling_id,
    case s.status when 'deaktivert' then 'avsluttet' else s.status end,
    s.fra, s.til,
    exists (
      select 1 from public.fagmiljoadministratorer a
      where a.bruker_id = p.id and a.fagmiljo_id = f.id and a.til is null
    ),
    intern.er_systemarkitekt(p.id),
    p.role,
    p.must_change_password or not p.onboarding_completed,
    case when lower(split_part(u.email, '@', 2)) = public.intern_auth_domene() then null else u.email::text end,
    intern.epost_bekreftet(p.id),
    not intern.har_aktivt_medlemskap(p.id),
    s.status = 'aktiv' and not exists (
      select 1 from public.medlemskap o
      where o.bruker_id = p.id and o.status = 'aktiv' and o.fagmiljo_id <> f.id
    ),
    s.status <> 'deaktivert' and p.id <> aktor and intern.medlemskapsavslag(aktor, p.id, f.id, 'avslutt') is null,
    s.status <> 'aktiv' and p.id <> aktor and intern.medlemskapsavslag(aktor, p.id, f.id, 'gi') is null,
    sa and s.status = 'aktiv' and p.id <> aktor
      and not exists (
        select 1 from public.fagmiljoadministratorer a
        where a.bruker_id = p.id and a.fagmiljo_id = f.id and a.til is null
      )
      and intern.medlemskapsavslag(aktor, p.id, f.id, 'gi_admin') is null,
    sa and exists (
        select 1 from public.fagmiljoadministratorer a
        where a.bruker_id = p.id and a.fagmiljo_id = f.id and a.til is null
      )
      and p.id <> aktor and intern.medlemskapsavslag(aktor, p.id, f.id, 'fjern_admin') is null,
    intern.kontoavslag(aktor, p.id, 'passord') is null,
    intern.kontoavslag(aktor, p.id, 'epost') is null,
    sa and intern.kontoavslag(aktor, p.id, 'rolle') is null,
    s.status <> 'deaktivert' and intern.stillingsavslag(aktor, p.id) is null
  from siste s
  join public.profiles p on p.id = s.bruker_id
  left join auth.users u on u.id = p.id
  order by s.status = 'deaktivert', p.first_name, p.last_name, p.username;
end;
$function$;

CREATE OR REPLACE FUNCTION public.merk_direktesamtale_lest(samtale uuid, til_nr bigint)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  aktor uuid := intern.krev_direktemeldinger();
  s public.direktesamtaler := intern.krev_direktesamtale(merk_direktesamtale_lest.samtale, aktor);
  til bigint := least(coalesce(merk_direktesamtale_lest.til_nr, 0), s.siste_nr);
begin
  if til <= 0 then
    return;
  end if;
  insert into public.direktesamtale_status as st (samtale_id, bruker_id, lest_til_nr)
  values (s.id, aktor, til)
  on conflict (samtale_id, bruker_id) do update
    set lest_til_nr = greatest(st.lest_til_nr, excluded.lest_til_nr);
end;
$function$;

CREATE OR REPLACE FUNCTION public.merk_diskusjon_sett(diskusjon uuid, lest_kl timestamp with time zone)
 RETURNS void
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select intern.krev_aktivt_medlemskap();
  insert into public.diskusjonsbesok (bruker_id, diskusjon_id, sett_kl)
  select (select auth.uid()), d.id, least(merk_diskusjon_sett.lest_kl, now())
  from public.diskusjoner d
  where d.id = merk_diskusjon_sett.diskusjon
    and (select auth.uid()) is not null
    and intern.kan_lese_rekkevidde(d.omfang, d.fagmiljo_id, d.gruppe_id)
  on conflict (bruker_id, diskusjon_id) do update
    set sett_kl = greatest(public.diskusjonsbesok.sett_kl, excluded.sett_kl)
$function$;

CREATE OR REPLACE FUNCTION public.merk_gruppechat_lest(gruppe uuid, til_nr bigint)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  aktor uuid := (select auth.uid());
  til bigint;
begin
  perform intern.krev_aktivt_medlemskap();
  perform intern.krev_gruppechat(merk_gruppechat_lest.gruppe);
  select least(coalesce(merk_gruppechat_lest.til_nr, 0), c.siste_nr) into til
  from public.gruppechatter c where c.gruppe_id = merk_gruppechat_lest.gruppe;
  if coalesce(til, 0) <= 0 then
    return;
  end if;
  insert into public.gruppechat_lest as l (gruppe_id, bruker_id, lest_til_nr)
  values (merk_gruppechat_lest.gruppe, aktor, til)
  on conflict (gruppe_id, bruker_id) do update
    set lest_til_nr = greatest(l.lest_til_nr, excluded.lest_til_nr);
end;
$function$;

CREATE OR REPLACE FUNCTION public.merk_gruppeoppgave_sett(oppgave uuid, til timestamp with time zone)
 RETURNS void
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select intern.krev_aktivt_medlemskap();
  update public.varsler v set lest_kl = now()
  where v.mottaker_id = (select auth.uid())
    and v.gruppe = 'gruppeoppgaver:' || merk_gruppeoppgave_sett.oppgave
    and v.lest_kl is null
    and v.oppdatert_kl <= least(merk_gruppeoppgave_sett.til, now())
    and exists (
      select 1 from public.gruppeoppgaver o
      where o.id = merk_gruppeoppgave_sett.oppgave and intern.kan_lese_gruppe(o.gruppe_id)
    )
$function$;

CREATE OR REPLACE FUNCTION public.merk_ide_sett(ide uuid, lest_kl timestamp with time zone)
 RETURNS void
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select intern.krev_aktivt_medlemskap();
  insert into public.idebesok (bruker_id, ide_id, sett_kl)
  select (select auth.uid()), i.id, least(merk_ide_sett.lest_kl, now())
  from public.ideer i
  where i.id = merk_ide_sett.ide and (select auth.uid()) is not null and intern.kan_lese_ide(i)
  on conflict (bruker_id, ide_id) do update
    set sett_kl = greatest(public.idebesok.sett_kl, excluded.sett_kl)
$function$;

CREATE OR REPLACE FUNCTION public.merk_nanomeldinger_lest(samtale uuid, nr bigint[] DEFAULT NULL::bigint[])
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  aktor uuid := (select auth.uid());
  siste bigint;
  eldste bigint;
  ny int8multirange;
begin
  perform intern.krev_aktivt_medlemskap();
  perform intern.krev_nanosamtale(merk_nanomeldinger_lest.samtale);
  select c.siste_nr into siste from public.nanosamtaler c where c.id = merk_nanomeldinger_lest.samtale;
  if merk_nanomeldinger_lest.nr is null then
    ny := int8multirange(int8range(1, siste + 1));
  else
    select coalesce(range_agg(int8range(n, n + 1)), '{}'::int8multirange) into ny
    from unnest(merk_nanomeldinger_lest.nr[1:500]) n
    where n between 1 and siste;
  end if;
  if not isempty(ny) then
    select coalesce(min(m.nr), siste + 1) into eldste
    from public.nanomeldinger m
    where m.samtale_id = merk_nanomeldinger_lest.samtale
      and m.skrevet_kl >= now() - intern.nanomeldinger_levetid();
    ny := ny + int8multirange(int8range(1, eldste));
    insert into public.nanolest as l (samtale_id, bruker_id, lest)
    values (merk_nanomeldinger_lest.samtale, aktor, ny)
    on conflict (samtale_id, bruker_id) do update set lest = l.lest + excluded.lest;
  end if;
  return intern.nano_uleste(merk_nanomeldinger_lest.samtale);
end;
$function$;

CREATE OR REPLACE FUNCTION public.merk_oppgave_utfort(oppgave uuid, endringslogg text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform intern.krev_idevalg_admin();
  update public.oppgaver o
  set status = 'utfort',
    utfort_fra = o.status,
    endringslogg = nullif(btrim(merk_oppgave_utfort.endringslogg), ''),
    utfort_kl = now(),
    klar_kl = coalesce(o.klar_kl, now())
  where o.id = merk_oppgave_utfort.oppgave and o.status <> 'utfort';
  if not found then
    raise exception 'Oppgaven finnes ikke, eller er utført.' using errcode = 'PT409';
  end if;
end;
$function$;

CREATE OR REPLACE FUNCTION public.merk_varsler_lest(varsler uuid[], til timestamp with time zone)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  bruker uuid := (select auth.uid());
begin
  perform intern.krev_aktivt_medlemskap();
  if bruker is null then
    raise exception 'Bare innloggede har varsler.' using errcode = '42501';
  end if;
  update public.varsler v
  set lest_kl = now()
  where v.mottaker_id = bruker
    and v.lest_kl is null
    and v.oppdatert_kl <= least(merk_varsler_lest.til, now())
    and (merk_varsler_lest.varsler is null or v.id = any (merk_varsler_lest.varsler));
  delete from public.varsler v
  where v.mottaker_id = bruker and v.lest_kl <= now() - intern.varselfrist();
end;
$function$;

CREATE OR REPLACE FUNCTION public.min_medlemskapsstatus()
 RETURNS text
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select case
    when not exists (select 1 from public.profiles p where p.id = (select auth.uid())) then 'ingen_konto'
    when intern.har_aktivt_medlemskap((select auth.uid())) then 'aktiv'
    else 'avsluttet'
  end
$function$;

CREATE OR REPLACE FUNCTION public.min_profil()
 RETURNS SETOF profiles
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select p.*
  from public.profiles p
  where p.id = (select auth.uid())
    and intern.har_aktivt_medlemskap(p.id)
$function$;

CREATE OR REPLACE FUNCTION public.mine_administrerte_fagmiljoer()
 RETURNS uuid[]
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select case
    when not intern.har_aktivt_medlemskap((select auth.uid())) then '{}'::uuid[]
    else coalesce(
      (
        select array_agg(f.id order by f.id)
        from public.fagmiljoer f
        where intern.er_lokal_admin_i(f.id, (select auth.uid()))
      ),
      '{}'::uuid[]
    )
  end
$function$;

CREATE OR REPLACE FUNCTION public.mine_blokkeringer()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  aktor uuid := intern.krev_direktemeldinger();
begin
  return coalesce((
    select jsonb_agg(intern.direkte_profilkort(b.blokkert) order by b.opprettet_kl desc)
    from public.direktemelding_blokkeringer b
    where b.blokkerer = aktor and exists (select 1 from public.profiles p where p.id = b.blokkert)
  ), '[]'::jsonb);
end;
$function$;

CREATE OR REPLACE FUNCTION public.mine_chatvalg()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  aktor uuid := intern.krev_direktemeldinger();
begin
  return coalesce(
    (select jsonb_build_object('tillat_direktemeldinger', v.tillat_direktemeldinger, 'vis_aktiv', v.vis_aktiv)
     from public.chatvalg v where v.bruker_id = aktor),
    jsonb_build_object('tillat_direktemeldinger', false, 'vis_aktiv', false)
  );
end;
$function$;

CREATE OR REPLACE FUNCTION public.mine_direktesamtaler()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  aktor uuid := intern.krev_direktemeldinger();
  frist timestamptz := now() - intern.direktemelding_lagringstid();
begin
  return coalesce((
    select jsonb_agg(
      jsonb_build_object(
        'id', x.id,
        'motpart', intern.direkte_profilkort(x.motpart),
        'siste_kl', x.siste_kl,
        'uleste', intern.direktesamtale_uleste(x.id, aktor),
        'dempet', coalesce(x.dempet, false),
        'kan_skrive', intern.direktesperre(aktor, x.motpart) is null
      )
      order by x.siste_kl desc nulls last, x.opprettet_kl desc, x.id
    )
    from (
      select s.id, s.opprettet_kl, intern.direkte_motpart(s, aktor) as motpart, st.dempet,
        (select m.skrevet_kl from public.direktemeldinger m
         where m.samtale_id = s.id and m.slettet_kl is null and m.skrevet_kl >= frist
         order by m.nr desc limit 1) as siste_kl
      from public.direktesamtaler s
      left join public.direktesamtale_status st on st.samtale_id = s.id and st.bruker_id = aktor
      where aktor in (s.bruker_lav, s.bruker_hoy)
        and s.bruker_lav is distinct from s.bruker_hoy
        and (st.skjult_til_nr is null or s.siste_nr > st.skjult_til_nr)
        and (s.siste_nr > 0 or s.opprettet_av = aktor)
    ) x
  ), '[]'::jsonb);
end;
$function$;

CREATE OR REPLACE FUNCTION public.mine_egne_fagmiljoer()
 RETURNS uuid[]
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  -- Kontrollen for aktivt medlemskap (P2.0) står først, som i de andre
  -- funksjonene radsikkerheten bruker; uten det er svaret uansett tomt.
  select case
    when not intern.har_aktivt_medlemskap((select auth.uid())) then '{}'::uuid[]
    else coalesce(
      (
        select array_agg(m.fagmiljo_id order by m.fagmiljo_id)
        from public.medlemskap m
        join public.fagmiljoer f on f.id = m.fagmiljo_id
        where m.bruker_id = (select auth.uid())
          and m.status = 'aktiv'
          and f.status = 'aktiv'
      ),
      '{}'::uuid[]
    )
  end
$function$;

CREATE OR REPLACE FUNCTION public.mine_enhetsvarselformal()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform intern.krev_aktivt_medlemskap();
  return coalesce((
    select jsonb_agg(
      jsonb_build_object('formal', f.formal, 'pa', intern.enhetsvarselvalg_pa(f.formal, (select auth.uid())))
      order by f.rekkefolge
    )
    from intern.enhetsvarselformal f
    where not f.obligatorisk and intern.har_enhetsvarselformal(f.formal, (select auth.uid()))
  ), '[]'::jsonb);
end;
$function$;

CREATE OR REPLACE FUNCTION public.mine_fagmiljoer_med_funksjon(funksjon text)
 RETURNS uuid[]
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select case
    when not intern.har_aktivt_medlemskap((select auth.uid())) then '{}'::uuid[]
    else coalesce((
      select array_agg(f order by f)
      from unnest(public.mine_egne_fagmiljoer()) f
      where intern.funksjon_tilgjengelig(mine_fagmiljoer_med_funksjon.funksjon, f, (select auth.uid()))
    ), '{}'::uuid[])
  end
$function$;

CREATE OR REPLACE FUNCTION public.mine_fritaksfagmiljoer()
 RETURNS uuid[]
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select case
    when not intern.har_aktivt_medlemskap((select auth.uid())) then '{}'::uuid[]
    else coalesce((
      select array_agg(f order by f)
      from unnest(public.mine_fagmiljoer_med_funksjon('personal')) f
      where personal.kan(personal.rolle(f, (select auth.uid())), 'manageExemption')
    ), '{}'::uuid[])
  end
$function$;

CREATE OR REPLACE FUNCTION public.mine_funksjoner()
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select case
    when not intern.har_aktivt_medlemskap((select auth.uid())) then '[]'::jsonb
    else coalesce((
      select jsonb_agg(jsonb_build_object('funksjon', b.funksjon, 'fagmiljo', b.fagmiljo_id) order by b.funksjon, b.fagmiljo_id)
      from public.funksjonsbrytere b
      where b.tilstand <> 'av'
        and b.fagmiljo_id = any (public.mine_egne_fagmiljoer())
        and intern.funksjon_tilgjengelig(b.funksjon, b.fagmiljo_id, (select auth.uid()))
    ), '[]'::jsonb)
  end
$function$;

CREATE OR REPLACE FUNCTION public.mine_grupper()
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select intern.krev_aktivt_medlemskap();
  select jsonb_build_object(
    'grupper', coalesce((
      select jsonb_agg(
          intern.gruppereferanse(g) || jsonb_build_object(
            'rolle', intern.grupperolle(g.id),
            'medlemmer', (
              select count(*) from public.gruppemedlemskap m
              where m.gruppe_id = g.id and m.status = 'aktiv'
            )
          )
          order by g.status, lower(g.navn), g.id
        )
      from public.grupper g
      where g.id = any (public.mine_lesbare_grupper())
    ), '[]'::jsonb),
    'invitasjoner', coalesce((
      select jsonb_agg(jsonb_build_object(
          'gruppe', intern.gruppereferanse(g),
          'invitert_kl', m.fra,
          'invitert_av', (
            select jsonb_build_object('username', p.username, 'first_name', p.first_name, 'last_name', p.last_name)
            from public.profiles p where p.id = m.invitert_av
          )
        ) order by m.fra desc, g.id)
      from public.gruppemedlemskap m
      join public.grupper g on g.id = m.gruppe_id
      where m.bruker_id = (select auth.uid()) and m.status = 'invitert' and g.status = 'aktiv'
        -- Bare så lenge den inviterte kan være med: en invitasjon til en
        -- gruppe i et fagmiljø hen ikke lenger er medlem av, viser ingenting.
        and intern.kan_vaere_med_i_gruppe(g, (select auth.uid()))
    ), '[]'::jsonb),
    'kan_opprette', jsonb_build_object(
      'tverrfaglig', intern.gruppeopprettelsesavslag((select auth.uid()), null) is null,
      'fagmiljoer', coalesce((
        select jsonb_agg(jsonb_build_object('id', f.id, 'navn', f.navn) order by f.navn)
        from public.fagmiljoer f
        where intern.gruppeopprettelsesavslag((select auth.uid()), f.id) is null
      ), '[]'::jsonb)
    ),
    'chat_aktivert', intern.gruppechat_aktivert()
  )
$function$;

CREATE OR REPLACE FUNCTION public.mine_gruppesamtaler()
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select intern.krev_aktivt_medlemskap();
  select coalesce(
    jsonb_agg(
      jsonb_build_object(
        'gruppe', intern.gruppereferanse(s.g),
        'siste_kl', s.siste_kl,
        'uleste', intern.gruppechat_uleste((s.g).id)
      )
      order by s.siste_kl desc nulls last, lower((s.g).navn), (s.g).id
    ),
    '[]'::jsonb
  )
  from (
    select g, (
      select m.skrevet_kl from public.gruppemeldinger m
      where m.gruppe_id = g.id
        and m.slettet_kl is null
        and m.skrevet_kl >= now() - intern.gruppechat_lagringstid()
      order by m.nr desc
      limit 1
    ) as siste_kl
    from public.grupper g
    -- Chatten er på og lesbar (og gruppen ikke arkivert), og den innloggede er
    -- selv med: en systemarkitekt utenfor gruppen eller fagmiljøet får den ikke i lista.
    where g.id = any (public.mine_lesbare_gruppechatter())
      and intern.kan_lese_gruppechat(g.id)
      and intern.chatrolle(g.id) is not null
  ) s
$function$;

CREATE OR REPLACE FUNCTION public.mine_gruppesymbolbilder()
 RETURNS text[]
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select case
    when not intern.har_aktivt_medlemskap((select auth.uid())) then '{}'::text[]
    else coalesce((
      select array_agg(g.symbol_bilde order by g.symbol_bilde)
      from public.grupper g
      where g.symbol_bilde is not null
        and (
          g.id = any (public.mine_lesbare_grupper())
          or exists (
            select 1
            from public.gruppemedlemskap m
            where m.gruppe_id = g.id
              and m.bruker_id = (select auth.uid())
              and m.status = 'invitert'
              and g.status = 'aktiv'
              and intern.kan_vaere_med_i_gruppe(g, (select auth.uid()))
          )
        )
    ), '{}'::text[])
  end
$function$;

CREATE OR REPLACE FUNCTION public.mine_lesbare_fagmiljoer()
 RETURNS uuid[]
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select case
    when not intern.har_aktivt_medlemskap((select auth.uid())) then '{}'::uuid[]
    else coalesce(
      (
        select array_agg(f.id order by f.id)
        from public.fagmiljoer f
        where intern.er_medlem_i(f.id, (select auth.uid()))
      ),
      '{}'::uuid[]
    )
  end
$function$;

CREATE OR REPLACE FUNCTION public.mine_lesbare_gruppechatter()
 RETURNS uuid[]
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select case
    when (select auth.uid()) is null
      or not intern.har_aktivt_medlemskap((select auth.uid()))
      or not intern.gruppechat_aktivert()
    then '{}'::uuid[]
    else public.mine_lesbare_grupper() || coalesce((
      select array_agg(g.id order by g.id)
      from public.grupper g
      where g.hele_fagmiljoet and intern.kan_lese_gruppechat(g.id)
    ), '{}'::uuid[])
  end
$function$;

CREATE OR REPLACE FUNCTION public.mine_lesbare_grupper()
 RETURNS uuid[]
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select case
    when not intern.har_aktivt_medlemskap((select auth.uid())) then '{}'::uuid[]
    when intern.er_systemarkitekt((select auth.uid())) then
      coalesce((select array_agg(g.id order by g.id) from public.grupper g where not g.hele_fagmiljoet), '{}'::uuid[])
    else coalesce((
      select array_agg(g.id order by g.id)
      from public.grupper g
      join public.gruppemedlemskap m on m.gruppe_id = g.id
      where g.status = 'aktiv'
        and m.bruker_id = (select auth.uid())
        and m.status = 'aktiv'
        and intern.kan_vaere_med_i_gruppe(g, (select auth.uid()))
    ), '{}'::uuid[])
  end
$function$;

CREATE OR REPLACE FUNCTION public.mine_nanoforfattere()
 RETURNS uuid[]
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select case
    when not intern.har_aktivt_medlemskap((select auth.uid())) then '{}'::uuid[]
    else coalesce((
      select array_agg(distinct m.forfatter_id)
      from public.nanomeldinger m
      where m.forfatter_id is not null
        and m.skrevet_kl >= now() - intern.nanomeldinger_levetid()
        and m.samtale_id in (
          select c.id from public.nanosamtaler c where intern.kan_lese_nanosamtale(c.id, (select auth.uid()))
        )
    ), '{}'::uuid[])
  end
$function$;

CREATE OR REPLACE FUNCTION public.mine_nanosamtaler()
 RETURNS uuid[]
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select case
    when not intern.har_aktivt_medlemskap((select auth.uid())) then '{}'::uuid[]
    else coalesce((
      select array_agg(c.id order by c.id)
      from public.nanosamtaler c
      where intern.kan_lese_nanosamtale(c.id, (select auth.uid()))
    ), '{}'::uuid[])
  end
$function$;

CREATE OR REPLACE FUNCTION public.mine_personalfagmiljoer(handling text)
 RETURNS uuid[]
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select case
    when not intern.har_aktivt_medlemskap((select auth.uid())) then '{}'::uuid[]
    else coalesce((
      select array_agg(f order by f)
      from unnest(public.mine_fagmiljoer_med_funksjon('personal')) f
      where personal.har_handling(f, (select auth.uid()), mine_personalfagmiljoer.handling)
    ), '{}'::uuid[])
  end
$function$;

CREATE OR REPLACE FUNCTION public.mine_redaktoransvar()
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select intern.krev_aktivt_medlemskap();
  select coalesce(jsonb_agg(intern.redaktoransvarsbeskrivelse(a, (select auth.uid())) order by a.tildelt_kl, a.id), '[]'::jsonb)
  from public.redaktoransvar a
  where a.bruker_id = (select auth.uid()) and a.tilbakekalt_kl is null
$function$;

CREATE OR REPLACE FUNCTION public.mine_redigerbare_fagmiljoer()
 RETURNS uuid[]
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select case
    when not intern.har_aktivt_medlemskap((select auth.uid())) then '{}'::uuid[]
    else coalesce(
      (
        select array_agg(distinct x.f order by x.f)
        from (
          select unnest(public.mine_administrerte_fagmiljoer()) as f
          union
          select a.fagmiljo_id from intern.aktive_redaktoransvar((select auth.uid())) a where a.omrade = 'fortolkning'
        ) x
      ),
      '{}'::uuid[]
    )
  end
$function$;

CREATE OR REPLACE FUNCTION public.mine_redigerbare_objekter()
 RETURNS uuid[]
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  with ansvar as (
    select a.omrade, a.ressurs_id
    from intern.aktive_redaktoransvar((select auth.uid())) a
    where a.omrade in ('ressurs', 'fagsider') and intern.har_aktivt_medlemskap((select auth.uid()))
  )
  select coalesce(array_agg(distinct x.id), '{}'::uuid[])
  from (
    select a.ressurs_id as id from ansvar a where a.omrade = 'ressurs'
    union
    select e from ansvar a cross join lateral intern.ressursens_elementer(a.ressurs_id) e where a.omrade = 'ressurs'
    union
    select o.id from public.redigerbare_objekter o
    where o.type in ('infoside', 'innholdselement') and exists (select 1 from ansvar a where a.omrade = 'fagsider')
  ) x
$function$;

CREATE OR REPLACE FUNCTION public.mine_rettigheter()
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select intern.krev_aktivt_medlemskap();
  with opprett as (
    select coalesce(jsonb_agg(intern.fagmiljoreferanse(f) order by f.navn), '[]'::jsonb) as i
    from public.fagmiljoer f
    where intern.opprettelsesavslag((select auth.uid()), f.id) is null
  ),
  arkitekt as (
    select public.er_systemarkitekt() as er
  ),
  egne as (
    select public.mine_egne_fagmiljoer() as ider
  )
  select jsonb_build_object(
    'systemarkitekt', arkitekt.er,
    'administrerer', coalesce((
      select jsonb_agg(intern.fagmiljoreferanse(f) order by f.navn)
      from public.fagmiljoer f
      where f.id = any (public.mine_administrerte_fagmiljoer())
    ), '[]'::jsonb),
    'arbeidsfagmiljo', (
      select intern.fagmiljoreferanse(f)
      from public.fagmiljoer f
      where f.id = intern.arbeidsfagmiljo((select auth.uid()))
    ),
    'mine_fagmiljoer', coalesce((
      select jsonb_agg(intern.fagmiljoreferanse(f) order by f.navn)
      from public.fagmiljoer f
      where f.id = any (egne.ider)
    ), '[]'::jsonb),
    'velgbare_fagmiljoer', coalesce((
      select jsonb_agg(intern.fagmiljoreferanse(f) order by f.navn)
      from public.fagmiljoer f
      where f.status = 'aktiv' and (arkitekt.er or f.id = any (egne.ider))
    ), '[]'::jsonb),
    'stoffregister', intern.har_registerrett((select auth.uid())),
    'opprett_bruker', jsonb_array_length(opprett.i) > 0,
    'opprett_bruker_i', opprett.i,
    'redaktor', exists (select 1 from intern.aktive_redaktoransvar((select auth.uid()))),
    'behandler_forslag', intern.har_endringsrett_noe((select auth.uid())),
    'funksjoner', public.mine_funksjoner(),
    'lokal_endringsrett', public.kan_endre_lokalt_innhold()
  )
  from opprett, arkitekt, egne
$function$;

CREATE OR REPLACE FUNCTION public.mine_styrte_grupper()
 RETURNS uuid[]
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select case
    when not intern.har_aktivt_medlemskap((select auth.uid())) then '{}'::uuid[]
    else coalesce((
      select array_agg(g.id order by g.id)
      from public.grupper g
      where g.status = 'aktiv'
        and g.id = any (public.mine_lesbare_grupper())
        and intern.gruppeavslag((select auth.uid()), g, null, 'endre') is null
    ), '{}'::uuid[])
  end
$function$;

CREATE OR REPLACE FUNCTION public.mine_synlige_profiler()
 RETURNS uuid[]
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select case
    when not intern.har_aktivt_medlemskap((select auth.uid())) then '{}'::uuid[]
    else coalesce((select array_agg(s order by s) from intern.synlige_profiler((select auth.uid())) s), '{}'::uuid[])
  end
$function$;

CREATE OR REPLACE FUNCTION public.mine_vaktforesporselmedarbeidere()
 RETURNS uuid[]
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select case
    when not intern.har_aktivt_medlemskap((select auth.uid())) then '{}'::uuid[]
    else coalesce((
      select array_agg(m order by m)
      from unnest((select public.mine_fagmiljoer_med_funksjon('personal-vaktforesporsler'))::uuid[]) f
      cross join lateral personal.meg(f, (select auth.uid())) m
      where m is not null
    ), '{}'::uuid[])
  end
$function$;

CREATE OR REPLACE FUNCTION public.mine_varsler()
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select intern.krev_aktivt_medlemskap();
  select jsonb_build_object(
    'lest_kl', now(),
    'varsler', coalesce((
      select jsonb_agg(intern.varselsvar(v.rad, v.hendelser) order by (v.rad).oppdatert_kl desc, (v.rad).id)
      from (
        select x as rad, intern.varselhendelser(x.hendelser) as hendelser
        from public.varsler x
        where x.mottaker_id = (select auth.uid())
          and (x.lest_kl is null or x.lest_kl > now() - intern.varselfrist())
          and intern.kan_lese_rekkevidde(x.omfang, x.fagmiljo_id, x.gruppe_id)
        order by x.lest_kl is not null, x.oppdatert_kl desc, x.id
        limit 200
      ) v
      where jsonb_array_length(v.hendelser) > 0
    ), '[]'::jsonb)
  )
$function$;

CREATE OR REPLACE FUNCTION public.mitt_arbeidsfagmiljo()
 RETURNS uuid
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select case
    when intern.har_aktivt_medlemskap((select auth.uid())) then intern.arbeidsfagmiljo((select auth.uid()))
  end
$function$;

CREATE OR REPLACE FUNCTION public.mobilinnlogging_foresporsel(kode text)
 RETURNS TABLE(opprettet_kl timestamp with time zone, utloper_kl timestamp with time zone)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$ select * from intern.mobilinnlogging_foresporsel((select auth.uid()), kode) $function$;

CREATE OR REPLACE FUNCTION public.mobilinnlogging_pa()
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$ select intern.mobilinnlogging_pa() $function$;

CREATE OR REPLACE FUNCTION public.mobilinnlogging_start(hemmelighet text, nokkel text)
 RETURNS TABLE(id uuid, kode text, utloper_kl timestamp with time zone)
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$ select * from intern.mobilinnlogging_start(hemmelighet, nokkel) $function$;

CREATE OR REPLACE FUNCTION public.mobilinnlogging_status(id uuid, hemmelighet text)
 RETURNS TABLE(status text, chiffer text)
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$ select * from intern.mobilinnlogging_status(id, hemmelighet) $function$;

CREATE OR REPLACE FUNCTION public.nanomeldinger_endringer(tilstand jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  e jsonb;
  s uuid;
  svar jsonb := '[]'::jsonb;
begin
  perform intern.krev_aktivt_medlemskap();
  if (select auth.uid()) is null then
    raise exception 'Samtalen finnes ikke, eller du har ikke tilgang til den.' using errcode = '42501';
  end if;
  if jsonb_typeof(coalesce(nanomeldinger_endringer.tilstand, 'null'::jsonb)) <> 'array'
    or jsonb_array_length(nanomeldinger_endringer.tilstand) > 4
  then
    raise exception 'Ugyldig tilstand.' using errcode = '22023';
  end if;
  for e in select x from jsonb_array_elements(nanomeldinger_endringer.tilstand) x loop
    if jsonb_typeof(e) <> 'object'
      or coalesce(e ->> 'samtale', '') !~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'
      or coalesce(e ->> 'etter', '0') !~ '^[0-9]{1,15}$'
      or coalesce(e ->> 'fra_nr', '0') !~ '^[0-9]{1,15}$'
    then
      raise exception 'Ugyldig tilstand.' using errcode = '22023';
    end if;
    s := (e ->> 'samtale')::uuid;
    if intern.kan_lese_nanosamtale(s, (select auth.uid())) then
      svar := svar || jsonb_build_array(intern.nanoendringer(s, (e ->> 'etter')::bigint, (e ->> 'fra_nr')::bigint));
    else
      svar := svar || jsonb_build_array(jsonb_build_object('samtale', s, 'tilgang', false));
    end if;
  end loop;
  return jsonb_build_object('samtaler', svar, 'tid', clock_timestamp());
end;
$function$;

CREATE OR REPLACE FUNCTION public.oppgave(oppgave uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select intern.krev_aktivt_medlemskap();
  select intern.krev_idevalg_admin();
  select jsonb_build_object(
      'id', o.id,
      'ide_id', i.id,
      'tittel', o.tittel,
      'kategori', i.kategori,
      'forfatter_id', i.forfatter_id,
      'status', o.status,
      'nummer', o.nummer,
      'endringslogg', o.endringslogg,
      'har_prompt', btrim(o.prompt) <> '',
      'prompt', o.prompt,
      'overfort_kl', o.overfort_kl,
      'endret_kl', o.endret_kl,
      'klar_kl', o.klar_kl,
      'tatt_kl', o.tatt_kl,
      'utfort_kl', o.utfort_kl,
      'merket_utfort', o.utfort_fra is not null
    )
  from public.oppgaver o
  join public.ideer i on i.id = o.ide_id
  where o.id = oppgave.oppgave and (select auth.uid()) is not null
$function$;

CREATE OR REPLACE FUNCTION public.oppgaveoversikt()
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select intern.krev_aktivt_medlemskap();
  select intern.krev_idevalg_admin();
  select coalesce(jsonb_agg(jsonb_build_object(
      'id', o.id,
      'ide_id', i.id,
      'tittel', o.tittel,
      'kategori', i.kategori,
      'forfatter_id', i.forfatter_id,
      'status', o.status,
      'nummer', o.nummer,
      'endringslogg', o.endringslogg,
      'har_prompt', btrim(o.prompt) <> '',
      'overfort_kl', o.overfort_kl,
      'endret_kl', o.endret_kl,
      'klar_kl', o.klar_kl,
      'tatt_kl', o.tatt_kl,
      'utfort_kl', o.utfort_kl,
      'merket_utfort', o.utfort_fra is not null
    ) order by o.overfort_kl desc, o.id), '[]'::jsonb)
  from public.oppgaver o
  join public.ideer i on i.id = o.ide_id
  where (select auth.uid()) is not null
$function$;

CREATE OR REPLACE FUNCTION public.opphev_blokkering(bruker uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  aktor uuid := intern.krev_direktemeldinger();
begin
  perform intern.las_egne_chatvalg(aktor);
  delete from public.direktemelding_blokkeringer b where b.blokkerer = aktor and b.blokkert = opphev_blokkering.bruker;
end;
$function$;

CREATE OR REPLACE FUNCTION public.opphev_verktoysperre(sperre uuid, grunn text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform intern.krev_systemarkitekt('Bare systemarkitektene kan oppheve en sperre.');
  update public.verktoysperrer s
  set opphevet_kl = greatest(now(), s.satt_kl), opphevet_av = (select auth.uid()), opphevet_grunn = btrim(opphev_verktoysperre.grunn)
  where s.id = opphev_verktoysperre.sperre and s.opphevet_kl is null;
  if not found then
    raise exception 'Sperren finnes ikke, eller er allerede opphevet.' using errcode = 'PT409';
  end if;
end;
$function$;

CREATE OR REPLACE FUNCTION public.opprett_diskusjon(side text, kategori uuid, tittel text, tekst jsonb, ny_kategori text DEFAULT NULL::text, ny_emoji text DEFAULT NULL::text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  valgt uuid := opprett_diskusjon.kategori;
  ny uuid;
begin
  perform intern.krev_innlogget();
  if intern.er_diskusjonsside(opprett_diskusjon.side) and not intern.kan_lese_diskusjonsside(opprett_diskusjon.side) then
    raise exception 'Du har ikke tilgang til diskusjonene på denne siden.' using errcode = '42501';
  end if;
  if opprett_diskusjon.ny_kategori is not null then
    valgt := public.opprett_diskusjonskategori(opprett_diskusjon.side, opprett_diskusjon.ny_kategori, coalesce(opprett_diskusjon.ny_emoji, ''));
  elsif valgt is null
    or not intern.er_diskusjonsside(opprett_diskusjon.side)
    or not intern.kategori_i_rom(valgt, opprett_diskusjon.side, intern.diskusjonsrom(opprett_diskusjon.side))
  then
    raise exception 'Velg en kategori på siden for tråden.' using errcode = '23503';
  end if;

  insert into public.diskusjoner (side, kategori_id, forfatter_id, tittel, tekst, posisjon)
  values (
    opprett_diskusjon.side,
    valgt,
    (select auth.uid()),
    btrim(opprett_diskusjon.tittel),
    opprett_diskusjon.tekst,
    coalesce((select max(d.posisjon) + 1 from public.diskusjoner d where d.kategori_id = valgt and d.arkivert_kl is null), 0)
  )
  returning id into ny;
  return ny;
end;
$function$;

CREATE OR REPLACE FUNCTION public.opprett_diskusjonskategori(side text, navn text, emoji text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  ny uuid;
begin
  perform intern.krev_innlogget();
  if intern.er_diskusjonsside(opprett_diskusjonskategori.side) and not intern.kan_lese_diskusjonsside(opprett_diskusjonskategori.side) then
    raise exception 'Du har ikke tilgang til diskusjonene på denne siden.' using errcode = '42501';
  end if;
  insert into public.diskusjonskategorier (side, navn, emoji, posisjon, opprettet_av)
  values (
    opprett_diskusjonskategori.side,
    btrim(opprett_diskusjonskategori.navn),
    btrim(opprett_diskusjonskategori.emoji),
    0,
    (select auth.uid())
  )
  returning id into ny;
  -- Sist i rommet; rommet er satt av utløseren.
  update public.diskusjonskategorier k
  set posisjon = coalesce((
    select max(a.posisjon) + 1 from public.diskusjonskategorier a
    where a.side = k.side and a.fagmiljo_id is not distinct from k.fagmiljo_id and a.id <> k.id
  ), 0)
  where k.id = ny;
  return ny;
end;
$function$;

CREATE OR REPLACE FUNCTION public.opprett_fagmiljo(navn text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  aktor uuid;
  rent text := btrim(regexp_replace(coalesce(opprett_fagmiljo.navn, ''), '\s+', ' ', 'g'));
  ny_nokkel text;
  ny public.fagmiljoer;
begin
  aktor := (intern.krev_systemarkitekt('Bare systemarkitektene kan opprette fagmiljøer.')).id;
  perform intern.las_tilgang(aktor, 'Fagmiljø opprettet i administrasjonen');

  ny_nokkel := btrim(regexp_replace(
    replace(replace(replace(lower(rent), 'æ', 'ae'), 'ø', 'o'), 'å', 'a'),
    '[^a-z0-9]+', '-', 'g'
  ), '-');
  if char_length(rent) < 2 or char_length(rent) > 120 or ny_nokkel = '' or char_length(ny_nokkel) > 60 then
    raise exception 'Navnet må ha mellom 2 og 120 tegn, med minst én bokstav eller ett tall.' using errcode = '22023';
  end if;
  if exists (select 1 from public.fagmiljoer f where f.nokkel = ny_nokkel or lower(f.navn) = lower(rent)) then
    raise exception 'Det finnes alt et fagmiljø med det navnet.' using errcode = '23505';
  end if;

  insert into public.fagmiljoer (nokkel, navn, standard, apent_for_medlemmer, opprettet_av)
  values (ny_nokkel, rent, false, false, aktor)
  returning * into ny;
  insert into public.medlemskap (bruker_id, fagmiljo_id, primaer, tildelt_av)
  values (aktor, ny.id, not exists (
    select 1 from public.medlemskap m where m.bruker_id = aktor and m.status = 'aktiv' and m.primaer
  ), aktor);
  insert into public.fagmiljoadministratorer (bruker_id, fagmiljo_id, tildelt_av) values (aktor, ny.id, aktor);

  return jsonb_build_object('id', ny.id, 'nokkel', ny.nokkel, 'navn', ny.navn);
end;
$function$;

CREATE OR REPLACE FUNCTION public.opprett_gruppe(navn text, beskrivelse text, fagmiljo uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  aktor uuid := (select auth.uid());
  avslag text := intern.gruppeopprettelsesavslag(aktor, opprett_gruppe.fagmiljo);
  ny uuid;
begin
  perform intern.krev_aktivt_medlemskap();
  perform set_config('ousfar.tilgangsgrunn', 'Gruppe opprettet', true);
  if avslag is not null then
    raise exception '%', avslag using errcode = '42501';
  end if;
  perform intern.krev_gyldig_gruppe(opprett_gruppe.navn, opprett_gruppe.beskrivelse);

  insert into public.grupper (navn, beskrivelse, art, fagmiljo_id, opprettet_av)
  values (
    btrim(coalesce(opprett_gruppe.navn, '')),
    btrim(coalesce(opprett_gruppe.beskrivelse, '')),
    case when opprett_gruppe.fagmiljo is null then 'tverrfaglig' else 'fagmiljo' end,
    opprett_gruppe.fagmiljo,
    aktor
  )
  returning id into ny;
  insert into public.gruppemedlemskap (gruppe_id, bruker_id, rolle, status, invitert_av, aktiv_fra)
  values (ny, aktor, 'ansvarlig', 'aktiv', aktor, now());
  return ny;
end;
$function$;

CREATE OR REPLACE FUNCTION public.opprett_gruppeoppgave(gruppe uuid, tittel text, beskrivelse jsonb DEFAULT NULL::jsonb, ansvarlig uuid DEFAULT NULL::uuid, prioritet text DEFAULT 'normal'::text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  g public.grupper := intern.las_gruppe_for_samhandling(opprett_gruppeoppgave.gruppe);
  o public.gruppeoppgaver;
begin
  perform intern.krev_styre_gruppeoppgaver(g.id);
  perform intern.krev_gyldig_gruppeoppgave(opprett_gruppeoppgave.tittel, opprett_gruppeoppgave.beskrivelse, opprett_gruppeoppgave.prioritet);
  if opprett_gruppeoppgave.ansvarlig is not null and not intern.kan_ha_gruppeoppgave(g.id, opprett_gruppeoppgave.ansvarlig) then
    raise exception 'Oppgaven kan bare gis til et aktivt medlem av gruppen.' using errcode = '22023';
  end if;
  insert into public.gruppeoppgaver (gruppe_id, tittel, beskrivelse, ansvarlig_id, prioritet, opprettet_av)
  values (g.id, btrim(opprett_gruppeoppgave.tittel), opprett_gruppeoppgave.beskrivelse,
    opprett_gruppeoppgave.ansvarlig, opprett_gruppeoppgave.prioritet, (select auth.uid()))
  returning * into o;
  perform intern.varsle_tildelt_gruppeoppgave(o);
  return o.id;
end;
$function$;

CREATE OR REPLACE FUNCTION public.opprett_stoffkategori(navn text, forelder uuid DEFAULT NULL::uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  bruker uuid := intern.krev_registerbruker();
  ny uuid;
begin
  perform intern.krev_kategoriforelder(opprett_stoffkategori.forelder);
  perform intern.krev_ledig_kategorinavn(opprett_stoffkategori.forelder, opprett_stoffkategori.navn);
  insert into public.stoffkategorier (forelder_id, navn, posisjon, opprettet_av)
  values (
    opprett_stoffkategori.forelder,
    btrim(opprett_stoffkategori.navn),
    coalesce((
      select max(k.posisjon) + 1 from public.stoffkategorier k
      where k.forelder_id is not distinct from opprett_stoffkategori.forelder and k.arkivert_kl is null
    ), 0),
    bruker
  )
  returning id into ny;
  return ny;
end;
$function$;

CREATE OR REPLACE FUNCTION public.opprett_utkast(objekttype objekttype, innhold jsonb)
 RETURNS objektstatus
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  return intern.opprett_objekt(objekttype, gen_random_uuid(), innhold);
end;
$function$;

CREATE OR REPLACE FUNCTION public.overfor_ide(ide uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  ny uuid;
begin
  perform intern.krev_idevalg_admin();
  if exists (select 1 from public.ideer i where i.id = overfor_ide.ide and i.gruppe_id is not null) then
    raise exception 'En idé i en gruppe gjøres om til en gruppeoppgave, ikke en planlagt oppgave.' using errcode = '42501';
  end if;
  perform intern.las_apen_ide(overfor_ide.ide);
  insert into public.oppgaver (ide_id, tittel, nummer, prompt)
  select i.id, i.tittel, nextval('intern.oppgavenummer'),
    -- Samme grense som oppgaver_prompt.
    left(coalesce(nullif(btrim(intern.riktekst_som_tekst(i.tekst), E' \t\r\n'), ''), i.tittel), 50000)
  from public.ideer i where i.id = overfor_ide.ide
  returning id into ny;
  return ny;
end;
$function$;

CREATE OR REPLACE FUNCTION public.personal_aktiviteter(fagmiljo uuid, fra date, til date)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  meg constant uuid := (select auth.uid());
  m personal.medarbeidere;
  omfang jsonb;
  alle boolean;
  ident uuid;
begin
  perform personal.krev_tilgang(personal_aktiviteter.fagmiljo, 'view');
  perform intern.krev_funksjon('personal-aktiviteter', personal_aktiviteter.fagmiljo);
  perform personal.krev_tidsrom(personal_aktiviteter.fra, personal_aktiviteter.til);
  select * into m from personal.medarbeidere x where x.id = personal.meg(personal_aktiviteter.fagmiljo, meg);
  if m.id is null then
    return '[]'::jsonb;
  end if;
  omfang := personal.omfang_json('fagmiljo', personal_aktiviteter.fagmiljo, null);
  -- Myndigheten fra omfanget alene (uten eierskap): den lokale administratoren.
  alle := (personal.aktivitetsmyndighet('fagmiljo', personal_aktiviteter.fagmiljo, null, null, meg)).administrere;
  ident := personal.aktivitetsident(personal_aktiviteter.fagmiljo, meg);
  return coalesce((
    with stillinger as (
      select s.fra, s.til, s.stilling_id
      from intern.stillingsperioder(array[m.bruker_id], personal_aktiviteter.fra - 31, personal_aktiviteter.til + 31) s
      where m.bruker_id is not null
      union all
      select date '2000-01-01', date '2099-12-31', m.syntetisk_stilling_id where m.bruker_id is null
    ),
    f as (
      select o.*
      from personal.aktivitetsforekomster(personal_aktiviteter.fagmiljo, personal_aktiviteter.fra, personal_aktiviteter.til) o
      where o.dato <= personal_aktiviteter.til and o.dato + (o.dager - 1) >= personal_aktiviteter.fra
    ),
    -- Dag for dag, som statusene (`personal.aktivitetsstatuser`): medarbeideren er med i kalenderen dagen
    -- (`personal.aktiv_paa`, også første arbeidsdag, #1067), og aktiviteten gjelder når den gjelder minst én av dagene.
    g as (
      select f.*, d.aktiv, d.gjelder_meg
      from f
      cross join lateral (
        select coalesce(bool_or(a.aktiv), false) as aktiv,
          coalesce(bool_or(a.aktiv and personal.angaar(f.malgruppe, m.id,
            (select st.stilling_id from stillinger st where a.dag between st.fra and st.til limit 1))), false) as gjelder_meg
        from (
          select (f.dato + n)::date as dag, personal.aktiv_paa(m, (f.dato + n)::date) as aktiv
          from generate_series(0, f.dager - 1) n
        ) a
      ) d
      where d.aktiv
    )
    select jsonb_agg(jsonb_build_object(
      'id', g.rot || ':' || g.opprinnelig,
      'dato', g.dato,
      'sluttdato', g.dato + (g.dager - 1),
      'fra', g.fra_min,
      'til', g.til_min,
      'tittel', g.tittel,
      'beskrivelse', g.beskrivelse,
      'kategori', personal.kategori_json(g.kategori_id),
      'gjentas', g.gjentas,
      'endret', g.endret,
      'omfang', omfang,
      'gjelder_meg', g.gjelder_meg
    ) || jsonb_strip_nulls(jsonb_build_object(
      'synlig', g.malgruppe -> 'synlig',
      'status', g.malgruppe -> 'status',
      'bortvalgt', case when g.gjelder_meg then personal.bortvalg(g.rot, g.opprinnelig, m.id) end
    )) || case when alle or g.eier = ident then jsonb_build_object('kan_endre', true, 'serie', g.serie_id, 'opprinnelig', g.opprinnelig,
           'revisjon', (select r.revisjon from personal.aktivitetsrotter r where r.rot = g.rot))
         else '{"kan_endre": false}'::jsonb end
      order by g.dato, g.fra_min nulls first, g.tittel, g.rot, g.opprinnelig)
    from g
    where g.gjelder_meg or g.malgruppe -> 'synlig' = 'true'::jsonb
  ), '[]'::jsonb);
end;
$function$;

CREATE OR REPLACE FUNCTION public.personal_aktivitetsendringer(fagmiljo uuid, sok jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  f constant uuid := personal_aktivitetsendringer.fagmiljo;
  meg constant uuid := (select auth.uid());
  r constant text := personal.krev_tilgang(f, 'createActivity');
  s constant jsonb := personal_aktivitetsendringer.sok;
  alle boolean;
  ident uuid;
  kl_fra timestamptz;
  kl_til timestamptz;
  grense integer;
  svar jsonb;
begin
  perform intern.krev_funksjon('personal-aktiviteter', f);
  if jsonb_typeof(s) is distinct from 'object'
     or exists (select 1 from jsonb_object_keys(s) k where k not in ('kl_fra', 'kl_til', 'grense')) then
    raise exception 'Søket har feil form.' using errcode = '22023';
  end if;
  begin
    kl_fra := (s ->> 'kl_fra')::timestamptz;
    kl_til := (s ->> 'kl_til')::timestamptz;
    grense := coalesce((s ->> 'grense')::integer, 200);
  exception when others then
    raise exception 'Søket har feil form.' using errcode = '22023';
  end;
  if kl_fra is null or kl_til is null or kl_til <= kl_fra or kl_til - kl_fra > interval '92 days' or grense not between 1 and 1000 then
    raise exception 'Søket må ha et tidsrom på høyst 92 døgn og en grense på 1–1000 føringer.' using errcode = '22023';
  end if;
  ident := personal.aktivitetsident(f, meg);
  alle := personal.kan(r, 'manageActivities');

  with i_tidsrommet as materialized (
    select l as foring, l.id, l.rot, l.tid
    from personal.aktivitetslogg l
    where l.fagmiljo_id = f and l.tid >= kl_fra and l.tid < kl_til
  ),
  -- Aktivitetene den innloggede leser loggen for, avgjort én gang per aktivitet.
  lesbare as materialized (
    select x.rot from (select distinct y.rot from i_tidsrommet y) x
    where alle or personal.leser_aktivitetshistorikk(f, x.rot, ident)
  ),
  synlige as materialized (
    select l.foring, l.id, l.rot, l.tid, row_number() over (order by l.tid desc, l.id desc) as nr
    from i_tidsrommet l
    where l.rot in (select b.rot from lesbare b)
      -- Andre enn den lokale administratoren ser bare endringene av delene de eide.
      and (alle or personal.egne_deler((l.foring).foer, ident) is distinct from personal.egne_deler((l.foring).etter, ident))
  ),
  -- Tidspunktet for føringen ved grensen: alt fra og med det er med.
  kutt as (select x.tid from synlige x where x.nr = grense),
  med as (select x.* from synlige x where x.tid >= coalesce((select k.tid from kutt k), kl_fra))
  select jsonb_build_object(
    'rader', coalesce((select jsonb_agg(personal.aktivitetsforing_json(m.foring, alle, ident) order by m.id) from med m), '[]'::jsonb),
    'revisjoner', coalesce((
      select jsonb_object_agg(y.rot, y.revisjon) from personal.aktivitetsrotter y where y.rot in (select m.rot from med m)
    ), '{}'::jsonb),
    'kl_fra', coalesce((select k.tid from kutt k), kl_fra),
    'kl_til', kl_til
  ) || coalesce((
    select jsonb_build_object('neste', k.tid) from kutt k where exists (select 1 from synlige x where x.tid < k.tid)
  ), '{}'::jsonb)
  into svar;
  return svar;
end;
$function$;

CREATE OR REPLACE FUNCTION public.personal_aktivitetslogg(fagmiljo uuid, rot uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  meg constant uuid := (select auth.uid());
  r constant text := personal.krev_tilgang(personal_aktivitetslogg.fagmiljo, 'createActivity');
  alle boolean;
  ident uuid;
begin
  perform intern.krev_funksjon('personal-aktiviteter', personal_aktivitetslogg.fagmiljo);
  ident := personal.aktivitetsident(personal_aktivitetslogg.fagmiljo, meg);
  alle := personal.kan(r, 'manageActivities');
  if not alle and not personal.leser_aktivitetshistorikk(personal_aktivitetslogg.fagmiljo, personal_aktivitetslogg.rot, ident) then
    raise exception 'Aktiviteten finnes ikke.' using errcode = 'P0002';
  end if;
  return coalesce((
    select jsonb_agg(personal.aktivitetsforing_json(l, alle, ident) order by l.id)
    from personal.aktivitetslogg l
    where l.fagmiljo_id = personal_aktivitetslogg.fagmiljo and l.rot = personal_aktivitetslogg.rot
      -- Andre enn den lokale administratoren ser bare endringene av delene de eide.
      and (alle or personal.egne_deler(l.foer, ident) is distinct from personal.egne_deler(l.etter, ident))
  ), '[]'::jsonb);
end;
$function$;

CREATE OR REPLACE FUNCTION public.personal_aktivitetsserier(fagmiljo uuid, fra date, til date)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  meg constant uuid := (select auth.uid());
  r constant text := personal.krev_tilgang(personal_aktivitetsserier.fagmiljo, 'createActivity');
  alle constant boolean := personal.kan(r, 'manageActivities');
  ident constant uuid := personal.aktivitetsident(personal_aktivitetsserier.fagmiljo, meg);
begin
  perform intern.krev_funksjon('personal-aktiviteter', personal_aktivitetsserier.fagmiljo);
  perform personal.krev_tidsrom(personal_aktivitetsserier.fra, personal_aktivitetsserier.til);
  return jsonb_build_object(
    'fra', personal_aktivitetsserier.fra,
    'til', personal_aktivitetsserier.til,
    'i_dag', personal.i_dag(personal_aktivitetsserier.fagmiljo),
    'kan', jsonb_build_object('administrere_alle', alle, 'overfore', personal.kan(r, 'transferActivity')),
    'kategorier', personal.kategorier_json(personal_aktivitetsserier.fagmiljo),
    'serier', coalesce((
      select jsonb_agg(personal.aktivitetsserie_for(s) order by s.start, s.rot, coalesce(s.gyldig_fra, s.start), s.id)
      from personal.aktivitetsserier s
      where s.omfang_type = 'fagmiljo' and s.fagmiljo_id = personal_aktivitetsserier.fagmiljo
        and (alle or personal.eierident(s.eier, s.eier_som) = ident)
        -- Datoene raden regner ut, eller en forekomst flyttet inn i tidsrommet, også til før ankeret.
        and ((s.start <= personal_aktivitetsserier.til
            and coalesce(s.slutt, case when s.regel is null then s.start + (s.dager - 1) end, date '2099-12-31') >= personal_aktivitetsserier.fra)
          or exists (
            select 1 from personal.aktivitetsunntak u
            where u.serie_id = s.id and u.art = 'endret' and u.ny_dato <= personal_aktivitetsserier.til
              and u.ny_dato + (u.dager - 1) >= personal_aktivitetsserier.fra
          ))
    ), '[]'::jsonb)
  );
end;
$function$;

CREATE OR REPLACE FUNCTION public.personal_angre_aktivitet(fagmiljo uuid, logg bigint)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  meg constant uuid := (select auth.uid());
  l personal.aktivitetslogg;
  naa jsonb;
  rader text[];
  r text;
  e jsonb;
  bf personal.aktivitetsbortvalgflytt;
  svar jsonb;
begin
  perform personal.krev_skrivetilgang(personal_angre_aktivitet.fagmiljo, 'createActivity');
  perform intern.krev_funksjon('personal-aktiviteter', personal_angre_aktivitet.fagmiljo);
  select * into l from personal.aktivitetslogg y where y.id = personal_angre_aktivitet.logg and y.fagmiljo_id = personal_angre_aktivitet.fagmiljo;
  if l.id is null then
    raise exception 'Endringen finnes ikke.' using errcode = 'P0002';
  end if;
  perform personal.las_rot(l.rot);
  naa := personal.rot_json(l.rot, false);
  rader := personal.ulike_aktivitetsrader(l.foer, l.etter);
  foreach r in array rader loop
    if personal.radinnhold(personal.rad_i(naa, r)) is distinct from personal.radinnhold(personal.rad_i(l.etter, r)) then
      raise exception 'Aktiviteten er endret siden. Den er hentet på nytt.' using errcode = 'PT409';
    end if;
    foreach e in array array_remove(array[personal.rad_i(naa, r), personal.rad_i(l.foer, r)], null) loop
      if (personal.aktivitetsmyndighet('fagmiljo', personal_angre_aktivitet.fagmiljo, null, personal.eierident_json(e), meg)).administrere is not true then
        raise exception 'En annen del av serien har en annen eier. Be den lokale administratoren om å endre den.' using errcode = '42501';
      end if;
    end loop;
  end loop;
  if l.dato is null then
    raise exception 'Endringen kan ikke angres.' using errcode = '22023';
  end if;
  perform personal.skriv_aktivitetsrader(personal_angre_aktivitet.fagmiljo, l.rot, l.foer, rader);
  -- Bortvalgene endringen flyttet med serien, flyttes tilbake (og frem igjen når angringen angres).
  select * into bf from personal.aktivitetsbortvalgflytt x where x.logg = l.id;
  if bf.logg is not null then
    perform personal.flytt_bortvalg(l.rot, bf.fra + bf.dager, -bf.dager);
  end if;
  begin
    svar := personal.logg_aktivitet(personal_angre_aktivitet.fagmiljo, l.rot, 'angret', l.omfang, l.dato, naa);
  exception when sqlstate '23514' or sqlstate '22023' then
    -- Andre deler av serien er endret siden på en måte som ikke går sammen med angringen.
    raise exception 'Aktiviteten er endret siden. Den er hentet på nytt.' using errcode = 'PT409';
  end;
  if bf.logg is not null then
    insert into personal.aktivitetsbortvalgflytt (logg, fra, dager) values ((svar ->> 'logg')::bigint, bf.fra + bf.dager, -bf.dager);
  end if;
  return svar;
end;
$function$;

CREATE OR REPLACE FUNCTION public.personal_avbryt_kladd(fagmiljo uuid, forventet_revisjon bigint)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  kladd personal.kladder;
begin
  perform personal.krev_skrivetilgang(personal_avbryt_kladd.fagmiljo, 'editCalendar');
  perform personal.las_oppsett(personal_avbryt_kladd.fagmiljo);
  perform personal.las_kladd(personal_avbryt_kladd.fagmiljo);
  select * into kladd from personal.kladder k where k.fagmiljo_id = personal_avbryt_kladd.fagmiljo;
  if kladd.id is null or kladd.revisjon is distinct from forventet_revisjon then
    raise exception 'Kladden er endret av en annen siden den ble hentet. Hent den på nytt.' using errcode = 'PT409';
  end if;
  delete from personal.kladder k where k.id = kladd.id;
  return personal.kladd_json(personal_avbryt_kladd.fagmiljo);
end;
$function$;

CREATE OR REPLACE FUNCTION public.personal_avklar_feriesak(fagmiljo uuid, sak uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  aktor constant uuid := (select auth.uid());
begin
  perform personal.krev_skrivetilgang(personal_avklar_feriesak.fagmiljo, 'view');
  perform personal.krev_ferieansvar(personal_avklar_feriesak.fagmiljo);
  update personal.feriesaker s
  set avklart_kl = now(), avklart_av = aktor, avklart_som = personal.meg(personal_avklar_feriesak.fagmiljo, aktor)
  where s.id = personal_avklar_feriesak.sak and s.fagmiljo_id = personal_avklar_feriesak.fagmiljo and s.avklart_kl is null;
  return found;
end;
$function$;

CREATE OR REPLACE FUNCTION public.personal_avsla_vaktforesporsel(fagmiljo uuid, foresporsel uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  meg uuid;
  f personal.vaktforesporsler;
begin
  perform intern.krev_funksjon('personal-vaktforesporsler', personal_avsla_vaktforesporsel.fagmiljo);
  perform personal.krev_skrivetilgang(personal_avsla_vaktforesporsel.fagmiljo, 'view');
  meg := personal.meg(personal_avsla_vaktforesporsel.fagmiljo, (select auth.uid()));
  f := personal.krev_mottaker(personal_avsla_vaktforesporsel.fagmiljo, personal_avsla_vaktforesporsel.foresporsel, meg);
  update personal.vaktforesporsel_mottakere m set avsluttet = 'avslatt' where m.foresporsel_id = f.id and m.medarbeider_id = meg;
  perform personal.vaktforesporsel_glem(f, meg);
  perform personal.ring_foresporsler(f.fagmiljo_id, array[meg]);
  if f.art = 'bytte' then
    perform personal.avslutt_vaktforesporsel(f.id, 'avslatt');
  else
    update personal.vaktforesporsler x set vurderes_kl = now() where x.id = f.id;
  end if;
  return jsonb_build_object('id', f.id, 'tilstand', 'avslatt');
end;
$function$;

CREATE OR REPLACE FUNCTION public.personal_avslutt_kalenderabonnement(fagmiljo uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  antall integer;
begin
  perform personal.krev_skrivetilgang(personal_avslutt_kalenderabonnement.fagmiljo, 'view');
  delete from personal.kalenderabonnementer a
  where a.fagmiljo_id = personal_avslutt_kalenderabonnement.fagmiljo and a.bruker_id = (select auth.uid());
  get diagnostics antall = row_count;
  return jsonb_build_object('avsluttet', antall > 0);
end;
$function$;

CREATE OR REPLACE FUNCTION public.personal_bekreft_ferie(fagmiljo uuid, bekreftelse uuid, vurderinger jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  aktor constant uuid := (select auth.uid());
  innst jsonb;
  tidligere personal.feriebekreftelser;
  x jsonb;
  v personal.ferievurderinger;
  vs personal.ferievurderinger[] := '{}';
  del jsonb;
  dfra date;
  dtil date;
  status_i_art text;
  i_dag date;
  datoer date[];
  alle_datoer date[] := '{}';
  endringer jsonb := '[]';
  planer jsonb := '[]';
  pl jsonb;
  vid uuid;
  vedtak uuid[] := '{}';
  godkjent integer := 0;
  avvist integer := 0;
  resultat jsonb;
begin
  perform personal.krev_skrivetilgang(personal_bekreft_ferie.fagmiljo, 'view');
  perform personal.krev_ferieansvar(personal_bekreft_ferie.fagmiljo);
  if personal_bekreft_ferie.bekreftelse is null then
    raise exception 'Bekreftelsen mangler.' using errcode = '22023';
  end if;
  if jsonb_typeof(personal_bekreft_ferie.vurderinger) is distinct from 'array'
     or jsonb_array_length(personal_bekreft_ferie.vurderinger) not between 1 and 500
     or exists (
       select 1 from jsonb_array_elements(personal_bekreft_ferie.vurderinger) y
       where jsonb_typeof(y) is distinct from 'object' or jsonb_typeof(y -> 'id') is distinct from 'string'
         or (y ->> 'id') !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
         or not personal.er_heltall(y -> 'revisjon')
     ) then
    raise exception 'Vurderingene må være en liste med 1–500 vurderinger med ID og revisjon.' using errcode = '22023';
  end if;
  if (select count(distinct y ->> 'id') from jsonb_array_elements(personal_bekreft_ferie.vurderinger) y)
     <> jsonb_array_length(personal_bekreft_ferie.vurderinger) then
    raise exception 'Samme vurdering er med flere ganger.' using errcode = '22023';
  end if;

  -- Et nytt forsøk med den samme bekreftelsen gir det første svaret.
  perform pg_advisory_xact_lock(hashtextextended('personal.feriebekreftelse:' || personal_bekreft_ferie.bekreftelse::text, 0));
  select * into tidligere from personal.feriebekreftelser b where b.id = personal_bekreft_ferie.bekreftelse;
  if found then
    if tidligere.fagmiljo_id <> personal_bekreft_ferie.fagmiljo or tidligere.aktor is distinct from aktor then
      raise exception 'Bekreftelsen er brukt før.' using errcode = '22023';
    end if;
    return tidligere.svar;
  end if;

  innst := personal.ferieoppsett(personal_bekreft_ferie.fagmiljo);
  if innst is null then
    raise exception 'Fagmiljøet har ikke ferieplanlegging i oppsettet.' using errcode = '22023';
  end if;
  -- Endringene fra fanen lager ingen oppfølgingssak (utløseren under).
  perform set_config('personal.ferievedtak', 'ja', true);

  -- Låsene i samme rekkefølge som en endring i kalenderen (oppsettet, datoene, så ønskene, i
  -- `personal.ferie_etter_dagendring`), så de aldri venter på hverandre i ring. Datoene er
  -- vurderingenes, som aldri endrer endene sine; en vurdering som er borte eller endret, stoppes under.
  select coalesce(array_agg(distinct g::date order by g::date), '{}') into alle_datoer
  from jsonb_array_elements(personal_bekreft_ferie.vurderinger) y
  join personal.ferievurderinger r on r.id = (y ->> 'id')::uuid and r.fagmiljo_id = personal_bekreft_ferie.fagmiljo
  cross join generate_series(r.fra, r.til, interval '1 day') g;
  perform personal.las_oppsett(personal_bekreft_ferie.fagmiljo);
  perform personal.las_dag(personal_bekreft_ferie.fagmiljo, d) from unnest(alle_datoer) d;
  -- Medarbeiderne i fast rekkefølge, så to bekreftelser ikke venter på hverandre.
  perform personal.las_ferieonsker(m.id)
  from (
    select distinct r.medarbeider_id as id
    from jsonb_array_elements(personal_bekreft_ferie.vurderinger) y
    join personal.ferievurderinger r on r.id = (y ->> 'id')::uuid
    order by 1
  ) m;

  for x in select y from jsonb_array_elements(personal_bekreft_ferie.vurderinger) y order by y ->> 'id' loop
    select * into v from personal.ferievurderinger r
    where r.id = (x ->> 'id')::uuid and r.fagmiljo_id = personal_bekreft_ferie.fagmiljo
    for update;
    if not found or v.revisjon <> (x ->> 'revisjon')::integer or not exists (
      select 1 from personal.ferieonsker(personal_bekreft_ferie.fagmiljo, v.medarbeider_id) w
      where w.art = v.art and w.fra = v.fra and w.til = v.til and w.datoer = v.datoer
    ) then
      raise exception 'Vurderingene er endret siden de ble hentet. Hent dem på nytt og bekreft igjen.' using errcode = 'PT409';
    end if;
    vs := vs || v;
  end loop;

  -- Planen per del: hvilke registreringer som endres, og datoene vedtaket gjelder. Bare fra i dag:
  -- passerte dager i et ønske som har begynt, står som de ble.
  i_dag := personal.i_dag(personal_bekreft_ferie.fagmiljo);
  foreach v in array vs loop
    status_i_art := personal.ferie_artstatus(innst, v.art);
    for del in select d from jsonb_array_elements(v.deler) d loop
      continue when del ->> 'vurdering' is null;
      dfra := (del ->> 'fra')::date;
      dtil := (del ->> 'til')::date;
      datoer := array(
        select o.dato from personal.oppforinger o
        where o.medarbeider_id = v.medarbeider_id and o.status_id = status_i_art and o.dato between greatest(dfra, i_dag) and dtil
          and not exists (select 1 from personal.feriegodkjenninger g where g.medarbeider_id = o.medarbeider_id and g.dato = o.dato)
        order by o.dato);
      continue when cardinality(datoer) = 0;
      planer := planer || jsonb_build_array(jsonb_build_object(
        'vurdering', v.id, 'medarbeider', v.medarbeider_id, 'art', v.art, 'beslutning', case del ->> 'vurdering' when 'godkjenn' then 'godkjent' else 'avvist' end,
        'fra', datoer[1], 'til', datoer[cardinality(datoer)], 'datoer', to_jsonb(datoer)));
      -- Et ønske som godkjennes, får feriestatusen; det som avvises, fjernes. Det medarbeideren har lagt inn selv
      -- (ferie eller en annen status leder godkjenner, #1236) og som godkjennes, står.
      if not (v.art <> 'onske' and del ->> 'vurdering' = 'godkjenn') then
        endringer := endringer || coalesce((
          select jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
              'medarbeider', o.medarbeider_id, 'dato', o.dato, 'oppforing', o.id, 'revisjon', o.revisjon,
              'status', case del ->> 'vurdering' when 'godkjenn' then innst ->> 'vacationStatus' end,
              'tid', case when del ->> 'vurdering' = 'godkjenn' and o.fra_min is not null then jsonb_build_object('start', o.fra_min, 'end', o.til_min) end,
              'merknad', case when del ->> 'vurdering' = 'godkjenn' then o.merknad end,
              'laast', case when del ->> 'vurdering' = 'godkjenn' then o.laast end)) || jsonb_build_object('status',
                case del ->> 'vurdering' when 'godkjenn' then to_jsonb(innst ->> 'vacationStatus') else 'null'::jsonb end,
                'revisjon', o.revisjon)
            order by o.dato)
          from personal.oppforinger o
          where o.medarbeider_id = v.medarbeider_id and o.status_id = status_i_art and o.dato = any (datoer)
        ), '[]'::jsonb);
      end if;
    end loop;
  end loop;

  -- Godkjenningene først; så avvisningene, som loggen merker (`ferieavslag`) og som gir tilbake det de erstattet.
  perform personal.skriv_kalender_internt(personal_bekreft_ferie.fagmiljo, (
    select coalesce(jsonb_agg(e order by n), '[]'::jsonb) from jsonb_array_elements(endringer) with ordinality y (e, n) where e -> 'status' <> 'null'::jsonb));
  perform personal.ferie_avvis(personal_bekreft_ferie.fagmiljo, (
    select coalesce(jsonb_agg(e order by n), '[]'::jsonb) from jsonb_array_elements(endringer) with ordinality y (e, n) where e -> 'status' = 'null'::jsonb));

  insert into personal.feriebekreftelser (id, fagmiljo_id, aktor, svar)
  values (personal_bekreft_ferie.bekreftelse, personal_bekreft_ferie.fagmiljo, aktor, '{}');

  for pl in select y from jsonb_array_elements(planer) y loop
    vid := personal.ferie_vedta(personal_bekreft_ferie.fagmiljo, (pl ->> 'medarbeider')::uuid, pl ->> 'art', pl ->> 'beslutning',
      array(select d::date from jsonb_array_elements_text(pl -> 'datoer') d), personal_bekreft_ferie.bekreftelse, null);
    vedtak := vedtak || vid;
    if pl ->> 'beslutning' = 'godkjent' then
      godkjent := godkjent + 1;
    else
      avvist := avvist + 1;
    end if;
  end loop;

  delete from personal.ferievurderinger r where r.id = any (array(select (y ->> 'id')::uuid from jsonb_array_elements(personal_bekreft_ferie.vurderinger) y));

  resultat := jsonb_build_object('godkjent', godkjent, 'avvist', avvist, 'vedtak', to_jsonb(vedtak));
  update personal.feriebekreftelser b set svar = resultat where b.id = personal_bekreft_ferie.bekreftelse;
  return resultat;
end;
$function$;

CREATE OR REPLACE FUNCTION public.personal_endre_aktivitet(fagmiljo uuid, serie uuid, revisjon integer, omfang text, dato date, aktivitet jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  i_dag date;
  s personal.aktivitetsserier;
  vist personal.aktivitetsserier;
  ny personal.aktivitetsserier;
  m personal.aktivitetsserier;
  n personal.aktivitetsserier;
  seg personal.aktivitetsserier;
  senere personal.aktivitetsserier[];
  felt text[];
  slutt date;
  foer jsonb;
  d date;
  o date;
  fra date;
  start constant date := (personal_endre_aktivitet.aktivitet ->> 'start')::date;
  gammel text;
  -- Dagene serien flyttes, når den får en ny dato: bortvalgene av enkeltforekomster følger med (#1106).
  flytt integer := 0;
  svar jsonb;
begin
  perform personal.krev_skrivetilgang(personal_endre_aktivitet.fagmiljo, 'createActivity');
  perform intern.krev_funksjon('personal-aktiviteter', personal_endre_aktivitet.fagmiljo);
  perform personal.krev_endringsomfang(personal_endre_aktivitet.omfang);
  s := personal.las_aktivitet(personal_endre_aktivitet.fagmiljo, personal_endre_aktivitet.serie, personal_endre_aktivitet.revisjon);
  i_dag := personal.i_dag(personal_endre_aktivitet.fagmiljo);
  gammel := (select k.nokkel from personal.aktivitetskategorier k where k.id = s.kategori_id);
  foer := personal.rot_json(s.rot, false);

  if s.regel is null then
    if personal_endre_aktivitet.omfang <> 'hele' and personal_endre_aktivitet.omfang <> 'bare_denne' then
      raise exception 'En enkelt aktivitet endres i sin helhet.' using errcode = '22023';
    end if;
    perform personal.krev_gyldig_aktivitet(personal_endre_aktivitet.fagmiljo, personal_endre_aktivitet.aktivitet, null, gammel);
    n := personal.med_aktivitet(s, personal_endre_aktivitet.fagmiljo, personal_endre_aktivitet.aktivitet);
    n.regel := case when s.opprinnelig is null then n.regel end;
    n := personal.lagre_aktivitet(n);
    d := least(s.start, n.start);

  elsif personal_endre_aktivitet.omfang = 'bare_denne' then
    d := personal.effektiv_dato(s, personal_endre_aktivitet.dato);
    if d is null then
      raise exception 'Forekomsten finnes ikke i serien.' using errcode = '22023';
    end if;
    perform personal.krev_gyldig_aktivitet(personal_endre_aktivitet.fagmiljo, personal_endre_aktivitet.aktivitet - 'regel', null, gammel);
    n := personal.med_aktivitet(s, personal_endre_aktivitet.fagmiljo, personal_endre_aktivitet.aktivitet);
    insert into personal.aktivitetsunntak as u (serie_id, dato, art, ny_dato, dager, fra_min, til_min, kategori_id, tittel, beskrivelse, malgruppe)
    values (s.id, personal_endre_aktivitet.dato, 'endret', n.start, n.dager, n.fra_min, n.til_min, n.kategori_id, n.tittel, n.beskrivelse, n.malgruppe)
    on conflict on constraint aktivitetsunntak_pkey do update
    set art = excluded.art, ny_dato = excluded.ny_dato, dager = excluded.dager, fra_min = excluded.fra_min, til_min = excluded.til_min,
      kategori_id = excluded.kategori_id, tittel = excluded.tittel, beskrivelse = excluded.beskrivelse, malgruppe = excluded.malgruppe;
    d := least(d, n.start);

  else
    -- Forekomsten som ble åpnet, slik den ble vist, og omfanget etter datoen
    -- den faktisk har («denne og alle fremtidige») eller fra i dag («hele»).
    o := coalesce(personal_endre_aktivitet.dato, personal.forste_aktivitetsdato(s, i_dag));
    vist := personal.forekomst(s, o);
    if vist.id is null then
      raise exception 'Forekomsten finnes ikke i serien.' using errcode = '22023';
    end if;
    if personal_endre_aktivitet.omfang = 'hele' and vist.start < i_dag then
      raise exception 'Hele serien endres fra i dag. Velg «Denne og alle fremtidige» for en tidligere dato.' using errcode = '22023';
    end if;
    perform personal.krev_gyldig_aktivitet(personal_endre_aktivitet.fagmiljo, personal_endre_aktivitet.aktivitet, null, gammel);
    fra := case when personal_endre_aktivitet.omfang = 'fremtidige' then vist.start else i_dag end;
    ny := personal.med_aktivitet(s, personal_endre_aktivitet.fagmiljo, personal_endre_aktivitet.aktivitet);
    felt := personal.endrede_felt(vist, ny);
    m := personal.segment_fra(s, fra);
    d := least(fra, start);
    if ny.regel is not distinct from s.regel and start = vist.start then
      -- Bare det som er endret: hver del fra datoen beholder sin regel, sitt
      -- anker og sin eier, og forekomstene som er flyttet eller står for seg
      -- selv, sin dato.
      if m.id is not null and cardinality(felt) > 0 then
        senere := array(select personal.senere_segmenter(m));
        n := personal.del_aktivitet(m, fra);
        perform personal.lagre_aktivitet(personal.med_felt(n, ny, felt));
        foreach seg in array senere loop
          perform personal.lagre_aktivitet(personal.med_felt(seg, ny, felt));
        end loop;
      end if;
      perform personal.endre_forekomster(s, fra, ny, felt);
    else
      if m.id is null then
        raise exception 'Serien har ingen forekomster å gi en ny gjentakelse eller dato. Lag en ny aktivitet.' using errcode = '22023';
      end if;
      senere := array(select personal.senere_segmenter(m));
      -- Eieridentiteten, ikke bare kontoen: den samme kontoen med og uten en medarbeider fra «Vis som» er to eiere.
      if exists (select 1 from unnest(senere) z where personal.eierident(z.eier, z.eier_som) is distinct from personal.eierident(m.eier, m.eier_som)) then
        raise exception 'Gjentakelsen og datoen kan ikke endres over et bytte av eier. Endre teksten og tiden, eller endre fra datoen den nye eieren begynner.' using errcode = '22023';
      end if;
      -- Forekomsten som ble åpnet, erstattes av den nye serien: står den i
      -- delen før (flyttet over datoen), slettes den; ellers følger den den
      -- nye regelen.
      if o < fra then
        update personal.aktivitetsunntak x
        set art = 'slettet', ny_dato = null, dager = null, fra_min = null, til_min = null, kategori_id = null, tittel = null, beskrivelse = null, malgruppe = null
        where x.serie_id = s.id and x.dato = o and x.art = 'endret';
      else
        delete from personal.aktivitetsunntak x where x.serie_id = s.id and x.dato = o and x.art = 'endret';
      end if;
      -- En forekomst flyttet fra datoen eller senere til før den står for seg selv.
      perform personal.los_forekomst(f.serie, f.dato, (f.serie).eier) from personal.flyttet_over(s, fra) f where not f.etter;
      n := personal.del_aktivitet((select x from personal.aktivitetsserier x where x.id = m.id), fra);
      -- Den nye delen begynner ikke før delen den erstatter, og «hele serien» ikke før i dag.
      if start < greatest(n.gyldig_fra, case when personal_endre_aktivitet.omfang = 'hele' then i_dag end) then
        raise exception 'Datoen må være fra og med %.', to_char(greatest(n.gyldig_fra, case when personal_endre_aktivitet.omfang = 'hele' then i_dag end), 'DD.MM.YYYY') using errcode = '22023';
      end if;
      -- De senere delene går inn i den nye (samme eier); unntakene som
      -- fortsatt er forekomster, og identitetene som er brukt, står. Slutten
      -- roten har fått (en sletting fra en dato), står.
      slutt := coalesce((select z.slutt from unnest(senere) z order by coalesce(z.gyldig_fra, z.start) desc limit 1), case when cardinality(senere) = 0 then n.slutt end);
      n := personal.med_aktivitet(n, personal_endre_aktivitet.fagmiljo, personal_endre_aktivitet.aktivitet);
      n.gyldig_fra := null;
      n.slutt := case when n.regel is not null then slutt end;
      if n.slutt < n.start then
        raise exception 'Datoen er etter seriens slutt (%).', to_char(n.slutt, 'DD.MM.YYYY') using errcode = '22023';
      end if;
      n := personal.lagre_aktivitet(n);
      update personal.aktivitetsunntak u set serie_id = n.id
      where u.serie_id = any (array(select z.id from unnest(senere) z))
        and (u.art = 'utlost' or (n.regel is not null and personal.er_aktivitetsdato(n, u.dato)));
      delete from personal.aktivitetsserier z where z.id = any (array(select w.id from unnest(senere) w));
      perform personal.endre_forekomster(n, fra, ny, felt);
      flytt := start - vist.start;
      perform personal.flytt_bortvalg(s.rot, fra, flytt);
    end if;
  end if;

  svar := personal.logg_aktivitet(personal_endre_aktivitet.fagmiljo, s.rot, 'endret', personal_endre_aktivitet.omfang, d, foer);
  if flytt <> 0 then
    insert into personal.aktivitetsbortvalgflytt (logg, fra, dager) values ((svar ->> 'logg')::bigint, fra, flytt);
  end if;
  return svar;
end;
$function$;

CREATE OR REPLACE FUNCTION public.personal_endre_kalender(fagmiljo uuid, endringer jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  r constant text := personal.krev_skrivetilgang(personal_endre_kalender.fagmiljo, 'editOwnStatus');
  egne constant boolean := not personal.kan(r, 'editCalendar');
  meg uuid;
  i_dag date;
  e jsonb;
  nr integer;
  m personal.medarbeidere;
  dag date;
  gammel personal.oppforinger;
  sperre text;
  k uuid;
  -- Cellene der det andre ser (status, tid, merknad eller lås), endres; et fritak alene endrer aldri kladden (K-TIL-7).
  endret jsonb := '[]';
  -- Cellene normaliseringen av periodene endret i tillegg (#860 A).
  ekstra jsonb := '[]';
  p record;
  ider uuid[];
  -- Kladdcellene har sett noe nytt (#1108): kladden får ny revisjon, så de som har den åpen, henter den.
  kladd_endret boolean := false;
begin
  if jsonb_typeof(endringer) is distinct from 'array' or jsonb_array_length(endringer) not between 1 and 500 then
    raise exception 'Endringene må være en liste med 1–500 endringer.' using errcode = '22023';
  end if;
  for e, nr in select x, n from jsonb_array_elements(endringer) with ordinality y (x, n) loop
    if not personal.endringsform(e) then
      raise exception 'Endring % har feil form.', nr using errcode = '22023', detail = jsonb_build_object('endring', nr)::text;
    end if;
  end loop;
  perform personal.krev_ulike_endringer(endringer);

  perform personal.las_oppsett(personal_endre_kalender.fagmiljo);
  perform personal.las_dag(personal_endre_kalender.fagmiljo, s.d)
  from (select distinct (x ->> 'dato')::date as d from jsonb_array_elements(endringer) x order by 1) s;
  if egne then
    meg := personal.meg(personal_endre_kalender.fagmiljo, (select auth.uid()));
    i_dag := personal.i_dag(personal_endre_kalender.fagmiljo);
  end if;

  for e, nr in select x, n from jsonb_array_elements(endringer) with ordinality y (x, n) loop
    select * into m from personal.medarbeidere x
    where x.id = (e ->> 'medarbeider')::uuid and x.fagmiljo_id = personal_endre_kalender.fagmiljo;
    if not found then
      raise exception 'Ukjent medarbeider.' using errcode = '22023', detail = jsonb_build_object('endring', nr)::text;
    end if;
    dag := (e ->> 'dato')::date;
    perform 1 from personal.oppforinger o where o.medarbeider_id = m.id and o.dato = dag for update;
    -- Celleformen fra en eldre versjon av appen ser bare én status; med flere
    -- samme dag (#1028) må kalenderen hentes på nytt.
    if not e ? 'oppforing' and (select count(*) from personal.oppforinger o where o.medarbeider_id = m.id and o.dato = dag) > 1 then
      raise exception 'Dagen har flere statuser. Last inn siden på nytt for å endre dem.'
        using errcode = 'PT409', detail = jsonb_build_object('endring', nr)::text;
    end if;
    gammel := personal.endringens_rad(m.id, dag, e);
    if (gammel.id is null) <> (coalesce(jsonb_typeof(e -> 'revisjon'), 'null') = 'null')
       or (gammel.id is not null and gammel.revisjon <> (e ->> 'revisjon')::bigint) then
      raise exception 'Kalenderen er endret av en annen siden den ble hentet. Hent den på nytt.'
        using errcode = 'PT409', detail = jsonb_build_object('endring', nr)::text;
    end if;
    if e ? 'laast' and egne then
      raise exception 'Bare vaktplanansvarlige kan låse en registrering.'
        using errcode = '42501', detail = jsonb_build_object('endring', nr, 'medarbeider', m.id, 'dato', dag)::text;
    end if;
    if (e ? 'fritak' or e ? 'fritak_revisjon') and not personal.kan(r, 'manageExemption') then
      raise exception 'Bare lokal administrator kan gi vaktfritak.'
        using errcode = '42501', detail = jsonb_build_object('endring', nr, 'medarbeider', m.id, 'dato', dag)::text;
    end if;
    if e ? 'fritak_revisjon' and gammel.id is null then
      raise exception 'Endring % har feil form.', nr using errcode = '22023', detail = jsonb_build_object('endring', nr)::text;
    end if;
    if (e ? 'fritak_revisjon' or (e ? 'fritak' and gammel.status_id = (e ->> 'status')))
       and gammel.fritak_revisjon is distinct from (e ->> 'fritak_revisjon')::bigint then
      raise exception 'Kalenderen er endret av en annen siden den ble hentet. Hent den på nytt.'
        using errcode = 'PT409', detail = jsonb_build_object('endring', nr)::text;
    end if;
    if e ? 'fritak' then
      if (e -> 'fritak')::boolean
         and (personal.statusdef(personal.regler_for(m.fagmiljo_id, dag), e ->> 'status') ->> 'dutyExemption') is distinct from 'administrative' then
        raise exception 'Statusen kan ikke ha administrativt vaktfritak.'
          using errcode = '22023', detail = jsonb_build_object('endring', nr, 'medarbeider', m.id, 'dato', dag)::text;
      end if;
    end if;
    if egne then
      sperre := personal.egen_sperre(m, dag, gammel, e, meg, i_dag);
      if sperre is not null then
        raise exception '%', sperre using errcode = '42501', detail = jsonb_build_object('endring', nr, 'medarbeider', m.id, 'dato', dag)::text;
      end if;
    end if;
    if gammel.id is null
       or gammel.status_id is distinct from e ->> 'status'
       or gammel.fra_min is distinct from (e -> 'tid' ->> 'start')::smallint
       or gammel.til_min is distinct from (e -> 'tid' ->> 'end')::smallint
       or gammel.merknad is distinct from personal.merknad(e ->> 'merknad')
       or (e ? 'laast' and (e ->> 'laast')::boolean is distinct from gammel.laast) then
      endret := endret || jsonb_build_array(jsonb_build_object('medarbeider', m.id, 'dato', dag));
    end if;
  end loop;

  -- Kladdcellene i de cellene som endres for andre enn fritaket, kan gå ut av kladden (under). Datoene er
  -- låst, så ingen andre legger til eller fjerner kladdceller der imens; kladden låses
  -- før radene og dørklokkene (låserekkefølgen øverst).
  if not egne then
    select c.kladd_id into k from personal.kladdceller c
    join jsonb_array_elements(endret) x on c.medarbeider_id = (x ->> 'medarbeider')::uuid and c.dato = (x ->> 'dato')::date
    where c.fagmiljo_id = personal_endre_kalender.fagmiljo
    limit 1;
    if k is not null then
      perform personal.las_kladd(personal_endre_kalender.fagmiljo);
    end if;
  end if;

  ider := personal.skriv_kalender_rader(personal_endre_kalender.fagmiljo, endringer);

  if k is not null then
    -- Planleggerne ser kladden: statusene endringen la i cellene, har kladdcellene der sett (#1108), så de
    -- gir ikke konflikt etter `personal.i_konflikt`.
    update personal.kladdceller c set sett = personal.sett_med(c.sett, n.statuser)
    from (
      select (x ->> 'medarbeider')::uuid as medarbeider, (x ->> 'dato')::date as dato,
        jsonb_agg(distinct y ->> 'status') as statuser
      from jsonb_array_elements(endret) x
      join jsonb_array_elements(endringer) y
        on (y ->> 'medarbeider')::uuid = (x ->> 'medarbeider')::uuid and (y ->> 'dato')::date = (x ->> 'dato')::date
      where y ->> 'status' is not null
      group by 1, 2
    ) n
    where c.kladd_id = k and c.medarbeider_id = n.medarbeider and c.dato = n.dato
      and not c.sett @> n.statuser;
    kladd_endret := found;
    -- Det som går ut, er kladdcellene som ikke lenger kan legges over cellen (#1028): det de erstatter, er
    -- endret, eller det nye kan ikke stå sammen med kladdens status. Med én status per dag er det alle.
    delete from personal.kladdceller c using jsonb_array_elements(endret) x
    where c.kladd_id = k and c.medarbeider_id = (x ->> 'medarbeider')::uuid and c.dato = (x ->> 'dato')::date
      and personal.i_konflikt(c);
    if found or kladd_endret then
      perform personal.etter_kladdendring(k);
    end if;
  end if;

  -- Periodene rundt cellene normaliseres i den samme transaksjonen (#860 A):
  -- like statuser ved siden av hverandre blir én periode, og en dag som er
  -- endret i en periode, får sin egen del.
  for p in
    select (x ->> 'medarbeider')::uuid as medarbeider, min((x ->> 'dato')::date) as fra, max((x ->> 'dato')::date) as til
    from jsonb_array_elements(endringer) x
    group by 1
    order by 1
  loop
    ekstra := ekstra || coalesce((
      select jsonb_agg(jsonb_build_object('medarbeider', p.medarbeider, 'dato', d.d::date) order by d.d)
      from jsonb_array_elements_text(personal.normaliser_perioder_kjerne(personal_endre_kalender.fagmiljo, p.medarbeider, p.fra, p.til) -> 'datoer') d (d)
      where not exists (select 1 from jsonb_array_elements(endringer) x
                        where (x ->> 'medarbeider')::uuid = p.medarbeider and (x ->> 'dato')::date = d.d::date)
    ), '[]'::jsonb);
  end loop;

  -- Hver endring med cellen etterpå: `oppforing` er registreringen endringen
  -- ga (i celleformen dagens hovedstatus), `alle` alle registreringene den dagen
  -- i visningsrekkefølgen (#1028).
  return jsonb_build_object('oppforinger', (
    select jsonb_agg(jsonb_build_object(
      'medarbeider', (x ->> 'medarbeider')::uuid,
      'dato', (x ->> 'dato')::date,
      'oppforing', (
        select personal.oppforing_json(o, personal.kan(r, 'manageExemption')) from personal.oppforinger o
        where case when x ? 'oppforing' then o.id = ider[n]
          else o.id = (personal.hovedoppforing((x ->> 'medarbeider')::uuid, (x ->> 'dato')::date)).id end
      ),
      'alle', personal.cellens_oppforinger((x ->> 'medarbeider')::uuid, (x ->> 'dato')::date, personal.kan(r, 'manageExemption'))
    ) order by n)
    from jsonb_array_elements(endringer || ekstra) with ordinality y (x, n)
  ));
end;
$function$;

CREATE OR REPLACE FUNCTION public.personal_endre_kalender_med_kladd(fagmiljo uuid, endringer jsonb, kladd_ut jsonb, kladd_inn jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  f constant uuid := personal_endre_kalender_med_kladd.fagmiljo;
  i_dag date;
  kladd personal.kladder;
  e jsonb;
  nr integer;
  inn jsonb;
  svar jsonb;
  -- Cellene der det andre ser, endres; bare der kan kladdceller tas ut.
  synlig jsonb;
  -- Kladdcellene i de cellene som står (#1028).
  blir uuid[];
begin
  perform personal.krev_skrivetilgang(f, 'editCalendar');
  if jsonb_typeof(endringer) is distinct from 'array' or jsonb_array_length(endringer) not between 1 and 500 then
    raise exception 'Endringene må være en liste med 1–500 endringer.' using errcode = '22023';
  end if;
  for e, nr in select x, n from jsonb_array_elements(endringer) with ordinality y (x, n) loop
    if not personal.endringsform(e) then
      raise exception 'Endring % har feil form.', nr using errcode = '22023', detail = jsonb_build_object('endring', nr)::text;
    end if;
  end loop;
  if jsonb_typeof(kladd_ut) is distinct from 'array' or jsonb_typeof(kladd_inn) is distinct from 'array'
     or jsonb_array_length(kladd_ut) > 500 or jsonb_array_length(kladd_inn) > 500 then
    raise exception 'Kladdcellene må være lister med høyst 500 celler.' using errcode = '22023';
  end if;
  for e, nr in select x, n from jsonb_array_elements(kladd_ut) with ordinality y (x, n) loop
    if jsonb_typeof(e) is distinct from 'object' or not personal.er_heltall(e -> 'revisjon')
       or exists (select 1 from jsonb_object_keys(e) k where k not in ('medarbeider', 'dato', 'revisjon'))
       or not personal.endringsform(jsonb_build_object('medarbeider', e -> 'medarbeider', 'dato', e -> 'dato', 'revisjon', null, 'status', null)) then
      raise exception 'Kladdcelle % har feil form.', nr using errcode = '22023', detail = jsonb_build_object('kladdcelle', nr)::text;
    end if;
  end loop;
  for e, nr in select x, n from jsonb_array_elements(kladd_inn) with ordinality y (x, n) loop
    if jsonb_typeof(e) is distinct from 'object'
       or not personal.endringsform(jsonb_build_object('medarbeider', e -> 'medarbeider', 'dato', e -> 'dato', 'revisjon', null, 'status', null)) then
      raise exception 'Kladdcelle % har feil form.', nr using errcode = '22023', detail = jsonb_build_object('kladdcelle', nr)::text;
    end if;
  end loop;
  -- Kladdcellene hører til cellene som endres.
  if exists (
    select 1 from jsonb_array_elements(kladd_ut || kladd_inn) u
    where not exists (
      select 1 from jsonb_array_elements(endringer) x
      where (x ->> 'medarbeider')::uuid = (u ->> 'medarbeider')::uuid and (x ->> 'dato')::date = (u ->> 'dato')::date
    )
  ) then
    raise exception 'Kladdcellene må være i cellene som endres.' using errcode = '22023';
  end if;

  perform personal.las_oppsett(f);
  perform personal.las_dag(f, s.d)
  from (select distinct (x ->> 'dato')::date as d from jsonb_array_elements(endringer) x order by 1) s;
  perform personal.las_kladd(f);
  i_dag := personal.i_dag(f);
  select * into kladd from personal.kladder k where k.fagmiljo_id = f;

  select coalesce(jsonb_agg(x), '[]') into synlig
  from jsonb_array_elements(endringer) x
  where personal.synlig_endring(personal.endringens_rad((x ->> 'medarbeider')::uuid, (x ->> 'dato')::date, x), x);

  -- Kladdcellene endringen tar ut, er i cellene der det andre ser, endres, med revisjonene som ble vist. Et
  -- fritak alene tar ingenting ut av kladden (K-TIL-7).
  if exists (
    select 1 from jsonb_array_elements(kladd_ut) u
    where not exists (
      select 1 from personal.kladdceller c
      join jsonb_array_elements(synlig) x on c.medarbeider_id = (x ->> 'medarbeider')::uuid and c.dato = (x ->> 'dato')::date
      where c.kladd_id = kladd.id and c.medarbeider_id = (u ->> 'medarbeider')::uuid and c.dato = (u ->> 'dato')::date
        and c.revisjon = (u ->> 'revisjon')::bigint
    )
  ) then
    raise exception 'Kladden er endret av en annen siden den ble hentet. Hent den på nytt.' using errcode = 'PT409';
  end if;
  -- De andre kladdcellene fra i dag i de cellene står, og må kunne legges over cellen også etter endringen
  -- (#1028); med én status per dag er det ingen. En kladdcelle endringen ikke tok med, tas aldri ut.
  blir := array(
    select c.id from personal.kladdceller c
    join jsonb_array_elements(synlig) x on c.medarbeider_id = (x ->> 'medarbeider')::uuid and c.dato = (x ->> 'dato')::date
    where c.kladd_id = kladd.id and c.dato >= i_dag
      and not exists (
        select 1 from jsonb_array_elements(kladd_ut) u
        where (u ->> 'medarbeider')::uuid = c.medarbeider_id and (u ->> 'dato')::date = c.dato
      ));

  if jsonb_array_length(kladd_ut) > 0 then
    delete from personal.kladdceller c using jsonb_array_elements(kladd_ut) u
    where c.kladd_id = kladd.id and c.medarbeider_id = (u ->> 'medarbeider')::uuid and c.dato = (u ->> 'dato')::date;
    perform personal.etter_kladdendring(kladd.id);
  end if;

  svar := public.personal_endre_kalender(f, endringer);
  if exists (select 1 from unnest(blir) b where not exists (select 1 from personal.kladdceller c where c.id = b)) then
    raise exception 'Kladden er endret av en annen siden den ble hentet. Hent den på nytt.' using errcode = 'PT409';
  end if;

  if jsonb_array_length(kladd_inn) > 0 then
    -- Uten det den erstatter, bygger kladdcellen på den operative cellen slik endringen etterlot den: det som
    -- ikke kan stå sammen med den nye statusen (#1028), eller dagens hovedstatus når den ikke har noen.
    select jsonb_agg(
      case when x ? 'erstatter_revisjon' or x ? 'erstatter' or x ? 'fjern' then x
      else x || jsonb_build_object('erstatter', coalesce((
        select jsonb_agg(jsonb_build_object('oppforing', o.id, 'revisjon', o.revisjon) order by o.id)
        from personal.oppforinger o
        where o.medarbeider_id = (x ->> 'medarbeider')::uuid and o.dato = (x ->> 'dato')::date
          and case when x ->> 'status' is null
            then o.id = (personal.hovedoppforing((x ->> 'medarbeider')::uuid, (x ->> 'dato')::date)).id
            else not personal.kan_kombineres(personal.regler_for(o.fagmiljo_id, o.dato), x ->> 'status', o.status_id) end
      ), '[]'::jsonb)) end
      order by n)
    into inn
    from jsonb_array_elements(kladd_inn) with ordinality y (x, n);
    perform public.personal_endre_kladd(f, inn);
  end if;

  return svar || jsonb_build_object('kladd', personal.kladd_json(f));
end;
$function$;

CREATE OR REPLACE FUNCTION public.personal_endre_kladd(fagmiljo uuid, endringer jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform personal.krev_skrivetilgang(personal_endre_kladd.fagmiljo, 'editCalendar');
  perform personal.etter_kladdendring(personal.endre_kladd(personal_endre_kladd.fagmiljo, personal_endre_kladd.endringer, 500));
  return personal.kladd_json(personal_endre_kladd.fagmiljo);
end;
$function$;

CREATE OR REPLACE FUNCTION public.personal_endre_perioder(fagmiljo uuid, endring jsonb, valg jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  f constant uuid := personal_endre_perioder.fagmiljo;
  r constant text := personal.krev_skrivetilgang(f, 'editOwnStatus');
  celler jsonb;
  kladd_ut jsonb;
  kladd_inn jsonb;
  kladd jsonb;
  serier jsonb;
  overtak jsonb;
  angre boolean;
  m uuid;
  status text;
  x jsonb;
  nr integer;
  gammel text;
  svar jsonb := '{}';
  seriesvar jsonb := '[]';
  del text;
  i_dag date;
  horisont date;
  -- Et bytte av status for hele perioden (#900).
  bytter jsonb;
  b_status text;
  b_fra date;
  b_til date;
  fase text;
  fasesvar jsonb := '{}';
  -- Periodene brukeren uttrykkelig lager dag for dag over fridager (#951).
  uttrykkelig jsonb;
begin
  if jsonb_typeof(endring) is distinct from 'object'
     or exists (select 1 from jsonb_object_keys(endring) k where k not in ('medarbeider', 'status', 'celler', 'kladd_ut', 'kladd_inn', 'kladd', 'serier', 'overtakelser', 'angre', 'bytter', 'uttrykkelig'))
     or (valg is not null and jsonb_typeof(valg) not in ('object', 'null')) then
    raise exception 'Periodeendringen har feil form.' using errcode = '22023';
  end if;
  if jsonb_typeof(valg) = 'object' and (
       exists (select 1 from jsonb_object_keys(valg) k where k not in ('andre', 'overtakelse', 'tid', 'merknad'))
       or coalesce(valg ->> 'andre', 'erstatt') not in ('erstatt', 'behold')
       or coalesce(valg ->> 'overtakelse', 'bekreft') not in ('bekreft', 'behold')
       or coalesce(valg ->> 'tid', 'ny') not in ('ny', 'eksisterende')
       or coalesce(valg ->> 'merknad', 'ny') not in ('ny', 'eksisterende')) then
    raise exception 'Valgene har feil form.' using errcode = '22023';
  end if;
  celler := coalesce(endring -> 'celler', '[]');
  kladd_ut := coalesce(endring -> 'kladd_ut', '[]');
  kladd_inn := coalesce(endring -> 'kladd_inn', '[]');
  kladd := coalesce(endring -> 'kladd', '[]');
  serier := coalesce(endring -> 'serier', '[]');
  overtak := coalesce(endring -> 'overtakelser', '[]');
  angre := coalesce(endring -> 'angre', 'false'::jsonb) = 'true'::jsonb;
  if jsonb_typeof(celler) <> 'array' or jsonb_typeof(kladd_ut) <> 'array' or jsonb_typeof(kladd_inn) <> 'array'
     or jsonb_typeof(kladd) <> 'array' or jsonb_typeof(serier) <> 'array' or jsonb_typeof(overtak) <> 'array'
     or (endring ? 'angre' and jsonb_typeof(endring -> 'angre') <> 'boolean')
     or jsonb_array_length(serier) > 4 or jsonb_array_length(overtak) > 500
     or jsonb_array_length(celler) + jsonb_array_length(kladd) + jsonb_array_length(serier) = 0 then
    raise exception 'Periodeendringen har feil form.' using errcode = '22023';
  end if;
  if jsonb_typeof(endring -> 'medarbeider') is distinct from 'string'
     or (endring ->> 'medarbeider') !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
     or jsonb_typeof(endring -> 'status') is distinct from 'string' then
    raise exception 'Periodeendringen har feil form.' using errcode = '22023';
  end if;
  m := (endring ->> 'medarbeider')::uuid;
  status := endring ->> 'status';
  -- Bytte: { status, fra, til? }, den gamle statusen og tidsrommet den erstattes i (#900).
  bytter := endring -> 'bytter';
  if bytter is not null and jsonb_typeof(bytter) <> 'null' then
    if jsonb_typeof(bytter) <> 'object'
       or exists (select 1 from jsonb_object_keys(bytter) k where k not in ('status', 'fra', 'til'))
       or jsonb_typeof(bytter -> 'status') is distinct from 'string' or bytter ->> 'status' = status
       or personal.som_dato(bytter ->> 'fra') is null
       or (bytter ? 'til' and (personal.som_dato(bytter ->> 'til') is null or personal.som_dato(bytter ->> 'til') < personal.som_dato(bytter ->> 'fra'))) then
      raise exception 'Periodeendringen har feil form.' using errcode = '22023';
    end if;
    b_status := bytter ->> 'status';
    b_fra := personal.som_dato(bytter ->> 'fra');
    b_til := personal.som_dato(bytter ->> 'til');
  end if;
  -- Uttrykkelig: [{ status, fra, til }], periodens status og sammenhengende datoer (#951).
  uttrykkelig := endring -> 'uttrykkelig';
  if uttrykkelig is not null and jsonb_typeof(uttrykkelig) <> 'null' then
    if jsonb_typeof(uttrykkelig) <> 'array' or jsonb_array_length(uttrykkelig) > 20 or exists (
      select 1 from jsonb_array_elements(uttrykkelig) u
      where jsonb_typeof(u) is distinct from 'object'
        or exists (select 1 from jsonb_object_keys(u) k where k not in ('status', 'fra', 'til'))
        or u ->> 'status' is distinct from status
        or personal.som_dato(u ->> 'fra') is null or personal.som_dato(u ->> 'til') is null
        or personal.som_dato(u ->> 'til') < personal.som_dato(u ->> 'fra')
    ) then
      raise exception 'Periodeendringen har feil form.' using errcode = '22023';
    end if;
  else
    uttrykkelig := null;
  end if;
  -- Seriene: `fase` er 'for' (før cellene) eller 'etter'; bare en endring av en serie som finnes.
  for x, nr in select y, n from jsonb_array_elements(serier) with ordinality z (y, n) loop
    if jsonb_typeof(x) is distinct from 'object'
       or (x ? 'fase' and (x ->> 'art' is distinct from 'endre' or coalesce(x ->> 'fase', '') not in ('for', 'etter'))) then
      raise exception 'Serie % har feil form.', nr using errcode = '22023';
    end if;
  end loop;
  i_dag := personal.i_dag(f);
  horisont := personal.seriehorisont(f);
  for x, nr in select y, n from jsonb_array_elements(overtak) with ordinality z (y, n) loop
    if jsonb_typeof(x) is distinct from 'object'
       or exists (select 1 from jsonb_object_keys(x) k where k not in ('medarbeider', 'dato'))
       or not personal.endringsform(jsonb_build_object('medarbeider', x -> 'medarbeider', 'dato', x -> 'dato', 'revisjon', null, 'status', null)) then
      raise exception 'Overtakelse % har feil form.', nr using errcode = '22023';
    end if;
  end loop;
  for x, nr in select y, n from jsonb_array_elements(celler || kladd) with ordinality z (y, n) loop
    if jsonb_typeof(x) is distinct from 'object'
       or not personal.endringsform(jsonb_build_object('medarbeider', x -> 'medarbeider', 'dato', x -> 'dato', 'revisjon', null, 'status', null)) then
      raise exception 'Endring % har feil form.', nr using errcode = '22023', detail = jsonb_build_object('endring', nr)::text;
    end if;
  end loop;

  -- En annen medarbeiders celle fjernes bare som en bekreftet overtakelse, også når en endring angres.
  -- Ellers settes den bare når en endring angres (vakten gis tilbake).
  if exists (
    select 1 from jsonb_array_elements(celler || kladd) ce
    where (ce ->> 'medarbeider')::uuid <> m
      and (ce ->> 'status' is not null and not angre
        or ce ->> 'status' is null and not exists (
          select 1 from jsonb_array_elements(overtak) o
          where (o ->> 'medarbeider')::uuid = (ce ->> 'medarbeider')::uuid and (o ->> 'dato')::date = (ce ->> 'dato')::date
        ))
  ) then
    raise exception 'Endringen rører en annen medarbeiders celle uten at den er en overtakelse.' using errcode = '42501';
  end if;
  if exists (
    select 1 from jsonb_array_elements(overtak) o
    where (o ->> 'medarbeider')::uuid = m
      or not exists (
        select 1 from jsonb_array_elements(celler || kladd) ce
        where (ce ->> 'medarbeider')::uuid = (o ->> 'medarbeider')::uuid and (ce ->> 'dato')::date = (o ->> 'dato')::date
      )
  ) then
    raise exception 'Overtakelsene må være i cellene som endres.' using errcode = '22023';
  end if;
  if jsonb_array_length(overtak) > 0 and (valg ->> 'overtakelse') is distinct from 'bekreft' then
    raise exception 'Overtakelse av andres vakter krever en uttrykkelig bekreftelse.' using errcode = '42501';
  end if;
  if exists (
    select 1 from jsonb_array_elements(serier) s
    join personal.statusserier ss on ss.id = case when s ->> 'serie' ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then (s ->> 'serie')::uuid end
    where ss.medarbeider_id <> m or ss.fagmiljo_id <> f
  ) then
    raise exception 'Endringen rører en annen medarbeiders serie.' using errcode = '42501';
  end if;

  if not angre then
    -- Cellene og seriene gjelder periodens status.
    -- Ved et bytte kan den gamle statusens serie skrives før cellene (den frigis, #900).
    if exists (
      select 1 from jsonb_array_elements(celler || kladd) ce
      where (ce ->> 'medarbeider')::uuid = m and ce ->> 'status' is not null and ce ->> 'status' <> status
    ) or exists (
      select 1 from jsonb_array_elements(serier) s, jsonb_array_elements(coalesce(s -> 'deler', '[]')) d
      where d ->> 'status' is distinct from status
        and not coalesce(b_status is not null and d ->> 'status' = b_status and s ->> 'art' = 'endre' and s ->> 'fase' = 'for', false)
    ) then
      raise exception 'Endringen gjelder en annen status enn perioden.' using errcode = '22023';
    end if;
    -- En annen status hos medarbeideren selv erstattes eller fjernes (en serie som tar datoen) bare etter et
    -- uttrykkelig valg.
    for x in select y from jsonb_array_elements(celler || kladd) y where (y ->> 'medarbeider')::uuid = m loop
      -- I registreringsformen (#1028) er det registreringen endringen gjelder (`oppforing`) eller dem kladdcellen
      -- erstatter (`erstatter`); de andre den dagen står. Ellers hele dagen, som før.
      if x ? 'oppforing' then
        select o.status_id into gammel from personal.oppforinger o
        where o.fagmiljo_id = f and o.medarbeider_id = m and o.id = case when x ->> 'oppforing' ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then (x ->> 'oppforing')::uuid end;
      elsif x ? 'erstatter' and jsonb_typeof(x -> 'erstatter') = 'array' then
        select o.status_id into gammel from personal.oppforinger o
        where o.fagmiljo_id = f and o.medarbeider_id = m and o.dato = (x ->> 'dato')::date and o.status_id <> status
          and o.id in (select (e ->> 'oppforing')::uuid from jsonb_array_elements(x -> 'erstatter') e where e ->> 'oppforing' ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$')
        order by o.status_id is not distinct from b_status, o.status_id
        limit 1;
      else
        select coalesce(
          (select coalesce(c.status_id, '') from personal.kladdceller c
           where c.fagmiljo_id = f and c.medarbeider_id = m and c.dato = (x ->> 'dato')::date and c.dato >= personal.i_dag(f)),
          (select o.status_id from personal.oppforinger o
           where o.fagmiljo_id = f and o.medarbeider_id = m and o.dato = (x ->> 'dato')::date and o.status_id <> status
           -- Med flere statuser samme dag: en annen enn den som byttes (#900), så vernet ikke hoppes over (#1114, A5-10).
           order by o.status_id is not distinct from b_status, o.status_id limit 1),
          (select o.status_id from personal.oppforinger o where o.fagmiljo_id = f and o.medarbeider_id = m and o.dato = (x ->> 'dato')::date limit 1))
        into gammel;
      end if;
      -- Ved et bytte er den gamle statusen i tidsrommet periodens egen, ikke en annen status.
      if nullif(gammel, '') is not null and gammel <> status and (valg ->> 'andre') is distinct from 'erstatt'
         and not coalesce(gammel = b_status and (x ->> 'dato')::date between b_fra and coalesce(b_til, horisont), false) then
        raise exception 'Andre statuser i tidsrommet erstattes bare etter et uttrykkelig valg.'
          using errcode = '22023', detail = jsonb_build_object('dato', x ->> 'dato')::text;
      end if;
    end loop;
  end if;

  -- Låsene i den felles rekkefølgen (docs/personal-database.md, «Låserekkefølgen») før noe skrives: oppsettet,
  -- seriene, alle datoene endringen kan røre sortert (cellene, kladden og seriene fra i dag til horisonten),
  -- så kladden. Funksjonene under tar de samme låsene igjen i samme transaksjon, så to periodeendringer, eller
  -- en periodeendring og en vanlig endring, venter på hverandre i stedet for å gi vranglås.
  perform personal.las_periodeendringer(f, jsonb_build_array(endring));

  -- Seriene med fasen 'for', cellene (med kladdcellene de tar ut eller setter inn igjen), kladden, så seriene
  -- med fasen 'etter'. Uten fase skrives seriene etter cellene, og når en endring angres, før: de gir datoene
  -- sine tilbake, så cellene kan settes slik de var (med revisjonen `null`). Ved et bytte (#900) frigis den
  -- gamle statusens serie først, og når det angres, settes den tilbake sist. Svaret har seriene i rekkefølgen
  -- de ble sendt.
  -- En uttrykkelig periode over fridagene lagres før cellene, så normaliseringen og forløpene binder dagene
  -- sammen over fridagene uansett antallet arbeidsdager på hver side (`personal.kjeden_bindes`, #951). Den går
  -- bort med den siste dagen med statusen (`personal.rydd_uttrykkelige_perioder`).
  insert into personal.uttrykkelige_perioder (fagmiljo_id, medarbeider_id, status_id, fra, til)
  select f, m, status, (u ->> 'fra')::date, (u ->> 'til')::date from jsonb_array_elements(coalesce(uttrykkelig, '[]')) u
  on conflict do nothing;
  for del in select unnest(array['for', 'celler', 'kladd', 'etter']) loop
    if del = 'celler' then
      if jsonb_array_length(celler) > 0 then
        if personal.kan(r, 'editCalendar') then
          svar := svar || public.personal_endre_kalender_med_kladd(f, celler, kladd_ut, kladd_inn);
        elsif jsonb_array_length(kladd_ut) + jsonb_array_length(kladd_inn) > 0 then
          raise exception 'Bare vaktplanansvarlige kan endre kladden.' using errcode = '42501';
        else
          svar := svar || public.personal_endre_kalender(f, celler);
        end if;
      elsif jsonb_array_length(kladd_ut) + jsonb_array_length(kladd_inn) > 0 then
        raise exception 'Periodeendringen har feil form.' using errcode = '22023';
      end if;
    elsif del = 'kladd' then
      if jsonb_array_length(kladd) > 0 then
        svar := svar || jsonb_build_object('kladd', public.personal_endre_kladd(f, kladd));
      end if;
    else
      -- Valgene for ulike klokkeslett og merknader samme dag gjelder når en serie tar inn en lik registrering
      -- (`personal.skriv_statusserie`); uten valg avvises de.
      perform set_config('personal.periodevalg', case when angre then '' else coalesce(valg, '{}')::text end, true);
      for x, nr in select y, n from jsonb_array_elements(serier) with ordinality z (y, n) loop
        fase := coalesce(x ->> 'fase', case when angre then 'for' else 'etter' end);
        continue when fase <> del;
        if coalesce(x ->> 'art', '') not in ('ny', 'endre') then
          raise exception 'Serie % har feil form.', nr using errcode = '22023';
        end if;
        if x ->> 'art' = 'ny' then
          fasesvar := fasesvar || jsonb_build_object(nr::text,
            public.personal_lagre_statusserie(f, m, x -> 'deler', null, x -> 'utelat') -> 'serie');
        else
          if not personal.er_heltall(x -> 'revisjon') or jsonb_typeof(x -> 'serie') is distinct from 'string'
             or (x ->> 'serie') !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
            raise exception 'Serie % har feil form.', nr using errcode = '22023';
          end if;
          fasesvar := fasesvar || jsonb_build_object(nr::text,
            public.personal_endre_statusserie(f, (x ->> 'serie')::uuid, (x ->> 'revisjon')::bigint, x -> 'deler', null, x -> 'utelat', x -> 'unntak') -> 'serie');
        end if;
      end loop;
      perform set_config('personal.periodevalg', '', true);
    end if;
  end loop;
  -- En uttrykkelig periode uten dager med statusen i kalenderen eller kladden står ikke.
  delete from personal.uttrykkelige_perioder u
  where u.medarbeider_id = m and u.status_id = status
    and not personal.uttrykkelig_har_dager(u.medarbeider_id, u.status_id, u.fra, u.til);
  seriesvar := coalesce((select jsonb_agg(fasesvar -> n::text order by n) from generate_series(1, jsonb_array_length(serier)) n), '[]');
  return svar || jsonb_build_object('serier', seriesvar);
end;
$function$;

CREATE OR REPLACE FUNCTION public.personal_endre_perioder_flere(fagmiljo uuid, endringer jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  f constant uuid := personal_endre_perioder_flere.fagmiljo;
  r constant text := personal.krev_skrivetilgang(f, 'editOwnStatus');
  x jsonb;
  nr integer;
  svar jsonb := '[]';
begin
  if jsonb_typeof(endringer) is distinct from 'array' or jsonb_array_length(endringer) not between 1 and 50 then
    raise exception 'Endringene må være en liste med 1–50 periodeendringer.' using errcode = '22023';
  end if;
  for x, nr in select y, n from jsonb_array_elements(endringer) with ordinality z (y, n) loop
    if jsonb_typeof(x) is distinct from 'object'
       or exists (select 1 from jsonb_object_keys(x) k where k not in ('endring', 'valg'))
       or jsonb_typeof(x -> 'endring') is distinct from 'object'
       or jsonb_typeof(coalesce(x -> 'endring' -> 'serier', '[]')) <> 'array'
       or jsonb_typeof(coalesce(x -> 'endring' -> 'celler', '[]')) <> 'array'
       or jsonb_typeof(coalesce(x -> 'endring' -> 'kladd', '[]')) <> 'array'
       or jsonb_typeof(coalesce(x -> 'endring' -> 'kladd_ut', '[]')) <> 'array'
       or jsonb_typeof(coalesce(x -> 'endring' -> 'kladd_inn', '[]')) <> 'array' then
      raise exception 'Periodeendring % har feil form.', nr using errcode = '22023';
    end if;
  end loop;
  perform personal.las_periodeendringer(f, (select jsonb_agg(y -> 'endring') from jsonb_array_elements(endringer) y));
  for x in select y from jsonb_array_elements(endringer) with ordinality z (y, n) order by n loop
    svar := svar || jsonb_build_array(public.personal_endre_perioder(f, x -> 'endring', nullif(x -> 'valg', 'null'::jsonb)));
  end loop;
  return svar;
end;
$function$;

CREATE OR REPLACE FUNCTION public.personal_endre_statusserie(fagmiljo uuid, serie uuid, forventet_revisjon bigint, deler jsonb, kilde jsonb, utelat jsonb, unntak jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  r constant text := personal.krev_skrivetilgang(personal_endre_statusserie.fagmiljo, 'editOwnStatus');
  -- I tillegg funksjonen, med det samme svaret som for noe som ikke finnes.
  bruker constant uuid := intern.krev_funksjon('personal-gjentakelser', personal_endre_statusserie.fagmiljo);
  meg constant uuid := case when not personal.kan(r, 'editCalendar') then personal.meg(personal_endre_statusserie.fagmiljo, bruker) end;
  bort constant date[] := personal.les_utelat(utelat);
  onsket constant jsonb := personal.les_serieunntak(unntak);
  k constant jsonb := personal.les_kilde(kilde);
  gamle personal.statusseriedeler[];
  nye personal.statusseriedeler[];
  s personal.statusserier;
  m personal.medarbeidere;
begin
  if forventet_revisjon is null then
    raise exception 'Gjentakelsen har feil form.' using errcode = '22023';
  end if;
  perform personal.las_oppsett(personal_endre_statusserie.fagmiljo);
  select * into s from personal.statusserier x
  where x.id = personal_endre_statusserie.serie and x.fagmiljo_id = personal_endre_statusserie.fagmiljo
  for no key update;
  if not found then
    raise exception 'Ukjent gjentakelse.' using errcode = '22023';
  end if;
  if not personal.kan(r, 'editCalendar') and s.medarbeider_id is distinct from meg then
    raise exception 'Du kan bare endre dine egne statuser.' using errcode = '42501';
  end if;
  -- En utdatert revisjon avvises før delene prøves (de kan bygge på et annet
  -- oppsett); `sett_seriedeler` kontrollerer den igjen når dagene er låst.
  if personal.serierevisjon(s.id) is distinct from forventet_revisjon then
    raise exception 'Gjentakelsen er endret av en annen siden den ble hentet. Hent den på nytt.' using errcode = 'PT409';
  end if;
  select coalesce(array_agg(d order by d.fra), '{}') into gamle from personal.statusseriedeler d where d.serie_id = s.id;
  nye := personal.les_seriedeler(personal_endre_statusserie.fagmiljo, deler, gamle);
  select * into m from personal.medarbeidere x where x.id = s.medarbeider_id;
  if not personal.aktiv_fremover(m, personal.i_dag(m.fagmiljo_id))
     and exists (select 1 from unnest(nye) x where x.til is null or x.til >= personal.i_dag(m.fagmiljo_id)) then
    raise exception 'Medarbeideren er ikke med i planleggingen fremover.' using errcode = '22023';
  end if;
  perform set_config('personal.sammenslatt', '', true);
  s := personal.sett_seriedeler(s, nye, forventet_revisjon, onsket, bort, k, meg);
  return jsonb_build_object('serie', personal.etter_serieskriving(s, gamle));
end;
$function$;

CREATE OR REPLACE FUNCTION public.personal_endringshistorikk(fagmiljo uuid, sok jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  f constant uuid := personal_endringshistorikk.fagmiljo;
  r constant text := personal.krev_tilgang(f, 'editCalendar');
  med_fritak constant boolean := personal.kan(r, 'manageExemption');
  s constant jsonb := personal_endringshistorikk.sok;
  kl_fra timestamptz;
  kl_til timestamptz;
  dato_fra date;
  dato_til date;
  hvem uuid[];
  grense integer;
  kutt timestamptz;
  ider bigint[];
  svar jsonb;
begin
  if jsonb_typeof(s) is distinct from 'object'
     or exists (select 1 from jsonb_object_keys(s) k where k not in ('kl_fra', 'kl_til', 'medarbeidere', 'dato_fra', 'dato_til', 'grense'))
     or jsonb_typeof(coalesce(s -> 'medarbeidere', '[]'::jsonb)) <> 'array' then
    raise exception 'Søket har feil form.' using errcode = '22023';
  end if;
  begin
    kl_fra := (s ->> 'kl_fra')::timestamptz;
    kl_til := (s ->> 'kl_til')::timestamptz;
    dato_fra := (s ->> 'dato_fra')::date;
    dato_til := (s ->> 'dato_til')::date;
    grense := coalesce((s ->> 'grense')::integer, 2000);
    if s ? 'medarbeidere' and jsonb_array_length(s -> 'medarbeidere') > 0 then
      select array_agg(x::uuid) into hvem from jsonb_array_elements_text(s -> 'medarbeidere') x;
    end if;
  exception when others then
    raise exception 'Søket har feil form.' using errcode = '22023';
  end;
  if kl_fra is null or kl_til is null or kl_til <= kl_fra or kl_til - kl_fra > interval '92 days' or grense not between 1 and 5000 then
    raise exception 'Søket må ha et tidsrom på høyst 92 døgn og en grense på 1–5000 rader.' using errcode = '22023';
  end if;

  -- Tidspunktet for raden ved grensen: alt fra og med det er med, så ingen handling deles.
  select e.kl into kutt
  from personal.synlige_endringer(f, med_fritak) e
  where e.kl >= kl_fra and e.kl < kl_til
    and (hvem is null or e.medarbeider_id = any (hvem))
    and (dato_fra is null or e.dato >= dato_fra)
    and (dato_til is null or e.dato <= dato_til)
  order by e.kl desc, e.id desc
  offset grense - 1 limit 1;

  select coalesce(array_agg(e.id), '{}') into ider
  from personal.synlige_endringer(f, med_fritak) e
  where e.kl >= coalesce(kutt, kl_fra) and e.kl < kl_til
    and (hvem is null or e.medarbeider_id = any (hvem))
    and (dato_fra is null or e.dato >= dato_fra)
    and (dato_til is null or e.dato <= dato_til);

  svar := personal.historikksvar(f, ider, med_fritak);
  return svar || jsonb_strip_nulls(jsonb_build_object(
    'kl_fra', coalesce(kutt, kl_fra),
    'kl_til', kl_til,
    'neste', case when kutt is not null and exists (
      select 1 from personal.synlige_endringer(f, med_fritak) e
      where e.kl >= kl_fra and e.kl < kutt
        and (hvem is null or e.medarbeider_id = any (hvem))
        and (dato_fra is null or e.dato >= dato_fra)
        and (dato_til is null or e.dato <= dato_til)
    ) then kutt end
  )) || jsonb_build_object(
    'serier', case
      when intern.funksjon_tilgjengelig('personal-gjentakelser', f, (select auth.uid())) then personal.seriebilder(f, null, coalesce(kutt, kl_fra), kl_til)
      else '[]'::jsonb
    end,
    'publiseringer', coalesce((
      select jsonb_agg(jsonb_strip_nulls(jsonb_build_object('kl', p.kl, 'trukket', p.trukket_tilbake_kl)) order by p.id)
      from personal.publiseringer p
      where p.fagmiljo_id = f
        and ((p.kl >= coalesce(kutt, kl_fra) and p.kl < kl_til) or (p.trukket_tilbake_kl >= coalesce(kutt, kl_fra) and p.trukket_tilbake_kl < kl_til))
    ), '[]'::jsonb),
    'gjenopprettinger', coalesce((
      select jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
        'medarbeider', g.medarbeider_id, 'kl', g.kl, 'omfang', g.omfang, 'fra', g.fra, 'til', g.til,
        'tilstand', g.tilstand_kl, 'foer', nullif(g.tilstand_foer, false)
      )) order by g.id)
      from personal.gjenopprettinger g
      where g.fagmiljo_id = f and g.kl >= coalesce(kutt, kl_fra) and g.kl < kl_til
    ), '[]'::jsonb)
  );
end;
$function$;

CREATE OR REPLACE FUNCTION public.personal_ferie(fagmiljo uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform personal.krev_tilgang(personal_ferie.fagmiljo, 'view');
  perform personal.krev_ferieansvar(personal_ferie.fagmiljo);
  return jsonb_build_object(
    'oppsett', personal.ferieoppsett(personal_ferie.fagmiljo),
    'onsker', coalesce((
      select jsonb_agg(jsonb_build_object(
          'medarbeider', w.medarbeider_id, 'art', w.art, 'fra', w.fra, 'til', w.til, 'datoer', to_jsonb(w.datoer),
          'arbeidsdager', w.arbeidsdager, 'merknader', to_jsonb(w.merknader),
          'vurdering', personal.ferievurdering_json(v))
        order by w.fra, w.medarbeider_id, w.art)
      from personal.ferieonsker(personal_ferie.fagmiljo) w
      left join personal.ferievurderinger v on v.medarbeider_id = w.medarbeider_id and v.art = w.art and v.fra = w.fra and v.til = w.til
        and v.datoer = w.datoer
    ), '[]'::jsonb)
  );
end;
$function$;

CREATE OR REPLACE FUNCTION public.personal_ferie_arkiv(fagmiljo uuid, fra date, til date)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform personal.krev_tilgang(personal_ferie_arkiv.fagmiljo, 'view');
  perform personal.krev_ferieansvar(personal_ferie_arkiv.fagmiljo);
  if personal_ferie_arkiv.fra is null or personal_ferie_arkiv.til is null or personal_ferie_arkiv.til < personal_ferie_arkiv.fra
     or personal_ferie_arkiv.til - personal_ferie_arkiv.fra > 800 then
    raise exception 'Velg et tidsrom på høyst 800 dager.' using errcode = '22023';
  end if;
  return jsonb_build_object(
    'vedtak', coalesce((
      select jsonb_agg(personal.ferievedtak_json(v) order by v.fra desc, v.vedtatt_kl desc, v.id)
      from personal.ferievedtak v
      where v.fagmiljo_id = personal_ferie_arkiv.fagmiljo and v.fra <= personal_ferie_arkiv.til and v.til >= personal_ferie_arkiv.fra
    ), '[]'::jsonb),
    'saker', coalesce((
      select jsonb_agg(personal.feriesak_json(s) order by s.avklart_kl desc, s.id)
      from personal.feriesaker s
      where s.fagmiljo_id = personal_ferie_arkiv.fagmiljo and s.avklart_kl is not null
        and s.fjernet[1] <= personal_ferie_arkiv.til and s.fjernet[cardinality(s.fjernet)] >= personal_ferie_arkiv.fra
    ), '[]'::jsonb));
end;
$function$;

CREATE OR REPLACE FUNCTION public.personal_ferie_kalender(fagmiljo uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  aktor constant uuid := (select auth.uid());
  meg uuid;
begin
  perform intern.krev_funksjon('personal-ferie', personal_ferie_kalender.fagmiljo);
  perform personal.krev_tilgang(personal_ferie_kalender.fagmiljo, 'view');
  meg := personal.meg(personal_ferie_kalender.fagmiljo, aktor);
  return jsonb_build_object(
    'godkjente', coalesce((
      select jsonb_agg(jsonb_build_object('medarbeider', g.medarbeider_id, 'dato', g.dato,
          'status', personal.ferie_godkjent_status(oppsett, v.art)) order by g.dato, g.medarbeider_id)
      from personal.feriegodkjenninger g
      join personal.ferievedtak v on v.id = g.vedtak_id
      cross join (select personal.ferieoppsett_sist(personal_ferie_kalender.fagmiljo) as oppsett) o
      where g.fagmiljo_id = personal_ferie_kalender.fagmiljo
    ), '[]'::jsonb),
    'avslag', coalesce((
      select jsonb_agg(jsonb_build_object('vedtak', a.vedtak_id, 'datoer', to_jsonb(a.datoer), 'art', v.art) order by v.fra, a.vedtak_id)
      from personal.ferieavslag a
      join personal.ferievedtak v on v.id = a.vedtak_id
      where a.fagmiljo_id = personal_ferie_kalender.fagmiljo
        and a.medarbeider_id = meg
        and a.slettet_kl is null
    ), '[]'::jsonb)
  );
end;
$function$;

CREATE OR REPLACE FUNCTION public.personal_ferie_saker(fagmiljo uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform personal.krev_tilgang(personal_ferie_saker.fagmiljo, 'view');
  perform personal.krev_ferieansvar(personal_ferie_saker.fagmiljo);
  return coalesce((
    select jsonb_agg(personal.feriesak_json(s) order by s.opprettet_kl, s.id)
    from personal.feriesaker s
    where s.fagmiljo_id = personal_ferie_saker.fagmiljo and s.avklart_kl is null
  ), '[]'::jsonb);
end;
$function$;

CREATE OR REPLACE FUNCTION public.personal_ferieansvarlige(fagmiljo uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  -- Funksjonen først: utenfor et fagmiljø med den finnes ingenting, for noen rolle.
  perform intern.krev_funksjon('personal-ferie', personal_ferieansvarlige.fagmiljo);
  perform personal.krev_tilgang(personal_ferieansvarlige.fagmiljo, 'managePlanners');
  return coalesce((
    select jsonb_agg(jsonb_build_object('medarbeider', a.medarbeider_id, 'fra', a.fra) order by a.fra, a.medarbeider_id)
    from personal.ferieansvarlige a
    where a.fagmiljo_id = personal_ferieansvarlige.fagmiljo and a.til is null
  ), '[]'::jsonb);
end;
$function$;

CREATE OR REPLACE FUNCTION public.personal_feriebeskjeder(fagmiljo uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  meg uuid;
begin
  perform intern.krev_funksjon('personal-ferie', personal_feriebeskjeder.fagmiljo);
  perform personal.krev_tilgang(personal_feriebeskjeder.fagmiljo, 'view');
  meg := personal.meg(personal_feriebeskjeder.fagmiljo, (select auth.uid()));
  return jsonb_build_object('i_dag', personal.i_dag(personal_feriebeskjeder.fagmiljo), 'beskjeder', coalesce((
    select jsonb_agg(jsonb_build_object(
      'id', b.id, 'beslutning', b.beslutning, 'fra', v.fra, 'til', v.til, 'kl', b.opprettet_kl, 'art', v.art,
      -- Navnet på den andre statusen leder godkjente (#1236), så banneret kan si «Avspasering 2. feb. er godkjent.».
      'navn', case when v.art like 'status:%' then personal.hovedstatusdef(
        (personal.gjeldende_oppsett(personal_feriebeskjeder.fagmiljo)).regler, personal.ferie_artstatus(null, v.art)) ->> 'name' end
    ) order by v.fra, b.id)
    from personal.feriebeskjeder b
    join personal.ferievedtak v on v.id = b.vedtak_id
    where b.fagmiljo_id = personal_feriebeskjeder.fagmiljo
      and b.medarbeider_id = meg
      and b.kvittert_kl is null
      and personal.feriebeskjed_gjelder(b.vedtak_id, b.beslutning)
  ), '[]'::jsonb));
end;
$function$;

CREATE OR REPLACE FUNCTION public.personal_feriegodkjenning(fagmiljo uuid, medarbeider uuid, dato date)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  aktor constant uuid := (select auth.uid());
  innsyn boolean;
begin
  perform intern.krev_funksjon('personal-ferie', personal_feriegodkjenning.fagmiljo);
  perform personal.krev_tilgang(personal_feriegodkjenning.fagmiljo, 'view');
  innsyn := personal_feriegodkjenning.medarbeider is not distinct from personal.meg(personal_feriegodkjenning.fagmiljo, aktor)
    or personal.er_ferieansvarlig(personal_feriegodkjenning.fagmiljo, aktor);
  return coalesce((
    select jsonb_build_object('godkjent', true)
      || case when innsyn then jsonb_build_object(
        'av', coalesce(personal.medarbeidernavn(s), nullif(btrim(concat_ws(' ', p.first_name, p.last_name)), ''), p.username),
        'kl', v.vedtatt_kl
      ) else '{}'::jsonb end
    from personal.feriegodkjenninger g
    join personal.ferievedtak v on v.id = g.vedtak_id
    left join personal.medarbeidere s on s.id = v.vedtatt_som
    left join public.profiles p on p.id = v.vedtatt_av
    where g.fagmiljo_id = personal_feriegodkjenning.fagmiljo
      and g.medarbeider_id = personal_feriegodkjenning.medarbeider
      and g.dato = personal_feriegodkjenning.dato
  ), jsonb_build_object('godkjent', false));
end;
$function$;

CREATE OR REPLACE FUNCTION public.personal_fjernes_ved_avslutning(fagmiljo uuid, bruker uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  aktor uuid := (select auth.uid());
  m personal.medarbeidere;
  dag date;
  fjernes jsonb;
  liste text;
  kan integer;
begin
  perform personal.krev_tilgang(personal_fjernes_ved_avslutning.fagmiljo, 'managePlanners');
  perform intern.krev_medlemskapsmyndighet(aktor, personal_fjernes_ved_avslutning.bruker, personal_fjernes_ved_avslutning.fagmiljo, 'avslutt');
  select * into m from personal.medarbeidere x
  where x.fagmiljo_id = personal_fjernes_ved_avslutning.fagmiljo and x.bruker_id = personal_fjernes_ved_avslutning.bruker;
  if not found or not personal.folger_medlemmer(personal_fjernes_ved_avslutning.fagmiljo)
    or not exists (select 1 from personal.medarbeiderperioder p where p.medarbeider_id = m.id and p.til is null)
  then
    return jsonb_build_object('fjernes', null, 'kvalifikasjoner', 0, 'tekst', null);
  end if;
  dag := personal.i_dag(m.fagmiljo_id);
  fjernes := personal.planlagt(m.id, dag + 1, null);
  liste := personal.oppramsing(fjernes);
  select count(distinct k.status_id) into kan from personal.kvalifikasjoner k
  where k.medarbeider_id = m.id and (k.til is null or k.til > dag);
  return jsonb_build_object(
    'fjernes', fjernes,
    'kvalifikasjoner', kan,
    'tekst', case when liste is not null or kan > 0 then concat_ws(' ',
      case when liste is not null then format('I personalkalenderen fjernes %s for %s.', liste, personal.medarbeidernavn(m)) end,
      case when kan > 0 then format('Vaktene %s kan ta, må velges på nytt hvis medlemskapet opprettes igjen.', personal.medarbeidernavn(m)) end,
      'Det kan ikke angres.'
    ) end
  );
end;
$function$;

CREATE OR REPLACE FUNCTION public.personal_fordelingsgrunnlag(fagmiljo uuid, bruker uuid, fra date, til date)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  svar jsonb;
begin
  perform personal.som_bruker(bruker);
  -- Tilgangslåsen delt, og rollen kontrollert etter den (42501, P0002).
  perform personal.krev_skrivetilgang(personal_fordelingsgrunnlag.fagmiljo, 'editCalendar');
  select jsonb_build_object(
      'rolle', x.r,
      'publisertTil', personal.publisert_til(personal_fordelingsgrunnlag.fagmiljo),
      'forslagsgrunnlag', x.g,
      'avtrykk', personal.avtrykk(x.g)
    ) || personal.kladd_json(personal_fordelingsgrunnlag.fagmiljo) - 'publisertTil'
  into svar
  from (
    select
      personal.krev_tilgang(personal_fordelingsgrunnlag.fagmiljo, 'editCalendar') as r,
      personal.forslagsgrunnlag(personal_fordelingsgrunnlag.fagmiljo, personal_fordelingsgrunnlag.fra, personal_fordelingsgrunnlag.til) as g
  ) x;
  return svar;
end;
$function$;

CREATE OR REPLACE FUNCTION public.personal_forlop(fagmiljo uuid, fra date, til date)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  r constant text := personal.krev_tilgang(personal_forlop.fagmiljo, 'view');
  serier constant boolean := intern.funksjon_tilgjengelig('personal-gjentakelser', personal_forlop.fagmiljo);
  bro constant boolean := coalesce(((personal.gjeldende_oppsett(personal_forlop.fagmiljo)).regler -> 'periodsBridgeDaysOff') = 'true'::jsonb, false);
  start date;
  slutt date;
begin
  perform personal.krev_tidsrom(personal_forlop.fra, personal_forlop.til);
  start := greatest(date '2000-01-01', personal_forlop.fra - 400);
  slutt := least(date '2099-12-31', greatest(personal_forlop.til, personal.seriehorisont(personal_forlop.fagmiljo)) + 1);
  return coalesce((
    -- En status som kan stå flere ganger samme dag (Møte, Undervisning), er ett forløp bare i den samme serien;
    -- registreringene hver for seg er hvert sitt (#1028, `gren`). Ellers er `gren` null, som før.
    with spenn as materialized (
      select v.fra, v.til, v.regler, v.flere from personal.oppsettspenn(personal_forlop.fagmiljo) v
    ),
    g as (
      select x.*, case when serier then x.serie end as egen_serie,
        case when exists (select 1 from spenn v where x.dato >= v.fra and x.dato < v.til and x.status_id = any (v.flere))
          then coalesce((case when serier then x.serie end)::text, x.id::text) end as gren
      from personal.oppforinger x
      where x.fagmiljo_id = personal_forlop.fagmiljo and x.dato between start and slutt
    ),
    n as (
      select x.medarbeider_id, x.status_id, x.gren, x.dato, x.egen_serie as serie,
        lag(x.dato) over w as forrige,
        lag(x.egen_serie) over w as forrige_serie
      from g x
      window w as (partition by x.medarbeider_id, x.status_id, x.gren order by x.dato)
    ),
    -- Et nytt forløp der det er et hull, men ikke over tomme dager uten arbeid
    -- der periodene går over fridagene (#849), og ikke over unntak i serien
    -- til registreringen på en av sidene (#860).
    s as (
      select n.*,
        case
          when n.forrige is null then 1
          when n.forrige = n.dato - 1 then 0
          when (n.dato - n.forrige <= 10 or n.serie is not null or n.forrige_serie is not null)
            -- Uten serie på noen av sidene binder kjeden bare over dager uten arbeid, og bare der periodene
            -- går over fridagene. En arbeidsdag i hullet gir derfor alltid nei i `kjeden_bindes`; her
            -- ses det uten oppslagene per dag. `kjeden_bindes` avgjør fortsatt alt som slipper gjennom.
            and (n.serie is not null or n.forrige_serie is not null
              or (bro and not exists (
                select 1 from generate_series(1, n.dato - n.forrige - 1) i
                join spenn v on n.forrige + i >= v.fra and n.forrige + i < v.til
                where personal.dagtype(v.regler, n.forrige + i) = 'work')))
            and personal.kjeden_bindes(personal_forlop.fagmiljo, n.medarbeider_id, n.status_id, bro, n.forrige, n.forrige_serie, n.dato, n.serie) then 0
          else 1
        end as ny
      from n
    ),
    o as (
      select s.*, sum(s.ny) over (partition by s.medarbeider_id, s.status_id, s.gren order by s.dato) as gruppe
      from s
    ),
    f as (
      select o.medarbeider_id, o.status_id, min(o.dato) as fra, max(o.dato) as til, count(*) as antall,
        array_agg(o.dato order by o.dato) as datoer,
        case when count(o.serie) = count(*) and count(distinct o.serie) = 1 then (array_agg(o.serie))[1] end as serie,
        array_agg(distinct o.serie) filter (where o.serie is not null) as alle_serier
      from o
      group by o.medarbeider_id, o.status_id, o.gren, o.gruppe
      having min(o.dato) <= personal_forlop.til and max(o.dato) >= personal_forlop.fra
    )
    -- Når forløpet når dagen serien er skrevet til, gir serien slutten: den siste
    -- forekomsten (`siste`) for en serie med slutt, ellers «inntil videre».
    select jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
        'medarbeider', f.medarbeider_id,
        'status', f.status_id,
        'fra', f.fra,
        'til', case when k.kant and k.siste > f.til then k.siste else f.til end,
        'apen', case when k.kant and k.siste is null then true end,
        'serie', f.serie,
        'unntak', (
          select jsonb_agg(distinct u.dato order by u.dato) from personal.statusserieunntak u
          where u.serie_id = any (f.alle_serier) and u.dato between f.fra and f.til and not u.dato = any (f.datoer)),
        'opplysninger', case when f.antall > 1 then
          personal.periodeopplysninger(personal_forlop.fagmiljo, bro, f.medarbeider_id, f.status_id, f.fra, f.til) end,
        'uttrykkelig', case when f.antall > 1 then (
          select jsonb_agg(jsonb_build_object('fra', u.fra, 'til', u.til) order by u.fra, u.til)
          from personal.uttrykkelige_perioder u
          where u.medarbeider_id = f.medarbeider_id and u.status_id = f.status_id and u.fra < f.til and u.til > f.fra) end
      )) order by f.medarbeider_id, f.fra)
    from f
    left join lateral (
      select s.siste, true as kant
      from personal.oppforinger x
      join personal.statusserier s on s.id = x.serie
      where serier and x.fagmiljo_id = personal_forlop.fagmiljo and x.medarbeider_id = f.medarbeider_id and x.dato = f.til
        and x.status_id = f.status_id and x.serie = any (f.alle_serier)
        and f.til >= s.materialisert_til
    ) k on true
  ), '[]'::jsonb);
end;
$function$;

CREATE OR REPLACE FUNCTION public.personal_gjenopprett(fagmiljo uuid, endringer jsonb, gjenoppretting jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  f constant uuid := personal_gjenopprett.fagmiljo;
  r constant text := personal.krev_skrivetilgang(f, 'editCalendar');
  med_fritak constant boolean := personal.kan(r, 'manageExemption');
  g constant jsonb := personal_gjenopprett.gjenoppretting;
  m uuid;
  g_omfang text;
  g_fra date;
  g_til date;
  g_tilstand timestamptz;
  g_foer boolean;
  svar jsonb;
  rene jsonb;
  bort jsonb;
  fra_aktivitet jsonb;
begin
  if jsonb_typeof(g) is distinct from 'object'
     or exists (select 1 from jsonb_object_keys(g) k where k not in ('medarbeider', 'omfang', 'fra', 'til', 'tilstand_kl', 'tilstand_foer'))
     or jsonb_typeof(coalesce(g -> 'tilstand_foer', 'false'::jsonb)) <> 'boolean' then
    raise exception 'Gjenopprettingen har feil form.' using errcode = '22023';
  end if;
  begin
    m := (g ->> 'medarbeider')::uuid;
    g_omfang := g ->> 'omfang';
    g_fra := (g ->> 'fra')::date;
    g_til := (g ->> 'til')::date;
    g_tilstand := (g ->> 'tilstand_kl')::timestamptz;
    g_foer := coalesce((g ->> 'tilstand_foer')::boolean, false);
  exception when others then
    raise exception 'Gjenopprettingen har feil form.' using errcode = '22023';
  end;
  if m is null or g_fra is null or g_tilstand is null or (g_til is not null and g_til < g_fra)
     or g_omfang is null or g_omfang not in ('dag', 'periode', 'forekomst', 'fremtidige', 'gjentakelse') then
    raise exception 'Gjenopprettingen har feil form.' using errcode = '22023';
  end if;
  if not exists (select 1 from personal.medarbeidere x where x.id = m and x.fagmiljo_id = f) then
    raise exception 'Ukjent medarbeider.' using errcode = '22023';
  end if;
  if jsonb_typeof(endringer) is distinct from 'array'
     or exists (
       select 1 from jsonb_array_elements(endringer) x
       where jsonb_typeof(x) is distinct from 'object' or x -> 'endring' ->> 'medarbeider' is distinct from m::text
     ) then
    raise exception 'En gjenoppretting gjelder én medarbeider.' using errcode = '22023';
  end if;
  if exists (
    select 1 from jsonb_array_elements(endringer) x
    where x ? 'tomme' and (
      jsonb_typeof(x -> 'tomme') <> 'array' or jsonb_array_length(x -> 'tomme') > 400
      or exists (select 1 from jsonb_array_elements(x -> 'tomme') d where jsonb_typeof(d) <> 'string' or personal.som_dato(d #>> '{}') is null)
    )
  ) then
    raise exception 'Gjenopprettingen har feil form.' using errcode = '22023';
  end if;
  if g_tilstand > now() or not (
    exists (select 1 from personal.synlige_endringer(f, med_fritak) e where e.medarbeider_id = m and e.kl = g_tilstand)
    or exists (
      select 1 from personal.statusserier s join personal.statusseriehistorikk h on h.serie_id = s.id
      where s.fagmiljo_id = f and s.medarbeider_id = m and h.kl = g_tilstand
    )
  ) then
    raise exception 'Tilstanden som skal gjenopprettes, finnes ikke i historikken.' using errcode = '22023';
  end if;

  -- Det samme kallet to ganger uten noen endring imellom (#1114, A2H-06): et kall med bare nye serier har ingen
  -- revisjon som stopper det, så en ny serie ville ellers tatt over forekomstene og gitt to merker.
  if not exists (
    select 1 from jsonb_array_elements(endringer) x
    where jsonb_array_length(coalesce(x -> 'endring' -> 'celler', '[]'::jsonb)) > 0
      or jsonb_array_length(coalesce(x -> 'endring' -> 'kladd', '[]'::jsonb)) > 0
      or exists (select 1 from jsonb_array_elements(coalesce(x -> 'endring' -> 'serier', '[]'::jsonb)) s where s ->> 'art' is distinct from 'ny')
  ) and exists (
    select 1 from personal.gjenopprettinger x
    where x.fagmiljo_id = f and x.medarbeider_id = m and x.omfang = g_omfang and x.fra = g_fra
      and x.til is not distinct from g_til and x.tilstand_kl = g_tilstand and x.tilstand_foer = g_foer
      and not exists (select 1 from personal.endringer e where e.fagmiljo_id = f and e.medarbeider_id = m and e.kl > x.kl)
      and not exists (
        select 1 from personal.statusserier s join personal.statusseriehistorikk h on h.serie_id = s.id
        where s.fagmiljo_id = f and s.medarbeider_id = m and h.kl > x.kl
      )
  ) then
    raise exception 'Dette er alt gjenopprettet. Hent kalenderen på nytt.' using errcode = 'PT409';
  end if;
  -- Registreringene endringen rører, ligger i tidsrommet; fridagene rundt følger perioden (#1109).
  if exists (
    select 1 from jsonb_array_elements(endringer) x
    cross join lateral (
      select (c ->> 'dato')::date as dato from jsonb_array_elements(coalesce(x -> 'endring' -> 'celler', '[]'::jsonb)) c
      where (c ->> 'medarbeider')::uuid = m
      union all
      select personal.som_dato(d #>> '{}') from jsonb_array_elements(coalesce(x -> 'tomme', '[]'::jsonb)) d
    ) c
    where c.dato is not null and (c.dato < g_fra or c.dato > coalesce(g_til, 'infinity'::date))
      and personal.dagtype(personal.regler_for(f, c.dato), c.dato) = 'work'
  ) then
    raise exception 'Gjenopprettingen endrer dager utenfor tidsrommet.' using errcode = '22023';
  end if;

  -- Statusene medarbeideren har fra felles aktiviteter: en gjenoppretting fjerner eller erstatter dem aldri
  -- (docs/personal.md §8.7, A-REV-14). Planen utelater dagene; kontrollen til slutt holder regelen også for en
  -- plan som er regnet uten den.
  select coalesce(jsonb_agg(jsonb_build_array(o.dato, o.aktivitet_rot, o.aktivitet_dato, o.status_id)), '[]'::jsonb)
  into fra_aktivitet
  from personal.oppforinger o
  where o.medarbeider_id = m and o.aktivitet_rot is not null;

  select jsonb_agg(x - 'tomme' order by n) into rene from jsonb_array_elements(endringer) with ordinality z (x, n);
  svar := public.personal_endre_perioder_flere(f, rene);

  -- Dagene som skal stå tomme i en serie endringen skrev: forekomstene fjernes som vanlige endringer (de samme
  -- kontrollene og den samme loggføringen), og seriene i svaret leses på nytt med unntakene og revisjonene.
  select jsonb_agg(jsonb_build_object('medarbeider', o.medarbeider_id, 'dato', o.dato, 'revisjon', o.revisjon, 'status', null) order by o.dato)
  into bort
  from jsonb_array_elements(endringer) with ordinality z (x, n)
  cross join lateral jsonb_array_elements_text(coalesce(x -> 'tomme', '[]'::jsonb)) d (dato)
  join personal.oppforinger o
    on o.fagmiljo_id = f and o.medarbeider_id = m and o.dato = d.dato::date and o.dato >= personal.i_dag(f)
   and o.status_id = x -> 'endring' ->> 'status'
   and o.serie in (
     select (sv ->> 'id')::uuid from jsonb_array_elements(coalesce(svar -> (n - 1)::integer -> 'serier', '[]'::jsonb)) sv
     where jsonb_typeof(sv) = 'object'
   );
  if bort is not null then
    perform public.personal_endre_kalender_med_kladd(f, bort, '[]'::jsonb, '[]'::jsonb);
    select jsonb_agg(
      el.v || jsonb_build_object('serier', coalesce((
        select jsonb_agg(case when st.id is not null then personal.statusserie_json(st) else sv.v end order by sv.n)
        from jsonb_array_elements(coalesce(el.v -> 'serier', '[]'::jsonb)) with ordinality sv (v, n)
        left join personal.statusserier st on st.id = case when jsonb_typeof(sv.v) = 'object' then (sv.v ->> 'id')::uuid end
      ), '[]'::jsonb))
      order by el.n)
    into svar
    from jsonb_array_elements(svar) with ordinality el (v, n);
  end if;

  if exists (
    select 1 from jsonb_array_elements(fra_aktivitet) x
    where not exists (
      select 1 from personal.oppforinger o
      where o.medarbeider_id = m and o.dato = (x ->> 0)::date and o.aktivitet_rot = (x ->> 1)::uuid
        and o.aktivitet_dato = (x ->> 2)::date and o.status_id = x ->> 3
    )
  ) then
    raise exception 'En gjenoppretting erstatter ikke en status fra en felles aktivitet. Hent kalenderen på nytt og prøv igjen.'
      using errcode = '22023';
  end if;

  insert into personal.gjenopprettinger (fagmiljo_id, medarbeider_id, aktor, omfang, fra, til, tilstand_kl, tilstand_foer)
  values (f, m, (select auth.uid()), g_omfang, g_fra, g_til, g_tilstand, g_foer);
  return svar;
end;
$function$;

CREATE OR REPLACE FUNCTION public.personal_gjenopprett_aktivitet(fagmiljo uuid, serie uuid, revisjon integer, dato date)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  s personal.aktivitetsserier;
  foer jsonb;
  u personal.aktivitetsunntak;
begin
  perform personal.krev_skrivetilgang(personal_gjenopprett_aktivitet.fagmiljo, 'createActivity');
  perform intern.krev_funksjon('personal-aktiviteter', personal_gjenopprett_aktivitet.fagmiljo);
  s := personal.las_aktivitet(personal_gjenopprett_aktivitet.fagmiljo, personal_gjenopprett_aktivitet.serie, personal_gjenopprett_aktivitet.revisjon);
  select * into u from personal.aktivitetsunntak x where x.serie_id = s.id and x.dato = personal_gjenopprett_aktivitet.dato;
  if u.serie_id is null then
    raise exception 'Forekomsten følger alt serien.' using errcode = '22023';
  end if;
  if u.art = 'utlost' or exists (select 1 from personal.aktivitetsserier x where x.rot = s.rot and x.opprinnelig = u.dato) then
    raise exception 'Forekomsten står for seg selv og endres der.' using errcode = '22023';
  end if;
  foer := personal.rot_json(s.rot, false);
  delete from personal.aktivitetsunntak x where x.serie_id = s.id and x.dato = u.dato;
  return personal.logg_aktivitet(personal_gjenopprett_aktivitet.fagmiljo, s.rot, 'gjenopprettet', 'bare_denne', u.dato, foer);
end;
$function$;

CREATE OR REPLACE FUNCTION public.personal_gjenopprett_aktivitetsforekomst(fagmiljo uuid, logg bigint, foer boolean, serie uuid, dato date, revisjon integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  f constant uuid := personal_gjenopprett_aktivitetsforekomst.fagmiljo;
  meg constant uuid := (select auth.uid());
  hvilken constant date := personal_gjenopprett_aktivitetsforekomst.dato;
  fra_foer constant boolean := coalesce(personal_gjenopprett_aktivitetsforekomst.foer, false);
  l personal.aktivitetslogg;
  s personal.aktivitetsserier;
  naa personal.aktivitetsunntak;
  bilde jsonb;
  e jsonb;
  u jsonb;
  svar jsonb;
begin
  perform personal.krev_skrivetilgang(f, 'createActivity');
  perform intern.krev_funksjon('personal-aktiviteter', f);
  if hvilken is null then
    raise exception 'Gjenopprettingen har feil form.' using errcode = '22023';
  end if;
  s := personal.las_aktivitet(f, personal_gjenopprett_aktivitetsforekomst.serie, personal_gjenopprett_aktivitetsforekomst.revisjon);
  select * into l from personal.aktivitetslogg y
  where y.id = personal_gjenopprett_aktivitetsforekomst.logg and y.fagmiljo_id = f and y.rot = s.rot;
  if l.id is null then
    raise exception 'Versjonen finnes ikke i historikken.' using errcode = 'P0002';
  end if;
  -- Raden forekomsten hørte til i versjonen: den med et unntak for datoen, ellers den som gjaldt datoen.
  select x.e, x.u into e, u
  from (
    select v.e, (
      select w from jsonb_array_elements(coalesce(v.e -> 'unntak', '[]'::jsonb)) w where (w ->> 'dato')::date = hvilken limit 1
    ) as u
    from jsonb_array_elements(coalesce(case when fra_foer then l.foer else l.etter end, '[]'::jsonb)) v(e)
    where v.e ->> 'opprinnelig' is null and jsonb_typeof(v.e -> 'regel') = 'object'
  ) x
  where x.u is not null or personal.er_forekomst_i_bilderad(x.e, hvilken)
  order by (x.u is not null) desc
  limit 1;
  if e is null or u ->> 'art' = 'utlost' then
    raise exception 'Forekomsten kan ikke gjenopprettes fra denne versjonen.' using errcode = '22023';
  end if;
  if (personal.aktivitetsmyndighet('fagmiljo', f, null, personal.eierident_json(e), meg)).administrere is not true then
    raise exception 'Du kan bare gjenopprette aktiviteter du eier. Be den lokale administratoren om å gjenopprette denne.' using errcode = '42501';
  end if;
  -- Forekomsten slik den står nå: en dato i serien som ikke står for seg selv.
  select * into naa from personal.aktivitetsunntak x where x.serie_id = s.id and x.dato = hvilken;
  if naa.art = 'utlost' or exists (select 1 from personal.aktivitetsserier x where x.rot = s.rot and x.opprinnelig = hvilken) then
    raise exception 'Forekomsten står for seg selv og endres der.' using errcode = '22023';
  end if;
  if s.regel is null or not personal.er_aktivitetsdato(s, hvilken) then
    raise exception 'Forekomsten finnes ikke i serien.' using errcode = '22023';
  end if;
  if u ->> 'art' = 'endret' then
    perform personal.krev_gyldig_aktivitet(f, personal.aktivitet_fra_bilde(e, u) - 'regel', null,
      (select k.nokkel from personal.aktivitetskategorier k where k.id = s.kategori_id));
  end if;
  bilde := personal.rot_json(s.rot, false);
  delete from personal.aktivitetsunntak x where x.serie_id = s.id and x.dato = hvilken;
  if u is not null then
    perform personal.skriv_aktivitetsunntak(f, s.id, jsonb_build_array(u));
  end if;
  if cardinality(personal.ulike_aktivitetsrader(bilde, personal.rot_json(s.rot, false))) = 0 then
    raise exception 'Forekomsten står allerede slik.' using errcode = '22023';
  end if;
  begin
    svar := personal.logg_aktivitet(f, s.rot, 'gjenopprettet', 'bare_denne',
      least(coalesce(naa.ny_dato, hvilken), coalesce((u ->> 'ny_dato')::date, hvilken)), bilde);
  exception when sqlstate '23514' or sqlstate '22023' then
    raise exception 'Forekomsten går ikke sammen med det som står i serien nå. Den kan ikke gjenopprettes.' using errcode = '22023';
  end;
  insert into personal.aktivitetsgjenopprettinger (logg_id, versjon, versjon_foer, omfang)
  values ((svar ->> 'logg')::bigint, l.id, fra_foer, 'bare_denne');
  return svar;
end;
$function$;

CREATE OR REPLACE FUNCTION public.personal_gjenopprett_aktivitetsversjon(fagmiljo uuid, logg bigint, foer boolean, revisjon integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  f constant uuid := personal_gjenopprett_aktivitetsversjon.fagmiljo;
  meg constant uuid := (select auth.uid());
  l personal.aktivitetslogg;
  bilde jsonb;
  naa jsonb;
  ulike text[];
  rader text[];
  r text;
  a jsonb;
  u jsonb;
  d date;
  svar jsonb;
begin
  perform personal.krev_skrivetilgang(f, 'createActivity');
  perform intern.krev_funksjon('personal-aktiviteter', f);
  select * into l from personal.aktivitetslogg y where y.id = personal_gjenopprett_aktivitetsversjon.logg and y.fagmiljo_id = f;
  if l.id is null then
    raise exception 'Versjonen finnes ikke i historikken.' using errcode = 'P0002';
  end if;
  perform personal.las_rot(l.rot);
  if (select x.revisjon from personal.aktivitetsrotter x where x.rot = l.rot) is distinct from personal_gjenopprett_aktivitetsversjon.revisjon then
    raise exception 'Aktiviteten er endret av en annen. Den er hentet på nytt.' using errcode = 'PT409';
  end if;
  bilde := coalesce(case when coalesce(personal_gjenopprett_aktivitetsversjon.foer, false) then l.foer else l.etter end, '[]'::jsonb);
  naa := personal.rot_json(l.rot, false);
  ulike := personal.ulike_aktivitetsrader(naa, bilde);
  select coalesce(array_agg(y.id order by y.id), '{}') into rader
  from unnest(ulike) y(id)
  where not exists (
    select 1 from (values (personal.rad_i(naa, y.id)), (personal.rad_i(bilde, y.id))) x(e)
    where x.e is not null
      and (personal.aktivitetsmyndighet('fagmiljo', f, null, personal.eierident_json(x.e), meg)).administrere is not true
  );
  if cardinality(rader) = 0 and cardinality(ulike) > 0 then
    raise exception 'Du kan bare gjenopprette aktiviteter du eier. Be den lokale administratoren om å gjenopprette denne.' using errcode = '42501';
  end if;
  if cardinality(rader) = 0 then
    raise exception 'Aktiviteten står allerede slik.' using errcode = '22023';
  end if;
  -- En gjenoppretting henter alltid noe tilbake: en versjon der aktiviteten ikke fantes, er en sletting.
  if not exists (select 1 from unnest(rader) y(id) where personal.rad_i(bilde, y.id) is not null) then
    raise exception 'Aktiviteten fantes ikke i denne versjonen. Slett den i stedet.' using errcode = '22023';
  end if;
  if exists (
    select 1
    from unnest(rader) y(id)
    cross join lateral (select personal.rad_i(bilde, y.id) as e) b
    cross join jsonb_array_elements(naa) n
    where b.e is not null
      and (personal.radens_dager(b.e)).fra <= (personal.radens_dager(n)).til
      and (personal.radens_dager(n)).fra <= (personal.radens_dager(b.e)).til
      and personal.eierident_json(b.e) is distinct from personal.eierident_json(n)
  ) then
    raise exception 'Eierskapet er endret etter denne versjonen. Den kan ikke gjenopprettes.' using errcode = '22023';
  end if;
  foreach r in array rader loop
    a := personal.rad_i(bilde, r);
    continue when a is null;
    if personal.kategori_id(f, a -> 'kategori' ->> 'nokkel') is null then
      raise exception 'Kategorien aktiviteten hadde, finnes ikke lenger.' using errcode = '22023';
    end if;
    perform personal.krev_gyldig_aktivitet(f, personal.aktivitet_fra_bilde(a), null, personal.rad_i(naa, r) -> 'kategori' ->> 'nokkel');
    for u in select x from jsonb_array_elements(coalesce(a -> 'unntak', '[]'::jsonb)) x where x ->> 'art' = 'endret' loop
      perform personal.krev_gyldig_aktivitet(f, personal.aktivitet_fra_bilde(a, u), null, personal.rad_i(naa, r) -> 'kategori' ->> 'nokkel');
    end loop;
  end loop;
  -- Den første dagen endringen gjelder (som de andre kommandoene fører).
  select min((personal.radens_dager(x.e)).fra) into d
  from unnest(rader) y(id)
  cross join lateral (values (personal.rad_i(naa, y.id)), (personal.rad_i(bilde, y.id))) x(e)
  where x.e is not null;
  perform personal.skriv_aktivitetsrader(f, l.rot, bilde, rader);
  begin
    svar := personal.logg_aktivitet(f, l.rot, 'gjenopprettet', 'hele', d, naa);
  exception when sqlstate '23514' or sqlstate '22023' then
    raise exception 'Versjonen går ikke sammen med det som står i serien nå. Den kan ikke gjenopprettes.' using errcode = '22023';
  end;
  insert into personal.aktivitetsgjenopprettinger (logg_id, versjon, versjon_foer, omfang)
  values ((svar ->> 'logg')::bigint, l.id, coalesce(personal_gjenopprett_aktivitetsversjon.foer, false), 'hele');
  return svar;
end;
$function$;

CREATE OR REPLACE FUNCTION public.personal_gjenopprett_feriesak(fagmiljo uuid, sak uuid, datoer date[])
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  aktor constant uuid := (select auth.uid());
  innst jsonb;
  s personal.feriesaker;
  ds date[];
  ledige date[];
begin
  perform personal.krev_skrivetilgang(personal_gjenopprett_feriesak.fagmiljo, 'view');
  perform personal.krev_ferieansvar(personal_gjenopprett_feriesak.fagmiljo);
  if coalesce(cardinality(personal_gjenopprett_feriesak.datoer), 0) = 0 then
    raise exception 'Datoene mangler.' using errcode = '22023';
  end if;
  innst := personal.ferieoppsett(personal_gjenopprett_feriesak.fagmiljo);
  if innst is null then
    raise exception 'Fagmiljøet har ikke ferieplanlegging i oppsettet.' using errcode = '22023';
  end if;
  select * into s from personal.feriesaker x
  where x.id = personal_gjenopprett_feriesak.sak and x.fagmiljo_id = personal_gjenopprett_feriesak.fagmiljo;
  if not found then
    raise exception 'Ukjent sak.' using errcode = '22023';
  end if;

  perform set_config('personal.ferievedtak', 'ja', true);
  -- Låsene i samme rekkefølge som en endring i kalenderen: oppsettet, datoene, så ønskene.
  perform personal.las_oppsett(personal_gjenopprett_feriesak.fagmiljo);
  perform personal.las_dag(personal_gjenopprett_feriesak.fagmiljo, d) from (select distinct d from unnest(s.fjernet) d order by 1) x;
  perform personal.las_ferieonsker(s.medarbeider_id);
  select * into s from personal.feriesaker x where x.id = s.id for update;

  ds := personal.feriesak_gjenopprettbare(s);
  if ds is distinct from array(select distinct d from unnest(personal_gjenopprett_feriesak.datoer) d order by 1) then
    raise exception 'Kalenderen eller saken er endret siden den ble hentet. Hent den på nytt.' using errcode = 'PT409';
  end if;

  -- Bare de ledige datoene skrives: der ferien alt står, beholder registreringen klokkeslettet og merknaden.
  ledige := array(select d from unnest(ds) d where personal.ferie_ledig(s.medarbeider_id, d) order by d);
  if cardinality(ledige) > 0 then
    perform personal.skriv_kalender_internt(personal_gjenopprett_feriesak.fagmiljo, (
      select jsonb_agg(jsonb_build_object('medarbeider', s.medarbeider_id, 'dato', d,
          'status', personal.ferie_godkjent_status(innst, (select v.art from personal.ferievedtak v where v.id = s.vedtak_id))) order by d)
      from unnest(ledige) d));
  end if;
  insert into personal.feriegodkjenninger (medarbeider_id, dato, fagmiljo_id, vedtak_id)
  select s.medarbeider_id, d, personal_gjenopprett_feriesak.fagmiljo, s.vedtak_id from unnest(ds) d
  on conflict (medarbeider_id, dato) do update set vedtak_id = excluded.vedtak_id;

  update personal.feriesaker x
  set gjenopprettet = array(select distinct d from unnest(x.gjenopprettet || ds) d order by 1),
    avklart_kl = case when x.fjernet <@ (x.gjenopprettet || ds) then now() end,
    avklart_av = case when x.fjernet <@ (x.gjenopprettet || ds) then aktor end,
    avklart_som = case when x.fjernet <@ (x.gjenopprettet || ds) then personal.meg(personal_gjenopprett_feriesak.fagmiljo, aktor) end
  where x.id = s.id
  returning * into s;
  return personal.feriesak_json(s);
end;
$function$;

CREATE OR REPLACE FUNCTION public.personal_gjenopprett_serieforekomst(fagmiljo uuid, serie uuid, dato date, revisjon bigint)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  r constant text := personal.krev_skrivetilgang(personal_gjenopprett_serieforekomst.fagmiljo, 'editOwnStatus');
  bruker constant uuid := intern.krev_funksjon('personal-gjentakelser', personal_gjenopprett_serieforekomst.fagmiljo);
  meg constant uuid := case when not personal.kan(r, 'editCalendar') then personal.meg(personal_gjenopprett_serieforekomst.fagmiljo, bruker) end;
  s personal.statusserier;
  o personal.oppforinger;
begin
  if personal_gjenopprett_serieforekomst.dato is null or personal_gjenopprett_serieforekomst.revisjon is null then
    raise exception 'Gjentakelsen har feil form.' using errcode = '22023';
  end if;
  perform personal.las_oppsett(personal_gjenopprett_serieforekomst.fagmiljo);
  select * into s from personal.statusserier x
  where x.id = personal_gjenopprett_serieforekomst.serie and x.fagmiljo_id = personal_gjenopprett_serieforekomst.fagmiljo
  for no key update;
  if not found then
    raise exception 'Ukjent gjentakelse.' using errcode = '22023';
  end if;
  if not personal.kan(r, 'editCalendar') and s.medarbeider_id is distinct from meg then
    raise exception 'Du kan bare endre dine egne statuser.' using errcode = '42501';
  end if;
  perform personal.las_dag(s.fagmiljo_id, personal_gjenopprett_serieforekomst.dato);
  -- Dagen kan ha flere registreringer (#1028): den som skal tilbake, har seriens innhold og er ikke i en serie.
  -- Revisjonen skiller to like (to møter); uten noen med seriens innhold er det den klienten viser til.
  select x.* into o
  from personal.oppforinger x
  where x.medarbeider_id = s.medarbeider_id and x.dato = personal_gjenopprett_serieforekomst.dato
  order by exists (select 1 from personal.seriedatoer(s.id, x.dato, x.dato) t
                   where (t.status_id, t.fra_min, t.til_min, t.merknad) is not distinct from (x.status_id, x.fra_min, x.til_min, x.merknad)) desc,
           x.serie is null desc,
           x.revisjon is not distinct from personal_gjenopprett_serieforekomst.revisjon desc,
           x.id
  limit 1;
  if o.id is null or o.revisjon is distinct from personal_gjenopprett_serieforekomst.revisjon then
    raise exception 'Kalenderen er endret av en annen siden den ble hentet. Hent den på nytt.' using errcode = 'PT409';
  end if;
  if o.serie is not null or personal_gjenopprett_serieforekomst.dato < personal.i_dag(s.fagmiljo_id)
     or not exists (select 1 from personal.statusserieunntak u
                    where u.serie_id = s.id and u.dato = personal_gjenopprett_serieforekomst.dato and u.art in ('slettet', 'endret', 'utelatt', 'hoppet_over'))
     or not exists (select 1 from personal.seriedatoer(s.id, personal_gjenopprett_serieforekomst.dato, personal_gjenopprett_serieforekomst.dato) t
                    where (t.status_id, t.fra_min, t.til_min, t.merknad) is not distinct from (o.status_id, o.fra_min, o.til_min, o.merknad)) then
    raise exception 'Datoen kan ikke knyttes til gjentakelsen igjen.' using errcode = '22023';
  end if;
  perform set_config('personal.serieoperasjon', 'ja', true);
  update personal.oppforinger x set serie = s.id where x.id = o.id returning * into o;
  perform set_config('personal.serieoperasjon', '', true);
  delete from personal.statusserieunntak u where u.serie_id = s.id and u.dato = personal_gjenopprett_serieforekomst.dato;
  perform personal.ny_serierevisjon(s.id, 'gjenopprettet', personal_gjenopprett_serieforekomst.dato);
  return jsonb_build_object(
    'oppforinger', jsonb_build_array(jsonb_build_object(
      'medarbeider', o.medarbeider_id, 'dato', o.dato,
      'oppforing', personal.oppforing_json(o, personal.kan(r, 'manageExemption')),
      'alle', personal.cellens_oppforinger(o.medarbeider_id, o.dato, personal.kan(r, 'manageExemption')))),
    'serie', personal.statusserie_json(s));
end;
$function$;

CREATE OR REPLACE FUNCTION public.personal_godta_vaktforesporsel(fagmiljo uuid, bruker uuid, foresporsel uuid, avtrykk jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  fm constant uuid := personal_godta_vaktforesporsel.fagmiljo;
  meg uuid;
  f personal.vaktforesporsler;
  a personal.oppforinger;
  b personal.oppforinger;
  naa jsonb;
  endringer jsonb;
  d date;
begin
  perform personal.som_bruker(bruker);
  perform intern.krev_funksjon('personal-vaktforesporsler', fm);
  perform personal.krev_skrivetilgang(fm, 'view');
  meg := personal.meg(fm, bruker);
  select * into f from personal.vaktforesporsler x where x.id = personal_godta_vaktforesporsel.foresporsel and x.fagmiljo_id = fm;
  if not found then
    raise exception 'Finnes ikke.' using errcode = 'P0002';
  end if;
  perform personal.las_oppsett(fm);
  for d in select distinct x from unnest(array[f.dato, f.motpart_dato]) x where x is not null order by 1 loop
    perform personal.las_dag(fm, d);
  end loop;
  f := personal.krev_mottaker(fm, f.id, meg);
  select coalesce(jsonb_agg(jsonb_build_object('id', o.id, 'revisjon', o.revisjon) order by o.id), '[]'::jsonb) into naa
  from personal.oppforinger o
  where o.fagmiljo_id = fm and o.medarbeider_id in (f.initiativtaker, meg) and o.dato in (f.dato, f.motpart_dato);
  if naa is distinct from (
    select coalesce(jsonb_agg(jsonb_build_object('id', (x ->> 'id')::uuid, 'revisjon', (x ->> 'revisjon')::bigint) order by (x ->> 'id')::uuid), '[]'::jsonb)
    from jsonb_array_elements(coalesce(avtrykk, '[]'::jsonb)) x
  ) then
    raise exception 'Kalenderen er endret. Prøv igjen.' using errcode = 'PT409';
  end if;
  select * into a from personal.oppforinger o where o.id = f.oppforing_id and o.medarbeider_id = f.initiativtaker for update;
  if f.art = 'bytte' then
    select * into b from personal.oppforinger o where o.id = f.motpart_oppforing_id and o.medarbeider_id = meg for update;
  end if;
  if a.id is null or (f.art = 'bytte' and b.id is null) then
    raise exception 'Vakten er endret. Forespørselen gjelder ikke lenger.' using errcode = 'PT409';
  end if;
  perform set_config('personal.opphav', 'vaktforesporsel', true);
  endringer := jsonb_build_array(
    jsonb_build_object('medarbeider', f.initiativtaker, 'dato', a.dato, 'oppforing', a.id, 'status', null),
    jsonb_build_object('medarbeider', meg, 'dato', a.dato, 'oppforing', null, 'status', a.status_id, 'laast', a.laast));
  if f.art = 'bytte' then
    endringer := endringer || jsonb_build_array(
      jsonb_build_object('medarbeider', meg, 'dato', b.dato, 'oppforing', b.id, 'status', null),
      jsonb_build_object('medarbeider', f.initiativtaker, 'dato', b.dato, 'oppforing', null, 'status', b.status_id, 'laast', b.laast));
  end if;
  perform personal.skriv_kalender_rader(fm, endringer);
  perform personal.kladd_etter_vaktforesporsel(fm, endringer);
  if f.art = 'overtakelse' then
    update personal.vaktforesporsler x set overtatt_av = meg where x.id = f.id;
  end if;
  -- Godtatt før kollegaen var varslet: vakten hens var ikke reservert, og de andre byttene som ventet på den, faller bort.
  if f.varsles_kl is not null then
    perform personal.reserver_vakter(f.id, array[f.motpart_oppforing_id]);
  end if;
  perform personal.avslutt_vaktforesporsel(f.id, 'gjennomfort');
  select * into f from personal.vaktforesporsler x where x.id = f.id;
  return personal.vaktforesporsel_json(f, meg);
end;
$function$;

CREATE OR REPLACE FUNCTION public.personal_grunnlag(fagmiljo uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  return personal.grunnlag_json(personal_grunnlag.fagmiljo, personal.krev_tilgang(personal_grunnlag.fagmiljo, 'view'), (select auth.uid()));
end;
$function$;

CREATE OR REPLACE FUNCTION public.personal_historikk(fagmiljo uuid, fra date, til date)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  r constant text := personal.krev_tilgang(personal_historikk.fagmiljo, 'editCalendar');
  med_fritak constant boolean := personal.kan(r, 'manageExemption');
begin
  perform personal.krev_tidsrom(personal_historikk.fra, personal_historikk.til);
  return coalesce((
    select jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
      'medarbeider', x.medarbeider_id,
      'dato', x.dato,
      'kl', x.kl,
      'aktor', x.aktor,
      'aktor_navn', (select coalesce(nullif(btrim(concat_ws(' ', p.first_name, p.last_name)), ''), p.username) from public.profiles p where p.id = x.aktor),
      'foer', x.foer,
      'etter', x.etter
    )) order by x.kl desc, x.id desc)
    from personal.synlige_endringer(personal_historikk.fagmiljo, med_fritak) x
    where x.dato between personal_historikk.fra and personal_historikk.til
  ), '[]'::jsonb);
end;
$function$;

CREATE OR REPLACE FUNCTION public.personal_kalender(fagmiljo uuid, fra date, til date)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  r constant text := personal.krev_tilgang(personal_kalender.fagmiljo, 'view');
  innsyn constant boolean := personal.kan(r, 'editCalendar');
  vis_fritak constant boolean := personal.kan(r, 'manageExemption');
  vis_serie constant boolean := intern.funksjon_tilgjengelig('personal-gjentakelser', personal_kalender.fagmiljo, (select auth.uid()));
  oppforinger jsonb;
begin
  perform personal.krev_tidsrom(personal_kalender.fra, personal_kalender.til);
  if innsyn then
    -- Rollene med innsyn ser kvalifikasjonene i grunnlaget og regner dekningen selv.
    select jsonb_agg(personal.oppforing_json(o, vis_fritak, vis_serie) order by o.dato, o.medarbeider_id) into oppforinger
    from personal.oppforinger o
    where o.fagmiljo_id = personal_kalender.fagmiljo and o.dato between personal_kalender.fra and personal_kalender.til;
  else
    with o as (
      select * from personal.oppforinger x
      where x.fagmiljo_id = personal_kalender.fagmiljo and x.dato between personal_kalender.fra and personal_kalender.til
    ),
    -- Kravet regnes én gang per oppsettversjon, ferdig før det kobles til registreringene.
    krav as materialized (
      select v.fra, v.til, personal.krever_kvalifikasjon(v.regler) as statuser
      from personal.oppsettspenn(personal_kalender.fagmiljo) v
    )
    select jsonb_agg(
      personal.oppforing_json(o, vis_fritak, vis_serie)
        || case
          when k.statuser is not null and o.status_id = any (k.statuser) then
            case when personal.kvalifisert(o.medarbeider_id, o.status_id, o.dato) then '{}'::jsonb else jsonb_build_object('ukvalifisert', true) end
          else '{}'::jsonb
        end
      order by o.dato, o.medarbeider_id) into oppforinger
    from o
    left join krav k on o.dato >= k.fra and o.dato < k.til;
  end if;
  return jsonb_build_object(
    'fra', personal_kalender.fra,
    'til', personal_kalender.til,
    'grunnlagsklokke', personal.grunnlagsklokke(personal_kalender.fagmiljo),
    'oppforinger', coalesce(oppforinger, '[]'::jsonb)
  );
end;
$function$;

CREATE OR REPLACE FUNCTION public.personal_kalenderabonnement(fagmiljo uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  bruker constant uuid := (select auth.uid());
  a personal.kalenderabonnementer;
begin
  perform personal.krev_tilgang(personal_kalenderabonnement.fagmiljo, 'view');
  perform intern.krev_funksjon('personal-kalenderabonnement', personal_kalenderabonnement.fagmiljo);
  a := personal.mitt_kalenderabonnement(personal_kalenderabonnement.fagmiljo, bruker);
  return jsonb_build_object(
    'medarbeider', personal.meg(personal_kalenderabonnement.fagmiljo, bruker) is not null,
    'abonnement', case when a.id is not null then personal.kalenderabonnement_json(a) end
  );
end;
$function$;

CREATE OR REPLACE FUNCTION public.personal_kalenderabonnement_hent(nokkel_hash text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  a personal.kalenderabonnementer;
  meg uuid;
  i_dag date;
  fra date;
  til date;
  oppforinger jsonb := '[]'::jsonb;
  forlop jsonb := '[]'::jsonb;
  endringer jsonb := '{}'::jsonb;
  aktiviteter jsonb := '[]'::jsonb;
  med_aktiviteter boolean;
begin
  if nokkel_hash is null or nokkel_hash !~ '^[0-9a-f]{64}$' then
    return null;
  end if;
  select * into a from personal.kalenderabonnementer x where x.nokkel_hash = decode(personal_kalenderabonnement_hent.nokkel_hash, 'hex') for update;
  if a.id is null then
    return null;
  end if;
  if not exists (select 1 from public.medlemskap m where m.id = a.medlemskap_id and m.status = 'aktiv') then
    delete from personal.kalenderabonnementer x where x.id = a.id;
    return null;
  end if;

  -- Bremsen, før noe annet leses.
  if a.hentinger_fra is not null and a.hentinger_fra > now() - interval '10 minutes' then
    if a.hentinger >= personal.kalenderhentinger_per_vindu() then
      return jsonb_build_object('for_mange', true);
    end if;
    update personal.kalenderabonnementer x set hentinger = x.hentinger + 1 where x.id = a.id;
  else
    update personal.kalenderabonnementer x set hentinger_fra = now(), hentinger = 1 where x.id = a.id;
  end if;

  -- Fra nå som medarbeideren (bare i denne transaksjonen), så porten og
  -- kalenderens funksjoner svarer som de gjør for hen i appen.
  perform set_config('request.jwt.claims', jsonb_build_object('sub', a.bruker_id, 'role', 'authenticated')::text, true);
  perform set_config('request.jwt.claim.sub', a.bruker_id::text, true);
  begin
    perform personal.krev_tilgang(a.fagmiljo_id, 'view');
    perform intern.krev_funksjon('personal-kalenderabonnement', a.fagmiljo_id);
  exception when sqlstate '42501' or sqlstate 'P0002' then
    return null;
  end;
  meg := personal.meg(a.fagmiljo_id, a.bruker_id);
  if meg is null then
    return null;
  end if;

  -- En måned bakover og tolv fremover (høyst 400 dager, `personal.krev_tidsrom`).
  i_dag := personal.i_dag(a.fagmiljo_id);
  fra := (i_dag - interval '1 month')::date;
  til := (i_dag + interval '12 months')::date - 1;
  med_aktiviteter := (a.valg ->> 'aktiviteter')::boolean and intern.funksjon_tilgjengelig('personal-aktiviteter', a.fagmiljo_id, a.bruker_id);

  if (a.valg ->> 'vakter')::boolean or (a.valg ->> 'statuser')::boolean then
    -- Egne registreringer i den operative kalenderen, der en upublisert vakt
    -- ikke kan stå (`personal.kontroller_publisert`), uten merknad og fritak.
    select coalesce(jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
        'dato', o.dato,
        'status', o.status_id,
        'tid', case when o.fra_min is not null then jsonb_build_object('start', o.fra_min, 'end', o.til_min) end,
        'endret', o.endret_kl
        -- Flere registreringer samme dag i visningsrekkefølgen, så UID-ene for samme status samme dag er stabile (#1028).
      )) order by o.dato, personal.visningsrang(personal.regler_for(o.fagmiljo_id, o.dato), o.status_id), o.id), '[]'::jsonb)
    into oppforinger
    from personal.oppforinger o
    where o.fagmiljo_id = a.fagmiljo_id and o.medarbeider_id = meg and o.dato between fra and til
      -- En status fra en aktivitet står ikke i tillegg til aktiviteten selv (#1028 §9).
      and not (med_aktiviteter and o.aktivitet_rot is not null);
    -- Forløpene (periodene) slik kalenderen viser dem, bare egne, og med aktivitetene bare de som har en egen
    -- registrering (ikke bare statuser fra aktivitetene).
    select coalesce(jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
        'status', f ->> 'status',
        'fra', f ->> 'fra',
        'til', f ->> 'til',
        'unntak', f -> 'unntak'
      ))), '[]'::jsonb)
    into forlop
    from jsonb_array_elements(public.personal_forlop(a.fagmiljo_id, fra, til)) f
    where f ->> 'medarbeider' = meg::text
      and (not med_aktiviteter or exists (
        select 1 from personal.oppforinger o
        where o.medarbeider_id = meg and o.status_id = f ->> 'status' and o.aktivitet_rot is null
          and o.dato between (f ->> 'fra')::date and (f ->> 'til')::date));
    -- Siste endring per dag (også slettinger), så en periode som krymper,
    -- får et nytt endringstidspunkt og appene oppdaterer den.
    select coalesce(jsonb_object_agg(e.dato, e.kl), '{}'::jsonb)
    into endringer
    from (
      select x.dato, max(x.kl) as kl from personal.endringer x
      where x.fagmiljo_id = a.fagmiljo_id and x.medarbeider_id = meg and x.dato between fra - 1 and til + 1
      group by x.dato
    ) e;
  end if;

  if med_aktiviteter then
    -- Bare aktivitetene som gjelder medarbeideren etter målgruppen, ikke dem
    -- hen bare ser (`synlig`) eller administrerer; uten beskrivelse.
    select coalesce(jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
        'id', x ->> 'id',
        'dato', x ->> 'dato',
        'sluttdato', x ->> 'sluttdato',
        'fra', x -> 'fra',
        'til', x -> 'til',
        'tittel', x ->> 'tittel',
        'endret', x ->> 'endret'
      ))), '[]'::jsonb)
    into aktiviteter
    from jsonb_array_elements(public.personal_aktiviteter(a.fagmiljo_id, fra, til)) x
    where (x -> 'gjelder_meg') = 'true'::jsonb;
  end if;

  -- Når en kalenderapp sist fikk innholdet, så brukeren kan se at abonnementet virker.
  update personal.kalenderabonnementer x set sist_hentet = now() where x.id = a.id;
  return jsonb_build_object(
    'abonnement', a.id,
    'fagmiljo', a.fagmiljo_id,
    'i_dag', i_dag,
    'fra', fra,
    'til', til,
    'enhet', personal.enhet(a.fagmiljo_id),
    'valg', a.valg,
    'regelsett', coalesce((
      select jsonb_agg(personal.regelsett(o) order by o.versjon)
      from personal.oppsett o where o.fagmiljo_id = a.fagmiljo_id
    ), '[]'::jsonb),
    'oppforinger', oppforinger,
    'forlop', forlop,
    'endringer', endringer,
    'grunnendret', greatest(a.endret, (select max(o.lagret_kl) from personal.oppsett o where o.fagmiljo_id = a.fagmiljo_id)),
    'aktiviteter', aktiviteter
  );
end;
$function$;

CREATE OR REPLACE FUNCTION public.personal_kan(fagmiljo uuid, handlinger text[])
 RETURNS text[]
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform personal.krev_tilgang(personal_kan.fagmiljo, 'view');
  return array(
    select h from unnest(coalesce(personal_kan.handlinger, '{}')) with ordinality as u(h, nr)
    where personal.har_handling(personal_kan.fagmiljo, (select auth.uid()), h)
    order by nr
  );
end;
$function$;

CREATE OR REPLACE FUNCTION public.personal_kladd(fagmiljo uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform personal.krev_tilgang(personal_kladd.fagmiljo, 'editCalendar');
  return personal.kladd_json(personal_kladd.fagmiljo);
end;
$function$;

CREATE OR REPLACE FUNCTION public.personal_kvitter_feriebeskjeder(fagmiljo uuid, beskjeder uuid[])
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  n integer;
begin
  perform intern.krev_funksjon('personal-ferie', personal_kvitter_feriebeskjeder.fagmiljo);
  perform personal.krev_tilgang(personal_kvitter_feriebeskjeder.fagmiljo, 'view');
  update personal.feriebeskjeder b set kvittert_kl = now()
  where b.id = any (personal_kvitter_feriebeskjeder.beskjeder)
    and b.fagmiljo_id = personal_kvitter_feriebeskjeder.fagmiljo
    and b.medarbeider_id = personal.meg(personal_kvitter_feriebeskjeder.fagmiljo, (select auth.uid()))
    and b.kvittert_kl is null;
  get diagnostics n = row_count;
  return n;
end;
$function$;

CREATE OR REPLACE FUNCTION public.personal_lagre_forslag(fagmiljo uuid, bruker uuid, forventet_revisjon bigint, endringer jsonb, forslag jsonb, avtrykk text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  f constant uuid := personal_lagre_forslag.fagmiljo;
  e constant jsonb := personal_lagre_forslag.endringer;
  inn constant jsonb := personal_lagre_forslag.forslag;
  periode_fra date;
  periode_til date;
  tillat boolean;
  kladd personal.kladder;
  start date;
  rolle text;
begin
  perform personal.som_bruker(personal_lagre_forslag.bruker);
  -- Rollen står til lagringen er ferdig (tilgangslåsen); svaret til nettleseren filtreres etter den.
  rolle := personal.krev_skrivetilgang(f, 'editCalendar');
  if jsonb_typeof(e) is distinct from 'array' then
    raise exception 'Endringene må være en liste.' using errcode = '22023';
  end if;
  if jsonb_typeof(inn) is distinct from 'object' or jsonb_typeof(inn -> 'request') is distinct from 'object'
     or coalesce(inn -> 'request' ->> 'from', '') !~ '^\d{4}-\d{2}-\d{2}$' or coalesce(inn -> 'request' ->> 'to', '') !~ '^\d{4}-\d{2}-\d{2}$'
     or coalesce(inn -> 'request' ->> 'mode', '') not in ('repair', 'new')
     or coalesce(jsonb_typeof(inn -> 'request' -> 'allowPublished'), 'boolean') <> 'boolean'
     or coalesce(inn ->> 'grunnlagFra', '') !~ '^\d{4}-\d{2}-\d{2}$' or coalesce(inn ->> 'grunnlagTil', '') !~ '^\d{4}-\d{2}-\d{2}$'
     or coalesce(jsonb_typeof(inn -> 'notater'), 'array') <> 'array'
     or coalesce(personal_lagre_forslag.avtrykk, '') !~ '^[0-9a-f]{32}$' then
    raise exception 'Forslaget har feil form.' using errcode = '22023';
  end if;

  perform personal.las_oppsett(f, eksklusiv => true);
  perform personal.las_dag(f, s.d)
  from (select distinct (x ->> 'dato')::date as d from jsonb_array_elements(e) x order by 1) s;
  perform personal.las_kladd(f);

  select * into kladd from personal.kladder k where k.fagmiljo_id = f;
  if kladd.revisjon is distinct from personal_lagre_forslag.forventet_revisjon then
    raise exception 'Kladden er endret mens forslaget ble laget. Lag forslaget på nytt.' using errcode = 'PT409';
  end if;
  if personal.avtrykk(personal.forslagsgrunnlag(f, (inn ->> 'grunnlagFra')::date, (inn ->> 'grunnlagTil')::date))
     is distinct from personal_lagre_forslag.avtrykk then
    raise exception 'Kalenderen er endret mens forslaget ble laget. Lag forslaget på nytt.' using errcode = 'PT409';
  end if;

  periode_fra := greatest(personal.i_dag(f), (inn -> 'request' ->> 'from')::date);
  periode_til := (inn -> 'request' ->> 'to')::date;
  tillat := coalesce((inn -> 'request' ->> 'allowPublished')::boolean, false);
  if periode_til < periode_fra then
    raise exception 'Perioden er passert.' using errcode = '22023';
  end if;
  if kladd.id is not null then
    start := greatest(personal.i_dag(f), kladd.fra);
    if start <= kladd.til and (periode_fra > start or periode_til < kladd.til) then
      raise exception 'Kladden gjelder % til %. Et nytt forslag må dekke hele kladden fra i dag, så hele kladden vurderes på nytt. Velg en periode som dekker den, eller avbryt kladden først.',
        to_char(start, 'DD.MM.YYYY'), to_char(kladd.til, 'DD.MM.YYYY') using errcode = '22023';
    end if;
    if kladd.tillat_publisert and not tillat then
      raise exception 'Kladden har lov til å endre publisert plan. Tillat endringer i publisert plan også for det nye forslaget, eller avbryt kladden først.'
        using errcode = '22023';
    end if;
  end if;
  if kladd.id is null then
    insert into personal.kladder (fagmiljo_id, fra, til, tillat_publisert, opprettet_av, endret_av)
    values (f, periode_fra, periode_til, tillat, personal_lagre_forslag.bruker, personal_lagre_forslag.bruker)
    returning * into kladd;
  else
    update personal.kladder k set
      fra = least(k.fra, periode_fra),
      til = greatest(k.til, periode_til),
      tillat_publisert = tillat
    where k.id = kladd.id;
  end if;

  if jsonb_array_length(e) > 0 then
    -- Cellene er fordelingens egne (`kladdceller.fra_forslag`, #955).
    perform set_config('personal.opphav', 'fordeling', true);
    perform personal.endre_kladd(f, e, 5000);
    perform set_config('personal.opphav', '', true);
  end if;
  update personal.kladder k set
    forslag = jsonb_build_object(
      'request', inn -> 'request',
      'notater', coalesce(inn -> 'notater', '[]'::jsonb),
      'grunnlagFra', inn -> 'grunnlagFra',
      'grunnlagTil', inn -> 'grunnlagTil',
      'laget', now()
    ),
    forslag_avtrykk = personal_lagre_forslag.avtrykk
  where k.id = kladd.id;
  -- Ny revisjon; kladden står også uten celler, med forslaget.
  perform personal.etter_kladdendring(kladd.id);
  return personal.kladd_json(f) || jsonb_build_object('rolle', rolle);
end;
$function$;

CREATE OR REPLACE FUNCTION public.personal_lagre_kalenderabonnement(fagmiljo uuid, valg jsonb, ny_lenke boolean, forventet timestamp with time zone)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  bruker constant uuid := (select auth.uid());
  feil text;
  medlem uuid;
  a personal.kalenderabonnementer;
  nokkel text;
begin
  perform personal.krev_skrivetilgang(personal_lagre_kalenderabonnement.fagmiljo, 'view');
  perform intern.krev_funksjon('personal-kalenderabonnement', personal_lagre_kalenderabonnement.fagmiljo);
  if personal.meg(personal_lagre_kalenderabonnement.fagmiljo, bruker) is null then
    raise exception 'Du er ikke medarbeider i kalenderen, så det er ingenting å abonnere på.' using errcode = '22023';
  end if;
  feil := personal.abonnementsvalg_feil(personal_lagre_kalenderabonnement.valg);
  if feil is not null then
    raise exception '%', feil using errcode = '22023';
  end if;
  select m.id into medlem from public.medlemskap m
  where m.bruker_id = bruker and m.fagmiljo_id = personal_lagre_kalenderabonnement.fagmiljo and m.status = 'aktiv';
  -- Et abonnement fra et tidligere medlemskap gjelder ikke (utløseren sletter det; dette er for sikkerhets skyld).
  delete from personal.kalenderabonnementer x
  where x.fagmiljo_id = personal_lagre_kalenderabonnement.fagmiljo and x.bruker_id = bruker and x.medlemskap_id is distinct from medlem;
  select * into a from personal.kalenderabonnementer x
  where x.fagmiljo_id = personal_lagre_kalenderabonnement.fagmiljo and x.bruker_id = bruker
  for update;
  if a.endret is distinct from personal_lagre_kalenderabonnement.forventet then
    raise exception 'Abonnementet er endret i et annet vindu siden det ble hentet. Valgene er hentet på nytt; se over dem og lagre igjen.' using errcode = 'PT409';
  end if;
  if a.id is null or personal_lagre_kalenderabonnement.ny_lenke then
    nokkel := personal.ny_kalendernokkel();
  end if;
  if a.id is null then
    insert into personal.kalenderabonnementer (fagmiljo_id, bruker_id, medlemskap_id, nokkel_hash, valg)
    values (personal_lagre_kalenderabonnement.fagmiljo, bruker, medlem, personal.kalendernokkel_hash(nokkel), personal_lagre_kalenderabonnement.valg)
    returning * into a;
  else
    update personal.kalenderabonnementer x set
      valg = personal_lagre_kalenderabonnement.valg,
      endret = now(),
      nokkel_hash = coalesce(personal.kalendernokkel_hash(nokkel), x.nokkel_hash),
      lenke_laget = case when nokkel is not null then now() else x.lenke_laget end,
      sist_hentet = case when nokkel is not null then null else x.sist_hentet end,
      hentinger_fra = case when nokkel is not null then null else x.hentinger_fra end,
      hentinger = case when nokkel is not null then 0 else x.hentinger end
    where x.id = a.id
    returning * into a;
  end if;
  return jsonb_build_object('abonnement', personal.kalenderabonnement_json(a))
    || case when nokkel is not null then jsonb_build_object('nokkel', nokkel) else '{}'::jsonb end;
end;
$function$;

CREATE OR REPLACE FUNCTION public.personal_lagre_oppsett(fagmiljo uuid, oppsett jsonb, forventet_versjon integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  aktor uuid;
  enhet jsonb := personal_lagre_oppsett.oppsett -> 'enhet';
  regler jsonb := personal_lagre_oppsett.oppsett -> 'regler';
  feil text[];
  forrige personal.oppsett;
  ny personal.oppsett;
  fjernet text;
begin
  perform personal.krev_skrivetilgang(personal_lagre_oppsett.fagmiljo, 'editRules');
  aktor := (select auth.uid());
  if jsonb_typeof(personal_lagre_oppsett.oppsett) is distinct from 'object'
     or (select array_agg(k order by k) from jsonb_object_keys(personal_lagre_oppsett.oppsett) k) is distinct from array['enhet', 'regler'] then
    raise exception 'Oppsettet har feil form: det må ha enheten og reglene.' using errcode = '22023';
  end if;
  feil := personal.feltfeil(enhet, '{"timeZone": "string", "workYearStartMonth": "number", "hideWeekendsByDefault": "boolean"}', '{}', 'enheten');
  if cardinality(feil) = 0 and (enhet ->> 'workYearStartMonth') not in ('1', '2', '3', '4', '5', '6', '7', '8', '9', '10', '11', '12') then
    feil := array['Arbeidsåret må starte i en måned fra 1 til 12.'];
  end if;
  if cardinality(feil) > 0 then
    raise exception '%', array_to_string(feil, ' ') using errcode = '22023';
  end if;
  feil := personal.oppsettfeil(regler);
  if cardinality(feil) > 0 then
    raise exception '%', array_to_string(feil, ' ') using errcode = '22023';
  end if;

  perform personal.las_oppsett(personal_lagre_oppsett.fagmiljo, eksklusiv => true);
  forrige := personal.gjeldende_oppsett(personal_lagre_oppsett.fagmiljo);
  if forrige.versjon is distinct from personal_lagre_oppsett.forventet_versjon then
    raise exception 'Oppsettet er endret av en annen. Hent det på nytt.' using errcode = 'PT409';
  end if;
  select s into fjernet from personal.statuser_i_bruk(personal_lagre_oppsett.fagmiljo) s
  where not exists (select 1 from jsonb_array_elements(regler -> 'statuses') x where x ->> 'id' = s)
  order by s limit 1;
  if fjernet is not null then
    raise exception '«%» er i bruk og kan ikke fjernes.',
      coalesce((select x ->> 'name' from jsonb_array_elements(forrige.regler -> 'statuses') x where x ->> 'id' = fjernet limit 1), fjernet)
      using errcode = '22023';
  end if;

  -- I `repeatable read` ser kommandoen ikke en versjon som er lagret imens, og
  -- møter den først som en ny versjon med samme nummer: også det er en konflikt.
  begin
    insert into personal.oppsett (fagmiljo_id, versjon, gjelder_fra, tidssone, arbeidsaar_start, skjul_helg, regler, lagret_av)
    values (
      personal_lagre_oppsett.fagmiljo,
      coalesce(forrige.versjon, 0) + 1,
      (now() at time zone coalesce(forrige.tidssone, enhet ->> 'timeZone'))::date,
      enhet ->> 'timeZone',
      (enhet ->> 'workYearStartMonth')::smallint,
      (enhet -> 'hideWeekendsByDefault')::boolean,
      regler,
      aktor
    )
    returning * into ny;
  exception when unique_violation then
    raise exception 'Oppsettet er endret av en annen. Hent det på nytt.' using errcode = 'PT409';
  end;
  return personal.regelsett(ny);
end;
$function$;

CREATE OR REPLACE FUNCTION public.personal_lagre_paaminnelser(fagmiljo uuid, paaminnelser jsonb, forventet_versjon text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  meg constant uuid := (select auth.uid());
  feil text[];
begin
  perform personal.krev_skrivetilgang(personal_lagre_paaminnelser.fagmiljo, 'view');
  perform personal.las_oppsett(personal_lagre_paaminnelser.fagmiljo);
  perform personal.las_paaminnelser(personal_lagre_paaminnelser.fagmiljo, meg, true);
  if personal.paaminnelsesversjon(personal_lagre_paaminnelser.fagmiljo, meg) is distinct from personal_lagre_paaminnelser.forventet_versjon then
    raise exception 'Påminnelsene er endret et annet sted. Valgene er hentet på nytt.' using errcode = 'PT409';
  end if;
  feil := personal.paaminnelsesfeil(
    personal_lagre_paaminnelser.paaminnelser,
    array(select x ->> 'status' from jsonb_array_elements(personal.oppgaver_json(personal_lagre_paaminnelser.fagmiljo)) x)
  );
  if cardinality(feil) > 0 then
    raise exception '%', array_to_string(feil, ' ') using errcode = '22023';
  end if;
  delete from personal.paaminnelser p where p.fagmiljo_id = personal_lagre_paaminnelser.fagmiljo and p.bruker_id = meg;
  insert into personal.paaminnelser (fagmiljo_id, bruker_id, status_id, dager_foer, kl)
  select personal_lagre_paaminnelser.fagmiljo, meg, x.status, x.dager, x.kl::time
  from jsonb_to_recordset(personal_lagre_paaminnelser.paaminnelser) x (status text, dager smallint, kl text);
  perform personal.planlegg_paaminnelser(personal_lagre_paaminnelser.fagmiljo, meg);
  return personal.paaminnelsessvar(personal_lagre_paaminnelser.fagmiljo, meg);
end;
$function$;

CREATE OR REPLACE FUNCTION public.personal_lagre_regler(fagmiljo uuid, oppsett jsonb, forventet_versjon integer, forventet_stempel text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform personal.krev_skrivetilgang(personal_lagre_regler.fagmiljo, 'editRules');
  perform personal.las_oppsett(personal_lagre_regler.fagmiljo, eksklusiv => true);
  if (personal.gjeldende_oppsett(personal_lagre_regler.fagmiljo)).versjon is distinct from personal_lagre_regler.forventet_versjon then
    raise exception 'Oppsettet er endret av en annen. Hent det på nytt.' using errcode = 'PT409';
  end if;
  if personal.virkningsstempel(personal_lagre_regler.fagmiljo) is distinct from personal_lagre_regler.forventet_stempel then
    raise exception 'Kalenderen er endret siden virkningen ble regnet ut. Se den nye virkningen før du lagrer.' using errcode = 'PT412';
  end if;
  return public.personal_lagre_oppsett(personal_lagre_regler.fagmiljo, personal_lagre_regler.oppsett, personal_lagre_regler.forventet_versjon);
end;
$function$;

CREATE OR REPLACE FUNCTION public.personal_lagre_statusserie(fagmiljo uuid, medarbeider uuid, deler jsonb, kilde jsonb, utelat jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  r constant text := personal.krev_skrivetilgang(personal_lagre_statusserie.fagmiljo, 'editOwnStatus');
  -- I tillegg funksjonen, med det samme svaret som for noe som ikke finnes.
  bruker constant uuid := intern.krev_funksjon('personal-gjentakelser', personal_lagre_statusserie.fagmiljo);
  meg constant uuid := case when not personal.kan(r, 'editCalendar') then personal.meg(personal_lagre_statusserie.fagmiljo, bruker) end;
  m personal.medarbeidere;
  nye personal.statusseriedeler[];
  bort constant date[] := personal.les_utelat(utelat);
  k constant jsonb := personal.les_kilde(kilde);
  s personal.statusserier;
begin
  perform personal.las_oppsett(personal_lagre_statusserie.fagmiljo);
  select * into m from personal.medarbeidere x
  where x.id = personal_lagre_statusserie.medarbeider and x.fagmiljo_id = personal_lagre_statusserie.fagmiljo;
  if not found then
    raise exception 'Ukjent medarbeider.' using errcode = '22023';
  end if;
  if not personal.kan(r, 'editCalendar') and m.id is distinct from meg then
    raise exception 'Du kan bare endre dine egne statuser.' using errcode = '42501';
  end if;
  nye := personal.les_seriedeler(personal_lagre_statusserie.fagmiljo, deler, '{}');
  if cardinality(nye) = 0 then
    raise exception 'Gjentakelsen har feil form.' using errcode = '22023';
  end if;
  if nye[1].fra < personal.i_dag(m.fagmiljo_id) then
    raise exception 'En gjentakelse kan bare begynne i dag eller senere.' using errcode = '22023';
  end if;
  -- Også når den første datoen er forbi horisonten og ingen dato prøves ennå.
  if not personal.aktiv_fremover(m, personal.i_dag(m.fagmiljo_id)) then
    raise exception 'Medarbeideren er ikke med i planleggingen fremover.' using errcode = '22023';
  end if;
  -- #1109 (A3-01, A3-02): den samme perioden eller gjentakelsen sendt på nytt (dobbeltklikk, nytt forsøk etter et
  -- tapt svar, to faner) gjentas ikke. En serie for medarbeideren som står nøyaktig slik denne lagringen ville
  -- gitt (de samme delene, unntak bare på datoene som utelates, og registreringene skrevet, eller ingen å skrive
  -- ennå), er svaret. Ellers ville den nye serien overtatt registreringene, og den gamle stått igjen uten og
  -- skrevet statusen tilbake senere. En serie uten registreringer er ikke svaret: da prøves lagringen som vanlig.
  select y.* into s from personal.statusserier y
  where y.medarbeider_id = m.id and y.fagmiljo_id = m.fagmiljo_id
    and array(select row(d.fra, d.til, d.anker, d.status_id, d.fra_min, d.til_min, d.merknad, d.regel)::text
              from personal.statusseriedeler d where d.serie_id = y.id order by d.fra)
      = array(select row(d.fra, d.til, d.anker, d.status_id, d.fra_min, d.til_min, d.merknad, d.regel)::text
              from unnest(nye) d order by d.fra)
    and array(select u.dato from personal.statusserieunntak u where u.serie_id = y.id order by u.dato)
      = array(select distinct x from unnest(bort) x order by x)
    and (nye[1].fra > y.materialisert_til or exists (select 1 from personal.oppforinger o where o.serie = y.id))
  order by y.id
  limit 1;
  if found then
    return jsonb_build_object('serie', personal.statusserie_json(s));
  end if;
  insert into personal.statusserier (fagmiljo_id, medarbeider_id, materialisert_til, laget_av, endret_av)
  values (m.fagmiljo_id, m.id, personal.seriehorisont(m.fagmiljo_id), bruker, bruker)
  returning * into s;
  perform set_config('personal.sammenslatt', '', true);
  s := personal.sett_seriedeler(s, nye, null, null, bort, k, meg);
  return jsonb_build_object('serie', personal.etter_serieskriving(s, '{}'));
end;
$function$;

CREATE OR REPLACE FUNCTION public.personal_lagre_vaktandel(fagmiljo uuid, medarbeider uuid, vaktandel jsonb, forventet_revisjon bigint)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  m personal.medarbeidere;
  feil text[];
  foer jsonb;
begin
  perform personal.krev_skrivetilgang(personal_lagre_vaktandel.fagmiljo, 'editDutyShare');
  feil := personal.vaktandelfeil(personal_lagre_vaktandel.vaktandel);
  if cardinality(feil) > 0 then
    raise exception '%', array_to_string(feil, ' ') using errcode = '22023';
  end if;
  m := personal.las_medarbeider(personal_lagre_vaktandel.fagmiljo, personal_lagre_vaktandel.medarbeider, personal_lagre_vaktandel.forventet_revisjon);
  foer := coalesce((select v.plan from personal.vaktandeler v where v.medarbeider_id = m.id), '{"ordinary": [], "temporary": []}'::jsonb);
  if personal.vaktandel_endrer_fortid(foer, personal_lagre_vaktandel.vaktandel, personal.i_dag(m.fagmiljo_id)) then
    raise exception '%', personal.vaktandel_fortidsmelding() using errcode = '22023';
  end if;
  if foer is distinct from personal_lagre_vaktandel.vaktandel then
    -- Ikke `on conflict`: utløseren for en innsetting ville da prøvd planen
    -- mot en tom plan før konflikten. Medarbeideren er låst, så ingen andre
    -- setter inn imens.
    update personal.vaktandeler v set plan = personal_lagre_vaktandel.vaktandel where v.medarbeider_id = m.id;
    if not found then
      insert into personal.vaktandeler (medarbeider_id, plan) values (m.id, personal_lagre_vaktandel.vaktandel);
    end if;
    update personal.medarbeidere x set revisjon = x.revisjon + 1 where x.id = m.id returning * into m;
    perform personal.logg_innstilling(m, 'vaktandel', foer, personal_lagre_vaktandel.vaktandel);
  end if;
  return personal.innstillinger_json(m);
end;
$function$;

CREATE OR REPLACE FUNCTION public.personal_medlemmer(fagmiljo uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform personal.krev_tilgang(personal_medlemmer.fagmiljo, 'managePlanners');
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'bruker', x.bruker_id,
      'navn', x.navn,
      'vaktplanansvarlig', personal.er_vaktplanansvarlig(personal_medlemmer.fagmiljo, x.bruker_id)
    ) order by x.navn, x.bruker_id)
    from (
      select m.bruker_id, coalesce(nullif(btrim(concat_ws(' ', p.first_name, p.last_name)), ''), p.username) as navn
      from public.medlemskap m join public.profiles p on p.id = m.bruker_id
      where m.fagmiljo_id = personal_medlemmer.fagmiljo and m.status = 'aktiv'
    ) x
  ), '[]'::jsonb);
end;
$function$;

CREATE OR REPLACE FUNCTION public.personal_omgjor_ferievedtak(fagmiljo uuid, vedtak uuid, beslutning text, datoer date[])
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  aktor constant uuid := (select auth.uid());
  som uuid;
  innst jsonb;
  v personal.ferievedtak;
  ds date[];
  ny uuid;
  godkjent_status text;
begin
  perform personal.krev_skrivetilgang(personal_omgjor_ferievedtak.fagmiljo, 'view');
  perform personal.krev_ferieansvar(personal_omgjor_ferievedtak.fagmiljo);
  if personal_omgjor_ferievedtak.beslutning is null or personal_omgjor_ferievedtak.beslutning not in ('godkjent', 'avvist', 'ikke_vurdert') then
    raise exception 'Ukjent beslutning.' using errcode = '22023';
  end if;
  innst := personal.ferieoppsett(personal_omgjor_ferievedtak.fagmiljo);
  if innst is null then
    raise exception 'Fagmiljøet har ikke ferieplanlegging i oppsettet.' using errcode = '22023';
  end if;
  select * into v from personal.ferievedtak x
  where x.id = personal_omgjor_ferievedtak.vedtak and x.fagmiljo_id = personal_omgjor_ferievedtak.fagmiljo;
  if not found then
    raise exception 'Ukjent vedtak.' using errcode = '22023';
  end if;
  if v.beslutning = personal_omgjor_ferievedtak.beslutning then
    raise exception 'Vedtaket har alt den beslutningen.' using errcode = '22023';
  end if;
  -- Statusen datoene har som godkjent: feriestatusen, eller den andre statusen leder godkjente (#1236).
  godkjent_status := personal.ferie_godkjent_status(innst, v.art);

  perform set_config('personal.ferievedtak', 'ja', true);
  -- Låsene i samme rekkefølge som en endring i kalenderen: oppsettet, datoene, så ønskene.
  perform personal.las_oppsett(personal_omgjor_ferievedtak.fagmiljo);
  perform personal.las_dag(personal_omgjor_ferievedtak.fagmiljo, d) from (select distinct d from unnest(v.datoer) d order by 1) x;
  perform personal.las_ferieonsker(v.medarbeider_id);
  select * into v from personal.ferievedtak x where x.id = v.id for update;
  if v.opphevet_kl is not null then
    raise exception 'Vedtaket er alt omgjort. Hent arkivet på nytt.' using errcode = 'PT409';
  end if;
  ds := personal.ferie_omgjorbare(v);
  if ds is distinct from array(select distinct d from unnest(personal_omgjor_ferievedtak.datoer) d order by 1) then
    raise exception 'Kalenderen er endret siden arkivet ble hentet. Hent det på nytt.' using errcode = 'PT409';
  end if;
  if cardinality(ds) = 0 then
    raise exception 'Ingen av dagene kan endres: kalenderen er endret siden vedtaket.' using errcode = '22023';
  end if;

  som := personal.meg(personal_omgjor_ferievedtak.fagmiljo, aktor);
  update personal.ferievedtak x set opphevet_kl = now(), opphevet_av = aktor, opphevet_som = som where x.id = v.id;

  if v.beslutning = 'godkjent' then
    delete from personal.feriegodkjenninger g where g.vedtak_id = v.id and g.dato = any (ds);
    update personal.feriesaker s set avklart_kl = now(), avklart_av = aktor, avklart_som = som
    where s.vedtak_id = v.id and s.avklart_kl is null;
    if personal_omgjor_ferievedtak.beslutning = 'avvist' then
      -- Fjernet som en avvisning (`ferieavslag` i loggen, skjult i historikken for andre).
      perform personal.ferie_avvis(personal_omgjor_ferievedtak.fagmiljo, (
        select jsonb_agg(jsonb_build_object('medarbeider', o.medarbeider_id, 'dato', o.dato, 'oppforing', o.id, 'revisjon', o.revisjon, 'status', null)
          order by o.dato)
        from personal.oppforinger o
        where o.medarbeider_id = v.medarbeider_id and o.dato = any (ds) and o.status_id = godkjent_status));
      ny := personal.ferie_vedta(personal_omgjor_ferievedtak.fagmiljo, v.medarbeider_id, v.art, 'avvist', ds, null, v.id);
    elsif v.art = 'onske' then
      perform personal.skriv_kalender_internt(personal_omgjor_ferievedtak.fagmiljo, (
        select jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
            'medarbeider', o.medarbeider_id, 'dato', o.dato, 'oppforing', o.id, 'revisjon', o.revisjon, 'status', innst ->> 'wishStatus',
            'tid', case when o.fra_min is not null then jsonb_build_object('start', o.fra_min, 'end', o.til_min) end,
            'merknad', o.merknad, 'laast', o.laast))
          order by o.dato)
        from personal.oppforinger o
        where o.medarbeider_id = v.medarbeider_id and o.dato = any (ds) and o.status_id = godkjent_status));
    end if;
  else
    update personal.ferieavslag a set slettet_kl = coalesce(a.slettet_kl, now()) where a.vedtak_id = v.id;
    -- Det avslaget ga tilbake, går ut; så legges hver registrering inn som ny (registreringsformen).
    perform personal.skriv_kalender_internt(personal_omgjor_ferievedtak.fagmiljo, (
      select jsonb_agg(y.endring order by y.dato, y.nr)
      from (
        select o.dato, 0::bigint as nr,
          jsonb_build_object('medarbeider', o.medarbeider_id, 'dato', o.dato, 'oppforing', o.id, 'revisjon', o.revisjon, 'status', null) as endring
        from personal.oppforinger o
        where o.medarbeider_id = v.medarbeider_id and o.dato = any (ds) and o.aktivitet_rot is null
        union all
        select d, coalesce(e.id, 1),
          jsonb_strip_nulls(jsonb_build_object('tid', e.foer -> 'tid', 'merknad', e.foer -> 'merknad', 'laast', e.foer -> 'laast'))
          || jsonb_build_object('medarbeider', v.medarbeider_id, 'dato', d, 'oppforing', null, 'revisjon', null, 'status',
            case when personal_omgjor_ferievedtak.beslutning = 'godkjent' or v.art <> 'onske' then godkjent_status else innst ->> 'wishStatus' end)
        from unnest(ds) d
        left join personal.endringer e
          on e.fagmiljo_id = v.fagmiljo_id and e.medarbeider_id = v.medarbeider_id and e.dato = d
         and e.opphav = 'ferieavslag' and e.etter is null and e.kl = v.vedtatt_kl
      ) y));
    if personal_omgjor_ferievedtak.beslutning = 'godkjent' then
      ny := personal.ferie_vedta(personal_omgjor_ferievedtak.fagmiljo, v.medarbeider_id, v.art, 'godkjent', ds, null, v.id);
    end if;
  end if;
  return jsonb_build_object('vedtak', ny, 'datoer', to_jsonb(ds));
end;
$function$;

CREATE OR REPLACE FUNCTION public.personal_opprett_aktivitet(fagmiljo uuid, aktivitet jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  meg constant uuid := (select auth.uid());
  s personal.aktivitetsserier;
begin
  perform personal.krev_skrivetilgang(personal_opprett_aktivitet.fagmiljo, 'createActivity');
  perform intern.krev_funksjon('personal-aktiviteter', personal_opprett_aktivitet.fagmiljo);
  perform personal.krev_gyldig_aktivitet(personal_opprett_aktivitet.fagmiljo, personal_opprett_aktivitet.aktivitet, null);
  s.id := gen_random_uuid();
  s.rot := s.id;
  s.omfang_type := 'fagmiljo';
  s.fagmiljo_id := personal_opprett_aktivitet.fagmiljo;
  s.eier := meg;
  -- I et testmiljø: medarbeideren fra «Vis som», så eierskapet følger den og ikke bare kontoen.
  s.eier_som := personal.simulert_medarbeider(personal_opprett_aktivitet.fagmiljo, meg);
  s.opprettet_av := meg;
  s.opprettet_kl := now();
  s := personal.med_aktivitet(s, personal_opprett_aktivitet.fagmiljo, personal_opprett_aktivitet.aktivitet);
  insert into personal.aktivitetsserier select s.*;
  return personal.logg_aktivitet(personal_opprett_aktivitet.fagmiljo, s.rot, 'opprettet', null, s.start, null);
end;
$function$;

CREATE OR REPLACE FUNCTION public.personal_opprett_vaktforesporsel(fagmiljo uuid, bruker uuid, foresporsel jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  fm constant uuid := personal_opprett_vaktforesporsel.fagmiljo;
  art constant text := foresporsel ->> 'art';
  meg uuid;
  a personal.oppforinger;
  b personal.oppforinger;
  grense date;
  i_dag date;
  f personal.vaktforesporsler;
  d date;
begin
  perform personal.som_bruker(bruker);
  perform intern.krev_funksjon('personal-vaktforesporsler', fm);
  perform personal.krev_skrivetilgang(fm, 'view');
  meg := personal.meg(fm, bruker);
  if meg is null then
    raise exception 'Du kan bare spørre om dine egne vakter.' using errcode = '42501';
  end if;
  if art is null or art not in ('overtakelse', 'bytte') or jsonb_typeof(foresporsel -> 'sluttfrist') is distinct from 'string'
     or (art = 'bytte') <> (foresporsel ? 'motpart_oppforing')
     or (foresporsel ? 'varsling' and (art <> 'bytte' or foresporsel ? 'mottaker')) then
    raise exception 'Forespørselen har feil form.' using errcode = '22023';
  end if;
  select * into a from personal.oppforinger o where o.id = (foresporsel ->> 'oppforing')::uuid and o.fagmiljo_id = fm;
  if art = 'bytte' then
    select * into b from personal.oppforinger o where o.id = (foresporsel ->> 'motpart_oppforing')::uuid and o.fagmiljo_id = fm;
  end if;
  if a.id is null or (art = 'bytte' and b.id is null) then
    raise exception 'Vakten er endret. Hent kalenderen på nytt.' using errcode = 'PT409';
  end if;
  perform personal.las_oppsett(fm);
  for d in select distinct x from unnest(array[a.dato, b.dato]) x where x is not null order by 1 loop
    perform personal.las_dag(fm, d);
  end loop;
  select * into a from personal.oppforinger o where o.id = a.id for update;
  if art = 'bytte' then
    select * into b from personal.oppforinger o where o.id = b.id for update;
  end if;
  if a.id is null or a.revisjon <> (foresporsel ->> 'revisjon')::bigint
     or (art = 'bytte' and (b.id is null or b.revisjon <> (foresporsel ->> 'motpart_revisjon')::bigint)) then
    raise exception 'Vakten er endret. Hent kalenderen på nytt.' using errcode = 'PT409';
  end if;
  if a.medarbeider_id <> meg then
    raise exception 'Du kan bare spørre om dine egne vakter.' using errcode = '42501';
  end if;
  grense := personal.publisert_til(fm);
  i_dag := personal.i_dag(fm);
  if a.dato < i_dag or grense is null or a.dato > grense
     or (art = 'bytte' and (b.dato < i_dag or b.dato > grense or b.medarbeider_id = meg or b.status_id <> a.status_id or b.dato = a.dato)) then
    raise exception 'Vakten kan ikke gis bort eller byttes.' using errcode = '22023';
  end if;
  if exists (select 1 from personal.vaktforesporsel_vakter v where v.oppforing_id = a.id) then
    raise exception 'Vakten har alt en aktiv forespørsel.' using errcode = 'PT409';
  end if;
  -- Kollegaens vakt: som enhver annen vakt som ikke kan byttes, så ingen ser forespørselen den har (§6.7).
  if b.id is not null and exists (select 1 from personal.vaktforesporsel_vakter v where v.oppforing_id = b.id) then
    raise exception 'Vakten kan ikke gis bort eller byttes.' using errcode = '22023';
  end if;
  if (foresporsel ->> 'sluttfrist')::timestamptz <= now() then
    raise exception 'Det er for kort tid til vakten. Kontakt vaktplanansvarlig.' using errcode = '22023';
  end if;
  insert into personal.vaktforesporsler (fagmiljo_id, art, initiativtaker, oppforing_id, dato, status_id, motpart, motpart_oppforing_id, motpart_dato, sluttfrist, vurderes_kl, varsles_kl, forventet_frist)
  values (fm, art, meg, a.id, a.dato, a.status_id, b.medarbeider_id, b.id, b.dato, (foresporsel ->> 'sluttfrist')::timestamptz,
    coalesce((foresporsel ->> 'vurderes')::timestamptz, now()),
    (foresporsel -> 'varsling' ->> 'kl')::timestamptz, (foresporsel -> 'varsling' ->> 'frist')::timestamptz)
  returning * into f;
  -- Bare den egne vakten til kollegaen er varslet: til da disponerer hen vakten sin fritt (#1258).
  perform personal.reserver_vakter(f.id, array[a.id, case when f.varsles_kl is null then b.id end]);
  if foresporsel ? 'mottaker' then
    if art = 'bytte' and (foresporsel -> 'mottaker' ->> 'medarbeider')::uuid <> b.medarbeider_id then
      raise exception 'Forespørselen har feil form.' using errcode = '22023';
    end if;
    perform personal.spor_vaktforesporsel(f, (foresporsel -> 'mottaker' ->> 'medarbeider')::uuid, (foresporsel -> 'mottaker' ->> 'svarfrist')::timestamptz);
  elsif f.varsles_kl is not null then
    if f.varsles_kl <= now() or f.forventet_frist is null or f.forventet_frist <= f.varsles_kl or f.forventet_frist > f.sluttfrist then
      raise exception 'Forespørselen har feil form.' using errcode = '22023';
    end if;
    perform personal.vaktforesporsel_varsle(f, 'tilgjengelig', f.motpart);
    perform personal.ring_foresporsler(fm, array[f.motpart]);
  elsif art = 'bytte' then
    raise exception 'Forespørselen har feil form.' using errcode = '22023';
  end if;
  perform personal.ring_foresporsler(fm, array[meg]);
  select * into f from personal.vaktforesporsler x where x.id = f.id;
  return personal.vaktforesporsel_json(f, meg);
end;
$function$;

CREATE OR REPLACE FUNCTION public.personal_overfor_aktivitet(fagmiljo uuid, serie uuid, revisjon integer, fra date, ny_eier uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  i_dag date;
  s personal.aktivitetsserier;
  m personal.aktivitetsserier;
  n personal.aktivitetsserier;
  seg personal.aktivitetsserier;
  f record;
  foer jsonb;
  d date;
begin
  perform personal.krev_skrivetilgang(personal_overfor_aktivitet.fagmiljo, 'transferActivity');
  perform intern.krev_funksjon('personal-aktiviteter', personal_overfor_aktivitet.fagmiljo);
  s := personal.las_aktivitet(personal_overfor_aktivitet.fagmiljo, personal_overfor_aktivitet.serie, personal_overfor_aktivitet.revisjon);
  i_dag := personal.i_dag(personal_overfor_aktivitet.fagmiljo);
  if personal_overfor_aktivitet.fra is null or personal_overfor_aktivitet.fra < i_dag then
    raise exception 'Eierskapet kan overføres fra i dag eller senere.' using errcode = '22023';
  end if;
  if personal_overfor_aktivitet.ny_eier is null
     or not intern.er_eget_medlem_i(personal_overfor_aktivitet.fagmiljo, personal_overfor_aktivitet.ny_eier)
     or personal.rolle(personal_overfor_aktivitet.fagmiljo, personal_overfor_aktivitet.ny_eier) is null
     or not intern.funksjon_tilgjengelig('personal-aktiviteter', personal_overfor_aktivitet.fagmiljo, personal_overfor_aktivitet.ny_eier) then
    raise exception 'Den nye eieren må være et aktivt medlem med aktivitetene i fagmiljøet.' using errcode = '22023';
  end if;
  foer := personal.rot_json(s.rot, false);
  if s.regel is null then
    if s.start < personal_overfor_aktivitet.fra then
      raise exception 'Aktiviteten er før datoen og kan ikke overføres.' using errcode = '22023';
    end if;
    -- Etter eieridentiteten: kontoen «som» en medarbeider er en annen eier enn kontoen alene.
    if personal_overfor_aktivitet.ny_eier is not distinct from personal.eierident(s.eier, s.eier_som) then
      raise exception 'Aktiviteten har alt den eieren.' using errcode = '22023';
    end if;
    n := s;
    d := s.start;
  else
    d := personal_overfor_aktivitet.fra;
    m := personal.segment_fra(s, d);
    -- Forekomstene fra datoen som ikke alt har den nye eieren: delene fra
    -- delen med datoen, radene som står for seg selv, og de som er flyttet
    -- fra før datoen.
    if not exists (
      select 1 from personal.aktivitetsserier y
      where y.rot = s.rot and personal.eierident(y.eier, y.eier_som) is distinct from personal_overfor_aktivitet.ny_eier
        and ((y.opprinnelig is null and m.id is not null and coalesce(y.gyldig_fra, y.start) >= coalesce(m.gyldig_fra, m.start))
          or (y.opprinnelig is not null and y.start >= d))
    ) and not exists (
      select 1 from personal.flyttet_over(s, d) fo where fo.etter and personal.eierident((fo.serie).eier, (fo.serie).eier_som) is distinct from personal_overfor_aktivitet.ny_eier
    ) then
      raise exception '%', case when m.id is null and not exists (select 1 from personal.flyttet_over(s, d) fo where fo.etter)
          and not exists (select 1 from personal.aktivitetsserier y where y.rot = s.rot and y.opprinnelig is not null and y.start >= d)
        then 'Serien har ingen forekomster fra datoen.' else 'Aktiviteten har alt den eieren.' end using errcode = '22023';
    end if;
    -- Den faktiske datoen avgjør eieren til en flyttet forekomst.
    for f in select * from personal.flyttet_over(s, d) loop
      perform personal.los_forekomst(f.serie, f.dato, case when f.etter then personal_overfor_aktivitet.ny_eier else (f.serie).eier end);
    end loop;
    update personal.aktivitetsserier x
    set eier = personal_overfor_aktivitet.ny_eier, eier_som = null, endret_av = (select auth.uid()), endret_kl = now()
    where x.rot = s.rot and x.opprinnelig is not null and x.start >= d;
    if m.id is not null then
      for seg in select * from personal.senere_segmenter(m) loop
        seg.eier := personal_overfor_aktivitet.ny_eier;
        seg.eier_som := null;
        seg.endret_av := (select auth.uid());
        seg.endret_kl := now();
        perform personal.lagre_aktivitet(seg);
      end loop;
      n := personal.del_aktivitet((select x from personal.aktivitetsserier x where x.id = m.id), d);
    end if;
  end if;
  if n.id is not null then
    n.eier := personal_overfor_aktivitet.ny_eier;
    n.eier_som := null;
    n.endret_av := (select auth.uid());
    n.endret_kl := now();
    n := personal.lagre_aktivitet(n);
  end if;
  return personal.logg_aktivitet(personal_overfor_aktivitet.fagmiljo, s.rot, 'overfort', case when s.regel is null then null else 'fremtidige' end, d, foer);
end;
$function$;

CREATE OR REPLACE FUNCTION public.personal_paaminnelser(fagmiljo uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform personal.krev_tilgang(personal_paaminnelser.fagmiljo, 'view');
  return personal.paaminnelsessvar(personal_paaminnelser.fagmiljo, (select auth.uid()));
end;
$function$;

CREATE OR REPLACE FUNCTION public.personal_publiser_kladd(fagmiljo uuid, forventet_revisjon bigint, bekreftet_udekket integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  i_dag date;
  kladd personal.kladder;
  forrige date;
  fra date;
  til date;
  konflikter integer;
  publisert text;
  endringer jsonb := '[]';
  -- Hvilken endring som gir hver kladdcelles nye registrering (nummeret i `endringer`).
  plasser jsonb := '[]';
  kc personal.kladdceller;
  m personal.medarbeidere;
  rad personal.oppforinger;
  beholdt personal.oppforinger;
  ider uuid[];
  p bigint;
  udekket integer;
begin
  perform personal.krev_skrivetilgang(personal_publiser_kladd.fagmiljo, 'editCalendar');
  -- Med et forslag eksklusivt, så grunnlaget står fra kontrollen til slutten.
  -- Får kladden et forslag imens, er revisjonen en annen (`PT409` under).
  perform personal.las_oppsett(personal_publiser_kladd.fagmiljo,
    eksklusiv => exists (select 1 from personal.kladder k where k.fagmiljo_id = personal_publiser_kladd.fagmiljo and k.forslag is not null));
  i_dag := personal.i_dag(personal_publiser_kladd.fagmiljo);
  select * into kladd from personal.kladder k where k.fagmiljo_id = personal_publiser_kladd.fagmiljo;
  if kladd.id is null or kladd.revisjon is distinct from forventet_revisjon then
    raise exception 'Kladden er endret av en annen siden den ble hentet. Hent den på nytt.' using errcode = 'PT409';
  end if;
  -- Datoene før kladden (låserekkefølgen), og så kladden på nytt.
  perform personal.las_dag(personal_publiser_kladd.fagmiljo, s.d)
  from (select distinct c.dato as d from personal.kladdceller c where c.kladd_id = kladd.id and c.dato >= i_dag order by 1) s;
  perform personal.las_kladd(personal_publiser_kladd.fagmiljo);
  select * into kladd from personal.kladder k where k.fagmiljo_id = personal_publiser_kladd.fagmiljo;
  if kladd.id is null or kladd.revisjon is distinct from forventet_revisjon then
    raise exception 'Kladden er endret av en annen siden den ble hentet. Hent den på nytt.' using errcode = 'PT409';
  end if;

  select count(*) into konflikter from personal.kladdceller c where c.kladd_id = kladd.id and c.dato >= i_dag and personal.i_konflikt(c);
  if konflikter > 0 then
    raise exception '% i kladden er i konflikt med endringer i kalenderen. Oppdater forslaget eller fjern konfliktene før publisering.',
      case when konflikter = 1 then '1 vakt' else konflikter || ' vakter' end
      using errcode = '22023', detail = jsonb_build_object('konflikter', konflikter)::text;
  end if;
  -- Grunnlaget slik det er før publiseringens egne endringer.
  if personal.forslag_foreldet(kladd) then
    raise exception 'Kalenderen er endret siden forslaget ble laget. Oppdater forslaget for en ny vurdering før publisering.'
      using errcode = '22023', detail = jsonb_build_object('foreldet', true)::text;
  end if;

  insert into personal.vaktplaner (fagmiljo_id) values (personal_publiser_kladd.fagmiljo) on conflict do nothing;
  select v.publisert_til into forrige from personal.vaktplaner v where v.fagmiljo_id = personal_publiser_kladd.fagmiljo for update;

  fra := greatest(i_dag, least(kladd.fra, coalesce(forrige + 1, kladd.fra)));
  til := greatest(forrige, kladd.til);

  -- Cellene som endrer noe, fra i dag, i registreringsformen (#1028): det kladdcellen erstatter, går ut
  -- (den samme statusen beholder registreringen, låsen og fritaket, som før), og den nye legges til ved
  -- siden av det som står.
  for kc in
    select x.* from personal.kladdceller x
    where x.kladd_id = kladd.id and x.dato >= i_dag and not personal.kladd_uendret(x)
    order by x.dato, x.medarbeider_id
  loop
    if kc.dato <= forrige and not kladd.tillat_publisert then
      select * into m from personal.medarbeidere x where x.id = kc.medarbeider_id;
      publisert := concat_ws(' ', publisert, format('%s %s er i publisert plan, som kladden ikke har lov til å endre.', personal.medarbeidernavn(m), kc.dato));
      continue;
    end if;
    -- Den nye statusen overtar en erstattet registrering, som når cellen ble byttet før #1028: helst en med samme
    -- status, ellers den første. Da blir det ett statusbytte (med serieunntaket «endret» og én rad i loggen), ikke
    -- en sletting og en ny registrering.
    beholdt := null;
    if kc.status_id is not null then
      select x.* into beholdt from personal.oppforinger x
      join jsonb_array_elements(personal.erstattede(kc.erstatter)) y on x.id = (y ->> 'id')::uuid
      where x.medarbeider_id = kc.medarbeider_id and x.dato = kc.dato
      order by x.status_id = kc.status_id desc, personal.visningsrang(personal.regler_for(x.fagmiljo_id, x.dato), x.status_id), x.id
      limit 1;
    end if;
    for rad in
      select x.* from personal.oppforinger x
      join jsonb_array_elements(personal.erstattede(kc.erstatter)) y on x.id = (y ->> 'id')::uuid
      where x.medarbeider_id = kc.medarbeider_id and x.dato = kc.dato and x.id is distinct from beholdt.id
      order by personal.visningsrang(personal.regler_for(x.fagmiljo_id, x.dato), x.status_id), x.id
    loop
      endringer := endringer || jsonb_build_object('medarbeider', rad.medarbeider_id, 'dato', rad.dato, 'oppforing', rad.id, 'revisjon', rad.revisjon, 'status', null);
    end loop;
    if kc.status_id is not null then
      endringer := endringer || (jsonb_strip_nulls(jsonb_build_object(
          'medarbeider', kc.medarbeider_id,
          'dato', kc.dato,
          'tid', case when kc.fra_min is not null then jsonb_build_object('start', kc.fra_min, 'end', kc.til_min) end,
          'merknad', kc.merknad
        )) || jsonb_build_object('oppforing', beholdt.id, 'revisjon', beholdt.revisjon, 'status', kc.status_id, 'laast', kc.laast));
      plasser := plasser || jsonb_build_object('medarbeider', kc.medarbeider_id, 'dato', kc.dato, 'n', jsonb_array_length(endringer));
    end if;
  end loop;
  if publisert is not null then
    raise exception 'Forslaget kan ikke publiseres: %', publisert using errcode = '22023';
  end if;

  update personal.vaktplaner v set publisert_til = til where v.fagmiljo_id = personal_publiser_kladd.fagmiljo and v.publisert_til is distinct from til;

  insert into personal.publiseringer (fagmiljo_id, aktor, fra, til, forrige_publisert_til, publisert_til)
  values (personal_publiser_kladd.fagmiljo, (select auth.uid()), fra, til, forrige, til)
  returning id into p;
  -- Det publiseringen fjerner (en liste når det er flere), før det skrives.
  insert into personal.publiseringsceller (publisering_id, medarbeider_id, dato, foer)
  select p, x.medarbeider_id, x.dato, personal.erstatterverdi((
    select jsonb_agg(personal.loggrad(o) order by personal.visningsrang(personal.regler_for(o.fagmiljo_id, o.dato), o.status_id), o.id)
    from personal.oppforinger o
    join jsonb_array_elements(personal.erstattede(x.erstatter)) y on o.id = (y ->> 'id')::uuid
    where o.medarbeider_id = x.medarbeider_id and o.dato = x.dato))
  from personal.kladdceller x
  where x.kladd_id = kladd.id and x.dato >= i_dag and not personal.kladd_uendret(x);

  begin
    -- Cellene fra fordelingen føres med opphavet `fordeling` i endringsloggen (#955).
    perform set_config('personal.publiserer', kladd.id::text, true);
    ider := personal.skriv_kalender_rader(personal_publiser_kladd.fagmiljo, endringer);
    perform set_config('personal.publiserer', '', true);
  exception when sqlstate '22023' then
    raise exception 'Forslaget kan ikke publiseres: %', sqlerrm using errcode = '22023';
  end;

  update personal.publiseringsceller pc set
    etter = personal.loggrad(o), etter_id = o.id, etter_revisjon = o.revisjon, etter_fritak_revisjon = o.fritak_revisjon
  from jsonb_array_elements(plasser) y
  join personal.oppforinger o on o.id = ider[(y ->> 'n')::integer]
  where pc.publisering_id = p and pc.medarbeider_id = (y ->> 'medarbeider')::uuid and pc.dato = (y ->> 'dato')::date;

  udekket := case when fra <= til then personal.udekket(personal_publiser_kladd.fagmiljo, fra, til) else 0 end;
  if udekket is distinct from bekreftet_udekket then
    raise exception '%', case when udekket = 1 then '1 plass er udekket.' else udekket || ' plasser er udekket.' end
      || ' Bekreft at forslaget publiseres med dem.'
      using errcode = 'PT428', detail = jsonb_build_object('udekket', udekket)::text;
  end if;

  delete from personal.kladder k where k.id = kladd.id;
  return personal.kladd_json(personal_publiser_kladd.fagmiljo);
end;
$function$;

CREATE OR REPLACE FUNCTION public.personal_registreringshistorikk(fagmiljo uuid, medarbeider uuid, fra date, til date)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  f constant uuid := personal_registreringshistorikk.fagmiljo;
  m constant uuid := personal_registreringshistorikk.medarbeider;
  r constant text := personal.krev_tilgang(f, 'editCalendar');
  med_fritak constant boolean := personal.kan(r, 'manageExemption');
  -- Så langt går forløpene over fridager (`LENGSTE_FRIDAGSRUNDE`), med litt til.
  kant constant integer := 35;
  lengst constant integer := 400;
  lo date := personal_registreringshistorikk.fra;
  hi date := personal_registreringshistorikk.til;
  a date;
  b date;
  ider bigint[];
  svar jsonb;
begin
  if m is null or lo is null or hi is null or hi < lo or hi - lo > lengst then
    raise exception 'Medarbeideren og et tidsrom på høyst % dager må stå der.', lengst using errcode = '22023';
  end if;
  if not exists (select 1 from personal.medarbeidere x where x.id = m and x.fagmiljo_id = f) then
    raise exception 'Ukjent medarbeider.' using errcode = '22023';
  end if;
  for i in 1..8 loop
    select min(e.dato), max(e.dato) into a, b
    from personal.synlige_endringer(f, med_fritak) e
    where e.medarbeider_id = m
      and e.kl in (
        select x.kl from personal.synlige_endringer(f, med_fritak) x
        where x.medarbeider_id = m and x.dato between lo - kant and hi + kant
      );
    a := greatest(least(coalesce(a, lo), lo), personal_registreringshistorikk.fra - lengst);
    b := least(greatest(coalesce(b, hi), hi), personal_registreringshistorikk.til + lengst);
    exit when a = lo and b = hi;
    lo := a;
    hi := b;
  end loop;
  lo := lo - kant;
  hi := hi + kant;

  select coalesce(array_agg(x.id), '{}') into ider from (
    select e.id from personal.synlige_endringer(f, med_fritak) e
    where e.medarbeider_id = m and e.dato between lo and hi
    union
    -- Motparten i den samme handlingen: en annen medarbeider med den samme statusen på den samme datoen.
    select o.id
    from personal.synlige_endringer(f, med_fritak) e
    join personal.synlige_endringer(f, med_fritak) o
      on o.kl = e.kl and o.dato = e.dato and o.medarbeider_id <> m
     and (
       o.foer ->> 'status' in (e.foer ->> 'status', e.etter ->> 'status')
       or o.etter ->> 'status' in (e.foer ->> 'status', e.etter ->> 'status')
     )
    where e.medarbeider_id = m and e.dato between lo and hi
  ) x;

  svar := personal.historikksvar(f, ider, med_fritak);
  return svar || jsonb_build_object(
    'medarbeider', m,
    'fra', lo,
    'til', hi,
    'celler', coalesce((
      -- Med ID-en, så historikken følger hver registrering for seg når dagen har flere (#1028).
      select jsonb_agg(personal.oppforing_json(o, med_fritak) - 'medarbeider' - 'regelversjon' - 'revisjon' - 'fritak_revisjon'
        order by o.dato, personal.visningsrang(personal.regler_for(o.fagmiljo_id, o.dato), o.status_id), o.id)
      from personal.oppforinger o
      where o.fagmiljo_id = f and o.medarbeider_id = m and o.dato between lo and hi
    ), '[]'::jsonb),
    'serier', case
      when intern.funksjon_tilgjengelig('personal-gjentakelser', f, (select auth.uid())) then personal.seriebilder(f, m, null, null)
      else '[]'::jsonb
    end,
    'publiseringer', coalesce((
      select jsonb_agg(jsonb_strip_nulls(jsonb_build_object('kl', p.kl, 'trukket', p.trukket_tilbake_kl)) order by p.id)
      from personal.publiseringer p where p.fagmiljo_id = f
    ), '[]'::jsonb),
    'gjenopprettinger', coalesce((
      select jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
        'medarbeider', g.medarbeider_id, 'kl', g.kl, 'omfang', g.omfang, 'fra', g.fra, 'til', g.til,
        'tilstand', g.tilstand_kl, 'foer', nullif(g.tilstand_foer, false)
      )) order by g.id)
      from personal.gjenopprettinger g where g.fagmiljo_id = f and g.medarbeider_id = m
    ), '[]'::jsonb)
  );
end;
$function$;

CREATE OR REPLACE FUNCTION public.personal_seriedekning(fagmiljo uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  r constant text := personal.krev_skrivetilgang(personal_seriedekning.fagmiljo, 'editCalendar');
begin
  if personal.serier_i_drift(personal_seriedekning.fagmiljo) then
    perform personal.utvid_statusserier(personal_seriedekning.fagmiljo);
  end if;
  return jsonb_build_object('dekning', personal.seriedekning(personal_seriedekning.fagmiljo));
end;
$function$;

CREATE OR REPLACE FUNCTION public.personal_sett_ferieansvarlig(fagmiljo uuid, medarbeider uuid, ansvarlig boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  aktor constant uuid := (select auth.uid());
  m personal.medarbeidere;
begin
  -- Funksjonen først: utenfor et fagmiljø med den finnes ingenting, for noen rolle.
  perform intern.krev_funksjon('personal-ferie', personal_sett_ferieansvarlig.fagmiljo);
  perform personal.krev_tilgang(personal_sett_ferieansvarlig.fagmiljo, 'managePlanners');
  if personal_sett_ferieansvarlig.ansvarlig is null then
    raise exception 'Oppgi om medarbeideren skal være ferieansvarlig.' using errcode = '22023';
  end if;
  perform intern.las_tilgang(aktor, case when personal_sett_ferieansvarlig.ansvarlig
    then 'Personal: utpekt som ferieansvarlig' else 'Personal: ikke lenger ferieansvarlig' end);
  -- På nytt med låsen holdt: en samtidig fjerning av rollen er nå lagret.
  perform personal.krev_tilgang(personal_sett_ferieansvarlig.fagmiljo, 'managePlanners');
  select * into m from personal.medarbeidere x
  where x.id = personal_sett_ferieansvarlig.medarbeider and x.fagmiljo_id = personal_sett_ferieansvarlig.fagmiljo;
  if not found then
    raise exception 'Ukjent medarbeider.' using errcode = '22023';
  end if;
  if personal_sett_ferieansvarlig.ansvarlig then
    if not personal.aktiv_paa(m, personal.i_dag(m.fagmiljo_id)) then
      raise exception 'Bare en aktiv medarbeider kan være ferieansvarlig.' using errcode = '22023';
    end if;
    insert into personal.ferieansvarlige (fagmiljo_id, medarbeider_id, tildelt_av)
    select m.fagmiljo_id, m.id, aktor
    where not exists (select 1 from personal.ferieansvarlige a where a.medarbeider_id = m.id and a.fagmiljo_id = m.fagmiljo_id and a.til is null);
  else
    update personal.ferieansvarlige a set til = now(), avsluttet_av = aktor
    where a.medarbeider_id = m.id and a.fagmiljo_id = m.fagmiljo_id and a.til is null;
  end if;
  return jsonb_build_object('medarbeider', m.id, 'ansvarlig', personal_sett_ferieansvarlig.ansvarlig);
end;
$function$;

CREATE OR REPLACE FUNCTION public.personal_sett_fritak(fagmiljo uuid, medarbeider uuid, dato date, fritak boolean, forventet_revisjon bigint, forventet_fritak_revisjon bigint, status text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  r constant text := personal.krev_skrivetilgang(personal_sett_fritak.fagmiljo, 'manageExemption');
  o personal.oppforinger;
  kandidater integer;
begin
  if personal_sett_fritak.fritak is null then
    raise exception 'Fritaket må være ja eller nei.' using errcode = '22023';
  end if;
  if personal_sett_fritak.dato is null then
    raise exception 'Fant ikke registreringen.' using errcode = '22023';
  end if;
  -- Låsene i samme rekkefølge som endringene: oppsettet, datoen, så raden.
  perform personal.las_oppsett(personal_sett_fritak.fagmiljo);
  perform personal.las_dag(personal_sett_fritak.fagmiljo, personal_sett_fritak.dato);
  -- Registreringen med statusen; uten status den eneste den dagen som kan ha administrativt vaktfritak (#1114, A1-04).
  select count(*) into kandidater from personal.oppforinger x
  where x.fagmiljo_id = personal_sett_fritak.fagmiljo and x.medarbeider_id = personal_sett_fritak.medarbeider
    and x.dato = personal_sett_fritak.dato
    and (personal_sett_fritak.status is null or x.status_id = personal_sett_fritak.status)
    and (personal_sett_fritak.status is not null
      or (personal.statusdef(personal.regler_for(x.fagmiljo_id, x.dato), x.status_id) ->> 'dutyExemption') = 'administrative');
  if kandidater > 1 then
    raise exception 'Dagen har flere statuser som kan ha vaktfritak. Velg statusen.' using errcode = '22023';
  end if;
  select * into o from personal.oppforinger x
  where x.fagmiljo_id = personal_sett_fritak.fagmiljo and x.medarbeider_id = personal_sett_fritak.medarbeider
    and x.dato = personal_sett_fritak.dato
    and (personal_sett_fritak.status is null or x.status_id = personal_sett_fritak.status)
  order by (personal.statusdef(personal.regler_for(x.fagmiljo_id, x.dato), x.status_id) ->> 'dutyExemption') is distinct from 'administrative', x.id
  limit 1
  for update;
  if not found then
    raise exception 'Fant ikke registreringen.' using errcode = '22023';
  end if;
  if o.revisjon is distinct from forventet_revisjon or o.fritak_revisjon is distinct from forventet_fritak_revisjon then
    raise exception 'Kalenderen er endret av en annen siden den ble hentet. Hent den på nytt.' using errcode = 'PT409';
  end if;
  if (personal.statusdef(personal.regler_for(o.fagmiljo_id, o.dato), o.status_id) ->> 'dutyExemption') is distinct from 'administrative' then
    raise exception 'Statusen kan ikke ha administrativt vaktfritak.' using errcode = '22023';
  end if;
  update personal.oppforinger x set fritak = personal_sett_fritak.fritak where x.id = o.id returning * into o;
  return personal.oppforing_json(o, true);
end;
$function$;

CREATE OR REPLACE FUNCTION public.personal_sett_kvalifikasjoner(fagmiljo uuid, medarbeider uuid, statuser jsonb, forventet_revisjon bigint)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  m personal.medarbeidere;
  dag date;
  regler jsonb;
  ny text[];
  naa text[];
  s text;
  def jsonb;
  var_ny boolean;
begin
  perform personal.krev_skrivetilgang(personal_sett_kvalifikasjoner.fagmiljo, 'editPeople');
  if jsonb_typeof(statuser) is distinct from 'array' or jsonb_array_length(statuser) > 60
     or exists (select 1 from jsonb_array_elements(statuser) x where jsonb_typeof(x) is distinct from 'string') then
    raise exception 'Kvalifikasjonene må være en liste med oppgaver.' using errcode = '22023';
  end if;
  ny := array(select distinct x from jsonb_array_elements_text(statuser) x order by 1);
  m := personal.las_medarbeider(personal_sett_kvalifikasjoner.fagmiljo, personal_sett_kvalifikasjoner.medarbeider, personal_sett_kvalifikasjoner.forventet_revisjon);
  dag := personal.i_dag(m.fagmiljo_id);
  var_ny := personal.er_ny(m);
  regler := personal.regler_for(m.fagmiljo_id, dag);
  naa := personal.kvalifikasjoner_paa(m.id, dag);

  foreach s in array ny loop
    continue when s = any (naa);
    def := personal.statusdef(regler, s);
    if def is null or (def -> 'requiresQualification') is distinct from 'true'::jsonb then
      raise exception 'Ukjent oppgave.' using errcode = '22023';
    end if;
    if (def -> 'active') is distinct from 'true'::jsonb then
      raise exception '% er utgått og kan ikke velges.', def ->> 'name' using errcode = '22023';
    end if;
  end loop;

  foreach s in array naa loop
    continue when s = any (ny);
    delete from personal.kvalifikasjoner k where k.medarbeider_id = m.id and k.status_id = s and k.fra >= dag;
    update personal.kvalifikasjoner k set til = dag - 1
    where k.medarbeider_id = m.id and k.status_id = s and k.fra < dag and (k.til is null or k.til >= dag);
  end loop;
  foreach s in array ny loop
    continue when s = any (naa);
    delete from personal.kvalifikasjoner k where k.medarbeider_id = m.id and k.status_id = s and k.fra > dag;
    insert into personal.kvalifikasjoner (medarbeider_id, status_id, fra) values (m.id, s, dag);
  end loop;

  -- Også et valg uten endring teller for en ny medarbeider: da er vaktene
  -- valgt, selv om ingen ble valgt («Ny» kvitteres), og det logges.
  if ny is distinct from naa or var_ny then
    update personal.medarbeidere x set revisjon = x.revisjon + 1, vakter_valgt = dag where x.id = m.id returning * into m;
    perform personal.logg_innstilling(m, 'kvalifikasjoner', case when ny is distinct from naa then to_jsonb(naa) end, to_jsonb(ny));
  end if;
  return personal.innstillinger_json(m);
end;
$function$;

CREATE OR REPLACE FUNCTION public.personal_sett_oppstart(fagmiljo uuid, medarbeider uuid, oppstart date, forventet_revisjon bigint, bekreftet jsonb DEFAULT NULL::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  m personal.medarbeidere;
  periode personal.medarbeiderperioder;
  dag date;
  start date;
  forste date;
  foer date;
  sist date;
  k uuid;
  fjernes jsonb;
  liste text;
begin
  perform personal.krev_skrivetilgang(personal_sett_oppstart.fagmiljo, 'editPeople');
  perform personal.las_oppsett(personal_sett_oppstart.fagmiljo, true);
  m := personal.las_medarbeider(personal_sett_oppstart.fagmiljo, personal_sett_oppstart.medarbeider, personal_sett_oppstart.forventet_revisjon);
  dag := personal.i_dag(m.fagmiljo_id);
  if m.syntetisk_navn is not null then
    start := m.aktiv_fra;
    foer := m.oppstart;
    sist := m.slutt;
  else
    select * into periode from personal.medarbeiderperioder p where p.medarbeider_id = m.id order by p.fra desc limit 1;
    start := periode.fra;
    foer := periode.oppstart;
    sist := periode.slutt;
  end if;
  if personal_sett_oppstart.oppstart is not distinct from foer then
    return personal.innstillinger_json(m);
  end if;

  if personal_sett_oppstart.oppstart is not null then
    if personal_sett_oppstart.oppstart <= start then
      raise exception 'Oppstartsdatoen må være etter % (da % ble lagt til).', to_char(start, 'DD.MM.YYYY'), personal.medarbeidernavn(m)
        using errcode = '22023';
    end if;
    if personal_sett_oppstart.oppstart > dag + 730 then
      raise exception 'Oppstartsdatoen kan være høyst to år frem i tid.' using errcode = '22023';
    end if;
    if personal_sett_oppstart.oppstart > sist then
      raise exception 'Første arbeidsdag kan ikke være etter siste arbeidsdag (%).', to_char(sist, 'DD.MM.YYYY')
        using errcode = '22023';
    end if;
    select min(o.dato) into forste from personal.oppforinger o
    where o.medarbeider_id = m.id and o.dato >= start and o.dato < least(personal_sett_oppstart.oppstart, dag);
    if forste is not null then
      raise exception '% har statuser i kalenderen fra %, så oppstartsdatoen kan ikke være senere enn det.',
        personal.medarbeidernavn(m), to_char(forste, 'DD.MM.YYYY') using errcode = '22023';
    end if;
    -- Det som fjernes under, må være bekreftet slik det er nå. Oppsettet er
    -- låst over, så ingenting kommer til mellom tellingen og slettingen.
    fjernes := personal.planlagt(m.id, greatest(start, dag), personal_sett_oppstart.oppstart - 1);
    liste := personal.oppramsing(fjernes);
    if liste is not null and personal_sett_oppstart.bekreftet is distinct from fjernes then
      raise exception 'Første arbeidsdag % fjerner % fra kalenderen til %. Det kan ikke angres. Bekreft for å lagre datoen.',
        to_char(personal_sett_oppstart.oppstart, 'DD.MM.YYYY'), liste, personal.medarbeidernavn(m)
        using errcode = 'PT428', detail = jsonb_build_object('fjernes', fjernes)::text;
    end if;
  end if;

  -- Datoen først, så det som fjernes nedenfor, ikke legges inn igjen av
  -- avstemmingen av aktivitetsstatusene (den regner med `aktiv_paa`).
  if m.syntetisk_navn is null then
    update personal.medarbeiderperioder p set oppstart = personal_sett_oppstart.oppstart where p.id = periode.id;
  end if;
  update personal.medarbeidere x
  set oppstart = case when x.syntetisk_navn is not null then personal_sett_oppstart.oppstart end,
    revisjon = x.revisjon + 1
  where x.id = m.id
  returning * into m;

  if personal_sett_oppstart.oppstart is not null then
    -- Det som er planlagt fra i dag til dagen før, fjernes. En forekomst i en
    -- gjentakelse blir et unntak i serien, så den ikke kommer tilbake.
    perform personal.las_dag(m.fagmiljo_id, d.dato)
    from (
      select distinct o.dato from personal.oppforinger o
      where o.medarbeider_id = m.id and o.dato >= greatest(start, dag) and o.dato < personal_sett_oppstart.oppstart
      order by 1
    ) d;
    delete from personal.oppforinger o
    where o.medarbeider_id = m.id and o.dato >= greatest(start, dag) and o.dato < personal_sett_oppstart.oppstart;
    for k in
      select distinct c.kladd_id from personal.kladdceller c
      where c.medarbeider_id = m.id and c.dato >= greatest(start, dag) and c.dato < personal_sett_oppstart.oppstart
    loop
      perform personal.las_kladd(m.fagmiljo_id);
      delete from personal.kladdceller c
      where c.kladd_id = k and c.medarbeider_id = m.id and c.dato >= greatest(start, dag) and c.dato < personal_sett_oppstart.oppstart;
      perform personal.etter_kladdendring(k);
    end loop;
  end if;
  -- Dager som blir med igjen (datoen flyttet frem eller fjernet), får
  -- statusene fra felles aktiviteter.
  if foer > coalesce(personal_sett_oppstart.oppstart, start) then
    perform personal.avstem_aktivitetsstatuser(m.fagmiljo_id,
      array(select g::date from generate_series(greatest(start, dag), foer - 1, interval '1 day') g), m.id);
  end if;
  perform personal.logg_innstilling(m, 'oppstart', jsonb_build_object('oppstart', foer), jsonb_build_object('oppstart', personal_sett_oppstart.oppstart));
  return personal.innstillinger_json(m);
end;
$function$;

CREATE OR REPLACE FUNCTION public.personal_sett_slutt(fagmiljo uuid, medarbeider uuid, slutt date, forventet_revisjon bigint, bekreftet jsonb DEFAULT NULL::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  m personal.medarbeidere;
  periode personal.medarbeiderperioder;
  dag date;
  forste date;
  foer date;
  fra date;
  siste date;
  k uuid;
  fjernes jsonb;
  liste text;
begin
  perform personal.krev_skrivetilgang(personal_sett_slutt.fagmiljo, 'editPeople');
  perform personal.las_oppsett(personal_sett_slutt.fagmiljo, true);
  m := personal.las_medarbeider(personal_sett_slutt.fagmiljo, personal_sett_slutt.medarbeider, personal_sett_slutt.forventet_revisjon);
  dag := personal.i_dag(m.fagmiljo_id);
  if m.syntetisk_navn is not null then
    forste := greatest(m.aktiv_fra, m.oppstart);
    foer := m.slutt;
  else
    select * into periode from personal.medarbeiderperioder p where p.medarbeider_id = m.id order by p.fra desc limit 1;
    forste := greatest(periode.fra, periode.oppstart);
    foer := periode.slutt;
  end if;
  if personal_sett_slutt.slutt is not distinct from foer then
    return personal.innstillinger_json(m);
  end if;

  if personal_sett_slutt.slutt is not null then
    if personal_sett_slutt.slutt < forste then
      raise exception 'Siste arbeidsdag kan ikke være før første arbeidsdag (%).', to_char(forste, 'DD.MM.YYYY')
        using errcode = '22023';
    end if;
    select max(o.dato) into siste from personal.oppforinger o
    where o.medarbeider_id = m.id and o.dato > personal_sett_slutt.slutt and o.dato < dag;
    if siste is not null then
      raise exception '% har statuser i kalenderen til %, så siste arbeidsdag kan ikke være tidligere enn det.',
        personal.medarbeidernavn(m), to_char(siste, 'DD.MM.YYYY') using errcode = '22023';
    end if;
    fra := greatest(personal_sett_slutt.slutt + 1, dag);
    -- Det som fjernes under, må være bekreftet slik det er nå. Oppsettet er
    -- låst over, så ingenting kommer til mellom tellingen og slettingen.
    -- Gjentakelsene avsluttes under, også dagene som ennå ikke står i
    -- kalenderen (etter `materialisert_til`); de som går forbi både datoen og
    -- det som står der, telles for seg.
    fjernes := personal.planlagt(m.id, fra, null) || jsonb_build_object('gjentakelser', (
      select count(*) from personal.statusserier s
      where s.medarbeider_id = m.id and (s.siste is null or s.siste > greatest(s.materialisert_til, fra - 1))
    ));
    liste := personal.oppramsing(fjernes);
    if liste is not null and personal_sett_slutt.bekreftet is distinct from fjernes then
      raise exception 'Siste arbeidsdag % fjerner % fra kalenderen til %. Det kan ikke angres. Bekreft for å lagre datoen.',
        to_char(personal_sett_slutt.slutt, 'DD.MM.YYYY'), liste, personal.medarbeidernavn(m)
        using errcode = 'PT428', detail = jsonb_build_object('fjernes', fjernes)::text;
    end if;
  end if;

  -- Datoen først, så det som fjernes nedenfor, ikke legges inn igjen av
  -- avstemmingen av aktivitetsstatusene (den regner med `aktiv_paa`).
  if m.syntetisk_navn is null then
    update personal.medarbeiderperioder p set slutt = personal_sett_slutt.slutt where p.id = periode.id;
  end if;
  update personal.medarbeidere x
  set slutt = case when x.syntetisk_navn is not null then personal_sett_slutt.slutt end,
    revisjon = x.revisjon + 1
  where x.id = m.id
  returning * into m;

  if personal_sett_slutt.slutt is not null then
    -- Gjentakelsene slutter på datoen (tidligst i går, siden ingen dag i
    -- vinduet før i dag har statuser), så de ikke prøver å skrive dager
    -- medarbeideren ikke er med. Det som står fra `fra`, fjernes uten unntak i
    -- seriene, som når medlemskapet avsluttes.
    perform personal.avslutt_statusserier(m.id, fra - 1);
    perform personal.las_dag(m.fagmiljo_id, d.dato)
    from (select distinct o.dato from personal.oppforinger o where o.medarbeider_id = m.id and o.dato >= fra order by 1) d;
    perform set_config('personal.serieoperasjon', 'ja', true);
    delete from personal.oppforinger o where o.medarbeider_id = m.id and o.dato >= fra;
    perform set_config('personal.serieoperasjon', '', true);
    for k in
      select distinct c.kladd_id from personal.kladdceller c where c.medarbeider_id = m.id and c.dato >= fra
    loop
      perform personal.las_kladd(m.fagmiljo_id);
      delete from personal.kladdceller c where c.kladd_id = k and c.medarbeider_id = m.id and c.dato >= fra;
      perform personal.etter_kladdendring(k);
    end loop;
  end if;
  -- Dager som blir med igjen, får statusene fra felles aktiviteter
  -- (avstemmingen tar bare dagene fra i dag til horisonten).
  if foer < coalesce(personal_sett_slutt.slutt, 'infinity'::date) then
    perform personal.avstem_aktivitetsstatuser(m.fagmiljo_id,
      array(select g::date from generate_series(greatest(foer + 1, dag),
        least(coalesce(personal_sett_slutt.slutt, 'infinity'::date), personal.seriehorisont(m.fagmiljo_id)), interval '1 day') g), m.id);
  end if;
  perform personal.logg_innstilling(m, 'slutt', jsonb_build_object('slutt', foer), jsonb_build_object('slutt', personal_sett_slutt.slutt));
  return personal.innstillinger_json(m);
end;
$function$;

CREATE OR REPLACE FUNCTION public.personal_sett_vaktplanansvarlig(fagmiljo uuid, bruker uuid, ansvarlig boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  aktor uuid;
begin
  perform personal.krev_tilgang(personal_sett_vaktplanansvarlig.fagmiljo, 'managePlanners');
  aktor := (select auth.uid());
  if personal_sett_vaktplanansvarlig.ansvarlig is null then
    raise exception 'Oppgi om brukeren skal være vaktplanansvarlig.' using errcode = '22023';
  end if;
  perform intern.las_tilgang(aktor, case when personal_sett_vaktplanansvarlig.ansvarlig
    then 'Personal: utpekt som vaktplanansvarlig' else 'Personal: ikke lenger vaktplanansvarlig' end);
  -- På nytt med låsen holdt: en samtidig fjerning av rollen er nå lagret.
  perform personal.krev_tilgang(personal_sett_vaktplanansvarlig.fagmiljo, 'managePlanners');
  if personal_sett_vaktplanansvarlig.ansvarlig then
    if not intern.er_eget_medlem_i(personal_sett_vaktplanansvarlig.fagmiljo, personal_sett_vaktplanansvarlig.bruker) then
      raise exception 'Bare et aktivt medlem av fagmiljøet kan være vaktplanansvarlig.' using errcode = '22023';
    end if;
    -- En utpeking fra et tidligere medlemskap gjelder ikke lenger, og avsluttes først.
    update personal.vaktplanansvarlige v set til = now(), avsluttet_av = aktor
    where v.fagmiljo_id = personal_sett_vaktplanansvarlig.fagmiljo and v.bruker_id = personal_sett_vaktplanansvarlig.bruker and v.til is null
      and not personal.er_vaktplanansvarlig(v.fagmiljo_id, v.bruker_id);
    if not exists (
      select 1 from personal.vaktplanansvarlige v
      where v.fagmiljo_id = personal_sett_vaktplanansvarlig.fagmiljo and v.bruker_id = personal_sett_vaktplanansvarlig.bruker and v.til is null
    ) then
      insert into personal.vaktplanansvarlige (fagmiljo_id, bruker_id, tildelt_av)
      values (personal_sett_vaktplanansvarlig.fagmiljo, personal_sett_vaktplanansvarlig.bruker, aktor);
    end if;
  else
    update personal.vaktplanansvarlige v set til = now(), avsluttet_av = aktor
    where v.fagmiljo_id = personal_sett_vaktplanansvarlig.fagmiljo and v.bruker_id = personal_sett_vaktplanansvarlig.bruker and v.til is null;
  end if;
  return jsonb_build_object('bruker', personal_sett_vaktplanansvarlig.bruker, 'ansvarlig', personal_sett_vaktplanansvarlig.ansvarlig);
end;
$function$;

CREATE OR REPLACE FUNCTION public.personal_slett_aktivitet(fagmiljo uuid, serie uuid, revisjon integer, omfang text, dato date)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  i_dag date;
  s personal.aktivitetsserier;
  vist personal.aktivitetsserier;
  foer jsonb;
  d date;
  fra date;
  noe boolean := false;
begin
  perform personal.krev_skrivetilgang(personal_slett_aktivitet.fagmiljo, 'createActivity');
  perform intern.krev_funksjon('personal-aktiviteter', personal_slett_aktivitet.fagmiljo);
  perform personal.krev_endringsomfang(personal_slett_aktivitet.omfang);
  s := personal.las_aktivitet(personal_slett_aktivitet.fagmiljo, personal_slett_aktivitet.serie, personal_slett_aktivitet.revisjon);
  i_dag := personal.i_dag(personal_slett_aktivitet.fagmiljo);
  foer := personal.rot_json(s.rot, false);

  if s.regel is null then
    delete from personal.aktivitetsserier x where x.id = s.id;
    d := s.start;
  elsif personal_slett_aktivitet.omfang = 'bare_denne' then
    d := personal.effektiv_dato(s, personal_slett_aktivitet.dato);
    if d is null then
      raise exception 'Forekomsten finnes ikke i serien.' using errcode = '22023';
    end if;
    insert into personal.aktivitetsunntak as u (serie_id, dato, art) values (s.id, personal_slett_aktivitet.dato, 'slettet')
    on conflict on constraint aktivitetsunntak_pkey do update
    set art = 'slettet', ny_dato = null, dager = null, fra_min = null, til_min = null, kategori_id = null, tittel = null, beskrivelse = null, malgruppe = null;
  else
    if personal_slett_aktivitet.omfang = 'fremtidige' then
      vist := personal.forekomst(s, personal_slett_aktivitet.dato);
      if vist.id is null then
        raise exception 'Forekomsten finnes ikke i serien.' using errcode = '22023';
      end if;
      fra := vist.start;
    else
      fra := i_dag;
    end if;
    d := fra;
    noe := personal.avslutt_aktivitetsserie(s, fra);
    if not noe then
      raise exception 'Serien har ingen forekomster fra datoen.' using errcode = '22023';
    end if;
  end if;

  return personal.logg_aktivitet(personal_slett_aktivitet.fagmiljo, s.rot, 'slettet', personal_slett_aktivitet.omfang, d, foer);
end;
$function$;

CREATE OR REPLACE FUNCTION public.personal_slett_ferieavslag(fagmiljo uuid, vedtak uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  aktor constant uuid := (select auth.uid());
  n integer;
begin
  perform intern.krev_funksjon('personal-ferie', personal_slett_ferieavslag.fagmiljo);
  perform personal.krev_tilgang(personal_slett_ferieavslag.fagmiljo, 'view');
  update personal.ferieavslag a set slettet_kl = now()
  where a.vedtak_id = personal_slett_ferieavslag.vedtak
    and a.fagmiljo_id = personal_slett_ferieavslag.fagmiljo
    and a.medarbeider_id = personal.meg(personal_slett_ferieavslag.fagmiljo, aktor)
    and a.slettet_kl is null;
  get diagnostics n = row_count;
  return n > 0;
end;
$function$;

CREATE OR REPLACE FUNCTION public.personal_slettede_aktiviteter(fagmiljo uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  f constant uuid := personal_slettede_aktiviteter.fagmiljo;
  meg constant uuid := (select auth.uid());
  r constant text := personal.krev_tilgang(f, 'createActivity');
  alle boolean;
  ident uuid;
begin
  perform intern.krev_funksjon('personal-aktiviteter', f);
  ident := personal.aktivitetsident(f, meg);
  alle := personal.kan(r, 'manageActivities');
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'rot', x.rot,
      'revisjon', (select y.revisjon from personal.aktivitetsrotter y where y.rot = x.rot),
      'logg', x.id,
      'tid', x.tid,
      'aktor', case when x.aktor is not null then jsonb_build_object('id', x.aktor, 'navn', personal.kontonavn(x.aktor)) end,
      'serier', x.deler
    ) order by x.id desc)
    from (
      select l.id, l.rot, l.tid, l.aktor,
        case when alle then coalesce(l.foer, '[]'::jsonb) else personal.egne_deler(l.foer, ident) end as deler
      from (
        select distinct on (y.rot) y.* from personal.aktivitetslogg y
        where y.fagmiljo_id = f
        order by y.rot, y.id desc
      ) l
      where not exists (select 1 from personal.aktivitetsserier s where s.rot = l.rot)
    ) x
    where jsonb_array_length(x.deler) > 0
  ), '[]'::jsonb);
end;
$function$;

CREATE OR REPLACE FUNCTION public.personal_statusopphav(fagmiljo uuid, medarbeider uuid, dato date, oppforing uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  f constant uuid := personal_statusopphav.fagmiljo;
  m constant uuid := personal_statusopphav.medarbeider;
  d constant date := personal_statusopphav.dato;
  r constant text := personal.krev_tilgang(f);
  med_fritak constant boolean := personal.kan(r, 'manageExemption');
  o personal.oppforinger;
  ider uuid[];
  forrige uuid;
begin
  if not (personal.kan(r, 'editCalendar') or coalesce(personal.meg(f, (select auth.uid())) = m, false)) then
    raise exception 'Bare vaktplanansvarlige, lokale administratorer og medarbeideren selv ser hvem som la inn en status.' using errcode = '42501';
  end if;
  if m is null or d is null then
    raise exception 'Medarbeideren og datoen må stå der.' using errcode = '22023';
  end if;
  -- Registreringen; uten ID (en eldre app) den som vises først på dagen (#1028).
  select * into o from personal.oppforinger x
  where x.fagmiljo_id = f and x.medarbeider_id = m and x.dato = d
    and (personal_statusopphav.oppforing is null or x.id = personal_statusopphav.oppforing)
  order by personal.visningsrang(personal.regler_for(x.fagmiljo_id, x.dato), x.status_id), x.id
  limit 1;
  if o.id is null then
    return '{}'::jsonb;
  end if;
  -- Registreringen og dem den er gitt tilbake etter (#1153), den eldste sist.
  ider := array[o.id];
  loop
    forrige := null;
    select e.gir_tilbake into forrige from personal.endringer e
    where e.fagmiljo_id = f and e.medarbeider_id = m and e.dato = d
      and e.oppforing_id = ider[cardinality(ider)] and e.gir_tilbake is not null
    order by e.id
    limit 1;
    exit when forrige is null or forrige = any (ider);
    ider := ider || forrige;
  end loop;

  return (
    -- De synlige endringene av cellen.
    with logg as (
      select x.rad, x.foer, x.etter from (
        select e as rad,
          case when med_fritak then e.foer else e.foer - 'fritak' end as foer,
          case when med_fritak then e.etter else e.etter - 'fritak' end as etter
        from personal.endringer e
        where e.fagmiljo_id = f and e.medarbeider_id = m and e.dato = d
          and e.gir_tilbake is null
          -- Registreringens egne endringer, og de eldre uten ID når den fantes før de fikk ID (én status per dag da).
          and (e.oppforing_id = any (ider) or (e.oppforing_id is null and not exists (
            select 1 from personal.endringer y
            where y.fagmiljo_id = f and y.medarbeider_id = m and y.dato = d and y.oppforing_id = ider[cardinality(ider)] and y.foer is null
          )))
      ) x
      where x.foer is distinct from x.etter
    ),
    inn as (
      select l.rad from logg l
      where l.etter is not null and (l.foer is null or l.foer ->> 'status' is distinct from l.etter ->> 'status')
      order by (l.rad).id desc limit 1
    ),
    sist as (
      select l.rad from logg l
      where l.etter is not null and (l.rad).id > coalesce((select (i.rad).id from inn i), 0)
      order by (l.rad).id desc limit 1
    )
    select jsonb_strip_nulls(jsonb_build_object(
      'lagt_inn', (select personal.opphavsrad(i.rad, o.serie) from inn i),
      'endret', (select personal.opphavsrad(s.rad, o.serie) from sist s)
    ))
  );
end;
$function$;

CREATE OR REPLACE FUNCTION public.personal_statusserier(fagmiljo uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  r constant text := personal.krev_tilgang(personal_statusserier.fagmiljo, 'view');
  -- I tillegg funksjonen, med det samme svaret som for noe som ikke finnes.
  bruker constant uuid := intern.krev_funksjon('personal-gjentakelser', personal_statusserier.fagmiljo);
  i_dag constant date := personal.i_dag(personal_statusserier.fagmiljo);
  meg uuid;
begin
  if not personal.kan(r, 'editCalendar') then
    meg := personal.meg(personal_statusserier.fagmiljo, bruker);
  end if;
  return coalesce((
    select jsonb_agg(personal.statusserie_json(s) order by s.medarbeider_id, s.laget_kl, s.id)
    from personal.statusserier s
    where s.fagmiljo_id = personal_statusserier.fagmiljo
      and (s.siste is null or s.siste >= i_dag)
      and exists (select 1 from personal.statusseriedeler d where d.serie_id = s.id and (d.til is null or d.til >= i_dag))
      and (personal.kan(r, 'editCalendar') or s.medarbeider_id = meg)
  ), '[]'::jsonb);
end;
$function$;

CREATE OR REPLACE FUNCTION public.personal_stillingsperioder(fagmiljo uuid, fra date, til date)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  aktor constant uuid := (select auth.uid());
begin
  perform personal.krev_tilgang(personal_stillingsperioder.fagmiljo, 'view');
  if not (personal.har_handling(personal_stillingsperioder.fagmiljo, aktor, 'editCalendar')
          or personal.har_handling(personal_stillingsperioder.fagmiljo, aktor, 'manageVacation')) then
    raise exception 'Bare de ferieansvarlige og de som redigerer kalenderen ser bemanningen.' using errcode = '42501';
  end if;
  if personal_stillingsperioder.fra is null or personal_stillingsperioder.til is null
     or personal_stillingsperioder.til < personal_stillingsperioder.fra
     or personal_stillingsperioder.til - personal_stillingsperioder.fra > 400 then
    raise exception 'Tidsrommet må ha en start og en slutt, i den rekkefølgen, og høyst 400 dager.' using errcode = '22023';
  end if;
  return jsonb_build_object('stillinger', coalesce((
    select jsonb_agg(jsonb_build_object('medarbeider', m.id, 'fra', s.fra, 'til', s.til, 'stilling', s.stilling_id)
      -- En stilling som er fjernet fra lista, står med navnet, som i fordelingen (#602).
      || case when s.fjernet then jsonb_build_object('fjernet', s.stilling) else '{}'::jsonb end
      order by m.id, s.fra)
    from personal.medarbeidere m
    join intern.stillingsperioder(
      array(select x.bruker_id from personal.medarbeidere x
            where x.fagmiljo_id = personal_stillingsperioder.fagmiljo and x.syntetisk_navn is null and x.bruker_id is not null),
      personal_stillingsperioder.fra, personal_stillingsperioder.til
    ) s on s.bruker_id = m.bruker_id
    where m.fagmiljo_id = personal_stillingsperioder.fagmiljo and m.syntetisk_navn is null
  ), '[]'::jsonb), 'seriedekning', personal.seriedekning(personal_stillingsperioder.fagmiljo));
end;
$function$;

CREATE OR REPLACE FUNCTION public.personal_trekk_tilbake(fagmiljo uuid, publisering bigint)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  frist constant text := 'Bare siste publisering kan trekkes tilbake, og bare de første 24 timene.';
  i_dag date;
  pub personal.publiseringer;
  siste bigint;
  ny_grense date;
  endret text[];
  nyere text[];
  endringer jsonb := '[]';
  -- Hvilke endringer som gir hver celles gjenopprettede registreringer (numrene i `endringer`).
  plasser jsonb := '[]';
  cel personal.publiseringsceller;
  f jsonb;
  beholdt boolean;
  samme boolean;
  ider uuid[];
  k uuid;
  r constant text := personal.krev_skrivetilgang(personal_trekk_tilbake.fagmiljo, 'editCalendar');
begin
  perform personal.las_oppsett(personal_trekk_tilbake.fagmiljo);
  i_dag := personal.i_dag(personal_trekk_tilbake.fagmiljo);
  perform personal.las_dag(personal_trekk_tilbake.fagmiljo, s.d)
  from (
    select distinct pc.dato as d from personal.publiseringsceller pc
    join personal.publiseringer x on x.id = pc.publisering_id
    where x.id = personal_trekk_tilbake.publisering and x.fagmiljo_id = personal_trekk_tilbake.fagmiljo and pc.dato >= i_dag
    order by 1
  ) s;
  perform personal.las_kladd(personal_trekk_tilbake.fagmiljo);
  perform 1 from personal.vaktplaner v where v.fagmiljo_id = personal_trekk_tilbake.fagmiljo for update;

  select * into pub from personal.publiseringer x where x.id = personal_trekk_tilbake.publisering and x.fagmiljo_id = personal_trekk_tilbake.fagmiljo;
  select max(x.id) into siste from personal.publiseringer x where x.fagmiljo_id = personal_trekk_tilbake.fagmiljo;
  if pub.id is null or pub.id <> siste or pub.trukket_tilbake_kl is not null or now() >= pub.kl + interval '24 hours' then
    raise exception '%', frist using errcode = '22023';
  end if;

  -- Ingen av cellene fra i dag er endret siden publiseringen: den publiserte registreringen står som den ble
  -- publisert, og der publiseringen bare fjernet, har dagen ikke fått noe som ikke kan stå sammen med det
  -- som gjenopprettes (#1028; uten kombinasjoner: ingenting).
  select array_agg(format('%s %s', coalesce(personal.statusdef(personal.regler_for(pub.fagmiljo_id, pc.dato),
      coalesce(pc.etter, personal.erstattede(pc.foer) -> 0) ->> 'status') ->> 'name', 'vakt'), pc.dato)
    order by pc.dato, pc.medarbeider_id)
  into endret
  from personal.publiseringsceller pc
  where pc.publisering_id = pub.id and pc.dato >= i_dag
    and case when pc.etter_id is not null then not exists (
        select 1 from personal.oppforinger o
        where o.id = pc.etter_id and o.revisjon = pc.etter_revisjon and o.fritak_revisjon is not distinct from pc.etter_fritak_revisjon)
      else exists (
        select 1 from personal.oppforinger o
        where o.medarbeider_id = pc.medarbeider_id and o.dato = pc.dato
          and (pc.foer is null or exists (
            select 1 from jsonb_array_elements(personal.erstattede(pc.foer)) y
            where not personal.kan_kombineres(personal.regler_for(pub.fagmiljo_id, pc.dato), y ->> 'status', o.status_id))))
      end;
  if endret is not null and not personal.kan(r, 'manageExemption') then
    raise exception 'Publiseringen kan ikke trekkes tilbake fordi kalenderen er endret etter publiseringen. Rett vaktene manuelt.'
      using errcode = '22023';
  end if;
  if endret is not null then
    raise exception 'Publiseringen kan ikke trekkes tilbake fordi % er endret etter publiseringen (%). Rett vaktene manuelt.',
      case when cardinality(endret) = 1 then '1 vakt' else cardinality(endret) || ' vakter' end,
      array_to_string(endret[1:3], ', ') || case when cardinality(endret) > 3 then ' …' else '' end
      using errcode = '22023';
  end if;

  ny_grense := least(greatest(pub.forrige_publisert_til, i_dag - 1), pub.publisert_til);
  update personal.vaktplaner v set publisert_til = ny_grense
  where v.fagmiljo_id = pub.fagmiljo_id and v.publisert_til is distinct from ny_grense;

  -- Registreringsformen (#1028): den publiserte registreringen får tilbake innholdet til en av dem publiseringen
  -- fjernet, helst en med samme status, ellers den første (et statusbytte, som før), og resten legges inn igjen.
  -- Fjernet publiseringen ingenting, går den ut.
  for cel in select * from personal.publiseringsceller x where x.publisering_id = pub.id and x.dato >= i_dag order by x.dato, x.medarbeider_id loop
    beholdt := false;
    samme := exists (select 1 from jsonb_array_elements(personal.erstattede(cel.foer)) y where y ->> 'status' = cel.etter ->> 'status');
    for f in select y from jsonb_array_elements(personal.erstattede(cel.foer)) y loop
      if not beholdt and cel.etter_id is not null and (f ->> 'status' = cel.etter ->> 'status' or not samme) then
        beholdt := true;
        endringer := endringer || (f || jsonb_build_object('medarbeider', cel.medarbeider_id, 'dato', cel.dato, 'oppforing', cel.etter_id,
          'revisjon', cel.etter_revisjon, 'laast', coalesce((f ->> 'laast')::boolean, false), 'fritak', coalesce((f ->> 'fritak')::boolean, false)));
      else
        endringer := endringer || (f || jsonb_build_object('medarbeider', cel.medarbeider_id, 'dato', cel.dato, 'oppforing', null,
          'revisjon', null, 'laast', coalesce((f ->> 'laast')::boolean, false), 'fritak', coalesce((f ->> 'fritak')::boolean, false)));
      end if;
      plasser := plasser || jsonb_build_object('medarbeider', cel.medarbeider_id, 'dato', cel.dato, 'n', jsonb_array_length(endringer));
    end loop;
    if cel.etter_id is not null and not beholdt then
      endringer := endringer || jsonb_build_object('medarbeider', cel.medarbeider_id, 'dato', cel.dato, 'oppforing', cel.etter_id,
        'revisjon', cel.etter_revisjon, 'status', null);
    end if;
  end loop;

  begin
    ider := personal.skriv_kalender_rader(pub.fagmiljo_id, endringer);
  exception when sqlstate '22023' then
    raise exception 'Publiseringen kan ikke trekkes tilbake: % Rett vaktene manuelt. Ingenting er endret.', sqlerrm using errcode = '22023';
  end;

  -- Ingen nyere vakt etter den nye grensen (den ville vært en upublisert vakt i den operative planen).
  select array_agg(format('%s %s, %s', personal.statusdef(personal.regler_for(o.fagmiljo_id, o.dato), o.status_id) ->> 'name', o.dato, personal.medarbeidernavn(m))
    order by o.dato, o.medarbeider_id)
  into nyere
  from personal.oppforinger o join personal.medarbeidere m on m.id = o.medarbeider_id
  where o.fagmiljo_id = pub.fagmiljo_id and o.dato >= i_dag and (ny_grense is null or o.dato > ny_grense)
    and personal.fordeles(personal.regler_for(o.fagmiljo_id, o.dato), o.status_id);
  if nyere is not null then
    raise exception 'Publiseringen kan ikke trekkes tilbake: % er lagt inn etter publiseringen. Rett vaktene manuelt. Ingenting er endret.',
      array_to_string(nyere[1:3], '; ') || case when cardinality(nyere) > 3 then ' …' else '' end
      using errcode = '22023';
  end if;

  update personal.publiseringer x set trukket_tilbake_kl = now(), trukket_av = (select auth.uid()) where x.id = pub.id;

  -- Det tilbaketrukne forslaget blir kladd igjen når det ikke finnes en annen kladd: den publiserte
  -- registreringen som ny, over det som ble gjenopprettet.
  if not exists (select 1 from personal.kladder x where x.fagmiljo_id = pub.fagmiljo_id) then
    with celler as (
      select pc.* from personal.publiseringsceller pc
      where pc.publisering_id = pub.id and pc.dato >= i_dag
        and not (pc.foer is null and pc.etter is null)
        and not (jsonb_array_length(personal.erstattede(pc.foer)) = 1 and (personal.erstattede(pc.foer) -> 0) - 'fritak' is not distinct from pc.etter - 'fritak')
    )
    insert into personal.kladder (fagmiljo_id, fra, til, tillat_publisert, opprettet_av, endret_av)
    select pub.fagmiljo_id, min(c.dato), max(c.dato), coalesce(bool_or(c.dato <= ny_grense), false), (select auth.uid()), (select auth.uid())
    from celler c
    having count(*) > 0
    returning id into k;
    if k is not null then
      insert into personal.kladdceller (kladd_id, fagmiljo_id, medarbeider_id, dato, status_id, fra_min, til_min, merknad, laast, erstatter)
      select k, pub.fagmiljo_id, pc.medarbeider_id, pc.dato, pc.etter ->> 'status',
        (pc.etter -> 'tid' ->> 'start')::smallint, (pc.etter -> 'tid' ->> 'end')::smallint, pc.etter ->> 'merknad',
        coalesce((pc.etter ->> 'laast')::boolean, false),
        personal.erstatterverdi(personal.erstatterliste(array(
          select ider[(y ->> 'n')::integer] from jsonb_array_elements(plasser) y
          where (y ->> 'medarbeider')::uuid = pc.medarbeider_id and (y ->> 'dato')::date = pc.dato)))
      from personal.publiseringsceller pc
      where pc.publisering_id = pub.id and pc.dato >= i_dag
        and not (pc.foer is null and pc.etter is null)
        and not (jsonb_array_length(personal.erstattede(pc.foer)) = 1 and (personal.erstattede(pc.foer) -> 0) - 'fritak' is not distinct from pc.etter - 'fritak');
    end if;
  end if;

  return personal.kladd_json(personal_trekk_tilbake.fagmiljo);
end;
$function$;

CREATE OR REPLACE FUNCTION public.personal_trekk_vaktforesporsel(fagmiljo uuid, foresporsel uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  meg uuid;
  f personal.vaktforesporsler;
begin
  perform intern.krev_funksjon('personal-vaktforesporsler', personal_trekk_vaktforesporsel.fagmiljo);
  perform personal.krev_skrivetilgang(personal_trekk_vaktforesporsel.fagmiljo, 'view');
  meg := personal.meg(personal_trekk_vaktforesporsel.fagmiljo, (select auth.uid()));
  select * into f from personal.vaktforesporsler x
  where x.id = personal_trekk_vaktforesporsel.foresporsel and x.fagmiljo_id = personal_trekk_vaktforesporsel.fagmiljo for update;
  if not found or meg is null or f.initiativtaker <> meg or f.tilstand <> 'aktiv' then
    raise exception 'Forespørselen er ikke aktiv lenger.' using errcode = 'PT409';
  end if;
  perform personal.avslutt_vaktforesporsel(f.id, 'trukket');
  return jsonb_build_object('id', f.id, 'tilstand', 'trukket');
end;
$function$;

CREATE OR REPLACE FUNCTION public.personal_vaktforesporsel(fagmiljo uuid, foresporsel uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  f personal.vaktforesporsler;
begin
  perform intern.krev_funksjon('personal-vaktforesporsler', personal_vaktforesporsel.fagmiljo);
  perform personal.krev_tilgang(personal_vaktforesporsel.fagmiljo, 'view');
  select * into f from personal.vaktforesporsler x where x.id = personal_vaktforesporsel.foresporsel and x.fagmiljo_id = personal_vaktforesporsel.fagmiljo;
  if not found then
    return jsonb_build_object('id', personal_vaktforesporsel.foresporsel, 'rolle', 'ingen', 'tilstand', 'avsluttet');
  end if;
  return jsonb_build_object('naa', now(), 'i_dag', personal.i_dag(f.fagmiljo_id),
    'tidssone', coalesce((personal.gjeldende_oppsett(f.fagmiljo_id)).tidssone, 'Europe/Oslo'))
    || personal.vaktforesporsel_json(f, personal.meg(personal_vaktforesporsel.fagmiljo, (select auth.uid())));
end;
$function$;

CREATE OR REPLACE FUNCTION public.personal_vaktforesporsel_grunnlag(fagmiljo uuid, bruker uuid, foresporsel uuid, fra date, til date)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  f constant uuid := personal_vaktforesporsel_grunnlag.fagmiljo;
  meg uuid;
  i_dag constant date := personal.i_dag(f);
  start date := personal_vaktforesporsel_grunnlag.fra;
  slutt date := personal_vaktforesporsel_grunnlag.til;
begin
  if bruker is not null then
    perform personal.som_bruker(bruker);
    perform intern.krev_funksjon('personal-vaktforesporsler', f);
    perform personal.krev_tilgang(f, 'view');
    meg := personal.meg(f, bruker);
  end if;
  if start is null or slutt is null then
    -- Med de andre byttene som venter på den samme vakten: de vurderes sammen (#1258).
    select least(min(y.dato), min(coalesce(y.motpart_dato, y.dato)), i_dag) - 400, greatest(max(y.dato), max(coalesce(y.motpart_dato, y.dato))) + 60
    into start, slutt
    from personal.vaktforesporsler x
    join personal.vaktforesporsler y on y.id = x.id or (x.varsles_kl is not null and y.varsles_kl is not null
      and y.tilstand = 'aktiv' and y.motpart_oppforing_id = x.motpart_oppforing_id)
    where x.id = personal_vaktforesporsel_grunnlag.foresporsel and x.fagmiljo_id = f
    having count(*) > 0;
    if start is null then
      raise exception 'Finnes ikke.' using errcode = 'P0002';
    end if;
  end if;
  return jsonb_build_object(
    'naa', now(),
    'meg', meg,
    'i_dag', i_dag,
    'publisertTil', personal.publisert_til(f),
    'forslagsgrunnlag', personal.forslagsgrunnlag(f, start, slutt),
    'foresporsel', (
      select to_jsonb(x) || jsonb_build_object('mottakere', coalesce((
        select jsonb_agg(jsonb_build_object('medarbeider', m.medarbeider_id, 'spurt', m.spurt_kl, 'svarfrist', m.svarfrist, 'avsluttet', m.avsluttet) order by m.spurt_kl)
        from personal.vaktforesporsel_mottakere m where m.foresporsel_id = x.id
      ), '[]'::jsonb))
      from personal.vaktforesporsler x where x.id = personal_vaktforesporsel_grunnlag.foresporsel and x.fagmiljo_id = f
    ),
    'ventende', coalesce((
      select jsonb_agg(to_jsonb(x) order by x.opprettet_kl, x.id) from personal.vaktforesporsler x
      where x.fagmiljo_id = f and x.tilstand = 'aktiv' and x.varsles_kl is not null
    ), '[]'::jsonb),
    'mottatt', coalesce((
      select jsonb_agg(jsonb_build_object('medarbeider', r.medarbeider_id, 'kl', r.mottatt_kl) order by r.mottatt_kl)
      from personal.mottatte_vaktforesporsler r where r.fagmiljo_id = f and r.mottatt_kl > now() - interval '30 days'
    ), '[]'::jsonb),
    'kanSvare', coalesce((
      select jsonb_agg(m.id order by m.id)
      from personal.medarbeidere m
      join public.fagmiljoer fm on fm.id = m.fagmiljo_id
      where m.fagmiljo_id = f and (
        (m.bruker_id is not null and intern.funksjon_tilgjengelig('personal-vaktforesporsler', f, m.bruker_id)
          and personal.meg(f, m.bruker_id) = m.id)
        or (m.syntetisk_navn is not null and fm.testmiljo))
    ), '[]'::jsonb),
    'bundne', coalesce((
      select jsonb_agg(jsonb_build_object('oppforing', v.oppforing_id, 'foresporsel', v.foresporsel_id) order by v.oppforing_id)
      from personal.vaktforesporsel_vakter v join personal.vaktforesporsler x on x.id = v.foresporsel_id
      where x.fagmiljo_id = f and x.tilstand = 'aktiv'
    ), '[]'::jsonb)
  );
end;
$function$;

CREATE OR REPLACE FUNCTION public.personal_vaktforesporsel_hopp(fagmiljo uuid, bruker uuid, foresporsel uuid, til text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  f constant uuid := personal_vaktforesporsel_hopp.fagmiljo;
begin
  if not coalesce((select x.testmiljo from public.fagmiljoer x where x.id = f), false)
     or not intern.er_systemarkitekt(bruker) then
    raise exception 'Finnes ikke.' using errcode = 'P0002';
  end if;
  perform 1 from personal.vaktforesporsler x
  where x.id = personal_vaktforesporsel_hopp.foresporsel and x.fagmiljo_id = f and x.tilstand = 'aktiv'
  for update;
  if not found then
    raise exception 'Forespørselen er ikke aktiv.' using errcode = 'PT409';
  end if;
  if til = 'sluttfrist' then
    update personal.vaktforesporsler x set sluttfrist = least(x.sluttfrist, now())
    where x.id = personal_vaktforesporsel_hopp.foresporsel;
  elsif til = 'svarfrist' then
    update personal.vaktforesporsel_mottakere m set svarfrist = least(m.svarfrist, now())
    where m.foresporsel_id = personal_vaktforesporsel_hopp.foresporsel and m.avsluttet is null;
    -- Venter den på en mottaker (alle skjermet nå), vurderes den på nytt med en gang.
    update personal.vaktforesporsler x set vurderes_kl = least(x.vurderes_kl, now())
    where x.id = personal_vaktforesporsel_hopp.foresporsel and x.vurderes_kl is not null;
  elsif til = 'varsling' then
    -- Serveren regner kollegaen som tilbake nå, og tar steget rett etterpå.
    if not exists (select 1 from personal.vaktforesporsler x where x.id = personal_vaktforesporsel_hopp.foresporsel and x.varsles_kl is not null) then
      raise exception 'Forespørselen venter ikke på varsling.' using errcode = 'PT409';
    end if;
  else
    raise exception 'Ukjent frist.' using errcode = '22023';
  end if;
end;
$function$;

CREATE OR REPLACE FUNCTION public.personal_vaktforesporsel_steg(fagmiljo uuid, foresporsel uuid, forventet jsonb, steg jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  f personal.vaktforesporsler;
  aktiv uuid;
  spurt integer;
  d date;
begin
  -- Kollegaen varsles, og vakten hens reserveres: dagene låses før forespørselen, som når en ny lages eller godtas,
  -- så to forespørsler om den samme vakten aldri reserverer den samtidig.
  if steg ? 'varsle' then
    perform personal.las_oppsett(personal_vaktforesporsel_steg.fagmiljo);
    for d in
      select distinct y from personal.vaktforesporsler x cross join lateral unnest(array[x.dato, x.motpart_dato]) y
      where x.id = personal_vaktforesporsel_steg.foresporsel and x.fagmiljo_id = personal_vaktforesporsel_steg.fagmiljo and y is not null order by 1
    loop
      perform personal.las_dag(personal_vaktforesporsel_steg.fagmiljo, d);
    end loop;
  end if;
  select * into f from personal.vaktforesporsler x
  where x.id = personal_vaktforesporsel_steg.foresporsel and x.fagmiljo_id = personal_vaktforesporsel_steg.fagmiljo for update;
  if not found or f.tilstand <> 'aktiv' then
    return jsonb_build_object('tilstand', coalesce(f.tilstand, 'borte'));
  end if;
  select m.medarbeider_id into aktiv from personal.vaktforesporsel_mottakere m where m.foresporsel_id = f.id and m.avsluttet is null;
  select count(*) into spurt from personal.vaktforesporsel_mottakere m where m.foresporsel_id = f.id;
  if aktiv is distinct from (forventet ->> 'aktiv')::uuid or spurt <> coalesce((forventet ->> 'spurt')::integer, -1)
     or f.varsles_kl is distinct from (forventet -> 'venter' ->> 'varsles')::timestamptz
     or (f.varsles_kl is not null and f.vurderes_kl is distinct from (forventet -> 'venter' ->> 'vurderes')::timestamptz) then
    raise exception 'Forespørselen er endret imens.' using errcode = 'PT409';
  end if;
  if steg ? 'avslutt_mottaker' and aktiv is not null then
    if steg ->> 'avslutt_mottaker' not in ('uaktuell', 'utlopt') then
      raise exception 'Ukjent steg.' using errcode = '22023';
    end if;
    update personal.vaktforesporsel_mottakere m set avsluttet = steg ->> 'avslutt_mottaker' where m.foresporsel_id = f.id and m.medarbeider_id = aktiv;
    perform personal.vaktforesporsel_glem(f, aktiv);
    perform personal.ring_foresporsler(f.fagmiljo_id, array[aktiv]);
  end if;
  if steg ? 'avslutt' then
    if steg ->> 'avslutt' not in ('ingen', 'ugyldig', 'utlopt', 'avslatt', 'bortfalt', 'for_sent') then
      raise exception 'Ukjent steg.' using errcode = '22023';
    end if;
    perform personal.avslutt_vaktforesporsel(f.id, steg ->> 'avslutt');
  elsif steg ? 'spor' then
    perform personal.spor_vaktforesporsel(f, (steg -> 'spor' ->> 'medarbeider')::uuid, (steg -> 'spor' ->> 'svarfrist')::timestamptz);
  elsif steg ? 'varsle' then
    if f.varsles_kl is null
       -- En eldre forespørsel om den samme vakten som ikke er vurdert, går foran.
       or exists (
         select 1 from personal.vaktforesporsler x
         where x.tilstand = 'aktiv' and x.varsles_kl is not null and x.motpart_oppforing_id = f.motpart_oppforing_id
           and (x.opprettet_kl, x.id) < (f.opprettet_kl, f.id)
           and not coalesce(steg -> 'varsle' -> 'forbi', '[]'::jsonb) ? x.id::text)
       or not exists (
         select 1 from personal.oppforinger o where o.id = f.oppforing_id and o.medarbeider_id = f.initiativtaker
           and o.revisjon = (steg -> 'varsle' ->> 'revisjon')::bigint)
       or not exists (
         select 1 from personal.oppforinger o where o.id = f.motpart_oppforing_id and o.medarbeider_id = f.motpart
           and o.revisjon = (steg -> 'varsle' ->> 'motpart_revisjon')::bigint)
       or exists (select 1 from personal.vaktforesporsel_vakter v where v.oppforing_id = f.motpart_oppforing_id) then
      raise exception 'Forespørselen er endret imens.' using errcode = 'PT409';
    end if;
    update personal.vaktforesporsler x set varsles_kl = null, forventet_frist = null where x.id = f.id returning * into f;
    perform personal.reserver_vakter(f.id, array[f.motpart_oppforing_id]);
    perform personal.spor_vaktforesporsel(f, f.motpart, (steg -> 'varsle' ->> 'svarfrist')::timestamptz);
    perform personal.ring_foresporsler(f.fagmiljo_id, array[f.initiativtaker]);
  elsif steg ? 'varsling' then
    if f.varsles_kl is null then
      raise exception 'Ukjent steg.' using errcode = '22023';
    end if;
    -- Partene ser det nye tidspunktet uten å laste på nytt, men får ingen beskjed om at det er flyttet.
    if (f.varsles_kl, f.forventet_frist) is distinct from ((steg -> 'varsling' ->> 'kl')::timestamptz, (steg -> 'varsling' ->> 'frist')::timestamptz) then
      perform personal.ring_foresporsler(f.fagmiljo_id, array[f.initiativtaker, f.motpart]);
    end if;
    update personal.vaktforesporsler x set varsles_kl = (steg -> 'varsling' ->> 'kl')::timestamptz,
      forventet_frist = (steg -> 'varsling' ->> 'frist')::timestamptz, vurderes_kl = (steg ->> 'vurderes')::timestamptz
    where x.id = f.id;
  elsif steg ? 'svarfrist' then
    -- Fri registrert etter varselet: fristen kan bare bli lengre, og aldri senere enn sluttfristen.
    if (steg ->> 'svarfrist')::timestamptz > f.sluttfrist then
      raise exception 'Svarfristen må være senest ved sluttfristen.' using errcode = '22023';
    end if;
    update personal.vaktforesporsel_mottakere m set svarfrist = greatest(m.svarfrist, (steg ->> 'svarfrist')::timestamptz)
    where m.foresporsel_id = f.id and m.avsluttet is null;
    update personal.vaktforesporsler x set vurderes_kl = null where x.id = f.id;
    perform personal.ring_foresporsler(f.fagmiljo_id, array[f.initiativtaker, f.motpart]);
  else
    update personal.vaktforesporsler x set vurderes_kl = (steg ->> 'vurderes')::timestamptz where x.id = f.id;
  end if;
  select * into f from personal.vaktforesporsler x where x.id = f.id;
  return jsonb_build_object('tilstand', f.tilstand);
end;
$function$;

CREATE OR REPLACE FUNCTION public.personal_vaktforesporsel_vist(fagmiljo uuid, foresporsler uuid[])
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  meg uuid;
  n integer;
begin
  perform intern.krev_funksjon('personal-vaktforesporsler', personal_vaktforesporsel_vist.fagmiljo);
  perform personal.krev_tilgang(personal_vaktforesporsel_vist.fagmiljo, 'view');
  meg := personal.meg(personal_vaktforesporsel_vist.fagmiljo, (select auth.uid()));
  update personal.vaktforesporsel_mottakere m set vist_kl = now()
  where m.medarbeider_id = meg and m.fagmiljo_id = personal_vaktforesporsel_vist.fagmiljo
    and m.foresporsel_id = any (personal_vaktforesporsel_vist.foresporsler) and m.avsluttet is null and m.vist_kl is null;
  get diagnostics n = row_count;
  if n > 0 then
    perform personal.ring_foresporsler(personal_vaktforesporsel_vist.fagmiljo, array[meg]);
  end if;
  return n;
end;
$function$;

CREATE OR REPLACE FUNCTION public.personal_vaktforesporsler(fagmiljo uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  meg uuid;
  testmiljo boolean;
begin
  perform intern.krev_funksjon('personal-vaktforesporsler', personal_vaktforesporsler.fagmiljo);
  perform personal.krev_tilgang(personal_vaktforesporsler.fagmiljo, 'view');
  meg := personal.meg(personal_vaktforesporsler.fagmiljo, (select auth.uid()));
  testmiljo := coalesce((select f.testmiljo from public.fagmiljoer f where f.id = personal_vaktforesporsler.fagmiljo), false);
  return jsonb_build_object(
    'naa', now(),
    'i_dag', personal.i_dag(personal_vaktforesporsler.fagmiljo),
    'tidssone', coalesce((personal.gjeldende_oppsett(personal_vaktforesporsler.fagmiljo)).tidssone, 'Europe/Oslo'),
    -- Et testmiljø: appen viser prøvehjelpen for systemarkitekter der; `personal_vaktforesporsel_hopp` krever det selv.
    'testmiljo', testmiljo,
    'innkommende', coalesce((
      select jsonb_agg(personal.vaktforesporsel_json(f, meg) order by m.svarfrist, f.id)
      from personal.vaktforesporsel_mottakere m
      join personal.vaktforesporsler f on f.id = m.foresporsel_id
      where meg is not null and m.medarbeider_id = meg and m.avsluttet is null and f.tilstand = 'aktiv'
        and f.fagmiljo_id = personal_vaktforesporsler.fagmiljo
    ), '[]'::jsonb),
    -- Byttene hen kan se og svare på mens hen har fri, eldst først. For seg, så banneret og vinduet ikke tar dem med.
    'ventende', coalesce((
      select jsonb_agg(personal.vaktforesporsel_json(f, meg) order by f.opprettet_kl, f.id)
      from personal.vaktforesporsler f
      where meg is not null and f.motpart = meg and f.tilstand = 'aktiv' and f.varsles_kl is not null
        and f.fagmiljo_id = personal_vaktforesporsler.fagmiljo
    ), '[]'::jsonb),
    'utgaende', coalesce((
      select jsonb_agg(personal.vaktforesporsel_json(f, meg)
        -- Bare i et testmiljø, der alle er syntetiske: hvem som har forespørselen nå, så den som prøver vet
        -- hvem hen skal vise som for å svare (prøvehjelpen). Ellers får den som spurte aldri vite det (§6.7).
        || case when testmiljo then coalesce((
          select jsonb_build_object('testmottaker', jsonb_build_object('navn', x.syntetisk_navn, 'svarfrist', m.svarfrist))
          from personal.medarbeidere x
          left join personal.vaktforesporsel_mottakere m on m.foresporsel_id = f.id and m.medarbeider_id = x.id and m.avsluttet is null
          where (m.foresporsel_id is not null or (f.varsles_kl is not null and x.id = f.motpart)) and x.syntetisk_navn is not null
        ), '{}'::jsonb) else '{}'::jsonb end
        order by f.dato, f.id)
      from personal.vaktforesporsler f
      where meg is not null and f.initiativtaker = meg and f.tilstand = 'aktiv'
        and f.fagmiljo_id = personal_vaktforesporsler.fagmiljo
    ), '[]'::jsonb),
    'bundne', coalesce((
      select jsonb_agg(v.oppforing_id order by v.oppforing_id)
      from personal.vaktforesporsel_vakter v
      join personal.vaktforesporsler f on f.id = v.foresporsel_id
      join personal.oppforinger o on o.id = v.oppforing_id
      where f.fagmiljo_id = personal_vaktforesporsler.fagmiljo and f.tilstand = 'aktiv' and meg is not null and o.medarbeider_id = meg
    ), '[]'::jsonb)
  );
end;
$function$;

CREATE OR REPLACE FUNCTION public.personal_vaktforesporsler_forfalt()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  r record;
begin
  for r in
    select f.id, f.art, m.medarbeider_id from personal.vaktforesporsel_mottakere m
    join personal.vaktforesporsler f on f.id = m.foresporsel_id
    where m.avsluttet is null and m.svarfrist <= now() and f.tilstand = 'aktiv'
    order by f.id
  loop
    if r.art = 'bytte' then
      perform personal.avslutt_vaktforesporsel(r.id, 'utlopt');
    else
      perform 1 from personal.vaktforesporsler x where x.id = r.id for update;
      update personal.vaktforesporsel_mottakere m set avsluttet = 'utlopt'
      where m.foresporsel_id = r.id and m.medarbeider_id = r.medarbeider_id and m.avsluttet is null;
      if found then
        perform personal.vaktforesporsel_glem((select x from personal.vaktforesporsler x where x.id = r.id), r.medarbeider_id);
        perform personal.ring_foresporsler((select x.fagmiljo_id from personal.vaktforesporsler x where x.id = r.id), array[r.medarbeider_id]);
        update personal.vaktforesporsler x set vurderes_kl = now() where x.id = r.id;
      end if;
    end if;
  end loop;
  for r in select f.id, f.art, f.varsles_kl from personal.vaktforesporsler f where f.tilstand = 'aktiv' and f.sluttfrist <= now() order by f.id loop
    perform personal.avslutt_vaktforesporsel(r.id, case when r.art <> 'bytte' then 'ingen' when r.varsles_kl is not null then 'for_sent' else 'utlopt' end);
  end loop;
  delete from personal.vaktforesporsler f where f.tilstand <> 'aktiv' and f.avsluttet_kl < now() - interval '30 days';
  delete from personal.mottatte_vaktforesporsler x where x.mottatt_kl < now() - interval '30 days';
  return coalesce((
    select jsonb_agg(jsonb_build_object('fagmiljo', f.fagmiljo_id, 'id', f.id) order by f.vurderes_kl, f.id)
    from (
      select x.* from personal.vaktforesporsler x
      where x.tilstand = 'aktiv' and x.vurderes_kl <= now()
      order by x.vurderes_kl, x.id limit 50
    ) f
  ), '[]'::jsonb);
end;
$function$;

CREATE OR REPLACE FUNCTION public.personal_velg_bort_aktivitet(fagmiljo uuid, forekomst text, dato date, alle boolean, bort boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  r constant text := personal.krev_skrivetilgang(personal_velg_bort_aktivitet.fagmiljo, 'editOwnStatus');
  valgt_rot uuid;
  valgt_dato date;
  m personal.medarbeidere;
  stilling uuid;
  dager integer;
  hele boolean;
begin
  perform intern.krev_funksjon('personal-aktiviteter', personal_velg_bort_aktivitet.fagmiljo);
  if forekomst is null or forekomst !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}:\d{4}-\d{2}-\d{2}$'
     or dato is null or alle is null or bort is null or personal.som_dato(split_part(forekomst, ':', 2)) is null then
    raise exception 'Bortvalget har feil form.' using errcode = '22023';
  end if;
  valgt_rot := split_part(forekomst, ':', 1)::uuid;
  valgt_dato := split_part(forekomst, ':', 2)::date;
  select * into m from personal.medarbeidere x
  where x.id = personal.meg(personal_velg_bort_aktivitet.fagmiljo, (select auth.uid()));
  if m.id is null then
    raise exception 'Bare medarbeidere i kalenderen kan velge bort en aktivitet.' using errcode = '42501';
  end if;
  stilling := case when m.bruker_id is null then m.syntetisk_stilling_id
    else (select s.stilling_id from intern.stillingsperioder(array[m.bruker_id], dato, dato) s limit 1) end;
  select o.dager into dager
  from personal.aktivitetsforekomster(personal_velg_bort_aktivitet.fagmiljo, dato, dato) o
  where o.rot = valgt_rot and o.opprinnelig = valgt_dato
    and o.dato = personal_velg_bort_aktivitet.dato and personal.angaar(o.malgruppe, m.id, stilling);
  if not personal.aktiv_paa(m, dato) or dager is null then
    raise exception 'Aktiviteten finnes ikke.' using errcode = 'P0002';
  end if;
  hele := alle or personal.er_enkeltaktivitet(valgt_rot);
  -- En forekomst som er over, endres ikke; en som pågår over flere dager, kan velges bort for dagene som står igjen
  -- (avstemmingen rører aldri en dato før i dag).
  if not alle and dato + (dager - 1) < personal.i_dag(personal_velg_bort_aktivitet.fagmiljo) then
    raise exception 'En aktivitet før i dag kan ikke endres.' using errcode = '22023';
  end if;

  if bort then
    if hele then
      delete from personal.aktivitetsbortvalg b where b.rot = valgt_rot and b.medarbeider_id = m.id and b.dato is not null;
    end if;
    insert into personal.aktivitetsbortvalg (fagmiljo_id, rot, dato, medarbeider_id)
    values (m.fagmiljo_id, valgt_rot, case when not hele then valgt_dato end, m.id)
    on conflict do nothing;
  else
    delete from personal.aktivitetsbortvalg b
    where b.rot = valgt_rot and b.medarbeider_id = m.id
      and (hele or b.dato = valgt_dato);
  end if;
  perform personal.ring_klokker(array[m.fagmiljo_id], '{}', 'aktiviteter');
  return jsonb_strip_nulls(jsonb_build_object('bortvalgt', personal.bortvalg(valgt_rot, valgt_dato, m.id)));
end;
$function$;

CREATE OR REPLACE FUNCTION public.personal_virkningsgrunnlag(fagmiljo uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  i_dag date;
begin
  perform personal.krev_tilgang(personal_virkningsgrunnlag.fagmiljo, 'editRules');
  i_dag := personal.i_dag(personal_virkningsgrunnlag.fagmiljo);
  return jsonb_build_object(
    'i_dag', i_dag,
    'siste', (
      select max(o.dato)
      from personal.oppforinger o
      where o.fagmiljo_id = personal_virkningsgrunnlag.fagmiljo
        and o.dato >= i_dag
    ),
    'stempel', personal.virkningsstempel(personal_virkningsgrunnlag.fagmiljo)
  );
end;
$function$;

CREATE OR REPLACE FUNCTION public.personal_vis_som(fagmiljo uuid, rolle text, medarbeider uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  aktor constant uuid := (select auth.uid());
  reell text;
begin
  -- Valget endrer rollen alle kommandoene kontrollerer, så det tas som de
  -- andre tilgangsendringene: med den felles tilgangslåsen eksklusivt og bare
  -- i read committed (`25001` ellers). Kommandoene tar låsen delt før porten,
  -- så en som er i gang, er ferdig først, og en som venter, kontrolleres mot
  -- den nye rollen. Tilgangen, testmiljøet og rollen kontrolleres etter låsen.
  perform intern.las_tilgang(aktor, 'Personal: «Vis som» endret');
  perform personal.krev_tilgang(personal_vis_som.fagmiljo, 'view');
  if not coalesce((select f.testmiljo from public.fagmiljoer f where f.id = personal_vis_som.fagmiljo), false) then
    raise exception 'Finnes ikke.' using errcode = 'P0002';
  end if;
  reell := personal.reell_rolle(personal_vis_som.fagmiljo, aktor);
  if personal_vis_som.rolle is not null and personal.rolle_rang(personal_vis_som.rolle) is null then
    raise exception 'Ukjent rolle.' using errcode = '22023';
  end if;
  if personal.rolle_rang(personal_vis_som.rolle) > personal.rolle_rang(reell) then
    raise exception 'Med «Vis som» kan du bare få færre rettigheter enn du har.' using errcode = '42501';
  end if;
  if personal_vis_som.medarbeider is not null and not exists (
    select 1 from personal.medarbeidere m
    where m.id = personal_vis_som.medarbeider and m.fagmiljo_id = personal_vis_som.fagmiljo and m.syntetisk_navn is not null
  ) then
    raise exception 'Ukjent medarbeider.' using errcode = '22023';
  end if;
  if personal_vis_som.rolle is null and personal_vis_som.medarbeider is null then
    delete from personal.vis_som v where v.bruker_id = aktor and v.fagmiljo_id = personal_vis_som.fagmiljo;
  else
    insert into personal.vis_som as v (bruker_id, fagmiljo_id, rolle, medarbeider_id)
    values (aktor, personal_vis_som.fagmiljo, personal_vis_som.rolle, personal_vis_som.medarbeider)
    on conflict (bruker_id, fagmiljo_id) do update set rolle = excluded.rolle, medarbeider_id = excluded.medarbeider_id, endret_kl = now();
  end if;
  return personal.vis_som_json(personal_vis_som.fagmiljo, aktor);
end;
$function$;

CREATE OR REPLACE FUNCTION public.personal_vurder_ferie(fagmiljo uuid, medarbeider uuid, art text, fra date, til date, deler jsonb, revisjon integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  feil text;
  v personal.ferievurderinger;
  ingen boolean;
  ds date[];
begin
  perform personal.krev_skrivetilgang(personal_vurder_ferie.fagmiljo, 'view');
  perform personal.krev_ferieansvar(personal_vurder_ferie.fagmiljo);
  if not coalesce(personal.er_ferieart(personal_vurder_ferie.art), false) then
    raise exception 'Ukjent art.' using errcode = '22023';
  end if;
  feil := personal.ferie_delefeil(personal_vurder_ferie.fra, personal_vurder_ferie.til, personal_vurder_ferie.deler);
  if feil is not null then
    raise exception '%', feil using errcode = '22023';
  end if;
  if not exists (select 1 from personal.medarbeidere m where m.id = personal_vurder_ferie.medarbeider and m.fagmiljo_id = personal_vurder_ferie.fagmiljo) then
    raise exception 'Ukjent medarbeider.' using errcode = '22023';
  end if;

  perform personal.las_ferieonsker(personal_vurder_ferie.medarbeider);
  select w.datoer into ds
  from personal.ferieonsker(personal_vurder_ferie.fagmiljo, personal_vurder_ferie.medarbeider) w
  where w.art = personal_vurder_ferie.art and w.fra = personal_vurder_ferie.fra and w.til = personal_vurder_ferie.til;
  if ds is null then
    raise exception 'Ønsket er endret siden det ble hentet. Hent det på nytt.' using errcode = 'PT409';
  end if;
  select * into v from personal.ferievurderinger x
  where x.medarbeider_id = personal_vurder_ferie.medarbeider and x.art = personal_vurder_ferie.art
    and x.fra = personal_vurder_ferie.fra and x.til = personal_vurder_ferie.til
  for update;
  -- En vurdering av andre datoer med de samme endene gjelder ikke lenger (fanen viste den ikke).
  if v.id is not null and v.datoer <> ds then
    delete from personal.ferievurderinger x where x.id = v.id;
    v := null;
  end if;
  if (v.id is null) <> (personal_vurder_ferie.revisjon is null) or v.revisjon <> personal_vurder_ferie.revisjon then
    raise exception 'Vurderingen er endret av en annen siden den ble hentet. Hent den på nytt.' using errcode = 'PT409';
  end if;

  ingen := jsonb_array_length(personal_vurder_ferie.deler) = 1 and (personal_vurder_ferie.deler -> 0 ->> 'vurdering') is null;
  -- Delene lagres i samme form uansett hva klienten sendte: `{fra, til}` og vurderingen når den finnes.
  personal_vurder_ferie.deler := (
    select jsonb_agg(jsonb_strip_nulls(jsonb_build_object('fra', d ->> 'fra', 'til', d ->> 'til', 'vurdering', d ->> 'vurdering')) order by n)
    from jsonb_array_elements(personal_vurder_ferie.deler) with ordinality y (d, n)
  );
  if ingen then
    delete from personal.ferievurderinger x where x.id = v.id;
    return null;
  elsif v.id is null then
    insert into personal.ferievurderinger (fagmiljo_id, medarbeider_id, art, fra, til, datoer, deler, vurdert_av, vurdert_som)
    values (personal_vurder_ferie.fagmiljo, personal_vurder_ferie.medarbeider, personal_vurder_ferie.art, personal_vurder_ferie.fra,
      personal_vurder_ferie.til, ds, personal_vurder_ferie.deler, (select auth.uid()), personal.meg(personal_vurder_ferie.fagmiljo, (select auth.uid())))
    returning * into v;
  else
    update personal.ferievurderinger x
    set deler = personal_vurder_ferie.deler, revisjon = x.revisjon + 1, vurdert_av = (select auth.uid()),
      vurdert_som = personal.meg(personal_vurder_ferie.fagmiljo, (select auth.uid())), vurdert_kl = now()
    where x.id = v.id
    returning * into v;
  end if;
  return personal.ferievurdering_json(v);
exception when unique_violation then
  raise exception 'Vurderingen er endret av en annen siden den ble hentet. Hent den på nytt.' using errcode = 'PT409';
end;
$function$;

CREATE OR REPLACE FUNCTION public.plasser_stoff(stoff text, fra uuid, til uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform intern.krev_registerbruker();
  if plasser_stoff.til is not null then
    if not exists (
      select 1 from public.stoffkategorier k
      where k.id = plasser_stoff.til and k.arkivert_kl is null
        and not exists (select 1 from public.stoffkategorier f where f.id = k.forelder_id and f.arkivert_kl is not null)
    ) then
      raise exception 'Kategorien finnes ikke lenger, eller er arkivert.' using errcode = 'P0002';
    end if;
    insert into public.stoffplasseringer (stoff, kategori_id)
    values (plasser_stoff.stoff, plasser_stoff.til)
    on conflict do nothing;
  end if;
  if plasser_stoff.fra is not null and plasser_stoff.fra is distinct from plasser_stoff.til then
    delete from public.stoffplasseringer p where p.stoff = plasser_stoff.stoff and p.kategori_id = plasser_stoff.fra;
  end if;
end;
$function$;

CREATE OR REPLACE FUNCTION public.profiles_beskytt_felter()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
begin
  if current_user in ('authenticated', 'anon') then
    if new.id is distinct from old.id
      or new.username is distinct from old.username
      or new.role is distinct from old.role
      or new.must_change_password is distinct from old.must_change_password
      or new.onboarding_completed is distinct from old.onboarding_completed
      or new.created_at is distinct from old.created_at
    then
      raise exception 'Brukernavn, rolle og kontostatus kan bare endres av en administrator.'
        using errcode = '42501';
    end if;
  end if;

  new.updated_at := now();
  return new;
end;
$function$;

CREATE OR REPLACE FUNCTION public.profilkortdetaljer(bruker uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  seer uuid := (select auth.uid());
begin
  perform intern.krev_aktivt_medlemskap();
  if profilkortdetaljer.bruker is null
    or not exists (select 1 from public.profiles p where p.id = profilkortdetaljer.bruker)
    or not (
      intern.er_systemarkitekt(seer)
      or profilkortdetaljer.bruker in (select s from intern.synlige_profiler(seer) s)
    )
  then
    return null;
  end if;
  return jsonb_build_object(
    'id', profilkortdetaljer.bruker,
    'stilling', (
      select s.navn
      from public.profiles p
      join public.stillinger s on s.id = p.stilling_id
      where p.id = profilkortdetaljer.bruker
    ),
    -- Primærfagmiljøet først, så de andre etter navnet.
    'fagmiljoer', coalesce((
      select jsonb_agg(f.navn order by m.primaer desc, f.navn)
      from public.medlemskap m
      join public.fagmiljoer f on f.id = m.fagmiljo_id
      where m.bruker_id = profilkortdetaljer.bruker
        and m.status = 'aktiv'
        and f.status = 'aktiv'
    ), '[]'::jsonb),
    'kan_chatte', profilkortdetaljer.bruker <> seer
      and intern.direktemeldinger_aktivert()
      and intern.kan_motta_fra(profilkortdetaljer.bruker, seer)
      and not intern.har_blokkert(seer, profilkortdetaljer.bruker)
  );
end;
$function$;

CREATE OR REPLACE FUNCTION public.pubchem_avbryt_synk(synk bigint, feil text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform pubchem.pagaende(synk);
  update pubchem.synkroniseringer set
    status = 'feilet',
    avsluttet_kl = now(),
    feil = left(pubchem_avbryt_synk.feil, 2000)
  where id = synk;
end;
$function$;

CREATE OR REPLACE FUNCTION public.pubchem_fullfor_synk(synk bigint, forbindelser jsonb, feil jsonb, resultat jsonb, parserversjon integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  lagret jsonb := jsonb_build_object('lagret', 0, 'endret', 0);
  telling jsonb;
  ny text;
begin
  perform pubchem.pagaende(synk);
  if jsonb_typeof(resultat) <> 'object' then
    raise exception 'Resultatet skal være et objekt.' using errcode = '22023';
  end if;
  if jsonb_typeof(forbindelser) <> 'array' or jsonb_typeof(feil) <> 'array' then
    raise exception 'Forbindelsene og feilene skal være lister.' using errcode = '22023';
  end if;
  if jsonb_array_length(forbindelser) > 0 then
    lagret := pubchem.lagre(synk, forbindelser, pubchem_fullfor_synk.parserversjon);
  end if;
  if jsonb_array_length(feil) > 0 then
    perform pubchem.feilet(synk, feil);
  end if;

  telling := resultat || jsonb_build_object(
    'hentet', lagret -> 'lagret', 'endret', lagret -> 'endret', 'feilet', jsonb_array_length(feil));
  ny := case when jsonb_array_length(feil) = 0 then 'fullfort' else 'delvis' end;
  update pubchem.synkroniseringer set
    status = ny,
    avsluttet_kl = now(),
    antall = telling,
    parserversjon = pubchem_fullfor_synk.parserversjon,
    feil = nullif(left(resultat ->> 'feil', 2000), '')
  where id = synk;
  return jsonb_build_object('status', ny, 'hentet', lagret -> 'lagret', 'endret', lagret -> 'endret');
end;
$function$;

CREATE OR REPLACE FUNCTION public.pubchem_start_synk(utlost_av text DEFAULT 'cron'::text)
 RETURNS bigint
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  ny bigint;
begin
  update pubchem.synkroniseringer
  set status = 'feilet', avsluttet_kl = now(), feil = 'Avbrutt uten å bli fullført.'
  where status = 'pagar' and startet_kl < now() - interval '30 minutes';

  begin
    insert into pubchem.synkroniseringer (utlost_av) values (coalesce(pubchem_start_synk.utlost_av, 'cron'))
    returning id into ny;
  exception when unique_violation then
    raise exception 'En synkronisering fra PubChem pågår allerede.' using errcode = 'PT409';
  end;
  return ny;
end;
$function$;

CREATE OR REPLACE FUNCTION public.publiser_utkast(objekt uuid, forventet_revisjon integer)
 RETURNS objektstatus
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  forfatter public.profiles := intern.krev_redaktor();
begin
  return intern.publiser_objekt(publiser_utkast.objekt, publiser_utkast.forventet_revisjon, forfatter);
end;
$function$;

CREATE OR REPLACE FUNCTION public.reager_direktemelding(melding uuid, emoji text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  aktor uuid := intern.krev_direktemeldinger();
  m public.direktemeldinger := intern.krev_direktemelding(reager_direktemelding.melding, aktor);
  s public.direktesamtaler;
begin
  perform intern.krev_reaksjonsvalg(reager_direktemelding.emoji);
  s := intern.krev_direktesamtale(m.samtale_id, aktor);
  perform intern.las_direktevilkar(s.bruker_lav, s.bruker_hoy);
  select * into s from public.direktesamtaler x where x.id = s.id for update;
  m := intern.krev_direktemelding(reager_direktemelding.melding, aktor);
  if m.slettet_kl is not null then
    raise exception 'Meldingen er slettet.' using errcode = 'PT409';
  end if;
  perform intern.krev_aktivt_medlemskap();
  perform intern.krev_uten_direktesperre(aktor, intern.direkte_motpart(s, aktor));
  perform intern.veksle_chatreaksjon('direkte', m.id, aktor, reager_direktemelding.emoji);
  s := intern.neste_direkteendring(s.id, false);
  update public.direktemeldinger x set endring = s.siste_endring where x.id = m.id;
  return intern.direktemelding_svar(m.id, aktor);
end;
$function$;

CREATE OR REPLACE FUNCTION public.reager_gruppemelding(melding uuid, emoji text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  m public.gruppemeldinger;
  c public.gruppechatter;
begin
  perform intern.krev_aktivt_medlemskap();
  m := intern.krev_gruppemelding(reager_gruppemelding.melding);
  perform intern.krev_reaksjonsvalg(reager_gruppemelding.emoji);
  c := intern.las_gruppechat(m.gruppe_id);
  m := intern.krev_gruppemelding(reager_gruppemelding.melding);
  if m.slettet_kl is not null then
    raise exception 'Meldingen er slettet.' using errcode = 'PT409';
  end if;
  perform intern.veksle_chatreaksjon('gruppe', m.id, (select auth.uid()), reager_gruppemelding.emoji);
  c := intern.neste_gruppechatendring(c.gruppe_id, false);
  update public.gruppemeldinger x set endring = c.siste_endring where x.id = m.id;
  return intern.gruppemelding_svar(m.id);
end;
$function$;

CREATE OR REPLACE FUNCTION public.reager_nanomelding(melding uuid, emoji text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  aktor uuid := (select auth.uid());
  m public.nanomeldinger;
  c public.nanosamtaler;
begin
  perform intern.krev_aktivt_medlemskap();
  m := intern.krev_nanomelding(reager_nanomelding.melding);
  if reager_nanomelding.emoji is null or not (reager_nanomelding.emoji = any (intern.nanoreaksjonsvalg())) then
    raise exception 'Reaksjonen kan ikke brukes.' using errcode = '22023';
  end if;
  c := intern.las_nanosamtale(m.samtale_id);
  m := intern.krev_nanomelding(reager_nanomelding.melding);
  delete from public.nanoreaksjoner r
  where r.melding_id = m.id and r.bruker_id = aktor and r.emoji = reager_nanomelding.emoji;
  if not found then
    insert into public.nanoreaksjoner (melding_id, bruker_id, emoji) values (m.id, aktor, reager_nanomelding.emoji);
  end if;
  c := intern.neste_nanoendring(c.id);
  update public.nanomeldinger x set endring = c.siste_endring where x.id = m.id;
  return intern.nanomelding_svar(m.id);
end;
$function$;

CREATE OR REPLACE FUNCTION public.registrer_kildeovervaking(melding jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  er_prove boolean := coalesce((melding ->> 'prove')::boolean, false);
  kjoring bigint;
  f jsonb;
  inn jsonb;
  forrige public.kildefunn;
  fantes boolean;
  ny bigint;
  nye integer := 0;
  endrede integer := 0;
  borte integer := 0;
  avsluttede integer := 0;
  kjorte text[];
  sett text[];
  rad public.kildefunn;
  t public.kildefunn_tiltak;
begin
  if jsonb_typeof(melding -> 'funn') is distinct from 'array' then
    raise exception 'Meldingen mangler funnene.' using errcode = '22023';
  end if;

  insert into public.kildeovervaking_kjoringer (kjort_kl, utlost, prove, grunnlag, feil, informative, lenke)
  values (
    (melding ->> 'kjort_kl')::timestamptz,
    melding ->> 'utlost',
    er_prove,
    melding -> 'grunnlag',
    coalesce(melding -> 'feil', '[]'::jsonb),
    coalesce(melding -> 'informative', '[]'::jsonb),
    nullif(melding ->> 'lenke', '')
  )
  returning id into kjoring;

  for f in select x from jsonb_array_elements(melding -> 'funn') x loop
    inn := f -> 'innhold';
    if jsonb_typeof(inn) is distinct from 'object' then
      raise exception 'Et funn mangler innholdet.' using errcode = '22023';
    end if;
    select * into forrige from public.kildefunn k
    where k.funn = inn ->> 'id' and k.prove = er_prove
    order by k.id desc limit 1
    for update;
    fantes := found;

    if fantes and not er_prove and forrige.tilstand <> 'avsluttet' then
      if forrige.avtrykk = f ->> 'avtrykk' then
        update public.kildefunn k
        set sist_sett_kjoring = kjoring, borte_kjoring = null, innhold = inn, etikett = inn ->> 'etikett'
        where k.id = forrige.id;
      else
        update public.kildefunn k
        set avtrykk = f ->> 'avtrykk', innhold = inn, etikett = inn ->> 'etikett', art = inn ->> 'art', prioritet = inn ->> 'prioritet',
            sist_sett_kjoring = kjoring, borte_kjoring = null, versjon = k.versjon + 1, endret_kl = now(),
            tilstand = case k.tilstand when 'uavklart' then 'teknisk_utredning' when 'beslutning' then 'faglig_gjennomgang' else k.tilstand end,
            sporsmal = case when k.tilstand = 'beslutning' then null else k.sporsmal end,
            valg = case when k.tilstand = 'beslutning' then null else k.valg end,
            valg_merknad = case when k.tilstand = 'beslutning' then null else k.valg_merknad end,
            valg_av = case when k.tilstand = 'beslutning' then null else k.valg_av end,
            valg_kl = case when k.tilstand = 'beslutning' then null else k.valg_kl end,
            konklusjon = case when k.tilstand in ('teknisk_utredning', 'uavklart') then null else k.konklusjon end,
            konklusjon_kl = case when k.tilstand in ('teknisk_utredning', 'uavklart') then null else k.konklusjon_kl end,
            konklusjon_tekst = case when k.tilstand in ('teknisk_utredning', 'uavklart') then null else k.konklusjon_tekst end,
            nytt_innhold_kl = case when k.tilstand in ('teknisk_utredning', 'uavklart') then null else now() end
        where k.id = forrige.id;
        perform intern.kildesak_hendelse(forrige.id, 'nytt_innhold', forrige.tilstand,
          (select k.tilstand from public.kildefunn k where k.id = forrige.id), null, null,
          jsonb_build_object('kjoring', kjoring, 'avtrykk_for', forrige.avtrykk, 'avtrykk', f ->> 'avtrykk', 'innhold_for', forrige.innhold, 'konklusjon_for', forrige.konklusjon)
          || case when forrige.tilstand = 'beslutning' then jsonb_build_object(
               'sporsmal_tilbaketrukket', forrige.sporsmal,
               'valg_for', case when forrige.valg is null then null else jsonb_build_object('valg', forrige.valg, 'merknad', forrige.valg_merknad, 'av', forrige.valg_av, 'kl', forrige.valg_kl) end)
             else '{}'::jsonb end);
        endrede := endrede + 1;
      end if;
    elsif fantes and not er_prove and forrige.avtrykk = f ->> 'avtrykk'
          and forrige.utfall in ('teknisk_avklart', 'tiltak_kontrollert', 'tidligere_beslutning') then
      -- Det samme innholdet som en avsluttet sak dekker: konklusjonen eller beslutningen gjelder fortsatt.
      update public.kildefunn k set sist_sett_kjoring = kjoring where k.id = forrige.id;
    else
      if fantes and er_prove and forrige.tilstand <> 'avsluttet' then
        perform intern.kildesak_avslutt(forrige.id, 'avlost', null, null, jsonb_build_object('kjoring', kjoring, 'grunn', 'En ny prøvekjøring avløste prøven.'));
      end if;
      insert into public.kildefunn (funn, avtrykk, kilde, art, prioritet, prove, etikett, innhold, forste_kjoring, sist_sett_kjoring, erstatter)
      values (
        inn ->> 'id', f ->> 'avtrykk', inn ->> 'kilde', inn ->> 'art', inn ->> 'prioritet', er_prove, inn ->> 'etikett', inn, kjoring, kjoring,
        case when fantes and not exists (select 1 from public.kildefunn e where e.erstatter = forrige.id) then forrige.id end
      )
      returning id into ny;
      perform intern.kildesak_hendelse(ny, 'opprettet', null, 'teknisk_utredning', null, null, jsonb_build_object('kjoring', kjoring, 'avtrykk', f ->> 'avtrykk'));
      nye := nye + 1;
    end if;
  end loop;

  if not er_prove then
    -- Bare deler som faktisk kontrollerte noe, og bare nøkler som ikke står som funn eller informative.
    select coalesce(array_agg(g ->> 'kilde'), '{}') into kjorte
    from jsonb_array_elements(melding -> 'grunnlag') g
    where (g ->> 'kjort')::boolean and coalesce((g ->> 'kontrollert')::integer, 0) > 0;
    select coalesce(array_agg(x), '{}') into sett from (
      select x -> 'innhold' ->> 'id' as x from jsonb_array_elements(melding -> 'funn') x
      union select i ->> 'id' from jsonb_array_elements(coalesce(melding -> 'informative', '[]'::jsonb)) i
    ) s;

    for rad in
      select * from public.kildefunn k
      where not k.prove and k.tilstand <> 'avsluttet' and k.kilde = any (kjorte) and not (k.funn = any (sett))
      order by k.id
      for update
    loop
      borte := borte + 1;
      update public.kildefunn k set borte_kjoring = coalesce(k.borte_kjoring, kjoring) where k.id = rad.id;
      if rad.tilstand in ('teknisk_utredning', 'uavklart') and rad.alvor = 'faglig' then
        perform intern.kildesak_avslutt(rad.id, 'ikke_funnet_igjen', null, null, jsonb_build_object(
          'kjoring', kjoring,
          'grunn', 'Delen ble kontrollert uten avvik for denne nøkkelen: kilden stemmer igjen med grunnlaget reglene ble kontrollert mot.'));
        avsluttede := avsluttede + 1;
      else
        -- Kilden stemmer igjen med det kontrollerte grunnlaget, så et nyere innhold finnes ikke lenger i kilden.
        if rad.borte_kjoring is null or rad.nytt_innhold_kl is not null then
          perform intern.kildesak_hendelse(rad.id, 'borte', rad.tilstand, rad.tilstand, null, null,
            jsonb_build_object('kjoring', kjoring, 'nytt_innhold_kl_for', rad.nytt_innhold_kl));
        end if;
        update public.kildefunn k set nytt_innhold_kl = null where k.id = rad.id;
        for t in select * from public.kildefunn_tiltak x where x.funn = rad.id and x.art = 'nytt_grunnlag' and x.status = 'utfort' for update loop
          update public.kildefunn_tiltak x
          set status = 'kontrollert', endret_kl = now(), endret_av = null, endret_agent = 'Kildeovervåkingen',
              bevis = format('Kildekontrollen (kjøring %s) fant kilden i samsvar med det nye grunnlaget.', kjoring)
          where x.id = t.id;
          perform intern.kildesak_hendelse(rad.id, 'tiltak', 'utfort', 'kontrollert', null, 'Kildeovervåkingen', jsonb_build_object('tiltak', t.id, 'kjoring', kjoring));
        end loop;
        if intern.kildesak_ferdig(rad.id, null, 'Kildeovervåkingen') then
          avsluttede := avsluttede + 1;
        end if;
      end if;
    end loop;
  end if;

  return jsonb_build_object(
    'kjoring', kjoring,
    'nye', nye,
    'endrede', endrede,
    'borte', borte,
    'avsluttede', avsluttede,
    'apne', (select count(*) from public.kildefunn k where k.tilstand <> 'avsluttet')
  );
end;
$function$;

CREATE OR REPLACE FUNCTION public.ressursens_redaktoransvar(ressurs uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  aktor uuid := (select auth.uid());
begin
  perform intern.krev_aktivt_medlemskap();
  if aktor is null
    or not intern.kan_lese_objekt(ressursens_redaktoransvar.ressurs, aktor)
    or not intern.er_ressurstype((select o.type from public.redigerbare_objekter o where o.id = ressursens_redaktoransvar.ressurs))
  then
    raise exception 'Fant ikke ressursen.' using errcode = 'PT404';
  end if;
  if not intern.kan_behandle_forslag(ressursens_redaktoransvar.ressurs, aktor) then
    raise exception 'Bare redaktørene og administratorene ser hvem som er redaktør.' using errcode = '42501';
  end if;
  return coalesce((
    select jsonb_agg(intern.redaktoransvarsbeskrivelse(a, aktor) order by p.last_name, p.first_name, a.tildelt_kl)
    from public.redaktoransvar a
    left join public.profiles p on p.id = a.bruker_id
    where a.tilbakekalt_kl is null
      and intern.ansvar_for_ressurs(a, ressursens_redaktoransvar.ressurs)
      and intern.redaktoransvar_gjelder(a)
  ), '[]'::jsonb);
end;
$function$;

CREATE OR REPLACE FUNCTION public.rydd_idearkiv()
 RETURNS integer
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select intern.krev_aktivt_medlemskap();
  select intern.krev_idevalg_admin();
  with slettet as (
    delete from public.ideer i
    where i.gruppe_id is null
      and i.arkivert_kl <= now() - intern.arkivfrist()
    returning 1
  )
  select count(*)::integer from slettet
$function$;

CREATE OR REPLACE FUNCTION public.rydd_stoffpapirkurven()
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform intern.krev_registerbruker();
  perform intern.endring_som_system('papirkurvrydding');
  return intern.tom_papirkurv(interval '30 days', null);
end;
$function$;

CREATE OR REPLACE FUNCTION public.send_direktemelding(samtale uuid, klient_id uuid, tekst text, svar_til uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  aktor uuid := intern.krev_direktemeldinger();
  s public.direktesamtaler := intern.krev_direktesamtale(send_direktemelding.samtale, aktor);
  grenser jsonb := intern.direktemelding_grenser();
  t text;
  original uuid;
  ny uuid;
begin
  if send_direktemelding.klient_id is null then
    raise exception 'Meldingen mangler klient-ID.' using errcode = '22023';
  end if;
  -- 0: én om gangen per avsender, før takten telles.
  perform intern.las_direkteavsender(aktor);
  -- En utgått melding gis aldri tilbake: den slettes under før den nye settes inn.
  select m.id into ny from public.direktemeldinger m
  where m.samtale_id = s.id and m.forfatter_id = aktor and m.klient_id = send_direktemelding.klient_id
    and m.skrevet_kl >= now() - intern.direktemelding_lagringstid();
  if ny is not null then
    return intern.direktemelding_svar(ny, aktor);
  end if;
  t := intern.gyldig_meldingstekst(send_direktemelding.tekst);
  if (
    select count(*) from public.direktemeldinger m
    where m.samtale_id = s.id and m.forfatter_id = aktor and m.skrevet_kl > now() - interval '60 seconds'
  ) >= (grenser ->> 'maks_per_minutt')::int
  or (
    select count(*) from public.direktemeldinger m
    where m.forfatter_id = aktor and m.skrevet_kl > now() - interval '60 seconds'
  ) >= (grenser ->> 'maks_per_minutt_totalt')::int then
    raise exception 'Du sender meldinger for fort. Vent litt og prøv igjen.' using errcode = 'PT429';
  end if;
  -- 1 og 2: medlemskapene og begge deltakernes valg; 3: samtalen.
  perform intern.las_direktevilkar(s.bruker_lav, s.bruker_hoy);
  select * into s from public.direktesamtaler x where x.id = s.id for update;
  perform intern.slett_utgatte_direktemeldinger(s.id);
  -- 4: først nå leses medlemskapene, bryterne og blokkeringene.
  perform intern.krev_aktivt_medlemskap();
  perform intern.krev_uten_direktesperre(aktor, intern.direkte_motpart(s, aktor));
  select o.id into original from public.direktemeldinger o
  where o.id = send_direktemelding.svar_til
    and o.samtale_id = s.id
    and o.slettet_kl is null;
  s := intern.neste_direkteendring(s.id, true);
  insert into public.direktemeldinger (samtale_id, nr, forfatter_id, klient_id, tekst, svar_til, endring)
  values (s.id, s.siste_nr, aktor, send_direktemelding.klient_id, t, original, s.siste_endring)
  returning id into ny;
  return intern.direktemelding_svar(ny, aktor);
end;
$function$;

CREATE OR REPLACE FUNCTION public.send_gruppemelding(gruppe uuid, klient_id uuid, tekst text, svar_til uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  aktor uuid := (select auth.uid());
  c public.gruppechatter;
  t text;
  original uuid;
  ny uuid;
begin
  perform intern.krev_aktivt_medlemskap();
  c := intern.las_gruppechat(send_gruppemelding.gruppe);
  if send_gruppemelding.klient_id is null then
    raise exception 'Meldingen mangler klient-ID.' using errcode = '22023';
  end if;
  select m.id into ny from public.gruppemeldinger m
  where m.gruppe_id = c.gruppe_id and m.forfatter_id = aktor and m.klient_id = send_gruppemelding.klient_id;
  if ny is not null then
    return intern.gruppemelding_svar(ny);
  end if;
  t := intern.gyldig_meldingstekst(send_gruppemelding.tekst);
  if (
    select count(*) from public.gruppemeldinger m
    where m.gruppe_id = c.gruppe_id and m.forfatter_id = aktor and m.skrevet_kl > now() - interval '60 seconds'
  ) >= (intern.gruppechat_grenser() ->> 'maks_per_minutt')::int then
    raise exception 'Du sender meldinger for fort. Vent litt og prøv igjen.' using errcode = 'PT429';
  end if;
  select o.id into original from public.gruppemeldinger o
  where o.id = send_gruppemelding.svar_til
    and o.gruppe_id = c.gruppe_id
    and o.slettet_kl is null
    and o.skrevet_kl >= now() - intern.gruppechat_lagringstid();
  c := intern.neste_gruppechatendring(c.gruppe_id, true);
  insert into public.gruppemeldinger (gruppe_id, nr, forfatter_id, klient_id, tekst, svar_til, endring)
  values (c.gruppe_id, c.siste_nr, aktor, send_gruppemelding.klient_id, t, original, c.siste_endring)
  returning id into ny;
  return intern.gruppemelding_svar(ny);
end;
$function$;

CREATE OR REPLACE FUNCTION public.send_nanomelding(samtale uuid, klient_id uuid, tekst text, format jsonb DEFAULT '[]'::jsonb, svar_til uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  aktor uuid := (select auth.uid());
  c public.nanosamtaler;
  t text;
  f jsonb;
  original uuid;
  ny uuid;
begin
  perform intern.krev_aktivt_medlemskap();
  c := intern.las_nanosamtale(send_nanomelding.samtale);
  if send_nanomelding.klient_id is null then
    raise exception 'Meldingen mangler klient-ID.' using errcode = '22023';
  end if;
  select m.id into ny from public.nanomeldinger m
  where m.samtale_id = c.id and m.forfatter_id = aktor and m.klient_id = send_nanomelding.klient_id;
  if ny is not null then
    return intern.nanomelding_svar(ny);
  end if;
  t := intern.gyldig_nanotekst(send_nanomelding.tekst);
  f := intern.gyldig_nanoformat(send_nanomelding.format, char_length(t));
  -- Takten gjelder brukeren, på tvers av samtalene.
  if (
    select count(*) from public.nanomeldinger m
    where m.forfatter_id = aktor and m.skrevet_kl > now() - interval '60 seconds'
  ) >= (intern.nano_grenser() ->> 'maks_per_minutt')::int then
    raise exception 'Du sender meldinger for fort. Vent litt og prøv igjen.' using errcode = 'PT429';
  end if;
  select o.id into original from public.nanomeldinger o
  where o.id = send_nanomelding.svar_til and o.samtale_id = c.id;
  c := intern.neste_nanoendring(c.id, ny_melding => true);
  insert into public.nanomeldinger (samtale_id, nr, forfatter_id, fagmiljo_id, klient_id, tekst, format, svar_til, endring)
  values (c.id, c.siste_nr, aktor, intern.nanotilhorighet(aktor), send_nanomelding.klient_id, t, f, original, c.siste_endring)
  returning id into ny;
  return intern.nanomelding_svar(ny);
end;
$function$;

CREATE OR REPLACE FUNCTION public.sett_chatvalg(tillat boolean DEFAULT NULL::boolean, vis_aktiv boolean DEFAULT NULL::boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  aktor uuid := intern.krev_direktemeldinger();
  v public.chatvalg;
begin
  v := intern.las_egne_chatvalg(aktor);
  update public.chatvalg x
  set tillat_direktemeldinger = coalesce(sett_chatvalg.tillat, v.tillat_direktemeldinger),
      vis_aktiv = coalesce(sett_chatvalg.vis_aktiv, v.vis_aktiv),
      endret_kl = now()
  where x.bruker_id = aktor
  returning * into v;
  if not v.vis_aktiv then
    delete from public.chataktivitet a where a.bruker_id = aktor;
  end if;
  return public.mine_chatvalg();
end;
$function$;

CREATE OR REPLACE FUNCTION public.sett_diskusjonstekst(diskusjon uuid, tekst jsonb)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform intern.krev_innlogget();
  update public.diskusjoner d
  set tekst = sett_diskusjonstekst.tekst, skjult_kl = null, endret_kl = now()
  where d.id = sett_diskusjonstekst.diskusjon
    and d.arkivert_kl is null
    and d.forfatter_id = (select auth.uid())
    and intern.kan_lese_rekkevidde(d.omfang, d.fagmiljo_id, d.gruppe_id);
  if not found then
    raise exception 'Bare den som skrev tråden, kan endre innlegget, og ikke i en arkivert tråd.' using errcode = '42501';
  end if;
end;
$function$;

CREATE OR REPLACE FUNCTION public.sett_diskusjonstittel(diskusjon uuid, tittel text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  traad public.diskusjoner;
begin
  perform intern.krev_innlogget();
  traad := intern.lesbar_diskusjon(sett_diskusjonstittel.diskusjon);
  if traad.id is null or traad.arkivert_kl is not null then
    raise exception 'Tråden er arkivert eller finnes ikke.' using errcode = '42501';
  end if;
  if not intern.kan_styre_diskusjon(traad) then
    raise exception 'Bare den som startet tråden, eller en moderator, kan endre overskriften.' using errcode = '42501';
  end if;
  update public.diskusjoner d
  set tittel = btrim(sett_diskusjonstittel.tittel)
  where d.id = traad.id and d.tittel is distinct from btrim(sett_diskusjonstittel.tittel);
end;
$function$;

CREATE OR REPLACE FUNCTION public.sett_enhetsvarselvalg(formal text, pa boolean)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  aktor uuid := (select auth.uid());
begin
  perform intern.krev_aktivt_medlemskap();
  if aktor is null or pa is null or not intern.har_enhetsvarselformal(sett_enhetsvarselvalg.formal, aktor)
     or exists (select 1 from intern.enhetsvarselformal f where f.formal = sett_enhetsvarselvalg.formal and f.obligatorisk) then
    raise exception 'Finnes ikke.' using errcode = 'P0002';
  end if;
  insert into public.enhetsvarselvalg as v (bruker_id, formal, pa)
  values (aktor, sett_enhetsvarselvalg.formal, sett_enhetsvarselvalg.pa)
  on conflict on constraint enhetsvarselvalg_pkey do update
    set pa = excluded.pa, endret_kl = now()
    where v.pa is distinct from excluded.pa;
end;
$function$;

CREATE OR REPLACE FUNCTION public.sett_fagmiljoadministrator(bruker uuid, fagmiljo uuid, administrator boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  aktor uuid := (select auth.uid());
begin
  perform intern.krev_aktivt_medlemskap();
  perform intern.las_tilgang(aktor, case when administrator then 'Lokal administrator utpekt' else 'Lokal administrator fjernet' end);
  perform intern.krev_medlemskapsmyndighet(
    aktor, sett_fagmiljoadministrator.bruker, sett_fagmiljoadministrator.fagmiljo,
    case when administrator then 'gi_admin' else 'fjern_admin' end
  );

  if administrator then
    insert into public.fagmiljoadministratorer (bruker_id, fagmiljo_id, tildelt_av)
    select sett_fagmiljoadministrator.bruker, sett_fagmiljoadministrator.fagmiljo, aktor
    where not exists (
      select 1 from public.fagmiljoadministratorer a
      where a.bruker_id = sett_fagmiljoadministrator.bruker and a.fagmiljo_id = sett_fagmiljoadministrator.fagmiljo
        and a.til is null
    );
  else
    update public.fagmiljoadministratorer a set til = now()
    where a.bruker_id = sett_fagmiljoadministrator.bruker and a.fagmiljo_id = sett_fagmiljoadministrator.fagmiljo
      and a.til is null;
  end if;

  return intern.medlemskapssvar(bruker, fagmiljo);
end;
$function$;

CREATE OR REPLACE FUNCTION public.sett_funksjonsbryter(funksjon text, fagmiljo uuid, tilstand text, begrunnelse text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  aktor uuid;
  grunn text;
  avslag text;
begin
  aktor := (intern.krev_systemarkitekt('Bare systemarkitektene kan slå funksjoner av og på.')).id;
  if sett_funksjonsbryter.tilstand is null or sett_funksjonsbryter.tilstand not in ('av', 'utprøving', 'på') then
    raise exception 'Ukjent tilstand.' using errcode = '22023';
  end if;
  grunn := intern.funksjonsbegrunnelse(sett_funksjonsbryter.begrunnelse);
  perform intern.las_tilgang(aktor, grunn);
  if not exists (select 1 from public.funksjoner k where k.nokkel = sett_funksjonsbryter.funksjon) then
    raise exception 'Ukjent funksjon.' using errcode = 'P0002';
  end if;
  if not exists (select 1 from public.fagmiljoer f where f.id = sett_funksjonsbryter.fagmiljo) then
    raise exception 'Ukjent fagmiljø.' using errcode = 'P0002';
  end if;
  avslag := intern.funksjonsbryteravslag(sett_funksjonsbryter.funksjon, sett_funksjonsbryter.fagmiljo, sett_funksjonsbryter.tilstand);
  if avslag is not null then
    raise exception '%', avslag using errcode = '23514';
  end if;

  -- Uten rad er funksjonen alt av: da er det ingenting å endre eller logge.
  if sett_funksjonsbryter.tilstand <> 'av'
     or exists (select 1 from public.funksjonsbrytere b where b.funksjon = sett_funksjonsbryter.funksjon and b.fagmiljo_id = sett_funksjonsbryter.fagmiljo) then
    insert into public.funksjonsbrytere as b (funksjon, fagmiljo_id, tilstand, endret_av)
    values (sett_funksjonsbryter.funksjon, sett_funksjonsbryter.fagmiljo, sett_funksjonsbryter.tilstand, aktor)
    on conflict on constraint funksjonsbrytere_pkey do update
      set tilstand = excluded.tilstand, endret_kl = now(), endret_av = excluded.endret_av
      where b.tilstand is distinct from excluded.tilstand;
  end if;

  return jsonb_build_object('funksjon', sett_funksjonsbryter.funksjon, 'fagmiljo', sett_funksjonsbryter.fagmiljo, 'tilstand', sett_funksjonsbryter.tilstand);
end;
$function$;

CREATE OR REPLACE FUNCTION public.sett_gruppeoppgavestatus(oppgave uuid, status text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  o public.gruppeoppgaver;
begin
  perform intern.krev_aktivt_medlemskap();
  o := intern.las_gruppeoppgave(sett_gruppeoppgavestatus.oppgave);
  if not (
    intern.kan_styre_gruppe(o.gruppe_id)
    or (o.ansvarlig_id = (select auth.uid()) and intern.kan_ha_gruppeoppgave(o.gruppe_id, o.ansvarlig_id))
  ) then
    raise exception 'Bare den som har oppgaven, og de ansvarlige i gruppen, kan endre statusen.' using errcode = '42501';
  end if;
  if sett_gruppeoppgavestatus.status is null or sett_gruppeoppgavestatus.status not in ('ikke_paabegynt', 'paagaar', 'fullfort') then
    raise exception 'Ukjent status.' using errcode = '22023';
  end if;
  if o.status = sett_gruppeoppgavestatus.status then
    return;
  end if;
  update public.gruppeoppgaver x
  set status = sett_gruppeoppgavestatus.status,
      status_kl = now(),
      fullfort_kl = case when sett_gruppeoppgavestatus.status = 'fullfort' then now() end
  where x.id = o.id;
  if sett_gruppeoppgavestatus.status = 'fullfort' and o.ide_id is not null then
    perform intern.varsle_gruppeidebehandling(o.ide_id, 'fullfort', o.id);
  end if;
end;
$function$;

CREATE OR REPLACE FUNCTION public.sett_grupperolle(gruppe uuid, bruker uuid, rolle text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  g public.grupper := intern.las_gruppe(sett_grupperolle.gruppe, 'Rolle i gruppen endret');
begin
  if sett_grupperolle.rolle is null or sett_grupperolle.rolle not in ('medlem', 'moderator', 'ansvarlig') then
    raise exception 'Ukjent rolle.' using errcode = '22023';
  end if;
  perform intern.krev_gruppemyndighet((select auth.uid()), g, sett_grupperolle.bruker, 'rolle');
  if sett_grupperolle.rolle <> 'ansvarlig' and not exists (
    select 1 from public.gruppemedlemskap m
    where m.gruppe_id = g.id and m.status = 'aktiv' and m.rolle = 'ansvarlig' and m.bruker_id <> sett_grupperolle.bruker
  ) then
    raise exception 'Gruppen må ha minst én ansvarlig. Gjør en annen til ansvarlig først.' using errcode = '23514';
  end if;
  update public.gruppemedlemskap m set rolle = sett_grupperolle.rolle
  where m.gruppe_id = g.id and m.bruker_id = sett_grupperolle.bruker and m.status = 'aktiv'
    and m.rolle <> sett_grupperolle.rolle;
  return intern.gruppesvar(g.id, sett_grupperolle.bruker);
end;
$function$;

CREATE OR REPLACE FUNCTION public.sett_gruppesymbol(gruppe uuid, emoji text, bilde text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  g public.grupper := intern.las_gruppe(sett_gruppesymbol.gruppe, 'Gruppesymbolet endret');
  ren text := nullif(btrim(coalesce(sett_gruppesymbol.emoji, '')), '');
  sti text := nullif(btrim(coalesce(sett_gruppesymbol.bilde, '')), '');
begin
  perform intern.krev_gruppemyndighet((select auth.uid()), g, null, 'endre');
  if sti is not null then
    if ren is not null then
      raise exception 'Velg enten en emoji eller et bilde.' using errcode = '22023';
    end if;
    if not public.er_gruppesymbolsti(g.id::text, sti) then
      raise exception 'Bildet hører ikke til denne gruppen.' using errcode = '22023';
    end if;
    if sti is distinct from g.symbol_bilde and not exists (
      select 1 from storage.objects o
      where o.bucket_id = 'gruppesymboler' and o.name = sti and o.created_at > now() - interval '30 minutes'
    ) then
      raise exception 'Bildet er ikke lastet opp. Prøv igjen.' using errcode = '22023';
    end if;
  elsif ren is not null and not intern.er_gruppesymbolemoji(ren) then
    raise exception 'Symbolet må være én emoji.' using errcode = '22023';
  end if;

  update public.grupper x
  set symbol_emoji = case when sti is null then ren end,
      symbol_bilde = sti,
      symbol_endret_kl = now(),
      endret_kl = now()
  where x.id = g.id
  returning * into g;
  return intern.gruppesymbol(g);
end;
$function$;

CREATE OR REPLACE FUNCTION public.sett_oppgave_klar(oppgave uuid, klar boolean)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform intern.krev_idevalg_admin();
  perform intern.las_oppgave_for_endring(sett_oppgave_klar.oppgave);
  if sett_oppgave_klar.klar and exists (
    select 1 from public.oppgaver o where o.id = sett_oppgave_klar.oppgave and btrim(o.prompt) = ''
  ) then
    raise exception 'Skriv prompten før oppgaven merkes klar.' using errcode = '23514';
  end if;
  update public.oppgaver o
  set status = case when sett_oppgave_klar.klar then 'klar' else 'under_arbeid' end::public.oppgavestatus,
    klar_kl = case when sett_oppgave_klar.klar then coalesce(o.klar_kl, now()) end
  where o.id = sett_oppgave_klar.oppgave;
end;
$function$;

CREATE OR REPLACE FUNCTION public.sett_stilling(bruker uuid, stilling uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  avslag text[];
begin
  perform intern.krev_aktivt_medlemskap();
  avslag := intern.stillingsavslag((select auth.uid()), sett_stilling.bruker);
  if avslag is not null then
    raise exception '%', avslag[2] using errcode = avslag[1];
  end if;
  if sett_stilling.stilling is not null then
    perform 1 from public.stillinger s where s.id = sett_stilling.stilling for key share;
    if not found then
      raise exception 'Stillingen finnes ikke lenger. Velg en annen.' using errcode = 'P0002';
    end if;
  end if;
  update public.profiles p set stilling_id = sett_stilling.stilling
  where p.id = sett_stilling.bruker and p.stilling_id is distinct from sett_stilling.stilling;
  return sett_stilling.stilling;
end;
$function$;

CREATE OR REPLACE FUNCTION public.sett_stoffavoritt(stoff text, favoritt boolean)
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
begin
  if favoritt then
    insert into public.stoffavoritter (stoff) values (sett_stoffavoritt.stoff)
    on conflict on constraint stoffavoritter_pkey do nothing;
  else
    delete from public.stoffavoritter f
    where f.bruker_id = (select auth.uid()) and f.stoff = sett_stoffavoritt.stoff;
  end if;
end
$function$;

CREATE OR REPLACE FUNCTION public.sett_testmiljo(fagmiljo uuid, testmiljo boolean, begrunnelse text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  aktor uuid;
  grunn text;
  miljo public.fagmiljoer;
begin
  aktor := (intern.krev_systemarkitekt('Bare systemarkitektene kan merke testmiljøer.')).id;
  if sett_testmiljo.testmiljo is null then
    raise exception 'Oppgi om fagmiljøet er et testmiljø.' using errcode = '22023';
  end if;
  grunn := intern.funksjonsbegrunnelse(sett_testmiljo.begrunnelse);
  perform intern.las_tilgang(aktor, grunn);
  select f.* into miljo from public.fagmiljoer f where f.id = sett_testmiljo.fagmiljo;
  if not found then
    raise exception 'Ukjent fagmiljø.' using errcode = 'P0002';
  end if;
  if miljo.testmiljo is distinct from sett_testmiljo.testmiljo then
    if miljo.status <> 'aktiv' then
      raise exception 'Et arkivert fagmiljø kan ikke endres.' using errcode = '22023';
    end if;
    if miljo.standard and sett_testmiljo.testmiljo then
      raise exception 'Standardfagmiljøet kan ikke være et testmiljø.' using errcode = '22023';
    end if;
    update public.fagmiljoer f set testmiljo = sett_testmiljo.testmiljo where f.id = miljo.id;
  end if;
  return jsonb_build_object('fagmiljo', miljo.id, 'testmiljo', sett_testmiljo.testmiljo);
end;
$function$;

CREATE OR REPLACE FUNCTION public.sett_verktoysperre(omfang text, mal text, grunn text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  ny uuid;
begin
  perform intern.krev_systemarkitekt('Bare systemarkitektene kan deaktivere kliniske verktøy.');
  insert into public.verktoysperrer (omfang, mal, grunn, satt_av)
  values (sett_verktoysperre.omfang, nullif(btrim(sett_verktoysperre.mal), ''), btrim(sett_verktoysperre.grunn), (select auth.uid()))
  returning id into ny;
  return ny;
exception
  when unique_violation then
    raise exception 'Det er allerede en aktiv sperre for dette.' using errcode = '23505';
end;
$function$;

CREATE OR REPLACE FUNCTION public.skjul_direktesamtale(samtale uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  aktor uuid := intern.krev_direktemeldinger();
  s public.direktesamtaler := intern.krev_direktesamtale(skjul_direktesamtale.samtale, aktor);
begin
  perform intern.egen_direktestatus(s.id, aktor);
  update public.direktesamtale_status st
  set skjult_til_nr = s.siste_nr
  where st.samtale_id = s.id and st.bruker_id = aktor;
end;
$function$;

CREATE OR REPLACE FUNCTION public.skjul_i_diskusjon(diskusjon uuid, kommentar uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  lagret jsonb;
begin
  perform intern.krev_moderering(skjul_i_diskusjon.diskusjon);
  if skjul_i_diskusjon.kommentar is null then
    select d.tekst into lagret
    from public.diskusjoner d
    where d.id = skjul_i_diskusjon.diskusjon and d.tekst is not null
    for update;
  else
    select k.tekst into lagret
    from public.diskusjonskommentarer k
    where k.id = skjul_i_diskusjon.kommentar
      and k.diskusjon_id = skjul_i_diskusjon.diskusjon
      and not k.slettet
      and k.skjult_kl is null
    for update;
  end if;
  if lagret is null then
    return;
  end if;

  delete from public.diskusjon_skjulte_tekster s
  where s.diskusjon_id = skjul_i_diskusjon.diskusjon
    and s.kommentar_id is not distinct from skjul_i_diskusjon.kommentar;
  insert into public.diskusjon_skjulte_tekster (diskusjon_id, kommentar_id, tekst)
  values (skjul_i_diskusjon.diskusjon, skjul_i_diskusjon.kommentar, lagret);

  if skjul_i_diskusjon.kommentar is null then
    update public.diskusjoner d
    set tekst = null, skjult_kl = now()
    where d.id = skjul_i_diskusjon.diskusjon;
  else
    update public.diskusjonskommentarer k
    set tekst = null, skjult_kl = now()
    where k.id = skjul_i_diskusjon.kommentar;
  end if;
end;
$function$;

CREATE OR REPLACE FUNCTION public.slett_direktemelding(melding uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  aktor uuid := intern.krev_direktemeldinger();
  m public.direktemeldinger := intern.krev_direktemelding(slett_direktemelding.melding, aktor);
  s public.direktesamtaler;
begin
  select * into s from public.direktesamtaler x where x.id = m.samtale_id for update;
  m := intern.krev_direktemelding(slett_direktemelding.melding, aktor);
  if m.slettet_kl is null then
    s := intern.neste_direkteendring(s.id, false);
    update public.direktemeldinger x
    set tekst = null,
        slettet_kl = now(),
        slettet_som = case when m.forfatter_id is not distinct from aktor then 'forfatter' else 'motpart' end,
        endring = s.siste_endring
    where x.id = m.id;
    delete from public.direktereaksjoner r where r.melding_id = m.id;
    perform intern.ny_endring_for_direktesvar(s.id, m.id);
  end if;
  return intern.direktemelding_svar(m.id, aktor);
end;
$function$;

CREATE OR REPLACE FUNCTION public.slett_diskusjon(diskusjon uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  bruker uuid := intern.krev_innlogget();
  traad public.diskusjoner;
begin
  traad := intern.lesbar_diskusjon(slett_diskusjon.diskusjon);
  if traad.id is null then
    raise exception 'Tråden finnes ikke lenger.' using errcode = 'P0002';
  end if;
  -- En tråd uten forfatter (brukeren er slettet) er ingens egen: bare en moderator sletter den.
  if not intern.kan_moderere_diskusjon(traad) and not coalesce(
    traad.forfatter_id = bruker
    and traad.arkivert_kl is null
    and intern.diskusjon_bare_egne(traad.id, bruker),
    false
  ) then
    raise exception 'Du kan bare slette en tråd du har startet selv, før andre har skrevet i den.' using errcode = '42501';
  end if;
  delete from public.diskusjoner d where d.id = traad.id;
  if traad.arkivert_kl is null then
    perform intern.ordne_diskusjoner(traad.side, traad.fagmiljo_id, traad.kategori_id);
  end if;
end;
$function$;

CREATE OR REPLACE FUNCTION public.slett_gruppemelding(melding uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  aktor uuid := (select auth.uid());
  m public.gruppemeldinger;
  c public.gruppechatter;
begin
  perform intern.krev_aktivt_medlemskap();
  m := intern.krev_gruppemelding(slett_gruppemelding.melding);
  c := intern.las_gruppechat(m.gruppe_id, true);
  m := intern.krev_gruppemelding(slett_gruppemelding.melding);
  if m.slettet_kl is not null then
    return intern.gruppemelding_svar(m.id);
  end if;
  if not ((m.forfatter_id = aktor and intern.kan_skrive_i_gruppechat(m.gruppe_id)) or intern.kan_moderere_gruppechat(m.gruppe_id)) then
    raise exception 'Bare den som skrev meldingen, og moderatorene i gruppen, kan slette den.' using errcode = '42501';
  end if;
  c := intern.neste_gruppechatendring(c.gruppe_id, false);
  update public.gruppemeldinger x
  set tekst = null,
      slettet_kl = now(),
      slettet_av = aktor,
      slettet_som = case when m.forfatter_id is not distinct from aktor then 'forfatter' else 'moderator' end,
      endring = c.siste_endring
  where x.id = m.id;
  delete from public.gruppereaksjoner r where r.melding_id = m.id;
  perform intern.ny_endring_for_gruppesvar(c.gruppe_id, m.id);
  return intern.gruppemelding_svar(m.id);
end;
$function$;

CREATE OR REPLACE FUNCTION public.slett_nanomelding(melding uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  m public.nanomeldinger;
  c public.nanosamtaler;
begin
  perform intern.krev_aktivt_medlemskap();
  m := intern.krev_nanomelding(slett_nanomelding.melding);
  c := intern.las_nanosamtale(m.samtale_id);
  m := intern.krev_nanomelding(slett_nanomelding.melding);
  if not (m.forfatter_id is not distinct from (select auth.uid()) or intern.kan_moderere_nanosamtale(m.samtale_id)) then
    raise exception 'Bare den som skrev meldingen, og de som modererer samtalen, kan slette den.' using errcode = '42501';
  end if;
  c := intern.neste_nanoendring(c.id, sletting => true);
  update public.nanomeldinger x set endring = c.siste_endring where x.svar_til = m.id;
  delete from public.nanomeldinger x where x.id = m.id;
end;
$function$;

CREATE OR REPLACE FUNCTION public.slett_pushabonnement(endepunkt text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform intern.krev_aktivt_medlemskap();
  delete from public.pushabonnementer p
  where p.endepunkt = slett_pushabonnement.endepunkt and p.bruker_id = (select auth.uid());
end;
$function$;

CREATE OR REPLACE FUNCTION public.slett_referanse(objekt uuid, forventet_revisjon integer)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  forfatter public.profiles := intern.krev_redaktor();
  gjeldende public.objektrevisjoner;
begin
  perform intern.krev_myndighet(objekt, 'slette referanser');
  gjeldende := intern.laas_utkast(objekt, forventet_revisjon);

  -- Låsen holder unna en samtidig lagring som ville sitert referansen:
  -- koblingen dit venter på den, og avvises når referansen er borte. Objektet
  -- låses før referanseraden, i samme rekkefølge som krev_gyldig_kobling.
  perform 1 from public.redigerbare_objekter o where o.id = objekt for update;

  if (select o.type from public.redigerbare_objekter o where o.id = objekt) <> 'referanse' then
    raise exception 'Bare referanser kan slettes.' using errcode = '22023';
  end if;

  if exists (select 1 from public.objektpubliseringer p where p.objekt_id = objekt) then
    raise exception 'Referansen har vært publisert og kan ikke slettes. Arkiver den i stedet.'
      using errcode = '22023';
  end if;

  -- I bruk er også det som bare står i en eldre revisjon av noe: den skal
  -- fortsatt kunne gjenopprettes.
  if exists (select 1 from public.referansekoblinger k where k.referanse_id = objekt)
    or exists (
      select 1 from public.objektrevisjoner r
      where r.objekt_id <> objekt and strpos(lower(r.innhold::text), objekt::text) > 0
    )
  then
    raise exception 'Referansen er i bruk, nå eller i historikken, og kan ikke slettes. Arkiver den i stedet.'
      using errcode = '22023';
  end if;

  insert into public.slettede_referanser (
    objekt_id, innhold, revisjon, slettet_av, slettet_av_fornavn, slettet_av_etternavn
  )
  values (
    objekt, gjeldende.innhold, gjeldende.revisjon,
    forfatter.id, forfatter.first_name, forfatter.last_name
  );

  perform set_config('intern.sletter_referanse', objekt::text, true);
  delete from public.objekttilstander t where t.objekt_id = objekt;
  delete from public.objektrevisjoner r where r.objekt_id = objekt;
  delete from public.redigerbare_objekter o where o.id = objekt;
  perform set_config('intern.sletter_referanse', '', true);

  return objekt;
end;
$function$;

CREATE OR REPLACE FUNCTION public.slett_stoff(stoff text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  bruker uuid := intern.krev_registerbruker();
  side uuid;
begin
  select s.objekt_id into side from public.infosider s where s.slug = slett_stoff.stoff limit 1;
  if side is null then
    raise exception 'Stoffet har ingen fagside å slette. Arkiver det i stedet.' using errcode = '22023';
  end if;
  if not intern.er_systemarkitekt(bruker) and intern.stoffside_har_innhold(side) then
    raise exception 'Bare systemarkitektene kan slette en fagside med innhold. Arkiver den i stedet.' using errcode = '42501';
  end if;
  insert into public.stoffstatus (stoff, status, endret_av)
  values (slett_stoff.stoff, 'papirkurv', bruker)
  on conflict on constraint stoffstatus_pkey do update set status = 'papirkurv', endret_av = excluded.endret_av, endret_kl = now();
end;
$function$;

CREATE OR REPLACE FUNCTION public.slett_stoff_for_godt(stoff text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  admin public.profiles := intern.krev_systemarkitekt('Bare systemarkitektene kan slette fagsider for godt.');
begin
  if not exists (
    select 1 from public.stoffstatus s
    where s.stoff = slett_stoff_for_godt.stoff and s.status = 'papirkurv'
    for update
  ) then
    raise exception 'Fagsiden ligger ikke i papirkurven.' using errcode = 'P0002';
  end if;
  perform intern.fjern_stoff(slett_stoff_for_godt.stoff, admin.id);
end;
$function$;

CREATE OR REPLACE FUNCTION public.slett_stoffkategori(kategori uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  rad public.stoffkategorier;
begin
  perform intern.krev_registerbruker();
  rad := intern.laas_stoffkategori(slett_stoffkategori.kategori);
  if not intern.er_systemarkitekt((select auth.uid())) and exists (
    select 1 from public.stoffplasseringer p
    join public.stoffkategorier k on k.id = p.kategori_id
    where k.id = rad.id or k.forelder_id = rad.id
  ) then
    raise exception 'Kategorien har stoffer. Flytt dem først, eller be en systemarkitekt slette den.' using errcode = '42501';
  end if;
  delete from public.stoffkategorier k where k.id = rad.id;
  perform intern.ordne_stoffkategorier(rad.forelder_id);
end;
$function$;

CREATE OR REPLACE FUNCTION public.sok_direktemottakere(sok text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  aktor uuid := intern.krev_direktemeldinger();
  ord text[];
begin
  if not intern.tillater_direktemeldinger(aktor) then
    raise exception 'Slå på «Tillat direktemeldinger» for å finne andre.' using errcode = 'PT409';
  end if;
  ord := intern.personsokord(sok_direktemottakere.sok);
  return intern.personsoktreff(ord, array(
    select v.bruker_id
    from public.chatvalg v
    where v.tillat_direktemeldinger
      and v.bruker_id <> aktor
  ), false, 'direkte', aktor, null);
end;
$function$;

CREATE OR REPLACE FUNCTION public.sok_gruppekandidater(gruppe uuid, sok text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  aktor uuid := (select auth.uid());
  g public.grupper;
  ord text[];
begin
  perform intern.krev_aktivt_medlemskap();
  select * into g from public.grupper x where x.id = sok_gruppekandidater.gruppe;
  perform intern.krev_gruppemyndighet(aktor, g, null, 'endre');
  ord := intern.personsokord(sok_gruppekandidater.sok);
  return intern.personsoktreff(ord, array(
    select k
    from unnest(intern.personsokbare(aktor)) k
    where not exists (
      select 1 from public.gruppemedlemskap m
      where m.gruppe_id = g.id and m.bruker_id = k and m.status <> 'avsluttet'
    )
  ), true, 'gruppe', aktor, g.id);
end;
$function$;

CREATE OR REPLACE FUNCTION public.sok_medlemskandidater(fagmiljo uuid, sok text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  aktor uuid := (select auth.uid());
  f public.fagmiljoer;
  avslag text[];
  ord text[];
begin
  perform intern.krev_aktivt_medlemskap();
  -- Kontrollene for fagmiljøet og den innloggede, som `legg_til_medlem` gjør
  -- for et brukernavn som ikke finnes: alt før personen, som her ikke er valgt.
  avslag := intern.medlemskapsavslag(aktor, null, sok_medlemskandidater.fagmiljo, 'gi');
  if avslag is not null and avslag[2] is distinct from 'Ukjent bruker.' then
    raise exception '%', avslag[2] using errcode = avslag[1];
  end if;
  select * into f from public.fagmiljoer x where x.id = sok_medlemskandidater.fagmiljo;
  ord := intern.personsokord(sok_medlemskandidater.sok);
  return intern.personsoktreff(ord, array(
    select k
    from unnest(intern.personsokbare(aktor)) k
    where not exists (
      select 1 from public.medlemskap m
      where m.bruker_id = k and m.fagmiljo_id = f.id and m.status = 'aktiv'
    )
  ), true, 'medlem', aktor, f.id);
end;
$function$;

CREATE OR REPLACE FUNCTION public.sok_virkestoff(sok text, antall integer DEFAULT 20)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select intern.krev_aktivt_medlemskap();
  select intern.virkestofftreff(array[sok], null, antall, false)
$function$;

CREATE OR REPLACE FUNCTION public.sokedata_versjoner()
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select intern.krev_aktivt_medlemskap();
  select jsonb_build_object(
    'sider', (select v.last_value::text from intern.publisert_innhold_versjon v) || ':' || current_date::text,
    'fest', coalesce((
      select max(s.id)::text from legemiddeldata.synkroniseringer s
      where s.kilde = 'FEST' and s.status = 'fullfort'), '0'),
    'cypinfo', coalesce((
      select max(s.id)::text from cypinfo.synkroniseringer s where s.status = 'fullfort'), '0'),
    'laboratorier', coalesce((
      select max(s.id)::text from farmakologiportalen.synkroniseringer s where s.status = 'fullfort'), '0')
  )
$function$;

CREATE OR REPLACE FUNCTION public.stillingsbruk()
 RETURNS TABLE(stilling_id uuid, antall integer)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform intern.krev_systemarkitekt();
  return query
  select p.stilling_id, count(*)::integer
  from public.profiles p
  where p.stilling_id is not null
  group by p.stilling_id;
end;
$function$;

CREATE OR REPLACE FUNCTION public.stoffsider_som_json(sider uuid[], sidetilstand objekttilstand)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
begin
  return (
    with valgte as (
      select s.objekt_id, s.navn, s.slug
      from public.infosider s
      where s.tilstand = sidetilstand and s.objekt_id = any (stoffsider_som_json.sider)
    ),
    elementer as (
      select e.infoside_id, e.objekt_id
      from valgte v
      join public.innholdselementer e on e.infoside_id = v.objekt_id and e.tilstand = sidetilstand
    ),
    -- Referansene siden siterer: fra panelene (på siden), kortene og teksten.
    -- Et utkast som deler koblingene, har dem i den publiserte tilstanden (som
    -- `gjeldende_referansekoblinger`); for det publiserte faller oppslaget bort.
    siteringer as (
      select distinct o.infoside_id, k.referanse_id
      from (
        select v.objekt_id as infoside_id, v.objekt_id from valgte v
        union all
        select e.infoside_id, e.objekt_id from elementer e
      ) o
      left join public.objekttilstander d
        on sidetilstand <> 'publisert' and d.objekt_id = o.objekt_id and d.tilstand = sidetilstand and d.deler_koblinger
      join public.referansekoblinger k
        on k.objekt_id = o.objekt_id and k.tilstand = case when d.deler_koblinger then 'publisert' else sidetilstand end
    ),
    referanser_per_side as (
      select s.infoside_id, jsonb_agg(s.referanse_id order by s.referanse_id) as referanser
      from siteringer s
      group by s.infoside_id
    )
    select jsonb_build_object(
      'sider', coalesce(
        (
          select jsonb_agg(
            jsonb_build_object(
              'stoff', jsonb_build_object('id', v.objekt_id, 'slug', v.slug, 'navn', v.navn),
              'infoside', ui.json,
              -- Elementene bygges her, etter sorteringen av sidene, så sorteringen
              -- ikke bærer med seg alt innholdet.
              'elementer', coalesce(
                (
                  select jsonb_agg(public.utgave_som_json(u) order by u.objekt_id)
                  from public.innholdselementer e
                  join public.objektutgaver u on u.objekt_id = e.objekt_id and u.tilstand = sidetilstand
                  where e.infoside_id = v.objekt_id and e.tilstand = sidetilstand
                ),
                '[]'::jsonb
              ),
              'referanser', coalesce(r.referanser, '[]'::jsonb)
            )
            order by lower(v.navn)
          )
          from valgte v
          join lateral (
            select public.utgave_som_json(u) as json
            from public.objektutgaver u
            where u.objekt_id = v.objekt_id and u.tilstand = sidetilstand
          ) ui on true
          left join referanser_per_side r on r.infoside_id = v.objekt_id
        ),
        '[]'::jsonb
      ),
      'referanser', coalesce(
        (
          select jsonb_agg(public.utgave_som_json(u) order by u.objekt_id)
          from public.objektutgaver u
          where u.tilstand = sidetilstand and u.objekt_id in (select referanse_id from siteringer)
        ),
        '[]'::jsonb
      )
    )
  );
end
$function$;

CREATE OR REPLACE FUNCTION public.svar_pa_forslag(forslag uuid, tekst text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  rad public.endringsforslag;
  ren text := btrim(coalesce(svar_pa_forslag.tekst, ''));
begin
  perform intern.krev_aktivt_medlemskap();
  rad := intern.eget_forslag(svar_pa_forslag.forslag);
  if ren = '' then
    raise exception 'Skriv et svar.' using errcode = '22023';
  end if;
  if char_length(ren) > 4000 then
    raise exception 'Svaret kan være høyst 4000 tegn.' using errcode = '22023';
  end if;
  if rad.status = 'venter_pa_forslagsstiller' then
    perform intern.forslagsovergang(rad.id, array['venter_pa_forslagsstiller'], 'under_behandling', 'presisering', ren);
  else
    perform intern.forslagsovergang(rad.id, array['ny', 'under_behandling'], null, 'kommentar', ren);
  end if;
end;
$function$;

CREATE OR REPLACE FUNCTION public.svar_paa_gruppeinvitasjon(gruppe uuid, godta boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  aktor uuid := (select auth.uid());
  g public.grupper;
  rad public.gruppemedlemskap;
begin
  perform intern.krev_aktivt_medlemskap();
  perform set_config(
    'ousfar.tilgangsgrunn',
    case when svar_paa_gruppeinvitasjon.godta then 'Invitasjonen godtatt' else 'Invitasjonen avslått' end,
    true
  );
  select * into g from public.grupper x where x.id = svar_paa_gruppeinvitasjon.gruppe for update;
  select * into rad from public.gruppemedlemskap m
  where m.gruppe_id = g.id and m.bruker_id = aktor and m.status <> 'avsluttet'
  for update;
  if rad.id is null then
    -- En invitasjon som alt er avslått eller trukket tilbake: avslått igjen.
    if not svar_paa_gruppeinvitasjon.godta
      and exists (select 1 from public.gruppemedlemskap m where m.gruppe_id = g.id and m.bruker_id = aktor)
    then
      return intern.gruppesvar(g.id, aktor);
    end if;
    raise exception 'Du har ingen invitasjon til denne gruppen.' using errcode = '42501';
  end if;
  if rad.status = 'aktiv' then
    if svar_paa_gruppeinvitasjon.godta then
      return intern.gruppesvar(g.id, aktor);
    end if;
    raise exception 'Du er alt med i gruppen. Forlat den i stedet.' using errcode = '42501';
  end if;
  if svar_paa_gruppeinvitasjon.godta then
    if g.status <> 'aktiv' or not intern.kan_vaere_med_i_gruppe(g, aktor) then
      raise exception 'Du kan ikke bli med i denne gruppen nå.' using errcode = '42501';
    end if;
    update public.gruppemedlemskap m set status = 'aktiv', aktiv_fra = now() where m.id = rad.id;
  else
    update public.gruppemedlemskap m set status = 'avsluttet', til = now() where m.id = rad.id;
  end if;
  return intern.gruppesvar(g.id, aktor);
end;
$function$;

CREATE OR REPLACE FUNCTION public.ta_forslag(forslag uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  f public.endringsforslag := intern.krev_forslag_til_behandling(ta_forslag.forslag);
begin
  if f.status = 'ny' then
    perform intern.ta_hvis_nytt(f);
    return;
  end if;
  if f.behandler_id is not distinct from auth.uid() and f.status in ('under_behandling', 'venter_pa_forslagsstiller') then
    return;
  end if;
  perform intern.forslagsovergang(f.id, array['under_behandling', 'venter_pa_forslagsstiller'], null, 'tatt');
  update public.endringsforslag e set behandler_id = auth.uid() where e.id = f.id;
end;
$function$;

CREATE OR REPLACE FUNCTION public.ta_oppgaver(numre integer[])
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  ikke_klare text;
begin
  if coalesce(cardinality(ta_oppgaver.numre), 0) = 0 then
    raise exception 'Nevn oppgavene som skal tas.' using errcode = '22023';
  end if;
  perform 1 from public.oppgaver o where o.nummer = any (ta_oppgaver.numre) for update;
  select string_agg(format('%s (%s)', intern.oppgavekode(n), coalesce(o.status::text, 'finnes ikke')), ', ' order by n)
  into ikke_klare
  from unnest(ta_oppgaver.numre) n
  left join public.oppgaver o on o.nummer = n
  where o.status is distinct from 'klar';
  if ikke_klare is not null then
    raise exception 'Ikke klar til implementering: %', ikke_klare using errcode = 'PT409';
  end if;
  update public.oppgaver o set status = 'haandteres', tatt_kl = now()
  where o.nummer = any (ta_oppgaver.numre);
end;
$function$;

CREATE OR REPLACE FUNCTION public.tilbakekall_redaktoransvar(ansvar uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  aktor uuid := (select auth.uid());
  a public.redaktoransvar;
begin
  perform intern.krev_aktivt_medlemskap();
  if aktor is null then
    raise exception 'Logg inn for å tilbakekalle redaktøransvar.' using errcode = '42501';
  end if;
  perform intern.las_tilgang(aktor, 'Redaktøransvar tilbakekalt i administrasjonen');

  select * into a from public.redaktoransvar x where x.id = tilbakekall_redaktoransvar.ansvar for update;
  if found and a.bruker_id = aktor then
    raise exception 'Du kan ikke tilbakekalle ditt eget redaktøransvar. Be en administrator om det.' using errcode = '42501';
  end if;
  if not found or not intern.kan_administrere_redaktoransvar(aktor, intern.redaktoransvarets_fagmiljo(a.omrade, a.ressurs_id, a.fagmiljo_id)) then
    raise exception 'Fant ikke redaktøransvaret.' using errcode = 'PT404';
  end if;
  if a.tilbakekalt_kl is null then
    update public.redaktoransvar x set tilbakekalt_kl = now(), tilbakekalt_av = aktor where x.id = a.id;
  end if;
end;
$function$;

CREATE OR REPLACE FUNCTION public.tildel_gruppeoppgave(oppgave uuid, ansvarlig uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  o public.gruppeoppgaver := intern.las_gruppeoppgave(tildel_gruppeoppgave.oppgave);
begin
  perform intern.krev_styre_gruppeoppgaver(o.gruppe_id);
  if o.ansvarlig_id is not distinct from tildel_gruppeoppgave.ansvarlig then
    return;
  end if;
  if tildel_gruppeoppgave.ansvarlig is not null and not intern.kan_ha_gruppeoppgave(o.gruppe_id, tildel_gruppeoppgave.ansvarlig) then
    raise exception 'Oppgaven kan bare gis til et aktivt medlem av gruppen.' using errcode = '22023';
  end if;
  update public.gruppeoppgaver x set ansvarlig_id = tildel_gruppeoppgave.ansvarlig
  where x.id = o.id
  returning * into o;
  perform intern.varsle_tildelt_gruppeoppgave(o);
end;
$function$;

CREATE OR REPLACE FUNCTION public.tildel_redaktoransvar(bruker uuid, omrade text, ressurs uuid DEFAULT NULL::uuid, fagmiljo uuid DEFAULT NULL::uuid, merknad text DEFAULT NULL::text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  aktor uuid := (select auth.uid());
  malfagmiljo uuid;
  f public.fagmiljoer;
  tekst text := nullif(btrim(coalesce(tildel_redaktoransvar.merknad, '')), '');
  svar uuid;
begin
  perform intern.krev_aktivt_medlemskap();
  if aktor is null then
    raise exception 'Logg inn for å gi redaktøransvar.' using errcode = '42501';
  end if;
  perform intern.las_tilgang(aktor, 'Redaktøransvar gitt i administrasjonen');

  if tildel_redaktoransvar.omrade is null or tildel_redaktoransvar.omrade not in ('ressurs', 'fortolkning', 'fagsider') then
    raise exception 'Ukjent område for redaktøransvaret.' using errcode = '22023';
  end if;
  if tildel_redaktoransvar.omrade = 'ressurs' then
    if tildel_redaktoransvar.ressurs is null or tildel_redaktoransvar.fagmiljo is not null then
      raise exception 'Velg én fagside eller ett regelsett.' using errcode = '22023';
    end if;
    if not intern.kan_lese_objekt(tildel_redaktoransvar.ressurs, aktor) then
      raise exception 'Fant ikke ressursen.' using errcode = 'PT404';
    end if;
    if not intern.er_ressurstype((select o.type from public.redigerbare_objekter o where o.id = tildel_redaktoransvar.ressurs)) then
      raise exception 'Bare en fagside eller et regelsett kan få en egen redaktør.' using errcode = '22023';
    end if;
  elsif tildel_redaktoransvar.omrade = 'fortolkning' then
    if tildel_redaktoransvar.fagmiljo is null or tildel_redaktoransvar.ressurs is not null then
      raise exception 'Velg fagmiljøet fortolkningen hører til.' using errcode = '22023';
    end if;
    if not exists (select 1 from public.fagmiljoer x where x.id = tildel_redaktoransvar.fagmiljo) then
      raise exception 'Ukjent fagmiljø.' using errcode = 'P0002';
    end if;
  elsif tildel_redaktoransvar.ressurs is not null or tildel_redaktoransvar.fagmiljo is not null then
    raise exception 'Ansvaret for fagsidene gjelder alle fagsidene.' using errcode = '22023';
  end if;

  -- Myndigheten før brukeren, så den som ikke har den, ikke får vite hvem som finnes.
  malfagmiljo := intern.redaktoransvarets_fagmiljo(tildel_redaktoransvar.omrade, tildel_redaktoransvar.ressurs, tildel_redaktoransvar.fagmiljo);
  if malfagmiljo is null then
    if not intern.er_systemarkitekt(aktor) then
      raise exception 'Bare systemarkitektene kan gi nasjonalt redaktøransvar.' using errcode = '42501';
    end if;
    if not intern.nasjonale_redaktorer_aktivert() then
      raise exception 'Nasjonalt redaktøransvar for fagsidene er ikke slått på ennå. Det slås på når Nanomol Fag har avklart hvordan godkjente forslag går inn i kurateringen.'
        using errcode = '42501';
    end if;
  else
    select * into strict f from public.fagmiljoer x where x.id = malfagmiljo;
    if not intern.kan_administrere_redaktoransvar(aktor, f.id) then
      raise exception 'Du administrerer ikke %.', f.navn using errcode = '42501';
    end if;
    if f.status <> 'aktiv' then
      raise exception '% er arkivert.', f.navn using errcode = 'PT409';
    end if;
  end if;

  if tildel_redaktoransvar.bruker is null or not exists (select 1 from public.profiles p where p.id = tildel_redaktoransvar.bruker) then
    raise exception 'Ukjent bruker.' using errcode = 'P0002';
  end if;
  if tildel_redaktoransvar.bruker = aktor then
    raise exception 'Du kan ikke gi deg selv redaktøransvar. Be en annen administrator om det.' using errcode = '42501';
  end if;
  if malfagmiljo is null then
    if not intern.har_aktivt_medlemskap(tildel_redaktoransvar.bruker) then
      raise exception 'Brukeren har ikke et aktivt medlemskap i Nanomol.' using errcode = 'PT409';
    end if;
  elsif not exists (
    select 1 from public.medlemskap m
    where m.bruker_id = tildel_redaktoransvar.bruker and m.fagmiljo_id = malfagmiljo and m.status = 'aktiv'
  ) then
    raise exception 'Brukeren må være aktivt medlem av %.', f.navn using errcode = 'PT409';
  end if;
  if tekst is not null and char_length(tekst) > 300 then
    raise exception 'Merknaden kan være høyst 300 tegn.' using errcode = '22023';
  end if;

  select a.id into svar
  from public.redaktoransvar a
  where a.bruker_id = tildel_redaktoransvar.bruker
    and a.omrade = tildel_redaktoransvar.omrade
    and a.ressurs_id is not distinct from tildel_redaktoransvar.ressurs
    and a.fagmiljo_id is not distinct from tildel_redaktoransvar.fagmiljo
    and a.tilbakekalt_kl is null;
  if svar is not null then
    return svar;
  end if;

  insert into public.redaktoransvar (bruker_id, omrade, ressurs_id, fagmiljo_id, tildelt_av, merknad)
  values (
    tildel_redaktoransvar.bruker, tildel_redaktoransvar.omrade, tildel_redaktoransvar.ressurs,
    tildel_redaktoransvar.fagmiljo, aktor, tekst
  )
  returning id into svar;
  return svar;
end;
$function$;

CREATE OR REPLACE FUNCTION public.tilgangsnokkel_pilot()
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$ select intern.tilgangsnokkel_pilot() $function$;

CREATE OR REPLACE FUNCTION public.tilgangstoken_hook(event jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  bruker uuid := nullif(event ->> 'user_id', '')::uuid;
  metode text := event ->> 'authentication_method';
  adresse text := lower(nullif(event -> 'claims' ->> 'email', ''));
  amr jsonb := case when jsonb_typeof(event -> 'claims' -> 'amr') = 'array' then event -> 'claims' -> 'amr' else '[]'::jsonb end;
  gjeldende text;
  med_passord boolean;
  med_nokkel boolean;
begin
  -- Nanomol logger inn med passord, med en engangskode (`verifyOtp`, som gir
  -- `otp`), med en tilgangsnøkkel (`passkey`) og ved fornyelse. Alle andre
  -- veier Auth har, blant dem lenker og PKCE-innløsning av en kode senere
  -- (`magiclink`, `recovery`, `invite` og `email_change`), gir ikke noe token.
  if metode is null or metode not in ('password', 'otp', 'passkey', 'token_refresh') then
    return jsonb_build_object('error', jsonb_build_object(
      'http_code', 403,
      'message', 'Denne innloggingsmåten brukes ikke i Nanomol.'
    ));
  end if;

  -- En engangskode gir et token bare når den samme transaksjonen har brukt
  -- opp en kode som fortsatt fantes (`intern.merk_brukt_kode`). En kode som
  -- ble lest før adressen ble endret, er allerede trukket tilbake når Auth
  -- bruker den opp, så den gir ingenting, selv om Auth har lest kontoen på
  -- nytt med den nye adressen.
  if metode = 'otp' and current_setting('nanomol.brukt_kode', true) is distinct from bruker::text then
    return jsonb_build_object('error', jsonb_build_object(
      'http_code', 401,
      'message', 'Koden virker ikke lenger. Be om en ny kode.'
    ));
  end if;

  -- Tokenet bærer adressen Auth leste kontoen med. Er den ikke lenger
  -- kontoens, gir det ikke noe token. Låsen venter til en adresseendring som
  -- er i gang, er ferdig.
  if bruker is not null and adresse is not null then
    select lower(u.email) into gjeldende from auth.users u where u.id = bruker for key share;
    if gjeldende is distinct from adresse then
      return jsonb_build_object('error', jsonb_build_object(
        'http_code', 401,
        'message', 'Kontoen har fått en ny e-postadresse. Logg inn med en ny kode.'
      ));
    end if;
  end if;

  -- Tilgangsnøkkel bare for dem piloten gjelder, og bare mens den står på:
  -- ved innloggingen og ved hver fornyelse av en økt som ble startet med en.
  med_nokkel := metode = 'passkey' or exists (select 1 from jsonb_array_elements(amr) a where a ->> 'method' = 'passkey');
  if med_nokkel and not intern.kan_bruke_tilgangsnokler(bruker) then
    return jsonb_build_object('error', jsonb_build_object(
      'http_code', 403,
      'message', 'Innlogging med tilgangsnøkkel er ikke slått på for kontoen din. Logg inn med en engangskode på e-post.'
    ));
  end if;

  if metode = 'otp' and bruker is not null then
    -- En registrering som går galt, skal aldri stoppe en innlogging.
    begin
      insert into intern.epostbekreftelser as b (bruker_id, epost)
      select u.id, lower(u.email) from auth.users u where u.id = bruker and u.email is not null
      on conflict (bruker_id) do update
        set epost = excluded.epost,
            siste_kl = now(),
            forste_kl = case when b.epost = excluded.epost then b.forste_kl else now() end;
    exception when others then
      null;
    end;
  end if;

  med_passord := metode = 'password' or exists (select 1 from jsonb_array_elements(amr) a where a ->> 'method' = 'password');

  if med_passord and intern.innloggingsmodus() = 'kode' and not intern.er_teknisk_konto(bruker) then
    return jsonb_build_object('error', jsonb_build_object(
      'http_code', 403,
      'message', 'Innlogging med passord er avviklet. Logg inn med en engangskode på e-post.'
    ));
  end if;

  return event;
end;
$function$;

CREATE OR REPLACE FUNCTION public.tom_stoffpapirkurven()
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  admin public.profiles := intern.krev_systemarkitekt('Bare systemarkitektene kan tømme papirkurven.');
begin
  return intern.tom_papirkurv(null, admin.id);
end;
$function$;

CREATE OR REPLACE FUNCTION public.trekk_forslag(forslag uuid, begrunnelse text DEFAULT NULL::text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform intern.krev_aktivt_medlemskap();
  perform intern.eget_forslag(trekk_forslag.forslag);
  perform intern.forslagsovergang(
    trekk_forslag.forslag, intern.apne_forslagsstatuser(), 'trukket', 'trukket', trekk_forslag.begrunnelse
  );
end;
$function$;

CREATE OR REPLACE FUNCTION public.uleste_varsler()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  meg uuid := (select auth.uid());
  har_medlemskap boolean;
  lesbare_grupper uuid[];
  lesbare_fagmiljoer uuid[];
begin
  perform intern.krev_aktivt_medlemskap();
  har_medlemskap := intern.har_aktivt_medlemskap(meg);
  lesbare_grupper := public.mine_lesbare_grupper();
  lesbare_fagmiljoer := public.mine_lesbare_fagmiljoer();

  return (
    select coalesce(jsonb_object_agg(k.kategori, k.antall), '{}'::jsonb)
    from (
      select v.kategori, count(*) as antall
      from (
        select x.kategori, x.hendelser
        from public.varsler x
        where x.mottaker_id = meg
          and x.lest_kl is null
          -- Samme grener som intern.kan_lese_rekkevidde.
          and case
            when x.omfang = 'personal' then intern.kan_lese_personal(x.fagmiljo_id, meg)
            when x.gruppe_id is not null then x.gruppe_id = any (lesbare_grupper)
            when x.fagmiljo_id is not null then x.fagmiljo_id = any (lesbare_fagmiljoer)
            else har_medlemskap
          end
        order by x.oppdatert_kl desc, x.id
        limit 200
      ) v
      -- Samme vilkår som where-delen i intern.varselhendelser.
      where exists (
        select 1
        from jsonb_array_elements(v.hendelser) h
        where (not h ? 'kommentar' or exists (
            select 1 from public.idekommentarer k where k.id = (h ->> 'kommentar')::uuid and not k.slettet
          ))
          and (not h ? 'innlegg' or exists (
            select 1 from public.diskusjonskommentarer k where k.id = (h ->> 'innlegg')::uuid and not k.slettet
          ))
          and (not h ? 'forslag' or intern.varselforslag((h ->> 'forslag')::uuid) is not null)
          and (not h ? 'gruppeoppgave' or exists (
            select 1 from public.gruppeoppgaver o
            where o.id = (h ->> 'gruppeoppgave')::uuid and o.gruppe_id = any (lesbare_grupper)
          ))
          and (not h ? 'gruppechat' or (
            intern.gruppechat_aktivert() and (h ->> 'gruppechat')::uuid = any (lesbare_grupper)
          ))
      )
      group by v.kategori
    ) k
  );
end
$function$;

CREATE OR REPLACE FUNCTION public.utgave_som_json(u objektutgaver)
 RETURNS jsonb
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$
  select jsonb_build_object(
    'id', u.objekt_id,
    'revisjon', u.revisjon,
    'publisert_revisjon', u.publisert_revisjon,
    'innhold', u.innhold,
    'endret_av_fornavn', u.endret_av_fornavn,
    'endret_av_etternavn', u.endret_av_etternavn,
    'endret_kl', u.endret_kl
  ) || case when u.kilde is null then '{}'::jsonb else jsonb_build_object('kilde', u.kilde) end
$function$;

CREATE OR REPLACE FUNCTION public.velg_arbeidsfagmiljo(fagmiljo uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  aktor uuid := (select auth.uid());
begin
  perform intern.krev_aktivt_medlemskap();
  perform intern.las_tilgang(aktor, 'Arbeidsfagmiljø valgt av brukeren selv');

  if exists (
    select 1 from public.medlemskap m
    join public.fagmiljoer f on f.id = m.fagmiljo_id
    where m.bruker_id = aktor and m.fagmiljo_id = velg_arbeidsfagmiljo.fagmiljo
      and m.status = 'aktiv' and f.status = 'aktiv'
  ) then
    delete from public.visningsfagmiljoer v where v.bruker_id = aktor;

    -- I to steg, så det unike primærmedlemskapet aldri står dobbelt underveis;
    -- invariantene kontrolleres når transaksjonen er ferdig. Er valget alt
    -- gjort, endres ingenting.
    if not exists (
      select 1 from public.medlemskap m
      where m.bruker_id = aktor and m.fagmiljo_id = velg_arbeidsfagmiljo.fagmiljo
        and m.status = 'aktiv' and m.primaer
    ) then
      update public.medlemskap m set primaer = false
      where m.bruker_id = aktor and m.status = 'aktiv' and m.primaer;
      update public.medlemskap m set primaer = true
      where m.bruker_id = aktor and m.fagmiljo_id = velg_arbeidsfagmiljo.fagmiljo and m.status = 'aktiv';
    end if;
  elsif intern.er_systemarkitekt(aktor) and exists (
    select 1 from public.fagmiljoer f
    where f.id = velg_arbeidsfagmiljo.fagmiljo and f.status = 'aktiv'
  ) then
    insert into public.visningsfagmiljoer as v (bruker_id, fagmiljo_id)
    values (aktor, velg_arbeidsfagmiljo.fagmiljo)
    on conflict (bruker_id) do update
      set fagmiljo_id = excluded.fagmiljo_id, endret = now()
      where v.fagmiljo_id is distinct from excluded.fagmiljo_id;
  else
    raise exception 'Du kan bare arbeide i et fagmiljø du er aktivt medlem av.'
      using errcode = '42501';
  end if;

  return public.mine_rettigheter();
end;
$function$;

CREATE OR REPLACE FUNCTION public.verktoysperrehistorikk()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform intern.krev_systemarkitekt('Bare systemarkitektene kan se historikken for sperrene.');
  return (
    select coalesce(jsonb_agg(jsonb_build_object(
        'id', s.id,
        'omfang', s.omfang,
        'mal', s.mal,
        'grunn', s.grunn,
        'satt_kl', s.satt_kl,
        'satt_av', intern.profilnavn(s.satt_av),
        'opphevet_kl', s.opphevet_kl,
        'opphevet_av', intern.profilnavn(s.opphevet_av),
        'opphevet_grunn', s.opphevet_grunn
      ) order by s.satt_kl desc, s.id), '[]'::jsonb)
    from public.verktoysperrer s
  );
end;
$function$;

CREATE OR REPLACE FUNCTION public.vis_i_diskusjon(diskusjon uuid, kommentar uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  lagret jsonb;
begin
  perform intern.krev_moderering(vis_i_diskusjon.diskusjon);
  select s.tekst into lagret
  from public.diskusjon_skjulte_tekster s
  where s.diskusjon_id = vis_i_diskusjon.diskusjon
    and s.kommentar_id is not distinct from vis_i_diskusjon.kommentar;
  if lagret is null then
    raise exception 'Teksten er fjernet for godt og kan ikke vises igjen.' using errcode = 'P0002';
  end if;

  if vis_i_diskusjon.kommentar is null then
    update public.diskusjoner d
    set tekst = lagret, skjult_kl = null
    where d.id = vis_i_diskusjon.diskusjon and d.skjult_kl is not null;
  else
    update public.diskusjonskommentarer k
    set tekst = lagret, skjult_kl = null
    where k.id = vis_i_diskusjon.kommentar
      and k.diskusjon_id = vis_i_diskusjon.diskusjon
      and k.skjult_kl is not null
      and not k.slettet;
  end if;
end;
$function$;
