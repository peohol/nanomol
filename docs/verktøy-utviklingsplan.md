# OUSFAR – Verktøy: utviklingsplan og fremdrift

**Opprettet:** 27.10.2026  
**Status (09.12.2026):** Historisk plan, avsluttet som arbeidsplan. P1–P7, P11, P12.1 og P12.5 er levert (P4, P7 og P11 i avgrenset omfang, se §3), P8–P10 er erstattet av K2 og K3, og P12.2–P12.4 er ikke gjennomført ([regelforvaltningen](verktøy-p12-regelforvaltning.md)). Prioritering og ferdigkriterier for klinisk funksjon står i [den kliniske leveranseplanen](verktøy-klinisk-leveranseplan-2026-11.md) og [produktrevisjonen](verktøy-produktrevisjon-2026-11.md), som gjelder ved motstrid. Fila beholdes fordi akseptansekriteriene (§4), designbeslutningene (§5–6) og oppgave-ID-ene brukes av koden, testene og migrasjonene; den oppdateres ikke lenger med fremdrift.  
**Omfang:** Historisk P0–P12-plan for de tre først bygde verktøyene. Den gjeldende kliniske leveranseplanen omfatter fire brukerrettede verktøy (inkludert kombinering av stemningsstabiliserende).  
**Hovedansvar for implementering og oppdatering av denne planen:** Claude Code  
**Uavhengig faglig kontroll:** ChatGPT, etter eksplisitt forespørsel ved kontrollpunktene nedenfor

Dette er prosjektets **historiske fremdriftsplan for P0–P12**. For videre klinisk produktutvikling gjelder den nye [kliniske leveranseplanen](verktøy-klinisk-leveranseplan-2026-11.md) ved motstrid. Oppgaver krysses av først når resultatet finnes i repoet eller i en dokumentert kjøring. Arbeidet skal ikke deklareres ferdig på grunnlag av en plan eller en bestått byggtest alene.

## 1. Mål og ufravikelig avgrensning

**Første tre brukerrettede verktøy:**

1. **Trappe ned antidepressiv** – ett virkestoff, gjeldende dose, valgfri startdato; generert doseplan til seponering.
2. **Bytte antidepressiv** – to virkestoffer, gjeldende dose, ønsket måldose, valgfri startdato; beregnede samtidige/separate doseforløp.
3. **Bytte antipsykotikum** – tilsvarende, med særskilt identifikasjon av legemiddelform, frisetting, preparat og depot-/injeksjonsintervall der relevant.

Venstremenyen skal få valgene **Verktøy** og **Stoffregister**. Stoffregisteret beholder sin eksisterende oppbygning og funksjonalitet. Verktøyene skal også være søkbare i OUSFARs globale søk.

**Kildetabeller:** Psychiatrienets Combining Moodstabilizers, Switching Antidepressants og Switching Antipsychotics. Innhold fra Combining Moodstabilizers tas inn som kildemateriale for mulig senere bruk, men det opprettes **ikke et fjerde brukerrettet verktøy** i denne leveransen. Den tabellens retning «eksisterende legemiddel → legges til» må bevares.

**Kildetekst vises aldri.** OUSFAR skal aldri vise Psychiatrienets anbefalinger ordrett, heller ikke korte sitater, og heller ikke oversatte eller omskrevne versjoner av originalteksten. OUSFAR viser selvstendig faglig vurderte, matematisk formulerte regler og kildehenvisninger (lenke, revisjon, dato). Prinsippet gjelder alle faser fra P4 og alle flater: verktøyene, forklaringer, utskrift, kopiering, eksport, repoet og testdata. Begrunnelsen står i `docs/verktøy-p3-rettigheter.md`.

**Endelig eksklusjon: Johannesurt (Hypericum / St. John's wort).**

- Ingen fagside skal opprettes for johannesurt. Eventuelle eksisterende egne oppføringer/fagsider må oppdages og håndteres kontrollert, slik at de ikke inngår i dette verktøyområdet.
- Ingen johannesurt i virkestoffvalg, forslag, doseberegning, regelsett eller publisert resultat.
- Ingen import av anbefalingstekster eller regler for nedtrapping av johannesurt eller for bytter **fra eller til** johannesurt. Utelat både rad, kolonne og Stop-oppføring. Eksklusjonen skal testes eksplisitt.
- Den generelle «Start»-kolonnen i antidepressivtabellen importeres **ikke**. «Stop»-kolonnen tas med for alle øvrige aktuelle virkestoffer.
- Ikke legg til en ny, generell OUSFAR-fagside om johannesurt som indirekte følge av importen.

**Ikke mål nå:** automatisk forskrivning, pasientjournal, dosetitrering uten klinisk validerte regler, fritt genererte bytter for celler uten anbefaling, eller ukritisk ekstrapolasjon fra Nederland til norske forhold.

## 2. Ansvar og arbeidsflyt

| Aktør | Har hovedansvar for | Skal ikke gjøre uten kontroll |
| --- | --- | --- |
| **Claude Code** | Repo- og FEST-kartlegging, datauthenting, importør, fagsider/koblinger, regelrepresentasjon, beregningskode, UI, automatiserte tester, dokumentasjon, PR-er og oppdatering av denne planen | Publisere eller «godkjenne» en ny klinisk beregningsregel bare fordi koden fungerer |
| **ChatGPT** | Uavhengig vurdering av utvalg av kilder, faglig kontroll av abstraherte regler, kliniske særtilfeller, uenigheter, beregningseksempler og gjennomgang av PR-er før risikofylt klinisk innhold tas i bruk | Erstatte kildedokumentasjon med antakelser; erklære en kontroll utført uten å ha kontrollert materialet |
| **Faglig beslutningstaker (Peder)** | Ta stilling til vesentlige kliniske prinsipielle avveininger og godkjenne eventuelle omstridte anbefalingsstrategier | Må ikke utføre innsamling, kodeendringer, FEST-jobber eller andre tekniske operasjoner |

**Samhandlingsregel:** Arbeidstråden lager avgrensede PR-er med etiketten `ansvar:verktoy`; hvem som eier, kontrollerer og slår sammen, står i [prosjektansvar.md](prosjektansvar.md). PR-kontrolløren rapporterer konkrete funn i PR-en; arbeidstråden retter; ny kontroll utføres ved behov. En klinisk risikofylt PR skal ikke merges bare fordi tekniske tester er grønne.

**Sporbarhet:** Hver oppgave under har ID. PR-beskrivelsen skal oppgi oppgave-ID, datakilder, hva som er testet, hvilke oppføringer/regler som mangler faglig validering, og eventuelle avvik fra Psychiatrienet.

## 3. Fremdriftsoversikt

Statusene er **Ikke startet / Pågår / Til faglig kontroll / Blokkert / Ferdig**. «Ferdig» krever oppfylte akseptansekriterier, PR eller annet etterprøvbart resultat og relevante kontroller.

| ID | Leveranse | Utførende | Uavhengig kontroll | Status | Dokumentasjon / PR |
| --- | --- | --- | --- | --- | --- |
| P0 | Plan og avgrensning | ChatGPT | – | **Ferdig** | Dette dokumentet, 27.10.2026 |
| P1 | Virkestoff- og FEST-kartlegging | Claude | ChatGPT (utvalg) | Ferdig – godkjent 27.10.2026 | `docs/verktøy-p1-kartlegging.md`, PR #279 |
| P2 | Manglende fagsider og FEST-koblinger | Claude | ChatGPT (avvik) | Ferdig – godkjent og utrullet 27.10.2026 | `src/verktoy/fagsider.ts`, PR #280 |
| P3 | Komplett og lovlig kildeimport | Claude | ChatGPT (deknings- og stikkprøvekontroll) | Ferdig – godkjent 28.10.2026 | `docs/verktøy-p3-kildegrunnlag.md`, `docs/verktøy-p3-rettigheter.md`, PR #281 |
| P4 | Faglig regelmodell og kontrollert pilotsett | Claude | **ChatGPT – sperrende** | Ferdig for første avgrensede leveranse 31.10.2026: 3 regler godkjent i oppgitt omfang, 2 kontrollert og ikke godkjent; klargjøringen merget med PR #286 31.10.2026 | `docs/verktøy-p4-regelmodell.md`, `docs/verktøy-p4-pilotsett.md`, PR #282, PR #286 |
| P5 | Felles dose- og planmotor med FEST | Claude | **ChatGPT – kliniske testtilfeller** | Ferdig – kontrollert 28.10.2026 | `docs/verktøy-p5-beregningsmotor.md`, `docs/verktøy-p5-testtilfeller.md`, PR #283 |
| P6 | Meny, søk, ruter og felles planvisning | Claude | ChatGPT (produktkontroll) | Ferdig – kontrollert 28.10.2026 | `src/verktoy/register.ts`, `src/components/verktoy/`, PR #284 |
| P7 | Trappe ned antidepressiv | Claude | **ChatGPT – sperrende** | Ferdig for første avgrensede leveranse 31.10.2026: 3 regler godkjent i oppgitt omfang (2 fagtekst, 1 beregning), 16 kontrollert og ikke godkjent, 6 bare fagtekst; PR #286 merget 31.10.2026 (1.115.0) | `docs/verktøy-p7-nedtrapping.md`, `docs/verktøy-p7-dekning.md`, `docs/verktøy-p7-regelutkast.md`, `docs/verktøy-p7-sammenligning.md`, PR #286 |
| P8 | Bytte antidepressiv | Claude | **ChatGPT – sperrende** | Erstattet av K2 i [klinisk leveranseplan](verktøy-klinisk-leveranseplan-2026-11.md) 03.11.2026 | – |
| P9 | Bytte antipsykotikum, peroralt | Claude | **ChatGPT – sperrende** | Erstattet av K3 i [klinisk leveranseplan](verktøy-klinisk-leveranseplan-2026-11.md) 03.11.2026 | – |
| P10 | Depotantipsykotika og formuleringsovergang | Claude | **ChatGPT – sperrende** | Erstattet av K3 i [klinisk leveranseplan](verktøy-klinisk-leveranseplan-2026-11.md) 03.11.2026 | – |
| P11 | Klinisk godkjenning, pilot og publisering | Claude | ChatGPT + faglig beslutningstaker ved behov | Publisert 31.10.2026 (PR #289, 1.116.0); nødstopprøven i produksjonen bestått 31.10.2026. P11.3 er ikke dokumentert som godtatt av kontrolløren for siste versjon | `docs/verktøy-p11-publisering.md`, `docs/verktøy-p11-testmatrise.md`, PR #289 |
| P12 | Vedlikehold, revisjon og kildeskifte | Claude | ChatGPT ved klinisk endring | Teknisk overvåking publisert 31.10.2026; kildesaker uten frister (VDR-1, 1.119.0), redaktørvisningen (VDR-2, 1.120.0) og verktøyvisningen (VDR-3, 1.121.0) publisert 03.11.2026. Sak 4 og 5 er avsluttet teknisk etter PR #306 (`teknisk_avklart`, 03.11.2026 08:42–08:43 UTC), og kontroll 4 (08:44 UTC) ga ingen nye saker. VDR-5 (PR #307) er publisert 03.11.2026 (1.124.1). P12.1 kontrollert og fullført 03.11.2026 | `docs/verktøy-p12-overvaking.md`, `docs/verktøy-p12-regelforvaltning.md`, `docs/verktøy-omlegging-2026-11.md` |
| VDR | Omlegging av kildeoppfølging, faglig redaktørflyt, målrettede sikkerhetstiltak og enkel verktøyvisning | Claude | ChatGPT ved risiko/faglige beslutninger | **Plan vedtatt 01.11.2026.** VDR-1, VDR-2 og VDR-3 publisert 03.11.2026 (1.119.0, 1.120.0, 1.121.0); VDR-4: F4 (1.119.1) og S6/N1/K6 (1.122.0) publisert; VDR-5 publisert 03.11.2026 (1.124.1) | `docs/verktøy-omlegging-2026-11.md` (VDR-0–VDR-5) |
| VDK | Parallell utvidelse av klinisk anvendelige regler | Claude | **ChatGPT – sperrende ved ny klinisk regel** | **Planlagt, ingen nye regler godkjent.** Prioriteringen er erstattet av K1–K4 i [klinisk leveranseplan](verktøy-klinisk-leveranseplan-2026-11.md) 03.11.2026; VDK-2-forslagene brukes som grunnlag der | `docs/verktøy-omlegging-2026-11.md` (VDK-1–VDK-4) |

**Avhengigheter:** P1 før P2; P1 og rettighetsavklaring før P3; P3 før faglig sluttgodkjenning av P4; P4 og P5 før P7–P10; P6 før brukerrettet pilot; P7–P10 kan publiseres hver for seg når sine kontrollporter er bestått. P12 etableres som del av utrullingen.

## 4. Oppgaver og akseptansekriterier

### P0 – Plan og prosjektstyring

- [x] **P0.1** Avgrens de tre første verktøyene og den felles beregningsmotoren.
- [x] **P0.2** Beslutt at johannesurt utelates fra sider, import og verktøy.
- [x] **P0.3** Beslutt ansvarsdeling mellom Claude Code, ChatGPT og faglig beslutningstaker.

**Ferdig når:** Planen ligger på main og den kan brukes som referanse ved neste PR.

### P1 – Fullstendig virkestoff- og formuleringskartlegging

- [x] **P1.1** Les aktuelle tabeller på https://psychiatrienet.nl/switchtabel på nytt. Lag en maskinlesbar oversikt over samtlige rad-/kolonneidentiteter og navn, også grupper og formuleringer.
- [x] **P1.2** Oversett/kontroller norske virkestoffnavn mot autoritative norske kilder, særlig FEST, og registrer engelske navn som søkealiaser. Identifiser usikre navn for faglig avklaring.
- [x] **P1.3** Sammenlign både stoffregisterfilen **og levende fagsidedata** i OUSFAR. Skill mellom allerede eksisterende fagside, uregistrert stoff og et stoff uten norsk markedsført preparat.
- [x] **P1.4** Opprett en versjonert koblingstabell: kilde-ID/navn → OUSFAR-stoffnøkkel → FEST-virkestoff-ID(er) → tilgjengelige formuleringer; kontroller salter/estere, moderstoffer og spesialtilfeller.
- [x] **P1.5** For antipsykotika: dokumenter alle medlemmer av «Partial agonist» og «Rest AP». Gruppene er **kilderegler, ikke valgbare virkestoffer**. Kartlegg egne poster for peroralt, modifisert frisetting, LA og MA; ikke anta at Psychiatrienets «ER» alltid betyr peroral depottablett.
- [x] **P1.6** Dokumenter matrisenes faktiske antall mulige, lenkede, tomme og utilgjengelige celler etter eksklusjon av johannesurt. Ikke bruk antatte totalsummer som dekningsbevis.
- [x] **P1.7** Verifiser at johannesurt ikke finnes som aktuell OUSFAR-fagside eller importmål.

**Akseptanse:** Én etterprøvbar identitetsliste uten uavklarte navnekollisjoner. Ingen gjetning basert bare på navnelikhet.

**Resultat (27.10.2026):** Kartleggingen er `src/data/verktoy/virkestoffkartlegging.json`, rapporten `docs/verktøy-p1-kartlegging.md` (laget av dataene). Øyeblikksbildene av tabellene, de 1 072 lenkede kildesidene, FEST (uttrekk 08.10.2026) og de publiserte fagsidene står i samme mappe og lages på nytt med `npm run verktoy:kartlegging`. `src/__tests__/verktoykartlegging.test.ts` kontrollerer at hver rad og kolonne er kartlagt én gang, FEST-ID-ene, fagsidene, navnekollisjoner, celletallene, depottilordningen, johannesurt og Start-kolonnen. 54 virkestoffer, 2 kildegrupper, 9 depot-/MA-varianter; 16 virkestoffer mangler fagside. Uavklart til faglig kontroll: rapportens avsnitt «Avvik og uavklarte punkter», blant annet tre Stop-lenker som ikke svarer (vortioksetin, doksepin, fenelzin), preparater som ikke er nevnt av kilden (Okedi, Paliperidon Zentiva, Niapelf), flufenazindepot med bare godkjenningsfritak, og intervallene for sentralt godkjente depotpreparater (P10.1).

### P2 – Opprette og koble nødvendige fagsider

- [x] **P2.1** Opprett fagsider bare for virkestoffer som mangler dem; bevar eksisterende identiteter og historie.
- [x] **P2.2** Marker nye sider uten kuratert faginnhold tydelig som ikke-kuraterte. Ikke fyll dem med oppdiktede monografidata.
- [x] **P2.3** Legg til og kontroller FEST-koblinger med eksisterende OUSFAR-mekanisme. Kjør eksisterende referanse- og stoffregistertester.
- [x] **P2.4** Kontroller at opprettelse og koblinger ikke endrer fortolkningsregler, referanseområder eller andre stoffers data.
- [x] **P2.5** Dokumenter hvilke stoffer som ikke har ordinært markedsførte preparater i Norge, men likevel kan ha faglige anbefalinger.

**Resultat (27.10.2026):** Før noe ble laget, ble produksjonen lest (bare lesing): ingen av de 16 virkestoffene hadde side som publisert, utkast, arkivert, i papirkurven eller slettet for godt, heller ikke under engelsk navn. Hvilke sider som lages, og kategorien i stoffregisteret, står i `src/verktoy/fagsider.ts`; navnet, nøkkelen og FEST-ID-ene hentes fra kartleggingen. To migrasjoner, begge ført på Claude Code i endringsloggen for sidene:

- `*_verktoy_fagsider.sql` lager de 16 sidene publisert, uten faginnhold (bare navn og nøkkel), og plasserer dem: dosulepin og imipramin under TCA; fenelzin, moklobemid og tranylcypromin i den nye underkategorien MAO-hemmere; agomelatin, maprotilin og trazodon rett under Antidepressiver (ingen eksisterende underkategori passer); de åtte antipsykotikaene under Førstegenerasjonsmidler. Den hopper over en side som finnes med samme navn eller nøkkel, eller er slettet for godt.
- `*_verktoy_fest_kobling.sql` kobler hver side til moderstoffet i FEST med den vanlige mekanismen (`FESTKOBLINGSIMPORTER`); saltene og esterne følger med (f.eks. flufenazindekanoat og -enantat, fenelzinsulfat, tranylcyprominsulfat, imipramin- og trazodonhydroklorid). Alle 16 ID-ene finnes i FEST-kopien i produksjon og er ikke utgått (kontrollert 27.10.2026). Ingen ny synkronisering.

Hver fagside skal ha en kjemisk forbindelse og en ClinPGx-status, så de 16 fikk det med de vanlige kontrollene (27.10.2026): forbindelsene er koblet til PubChem for 14 (dosulepin og penfluridol er uavklart, ingen uavhengig kilde), til Farmakologiportalen for flufenazin, imipramin, moklobemid, pimozid og trazodon (dosulepin usikker, bare navnet), og ClinPGx-statusen er «krever kuratert kobling» for 14 (for perisiazin bare under navnet propericiazine) og «ikke i ClinPGx» for dosulepin og penfluridol. Ingen ClinPGx-kobling er lagt inn.

Sidene er «Ikke kuratert», og en fagside uten faginnhold sier nå selv at den ikke er faglig kuratert også når den viser preparater (`harFaginnhold`). Søkealiasene (engelske navn og kildens stavemåter, også «litiumion» for litium og «periciazine»/«pericyazine» for perisiazin) står i `src/data/stoffregister.json`.

**P2.5 – uten ordinært markedsført preparat i Norge** (FEST-uttrekk 08.10.2026, se P1-rapporten): *ingen preparater i FEST*: dosulepin, loksapin, maprotilin, perisiazin, promazin, trifluoperazin; *bare preparater med godkjenningsfritak*: agomelatin, fenelzin, flufenazin, imipramin, penfluridol, pimozid, sulpirid, tranylcypromin, trazodon. Moklobemid er markedsført. Alle 16 har likevel bytteanbefalinger i Psychiatrienet og får dem importert i P3 på samme måte som de andre.

**Kontroll:** `src/__tests__/verktoyfagsider.test.ts` kjører migrasjonene i testdatabasen: hver side publisert med kartleggingens navn og nøkkel, ett kort med bare kartleggingens moderstoff, ingen referanser eller faginnhold, ingen kuratering, riktig kategori, ingen side for et virkestoff som har en fra før eller er slettet, alle tidligere revisjoner, publiseringer og plasseringer urørt, og ingenting skjer ved ny kjøring. `src/__tests__/verktoykartlegging.test.ts` kontrollerer at alle 54 virkestoffene har fagside eller får den i P2, med kartleggingens FEST-ID-er, at stoffregisterfilen har hvert virkestoff med alle aliasene, og at johannesurt ikke får side, kobling eller alias. Fortolkningsreglene, referanseområdene og de andre sidene er ikke rørt.

**Akseptanse:** Alle inkluderbare virkestoffer kan velges/identifiseres, uten nye fagsider for johannesurt og uten brudd i eksisterende stoffregister.

### P3 – Kildetilfang, fullstendighet og proveniens

- [x] **P3.1** Avklar gjenbruksrettigheter for systematisk uttrekk, lagring og eventuell videreformidling av Psychiatrienets tekster. Ved uklar eller manglende rett: lagre bare det materialet vi har rett til og bruk lenker/selvstendig formulert regelgrunnlag. Ikke omgå sperrer eller publiser beskyttet tekst.
- [x] **P3.2** Importer tilgjengelige anbefalinger for **Combining Moodstabilizers** (retning eksisterende → tillegg). Materialet skal arkiveres/klassifiseres, ikke gi et brukerrettet kombineringverktøy i første leveranse.
- [x] **P3.3** Importer tilgjengelige retningsbestemte antidepressivbytter og hver **Stop**-anbefaling, men ingen Start-anbefalinger og ingen celler til/fra johannesurt.
- [x] **P3.4** Importer alle reelt tilgjengelige antipsykotikabyttinger, inkludert grupper og ulike administrasjonsformer. Skill mellom tom celle, manglende lenke, delt/felles anbefaling og særskilt anbefaling.
- [x] **P3.5** Ta vare på kilde-URL, hentet tidspunkt med tidssone, eventuell kildeoppdatering, kildeversjon, kontrollsum, tabellkoordinater, identifikatorer og importørversjon for hver oppføring.
- [x] **P3.6** Lag en fullstendig dekningsrapport per tabell: forventede celler, funnet lenke, vellykket hentet, eksplisitt uten lenke, feil/til kontroll og ekskludert av beslutning. Feil eller manglende datadekning skal ikke telles som «ferdig importert».
- [x] **P3.7** Gjør importen deterministisk og repeterbar, og vis differanse mot forrige innhenting. Nytt kildeuttrekk skal aldri selv publisere nye kliniske regler.
- [x] **P3.8** ChatGPT kontrollerer representative kilder fra hver tabell, inklusive Stop, gruppeanbefaling, utvasking, depot og én bevisst manglende celle.

**Resultat (27.10.2026):**

*Rettigheter (P3.1).* Psychiatrienet eies av forlaget De Tijdstroom og har ingen lisens eller bruksvilkår som tillater kopiering; repoet er offentlig. Ingen tekst fra kilden er derfor lagret, verken i repoet, internt eller midlertidig på disk: ikke anbefalingene, avsnittsoverskriftene, fotnotene, lenketitlene eller lenketekstene. Det gjelder også P1-bildene (`psychiatrienet-tabeller.json`, `psychiatrienet-lenker.json`) og P1-skriptet, som ikke lenger har mellomlager; alle tre datasettene har en fast liste over tillatte felt (`src/verktoy/kildefelt.ts`) som skriptene kontrollerer før de skriver. Det som lagres, er et minimum av metadata for å vise til og følge med på hver anbefaling: adresse, tabellkoordinater og lenker, revisjon, tidspunkt, kontrollsummer, legemiddelnavnene i retningen siden selv oppgir, hva slags avsnitt den har, og navnene i faktaboksene. Det er ikke fastslått at et systematisk uttrekk av denne strukturen er fritt hvis samlingen har databasevern; det er heller ikke fastslått at den har det. Notatet `docs/verktøy-p3-rettigheter.md` skiller opphavsrett (uttrykksform) fra databasevern, vurderer intern lagring, egne regler, fullstendig systematisk overføring og offentlig visning hver for seg, og har et utkast til henvendelse om tillatelse. Produktbeslutningen om at kildeteksten aldri vises (avsnitt 1) er tatt inn.

*Import (P3.2–P3.5).* `npm run verktoy:kildeimport -- hent` henter de tre tabellene og hver side de lenker til, én om gangen, og legger dem som et uttrekk i kildearkivet `src/data/verktoy/psychiatrienet-kildearkiv.json` (lesingen i `src/verktoy/kildeside.ts`, arkivet i `src/verktoy/kildearkiv.ts`). Sidene for johannesurt og Start-kolonnen hentes ikke. Forbigående serverfeil (429, 5xx, brudd) prøves på nytt, og vedvarer de, stopper innhentingen uten å skrive noe (`src/verktoy/kildehenting.ts`), så bare reelle svar som 404 registreres som hull. Oppføringene lages av arkivet og P1-kartleggingen i `src/verktoy/kildeanbefalinger.ts`: én per celle, med tabell, rad og kolonne, virkestoffer, retning (bytte, tillegg eller seponering), formulering (LA, ER, MA), kildeside, URL, revisjon, tidspunkt, uttrekk, to kontrollsummer (hele siden og selve anbefalingen), om den er gruppebasert, delt med andre celler eller har samme tekst som en annen side, om den er tilgjengelig, og kjente kildeproblemer. Alle har status «kildeoppføring», aldri regel. Uttrekk 1 (27.10.2026 kl. 21:00–21:09 UTC): 994 sider, **1 044 anbefalinger** – Combining Moodstabilizers 110, Switching Antidepressants 529 (506 bytter og 23 Stop), Switching Antipsychotics 405 (76 gruppebaserte, 54 celler som deler siden «Depot-Depot», og 6 bytter mellom paliperidondepotene i en undertabell på siden for Paliperidone_ER → Paliperidone_ER, som P1 ikke hadde sett).

*Stop-lenkene.* Vortioksetin og doksepin er hentet fra kildens egne sider på en annen adresse (`stop-vortioxetine`, `stop-doxepin`) og merket slik. For fenelzin finnes ingen Stop-side på noen adresse eller i søket på nettstedet; den står som ikke tilgjengelig, og ingen anbefaling er laget.

*Dekning og endringer (P3.6–P3.7).* `docs/verktøy-p3-kildegrunnlag.md` (laget av arkivet) viser hver celle i hver tabell med status: hentet, hentet fra annen adresse, ikke tilgjengelig, undertabell, ingen anbefaling, ekskludert (49 johannesurt) og ikke importert (23 Start). Arkivet vokser bare: en ny kjøring legger til et nytt uttrekk, en uendret side får bare uttrekket registrert, en endret side får en ny versjon ved siden av den gamle, og rapporten viser hva som er nytt, endret og borte. Ingenting i arkivet brukes av appen eller blir en regel.

*Kildeproblemer som er funnet* (ikke rettet, til P4): sidene for tre par i Combining Moodstabilizers (aripiprazol med lamotrigin, risperidon og ziprasidon) oppgir motsatt retning av tabellen; faktaboksen for Rest AP på sidene har andre medlemmer enn tabellen (mangler flufenazin og promazin, og på 24 sider også ziprasidon, men har paliperidon); sidene for Paliperidone_ER kaller formuleringen «Paliperidone LA»; Haloperidol_LA → Zuclopenthixol_MA har nøyaktig samme tekst som det perorale Haloperidol → Zuclopenthixol_MA.

**Kontroll:** `src/__tests__/verktoykildegrunnlag.test.ts` kontrollerer lesingen av en side (retning, grupper, undertabell, at kontrollsummen ikke endres av MediaWikis tidsstempler, og at ingen tekst eller overskrift tas med), hentingen (en 404 godtas med én gang, 429/5xx/brudd prøves på nytt og stopper innhentingen når de vedvarer, og skriptet skriver bare arkivet og rapporten til disk), at arkivet bare vokser og viser endringer uten å endre gamle versjoner, og for det virkelige uttrekket: fullstendighet mot tabellene og P1, retning, grupper, den delte depotsiden, formuleringer og undertabellen, Stop-kolonnen og de tre Stop-lenkene, johannesurt og Start, at arkivet og de to P1-bildene bare har feltene i den faste listen over tillatte felt (med form på verdiene, så et navnefelt ikke kan inneholde en setning), at verken P1- eller P3-skriptet mellomlagrer sider på disk eller skriver uten feltkontrollen, at bare verktøymodulene leser det, og at rapporten er oppdatert.

**Spørsmål til P4:**

- Tillatelse fra De Tijdstroom (utkast i rettighetsnotatet): uten den lages OUSFARs regler som selvstendige faglige vurderinger per kombinasjon, ikke som en fullstendig systematisk overføring av tabellsettet. Skal tabellsettet likevel overføres i sin helhet, må databasespørsmålet avklares først.
- Kildeteksten vises aldri, heller ikke oversatt eller omskrevet (avsnitt 1): regelmodellen i P4.1 skal derfor ikke ha felt for kildetekst.
- Fenelzin har ingen Stop-anbefaling: skal nedtrapping av fenelzin være uten støtte, eller bygges på en annen kilde?
- Rest AP: skal gruppen følge tabellen (med flufenazin, promazin og ziprasidon) eller faktaboksen på sidene (med paliperidon)? Gjelder også om paliperidon skal arve gruppeanbefalingene.
- De seks kombinasjonssidene med motsatt retning: hvilken retning gjelder anbefalingen egentlig?
- Paliperidone_ER: gjelder sidene en- eller tremånedersdepot (Xeplion, Trevicta, Byannli), når de kaller den «LA»? Undertabellen skiller dem.
- Haloperidol_LA → Zuclopenthixol_MA: er det riktig at depot og peroral haloperidol har samme anbefaling?
- Stop-sidene for vortioksetin og doksepin er hentet fra en annen adresse enn tabellen lenker til; P4 bør bekrefte at det er de riktige.

**Akseptanse:** Dokumentert komplett oversikt over *tilgjengelig* kildemateriale, med eksplisitte hull og sporbar innhentingsdato. De lagrede anbefalingene er **ikke** ennå klinisk godkjente beregningsregler.

### P4 – Kildeuavhengig, faglig validert regelmodell

**Kildetekst:** Regelmodellen har ingen felt for kildens tekst. En regel er OUSFARs egen faglige vurdering, formulert matematisk, med kildehenvisning til kildeoppføringen (P3); den er ikke en oversettelse eller omskriving av kilden (avsnitt 1). Uten tillatelse fra utgiveren lages regler per kombinasjon som selvstendige vurderinger, ikke som en fullstendig systematisk overføring av tabellsettet (`docs/verktøy-p3-rettigheter.md`).

- [x] **P4.1** Definer egne objekter for kildeoppføring, faglig fortolkning, versjonert regelsett, godkjenningsstatus og beregningsresultat. Et regelsett skal kunne bruke andre kilder enn Psychiatrienet senere.
- [x] **P4.2** Støtt: prosent av **startdose**, prosent av **aktuell dose**, faste doser, intervall i dager/uker, mål-/startdose, overlapp, sekvensielt bytte, pauser/utvasking, dosegrenser, administrasjonsformer og betingelser.
- [x] **P4.3** Skil tydelig mellom bindende krav (f.eks. nødvendig utvasking, begrenset overlapp, formulering) og veiledende preferanser (f.eks. omtrentlig prosent og ønsket trinnlengde).
- [x] **P4.4** Klassifiser kildene som **entydig beregnbar**, **beregnbar etter eksplisitt faglig avklaring**, **bare tekstlig veiledning** eller **mangler anbefaling**. Ingen automatisk regel ved tvetydighet.
- [x] **P4.5** Beskriv for hver foreslått generalisering hva som er kildetro og hva som er OUSFARs selvstendige faglige tilpasning. Ikke bruk samme klassifikasjon for «kildeoppføring» og «godkjent anbefaling».
- [x] **P4.6** Vurder klinisk ulike nedtrappingsstrategier (lineær, gjentatt prosentvis, hyperbolsk/ikke-lineær) og grenser for når ekstra trinn er forsvarlige. Flere trinn er et mulig valg, ikke automatisk en forbedring.
- [x] **P4.7** Definer minst ett lite pilotsett med ulike regelklasser og konkrete, forventede beregningseksempler. Prioriter enkel seponering, krysstapering, fast opptrapping, MAO-utvasking, gruppebasert antipsykotikabytte og depot.
- [x] **P4.8** ChatGPT gjør uavhengig kildekontroll og stresstest av pilotreglene; uenigheter avgjøres eksplisitt før de merkes «klinisk godkjent». *Lukket som kontrolloppdrag for den første avgrensede leveransen 31.10.2026 (kontrollørens disposisjon av leveranseomfanget): depotreglene og sertralin → mirtazapin er godkjent i oppgitt omfang; fluoksetin → fenelzin og olanzapin → kvetiapin er kontrollert og ikke godkjent og sperret for klinisk bruk. Det gjør dem ikke faglig validerte; en senere aktivering krever en ny kontroll i en egen PR (`docs/verktøy-p4-regelmodell.md` §11).*

**Sperrende kontrollport:** Ingen kildebasert automatisk doseplan vises klinisk før tilhørende regelversjon er godkjent og har testsaker som dokumenterer fortolkningen.

**Resultat (28.10.2026, til faglig kontroll):** Regelmodellen er `src/verktoy/regler/` og beskrevet i `docs/verktøy-p4-regelmodell.md`. Den holder seks ting fra hverandre (P4.1): kilden (dokument, versjon, hentetidspunkt, kontrollsum, og for hver henvisning sted og et kort faktum med egne ord; Psychiatrienet bare som id-en til P3-oppføringen), den faglige fortolkningen (kildetro, OUSFARs tilpasninger, forutsetninger, usikkerhet), den matematiske regelen (forløp med faser: hold, nedtrapping, fast opptrapping, vedlikehold, seponering, depotinjeksjoner og forløp uten beregning; start på en dag eller etter utvasking; overlapp til et annet forløp er avsluttet), betingelsene (inndatakrav uten standardverdier, bekreftelser, unntak, gruppemedlemmer med vurdering), godkjenningen (status med historikk per regelversjon) og beregningsresultatet (modellberegning eller stopp med grunner, kontroller, versjoner, `klinisk_godkjent`). Nedtrapping kan være prosent av aktuell dose (med mindre prosent ved lav dose og sluttdose), prosent av startdosen, faste mg eller hyperbolsk (like trinn i beregnet reseptorbinding) (P4.2, B1). Hver verdi er et bindende krav eller en veiledende preferanse, med kilde eller merket OUSFAR-forslag (P4.3), og hver regel er klassifisert som entydig beregnbar, beregnbar etter avklaring, bare tekstlig eller uten anbefaling (P4.4); kontrollene sikrer at en regel med forslag ikke kan merkes entydig eller godkjennes. Strategiene er vurdert i notatets avsnitt 6 (P4.6).

*Pilotsettet (P4.5, P4.7)* er åtte regler med 26 regneeksempler regnet ut for hånd: seponering av escitalopram (gjentatt prosentvis) og citalopram (hyperbolsk, alternativ strategi), kryssnedtrapping sertralin → mirtazapin, fluoksetin → fenelzin med 35 dagers utvasking, olanzapin → kvetiapin med fast opptrapping, gruppen Rest AP → aripiprazol (bare zuklopentiksol foreslått; de andre medlemmene stopper), og oppstart av Abilify Maintena og Xeplion fra peroral behandling. Kildene er preparatomtaler fra DMP og EMA, NICE NG222, Sørensen mfl. 2022, Horowitz og Taylor 2019 og Keks mfl. 2016 og 2019, hentet 28.10.2026 med kontrollsum. Psychiatrienet er bare referanse (P3-oppføringens id); ingen regel bygger på eller gjengir teksten, og tabellsettet er ikke overført. Alle regler har status «til faglig kontroll»; ingen er klinisk godkjent. `docs/verktøy-p4-pilotsett.md` (laget av reglene) viser hver regel med kilder, parametre, betingelser, forutsetninger, usikkerhet og beregnede eksempler. Spørsmålene til P4 fra P3 er besvart i notatets avsnitt 8, og spørsmålene til faglig kontroll står i avsnitt 9.

**Kontroll:** `src/__tests__/verktoyregler.test.ts` kontrollerer hver strategi ved grenseverdiene (dose lik sluttdose og grensen for lav prosent, siste trinn under null, antall hyperbolske trinn og like trinn i binding), datoer over årsskifte og kortere måneder, utvasking, at hvert regneeksempel gir det som er regnet ut for hånd, at beregningen stopper og sier alle grunnene (unntak, ukjent pasientforhold, manglende bekreftelse, dose utenfor området, manglende måldose, gruppemedlem som ikke er vurdert, manglende verdi, bare tekstlig eller avvist regel, for kort nedtrapping, dose som mangler i omregningstabellen), at den er deterministisk og bærer versjonene, at bare en klinisk godkjent regelversjon gir `klinisk_godkjent`, at ingen pilotregel er godkjent, at Psychiatrienet bare er referanse til en eksisterende P3-oppføring, at kontrollene slår ut på feil (innhold fra Psychiatrienet, johannesurt, ukjente virkestoffer og kilder, gruppemedlemmer som ikke er P1-gruppens, forslag i en regel merket entydig, godkjenning uten uavhengig kontrollør, regneeksempler som ikke stemmer), og at rapporten er oppdatert. Hva appen får bruke av reglene og motoren, kontrolleres fra P6 av `src/__tests__/verktoyapp.test.ts`. `npm run verktoy:regler -- kontroll` kjører de samme kontrollene.

*Rettet etter første kontroll (28.10.2026, notatets avsnitt 11):* En klinisk godkjenning gjelder nå bare nøyaktig den regelversjonen og det fingeravtrykket (SHA-256 av regelens innhold og kildeversjoner) som ble kontrollert, og `beregn` setter `klinisk_godkjent` bare da. Hvert unntak må besvares ja eller nei; ukjent stopper. Indikasjon og formulering må bekreftes der de endrer doseringen. Et dosespenn i en omregningstabell (Xeplion 3 mg) krever klinikerens valg. Datoer, inndata og parametre valideres strengt, og beregningen stopper kontrollert i stedet for å kaste. Psychiatrienet-referansen kontrolleres mot regelens type, retning, virkestoff eller gruppe og formulering, og rapporten sier hvor mange regler som faktisk er godkjent. Fire regler er endret til versjon 2 og sendt til kontroll på nytt; ingen er klinisk godkjent, og de uavklarte valgene er fortsatt uavklarte. *Andre kontroll:* OUSFARs egne valg har nå opprinnelse og avklaring hver for seg, så en regel som bygger på dem kan godkjennes etter uavhengig avklaring uten å ommerkes som kildefakta (regelmodell versjon 2), og hver parameter må ha enheten feltet krever; forløpenes startdager og den ferdige planen kontrolleres også.

### P5 – FEST-tilpasset, deterministisk beregningsmotor

**Kildetekst:** Motoren regner bare med godkjente OUSFAR-regler og viser aldri kildens tekst (avsnitt 1).

- [x] **P5.1** Bruk den **eksisterende** nattlige FEST-synkroniseringen og «Hent nå», ikke en parallell importør. Sjekk status og dato for siste vellykkede uttrekk.
- [x] **P5.2** Definer dosebyggesteiner per faktisk preparat, legemiddelform og styrke (inkludert enhet, saltforhold, administrasjonsvei og eventuelle dosebegrensninger).
- [x] **P5.3** Beregn halve/fjerdedels tabletter **bare** når informasjon for akkurat dette preparatet tillater det. Uavklart deling betyr ikke delbart; ikke anta at kapsler eller modifisert frisetting kan åpnes/deles/knuses.
- [x] **P5.4** Skill mellom markedsført/registrert preparat, godkjenningsfritak, avregistrert og midlertidig utgått. FEST er ikke sanntidsbeholdning i apotek. Manglende bekreftet norsk løsning skal vises som begrensning.
- [x] **P5.5** Implementer ønsket faglig dosekurve **før** praktisk dosevalg. Beregn oppnåelige doser og velg en plan som først oppfyller harde sikkerhetskrav, deretter minimerer doseavvik og praktisk kompleksitet.
- [x] **P5.6** Legg til presis avrunding, doseenheter, maksimum/minimum, trinnvarighet, ikke-negative doser, riktig håndtering av dag 1 og korrekte kalenderdatoer ved valgfri startdato. Avvik fra ønsket plan må dokumenteres.
- [x] **P5.7** Støtt to samtidige legemiddelforløp uten å glemme utvaskingsperioder; for depot må tidspunkt og varighet håndteres som egen tidsmodell, ikke som perorale daglige doser.
- [x] **P5.8** Mangler gyldig regel, preparat eller gjennomførbar dose: stans beregningen, oppgi grunnen og vis eventuell godkjent OUSFAR-fagtekst (aldri kildens tekst); ikke gjett eller utvid en regel lydløst.
- [x] **P5.9** Merk hver beregnet plan med kilde-/regelversjon, beregningsmotorversjon og FEST-uttrekkets dato. Like inndata og like versjoner skal gi samme resultat.
- [x] **P5.10** Lag automatiserte enhets-, grense- og egenskapstester, særlig for prosentdefinisjoner, deling, ikke-delbare depotpreparater, manglende styrker, utvasking og runding. ChatGPT kontrollerer klinisk meningsinnhold i testtilfellene. *Kontrollert av ChatGPT 28.10.2026: [kommentar i PR #283](https://github.com/peohol/ousfar/pull/283#issuecomment-6469359107).*

**Akseptanse:** Samme motor brukes i alle tre verktøy. Ingen dose kan presenteres som fysisk gjennomførbar uten et spor til konkrete, tillatte preparatbyggesteiner.

**Resultat (28.10.2026, ferdig etter kontroll):** Doseplanmotoren er `src/verktoy/motor/` og beskrevet i `docs/verktøy-p5-beregningsmotor.md`. Den leser preparatene i den formen `les_legemidler` gir dem, fra den eksisterende FEST-synkroniseringen, og stopper uten en vellykket henting (P5.1). Hvert preparat blir en byggestein med mg moderstoff per tablett, kapsel, injeksjon eller dråpe, formulering, administrasjonsvei, preparattype og markedsstatus; kombinasjoner, styrker oppgitt for et salt, flytende former per ml og styrker som ikke er én verdi brukes ikke, og grunnen står som begrensning (P5.2). Tabletter deles bare når FEST sier delbar i 2 eller 4 for preparatet; kapsler, dråper og injeksjoner aldri (P5.3). Registrerte preparater brukes; godkjenningsfritak bare etter uttrykkelig valg; utgåtte, avregistrerte og meldt avregistrerte preparater ikke i perioder de ikke finnes; FEST er ikke lagerstatus (P5.4). Motoren beregner først den ideelle kurven med P4, så én døgndose per periode som oppfyller regelens toleranse og dosegrenser og kurvens retning, med minst avvik og så minst kompleksitet, valgt for hele forløpet samlet (P5.5, P5.6, B3). Uten toleranse i regelen godtas bare nøyaktige doser. Samtidige forløp, utvasking (kontrollert på nytt), depot med én hel injeksjon av preparatet regelen nevner, og kalenderdatoer håndteres (P5.7). Mangler regel, preparat, valg av form eller en dose innenfor rammene, stopper beregningen med grunnen og viser bare publisert OUSFAR-fagtekst (P5.8). Hver plan har regel- og motorversjoner, fingeravtrykk, FEST-uttrekkets dato og en kontrollsum over preparatene, og er deterministisk (P5.9). Regelmodellen er versjon 3 med tre valgfrie felt per forløp (`dosevalg`, `klasser`, `preparater`); pilotreglene er ikke endret. En plan er klinisk bare med en gyldig klinisk godkjent regelversjon, ikke-syntetisk regel og en FEST-kopi med gyldige tidsstempler, kontrollert høyst 48 timer tilbake og høyst 5 minutter fram i tid; appen skal bare bruke `kliniskDoseplan`, som stopper alt annet. Ingen pilotregel er godkjent, så ingen klinisk plan kan lages ennå. Fra P6 bruker appen motoren bare gjennom `kliniskDoseplan` i `src/verktoy/doseplan.ts`.

**Kontroll:** `src/__tests__/verktoymotor.test.ts` kontrollerer lesingen av FEST (deling, kapsler, modifisert frisetting, styrke, salt, flytende former, preparattyper, markedsstatus med meldte endringer, rekkefølge), sammensetningen av doser (deling per preparat, rammene for hele døgndosen, injeksjoner), valget (retning også fra aktuell dose i første periode, avrunding ved likt avvik i hvert trinn, toleransen nøyaktig på grensen og rett over, dosegrenser, flate trinn, avregistrering i planperioden), at den ideelle kurven fra P4 bevares for hver strategi, utvasking, depot, kildedataene, versjonene, determinisme uavhengig av rekkefølge, at den aldri kaster, at hver dose har et spor til brukbare preparater med tillatt deling, sperren for alle åtte pilotregler og for syntetiske regler, FEST-kopiens tidsstempler ved grensene med en positiv kontroll som bare finnes i testen, fagteksten, de 22 syntetiske testtilfellene og at rapporten er oppdatert. Motoren er også prøvekjørt mot FEST-filen 28.10.2026 (notatets §10).

### P6 – Felles navigasjon og brukergrensesnitt

**Kildetekst:** Planvisningen viser OUSFARs regler og kildehenvisninger med lenke til kilden, aldri kildens tekst, sitater eller oversettelser av den (avsnitt 1).

- [x] **P6.1** Lag et verktøyregister med stabil ID, navn, søkealiaser og rute per verktøy. Det skal være enkelt å legge til senere verktøy.
- [x] **P6.2** Bygg om sidemenyen med to tydelige valg: Verktøy og Stoffregister. Bevar eksisterende stoffregister, favoritter, tastaturflyt, Ctrl+M, tilgjengelighet og gjenoppretting etter oppdatering.
- [x] **P6.3** Vis de tre verktøyene i verktøymenyen; ingen gruppeetiketter som «Rest AP» eller «Partial agonist» som valg for virkestoff.
- [x] **P6.4** La søk på navn og relevante aliaser finne verktøyene som **trefftypen Verktøy**, uten å blande dem med stoff- eller preparattreff. Bevar eksisterende søkeflyt.
- [x] **P6.5** Gi hvert verktøy en stabil, delbar adresse; navigasjon og direkte åpning skal fungere i tråd med OUSFARs eksisterende rutemodell.
- [x] **P6.6** Del felles inndatafelter: virkestoff med autoforslag, nåværende dose, valgt formulering/preparat når nødvendig, måldose for nytt virkestoff og valgfri startdato. Legg til felter betinget av type bytte.
- [x] **P6.7** Vis en konkret dag-/datotabell med hvert virkestoffs dose, preparatstyrke, tablettantall/-deler, relevante advarsler, antakelser, kilder og avvik fra kildens eksempel.
- [x] **P6.8** Gjør det tydelig når planen er beregnet, når den bare er en tekstlig anbefaling, og når kombinasjonen ikke er støttet. Ingen skjult default-måldose.
- [x] **P6.9** Støtt mobil, tastatur, skjermleser, lyst/mørkt tema og utskrift/kopiering uten å endre eksisterende fortolkningsfunksjoner. Ikke lagre pasientidentifiserende data i repo, tester eller logger.

**Akseptanse:** Verktøy kan åpnes både fra sidemeny og søk; stoffregisteret fungerer som før.

**Resultat (28.10.2026, til produktkontroll):** Verktøyregisteret (`src/verktoy/register.ts`) har de tre verktøyene med stabil ID, norsk navn, beskrivelse, ikon, kildetabell og søkealiaser: `trappe-ned-antidepressiv`, `bytte-antidepressiv` og `bytte-antipsykotikum`. Et nytt verktøy er én oppføring der (P6.1). Sidemenyen heter nå «Meny» og har to faner, Stoffregister (som før, og valgt når menyen åpnes første gang) og Verktøy, med piltastene mellom fanene; Ctrl+M, Esc, fokusfellen, favorittene og gjenopprettingen virker som før, og fanen som sist var valgt tas vare på (P6.2, P6.3). Fagsøket og søkesiden viser verktøyene som egen trefftype «Verktøy», funnet på navn og aliaser fra begynnelsen av ordene, før treffene i fagstoffet og uten å blandes med dem; søkesiden har et eget filter for dem (P6.4). Hvert verktøy har adressen `#/verktoy/<ID>` og oversikten `#/verktoy`, med direkte åpning, tilbake og fram som de andre sidene (P6.5).

Feltene er felles for alle verktøy (`src/components/verktoy/`): virkestoff med forslag fra verktøyets virkestoffer (gruppene løst opp i medlemmene, johannesurt aldri med), formuleringen bare når kilden har flere og aldri valgt for brukeren, aktuell døgndose, måldose bare når regelen spør etter den og aldri utfylt av verktøyet, valgfri startdato, bekreftelser og unntak fra regelen, strategi når flere regler passer, og formulering og legemiddelform fra FEST når preparatene har flere (P6.6). Hva siden viser, følger regelstatusen (`src/verktoy/tilgjengelighet.ts`): beregning bare med en gyldig klinisk godkjent regel som kan beregnes; bare OUSFARs fagtekst for en godkjent regel uten beregning; «Beregning er ikke tilgjengelig fordi faglig kontroll av regelen gjenstår» for en regel som ikke er godkjent; og «Ikke støttet» når det ikke finnes noen regel, når fra og til er samme legemiddel, eller for middels langtidsvirkende injeksjoner. Med dagens åtte pilotregler viser alle kombinasjonene de dekker, at faglig kontroll gjenstår (P6.8).

Doseplanen (`src/verktoy/planvisning.ts`, `Doseplanvisning.tsx`) er en tabell med dager og datoer og én kolonne per virkestoff med døgndose, styrker, antall og deling, «Seponert» første dag uten dose og depotinjeksjonene som egne rader; under står advarsler, avvik fra regelens kurve, antakelser, usikkerhet, preparatene, kontrollene, kildehenvisninger (Psychiatrienet bare som kildeoppføring) og versjonssporet (regel, regelsett, modell og motorer, FEST-uttrekket og preparatgrunnlaget). Planen kan kopieres som tekst og skrives ut; utskriften har bare planen, og kopien har de samme delene som skjermen (én felles liste over delene), med administrasjonsformen ved hver dose (P6.7). På smale skjermer stables tabellen per dag (P6.9).

*Klinisk sperre:* Appen bruker motoren bare gjennom `kliniskDoseplan` i `src/verktoy/doseplan.ts`, med preparatene lest fra FEST med den eksisterende `les_legemidler` i det planen beregnes. En plan vises bare når den er klinisk, regelen og fingeravtrykket fortsatt er de samme, FEST-kopien fortsatt er fersk og preparatstatusen gjelder i dag; endres et felt, tas planen bort, og bare svaret på den siste beregningen vises. Skifter virkestoffet, formuleringen eller valget på den andre siden, tømmes de avhengige feltene (dose, måldose, startdato, strategi, bekreftelser, unntak, form og godkjenningsfritak); skifter strategien, tømmes alt som hørte til den gamle strategien, mens aktuell dose og startdato blir stående. En ren oppdatering av appen beholder feltene. Planen tas aldri vare på — verken ved en oppdatering av appen, i adressen eller i nettleseren. Feltene tas vare på med `useBevart`, og planen må da beregnes på nytt, med ny henting fra FEST og ny kontroll av godkjenningen. Modellberegningene, de syntetiske testdataene, rapportene og kildearkivet når ikke appen.

**Kontroll:** `src/__tests__/verktoyregister.test.ts` kontrollerer registeret, adressene, søket, at virkestoffvalgene bare er virkestoffer (ingen grupper, ikke johannesurt), regelstatusen for alle åtte pilotregler og at oversikten bare teller regler som kan beregnes, retning, formulering og verktøy, at en regel endret etter godkjenningen ikke er tilgjengelig, at ingen måldose er skjult, at pilotreglene aldri gir en plan selv med fersk FEST, planvisningen med dager, datoer, deling og depotinjeksjoner, og at foreldet, manglende, ugyldig og ikke-FEST-data og en ny dag stopper eller tar bort planen. `src/__tests__/verktoyside.test.tsx` kontrollerer verktøysidene: oversikten, sperren med pilotreglene uten henting fra FEST, valget av formulering og form, planen, kopieringen (med de samme delene som skjermen) og utskriften, at bytte av virkestoff med overlappende formuleringer og bytte av strategi tømmer de gamle valgene, at et eldre svar fra FEST ikke erstatter et nyere, at endrede inndata, foreldet FEST og en ny dag tar planen bort, feil fra FEST, og at feltene, men ikke planen, kommer tilbake etter en oppdatering. `src/__tests__/verktoyapp.test.ts` følger importene fra `src/main.tsx` og håndhever at appen når verktøysidene, at modellberegningene, de syntetiske testdataene, rapportene, kildearkivet og testene ikke er med, og at `kliniskDoseplan` er den eneste veien til en plan (den erstatter testene fra P4 og P5 som forbød all bruk). `navigasjon.test.tsx`, `favoritter.test.tsx` og fagsøktestene kontrollerer menyen med fanene og tastaturet, Ctrl+M, åpning fra menyen, fra søket og fra adressen, og at stoffregisteret og søket virker som før. De positive visningene bruker bare isolerte testdata (`src/__tests__/hjelp/verktoyplan.ts`) med regler godkjent i testen. Visuelt kontrollert i Chromium på 1280 og 390 punkter bredde i lyst og mørkt tema, og som utskrift til PDF.

### P7 – Første brukerrettede verktøy: Trappe ned antidepressiv

**Kildetekst:** Stop-anbefalingene brukes som kildegrunnlag for egne, godkjente regler; verktøyet viser aldri kildens tekst (avsnitt 1).

- [x] **P7.1** Bruk Stop-kildene for samtlige inkluderte antidepressiva og registrer regelstatus for hvert stoff.
- [x] **P7.2** Inndata: valgt stoff, gjeldende dose og valgfri startdato; etterspør preparat/formulering når doseberegningen krever det.
- [x] **P7.3** Generer dag-for-dag eller trinnvis plan helt til seponering, med konkret tilgjengelig dosebygging.
- [x] **P7.4** Kontroller typiske og utypiske startdoser, for rask nedtrapping, små sluttdoser og manglende norske styrker.
- [x] **P7.5** ChatGPT kontrollerer et representativt utvalg, inkludert minst én langvarig og én rask kildevariant, før klinisk publisering. *Lukket som kontrolloppdrag for den første avgrensede leveransen 31.10.2026 (kontrollørens disposisjon av leveranseomfanget): hvert stoff har et dokumentert utfall – kontrollert og godkjent i oppgitt omfang (bupropion og agomelatin som fagtekst, vortioksetin 20 → 15 mg), kontrollert og ikke godkjent, eller bare fagtekst. Reglene som ikke er godkjent, er ikke faglig validerte; aktivering av hver krever en ny kontroll i en egen PR (`docs/verktøy-p7-nedtrapping.md` §11).*

**Akseptanse:** Alle inkluderte stoffer har dokumentert status: klinisk godkjent beregning, bare fagtekst eller ikke tilgjengelig. Verktøyet skal ikke late som dekningen er større.

**Resultat (28.10.2026, til faglig kontroll):** Alle 23 antidepressiva i kildetabellen (uten johannesurt) har en status i `src/verktoy/dekning.ts` med Stop-oppføringen fra P3: 15 har en beregnbar regel under faglig kontroll, agomelatin bare fagtekst, fenelzin mangler anbefaling, og imipramin, tranylcypromin, trazodon, doksepin, dosulepin og maprotilin har en begrunnet begrensning (bare godkjenningsfritak, ingen preparatomtale eller ingen preparater i FEST). Matrisen står i `docs/verktøy-p7-dekning.md` (P7.1). De 14 nye regelutkastene og tekstregelen for agomelatin (`src/verktoy/regler/nedtrapping.ts`, `docs/verktøy-p7-regelutkast.md`) bygger på preparatomtalene (11 nye i kilderegisteret) og NICE, med et felles prinsipp der hvert OUSFAR-valg er et åpent forslag; Psychiatrienet står bare som referanse. Hver plan er et startforslag som må bekreftes, og regelen gjelder ikke etter seponeringssymptomer ved et tidligere forsøk. Sluttdosen er klinisk (en firedel av laveste døgndose), ikke en styrke. Paroksetin og venlafaksin trappes langsomt ned (25 % per trinn); paroksetins raske studienedtrapping fra preparatomtalen står bare i et sammenligningssett utenfor verktøyet (`docs/verktøy-p7-sammenligning.md`). Escitalopram dekkes av pilotregelen fra P4 (P7.2). Verktøyet bruker pilotsettet og P7-reglene sammen, gir aktuell dose og formulering til doseplanmotoren fra P5, og forklarer hvorfor et stoff uten regel ikke kan trappes ned. Planene ender med seponering, og et trinn som ikke kan gis nøyaktig, gir en forklart stopp med de nærmeste dosene, aldri et avvik uten godkjent toleranse (P7.3). Testene dekker vanlige og uvanlige startdoser, lave restdoser, rask og langvarig nedtrapping, lave sluttdoser som ikke kan gis med tabletter, delbare og ikke-delbare tabletter, dråper og mikstur, manglende norske styrker og fersk og foreldet FEST (P7.4). Faglige beslutninger før P4.8 og P7.5 står i `docs/verktøy-p7-nedtrapping.md` §11, og endringene etter kontrollene i §12. Etter andre kontroll (regelversjon 3) bygger tempo og trinnstørrelse på RCPsych: 50 % eller 10 % per trinn etter stoffets risikogruppe, 14 dager per trinn (fluoksetin 28) og minst 28 dager i alt. Forskriveren kan velge trinnstørrelse (5–50 %) og trinnlengde (14–28 dager) innenfor regelens områder, og sluttdosen er en uavklart modellforutsetning med et foreslått akseptkriterium (§7). **29.10.2026, regelversjon 4:** Etter den uavhengige fagvurderingen (ikke en formell klinisk godkjenning) følger valgområdene risikogruppene: høyest risiko 5–10 % (standard 10 %) og minst 28 dager; middels og lav 5–50 % (standard 25 %), minst 14 dager (fluoksetin 28) og standard 28 dager. Raskere valg krever en skriftlig begrunnelse som står i planen, og forskriveren må oppgi om behandlingstiden er lang. Dagene er minstetider, og planen tar aldri neste reduksjon automatisk. Alle sluttdoser er avvist som automatisk trinn til null, så ingen plan går til null; avslutningen vurderes individuelt. Escitalopram er flyttet fra pilotsettet til P7-reglene. Hva som gjenstår før P4.8 og P7.5, står i `docs/verktøy-p7-nedtrapping.md` §11. **30.10.2026, regelversjon 5:** Etter fagkontrollen 30.10.2026 (beslutning 3–5, ikke en klinisk godkjenning) har ingen regel en fast nedre grense: planen har en teknisk horisont på 12 reduksjoner, praktiske grenser for venlafaksin (37,5 mg) og duloksetin (30 mg), og stopper ved trinnet før et trinn som ikke kan gis, alltid med forklaring. Siste beregnede dose er aldri «siste dose før seponering», og planen foreslår ingen dato for siste dose. Hvert stoff har en langsom variant etter tidligere seponeringssymptomer (1–5 %, minst 28 dager), organfunksjon og interaksjoner må bekreftes, og en dose utenfor rammen for indikasjon eller pasientgruppe krever begrunnelse. Fluoksetin 20 mg annenhver dag er en egen valgfri regel, bupropion er bare fagtekst, den hyperbolske citalopramregelen står bare i sammenligningssettet, og paroksetins studievariant er fjernet. **30.10.2026, regelversjon 6:** Etter substanskontrollen, runde 3 (beslutning 6–9), er bare tekstreglene for bupropion (versjon 5) og agomelatin (versjon 1) klinisk godkjent, med kontrollørens fingeravtrykk, og verktøyet viser fagteksten deres med godkjenningen. Duloksetin og venlafaksin kan ikke beregnes med norske kapsler og er tekstregler. Horisonten er 12 reduksjoner (6 for de langsomme variantene), hvert trinn avrundes til dosen som vises, og en reduksjon som forsvinner i avrundingen, er ikke et trinn. Grensene for alder, indikasjon og pasientgruppe er enten maksimum (stopp) eller forsiktighet (begrunnelse), og planen stopper ved alder under 18, akutt seponering, ustabil sykdom, bytte og kontraindikasjoner. De øvrige reglene er sendt til ny uavhengig kontroll.

**Kontroll:** `src/__tests__/verktoynedtrapping.test.ts` kontrollerer dekningen mot regelsettet, P3-kildeoppføringene og FEST-uttrekket, reglene ved grensene for startdose, planhorisont, praktisk grense og lav dose, at bare bupropion og agomelatin er godkjent, med fingeravtrykkene fra kontrollen, og at hver regel viser til sin egen Stop-oppføring, at ingen plan går til null, doseplanene med syntetiske preparater, den kliniske sperren med regler godkjent bare i testen og at fortolkningen ikke bruker de nye reglene. `npm run verktoy:regler -- kontroll` kontrollerer begge regelsettene og alle regneeksemplene.

### P8 – Bytte antidepressiv

**Kildetekst:** Byttene bygger på egne, godkjente regler med kildehenvisning; verktøyet viser aldri kildens tekst (avsnitt 1).

- [ ] **P8.1** Implementer retningsbestemt fra/til-kobling; A→B og B→A skal ikke blandes.
- [ ] **P8.2** Krev gjeldende dose og en klinisk gyldig måldose/eksplisitt bekreftet standarddose for nytt stoff, pluss nødvendig preparat/formulering.
- [ ] **P8.3** Støtt overlapp, sekvensielt bytte, utvasking, farmakokinetisk betingede særregler og valgfrie datoer.
- [ ] **P8.4** Legg inn testtilfeller for MAO-hemmere, fluoksetinrelaterte lange utvaskinger, betydelige interaksjoner og andre kombinasjoner med egne sikkerhetsvilkår.
- [ ] **P8.5** Ingen automatisk plan når kilden ikke tilbyr bytte eller det ikke finnes en klinisk godkjent generalisering.
- [ ] **P8.6** ChatGPT kontrollerer høy-risiko- og grensekombinasjoner.

**Akseptanse:** Begge virkestoffers doser og perioder er entydige; ingen utvaskings-/overlappskrav brytes av doseoptimaliseringen.

### P9 – Bytte antipsykotikum: perorale varianter

- [ ] **P9.1** Eksponer faktiske virkestoffer i søk; løs opp gruppene til hvert medlem med eksplisitt kildearv.
- [ ] **P9.2** Marker gruppeanbefaling som gruppeanbefaling. Ikke regn hvert gruppemedlem som særskilt validert før den faglige kontrollen.
- [ ] **P9.3** Støtt peroral umiddelbar/modifisert frisetting når det er en reell formulering i kildene og FEST. Ikke bytt formulering implisitt.
- [ ] **P9.4** Test krysstapering, særskilt opptrapping, farmakokinetiske overganger og kombinasjoner uten anbefaling.
- [ ] **P9.5** ChatGPT kontrollerer utvalgte individuelle og gruppebaserte regler.

**Akseptanse:** De oppførte virkestoffene gir bare de faktisk støttede kombinasjonene; ingen gruppesnarvei overstyrer særregler.

### P10 – Bytte antipsykotikum: depot og andre administrasjonsformer

- [ ] **P10.1** Kartlegg konkret preparat, formulering og intervall for relevante depotantipsykotika mot FEST og preparatomtaler.
- [ ] **P10.2** Vis tilleggsvalg **bare** når valgt virkestoff har relevant administrasjonsform, inkludert eventuelle LA-/MA-varianter.
- [ ] **P10.3** Be om siste injeksjonsdato, dose/intervall og øvrige nødvendige detaljer; håndter neste injeksjonsdato og eventuell peroral overlapp når regelen krever det.
- [ ] **P10.4** Skill depot→depot, peroral→depot og depot→peroral. Respekter at Psychiatrienet mangler flere kombinasjoner; ikke konstruer dem automatisk.
- [ ] **P10.5** Kontroller depotspesifikke regler og produktforskjeller uavhengig, inklusive mulige variasjoner innenfor samme virkestoff og intervalklasse.
- [ ] **P10.6** ChatGPT kontrollerer depotcasene før de gis status klinisk godkjent.

**Akseptanse:** Ingen preparater med ulik frigjøringsprofil eller injeksjonsintervall behandles som om de var like; manglende støtte vises eksplisitt.

### P11 – Klinisk godkjenning og kontrollert publisering

- [x] **P11.1** Lag testmatrise: normaldose, høy/lav dose, uvanlig dose, 1/2 og 1/4 tablett, ikke-delbar tablett, manglende styrke, uregistrert preparat, utgått preparat, manglende kilde, MAO-utvasking og depotcase. *112 syntetiske kasus for de godkjente reglene, gjennom samme vei som verktøysiden (`src/verktoy/regler/pilotmatrise.ts`, `docs/verktøy-p11-testmatrise.md`); dekningen av hvert punkt står i `docs/verktøy-p11-publisering.md` §2.1.*
- [x] **P11.2** Kjør relevante tester, npm test, npm run build og migrasjonskontroller for hver implementerings-PR; dokumenter eventuelle avvik. Eksisterende fortolkningsregler må forbli uendret. *Også at ingen regel som ikke er godkjent gir en plan etter oppdatering, navigering, endret regelversjon eller endret FEST (§2.2); `verktoy:regler -- kontroll` kjører matrisen.*
- [ ] **P11.3** Få uavhengig faglig kontroll av regelendringer og kliniske testforventninger. Ingen blokkeringer eller uavklarte sikkerhetsspørsmål før publisering av den aktuelle funksjonen. *Reglene og fingeravtrykkene ble kontrollert og godkjent i P4/P7. PR #289 ble slått sammen 31.10.2026, men kontrollørens godkjenning av den siste versjonen, også funnene merket «Til kontrolløren» i `docs/verktøy-p11-publisering.md` §3, er ikke dokumentert i PR-en. Punktet krysses av når det er dokumentert.*
- [x] **P11.4** Gjør begrenset faglig pilot med syntetiske kasus, ikke reelle pasientdata. Registrer og rett misvisende beregninger, uklart UI og feil ved preparatvalg. *Fem funn rettet og tre observasjoner til kontrolløren (§3).*
- [x] **P11.5** Publiser bare godkjente regelversjoner; øvrige kombinasjoner skal tydelig opplyse om begrensningen. Skill mellom «beregning tilgjengelig» og «kilde anbefaler». *Publisert med 1.116.0 31.10.2026: bare de seks godkjente regelversjonene gir klinisk innhold (`verktoyklinisktilgang.test.ts`, §2.2 i `docs/verktøy-p11-publisering.md`), og alle andre opplyser at de er kontrollert og ikke godkjent eller bare fagtekst.*
- [x] **P11.6** Dokumenter rollback/deaktivering ved kritisk feil, og etterprøv et reelt kontrollert tilbakerullingsscenario. *Nødstoppen og prosedyrene er laget og testet (§4–5). Prøven i produksjonen ble gjennomført 31.10.2026: en sperre for Xeplion stoppet Xeplion-beregningen mens Abilify Maintena fortsatt kunne beregnes, og sperren ble opphevet med grunn (§5.1 punkt 5).*

**Akseptanse:** Kliniske og tekniske kontrollporter er grønnmerket per funksjon, med dokumentert sporbarhet og ingen skjulte fallback-anbefalinger.

### P12 – Vedlikehold og utskifting av kunnskapsgrunnlag

- [x] **P12.1** Kontroller kildene og rapporter reelle, relevante endringer uten automatisk å overskrive godkjente regler. *Teknisk kildekontroll publisert 31.10.2026. Redaktørvisningen og fristene på 24/72 timer slik de var før omleggingen, var ikke et godkjent sluttprodukt. Nå er kildesakene uten frister (VDR-1, 1.119.0), redaktørvisningen med faglige valg (VDR-2, 1.120.0) og varslene i verktøyene (VDR-3, 1.121.0) publisert 03.11.2026. Målbildet og akseptansekriteriene for omleggingen står i `docs/verktøy-omlegging-2026-11.md` (VDR-0–VDR-5). Den gamle testen av 72-timersfristen er utgått med kildesakene (VDR-1, 1.119.0) og ble ikke gjennomført; prøvefunn 3 er avsluttet som prøve 03.11.2026. P12.1 er fullført: akseptkriteriene i `docs/verktøy-p12-overvaking.md` §9 er kontrollert, inkludert VDR-5 med syntetiske ende-til-ende-tester og lesekontroll i produksjonen. Dette var ikke en ny skriveprøve i produksjonen. Sak 4 og 5 er teknisk avsluttet med kildebevis, og en ordinær etterkontroll fant ingen nye saker.*
- [ ] **P12.2** Legg kliniske regelversjoner og fullstendig revisjonshistorikk i et datalag uavhengig av visningen og beregningsmotoren. *P12.2–P12.4: arkitektur og trinnvis plan i `docs/verktøy-p12-regelforvaltning.md`, til vurdering før datamodellen legges om.*
- [ ] **P12.3** Lag mekanisme for å erstatte/utfylle Psychiatrienet med nye kilder uten endringer i doseberegningsmotor eller brukergrensesnitt.
- [ ] **P12.4** Nye faglige regler går samme vei: import → tydelig tolkning → tester → uavhengig kontroll → publisering.
- [ ] **P12.5** FEST oppdateres som i dag; endringer i dosebyggesteiner skal kunne varsle om at eksisterende planskisser kan bli uaktuelle ved ny beregning. *Laget 31.10.2026, til kontroll: byggesteinene de godkjente reglene kan bruke, sammenlignes hver uke med FEST-uttrekkene reglene ble kontrollert mot; endret styrke, form, delbarhet, registrering eller markedsstatus, og nye preparater i det godkjente omfanget, krever ny faglig vurdering (`docs/verktøy-p12-overvaking.md` §3).*
- [ ] **P12.6** Avklar senere om Combining Moodstabilizers skal få et eget brukerrettet verktøy. Ikke snikinnfør det i dette prosjektet.

**Akseptanse:** Kildeskifte og nye preparatdata kan håndteres kontrollert uten skjult endring i allerede godkjente kliniske regler.

**Revidert beslutning 01.11.2026:** Kliniske administratorer er faglige redaktører, ikke teknisk driftspersonell. Det skal ikke være standardfrister på 24/72 timer, tekniske beslutningsfelt eller uforståelige kontrollsummer i admin-UI. Vanlige kildeavvik skal ikke stenge verktøy. Bruk målrettet klinisk varsel eller nødstoppen bare når en vurdert risiko tilsier det. Gjennomføring, risiko- og ferdigporter står i **`docs/verktøy-omlegging-2026-11.md`**. Før omleggingen beskrev P12-notatene en løsning med frister og tekniske felt for redaktøren. Fra 03.11.2026 er VDR-1, VDR-2 og VDR-3 publisert (1.119.0–1.121.0), og `docs/verktøy-p12-overvaking.md` beskriver dagens løsning. VDR-5 (produksjonskontrollen) er godkjent og publisert. Parallelt prioriteres avgrensede, uavhengig godkjente regler (VDK).

## 5. Kliniske designbeslutninger som må protokollføres

Følgende spørsmål skal ikke avgjøres umerket i kode. Claude dokumenterer forslag og kilder; ChatGPT gjør kritisk gjennomgang; vesentlige faglige avveininger legges frem for faglig beslutningstaker.

| ID | Spørsmål | Foreløpig føring | Avgjøres senest |
| --- | --- | --- | --- |
| B1 | Hva betyr «25 % reduksjon» i hver kilde? | Skill konsekvent startdose og aktuell dose; ingen gjetning | Før P4-godkjenning |
| B2 | Skal utvidet/hyperbolsk nedtrapping være mulig? | Ja som mulig separat strategi, **ikke** som uprøvd standard eller ukritisk forlengelse av kilden | Før P7-publisering |
| B3 | Hvordan velges mellom flere oppnåelige doser? | Først sikkerhet og faglig kurve, så minimal avvik/kompleksitet | Før P5-godkjenning |
| B4 | Hvor mye kan gruppeanbefalinger generaliseres? | Arv med eksplisitt kilde og individuell faglig validering der nødvendig | Før P9 |
| B5 | Hvordan håndteres manglende norsk styrke/form? | Stopp automatisk beregning eller dokumenter validert alternativ; aldri anta tilgjengelighet | Før P5 |
| B6 | Hvordan håndteres utilstrekkelige depotdata? | Ikke beregn; vis begrunnelse og tilgjengelig godkjent fagtekst | Før P10 |
| B7 | Hvilke pasientforhold krever separat vurdering? | Motoren kan ikke utlede bl.a. komorbiditet, enzymaktivitet, etterlevelse, graviditet eller individuell tolerabilitet fra dose alene; begrens bruksområdet tydelig | Før første pilot |
| B8 | Når kan nye kilderevisjoner påvirke publiserte planer? | Aldri før ny faglig validering; knytt plan til konkrete versjoner | Før P11 |

## 6. Avvik, feil og eksempler som skal fanges

- **Ingen lenke i kildetabellen ≠ anbefalt direkte bytte.** Skal behandles som ingen tilgjengelig anbefaling.
- **«Stop»-anbefaling ≠ selvstendig godkjent optimal nedtrapping.** Vi må dokumentere eventuell norsk tilpasning.
- **En delestrek i ett produkt ≠ samme delbarhet i alle produkter med styrken.**
- **FEST-registrert ≠ på lager, og ≠ at pasienten kan skaffe preparatet.**
- **Peroral dose ≠ ekvivalent depotdose.** Depot må ha egen dose-/tidsmodell.
- **Felles gruppekilde ≠ individuell validering.**
- **Kildetolkning ≠ teknisk verifisert beregning ≠ klinisk godkjent anbefaling.**
- **Johannesurt:** automatiske tester skal slå ut hvis navn/alias, valgt virkestoff, importert anbefaling eller beregningsregel omfatter johannesurt.

## 7. Fremdriftslogg

Fremdriftsloggen for P0–P12 (27.10.–03.11.2026) og det daværende «neste oppdrag» er tatt ut av fila; [den fullstendige loggen](https://github.com/peohol/nanomol/blob/b084910763c073a6a93ef35acf522aaac8a59299/docs/verkt%C3%B8y-utviklingsplan.md#7-fremdriftslogg-og-oppdateringsrutine) står i Git-historikken. Loggen gjentok det PR-ene og kontrollørens kommentarer viser. De gjeldende godkjenningene står i koden (`src/verktoy/regler/godkjenning.ts` og regelsettene, bundet til versjon og fingeravtrykk) og i kontrollgrunnlagene og regelrapportene som lages fra den. Videre fremdrift føres i GitHub Issues og i statusene i [produktrevisjonen](verktøy-produktrevisjon-2026-11.md) §5 og [den kliniske leveranseplanen](verktøy-klinisk-leveranseplan-2026-11.md) §10.
