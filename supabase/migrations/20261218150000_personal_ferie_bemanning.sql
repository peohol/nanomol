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
-- Ingen nye tabeller.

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
