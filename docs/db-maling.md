# Databasemåling

Skånsomme, sammenlignbare målinger av produksjonsdatabasen (Supabase-prosjektet
`jfzqowsmjtthpbipnxnf`). De skal vise om svartid, feilrate, swap, disk-I/O og
midlertidige filer blir bedre, og skille effekten av tre ting som ellers lett
blandes: mindre QA-trafikk mot produksjon, SQL-endringer og en eventuell
oppgradering av kapasiteten. Bakgrunnen er Supabase-varselet om disk-I/O-budsjettet
6.11.2026.

Målingen overvåker også plassen, og varsler systemarkitektene i appen før
databasen blir full («Plassen og varslene»).

Ingen belastningstest: målingen kaller ikke appen, og den endrer ingenting
utenom sin egen historikk og varslene.

## Slik kjører den

- Arbeidsflyten `.github/workflows/db-maling.yml` måler hver tredje time (og
  kan startes for hånd), bare fra `main`, med `SUPABASE_ACCESS_TOKEN` fra miljøet
  `produksjon`.
- Hver måling legges som én JSON-linje i historikken, som lagres komprimert
  som driftsfilen `db-malinger.jsonl.gz` i `intern.driftsfiler`
  (`src/drift/driftslager.ts`). Bare arbeidsflytene skriver der, med
  tilgangstokenet; verken appen, API-et eller tjenesterollen når tabellen.
  Historikken ligger ikke som artefakt eller i sammendraget, fordi alle kan se
  dem i et offentlig repo, og ikke i Git: ingenting pushes, så målingene
  utløser verken CI eller noen utrulling i Vercel. Loggen fra kjøringen sier
  bare at målingen er lagret. Kan historikken ikke leses, stopper målingen i
  stedet for å begynne på nytt, og en ny historikk lages aldri over en som
  finnes.
- Rapporten lages fra en hvilken som helst økt med tilgangstokenet. Den leser
  bare, med den skrivebeskyttede spørringen i Management API. I en agentøkt
  setter proxyen inn tokenet: gi `SUPABASE_ACCESS_TOKEN` en vilkårlig verdi,
  og få Node til å gå gjennom proxyen (`NODE_USE_ENV_PROXY=1`; ellers svarer
  API-et 401):

  ```
  NODE_USE_ENV_PROXY=1 SUPABASE_ACCESS_TOKEN=x npm run -s db:maling -- rapport
  ```

  `--historikk <fil.jsonl>` kan gis flere ganger, til `rapport` og `maling`;
  målingene i filene slås sammen med historikken (én per tidspunkt).
  Målingene fra før arbeidsflyten kom på plass (fra 6.11.2026) ligger i
  prosjektets delte mappe, `database/db-malinger.jsonl`.
- `npm run -s db:maling -- maling` tar én måling for hånd og lagrer den.
  Det skriver i produksjonen, så det gjøres av arbeidsflyten
  (*Run workflow*), ikke fra en økt.
- Historikken har målingene fra de siste 120 døgnene (`BEVARES_DOGN`), om lag
  2 MB komprimert; den skrives på nytt ved hver måling. Fram til 21.12.2026 lå
  den som artefaktet `db-malinger` i hver kjøring; de kjøringene er slettet
  (#1225).

## Hva en måling inneholder

Koden står i `scripts/db-maling.ts` (innhenting) og `src/drift/dbmaling.ts`
(utregning og rapport).

| Del | Kilde | Kostnad |
|---|---|---|
| Swap inn/ut, store sidefeil, disk-operasjoner og -MB (alle disker), ledig minne, swap i bruk, oppstartstid, prosessortid (arbeid, tatt av andre på den delte maskinen, vent på disk, ledig) | Maskinens Prometheus-metrikker (`/customer/v1/privileged/metrics`) | Ett HTTP-kall |
| Midlertidige filer (temp) | Samme metrikker (`pg_stat_database`) | – |
| Databasestørrelse (summen Supabase måler mot kvoten), siste migrering, tilkoblinger siden oppstart, og per RPC-funksjon: kall, tid, raskeste og tregeste kall, kvadratsum av kalltidene (til standardavviket), buffere og temp | Én skrivebeskyttet spørring mot katalogen, `pg_stat_database` og `pg_stat_statements` | Leser ingen tabeller |
| De planlagte jobbene (pg_cron): plan, kjøringer og mislykkede kjøringer siste døgn og siste 30 døgn, siste mislykkede, lengste kjøring | Én skrivebeskyttet spørring mot `cron.job` og `cron.job_run_details` | Noen hundre loggrader |
| Kall, 5xx, automatisert trafikk (HeadlessChrome/Playwright), p50/p95 per RPC, tidsavbrudd | Loggene (ClickHouse via Management API) | Går ikke mot databasen |
| Fordelingen av plassen (skjemaene, tabellene over 1 MB, filområdet) og antallet fagsider og kurateringer; bare i den første målingen hvert døgn | Én skrivebeskyttet spørring mot katalogen og noen små tellinger | Leser ingen store tabeller |
| Kapasitet (nano, micro, …) | `billing/addons` | – |

Tellerne vokser fra maskinen startet. Rapporten regner forskjellen mellom to
målinger på rad og hopper over et par der maskinen har startet på nytt mellom
dem. Trafikken telles fra der forrige måling sluttet og fram til ti minutter
før nå, fordi loggene kommer fram med litt forsinkelse.

## Slik leses rapporten

- **Fase** er kapasitet × siste migrering. En oppgradering eller en ny
  migrering (for eksempel SQL-optimaliseringen) starter en ny fase, så hver
  endring får sine egne snitt.
- **Rolig drift** er perioder med under 100 API-kall i timen. Swap, sidefeil og
  IOPS i rolig drift viser grunnlasten uavhengig av trafikk; det er der en
  oppgradering skal synes.
- **QA-trafikk** synes i *Kall/t* og *Automatisert* (andelen kall fra
  automatiserte nettlesere). Sammenlign perioder med og uten slik trafikk innen
  samme fase.
- **SQL-endringer** synes i *ms · MB/kall* for `les_stoff` og
  `les_stoffer_utvalg` (snittid og midlertidige filer per vellykket kall). De er normalisert per
  kall, så de påvirkes lite av hvor mye trafikk det var.
- **Funksjoner** viser de tjue funksjonene som har brukt mest databasetid de
  siste sju døgnene, uten noen liste som må vedlikeholdes (lesefunksjonene
  for fagsidene og interaksjonene står alltid når de har kall,
  `FASTE_FUNKSJONER`): kall, sum, snitt,
  standardavvik, raskeste og tregeste kall, buffere og temp per kall, p95 og
  5xx i API-et, og snittet de sju døgnene før. Raskeste og tregeste kall
  gjelder siden statistikken sist ble nullstilt (som regel siden databasen
  startet), ikke de sju døgnene; de kan ikke regnes per periode. Effekten av en
  SQL-endring leses ved å sammenligne *Snitt ms* med *Snitt ms før* uka etter
  utrullingen.
  *Buffere/kall* sier hvor mye arbeid kallet gjør uavhengig av hvor travel
  maskinen var: faller snittet uten at buffere per kall faller, var det
  maskinen og ikke SQL-en som ble raskere. En funksjon som bare feiler, står
  med 5xx og p95, men uten tid.
- **Nye tilkoblinger/t** er databaseprosesser som er startet. Hver er «kald»
  (se under). **Prosessor** viser andelen av prosessortiden som gikk til
  arbeid, ble tatt av andre på den delte maskinen, og sto i vent på disk.
  Høy *tatt av andre* betyr at maskinen strupes; høy *diskvent* sammen med
  swap betyr minnepress.
- **Planlagte jobber** viser hver jobb i databasen med kjøringer og
  mislykkede kjøringer. Linjen over tabellen sier fra med uthevet skrift når
  noe ikke lyktes det siste døgnet. Se «Planlagte jobber» under.

## Plassen og varslene

Gratisplanen gir 500 MB for alle databasene i prosjektet til sammen, regnet som
snittet per døgn (#1286, Peder 26.12.2026: ingen oppgradering, og minst 100 MB
margin i vanlig drift). `src/drift/databaseplass.ts` følger med på det, uten egen
jobb: den bygger på målingen hver tredje time.

Systemarkitektene får et varsel i bjella (kategorien `drift`,
`docs/varsler.md`) når:

| Varsel | Når | Gjentas |
|---|---|---|
| Databasen bruker over 400 MB | De to siste målingene er over, så en kort topp ikke varsler | Hver 30. dag |
| Databasen er snart full, over 450 MB | Som over. Teksten sier at noe må gjøres nå, og fra 500 MB at grensen er passert, og kjøringen blir rød, så eieren av repoet også får e-post | Hver uke |
| Uvanlig vekst | 25 MB eller mer på en uke, regnet av det laveste hver 24. time bakover fra målingen, så synker og nattens opprydding ikke teller | Hver 14. dag |
| Disken er hardt belastet | Over 250 operasjoner i sekundet i snitt over et døgn, som er det maskinen tåler over tid | Hver 14. dag |

Varslene om plassen sier hvor mye som er brukt, når grensen nås med veksten nå, og
hvilken del som har vokst mest. Målingen fører hva som er sendt (`varslet`), så
det samme ikke kommer hver tredje time. Feiler sendingen, blir kjøringen rød,
og neste måling prøver igjen. Grensene står i `NIVAER`, `VEKST` og `DISK`.

Rapporten («Plassen») viser i tillegg veksten per 30 døgn, hver del med endringen
siste 28 døgn, netto vekst per ny fagside (fagsidene, kurateringene og
bivirkningene til sammen) når det er kommet minst fem nye, og hvor mye av
filområdet (1 GB) kurateringsarkivet bruker. Kopilageret i Backblaze følges av
sikkerhetskopien selv, som varsler ved 70 % av de 10 GB som er gratis
(`KVOTER`, `docs/drift-gjenoppretting.md`).

### Hvor stor databasen blir (målt 28.12.2026)

Etter opprydding, pakking og arkivering brukte databasen 254 MB, mot 515 MB
25.12.2026, med det samme innholdet:

| Tiltak | Før, MB | Etter, MB |
|---|---|---|
| Kurateringene: ledig plass pakket, og avsluttede kurateringer i arkivet (#1282, #1288) | 146 | 24 |
| FEST: like grupper én gang, uten hjelpetabeller (#1287) | 88 | 50 |
| Fagsidene: kildekoblingene én gang (#1290) | 111 | 97 |
| Bivirkningene: mindre indekser (#1290) | 16 | 9 |

Kolonnen «Før» er fra 26.12.2026, da databasen var 434 MB; de første 81 MB var
ledig plass i flere tabeller, pakket natten før.

Det som er igjen, deler seg slik:

| Del | MB | Vokser med |
|---|---|---|
| Fast: FEST, Farmakologiportalen, systemkatalogen, databasene Supabase selv har | 102 | Omtrent ikke |
| Fagsidene slik de er nå: kort, kilder, bivirkninger, siste revisjon | 86 | 0,58 MB per fagside |
| Historikken: eldre revisjoner, og kommentarer, vurderinger og hendelser i kurateringene | 45 | 0,06 MB per kuratering |
| Personal, innlogging, logger, listen over migrasjoner | 21 | Om lag 1–2 MB i måneden |

En ny fagside med den første kurateringen koster altså om lag 0,64 MB, litt over
delmålet på 0,5. Resten er nesten bare selve innholdet, to ganger (arbeidskopien
og den publiserte) og i revisjonen det kom fra.

Fremskrivningen, med 3 kurateringer per ny side og med 5,4, som er snittet så
langt. Den tar med 5, 10 og 15–20 MB for det som vokser med tiden:

| Publiserte fagsider | 3 per side, MB | 5,4 per side, MB |
|---|---|---|
| 148 (målt) | 254 | 254 |
| 200 | 300 | 305 |
| 250 | 340 | 355 |
| 300 | 385 | 405 |

En kuratering ligger i databasen til den er ryddet og arkivert, tre til fire
døgn etter at den er avsluttet. En uke med mange kurateringer gir derfor
30–50 MB på toppen, og en ny FEST-utgave om lag 5 MB for en kort tid. Med 300 sider blir
toppene 420–460 MB: under grensen, men over varselet på 400.

Trengs mer plass, er det neste tiltaket kommentarene og hendelsene i avsluttede
kurateringer (17 MB nå, om lag det dobbelte ved 300 sider; se «Vurdert og latt
være»). Arkivet i filområdet brukte 38 MB for 624 kurateringer, om lag 0,06 MB
hver, så 1 GB rekker til over 15 000.

### Prinsipper for det som lagres

Gjelder for alt nytt som lagrer noe (#1280, Peder 26.12.2026):

1. **Én gang.** Innhold som er likt i to tilstander eller versjoner, lagres én
   gang, og det som kan regnes ut, lagres ikke med mindre målinger viser at det
   trengs.
2. **En frist fra første dag.** Logger, køer, mellomlager og målinger får en
   lagringstid i samme PR som tabellen, og en rydding i den nattlige
   lagringstidsjobben (`LAGRINGSJOBBER`) eller i funksjonen som skriver. Reglene for
   personopplysninger står i sine egne dokumenter og endres ikke av hensyn til
   plassen.
3. **Avsluttet arbeid flyttes ut.** Stort innhold ingen arbeider i lenger, flyttes
   til et arkiv (`docs/kurateringsgrener.md`, «Arkivet»); databasen beholder
   nøkkeltall, historikk og en henvisning. Et arkiv er ikke en
   sikkerhetskopi, og innholdet fjernes først når arkivet er lest tilbake.
4. **Skriv bare det som er endret.** En synk som skriver om uendrede rader, dobler
   tabellen til den pakkes, og belaster disken.
5. **En indeks skal være i bruk.** Lange tekster indekseres med en hash.

## Planlagte jobber

Databasen kjører noen faste jobber selv (pg_cron): klokken for enhetsvarslene
hvert minutt, og ryddejobber hver time eller natt. pg_cron fører hver kjøring i
`cron.job_run_details` og rydder aldri selv. `intern.rydd_jobblogg()` gjør det
for alle jobbene, kalt av varselklokken én gang i timen:

- en vellykket kjøring slettes etter et døgn;
- en kjøring som ikke lyktes, står i 30 døgn, så den rekker å bli sett.

En ny jobb trenger derfor ingen egen rydding, og tabellen i rapporten viser
den uten at noe må legges til. En mislykket kjøring med meldingen
`job startup timeout` betyr at databasen ikke klarte å starte en prosess for
jobben i tide; det er samme overbelastning som gir de lange svartidene
(under), ikke en feil i jobben. Fram til 20.12.2026 var det to slike, begge
for `mobilinnlogging-rydd`. Jobben går hvert femte minutt, så ett tapt løp
har ingen følger. Feiler en jobb gjentatte ganger, eller med en annen
melding, skal årsaken finnes.

## Hvorfor svartidene spriker (målt 20.12.2026)

Raskeste kall er som på en utviklermaskin (0,4–10 ms), snittet er 50–300 ms for
funksjoner som gjør lite, og de tregeste kallene ligger rett under
tidsgrensen på 8 s. Målt med bare lesing av statistikk og logger (#1077):

1. **Kalde tilkoblinger.** PostgREST lukker tilkoblinger som har stått ubrukt
   i 30 s (`db_pool_max_idletime`; kan ikke endres hos Supabase, bare
   `db_pool`, antallet). Appens statusrunde går hvert femte minutt, så nesten
   hver runde starter nye databaseprosesser, og alle kallene i runden gjør det
   samtidig. En ny prosess må logge inn og lese katalogen før den gjør noe.
   Et døgn i loggene: 34 % av kallene kom etter minst 30 s stillhet. De fire
   letteste funksjonene hadde da en median på 248 ms i API-et, mot 55 ms når
   det nettopp hadde vært trafikk. Bufferoppslag per kall i produksjonen ligger
   mellom varm og kald prosess lokalt. Databasen har fått 449 000 tilkoblinger
   på 45 døgn, om lag 10 000 i døgnet, også fra de planlagte jobbene (én ny
   prosess per kjøring).
2. **Flere tunge kall samtidig.** De lange halene kommer ikke når det er
   stille, men når flere kall går samtidig: 90-prosentilen var 6,9 s når det
   hadde vært fire eller flere kall de siste 30 sekundene, mot 1,4 s etter
   stillhet. Maskinen har to delte kjerner og 453 MB minne, veksler til disk
   hele tiden, og noen få funksjoner er tunge (`les_stoff`, `les_stoffer`,
   `les_kommentarer`, kurateringskøen). Mens én av dem går, venter de små.
3. **Ikke disken, og ikke prosessoren når det er stille.** Funksjonene leser
   under to blokker fra disk per kall (resten ligger i delt minne), og en ren
   regneprøve tar 53 ms i produksjonen mot 28 ms lokalt.

Følgene: færre kall per runde gir mer enn raskere SQL i hvert kall (ett kall
er én kald start, åtte kall er åtte samtidig), de tunge funksjonene bør gjøres
lettere eller kalles sjeldnere, og en funksjon som kalles per rad, skal ikke
planlegges på nytt hver gang (`supabase/AGENTS.md`).

To ting som så mistenkelige ut, men ikke er årsaken:

- **Midlertidige filer:** 802 GB siden oppstart, men bare 22 GB kan spores til
  setninger i `pg_stat_statements`. Størst av dem er sikkerhetskopiens
  kontrollsummer om natten (0,4–0,8 GB og 30–70 s per tabell) og `les_stoffer`
  (52 MB per kall). Resten skrives jevnt, to–tre filer i minuttet på om lag
  11 MB, også når ingen bruker appen. Det er størrelsen på én lesing av
  `pg_stat_statements`, som har 4 800 setninger og 13 MB tekst, mens `work_mem`
  er 2 MB; sannsynlig kilde er Supabases egen overvåking, som ikke fører sine
  egne setninger. Filene slettes med en gang og når sjelden disken.
  Målingen her skriver 7–15 MB på samme måte hver tredje time.
- **Sanntidstjenesten** (`realtime.list_changes`): 1,4 millioner kall, men
  6,7 ms i snitt og jevnt fordelt, under 0,3 % av én kjerne.

## Ledig plass

Postgres gir ikke plassen etter slettede og utskiftede rader tilbake av seg
selv. Den blir ledig inne i tabellen og brukes av nye rader, men teller med i
de 500 MB til tabellen pakkes (`vacuum full`). Skrives alle radene i en tabell
på nytt, blir den for eksempel omtrent dobbelt så stor som innholdet.
FEST-hentingen skriver derfor bare radene som er endret, og laster bare inn dem
(docs/legemiddeldata.md, «Slik synkroniseringen går»).

Den nattlige lagringstidsjobben (`gruppechat-lagringstid.yml`,
`src/drift/tabellpakking.ts`) pakker derfor tabellene der mye er ledig: de to
store i kurateringsgrenene over 10 MB, og ellers en tabell der både minst 3 MB
og minst en tredel er ledig. Kandidatene finnes i databasens egen statistikk
uten å lese tabellene, og en tabell pakkes først når en nøyaktig måling av den
sier det samme, så den ikke skrives på nytt natt etter natt på et anslag som
bommer. Innholdet endres ikke. Kjøringens sammendrag («Plassen i databasen»)
viser størrelsene.

**Målt 25.12.2026 (#1280):** 474 MB, og 488 MB med Supabases egne databaser.
Fem tabeller hadde til sammen om lag 70 MB ledig: FEST-interaksjonene,
pakningene, merkevarene, endringsloggen for kildene og analysene fra
Farmakologiportalen. Hoppet til 513 MB dagen før var en FEST-henting som ble
avbrutt på tidsgrensen; radene den la i mellomlageret, ble borte ved neste synk.

## Vurdert og latt være (26.12.2026, #1285)

Dette tar plass, men gir for lite igjen for det det koster. Se her før noen av
dem foreslås på nytt:

- **Én rad i stedet for to for like arbeidskopier i `innholdselementer`** (om lag
  13 MB), slik koblingene er lagret. De unike indeksene håndhever regler i
  arbeidskopien (som at et kort bare står én gang på siden), og reglene måtte da
  vært bygget på nytt i funksjonene som skriver. Det samme for `referanser` og
  `objekttilstander` (om lag 2 MB hver).
- **Eldre revisjoner av fagsidene ut til arkivet** (om lag 4 MB). Historikken og
  sammenligningen av versjoner leser dem, og den siste revisjonen må uansett stå.
- **Kommentarene og hendelsene i avsluttede kurateringer til arkivet** (om lag
  17 MB 28.12.2026). De er sporet etter faglige vurderinger og søkes i på tvers av
  kurateringene. Kan tas senere om plassen trengs.
- **Bivirkningstabellene** beholdes; bare de unike indeksene er gjort mindre
  (en hash av teksten i stedet for hele teksten).

## Hva som belaster disken (målt 25.12.2026, #1280)

95 % av lesingen er på systemdisken, ikke databasens egen: maskinen har så lite
minne at det delte minnet ligger delvis på disk. Da koster **hver blokk en
spørring går gjennom**, også når Postgres selv sier at den kom fra minnet, og
hver ny forbindelse koster 2 000–4 000 blokker før den gjør noe nytte. Se etter
blokker per kall (`shared_blks_hit` + `shared_blks_read`), ikke bare tid.

Natten 24.–25.12. brukte agentene i kurateringsgrenene 5 400 kall og 51 minutter
databasetid. `les` (hele grenen) sto for 44 % av tiden, og over halvparten av de
kallene kom under fem sekunder etter det forrige `les`. Tiltakene: agentklienten
gjenbruker en uendret gren (`src/kuratorprotokoll/grenlager.ts`), og lagringen og
publiseringen leser ikke lenger hele koblingstabellen for referansene.

## Begrensninger

- Spørringer som avbrytes på tidsgrense, mangler i `pg_stat_statements`. De
  synes bare som *5xx*, *p95* og *Tidsavbrudd*.
- `pg_stat_statements` og tellerne nullstilles ved omstart; den første perioden
  etter en omstart (også etter en oppgradering) mangler derfor.
- Supabase viser ikke selve I/O-budsjettet i API-et; IOPS og MB/s er det
  nærmeste. Nano har en grunnkvote på om lag 250 IOPS og 43 Mbit/s, Micro om
  lag det dobbelte (`billing/addons` viser `baseline_disk_io_mbs`).
- Loggspørringene kan ikke se mer enn 24 timer tilbake per måling. Har
  arbeidsflyten stått stille lenger, begynner neste måling et nytt vindu på tre
  timer.
