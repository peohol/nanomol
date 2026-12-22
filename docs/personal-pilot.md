# Personal: pilot i OUS Klinisk farmakologi

**Beslutningsgrunnlaget, den trinnvise aktiveringen, sjekklisten og
resultatet av piloten** av personalkalenderen
([#690](https://github.com/peohol/nanomol/issues/690)). Eies av Nanomol
Personal. Utarbeidet 3.12.2026 etter Peders bestilling, etter at
utviklingsfasen var avsluttet (P7, produktaksepten i
[personal.md](personal.md) §5). Rammen er
[personal.md](personal.md) §3.4 og §8.13; det som er vedtatt der og i §8.12,
vurderes ikke på nytt her. Dokumentet inneholder ingen reelle
personalopplysninger.

**Status 9.12.2026:** trinn B er gjennomført. Migrasjonen
`*_personal_pilot_trinn_b.sql` (PR #768, slått sammen og rullet ut
7.12.2026) satte kalenderen, gjentakende statuser og felles aktiviteter i
OUS Klinisk farmakologi fra `utprøving` til `på`, og føringen i
endringsloggen for alle kom samtidig. Alle aktive medlemmer i fagmiljøet har
funksjonene. Dataene fra piloten (trinn A, fra 3.12.2026 og 4.12.2026) står
som de er, og andre fagmiljøer berøres ikke. Det som står igjen å prøve, er
§3.1.

Kort sagt:

- Kalenderen lagrer lite og ikke noe sensitivt, tilgangen håndheves på
  serveren, og de eksisterende funksjonsbryterne dekker begge trinnene uten
  nye mekanismer (§1, §2.2).
- Lederen med personalansvar for fagmiljøet har gitt grønt lys for trinn A
  (3.12.2026) og for gjentakelsene og aktivitetene (4.12.2026), og Peder har
  sagt ja til begge (ført inn i [personal.md](personal.md) §3.4).
- Peder godkjente 7.12.2026 informasjonen til kollegene (§4) og føringen i
  behandlingsoversikten (§5).
- Forutsetningene for trinn B er oppfylt 7.12.2026: rettingen i #752 er
  produktgodkjent, planen for automatisk sletting og avtalene med
  leverandørene er på plass, og Peders ja gjelder (§2.4). Trinn B ble
  gjennomført samme dag.

## 1. Beslutningsgrunnlag

### 1.1 Utgangspunktet (vedtatt)

- OUSFAR er et **frivillig hjelpeverktøy** for intern planlegging og
  samarbeid. Det erstatter ikke Personalportalen, MinGAT eller andre
  offisielle personal- og arbeidstidssystemer (Peder 3.12.2026).
- **Peder er behandlingsansvarlig** for plattformens egen behandling av
  personopplysninger. Arbeidsgiverstyrt bruk avklares særskilt med
  virksomheten ([s4-pilotplan.md](s4-pilotplan.md) §3.4, besluttet
  1.12.2026).
- Personvernreglene i [personal.md](personal.md) §3 står: bare status og
  tid, ingen fraværsgrunn eller helseopplysninger, vaktfritak bare som ja/nei,
  tilgang bare i eget fagmiljø, håndhevet på serveren.
- Rollene og hva de kan, står i §8.4. Innføringen skjer i to trinn (B21,
  §8.12).

### 1.2 Formål og dataminimering

**Formålet:** at fagmiljøet kan se hvem som er til stede og har hvilke
interne oppgaver (Vakt 1, Vakt 2, Referent), og fordele de interne vaktene
rettferdig over tid.

**Det som faktisk lagres**, kontrollert i koden 3.12.2026:

| Hva | Om hvem | Merknad |
| --- | --- | --- |
| Medarbeiderne | Alle aktive medlemmer i fagmiljøet, som en henvisning til kontoen og datoene medlemskapet varte | Navn og stilling hentes fra profilen hver gang, de kopieres ikke |
| Kvalifikasjoner og vaktandel | Hvilke vakter personen kan ta, og relativ vaktbelastning, med datoer | Uten begrunnelse |
| Registreringene i kalenderen | Én status per person og dag, eller flere som kan kombineres (personal.md §6.5), hver med eventuelt klokkeslett, en kort merknad, lås og administrativt vaktfritak (ja/nei) | Merknaden er høyst 120 tegn og avviser tekst som ligner et fødselsnummer og ord om sykdom og helse |
| Kladd, forslag og publiseringer | Planleggernes arbeid og hva som ble publisert, med før og etter, så siste publisering kan trekkes tilbake i 24 timer | Bare planleggerne |
| Endringsloggen | Hvem endret hva og når, med før og etter | Se §1.5 |
| Vaktplanansvarlige | Hvem, fra og til, og hvem som utpekte | |
| Påminnelser og visningsvalg | Den enkeltes egne valg | Slettes med kontoen |

Det lagres **ikke** fraværsgrunn, sykdom, ferie-søknader, arbeidstid,
overtid, lønn eller kontaktopplysninger. Fritak lagres uten grunn.
(Ferieplanleggingen, §1.12, lagrer de ferieansvarliges vurderinger og
vedtak om ferieønsker, og vaktforespørslene, §1.13, hvem som spør og blir
spurt, men heller ingen grunn.)

**Anbefaling:** godta dette som dataminimert. Ingen endring trengs.

### 1.3 Oppbevaringstid og sletting

**Slik er det nå** (med ordningen for slettet konto bygd, B9):

- **Ingenting slettes automatisk.** Kalenderen, endringsloggen og
  innstillingsloggen har ingen oppbevaringsgrense.
- **Avsluttet medlemskap:** tilgangen og varslene stopper samme dag,
  fremtidige registreringer fjernes, og alt til og med dagen står.
- **Slettet konto (B9):** kontoen kan slettes. Samme dag avsluttes
  personens periode i kalenderen som ved et avsluttet medlemskap:
  registreringene, vaktandelene, påminnelsene og visningsvalgene etter dagen
  slettes, og kvalifikasjonene avsluttes, også når medlemskapet var avsluttet
  fra før. Det som står igjen bakover, er uten navn og konto og vises som
  «Tidligere medarbeider»: dagene, vaktandelen og stillingen personen hadde
  mens hen var medlem, datert, så kollegenes forventede vakter regnes som
  før, også om stillingen senere fjernes fra lista. I loggene er det
  ikke lenger noe som peker på personen, og lagrede vaktforslag har aldri
  navn (de viser til medarbeideren, og navnet slås opp når forslaget vises).
  Innstillingsloggen beholder tidligere endringer av vaktandelen som
  revisjonsspor, med oppbevaringstiden for loggene. Før dette kunne en konto
  som noen gang hadde vært medarbeider, ikke slettes i det hele tatt.
- **Funksjonen slått av:** ingenting slettes, og alt er tilbake uendret når
  den slås på igjen.
- **Sikkerhetskopier:** det finnes ingen kopi av produksjonsdatabasen nå
  (kopiene står på pause). Blir de slått på, er personalkalenderen med og
  oppbevares i 7 døgn.

**Anbefaling:**

| Hva | Oppbevares | Begrunnelse |
| --- | --- | --- |
| Registreringene i kalenderen | 24 måneder etter dagen de gjelder | Fordelingen ser 365 dager bakover (§6.1), og «År»-visningen og eventuelle spørsmål om fordelingen trenger noe mer |
| Endringsloggen (med gjenopprettingene, #957), publiseringene og innstillingsloggen | 12 måneder | Nok til å etterprøve endringer; samme lengde som gruppechat og direktemeldinger |
| Kvalifikasjoner og vaktandel | Så lenge personen er medlem, deretter som registreringene | Trengs for å forklare tidligere fordelinger |
| Ved slettet konto (B9) | Ingenting som peker på personen: fremover slettes alt, bakover står registreringene uten navn som «Tidligere medarbeider» til oppbevaringstiden er ute | Se under |

**B9, slik den er bygd:** anbefalingen var først å slette alt om personen.
Det ville endret kollegenes historikk: fordelingen over tid, vaktbelastningen
og «År»-visningen bygger på hvem som tok vaktene de siste 365 dagene, og
loggene kan ikke endres. Derfor fjernes navnet og koblingen til kontoen i
stedet, mens dagene står til den ordinære oppbevaringstiden er ute. I et
lite fagmiljø kan kollegene likevel skjønne hvem «Tidligere medarbeider» var;
det er de samme dagene de så før, og de slettes med oppbevaringstiden.

Sletting etter oppbevaringstiden er planlagt i
[personal-oppbevaring.md](personal-oppbevaring.md) (#754): bygd og i
tørrkjøring senest 1.6.2027, aktivert etter Peders ja senest 1.10.2027, før de
første loggene når grensen i slutten av november 2027. For gjentakelsene og
aktivitetene finnes ryddefunksjonene alt (§1.11); den nye ryddingen kaller dem
med de samme grensene. Ordningen for slettet konto
(B9) er bygd før trinn A, fordi alle medlemmene knyttes til kalenderen da,
og en av dem kan be om å få kontoen slettet.

### 1.4 Roller, tilgang og innsyn

Rollene er vedtatt (§8.4). Kontrollert i koden:

- Kolleger ser den publiserte planen, «Dagen i dag» og egne vakter, og
  endrer bare egne statuser. Ingen kladd, ingen historikk og ikke fritaket.
- Vaktplanansvarlige og lokale administratorer planlegger. Bare lokal
  administrator ser og gir administrativt vaktfritak.
- Systemarkitektrollen gir ingenting uten eget aktivt medlemskap og lokale
  roller, verken i appen, på serveren eller i fordelingen.
- **Under `utprøving`** har bare systemarkitekter med eget aktivt medlemskap
  kalenderen, med den lokale rollen de har i fagmiljøet. En systemarkitekt
  som ikke er lokal administrator der, ser den som kollega.
- Den som har teknisk tilgang til databasen (Peder som eier av
  Supabase-kontoen, og agenter med tilgang til produksjonen, B9d i
  s4-pilotplan), kan teknisk lese alt.

**Anbefaling:** godta. I tillegg: agentene henter aldri innhold fra
personaltabellene i produksjonen, heller ikke på bestilling (skjerpet
7.12.2026, [databehandlere.md](databehandlere.md) §3; §3.1 gjelder fortsatt).

### 1.5 Revisjonssporet og hvem som ser det

| Spor | Innhold | Hvem ser det |
| --- | --- | --- |
| Kalenderens historikk | Hvem, når, før og etter for hver registrering, og for en gjenoppretting hvilken tidligere tilstand som ble valgt (#957) | Vaktplanansvarlige og lokale administratorer, i «Vis historikk» og «Endringshistorikk» i kalenderen (#957). Medarbeideren ser bare hvem som la inn egne statuser, og når (#955). Fritaket og endringer som bare gjelder fritaket, bare lokal administrator |
| Innstillingsloggen | Medlemskap, kvalifikasjoner og vaktandel | Ingen i appen, bare i databasen |
| Publiseringene | Før og etter for siste publisering | Brukes bare av serveren for tilbaketrekking |
| Tilgangsloggen (felles) | Funksjonsbryteren med begrunnelse, og utpeking av vaktplanansvarlige | Ingen i appen, bare i databasen |

Ingen spor kan endres eller slettes i appen. En gjenoppretting (#957) er en
ny endring som føres i sporet som alle andre; den tar ingenting ut av det.

**Anbefaling:** godta, med oppbevaringstiden i §1.3. Innstillingsloggen
trenger ingen visning nå.

### 1.6 Visning av eksisterende profilbilder

Kollegene ser allerede hverandres bilder andre steder i appen (chat,
grupper, brukerlisten), med de samme reglene for hvem som ser hvem. Å vise de
samme bildene i kalenderen gir derfor ingen ny eksponering og trenger ingen
egen avklaring.

**Bygd 3.12.2026**, etter Peders ønske i trinn A: kalenderen, «Dagen i dag»
og Medarbeidere viser profilbildet til de aktive medlemmene som har et, og
initialene ellers (tidligere og syntetiske medarbeidere). Grunnlaget gir
bare stien til bildet; nettleseren får en lenke bare til bildene i profilene
den selv ser. Bildet er ikke med i grunnlaget for forslagene, så et nytt
bilde gjør ikke et forslag foreldet
(`20261203130000_personal_profilbilder.sql`).

### 1.7 Innholdet i varsler på låseskjermen

Enheten viser Personals tittel og tekst, og et trykk åpner dagen eller «Min
plan», når den er bundet til mottakeren; ellers «Nanomol: Du har et nytt
varsel» og bare Kalender (#805, 8.12.2026). Fra 21.12.2026 sier teksten egen
oppgave og dag, for eksempel «Vakt 1 i morgen» og «Du har fått Vakt 1 tirsdag
29. desember.» (ordlyden i [personal.md](personal.md) §8.9). Varslene sendes bare til den det gjelder, og tilgangen
kontrolleres på nytt rett før hver utsending.

**Anbefaling (3.12.2026):** behold den nøytrale teksten i begge trinn. Egen oppgave og
dag («Vakt 1 i morgen», B7) er lav risiko fordi det bare gjelder egne,
publiserte vakter og er av som standard.

**Oppdatert 9.12.2026:** Peder skrev i Nanomol Dev at varslene skal være
«relativt spesifikke», bortsett fra innhold i meldinger og diskusjoner. Dev
leste det som avklaringen av B7 ([personal.md](personal.md) §8.12).
Peder godkjente ordlyden 21.12.2026, og den er bygd i
[#691](https://github.com/peohol/nanomol/issues/691) for OUS Klinisk
farmakologi og Sandkasse. Kollegers navn, hvem som endret, fravær, fritak og
merknader vises aldri (§1.2, §1.8).

### 1.8 Restrisikoen ved skjermet vaktfritak

Selve planen kan bli en annen med enn uten fritak; alt annet en planlegger
uten fritaksmyndighet ser, er likt (K-TIL-4, K-TIL-7). Restrisikoen er at en
vaktplanansvarlig som sammenligner forslag, eller ser at et forslag blir
foreldet eller en tilbaketrekking avvises uten synlig endring, kan slutte seg
til at en kollega har fritak. Grunnen kan aldri leses ut, for den lagres
ikke.

**Anbefaling:** godta restrisikoen, med disse tiltakene:

- bare lokal administrator gir fritak, og vaktplanansvarlige holdes få;
- de vaktplanansvarlige får beskjed om at det de eventuelt slutter seg til
  om kolleger, behandles fortrolig;
- ingen administrative fritak registreres i trinn A.

### 1.9 Forholdet til de offisielle systemene

- OUSFAR fører ikke arbeidstid, overtid, timer, lønn eller fravær, og en
  status i kalenderen er ingen søknad om ferie eller permisjon.
- Ved uoverensstemmelse gjelder de offisielle systemene.
- Kalenderen fordeler bare **interne** oppgaver i fagmiljøet. Er Vakt 1 og
  Vakt 2 arbeidstidsregulerte vakter (beredskap, overtid), er den offisielle
  planen bindende, og OUSFAR er bare en støtte.

**Anbefaling:** lederen bekrefter at Vakt 1, Vakt 2 og Referent er interne
oppgaver innenfor den ordinære arbeidstiden, eller at den offisielle planen
gjelder. Det står også i informasjonen til kollegene ved trinn B.

### 1.10 Ansvar og avklaringer med virksomheten

**Anbefaling:**

1. **Peder er behandlingsansvarlig også for kalenderen**, så lenge bruken er
   frivillig og virksomheten ikke pålegger den. Det følger utgangspunktet
   fra 1.12.2026.
2. **Lederen med personalansvar for fagmiljøet** avklarer skriftlig
   (e-post er nok), **før trinn A**, fordi trinn A allerede behandler reelle
   opplysninger om alle medlemmene (navn, stilling, medlemsperioder, og
   etter hvert kvalifikasjoner og vaktandel):
   - at fagmiljøet bruker kalenderen frivillig til intern planlegging, uten
     pålegg, og at de offisielle systemene gjelder (§1.9);
   - om Vakt 1, Vakt 2 og Referent er interne oppgaver (§1.9);
   - hvilke opplysninger som lagres (§1.2);
   - rollene og innsynet, revisjonssporet og restrisikoen ved vaktfritaket,
     slik de er beskrevet i §1.4, §1.5 og §1.8;
   - oppbevaringstiden og ordningen ved slettet konto (§1.3);
   - låseskjermen (§1.7) og profilbildene (§1.6);
   - at fagmiljøet godtar den skjermede piloten (trinn A) og deretter ordinær
     bruk (trinn B), hver etter Peders ja;
   - om OUS' personvernombud skal orienteres. **Anbefalt: ja**, med en kort
     orientering, fordi det gjelder opplysninger om ansatte på en plattform
     utenfor sykehusets systemer. Det er lite arbeid og gir trygghet.
     **Avgjort av Peder 7.12.2026: ikke nødvendig** (§2.4, nr. 7).
3. Avklaringen føres inn i [personal.md](personal.md) §3.4, uten
   personopplysninger, med de punktene der som ennå ikke er besvart.
4. Behandlingen føres i behandlingsoversikten (s4-pilotplan tiltak 13). En
   vurdering av personvernkonsekvenser (DPIA) er trolig ikke påkrevd, fordi
   det ikke behandles helseopplysninger eller andre særlige kategorier, men
   vurderingen skrives ned der.

Hvis lederen i stedet ønsker kalenderen som virksomhetens styrte
planleggingsverktøy, er det arbeidsgiverstyrt bruk: da må behandlingsansvaret
og en avtale avklares med OUS før trinn A.

### 1.11 Utvidet behandlingsomfang: gjentakelser og felles aktiviteter (vedtatt 4.12.2026)

To nye funksjoner, hver med sin bryter og godkjenning
([personal-aktiviteter.md](personal-aktiviteter.md) §9.1):
`personal-gjentakelser` (gjentakende statuser) og `personal-aktiviteter`
(felles aktiviteter med målgrupper og eierskap, i kalenderens fire
visninger, «Aktiviteter» og modulene på forsiden). Begge krever `personal` i
fagmiljøet, og serveren kontrollerer begge i hver funksjon. Gruppenes
aktiviteter er ikke med; kommandoene godtar bare fagmiljøet.

**Vedtaket (4.12.2026):** ledelsen har gitt grønt lys også for det utvidede
behandlingsomfanget (formidlet av Peder), og Peder har godkjent at begge
funksjonene tas i bruk i OUS Klinisk farmakologi i trinn A, med ChatGPTs
anbefalinger lagt til grunn: de samme oppbevaringsprinsippene som for
kalenderen, hensiktsmessig håndtering av aktive serier, historiske eiere,
avsluttede medlemskap og slettede kontoer, ingen sensitive personopplysninger
eller pasientopplysninger, og de lokale tilgangsbegrensningene og rollene
videreført. Trinn B er ikke godkjent.

**Formål:** gjentakelsene sparer de samme registreringene uke etter uke
(for eksempel fast hjemmekontor), og aktivitetene viser fagmiljøets felles
møter og avtaler sammen med kalenderen. Ingen av dem endrer bemanningen,
vaktfordelingen eller vaktbelastningen ut over statusene de skriver.

**Det som lagres i tillegg**, kontrollert i koden 4.12.2026:

| Hva | Om hvem | Merknad |
| --- | --- | --- |
| Gjentakende statuser | Medarbeideren serien gjelder: status, eventuelt klokkeslett og merknad, regelen, unntakene (datoer valgt bort, endret eller hoppet over) | Bare statuser uten bemanning (ikke vakter), aldri lås eller fritak. Forekomstene skrives som vanlige registreringer høyst et år frem og følger reglene for dem (§1.2) |
| Revisjonsspor for seriene | Hvem som endret, når, og bildet av delene og unntakene | |
| Felles aktiviteter | Tittel (høyst 80 tegn), beskrivelse (høyst 2000), kategori, datoer, tidsrom, regel og unntak | Om organisatoriske aktiviteter, ikke om personer |
| Målgruppen | Alle, utvalgte stillinger eller utvalgte medarbeidere | En henvisning til medarbeideren, uten navn |
| Eieren og den som opprettet | Kontoen | Nulles når kontoen slettes |
| Aktivitetsloggen | Hvem, når, handling, før og etter | Uforanderlig, unntatt at en slettet konto fjernes |

Det lagres ikke deltakelse, oppmøte, svar på invitasjoner eller noe annet om
hvem som faktisk deltok, og ingen nye varsler sendes.

**Ingen sensitive opplysninger:** merknadene i de gjentakende statusene
kontrolleres som før (høyst 120 tegn, ikke noe som ligner et fødselsnummer
eller beskriver fraværsgrunn eller helse). Aktivitetenes tittel og
beskrivelse avviser alt som ligner et fødselsnummer, og editoren sier «Skriv
ikke personopplysninger, helseopplysninger eller fraværsgrunner».
Ordkontrollen for helse brukes ikke på aktivitetene, fordi faglige møter i
klinisk farmakologi naturlig bruker ord som *terapi* og *behandling*;
tekstene gjelder aktiviteten, ikke en person. **Anbefaling:** godta, med
pasientopplysningsforbudet som gjelder hele OUSFAR.

**Roller og innsyn** (de lokale rollene videreført, §1.4):

- Kollegaen lager og endrer gjentakelser bare for seg selv og ser bare
  sine egne; vaktplanansvarlige og lokale administratorer ser og endrer
  alles, fra i dag.
- Alle kan opprette en aktivitet og administrere sine egne så lenge de er
  aktive medlemmer. Bare den lokale administratoren administrerer alle og
  overfører eierskap. Vaktplanansvarlige har ingen særrett, og
  systemarkitektrollen gir ingenting uten eget medlemskap.
- En aktivitet ses bare av målgruppen, vurdert per dato (stillingen den
  dagen, aktivt medlemskap). Lesingen gir tittel, beskrivelse, tid,
  kategori og om den gjentas, ikke målgruppen eller eieren. Eieren og den
  lokale administratoren ser målgruppen og loggen.
- Under `utprøving` har bare systemarkitekter med eget aktivt medlemskap
  funksjonene, med sin lokale rolle. De andre får «Finnes ikke» fra hver
  funksjon på serveren og ser ingen spor (ingen fane, modul, dørklokke
  eller føring i endringsloggen).

**Oppbevaring og sletting**, som for kalenderen (§1.3):

| Hva | Oppbevares | Bygd |
| --- | --- | --- |
| Gjentakelsenes deler og unntak, aktivitetene og forekomstene | 24 måneder etter datoen de gjelder | `personal.rydd_statusserier` og `personal.rydd_aktiviteter`, etter datoene forekomstene faktisk har |
| Revisjonssporet for seriene og aktivitetsloggen | 12 måneder | De samme funksjonene, med en egen logggrense |

En serie uten slutt som fortsetter, begynner ved grensen, så de slettede
forekomstene aldri regnes ut på nytt (A-AKT-07). Som for kalenderen
kalles ryddingen av den nattlige jobben i
[personal-oppbevaring.md](personal-oppbevaring.md).

**Aktive serier, historiske eiere, medlemskap og kontoer:**

- **Avsluttet medlemskap:** gjentakelsene slutter samme dag, og de
  fremtidige forekomstene fjernes; en ny innmelding gjenopptar dem ikke.
  Medarbeideren ser ikke lenger aktivitetene. Aktivitetene hen eier, står
  for målgruppen, og den lokale administratoren forvalter og kan overføre
  dem.
- **Slettet konto (B9):** som ved avsluttet medlemskap, og i tillegg
  nulles eieren, den som opprettet og den som handlet, også i bildene i
  aktivitetsloggen og revisjonssporet. Ingen rad i personaltabellene
  peker på kontoen eller har navnet etterpå (prøvd i
  `personalpilotaktiviteter.test.ts`). Aktivitetene står for målgruppen,
  forvaltet av den lokale administratoren.
- **Overført eierskap:** tidligere forekomster beholder den gamle eieren,
  fremtidige får den nye, innenfor oppbevaringstiden.
- **Funksjonene slått av:** ingenting slettes. Gjentakelsene utvides ikke
  mens funksjonen er av, og forekomstene som står, er vanlige
  registreringer. Alt er tilbake når funksjonene slås på igjen.

**Restrisiko:** målgruppen «utvalgte medarbeidere» viser eieren og den
lokale administratoren hvem som er valgt, og en aktivitet i en lukket
målgruppe kan avsløre at det finnes en slik aktivitet for dem som ser den.
**Anbefaling:** godta; det er fagmiljøets egne, organisatoriske aktiviteter.

**Før trinn B** gjelder §2.4 også for de nye funksjonene: informasjonen til
kollegene nevner gjentakelsene og aktivitetene, og behandlingsoversikten
føres med det utvidede omfanget.

### 1.12 Ferieplanlegging og behandling av ferieønsker (bygd og slått på 18.12.2026)

Funksjonen `personal-ferie` (#1041, [personal.md](personal.md) §6.6) lar
utpekte **ferieansvarlige** vurdere medarbeidernes ferieønsker («Ønske om
fri» og ferie lagt inn uten godkjenning), se bemanningen per stillingsgruppe
og bekrefte godkjenninger og avvisninger samlet. Den er på utprøving i
Sandkasse med syntetiske medarbeidere. **I OUS Klinisk farmakologi er den
`på` fra 18.12.2026**, etter Peders valg samme dag, som forutsetter at
ledelsen har godkjent behandlingen: migrasjonen
`20261218160000_personal_ferie_aktivering.sql` fører inn godkjenningen,
setter bryteren og gir oppsettet ferieplanleggingen (`withVacationPlanning`:
Ønske om fri blir Ferie, stillingsgruppene LIS og overleger med 3/2).
Deretter utpeker den lokale administratoren de ferieansvarlige i fanen
Medarbeidere; før det ser ingen fanen Ferie. Den slås av med bryteren
(Administrasjon → Funksjoner).

**Avspasering (Peder 21.12.2026, #1236):** etter ønske fra lederen behandles
også Avspasering medarbeideren har lagt inn selv, som ferie lagt inn selv: den
står uten ledergodkjenning til de ferieansvarlige godkjenner eller avviser den
i den samme bekreftelsen. Migrasjonen
`20261221110100_personal_ferie_avspasering.sql` gir oppsettet i OUS Klinisk
farmakologi og Sandkasse dette (`approvalStatuses`). Ingen nye slags
opplysninger lagres: vurderingene, vedtakene, godkjenningene og avslagene i
tabellen under gjelder da også avspaseringen, uten grunn eller saldo, og en
godkjenning i appen erstatter heller ikke registreringen i GAT.

**Det som lagres i tillegg**, kontrollert i koden 18.12.2026:

| Hva | Om hvem | Merknad |
| --- | --- | --- |
| Ferieansvarlige | Medarbeideren, fra og til, hvem som utpekte | Føres i tilgangsloggen |
| Foreløpige vurderinger | Ønsket (medarbeider, art, datoer), delene med Godkjenn/Avvis, hvem som vurderte og når | Bare de ferieansvarlige ser dem; ingen virkning før bekreftelsen |
| Vedtak og godkjente datoer | Beslutningen, datoene, hvem som bekreftet og når | «Godkjent av leder» med hvem og når bare for medarbeideren selv og de ferieansvarlige |
| Avslag | En privat markering for medarbeideren | Bare medarbeideren og de ferieansvarlige ser den |
| Saker | Endringer i godkjent ferie: datoene, hvem som endret, hvem som avklarte | For oppfølging i fanen Ferie |
| Beskjeder | At medarbeideren har sett et vedtak (kvittert) | |

Det lagres **ingen begrunnelse**, saldo, feriepenger eller noe annet
fritekstfelt enn teksten fagmiljøet selv setter i oppsettet («Du må
informere leder og sørge for at endringen også registreres i GAT.»).
Oppbevaringen følger fristene for historikken
([personal-oppbevaring.md](personal-oppbevaring.md)).

**Forholdet til de offisielle systemene (§1.9):** en godkjenning i appen er
intern planlegging og erstatter ikke ferieregistreringen i GAT; teksten over
minner om det hver gang godkjent ferie endres. **Anbefaling:** godta som
dataminimert; Peder sa ja 18.12.2026, og informasjonen til kollegene (§4)
bør nevne ferieplanleggingen.

### 1.13 Vaktforespørsler: «Gi bort vakten» og «Bytt vakt» (slått på 22.12.2026)

Funksjonen `personal-vaktforesporsler` (#1242, [personal.md](personal.md)
§6.7) lar medarbeiderne gi bort og bytte egne, publiserte vakter når en annen
medarbeider uttrykkelig godtar. Peder prøvde den i Sandkasse og bestilte
22.12.2026 at den slås på i OUS Klinisk farmakologi. Migrasjonen
`20261222095000_personal_vaktforesporsler_aktivering.sql` fører inn
godkjenningen og setter bryteren til `på`. Den slås av med bryteren
(Administrasjon → Funksjoner). Fra #1258 kan en også foreslå et bytte med en
kollega som har fri: den som spør, ser når kollegaen varsles, men aldri hvorfor
hen er utilgjengelig.

**Det som lagres i tillegg** ([personal-database.md](personal-database.md)):

| Hva | Om hvem | Oppbevaring |
| --- | --- | --- |
| Forespørselen: art, vakten(e), når kollegaen varsles, frister og utfall | Den som spør, og (bytte) kollegaen | Avsluttede slettes etter 30 dager |
| Hvem som er spurt, og svarfristen | Mottakeren | Slettes når forespørselen avsluttes |
| Tidspunktet for en mottatt forespørsel, uten vakt og utfall | Mottakeren | 30 dager, til rangeringen |
| E-post om forespørselen, uten andres navn, fravær eller grunner | Mottakeren og den som spør | 30 dager hos Resend ([innlogging-personvern.md](innlogging-personvern.md)) |

Forespørselen om å overta sier ikke hvem som gir bort vakten (kalenderen viser
det som før), og den som gir bort, får ikke vite hvem som er spurt. Et gjennomført bytte står i
kalenderhistorikken som andre endringer. Informasjonen til kollegene (§4) og
behandlingsoversikten bør nevne funksjonen og e-postene.

## 2. Trinnvis aktivering

### 2.1 Trinnene (B21)

| | Trinn A: skjermet pilot | Trinn B: ordinær tilgjengelighet |
| --- | --- | --- |
| Bryteren | `utprøving` | `på` |
| Hvem har kalenderen | Systemarkitekter med eget aktivt medlemskap, med sin lokale rolle | Alle aktive medlemmer |
| Medarbeidere i kalenderen | Alle aktive medlemmer, automatisk, med navn og stilling fra profilen | Uendret |
| Øvrige ansatte | Ser ingen spor: ingen meny, ingen modul på forsiden, ingen varselvalg, ingen føring i endringsloggen; adressen gir «Siden finnes ikke» | Ser kalenderen |
| Endringsloggen | Bare for systemarkitekter | Én føring for alle |
| Krever | §2.3 | §2.4 |
| Reversering | `av` | `utprøving` (tilbake til piloten) eller `av` |

Begge trinn reverseres ved å endre bryteren, uten at noe slettes.
Ingenting går automatisk fra A til B. Andre fagmiljøer berøres ikke.

### 2.2 Mekanismene, kontrollert i koden

Eksisterende funksjonsbrytere og godkjenninger
([fagmiljoer.md](fagmiljoer.md), «Funksjonsbrytere per fagmiljø») dekker
begge trinnene. Ingen ny mekanisme trengs.

- **Godkjenningen** for fagmiljøet føres inn med en migrasjon. Uten den
  nekter databasen både `utprøving` og `på`.
- **Bryteren** settes i appen av en systemarkitekt (Administrasjon →
  Funksjoner, B8), med en begrunnelse som føres i tilgangsloggen. Unntaket er
  de to trinnene i OUS Klinisk farmakologi: trinn A, der migrasjonen satte
  `utprøving` etter Peders ja, slik Sandkasse ble satt opp (§2.3), og
  trinn B, der lanserings-PR-ens migrasjon setter `på` etter Peders ja
  (§2.4). Ingen annen kode setter `på`.
- **Tilgangen** avgjøres på serveren for hvert kall, også varslene rett før
  utsending.
- **Ingenting overføres fra Sandkasse.** Syntetiske medarbeidere kan bare
  finnes i et testmiljø, og standardfagmiljøet kan aldri merkes som testmiljø.
- **Kalenderen starter fra blanke ark.** OUS Klinisk farmakologi har verken
  oppsett, medarbeidere eller registreringer.

Tre forhold er funnet og håndtert:

1. **Rettet 3.12.2026 (PR #693):** under `utprøving` kunne en vanlig ansatt ikke
   lenger endre sin egen stilling, og fikk en melding om planleggingen. Nå
   gjelder den låsen (B14) bare ved `på`.
2. **Godkjenningen skiller ikke mellom A og B.** Når den finnes, kan en
   systemarkitekt sette `på` i appen. Trinn B holdes derfor tilbake av
   fremgangsmåten, ikke av databasen: bare systemarkitektene kan endre
   bryteren, og hver endring logges med begrunnelse. **Anbefaling:** godta
   det, fordi det gjenbruker mekanismen og det er få systemarkitekter. Ønskes
   en teknisk sperre, er det en endring i den felles mekanismen (OUSFAR Dev).
3. **Medlemmene knyttes til kalenderen allerede i trinn A**, og
   tilknytningen står selv om bryteren slås av. Det er som vedtatt (§8.5),
   men gjorde at kontoene deres ikke kunne slettes. Rettet med B9 (§1.3).

### 2.3 Trinn A: skjermet pilot

**Forutsetninger:**

1. ✓ Lederens avklaring etter §1.10, ført inn i [personal.md](personal.md)
   §3.4 (uten personopplysninger). Lederen ga grønt lys 3.12.2026.
2. ✓ Oppbevaringstiden er vedtatt, og ordningen ved slettet konto (B9) er
   bygd og prøvd (§1.3).
3. ✓ Peders uttrykkelige ja til trinn A, 3.12.2026.

**Gjennomføringen** (Claude gjør alt teknisk):

1. Én PR med migrasjonen `*_personal_pilot_klinisk_farmakologi.sql`, som
   - fører inn pilotoppsettet for OUS Klinisk farmakologi: oppsettet fra
     prototypen (`defaultRuleSet()`) med fast bemanning og rollevektene på
     appens stillinger LIS og Overlege, som i Sandkasse, men uten noe av det
     som er endret eller registrert der;
   - fører inn godkjenningen med grunnlaget «B21 trinn A, skjermet pilot:
     Peders ja 3.12.2026 etter lederens grønne lys»;
   - setter bryteren til `utprøving`, men bare hvis den står av. Det sparer et
     manuelt steg, og en ny kjøring setter aldri en bryter tilbake.

   PR-en har en føring i endringsloggen bare for systemarkitekter, og
   kontrolleres og slås sammen som vanlig. Testen `personalpilot.test.ts`
   kjører migrasjonen mot et syntetisk fagmiljø med samme nøkkel.
2. Sjekklisten i §3.2.

**Utvidelsen 4.12.2026: gjentakelser og felles aktiviteter** (§1.11). Én PR
med migrasjonen `*_personal_pilot_aktiviteter.sql`, som fører inn
godkjenningen for `personal-gjentakelser` og `personal-aktiviteter` i akkurat
dette fagmiljøet, med grunnlaget «Trinn A, skjermet pilot: Peders vedtak
4.12.2026 etter ledelsens grønne lys», og setter begge til `utprøving` hvis
de står av og `personal` står på eller til utprøving. Ingenting kopieres fra
Sandkasse; kategoriene legges inn første gang noen oppretter en aktivitet.
Kalenderens oppsett, medarbeidere, registreringer, bryter og godkjenning
endres ikke. Testen `personalpilotaktiviteter.test.ts` kjører den mot et
syntetisk fagmiljø med samme nøkkel og prøver skjermingen på serveren, de
andre fagmiljøene, en slettet konto og at funksjonene kan slås av og på
igjen, hver for seg, uten at noe går tapt.

### 2.4 Trinn B: ordinær tilgjengelighet

Trinn B gjelder alle tre funksjonene i fagmiljøet: kalenderen (`personal`),
gjentakende statuser (`personal-gjentakelser`) og felles aktiviteter
(`personal-aktiviteter`). Peder ba 7.12.2026 om at forberedelsene
gjennomføres og at aktiveringen skjer når lanserings-PR-en er slått sammen
(#690). Ingen produksjonsdata eller godkjenninger endres som ledd i
forberedelsen, og ingen reelle personalopplysninger hentes fra produksjonen
([databehandlere.md](databehandlere.md) §3).

**Forutsetninger, med status 7.12.2026:** alle er oppfylt.

| Nr. | Forutsetning | Status | Hvem |
| --- | --- | --- | --- |
| 1 | Funnene fra pilotgjennomgangen er rettet: enklere redigering av gjentakelser, og første forekomst behandles som de andre ([#752](https://github.com/peohol/nanomol/issues/752)), med en ny, målrettet produktaksept av punkt 9 i §3.2 | Rettet (PR #759) og produktgodkjent av Peder 7.12.2026 | Claude bygger, Peder aksepterer |
| 2 | Punkt 8 i §3.2: pilotens avgrensning er avklart med ansvarlig virksomhet og ført inn i [personal.md](personal.md) §3.4, uten personopplysninger og uten detaljer om faktiske registreringer | Avklart (Peder 7.12.2026): ansvarlig virksomhet har godtatt det som er registrert i trinn A | Peder, med lederen |
| 3 | Avklaringene fra trinn A står fortsatt ([personal.md](personal.md) §3.4); endres noe, føres det inn der før trinn B | Bekreftet av Peder 7.12.2026; bekreftes på nytt hvis noe endres før trinn B | Peder, med lederen |
| 4 | Automatisk sletting etter oppbevaringstiden (§1.3, §1.11) er planlagt, med en frist for å bygge den godt før de første opplysningene når grensen | Vedtatt av Peder og slått sammen 7.12.2026 ([personal-oppbevaring.md](personal-oppbevaring.md), #754): bygd og i tørrkjøring senest 1.6.2027, aktivert etter Peders eget ja senest 1.10.2027 | Claude planlegger, Peder vedtar |
| 5 | En kort informasjon til kollegene er godkjent (§4) | Godkjent av Peder 7.12.2026 | Peder |
| 6 | Behandlingen er ført i behandlingsoversikten og godkjent av den behandlingsansvarlige | Godkjent av Peder 7.12.2026 (§5); den føres over i den samlede oversikten i [#671](https://github.com/peohol/nanomol/issues/671) | Peder |
| 7 | Om OUS' personvernombud skal orienteres (anbefalt i §1.10) | Avgjort av Peder 7.12.2026: ikke nødvendig | Peder |
| 8 | Innholdet i kalenderen, gjentakelsene og aktivitetene er gått gjennom før det blir synlig for kollegene (punkt 12 i §3.2) | Gjort 7.12.2026; gjentas kort hvis innholdet er endret | Peder |
| 9 | Peders nye, uttrykkelige ja til trinn B | Forhåndsgodkjent av Peder 7.12.2026, gjeldende fra den dagen nr. 1 er produktgodkjent og planen i nr. 4 er slått sammen. **Gjelder** fra 7.12.2026 (bekreftet av Peder samme dag) | Peder |
| 10 | Det er bekreftet hvilke avtaler med leverandørene og hvilket grunnlag for overføring ut av EU/EØS som gjelder for behandlingen ([s4-pilotplan.md](s4-pilotplan.md) §3.4, punkt 2). Avtaler eller grunnlag som trengs, kan ikke unnlates | Kartlagt og vurdert 7.12.2026 ([databehandlere.md](databehandlere.md)): avtalene med Supabase, Vercel og Resend gjelder alt, ingen nye trengs, og agentene henter ikke kalenderdata. **Oppfylt:** oversikten, agentregelen, den utvidede overføringsvurderingen og at varsler ikke tilbys i Firefox er bekreftet av Peder 7.12.2026 ([databehandlere.md](databehandlere.md) §5) | Claude kartlegger, Peder bekrefter |

Nr. 1 og 4 er teknisk arbeid som Claude gjør, og nr. 10 kartlegger Claude. De andre er avklaringer og
beslutninger som bare Peder kan gjøre; en teknisk sammenslåing erstatter
ingen av dem ([personal.md](personal.md) §3.4).

**Gjennomføringen,** samme dag som forutsetningene er oppfylt (Peders
forhåndsgodkjenning, nr. 9):

1. Én PR med én føring i endringsloggen for alle, som sier at kalenderen,
   gjentakelsene og de felles aktivitetene er tatt i bruk i fagmiljøet. De
   gamle føringene under utprøving står urørt. Føringen har ikke varsel i
   bjella og ber ingen oppdatere appen, fordi koden alt er rullet ut og bare
   bryterne endres.
2. Samme PR har migrasjonen `*_personal_pilot_trinn_b.sql`, som setter
   bryterne for OUS Klinisk farmakologi til `på` når PR-en er slått sammen,
   først `personal` og så de to andre, hver med begrunnelsen «Trinn B,
   Peders ja 7.12.2026» i tilgangsloggen. Den endrer bare en bryter som står
   på `utprøving`, aldri en som er slått av, og de to andre bare når
   kalenderen står på; andre fagmiljøer, godkjenningene og dataene endres
   ikke (testen `personalpilottrinnb.test.ts`). Det gjøres med en migrasjon
   og ikke i appen fordi agentene ikke har en konto i appen, og data i
   produksjonen bare endres med en migrasjon ([supabase/AGENTS.md](../supabase/AGENTS.md)).
   Endringen blir da kontrollert sammen med føringen og kommer samtidig med
   den.
3. Samme dag sendes informasjonen i §4 til kollegene, av Peder eller
   lederen.
4. Kalenderdataene fra piloten bevares som de er.
5. Rett etterpå kontrolleres det at bryterne står på i fagmiljøet og ikke er
   endret i de andre, og at alle aktive medlemmer i fagmiljøet har
   funksjonene, bare med anonyme samletall
   ([databehandlere.md](databehandlere.md) §3). At en kollega uten
   systemarkitektrolle ser Kalender i menyen, kan registrere en egen status
   fra i dag og ser de aktivitetene hen er målgruppe for, er prøvd med
   syntetiske medarbeidere i testen.

**Det som endres for kollegene ved `på`:** de får Kalender i menyen,
modulene på forsiden, varselvalgene og føringen i endringsloggen. Låsen på
stillingen (B14) gjelder fra da: en endring av stillingen som påvirker
vaktbelastningen, krever lokal administrator i fagmiljøet.

**Etter trinn B:** prøvingen med iPhone og varsel med to kontoer (§3.1), som
vedtatt 3.12.2026.

**Reversering:** bryterne tilbake til `utprøving` eller `av`. Ingenting
slettes.

## 3. Sjekkliste for piloten

Aksepttestene som alt er godkjent (produktaksepten, [personal.md](personal.md)
§5), gjentas ikke.

### 3.1 Senere: iPhone og varsel (i Sandkasse, bare syntetiske medarbeidere)

Peder 3.12.2026: utsatt, fordi det er det minst prekære. Kan tas etter at
kalenderen er åpnet for fagmiljøet (trinn B).

1. **iPhone:** logg inn med din egen konto på en lånt iPhone (eller la Max
   gjøre det på sin). Legg Nanomol til på Hjem-skjermen og åpne den derfra.
   Registrer en status som syntetisk medarbeider («Vis som»), flytt den med
   langt trykk, og slå på en påminnelse for Vakt 1. Gi medarbeideren en vakt
   i morgen, publiser, lukk appen, og se at påminnelsen kommer og at trykket
   åpner Kalender. **Logg ut til slutt**, så varslene stopper på den lånte
   telefonen.
2. **Varsel ved endring med to kontoer:** du og Max, hver på sin enhet.
   - Du: «Vis som» en syntetisk medarbeider med en publisert vakt, og slå på
     «Endringer i planen din» nederst i «Min plan».
   - Max: flytt eller fjern den vakten.
   - Forventet: ett varsel på din enhet etter omtrent to minutter, ingenting
     hos Max, og ingenting under varselbjella.
3. Rydd i Sandkasse etterpå.

Ikke særskilt prøvd på fysisk enhet, og heller ikke meldt som problem:
skjermleser (VoiceOver, TalkBack), info-ikonene ved trykk og tidslinjen
på en vanlig telefon. De kan tas samtidig.

### 3.2 I trinn A, i OUS Klinisk farmakologi (etter avklaringen og godkjenningen)

Punkt 9–11 gjelder gjentakelsene og aktivitetene, når migrasjonen for dem er
rullet ut (§1.11).


1. **Rollen din:** kontroller at du er lokal administrator i fagmiljøet;
   ellers ser du kalenderen bare som kollega.
2. **Blanke ark:** Kalender er tom, og medarbeiderne er nøyaktig fagmiljøets
   aktive medlemmer med navn og stilling. Ingen syntetiske navn.
3. **Stillingene:** se etter medarbeidere uten stilling, og rett dem i
   brukerlisten.
4. **Innstillingene:** sett kvalifikasjoner og vaktandel. De trengs i trinn B
   og blir stående.
5. **Egne statuser og varsler:** registrer dine egne statuser, og prøv
   påminnelser på telefonen.
6. **Forslag:** lag et forslag for en periode, se på fordelingen og
   vaktbelastningen, og **avbryt** det. Publiser bare en plan som stemmer med
   den som faktisk gjelder.
7. **Skjermingen:** be lederen (som er orientert) se etter at Kalender ikke
   står i menyen, ikke på forsiden eller under + på forsiden, ikke i
   varselinnstillingene og ikke i endringsloggen, at adressen `#/kalender`
   gir «Siden finnes ikke», og at hen kan endre sin egen stilling.
8. **Ikke i trinn A:** registrer ikke kollegers fravær eller ønsker, og ikke
   administrative fritak. Kollegene registrerer selv i trinn B.
9. **Gjentakelser** (fra 4.12.2026): lag en gjentakende status for deg
   selv (for eksempel hjemmekontor hver fredag), endre «Bare denne dagen» og
   «Denne og alle fremtidige», og stopp den. Se at den står i
   «Gjentakelser» i kalenderens filterlinje, og at vaktene ikke kan
   gjentas.
10. **Felles aktiviteter** (fra 4.12.2026): opprett en aktivitet for hele
    fagmiljøet, en for en stilling og en gjentakende, se dem i dag-, uke-,
    måneds- og tidslinjevisningen, under «Aktiviteter» og i modulene på
    forsiden, og slett dem du ikke vil beholde. Er du lokal administrator,
    prøv «Administrer aktiviteter» og en overføring av eierskap til en annen
    systemarkitekt i fagmiljøet. Skriv ingen personopplysninger i tittel
    eller beskrivelse.
11. **Skjermingen av de nye funksjonene:** be lederen se etter at det ikke
    finnes noen aktivitetsmoduler under + på forsiden, og at
    `#/kalender/aktiviteter` gir «Siden finnes ikke».
12. **Før trinn B:** gå gjennom det som står i kalenderen og blant
    aktivitetene og gjentakelsene. I trinn B blir det synlig for kollegene
    etter rollen deres og målgruppen til hver aktivitet (§1.4, §1.11), og
    det som fjernes, står i historikken for planleggerne og i
    aktivitetsloggen.

Utsatt til trinn B, eller til en særskilt godkjent avgrensning: prøving
som krever at ordinære ansatte har kalenderen, som varsel ved endring på en
kollegas egen iPhone.

### 3.3 Resultat av den praktiske pilotgjennomgangen (7.12.2026)

Peder gikk gjennom sjekklisten i §3.2 i OUS Klinisk farmakologi under
trinn A og bekreftet 7.12.2026 et tilfredsstillende resultat (#690):

| Punkt | Resultat |
| --- | --- |
| 1–7 | Godkjent |
| 8 | **Avklart.** Holdt åpent i gjennomgangen til pilotens avgrensning var avklart med ansvarlig virksomhet. Peder bekreftet 7.12.2026 at det er gjort, og at det som er registrert i trinn A, er godtatt (§2.4, nr. 2; [personal.md](personal.md) §3.4). Ingen detaljer om faktiske registreringer føres i repoet eller på GitHub |
| 9 | **Funksjonelt godkjent.** Redigeringen av gjentakelser skal bli enklere, med vanlig redigering og sletting og samme valg av omfang, og første forekomst skal behandles som de andre ([#752](https://github.com/peohol/nanomol/issues/752)). Ny, målrettet produktaksept etter rettingen (§2.4, nr. 1) |
| 10–12 | Godkjent |

Ikke prøvd, som vedtatt 3.12.2026: iPhone og varsel ved endring med to
kontoer (§3.1), etter trinn B.

Etter trinn B (8.–20.12.2026) kom ønskene om endringer fra Peder, som har
brukt kalenderen selv, og ble bygd som egne saker (blant annet #1007, #1028,
#1041, #1067). Tilbakemeldinger fra andre medarbeidere er ikke samlet noe
sted.

Pilotgjennomgangen er en produktaksept. Den er ingen personvern- eller
arbeidstidsrettslig godkjenning, og ingen godkjenning av trinn B.

### 3.4 Den gamle vaktplanen ført inn (7.12.2026)

Etter Peders uttrykkelige bestilling 7.12.2026 ble fagmiljøets gamle
vaktplan (et regneark for 29.6.2026–8.1.2027) ført inn i pilotens kalender
**én gang**. Det var et engangsunntak, både fra «blanke ark»
([personal.md](personal.md) §8.13) og fra regelen om at agentene ikke henter
eller ser reelle personalopplysninger ([databehandlere.md](databehandlere.md)
§3, punkt 1 under personvern i [prosjekter/personal.md](prosjekter/personal.md)):
en agent leste regnearket og skrev radene i produksjonen. Ingen kopi av
regnearket eller dataene er tatt vare på i repoet, på GitHub eller i
prosjektfilene.

**Det er ingen godkjent fremgangsmåte.** En ny import krever en ny,
uttrykkelig bestilling fra Peder og er en særlig risikofylt dataoperasjon
([supabase/AGENTS.md](../supabase/AGENTS.md),
[pr-kontrollstandard.md](pr-kontrollstandard.md) §7.1). Velg da helst en
metode der agenten ikke ser dataene, for eksempel et skript eller en
importfunksjon som Peder kjører selv. Beskrivelsen under sier bare hva som ble
gjort, så tolkningen kan forstås og rettes:

- **Kjøringen:** én `do`-blokk mot produksjonen via Supabase Management API,
  først som tørrkjøring (unntak til slutt). (1) Medarbeiderperiodene,
  `aktiv_fra` og kvalifikasjonene ble flyttet bakover til 29.6 (eller første
  opplæringsdag for nyansatte), med utløseren `medarbeiderperioder_kontroll`
  midlertidig av i samme transaksjon. (2) Passerte dager og statuser som ikke
  fordeles ble skrevet rett i `personal.oppforinger` med Peder som innlogget
  bruker (JWT-claims), så utløserne kontrollerte og loggførte som vanlig.
  (3) Vakter fra og med i dag gikk gjennom `personal_endre_kladd` og
  `personal_publiser_kladd` som Peder. (4) Felles aktiviteter ble laget som
  lederen, med samme kode som `personal_opprett_aktivitet`, men uten sperren
  «fra i dag».
- **Kodene i regnearket** (avtalt med Peder): `1`/`2` → Vakt 1/Vakt 2,
  `#` → Referent, `1#`/`2#` → vakten med merknad,
  `F` → Ferie, `A` → Avspasering, `H` → Hjemmekontor, `R` → Forskning,
  `U` → Undervisning, `O` → Opplæring, `Ø` → Ønske om fri, `P` → Borte med
  vaktfritak uten merknad, `E`/`K`/`RH` → Undervisning med merknad,
  `M`/`*`/`S` → Borte med merknad. `X`/`x`, `3` og notater om en tidligere
  ansatt ble ikke ført inn. Peder bekreftet tolkningen av `*` og `S`.
- `P` ble ført uten merknad fordi koden står for en fraværsgrunn, som
  kalenderen ikke skal lagre (§1.2).

## 4. Informasjon til kollegene

Den korte informasjonen i §2.4, nr. 5, **godkjent av Peder 7.12.2026**.
Sendes av Peder eller lederen samme dag som trinn B (e-post er nok). Fyll inn det som står i hakeparentes. Teksten kan også
gjenbrukes i personvernerklæringen (#671).

> **Ny kalender for fagmiljøet i Nanomol**
>
> Fra [dato] kan du bruke Kalender under Personal i Nanomol. Den viser hvem
> som er til stede og hvem som har Vakt 1, Vakt 2 og Referent, og den brukes
> til å fordele de interne vaktene rettferdig over tid. Fagmiljøets felles
> aktiviteter, som møter, står også der.
>
> - **Et frivillig hjelpeverktøy.** Kalenderen erstatter ikke
>   Personalportalen, MinGAT eller andre offisielle systemer. Ferie, fravær
>   og arbeidstid registreres der som før, og ved uoverensstemmelse gjelder
>   de offisielle systemene. En status i kalenderen er ingen søknad.
> - **Dette kan du gjøre selv:** registrere dine egne statuser fra i dag og
>   fremover, som hjemmekontor, ferie eller borte, også som gjentakelse;
>   opprette felles aktiviteter; og velge påminnelser om dine egne vakter.
>   Vaktene fordeles av de vaktplanansvarlige. Har du en publisert vakt den
>   dagen, tar du endringen med dem.
> - **Skriv aldri grunnen til fravær,** helseopplysninger eller andre
>   personopplysninger i merknader eller aktiviteter. Kalenderen trenger bare
>   status og tid.
> - **Hvem ser hva:** bare medlemmene i fagmiljøet. Kollegene ser den
>   publiserte planen og statusene. De vaktplanansvarlige og den lokale
>   administratoren ser også planen før den publiseres og historikken over
>   endringer. Et eventuelt vaktfritak ser bare den lokale administratoren;
>   de andre ser verken fritaket eller endringer som bare gjelder det. En
>   felles aktivitet ses av dem den gjelder. Den som eier aktiviteten, og
>   den lokale administratoren kan i tillegg endre den og se hvem den
>   gjelder og loggen over endringer.
> - **Hva som lagres:** navnet, stillingen og profilbildet fra profilen din,
>   statusene dine, hvilke vakter du kan ta og din relative vaktbelastning
>   (ikke stillingsprosent), og en logg over endringer. Får du fritak fra
>   vakter, lagres bare ja eller nei, aldri grunnen. Statusene og
>   aktivitetene oppbevares i 24 måneder, loggene i 12.
> - **Når du slutter eller sletter kontoen:** slutter du i fagmiljøet,
>   fjernes dine egne statuser og gjentakelser fremover, og det som gjaldt
>   frem til da, står til oppbevaringstiden er ute. Felles aktiviteter du
>   har opprettet, blir stående for dem de gjelder, og den lokale
>   administratoren forvalter dem. Sletter du kontoen, fjernes i tillegg
>   navnet ditt fra det som står igjen, også som eier av aktivitetene.
> - **Varsler** på telefonen sier bare at det gjelder kalenderen
>   («Påminnelse fra kalenderen»), aldri vakten, dagen eller kolleger, og du
>   velger selv om du vil ha dem.
> - **Spørsmål, innsyn eller retting:** ta kontakt med [Peder, som er
>   behandlingsansvarlig for Nanomol] eller [lederen].

Før teksten sendes, kontrolleres det at den fortsatt stemmer med appen og
med vedtakene i [personal.md](personal.md) §3.4, særlig oppbevaringstiden
(§2.4, nr. 4).

## 5. Behandlingsoversikten: personalkalenderen

Føringen for personalkalenderen i behandlingsoversikten (§2.4, nr. 6;
[s4-pilotplan.md](s4-pilotplan.md) §3.4, punkt 1). Den samlede oversikten for
plattformen hører til [#671](https://github.com/peohol/nanomol/issues/671);
dette er underlaget for denne delen, som
[innlogging-personvern.md](innlogging-personvern.md) er det for innloggingen.
**Godkjent av Peder som behandlingsansvarlig 7.12.2026**, med
behandlingsgrunnlaget og vurderingen av personvernkonsekvenser under.

| Felt | Innhold |
| --- | --- |
| Behandling | Personalkalenderen i Nanomol: tilstedeværelse, interne vakter, gjentakende statuser og felles aktiviteter i et fagmiljø |
| Behandlingsansvarlig | Peder (`peohol`), personlig, så lenge bruken er frivillig og virksomheten ikke pålegger den (§1.1, §1.10, #671). Arbeidsgiverstyrt bruk krever en særskilt avklaring med virksomheten |
| Formål | At fagmiljøet ser hvem som er til stede og har hvilke interne oppgaver, at de interne vaktene fordeles rettferdig over tid, og at fagmiljøets felles aktiviteter vises sammen med kalenderen (§1.2, §1.11). Ikke arbeidstid, fravær, lønn eller kontroll av ansatte |
| Registrerte | Aktive og tidligere medlemmer av fagmiljøer som har kalenderen; i dag bare OUS Klinisk farmakologi |
| Opplysninger | Henvisning til kontoen og medlemsperiodene (navn, stilling og profilbilde hentes fra profilen); én planleggingsrelevant status per person og dag (for eksempel Til stede, Hjemmekontor, Borte eller Ferie) med eventuelt klokkeslett, kort merknad, lås og administrativt vaktfritak (ja/nei, uten grunn); kvalifikasjoner og vaktandel; kladd, forslag og publiseringer; gjentakende statuser med regel og unntak; felles aktiviteter med målgruppe og eier; endringslogg, innstillingslogg, aktivitetslogg og revisjonsspor; egne påminnelser og visningsvalg (§1.2, §1.11) |
| Ikke behandlet | Offisiell fraværsregistrering og fraværsgrunn (kalenderen har bare planleggingsrelevante statuser som Borte eller Ferie, uten grunn), helseopplysninger eller andre særlige kategorier, arbeidstid, overtid, lønn, kontaktopplysninger, deltakelse eller oppmøte. Merknadene avviser tekst som ligner et fødselsnummer og ord om sykdom og helse; aktivitetene avviser fødselsnummer |
| Kilde | Profilen og medlemskapet i appen; den registrerte selv; de vaktplanansvarlige og den lokale administratoren |
| Mottakere | Bare medlemmene i fagmiljøet, etter rollene i §1.4 og §1.11. Systemarkitektrollen gir ikke innsyn. Teknisk tilgang til databasen har Peder og agenter med tilgang til produksjonen (§1.4) |
| Databehandlere | Supabase (database, innlogging, profilbildene og serverfunksjonene, i EU, Stockholm); Vercel (leverer appen og regner ut vaktforslagene i en serverfunksjon i Stockholm, `arn1`, uten å lagre dem); nettleserens push-tjeneste (Google, Apple, Mozilla eller Microsoft) bringer fram varsler som er krypterte og har nøytral tekst ([chatvarsler.md](chatvarsler.md), «Personvernet»). KI-agentene henter ikke kalenderdata ([databehandlere.md](databehandlere.md) §3). Se «Avtalene» under |
| Overføring utenfor EU/EØS | Lagringen skjer i EU. Drift, logger og støtte kan skje utenfor EØS: hos Supabase fra Singapore og USA (EUs standardavtaler), hos Vercel fra USA (DPF og standardavtalene); push-tjenestene får metadata om varslene ([databehandlere.md](databehandlere.md) §2.4 og §4) |
| Lagringstid | Registreringene, gjentakelsene, aktivitetene og forekomstene 24 måneder etter dagen de gjelder; loggene og revisjonssporene 12 måneder. Ved avsluttet medlemskap og slettet konto som i §1.3 og §1.11. Den automatiske slettingen planlegges i [#754](https://github.com/peohol/nanomol/issues/754) (§2.4, nr. 4); til den er i drift, slettes ingenting automatisk |
| Sikkerhetstiltak | Tilgangen håndheves på serveren for hvert kall, per fagmiljø og rolle, med negative tilgangstester; funksjonsbrytere per fagmiljø; logger som ikke kan endres i appen; nøytrale varsler; ingen reelle personalopplysninger i repoet, testene eller GitHub |
| Behandlingsgrunnlag | Berettiget interesse (personvernforordningen art. 6 nr. 1 bokstav f), med dataminimeringen, frivilligheten og de lokale tilgangsgrensene i interesseavveiningen (Peder 7.12.2026). Frivillighet er ikke grunnlaget |
| Rettigheter | Innsyn, retting og sletting ved henvendelse til den behandlingsansvarlige. Den registrerte retter selv egne statuser fra i dag og fremover. Rutinene lages i #671, punkt 3 |
| Vurdering av personvernkonsekvenser (DPIA) | Ikke påkrevd (Peder 7.12.2026). Ingen særlige kategorier, ingen overvåking eller profilering, ingen automatiserte avgjørelser (et vaktforslag publiseres bare av en planlegger), og liten skala (ett fagmiljø). Ansatte regnes som sårbare registrerte, men det er ett kriterium, og ett alene utløser normalt ikke plikten |

**Avtalene** er kartlagt og vurdert for hele plattformen i
[databehandlere.md](databehandlere.md) (7.12.2026). For kalenderen: Supabases
og Vercels databehandleravtaler gjelder alt (Vercel fordi kontoen har
Pro-planen), push-tjenestene er mottakere av krypterte, nøytrale varsler
(ikke i Firefox), og
KI-agentene henter ikke kalenderdata, så det trengs ingen avtale med
leverandørene av dem. Ingen nye avtaler må inngås. Peder bekreftet dette 7.12.2026
([databehandlere.md](databehandlere.md) §5, §2.4 nr. 10). Ingen avtaledokumenter legges
i repoet.

**Følges ellers opp i #671:** å føre denne delen over i den samlede
oversikten, og rutinene for innsyn, retting, sletting og avvik. OUS'
personvernombud orienteres ikke (Peder 7.12.2026, §2.4, nr. 7).
