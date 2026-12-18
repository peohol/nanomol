-- Ferieplanleggingen, etappe F (#1047, del av #1041): bemanningen.
--
-- Appen regner tilgjengelige per stillingsgruppe og dag selv (`ferie.ts`,
-- `bemanningsdager`), fra kalenderen og stillingen hver medarbeider hadde den
-- dagen (#602). Kalenderen gir bare stillingen i profilen; denne inngangen gir
-- de daterte stillingene i et tidsrom, som `personal.forslagsgrunnlag` gjør for
-- fordelingen, til de ferieansvarlige og dem som redigerer kalenderen
-- (vaktplanansvarlige og lokale administratorer). Fanen Ferie bruker den; den
-- vanlige kalenderen bruker stillingen nå (docs/personal.md §6.6).
--
-- Svaret har også seriedekningen (`personal.seriedekning`): til og med hvilken
-- dato de gjentakende statusene står i kalenderen. Lenger fram mangler de, så
-- appen regner ikke bemanningen der (som fordelingen, `allocationPeriodError`).
--
-- Til slutt en utløser som hindrer at feriestatusen byttes mens det finnes
-- godkjent ferie fra i dag (fanen Regler kan nå endre den). Ingen nye
-- tabeller, og ingen eksisterende rader kontrolleres.

create function public.personal_stillingsperioder(fagmiljo uuid, fra date, til date)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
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
$$;

comment on function public.personal_stillingsperioder(uuid, date, date) is
  'Stillingen per dag (#602) for medarbeiderne med konto i et tidsrom, og seriedekningen, til bemanningen i fanen Ferie (docs/personal.md §6.6).';

revoke all on function public.personal_stillingsperioder(uuid, date, date) from public, anon, authenticated, service_role;
grant execute on function public.personal_stillingsperioder(uuid, date, date) to authenticated;

-- Feriestatusen i oppsettet (`vacation.vacationStatus`) kan ikke byttes så
-- lenge det finnes godkjent ferie fra i dag. En godkjenning gjelder datoen med
-- feriestatusen (§6.6): med en annen status ville hakene forsvinne, og den
-- neste endringen av dagen ville slette godkjenningen og lage en sak
-- (`personal.ferie_etter_dagendring`). Statusen sammenlignes med den siste
-- versjonen som hadde ferieplanleggingen, så den heller ikke kan byttes ved å
-- slå planleggingen av og på igjen. Å slå den av er alltid lov.
create function personal.oppsett_feriestatus()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  ny constant text := new.regler -> 'vacation' ->> 'vacationStatus';
  forrige text;
begin
  if ny is null then
    return new;
  end if;
  select o.regler -> 'vacation' ->> 'vacationStatus' into forrige
  from personal.oppsett o
  where o.fagmiljo_id = new.fagmiljo_id and o.versjon < new.versjon and o.regler ? 'vacation'
  order by o.versjon desc
  limit 1;
  if forrige is not null and forrige <> ny and exists (
    select 1 from personal.feriegodkjenninger g
    where g.fagmiljo_id = new.fagmiljo_id and g.dato >= personal.i_dag(new.fagmiljo_id)
  ) then
    raise exception 'Statusen et godkjent ønske blir, kan ikke byttes så lenge det finnes godkjent ferie fra i dag.'
      using errcode = '22023';
  end if;
  return new;
end;
$$;

revoke all on function personal.oppsett_feriestatus() from public, anon, authenticated, service_role;

create trigger oppsett_feriestatus
  before insert or update of regler on personal.oppsett
  for each row execute function personal.oppsett_feriestatus();
