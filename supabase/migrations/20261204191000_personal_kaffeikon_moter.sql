-- OUSFAR Personal: kaffekopp for Møter (#715, docs/personal-aktiviteter.md
-- §10.2).
--
-- `cup` i appens ikonregister er prøvebegeret fra THC-modulen, ikke en
-- kaffekopp. Møter får det nye ikonet `kaffe` (kopp med hank, skål og damp).
-- Standardlisten (`STANDARDKATEGORIER` i
-- `functions/_delt/personal/aktiviteter.ts`, en test holder dem like) får det
-- nye ikonet, og Møter-kategoriene som alt er lagt inn, oppdateres der de
-- fortsatt har `cup`. Nøklene, navnene, rekkefølgen, aktivitetenes
-- kategorier og egendefinerte ikoner endres ikke.

create or replace function personal.standardkategorier()
returns jsonb
language sql
immutable
set search_path = ''
as $$
  select '[
    {"nokkel": "mote", "navn": "Møter", "ikon": "kaffe"},
    {"nokkel": "sosialt", "navn": "Sosialt", "ikon": "heart"},
    {"nokkel": "paaminnelse", "navn": "Påminnelser", "ikon": "bell"},
    {"nokkel": "informasjon", "navn": "Informasjon", "ikon": "info2"}
  ]'::jsonb
$$;

revoke all on function personal.standardkategorier() from public, anon, authenticated, service_role;

update personal.aktivitetskategorier
set ikon = 'kaffe'
where nokkel = 'mote' and ikon = 'cup';
