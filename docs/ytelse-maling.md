# Ytelse: prinsipper og måling

Leses før arbeid som skal gjøre appen raskere, og når ytelsen skal måles.
Her står prinsippene for ytelsesarbeid, måleverktøyet og tallene fra den
siste fulle målingen. Ytelsesplanen fra november 2026
([#499](https://github.com/peohol/nanomol/issues/499), leveransene #500–#505)
er gjennomført; [planen](https://github.com/peohol/nanomol/blob/b084910763c073a6a93ef35acf522aaac8a59299/docs/ytelse-synlig-innlasting.md) og de fulle
rapportene fra [utgangspunktet](https://github.com/peohol/nanomol/blob/b084910763c073a6a93ef35acf522aaac8a59299/docs/ytelse-maling-utgangspunkt.md) og
[sluttkontrollen](https://github.com/peohol/nanomol/blob/b084910763c073a6a93ef35acf522aaac8a59299/docs/ytelse-maling-etter.md) står i Git-historikken.

Målet er tiden til brukeren **ser relevant innhold og kan bruke siden**, ikke
hvor lenge en lasteindikator står.

## Prinsipper

Fra ytelsesplanen (#499), og gjelder fortsatt:

- **Prioritet:** tid til første meningsfulle visning og brukbar navigasjon;
  så tid fra fullført personsøk til treff; så tid til en fagsides synlige
  faginnhold; så unødig oppstartsarbeid, dupliserte kall og store kodepakker.
  Sider og paneler som ikke er synlige, skal som hovedregel ikke forsinke
  dette.
- **Ytelse endrer ikke** klinisk semantikk, tilgang eller presentasjonen
  ellers. Fortolkningen gir ikke valg eller kommentartekst før riktig
  analyttkatalog og regelgrunnlag er klart, og ingen ser et tidligere
  fagmiljøs kliniske innhold etter et bytte.
- **Kode per rute** (`React.lazy`) bare innenfor innloggingsveggen: klinisk
  innhold flyttes aldri ut av de beskyttede pakkene
  (`scripts/kontroller-vegg.mjs`), og autentiseringsporten står rundt de
  dynamiske importene.
- **Fagsider:** ufullstendige kliniske data vises aldri som fullstendige, og
  referansenumrene skifter ikke mens panelene lastes. En åpnet seksjon eller
  direktelenke henter med en gang; utsatt henting bare der målingen viser
  nytte.
- **Bakgrunnsarbeid:** kontrollen av medlemskap, rolle og arbeidsfagmiljø
  står, og gamle nettleserdata erstatter aldri en aktuell tilgangsavgjørelse.
  Ingen global kø som kan holde tilbake kliniske eller brukerstartede
  handlinger, og ingen optimalisering som skjuler feil eller gir et uriktig
  «ingenting nytt».
- **Det appen spør om av seg selv** (#1076) går ikke oftere enn brukeren kan
  merke, og ikke samtidig. Statusen i menyene (rettighetene, bjella,
  idélaget, gruppene og samtalelistene) er én **statusrunde**
  (`src/hooks/useStatussjekk.ts`): hvert femte minutt mens fanen brukes, og
  ved fokus og fanebytte høyst én gang i minuttet. Står fanen synlig uten at
  noen rører den (`bruk.ts`: tast, trykk, peker eller rulling), går runden
  hver halvtime, og med én gang fanen røres igjen. I runden spør deltakerne
  én om gangen, hver når den forrige har fått svar: databasen lukker ledige
  tilkoblinger etter et halvt minutt, så samtidige kall åpner hver sin nye,
  mens kall etter hverandre går over den samme. Ingen venter på runden. Den
  første sjekken når appen åpnes, og alt brukeren selv setter i gang, går med
  én gang og utenom runden, så dette er ingen kø for handlinger. Det som
  endres sjelden, som tilsynet med datakildene, står i samme runde, men spør
  bare når svaret er en halvtime gammelt (og i neste runde etter en feil). Bare det som må være ferskt i det brukeren kommer
  tilbake, som nødstoppen for verktøyene, sjekkes ved hvert fokus
  (`useJevnligSjekk`). En tung lesing som stoffregisteret hentes ikke på nytt
  ved et fanebytte før den er gammel. Egne endringer og dørklokkene henter
  med én gang. Tilgangen kontrollerer databasen ved hvert kall, så dette
  styrer bare hvor fersk visningen er. Det som hentes på nytt når fanen
  blir synlig igjen (favorittene og autoerstatt), står i den samme køen
  (`bakgrunnsko.ts`). Kontovalgene gjør ikke det: de samles alt til ett kall
  i samme øyeblikk (`brukerinnstillinger`), og i køen ville de blitt ett kall
  hver.
- **Måling:** ingen påstand om gevinst uten måling før og etter på samme
  maskin og data. Telemetri logger aldri brukernavn, personnavn, fritekst,
  tokener eller identifiserende søk; bare aggregater og syntetiske verdier.
- Foretrekk dokumentert forbedring framfor ny mellomlagerinfrastruktur eller
  omfattende omskriving.
- **Kode som hentes senere, merkes ikke av brukeren:** står noe på plassen
  til koden mens den hentes, har det samme høyde og tar fokuset som det
  ferdige. Rikteksteditoren (`Rikteksteditorlast.tsx`) hentes når
  nettleseren har tid til overs; åpnes et skjema før det, står den samme
  rammen, verktøyraden og teksten der (`Editorramme.tsx`), og editoren tar
  over fokuset når den kommer, om ikke brukeren har gått til et annet felt.
  Nettleserkontrollen er `src/__tests__/qa/editorplassnettleser.ts`.

## Slik kjøres den

```
npx vite-node src/__tests__/qa/ytelse.ts
```

Bare i det lokale testmiljøet ([docs/qa-testmiljo.md](qa-testmiljo.md)):
appen bygges som produksjonsbygg mot en egen Supabase i Docker, og
produksjonsdatabasen stoppes av nettleseren. Ingenting kjøres mot
produksjonen. Hele kjøringen tar omtrent to timer på testmaskinen; bruk
`YTELSE_SCENARIER` for å måle bare det en endring gjelder.

| Miljøvariabel | Standard | Hva |
| --- | --- | --- |
| `YTELSE_UT` | midlertidig mappe | Rapporten (`ytelse-rapport.md`) og rådataene (`ytelse-malinger.json`) |
| `YTELSE_GJENTAKELSER` | 5 | Gjentakelser per scenario og profil |
| `YTELSE_PROFILER` | `rask,treg` | Profilene under |
| `YTELSE_SCENARIER` | alle | `kald,varm,nyversjon,fagside,direkte,gjenbesok,fortolkning,fagmiljobytte,brukere,personsok,sql` |
| `YTELSE_PERSONER` | `50,500,5000` | Personmengdene for personsøket, «Brukere» og SQL-en; de andre scenariene bruker den midterste |
| `YTELSE_SQL_GJENTAKELSER` | 5 | Gjentakelser per SQL-kall (etter én oppvarming) |
| `YTELSE_FORTSETT` | av | Fortsetter en avbrutt kjøring i den samme `YTELSE_UT` |
| `YTELSE_BARE_RAPPORT` | av | Skriver bare rapporten på nytt fra rådataene i `YTELSE_UT` |
| `YTELSE_FOR` | av | Rådataene fra en tidligere måling (`ytelse-malinger.json`): rapporten får før og etter for hvert merke, personsøk og SQL-kall |

Filene:

- `src/__tests__/qa/ytelse.ts`: scenariene, SQL-målingen og rapporten.
- `src/__tests__/qa/ytelsesmaler.js`: måleren i siden (merkene under).
- `src/__tests__/qa/ytelsesside.ts`: siden med måleren og profilen, felles
  for målingen og etterkontrollen.
- `src/__tests__/qa/ytelseskontroll.ts`: etterkontrollen (P5) av det som ble
  raskere, under «Siste fulle måling» nedenfor.
- `src/__tests__/qa/ytelsesdata.ts`: det syntetiske datagrunnlaget.
- `src/__tests__/qa/ytelsesmal.ts`: utregningene (prøvd i
  `src/__tests__/ytelsesmal.test.ts`).
- `maleside()` i `src/__tests__/qa/testmiljo.ts`: en nettleserkontekst med
  hurtigbufferen (HTTP-cache) på. Avskjæringen de andre kontrollene bruker,
  slår den av, og da ville en varm oppstart lastet all koden på nytt.

## Hva som måles

### Merkene

Måleren legges inn i siden før appen starter. Den noterer, ved første tegnede
bilde etter en endring, når en kjent del av siden først står ferdig. Tiden
regnes fra handlingen: trykket på «Logg inn», åpningen av adressen, eller
klikket/tastetrykket som starter overgangen. Den lagrer ingen brukerdata og
sender ingenting.

| Merke | Betyr |
| --- | --- |
| `skall` | Toppmenyen med fagsøket står (brukbar navigasjon) |
| `forside` | «Åpne fortolkning» står (første meningsfulle innhold) |
| `forside_tittel` | Fagmiljøets navn står i toppmenyen (til 1.12.2026: over forsiden) |
| `forside_paneler` | Alle panelene på forsiden er hentet |
| `fagsok_svar` | Første treff i fagsøket (Ctrl + K og et stoffnavn, skrevet så snart toppmenyen står), eller feilmeldingen: første vellykkede handling |
| `fagside_navn` / `fagside_innhold` / `fagside_komplett` | Fagsidens navn; panelene hentet; ingen «Henter …» igjen (FEST, bivirkninger, kjemi og de andre kildene) |
| `fortolkning` / `fortolkning_treff` | Søkefeltet i fortolkningen; første treff i analyttsøket |
| `brukere` | Medlemslisten under Administrasjon → Brukere |
| Personsøket | Fra siste tastetrykk til det første svaret etter det (treff, «Ingen treff.» eller feil), delt i pausen før kallet, kallet (nett og database) og visningen |

For hvert merke føres også antall API-kall startet før det, koden som var
hentet (overført og utpakket), og summen av lange oppgaver (over 50 ms, da
siden ikke svarer på tastene).

### Scenariene

| Scenario | Hva |
| --- | --- |
| `kald` | Tom nettleser: innlogging, forsiden, og fagsøket |
| `varm` | Innlogget, med det appen har lagret og nettleserens hurtigbuffer: appen åpnes på nytt |
| `nyversjon` | Som `varm`, men appen bygges på nytt før den åpnes igjen: første oppstart etter at en ny versjon er lagt ut, med økten, det appen lagret og hurtigbufferen fra det forrige bygget |
| `fagside` | Fra forsiden til en fagside koblet til FEST |
| `direkte` | Direkte lenke til en fagside i en ny innlasting (varm) |
| `gjenbesok` | Fagside A, så B, så A igjen i samme økt: den andre visningen av A, og kallene den starter |
| `fortolkning` | Fra forsiden til fortolkningen, og første treff i analyttsøket |
| `fagmiljobytte` | Bytte arbeidsfagmiljø i kontomenyen (annenhver vei), til navnet og panelene står |
| `brukere` | Administrasjon → Brukere, for hver personmengde |
| `personsok` | Gruppeinvitasjon (systemarkitekt), «Legg til medlem» (systemarkitekt) og ny direktemelding (vanlig medlem), for hver personmengde: første søk, gjentatt søk, skrivefeil, aksenter og nordiske tegn, tomt treff, rask skriving, feil fra databasen, og et svar som kommer 2 s for sent mens et nytt søk er skrevet. Treffene sammenlignes, ved brukernavnet og i rekkefølge, med svaret databasen gir direkte, og et foreldet treff teller som feil selv om det bare står et øyeblikk |
| `sql` | Personsøkene i databasen med `EXPLAIN (ANALYZE, BUFFERS)`, som systemarkitekt, lokal administrator og vanlig medlem |

I tillegg leses serverens tid per kall (`pg_stat_statements`) for hvert
scenario, og for fagsiden føres referanselisten hver gang den endres: hvor
mange referanser som får et nytt nummer mens kildene kommer.

Oppstartsscenariene (`kald`, `varm`, `nyversjon`) venter til siden ikke henter
mer, og fører det den hentet fra API-et i alt: antall kall, når det siste
svaret kom, og hentingen av fagsidene til fagsøket for seg (`SOKESIDEKALL`
i `ytelsesmal.ts`: før #1099 ett kall, `les_stoffer`, appens tyngste; etter
listen over sidene og sidene i bolker, så antallet kall ikke kan sammenlignes
over det skillet, men tiden til de er hentet, kan). Det viser arbeidet som går i bakgrunnen etter at siden står.
«Ikke henter mer» (`tilRo` i `ytelsesside.ts`) er at ingen forespørsler er
ute, at ingen er sendt eller blitt ferdig på fire og et halvt sekund (lenger
enn appen høyst venter med det den utsetter til nettleseren er ledig), og at
nettleseren deretter har vært ledig uten at det kom nye. Playwrights
`networkidle` brukes ikke: den slår til ved den første pausen i innlastingen.

### Hurtigbufferen

Det lokale bygget serveres med hodene `vercel.json` gir hver sti
(`produksjonshoder` i `vite.config.ts`, `src/drift/vercelhoder.ts`). Uten en
regel der ber tjeneren nettleseren spørre på nytt for hver fil, som Vercel
gjør; en regel om lengre mellomlagring virker lokalt som i produksjonen, så
`varm` og `direkte` viser forskjellen.

Nettleseren får beholde inngangen (`assets/inngang-*.js` og `.css`, det
`index.html` selv laster) og skriftene (`.woff2`) i ett år uten å spørre
igjen (`immutable`); alt annet spør den etter på nytt. Navnene har en
sjekksum, så en ny versjon gir nye navn. Mer kan ikke beholdes: Vercel
legger hodene våre også på svaret «finnes ikke», og en eldre versjon av
koden som spør etter en fil som er borte, ville da fått nettleseren til å
huske at den mangler, også etter en tilbakerulling som legger den tilbake.
Det kliniske innholdet skal uansett innom innloggingsveggen hver gang.
Bygget stopper hvis regelen i `vercel.json` treffer mer enn dette, eller
ikke lenger treffer inngangen (`kontrollerMellomlagring` i
`src/drift/vercelhoder.ts`).

### Profilene

| Profil | Nett | Maskin |
| --- | --- | --- |
| `rask` | Lokalt, uten begrensning | Testmaskinen |
| `treg` | 80 ms ekstra per forespørsel, 10 Mbit/s ned, 5 Mbit/s opp | Fire ganger tregere (Chromiums CPU-struping) |

`rask` er det beste tilfellet og viser hva koden selv koster. `treg` ligger
nærmere en eldre arbeidsstasjon på sykehusnettet eller en mobil; den lokale
databasen har ingen nettforsinkelse, så alle tall uten profilens forsinkelse
er lavere enn i produksjonen.

## Pakkene i bygget

Hvor mye kode nettleseren må hente, holdes av byggingen selv
(`pakkekontroll` i `vite.config.ts`, regelen i `src/drift/pakkekontroll.ts`):

- **Størrelsen.** `src/drift/pakkegrenser.ts` har en grense, komprimert, for
  det som hentes før innlogging, for resten av det som må til før forsiden
  vises, og for tillegget når en fagside åpnes. Bygget skriver ut det som ble
  målt, og stopper når en grense brytes. Da hentes det nye først når det
  trengs, eller grensen heves med en begrunnelse i PR-en. Blir en del vesentlig
  mindre, senkes grensen i samme PR.
- **Det som hentes når det trengs.** En modul appen henter med `import(…)`
  (sidene i `src/sidekode.ts` og alt annet som bruker `senere`), kan ikke også
  importeres direkte av annen kode i appen. Da ville den blitt lastet med en
  gang likevel, uten at noe så feil ut. Det andre trenger fra en slik modul,
  legges i en egen, liten modul.

## Datagrunnlaget

Syntetisk og deterministisk (`ytelsesdata.ts`): det samme antallet gir de
samme personene og sidene.

- **Personer** (`ys<nr>.<initialer>`): 50, 500 og 5 000. Fordelt mellom de to
  fagmiljøene migrasjonene lager, med aktive, avsluttede og inviterte
  medlemskap, lokale administratorer, stillinger, direktemeldinger slått på
  for to av fem og blokkeringer. Navnene har æ, ø, å, aksenter, bindestrek og
  to fornavn. Kontoene lages gjennom de samme utløserne som ekte kontoer.
- **Måleboerne**: `qa-admin` (systemarkitekt, ser alle), `qa-ytelse-lokal`
  (lokal administrator) og `qa-ytelse-medlem` (vanlig medlem).
- **Fagsider**: 128 sider i produksjonens form (`PRODUKSJONSFORM` i
  `src/__tests__/hjelp/syntetiskeFagsider.ts`: 33 elementer og 31
  referanser per side, utkast som avviker fra det publiserte, ~17 600
  objektutgaver). De første 12 er koblet til et virkestoff i FEST-uttrekkene,
  så preparat- og interaksjonspanelene henter som på en ekte side.
- **Analyttkatalogen**: den migrasjonene gir (79 oppføringer i
  standardfagmiljøet).

Størrelsene står i rapporten for hver kjøring.

## Begrensninger

- Den lokale databasen er ikke Supabase Free i skyen: ingen nettforsinkelse,
  `work_mem` 4 MB (produksjonen 2 MB), og en annen maskin. Tallene er til
  sammenligning før og etter, ikke anslag for produksjonen.
- FEST kommer fra de lagrede uttrekkene gjennom mellomtjeneren, og den lokale
  databasen har ingen kjemi- eller laboratoriedata og ingen CYPinfo-katalog. Kallene
  gjøres, men svarer tomt og raskt.
- Med fem gjentakelser er p95 i praksis den største verdien.
- Testmaskinen: se miljølinjen øverst i rapporten.

## Bakgrunnskallene

Det en åpen fane spør databasen om uten at brukeren ber om noe, måles for seg
(#1076):

```sh
BAKGRUNN_UT=<fil.json> npx vite-node src/__tests__/qa/bakgrunnskallmaling.ts
```

Skriptet åpner forsiden i det lokale testmiljøet for en vanlig bruker og en
systemarkitekt, begge med gruppechat og direktemeldinger slått på, styrer
klokka i siden og teller kallene i én time, per funksjon og tabell, og det
høyeste antallet kall som var ute samtidig. En time tar et par minutter. Fem
forløp, med samme tidsplan hver gang:

| Forløp | Hva som skjer i timen |
|---|---|
| `stille` | Fanen står synlig og urørt |
| `bruk` | Pekeren flyttes i fanen hvert 2. minutt, uten fokus- eller fanebytter |
| `fokus` | Vinduet får fokus hvert 2,5. minutt (24 ganger) |
| `fokusbyger` | Tre fokus i løpet av 30 s, hvert 5. minutt (36 fokus) |
| `fanebytte` | Fanen skjules i 30 s og vises igjen, hvert 5. minutt (12 ganger) |

`BAKGRUNN_FORLOP` og `BAKGRUNN_KONTOER` velger blant dem. Tallene er kall mot
databasen og innloggingstjenesten i timen; `versjon.json`, som hentes fra
appens egen adresse, står for seg i rådataene.

Målt 20.12.2026 gjennom #1076: før (`main` `d94d67b`), etter minsteavstanden
ved fokus, tilsynet og stoffregisteret (#1097), etter at de doble oppslagene
ble fjernet (#1120), og etter statusrunden og køen (ett kall om gangen,
sjeldnere i en urørt fane). Kall i timen, og i parentes flest samtidige
(målt fra #1120):

| Forløp | Bruker: før | #1097 | #1120 | nå | Systemarkitekt: før | #1097 | #1120 | nå |
|---|---|---|---|---|---|---|---|---|
| `stille` | 178 | 178 | 167 (8) | 96 (3) | 202 | 182 | 171 (8) | 100 (3) |
| `bruk` | | | 167 (8) | 156 (3) | | | 171 (8) | 160 (3) |
| `fokus` | 370 | 274 | 251 (9) | 227 (2) | 442 | 278 | 255 (9) | 231 (2) |
| `fokusbyger` | 466 | 274 | 251 (8) | 227 (2) | 562 | 278 | 255 (8) | 231 (2) |
| `fanebytte` | 326 | 222 | 211 (12) | 199 (4) | 374 | 226 | 215 (12) | 203 (4) |

Av kallene i en urørt fane er nå 84 hjerteslaget til nanomeldingene
(`nanomeldinger_endringer`, hvert 45. sekund), og statusrunden er 12 (hver
halvtime). Før var statusrunden 96 (åtte kall samtidig hvert femte minutt).
De samtidige kallene som står igjen, er hjerteslaget og innloggingen ved
siden av køen; ved fanebytte også kontovalgene, som alt er samlet til ett
kall.

## Siste fulle måling: sluttkontrollen (#505)

Hele målingen kjørt på nytt 20.11.2026 med koden på `main` etter alle
leveransene (`91e23444`: A #516, B #515, C #513, #504 #514 og #525, og
diskusjonstrådene live #522, som ikke hører til planen), på samme maskin, med
de samme syntetiske dataene, profilene og fem gjentakelser. Hele rapporten,
med før og etter for hvert merke (`YTELSE_FOR`):
[ytelse-maling-etter.md](https://github.com/peohol/nanomol/blob/b084910763c073a6a93ef35acf522aaac8a59299/docs/ytelse-maling-etter.md) (Git-historikken). Median (p95), 500
personer der ikke annet står.

### Oppstart og første handling

| Merke | Kald, rask | Varm, rask | Kald, treg | Varm, treg |
| --- | --- | --- | --- | --- |
| `skall` = `forside` | 679 → 408 ms (−40 %) | 454 → 175 ms (−61 %) | 2,80 → 1,51 s (−46 %) | 1,92 → 1,01 s (−47 %) |
| `forside_tittel` | 801 → 544 ms (−32 %) | 588 → 206 ms (−65 %) | 2,80 → 1,51 s (−46 %) | 1,92 → 1,01 s (−47 %) |
| `forside_paneler` | 1,05 → 0,82 s (−22 %) | 1,02 → 0,50 s (−51 %) | 3,64 → 2,56 s (−30 %) | 2,89 → 2,08 s (−28 %) |
| `fagsok_svar` | 1,79 → 0,69 s (−62 %) | 1,06 → 0,95 s (−10 %) | 13,3 → 3,0 s (−77 %) | 12,3 → 3,8 s (−69 %) |

- **Kode før skallet:** 733 → 304 kB overført (2,46 → 1,02 MB utpakket) i
  kald oppstart; før panelene står 869 → 440 kB (2,92 → 1,47 MB).
- **Kall før skallet:** 27 → 24 (rask) og 39 → 27 (treg).
- p95 er like mye lavere: kald, treg 2,92 → 1,64 s for skallet og 13,6 →
  3,6 s for fagsøket.

### Fagsider

| Merke | Fra forsiden, rask | Fra forsiden, treg | Direkte lenke, rask | Direkte lenke, treg |
| --- | --- | --- | --- | --- |
| `fagside_navn` | 55 → 64 ms | 577 → 323 ms (−44 %) | 679 → 373 ms (−45 %) | 2,68 → 1,68 s (−37 %) |
| `fagside_innhold` | 139 → 162 ms | 866 → 616 ms (−29 %) | 708 → 450 ms (−36 %) | 2,94 → 1,93 s (−35 %) |
| `fagside_komplett` | (139) → 290 ms | (866) → 1,63 s | (708) → 632 ms | (2,94) → 3,06 s |

- **Referansene:** 31 av 32 fikk nytt nummer før; nå 0, i alle gjentakelser,
  begge profiler og begge veier inn. Listen vises én gang. Tellingen leser
  id-er med kolon riktig (FEST-referansene er `fest:…`); før- og etter-tallene
  er regnet på nytt med den og er de samme.
- **`fagside_komplett` er ikke sammenlignbar:** før kom merket før kallene
  til FEST og interaksjonene var startet; nå venter det på at alt er hentet.
  Det som er igjen, er rekkefølgen `les_stoff` → `les_legemidler` →
  `les_interaksjoner` (hver venter på den forrige), om lag 1 s på treg profil
  etter at innholdet står.
- Fra forsiden på rask profil er navnet og innholdet 9 og 23 ms senere: koden
  til fagsiden hentes nå når den trengs (45 kB) hvis appen ikke rakk å hente
  den mens den var ledig. På treg profil veier det mindre enn at appen ellers
  har mindre å gjøre.

### Andre overganger

| Overgang | Rask | Treg |
| --- | --- | --- |
| Forsiden → fortolkningen (søkefeltet / første treff) | 85 → 129 ms / 119 → 204 ms | 725 → 320 ms (−56 %) / 893 → 447 ms (−50 %) |
| Bytte fagmiljø: panelene | 398 → 339 ms (−15 %) | 1,01 → 1,04 s (+4 %) |
| Bytte fagmiljø: navnet | 112 → 288 ms | 412 → 904 ms |

- **Fortolkningen på rask profil** er 45–85 ms senere, fordi fagsøket nå
  gjøres klart i bakgrunnen i de samme sekundene (A, #501). Det er under det
  man merker, og på treg profil er den halvert.
- **Navnet ved fagmiljøbytte** var et feilsyn i målingen før: det nye navnet
  sto ett bilde over det forrige fagmiljøets katalog, og så ble siden tom
  til den nye katalogen var hentet (rettet i #525, fordi fortolkningen aldri
  skal vises med et annet fagmiljøs katalog). Nå står navnet og panelene
  sammen, og panelene, som er det brukeren kan bruke, kommer like tidlig
  eller tidligere.

### Personsøket og «Brukere»

Ved 5 000 personer er svaret 78–87 % raskere i alle tre søkene og begge
profiler (median og p95; gruppeinvitasjon 4,1 → 0,64 s, «Legg til medlem»
2,7 → 0,41 s, ny direktemelding 2,0 → 0,43 s, rask profil). Ved 500 personer
15–54 %. Treffene er de samme personene i samme rekkefølge som databasen gir
direkte i alle radene, også feil, sene svar og rask skriving. I databasen
(«johanssen», 5 000 personer): 1,8–6,2 s → 18–454 ms.

«Brukere»: 5 000 personer 5,0 → 2,5 s (rask) og 7,6 → 4,0 s (treg); 500
personer 715 → 542 ms (rask).
Ved 50 personer ble «Brukere» 216 → 322 ms (rask) og 619 → 796 ms (treg)
etter leveransene. Koden til vinduet hentes nå når den trengs (14 kB); for
dem som kan åpne det, hentes den derfor nå når appen er ledig (#531).
Det tok koden ut av klikket (286 og 757 ms, målt på nytt), men resten av
forskjellen er der fortsatt, og den har ingen lange oppgaver eller ekstra
kall: målingen åpner «Brukere» rett etter oppstarten, mens fagsøket hentes og
gjøres klart i bakgrunnen, og trolig er det det vinduet venter bak. Den som
åpner det noen sekunder etter innloggingen, venter ikke på det.

### Kontrollen av det som ble raskere

`npx vite-node src/__tests__/qa/ytelseskontroll.ts`, i det lokale testmiljøet
med de samme syntetiske dataene, treg profil der ikke annet står. Alle
punktene besto 20.11.2026:

| Punkt | Resultat |
| --- | --- |
| K1 Utlogging mens en fagside og FEST-svaret (3 s for sent) laster | Innloggingssiden; ingenting av fagsiden eller toppmenyen etter at de sene svarene kom |
| K2 Medlemskapet avsluttes mens appen laster | Appen stenger med beskjeden om avsluttet medlemskap etter 1,1 s; ingen fagside eller forside bak |
| K3 FEST svarer 3 s for sent | Referanselisten vises én gang og 0 referanser får nytt nummer; fra FEST blir spurt til svaret slippes, står «Henter …» hele tiden og siden er ikke komplett (sjekket hvert 0,1 s) |
| K4 FEST feiler | 0 nye numre, og siden sier «Fikk ikke hentet preparatene» |
| K5 Direkte lenke til en seksjon (`#/stoff/…/interaksjoner`) | Seksjonen står åpen og i synsfeltet |
| K6 Koden til en side lar seg ikke hente (som etter en oppdatering) | Appen henter den på nytt, og gruppesiden vises i stedet for en tom side |
| K7 Fagsøket med tastaturet rett etter innlogging | Ctrl + K, navnet, pil ned og Enter åpner riktig fagside |
| K8 Mobil (412 px) | Ingen vannrett rulling på forsiden eller fagsiden |
| K9 Navnene på forsiden ved 5 000 personer | 1 000 av 5 004 profiler hentes; resten får navnet «Noen» (fantes før planen, #530). Rettet etterpå: profilene slås opp etter id for dem som vises (`src/auth/profilkort.ts`), og K9 krever nå at ingen står som «Noen» |

Ellers:

- **Innloggingsveggen:** byggingen kontrollerer at all kode som ikke er
  ført opp som åpen, ligger bak veggen (`scripts/kontroller-vegg.mjs`), og
  `veggkontroll.test.ts` prøver at den svarer 401 uten gyldig økt.
- **Fagmiljøbytte:** hvert bytte i målingen venter på det nye fagmiljøets
  navn og paneler (20 bytter, annenhver vei), og `fagmiljobytte.test.tsx`
  prøver at arbeidsflaten aldri vises med det forrige fagmiljøets katalog.
- **Kliniske verdier og omregninger:** fortolkningen er med fra start og ble
  ikke endret av leveransene; reglene og omregningene prøves i `npm test`.
  Referansenumrene: K3, K4 og målingen (0 nye numre).
- **Raske søk:** personsøket ga riktige treff i alle radene, også ved rask
  skriving og sene svar på et gammelt søk.
- De eksisterende nettleserkontrollene ble kjørt på nytt (listen står i
  PR-en).

### Uendret, tregere og videre arbeid

- **Ingen tiltak er fjernet:** hvert tiltak har en målbar gevinst der det
  var ment. Kostnadene er små og står over: fortolkningen på rask profil
  (+45–85 ms), fagsiden fra forsiden på rask profil (+9 og +23 ms) og
  «Brukere» ved 50 personer.
- **Målene i planen** er nådd, med ett unntak: «Brukere» ved 500 personer
  på rask profil ble 715 → 542 ms (−24 %), så vidt over målet på 540 ms.
- **Uendret:** fagmiljøbytte på treg profil (panelene 1,01 → 1,04 s, innenfor
  støyen), og fagsøket i varm oppstart på rask profil (−10 %, p95 uendret).
- **Videre arbeid:** rekkefølgen `les_stoff` → `les_legemidler` →
  `les_interaksjoner` på fagsidene (om lag 1 s av `fagside_komplett` på treg
  profil). Navnene ved over 1 000 synlige profiler er rettet (#530).
