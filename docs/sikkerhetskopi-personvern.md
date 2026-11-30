# Sikkerhetskopiene og personvernet

Vurderingen før kopiene av produksjonen settes i drift (tiltak 3, issue
#615, [drift-gjenoppretting.md](drift-gjenoppretting.md), «Kopiene i drift»).
Kopieringen er slått på (`PRODUKSJONSKOPI_PA` i `src/drift/sikkerhetskopi/drift.ts`)
etter at nøklene var laget og lagt inn (se «Det Peder avgjør»; avgjort 28.11.2026).

## Hva som behandles, og hvor

| Steg | Hvor | Hva som er der |
| --- | --- | --- |
| Lesing | Supabase, `eu-north-1` (som i dag) | Databasen og profilbildene, lest med en midlertidig, skrivebeskyttet rolle |
| Kopien lages | En maskin GitHub leier ut for jobben (GitHub-hosted runner), som slettes når jobben er ferdig | Kopien **ukryptert** i minnet og på maskinens disk mens den lages: brukernavn, navn, profilbilder, passordhasher, tofaktornøkler, fritekst i diskusjoner, gruppechat og idéer, tilgangsloggen. Ingen direktemeldinger (under). Krypteres med `age` før noe forlater maskinen |
| Lagring | Backblaze B2, EU (`eu-central-003`) | Bare krypterte filer og signaturer. Backblaze kan ikke lese dem |
| Nøkkelen | Hos nøkkeleieren, to uavhengige steder | Den eneste nøkkelen som kan åpne kopiene. Aldri i GitHub, Backblaze eller hos Claude |

Ingenting av innholdet skrives til loggen, lastes opp som artefakt eller
legges i en cache, og bare koden på `main` kjører med hemmelighetene.

## GitHubs maskiner

[s4-pilotplan.md](s4-pilotplan.md) §3.4 lister GitHub som databehandler for
«kode og hemmeligheter, ingen persondata». Med kopijobben på GitHubs maskiner
behandler GitHub personopplysningene i noen minutter hver natt, ukryptert på
en maskin som slettes etterpå. Det er en endring fra dagens beskrivelse, og
derfor Peders avgjørelse.

- **For:** maskinen brukes bare av jobben og slettes etterpå; den kjører bare
  kode fra `main`; ingen ansatte i GitHub ser innholdet i vanlig drift; det
  er de samme leide maskinene som alt kjører migrasjonene og nattjobbene mot
  produksjonen. Det trengs ingen egen maskin som må holdes oppdatert.
- **Mot:** GitHubs maskiner står normalt i USA, så kopien behandles utenfor
  EU i noen minutter. GitHub er en ny databehandler for persondata, og
  databehandleravtalen må dekke det.
- **Alternativ:** en egen maskin i EU eller hos OUS som kjører jobben
  (self-hosted runner). Den må driftes, oppdateres og sikres, og den som har
  tilgang til den, har tilgang til kopien mens den lages.

**Anbefaling:** godkjenne GitHubs maskiner, og føre GitHub som databehandler
for kopijobben i oversikten (§3.4). Det gir minst risiko for en liten
installasjon uten egen drift. Passer det ikke med OUS' regler for
overføring, er en egen maskin i EU alternativet; koden er den samme.

## Direktemeldingene, gruppechatten og sletting

- **Meldingene i direktemeldingene** (`direktemeldinger`) er ikke med
  (Peders beslutning 3, 18.11.2026). Som vedtatt står resten: samtalene
  (`direktesamtaler`, hvem som har en samtale med hvem, uten tekst),
  lest-statusen (`direktesamtale_status`), valgene (`chatvalg`) og
  blokkeringene. Etter en gjenoppretting er samtalene der, men tomme, og en
  blokkering er ikke opphevet. Ingen annen tabell har tekst fra
  direktemeldingene: testene kontrollerer det mot databasen migrasjonene
  bygger, og prøven legger en kjent tekst i en direktemelding og leter etter
  den i alt kopien inneholder. Kopien stopper hvis en tabell som er med,
  viser til en som er utelatt.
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
3. **GitHubs maskiner:** godkjent (Peder, 28.11.2026). Kopien lages på GitHubs
   maskiner som beskrevet over.
4. **Kopiering før GitHub har en databehandleravtale:** ja (Peder,
   30.11.2026), mot at avtalen ordnes etterpå (#656; «Databehandleravtalene»
   under).

## Databehandleravtalene

Kontrollert 30.11.2026, før kopieringen slås på:

- **Backblaze** er en ny databehandler for krypterte persondata.
  Databehandleravtalen deres (DPA for EØS/EU, med standardkontraktsklausulene)
  er en del av vilkårene for tjenesten, som godtas når kontoen opprettes
  ([Backblaze, «Data Processing Addendum»](https://help.backblaze.com/hc/en-us/articles/360004146953-Data-Processing-Addendum);
  [DPA for EEA/EU](https://www.backblaze.com/company/policy/dpa-for-eea-eu-residents)).
  Den gjelder dermed kontoen, og føres i oversikten (§3.4). Det finnes ingen
  egen signering på kontoen.
- **GitHub** har en databehandleravtale bare for organisasjoner som har godtatt
  GitHubs bedriftsvilkår (Corporate Terms of Service); en personlig konto, som
  den `ousfar` ligger under, er dekket av de vanlige vilkårene og
  personvernerklæringen, ikke av en databehandleravtale. Godkjenningen av
  GitHubs maskiner (over) forutsatte en avtale, så det er Peders avgjørelse om
  kopieringen slås på før repoet ligger i en organisasjon med avtalen.
  **Peders beslutning 30.11.2026:** kopieringen slås på nå, og mangelen står
  som kjent til den er rettet. Avtalen ordnes ved å flytte repoet til en
  organisasjon med bedriftsvilkårene (#656).
