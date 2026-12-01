-- Personalkalenderen P7c (#672): hvilke kladdceller som er endret for hånd
-- etter det automatiske forslaget, så «Vis vurdering» kan skille vakter
-- forslaget satte (eller beholdt) fra vakter som er endret for hånd etterpå
-- (docs/personal.md §8.7, A-FKL-03).
--
-- Kladdcellene og kladdene får revisjonene sine fra den samme sekvensen
-- (`personal.kladdrevisjoner`). Når forslaget lagres (`personal_lagre_forslag`
-- skriver cellene først og forslaget til slutt), får forslaget en
-- **celleklokke**: et nytt tall fra sekvensen, større enn revisjonen til
-- hver celle forslaget skrev. En celle som endres senere, får et større tall
-- enn celleklokken. Så i forslagets periode er en celle med revisjon over
-- celleklokken endret for hånd etter forslaget; de andre er slik forslaget
-- satte eller beholdt dem. Andre fagmiljøer som tar tall fra sekvensen
-- samtidig, påvirker ikke sammenligningen, som bare gjelder én kladd.
--
-- Ingen personalopplysninger: celleklokken er bare et tall. Et forslag som er
-- lagret før denne migrasjonen, har ingen celleklokke; da vises opphavet ikke.
--
-- Tilbakeføring: fjern utløseren og funksjonen `personal.forslagets_celleklokke`
-- og legg `personal.kladd_json` tilbake slik den var (20261129120000).

create function personal.forslagets_celleklokke()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  new.forslag := new.forslag || jsonb_build_object('celleklokke', nextval('personal.kladdrevisjoner'));
  return new;
end;
$$;

revoke all on function personal.forslagets_celleklokke() from public, anon, authenticated, service_role;

comment on function personal.forslagets_celleklokke() is
  'Gir et nytt forslag en celleklokke fra kladdrevisjonene: kladdceller med høyere revisjon er endret for hånd etter forslaget (docs/personal-database.md).';

-- Bare når forslaget selv er nytt eller endret; ellers står celleklokken.
create trigger kladder_forslagets_celleklokke
  before insert or update of forslag on personal.kladder
  for each row
  when (new.forslag is not null)
  execute function personal.forslagets_celleklokke();

-- Kladden som før, og celleklokken på forslaget.
create or replace function personal.kladd_json(fagmiljo uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'publisertTil', personal.publisert_til(kladd_json.fagmiljo),
    'kladd', (
      select jsonb_build_object(
        'id', k.id,
        'fra', k.fra,
        'til', k.til,
        'tillatPublisert', k.tillat_publisert,
        'revisjon', k.revisjon,
        'celler', coalesce((
          select jsonb_agg(personal.kladdcelle_json(c) order by c.dato, c.medarbeider_id)
          from personal.kladdceller c where c.kladd_id = k.id
        ), '[]'::jsonb)
      ) || case when k.forslag is null then '{}'::jsonb else jsonb_build_object('forslag', jsonb_build_object(
        'request', k.forslag -> 'request',
        'notater', coalesce(k.forslag -> 'notater', '[]'::jsonb),
        'laget', k.forslag -> 'laget',
        'foreldet', personal.forslag_foreldet(k)
      ) || case when k.forslag ? 'celleklokke' then jsonb_build_object('celleklokke', k.forslag -> 'celleklokke') else '{}'::jsonb end) end
      from personal.kladder k where k.fagmiljo_id = kladd_json.fagmiljo
    ),
    'sistePublisering', (
      select jsonb_build_object('id', p.id, 'kl', p.kl, 'fra', p.fra, 'til', p.til, 'frist', p.kl + interval '24 hours')
      from (
        select * from personal.publiseringer x where x.fagmiljo_id = kladd_json.fagmiljo order by x.id desc limit 1
      ) p
      where p.trukket_tilbake_kl is null and now() < p.kl + interval '24 hours'
    )
  )
$$;
