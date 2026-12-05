# Nanomol: navnebytte og overgang til nanomol.no

**Status:** N0, kartlegging og detaljert gjennomføringsplan, 05.12.2026. Bare
dokumentasjon: ingen kode, ingen migrasjon, og ingen endring i drift, DNS,
autentisering eller eksterne prosjektnavn.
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
   omdirigere `/api/*`, og bare sidevisninger flyttes, og først i N4 (V, §4.1).
2. **Installerte apper kan ikke flyttes automatisk.** Chromes
   PWA-opprinnelsesflytting krever at gammel og ny adresse har samme
   registrerbare domene; `ousfar.vercel.app` og `nanomol.no` har det ikke. Brukerne må installere
   på nytt, logge inn på nytt og slå på varsler på nytt. Den gamle appen må
   derfor vise en forståelig «Nanomol har flyttet»-side og rydde opp etter seg (V, §8).
3. **Appnavnet er en del av to tekstprotokoller.** Appen gjenkjenner at et
   medlemskap er avsluttet ved å lete etter setningen «Du har ikke lenger et
   aktivt medlemskap i OUSFAR.» i svaret fra databasen og Edge-funksjonene
   (`src/auth/tilgangsstans.ts`). Faner som fortsatt kjører en eldre versjon,
   leter etter den gamle setningen, og det finnes ingen påvist øvre grense
   for hvor lenge en slik fane lever. Derfor er setningen en **varig, intern
   protokolltekst** som serveren alltid sender uendret, mens appen viser sin
   egen tekst med Nanomol og aldri viser serverteksten rått (N1a). Ellers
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
   bør beholde det interne navnet `ousfar`; det vises ikke for brukerne, og en
   omdøping gir ingen gevinst, men en risiko for den gamle adressen (V, §4.2).
8. **Engangskode på e-post har ventet på avsenderdomenet**, og det er nå
   `nanomol.no`. Alle 15 kontoene har i dag en intern, syntetisk e-postadresse
   (`<brukernavn>@auth.ousfar.invalid`) og ingen ekte; Supabase har ingen
   egen e-postleverandør satt opp. Innlogging med kode er en egen oppgave som
   fortsatt er satt på vent, men den kan landes slik at brukerne får **én**
   overgang (ny adresse og ny innlogging samtidig). Det er Peders valg (§7).

Peder trenger bare å gjøre noen få ting selv (§10): bytte navnetjenere hos
Gigahost, gi nytt navn til prosjektene i Claude og ChatGPT og lime inn de nye
instruksene, prøve installasjonen på egen telefon og PC, og ta to
avgjørelser (§11).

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
- **Gammel adresse beholdes under vår kontroll**, for alltid.
- **Pausede oppgaver** (#615, #656, PR #654, og innloggingsarbeidet som ble
  satt på vent 15.11.2026) gjenopptas ikke av navnebyttet.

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

Disse bytter navn i N2. Gjennomgående: navnet står i dag i hver fil for seg;
N2 samler det i én felles kilde (§6, N1a.1).

| Sted | Hva | Merknad |
| --- | --- | --- |
| `public/manifest.webmanifest` | `name`, `short_name` «OUSFAR»; `description` | Navnet under ikonet på Hjem-skjermen. `id` («./») endres ikke (§8) |
| `index.html` | `<title>` «Kommentarverktøy for farmakologiske analyser», `description` | Utdatert beskrivelse; settes til Nanomol |
| `src/components/konto/Port.tsx` | Ordmerket «OUSFAR», «OUSFAR er lukket …», «… etter at OUSFAR er oppdatert» | Ordmerket blir `nanomol`. Logomerket og ikonene har ingen tekst (V, `public/favicon.svg`, `Logomerke.tsx`) |
| `document.title` i 7 komponenter | «… – OUSFAR» (`Stoffside`, `Sokeside`, `Stoffregisterside`, `Ukjentside`, `gruppedeler`, `Fortolkningsredigering`, og `Verktoyside`, som er Verktøys) | Én felles hjelper i stedet for 7 kopier |
| `src/components/Oppdateringsmelding.tsx` | «En ny versjon av OUSFAR er klar» | |
| `src/components/varsler/Enhetsvarsler.tsx`, `Uavklartevarsler.tsx` | Tre tekster om varsler i nettleseren | |
| `src/components/chat/Chatvalg.tsx`, `konto/brukerroller.ts`, `konto/Redaktorer.tsx` | Forklaringstekster | `Redaktorer.tsx` nevner prosjektet «OUSFAR Fag» og følger prosjektnavnet (N3) |
| `public/chatvarsler.js` | Varseltittelen `TITTEL = 'OUSFAR'` | Teksten «Du har et nytt varsel» står. `MERKE = 'ousfar'` er en intern tag og beholdes (B) |
| `supabase/functions/_delt/enhetsvarsel.ts` | `FAST_VARSEL.tittel` | Samme som over, på serveren. `merke: 'ousfar'` beholdes |
| `middleware.ts` | «Logg inn i OUSFAR for å bruke appen.» (401-svar) | |
| `src/auth/klient.ts`, `src/faginnhold/lagring.ts` | «Si fra til den som drifter OUSFAR.» | |
| `src/datakilder/status.ts` | Tre tekster i «Datakilder» | |
| `supabase/functions/_delt/pasientopplysninger.ts` og `intern.krev_uten_personnummer` | «Pasientopplysninger er ikke tillatt i OUSFAR.» | Endres i appen og databasen samtidig; ingen kode leser teksten (V) |
| `supabase/functions/_delt/profil.ts` og databasefunksjonene `intern.krev_aktivt_medlemskap`, `intern.medlemskapsavslag`, `intern.opprettelsesavslag`, `public.tildel_redaktoransvar` | «… aktivt medlemskap i OUSFAR.» | **Tekstprotokoll (O), §3.4** |
| `public.handter_ny_auth_bruker` | «OUSFAR er lukket. Kontoer opprettes bare av en administrator.» | Bare ved forsøk på egenregistrering |
| `intern.kontroller_redaktoransvar`, `public.tildel_redaktoransvar` | «… når OUSFAR Fag har avklart …» | Følger prosjektnavnet (N3) |
| `src/faginnhold/cypinfokoblinger.ts` | «OUSFAR har ingen fagside for …» (2) | Teknisk forklaringstekst i Dev-kode |
| `src/cypinfo/api.ts`, `src/farmakologiportalen/api.ts`, `src/kjemi/pubchem.ts` | `User-Agent: OUSFAR-datasynk/1.0 (+https://github.com/peohol/ousfar)` | Ingen kilde har tilgang knyttet til navnet (V, `docs/cypinfo-integrasjon.md`, `docs/farmakologiportalen.md`); kan endres i N3 |
| `src/kuratering/*`, `src/kurateringsko/*`, `src/kuratorjobb/*`, `src/kuratorprotokoll/agentklient.ts` | 20 meldinger til agentene («… i OUSFAR», «OUSFAR svarte …») | Agentrettet; endres i N3 sammen med agentinstruksene |
| `README.md` | Overskriften «# far» | |
| `public.funksjoner.beskrivelse` (3 rader i produksjonen) | «(OUSFAR Personal)» | Prosjektnavn; følger N3 (migrasjon) |
| GitHub-repoets `homepage` | `https://ousfar.vercel.app` | N3 |

Fortolkningskommentarene som kopieres ut av appen, inneholder ikke appnavnet
(V: ingen treff i kommentartabellene i `public`). Det finnes ingen e-postmaler
i bruk (§4.4) og ingen eksport med appnavnet; utskrift bruker sidetittelen.

### 3.2 Nettadresser (E/O)

| Sted | Adresse | Klasse | Når |
| --- | --- | --- | --- |
| `.github/workflows/cypinfo-synk.yml`, `farmakologiportalen-synk.yml`, `verktoy-overvaking.yml` (`ADRESSE`) | `https://ousfar.vercel.app/api/…` | O | Til `nanomol.no` i N3, når den nye adressen er verifisert |
| `.github/workflows/kurateringsko.yml`, `rydd-kuratorjobbgrener.yml` (`OUSFAR_KO_ADRESSE`) | `…/api/kuratering-ko` | O | N3; variabelnavnet beholdes |
| `src/kuratorprotokoll/agentklient.ts` (`STANDARDADRESSE`), `scripts/kurateringsagent.ts` | `https://ousfar.vercel.app` | O | N3; `OUSFAR_ADRESSE` overstyrer fortsatt |
| `src/__tests__/qa/trafikkvakt.ts` (`PRODUKSJONSVERTER`) | `['ousfar.vercel.app']` | O | **N1a, før domenet tas i bruk**: begge verter, ellers stopper vernet en kontroll mot `nanomol.no`. Vernet er en hviteliste og avviser ukjente verter (V), så det er trygt i mellomtiden |
| `src/direktelenker/mal.ts` (`malFraLenke`) | Godtar bare innlimte lenker fra **samme** opprinnelse | O | N1a: godta begge produksjonsadressene, så gamle direktelenker i chat og diskusjoner fortsatt gjenkjennes |
| `src/kuratering/modell.ts` (`agentadresser`), `direktelenker/mal.ts` (`fullLenke`) | `window.location.origin` | E | N4: bruk den kanoniske adressen, så lenker kopiert i den gamle appen peker til den nye |
| `supabase/config.toml` (`site_url`) | `https://ousfar.vercel.app` | E | N1b; gjelder bare det lokale miljøet (V: fila rulles ikke ut til produksjonen) |
| `.claude/skills/monografikurator`, `monografikontrollor` | `https://ousfar.vercel.app/#/kuratering/<gren>` | E | OUSFAR Fag (§3.5), etter N3 |
| `docs/installasjon.md`, `docs/qa-testmiljo.md`, `docs/cypinfo-integrasjon.md` | Aktiv dokumentasjon | E | N2/N3 |
| Rapporter i `docs/verktøy-*-rapport-*.md`, `docs/s4-pilotplan.md` | Hva som ble testet hvor og når | B | Historikk |
| `src/__tests__/*` (8 filer) | Testdata og forventninger | E/B | Følger koden de tester |
| `peohol/far` i tester og én migrasjon | Lenker i historiske endringsloggrader | B | GitHub omdirigerer (V for far → ousfar) |
| `peohol/ousfar` i kode (`src/endringslogg/modell.ts` `REPO`, `scripts/nokkelside.ts`, `src/kuratering/endepunkt.ts`) og 34 dokumenter | Lenker til repoet | E | N3, samme dag som repoet får nytt navn; GitHub omdirigerer i mellomtiden |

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
| Vercel-prosjektet `ousfar`, Supabase-referansen `jfzqowsmjtthpbipnxnf` | Tjenestene | §4.2 og §4.4 |

### 3.4 Tekstprotokoller som krever overgang (O)

1. **Avsluttet medlemskap.** `src/auth/tilgangsstans.ts` lytter på svar med
   401/403 og stenger appen forståelig når teksten inneholder
   `AVSLUTTET_MEDLEMSKAP` («Du har ikke lenger et aktivt medlemskap i
   OUSFAR.»). Den samme teksten sendes fra fire databasefunksjoner og fra
   `_edge/kontekst.ts`. Databasen avviser fortsatt, så tilgangen er sikker;
   det som står på spill, er at brukeren ellers ser tomme sider og feil.
   Migrasjonen og den nye appen rulles ikke ut atomisk, og en fane som var
   åpen før N1a, kjører den gamle koden til den lastes på nytt: at N1a er i
   produksjon, oppdaterer ikke åpne faner (`Oppdateringsmelding.tsx` lar
   gammel kode stå til brukeren oppdaterer eller et rolig øyeblikk
   oppstår). **Krav:**
   - N1a gjør gjenkjenningen uavhengig av appnavnet (gjenkjenner både den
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
     visningsteksten, så «OUSFAR» aldri vises til brukeren (N1a, test).
2. **Agentmeldinger** fra kurateringsendepunktene leses av agenter, ikke av
   kode (V: ingen kode matcher dem), og kan endres fritt i N3.

### 3.5 Faglig og klinisk innhold i andre prosjekters områder

Disse endres **ikke** av Dev. De overleveres som egne Issues når N2 starter
(§6), med avhengigheten til #720 skrevet ned.

| Område | Omfang | Hvorfor ikke mekanisk | Mottaker |
| --- | --- | --- | --- |
| Verktøyenes kliniske regler (`src/verktoy/regler/*`, `k2kontroll.ts`, `kontrollgrunnlag.ts`, `tilleggsgrunnlag.ts`) | 72 kodelinjer («OUSFARs valg», «OUSFAR halverer …», «Ingen OUSFAR-regel») | Teksten inngår i regelens **fingeravtrykk** (`fingeravtrykk()` i `godkjenning.ts`); en endring gjør en klinisk godkjent regel ugodkjent til den er kontrollert og godkjent på nytt (V) | OUSFAR Verktøy (`ansvar:verktoy`): bare ved neste ordinære regelrevisjon, aldri som egen navneendring |
| Verktøyenes UI-tekster (`src/components/verktoy/*`, `src/verktoy/sperrer.ts`, `tilgjengelighet.ts`, `dekning.ts`, `flyt/*`) | Om lag 40 linjer, f.eks. «OUSFAR Verktøy», «OUSFAR beregner bare etter regler …» | Verktøyenes UI eies av Verktøy (`docs/prosjektansvar.md` §1); noen tekster står i godkjente regelmerknader | OUSFAR Verktøy |
| Faginnhold på fagsidene (`public.innholdselementer`: 12 elementer på 10 fagsider i produksjonen, hvert som publisert og utkast) Omtaler av laboratoriets egne målinger og vurderinger, og omtaler av funksjoner i plattformen (antall treff per kategori i søket, ingen gjengivelse av fagteksten) | Ordet betyr dels laboratoriet (OUS Klinisk farmakologi), dels plattformen. Faglig innhold endres bare gjennom kuratering (V) | OUSFAR Fag (`ansvar:fag`) |
| Skillene og protokollene til Kurator, Kontrollør og Vaktmester (`.claude/skills/*`, `docs/kuratorprotokoll.md`, `docs/kontrollorinstruks.md`, `docs/kuratering-prosjekt.md`) | Navn og adresser | Eies av Fag (§1 i prosjektansvaret) | OUSFAR Fag, etter at N3 har flyttet adressen |
| Personalfunksjonene | Bare kommentarer i koden (V: ingen brukerrettet forekomst i `src/personal` eller `_delt/personal`) | – | Ingen overlevering; Dev oppdaterer prosjektnavnet i felles dokumenter (N3) |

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

### 3.7 Styringsdokumenter og agentinstrukser (E, N3)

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
komponenttestene for sidene i §3.1) endres i samme PR som koden. N2 får én
ny test som holder brukerflaten fri for det gamle appnavnet (§6, N2).

---

## 4. Kartlegging: eksterne tjenester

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
| Claude-miljøet «🧑🏻‍🔬 FAR» | `APP_URL=https://ousfar.vercel.app` | – | Brukes av QA-vernet og agenter; oppdateres i N3 |

**Konsekvens:** `ousfar.vercel.app` beholdes som fullverdig produksjonsadresse
for `/api/*` permanent. Vercel-domenet er knyttet til prosjektet så lenge det
finnes og ikke fjernes (V: `ousfar.vercel.app` er prosjektets eneste domene
i dag, uten omdirigering).

### 4.2 Vercel (V)

- Prosjekt `ousfar` i teamet «peohol's projects», region `arn1`,
  sikkerhetshoder i `vercel.json`, innloggingsveggen i `middleware.ts`.
  Domener: `ousfar.vercel.app` (produksjon) og de automatiske
  `ousfar-peohols-projects.vercel.app` og `ousfar-git-main-…`.
- Forhåndsvisningene er beskyttet med Vercel-innlogging for alt unntatt
  egne domener (`ssoProtection: all_except_custom_domains`); `nanomol.no` blir
  da offentlig tilgjengelig som produksjonsdomene, med den samme
  innloggingsveggen i appen.
- Miljøvariablene er Supabase-adressen og -nøklene og `CRON_SECRET`; ingen
  av dem inneholder appens egen adresse.
- `nanomol.no` er **ikke** lagt til teamet eller prosjektet. Teamets andre
  domener bruker Vercels navnetjenere.
- `nanomol.vercel.app` svarer med et annet, urelatert prosjekt
  («Project & Formulation Manager»). **Beslutning (teknisk): Vercel-prosjektet
  beholder navnet `ousfar`.** Navnet er usynlig for brukerne, `nanomol.vercel.app`
  er uansett ikke ledig, og en omdøping kunne bare gitt risiko for den gamle
  adressen (I: Vercels dokumentasjon sier ikke uttrykkelig hva som skjer med
  `<gammelt navn>.vercel.app` ved omdøping).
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

### 4.4 Supabase (V)

- Prosjekt `jfzqowsmjtthpbipnxnf`, **visningsnavn `far`**, `eu-north-1`,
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
  abonnementet ble laget fra (få abonnementer i dag).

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
  legge til det nye. Det må prøves igjen etter omdøpingen (N3).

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
  kan beholdes; bare kontaktadressen (`CHATVARSEL_KONTAKT`) bør vise til den
  nye adressen (N3).
- **Backblaze:** ikke undersøkt videre; pauset og urørt (#615).

---

## 5. Det som endrer rekkefølgen i #720

| Funn | Følge for planen |
| --- | --- |
| Gammel adresse må tjene `/api/*` for alltid (§4.1) | Ingen omdirigering i Vercel for `ousfar.vercel.app`. Sidevisninger flyttes i appen av flyttesiden (N4), etter oppryddingen |
| Kompatibilitet må ligge i koden før domenet tas i bruk | N1 deles: **N1a** kode for to adresser (ingen synlig endring), **N1b** domenet i drift |
| Tekstprotokollen for avsluttet medlemskap (§3.4) | N1a gjør gjenkjenningen navneuavhengig og viser aldri serverteksten rått; serveren beholder den gamle teksten varig |
| Kliniske regeltekster med fingeravtrykk og tvetydig fagtekst (§3.5) | Overlevering til Verktøy og Fag; N2 i Dev venter ikke på dem |
| Vercel-prosjektet omdøpes ikke (§4.2) | Utgår fra N3 |
| Push-abonnementer vet ikke hvilken adresse de hører til (§4.4) | N1a lar serveren merke abonnementene med opprinnelsen og forbereder et skjæringstidspunkt; N4 setter det, så gamle abonnementer ikke kan bli aktive igjen |
| Ingen PWA-flytting mellom ulike domener (§8) | N4 får en «flyttet»-side i den gamle appen |
| Engangskode venter på avsenderdomenet (§7) | Samordnes med N4, som egen oppgave |

---

## 6. Gjennomføringsplan

Hvert steg er én PR (eller en avgrenset driftsoperasjon) til ordinær
ChatGPT-kontroll med `Refs #720`, bortsett fra det siste, som har
`Closes #720`. Kodeendringer følger AGENTS.md (`npm test`, `npm run build`,
én føring i endringsloggen). Ordinære migrasjoner rulles ut av Actions.
Produksjonsprøving er avgrenset etter `docs/qa-testmiljo.md`.

```
N1a (kode for to adresser) ──► N1b (domenet i drift) ──► N3 (infrastruktur, agenter) ──► N4 (brukerne) ──► N5
        │                                   ▲
        └──► N2 (ny identitet i appen) ─────┘   Overleveringer: Verktøy, Fag (uavhengige)
                                              Engangskode (egen oppgave, Peders valg §7) ──► N4
```

### N1a – Kode for to adresser (ingen synlig endring)

**Mål:** appen og vernene virker likt på begge adresser før `nanomol.no` får
trafikk.

1. Én felles kilde for identiteten, f.eks. `src/identitet.ts` (og en speilet
   konstant i `supabase/functions/_delt/` der serveren trenger den):
   appnavnet, ordmerket, den kanoniske adressen og listen over kjente
   produksjonsadresser (`https://nanomol.no`, `https://ousfar.vercel.app`).
   Brukes av punktene under og av N2.
2. **QA-vernet: støtte, ikke aktivering.** `PRODUKSJONSVERTER` (de
   betrodde målene for privilegert QA-innlogging, der `testmiljo.ts` sender
   administratorpassordet) forblir `['ousfar.vercel.app']` i N1a. Koden og
   testene gjøres klare for flere eksakte verter (avvisning av port,
   brukerinfo, falske suffikser og `www` prøves også for `nanomol.no`), men
   `nanomol.no` legges ikke til før N1b har verifisert domenet (N1b punkt 5).
   Den eksakte opprinnelseskontrollen ved innloggingen og
   `PRODUKSJONSGRENSER` er uendret.
3. `malFraLenke` godtar lenker fra de to kjente produksjonsadressene og den
   aktuelle opprinnelsen (lokalt og forhåndsvisning som i dag).
4. `tilgangsstans.ts` gjenkjenner avsluttet medlemskap uavhengig av
   appnavnet (både «… i OUSFAR.» og «… i Nanomol.», eller en navnefri kjerne);
   test for begge ordlydene. Protokollteksten serveren sender, skilles fra
   visningsteksten på innloggingssiden, og der appen viser en feilmelding
   fra serveren, vises visningsteksten i stedet for protokollteksten (§3.4;
   stedene finnes med søk etter visning av serverfeil, test). Serverteksten
   endres aldri.
5. **Push: opprinnelsen settes av serveren, med uendret kontrakt.**
   - Kolonnen `opprinnelse` (tekst, `not null`) i
     `public.pushabonnementer`. Migrasjonen merker de eksisterende radene
     eksplisitt med `https://ousfar.vercel.app`, så ingen rad står uten
     verdi. Ingen av dem kan være fra `nanomol.no`, som ikke er i drift (V);
     en eventuell rad fra en forhåndsvisning behandles likt med de gamle. Additiv, uten datatap.
   - `lagre_pushabonnement(endepunkt, p256dh, auth)` beholder de tre
     argumentene, eierkontrollen (`PT409`) og grensen per bruker. Serveren
     leser opprinnelsen fra nettleserens `Origin`-hode i forespørselen
     (`request.headers` i PostgREST), ikke fra et nytt argument. Gamle og
     nye klienter kaller dermed det samme, og rekkefølgen mellom migrasjonen
     og appen spiller ingen rolle: appen trenger ingen endring for å merke
     abonnementet. En opprinnelse som ikke er en av de to kjente, lagres som
     den er (lokalt, forhåndsvisning) eller som `ukjent` når hodet mangler.
   - Oppdateringen merker også et uendret abonnement: betingelsen blir
     `(p256dh, auth, opprinnelse) is distinct from …`, så en rad som
     synkroniseres fra en ny opprinnelse, får den nye verdien selv om
     nøklene er de samme.
   - **Skjæringstidspunktet** er en innstilling i databasen
     (`intern`-skjemaet, tom til N4). Så lenge den er tom, er alt som i dag.
     Når den er satt, gjelder på serveren, uansett klientversjon og
     rekkefølge på kallene: `lagre_pushabonnement` lagrer bare abonnementer
     fra `https://nanomol.no` og svarer andre med en egen feilkode (ikke
     `PT409`, så en gammel klient ikke prøver et nytt endepunkt i en løkke,
     men viser at varsler ikke kunne slås på); og utsendingen
     (chatvarselkøen og enhetsvarslene, alle steder som velger mottakere fra
     `pushabonnementer`) hopper over rader med en annen opprinnelse, også
     `ukjent`. Et forsinket kall fra en gammel fane kan altså ikke gjøre et
     gammelt abonnement varslingsaktivt igjen. I det lokale testmiljøet er
     innstillingen tom, så lokale QA-forløp går som før.
   - Tester: gammel klient (tre argumenter) mot ny migrasjon og ny klient
     mot gammel funksjon; uendrede nøkler fra ny opprinnelse; `PT409` og
     grensen per bruker som før; manglende `Origin`; skjæringstidspunktet
     satt med forsinket kall fra gammel opprinnelse (avvist, ingen rad
     varslingsaktiv) og nytt abonnement fra `nanomol.no` (lagret og varslet).
     At `Origin` når fram til funksjonen, prøves i det lokale testmiljøet
     (samme PostgREST) (I til da).

**Akseptkriterier:** alle tester grønne; ingen endring i det brukerne ser;
`trafikkvakt.test.ts` avviser fortsatt `nanomol.no` som QA-mål, men
koden er prøvd for den; en direktelenke fra den andre adressen gjenkjennes;
en ny abonnementsrad får opprinnelsen fra serveren, også fra en gammel
klient; uten skjæringstidspunkt oppfører push seg som før.
**Risiko:** lav. **Tilbakerulling:** vanlig PR; kolonnen kan stå.

### N1b – Domenet i drift (driftsoperasjoner, få kodelinjer)

**Avhengighet:** N1a er i produksjon.

1. **Peder** bytter navnetjenere hos Gigahost (§10, punkt 1). Før det legger
   agenten `nanomol.no` til teamet i Vercel og henter de nøyaktige kravene
   til verifisering.
2. Agenten legger `nanomol.no` til prosjektet `ousfar` som
   produksjonsdomene uten omdirigering, og `www.nanomol.no` med omdirigering
   (308) til `nanomol.no`. Vercel utsteder sertifikatene.
3. Supabase Auth: `site_url = https://nanomol.no` og tillatte
   omdirigeringer `https://nanomol.no/**` og `https://ousfar.vercel.app/**`
   (eksakte verter, ingen jokertegn i vertsnavnet). Bare disse feltene, gjennom
   Management API, lest tilbake etterpå. Påvirker ikke passordinnloggingen.
   `supabase/config.toml` følger i samme PR.
4. Kontroll, skrivebeskyttet og avgrenset:
   - HTTPS og de samme sikkerhetshodene på begge vertene (`curl -I`);
   - innloggingsveggen: `/assets/*` gir 401 uten økt på begge vertene;
   - `/api/*` på begge vertene avviser kall uten gyldig token (401/405);
   - Peder åpner `nanomol.no` på PC og ser sine egne data.
5. **`nanomol.no` blir betrodd QA-mål først etter verifisering uten
   innloggingsdata:** domenet er verifisert og knyttet til prosjektet
   `ousfar` (Vercel API), sertifikatet gjelder `nanomol.no`, verten tjener
   den samme produksjonsutrullingen som `ousfar.vercel.app` (samme
   utrullings-ID i Vercel og samme byggemerke), og veggen avviser uten økt.
   Først da legges verten i `PRODUKSJONSVERTER` (egen liten PR med
   resultatene), og først deretter én avgrenset innlogging på `nanomol.no`
   med System Bot i Sandkasse og én direktelenke med `#/…`, innenfor
   produksjonsvernet.

**Akseptkriterier:** `nanomol.no` viser appen med samme database og samme
tilgangsregler; `ousfar.vercel.app` uendret; `www` sender videre med stien.
Ingen kunngjøring ennå.
**Risiko:** feil i DNS gir bare at den nye adressen ikke svarer; den gamle
berøres ikke. **Tilbakerulling:** fjern domenet fra prosjektet, eller sett
navnetjenerne tilbake hos Gigahost; Auth-feltene tilbake til lest verdi.

### N2 – Ny identitet i appen

**Avhengighet:** N1a (punkt 4) i produksjon. Kan gå parallelt med N1b.

1. Alle brukerrettede forekomster i §3.1 som eies av Dev, gjennom den felles
   kilden fra N1a: manifest (`name`, `short_name` «Nanomol», beskrivelse),
   `index.html`, sidetitler (én hjelper), ordmerket `nanomol` på
   innloggingssiden, varseltittelen i `chatvarsler.js` og
   `_delt/enhetsvarsel.ts`, meldinger, `middleware.ts`, `README.md`.
   Eksisterende stil beholdes; ingen ny designoppgave.
2. Migrasjon som erstatter meldingene i databasefunksjonene i §3.1
   (`create or replace` med uendret logikk), **unntatt protokollteksten for
   avsluttet medlemskap**, som står varig (§3.4); test som sammenligner
   med `_delt/profil.ts`. Edge-funksjonene rulles ut automatisk.
3. Aktiv brukerdokumentasjon (`docs/installasjon.md` og lignende).
4. En test som holder brukerflaten fri for «OUSFAR»: manifest, `index.html`,
   `chatvarsler.js` og de gjengitte tekstene i komponentene, med de
   bevisste unntakene (protokollteksten, som aldri vises rått, verktøyenes tekster til Verktøy har gjort sitt,
   historikk) listet eksplisitt.
5. Én føring i endringsloggen (MINOR, «OUSFAR heter nå Nanomol»).
6. **Overleveringer, opprettet når N2 starter:**
   - **OUSFAR Verktøy** (`ansvar:verktoy`): UI-tekstene i §3.5, og
     regeltekstene bare ved neste ordinære regelrevisjon med ny
     godkjenning. Regel-ID-ene og `ousfar_vurdering` står.
   - **OUSFAR Fag** (`ansvar:fag`): de 12 fagelementene på 10 fagsider, der Fag avgjør om
     «OUSFAR» betyr laboratoriet (*OUS Klinisk farmakologi*) eller
     plattformen (*Nanomol*), og navn og adresse i skillene og protokollene
     etter N3.

**Akseptkriterier:** ingen aktiv Dev-flate viser «OUSFAR»; installasjon
fra `nanomol.no` viser «Nanomol» under ikonet; brukere med avsluttet
medlemskap får fortsatt den forståelige stengingen (test).
**Risiko:** at navnet blir stående i en flate som ikke er dekket; testen i
punkt 4 fanger det. **Tilbakerulling:** vanlig PR; migrasjonen er ikke
destruktiv og kan følges av en ny som setter tekstene tilbake.

### N3 – Infrastruktur og agentprosjekter

**Avhengighet:** N1b verifisert. Agentene avtaler et kort tidsrom for
punktene 2–4, fordi de ikke er atomiske; annet arbeid stanses ikke.

1. **Maskinkall til den nye adressen:** `ADRESSE` i
   `cypinfo-synk.yml`, `farmakologiportalen-synk.yml` og
   `verktoy-overvaking.yml`, `OUSFAR_KO_ADRESSE` i `kurateringsko.yml` og
   `rydd-kuratorjobbgrener.yml`, og `STANDARDADRESSE` i agentklienten blir
   `https://nanomol.no`. Variabelnavn og OIDC-publikum står. Verifiseres med
   én manuell kjøring av hver synkronisering og av kurateringskøen, og med
   «Datakilder» i appen.
2. **Repoet:** `peohol/ousfar` får navnet `peohol/nanomol` (agenten prøver
   gjennom GitHubs API; ellers Peder, §10). Samme dag: PR med lenkene i
   §3.2 og §3.7, `homepage` til `https://nanomol.no`, `User-Agent` i
   synkroniseringene, og teksten i den planlagte oppgaven «FEST-vakt».
   Kontroller: et push gir en Vercel-utrulling; en PR får «Prosjektansvar»;
   en manuell OIDC-kjøring (Farmakologiportalen) lykkes; en Claude-tråd når
   repoet (ellers `add_repo` og prosjektinnstillingen, §10); den gamle
   adressen omdirigerer. Ingen nytt repo får hete `peohol/ousfar`, så
   omdirigeringen står.
3. **Supabase:** visningsnavnet `far` blir `nanomol` (agenten gjennom
   Management API om det tillates, ellers Peder). Referansen, databasen,
   nøklene og adressen er uendret. `CHATVARSEL_KONTAKT` blir
   `https://nanomol.no`.
4. **Prosjektnavnene:** «Nanomol Dev/Fag/Verktøy/Personal» i
   `.github/prosjektansvar.json`, `docs/prosjektansvar.md`,
   `docs/prosjektinstrukser.md`, `AGENTS.md`, `funksjoner.beskrivelse`
   (migrasjon), `Redaktorer.tsx` og databasetekstene som nevner «OUSFAR Fag».
   Etikettene, kontrollnavnet, assignees og skjæringstidspunktet står.
   **Peder og Max** gir nytt navn til prosjektene i Claude og ChatGPT og limer
   inn instruksene (§10). Ingen nye koordinatorer eller kontrollrunder.
5. Claude-miljøet: `APP_URL=https://nanomol.no` (agenten om verktøyet
   tillater det, ellers Peder).
6. Aktiv dokumentasjon ellers (`docs/qa-testmiljo.md`,
   `docs/cypinfo-integrasjon.md` m.fl.).

**Akseptkriterier:** alle planlagte jobber og synkroniseringer grønne mot
`nanomol.no` i minst ett døgn; kurateringsagentene virker; GitHub-koblingene
virker under det nye navnet; den gamle adressen svarer fortsatt på `/api/*`.
**Risiko:** et ukjent kall mot den gamle adressen (§4.1, MCP) – det virker
fortsatt, siden den aldri omdirigerer `/api/*`. En kobling som følger
reponavnet, som brøt ved forrige omdøping. **Tilbakerulling:** adressene i
arbeidsflytene tilbake med en PR; repoet kan få det gamle navnet igjen;
Supabase-navnet er bare et visningsnavn.

### N4 – Overgang for brukerne

**Avhengighet:** N2 og N3; Peders valg om engangskode (§7).

1. **Overgang i to trinn på `ousfar.vercel.app`**, avgjort av verten (samme
   utrulling tjener begge adresser) og styrt av ett flagg i koden, så den
   kan slås av igjen med en PR. `/api/*` er ikke berørt.
   - **Trinn 1, varsel:** den gamle appen virker som før, med et fast
     banner: «Nanomol har flyttet. Lagre eller avslutt det du holder på
     med, og gå så til nanomol.no.» med knappen «Gå til Nanomol». Brukeren
     velger selv når.
   - **Trinn 2, flyttesiden:** etter en periode viser den gamle adressen
     flyttesiden i stedet for appen, men aldri over pågående arbeid: starter
     appen med et bevart bilde fra en oppdatering (`useBevart`,
     `src/oppdatering/bevaring.ts`), åpnes appen som i trinn 1 med banneret,
     så skjemaer, utkast og påbegynte fortolkninger kan lagres eller
     avsluttes først. Flyttesiden vises ved neste start uten bevart arbeid.
   - **Flyttesiden** forklarer kort at Nanomol er det samme som OUSFAR, med
     samme data, og rydder **før** den sender videre: avslutter
     push-abonnementet i nettleseren og, når økten fortsatt gjelder, på
     serveren; logger ut **bare denne økten**
     (`signOut({ scope: 'local' })`, ikke `src/auth/api.ts`, som bruker
     standardvalget og kan logge ut kontoens andre økter, også den nye
     appen); tømmer mellomlageret og det bevarte bildet. Deretter åpnes
     `https://nanomol.no/` med den samme `#/…`-adressen. Ingen token,
     passord, nøkkel eller klinisk innhold går over til den nye
     opprinnelsen.
   - En gammel installasjon som kommer tilbake sent, eller som aldri så
     banneret, får den samme flyttesiden og den samme oppryddingen. Er
     økten utløpt, ryddes nettleseren uten innlogging; serveren sender uansett
     ikke til abonnementet etter skjæringstidspunktet (punkt 2).
   - Tester (lokalt testmiljø): flytting etter påbegynt arbeid (arbeidet
     kan lagres først, intet tapes); ny app allerede innlogget på
     `nanomol.no` (forblir innlogget etter oppryddingen på den gamle);
     gammel installasjon som kommer sent med utløpt økt; push på begge
     adressene samtidig (ett varsel etter skjæringstidspunktet).
2. **Ingen dobbeltvarsler, varig:** når trinn 2 har vært ute en periode,
   settes skjæringstidspunktet fra N1a (migrasjon). Fra da sender serveren
   bare til abonnementer fra `https://nanomol.no` og tar ikke imot andre,
   uansett klientversjon. De gamle radene kan deretter slettes i den samme
   migrasjonen; slettingen er bare opprydding, ikke vernet. Brukeren slår på
   varsler igjen i den nye appen.
3. **Kanonisk adresse:** lenker som kopieres (direktelenker, agentadressene)
   bruker `https://nanomol.no` når appen kjører på en av de to kjente
   produksjonsadressene. Lokalt og i forhåndsvisninger brukes den aktuelle
   opprinnelsen som i dag.
4. **Informasjon til brukerne**, kort og godkjent av Peder: ny adresse, logg
   inn på nytt, installer appen på nytt og fjern den gamle, slå på varsler på
   nytt; hva som følger med (alle data, tema, «Reduser bevegelse»,
   måleenhet og THC-visning, som lagres på kontoen) og hva som må settes på
   nytt (visningen av hurtigtaster og de sist brukte spesialtegnene, som
   bare ligger i nettleseren). Gis som endringsloggføring og som varsel i
   appen.
5. **Ingen omdirigering på serveren av sidevisninger.** Videresendingen gjør
   flyttesiden selv, etter oppryddingen, så den er reversibel (flagget) og
   når også installasjoner som aldri har sett den. En omdirigering i Vercel
   ville hindret at en gammel installasjon får ryddet, fordi den aldri
   laster flyttesiden. Skulle det senere bli behov, kan den bare innføres
   for forespørsler uten den gamle øktens informasjonskapsel og aldri for
   `/api/*`; det er da en ny avgjørelse.
6. Praktisk aksept på PC, Android og iOS (Peder, §10).

**Akseptkriterier:** en installert gammel app viser banneret og senere
flyttesiden, åpner den nye med riktig side, og tar ikke bort ulagret arbeid;
utloggingen på den gamle adressen rører ikke andre økter; etter
skjæringstidspunktet får enheten bare ett varsel per melding, også om en
gammel fane synkroniserer igjen; innlogging og medlemskap er de samme; ingen
agentkall feiler.
**Risiko:** brukere som overser informasjonen, møter flyttesiden og kommer
videre; push som ikke slås på igjen (varsles i appen). **Tilbakerulling:**
flagget av; skjæringstidspunktet tømmes (ny migrasjon), og brukeren slår på
varsler igjen.

### N5 – Sluttkontroll (`Closes #720`)

Protokollteksten for avsluttet medlemskap endres ikke (§3.4). En rapport i dette dokumentet (nytt avsnitt) med:

- innlogging og veggen, brukere og fagmiljøer, installasjon og oppdatering,
  lokal lagring, push, direktelenker, kliniske verktøy med uendret output
  (de eksisterende kliniske testene), kurator og kontrollør, alle
  synkroniseringer, Actions og PR-kontrollen, de planlagte jobbene og at
  sikkerhetskopiens kode og formater er uendret (uten å aktivere den);
- at ingen aktiv Dev-flate viser det gamle navnet, og status for
  overleveringene til Verktøy og Fag;
- listen over bevisst beholdte navn (§3.3, §3.6);
- at det ikke er kommet nye løpende kostnader.

---

## 7. Samordning med innlogging med engangskode på e-post

Innlogging med en kode på e-post for alle (tiltak 7e i
`docs/s4-pilotplan.md`) ble valgt 15.11.2026 og venter på at avsenderdomenet
er avklart. Det er satt på vent og gjenopptas ikke av navnebyttet. Det
navnebyttet avgjør, er rekkefølgen:

- **Felles for begge:** brukerne må logge inn på nytt når de flytter til
  `nanomol.no` uansett (§8). Kommer engangskoden *før* N4, får de én
  overgang; kommer den etter, får de to.
- **Det engangskoden trenger, og som ikke er en del av navnebyttet:**
  1. en ekte e-postadresse per konto (i dag har alle 15 bare den interne
     adressen), lagt inn og bekreftet uten å endre bruker-ID-en eller
     medlemskapene;
  2. avsender på `nanomol.no` gjennom en eksisterende e-posttjeneste
     (Peders Resend-konto har plass, uten nye kostnader), med SPF, DKIM og
     DMARC i DNS (enkelt når navnetjenerne er hos Vercel, N1b);
  3. egendefinert SMTP i Supabase Auth, norske maler med **bare koden**
     (ingen lenke, så Supabase-adressen og omdirigeringene ikke spiller
     inn), og en avveining av databehandleren under oppfølgingsplanen for
     personvern (#671);
  4. at koblingen brukernavn ↔ Auth (`auth.ousfar.invalid`) fases ut, og
     tester for hver privilegert inngang.
- **Skillet:** navne-PR-ene endrer ikke innloggingen, og
  engangskode-PR-ene endrer ikke navnet. De testes hver for seg. Samme
  bruker-ID og medlemskap bevares i begge.

**Anbefaling:** N1a–N3 gjennomføres nå. Peder avgjør om N4 skal vente til
engangskoden er klar (én overgang for brukerne), eller gå med passord og ta
engangskoden senere (§11, beslutning 1).

---

## 8. Installerte apper, økter, lokal lagring og push

- **Installerte apper (PWA):** identiteten (`id`, `start_url`, `scope`) er
  knyttet til opprinnelsen. Chromes flytting av installerte apper krever at
  begge adressene har samme registrerbare domene
  ([Chrome: Migrating the origin of an installed web app](https://developer.chrome.com/docs/modern-web-guidance/guides/pwa/migrate-web-app-origin));
  `vercel.app` står på listen over offentlige suffikser, så
  `ousfar.vercel.app` og `nanomol.no` er ulike nettsteder (V). Brukerne
  installerer på nytt fra `nanomol.no`; flyttesiden (N4) gjør det
  forståelig.
- **Økten** ligger i en informasjonskapsel for verten
  (`sb-<ref>-auth-token`, lest av `middleware.ts`) og i nettleserens lager.
  Den følger ikke med til en ny vert, og den overføres ikke på annen måte.
- **Lokal lagring:** tema, «Reduser bevegelse», måleenhet og THC-visning
  lagres også på kontoen og følger med (V, `konto:` i
  `src/domain/systemvalg.ts`, `src/enheter/Maleenhet.tsx`,
  `src/domain/thcPlot.ts`). Bare visningen av hurtigtaster
  (`far:hurtigtaster`) og spesialtegnene (`far:spesialtegn.*`) går tapt; det
  er forholdsmessig å si det i informasjonen i stedet for å bygge en
  overføring. Mellomlageret (`ousfar-mellomlager`) bygges opp igjen.
- **Pågående arbeid** (skjemaer, utkast, påbegynte fortolkninger) som
  `useBevart` tar vare på i fanens `sessionStorage` ved en oppdatering,
  hører til den gamle opprinnelsen og overføres ikke. N4 gir brukeren
  anledning til å lagre eller avslutte det før flyttesiden vises (§6, N4
  punkt 1).
- **Push** må slås på igjen på den nye adressen. Dobbeltvarsler hindres på
  serveren fra skjæringstidspunktet (N1a punkt 5, N4 punkt 2); flyttesiden
  avslutter i tillegg abonnementet i nettleseren.

---

## 9. Den gamle adressen

`ousfar.vercel.app` er en del av prosjektet så lenge prosjektet og domenet
står, og ingen andre kan ta den da. Planen:

| Periode | `ousfar.vercel.app` sider | `ousfar.vercel.app/api/*` |
| --- | --- | --- |
| N1b–N3 | Appen som før | Som før |
| N4, trinn 1 | Appen med banner om flyttingen | Som før |
| N4, trinn 2 og varig | Flyttesiden (rydder og sender videre i nettleseren) | Som før, permanent |

Prosjektet, domenet og `/api/*` fjernes aldri. Det er dokumentert i
`docs/installasjon.md` og her.

---

## 10. Det Peder må gjøre selv

Alt annet gjør agentene. Peder får en kort oppskrift i tråden når det er
hans tur.

| Nr. | Hva | Når | Omtrent |
| --- | --- | --- | --- |
| 1 | Logge inn hos Gigahost og bytte navnetjenerne for `nanomol.no` til `ns1.vercel-dns.com` og `ns2.vercel-dns.com` | N1b | 5 min |
| 2 | Bare hvis agentene ikke har tilgang: gi repoet nytt navn i GitHub (Settings → Repository name) og Supabase-prosjektet nytt navn (Project Settings → General) | N3 | 5 min |
| 3 | Gi nytt navn til de fire Claude-prosjektene og de fire ChatGPT-prosjektene og lime inn instruksene fra `docs/prosjektinstrukser.md`; sjekke at repoet er valgt i prosjektinnstillingene. Max gjør det samme for sine | N3 | 20 min |
| 4 | Installere Nanomol på egen PC og telefon, slå på varsler, og avinstallere den gamle | N4 | 10 min |
| 5 | Godkjenne teksten til brukerne | N4 | – |

## 11. Avgjørelser for Peder

1. **Skal brukerne få ny adresse og ny innlogging samtidig?** Anbefalt: ja,
   N4 venter til engangskoden er klar, hvis den kan komme innen rimelig tid;
   ellers går N4 med passord. Engangskoden er en egen bestilling (§7).
2. **Teksten til brukerne** (N4, punkt 4).

Den gamle adressen sender ikke videre på serveren; flyttesiden gjør det
etter oppryddingen (§9). Det krever ingen avgjørelse.

Tekniske valg (Vercel-prosjektets navn, rekkefølge, verktøy) tar agentene.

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
| Registrar og innehaver hos Gigahost | Ingen tilgang | N1b (Peder) |
| GitHub-hemmeligheter, -miljøer, webhooks, apper | Ikke tillatt gjennom agentenes tilgang | N3, punkt 2 |
| Om Vercels Git-kobling, Claude-prosjektenes repo-innstilling og ChatGPTs GitHub-kobling følger et nytt reponavn | Kan bare prøves ved omdøpingen | N3, punkt 2 |
| Om agentene kan gi nytt navn til repoet og Supabase-prosjektet, og endre Claude-miljøet | Krever skrivende kall | N3 |
| Hvilke MCP-koblinger som peker til `…/api/kuratering-mcp` | Konfigurert utenfor repoet | Ufarlig: `/api/*` på den gamle adressen står |
| Innholdet i skjemaet `kuratering` og datakildeskjemaene | Ikke søkt (diskbelastning) | Fag/kilde: importerte kildedata og fagtekst i arbeid, ikke appnavn i flaten |
| Hva Vercel gjør med `<navn>.vercel.app` ved omdøping | Ikke dokumentert | Unngås: prosjektet omdøpes ikke |
| At `Origin`-hodet når fram til `lagre_pushabonnement` gjennom PostgREST | Krever en kjøring | N1a, i det lokale testmiljøet |
| At `signOut({ scope: 'local' })` lar kontoens andre økter stå i den versjonen av Supabase-klienten vi har | Krever en kjøring | N4, i det lokale testmiljøet |
| Installasjon og push på iOS | Ingen enhet i skyen | N4 (Peder) |

---

## 13. Risiko og tilbakerulling samlet

| Endring | Kan rulles tilbake med PR? | Tilbakerulling | Krever Peders ja |
| --- | --- | --- | --- |
| Kode (N1a, N2, N3, N4) | Ja | Revert-PR | Nei (ordinær kontroll) |
| Migrasjoner (opprinnelseskolonne, tekster, prosjektnavn, skjæringstidspunkt) | Ja, med ny migrasjon | Additive; ingen sletting før N4 punkt 2 | Nei; sletting av gamle push-abonnementer er bare enhetsadresser |
| Navnetjenere og DNS | Nei | Sette tilbake hos Gigahost; den gamle adressen berøres aldri | Peder gjør det selv |
| Domenet i Vercel | Nei | Fjerne domenet fra prosjektet | – |
| Supabase Auth-adresser | Nei | Sette tilbake de leste verdiene | – (påvirker ikke passordinnlogging) |
| Reponavn | Nei | Gi det gamle navnet igjen | Nei, vedtatt i #720; tidspunktet avtales (N3) |
| Prosjektnavn i Claude/ChatGPT | Nei | Gi det gamle navnet igjen | Peder gjør det selv |
| Flyttesiden (banner, trinn 2) | Ja | Flagget av | Nei; teksten godkjennes av Peder (§11) |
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
