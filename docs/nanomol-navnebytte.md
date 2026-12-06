# Nanomol: navnebytte og overgang til nanomol.no

**Status:** gjennomført. N0 (kartlegging og plan), N1 (kode og navn), N2
(domenet) og N3 (begge adressene) 05.12.2026, N4 (interne navn) 05.–06.12 og
N5 (sluttkontroll, §15) 06.12.2026. Gjenstår: overleveringene til
Verktøy (#722) og Fag (#723), som eierne tar i sitt eget tempo, og
systemarkitektenes eget etterarbeid med prosjektene i Claude og ChatGPT
(§10 punkt 4, status i §15.3). Ingen av dem hindrer at byttet er gjennomført. **Bindende presisering
05.12.2026 (#720):** begge adressene, `https://nanomol.no` og
`https://ousfar.vercel.app`, er inntil videre fullverdige innganger til appen,
uten videresending mellom dem, fordi Helse Sør-Østs sikkerhetssystemer
erfaringsmessig sperrer nye domener i flere uker (§9). Den går foran
tidligere tekst i dette dokumentet om videresending, ny installasjon og
sletting av varslingsabonnementer; slike avsnitt er rettet eller merket som
erstattet.
**Grunnlag:** samleoppgaven [#720](https://github.com/peohol/ousfar/issues/720),
som har de vedtatte rammene. **Eier:** OUSFAR Dev (`ansvar:dev`), ansvarlig
systemarkitekt `peohol`. Delleveransene viser til #720 med `Refs`; den siste
lukker den.

Påstandene er merket:

- **(V)** verifisert: lest i koden på `main` (`89f0021`) eller hentet
  skrivebeskyttet fra tjenesten 05.12.2026, med sti, tjeneste eller kommando;
- **(I)** ikke verifisert: kunne ikke undersøkes med tilgangen agentene har,
  eller avhenger av en tjenestes oppførsel som først kan prøves i selve
  steget. Hvert (I)-punkt har et akseptkriterium i planen som avgjør det.

---

## 0. Sammendrag

**Navnebyttet er gjennomførbart på eksisterende infrastruktur, uten nye
løpende kostnader og uten å flytte data.** Det er ingen teknisk sperre i
koden eller tjenestene; det som krever omtanke, er rekkefølgen.

De viktigste funnene, som justerer planen i #720:

1. **Den gamle adressen må fortsette å svare på maskinkall.** Fem
   arbeidsflyter, kurateringsagentene og eventuelle MCP-koblinger kaller
   `https://ousfar.vercel.app/api/…` med `Authorization`. En omdirigering
   ville fjerne den (nettlesere og `fetch` stripper hodet ved omdirigering til
   en annen vert), og kallene ville feile. Gammel adresse skal derfor aldri
   omdirigere `/api/*` (V, §4.1). Etter presiseringen 05.12 sendes heller
   ikke sidevisninger videre: begge adressene er fulle innganger (§9).
2. **Installerte apper kan ikke flyttes automatisk.** Chromes
   PWA-opprinnelsesflytting krever at gammel og ny adresse har samme
   registrerbare domene; `ousfar.vercel.app` og `nanomol.no` har det ikke.
   Derfor står installasjoner og varsler på den gamle adressen urørt og
   fortsetter å virke; ingen må installere på nytt (V, §8).
3. **Appnavnet er en del av to tekstprotokoller.** Appen gjenkjenner at et
   medlemskap er avsluttet ved å lete etter setningen «Du har ikke lenger et
   aktivt medlemskap i OUSFAR.» i svaret fra databasen og Edge-funksjonene
   (`src/auth/tilgangsstans.ts`). Faner som fortsatt kjører en eldre versjon,
   leter etter den gamle setningen, og det finnes ingen påvist øvre grense
   for hvor lenge en slik fane lever. Derfor er setningen en **varig, intern
   protokolltekst** som serveren alltid sender uendret, mens appen viser sin
   egen tekst med Nanomol og aldri viser serverteksten rått (N1). Ellers
   mister brukere med åpne faner den forståelige stengingen (V, §3.4).
4. **Verktøyenes kliniske regler inneholder «OUSFAR» i tekst som er klinisk
   godkjent med fingeravtrykk** (`src/verktoy/regler/godkjenning.ts`). En
   tekstendring der ville oppheve godkjenningen. Den hører til OUSFAR Verktøy
   og gjøres bare ved en ordinær regelrevisjon (V, §3.5).
5. **Faginnholdet bruker «OUSFAR» i to betydninger:** dels om plattformen,
   dels om laboratoriet (OUS Klinisk farmakologi). Det kan ikke erstattes
   mekanisk; OUSFAR Fag avgjør ordlyden (V, §3.5). Fagteksten står bak
   innloggingen og gjengis ikke her (`docs/kontrollorinstruks.md`).
6. **Domenet ligger hos Gigahost og er parkert.** Det er ikke lagt til i
   Vercel, har ingen e-postoppføringer og peker til Gigahosts parkeringsside.
   Én operasjon fra Peder (bytte navnetjenere til Vercel, slik som for de
   andre domenene hans) lar agentene gjøre resten av DNS-arbeidet (V, §4.3).
7. **`nanomol.vercel.app` er tatt av et urelatert prosjekt.** Vercel-prosjektet
   kan derfor ikke få den adressen. Planen var å beholde det interne navnet
   `ousfar`; etter Peders ønske 06.12 heter prosjektet nå `nanomol`, og
   `ousfar.vercel.app` står som før (V, §4.2).
8. **Engangskode på e-post har ventet på avsenderdomenet**, og det er nå
   `nanomol.no`. Alle 15 kontoene har i dag en intern, syntetisk e-postadresse
   (`<brukernavn>@auth.ousfar.invalid`) og ingen ekte; Supabase har ingen
   egen e-postleverandør satt opp. Innlogging med kode er en egen oppgave, bestilt
   av Peder 06.12.2026 (#731), og den er ingen forutsetning for navnebyttet
   (§7).

**Byttet kan gjøres i løpet av en helg** (avgrensningen i §5): kode og navn
(N1) og domenet (N2) parallelt, deretter N3, som gjør begge adressene til
fulle innganger og flytter maskinkallene. Interne navn som repoet og
prosjektene følger etter (N4) og forsinker ikke byttet.

Peder trenger bare å gjøre noen få ting selv (§10): bytte navnetjenere hos
Gigahost (gjort), og senere gi nytt navn til prosjektene i Claude og
ChatGPT. Han velger selv om og når han flytter en enhet til den nye
adressen. Ingen avgjørelser trengs (§11).

---

## 1. Rammer og prinsipper

Fra #720, gjentatt her fordi de styrer klassifiseringen:

- **Samme plattform, nytt navn.** Repo-historikk, Issues, PR-er, permanente
  ID-er, database, Supabase-prosjektreferanse, konti, data, fagmiljøer,
  medlemskap, tilgangsregler, kliniske regler og godkjenninger beholdes.
- **«Nanomol» i løpende tekst, `nanomol` i ordmerket**, ingen undertittel.
- **Bare appnavnet byttes.** Fagmiljøet *OUS Klinisk farmakologi*,
  analyttnavn og enheten nmol/nanomol endres ikke. Ingen global
  søk-og-erstatt.
- **Ingen nye kostnader, repoer, databaser eller prosjekter**, ingen
  unødvendig flytting av data.
- **Gammel adresse beholdes under vår kontroll**, for alltid, og er inntil
  videre en fullverdig inngang til appen (§9).
- **Pausede oppgaver** (#615, #656, PR #654, og innloggingsarbeidet som ble
  satt på vent 15.11.2026) gjenopptas ikke av navnebyttet. Engangskoden er
  siden bestilt som egen oppgave 06.12.2026 (#731).

Hver forekomst er klassifisert som:

| Klasse | Betyr |
| --- | --- |
| **E** – endres | Brukerrettet navn, aktiv dokumentasjon eller adresse som skal peke til Nanomol |
| **B** – beholdes | Stabil teknisk identifikator, protokoll, lagringsnøkkel, historisk referanse eller faglig/klinisk tekst som ikke skal endres av navnehensyn |
| **O** – overgang | Begge navn eller adresser må virke en periode; den gamle fjernes senere eller aldri |

---

## 2. Metode: reproduserbare søk

Kjørt på `main` `89f0021` (2508 filer i Git). Hvert søk kan kjøres på nytt
for å kontrollere at kartleggingen fortsatt stemmer:

```
git grep -I -c -P 'OUSFAR'                   # 2220 linjer i 419 filer
git grep -I -c -P 'ousfar'                   # 826 linjer i 281 filer
git grep -I -n -P 'ousfar\.vercel\.app'      # 33 linjer i 23 filer
git grep -I -n -P 'peohol/ousfar'            # 229 linjer i 51 filer
git grep -I -n -P 'peohol/far\b'             # 10 linjer i 6 filer
git grep -I -n -P '\bFAR\b'                  # 73 linjer i 24 filer
git grep -I -n -i 'nanomol'                  # 1 linje: «nanomol/L» i testdata
git grep -I -h -o -P "['\"\`](far|ousfar)[.:_-][A-Za-z0-9_.:-]*['\"\`]" -- src public api
```

Brukerrettet tekst er skilt fra kommentarer med
`grep -v -P '^[^:]+:\d+:\s*(//|\*|/\*|#|--|<!--)'` over
`src`, `public`, `api`, `middleware.ts`, `index.html` og `supabase/functions`
uten testene: **172 kodelinjer**, hvorav 112 i verktøyene (72 i de kliniske
reglene), 20 i kurateringsverktøyene og 40 i resten av appen (§3.1).

Produksjonsdatabasen er søkt skrivebeskyttet (Management API,
`database/query/read-only`) etter `ousfar`, `ousfar.vercel.app` og
`peohol/far` i alle tekstkolonner i skjemaene `public`, `personal`, `intern`,
`cypinfo`, `pubchem` og `bivirkninger`, og i kroppen til alle
databasefunksjonene (`pg_proc.prosrc`). Skjemaet `kuratering` (213 MB) og de
store datakildeskjemaene er ikke søkt, av hensyn til diskbelastningen
(gratisplanen); de inneholder fagtekst i arbeid og importerte kildedata (I).

---

## 3. Kartlegging: repoet og databasen

### 3.1 Appnavnet i brukerflaten (E)

Disse bytter navn i N1. Gjennomgående: navnet står i dag i hver fil for seg;
N1 samler det i én felles kilde (§6, N1 punkt 1).

| Sted | Hva | Merknad |
| --- | --- | --- |
| `public/manifest.webmanifest` | `name`, `short_name` «OUSFAR»; `description` | Navnet under ikonet på Hjem-skjermen. `id` («./») endres ikke (§8) |
| `index.html` | `<title>` «Kommentarverktøy for farmakologiske analyser», `description` | Utdatert beskrivelse; settes til Nanomol |
| `src/components/konto/Port.tsx` | Ordmerket «OUSFAR», «OUSFAR er lukket …», «… etter at OUSFAR er oppdatert» | Ordmerket blir `nanomol`. Logomerket og ikonene har ingen tekst (V, `public/favicon.svg`, `Logomerke.tsx`) |
| `document.title` i 7 komponenter | «… – OUSFAR» (`Stoffside`, `Sokeside`, `Stoffregisterside`, `Ukjentside`, `gruppedeler`, `Fortolkningsredigering`, og `Verktoyside`, som er Verktøys) | Én felles hjelper i stedet for 7 kopier |
| `src/components/Oppdateringsmelding.tsx` | «En ny versjon av OUSFAR er klar» | |
| `src/components/varsler/Enhetsvarsler.tsx`, `Uavklartevarsler.tsx` | Tre tekster om varsler i nettleseren | |
| `src/components/chat/Chatvalg.tsx`, `konto/brukerroller.ts`, `konto/Redaktorer.tsx` | Forklaringstekster | `Redaktorer.tsx` nevner prosjektet «OUSFAR Fag» og følger prosjektnavnet (N4) |
| `public/chatvarsler.js` | Varseltittelen `TITTEL = 'OUSFAR'` | Teksten «Du har et nytt varsel» står. `MERKE = 'ousfar'` er en intern tag og beholdes (B) |
| `supabase/functions/_delt/enhetsvarsel.ts` | `FAST_VARSEL.tittel` | Samme som over, på serveren. `merke: 'ousfar'` beholdes |
| `middleware.ts` | «Logg inn i OUSFAR for å bruke appen.» (401-svar) | |
| `src/auth/klient.ts`, `src/faginnhold/lagring.ts` | «Si fra til den som drifter OUSFAR.» | |
| `src/datakilder/status.ts` | Tre tekster i «Datakilder» | |
| `supabase/functions/_delt/pasientopplysninger.ts` og `intern.krev_uten_personnummer` | «Pasientopplysninger er ikke tillatt i OUSFAR.» | Endres i appen og databasen samtidig; ingen kode leser teksten (V) |
| `supabase/functions/_delt/profil.ts` og databasefunksjonene `intern.krev_aktivt_medlemskap`, `intern.medlemskapsavslag`, `intern.opprettelsesavslag`, `public.tildel_redaktoransvar` | «… aktivt medlemskap i OUSFAR.» | **Tekstprotokoll (O), §3.4** |
| `public.handter_ny_auth_bruker` | «OUSFAR er lukket. Kontoer opprettes bare av en administrator.» | Bare ved forsøk på egenregistrering |
| `intern.kontroller_redaktoransvar`, `public.tildel_redaktoransvar` | «… når OUSFAR Fag har avklart …» | Følger prosjektnavnet (N4) |
| `src/faginnhold/cypinfokoblinger.ts` | «OUSFAR har ingen fagside for …» (2) | Teknisk forklaringstekst i Dev-kode |
| `src/cypinfo/api.ts`, `src/farmakologiportalen/api.ts`, `src/kjemi/pubchem.ts` | `User-Agent: OUSFAR-datasynk/1.0 (+https://github.com/peohol/ousfar)` | Ingen kilde har tilgang knyttet til navnet (V, `docs/cypinfo-integrasjon.md`, `docs/farmakologiportalen.md`); kan endres i N4 |
| `src/kuratering/*`, `src/kurateringsko/*`, `src/kuratorjobb/*`, `src/kuratorprotokoll/agentklient.ts` | 20 meldinger til agentene («… i OUSFAR», «OUSFAR svarte …») | Agentrettet; endres i N4 sammen med agentinstruksene |
| `README.md` | Overskriften «# far» | |
| `public.funksjoner.beskrivelse` (3 rader i produksjonen) | «(OUSFAR Personal)» | Prosjektnavn; følger N4 (migrasjon) |
| GitHub-repoets `homepage` | `https://ousfar.vercel.app` | N4 |

Fortolkningskommentarene som kopieres ut av appen, inneholder ikke appnavnet
(V: ingen treff i kommentartabellene i `public`). Det finnes ingen e-postmaler
i bruk (§4.4) og ingen eksport med appnavnet; utskrift bruker sidetittelen.

### 3.2 Nettadresser (E/O)

| Sted | Adresse | Klasse | Når |
| --- | --- | --- | --- |
| `.github/workflows/cypinfo-synk.yml`, `farmakologiportalen-synk.yml`, `verktoy-overvaking.yml` (`ADRESSE`) | `https://ousfar.vercel.app/api/…` | O | Til `nanomol.no` i N3, når den nye adressen er verifisert |
| `.github/workflows/kurateringsko.yml`, `rydd-kuratorjobbgrener.yml` (`OUSFAR_KO_ADRESSE`) | `…/api/kuratering-ko` | O | N3; variabelnavnet beholdes |
| `src/kuratorprotokoll/agentklient.ts` (`STANDARDADRESSE`), `scripts/kurateringsagent.ts` | `https://ousfar.vercel.app` | O | N3; `OUSFAR_ADRESSE` overstyrer fortsatt |
| `src/__tests__/qa/trafikkvakt.ts` (`PRODUKSJONSVERTER`) | `['ousfar.vercel.app']` | O | N3: begge, avledet av `PRODUKSJONSADRESSER`. Vernet er en hviteliste og avviser alle andre verter (V) |
| `src/direktelenker/mal.ts` (`malFraLenke`) | Godtar bare innlimte lenker fra **samme** opprinnelse | O | N1: godta begge produksjonsadressene, så gamle direktelenker i chat og diskusjoner fortsatt gjenkjennes |
| `src/kuratering/modell.ts` (`agentadresser`), `direktelenker/mal.ts` (`fullLenke`) | `window.location.origin` | B | Beholdes (presiseringen 05.12): lenker til brukerne følger adressen brukeren er på, så ingen sendes til en adresse som er sperret der de er |
| `supabase/config.toml` (`site_url`) | `https://ousfar.vercel.app` | E | Med engangskoden (§7); gjelder bare det lokale miljøet (V: fila rulles ikke ut til produksjonen) |
| `.claude/skills/monografikurator`, `monografikontrollor` | `https://ousfar.vercel.app/#/kuratering/<gren>` | E/B | OUSFAR Fag (§3.5); virker på begge adressene, så det haster ikke |
| `docs/installasjon.md`, `docs/qa-testmiljo.md`, `docs/cypinfo-integrasjon.md` | Aktiv dokumentasjon | E | N1/N4 |
| Rapporter i `docs/verktøy-*-rapport-*.md`, `docs/s4-pilotplan.md` | Hva som ble testet hvor og når | B | Historikk |
| `src/__tests__/*` (8 filer) | Testdata og forventninger | E/B | Følger koden de tester |
| `peohol/far` i tester og én migrasjon | Lenker i historiske endringsloggrader | B | GitHub omdirigerer (V for far → ousfar) |
| `peohol/ousfar` i kode (`src/endringslogg/modell.ts` `REPO`, `scripts/nokkelside.ts`, `src/kuratering/endepunkt.ts`) og 34 dokumenter | Lenker til repoet | E | N4, samme dag som repoet får nytt navn; GitHub omdirigerer i mellomtiden |

### 3.3 Stabile tekniske identifikatorer (B)

Beholdes permanent. Å endre dem gir ingen synlig gevinst, men risiko for
tap av data, brutte låser eller ugyldige godkjenninger.

| Identifikator | Hvor | Hvorfor den står |
| --- | --- | --- |
| `auth.ousfar.invalid` | `supabase/functions/_delt/brukernavn.ts`, `public.intern_auth_domene()`; alle 15 kontoene (V) | Kobler brukernavn til Auth. Endring krever å skrive om e-posten til hver konto. Forsvinner naturlig med engangskode (§7) |
| `ousfar.tilgangsgrunn`, `ousfar.tilgangsaktor`, `ousfar.startport`, `ousfar.regler` | Innstillinger i transaksjoner (V: 20+ databasefunksjoner) | Delt kontrakt mellom funksjonene og tilgangsloggen |
| `hashtextextended('ousfar.tilgang' / 'ousfar.stillinger' / 'ousfar.direktemeldinger:…')` | Låser (V: 7 funksjoner) | En ny nøkkel i bare én funksjon ville gitt to låser og brutt serialiseringen |
| `far.revisjonskilde`, `far.endre_thc_laste_deler` | Eldre innstillinger | Samme |
| `ousfar-bivirkninger/1` | Importformatet (`bivirkninger.importfeil`, `supabase/maler/`) | Versjonert format |
| `ousfar-verktoy-*` (regel-ID-er), `ousfar_vurdering` (grunnlagstype) | `src/verktoy/regler/*` | Del av fingeravtrykket og godkjenningene |
| `ousfar/chatvarsel/topic/v1`, `ousfar/chatvarsler/enhet`, `…/eier` | `src/chatvarsler`, `_edge` | Domeneskiller i HMAC og lagringsnøkler for varslene |
| `ousfar-chatvarsel-apne`, `ousfar:vis`, `ousfarFra`, `ousfarNr` | Meldinger og `history.state` | Interne protokoller mellom appens deler; en gammel fane og en ny tjenestearbeider må forstå hverandre |
| `ousfar-mellomlager` (IndexedDB), `far:*`, `ousfar.oppdatering`, `ousfar.nylasting` (lokal lagring) | `src/auth/mellomlager.ts`, `src/domain/systemvalg.ts` m.fl. | Bundet til opprinnelsen uansett (§8); navnet betyr ingenting for brukeren |
| `virtual:ousfar-endringer`, `virtual:ousfar-bygg` | Byggeverktøyet | Interne modulnavn |
| `ousfar-kuratering` (MCP `serverInfo.name`) | `src/kuratering/endepunkt.ts` | En tilkoblet klient kan kjenne serveren på navnet |
| OIDC-publikummet `ousfar` | `src/server/tilgang.ts` `GITHUB_OIDC.publikum`, `src/kurateringsko/grener.ts` `OIDC_PUBLIKUM`, `audience=ousfar` i to arbeidsflyter | Egen kontrakt mellom arbeidsflytene og serveren; repoet kjennes på `repository_id` 1325012593 (V) |
| `ousfar-backup`, `ousfar-kopi-*` og de andre prefiksene i `src/drift/sikkerhetskopi/` | Backblaze-lageret og kopiene | Pauset (#615); navnebyttet rører det ikke |
| `OUSFAR_TESTBRUKER`, `OUSFAR_TESTPASSORD`, `OUSFAR_KO_ADRESSE`, `OUSFAR_ADRESSE`, `OUSFAR_POSTGRES_URL` | Hemmeligheter og miljøvariabler | Å gi nytt navn krever å legge verdiene inn på nytt; navnene er usynlige |
| Protokollteksten for avsluttet medlemskap («Du har ikke lenger et aktivt medlemskap i OUSFAR.») | Fire databasefunksjoner og `_edge/kontekst.ts`; gjenkjennes av `src/auth/tilgangsstans.ts` | Gamle faner kjenner bare denne setningen og har ingen øvre levetid; appen viser den aldri rått (§3.4) |
| `project_id = "ousfar"` | `supabase/config.toml` | Bare navnet på det lokale miljøet |
| `"name": "far"` | `package.json`, `package-lock.json` | Usynlig; endres ikke (versjonslogikken bruker fila) |
| Etikettene `ansvar:*`, `status:pauset`, kontrollen «Prosjektansvar», regelsettet | GitHub | Uendret etter #720; bare visningsnavnene i `.github/prosjektansvar.json` endres |
| Vercel-domenet `ousfar.vercel.app`, Supabase-referansen `jfzqowsmjtthpbipnxnf` | Tjenestene | §4.2 og §4.4 (prosjektet selv heter `nanomol` fra 06.12) |

### 3.4 Tekstprotokoller som krever overgang (O)

1. **Avsluttet medlemskap.** `src/auth/tilgangsstans.ts` lytter på svar med
   401/403 og stenger appen forståelig når teksten inneholder
   `AVSLUTTET_MEDLEMSKAP` («Du har ikke lenger et aktivt medlemskap i
   OUSFAR.»). Den samme teksten sendes fra fire databasefunksjoner og fra
   `_edge/kontekst.ts`. Databasen avviser fortsatt, så tilgangen er sikker;
   det som står på spill, er at brukeren ellers ser tomme sider og feil.
   Migrasjonen og den nye appen rulles ikke ut atomisk, og en fane som var
   åpen før N1, kjører den gamle koden til den lastes på nytt: at N1 er i
   produksjon, oppdaterer ikke åpne faner (`Oppdateringsmelding.tsx` lar
   gammel kode stå til brukeren oppdaterer eller et rolig øyeblikk
   oppstår). **Krav:**
   - N1 gjør gjenkjenningen uavhengig av appnavnet (gjenkjenner både den
     gamle og den nye ordlyden, eller en navnefri kjerne), og skiller
     *protokollteksten* serveren sender fra *visningsteksten* appen selv
     viser (innloggingssiden).
   - **Serveren beholder den gamle protokollteksten varig og uendret** i
     databasefunksjonene og `_edge/kontekst.ts`, også etter N5. Den samme
     databasen betjener gamle og nye klienter, og ingen målbar hendelse
     garanterer at den siste gamle fanen er lukket; å bytte teksten gir
     ingen synlig gevinst, men risiko for regresjon. Den står derfor i §3.3
     sammen med de andre stabile identifikatorene.
   - Appen viser sin egen tekst med Nanomol. Der appen viser en
     feilmelding fra serveren, oversettes protokollteksten til
     visningsteksten, så «OUSFAR» aldri vises til brukeren (N1, test).
2. **Agentmeldinger** fra kurateringsendepunktene leses av agenter, ikke av
   kode (V: ingen kode matcher dem), og kan endres fritt i N4.

### 3.5 Faglig og klinisk innhold i andre prosjekters områder

Disse endres **ikke** av Dev. De overleveres som egne Issues når N1 starter
(§6), med avhengigheten til #720 skrevet ned.

| Område | Omfang | Hvorfor ikke mekanisk | Mottaker |
| --- | --- | --- | --- |
| Verktøyenes kliniske regler (`src/verktoy/regler/*`, `k2kontroll.ts`, `kontrollgrunnlag.ts`, `tilleggsgrunnlag.ts`) | 72 kodelinjer («OUSFARs valg», «OUSFAR halverer …», «Ingen OUSFAR-regel») | Teksten inngår i regelens **fingeravtrykk** (`fingeravtrykk()` i `godkjenning.ts`); en endring gjør en klinisk godkjent regel ugodkjent til den er kontrollert og godkjent på nytt (V) | OUSFAR Verktøy (`ansvar:verktoy`): bare ved neste ordinære regelrevisjon, aldri som egen navneendring |
| Verktøyenes UI-tekster (`src/components/verktoy/*`, `src/verktoy/sperrer.ts`, `tilgjengelighet.ts`, `dekning.ts`, `flyt/*`) | Om lag 40 linjer, f.eks. «OUSFAR Verktøy», «OUSFAR beregner bare etter regler …» | Verktøyenes UI eies av Verktøy (`docs/prosjektansvar.md` §1); noen tekster står i godkjente regelmerknader | OUSFAR Verktøy |
| Faginnhold på fagsidene (`public.innholdselementer`: 12 elementer på 10 fagsider i produksjonen, hvert som publisert og utkast) Omtaler av laboratoriets egne målinger og vurderinger, og omtaler av funksjoner i plattformen (antall treff per kategori i søket, ingen gjengivelse av fagteksten) | Ordet betyr dels laboratoriet (OUS Klinisk farmakologi), dels plattformen. Faglig innhold endres bare gjennom kuratering (V) | OUSFAR Fag (`ansvar:fag`) |
| Skillene og protokollene til Kurator, Kontrollør og Vaktmester (`.claude/skills/*`, `docs/kuratorprotokoll.md`, `docs/kontrollorinstruks.md`, `docs/kuratering-prosjekt.md`) | Navn og adresser | Eies av Fag (§1 i prosjektansvaret) | OUSFAR Fag, etter at N3 har flyttet adressen |
| Personalfunksjonene | Bare kommentarer i koden (V: ingen brukerrettet forekomst i `src/personal` eller `_delt/personal`) | – | Ingen overlevering; Dev oppdaterer prosjektnavnet i felles dokumenter (N4) |

### 3.6 Historikk (B)

Beholdes slik den er, fordi den beskriver forholdene da den ble skrevet:

- endringsloggen (`src/data/endringshistorikk.ts`, `src/data/endringer/*.json`,
  47 linjer);
- migrasjonene (78 filer), inkludert kildeangivelser som «via de statiske
  fortolkningsreglene i OUSFAR» og «fortolkningskommentarene i FAR»;
- revisjonskildene i databasen (`public.objektrevisjoner.kilde`, 342 rader;
  `bivirkninger.kilder.importen`, 226 rader), innholdsendringer, tilgangslogg
  og lenker til tidligere Actions-kjøringer;
- rapporter, kontrollgrunnlag, kurateringsjournaler og planer for avsluttede
  etapper i `docs/`, også `docs/ousfar-nasjonal-p0-kartlegging.md` (filnavnet
  står, fordi andre dokumenter og Issues lenker til det);
- tabellkommentarer i databasen («Idéer til OUSFAR …»), som oppdateres bare
  når tabellen endres av andre grunner.

### 3.7 Styringsdokumenter og agentinstrukser (E, N4)

`AGENTS.md` (4), `docs/prosjektansvar.md` (23), `docs/prosjektinstrukser.md`
(50), `docs/chatgpt-pr-kontrollstandard.md` (4), `.github/prosjektansvar.json`
(prosjektnavn og beskrivelser, 8), `.claude/skills/utfor-oppgaver` («FAR»),
`scripts/legemiddeldata-vakt-oppgave.md` og den aktive planlagte oppgaven
«FEST-vakt: daglig kontroll» (§4.6). Etikettene og kontrollnavnene står;
`prosjektetiketter.yml` oppdaterer beskrivelsene i GitHub når fila endres (V).
Skjæringstidspunktet for kontrollen (`docs/prosjektansvar.md` §6, punkt 6) flyttes ikke av en endring i fila (V).

### 3.8 Tester

140 testfiler nevner `ousfar`/`OUSFAR`. De fleste er stabile identifikatorer
eller historikk og står. Tester som kontrollerer brukerrettet tekst,
adresser eller agentmeldinger (bl.a. `trafikkvakt.test.ts`,
`kurateringsko.test.ts`, `kuratorjobbrydding.test.ts`,
`cypinfo.test.ts`, `farmakologiportalen.test.ts`, `installasjon.test.ts` og
komponenttestene for sidene i §3.1) endres i samme PR som koden. N1 får én
ny test som holder brukerflaten fri for det gamle appnavnet (§6, N1).

---

## 4. Kartlegging: eksterne tjenester

Kartleggingen er gjort 05.12.2026 før N2 og beskriver tilstanden da. Det som er
endret siden, står i hvert avsnitt under «Nå».

### 4.1 Hvem kaller den gamle adressen (V)

| Kaller | Adresse | Autentisering | Følger omdirigering? |
| --- | --- | --- | --- |
| `cypinfo-synk.yml`, `farmakologiportalen-synk.yml` (Actions) | `POST /api/cypinfo`, `/api/farmakologiportalen-synk` | OIDC-token i `Authorization` | `curl` uten `-L` følger ikke; med `-L` faller hodet bort på ny vert |
| `verktoy-overvaking.yml` | `/api/kildeovervaking` | System Bot-innlogging | Samme |
| `kurateringsko.yml`, `rydd-kuratorjobbgrener.yml` | `/api/kuratering-ko` | OIDC | Samme |
| Kurateringsagentene (`npm run kurator`/`kontrollor`) | `/api/kuratering` | Agentnøkkel i `Authorization` | `fetch` stripper `Authorization` ved omdirigering til ny opprinnelse |
| MCP-koblinger (ChatGPT o.l.) | `/api/kuratering-mcp?nokkel=…` | Nøkkel i adressen | (I) Hvilke koblinger som fortsatt er satt opp, kan ikke ses fra repoet; ChatGPT-kontrolløren ble faset ut 19.10.2026 |
| Vercels egne cron-jobber (`legemiddeldata-synk`, `pubchem-synk`) | Prosjektets produksjon | `CRON_SECRET` | Uavhengig av domenet (V, `vercel.json`) |
| Supabase (Vault `chatvarsel_adresse`) | Edge-funksjonen i Supabase | Hemmelig utløser | Uavhengig av appens domene (V) |
| Claude-miljøet «🧑🏻‍🔬 FAR» | `APP_URL=https://ousfar.vercel.app` | – | Brukes av QA-vernet og agenter; står (QA velger adressen uttrykkelig, begge er betrodd fra N3) |

**Konsekvens:** `ousfar.vercel.app` beholdes som fullverdig produksjonsadresse
for `/api/*` permanent. Vercel-domenet er knyttet til prosjektet så lenge det
finnes og ikke fjernes (V 05.12 før N2: `ousfar.vercel.app` var prosjektets
eneste domene, uten omdirigering). **Nå** (V 06.12): prosjektdomenene er
`nanomol.no`, `www.nanomol.no` (308 til `nanomol.no`) og `ousfar.vercel.app`,
de to produksjonsadressene uten videresending (§9).

### 4.2 Vercel (V)

- Prosjekt `nanomol` (til 06.12.2026 `ousfar`, samme prosjekt-ID
  `prj_p60ZCJzHCdomxuOxtn5b16swup07`) i teamet «peohol's projects», region `arn1`,
  sikkerhetshoder i `vercel.json`, innloggingsveggen i `middleware.ts`.
  Domener 05.12 før N2: `ousfar.vercel.app` (produksjon) og de automatiske
  `ousfar-peohols-projects.vercel.app` og `ousfar-git-main-…`. **Nå:**
  `nanomol.no`, `www.nanomol.no` og `ousfar.vercel.app` (§4.1); de automatiske
  adressene for nye utrullinger begynner med `nanomol-`.
- Forhåndsvisningene er beskyttet med Vercel-innlogging for alt unntatt
  egne domener (`ssoProtection: all_except_custom_domains`); `nanomol.no` blir
  da offentlig tilgjengelig som produksjonsdomene, med den samme
  innloggingsveggen i appen.
- Miljøvariablene er Supabase-adressen og -nøklene og `CRON_SECRET`; ingen
  av dem inneholder appens egen adresse.
- 05.12 før N2 var `nanomol.no` ikke lagt til teamet eller prosjektet. Teamets
  andre domener bruker Vercels navnetjenere. **Nå:** lagt til og verifisert i
  N2, med Vercels navnetjenere (§4.3, §6 N2).
- `nanomol.vercel.app` svarer med et annet, urelatert prosjekt
  («Project & Formulation Manager»). Den opprinnelige tekniske beslutningen
  var å beholde prosjektnavnet `ousfar`, fordi Vercels dokumentasjon ikke sier
  uttrykkelig hva som skjer med `<gammelt navn>.vercel.app` ved omdøping.
  **Peder ba 06.12.2026 om å prøve omdøpingen. Prosjektet heter nå
  `nanomol`** (V, 06.12 05.24 norsk tid): `ousfar.vercel.app` står fortsatt
  som prosjektdomene uten videresending sammen med `nanomol.no` og
  `www.nanomol.no`; begge adressene svarer 200 med appen, og `/api/*` svarer
  som før (401/405 uten nøkkel) på begge. Bare de automatiske
  forhåndsvisningsadressene får nytt prefiks (`nanomol-git-…`). Skulle
  `ousfar.vercel.app` likevel forsvinne, legges den til igjen som
  prosjektdomene, eller prosjektet får det gamle navnet tilbake.
- Egne domener og Vercel DNS koster ingenting ekstra (V for de fire andre
  domenene i teamet).

### 4.3 Domenet og DNS (V)

- `nanomol.no` har navnetjenerne `ns1–3.gigahost.no`, A-oppføringer for
  `nanomol.no` og `www` til Gigahosts parkeringsside, og **ingen** MX-, TXT-,
  AAAA- eller CAA-oppføringer. Det er altså ingen e-post eller annen bruk som
  må tas vare på.
- (I) Agentene har ingen tilgang til Gigahost. Registraren og innehaveren
  kan ikke leses ut av DNS.
- **Anbefalt:** Peder bytter navnetjenerne til `ns1.vercel-dns.com` og
  `ns2.vercel-dns.com`, som for de andre domenene sine. Da kan agentene legge
  inn og kontrollere alle oppføringer (nettstedet, `www`, og senere e-post)
  gjennom Vercel, og alt er dokumentert ett sted. Alternativet er at Peder
  legger inn oppføringene Vercel oppgir, hos Gigahost, og gjør det på nytt for
  e-posten; det gir flere manuelle operasjoner.
- **Nå** (V 06.12): Peder byttet navnetjenerne til Vercel i N2; `nanomol.no`
  og `www.nanomol.no` er lagt til prosjektet og verifisert (§6 N2).

### 4.4 Supabase (V)

- Prosjekt `jfzqowsmjtthpbipnxnf`, **visningsnavn `far`** (`nanomol` fra N4), `eu-north-1`,
  gratisplan. Egendefinert domene for Supabase krever Pro og brukes ikke;
  `…supabase.co` beholdes.
- **Auth i produksjonen:** `site_url = http://localhost:3000` (standardverdien)
  og tom liste over tillatte omdirigeringsadresser; registrering av, passord
  med minstelengde 6, TOTP på men ingen faktorer, **ingen egen
  e-postleverandør** (SMTP er ikke satt), e-postgrense 2 i timen, kode på 8
  tegn med 1 times levetid, standardmalene på engelsk. Passordinnloggingen
  bruker ingen av adressene, så de spiller ingen rolle i dag.
- 15 kontoer, alle med `@auth.ousfar.invalid` (V, telling uten personopplysninger).
- Edge-funksjoner: `chatvarsel`, `chatvarsel-utsending`, `nytt-passord`,
  `sett-rolle`, `opprett-bruker`, `fullfor-oppsett`. Ingen av dem har en
  liste over tillatte opprinnelser (CORS styres av `withSupabase`).
- Hemmeligheter (bare navn): `CHATVARSEL_VAPID_OFFENTLIG`, `…_PRIVAT`,
  `CHATVARSEL_KONTAKT` (kontaktadressen push-tjenestene ser, i dag appens
  adresse etter `docs/chatvarsler.md`), `CHATVARSEL_UTLOSER`,
  `CHATVARSEL_EMNENOKKEL` og Supabases egne. Vault: `chatvarsel_adresse`,
  `chatvarsel_utloser`.
- Cron i databasen: `enhetsvarsler` (hvert minutt) og
  `personal-statusserier` (hver time). Ingen av dem bruker appens adresse.
- `public.pushabonnementer` har ingen kolonne for hvilken adresse
  abonnementet ble laget fra. 05.12 er det 2 abonnementer, begge på Peders
  konto, fra to push-tjenester (V, aggregert telling uten
  personopplysninger). Det trengs derfor ingen slik kolonne (§5, N3).

### 4.5 GitHub (V der ikke annet står)

- Repo `peohol/ousfar`, `repository_id` 1325012593, offentlig, `homepage`
  `https://ousfar.vercel.app`, ingen GitHub Pages.
- Regelsettet «Prosjektansvar» krever statusen «Prosjektansvar» på
  standardgrenen; det refererer ikke repoets navn.
- Arbeidsflytene refererer hemmelighetene `SUPABASE_ACCESS_TOKEN`,
  `SUPABASE_DB_PASSWORD`, `OUSFAR_TESTBRUKER`, `OUSFAR_TESTPASSORD`, `B2_*`,
  `KOPI_*` og miljøene `produksjon`, `kuratortest` og `backup`. Ingen av dem
  inneholder repoets navn. (I) Hemmeligheter, miljøer, webhooks og
  GitHub-apper kan ikke listes gjennom agentenes tilgang.
- `githubkrav` (`src/server/tilgang.ts`) bygger den forventede
  `workflow_ref` av repoet tokenet selv oppgir, og kjenner repoet på ID-en.
  Et nytt reponavn bryter derfor ikke OIDC-kontrollen. Lærdom fra
  omdøpingen far → ousfar 19.10.2026: den gang sjekket koden navnet, og alle
  OIDC-jobbene fikk 401 til PR #254 var ute.
- (I) Vercels Git-kobling og Claude-/ChatGPT-koblingene: Claude-tråder som
  bare hadde det gamle reponavnet, fikk 403 etter forrige omdøping og måtte
  legge til det nye. Det må prøves igjen etter omdøpingen (N4).

### 4.6 Agentprosjekter og planlagte jobber

- Claude-prosjektene OUSFAR Dev, Fag, Verktøy og Personal (for Peder og Max)
  og ChatGPT-prosjektene med de samme navnene. Instruksene står i
  `docs/prosjektinstrukser.md` og limes inn av systemarkitektene. (I) Agentene
  kan ikke gi nytt navn til prosjektene eller endre prosjektinnstillingene.
- Aktiv planlagt oppgave i dette prosjektet: «FEST-vakt: daglig kontroll»
  (07.07 norsk tid), med repoet og navnet i teksten. To eldre er avslått.
  Agentene kan oppdatere teksten.
- Claude-miljøet «🧑🏻‍🔬 FAR» har `APP_URL=https://ousfar.vercel.app`.

### 4.7 E-post og push

- **E-post:** Supabase sender ingen e-post i dag. Peders eksisterende
  Resend-konto (brukt for fire andre domener) har ledig kapasitet for flere
  domener og sendinger innenfor planen den alt har (V); `nanomol.no` er ikke
  lagt til der. Supabases innebygde e-post sender bare til medlemmer av
  Supabase-organisasjonen og høyst noen få i timen, og er ikke ment for
  drift ([Supabase: Auth SMTP](https://supabase.com/docs/guides/auth/auth-smtp)).
- **Push:** abonnementene er knyttet til nettleserens push-tjeneste og
  tjenestearbeideren på opprinnelsen, ikke til appens domene. VAPID-nøklene
  og kontaktadressen (`CHATVARSEL_KONTAKT`) beholdes; begge adressene er
  våre (§6 N3).
- **Backblaze:** ikke undersøkt videre; pauset og urørt (#615).

---

## 5. Det som endrer rekkefølgen i #720

**Avgrensning 05.12.2026 (systemarkitekten, gjennom kontrollen av denne
PR-en):** bare Peder har installert appen, og ingen brukere har arbeid i
gang i helgen. Målet er et raskt, samlet navne- og domenebytte i løpet av
helgen, ikke en lang overgang for en stor brukergruppe. Planen er derfor den
minste forsvarlige: ingen ventetid på 30 dager, ingen omfattende flytteside, ingen overføring av
lokal nettlesertilstand eller av bevarte utkast, og ingen egen modell for
hvilken adresse push-abonnementene kommer fra. Sikkerhetskontroller,
kliniske godkjenninger, personvern, data og drift svekkes ikke.

**Presisering 05.12.2026 (#720, går foran):** nye domener kan være sperret i
Helse Sør-Østs nett i flere uker. Begge adressene er derfor inntil videre
fullverdige innganger, uten videresending, uten tvungen ny installasjon og
uten opprydding i varslingsabonnementer (§6 N3, §8, §9).

| Funn | Følge for planen |
| --- | --- |
| Gammel adresse må tjene `/api/*` for alltid (§4.1) | Begge adressene tjener hele appen og `/api/*`; ingen videresending (presiseringen 05.12, §9) |
| Domenet må verifiseres før det betros (funn 5 i kontrollen) | Domenet (N2) går parallelt med koden (N1), men ingen innlogging, QA-innlogging eller flytting av maskinkall før N2 er verifisert uten innloggingsdata |
| Tekstprotokollen for avsluttet medlemskap (§3.4) | Serveren beholder den gamle teksten varig som intern kontrakt; N1 gjør gjenkjenningen navneuavhengig og viser den aldri rått. Ingen venting |
| Kliniske regeltekster med fingeravtrykk og tvetydig fagtekst (§3.5) | Overlevering til Verktøy og Fag; navnebyttet venter ikke på dem |
| Vercel-prosjektet omdøpes ikke (§4.2) | Utgår; omdøpt likevel 06.12 etter Peders ønske, gammel adresse står |
| To push-abonnementer i produksjonen, begge Peders (V, aggregat 05.12) | Ingen opprydding: abonnementene virker videre på adressen de ble laget fra. Flytter Peder en enhet, slår han av varsler i den gamle appen på den enheten først, så han ikke får dobbeltvarsler |
| Ingen PWA-flytting mellom ulike domener (§8) | Installerte apper på den gamle adressen står urørt; ingen tvungen ny installasjon |
| Interne navn (repo, Supabase, prosjekter) er kosmetiske | Egen oppfølging etter helgen (N4); byttet venter ikke på dem |
| Engangskode venter på avsenderdomenet (§7) | Ingen forutsetning for byttet; egen oppgave |

---

## 6. Gjennomføringsplan

Hvert steg er én PR (eller en avgrenset driftsoperasjon) til ordinær
ChatGPT-kontroll med `Refs #720`, bortsett fra det siste, som har
`Closes #720`. Kodeendringer følger AGENTS.md (`npm test`, `npm run build`,
én føring i endringsloggen). Ordinære migrasjoner rulles ut av Actions.
Produksjonsprøving er avgrenset etter `docs/qa-testmiljo.md`.

```
N1 (kode og nytt navn) ─────────────┐
                                    ├──► N3 (byttet, helgen) ──► N4 (interne navn, etter helgen) ──► N5
N2 (domenet, Peder + agent) ────────┘
Overleveringer til Verktøy og Fag: uavhengige, blokkerer ikke
```

N1 og N2 kan forberedes i hver sin tråd samtidig. N3 er det eneste steget
som må skje i en bestemt rekkefølge, og det tar under en time.

### N1 – Kode og nytt navn (én PR, ingen ny adresse ennå)

**Avhengighet:** ingen. Virker på `ousfar.vercel.app` alene.

**Gjennomført 05.12.2026** (PR til kontroll, `Refs #720`): identiteten står i
`supabase/functions/_delt/identitet.ts` (`APPNAVN`, `ORDMERKE`, `BESKRIVELSE`,
`PRODUKSJONSADRESSER`, `KANONISK_ADRESSE`, `fanetittel`), lest som
`@delt/identitet`; fanetitlene går gjennom `useFanetittel`. Avslaget om
avsluttet medlemskap kjennes igjen uavhengig av navnet
(`erAvsluttetMedlemskap`), og hvert slikt avslag klienten henter, gis videre
med visningsteksten (`lesTilgangFra` i `src/auth/tilgangsstans.ts`).
Migrasjonen `20261205182346_nanomol_meldinger.sql` bytter tekstene i tre
databasefunksjoner fra deres egen definisjon. `src/__tests__/identitet.test.ts`
holder de statiske filene, brukerflaten og databasen i takt, med unntakene
listet. Overleveringene er #722 (Verktøy) og #723 (Fag).

1. Én felles kilde for identiteten, f.eks. `src/identitet.ts` (og en speilet
   konstant i `supabase/functions/_delt/` der serveren trenger den):
   appnavnet, ordmerket, den kanoniske adressen og de to kjente
   produksjonsadressene. Den kanoniske adressen er fortsatt
   `https://ousfar.vercel.app` til N3.
2. Alle brukerrettede forekomster i §3.1 som eies av Dev, gjennom den felles
   kilden: manifest (`name`, `short_name` «Nanomol», beskrivelse),
   `index.html`, sidetitler (én hjelper), ordmerket `nanomol` på
   innloggingssiden, varseltittelen i `chatvarsler.js` og
   `_delt/enhetsvarsel.ts`, meldinger, `middleware.ts`, `README.md` og aktiv
   brukerdokumentasjon. Eksisterende stil beholdes; ingen ny designoppgave.
3. Migrasjon som erstatter meldingene i databasefunksjonene i §3.1
   (`create or replace` med uendret logikk), **unntatt protokollteksten for
   avsluttet medlemskap**, som står varig (§3.4); test som sammenligner med
   `_delt/profil.ts`. Edge-funksjonene rulles ut automatisk.
4. `tilgangsstans.ts` gjenkjenner avsluttet medlemskap uavhengig av
   appnavnet; protokollteksten skilles fra visningsteksten, og der appen
   viser en feilmelding fra serveren, vises visningsteksten (test).
5. `malFraLenke` godtar lenker fra de to kjente produksjonsadressene og den
   aktuelle opprinnelsen, så gamle direktelenker i chat og diskusjoner
   gjenkjennes etter byttet.
6. **QA-vernet: støtte, ikke aktivering.** `PRODUKSJONSVERTER` forblir
   `['ousfar.vercel.app']`; koden og avvisningstestene (port, brukerinfo,
   falske suffikser, `www`) prøves også for `nanomol.no`. Den eksakte
   opprinnelseskontrollen ved innloggingen og `PRODUKSJONSGRENSER` er
   uendret.
7. En test som holder brukerflaten fri for «OUSFAR», med de bevisste
   unntakene listet (protokollteksten, verktøyenes tekster, historikk).
8. Én føring i endringsloggen (MINOR, «OUSFAR heter nå Nanomol»).
9. **Overleveringer**, opprettet samtidig: **OUSFAR Verktøy**
   (`ansvar:verktoy`): UI-tekstene i §3.5, regeltekstene bare ved neste
   ordinære regelrevisjon; **OUSFAR Fag** (`ansvar:fag`): de 12 fagelementene
   og navn og adresse i skillene og protokollene etter N3.

**Akseptkriterier:** alle tester grønne; appen heter Nanomol på den gamle
adressen; brukere med avsluttet medlemskap får fortsatt den forståelige
stengingen, også fra en eldre fane (test med den gamle teksten).
**Risiko:** lav. **Tilbakerulling:** revert-PR; migrasjonen kan følges av en
ny som setter tekstene tilbake.

### N2 – Domenet (drift, parallelt med N1)

1. **Peder** bytter navnetjenere hos Gigahost (§10, punkt 1). Før det legger
   agenten `nanomol.no` til teamet i Vercel og henter de nøyaktige kravene
   til verifisering.
2. Agenten legger `nanomol.no` til prosjektet `ousfar` som
   produksjonsdomene uten omdirigering, og `www.nanomol.no` med omdirigering
   (308) til `nanomol.no`. Vercel utsteder sertifikatene.
3. **Verifisering uten innloggingsdata:** domenet er verifisert og knyttet
   til prosjektet `ousfar` (Vercel API); sertifikatet gjelder `nanomol.no`;
   verten tjener den samme produksjonsutrullingen som `ousfar.vercel.app`
   (samme utrullings-ID og byggemerke); de samme sikkerhetshodene; veggen
   gir 401 på `/assets/*` uten økt; `/api/*` avviser kall uten gyldig token.

Supabase Auths adressefelt (`site_url`, tillatte omdirigeringer) brukes ikke
av passordinnloggingen og endres først med engangskoden (§7).

**Akseptkriterier:** alle punktene i 3 bestått og skrevet i #720.
**Risiko:** feil i DNS gir bare at den nye adressen ikke svarer; den gamle
berøres ikke. **Tilbakerulling:** fjern domenet fra prosjektet, eller sett
navnetjenerne tilbake hos Gigahost.

### N3 – Begge adressene som fulle innganger (én PR)

**Avhengighet:** N1 i produksjon og N2 verifisert. **Erstatter** den første
N3-planen (videresending, avslåtte varsler, sletting av abonnementer og ny
installasjon), etter presiseringen i #720 05.12.2026: nye domener kan være
sperret i Helse Sør-Østs nett i flere uker, og N3 venter ikke på at
`nanomol.no` blir tilgjengelig fra OUS-PC-ene.

1. **Begge adressene er fulle innganger** (§9): samme utrulling, database,
   innlogging og tilgangsregler, og ingen videresending mellom dem. Det er
   slik Vercel allerede tjener prosjektets domener (V, N2); N3 legger ikke
   til noen ny mekanisme, bare en test som holder `vercel.json` og kanten
   (`middleware.ts`) fri for videresending
   (`src/__tests__/identitet.test.ts`, «begge adressene»).
2. **Lenker til brukerne følger adressen brukeren er på**
   (`window.location.origin`): «Kopier lenke», direktelenkene i chat og
   diskusjoner (`src/direktelenker/mal.ts`) og agentadressene i
   kurateringsvisningen. Innlimte lenker fra begge adressene gjenkjennes
   (N1). Varslene åpner appen på adressen tjenestearbeideren ble registrert
   fra (`self.registration.scope` i `public/chatvarsler.js`), så et varsel
   aldri sender brukeren til den andre adressen. Testen over sikrer at
   `KANONISK_ADRESSE` bare brukes av agentklienten.
3. **Den kanoniske adressen** (`KANONISK_ADRESSE` i
   `supabase/functions/_delt/identitet.ts`) blir `https://nanomol.no`. Den
   brukes bare til maskinkall og generell omtale.
4. **Maskinkallene flyttes til `nanomol.no`:** `ADRESSE` i
   `cypinfo-synk.yml`, `farmakologiportalen-synk.yml` og
   `verktoy-overvaking.yml`, `OUSFAR_KO_ADRESSE` i `kurateringsko.yml` og
   `rydd-kuratorjobbgrener.yml`, og `STANDARDADRESSE` i agentklienten (via
   `KANONISK_ADRESSE`). De kjører hos GitHub og i Claudes sky, ikke i
   sykehusets nett. Variabelnavn og OIDC-publikum står, og `OUSFAR_ADRESSE`
   overstyrer fortsatt. Den gamle adressen svarer på `/api/*` som før, så et
   kall som ikke er flyttet (MCP-koblinger, eldre agentinstrukser), virker.
5. **QA-vernet godtar begge** (`PRODUKSJONSVERTER`, avledet av
   `PRODUKSJONSADRESSER`), med de samme kravene: HTTPS, ingen port eller
   brukerinfo, og ingen forhåndsvisninger.
6. **Ingen endring i varsler og installasjoner:** eksisterende apper og
   push-abonnementer på `ousfar.vercel.app` fortsetter å virke. Ingen
   utlogging, avinstallering eller sletting av abonnementer. Peder velger selv
   når og på hvilke enheter han flytter; flytter han en enhet, slår han av
   varsler i den gamle appen på den først, så han ikke får dobbeltvarsler.
   VAPID-nøklene og `CHATVARSEL_KONTAKT` står (begge adressene er våre).
7. **Uendret:** Supabase Auths adressefelt (brukes ikke av
   passordinnloggingen, §7), `APP_URL` i Claude-miljøet (QA velger adressen
   uttrykkelig), Vercel-prosjektnavnet (omdøpt først 06.12, under N4) og alle
   tekniske identifikatorer.
8. Én føring i endringsloggen som forteller brukerne om begge adressene og
   hvorfor den gamle står.

**Kontroll av begge adressene** (`src/__tests__/qa/adressekontroll.ts`, én
kort kjøring per adresse med `QA_PRODUKSJON=ja`, `docs/qa-testmiljo.md`):
A1 innlogging og forside, A2 direktelenke (`#/grupper`) i en ny side uten
videresending, A3 manifest og tjenestearbeider på samme adresse, A4
`/api/kuratering-ko` avviser uten token og svarer med økten. I tillegg uten
innloggingsdata: `/`, manifestet og tjenestearbeideren svarer 200 med samme
innhold på begge, og `/api/*` avviser uten token. Etter sammenslåingen: én
manuell kjøring av hver flyttet arbeidsflyt mot `nanomol.no`.

**Akseptkriterier:** A1–A4 bestått på begge adressene; ingen videresending;
de flyttede maskinkallene grønne; antallet push-abonnementer uendret av N3.
**Risiko:** lav. Appens oppførsel for brukerne endres ikke; bare
maskinkallene får ny adresse, og den gamle svarer fortsatt.
**Tilbakerulling:** revert-PR (maskinkallene går tilbake til
`ousfar.vercel.app`).

**Gjennomført 05.12.2026** (PR til kontroll, `Refs #720`). Kontrollen før
sammenslåingen: A1–A4 bestått på `https://ousfar.vercel.app` og
`https://nanomol.no` (3 forløp og under 100 databasekall per adresse, 0
svar med 5xx); uten innloggingsdata svarte `/`, manifestet og
tjenestearbeideren 200 uten videresending på begge, og tjenestearbeideren
er byte for byte lik. 1 push-abonnement stod i produksjonen før N3
(aggregat, uten personopplysninger), og N3 rører det ikke.

### N4 – Interne navn og agentprosjekter (etter helgen, blokkerer ikke)

1. **Repoet:** `peohol/ousfar` får navnet `peohol/nanomol` (agenten prøver
   gjennom GitHubs API; ellers Peder, §10). Samme dag: PR med lenkene i
   §3.2 og §3.7, `homepage` til `https://nanomol.no`, `User-Agent` i
   synkroniseringene, og teksten i den planlagte oppgaven «FEST-vakt».
   Kontroller: et push gir en Vercel-utrulling; en PR får «Prosjektansvar»;
   en manuell OIDC-kjøring (Farmakologiportalen) lykkes; en Claude-tråd når
   repoet; den gamle repoadressen omdirigerer. Ingen nytt repo får hete
   `peohol/ousfar`, så omdirigeringen står.
2. **Supabase:** visningsnavnet `far` blir `nanomol` (agenten gjennom
   Management API om det tillates, ellers Peder). Referansen, databasen,
   nøklene og adressen er uendret.
3. **Prosjektnavnene:** «Nanomol Dev/Fag/Verktøy/Personal» i
   `.github/prosjektansvar.json`, `docs/prosjektansvar.md`,
   `docs/prosjektinstrukser.md`, `AGENTS.md`, `funksjoner.beskrivelse`
   (migrasjon), `Redaktorer.tsx`, agentmeldingene og databasetekstene som
   nevner «OUSFAR Fag». Etikettene, kontrollnavnet og assignees står.
   **Peder og Max** gir nytt navn til prosjektene i Claude og ChatGPT og
   limer inn instruksene (§10).
4. Øvrig aktiv dokumentasjon (`docs/qa-testmiljo.md`,
   `docs/cypinfo-integrasjon.md` m.fl.).

**Akseptkriterier:** GitHub-koblingene virker under det nye navnet; alle
planlagte jobber grønne. **Risiko:** en kobling som følger reponavnet, som
brøt ved forrige omdøping. **Tilbakerulling:** repoet kan få det gamle
navnet igjen; Supabase-navnet er bare et visningsnavn.

**Gjennomført 05.12.2026** (PR til kontroll, `Refs #720`), i denne
rekkefølgen, så omdøpingen ikke avbryter arbeid eller tilgang:

1. **Før omdøpingen:** ingen andre agenter arbeidet i repoet (bare
   navnebyttets egne grener var aktive siste døgn; de to åpne PR-ene, #697 og
   den pausede #654, berøres ikke av et nytt navn). N3 var etterkontrollert
   (alle fem arbeidsflytene og agentkallene mot `nanomol.no`, rapport i #720).
2. **Supabase:** visningsnavnet `far` er byttet til `nanomol` gjennom
   Management API (`PATCH /v1/projects/{ref}`). Referansen
   `jfzqowsmjtthpbipnxnf`, databasen, nøklene og adressen er uendret, og
   prosjektet svarer som før.
3. **Kode og tekst (denne PR-en):**
   - repoet og synkroniseringenes `User-Agent` står ett sted,
     `REPO`, `REPO_ADRESSE` og `DATASYNK_BRUKERAGENT` i
     `supabase/functions/_delt/identitet.ts`; CYPinfo, Farmakologiportalen,
     PubChem, endringsloggens lenker og kurateringsendepunktets henvisning
     til protokollen bruker dem;
   - agentmeldingene i kurateringsverktøyene (`src/kuratering`,
     `src/kurateringsko`, `src/kuratorjobb`, `src/kuratorprotokoll`) og
     stegnavn og feilmeldinger i to arbeidsflyter sier Nanomol;
   - prosjektnavnene Nanomol Dev, Fag, Verktøy og Personal i
     `.github/prosjektansvar.json` (etikettbeskrivelsene oppdateres av
     `prosjektetiketter.yml` etter sammenslåingen), `AGENTS.md`,
     `docs/prosjektansvar.md`, `docs/prosjektinstrukser.md`,
     `docs/chatgpt-pr-kontrollstandard.md`, `docs/personal.md` (bare
     prosjektnavnene, som kontrollen krever), de aktive Dev-dokumentene,
     «Redaktører» (`${APPNAVN} Fag`) og databasen (migrasjonen
     `…_nanomol_prosjektnavn.sql`: meldingen om nasjonalt redaktøransvar og
     beskrivelsen av personalfunksjonene);
   - `src/__tests__/identitet.test.ts` har ikke lenger unntak for
     kurateringsverktøyene, «Redaktører» og synkroniseringene, og krever
     at databasen bare har det gamle navnet i protokollteksten (§3.4).
4. **Repoet:** `peohol/ousfar` får navnet `peohol/nanomol`, med nettstedet
   (`homepage`) `https://nanomol.no`, etter at PR-en er åpnet. Agentenes
   GitHub-tilgang tillater ikke å endre repoinnstillinger (V: `PATCH
   /repos/peohol/ousfar` avvist 05.12), så Peder gjør det i GitHub (§10,
   punkt 3). Innholdet i PR-en virker både før og etter omdøpingen, siden
   GitHub sender det gamle navnet videre. Kontrollene etterpå (push gir
   Vercel-utrulling, «Prosjektansvar» på en PR, en manuell OIDC-kjøring,
   omdirigering fra det gamle navnet, agentenes tilgang) føres i #720.
   Peder ga repoet navnet `peohol/nanomol` og nettstedet `https://nanomol.no`
   05.12.2026 kl. 22.29 (norsk tid). Kontrollert etterpå: repo-ID-en er
   uendret (1325012593); `github.com/peohol/ousfar` sender videre med 301, og
   Git virker på det gamle navnet; en manuell kjøring av Farmakologiportalen
   (OIDC, `uendret`) og Kurateringskøen (OIDC, «køen er uendret») er grønne
   under det nye navnet; agentene når repoet under det nye navnet, og det er
   lagt til i prosjektet Nanomol Dev. Push og «Prosjektansvar» på PR-en
   under det nye navnet: se #720.
5. **Den planlagte oppgaven** «FEST-vakt: daglig kontroll»:
   `scripts/legemiddeldata-vakt-oppgave.md` nevner Nanomol og det nye repoet.
   Den lagrede oppgaven har fortsatt den gamle teksten («OUSFAR (repo
   peohol/ousfar)»): en oppgave som starter en ny tråd ved hver kjøring, kan
   ikke endres, bare slettes og lages på nytt (V, forsøkt 06.12). Det er
   ufarlig, fordi GitHub sender det gamle reponavnet videre, og teksten
   byttes neste gang oppgaven lages på nytt av andre grunner (§15).
6. **Vercel-prosjektet** fikk navnet `nanomol` 06.12.2026 etter Peders ønske
   (agenten gjennom Vercels API). Prosjekt-ID, domener, Git-koblingen og
   miljøvariablene er uendret; `ousfar.vercel.app` og `nanomol.no` er begge
   kontrollert etterpå (§4.2). Ingenting i repoet avhenger av prosjektnavnet.

**Bevisst uendret:** etikettene, kontrollnavnet «Prosjektansvar»,
assignees, OIDC-publikummet `ousfar`, hemmelighets- og variabelnavnene
(`OUSFAR_*`), Vercel-domenet `ousfar.vercel.app`, lenker til
Issues, PR-er og Actions-kjøringer i eldre dokumenter og migrasjoner (GitHub
sender dem videre), sikkerhetskopiens nøkkelside (`scripts/nokkelside.ts`,
pauset, #615) og kommentarer i koden. Dokumentene og skillene til Fag og
Verktøy (bl.a. `docs/verktøy-*.md`, `docs/kuratering-prosjekt.md`,
`docs/kurateringsko-instruks.md`, `.claude/skills/*`) endres av eierne
(#722, #723); gamle repolenker der virker fordi GitHub sender dem videre.

### N5 – Sluttkontroll (`Closes #720`)

**Avhengighet:** N3 og N4. Protokollteksten for avsluttet medlemskap endres
ikke (§3.4). En rapport i dette dokumentet (nytt avsnitt) med:

- innlogging og veggen, brukere og fagmiljøer, installasjon og oppdatering,
  lokal lagring, push, direktelenker, kliniske verktøy med uendret output
  (de eksisterende kliniske testene), kurator og kontrollør, alle
  synkroniseringer, Actions og PR-kontrollen, de planlagte jobbene og at
  sikkerhetskopiens kode og formater er uendret (uten å aktivere den);
- at ingen aktiv Dev-flate viser det gamle navnet, og status for
  overleveringene til Verktøy og Fag;
- listen over bevisst beholdte navn (§3.3, §3.6);
- at det ikke er kommet nye løpende kostnader;
- at begge produksjonsadressene, `nanomol.no` og `ousfar.vercel.app`, etter
  den første nye produksjonsutrullingen under prosjektnavnet `nanomol` fortsatt
  er prosjektdomener uten videresending, peker til den samme utrullingen og
  har innloggingsveggen (utrullingen som var i produksjon ved omdøpingen
  06.12, `44aa3b2`, ble laget før den). Dette er etterkontroll; ingen
  ukontrollert PR rulles ut for å få det prøvd.

**Gjennomført 06.12.2026:** rapporten står i §15.

---

## 7. Samordning med innlogging med engangskode på e-post

Innlogging med en kode på e-post for alle (tiltak 7e i
`docs/s4-pilotplan.md`) ble valgt 15.11.2026 og ventet på at avsenderdomenet
var avklart. **Status 06.12.2026:** Peder har bestilt den som en egen
oppgave ([#731](https://github.com/peohol/nanomol/issues/731)); gjennomføringen
står i [innlogging.md](innlogging.md). Den er ikke en del av navnebyttet og
gjennomføres ikke her. Det navnebyttet avgjør, er rekkefølgen:

- **Ingen forutsetning:** byttet (N3) går med passordinnloggingen som i
  dag, på begge adressene (§9). Med så få brukere er en ny innlogging
  senere, når engangskoden kommer, ingen vesentlig ulempe.
- **Det engangskoden trenger, og som ikke er en del av navnebyttet:**
  1. en ekte e-postadresse per konto (i dag har alle 15 bare den interne
     adressen), lagt inn og bekreftet uten å endre bruker-ID-en eller
     medlemskapene;
  2. avsender på `nanomol.no` gjennom en eksisterende e-posttjeneste
     (Peders Resend-konto har plass, uten nye kostnader), med SPF, DKIM og
     DMARC i DNS (enkelt når navnetjenerne er hos Vercel, N2);
  3. egendefinert SMTP i Supabase Auth, norske maler med **bare koden**
     (ingen lenke, så Supabase-adressen og omdirigeringene ikke spiller
     inn), og en avveining av databehandleren under oppfølgingsplanen for
     personvern (#671);
  4. at koblingen brukernavn ↔ Auth (`auth.ousfar.invalid`) fases ut, og
     tester for hver privilegert inngang.
- **Skillet:** navne-PR-ene endrer ikke innloggingen, og
  engangskode-PR-ene endrer ikke navnet. De testes hver for seg. Samme
  bruker-ID og medlemskap bevares i begge.

**Anbefaling:** navnebyttet gjennomføres i helgen uten engangskoden.
Engangskoden gjenopptas bare etter en uttrykkelig bestilling (gitt 06.12.2026,
#731); Supabase Auths adressefelt (`site_url`, tillatte omdirigeringer)
settes til `nanomol.no` i den oppgaven.

---

## 8. Installerte apper, økter, lokal lagring og push

- **Installerte apper (PWA):** identiteten (`id`, `start_url`, `scope`) er
  knyttet til opprinnelsen. Chromes flytting av installerte apper krever at
  begge adressene har samme registrerbare domene
  ([Chrome: Migrating the origin of an installed web app](https://developer.chrome.com/docs/modern-web-guidance/guides/pwa/migrate-web-app-origin));
  `vercel.app` står på listen over offentlige suffikser, så
  `ousfar.vercel.app` og `nanomol.no` er ulike nettsteder (V). En installert
  app hører derfor til adressen den ble installert fra, og fortsetter å virke
  der; ingen må installere på nytt. Den som vil, kan installere fra den andre
  adressen i tillegg.
- **Økten** ligger i en informasjonskapsel for verten
  (`sb-<ref>-auth-token`, lest av `middleware.ts`) og i nettleserens lager.
  Den følger ikke med til den andre adressen og overføres ikke; den som tar
  i bruk `nanomol.no`, logger inn der. Ingen automatisk utlogging, verken
  lokalt eller globalt.
- **Lokal lagring:** tema, «Reduser bevegelse», måleenhet og THC-visning
  lagres også på kontoen og følger med (V, `konto:` i
  `src/domain/systemvalg.ts`, `src/enheter/Maleenhet.tsx`,
  `src/domain/thcPlot.ts`). Visningen av hurtigtaster (`far:hurtigtaster`) og
  de sist brukte spesialtegnene (`far:spesialtegn.*`) settes på nytt; de
  overføres ikke. Mellomlageret (`ousfar-mellomlager`) bygges opp igjen.
  Bevarte utkast fra en oppdatering (`useBevart`) overføres ikke.
- **Push:** abonnementet hører til enheten og adressen det ble slått på fra,
  og varselet åpner appen på den samme adressen (`self.registration.scope`).
  Eksisterende abonnementer står urørt. Den som flytter en enhet til den
  andre adressen, slår av varsler i den gamle appen på enheten før de slås
  på i den nye; ellers kommer hvert varsel to ganger. Ingen opprydding fra
  serveren.

---

## 9. Begge adressene

**Presisering 05.12.2026 (#720, bindende):** Helse Sør-Østs
sikkerhetssystemer sperrer erfaringsmessig nye domener i flere uker. Inntil
videre er derfor begge adressene fullverdige innganger til den samme appen:

| Adresse | Sider | `/api/*` | Brukes til |
| --- | --- | --- | --- |
| `https://nanomol.no` | Hele appen | Ja | Primær adresse i generell omtale; maskinkallene (fra N3) |
| `https://ousfar.vercel.app` | Hele appen | Ja, permanent | Den adressen som virker på OUS-PC-ene til `nanomol.no` er åpnet der; eksisterende installasjoner og varsler |

- Samme produksjonsutrulling, database, innlogging og tilgangsregler.
  Økten, installasjonen og varslene hører til adressen de ble laget på.
- Ingen videresending eller automatisk navigasjon mellom adressene, heller
  ikke fra en installert app. Testen «begge adressene» i
  `src/__tests__/identitet.test.ts` holder `vercel.json` og kanten fri for
  det.
- Lenker appen lager til brukerne, følger adressen brukeren er på.
- Ingen ekstra Vercel-adresser og ingen forsøk på å omgå sykehusets filtre.
- Prosjektet, domenet og `/api/*` på `ousfar.vercel.app` fjernes aldri.
- En senere videresending er en egen, uttrykkelig beslutning fra Peder,
  etter praktisk bekreftelse fra OUS-PC-ene. Det er ingen tidsfrist.

---

## 10. Det Peder må gjøre selv

Alt annet gjør agentene. Peder får en kort oppskrift i tråden når det er
hans tur.

| Nr. | Hva | Når | Omtrent |
| --- | --- | --- | --- |
| 1 | Logge inn hos Gigahost og bytte navnetjenerne for `nanomol.no` til `ns1.vercel-dns.com` og `ns2.vercel-dns.com` | N2 | 5 min |
| 2 | Valgfritt, når han selv vil flytte en enhet til `nanomol.no`: slå av varsler i den gamle appen på enheten, installere fra `nanomol.no`, logge inn og slå på varsler der | Når han vil | 5 min per enhet |
| 3 | Gi repoet nytt navn i GitHub (Settings → General → Repository name: `nanomol`) og sette nettstedet til `https://nanomol.no` (tannhjulet ved «About»). Agentene har ikke lov til å endre repoinnstillinger. Supabase-navnet gjorde agentene selv 05.12 | N4 | 5 min |
| 4 | Gi nytt navn til de fire Claude-prosjektene og de fire ChatGPT-prosjektene og lime inn instruksene fra `docs/prosjektinstrukser.md`; sjekke at repoet er valgt i prosjektinnstillingene. Max gjør det samme for sine | N4 | 20 min |

## 11. Avgjørelser for Peder

Ingen avgjørelse trengs for å gjennomføre byttet. Engangskoden er en egen
oppgave, bestilt av Peder 06.12.2026 (#731, §7). En eventuell senere
videresending fra den gamle adressen er Peders egen beslutning, først når
`nanomol.no` er bekreftet tilgjengelig fra OUS-PC-ene (§9). Tekniske valg tar
agentene.

---

## 12. Verifisert og ikke verifisert

**Verifisert (V):** alle forekomster i repoet (§2–3); databasens
tekstkolonner og funksjoner i skjemaene som er søkt; Vercel-prosjektet,
domenene og miljøvariablenes navn; at `nanomol.vercel.app` er tatt; DNS for
`nanomol.no`; Supabase-prosjektet, Auth-innstillingene, Edge-funksjonene,
hemmelighetenes navn, cron og antall kontoer og abonnementer; GitHub-repoets
ID, regelsett og arbeidsflyter; Resend-kontoens domener og kapasitet; de
planlagte oppgavene og Claude-miljøet; Chromes krav for PWA-flytting.

**Ikke verifisert (I), avgjøres i steget:**

| Forhold | Hvorfor ikke | Avgjøres i |
| --- | --- | --- |
| Registrar og innehaver hos Gigahost | Ingen tilgang | N2 (Peder) |
| GitHub-hemmeligheter, -miljøer, webhooks, apper | Ikke tillatt gjennom agentenes tilgang | N4, punkt 1 |
| Om Vercels Git-kobling, Claude-prosjektenes repo-innstilling og ChatGPTs GitHub-kobling følger et nytt reponavn | Kan bare prøves ved omdøpingen | N4, punkt 1 |
| Om agentene kan gi nytt navn til repoet og Supabase-prosjektet, og endre Claude-miljøet | Krever skrivende kall | N4 (navnene); miljøet trenger ingen endring (§6 N3) |
| Hvilke MCP-koblinger som peker til `…/api/kuratering-mcp` | Konfigurert utenfor repoet | Ufarlig: `/api/*` på den gamle adressen står |
| Innholdet i skjemaet `kuratering` og datakildeskjemaene | Ikke søkt (diskbelastning) | Fag/kilde: importerte kildedata og fagtekst i arbeid, ikke appnavn i flaten |
| Hva Vercel gjør med `<navn>.vercel.app` ved omdøping | Ikke dokumentert | Prøvd 06.12 (§4.2): domenet sto rett etter omdøpingen, og også etter den første nye produksjonsutrullingen under navnet `nanomol` (V, §15) |
| Installasjon og push på iOS | Ingen enhet i skyen | Ingen iOS-bruker i dag; prøves når en trenger det |

---

## 13. Risiko og tilbakerulling samlet

| Endring | Kan rulles tilbake med PR? | Tilbakerulling | Krever Peders ja |
| --- | --- | --- | --- |
| Kode (N1, N3, N4) | Ja | Revert-PR | Nei (ordinær kontroll) |
| Migrasjoner (tekster, prosjektnavn) | Ja, med ny migrasjon | `create or replace` med uendret logikk | Nei (ordinær kontroll) |
| Navnetjenere og DNS | Nei | Sette tilbake hos Gigahost; den gamle adressen berøres aldri | Peder gjør det selv |
| Domenet i Vercel | Nei | Fjerne domenet fra prosjektet | – |
| Supabase Auth-adresser | Nei | Sette tilbake de leste verdiene | – (påvirker ikke passordinnlogging) |
| Reponavn | Nei | Gi det gamle navnet igjen | Nei, vedtatt i #720; tidspunktet avtales (N4) |
| Vercel-prosjektnavnet (`ousfar` → `nanomol`, 06.12) | Nei | Gi prosjektet navnet `ousfar` igjen, eller legge `ousfar.vercel.app` til igjen som prosjektdomene om den skulle forsvinne | Nei, Peder ba om det 06.12 |
| Prosjektnavn i Claude/ChatGPT | Nei | Gi det gamle navnet igjen | Peder gjør det selv |
| Maskinkallene til `nanomol.no` (N3) | Ja | Revert-PR; den gamle adressen svarer på `/api/*` hele tiden | Nei |
| En eventuell senere videresending fra den gamle adressen | Ja | Revert-PR | Ja, egen beslutning (§9) |
| Engangskode | – | Egen plan | Ja (egen bestilling) |

Ingen av stegene sletter data, svekker tilgangskontroller eller gir nedetid
på den gamle adressen. Skulle et steg vise noe annet enn planen sier, stopper
det og meldes i #720 før det fortsetter.

## 14. Kostnader

Ingen nye løpende kostnader (V): domenet er kjøpt; egne domener og DNS i
Vercel er inkludert; Supabase-prosjektet, -planen og adressen er uendret; en
eventuell e-postavsender bruker Peders eksisterende Resend-konto innenfor
planen den har; GitHub-omdøping er gratis. Ingen nye repoer, databaser,
prosjekter eller koordinatorer.

---

## 15. Sluttkontroll (N5), 06.12.2026

Kontrollert 06.12.2026 kl. 06.30–06.45 (norsk tid) på `main` `d41396b`, uten
å endre noe i produksjonen. Siden kartleggingen (`89f0021`) er bare de fem
PR-ene i navnebyttet slått sammen (#721, #724, #725, #726, #727). Alt under er
(V) med mindre annet står.

**Resultat: navnebyttet er fullført.** Appen heter Nanomol overalt der Dev
eier teksten, begge adressene er fulle innganger, og ingen data, tilganger,
kliniske regler eller jobber er endret av byttet. Det som gjenstår, er
tekstene Verktøy og Fag eier (overlevert i #722 og #723) og systemarkitektenes
eget etterarbeid med prosjektene i Claude og ChatGPT (15.3); ingen av delene
hindrer byttet. Ikke prøvd etter byttet: innlogging på nytt (A1) og en faktisk
levering av et push-varsel (15.1). Én gammel feil uten sammenheng med byttet
ble funnet underveis og er meldt som #730.

### 15.1 Kontrollpunktene

| Punkt | Hva som er kontrollert | Resultat |
| --- | --- | --- |
| Begge adressene | `nanomol.no` og `ousfar.vercel.app`: `/` 200 uten videresending, samme side og tjenestearbeider (byte for byte), `www.nanomol.no` 308 til `nanomol.no`. Alle tre er prosjektdomener og peker til den samme produksjonsutrullingen, også den første som ble laget under prosjektnavnet `nanomol` (#727, kommentar i #720) | OK |
| Innloggingsveggen | Den kliniske pakken (`/assets/klinisk-*.js`) 401 uten økt, den åpne pakken 200, på begge adressene | OK |
| Innlogging | Supabase Auth er uendret (egenregistrering stengt, ingen e-postleverandør, adressefeltene settes i oppgaven om engangskode, som Peder bestilte 06.12, #731). Innlogging med passord er prøvd på begge adressene i N3 (A1). To kontoer har logget inn etter N1, sist 06.12 kl. 01.16. A1 er ikke kjørt på nytt nå: testkontoens innloggingsdata finnes ikke i dette miljøet, og ingen innloggingskode er endret etter N3 | OK |
| Brukere og fagmiljøer | 15 kontoer (alle med den interne adressen, ingen utestengt), 15 profiler, 3 fagmiljøer, 18 medlemskap, 5 gruppemedlemskap. Ingen av de to migrasjonene i byttet rører disse tabellene; de endrer bare tekst i databasefunksjoner og `public.funksjoner.beskrivelse` | Uendret |
| Installasjon og oppdatering | Manifestet sier Nanomol, med `id` og `start_url` `./` på begge adressene, så installasjoner hører til adressen de ble laget på (§8). Fanetittelen er «Nanomol» | OK |
| Lokal lagring | Ingen lagringsnøkkel (`localStorage`, IndexedDB, `ousfar-mellomlager`, `far:*`) er endret i `89f0021..d41396b` | Uendret |
| Push | 1 abonnement i produksjonen, det samme som i N3, urørt. Varseltittelen er Nanomol; den interne taggen `ousfar` står; tjenestearbeideren for varslene er lik på begge adressene, og A3 (manifest og tjenestearbeider) er prøvd i N3. En faktisk levering av et push-varsel ende til ende er **ikke** prøvd etter byttet | OK, med begrensningen |
| Direktelenker | Gjenkjennes fra begge produksjonsadressene; lenker til brukerne følger adressen de er på. Testene for direktelenker er grønne, og A2 er prøvd på begge adressene i N3 | OK |
| Kliniske verktøy | Ingen endring i `src/verktoy/` eller `src/data/verktoy/`; i `src/components/verktoy/` bare fanetittelen (felles hjelper). Fingeravtrykkene og godkjenningene er dermed uendret. Alle 44 testfilene for verktøyene er grønne | Uendret output |
| Kurator og kontrollør | Kurateringskøen (OIDC) kjørt planlagt 06.12 kl. 01.16, grønn. Agentendepunktene og MCP-endepunktet avviser uten nøkkel likt på begge adressene (N3-etterkontrollen) | OK |
| Synkroniseringene | FEST (Vercels egen tidsplan) 06.12 kl. 05.15 «uendret», den første under prosjektnavnet `nanomol`. CYPinfo og Farmakologiportalen kjørt mot `nanomol.no` 05.12, «uendret». PubChem sist 02.12 «fullført»; neste ukentlige kjøring er 09.12, og endepunktet avviser uten hemmelighet på begge adressene | OK |
| Databasens egne jobber | `enhetsvarsler` (hvert minutt) og `personal-statusserier` (hver time): 0 feil siste døgn | OK |
| Edge-funksjonene | Alle seks rullet ut på nytt 06.12 kl. 05.23 fra `44aa3b2`, alle aktive | OK |
| Actions og PR-kontrollen | Under det nye reponavnet: Produksjonsmigrering, Edge-funksjoner, Prosjektetiketter og «Prosjektansvar» grønne. Planlagte arbeidsflyter etter omdøpingen (Kurateringskø, Rydd gamle grener, Rydd ferdige kuratorjobbgrener, Databasemåling) grønne. GitHub kjører de planlagte jobbene i dette repoet med flere timers mellomrom, likt før og etter omdøpingen | OK, med unntaket under |
| Unntak: «Gruppechat – lagringstid» | Rød hver natt siden første kjøring 18.11.2026, altså før byttet. Slettingen kjører; kontrollen etterpå mangler rettighet til fire fristfunksjoner. Meldt som #730 med årsak og forslag | Ikke byttet |
| De planlagte oppgavene i Claude | «FEST-vakt: daglig kontroll» kjørte 05.12 og lyktes. Teksten den har lagret, nevner fortsatt det gamle navnet og repoet (N4 punkt 5); ufarlig | OK |
| Sikkerhetskopien | Ingen endring i koden, formatene eller arbeidsflytene (`src/drift/sikkerhetskopi/`, `scripts/nokkelside.ts`, `sikkerhetskopi.yml`, `lagernokkel.yml`) siden `89f0021`; testene er grønne. Fortsatt pauset (#615, PR #654 `status:pauset`); ikke aktivert | Uendret |

### 15.2 Det gamle navnet

- **Brukerflaten Dev eier:** fri for «OUSFAR» utenom de listede unntakene
  (`src/__tests__/identitet.test.ts`, grønn). `ousfar.vercel.app` står i
  koden bare i `PRODUKSJONSADRESSER`; `\bFAR\b` står ikke i brukerflaten.
- **Databasen i produksjonen:** det gamle navnet står bare i
  protokollteksten for avsluttet medlemskap, i de tre funksjonene testen
  krever (`intern.krev_aktivt_medlemskap`, `intern.medlemskapsavslag`,
  `intern.opprettelsesavslag`). `public.funksjoner` nevner Nanomol (3) og
  ikke OUSFAR (0).
- **Aktiv dokumentasjon:** `README.md` heter Nanomol og nevner det gamle navnet
  bare som «tidligere kalt OUSFAR»; `docs/qa-testmiljo.md` er rettet i denne
  rapporten. Det som står igjen i `docs/installasjon.md`, er historikk
  (produktaksepten 01.12).
- **Søkene i §2 på `d41396b`:** `OUSFAR` 2040 linjer i 383 filer (før 2220 i
  419), `peohol/ousfar` 157 i 43 (før 229 i 51), `nanomol` 445 linjer (før
  1). Resten er historikk, stabile identifikatorer og Verktøys og Fags
  områder (§3.3, §3.5, §3.6).

### 15.3 Overleveringene og etterarbeidet

| Issue | Eier | Status 06.12 |
| --- | --- | --- |
| #722 Appnavnet i verktøyenes tekster | Nanomol Verktøy | Åpen. Ingen endring i verktøyene ennå; regeltekstene byttes bare ved en ordinær regelrevisjon (§3.5) |
| #723 Appnavnet i faginnholdet og kurateringsinstruksene | Nanomol Fag | Åpen. 12 innholdselementer (24 rader, publisert og utkast) nevner fortsatt «OUSFAR»; skillene viser til `ousfar.vercel.app`, som virker |

Begge står videre som egne oppgaver hos eierne. Ingen av dem hindrer at #720
lukkes, og ingen av dem haster: den gamle adressen og det gamle reponavnet
virker.

**Systemarkitektenes etterarbeid** (§6 N4 punkt 3, §10 punkt 4): gi de fire
Claude-prosjektene og de fire ChatGPT-prosjektene nytt navn, lime inn
instruksene fra `docs/prosjektinstrukser.md` og velge repoet
`peohol/nanomol`, både Peder og Max for sine.

| Del | Status 06.12 |
| --- | --- |
| Peders Claude-prosjekt Nanomol Dev | Verifisert: prosjektet heter Nanomol Dev, instruksene som lastes i tråden er de nye (prosjektnavn og repo), og repoet `peohol/nanomol` er valgt |
| Peders Claude-prosjekter Fag, Verktøy og Personal | Ikke verifisert: utenfor det agenten i Dev kan se |
| Peders fire ChatGPT-prosjekter | Ikke verifisert: utenfor agentenes innsyn |
| Max' prosjekter i Claude og ChatGPT | Ikke verifisert: utenfor agentenes innsyn |

Dette er menneskelig etterarbeid som hver systemarkitekt gjør selv. Det
hindrer ikke at navnebyttet er gjennomført: et prosjekt med det gamle navnet
virker, fordi GitHub sender det gamle reponavnet videre.

### 15.4 Bevisst beholdt

Alt i §3.3 og §3.6 står, og i tillegg:

- protokollteksten «Du har ikke lenger et aktivt medlemskap i OUSFAR.» på
  serveren, varig (§3.4);
- Vercel-domenet `ousfar.vercel.app` og `/api/*` der, permanent. Adressen er
  full inngang til appen inntil Peder uttrykkelig beslutter noe annet etter
  bekreftet tilgang fra OUS-PC-ene; en senere videresending av brukertrafikken
  er ikke utelukket, men `/api/*` sendes aldri videre (§9);
- OIDC-publikummet `ousfar`, hemmelighets- og variabelnavnene `OUSFAR_*`,
  etikettene og kontrollnavnet «Prosjektansvar»;
- Supabase Auths adressefelt og den interne e-postadressen
  `auth.ousfar.invalid`, til engangskoden kommer (bestilt 06.12, #731; §7);
- teksten i den lagrede planlagte oppgaven «FEST-vakt: daglig kontroll»
  (15.1).

### 15.5 Kostnader

Ingen nye løpende kostnader. Vercels belastning for døgnet med byttet (05.12
kl. 09–06.12 kl. 09) har de samme postene som døgnet før (planen, plassene,
byggetid og forbruk), uten noen post for domenet eller nye tjenester.
Supabase-prosjektet, referansen og planen er uendret; ingen oppgradering er
gjort. Domenet `nanomol.no` var kjøpt før planen ble laget.

### 15.6 Kjørte kontroller

- `npx vitest run` på `identitet`, `installasjon`, `trafikkvakt`,
  `direktelenker`, `direktelenkemodell`, `chatvarsler`, alle `verktoy*` og
  `sikkerhetskopi*`: 49 testfiler, 1667 tester grønne.
- Skrivebeskyttede spørringer mot produksjonsdatabasen (Management API,
  `read-only`), Supabase- og Vercel-API-et, GitHub Actions-historikken og
  HTTP-kall uten innloggingsdata mot begge adressene.
- Hele testsamlingen og bygget kjøres av CI på PR-en.
