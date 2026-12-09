# Varsler på enheten om nye chatmeldinger

Leses når varslene om nye meldinger i gruppechatten og direktemeldingene
endres: hva de viser, hvem som får dem, og hvordan de sendes. Peder ba om dem
19.11.2026: «Innfør muligheten for å få skrivebordsvarsler eller varsler på
mobil hvis man får nye meldinger i chatten. Hvis man trykker på varslet, skal
man komme direkte til den aktuelle chatten.» Fra 30.11.2026 viste varselet
bare en fast tekst og åpnet Chat. Peder bestemte 8.12.2026 (#805) at varslene
skal si hva de gjelder og åpne det direkte, som standard på alle enheter der
formålet er slått på (se «Hva varselet viser»).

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
- Varselet sier **hvem som har skrevet og hvor**, aldri hva: «Bo har sendt
  deg en melding.», «Ada har skrevet en melding i Sandkasse.». Trykk på
  varselet åpner samtalen, i et vindu med appen som alt er åpent, ellers i et
  nytt. Det gjelder bare når enheten er bundet til mottakeren (kontoen er
  logget inn der); ellers viser den «Nanomol: Du har et nytt varsel» og åpner
  Chat (se «Hva varselet viser»).
- Har mottakeren alt lest meldingen (samtalen er åpen), kommer det ikke noe
  varsel. Ellers vises det, også når appen er åpen: nettleserne krever at
  hvert varsel som leveres, vises (`userVisibleOnly`).
- Hver samtale har sitt eget merke (`chat:<slag>:<id>`): flere varsler om
  den samme samtalen samles til ett, mens varsler om ulike samtaler, og om
  andre formål, står hver for seg. De nøytrale varslene har ett felles merke.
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

#### Tydelige varsler på Android

På Android avgjør telefonen om et varsel dukker opp på skjermen (et
«heads-up»-banner) eller bare legger seg som et ikon i varsellisten. Det
følger viktigheten til varselkanalen, og en nettside kan ikke endre den; det
kan bare brukeren, i telefonens innstillinger. Hvilken kanal det er, kommer an
på hvordan appen er åpnet:

- **I en fane i nettleseren** kommer varslene fra nettleseren, i nettstedets
  egen kategori. Chrome lager én per nettsted (`SiteChannelsManager`, «vanlig
  viktighet»), som gir lyd, men ikke banner, og det er den kategorien som
  gjelder, ikke innstillingen for hele nettleseren. På Samsung (One UI) sier
  innstillingssiden selv at varsler ikke vises som sprettoppmeldinger når
  «Vis som sprettoppmelding» er av for varselkategorien: Chrome → Varsler →
  Varselskategorier → `nanomol.no` (eller `ousfar.vercel.app`) → «Vis som
  sprettoppmelding». Prøvd av Peder 9.12.2026 på Samsung: med «Sprettopp
  tillatt» for Chrome kom prøvevarselet likevel bare i varsellisten.
- **Installert** (lagt til på startskjermen, `display-mode: standalone`)
  kommer varslene fra appen Nanomol (WebAPK), i appens egen kanal
  (`default_channel_id`). Da er det Nanomols appvarsler som gjelder, og det
  finnes ingen kategori som heter etter adressen.

Hjelpeteksten skiller de to (`visningsform` og `androidTydelig` i
`src/components/varsler/Enhetsvarsler.tsx`) og nevner ikke nettleseren ved
navn, siden den også kan være Samsung Internet.

En nettside kan ikke selv slå på skjermen; det gjør Android bare for apper med
fullskjermsvarsler (alarmer og innkommende anrop), og Huskis gjør det heller
ikke. Noen telefoner tenner skjermen for alle nye varsler når brukeren har
slått det på: Always On Display med «Vis for nye varsler» på Samsung, og
«Vekk skjermen for varsler» på Pixel.

Huskis (`peohol/huskis`, `docs/varsler.md`, «Varselkanalen: heads-up») løste
det med en egen Android-app (Capacitor), som lager sin egen kanal med
`IMPORTANCE_HIGH`. Web push i Huskis har samme begrensning som her. En egen
app for Nanomol var en egen beslutning (Play-konto, signering, utgivelser):
Peder valgte 9.12.2026 å bli med nettversjonen.

Det Nanomol gjør selv:

- **Serveren** sender med `Urgency: high`, så varselet leveres med en gang også
  når telefonen er i dvale (`enhetsvarsler.ts`).
- **Tjenestearbeideren** viser hvert varsel med `renotify: true`, så et varsel
  som erstatter et annet om det samme (samme merke), varsler på nytt med lyd i
  stedet for å bytte stille.
- **Bryteren** på en Android-enhet med varslene på forklarer hvordan varslene
  kan dukke opp på skjermen, med veien til innstillingen for fanen eller den installerte appen (`androidTydelig` i
  `src/components/varsler/Enhetsvarsler.tsx`), med knappen «Send et
  prøvevarsel». Prøvevarselet vises av appen selv (`provevarsel` i
  `src/chatvarsler/enhet.ts`) i den samme kanalen som varslene fra serveren,
  så brukeren kan holde fingeren på det, åpne innstillingene og slå på at
  varslene skal vises på skjermen. Det har ingen mottaker og bare den faste
  tittelen, og et trykk åpner forsiden. Det har også `renotify: true`, så et
  nytt prøvevarsel etter at innstillingen er endret, varsler på nytt selv om
  det forrige fortsatt ligger i varsellisten.

**Firefox** tilbys ikke varsler: overføringen til Mozillas push-tjeneste har
ikke noe dokumentert grunnlag ([databehandlere.md](databehandlere.md) §2.4).
Bryteren sier at nettleseren ikke kan vise varsler, et abonnement som står
fra før, avsluttes og slettes, og serveren sender ikke til Mozilla
(`NETTLESERE_UTEN_GRUNNLAG` og `PUSHTJENESTER` i
`supabase/functions/_delt/enhetsvarsel.ts`).

## Personvernet

| Spørsmål | Svar |
| --- | --- |
| Innholdet i varselet (den krypterte nyttelasten) | Den nøytrale teksten og delen av appen (`#/chat`), og for seg (`informativt`) mottakerens konto-ID, tittelen (appnavnet), teksten med avsendernes korte navn, gruppens navn og antallet meldinger, adressen til samtalen og merket (se «Hva varselet viser»). Aldri meldingsteksten. Kryptert for den ene nettleseren |
| Hvem ser det | Den som har enheten. Innholdet vises bare når kontoen som er logget inn på enheten, er mottakeren; ellers den faste teksten. Varselet kan stå på låseskjermen; det sier varselinnstillingene (`LASESKJERM` i `src/components/varsler/Enhetsvarsler.tsx`) |
| Push-tjenestene | Nettleserens egen tjeneste bringer varselet fram: Google (Chrome, Edge og Android), Apple (Safari) eller Microsoft (eldre Edge); ikke Mozilla (Firefox), se over. Rollen og grunnlaget for overføringen: [databehandlere.md](databehandlere.md) §2.4. Varselet er kryptert for den ene nettleseren (RFC 8291), så tjenesten kan ikke lese det. Den ser at enheten får et varsel, når, og hvor stort det er |
| Hodene i klartekst | Utenfor den krypterte nyttelasten sender serveren HTTP-hodene push-tjenesten trenger, og dem kan tjenesten lese: endepunktet (enhetens adresse hos tjenesten), VAPID-signaturen med appens offentlige nøkkel og kontaktadresse, krypteringsformatet, levetiden (`TTL`), hastegraden (`Urgency`) og emnet (`Topic`). Emnet er det eneste av dem som skiller samtalene, og det er ugjennomsiktig: en avkortet HMAC-SHA-256 med en hemmelig nøkkel bare serveren har (`CHATVARSEL_EMNENOKKEL`), over samtalen og abonnementets endepunkt (se «Emnet»). Tjenesten kan ikke se hvilken samtale det gjelder, og heller ikke at to enheter eller to brukere følger den samme. Den kan se at to varsler til den samme enheten gjelder den samme samtalen, siden det er det emnet er til for |
| Hva databasen lagrer | Per enhet: push-tjenestens adresse for nettleseren og nøklene varselet krypteres med (`public.pushabonnementer`), og hvem det hører til. Ingenting om hvilke varsler som er sendt |
| Køen | En ny melding legger bare ID-ene sine i `intern.chatvarselko`, og bare når noen som kan få varsel om den, har varsler på. Varslene som venter på push-tjenesten (`intern.chatvarselutsendinger`), har bare endepunktet, samtalen og antallet forsøk, og slettes når de er sendt. Ingen rad brukes etter ti minutter; det som er eldre, slettes ved neste henting eller melding i køen, og senest av nattjobben for lagringstiden (`intern.rydd_chatvarselko()`) |
| Kallet fra databasen | Utløseren ber Edge-funksjonen `chatvarsel-utsending` om utsendingen med pg_net. Kallet har ikke noe innhold, bare den hemmelige nøkkelen funksjonen krever |
| Når abonnementet slettes | Når brukeren slår av eller logger ut, når kontoen slettes, når push-tjenesten sier at det ikke finnes lenger, og når en annen konto logger inn på enheten (da avsluttes det i nettleseren og forsvinner ved neste forsøk). Høyst ti enheter per bruker; den eldste faller ut |
| Gruppechatten og direktemeldingene | Ingen kan lese mer enn før, og ingen meldingstekst går ut av Supabase; bare navnene, gruppens navn og antallet, kryptert for mottakerens enhet. Direktemeldinger varsles bare til den andre i samtalen |

Avsendernavn, gruppenavn og hendelsestype på enheten er Peders beslutning
8.12.2026 (#805), som erstatter «Alltid fast tekst» fra 30.11.2026 og gjelder
alle formål. Den godkjenner ikke meldingstekst, kommentartekst,
brukerskrevne diskusjonstitler eller personalopplysninger; slikt krever et
nytt ja fra Peder (`gruppechat-personvern.md`,
`direktemeldinger-personvern.md`).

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
   **Hva varselet viser.** Peder bestemte 8.12.2026 (#805) at varslene skal
   si hva de gjelder, som standard på alle enheter der formålet er slått på,
   uten et eget valg mellom informativ og diskret tekst. Det erstatter «Alltid
   fast tekst» fra 30.11.2026. Serveren sender to ting i den samme krypterte
   nyttelasten (`tilEnheten` i `_delt/enhetsvarsel.ts`, brukt for alle
   formål i `sendFraKilde`): den faste teksten «Nanomol: Du har et nytt
   varsel», merket `ousfar` og bare delen av appen i feltene enhver
   tjenestearbeider leser, og innholdet for mottakeren for seg
   (`informativt`: `mottaker`, `tittel`, `tekst`, `sti`, `merke`).
   Tjenestearbeideren viser innholdet og åpner hele adressen (samtalen,
   dagen) bare når enheten er **bundet** til mottakeren: kontoen i
   `mottaker` er den appen har ført inn som logget inn på enheten
   (`src/chatvarsler/binding.ts`, IndexedDB `nanomol-varsler`, lageret
   `binding`, nøkkelen `enhet`, `{ konto, utloper }`), og bindingen er ikke
   gått ut. Ellers, og når noe mangler, ikke har formen eller lageret ikke
   svarer innen to sekunder, viser den den faste teksten og åpner bare den
   delen av appen (`#/chat`, `#/kalender`), og forsiden når adressen ikke er
   godkjent. Bindingen kontrolleres på nytt når varselet trykkes på; appen
   kontrollerer tilgangen til det den åpner, som ellers.
   Appen binder enheten når en konto er logget inn og kapslene sier den
   samme kontoen (`bindTilInnlogget` i `src/chatvarsler/api.ts`, fra
   `src/auth/okt.tsx`), så en fane som ennå ikke har fått med seg en ny
   innlogging, aldri binder den tidligere kontoen. Kapslene leses igjen etter
   skrivingen: er økten byttet imens, bindes kontoen de sier nå, og er den
   avsluttet, fjernes bindingen. En skriving som ikke er ferdig innen to
   sekunder, gis opp og gjøres aldri senere; en sletting fullføres også etter
   fristen. En økt uten «Hold meg
   innlogget» gir bindingen den samme grensen (tolv timer fra innloggingen);
   en husket økt har ingen. Bindingen fjernes først ved utlogging (før
   abonnementet avsluttes, `avsluttVarslerVedUtlogging`), når ingen er
   logget inn, og når en annen konto logger inn (da står den nye). Mangler
   noe, er følgen alltid mindre innhold, aldri mer.
   Chatvarslets tekst lages i `chatvarselinnhold` (`_delt/chatvarsel.ts`) av
   det databasen gir (`chatvarsel_hent`: `mottaker`, gruppens navn, antallet
   uleste og `avsendere`, navnene til dem som har skrevet de uleste
   meldingene, den siste først, fra `intern.chatvarsel_avsendere` over
   `intern.uleste_chatmeldinger`). Navnene er de korte navnene som i chatten
   (`kortnavn`: fornavnet, ellers visningsnavnet), og gruppens navn kortes av
   ved 60 tegn. Tittelen er appnavnet:

   | Situasjon | Teksten |
   | --- | --- |
   | Direktemelding | «Bo har sendt deg en melding.», «Bo har sendt deg 3 meldinger.» |
   | Gruppechat, én avsender | «Ada har skrevet en melding i Sandkasse.», «Ada har skrevet 4 meldinger i Sandkasse.» |
   | Flere avsendere | «Ada og Bo har skrevet 4 meldinger i Sandkasse.», «Ada, Bo og 2 andre har skrevet …» |
   | En avsender er slettet | «Ada og én annen har skrevet 2 meldinger i Sandkasse.» |
   | Ingen kjente navn | «Du har 2 nye meldinger i Sandkasse.», «Du har en ny direktemelding.» |

   De planlagte varslene for de andre formålene viser eierprosjektets egen
   tittel og tekst ([enhetsvarsler.md](enhetsvarsler.md)).
   Det som står igjen: en økt som slutter uten utlogging (nettleseren lukkes
   uten «Hold meg innlogget»), beholder bindingen til grensen, så den samme
   kontoens varsler viser innholdet til da; en fane som kjører kode fra før
   #805, fjerner ikke bindingen ved utlogging (abonnementet avslutter den
   likevel), til `Oppdateringsmelding` laster den på nytt; og et varsel som
   er på vei eller alt vises, kan ikke trekkes tilbake (varslene som vises,
   fjernes ved utlogging).
   *Plattformgrensen:* bare når nettleseren ikke avslutter abonnementet, og
   slettingen hos serveren heller ikke kommer frem, kan enheten fortsatt få
   varsler for den tidligere kontoen, til push-tjenesten eller serveren
   fjerner endepunktet; siden bindingen er fjernet eller byttet, viser de da
   bare den faste teksten, og sier dermed at det har kommet noe
   (`userVisibleOnly` krever at hver push vises). Brukeren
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
   **Oppdateringen.** Enheter som har slått på før #805, har en eldre
   tjenestearbeider, og de som slo på før 30.11.2026, har eieren lagret som
   bare kontoen (`TIDLIGERE_EIERNOKKEL`).
   - *Tjenestearbeideren:* serveren sender aldri innhold i feltene en eldre
     tjenestearbeider leser: arbeideren fra 30.11 viser alltid den faste
     teksten, og en fra før det viser feltene slik de kommer, som er den
     faste teksten og delen av appen. Ingen eldre arbeider viser altså
     innholdet uten å kontrollere mottakeren. Den nye tar over med en gang
     nettleseren henter den (ved navigering i appen, og når en push kommer
     og det er over et døgn siden sist), også mens faner med appen er åpne,
     og fjerner varslene den gamle viste. Til appen har bundet enheten (ved
     første lasting med den nye koden), viser den nye den faste teksten.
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
     med mottakeren, antallet uleste og avsenderne av dem. En mottaker som alt har lest, eller som ikke lenger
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
4. **Visningen.** Tjenestearbeideren viser hvert varsel, med innholdet når
   enheten er bundet til mottakeren og ellers den faste teksten (se «Hva
   varselet viser»), og åpner adressen ved trykk (bare adresser i appen,
   `VARSELSTI`; hele adressen bare mens enheten er bundet). Mens appen er åpen, sender den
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
  chatvarsler hentes eller sendes uten en gyldig nøkkel; mottakeren og
  avsenderne av de uleste meldingene (hver én gang, den siste først, ikke
  mottakerens egne), aldri meldingsteksten, og nyttelasten (de nøytrale
  feltene og `informativt`); tekstene i `chatvarselinnhold` for én og flere
  meldinger og avsendere, slettede kontoer, tomme og lange gruppenavn.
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
  og appen er enige om adressene, grensene og bindingens navn, og
  tjenestearbeideren med `fake-indexeddb`: innholdet og eget merke når
  enheten er bundet til mottakeren, den faste teksten og delen av appen uten
  binding, bundet til en annen konto, med utløpt binding, etter utlogging,
  med innhold som ikke har formen og uten lager, at et trykk åpner hendelsen
  bare mens bindingen står, at feltene en eldre tjenestearbeider leser,
  bare har den faste teksten, og at en ny versjon tar over og fjerner de
  gamle varslene. Den falske nettleseren har ett abonnement
  per registrering, som nettleseren.
- `src/__tests__/enhetsbinding.test.ts`: at appen binder bare kontoen
  kapslene sier, med grensen for en økt uten «Hold meg innlogget», og
  fjerner bindingen når ingen er logget inn og ved utlogging.
- `src/__tests__/enhetsvarsler.valg.test.tsx`: bryteren og «Chatmeldinger» i
  varselinnstillingene, og knappen dit fra chatinnstillingene; bryteren i to
  faner etter et kontobytte.
- `src/__tests__/qa/chatvarslernettleser.ts`: tjenestearbeideren i en ekte
  nettleser i det lokale testmiljøet: med appen lukket sier varselet hva det
  gjelder (V5), et trykk åpner samtalen (V6), og etter utlogging viser et
  varsel som likevel kommer, bare den faste teksten (V9). Oppdateringen fra versjonen på main prøves i
  `kalendervarslernettleser.ts` (K11–K15).
  Push-tjenesten og nøkkelen etterlignes i `src/__tests__/qa/pushhjelp.ts`,
  felles med `kalendervarslernettleser.ts` (docs/enhetsvarsler.md).
