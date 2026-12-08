# Logg inn på en PC med mobilen

Leses når noe ved innloggingen med mobilen skal endres, prøves eller slås
på. Bestilt av Peder 07.12.2026
([#757](https://github.com/peohol/nanomol/issues/757)) og åpnet for alle
medarbeiderne 08.12.2026 ([#779](https://github.com/peohol/nanomol/issues/779));
bygger på
[tilgangsnøklene](tilgangsnokler.md) og [engangskoden](innlogging.md).

## Kort fortalt

Jobb-PC-ene har verken fingeravtrykk eller ansiktsgjenkjenning, og når ikke
`nanomol.no` ennå (nye domener er sperret hos Sykehuspartner i en periode).
En tilgangsnøkkel kan derfor ikke brukes rett på PC-en. Med «Logg inn med
mobilen» bruker man i stedet tilgangsnøkkelen på mobilen:

1. PC-en (også på `ousfar.vercel.app`) viser en QR-kode og en kort kode, som
   gjelder i to minutter.
2. Man skanner QR-koden med mobilen (eller skriver koden under Kontoen din →
   Tilgangsnøkler), sjekker at koden er den samme, og godkjenner med fingeren
   eller ansiktet.
3. PC-en logges inn i en egen økt. «Hold meg innlogget» velges på PC-en, som
   ellers. Utlogging på den ene påvirker ikke den andre.

Funksjonen har sin egen bryter, i tillegg til piloten med tilgangsnøkler, og
gjelder de samme kontoene som tilgangsnøklene: fra 08.12.2026 alle med
aktivt medlemskap, ikke de tekniske kontoene
([tilgangsnokler.md](tilgangsnokler.md#hvem-og-når-serveren-avgjør)). Den
ble slått på for systemarkitektene 07.12.2026 og åpnet for alle 08.12.2026,
begge etter Peders ja. Engangskoden og passordet i overgangen virker som
før.

| Hvem | Hva de ser |
| --- | --- |
| Alle på innloggingssiden, bryteren på | «Logg inn med mobilen» under de andre valgene. En QR-kode kan lages av hvem som helst, men bare en konto som kan bruke tilgangsnøkler, kan godkjenne den |
| Aktivt medlem (også systemarkitektene) på mobilen, på `nanomol.no` | Vinduet «Logge inn på PC-en?» fra QR-koden, med koden og når den ble laget; «Logg inn på en PC» under Tilgangsnøkler |
| Tekniske kontoer og kontoer uten aktivt medlemskap på mobilen, eller bryteren av | Ingenting nytt, heller ikke fra en QR-lenke: vinduet vises bare når serveren har sagt at kontoen kan godkjenne |

Den innebygde QR-løsningen i nettleserne («bruk en telefon») passer ikke
her: den krever at PC-en når `nanomol.no` og har Bluetooth.

## Delene

| Del | Hvor |
| --- | --- |
| Bryteren, forespørslene og kravene | `supabase/migrations/20261207124000_mobilinnlogging.sql`; hvem som kan, i `20261208073000_tilgangsnokler_alle.sql` |
| Godkjenningen på serveren | Edge-funksjonen `mobilinnlogging` |
| Faste verdier og krypteringen, felles for appen og serveren | `supabase/functions/_delt/mobilinnlogging.ts` |
| Appen | `src/auth/mobilinnlogging.ts`, `src/components/konto/Mobilinnlogging.tsx` (PC-en), `src/components/konto/Mobilgodkjenning.tsx` (mobilen) |
| QR-koden | `uqr` (MIT, uten avhengigheter), tegnet som SVG |
| Prøver | `src/__tests__/mobilinnlogging.test.ts` (databasen og krypteringen), `src/__tests__/mobilinnlogging.ui.test.tsx` (skjermbildene), `src/__tests__/qa/mobilinnloggingflyt.ts` (ekte Auth og Edge-funksjon lokalt) |

## Slik virker det

1. **PC-en ber om en innlogging** (`public.mobilinnlogging_start`, uten
   innlogging). Den lager et nøkkelpar (ECDH P-256) som aldri forlater
   nettleseren, og en hemmelighet på 32 tilfeldige byte. Den sender den
   offentlige nøkkelen og hemmeligheten; databasen lagrer bare hashen av
   hemmeligheten (SHA-256) og gir en kode på seks tegn uten tegn som er lette
   å forveksle. Koden gjelder i to minutter.
2. **Mobilen godkjenner.** Appen slår først opp koden
   (`public.mobilinnlogging_foresporsel`, innlogget): den svarer bare for en
   konto som kan godkjenne (bryteren, piloten), og gir når koden ble laget
   og går ut. En ukjent eller utløpt kode gir ingen forespørsel om nøkkel.
   Så ber appen om tilgangsnøkkelen (en ny innlogging, hver gang), og kaller
   Edge-funksjonen med koden og kontoen mobilen var logget inn med før
   nøkkelen. Tilbyr nettleseren en nøkkel for en annen konto, godkjennes
   ingenting (appen og Edge-funksjonen sjekker begge at kontoen er den
   samme). Databasen (`kontooperasjon_mobilinnlogging_forbered`) krever
   bryteren, en konto som kan bruke tilgangsnøkler, og en innlogging med
   tilgangsnøkkel de siste to minuttene i en økt som fortsatt gjelder, med
   kontoens adresse og bekreftet postkasse (`intern.fersk_innlogging_med`).
   Den holder forespørselen for denne økten i 30 sekunder, så to enheter
   ikke godkjenner samme kode samtidig.
3. **Innloggingen lages og krypteres.** Edge-funksjonen lager en
   engangsinnlogging for kontoen i Auth (`generateLink`, som en lenke på
   e-post, men ingenting sendes), krypterer den til PC-ens offentlige nøkkel
   (ECDH med en engangsnøkkel, HKDF-SHA-256, AES-GCM) og lagrer bare
   chifferet (`kontooperasjon_mobilinnlogging_godkjenn`, som prøver kravene
   på nytt). Godkjenningen føres i tilgangsloggen
   (`mobilinnlogging.update`, status `godkjent`, med mobilens økt).
4. **PC-en henter og logger inn.** PC-en spør hvert andre sekund med
   hemmeligheten (`public.mobilinnlogging_status`). Når forespørselen er
   godkjent, får den chifferet én gang (det slettes i samme kall), og bare
   hvis kontoen fortsatt kan bruke tilgangsnøkler og godkjenningen er under
   ett minutt gammel. Hentingen føres i tilgangsloggen (status `hentet`).
   PC-en dekrypterer og logger inn (`verifyOtp` med `token_hash`). Auth gir
   en ny økt med `amr` `otp`, og kroken slipper den gjennom som en innlogging
   med kode.

   PC-en slutter å spørre når koden er gått ut (med fem sekunders slingring
   for et svar i siste sekund), også når nettet svikter, og straks serveren
   avviser varig (bryteren slått av). Går brukeren til en annen måte å logge
   inn på, eller ber om en ny kode, logger PC-en aldri inn med et svar som
   var på vei. Er innloggingen med svaret først begynt, tilbyr PC-en ingen
   annen måte før den er ferdig.

Forespørslene slettes 10–15 minutter etter at de gikk ut
(`intern.mobilinnlogging_rydd`, ved hver ny forespørsel og av pg_cron hvert
femte minutt), også når ingen nye kommer. Høyst 100 kan stå
åpne samtidig, så en som lager forespørsler uten innlogging, ikke kan fylle
tabellen.

## Hva serveren håndhever

- Bare dem som kan bruke tilgangsnøkler (`intern.kan_bruke_tilgangsnokler`:
  piloten, ikke teknisk konto, aktivt medlemskap, og systemarkitekt når
  `alle_medlemmer` står av), og bare mens både piloten og bryteren står på.
- En fersk innlogging med tilgangsnøkkel på mobilen. En økt med engangskode,
  passord eller bare fornyelse holder ikke, heller ikke en avsluttet økt
  eller et token fra før en adresseendring.
- Koden må være åpen og ikke godkjent. Den kan bare brukes én gang.
- Innloggingen finnes aldri i klartekst i databasen eller loggene, og bare
  PC-en med den private nøkkelen kan lese chifferet. Hemmeligheten er bare
  lagret som hash.
- Funksjonene som skriver godkjenningen, kan bare kalles av
  Edge-funksjonen (`service_role`). PC-ens to funksjoner sender bare kallet
  videre til `intern` (katalogkontrollen `mobilinnlogging`).

## Livssyklus for PC-økten

PC-økten er en vanlig økt med kode: den varer til utlogging, og høyst 12
timer uten «Hold meg innlogget». Den avsluttes også ved ny e-postadresse og
når medlemskapet avsluttes. Den avsluttes ikke av seg selv når mobilen logger
ut, eller når nøkkelen på mobilen fjernes; da logger man ut på PC-en.

## Aktiveringen (Peders ja)

Bryteren sto av da #760 ble slått sammen, og ble slått på med en egen
migrasjon etter Peders ja 07.12.2026
(`20261207143000_mobilinnlogging_pa.sql`):

```sql
select set_config('ousfar.tilgangsgrunn', 'Innlogging med mobilen slås på (#757, Peders ja 07.12.2026)', true);
update intern.tilgangsnokkel_pilot set mobilinnlogging = true;
select set_config('ousfar.tilgangsgrunn', '', true);
```

Ingen endring i Auth trengs. Slås av på samme måte (`mobilinnlogging =
false`), eller sammen med hele piloten (`paa = false`).

Åpningen for alle medarbeiderne (#779, Peders ja 08.12.2026) er bryteren
`alle_medlemmer` i samme rad, felles med tilgangsnøklene
([tilgangsnokler.md](tilgangsnokler.md#aktiveringen-og-åpningen-for-alle-peders-ja));
`alle_medlemmer = false` gjør begge til bare systemarkitektene igjen.

## Restrisiko

- **QR-svindel:** en som får en medarbeider til å godkjenne en kode fra
  en annen PC, blir logget inn der. Derfor står koden stort på begge
  skjermene, vinduet spør «Står denne koden på PC-skjermen foran deg?», hver
  godkjenning krever fingeren eller ansiktet, koden gjelder i to minutter,
  og funksjonen gjelder bare aktive medlemmer med tilgangsnøkkel. Hver
  godkjenning står i tilgangsloggen med mobilens økt.
- En engangskode til e-post som er bedt om, men ikke brukt, slutter å virke
  når en innlogging med mobilen godkjennes på samme konto (Auth har én slik
  innlogging om gangen). Be om en ny kode.
- Innloggingen Auth laget, gjelder i ti minutter (`otp_exp`) selv om PC-en
  aldri henter den. Den finnes bare kryptert til PC-en, og slettes med
  forespørselen (10–15 minutter etter at den gikk ut).
- Forespørsler uten innlogging er begrenset i antall, ikke per avsender.
