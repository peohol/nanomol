# Sikkerhetskopiene og personvernet

Vurderingen før kopiene av produksjonen settes i drift (tiltak 3, issue
#615, [drift-gjenoppretting.md](drift-gjenoppretting.md), «Kopiene i drift»).
Kopieringen er slått på (`PRODUKSJONSKOPI_PA` i `src/drift/sikkerhetskopi/drift.ts`).

**Gjenopptatt 7.12.2026 (Peder).** Prosjektet var på pause fra 30.11.2026,
fordi kopien skulle lages på GitHubs maskiner, og GitHub gir ingen
databehandleravtale på en personlig konto. Avtalene er nå vurdert på nytt
(punkt 4 i oppfølgingsplanen, [s4-pilotplan.md](s4-pilotplan.md) §3.4), med
løsninger innenfor avtaler som alt gjelder: kopien lages i stedet på en
midlertidig maskin hos Vercel i Stockholm, og GitHub ser ingen data
([databehandlere.md](databehandlere.md) §2.2, §2.6 og §2.7). **Peder valgte
maskinen i Stockholm 8.12.2026** (beslutning 4 under). Maskinen ble prøvd
uten produksjonsdata 8.12.2026: laget i Stockholm, verktøyene installert,
kontrollen av lageret derfra grønn, og maskinen slettet etterpå. Kopieringen
ble deretter slått på etter Peders ja, og den første kopien av produksjonen som
er kontrollert hel i lageret, ble laget samme dag.

## Hva som behandles, og hvor

| Steg | Hvor | Hva som er der |
| --- | --- | --- |
| Lesing | Supabase, `eu-north-1` (Stockholm, som i dag) | Databasen og profilbildene, lest med en midlertidig, skrivebeskyttet rolle |
| Kopien lages | En midlertidig maskin hos Vercel (Vercel Sandbox) i Stockholm (`arn1`), som slettes når jobben er ferdig | Kopien **ukryptert** i minnet og på maskinens disk mens den lages: brukernavn, navn, profilbilder, passordhasher, tofaktornøkler, fritekst i diskusjoner, gruppechat og idéer, tilgangsloggen. Ingen direktemeldinger (under). Krypteres med `age` før noe forlater maskinen |
| Lagring | Backblaze B2, EU (`eu-central-003`, Amsterdam) | Bare krypterte filer og signaturer. Backblaze kan ikke lese dem |
| Styringen | GitHub Actions (nattjobben) | Ingen data: jobben bygger referansen (en ren Supabase uten data), ber appen starte maskinen, sender nøklene til lageret og signeringen med, og viser den trygge loggen (tall, tider og filnavn) |
| Nøkkelen | Hos nøkkeleieren, to uavhengige steder | Den eneste nøkkelen som kan åpne kopiene. Aldri i GitHub, Vercel, Backblaze eller hos Claude |

Innholdet i avsluttede kurateringer (faglige utkast, kildevurderinger og
kontrollrunder, ingen opplysninger om brukere eller pasienter) ligger i en
privat bøtte i Supabase Storage i Stockholm og kopieres i egne krypterte
pakker, låst i 365 døgn
([drift-gjenoppretting.md](drift-gjenoppretting.md), «Kurateringsarkivet»).

Ingenting av innholdet skrives til loggen, lastes opp som artefakt eller
legges i en cache, og bare koden på `main` kjører med hemmelighetene.

## Maskinen i Stockholm

Nattjobben i GitHub ber appens endepunkt `/api/sikkerhetskopi` lage maskinen
(`src/drift/sikkerhetskopi/stockholm.ts`). Endepunktet slipper bare inn
nattjobben på `main` i miljøet `backup`, med et OIDC-token GitHub utsteder
for kjøringen; ingen ny nøkkel lagres. Maskinen henter koden fra den samme
commiten, får nøklene i en fil bare kopijobben kan lese (og som den sletter),
og slettes når kopien er ferdig. Den har ingen varig lagring, så disken
forsvinner også om den stoppes av tidsfristen på 85 minutter.

- **Avtalen:** Vercels databehandleravtale gjelder alle Vercels tjenester på
  Pro-planen, også maskinene (Vercel Sandbox har vært ordinært tilgjengelig
  siden februar 2026). Maskinen står i Stockholm, i samme region som
  databasen, så ukrypterte data forlater ikke regionen.
- **For:** ingen ny avtale og ingen ny leverandør, data forblir i Stockholm til
  de er kryptert, ingen flytting av repoet, ingen egen maskin å drifte.
- **Mot:** maskinen koster litt, fordi Pro-planens månedlige kreditt alt
  brukes opp av byggingen: om lag 10–15 kr i måneden på Vercel-regningen
  (anslag ut fra Vercels priser, 2 vCPU og 4 GB i om lag 15 minutter per
  natt). Vercel Inc. er amerikansk, med tilgang fra USA for drift og støtte på
  samme grunnlag som resten av appen (DPF og standardavtalene,
  [databehandlere.md](databehandlere.md) §4).
- **Alternativene:** GitHubs maskiner med avtale krever en
  GitHub-organisasjon på et betalt abonnement (om lag 45 kr i måneden per
  medlem), at Peder signerer GitHubs kundeavtale og at hele repoet flyttes,
  og kopien behandles da i USA. En egen maskin hos en EU-leverandør krever en
  ny leverandør og drift.

**Anbefaling:** lage kopien hos Vercel i Stockholm. Valgt av Peder 8.12.2026.

## Direktemeldingene, gruppechatten og sletting

- **Meldingene i direktemeldingene** (`direktemeldinger`, og reaksjonene på
  dem i `direktereaksjoner`, #976) er ikke med
  (Peders beslutning 3, 18.11.2026). Som vedtatt står resten: samtalene
  (`direktesamtaler`, hvem som har en samtale med hvem, uten tekst),
  lest-statusen (`direktesamtale_status`), valgene (`chatvalg`) og
  blokkeringene. Etter en gjenoppretting er samtalene der, men tomme, og en
  blokkering er ikke opphevet. Ingen annen tabell har tekst fra
  direktemeldingene: testene kontrollerer det mot databasen migrasjonene
  bygger, og prøven legger en kjent tekst i en direktemelding og leter etter
  den i alt kopien inneholder. Kopien stopper hvis en tabell som er med,
  viser til en som er utelatt.
- **Nanomeldingene** (`nanomeldinger`, `nanoreaksjoner`) er ikke med
  (Peder 15.12.2026, #972): de slettes helt etter 168 timer og skal ikke leve
  videre i kopiene ([nanomeldinger.md](nanomeldinger.md)). Samtaleradene og
  lesingen (`nanosamtaler`, `nanolest`) er med; de har ingen tekst. Etter en
  gjenoppretting er samtalene tomme.
- **Køene for chatvarsler** er ikke med; de er flyktige.
- **Gruppechatten, diskusjonene og resten** er med. En slettet eller endret
  tekst finnes i kopiene til de er ryddet: en bit ingen kopi bruker lenger,
  slettes om lag 8 døgn etter endringen. Står kopieringen fast, beholdes den
  siste hele kopien til en ny er tatt, så det kan bli lenger.
- **Etter en gjenoppretting** må det som var slettet etter at kopien ble
  tatt, slettes på nytt ([pasientopplysninger.md](pasientopplysninger.md),
  «Kopiene utenfor databasen»). Lagringstiden på 12 måneder i chatten
  håndheves av nattjobben også etter en gjenoppretting.

## Det Peder avgjør

1. **Nøkkeleier:** Peder (avgjort 28.11.2026). Han lager nøklene på
   nøkkelsiden og tar vare på nøkkelfila to uavhengige steder.
2. **Beredskap:** den uavhengige kopien av nøkkelfila ligger hos den andre
   systemarkitekten (`maxhag`, Peder 28.11.2026), som kan sette i gang en
   gjenoppretting om databasen går tapt mens Peder ikke er tilgjengelig.
3. **GitHubs maskiner:** godkjent av Peder 28.11.2026, men ikke brukt: GitHub
   gir ingen databehandleravtale på en personlig konto, og kopien lages ikke
   der (beslutning 4).
4. **Hvor kopien lages:** hos Vercel i Stockholm, som anbefalt over, med
   kostnaden det gir (anslag 10–15 kr i måneden). Avgjort av Peder 8.12.2026,
   i stedet for en GitHub-organisasjon med avtale (#656, ikke lenger
   nødvendig).

Backblaze er databehandler for de krypterte kopiene; avtalen gjelder alt
([databehandlere.md](databehandlere.md) §2.7).

En gjenoppretting fra en kopi lages også på en maskin innenfor en avtale som
gjelder, aldri på GitHubs maskiner; gjenopprettingsprøven (D7b) krever Peders
ja og planlegges for seg.
