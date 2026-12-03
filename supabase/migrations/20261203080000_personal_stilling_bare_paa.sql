-- Personal: stillingen styrer vaktene bare der kalenderen er `på` (#690,
-- docs/personal.md §8.3 og §8.12 B14 og B21).
--
-- B14 sier at en endring av stillingen krever lokal administrativ myndighet
-- «i hvert fagmiljø med kalenderen på der personen er medlem».
-- `personal.stilling_styrer_vakter` brukte `personal.knytter_medlemmer`, som
-- også er sann under `utprøving`. I den skjermede piloten (trinn A, B21) ville
-- en vanlig ansatt i fagmiljøet da få avslaget «Stillingen din brukes i
-- planleggingen …» ved å endre sin egen stilling, altså et spor av en
-- funksjon hen ikke skal se (K-SKJ-2), og en endret rettighet.
--
-- Nå gjelder låsen bare der funksjonen står på `på` utenfor et testmiljø.
-- Under `utprøving` kan stillingen endres som før; kalenderen leser stillingen
-- per dag fra den daterte historikken (#602), så en endring gjelder fra dagen
-- den lagres og skriver ikke om tidligere dager. Ingen data endres.
--
-- Tilbakeføring: en ny migrasjon med den forrige definisjonen
-- (20261128050000_personal_medarbeidere.sql).

create or replace function personal.stilling_styrer_vakter(bruker uuid)
returns setof uuid
language sql
stable
security definer
set search_path = ''
as $$
  select distinct x.fagmiljo_id
  from personal.medarbeidere x
  join personal.medarbeiderperioder p on p.medarbeider_id = x.id and p.til is null
  where x.bruker_id = stilling_styrer_vakter.bruker
    and personal.knytter_medlemmer(x.fagmiljo_id)
    and intern.funksjonstilstand('personal', x.fagmiljo_id) = 'på'
$$;

comment on function personal.stilling_styrer_vakter(uuid) is
  'Fagmiljøene der brukerens stilling styrer vaktene i personalkalenderen (B14, #602): der kalenderen er på utenfor et testmiljø. Krever lokal administrativ myndighet i hvert av dem for å endre stillingen. Under utprøving gjelder ingen lås (#690, K-SKJ-2).';
