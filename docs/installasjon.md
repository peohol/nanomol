# Installasjon som app

Nanomol kan legges på Hjem-skjermen og åpnes som en egen app, uten
nettleserens adresselinje. På iPhone og iPad er det også det som gir varsler
(`docs/chatvarsler.md`). Testene for reglene under står i
`src/__tests__/installasjon.test.ts`.

## Hva som avgjør det

- `index.html` lenker til `public/manifest.webmanifest`. Manifestet og ikonene
  står utenfor innloggingsveggen (`src/auth/vegg.ts`): Chrome og Googles
  tjeneste som lager appen på Android, henter dem uten økten.
- `start_url`, `scope` og `id` er alle forsiden (`./`). Appen bruker bare
  adresser etter `#`, så all navigasjon er innenfor området, og `id` er den
  samme som installasjoner fra før fikk av startadressen. En installert app
  oppdateres derfor i stedet for å bli en ny.
- `display: standalone`.
- Ikonene er PNG i oppgitt størrelse: `ikon-192.png` og `ikon-512.png`
  (formål `any`) og `ikon-maskerbar-192.png` og `ikon-maskerbar-512.png`
  (formål `maskable`, motivet innenfor sikker sone på hel bakgrunn, så
  Android kan legge sin egen form over). Ingen ikoner har `sizes: any`.
- Tjenestearbeideren (`public/chatvarsler.js`) er bare for varslene. Chrome
  krever ingen tjenestearbeider for å installere, og den registreres bare
  når brukeren slår på varsler.

## To adresser

Nanomol kan åpnes på to adresser, med de samme dataene, den samme
innloggingen og de samme tilgangene:

- `https://nanomol.no`, som er hovedadressen;
- `https://ousfar.vercel.app`, den gamle adressen, som fortsatt virker fullt
  ut. Nye domener blir ofte sperret en tid i sykehusenes nett, så på
  OUS-PC-ene er det denne som virker til `nanomol.no` er åpnet der.

Ingen av adressene sender deg videre til den andre, og lenker du kopierer i
appen, bruker adressen du er på. En installert app hører til adressen den ble
installert fra, og fortsetter å virke der, også med varsler; du trenger ikke
installere på nytt. Vil du bytte adresse på en enhet: slå av varsler i den
gamle appen («Varsler på denne enheten», bjella → ⚙), installer fra den nye
adressen, logg inn og slå på varsler der. Slår du ikke av først, kan
varslene komme to ganger.
Beslutningen står i `docs/nanomol-navnebytte.md`, «Begge adressene».

## Android: nettleserlinjen etter installasjon (Issue #673)

Ved produktaksepten 1. desember 2026 åpnet OUSFAR seg fra Hjem-skjermen med
en linje øverst med sidetittel, adresse og meny, mens andre webapper på samme
telefon åpnet uten.

**Hva linjen er.** Linjen med tittel, adresse og meny er Chromes visning
`minimal-ui`. Chrome gir en installert side den når manifestet ikke ber om
noe annet, eller når appen er laget uten manifestet.

**Det som var i orden.** Manifestet, ikonene og forsiden svarte 200 i
produksjonen, uten innlogging, med riktig innholdstype, også for Googles
henting. Manifestet hadde navn, `standalone`, gyldig startadresse og område
og PNG-ikoner i 192 og 512. Chromium fant ingen hindringer for installasjon
(`Page.getInstallabilityErrors` tomt) i et produksjonsbygg lokalt. Appen
navigerer ikke ut av området, og innloggingen skjer i appen.

**Første forsøk (PR #675).** Manifestet hadde også `favicon.svg` med
`sizes: any`, som Chrome velger foran et PNG-ikon som må skaleres
(`ManifestIconSelector`). Det ble byttet med PNG-ikoner, også maskerbare.
Det løste ikke problemet.

**Det `chrome://webapks` viste etterpå (fysisk telefon).** OUSFAR er
installert som WebAPK, men med tom «Manifest URL», tomme farger og
`minimal-ui`; mdeditz på samme telefon har manifestadressen, fargene og
`standalone`. Chrome har altså laget appen uten manifestet, slik den gjør
for en vanlig nettside (en «DIY»-app). Lagingen av appen fant derfor ikke
manifestet, eller fikk ikke hentet eller tolket det, selv om produksjonen
leverer det riktig.

**Årsaken (bekreftet på telefonen 1. desember 2026).** Reklameblokkeren
AdGuard filtrerte nettsidene på telefonen (HTTPS-filtrering, vist som en
nøkkel i statuslinjen). Den fjernet manifestlenken fra forsiden og la inn
egne skript, før Chrome fikk siden. Serveren leverte siden riktig hele tiden.
Uten lenken laget Chrome en app uten manifest, med `minimal-ui`.

Med AdGuard av kom siden fortsatt uten lenken: Chrome brukte kopien den hadde
lagret mens AdGuard var på. Kopien har den samme `ETag` som originalen, så
serveren svarte 304 og kopien ble stående. Det gikk i orden etter at
«Bufrede bilder og filer» ble slettet i Chrome og OUSFAR ble installert på
nytt. Den installerte appen fungerer også med AdGuard på igjen: Chrome har
manifestet lagret i appen.

Det ble funnet med en midlertidig installasjonsprøve for systemarkitektene
(PR #681 og #682), som ble fjernet igjen etterpå. Den viste blant annet
manifestlenken i siden ved oppstart og i siden hentet på nytt fra serveren.

### Når appen likevel åpnes med nettleserlinjen

1. Slå av reklameblokkere og andre apper som filtrerer nettsider (som
   AdGuard), eller unnta adressen du bruker (`nanomol.no` eller
   `ousfar.vercel.app`) i dem.
2. Avinstaller appen: hold fingeren på ikonet og velg «Avinstaller».
3. I Chrome: ⋮ → «Logg» → «Slett nettlesingsdata», tidsrom «Hele tiden»,
   bare «Bufrede bilder og filer» (da blir man ikke logget ut).
4. Åpne adressen du bruker i Chrome og installer fra Chromes meny
   («Legg til på startsiden» → «Installer»).
5. Åpne Nanomol fra Hjem-skjermen. I `chrome://webapks` skal «Manifest URL»
   være satt og «Display Mode» være `standalone`. Reklameblokkeren kan slås
   på igjen.
