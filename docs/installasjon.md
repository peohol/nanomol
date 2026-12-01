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

**Hva linjen er.** Kan ikke Chrome lage en ekte app (en WebAPK), lager den en
snarvei. En snarvei til en side som ber om `standalone`, får visningen
`minimal-ui` i stedet (`ShortcutInfo::UpdateDisplayMode` i Chromium), og det
er nettopp en linje med tittel, adresse og meny. At visningen ble `minimal-ui`
og ikke en vanlig fane, viser at Chrome fikk lest manifestet.

**Det som var i orden.** Manifestet, ikonene og forsiden svarte 200 i
produksjonen, uten innlogging, med riktig innholdstype, også for Googles
henting. Manifestet hadde navn, `standalone`, gyldig startadresse og område
og PNG-ikoner i 192 og 512. Chromium fant ingen hindringer for installasjon
(`Page.getInstallabilityErrors` tomt) i et produksjonsbygg lokalt. Appen
navigerer ikke ut av området, og innloggingen skjer i appen.

**Den sannsynlige årsaken.** Manifestet hadde også `favicon.svg` med
`sizes: any`. Chrome velger ikon etter den størrelsen telefonen vil ha
(`ManifestIconSelector` i Chromium): et PNG-ikon i nøyaktig den størrelsen
først, ellers et SVG-ikon i vilkårlig størrelse foran et PNG-ikon som må
skaleres. Bare telefoner som vil ha nøyaktig 192 punkter, fikk PNG-ikonet;
de fleste fikk SVG-ikonet, og det var det appen skulle lages av. SVG-filen
har ingen egen størrelse, bare et lerret på 48 × 48. En av webappene som
virket på samme telefon, har et maskerbart ikon, som Chrome prøver først, og
lerretet i SVG-en er 512 × 512. Feiler lagingen av appen, lager Chrome en
snarvei i stedet (`WebApkInstallService::OnFinishedInstall`).

Dette er ikke bekreftet på en telefon ennå. Rettingen fjerner SVG-ikonet fra
manifestet (det er fortsatt fanens ikon i nettleseren) og legger til
maskerbare PNG-ikoner, så Chrome alltid velger et PNG-ikon i en størrelse som
holder, på samme måte som for appene som virket.

### Kontroll på en Android-telefon

En snarvei som alt er laget, blir ikke en app av seg selv. Den gamle må
fjernes og appen installeres på nytt:

1. Hold fingeren på OUSFAR-ikonet på Hjem-skjermen og velg «Avinstaller» eller
   «Fjern».
2. Åpne `ousfar.vercel.app` i Chrome og logg inn.
3. Trykk på menyen (de tre prikkene) og velg «Installer og lag en snarvei».
   Vinduet skal vise OUSFAR med det runde ikonet og valget «Installer». Står
   det «Installer siden som en app» eller «Kan ikke installere denne appen»,
   er feilen der ennå.
4. Velg «Installer» og vent på meldingen om at appen er installert.
5. Åpne OUSFAR fra Hjem-skjermen. Det skal ikke være noen linje med adresse
   over appen, og OUSFAR skal stå i telefonens appliste
   (Innstillinger → Apper).
6. Kontroller at du fortsatt er logget inn, gå mellom noen sider, og åpne et
   varsel om det kommer et.
