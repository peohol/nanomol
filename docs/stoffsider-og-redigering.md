# Plan: fagsider, redigerbart faginnhold og fortolkningsregler

Denne planen beskriver overgangen fra dagens hovedsakelig statiske/hardkodede faginnhold til et redigerbart, kildebelagt og fullt versjonert kunnskapssystem i OUSFAR.

Planen skal brukes som fremdriftssporing. Arbeidspakkene nederst krysses av etter hvert som de er ferdige.

> **Kursendring 23.09.2026.** Preparatnavn og andre legemiddelgrunndata skal ikke lenger kopieres for hånd fra Felleskatalogen. De hentes fra autoritative offentlige legemiddeldata (FEST via Helsedirektoratets HAPI, DMP FHIR eller en kombinasjon) og synkroniseres til en egen, lokal kopi i Supabase (del 23). Fagsidene går samtidig over til progressiv detaljering: hovedseksjoner som trekkspill med minioppsummering, og detaljkort inne i dem (del 24). Klinisk kuratert innhold forblir OUSFAR-redigert og versjonert.
>
> Der eldre deler av planen sier noe annet, gjelder del 23–25. Erstattede deler er merket **Erstattet**. Arbeidspakke 4 er revidert, og arbeidspakke 8–13 er nye. Del 25 beskriver hvordan PR-ene og øktene som var åpne da, ble tilpasset og slått sammen.

## Status

**Det planlagte implementeringsløpet er fullført.** Arbeidspakke 1–13 er ferdige og slått sammen på `main` (siste: arbeidspakke 13, versjon 1.81.0, 07.10.2026). Det som står igjen, er faglig kvalitetssikring og én betinget funksjon som bare bygges hvis behovet oppstår; ingen av delene er implementeringsgjeld.

- [x] Supabase er etablert.
- [x] Brukersystem med profiler og roller er etablert.
- [x] Arbeidspakke 1: fundament for redigerbart faginnhold.
- [x] Arbeidspakke 2: referansesystem.
- [x] Arbeidspakke 3: fagsider og navigasjon (omarbeidet 29.09.2026: stoffet er sidens identitet, analyttene kobles eksplisitt).
- [x] Arbeidspakke 4: import av psykofarmakainnhold (revidert og omarbeidet 23.09.2026).
- [x] Arbeidspakke 5: enkle kommentarer og konsentrasjonsregler.
- [x] Arbeidspakke 6: sammensatte analyttgrupper.
- [x] Arbeidspakke 7: THC-syre (motor, lagring, produksjonskilde, simulator og editor).
- [x] Arbeidspakke 8: kartlegging av offentlige legemiddeldatakilder.
- [x] Arbeidspakke 9: seksjoner og detaljkort (progressiv detaljering).
- [x] Arbeidspakke 10: ekstern legemiddelgrunnmur (lokal kopi og synkronisering).
- [x] Arbeidspakke 11: preparater fra eksterne data, ende til ende.
- [x] Arbeidspakke 12: flere legemiddeldata der kildene er gode nok.
- [x] Arbeidspakke 13: regelvisninger og simulatorer i seksjonsarkitekturen.

Gjenstående faglig kvalitetssikring (klinisk gjennomgang, ikke kode; se arbeidspakke 4):

- [ ] KLOZ (klozapin): toksisk grense (>1800 nmol/L) er lavere enn øvre referansegrense (2500 nmol/L) i PDF-en.
- [ ] PARO (paroksetin): toksisk grense (>350 nmol/L) er lavere enn øvre referansegrense (400 nmol/L) i PDF-en.
- [ ] MIASUM (mianserin): toksisk grense (>500 nmol/L) er lavere enn øvre referansegrense (900 nmol/L) i PDF-en.

Avklart: avvikene i referanseområdet for BREK (50–350 nmol/L), DOKSUM (180–550 nmol/L) og LMP (10–300 nmol/L) mellom Psykofarmaka.pdf og de tidligere statiske fortolkningsdataene ble avgjort av Peder 23.09.2026. Fagsiden og fortolkningen bruker PDF-verdiene (`docs/fortolkningsregler.md`).

Betinget, bare hvis behovet oppstår: lokale tillegg og skjulinger i de eksterne legemiddeldataene uten å endre de importerte radene (arbeidspakke 10). Det har ikke vært behov for det.

---

## 1. Mål

OUSFAR skal utvikles fra et fortolkningsverktøy med innhold i kode og statiske datafiler til et internt farmakologisk kunnskaps- og beslutningsstøttesystem der:

- stoffregisteret består av fagsider for stoffer/virkestoffer, og laboratorieanalytter kobles eksplisitt til stoffene
- fortolkningskommentarer og etter hvert fortolkningsregler lagres i Supabase
- faglig innhold kan redigeres direkte i UI
- endringer er versjonerte, attribuert til bruker og reversible
- innhold kan kildebelegges på flere nivåer
- referanser lagres sentralt og gjenbrukes på tvers av appen
- fortolkningsmodulene bruker samme publiserte datagrunnlag som redigeringsgrensesnittet
- søk fungerer både på én fagside og på tvers av hele kunnskapsbasen

Arbeidet skal bygges trinnvis. Enkle konsentrasjonsregler, sammensatte rusmiddelregler og THC-syre skal ikke presses inn i én felles regeleditor.

---

## 2. Domenemodellen må skille tre begreper

Dette skillet er grunnleggende og må ligge i fundamentet. Hvordan det er bygget, står i `docs/faginnhold.md` under «Domenet» og «Fagsidene».

### 2.1 Stoff

Stoffet er det brukeren leser om, og den eneste identiteten en fagside har, for eksempel:

- Amitriptylin
- Nortriptylin
- Sertralin
- Risperidon

Hvert stoff har en nøkkel (`bupropion`), et navn og en plass i stoffregisteret (stoffene i `src/data/stoffregister.json`, inndelingen i databasen; se `docs/stoffregister.md`), som er autoritativt og uavhengig av analyttkatalogen. Fagsiden inneholder farmakologi, preparater, dosering, referanseområder, kommentarer osv., og har adressen `#/stoff/<nøkkel>`.

### 2.2 Laboratorieanalytt

Dette er det laboratoriet faktisk analyserer og rapporterer, med kode som `AMTNORSUM`, `NOR`, `KVE` osv. Analytten hører til fortolkningen og er ikke en fagside.

En analytt kobles til stoffer bare med en eksplisitt kobling i stoffregisteret: koden, stoffet, relasjonen (`selve_stoffet`, `metabolitt` eller `sumanalyse`) og om stoffet er analyttens primære. Koblingene er mange-til-mange, og både et stoff uten analytt og en analytt uten stoff er gyldig. Ingen kobling utledes av navnelikhet.

Eksempel:

- `AMTNORSUM` → Amitriptylin (sumanalyse, omfatter amitriptylin og nortriptylin). Nortriptylin er et eget stoff.
- `NOR` → Nortriptylin (selve stoffet).
- `VENSUM` → Venlafaksin (sumanalyse av venlafaksin og O-desmetylvenlafaksin). O-desmetylvenlafaksin er et søkeord, ikke en side.
- `RISPSUM` → Risperidon (sumanalyse), og sekundært til Paliperidon (hydroksyrisperidon).
- `HBUP` → Bupropion (metabolitt): laboratoriet måler hydroksybupropion, og siden forklarer det. Hydroksybupropion er et søkeord, ikke en side.
- `ENAT`, `RAMAT`, `LOSYR`, `KANR` og `BEZ1` → Enalapril, Ramipril, Losartan, Spironolakton og Kokain (metabolitt), på samme måte. En side heter alltid etter legemidlet eller rusmidlet, aldri etter metabolitten laboratoriet måler; testene holder det slik.

Datamodellen antar derfor ikke at «én analyttkode = ett virkestoff», og fagsidens identitet utledes aldri av analyttnavnet.

For sumanalyser opplyser siden hvilke komponenter analysen omfatter og lenker til de andre stoffene koblingene nevner.

### 2.3 Fortolkningsmodul

Dette er logikken som bestemmer hvilken eller hvilke kommentarer som skal brukes. Den bruker analyttkodene og deres regler (HBUP-reglene hører til HBUP), aldri fagsiden.

For enkle analytter svarer én fortolkningsmodul omtrent til én laboratorieanalytt. For andre gjør den ikke det.

Eksempel: diazepam, N-desmetyldiazepam og oksazepam har egne analyttkoder og inngår i felles fortolkningslogikk. DIAZ og DMI er begge koblet til stoffet Diazepam; oksazepam er et eget legemiddel med sin egen fagside.

---

## 3. Navigasjon

### Sidemenyen

Venstremenyen er stoffregisteret: den åpner fagsiden (`#/stoff/<nøkkel>`), ikke fortolkningsflyten, og er ordnet etter farmakologisk klasse med og uten analyttkode om hverandre. Linjen navngis alltid etter stoffet, aldri etter laboratoriets analyttnavn; kodene står som sekundær informasjon. Den filtrerer ikke søket. Nederst lenker den til helsiden for registeret (`#/stoffregister`), der det redigeres (`docs/stoffregister.md`).

Hovedsidens søk er inngangen til fortolkningsarbeidsflyten, og filteret på analysemetode settes der.

### Favoritter

Stjernen blant sidens handlinger i toppmenyen gjør stoffet til favoritt for den innloggede, eller fjerner det igjen. Favorittene står i skuffen «Favoritter» i sidemenyen, fast mellom «Vis underkategorier» og kategoriene og lukket til den åpnes, alfabetisk og med et kryss som fjerner hver. De lagres i `public.stoffavoritter` etter stoffets nøkkel (så også stoffer uten side i databasen kan merkes), følger siden når den publiseres med ny nøkkel, og hver bruker ser bare sine egne (`les_stoffavoritter`, `sett_stoffavoritt`). En favoritt under et gammelt navn for stoffet (et alias) vises som stoffet. Stjernen og skuffen deler `FavorittkildeProvider` (`src/favoritter/`). Varslene om endringer på favorittsidene hører til varslingssystemet, som finner mottakerne i tabellen etter nøkkelen (se `docs/varsler.md`).

### Fra fortolkningen og til den

Fortolkningen og fagsidene er adskilte domener (`docs/domener.md`): ingen
lenker, knapper eller koder går mellom dem. Fortolkningsreglene og
-kommentarene står ikke på fagsiden. Administratorer redigerer dem fra
fortolkningen, med «Rediger fortolkningen» (`docs/fortolkningsregler.md`,
«Redigeringssiden»).

Hver fagside har én kanonisk adresse som kan bokmerkes og åpnes direkte. En
gammel adresse `#/analytt/<KODE>` fører til fortolkningen av koden.

## 4. Oppbygning av fagsiden

Innholdet i panelene under beholdes, men vises fra arbeidspakke 9 som **hovedseksjoner** i modellen for progressiv detaljering (del 24): lukket med en minioppsummering, åpnet med innholdet og eventuelle detaljkort. «Panel» og «hovedseksjon» betyr det samme i resten av planen. Preparatene blir en egen hovedseksjon med data fra de eksterne kildene (del 23).

### Panel 1 - Identitet

Vis:

1. Analyttkodene koblet til stoffet, som piller gruppert etter analysemetode, med hva hver av dem måler.
2. Legemiddelkategori som pille, med samme kategorier som dagens sidemeny.
3. Stoff-/virkestoffnavnet som hovedoverskrift. Analyttnavn og analyttkomponenter beskrives separat og brukes ikke som sidetittel.
4. ~~Preparatnavn, alfabetisk sortert.~~ **Erstattet 23.09.2026:** preparatene vises i hovedseksjonen «Preparater», med data fra de eksterne kildene, gruppert som legemiddelform → preparat → styrker (del 23 og 24).

~~Preparatnavn skal lagres som strukturerte enkeltoppføringer, ikke som én kommaseparert fritekst.~~ **Erstattet:** preparatnavn er ikke lenger et manuelt redigerbart element (`{ navn: string[] }`). De er strukturerte rader i den synkroniserte kopien av kildedataene.

Identiteten og kritiske varsler skjules ikke i en lukket seksjon.

For sumanalyser skal sammenhengen mellom kode og komponenter forklares tydelig uten å gjøre alle komponentene til hovedanalytt.

### Panel 2 - Viktige data

Panelet skal ligge høyt og være laget for rask avlesning.

Separate datakort for:

- Referanseområde
- Toksisk område
- Alvorlig/dødelig intoksikasjon, når oppgitt
- Halveringstid, t1/2
- Tid til steady state, t_ss

Verdiene skal så langt kildene tillater det lagres som strukturerte data, ikke fritekst.

Et område bør eksempelvis kunne representeres med nedre grense, øvre grense og enhet. Forbehold lagres separat.

### Panel 3 - Farmakodynamikk

Fritekst med begrenset riktekstformatering og referanser.

### Panel 4 - Dosering

Fritekst med begrenset riktekstformatering.

### Panel 5 - Indikasjon

Kortfattet redaksjonell oppsummering av de godkjente indikasjonene.

Hvis ulike preparater har ulike indikasjoner, skal dette representeres korrekt.

**Revidert 23.09.2026:** indikasjonssammendraget er OUSFAR-redigert klinisk innhold, med vanlige kildehenvisninger og vanlig revisjonshistorikk, som annen riktekst. Det har ingen egen «sist kontrollert mot Felleskatalogen»-dato. Sammendragene som ble skrevet i arbeidspakke 4, beholdes der de er faglig nyttige. Gir de eksterne kildene senere strukturerte indikasjoner eller lenker til preparatomtalen (arbeidspakke 8 og 12), vises de ved siden av sammendraget, ikke i stedet for det.

### Panel 6 - Farmakokinetikk

Underkategoriene fra `originaldata/Psykofarmaka.pdf` representeres som separate kort slik at hvert element kan redigeres og kildebelegges separat.

### Panel 7 - Serumkonsentrasjoner ved ulike doser

Dette bør lagres som strukturert tabell/data, ikke som én stor riktekst:

- dose
- doseringsregime
- serumkonsentrasjon
- eventuelle betingelser/merknader

---

## 5. Redigeringsmodell

Siden skal normalt være i lesemodus.

Redigerbare felt og kort får diskrete redigeringshandlinger. UI skal fortsatt først og fremst fremstå som et oppslagsverk, ikke et administrasjonspanel.

### Fritekst

Bruk samme grunnteknologi som i Slaids der det passer.

Relevant formatering:

- fet
- kursiv
- eventuelt understreking
- senket/hevet skrift
- kode
- overskrifter i to nivåer (H1 og H2)
- sitat
- punktliste
- nummerert liste
- horisontal skillelinje
- spesialtegn (meny ved Ω-knappen)
- lenke
- symboler
- referanser
- figurer (SVG, på en egen linje med valgfri bildetekst; se `docs/faginnhold.md`, «Figurene»)

Ikke gi fri kontroll over fontstørrelse, farger eller justering. Vanlig fritekst skal være venstrejustert og visuelt konsistent.

### Autoerstatt

Mens det skrives, bytter rikteksteditoren og alle vanlige tekstfelt i appen ut tekst etter reglene i `public.autoerstatt_regler`, som « - » med « – ». Reglene er nøyaktige, også på mellomrom, og gjelder ikke i kode. Tilbaketasten rett etter en erstatning setter tilbake det som ble skrevet. Administratorene endrer reglene fra «Autoerstatt» i adminmenyen. Logikken ligger i `src/autoerstatt/`. Tekstfeltene trenger ingen egen kode: `AutoerstattProvider` lytter på hele dokumentet, så et nytt `textarea` eller tekst-`input` får autoerstatt av seg selv. Felt der teksten ikke er vanlig skrift, står utenfor: søk, lenker, e-post, passord og tallfelt har sin egen `type` eller `inputmode`, og tall, brukernavn, oppslag, kildeverdier som skal stå «som i kilden» (konsentrasjoner, referanser, kilder i endringsforslag, verdiene i dataskjemaene) og reglene selv er merket med `UTEN_AUTOERSTATT` (`autocorrect="off"`, `spellcheck="false"`, i `src/autoerstatt/felt.ts`).

### Fortolkningskommentarer

Kommentarer som kopieres til laboratoriesystemet skal fortsatt være ren tekst.

Formatering, referanser og historikk vises rundt kommentaren i OUSFAR, men følger ikke med ved kopiering.

---

## 6. Referansesystem

Slaids brukes som modell.

Hovedprinsippet er:

- en referanse lagres én gang med stabil ID
- siteringer lagrer referanse-ID-er, aldri synlige nummer
- nummereringen beregnes dynamisk ved visning

### Global referansebase

Én referanse lagres ett sted i Supabase og kan brukes:

- flere steder på samme side
- på flere kort/paneler
- på flere analyttsider

Redigering av referansen oppdaterer visningen overalt den brukes.

Formatet skal følge Slaids:

**Tittel · Forfatter(e) · År · Lenke**

DOI, PMID eller andre identifikatorer kan senere lagres som egne metadata uten å endre visningsformatet.

### Nummerering

Nummeret lagres aldri på selve referansen.

På hver analyttside beregnes nummereringen etter første forekomst på akkurat den siden.

Samme kilde kan derfor være referanse 2 på én side og referanse 7 på en annen.

Rekkefølgen må være deterministisk etter faktisk leseorden:

panelrekkefølge -> kortrekkefølge -> forekomst i innholdet.

### Referansepiller

Vis som i Slaids, for eksempel:

`1-3, 5, 9-11`

visuelt som en pille midt på tekstlinjen (ikke hevet), i UI-skriften og uten å endre linjeavstanden. Sammenhengende serier på minst tre komprimeres til intervall.

Popover må fungere både med hover og klikk/trykk/tastatur.

### Referanser på flere nivåer

Standardiser tre nivåer:

1. Inline i riktekst.
2. På et kort/innholdselement.
3. På et helt panel når det faktisk er naturlig.

### Dynamisk referanseliste

Nederst på siden genereres automatisk en liste over alle referansene som faktisk brukes på siden, i samme rekkefølge som de dynamiske numrene.

Listen redigeres aldri manuelt.

### Referansemodul

Den globale modulen bør vise:

- alle referanser
- søk
- hvilke sider referansen brukes på
- antall forekomster
- redigering
- historikk

En referanse som er i bruk skal ikke hard-slettes. Den må først kobles fra eller arkiveres.

---

## 7. Versjonering og sporbarhet

Dette skal være en grunnfunksjon i datamodellen.

### Sist redigert

Ved hvert redigerbart element vises diskret:

**Sist redigert av Ola Nordmann 22.09.2026 kl. 14:32**

Et trykk åpner historikken for akkurat dette elementet.

### Endringsvisning

Modalen skal minst ha to visninger:

1. Forrige og gjeldende versjon side om side.
2. Diff-visning med slettet innhold rødt/gjennomstreket og nytt innhold grønt.

Strukturerte data skal få strukturert diff fremfor å bli tvunget inn i tekstlig diff.

### Full historikk

Hver revisjon inneholder minst:

- tidspunkt
- stabil bruker-ID
- brukerens navn slik det var på endringstidspunktet
- type handling
- komplett snapshot av objektet etter endringen
- eventuell kobling til revisjonen den ble gjenopprettet fra

Komplette snapshots foretrekkes fremfor å være avhengig av en kjede av små differanser. Dataene er små, og gjenoppretting blir tryggere.

### Gjenoppretting

«Gjenopprett denne versjonen» lager en ny revisjon.

Senere historikk slettes aldri.

For regelsett skal hele regelsettet gjenopprettes atomisk.

---

## 8. Beskyttelse mot samtidig redigering

Flere brukere kan åpne samme innhold samtidig. En gammel nettleserøkt må ikke kunne overskrive nyere endringer lydløst.

Hvert redigerbart objekt skal derfor ha et revisjonsnummer eller tilsvarende versjonsmarkør.

Lagring skal bare lykkes dersom klientens forventede revisjon fortsatt er gjeldende.

Ved konflikt skal brukeren få beskjed om at innholdet er endret i mellomtiden og kunne sammenligne før ny lagring.

---

## 9. Kommentarer og enkle konsentrasjonsregler

Dagens psykofarmakakommentarer basert på konsentrasjonsbånd blir første redigerbare regeltype.

### UI

Reglene vises som en ordnet serie intervaller, eksempelvis:

| Konsentrasjon | Kommentar | Ekstra handling |
| --- | --- | --- |
| < 10 | ... | |
| 10 til < 1800 | ... | |
| >= 1800 | ... | Ring rekvirent |

Hvert intervall kobles til en kommentar.

### Tilsluttende intervaller

Brukeren skal ikke redigere både øvre grense på én rad og nedre grense på neste uavhengig.

Man redigerer selve skillepunktet mellom intervallene.

Da kan UI garantere at det aldri oppstår hull.

Datamodellen bør bruke en entydig matematisk konvensjon, eksempelvis:

- nedre grense inkludert
- øvre grense ekskludert
- første og siste intervall har åpen ende

Dette fjerner intern avhengighet av presentasjonsdetaljer som «1799» versus «1800».

### Validering

Et regelsett kan ikke publiseres dersom:

- intervaller overlapper
- et område mangler
- grensene ikke er stigende
- et intervall mangler kommentar
- nødvendig enhet eller annen parameter mangler

Validering skal også ligge server-side.

---

## 10. Kommentar og regel er ulike objekter

En kommentar er teksten.

En regel beskriver når teksten brukes.

De skal ikke være samme databaseobjekt.

Dette gjør at én kommentar kan gjenbrukes av flere regler uten å dupliseres.

Eksempel: dagens «Til stede under cut-off» består av en innledning pluss den ordinære kommentaren for innenforområdet. Dette bør modelleres eksplisitt som sammensatt utdata fremfor å lagre en nesten identisk kopi av hele kommentaren.

På samme måte bør «ring rekvirent» være en egenskap/handling ved en regel, ikke være bakt inn i hvordan selve intervallet lagres.

---

## 11. Sammensatte analytter og felles fortolkning

Dette får en egen arbeidspakke.

Dagens kode viser flere ulike problemtyper:

- Diazepam/N-desmetyldiazepam/oksazepam: påvist-status + 10 %-grense.
- Tramadol/O-desmetyltramadol: kommentarplassering avhenger av hvilke som er påvist.
- Kodein/morfin: forholdstall avgjør mellom flere utfall, inkludert eksplisitt gråsone uten standardkommentar.
- Amfetamin/metamfetamin: ulik hoved-/tilleggskommentar når begge er påvist.

Det bør ikke bygges én generell visuell programmeringseditor for alt dette i første omgang.

### Anbefalt UI-modell

Representer slike regelsett som scenarier.

Eksempel:

**Scenario: alle tre påvist og OXA <= 10 % av DIAZ + DMI**

Vilkår:

- DIAZ påvist
- DMI påvist
- OXA påvist
- OXA / (DIAZ + DMI) <= 0,10

Resultat:

- hovedkommentar X -> DIAZ
- tilleggskommentar Y -> DMI og OXA

### Trinnvis overgang

1. Flytt kommentarene til Supabase og gjør tekstene redigerbare.
2. Behold kompleks valglogikk i kode midlertidig.
3. Vis reglene på analyttsiden i lesbar form.
4. Lag spesialiserte editorer for regelparametrene senere.

### Test regelen

Komplekse regler bør ha en innebygd simulator:

- velg påviste analytter
- legg inn eksempelverdier
- se hvilke kommentarer som ville blitt valgt
- se hvor kommentarene ville blitt plassert

Samme prinsipp bør etter hvert brukes på enkle konsentrasjonsregler.

---

## 12. THC-syre

THC-syre holdes utenfor første regelredigeringsprosjekt.

Her inngår blant annet:

- prøvetidspunkter
- kreatininkorrigerte verdier
- tidligere prøve
- bruksmønster
- utskillelseskurver
- terskelvurderinger
- dynamisk sammensatte kommentarer

Dette er en egen regelmotor.

Analyttsiden kan opprettes tidligere, men redigering av THC-reglene skal få egen arbeidspakke/PR.

---

## 13. Utkast og publisering

Innhold som påvirker fortolkningen skal ikke nødvendigvis tre i kraft idet en bruker trykker «Lagre».

Minst følgende bør støtte:

**Utkast -> Publisert**

Dette gjelder særlig:

- kommentarer
- regler
- grenseverdier
- annet innhold som fortolkningsmodulene bruker direkte

Brukeren skal kunne redigere og teste uten at aktive fortolkninger straks bruker det nye innholdet.

Ved publisering vises en kort oppsummering av endringene.

Regler kan bare publiseres når all validering passerer.

Dersom full utkast/publisering senere viser seg unødvendig tungt for rent oppslagsinnhold, kan den begrenses til klinisk operativt innhold.

---

## 14. Roller og rettigheter

Dagens system har rollene `user` og `admin`.

Første modell:

- `user`: kan lese publisert innhold
- `admin`: kan redigere og publisere

Hvis fagpersoner senere skal redigere uten å administrere brukere, kan en egen `editor`-rolle innføres.

Rettigheter skal håndheves server-side/Supabase, ikke bare i UI.

---

## 15. Import av Psykofarmaka.pdf

`originaldata/Psykofarmaka.pdf` skal behandles som en kontrollert datamigrering.

Arbeidsflyt:

1. Render PDF-en side for side.
2. Ekstraher tekst og tabellstruktur maskinelt.
3. Koble hvert legemiddel til riktig informasjonsside.
4. Map underoverskrifter og felter til den nye strukturen.
5. Sammenhold tall, områder, enheter, symboler og tabeller visuelt mot de renderte sidene.
6. Bygg et maskinlesbart importdatasett.
7. Valider importdatasettet.
8. Legg det inn som første versjon i Supabase.

Den renderte PDF-siden er fasit dersom tekstuttrekk og visuell side er uenige.

Første revisjon bør så langt mulig vise:

**Importert fra Psykofarmaka.pdf**

med kilde og side/posisjon.

---

## 16. Felleskatalogen

**Erstattet 23.09.2026** av del 23 (eksterne legemiddeldata).

Den opprinnelige planen var å hente preparatnavn og indikasjoner for hånd fra Felleskatalogen, lagre dem som vanlig redigerbart innhold og vise datoen de sist ble kontrollert. Den modellen brukes ikke lenger:

- Permanente preparatnavnlister kopiert fra Felleskatalogen bygges ikke.
- «Sist kontrollert mot Felleskatalogen» er ikke en vedlikeholdsmodell for preparatnavn. Aktualiteten er tidspunktet for siste vellykkede synkronisering fra kilden.
- Preparatnavn og andre legemiddelgrunndata kommer fra autoritative, strukturerte kilder, synkronisert server-side.

Det som består: indikasjonssammendragene er redaksjonelt klinisk innhold (panel 5). Felleskatalogen kan fortsatt siteres som referanse, som enhver annen kilde.

---

## 17. Søk

Det skal finnes to forskjellige søk.

### Søk på siden

Finner tekst i den åpne analyttsiden og fremhever treff.

Søket indekserer innholdet, ikke det som tilfeldigvis er åpent på skjermen. Treff i lukkede seksjoner og detaljkort finnes derfor også. Når brukeren går til et treff, åpnes riktig hovedseksjon og eventuelt riktig detaljkort, og siden ruller til treffet og markerer det (del 24). Eksterne data på siden, som preparatnavn og styrker, er med i søket.

### Søk i hele kunnskapsbasen

Søker minst i:

- analyttnavn
- laboratoriekoder
- aliaser
- preparatnavn (fra de eksterne dataene)
- paneloverskrifter
- fritekstinnhold
- eventuelt kommentarinnhold

Treff bør peke til riktig nivå, for eksempel:

**Sertralin -> Farmakokinetikk -> Metabolisme**

med relevant tekstutdrag og direkte navigasjon.

---

## 18. Konseptuell datamodell

Endelig SQL bestemmes ved implementering, men domenet skal minst kunne representere følgende som separate konsepter:

| Objekt | Ansvar |
| --- | --- |
| Informasjonsside/virkestoff | Den kliniske siden brukeren leser |
| Laboratorieanalytt | Kode, måleegenskaper og kobling til hovedside |
| Analyttkomponent | Hvilke stoffer en sumanalyse faktisk omfatter |
| Fortolkningsmodul | Hvilke analyttkoder som behandles i samme logikk |
| Innholdselement | Kort, felt eller fritekst på analyttsiden |
| Kommentar | Ren tekst som kan kopieres |
| Regelsett | Samlingen av regler som avgjør kommentarvalg |
| Regel | Ett intervall/scenario og dets utdata |
| Referanse | Én global kilde med stabil ID |
| Referansekobling | Kobler kilde til innholdselement |
| Revisjon | Historisk snapshot av et redigert logisk objekt |
| Hendelse | Opprettet, endret, publisert, gjenopprettet osv. |

Eksterne legemiddeldata (del 23) er et eget lag ved siden av dette, med minst:

| Objekt | Ansvar |
| --- | --- |
| Eksternt kildeobjekt | Én rad per substans, legemiddel, pakning osv. fra kilden, med kildens stabile ID, uendret slik den ble hentet |
| Synkroniseringskjøring | Når kilden sist ble hentet, om det lyktes, og hva som ble nytt, endret og utgått |
| Stoffkobling | Eksplisitt kobling fra en informasjonsside til én eller flere eksterne substans-ID-er, med rolle og hvem som bekreftet den |
| Lokalt tillegg / lokal skjuling | OUSFARs egne unntak, lagret for seg, aldri som endring av den importerte raden |

Tabellene bestemmes i arbeidspakke 10, ut fra det arbeidspakke 8 finner i de faktiske kildene, ikke ut fra antatte API-felter.

Unngå å redusere alt til én stor, uvalidert JSON-kolonne. Bruk strukturerte tabeller/kolonner for data med klare invarianter; JSON kan brukes der selve domenet faktisk er variabelt.

---

## 19. Det som egentlig er data, skal ikke gjemmes i fritekst

Strukturerte felt passer blant annet for:

- referanseområde
- toksisk område
- alvorlig/dødelig konsentrasjon
- halveringstid
- steady-state-tid
- preparatnavn, styrker og legemiddelformer (fra de eksterne dataene, del 23)
- konsentrasjonsintervaller
- serumkonsentrasjoner ved dose

Riktekst brukes til det som faktisk er prosa:

- farmakodynamikk
- farmakokinetiske forklaringer
- doseringsbeskrivelse
- indikasjonssammendrag

---

## 20. Migrering fra dagens hardkodede kommentarer

Bytt ikke datakilde i ett sprang.

Foreslått overgang:

1. Importer dagens kommentarer og regler til Supabase.
2. Behold dagens statiske data som fasit midlertidig.
3. Sammenlign automatisk resultatene fra dagens fortolkningskode med de nye databasebaserte reglene.
4. Test alle grenseverdier og verdier rett på hver side av grensene.
5. Når resultatene er identiske, byttes produksjonsmodulene til Supabase.
6. De gamle statiske kommentarene fjernes først etterpå.

---

## 21. Tester og sikkerhetsregler

Før et regelsett kan tas i bruk, skal systemet automatisk kontrollere minst:

- ingen hull mellom konsentrasjonsintervaller
- ingen overlapp
- korrekt behandling av eksakt grenseverdi
- gyldig enhet
- alle mulige tilfeller gir definert utfall eller eksplisitt «manuell vurdering»
- alle refererte kommentarer finnes
- ingen arkivert/deaktivert referanse brukes som aktiv kilde
- gjenoppretting gir et gyldig regelsett
- ny Supabase-motor gir samme resultat som dagens motor før overgang

Komplekse regelsett skal i tillegg ha testtilfeller som dekker alle grener.

---

## 22. Designprinsipper

Informasjonssiden skal primært fremstå som et oppslagsverk.

Derfor:

- redigeringskontroller er diskrete frem til de brukes
- kort med ett eller få tall bruker større, sentrert typografi
- prosa er mindre og venstrejustert
- eksisterende visuelle system beholdes
- analysemetode/kategori/analyttkode bruker eksisterende pillelogikk
- innhold organiseres i tydelige paneler/kort
- kilder, historikk og redigering er lett tilgjengelig uten å dominere siden
- siden viser ikke alt fullt ut samtidig: hovedseksjonene er trekkspill med minioppsummering, og detaljer ligger i detaljkort (del 24)

---

## 23. Eksterne legemiddeldata

*Ny 23.09.2026. Erstatter del 16.*

### Mål

OUSFAR bruker autoritative offentlige legemiddeldata som synkroniserte grunndata så langt det er faglig og teknisk fornuftig, i stedet for å kopiere dem for hånd.

Kandidatkildene er:

- Helsedirektoratets åpne legemiddeldata, hovedsakelig basert på FEST og oppgitt å oppdateres daglig, blant annet gjennom HAPI (legemidler, pakninger, virkestoff, ATC).
- DMPs FHIR-tjeneste med strukturert legemiddelinformasjon.

Vi bruker den kilden eller kombinasjonen som faktisk gir best og mest stabil dekning. Det avgjøres i arbeidspakke 8 ut fra faktiske svar og dokumentasjon, ikke på forhånd.

### Hva som hentes

Når kildene faktisk støtter det, og dataene har en plausibel nytte i OUSFAR:

- preparatnavn
- virkestoff/substans med stabile ID-er
- styrker
- legemiddelformer
- administrasjonsveier
- pakninger og pakningsstørrelser
- markedsstatus
- ATC
- lenker til preparatomtale/produktside
- reseptstatus
- byttbarhet
- deling, knusing, åpning og annen administrasjonsinformasjon
- andre relevante strukturerte grunndata
- strukturert interaksjonsinformasjon, dersom det finnes en egnet autoritativ kilde

Data tas ikke inn bare fordi de finnes.

### Hva som forblir OUSFAR-redigert

Klinisk kuratert innhold forblir redigert og versjonert i OUSFAR, med modellen i del 5–8 og 13: referanseområder, toksiske områder, klinisk dosering, farmakokinetiske og farmakodynamiske vurderinger, serumkonsentrasjoner, indikasjonssammendrag, kommentarer og fortolkningsregler. Unntak gjøres bare når det finnes en klart bedre autoritativ modell for et konkret felt, og det besluttes da for det feltet.

### Arkitektur

- **Ingen kall fra nettleseren til kildene.** Nettleseren leser bare den lokale kopien i Supabase.
- **Server-side synkronisering** til en lokal kopi i Supabase: kildens stabile ID på hver rad, kildedataene i strukturerte tabeller, og tidspunktet for siste vellykkede synkronisering.
- **Idempotent:** samme kildedata to ganger gir samme resultat. Nye, endrede og utgåtte produkter håndteres eksplisitt; et utgått produkt merkes som utgått, det slettes ikke lydløst.
- **Siste gyldige data beholdes** når kilden feiler eller svarer med noe ufullstendig. En feilet kjøring registreres, men erstatter ikke det som var.
- **Hemmeligheter** (API-nøkler og tjenestenøkkelen som skriver til databasen) finnes bare server-side, aldri i klienten eller i repoet.
- **Eget lag.** De eksterne dataene skrives ikke som revisjoner av det redaksjonelle faginnholdet (del 7) og går ikke gjennom utkast/publisering. Sporbarheten er kilden, kildens ID og synkroniseringskjøringen.
- **Lokale unntak**, hvis de blir nødvendige: `eksterne data + lokale tillegg − lokale skjulinger`. Tilleggene og skjulingene er egne, versjonerte OUSFAR-objekter. Den importerte originalraden muteres aldri.
- **Kildeangivelse** og lisensvilkår følges slik arbeidspakke 8 dokumenterer dem, og vises på siden der dataene brukes.

Hvor jobben kjører (for eksempel en planlagt serverfunksjon eller en planlagt jobb i Supabase), velges i arbeidspakke 10 ut fra kildenes størrelse, format og autentisering.

### Stabil kobling mellom fagsider og eksterne data

Koblingen mellom en informasjonsside og de eksterne dataene er eksplisitt: informasjonssiden peker på én eller flere eksterne substans-ID-er, med en rolle. Den matches aldri bare på tekstnavn.

- Navnelikhet kan gi **forslag**, men en kobling tas i bruk først når en administrator har bekreftet den. Usikre koblinger gjøres ikke automatisk.
- **Salter og estere** (f.eks. hydroklorid, dekanoat) knyttes til siden for virkestoffet, med saltformen synlig på preparatet.
- **Metabolitter/analyttkomponenter** blir ikke automatisk egne stoffer i registeret bare fordi laboratoriet måler dem. Dersom forbindelsen også finnes som et selvstendig virkestoff i stoffregisteret, kan den ha sin egen side med egne preparater; dette er en separat, eksplisitt kobling. Moderstoffets preparater vises ikke som metabolittens.
- **Sumanalyser** (f.eks. `AMTNORSUM`) viser preparatene for hovedsidens virkestoff. At analysen også måler andre komponenter, endrer ikke navnet eller identiteten til hovedsiden. En komponent som også er et selvstendig virkestoff, som nortriptylin, kan samtidig ha sin egen fagside via en annen analyttkobling.
- **Kombinasjonspreparater og flere virkestoffer** vises på siden for hvert virkestoff de inneholder, tydelig merket som kombinasjon med de øvrige virkestoffene.
- **Samme virkestoff i flere former** grupperes etter legemiddelform (del 24).

## 24. Progressiv detaljering: seksjoner og detaljkort

*Ny 23.09.2026.*

Fagsidene viser ikke alt innhold fullt ut samtidig. Én generell, gjenbrukbar modell brukes for hele siden:

1. **Hovedseksjon**, vist som en trekkspillskuff.
2. **Minioppsummering**, som alltid synes når skuffen er lukket.
3. **Utvidet innhold**, når skuffen åpnes.
4. **Detaljkort**, valgfrie, inne i den åpne skuffen, som selv kan åpnes.

Høyst to nivåer: hovedseksjon → detaljkort. Det bygges ikke dypere trekkspillhierarkier.

Eksempel:

`Preparater`
`12 preparater · 3 legemiddelformer · 6 styrker`

Åpnet:

- Tablett — 4 preparater · 10–75 mg
- Mikstur — …
- Injeksjon — …

Et åpnet detaljkort viser de konkrete preparatene, styrkene og eventuelt pakningene. Hovedregelen for preparater er `legemiddelform → preparat → styrker`, med pakninger og annen detaljinformasjon i detaljkortene.

### Bruk

Samme modell brukes for OUSFARs eget innhold og for de eksterne dataene: Viktige data, Dosering, Farmakodynamikk, Farmakokinetikk, Serumkonsentrasjoner, Fortolkning/regler, Preparater, og interaksjoner og andre dynamiske seksjoner når de kommer. Regelvisninger og simulatorer (arbeidspakke 5–7) bruker også denne modellen, ikke egne, store panelvarianter (arbeidspakke 13).

Identiteten (panel 1) og kritiske varsler skjules ikke.

### Krav

- **Minioppsummeringen** avledes av innholdet der det er mulig (antall, spenn, nøkkeltall), slik at den ikke kan bli stående utdatert.
- **Animasjon:** rask og diskret åpning og lukking, og ingen animasjon når brukeren har valgt redusert bevegelse (`prefers-reduced-motion`).
- **Adresser:** hver hovedseksjon og hvert detaljkort har en stabil adresse under sidens adresse (`#/stoff/<nøkkel>`). En direktelenke åpner riktig seksjon og eventuelt detaljkort og ruller dit.
- **Søk på siden** finner innhold i lukkede seksjoner og detaljkort, og åpner, ruller til og markerer treffet (del 17).
- **Referanser:** nummereringen følger fortsatt leseordenen (del 6), uavhengig av hva som er åpent eller lukket.
- **Redigering:** redigeringshandlingene ligger i den åpne seksjonen. Å gå til redigering av et element åpner seksjonen det står i.
- **Tastatur, mobil og skjermleser:** hovedseksjoner og detaljkort åpnes og lukkes med tastaturet, har riktig tilstand for skjermlesere (åpen/lukket, hva knappen styrer) og fungerer med berøring på små skjermer. Eksisterende hurtigtaster og kort-hopp bevares.
- **Lyst og mørkt tema** støttes som resten av appen.
- **Klinisk betydning endres ikke** når dagens sider flyttes over i modellen. Det er de samme dataene, vist på en ny måte.

## 25. Koordinering av pågående arbeid

*Ny 23.09.2026. Avsluttet samme dag: alle PR-ene i tabellen under er slått sammen på `main`. Delen står som dokumentasjon av hvordan arbeidet ble koordinert.*

### Felles regler

- **Migrasjoner som alt er kjørt i produksjon, endres aldri.** Migrasjonene i PR-ene under var kjørt mot produksjonsdatabasen før PR-ene ble slått sammen, og de kom inn på `main` byte-identiske. Endringer i data eller skjema som alt er i produksjon, gjøres med nye migrasjoner.
- **`20260923064740_revisjonskilde.sql`** lå byte-identisk i #35 og #37. #35 ble slått sammen først og tok den inn; #37 hadde den identiske kopien. Funksjonaliteten er beholdt.
- **Delte filer** som er identiske på flere grener, beholdes identiske til den første PR-en med dem er slått sammen. `src/domain/kommentarobjekt.ts` ligger i #33 og #38. Rettelsen i `src/hooks/useKortHopp.ts` (som alle grenene har) er tatt inn på `main` med denne revisjonen av planen, byte-identisk.
- **Denne planen** redigeres av flere grener. Ved konflikt: ta `main`s tekst og legg bare inn statusendringene for egen arbeidspakke.
- **Versjonsnummeret** settes når PR-en er klar til sammenslåing: neste ledige nummer over `main`, etter `docs/endringslogg.md`.
- **Ny panel-UI:** ingen nye, permanente panelvarianter bygges før seksjonsmodellen (arbeidspakke 9, del 1) er på `main`. Domenearbeid, lagring, validering, historikk og paritetstester fortsetter som før.

### PR-ene som var åpne 23.09.2026

| PR | Arbeidspakke | Hva | Vurdering | Rebase | UI-tilpasning | Slått sammen |
| --- | --- | --- | --- | --- | --- | --- |
| #38 | 5–7, felles | Kommentarobjektene | Fortsetter uendret | Ja, på `main` med denne planen og endringsloggen | Ingen UI | 23.09.2026 (1.14.0) |
| #37 | 5 del 1 | Intervallregelsettene i databasen, importen, pariteten | Fortsetter uendret | Ja, på `main`; planstatus etter reglene over | Ingen UI | 23.09.2026 (1.17.0) |
| #39 | 5 del 2 | Redigering, simulator og historikk for konsentrasjonsreglene | Fortsetter. Historikkvinduet er generelt og beholdes | Ja, etter #37 | Regelvisningen og simulatoren flyttes inn i seksjonsmodellen i arbeidspakke 13. Ikke utvid panelet videre | 23.09.2026 (1.18.0) |
| #33 | 6 del 1 | Scenariomotoren, regelsettene og simulatoren | Fortsetter | Ja, på `main` etter #38 | Scenarioregler og simulator flyttes inn i seksjonsmodellen i arbeidspakke 13. Ikke utvid panelet videre | 23.09.2026 (1.15.0) |
| #34 | 7 del 1 | THC-motoren, reglene og tekstene som data | Fortsetter uendret | Ja, etter #33 | Ingen UI | 23.09.2026 (1.16.1) |
| #36 | 7 del 2 | THC-regelsettet lagret i Supabase | Fortsetter uendret | Ja, etter #34 | Ingen UI. THC-editoren og -simulatoren bygges i seksjonsmodellen (arbeidspakke 13) | 23.09.2026 (1.16.2) |
| #35 | 4 | Psykofarmakainnholdet | Omarbeidet etter arbeidspakke 4 under; den gamle formen merges ikke | Ja, på `main` | Preparat- og kontrolldatovisningen fjernes; innholdet vises gjennom seksjonsmodellen når arbeidspakke 9 er på `main` | 23.09.2026 (1.12.0) |

**Rekkefølge (fulgt):** denne planen først, så #38, deretter #33 og #37, #39 etter #37, #34 etter #33, og #36 etter #34. Den omarbeidede #35 ble slått sammen først, uavhengig av de andre. Arbeidspakke 9 del 2 (flytting av dagens sider) flytter det som er på `main` når den starter; paneler som kommer senere, flyttes av eieren i arbeidspakke 13.

### Øktene

Ansvaret slik det var fordelt under koordineringen.

| Økt | Eier |
| --- | --- |
| «Kurskorrigering og plan» | Denne planen og koordineringen i del 25 |
| «Fullfør arbeidspakke 4» | Arbeidspakke 4 (omarbeidingen av #35) |
| «Arbeidspakke 5 – enkle regler» | Arbeidspakke 5 (#37, #39, #44, #46 og del 5), og sin del av arbeidspakke 13 |
| «Arbeidspakke 6 – analyttgrupper» | Arbeidspakke 6 (#33), og sin del av arbeidspakke 13 |
| «Arbeidspakke 7 – THC-syre» | Arbeidspakke 7 (#34, #36), kommentarobjektene (#38), og sin del av arbeidspakke 13 |
| «Legemiddeldata fra offentlige kilder» | Arbeidspakke 8, 10, 11 og 12 |
| «Seksjoner og detaljkort» | Arbeidspakke 9 |

#38 (kommentarobjektene) drives av «Arbeidspakke 7 – THC-syre», som sist har arbeidet på den.

---

# Arbeidspakker

## Arbeidspakke 1 - Fundament for redigerbart faginnhold

**Status:** [x] Ferdig

Hvordan fundamentet er bygget, står i `docs/faginnhold.md`. Migrasjonen er rullet ut mot Supabase-prosjektet.

Mål: etablere domenemodellen og den tekniske infrastrukturen som senere innhold, referanser, regler og analyttsider skal bygge på, uten å migrere klinisk innhold ennå.

Omfang:

- [x] Modell for informasjonsside/virkestoff.
- [x] Modell for laboratorieanalytt.
- [x] Modell for analyttkomponenter/sumanalyser.
- [x] Modell for generelle redigerbare innholdselementer.
- [x] Versjonering/revisjonshistorikk med komplette snapshots.
- [x] Stabil bruker-ID + navn på endringstidspunktet i historikken.
- [x] Gjenoppretting som ny revisjon, aldri omskriving/sletting av historikk.
- [x] Optimistisk samtidighetskontroll slik at gammel versjon ikke kan overskrive ny.
- [x] Grunnlag for utkast/publisert tilstand.
- [x] Server-side tilgangskontroll bygget på eksisterende brukerroller.
- [x] Tester av RLS, revisjoner, gjenoppretting, samtidighetskonflikt og publisering.
- [x] Ingen eksisterende fortolkningsmodul skal endre klinisk oppførsel i denne arbeidspakken.

Avgrensning:

- Ikke bygg analyttsidene ennå.
- Ikke bygg referansesystemet ennå.
- Ikke importer `Psykofarmaka.pdf`.
- Ikke flytt dagens kommentarer til Supabase.
- Ikke bygg regeleditor.

## Arbeidspakke 2 - Referansesystem

**Status:** [x] Ferdig

Hvordan referansesystemet er bygget, står i `docs/faginnhold.md`. Migrasjonene er rullet ut mot Supabase-prosjektet, og pillen, boblen og listen brukes på analyttsidene.

- [x] Global referansebase med stabile ID-er.
- [x] Slaids-format for referanser.
- [x] Referansekoblinger til innholdselementer.
- [x] Inline-siteringer i riktekst.
- [x] Kort-/panelreferanser.
- [x] Sidebasert dynamisk nummerering etter første forekomst.
- [x] Komprimerte referansepiller.
- [x] Hover + klikk/trykk/tastatur-popover.
- [x] Dynamisk referanseliste nederst på siden.
- [x] Referansehistorikk.
- [x] Beskyttelse mot hard-sletting av referanser i bruk.

## Arbeidspakke 3 - Analyttsider og navigasjon

**Status:** [x] Ferdig

Hvordan sidene er bygget, står i `docs/faginnhold.md` under «Informasjonssidene». Sidene er tomme til innholdet legges inn: de viser koden, kategorien, navnet og komponentene fra de statiske datasettene, og resten fylles i arbeidspakke 4. «Sist redigert» vises i redigeringsmodus og åpner historikken med diff og gjenoppretting (del 7), laget i arbeidspakke 5.

- [x] Egne URL-er for analyttsider.
- [x] Venstremeny fører til informasjonssider.
- [x] Klikkbare analyttkodepiller i fortolkningsmodulene.
- [x] «Åpne fortolkning» fra informasjonssiden.
- [x] Panelstruktur 1-7.
- [x] Lesemodus/redigeringsmodus.
- [x] Begrenset rikteksteditor.
- [x] Panel-, kort- og inline-referanser med dynamisk nummerering og referanseliste.
- [x] Søk på siden.
- [x] Arkitektur for globalt søk.

## Arbeidspakke 4 - Psykofarmakainnhold

**Status:** [x] Ferdig 23.09.2026. Revidert etter kursendringen og slått sammen i omarbeidet form (PR #35). Av punktene til klinisk gjennomgang nederst er BREK, DOKSUM og LMP avklart; KLOZ, PARO og MIASUM står igjen som faglig kvalitetssikring.

Beholdes:

- [x] Render og kontroller `originaldata/Psykofarmaka.pdf`.
- [x] Bygg kontrollert importdatasett.
- [x] Importer antidepressiver, antipsykotika og lamotrigin: 35 sider og 103 referanser.
- [x] Fyll panel 2–7 der kilden har data, koblet til riktige informasjonssider, også sumanalyser og komponenter.
- [x] Første revisjon peker tilbake til kilde/side der det er mulig, f.eks. «Importert fra Psykofarmaka.pdf, side 7» (`revisjonskilde`, som også brukes av annet arbeid og beholdes uendret).
- [x] Indikasjonssammendragene beholdes som redaksjonelt klinisk innhold (panel 5), med preparatomtalene i Felleskatalogen som referanser. FEST/HAPI gir ikke indikasjonstekst; arbeidspakke 8 bekrefter om noen av de eksterne kildene gjør det.

Erstattet (del 16 og 23):

- ~~Søk i Felleskatalogen for gjeldende preparatnavn.~~ Preparatene kommer fra de eksterne dataene (arbeidspakke 11).
- ~~Lagre kilder og dato sist kontrollert mot Felleskatalogen.~~ Aktualiteten er tidspunktet for siste synkronisering.

Omarbeidingen:

- [x] Den manuelle preparatnavnlisten og kontrolldatoen er fjernet fra koden, importdatasettet og visningen.
- [x] De 35 preparatnavnelementene og kontrolldatoene på indikasjonene er tatt bort i produksjonsdatabasen som nye, publiserte revisjoner med kilden «Tatt bort: preparatnavnene skal hentes fra offentlige legemiddeldata» (migrasjonen `psykofarmaka_kursendring`). De kjørte migrasjonene er ikke endret, og alt kan gjenopprettes fra historikken.
- [x] Ingen ny, permanent panel-UI; innholdet vises gjennom seksjonsmodellen (arbeidspakke 9).
- [x] Alle de 17 migrasjonene som var kjørt i produksjon, kom med byte-identiske; `psykofarmakaimport.test.ts` låser sjekksummene.

Elementtypen for preparater og skjemaet for dem fra arbeidspakke 3 ble erstattet i arbeidspakke 11 av koblingen til legemiddeldataene (`legemiddelkobling`, se `docs/faginnhold.md`).

Til klinisk gjennomgang: avvikene mellom PDF-en og de statiske dataene (BREK, DOKSUM, LMP) og toksisk område lavere enn referanseområdet (KLOZ, PARO, MIASUM) ble listet i PR #35. De tre første er avklart: fagsiden og fortolkningen bruker PDF-verdiene, slik Peder bestemte (PR #48, `docs/fortolkningsregler.md`). KLOZ, PARO og MIASUM står igjen (se Status øverst).

## Arbeidspakke 5 - Enkle kommentarer og konsentrasjonsregler

**Status:** [x] Ferdig. Regelsettene er i Supabase med dagens regler, og
pariteten er dokumentert (`docs/fortolkningsregler.md`). Reglene vises,
simuleres og redigeres på analyttsidene, med historikk, sammenligning og
gjenoppretting. Steg 2 i fortolkningen bruker de publiserte regelsettene, og
grensene og kommentarene er tatt ut av de statiske datasettene; testene måler
mot en frosset fasit fra før byttet. Tekstene er de felles
kommentarobjektene (#38), med egen historikk og publisering; regelsettene
peker på dem med ID og inneholder ikke tekstene (del 4). Referanseområdet
under analyttnavnet på steg 2 leses fra kortet på informasjonssiden, så de to
alltid viser det samme (del 5). Regelvisningen på analyttsiden er seksjonen
«Fortolkning», med simulatoren og kommentarhistorikken som detaljkort
(arbeidspakke 13). Reglene er siden flyttet fra fagsidene til en egen
redigeringsside i fortolkningen (`docs/fortolkningsregler.md`, «Redigeringssiden»).

- [x] Kommentarobjekter i Supabase.
- [x] Enkle intervalbaserte regelsett.
- [x] Redigering av delte skillepunkter mellom intervallene.
- [x] Ingen hull eller overlapp kan publiseres.
- [x] Kommentar og regel lagres separat.
- [x] Cut-off-logikken representeres uten duplisering av hovedkommentar.
- [x] «Ring rekvirent» representeres som egen handling/egenskap.
- [x] Regeltest/simulator.
- [x] Historikk og gjenoppretting.
- [x] Paritetstester mot dagens motor.
- [x] Produksjonsmodulene bytter til Supabase først når paritet er dokumentert.

## Arbeidspakke 6 - Sammensatte analyttgrupper

**Status:** [x] Ferdig

Scenariomodellen, motoren, lagringen og fortolkningen står i `docs/scenarioregler.md`. Reglene for alle rusmiddelmodulene ligger publisert i Supabase som scenarioregelsett som peker på egne kommentarobjekter, med utkast, publisering, historikk og gjenoppretting på serveren, og fortolkningen bruker dem. Paritetstester mot fasiten fra den opprinnelige motoren låser at resultatet er det samme. Analyttsidene viser reglene, med simulator, og administratorer redigerer grensene og tekstene der, i seksjonen «Fortolkningsregler», med kontroll før lagring, konfliktvern, historikk og publisering sammen med siden. Hvilke scenarier som finnes, og vilkårene i dem, står fast.

- [x] Redigerbare scenarioer.
- [x] Påvist/ikke påvist-betingelser.
- [x] Forholdstall/terskler.
- [x] Hoved-/tilleggskommentarer og plassering.
- [x] Eksplisitte manuelle/gråsoneutfall.
- [x] Simulator for hele regelsettet.
- [x] Migrer diazepamgruppen.
- [x] Migrer tramadolgruppen.
- [x] Migrer kodein/morfin.
- [x] Migrer amfetamin/metamfetamin.

## Arbeidspakke 7 - THC-syre

**Status:** [x] Ferdig. Motoren, lagringen, byttet av produksjonskilde,
simulatoren og editoren. Løsningen er beskrevet i `docs/thc-syre.md`.

Egen spesialisert regelmotor/editor for:

- [x] terskelkurver
- [x] bruksmønster
- [x] prøveintervaller
- [x] kreatininkorrigerte verdier
- [x] dynamisk kommentarsammensetning
- [x] øvrige THC-spesifikke parametere
- [x] simulator og regresjonstester

Punktene over er representert i regelsettet, motoren og lagringen i Supabase,
med validering på serveren. I tillegg er dette gjort:

- [x] Strukturert lagring i Supabase, med utkast/publisering, historikk og gjenoppretting.
- [x] Server-side validering, også av kurvenes rekkefølge for alle prøveverdier.
- [x] Tekstbolkene lagret som egne kommentarer, som regelsettet peker på.
- [x] Regelsettet og tekstene fra dagens modul importert og publisert.
- [x] Simulator og visning av reglene og tekstene, bygd i seksjonsmodellen (arbeidspakke 13).
- [x] Editor for reglene og tekstene, i den samme seksjonen.
- [x] Produksjonsmodulen bytter til Supabase; den opprinnelige modulen er bare fasit i testene.

---

# Arbeidspakker etter kursendringen 23.09.2026

Arbeidspakke 5–7 fortsetter med domenearbeidet sitt som før; del 25 sier hva som endres for dem. Arbeidspakke 8–13 svarer til trinn 2–7 i kursendringen. Trinn 1, kurskorrigeringen, er denne revisjonen av planen.

Avhengigheter:

- 8 og 9 kan starte med en gang, parallelt.
- 10 bygger på 8.
- 11 bygger på 9 (del 1), 10 og omarbeidingen av arbeidspakke 4.
- 12 bygger på 11.
- 13 bygger på 9 (del 1), og gjøres for hver av arbeidspakke 5, 6 og 7 når PR-ene deres er slått sammen.

## Arbeidspakke 8 - Kartlegging av offentlige legemiddeldatakilder

**Status:** [x] Ferdig 23.09.2026. FEST (M30-filen fra DMP) er eneste kilde foreløpig; HAPI og DMP FHIR krever nøkkel og gir ikke noe vi trenger ennå. Se `docs/legemiddeldata.md`.

Undersøk faktiske svar og dokumentasjon fra HAPI (FEST) og DMP FHIR, og skriv et kort dokument i repoet, `docs/legemiddeldata.md`, som beskriver:

- [x] hvilke data vi faktisk kan hente, målt mot listen i del 23
- [x] hvilken kilde som bør brukes per datatype
- [x] stabile ID-er for substans, legemiddel og pakning
- [x] relasjonene mellom dem, også for salter, metabolitter og kombinasjonspreparater
- [x] autentisering
- [x] oppdateringsmekanisme og -frekvens
- [x] lisens og kildeangivelse
- [x] kjente hull og begrensninger
- [x] hvordan virkestoffene på dagens informasjonssider finnes igjen i kildene

Ingen databasemodell lages i denne arbeidspakken.

## Arbeidspakke 9 - Seksjoner og detaljkort

**Status:** [x] Ferdig

Fagsidene bruker progressiv detaljering: seksjon → detaljkort, beskrevet i `docs/seksjoner.md`. Identiteten og Viktige data står alltid fram og er ikke seksjoner; de andre seksjonene er lukket med en kort oppsummering av innholdet, og bare én står åpen om gangen. Direktelenker: `#/stoff/<nøkkel>/<seksjon>/<kort>`. Rekkefølgen og visningen er fra `docs/ux-reimagination.md` del 8.

Del 1, komponenten:

- [x] Én generell komponent for hovedseksjon med minioppsummering og detaljkort, høyst to nivåer (del 24).
- [x] Rask, diskret animasjon som respekterer redusert bevegelse.
- [x] Tastatur, skjermleser og mobil.
- [x] Stabile adresser for seksjoner og detaljkort; direktelenker åpner riktig sted.
- [x] Søk på siden i lukket innhold, som åpner, ruller til og markerer treffet.
- [x] Lyst og mørkt tema.
- [x] Tester.

Del 2, dagens sider:

- [x] Flytt panelene som er på `main`, over i modellen, uten å endre klinisk betydning.
- [x] Minioppsummering for hver hovedseksjon.
- [x] Referansenummereringen og kort-hoppene er uendret.

## Arbeidspakke 10 - Ekstern legemiddelgrunnmur

**Status:** [x] Ferdig 23.09.2026 (PR #45): egen kopi av FEST i skjemaet `legemiddeldata`, synkronisert hver natt fra Vercel. Koblingene fra sidene ble bygget i arbeidspakke 11.

- [x] Databasemodell i Supabase for den lokale kopien, ut fra arbeidspakke 8 (del 18 og 23).
- [x] Synkroniseringsjobb, server-side og planlagt, idempotent, med nye, endrede og utgåtte produkter.
- [x] Siste gyldige data beholdes ved feil; kjøringene registreres.
- [x] Hemmeligheter bare server-side.
- [x] Eksplisitte, bekreftede koblinger fra informasjonssidene til eksterne substans-ID-er (del 23). Bygget i arbeidspakke 11.
- [x] Testdata fra faktiske svar og integrasjonstester.

Betinget, ikke en del av det planlagte løpet: lokale tillegg og skjulinger uten å mutere importerte rader, hvis det blir behov. Det har ikke vært behov for det.

## Arbeidspakke 11 - Preparater fra eksterne data

**Status:** [x] Ferdig 23.09.2026 (PR #47 og #49). Hver side kobles til virkestoffene i FEST av en administrator i redigeringsmodus; navnelikhet gir bare forslag. Sidene viser ingen preparater før koblingen er publisert.

- [x] Erstatt det manuelle preparatfeltet med de synkroniserte dataene.
- [x] Hovedseksjonen «Preparater»: `legemiddelform → preparat → styrker`, med pakninger og detaljer i detaljkort.
- [x] Minioppsummering, for eksempel «12 preparater · 3 legemiddelformer · 6 styrker».
- [x] Kildeangivelse og tidspunkt for siste synkronisering.
- [x] Preparatnavnene er med i søket på siden og i det globale søket.
- [x] Sumanalyser, salter, metabolitter og kombinasjonspreparater vises etter del 23.

## Arbeidspakke 12 - Flere legemiddeldata

**Status:** [x] Ferdig 06.10.2026. Reseptgruppe, administrasjonsvei, deling/knusing/åpning, preparatomtalen, interaksjonene og byttbarheten er bygget. Feltene som ikke er tatt inn (f.eks. refusjon), er vurdert i `docs/legemiddeldata.md`.

Ta inn de øvrige feltene i del 23 én etter én, der arbeidspakke 8 viser at kildedataene er gode nok og feltet har nytte i OUSFAR, for eksempel ATC, reseptstatus, markedsstatus, administrasjonsvei, byttbarhet, deling/knusing/åpning, lenke til preparatomtale og eventuelt interaksjoner.

- [x] Reseptgruppe, administrasjonsvei, deling/knusing/åpning og lenke til preparatomtale på preparatene.
- [x] Interaksjoner fra FEST, i egen seksjon, etter FESTs implementeringsveiledning.
- [x] Byttbarhet i klartekst: hva hver styrke kan byttes med i apotek, med FESTs merknad, bare for byttegrupper og pakninger som gjelder i dag (`docs/legemiddeldata.md`).

## Arbeidspakke 13 - Regelvisninger og simulatorer i seksjonsarkitekturen

**Status:** [x] Ferdig 07.10.2026. Alle tre regeltypene vises, prøves og redigeres på samme måte, som en hovedseksjon med detaljkort på redigeringssiden for fortolkningen (`docs/fortolkningsregler.md`, «Redigeringssiden»): reglene i seksjonen, tekstene og simulatoren som detaljkort, «Rediger reglene» i hodet, og de felles delene for historikk, hva som ikke er publisert, og konflikten når noen andre har lagret i mellomtiden (`Regelhistorikk`, `Regelfelter`). THC-syre er beskrevet i `docs/thc-syre.md`.

- [x] Fortolkning/regler for konsentrasjonsreglene (arbeidspakke 5) vises som hovedseksjon med detaljkort.
- [x] Scenarioreglene og simulatoren (arbeidspakke 6) likeså.
- [x] THC-editoren og -simulatoren (arbeidspakke 7) bygges i modellen fra starten.
- [x] Regelmotorene, valideringen og paritetstestene er uendret; klinisk output endres ikke. For THC-syre sier `thcseksjonsparitet.test.tsx` det eksplisitt: fortolkningsmodulen, seksjonen og redigeringen bruker den samme modellen og gir fasiten fra den opprinnelige modulen i hvert tilfelle, også på skjermen.

---

## Viktige arkitekturregler for hele prosjektet

1. Stoff, laboratorieanalytt og fortolkningsmodul er separate konsepter. Stoffet er fagsidens eneste identitet; analytter kobles til stoffer bare eksplisitt.
2. Kommentar og regel er separate objekter.
3. Kommentarer som kopieres til laboratoriesystemet er ren tekst.
4. Delte intervallgrenser redigeres som skillepunkter, slik at hull ikke kan oppstå.
5. Regelsett versjoneres og gjenopprettes atomisk.
6. Klinisk operativt innhold støtter utkast/publisering.
7. Referanser har stabile ID-er; synlige numre avledes per side.
8. Brukte referanser og revisjonshistorikk hard-slettes ikke.
9. Legemiddelgrunndata kommer fra autoritative offentlige kilder, synkronisert server-side til en egen lokal kopi med stabile ID-er; aldri live-oppslag fra nettleseren, aldri manuelle kopier, og aldri som revisjoner av redaksjonelt innhold. (Erstatter regelen om Felleskatalog-data, 23.09.2026.)
10. Migrering til Supabase skal ha paritetstester mot dagens fortolkningsmotor.
11. Komplekse regeltyper får spesialiserte editorer fremfor ett generelt visuelt programmeringsspråk.
12. Farmakologiske tall lagres som strukturerte data når de faktisk er strukturerte.
13. Endringer som kan påvirke klinisk output skal være eksplisitt validerte og sporbare.
14. Fagsider kobles til eksterne data med eksplisitte, bekreftede ID-koblinger, ikke med tekstnavn.
15. Lokale unntak fra eksterne data lagres for seg; importerte rader muteres ikke.
16. Fagsidene bruker én seksjonsmodell: hovedseksjon → detaljkort, høyst to nivåer, med minioppsummering. Nye visninger bygges i den, ikke som egne panelvarianter.
