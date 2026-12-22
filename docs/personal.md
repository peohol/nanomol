# Personal

**Styringsdokumentet for ansvarsområdet Personal**: formålet, avgrensningen,
personvernet, produktaksepten, de vedtatte reglene og kravene til
personalfunksjonene i Nanomol. Eies av Personal (`ansvar:personal`), som
arbeides med i Claude-prosjektet Nanomol; endringer gjøres i PR-er med den
etiketten. Opprettet 24.11.2026 da Personal ble eget prosjekt
([#558](https://github.com/peohol/nanomol/issues/558)); fra 21.12.2026 er det
et område i Nanomol sammen med Dev og Verktøy.

Hvem som eier hva, hvem som er ansvarlig, overlevering og PR-kontroll står i
[prosjektansvar.md](prosjektansvar.md), som er felles fasit og går foran dette
dokumentet der de overlapper. Områdets instrukser står i
[prosjekter/personal.md](prosjekter/personal.md), og PR-kontrollen følger
[PR-kontrollstandarden](pr-kontrollstandard.md) med avsnitt 4.5 om
ikke-kliniske personalfunksjoner.

**Status 22.12.2026:** personalkalenderen er i ordinær bruk i OUS Klinisk
farmakologi (trinn B fra 7.12.2026, [personal-pilot.md](personal-pilot.md)
§2.4), med gjentakende statuser, felles aktiviteter, flere statuser samme dag,
Referent, kalenderabonnement (fra 16.12.2026), ferieplanlegging (fra
18.12.2026) og vaktforespørsler («Gi bort vakten» og «Bytt vakt», fra
22.12.2026, §6.7). Andre fagmiljøer står av; Sandkasse er testmiljø med syntetiske
medarbeidere. Kvalitetsrevisjonen i desember 2026 (#1071, #1072) er avsluttet.
Åpne spørsmål og valg som ikke er vedtatt står i §8.14; det som gjenstår,
følges opp i Issues med `ansvar:personal`. Prototypen i `peohol/vaktplan` avvikles
etter Peders beslutning 21.12.2026 (§7.1, P8 i §8.11).

**Dokumentene.** Dette dokumentet er rammen og fasiten for vedtatte regler
(§6), produktpremisser (§7) og de tekniske kravene `K-…` (§8). Detaljene står
ett sted hver:

| Dokument | Innhold |
| --- | --- |
| [personal-design.md](personal-design.md) | Det vedtatte designet og arbeidsflyten i kalenderen, på forsiden og i vaktfordelingen |
| [personal-aktiviteter.md](personal-aktiviteter.md) | Gjentakende statuser, perioder (§14, #843, #860) og felles aktiviteter (#701) |
| [personal-akseptmatrise.md](personal-akseptmatrise.md) | Kravene med stabile ID-er (`A-…`) som PR-ene og testene viser til |
| [personal-database.md](personal-database.md) | Hvordan kalenderen er bygd i databasen, og testene som viser det |
| [personal-pilot.md](personal-pilot.md) | Piloten i OUS Klinisk farmakologi: beslutningsgrunnlaget for personvernet, trinnene, sjekklisten og behandlingsoversikten |
| [personal-oppbevaring.md](personal-oppbevaring.md) | Automatisk sletting etter oppbevaringstiden (#754) |
| [personal-kalenderabonnement.md](personal-kalenderabonnement.md) | Abonnement på egne vakter, statuser og aktiviteter i Outlook, Google og Apple (#993), med personvernvurderingen før aktivering |
| [personal-simulering.md](personal-simulering.md) | Langtidssimulering og uavhengig evaluering av vakt- og referentfordelingen (#1071): kjøres før og etter hver endring i reglene eller motoren |

## 1. Formål

Laboratoriene skal kunne planlegge arbeidet og organisere seg internt i Nanomol:
hvem som har vakt, hvem som er til stede, og hvordan arbeidsoppgavene og
belastningen er fordelt. Målet er en praktisk, forståelig og etterprøvbar
arbeidsplan, ikke et HR-system.

## 2. Ansvarsområdet

**Personal eier** arbeidsplanlegging og intern organisering, både
funksjonalitet, regler, kode, UI og UX, tester og de styrende planene:

- vaktplaner, vaktfordeling og vaktbytter
- tilstedeværelse og fravær, som planleggingsstatus (§3)
- personalkalenderen
- intern fordeling av arbeidsoppgaver
- statistikk over arbeidsbelastning
- personalspesifikke moduler på dashboardet, som vaktplanens modul
- tilgangsreglene som er særegne for personalfunksjonene, som hvem som ser og
  redigerer vaktplanen
- migrasjoner som bare gjelder personalfunksjonene

**Personal eier ikke:**

| Hva | Eier |
| --- | --- |
| Appens felles UI, designsystemet, navigasjonen og det felles modulrammeverket for dashboardet | Dev |
| Brukerkontoene, innloggingen og de generelle mekanismene for tilgang og roller | Dev |
| Felles teknisk infrastruktur, CI og de felles styringsdokumentene | Dev |
| Faginnholdet på fagsidene og kurateringen | Fag (Claude-prosjektet Nanomol Fag) |
| Verktøyene i verktøymenyen | Verktøy |

Eierskapet følger formålet, ikke filene ([prosjektansvar.md](prosjektansvar.md)
§2). En personalfunksjon blir ikke Verktøys fordi den har en beregningsmotor
eller ligger i en meny. Trenger en personalfunksjon også en endring av noe
felles, som modulrammeverket eller tilgangsmodellen, gjøres den samlet når det
er hensiktsmessig, med Devs krav for den delen; en felles endring andre også
skal bruke, eller som skal rulles ut for seg, blir et eget Issue til Dev med avhengigheten skrevet ned i begge
([prosjektansvar.md](prosjektansvar.md) §2).

**Ingen generell HR-plattform.** Lønn, personalmapper, ansettelser,
medarbeidersamtaler, kompetanseregister og lignende er ikke bestilt og innføres
ikke uten særskilt bestilling fra Peder.

## 3. Personvern

Personalopplysninger er opplysninger om identifiserbare ansatte. Reglene under
gjelder alle personalfunksjoner, i tillegg til forbudet mot pasientopplysninger
([pasientopplysninger.md](pasientopplysninger.md)), som gjelder uendret, også
fritekst, logger, eksport og integrasjoner.

### 3.1 Ingen reelle personalopplysninger i utviklingen

Repoet og GitHub er offentlige. Det skal **aldri** ligge reelle ansattlister,
vaktplaner, fraværsopplysninger eller andre personalopplysninger i:

- repoet, Issues, PR-er, kommentarer eller commit-meldinger
- testdata, fixtures, skjermbilder, logger eller rapporter
- prosjektminnet, prosjektfilene eller agentkonteksten under utvikling

Utvikling og tester bygger bare på **syntetiske ansatte** med oppdiktede navn.
Oppdages reelle personalopplysninger, fjernes de uten å gjentas, og den som
kontrollerer, omtaler funnet uten å sitere dem.

### 3.2 Hva som registreres

- Som utgangspunkt bare planleggingsrelevant **status og tid**: til stede,
  borte, vakt, fri og tilsvarende, med tidsrom.
- **Ikke** fraværsgrunn, diagnoser, helseopplysninger eller annen sensitiv
  fritekst. Et eventuelt kommentarfelt avgrenses til ikke-sensitive
  planleggingsopplysninger og har samme stille avvisning av fødselsnummerlignende
  tekst som resten av appen.
- **Vaktfritak** registreres bare som ja/nei på en registrering, aldri med
  grunn. Administrativt vaktfritak på «Borte» brukes for eksempel ved
  sykefravær, men systemet registrerer aldri sykdom eller hvorfor fritaket er
  gitt, og andre enn dem som kan gi det, ser bare «Borte» (§6.2).
- **Vaktandel** er en planleggingsstørrelse (relativ vaktbelastning), ikke
  stillingsprosent, og lagres uten begrunnelse.
- Behov for mer detaljerte personalopplysninger avklares før noe bygges (§3.4).

### 3.3 Tilgang

- Personalopplysninger avgrenses som hovedregel til **eget laboratorium eller
  fagmiljø**.
- Tre nivåer holdes atskilt: **kollegers innsyn** (se planen), **vaktplanansvarliges
  redigering** (lage, endre og publisere) og **administrativ myndighet** (hvem
  som er vaktplanansvarlig, regler og vaktfritak). Fordelingen av nivåene er
  vedtatt for vaktandel og vaktfritak (§6.2); ellers vedtas den før
  implementering.
- **Vaktplanansvarlig** er en egen rolle for vanlige brukere, uavhengig av
  redaktørrollene i appen.
- Appens globale systemarkitektrolle gir **ikke i seg selv** innsyn i ansattes
  opplysninger.
- Minste nødvendige tilgang, **håndhevet på serversiden** (radnivåsikkerhet i
  databasen), aldri bare i grensesnittet.
- Hver tilgangsregel testes også negativt: en bruker i et annet laboratorium,
  en kollega uten planleggerrolle og en systemarkitekt uten egen tilknytning
  skal ikke se eller endre det de ikke skal.

### 3.4 Før bruk med reelle opplysninger

En teknisk sammenslåing er **ingen personvern- eller arbeidstidsrettslig
godkjenning** ([prosjektansvar.md](prosjektansvar.md) §7). Før en personalfunksjon
tas i bruk med reelle opplysninger, må dette være avklart med ansvarlig
virksomhet og ført inn her:

- hvilke opplysninger som trengs, og hvorfor
- hvem som har innsyn og redigering (§3.3)
- oppbevaringstid og sletting
- revisjonsspor: hva som logges om endringer, og hvem som ser det
- reell bruk og hvem som er ansvarlig i virksomheten
- restrisikoen ved det skjermede vaktfritaket (§6.2): at en planlegger uten
  fritaksmyndighet kan slutte seg til et fritak fordi et forslag blir
  foreldet eller en tilbaketrekking avvises uten synlig endring

Til det er avklart, står funksjonen av i produksjon eller er bare tilgjengelig
med syntetiske data.

Beslutningsgrunnlaget for OUS Klinisk farmakologi, med en anbefaling for hvert
punkt, og hva som kreves før hvert av de to trinnene (B21), står i
[personal-pilot.md](personal-pilot.md). Avklaringene føres inn her når de er
gjort, uten personopplysninger.

**OUS Klinisk farmakologi, 3.12.2026.** Lederen med personalansvar for
fagmiljøet har gitt grønt lys (formidlet av Peder), og Peder har godkjent
trinn A. Lagt til grunn er anbefalingene i
[personal-pilot.md](personal-pilot.md) §1:

- OUSFAR er et frivillig hjelpeverktøy for intern planlegging; de offisielle
  personal- og arbeidstidssystemene gjelder, og Peder er behandlingsansvarlig
  så lenge bruken er frivillig (§1.1, §1.9, §1.10);
- opplysningene i §1.2, rollene og innsynet i §8.4, og revisjonssporet i
  §1.5, uten visning av innstillingsloggen;
- oppbevaring: registreringene 24 måneder, loggene 12 måneder; ved slettet
  konto fjernes navnet og koblingen til kontoen, og det fremtidige slettes
  (B9, bygd 3.12.2026);
- restrisikoen ved det skjermede vaktfritaket godtas med tiltakene i §1.8;
  ingen administrative fritak i trinn A;
- egen oppgave og dag i varslene på låseskjermen, aldri andres opplysninger,
  fravær, fritak eller merknader (B7 i §8.12; ordlyden godkjent av Peder
  21.12.2026 og bygd i #691);
- profilbildene vises i kalenderen som ellers i appen, for de aktive
  medlemmene (bygd 3.12.2026 etter Peders ønske i piloten,
  personal-pilot.md §1.6).

**OUS Klinisk farmakologi, 4.12.2026: gjentakelser og felles aktiviteter.**
Ledelsen har gitt grønt lys også for det utvidede behandlingsomfanget
(formidlet av Peder), og Peder har vedtatt å ta `personal-gjentakelser` og
`personal-aktiviteter` i bruk i trinn A, på `utprøving` som kalenderen. Lagt
til grunn er beslutningsgrunnlaget i [personal-pilot.md](personal-pilot.md)
§1.11:

- de samme oppbevaringsprinsippene som for kalenderen: registreringene,
  gjentakelsene og aktivitetsforekomstene 24 måneder, loggene og
  revisjonssporene 12 måneder;
- aktive serier, historiske eiere, avsluttede medlemskap og slettede kontoer
  håndteres som i §1.11: seriene slutter med medlemskapet, eierskapet går
  til den lokale administratoren, og ingenting peker på en slettet konto;
- ingen sensitive personopplysninger eller pasientopplysninger i tekstene;
- de lokale tilgangsbegrensningene og rollene i §8.4 videreført, håndhevet på
  serveren; gruppenes aktiviteter er ikke med.

**Oppbevaringen, 7.12.2026.** Peder har vedtatt planen for automatisk sletting
i [personal-oppbevaring.md](personal-oppbevaring.md) med anbefalingene i §6:
utpekingene som vaktplanansvarlig slettes 24 måneder etter at de sluttet, hvem
som lagret regeloppsettet og kladden nulles etter 12 måneder, og en tidligere
medarbeider som er eneste i målgruppen til en aktivitet, fjernes etter 24
måneder, så målgruppen blir tom. Slettingen aktiveres først etter Peders eget
ja (frist 1.10.2027).

Trinn B krever Peders nye, uttrykkelige ja etter den praktiske
pilotgjennomgangen, også for de nye funksjonene. Peder ga dette jaet på
forhånd 7.12.2026, på vilkår (under), og vilkårene ble oppfylt samme dag.

**Pilotgjennomgangen 7.12.2026:** tilfredsstillende resultat
([personal-pilot.md](personal-pilot.md) §3.3). Pilotens avgrensning
(sjekklistens punkt 8 og blanke ark i §8.13) er avklart med ansvarlig
virksomhet: det som er registrert i trinn A, er godtatt (formidlet av Peder
7.12.2026).

**Peder 7.12.2026:** informasjonen til kollegene og føringen i
behandlingsoversikten er godkjent (berettiget interesse som grunnlag, ingen
DPIA påkrevd; [personal-pilot.md](personal-pilot.md) §4 og §5), avklaringene
over står fortsatt, og OUS' personvernombud orienteres ikke.

**Trinn B, 7.12.2026:** Peder har forhåndsgodkjent trinn B fra den dagen
#752 er produktgodkjent og planen for automatisk sletting er slått sammen (det
siste er gjort, se over). Før trinn B gjennomføres, må det i tillegg være
bekreftet hvilke avtaler med leverandørene og hvilket overføringsgrunnlag som
gjelder for behandlingen; det som mangler, legges fram for Peder. Status og
ansvar: [personal-pilot.md](personal-pilot.md) §2.4.

**Trinn B gjennomføres, 7.12.2026:** produktaksepten av #752 er gjennomført,
planen for automatisk sletting er slått sammen, avtalene med leverandørene er
bekreftet (#763), og Peder har bekreftet at jaet til trinn B gjelder. Trinn B
settes med lanserings-PR-ens migrasjon, med én føring i endringsloggen for
alle ([personal-pilot.md](personal-pilot.md) §2.4). Avklaringene over står
uendret, og KI-agentene henter ingen reelle personalopplysninger fra
produksjonen ([databehandlere.md](databehandlere.md) §3).

**Kalenderabonnementet (#993, 15.12.2026)** er bygd avslått: funksjonen
`personal-kalenderabonnement` har ingen godkjenning for noe virkelig fagmiljø
og prøves bare i Sandkasse. Aktivering i et fagmiljø krever Peders
uttrykkelige ja etter avklaringene i
[personal-kalenderabonnement.md](personal-kalenderabonnement.md) §5
(overføringen til kalendertjenesten medarbeideren velger, lenken, og et ledd
i behandlingsoversikten). **Peder sa ja 16.12.2026** med anbefalingene der,
og funksjonen står på i OUS Klinisk farmakologi
([personal-kalenderabonnement.md](personal-kalenderabonnement.md) §5.1).

## 4. Produktprinsipper

- **Automatisk vaktfordeling er et forslag.** Den skal være forståelig og
  etterprøvbar, støtte manuelle justeringer og vaktbytter, og et
  beregnet forslag skal være tydelig skilt fra den operative, publiserte planen.
  Godkjenning og publisering er én handling (B19). Forståelig betyr en kort
  forklaring i vanlig språk av hvordan vaktene fordeles («Hvordan fordeles
  vaktene?» i fanen Vaktfordeling), sammen med de konkrete opplysningene som
  krever handling (konflikter, regelbrudd, udekkede plasser) og
  vaktbelastningen. Etterprøvbar betyr at fordelingen er deterministisk og
  prøves mot uavhengige fasiter (§6), at belastningen kan kontrolleres, og at
  motorens vurdering av hver plass og skillet mellom forslagets og manuelle
  vakter står i koden og testene. Det vises ingen vurdering av hver enkelt
  vakt: Peder tok bort «Vis vurdering» 3.12.2026 (#672) fordi den ikke ga nok
  praktisk nytte. Dette erstatter den tidligere beslutningen om å beholde
  den.
- **Reglene vedtas før de bygges.** Konkrete fordelings- og arbeidstidsregler
  forankres i §6 før implementering, med eksempler som gir en uavhengig fasit.
- **Enkelt først.** Kalender med dag, uke og måned, enkle statuser og manuelle
  justeringer, og en planlagt visning på dashboardet.
- Samme krav til tastatur, tilgjengelighet, mobil og `useBevart` som resten av
  appen ([AGENTS.md](../AGENTS.md)).

## 5. Produktaksept og kontroll

PR-er som endrer personalfunksjonene, kontrolleres av PR-kontrolløren etter
[PR-kontrollstandarden](pr-kontrollstandard.md), særlig avsnitt 4.5, uansett
etikett.
Hver PR som endrer en personalfunksjon, viser i beskrivelsen:

1. **Formålet:** hvilket vedtak i dette dokumentet den oppfyller.
2. **Arbeidsforløp med syntetiske ansatte:** minst ett representativt forløp
   (lage plan, fordele, bytte, justere, registrere fravær, publisere) og de
   negative tilfellene (konflikter, manglende bemanning, ugyldige bytter,
   deltid, lange fravær).
3. **Beregningsreglene:** testet mot den uavhengige fasiten i §6, ikke bare mot
   hverandre.
4. **Tilgangen:** positive og negative tester på tvers av laboratorier og
   roller (§3.3).
5. **Virkninger utenfor Personal:** felles komponenter, dashboardet,
   tilgangsmodellen og databasen.

6. **Akseptkriteriene:** hvilke ID-er i [personal-akseptmatrise.md](personal-akseptmatrise.md)
   (`A-…`) og §8 (`K-…`) PR-en oppfyller.

Teknisk PR-godkjenning, produktaksept og godkjenning for bruk med reelle
opplysninger (§3.4) er separate beslutninger.

**Gjennomført produktaksept.** Det som ble slått sammen i P2–P7, er
kontrollert mot akseptmatrisen og K-kriteriene i §8: P7a (P2–P4c, 29.11.2026,
#639), P7b (den avsluttende tekniske kontrollen, #659) og P7c (#672), med
negativ tilgangskontroll på tvers av fagmiljøer og roller, ytelse, mobil og
arbeidsforløp med syntetiske medarbeidere. Peder prøvde personalfunksjonene i
Sandkasse 1.–3.12.2026 og godkjente dem; det avsluttet utviklingsfasen (B20
kom ut av den). Gjentakelsene og de felles aktivitetene ble prøvd første
gang i Sandkasse 4.12.2026 (#701), og forbedringene etter den prøvingen står
i [personal-aktiviteter.md](personal-aktiviteter.md) §10. De ble godkjent i
pilotgjennomgangen i OUS Klinisk farmakologi 7.12.2026
([personal-pilot.md](personal-pilot.md) §3.3, punkt 9–12); den vanlige
redigeringen av gjentakende statuser ble godkjent samme dag etter rettingen i
#752. Den fullstendige rapporten, med funnene som ble
rettet og akseptmatrisen rad for rad, er bevart i
[personal-produktaksept.md (historisk)](https://github.com/peohol/nanomol/blob/b084910763c073a6a93ef35acf522aaac8a59299/docs/personal-produktaksept.md).
Det som bare kan prøves på fysiske enheter, står i
[personal-pilot.md](personal-pilot.md) §3.1.

## 6. Vedtatte regler

Konkrete regler for vaktfordeling, arbeidstid og tilgang føres inn her når de er
vedtatt, med dato, hvem som vedtok og eksempler med syntetiske ansatte som
fasit. Ellers gjelder produktpremissene i §7.2.

### 6.1 Rettferdig vaktfordeling over tid

Vedtatt av Peder 26.11.2026, i prototypen i `peohol/vaktplan`
([vaktplan#14](https://github.com/peohol/vaktplan/issues/14),
[#594](https://github.com/peohol/nanomol/issues/594)).

- **Historisk utjevning går foran rettferdighet i perioden isolert sett.**
  Fordelingen jevner ut skjevheter fra tidligere vakter, og vurderer ikke
  bare den nye perioden alene. Rekkefølgen er:
  1. Harde krav (kvalifikasjon, fravær, høyst én status per dag, eller i
     fagmiljøer med flere statuser samme dag bare statuser som godtar
     vakten, §6.5) og best mulig dekning.
  2. Historisk utjevning: høy vekt.
  3. Avstand mellom vakter og jevn belastning over tid: høy vekt.
  4. Rettferdighet i den nye perioden isolert sett: lavere vekt.
  5. Variasjon i ukedager: lavere vekt.
- **Historisk utjevning og rettferdighet i perioden har hver sin vekt**, og
  begge kan justeres i regelsettet.
- **Vakt fredag og ny vakt mandag er to vakter på rad** (vedtatt av Peder
  20.12.2026, [#1200](https://github.com/peohol/nanomol/issues/1200)).
  Avstanden mellom to vakter måles i kalenderdager, men neste arbeidsdag i
  fagmiljøets arbeidskalender regnes alltid som dagen etter: fredag og
  mandag, og onsdag før og tirsdag etter påske, unngås like sterkt som
  mandag og tirsdag. Lengre avstander telles i kalenderdager som før
  (fredag og tirsdag er fire dager). Arbeider fagmiljøet i helgene, er
  fredag og mandag tre dager fra hverandre. Det er et mykt mål, ingen fast
  minsteavstand.
- **Avstand mellom vakter har standardvekten 8** (vedtatt av Peder
  20.12.2026, #1200; 12 fra
  [#1088](https://github.com/peohol/nanomol/issues/1088) samme dag, før det
  6). To Vakt 1 på rad koster da 12 og to Vakt 2 8, mot 20 for hver
  medarbeider som ligger én vakt fra målet sitt i den historiske
  utjevningen. Med fredag og mandag som dager på rad gikk vekten 12 foran
  utjevningen i fasiten under (12 og 8 tidligere ga ofte 4 og 6 nye når den
  som skulle ta igjen, hadde de siste vaktene); med 8 holder fasiten. I
  simuleringene (`docs/personal-simulering.md` §7.5) ble vakt neste
  arbeidsdag omtrent halvert uten at rettferdigheten ble målbart dårligere.
  Vekten kan justeres i regelsettet, og et fagmiljø som selv har satt den,
  beholder sin verdi. Den bør ikke settes høyere som standard.
- **Tidshorisonten for historisk utjevning kan stilles.** Standard er
  365 dager bakover fra slutten av perioden som fordeles.
- **Vakt 1 og vakt 2 utjevnes hver for seg.** En oppdatering av vaktplanen
  beholder tildelinger som fortsatt er gyldige.
- **Forventet antall** regnes med modellen i §6.2: stillingsvekt ×
  vaktandel × fritaksfaktor, dag for dag, etter reglene som gjaldt hver dag.
  ~~Midlertidig beregningsregel (prototypen v0.10): vekten summert over dagene
  personen var til stede, og vaktene fordelt etter forholdet mellom summene.~~
  Erstattet 26.11.2026 av §6.2: tilstedeværelse i kalenderen reduserer ikke
  lenger forventet antall.
  For tidligere dager teller bare de
  vaktene som faktisk er registrert i kalenderen den dagen. **En dag uten
  registrert vakt av typen gir derfor ingen forventning til noen**, og
  manglende historikk gjør ikke i seg selv at noen ser ut til å ha for få
  vakter. Det gjelder også ved første gangs bruk, når ingen vakter er
  registrert bakover. En medarbeider får bare forventning fra og med dagen
  vedkommende ble aktiv. Mangler et fravær med vaktfritak (for eksempel
  ferie) for en dag med registrert vakt, får medarbeideren forventning den
  dagen. Slike feil rettes ved å registrere fraværet.
- **Utjevningen skjer mellom dem som er med i perioden** (vedtatt av Peder
  20.12.2026, [#1074](https://github.com/peohol/nanomol/issues/1074)). En
  medarbeider uten andel av perioden (sluttet, uten kvalifikasjonen, eller
  med vaktfritak eller vaktandel 0 % alle dagene) kan verken ta igjen eller
  gi fra seg vakter i planen. Skjevheten deres bæres av dem som er med,
  fordelt etter forventningen hver av dem hadde de dagene i tidshorisonten
  medarbeideren selv var med i fordelingen. Den som ikke var med da
  skjevheten oppsto, for eksempel en som begynte etterpå eller hadde
  vaktfritak de dagene, bærer ingenting av den og får sin vanlige andel. Eksempel: fire likt stilte med 9, 5, 5 og 1
  tidligere vakter (forventet 5 hver) og 10 nye. Har den med 1 sluttet, har
  de tre andre 19 vakter fra før og skal ha 29 til sammen, 9⅔ hver: den med
  9 får 1 ny, og de to andre 4 og 5. Begynner en nyansatt samtidig, får den
  nyansatte 2 (andelen av perioden er 2,5), den med 9 ingen og de to andre
  4 hver. Når alle er med, endrer dette ingenting. En som er med i bare
  deler av perioden, bærer sin egen skjevhet innenfor grensene i neste
  punkt. Kommer medarbeideren tilbake, regnes skjevheten på nytt fra de
  faktiske vaktene. Borte uten vaktfritak er ikke «utenfor»: medarbeideren
  har fortsatt sin andel (§6.2). Referent følger samme regel (§6.4).
- **Utjevningen gir ikke en urimelig tett plan.** I én plan er målet for
  den som skal ta igjen, høyst en viss andel flere vakter enn sin
  rettferdige andel av perioden (foreløpig standard 50 %, justerbar i
  regelsettet; ikke en vedtatt arbeidstidsgrense). Målet for den som har
  hatt for mange, kan gå ned til ingen vakter i perioden, aldri lavere.
  Resten jevnes ut i senere planer. **Taket er aldri lavere enn en halv
  vakt** for den som har en andel av perioden (vedtatt av Peder 20.12.2026,
  [#1087](https://github.com/peohol/nanomol/issues/1087)). Vakter er hele:
  med en andel under én vakt (planer på én uke, lav vaktandel, enkeltdager
  i «Fyll hull») ville et tak i prosent alene holdt målet under målet til
  dem med større andel, uansett hvor stort etterslepet er, og fordelingen
  ville varig forskyves bort fra rollevektene og vaktandelene. Eksempel: en
  LIS og en overlege på Vakt 1 (vekt 2 : 1) med 15 og 3 tidligere vakter
  (forventet 12 og 6) og én vakt å fordele. Andelene er ⅔ og ⅓. Overlegen
  får vakten (målene ⅙ og ⅚); med 50 % alene ville målene vært ½ og ½, og
  LIS-en ville fått den. Står største ekstra utjevning på 0 %, tas ingenting
  igjen, og gulvet gjelder ikke. Grensen begrenser ønsket kompensasjon,
  ikke faktisk antall vakter: dekning, låste og publiserte vakter,
  tilgjengelighet og avrunding går foran, så faktisk antall kan bli høyere,
  og planen skal da vise det. Prioritetsrekkefølgen over gjelder uendret,
  og ingen ny hard regel ofrer dekning. Eksempel: to likt stilte, ti vakter,
  den ene opptatt alle dagene uten vaktfritak. Begge forventes å ha 5, men
  den ledige får 10 for å dekke behovet. I fasiten under er A og B innenfor
  grensen.
- **Vaktbelastningen skal kunne etterprøves.** En oversikt viser per
  medarbeider og vakttype antall, forventet antall og avvik over et valgt
  tidsrom. Med et forslag vises vaktene fra før, endringen (lagt til minus
  fjernet) og antallet etter publisering, med avviket etterpå, over det
  samme tidsrommet. En vakt som flyttes til en annen, telles bare én gang
  (personal-design.md §5, P7c).

**Fasit (syntetiske medarbeidere A og B):**

Inndata:
- A og B har samme stillingskategori og samme vekt for vakt 1, begge er
  kvalifisert for vakt 1, og begge er aktive og til stede alle arbeidsdagene
  nedenfor, uten registrert fravær.
- Tidligere: 20 arbeidsdager med nøyaktig én registrert vakt 1 hver dag. A
  har 12 av dem og B 8.
- Ny periode: 10 arbeidsdager som hver trenger én vakt 1. Ingen vakter er
  låst eller publisert.
- Tidshorisonten dekker alle de 30 dagene. Vakt 2 er ikke med.

Forventet antall: hver dag fordeles likt på to, så tidligere er forventet
20 · ½ = 10 hver, i den nye perioden 10 · ½ = 5 hver, og samlet 15 hver.
Full historisk utjevning gir A 15 − 12 = 3 og B 15 − 8 = 7 nye vakter.

| | Tidligere vakter | Ny periode | Samlet | Forventet samlet |
| --- | --- | --- | --- | --- |
| A | 12 | 3 | 15 | 15 |
| B | 8 | 7 | 15 | 15 |

Fordelingen 3 og 7 er riktig resultat, selv om den er skjev sett isolert for
den nye perioden (forventet 5 og 5). Med de samme inndataene gir 11 og 9
tidligere vakter 4 og 6 nye, og uten tidligere vakter gir den 5 og 5.
Avstand mellom vaktene og jevn belastning velger hvilke dager vaktene
legges på, men endrer ikke antallene.

### 6.2 Vaktandel og vaktfritak i forventet vaktbelastning

Vedtatt av Peder 26.11.2026, i prototypen i `peohol/vaktplan`
([vaktplan#16](https://github.com/peohol/vaktplan/issues/16),
[#596](https://github.com/peohol/nanomol/issues/596)). Erstatter den
midlertidige beregningsregelen i §6.1 og premisset om prosent
tilstedeværelse i §7.2.

**Fire uavhengige størrelser.** Forventet vaktbelastning utledes ikke av
tilgjengeligheten i kalenderen:

| Størrelse | Hva den er |
| --- | --- |
| Stillingsvekt | Kategoriens vekt per vakttype (som før, f.eks. LIS og overlege motsatt for vakt 1 og vakt 2) |
| Vaktandel | Medarbeiderens individuelle, relative vaktbelastning. Standard 100 %, **ikke** det samme som stillingsprosent |
| Vaktfritak | Dager uten vaktgjeld |
| Tilgjengelighet | Hvilke dager medarbeideren faktisk kan få vakt |

Å fylle kalenderen med andre oppgaver skal ikke redusere forventet
vaktbelastning.

**Beregningen.** For hver medarbeider, vakttype og dato:

> vekt = stillingsvekt × vaktandel × fritaksfaktor

der fritaksfaktoren er 0 på en dag med vaktfritak og ellers 1. Bare aktive
medarbeidere som er kvalifisert for vakttypen, er med. Hver dags vakter
fordeles forholdsmessig etter vektene, og forventet antall er summen over
perioden. Statuser uten vaktfritak avgjør bare **hvor** vaktene kan legges,
ikke hvor mange en medarbeider skal ha. Statuser med vaktfritak (Ferie,
Opplæring, Forskning, Undervisning, Ønske om fri og «Borte» med innvilget
administrativt fritak) gir fritaksfaktor 0
de dagene og reduserer derfor forventet antall. Én felles beregning brukes av fordelingen
og oversikten; oversikten bygger på registrerte vakter, fordelingen i
tillegg på bemanningsbehovet for dagene som fordeles.

**Vaktandel.**

- Settes per medarbeider: en ordinær vaktandel (0–100 %) fra en gitt dato og
  på ubestemt tid, og en eller flere midlertidige perioder (fra og med, til
  og med) med en annen vaktandel. Periodene kan ikke overlappe. Etter en
  midlertidig periode gjelder den ordinære vaktandelen som gjelder da.
- Tidligere, gjeldende og fremtidige vaktandeler vises. Endringer gjelder
  bare fra i dag og fremover, så tidligere forventet belastning aldri skrives
  om.
- 0 % utelukker automatisk vakttildeling (manuell tildeling er fortsatt
  mulig).

**Status, tilgjengelighet og vaktfritak.** Fortsatt én status per
medarbeider per dag (§7.2), unntatt i fagmiljøer med flere statuser samme
dag (§6.5), der vaktfritaket gjelder dagen når én av statusene gir det, og
telles én gang. **Ferie** (solikon) omfatter faktisk ferie, også ulønnet ekstraferie.
Fra 27.11.2026 utgår Fri som nytt valg (B17). Ordinære arbeidsfrie dager
ved deltid registreres som Borte uten fritak, for å unngå dobbel
reduksjon. Historiske Fri-registreringer beholder sin tidligere betydning.

| Status | Tilgjengelig for ny vakt | Vaktfritak |
| --- | --- | --- |
| Ingen status | Ja | Nei |
| Vakt 1, Vakt 2, Referent | Nei | Nei |
| Møte (§6.3) | Etter svaret: Ja, bare vakt 2, eller Nei | Nei |
| Opplæring | Nei | Ja |
| Ferie | Nei | Ja |
| Forskning, Ønske om fri (B24) | Nei | Ja |
| Undervisning (B24) | Nei; med vaktvalget (§6.5) etter svaret, som Møte | Ja; med vaktvalget bare med svaret Nei |
| Borte | Nei | Nei, med mindre administrativt vaktfritak er gitt |
| Hjemmekontor, Avspasering | Nei | Nei |

Forskning, Undervisning og Ønske om fri gir vaktfritak fra 21.12.2026 (B24,
§8.12). Ny versjon av oppsettet gjelder fra den dagen, så forventet
vaktbelastning før regnes som før. Et svar på vaktvalget som godtar vakter
(Ja, Bare vakt 2), gir aldri vaktfritak: medarbeideren har sagt seg ledig.

- **Administrativt vaktfritak** på «Borte» kan gis av lokale administratorer
  og systemarkitekter med lokal myndighet i fagmiljøet. Det brukes for
  eksempel ved sykefravær, men systemet registrerer aldri sykdom eller grunn
  (§3.2). Andre ser bare «Borte» (se lesemodellen under).
- Fritaket kan **ikke gis indirekte** av noen uten myndighet: det følger
  aldri med når en status flyttes, byttes, kopieres eller settes på mange
  dager, og en angring eller gjentakelse som gir eller fjerner et fritak,
  krever samme myndighet.

**Utjevning over tid** (§6.1) gjelder med denne modellen, vakt 1 og vakt 2
hver for seg. Gyldig vaktfritak gir ingen senere kompensasjon. En skjevhet
som skyldes vanlig redusert tilgjengelighet (for eksempel mye hjemmekontor),
jevnes ut senere. Avstand mellom vakter og jevn belastning gjelder fortsatt,
og manglende historiske registreringer gir ingen kunstig vaktgjeld.

**Oversikten over vaktbelastning** viser per medarbeider vaktandel (ett tall,
eller spennet når den varierer i tidsrommet), forventet og faktisk antall,
avvik, og hvordan et forslag endrer antallet og avviket. Den praktiske
tilgjengeligheten (dager med vakt der medarbeideren var ledig) avgjør bare
hvem som står i oversikten; den vises ikke som eget tall (fjernet i P7c,
#672, fordi den ikke var selvforklarende). Forventet antall og avvik vises
bare for roller med fritaksmyndighet (se lesemodellen under).

**Fasit (syntetiske medarbeidere):**

1. A, B og C er i samme stillingskategori (lik stillingsvekt), og ingen har
   vaktfritak. Vaktandel: A 100 %, B 60 %, C 100 %. Ledige arbeidsdager:
   A 100 %, B 60 % (registrert Borte uten vaktfritak), C 60 % (andre
   oppgaver). Hver dag er vektene 1 : 0,6 : 1, så 52 vakter gir
   52 · 1/2,6 = **20**, 52 · 0,6/2,6 = **12** og **20**. B reduseres ikke en
   gang til for fridagene, og C reduseres ikke for de andre oppgavene.
2. A og B er likt stilt. 10 vakter på 10 dager, og A har ferie 4 av dagene.
   De 4 dagene får B hele vekten, de 6 andre deles likt: A 6 · ½ = **3**,
   B 4 + 6 · ½ = **7**. Det samme gjelder opplæring og «Borte» med
   administrativt vaktfritak.
3. Som 2, men A har hjemmekontor de 4 dagene i stedet for ferie. Hjemmekontor
   gir ikke vaktfritak, så forventet er **5 og 5**. (Før B24 var eksempelet
   forskning, som nå gir vaktfritak som ferie: 3 og 7.) Kan A ikke få 5 fordi A er
   opptatt, er skjevheten synlig i oversikten og jevnes ut i senere planer.

**Tilgang til vaktandel og vaktfritak** (§3.3, gjelder også i Nanomol):

| Rolle | Vaktandel | Administrativt vaktfritak |
| --- | --- | --- |
| Kollega (leser) | Ser | Ser bare «Borte» |
| Vaktplanansvarlig (egen rolle for vanlige brukere) | Endrer | Kan ikke gi eller fjerne |
| Lokal administrator i fagmiljøet | Endrer | Gir og fjerner |
| Systemarkitekt med lokal myndighet i fagmiljøet | Endrer | Gir og fjerner |
| Systemarkitekt uten lokal myndighet | Ingen tilgang | Ingen tilgang |

Systemarkitektrollen alene gir ingen tilgang på tvers av fagmiljøer.
Myndigheten håndheves på serversiden (radnivåsikkerhet og serverside
validering i kommandoene), ikke bare ved å skjule knapper, og testes
negativt, også for forsøk på å gi seg selv vaktfritak uten slik myndighet.
De som har myndighet etter tabellen, kan gi fritak, også på egne
registreringer.

**Lesemodell for administrativt vaktfritak.** Radnivåsikkerhet alene er
ikke nok: den avgjør hvilke rader en bruker ser, ikke hvilke felt i en
lesbar rad. Fritaket kan dessuten leses ut av eksakte tall. Syntetisk
eksempel: to likt stilte, én vakt 1 på én dato, A er Borte og B har vakten.
Uten fritak er forventet ½ og ½, med fritak 0 og 1. Derfor gjelder:

- En **serverstyrt lesemodell** (egne visninger eller funksjoner på
  serversiden) gir roller uten fritaksmyndighet kalenderregistreringen uten
  fritaksfeltet, også i endringshistorikk og i alle svar fra API-er.
- **Statistikk og forklaringer** som avhenger av fritaket (forventet antall,
  avvik, største avvik, vurderingen av hver kandidat og hvem som er over
  målet for utjevning), gis bare til roller med fritaksmyndighet. Andre får
  vanlig kalenderinnsyn, og utvalget av medarbeidere i
  oversikter avhenger ikke av fritak. Tall som vises, er aldri bevisst feil.
- Meldinger og varsler om fritak går bare til dem med myndighet.
- Negative tilgangstester dekker også statistikk og API-svar: samme
  kalender med og uten fritak gir likt svar for roller uten myndighet.
- Dette hindrer direkte avsløring gjennom systemet. At noen kan trekke
  slutninger av en ferdig vaktplan (hvem som fikk vaktene), kan ikke
  utelukkes og er ikke en del av kravet.

**Datamodellen** (bygd i P2b–P4, §8.7; hvordan står i
[personal-database.md](personal-database.md)):

- En tabell for vaktandel per medlemskap i fagmiljøet: ordinære verdier med
  gyldig-fra-dato og midlertidige perioder med fra- og tildato og prosent,
  med databasebegrensninger for 0–100 og mot overlapp, og uten endring av
  dager før i dag.
- Et ja/nei-felt for administrativt vaktfritak på kalenderregistreringen,
  uten grunn eller fritekst, og som bare kan settes på statuser som tillater
  det. Hvem som satte det og når, hører til revisjonssporet (§3.4).
- Vaktfritak per status (alltid, administrativt eller aldri) som en egenskap
  i fagmiljøets statuskatalog, ikke hardkodet.
- Radsikkerhet: lesing for medlemmer av fagmiljøet; skriving av vaktandel
  for vaktplanansvarlig, lokal administrator og systemarkitekt med lokal
  myndighet; skriving av vaktfritak bare for de to siste. Ingen tilgang for
  andre fagmiljøer eller for systemarkitektrollen alene. Fritaksfeltet og
  fritaksavhengig statistikk leses bare gjennom lesemodellen over.
- Historikken for vaktandel beskyttes også ved angre, gjenoppretting og
  andre overganger: ingen operasjon endrer vaktandelen for en dag før
  datoen den utføres.

### 6.3 Møte og «Kan du ha vakt denne dagen?»

Vedtatt av Peder 10.12.2026 ([#878](https://github.com/peohol/nanomol/issues/878)).
Gjør et unntak fra premisset i §7.2 om at bare den som er uten status, er
ledig for en ny vakt.

- **Statusen Møte** (kaffekoppen) står i gruppen «Til stede». Når den
  velges, svarer medarbeideren på **«Kan du ha vakt denne dagen?»** med en
  bryter i tre trinn:
  - **Ja**: den automatiske fordelingen kan gi vakt 1 eller vakt 2 denne
    dagen.
  - **Bare vakt 2**: vakt 1 er utelukket, vakt 2 er mulig.
  - **Nei**: begge er utelukket, som for andre statuser.
- **Får medarbeideren vakt 1 eller 2 den dagen**, erstatter vakten møtet, og
  vakten får møtet i merknaden: navnet og klokkeslettet («Møte 12:00–14:00»),
  og møtets egen merknad etter et skille, kortet ned til lengdegrensen. Det
  gjelder både den automatiske fordelingen, en vakt en planlegger setter
  selv, og en vakt som dras over møtet eller flyttes dit i månedsvisningen
  (da står vaktens egen merknad sist). Med Nei utelukker fordelingen dagen,
  men vaktplanansvarlig kan fortsatt sette vakten manuelt, som over andre
  statuser.
  I fagmiljøer med flere statuser samme dag (§6.5) står vakten ved siden av
  møtet i stedet, uten merknad, og Undervisning har det samme vaktvalget.
  Vakten er gyldig der så lenge alle dagens andre statuser godtar den: et
  senere forslag beholder den da som andre gyldige vakter, og bytter den ut
  hvis svaret endres til ett som ikke godtar vakten
  ([#1073](https://github.com/peohol/nanomol/issues/1073)).
  Har medarbeideren flere statuser med vaktvalg samme dag som ikke kan stå
  sammen med vakten (som to møter der Møte bare kan kombineres med seg
  selv), erstatter vakten alle, og merknaden nevner hver av dem
  ([#1117](https://github.com/peohol/nanomol/issues/1117)).
- **Før publisering ligger møtet urørt under kladden.** Tas vakten ut av
  kladden, for hånd, ved flytting eller i et nytt forslag, står møtet igjen
  med svaret og klokkeslettet. I endringstabellen i Vaktfordeling står
  møtet ved vakten («i stedet for møte»), ikke i en egen kolonne.
- **Merkene på svarene** utledes av vaktene hvert svar godtar, blant alle
  vaktene svarene kan gjelde, så de står fast når et bemanningsbehov fjernes
  eller legges til. Kan medarbeideren ikke ha noen av vaktene (ingen av
  kvalifikasjonene), vises spørsmålet ikke, fordi svaret ikke betyr noe.
- **Møte gir ikke vaktfritak**, uansett svar: det endrer hvor vaktene kan
  legges, ikke hvor mange en medarbeider skal ha (§6.2).
- **Valg gjort av Claude** (kan justeres): bryteren står på «Nei» når Møte
  velges, så ingenting endres for fordelingen før medarbeideren svarer; en
  aktivitet som gir status, gir Møte med svaret «Nei». Når en publisert vakt
  senere flyttes fra medarbeideren, kommer møtet ikke tilbake av seg selv;
  merknaden på vakten viser hva som sto.
- **Kjent begrensning med én status per dag**
  ([#1094](https://github.com/peohol/nanomol/issues/1094), godtatt med
  Peders «Jeg støtter dine anbefalinger» 20.12.2026): når vakten har
  erstattet møtet, finnes svaret bare i merknaden, som fordelingen ikke
  leser. «Fyll hull» kan derfor en sjelden gang gi samme medarbeider en
  vakt møtet ikke godtok (for eksempel Vakt 2 byttet til Vakt 1 ved
  «Bare vakt 2»); i simuleringen én gang i 10 frø × 3 år med ukesplaner.
  Fagmiljøer med flere statuser samme dag, som piloten, er ikke berørt.
  Trenger et fagmiljø med én status per dag dette, kan det løses med
  løsning 1 i #1094 (svaret lagret som eget felt på vakten).
- **Generelt i modellen:** en status kan si hvilke vakter fordelingen kan
  legge over den, og hvert svar er en egen status i fagmiljøets
  statuskatalog som vises og velges som én status
  ([personal-database.md](personal-database.md), «Oppsettet»). Et annet
  fagmiljø kan få andre statuser med vaktvalg uten endringer i motoren.

**Fasit (syntetiske medarbeidere):** A og B er likt stilt og kvalifisert for
begge vaktene. Én arbeidsdag trenger én vakt 1 og én vakt 2. A har Møte
12:00–14:00, B ingen status.

| A svarer | Vakt 1 | Vakt 2 | A i kalenderen |
| --- | --- | --- | --- |
| Ja | A eller B | den andre | Vakten, merknad «Møte 12:00–14:00» |
| Bare vakt 2 | B | A | Vakt 2, merknad «Møte 12:00–14:00» |
| Nei | B | udekket | Møte 12:00–14:00 |

### 6.4 Referent: automatisk fordelte, lettere oppgaver

Vedtatt av Peder 17.12.2026 ([#1026](https://github.com/peohol/nanomol/issues/1026)).
Erstatter de tidligere vedtakene om at Referent bare tildeles manuelt (§7.2 og
§8.6). Referent er en vesentlig mindre belastende oppgave enn vaktene: den
fordeles rettferdig over tid, men helt atskilt fra den ordinære
vaktbelastningen.

**Fordelingsmåten er konfigurasjon.** Et bemanningsbehov har en
fordelingsmåte: *vakt* (ordinær vakt, som Vakt 1 og Vakt 2; standard) eller
*lettere oppgave* (`kind: 'task'`). Ukedagene, antallet og fordelingsmåten står
i fagmiljøets oppsett (§8.6), så et annet fagmiljø kan få en tilsvarende
oppgave uten endringer i motoren. Ingen andre fagmiljøer arver ordningen;
standardoppsettet har den ikke.

**OUS Klinisk farmakologi** (fra 17.12.2026):

- Én referent hver torsdag som er en ordinær arbeidsdag; ingen automatisk
  tildeling på helligdager eller andre ukedager. Høyst én referent per dag,
  som før.
- Manuell tildeling, justering, overtakelse og flytting er som for vaktene.
  Referent har nå bemanningsbehov og er dermed planleggernes oppgave, som
  vaktene (B15, B16): medarbeideren setter den ikke selv, og en dag med egen
  publisert referentoppgave er vernet på samme måte som en dag med egen vakt.

**Kvalifikasjon.** Referent er en egen kvalifikasjon under Medarbeidere, på
samme måte som Vakt 1 og Vakt 2 og uavhengig av dem: en nyansatt kan være
referent før hen er kvalifisert for vakter, og en leder kan være fritatt ved å
ikke ha kvalifikasjonen. Kvalifikasjoner tildeles uttrykkelig og gjelder fra
datoen de settes (§7.4). Aktivt medlemskap og daterte kvalifikasjoner gjelder
som for vaktene. Det finnes ingen individuelle vekter eller innstillinger for
referentandel.

**Overgangen.** Kravet om kvalifikasjon gjelder fra versjonen av oppsettet
17.12.2026; tidligere dager vurderes etter oppsettet som gjaldt da, så ingen
historisk referentregistrering endres eller blir ugyldig. Migrasjonen gir
kvalifikasjonen fra samme dag til medarbeiderne som har vært eller er satt
opp som referent det siste året eller fremover, også dem som ikke er aktive
akkurat den dagen, slik at ingen eksisterende eller planlagt registrering
blir ugyldig (i Sandkasse: alle aktive). Andre får den
uttrykkelig i Medarbeidere. Registreringer etter publisert plan står der de
står (de er ikke flyttet til kladden), og den neste oppdateringen av
forslaget beholder dem når de er gyldige.

**Tilgjengelighet og fritak.** Skillet fra vaktene gjelder (§6.2):
tilgjengeligheten avgjør *hvilken dag* medarbeideren kan få oppgaven,
fritaket *hvor mange* hen forventes å ha over tid.

- Den automatiske tildelingen krever at medarbeideren er aktiv og kvalifisert
  den dagen, fysisk til stede etter kalenderens regler og **uten annen
  status**. Vakt 1, Vakt 2 og alle andre statuser utelukker Referent samme dag,
  også Møte uansett svaret på «Kan du ha vakt denne dagen?» (§6.3 gjelder bare
  vaktene). Ingen status overskrives for å gi plass til oppgaven.
- **Referentfritak = vaktfritak.** Alle statuser og administrative fritak som
  gir vaktfritak, gir det samme fritaket for Referent, med den samme
  beregningen; det finnes ingen egen innstilling. Ferie, Opplæring,
  Forskning, Undervisning (med vaktvalget svaret Nei), Ønske om fri og Borte
  med administrativt vaktfritak reduserer forventet antall (B24). Vakt 1,
  Vakt 2, Hjemmekontor, Møte, Avspasering og Borte uten fritak hindrer
  tildeling den dagen, men reduserer ikke forventet antall.

**Forventet antall** regnes for seg, ikke med vaktene. For hver dag med
referentbehov får hver aktiv, kvalifisert medarbeider uten vaktfritak andelen

> 1 / antall aktive, kvalifiserte medarbeidere uten vaktfritak den dagen

uavhengig av stillingskategori og vaktandel, også ved 0 % vaktandel. Forventet
antall over et tidsrom er summen av de daglige andelene. Ellers gjelder §6.1:
samme tidshorisont som vaktene (`historyDays`, standard 365 dager), medlemskap,
kvalifikasjoner, fritak og regler slik de gjaldt hver dag, og for tidligere
dager bare de referentoppgavene som faktisk er registrert, manuelle og
automatiske, så en dag uten registrert referent ikke gir gjeld til noen og en
nyansatt ikke tar igjen noe fra før hen var med. Gyldig fritak gir aldri
senere kompensasjon. Den samme beregningen brukes av fordelingen og
statistikken.

**Rettferdighet over tid.** Historisk utjevning går foran rettferdighet i
perioden isolert sett, med de samme vektene, den samme grensen for ekstra
utjevning i én plan (`catchUpLimit`) og det samme målet om avstand som for
vaktene, men regnet bare mellom referentoppgavene. En som ligger etter, blir
derfor ikke unødvendig referent mange torsdager på rad, og resten jevnes ut i
senere planer. Hele planperioden vurderes samlet, så en med få ledige torsdager
kan få dem som trengs.

**Samspillet med vaktfordelingen.** Fordelingen har to trinn:

1. Vakt 1 og Vakt 2 fordeles med dagens algoritme og prioriteringer.
2. Referentoppgavene fordeles blant dem som er ledige etter at vaktene er
   plassert.

Referentoppgavene inngår ikke i noe av det som regnes for vaktene: samlet
vaktbelastning, forventet antall vakt 1 eller vakt 2, historisk utjevning,
avstand mellom vakter, variasjon i ukedager eller noe annet mål for
vaktplanen. En referentoppgave dagen før eller etter en vakt er altså ikke i
seg selv ugunstig. Med ellers likt grunnlag er vaktplanen den samme med og
uten referentbehov, bortsett fra når en konkret dekningskonflikt løses (under).

Prioriteten er (1) de absolutte kravene og best mulig dekning av vaktene,
(2) flest mulig dekkede referentoppgaver, (3) historisk utjevning av
referentoppgavene, (4) god avstand mellom dem, (5) å beholde eksisterende
gyldige tildelinger ved oppdatering.

- **Fordel på nytt** fordeler både vaktene og referentoppgavene i perioden på
  nytt. Vaktene fordeles da som om referentoppgavene i perioden ikke sto der.
- **Fyll hull** beholder gyldige referentoppgaver. En medarbeider med en
  referentoppgave som kan endres, regnes som opptatt for vaktene, unntatt en
  dag der en vakt ellers ville stått udekket og bare kunne dekkes av hen: da
  går vakten foran, og referentoppgaven fordeles på nytt.
- **Enkel omfordeling.** Blir en referentoppgave udekket fordi de eneste
  aktuelle kandidatene har fått en vakt samme dag, prøver fordelingen å gi
  den vakten til en annen ledig og kvalifisert medarbeider, slik at
  kandidaten blir ledig. Det skjer bare når vaktdekningen ikke går ned, en
  vakt som sto fra før (i Fyll hull) ikke byttes ut, og vaktplanen ikke blir
  vesentlig dårligere. Ellers står referentoppgaven udekket med en forklaring.
  Det gjøres ingen omfattende optimalisering for å løse sjeldne konflikter.

**Brukerflaten.** «Lag forslag» fordeler Vakt 1, Vakt 2 og Referent; det er
ingen egen referentfordeling. Referent står som egen oppgavetype i
oppsummeringen av kladden og i de udekkede plassene, «Hvordan fordeles
vaktene?» har et eget kort avsnitt om referentoppgavene, og ordlyden sier
«oppgave» der «vakt» ville vært misvisende. Status, ikon, farge og visningen
av Referent i kalenderen er uendret.

**Statistikk.** Vaktbelastning har en egen, atskilt seksjon «Referentoppgaver»
med faktisk antall, forventet antall, avvik og datoen for siste
referentoppgave i tidsrommet per medarbeider. Referentoppgavene summeres
aldri inn i vakttallene. Forventet antall og avvik vises, som for vaktene,
bare for roller med myndighet over vaktfritak (§6.2).

**Kalender, kladd og publisering.** Referentoppgaver følger den samme
arbeidsflyten som vaktene: forslag og redigerbar kladd, oppdatering med
færrest mulige endringer, ny fordeling, manuell justering og overtakelse,
låsing, konflikter, publisering og tilbaketrekking, historikk og
gjenoppretting, påminnelser og egne oversikter. En status som registreres
etter at et forslag er laget, håndteres som en konflikt med en kladdevakt.
Eksisterende registreringer, merknader, historikk og påminnelsesvalg beholdes.

**Valg gjort av Claude** (kan justeres):

- Den enkle omfordelingen godtas når vaktplanen blir høyst like mye dårligere
  som når én medarbeider får én vakt over målet for historisk utjevning
  (vektene `historyFairness` + `periodFairness` i fagmiljøets regler).
- Sandkasse følger pilotens oppsett, som ved fast bemanning, så ordningen kan
  prøves med syntetiske medarbeidere.
- Datoen for siste referentoppgave gjelder tidsrommet oversikten viser, i
  planen etter publisering når en kladd er med.

**Fasit (syntetiske medarbeidere):**

1. *Andeler.* Ti medarbeidere er kvalifisert, og torsdagen har én referent:
   forventet **0,1** hver. Har to av dem ferie, er andelen **0** for dem og
   **0,125** for hver av de åtte andre. Har en av de åtte Vakt 1 den dagen, er
   andelen hens fortsatt 0,125, men hen kan ikke få oppgaven.
2. *Kategori og vaktandel.* A er overlege med vaktandel 0 %, B er LIS med
   100 %. Begge er kvalifisert: forventet **½ og ½** per torsdag, og A kan få
   oppgaven.
3. *Fritak og tilgjengelighet.* A og B, ti torsdager. A har ferie fire av dem:
   forventet A 6 · ½ = **3**, B 4 + 3 = **7**. Har A i stedet hjemmekontor de
   fire torsdagene: forventet **5 og 5**, og A kan bare få oppgaven de seks
   andre. (Før B24 var eksempelet forskning, som nå gir 3 og 7.)
4. *Historisk utjevning.* A og B, ti tidligere torsdager med registrert
   referent: A 6 og B 4 (forventet 5 og 5). Åtte nye torsdager: forventet 4 og
   4, samlet 9 og 9. Fordelingen gir **A 3 og B 5**. Hadde bare fire av de ti
   tidligere torsdagene en registrert referent, teller bare de fire.
5. *To trinn og enkel omfordeling.* En torsdag trenger Vakt 1, Vakt 2 og
   Referent. A og B er kvalifisert for alt, C bare for vaktene. Vaktene går
   til A og B etter vaktenes egne mål, og Referent står udekket. Den enkle
   omfordelingen gir C den ene vakten og A eller B referentoppgaven, når det
   ikke gjør vaktplanen vesentlig dårligere. Er C ikke ledig, står Referent
   udekket.

### 6.5 Flere statuser per medarbeider per dag

Bestilt av Peder 17.12.2026 ([#1028](https://github.com/peohol/nanomol/issues/1028)).
Gjelder OUS Klinisk farmakologi og Sandkasse (som følger pilotens oppsett)
fra en ny versjon av oppsettet samme dag som migrasjonen
`*_personal_pilot_flere_statuser.sql` ble rullet ut (`withMultipleStatuses` i
`catalog.ts`). For dem erstatter seksjonen premisset om én status per dag i
§7.2; andre fagmiljøer har fortsatt én status per dag. Tidligere dager
vurderes etter oppsettet som gjaldt da, og eksisterende registreringer og
merknader står urørt.

- **Hver status er en egen registrering** med sin merknad, sitt klokkeslett,
  sin periode, gjentakelse og aktivitet, og redigeres, flyttes og slettes for
  seg. Det er ingen øvre grense for antallet.
- **«Til stede» er ingen registrering**, men standardstatusen når ingenting
  annet er valgt, og kan ikke dras (B22 i §8.12, #1218). Spørsmålet om hva et
  dratt «Til stede» skal gjøre med en celle med flere statuser, faller dermed
  bort.
- **Hvilke statuser som kan stå sammen, er data i fagmiljøets
  statuskatalog**, ikke kode: `combinesWith` (symmetrisk liste over
  hovedstatuser), `repeatable` (kan stå flere ganger samme dag) og
  `displayPriority` (den visuelle prioriteten). Uten dem er modellen
  nøyaktig én status per dag. Alle statuser samme dag må kunne kombineres
  parvis, uavhengig av rekkefølgen de ble lagt inn i. Svarene på vaktvalget
  (§6.3) regnes som samme status. Reglene håndheves på serveren; det finnes
  ingen administrasjonsflate for dem, og det skal det ikke være nå:
  endringene er sjeldne og har følger for vaktfordelingen, så de gjøres av
  en utvikler (Peder 20.12.2026, #1115 spørsmål 16).
- **Den samme registreringen lagt til to ganger er én** (#1109): et møte
  eller en undervisning med den samme datoen, det samme klokkeslettet og den
  samme merknaden som en som alt står, legges ikke inn en gang til, så et
  dobbeltklikk eller et nytt forsøk etter et tapt svar ikke gir to like. To
  møter samme dag må skille seg i klokkeslett eller merknad.
- **Grensene i katalogen:** to statuser som bemannes (vakter, Referent), kan
  ikke kombineres og kan ikke stå flere ganger samme dag, så en medarbeider
  har høyst én fordelt oppgave per dag. Et vaktvalg kan bare godta vakter
  statusen kan kombineres med.
- **Reglene for OUS Klinisk farmakologi:**

  | Status | Kan kombineres med |
  | --- | --- |
  | Ferie, Borte, Avspasering, Ønske om fri | ingenting |
  | Hjemmekontor | Forskning, Undervisning, Møte |
  | Forskning | Hjemmekontor, Undervisning, Møte |
  | Undervisning | Hjemmekontor, Forskning, Møte, Opplæring, Referent, Vakt 1, Vakt 2, annen Undervisning |
  | Opplæring | Møte, Undervisning |
  | Møte | Hjemmekontor, Forskning, Undervisning, Opplæring, Referent, Vakt 1, Vakt 2, andre Møter |
  | Referent | Møte, Undervisning |
  | Vakt 1, Vakt 2 | Møte, Undervisning |

  Visuell prioritet: Vakt 1/2, Referent, fravær og ønske om fri, Opplæring,
  Hjemmekontor, Forskning, Undervisning, Møte.
- **Hovedstatusen** er dagens viktigste registrering etter prioriteten. Den
  avgjør tilstedeværelsen: Hjemmekontor og Møte samme dag er ikke til stede.
- **Undervisning har vaktvalget som Møte** (§6.3): «Kan du ha vakt denne
  dagen?» med Ja, Bare vakt 2 og Nei (standard). Legges Møte eller
  Undervisning til ved siden av en vakt, er svaret det smaleste som godtar
  vakten; det gjelder også statusen en felles aktivitet gir
  ([personal-aktiviteter.md](personal-aktiviteter.md) §12.3). I kalenderen må en vakt og et svar samme dag passe sammen, i begge
  rekkefølger: et svar som ikke godtar vakten, eller en vakt ved siden av et
  slikt svar, avvises med beskjed om å endre svaret først (`dutyAnswer` i
  `rules.ts`). Serveren håndhever det for medarbeiderens egen vakt
  (`personal.egen_sperre`); i kladden i Vaktfordeling kan en planlegger
  fortsatt sette en vakt ved siden av et svar som ikke godtar den, og
  svaret står (§6.3). Kommer svaret **etter** at vakten er lagt i kladden,
  er kladdevakten i konflikt og kan ikke publiseres før planleggeren har
  lagt den på nytt eller tatt den ut (K-KLA-2, #1108). Det samme gjelder
  enhver status som kommer ved siden av Referent i kladden (§6.4), unntatt
  den planleggerne selv legger der. Et møte fra en felles aktivitet er ikke
  et svar fra medarbeideren og gir ikke konflikt med en vakt.
- **Ledig for en vakt** bare når alle dagens statuser godtar vakten (§6.3):
  Møte (Ja) og Undervisning (Bare vakt 2) gir bare vakt 2; Møte (Ja) og
  Forskning gir ingen. **Referent fordeles automatisk** bare til den som er
  uten status (§6.4), men kan settes manuelt sammen med Møte og Undervisning.
- **Vaktfritak** gjelder dagen når én av statusene gir det, og telles én gang.
  Undervisning gir det bare med svaret Nei (B24); legges Undervisning ved
  siden av en vakt, blir svaret det som godtar vakten, og dagen har ikke
  vaktfritak av den.
- **Redigeringen:** hver status redigeres for seg i statusboblen; «+ Legg
  til status» viser bare de som kan stå sammen med dagens, og et bytte som
  fjerner andre statuser, må bekreftes. Egne statuser følger sperrene per
  registrering, likt i appen (`own.ts`) og databasen (`personal.egen_sperre`):
  en egen vakt kan ikke endres eller fjernes, men en status som kan stå
  sammen med den, kan legges til når et svar på vaktvalget godtar vakten
  ([personal-design.md](personal-design.md) §2).
- **Visningen:** hovedstatusen står som før, de andre etter den: ikoner og
  «+N» i uka og måneden, «+N» i tidslinjen, hver for seg i dagsvisningen og
  på forsiden; Min plan og Ukens aktiviteter viser hver registrering
  ([personal-design.md](personal-design.md) §4, «Felles»). Rekkefølgen
  avhenger aldri av hvilken registrering som ble lagt inn først: etter
  prioriteten kommer hele dagen før klokkeslett, så klokkeslettet, og to
  like møter med ulike svar på vaktvalget skilles på svaret, det smaleste
  først («Nei», «Bare vakt 2», «Ja»). Det er likt i appen
  (`byDisplayPriority`) og databasen (`personal.cellens_ider`, #1107).
- **Perioder, gjentakelser og aktiviteter** står ved siden av statusene de
  kan stå sammen med. To møter (eller undervisninger) er aldri én periode,
  heller ikke på dager etter hverandre; bare en gjentakelse binder dem. Et
  eget Møte og et Møte fra en felles aktivitet står begge, og flere
  aktiviteter samme dag gir hver sin status. I kalenderabonnementet står en
  aktivitet som gir en status, bare som aktiviteten
  ([personal-kalenderabonnement.md](personal-kalenderabonnement.md)).
- **En vakt fortrenger ikke lenger et møte** den kan stå sammen med: møtet
  står som egen registrering, og vakten får ingen merknad om det. Merknadene
  eldre vakter fikk («Møte 12:00–14:00»), står.
- **Databasen** kontrollerer kombinasjonene for hver registrering ved
  slutten av transaksjonen, uansett vei inn
  ([personal-database.md](personal-database.md), «Invariantene i
  databasen»).
- **Prøvd** i `kombinasjoner.test.ts`, `flerestatuser*.db.test.ts`,
  `personalpilotflerestatuser.test.ts` og i nettleseren med QA FL1–FL4
  (`src/__tests__/qa/personalflerestatuser.ts`: legg til, bekreftelsen ved
  bytte, uke, måned, tidslinje og mobil).

### 6.6 Ferieplanlegging og behandling av ferieønsker

Bestilt av Peder 18.12.2026 ([#1041](https://github.com/peohol/nanomol/issues/1041),
etappene #1042–#1049). Skjermet av funksjonen `personal-ferie`: på
`utprøving` i Sandkasse, `på` i OUS Klinisk farmakologi fra 18.12.2026
(Peders valg, personal-pilot.md §1.12), av i alle andre fagmiljøer (§3.4). Oppsettet er data i regelsettet, ikke kode.

- **Ferieansvarlig** er en egen utpeking av en medarbeider per fagmiljø,
  uavhengig av rollen i kalenderen: en kollega, en vaktplanansvarlig og en
  lokal administrator kan alle være det, men ingen er det av rollen, og
  systemarkitekt- eller administratorstatus gir ingenting. Utpekingen gjelder
  medarbeideren (ikke kontoen) så lenge hen er aktiv, kan prøves med «Vis
  som» i Sandkasse, gis og tas bort bare av lokal administrator og føres i
  tilgangsloggen. Den opphører når medarbeideren slutter: den som kommer
  tilbake, er ikke ferieansvarlig før hen utpekes på nytt (som de
  vaktplanansvarlige, K-TIL-5; ferieansvaret opphører også når hen kommer
  tilbake samme dag). De ferieansvarlige kan behandle sine egne ønsker; det
  spores som alt annet.
- **Oppsettet:** `vacation` gir ønskestatusen (`wishStatus`), statusen et
  godkjent ønske blir (`vacationStatus`), andre statuser leder godkjenner
  når medarbeideren har lagt dem inn selv (`approvalStatuses`, valgfri, se
  under) og en valgfri tekst i bekreftelsen
  ved endring av godkjent ferie (`changeNotice`, høyst 300 tegn).
  `staffingLevels` gir stillingsgruppene med tersklene for sårbar
  (`vulnerableBelow`) og svært sårbar (`criticalBelow`) bemanning. OUS
  Klinisk farmakologi og Sandkasse: Ønske om fri blir Ferie, teksten «Du må
  informere leder og sørge for at endringen også registreres i GAT.», og
  gruppene LIS og overleger med sårbar under 3 og svært sårbar under 2
  (`withVacationPlanning` i `ferie.ts`).
  Med funksjonen `personal-ferie` endrer den lokale administratoren begge i
  fanen Regler («Ferieplanlegging» og «Sårbar bemanning»): slå
  ferieplanleggingen av og på, velg statusene og teksten, og legg til,
  endre og fjern stillingsgrupper (navn, stillinger, «sårbar under» og
  «svært sårbar under»; en stilling hører til én gruppe, og en ny gruppe
  får 3 og 2). Kontrollene er de samme som databasens, og gjennomgangen før
  lagring viser hver endring. Statusen et godkjent ønske blir, kan ikke
  byttes så lenge det finnes godkjent ferie fra i dag, heller ikke ved å slå
  planleggingen av og på (databasen avviser det,
  `personal.oppsett_feriestatus`; fanen viser valget som låst), for
  godkjenningene gjelder datoene med den statusen. En ny ønskestatus
  gir nye ønsker, så de foreløpige vurderingene som ikke er bekreftet,
  nullstilles; gjennomgangen sier det.
- **Et ferieønske** er et forløp av ønskestatusen, eller et forløp av
  feriestatusen på datoer uten godkjenning («Ferie uten ledergodkjenning»),
  med de samme reglene for forløp som kalenderen (over tomme fridager der
  periodene går over dem). Bare ønsker som ikke er over, vises. Antall
  arbeidsdager er planleggingsinformasjon, ingen beregning av feriedager.
  Endres datoene i et ønske (også av sammenslåingen, og også en dato inni
  over en fridag), er det et nytt ønske, og vurderingen nullstilles; en ny
  merknad nullstiller ikke.
- **Andre statuser leder godkjenner** (Peder 21.12.2026,
  [#1236](https://github.com/peohol/nanomol/issues/1236)): en status i
  `approvalStatuses`, som Avspasering, behandles som ferie medarbeideren
  har lagt inn selv. Et forløp av statusen på datoer uten godkjenning er et
  ønske i fanen Ferie («Avspasering uten ledergodkjenning», arten
  `status:<id>`), og vurderes, deles opp og bekreftes i den samme samlede
  bekreftelsen som ferieønskene, uten eget skjermbilde. Godkjent: statusen
  står som den er, med haken for godkjenningen. Avvist: som ferie lagt inn
  selv (fjernes, gir tilbake det den erstattet, eget kryss i bekreftelsen).
  Oppfølgingssakene, arkivet, omgjøringene og beskjedene til medarbeideren
  gjelder den på samme måte («Avspasering 5. jan. er godkjent.»). En slik
  status kan ikke være et ønske, bemannes eller være feriestatusen, og
  verken den, en annen slik status eller feriestatusen kan stå samme dag
  (`approvalStatusErrors` og `personal.oppsettfeil`), så en dato har høyst
  én godkjenning. Den lokale administratoren velger dem i fanen Regler
  («Leder godkjenner også»); tas en ut, nullstilles de foreløpige
  vurderingene av den, mens godkjenningene som er bekreftet, står. Slått på
  for Avspasering i OUS Klinisk farmakologi og Sandkasse 21.12.2026.
- **De foreløpige vurderingene** (Ikke vurdert, Godkjenn, Avvis, per del av
  ønsket) lagres fortløpende, er felles for de ferieansvarlige og usynlige for
  alle andre, og har ingen virkning i kalenderen, varslene, fordelingen eller
  bemanningen før de bekreftes. To som vurderer det samme samtidig, får
  beskjed om at den andre har endret den.
- **Del opp ønsket** (#1048) står i en diskret «…»-meny på ønsket: den
  ferieansvarlige velger dagen den første delen slutter, og delene vurderes
  hver for seg (også delt flere ganger). «Slå sammen delene» gjør det til ett
  ønske igjen, med vurderingen bare når alle delene hadde den samme.
  Oppdelingen er en del av den foreløpige vurderingen: lagret, felles for de
  ferieansvarlige, usynlig for andre og uten virkning før bekreftelsen. Den
  står så lenge ønskets datoer er de samme; endres datoene (også av
  sammenslåingen), er det et nytt ønske, som ellers. Delene dekker dagene
  uten hull (også helgen imellom) og vises med ønskedatoene. Etter
  bekreftelsen ser medarbeideren de godkjente datoene med haken og de
  avviste med avslagsmarkeringen, og får begge beskjedene.
- **Den samlede bekreftelsen** gjelder vurderingene som vises, alt eller
  ingenting: er en endret siden, eller ønsket endret, gjøres ingenting. Et
  nytt forsøk etter et nettbrudd gjør ingenting to ganger. «Ikke vurdert»
  røres ikke. Bekreftelsen gjelder bare datoene fra i dag: i et ønske som
  alt har begynt, står de passerte dagene som de ble, og vedtaket gjelder
  resten (Peder 20.12.2026, A-REV-03).
- **Godkjenning:** ønskedagene får feriestatusen gjennom de vanlige
  skrivestiene, og hver dato får godkjenningen. Egenregistrert ferie som
  godkjennes, endres ikke. Eksisterende ferie får aldri godkjenning av seg
  selv.
- **Avvisning:** registreringene fjernes fra kalenderen, så avslaget aldri
  påvirker bemanning, fordeling eller andre beregninger, og medarbeideren får
  en privat markering hen kan slette. Ingen andre ser den. I historikken
  (registreringen, den samlede endringshistorikken og gjenopprettingen) ser
  bare de ferieansvarlige en avvist registrering; for alle andre har den
  aldri stått der, så de verken ser avslaget eller kan gjenopprette det.
  **Avslaget gir tilbake det ønsket erstattet** (A-REV-02, #1153): hadde
  medarbeideren en annen status den dagen som ønsket ble byttet fra eller
  som ble fjernet i samme lagring (for eksempel en forekomst av
  «Hjemmekontor hver fredag»), står den igjen etter avslaget, med
  klokkeslettet og merknaden, og en forekomst hører til gjentakelsen igjen.
  Det gjelder også en godkjent ferie som omgjøres til avvist. For andre
  enn de ferieansvarlige har statusen stått der hele tiden, og «hvem la
  inn statusen» er den som la den inn den gangen. Ikke gitt tilbake: en
  vakt eller oppgave som fordeles, en status fra en felles aktivitet (den
  kommer tilbake av seg selv), en status reglene ikke lenger tillater der,
  og en forekomst av en gjentakelse som er endret eller slettet siden.
- **Godkjenningen gjelder datoene**, ikke registreringene: en dato som
  mister ferien (slettet, forkortet, flyttet, erstattet, uansett vei inn),
  mister godkjenningen, og datoene samles i en oppfølgingssak for de
  ferieansvarlige, også mens ferieplanleggingen er slått av i oppsettet. Nye datoer får aldri godkjenning uten et vedtak, heller
  ikke ved sammenslåing med godkjent ferie ved siden av. En endring av bare
  merknaden beholder godkjenningen. Endringer fra fanen Ferie lager ingen
  sak; en ferieansvarlig som endrer godkjent ferie i kalenderen, får en sak
  som er avklart med en gang; passerte datoer og en medarbeider som ikke er
  aktiv på datoen, gir ingen sak.
- **Fanen Ferie** (#1043) står etter Vaktfordeling og i menyen bare for de
  ferieansvarlige; utpekingen gjøres i fanen Medarbeidere av lokal
  administrator. Lista viser ønskene som ikke er behandlet, gruppert på
  medarbeider (standard) eller «Startdato» (måneden ønsket begynner i), med
  utvalget Begge (standard, Peder 21.12.2026, #1229), Ferieønsker eller
  Ferie uten ledergodkjenning («Uten ledergodkjenning» når andre statuser
  også godkjennes, #1236), og filtre på datoer, vurdering og
  medarbeider. Bekreftelsen nederst teller vurderingene og gjelder også dem
  som er skjult av utvalget eller filtrene, og sier det. Den teller og
  viser bare dagene fra i dag (A-REV-03): for et ønske som har begynt,
  nevner dialogen dagene som gjenstår, og sier at de passerte står som de
  er. Avvisning av egenregistrert ferie krever et eget kryss. Utformingen:
  [personal-design.md](personal-design.md), «Ferie». Prøvd i
  `feriefane.test.tsx` og i nettleseren med
  `src/__tests__/qa/personalferie.ts` (FE1–FE4).
- **I kalenderen** (#1044) har ferie leder har godkjent, en liten grønn
  hake i alle visningene (også på kortene og klyngene i måneden), og
  statusboblen sier «Godkjent av leder»;
  medarbeideren selv og de ferieansvarlige ser også hvem og når. I
  endringshistorikken (§8.7) står godkjenningen som en vanlig endring
  («Ønske om fri → Ferie») med hvem og når, for dem som ser historikken der
  (også vaktplanansvarlige og lokale administratorer); at ferien er
  godkjent, ser alle uansett (Peder 20.12.2026, #1115 spørsmål 7). Haken
  gjelder datoen: en dag som kommer til eller får ferien på nytt, har ingen
  hake før et nytt vedtak. Medarbeideren ser sitt eget avslag som en
  stiplet, rød markering «Ikke godkjent» på datoene til hen fjerner den i
  boblen; ingen andre ser den. Markeringen er en personlig beskjed, ikke en
  status: den står ved siden av det dagen ellers har (en vakt eller en ny
  status), også der fagmiljøet bare tillater én status per dag. En endring
  i kalenderen som tar ferien fra godkjente dager (slette, flytte, forkorte,
  erstatte, også i perioder, flervalg og med Angre og Gjør om), spør først
  «Endre godkjent ferie?» med dagene og teksten fra oppsettet, med «Avbryt»
  og «Jeg forstår – endre ferien». Databasen opphever godkjenningen og
  lager saken uansett. En åpen kalender får haken og markeringen med en
  gang de endres, også når ingen registrering endres (godkjent
  egenregistrert ferie). Gjenoppretting fra historikken spør ikke; saken
  lages likevel.
- **Beskjed til medarbeideren** (#1045): hvert vedtak gir en beskjed. På
  forsiden står bannere rett under hovedhandlingen, ett for de godkjente og
  ett for de avviste. Gjelder banneret ett ønske, sier det datoene
  («Ferieønsket ditt 16.–17. feb. er godkjent.», «Ferieønsket ditt 30.
  des.–3. jan. er avvist.»); flere ønsker står med antallet («Tre
  ferieønsker er godkjent.») (Peder 20.12.2026, #1160). Bannerne har «Vis i kalenderen» (dagen
  for ett ønske, ellers en liste med periodene) og ×. × kvitterer for
  beskjedene i banneret på alle enhetene; kalenderen røres ikke. En
  beskjed forsvinner også når avslagsmarkeringen slettes, når vedtaket
  omgjøres, og når ingen av datoene lenger har godkjenningen (ferien er
  fjernet). Bannerne følger med mens forsiden står åpen (dørklokken
  `feriekalender`, og når fanen blir synlig igjen). Med formålet «Svar på ferieønsker» på (av som standard, i «Min
  plan») får medarbeideren ett varsel på enheten, «Svar på ferieønske» /
  «Leder har behandlet ferieønsket ditt. Trykk for å se svaret.», som ikke
  sier om ønsket er godkjent; det sendes ikke når beskjedene er kvittert
  eller ikke lenger gjelder.
- **Underfanene** (#1046): fanen Ferie har Ferieønsker (standard), Endringer
  og Arkiv, med et diskret tall for ubehandlede ønsker og åpne endringer.
  Underfanen huskes som stedet i Personal (§8.8, «Navigasjonen»).
- **Endringer** viser de åpne oppfølgingssakene: én per handling i
  kalenderen, også over mange datoer, med medarbeideren, den opprinnelige
  godkjente ferien, datoene som ble fjernet, hvem som endret og når, og en
  lenke til dagen. «Gjenopprett» legger ferien inn igjen, godkjent som før,
  på de fjernede datoene som er ledige fra i dag, etter en dialog; datoer
  med noe annet (en ny status eller vakt) eller passerte datoer røres aldri.
  Står ferien alt på datoen uten godkjenning (en publisert vakt erstattet den
  og publiseringen ble trukket tilbake, eller medarbeideren har lagt den inn
  igjen selv), kan datoen også gjenopprettes: den får godkjenningen fra det
  samme vedtaket igjen, registreringen som står, endres ikke, og dialogen
  sier hvilke datoer det gjelder (Peder 20.12.2026, A-REV-06, #1154).
  En dag der det eneste som står, er en status fra en felles aktivitet, er
  ledig: statusen viker for ferien som ellers og kommer tilbake om ferien
  fjernes; en status fra en aktivitet som er endret for hånd, er en vanlig
  status og røres ikke (Peder 20.12.2026, A-REV-01).
  Er alle gjenopprettet, er saken avklart. «Avklart» flytter saken til
  arkivet uten kommentar. Ingen av dem gir medarbeideren en ny beskjed.
- **Arkiv** viser vedtakene (godkjent og avvist, også de omgjorte) og de
  avklarte endringene som gjelder datoer i et tidsrom (et halvt år bakover
  og et år fremover som standard, høyst 800 dager), med filtre på
  medarbeider og hva som vises. Et vedtak som står, kan omgjøres i
  «…»-menyen: godkjent til avvist, avvist til godkjent, og begge tilbake til
  «Ikke vurdert». Omgjøringen gjelder datoene fra i dag som står slik
  vedtaket etterlot dem: for et godkjent vedtak dagene som fortsatt har
  godkjenningen, for et avslag dagene som er ledige (som for
  «Gjenopprett»: en status fra en felles aktivitet hindrer ikke) eller bare
  har det avslaget selv ga tilbake, uendret siden (det viker for ferien
  eller ønsket igjen), også når medarbeideren har slettet markeringen. Passerte dager står som de ble.
  Dialogen nevner dagene som er endret siden eller passert og ikke røres. Til avvist fjernes ferien som ved en
  avvisning; til godkjent legges den inn med godkjenningen; tilbake til
  «Ikke vurdert» blir det et ferieønske (eller ferie uten ledergodkjenning)
  i Ferieønsker igjen. Et avslag som omgjøres, gir registreringene tilbake
  med klokkeslettet og merknaden de hadde. Var en registrering en forekomst
  av en gjentakelse da vedtaket tok den ut (et ønske som gjentas hver uke,
  eller en periode som er endret som en gjentakelse), er den det igjen når
  omgjøringen eller gjenopprettingen gir den tilbake med det samme
  innholdet, så ønsket står ett sted (#1145). Et nytt vedtak gir en ny beskjed, beskjeden om det
  gamle går bort, og åpne saker om det gamle vedtaket avklares. Er noe endret
  siden fanen hentet det, gjøres ingenting, og fanen henter på nytt.
  Gjenopprettingen og omgjøringen gir ingen bemanningsadvarsel; den står
  bare i den samlede bekreftelsen.
  Prøvd i `ferie.db.test.ts`, `ferie.gjentakelser.db.test.ts`,
  `ferie.gjenopprett.db.test.ts`, `feriefane.test.tsx` og i nettleseren
  (FE9–FE10).
- **Bemanningen** (#1047): tilgjengelige per stillingsgruppe og arbeidsdag
  er medarbeiderne som er aktive, har en stilling i gruppen den dagen
  og er planlagt fysisk til stede: hovedstatusen
  regnes som til stede, eller dagen er uten status (som `presenceOf`, også
  med flere statuser samme dag). Hver medarbeider telles én gang. Under
  `vulnerableBelow` er gruppen sårbar (gul), under `criticalBelow` svært
  sårbar (rød), og null tilgjengelige får et «!». Den mest sårbare gruppen
  avgjør dagens nivå. Bare arbeidsdager i fagmiljøets arbeidskalender fra i
  dag regnes; helg og helligdager er ikke med. Uten stillingsgrupper i
  oppsettet vises ingen bemanning.
  Bemanningen regnes fra i dag til slutten av måneden det siste ønsket
  slutter i (minst et halvt år, høyst 400 dager), men aldri lenger enn de
  gjentakende statusene står i kalenderen (`personal.seriedekning`, omtrent
  ett år fram, som fordelingen). Stopper den før ønskene, sier «Sårbare
  perioder» til hvilken dato den er regnet.
- **Scenarioene** i Ferieønsker regnes i nettleseren og endrer aldri
  kalenderen: «Foreløpige vurderinger» (standard) regner godkjente deler av
  ønskene som ferie og avviste og ikke vurderte som om de ikke fantes (ferie
  lagt inn selv uten vurdering regnes som ferie), «Alle ønsker innvilget»
  regner alle ønskene som ferie. Valget «Bemanning» står i verktøylinjen og
  gjelder både de sårbare periodene og tidslinjen. Tallene følger med når en
  vurdering endres, og når kalenderen endres (dørklokken).
- **Sårbare perioder** står sammenleggbart over lista med antall perioder og
  svært sårbare arbeidsdager. Sammenhengende arbeidsdager slås sammen bare
  når nivået og alle tallene er like, så en periode aldri viser tall som
  ikke gjaldt hver dag i den. Et trykk på en periode setter datofiltrene, så
  lista viser ønskene som berører den. Bekreftelsen advarer, uten å stoppe,
  når godkjenningene gir svært sårbar bemanning: «Godkjenningene medfører
  svært sårbar bemanning på N arbeidsdager.»
- **Tidslinjen** («Visning: Liste/Tidslinje») viser ønskene som passer
  utvalget og filtrene, per medarbeider fra mandagen i uka det første
  ønsket begynner i til den siste ønskedagen, så den ikke kan rulles forbi
  den, høyst 399 dager; ønsker som begynner etter det, står ikke på den, og
  under står hvor mange og «Vis dem», som setter datofilteret (#1229), med bemanningen per stillingsgruppe øverst (antall
  tilgjengelige medarbeidere den dagen). Godkjent ferie står i feriefargen
  med hake, ferie uten godkjenning uten hake, ønskene lys grønne (foreløpig
  godkjent), lys røde (foreløpig avvist) eller stiplede (ikke vurdert), og
  annet fravær dempet; forklaringen under har alle seks. Et trykk på et ønske
  åpner vurderingen under tidslinjen. Er tidslinjen bredere enn plassen,
  viser merker langs rullefeltet hvor ønskene står (ring: ikke vurdert,
  grønn: foreløpig godkjent, rød: foreløpig avvist), og et trykk på banen
  ruller dit (#1229).
  Kalenderen hentes for alle dagene tidslinjen viser, også før i dag; dager
  den ikke er hentet eller fullstendig for, står skravert, ikke tomme.
- **Et ferievedtak under en vaktplankladd** (A-REV-04, Peders vedtak
  20.12.2026, #1155). Har vaktplanansvarlig lagt en vakt i kladden på en dag
  vedtaket endrer (for eksempel i stedet for et ubehandlet ønske som så
  godkjennes), står vakten i kladden og er i konflikt, som når medarbeideren
  selv endrer dagen (K-KLA-2): kladden kan ikke publiseres før
  vaktplanansvarlig har lagt vakten på nytt eller tatt den ut. Det gjelder
  bekreftelsen, avslaget, omgjøringen og «Gjenopprett». Den ferieansvarlige
  ser ikke nødvendigvis kladden, og vedtaket fjerner aldri noe i den.
- **I den vanlige kalenderen** ser vaktplanansvarlige, lokale
  administratorer og de ferieansvarlige sårbar og svært sårbar bemanning på
  arbeidsdager fra i dag: gul eller rød strek under datoen, «Sårbar» eller
  «Svært sårbar» i ukevisningen, og tallene i hintet, skjermleserteksten og
  dagsvisningen. Den regnes bare av registreringene i kalenderen, aldri av
  de foreløpige vurderingene, og med stillingen kalenderen ellers viser.
  En stilling kan bare endres fra i dag, så kalenderen og fanen Ferie
  regner med samme stilling for dagene fremover. En kjent stillingsendring
  fram i tid (for eksempel en LIS som blir overlege 1. mars) kan ikke
  legges inn på forhånd; det er en egen funksjon hos Nanomol Dev og bygges
  bare hvis Peder bestiller den (Peder 20.12.2026, #1115 spørsmål 15).
  Tallet i kalenderen kan være lavere enn i fanen Ferie for samme dag:
  kalenderen regner et ønske som står, som fravær, mens fanen med
  standardvalget «Foreløpige vurderinger» regner ønsker som ikke er foreløpig
  godkjent, som om de ikke fantes. Begge tallene står (Peder 20.12.2026,
  #1156), og kalenderens hint sier forskjellen: har noen av de fraværende i
  en stillingsgruppe et ønske ingen har avgjort (ønskestatusen som
  hovedstatus), står gruppen som «LIS 1 av 3 til stede (2 med ønske om
  fri)», ellers som før («LIS 1»). Egenregistrert ferie uten godkjenning
  er ferie i kalenderen og telles ikke som et ønske her.
  Prøvd i `feriebemanning.test.ts` (fasit regnet for hånd),
  `ferietidslinje.test.ts`, `feriefane.test.tsx` og i nettleseren
  (FE11–FE12, FE11b for fanen Regler, FE4 for tidslinjen på mobil).
- **Avgrensning:** ingen feriepenger, saldo, overføring, juridisk vurdering,
  integrasjon med GAT eller krav om begrunnelse, og ingen nye fritekstfelt.
- **Oppbevaring:** vedtakene, godkjenningene, avslagene, beskjedene og
  sakene slettes etter de samme fristene som historikken
  ([personal-oppbevaring.md](personal-oppbevaring.md)).
- **Databasen:** [personal-database.md](personal-database.md),
  «Ferieplanleggingen». Prøvd i `ferie.db.test.ts` og
  `tilgangsmatrise.test.ts`.

### 6.7 Vaktforespørsler: «Gi bort vakten» og «Bytt vakt»

Bestilt av Peder 21.12.2026 ([#1242](https://github.com/peohol/nanomol/issues/1242),
varslene i Dev [#1243](https://github.com/peohol/nanomol/issues/1243), B25 i
§8.12). Skjermet av funksjonen `personal-vaktforesporsler`: på `utprøving` i
Sandkasse, `på` i OUS Klinisk farmakologi fra 22.12.2026 (Peders ja etter
prøving, personal-pilot.md §1.13), av i alle andre fagmiljøer (§3.4). Reglene er
felles kode i `_delt/personal/vaktforesporsler.ts` og prøvd mot fasiter regnet
for hånd i `vaktforesporsler.test.ts`. Et bytte med en kollega som har fri,
varsles når kollegaen er tilbake (Peder 22.12.2026,
[#1258](https://github.com/peohol/nanomol/issues/1258), B26; «Bytte med en som
har fri» under).

**Hva det er.** En medarbeider kan be om at en egen, fremtidig, publisert
ordinær vakt (Vakt 1, Vakt 2 og andre statuser som fordeles som vakt; ikke
Referent og andre lettere oppgaver, §6.4) gis bort eller byttes. Begge er
forespørsler: planen endres ikke før en annen medarbeider uttrykkelig har
godtatt, og da gjennomføres endringen automatisk, uten godkjenning fra
vaktplanansvarlig. Den som spør, har ansvaret for vakten til endringen er
gjennomført. Medarbeideren kan fortsatt ikke endre publiserte vakter selv
(K-TIL-6); forespørslene er den eneste, avgrensede veien. Vaktplanansvarlige og
lokale administratorer endrer planen som før.

**Prinsippet.** Den som bytter, velger selv hvem hen vil bytte en likeverdig
vakt med. Den som gir bort, velger ikke hvem som får spørsmålet: det avgjør
Nanomol etter de samme reglene som vaktfordelingen.

**Hovedregel for automatiske forespørsler.** Automatiserte forespørsler som
krever aktiv medvirkning fra en medarbeider, skal som hovedregel respektere
medarbeiderens registrerte arbeidsfrie perioder. (Gjelder ikke de ordinære
påminnelsene, tildelte oppgaver eller varsler om endringer i planen.)

#### Tiden

- **Vaktens start** er kl. 08:00 på vaktdagen i fagmiljøets tidssone: vaktene er
  dagbaserte og har ikke eget klokkeslett. **Arbeidstiden** er 08:00–16:00 på
  arbeidsdager etter fagmiljøets arbeidskalender og de norske helligdagene. Begge
  er faste, uten innstilling.
- **Svartiden per mottaker** følger tiden fra forespørselen sendes til vakten
  starter: over 14 døgn 72 timer; over 7 til og med 14 døgn 48 timer; over 3
  til og med 7 døgn 24 timer; fra og med 24 timer til og med 3 døgn 6
  arbeidstimer; under 24 timer ingen (kontakt vaktplanansvarlig).
- **Klokken står stille** i helger, på helligdager og andre fridager i
  arbeidskalenderen. 72, 48 og 24 timer telles som hele timer på arbeidsdager
  (veggklokketid, så sommertiden ikke gir en time for mye eller for lite); 6
  timer telles bare i arbeidstiden. En forespørsel sendt når klokken står (en
  lørdag, eller om kvelden før en fridag) regnes fra arbeidstidens start den
  neste arbeidsdagen. Eksempler: fredag kl. 12 med 72 timer utløper onsdag
  kl. 12; mandag kl. 13 med 6 arbeidstimer utløper tirsdag kl. 11.
- **Sluttfristen** er den absolutte fristen for hele prosessen: 24 timer før
  vakten starter, men aldri senere enn at det er minst fire arbeidstimer igjen
  til vakten, så den som spør, får beskjed i arbeidstiden og kan kontakte
  vaktplanansvarlig. En vakt mandag har derfor sluttfrist fredag kl. 12, og en
  vakt dagen etter påske har den onsdag før påske kl. 12.
- **Fristen for en ny mottaker** regnes på nytt hver gang, fra da hen spørres.
  Går den forbi sluttfristen, blir sluttfristen fristen, men bare når minst
  halvparten av den ordinære svartiden er igjen (på den samme klokken).
  Ellers er det for sent, og ingen flere spørres. Dette gjelder gi bort; et
  bytte har sin egen minstegrense («Bytte med en som har fri»). En frist som
  er satt, kortes aldri ned.
- Fristene vises alltid med ukedag, dato og klokkeslett.

#### Skjerming av medarbeidere som har fri

- **Statusene som skjermer** har valget «Skjerm fra vaktforespørsler»
  (`shieldsFromRequests`) i oppsettet. Standard: Ferie, Avspasering og Borte
  (som også dekker permisjon og sykefravær uten egne statuser). Ønske om fri,
  Hjemmekontor, Forskning, Undervisning, Kurs og ordinære arbeidsdager
  skjermer ikke. Ingen nye fraværskategorier og ingen årsaker. En status med
  klokkeslett skjermer bare det tidsrommet; med flere statuser samme dag
  skjermer én som skjermer.
- **En reell mulighet til å svare** (gi bort) har den som ikke er skjermet idet klokken
  begynner å gå, og som har minst halvparten av svartiden (på den samme
  klokken) utenfor skjermingen. Litt ferie mot slutten utelukker derfor ikke,
  mens den som skulle måtte svare i ferien, ikke spørres.
- **Gi bort:** den som ikke kan ha vakten den dagen (ferie samme dag osv.),
  er ikke aktuell så lenge det står. Den som kan ha vakten, men har fri nå
  eller i det meste av svartiden, hoppes over midlertidig og spørres ikke;
  Nanomol går rett videre til den neste. Den som hoppes over, regnes ikke som
  spurt, får ingenting registrert, ingen lavere prioritet og ingen varsler, og
  kan spørres senere om forespørselen fortsatt står når hen er tilbake. Er
  alle aktuelle skjermet, venter forespørselen og prøves igjen ved
  arbeidstidens start og når kalenderen endres, til det ikke lenger er tid
  (da slutter den som «ingen kunne»).
- **Bytte:** kollegaen kan foreslås selv om hen er skjermet, og varsles når
  hen er tilbake («Bytte med en som har fri»).
- **Fri registrert etter at forespørselen er sendt:** ved gi bort avsluttes
  mottakerens del når hen ikke lenger har halvparten av svartiden utenfor
  skjermingen, uten at det regnes som et avslag, og den neste spørres
  automatisk. Et bytte som er varslet, står så lenge kollegaen har hatt eller
  har igjen minst fire tilgjengelige arbeidstimer; ellers forlenges fristen til
  hen får det, og bare når det ikke er tid før sluttfristen, avsluttes byttet,
  og den som spurte, får beskjed uten grunn.

#### Gi bort vakten

- «Gi bort vakten» i statusboblen åpner en bekreftelse uten felt for grunn:
  «Gi bort Vakt 1 torsdag 14. januar? Nanomol spør aktuelle medarbeidere etter
  tur om noen kan overta vakten. Du har fortsatt ansvar for vakten til noen
  har overtatt den.» med Avbryt og Send forespørsel. Er ingen aktuelle, eller
  er det for kort tid, sies det med én gang, og ingenting sendes.
- **De aktuelle** oppfyller de samme harde kravene som en ny vakt i den
  automatiske fordelingen (`allocationBlockers`): riktig fagmiljø og aktiv,
  kvalifisert, arbeidsdag, vaktandel over 0 %, ingen status den dagen som ikke
  godtar vakten (med flere statuser per dag og svaret på «Kan du ha vakt
  denne dagen?», §6.3, §6.5), ingen annen vakt og intet vaktfritak den dagen
  (§6.2, B24). De må også kunne svare (en konto med aktivt medlemskap; i et
  testmiljø også de syntetiske). Ingen statuser forsvinner: overtakelsen
  legger vakten ved siden av det som står, og avvises ellers.
- **Rangeringen** bruker fordelingens egne ledd og vekter (§6.1,
  `personCost`): hvor mye den samlede fordelingen endres når vakten flyttes til
  medarbeideren, med resten av den publiserte planen som den er. Det gir den
  historiske belastningen mot forventet (høy vekt), avstanden mellom vaktene
  (høy), belastningen i perioden (moderat) og variasjonen i ukedager (lav).
  Ingen egen modell.
- **Nylig mottatte forespørsler** gir en moderat, midlertidig vekt: hver
  forespørsel om overtakelse medarbeideren har fått de siste 30 dagene
  (også de som venter på svar nå), teller som en halv vakt i den historiske
  utjevningen, jevnt avtagende til null over 30 dager
  (`historyFairness × Σ (1 − alder/30 døgn)`). Uansett svaret: avslag, ja og
  ikke svart teller likt. Vekten gjelder bare hvem som spørres og i hvilken
  rekkefølge, aldri den ordinære fordelingen, og utelukker aldri noen. To
  samtidige forespørsler spres derfor på ulike medarbeidere. Ellers like
  kandidater skilles av forespørselen, så det ikke alltid blir den samme.
- **Én om gangen.** Bare én mottaker har forespørselen om gangen. Den som
  spør, får ikke vite hvem som er spurt, rekkefølgen eller hvem som har sagt
  nei. Mottakeren får ikke vite hvem som gir vakten bort, eller at hen er
  valgt fordi hen har hatt få vakter. Ingen begrunnelse ved avslag, og ingen
  andre ser noe.
- **Videre.** Avslår mottakeren, eller fristen går ut, spørres den neste etter
  en ny vurdering, uten at appen må være åpen. Ingen spørres to ganger om
  samme forespørsel, og en utløpt forespørsel kan ikke godtas. Kan ingen
  overta før sluttfristen, slutter forespørselen, og den som spurte, får
  beskjed: «Ingen kunne overta Vakt 1 torsdag 14. januar. Vakten er fortsatt
  din. Kontakt vaktplanansvarlig om du ikke kan ha den.» Den som spurte, får
  ingen beskjed for hvert avslag.

#### Bytt vakt

- **To innganger:** dra en egen vakt over en annens vakt av samme slag (åpner
  alltid en bekreftelse, aldri et bytte med én gang), eller «Bytt vakt» i
  statusboblen, som fremhever de mulige vaktene på samme måte uten at musen
  holdes nede, og gir en liste i tid over mulige vakter også utenfor
  perioden som vises. Esc avbryter. Virker på mobil og PC.
- **Lovlig bytte:** samme slag (Vakt 1 med Vakt 1, Vakt 2 med Vakt 2, ellers
  identiske ordinære vakter), begge fremtidige og publiserte, to medarbeidere,
  to datoer, og begge oppfyller de harde kravene etter byttet (vakten tas ut
  hos begge og legges på den andres dato). Feil på kollegaens side sier bare
  at byttet ikke er mulig etter vaktplanens regler, aldri kvalifikasjoner
  eller fritak. **Advarsler** som ikke hindrer: vakt to arbeidsdager på rad
  etter byttet (fredag og mandag regnes som på rad), for hver av dem.
- **Fremhevingen:** vakten som flyttes, fremheves; mulige vakter står i full
  farge med en diskret markering; vakter av samme slag som ikke kan byttes,
  er dempet; alt annet er sterkt dempet; den mulige vakten under pekeren
  fremheves ekstra. Navn, datoer og rutenett står, og ingenting hopper. En
  liten klokke på en mulig vakt sier at kollegaen varsles senere, og en fylt,
  gul klokke at hen får mindre tid enn normalt (går foran); lista sier det med
  ord og forklarer klokkene. En kollega som ikke får nok tid, er dempet, og et
  valg der gir beskjeden uten grunn.
- **Bekreftelsen:** «Spørre Ingrid om å bytte vakt?» med hva den som spør
  får i stedet for hva, når kollegaen varsles og den ventede fristen hvis det
  ikke er nå, om tiden er begrenset, og advarslene. Alt i den ene dialogen. Kollegaen ser hvem som spør og hva
  byttet betyr for egen kalender, og kan avslå, godta eller bestemme senere.
- **Fristene** er de samme, regnet fra den tidligste av de to vaktene.
  Avslag eller utløpt frist avslutter byttet (ingen videresending), og den
  som spurte, får beskjed.
- **Planleggerne:** dra og slipp i kalenderen er fortsatt deres administrative
  endring. Valgboblen etter et slipp på en vakt av samme slag har i tillegg
  «Foreslå vaktbytte» når begge er publiserte vakter og den ene er deres
  egen.

#### Bytte med en som har fri

Bestilt av Peder 22.12.2026 ([#1258](https://github.com/peohol/nanomol/issues/1258),
B26). Gjelder bare «Bytt vakt». Reglene er `_delt/personal/byttevarsling.ts`,
prøvd mot fasiter regnet for hånd i `byttevarsling.test.ts`.

**Tre hendelser holdes fra hverandre:** forespørselen er tilgjengelig i
Nanomol, kollegaen varsles, og svarfristen begynner å løpe. For en kollega som
er tilgjengelig, skjer alle tre med en gang. For en som er skjermet:

| | Mens hen har fri | Når hen er tilbake |
| --- | --- | --- |
| «Min plan», bjella og egen vakt i kalenderen | Ja | Ja |
| Kan åpnes, godtas og avslås | Ja, frivillig | Ja |
| Banner, vindu av seg selv, e-post og varsel på enheten | Nei | Ja, én gang |
| Svarfristen løper | Nei | Ja, fra da hen varsles |
| Vakten til den som spurte, er bundet | Ja | Ja |
| Kollegaens vakt er bundet | Nei | Ja |

- **Å åpne er ikke å svare.** Innlogging, å lese forespørselen, å se på
  vaktene og «Bestem senere» starter ikke fristen, binder ikke vakten og
  regnes ikke som sett, så varslene og vinduet kommer som vanlig når hen er
  tilbake. Den som spurte, får ikke vite at kollegaen har vært innom.
- **Et svar gjelder med en gang.** Godtar hen, kontrolleres alt på nytt som
  ellers og byttet gjennomføres; avslår hen, er bare den forespørselen
  avsluttet. Den som spurte, får den vanlige beskjeden, og ingen varsler
  kommer senere.

**Når kollegaen varsles, og fristen** (`byttevarsling`):

1. Er kollegaen tilgjengelig nå, varsles hen nå. Ellers ved den første
   arbeidstiden hen er tilgjengelig: kl. 08 en arbeidsdag, eller når fraværet
   slutter samme dag. Et varsel som venter, sendes bare i arbeidstiden.
2. Fristen er den ordinære (tabellen under «Tiden»), regnet fra da, og aldri
   etter sluttfristen.
3. Gir det under fire tilgjengelige arbeidstimer, fordi en ny fri begynner
   snart, venter varselet til den neste tiden kollegaen er tilgjengelig, når
   det gir nok.
4. Finnes ingen slik tid, varsles hen ved den første, og fristen forlenges til
   hen har hatt fire timer, senest sluttfristen. Er det heller ikke nok, kan
   byttet ikke foreslås: «Ingrid vil ikke ha tilstrekkelig tid til å besvare
   forespørselen før vakten.»

- **Tilgjengelige arbeidstimer** er tiden kl. 08–16 på arbeidsdager der
  kollegaen ikke er skjermet. De fire kan være fordelt på flere dager.
- **Begrenset tid** vises når sluttfristen kutter den ordinære fristen, når
  fristen er forlenget, eller når kollegaen er tilgjengelig i under halvparten
  av arbeidstimene i fristen. Den som spør, velger selv om hen vil spørre.
- **Klokken går hvert femte minutt.** Et varsel som kommer noen minutter etter
  det planlagte tidspunktet (høyst 15), regnes som sendt til tiden når de fire
  timene telles, så et varsel kl. 08.02 med frist kl. 12 ikke faller bort.
  Fristen ellers regnes fra da varselet faktisk sendes.

**Bundne vakter og konkurrerende forespørsler:**

- Til kollegaen er varslet, er bare vakten til den som spurte, bundet.
  Kollegaen kan gi bort og bytte sin egen vakt som vanlig, og andre kan
  foreslå bytte med den. Ingen andre får vite om forespørselen.
- **Flere om den samme vakten:** kollegaen ser alle mens hen har fri, samlet i
  «Min plan», og velger fritt hvilken hen vil godta. Da faller de andre bort.
- **Når kollegaen varsles,** bindes vakten i samme transaksjon. Er det flere,
  varsles bare den eldste som er gyldig og klar, og de andre faller bort. Det
  er ingen venteliste: de kommer ikke tilbake om den første avslås, løper ut
  eller trekkes.
- **Bortfall** skjer med en gang kollegaens vakt blir gitt bort, byttet,
  bundet av en annen forespørsel eller endret. Den som spurte, får beskjed
  («Vakten du ønsket å bytte med, er ikke lenger tilgjengelig. Din egen vakt er
  uendret.»), aldri hvem eller hvorfor. Kollegaen får ingen beskjed, og det
  regnes ikke som et avslag. En forespørsel som har falt bort, gjenopprettes
  aldri.
- Vaktplanansvarlige endrer begge vaktene som før.

**Når kalenderen endres mens forespørselen venter,** vurderes den på nytt med
en gang, og dessuten ved hver arbeidsdags start: kommer kollegaen tidligere
tilbake, varsles hen tidligere; varer fraværet lenger, flyttes tidspunktet; er
det ikke lenger fire timer før sluttfristen, avsluttes den («Ingrid vil ikke
ha tilstrekkelig tid til å svare før vakten»). Den som spurte, ser de nye
tidspunktene i «Min plan», men får ikke varsel om hver justering.

**Hos den som spurte** står «Venter på varsling» med når kollegaen varsles, den
ventede fristen og at tidspunktene kan endre seg, og etterpå «Venter på svar».
Forespørselen kan trekkes hele tiden; trekkes den før kollegaen er varslet,
forsvinner den fra «Min plan» og bjella uten noen beskjed.

#### Varsling, vinduet og banneret

- **Hendelsene:** ny forespørsel om å overta (mottakeren), ny forespørsel om
  bytte (kollegaen), gjennomført overtakelse eller bytte (begge), bytte avslått
  eller utløpt (den som spurte), ingen kunne overta (den som spurte), og en
  forespørsel avsluttet fordi den ikke lenger er gyldig (den som spurte). Hver
  gir varsel i appen (bjella), e-post og varsel på alle aktive enheter.
- **Obligatorisk:** kategorien «Vaktforespørsler» kan ikke slås av i de
  vanlige innstillingene, men følger enhetens tillatelse og bryteren «Varsler
  på denne enheten», utlogging, sperring og avsluttet medlemskap.
- **Lite innhold:** e-posten og låseskjermen sier bare at det er en
  vaktforespørsel og fristen, aldri navn, fravær eller grunner. Lenken i
  e-posten åpner forespørselen etter innloggingen, på mobil og PC, i riktig
  fagmiljø; er den besvart, utløpt, trukket eller ugyldig, sies det klart. En
  lenke godtar eller avslår aldri noe selv.
- **Pålitelig:** e-postene ligger i en kø med en nøkkel per hendelse og
  mottaker, så et nytt forsøk aldri gir to; det som ikke lenger gjelder,
  sendes ikke; en feil i varslingen endrer aldri planen.
- **Vinduet** vises automatisk én gang per forespørsel, på tvers av enhetene,
  første gang mottakeren kommer inn i appen etter at hen er varslet: vakten, datoen, egen kalender den
  dagen og nærmeste vakter, ved bytte kollegaen og begge vaktene, fristen, og
  Avslå, Overta vakten (Godta bytte), Bestem senere og Se i kalenderen. Esc,
  lukk og «Bestem senere» avslår aldri, og å åpne er ikke å svare. Flere
  forespørsler står i samme vindu, og svaret på én rører ikke de andre. Er
  appen alt åpen, kommer en diskret beskjed, og vinduet ved neste naturlige
  besøk.
- **Banneret** står på forsiden over modulene, uansett tilpasningen, så lenge
  det finnes en aktiv forespørsel å svare på: antallet, den nærmeste fristen
  først, en rolig informasjonsfarge (ikke rødt), sterkere markering når
  fristen nærmer seg, og Avslå, Godta og Se i kalenderen, så den nærmeste kan
  besvares rett der (Peder 22.12.2026). Kan ikke skjules
  for godt. Forespørslene vises ikke i «Ukens aktiviteter».
- **Kalenderen og Min plan:** egen vakt med en aktiv forespørsel har et
  diskret merke; boblen viser status og «Trekk forespørselen» («Søker etter
  noen som kan overta vakten. Du har fortsatt ansvar for vakten.» / **Venter på svar** eller **Venter
  på varsling** (#1258), «Hvis Ingrid godtar, får du Vakt 1 tirsdag 19. januar i
  stedet for torsdag 14. januar.» og når). Andre ser
  ingenting. «Min plan» har innkommende øverst (også utenfor perioden) og
  utgående diskret, med svar og tilbaketrekking derfra.

#### Rettferdighet, sikkerhet og personvern

- **Fordelingen** bruker de faktiske vaktene etter overtakelser og bytter: den
  som gir bort to vakter, har to færre i historikken, og den som tar dem, to
  flere. Ingen egen saldo. Avslag og ubesvarte forespørsler påvirker aldri
  forventet antall, fordelingen eller belastningen.
- **Én aktiv forespørsel per vakt**, som utgangspunkt eller motpart; et bytte
  binder kollegaens vakt først når hen er varslet (#1258). Den som
  spør, kan trekke den når som helst; bare den som har forespørselen nå, kan
  svare; en avsluttet forespørsel kan ikke behandles på nytt. Alt kontrolleres
  på serveren på nytt idet den godtas, mot kalenderen slik den er da.
- **Gjennomføringen** er atomisk: et bytte flytter begge eller ingen, og en
  overtakelse lar aldri vakten stå uten noen. Låsen på vakten følger med;
  merknaden og klokkeslettet gjør ikke (personlig informasjon følger ikke
  vakten). Endringen føres i historikken med opphavet «vaktforespørsel», og
  gir ikke det vanlige endringsvarselet i tillegg (B10). Ingen ensidig angring.
- **Endringer underveis:** endrer en planlegger en av vaktene, avsluttes
  forespørselen. Blir mottakeren uaktuell (ny status, fri, sluttet), går
  forespørselen videre (gi bort) eller avsluttes (bytte); får kollegaen i et
  bytte bare fri, gjelder «Fri registrert etter at forespørselen er sendt».
- **Personvern:** ingen begrunnelser. Hvem som er spurt, lagres bare så lenge
  forespørselen er aktiv; etterpå står bare tidspunktet for hver mottatt
  forespørsel om overtakelse, uten utfall og uten hvilken vakt, i 30 dager
  for rangeringen. Ingen oversikt over hvem som avslår, ikke svarer eller
  hjelper. Gjennomførte endringer spores i historikken som andre endringer.
- **Utenfor:** velge mottaker ved gi bort, avtalte direkte overtakelser, et
  åpent marked, parallelle forespørsler, bytte mellom ulike vakttyper,
  Referent og lettere oppgaver, poeng eller saldo, begrunnelser, rangering
  etter svarandel, en ny hovedfane og en godkjenningskø for planleggerne.

#### Prøving og aktivering

- **Sandkasse** har funksjonen på (`utprøving`) med de syntetiske
  medarbeiderne. Den som er systemarkitekt og medlem, velger «Vis som» en
  medarbeider for å sende og en annen for å svare; varslene i bjella og på
  enheten går da til kontoen som viser medarbeideren når forespørselen
  kommer. Et nytt valg i «Vis som» er en inngang: vinduet kommer av seg selv
  for den nye medarbeiderens usette forespørsler. I bjella står det hvem
  varselet gjelder («til Henrik Dahl»), så et varsel til mottakeren ikke
  forveksles med det den som spurte, får. E-post sendes bare når
  `RESEND_API_KEY` står i Vercel.
- **Prøvehjelpen:** i et testmiljø har systemarkitekter «Hopp til
  svarfristen» og «Hopp til sluttfristen» under hver forespørsel i «Min
  plan». Fristen settes til nå, og klokken går med en gang, så
  videresendingen, utløpet og beskjedene kan prøves uten å vente i dager.
  Et bytte med en som har fri, har «Hopp til varslingen» i stedet for
  svarfristen: kollegaen regnes som tilbake nå, og fristen begynner å løpe.
  Under en forespørsel en har sendt, står også hvem som har den nå («Spurt
  nå: …», Peder 22.12.2026), så den som prøver vet hvem hen skal vise som.
  Bare et testmiljø gir navnet (`testmottaker`, bare syntetiske
  medarbeidere); i virkelige fagmiljøer får den som spurte aldri vite det.
  Databasen avviser den i alle andre fagmiljøer
  (`personal_vaktforesporsel_hopp`), og ingenting av den finnes i
  produksjonens virkelige fagmiljøer.
- **Klokken** (`/api/personal-vaktforesporsler`, `GET` med `CRON_SECRET`)
  kjøres av Vercel hvert femte minutt: utløpte frister, ny vurdering og
  e-postene. Et avslag og et godtatt svar behandles med en gang.
- **OUS Klinisk farmakologi** har funksjonen `på` for alle aktive medlemmer
  (`*_personal_vaktforesporsler_aktivering.sql`). Den slås av med bryteren
  (Administrasjon → Funksjoner); gjennomførte bytter står.

## 7. Første arbeidsløp: vaktplanen

### 7.1 Utgangspunktet

Repoet `peohol/vaktplan` (privat) var referanse og prototype. Peder
besluttet 21.12.2026 å slette det (P8 i §8.11, #1217); lenkene til
`vaktplan#N` i dokumentene er historiske, og reglene, designet og kravene står
i Nanomol. Ved etableringen 24.11.2026 hadde
det tre filer: en tom `README.md` og to regneark, `Vaktfordeling.xlsx` (ett ark
med formler, som ser ut til å være fordelingsberegningen) og `vaktplan.xlsx`
(ett ark med en planoversikt uten formler).

Regnearkene må **regnes som å inneholde reelle personalopplysninger**. Innholdet
kopieres derfor aldri inn i Nanomol, GitHub eller agentkonteksten (§3.1). Til
kartleggingen holder det å lese strukturen: arkoppsettet, formlene med
tekstkonstanter og cellereferanser til navn maskert, og tallmønstrene uten
navn. Det Personal trenger ut over det, beskrives med syntetiske eksempler, og
reglene bak avklares med Peder i prosjekttråden.

### 7.2 Produktpremisser som er besluttet

- **Motsatte stillingsvekter for vakt 1 og vakt 2.**
- Fordelingen tar hensyn til ~~**prosent tilstedeværelse** og~~
  **avstand mellom vakter**. Prosent tilstedeværelse er erstattet 26.11.2026 av
  vaktandel og vaktfritak (§6.2).
- **Overleger skal ha færre vakt 1**, men ikke nødvendigvis færre vakter totalt.
- Excel-arket er **ikke et krav om eksakt algoritme**; det viser hensikten.
- Kalender med **dag, uke og måned**, **enkle statuser**, **manuelle
  justeringer** og en planlagt **visning på dashboardet**.

Besluttet av Peder 25.11.2026, i prototypen i `peohol/vaktplan` (PR #5):

- **Ingen arbeidsmønster eller stillingsandel.** Mønstrene varierer, og noen
  i redusert stilling er til stede hver dag og kan ha vakt hver ukedag. Alle
  aktive medarbeidere regnes som til stede på fagmiljøets arbeidsdager
  (i piloten hverdager som ikke er helligdager, B17); fravær, også ved
  deltid, registreres i kalenderen.
  ~~Prosent tilstedeværelse i fordelingen regnes derfor ut fra kalenderen,
  ikke fra en stillingsandel.~~ Erstattet 26.11.2026: redusert
  vaktbelastning uttrykkes med vaktandel, og kalenderen avgjør bare
  plasseringen (§6.2).
- **Forskning, undervisning og ønske om fri regnes ikke som til stede** i
  planleggingen (de gjør medarbeideren opptatt; ~~men gir ikke vaktfritak~~,
  erstattet 21.12.2026: de gir vaktfritak, B24, §6.2). I visningen står forskning og undervisning under «Jobber et annet
  sted» og ønske om fri under «Fraværende» (B17).
- ~~Hjemmekontor, forskning, undervisning, annen oppgave og ønske om fri
  utelukker vakt 1 og vakt 2 samme dag.~~ Erstattet 26.11.2026 av regelen om
  én status per dag nedenfor, som gjør egne eksklusjonsregler unødvendige.

Besluttet av Peder 26.11.2026, i prototypen i `peohol/vaktplan`
([vaktplan#12](https://github.com/peohol/vaktplan/issues/12),
[#590](https://github.com/peohol/nanomol/issues/590)):

- **Én status per medarbeider per dag** (uten kombinasjoner i
  statuskatalogen; se §6.5 for fagmiljøer som har dem). Statusene utelukker
  hverandre, uansett klokkeslett. Det finnes derfor ingen kombinasjons- eller
  eksklusjonsregler. **Ingen status betyr til stede** på ordinære
  arbeidsdager. Datamodellen håndhever regelen (høyst én status per
  medarbeider og dato, høyst én medarbeider per dato for statuser som er
  «én per dag», og høyst det konfigurerte antallet medarbeidere per annen
  bemanningsoppgave og dato).
- **Én medarbeider per vakt og én referent** (Peder 27.11.2026). I
  pilotoppsettet er Vakt 1, Vakt 2 og Referent «én per dag», uansett om
  statusen settes manuelt, ved flytting eller bytte eller ved automatisk
  fordeling. ~~Referent er fortsatt en manuell oppgave og fordeles ikke.~~
  Erstattet 17.12.2026: Referent fordeles automatisk som en lettere oppgave
  (§6.4). Å gi
  en av dem til en annen samme dag er en uttrykkelig overtakelse, aldri to
  og aldri lydløst; kolleger kan aldri overta andres status. I andre
  fagmiljøer kan en oppgave ha flere plasser (K-KON-2), og da håndheves det
  konfigurerte antallet: en tredje avvises når behovet er to. Senkes behovet
  etter at plassene er fylt, blir de som står, vist som overskudd, men
  antallet kan ikke økes.
- **Standardoppsettet har tre visningsgrupper** (revidert 27.11.2026),
  hver status med et ikon fra ett felles ikonbibliotek (ingen emojier):
  - *Til stede:* Vakt 1, Vakt 2, Referent og Opplæring; også ingen status.
    Møte kom til 10.12.2026 (§6.3).
  - *Jobber et annet sted:* Hjemmekontor, Forskning og Undervisning.
  - *Fraværende:* Borte, Ferie (solikon), Avspasering og Ønske om fri.
  Gruppetilhørighet, fysisk tilstedeværelse og fremhevede oppgaver er
  konfigurasjon per fagmiljø, uavhengig av vaktfritak (§6.2).

  Statusene skal senere kunne konfigureres per fagmiljø, men det bygges
  ikke noe administrasjonsgrensesnitt for dem nå. Borte registreres uten
  grunn.
- **Samme redigeringsboble i alle visninger.** I dag-, uke- og
  månedsvisningen åpner et klikk på en status eller et navn boblen direkte
  for den medarbeideren og datoen, uten omvei om dagsvisningen. I månedsvisningen har hver medarbeider eget ikon og navn i ett kort;
  klikk på dato/uke navigerer, og plussknappen åpner statusvelgeren
  direkte (vaktplanansvarlige velger først medarbeider). En kollega får
  aldri redigering av en annens status å forsøke, bare en leseboble for en
  registrering (P7c).
  Forsiden er alltid en leseflate, jf. personal-design.md.
- **Endringer lagres med en gang og kan angres.** En status settes ved å
  velge den og fjernes med slett, ved et nytt klikk på den valgte statusen
  eller ved dobbeltklikk på statusen direkte i kalenderen.
- **Statuser som krever tilstedeværelse gjelder arbeidsdager** etter
  fagmiljøets arbeids- og bemanningskalender, også helg/helligdag der
  dette er konfigurert. Visningsfilteret påvirker aldri reglene. Vakt
  krever kvalifikasjon for akkurat den vakttypen.
- **En gjentakelse hopper over fridagene** (A-REV-12, Peders vedtak
  20.12.2026, #1159). En gjentakende status eller felles aktivitet står ikke
  på helligdager, og ikke i helgen eller på andre dager fagmiljøet ikke
  arbeider, når gjentakelsen ikke selv er lagt til den ukedagen
  («Hjemmekontor hver fredag» står ikke 1. juledag, «hver uke på lørdag»
  står på lørdager). «Hver dag» gjelder alle dager, som en periode. Med
  krysset «Også på fridager» i «Gjenta» går gjentakelsen på fridagene
  også. Dagene som hoppes over, teller med i «N ganger» og flyttes ikke.
  Registreringer som sto på en fridag fra før, står til gjentakelsen endres.
  Regelen og hvor den håndheves:
  [personal-aktiviteter.md](personal-aktiviteter.md) §9.2.
- **Merknad er valgfritt på alle statuser** og skal bare inneholde
  ikke-sensitive planleggingsopplysninger (§3.2). Merknaden og klokkeslettet
  beholdes når statusen byttes.
- **Merknad og klokkeslett vises ved statusen.** En merknad er statusens
  tittel i dag, uke og på forsiden, og klokkeslettet står i merket
  (#1051, [personal-design.md](personal-design.md) §2). Det som ikke får
  plass (uka, tidslinjen og måneden, der måneden har et merknadsikon), står
  i en informasjonsboble, som også kan nås med tastatur og berøring.
- **Klokkeslett er bare tilleggsinformasjon.** Standard er «hele dagen». Et
  tidsrom kan oppgis, men påvirker verken tilstedeværelse eller
  vaktfordeling. Et ugyldig tidsrom kan ikke lagres.
- **Overtakelse av vakt.** Velger man en vakt som en annen har samme dag,
  spørres det: «Vakt 1 er allerede tildelt [navn]. Vil du overta vakten?»
  med valgene Avbryt og Overta vakten. Statusen som blir erstattet, vises
  før bekreftelsen. Overtakelsen er én samlet endring som kan angres.
  En periode som overtar andres vakter, krever den særskilte, samlede
  bekreftelsen: «Bekreft overtakelse av …», «Behold andres vakter som
  unntak» eller Avbryt, med hvem som mister hvilke vakter og
  nettoendringen per medarbeider før lagring, og serveren krever
  bekreftelsen på nytt ([personal-aktiviteter.md](personal-aktiviteter.md)
  §14, A-PER-06 og A-PER-07 der).
- **Perioder.** Alle statuser kan registreres som en endelig periode med
  Fra og Til; statuser som kan gjentas, også på ubestemt tid der statusen
  tillater det. Like statuser dag etter dag er én periode, og hver dag
  beholder sin merknad og sitt klokkeslett. Perioden lages, flyttes og
  endres i boblen og med gester i tidslinjen, med alle konsekvensene
  samlet før lagring ([personal-aktiviteter.md](personal-aktiviteter.md)
  §14).
- **Flytting.** En status flyttes direkte til en celle uten status. Har
  målet en status, velger man mellom «Bytt statusene», «Flytt og erstatt
  eksisterende status» og «Avbryt». Merknad og klokkeslett følger statusen,
  og den siste endringen kan angres. Til stede er standardstatusen (en
  arbeidsdag uten status) og dras ikke (B22, 21.12.2026). I månedsvisningen
  flyttes personen med statusen til ny dato. Ved full vakttype tilbys
  eksplisitt bytte av vaktdager eller overtakelse, med alle konsekvenser
  og atomisk validering, likt i dag, uke, måned og tidslinjen (Peder
  27.11.2026). Ingen flytting overtar en tredjepersons vakt
  lydløst. Se [personal-design.md](personal-design.md) §4.
- **Tilstedeværelse og tilgjengelighet er atskilt i vaktfordelingen:**
  - *Til stede* er den som er uten status eller har en status som regnes som fysisk til stede.
  - *Ledig for en ny vakt* er bare den som er uten status og oppfyller
    kravene til vakten. Unntak fra 10.12.2026: Møte med svaret Ja eller
    Bare vakt 2 (§6.3).

  Ønske om fri regnes som fravær, men vises annerledes enn registrert ferie eller annet fravær.
  Motsatte stillingsvekter og avstand mellom vaktene gjelder uendret.
  Tilstedeværelse påvirker ikke lenger forventet antall vakter (§6.2).
- **Eldre data migreres uten stille tap.** Hadde en medarbeider flere
  statuser samme dag, beholdes den viktigste (fravær før vakt før andre
  oppgaver). En eksisterende merknad beholdes uavkortet. De andre statusene
  kan oppsummeres i merknaden innenfor lengdegrensen, og alle oppføringer
  som tas ut, bevares uendret. Brukeren får beskjed om hva som er endret.
  Dette er praksisen i prototypen med syntetiske data. Det er ikke en
  godkjenning av migrering av reelle personalopplysninger, som krever egen
  beslutning etter §3.4.

Syntetisk eksempel (fasit): Jonas Vik har Vakt 1 tirsdag og Maja Holte har
Vakt 2. Planleggeren velger Vakt 1 for Maja og bekrefter overtakelsen. Da
har Maja Vakt 1, Jonas har ingen status (til stede og ledig), og Vakt 2 er
udekket. Velger planleggeren i stedet Borte for Jonas, erstatter Borte
vakten. Jonas regnes som borte, og Vakt 1 er udekket.

### 7.3 Oppgaven

Personal gjennomgikk `peohol/vaktplan`, kartla beslutningene og logikken
([kartleggingen 26.11.2026, historisk](https://github.com/peohol/nanomol/blob/b084910763c073a6a93ef35acf522aaac8a59299/docs/personal-prototypekartlegging.md))
og laget den trinnvise integrasjonsplanen i §8
([#561](https://github.com/peohol/nanomol/issues/561)). Kartleggingen av
regnearkene er erstattet av vedtakene i §6 og §7.2 og av akseptmatrisen
([personal-akseptmatrise.md](personal-akseptmatrise.md)); regnearkene er
fjernet fra prototypen og rekonstrueres ikke (§8.2).
Ingen vaktplankode eller produksjonsmigrasjoner ble laget før planen var
vedtatt.

### 7.4 Medarbeiderinnstillingene i kalenderen

Besluttet av Peder 25.11.2026 som retning og **revidert 26.11.2026**: feltene
redigeres i kalenderens eget grensesnitt (Medarbeidere), **ikke** i
fagmiljøets brukeroversikt eller administratorenes brukermeny. Den
opprinnelige planen om et utvidelsespunkt i brukeroversikten utgår
([#572](https://github.com/peohol/nanomol/issues/572), avgrenset på nytt).
Databasedelen er bygd i P2c ([#620](https://github.com/peohol/nanomol/issues/620));
hvordan står i [personal-database.md](personal-database.md) («1:1 med
medlemmene», «Innstillingene» og «Vis som»), og brukerflaten i fanen
Medarbeidere og «Vis som» i kalenderhodet (§8.8).

**Én app, ikke en tilleggsfunksjon** (vedtatt av Peder 26.11.2026). Det er
et **1:1-forhold** mellom medlemmene av fagmiljøet og medarbeiderne i
kalenderen, og mellom stillingene i appen («Stillinger»,
[stillinger.md](stillinger.md)) og stillingskategoriene i kalenderen.
Kalenderen henter begge automatisk; ingen brukere eller stillinger legges inn
på nytt. Navn, stilling og eksisterende tillatt profilbilde (bare for
visning, med initialer som reserve) kommer fra profilen; ingen andre
profilfelt leses (§3.2 og B1). Testmiljøet bruker bare syntetiske
avatarer. Reell bruk krever §3.4. Det kalenderen selv eier per medarbeider:

| Felt | Verdier | Merknad |
| --- | --- | --- |
| Stillingskategori | Profilens stilling, hentet automatisk | Stillingsvekten per stilling står i fagmiljøets bemanningsoppgaver (§8.6). En endring av stillingen gjelder fra dagen den gjøres, og kalenderen husker hvilken stilling som gjaldt hver dag |
| Kvalifikasjoner | Per bemanningsoppgave i fagmiljøet (for det første fagmiljøet vakt 1 og/eller vakt 2) | Oppgavene er fagmiljøets bemanningsbehov, ikke faste navn. Ingen kvalifikasjon som standard, så ingen får vakter før det er satt |
| Vaktandel | Som i §6.2 | Personals eget felt, med tilgangen i §6.2 |

Aktiv i kalenderen er den som har aktivt medlemskap i fagmiljøet; det finnes
ikke noe eget felt for det.

**Regler.**

- En endring gjelder **fra dagen den lagres** og fremover. Tidligere dager
  vurderes etter det som gjaldt da, så historikk og tidligere vaktdekning
  ikke skrives om. Hver endring lagres derfor med gyldighetsdato.
- Feltene er planleggingsdata, ikke HR-data (§2).
- Kvalifikasjoner og vaktandel redigeres av vaktplanansvarlig og lokal
  administrator (vedtatt 26.11.2026, §8.4); kolleger ser bare det
  kalenderen viser. Stillingen endres der den alltid har vært endret, i
  profilen og i «Brukere», men i et fagmiljø med kalenderen på bare av den
  som har lokal administrativ myndighet (vedtatt, §8.12, B14).
- Radsikkerhet på serversiden, med negative tester på tvers av fagmiljøer og
  roller (§3.3).

**Arbeidsdeling.** Medlemskapene og den generelle tilgangsstyringen eies av
Dev; feltene, tabellene, migrasjonene, testene og redigeringen i kalenderen
eies av Personal (§2). Fra Dev trengs hjelperen for eget medlemskap uten
systemarkitektunntak ([#572](https://github.com/peohol/nanomol/issues/572))
og en datert historikk over stillingen ([#602](https://github.com/peohol/nanomol/issues/602)).

## 8. Integrasjonsplan: personalkalenderen i Nanomol

Kravene til personalkalenderen og vaktfordelingen, med de tekniske
akseptkriteriene (`K-…`). Kapitlet begynte som planen for å bygge kalenderen
fra prototypen inn i appen ([#561](https://github.com/peohol/nanomol/issues/561)),
etter Peders bestilling 26.11.2026, ChatGPTs planforslag i
[#561](https://github.com/peohol/nanomol/issues/561#issuecomment-7201302691)
og kartleggingen av appen og prototypen. Planen er gjennomført (§8.11), og
kravene gjelder for videre endringer.

**Status for innholdet.** Det som står som **vedtatt**, er avgjort av Peder
(§§3, 6, 7.2, bestillingen 26.11.2026, merket «bestilt», eller
beslutningene i §8.12). Det som står som **forslag**, er Personals
tekniske utforming eller anbefaling. Den gjelder som arbeidsgrunnlag, men
regnes ikke som vedtatt før den er ført inn i §6 eller §8.12.

### 8.1 Mål og avgrensning

Vedtatt (bestilt):

- Et **generelt, konfigurerbart planleggingssystem** som ikke er laget for
  leger eller ett fagmiljø. Første fagmiljø er **OUS Klinisk farmakologi**.
- **Svært enkelt grensesnitt** med minst mulig tekst og ingen tekniske
  detaljer, forankret i appens design, ikke en egen app.
- **All relevant funksjonalitet fra prototypen bevares** (§8.2), og
  domenekoden, beregningsmotoren og testene gjenbrukes der det passer.
- **Medlemmene av fagmiljøet knyttes automatisk til kalenderen**, og alle
  planleggingsinnstillinger for medarbeiderne håndteres i kalenderen, ikke i
  administratorenes brukermeny (§7.4).
- **Skjermet for andre enn systemarkitektene** til kalenderen er godkjent for
  ordinær bruk, per fagmiljø (§8.3).

Utenfor (som før, §2): HR-plattform, lønn, arbeidstidskontroll, faktisk
oppmøte, eksport av kollegers fravær, flere samtidige statuser per dag og
nattevakter. Behov for nye modeller avklares når et fagmiljø trenger dem.

### 8.2 Referanse og regresjonsvern

- **Referansen** er prototypen i `peohol/vaktplan` på v0.11 (commit
  `10bc89fab8d8065140de1b41aa3721970f56b82e`, PR #17), med
  designspesifikasjonen, `docs/arkitektur.md`, `docs/testing.md` og
  PR-ene #1, #3, #5, #6, #8, #11, #13, #15 og #17.
- **Akseptmatrisen** i [personal-akseptmatrise.md](personal-akseptmatrise.md)
  er sjekklisten over funksjonaliteten og produktreglene som skal bevares,
  med stabil ID per krav (`A-…`), kilden, om det er vedtatt eller
  prototypens valg, og om koden overføres direkte, tilpasses eller
  erstattes. Hver implementerings-PR sier hvilke ID-er den dekker, og
  produktaksepten (P7) går gjennom alle.
- **Nyere vedtak går foran eldre**; matrisen følger gjeldende vedtak, ikke
  historikken.
- **Regnearkene rekonstrueres ikke.** De ble fjernet fra prototypen i
  vaktplan#8, og prinsippene de uttrykte, er vedtatt i §6 og §7.2. Punkt 1 i
  den opprinnelige oppgaven (kartlegging av regnearkene) er derfor erstattet
  av §6 og akseptmatrisen. Regnearkene, prototypens Git-historikk og gamle
  utrullinger leses ikke.
- **Det som overføres:** den rene domenekoden (`src/domain/`, særlig
  `allocation/`) og testene, med fasitene i §6.1 og §6.2. Prototypens
  lokale lagring, migreringer av demodata, demoroller og eget visuelle
  uttrykk overføres ikke; prinsippene gjør. Prototypens tall for de myke
  målene (vektene) er startverdier, ikke vedtak.

### 8.3 Skjerming under utvikling

Vedtatt (bestilt 26.11.2026). Gjelder gjennom alle trinnene, også etter at
PR-ene er slått sammen og publisert:

| ID | Krav |
| --- | --- |
| K-SKJ-1 | Til kalenderen er godkjent for ordinær bruk i et fagmiljø, er personalfunksjonene der bare tilgjengelige for **systemarkitekter som selv er aktive medlemmer** av fagmiljøet |
| K-SKJ-2 | Andre ser **ingen spor**: ingen meny, ingen modul på forsiden eller under + («Legg til panel»), ingen varselinnstilling, ingen føring i endringsloggen som røper funksjonen, og adressen gir «Siden finnes ikke», som en ukjent adresse |
| K-SKJ-3 | Begrensningen **håndheves på serversiden**: alle funksjoner svarer som om funksjonen ikke fantes, også ved direkte kall med gyldig token |
| K-SKJ-4 | Systemarkitektene kan prøve **hele** funksjonaliteten med **syntetiske medarbeidere**, også ulike roller (`Vis som`, K-SKJ-7) |
| K-SKJ-5 | Systemarkitektrollen gir **ikke i seg selv** tilgang til reelle personalopplysninger (§3.3) |
| K-SKJ-6 | **Aktiveringen** for ordinære brukere gjøres **per fagmiljø, uten kodeendring**, etter Peders uttrykkelige produktgodkjenning og avklaringen i §3.4 |
| K-SKJ-7 | **Vis som** (forslag): i et testmiljø kan en systemarkitekt se og bruke kalenderen som kollega, vaktplanansvarlig, lokal administrator eller én bestemt syntetisk medarbeider. Simuleringen kan bare redusere rettighetene, og serveren håndhever den |
| K-SKJ-8 | Koden for personalfunksjonene lastes bare for dem som har tilgang |
| K-SKJ-9 | I et testmiljø består kalenderen **bare av syntetiske medarbeidere**: ingen innlogget konto blir medarbeider der, og ingen navn eller stilling hentes fra profilene. Den innloggede handler med sin virkelige rolle i fagmiljøet, eventuelt redusert med `Vis som` |
| K-SKJ-10 | Et fagmiljø som ikke er testmiljø, kan ikke settes til `utprøving` eller `på` før §3.4 er avklart for det og Peder har sagt ja. Testmerkingen kan ikke fjernes mens det finnes syntetiske medarbeidere, og syntetiske medarbeidere, kalender og historikk overføres aldri til et virkelig fagmiljø |

**Mekanismen.** Personal bruker den felles mekanismen fra Dev:

- **Funksjonsbrytere per fagmiljø** ([#598](https://github.com/peohol/nanomol/issues/598)):
  `av` (standard), `utprøving` (bare systemarkitekter med eget medlemskap)
  og `på` (alle med eget medlemskap), endret i appen av en systemarkitekt
  med begrunnelse og logget i `tilgangslogg`. Personals funksjon heter
  `personal`. Mekanismen står i `docs/fagmiljoer.md`, «Funksjonsbrytere per
  fagmiljø». P2b fører inn `personal` i katalogen uten noen godkjenning, så
  databasen selv nekter `utprøving` og `på` i alle fagmiljøer som ikke er
  testmiljøer (K-SKJ-10). Først når §3.4 er avklart for et bestemt fagmiljø
  og Peder har sagt ja, fører en egen migrasjon fra Personal inn en rad i
  `public.funksjonsgodkjenninger` for akkurat det fagmiljøet; den gjelder
  ikke for noe annet fagmiljø, og ingen systemarkitekt kan gi den i appen.
  Kalendertabellene har ingen rettigheter for nettleseren; alle
  `public.personal_*`-funksjonene går gjennom `personal.krev_tilgang`, som
  kaller `intern.krev_funksjon('personal', fagmiljø)` og kontrollerer rollen
  ([personal-database.md](personal-database.md)).
- **Testmiljø** ([#598](https://github.com/peohol/nanomol/issues/598)):
  Sandkasse er merket som testmiljø. **Bare i et testmiljø kan det finnes
  syntetiske medarbeidere** uten konto, og bare der virker `Vis som`.
- **Syntetisk utprøving.** I et testmiljø består kalenderen bare av
  syntetiske medarbeidere. 1:1-regelen i §8.5 gjelder ordinær drift, ikke
  testmiljøet: systemarkitektene og testbrukerne i Sandkasse er vanlige
  kontoer med virkelige navn, og de blir ikke medarbeidere i kalenderen.
  Den innloggede er den som handler, med sin virkelige rolle i fagmiljøet
  (i Sandkasse lokal administrator), og kan med `Vis som` redusere rollen
  eller handle som én bestemt syntetisk medarbeider, for eksempel for å
  prøve egne statuser. Slik prøves de virkelige innloggingsrollene, mens
  alle medarbeiderne i kalenderen er syntetiske. 1:1-tilknytningen prøves
  med syntetiske kontoer i testdatabasen.
- **Bryteren og testmerkingen åpner aldri reelle opplysninger.** Et
  fagmiljø som ikke er testmiljø, kan bare stå på `av` til §3.4 er avklart
  for det og Peder har sagt ja. Testmerkingen kan ikke fjernes mens det
  finnes syntetiske medarbeidere. Ved aktivering av et virkelig fagmiljø
  overføres aldri syntetiske medarbeidere, kalender eller historikk; den
  første planen starter fra blanke ark (A-FOR-19).
- **Gangen:** Sandkasse står på `utprøving`, med syntetiske medarbeidere.
  Et virkelig fagmiljø står på `av` til Peder har godkjent produktet og §3.4
  er avklart, og aktiveres deretter i to separate trinn (B21,
  [personal-pilot.md](personal-pilot.md) §2): **trinn A**, en skjermet pilot
  på `utprøving` der bare systemarkitekter med eget aktivt medlemskap har
  kalenderen, og først etter Peders nye ja **trinn B**, `på` for alle
  medlemmene. Hvert trinn settes av en migrasjon med oppsettet, godkjenningen
  og bryteren. Ingenting går automatisk fra A til B, og begge reverseres med
  bryteren uten at noe slettes. OUS Klinisk farmakologi fikk trinn A
  3.12.2026 og trinn B 7.12.2026 ([personal-pilot.md](personal-pilot.md)
  §2.3–2.4); andre fagmiljøer står av.
- **Uten spor i endringsloggen** ([#601](https://github.com/peohol/nanomol/issues/601)):
  føringer for en personalfunksjon under utprøving får
  `"bareSystemarkitekter": true` og vises bare for systemarkitektene, uten ny
  versjon, varsel eller melding om å oppdatere for andre
  (`docs/endringslogg.md` steg 4b). Da kalenderen ble tatt i bruk (trinn B,
  7.12.2026), kom én føring for alle; de gamle står urørt, og nye føringer for
  kalenderen er vanlige. Føringene fra før feltet fantes, er nøytrale og står
  som de er.
- **Forsiden** ([#599](https://github.com/peohol/nanomol/issues/599)) og
  **varslene på enheten** ([#600](https://github.com/peohol/nanomol/issues/600))
  viser personalmodulene og -valgene bare for dem som har funksjonen.

### 8.4 Roller og tilgang

Rollene gjelder per fagmiljø og bygger på eget aktivt medlemskap. Den
felles hjelperen for eget medlemskap uten systemarkitektunntak kommer fra Dev
([#572](https://github.com/peohol/nanomol/issues/572)); lokal administrator
uten unntak finnes (`intern.administrerte_fagmiljoer`).

| Rolle | Hvem | Kan | Status |
| --- | --- | --- | --- |
| Medarbeider (kollega) | Aktivt medlem | Se kalenderen med den **publiserte** planen, Dagen i dag og egne vakter; **registrere og endre sine egne statuser** fortløpende (ikke vakter og ikke vaktfritak); ser bare «Borte» for administrativt fritak; faktiske vakttall | Vedtatt (§6.2; egne statuser og publisert plan 26.11.2026) |
| Vaktplanansvarlig | Utpekt av lokal administrator; **flere kan ha rollen samtidig** | I tillegg: tildele vakter, redigere hele kalenderen, kvalifikasjoner og vaktandel, lage vaktplankladd med automatisk fordeling, låse og publisere | Vedtatt (§6.2 og 26.11.2026) |
| Lokal administrator | Lokal administratortildeling i fagmiljøet | I tillegg: administrativt vaktfritak, utpeke og fjerne vaktplanansvarlige, regelsett, bemanningsbehov og vekter | Vedtatt (§6.2 og 26.11.2026; B3 og B3b) |
| Systemarkitekt med lokal myndighet | Systemarkitekt som også er aktivt medlem **og** lokal administrator i fagmiljøet | Som lokal administrator | Vedtatt 26.11.2026 (B2); den globale rollen gir ikke i seg selv tilgang |
| Systemarkitekt uten eget medlemskap | | Ingenting | Vedtatt (§3.3, §6.2) |

**Fritaket i forslag og kladd.** Fordelingen bruker fritaket (§6.2), så selve
planresultatet, altså hvem som får hvilken vakt i et forslag eller en kladd,
kan bli et annet med enn uten fritak. Det er tillatt, slik det er for en
ferdig plan i §6.2. Alt annet en planlegger uten fritaksmyndighet ser, skal
være likt med og uten fritak: kalenderen, historikken, statistikk,
forklaringer og årsaker, poeng og rangering av kandidater, avtrykket, hvorfor
et forslag er foreldet, konfliktmeldinger og varsler. Et forslag som blir
foreldet fordi et fritak er endret, får den samme generelle årsaken som ved
andre endringer i grunnlaget. En tilbaketrekking som avvises fordi en celle
er endret etter publiseringen, også bare fritaket, gir en planlegger uten
fritaksmyndighet den samme korte årsaken uten antall, status eller dato,
uansett hva som er endret (K-TIL-4/7); tilbaketrekkingen overskriver aldri
fritaket. Restrisikoen, at noen sammenligner forslag eller ser at et forslag
ble foreldet eller en tilbaketrekking avvist uten synlig endring og slutter
seg til fritaket, kan ikke utelukkes helt og vurderes i §3.4.

Krav:

| ID | Krav |
| --- | --- |
| K-TIL-1 | Alle opplysninger avgrenses til eget fagmiljø; valg av fagmiljø viser aldri tilgang til andre fagmiljøer |
| K-TIL-2 | Rollene håndheves i databasen (radsikkerhet og kontroll i hver kommando), aldri bare ved å skjule knapper |
| K-TIL-3 | Negative tester for hver rolle og hvert fagmiljø: annet fagmiljø, kollega uten planleggerrolle, vaktplanansvarlig som prøver å gi fritak (også seg selv), systemarkitekt uten medlemskap, avsluttet medlemskap, og bytte av fagmiljø |
| K-TIL-4 | Lesemodellen for fritak (§6.2) gjelder kalenderen, endringshistorikken, loggen og alle API-svar: samme kalender med og uten fritak gir likt svar for roller uten myndighet |
| K-TIL-5 | Vaktplanansvarlig er en egen rolle i Personal, uavhengig av redaktørrollene; flere kan ha den samtidig; utpekingen og fjerningen logges |
| K-TIL-6 | En medarbeider kan bare endre **sine egne** statuser, aldri en vakt eller et administrativt vaktfritak, og aldri andres. En status som selv gir vaktfritak etter §6.2, som Ferie, er tillatt. En status på en dag med egen publisert vakt avvises, og vakten står (B15). En periode over en slik dag kan lagres uten dagen: dialogen navngir dagen med vakten og tilbyr «Lagre uten denne dagen» (A-REV-13, #1159). Egne endringer gjelder fra i dag og fremover; tidligere dager rettes av vaktplanansvarlig (B15b). En kollega kan aldri fjerne eller endre en egen publisert vakt, heller ikke med slett, flytting, flervalg eller angre, og kan ikke overta en vakt; overtakelse er planleggernes (A-OVT). Prøvd negativt på serveren |
| K-TIL-7 | I forslag og kladd er alt utenom selve planresultatet likt med og uten fritak for roller uten myndighet: statistikk, forklaringer, poeng og rangering, avtrykk, årsak til foreldelse og konfliktmeldinger. Negative API-tester også for forslag, konfliktmeldinger og historikk |

### 8.5 Medarbeidere og medlemskap

Utdyper §7.4 (vedtatt av Peder 26.11.2026: feltene i kalenderen, og 1:1 med
medlemmene og stillingene i appen).

- **Identiteten** er medlemskapet: paret (fagmiljø, bruker) og navnet fra
  profilen. Ingen egen konto og ingen dobbeltregistrering. Et testmiljø
  har i stedet bare syntetiske medarbeidere uten konto, og ingen medlemmer
  hentes inn der (§8.3).
- **Alle aktive medlemmer er med** i kalenderen i ordinær drift, automatisk og uten noen
  handling, med navnet og stillingen fra profilen. Det finnes ingen egen
  medarbeiderliste og ingen «ikke med». Systemet gjetter ikke
  kvalifikasjoner: uten kvalifikasjon får ingen vakter.
- **Planleggingsinnstillingene** per medarbeider: kvalifikasjoner per
  bemanningsoppgave og vaktandel med perioder (§6.2). Begge med
  gyldighetsdato; endringer gjelder fra i dag (§7.4).
- **Uten stilling** i profilen vises medarbeideren i kalenderen som andre, og
  regnes med stillingsvekt 1 i fordelingen (som en kategori uten vekt i
  prototypen); planleggeren ser at stillingen mangler (vedtatt, B14).
- **Avsluttet eller sperret medlemskap** stopper tilgang, varsler og
  fremtidig planlegging fra den dagen. Historikken bevares innenfor
  oppbevaringstiden (§3.4). Slettes kontoen, avsluttes perioden samme dag,
  og det som står igjen bakover, er uten navn og konto («Tidligere
  medarbeider»), så kollegenes historikk står uendret (B9).
- **Stillingen er felles** for hele profilen, mens vekten per stilling er
  fagmiljøets oppsett. En endring gjelder fra dagen den lagres, uansett
  hvilket fagmiljø den gjøres fra, og skriver aldri om tidligere dager. En
  stilling som slettes eller erstattes i katalogen, beholdes i historikken,
  så tidligere vekter står (#602). En endring som påvirker vaktbelastningen,
  krever lokal administrativ myndighet (§8.4, B2) i hvert fagmiljø med
  kalenderen på der personen er aktivt medlem, uansett hvilket fagmiljø
  endringen gjøres fra; personen selv kan ikke endre den der (vedtatt,
  B14). Ingen utvidelse av den globale systemarkitekttilgangen.
- Planleggingsinnstillingene er skilt fra HR-data og fra kontorollene.

| ID | Krav |
| --- | --- |
| K-MED-1 | Utenfor testmiljø vises et nytt aktivt medlem i kalenderen samme dag uten noen handling, med navnet og stillingen fra profilen; medlemmene i kalenderen er nøyaktig fagmiljøets aktive medlemmer. Prøves med syntetiske kontoer i testdatabasen |
| K-MED-2 | Innstillingene redigeres bare i kalenderen, av rollene i §8.4, og aldri bakover i tid |
| K-MED-3 | Avsluttet medlemskap fjerner personen fra fremtidig planlegging og stopper tilgang og varsler samme dag, uten å skrive om historikken |
| K-MED-4 | Syntetiske medarbeidere kan bare finnes i et testmiljø, og et testmiljø har bare syntetiske medarbeidere; databasen avviser begge brudd |
| K-MED-5 | Stillingskategoriene i kalenderen er nøyaktig stillingene i appen; en ny eller endret stilling i profilen vises uten handling i kalenderen |
| K-MED-6 | Forventet vaktbelastning bruker stillingen som gjaldt hver enkelt dag, så et stillingsbytte ikke skriver om tidligere dager, også når stillingen endres fra et annet fagmiljø eller stillingen arkiveres eller erstattes i katalogen; prøvd med medlemskap i flere fagmiljøer (#602) |

### 8.6 Generell modell og konfigurasjon

Motoren er generell; fagmiljøets oppsett er **data**, versjonert med
gyldighetsdato og validert på serveren (vedtatt i prinsippet, §7.2 og
bestillingen):

| Oppsett per fagmiljø | Pilot (OUS Klinisk farmakologi) |
| --- | --- |
| Stillingskategorier | Appens stillinger (1:1, §7.4); stillingsvekt settes for LIS og overlege |
| Statuskatalog: navn, ikon, visningsgruppe, regnes som fysisk til stede, fremhevet oppgave, vaktfritak (alltid / administrativt / aldri), om den er et ønske, om medarbeideren kan sette den selv, aktiv | §7.2 og §6.2; alle statuser uten bemanningsbehov kan settes av medarbeideren selv (vedtatt, B16) |
| Bemanningsoppgaver: hvilke statuser som bemannes, antall per ukedag og helligdag, kvalifikasjonskrav, stillingsvekt per stilling, belastning; om bemanningen er fast (`fixedStaffing`) | Vakt 1 og vakt 2, én hver per ordinære ukedag, motsatte stillingsvekter (startverdi 2 : 1). Referent én hver torsdag som er ordinær arbeidsdag, fordelt som lettere oppgave (`kind: 'task'`, §6.4, fra 17.12.2026; før det manuell). Bemanningen er fast (P7c, #672): den endres i konfigurasjonen, ikke i fanen Regler; oppsettet piloten aktiveres med, får `fixedStaffing`, og Sandkasse har det fra migrasjonen `personal_fast_bemanning` |
| Fordelingsvekter, tidshorisont og grensen for utjevning | §6.1 med prototypens startverdier |
| Tidssone, arbeidsdager, helligdagskalender og standard for helgefilter | Europe/Oslo, vanlige hverdager, norske helligdager |

- **Bare oppgaver med bemanningsbehov fordeles automatisk.** Opplæring og
  lignende kan være manuelle statuser. Et bemanningsbehov fordeles som vakt
  (standard) eller som lettere oppgave (`kind: 'task'`, §6.4): en lettere
  oppgave fordeles etter vaktene, likt mellom de kvalifiserte og helt atskilt
  fra vaktbelastningen. Rollevekter gjelder bare vakter.
- **Ingen hardkodede navn** (LIS, overlege, vakt 1, vakt 2) utenfor
  pilotoppsettet.
- **Generalitet bevises med test (K-KON-2), ikke loves.** Krever et
  fremtidig fagmiljø nattevakter, samtidige oppgaver eller flere statuser
  per dag, avklares det da.
- **Det som må gjøres generelt i P2a** (kartleggingen §5): statuskategoriene
  blir data med egenskapen «regnes som til stede», visningsgruppe og
  fremhevet oppgave, uavhengig av vaktfritak og bemanningsbehov; ikoner og fargetoner hentes fra appens ikonregister og
  fargetokens; helligdagskalenderen og tidssonen blir en del av oppsettet,
  og «i dag» regnes i fagmiljøets tidssone på serveren; rollene avledes på
  serveren; stabilitetsvekten i ny plan blir en innstilling.
- **Vanlige innstillinger står i kalenderen**; avanserte (regelsett, vekter)
  under lokal administrasjon i kalenderen, skjult som standard.
- **Fast bemanning** (P7c, #672): et fagmiljø med et fast behov, som piloten,
  har `fixedStaffing` i oppsettet. Da viser fanen Regler ikke redigeringen
  av bemanningen; rollevekten og belastningen kan fortsatt endres. Flagget
  styrer bare fanen: motoren, valideringen på serveren og tilgangen er de
  samme, så et annet fagmiljø kan ha et annet behov og redigere det i fanen.
  Et fast behov endres med en migrasjon (ordinær kontroll).
- **LLM-assistert oppsett** (forslag, senere): et fagmiljø beskriver behovet
  med syntetiske eksempler, en agent foreslår et deklarativt oppsett med
  tester, og en lokal ansvarlig godkjenner en forhåndsvisning før
  aktivering. Ingen LLM i den løpende fordelingen og ingen produksjonsdata i
  eksterne agenter. Ikke med i første leveranse.

| ID | Krav |
| --- | --- |
| K-KON-1 | Pilotoppsettet gir samme resultater som prototypen for fasitene i §6.1 og §6.2 |
| K-KON-2 | Et annet syntetisk fagmiljø med andre navn, tre kategorier, andre bemanningsoppgaver, en annen bemanningskalender og mer enn én person per oppgave og dag virker uten endring i motoren |
| K-KON-3 | En endring i oppsettet gjelder fra dagen den lagres; tidligere dager vurderes etter oppsettet som gjaldt da, og konsekvensen vises før lagring |
| K-KON-4 | Et ugyldig oppsett kan ikke lagres (serveren validerer) |
| K-KON-5 | Det samme fagmiljøet virker uten endring i grensesnittet |

### 8.7 Data, server og samtidighet

Forslag til teknisk utforming, innenfor vedtakene i §3 og §6.2:

**Lagring.** Tabellene ligger i et eget skjema, `personal`, uten direkte
rettigheter for nettleseren. Nettleseren når dem bare gjennom funksjoner i
`public` med prefikset `personal_`, som kontrollerer aktivt medlemskap,
funksjonsbryteren og rollen, og som gir lesemodellen for fritak (§6.2). Hver
ny tabell og funksjon følger katalogvaktene (rekkevidde i ressurskatalogen og
kontroll av aktivt medlemskap, `docs/fagmiljoer.md`).

| Del | Innhold |
| --- | --- |
| Oppsett | Fagmiljøets versjonerte oppsett (§8.6) med gyldighetsdato |
| Medarbeidere | Paret (fagmiljø, bruker) i ordinær drift; bare syntetiske navn i et testmiljø |
| Medarbeiderinnstillinger | Kvalifikasjoner med gyldighetsdato; stillingen per dag fra profilens daterte historikk (#602) |
| Vaktandel | Som i §6.2, med databasebegrensningene der |
| Roller | Vaktplanansvarlige med fra og til, og hvem som utpekte |
| Kalenderoppføringer | Én per medarbeider og dato: status, valgfritt tidsrom, merknad, lås, administrativt vaktfritak (ja/nei), regelversjon og en versjon for samtidighetskontrollen |
| Forslag / vaktplankladd | Én aktiv, delt kladd per fagmiljø med avtrykk, periode, manuelle vaktjusteringer og eventuelle uttrykkelig tillatte endringer i publisert plan; atskilt fra operativ kalender |
| Publisering | Publisert omfang, tidspunkt, revisjoner og nødvendige før-/etter-opplysninger for sikker tilbaketrekking av siste publisering innen 24 timer (§3.4, B19) |
| Endringslogg | Minimalt revisjonsspor (hvem, når, før og etter), fritaket bare for roller med myndighet |
| Dørklokke | Én rad per fagmiljø og periode for sanntid, uten innhold |
| Påminnelsesvalg | Per bruker, fagmiljø og oppgavetype |
| Visningsvalg | Valgt visning, dato, filtre, kategorisering og sortering per bruker og fagmiljø i de eksisterende brukerinnstillingene |

**Regler på serveren.** De harde invariantene (høyst én status per
medarbeider og dato, eller bare statuser som kan kombineres i fagmiljøer
med flere statuser samme dag, §6.5; høyst én per dato for statuser som er «én per dag», og
høyst det bemannede antallet per annen oppgave og dato, jf. §7.2) står
som begrensninger i databasen. Regelmotorens kontroller (aktiv medarbeider,
aktiv status, kvalifikasjon, arbeidsdag, gyldig tidsrom, merknaden og
overtakelse) gjøres i kommandoene på serveren. Den samme regelmotoren i delt
TypeScript gir umiddelbar tilbakemelding i grensesnittet, og en test kjører
de samme fasitene mot begge, slik appen alt gjør for brukernavn og
fødselsnummer.

**Delt kode.** Domenekoden fra prototypen flyttes til
`supabase/functions/_delt/personal/` (ren TypeScript uten avhengigheter),
som appen leser gjennom `@delt/...` og serveren bruker direkte.

**Fordelingen kjøres på serveren**, fordi den leser fritaket, som
vaktplanansvarlig ikke skal se. Et forslag for et helt år tok om lag
4,5 sekunder i prototypen, mer enn CPU-tiden en Edge-funksjon får. Standard
er derfor et serverendepunkt i Vercel med den samme delte koden, som
kontrollerer innloggingen og rollen i databasen før det leser noe, og som har
en fast tidsgrense (60 sekunder). Målt i P4c: et forslag for et helt år med tolv
medarbeidere tar om lag 4,4 sekunder, en måned om lag 0,15 sekunder
(`api/personal-fordeling.js`, docs/personal-database.md, «Det automatiske
forslaget»). Forslaget lagres med avtrykket som redigerbar kladd. «Publiser forslag» validerer og godtar/
publiserer i én kommando. Endret grunnlag må vurderes på nytt.
Svaret til rollen følger lesemodellen.

**Vaktplankladden** (revidert 27.11.2026, B19). Detaljert arbeidsflyt
står i [personal-design.md](personal-design.md) §5:

- **To lag.** Operativ kalender med medarbeideres statuser og publiserte
  vakter (én status per person og dag, eller flere som kan kombineres,
  §6.5), og én aktiv, delt redigerbar kladd
  per fagmiljø. Lag forslag oppretter kladden direkte; manuelle
  vaktjusteringer i forslaget inngår i kladden. Bare planleggerne ser den.
  En kandidat er ikke en operativ tildeling. Eksisterende publisert plan
  står uendret til publisering; endringer der må tillates uttrykkelig.
- **Medarbeiderens status går foran kladden.** En egen status på dag med
  kladdevakt lagres uten å røpe kladden; kandidaten markeres i konflikt,
  teller ikke i kladddekningen, og plassen regnes som udekket.
- **Kladden kontrolleres hele tiden** mot gjeldende statuser, regler,
  medlemskap og beregningsgrunnlag. Oppdater reparerer med færrest
  mulige endringer. Endret grunnlag må vurderes på nytt, uten å røpe
  administrativt fritak.
- **Publiser forslag** er én atomisk godkjenning og publisering. Ugyldige
  kandidater og samtidighetskonflikter blokkerer; faktiske udekkede
  behov kan publiseres med tydelig advarsel og bekreftelse. Før commit
  vises ingen foreslått tildeling i operativ kalender, Dagen i dag, Mine
  vakter eller varsler. Avbryt forkaster bare kladden, aldri nye
  medarbeiderstatuser eller operativ plan.
- **Etter publisering** står en publisert vakt. En kollega kan aldri
  endre den, heller ikke ved slett, flytting, flervalg eller angre
  (B15). VPA/admin kan korrigere manuelt utenfor kladdarbeidet som
  én validert operativ endring, uten egen bekreftelsesdialog; den gjelder
  med en gang og kan angres (Peder 27.11.2026). I et aktivt forslag inngår vakter
  i forslagets tidsrom i kladden; på publiserte dager bare når forslaget
  uttrykkelig tillater endringer i publisert plan (A-PUB-05/06).
- **Trekk tilbake siste publisering** er en ny validert, atomisk
  gjenoppretting av forrige operative plan i berørt omfang innen 24
  timer, aldri av avviklede vaktdager. Avvis hvis senere relevante
  endringer eller konflikter hindrer sikker gjenoppretting; ingen
  overskriving av nye statuser eller nyere tildelinger. Varsler og
  påminnelser revideres etter B7/B10. Oppbevaring av revisjonsspor
  avgjøres etter §3.4.

**Samtidighet.**

- Hver endring er én kommando som lagres atomisk med en gang, med den
  versjonen av cellene klienten så. Har noen andre endret dem imens, avvises
  endringen med konflikt (som `forventet_revisjon` og `PT409` i
  redigeringen), og kalenderen hentes på nytt. Ingen endring overskriver en
  annen lydløst.
- **Angre og gjør om er nye, validerte endringer** mot gjeldende kalender,
  med samme rettighetskrav som endringen (fritaket, vaktandelen bakover i
  tid). De gjenoppretter aldri en gammel kalender.
- **Sanntid** med en dørklokke uten innhold, som i chatten og diskusjonene:
  den som har kalenderen åpen, henter det endrede tidsrommet på nytt. Ingen
  polling. Alle flatene i et fagmiljø (kalenderen, forsiden, aktivitetene og
  mellomlageret) deler én kanal (`abonnerKalender` i `kalender/klokke.ts`),
  som står 5 s etter at den siste har sluttet å lytte, så et sidebytte ikke
  kobler ned og opp og henter alt på nytt (#898).

**Endringshistorikk og gjenoppretting** (#957, Peder 14.12.2026). Lokale
administratorer og vaktplanansvarlige ser hva som har skjedd med en
registrering, hvem som gjorde det og når, og kan gjenopprette én bestemt
tidligere tilstand uten å rulle tilbake noe annet. Det er ingen funksjon for å
rulle tilbake hele kalenderen, en publisert vaktplan eller en vilkårlig samling
endringer; tilbaketrekkingen av en publisering og 24-timersgrensen står som
før (K-KLA-8).

- **Ingen ny loggføring.** Historikken leses av det som alt føres:
  endringsloggen (før og etter per celle, med aktør og opphav, #955),
  revisjonene av gjentakelsene og periodene, og publiseringene. Alt én handling
  skriver, har det samme tidspunktet, så handlingen finnes igjen uten en egen
  nøkkel. Det eneste nye som lagres, er én rad per gjenoppretting med
  henvisningen til tilstanden som ble valgt (docs/personal-database.md,
  «Endringshistorikken og gjenopprettingen»).
- **Den logiske registreringen er enheten:** en enkeltdag, en periode, en
  forekomst i en gjentakende status eller gjentakelsen selv, slik brukeren ser
  den (§14 i personal-aktiviteter.md). En periode som er flyttet, forkortet
  eller slått sammen, følges dit den sto. Historikken for en forekomst viser
  også endringene av gjentakelsen den hører til. Har en dag flere statuser
  (#1028), er hver av dem en registrering for seg: historikken, opphavet og
  gjenopprettingen gjelder den ene, og de andre samme dag står. Kan en av de
  andre ikke stå sammen med statusen som gjenopprettes, vises den som en
  nyere registrering, og den erstattes bare etter et uttrykkelig valg
  (`sporOmNyere`, #1107; se «Nyere registreringer overskrives ikke stille»).
- **Grupperingen** gjelder visningen, aldri lagringen. Endringer av den samme
  registreringen av den samme personen er én hendelse til det har gått to
  minutter uten nye endringer (`GRUPPERINGSTID_MS`). En annen person avslutter
  hendelsen med en gang. Hendelsen viser tilstanden før den første og etter den
  siste endringen; mellomleddene vises når den utvides. Ender den der den
  begynte, er den ikke med i den vanlige historikken («Vis også endringer som
  ble gjort om med en gang»). Vaktbytter, vaktovertakelser, publiseringer,
  tilbaketrekkinger og gjenopprettinger står alltid for seg. Automatiske
  følgeendringer (en forekomst fra en gjentakelse, en status fra en aktivitet)
  hører til handlingen de kom i, og er merket som automatiske.
- **Gjenopprettingen er en ny, vanlig endring** av den operative kalenderen,
  regnet av den samme periodeplanen og kontrollert av den samme serveren som
  alle andre periodeendringer (§14.6 i personal-aktiviteter.md): rettighetene,
  reglene, revisjonene (er kalenderen endret siden forhåndsvisningen, lagres
  ingenting, og forhåndsvisningen regnes på nytt), bemanningen, kladden og
  varslene. Den er ett steg i Angre og gjør om, alt eller ingenting, og den
  føres i historikken som en gjenoppretting med henvisning til tilstanden som
  ble valgt.
- **Omfanget.** Bare valg som endrer noe, tilbys: «bare denne dagen» eller
  «hele perioden» (med datoene); for en gjentakende status «bare denne
  forekomsten», perioden i gjentakelsen, «denne og fremtidige» eller «hele
  gjentakelsen» (fra i dag: tidligere datoer står). «Ingen registrering» kan
  også gjenopprettes. En dag eller forekomst knyttes til perioden eller
  gjentakelsen igjen når det fortsatt er mulig; ellers står konsekvensen i
  forhåndsvisningen. Dager registreringen har fått senere, forsvinner aldri
  uten at det står der.
- **Nyere registreringer overskrives ikke stille.** Dager i perioden som
  senere har fått en annen status, er fjernet for seg eller har fått et annet
  klokkeslett eller en annen merknad, vises samlet, med «Behold nyere
  registreringer som unntak i perioden» forhåndsvalgt og «Erstatt nyere
  registreringer» som det andre valget. Det gjelder også en dag som fortsatt
  er med i perioden: med «Behold» står den i den gjenopprettede perioden med
  klokkeslettet og merknaden den har nå. En dag er endret for seg når
  endringen bare gjaldt enkeltdager i perioden (ikke starten, slutten,
  statusen eller alle dagene), eller ble gjort mens dagen ikke var en del av
  den. Det avgjørende er at dagen står slik den ble satt for seg: angres en
  gjenoppretting, er dagen fortsatt en nyere endring neste gang den samme
  tilstanden velges. En tom celle er ikke nødvendigvis en urørt celle: en dag
  som er fjernet for seg, er en nyere endring, også når dagen har en annen
  status som kan stå sammen med den («Fjernet senere» gjelder registreringen
  som gjenopprettes, `hasStatusAt`). Det samme valget gjelder en enkeltdag
  (#1107): har dagen fått en annen registrering som ikke kan stå sammen med
  statusen som gjenopprettes, nevnes den, «Behold nyere registreringer» er
  forhåndsvalgt, og da er det ingenting å gjenopprette før «Erstatt» er
  valgt. Registreringen selv, og de som kan stå sammen med den
  gjenopprettede, gir ikke noe spørsmål. En enkeltdag som gjenopprettes til
  «ingen registrering», endrer bare den dagen: statuser og vakter som står
  på andre dager i perioden (unntakene), røres ikke og gir ikke noe
  spørsmål, og er perioden satt sammen av flere registreringer (en lagret
  periode og en egen dag etter helgen), skrives ikke resten på nytt. Er
  slike enkeltdager det eneste som skiller perioden fra tilstanden som
  gjenopprettes, er det dem som gjenopprettes, og forhåndsvisningen sier
  hvilke. En vakt som nå står hos en kollega, tas bare tilbake med «Bekreft
  overtakelse», som ellers (A-OVT-01).
- **Det som ikke gjenopprettes.** Administrativt vaktfritak er aldri en del av
  en tilstand; det gis og fjernes i statusboblen. En status som kom fra en
  felles aktivitet, gjenopprettes som en vanlig status, og en status dagen nå
  har fra en aktivitet, fjernes eller erstattes ikke herfra (medarbeideren
  slår den av for seg). En dag med en slik status som det som gjenopprettes,
  ikke kan stå sammen med, utelates fra gjenopprettingen uten spørsmål, også
  med «Erstatt nyere registreringer»: dagene ellers gjenopprettes, og
  forhåndsvisningen sier hvilke dager som ikke er med og hvorfor. Er de det
  eneste som skiller, er det ingenting å gjenopprette, og knappen er av.
  Databasen avviser en gjenoppretting som ville tatt ut en status fra en
  aktivitet (Peder 20.12.2026, A-REV-14, #1154; prøvd i
  `endringshistorikk.db.test.ts` og `historikkvinduer.test.tsx`). I en vanlig
  periodeendring gjelder valget som før: «Behold som unntak» lar statusen
  fra aktiviteten stå, «Erstatt» overstyrer den.
  Celler i vaktplankladden har ingen historie før de er publisert.
- **Eldre data.** Endringsloggen har ført før og etter for hver celle siden
  kalenderen kom (27.11.2026), og revisjonene av gjentakelsene siden de kom
  (4.12.2026), så alt som finnes, kan gjenopprettes sikkert. Tilstanden før
  den eldste endringen som er oppbevart, vises som den sto, men hvem som la den
  inn og hva den hørte til, er da ikke kjent: den kan bare gjenopprettes dag
  for dag, og historikken sier det. Ingenting konstrueres.
- **Tilgang og personvern.** Historikken og gjenopprettingen følger
  `editCalendar` i fagmiljøet. Medarbeideren ser fortsatt hvem som la inn egne
  statuser (#955), men ikke historikken. Fritaket og endringer som bare gjelder
  fritaket, er skjermet som ellers (K-TIL-4), også i filtrene, antallene,
  konfliktene og forhåndsvisningen. Radene følger loggenes oppbevaringstid på
  12 måneder (docs/personal-oppbevaring.md), og kontoen nulles når den slettes.
- **Felles aktiviteter** har sin egen historikk og gjenoppretting, etter de
  samme prinsippene og med rettighetene aktivitetene har (eierne og lokale
  administratorer, ikke vaktplanansvarlige som sådan): tidligere versjoner,
  enkeltforekomster og slettede aktiviteter, fra «Administrer» i fanen
  Aktiviteter og fra aktivitetsvinduet. Endringene av aktivitetene står også
  i den samlede endringshistorikken, i den samme lista som statusene og med
  de samme filtrene: alle for den lokale administratoren, og for en
  vaktplanansvarlig bare aktivitetene hen selv eier. En rad åpner historikken
  for aktiviteten, der tidligere versjoner gjenopprettes (§15 i
  personal-aktiviteter.md, A-AKT-HI-01–10).

**Ytelse.** Kalenderen henter bare tidsrommet som vises (dag, uke, måned, eller
vinduet i tidslinjen med noen måneder på hver side), med indeks på fagmiljø og
dato. Ingen henting av hele historikken sammen med kalenderen:
endringshistorikken hentes først når et historikkvindu åpnes, gjennom egne
indekser. Månedsgruppene hentes samtidig, ikke etter hverandre.

**Mellomlageret** (#898, `kalender/mellomlager.ts`). Det som alt er hentet
(grunnlaget, månedene, forløpene og aktivitetene), vises med en gang når en
flate vises igjen, og bare det som kan være endret, hentes i bakgrunnen, uten
venteindikator (docs/venteindikator.md):

- **Bare i minnet**, aldri i `localStorage`, IndexedDB eller annet varig
  lager, og for én innlogget bruker i ett fagmiljø og én visning (rollen og
  medarbeideren, også den simulerte i «Vis som»). Et bytte av bruker
  (øktskiftet), fagmiljø, rolle eller medarbeider tømmer det som gjaldt det
  forrige før noe nytt legges inn, og et svar for en visning som er byttet
  bort, legges ikke inn. Står det ubrukt i 15 minutter, tømmes det.
- **Ferskt** er det som er hentet mens dørklokken var tilkoblet og uten
  ringing siden for det det gjelder (måneden, grunnlaget, gjentakelsene eller
  aktivitetene). Grunnlaget hentes likevel alltid på nytt i bakgrunnen, siden
  en ny rolle (lokal administrator, «Vis som») ikke ringer; har grunnlaget
  ringt, vises det ikke fra lageret.
- **Egne endringer** i kalenderen legges i lageret med en gang, så Dagen i
  dag, Ukens aktiviteter og Min plan viser dem uten ny henting; en egen endring av en
  aktivitet gjør alle hentede tidsrom av aktivitetene gamle. Et svar som
  kommer etter at kalenderen er lukket, legges også inn.
- **Feiler en oppdatering** av noe som vises, står det, med den rolige
  beskjeden «Det nyeste kunne ikke hentes, så det som vises, kan være
  utdatert.» og «Prøv igjen» (`Utdatertlinje` i `kalender/deler.tsx`), i
  kalenderen, på forsiden og i aktivitetspanelene. Unntaket er grunnlaget på
  kalendersiden: kan det ikke hentes på nytt, er rollen ikke bekreftet, og
  siden låses som ellers til et nytt forsøk lykkes (A-TIL-04). Feiler det som
  ikke er vist ennå, er det en vanlig feil. Den samlede oppdateringen for
  roller som ikke ser kvalifikasjonene, er ferdig når grunnlaget er hentet
  etter ringingen, også når det er uendret (lageret gir da det samme
  objektet). Publisering og avbryting av kladden er fortsatt sperret til
  kalenderen er hentet (`Kladdlag`).

**Venting** (#810, docs/venteindikator.md). Det som hentes første gang i en
del av siden (kalenderen, kladden, en aktivitet, historikken, de gjentakende
statusene, medlemmene), viser `Ventefelt`; det som hentes i bakgrunnen, viser
ingenting. Publiseringen av kladden sperrer ikke appen: knappene i
Vaktfordeling er sperret mens et kall for kladden pågår, endringer i
kalenderen imens venter i køen, og serveren kontrollerer revisjonene, så
ingenting blir ødelagt av at brukeren gjør noe annet.

Årsakene til ventetiden (målt med syntetiske data i det lokale testmiljøet,
#898): spørringene bak `personal_kalender`, `personal_forlop` og
`personal_grunnlag` bruker under 150 ms i databasen. Tiden gikk med til at alt
ble hentet på nytt ved hvert sidebytte, at hver flate åpnet sin egen kanal og
hentet alt på nytt da den ble koblet til, at månedsgruppene ble hentet etter
hverandre, og at forsidens flater hentet de samme månedene hver for seg. I
nettleseren bruker tidslinjen i tillegg flere hundre ms på tvungne
layoutberegninger (målingen av radhøyden og pillene), som hører til
tidslinjens del av #897.

**Lesestien** (#1112, målt med syntetiske data på Postgres 16: 40
medarbeidere, 3 720 registreringer). `personal_forlop` gikk fra om lag 800 ms
til om lag 50 ms for en måned og `personal_kalender` fra om lag 80 til om lag
55 ms for 400 dager, med de samme svarene (docs/personal-database.md,
«Lesefunksjonene slår opp oppsettet én gang per kall»). I appen regnes dagens
dato i en tidssone én gang i minuttet (`todayIn`), og et forløp regnes én
gang for alle dagene det dekker (`forlopsoppslag` i `kalender/forlop.ts`).
Kalenderdataene deles ut i to kontekster (`Kalenderdatagiver`): alt
(`useKalender`), og bildet det som tegnes, trenger (`useKalenderbilde`:
tilstanden, rollen, dagen i dag, medarbeideren selv og fagmiljøet).
Visningene og cellene leser bildet, så en melding som vises eller lukkes,
sanntidsstatusen og angrelisten ikke tegner rutenettet på nytt
(`lesesti-tegning.test.tsx`, `kalenderdatakilde.test.tsx`,
`kladdlag.test.tsx`). Det som bare leser bildet, skal bruke
`useKalenderbilde`.

| ID | Krav |
| --- | --- |
| K-DAT-1 | Klienten får aldri fritaksfeltet eller fritaksavhengige tall uten myndighet, heller ikke i underliggende data |
| K-DAT-2 | Hver kommando validerer på nytt på serveren og lagres atomisk; regelparitetstesten mellom server og klient er grønn |
| K-DAT-3 | Samtidige endringer av samme celle gir konflikt, aldri tap; prøvd med to forbindelser mot ekte Postgres 17 |
| K-DAT-4 | Angre og gjør om respekterer rettighetene og vaktandelens historikk, også over midnatt |
| K-DAT-5 | Et forslag med foreldet beregningsgrunnlag kan ikke publiseres uten ny gyldig vurdering |
| K-DAT-6 | Tidslinjen for 30 medarbeidere hentes på under ett sekund i produksjonslik database (vinduet; det som kommer til ved rulling, hentes på forhånd) |
| K-HIS-1 | Historikken for en registrering viser tilstandene nyest først med hvem, når og hva slags (manuell, automatisk, publisering, tilbaketrekking, gjenoppretting, vakt mellom medarbeidere), også for en tom celle. Grupperingen følger regelen over, prøvd mot bestillingens eksempel og ved to-minuttersgrensen |
| K-HIS-2 | En gjenoppretting endrer bare det valgte omfanget, lagres som én validert periodeendring og angres og gjøres om som ett steg; uten tilstanden i historikken, for en annen medarbeider eller mot en endret kalender lagres ingenting |
| K-HIS-3 | Perioder gjenopprettes som én sammenhengende registrering (forkortet, forlenget, flyttet, annen status, unntak, ubestemt tid, før i dag), uten duplikater; nyere registreringer i perioden, også en nyere merknad eller et nyere klokkeslett på en dag som fortsatt er med, beholdes med mindre brukeren velger å erstatte dem |
| K-HIS-4 | Gjentakende statuser gjenopprettes per forekomst, fra en dato eller i sin helhet, med regelen og unntakene de hadde; en gjentakelse uten slutt gir aldri en ubegrenset liste |
| K-HIS-5 | En vakt som står hos en annen, tas aldri tilbake uten uttrykkelig bekreftelse, verken i klienten eller på serveren |
| K-HIS-6 | Bare lokale administratorer og vaktplanansvarlige i fagmiljøet får historikken og gjenopprettingen; ingenting lekker mellom fagmiljøer; svarene er like med og uten fritak for den som ikke kan gi fritak |
| K-HIS-7 | Den samlede endringshistorikken åpner med de siste sju dagene, skiller når endringen ble gjort fra datoene den gjelder, og hentes først når vinduet åpnes, sidevis gjennom indeksene; grensen mellom to sider gis videre som databasen ga den, så ingen endring mistes eller gjentas. Etter en endring i kalenderen hentes oversikten på nytt like langt tilbake som den var hentet (#964). Endringene av de felles aktivitetene står i den samme lista (A-AKT-HI-09 og A-AKT-HI-10) |
| K-HIS-8 | Raden for en gjenoppretting kan ikke endres; kontosletting nuller bare hvem som gjorde den, og raden følger loggenes oppbevaringstid |
| K-KLA-1 | Bare planleggerne ser kladden i eksplisitte planleggerflater; Dagen i dag, Ukens aktiviteter, Min plan, ordinær statistikk og varsler viser operativ plan for alle roller; ingen kladd i kollegers API-svar |
| K-KLA-2 | En medarbeiders nye status på en dag med egen kladdevakt lagres, og kladdevakten markeres som i konflikt, teller ikke i dekningen og regnes som udekket; bare gyldige kladdevakter kan publiseres. Det samme gjelder et ferievedtak som endrer dagen (§6.6, #1155) |
| K-KLA-3 | En kladd med konflikt kan ikke publiseres; serveren kontrollerer på nytt ved publisering, også når to planleggere publiserer samtidig |
| K-KLA-4 | Endret grunnlag uten konflikt vises før publisering, og «Oppdater» gir en gyldig kladd med færrest mulige endringer |
| K-KLA-5 | Endring i publisert plan (manuelt, overtakelse eller publisert forslag) er atomisk med versjonskontroll per celle; en samtidig egen statusendring gir konflikt for hele endringen, prøvd med to forbindelser mot ekte Postgres 17 |
| K-KLA-6 | Lag forslag oppretter delt kladd direkte, manuelle vaktendringer inngår, og Avbryt forkaster kun kladden; operativ plan og nye medarbeiderstatuser bevares, også ved samtidig redigering |
| K-KLA-7 | Publiser forslag godtar og publiserer atomisk; ingen separat Godta; faktisk udekket behov krever advarsel/bekreftelse; ved feil rulles hele transaksjonen tilbake |
| K-KLA-8 | Bare siste publisering kan trekkes tilbake innen 24 timer, med validert atomisk gjenoppretting av forrige plan; test grensen, avviklede dager, senere endringer, tilgang og varsler |

### 8.8 Brukerflatene

Vedtatt (bestilt): dag, uke, måned og tidslinjen (som erstattet helårsvisningen, #894), statusboblen og
direkte redigering, medarbeiderinnstillinger, vaktfordeling og
vaktbelastning, egne kommende vakter, påminnelser, Dagen i dag øverst på
forsiden, desktop og mobil, lyst og mørkt tema, tastatur og berøring.
Designretningen er valgt 27.11.2026 (B1): forsiden fra B, resten fra A,
med endringene i [personal-design.md](personal-design.md), som er
bindende detaljspesifikasjon.

- **Personal** i hovedmenyen (#606, #925) har én side per fane, med
  adressen `#/personal/<side>`: Kalender (`#/personal/kalender`), Min
  plan (`#/personal/min-plan`; den gamle adressen `#/personal/mine-vakter`
  fra før #1007, også i varsler som alt er sendt, skrives om), Aktiviteter, og for planleggerne
  Vaktfordeling, Medarbeidere og Regler. Menyen viser de samme sidene som
  fanene, etter rollen (se «Fanene»). Innstillinger etter myndighet.
- **Navigasjonen** (#925). `#/personal` åpner siden brukeren sist var på i
  fagmiljøet. Et bytte av fane, og et valg i Personal-menyen når Personal
  alt er åpen, erstatter adressen uten en ny oppføring i historikken, så
  Personal er ett steg: «Tilbake til forsiden» øverst (`Tilbakelenke`) og
  nettleserens tilbake går dit brukeren kom fra. Siden, datoen og visningen
  i kalenderen, fullsidevisningen, visningen og filtrene i Aktiviteter og
  skjemaet i Vaktfordeling huskes i økten per innlogging (`useHusket` og
  `useSisteSide` i `src/personal/husk.ts`, `sessionStorage`), så den som
  går til en fagside eller forsiden og inn igjen, kommer tilbake nøyaktig
  dit hen var. De eldre adressene under `#/kalender` (fram til #925)
  virker fortsatt og skrives om (`kanoniskAdresse`); varslene fra
  databasen (`personal.dagsti`, `personal.mine_vakter_sti`) bruker dem
  fortsatt.
- **Inngangen** (#606, P2c). Menyvalget og siden gjelder fagmiljøet den
  innloggede arbeider i, og vises bare når hen har funksjonen `personal`
  der (`harFunksjon`, `src/personaltilgang.ts`); funksjonen i et annet
  fagmiljø gir ingenting før hen bytter til det (K-TIL-1). For alle andre
  er `#/personal` og sidene under nøyaktig som en ukjent adresse: samme side,
  tittel og sidesti, ingen kall til databasen (K-SKJ-2). Svarer databasen
  «Finnes ikke.» (funksjonen slått av siden rettighetene ble hentet, eller
  avsluttet medlemskap), er siden det samme. Koden ligger i `src/personal/`
  og hentes bare gjennom lastingene i `src/sidekode.ts` (`Personalside`,
  forsidepanelene og beskjedene, påminnelsene og byttet), aldri på forhånd
  (K-SKJ-8); en test følger importtreet fra inngangen og hver side og
  feiler på en statisk import av personalkoden. Forsidepanelene henter
  bare det de viser: vinduet for en aktivitet (`Aktivitetsvindu`) hentes
  når en aktivitet åpnes, og forhåndslastes når nettleseren er ledig
  (`Aktivitetsvindulaster`, #1084).
- **Stilarkene** (#1084). Appen har ett navnerom for CSS, og kalenderens
  stilark blir liggende i dokumentet etter at brukeren har forlatt den. Hver
  velger i `src/personal/**/*.css` begynner derfor med en av Personals egne
  klasser eller står på dokumentet (`:root`), og et merke på dokumentet har
  et navn ingen annen kode bruker (`data-kalenderdrag` mens noe dras,
  `kalender/drag.ts`; felles kode merker sine egne elementer med
  `data-drar`). `:where(.kalender) …` avgrenser et merke gestkoden setter
  på vilkårlige elementer, uten å endre vekten. `stilark.test.ts` håndhever
  det.
- **Fanene** står i `PERSONALSIDER` i `src/personaltilgang.ts`, én
  oppføring per side med leddet i adressen (`PERSONALFANER` i
  `src/domain/rute.ts`, `#/personal/medarbeidere`), navnet, ikonet og
  handlingen som kreves; `src/personal/faner.tsx` legger til innholdet.
  Menyen og fanene bruker den samme lista: menyen spør databasen hvilke
  handlinger rollen har (`public.personal_kan`), siden personalkoden ikke
  er hentet der. Rollene som ser en side, etter rollen
  `public.personal_grunnlag` gir: Kalender og Min plan for alle,
  Vaktfordeling og Medarbeidere for vaktplanansvarlige og lokale
  administratorer, og Regler for lokale administratorer. En fane rollen ikke
  har, blir kalenderen.
  `#/personal/kalender/dag/<dato>` (P5) er selve kalenderen åpnet på dagen i
  dagsvisningen; adressen skrives om til `#/personal/kalender` når dagen er åpnet,
  og visningen brukeren har lagret, endres ikke før hen velger en annen.
- **Regler** (P4e, forenklet i P7c, #672, `src/personal/regler/`, etter
  prototypens `RulesPage.tsx`): én generell motor, men en enkel og
  fagmiljøtilpasset side (A-NY-15, A-REG-07). Statuskatalogen står
  skrivebeskyttet med vaktfritaket (A-STA-06, A-REG-06) og teksten «Disse
  reglene kan ikke endres her. Kontakt systemarkitekten hvis du ønsker å
  endre dem.» (Peder 20.12.2026, #1160) Bemanningsbehovene per ukedag og helligdager, og hvilke
  statuser som bemannes, vises bare når de ikke er et fast fagmiljøoppsett
  (`fixedStaffing` i oppsettet, §8.6); hjelpeteksten sier «kryss av» når
  alle behovene er ja/nei per dag, og «antall» bare når et behov kan ha
  flere. Rollevekten (tomt teller 1) vises bare for stillingene
  medarbeiderne i kalenderen fremover har, ikke hele appens stillingsliste,
  og medarbeidere uten stilling nevnes med at de teller 1; en vekt for en
  stilling ingen har, står i oppsettet uten å virke. Belastningen og alle
  innstillingene i fordelingen (vektene, stabiliteten, tidshorisonten, det
  korte vinduet og grensen for utjevning) står bak «Avanserte valg»,
  sammenfoldet, hvert med et info-ikon med en kort forklaring på hva det
  påvirker (`FORDELINGSVALG` i `konsekvens.ts`, appens tipsboble: mus,
  trykk og tastatur). Endringene samles i et utkast som, med teksten i
  feltene, overlever en oppdatering av appen. Så lenge det finnes ulagrede
  endringer, står en linje fast nederst med «Forkast endringer» og
  «Gjennomgå endringer». Gjennomgangen lagrer ingenting, men åpner dialogen
  «Hva vil de foreslåtte endringene medføre?», og bare den har «Lagre».
  Dialogen er en kort, dynamisk tekst, ikke tabeller eller generelle
  forklaringer (`Konsekvenser.tsx`, `Fordelingstekst.tsx`, Peder 2.12.2026):
  - **Endringene** som punktliste med status og stilling som piller (vakttypen
    med statusikonet, overalt i dialogen)
    («Rollevekten for LIS på Vakt 1 reduseres fra 2 til 1.»), belastning og
    avanserte valg med hva de påvirker.
  - **Én vurdering per vakttype** med endret rollevekt eller bemanning
    (`prognose.ts`), regnet som motorens forventning (§6.1–6.2): de aktive,
    kvalifiserte medarbeiderne med vekten rollevekt × vaktandel, med dagens
    medarbeidere, kvalifikasjoner og vaktandeler og det samme grunnlaget før
    og etter. Teksten sier forventet fordeling «for hver N» vakter, der N er
    det minste hele forholdstallet (seks LIS og fire overleger, 2:1 → 1:3:
    for hver 16 har hver LIS 2 og hver overlege 1, altså 75 % og 25 %; for
    hver 18 får de 1 og 3, altså 33 % og 67 %), og den relative endringen per
    medarbeider av de uavrundede verdiene (56 % færre og 167 % flere). N er
    et forholdstall, ikke en fordelingssyklus, og 2 per 16 sammenlignes ikke
    med 2 per 18. Blir forholdstallet over 100, brukes 100 med omtrentlige
    tall. Like vekter og vaktandeler sies kort («… i utgangspunktet like
    mange Vakt 1 per medarbeider»), med gruppenes andeler når gruppene er
    ulikt store. Ulike vaktandeler forklares («har til sammen en vaktandel
    tilsvarende 4 medarbeidere med 100 % vaktandel»), og gruppen får et
    samlet antall, ikke «hver». Medarbeidere uten kvalifikasjon nevnes og er
    ikke med. Rollevekt 0 forklares som at gruppen går ut av eller inn i
    fordelingen, uten prosentendring. Vekter endret i samme forhold gir
    «blir den samme». Uten kvalifiserte eller uten positiv samlet vekt sier
    teksten hvorfor prognosen ikke kan beregnes. Endret bemanningsbehov
    sier hvor mange vakter som fordeles per vanlig uke (uker med helligdager
    kan ha færre), atskilt fra fordelingen mellom gruppene; uten endret
    rollevekt sier teksten bare at den relative vektingen er den samme, ikke
    at fordelingen er det. Endres bemanningen og rollevektene samtidig,
    gjelder prosentene per medarbeider ved samme samlede antall vakter, og
    teksten sier det, uten å regne en nettoeffekt. Et nytt behov får bare
    fordelingen etter. Et behov på 0 alle dager regnes som ingen vakter å
    fordele: ingen relativ fordeling vises for den siden (0 → positivt,
    positivt → 0 og 0 → 0). Medarbeidere med vaktandel 0 % i en gruppe som
    ellers er med, nevnes som ikke med, antallet per medarbeider gjelder dem
    som er med, og endringen sies å gjelde medarbeidere med vaktandel over
    0 %. Svært små positive vekter regnes aldri som 0 eller som like en
    annen vekt (sammenligningene er relative), et forholdstall er bare eksakt
    når det gir hvert positive antall som et positivt helt tall, og et
    positivt antall som ville blitt 0, står som «under 0,1».
  - **Dekningen** ved endret bemanning, regnet med `ruleImpact` fra i dag,
    minst 365 dager frem eller til den siste registreringen: én rad per dag
    og status der behovet, de udekkede plassene eller overskuddet endres,
    også når et fullt dekket behov fjernes eller innføres (overskudd er
    gyldige registreringer utover behovet, og de blir ikke ugyldige), med en
    oppsummering av dagene som får flere eller færre udekkede plasser og mer
    eller mindre overskudd, registreringer som blir ugyldige eller gyldige
    og endret tilstedeværelse (A-REG-04, K-KON-3). Hver liste viser de
    første 50 radene, og «Vis alle» viser resten. Kontrollhorisonten vises
    ikke som en forklaring.
  - **Forutsetningene:** at tallene er en prognose som kan avvike på grunn
    av tilgjengelighet, vaktfritak og utjevning av tidligere vaktbelastning;
    at tildelte vakter og historikken ikke endres; at forventet
    vaktbelastning beregnes etter de nye reglene fra i dag (rollevekt); at
    endret belastning og avanserte valg først virker ved et nytt forslag;
    og at et forslag i Vaktfordeling må beregnes på nytt. Prognosen er ingen
    vaktplan, bruker ingen vaktfritak og endrer ikke motoren.
  En endret rollevekt virker derimot straks på forventet antall og avvik i
  vaktbelastningen for dagene fra i dag, også for publiserte vakter
  (`allocation/expected.ts` bruker reglene som gjelder hver dag), mens de
  tildelte vaktene står; gjennomgangen sier begge deler. Et nytt
  bemanningsbehov vises med rollevektene og belastningen som er valgt for
  det («0 (nytt behov)»), og prognosen har da bare andelen etter. Lagringen er en ny versjon fra i dag
  og endrer ingen registrering, historikk eller publisert plan. Har en annen
  lagret imens, forkastes utkastet med en melding (A-REG-05). Et forslag i
  kladden blir foreldet, og gjennomgangen sier fra. Står fanen åpen over
  midnatt, hentes oppsettet med den nye dagen (K-DAT-4). Virkningen regnes
  ut fra ett grunnlag, og lagringen avvises når kalenderen, medarbeiderne
  eller dagen er endret siden; da vises den nye virkningen før noe kan
  lagres (docs/personal-database.md, «Oppsettet»). Virkningen skjules med en
  gang dørklokken ringer, forbindelsen til den brytes eller lagringen møter en
  nyere versjon, og «Lagre» er sperret til den er regnet ut på nytt; når
  forbindelsen er tilbake, regnes den ut på nytt, og tilgangen kontrolleres.
- **Medarbeidere** (P2c, `src/personal/medarbeidere/`, etter prototypens
  `design/app/Medarbeidere.tsx`): én tabell over dem som er med i
  kalenderen fremover, med navnet og stillingen fra profilen («Mangler
  stilling» uten, B14), vaktene de kan ta og vaktandelen i dag, med
  profilbildet ved navnet, eller forbokstavene uten bilde
  (personal-pilot.md §1.6). Nye står øverst, merket «Ny», til vaktene er valgt i perioden; «Lagre» kvitterer også uten
  vakter. Den som får medlemskapet avsluttet og opprettet igjen samme dag, har
  mistet vaktene hen kunne ta, og står som «Ny» uten vakter til de er valgt på
  nytt (#1157, A-REV-10). Et utkast til vakter som noen andre har endret imens, eller laget
  før en ny periode, forkastes for godt med en melding, så det aldri lagres
  over endringen, heller ikke om vaktene blir som før. «Endre» åpner medarbeideren:
  vaktene lagres med «Lagre», vaktandelen (ordinær fra en dato og
  midlertidige perioder) med hver endring, regnet med domenefunksjonene
  først, så en dag før i dag avvises før noe sendes. Tidligere, gjeldende og
  fremtidige vaktandeler vises (§6.2); bare det som ikke har begynt, kan
  fjernes. Den første arbeidsdagen for en som er lagt inn før hen begynner
  (#1067), lagres med «Sett». Ligger det alt noe i kalenderen fra i dag til
  dagen før datoen, fjernes det, men ikke før det er bekreftet: skjemaet sier
  hva som fjernes («Første arbeidsdag 11.01.2027 fjerner 1 publisert vakt og
  3 godkjente feriedager fra kalenderen til …»), med «Bekreft og fjern» og
  «Avbryt». Uten noe å fjerne lagres datoen med en gang, og statuser fra
  felles aktiviteter telles ikke, for de følger aktiviteten (#1157,
  A-REV-09). Den siste arbeidsdagen for en som slutter (#1237), settes og
  fjernes på samme måte, med de samme bekreftelsene: det som ligger i
  kalenderen etter datoen, fjernes, og gjentakelsene stopper der. Den kan
  ikke være før den første arbeidsdagen. Medlemskapet varer, så
  medarbeideren står i fanen også etter datoen, og når datoen fjernes, er
  dagene med i kalenderen igjen. Et medlemskap avsluttes i medlemsadministrasjonen (Nanomol Dev);
  kalenderen leverer oppslaget over det som fjernes der, så det kan vises før
  avslutningen (A-REV-10). Fanen og knappene vises bare for dem som kan endre medarbeiderne,
  og en kollega ser ikke vaktene. Hver lagring sender
  revisjonen som ble vist; har noen andre endret medarbeideren imens,
  vises serverens melding, og grunnlaget hentes på nytt. Under tabellen
  velger den lokale administratoren de vaktplanansvarlige blant medlemmene.
- **Kalenderen** (P3, `src/personal/kalender/`, etter prototypens
  `design/app/Kalender.tsx`, `Statusboble.tsx` og `shared/flytting.tsx`):
  dag, uke (standard), måned og Tidslinje (#894, uten start og slutt, i
  stedet for årsvisningen), der egen rad står øverst og er fremhevet i uka
  og tidslinjen (`megForst`, #901), med felles dato, «I dag» (T), D/U/M/L,
  F (fullsidevisningen, #902), Alt+←/→
  og Ctrl+Z/Ctrl+Y, Escape i fast rekkefølge (`escape.ts`) og mellomrom
  holdt som håndverktøy i tidslinjen (`panorering.ts`, #899,
  personal-design.md §4); filtrene Fremhev, medarbeiderne og
  stillingene og Helg, og inndelingen og sorteringen i dagsvisningen,
  huskes på kontoen per fagmiljø. Datalaget (`data.ts`, `Kalenderdata.tsx`)
  leser grunnlaget og registreringene om til domenets tilstand, så
  domenekommandoene i `@delt/personal` brukes som de er; registreringene
  hentes måned for måned og holdes oppdatert med dørklokken
  `public.personal_klokker`; et vaktfritak ringer en egen rad som bare de
  som kan gi fritak, ser. Når kanalen kobles til, første gang og igjen,
  hentes det som er hentet eller hentes nå én gang til, og grunnlaget med, så
  en endring før kanalen sto eller mens den var nede ikke går tapt. En måned
  en henting ikke fikk oppdatert, fordi kallet feilet eller ikke ble gjort
  etter feilen, huskes og hentes igjen ved «Prøv igjen», når den vises, ved
  en ringing og ved neste tilkobling. Feilen står til den er hentet, også om
  andre hentinger lykkes, og ingenting prøves igjen av seg selv. Mens
  kanalen er nede, også når den ikke kommer opp første gang, står en kort
  beskjed om at kalenderen ikke oppdateres av seg selv. Den går først bort
  når kanalen er tilkoblet igjen og både hver måned som er hentet og
  grunnlaget (medarbeiderne, oppsettet og rollen) er hentet på nytt av en
  henting som begynte etter tilkoblingen; en ringing for en annen måned, en
  vanlig henting eller en eldre henting friskmelder den ikke (`sanntid.ts`,
  én tilstandsmaskin). Kan grunnlaget ikke hentes på nytt (etter en ny
  tilkobling, ved midnatt, når grunnlaget ringer eller etter en endring), er
  rollen ikke bekreftet, og siden låses (`Personalside.tsx`): verken fanene,
  det som er hentet med den forrige rollen (som fritakene), historien,
  meldingene eller handlingene vises, bare en feil med «Prøv igjen». Lykkes
  det, bygges kalenderen opp på nytt fra databasen med rollen den gir, uten
  den gamle historien, også når rollen er den samme. Ingen polling og ingen
  egen ny tilkobling (§8.7). Et bytte
  av fagmiljø, rolle eller medarbeider i «Vis som», også når grunnlaget hentes
  på nytt med en annen rolle, gir en ny kalender: det hentede, køen, historien
  og meldingene begynner på nytt, det som ventet, sendes ikke, og svar på
  kall fra før byttet når ikke den nye. En endring vises med en gang og sendes med
  revisjonene fra det brukeren så, én etter én: for en celle en tidligere
  egen endring har endret, revisjonen nettopp den endringen ga, ellers
  revisjonen fra hentingen, også for en tom celle. En endring regnet ut fra
  et eldre grunnlag avvises derfor selv om en nyere egen endring venter i
  køen. Avviser databasen den, forsvinner den med meldingen derfra, og ved en
  revisjonskonflikt hentes måneden på nytt (A-NY-12). Angre og gjør om
  (høyst 50 steg) er nye, kontrollerte endringer, og bare når cellene
  fortsatt er slik endringen etterlot dem. Etter en egen angre eller gjør om
  forventer resten av historien de nye revisjonene, så flere steg på samme
  celle går etter hverandre, mens en endring fra en annen stopper dem.
  Varselet om en udekket vakt kommer først når databasen har tatt imot
  endringen; avvises den, kommer bare feilen. «Angre» i varselet gjelder
  nettopp den endringen og står bare så lenge den er den som angres nå
  (A-ANG-01, A-FLY-06).
  Statusboblen (`Statusboble.tsx`, `redigering.ts`) setter, bytter og
  fjerner en status med en gang, med merknad og klokkeslett, overtakelse av
  vakt (A-OVT) og administrativt vaktfritak for lokale administratorer;
  «Velg flere», eller Ctrl/Cmd+klikk og Shift+klikk direkte i dag, uke og
  tidslinjen (i måneden avsluttes valgmodus og utvalget tømmes, så et kortklikk
  åpner statusboblen), setter eller fjerner status i flere
  celler med forhåndsvisning. En status som settes uten følger (ingen
  status erstattes, ingen valgt celle hoppes over, ingen vakt blir
  udekket), lagres med en gang uten forhåndsvisning, fortsatt som én
  endring med én Angre (P7c). En periode i utvalget teller som én status,
  og fjernes eller får en annen status som periode gjennom den felles
  periodeendringen; en delvis valgt periode fjerner bare de valgte dagene,
  med mindre hele perioden velges (#900, `perioder/utvalg.ts`,
  [personal-aktiviteter.md](personal-aktiviteter.md) §14.7, A-PER-12).
  I valgmodus velger også et dobbeltklikk bare,
  mens det ellers sletter statusen (A-FLT-01, A-BOB-04). Shift+klikk velger
  rektangelet fra den forrige valgte cellen slik cellene står i visningen
  (sortering, inndeling og Helg-filteret), og bare når den cellen vises;
  ankeret glemmes når visningen eller perioden byttes. På berøringsskjerm
  gjør et trykk som holdes stille i 500 ms på en celle det samme som
  Shift+klikk der, når «Velg flere» er på og en startcelle er valgt
  (`omradetrykk.ts`, #672): ingen status flyttes av gesten, et kort trykk
  velger eller tar ut én celle som før, en bevegelse før tiden er rulling,
  og utenfor flervalget er et langt trykk fortsatt dra og slipp. Tidslinjen viser en
  prikk i hjørnet for merknad, klokkeslett og lås (A-MRK-03), og en
  medarbeider har bare rad i en periode med minst én dag i medlemskapet
  eller en registrering der (A-KAL-08). En registrering utenfor
  medlemskapet står med sin dato og status i alle fire visningene, men
  dekker ingen vakt. Domenet ser medlemskap og kvalifikasjoner etter datoen
  også fremover (`peopleSchedule`, som `personal.aktiv_paa`), så boblen,
  flervalget, flyttingen og konsekvensvarslene vurderer hver dag som
  serveren; en tom dag utenfor medlemskapet kan ikke velges i flervalget,
  mens en registrering der kan velges og fjernes. Før den første dagen i hele medlemskapshistorikken er
  cellen «Ikke registrert», etter den «Ikke aktiv», og fra en nyansatt ble
  lagt til og frem til oppstartsdatoen «Ikke begynt» (#1067), og etter
  siste arbeidsdag «Sluttet» så lenge medlemskapet varer (#1237). Den nyansatte
  selv har raden sin i uka, tidslinjen og dagen også før oppstartsdatoen, og
  ser «Du begynner <ukedag og dato>.» øverst i kalenderen og i «Dagen i dag»
  på forsiden (#1158, A-REV-11, personal-design.md §4). Statusens navn, ikon og
  farge er oppsettet som gjaldt dagen, i cellene, dagslisten, månedskortene
  og statusboblen (A-STA-11). Flyttingen (`flytting/`) er dra og slipp, langt trykk og
  tastatur med presisjonsmarkøren og valgbobler for bytte, erstatning,
  bytte av vaktdager og overtakelse (B18). Et valg i valgboblen lagres fra
  kalenderen valgene ble vist for, med revisjonene fra den. Endres en av de
  berørte dagene eller valgene selv mens boblen står åpen (sanntid, en egen
  lagring), regnes valgene ut på nytt med beskjeden «Kalenderen er endret.
  Velg på nytt.», og ingenting sendes før brukeren velger igjen; går
  flyttingen ikke lenger, lukkes boblen med årsaken. Andre celler endres
  uavhengig (A-FLY-04, A-NY-12). Kolleger endrer egne statuser fra
  i dag og fremover, men ikke vakter, ikke en dag med egen vakt og ikke lås
  eller fritak (`own.ts`, B15, B15b, B16, K-TIL-6); databasen kontrollerer
  det samme (`personal.egen_sperre`, [personal-database.md](personal-database.md)).
  Fra P4a har databasen publisert omfang, vaktplankladden, publiseringen,
  tilbaketrekkingen og låsen ([personal-database.md](personal-database.md),
  «Vaktplankladden»): en vakt etter publisert dato hører til kladden. Fra
  P4b ser vaktplanansvarlige kladden lagt over den operative planen, med
  stiplet ramme, og det den fjerner gjennomstreket; kollegene ser bare den
  operative planen. Fra P7c viser kalenderen og forsiden ingen tomme
  plasser for kolleger, og for planleggerne bare «Udekket» fra i dag til og
  med siste publiserte dag (`visUdekket`, personal-design.md §4); ingen
  «Ikke publisert».
  Hver endring går enten i kladden eller i den operative planen, aldri delt,
  og regnes ut fra det brukeren så i begge lagene: er en berørt celle endret
  av en annen siden, avvises den, mens andres endringer i andre celler står.
  Angre og gjør om går ett steg av gangen i laget steget hører til, i
  rekkefølgen stegene ble gjort, også fra «Angre» i en melding; en operativ
  endring som tok en vakt ut av kladden, setter den inn igjen når den angres,
  i samme kall (`Kladdlag.tsx`, `personal_endre_kalender_med_kladd`). En egen
  angre eller gjør om i ett lag gir stegene i begge lagene som forventet
  nøyaktig de cellene, de nye revisjonene, så kjeden går gjennom begge lagene
  i samme celle; en endring fra en annen stopper den. Et vaktfritak alene
  rører aldri kladden (K-TIL-7). Låsen
  står i statusboblen og kan også fjernes. Fanen Vaktfordeling viser hvor
  langt planen er publisert, kladden med endringene per dag og vakttype
  (det som erstattes under vakttypen det hadde), konfliktene og de udekkede
  plassene, og har Publiser forslag (med bekreftelse av de udekkede
  plassene), Avbryt (med bekreftelse) og Trekk tilbake siste publisering.
  Endringstabellen er tekst; ingen celle åpner en vurdering. Under «Lag
  forslag» står trekkspillet «Hvordan fordeles vaktene?», lukket til det
  åpnes (mus, berøring og tastatur): dekning innenfor reglene,
  kvalifikasjonene og tilgjengeligheten først, låste og publiserte vakter
  (uten tillatelse) står, og de myke målene fagmiljøets regler gir vekt
  (bare de med vekt over 0 nevnes), avveid mot hverandre, med et forslag
  som kan justeres før publisering og ikke er en garantert beste plan
  (`Fordelingsforklaring.tsx`, #672).
  Bekreftelsene gjelder nøyaktig kladden og planen, eller publiseringen, som
  ble vist; er de endret imens, må det nye grunnlaget ses før det kan
  bekreftes. Publisering, Avbryt, tilbaketrekking og «Fjern konfliktene» er
  egne handlinger, ikke steg som kan angres. Feiler hentingen av kalenderen
  eller kladden, står feilen med «Prøv igjen», og publisering og Avbryt er
  sperret til det er hentet, også mens «Prøv igjen» eller en ny henting av
  noe som er vist, pågår. Et svar på et eget kall skriver ikke over en nyere
  kladd som er hentet imens: kladden hentes da på nytt, og publisering og
  Avbryt venter til den er hentet. En kladd med lov til å endre den
  publiserte planen står tom til den publiseres eller avbrytes, så en
  endring som tok den siste vakten ut, kan angres. Personalikonene tegnes med
  `EgetIkon`, så de ikke kommer med i resten av appen.
- **Rulling og fullsidevisning** (#902, `kalender/fullside.tsx`,
  `visninger/rammehode.ts`, `visninger/tidslinjeskala.tsx`). Det finnes
  bare ett loddrett rulleområde: i vanlig visning vokser uka og tidslinjen
  fritt i høyden og siden ruller, mens rammen ruller sidelengs med fast
  navnekolonne, og datooverskriftene følger med under toppmenyen, med
  rammens avrundede topp tegnet over dem (#1000). Knappen
  «Fullsidevisning» (F) legger den samme kalenderen (samme tilstand, ingen
  ny henting) over hele nettleservinduet eller PWA-en, uten toppmenyen,
  fanene og sidens marger; resten av appen er inert, og bare kalenderflaten
  ruller. En tynn list har navigasjonen, Angre/Gjør om, visningsvelgeren,
  «Filtre og valg» (en skuff over rutenettet med filtrene, Helg, «Velg
  flere», gjentakelsene, «Tilpass radhøyden» og tidslinjens
  hurtignavigasjon) og «Avslutt». På smale flater er den samme listen
  kalenderens verktøylinje også i vanlig visning (#1111,
  `useFullsidevisning().medList`), med fullsideknappen i stedet for
  «Avslutt», så kalenderen står på skjermen uten rulling. Escape lukker skuffen, så
  fullsidevisningen (etter drag, lag og flervalg, #899). I uke og tidslinje
  fyller radene høyden til radhøyden justeres for hånd ved å dra i
  navnekolonnen (opp/ned ruller, sidelengs endrer radhøyden), eller med
  tastaturet; håndtaket nederst vises ikke (#915), heller ikke i vanlig
  tidslinje, der navnekolonnen også endrer radhøyden (#943). Om radene fyller høyden (per visning) og den manuelle
  radhøyden huskes på enheten (visningsinnstillinger, ingen
  personalopplysninger). Kalenderens egne vinduer (som «Ny aktivitet»,
  konsekvensdialogen og omfangsvalget) står innenfor grensen
  (`Kalendergrense` rundt `Kalenderside`) og kan brukes som ellers.
  Fullsidevisningen er på til den slås av (bevart når appen oppdateres).
  «Vis som» står ikke i fullsidevisningen; den avsluttes for å bytte.
- **Endringshistorikk** (#957, `src/personal/historikk/`, reglene i §8.7).
  For lokale administratorer og vaktplanansvarlige. I hodet på statusboblen
  står «Vis historikk» ved siden av infoknappen (#955), også for en tom
  celle, ikke for celler i kladden. Vinduet viser tilstandene for dagen
  nyest først: «Nå» øverst, og for hver tidligere tilstand hva den var, hvem
  som endret den, når og hvordan (lagt inn, endret, fjernet, automatisk,
  publisert, trukket tilbake, gjenopprettet, overtatt), med datoen eller
  perioden, klokkeslettet og merknaden. Endringer som hører sammen, er én
  rad som kan utvides. «Gjenopprett» står bare der det endrer noe, og åpner
  en kort forhåndsvisning: hvem og hvilke datoer, fra og til, omfanget når
  flere gir mening, nyere registreringer samlet med «Behold» forhåndsvalgt,
  og følgene for vaktdekningen og kladden. Er kalenderen endret imens, vises
  forhåndsvisningen på nytt før noe lagres; en vakt som står hos en annen,
  krever «Bekreft overtakelse». Under «Filtre og valg» står
  «Endringshistorikk»: de siste sju dagene som standard, lenger tilbake
  innenfor oppbevaringstiden, med filtrene «Utført (når endringen ble
  gjort)», «Gjelder datoene (i kalenderen)», «Medarbeider», «Utført av»,
  «Hva» (statuser, vakter, aktiviteter, statuser fra aktiviteter) og
  «Endring» (opprettet, endret, slettet, gjenopprettet). Hver rad åpner
  historikken for registreringen eller for aktiviteten, og tilbake fører til
  oversikten med filtrene som de sto. Ingenting hentes før et vindu åpnes;
  vinduet henter på nytt bare når kalenderen eller aktivitetene er endret.
  Oversikten hentes da like langt tilbake som brukeren har hentet den med
  «Vis eldre endringer» (#964): det som står på skjermen, og historikken
  som står åpen for en aktivitet, blir stående. Endres kalenderen mens en
  eldre side hentes, venter den nye hentingen til siden er kommet, så de
  eldre endringene ikke faller bort (#1110).
  Samme vinduer på mobil (ark) og PC, i lyst og mørkt tema.
- **Vis som** (K-SKJ-7) står i hodet på kalenderen, bare når databasen gir
  en simulering, altså bare i et testmiljø: en lavere rolle og/eller én
  syntetisk medarbeider, og «Avslutt». Valget lagres og håndheves på
  serveren, så fanene og alt annet følger rollen databasen gir. Til
  kalenderen er hentet med den nye rollen, er valgene låst og fanene fra den
  forrige skjult; feiler hentingen, kan den prøves igjen.
- **Dagen i dag** øverst på forsiden i fagmiljøet man arbeider i: dato med
  symmetriske datopiler, kompakte fremhevede oppgaver (inkl. Referent),
  Til stede gruppert etter stilling, Jobber et annet sted og Fraværende
  med status under navnet; alfabetisk sortering, avatarer og ingen
  dobbelttelling. Ren leseflate for alle roller; kun merknadsboble ved
  behov. «Gå til kalenderen» er en ordinær knapp til valgt dato. Ingen status
  betyr planlagt til stede, ikke registrert oppmøte. Bare operativ plan,
  aldri kladd; tomme plasser som i kalenderen (P7c). Bygd i P5
  (`src/personal/forside/Dagenidag.tsx`), registrert i
  `src/forside/registrerte.ts` med funksjonen `personal` og `egenOverskrift`
  (#978): et panel som de andre, øverst til venstre i standarden
  (`src/forside/standard.ts`, #1014).
  Planen hentes med `personal_grunnlag` og `personal_kalender` for måneden
  som vises (`src/personal/forside/plan.ts`), aldri `personal_kladd`.
  Grunnlaget og kalenderens dørklokke (`public.personal_klokker`, siste
  lagrede endring i grunnlaget og hver måned) leses før og etter vaktene, og
  et lengre tidsrom hentes del for del; er noe endret imens (publisering,
  tilbaketrekking, en flyttet vakt, rolle, medarbeider eller innlogging),
  hentes alt på nytt med det nye grunnlaget, så publisert omfang og alle
  delene hører til samme operative plan. Planen hentes på nytt når kalenderens dørklokke ringer for
  grunnlaget eller en måned som vises, når dørklokken kobles til igjen, når
  siden blir synlig (høyst én gang i minuttet, `STATUSAVSTAND_MS`, #1112; med
  en gang når det som vises, er merket som kanskje foreldet) og ved midnatt i
  fagmiljøets tidssone. Alle tre flatene
  (Dagen i dag, Ukens aktiviteter og fanen Min plan) sier fra når det
  som vises, kanskje ikke er gjeldende: mens dørklokken er nede (kalenderens
  beskjed, til planen er hentet etter ny tilkobling) og når en oppdatering
  feilet. En endring som hentes i bakgrunnen, vises ikke (det gamle står
  til det nye er hentet). Ringer grunnlaget, vises ingenting av det gamle før planen er
  hentet på nytt. Flatene viser det som ligger i mellomlageret (§8.7) med en
  gang, også egne endringer fra kalenderen.
  Feiler en ny henting, står det som var hentet, med den rolige beskjeden og
  «Prøv igjen»; feiler den første, vises feilen. Avviser
  databasen grunnlaget eller vaktene som om kalenderen ikke fantes, vises
  ingenting. Et svar for en annen innlogging vises aldri.
- **Det som angår meg** (#1007, `src/personal/agenda/`): «Ukens
  aktiviteter» på forsiden og fanen «Min plan» viser det samme innholdet,
  sammenstilt i `agenda.ts` (en ren funksjon med egne tester), og bare den
  operative planen, aldri kladd eller forslag, uansett rolle:
  - egne publiserte vakter og alle egne statuser, også utenfor «Til stede»
    (hjemmekontor, forskning, undervisning, ferie, fravær), med
    gjentakende statuser og perioder (§14 i personal-aktiviteter.md);
  - de felles aktivitetene i fagmiljøet der jeg er i målgruppen
    (`gjelder_meg`), ikke dem som bare er synlige for alle. Uten funksjonen
    `personal-aktiviteter` hentes de ikke, og resten virker som før.
  - **Ingen dobbeltføring:** en status fra en aktivitet som vises (koblingen
    `aktivitet` = forekomstens id, aldri tittel eller tid), står bare som
    aktiviteten. En egen status og en aktivitet samme dag står begge, også
    med samme navn. Bortvalg og flyttede forekomster følger av koblingen. En
    overstyring med den samme statusen som aktiviteten gir (svaret på
    vaktvalget, ny tid eller merknad; koblingen `overstyrer`, #1106), står
    også bare som aktiviteten; en overstyring med en annen status står ved
    siden av.
  - **Overskriften:** merknaden når den finnes, ellers statusens navn; for
    vakter (statusene med bemanningsbehov) og fremhevede oppgaver (som
    Referent) alltid statusens navn, med merknaden under (§6.3). En
    aktivitet har tittelen.
  - **Perioder:** sammenhengende statuser i et forløp (`personal_forlop`)
    står én gang, på første dag som vises (i dag når den pågår), med «Til og
    med <dag>» eller «Inntil videre»; ulike merknader eller tider står med
    datoene. Vakter grupperes aldri. Enkeltstående aktiviteter i en periode
    står for seg. En dag som er tatt ut av perioden, deler den (#1109):
    posten slutter dagen før, og resten står som en egen post (`delAvForlop`),
    så «Til og med» aldri går forbi en dag uten statusen.
  - **Rekkefølgen** innen dagen: heldag først, så starttid; vakt før status
    før aktivitet ved lik tid.
- **Ukens aktiviteter** (forsiden, `Ukensaktiviteter.tsx`, standard på for
  dem med personalkalenderen): denne uka fra mandag, i fagmiljøets tidssone,
  med forrige/neste uke og «Denne uken», uavhengig av datoen i Dagen i dag og
  kalenderen. I denne uka står dagene før i dag sammenfoldet under
  «Tidligere i uken (N)» (N poster); i dag står alltid, med alt; en annen dag
  med flere enn tre poster viser de to viktigste (egne vakter og statuser
  skjules aldri) og «Vis N til», som kan foldes sammen igjen. Andre uker
  viser alle dagene. Har uka ingen vakt fra i dag og ut, men det finnes en
  senere publisert vakt (planen for denne uka hentes et år fram), står
  «Neste vakt · Vakt 2, tirsdag 29. desember», som blar dit. Panelet
  erstattet «Mine vakter» og «Dagens aktiviteter» (`erstatter` i
  docs/forside.md); kategoripanelene er uendret.
- **Min plan** (fanen, `Minplan.tsx`; før #1007 «Mine vakter»): det samme
  fra i dag, uke for uke og dag for dag, uten grense per dag, et år fram med
  «Til og med <dato>» og «Vis et år til», så alt kommende kan nås, også
  oppgaver langt etter publisert plan. «Bare vakter» (av som standard,
  huskes) viser bare vaktene. Fanen henter sidens grunnlag på nytt når noe
  utenfor planen kan være endret, så tilgangen til fanen følger med. Datoen
  lenker til `#/personal/kalender/dag/<dato>`. Fanen viser bare egne
  vakter: vakttallene for alle kollegene (A-BEL-06) er tatt bort etter Peders
  beslutning 2.12.2026 (#687). Kalenderabonnementet (#993) er nederst. Under lista står «Varsler på
  denne enheten» (P6, `Kalendervarsler`): to brytere, «Varsle meg om
  endringer i planen min» og «Send meg påminnelser om vakter og oppgaver»,
  uten egen bryter for enheten (å slå en på slår på enheten først), og under
  påminnelsene tidspunktene per oppgavetype med statusikonet, én rad per
  påminnelse. Valgene er kontoens, ikke enhetens (det finnes ingen valg per
  enhet uten et eget produktvedtak): et avslag gjelder alle enhetene, og når
  enheten slås på, gjelder også de andre valgene kontoen alt har (som chat).
  Et info-ikon ved overskriften sier det kort. Varselinnstillingene under
  bjella er som før, med «kl.» og raden som brytes på smal skjerm.
- Valgt visning, dato, filtre, kategorisering og sortering huskes per bruker; utkast og skjemaer bruker
  `useBevart`. Små skjermer får en lesbar dagsvisning med lett tilgjengelig
  redigering, ikke en sammenpresset tabell.
- Ingen tekniske opplysninger eller forklaringer av motoren i vanlig
  visning. Ikon og kort tekst, tilgjengelige navn, og hovering, fokus og
  berøring for informasjonsboblene.

| ID | Krav |
| --- | --- |
| K-UI-1 | A-kravene som trinnet dekker (§8.11), er oppfylt i den valgte designretningen; hele akseptmatrisen, også A-NY-radene, kontrolleres samlet i P7 |
| K-UI-2 | Hele arbeidsforløpet går med bare tastatur og med bare berøring |
| K-UI-3 | Lyst og mørkt tema og smal skjerm er kontrollert for alle flatene |
| K-UI-4 | Dagen i dag viser bare det rollen kan se, for fagmiljøet man arbeider i, og bare den publiserte planen |
| K-UI-5 | Ett Escape-trykk i kalenderen gjør én ting: avbryter et drag, ellers lukker en boble, meny eller dialog, ellers avslutter «Velg flere» (utvalget tømmes), ellers fullsidevisningen, og først da tilbake. Mellomrom holdt i tidslinjen panorerer bare og endrer aldri data; i tekstfelt og kontroller utenfor rutenettet virker tasten som før (#899) |

### 8.9 Varsler

- **Påminnelser** om egne vakter og oppgaver, slått på av den enkelte per
  oppgavetype og tidspunkt (for eksempel Vakt 1 dagen før kl. 15, Referent
  samme dag kl. 08). Bare oppgavetypene som finnes i fagmiljøet, vises.
- Bare **egne, publiserte** tildelinger, aldri forslag eller kladd. En endring eller et bytte avlyser det gamle varselet og
  planlegger et nytt. Tilgangen og tildelingen kontrolleres på nytt rett før
  utsending. Fagmiljøets tidssone gjelder, også ved sommertid.
- **Varsel ved endring i egen publisert plan** er et eget valg, av som
  standard (vedtatt, B10).
- **Låseskjermen** viser aldri kollegers navn, hvem som endret, fravær,
  merknader eller fritak. Den viser egen oppgave og dag der avklaringen i
  §3.4 tillater det (vedtatt, B7; ordlyden under).
- Utlogging, sperring og avsluttet medlemskap stopper varslene.
- Infrastrukturen er Devs felles varsler på enheten
  ([#600](https://github.com/peohol/nanomol/issues/600)); Personal lager
  ingen egen. Chatvalg styrer ikke kalendervalg.

Bygd i P6 ([#640](https://github.com/peohol/nanomol/issues/640),
[personal-database.md](personal-database.md), «Påminnelser og
endringsvarsel»): oppgavetypene er statusene som er fremhevet i oppsettet
(vaktene og Referent i piloten); høyst tre påminnelser per oppgavetype, fra
samme dag til sju dager før. Fra #805
(8.12.2026) viser enheten Personals egen tittel og tekst, og et trykk åpner
adressen serveren lager, med dagen og fagmiljøet
(`#/kalender/dag/<dato>/<fagmiljø-ID>`, som appen skriver om til
`#/personal/kalender/dag/…`, med tilbud om bytte), men bare når
enheten er bundet til mottakeren; ellers den faste teksten «Nanomol: Du har
et nytt varsel» og bare Kalender (docs/chatvarsler.md, «Hva varselet
viser»). Valgene står i varselinnstillingene og nederst i «Min plan».

**Ordlyden** (godkjent av Peder 21.12.2026, [#691](https://github.com/peohol/nanomol/issues/691);
første linje er tittelen), i fagmiljøene med `personal.varselinnhold` (OUS
Klinisk farmakologi og Sandkasse):

| Varsel | Tittel | Tekst |
| --- | --- | --- |
| Påminnelse samme dag eller dagen før | «Vakt 1 i dag» / «Vakt 1 i morgen» | «Tirsdag 22. desember. Trykk for å se dagen.» |
| Påminnelse 2–7 dager før | «Referent tirsdag 29. desember» | «Trykk for å se dagen.» |
| Endring, én oppgave fått | «Planen din er endret» | «Du har fått Vakt 1 tirsdag 29. desember.» |
| Endring, én oppgave tatt bort | «Planen din er endret» | «Vakt 1 tirsdag 29. desember er tatt bort fra deg.» |
| Endring, ny tid på én oppgave | «Planen din er endret» | «Vakt 1 tirsdag 29. desember er endret.» |
| Endring, flere | «Planen din er endret» | «3 av vaktene eller oppgavene dine er endret.» |

Endringsvarselet gjelder summen siden forrige varsel: blir den ingen endring,
sendes ingenting. Gjelder det én dag, åpner det dagen, ellers «Min plan».
Andre fagmiljøer har de nøytrale tekstene («Påminnelse fra kalenderen» / «Du
har en vakt eller oppgave i kalenderen. Trykk for å se den.» og «Planen din
er endret» / «Vaktene eller oppgavene dine i kalenderen er endret. Trykk for å
se dem.»), og de brukes også når en lang plan endres på én gang.
K-VAR-4 følger av de felles varslene (#600) og prøves på enhetene i P7.

| ID | Krav |
| --- | --- |
| K-VAR-1 | Et varsel sendes én gang, til rett tid, også ved sommertid, og ikke etter en endring som fjerner tildelingen |
| K-VAR-2 | Ingen varsler om forslag, upubliserte vakter, fritak eller andres opplysninger |
| K-VAR-3 | Varslene stopper ved utlogging, avsluttet medlemskap og når valget slås av; chatvarslene virker som før |
| K-VAR-4 | Virker med appen lukket på PC/Mac og Android, og på iPhone/iPad fra Hjem-skjermen |

### 8.10 Avhengigheter til Nanomol Dev

Alle er levert; tabellen viser hvilke felles mekanismer kalenderen bygger på.

| Issue | Hva | Trengs før |
| --- | --- | --- |
| [#572](https://github.com/peohol/nanomol/issues/572) | Hjelper for eget medlemskap uten systemarkitektunntak (avgrenset på nytt 26.11.2026; utvidelsespunktet i brukeroversikten utgår): `intern.er_eget_medlem_i`, `public.mine_egne_fagmiljoer()` | P2b |
| [#598](https://github.com/peohol/nanomol/issues/598) | Funksjonsbrytere per fagmiljø og testmiljø-markering (`docs/fagmiljoer.md`, «Funksjonsbrytere per fagmiljø»; Sandkasse er merket som testmiljø) | P2b |
| [#599](https://github.com/peohol/nanomol/issues/599) | Forsiden: paneler med tilgang, felt øverst og lasting ved behov | P5 |
| [#600](https://github.com/peohol/nanomol/issues/600) | Varsler på enheten for flere formål, med utsending på et tidspunkt | P6 |
| [#601](https://github.com/peohol/nanomol/issues/601) | Føringer i endringsloggen bare for systemarkitekter | P7 (til da er føringene nøytrale, så K-SKJ-2 holder uten) |
| [#602](https://github.com/peohol/nanomol/issues/602) | Datert stillingshistorikk på profilen, lesbar per dag på serveren | P4 |

Personal eier selv menyvalget, sidene, modulenes innhold, tabellene,
migrasjonene, rollene og reglene for kalenderen (§2). Sanntiden bruker det
eksisterende mønsteret med dørklokke og trenger ingen ny felles mekanisme.

### 8.11 Rekkefølge

Hvert trinn er én avgrenset PR med `ansvar:personal` (P2 kan deles), til
uavhengig PR-kontroll ([prosjektansvar.md](prosjektansvar.md) §6), med A- og K-ID-ene den dekker, og med
arbeidsforløp og negative tilfeller med syntetiske ansatte (§5). Dev-trinnene
går parallelt.

| Trinn | Innhold | Avhenger av | Ferdig når |
| --- | --- | --- | --- |
| **P0** | Denne planen, akseptmatrisen, Dev-Issue-ene og produktbeslutningene | | Slått sammen |
| **P1** | Tre forslag er vurdert og B1 er avgjort. Revider prototype-PR vaktplan#18 til én samlet klikkbar design i beskyttet forhåndsvisning; syntetiske data. Ingen appkode | | Samlet prototype akseptert mot personal-design.md |
| **P2a** | Domenekoden og testene fra prototypen til `_delt/personal/`, med pilotoppsettet og et syntetisk andre fagmiljø. Ingen database eller visning | P0 (B11) | K-KON-1, K-KON-2, fasitene i §6 grønne; oppdatert katalog og flytteregler (B17/B18) |
| **P2b** | Skjemaet `personal`: tabellene, lesemodellen, kommandoene med validering og samtidighet, funksjonsbryteren og testmiljøet, syntetiske medarbeidere i Sandkasse | P2a, #572, #598 | K-SKJ-1–6, K-SKJ-9–10, K-TIL-1–5, K-MED-4, K-DAT-1–3, K-KON-3–4 |
| **P2c** | Medarbeidere i kalenderen (automatisk tilknytning 1:1 med medlemmene og stillingene, kvalifikasjoner, vaktandel, vaktplanansvarlige) og `Vis som`, med menyvalget | P2b, B2 | K-MED-1–5, K-SKJ-7–8 |
| **P3** | Kalenderens fire visninger og manuell planlegging: statusboblen, flervalg, filtre, flytting og bytte, overtakelse, merknader og klokkeslett, angre, sanntid, og medarbeidernes egne statuser | P2c, P1, B15b, B16, B17, B18 | A-gruppene STA, KAL, DAG, BOB, MRK, OVT, FLY, FLT, ANG, MED, VAN, FRI, TIL og relevante A-UX; K-UI-1–3, K-KON-5, K-DAT-4, K-DAT-6, K-TIL-6 |
| **P4** | Vaktplankladden, vaktfordelingen på serveren, vaktbelastningen, lås, redigerbart forslag, samlet publisering og trygg tilbaketrekking (B19), kontrollert mot prototypen og fasiten | P3, #602 | A-gruppene REG, FOR, PUB, FKL og BEL; K-UI-1, K-MED-6, K-TIL-7, K-KLA-1–8, K-DAT-5 |
| **P5** | Dagen i dag og Mine vakter, med kollegenes faktiske vakttall fra den publiserte planen (vakttallene tatt bort 2.12.2026, #687) | P4, #599 | A-NY-09, A-NY-10 og A-BEL-06 og relevante A-UX; K-UI-1, K-UI-4, K-KLA-1 |
| **P6** | Påminnelser og varsel ved endring | P4, #600, B7, B10 | A-NY-11; K-UI-1, K-VAR-1–4 |
| **P7** | Samlet produktaksept med syntetiske data i Sandkasse og det lokale testmiljøet, negativ tilgangskontroll, ytelse og mobil. Deretter avklaringen i §3.4 og aktiveringen for OUS Klinisk farmakologi i to trinn (B21): skjermet pilot (`utprøving`) etter Peders ja, og `på` etter et nytt ja. Første plan starter fra blanke ark | P1–P6 | Hele akseptmatrisen; §3.4 ført inn; Peders ja til hvert trinn |
| **P8** | Avvikling av prototypen, etter verifisert pilot og særskilt beslutning, med kontroll av gamle utrullinger og historikk uten å gjengi innhold | P7 | Peders beslutning (21.12.2026: slettes, §8.12) |

**Status 9.12.2026:** P0–P7 er gjennomført. P2–P6 er bygd og teknisk
kontrollert, og produktaksepten er gjort (§5). Begge trinnene i P7 er
gjennomført i OUS Klinisk farmakologi: trinn A 3.12.2026 og trinn B
7.12.2026 ([personal-pilot.md](personal-pilot.md) §2, #690). Prøvingen på
iPhone og varsel ved endring med flere kontoer er utsatt til etter trinn B
(Peder 3.12.2026, [personal-pilot.md](personal-pilot.md) §3.1). P8 er
besluttet 21.12.2026: prototypen slettes (§8.12).

Teknisk sammenslåing, produktaksept og godkjenning for reell bruk er
separate beslutninger (§5).

### 8.12 Beslutninger for Peder

Vedtatt fra før og ikke til ny vurdering: §3, §6.1, §6.2, §7.2 (med
revisjonene 27.11.2026, B17–B19) og bestillingen 26.11.2026 (§8.1 og §8.3).

**Avgjort av Peder 26.11.2026.** B3–B6, B13 og B15 i prosjektets samtale og
på beslutningskort; de øvrige bekreftet av Peder etter ChatGPT-kontrollen og
formidlet i PR #603. B9 er avgjort 3.12.2026. B7 (egen oppgave og dag på
låseskjermen): Peder skrev 9.12.2026 i Nanomol Dev, som behandlingsansvarlig,
at varslene skal si det man trenger å vite, med unntak av innhold i
meldinger og diskusjoner («alt annet bør være relativt spesifikt»). Dev
leste dette som avklaringen av B7. Peder godkjente ordlyden 21.12.2026, og
den er bygd i [#691](https://github.com/peohol/nanomol/issues/691) (§8.9).

| Nr. | Spørsmål | Avgjørelse |
| --- | --- | --- |
| B2 | Hva er «systemarkitekt med lokal myndighet»? | En systemarkitekt som også er aktivt medlem og lokal administrator i fagmiljøet. Den globale rollen gir ikke i seg selv tilgang |
| B3 | Hvem utpeker vaktplanansvarlige? | Lokal administrator. Flere kan være vaktplanansvarlige samtidig |
| B3b | Hvem endrer regelsett, bemanningsbehov og vekter? | Lokal administrator (og B2) |
| B4 | Hvem endrer kvalifikasjoner og vaktandel? | Vaktplanansvarlig og lokal administrator |
| B5 | Hva ser de andre av plan som ikke er publisert? | Bare det som er publisert, aldri kladden. Bare planleggerne lager vakter automatisk, og systemet sikrer at kladden blir riktig når medarbeidere endrer statuser før publisering (§8.7) |
| B6 | Kan medarbeiderne selv registrere statuser? | Ja, fortløpende, som i dagens regneark. Vaktplanansvarlig tildeler vakter, men legger ikke inn andres ferieønsker og lignende |
| B7 | Hva kan stå på låseskjermen om egen oppgave? | Egen oppgave og dag («Vakt 1 i morgen»), forutsatt at avklaringen i §3.4 tillater det; aldri andres opplysninger. Avklart av Peder 9.12.2026 (over); ordlyden godkjent 21.12.2026 og bygd i #691 (§8.9) |
| B8 | Hvem slår på kalenderen for et fagmiljø? | En systemarkitekt i appen, etter Peders uttrykkelige produktgodkjenning og avklaringen med ansvarlig virksomhet (§3.4) |
| B9 | Hva skjer med historikken når en konto slettes? | Avgjort 3.12.2026 med trinn A (§3.4): perioden avsluttes samme dag som ved et avsluttet medlemskap, og det som står igjen bakover, er uten navn og konto («Tidligere medarbeider») til oppbevaringstiden er ute ([personal-pilot.md](personal-pilot.md) §1.3) |
| B10 | Varsel når egen publisert plan endres? | Eget valg, av som standard |
| B11 | Rekkefølgen i §8.11, og når kan P2a starte? | Rekkefølgen står. P2a (domenekoden uten database og visning) kan bygges parallelt med designarbeidet når P0 er godkjent, uten å vente på B1 eller Dev-leveranser den ikke trenger |
| B12 | Holde første versjon til én status per dag og dagbaserte oppgaver? | Ja; nye modeller avklares når et fagmiljø trenger dem |
| B13 | Stillingskategori og medarbeidere | 1:1 med stillingene i appen og med medlemmene i fagmiljøet, hentet automatisk; kalenderen er en integrert del av appen, ikke en tilleggsfunksjon (§7.4) |
| B14 | Hvem kan endre stillingen, som styrer forventet antall vakter? | En endring som påvirker vaktbelastningen, krever lokal administrativ myndighet i hvert fagmiljø med kalenderen på der personen er medlem (§8.5); endringen gjelder fra i dag; uten stilling regnes vekt 1, og planleggeren ser at den mangler. Ingen utvidelse av den globale systemarkitekttilgangen |
| B15 | Kan en medarbeider sette en status på en dag med egen publisert vakt? | Nei. Det avvises, vakten står, og medarbeideren får beskjed om å ta det med vaktplanansvarlig. Forespørsel om vaktbytte kan komme senere |
| B15b | Kan en medarbeider endre egne statuser bakover i tid? | Nei. Egne endringer gjelder fra i dag og fremover; vaktplanansvarlig kan rette tidligere dager |
| B16 | Hvilke statuser kan medarbeideren sette selv? | Alle uten bemanningsbehov, også Ferie og Opplæring med automatisk vaktfritak etter §6.2; aldri vakter, lås eller administrativt vaktfritak. Vernet av publiserte vakter (B15) står |

**Avgjort av Peder 27.11.2026** etter utprøving og drøfting med ChatGPT:

| Nr. | Spørsmål | Avgjørelse |
| --- | --- | --- |
| B1 | Hvilken designretning? | Forsiden fra B, resten fra A; én samlet prototype med alle endringene i personal-design.md. Designvalg er ikke endelig produktaksept. |
| B17 | Ferie/Fri og tilstedeværelse? | Slå sammen Ferie og Fri til Ferie med solikon. Ferie gir fritak, ordinær deltidsfri registreres som Borte uten fritak; historikk beholder betydning. Tre konfigurerbare visningsgrupper, jf. §6.2 og §7.2. |
| B18 | Flytting og navigasjon? | ~~Virtuell Til stede-draggable~~ (erstattet av B22 21.12.2026); månedsdrag flytter person med status mellom datoer, med eksplisitt bytte/overtakelse. Alle fire visninger og detaljene i personal-design.md §4. |
| B19 | Fra forslag til publisering? | Ett aktivt, delt redigerbart forslag per fagmiljø; Lag forslag → Publiser forslag eller Avbryt. Tidligere publisert plan uendret til atomisk publisering. Sikker, validert tilbaketrekking av siste publisering i 24 timer, jf. §8.7 og personal-design.md §5. |

**Avgjort av Peder 3.12.2026** etter den praktiske produktaksepten:

| Nr. | Spørsmål | Avgjørelse |
| --- | --- | --- |
| B20 | Skal hver vakt kunne vurderes for seg («Vis vurdering»)? | Nei. Vinduet tas bort fra brukerflaten og erstattes av én kort, sammenfoldet forklaring, «Hvordan fordeles vaktene?», i fanen Vaktfordeling (§4, §8.8). Etterprøvbarheten ivaretas av fasitene, vaktbelastningen og motorens vurdering i testene |

**Avgjort av Peder 3.12.2026** om innføringen (#690):

| Nr. | Spørsmål | Avgjørelse |
| --- | --- | --- |
| B21 | Hvordan tas kalenderen i bruk i OUS Klinisk farmakologi? | I to separate trinn. **Trinn A, skjermet pilot (`utprøving`):** etter de nødvendige personvernavklaringene og Peders uttrykkelige ja, bare for systemarkitekter med aktivt medlemskap i fagmiljøet. Kalenderen starter fra blanke ark, medarbeidere og stillinger knyttes automatisk til medlemskapene, ingenting overføres fra Sandkasse, og øvrige ansatte ser ingen spor (K-SKJ-2), håndhevet på serveren. **Trinn B (`på`):** først etter at Peder har prøvd systemet og gitt et nytt, uttrykkelig ja. Dataene fra piloten bevares, og føringen i endringsloggen for alle kommer først da. Ingen automatisk overgang; begge trinn kan reverseres ved å slå av funksjonen uten å slette data. Eksisterende brytere og godkjenninger gjenbrukes ([personal-pilot.md](personal-pilot.md) §2) |

**Avgjort av Peder 21.12.2026:**

| Nr. | Spørsmål | Avgjørelse |
| --- | --- | --- |
| B22 | Hva skal skje når «Til stede» dras (revisjonens A5-09, [#1218](https://github.com/peohol/nanomol/issues/1218))? | «Til stede» kan ikke dras. Det er standardstatusen når ingenting annet er valgt: en arbeidsdag uten status. Erstatter den virtuelle Til stede-draggablen i B18; resten av B18 står ([personal-design.md](personal-design.md) §4) |
| B23 | Skal avspasering behandles av leder ([#1236](https://github.com/peohol/nanomol/issues/1236))? | Ja, som ferie lagt inn selv: avspasering står uten ledergodkjenning til de ferieansvarlige godkjenner eller avviser den i fanen Ferie, i den samme bekreftelsen som ferieønskene, uten eget skjermbilde (§6.6, «Andre statuser leder godkjenner») |
| B24 | Skal forskning, undervisning og ønske om fri gi vaktfritak ([#1240](https://github.com/peohol/nanomol/issues/1240))? | Ja, fra 21.12.2026: dagene gir ingen forventede vakter, som ferie. Undervisning med «Kan du ha vakt denne dagen?» gir det bare med svaret Nei. Tidligere dager regnes som før (§6.2, §6.5) |
| B25 | Skal medarbeiderne selv kunne gi bort og bytte vakter ([#1242](https://github.com/peohol/nanomol/issues/1242), varslene i Dev [#1243](https://github.com/peohol/nanomol/issues/1243))? | Ja, som forespørsler (Peder 21.12.2026): planen endres først når en annen medarbeider uttrykkelig godtar, og da uten godkjenning fra vaktplanansvarlig. Den som gir bort, velger ikke hvem som spørres; den som bytter, velger kollegaen. Svarfristene, sluttfristen, rangeringen med vekten for nylig mottatte forespørsler, skjermingen av dem som har fri, varslingen (obligatorisk, med e-post), banneret og vinduet står i §6.7. På i Sandkasse (utprøving), og i OUS KF fra 22.12.2026 etter Peders ja |
| B26 | Skal en kunne foreslå et bytte med en kollega som har fri ([#1258](https://github.com/peohol/nanomol/issues/1258))? | Ja (Peder 22.12.2026; erstatter at ingenting sendes automatisk senere): forespørselen er tilgjengelig i Nanomol med en gang og kan besvares frivillig, men kollegaen varsles, vakten hens bindes og svarfristen løper først når hen er tilbake. Minst fire tilgjengelige arbeidstimer til å svare, ellers kan byttet ikke foreslås. Flere kan spørre om den samme vakten; kollegaen velger fritt, og ved varslingen går den eldste gyldige foran og de andre faller bort, uten venteliste. «Gi bort vakten» er uendret (§6.7, «Bytte med en som har fri») |
| P8 | Prototypen ([#1217](https://github.com/peohol/nanomol/issues/1217)) | Slettes: repoet `peohol/vaktplan` og Vercel-prosjektet `vaktplan-prototype`. Ingenting i Nanomol er avhengig av dem |

Avgjørelsene føres inn i §6 (regler) eller her, med dato.

### 8.13 Før bruk med reelle opplysninger

I tillegg til punktene i §3.4 avklares med ansvarlig virksomhet før `på` i et
virkelig fagmiljø: formålet og dataminimeringen, rollene i §8.4,
oppbevaringstid og sletting (også B9), revisjonssporet og hvem som ser det,
innholdet i varslene (B7), revisjonsspor for tilbaketrekking og hvem i
virksomheten som er ansvarlig. Ingen import av regneark eller syntetisk historikk; første plan starter fra blanke
ark. Eneste unntak hittil: etter Peders uttrykkelige bestilling 7.12.2026 ble
den gamle vaktplanen ført inn i pilotens kalender én gang
([personal-pilot.md](personal-pilot.md) §3.4). Et nytt unntak krever en ny,
uttrykkelig bestilling fra Peder. Prototypen slettes etter Peders beslutning 21.12.2026 (P8).

Beslutningsgrunnlaget med anbefalinger, og hvilke avklaringer som trengs før
trinn A og før trinn B, står i [personal-pilot.md](personal-pilot.md) §1.

### 8.14 Åpne spørsmål og valg som ikke er vedtatt (21.12.2026)

Samlet ved overleveringen av Personal til fellesprosjektet
([#1219](https://github.com/peohol/nanomol/issues/1219)). Vedtak føres i §6
eller §8.12 med dato når de tas; erstattede regler står gjennomstreket der de
gjaldt.

**Venter på Peder:**

- Skal vaktsvaret på Møte også stoppe planleggerens egen kladdevakt? I dag
  kan vaktplanansvarlig sette vakten manuelt (§6.3); håndheving i databasen
  ble bevisst ikke laget, fordi publiseringen går gjennom samme skrivesti og
  ellers ville stoppet.
- Prøving på iPhone og varsel ved endring med to kontoer
  ([personal-pilot.md](personal-pilot.md) §3.1,
  [#690](https://github.com/peohol/nanomol/issues/690)).
- Aktivering av automatisk sletting (frist 1.10.2027), etter at ryddingen er
  bygd og har gått som tørrkjøring (under).
- Om vaktsvaret på Møte også skal stoppe planleggerens kladdevakt (over) er
  ført bare her, uten egen sak, til Peder tar det opp.

**Gjenstår å bygge, med frist:**

- **Automatisk sletting etter oppbevaringstiden**
  ([#754](https://github.com/peohol/nanomol/issues/754),
  [personal-oppbevaring.md](personal-oppbevaring.md)): planen er vedtatt
  7.12.2026, men ingenting er bygd. Personal skal bygge ryddingen og la den
  gå hver natt som tørrkjøring **senest 1.6.2027**; Peder avgjør
  aktiveringen (senest 1.10.2027). De første loggene når grensen ca.
  27.11.2027.

**Valg tatt av Claude som Peder ikke uttrykkelig har bekreftet** (lette å
snu; se også «Valg gjort av Claude» i §6.3 og §6.4):

- Ferieansvaret opphører når medarbeideren slutter, og må gis på nytt ved
  gjenoppstart (§6.6).
- Ved underbemanning fordeles de udekkede plassene likt på Vakt 1 og Vakt 2;
  «Vakt 1 dekkes først» er enkelt å innføre.
- Startverdiene for fordelingen som ikke er vedtatt
  ([personal-akseptmatrise.md](personal-akseptmatrise.md), «Startverdier som
  ikke er vedtatt»), blant dem at Vakt 1 teller 1,5 i belastningen og at
  taket for ekstra utjevning er 50 %.
- Flere statuser samme dag (§6.5): en status som kan stå sammen med vakten,
  kan legges til på en dag med egen vakt; Møte og Undervisning ved siden av en
  vakt får det smaleste svaret som godtar vakten (§6.5, `answerAccepting`;
  «Bare vakt 2» ved Vakt 2); «Fjern» i flervalget fjerner alle statusene i
  cellen; kalenderabonnementet viser aktiviteten, ikke statusen den gir.
- Ferie (§6.6): ferieansvarlig knyttes til medarbeideren, ikke kontoen;
  godkjenningen gjelder dato for dato; et avslag fjerner registreringene og
  etterlater en privat markering; tilgjengelig bemanning er dem som er
  planlagt fysisk til stede (hovedstatusen teller).

**Kjente begrensninger som er godtatt** (meldt i kontrollene, ikke egne saker):

- En overstyrt status fra en aktivitet (`docs/personal-aktiviteter.md` §12):
  kalenderabonnementet viser både aktiviteten og overstyringen; angres
  slettingen av en overstyring, mister den merket; gjenoppretting fra
  historikken flytter ikke bortvalg.
- Uten flere statuser samme dag kan en vakt som erstattet et møte, senere
  byttes til en vakt møtet ikke godtok (§6.3, #1094).
- Med to møter samme dag erstatter vakten bare det ene (åpen sak
  [#1117](https://github.com/peohol/nanomol/issues/1117); kan ikke skje med
  pilotens oppsett).
- Tidslinjen tegner alle radene (ingen virtualisering); det trengs først i
  mye større fagmiljøer. Grunnlaget kalenderen henter (`personal_grunnlag`),
  har alle oppsettversjonene, omtrent 5 kB per versjon; hvor langt bakover
  som trengs, er ikke avgjort. Komponenten `Kalenderkontekst` i `Kalenderdata.tsx` har
  mange ansvar; den deles bare når en endring der gir anledning.
- Revisjonens rapporter (#1072) ligger ikke i repoet. Hvert funn (A1-01 …
  A5-15, A3-01 … A3-06) er sporet til sak, PR og status i
  [en tabell i #1072](https://github.com/peohol/nanomol/issues/1072#issuecomment-7900660619).

