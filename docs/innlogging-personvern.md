# Personvern: e-postadressene og engangskoden

Personvernvurderingen for innloggingen med engangskode
([innlogging.md](innlogging.md), [#731](https://github.com/peohol/nanomol/issues/731)),
som en del av oppfølgingsplanen i [s4-pilotplan.md](s4-pilotplan.md) §3.4
([#671](https://github.com/peohol/nanomol/issues/671)). Peder er
behandlingsansvarlig for plattformens egen behandling (vedtatt 01.12.2026).

## Hva som behandles

| Opplysning | Hvor | Hvor lenge |
| --- | --- | --- |
| E-postadressen til hver konto | Supabase Auth (`auth.users`), EU (Stockholm) | Så lenge kontoen finnes |
| Når postkassen sist ble bekreftet med en kode | `intern.epostbekreftelser` | Så lenge adressen er den samme |
| Gammel og ny adresse ved en endring, og hvem som endret | Tilgangsloggen | Som tilgangsloggen |
| Koden | Bare en hash i Supabase Auth; selve koden i e-posten | Ti minutter, til den er brukt |
| Adressen, emnet og innholdet i e-posten (med koden) | Resend, som sender den | 30 dager (Resends lagringstid for utsendelser på Peders konto, lest av 06.12.2026); koden i den virker bare i ti minutter |
| IP-adresse og nettleser ved innlogging | Supabase Auth, som før | Som før |
| Tilgangsnøkler (alle med aktivt medlemskap som legger til en, #736 og #779): den offentlige delen av nøkkelen, typen enhet (AAGUID), navnet brukeren gir den, når den ble lagt til og sist brukt, og signaturtelleren. Ingen biometri; fingeravtrykk, ansikt og PIN blir på enheten | Supabase Auth (`auth.webauthn_credentials`), EU (Stockholm); ny og fjernet nøkkel i tilgangsloggen (med økten som godkjente den, uten selve nøkkelen); nøkkelens ID og økten i ett minutt mens den legges til (`intern.nokkelgodkjenninger`) | Til brukeren fjerner nøkkelen, kontoen får ny adresse eller slettes ([tilgangsnokler.md](tilgangsnokler.md)); godkjenningen brukes opp eller går ut etter ett minutt |
| Innlogging på en PC med mobilen (alle med aktivt medlemskap og tilgangsnøkkel, #757 og #779): koden PC-en viste, hashen av PC-ens hemmelighet og dens offentlige nøkkel, hvem som godkjente og fra hvilken økt, og når. Innloggingen selv bare kryptert til PC-en, til den er hentet | `intern.mobilinnlogginger`, EU (Stockholm); godkjenningen og hentingen i tilgangsloggen | Forespørselen slettes 10–15 minutter etter at den gikk ut; loggen som tilgangsloggen ellers ([mobilinnlogging.md](mobilinnlogging.md)) |

Ingen pasientopplysninger, og ingen andre opplysninger enn adressen og koden
går til Resend, med ett unntak: varslene om vaktforespørsler (under). Sporing
av åpning og klikk er slått av for domenet.

## Formål og grunnlag

Formålet er å logge brukeren trygt inn og å kunne gjenopprette tilgangen.
E-postadressen erstatter passordet; den brukes ikke til annet, ikke til
nyhetsbrev, varsler eller markedsføring, og vises bare for administratorene
som kan endre den. **Unntaket** er varslene om vaktforespørsler i
personalkalenderen (Peders bestilling 21.12.2026, #1242 og #1243,
[personal.md](personal.md) §6.7): når en medarbeider spørres om å overta eller
bytte en vakt, eller en forespørsel hen sendte er avgjort, kommer en kort
e-post med en lenke til appen. Den sier bare at det er en vaktforespørsel og
svarfristen, eller utfallet med vaktens dato, aldri andres navn, fravær eller
grunner, og bare i fagmiljøer der funksjonen er slått på. Adressen, emnet og
teksten ligger hos Resend i 30 dager, som e-posten med koden
([enhetsvarsler.md](enhetsvarsler.md), «E-post»). Grunnlaget er det samme som for kontoen ellers, og
skrives ned i behandlingsoversikten (oppfølgingsplanen §3.4, punkt 1).

Den utledede OUS-adressen (`brukernavn@ous-hf.no`) er en arbeidsadresse
brukeren alt har. Den regnes ikke som bekreftet før brukeren har logget inn
med en kode sendt dit.

## Databehandlerne

| Leverandør | Rolle | Avtale | Overføring |
| --- | --- | --- | --- |
| Supabase | Database og Auth, som før | Som før (§3.4, punkt 2) | Som før |
| **Resend** (ny) | Sender e-posten med koden | Resends databehandleravtale (DPA) er en del av vilkårene og ble bindende da kontoen ble opprettet; ingen egen signatur kreves | Domenet sender fra EU (Irland). Resend er et amerikansk selskap: EUs standardavtaler (SCC, modul 2) og EU–US Data Privacy Framework, som Resend er sertifisert under |

Fra Resends avtale: underleverandører varsles minst 14 dager før en endring,
med rett til å protestere; brudd meldes uten ugrunnet opphold; data slettes
eller leveres tilbake når avtalen opphører (senest 90 dager etter at kontoen
avsluttes).

## Behandlingsoversikten: innloggingen

Innføringen i behandlingsoversikten (§3.4, punkt 1) for denne delen. Den
samlede oversikten for plattformen hører til #671 og venter ikke på denne.

| Felt | Innhold |
| --- | --- |
| Behandling | Innlogging med engangskode på e-post i Nanomol |
| Behandlingsansvarlig | Peder (`peohol`), personlig (vedtatt 01.12.2026, #671) |
| Formål | Logge brukeren trygt inn og gjenopprette tilgangen; dessuten varslene om vaktforespørsler (#1242), ikke annet |
| Registrerte | Brukerne med konto i Nanomol (medlemmer av fagmiljøene) |
| Opplysninger | E-postadressen, når den sist ble bekreftet, adresseendringer med hvem som endret, engangskoden (bare som hash i databasen) og e-posten med koden; IP-adresse og nettleser i Auth som før |
| Kilde | Den utledede OUS-adressen (`brukernavn@ous-hf.no`) ved overgangen; ellers adressen en administrator registrerer |
| Mottakere og databehandlere | Supabase (database og Auth, EU) og Resend (sender e-posten, EU-region; amerikansk selskap, SCC og DPF) |
| Lagringstid | Adressen så lenge kontoen finnes; e-posten hos Resend i 30 dager; koden i ti minutter, til den er brukt |
| Sikkerhetstiltak | Ingen selvregistrering, ingen opplysning om hvem som har konto, korte engangskoder, grenser for forsøk, ingen sporing av åpning og klikk, ingen nøkler i repoet |
| Behandlingsgrunnlag | Som for brukerkontoen, fastsatt i den samlede oversikten (#671); frivillighet er ikke grunnlaget |

## Informasjon til brukerne

- **På innloggingssiden:** feltet for adressen sier at det er adressen
  kontoen har, vanligvis jobbadressen (`brukernavn@ous-hf.no`). Brukernavnet
  og passordet virker som før i overgangen (`docs/innlogging.md`).
- **I endringsloggen**, når overgangen rulles ut: kontoene får
  e-postadressen sin på OUS, koden kan brukes, og passordet virker fortsatt.
- **Teksten personvernerklæringen får om innloggingen** (§3.4, punkt 3):

  > Når du logger inn med en kode, sender Nanomol koden til e-postadressen
  > kontoen din har, vanligvis jobbadressen din på OUS. Adressen brukes bare
  > til innloggingen. E-posten sendes gjennom Resend, som lagrer den i 30
  > dager; koden i den virker bare i ti minutter og bare én gang. Adressen
  > står i Nanomols brukerdatabase hos Supabase i EU så lenge du har konto,
  > og bare administratorene som kan endre den, ser den.

## Avklart før reell utsendelse

- **Databehandleravtalen med Resend** gjelder alt (over). Den føres inn i
  oversikten over databehandlere i §3.4, punkt 2.
- **Ingen nye kostnader:** Peders eksisterende Resend-konto har god plass
  (50 000 e-poster i måneden), og Supabases egendefinerte SMTP er med i
  gratisabonnementet.
- **Lagringstiden hos Resend:** 30 dager, lest av på Peders konto og
  Resends prisside 06.12.2026.
- **Ingen e-post sendes før overføringen:** til da har ingen konto en ekte
  adresse.

## Gjenstår i oppfølgingsplanen

- Føre innføringen over inn i den samlede behandlingsoversikten, og teksten
  over inn i personvernerklæringen, når de lages (§3.4, punkt 1 og 3, #671).
  Det er ingen forutsetning for overgangen.
