-- Engangsrydding etter 20261220090000_personal_aktivitetsoverstyring.sql (#1106). Kan kjøres flere ganger.
--
-- 1. «Slå av for meg» for en aktivitet som ikke gjentas, gjelder aktiviteten: bortvalgene som er lagret
--    på en dato («bare denne»), gjøres om til «alle», også de som ble stående igjen på en gammel dato
--    da aktiviteten ble flyttet.
-- 2. Dager som alt har fått dubletten: en egen registrering og statusen fra aktiviteten ved siden av
--    hverandre, etter at medarbeideren svarte på vaktvalget eller på annen måte overstyrte statusen.
--    Loggen sier ikke hvilken forekomst en egen registrering kom fra, så bare de entydige ryddes: samme
--    status (svarene på vaktvalget regnes som samme), samme klokkeslett, og ingen egen merknad (eller
--    aktivitetens navn). Den egne får merket for overstyringen, og avstemmingen tar bort aktivitetens.
--    Andre par står: de kan like gjerne være en status lagt til ved siden av (§12.3), og medarbeideren
--    kan selv slå aktiviteten av for seg.

delete from personal.aktivitetsbortvalg b
using personal.aktivitetsbortvalg a
where b.dato is not null
  and personal.er_enkeltaktivitet(b.rot)
  and a.rot = b.rot and a.medarbeider_id = b.medarbeider_id
  and (a.dato is null or a.dato > b.dato);

update personal.aktivitetsbortvalg b
set dato = null
where b.dato is not null
  and personal.er_enkeltaktivitet(b.rot);

do $$
declare
  merket integer;
  fjernet integer;
begin
  -- Bare avstemmingen og denne ryddingen skriver merket (`personal.aktivitetsstatus_for_endring`).
  perform set_config('personal.aktivitetsoperasjon', 'ja', true);
  with par as (
    select distinct on (e.id) e.id as egen, d.aktivitet_rot as rot, d.aktivitet_dato as dato
    from personal.oppforinger d
    join personal.oppforinger e on e.medarbeider_id = d.medarbeider_id and e.dato = d.dato
      and e.aktivitet_rot is null and e.overstyrer_rot is null and e.serie is null
    cross join lateral (select personal.regler_for(d.fagmiljo_id, d.dato) as regler) r
    where d.aktivitet_rot is not null and d.dato >= personal.i_dag(d.fagmiljo_id)
      and coalesce(personal.statusdef(r.regler, e.status_id) ->> 'variantOf', e.status_id)
        = coalesce(personal.statusdef(r.regler, d.status_id) ->> 'variantOf', d.status_id)
      and (e.fra_min, e.til_min) is not distinct from (d.fra_min, d.til_min)
      and (e.merknad is null or e.merknad = d.merknad)
    order by e.id, d.aktivitet_rot, d.aktivitet_dato
  )
  update personal.oppforinger o
  set overstyrer_rot = par.rot, overstyrer_dato = par.dato
  from par
  where o.id = par.egen;
  get diagnostics merket = row_count;
  perform set_config('personal.aktivitetsoperasjon', '', true);
  fjernet := case when merket > 0 then personal.avstem_alle_aktivitetsstatuser() else 0 end;
  raise notice 'Aktivitetsoverstyring: % egne registreringer merket som overstyring, % endringer i avstemmingen.', merket, fjernet;
end;
$$;
