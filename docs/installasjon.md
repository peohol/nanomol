# Installasjon som app

OUSFAR kan legges på Hjem-skjermen og åpnes som en egen app, uten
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

### Midlertidig installasjonsprøve

For å skille installasjonsveien fra manifestet er manifestet, ikonene og
tjenestearbeideren uendret, og systemarkitektene har en egen knapp:

- `src/installasjon/installasjonsvakt.ts` lytter etter `beforeinstallprompt`
  og `appinstalled` fra oppstarten, før innloggingen (først i `main.tsx`,
  utenfor innloggingsveggen). Hendelsen stoppes ikke (`preventDefault`), så
  Chrome oppfører seg som før for alle.
- Hovedmenyen → Apputvikling → «Installer OUSFAR» (bare systemarkitekter)
  åpner `Installasjonsprove`: knappen åpner Chromes egen dialog med den lagrede
  hendelsen, og er avslått når Chrome ikke har sendt den. Det finnes ingen
  annen installasjonsvei der.
- Vinduet viser om hendelsen er mottatt, visningsmodusen
  (`display-mode`), manifestadressen siden oppgir, hentingen av manifestet
  uten informasjonskapsler (status, innholdstype, feltene med adressene løst
  opp), om tjenestearbeideren styrer siden, nettleseren, og hva som skjedde
  ved hvert forsøk, også `appinstalled`.
- Uteblir `beforeinstallprompt`, er ikke manifestet dermed ugyldig: Chrome
  sender den ikke når appen alt er installert, og heller ikke alltid ellers.

**Første telefonprøve (1. desember 2026, kveld).** Vinduet viste «Ingen
manifestlenke i siden» i Chrome på telefonen, og ingen `beforeinstallprompt`.
Siden produksjonen leverer lenken, og appens egen kode verken fjerner eller
endrer sidehodet, viser vinduet nå også:

- manifestlenken da vakten startet, rett etter at siden var lest inn, og en
  linje i loggen hvis lenken fjernes eller legges til mens appen kjører;
- elementene i sidehodet, adressen og hvordan siden ble lastet (navigering,
  byte over nettet, protokoll);
- siden hentet på nytt fra serveren uten informasjonskapsler og forbi
  hurtigbufferen (`src/installasjon/sidekontroll.ts`): om den har lenken,
  hodet og svarhodene `server` og `via`;
- manifestet kontrollert fra lenken serveren oppgir, når siden selv mangler
  den.

Har serveren lenken men ikke siden på telefonen, mister siden den underveis
eller på telefonen; mangler den også fra serveren, er det noe på veien.

Prøven fjernes når årsaken er funnet.

### Kontroll på en Android-telefon

1. Avinstaller OUSFAR helt: hold fingeren på ikonet og velg «Avinstaller».
   Kontroller i `chrome://webapks` at OUSFAR ikke står der lenger.
2. Åpne `ousfar.vercel.app` i Chrome (ikke i appen) og logg inn som
   systemarkitekt. Vent noen sekunder på siden.
3. Menyen → Apputvikling → «Installer OUSFAR». Se om beforeinstallprompt er
   mottatt, og hva som står ved «Manifest i siden», «Ved oppstart», «Fra
   serveren» og «Henting av manifestet».
4. Er knappen på: trykk den og velg «Installer» i Chromes dialog.
5. Åpne OUSFAR fra Hjem-skjermen. Se etter adresselinjen, og kontroller i
   `chrome://webapks` at «Manifest URL» er satt og «Display Mode» er
   `standalone`.
