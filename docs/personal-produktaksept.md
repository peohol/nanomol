# Produktaksept av personalkalenderen (P7)

Den samlede produktaksepten i [personal.md](personal.md) §8.11 (P7) tas i deler.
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
