-- Driftsfilene: filer driftsskriptene tar vare på mellom kjøringene
-- (`src/drift/driftslager.ts`), først historikken til databasemålingen
-- (`docs/db-maling.md`), som før lå som artefakt i GitHub. Et artefakt i et
-- offentlig repo kan lastes ned av alle innloggede GitHub-brukere (#1225).
--
-- Bare arbeidsflytene skriver, med tilgangstokenet til Management API.
-- Agentene leser med den skrivebeskyttede spørringen der. Verken appen,
-- API-et eller tjenesterollen når tabellen. Historikken lagres komprimert som
-- én fil (høyst om lag 2 MB), mindre enn en rad per måling ville tatt.

create table intern.driftsfiler (
  navn text primary key check (navn ~ '^[a-z0-9][a-z0-9._-]*$'),
  innhold bytea not null,
  endret_kl timestamptz not null default now()
);

comment on table intern.driftsfiler is
  'Filer driftsskriptene tar vare på mellom kjøringene (src/drift/driftslager.ts), som historikken til databasemålingen (docs/db-maling.md). Bare for arbeidsflytene og den skrivebeskyttede lesingen i Management API.';

revoke all on intern.driftsfiler from public, anon, authenticated, service_role;
