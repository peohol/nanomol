-- Innlogging med engangskode, del 2 (#731, docs/innlogging.md): medlemslista
-- viser adressen kontoen logger inn med (ikke den interne), om en kode til den
-- har virket, og om den innloggede kan gi kontoen ny adresse
-- (`intern.kontoavslag` med handlingen `epost`, samme myndighet som
-- passordet). Bare de som administrerer fagmiljøet, ser lista.

-- --- Medlemslista -------------------------------------------------------------------

-- Som før (20261120090000), med tre nye kolonner. Returtypen endres, så
-- funksjonen må lages på nytt.
drop function public.medlemsoversikt(uuid);

create function public.medlemsoversikt(fagmiljo uuid)
returns table (
  bruker_id uuid,
  username text,
  first_name text,
  last_name text,
  avatar_path text,
  updated_at timestamptz,
  stilling_id uuid,
  status text,
  fra timestamptz,
  til timestamptz,
  administrator boolean,
  systemarkitekt boolean,
  rolle public.brukerrolle,
  maa_bytte_passord boolean,
  epost text,
  epost_bekreftet boolean,
  sperret boolean,
  eneste_medlemskap boolean,
  kan_avslutte boolean,
  kan_gi_tilgang boolean,
  kan_gjore_til_administrator boolean,
  kan_fjerne_som_administrator boolean,
  nytt_passord boolean,
  endre_epost boolean,
  endre_rolle boolean,
  endre_stilling boolean
)
language plpgsql
stable
security definer
set search_path = ''
as $$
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
$$;

revoke all on function public.medlemsoversikt(uuid) from public, anon, authenticated, service_role;
grant execute on function public.medlemsoversikt(uuid) to authenticated;

-- --- Førstegangsoppsettet etter en innlogging med kode -----------------------------

-- En bruker som har fått et midlertidig passord, men logger inn med kode og
-- fullfører oppsettet (`fullfor-oppsett`): passordet administratoren ga,
-- slettes, så det slutter å virke, og øktene som ble startet med det
-- (metoden `password` i `auth.mfa_amr_claims`), avsluttes: en som fikk tak i
-- passordet og logget inn først, får ikke fornye økten sin. Økter startet
-- med kode står, også den brukeren står i; Admin-API-et ville avsluttet alle
-- (docs/innlogging.md, «Førstegangsoppsettet»). Et tilgangstoken som alt er
-- utstedt, gjelder til det går ut (høyst `jwt_exp`, én time). Bare for en
-- konto som venter på oppsettet; tekniske kontoer røres ikke. Bare serveren
-- kan kalle den.
create function public.kontooperasjon_fjern_midlertidig_passord(bruker uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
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
$$;

revoke all on function public.kontooperasjon_fjern_midlertidig_passord(uuid) from public, anon, authenticated, service_role;
grant execute on function public.kontooperasjon_fjern_midlertidig_passord(uuid) to service_role;
