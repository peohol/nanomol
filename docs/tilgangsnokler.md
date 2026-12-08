# Tilgangsnøkler (passkeys)

Leses når noe ved tilgangsnøklene skal endres, prøves eller slås på. Bestilt
av Peder 06.12.2026 ([#736](https://github.com/peohol/nanomol/issues/736))
og åpnet for alle medarbeiderne 08.12.2026
([#779](https://github.com/peohol/nanomol/issues/779)); bygger på innloggingen med engangskode i [innlogging.md](innlogging.md).
Personvernet står i [innlogging-personvern.md](innlogging-personvern.md).

## Kort fortalt

En tilgangsnøkkel lar en bruker logge inn med fingeren, ansiktet eller
PIN-koden på enheten (eller med mobilen ved siden av PC-en), uten kode på
e-post. Nøkkelen er knyttet til `nanomol.no` og kan ikke lures fram av en
falsk side. Den hemmelige delen blir på enheten; Nanomol får bare den
offentlige delen og lagrer ingen biometri.

Systemarkitektene prøvde nøklene først, i en pilot som ble slått på
07.12.2026 etter Peders ja (brukerverifiseringen godtatt som «foretrukket»,
se under). 08.12.2026 åpnet Peder dem for alle medarbeiderne: alle med
aktivt medlemskap kan bruke dem, men ikke de tekniske kontoene. Engangskoden,
passordet i overgangen og «Hold meg innlogget» virker som før, for alle.
Ingen innloggingsvei er tatt bort.

| Hvem | Hva de ser |
| --- | --- |
| Aktivt medlem (også systemarkitektene), bryterne på, på `nanomol.no` | «Logg inn med tilgangsnøkkel» på innloggingssiden; «Tilgangsnøkler» i kontopanelet (Kontoen din → «Endre navn, stilling og profilbilde») |
| Tekniske kontoer, kontoer uten aktivt medlemskap, eller piloten av | Ingenting nytt i kontopanelet. Prøver de likevel rett mot Auth, sier serveren nei |
| Alle på `ousfar.vercel.app` | Ingen nøkkelknapp; engangskode og passord som før |

## Rammene

- Supabases egen støtte for tilgangsnøkler (Auth v2.197 og nyere; i
  produksjonen v2.199 da piloten ble bygget), ikke egen kode for WebAuthn.
  Ingen nye kostnader. Supabase merker den som eksperimentell, se
  [Restrisiko](#restrisiko).
- Domenet (WebAuthn «RP-ID») er `nanomol.no`, avledet av
  `KANONISK_ADRESSE`. Det står fast: byttes det, slutter alle nøklene å
  virke. Den gamle adressen kan ikke bruke nøklene, fordi et domene bare kan
  godta sine egne adresser. Forhåndsvisninger på Vercel kan ikke heller.
- Engangskoden til jobbadressen er reserven og veien inn for en ny enhet.
  Ingen private adresser eller telefonnumre samles inn.

## Delene

| Hvor | Hva |
| --- | --- |
| `supabase/migrations/20261206190000_tilgangsnokler.sql` | Pilotbryteren, hvem som kan bruke nøkler, åpningen for en ny nøkkel, vaktene på Auths tabeller, loggen, adresseendringen og kroken |
| `supabase/migrations/20261208073000_tilgangsnokler_alle.sql` | Bryteren `alle_medlemmer` og den gjeldende regelen for hvem som kan bruke nøkler (#779) |
| `supabase/functions/_delt/tilgangsnokkel.ts` | Domenet, adressene, fristene og lengste navn, felles for app, drift og tester |
| `src/drift/authInnstillinger.ts` (`NOKKELINNSTILLINGER`) | Auth-innstillingene for nøklene i produksjonen |
| `supabase/config.toml` (`[auth.passkey]`, `[auth.webauthn]`) | De samme lokalt, med `localhost` som domene |
| `src/auth/tilgangsnokler.ts` | Det appen sier til Auth og databasen, og meldingene ved feil |
| `src/auth/nokkelgodkjenning.ts` | Godkjenningen av en ny nøkkel med den ferske økten, rett før svaret går til Auth |
| `src/auth/meldinger.ts` | Meldingene til brukeren (også for engangskoden) |
| `src/components/konto/Innlogging.tsx` | Knappen «Logg inn med tilgangsnøkkel» |
| `src/components/konto/Tilgangsnokler.tsx` | Listen, «Legg til», «Gi nytt navn», «Fjern» og bekreftelsen med kode |

Prøves av `src/__tests__/tilgangsnokler.test.ts` (databasen: kroken,
ferskheten, godkjenningen, vaktene, fjerningen, loggen, fristene),
`src/__tests__/nokkelgodkjenning.test.ts` (godkjenningen i appens nettkall),
`src/__tests__/tilgangsnokler.ui.test.tsx` (siden og panelet),
`src/__tests__/authinnstillinger.test.ts` (domenet, adressene og kravet om
kroken) og, mot ekte Auth i en ekte nettleser med virtuelle nøkler på PC
og mobil, `src/__tests__/qa/tilgangsnokkelflyt.ts`.

## Hvem og når: serveren avgjør

To brytere, begge på serversiden, må stå på:

1. **Auth** (`passkey_enabled` og domenet), lagt inn med
   `npm run auth:innstillinger -- --bruk --tilgangsnokler`. Skriptet nekter
   før vaktene finnes i databasen, og når innloggingskroken ikke er på i
   Auth (eller slås på i samme kjøring med `--krok`); kontrollen etter
   endringen krever begge.
2. **Piloten** (`intern.tilgangsnokkel_pilot`), én rad som bare endres med
   en migrasjon og føres i tilgangsloggen. `paa` slår nøklene av og på;
   `alle_medlemmer` avgjør om de gjelder alle aktive medlemmer (på siden
   08.12.2026) eller bare systemarkitektene. Raden har også bryteren for
   [innloggingen med mobilen](mobilinnlogging.md).

De virker ulikt når de slås av:

| Slått av | Ny nøkkel | Ny innlogging med nøkkel | Økter som alt er startet med nøkkel |
| --- | --- | --- | --- |
| `passkey_enabled` (Auth) | Nei | Nei, med en gang | Fornyes som før til de avsluttes |
| Piloten (databasen) | Nei | Nei (kroken) | Fornyes ikke; stenges innen en time |

`intern.kan_bruke_tilgangsnokler(bruker)` er sann når piloten står på,
kontoen ikke er en teknisk konto, har aktivt medlemskap i et aktivt
fagmiljø (en systemarkitekt regnes alltid som aktiv) og, når
`alle_medlemmer` står av, er systemarkitekt (ikke tilbakekalt). Den brukes
overalt, også av [innloggingen med mobilen](mobilinnlogging.md):

- **Kroken** (`public.tilgangstoken_hook`) slipper nå også `passkey` gjennom,
  men bare for dem; ellers 403. Det gjelder også fornyelsen av en økt som
  ble startet med en nøkkel (`amr`), så piloten av eller et avsluttet
  medlemskap (med `alle_medlemmer` av: systemarkitektrollen tilbakekalt)
  stenger økten ved neste fornyelse. Alt annet i kroken er uendret: lenker
  og PKCE avvises, koden må være brukt opp i samme transaksjon, adressen må
  stemme, og passordet avvises i modus `kode`.
- **Fersk innlogging** (`intern.fersk_innlogging`): tokenet kommer fra en
  innlogging med kode eller nøkkel de siste ti minuttene (`amr`), økten i
  tokenet (`session_id`) finnes fortsatt for kontoen og er ikke utløpt,
  adressen i tokenet er kontoens adresse nå, og postkassen er bekreftet med
  en kode. En gammel økt, en passordøkt, en avsluttet økt eller et token fra
  før en adresseendring holder ikke; da ber appen om en ny kode først.
- **Ny nøkkel**, i fire steg:
  1. Den ferske økten åpner registreringen (`public.apne_nokkelregistrering()`,
     ett minutt, for adressen kontoen har).
  2. Auth gir en registreringsutfordring, og enheten lager nøkkelen.
  3. Rett før svaret går til Auth, godkjenner den samme økten nøyaktig
     denne nøkkelen (ID-en enheten ga) for denne utfordringen
     (`public.godkjenn_tilgangsnokkel`). Appen gjør det i sitt eget nettkall
     til Auth (`src/auth/nokkelgodkjenning.ts`), med det samme tokenet, og
     sender ikke svaret når databasen sier nei.
  4. Auth kontrollerer svaret, bruker opp utfordringen og lagrer nøkkelen.
     Vakten lagrer den bare når ID-en er den godkjente, utfordringen den
     gjaldt er brukt opp, den godkjennende økten fortsatt finnes, adressen er
     den samme og kontoen fortsatt kan bruke nøkler. Godkjenningen og
     åpningen brukes opp, og økten som godkjente, føres i loggen.
- **Vaktene** på Auths tabeller håndhever det også mot direkte kall:
  `auth.webauthn_challenges` tar imot en registreringsutfordring bare mens
  en åpning står (innloggingens utfordring slipper alltid, den gir ingenting
  alene), og `auth.webauthn_credentials` lagrer en nøkkel bare med en
  godkjenning som over. En eldre økt på kontoen kan få en utfordring mens
  åpningen står, men ikke godkjenne noe, så Auth lagrer ingen nøkkel for den.
  Registrering av nye kontoer med nøkkel (`signup`) avvises alltid.
- **Fjernet nøkkel:** alle kontoens innlogginger som er gjort med en
  tilgangsnøkkel, avsluttes (øktene slettes, så de verken fornyes eller
  holder som ferske), unntatt økten som fjerner nøkkelen i appen
  (`public.fjern_tilgangsnokkel`). Auth knytter ikke en økt til nøkkelen den
  ble startet med, så de andre nøkkeløktene går med. Kode- og passordøktene
  står. Fjerningen i appen krever at økten som fjerner, fortsatt gjelder
  (`intern.okt_gjelder`, den samme kontrollen som i ferskheten, men uten krav
  om at innloggingen er ny): et token fra en avsluttet økt kan ikke fjerne
  eierens nøkler eller logge ut de andre enhetene.

## Serverkontrollene

| Hva | Hvem kontrollerer | Hvordan |
| --- | --- | --- |
| Utfordringen og gjenbruk | Auth | Lagres med utløpstid og brukes opp ved første svar (`webauthn_challenge_not_found` ved gjenbruk, `webauthn_challenge_expired` etter fristen), og må være av riktig type |
| Domenet og adressen | Auth | RP-ID `nanomol.no`, og svaret må komme fra `https://nanomol.no`; alt annet avvises av Auth og av nettleseren |
| Brukerverifisering (PIN, finger, ansikt) | Enheten; Auth ber om den | Auth ber om den som «preferred» og lagrer ikke om den ble gjort; se [Restrisiko](#restrisiko) |
| Kopierte nøkler | Auth, delvis | Signaturtelleren lagres ved hver bruk, men Auth avviser ikke en teller som går baklengs (synkroniserte nøkler har ofte ingen teller) |
| Andre kontoers nøkler | Auth | Liste, navn og fjerning gjelder bare den innloggedes egne nøkler |
| Sperret konto | Auth og kroken | Auth avviser utestengte kontoer og ubekreftede adresser; kroken avviser alle som ikke kan bruke nøkler (over) |
| Hvem og når | Databasen | Kroken, åpningen og vaktene over |

Den lokale kontrollen viste i tillegg at en fjernet nøkkel gir
`webauthn_verification_failed` (Auth skiller den ikke fra et ugyldig svar),
og at en registreringsutfordring som vakten stopper, gir HTTP 500 fra Auth
(unntaket i vakten). Appen spør aldri uten åpning, så det ser bare den som
går rett mot API-et.

## Nøklenes livssyklus

| Hendelse | Hva skjer |
| --- | --- |
| Ny enhet | Logg inn med kode på enheten (eller logg inn med passord og bekreft med en kode), og legg til en nøkkel i kontopanelet |
| Mistet eller byttet enhet | Logg inn med kode et annet sted, og fjern nøkkelen i listen. Den virker ikke lenger, med en gang, og innloggingene med tilgangsnøkkel på de andre enhetene avsluttes (de logger inn på nytt) |
| Ny e-postadresse | Alle nøklene og en åpen registrering fjernes i samme transaksjon som adressen endres, og hver fjerning føres i loggen. Kodene trekkes tilbake og øktene slettes som før ([innlogging.md](innlogging.md#koder-og-adresseendring)). En systemarkitekt får ikke ny adresse av en annen (systemarkitektvernet) |
| Kompromittert konto | Tilgangsnøklene av i Auth stopper nye nøkkelinnlogginger med en gang. Så fjernes alle kontoens nøkler med `select intern.fjern_tilgangsnokler('<konto-id>', '<grunn>')` (drift, i en migrasjon eller som eier av databasen): det avslutter alle nøkkeløktene, også når ingen nøkler er igjen (eieren kan ha fjernet den siste selv), og føres i loggen med grunnen. Kode- og passordøktene står; trengs det, avsluttes de med nødprosedyren under. Piloten av alene fjerner ingen nøkler; de ville virket igjen når den slås på. Medlemskapet avsluttes (og en systemarkitektrolle trekkes tilbake) etter de vanlige reglene. Se også nødprosedyren i [innlogging.md](innlogging.md#når-ingen-kan-logge-inn-nødprosedyren) |
| Sperring og avsluttet medlemskap | Nøkkelen virker bare så lenge kontoen har aktivt medlemskap i et aktivt fagmiljø (en systemarkitekt alltid). Et avsluttet medlemskap eller et stengt fagmiljø stenger innlogging og fornyelse; nøklene står, og virker igjen om medlemskapet gjenopprettes. Med `alle_medlemmer` av gjelder det samme for en tilbakekalt systemarkitektrolle |
| Sletting av kontoen | Nøklene slettes med kontoen (Auths fremmednøkkel), og fjerningen føres i loggen |
| Gjenoppretting | Engangskoden til jobbadressen, som før. Nøkkelen er aldri eneste vei inn |
| Piloten av | Nøklene står, men kan ikke brukes. Slås den på igjen, virker de; derfor fjernes nøklene til en kompromittert konto først (over) |

**Restlevetid:** et tilgangstoken som alt er utstedt, gjelder til det går
ut, høyst en time (`jwt_exp`), også når økten er avsluttet. Det kan da lese
som før, men ikke åpne for eller godkjenne en ny nøkkel (økten må finnes).
Kroken stopper neste fornyelse når piloten slås av eller medlemskapet
avsluttes, og en avsluttet økt kan ikke fornyes.

## Brukergrensesnittet

- **Innloggingssiden:** knappen kommer under «Send engangskode» og under
  «Logg inn» i passordveien, etter et lite «eller». Den vises for alle (siden
  vet ikke hvem som logger inn) bare når piloten står på, nettleseren kan bruke nøkler og adressen er
  `nanomol.no` (lokalt `localhost`). «Hold meg innlogget» gjelder også her.
  Avbrutt, ingen nøkkel og fjernet nøkkel gir en melding som viser til
  engangskoden.
- **Kontopanelet:** «Tilgangsnøkler», bare for dem som kan bruke dem. Hver
  nøkkel har navn, når den ble lagt til og sist brukt, og knappene
  «Gi nytt navn» og «Fjern» (med bekreftelse). En ny nøkkel markeres og får
  navnefeltet med en gang. Er innloggingen for gammel, ber panelet om en
  engangskode til kontoens egen adresse først, og legger til nøkkelen rett
  etter. På feil adresse forklarer panelet at nøkler bare virker på
  `nanomol.no`.

## Aktiveringen og åpningen for alle (Peders ja)

Forutsetninger: uavhengig kontroll av PR-en, Peders mottakstest av
engangskoden (reserven) og hans uttrykkelige ja, og hans beslutning om
brukerverifiseringen (under). Full CI grønn på den endelige versjonen.

**Beslutningspunkt for Peder, brukerverifisering** (avgjort 07.12.2026:
godtatt for piloten): Supabase ber enheten om
fingeren, ansiktet eller PIN-koden som «foretrukket», ikke «påkrevd», og
lagrer ikke om den ble gjort. Nanomol kan derfor ikke kreve den på
serveren. I praksis spør mobiler og PC-er med lås alltid, men en
sikkerhetsnøkkel uten PIN (for eksempel en enkel USB-nøkkel) kan logge inn
med bare et trykk. Valget er å godta det for piloten (anbefalt: piloten
gjelder bare systemarkitektene, og nøkkelen må uansett være i hånden), eller
å vente til Supabase kan kreve det.

1. **Auth:** `npm run auth:innstillinger -- --bruk --tilgangsnokler` (etter
   at migrasjonen er rullet ut, og bare med innloggingskroken på). Ufarlig
   alene: piloten står av, så ingen kan legge til eller bruke en nøkkel.
2. **Piloten:** en migrasjon, for eksempel
   `supabase/migrations/<tid>_tilgangsnokkel_pilot_pa.sql`:

   ```sql
   -- Piloten med tilgangsnøkler for systemarkitektene slås på (#736, Peders ja <dato>).
   select set_config('ousfar.tilgangsgrunn', 'Piloten med tilgangsnøkler slås på (#736, Peders ja)', true);
   update intern.tilgangsnokkel_pilot set paa = true;
   ```
3. **Kontroll i produksjonen** (bare lesing): `select intern.tilgangsnokkel_pilot()`,
   Auth-innstillingene (`npm run auth:innstillinger`), at innloggingssiden på
   `nanomol.no` viser knappen og at `ousfar.vercel.app` ikke gjør det.

4. **Åpningen for alle** (#779, Peders ja 08.12.2026): migrasjonen
   `20261208073000_tilgangsnokler_alle.sql` la til bryteren og satte
   `alle_medlemmer = true` med grunnen i tilgangsloggen. Ingen endring i
   Auth eller appen trengtes: kontopanelet spør serveren om den innloggede
   kan bruke nøkler. Åpningen bruker den samme brukerverifiseringen som
   piloten («foretrukket», over); beslutningen 08.12.2026 gjaldt åpningen,
   ikke brukerverifiseringen særskilt.

**Tilbake til bare systemarkitektene:** en migrasjon med
`update intern.tilgangsnokkel_pilot set alle_medlemmer = false` (og
tilgangsgrunnen som over). De andres nøkler står, men kan ikke brukes, og
nøkkeløktene deres fornyes ikke (stenges innen en time); innloggingen med
mobilen følger med.

**Tilbakeføring:** tilgangsnøklene av i Auth (`passkey_enabled = false`)
stopper nye nøkkelinnlogginger med en gang; piloten av med en ny migrasjon
(`paa = false`) stopper i tillegg fornyelsen av nøkkeløktene (se tabellen
under «Hvem og når»). Ingen data må ryddes, unntatt ved en kompromittert
konto (nøklene fjernes, se livssyklusen).

## Praktisk aksept

Systemarkitektene prøver på `nanomol.no` og fører hva som virket og hva som
var sperret, i #736; det brukes i innloggingsveiledningen for medarbeiderne. At Windows tillater PIN, betyr ikke at nettleseren på
en OUS-PC tillater tilgangsnøkler.

| Enhet | Prøves |
| --- | --- |
| Android, i nettleseren og som installert app | Legge til, logge inn, «Hold meg innlogget» |
| iPhone, i Safari og som installert app (kan prøves av en kollega i piloten) | Det samme |
| Privat PC | Legge til, logge inn |
| OUS-PC med Windows Hello/PIN | Om nettleseren tillater det |
| OUS-PC med mobilens nøkkel (QR/Bluetooth) | Om det tillates |
| OUS-PC uten nøkkel | Engangskoden virker |
| Mobil uten jobbpostkasse, etter første registrering | Innlogging med nøkkel alene |

En app installert fra `ousfar.vercel.app` kan ikke bruke nøklene; den må
installeres fra `nanomol.no`.

## Restrisiko

- **Eksperimentelt i Supabase:** supabase-js krever
  `experimental: { passkey: true }`, og API-et kan endre seg. Testene over
  fanger en endring før den når produksjonen.
- **Brukerverifisering:** Auth ber om den som «preferred» og lagrer ikke om
  den ble gjort, så serveren kan ikke kreve den. Mobiler og PC-er med
  fingeravtrykk, ansikt eller PIN gjør den i praksis alltid. Peder godtok
  det for piloten 07.12.2026, og åpningen for alle 08.12.2026 bruker den
  samme ordningen (se Aktiveringen). Kan Supabase senere kreve den, er det
  et valg for Peder om den skal kreves.
- **Synkroniserte nøkler:** nøkler i iCloud-nøkkelringen eller Googles
  passordlager følger med kontoen der. Den som tar over en slik konto, kan
  bruke nøkkelen; det er brukerens ansvar å sikre den, som for e-posten.
- **Adresseendring av en administrator:** en administrator i fagmiljøet kan
  endre adressen til sine medlemmer, som før. Det fjerner alle nøklene til
  kontoen, og en ny nøkkel krever en fersk kode til den nye adressen; nøklene
  gir ingen ny vei inn utover det koden alt gir.
- **Restlevetid:** høyst en time etter at piloten slås av, medlemskapet
  avsluttes eller en nøkkel fjernes (se over).
- **Utfordringen er ikke bundet til økten:** Auth sier ikke til databasen
  hvilken økt som ber om registreringsutfordringen, så en eldre økt på
  kontoen kan få en mens åpningen står (ett minutt). Den kan ikke godkjenne
  noen nøkkel, så Auth lagrer ingen for den (prøvd mot ekte Auth). Det eneste
  som gjenstår, er en angriper som har en slik økt, kjenner ID-en til
  nøkkelen eierens enhet lager, og har en programvarenøkkel som lager en
  nøkkel med nøyaktig den ID-en, i sekundene før eierens egen blir lagret.
  Da får eieren «Nøkkelen ble ikke lagt til», og den fremmede nøkkelen står i
  listen og loggen og kan fjernes.
- **Ingen administratorflate:** en administrator kan ikke fjerne andres
  nøkler i appen. Nødstoppen er Auth-bryteren eller piloten, og
  `intern.fjern_tilgangsnokler` for en konto; en enkelt nøkkel kan fjernes
  med Auths administrator-API (det føres i loggen uten aktør, og avslutter
  kontoens nøkkeløkter).
