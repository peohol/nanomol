-- Personal: revisjonssporet for de gjentakende statusene får loggenes
-- oppbevaringstid (#690, #701, docs/personal-pilot.md §1.11).
--
-- Peder vedtok 4.12.2026 de samme oppbevaringsprinsippene for gjentakelsene
-- og aktivitetene som for kalenderen: registreringene og forekomstene 24
-- måneder, loggene 12 måneder. `personal.rydd_statusserier(grense)` hadde én
-- grense for alt, så revisjonssporet (`personal.statusseriehistorikk`) ville
-- stått like lenge som delene og unntakene. Nå tar den, som
-- `personal.rydd_aktiviteter`, en egen grense for sporet. Uten den gjelder
-- datogrensen for begge, som før.
--
-- Ingen planlagt kjøring: oppryddingen kalles av den samme jobben som
-- sletter de gamle registreringene, når den bygges (personal-pilot.md §1.3).
-- Ingen data endres av migrasjonen.
--
-- Tilbakeføring: en ny migrasjon med definisjonen fra
-- 20261204140000_personal_statusserier.sql.

drop function personal.rydd_statusserier(date);

-- For oppbevaringstiden (personal-pilot.md §1.3 og §1.11): fjerner deler og
-- unntak som sluttet før `grense`, også fra listene i revisjonene som står,
-- revisjonene fra før `logg_grense` (uten den: `grense`), og serier uten noe
-- igjen. Seriens revisjon er et tall uten innhold (`ryddet` pluss radene som
-- står), så en serie som fortsetter, har den samme revisjonen og kan endres
-- som før. Seriene låses først (etter id), som i kommandoene. Gir antallet
-- serier som ble fjernet.
create function personal.rydd_statusserier(grense date, logg_grense timestamptz default null)
returns integer
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  antall integer;
begin
  perform 1 from personal.statusserier s order by s.id for no key update;
  delete from personal.statusseriedeler d where d.til is not null and d.til < grense;
  delete from personal.statusserieunntak u where u.dato < grense;
  with borte as (
    delete from personal.statusseriehistorikk h where h.kl < coalesce(logg_grense, grense::timestamptz) returning h.serie_id
  )
  update personal.statusserier s set ryddet = s.ryddet + b.n
  from (select b.serie_id, count(*) as n from borte b group by b.serie_id) b
  where s.id = b.serie_id;
  update personal.statusseriehistorikk h
  set deler = coalesce((select jsonb_agg(d) from jsonb_array_elements(h.deler) d
                        where d ->> 'til' is null or (d ->> 'til')::date >= grense), '[]'),
      unntak = coalesce((select jsonb_agg(u) from jsonb_array_elements(h.unntak) u
                         where (u ->> 'dato')::date >= grense), '[]')
  where exists (select 1 from jsonb_array_elements(h.deler) d where (d ->> 'til')::date < grense)
     or exists (select 1 from jsonb_array_elements(h.unntak) u where (u ->> 'dato')::date < grense);
  with borte as (
    delete from personal.statusserier s
    where not exists (select 1 from personal.statusseriedeler d where d.serie_id = s.id)
      and s.laget_kl < grense
    returning 1
  )
  select count(*) into antall from borte;
  return antall;
end;
$$;

revoke all on function personal.rydd_statusserier(date, timestamptz) from public, anon, authenticated, service_role;

comment on function personal.rydd_statusserier(date, timestamptz) is
  'Oppbevaringen for de gjentakende statusene: deler og unntak før grensen (24 måneder), revisjonssporet før logggrensen (12 måneder). Kalles av oppryddingen når den bygges (docs/personal-pilot.md §1.3 og §1.11).';
