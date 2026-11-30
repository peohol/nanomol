-- Personal P4e (#643): virkningen av et nytt oppsett, regnet ut fra ett
-- grunnlag som er det samme når det lagres.
--
-- Før den lokale administratoren lagrer et nytt oppsett, viser fanen Regler
-- virkningen på registreringene fra i dag (A-REG-04, K-KON-3), regnet med
-- `ruleImpact` i domenet: minst 365 dager, og til den siste registreringen
-- når den ligger lenger frem. Kalenderen hentes høyst 400 dager per kall
-- (`public.personal_kalender`), så virkningen hentes i flere kall. At de
-- hører sammen, og at det som lagres, er det virkningen ble vist for,
-- avgjøres med et stempel for grunnlaget:
--
-- - `personal.virkningsstempel`: dagen i fagmiljøets tidssone, den gjeldende
--   versjonen av oppsettet og dørklokkens rader (`public.personal_klokker`)
--   for grunnlaget, kladden og månedene fra denne måneden, også
--   fritaksradene. Alt som endrer kalenderen, medarbeiderne, kvalifikasjonene,
--   fritaket, kladden eller oppsettet, ringer en av dem i samme transaksjon,
--   så stempelet endres med det, og med dagen ved midnatt.
-- - `public.personal_virkningsgrunnlag`: dagen, den siste registreringen fra
--   i dag og stempelet. Klienten leser det før og etter kalenderen og kladden,
--   og regner bare ut virkningen når stempelet er det samme begge gangene.
-- - `public.personal_lagre_regler`: lagrer som `personal_lagre_oppsett`, men
--   bare når stempelet fortsatt er det virkningen ble regnet ut fra. Ellers
--   `PT412`, og klienten viser den nye virkningen før noe kan lagres. Låsen
--   for oppsettet tas eksklusivt før stempelet leses: en endring i kalenderen
--   tar den delt (`personal.las_oppsett`), og er da enten med i stempelet
--   eller venter til lagringen er ferdig.
--
-- Bare for den som kan endre oppsettet (`editRules`); alle andre får den
-- samme avvisningen som `public.personal_lagre_oppsett`. Svarene har ingen
-- medarbeider, status eller fritak.

create function personal.virkningsstempel(fagmiljo uuid)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  with dag as (select personal.i_dag(virkningsstempel.fagmiljo) as d)
  select md5(concat_ws('|',
    (select d from dag),
    (personal.gjeldende_oppsett(virkningsstempel.fagmiljo)).versjon,
    (
      select string_agg(k.slag || ':' || coalesce(k.maned::text, '') || ':' || k.siste_endring::text, ',' order by k.slag, k.maned nulls first)
      from public.personal_klokker k
      where k.fagmiljo_id = virkningsstempel.fagmiljo
        and (k.maned is null or k.maned >= date_trunc('month', (select d from dag))::date)
    )
  ))
$$;

revoke all on function personal.virkningsstempel(uuid) from public, anon, authenticated, service_role;

create function public.personal_virkningsgrunnlag(fagmiljo uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  i_dag date;
begin
  perform personal.krev_tilgang(personal_virkningsgrunnlag.fagmiljo, 'editRules');
  i_dag := personal.i_dag(personal_virkningsgrunnlag.fagmiljo);
  return jsonb_build_object(
    'i_dag', i_dag,
    'siste', (
      select max(o.dato)
      from personal.oppforinger o
      where o.fagmiljo_id = personal_virkningsgrunnlag.fagmiljo
        and o.dato >= i_dag
    ),
    'stempel', personal.virkningsstempel(personal_virkningsgrunnlag.fagmiljo)
  );
end;
$$;

revoke all on function public.personal_virkningsgrunnlag(uuid) from public, anon, authenticated, service_role;
grant execute on function public.personal_virkningsgrunnlag(uuid) to authenticated;

create function public.personal_lagre_regler(fagmiljo uuid, oppsett jsonb, forventet_versjon integer, forventet_stempel text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform personal.krev_skrivetilgang(personal_lagre_regler.fagmiljo, 'editRules');
  perform personal.las_oppsett(personal_lagre_regler.fagmiljo, eksklusiv => true);
  if (personal.gjeldende_oppsett(personal_lagre_regler.fagmiljo)).versjon is distinct from personal_lagre_regler.forventet_versjon then
    raise exception 'Oppsettet er endret av en annen. Hent det på nytt.' using errcode = 'PT409';
  end if;
  if personal.virkningsstempel(personal_lagre_regler.fagmiljo) is distinct from personal_lagre_regler.forventet_stempel then
    raise exception 'Kalenderen er endret siden virkningen ble regnet ut. Se den nye virkningen før du lagrer.' using errcode = 'PT412';
  end if;
  return public.personal_lagre_oppsett(personal_lagre_regler.fagmiljo, personal_lagre_regler.oppsett, personal_lagre_regler.forventet_versjon);
end;
$$;

revoke all on function public.personal_lagre_regler(uuid, jsonb, integer, text) from public, anon, authenticated, service_role;
grant execute on function public.personal_lagre_regler(uuid, jsonb, integer, text) to authenticated;
