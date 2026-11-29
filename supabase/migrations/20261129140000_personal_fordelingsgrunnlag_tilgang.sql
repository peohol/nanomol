-- Personalkalenderen P4d: lesingen av grunnlaget for forslaget, vurderingen og
-- vaktbelastningen med rollen fra det samme øyeblikket (#633, K-DAT-1,
-- K-TIL-2, K-TIL-7, docs/personal-database.md «Forslaget»).
--
-- `public.personal_fordelingsgrunnlag` (20261129120000) leste rollen, grunnlaget
-- med fritakene, publisert omfang og kladden i hver sin setning. I `read
-- committed` ser hver setning i en volatil funksjon det som er lagret når den
-- begynner, så rollen kunne være lest før en samtidig endring av medlemskap,
-- roller eller myndighet og grunnlaget etter, og svaret ble filtrert etter den
-- gamle rollen.
--
-- Nå tar lesingen den felles tilgangslåsen delt, som kommandoene
-- (`personal.krev_skrivetilgang`): en endring av tilgangen som er i gang, blir
-- ferdig først, og en som kommer etter, venter til lesingen er ferdig. Rollen,
-- grunnlaget, publisert omfang og kladden leses så i én setning, med de
-- stabile funksjonene, og ser derfor det samme øyeblikket. Ingen andre låser
-- tas, og beregningen på serveren skjer etter at transaksjonen er ferdig.

create or replace function public.personal_fordelingsgrunnlag(fagmiljo uuid, bruker uuid, fra date, til date)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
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
$$;

comment on function public.personal_fordelingsgrunnlag(uuid, uuid, date, date) is
  'Grunnlaget for et automatisk forslag, en vurdering og vaktbelastningen med fritaket, avtrykket, rollen og kladden fra det samme øyeblikket, etter tilgangslåsen (bare tjenesterollen; docs/personal-database.md).';

revoke all on function public.personal_fordelingsgrunnlag(uuid, uuid, date, date) from public, anon, authenticated, service_role;
grant execute on function public.personal_fordelingsgrunnlag(uuid, uuid, date, date) to service_role;
