-- Hvilke sider i Personal den innloggede ser (#925): menyen under «Personal»
-- viser de samme sidene som fanerekken, og spør med handlingene sidene krever
-- (`PERSONALSIDER` i src/personaltilgang.ts). Svaret er de av handlingene
-- rollen i kalenderen gir (`personal.kan`, etter «Vis som»), og ingenting
-- annet: ingen data fra kalenderen. Den samme porten som for grunnlaget: uten
-- funksjonen «Finnes ikke.» (P0002) og uten aktivt medlemskap 42501
-- (K-SKJ-3).
create function public.personal_kan(fagmiljo uuid, handlinger text[])
returns text[]
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  r text;
begin
  r := personal.krev_tilgang(personal_kan.fagmiljo, 'view');
  return array(
    select h from unnest(coalesce(personal_kan.handlinger, '{}')) with ordinality as u(h, nr)
    where personal.kan(r, h)
    order by nr
  );
end;
$$;

revoke all on function public.personal_kan(uuid, text[]) from public, anon, authenticated, service_role;
grant execute on function public.personal_kan(uuid, text[]) to authenticated;

comment on function public.personal_kan(uuid, text[]) is
  'De av handlingene rollen i personalkalenderen gir i fagmiljøet, i samme rekkefølge: hvilke sider i Personal menyen viser (#925, docs/personal-database.md).';
