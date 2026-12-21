# Personal: automatisk sletting etter oppbevaringstiden

**Status 21.12.2026:** plan, ikke bygd. Fristen for byggingen er 1.6.2027 (§2). Automatisk sletting er **ikke** aktivert
i produksjonen, og planen aktiverer den ikke. Oppgaven er #754 (`ansvar:personal`).
Når ryddingen er bygd, blir dokumentet beskrivelsen av den.

Oppbevaringstidene er vedtatt (Peder 3.12.2026 for kalenderen, 4.12.2026 for
gjentakelsene og aktivitetene; [personal.md](personal.md) §3.4,
[personal-pilot.md](personal-pilot.md) §1.3 og §1.11):

- **registreringene** (kalenderen, gjentakelsene og aktivitetene): 24 måneder
  etter datoen de gjelder;
- **loggene og revisjonssporene**: 12 måneder etter at de ble skrevet;
- **kvalifikasjoner og vaktandel**: så lenge personen er medlem, deretter som
  registreringene.

Planen endrer ingen av disse. Den sier hvordan de håndheves, når, og hva som
må være på plass før noe slettes.

## 1. Når de første opplysningene når grensen

Anslått uten å lese personaltabellene i produksjonen (§3.1 i
personal-pilot.md): ut fra når tabellene og opplysningene kom inn.

| Hva | Eldste | Når grensen | Kilde |
| --- | --- | --- | --- |
| Loggene (endringsloggen, innstillingsloggen, publiseringene) | Tabellene kom i produksjonen 27.–28.11.2026 (Sandkasse, systemarkitektenes egne medlemskap) | **Tidligst ca. 27.11.2027** | Tidsstemplene på migrasjonene `20261127210000`–`20261129080000` |
| Loggene i piloten | Trinn A 3.12.2026; den gamle vaktplanen ført inn 7.12.2026 | 3.12.2027 og 7.12.2027 | personal-pilot.md §2.3 |
| Revisjonssporet for gjentakelsene og aktivitetsloggen | 4.12.2026 | 4.12.2027 | Migrasjonene `20261204140000` og `20261204160000` |
| Registreringene i piloten | Den gamle vaktplanen fra 29.6.2026 | 29.6.2026 står til og med 29.6.2028, og slettes natten til 30.6.2028 | Innføringen 7.12.2026 |

**Loggene er det som binder:** de første når grensen i slutten av november
2027, sju måneder før registreringene. Den nattlige kontrollen (§3.4) måler
den faktiske alderen fra første kjøring, så anslaget blir erstattet av tall.

## 2. Frister

| Frist | Hva | Hvem |
| --- | --- | --- |
| **1.6.2027** | **Implementeringen er ferdig:** bygd, testet, kontrollert i en egen kontrolltråd, slått sammen, og går hver natt i produksjonen som tørrkjøring (telling uten sletting) | Personal bygger; kontrolltråden kontrollerer og slår sammen (`docs/pr-kontrollstandard.md`) |
| 1.10.2027 | **Aktiveringen:** Peder har sett tellingene fra tørrkjøringen og sagt ja, og aktiverings-PR-en (§3.3) er slått sammen | Peder avgjør; Claude lager PR-en |
| 30 dager før første grense | Står aktiveringen fortsatt av, blir den nattlige kjøringen rød hver natt, og GitHub varsler eieren av repoet (§3.4) | Automatisk |
| Ca. 27.11.2027 | De første loggene når grensen | |

Fristen 1.6.2027 gir et halvt år før de første opplysningene når grensen,
kommer før sommerferien, og gir fire måneder med tellinger før aktiveringen.
Ingenting hindrer at det bygges tidligere.

## 3. Løsningen

Alt gjenbruker det som finnes: de to ryddefunksjonene for gjentakelsene og
aktivitetene, og den nattlige jobben som håndhever lagringstiden for chatten.

### 3.1 Én ryddefunksjon i databasen

`personal.rydd_oppbevaring(utfor boolean)`, `security definer`, uten rettigheter
for `anon`, `authenticated` og `service_role` (som de to som finnes). Den

1. regner grensene én gang, fra datoen i Oslo:
   `grense = (now() at time zone 'Europe/Oslo')::date - personal.oppbevaring_registreringer()`
   og `logg_grense = now() - personal.oppbevaring_logger()`. Lagringstidene står
   bare i de to funksjonene (`interval '24 months'` og `interval '12 months'`), som
   `intern.gruppechat_lagringstid()` for chatten;
2. rydder registreringene i kalenderen (`oppforinger`, `dager`, `kladdceller`);
3. kaller de ryddefunksjonene som finnes, med de samme grensene og de
   tilpasningene under: `personal.rydd_statusserier(grense, logg_grense)` og
   `personal.rydd_aktiviteter(grense, logg_grense)`;
4. rydder periodene, kvalifikasjonene, vaktandelene, loggene og til slutt
   medarbeiderne (tabellen og rekkefølgen under);
5. gir antallet slettede rader per tabell som `jsonb`, og ingenting annet: ingen
   navn, datoer for enkeltpersoner, merknader eller statuser.

Med `utfor = false` (tørrkjøring) gjør den nøyaktig det samme inne i en
deltransaksjon som rulles tilbake til slutt (`begin … exception`), og gir
antallene den ville slettet. Tørrkjøringen bruker altså den samme koden som
slettingen.

**Kalenderen, det nye:**

| Tabell | Slettes | Grense |
| --- | --- | --- |
| `oppforinger` (registreringene) | Dato før grensen | 24 mnd |
| `dager` (låsen og tellingen per dato) | Dato før grensen | 24 mnd |
| `uttrykkelige_perioder` (#951) | Med den siste registreringen med statusen i perioden (triggeren på `oppforinger`) | 24 mnd |
| `kladdceller` | Dato før grensen; en kladd uten celler som sluttet før grensen | 24 mnd |
| `endringer` (kalenderens historikk) | Skrevet før logggrensen, eller dato før grensen | 12 mnd |
| `gjenopprettinger` (#957: hvem som gjenopprettet hva, med henvisningen til tilstanden som ble valgt, uten innhold) | Skrevet før logggrensen, eller siste dato (`til`, ellers `fra`) før grensen | 12 mnd |
| `aktivitetsgjenopprettinger` (#957: merket for at en føring i aktivitetsloggen var en gjenoppretting, med henvisningen til versjonen, uten innhold og uten konto) | Med føringen i aktivitetsloggen den hører til (`on delete cascade`), som `rydd_aktiviteter` fjerner før logggrensen | 12 mnd |
| `innstillingslogg` | Skrevet før logggrensen | 12 mnd |
| `publiseringer` og `publiseringsceller` | Publisert før logggrensen | 12 mnd |
| `kvalifikasjoner` | Sluttet før grensen | 24 mnd |
| `medarbeiderperioder` og `tidligere_stillinger` | Sluttet før grensen | 24 mnd |
| `vaktandeler` | Hele raden når medarbeiderens siste medlemsperiode sluttet før grensen; ellers delene av planen som var avløst eller sluttet før grensen (den som gjaldt ved grensen, står bare så lenge medarbeideren har en medlemsperiode innenfor oppbevaringstiden) | 24 mnd |
| `medarbeidere` | En medarbeider som sluttet før grensen og som ingenting lenger peker på («Tidligere medarbeider» etter B9 og gamle avsluttede medlemskap), med pekeren i `vis_som` | 24 mnd |
| Hvem som lagret eller endret (`oppsett.lagret_av`, `kladder.opprettet_av` og `endret_av`) | Nulles når tidspunktet er før logggrensen; selve regelversjonen og kladden står | 12 mnd (Peder 7.12.2026, §6 punkt 3) |
| `vaktplanansvarlige` | Utpekinger som sluttet før grensen | 24 mnd (Peder 7.12.2026, §6 punkt 1) |
| `ferieansvarlige` (#1041) | Utpekinger som sluttet før grensen | 24 mnd (som `vaktplanansvarlige`) |
| `feriegodkjenninger` og godkjenningsvedtaket de peker på (`ferievedtak` med beslutningen godkjent, #1041) | Godkjenningen når datoen er før grensen, altså sammen med registreringen den gjelder; vedtaket når den siste datoen det gjelder (`til`), er før grensen. Hvem som godkjente og når, følger godkjenningen | 24 mnd (som registreringene; Peder 20.12.2026, §6 punkt 6) |
| `ferieavslag` og avslagsvedtaket (`ferievedtak` med beslutningen avvist), `feriebeskjeder`, `feriesaker` (#1041) | Vedtaket med alt som peker på det (`on delete cascade`) når den siste datoen det gjelder (`til`), er før logggrensen; beskjeder og saker for et godkjenningsvedtak når de er skrevet før logggrensen | 12 mnd (som historikken, personal.md §6.6) |
| `ferievurderinger`, `feriebekreftelser` (#1041) | Vurderinger av ønsker som sluttet før logggrensen; bekreftelser skrevet før logggrensen | 12 mnd |

**Tilpasning av `rydd_statusserier`:** den fjerner i dag bare deler der
`til` er satt og før grensen. En ny serie med sluttdato eller fast antall
forekomster lagres uten `til` (sluttet står i regelen, `nySerie` i
`_delt/personal/statusserier.ts`), så en avsluttet serie på for eksempel fem
ukentlige forekomster ville stått med status, merknad og medarbeider for
alltid. Funksjonen endres til å rydde etter den faktiske siste forekomsten
(`til`, ellers siste dato etter regelen, regnet som i
`personal.seriens_siste()`), mens deler som fortsatt har forekomster fra
grensen og fremover står, og revisjonssporet fortsatt følger logggrensen. Det
prøves i OPP-04.

**Rekkefølgen:** registreringene (`oppforinger`, `dager`, `kladdceller`)
først, så gjentakelsene og aktivitetene (de to funksjonene som finnes),
periodene, kvalifikasjonene og vaktandelene, så loggene, og til slutt
medarbeiderne. Registreringene går før seriene, så slettingen av en serie aldri
setter `oppforinger.serie` til null på en registrering som står (fremmednøkkelen
er `on delete set null`, og den oppdateringen ville utløst den ordinære
loggføringen og varslene). Låsene tas i den rekkefølgen kommandoene bruker
(personal-database.md), så ryddingen aldri vranglåser med en planlegger. Den
rører ingenting fra grensen og fremover: fordelingen ser 365 dager bakover og
«År»-visningen ett år, så de regnes som før.

**Vernene i databasen.** Flere utløsere hindrer i dag nettopp det ryddingen
skal gjøre, eller ville gjort ryddingen til nye opplysninger:

| Utløser | Gjør i dag ved sletting | I ryddingen |
| --- | --- | --- |
| `personal.logg_oppforing()` (`oppforinger_logg`) | Skriver en ny rad i `endringer` med hele førbildet | Skriver ingenting: ellers ville ryddingen gjenskapt de utløpte opplysningene i loggen, med en ny henvisning til medarbeideren |
| `oppforinger_varsler_slettet`, `oppforinger_klokke_slettet`, `oppforinger_serieunntak` | Varsler, dørklokke og unntak for serien | Hoppes over: ingen varsler eller ringer om dager som ryddes |
| `oppforinger_for` og kontrollene av bemanningen | Avviser endringer av tidligere dager | Slipper gjennom slettingen av dager før grensen |
| `kontroller_medarbeiderperiode()` | Avviser sletting | Slipper gjennom perioder som sluttet før grensen |
| `kontroller_vaktandel()` | Avviser endringer bakover | Slipper gjennom delene før grensen og raden etter regelen over |
| `kontroller_endring()`, `innstillingslogg_uendret`, `gjenopprettinger_uendret` (#957) og aktivitetsloggens vern, med vernet for merkene (`aktivitetsgjenopprettinger_uforanderlig`, #957) | Loggene kan ikke endres eller slettes | Slipper gjennom rader før logggrensen |

Ryddemodusen er bundet til transaksjonen, ikke til en innstilling klienten
kan sette: ryddefunksjonen fører `pg_current_xact_id()` inn i en intern tabell
(`personal.ryddinger`, som `fritaksringer`, uten rettigheter for noen rolle),
og hver utløser over slipper gjennom bare når transaksjonen står der **og**
raden er før grensen den gjelder. Alt annet, også i samme transaksjon, går
som før. Flagget `personal.rydder_aktiviteter` i `rydd_aktiviteter` (som også
vernet for merkene i `aktivitetsgjenopprettinger` leser) erstattes
av den samme mekanismen, så det bare finnes én vei forbi vernene. Ordinære
brukere og kommandoene kan aldri komme inn i ryddemodus, og det prøves
(OPP-07).

**Ryddingens eget spor:** hver aktivert kjøring legger én rad i
`personal.ryddelogg` med tidspunktet, grensene og antallet per tabell, uten
fagmiljø, medarbeider, dato for enkeltpersoner eller konto. Det viser at og
når opplysningene ble slettet, uten å gjenskape dem.

**Det som peker på en medarbeider:** en medarbeiderrad kan bare slettes når
ingen rad i `oppforinger`, `endringer`, `gjenopprettinger`, `innstillingslogg`,
`publiseringsceller`, `kladdceller`, `statusserier`, `kvalifikasjoner`,
`medarbeiderperioder`, `tidligere_stillinger` eller `vaktandeler` viser til
den. Målgruppene i aktivitetene («utvalgte medarbeidere») er lister i `jsonb`
uten fremmednøkkel, men `personal.malgruppefeil` krever at hver medarbeider
finnes, så en slettet medarbeider i en målgruppe ville gjort neste endring av
aktiviteten umulig. Derfor:

- i en målgruppe som har andre medarbeidere igjen, fjernes medarbeideren fra
  lista samtidig med raden; vedkommende har ikke sett aktiviteten siden
  medlemskapet sluttet, så ingen ser noen forskjell;
- er hen den eneste i målgruppen til en aktivitet med forekomster fra grensen
  og fremover, slettes medarbeiderraden som ellers, og målgruppen blir tom
  (Peder 7.12.2026, §6 punkt 4). En tom målgruppe gjør aktiviteten usynlig for alle unntatt eieren og den
  lokale administratoren, som kan velge en ny målgruppe eller slette den;
  `malgruppefeil` godtar en tom liste bare når den er ryddet slik, aldri ved
  en vanlig endring. Målgruppen utvides aldri, og ingen kobling til en person
  står ut over oppbevaringstiden.

Eieren og den som opprettet en aktivitet viser til kontoen, ikke til
medarbeideren, og blokkerer ingenting; de trengs for å forvalte aktiviteter
som fortsatt har forekomster, og nulles som før når kontoen slettes.

**Det som ikke ryddes etter alder:** regelinnholdet i `oppsett` (statuser,
bemanning, vekter per stilling; ingen personer, kontrollert mot
`personal.oppsettfeil`), fordi registreringene viser til versjonen de ble
lagret under; bare hvem som lagret, nulles (tabellen over). Påminnelsene og
visningsvalgene (`paaminnelser`, `vis_som`) er den enkeltes egne valg og
slettes med kontoen. Køene `varselko`, `fritaksringer` og `serieringer`
tømmes i samme transaksjon. `oppforinger.endret_av` følger registreringen.

### 3.2 Den nattlige jobben

Ryddingen legges inn i den jobben som håndhever lagringstiden for chatten
(`.github/workflows/gruppechat-lagringstid.yml`, `scripts/gruppechat-lagringstid.ts`),
som et nytt ledd i `LAGRINGSJOBBER`. Spørringene står i en egen modul
(`src/drift/personalOppbevaring.ts`), så testene kjører de samme mot
testdatabasen. Jobben gjør per ledd én skrivende spørring og én skrivebeskyttet
kontroll, skriver bare antall og alder i sammendraget, og blir rød når noe går
galt; GitHub varsler da eieren, og neste natt prøver den igjen. Jobbens navn
og innledning utvides til «lagringstid» generelt; chatleddene endres ikke.

### 3.3 Av til Peder har sagt ja

`personal.oppbevaring_aktiv()` gir `false`. Så lenge den gjør det, kaller
jobben bare tørrkjøringen. Aktiveringen er en egen, liten PR med en migrasjon
som lar den gi `true`, med grunnlaget «Peders ja <dato>» i kommentaren. Den
slås sammen først etter Peders uttrykkelige ja, og kan reverseres på samme
måte. Det som alt er slettet, kommer ikke tilbake.

### 3.4 Kontrollen og vaktposten

Kontrollen leser bare antall og alder per kategori (registreringer, logger,
perioder):

- hvor mange rader som er utløpt etter reglene i §3.1 (etter en aktivert
  kjøring skal det være 0, ellers rød kjøring, som for chatten);
- for seg: hvor mange rader som står etter grensen med en dokumentert grunn,
  om en slik grunn senere blir vedtatt (i dag ingen). De gir ikke rød
  kjøring, men står i sammendraget hver natt;
- alderen til den eldste raden, og dagene til den når grensen.

Kontrollen teller bare etter reglene som er vedtatt (§3.1 og §6) og bygd.

**Vaktposten:** står aktiveringen av, skriver sammendraget hvor mange dager det
er igjen. Fra 30 dager før de første radene når grensen blir kjøringen rød
hver natt, til aktiveringen er gjort. Dermed kan fristen ikke glemmes, selv om
dette dokumentet blir det.

### 3.5 Sikkerhetskopiene

Kopiene står på pause. Blir de slått på, oppbevares de i 7 døgn
([sikkerhetskopi-personvern.md](sikkerhetskopi-personvern.md)), så det
slettede er borte fra kopiene innen om lag 8 døgn, som for chatten.

## 4. Tester

Syntetiske fagmiljøer og medarbeidere, i testdatabasen
(`supabase/tests` og vitest, som `personalpilotaktiviteter.test.ts`):

| ID | Prøver |
| --- | --- |
| OPP-01 | Tørrkjøringen gir de riktige antallene og endrer ingenting |
| OPP-02 | Aktivert kjøring gir sluttresultatet i §3.1, tabell for tabell: radene før grensene er borte, alt på eller etter grensen står uendret (datoen før, på og etter grensen, også midnatt i Oslo og 29. februar), og alle fremmednøkler holder |
| OPP-03 | Ryddingen skriver ingen ny rad i `endringer`, `innstillingslogg`, aktivitetsloggen eller revisjonssporet for seriene, legger ingenting i varselkøen og ringer ingen dørklokke; den eneste nye raden er den i `ryddelogg`, uten personopplysninger. En ny kjøring samme natt sletter ingenting |
| OPP-04 | Gjentakelser: en serie med fast antall og en med sluttdato, begge slutt før grensen, forsvinner med deler, unntak og medarbeiderkobling; en pågående serie og en med siste forekomst etter grensen står, og revisjonssporet følger logggrensen. Aktiviteter: en serie som fortsetter, beholder revisjonen og regnes ikke ut på nytt bakover (A-AKT-07) |
| OPP-05 | Fordelingen, vaktbelastningen og «År»-visningen er de samme før og etter for dagene innenfor grensen |
| OPP-06 | En «Tidligere medarbeider» (B9) og en som sluttet før grensen med ordinær vaktandel, forsvinner med vaktandelen når ingenting annet peker på dem; en aktiv medarbeider aldri. En utløpt medarbeider tas ut av en målgruppe med andre igjen, og aktiviteten kan endres etterpå. Som eneste i en målgruppe med fremtidige forekomster: målgruppen blir tom, aktiviteten ses bare av eieren og den lokale administratoren, og en vanlig endring godtar fortsatt ikke en tom liste. En utpeking som vaktplanansvarlig som sluttet før grensen, er borte; en pågående står |
| OPP-07 | Utenfor ryddingen gjelder vernene som før: loggene, tidligere dager, periodene og vaktandelen kan ikke endres, også når en klient setter en hvilken som helst innstilling; i ryddingen slipper de bare gjennom rader før grensen. Registreringer, endringer og varsler fra grensen og fremover i samme transaksjon loggføres og varsles som før |
| OPP-08 | Ingen rettigheter for `anon`, `authenticated` eller `service_role`; svaret har bare antall |
| OPP-09 | Kontrollen og vaktposten: grønn før de 30 dagene, rød innenfor dem når aktiveringen er av, grønn når den er på og ingenting utløpt står igjen; rader som står med en dokumentert grunn, telles for seg og gjør den ikke rød |
| OPP-10 | Publisering og tilbaketrekking virker etter en rydding |
| OPP-11 | Ingen andre fagmiljøer påvirkes av grenser regnet for ett (grensene er felles, men testen har fagmiljøer på begge sider) |
| OPP-12 | Det som skal stå, står: regelversjonene registreringene viser til, med `lagret_av` nullet etter logggrensen; aktive aktiviteter med eier og målgruppe; en serie som fortsetter. Ingen utløpt personkobling står uten en av grunnene i §3.1 |
| OPP-13 | Gjenopprettingene (#957): rader skrevet før logggrensen eller med siste dato før grensen er borte, de andre står uendret; vernet slipper bare gjennom i ryddingen; en rad hindrer ikke at medarbeideren den gjelder, ryddes når alt annet er borte; endringshistorikken i appen viser det som står igjen, uten feil (en gjenoppretting uten rad vises som en vanlig endring). Merket for en gjenoppretting av en aktivitet er borte med føringen det hører til, og står ellers (prøvd alt nå i `aktivitetshistorikk.db.test.ts`) |

## 5. Gjennomføringen

1. **Denne planen** (#754): slått sammen 7.12.2026 (PR #756). Ingen kode.
2. **Implementerings-PR** (senest 1.6.2027): migrasjonen med
   `personal.rydd_oppbevaring`, lagringstidene og `personal.oppbevaring_aktiv()`
   (som gir `false`), leddet i den nattlige jobben, testene i §4, og
   personal-database.md og personal-pilot.md §1.3 og §1.11 oppdatert. Én
   endringsloggføring for systemarkitekter, uten varsel. Ingen data slettes.
3. **Tørrkjøring** hver natt fra sammenslåingen. Claude ser på sammendraget
   etter første kjøring og retter avvik.
4. **Aktiverings-PR** (senest 1.10.2027), etter Peders ja.
5. **Første aktiverte kjøring:** Claude kontrollerer sammendraget neste dag
   (bare antall og alder) og fører datoen inn her og i personal-pilot.md §1.3.

## 6. Avgjørelser

Peder fulgte 7.12.2026 anbefalingene i alle punktene:

1. **Vaktplanansvarlige** (hvem, fra og til, hvem som utpekte), som ikke var
   nevnt i oppbevaringstidene: som kvalifikasjonene, slettet 24 måneder etter
   at utpekingen sluttet.
2. **Tilgangsloggen** er felles (Nanomol Dev) og endres ikke her. Den har
   bryterendringene og utpekingene for Personal, men er ikke del av de
   vedtatte tidene. Skal den få en oppbevaringstid, er det en sak for Dev.
3. **Hvem som lagret regeloppsettet og kladden** (`lagret_av`,
   `opprettet_av`, `endret_av`): som loggene, nullet etter 12 måneder, mens
   regelinnholdet og kladden står.
4. **En tidligere medarbeider som eneste i målgruppen** til en aktivitet med
   forekomster fra grensen og fremover (for eksempel en serie uten slutt):
   koblingen slettes etter 24 måneder som ellers, og målgruppen blir tom, så
   aktiviteten bare ses av eieren og den lokale administratoren (§3.1).
   Målgruppen utvides aldri, og ingen kobling til en person står ut over
   oppbevaringstiden.
5. **Trinn B** krever bare at slettingen er planlagt (personal-pilot.md §2.4,
   punkt 3). Denne planen oppfyller det når den er slått sammen.
6. **Feriegodkjenningene** (Peder 20.12.2026, #1115 spørsmål 8, etter
   revisjonen #1072): godkjenningen har samme frist som registreringen den
   gjelder, 24 måneder. Med 12 måneder ville en feriedag mistet haken ett år
   før den selv ble slettet og sett ut som «Ferie uten ledergodkjenning» i
   mellomtiden. Avslagene, som er de mest følsomme, har en egen linje og
   slettes etter 12 måneder som før. Hvem som godkjente og når, er en del
   av godkjenningen og følger den.

Aktiveringen av slettingen i produksjonen krever fortsatt Peders eget ja (§3.3).
