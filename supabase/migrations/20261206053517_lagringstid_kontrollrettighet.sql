-- Kontrollen i den nattlige chatryddingen (#730)
--
-- `.github/workflows/gruppechat-lagringstid.yml` sletter de utgåtte radene med
-- en skrivende spørring og kontrollerer etterpå med en skrivebeskyttet
-- (Management API, `read_only: true`, rollen `supabase_read_only_user`) at
-- ingen står igjen. Rollen leser alle tabeller (`pg_read_all_data`), men har
-- ikke `EXECUTE` på funksjonene i `intern`, så kontrollen har feilet med
-- 42501 hver natt siden 18.11.2026, og jobben har vært rød.
--
-- Rollen får `EXECUTE` på de fire fristene kontrollene leser
-- (`LAGRINGSJOBBER` i `src/drift/gruppechatLagringstid.ts`). De er rene
-- konstanter (et intervall, `immutable`, uten tabelloppslag), så rollen ser
-- ikke noe den ikke alt kan lese. Ingen andre roller får noe, og ryddingen
-- selv er uendret.
--
-- Rollen finnes i Supabase, ikke nødvendigvis i et lokalt oppsett.
do $$
begin
  if exists (select from pg_roles where rolname = 'supabase_read_only_user') then
    grant execute on function
      intern.gruppechat_lagringstid(),
      intern.direktemelding_lagringstid(),
      intern.chatvarsel_frist(),
      intern.enhetsvarsel_oppbevaring()
    to supabase_read_only_user;
  end if;
end
$$;
