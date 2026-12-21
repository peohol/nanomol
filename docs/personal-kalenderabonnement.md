# Kalenderabonnement (ICS)

Leses når noe ved kalenderabonnementet skal endres, prøves eller aktiveres.
Bestilt av Peder 15.12.2026 ([#993](https://github.com/peohol/nanomol/issues/993)):
medarbeiderne skal få egne vakter, egne statuser og felles aktiviteter som
gjelder dem, inn i Outlook, Google Kalender, Apple Kalender og andre
kalenderapper, gjennom et personlig abonnement i iCalendar-formatet (ICS).
Enveis: Nanomol er fortsatt den autoritative kilden. Ikke en del av
bestillingen: M365-integrasjon, toveis synkronisering, møteinnkallinger og
svar fra deltakere.

**Status 16.12.2026:** på for alle i OUS Klinisk farmakologi etter Peders ja
samme dag (§5.1), med migrasjonen `*_personal_kalenderabonnement_aktivering.sql`.
Andre virkelige fagmiljøer har den ikke; Sandkasse har den til utprøving.

## 1. Det medarbeideren får

- **Inngangen:** «Abonner på kalender» under filtrene i kalenderen og nederst
  i fanen «Min plan» (`src/personal/abonnement/Abonnement.tsx`). Vinduet spør
  «Hva vil du abonnere på?» med «Mine vakter», «Mine øvrige statuser» og
  «Felles aktiviteter som gjelder meg» (den siste bare med
  `personal-aktiviteter` i fagmiljøet), alle på som standard. Under «Tilpass
  statuser» kan hver statustype velges bort; «Ønske om fri» (og andre ønsker)
  er av til den velges. Vaktene står bare under «Mine vakter», så valgene
  aldri overlapper.
- **«Opprett abonnement»** gir den personlige lenken én gang, med «Kopier»,
  «Åpne i kalenderappen» (`webcal:`) og en kort veiledning for Outlook (først),
  Google og Apple. Vinduet sier at lenken er personlig, at alle som har den kan
  lese innholdet, at avslutningen stopper videre henting men ikke sletter det
  appen alt har hentet, og at det kan ta flere timer før endringer vises.
- **Senere** viser vinduet at abonnementet er aktivt, når en kalenderapp sist
  hentet det, og valgene. Endrede valg lagres med den samme lenken; «Lag ny
  lenke» og «Avslutt abonnementet» virker med en gang, etter et ja. Lenken kan
  ikke vises igjen (bare hashen er lagret): har brukeren mistet den, lager hen
  en ny.
- Ett abonnement per person og fagmiljø. Kalendernavnet er «Nanomol – »
  og fagmiljøets navn. Ingen påminnelser, og hendelsene er ledig tid, så de
  ikke endrer hva Outlooks planleggingsassistent viser. Vaktvarslene i Nanomol
  er uendret.

## 2. Innholdet

Vinduet er én måned bakover og tolv måneder fram fra i dag i fagmiljøet. Alt
leses som medarbeideren, gjennom kalenderens egne funksjoner
(`public.personal_kalenderabonnement_hent`, under), og gjøres om til
hendelser i `src/personal/abonnement/innhold.ts`:

- **Mine vakter:** egne vakter (statusene som fordeles, `vaktstatuser` i
  `_delt/personal/kalenderabonnement.ts`, som `allocatedTypes`) i den
  operative kalenderen. En vakt kan ikke stå der før den er publisert
  (`personal.kontroller_publisert`), så kladd, forslag og upubliserte planer
  kommer aldri med, heller ikke for planleggere og administratorer.
  Tilbaketrekking, vaktbytter og omfordeling vises ved neste henting.
- **Mine øvrige statuser:** de andre egne statusene, etter valgene. Et ønske
  heter det kalenderen kaller det («Ønske om fri»), og får «Ønske: » foran om
  navnet ikke sier det. En vanlig arbeidsdag uten status gir ingenting.
- **Periodene** er forløpene slik kalenderen viser dem (`personal_forlop`): én
  heldagshendelse over alle dagene, også tomme fridager periodene går over.
  Den deles der statusen ikke gjelder (et unntak i serien, eller en annen
  status den dagen), så den aldri står på en dag den ikke gjelder. Har en dag
  i perioden klokkeslett, eller flere av statusen samme dag (to møter), blir
  hver registrering en hendelse.
  Abonnementet har ingen egne regler for å slå sammen eller dele.
- **Felles aktiviteter:** bare forekomstene som gjelder medarbeideren etter
  målgruppen (`gjelder_meg`), ikke dem hen bare kan se («Synlig for alle»)
  eller administrerer. Tittel, dato og tid; aldri beskrivelsen. En aktivitet på
  én dag med tid får tiden; over flere dager blir den heldags. En aktivitet som
  gir en status, står bare som aktiviteten (med tiden) når aktivitetene er
  valgt, så den ikke står to ganger (#1028); uten aktivitetene står statusen
  den gir, som en status. «Slå av for meg» gjelder statusen, ikke aktiviteten.
- **Aldri med:** kollegers statuser og fravær, deltakerlister, merknader,
  beskrivelser, vaktfritak og andre administrative opplysninger, kladd og
  forslag. Funksjonen tar bare med feltene over (`kalenderabonnement.db.test.ts`
  prøver at merknader, beskrivelser og kollegers ID-er ikke står i svaret).
- **UID** er stabil så lenge hendelsen er den samme (statusen og første dag,
  eller aktivitetens forekomst; den samme statusen flere ganger samme dag, som
  to møter, får et nummer etter den første), og bundet til abonnementets ID, så ingen ID fra
  kalenderen står i fila. En periode som krymper eller vokser, beholder UID-en
  og får et nyere `LAST-MODIFIED`/`SEQUENCE` fra endringsloggen
  (`personal.endringer`, også slettinger dagen før og etter). Det som slettes
  eller ikke lenger er tilgjengelig, mangler ved neste henting, og appene
  fjerner det.
- Hver hendelse lenker tilbake til dagen i Nanomol (`#/personal/kalender/dag/<dato>/<fagmiljø>`);
  lenken krever innlogging og avslører ingenting i seg selv.

## 3. Lenken og sikkerheten

- **Nøkkelen:** `https://<vert>/api/kalender/<nøkkel>.ics`, med 64
  heksadesimale tegn fra to `gen_random_uuid()` (244 tilfeldige bit,
  `personal.ny_kalendernokkel`). Ingen navn, e-post eller ID i lenken.
- **Lagring:** databasen har bare SHA-256 av nøkkelen
  (`personal.kalenderabonnementer.nokkel_hash`). Nøkkelen står i svaret der den
  lages, i minnet i vinduet, og ellers bare i lenken brukeren kopierer. Den
  lagres aldri i nettleseren.
- **Ved hver henting** regner serveren ut hashen og kaller
  `public.personal_kalenderabonnement_hent` med tjenesterollen. Databasen
  sjekker at abonnementet finnes, at medlemskapet det ble laget i fortsatt er
  aktivt, bremsen, og så, som medarbeideren, kalenderens port
  (`personal.krev_tilgang`: funksjonen `personal`, rollen, aktivt medlemskap)
  og `personal-kalenderabonnement`. Alt som ikke er en gyldig lenke, gir det
  samme svaret: 404 «Kalenderen finnes ikke.»
- **Avslutning og erstatning** sletter eller bytter hashen: den gamle lenken
  virker ikke ved neste henting. Et avsluttet medlemskap sletter abonnementet
  (utløseren `medlemskap_kalenderabonnement`), så et senere medlemskap aldri
  gjør en gammel lenke gyldig igjen.
- **Ingenting annet:** lenken gir bare kalenderfila, aldri en innlogging eller
  andre data i Nanomol.
- **Mellomlagring:** `Cache-Control: private, no-cache` og `no-store` for
  Vercels CDN, så ingen delt cache kan gi én persons kalender til en annen.
- **Misbruk:** høyst 30 hentinger per abonnement per ti minutter
  (`personal.kalenderhentinger_per_vindu`), ellers 429 med `Retry-After`. En
  ukjent nøkkel koster ett oppslag på en unik indeks.
- **Logger:** koden skriver aldri adressen, nøkkelen eller innholdet til
  loggen, og feilsvar nevner den ikke. Men Vercels kjøringslogg registrerer
  stien for hvert kall, så lenken står der i loggens oppbevaringstid (Pro-planen:
  ett døgn), synlig bare for teamets medlemmer i Vercel. Supabase ser bare
  hashen. Lenken går aldri til analyse eller tredjeparter fra Nanomol; den
  sendes bare til kalenderappen brukeren selv velger.

## 4. Skjerming og aktivering

- Funksjonen `personal-kalenderabonnement` står i katalogen uten godkjenning
  (`*_personal_kalenderabonnement.sql`). Databasen nekter da `utprøving` og
  `på` i alle virkelige fagmiljøer, også OUS Klinisk farmakologi. Sandkasse
  har den på `utprøving` (`*_personal_kalenderabonnement_utproving.sql`), med
  de syntetiske medarbeiderne («Vis som»).
- Aktivering i et virkelig fagmiljø krever Peders uttrykkelige ja, og så en
  migrasjon med godkjenningen (`public.funksjonsgodkjenninger`) og bryteren,
  som for de andre funksjonene. OUS Klinisk farmakologi fikk den 16.12.2026
  (`*_personal_kalenderabonnement_aktivering.sql`, bare i produksjonen;
  `kalenderabonnementaktivering.test.ts` prøver den). Den virker bare når
  kalenderen står `på`, og endrer aldri en bryter som alt er satt.
- Brukerveiledningen (#794) har delen «Se kalenderen i Outlook eller på
  mobilen» (`ABONNEMENTSDEL` i `src/__tests__/qa/kalenderguideTekst.ts`, med
  bilder fra `kalenderguide.ts`, der laboratoriet kjører den samme
  migrasjonen).
- Avstenging: bryteren `av` i fagmiljøet; alle lenker svarer 404 med en gang,
  og abonnementene står til den slås på igjen.

## 5. Personvernvurdering og anbefaling før aktivering

Vurdert etter [personal.md](personal.md) §3.4 og
[databehandlere.md](databehandlere.md). Ingen reelle opplysninger er brukt.

- **Overføring til kalendertjenesten:** når medarbeideren abonnerer, henter
  kalendertjenesten (Microsoft 365, Google, Apple/iCloud eller andre) egne
  vakter, statuser og aktiviteter og lagrer dem der. Det er en ny mottaker av
  opplysninger om tilstedeværelse og fravær (Ferie, Borte, Avspasering), men
  uten grunn, merknad eller helseopplysninger. Medarbeideren velger selv
  tjenesten, og det er medarbeiderens egne opplysninger. Nanomol er ikke
  part i avtalen med tjenesten; mottakeren er medarbeideren (og
  tjenesteleverandøren for hen), ikke en databehandler for Nanomol.
- **Den hemmelige lenken:** den som får lenken, kan lese abonnementet til den
  avsluttes eller erstattes. Risikoen begrenses av at innholdet er smalt (bare
  egne opplysninger), at lenken kan byttes eller avsluttes med en gang, at
  medlemskapet sjekkes ved hver henting, og at den ikke kan gjettes.
- **Oppbevaring hos mottakeren:** det appen har hentet, står der til
  brukeren fjerner kalenderen; Nanomols slettefrister (24 mnd,
  [personal-oppbevaring.md](personal-oppbevaring.md)) gjelder ikke der, men
  vinduet sender bare én måned bakover, så eldre registreringer forsvinner ved
  neste henting.
- **Dataminimering:** standardvalgene er alt eget, unntatt ønsker; ingen
  merknader, beskrivelser, kolleger eller administrative felt.
- **Behandlingsgrunnlaget og behandlingsoversikten:** abonnementet er frivillig
  og på medarbeiderens initiativ, og grunnlaget i
  [personal-pilot.md](personal-pilot.md) §5 (berettiget interesse) kan
  dekke det, men oversikten bør få ett ledd om at medarbeideren kan sende
  egne opplysninger til en kalendertjeneste hen velger, og at lenken
  står i Vercels kjøringslogg ett døgn.

**Anbefaling: dette bør Peder avklare før aktivering i OUS Klinisk
farmakologi**

1. Ja eller nei til at medarbeiderne kan sende egne vakter og fravær til en
   kalendertjeneste de selv velger, og om OUS har regler for det. Anbefaling:
   tillat det, men anbefal Outlook på jobbkontoen (OUS' egen
   Microsoft 365) i veiledningen og informasjonen, og fraråd private kontoer
   for jobbkalenderen.
2. Avklart 16.12.2026 med prøvekalenderen: «Abonner fra nettet» i Outlook på
   nett med OUS-kontoen virker med en gang. «Fra Internett» i klassisk Outlook
   på Sykehuspartners PC gjør ingenting (trolig sperret), men en kalender lagt
   til på nett vises der også. Veiledningen viser derfor Outlook på nett.
3. Et ledd i behandlingsoversikten (personal-pilot.md §5) og informasjonen
   til kollegene (§4): frivillig, egne opplysninger, lenken er personlig, og
   hvordan man avslutter.
4. At lenken står i Vercels kjøringslogg i ett døgn (bare teamet ser den):
   godta det, eller be om at endepunktet flyttes bak en egen logg uten sti
   (mer arbeid, liten gevinst).

Ingen av punktene hindrer at den avslåtte løsningen slås sammen.

### 5.1 Vedtaket 16.12.2026

Peder sa ja 16.12.2026 til å slå på abonnementet i OUS Klinisk farmakologi
med anbefalingene over: medarbeiderne kan sende egne opplysninger til en
kalendertjeneste de selv velger, veiledningen og informasjonen anbefaler
Outlook på jobbkontoen og fraråder private kontoer for jobbkalenderen (punkt 1),
og lenken får stå ett døgn i Vercels kjøringslogg (punkt 4). Punkt 2 var
avklart med prøven samme dag. Punkt 3 er føringene under.

**Tillegg til behandlingsoversikten** ([personal-pilot.md](personal-pilot.md)
§5, som står uendret; føres over i den samlede oversikten i
[#671](https://github.com/peohol/nanomol/issues/671)):

| Felt | Tillegg |
| --- | --- |
| Behandling | Kalenderabonnementet: medarbeideren kan selv hente egne publiserte vakter, egne statuser og felles aktiviteter som gjelder hen, inn i en kalenderapp gjennom en personlig lenke |
| Opplysninger | Ingen nye i kalenderen. For abonnementet lagres valgene, tidspunktene og en hash av lenken (ikke lenken) |
| Mottakere | Kalendertjenesten medarbeideren selv velger (anbefalt: Outlook på jobbkontoen i OUS' Microsoft 365). Det skjer på medarbeiderens initiativ, og bare med egne opplysninger |
| Databehandlere | Som før. Vercel har lenken i kjøringsloggen i ett døgn ([databehandlere.md](databehandlere.md) §2.8) |
| Lagringstid | Abonnementet slettes når medarbeideren avslutter det eller medlemskapet avsluttes. Det kalenderappen alt har hentet, styres av medarbeideren og appen |
| Behandlingsgrunnlag | Som for kalenderen (berettiget interesse), med frivilligheten og dataminimeringen i interesseavveiningen |

**Informasjon til kollegene**, som tillegg til teksten i
[personal-pilot.md](personal-pilot.md) §4 (e-post er nok):

> **Nytt i kalenderen i Nanomol: se dine egne vakter i Outlook**
>
> Du kan nå få dine egne vakter, statusene dine og de felles aktivitetene
> som gjelder deg, inn i kalenderen din. Trykk «Abonner på kalender» i
> kalenderen eller nederst i «Min plan», og følg veiledningen.
>
> - **Frivillig.** Bruk Outlook på nett med jobbkontoen («Legg til kalender»
>   → «Abonner fra nettet»); da kommer den også i Outlook på PC-en. Legg den
>   helst ikke i en privat kalender.
> - **Bare dine egne opplysninger,** aldri kollegenes, merknader eller planer
>   som ikke er publisert.
> - **Lenken er personlig.** Alle som har den, kan se det som står i
>   abonnementet. Del den ikke. Du kan lage en ny lenke eller avslutte
>   abonnementet når som helst, og da slutter den gamle å virke med en gang.
> - **Nanomol gjelder.** Kalenderappen henter endringer selv, og det kan ta
>   flere timer. Sjekk alltid Nanomol ved endringer på kort varsel.

## 6. Ytelse og kostnad

Én henting er ett kall til Vercel (en kort funksjon i Stockholm) og ett
databasekall med noen få lesinger for én person og én oppdatering av
abonnementsraden. Appene henter fra hver time til en gang i døgnet. Med 12
medarbeidere og to apper hver er det høyst rundt 600 kall i døgnet, godt
innenfor det Pro-planen og Supabase-planen alt dekker: ingen merkbar
kostnad. Uendret innhold gir `304` uten fil. Det finnes ingen periodiske
jobber og ingen ny infrastruktur.

## 7. Kjente begrensninger

- Kalenderappene bestemmer selv hvor ofte de henter, og ingen gjør det
  straks: ofte flere timer, Google og Outlook noen ganger mer enn et døgn. Endringer på kort
  varsel må sjekkes i Nanomol.
- Abonnementet er enveis: endringer i kalenderappen kommer ikke tilbake.
- Lenken kan ikke vises igjen; en ny lenke må legges til på nytt i appen.
- Google Kalender kan bare legge til abonnementet i nettleseren på PC.
- I Sandkasse følger abonnementet «Vis som» (den syntetiske medarbeideren
  brukeren viser seg som ved hentingen).
- Vercels vern mot roboter kan svare `403` med `x-vercel-mitigated:
  challenge` på `/api/kalender/*` (sett fra skymiljøet 16.12.2026, mens
  forsiden svarte normalt). Slutter abonnementene å oppdatere seg, sjekk
  brannmuren og angrepsvernet for `/api` i Vercel først.

## 8. Prøvekalenderen

`https://nanomol.no/api/kalender/prove.ics` er et abonnement med bare
oppdiktede hendelser, uten innlogging og uten database. Den er til for å prøve
om en kalenderapp (først Outlook i OUS' miljø) kan abonnere på Nanomol, og
hvordan appen viser det abonnementet vil inneholde. Alt regnes ut fra klokka i
`src/personal/abonnement/provekalender.ts`:

| Hendelse | Prøver |
| --- | --- |
| «Sist hentet dd.mm. kl. tt:mm» i dag | Når appen sist hentet kalenderen (tittelen endres ved hver henting) |
| «Hjemmekontor» i morgen | Heldagshendelse, og lenken tilbake til dagen i Nanomol |
| «Vakt 1» og «Møte kl. 09.00–10.30» om to dager | Heldag og klokkeslett samme dag |
| «Kveld kl. 16.00–24.00» | Klokkeslett som slutter ved midnatt |
| «Flyttes hver dag» | Står alltid tre dager fram: flytter seg en dag hvert døgn, uten å bli dobbel |
| «Bare på partallsdatoer» | Finnes når dagens dato er et partall, og forsvinner ellers |
| Æ Ø Å, «sitat», komma, semikolon og skråstrek | Tegnkoding og maskering |
| En lang tittel | Bretting av lange linjer midt i norske tegn |
| «Ferie (tre dager)» | Heldagshendelse over flere dager (eksklusiv sluttdato) |
| «Fagmøte hver onsdag» kl. 08.15–09.00 | En gjentakende aktivitet: åtte onsdager, der den tredje er tatt bort og den fjerde er flyttet til torsdag |
| «Kl. 08.00 (vintertid)» og «(sommertid)» | Samme klokkeslett på hver side av overgangen til sommertid i mars |

## 9. Filformatet

`src/personal/abonnement/ics.ts` skriver iCalendar etter RFC 5545, og bare det
abonnementet trenger:

- **Gjentakelser** regnes ut av kalenderen selv og sendes som enkeltforekomster
  med hver sin stabile `UID`, ikke som `RRULE` med unntak. Da viser alle appene
  akkurat det kalenderen i Nanomol viser, også unntak, flyttede forekomster og
  enkeltendringer, uten at hver app tolker reglene selv.
- **Heldagshendelser** har `VALUE=DATE` og eksklusiv sluttdato
  (`X-MICROSOFT-CDO-ALLDAYEVENT` for Outlook).
- **Klokkeslett** regnes om til UTC fra fagmiljøets tidssone, med plattformens
  tidssonedata (`Intl`). Sommertid avgjøres da her, og appene trenger ingen
  `VTIMEZONE`. Et klokkeslett som ikke finnes om våren, flyttes en time fram; et
  som finnes to ganger om høsten, er det første. En hendelse som begynner og
  slutter i timen som hoppes over, beholder lengden sin fra den nye starten, så
  slutten alltid er etter starten (#1114).
- **En kalender uten hendelser** har én komponent likevel, fordi RFC 5545
  krever minst én: en `VTIMEZONE` for UTC som ingenting viser til (#1114).
- **Tekst** renses for kontrolltegn og linjeskift og maskeres (`\`, `;`, `,`),
  så en tittel ikke kan lage nye linjer eller egenskaper. Linjene brettes etter
  75 byte uten å dele et tegn, og avsluttes med CRLF.
- **Ingen påminnelser** (`VALARM`), deltakere, arrangør eller beskrivelser.
  Hendelsene er `TRANSPARENT` (ledig), så de ikke gjør noen opptatt.
- **Samme innhold gir samme fil:** ingenting avhenger av klokka (`DTSTAMP` er
  tidspunktet hendelsen sist ble endret, når kalenderen vet det, ellers fast).
  Med et endringstidspunkt får hendelsen også `LAST-MODIFIED` og `SEQUENCE`
  (sekunder siden 2026, høyst det største heltallet iCalendar tillater), så
  appene som bare oppdaterer når versjonen øker (særlig Google), tar med
  endringen, også når to endringer kommer i samme minutt (#1114).

## 10. Svaret

`GET /api/kalender/<fil>.ics` (`api/kalender/[fil].js`, logikken i
`src/personal/abonnement/endepunkt.ts`):

- `Cache-Control: private, no-cache`, og `no-store` for Vercels CDN: svaret
  blir aldri liggende i et delt mellomlager.
- `ETag` av innholdet: en app som spør med `If-None-Match`, får `304` uten
  innhold når ingenting er endret.
- `REFRESH-INTERVAL` og `X-PUBLISHED-TTL` ber om henting hver time, men
  appene bestemmer selv; Outlook kan bruke mer enn et døgn.

- Svarene uten kalender er korte tekster med `no-store`: 404 for alt som
  ikke er en gyldig lenke, 429 med `Retry-After` når bremsen slår inn, 503
  når databasen ikke svarer, 405 for andre metoder enn `GET` og `HEAD`.

## 11. Prøvene

- `src/__tests__/personal/kalenderabonnement-ics.test.ts`: filformatet, med
  fasiten for sommertid skrevet for hånd, prøvekalenderen og svarene.
- `src/__tests__/personal/kalenderabonnement-rfc.test.ts`: fila lest med en
  uavhengig leser (`kalenderabonnement-icsleser.ts`, fra revisjonen i #1072)
  og holdt mot RFC 5545: prøvekalenderen hver dag i et år, timen som hoppes
  over om våren, versjonsnummeret og den tomme kalenderen.
- `src/__tests__/personal/kalenderabonnement.db.test.ts`: lage, endre,
  erstatte og avslutte; ugyldige valg; hentingen bare for tjenesterollen;
  funksjonen og kalenderen av; medlemskapet avsluttet og meldt inn igjen;
  bremsen; bare egne vakter og statuser, ønsket bare når det er valgt,
  perioder delt der statusen ikke gjelder, slettinger, endringstidspunkt;
  aktiviteter etter målgruppen, ikke for administratoren; ingen merknader,
  beskrivelser eller kolleger; planleggeren får bare sitt eget; nøkkelen gir
  bare fagmiljøet den ble laget i; hele veien gjennom serverendepunktet.
- `src/__tests__/personal/tilgangsmatrise.test.ts`: de tre funksjonene for
  nettleseren for alle roller og alle utenfor, og at hentingen avviser alle
  innloggede.
- Nettleseren: `src/__tests__/qa/personalkalenderabonnement.ts` (QA KA1–KA3:
  PC og mobil, lage, endre, ny lenke, avslutte).
