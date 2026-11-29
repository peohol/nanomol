-- Varslene på enheten (docs/chatvarsler.md, «Abonnementet»; #640, P6):
-- `lagre_pushabonnement` sier fra når endepunktet står på en annen konto.
--
-- Før gikk kallet bra også når endepunktet hørte til en annen, uten at noe ble
-- lagret for den innloggede (raden røres fortsatt ikke). Da kunne appen vise
-- bryteren som på uten at serveren hadde abonnementet for kontoen. Nå avvises
-- kallet med `PT409`, så appen avslutter abonnementet og lager et nytt
-- endepunkt (`src/chatvarsler/enhet.ts`). Alt annet er som før: et uendret
-- abonnement skrives ikke, og de eldste ut over grensen per bruker slettes.
--
-- Tilbakeføring: en ny migrasjon med funksjonen slik den står i
-- `20261119124500_chatvarsler.sql`.

create or replace function public.lagre_pushabonnement(endepunkt text, p256dh text, auth text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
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
$$;

comment on function public.lagre_pushabonnement(text, text, text) is
  'Lagrer varselabonnementet til denne enheten for den innloggede; PT409 når endepunktet står på en annen konto. Se docs/chatvarsler.md.';
