# Personal: gjentakelser, felles aktiviteter og bredere årsvisning

**Plan 4.12.2026**, etter Peders bestilling og tilslutning til den samlede planen.
Arbeidsoppgave [#701](https://github.com/peohol/ousfar/issues/701).
Eies av OUSFAR Personal. Dette er produkt- og implementeringsplan, ikke
godkjenning av faktisk implementasjon eller utvidet behandling av reelle
personopplysninger. [personal.md](personal.md) er overordnet fasit; denne
planen utfyller §6–8 og [personal-design.md](personal-design.md).
Eksisterende regler som ikke uttrykkelig endres, gjelder uendret.

## 1. Mål og avgrensning

Før den videre praktiske pilotgjennomgangen:
- Gjentakende medarbeiderstatuser og felles aktiviteter, med én gjenbrukbar
  gjentakelsesmekanisme og samme dialogmønster (Google Calendar er UX-referanse).
- Felles aktiviteter for hele fagmiljøet eller en valgt målgruppe, med
  kategorier, eierskap, administrasjon, kalenderindikatorer og dashboardmoduler.
- Bredere årsvisning, uten å endre standardbredden ellers i appen.

Senere: aktiviteter i appens grupper (lokale og tverrfaglige), med samme
aktivitetsmodell og samme gjentakelsessystem, og samlet personlig oversikt.
Forbered dette fra starten, men ikke bygg eller aktiver gruppeintegrasjonen
nå. Ingen synkronisering med eksterne kalendere, møteinnkallinger,
deltakerbekreftelser, oppmøtekontroll eller nye pushvarsler er bestilt.

Skill mellom **medarbeiderstatus** (én person per dato, betydning for
tilgjengelighet/vaktfordeling) og **felles aktivitet** (ett organisatorisk
fellesskap og en målgruppe, ingen automatisk endring av medarbeiderstatus,
bemanning eller vaktbelastning). Flere aktiviteter kan finnes samme dag,
og en medarbeider kan ha både status og aktiviteter.

## 2. Gjentakelser

### 2.1 Brukerflate

Legg til «Gjenta» i status- og aktivitetseditoren. Bruk et felles
dialogmønster:
- Hver N. dag, uke, måned eller år, N som positivt heltall.
- Ukentlig: én eller flere valgbare ukedager (mandag–søndag).
- Månedlig: samme dato eller samme ukedag i måneden (f.eks. andre tirsdag
  eller siste fredag).
- Slutter: aldri, til og med valgt dato, eller etter N forekomster.
- Vis en kort, dynamisk oppsummering på norsk, og gjerne de første datoene
  før lagring, særlig når regelen ikke følger den valgte startdatoen.
  Ugyldig/tom regel skal ikke kunne lagres.

Ved endring og sletting av en forekomst i en serie: «Bare denne»,
«Denne og alle fremtidige» eller «Hele serien». Bruk samme dialog i dag-,
uke-, måneds- og årsvisning og i administrasjonen. Valgene er begrenset
av eksisterende rettigheter og historikkregler. Ved valg av hele serien
må det fremgå hvilket omfang brukeren faktisk kan endre; ikke endre
tidligere datoer ved å omgå sperren i §8.4 i personal.md. Angre/gjør om
skal være nye validerte kommandoer, ikke gjenoppretting av gammel tilstand.

### 2.2 Lagring, datoer og unntak

Lagre en avgrenset regel med start, intervall, mønster, sluttvilkår og
stabil serieidentitet, og bare nødvendige forekomstunntak og
historikk. En serie uten sluttdato skal ikke generere ubegrenset mange
databaseoppføringer. Én forekomst kan slettes eller overstyres uten at
resten endres; «denne og alle fremtidige» deler serien ved forekomsten,
med bevaring av relevante unntak og tidligere innhold. Endringer
bevarer stabil identitet der det er nødvendig for samtidighet og
revisjon; ikke dupliser en forekomst ved serieoppdeling.

Anbefalt teknisk standard: dato- og gjentakelsessemantikk kompatibel
med vanlige kalenderregler (RFC 5545 der egnet), ikke krav om full
RRULE-støtte/import. Kalenderen bruker lokal dato, mandagsstart og lokal
klokketid også ved sommertid. En måned uten valgt dato (f.eks. 31.)
eller et år uten 29. februar hoppes over; ingen lydløs flytting.
Sluttdato er inklusiv, antall teller genererte forekomster før enkeltunntak.
Angi om en flerdagersaktivitet gjentas med samme varighet. Avklar
grenseverdier og visning før implementeringen av motoren; bruk én
uavhengig datofasit for server og klient.

Effektive forekomster hentes bare for nødvendig, avgrenset tidsrom
(visningen, fordelingsperioden og nødvendig historikk). Velg virtuell
ekspansjon eller begrenset materialisering slik at én autoritativ
serverberegning alltid gir samme resultat i kalenderen, statistikken,
vaktfordelingen og andre leseflater. Dagens enkeltoppføringer skal
fortsette å fungere uten endret betydning. Historikk skal ikke
rekonstrueres fra dagens endrede regel eller eier.

### 2.3 Medarbeiderstatuser

I første omgang kan ordinære, ikke-bemannede statuser gjentas, innenfor
rettighetene for hver status. Ikke tilby gjentakelse av Vakt 1, Vakt 2,
Referent eller andre bemannede oppgaver; disse håndteres i den eksisterende
vaktplanen. Gjentakelser må følge de samme arbeidsdags-, medlemskaps-,
kvalifikasjons-, status- og fritaksreglene som enkeltoppføringer. Helg/
helligdag behandles etter fagmiljøets arbeidskalender og statusens
gyldighetsregler, ikke etter en universell antakelse om arbeidsdager.

- Høyst én effektiv status per medarbeider og dag, uansett klokkeslett
  og om registreringen er enkeltstående, gjentakende eller et unntak.
- En ny serie eller serieendring overskriver aldri eksisterende
  oppføringer eller publisert vakt lydløst. Vis samlede konflikter
  med datoer brukeren har lov til å se, og tilby eksplisitt å utelate
  disse datoene (varige unntak); ellers avvis. Valider på serveren
  atomisk mot gjeldende tilstand. For ubegrensede serier: kontroller
  den relevante avgrensede horisonten og ha en eksplisitt, sikker
  mekanisme for nye konflikter når senere datoer eller regler blir
  aktuelle. En forekomst som ikke kan registreres, kan ikke skjule
  en publisert vakt eller annen eksisterende status. Synliggjør
  relevante konflikter før bruk i planleggingen; ikke skap tvetydige
  eller doble effektive statuser.
- Status på en dag med kladdevakt følger §8.7 i personal.md:
  medarbeiderstatus går foran kladd, konflikt/foreldelse håndteres
  uten å røpe kladden for medarbeideren. Publisering og tilbaketrekking
  må validere mot oppdatert grunnlag, også gjentakelser.
- Administrativt vaktfritak kan ikke kopieres eller spres via serier.
  Gjentakelse av «Borte» gir ikke administrativt fritak; eksisterende
  fritak, historikk, og begrensede lesemodeller vernes også ved sletting,
  flytting, angre og serieunntak. Ferie og Opplæring har den vedtatte
  betydningen i §6.2, når statusen ellers er gyldig.
- En medarbeider kan bare endre egne tillatte statuser fra i dag;
  planleggernes og administratorenes eksisterende myndighet står.
  En tidligere forekomst skal ikke endres utilsiktet når en fremtidig
  serie redigeres. Samtidige endringer av celle, regel eller unntak
  avvises ved versjonskonflikt. Sanntid bruker eksisterende mekanisme
  uten person- eller aktivitetsinnhold.

**Uavhengig fasit:** to like kvalifiserte, like vektede medarbeidere A
og B, begge aktive, med én Vakt 1 per arbeidsdag. I en uke med fem
arbeidsdager registrerer A Forskning hver onsdag; begge har forventet
2,5 vakter, A kan ikke tildeles onsdag. Hvis A i stedet har Ferie
onsdag, forventes A 2 og B 3. Publiserte vakter består uansett ny
serie; ingen skjult endring av §6.1–6.2.

## 3. Felles aktivitetsmodell

### 3.1 Innhold og tilhørighet

En aktivitet hører til nøyaktig ett organisatorisk fellesskap: et
fagmiljø nå, et fagmiljø **eller en gruppe** senere. Bruk et entydig,
typet omfang med gyldig referanse; ingen uavgrenset global aktivitet.
Modellen skal ikke forutsette at gruppen har et fagmiljø. Aktiviteter
kan ikke flyttes på tvers av tilgangsomfang ved vanlig redigering.

Felt: kort tittel, kategori, dato (eventuelt start-/sluttdato), valgfritt
klokkeslett/heldag, valgfri beskrivelse, gjentakelsesregel og unntak,
målgruppe, opprettet av, gjeldende eier og nødvendig endringshistorikk.
Gjenbruk gjentakelsesmotoren og felles aktivitetseditor. Klokkeslett
og varighet valideres; en felles aktivitet er ikke en medarbeiderstatus.

Standardkategorier:
| Kategori | Ikonets betydning | Dashboard |
| --- | --- | --- |
| Møter | Personer/møte | Dagens møter |
| Sosialt | Kaffe/sosialt samvær | Dagens sosiale aktiviteter |
| Påminnelser | Bjelle | Dagens påminnelser |
| Informasjon | Info | Dagens informasjon |

Bruk appens eksisterende ikonbibliotek. Kategorier er data og kan
konfigureres per fagmiljø (senere også gruppe), med stabile
identiteter; ikke en hardkodet ny komponent for hver kategori.
Det er ikke nødvendig å bygge et omfattende kategoriredigeringssystem
før piloten. Eksisterende aktiviteter må fortsatt vises dersom
en kategori går ut av bruk.

### 3.2 Målgrupper

I editoren velges ett av tre alternativer:
- Alle aktive medlemmer i aktivitetens fellesskap (standard).
- Én eller flere valgte stillinger i fagmiljøet.
- Én eller flere konkrete medarbeidere som tilhører fellesskapet.

Stillingsbasert målgruppe er dynamisk og bruker stillingens gyldighet
på forekomstdatoen i det aktuelle fagmiljøet; en LIS som blir overlege
får fremtidige overlegemøter fra stillingsendringens gyldighetsdato,
ikke med tilbakevirkende kraft. Personvalg er faste identiteter, ikke
en kopi av navn eller stilling. Tom målgruppe avvises; ingen
brukere utenfor aktivitetens omfang kan velges. Aktivt medlemskap
kreves alltid ved lesing, også historisk. Tidligere medlemmer
mister straks tilgang; målgruppen gir aldri tilgang alene.
Nye medlemmer omfattes av «alle» og relevante stillinger når de er
berettiget. Ikke bygg et eget deltakerregister eller avled oppmøte.

Målgruppeendring kan gjelde én forekomst, fremtiden eller hele serien
innenfor lovlig historikkomfang. Den endrer ikke eierskap.
Kalender og dashboard viser kun aktiviteter som angår innlogget
bruker. Dette gjelder også eier og admin hvis de ikke tilhører
målgruppen. Serveren returnerer bare autoriserte forekomster, også
til direkte lenker og API-er, inkludert antall, indikatorer,
beskrivelser og annen metadata; klientfiltrering alene er ikke nok.
Eier/admin har særskilt adgang til administrasjonsflaten, se §3.3–4.

### 3.3 Eierskap og rettigheter

Alle aktive medlemmer med tilgang til funksjonen kan opprette felles
aktiviteter, også for en målgruppe de selv ikke er med i. Eier og
opprinnelig oppretter er forskjellige begreper. Eier kan redigere
og slette det hen eier; andre kan ikke redigere eller slette, med
unntak av administrator i aktivitetens fellesskap.

| Handling | Medlem | Eier | Lokal fagmiljøadmin |
| --- | --- | --- | --- |
| Opprette aktivitet | Ja | Ja | Ja |
| Personlig kalender/dashboard | Bare egen målgruppe | Bare egen målgruppe | Bare egen målgruppe |
| Administrere aktivitet | Nei | Egne | Alle i eget fagmiljø |
| Overføre eierskap | Nei | Nei | Ja |

Vaktplanansvarlig uten lokal adminmyndighet får ingen særrettigheter.
Global systemarkitektrolle gir ikke i seg selv innsyn. Bruk
eksisterende lokal myndighet og aktivt medlemskap uten globalt unntak.
Eieren må være aktivt medlem for å redigere; ny eier må være gyldig
aktivt medlem i samme fellesskap. Ikke krev at eieren tilhører målgruppen.

Admin kan overføre ansvar fra valgt dato/forekomst, normalt i dag
eller fremover. For en serie deles eierskapet ved datoen slik at
tidligere hendelser beholder tidligere eier, mens ny eier overtar
fremtidige forekomster og relevante fremtidige unntak. Opprinnelig
oppretter og tidligere eiere står i historikken så lenge
oppbevarings-/slettereglene tillater det. Ingen eierskapsoverføring
gjennom ordinær redigering eller endring av målgruppe. Overføringen
er atomisk og logget, og må ikke gi ny eier redigeringsrett til
tidligere eiersegmenter. For en enkeltaktivitet kan eieren overføres
innenfor tilsvarende regler. Når en eier slutter, består aktiviteten;
admin kan overta/tildele fremtidig ansvar. Ved kontosletting fjernes
identifiserende opplysninger etter godkjent sletteregime, og
aktiviteten kan administreres av lokal admin uten å ha en aktiv
person som eier. Avklar detaljene i §6 før reell bruk.

## 4. Brukerflater

### 4.1 Kalender

Aktiviteter har en separat visning, ikke en medarbeiderrad.
- Dag: egen seksjon for aktivitetene, med ikon, tittel, klokkeslett/
  heldag, og åpning av hele beskrivelsen.
- Uke og måned: egen aktivitetsrad/-flate; titler/ikoner når plassen
  tillater det, ellers kompakt antall/indikator.
- År: en egen indikatorrad ved datoene, med antall synlige
  aktiviteter. Hover, tastaturfokus eller trykk viser listen
  med ikon, tittel, klokkeslett og kort beskrivelse; åpne full
  aktivitet ved behov. Indikatoren skal ikke påvirke medarbeiderradenes
  statuslogikk eller skape ekstra rulletrinn.

Opprett aktivitet direkte fra valgt dato, og fra aktivitetsoversikten.
Rediger i samme dialog. Gjentakelsessymbolet kan vise at en
status/aktivitet inngår i en serie. Følg appens tilgjengelighets-,
tastatur-, mobil-, tema- og useBevart-regler. Ingen ny funksjon
skal avhenge av hover alene. Bevar enkel direkte statusredigering.

### 4.2 Mine aktiviteter og Administrer aktiviteter

En egen fane «Aktiviteter» under Kalender kan inneholde to
adskilte visninger:
- **Mine aktiviteter:** kommende og valgbare tidligere aktiviteter
  som angår meg, uavhengig av hvem som opprettet dem. Sorter etter
  dato/klokkeslett, vis kategori og tilhørighet, og tilby passende
  kategori-/datofilter.
- **Administrer aktiviteter:** egne aktiviteter og serier, også
  utenfor egen målgruppe; lokal admin kan administrere alle i eget
  fagmiljø og overføre eierskap. Vis serie, målgruppe og eier tydelig,
  og bruk avgrenset henting fremfor uendelig forekomstliste.

Personlig visning er ikke en administrativ liste. Ikke slå på
utvidet administrasjonsinnsyn i kalender eller dashboard bare fordi
brukeren er admin. I senere gruppeetappe samles Mine aktiviteter
på tvers av fagmiljøene og gruppene brukeren har tilgang til; den
enkelte gruppes administrasjon skjer i gruppens UI.

### 4.3 Dashboard

Bruk det eksisterende modulrammeverket. Tilby «Dagens aktiviteter»
og valgfrie kategorimoduler («Dagens møter» osv.), basert på én
felles komponent og de samme serverfiltrerte dataene. Vis kategoriikon,
tittel, klokkeslett/heldag og åpning av detaljer. Håndter tom liste
etter appens etablerte dashboardmønster. Ingen telling eller modul
for uautoriserte aktiviteter.

Forbered markering og gruppering etter **tilhørighet** (fagmiljø eller
gruppe), kategori eller ingen gruppering (kronologisk). Når grupper
og flere fagmiljøer kobles til, skal bruker kunne se opprinnelsen
til hver aktivitet; en tverrfaglig gruppe har ikke nødvendigvis
ett fagmiljø. Ikke dupliser aktiviteter som kommer fra samme
omfang via flere tilgangsveier. Dashboardets moduler kan konfigureres
uavhengig av personalkalenderens valgte dato.

### 4.4 Bredere årsvisning

Bare selve helårskalenderen skal som standard bruke mesteparten av
tilgjengelig visningsbredde, med liten sidemarg innenfor appens
innholdsareal. Verktøylinjer og øvrig innhold beholder standard
maksbredde; dag/uke/måned og andre sider beholder dagens layout.
Ingen egen fullskjermmodus eller ny global standardbredde. Bevar
horisontal rulling inne i kalenderen, fastlåste medarbeidernavn,
navigasjon, mobiltilpasning og eksisterende kalenderfunksjoner.
Ingen utilsiktet horisontal rulling av hele siden. Tilpass
årsvisningens aktivitetsrad til samme dato-/kolonnestruktur.

## 5. Senere gruppeintegrasjon (ikke før pilot)

Gjenbruk aktivitetsmodell, editor, seriehåndtering, målgrupper,
eierskap, kategorier, lesemodell og revisjon. Bare omfang, medlemskap
og myndighet varierer. [fagmiljoer.md](fagmiljoer.md) definerer lokale
og tverrfaglige grupper og aktivt gruppemedlemskap. Rollen
`ansvarlig` er gruppeadmin; `moderator` får ikke redigeringsrett over
andres aktiviteter bare av den rollen. Et aktivt gruppemedlem kan
opprette og redigere egne aktiviteter, gruppeansvarlig kan i tillegg
redigere/slette andres og overføre eierskap innenfor samme gruppe.
Administrasjon skjer via gruppens UI; gruppemedlemskap gir aldri
innsyn i fagmiljøets personaldata. Lokal fagmiljøadmin uten
gruppemyndighet får ikke administrere gruppens aktiviteter.
Gjenbruk medlemskapskontrollene, men ikke arve globale
systemarkitektunntak fra gruppechatten; aktivitetsinnsyn krever
aktivt gruppemedlemskap. Ingen tilgang for inviterte, avsluttede
medlemmer eller arkiverte grupper i personlig aktivitetsvisning.

Målgrupper avgrenses til gruppen. Alle og konkrete gruppemedlemmer
kan gjenbruke reglene i §3.2. For stillingsbaserte målgrupper i
tverrfaglige grupper må den entydige betydningen av stilling
(fagmiljøkontekst ved flere medlemskap) avklares i gruppeetappen
uten å eksponere andre fagmiljøers stillingsdata; ikke anta ett
felles fagmiljø. Dette er et åpent detaljvalg, ikke et krav om
å bygge ekstra stillingsinfrastruktur nå.

Gruppeaktiviteter skal kunne leses i Mine aktiviteter, kalenderens
personlige aktivitetsflate og dashboard med kildeetikett, uansett
hvilket fagmiljø brukeren arbeider i. Dette skal aldri gi innsyn i
andre fagmiljøers medarbeiderstatus. Fagmiljøets kalender og
vaktfordeling beholder lokal avgrensning. Forbered en felles
aggregert, serverfiltrert lesemodell med stabil forekomstidentitet.
Avklar særskilt aktivering, personvern og administrativ overlevering
før gruppeetappen. Ikke utvid gjeldende Personal-bryter slik at
gruppefunksjonen omgår skjermingen i piloten.

## 6. Personvern, pilot og tekniske grenser

- Gjeldende §3 og §8.4 i personal.md, pasientopplysningsforbud,
  rolleavgrensning og syntetiske testdata gjelder fullt ut. Ingen
  pasientopplysninger, fraværsgrunn, helseopplysninger eller sensitiv
  fritekst i titler, beskrivelser, merknader, logger eller eksport.
  Bruk eksisterende stille avvisning av fødselsnummerlignende
  innhold og relevante tekstkontroller på serveren; fastsett
  hensiktsmessige lengdegrenser. Frie tekstfelt må ikke presenteres
  som en kanal for kliniske opplysninger.
- Nytt behandlingsomfang (aktivitetsinnhold, målgrupper, eier,
  serie/unntak og endringshistorikk) beskrives i personal-pilot.md
  og avklares med ansvarlig virksomhet før reell bruk; eksisterende
  ja til trinn A omfatter ikke automatisk dette. Avklar retention,
  sletting, kontosletting, historiske eiere, formål og innsyn.
  Ta utgangspunkt i eksisterende 24 måneder for registreringer og
  12 måneder for logger, men ikke behandle dette som et nytt vedtak
  for aktiviteter. Unntak og serieoppdeling må følge godkjent
  oppbevaring også ved uendelige serier, uten å gjenskape slettede
  historiske forekomster. Ingen nye pushvarsler er bestilt.
- #690: trinn A er allerede aktivert (PR #693); trinn B er ikke
  godkjent. Videre praktisk pilotgjennomgang utsettes til
  leveransen er ferdig og akseptert i Sandkasse. Bevar eksisterende
  skjerming og data; denne planen endrer ikke brytere eller
  godkjenninger. Nye funksjoner må være skjermet i produksjon
  inntil relevant godkjenning foreligger, også serverfunksjoner,
  dashboardmoduler, sanntid, direkte lenker og endringslogg.
  Bruk eksisterende funksjonsbrytere/godkjenninger der de dekker
  dette; avgrens ny funksjonalitet separat om nødvendig.
  Trinn A- og B-reglene, inkludert forbud mot å registrere kollegers
  fravær eller administrative fritak i trinn A, står.
- Bruk eksisterende servergrense for Personal, aktive medlemskap,
  katalogvakter, transaksjoner, revisjonskontroll, tilgangstester og
  avgrenset henting. Ny aktivitetstabell kan ikke bli direkte
  tilgjengelig for nettleseren uten tilsvarende myndighetskontroll.
  Ingen endring av fortolkningens atferd eller tilgjengelighet.
- Bevar K-DAT-6 (helårsvisning for 30 medarbeidere på under ett
  sekund i produksjonslik database). Mål med representative
  gjentakende statuser, aktivitetsserier og unntak; ikke skann
  ubundet historikk eller gjør ett databasekall per forekomst.
- Selvstendige endringer i appens felles layout, dashboardrammeverk
  eller gruppeinfrastruktur hører til Dev. Opprett Issue med
  eksplisitte avhengigheter dersom behovet faktisk oppstår;
  aktivitetsfunksjonen og dens egne flater eies av Personal.

## 7. Leveranser og parallelle arbeidstråder

Før parallelle løp: avtal domenekontrakt for datoer, regel/unntak,
serieidentitet, omfang, eier og målgruppe, API-form, konflikter og
historikk (avtalt i §9). Før vedtatte regler og avklarte detaljvalg inn i
styrings-/designdokumenter når løsningen bygges. Avklar nye valg
som kan få vesentlig personvernkonsekvens med Peder, ikke på
grunnlag av teknisk gjennomførbarhet alene.

| Tråd | Leveranse | Avhengighet |
| --- | --- | --- |
| A1 | Ren felles gjentakelsesmotor, datofasit, gjenbrukbar dialog | Felles kontrakt |
| A2 | Medarbeiderstatuser, serieunntak, konflikt/angre, server- og vaktfordelingsintegrasjon | A1 |
| B1 | Generell aktivitetsmodell, kategorier, eier, målgrupper, servertilgang | Felles kontrakt; koordinert med A1 |
| B2 | Aktivitetseditor og seriesemantikk, overføring av eierskap | A1, B1 |
| B3 | Administrasjonsflate og rolle-/eierskapsforløp | B1, B2 |
| B4 | Personlig aktivitetsliste, kalenderens fire visninger, dashboard | B1, A1, koordiner med B2 |
| C | Lokal breddeendring i årsvisningen | Ingen; koordiner med B4 i felles kalenderfiler |
| D | Samlet regresjon, uavhengig kontroll, produktaksept i Sandkasse og oppdatert pilotavklaring | A1–C |

A1, B1 og C kan utvikles parallelt; B2–B4 kan deles ytterligere
så snart kontraktene står. Én eier per fil/overlappende
endringsområde, koordiner migrasjoner, oppdater mot gjeldende main
før kontroll. Bruk Issues med ansvar:personal og riktig assignee,
og PR-er etter prosjektansvar.md. #701 lukkes først når denne
leveransen er fullført. Eventuelle senere gruppeleveranser får egne
Issues når de bestilles: F (gruppens UI og tilgang), G (samlet
oversikt og dashboard på tvers); F/G er ikke pilotavhengigheter.

## 8. Akseptkriterier (tillegg til eksisterende akseptmatrise)

Disse stabile ID-ene skal inngå i implementeringens testmatrise;
de står her samlet med planen. Ingen tidligere akseptkriterier
svekkes. Alle forløp prøves med syntetiske ansatte og grupper.

| ID | Fasit / krav |
| --- | --- |
| A-GJT-01 | Opprett ukentlig serie onsdag og fredag; hver annen uke; én regel per dag/uke/måned/år; inklusiv sluttdato, antallsgrense og ingen sluttdato. Kontroller konkrete datoer mot uavhengig fasit. |
| A-GJT-02 | Månedlig 31., andre tirsdag, siste fredag, skuddår, sommertid, årsskifte, tomme/ugyldige regler. Samme datoresultat overalt, begrenset ekspansjon. |
| A-GJT-03 | Endre/slett én forekomst, denne og fremtidige, hele serien; unntak, historikk, oppdeling, samtidighet, angre/gjør om. Ingen dobbel forekomst eller utilsiktet historikkendring. |
| A-GJT-04 | Gjenta Forskning; publisert vakt består og konflikt kan utelates. Konflikt med enkeltstatus, annen serie, endrede arbeidsdager eller fremtidig medlemskap gir ikke dobbeltregistrering eller overskriving. |
| A-GJT-05 | Vaktfordelingsfasiten i §2.3, ferie/fritak, kladdkonflikt, foreldet forslag, publisering og tilbaketrekking; gjentakelse kan ikke gi eller avsløre administrativt fritak. |
| A-GJT-06 | Kollegers egne fremtidige statuser, negative tester på andres, historikk, bemannede statuser, skjermet fritak og fremtidig serieoperasjon. |
| A-AKT-01 | Opprett heldagsaktivitet, aktivitet med tid og gjentakende aktivitet; flere samme dag; kategori, beskrivelse, visning og redigering. Ingen virkning på status/vaktfordeling. |
| A-AKT-02 | Alle, utvalgte stillinger, utvalgte personer; daterte stillingsendringer; ny/avsluttet medlemskap, ugyldig/ tom målgruppe. Negative tester for direkte API, detalj, telling, sanntid og dashboard på tvers av målgrupper og fagmiljø. |
| A-AKT-03 | Eier utenfor målgruppen kan administrere egne aktiviteter, men ser dem ikke i personlig kalender. Annen medarbeider og ren vaktplanansvarlig kan ikke redigere; lokal admin kan. Ingen globalt systemarkitektunntak. |
| A-AKT-04 | Admin overfører fremtidig serie fra A til B; tidligere forekomster har A som eier, B kan bare redigere det B nå eier, unntak bevares, oppretter og revisjon bevares innenfor slettereglene. Avvis ugyldig eier, ikke-admin, annet fagmiljø og samtidig endring. Avsluttet eier hindrer ikke lokal admin i å overføre. |
| A-AKT-05 | Fire kalendervisninger, aktivitetsrad/antall, hover/trykk/tastatur, full beskrivelse, Mine aktiviteter og Administrer aktiviteter; bare autoriserte forekomster og ingen dubletter. |
| A-AKT-06 | Samle- og kategorimoduler viser riktige dagsaktiviteter og tilhørighet; tom liste, skjerming, fagmiljøbytte og medlemskapstap. Ingen nye varsler eller eksponering utenfor målgruppe. |
| A-AKT-07 | Forbudt fritekst, kontosletting og utløpt oppbevaring; historisk serieutvidelse gjenskaper ikke slettede data. Vis kun myndighetsriktig revisjonsinformasjon. |
| A-AKT-08 | Senere F/G: gruppeansvarlig kan administrere, moderator kan ikke uten eierskap; tverrfaglig medlemskap gir bare gruppedata; utmeldt/invitert/arkivert uten tilgang; ingen globalt innsyn. Aggregert oversikt korrekt og uten dubletter. Ikke pilotkrav, men modellens omfang må kunne støtte det. |
| A-AKT-09 | K-DAT-6 med realistiske gjentakelser og 30 syntetiske medarbeidere; regresjon på øvrige personalflater, tilgangsskjerming og fortolkningen. |
| A-UX-ÅR-01 | Årskalenderen utnytter visningsbredden, øvrige verktøylinjer og sider beholder standardbredden; fastlåste navn, aktivitetsrad og horisontal rulling virker på mobil og bred desktop. |

D inkluderer positive og negative serietester, server/klient-fasit,
samtidighet mot ekte testdatabase, nettleserforløp i lokalt testmiljø
og praktisk produktaksept i Sandkasse. Teknisk PR-godkjenning,
produktaksept og godkjenning for reelle opplysninger er separate.

## 9. Felles kontrakt for implementeringen

Avtalt 4.12.2026 før de parallelle løpene i §7, innenfor §1–6. Den binder
grensesnittene mellom løpene; detaljer innenfor ett løp avgjøres der og
føres inn her når de påvirker et annet løp. En endring i kontrakten gjøres i
dette dokumentet i samme PR som endrer grensesnittet.

### 9.1 Skjerming

- To nye funksjoner i `public.funksjoner`, uten godkjenning:
  `personal-gjentakelser` (gjentakende medarbeiderstatuser) og
  `personal-aktiviteter` (felles aktiviteter, deres kalenderflater og
  dashboardmoduler). Hver av dem forutsetter funksjonen `personal` i
  samme fagmiljø. Serveren krever begge (`personal.krev_tilgang` og
  `intern.krev_funksjon('<funksjon>', fagmiljø)`, ellers `P0002`), og
  appen viser dem bare med `harFunksjon` for begge.
- Migrasjonen i A1 fører inn funksjonene og setter dem på `utprøving` i
  Sandkasse. Uten en godkjenning for fagmiljøet nekter databasen
  `utprøving` og `på` i OUS Klinisk farmakologi (#598, K-SKJ-10), så
  pilotens trinn A får ingen av de nye funksjonene før en egen
  godkjenningsmigrasjon etter avklaringen i §6 og Peders ja. Brytere og
  godkjenningen for `personal` endres ikke.
- To funksjoner, så gjentakelsene, som ikke utvider hvilke opplysninger
  som behandles, kan tas i bruk uten aktivitetene.
- Endringsloggføringene har `bareSystemarkitekter: true`.

### 9.2 Gjentakelsesregelen (A1)

Én regel for statuser og aktiviteter, lagret som JSON sammen med
startdatoen (egen kolonne, ikke i regelen):

```ts
type Gjentakelse = {
  frekvens: 'dag' | 'uke' | 'maned' | 'ar'
  intervall: number                  // 1–99
  ukedager?: number[]                // uke: 1 = mandag … 7 = søndag, minst én, stigende uten dubletter
  manedsvalg?: 'dato' | 'ukedag'     // maned: samme dato som starten, eller samme ukedag i måneden
  siste?: boolean                    // maned + ukedag: den siste slike ukedagen i måneden
  slutt:
    | { type: 'aldri' }
    | { type: 'dato'; dato: string } // inklusiv, ikke før starten
    | { type: 'antall'; antall: number } // 1–730 genererte forekomster
}
```

- Forekomstene er datoene fra og med startdatoen som følger regelen.
  Startdatoen er bare en forekomst når den følger regelen (ukentlig onsdag
  og fredag med start mandag gir første forekomst onsdag).
- `uke`: uker regnes fra mandagen i startens uke (mandagstart);
  intervall 2 er annenhver uke fra den uken.
- `maned` med `dato`: startens dag i måneden; måneder uten den dagen
  hoppes over. Med `ukedag`: startens ukedag og nummer i måneden (1.–4.),
  eller med `siste: true` den siste slike ukedagen, som kan velges når
  starten er den siste i måneden. En start på den femte ukedagen i
  måneden gir bare `siste`.
- `ar`: samme dato; 29. februar hoppes over i år som ikke er skuddår.
- `dag`: hver N. dag fra starten.
- `antall` teller genererte forekomster før unntak. Alle datoer ligger i
  2000–2099, og en regel uten forekomster er ugyldig.
- Datoene er rene kalenderdatoer i fagmiljøets tidssone; klokkeslett
  (minutter fra midnatt, som i kalenderen) gjentas uendret, også over
  sommertid.
- En flerdagersaktivitet gjentas med samme antall dager; starten følger
  regelen.

Implementert to steder med én fasit:

| Hvor | Grensesnitt |
| --- | --- |
| `supabase/functions/_delt/personal/gjentakelse.ts` | `gjentakelsesfeil(start, regel)` (norsk melding eller `null`), `forekomster(start, regel, fra, til)`, `forsteForekomster(start, regel, n)`, `beskrivGjentakelse(start, regel)` (kort norsk oppsummering) |
| `personal.gjentakelsesfeil(start date, regel jsonb)` (tekst eller `null`) og `personal.gjentakelse_datoer(start date, regel jsonb, fra date, til date)` (`setof date`, stigende) | Serverens autoritative beregning; `fra`–`til` høyst 400 dager; ugyldig regel eller tidsrom gir `22023` med meldingen |

Fasiten (`src/__tests__/personal/gjentakelsesfasit.ts`) har konkrete
datoer og kjøres mot begge (A-GJT-01/02). Dialogen «Gjenta» og valget
«Bare denne / Denne og alle fremtidige / Hele serien» er felles
komponenter i `src/personal/gjentakelse/`, brukt av både statuser og
aktiviteter.

### 9.3 Serier, unntak og omfang av en endring

- En serie har én stabil identitet og én revisjon som øker med hver
  committet endring, uansett hvilken rekkefølge samtidige transaksjoner
  committes i (for statusseriene antallet revisjoner, §9.4), og innholdet
  som en
  ordnet liste av **deler** uten overlapp: fra og med, eventuelt til og
  med, ankeret regelen telles fra (takten og antallet) og regelen, med
  innholdet. En forekomst identifiseres av `(serie, dato)`, også etter
  at serien har fått nye deler.
- **Bare denne:** et unntak for forekomsten (`slettet` eller `endret`).
  **Denne og alle fremtidige:** delen som gjelder datoen, slutter dagen
  før, og serien får det nye innholdet derfra. Med den samme regelen
  beholder hver del fra datoen sin regel og sitt anker, så takten,
  antallet som er igjen, og unntakene står; en ny regel telles fra
  datoen og slår de senere delene sammen. **Hele serien:** det samme fra
  den første forekomsten serien har fra i dag. En stoppdato fra før står.
- **Ingen serieendring rører en dato før i dag** i fagmiljøets tidssone:
  delene og forekomstene før står som historikk, også ved «Hele serien»,
  og dialogen sier det. En enkelt tidligere forekomst endres bare etter
  reglene som gjelder for en enkeltoppføring.
- Hver kommando sender hele den ønskede listen og serierevisjonen
  klienten så (`PT409` ellers); serveren beholder delene før i dag
  uansett hva som sendes, avgjør resten på nytt og svarer med serien og
  den nye revisjonen. Hver ny revisjon, også fra en enkelt forekomst
  endret i kalenderen, en utvidelse eller et avsluttet medlemskap, får en
  rad i revisjonssporet med hendelsen, listen og hvem som endret, og
  ringer dørklokken. Angre og gjør om er nye kommandoer med den forrige
  eller neste listen og det forrige eller neste settet av unntak fra i
  dag (dato og art; serveren tar grunnen og raden fra revisjonssporet,
  aldri fra klienten, og gir unntaket tilbake slik det var: en rad det
  peker på, løsrives igjen og står, og en dato som var hoppet over,
  vurderes ikke på nytt), mot revisjonen kommandoen ga; de står i kalenderens angreliste og
  i meldingen med «Angre». En dato som er blitt opptatt i mellomtiden,
  velges bort, og brukeren får beskjed. En del som bare fortsetter det
  serien har, prøves ikke på nytt mot dagens oppsett; bare nye deler gjør
  det.
- Aktivitetene (B) følger det samme for omfanget; i tillegg gjelder
  eieren per del: «Denne og alle fremtidige», «Hele serien» og en
  overføring stopper ved det første senere segmentet den innloggede ikke
  kan administrere (det og de etter står), en ny regel avvises over et
  bytte av eier (`22023`), sletting fra en dato sletter de senere
  segmentene frem til den grensen, og overføring fra en dato gir dem den
  nye eieren. Omfang, eierskap, sletting og rydding regnes
  etter den faktiske datoen til en flyttet forekomst; en avholdt flyttet
  forekomst blir hos den gamle eieren. «Denne og alle fremtidige» gjelder
  fra datoen den åpnede forekomsten faktisk har, også når den er flyttet,
  og «Hele serien» fra i dag; klienten sender den opprinnelige datoen også
  for «Hele serien». Med samme gjentakelse og dato endres bare feltene
  brukeren endret, også i flyttede forekomster og i rader som står for seg
  selv i omfanget; har delen ingen forekomst fra datoen, avvises en ny
  gjentakelse (`22023`). Domenet gir de lovlige omfangene
  (`tillatteOmfang(gjentas, dato, iDag)` i `_delt/personal/aktiviteter.ts`):
  ingen før i dag, alle tre for en serie og bare «Hele» for en enkelt
  aktivitet.

### 9.4 Gjentakende statuser (A2)

- **Begrenset materialisering:** forekomstene skrives som vanlige rader i
  `personal.oppforinger` med `serie` (ny kolonne, tom for
  enkeltoppføringer), fra og med i dag til og med i dag + 366 dager.
  Alle eksisterende leseflater, invarianter, kladdregler, fordelingen,
  vaktbelastningen, påminnelsene og dørklokken virker dermed uendret
  (§2.2: én autoritativ beregning).
- **Tabellene:** `personal.statusserier` (medarbeider,
  `materialisert_til`, `siste` dato serien kan gi, `kilde`, hvem som laget
  og endret), `personal.statusseriedeler` (delene i §9.3),
  `personal.statusserieunntak` (dato og art: `utelatt` valgt bort ved
  lagring, `slettet`, `endret` løsrevet fra serien med raden, `hoppet_over`
  opptatt eller ugyldig da datoen kom innenfor horisonten) og
  `personal.statusseriehistorikk` (revisjonssporet, med hendelsen og et
  bilde av unntakene etter revisjonen). Seriens revisjon er antallet
  revisjoner den har hatt: radene i sporet pluss dem ryddingen har fjernet
  (`statusserier.ryddet`). Ingen
  rettigheter for nettleseren; kommandoene er
  `personal_lagre_statusserie(fagmiljo, medarbeider, deler, kilde,
  utelat)`, `personal_endre_statusserie(fagmiljo, serie,
  forventet_revisjon, deler, kilde, utelat, unntak)`,
  `personal_gjenopprett_serieforekomst(fagmiljo, serie, dato, revisjon)`
  og `personal_statusserier(fagmiljo)`.
- **Låserekkefølgen:** oppsettet, alle seriene som berøres (etter id),
  datoene stigende og så radene, også ved utvidelsen, dekningen og et
  avsluttet medlemskap. Kalenderkommandoene låser aldri serieraden, så en
  celleendring og en serieendring kan ikke vente på hverandre i ring;
  revisjonen kontrolleres når datoene er låst. Den timevise utvidelsen tar
  ett fagmiljø om gangen med kort ventetid på låsene og hopper over et
  fagmiljø som er opptatt, til neste gang; låsene den har fått, holdes til
  jobben er ferdig, men den venter aldri lenger enn den korte ventetiden.
- **Ingen opptak av det som står der:** en serie overtar aldri en
  eksisterende registrering, heller ikke med samme status, med mindre den
  er seriens egen: **kilden**, cellen brukeren startet fra, med revisjonen
  brukeren så (`PT409` ellers) og det samme innholdet, som serien husker
  så angre og gjør om ikke trenger å nevne den, eller en rad serien selv
  løsrev og får tilbake ved angre og gjør om.
- **Hver forekomst endres som en vanlig celle** (§6.2 og §8.4 i
  personal.md), så det synlige resultatet aldri avhenger av et skjult
  vaktfritak: den som stemmer, står (raden, revisjonen og fritaket); den
  samme statusen med ny tid eller merknad endres der den står og beholder
  fritaket; en annen status eller en dato serien ikke lenger har, fjerner
  forekomsten, også med fritak. En låst forekomst og kilden løsrives og
  står (`endret`), og det gjør også en forekomst serien ikke lenger kan
  endre etter dagens oppsett: en status som nå fordeles (en vakt),
  kollegaens egne sperrer, eller en ny tid eller merknad som bryter
  reglene. Grunnen står i unntaket. Serien gir aldri lås eller fritak, og
  ingen svar nevner fritaket.
- **«Bare denne» i kalenderen:** en forekomst som slettes eller endres i
  en celle, utenfor en seriekommando, blir et unntak og gir serien ny
  revisjon; den kommer ikke tilbake ved senere kommandoer eller
  utvidelser. En registrering knyttes aldri til en serie av seg selv:
  angre av «Bare denne» gir cellen innholdet tilbake og knytter den så
  uttrykkelig til serien igjen (`personal_gjenopprett_serieforekomst`,
  med revisjonen cellen fikk); lykkes det ikke, står den som vanlig
  registrering.
- **Dekningen:** `personal.utvid_statusserier()` flytter horisonten frem
  hver time (pg_cron i Supabase, kalt direkte i testene) og ved hver
  seriekommando, bare der `personal` og `personal-gjentakelser` ikke er
  `av`, og bare for aktive medlemskap. Fordelingen spør
  `personal_seriedekning(fagmiljo)` (vaktplanleggerne), som utvider først
  og svarer med den laveste datoen seriene faktisk står til
  (`null` uten serier som pågår, eller når funksjonen er av). Grunnlaget
  for forslaget har den samme dekningen og tar den med i avtrykket; et
  forslag som går forbi den, avvises med en forklaring, og en endring av
  dekningen før lagringen gjør forslaget foreldet. Dagens dato + 366 er altså
  bare den planlagte horisonten; serverberegningen bygger på den faktiske
  dekningen. Der gjentakelser ikke er aktivert (piloten), er kalenderen
  og fordelingen som før, uten noen ny begrensning. En manuell vakt lenger
  frem er lov; når en serie senere når den datoen, blir den
  `hoppet_over` og vises ved serien.
- **Sanntid:** hver ny serierevisjon ringer dørklokken med slaget
  `serier` (uten måned og uten innhold, bare for dem som har
  `personal-gjentakelser`), også når ingen celle er endret, så listen og
  kalenderen hentes på nytt.
- **Ingenting nullstilles uten at brukeren ber om det:** en serieendring
  med den samme regelen beholder fasen, det gjenstående antallet og
  unntakene (§9.3). Eksisterende rettigheter, vaktfritak (§6.2 i
  personal.md) og revisjonskontroll gjelder uendret for serieoperasjoner,
  angre og gjør om.
- **Konflikter:** lagringen svarer `22023` med alle datoene brukeren kan
  se og årsaken, til de er valgt bort (`utelat`); klienten viser hele
  listen og sender alle som er valgt bort så langt. Alt lagres i én
  transaksjon. Kladden røpes ikke: en status på en dag med kladdevakt
  følger §8.7.
- Bare statuser uten bemanningsbehov (`personal.kan_gjentas`, det samme
  som `kanGjentas` i domenet). Kollegaen lager og endrer serier bare for
  seg selv og etter `personal.egen_sperre`, og ser bare sine egne;
  planleggerne alle, fra i dag. Uten funksjonen ser ingen `serie` på
  registreringene.
- **Medlemskapet og oppbevaringen:** en ny serie eller nye datoer krever
  at medarbeideren er med i planleggingen fremover. Et avsluttet
  medlemskap avslutter seriene samme dag (delene etter fjernes, `siste`
  settes), og en ny innmelding gjenopptar dem ikke. En serie som er ferdig, står ikke i
  listen og utvides ikke. `personal.rydd_statusserier(grense)` fjerner
  deler, unntak og revisjonsspor som sluttet før grensen, også i bildene
  av unntakene som står igjen, for den samme oppbevaringstiden som
  registreringene når den er vedtatt; seriens revisjon endres ikke av
  ryddingen.
- **Brukerflaten:** «Gjenta …», «Endre gjentakelsen» (status, klokkeslett,
  merknad og regel) og «Stopp» i statusboblen, og listen «Gjentakelser» i
  kalenderens filterlinje med regelen, den neste datoen og unntakene, og
  «Endre» og «Stopp» for hele serien.

### 9.5 Aktivitetsmodellen (B1)

- Tabellene ligger i skjemaet `personal` uten rettigheter for nettleseren;
  alt går gjennom `public.personal_*`-funksjoner med porten i §9.1 og
  katalogvaktene (`funksjonskontroller.ts`, tilgangskatalogen,
  ressurskatalogen, tilgangsmatrisen).
- **Omfang:** `omfang_type` (`fagmiljo` nå, `gruppe` senere) med
  `fagmiljo_id` eller `gruppe_id`, nøyaktig én satt. Kommandoene godtar
  bare `fagmiljo` til gruppeetappen. Omfanget kan ikke endres.
- **Serie** (`personal.aktivitetsserier`): omfang, kategori, tittel
  (1–80 tegn), beskrivelse (høyst 2000), startdato, antall dager (1–31),
  tidsrom eller heldag, regel (tom for en enkelt aktivitet), målgruppe,
  `eier` og `opprettet_av` (kontoer) og `rot`. Roten har én varig
  revisjon for alle segmentene i `personal.aktivitetsrotter(rot,
  revisjon)` (1 etter opprettelsen): hver kommando låser rotraden først
  og så radene, revisjonen stiger ved hver kommando og står også når alle
  radene er borte (opprett, angre og gjør om gir 3, og et kall med 1 gir
  `PT409`), og `PT409` gjelder enhver endring i roten siden klienten så.
  Seriene har ingen egen revisjon. Unntak per `(serie, opprinnelig dato)`:
  `slettet`, `endret` med overstyrte felt, eller `utlost`, en brukt
  identitet (forekomsten står for seg selv eller er ryddet bort) som aldri
  regnes ut igjen, følger med gjennom delinger og nye gjentakelser og ikke
  kan gjenopprettes (`22023`). `personal.krev_rotinvariant` kjører før
  hver loggføring: ingen segmenter overlapper, og en identitet som står
  for seg selv, regnes ikke også ut (`23514`). Tekstene kontrolleres som merknadene (fødselsnummerlignende
  innhold avvises).
- **Målgruppe** (JSON): `{ "type": "alle" }`,
  `{ "type": "stillinger", "stillinger": [<stilling-ID>] }` eller
  `{ "type": "personer", "personer": [<medarbeider-ID>] }`. Stillingen
  vurderes per forekomstdato med stillingshistorikken som fordelingen
  bruker. «Meg» er `personal.meg`, så «Vis som» virker. Tom målgruppe og
  personer utenfor omfanget avvises.
- **Rettigheter** (`personal.kan`): `createActivity` for alle rollene,
  `manageActivities` (alle i fagmiljøet) og `transferActivity` for
  `localAdmin`. Eieren administrerer egne serier så lenge hen er aktivt
  medlem. Ingen systemarkitektvei.
- **Eierskap under «Vis som»** (§10.1): i et testmiljø husker en rad som
  lages «som» en syntetisk medarbeider, den medarbeideren (`eier_som`),
  og eierskapet sammenlignes som en eieridentitet (`personal.eierident`):
  kontoen alene, eller kontoen sammen med medarbeideren. Den innloggede
  har kontoens identitet, eller kontoens «som» medarbeideren «Vis som»
  viser (`personal.aktivitetsident`). Den samme kontoen «som» en annen
  medarbeider, uten medarbeider eller med en annen konto, er altså ikke
  eieren; rollen fra «Vis som» gjelder som før, så en lokal administrator
  med rollen kollega får ingen særrett. Utenfor et testmiljø er
  identiteten kontoen. Eierskapet overføres til en konto, og medarbeideren
  glemmes når kontoen bytter (`personal.glem_eier_som`). Svarene gir
  `eier` `{ id, som?, navn }`, med medarbeiderens navn. Prøvd i
  `src/__tests__/personal/aktivitetstilgang.test.ts` og
  `src/__tests__/qa/personalaktivitettilgang.ts`.
- **Eierskap:** en overføring fra en dato deler serien der (som «Denne og
  alle fremtidige») med ny eier på den nye raden, i én logget
  transaksjon. Ved kontosletting nulles eieren, kontoen anonymiseres også
  i loggen (aktøren og før- og etterbildene), og lokal administrator
  forvalter serien.
- **Editoren og målgruppevalget** (§10.3): en ny aktivitet er heldag;
  sluttdatoen lagres som antall dager, så den følger startdatoen og et
  valgt tidsrom over flere dager står. Stillingene som kan velges, er
  fagmiljøets: dem medarbeiderne som er med fremover har, og dem det
  gjeldende regelsettet har en rollevekt for, også uten innehavere nå
  (`malgruppegrunnlag` i `Malgruppevalg.tsx`, bare fra
  `personal_grunnlag`). Personene er medarbeiderne som er med fremover,
  gruppert etter stillingen. En valgt stilling eller person som ikke lenger
  kan velges, står med merknad til den velges bort, og et bytte mellom
  «Alle», stillinger og personer husker valgene i hver. Lesevisningen
  (`Aktivitetsdetalj.tsx`) har samme bolker uten kontroller, og bare det
  lesesvaret gir. En passert forekomst (§9.3) åpnes i den samme
  lesevisningen med en merknad om historikk, også for eieren og den lokale
  administratoren (fra kalenderen og fra «Administrer», der knappen da heter
  «Vis»), aldri som et deaktivert skjema. Prøvd i `src/__tests__/personal/aktivitetsredigering.test.tsx`
  og `src/__tests__/qa/personalaktivitetseditornettleser.ts`.
- **Lesing:** `public.personal_aktiviteter(fagmiljø, fra, til)` gir bare
  forekomstene som angår «meg» (kalender, Mine aktiviteter, dashboard);
  `public.personal_aktivitetsserier(fagmiljø, fra, til)` gir
  administrasjonen egne serier, eller alle for `localAdmin`, med
  målgruppe og eier. Høyst 400 dager per kall, ett kall per tidsrom.
  En forekomst har `id` = `<rot>:<opprinnelig dato>`, dato og sluttdato,
  tidsrom, tittel, beskrivelse, kategori, om den gjentas, og
  `omfang` `{ type, id, navn }` som kildeetikett.
- **Kommandoene** svarer `{serier, logg}`: seriene i roten filtrert etter
  myndigheten over hvert segment, der hver toppsegmentrad har `grense`
  (den første senere datoen den innloggede ikke kan administrere, eller
  `null`) og `opprinnelig`, og loggføringen kommandoen ga.
- **Endringslogg** (`personal.aktivitetslogg`): uforanderlige rader med
  hvem, når, handling, før og etter; leses av eieren og lokal
  administrator, og en som ikke administrerer hele roten, ser bare
  føringene der egne segmenter endret seg. Angre og gjør om er
  `public.personal_angre_aktivitet(fagmiljo, logg)`: den setter tilbake
  bare radene føringen rørte, til tilstanden før eller etter den. Hver
  rad må stå som føringen etterlot den (`PT409` ellers), og den innloggede
  må ha myndighet over hver (`42501`). Flere steg kan angres etter
  hverandre. Bryter resultatet invarianten for roten, gir det `PT409`;
  `22023` når endringen gjaldt en dato før i dag, og `P0002` for en ukjent
  føring.
- **Kategorier** er rader per omfang med stabile nøkler (`mote`,
  `sosialt`, `paaminnelse`, `informasjon`), navn, ikon fra appens
  ikonregister, rekkefølge og `aktiv`.
- **Sanntid:** en ny `slag` i `public.personal_klokker` uten måned og uten
  innhold, bare for dem som har `personal-aktiviteter`.

### 9.6 Eierskap til filene

| Løp | Eier |
| --- | --- |
| A (A1, A2) | `_delt/personal/gjentakelse.ts`, `src/personal/gjentakelse/`, statusboblens «Gjenta», migrasjonene for gjentakelse og statusserier |
| B (B1–B4) | `_delt/personal/aktiviteter.ts`, `src/personal/aktiviteter/`, fanen `aktiviteter` (`KALENDERFANER` og `faner.tsx`), dashboardmodulene, aktivitetsraden som egen komponent satt inn i de fire visningene, aktivitetsmigrasjonene |
| C | Bredden i `Helarsvisning.tsx`, `Kalenderramme.tsx` og CSS-en for årsvisningen |

Felles filer (`Kalender.tsx`, visningene, `faner.tsx`, katalogvaktene)
endres med minst mulig inngrep, og den som kommer sist, oppdaterer mot
main. Migrasjonene får stigende tidsstempel i den rekkefølgen de leveres,
så en senere leveranse aldri får en migrasjon som sorteres før en som alt
er rullet ut: #703 leverer A1 (`20261204100000_personal_gjentakelse` og
`20261204100500_personal_gjentakelse_utproving`) og A2
(`20261204140000_personal_statusserier`) samlet, og B1 kommer etter med et
tidsstempel senere enn A2 (`20261204160000_personal_aktiviteter`). En
leveranse som slås sammen etter en annen, flytter sine migrasjoner etter
den andres før sammenslåingen. A2 erstatter `for_oppforing`,
`klokke_oppforinger`, `oppforing_json`, `avslutt_medarbeider`,
`ring_fritak_ved_slutt` og `forslagsgrunnlag`, og legger slaget `serier`
(uten måned, bare for dem som har `personal-gjentakelser`) til i
`public.personal_klokker`; en senere migrasjon som endrer en av dem, eller
slagene og lesereglene for dørklokken, bygger på A2s utgave og tar med
`serier`.

### 9.7 Forberedt for grupper, ikke bygd

Forberedt: typet omfang, målgruppe og eierskap som identiteter i
omfanget, kategorier per omfang, kildeetikett og stabil forekomst-ID i
lesingen, og rettigheter avledet fra omfanget i én funksjon. Ikke bygd:
ingen gruppeomfang i kommandoene, ingen gruppebryter, ingen lesing på
tvers av fagmiljøer eller grupper og ingen endring i gruppenes UI.
