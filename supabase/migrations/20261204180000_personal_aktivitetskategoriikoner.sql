-- OUSFAR Personal: nye standardikoner for aktivitetskategoriene (#701,
-- docs/personal-aktiviteter.md §10.2 og §10.7, C0).
--
-- Kaffekopp for Møter, hjerte for Sosialt, bjelle for Påminnelser og
-- infoikonet for Informasjon (`cup`, `heart`, `bell`, `info2` i appens
-- ikonregister). Standardlisten (`STANDARDKATEGORIER` i
-- `functions/_delt/personal/aktiviteter.ts`, en test holder dem like) får de
-- nye ikonene, og kategoriene som alt er lagt inn, oppdateres der de
-- fortsatt har standardikonet fra før. Nøklene, navnene, rekkefølgen og
-- aktivitetenes kategorier endres ikke, og en kategori med et annet ikon
-- (egendefinert) står som den er.

create or replace function personal.standardkategorier()
returns jsonb
language sql
immutable
set search_path = ''
as $$
  select '[
    {"nokkel": "mote", "navn": "Møter", "ikon": "cup"},
    {"nokkel": "sosialt", "navn": "Sosialt", "ikon": "heart"},
    {"nokkel": "paaminnelse", "navn": "Påminnelser", "ikon": "bell"},
    {"nokkel": "informasjon", "navn": "Informasjon", "ikon": "info2"}
  ]'::jsonb
$$;

revoke all on function personal.standardkategorier() from public, anon, authenticated, service_role;

update personal.aktivitetskategorier k
set ikon = n.ikon
from (values ('mote', 'grupper', 'cup'), ('sosialt', 'cup', 'heart')) as n (nokkel, gammelt, ikon)
where k.nokkel = n.nokkel and k.ikon = n.gammelt;
