# Tilgangsnøkler (passkeys): piloten for systemarkitektene

Leses når noe ved tilgangsnøklene skal endres, prøves eller slås på. Bestilt
av Peder 06.12.2026 ([#736](https://github.com/peohol/nanomol/issues/736));
bygger på innloggingen med engangskode i [innlogging.md](innlogging.md).
Personvernet står i [innlogging-personvern.md](innlogging-personvern.md).

## Kort fortalt

En tilgangsnøkkel lar en bruker logge inn med fingeren, ansiktet eller
PIN-koden på enheten (eller med mobilen ved siden av PC-en), uten kode på
e-post. Nøkkelen er knyttet til `nanomol.no` og kan ikke lures fram av en
falsk side. Den hemmelige delen blir på enheten; Nanomol får bare den
offentlige delen og lagrer ingen biometri.

Piloten gjelder bare systemarkitektene, og er **av** til Peder sier ja.
Engangskoden, passordet i overgangen og «Hold meg innlogget» virker som før,
for alle. Ingen innloggingsvei er tatt bort.

| Hvem | Hva de ser |
| --- | --- |
| Systemarkitekt, piloten på, på `nanomol.no` | «Logg inn med tilgangsnøkkel» på innloggingssiden; «Tilgangsnøkler» i kontopanelet (Kontoen din → «Endre navn, stilling og profilbilde») |
| Alle andre, eller piloten av | Ingenting nytt. Prøver de likevel rett mot Auth, sier serveren nei |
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
| `supabase/functions/_delt/tilgangsnokkel.ts` | Domenet, adressene, fristene og lengste navn, felles for app, drift og tester |
| `src/drift/authInnstillinger.ts` (`NOKKELINNSTILLINGER`) | Auth-innstillingene for nøklene i produksjonen |
| `supabase/config.toml` (`[auth.passkey]`, `[auth.webauthn]`) | De samme lokalt, med `localhost` som domene |
| `src/auth/tilgangsnokler.ts` | Det appen sier til Auth og databasen, og meldingene ved feil |
| `src/auth/meldinger.ts` | Meldingene til brukeren (også for engangskoden) |
| `src/components/konto/Innlogging.tsx` | Knappen «Logg inn med tilgangsnøkkel» |
| `src/components/konto/Tilgangsnokler.tsx` | Listen, «Legg til», «Gi nytt navn», «Fjern» og bekreftelsen med kode |

Prøves av `src/__tests__/tilgangsnokler.test.ts` (databasen: kroken,
vaktene, loggen, fristene), `src/__tests__/tilgangsnokler.ui.test.tsx`
(siden og panelet), `src/__tests__/authinnstillinger.test.ts` (domenet og
adressene) og, mot ekte Auth i en ekte nettleser med virtuelle nøkler på PC
og mobil, `src/__tests__/qa/tilgangsnokkelflyt.ts`.

## Hvem og når: serveren avgjør

To brytere, begge på serversiden, må stå på:

1. **Auth** (`passkey_enabled` og domenet), lagt inn med
   `npm run auth:innstillinger -- --bruk --tilgangsnokler`. Skriptet nekter
   før vaktene finnes i databasen.
2. **Piloten** (`intern.tilgangsnokkel_pilot`), én rad som bare endres med
   en migrasjon og føres i tilgangsloggen.

`intern.kan_bruke_tilgangsnokler(bruker)` er sann når piloten står på,
kontoen er systemarkitekt (ikke tilbakekalt), ikke er en teknisk konto og
har aktivt medlemskap (en systemarkitekt regnes alltid som aktiv). Den
brukes overalt:

- **Kroken** (`public.tilgangstoken_hook`) slipper nå også `passkey` gjennom,
  men bare for dem; ellers 403. Det gjelder også fornyelsen av en økt som
  ble startet med en nøkkel (`amr`), så piloten av eller rollen tilbakekalt
  stenger økten ved neste fornyelse. Alt annet i kroken er uendret: lenker
  og PKCE avvises, koden må være brukt opp i samme transaksjon, adressen må
  stemme, og passordet avvises i modus `kode`.
- **Ny nøkkel** krever en åpning fra `public.apne_nokkelregistrering()`:
  kontoen kan bruke nøkler, postkassen er bekreftet med en kode, og økten
  har en innlogging med kode eller nøkkel de siste ti minuttene (lest av
  `amr` i tokenet). En gammel økt eller en passordøkt holder ikke; da ber
  appen om en ny kode først. Åpningen gjelder adressen kontoen hadde, og
  gir nøyaktig én registreringsutfordring innen ett minutt (appen ber om den
  med en gang). Nøkkelen lagres bare når nettopp den utfordringen er brukt
  opp av Auth, og åpningen forsvinner med den. Økten som bestod
  ferskhetskravet, føres i loggen sammen med nøkkelen.
- **Vaktene** på Auths tabeller håndhever det også mot direkte kall:
  `auth.webauthn_challenges` tar imot en registreringsutfordring bare når
  den kan binde den til en ledig åpning (innloggingens utfordring slipper
  alltid, den gir ingenting alene), og `auth.webauthn_credentials` lagrer
  en nøkkel bare når den bundne utfordringen er brukt opp. En eldre eller
  annen utfordring gir ingenting. Registrering av nye kontoer med nøkkel
  (`signup`) avvises alltid.

## Serverkontrollene

| Hva | Hvem kontrollerer | Hvordan |
| --- | --- | --- |
| Utfordringen og gjenbruk | Auth | Lagres med utløpstid og brukes opp ved første svar (`webauthn_challenge_not_found` ved gjenbruk, `webauthn_challenge_expired` etter fristen), og må være av riktig type |
| Domenet og adressen | Auth | RP-ID `nanomol.no`, og svaret må komme fra `https://nanomol.no`; alt annet avvises av Auth og av nettleseren |
| Brukerverifisering (PIN, finger, ansikt) | Enheten; Auth ber om den | Auth ber om den som «preferred» og lagrer ikke om den ble gjort; se [Restrisiko](#restrisiko) |
| Kopierte nøkler | Auth, delvis | Signaturtelleren lagres ved hver bruk, men Auth avviser ikke en teller som går baklengs (synkroniserte nøkler har ofte ingen teller) |
| Andre kontoers nøkler | Auth | Liste, navn og fjerning gjelder bare den innloggedes egne nøkler |
| Sperret konto | Auth og kroken | Auth avviser utestengte kontoer og ubekreftede adresser; kroken avviser alle utenfor piloten |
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
| Mistet eller byttet enhet | Logg inn med kode et annet sted, og fjern nøkkelen i listen. Den virker ikke lenger, med en gang |
| Ny e-postadresse | Alle nøklene og en åpen registrering fjernes i samme transaksjon som adressen endres, og hver fjerning føres i loggen. Kodene trekkes tilbake og øktene slettes som før ([innlogging.md](innlogging.md#koder-og-adresseendring)). En systemarkitekt får ikke ny adresse av en annen (systemarkitektvernet) |
| Kompromittert konto | Eieren fjerner nøklene; ellers settes piloten av (migrasjon), eller tilgangsnøklene slås av i Auth (virker med en gang). Systemarkitektrollen trekkes tilbake etter de vanlige reglene. Se også nødprosedyren i [innlogging.md](innlogging.md#når-ingen-kan-logge-inn-nødprosedyren) |
| Sperring og avsluttet medlemskap | Nøkkelen virker bare så lenge kontoen er systemarkitekt; en tilbakekalt rolle stenger innlogging og fornyelse |
| Sletting av kontoen | Nøklene slettes med kontoen (Auths fremmednøkkel), og fjerningen føres i loggen |
| Gjenoppretting | Engangskoden til jobbadressen, som før. Nøkkelen er aldri eneste vei inn |
| Piloten av | Nøklene står, men kan ikke brukes. Slås den på igjen, virker de |

**Restlevetid:** et tilgangstoken som alt er utstedt, gjelder til det går
ut, høyst en time (`jwt_exp`). Kroken stopper neste fornyelse. Det gjelder
også når en nøkkel fjernes: økten den startet, står til neste fornyelse og
fortsetter så, fordi rollen fortsatt gjelder. Skal økten stenges med en gang,
er det kontoens økter som må avsluttes, som ved en kompromittert konto
ellers.

## Brukergrensesnittet

- **Innloggingssiden:** knappen kommer under «Send engangskode» og under
  «Logg inn» i passordveien, etter et lite «eller». Den vises bare når
  piloten står på, nettleseren kan bruke nøkler og adressen er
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

## Aktiveringen (Peders ja)

Forutsetninger: uavhengig kontroll av PR-en, Peders mottakstest av
engangskoden (reserven) og hans uttrykkelige ja.

1. **Auth:** `npm run auth:innstillinger -- --bruk --tilgangsnokler` (etter
   at migrasjonen er rullet ut). Ufarlig alene: piloten står av, så ingen
   kan legge til eller bruke en nøkkel.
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

**Tilbakeføring:** piloten av med en ny migrasjon (`paa = false`), eller
tilgangsnøklene av i Auth (`passkey_enabled = false`, virker med en gang).
Nøkkeløktene fornyes ikke etter det. Ingen data må ryddes.

## Praktisk aksept (piloten)

Systemarkitektene prøver på `nanomol.no` og fører hva som virket og hva som
var sperret, i #736. At Windows tillater PIN, betyr ikke at nettleseren på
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
  fingeravtrykk, ansikt eller PIN gjør den i praksis alltid.
- **Synkroniserte nøkler:** nøkler i iCloud-nøkkelringen eller Googles
  passordlager følger med kontoen der. Den som tar over en slik konto, kan
  bruke nøkkelen; det er brukerens ansvar å sikre den, som for e-posten.
- **Restlevetid:** høyst en time etter at piloten slås av eller rollen
  trekkes tilbake (se over).
- **Åpningen er ikke bundet til økten:** Auth sier ikke til databasen
  hvilken økt som ber om registreringsutfordringen, så vaktene kan ikke
  kreve at det er den ferske økten. Den som har stjålet en eldre økt på
  kontoen, må derfor rekke å hente den ene utfordringen i sekundet mellom
  åpningen og appens eget kall; da får eieren feilmeldingen «Nøkkelen ble
  ikke lagt til», og den fremmede nøkkelen står i nøkkellisten og loggen og
  kan fjernes. Uten en slik stjålet økt finnes ingen vei inn.
- **Ingen administratorflate:** en administrator kan ikke fjerne andres
  nøkler i appen. Nødstoppen er piloten eller Auth-bryteren; en enkelt nøkkel
  kan fjernes med Auths administrator-API (det føres i loggen uten aktør).
