# Varsler på enheten om nye chatmeldinger

Leses når varslene om nye meldinger i gruppechatten og direktemeldingene
endres: hva de viser, hvem som får dem, og hvordan de sendes. Peder ba om dem
19.11.2026: «Innfør muligheten for å få skrivebordsvarsler eller varsler på
mobil hvis man får nye meldinger i chatten. Hvis man trykker på varslet, skal
man komme direkte til den aktuelle chatten.» Den direkte veien til samtalen
er senere tatt bort: varselet viser en fast tekst og åpner Chat (Peders valg
30.11.2026, se «Hva varselet viser»).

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
- Varselet viser **alltid bare «Nanomol: Du har et nytt varsel»**: ikke hva
  som er skrevet, hvem som skrev det, gruppens navn eller antallet uleste.
  Trykk på varselet åpner Chat (`#/chat`), ikke samtalen, i et vindu med
  appen som alt er åpent, ellers i et nytt.
- Har mottakeren alt lest meldingen (samtalen er åpen), kommer det ikke noe
  varsel. Ellers vises det, også når appen er åpen: nettleserne krever at
  hvert varsel som leveres, vises (`userVisibleOnly`).
- Alle varslene fra Nanomol har det samme merket, så et nytt erstatter det
  forrige: det står høyst ett på enheten.
- Varslene slutter når man slår av, logger ut (på enheten også når serveren
  ikke svarer), mister tilgangen til gruppen eller Nanomol, eller en annen
  konto logger inn i den samme nettleseren.

### Nettlesere og enheter

| Enhet | Hva som trengs |
| --- | --- |
| PC og Mac (Chrome, Edge, Safari) | Slå på i Innstillinger og si ja når nettleseren spør |
| Android (Chrome, Samsung Internet) | Det samme |
| iPhone og iPad (iOS 16.4 eller nyere) | Legg Nanomol til på Hjem-skjermen (Del → Legg til på Hjem-skjerm), åpne appen derfra, og slå på der. I Safari-fanen kan iOS ikke vise varsler; bryteren forklarer det |

Har man sagt nei i nettleseren, sier bryteren at varsler er blokkert, og at
det må tillates i nettleserens innstillinger.

**Firefox** tilbys ikke varsler: overføringen til Mozillas push-tjeneste har
ikke noe dokumentert grunnlag ([databehandlere.md](databehandlere.md) §2.4).
Bryteren sier at nettleseren ikke kan vise varsler, et abonnement som står
fra før, avsluttes og slettes, og serveren sender ikke til Mozilla
(`NETTLESERE_UTEN_GRUNNLAG` og `PUSHTJENESTER` i
`supabase/functions/_delt/enhetsvarsel.ts`).

## Personvernet

| Spørsmål | Svar |
| --- | --- |
| Innholdet i varselet (den krypterte nyttelasten) | Enheten viser alltid den faste teksten «Nanomol: Du har et nytt varsel», og et trykk åpner Chat (ikke samtalen). Serveren sender bare den samme faste teksten og delen av appen (`#/chat`), kryptert for nettleseren; gruppens navn, antallet uleste og adressen til samtalen går ikke ut (se «Hva varselet viser»). Ingen meldingstekst, ingen avsender, ingen ID-er |
| Hvem ser det | Den som har enheten, også en annen som er logget inn der. Det kan stå på låseskjermen; derfor står det bare den faste teksten |
| Push-tjenestene | Nettleserens egen tjeneste bringer varselet fram: Google (Chrome, Edge og Android), Apple (Safari) eller Microsoft (eldre Edge); ikke Mozilla (Firefox), se over. Rollen og grunnlaget for overføringen: [databehandlere.md](databehandlere.md) §2.4. Varselet er kryptert for den ene nettleseren (RFC 8291), så tjenesten kan ikke lese det. Den ser at enheten får et varsel, når, og hvor stort det er |
| Hodene i klartekst | Utenfor den krypterte nyttelasten sender serveren HTTP-hodene push-tjenesten trenger, og dem kan tjenesten lese: endepunktet (enhetens adresse hos tjenesten), VAPID-signaturen med appens offentlige nøkkel og kontaktadresse, krypteringsformatet, levetiden (`TTL`), hastegraden (`Urgency`) og emnet (`Topic`). Emnet er det eneste av dem som skiller samtalene, og det er ugjennomsiktig: en avkortet HMAC-SHA-256 med en hemmelig nøkkel bare serveren har (`CHATVARSEL_EMNENOKKEL`), over samtalen og abonnementets endepunkt (se «Emnet»). Tjenesten kan ikke se hvilken samtale det gjelder, og heller ikke at to enheter eller to brukere følger den samme. Den kan se at to varsler til den samme enheten gjelder den samme samtalen, siden det er det emnet er til for |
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
   rekkefølge (Web Locks, `ousfar/chatvarsler/enhet`), og hver gjelder bare kontoen som er logget inn når den kjører:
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
   får ingen eier med endepunktet; hører det ifølge lageret til kontoen som er
   logget inn, gjelder det først når serveren har bekreftet det for kontoen,
   ellers avsluttes det av den neste synkroniseringen eller det neste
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
   og ingenting når en annen har logget inn imens. Uten lås leses
   innloggingen (kontoen og øktens ID, `innlogging` i
   `src/auth/kontobundet.ts`) på nytt etter at abonnementet er lest: har
   avlesningen svart sent, etter en ny innlogging (også med den samme
   kontoen) og et påslag i en annen fane som ennå ikke har ført inn eieren,
   røres det ikke. Avslutningen er ferdig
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
   **Hva varselet viser.** Serveren sender bare den faste teksten «Nanomol: Du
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
   til, står i nettleserens lokale lager (`src/chatvarsler/enhet.ts`):
   kontoen under `TIDLIGERE_EIERNOKKEL` (den skriver både denne versjonen og
   en fane med versjonen fra før), og den samme kontoen med endepunktet og når
   påslaget begynte under `EIERNOKKEL`. Eieren er bekreftet bare når begge
   sier det samme for abonnementet som står; ellers gjelder den bare for
   kontoen som er logget inn, og bare til serveren har bekreftet at
   endepunktet står på den (da føres den inn med endepunktet); står det på en
   annen konto, avsluttes det. Eieren glemmes når abonnementet den gjelder,
   er avsluttet, eller ikke står på enheten lenger. Den skrives og glemmes
   bare når ingen annen fane har endret nøklene siden de ble lest her (også i
   utloggingen uten lås, som kan svare etter fristen, og mens serveren ble
   spurt), og bare for abonnementet som fortsatt står; ellers avgjør den
   andre fanen, og enheten avklares etter den. Også at en annen fane skriver
   det samme tilbake (av og på igjen), regnes som en endring. Svarer ikke
   nettleseren på avlesningen etter at serveren har lagret abonnementet,
   eller avviser den, regnes det ikke som byttet: ingenting slettes, og
   eieren føres inn så sant ingen annen fane har endret den imens. En sen opprydding eller
   bekreftelse skriver dermed aldri over en nyere eier. Bryteren står på bare når
   abonnementet hører til kontoen som ser den, bekreftet; en annen kontos
   abonnement vises som av. Den leses på nytt etter hver operasjon og når en
   annen fane endrer eieren.
   **Nettlesere uten lås eller lager.** Uten Web Locks eller lokalt lager
   kan ikke fanene vite hvem abonnementet hører til, eller holde seg unna
   hverandre. Da kan varsler ikke slås på (bryteren sier at nettleseren ikke
   kan vise varsler fra Nanomol), men et abonnement som står fra før, leses
   likevel: innloggingssiden og varselinnstillingene sier fra om det («… lar
   ikke Nanomol styre dem lenger»), med knappen som avslutter det og veien til
   nettleserens innstillinger, og synkroniseringen ved innlogging og
   utloggingen avslutter det og sletter det hos serveren for kontoen. En
   avlesning som ikke svarer, regnes ikke som at det ikke finnes noe.
   **Oppdateringen.** Enheter som har slått på før denne versjonen, har en
   eldre tjenestearbeider, som viser det serveren sender, og eieren lagret
   som bare kontoen (`TIDLIGERE_EIERNOKKEL`).
   - *Tjenestearbeideren:* serveren sender nå bare den faste teksten, så også
     den gamle arbeideren viser bare den for varsler som sendes etter
     utrullingen. Den nye tar over med en gang nettleseren henter den (ved
     navigering i appen og minst hvert døgn), også mens faner med appen er
     åpne, og fjerner varslene den gamle viste.
   - *Restvinduet:* varsler som alt er sendt før utrullingen, kan ikke gjøres
     om. Serveren på main sendte gruppens navn, antallet uleste og adressen
     til samtalen, med levetid 24 timer hos push-tjenesten. En enhet som var
     avslått eller uten nett da, kan få et slikt varsel levert inntil et døgn
     etter utsendingen, og den gamle arbeideren viser det med innholdet til
     enheten har hentet den nye. Varsler den gamle alt viser, står til den
     nye tar over (eller brukeren fjerner dem). Det er det samme som appen
     viser i dag, og bare i overgangen. Nettleserkontrollen viser det (K11).
     Restvinduet kan unngås ved å rulle ut i to steg: først serverens
     nøytrale innhold alene (`tilEnheten`), og så resten minst et døgn etter
     at den er i bruk. ChatGPT-kontrollen anbefalte det. Peder valgte
     30. november 2026 å rulle ut i ett steg, med restvinduet over; ingen
     bruker chatten ennå, og ingen ekte brukere ser personalkalenderen, så
     det gjelder i praksis ingen. Ingenting aktiveres i produksjon som del av
     kontrollen.
   - *Abonnementet:* det beholdes. Kontoen i den gamle nøkkelen gjelder for
     abonnementet som står, til serveren har bekreftet at det er lagret for
     kontoen (synkroniseringen ved innlogging og lasting); da føres eieren
     inn med endepunktet. Hører det til en annen konto hos serveren,
     avsluttes det; svarer ikke serveren, beholdes det og prøves igjen, og
     bryteren står av så lenge.
   - *Faner som ikke er lastet på nytt:* de kjører koden fra main, holder
     ikke låsen og skriver bare den gamle nøkkelen. Appens egen sjekk etter
     ny versjon (`Oppdateringsmelding`) laster dem på nytt eller ber om det
     når fanen får fokus igjen, og hvert minutt mens den vises. Til da
     avklarer de nye fanene enheten hver gang den gamle nøkkelen endres: et
     abonnement den gamle fanen har slått på for kontoen som er logget inn,
     bekreftes hos serveren og beholdes; et som står for en annen konto,
     avsluttes. Har den gamle fanen tatt et abonnement som var bekreftet for
     kontoen som er logget inn, for en tidligere konto (den har ikke fått med
     seg kontobyttet), gis det tilbake og bekreftes igjen (K13). Et
     abonnement uten eier røres ikke da (en gammel fane kan være midt i et
     påslag), og heller ikke et som alt er bekreftet (fanen kan ennå ikke ha
     fått med seg en ny innlogging, eller ha en tillatelsesdialog åpen); de
     avklares ved neste innlogging.
   - *Overgangsbegrensningen (godtatt av Peder 30. november 2026):*
     slår en gammel fane av varslene mens den viser en tidligere konto,
     avslutter den abonnementet som står, også når det hører til kontoen som
     er logget inn nå. Koden fra main spør ikke hvem abonnementet hører til,
     og den nye koden kan ikke hindre en fane som kjører den gamle. Det
     krever at alt dette skjer samtidig: fanen kjører fortsatt koden fra main
     (den er ikke lastet på nytt siden utrullingen), den viser fortsatt den
     tidligere kontoen, og brukeren slår av der. Innloggingen er felles for
     hele nettleseren, og appen (samme klient og økt som på main) følger med
     når en annen fane logger ut eller inn: fanen viser innloggingssiden, og
     så den nye kontoen, uten ny lasting (K15 måler hvor lang tid det tar).
     En fane som er skjult, får beskjeden like fullt; en som nettleseren har
     fryst, får den når den vises igjen. Vinduet er derfor den korte tiden
     fra en annen fane logger inn til fanen har fått det med seg, og bare til
     fanen er lastet på nytt med den nye versjonen. Følgene: ingen annen konto
     får varslene, raden hos serveren slettes eller fjernes av
     push-tjenesten, de nye fanene viser av, og kontoen slår på igjen der
     (K14, som viser følgene og ikke at kravet er oppfylt). Slår kontoen som
     er logget inn, av varslene i en gammel fane som viser den selv, er det
     et vanlig avslag.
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
     `sendFraKilde` i `_edge/enhetsvarsler.ts` med `chatvarselkilde` fra
     `_edge/chatvarsler.ts`), med et ugjennomsiktig emne (`Topic`, se
     «Emnet»), bare til kjente push-tjenester (`PUSHTJENESTER` i
     `_delt/enhetsvarsel.ts`), og fører svaret (`chatvarsel_kvitter`). Den
     samme kjøringen sender de planlagte varslene for de andre formålene.
     Mangler emnenøkkelen, sendes ingen chatvarsler (de planlagte varslene
     går som før): ingenting hentes eller holdes, og meldingene i køen går ut
     etter ti minutter som ellers.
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

### Emnet

Web Push-hodet `Topic` (RFC 8030 §5.4) får push-tjenesten til å slå sammen
varsler som venter på en enhet som er av: et nytt varsel med det samme emnet
erstatter det forrige, så enheten bare får det siste. Hodet står utenfor den
krypterte nyttelasten og går i klartekst til push-tjenesten.

Emnet er derfor ugjennomsiktig (`chatvarselemne` i `_edge/chatvarsler.ts`):
HMAC-SHA-256 med nøkkelen `CHATVARSEL_EMNENOKKEL` over den entydige
JSON-tabellen `["ousfar/chatvarsel/topic/v1", samtalen, endepunktet]`, der
samtalen er ID-en med små bokstaver og endepunktet abonnementets adresse hos
push-tjenesten. De første 24 byte av HMAC-en gir nøyaktig 32 base64url-tegn
uten utfylling, som er det Web Push tillater. Det gir:

- samme samtale på samme abonnement: samme emne, så sammenslåingen virker;
- ulike samtaler på samme abonnement: ulike emner;
- samme samtale på ulike abonnementer: ulike emner, så push-tjenesten ikke
  kan koble enhetene eller brukerne i samme samtale sammen.

Samtalens ID går aldri ut som emne: uten en gyldig nøkkel sendes ingen
chatvarsler. De planlagte varslene for de andre formålene
(`docs/enhetsvarsler.md`) har sitt eget emne og er ikke berørt.

Varslene teller ett kall til Edge-funksjonen per melding som noen skal ha
varsel om (gratisplanen har 500 000 i måneden), og ingen ekstra lesing eller
kall når ingen har varsler på.

## Nøklene

VAPID-nøklene ligger som hemmeligheter i miljøet til Edge-funksjonene i
Supabase, ikke i repoet: `CHATVARSEL_VAPID_OFFENTLIG` (den offentlige nøkkelen,
65 byte, base64url) og `CHATVARSEL_VAPID_PRIVAT` (skalaren `d`, 32 byte,
base64url). `CHATVARSEL_KONTAKT` er adressen push-tjenestene kan kontakte
(`mailto:` eller `https:`; i dag `https://ousfar.vercel.app`, som er vår for
alltid); uten den brukes prosjektets
Supabase-adresse. De tre ble satt i produksjonen 19.11.2026, med nøkler laget
for formålet. Mangler nøklene, svarer funksjonen 503, og bryteren sier at
varsler ikke kan slås på akkurat nå.

`CHATVARSEL_UTLOSER` er den hemmelige nøkkelen databasen sender med til
`chatvarsel-utsending` (32 tilfeldige byte, base64url). Den står også i Vault
i databasen, sammen med adressen til funksjonen: `chatvarsel_utloser` og
`chatvarsel_adresse`. Begge ble satt i produksjonen 19.11.2026. Mangler en av
dem i Vault, sender ikke databasen noe kall, og ingen varsler går ut; mangler
den i miljøet, svarer funksjonen 401.

`CHATVARSEL_EMNENOKKEL` er HMAC-nøkkelen for emnet (`Topic`, se «Emnet»): 32
tilfeldige byte, base64url, som hemmelighet i miljøet til Edge-funksjonene
(ikke i Vault, siden databasen ikke trenger den). Den ble satt i produksjonen
30.11.2026, før koden som bruker den. Mangler den eller er den kortere enn 32
byte, sendes ingen chatvarsler, og loggen sier hvorfor. Byttes den, får hver
samtale nye emner; det eneste som skjer, er at et varsel som venter hos
push-tjenesten da ikke slås sammen med det neste.

Nye nøkler lages med WebCrypto (P-256) og settes med Management API-et
(`POST /v1/projects/<ref>/secrets`). Byttes de, virker ikke de gamle
abonnementene lenger; appen lager et nytt neste gang brukeren slår på, og de
gamle slettes når push-tjenesten avviser dem.

## Ikonene

`public/ikon-180.png`, `ikon-192.png` og `ikon-512.png` er `favicon.svg` uten
runde hjørner, gjengitt i de tre størrelsene. Varselet bruker 192, Hjem-skjermen
på iPhone 180 (`apple-touch-icon`), og `public/manifest.webmanifest` 192 og 512.
`ikon-maskerbar-192.png` og `ikon-maskerbar-512.png` er det samme motivet i tre
firedeler av størrelsen, midt på hel bakgrunn, for Android
(`docs/installasjon.md`). Endres `favicon.svg`, lages alle på nytt.

## Testene

- `src/__tests__/chatvarsler.test.ts`: abonnementene, køen, mottakerne og
  utsendingen ende til ende mot testdatabasen, med en falsk push-tjeneste som
  dekrypterer varselet: nye forsøk etter feil uten dobbelt sending, nye
  meldinger underveis, at databasen ber om utsendingen selv (pg_net og
  Vault etterlignet), og emnet: formatet, HMAC-en mot `node:crypto`, at
  samme samtale på samme abonnement gir samme emne og ulike samtaler eller
  ulike abonnementer ulike, at samtalens ID ikke står i noe hode, og at ingen
  chatvarsler hentes eller sendes uten en gyldig nøkkel.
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
  den gamle og den nye koden om hverandre, også med koden fra main i en fane
  som ikke er lastet på nytt, `src/__tests__/hjelp/framain/`, også etter et
  kontobytte), en sen opprydding eller bekreftelse som aldri skriver over en
  nyere eier (utloggingen uten lås som leser sent etter fristen, og en gammel
  fane som bytter abonnementet mens serveren svarer), en avlesning som
  feiler eller ikke svarer etter lagringen (ved oppdateringen og påslaget:
  ingenting slettes), utloggingen uten lås som svarer sent etter en ny
  innlogging og et påslag som ennå ikke er bekreftet (en annen konto, og den
  samme kontoen på nytt), nettlesere
  uten lås eller lager med et abonnement fra før, at tjenestearbeideren, databasen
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
  `kalendervarslernettleser.ts` (K11–K15).
  Push-tjenesten og nøkkelen etterlignes i `src/__tests__/qa/pushhjelp.ts`,
  felles med `kalendervarslernettleser.ts` (docs/enhetsvarsler.md).
