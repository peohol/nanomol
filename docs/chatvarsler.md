# Varsler på enheten om nye chatmeldinger

Leses når varslene om nye meldinger i gruppechatten og direktemeldingene
endres: hva de viser, hvem som får dem, og hvordan de sendes. Peder ba om dem
19.11.2026: «Innfør muligheten for å få skrivebordsvarsler eller varsler på
mobil hvis man får nye meldinger i chatten. Hvis man trykker på varslet, skal
man komme direkte til den aktuelle chatten.»

Infrastrukturen brukes nå også av de andre formålene, med planlagte varsler
([enhetsvarsler.md](enhetsvarsler.md), #600). Det som står her om
abonnementene, krypteringen, tjenestearbeideren og nøklene, gjelder dem alle.

## Kort fortalt

- Hver bruker slår dem på selv, **per enhet**: bryteren «Varsler på denne
  enheten» øverst i varselinnstillingene (bjella → ⚙, `Enhetsvarsler`), med
  valget «Chatmeldinger» under. Chatinnstillingene (bak ⚙ nederst i
  chatmenyen og i Konto → Innstillinger → Chat) har en knapp dit. Bryteren
  står av til man slår den på, og gjelder bare nettleseren den slås på i;
  «Chatmeldinger» står på til man slår det av.
- Et varsel kommer når noen andre skriver i en gruppechat man er aktivt
  medlem av, eller sender en direktemelding man kan motta (bryteren på, ikke
  blokkert, samtalen ikke dempet), og «Chatmeldinger» står på.
- Varselet sier **aldri hva som er skrevet eller hvem som skrev det**: bare
  gruppens navn eller «Direktemelding», og hvor mange uleste det er.
  Trykk på varselet åpner samtalen (`#/chat/gruppe/<id>` eller
  `#/chat/direkte/<id>`), i et vindu med appen som alt er åpent, ellers i et nytt.
- Har mottakeren alt lest meldingen (samtalen er åpen), kommer det ikke noe
  varsel. Ellers vises det, også når appen er åpen: nettleserne krever at
  hvert varsel som leveres, vises (`userVisibleOnly`).
- Et nytt varsel om den samme samtalen erstatter det forrige, så det blir
  ett per samtale.
- Varslene slutter når man slår av, logger ut (på enheten også når serveren
  ikke svarer), mister tilgangen til gruppen eller OUSFAR, eller en annen
  konto logger inn i den samme nettleseren.

### Nettlesere og enheter

| Enhet | Hva som trengs |
| --- | --- |
| PC og Mac (Chrome, Edge, Firefox, Safari) | Slå på i Innstillinger og si ja når nettleseren spør |
| Android (Chrome, Firefox, Samsung Internet) | Det samme |
| iPhone og iPad (iOS 16.4 eller nyere) | Legg OUSFAR til på Hjem-skjermen (Del → Legg til på Hjem-skjerm), åpne appen derfra, og slå på der. I Safari-fanen kan iOS ikke vise varsler; bryteren forklarer det |

Har man sagt nei i nettleseren, sier bryteren at varsler er blokkert, og at
det må tillates i nettleserens innstillinger.

## Personvernet

| Spørsmål | Svar |
| --- | --- |
| Innholdet i varselet | Enheten viser alltid den faste teksten «OUSFAR: Du har et nytt varsel», og et trykk åpner Chat (ikke samtalen). Serveren sender bare den samme faste teksten og delen av appen (`#/chat`), kryptert for nettleseren; gruppens navn, antallet uleste og adressen til samtalen går ikke ut (se «Hva varselet viser»). Ingen meldingstekst, ingen avsender, ingen ID-er |
| Hvem ser det | Den som har enheten, også en annen som er logget inn der. Det kan stå på låseskjermen; derfor står det bare den faste teksten |
| Push-tjenestene | Nettleserens egen tjeneste bringer varselet fram: Google (Chrome, Edge og Android), Mozilla (Firefox), Apple (Safari) eller Microsoft (eldre Edge). Varselet er kryptert for den ene nettleseren (RFC 8291), så tjenesten kan ikke lese det. Den ser at enheten får et varsel, når, og hvor stort det er |
| Hva databasen lagrer | Per enhet: push-tjenestens adresse for nettleseren og nøklene varselet krypteres med (`public.pushabonnementer`), og hvem det hører til. Ingenting om hvilke varsler som er sendt |
| Køen | En ny melding legger bare ID-ene sine i `intern.chatvarselko`, og bare når noen som kan få varsel om den, har varsler på. Varslene som venter på push-tjenesten (`intern.chatvarselutsendinger`), har bare endepunktet, samtalen og antallet forsøk, og slettes når de er sendt. Ingen rad brukes etter ti minutter; det som er eldre, slettes ved neste henting eller melding i køen, og senest av nattjobben for lagringstiden (`intern.rydd_chatvarselko()`) |
| Kallet fra databasen | Utløseren ber Edge-funksjonen `chatvarsel-utsending` om utsendingen med pg_net. Kallet har ikke noe innhold, bare den hemmelige nøkkelen funksjonen krever |
| Når abonnementet slettes | Når brukeren slår av eller logger ut, når kontoen slettes, når push-tjenesten sier at det ikke finnes lenger, og når en annen konto logger inn på enheten (da avsluttes det i nettleseren og forsvinner ved neste forsøk). Høyst ti enheter per bruker; den eldste faller ut |
| Gruppechatten og direktemeldingene | Uendret: ingen kan lese mer enn før, og ingen tekst går ut av Supabase. Direktemeldinger varsles bare til den andre i samtalen |

Dette er innenfor beslutningene i `gruppechat-personvern.md` og
`direktemeldinger-personvern.md`: push uten innhold. Varsler **med** tekst
eller avsendernavn krever et nytt ja fra Peder.

## Slik virker det

1. **Abonnementet.** Når brukeren slår på, registrerer appen
   tjenestearbeideren `public/chatvarsler.js`, ber om tillatelse, henter den
   offentlige VAPID-nøkkelen fra Edge-funksjonen `chatvarsel`
   (`{ handling: 'nokkel' }`), abonnerer hos nettleserens push-tjeneste og
   lagrer abonnementet (`lagre_pushabonnement`), bare med innloggingen til
   kontoen som slo på (`src/auth/kontobundet.ts`): har en annen logget inn
   imens, lagres det ikke, og abonnementet avsluttes. Står endepunktet på en
   annen konto hos serveren, avviser `lagre_pushabonnement` det (`PT409`), og
   appen avslutter det og prøver én gang med et nytt endepunkt; bryteren står
   på først når serveren har abonnementet for kontoen. Et abonnement på enheten
   som ikke hører til kontoen som slår på, brukes aldri: det avsluttes, og et
   nytt lages.
   Abonnementet, tjenestearbeideren og eieren er felles for alle faner i
   nettleseren. Påslag, avslag, synkroniseringen ved innlogging og
   avslutningen ved utlogging skjer derfor én om gangen i hele nettleseren, i
   rekkefølge (Web Locks, `ousfar/chatvarsler/enhet`; uten den støttes ikke
   varslene), og hver gjelder bare kontoen som er logget inn når den kjører:
   en sen avslåing eller utlogging fra en tidligere konto rører ikke
   abonnementet til en som har logget inn etterpå, i samme fane eller en
   annen, og slettingen (`slett_pushabonnement`) sendes bare med den
   tidligere kontoens innlogging.
   Ingen operasjon holder enheten mens den venter uten frist: serveren og
   registreringen av tjenestearbeideren får åtte sekunder, hvert kall på
   enheten i nettleseren (avslutte, lese abonnementet, lese innloggingen) ett
   sekund, og hele operasjonen femten. Når den går over, slippes enheten, og
   operasjonen sjekker før hver ny bivirkning (abonnere, lagre, avslutte,
   føre inn eieren) at den ikke er stoppet; et kall nettleseren eller serveren
   allerede har begynt på, kan likevel bli ferdig senere: et sent abonnement
   får ingen eier og avsluttes av den neste synkroniseringen eller det neste
   påslaget, og en sen lagring gjelder et endepunkt som da er avsluttet på
   enheten, så push-tjenesten avviser det, og serveren sletter raden
   (`borte`). Tillatelsesdialogen vises før enheten holdes (den kan stå så
   lenge brukeren vil); etter den sjekkes innloggingen på nytt.
   Ved avslag og utlogging avsluttes abonnementet på enheten først, uten å
   vente på serveren: da leverer push-tjenesten ikke flere varsler til
   endepunktet, også om raden hos serveren står til slettingen kommer frem.
   Ved utlogging skjer det med en gang, mens kontoen fortsatt er logget inn,
   uten å vente på låsen, og slettingen sendes samtidig og ventes på utenfor
   låsen; varslene som vises, fjernes. Både da og under låsen avsluttes bare
   et abonnement ingen eier, eller som kontoen begynte å slå på før
   utloggingen begynte (også i en annen fane, ferdig imens): aldri et som er
   slått på etterpå, heller ikke av den samme kontoen etter en ny innlogging,
   og ingenting når en annen har logget inn imens. Avslutningen er ferdig
   innen omtrent to sekunder, før utloggingen går videre etter tre.
   Bare `true` fra nettleseren, eller en avlesning som viser at abonnementet
   er borte, regnes som avsluttet; en avlesning som feiler, gjør det ikke.
   Avviser nettleseren avslutningen, svarer den «nei» mens abonnementet står,
   eller svarer den ikke innen fristen, sier bryteren fra («Nettleseren
   avsluttet ikke varslene …»), eieren står og bryteren står på, og
   synkroniseringen og påslaget for neste konto prøver igjen og lagrer
   ingenting for den så lenge det står. Tjenestearbeideren avregistreres ikke
   lenger som reserve: en avregistrering som blir ferdig sent, kunne ta med
   seg abonnementet til en konto som har slått på etterpå. Står det igjen
   etter utlogging eller kontobytte, sier innloggingssiden og bryteren for
   den neste kontoen fra (`src/components/varsler/Uavklartevarsler.tsx`), med
   en knapp som avslutter akkurat det abonnementet merknaden gjaldt, og bare
   mens den samme er logget inn (eller ingen) som da merknaden ble vist: et
   trykk som venter bak påslaget til en ny konto, eller kommer fra en fane
   som ikke har fått med seg innloggingen, rører ikke den nye kontoens
   abonnement.
   **Hva varselet viser.** Serveren sender bare den faste teksten «OUSFAR: Du
   har et nytt varsel» og delen av appen varselet gjelder (`tilEnheten` i
   `_delt/enhetsvarsel.ts`, brukt for alle formål i `sendFraKilde`).
   Tjenestearbeideren viser alltid den faste teksten, uansett hva den fikk og
   hvem som er logget inn, og et trykk åpner bare den delen av appen
   (`#/chat`, `#/kalender`), aldri samtalen, dagen eller fagmiljøet, og
   forsiden når adressen ikke er godkjent. Peder valgte dette 30. november
   2026 («Alltid fast tekst»), også for chatten. Hva det gjelder, ser brukeren
   først i appen, logget inn, med tilgangen sin. Endringen gjelder alle
   formål. Den er valgt fordi tjenestearbeideren ikke kan vite sikkert hvem
   en push var til: et varsel som er på vei eller allerede vises, en
   ugyldiggjøring i nettleseren som ikke blir lagret, eller et abonnement
   nettleseren ikke avslutter, kunne ellers vise en tidligere kontos
   gruppenavn eller lenke når en annen er logget inn. Med fast tekst og bare
   delen av appen viser varselet ikke navn, antall eller lenker fra en konto.
   Det som står igjen: et trykk viser hvilken del av appen det gjaldt (Chat
   eller Kalender); varselet sier ikke hvilken samtale eller dag, og åpner
   den ikke direkte; og et nøytralt varsel for en tidligere konto kan komme
   i tilfellet under («Plattformgrensen»). Et varsel med innhold krever en
   binding mellom varselet og mottakeren som tjenestearbeideren kan
   kontrollere selv, og er en sak for Dev og systemarkitekten.
   *Plattformgrensen:* bare når nettleseren ikke avslutter abonnementet, og
   slettingen hos serveren heller ikke kommer frem, kan enheten fortsatt få
   varsler for den tidligere kontoen, til push-tjenesten eller serveren
   fjerner endepunktet; de viser da bare den faste teksten, og sier dermed at
   det har kommet noe (`userVisibleOnly` krever at hver push vises). Brukeren
   kan avslutte det på innloggingssiden, eller slå av varsler for siden i
   nettleserens innstillinger. Lokalt etterlignes push-tjenesten og leveres
   varselet til tjenestearbeideren gjennom DevTools; at en ekte push-tjeneste
   avviser et avsluttet endepunkt, og visningen på låseskjermen, prøves på
   fysiske enheter (K-VAR-4). Hvilken konto abonnementet på enheten hører
   til, står i nettleserens lokale lager (`EIERNOKKEL` i
   `src/chatvarsler/enhet.ts`) sammen med endepunktet det gjelder og når
   påslaget begynte; en eier for et annet endepunkt gjelder ikke. Uten lokalt lager slås varslene ikke på, og eieren
   glemmes bare for det endepunktet som ble avsluttet. Bryteren står på bare
   når abonnementet hører til kontoen som ser den; en annen kontos abonnement
   vises som av. Den leses på nytt etter hver operasjon og når en annen fane
   endrer eieren.
   **Oppdateringen.** Enheter som har slått på før denne versjonen, har en
   eldre tjenestearbeider, som viser det serveren sender, og eieren lagret
   som bare kontoen (`TIDLIGERE_EIERNOKKEL`). Fordi serveren nå bare sender
   den faste teksten, viser også den gamle arbeideren bare den, mens appen er
   lukket og før enheten har hentet den nye. Den nye arbeideren tar over med
   en gang nettleseren henter den (ved navigering i appen og minst hvert
   døgn), også mens faner med appen er åpne, og fjerner varslene den gamle
   viste, som kan ha innhold fra før. Abonnementet beholdes: finnes bare den
   gamle eieren, gjelder den for abonnementet som finnes, og eieren føres inn
   på nytt (med endepunktet) når serveren har bekreftet at abonnementet er
   lagret for kontoen. Hører det til en annen konto hos serveren, avsluttes
   det; svarer ikke serveren, beholdes det og prøves igjen. Den gamle
   nøkkelen skrives fortsatt sammen med den nye og fjernes med den, så en
   fane som ennå ikke er lastet på nytt, ser det samme.
2. **Køen.** Utløserne `gruppemeldinger_chatvarsel` og
   `direktemeldinger_chatvarsel` legger en ny melding i køen når minst én
   mottaker har et abonnement. Mottakerne avgjøres av
   `intern.chatvarselmottakere`, som også brukes når varslene hentes, og som
   krever valget «Chatmeldinger» (`intern.enhetsvarselvalg_pa('chat', …)`).
3. **Utsendingen.** Den samme utløseren ber Edge-funksjonen
   `chatvarsel-utsending` sende (`intern.chatvarsel_vekk`). pg_net sender
   kallet etter at meldingen er lagret, med adressen og en hemmelig nøkkel fra
   Vault; avsenderens fane trenger ikke stå åpen. Funksjonen svarer med en
   gang og arbeider videre i bakgrunnen:
   - Den venter to sekunder, så en mottaker som har samtalen åpen, rekker å
     lese (`intern.chatvarsel_ventetid()`, halvannet sekund).
   - `chatvarsel_hent` gjør meldingene om til ett varsel per mottakers enhet
     og samtale (`intern.chatvarselutsendinger`), og gir de som kan sendes,
     med antallet uleste. En mottaker som alt har lest, eller som ikke lenger
     ville fått varsel om en ny melding der (de samme reglene som i
     `intern.chatvarselmottakere`: medlemskapet, gruppen, «Tillat
     direktemeldinger», blokkering og demping), får ikke noe, og varselet
     slettes. Det prøves ved hvert forsøk.
   - Den krypterer og sender hvert varsel (`_edge/webpush.ts`, den felles
     `sendFraKilde` i `_edge/enhetsvarsler.ts` med `CHATVARSELKILDE` fra
     `_edge/chatvarsler.ts`), bare til kjente push-tjenester (`PUSHTJENESTER`
     i `_delt/enhetsvarsel.ts`), og fører svaret (`chatvarsel_kvitter`). Den
     samme kjøringen sender de planlagte varslene for de andre formålene.
   - Et sendt varsel slettes. Svarer push-tjenesten 404 eller 410, slettes
     abonnementet. En midlertidig feil prøves igjen etter 1, 4 og 9 sekunder,
     og ellers ved neste utsending, høyst fem ganger og aldri etter ti
     minutter.
   - Mens et varsel sendes, holder databasen det, så to utsendinger samtidig
     aldri sender det samme. Kommer en ny melding i samme samtale underveis,
     sendes varselet igjen etterpå, med det nye antallet.
4. **Visningen.** Tjenestearbeideren viser hvert varsel, og åpner adressen ved
   trykk (bare adresser i appen, `VARSELSTI`). Mens appen er åpen, sender den
   adressen til vinduet, som bytter side uten å laste på nytt
   (`Chatvarselvakt`).

Ingen i appen kan velge hvem som får varsel eller hva det står: det avgjøres
i databasen, og bare databasen ber om utsendingen. Går et varsel tapt fordi
utsendingen stoppet midt i, kan det sendes på nytt når holdet går ut (ett
minutt); det erstatter da det forrige på enheten (samme merke og emne).

Varslene teller ett kall til Edge-funksjonen per melding som noen skal ha
varsel om (gratisplanen har 500 000 i måneden), og ingen ekstra lesing eller
kall når ingen har varsler på.

## Nøklene

VAPID-nøklene ligger som hemmeligheter i miljøet til Edge-funksjonene i
Supabase, ikke i repoet: `CHATVARSEL_VAPID_OFFENTLIG` (den offentlige nøkkelen,
65 byte, base64url) og `CHATVARSEL_VAPID_PRIVAT` (skalaren `d`, 32 byte,
base64url). `CHATVARSEL_KONTAKT` er adressen push-tjenestene kan kontakte
(`mailto:` eller `https:`; i dag appens adresse); uten den brukes prosjektets
Supabase-adresse. De tre ble satt i produksjonen 19.11.2026, med nøkler laget
for formålet. Mangler nøklene, svarer funksjonen 503, og bryteren sier at
varsler ikke kan slås på akkurat nå.

`CHATVARSEL_UTLOSER` er den hemmelige nøkkelen databasen sender med til
`chatvarsel-utsending` (32 tilfeldige byte, base64url). Den står også i Vault
i databasen, sammen med adressen til funksjonen: `chatvarsel_utloser` og
`chatvarsel_adresse`. Begge ble satt i produksjonen 19.11.2026. Mangler en av
dem i Vault, sender ikke databasen noe kall, og ingen varsler går ut; mangler
den i miljøet, svarer funksjonen 401.

Nye nøkler lages med WebCrypto (P-256) og settes med Management API-et
(`POST /v1/projects/<ref>/secrets`). Byttes de, virker ikke de gamle
abonnementene lenger; appen lager et nytt neste gang brukeren slår på, og de
gamle slettes når push-tjenesten avviser dem.

## Ikonene

`public/ikon-180.png`, `ikon-192.png` og `ikon-512.png` er `favicon.svg` uten
runde hjørner, gjengitt i de tre størrelsene. Varselet bruker 192, Hjem-skjermen
på iPhone 180 (`apple-touch-icon`), og `public/manifest.webmanifest` alle.
Endres `favicon.svg`, lages de på nytt.

## Testene

- `src/__tests__/chatvarsler.test.ts`: abonnementene, køen, mottakerne og
  utsendingen ende til ende mot testdatabasen, med en falsk push-tjeneste som
  dekrypterer varselet: nye forsøk etter feil uten dobbelt sending, nye
  meldinger underveis, og at databasen ber om utsendingen selv (pg_net og
  Vault etterlignet).
- `src/__tests__/chatvarsler.webpush.test.ts`: krypteringen mot eksempelet i
  RFC 8291 og VAPID-signaturen.
- `src/__tests__/chatvarsler.enhet.test.ts`: enheten med en falsk nettleser
  (`src/__tests__/hjelp/pushnettleser.ts`, også med to faner som deler
  abonnementet, lageret og låsen, en sletting som henger forbi fristen mens
  en annen konto slår på, en synkronisering som henger i en annen fane under
  utloggingen, en nettleser som avviser eller ikke svarer på avslutningen
  og avlesningen, en gammel opprydding eller utlogging i kø bak den nye
  kontoens påslag, en tillatelsesdialog og en innlogging som ikke svarer, en
  operasjon over fristen, sene svar etter at en operasjon er stoppet, og
  samme konto i to faner), oppdateringen fra den gamle eieren (beholdt,
  ført inn etter serveren, avsluttet når den hører til en annen, og faner med
  den gamle og den nye koden om hverandre), at tjenestearbeideren, databasen
  og appen er enige om adressene, at tjenestearbeideren alltid viser den
  faste teksten og bare åpner delen av appen, og at en ny versjon tar over
  og fjerner de gamle varslene. Den falske nettleseren har ett abonnement
  per registrering, som nettleseren.
- `src/__tests__/enhetsvarsler.valg.test.tsx`: bryteren og «Chatmeldinger» i
  varselinnstillingene, og knappen dit fra chatinnstillingene; bryteren i to
  faner etter et kontobytte.
- `src/__tests__/qa/chatvarslernettleser.ts`: tjenestearbeideren i en ekte
  nettleser i det lokale testmiljøet (varselet vises med den faste teksten
  og åpner Chat). Oppdateringen fra versjonen på main prøves i
  `kalendervarslernettleser.ts` (K11).
  Push-tjenesten og nøkkelen etterlignes i `src/__tests__/qa/pushhjelp.ts`,
  felles med `kalendervarslernettleser.ts` (docs/enhetsvarsler.md).
