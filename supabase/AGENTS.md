# Supabase-laget

Tillegg til reglene i rotens `AGENTS.md`. Gjelder alt under `supabase/`.

- Bakgrunnen for brukersystemet står i `docs/brukere.md`, og for det
  redigerbare faginnholdet i `docs/faginnhold.md`. Les den som gjelder før
  noe her endres.
- `src/__tests__/faginnhold.test.ts` kjører alle migrasjonene i en Postgres i
  minnet. En ny migrasjon må la seg kjøre der; bruker den noe fra Supabase som
  ikke er gjenskapt i `src/__tests__/hjelp/testdatabase.ts`, utvides det der.
- Migrasjoner er append-only. Filnavnene svarer til versjonene i prosjektets
  migrasjonshistorikk; endres et filnavn, kommer repoet ut av takt med
  prosjektet. En ny migrasjon får tidspunktet i UTC som versjon
  (`<14 sifre>_<navn>.sql`), nyere enn alle på `main`.
- En funksjon som er endret flere ganger, står i flere migrasjoner, og den
  siste `create function` er ikke alltid det som gjelder (`alter function`,
  nytt navn, omskriving med `execute`). Den gjeldende definisjonen står i
  `supabase/funksjoner/<skjema>.sql`, og `npm run db:vis -- <skjema.funksjon>`
  viser i tillegg fil og linje den kom fra, historikken og hvem som kaller
  den. Start en endring derfra, ikke fra et søk på navnet.
- En migrasjon som lager, endrer eller fjerner en funksjon, tar med
  øyeblikksbildet i `supabase/funksjoner/`, laget av `npm run db:bilde`
  (`docs/migrasjoner.md`, «Øyeblikksbildet av funksjonene»); en test feiler
  ellers. Rediger aldri bildet for hånd.
- Migrasjonene rulles ut til produksjonen av GitHub Actions når PR-en slås
  sammen, og historikken kontrolleres automatisk (`docs/migrasjoner.md`).
  Rull dem ikke ut selv; `apply_migration` er bare en reservevei, beskrevet
  der.
- Edge-funksjonene i `functions/` rulles ut fra `main` av GitHub Actions,
  som stopper hvis produksjonen kjører kode repoet ikke har
  (`docs/edge-funksjoner.md`). Legg dem ikke ut selv med CLI-en eller MCP.
- Vurder risikoen før PR-en slås sammen. Nye eller utvidende skjemaendringer,
  kontrollerte datamigrasjoner og andre testede endringer med lav
  produksjonsrisiko slås sammen og rulles ut uten separat samtykke. Stopp for
  eksplisitt godkjenning ved reell risiko for vesentlig datatap, svekket
  sikkerhet/personvern, betydelig produksjonsnedetid eller vanskelig
  reversering. Eksempler er `drop table`, `drop column`, `truncate`, bred
  sletting, destruktiv omskriving uten pålitelig gjenoppretting, endringer i
  RLS/grants som kan åpne utilsiktet tilgang, eller operasjoner som kan holde
  lange eksklusive låser. At en migrasjon kan rulles tilbake er ikke nok hvis
  skade kan oppstå før tilbakeføring. Velg en tryggere løsning hvis den kan
  løse oppgaven. De destruktive setningene utrullingen kjenner igjen, stopper
  den til fila har merket `-- destruktiv-godkjent: <hvem, når, hva>`; skriv det
  bare etter en slik godkjenning. En bestilling fra Peder som uttrykkelig dekker
  akkurat denne operasjonen og risikoen, er godkjenningen.
- Åpne økter og installerte apper kjører forrige versjon av appen til de
  oppdateres (`docs/oppdatering.md`). Endrer eller fjerner en migrasjon noe
  appen kaller (en funksjon, dens argumenter eller svar, en tabell eller
  kolonne), skal forrige versjon fortsatt virke eller feile forståelig: legg
  til det nye først, og fjern det gamle i en senere PR.
- En utsatt utløser (`deferrable initially deferred`) skal ha en
  `security definer`-funksjon. Produksjonen kjører Postgres 17, der den kjøres
  som den innloggede ved slutten av transaksjonen; testdatabasen kjører
  Postgres 18 og viser ikke feilen. En test i `faginnhold.test.ts` krever det.
- En hjelper som kalles per rad fra andre funksjoner (som tilgangshjelperne),
  skrives i plpgsql eller erstattes av et mengdeuttrykk. En SQL-funksjon med
  `set search_path` flettes aldri inn, og på Postgres 17 planlegges den på nytt
  for hvert kall fra en annen funksjon; testdatabasen (Postgres 18) viser ikke
  kostnaden. `rettighetshjelpere.test.ts` krever det for tilgangshjelperne og
  funksjonsbryterhjelperne. Bakgrunnen står i `docs/db-maling.md`, «Hvorfor
  svartidene spriker».
- Testdatabasen er tom, produksjonen har rader. En ny begrensning på en
  tabell som finnes fra før (`check`, `unique`, `foreign key`, `set not null`,
  unik indeks, ny type), valideres mot dem ved utrullingen: bruk `not valid`
  der eldre rader kan bryte regelen, ellers skriv
  `-- validerer-eksisterende-rader: <hvorfor radene består>` i fila. CI stopper
  den ellers (`docs/migrasjoner.md`).
- En migrasjon skal kunne kjøres i én transaksjon: ingen `begin`/`commit`,
  `create index concurrently`, `vacuum` o.l. Utrullingen stopper slike, siden en
  feil underveis ville etterlatt dem halvveis utført (`docs/migrasjoner.md`).
- Ingen `lock table`, `savepoint` eller `declare … cursor` på toppnivå:
  utrullingen sender setningene uten `begin`, og PostgreSQL avviser dem da, selv
  om testene tar dem. Legg dem i en `do`-blokk (`docs/migrasjoner.md`).
- En datamigrasjon som endrer en stoffmonografi, bygges på malen i
  `maler/monografkuratering.sql` og hjelpefunksjonene den bruker
  (`docs/monografkuratering.md`), og avsluttes med rapporten.
- En migrasjon som endrer faginnhold, oppgir agenten med
  `intern.endring_start('<agent>', '<eget filnavn>', '<hensikt>')` først
  (`docs/innholdsendringer.md`); CI stopper den ellers.
- En migrasjon kan ikke slette sin egen rad i historikken: raden føres inn
  etter at SQL-en har kjørt. Skriv derfor aldri en «oppryddingsmigrasjon» som
  forsøker det — den etterlater nettopp den raden den skulle fjerne. Er en rad
  først der, hører den til, og da skrives fila for den.
- Et forventet avslag med en melding til brukeren (feil tilstand, for fort)
  bruker `PT409` eller `PT429`, aldri en SQLSTATE i klassene 54 og 55:
  PostgREST gjør dem til HTTP 500, som ser ut som en serverfeil (#470).
- `execute_sql` gjennom MCP er skrivebeskyttet. Data som skal legges inn,
  går som en datamigrering, med fil her som alle andre.
- Prosjektet skriver flyttall med 15 sifre (`extra_float_digits = 0`). En
  funksjon som gjør `float8` om til tekst eller JSON som skal leses tilbake,
  setter `extra_float_digits = 1` selv.
- `functions/_delt/` leses også av appen, gjennom `@delt/...`. Den skal være
  ren TypeScript uten Deno-API-er og uten avhengigheter. Alt som bare hører
  til serveren, ligger i `functions/_edge/`.
- Reglene for brukernavn finnes både her og i SQL. Endres de, skal begge
  stedene endres i samme omgang — testen `src/__tests__/brukersystem.test.ts`
  kontrollerer at de stemmer overens.
- En privilegert klient skal aldri tas i bruk før den innloggede er
  autentisert, bruker-ID-en er lest fra JWT-en, rollen er slått opp
  server-side og inndataene er validert. `functions/_edge/kontekst.ts` gjør
  det i riktig rekkefølge; nye endepunkter skal bygges på den.
- Hemmelige nøkler hører hjemme i miljøet, aldri i repoet eller i noe som
  bygges inn i klienten.
