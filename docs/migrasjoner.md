# Migrasjoner og utrullingen til produksjonen

Leses når en migrasjon skal lages, rulles ut eller en utrulling har stoppet.
Reglene for hva en migrasjon kan inneholde, står i `supabase/AGENTS.md`.
Edge-funksjonene har sin egen utrulling, som venter på denne
(`docs/edge-funksjoner.md`).

## Normalflyten

1. **Migrasjonen lages i PR-en**, som
   `supabase/migrations/<versjon>_<navn>.sql`. Versjonen er tidspunktet i UTC
   med 14 sifre, og skal være nyere enn alle migrasjonene på `main`.
2. **CI kontrollerer PR-en** (`.github/workflows/ci.yml`), uten noen tilgang
   til produksjonen:
   - `npm run kontroller:migrasjoner -- --mot …`: filnavnene, at ingen
     migrasjon som er kjørt i produksjonen er endret, fjernet eller omdøpt, at
     nye migrasjoner er nyere enn dem på `main`, og at ingen ny migrasjon har
     destruktive setninger uten godkjenning eller ikke kan kjøres i én
     transaksjon (under), at en ny migrasjon som endrer faginnhold, oppgir
     agenten, og en kuratering rapporten (`docs/innholdsendringer.md`), og at
     en ny migrasjon som validerer radene en tabell alt har, sier at de er
     vurdert (under);
   - testene, som kjører alle migrasjonene i en database i minnet, og bygget.
     En PR som endrer `supabase/` får alltid alle testene og bygget
     ([testing.md](testing.md)). Blant dem er kontrollen av øyeblikksbildet
     av funksjonene (under).

   Kontrollen av migrasjonsfilene kjører
   bare når PR-en endrer migrasjonene eller noe kontrollen og utrullingen
   avhenger av: lista står i `src/faginnhold/migrasjonsavhengigheter.ts`, og
   `npm run berorer:migrasjoner -- <grunn>` avgjør det. Av pakkefilene teller
   bare kommandoene og versjonene av Supabase-CLI-en og `vite-node`, ikke
   appens versjonsnummer. En test krever at lista har med alt
   arbeidsflytene kjører og importerer, og alt som starter utrullingen. Kan
   endringene ikke leses, kjøres kontrollen.
3. **PR-en slås sammen.** For en ordinær, testet migrasjon er sammenslåingen
   godkjenningen; den trenger ikke noe eget ja.
4. **GitHub Actions ruller den ut** (`.github/workflows/produksjonsmigrering.yml`),
   når en sammenslåing til `main` endrer `supabase/migrations/`:
   - *forkontroll*: historikken i produksjonen stemmer med filene, produksjonen
     har ingen migrasjon uten fil, ingen ventende migrasjon er destruktiv uten
     godkjenning, ikke-atomisk eller endrer innhold uten å oppgi agenten, og en tørrkjøring av `supabase db push` planlegger nøyaktig de
     migrasjonene produksjonen mangler;
   - *utrullingen*: `supabase db push` kjører bare de som mangler, hver i én
     transaksjon sammen med raden i historikken;
   - *etterkontroll*: historikken stemmer nøyaktig med alle filene.
5. **Feiler et steg, stopper kjøringen** med feilen i loggen og sammendraget,
   og ingenting mer rulles ut. En migrasjon som feiler, er rullet tilbake, siden
   bare atomiske migrasjoner rulles ut (under).

Kjøringene står under *Actions → Produksjonsmigrering* i GitHub. Der kan den
også startes på nytt med *Run workflow* (bare på `main`).

`npm run produksjonsmigrering -- forkontroll | utrull | etterkontroll` er
stegene (`scripts/produksjonsmigrering.ts`). Med `SUPABASE_DB_URL` gjelder de
en annen database, for å prøve dem lokalt.

## Øyeblikksbildet av funksjonene

Migrasjonene legges bare til, så en funksjon som er endret mange ganger, står i
like mange filer, og en PR som endrer den, viser hele den nye definisjonen.
`supabase/funksjoner/<skjema>.sql` har derfor den gjeldende definisjonen av
hver funksjon, én gang, ordnet etter navn og argumenter
(`src/drift/funksjonsbilde.ts`, #1116):

- **Lages av `npm run db:bilde`** fra en database bygd av migrasjonene, den
  samme som testene bruker. Fila endres aldri for hånd.
- **En PR som legger til en migrasjon som lager, endrer eller fjerner en
  funksjon, tar med bildet.** Diffen i bildet viser da bare linjene som er
  endret, og det er den kontrollen leser; migrasjonen er det som rulles ut.
- **Kan ikke komme ut av takt:** `funksjonsbilde.test.ts` feiler, med fila og
  den første linjen som skiller, når bildet ikke stemmer med migrasjonene.
  To PR-er som endrer forskjellige funksjoner, flettes av Git som vanlig; står
  endringene inntil hverandre, gir den siste en konflikt, og den løses med
  `npm run db:bilde` etter at grenen er oppdatert.
- **Det er testdatabasens funksjoner:** det Supabase har fra før
  (`auth`, `storage`, utvidelsene), står utenfor, og migrasjonene som bare
  kjøres i produksjonen (`BARE_I_PRODUKSJON` i
  `src/__tests__/hjelp/migrasjonskjoring.ts`), er med slik testdatabasen
  gjenskaper dem. `npm run db:vis -- <skjema.funksjon>` viser i tillegg hvor
  definisjonen kom fra og hvem som kaller den.

## Sikkerheten

- **Bare `main`.** Utrullingen starter bare ved en sammenslåing til `main` (eller
  manuelt på `main`), og jobben sjekker grenen selv. Hemmelighetene ligger i
  GitHub-miljøet `produksjon`, som bare `main` får bruke, så en arbeidsflyt på
  en annen gren når dem ikke. CI-arbeidsflyten på PR-ene har ingen hemmeligheter.
- **Én om gangen.** `concurrency: supabase-produksjon` gjør at en ny kjøring
  venter til den forrige er ferdig, så to utrullinger aldri går samtidig.
- **Hemmelighetene** settes bare i stegene som bruker CLI-en, etter at
  avhengighetene er installert uten installasjonsskript. GitHub skjuler dem i
  loggene, og skriptet skriver aldri ut argumentene det gir CLI-en.
- **Destruktive migrasjoner** må godkjennes eksplisitt, etter den risikobaserte
  regelen i `supabase/AGENTS.md`. De setningene som kan skilles ut sikkert, stoppes
  automatisk: `drop table`, `drop schema`, `drop database`, `drop column`
  (også `alter table … drop <kolonne>`), `truncate` og
  `disable row level security`, og en åpning av et fagmiljø for medlemmer
  (slippet `ousfar.startport` som databasen krever, startporten S2 i
  `docs/fagmiljoer.md`) eller en endring av vernet om den (triggeren
  `fagmiljoer_startport`, funksjonen `intern.fagmiljo_startport`,
  `disable trigger` på `fagmiljoer` og `session_replication_role`), også med
  kommentarer mellom ordene. En migrasjon med noen av dem
  stoppes både i CI og før utrullingen, til den har en kommentarlinje med
  hvem som godkjente, når og hva:

  ```sql
  -- destruktiv-godkjent: Peder 2026-10-05, fjerner den tomme tabellen x
  ```

  Merket skrives først når den som eier prosjektet har godkjent akkurat den
  migrasjonen; en bestilling som uttrykkelig dekker den og risikoen, er
  godkjenningen. Andre risikoer i regelen (bred sletting, endringer i
  RLS/grants, lange låser) lar seg ikke skille ut sikkert maskinelt, og vurderes
  før PR-en slås sammen.
- **Bare atomiske migrasjoner.** At en migrasjon som feiler, er rullet tilbake,
  gjelder bare når CLI-en kjører den i én transaksjon. Det gjør den ikke når fila
  har `begin`, `commit` eller andre setninger som styrer transaksjonen,
  setninger PostgreSQL ikke kjører i en transaksjon (`create`/`drop index
  concurrently`, `reindex … concurrently`, `vacuum`, `alter system`, `cluster`),
  eller første linjen `-- pg-delta: transaction=false`. Da kan en feil etterlate
  den halvveis utført og uregistrert, og neste utrulling kjører hele fila på
  nytt. Slike migrasjoner stoppes derfor både i CI og før utrullingen, uten noe
  merke som slipper dem gjennom (samme regler som CLI-en, i
  `src/faginnhold/sqlsetninger.ts`). Gjør migrasjonen atomisk (for eksempel
  `create index` uten `concurrently`, og uten `begin`/`commit`), eller del den
  opp. Trengs en slik setning likevel, er det en egen plan utenom automatikken.
- **Ingen setninger som krever `begin`.** CLI-en sender setningene som én
  transaksjon, men uten å åpne en transaksjonsblokk. `lock table`, `savepoint`,
  `release`, `rollback to` og `declare … cursor` (uten `with hold`) på toppnivå
  avviser PostgreSQL da med «… can only be used in transaction blocks», selv om
  testene (som pakker fila i `begin`/`commit`) tar dem. 20.12.2026 stoppet en
  `lock table` øverst i en migrasjon utrullingen for alle. De stoppes derfor i
  CI og før utrullingen, uten noe merke. Legg setningen i en `do`-blokk, eller
  klar deg uten: `alter table` og `create trigger` tar uansett låser som holder
  til migrasjonen er ferdig. Midlertidige tabeller med `on commit drop` lever
  hele migrasjonen.
- **Begrensninger på tabeller med rader.** Testdatabasen bygges tom fra
  migrasjonene, så testene viser ikke om radene produksjonen alt har, består
  en ny begrensning. Gjør de ikke det, stopper utrullingen (18.12.2026: en ny
  `check` på `personal.oppsett` møtte eldre oppsett, `23514`). En ny migrasjon
  som validerer rader i en tabell den ikke selv oppretter, stoppes derfor i CI
  til fila sier hvorfor radene består:

  ```sql
  -- validerer-eksisterende-rader: kolonnen er ny i denne fila, alle rader har standardverdien
  ```

  Det gjelder `add constraint` med `check`, `unique`, `primary key`,
  `foreign key` eller `exclude`, `validate constraint`, `set not null`,
  `alter column … type`, `create unique index`, en ny `not null`-kolonne uten
  standardverdi, og en ny kolonne med standardverdi og en regel verdien må
  bestå i alle radene (`unique`, `check`, `references`, `primary key`)
  (`src/faginnhold/radvalidering.ts`). En tabell opprettet med
  `if not exists` regnes som en som kan finnes fra før. Kan eldre rader bryte
  regelen, bruk `not valid` (regelen gjelder da nye og endrede rader) og
  valider etter en opprydding; da trengs ikke merket. Merket er forfatterens
  vurdering, ikke en godkjenning, og PR-kontrolløren etterprøver den. Kontrollen
  ser bare setningene, ikke radene, og ikke utløsere eller oppdateringer som
  kan feile på eldre data.

## Oppsettet i GitHub

Utrullingen trenger miljøet `produksjon` (*Settings → Environments*) med
*Deployment branches* begrenset til `main`, og hemmelighetene der:

| Hemmelighet | |
| --- | --- |
| `SUPABASE_ACCESS_TOKEN` | Påkrevd. Et personlig tilgangstoken fra en Supabase-konto med tilgang til prosjektet (*Account → Access Tokens*). |
| `SUPABASE_DB_PASSWORD` | Ikke nødvendig. Uten passordet lager CLI-en en midlertidig innloggingsrolle med tokenet. |

Prosjekt-ref-en (`jfzqowsmjtthpbipnxnf`) står i arbeidsflyten; den er ikke
hemmelig. `project_id = "ousfar"` i `supabase/config.toml` er bare navnet på
det lokale oppsettet, ikke produksjonsprosjektet.

## Reserveveien: `apply_migration`

Supabase-MCP-ens `apply_migration` brukes bare når automatikken ikke kan:
for å rette opp etter en utrulling som har stoppet, eller for en
statusendring som må gjelde før PR-en er slått sammen (som `oppgaver_tatt` i
skillen `utfor-oppgaver`). Da:

- gis fila nøyaktig versjonen og navnet prosjektet registrerte;
- må fila inn på `main` så raskt som mulig: frem til den er der, stopper
  hver automatiske utrulling, fordi produksjonen har en migrasjon repoet ikke
  har;
- kjøres kontrollen av historikken (under), og den skal ikke gi noen rader.

## Engangsimporter og verktøyene bak dem

Noen migrasjoner er laget av et skript fra en fil i `supabase/import/`, som
importene høsten 2026 (psykofarmaka, TDM, fagsider uten kode, indikasjoner,
antihypertensiver og sammenslåingene). Når en slik migrasjon er rullet ut,
verner CI fila (kontrollen av historikken, under), og skriptet skal aldri
kjøres igjen: innholdet er endret i kureringen siden. Regelen (Peder
20.12.2026, #1082):

1. **Skriptet** som skrev migrasjonen, fjernes når den er rullet ut og ingen
   ny omgang skal lages med det.
2. **Generatoren** (modulen skriptet kalte) og testene som bare gjenskaper
   migrasjonen eller prøver generatorens egen kontroll, fjernes når ingen kode
   i bruk mister testdekning: verken appen, et levende skript eller en test av
   dagens oppførsel bruker noe fra den. En test som både gjenskaper en import
   og prøver noe som fortsatt gjelder, deles først.
3. **Testen som kjører migrasjonen** på databasen slik den var da, står og
   kjøres som før (de historiske migrasjonstestene). Bruker den generatoren,
   står generatoren så lenge testen står.
4. `supabase/import/` og migrasjonene røres ikke.

Verktøy som retter eller oppdaterer innhold etter en ny kilde
(`lag-rettinger.ts`, `lag-kortoppdateringer.ts`) og generatorene som fortsatt
lager migrasjoner (`lag-fagsider.ts`, `lag-festkoblinger.ts`,
`lag-bivirkningsimport.ts`, `importer-intervallregelsett.ts`), er ikke
engangsverktøy. Hva som står igjen av hver import, og hvorfor, står i
`docs/faginnhold.md`.

## Kontrollen av historikken

`npm run kontroller:migrasjoner` kontrollerer filnavnene (14 sifre, understrek,
navn; én fil per versjon) og skriver en lesespørring som sammenligner
versjonen, navnet og innholdet i hver fil med det databasen har registrert.
Den kan kjøres med `execute_sql` eller i SQL-editoren. Ingen rader betyr at
alt stemmer; ellers sier hver rad hva som avviker, også når en fil har en
annen versjon enn den som ble registrert. Utrullingen kjører den samme
sammenligningen før og etter.

Teksten er lagret på to måter. CLI-en deler fila i setninger og lagrer dem hver
for seg, uten blanke tegn og semikolon i endene; `apply_migration` og
SQL-editoren lagrer hele teksten som én. Kontrollen deler fila på nøyaktig samme
måte som CLI-en (`src/faginnhold/sqlsetninger.ts`, overført fra den låste
versjonen), så også setningene fra CLI-en sammenlignes eksakt. Oppgraderes
CLI-en, kontrolleres delingen mot den nye versjonen.

Avvik som er avklart, står i `KJENTE_AVVIK` i
`src/faginnhold/migrasjonshistorikk.ts`, med md5 av fila og av teksten som ble
kjørt, og hvorfor. De vises igjen om fila eller teksten endres.

## Når utrullingen stopper

| Melding | Hva den betyr |
| --- | --- |
| *registrert i produksjonen, men har ingen fil i repoet* | En migrasjon er rullet ut utenom (reserveveien) og ikke lagt på `main`. Legg fila inn med versjonen som ble registrert. |
| *annet innhold enn det som ble kjørt* | Fila er endret etter at den ble kjørt. Sett den tilbake; en retting er en ny migrasjon. |
| *registrert med en annen versjon* | Den samme migrasjonen er kjørt under en annen versjon. Gi fila den versjonen. |
| *inneholder drop table …* | Destruktiv uten godkjenningsmerket (over). |
| *… som gjør at den ikke kjøres i én transaksjon* | Ikke-atomisk (over). Gjør den atomisk eller del den opp. |
| *inneholder lock table … på toppnivå* | Krever en åpnet transaksjonsblokk (over). Legg setningen i en `do`-blokk, eller klar deg uten. |
| *Tørrkjøringen planlegger andre migrasjoner …* | CLI-en og kontrollen er uenige om hva som mangler. Ingenting er endret; finn årsaken før noe rulles ut. |
| En SQL-feil under utrullingen | Migrasjonen (som er atomisk, over) er rullet tilbake og ikke registrert, og de etter den er ikke kjørt. Siden den ikke er kjørt, kan den rettes i en ny PR. |
