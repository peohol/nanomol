# Nettleserkontroller: lokalt testmiljø og vern for produksjonen

Gjelder skript som starter appen i en automatisert nettleser (Playwright):
`src/__tests__/qa/appkontroll.ts`, målingen `src/__tests__/qa/maling.ts`,
ytelsesmålingen `src/__tests__/qa/ytelse.ts` og etterkontrollen
`src/__tests__/qa/ytelseskontroll.ts`,
P0-driveren `scripts/verktoy-p0-app.mjs` og nye skript av samme slag. Vanlige
`npm test` berøres ikke.

## Regelen

- **Omfattende kontroller kjøres lokalt**, mot en egen database. Det er
  standard: skriptene starter det lokale testmiljøet selv.
- **Produksjonen** (den publiserte appen) brukes bare til en kort, begrenset
  kontroll, og bare når den velges uttrykkelig med `QA_PRODUKSJON=ja`.
  Forhåndsvisninger på Vercel bruker den samme databasen og kontrolleres ikke
  automatisert.
- Nye skript bruker `apneTestmiljo()` i `src/__tests__/qa/testmiljo.ts` i
  stedet for å starte Playwright og logge inn selv. Da gjelder vernet
  nedenfor av seg selv.
- **Håndheves i `npm test`** (`src/__tests__/qa/nettleservern.test.ts`): bare
  `testmiljo.ts` får laste Playwright (eller Puppeteer) eller starte Chromium,
  og de navngitte skriptene over, også P0-driveren, må finnes og bruke
  `apneTestmiljo()`. Et skript som styrer nettleseren selv, gjør CI rød
  og kan ikke slås sammen.
- **Hver natt** kjøres noen få av kontrollene i GitHub Actions, i det samme
  lokale testmiljøet og aldri mot produksjonen (`npm run nettleserkontroll`,
  [testing.md](testing.md), «Nattlig nettleserkontroll»). Et skript tas inn i
  lista der når det går grønt mot `main`.

## Kjøring

```
npx vite-node src/__tests__/qa/appkontroll.ts                 # lokalt (standard)
npx vite-node scripts/verktoy-p0-app.mjs                      # lokalt (standard)
QA_PRODUKSJON=ja npx vite-node src/__tests__/qa/appkontroll.ts  # begrenset, mot APP_URL
npm run qa:lokal                                              # bare miljøet, til Ctrl+C
npm run qa:lokal -- stopp                                     # stopper den lokale databasen
```

`APP_URL` alene velger ikke produksjonen: skymiljøet har den satt til den
publiserte appen for andre formål.

Innloggingen i produksjonen bruker `BOOTSTRAP_ADMIN_EMAIL` når den er satt,
ellers `BOOTSTRAP_ADMIN_USERNAME`, med `BOOTSTRAP_ADMIN_PASSWORD`. Passordfeltet
tar begge, også etter at kontoen har fått OUS-adressen sin. I modus
`overgang` velger kontrollen passordet med knappen på innloggingssiden; i
modus `kode` finnes ingen passordvei, og kontrollen stopper
(`docs/innlogging.md`).

`src/__tests__/qa/adressekontroll.ts` er den korte kontrollen av én publisert
adresse (innlogging, direktelenke, manifest og tjenestearbeider, og et
API-kall), kjørt én gang per adresse med `QA_PRODUKSJON=ja` og `APP_URL`
satt til adressen (docs/nanomol-navnebytte.md, «Begge adressene»). Lokalt hoppes
API-kallet over.

Med `QA_PRODUKSJON=ja` godtas bare adressene i `PRODUKSJONSVERTER`
(`trafikkvakt.ts`), som er de to publiserte adressene i `PRODUKSJONSADRESSER`
(`supabase/functions/_delt/identitet.ts`): `https://nanomol.no` og
`https://ousfar.vercel.app`, over HTTPS, uten port eller brukernavn i
adressen. Alt annet, også `http://`, fremmede domener og
forhåndsvisninger på Vercel (mønsteret i adressene deres kan etterlignes),
avvises før nettleseren åpnes og før administratorpassordet brukes. Sender
siden nettleseren videre til en annen adresse før innloggingen, stopper
kjøringen uten at passordet skrives inn.

## Det lokale testmiljøet (`lokalmiljo.ts`)

- Supabase i Docker (CLI-en i fast versjon), bygd av de samme migrasjonene som
  testdatabasen kjører (`src/__tests__/hjelp/migrasjonskjoring.ts`): uten dem
  som bare kan kjøres i produksjonen og uten bivirkningsimportene for fagsider
  en ny database ikke har. Databasen gjenbrukes til migrasjonene endres.
- En syntetisk administrator, `qa-admin`, med et tilfeldig passord som bare
  ligger i miljømappen (`$TMPDIR/ousfar-qa-lokal`). Den er også lokal
  administrator og, i den tomme databasen, systemarkitekt
  (`docs/fagmiljoer.md`, «Myndighet over kontoer»).
- Appen bygges hver gang mot den lokale databasen og serveres på
  `127.0.0.1:4173`, som produksjonsbygg (`NODE_ENV=production`, ellers arver
  den `development` fra `vite-node`). Innloggingsveggen på Vercels kant finnes
  ikke lokalt. Tjeneren svarer med hodene `vercel.json` gir stien
  (`src/drift/vercelhoder.ts`), så sikkerhetshodene og mellomlagringen i
  nettleseren er som i den publiserte appen.
- Den lokale databasen har ingen FEST-kopi og ikke fagsidene fra produksjonen.
  En mellomtjener foran Supabase (`127.0.0.1:4174`) svarer på `les_legemidler`
  fra de lagrede FEST-uttrekkene (`src/data/verktoy/fest-*.json`), de samme som
  den lokale kjøringen av forløpene bruker, med kontrolltidspunktet satt til nå.
  Alt annet går til den lokale databasen, også `les_sideinteraksjoner`: en
  fagside viser derfor preparatene, men ingen interaksjoner.
- **Sanntiden (Realtime) står på** (gruppechatten, `docs/gruppechat.md`).
  Mellomtjeneren sender WebSocket-oppgraderingene rett videre, så appen når
  den gjennom samme adresse som resten.
- `npx vite-node src/__tests__/qa/gruppechatsanntid.ts` kontrollerer sanntiden
  i gruppechatten uten nettleser: to syntetiske medlemmer (`qa-chat-ada`,
  `qa-chat-bo`, nye tilfeldige passord hver gang) utveksler meldinger gjennom
  dørklokken, samtalelista teller de uleste til de er lest (bjella får ingen
  chatvarsler, D4b), og den som fjernes fra gruppen, får ingen flere
  hendelser, mister samtalen fra lista og stenges ute. Bryteren for chatten slås på i den lokale databasen mens den
  går, og settes etterpå tilbake slik migrasjonene satte den
  (`slaPaFunksjoner()` i `lokalmiljo.ts`, som alle chatkontrollene bruker).
- `npx vite-node src/__tests__/qa/diskusjonssanntid.ts` kontrollerer sanntiden
  i diskusjonene uten nettleser (`docs/diskusjoner.md`, «Sanntiden»): to
  syntetiske brukere (`qa-chat-ada`, `qa-chat-bo`) lytter på dørklokken med
  den samme lyttingen som appen, på en felles side og i en gruppe, og den som
  fjernes fra gruppen, får ingen flere hendelser og når ikke tråden.
  `npx vite-node src/__tests__/qa/diskusjonsnettleser.ts` er
  nettleserkontrollen: Bos kommentar og nye tråd kommer opp hos Ada uten at
  siden lastes, og boblen får merket for noe nytt med menyen lukket.
  `QA_SKJERMBILDER=<mappe>` lagrer skjermbildene.
- `npx vite-node src/__tests__/qa/editorplassnettleser.ts` er
  nettleserkontrollen av plassen rikteksteditoren står på mens den hentes:
  tekstskjemaet på en fagside og kommentarfeltet i en diskusjon, på PC og
  mobil, åpnes med editoren hentet på forhånd og med hentingen holdt igjen;
  plassen er like høy, og fokuset står der det ville stått og følger med til
  editoren, men ikke fra et felt brukeren har flyttet seg til.
- `npx vite-node src/__tests__/qa/gruppechatnettleser.ts` er
  nettleserkontrollen av gruppechatten (`docs/p7-testplan.md`, N1–N10): Ada og
  Bo i hver sin nettleserkontekst, med de samme syntetiske kontoene og
  bryteren på mens den går. `QA_SKJERMBILDER=<mappe>` lagrer skjermbildene.
  Flere brukere samtidig går gjennom `brukerside()` i `testmiljo.ts`, som bare
  finnes lokalt.
- `npx vite-node src/__tests__/qa/overforingflyt.ts` er kontrollen av
  overgangen til OUS-adresser og tilbakeføringen mot ekte Auth og Mailpit
  (`docs/innlogging.md`, «Overgangen»); den overfører alle kontoene i planen
  i det lokale miljøet og fører dem tilbake etterpå.
- `npx vite-node src/__tests__/qa/innloggingsguide.ts` lager
  innloggingsguiden for medarbeiderne (PDF, #780): skjermbilder av
  engangskoden på PC og mobil, tilgangsnøkkelen på mobilen og innloggingen
  på PC-en med mobilen, med den syntetiske kontoen Testo Testesen. Teksten
  står i `innloggingsguideTekst.ts`, oppsettet i `guidePdf.ts`;
  bildene og PDF-en legges i `GUIDE_MAPPE` (standard `/tmp/innloggingsguide`).
- `npx vite-node src/__tests__/qa/kalenderguide.ts` lager brukerveiledningen
  for personalkalenderen (PDF, #794, oppdatert i #1005): visningene, filtrene,
  statuser og aktiviteter, perioder, gjentakelser, kalenderabonnementet,
  varsler og forsiden. Hurtigtastene under «Godt å vite» leses fra
  `VISNINGER` og `AKTIVITETSVISNINGER`. Sandkasse er et testmiljø
  der ekte kontoer ikke blir medarbeidere, så skriptet bygger det eget,
  oppdiktede fagmiljøet «Eksempellaboratoriet» i den lokale databasen
  (`kalenderguideData.ts`: Testo Testesen og syv syntetiske kolleger,
  pilotmigrasjonene kjørt på nytt for fagmiljøet med `kjorMigrasjon`).
  Planen følger i dag, men det veiledningen legger inn, havner i
  eksempeluka (`eksempeluka()`): den første uka fra neste som, med de to
  etter, er uten helligdager og viser de tre onsdagene i samme måned, så
  skriptet virker hele året (#1003).
  Teksten står i `kalenderguideTekst.ts`, oppsettet er det felles
  `guidePdf.ts`, som krymper bildene på en side med mye tekst til siden
  får plass; bildene og PDF-en legges i `GUIDE_MAPPE` (standard
  `/tmp/kalenderguide`).
- `npx vite-node src/__tests__/qa/innloggingnettleser.ts` er
  nettleserkontrollen av innloggingen med engangskode, «Hold meg innlogget»
  og grensen på tolv timer (`docs/innlogging.md`), på PC og som mobil. Sider
  som ikke er logget inn, eventuelt med det en lukket nettleser hadde lagret,
  går gjennom `tomside()` i `testmiljo.ts`, som bare finnes lokalt.
- `npx vite-node src/__tests__/qa/chatmenynettleser.ts` er nettleserkontrollen
  av chatmenyen (`docs/gruppechat.md`, «Chatmenyen»): boblen og de uleste,
  at det å åpne menyen ikke merker noe som lest, utkast som følger med til
  `#/chat`, Escape, parkering under hovedmenyen, plassen sammen med
  diskusjonsmenyen, mobil og mørk modus, fagmiljøets egen chat, og at den som
  fjernes, stenges ute.
  Samme kontoer og bryter som over, og `QA_SKJERMBILDER=<mappe>`.
- `npx vite-node src/__tests__/qa/direktemeldingnettleser.ts` er
  nettleserkontrollen av direktemeldingene
  (`docs/direktemeldinger-personvern.md`): bryterne av fra starten, «Ny chat»
  og søket, sanntid begge veier, låst linje når mottakeren slår av,
  blokkering i en åpen fane, aktivitetsprikken, tap av tilgangen til Nanomol,
  mobil og mørk modus, og fanen Chat i Innstillinger. Samme kontoer; bryterne for chatten og
  direktemeldingene står på i den lokale databasen mens den går, og valgene,
  blokkeringene og samtalen mellom de to fra før slettes først.
- `npx vite-node src/__tests__/qa/nanomeldingernettleser.ts` er
  nettleserkontrollen av nanomeldingene (NM1–NM19, #972): panelet på forsiden,
  de to fanene med hver sin teller, lesing først når meldingen har stått i
  bildet, sanntid mellom to brukere, utkast, skriving og formatering,
  reaksjoner, svar, endring og sletting, rulling og uleste, en avvist melding,
  det store vinduet, × og + på panelet, mobil med skjermtastatur, levetiden i
  en åpen klient, langt fagmiljønavn i mørkt utseende, og tilgang som tas mens
  appen er åpen. Samtalene er syntetiske, med et oppdiktet fagmiljø som bare
  finnes i den lokale databasen. `QA_SKJERMBILDER=<mappe>` lagrer bildene.
- `npx vite-node src/__tests__/qa/endringsloggnettleser.ts` er
  nettleserkontrollen av endringsloggen (`docs/endringslogg.md`, «Slik får
  appen loggen»): ingen side av loggen hentes før den åpnes, den viser de ti
  nyeste med fokus på den øverste, og «Vis flere» med tastaturet henter ti til
  og flytter fokuset til den første av dem, på PC, mobil og i mørk modus. Bare
  administratoren; `QA_SKJERMBILDER=<mappe>`.
- `npx vite-node src/__tests__/qa/knappenettleser.ts` er nettleserkontrollen
  av knappene (`docs/designsystem.md`, «Knapper»): «Gå til
  gruppeoversikten», «Til gruppen», «Tilbake til …» og de andre handlingene
  som før så ut som lenker eller tekst, har flate eller kant og ingen strek
  under, på PC, mobil og i mørk modus, mens menyvalgene i hovedmenyen (også
  «Hele stoffregisteret») er menyvalg uten flate.
- `npx vite-node src/__tests__/qa/gruppesymbolnettleser.ts` er
  nettleserkontrollen av gruppesymbolene (`docs/fagmiljoer.md`,
  «Gruppesymbolet»): Ada som ansvarlig velger en emoji og laster opp et bilde
  i gruppeinnstillingene, tekst avvises, Bo ser symbolene i chatmenyen, i
  hodet på gruppechatten og i gruppeoversikten (også mobil og mørk modus), og
  å fjerne bildet gjør at medlemmet ikke når det lenger. Samme kontoer og bryter som chatmenyen.
- `npx vite-node src/__tests__/qa/sidetoppnettleser.ts` er
  nettleserkontrollen av sidetoppen (#667, `docs/designsystem.md`,
  «Toppmenyen»): en konto med bare ett fagmiljø (`qa-sidetopp-vanlig`) ser
  ingen fagmiljøknapp og intet fagmiljønavn, forsiden og kalenderen begynner
  rett under toppmenyen, + («Legg til panel») står under panelene, og
  systemarkitekten bytter fagmiljø fra ikonet og navnet foran kontoen; på
  mobil (390 og 320 px) og i mørkt tema er knappen bare ikonet, uten
  sidelengs rulling. `QA_SKJERMBILDER=<mappe>` lagrer skjermbildene.
- `npx vite-node src/__tests__/qa/hovedmenynettleser.ts` er
  nettleserkontrollen av den hierarkiske hovedmenyen (`docs/navigasjon.md`,
  «Hovedmenyen»): ingen stoffliste i siden før menyen åpnes, strukturen for
  systemarkitekten og for en vanlig bruker (`qa-meny-vanlig`), Fag ›
  Stoffregister med søket, kategoriene med og uten underkategoriene, ett
  rulleområde og ingen vannrett rulling, rulleplassen etter Tilbake, at et
  valg lukker menyen og legger bare siden i historikken, piltastene og
  fokuset, vinduene under Apputvikling og Administrasjon, en direktelenke,
  mørkt tema, og en liten telefon stående og liggende.
  `QA_SKJERMBILDER=<mappe>` lagrer skjermbildene.
- `npx vite-node src/__tests__/qa/menynettleser.ts` er nettleserkontrollen av
  menyene (D6): toppmenyen uten idéer og administrasjon, hovedmenyen med
  undermenyene for en systemarkitekt og for en vanlig
  bruker (`qa-meny-vanlig`), administrasjonens vinduer, Escape og fokus,
  kontomenyen og Innstillinger, oversikten over endringsforslag, dokken og
  hovedmenyen på mobil, og mørkt tema. `QA_SKJERMBILDER=<mappe>` lagrer
  skjermbildene.
- `npx vite-node src/__tests__/qa/personalnettleser.ts` er
  nettleserkontrollen av inngangen til personalkalenderen (#606,
  `docs/personal.md` §8.8): en vanlig bruker (`qa-personal-vanlig`), også i
  Sandkasse, og systemarkitekten i et fagmiljø uten funksjonen ser ingen
  Personal i menyen, `#/personal` er «Siden finnes ikke», og koden til
  personalsiden hentes ikke; etter bytte til Sandkasse står Kalender under
  Personal, siden viser fanene (fagmiljøet står i toppmenyen), og koden hentes først da; en
  direkte adresse til en fane, og bytte tilbake. Skriptet lager et syntetisk
  Sandkasse lokalt (testmiljø, migrasjonen `personal_utproving`).
  `QA_SKJERMBILDER=<mappe>` lagrer skjermbildene.
- `npx vite-node src/__tests__/qa/personalkalendernettleser.ts` er
  nettleserkontrollen av selve personalkalenderen (P3, #631): visningene og
  hurtigtastene, statusboblen, angre og gjør om, overtakelse, dra og slipp,
  bare tastatur, sanntid i en annen fane og angre over en annens endring,
  «Vis som» kollega med egne statuser, filtrene etter ny innlasting, smal
  skjerm med berøring og bunnark, og lyst og mørkt tema, uten at siden noen
  gang blir bredere enn vinduet. Samme syntetiske Sandkasse som over (felles
  hjelpere i `personalhjelp.ts`); registreringene fra neste uke fjernes før
  og etter. `QA_SKJERMBILDER=<mappe>` lagrer skjermbildene.
- `npx vite-node src/__tests__/qa/personalgjentakelsenettleser.ts` er
  nettleserkontrollen av de gjentakende statusene (#701, G1–G9,
  `docs/personal-aktiviteter.md` §2.3 og §9.3–9.4): «Gjenta …» i
  statusboblen hver uke til horisonten, de opptatte datoene før noe lagres,
  «Bare denne dagen», «Stopp» for denne og alle fremtidige, «Vis som» kollega,
  smal skjerm med berøring i mørkt tema, «Endre gjentakelsen» med ny status
  og merknad, «Angre» i meldingen og listen «Gjentakelser». Samme syntetiske Sandkasse som over,
  med funksjonen `personal-gjentakelser` på utprøving; seriene og
  registreringene fra neste uke fjernes før og etter.
  `QA_SKJERMBILDER=<mappe>` lagrer skjermbildene.
- `npx vite-node src/__tests__/qa/personalaktivitetnettleser.ts` er
  nettleserkontrollen av de felles aktivitetene (#701, AK1–AK6,
  `docs/personal-aktiviteter.md` §4): «Ny aktivitet» hver uke i fanen
  «Aktiviteter», raden i uka og tidslinjen med forklaringen, titlene i
  måneden og seksjonen i dagen, «Bare denne dagen» fra kalenderen, «Dagens
  aktiviteter» på forsiden, at alt er borte når funksjonen slås av, og smal
  skjerm med berøring i mørkt tema. Samme syntetiske Sandkasse som over,
  med funksjonen `personal-aktiviteter` på utprøving og «Vis som» Alma
  (i et testmiljø angår aktivitetene den «Vis som» viser); aktivitetene
  kontrollen lager («QA …») og loggen for dem fjernes før og etter.
  `QA_SKJERMBILDER=<mappe>` lagrer skjermbildene.
- `npx vite-node src/__tests__/qa/personalaktivitetoversiktnettleser.ts` er
  nettleserkontrollen av fanen «Aktiviteter» og forsidepanelene etter
  forbedringsrunden (#701, AO1–AO6, `docs/personal-aktiviteter.md` §10.2):
  kategoriene som segmenter med piltastene, beskrivelsene med «Vis mer»
  som ikke åpner vinduet, «Administrer» (uten «Vis som», som ikke arver
  administratorens myndighet), «Ukens aktiviteter» med aktivitetene i dag
  (før #1007 «Dagens aktiviteter»), større skrift og mørkt tema, og smal
  berøringsskjerm uten sidelengs rulling. Samme syntetiske Sandkasse og
  «Vis som» Alma som over; aktivitetene («QA …») lages gjennom det samme
  kallet som appen bruker og fjernes før og etter.
  `QA_SKJERMBILDER=<mappe>` lagrer skjermbildene.
- `npx vite-node src/__tests__/qa/personalaktivitettilgang.ts` er
  nettleserkontrollen av hvem som kan endre en aktivitet under «Vis som»
  (#701, AT1–AT5, `docs/personal-aktiviteter.md` §10.1): en aktivitet laget
  «som» Alma åpnes som ren lesevisning «som» Jonas, også på smal skjerm med
  berøring i mørkt tema, mangler i «Administrer», og direkte kall til
  serveren med nettleserens økt (endre, slette, angre) avvises uten at noe
  endres; «som» Alma igjen kan den endres. Samme Sandkasse og opprydding
  som over.
- `npx vite-node src/__tests__/qa/personalaktivitetseditornettleser.ts` er
  nettleserkontrollen av aktivitetseditoren og den felles
  gjentakelsesdialogen (#701, E1–E8, `docs/personal-aktiviteter.md` §10.3):
  fire bolker med «Hele dagen» valgt og hele datoen synlig, personpillene
  gruppert etter stilling med avmerking, med pekeren og tastaturet, lagret
  heldag med personene, redigering med tallfeltene i «Tilpasset …» og
  fokuset tilbake, at underdialogen lukkes for seg uten å miste det
  ulagrede, den samme dialogen fra statusenes «Gjenta …», større skrift, og
  smal skjerm med berøring i mørkt og lyst tema, og en passert aktivitet
  med lang beskrivelse som eieren (utenfor målgruppen) legger inn på en dato
  som har passert og endrer fra «Administrer», og som leseren (fra
  kalenderen) bare får lese, med hele teksten (§13). Samme Sandkasse, «Vis som»
  Alma og opprydding som over; statusen prøven setter, fjernes igjen.
  `QA_SKJERMBILDER=<mappe>` lagrer skjermbildene.
- `npx vite-node src/__tests__/qa/personalvisningsdetaljer.ts` er
  nettleserkontrollen av de øvrige kalenderforbedringene i forbedringsrunden
  (#701, E1–E7, `docs/personal-aktiviteter.md` §10.4): profilbildet i
  månedens statuskort og ved navnet i tidslinjen med initialene som reserve, like
  sidemarger i tidslinjen (også med chatpanelet åpent, og chatboblen aldri over
  rutenettet), dagens kontur i uka når i dag er siste viste dag (med og uten
  aktivitetsraden, kontrollert i pikslene) og datopillen ved peker og fokus
  i lyst og mørkt tema, og smal skjerm med berøring og større skrift, og
  (E11) rammens avrundede hjørner øverst når siden er rullet og
  overskriftene står fast, kontrollert i pikslene, også med skalering 1,5,
  2 og 3 uten en stripe av radene over streken (#1000). Samme
  syntetiske Sandkasse som over. Profilbildet i måneden prøves på
  referentpiller, siden måneden bare viser de fremhevede oppgavene med navn
  (#843, #889). I E4 er dagens dato fredag og søndag i neste uke, satt
  som serverens dato for Sandkasse: forløpet erstatter `personal.i_dag`
  bare i den lokale databasen og setter den opprinnelige fra migrasjonen
  tilbake etter punktet og når det starter. Kalenderen bruker den seneste av
  nettleserens og serverens dato, så nettleserens klokke står urørt (stilt
  fram ser innloggingen utløpt ut, stilt bakover gjelder serverens dag), og
  E4 er grønn hvilken ukedag det er (#889). Et testmiljø har bare syntetiske medarbeidere
  uten konto, så profilbildet er et tegnet bilde lastet opp til den
  syntetiske kontoen `qa-bilde-vera`, og nettleseren får stien til det for
  Alma Berg i svaret fra `personal_grunnlag`. Statusene den legger inn og
  bildet fjernes før og etter. `QA_SKJERMBILDER=<mappe>` lagrer
  skjermbildene, `QA_PUNKT=E4` kjører bare punktene som begynner slik.
- `npx vite-node src/__tests__/qa/personallasting.ts` er
  nettleserkontrollen av innlastingen og mellomlageret (#898, LA1–LA5,
  `docs/personal.md` §8.7): kalenderen vises igjen med en gang etter
  forsiden, uten «Henter kalenderen» og uten nye kall etter månedene eller
  forløpene, og tidslinjen står der den sto når en annens endring hentes i
  bakgrunnen; en egen endring står med en gang i «Dagen i dag» mens alle
  kall til personalfunksjonene holdes igjen i 4 s; «Vis som» Alma og
  tilbake henter kalenderen for den nye visningen; og en oppdatering som
  feiler, lar «Dagen i dag» stå med den rolige beskjeden og «Prøv igjen», i
  lyst og mørkt tema; og kan grunnlaget ikke hentes på nytt når kalenderen
  vises igjen, låses siden uten kalender og faner til «Prøv igjen» lykkes.
  Sidene byttes med adressen inne i appen, som et klikk,
  så mellomlageret i minnet står. Samme syntetiske Sandkasse som over;
  registreringene fra i dag og utover fjernes før og etter.
  `QA_SKJERMBILDER=<mappe>` lagrer skjermbildene.
- Forbedringsrunden for kalenderen (#897) har ett forløp per del og ett for
  samspillet, alle i den syntetiske Sandkasse som over, med
  `QA_SKJERMBILDER=<mappe>` og `QA_PUNKTER=<koder>`:
  `personallasting.ts` (LA, over), `personaltasternettleser.ts` (TA1–TA8:
  Escape-rekkefølgen og håndverktøyet med mellomrom, #899),
  `personalperiodesomenstatus.ts` (PS1–PS6: en periode endres, fjernes og
  velges som én status, #900), `personalegenradnettleser.ts` (MR1–MR5: egen
  rad øverst og fremhevet, #901), `personalfullsidenettleser.ts` (FS1–FS8:
  ett loddrett rulleområde, fullsidevisningen, radene som fyller høyden og
  den vertikale zoomen, #902) og `personalforbedringsrunde.ts` (FR1–FR6:
  sluttkontrollen av samspillet; forsiden og tilbake med zoom og andres
  endringer i bakgrunnen, ett Escape per handling med skuffen, flervalget,
  mellomrom og fullsidevisningen, en periode over årsskiftet endret og
  fjernet med Angre/Gjør om, «Vis som» kollega i fullsidevisningen, og ett
  rulleområde i høyt og lavt vindu og på mobil).
- `npx vite-node src/__tests__/qa/personalnavigasjonnettleser.ts` er
  nettleserkontrollen av navigasjonen i Personal (#925, NV1–NV6,
  `docs/personal.md` §8.8): menyen under Personal med de samme sidene som
  fanene, for administratoren og en kollega i «Vis som»; «Tilbake til
  forsiden» og fanebytter uten nye oppføringer i historikken; tidslinjen på
  samme dato etter en fagside og forsiden, og `#/personal` til siden man
  sist var på; de eldre adressene under `#/kalender`; mobil i mørkt tema;
  og ingen feil i konsollen.
- `npx vite-node src/__tests__/qa/personaltidslinjenettleser.ts` er
  nettleserkontrollen av tidslinjen (#894, TL1–TL6,
  `docs/personal-design.md` §4): årstallet i hjørnet, januar med årstallet
  og linjen ved årsskiftet i lyst og mørkt tema; sammenhengende rulling
  fremover og bakover over årsskiftet med styreflaten, målt i hver
  bilderute, uten hopp og uten «Henter kalenderen» mens vinduet flyttes;
  hurtignavigasjonen til en måned i et annet år og «I dag» tilbake; at
  dagen ved venstre kant står når en status endres, når en annen endrer
  kalenderen og når Helg skjules og vises; smal berøringsskjerm i mørkt
  tema; og ingen feil i konsollen. Periodegestene over årsskiftet står i
  `personalgenerelleperiodergester.ts` (GP5g), og Forrige/Neste over
  årsskiftet i `personalvisningsdetaljer.ts` (E9). Samme syntetiske
  Sandkasse som over; registreringene rundt nyttår og visningsvalgene
  fjernes før og etter. `QA_SKJERMBILDER=<mappe>` lagrer skjermbildene,
  `QA_PUNKTER=TL2,TL4` kjører bare de punktene.
- `npx vite-node src/__tests__/qa/personalukeagenda.ts` er nettleserkontrollen
  av «Ukens aktiviteter» og fanen «Min plan» (#1007, UA1–UA6,
  `docs/personal.md` §8.8): en travel uke i halv bredde med «I dag»,
  sammenfoldede dager, «Vis N til» og detaljene; en nesten tom uke der en
  status fra en aktivitet bare står som aktiviteten; ferie over årsskiftet
  én gang; «Neste vakt»; en pågående ferie som ikke havner under «Tidligere i
  uken»; mobil og mørkt tema uten sidelengs rulling; og «Min plan» med «Bare
  vakter» og den gamle adressen. Syntetiske Alma Berg og Jonas Vik i Sandkasse
  med «Vis som»; registreringene og aktivitetene («QA …») fjernes før og
  etter. `QA_SKJERMBILDER=<mappe>` lagrer skjermbildene.
- `npx vite-node src/__tests__/qa/personalarbeidsforlop.ts` er det
  sammenhengende arbeidsforløpet (P7b, A1–A18): kollegaen registrerer
  fravær, vaktplanansvarlig lager forslag, justerer kladden, ser vurderingen
  og vaktbelastningen og publiserer, kollegaen ser vaktene i kalenderen,
  «Min plan» og på forsiden, et vaktbytte med Angre, og varselvalgene;
  én gang med mus, én gang med bare tastaturet og én gang på smal skjerm med
  berøring (også flytting med langt trykk) i lyst og mørkt tema. Den berører
  bare det den selv legger inn, og setter publisert omfang, «Vis som» og
  administratorens varselvalg tilbake (A18). Perioden er mandag–fredag i den
  første hele arbeidsuka etter i dag uten helligdag og innenfor én måned
  (`arbeidsuke.ts`, med egen test), så kjøringen er den samme uansett ukedag,
  og navigeringen dit er et kjent antall steg som kontrolleres ett for ett.
  `QA_PUNKTER=A9` kjører bare gjennomgangen med punktet, og
  `QA_AVBRYT_ETTER=A2` avbryter kjøringen med vilje etter punktet, så
  ryddingen kan kontrolleres etter et avbrudd. Hver gjennomgang begynner med
  administratorens påminnelser i Sandkasse fjernet og varselvalgene for
  kalenderen av, og uten registreringer og datolåser i Sandkasse i perioden;
  det som sto fra før, settes tilbake til slutt. Før noe endres,
  kontrolleres testforutsetningene: ingen kladd i Sandkasse, pilotoppsettet
  D0–D4, og de syntetiske medarbeiderne fra `*_personal_utproving.sql` med
  de samme kvalifikasjonene og uten vaktandel. Er en ikke oppfylt, begynner
  ikke kjøringen, og den sier hvilken. Smal skjerm går med bare berøring.
- `npx vite-node src/__tests__/qa/helhetnettleser.ts` er den helhetlige
  kontrollen fra D7 (#473): forsiden (panelene, tilpasningen rett på siden
  og at den følger kontoen til en ny maskin, feil i ett panel, fagmiljøbytte
  uten gamle data, bjella), at «Åpne fortolkning» virker før panelene har svart,
  navigasjonen (Escape i fortolkningen og over den, nettleserens tilbake og
  fram, inngangsveien, de gamle adressene), gruppene (invitasjoner, siste
  aktivitet, arbeidsflaten med ulagret tekst, arkivert gruppe), at en som
  ikke er med, ikke ser noe, og nettbrett og mobil i lyst og mørkt tema uten
  siderulling. Syntetiske kontoer `qa-d7-ada`, `qa-d7-bo` og `qa-d7-cy`;
  bryterne for chatten og direktemeldingene står på mens den går
  (`slaPaFunksjoner()`).
- `npx vite-node src/__tests__/qa/ytelse.ts` er ytelsesmålingen
  (`docs/ytelse-maling.md`): kald og varm oppstart, første oppstart etter en
  ny versjon (`byggPaNytt()` i `testmiljo.ts` bygger appen på nytt), fagsider,
  fortolkningen, «Brukere», fagmiljøbytte og personsøket, med syntetiske
  personer i flere mengder og syntetiske fagsider (`ytelsesdata.ts`). Den bruker
  `maleside()` i `testmiljo.ts`, som bare finnes lokalt: en kontekst med
  nettleserens hurtigbuffer på, der produksjonsdatabasen stoppes av
  nettleseren (`Network.setBlockedURLs`) i stedet for av avskjæringen, som
  ellers slår av hurtigbufferen.
- `npx vite-node src/__tests__/qa/ytelseskontroll.ts` er etterkontrollen av
  ytelsesplanen (#505): utlogging og avsluttet medlemskap mens appen laster,
  sene og feilede kilder på fagsiden, direkte lenke til en seksjon, gammel
  kode etter en oppdatering, fagsøket med tastaturet og mobil, på den trege
  profilen og med dataene fra `ytelse.ts`. Siden med måleren og profilene
  deler de to i `ytelsesside.ts`.
- Det nettleserkontrollene kan dele (punktene og rapporten, skjermbildene,
  ventingen, de innloggede klientene, å lukke chatmenyen, å telle
  abonnementene i Realtime og å arkivere gamle syntetiske grupper), står i
  `src/__tests__/qa/kontroll.ts`; SQL og bryterne står i `lokalmiljo.ts`.
  `QA_PUNKTER=N2,N4` kjører bare de punktene i en kontroll som bruker
  `lagKontroll()`.
- `[auth.email] enable_signup = false` i `supabase/config.toml` slår av
  innlogging med e-post i CLI-en; linjen tas bort i miljøets kopi.

## Vernet (`trafikkvakt.ts`)

Lokalt: ingen tak, og høyst to nye forsøk når en side ikke lastet.

I produksjon:

| Grense | Verdi | Miljøvariabel (kan bare senke) |
| --- | --- | --- |
| Forløp per kjøring | 6 | `QA_MAKS_FORLOP` |
| Kall mot databasen per kjøring | 400 | `QA_MAKS_KALL` |
| Nye forsøk etter tidsavbrudd | 0 | `QA_MAKS_NYE_FORSOK` |
| Pause mellom forløp | 15 s (kan bare økes) | `QA_PAUSE_MS` |
| Et kall som venter lenger enn | 5 s | `QA_TREGT_KALL_MS` |
| Hele kjøringen | 15 min | `QA_MAKS_VARIGHET_MS` |

- **Én om gangen**: én nettleserkontekst åpen om gangen, og en lås hindrer to
  kjøringer mot produksjonen fra samme maskin samtidig.
- **Én innlogging**: senere forløp får innloggingen og det appen har lagret i
  nettleseren (også fagsøket) fra den første, i stedet for å logge inn på nytt.
- **Fagsøkets bakgrunnslesinger blokkeres** (`les_stoffsideversjoner`,
  `les_stoffer_utvalg`, `les_stoffer`, `les_preparatsok`, `les_interaksjonssok`,
  `les_laboratoriesok`; listen er `BLOKKERT_I_PRODUKSJON` i `trafikkvakt.ts`).
  Verktøyene bruker dem ikke, og lesingen av sidene er det tyngste appen gjør.
- **Overbelastning stopper kjøringen**: første svar med 5xx, et kall som venter
  over grensen, eller for mange kall. Konteksten lukkes med én gang, alle nye
  kall avbrytes, rapporten sier at kjøringen ble stoppet og hvorfor, og
  skriptet avslutter med feilstatus. Det prøves ikke på nytt.

## Hendelsen 6.11.2026

Kartlagt fra Supabase-loggene (kanten). Kl. 07:58–10:40 UTC kom 17 484 kall fra
en automatisert nettleser mot ousfar.vercel.app, logget inn som
administratorkontoen skriptene deler. Øktene er fordelt på skriptene etter
mønsteret (mange innlastinger per innlogging, eller én):

| Kilde | Økter | Kall | Innlastinger av appen | `les_stoffer` |
| --- | --- | --- | --- | --- |
| QA-appkontrollen: én innlogging, appen lastet på nytt per forløp | 12 | 10 547 | 373 | 339 |
| P0-driveren: ny nettleser og innlogging per forløp, 09:03–10:05; seks økter startet innen samme minutt kl. 09:24 | 101 | 3 194 | 100 | 225 |
| Uten økt: innlogging og CORS-forespørsler før kallene | – | 3 743 | – | 111 (bare CORS) |

Av de 564 egentlige kallene til `les_stoffer` feilet 549 med 5xx etter i
snitt 11 s; 15 lyktes.

**Hvorfor `les_stoffer` ble kalt så ofte, trass versjonsbasert lagring**
(`src/faginnhold/globaltSok.ts`):

1. Hver innlasting av appen, også på verktøysidene, henter fagsøkets indeks i
   bakgrunnen når siden er ledig (`useNaarLedig` → `sokeindeks.krev`).
2. Indeksen lagres i nettleseren (IndexedDB) bare etter en vellykket lesing.
   Når nesten alle lesingene feilet, var ingenting lagret, og neste innlasting
   leste på nytt.
3. En lesing som feiler, prøves to ganger til (etter 1 og 4 s). Under
   overbelastningen ga det om lag to til tre kall per innlasting.
4. P0-driveren startet hvert forløp i en ny nettleser, uten noe lagret, og leste
   derfor minst én gang per forløp også når databasen var frisk.

Lagringen virker når lesingen lykkes: QA-kjøringen 08:48–08:59 hadde 62
innlastinger og bare 3 kall til `les_stoffer`. Årsaken var altså
belastningen, forsterket av nye forsøk; ikke en feil i lagringen. Vernet over
fjerner alle fire forholdene fra testkjøringer. Om appen selv bør la være å
prøve `les_stoffer` på nytt ved 5xx eller tidsavbrudd, er et eget valg, best
tatt sammen med optimaliseringen av `stoffsider_som_json`.

Det valget ble tatt i #696 (20.12.2026): appen prøver ikke en kilde igjen når
databasen ikke rakk å svare, og leser sidene i bolker og bare dem som er
endret (`docs/faginnhold.md`, «Søket i hele kunnskapsbasen»).
