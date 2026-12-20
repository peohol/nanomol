# Personal: gjentakelser, felles aktiviteter og bredere tidslinje

**Gjeldende spesifikasjon** for gjentakende statuser, felles aktiviteter og
den bredere årsvisningen, som nå er tidslinjen (#894). Bestilt 4.12.2026 (#701) og bygd samme dag;
utvidet med vanlig redigering av gjentakende statuser (§11, #752) og med
flytting, synlighet og status fra aktiviteter (§12, #828). I ordinær bruk i
OUS Klinisk farmakologi siden 7.12.2026 (trinn B,
[personal-pilot.md](personal-pilot.md) §2.4). Eies av Nanomol Personal.
[personal.md](personal.md) er overordnet fasit; dette dokumentet utfyller
§6–8 der og [personal-design.md](personal-design.md). Eksisterende regler
som ikke uttrykkelig endres her, gjelder uendret.

## 1. Mål og avgrensning

Omfanget:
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
(Enveis abonnement på egne vakter, statuser og aktiviteter i eksterne
kalenderapper ble bestilt senere, 15.12.2026: [personal-kalenderabonnement.md](personal-kalenderabonnement.md).)

Skill mellom **medarbeiderstatus** (én person per dato, betydning for
tilgjengelighet/vaktfordeling) og **felles aktivitet** (ett organisatorisk
fellesskap og en målgruppe, ingen automatisk endring av medarbeiderstatus,
bemanning eller vaktbelastning, med mindre den er satt til å gi en status, §12). Flere aktiviteter kan finnes samme dag,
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
- «Også på fridager» (#1159): uten krysset hopper gjentakelsen over
  fagmiljøets fridager (§9.2). Krysset står på fra starten når datoen det
  gjentas fra, selv ville blitt hoppet over, og vises ikke for «hver dag».
- Vis en kort, dynamisk oppsummering på norsk, og gjerne de første datoene
  før lagring, særlig når regelen ikke følger den valgte startdatoen.
  Ugyldig/tom regel skal ikke kunne lagres.

Ved endring og sletting av en forekomst i en serie: «Bare denne dagen»,
«Denne og alle fremtidige» eller «Hele gjentakelsen». Bruk samme dialog i dag-,
uke, måned og tidslinjen og i administrasjonen. Valgene er begrenset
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
gyldighetsregler, ikke etter en universell antakelse om arbeidsdager: en
gjentakelse hopper over fridagene som standard (§9.2, «Fridagene», Peders
vedtak 20.12.2026 i #1115 spm. 12), med valget «Også på fridager».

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
og varighet valideres; en felles aktivitet er ikke en medarbeiderstatus,
men den kan gi dem den gjelder en (§12).

Standardkategorier:
| Kategori | Ikonets betydning | Dashboard |
| --- | --- | --- |
| Møter | Kaffekopp | Dagens møter |
| Sosialt | Hjerte | Dagens sosiale aktiviteter |
| Påminnelser | Bjelle | Dagens påminnelser |
| Informasjon | Info | Dagens informasjon |

Bruk appens eksisterende ikonbibliotek. Kategorier er data og kan
konfigureres per fagmiljø (senere også gruppe), med stabile
identiteter; ikke en hardkodet ny komponent for hver kategori.
Det er ikke nødvendig å bygge et omfattende kategoriredigeringssystem
i første versjon. Eksisterende aktiviteter må fortsatt vises dersom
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
bruker, og dem som er gjort synlige for alle (§12.2). Dette gjelder også
eier og admin hvis de ikke tilhører målgruppen. Serveren returnerer bare autoriserte forekomster, også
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
- **Gjentakende og enkeltstående** (#750, #793): begge visningene har
  to egne knapper, «Gjentakende» og «Enkeltstående», som viser og
  skjuler de to slagene hver for seg: trykket inn med et åpent øye når
  de vises, og et øye med strek når de er skjult (`Visknapp`, som Helg
  i kalenderen). Begge er på som standard, valget gjelder hele fanen
  og bevares over en oppdatering. Bare visning i klienten: serveren
  returnerer det samme.
- **Periodene i Mine** (#793): én uke (standard), fire uker fra uka
  eller resten av året (inneværende år fra i dag, andre år hele) på
  appens trinnbryter, med Forrige, Neste, «I dag» og tastene som i
  kalenderen (Alt + ←/→, T, og U, 4 og Å for visningen). Aktivitetene
  vises likt i alle tre: under dagen sin, med tiden og et klokkeikon
  til venstre for kortet (start og slutt under hverandre, eller «Hele
  dagen», «Fra 09:00», «Til 15:00»). En aktivitet over flere dager står
  hver dag, som i kalenderen. Ukene står for seg når perioden er
  lengre enn én uke. Mens en ny periode hentes, står den forrige nedtonet
  med venteindikatoren over (`Ventedekke`, #1019).
- **Historikk og slettede aktiviteter** (#957, §15): hver aktivitet i
  Administrer har «Historikk», og nederst står «Vis slettede
  aktiviteter», lukket til den åpnes. Den som kan endre en aktivitet,
  åpner også historikken fra hodet i aktivitetsvinduet.

Personlig visning er ikke en administrativ liste. Ikke slå på
utvidet administrasjonsinnsyn i kalender eller dashboard bare fordi
brukeren er admin. I senere gruppeetappe samles Mine aktiviteter
på tvers av fagmiljøene og gruppene brukeren har tilgang til; den
enkelte gruppes administrasjon skjer i gruppens UI.

### 4.3 Dashboard

Bruk det eksisterende modulrammeverket. Tilby valgfrie
kategorimoduler («Dagens møter» osv.), basert på én felles komponent
og de samme serverfiltrerte dataene. Aktivitetene som gjelder meg denne
uka, står i «Ukens aktiviteter» sammen med egne vakter og statuser
(#1007, docs/personal.md §8.8), som erstattet «Dagens aktiviteter»;
en status fra en aktivitet står der bare som aktiviteten (§12). Vis kategoriikon,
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

### 4.4 Bredere årsvisning (nå tidslinjen)

Årsvisningen er erstattet av tidslinjen (#894, personal-design.md §4), som
har den samme bredden. Bare selve helårskalenderen skal som standard bruke mesteparten av
tilgjengelig visningsbredde, med liten sidemarg innenfor appens
innholdsareal. Verktøylinjer og øvrig innhold beholder standard
maksbredde; dag/uke/måned og andre sider beholder dagens layout.
Ingen egen fullskjermmodus eller ny global standardbredde. Bevar
horisontal rulling inne i kalenderen, fastlåste medarbeidernavn,
navigasjon, mobiltilpasning og eksisterende kalenderfunksjoner.
Ingen utilsiktet horisontal rulling av hele siden. Tilpass
årsvisningens aktivitetsrad til samme dato-/kolonnestruktur.

## 5. Senere gruppeintegrasjon (ikke bygd)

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
gruppefunksjonen omgår skjermingen per fagmiljø.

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
  **Avklart 4.12.2026:** ledelsens grønne lys og Peders vedtak for trinn A,
  med 24 og 12 måneder vedtatt også for gjentakelsene og aktivitetene
  ([personal-pilot.md](personal-pilot.md) §1.11).
- Funksjonene `personal-gjentakelser` og `personal-aktiviteter` er slått
  på i OUS Klinisk farmakologi sammen med kalenderen (trinn A 4.12.2026,
  trinn B 7.12.2026, #690). Nye funksjoner skjermes i produksjon til
  relevant godkjenning foreligger, også serverfunksjoner,
  dashboardmoduler, sanntid, direkte lenker og endringslogg. Bruk
  eksisterende funksjonsbrytere og godkjenninger der de dekker dette, og
  avgrens ny funksjonalitet separat om nødvendig.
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

## 7. Leveranser

Bygd i løpene A1/A2 (gjentakelser og gjentakende statuser, PR #703), B1–B4
(felles aktiviteter, PR #705) og C (bredere årsvisning, PR #704), deretter i
forbedringsrunden i §10 (PR #708–#716), §11 (#752) og §12 (#828).
Arbeidsfordelingen mellom løpene er bevart i
[§7 slik den var avtalt](https://github.com/peohol/nanomol/blob/8f49cdeb650140991174e4180b854eac0e95479a/docs/personal-aktiviteter.md#7-leveranser-og-parallelle-arbeidstråder).
Senere gruppeleveranser (§5) får egne Issues når de bestilles: F (gruppens
UI og tilgang) og G (samlet oversikt og dashboard på tvers).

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

Kravene prøves med positive og negative serietester, server- og
klientfasit, samtidighet mot ekte testdatabase og nettleserforløp i det
lokale testmiljøet. Teknisk PR-godkjenning, produktaksept og godkjenning
for reelle opplysninger er separate beslutninger.

## 9. Felles kontrakt for implementeringen

Avtalt 4.12.2026 innenfor §1–6, og gjeldende beskrivelse av
grensesnittene mellom domenet, databasen og klienten. En endring i
kontrakten gjøres i dette dokumentet i samme PR som endrer grensesnittet.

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
  godkjenningen for `personal` endres ikke. **4.12.2026:** avklaringen er
  gjort og Peders vedtak gitt; `*_personal_pilot_aktiviteter.sql` fører inn
  godkjenningene for OUS Klinisk farmakologi og setter begge på `utprøving`
  ([personal-pilot.md](personal-pilot.md) §1.11). **7.12.2026:** trinn B;
  `*_personal_pilot_trinn_b.sql` (PR #768) satte begge på `på` sammen med
  kalenderen ([personal-pilot.md](personal-pilot.md) §2.4).
- To funksjoner, så gjentakelsene, som ikke utvider hvilke opplysninger
  som behandles, kan tas i bruk uten aktivitetene.
- Under utprøvingen hadde endringsloggføringene `bareSystemarkitekter: true`.
  Etter trinn B (7.12.2026) er nye føringer vanlige
  ([personal.md](personal.md) §8.3).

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
  fridager?: true                    // «Også på fridager» (#1159); mangler ellers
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
- **Fridagene (#1159).** Regelen gir de samme datoene med og uten
  `fridager`; om en dato hoppes over, avgjøres der forekomstene skrives og
  leses, med arbeidskalenderen som gjelder for datoen. Uten `fridager`
  hoppes en helligdag alltid over, og en helgedag eller annen dag
  fagmiljøet ikke arbeider, når regelen ikke selv peker på ukedagen (`uke`
  gjør det, og `maned` med `ukedag`). «Hver dag» (`dag` med intervall 1)
  hopper aldri over noe: hver dag betyr hver dag, som en periode. En dato
  som hoppes over, teller med i `antall` og flyttes ikke. Eksempler:
  «Hjemmekontor hver fredag» står ikke 1. juledag, «Morgenmøte hver
  hverdag» ikke 17. mai, «annenhver dag» ikke i helgen, mens «hver uke på
  lørdag» står hver lørdag som ikke er helligdag.

Implementert to steder med én fasit:

| Hvor | Grensesnitt |
| --- | --- |
| `supabase/functions/_delt/personal/gjentakelse.ts` | `gjentakelsesfeil(start, regel)` (norsk melding eller `null`), `forekomster(start, regel, fra, til)`, `forsteForekomster(start, regel, n, utelat?)`, `beskrivGjentakelse(start, regel)` (kort norsk oppsummering), `hopperOver(regel, dagslag)` (fridagene; `hopperOverFridag` i `rules.ts` slår opp dagen) |
| `personal.gjentakelsesfeil(start date, regel jsonb)` (tekst eller `null`), `personal.gjentakelse_datoer(start date, regel jsonb, fra date, til date)` (`setof date`, stigende) og `personal.hoppes_over(regler jsonb, regel jsonb, dato date)` | Serverens autoritative beregning; `fra`–`til` høyst 400 dager; ugyldig regel eller tidsrom gir `22023` med meldingen |

Fasiten (`src/__tests__/personal/gjentakelsesfasit.ts`) har konkrete
datoer og kjøres mot begge (A-GJT-01/02). Dialogen «Gjenta» og valget
«Bare denne dagen / Denne og alle fremtidige / Hele gjentakelsen» er felles
komponenter i `src/personal/gjentakelse/`, brukt av både statuser og
aktiviteter. Ordene er kalenderens egne (Peder 20.12.2026, #1160): dialogen
heter «Endre gjentakelse», «Slette gjentakelse» eller «Flytte gjentakelse»,
og valgene het før «Bare denne» og «Hele serien» under overskriften
«… gjentakende oppføring». De tre valgene og rekkefølgen er uendret.

### 9.3 Serier, unntak og omfang av en endring

- En serie har én stabil identitet og én revisjon som øker med hver
  committet endring, uansett hvilken rekkefølge samtidige transaksjoner
  committes i (for statusseriene antallet revisjoner, §9.4), og innholdet
  som en
  ordnet liste av **deler** uten overlapp: fra og med, eventuelt til og
  med, ankeret regelen telles fra (takten og antallet) og regelen, med
  innholdet. En forekomst identifiseres av `(serie, dato)`, også etter
  at serien har fått nye deler.
- **Bare denne dagen:** et unntak for forekomsten (`slettet` eller `endret`).
  **Denne og alle fremtidige:** delen som gjelder datoen, slutter dagen
  før, og serien får det nye innholdet derfra. Uten en regel (bare
  status, klokkeslett eller merknad) beholder hver del fra datoen sin
  regel og sitt anker, så takten, antallet som er igjen, unntakene og en
  stoppdato står. En regel valgt i «Gjenta»-feltet slår de senere delene
  sammen og slutter der regelen selv slutter (#752: den erstatter en
  stoppdato fra før, så en serie som er avsluttet, kan forlenges, også med
  den samme regelen som før); den samme regelen beholder ankeret, en ny
  telles fra datoen. **Hele gjentakelsen:** det samme fra den første
  forekomsten serien har fra i dag. Fra en forekomst endres bare feltene
  brukeren endret (`Serieendring`: status, klokkeslett, merknad), i hver
  del for seg, så en endret merknad alene ikke rører statusen, klokkeslettet,
  takten eller antallet.
- **Ingen serieendring rører en dato før i dag** i fagmiljøets tidssone:
  delene og forekomstene før står som historikk, også ved «Hele gjentakelsen»,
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
  eieren per del: «Denne og alle fremtidige», «Hele gjentakelsen» og en
  overføring stopper ved det første senere segmentet den innloggede ikke
  kan administrere (det og de etter står), en ny regel avvises over et
  bytte av eier (`22023`), sletting fra en dato sletter de senere
  segmentene frem til den grensen, og overføring fra en dato gir dem den
  nye eieren. Omfang, eierskap, sletting og rydding regnes
  etter den faktiske datoen til en flyttet forekomst; en avholdt flyttet
  forekomst blir hos den gamle eieren. «Denne og alle fremtidige» gjelder
  fra datoen den åpnede forekomsten faktisk har, også når den er flyttet,
  og «Hele gjentakelsen» fra i dag; klienten sender den opprinnelige datoen også
  for «Hele gjentakelsen». Med samme gjentakelse og dato endres bare feltene
  brukeren endret, også i flyttede forekomster og i rader som står for seg
  selv i omfanget; har delen ingen forekomst fra datoen, avvises en ny
  gjentakelse (`22023`). Aktivitetene har ikke grensen ved i dag; de kan
  endres og slettes også på en tidligere dato (§13). Domenet gir de lovlige
  omfangene (`tillatteOmfang(gjentas, dato, iDag)` i
  `_delt/personal/aktiviteter.ts`): bare «Hele» for en enkelt aktivitet,
  alle tre for en forekomst i en serie fra i dag, og «Bare denne dagen» og
  «Denne og alle fremtidige» for en tidligere.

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
  opptatt eller ugyldig da datoen kom innenfor horisonten, eller en fridag
  gjentakelsen hopper over, §9.2, med grunnen «Dagen er en fridag.») og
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
- **Den første forekomsten (#752, revidert 7.12.2026):** når en status gjøres
  gjentakende, blir registreringen en vanlig første forekomst. En
  uttrykkelig endring eller sletting av «Denne og alle fremtidige» eller
  «Hele gjentakelsen» gjelder den på lik linje med de andre, innenfor de samme
  rettighetene, historikksperrene og låsene (en låst forekomst løsrives og
  står, og ingenting før i dag endres). «Hele gjentakelsen» sletter alle
  forekomstene fra den første datoen fra i dag, også den første når den
  ligger der; «Denne og alle fremtidige» lar de tidligere stå. Angre av
  opprettelsen er noe annet: den sender `kilde` `{dato, frigi: true}`, og
  forekomsten på den datoen gis tilbake som den vanlige enkeltstatusen den
  var (også etter at en sletting av serien er angret), og gjør om tar den
  igjen. Serier som fantes før, får den samme behandlingen så lenge den
  første forekomsten fortsatt er knyttet til serien; en registrering som
  alt er løsrevet, tas ikke inn igjen, og migrasjonen
  (`20261207160000_personal_forste_forekomst.sql`) endrer bare funksjonene,
  ingen registreringer.
- **Hver forekomst endres som en vanlig celle** (§6.2 og §8.4 i
  personal.md), så det synlige resultatet aldri avhenger av et skjult
  vaktfritak: den som stemmer, står (raden, revisjonen og fritaket); den
  samme statusen med ny tid eller merknad endres der den står og beholder
  fritaket; en annen status eller en dato serien ikke lenger har, fjerner
  forekomsten, også med fritak. En låst forekomst løsrives og
  står (`endret`), og det gjør også en forekomst serien ikke lenger kan
  endre etter dagens oppsett: en status som nå fordeles (en vakt),
  kollegaens egne sperrer, eller en ny tid eller merknad som bryter
  reglene. Grunnen står i unntaket. Serien gir aldri lås eller fritak, og
  ingen svar nevner fritaket.
- **«Bare denne dagen» i kalenderen:** en forekomst som slettes eller endres i
  en celle, utenfor en seriekommando, blir et unntak og gir serien ny
  revisjon; den kommer ikke tilbake ved senere kommandoer eller
  utvidelser. En registrering knyttes aldri til en serie av seg selv:
  angre av «Bare denne dagen» gir cellen innholdet tilbake og knytter den så
  uttrykkelig til serien igjen (`personal_gjenopprett_serieforekomst`,
  med revisjonen cellen fikk), også når dagen har andre statuser ved
  siden av (#1107); lykkes det ikke, står den som vanlig registrering, og
  brukeren får beskjed om det. Det samme gjør ferieflyten når den gir en
  registrering tilbake med innholdet forekomsten hadde (omgjøring til
  «Ikke vurdert», gjenoppretting fra en sak;
  `personal.knytt_til_gjentakelser`, docs/personal.md §6.6, #1145).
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
  listen og utvides ikke. `personal.rydd_statusserier(grense,
  logg_grense)` fjerner deler og unntak som sluttet før grensen (24
  måneder), også i bildene av unntakene som står igjen, og revisjonssporet
  før logggrensen (12 måneder, personal-pilot.md §1.11); seriens revisjon
  endres ikke av ryddingen.
- **Brukerflaten (#752):** en forekomst endres og slettes i statusboblen
  som andre statuser, med det samme omfangsvalget, se §11. Regelen står i
  et kompakt «Gjenta»-felt i boblen. Listen «Gjentakelser» i kalenderens
  filterlinje er en oversikt med regelen, den neste datoen og unntakene, og
  «Åpne» viser den neste datoen som faktisk har en forekomst (ikke en
  unntatt dato) i kalenderen med boblen; uten flere datoer står ingen
  «Åpne».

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
  identiteten kontoen. Eierskapet overføres til en konto (identiteten
  kontoen alene), også fra den samme kontoen «som» en medarbeider, og
  medarbeideren glemmes i alt som overføres og når kontoen slettes
  (`personal.glem_eier_som`). En ny gjentakelse over en grense mellom to
  identiteter avvises (`22023`). Aktiviteter laget før rettingen har ingen
  medarbeider: kontoen som laget dem eier dem uten «Vis som»-medarbeider,
  og den lokale administratoren forvalter og kan overføre dem. Svarene gir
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
  «Alle», stillinger og personer husker valgene i hver. Er den innloggede
  ikke med i målgruppen (`gjelderMeg`, som `personal.angaar`, med
  stillingen hen har nå), sier valget og meldingen etter lagringen at
  aktiviteten ikke vises i kalenderen, og at den står under Aktiviteter →
  Administrer (§3.2, #826). Lesevisningen
  (`Aktivitetsdetalj.tsx`) har samme bolker uten kontroller, og bare det
  lesesvaret gir. En passert forekomst åpnes i redigeringen for eieren og
  den lokale administratoren som enhver annen (§13). Prøvd i `src/__tests__/personal/aktivitetsredigering.test.tsx`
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
  hverandre. Bryter resultatet invarianten for roten, gir det `PT409`,
  og `P0002` for en ukjent føring. Også en endring av en tidligere dato kan
  angres (§13). Historikken og gjenopprettingen av en tidligere versjon
  leser den samme loggen (§15); den som eide en del av en aktivitet da den
  ble slettet, leser fortsatt loggen for den.
- **Kategorier** er rader per omfang med stabile nøkler (`mote`,
  `sosialt`, `paaminnelse`, `informasjon`), navn, ikon fra appens
  ikonregister, rekkefølge og `aktiv`.
- **Sanntid:** en ny `slag` i `public.personal_klokker` uten måned og uten
  innhold, bare for dem som har `personal-aktiviteter`.

### 9.6 Migrasjonene

Gjentakelsene står i `20261204100000_personal_gjentakelse` og
`20261204100500_personal_gjentakelse_utproving`, de gjentakende statusene i
`20261204140000_personal_statusserier` og aktivitetene i
`20261204160000_personal_aktiviteter`. Statusseriene erstattet
`for_oppforing`, `klokke_oppforinger`, `oppforing_json`,
`avslutt_medarbeider`, `ring_fritak_ved_slutt` og `forslagsgrunnlag`, og
la slaget `serier` (uten måned, bare for dem som har
`personal-gjentakelser`) til i `public.personal_klokker`. En senere
migrasjon som endrer en av dem, eller slagene og lesereglene for
dørklokken, bygger på den siste utgaven og tar med `serier`.

### 9.7 Forberedt for grupper, ikke bygd

Forberedt: typet omfang, målgruppe og eierskap som identiteter i
omfanget, kategorier per omfang, kildeetikett og stabil forekomst-ID i
lesingen, og rettigheter avledet fra omfanget i én funksjon. Ikke bygd:
ingen gruppeomfang i kommandoene, ingen gruppebryter, ingen lesing på
tvers av fagmiljøer eller grupper og ingen endring i gruppenes UI.


## 10. Oppfølging etter første praktiske utprøving i Sandkasse

**Bestilt og godkjent 4.12.2026**, etter implementeringen i #703
(gjentakelser), #704 (årsvisning) og #705 (aktiviteter), og bygd samme
dag. Funksjonene ble godkjent i pilotgjennomgangen 7.12.2026
([personal-pilot.md](personal-pilot.md) §3.3, punkt 9–12). Tilgangs-, dato-, eierskaps- og
gjentakelsesreglene i §2–3 og §9 står. Der brukerflatekravene her
presiserer §4, gjelder denne presiseringen. Ingen endret
funksjonsaktivering, ingen godkjenning av behandling av reelle
aktivitetsopplysninger og ingen gruppeintegrasjon nå.

### 10.1 Eierskap, redigering og lesing (første prioritet)

Ved praktisk prøving opplevde Peder at kolleger i Sandkasse kunne
redigere andres aktiviteter. Dette er en observasjon, ikke en
bekreftet serverfeil. Gjeldende kildekode har et skille mellom
redigering og detaljvisning; finn årsaken ved å reprodusere
observasjonen, også ved «Vis som». Ikke anta at en vist editor
beviser at en endring kan lagres, eller at en grønn test beviser at
opplevelsen er riktig. Kontroller både effektiv bruker, lokal rolle,
serverens lesesvar og faktisk skriveadgang.

- Alle aktive medlemmer med funksjonstilgang kan opprette.
  Bare gjeldende eier og lokal admin kan endre eller slette innenfor
  sitt lovlige omfang; bare lokal admin kan overføre eierskap.
  Opprinnelig oppretter har ikke særrett etter overføring.
  Ren vaktplanansvarlig og global systemarkitekt uten lokal
  myndighet får ingen særrett. «Vis som» må ikke arve
  systemarkitektens redigeringsrettigheter i den viste konteksten.
- Klikk/trykk på en enkeltaktivitet åpner samme aktivitetsvindu
  fra alle flater: editor for den som kan redigere den konkrete
  forekomsten, ellers en ren lesevisning uten lagre-, slette- eller
  overføringskontroller. Ingen redigeringsinntrykk for en ren leser.
  Forekomster før i dag endres som andre (§13).
  «Vis mer» i en liste utvider teksten direkte uten å åpne editoren.
- Bevar skillet mellom personlig, målgruppefiltrert visning og
  administrasjon av egne/alle aktiviteter også utenfor egen
  målgruppe. Ingen utvidelse av kalenderens eller dashboardets
  personlige innsyn for admin. Ingen rettigheter avgjøres bare av UI.
- Prøv med separate syntetiske brukere (og «Vis som» som eget
  tilfelle): oppretter/eier A, vanlig kollega B i målgruppen,
  kollega utenfor målgruppen, ren vaktplanansvarlig, lokal admin,
  bruker fra annet fagmiljø og systemarkitekt uten lokal myndighet.
  Bekreft faktiske lagrings-/sletteforsøk på serveren, både enkelt
  og serie, overføring A til B og tidligere/fremtidige segmenter,
  samt direkte API/detalj/administrasjonslenke og angre/gjør om.
  Bevar negative tester for skjerming, endret medlemskap og
  samtidighet. Dersom det ikke er en serverfeil, dokumenter den
  faktiske forklaringen og rett misvisende UI dersom nødvendig.

### 10.2 Felles kategori-, liste- og detaljkomponenter

- Standardikonene er kaffekopp for Møter, hjerte for Sosialt,
  bjelle for Påminnelser og infoikon for Informasjon (i appens
  ikonregister `kaffe`, `heart`, `bell` og `info2`; `cup` er
  prøvebegeret i THC-modulen og brukes ikke her). Ingen kategorier
  deler ikon. Bruk appens
  ikonregister og de eksisterende kategorienes stabile identiteter.
  Oppdater kategoridefinisjonene også der de allerede er lagret;
  ikke nullstill aktivitetenes kategorier eller overskriv
  uvedkommende egendefinerte kategorier. Samme ikoner i editor,
  aktivitetsfanen, alle kalendervisninger, aktivitetsboblen og
  dashboardets aktivitets- og kategorimoduler.
- Bruk en felles aktivitetsrad/visningskomponent med passende
  komprimeringsnivå. Vis kategoriikon, tittel, tidspunkt/heldag,
  eventuell gjentakelsesindikator og beskrivelse der plassen
  tillater det. Bevar dato og kildeetikett der det er relevant.
  Ren tekst med naturlige linjeskift, ingen HTML fra beskrivelsen.
- I Aktiviteter-fanen (Mine aktiviteter og relevante
  administrasjonsoppføringer), dagsvisningen og dagslisten:
  beskrivelsen synlig som standard, normalt inntil fem synlige
  linjer; «Vis mer»/«Vis mindre» bare når teksten faktisk er
  avkortet. I dashboardets kompakte moduler: normalt to–tre
  linjer, med tilgang til hele beskrivelsen. En tom beskrivelse
  tar ikke plass. I tette uke-, måneds- og årsceller er ikon,
  tittel/antall og felles aktivitetsboble tilstrekkelig; hele
  beskrivelsen skal være lett tilgjengelig via dagslisten/detaljen.
- Aktiviteter-fanen: erstatt kategoriens nedtrekksmeny med
  appens trinnbryter (#793) med «Alle» og
  tilgjengelige kategorier med ikon og navn. Bruk samme
  kategorivelger som i editoren, som ikke har «Alle»-alternativet.
  Bevar eksisterende filter-, dato- og administrasjonsfunksjoner.
- Ikke gi beskrivelsen, tittelen, tellingen eller boblen innhold fra
  forekomster som ikke er autorisert for den aktuelle visningen.
  Vis ikke sensitiv fritekst; gjeldende serverkontroller står.

### 10.3 Aktivitetseditor og felles gjentakelsesdialog

Bruk Claudes `/frontend-design:frontend-design` for utformingen
av editoren og Aktiviteter-fanen. Hold deg til appens eksisterende
komponenter, farge-, typografi-, fokus- og avstandsregler; ikke
skap et parallelt designsystem. Bruk fire oversiktlige bolker med
vertikal luft og diskrete skillelinjer, ikke fire store kort:

1. **Tittel, beskrivelse, kategori:** beskrivelse (valgfritt) rett
   under tittel. Kategori på appens trinnbryter med ikon og navn
   fra katalogen; ikke nedtrekksmeny.
2. **Tidspunkt:** kompakte dato- og klokkeslettfelt med kalender-
   og klokkeikon, brede nok til hele verdien, også med nettleserens
   egne kontroller og større skrift. «Hele dagen» til høyre for
   datofeltene der plassen tillater det, avkrysset ved ny aktivitet.
   Klokkeslettfeltene skjules ved heldag. Eksisterende aktiviteter
   beholder lagret heldags-/tidsvalg ved redigering. Sluttdato
   følger startdato for en enkeltdagsaktivitet; et uttrykkelig
   valgt flerdagersintervall skal ikke utilsiktet nullstilles.
   Bevar dato-/tidsvalidering og riktig startdato fra kalenderen.
3. **Gjenta:** samme eksisterende gjentakelsesmekanisme og
   dialog for aktiviteter og medarbeiderstatuser. I «Tilpasset
   gjentakelse» skal skriftstørrelse, skrifttype, farge og
   kontroller samsvare med modalen den åpnes fra. Vis «Gjentas
   hver [N]» med toggle for dag/uke/måned/år umiddelbart til
   høyre (responsivt linjeskift ved behov). Kompakt sluttdatofelt
   som rommer datoen. Antallsfeltet etter «Etter» skal romme
   tre sifre (1–730, §9.2); intervallfeltet 1–99. Bevar valg av
   ukedager, månedsmønster, sluttvilkår og dynamisk norsk
   oppsummering, f.eks. «Gjentas annenhver tirsdag til og med
   30. juni 2027». Bevar relevante valg når dialogen åpnes på
   nytt; ikke endre regler ved rent visuelle endringer.
   Serieendringsomfang og historikkbegrensning skal være tydelig.
4. **Hvem gjelder den?:** trinnbryter mellom «Alle»,
   «Stillinger» og «Personer» (skjermleseren sier «Utvalgte
   stillinger» og «Utvalgte personer»; navnene står også på
   telefonen, ikonene viker først, #793). Vis bare
   stillinger definert i det aktuelle fagmiljøet; en gyldig
   stilling kan velges selv om den ikke har innehavere akkurat
   nå, for fremtidige/dynamiske stillingsmålgrupper.
   Personvalg grupperes etter stilling, med alfabetisk orden
   innad i gruppen og en tydelig gruppe for eventuelle personer
   uten stilling. Bruk bare gyldige personer i dette fagmiljøet
   etter gjeldende regler. Vis personpiller med navn og
   eksisterende profilbilde (initialer som reserve). Hele pillen
   er klikkbar; når valgt erstattes bildet av appens avmerkingsikon,
   og valget fremgår også for tastatur/skjermleser. Gjerne
   nøktern antallsindikator for valgte personer. Bevar krav om
   ikke-tom målgruppe og riktig identitet ved redigering. Ikke
   fjern allerede valgte gyldige identiteter lydløst ved endret
   stilling eller bytte av visningsmodus. Ikke innfør tilgang til
   andre fagmiljøers personer/stillinger; tverrfaglige gruppers
   stillingssemantikk er fortsatt utsatt (§5).

På smale skjermer kan toggle og tidsfelt brytes over flere linjer
uten avkortet tekst. Bevar semantiske radiovalg/avkryssinger,
tilgjengelige feltnavn, fokus, berøringsflater, brukbar scrolling,
lyst/mørkt tema og `useBevart`. Test også at underdialogen gir
fokus tilbake og at ulagrede data ikke går tapt.

### 10.4 Kalenderens fire visninger

**Felles:** aktivitetspiller bruker statuspillsenes høyde,
typografi, indre luft og avrunding, men beholder egen
aktivitetsbetydning. Piller er innholdsbrede opp til cellens
tilgjengelige bredde; ingen overheng, tvungen kolonneutvidelse
eller uleselige lange titler. Begrens ved behov med ellips og
full tittel i boblen/detaljen.

- Én felles aktivitetsboble på tvers av visningene: dato og
  ryddig liste med kategoriikon, tittel og tidspunkt/heldag
  for hver synlig aktivitet; eventuelt en kort beskrivelse der
  det er hensiktsmessig. Stabil, kronologisk rekkefølge etter
  eksisterende sorteringsregler. Ingen avhengighet av hover:
  tastaturfokus og berøring skal også gi tilgang til innholdet.
  Trykk/klikk på en komprimert indikator åpner full dagsliste
  med alle beskrivelser etter §10.2. Derfra kan hver aktivitet
  åpnes etter §10.1 og ny aktivitet opprettes på datoen.
- **Dag:** egen tydelig seksjon med synlig overskrift
  «Aktiviteter» under medarbeiderlisten, adskilt med luft eller
  skillelinje. Ny aktivitet i seksjonens overskrift/flate,
  også for en tidligere dag (§13). Statusfiltre
  påvirker ikke aktivitetene. Beskrivelser som i §10.2.
- **Uke:** ikon og «Aktiviteter» på samme linje i radoverskriften.
  Ved én eller to aktiviteter, vis individuelle ikon-/tittelpiller
  når plassen tillater det. Ved tre eller flere, vis én kompakt
  indikator med kategoriikon og antall for hver forekommende
  kategori, uten titler i cellen. Komprimer tidligere ved
  plassmangel. Om selv kategoriindikatoren ikke får plass,
  bruk totalantall som siste reserve, med samme fullstendige
  boble og dagsliste. Sørg for egen + for ny aktivitet også
  på dager med eksisterende aktiviteter, på lovlige datoer,
  uten krav om å åpne dagslisten. Enkeltpiller åpner den
  konkrete aktiviteten; samlet indikator åpner dagslisten.
- **Uke, feilretting:** dagens tykke turkise kontur skal være
  sammenhengende også når i dag er siste viste ukedag (fredag
  eller søndag), inkludert avrundet hjørne. Teksten på dagens
  datopille skal være lesbar også ved hover, fokus og i begge
  temaer. Rett årsaken i kalenderens eksisterende formatering.
- **Måned:** gjenbruk ukevisningens komprimeringsregel,
  boble og dagsliste med tilpasning til smalere celler.
  Opprettelse er tilgjengelig også på opptatte dager, med
  tydelig skille mellom + for aktivitet og + for status.
  Vis medarbeiderens profilbilde i statuspillen i tillegg
  til eksisterende statusikon; gjenbruk appens profilbilde
  og initialer, uten vesentlig økt pillhøyde.
- **År (nå tidslinjen, #894):** behold en særlig kompakt indikator med totalt
  aktivitetsantall (eventuelt et aktivitetsikon dersom det
  får plass); full kategoriinformasjon i samme boble og
  dagsliste. Samme pillformat og ingen overheng.
  Vis profilbilde ved siden av medarbeidernavnet i den
  fastlåste navnekolonnen, med initialer som reserve.
  Gjør sidemargene like små til venstre og høyre som dagens
  høyremarg, innenfor tilgjengelig appinnholdsareal.
  Bare årskalenderen skal bruke denne bredden; ikke endre
  verktøylinjer, andre visninger, navigasjonen eller global
  sidebredde. Bevar intern horisontal rulling og fastlåste
  navn/datoer; ingen horisontal rulling av hele siden.

Profilbilder skal bruke eksisterende, autorisert profilbildegrunnlag
og ingen nye personopplysninger, globale oppslag eller ubundne
forespørsler per celle. Ikke utvid tilgang til tidligere medlemmer
eller andre fagmiljøer. Test med syntetiske bilder/initialer.

### 10.5 Parallelle arbeidstråder

Gjennomført i fem løp (A–E). Fordelingen er bevart i
[§10.5 slik den var avtalt](https://github.com/peohol/nanomol/blob/8f49cdeb650140991174e4180b854eac0e95479a/docs/personal-aktiviteter.md#105-parallelle-arbeidstråder).

### 10.6 Supplerende akseptkriterier

De tidligere A-GJT-, A-AKT- og A-UX-ÅR-kravene i §8 gjelder.
Legg disse til i test-/produktakseptmatrisen med konkrete
positive og negative forløp og uavhengige forventninger.

| ID | Fasit / krav |
| --- | --- |
| A-AKT-UX-01 | Effektiv bruker og servermyndighet etter §10.1: egen/andres, eieroverføring, admin, ren planlegger, annet fagmiljø, systemarkitekt og Vis som. Ikke-eier får lesevisning og avvises ved faktisk skriving; ingen innsyn uten målgruppe/administrasjonsmyndighet. |
| A-AKT-UX-02 | Beskrivelser synlige som standard på relevante flater, korrekt avkorting/utvidelse ved 0, 1, 5 og flere linjer; hele teksten kan leses uten editor. Samme kategoriikoner og valg i alle flater, uten endrede kategori-ID-er. |
| A-AKT-UX-03 | Ny editor med fire bolker, ikon-toggle, heldag som standard, kompakte komplette dato-/tidsverdier, riktig start-/sluttdato; redigering bevarer lagret tid, målgruppe og serie. |
| A-GJT-UX-01 | Felles visuelt konsistent gjentakelsesdialog i begge editorer; intervall 1–99, antall 1–730, dato, frekvens, oppsummering, valg og serieomfang. Eksisterende datofasit og konflikt-/historikkregler uendret. |
| A-AKT-UX-04 | Gyldige lokale stillinger (også tomme, definerte), personer gruppert etter stilling, profilbilde/initialer og avmerkingsikon, valgt tilstand, tastatur og berøring. Ingen tom eller ugyldig målgruppe; ingen data utenfor omfanget. |
| A-AKT-UX-05 | Dagseksjon under medarbeiderlisten, uavhengig av statusfilter; uke/måned med 0, 1, 2, 3 og mange aktiviteter, flere kategorier og lange titler. + virker også på opptatt dato; alle autoriserte titler i felles boble, trykk åpner komplett dagsliste, ingen overheng. |
| A-AKT-UX-06 | År med kompakt indikator og felles boble/dagsliste; symmetrisk lokal bredde, intern rulling og fastlåste navn/datoer; profilbilder ved navn og i månedsstatus med reserveinitialer. Ingen ny innsynsvei eller merkbar ytelsesregresjon. |
| A-AKT-UX-07 | Dagens kontur komplett ved siste viste dag (fredag/søndag), også avrundet hjørne; kontrast ved hover/fokus i lyst/mørkt tema. |
| A-AKT-UX-08 | Representative forløp i lokalt nettlesertestmiljø for bred desktop og smal berøringsflate, også lange navn/tekster, større skrift, tastatur, fokus, lukking/oppdatering, feiltilstander og skjermingsbrytere. Ingen tap av eksisterende status-, serie-, admin- eller dashboardfunksjoner; fortolkning uendret. |

### 10.7 Felles komponenter og grensesnitt

Komponentene under deles av aktivitetsfanen, forsiden, editoren og
kalenderen. Uten funksjonen `personal-aktiviteter` er kalenderen, forsiden
og fanene uendret. Grunnlaget for målgruppen (`malgruppegrunnlag`) hører
til målgruppevalget (`Malgruppevalg.tsx`). Fordelingen av filene mellom
løpene da de ble bygd, er bevart i
[§10.7 slik den var avtalt](https://github.com/peohol/nanomol/blob/8f49cdeb650140991174e4180b854eac0e95479a/docs/personal-aktiviteter.md#107-kontrakt-for-løpene-filer-grensesnitt-og-rekkefølge).

**Komponentene** (alle i `src/personal/`):

- Enkeltvalgene (kategorien, målgruppen og frekvensen i
  gjentakelsesdialogen) står på appens eneste bryter for ett valg
  blant noen få, `Trinnbryter` i `src/components/` (#793; erstattet
  `Segmentvalg` og `Segmentflervalg`): knotten trykkes eller dras,
  piltastene flytter den, og valgene er like brede. Et valg kan ha et
  ikon foran navnet (`symbol`, `ktrinn` i `kalender/deler.tsx`); alt
  står fra start, så bryteren aldri endrer bredde. Rekker ikke
  plassen, viker ikonene, og navnene står (`vedTrangt`, standard i
  skjemaene); bare filteret i fanen beholder ikonene og skjuler
  navnene, fordi de samme ikonene står på kortene under.
  Berøringsflatene er minst 44 px.
- `Kategorivalg({ kategorier, verdi, onVelg, medAlle?, etikett?,
  disabled? })`: trinnbryteren med ikon og navn per kategori, i
  katalogens rekkefølge. `verdi` er nøkkelen, `''` er «Alle» (bare med
  `medAlle`, i fanen). Editoren gir de aktive kategoriene og den som
  er lagret.
- `Aktivitetsbeskrivelse({ tekst, linjer = 5 })`: ren tekst med
  linjeskiftene, aldri HTML. Ingenting for en tom beskrivelse; «Vis mer»
  og «Vis mindre» bare når teksten faktisk er avkortet, og utvidelsen
  åpner aldri vinduet.
- `Aktivitetsrad({ forekomst, onApne, visDato?, kompakt? })`: ikon,
  tittel, tid eller heldag, gjentakelsesmerket og beskrivelsen
  (fem linjer, kompakt tre). Bare tittelområdet åpner vinduet.
  Brukes i fanen, på forsiden, i dagseksjonen og i dagslista.
- `kategoriikon` og `appikon` i `visning.ts`.

**Aktivitetsraden i kalenderen.** I uke og tidslinjen er den første
rad i `tbody` og får dagens klasser gjennom `klasse` (`idag`,
`denne-uka`, `ukestart`), så dagens kontur og datopille også gjelder den
raden; konturen prøves med og uten raden. I måneden står aktivitetene i
datolinjen og flaten mellom den og statuskortene. I tidslinjen står
profilbildet i medarbeidernes navneceller uten å endre aktivitetsradens
hode. Aktivitetspillene gjenbruker statuspillenes høyde, typografi og
avrunding gjennom de eksisterende reglene, uten å endre dem.

## 11. Vanlig redigering av gjentakende statuser (#752)

Bestilt 7.12.2026 etter den praktiske produktaksepten (#690), med Peders
tilslutning og tilleggsbestillingen om den første forekomsten (§9.4).
Mønsteret er vanlige kalendere: færre knapper og ingen egen
serieredigering ved siden av den vanlige.

- **Statusboblen er den eneste redigeringen.** De egne knappene «Gjenta …»,
  «Endre gjentakelsen» og «Stopp» og dialogen for serieendring er borte.
  En forekomst endres med statusvalgene, merknaden og klokkeslettet og
  slettes med Slett (og dobbeltklikk i visningene), som andre statuser.
- **Omfanget spørres én gang ved en reell endring**, ikke for hvert
  tastetrykk: et statusvalg, Slett, merknaden og klokkeslettet når feltet
  forlates eller med Enter (og når boblen lukkes), og et nytt valg i
  «Gjenta». Valgene er «Bare denne dagen», «Denne og alle fremtidige» og «Hele
  serien», der det er lov (`statusomfang` i `_delt/personal/statusserier.ts`):
  «Bare denne dagen» står først og er valgt; ingenting lagres før omfanget er
  valgt, og Avbryt endrer ingenting (feltene viser igjen det som står).
  Hvert valg sier hvilke datoer det gjelder: «Hele gjentakelsen» nevner den første
  datoen fra i dag som faktisk har en forekomst (`forsteForekomst`; en
  slettet, løsrevet, bortvalgt eller hoppet over første dato teller ikke).
  Kommandoen (`serieendringFra`) avgrenser «Hele gjentakelsen» fra den første
  planlagte datoen (`heleFra`), så en sletting tar alt som kommer, og en dato
  som ble hoppet over og siden er blitt ledig, kommer ikke tilbake; «Gjentas
  ikke» lar bare den første faktiske forekomsten stå, og valget sier hvilken
  dato det er; feltene som ble endret sammen med «Gjentas ikke» (en merknad
  som ble lagret da feltet ble forlatt), gjelder den datoen. Unntakene sendes
  uttrykkelig: der delene fortsatt gjelder, står de som de er (også det som
  ble hoppet over); bare der innholdet endres, vurderes det som ble hoppet
  over, på nytt. På den første datoen fra i dag står bare «Hele gjentakelsen», som
  er det samme.
- **Én forespørsel om gangen.** Flere endringer av den samme forekomsten før
  omfanget er valgt (en merknad lagres når feltet forlates, og så klikkes en
  status eller «Gjenta»), blir ett valg med alle feltene, og «Bare denne dagen» er
  da ett steg i angrelisten. En sletting, eller en endring av en annen celle,
  venter på tur til den forrige er avgjort: lagret og kalenderen hentet på
  nytt, eller avbrutt eller feilet, også i konfliktdialogen (`utfor` gir
  utfallet først da). Mens «Lagre uten disse datoene» lagres, kan
  konfliktdialogen verken avbrytes eller lukkes, så utfallet er alltid det
  kallet gir. Helg og helligdag er ingen konflikt for en status som bare
  gjelder arbeidsdager («Hver dag» for Møte): de dagene velges bort uten å
  spørre, dialogen viser bare det som faktisk er i veien, og meldingen sier
  «Statusen gjelder bare arbeidsdager.» (#1110). Den gjelder så cellen slik
  den står: er den fortsatt en
  forekomst, spørres det igjen; er den løsrevet, er den en vanlig status. En
  status som ikke kan gjentas (en vakt), går også i køen når en endring av
  cellen venter. Ble den forrige ikke lagret, viser feltene igjen det som
  står. Ingen endring erstatter eller mister en annen.
- **Bare denne datoen, uten spørsmål:** en ny status som ikke kan gjentas
  (en vakt), og en dato før i dag; ellers som en enkeltstatus.
- **«Gjenta»-feltet** er én nedtrekksliste med regelen forekomsten har
  (med seriens stoppdato som slutt når serien stopper før regelen, også for
  en regel med fast antall, `gjeldendeRegel`), hurtigvalgene og «Tilpasset
  …» med sluttdato eller antall. For en enkelt status gjør et valg den
  gjentakende (den blir den første forekomsten). Regelen må ta med datoen
  statusen står på: hurtigvalg som hopper over den (hver ukedag fra en
  lørdag), står ikke, «Tilpasset …» kan ikke lagres uten den, og serveren
  avviser en ny serie som ikke tar med kildedatoen (22023). Felles
  aktiviteter er uendret. I statusboblen lagrer et valg med mus eller
  berøring med en gang. Med tastaturet lagres ingenting mens man blar i
  listen med piltastene: valget står med knappen «Lagre» («Velg» for
  «Tilpasset …») til Enter eller knappen bekrefter det (`bekreftTastatur`,
  #1110). For en forekomst
  er et annet valg en ny regel, som aldri gjelder bare én dato; «Gjentas
  ikke» lar forekomsten (eller den første datoen ved «Hele gjentakelsen») stå og
  fjerner de senere, og er noe annet enn Slett.
- **Gjennomføringen:** «Bare denne dagen» er en vanlig endring av cellen, lagret
  bare når cellen fortsatt er slik den var; de andre er en seriekommando med
  bare de endrede feltene mot revisjonen serien hadde da valget ble vist,
  med konfliktene før lagring og angre og gjør om (§9.3–9.4). Valget står
  over kalenderen (`SerieredigeringProvider`), så det blir stående når
  boblen lukkes, og tas vare på ved en oppdatering av appen.
- **Listen «Gjentakelser»** er en oversikt; «Åpne» viser den neste datoen
  med en forekomst (`forsteForekomst`, uten de unntatte datoene) i
  dagsvisningen med boblen, uten å endre den valgte visningen.
- **Uendret:** flytting og flervalg gjelder bare cellene de rører («Bare
  denne»), rettighetene, historikken, låsene, unntakene, personvernet og
  skjermingen (`personal-gjentakelser`) som før. Leveransen endret ikke
  bryterne; trinn B kom senere (7.12.2026, PR #768).

| ID | Fasit / krav |
| --- | --- |
| A-GJT-UX-02 | Forekomst: status, merknad alene, fjernet merknad, klokkeslett, regel, «Gjentas ikke» og Slett med alle lovlige omfang; Avbryt lagrer ingenting; én spørsmål per reell endring; vakt og tidligere dato bare denne datoen. Merknad alene bevarer status, klokkeslett, takt og antall i hver del. |
| A-GJT-UX-03 | Første forekomst: «Hele gjentakelsen» sletter og endrer den, også fra en senere forekomst; «Denne og alle fremtidige» lar den stå; løsrevet, låst og tidligere første forekomst står; angre av opprettelsen gir enkeltstatusen tilbake, også etter angret sletting, og gjør om tar den igjen. Negative prøver for kollega og annet fagmiljø. |
| A-GJT-UX-04 | Samme boble og omfangsvalg i dag, uke, måned, år og på mobil; listen «Gjentakelser» åpner den samme redigeringen og har ingen egen. |
| A-GJT-UX-05 | «Hele gjentakelsen» med en slettet eller løsrevet første dato: teksten og kommandoen bruker den første faktiske forekomsten, også for «Gjentas ikke». Merknad og så status eller Slett uten Enter: ett valg, eller to etter hverandre; ingen endring går tapt, og Avbryt endrer ingenting. En regel uten startdatoen kan ikke velges for en status (hurtigvalg, «Tilpasset …», serveren). En stoppet serie med fast antall viser den faktiske siste datoen og kan forlenges. |
| A-GJT-UX-06 | Merknad og så Slett med en ekte konflikt: slettingen vises først når konflikten er avgjort, etter både Avbryt og «Lagre uten disse datoene»; Avbryt lagrer ikke merknaden. Merknad og så en vakt: ett valg med bare denne datoen. «Hele gjentakelsen» (sletting og «Gjentas ikke») og stopp fra en senere dato gir aldri tilbake en dato som ble hoppet over. |
| A-GJT-UX-07 | Merknad og så «Gjentas ikke» (feltet forlates): ett valg som nevner datoen som står, «med endringen»; Avbryt endrer ingenting; lagret står merknaden på den datoen, også for «Hele gjentakelsen» (den første faktiske forekomsten). Konfliktdialogen kan ikke avbrytes eller lukkes mens «Lagre uten disse datoene» lagres, og det som venter, kommer først når lagringen er avgjort. |

## 12. Flytting, synlighet og status fra aktiviteter (#828)

Bestilt av Peder 9.12.2026. Gjelder bare med `personal-aktiviteter`.

### 12.1 Flytte ved å dra

En aktivitet dras til en annen dag med kalenderens flytting (`flytting/`):
samme markør, markering og angreliste som for statuser. Kilden er pillen
(`data-flytt-aktivitet`, `data-flytt-dag`), og målet er en dag i
aktivitetsraden (`data-mal-aktivitet`) eller en celle med dato. Bare den
som kan endre aktiviteten (`kan_endre`), kan dra den, også fra og til en
dag før i dag (§13). Den flyttes like mange dager som den dras (også over
flere dager), med alt annet som før, med aktivitetenes vanlige kommando
(`personal_endre_aktivitet`): «Bare denne dagen» i en serie, ellers hele.

### 12.2 Synlig for alle

Med en målgruppe som ikke er «alle», kan aktiviteten gjøres synlig for alle
i fellesskapet (`synlig` i målgruppen). Lesingen (`personal_aktiviteter`)
gir da forekomsten også til dem den ikke gjelder, med `gjelder_meg: false`;
pillen er dempet og stiplet for dem. Målgruppen endres ikke av det.

### 12.3 Status fra en aktivitet

En aktivitet kan gi alle den gjelder en status de dagene den varer
(`status` i målgruppen): bare en status uten bemanning som kan gjentas
(`personal.kan_gjentas`, som gjentakende statuser), så den aldri gir vakter
eller brudd. Statusen er en vanlig registrering i kalenderen
(`personal.oppforinger` med `aktivitet_rot`/`aktivitet_dato`), så
tilgjengelighet, vaktfordeling og dekning ser den som andre statuser.

- **Avstemt av databasen.** En endring av en aktivitet, et unntak eller et
  bortvalg stemmer statusene av når transaksjonen avsluttes; en timesjobb
  tar horisonten (som statusseriene, i dag til ett år frem) og
  medlemskaps- og stillingsendringer. Ingen dato før i dag endres.
- **Hvem som vinner.** En egen status (også en gjentakende) går alltid
  foran: aktivitetens status står bare ved siden av en egen når de to kan
  stå sammen (docs/personal.md §6.5). Med flere aktiviteter samme dag gir
  den første statusen (heldag først, så klokkeslett, tittel). Klokkeslettet
  følges bare for en aktivitet på én dag.
- **Vaktvalget.** En status med vaktvalg (Møte, Undervisning) gis med
  svaret som godtar vaktene medarbeideren har den dagen, det snevreste som
  godtar dem alle (`personal.svar_som_godtar`, samme regel som
  `answerAccepting` i appen), og uten vakt med svaret «Nei». Kommer vakten
  etterpå, byttes svaret med en gang, og tas den bort, er svaret «Nei»
  igjen. Det gjelder bare statusen aktiviteten gir; medarbeiderens eget svar
  endres aldri av avstemmingen (#1106).
- **Overstyring.** Statusen kan ikke endres for seg uten et ja. Før boblen
  åpnes, spør kalenderen: «Du har allerede status {status} via aktiviteten
  {aktivitet}. Ønsker du å overstyre denne med en annen status?» (Ja/Nei; en
  vaktplanansvarlig får navnet i stedet for «Du»). Med ja er redigeringen
  som ellers; den nye statusen blir en egen. Statusen fra aktiviteten kan
  ikke dras eller slettes, bare overstyres. Den egne registreringen husker
  forekomsten den overstyrer (`overstyrer_rot`/`overstyrer_dato`, satt bare
  av databasen når en status fra en aktivitet endres), og så lenge den
  står, gir aktiviteten ikke statusen den dagen, heller ikke når de to
  kunne stått sammen: et svar på vaktvalget, en ny merknad, et nytt
  klokkeslett eller en annen status gir én registrering, også etter
  avstemmingen og når aktiviteten endres, slettes og gjenopprettes (#1106).
  Overstyringen gjelder forekomsten og dagen den ble gjort; flyttes
  aktiviteten til en annen dag, står registreringen igjen som en vanlig
  egen status. En egen status som *legges til* ved siden av aktivitetens
  (ikke en endring av den), overstyrer ingenting, og de to står begge. «Min
  plan» og «Ukens aktiviteter» viser aktiviteten og en overstyring med den
  samme statusen (svaret, tiden eller merknaden) én gang, som aktiviteten;
  en overstyring med en annen status står ved siden av.
- **Tilbake.** Sletter noen sin egen status en dag en aktivitet gir dem en
  status, spør kalenderen: «Du er fra tidligere tildelt aktiviteten
  {aktivitet}. Denne gir deg status {status}. Ønsker du å slette din
  selvopprettede status og gjenopprette aktivitetens status?» Med ja
  slettes den egne, og databasen setter aktivitetens status tilbake med en
  gang. Det samme skjer når en overstyring slettes.
- **Rettigheter.** Som ellers i kalenderen (§8.4 i personal.md): bare den
  som kan redigere alles statuser (vaktplanansvarlig og lokal
  administrator, `editCalendar`), kan la en aktivitet gi andre en status. En
  medarbeider kan gi bare seg selv en status (målgruppen er bare en selv),
  og lage aktiviteten for andre uten status. Serveren
  (`personal.kan_gi_aktivitetsstatus` i `personal.krev_gyldig_aktivitet`,
  42501) og skjemaet (`kanGiStatusTil`, samme melding) kontrollerer det ved
  hver lagring, også en flytting. Statusen merkes med aktivitetsikonet i
  cellen, og boblen sier hvor den kommer fra.
- **Navnet som merknad** (Peder 11.12.2026, #891). Statusen har
  aktivitetens tittel som merknad, så navnet står der merknader står
  (cellens forklaring, dagsvisningen, Dagen i dag og boblen: «Fra
  aktiviteten {aktivitet}.»), også for den som ikke ser aktiviteten selv.
  En ny tittel gir en ny merknad, og en tittel som ikke er en gyldig
  merknad (for eksempel med ord som avslører fraværsgrunn eller helse),
  gir ingen. I kalenderen står ikke merknadsikonet for navnet, bare
  aktivitetsikonet (Dagen i dag viser ikonet som for andre merknader), og
  merknadsfeltet i boblen åpnes bare med «Merknad». Overstyres statusen med
  en annen, følger navnet ikke med; et svar på vaktvalget er den samme
  statusen, og navnet står. Bare datoer fra i dag får merknaden; en eldre status uten den sier
  «Fra en aktivitet».
- **Aktivitetene slått av.** Står `personal-aktiviteter` på «av» i
  fagmiljøet, gir aktivitetene ingen status: avstemmingen tar bort de
  avledede statusene fra i dag, og slås de på igjen, kommer de tilbake ved
  neste avstemming (timesjobben).

### 12.4 Slå av for meg

Den aktiviteten gjelder, kan slå den av for seg (`personal_velg_bort_aktivitet`,
`personal.aktivitetsbortvalg`): bare denne forekomsten eller alle i serien.
Aktiviteten står fortsatt i kalenderen, men gir ikke vedkommende statusen,
som kan sette en egen. Den slås på igjen på samme sted, og statusen kommer
tilbake.

Bortvalget følger aktiviteten (#1106). For en aktivitet som ikke gjentas,
gjelder det aktiviteten og ikke datoen (lagres som «alle»; serveren avgjør
det, uansett hva appen sender), så det står når aktiviteten flyttes. Flyttes
en serie (ny startdato eller regel for hele serien eller fra en dato),
flyttes bortvalgene av enkeltforekomster like mange dager
(`personal.flytt_bortvalg`), og angring av flyttingen flytter dem tilbake
(`personal.aktivitetsbortvalgflytt` husker flyttingen per endring i
loggen). Et bortvalg av en forekomst som er endret for seg, følger den
forekomsten. Gjenoppretting av en eldre versjon fra historikken (§15)
flytter ikke bortvalgene.

| ID | Fasit / krav |
| --- | --- |
| A-AKT-ST-01 | Dra en aktivitet (enkelt, serie, flere dager) til en annen dag: bare den som kan endre, også fra og til en passert dag (§13), kan angres. |
| A-AKT-ST-02 | «Synlig for alle» for utvalgte: de andre ser den, merket som ikke deres; «alle» har ikke valget. |
| A-AKT-ST-03 | «Gir status»: bare statuser uten bemanning (klient og server, samme melding), og til andre bare av vaktplanansvarlig/lokal administrator (en medarbeider bare til seg selv); statusen gis, følger endring og sletting av aktiviteten, og en egen status går foran; ingen status når aktivitetene er slått av. |
| A-AKT-ST-04 | Overstyring etter ja, og sletting av den egne gir aktivitetens status tilbake etter ja; Nei endrer ingenting. |
| A-AKT-ST-05 | «Slå av for meg» (denne eller alle): ingen status for den, aktiviteten står; på igjen gir statusen tilbake. Bare målgruppen kan velge bort. |
| A-AKT-ST-06 | En overstyring (svar på vaktvalget, ny merknad eller tid, en annen status) gir én registrering, før og etter avstemmingen og når aktiviteten endres, slettes og gjenopprettes; medarbeideren er ledig for vakten svaret godtar; en egen status lagt til ved siden av står ved siden av; Min plan viser møtet én gang. |
| A-AKT-ST-07 | En status med vaktvalg fra en aktivitet passer alltid med vakten medarbeideren har, i begge rekkefølger; databasen og appen velger samme svar. |
| A-AKT-ST-08 | «Slå av for meg» står når aktiviteten flyttes (enkelt og serie), flyttingen kan angres, og «Slå på igjen» virker etterpå. |
| A-AKT-ST-09 | Lista over aktiviteter (Ukens aktiviteter, Min plan, kalenderabonnementet) regner hvem aktiviteten gjelder, dag for dag som kalenderen (`personal.aktiv_paa`): ingen aktivitet gjelder en medarbeider før første arbeidsdag. |

## 13. Aktiviteter på passerte datoer (#841)

Bestilt av Peder 9.12.2026: aktiviteter skal kunne legges til og endres
også på datoer som har passert, og i månedsvisningen skal «+» for en
aktivitet stå øverst ved siden av «+» for en status.

- **Bakover som fremover.** En aktivitet kan legges inn, endres, flyttes,
  slettes, følge serien igjen og angres på en dato før i dag, med de samme
  rettighetene som ellers (§3.3): alle med funksjonen oppretter, eieren og
  den lokale administratoren endrer, også ved å dra den i kalenderen (§12.1).
  En passert forekomst åpnes i
  redigeringen for dem, og i lesevisningen for andre, som en fremtidig.
  Datofeltet har ingen nedre grense, og «+» og «Ny aktivitet» står på alle
  dager i alle visningene og i dagslista. «Administrer» viser «Endre» og
  slettede forekomster som kan gjenopprettes, også før i dag.
- **Omfanget i en serie.** Fra en forekomst før i dag gjelder «Bare denne dagen»
  og «Denne og alle fremtidige» (fra datoen den har, med de tidligere
  datoene etter den). «Hele gjentakelsen» gjelder fortsatt fra i dag og tilbys
  bare fra en forekomst fra i dag; serveren avviser den ellers (`22023`).
  En ny gjentakelse eller dato kan ikke begynne før delen den erstatter, og
  i «Hele gjentakelsen» ikke før i dag (`22023`).
- **Uendret:** overføringen av eierskapet gjelder fra i dag; statusene en
  aktivitet gir (#828), regnes bare fra i dag, så en passert aktivitet gir
  ingen status bakover; medarbeidernes egne statuser og de gjentakende
  statusene (§9.4, §11, K-TIL-6/B15b i [personal.md](personal.md)) har
  fortsatt grensen ved i dag.
- **Måneden.** «+» for en aktivitet (aktivitetsikonet) står på datolinjen,
  rett til høyre for «+» for en status, og på det samme stedet de dagene
  statusens «+» ikke vises. Under datolinjen står bare aktivitetene.
- **Lagringen:** migrasjonen `personal_aktiviteter_bakover` tar bort
  datogrensene i `personal_opprett_aktivitet`, `personal_endre_aktivitet`,
  `personal_slett_aktivitet`, `personal_gjenopprett_aktivitet` og
  `personal_angre_aktivitet`.

| ID | Fasit / krav |
| --- | --- |
| A-AKT-10 | En aktivitet legges inn, endres, flyttes, slettes og angres på en dato før i dag; en serie endres med «Bare denne dagen» og «Denne og alle fremtidige» fra en tidligere dato, og følger serien igjen; «Hele gjentakelsen» fra en tidligere forekomst og en ny dato før i dag for «Hele gjentakelsen» avvises; en kollega som ikke eier, endrer ikke bakover heller. Prøvd i `aktiviteter.test.ts`, `aktivitetsredigering.test.tsx` og `aktivitetsmodell.test.ts`. |
| A-AKT-UX-09 | «+» og «Ny aktivitet» på tidligere dager i dag, uke, måned, år og dagslista; i måneden står aktivitetens «+» til høyre for statusens på datolinjen. Prøvd i `kalenderaktiviteter.test.tsx`. |

## 14. Fraværsperioder og sammenhengende statuser (#843, #849)

Bestilt av Peder 9.12.2026: fravær over flere dager registreres som én
periode, og alle visningene viser hvor lenge en status varer. Oppfølgingen
samme dag (#849): jevne piller, helgene også før i dag, og Opplæring og
Forskning som perioder.

### 14.1 Perioden

- **Hvilke statuser.** Fra #860 kan alle statuser være en periode med en
  til-dato (§14.6). Bare valget `indefinite` på en status i oppsettet sier
  at en periode også kan gjelde på ubestemt tid (Borte), og det er
  forbeholdt statuser som kan gjentas (§9.4), aldri en status som er én per
  dag, er fremhevet eller bemannes (`validateRules`, `personal.oppsettfeil`).
  Før #860 sa feltet `period` (`fixed`/`open`) hvilke statuser som kunne
  være perioder; migrasjonen `personal_generelle_perioder` fjerner det.
- **Lagringen.** En periode er en gjentakende status (§9.3–9.4) i en fast
  form: én del med regelen «hver dag» (`PERIODEREGEL`) og slutten i delens
  til-dato, uten til-dato når den gjelder inntil videre. Lagring, unntak,
  konflikter mot publiserte vakter (vist før lagring), angre og gjør om,
  rettigheter og dørklokken er derfor de samme som for andre gjentakelser,
  og en periode påvirker bemanning og fordeling som enkeltdagene gjorde.
  Fra #860 har perioden én del for hvert sammenhengende like innhold, så
  hver dag beholder sitt klokkeslett og sin merknad (§14.6).
- **Over fridagene.** `periodsBridgeDaysOff` i oppsettet sier at en periode
  kan gå over dagene uten arbeid i fagmiljøets arbeidskalender (helger og
  helligdager). Satt bare for OUS Klinisk farmakologi (der ingen jobber i
  helgen) og Sandkasse; andre fagmiljøer får egne periodeuker til de
  bestemmer noe annet. Fraværet skrives også på fridagene i perioden. En
  status som bare gjelder arbeidsdager (Opplæring), hoppes over der ved
  lagringen uten å spørre (`periodensFridager`), men forløpet og pillen går
  over de tomme fridagene (`brodager`, #849), så to uker med Opplæring er ett
  forløp «t.o.m.» den siste dagen. En registrering på fridagen bryter.
- **Når separate registreringer slås sammen over fridagene** (#951, Peder
  14.12.2026; erstatter regelen fra #860 om at like statuser på hver side
  av et opphold alltid ble én periode). En medarbeider påpekte at
  hjemmekontor en fredag og mandagen etter kan være helt uavhengige.
  - Like statuser på direkte etterfølgende kalenderdager slås sammen som før.
  - Over et opphold av tomme fridager (helg, helligdager, eller flere på
    rad) slås to registreringer automatisk sammen bare når det er minst to
    sammenhengende arbeidsdager med statusen rett før oppholdet og minst to
    rett etter (`ARBEIDSDAGER_VED_OPPHOLD`). Arbeidsdagene telles rett inntil
    fridagene; en fridag i kanten som alt har statusen (nyttårsdagen i en
    ferieuke), hører til oppholdet og teller ikke. Tellingen stopper ved neste
    fridag, så dager som alt er slått sammen over en annen helg, ikke teller med.
    Regelen gjelder alle statuser, i forløpene, pillene og normaliseringen
    (§14.6), og bare der `periodsBridgeDaysOff` er på.
  - Når en registrering gjør at kravet er oppfylt, slås hele forløpet sammen
    med en gang, så resultatet er det samme uansett i hvilken rekkefølge
    dagene ble registrert.
  - En periode brukeren uttrykkelig lager, flytter eller utvider over
    fridager, er én periode uansett antallet arbeidsdager på hver side. En
    periode fra i dag er en serie, og dagene i den samme serien binder alltid.
    En periode som lagres dag for dag (før i dag, `fortiden`, og vakter, som
    aldri er serier), sendes med dagene som `uttrykkelig` og lagres som en
    uttrykkelig periode, så den står som én periode etter lagringen, Angre og
    Gjør om, også for vakter i kladden og etter publiseringen. Den gjelder så
    lenge minst én dag i den har statusen i kalenderen eller kladden.
  - Perioder som alt står, røres ikke: de er serier (eller uttrykkelige
    perioder), og ingenting er delt opp. Unntaket er oppryddingen av helgene
    som sto (#953, Peder 14.12.2026: ingen har faktiske statuser i helgene):
    en registrering på en lørdag eller søndag ble fjernet der ikke torsdag,
    fredag, mandag og tirsdag rundt helgen hadde den samme statusen, og
    perioden ble delt der etter regelen over. Helligdager på hverdager ble
    ikke ryddet. En periode som er slått sammen
    automatisk, er en serie og står også når dager slettes etterpå:
    slettes tirsdagen i torsdag–fredag + mandag–tirsdag, er torsdag–mandag
    fortsatt én periode. Registreringer av vakter uten en uttrykkelig periode
    har ingen lagret periode; forløpet deres følger regelen.
  - **En fridag uten feste står ikke igjen** (#1109, revisjonen #1072). Fridagene
    i en periode har statusen fordi arbeidsdagene rundt har den. Tas den
    nærmeste arbeidsdagen før eller etter fridagene ut av perioden (den blir et
    unntak og har ikke statusen lenger), går fridagene ut med den, enten dagen
    fjernes i statusboblen, i flervalget eller i periodedialogen. De er ikke
    unntak, så de kommer tilbake når arbeidsdagen får statusen igjen. Ferie
    torsdag–fredag + mandag–tirsdag der mandag og tirsdag fjernes igjen, er
    torsdag–fredag uten helgen, som før de ble lagt til; fjernes bare
    tirsdagen, er torsdag–mandag fortsatt én periode. Fjernes slutten av en
    periode fra en mandag, slutter perioden fredag (`tolkSerie` trekker kuttet
    tilbake over fridagene og dagene som alt er tatt ut). En uttrykkelig
    periode står, og en periode brukeren selv lar begynne eller slutte på en
    fridag, står så lenge arbeidsdagen inntil ikke er tatt ut. Det gjelder
    også en arbeidsdag som aldri kom med fordi en annen status ble beholdt
    der («Behold eksisterende statuser som unntak»): Ferie mandag–tirsdag
    uka etter, der torsdag og fredag beholder Hjemmekontor, er uten helgen
    mellom. Regelen er den samme i domenet (`fridagUtenFeste` i
    `perioder.ts`, brukt av `normaliserPerioder` og periodeplanen) og
    databasen (`personal.fridag_uten_feste`), og gjelder bare der
    `periodsBridgeDaysOff` er på. Periodeplanen lover derfor de samme dagene
    som blir lagret: antallet dager i forhåndsvisningen og dagene dialogen
    nevner, er uten slike fridager (`periodeendring.db.test.ts`).
  - **Dagene som alt er tatt ut, røres ikke når flere dager fjernes.** Når
    dager fjernes fra en lagret periode (slutten, eller dager midt i), er
    målet dagene perioden fortsatt har. En dag som er et unntak i perioden
    og har fått en annen status, er ikke en konflikt: dialogen spør ikke om
    «Erstatt» eller «Behold» for den, og statusen står (`tolkSerie`, som ved
    nye kanter; `periodeplan.test.ts`).
  - Ingen ny innstilling, dialog eller deling av perioder.

  Eksempler (uke mandag–fredag, separate registreringer av samme status):
  mandag + tirsdag → én periode; fredag + mandag → to enkeltdager;
  torsdag–fredag + mandag → én periode og én enkeltdag; fredag +
  mandag–tirsdag → én enkeltdag og én periode; torsdag–fredag +
  mandag–tirsdag → én periode; mandag–fredag + mandagen etter → én periode
  og én enkeltdag; mandag–fredag + mandag–tirsdag → én periode; to eller
  flere hele uker → én periode; en uttrykkelig periode fredag–mandag → én
  periode. Det samme over påsken og andre helligdager.

### 14.2 Statusboblen

- Til høyre for overskriften til den første gruppen med en status som kan
  være en periode, står bryteren «Denne dagen | Periode» (ved «Til stede»
  når Opplæring kan være en periode, ellers ved «Fraværende»). I «Periode»
  velges statusen, Fra (dagen som er åpnet) og Til (begge dagene med);
  Borte har også «Ubestemt tid», som skjuler Til. «Lagre periode» lagrer.
- En dag i en periode åpner boblen med spørsmålet «Hva vil du redigere?»
  først (§14.8), så med periodens status valgt og datoene redigerbare. «Til stede» står da øverst under «Til stede». Velges en
  annen status (også Til stede), spør en dialog «Dagen inngår i en periode
  med planlagt fravær. Hva vil du gjøre?» med «Sett statusen bare denne
  dagen» (et unntak), «Sett statusen og avslutt det planlagte fraværet
  f.o.m. denne dagen» (med de faktiske datoene) og Avbryt. For en periode
  som ikke er fravær (Opplæring, Forskning) sier tekstene «en planlagt
  periode» og «avslutt perioden».
- «Avslutt det planlagte fraværet f.o.m. denne dagen» avslutter perioden
  dagen før. Den står ikke på periodens første dag, der «Fjern perioden»
  gjør det samme (§14.7).
- En dag som er et unntak, viser perioden diskret med «Fjern unntak», som
  knytter dagen til perioden igjen. En fridag statusen ikke kan stå på
  (Opplæring i helgen, `kanIkkeStaa`), er ingen dag i perioden i boblen; en
  fridag som er tatt ut av en Ferie eller Borte, er et unntak som ellers.
- **Automatisk omgjøring.** En ny gjentakelse av en periodestatus som er
  «hver dag», eller «alle arbeidsdager» der periodene går over fridagene,
  lagres som en periode, og meldingen sier det («… er gjort om automatisk
  til en periode: Borte 14.–18. des.»). En status uten ubestemt tid og uten
  slutt forblir en vanlig gjentakelse. Fra #860 slås også ulik merknad og
  ulikt klokkeslett sammen til én periode med egne deler (§14.6).

### 14.3 Visningene

Forløpene (samme status på dager etter hverandre, også utenfor det som er
lastet) regnes ett sted (`forlop.ts`, `public.personal_forlop`) og brukes av
alle visningene.

- **Dag og forsiden.** Under «Fraværende» står når statusen slutter: «Borte
  t.o.m. 14. des.», «Ferie t.o.m. 5. jan. 2027», «Borte inntil videre».
  Forsiden bruker relative datoer: «i morgen», ukedagen denne uka og
  «tirsdag neste uke». Er dagen som vises, periodens siste, står bare
  statusen («Borte», ikke «Borte t.o.m. i dag»; Peder 17.12.2026, #1021).
- **Pillene (uke og tidslinjen).** Dager etter hverandre med samme periode eller
  gjentakelse er én jevn, lang pille: én flate over cellene, og cellene den
  spenner over, står uten skillelinjer imellom (Peder 9.12, #849). I pillen
  står ikonet, navnet, en pil og «T.o.m. …»/«Inntil videre» rett til høyre
  for pilspissen, aldri oppå navnet eller pilen. Slutten står bare når
  pillens slutt ikke synes (den går forbi det som vises eller forbi den
  synlige kanten), og bare når det er plass: det som ikke får plass, faller
  bort bakfra (slutten, så pilen, så navnet). Innholdet står i den delen av
  pillen som synes, så pilen fyller bare det brukeren ser. Hver dag kan
  fortsatt åpnes og endres for seg, og en valgt dag har rammen over pillen.
- **Uke.** Pillene som over. De som er
  fraværende alle arbeidsdager i uka, står nederst under «Borte hele uken»;
  bare «Ønske om fri» flytter ingen.
- **Måned.** Vakt 1, Vakt 2 og Referent står som før, med navn. De andre
  statusene samles under «Jobber» og «Fraværende» som ikoner med antall;
  pekeren eller et trykk viser navnene, og et navn åpner den vanlige
  boblen. Med én person åpner ikonet boblen direkte og kan dras som før.
- **Tidslinjen.** Pillene som over, lavere: korte viser bare ikon og farge, lengre
  navn og pil. Merknad, klokkeslett og lås står som en prikk i cellen.
- **Overalt** er «Ønske om fri» stiplet.

### 14.4 Eksisterende data

Migrasjonene for #843 og #849 ga statusene periodevalget og
`periodsBridgeDaysOff` i OUS Klinisk farmakologi og Sandkasse, og gjorde om
like registreringer og daglige serier til perioder. Fra #860 er
normaliseringen (§14.6) den eneste sammenslåingen, og den gamle omgjøringen
er fjernet.

Migrasjonen `personal_konsolider_perioder` (#865) kjører normaliseringen én
gang over alt som alt ligger i kalenderen, også bakover i tid, der
gjentakende statuser er på eller i utprøving
(`personal.konsolider_perioder`). Det som slås sammen, er det samme som ved
lagringen, også med ulike merknader og klokkeslett (som egne deler). Den
kontrollerer i samme transaksjon at ingenting går tapt, og stopper ellers.
Ingen registrering forsvinner eller får annet innhold. Nye registreringer
finnes bare på tomme dager inne i en periode (brodagene og dager en serie
manglet). Unntakene står, unntatt kantunntak som trimmes og en dag som har
fått periodens egen status. Serier uten slutt beholder delene, og
revisjonssporet, kladden og publiseringene er uendret. En ny kjøring endrer
ingenting. Tørrkjørt i produksjonen 10.12.2026 uten avvik, med bare
samletall ([#865](https://github.com/peohol/nanomol/issues/865#issuecomment-7583661863)).

### 14.5 Dra og slipp, og perioder som gjentas

- **Dra og slipp (slik det er nå).** I dagsvisningen og måneden kan en dag i
  en periode dras som andre statuser. Bare den dagen flyttes: den blir en
  vanlig registrering der den slippes, og dagen den kom fra, blir et unntak
  i perioden (et hull). Perioden flyttes ikke. I uka og året kan dagene i en
  pille ikke dras, men andre statuser kan slippes på dem (som før: bytt
  eller erstatt, og dagen blir et unntak). Prøvd i nettleserkontrollen
  (P13). En forekomst i en vanlig gjentakelse som dras eller flyttes, spør
  om omfanget (§14.8).
- **Perioder som gjentas** (#851, Peder 9.12: «Implementer forslaget
  ditt»). I «Periode» har en ny periode valget «Gjenta perioden»: «Hver
  uke» til «Hver 12. uke», og «Gjentas til og med» en dato, eller «Gjentas
  på ubestemt tid» for en status som kan gjelde på ubestemt tid (Borte).
  Perioden (en blokk) må ligge innenfor én uke, mandag–søndag. Den lagres
  som en ukentlig gjentakelse med blokkens ukedager og slutten i delens
  `til` (ingen ny datamodell); den samme gjentakelsen laget med «Gjenta»
  er også en periode som gjentas. Hver uke alle arbeidsdagene, der
  periodene går over fridagene, er én sammenhengende periode og lagres
  slik. Omgjøringen rører ikke en periode som gjentas. Som andre
  gjentakelser hopper den over helligdager (§9.2, #1159); skjemaet «Periode»
  har ikke valget «Også på fridager», det har bare «Gjenta».
- På en dag i en periode som gjentas står oppsummeringen («Ferie
  mandag–fredag hver 2. uke fra 14. des., t.o.m. 26. feb.»), og Fra og
  Til gjelder blokken dagen er i. En endring av blokken, takten eller
  slutten gjelder den og de som kommer etter (det før står). Flyttes
  blokken til en annen uke, står den der den ble valgt, og takten går
  derfra; den gamle blokken er borte. Ingen endring gjelder før i dag.
  «Fjern bare denne perioden» gjør dagene i blokken fra i dag til unntak,
  og «Avslutt gjentakelsen f.o.m. denne perioden» stopper den før blokken,
  eller fra i dag når blokken har begynt (fra den første blokken som
  kommer: hele gjentakelsen slettes). En annen
  status på en dag spør som i en periode («… gjentas ikke lenger f.o.m.
  …»). Hver blokk er sin egen pille med «t.o.m.» når slutten ikke synes.

### 14.6 Den felles periodemodellen (#860 del A)

Bestilt av Peder 10.12.2026 (#860, delsak #861): enkeltdag og periode er
varigheter av den samme statusen, ikke to systemer.

- **Perioden er forløpet**: den samme statusen for den samme medarbeideren
  dag etter dag, over tomme brodager der periodene går over fridagene (etter
  regelen for oppholdet i §14.1, #951: i den samme serien, i en uttrykkelig
  periode eller med minst to arbeidsdager på hver side; `overOpphold`,
  `personal.kjeden_bindes`), og over eksplisitte unntak i en serieperiode (en
  dag med en annen status eller ingen). En arbeidsdag uten status eller med
  en annen status bryter ellers (`forlopRundt`, `public.personal_forlop`).
- **Lagringen følger statusen.** En status som kan gjentas, lagres over to
  dager eller mer som én statusserie med daglige, sammenhengende deler, én
  del for hvert sammenhengende like innhold (`periodeform`). Én dag er en
  vanlig registrering. Andre statuser (vakter) er perioder som forløpet av
  vanlige registreringer dag for dag. En periode kan begynne inntil ett år
  frem (så langt seriene skrives, `SERIEHORISONT_DAGER`); lenger frem sier
  planen det med datoen (`PERIODESPERRE.forLangtFrem`, #1109) i stedet for at
  perioden «ikke har dager», og dagene kan registreres én og én.
- **Den samme lagringen to ganger** (#1109) gir én periode: en ny periode
  eller gjentakelse lik en som alt står (de samme delene og unntakene, med
  registreringene skrevet), svarer med den som står, så et dobbeltklikk, et
  nytt forsøk etter et tapt svar eller to faner ikke etterlater en serie til.
  Det samme gjelder et møte eller en undervisning lagt til to ganger med det
  samme klokkeslettet og den samme merknaden; ulikt klokkeslett eller ulik
  merknad er to registreringer som før ([personal.md](personal.md) §6.5).
- **Normaliseringen** (`normaliserPerioder` i perioder.ts og
  `personal.normaliser_perioder` i databasen, holdt like av en prøve) kjøres
  i den samme transaksjonen av kalenderkommandoene og lagringen og
  endringen av en serie: like, tilstøtende registreringer og serieperioder
  av den samme statusen blir én periode (serien med den tidligste delen
  står, de andre tømmes), en enkelt dag igjen står for seg, og tomme dager i
  perioden uten unntak skrives som ved utvidelsen. Den endrer aldri
  innholdet i en registrering og fyller aldri inn et unntak: et slettet
  eller utelatt unntak, eller en annen status, står. Det eneste den fjerner,
  er en fridag i perioden som har mistet arbeidsdagen den var bundet til
  (§14.1, #1109). En
  registrering med periodens egen status på en unntaksdag tas inn. Låste
  registreringer og statuser fra aktiviteter står for seg.
- **Uten slutt.** En serie uten slutt er en periode bare der statusen kan
  gjelde på ubestemt tid (Borte); ellers er den en vanlig gjentakelse som
  normaliseringen ikke rører (Hjemmekontor alle arbeidsdager får ikke
  helgene). En periode på ubestemt tid står som den er og forlenges bare
  bakover: den beholdes, delene og unntakene står, og en registrering rett
  foran den tas inn. En registrering med den samme statusen rett etter det
  som er skrevet (`materialisert_til`), avslutter den ikke. Den står for seg,
  uten serie, og forløpet slutter der til serien er skrevet videre. Får en
  periode ubestemt tid i boblen, står den gamle siste delen, og perioden
  fortsetter etter den med det felles innholdet (`periodensDeler`), så en
  datosærskilt merknad kopieres ikke framover.
- **Den samme statusen på den samme dagen** (merknaden per dag, Peder
  10.12.2026, tillegg 2 til kontrakten og #879). Hver dag beholder sin egen
  merknad, vist som prikken på dagen og datert i sammendraget; merknader
  slås aldri sammen. Legges en periode over en dag med den samme statusen,
  gjelder en opplysning når bare den ene har den: en ny periode uten merknad
  lar dagens merknad stå, og en dag uten merknad får den nye. To ulike
  merknader eller to ulike klokkeslett samme dag er en konflikt med ett
  samlet valg for alle datoene («Behold eksisterende merknad» eller «Bruk
  den nye merknaden», `overlappsinnhold`, `merknadskonflikter` og
  `tidskonflikter` i planen), aldri lydløst. Serveren avviser dem uten valg
  («Dagen har alt Ferie med en annen merknad. Velg hvilken som skal
  gjelde.»). En bevisst redigering av én dag erstatter dagens opplysninger
  som før. Angre av en lagring som tok inn en registrering, avvises i stedet
  for å fjerne registreringen som sto der fra før.
- **Merknader og klokkeslett med datoer.** Forløpet har periodens daterte
  opplysninger (`opplysninger`); `opplysningstekst` viser én opplysning for
  hele perioden uten dato, og ellers hver med dagene først: «14.–16., 18.
  des.: Prosjektarbeid · 17. des.: Undervisning».

### 14.7 Perioden som én status (#900, del C av #897)

Bestilt av Peder 11.12.2026 (#897 punkt 3): en periodestatus redigeres og
slettes som én status, også i flervalget.

- **Statusboblen.** I «Periode» på en dag i en periode står «Status for hele
  perioden» med statusvalgene. En annen status, ny start og ny slutt lagres
  som én operasjon (`kanter` med `status`) gjennom den felles inngangen, med
  de samme konsekvensvalgene og bekreftelsen ved overtakelse. Daterte
  merknader, klokkeslett og unntak følger med dag for dag; dager som har
  vært, står. Ny status som kan gjentas, lagres som serie; andre (vakter)
  som registreringer dag for dag, der statusen kan stå. En periode som
  gjentas, kan bare få en status som kan gjentas. «Fjern perioden» (eller
  «Fjern resten av perioden» når den har begynt) fjerner hele perioden fra i
  dag. «Denne dagen» er uendret.
- **Verktøylinjen i «Periode»** (#923, Peder 13.12.2026: «Når "Perioden" er
  valgt, skal alle handler påvirke hele perioden»). På en dag i en periode
  gjelder verktøylinjen hele perioden: «Flytt» lar brukeren velge målet i
  kalenderen som når en dag flyttes, og periodens første dag havner der,
  uansett hvilken dag boblen ble åpnet på (#926, Peder 13.12.2026); flyttingen
  begynner i første dag (i dagen som er åpnet, når første dag ikke vises), og
  resten følger (med antallet viste dager når helgen er skjult, som et drag i
  tidslinjen), hele den nye plasseringen markeres, og bare medarbeiderens egen
  rad er et mål. En periode på ubestemt tid flyttes ikke, og for andre enn
  vaktplanansvarlige heller ikke en som har begynt (§14.8); meldingen sier
  hva som går i stedet. «Slett» er «Fjern perioden»
  (blokken i en periode som gjentas), og «Merknad» er «Merknad for hele
  perioden», som lagres med «Lagre periode» og erstatter dagenes merknader
  fra i dag (`kanter` med `merknad`). Lås og vaktfritak gjelder én dag og
  står bare i «Denne dagen». «Flytt» begynner alltid i cellen statusen står
  i, også der dagen står i en pille og ikke kan dras for seg.
- **Flervalget.** De valgte cellene grupperes etter den logiske statusen
  (`perioder/utvalg.ts`, med forløpet og serien): en periode er én status,
  en dag uten periode én, en tom celle teller for seg. En periode er hel når
  alle dagene som vises (en skjult helg teller ikke), er valgt, og hele
  perioden er hentet og har en slutt; en periode på ubestemt tid blir aldri
  hel av en markering. En delvis valgt periode fjerner bare de valgte dagene,
  med mindre «Hele perioden» velges uttrykkelig; en blokk i en periode som
  gjentas er perioden, og gjentakelsen tas aldri med. «Sett status» på bare
  hele perioder gir hver av dem den nye statusen som periode; ellers, og for
  en blokk i en periode som gjentas, går det dag for dag som før. En
  forekomst i en gjentakelse er én dag; fjernes den (fra i dag), blir den et
  unntak i serien, så Angre gir den tilbake som en del av gjentakelsen.
- **En periode som gjentas** får en annen status i boblen for gjentakelsen
  fra blokken, og foten sier «også i gjentakelsen videre». Byttes bare
  statusen, får hver senere del av serien (for eksempel en del med en annen
  merknad fra en senere blokk) den nye statusen med sin egen regel og sitt
  innhold; endres også datoene eller takten, gjelder det delen blokken er i,
  og senere deler står. Når den nye gjentakelsen når inn i en senere del med
  den samme statusen, frigis delen dit med resten (ingen «Erstatt»), og
  merknaden der står; resten av delen står i samme takt. En tettere takt gir
  også ukene imellom.
- **Ett steg.** Flere operasjoner sendes som `flere` til den samme planen
  (`planleggPeriode`), som slår endringene for den samme medarbeideren og
  serien sammen. De lagres i én transaksjon og angres og gjøres om som ett
  steg (`personal_endre_perioder_flere`; databasen i
  [personal-database.md](personal-database.md)).

### 14.8 Bakover i tid, en forekomst som flyttes, og spørsmålet først (#945)

Bestilt av Peder 14.12.2026.

- **Bakover i tid.** Vaktplanansvarlige og lokale administratorer kan gjøre
  med en periode før i dag det de kan gjøre fra i dag: lage en periode som
  begynner før i dag, flytte en periode dit (med «Flytt» og ved å dra),
  flytte Fra og Til bakover, og fjerne hele perioden. «Status for hele
  perioden» og «Merknad for hele perioden» gjelder da hele perioden, også
  dagene som har vært. Det gjelder perioder med slutt som ikke gjentas;
  planen gjør dem dag for dag (`fortiden` i `periodeplan.ts`), og databasen
  setter dagene sammen til en serieperiode igjen i den samme transaksjonen
  (§14.6). En periode på ubestemt tid og en periode som gjentas endres
  fortsatt fra i dag. For andre enn vaktplanansvarlige er alt som før: fra i
  dag, og dagene som har vært, står.
- **En forekomst i en vanlig gjentakelse er én dag.** Flyttes den (dra i
  alle visningene, også pillene i uka og tidslinjen, og «Flytt»), spør
  dialogen «Flytte gjentakelse» om «Bare denne dagen», «Denne og alle
  fremtidige» eller «Hele gjentakelsen» (§11). «Bare denne dagen» flytter datoen alene
  (resten av serien står); de to andre flytter alle forekomstene fra datoen
  (fra den første fra i dag for «Hele gjentakelsen») like mange dager, med regelen,
  ukedagene og slutten flyttet tilsvarende (`forskyvSerie` i
  `statusserier.ts`), og et slettet unntak følger med. De tilbys bare der
  det går: ikke til en dato før i dag, ikke når forekomster ville hoppet over
  hverandre, ikke når en regel annenhver uke ville fått ukedagene i ulike
  uker, og ikke for en månedlig eller årlig gjentakelse (månedene er ulike
  lange, så datoene ville flyttet ulikt). Til en dato før i dag flyttes bare denne, uten spørsmål.
- **«Hva vil du redigere?»** Et klikk på en dag i en periode åpner først
  spørsmålet, med perioden og valgene «Hele perioden» og «Bare denne
  dagen» (det boblen ellers ville valgt, har fokus). Svaret åpner boblen med
  bryteren «Varighet» satt til valget, og bryteren kan fortsatt endre det.
  Spørsmålet kommer hver gang boblen åpnes på en slik dag, ikke for en dag
  uten periode eller for den som bare kan lese.

### 14.9 Gjenoppretting av perioder og gjentakende statuser (#957)

Peder 14.12.2026. Reglene for endringshistorikken står i
[personal.md](personal.md) §8.7; her står det som gjelder periodene.

- **Gjenopprettingen er en periodeendring.** Den regnes av den samme planen
  (§14.6, `planleggPeriode` med arten `gjenopprett`) og lagres med de samme
  kontrollene, så reglene for sammenslåing (§14.1), bemanningen, overtakelser
  og kladden gjelder uendret. Ingenting rulles tilbake i databasen.
- **Perioden kommer tilbake som én registrering**, i den serien den har når
  den finnes, ellers som en ny: statusen, start og slutt, ubestemt tid, de
  daterte klokkeslettene og merknadene, og unntakene den hadde. En periode
  som er flyttet, settes tilbake der den sto, og tas bort der den står nå,
  i den samme endringen. Dager perioden har fått senere, blir uten
  registrering, og forhåndsvisningen sier hvilke.
- **Dager som er endret for seg etter tilstanden** (`nyere` i operasjonen;
  hva som regnes som det, står i personal.md §8.7) er ett valg i planen
  (`andre`). Med «Behold» står en dag serien selv har, i serien med
  klokkeslettet og merknaden den har nå (delene skrives med dagens eget
  innhold, §14.6), og en dag som er fjernet, eller som står utenfor serien,
  skriver serien ikke på (`utelat`; unntaket står). Med «Erstatt» får dagen
  innholdet fra tilstanden.
- **Dager som må stå tomme** (et unntak perioden hadde, eller en nyere
  sletting som beholdes) sendes som `tomme` med endringen, og blir unntak i
  serien slik en sletting av én dag blir.
- **En dag eller forekomst** som gjenopprettes for seg, knyttes til perioden
  eller gjentakelsen igjen når serien fortsatt dekker datoen med den samme
  statusen; ellers blir den en egen status, og forhåndsvisningen sier det.
- **Gjentakende statuser** gjenopprettes med de omfangene som gir mening for
  den valgte tilstanden: forekomsten, perioden i gjentakelsen, «denne og
  fremtidige» og hele gjentakelsen. «Hele gjentakelsen» gjelder fra i dag;
  det som alt har vært, står. En gjentakelse uten slutt gjenopprettes som
  regelen, aldri som en liste av forekomster, og forhåndsvisningen viser de
  første datoene og antallet som kommer i tillegg («og 12 dager til»).
- **Før i dag** gjenopprettes en periode dag for dag (seriene begynner aldri
  i fortiden), med det hver dag hadde, og hører sammen som en uttrykkelig
  periode (§14.1).
- **Lenger frem enn ett år** (#1109), der seriene ikke har dager å skrive
  ennå, gjenopprettes dagene også hver for seg, så gjenopprettingen alltid
  gjør det forhåndsvisningen viser. En periode på ubestemt tid som begynner
  der, kan ikke gjenopprettes, og forhåndsvisningen sier det.

### 14.10 De samme reglene før og etter i dag (#989)

Peder 15.12.2026: tre uker med Opplæring i november ble vist som tre
oppstykkede piller uten helgene, mens tre uker i januar var én pille. Det
skal ikke være noen forskjell på fortid og fremtid.

- **Årsaken.** Databasen leser alt som gjelder periodene etter oppsettet som
  gjelder nå (`personal.gjeldende_oppsett`), både før og etter i dag. Appen
  leste det for en dag før i dag etter oppsettversjonen som gjaldt den dagen
  (`rulesForDate`). `periodsBridgeDaysOff` og Opplæring som periode kom i en
  ny versjon fra 9.12 (§14.4), så pillene og forløpene gikk ikke over helgene
  før det.
- **Én regel, som i databasen.** Hvilke statuser som kan være perioder,
  gjentas eller gjelde på ubestemt tid, hva som er en serieperiode, og om
  periodene går over fridagene, følger oppsettet som gjelder nå, også for en
  dag før i dag (`periodeRegler` i `rules.ts`). Bare hvilke dager som er
  fridager (helger og helligdager), følger arbeidskalenderen for datoen, som
  `personal.er_brodag` (`periodenesBrodager`). Det gjelder pillene, forløpene
  og slutten i alle visningene, statusboblen og periodemenyen, flervalget,
  flyttingen, gjentakelsene og periodeplanen. Navn, farger og bemanning for en
  dag som har vært, følger fortsatt oppsettet som gjaldt den dagen.
- **Det som fortsatt skiller fortid og fremtid**, og hvorfor: hvem som kan
  endre (en medarbeider bare fra i dag, vaktplanansvarlige og lokale
  administratorer også bakover, §14.8), og hvordan det lagres (en serie
  begynner aldri før i dag, så dagene før i dag skrives for seg og settes
  sammen til én serieperiode i den samme transaksjonen, §14.6). Det endrer
  ikke hva perioden er eller hvordan den vises. En periode på ubestemt tid
  og en periode som gjentas lages og endres fortsatt bare fra i dag (§14.8).

ID-ene i tabellen under gjelder bare denne fasiten. `A-PER-01`–`A-PER-03` i
[personal-akseptmatrise.md](personal-akseptmatrise.md) er personvernkravene og noe annet;
periodene står i matrisen som A-OVT-04 og A-FLY-10.

| ID | Fasit / krav |
| --- | --- |
| A-PER-01 | Periode med Fra/Til for alle statuser, med bryteren «Denne dagen \| Periode» (etiketten «Varighet») én gang over statusvalgene (#864), og «Ubestemt tid» bare for statuser som kan gjelde på ubestemt tid; en dag i perioden åpner perioden med datoene og sammendraget, en annen status spør, unntak og «Fjern unntak», avslutningen (hele perioden på første dag), og «Hver dag» som blir en periode med beskjed. Prøvd i `fravaersperioder.test.ts`, `statusgjentakelse.test.tsx`, `periodeflyt.test.tsx` og nettleserkontrollen (P1, P3–P5, P15; GP6 på mobil). |
| A-PER-02 | Sammenslåingen (§14.4, §14.6): over helgen bare med `periodsBridgeDaysOff` og etter regelen for oppholdet (§14.1, A-PER-17), ulik merknad eller ulikt klokkeslett som egne deler (§14.6), serier hver dag og alle arbeidsdager, også før i dag med helgene skrevet inn, Opplæring over helgen som ett forløp uten statusen i helgen, og bare én gang. Prøvd i `perioder.db.test.ts`, `fravaersperioder.test.ts` og nettleserkontrollen (P11, P12). |
| A-PER-05 | Den felles periodemodellen (#860 A, §14.6): ubestemt tid bare for statuser som kan gjentas, normaliseringen lik i TypeScript og databasen og i den samme transaksjonen som kommandoene, ulikt innhold som egne deler, serier uten slutt urørt (bare forlenget bakover der statusen kan gjelde på ubestemt tid), unntak aldri fylt inn, en låst dag som bryter, merknaden per dag og konflikten ved ulike merknader og klokkeslett, og forløpet med serien, unntakene og de daterte opplysningene. Prøvd i `perioder.test.ts` og `perioder.db.test.ts`. |
| A-PER-03 | «t.o.m.»/«inntil videre» i dagen og de relative datoene på forsiden, én jevn pille uten skillelinjer med slutten til høyre for pilspissen og bare når den ikke synes, «Borte hele uken» i uka, ikoner med antall i måneden. Prøvd i `fravaersperioder.test.ts`, `kalendervisning.test.tsx` og nettleserkontrollen (P2, P8, P10, P12; skjermbilder). |
| A-PER-04 | En periode som gjentas (#851): ny med «Gjenta perioden», hver N. uke og slutten, bare innenfor én uke; lest tilbake fra serien, blokken dagen er i, endring fremover, «Fjern bare denne perioden» og avslutningen. Prøvd i `fravaersperioder.test.ts`, `statusgjentakelse.test.tsx` og nettleserkontrollen (P14). |
| A-PER-06 | Den felles periodeplanen og lagringen (#860 B): alle konsekvensene samlet før lagring (like statuser som slås sammen, egne andre statuser med «Erstatt»/«Behold som unntak», andres vakter med «Bekreft overtakelse»/«Behold», udekkede plasser som fylles eller oppstår, nettoendringen per medarbeider og vakttype, ulike klokkeslett og ulike merknader samme dag), flere plasser uten entydig valg sperret, kladden og den publiserte planen, egne statuser og rettighetene; én transaksjon (`personal_endre_perioder`) der serveren krever bekreftelsen for overtakelse og «Erstatt» på nytt, også når en serie tar en dato med en egen annen status, et samtidig endret grunnlag som avviser alt, en plan uten endringer som ikke sendes, en serieperiode med ulike opplysninger per dag som flyttes over sin gamle plass (seriens egne dager endres bare gjennom serien, #884), og ett steg i Angre og Gjør om. Prøvd i `periodeplan.test.ts`, `periodeendring.db.test.ts`, `periodeendring.test.tsx`, `personal-aktiviteter.samtidighet.test.ts` og tilgangsmatrisen. |
| A-PER-07 | Perioden i statusboblen og dialogene (#860 D, #864; utformingen i [personal-design.md](personal-design.md) §2): «Denne dagen \| Periode» én gang over statusvalgene for alle statuser, periodemenyen med Fra/Til, klokkeslett, merknad og det som lagres, en dag i en periode med sammendraget i pillens farge og de daterte opplysningene; én inngang (`apnePeriodeendring`) for boblen og årsgestene; konsekvensdialogen med «Erstatt eksisterende statuser» / «Behold eksisterende statuser som unntak», en egen publisert vakt navngitt med dagen og «Lagre uten denne dagen» (#1159), klokkeslettvalget, «Kan ikke lagres» og overtakelsen som eget trinn med rutenettet og «Bekreft overtakelse av N Vakt 1» / «Behold andres vakter som unntak», med fokuset på trinnets tittel, aldri på «Bekreft …»; «Tilbake», «Avbryt» og en foreldet plan vist på nytt; slutten i dag, uke, år og på forsiden for alle statuser. Prøvd i `periodeflyt.test.tsx`, `periodeplan.test.ts`, `periodeendring.db.test.ts`, `statusgjentakelse.test.tsx`, `kalendervisning.test.tsx` og nettleserkontrollen (P1–P4, P9, P12–P14; GP7). |
| A-PER-08 | Musegestene i tidslinjen (#860 C, #863; over årsskiftet #894), bare med en presis peker og bare i medarbeiderradene: dra hele perioden fra hvilken som helst dag (ny start = slippdatoen regnet fra grepet, antallet viste dager beholdt med helgene skjult), håndtakene ved den logiske periodens ytterkanter (start og slutt ut og inn, minst én dag, ingen på perioder på ubestemt tid), markering av tomme celler fremover og bakover til statusvalget med datoene; den løftede, gjennomsiktige pillen, den stiplede opprinnelsen, markøren med de eksakte datoene, sammenslåing og konflikter (også overtakelse på andres rader) fra planen uten å endre data, autorulling, Escape og et vanlig klikk som åpner boblen. Prøvd i `periodegester.test.ts` og `periodegesterlag.test.tsx`. |
| A-PER-09 | Konsolideringen av eksisterende data (#865, §14.4): alle kjedene med statuser som kan gjentas, også før i dag, over helgen og årsskiftet, med de daterte opplysningene som deler; vakter, låste dager, arbeidsdager uten status og gjentakelser uten slutt står; tapsfri (innhold per registrering, unntak, revisjonsspor, kladd og publiseringer) og uendret ved omkjøring, og stopper ved ethvert avvik. Prøvd i `periodekonsolidering.db.test.ts`, med tørrkjøring i produksjonen (bare samletall). |
| A-PER-11 | En periode som én status i statusboblen (#900, §14.7): «Status for hele perioden» med periodens status valgt, en annen status med nye datoer som én operasjon (serie til serie, celler til celler og mellom dem) med daterte merknader og unntak bevart og dagene som har vært urørt, de vanlige konsekvensvalgene og overtakelsen, serveren som bare godtar at den gamle statusen erstattes innenfor det oppgitte tidsrommet (`bytter`), «Fjern perioden»/«Fjern resten av perioden», og ett steg i Angre og Gjør om. Prøvd i `periodeplan.test.ts`, `periodebytte.db.test.ts`, `statusgjentakelse.test.tsx` og nettleserkontrollen (PS1–PS2). |
| A-PER-12 | Flervalget med perioder (#900, §14.7): antallet logiske statuser med dagene bak, en hel periode som én status («Fjern 1 status?»), en delvis valgt periode med «X av N dager valgt» og «Valgte dager \| Hele perioden», en skjult helg, en periode på ubestemt tid eller utenfor det som er hentet, en blokk i en periode som gjentas, perioder og enkeltdager for flere medarbeidere samlet i én transaksjon med ett steg i Angre og Gjør om, og «Sett status» på hele perioder. Prøvd i `flervalgperioder.test.ts`, `periodeplan.test.ts`, `periodebytte.db.test.ts`, `statusredigering.test.tsx` og nettleserkontrollen (PS3–PS4). |
| A-PER-13 | Verktøylinjen i «Periode» (#923, §14.7): «Flytt» flytter hele perioden med målet valgt i kalenderen (periodens første dag på målet uansett hvilken dag som er åpnet (#926), hele den nye plasseringen markert, bare egen rad, ikke før i dag eller en periode som har begynt, unntatt for vaktplanansvarlige (#945), ikke en periode på ubestemt tid), «Slett» fjerner perioden, «Merknad» er merknaden for hele perioden fra i dag (serie, celler, en annen status og en blokk i en periode som gjentas), ingen lås eller vaktfritak; «Flytt» begynner i cellen statusen står i, også i en pille. Prøvd i `periodeplan.test.ts`, `statusgjentakelse.test.tsx`, `flytting-tastatur.test.tsx` og nettleserkontrollen (PV1–PV3, mobil i PV2). |
| A-PER-14 | Bakover i tid for vaktplanansvarlige (#945, §14.8): en ny periode som begynner før i dag, «Flytt» og dra til og fra datoer før i dag, Fra og Til bakover, «Fjern perioden» og «Status for hele perioden» for hele perioden, dag for dag og satt sammen igjen i databasen, og ett steg i Angre; en medarbeider endrer fortsatt bare fra i dag, og en periode på ubestemt tid eller som gjentas bare fra i dag. Prøvd i `periodeplan.test.ts`, `fravaersperioder.test.ts`, `periodeendring.db.test.ts`, `statusgjentakelse.test.tsx` og nettleserkontrollen (PF2). |
| A-PER-15 | En forekomst i en vanlig gjentakelse som flyttes (#945, §14.8): én dag, aldri en periode på 0 dager, og resten av serien står; valget av omfang ved dra, «Flytt» og gestene i tidslinjen; «Denne og alle fremtidige» og «Hele gjentakelsen» forskyver forekomstene like mye, bare der det går; til før i dag bare denne. Prøvd i `periodeplan.test.ts`, `statusserier.test.ts`, `statusgjentakelse.test.tsx` og nettleserkontrollen (PF3, PF4; en dag i en periode flyttes alene som før, PF6). |
| A-PER-16 | «Hva vil du redigere?» (#945, §14.8): på en dag i en periode først spørsmålet med perioden og «Hele perioden»/«Bare denne dagen», fokus på forslaget, så boblen med valget i bryteren, som kan endres; den velger side over eller under dagen på nytt etter plassen hele menyen trenger (#1039); er det ikke plass over, rulles dagen opp mot overskriftene så hele menyen får plass under uten å dekke datoene (#1111). Prøvd i `statusgjentakelse.test.tsx`, `bobletrinn.test.tsx` og nettleserkontrollen (PF1, PF7, PF5 på mobil). |
| A-PER-17 | Sammenslåingen over fridager (#951, §14.1): eksemplene i bestillingen (mandag + tirsdag, fredag + mandag, torsdag–fredag + mandag, fredag + mandag–tirsdag, torsdag–fredag + mandag–tirsdag, en uke + mandag, en uke + mandag–tirsdag, to og tre hele uker, en uttrykkelig periode fredag–mandag) og påsken; tellingen som stopper ved en fridag (en sammenslåing over en annen helg teller ikke, Kristi himmelfartsdag); en helligdag i kanten som alt har statusen, hører til oppholdet (nyttårsdagen, 1. mai, QA GP1a); hele forløpet slått sammen når kravet blir oppfylt, i hvilken rekkefølge dagene enn registreres; lagrede perioder over helgen som står; forløpene og pillene (også med helgen skjult) som normaliseringen, også når dagene regelen teller ligger utenfor det hentede; en uttrykkelig periode før i dag og Vakt 1 fredag–mandag lagret dag for dag som én periode, også etter Angre og Gjør om, i kladden og etter publiseringen, og til den siste dagen er borte (også når kladden forkastes); få oppslag per fredag/mandag-par (ytelsen). Prøvd i `perioder.test.ts`, `perioder.db.test.ts`, `periodeendring.db.test.ts`, `periodeplan.test.ts` og `kalendervisning.test.tsx`. Oppryddingen av helgene som sto (#953): helgene uten to like dager på hver side fjernet og periodene delt (fredag–mandag, mandag–søndag, torsdag–mandag, to uker og en mandag, en fredag og to uker), torsdag–tirsdag står, en ny kjøring endrer ingenting, og en periode uten slutt som ville miste en helg, stopper alt. Prøvd i `helgerydding.db.test.ts`. |
| A-PER-18 | Gjenoppretting av perioder og gjentakende statuser (#957, §14.9; kravene K-HIS-1–8 i [personal.md](personal.md) §8.7): en forkortet, forlenget, flyttet eller fjernet periode og en periode med annen status kommer tilbake som én registrering uten duplikater; nyere registreringer i perioden vises samlet og beholdes som unntak med mindre «Erstatt» velges, også en merknad, et klokkeslett eller en fjerning på en enkeltdag som fortsatt hører til perioden (i serien og før i dag), mens enkeltdager som er det eneste som skiller, gjenopprettes uten valg; unntakene perioden hadde, står; en dag knyttes til perioden igjen når det er mulig; ubestemt tid og dager før i dag; forekomst, «denne og fremtidige» og hele gjentakelsen fra i dag; overtakelse bare med bekreftelse; ett steg i Angre. Prøvd i `endringshistorikk.db.test.ts`, `historikk.test.ts`, `historikkvinduer.test.tsx` og QA EH1–EH7 |
| A-PER-19 | De samme reglene før og etter i dag (#989, §14.10): en periode før oppsettversjonen med `periodsBridgeDaysOff` er ett forløp og én pille over helgene, som i fremtiden; fridagene følger arbeidskalenderen for datoen; det periodene ellers følger, er oppsettet som gjelder nå. Prøvd i `fravaersperioder.test.ts` og `kalendervisning.test.tsx`. |
| A-PER-20 | Helgekantene, perioder forbi ett år og den samme lagringen to ganger (#1109, §14.1, §14.6, §14.9): fridagene går ut når arbeidsdagen de var bundet til, tas ut (i kalenderen, i dialogen midt i og fra slutten), kommer tilbake med den, og normalformen står etterpå; en periode som slutter i helgen, og en uttrykkelig periode står; domenet og databasen gir det samme; en periode som begynner lenger frem enn ett år, stoppes med datoen i meldingen; en dag forbi året gjenopprettes for seg; det samme møtet og den samme perioden (også på ubestemt tid) lagret to ganger gir én. Prøvd i `perioder.test.ts`, `perioder.db.test.ts`, `periodeplan.test.ts`, `periodeendring.db.test.ts` og `endringshistorikk.db.test.ts`. |
| A-PER-10 | Den samlede periodefunksjonaliteten i nettleseren (#860, sluttkontrollen i #865): én periode over helgen og årsskiftet, en vakt som periode uten serie, en arbeidsdag uten status som bryter; merknadene per dag i sammendraget og valget ved ulike merknader; «Erstatt», «Behold som unntak», «Avbryt», «Fjern unntak», delvis overlapp, nye kanter over den gamle plassen og angre/gjør om i ett steg; en plan som blir foreldet mens dialogen står, vist på nytt og lagret én gang; overtakelsen A/B/C og en udekket plass som fylles; gestene i tidslinjen (dra, håndtak, markering, autorulling, flytting over den gamle plassen, og over årsskiftet i GP5g, #894); smal skjerm med berøring og mørkt tema, dag, måned og forsiden. Prøvd i `personalgenerelleperiodernettleser.ts` (GP1–GP4, GP6) og `personalgenerelleperiodergester.ts` (GP5) i det lokale testmiljøet, med fraværs-, kalender-, gjentakelses-, forside- og aktivitetsforløpene. |

## 15. Historikk og gjenoppretting av aktiviteter (#957)

Peder 14.12.2026. Prinsippene er de samme som for statusene i kalenderen
([personal.md](personal.md) §8.7); her står det som gjelder de felles
aktivitetene. Det er ingen funksjon for å rulle tilbake flere aktiviteter
eller alt som er gjort i et tidsrom.

### 15.1 Historikken

- **Ingen ny loggføring.** Historikken leses av endringsloggen aktivitetene
  alt har (§9.5), med hele aktiviteten før og etter hver kommando.
  `_delt/personal/aktivitetshistorikk.ts` gjør føringene om til versjoner og
  hendelser og sier hva som kan gjenopprettes. Det eneste nye som lagres, er
  et merke per gjenoppretting med henvisningen til versjonen som ble valgt
  (`personal.aktivitetsgjenopprettinger`, uten innhold).
- **Aktiviteten er enheten:** alle delene og forekomstene i roten. Hver
  hendelse viser aktiviteten slik den sto etter den (tittelen, når,
  klokkeslettet, hvem den gjaldt, statusen den ga, og antallet forekomster
  som er slettet eller endret for seg), hva hendelsen endret («Klokkeslett:
  09:00–10:00 → 10:00–11:00.», «Forekomsten 29. des. er slettet.»,
  «Eierskapet er overført.»), og hvem som gjorde det og når. Den nyeste står
  øverst, merket «Slik den står nå». Beskrivelsen sies bare å være endret.
  Høyst fem forekomster nevnes hver for seg; resten telles. Feltene står ett
  sted (`FELT` i `historikktekst.ts`), så historikken og forhåndsvisningen
  viser de samme.
- **Grupperingen** er kalenderens (`samleHendelser`): endringer den samme
  personen gjør rett etter hverandre, er én hendelse til det har gått to
  minutter, med mellomleddene bak «Vis de N endringene». En hendelse som
  ender der den begynte, vises bare med «Vis også endringer som ble gjort om
  med en gang». Gjenopprettinger og overføringer av eierskapet står alltid
  for seg. En angring vises som «Angret» eller «Gjort om» når loggen viser
  hvilken det var, ellers som «Angret eller gjort om».
- **Eldre data.** Loggen har ført hele aktiviteten før og etter siden
  aktivitetene kom (4.12.2026), så alt som er oppbevart, kan gjenopprettes.
  Aktiviteten slik den sto før den eldste føringen som er oppbevart, vises
  uten hvem og når. Ingenting konstrueres.
- **I den samlede endringshistorikken.** «Endringshistorikk» i kalenderen
  ([personal.md](personal.md) §8.7) viser endringene av aktivitetene i den
  samme lista som statusene, etter når de ble gjort
  (`personal_aktivitetsendringer`, føringene i tidsrommet på tvers av
  aktivitetene). Hendelsene er de samme som historikken for hver aktivitet
  viser, og raden sier hva som ble endret, datoene det gjelder, og hvem som
  gjorde det når. Filtrene der gjelder aktivitetene som statusene:
  «Aktiviteter» er et eget valg under «Hva», «Endring» skiller opprettet,
  endret, slettet og gjenopprettet, «Utført av» er den samme personen enten
  hen endret en status eller en aktivitet, «Medarbeider» gir aktivitetene
  medarbeideren er i målgruppen for (med stillingen hen har nå), og «Gjelder
  datoene» ser på datoene endringen gjelder: forekomstene når bare de er
  endret, ellers hele aktiviteten fra den første dagen til den siste, slik
  den var og slik den ble (`endringsomrade`). «Vis historikk» i raden åpner
  historikken for aktiviteten over oversikten; en gjenoppretting derfra
  lukker begge vinduene og står i kalenderens angreliste. Historikken står
  åpen mens oversikten hentes på nytt etter en endring (like langt tilbake
  som den var hentet, #964), og gjenopprettingen sendes med revisjonen
  aktiviteten har da. Er aktiviteten ikke lenger med i det som er hentet,
  lukkes historikken og åpner seg ikke igjen av seg selv.
- **Hentes ved behov.** Historikken hentes når vinduet åpnes, de slettede
  aktivitetene når lista åpnes, og endringene i oversikten når den åpnes, for
  tidsrommet den viser; ingenting av det hentes med kalenderen eller fanen
  ellers.

### 15.2 Gjenopprettingen

- **En ny, vanlig kommando.** `personal_gjenopprett_aktivitetsversjon`
  setter aktiviteten tilbake til en versjon i loggen, og
  `personal_gjenopprett_aktivitetsforekomst` én forekomst. Begge låser roten
  og krever revisjonen brukeren så: er aktiviteten endret siden
  forhåndsvisningen, lagres ingenting (`PT409`), og forhåndsvisningen regnes
  på nytt. Innholdet kontrolleres som ved en vanlig lagring (målgruppen,
  kategorien og retten til å la aktiviteten gi andre en status), og roten må
  henge sammen etterpå. Gjenopprettingen er én føring i loggen
  (`gjenopprettet`) med merket, alt eller ingenting, ett steg i Angre og
  Gjør om, og dørklokken ringer som ved andre endringer.
- **Omfanget.** Bare det som endrer noe, tilbys: hele aktiviteten slik den
  var, eller én forekomst (som igjen følger serien, slettes eller endres for
  seg, slik den var i versjonen). Er én forekomst det eneste som skiller
  versjonen fra nå, er det den som gjenopprettes, uten spørsmål om omfang.
  Høyst fem forekomster tilbys hver for seg, de kommende først; er flere
  ulike, sier forhåndsvisningen det, og «Hele aktiviteten» tar med alle. En
  serie uten slutt gjenopprettes som regelen, aldri som en liste av
  forekomster. En forekomst som står for seg selv (løst ut ved en deling
  eller overføring, §9.3), endres der og ikke herfra. En forekomst tilbys
  bare når datoen er en forekomst etter regelen aktiviteten har nå, og var
  det etter regelen den hadde i versjonen: er regelen endret imellom, fantes
  ikke forekomsten da, og det er hele aktiviteten som gjenopprettes. Databasen
  avviser det samme (`22023`).
- **Slettede aktiviteter** (`personal_slettede_aktiviteter`): aktivitetene
  som er slettet i sin helhet, slik de sto, så lenge loggen har dem. De
  gjenopprettes med forhåndsvisningen, eller åpnes i historikken for å
  hente en eldre versjon. En aktivitet kan ikke gjenopprettes til en versjon
  der den ikke fantes; det er en sletting, og gjøres som det.
- **Eierskapet endres aldri.** Aktiviteten kommer tilbake med eierne den har
  nå, og en slettet aktivitet med eierne den hadde da den ble slettet. Er
  eierskapet overført etter versjonen, kan hele aktiviteten ikke settes
  tilbake til den, og historikken sier det.
- **Statusen aktiviteten gir** (§12.3) stemmes av når gjenopprettingen er
  lagret, som ved enhver annen endring: de aktiviteten gjelder, får statusen
  igjen de dagene den varer, mens en egen status, «Slå av for meg» og
  rekkefølgen mellom aktiviteter står. Forhåndsvisningen sier hva som skjer
  med statusen før brukeren bekrefter.
- **Forhåndsvisningen** er en kort bekreftelse: spørsmålet («Gjenopprett
  aktiviteten?», «Gjenopprett forekomsten?», «Gjenopprett den slettede
  aktiviteten?»), aktiviteten slik den var, valget av omfang bare når det er
  flere, «Dette endres» med linjene fra nå til da, og konsekvensene.

### 15.3 Tilgang og personvern

- **De samme som administrerer aktiviteten:** eieren og den lokale
  administratoren (§3.3). Vaktplanansvarlige har ingen særrett. Den som eier
  en del av en serie, ser og gjenoppretter bare sine deler; ingenting vises
  som hen ikke kunne se før.
- **En slettet aktivitet** kan leses og gjenopprettes av den som eide den da
  den ble slettet, og av den lokale administratoren. For alle andre finnes
  den ikke (`P0002`), og lista over slettede er tom.
- **I den samlede endringshistorikken** ser den lokale administratoren
  endringene av alle aktivitetene i fagmiljøet. Andre som har oversikten,
  altså vaktplanansvarlige, ser bare endringene av delene de selv eier (eller
  eide da aktiviteten ble slettet), de samme føringene som historikken for
  hver av aktivitetene gir dem. Det er databasen som avgjør det
  (`personal.leser_aktivitetshistorikk`, den samme regelen for begge
  inngangene); antallet og filtrene regnes bare av det den innloggede får.
  Uten aktivitetene i fagmiljøet hentes og vises ingenting om dem.
- **Ingen nye personopplysninger.** Merket for en gjenoppretting har bare
  henvisningen til føringen og omfanget. Det kan ikke endres, følger
  føringen det hører til, og fjernes med den når loggens oppbevaringstid på
  12 måneder er ute ([personal-oppbevaring.md](personal-oppbevaring.md)).
  Kontoen i loggen nulles ved kontosletting som før.

| ID | Fasit / krav |
| --- | --- |
| A-AKT-HI-01 | Historikken for en aktivitet: versjonene nyest først med den gjeldende merket, hva hver hendelse endret (feltene, forekomstene, delene og eierskapet), hvem og når; grupperingen ved to-minuttersgrensen og ved en annen person, en hendelse som ender der den begynte, angring og gjør om. Prøvd i `aktivitetshistorikk.test.ts`, `aktivitetsfane.test.tsx` og QA AH1. |
| A-AKT-HI-02 | En tidligere versjon gjenopprettes som én loggført kommando med merket for versjonen, og angres og gjøres om som ett steg; en revisjon som er endret, gir `PT409` uten at noe lagres, og forhåndsvisningen regnes på nytt; en versjon som står slik alt, eller der aktiviteten ikke fantes, avvises. Prøvd i `aktivitetshistorikk.db.test.ts`, `aktivitetsfane.test.tsx` og QA AH3. |
| A-AKT-HI-03 | Én forekomst gjenopprettes for seg (følger serien igjen, slettet eller endret for seg), som én føring; uten spørsmål om omfang når den er det eneste som skiller; en forekomst som står for seg selv, ikke finnes i serien, eller ikke var en forekomst etter regelen i versjonen, tilbys ikke og avvises. Prøvd i `aktivitetshistorikk.db.test.ts`, `aktivitetshistorikk.test.ts`, `aktivitetsfane.test.tsx` og QA AH2. |
| A-AKT-HI-04 | En slettet aktivitet står i lista for den som eide den og for den lokale administratoren, og gjenopprettes med den samme eieren, med serien, unntakene og målgruppen den hadde; lista hentes først når den åpnes. Prøvd i `aktivitetshistorikk.db.test.ts`, `aktivitetsfane.test.tsx` og QA AH4. |
| A-AKT-HI-05 | Eierskapet endres aldri: en versjon fra før en overføring kan ikke gjenopprettes for dagene som har fått en annen eier, og historikken sier det; eieren av en del ser og gjenoppretter bare sin del. Prøvd i `aktivitetshistorikk.db.test.ts` og `aktivitetshistorikk.test.ts`. |
| A-AKT-HI-06 | Statusen en aktivitet gir, kommer tilbake for dem den gjelder når aktiviteten gjenopprettes, og en egen status og «Slå av for meg» står; forhåndsvisningen sier det. Prøvd i `aktivitetshistorikk.db.test.ts`, `aktivitetshistorikk.test.ts` og QA AH4. |
| A-AKT-HI-07 | Tilgangen: en kollega, en vaktplanansvarlig uten eierskap og en fra et annet fagmiljø får verken historikken, de slettede aktivitetene eller gjenopprettingen; merket kan ikke endres, og følger føringen når loggen ryddes. Prøvd i `aktivitetshistorikk.db.test.ts`, tilgangsmatrisen og QA AH6. |
| A-AKT-HI-08 | Historikken fra aktivitetsvinduet i kalenderen, med gjenopprettingen i kalenderens angreliste; smal berøringsskjerm og mørkt tema uten sidelengs rulling og med trykkflater på minst 44 px. Prøvd i `aktivitetsfane.test.tsx` og QA AH5 og AH7 (`personalaktivitetshistorikk.ts`). |
| A-AKT-HI-09 | Den samlede endringshistorikken viser endringene av aktivitetene i den samme lista som statusene, nyest først, med hva som ble endret, datoene det gjelder og hvem; filtrene «Hva», «Endring», «Utført av», «Medarbeider» og «Gjelder datoene» gjelder dem; «Vis historikk» åpner historikken for aktiviteten, og en gjenoppretting derfra lukker vinduene og står i kalenderens angreliste; sidene henger nøyaktig sammen, også for endringer i det samme millisekundet. Hentes lista på nytt etter en endring, hentes den like langt tilbake som den var hentet, og historikken som står åpen for en aktivitet, blir stående (#964). Uten aktivitetene i fagmiljøet hentes ingenting om dem. Prøvd i `aktivitetshistorikk.test.ts`, `historikkvinduer.test.tsx`, `aktivitetshistorikk.db.test.ts` og QA AH8, AH10 og AH11. |
| A-AKT-HI-10 | Tilgangen i oversikten: den lokale administratoren får føringene for alle aktivitetene; en vaktplanansvarlig og andre bare endringene av delene de eier, også etter en sletting og ikke etter en overføring fra dem; et annet fagmiljø og et fagmiljø uten aktivitetene gir ingenting (`P0002`); et søk over 92 døgn eller med ukjente felt avvises (`22023`). Prøvd i `aktivitetshistorikk.db.test.ts`, tilgangsmatrisen og QA AH9. |
