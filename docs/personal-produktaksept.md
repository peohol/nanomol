# Produktaksept av personalkalenderen (P7)

Den samlede produktaksepten i [personal.md](personal.md) §8.11 (P7) tas i deler:
P7a (P2–P4c), P7b, den avsluttende tekniske kontrollen av alt som er slått
sammen, P7c (forbedringene etter den første praktiske prøvingen) og den
praktiske produktaksepten 1.–3. desember 2026. Status ved avslutningen av
utviklingsfasen, og det som gjenstår før en pilot, står samlet i
[P7 – praktisk produktaksept og avslutning](#p7--praktisk-produktaksept-og-avslutning-672).
Dette dokumentet er kontrollen av det som er slått sammen, mot
[akseptmatrisen](personal-akseptmatrise.md) og de tekniske kriteriene (`K-…`) i
personal.md §8. Bare syntetiske medarbeidere, i testdatabasen, Sandkasse og det
lokale testmiljøet ([qa-testmiljo.md](qa-testmiljo.md)).

Produktaksept er ikke godkjenning for bruk med reelle opplysninger (§3.4, §5):
den samlede P7 krever i tillegg avklaringen med ansvarlig virksomhet og Peders
ja.

## P7a – P2 til P4c (#639)

Kontrollert 29.11.2026 mot `main` på `fa48c5f` (P4c). P4d (#637) ble slått
sammen etterpå (`425816e`). Den negative tilgangskontrollen under omfatter
også handlingene P4d la til i endepunktet. Resten av P4d, og P5 og P6,
kontrolleres når de er slått sammen.

### Slik er det kontrollert

| Hva | Resultat |
| --- | --- |
| Testene for personalfunksjonene (`src/__tests__/personal/`, tilgangskatalogen, systemrettighetene og medlemskapet) | Grønne: 957 tester før P7a, og de nye under |
| Samtidigheten mot ekte Postgres 17 (`personal.samtidighet.test.ts`, K-DAT-3, K-DAT-6) | Grønne: 47 tester |
| Nettleserkontrollen av kalenderen (`personalkalendernettleser.ts`, K1–K16) | Grønne |
| Nettleserkontrollen av inngangen, skjermingen og Medarbeidere (`personalnettleser.ts`, P1–P11) | Grønne etter rettingen av P4 (under) |
| **Ny:** den samlede negative tilgangskontrollen (`tilgangsmatrise.test.ts`) | Grønn, se under |
| **Ny:** fordelingen med et helt år (`ytelse.test.ts`) | Grønn, se under |
| **Ny:** kalenderen med et helt år i nettleseren (`personalytelse.ts`, Y1–Y5) | Grønn etter rettingen av statusboblen, se under |

### Negativ tilgangskontroll (§3.3, K-SKJ-3, K-TIL-1–3, A-TIL-04)

`tilgangsmatrise.test.ts` finner funksjonene i databasen selv: hver
`public.personal_*`-funksjon og hver funksjon med kontrollen `personal`. En ny
funksjon som ikke er prøvd der, gjør testen rød. I dag er det 17 funksjoner
nettleseren kan kalle og 2 bare tjenesterollen når.

Hver funksjon kalles med gyldige argumenter i to aktiverte fagmiljøer: et som
ikke er testmiljø (med syntetisk godkjenning) og Sandkasse.

- **Rollene under det funksjonen krever** (kollega, vaktplanansvarlig, og en
  tidligere vaktplanansvarlig som er meldt inn igjen og står som kollega) får
  42501.
- **Alle utenfor** får 42501 eller «finnes ikke» (P0002). Det gjelder lokal
  administrator og vaktplanansvarlig i et annet aktivert fagmiljø, en
  systemarkitekt uten medlemskap, et tidligere og et invitert medlem, og en
  som er logget ut.
- **Ingenting endres:** ingen tabell i skjemaet `personal` er endret etter
  forsøkene.
- **Den laveste rollen som skal ha funksjonen**, får et svar med de samme
  argumentene, og kallet virker: svaret er det ventede, og de ventede tabellene
  endres (en funksjon som bare leser, endrer ingenting). Bevisste
  forretningsfeil (feil antall udekkede ved publisering, en eldre revisjon av
  kladden eller oppsettet) gir akkurat sin feil og endrer ingenting.

Utenfor et testmiljø får hver rolle «finnes ikke» fra «Vis som», også lokal
administrator, og ingenting endres. En kollega kan ikke vise seg som
vaktplanansvarlig.

For forslaget gjelder dette:

- Funksjonene bare tjenesterollen når, avviser alle innloggede.
- Tjenesterollen gir grunnlaget og lagrer bare for en bruker som redigerer
  kalenderen i fagmiljøet: rollene under får 42501, alle utenfor 42501 eller
  «finnes ikke».
- Endepunktet `api/personal-fordeling` avviser de samme personene før
  tjenesterollen brukes, for hver handling: forslaget, vurderingen av en plass
  og vaktbelastningen. Svaret er akkurat det ventede: 403 for en rolle under,
  404 for alle utenfor og 401 for den som er logget ut. Ingen tjenestekall
  gjøres, og ingenting endres. For vaktplanansvarlig endrer vurderingen og
  belastningen ingenting, og forslaget endrer kladden. En ny handling i
  endepunktet må få en rad i testen.

To tilstander prøves for alt over, også tjenestefunksjonene og hver handling i
endepunktet:

- **«Vis som» i Sandkasse:** lokal administrator som kollega får 42501 fra hver
  funksjon som krever mer, også tjenestefunksjonene kalt direkte med den samme
  brukeren, og 403 fra hver handling i endepunktet uten noe tjenestekall. Som
  vaktplanansvarlig får lokal administrator det kollegaen ikke får (grunnlaget og
  belastningen), så avvisningen gjelder rollen. Ingenting endres.
- **Personal av i fagmiljøet:** hver rolle, også lokal administrator, får
  «finnes ikke» fra hver funksjon og tjenestefunksjon, og 404 fra hver handling
  i endepunktet uten noe tjenestekall. Ingenting endres.

Nettleseren har ingen rettigheter i skjemaet `personal`. Testen ble prøvd mot
en svekket rolle (kollega med `editPeople`), mot feil argumenter for den
laveste rollen og mot et endepunkt uten rollekontrollen, og ble rød hver gang.

**Funn:** ingen hull.

### Ytelse (K-DAT-6, A-FOR-13)

Sandkasse ble fylt med 30 syntetiske medarbeidere og en status de fleste
hverdager i hele året. Tallene er fra skymaskinen og et produksjonsbygg mot
den lokale databasen. Kjøringen berører bare sine egne rader: medarbeiderne
har en egen kode for kjøringen, og bare de fjernes. Publisert omfang og
administratorens «Vis som» leses før første endring og settes tilbake nøyaktig,
også når oppsettet feiler. Y6 kontrollerer at Sandkasse og «Vis som» er som
før. Dette er prøvd med en medarbeider med samme navnestart som fantes fra
før, en rest etter en avbrutt kjøring, et aktivt «Vis som», en feil i
oppsettet, og publisert omfang uten rad, med en rad uten dato og med en dato.
Rester etter avbrutte kjøringer fjernes bare når det bes om det, i et eget
punkt.

| Måling | Resultat | Frist |
| --- | --- | --- |
| Året hentes fra databasen (`personal_kalender`, 30 medarbeidere) | 0,5–0,6 s i nettleseren; under 1 s i Postgres 17-testen | 1 s (K-DAT-6) |
| Helåret tegnet med 11 680 celler, fra ny innlasting | 2,3–2,8 s | 4 s |
| Bytte til helår med hurtigtasten | 1,5–1,8 s | 2,5 s |
| Statusboblen åpnes fra en celle i helåret | 0,19 s (0,36 s før rettingen) | 0,5 s |
| Bunnarket åpnes på smal skjerm | 0,18 s (0,37 s før rettingen) | 0,5 s |
| Ett steg med piltastene i helåret | 0,1–0,15 s | 0,3 s |
| Dag, uke og måned | under 0,3 s | 2,5 s |
| Forslag for 366 dager med 30 medarbeidere og et år med vakter bak, «Fordel på nytt» og «Fyll hull» | 2,7–2,9 s, alle de harde kravene holder | 20 s (en tredjedel av tidsgrensen på 60 s) |

Helåret er tregest å tegne første gang, men innenfor fristen. Blir det et
problem med flere medarbeidere, er det neste tiltaket å tegne bare de synlige
ukene.

### Mobil, tastatur, berøring og tema (A-NY-16, K-UI-2, K-UI-3)

Disse er kontrollert i nettleseren:

- dag, uke, måned og helår i lyst og mørkt tema (K12);
- smal skjerm med berøring, med dagsvisningen og boblen som bunnark (K11);
- Vaktfordeling på smal skjerm og i mørkt tema (K15);
- Medarbeidere på smal skjerm (P11);
- helåret og dagsvisningen med et helt år på smal skjerm, i lyst og mørkt
  tema (Y5);
- hele arbeidsforløpet med bare tastatur (K2, K7) og med berøring (K6, K11).

Ingen side ruller sidelengs. To ting gjelder appen som helhet og ikke
kalenderen: versjonsmerket og den flytende knappen nederst ligger over
kalenderen på smal skjerm.

### Rettet i P7a

- **Statusboblen i helåret var treg med et helt år:** rutenettet ble tegnet på
  nytt hver gang boblen ble åpnet eller lukket. Nå tegnes det bare på nytt når
  det det viser, endres. Det halverer ventetiden.
- **I dag beholder medarbeiderraden** (A-DAG-03, personal-design.md §4,
  «Bevar valgt medarbeiderrad der mulig»). Før gikk I dag og T alltid til
  datoen i hodet. Nå fokuserer de cellen i dag til medarbeideren som sist
  hadde fokus, når den vises. Fokuseringen skjer én gang, når cellen er
  tegnet. Senere navigasjon, et nytt døgn eller en ny innlasting tar ikke
  fokus fra en annen kontroll (det gjorde den før, etter første I dag).
- **Nettleserkontrollen P4 var foreldet:** den ventet bare fanene Kalender og
  Medarbeidere, fra før Vaktfordeling kom i P4b. Nå venter den alle tre, og en
  ny fane (som Mine vakter i P5) gjør den ikke rød. P5b kontrollerer også at
  Vaktfordeling forsvinner for en kollega.

### Akseptmatrisen rad for rad

Statusen er for det som er slått sammen. «P4d», «P5» og «P6» betyr at raden
hører til et trinn som ikke er slått sammen ennå. Hvor hver gruppe er bygd og
prøvd, står i akseptmatrisen under «Gjennomføring i OUSFAR».

| Gruppe | Oppfylt | Står igjen eller avvik |
| --- | --- | --- |
| STA | A-STA-01–12 | — |
| KAL | A-KAL-01–09 | — |
| DAG | A-DAG-01, 02, og 03 (rettet i P7a) | — |
| BOB | A-BOB-01–06 | Informasjonsboblen på forsiden i A-BOB-01 hører til P5 |
| MRK | A-MRK-01–07 | — |
| OVT | A-OVT-01–03 | — |
| FLY | A-FLY-01–09 | — |
| FLT | A-FLT-01–04 | — |
| ANG | A-ANG-01–04; A-ANG-05 er utgått | — |
| MED | A-MED-01–05 | — |
| REG | A-REG-01–03 og 05 (oppsettet er data per fagmiljø, versjonert, og gamle registreringer omskrives aldri) | **A-REG-04 og A-REG-06: ingen brukerflate for reglene.** Oppsettet kan bare endres gjennom databasen (`personal_lagre_oppsett`). Det finnes ingen side der lokal administrator ser statuskatalogen med kolonnen «Vaktfritak», endrer bemanningsbehov og vekter, og ser virkningen før lagring (domenets `ruleImpact` finnes, men brukes ikke). Ingen av trinnene P4a–P4c tok det med. Bygges nå som P4e (#645) |
| VAN | A-VAN-01–03 | A-VAN-04: årsaken i «Vis vurdering» hører til P4d |
| FRI | A-FRI-01–06 | — |
| FOR | A-FOR-01–19 (motoren med testene fra prototypen; A-FOR-13 målt over) | — |
| PUB | A-PUB-01–06, 08 og 10 | A-PUB-07 hører til P4d. Den delen av A-PUB-09 som gjelder å revidere varsler og påminnelser, hører til P6 |
| FKL | — | A-FKL-01–02 hører til P4d |
| BEL | — | A-BEL-01–05 hører til P4d |
| TIL | A-TIL-01–04, med den samlede negative kontrollen over | — |
| PER | A-PER-01–02; A-PER-03 er ikke aktuelt (ingen import) | — |
| FAS | A-FAS-01–11 (navngitte tester; 01–05 og 07 også gjennom endepunktet og databasen) | — |
| NY | A-NY-01, 03, 04, 06, 07, 12–14, 16–20 | A-NY-02: se merknad 1 under. A-NY-05: tilgangen og planleggingen stopper, men varslene hører til P6. A-NY-08: varselet ved endring hører til P6. A-NY-09 og 10 hører til P5, og A-NY-11 til P6. A-NY-15 kontrolleres samlet i P7 |
| UX | A-UX-01–04 og 06 | A-UX-05 (avatarene på forsiden) hører til P5 |

De tekniske kriteriene i §8, slik de er dokumentert for P2–P4c. «Delvis» betyr
at en del av kriteriet er prøvd og resten hører til et annet trinn eller
mangler.

| Kriterium | Status | Avgrensning |
| --- | --- | --- |
| K-SKJ-1–5, 7–10 | Oppfylt | — |
| K-SKJ-6 | Avvik | Bryteren slås på uten kodeendring, men godkjenningen for et fagmiljø er en migrasjon (merknad 1) |
| K-TIL-1–6 | Oppfylt | Med den samlede negative kontrollen over |
| K-TIL-7 | Oppfylt for P4c | Forslaget, kladden og historikken. Vurderingen og belastningen fra P4d er prøvd i #637 og i endepunktet over |
| K-MED-1, 2, 4–6 | Oppfylt | — |
| K-MED-3 | Delvis | Avsluttet medlemskap fjerner fra planleggingen og stopper tilgangen samme dag, uten å skrive om historikken. Varslene hører til P6 |
| K-KON-1, 2, 4, 5 | Oppfylt | — |
| K-KON-3 | Delvis | Et nytt oppsett gjelder fra dagen det lagres, og tidligere dager vurderes etter oppsettet som gjaldt da. **Konsekvensen vises ikke før lagring**: det finnes ingen brukerflate for reglene (A-REG-04, merknad 2) |
| K-DAT-1–6 | Oppfylt | K-DAT-3 mot Postgres 17, K-DAT-6 målt over |
| K-KLA-1 | Delvis | Kladden finnes bare i planleggerflatene, og ikke i kollegers API-svar. Dagen i dag, Mine vakter, ordinær statistikk og varsler hører til P5 og P6 |
| K-KLA-2–7 | Oppfylt | — |
| K-KLA-8 | Delvis | Bare den siste publiseringen, grensen på 24 timer, senere endringer, en nyere vakt etter grensen og tilgangen er prøvd. Dager som er passert siden publiseringen, er ikke prøvd særskilt, og varslene hører til P6 |
| K-UI-1 | Står igjen | Hele matrisen tas i den samlede P7 |
| K-UI-2, 3 | Oppfylt for P3–P4c | Kontrollert over |
| K-UI-4 | Står igjen | P5 |
| K-VAR-1–4 | Står igjen | P6 |

### Kartlagt, ikke aktivert

- **Profilbilder (§3.4, B1, A-UX-05):** kalenderen viser bare initialer
  (`Avatar` i `deler.tsx`). Ingen profilbilder hentes eller vises i
  personalfunksjonene. Det avgjøres i avklaringen med virksomheten (§8.13).
- **Låseskjermen (§3.4, B7):** P2–P4 sender ingen varsler.
- **#601, føringer bare for systemarkitekter:**
  - alle føringer for kalenderen fra P3 av har `bareSystemarkitekter`;
  - én føring fra P2a («Grunnlaget for personalkalenderen er lagt inn, ikke
    slått på») og føringene fra planarbeidet nevner kalenderen og vaktplanen
    for alle;
  - §8.3 lar føringene fra før feltet stå, så de er ikke endret;
  - når kalenderen tas i bruk, skrives én ny føring for alle (P7).

### Merknader til Peder

1. **Aktivering uten kodeendring (K-SKJ-6, A-NY-02).** Bryteren slås på i
   appen. Godkjenningen for et bestemt fagmiljø
   (`public.funksjonsgodkjenninger`) føres derimot inn med en egen migrasjon
   (§8.3), og det er en kodeendring, om enn bare én rad. Slik er det vedtatt i
   §8.3. Kriteriet bør enten leses slik, eller endres når aktiveringen
   planlegges.
2. **Brukerflaten for reglene mangler** (A-REG-04, A-REG-06 og den delen av
   K-KON-3 som gjelder å vise konsekvensen før lagring; bygges i P4e, #645). Til den
   finnes, endrer bare en utvikler oppsettet i et fagmiljø.

## P7b – avsluttende teknisk produktaksept (#659)

Kontrollert 30.11.2026 mot `main` på `b206abb` (P4e), med P4d, P5, P6, P4e og
designjusteringene #646–#653 slått sammen. P7b bygger på P7a og kontrollerer
det P7a lot stå, et sammenhengende arbeidsforløp i databasen og i nettleseren,
og hele matrisen på nytt (K-UI-1). Alt med syntetiske medarbeidere.

### Slik er det kontrollert

| Hva | Resultat |
| --- | --- |
| Hele testsuiten (`npm test`) | Grønn: 409 testfiler og 9 913 tester med P7b (405 og 9 867 før) |
| Samtidighet mot ekte Postgres 17 (`personal.samtidighet.test.ts`) | Grønn: 63 tester (47 i P7a; nye fra P4d, P6 og P4e) |
| Den negative tilgangskontrollen (`tilgangsmatrise.test.ts`) med funksjonene fra P4d, P6 og P4e | Grønn |
| Fasitene (`fordelingsfasit.test.ts`, `allocation/`, `fagmiljo-kkon2.test.ts`) | Grønne, A-FAS-01–11 |
| Fortolkningen (74 testfiler, 1 981 tester, se under) | Grønn og upåvirket |
| `npm run build` | Grønn, innloggingsveggen står |
| **Ny:** arbeidsforløpet i databasen (`arbeidsforlop.test.ts`) | Grønn, 10 steg, se under |
| **Ny:** arbeidsforløpet i nettleseren (`personalarbeidsforlop.ts`, A1–A18) | Grønn etter rettingen av «Udekket» for kolleger |
| Nettleserkontrollene: Medarbeidere og skjermingen (P1–P11), kalenderen (K1–K18), forsiden (F1–F5), kalendervarslene (K1–K15), chatvarslene (V1–V8) | Grønne. K15 i kalendervarslene var ustabil på grunn av selve kontrollen (den så etter kontoknappen før appen var tegnet), og venter nå |
| Ytelsen i nettleseren (`personalytelse.ts`, Y1–Y6) | Se «Ytelse» |

### Arbeidsforløpet med syntetiske medarbeidere (§5)

**I databasen** (`src/__tests__/personal/arbeidsforlop.test.ts`): et syntetisk
fagmiljø som ikke er testmiljø, der hver medarbeider har sin egen konto: en
lokal administrator, en vaktplanansvarlig og fem kolleger med ulike
kvalifikasjoner (én uten). Stegene bygger på hverandre, gjennom de samme
kommandoene og det samme serverendepunktet som appen:

1. Kollegene registrerer selv tilgjengeligheten fremover: Ferie over flere
   dager med flervalg, Ønske om fri, Forskning og Borte som deltidsfri, og slår
   på påminnelser og varsel ved endring (A-NY-17, A-NY-18, A-NY-11).
2. Vaktplanansvarlig lager forslaget: en kladd uten tall for forventet antall,
   ingen vakt på en dag med egen status, bare til kvalifiserte og én per dag,
   én udekket plass med årsaken. Kollegene får verken kladden, forslaget eller
   varsler (A-PUB-01, 02, 08, K-KLA-1, K-KLA-6, A-FRI-04, K-VAR-2).
3. Manuell justering: to vakter byttes samme dag i én endring, og én låses
   (A-PUB-04).
4. En kollegas egen status på en dag med kladdevakt gir konflikt; publiseringen
   avvises til «Oppdater» har reparert med én endring, mens låsen og byttet
   står (A-NY-20, K-KLA-2–4, A-PUB-03, A-FOR-14).
5. Publiseringen krever bekreftelse av den udekkede plassen. Kollegene ser
   vaktene, og antallet de kan lese ut, er det samme som i vaktbelastningen
   (K-KLA-7, A-BEL-05, A-PUB-07).
6. Påminnelsene planlegges for egne publiserte vakter, og endringsvarselet går
   bare til den som valgte det (K-VAR-1, K-VAR-2, B10).
7. **Vaktbytte** etter publisering: to publiserte vakter byttes i én endring.
   Påminnelsene flyttes til den som har vakten nå, og vakten teller for
   riktig person (A-FOR-18, A-ANG-02).
8. Negative tilfeller: status på egen publisert vakt, å tildele seg vakt, å
   endre andres status, et bytte til en som ikke er kvalifisert, og alle
   planleggerkallene som kollega: avvist, og ingenting endres (B15, A-TIL-02,
   A-PUB-08).
9. Tilbaketrekking: bare den siste publiseringen og bare uten senere endringer;
   påminnelsene for vaktene som trekkes tilbake, avlyses, og de andre står
   (A-PUB-09, K-KLA-8).
10. En kollega slutter: ute av den fremtidige planleggingen og kladden, uten
    tilgang og påminnelser, og historikken står (A-NY-05, K-MED-3, K-VAR-3).

Forløpet er også prøvd med startdagen flyttet 8–30 dager frem (alle ukedager
og over julen).

**I nettleseren** (`src/__tests__/qa/personalarbeidsforlop.ts`, A1–A18, i
Sandkasse i det lokale testmiljøet, med «Vis som»): kollegaen registrerer
Ferie med flervalg og Ønske om fri; vaktplanansvarlig lager forslag, ser
kladden stiplet, overtar en vakt i kladden, åpner «Vis vurdering» og
vaktbelastningen og publiserer; kollegaen ser vaktene i kalenderen, «Mine
vakter» og «Dagen i dag», uten kladd; et vaktbytte med «Bytt vaktdager» og
Angre; varselvalgene lagres og står etter ny innlasting. Hele forløpet går én
gang med mus, én gang med **bare tastaturet** (også publiseringen og byttet
med «Flytt», piltastene og Ctrl+Z) og én gang på **smal skjerm med berøring**
i lyst og mørkt tema, også flytting med langt trykk og dra, «Vis vurdering»,
vaktbelastningen og påminnelsesvalgene. Ingen side ruller sidelengs. Perioden
er mandag–fredag i den første hele arbeidsuka etter i dag uten helligdag og
innenfor én måned (`arbeidsuke.ts`, testet for alle ukedager, helligdager og
månedsskifter), så kjøringen ikke avhenger av datoen. Skriptet berører bare
det det selv legger inn, også etter et avbrudd midt i (kladden og
kladdcellene fjernes eksplisitt; prøvd med `QA_AVBRYT_ETTER=A2`), og A18
kontrollerer at Sandkasse er som før. Står det en kladd i Sandkasse fra før,
begynner ikke kjøringen, og kladden står urørt (prøvd). Hver gjennomgang
begynner med administratorens påminnelser i Sandkasse fjernet og
påminnelsene og endringsvarselet av, uansett hva administratoren hadde fra
før; ryddingen setter valgene tilbake (prøvd med begge på og to påminnelser
fra før, etter en hel kjøring og etter et avbrudd). Hver gjennomgang begynner
også uten registreringer (dermed uten låste) og uten datolåser i Sandkasse
D0–D4, så forslaget lages for en tom uke og A15 flytter til en tom dag; det
som sto der fra før, settes tilbake og kontrolleres i A18 (prøvd med Forskning
hos Alma D1 og en låst vakt og en datolås D0 fra før, etter en hel kjøring og
etter et avbrudd etter A15). Før noe endres, kontrollerer skriptet
testforutsetningene: ingen kladd i Sandkasse, oppsettet som gjelder hver dag
D0–D4, er pilotoppsettet (versjon 1, som `*_personal_utproving.sql` lager), og
medarbeiderne som er med i perioden, er de syntetiske derfra, med hele
perioden, de samme kvalifikasjonene og uten vaktandel. Er en ikke oppfylt,
begynner ikke kjøringen, den sier hvilken, og ingenting endres (prøvd med
Almas kvalifikasjoner for Vakt 1 og Vakt 2 fjernet). Smal skjerm går med
**bare berøring**: menyen, fanene, visningsbryteren, «I dag» og «Neste»,
sløret som lukker bunnarket, «Lukk» i vurderingen og bryterne trykkes der de
står, uten adresser, taster eller programmatiske klikk. Bare «Vis som»
(prøvingens rollebytte) og datofeltene i forslaget settes som felt.

### Rettet i P7b

- **Besatte vakter sto som «Udekket» for kolleger.** Lesemodellen gir
  kvalifikasjonene bare dem som planlegger (`personal_grunnlag`). Appen regnet
  derfor hver vakt som ugyldig for en kollega, så «Dagen i dag» viste «Vakt 1 –
  Udekket» med navnet rett under, og datoene i kalenderen var merket
  «Udekket». Det gjaldt alle med rollen kollega, ikke bare «Vis som». Nå sier
  kalenderen (`personal_kalender`) selv fra, for roller som ikke får
  kvalifikasjonene, når en registrering står på en medarbeider som ikke er
  kvalifisert for statusen den dagen (`ukvalifisert`), etter kvalifikasjonene
  slik de er lagret nå (migrasjonen `*_personal_dekning_for_kolleger.sql`).
  Appen regner dekningen ut fra dette flagget og ingenting annet. En kollega
  ser derfor de samme udekkede plassene som vaktplanansvarlig, også når en
  kvalifikasjon er avsluttet etter publiseringen, uten å få periodene,
  historikken eller fritaket. Tilgangen og fordelings- og publiseringsreglene
  er uendret. Funnet i A6, A12 og A17. Testene (`dekningkolleger.test.ts`, mot
  databasen, og `kalenderdata.test.ts`) viser begge rollene på forsiden og i
  kalenderen for en ordinær gyldig vakt, en reelt tom plass, en publisert vakt
  med senere avsluttet kvalifikasjon (udekket for begge), en historisk gyldig
  vakt og en upublisert dag, og at serveren ikke gir kalenderen uten tilgang.
  En kalender som står åpen, følger med: når dørklokken ringer for
  grunnlaget (kvalifikasjonene eller oppsettet er endret), hentes alle
  månedene som er hentet, på nytt for slike roller, og et svar som var
  underveis, forkastes (`Kalenderdata.tsx`). `dekningsanntid.test.tsx` viser
  det for kollega og vaktplanansvarlig mot databasen, i kalenderen og på
  forsiden, uten ny innlasting: kvalifikasjonen avsluttes og gis igjen, en
  tidligere hentet måned vises igjen, et gammelt svar kommer etter endringen,
  og kravet om kvalifikasjon tas bort og settes tilbake i oppsettet. Fordi
  dekningen for slike roller bygger både på grunnlaget (om statusen krever
  kvalifikasjon) og på registreringene, vises de som én oppdatering: fra
  dørklokken ringer for grunnlaget til både grunnlaget og alle månedene er
  hentet etter ringingen, står det forrige, samstemte bildet, merket som under
  oppdatering, og månedene som hentes imens, vises sammen med det nye
  grunnlaget. Testen holder tilbake svaret på grunnlaget og på måneden hver for
  seg, med kravet slått på og av, og kontrollerer mellomtilstanden før svaret
  slippes; også en ny ringing mens den første oppdateringen pågår (det
  forbigåtte grunnlagssvaret avslutter den ikke) og frakobling og tilkobling.
  Grunnlaget og kalenderen svarer også med grunnlagets dørklokke, lest i samme
  uttrykk som resten av svaret (`grunnlagsklokke`), og vises bare sammen når
  klokkene er like: er grunnlaget endret mellom de to lesningene, hentes begge
  på nytt (høyst tre ganger, så «Prøv igjen»), også før dørklokken har ringt
  for endringen, ved første henting og etter tilkobling. Testen lar selve
  lesningene havne på hver sin side av en endring i oppsettet uten ringing, i
  begge rekkefølger, ved første henting og etter tilkobling, og kontrollerer at
  ingen tegning viser et blandet bilde som ferdig oppdatert. Det samme gjelder
  når bare grunnlaget hentes på nytt (ved midnatt eller direkte fra kalenderen)
  og er fra en annen versjon enn de hentede månedene: allerede i første tegning
  vises det forrige, samstemte bildet som under oppdatering, til alt er hentet
  på nytt sammen; testen prøver begge veiene med kravet slått på og av
  (`dekningsanntid.test.tsx`; `dekningkolleger.test.ts` viser at klokkene er
  like for begge rollene og endres med kvalifikasjonene og oppsettet).
- **Teknisk ordlyd ved publisering** (A-NY-15): «Databasen fant N udekkede
  plasser, mens planen her viser M» er nå «Kalenderen er endret av en annen
  imens: nå står N plasser udekket, ikke M».
- **Ny test for dager som er passert siden publiseringen** (K-KLA-8): de står
  ved tilbaketrekking, også når de er rettet siden, og bare dagene fra i dag
  gjenopprettes og blir kladd igjen (`vaktplan.test.ts`).
- **Observert, ikke rettet:** trykker vaktplanansvarlig «Publiser forslag»
  rett etter en endring i kalenderen, før fanen har hentet kladden på nytt,
  avvises trykket med «Kladden er endret mens bekreftelsen sto åpen», og planen
  hentes på nytt; et nytt trykk publiserer. Ingenting publiseres feil
  (versjonskontrollen virker), men meldingen nevner en bekreftelse som ikke var
  åpen. Sett i ett av fire forsøk på smal skjerm; kontrollen trykker nå på nytt
  slik en bruker ville gjort.
- **Akseptmatrisen, P6:** ordlyden om hva varselet åpner og hva låseskjermen
  viser, er rettet etter runde 8 i P6 (se merknad 3 under).

### Akseptmatrisen: det som sto igjen etter P7a

| Rad | Status | Prøvd av |
| --- | --- | --- |
| A-BOB-01, infoboblen på forsiden | Oppfylt i appen; trykk på telefon gjenstår (fysisk enhet) | `forsidepaneler.test.tsx` |
| A-VAN-04, årsaken ved 0 % i «Vis vurdering» | Oppfylt (visningen tatt bort i P7, se nederst) | `dutyShare.test.ts` |
| A-REG-04, A-REG-06 | Oppfylt (P4e) | `reglerfane.test.tsx`, K18 |
| A-PUB-07 | Oppfylt | `fordelingsfasit.test.ts`, K17, arbeidsforløpet steg 5 |
| A-PUB-09, også varslene | Oppfylt | `vaktplan.test.ts`, arbeidsforløpet steg 9 |
| A-FKL-01–02 | Oppfylt; revidert i P7 (se nederst) | `fordelingsendepunkt.test.ts`, `kladdlag.test.tsx`, K17, A4/A11/A16 |
| A-BEL-01–06 | Oppfylt | `fordelingsendepunkt.test.ts`, `forsidepaneler.test.tsx`, K17, F4, arbeidsforløpet steg 5 |
| A-NY-05, K-MED-3 | Oppfylt for tilgang, planlegging og varsler. Oppbevaringstiden og ordningen ved slettet konto (B9) er avklart og bygd 3.12.2026 (personal.md §3.4) | `medarbeidere.test.ts`, `paaminnelser.test.ts`, arbeidsforløpet steg 10 |
| A-NY-08 | Oppfylt | `paaminnelser.test.ts`, K13, arbeidsforløpet steg 6–7 |
| A-NY-09, A-NY-10 | Oppfylt, med rettingen over | `forsidepaneler.test.tsx`, F1–F5, A6 |
| A-NY-11 | Oppfylt i databasen og appen; leveringen krever fysiske enheter, og låseskjermen avklaringen (B7) | `paaminnelser.test.ts`, `paaminnelsesvalg.test.tsx`, kalendervarsler K1–K15 |
| A-NY-15 | Oppfylt, med rettingen over | Gjennomgang av `src/personal/`; de avanserte valgene er skjult (K18) |
| A-UX-05, profilbilder | Avklares med virksomheten (§8.13); initialer til da | — |
| A-NY-02, K-SKJ-6 | Avvik som i P7a (merknad 1) | — |
| K-KON-3 | Oppfylt (P4e) | `reglerfane.test.tsx` |
| K-KLA-1 | Oppfylt | `forsidepaneler.test.tsx`, `paaminnelser.test.ts`, F1, arbeidsforløpet |
| K-KLA-8 | Oppfylt, også passerte dager | `vaktplan.test.ts` |
| K-UI-1 | Oppfylt for hele matrisen, med avvikene og avklaringene under | Denne kontrollen |
| K-UI-2 | Oppfylt i nettleseren: hele forløpet med bare tastatur og på smal skjerm med bare berøring (menyen, fanene, visningsbryteren, «I dag»/«Neste», sløret over bunnarket, «Lukk» i vurderingen og bryterne trykkes; ingen adresser, taster eller programmatiske klikk), også langt trykk. «Vis som» og datofeltene settes som felt. P7a viste til K6 og K11 for berøring, men K6 bruker mus og K11 bare trykk. Ekte fingre på fysiske enheter står under | K2, K7, A9–A13, A14–A17 |
| K-UI-3 | Oppfylt, også vurderingen, belastningen med forslag og påminnelsesvalgene på smal skjerm i lyst og mørkt tema | K11, K12, K15, F5, Y5, A14–A17 |
| K-UI-4 | Oppfylt | `forsidepaneler.test.tsx`, F1 |
| K-VAR-1–3 | Oppfylt | `paaminnelser.test.ts`, `personal.samtidighet.test.ts`, kalendervarsler og chatvarsler |
| K-VAR-4 | Krever fysiske enheter | Se under |

Endringene etter P7a (#646, #648, #652) motsier ingen rad i matrisen, og alle
føringene i endringsloggen fra kalenderen gjelder bare systemarkitekter
(K-SKJ-2). To setninger i P7a er foreldet: «P2–P4 sender ingen varsler»
(P6 sender påminnelser, med fast tekst på låseskjermen) og BEL-raden, der
A-BEL-06 nå er oppfylt (tatt bort igjen 2.12.2026, #687).

### Ytelse

Målt på nytt med den samme kontrollen som i P7a (`personalytelse.ts`, 30
syntetiske medarbeidere og et helt år), på skymaskinen uten annen last:

| Måling | P7b | P7a | Frist |
| --- | --- | --- | --- |
| Året hentes fra databasen | 0,1–0,6 s | 0,5–0,6 s | 1 s (K-DAT-6) |
| Helåret tegnet fra ny innlasting | 2,9 s | 2,3–2,8 s | 4 s |
| Bytte til helår med hurtigtasten | 2,0 s | 1,5–1,8 s | 2,5 s |
| Helåret på smal skjerm | 2,4 s | — | 2,5 s |
| Statusboblen i helåret | 0,2–0,3 s | 0,19 s | 0,5 s |
| Ett steg med piltastene | 0,11–0,2 s | 0,1–0,15 s | 0,3 s |
| Dag, uke og måned | under 0,4 s | under 0,3 s | 2,5 s |
| Forslag for 366 dager (`ytelse.test.ts`) | grønn | 2,7–2,9 s | 20 s |

Kalenderen gjør nå litt mer for kolleger (vurderingen av kvalifikasjonen per
vakt). Mot Postgres 17 med 30 medarbeidere og 6 960 registreringer i året tok
`personal_kalender` 0,17 s for lokal administrator, 0,11 s for
vaktplanansvarlig og 0,15 s for en kollega; kollegaen er nå med i K-DAT-6-testen
i `personal.samtidighet.test.ts`.

Alt er innenfor fristene, men helåret er blitt litt tregere siden P7a
(designendringene i helåret, #646–#652), og på smal skjerm er marginen liten.
Mens hele testsuiten gikk samtidig, gikk helåret på smal skjerm over fristen
(2,7–3,2 s). Det er ikke et problem med 30 medarbeidere på en vanlig PC, men
bør prøves på en vanlig telefon (fysiske enheter, under). Blir det for tregt,
er tiltaket fortsatt å tegne bare de synlige ukene.

### Fortolkningen er upåvirket

Ingen PR fra Personal har endret fortolkningen: verken `src/regler/`,
`src/forslag/`, dataene i `src/data/` (bare føringer i endringsloggen) eller
domenet for analysene (`src/domain/`, utenom adressene til kalenderen i
`rute.ts`). Felles filer Personal har endret (`App.tsx`, `sidekode.ts`,
forsidens paneler, varslene), importeres ikke av fortolkningen, og
personalmigrasjonene berører bare skjemaet `personal`, ett varselformål og to
funksjoner for eget medlemskap. Testene for fortolkningen er kjørt særskilt og
er grønne: `fortolkningUendret.test.ts` (all klinisk output lik), fortolkning
per fagmiljø, redigering og hurtigtaster, intervall- og scenarioregler,
kommentarene, rus, THC, BE i urin, EtG, analyttkatalogen, domenet og
navigasjonen (74 filer, 1 981 tester).

### Kontroller som krever fysiske enheter

Nettleserkontrollene etterligner berøring, smal skjerm og varsler. Dette kan
bare bekreftes på ekte enheter:

| Kontroll | Prøvd i nettleseren | Gjenstår på enheten |
| --- | --- | --- |
| Varsler med appen lukket (K-VAR-4): PC/Mac, Android, iPhone/iPad fra Hjem-skjermen | Påslag, planlegging, fast tekst, trykk åpner Kalender, utlogging og kontobytte (kalendervarsler K1–K15), med en etterlignet push-tjeneste | At varselet faktisk kommer til rett tid gjennom den ekte tjenesten, også med appen lukket; låseskjermen viser bare «OUSFAR: Du har et nytt varsel»; trykket åpner Kalender fra Hjem-skjermen på iPhone |
| Varsel ved endring (B10) | I databasen | Ett varsel på enheten etter en endring i egen vakt |
| Flytting med langt trykk og dra (A-FLY-08, A-FLY-09) | Etterlignet berøring (A15) | Ekte fingre på iPhone og Android: rulling, kantrulling, markøren foran fingeren, presist slipp |
| Bunnarket og infoboblene ved trykk (A-BOB-01, A-MRK-03) | Smal skjerm med berøring (K11, A14) | Tastaturet på skjermen mens merknaden skrives, rotasjon, trykk på en merknad på forsiden på iPhone |
| Datovelgerne i «Lag forslag» | Bare med `fill` (det hodeløse skallet tar ikke imot sifrene) | At datoene kan skrives og velges på telefon og PC |
| Skjermleser (VoiceOver, TalkBack) | Roller og navn | At kalenderen, bunnarket og belastningen leses opp forståelig |
| Ytelsen på en vanlig telefon | Skymaskinen (Y5) | Helåret med et helt år på telefon |
| Den runde knappen nederst på smal skjerm | Skjermbilder | Om den dekker noe viktig i kalenderen |

### Sjekkliste for Peders praktiske produktaksept

I den publiserte appen, i fagmiljøet **Sandkasse** (bare syntetiske
medarbeidere). Bruk «Vis som» øverst i kalenderen for å bytte rolle. Ingenting
her påvirker andre fagmiljøer.

1. **PC:** Åpne Personal → Kalender. Bla i dag, uke, måned og helår, også med
   tastene D, U, M, H og T.
2. **Som kollega** («Vis som» → Kollega og en medarbeider): legg inn Ferie over
   noen dager og Ønske om fri. Prøv å endre en vakt du har: det skal avvises.
3. **Som vaktplanansvarlig:** fanen Vaktfordeling → Lag forslag for to uker.
   Se at forslaget står stiplet, flytt eller bytt en vakt, åpne «Hvordan
   fordeles vaktene?» og vaktbelastningen, og trykk Publiser forslag. («Vis
   vurdering» er tatt bort 3.12.2026.)
4. **Som kollega igjen:** se vaktene i kalenderen, i «Mine vakter» og i «Dagen
   i dag» på forsiden. Kollegaen ser de publiserte vaktene med navn, men
   ingen «Udekket» og ingen «Ikke publisert» (P7c). Som vaktplanansvarlig står
   «Udekket» bare fra i dag til og med siste publiserte dag.
5. **Vaktbytte:** som vaktplanansvarlig, dra en vakt til en annen dag med en
   annens vakt og velg «Bytt vaktdager». Angre med Ctrl+Z.
6. **Som lokal administrator:** fanen Regler. Endre et bemanningsbehov, se
   virkningen før lagring, og avbryt.
7. **Telefon (iPhone og Android):** legg OUSFAR til på Hjem-skjermen og åpne
   den derfra. Gjør steg 2 og 4 der, og dra en status til en annen dag med
   langt trykk.
8. **Varsler:** nederst i «Mine vakter», slå på en påminnelse for Vakt 1 og
   varsel ved endring. Gi deg selv en vakt i morgen (som vaktplanansvarlig) og
   publiser. Lukk appen og se at påminnelsen kommer til tiden, og at
   låseskjermen bare viser «OUSFAR: Du har et nytt varsel». Gjør det på PC,
   Android og iPhone.
9. **Til slutt:** trekk tilbake publiseringen (Vaktfordeling, innen 24 timer),
   eller fjern vaktene du la inn, så Sandkasse er ryddig.

Noter det som er uklart, tregt eller ser feil ut, så retter vi det.

### Gjenstående avvik og avklaringer før ordinær bruk

Teknisk er alle kriteriene i matrisen kontrollert, med disse unntakene:

1. **Aktiveringen er en migrasjon** (K-SKJ-6, A-NY-02): uendret fra P7a,
   merknad 1. Godkjenningen for et bestemt fagmiljø føres inn med én rad i en
   migrasjon; bryteren slås på i appen.
2. **Fysiske enheter:** tabellen over, særlig K-VAR-4. Krever Peders
   praktiske prøving (sjekklisten).
3. **Låseskjermen (B7):** enheten viser alltid den faste teksten. Sier
   virksomheten ja til «Vakt 1 i morgen» på låseskjermen, trengs en
   kodeendring i tillegg til raden i `personal.varselinnhold`.
4. **Avklaringen med ansvarlig virksomhet (§3.4, §8.13)** før `på` i et
   virkelig fagmiljø: formålet og dataminimeringen, rollene, oppbevaringstid og
   sletting (B9), revisjonssporet og hvem som ser det, innholdet i varslene
   (B7), profilbilder (A-UX-05), restrisikoen ved det skjermede vaktfritaket og
   hvem i virksomheten som er ansvarlig.
5. **Peders ja** til produktet etter den praktiske prøvingen, og deretter
   til aktivering for OUS Klinisk farmakologi (P7, §8.11). Første plan starter
   fra blanke ark.
6. **Endringsloggen:** når kalenderen tas i bruk, skrives én føring for alle
   (P7a, «Kartlagt, ikke aktivert»).

## P7c – kalenderens visning og statusredigering (#672, første arbeidspakke)

Etter den praktiske produktaksepten i Sandkasse 1. desember 2026. Den
tekniske P7b-godkjenningen gjelder ikke disse endringene; de prøves på nytt i
den neste korte aksepttesten (#672, PR-rekkefølgen punkt 5).

**Godkjent ved praktisk produktaksept 2. desember 2026:** Peder godkjente
visningen av udekkede vakter, plussknappen i måneden og det ordinære
flervalget slik de er beskrevet under. Områdevalget med langt trykk og
info-ikonene venter fortsatt på prøven med fysiske telefoner.

### Det brukeren merker

- **Udekket og upubliserte dager** (tabellen i personal-design.md §4): kolleger
  ser ingen tomme plasser, verken «Udekket» eller «Ikke publisert», i dag,
  uke, måned, helår eller «Dagen i dag». Vaktplanansvarlig og lokal
  administrator ser «Udekket» fra i dag til og med siste publiserte dag, ikke
  for tidligere dager og ikke etter den publiserte planen. Kladden er fortsatt
  skjult for kolleger og stiplet for planleggerne.
- **Andres statuser:** en kollega får ingen redigering å forsøke. En annens
  tomme celle er inaktiv og åpner ingenting, en annens status åpnes bare til
  lesing, og Ctrl/Shift+klikk velger bare egne celler, uten melding.
- **Plussknappen i måneden** står midt på datolinjen også på mobil og åpner
  statusvalget direkte: en kollega for seg selv (bare på dager kollegaen kan
  endre), vaktplanansvarlig etter valget av medarbeider. Datotallet åpner
  dagen, så boblene i måneden har ikke lenger «Åpne dagen».
- **Flervalg:** en status som ikke erstatter noe, ikke hopper over noen valgt
  celle og ikke gjør noen vakt udekket, lagres med en gang, som én endring
  med én Angre. Ellers står forhåndsvisningen som før.
- **Hurtigtaster:** med «Vis hurtigtaster» står T ved «I dag» og tasten inni
  hvert valg i visningsvelgeren («Dag [D]» … «År [Å]», #686).
- **Områdevalg med langt trykk** (ønsket 2.12.2026): på telefon, med «Velg
  flere» på og én celle valgt, velger et trykk som holdes et halvt sekund på
  en annen celle hele området mellom dem, som Shift+klikk på PC. Gesten
  flytter aldri en status; utenfor «Velg flere» er langt trykk fortsatt dra
  og slipp.

### Uendret

Dekningen, fordelingen, publiseringen, påminnelsene, historikken og serverens
tilgangskontroll er uendret; ingen migrasjon. Kollegers endring av andres
statuser avvises fortsatt på serveren (`egnestatuser.test.ts`,
`tilgangsmatrise.test.ts`), og vaktfritaket er like skjermet. Fortolkningen
er ikke berørt.

### Prøvd

- Enhetstestene og testene mot databasen for rollene, de fire visningene,
  forsiden, flervalget, plussknappen og hurtigtastene (akseptmatrisen, «P7c»).
- Nettleserkontrollene i det lokale testmiljøet (`personalkalendernettleser.ts`
  og `personalarbeidsforlop.ts`) med de oppdaterte punktene K9 og A1, og
  A15b for områdevalget med langt trykk på smal skjerm med berøring.

### Begrensninger

- Telefonene (iPhone og Android) er ikke prøvd fysisk for disse endringene;
  smal skjerm og berøring er prøvd i nettleseren.
- Vaktplanansvarlige som også er medarbeidere, får medarbeidervalget ved
  plussknappen, også for seg selv.

## P7c – konsekvensvurdering ved regelendringer (#672)

Bestilt av Peder 2. desember 2026 fordi dialogen «Hva vil de foreslåtte
endringene medføre?» var for abstrakt. Ingen migrasjon: motoren,
lagringen, tilgangskontrollen, kontrollen av foreldet grunnlag,
publiserte vakter og historikken er uendret.

### Det brukeren merker

- Endringene står som korte setninger («Rollevekten for LIS på Vakt 1
  reduseres fra 2 til 1.»), med statusikonet.
- For hver vakttype med endret rollevekt står forventet fordeling for hver
  N vakter med dagens og med de foreslåtte reglene, gruppenes andeler og hvor
  mange prosent flere eller færre vakter hver medarbeider får, i stedet for
  tabellen og de generelle forklaringene. Med seks LIS og fire overleger og
  rollevekt 2:1 → 1:3 på Vakt 1 er det 75/25 % → 33/67 %, 56 % færre per LIS
  og 167 % flere per overlege.
- Teksten tilpasser seg: like vekter, ulike vaktandeler, medarbeidere uten
  kvalifikasjon, rollevekt 0, vekter endret i samme forhold, ingen som kan ta
  vakten, flere vakttyper og endret bemanningsbehov (antallet per uke for seg,
  fordelingen for seg). Endres bemanningen samtidig med rollevektene, gjelder
  prosentene ved samme samlede antall vakter, og teksten sier det. Behov 0,
  medarbeidere med vaktandel 0 % og svært små desimalvekter er håndtert etter
  ChatGPT-kontrollen av PR #685.
- Dekningen ved endret bemanning, de avanserte valgene, at et forslag må
  beregnes på nytt, og at tallene er en prognose, står som før, men kortere.

### Prøvd

- `regelprognose.test.tsx`: Peders fasit (2:1 → 1:3 og 2:1 → 1:1) som
  uavhengig regning, alle spesialtilfellene i bestillingen, og hele teksten
  ord for ord for eksemplet.
- `reglerfane.test.tsx` mot databasen bygd av migrasjonene: gjennomgangen i
  fanen med Sandkasses syntetiske medarbeidere, lagring, foreldet grunnlag
  og tilgang som før.
- Nettleserkontrollen K19 (`personalkalendernettleser.ts`): teksten i
  dialogen uten tabell, i lyst og mørkt tema og på smal skjerm med berøring.

### Begrensninger

- Prognosen bygger på dagens medarbeidere, kvalifikasjoner og vaktandeler og
  regner som om alle er like tilgjengelige; den er ingen vaktplan.
- Med svært skjeve desimalvekter eller vaktandeler (forholdstall over 100)
  vises omtrentlige tall for hver 100 vakter.

## P7 – praktisk produktaksept og avslutning (#672)

Peder prøvde personalfunksjonene i Sandkasse 1.–3. desember 2026, med bare
syntetiske medarbeidere. Resultatet avslutter utviklingsfasen: de siste
kjente manglene er rettet, «Vis vurdering» er tatt bort, og det som står
igjen, er praktisk prøving i piloten og avklaringer, ikke nye funksjoner.

### Godkjent ved praktisk produktaksept

Peder har godkjent eller vurdert som tilfredsstillende:

| Område | Det som er prøvd |
| --- | --- |
| Kalenderens sentrale funksjoner og statusregistrering | Prøvd i Sandkasse, også statusregistrering og dra og slipp på Android-telefon |
| Automatisk vaktfordeling, manuelle justeringer, vaktbytte (med Ctrl+Z) og publisering | Prøvd i Sandkasse |
| Visningen av udekkede vakter, plussknappen i måneden og direkte statusregistrering ved ordinært flervalg | Godkjent 2.12.2026 |
| Områdevalg med langt trykk | Prøvd på fysisk Android-telefon |
| Den dynamiske konsekvensvurderingen ved regelendringer | Godkjent |
| Vaktbelastningstabellen | Godkjent |
| Hurtigtastene inni visningsvelgeren og «År» i stedet for «Helår» | Prøvd på PC og mobil |
| Den forenklede «Mine vakter» og varselinnstillingene | Godkjent |
| Installasjon som app | Prøvd på Android-telefon (nettleserlinjen skyldtes en reklameblokker, #673/#683) |
| Levering av påminnelser | Prøvd på PC og Android |
| Varsel ved endring | Vurdert som tilfredsstillende etter prøving med én konto (under) |

**Varsel ved endring, nærmere:** prøvd med én brukerkonto som en syntetisk
medarbeider i Sandkasse («Vis som»). Peder fikk varselet på mobilen, og det
kom ikke under varselbjella på hans egen brukerkonto, som er ønsket
oppførsel. En fullstendig realistisk prøve, der en annen person endrer en
vakt og varselet kommer på riktig persons enhet og ingen andres, er ikke
gjort med flere separate kontoer.

### Endret ved avslutningen (denne PR-en)

- **«Vis vurdering» er tatt bort** (Peder 3.12.2026): vinduet som åpnet seg
  ved trykk på en vakt i endringstabellen, ga ikke nok praktisk nytte.
  Cellene er nå tekst. I stedet står ett trekkspill, **«Hvordan fordeles
  vaktene?»**, under «Lag forslag» i fanen Vaktfordeling, lukket som
  standard, med en kort forklaring i vanlig språk (personal-design.md §5,
  A-FKL-01). Teksten nevner bare hensynene som har vekt i fagmiljøets regler,
  og sier at resultatet er et forslag som kan justeres, ikke en garantert
  beste plan.
- Klientkallet, vinduet (`Vurdering.tsx`) og handlingen `vurdering` i
  `api/personal-fordeling` er fjernet; endepunktet avviser den nå som ukjent
  før tjenesterollen brukes. Motorens vurdering per plass (`assessSlots`,
  `explainSlot`) og skillet mellom forslagets og manuelle vakter
  (celleklokken, `vaktensOpphav`) står igjen i koden og testene for
  etterprøvbarheten (A-FKL-03). Forslagets merknad om udekkede plasser viser
  ikke lenger til en vurdering per plass.
- Konflikter, ugyldige vakter med regelbruddet, «Udekket», låsen og
  bekreftelsen før publisering står uendret i de ordinære flatene.
- **Uendret:** fordelingsmotoren, fasitene, vaktbelastningstabellen,
  konsekvensvurderingen i Regler, publiseringen, låsingen, historikken,
  serverrettighetene og skjermingen av vaktfritaket. Ingen migrasjon.
  Fortolkningen og de kliniske funksjonene er ikke berørt.

### Teknisk opprydding

- **#665 (datoavhengige tester):** feilen som ble meldt, ble rettet i P7b.
  En helg eller helligdag skyver en dag frem til neste arbeidsdag, så to
  ulike forskyvninger kan gi samme dag, for eksempel over påsken eller i
  julen. Det gjelder også når dagene gjelder ulike medarbeidere, fordi en
  status som Referent eller Vakt 1 er unik per dag, og fordi en vakt ikke kan
  legges oppå en annen status uten å erstatte den. Ved gjennomgangen etter
  ChatGPTs kontroll ble alle databasetestene som regner dager fra «i dag»,
  gått gjennom. Påminnelsestestene (fire tilfeller) og tilgangsmatrisen (den
  publiserte vakten og kladdvakten kunne bli samme mandag 28.12.2026) henter
  nå dagene fra én felles hjelper som alltid gir ulike arbeidsdager
  (`src/__tests__/personal/arbeidsdager.ts`). Hjelperen prøves for hver dag i
  tre år, og eksplisitt over påsken 2027 og julen 2026. De andre testfilene
  bygger dagene etter hverandre, bruker én dag per test, eller prøver bare
  endringer som skal avvises.
- **Merknaden om udekkede plasser** sier at plassene ikke kan dekkes uten å
  bryte et hardt krav bare når dekningen er bevist høyest mulig. Hadde en dag
  for mange kombinasjoner til å prøve alle, står det at plassene ikke er
  dekket i dette forslaget. Begge prøves i motortestene.
- **Funnet fra P7b** om «Publiser forslag» rett etter en endring: meldingen
  er nå «Kladden er endret siden du så den …», uten å nevne en bekreftelse;
  avvisningen står, fordi den hindrer publisering av en annen kladd enn den
  som ble vist.
- Foreldede tekster om «Vis vurdering» og vakttallene i «Mine vakter» er
  rettet i koden, testene og dokumentene (`personal.md` §4 og §8.8,
  `personal-design.md` §5, `personal-database.md`, akseptmatrisen).
  Nettleserkontrollene K17, A4, A11 og A16 prøver nå trekkspillet med mus,
  tastatur og berøring, og at ingen celle åpner en vurdering.

### Status ved avslutningen

**Ferdig implementert og teknisk kontrollert:** P2–P6 og P7c, med
akseptmatrisen rad for rad (P7a, P7b og P7c over) og denne avslutningen.

**Godkjent ved praktisk produktaksept:** tabellen over.

**Gjenstående praktisk prøving** (ingen påvist feil), i piloten, #690:

- **iPhone** (Peder har ingen; prøves sammen med en kollega i piloten):
  Hjem-skjermen, statusregistrering, langt trykk, påminnelser og varsel ved
  endring med appen lukket.
- **Varsel ved endring med flere separate brukerkontoer.**
- Ikke særskilt prøvd på fysisk enhet, og heller ikke meldt som problem:
  skjermleser (VoiceOver, TalkBack), info-ikonene ved trykk og helåret med
  et helt år på en vanlig telefon (P7b, «Ytelse»).

**Avklaringer og beslutninger før pilot**, #690:

Peder besluttet 3.12.2026 at aktiveringen skjer i to separate trinn (B21).
Beslutningsgrunnlaget, trinnene og sjekklisten står i
[personal-pilot.md](personal-pilot.md):

1. Avklaringen med ansvarlig virksomhet etter personal.md §3.4 og §8.13,
   ført inn der.
2. **Trinn A, skjermet pilot:** Peders uttrykkelige ja; en migrasjon med
   pilotoppsettet og godkjenningen (K-SKJ-6) og en føring i endringsloggen
   bare for systemarkitekter; deretter `utprøving` i appen. Kalenderen
   starter fra blanke ark.
3. **Trinn B, ordinær tilgjengelighet:** Peders nye, uttrykkelige ja; én
   føring i endringsloggen for alle, og `på` i appen samme dag.

Personal skal **ikke aktiveres med reelle personalopplysninger** før punkt 1
og Peders ja til trinn A er gjort. Ønsket om påminnelser med egen oppgave og dag på
låseskjermen («Vakt 1 i morgen») er en betinget oppgave (#691) som venter
på avklaringen; til da står den nøytrale teksten.
