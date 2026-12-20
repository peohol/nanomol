-- Bjella teller uten å bygge hele varsellista (#1077, funn F2)
--
-- `public.uleste_varsler()` kalles ved oppstart, hvert femte minutt og hver
-- gang appen får fokus. Den regnet ut hele `public.mine_varsler()` (titler,
-- gruppenavn og hendelser for opptil 200 varsler) bare for å telle de uleste
-- per kategori. Nå teller den radene direkte.
--
-- Tallet skal alltid være lik antallet uleste i lista. Utvalget er derfor det
-- samme, uttrykt uten lista:
--
-- 1. De samme radene: egne, uleste varsler brukeren kan lese, de 200 sist
--    oppdaterte. Lista sorterer uleste først, så de uleste den viser, er
--    nettopp disse.
-- 2. Den samme rekkevidden som `intern.kan_lese_rekkevidde`, men med gruppene
--    og fagmiljøene regnet ut én gang i stedet for per varsel, slik
--    radsikkerhetsregelen `rekkevidde` på tabellen alt gjør
--    (`public.mine_lesbare_grupper`, `public.mine_lesbare_fagmiljoer`).
--    Personal-varsler spør `intern.kan_lese_personal` som før.
-- 3. De samme vilkårene for at en hendelse fortsatt kan vises som i
--    `intern.varselhendelser`: et varsel telles når minst én hendelse står
--    igjen. For gruppeoppgaver og gruppechat spør lista
--    `intern.varselgruppeoppgave` og `intern.varselgruppechat`, som gir et svar
--    når oppgaven eller gruppen finnes og `intern.kan_lese_gruppe` sier ja.
--    Tellingen spør om det samme mot de lesbare gruppene fra punkt 2.
--
-- Endres ett av de tre stedene (lista, hendelsesvilkårene eller rekkevidden),
-- skal tellingen endres likt. `varselparitet` i testene sammenligner tallet
-- med lista for hver person etter hvert steg i varselforløpene, og stopper et
-- avvik.
--
-- Signaturen, svaret og hvem som kan kalle funksjonen, er uendret
-- (`create or replace` beholder rettighetene: bare `authenticated`). Den var
-- `security invoker` og leste gjennom `mine_varsler` (definer); nå er den selv
-- `security definer` med den samme porten først.

create or replace function public.uleste_varsler()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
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
$$;
