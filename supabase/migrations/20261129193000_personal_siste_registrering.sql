-- Personal P4e (#643): hvor langt frem virkningen av et nytt oppsett må regnes.
--
-- Før den lokale administratoren lagrer et nytt oppsett, viser fanen Regler
-- virkningen på registreringene fra i dag (A-REG-04, K-KON-3), regnet med
-- `ruleImpact` i domenet: minst 365 dager, og til den siste registreringen
-- når den ligger lenger frem. Kalenderen hentes høyst 400 dager per kall
-- (`public.personal_kalender`), så fanen må vite hvor langt den skal hente.
--
-- Gir den siste datoen fra og med i dag (i fagmiljøets tidssone) med en
-- registrering i den operative kalenderen, som JSON-tekst («2027-03-01»),
-- eller null. Bare for den som kan endre oppsettet (`editRules`), slik
-- `public.personal_lagre_oppsett`; alle andre får den samme avvisningen som
-- der. Svaret er bare en dato, uten medarbeider, status eller fritak, og
-- kladden telles ikke.

create function public.personal_siste_registrering(fagmiljo uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform personal.krev_tilgang(personal_siste_registrering.fagmiljo, 'editRules');
  return to_jsonb((
    select max(o.dato)
    from personal.oppforinger o
    where o.fagmiljo_id = personal_siste_registrering.fagmiljo
      and o.dato >= personal.i_dag(personal_siste_registrering.fagmiljo)
  ));
end;
$$;

revoke all on function public.personal_siste_registrering(uuid) from public, anon, authenticated, service_role;
grant execute on function public.personal_siste_registrering(uuid) to authenticated;
