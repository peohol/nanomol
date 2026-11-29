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

Kontrollert 29.11.2026 mot `main` på `fa48c5f` (P4c). P4d (#637), P5 og P6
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

Med funksjonen av i fagmiljøet får også den lokale administratoren «finnes
ikke» overalt. Utenfor et testmiljø får alle «finnes ikke» fra «Vis som». «Vis som» senker rollen på serveren, og en kollega kan ikke vise
seg som vaktplanansvarlig.

For forslaget gjelder dette:

- Funksjonene bare tjenesterollen når, avviser alle innloggede.
- Tjenesterollen gir grunnlaget og lagrer bare for en bruker som redigerer
  kalenderen i fagmiljøet.
- Endepunktet `api/personal-fordeling` avviser de samme personene før
  tjenesterollen brukes.

Nettleseren har ingen rettigheter i skjemaet `personal`. Testen ble prøvd mot
en svekket rolle (kollega med `editPeople`) og mot feil argumenter for den
laveste rollen, og ble rød begge ganger.

**Funn:** ingen hull.

### Ytelse (K-DAT-6, A-FOR-13)

Sandkasse ble fylt med 30 syntetiske medarbeidere og en status de fleste
hverdager i hele året. Tallene er fra skymaskinen og et produksjonsbygg mot
den lokale databasen. Kjøringen fjerner det den la inn og setter publisert
omfang tilbake slik det var, også når oppsettet feiler; Y6 kontrollerer at
Sandkasse er som før (prøvd med en feil i oppsettet, uten rad, med en rad
uten dato og med en dato).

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
  hadde fokus, når den vises.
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
| REG | A-REG-01–03 og 05 (oppsettet er data per fagmiljø, versjonert, og gamle registreringer omskrives aldri) | **A-REG-04 og A-REG-06: ingen brukerflate for reglene.** Oppsettet kan bare endres gjennom databasen (`personal_lagre_oppsett`). Det finnes ingen side der lokal administrator ser statuskatalogen med kolonnen «Vaktfritak», endrer bemanningsbehov og vekter, og ser virkningen før lagring (domenets `ruleImpact` finnes, men brukes ikke). Ingen av trinnene P4a–P4c tok det med. Bør bli et eget løp før den samlede P7 |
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

De tekniske kriteriene i §8 for P2–P4 er oppfylt:

- K-SKJ-1–5 og 7–10, og K-TIL-1–7;
- K-MED-1–6, K-KON-1–5 og K-DAT-1–6;
- K-KLA-1–8, med kladden og forslaget;
- K-UI-2 og 3, kontrollert over.

K-SKJ-6 har en merknad (merknad 1 under). K-UI-1 (hele matrisen) og K-UI-4
tas i den samlede P7, og K-VAR-1–4 hører til P6.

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
2. **Brukerflaten for reglene mangler** (A-REG-04, A-REG-06, over). Til den
   finnes, endrer bare en utvikler oppsettet i et fagmiljø.
