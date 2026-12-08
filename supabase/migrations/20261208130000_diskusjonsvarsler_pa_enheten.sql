-- Varsler på enheten om nye kommentarer i diskusjonene (#805,
-- docs/enhetsvarsler.md, «Diskusjonene»).
--
-- Formålet `diskusjon` (av som standard) bygger på varslene i bjella: hver gang
-- en mottaker får en ny ulest kommentar i `mine_diskusjoner` eller
-- `aktive_diskusjoner` (`intern.varsle_diskusjonskommentar` og
-- `intern.varsle`), planlegges et varsel på enheten med én gang. Mottakerne og
-- tilgangskontrollen er derfor nøyaktig de samme som i bjella, og valget for
-- `aktive_diskusjoner` i varselinnstillingene gjelder også her.
--
-- Ett varsel per mottaker og tråd (nøkkelen er tråd-ID-en, merket
-- `diskusjon:<tråd>`): en ny kommentar bytter ut det som venter, og på enheten
-- erstatter det forrige varsel om samme tråd, men ikke varsler om noe annet.
-- Teksten har bare navnene på dem som har kommentert («Ada har kommentert en
-- diskusjon du følger.»), aldri kommentarteksten eller trådens overskrift.
-- Et trykk åpner kommentaren (`#/diskusjon/<tråd>/<kommentar>`).

-- Om mottakeren vil ha varsler i bjella om kategorien. `mine_diskusjoner` er
-- obligatorisk; `aktive_diskusjoner` er på til den er slått av i
-- varselinnstillingene (`brukerinnstillinger`, `varsler.valg`, som
-- `public.forsideoppsummering`).
create function intern.diskusjonsvarsel_valgt(bruker uuid, kategori public.varselkategori)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select case diskusjonsvarsel_valgt.kategori::text
    when 'mine_diskusjoner' then true
    when 'aktive_diskusjoner' then coalesce((
      select b.verdi ->> 'aktive_diskusjoner' from public.brukerinnstillinger b
      where b.bruker_id = diskusjonsvarsel_valgt.bruker and b.nokkel = 'varsler.valg'
    ), '') <> 'false'
    else false
  end
$$;

revoke all on function intern.diskusjonsvarsel_valgt(uuid, public.varselkategori) from public, anon, authenticated, service_role;

-- Kommentarene i tråden mottakeren har uleste varsler om nå: bare i de
-- kategoriene hen har valgt, i varsler hen fortsatt kan lese (som
-- `public.mine_varsler`), og bare kommentarer som fortsatt står.
create function intern.diskusjonsvarselhendelser(bruker uuid, diskusjon uuid)
returns table (innlegg uuid, av uuid, kl timestamptz)
language sql
stable
security definer
set search_path = ''
as $$
  select (h ->> 'innlegg')::uuid, (h ->> 'av')::uuid, (h ->> 'kl')::timestamptz
  from public.varsler v
  cross join lateral jsonb_array_elements(v.hendelser) h
  where v.mottaker_id = diskusjonsvarselhendelser.bruker
    and v.diskusjon_id = diskusjonsvarselhendelser.diskusjon
    and v.kategori in ('mine_diskusjoner', 'aktive_diskusjoner')
    and v.lest_kl is null
    and v.arkivert_kl is null
    and intern.diskusjonsvarsel_valgt(v.mottaker_id, v.kategori)
    and intern.kan_lese_samhandling(v.fagmiljo_id, v.gruppe_id, v.mottaker_id)
    and h ? 'innlegg'
    and exists (
      select 1 from public.diskusjonskommentarer k
      where k.id = (h ->> 'innlegg')::uuid and k.diskusjon_id = diskusjonsvarselhendelser.diskusjon and not k.slettet
    )
$$;

revoke all on function intern.diskusjonsvarselhendelser(uuid, uuid) from public, anon, authenticated, service_role;

-- Navnene i varselteksten: fornavnet, eller fullt navn når to i lista har
-- samme fornavn, og brukernavnet når navnet mangler (som `kortnavn` og
-- `visningsnavn` i `@delt/profil`). I samme rekkefølge som `brukere`.
create function intern.varselnavn(brukere uuid[])
returns text[]
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(array_agg(x.navn order by x.nr), '{}')
  from (
    select b.nr,
      case
        when nullif(btrim(p.first_name), '') is not null
          and count(*) over (partition by lower(btrim(p.first_name))) = 1 then btrim(p.first_name)
        else coalesce(nullif(btrim(btrim(p.first_name) || ' ' || btrim(p.last_name)), ''), p.username)
      end as navn
    from unnest(varselnavn.brukere) with ordinality b(id, nr)
    join public.profiles p on p.id = b.id
  ) x
$$;

revoke all on function intern.varselnavn(uuid[]) from public, anon, authenticated, service_role;

-- «Ada», «Ada og Bo», «Ada, Bo og Cy», «Ada, Bo og 2 andre»: som `navneliste`
-- i `src/varsler/modell.ts` (en test holder dem like).
create function intern.navneliste(navn text[])
returns text
language sql
immutable
set search_path = ''
as $$
  select case
    when coalesce(cardinality(navn), 0) = 0 then ''
    when cardinality(navn) = 1 then navn[1]
    when cardinality(navn) <= 3 then array_to_string(navn[1:cardinality(navn) - 1], ', ') || ' og ' || navn[cardinality(navn)]
    else array_to_string(navn[1:2], ', ') || ' og ' || (cardinality(navn) - 2) || ' andre'
  end
$$;

revoke all on function intern.navneliste(text[]) from public, anon, authenticated, service_role;

-- Kontrollen rett før utsending (`intern.enhetsvarsel_tillatt`): kommentaren
-- varselet gjelder, står fortsatt, og mottakeren har fortsatt et ulest varsel
-- om den i en kategori hen har valgt, i en tråd hen kan lese. Er tråden lest,
-- arkivert, kommentaren slettet eller tilgangen borte, sendes det ikke.
create function intern.diskusjon_enhetsvarselkontroll(bruker uuid, nokkel text, data jsonb, fagmiljo uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select case
    when fagmiljo is not null
      or nokkel !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
      or coalesce(data ->> 'innlegg', '') !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then false
    else exists (
      select 1 from intern.diskusjonsvarselhendelser(bruker, nokkel::uuid) h
      where h.innlegg = (data ->> 'innlegg')::uuid
    )
  end
$$;

revoke all on function intern.diskusjon_enhetsvarselkontroll(uuid, text, jsonb, uuid) from public, anon, authenticated, service_role;

insert into intern.enhetsvarselformal (formal, funksjon, tilgang, kontroll, standard, frist, sti_monster, rekkefolge)
values (
  'diskusjon', null, null, 'intern.diskusjon_enhetsvarselkontroll(uuid, text, jsonb, uuid)'::regprocedure, false,
  interval '1 hour', '^#/diskusjon/[0-9a-f-]{36}/[0-9a-f-]{36}$', 15
);

-- Planlegger varselet når et varsel i bjella om en diskusjon får en ny
-- kommentar. Bare for mottakere som har formålet på og en enhet; resten
-- avgjøres igjen rett før utsending.
create function intern.diskusjonsvarsel_pa_enheten()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  hendelse jsonb := new.hendelser -> -1;
  innlegg uuid := (hendelse ->> 'innlegg')::uuid;
  navn text[];
begin
  if tg_op = 'UPDATE' and (old.hendelser -> -1) is not distinct from hendelse then
    return null;
  end if;
  if innlegg is null or new.diskusjon_id is null or new.lest_kl is not null or new.arkivert_kl is not null
    or not intern.diskusjonsvarsel_valgt(new.mottaker_id, new.kategori)
    or not intern.enhetsvarselvalg_pa('diskusjon', new.mottaker_id)
    or not exists (select 1 from public.pushabonnementer a where a.bruker_id = new.mottaker_id) then
    return null;
  end if;

  -- De som har kommentert siden mottakeren sist leste tråden, den siste først.
  select intern.varselnavn(array_agg(x.av order by x.kl desc, x.av)) into navn
  from (
    select h.av, max(h.kl) as kl
    from intern.diskusjonsvarselhendelser(new.mottaker_id, new.diskusjon_id) h
    where h.av is not null
    group by h.av
  ) x;
  if coalesce(cardinality(navn), 0) = 0 then
    return null;
  end if;

  perform intern.planlegg_enhetsvarsler('diskusjon', jsonb_build_array(jsonb_build_object(
    'bruker', new.mottaker_id,
    'nokkel', new.diskusjon_id::text,
    'tittel', 'Nanomol',
    'tekst', left(intern.navneliste(navn), 180) || ' har kommentert en diskusjon du følger.',
    'sti', '#/diskusjon/' || new.diskusjon_id || '/' || innlegg,
    'kl', now(),
    'data', jsonb_build_object('innlegg', innlegg)
  )));
  return null;
end;
$$;

revoke all on function intern.diskusjonsvarsel_pa_enheten() from public, anon, authenticated, service_role;

create trigger varsler_diskusjon_pa_enheten
after insert or update of hendelser on public.varsler
for each row
when (new.kategori in ('mine_diskusjoner', 'aktive_diskusjoner') and new.lest_kl is null)
execute function intern.diskusjonsvarsel_pa_enheten();
