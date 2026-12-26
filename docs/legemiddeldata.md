# Legemiddeldata fra offentlige kilder

Leses når noe som har med preparater, virkestoff, pakninger eller andre
legemiddelgrunndata på fagsidene å gjøre skal endres. Farmakogenetikken fra
CYPinfo følger det samme mønsteret og står i `docs/cypinfo-integrasjon.md`
(CPIC og ClinPGx er avviklet). Her står hvilke kilder som finnes, hva de
faktisk inneholder, og hvilke valg OUSFAR har gjort.

Kartleggingen bygger på faktiske svar og filer hentet 23.09.2026, ikke på
dokumentasjonen alene. Tallene under er fra FEST-filen publisert 11.09.2026
(`HentetDato` 2026-09-08).

## Kildene

| Kilde | Hvem | Tilgang | Grunnlag | Brukes |
| --- | --- | --- | --- | --- |
| **FEST**, nedlastbar fil | DMP | Åpen, uten nøkkel | Primærkilden | **Ja, som eneste kilde nå** |
| FEST, webtjeneste (WCF/SOAP) | DMP / NHN | Åpen på internett | Samme data som filen, også inkrementelt | Nei |
| **HAPI** `api.helsedirektoratet.no/legemidler` | Helsedirektoratet | Abonnementsnøkkel (`Ocp-Apim-Subscription-Key`), egen registrering | «I all hovedsak hentet fra FEST» | Nei |
| **DMP FHIR-tjenesten** `api.legemiddelverket.no/fhir-r4` | DMP | Nøkkel etter skriftlig søknad til fest@dmp.no (org.nr., formål, miljø) | Samme grunndata som FEST, i FHIR R4 / ISO IDMP | Nei, mulig senere |

Kontrollert 23.09.2026:

- `fest251.zip` lastes ned uten innlogging fra
  `https://www.dmp.no/globalassets/documents/om-oss/distribusjon-av-legemiddeldata/fest/festfiler/fest251.zip`
  (14 MB, én XML-fil på 118 MB). Serveren gir `ETag` og `Last-Modified`.
- HAPI svarer `401 Access denied due to missing subscription key` på
  `/legemidler/...`. API-katalogen i utviklerportalen er bare synlig etter
  innlogging.
- FHIR-tjenesten svarer `401` av samme grunn. Tilgang gis av DMP etter
  søknad.

**Valget.** FEST-filen dekker alt OUSFAR trenger nå, er åpen, er den kilden
de to andre bygger på, og DMP krever uansett at systemer kan laste inn et helt
uttrekk på nytt. HAPI gir ingen legemiddeldata utover FEST og ville bare lagt
til en nøkkel og et mellomledd. FHIR-tjenesten har noe FEST ikke har, se
[Hull og begrensninger](#hull-og-begrensninger), men ingenting OUSFAR trenger
nå. Den kan tas inn senere som et tillegg uten å endre koblingene, siden den
har kryssreferanser til FEST-ID-ene.

Vi bruker **rekvirentuttrekket** (`fest251.zip`): legemidler til mennesker,
pluss næringsmidler og forbruksmateriell som vi ikke tar inn.
Institusjonsuttrekket (`fest251_inst.zip`) har i tillegg varer til
internforordning på sykehus. Det kan byttes inn senere hvis det viser seg
nyttig.

## Lisens og kildeangivelse

FEST er lagt ut under **Norsk lisens for offentlige data (NLOD)**. Dataene kan
brukes fritt, men kilden skal oppgis. Fagsidene har derfor FEST som en
nummerert referanse («FEST – Forskrivnings- og ekspedisjonsstøtte ·
Direktoratet for medisinske produkter») i referansefeltet ved alt som kommer
derfra, med datoen for uttrekket og siste vellykkede kontroll ved siden av.
Referansen er automatisk og kan ikke redigeres (se «Automatiske referanser» i
`docs/faginnhold.md`).

DMP tar ikke ansvar for integrasjoner av FEST. Brukeren av dataene skal:

- alltid bruke siste versjon;
- kunne laste inn et fullt uttrekk på nytt;
- følge med på driftsmeldingene.

## Oppdatering

- FEST publiseres før den 1. og 15. i hver måned, og av og til ekstraordinært.
  Filen er tilgjengelig dagen etter publisering. Hver oppføring har et
  `Tidspunkt` for når den sist ble endret.
- Filen er et **fullt uttrekk**. Alle oppføringene har status `A` (aktiv). En
  oppføring som er borte fra en ny fil, er utgått.
- OUSFAR ser etter ny fil hver natt. Er filen uendret (samme `ETag`), gjøres
  ingenting mer.

### Slik synkroniseringen går

- Vercel kaller `/api/legemiddeldata-synk` hver natt (`vercel.json`). Jobben
  står i `src/legemiddeldata/`: `fest.ts` leser filen, `zip.ts` pakker den ut,
  `synk.ts` styrer kjøringen, `lager.ts` snakker med databasen og
  `endepunkt.ts` er inngangen fra Vercel.
- Dataene ligger i skjemaet `legemiddeldata`, som ingen API-rolle når direkte.
  Skriving går gjennom funksjonene `legemiddeldata_*`, som bare den hemmelige
  nøkkelen kan kalle. Fagsidene leser med `les_legemidler` og
  `les_sideinteraksjoner`, søket i hele
  kunnskapsbasen bare navnene med `les_preparatsok` og `les_interaksjonssok`
  (se `docs/faginnhold.md`), og `legemiddeldata_status` viser de siste
  kjøringene.
- Et uttrekk lastes først inn i et mellomlager og byttes så inn i én
  transaksjon. Nye rader legges til, endrede oppdateres, og rader som er borte,
  merkes som utgått, men slettes ikke. Rader som er like som før, skrives ikke
  på nytt (`20261207063000_fest_bytter_bare_endrede_rader`): før ble alle de om
  lag 49 000 radene skrevet ved hver ny fil, med indeksene og WAL-en det
  fører med seg. `sist_sett_synk` er derfor den siste kjøringen som skrev
  raden; hva som er borte, avgjøres av mellomlageret. Et uttrekk som har under 80 % av radene
  for en type, eller samme ID to ganger, avvises, og da endres ingenting.
  Mellomlageret får bare innholdet i postene som er nye eller endret (vanligvis
  noen få hundre). De andre legges inn med ID-en alene, som er nok til å se hva
  som er utgått. En kjøring som blir avbrutt uten å få ryddet, etterlater derfor
  om lag 5 MB, ikke 45, og neste kjøring fjerner det. Det samme gjelder en avkuttet
  nedlasting, en fil som ikke kan leses, og en fil som ikke består
  [strukturkontrollen](#strukturkontrollen). Da viser sidene det som var der
  fra før, mellomlageret tømmes, og kjøringen logges som feilet med grunnen.
- En administrator kan be om en henting med «Hent på nytt» i «Datakilder»
  (`POST /api/legemiddeldata-synk` med sin egen innlogging; serveren sjekker
  `er_admin()`). Den gjør det samme som den nattlige jobben, og kjøringen
  merkes med hvem som utløste den (`utlost_av`).
- Endres måten filen leses på, økes `PARSERVERSJON` i `fest.ts`. Neste kjøring
  leser da filen på nytt selv om den er uendret.
- Vercel trenger to hemmelige innstillinger i produksjon: `SUPABASE_SECRET_KEY`
  og `CRON_SECRET`. Vercel sender `CRON_SECRET` med kallet, og alle andre kall
  avvises. Adressen til Supabase hentes fra `VITE_SUPABASE_URL`.
- API-et avbryter spørringer etter 8 sekunder, og å bytte inn et helt uttrekk
  tar lenger. Serverrollen har derfor fått en grense på 2 minutter, satt i
  migrasjonen. Den første fulle kjøringen tok om lag 24 sekunder.

### Strukturkontrollen

Antallskontrollen fanger en fil som er for liten, men ikke en fil der DMP har
gitt et felt nytt navn eller flyttet det: da blir alle postene lest, men feltet
blir stille tomt. `src/legemiddeldata/strukturvakt.ts` teller derfor, mens
filen leses, hvor stor andel av postene av hver type som har de sentrale
feltene og koblingene, og avviser uttrekket før noe byttes inn når en andel
er usannsynlig lav:

| Type | Kontroll | I dag | Krav |
| --- | --- | --- | --- |
| Virkestoff | har navn | 100 % | 90 % |
| Styrke | peker på et virkestoff, som finnes i uttrekket; har en verdi | 100 % | 90 % / 80 % |
| Merkevare | har varenavn, navn med form og styrke, legemiddelform, virkestoff | 100 % | 90 % |
| Merkevare | styrkene den peker på, finnes i uttrekket | 100 % | 90 % |
| Merkevare | har ATC-kode / reseptgruppe / administrasjonsvei | 97 / 100 / 100 % | 70 / 80 / 80 % |
| Merkevare | har opplysning om varseltrekant, ja eller nei | 31 % | 10 % |
| Pakning | har varenummer; peker på merkevarer, som finnes i uttrekket | 100 % | 90 % |
| Pakning | hører til en byttegruppe; byttegruppene finnes i uttrekket | 43 % / 100 % | 15 % / 90 % |
| Byttegruppe | har kode | 100 % | 90 % |
| Interaksjon | har relevans; to substansgrupper med stoffer | 100 % | 90 % |
| Interaksjon | har klinisk konsekvens | 100 % | 80 % |
| Ikke vurdert | har ATC-kode | 100 % | 90 % |

«I dag» er målt i produksjonskopien 26.09.2026 (FEST 08.09.2026). Tersklene er
satt godt under, så enkeltposter som mangler noe, og vanlige endringer i FEST
aldri stanser synkroniseringen; felt som ofte mangler (preparatomtale, deling,
knusing, produsent), kontrolleres ikke. En type uten poster avvises av
antallskontrollen, med dens melding.

Slår en kontroll ut, feiler hele kjøringen, som ved andre feil. Feilen sier
hvilke kontroller som slo ut, f.eks. «Strukturkontrollen stoppet
FEST-uttrekket, trolig fordi DMP har endret formen på filen: bare 0 % av de
8962 merkevarene har varenavn (krever minst 90 %). Ingenting er byttet inn.»
Den står i `legemiddeldata.synkroniseringer`, gir 502 i Vercel og vises i
«Datakilder» (`docs/datakilder.md`).

Kontrollen er et heuristisk sikkerhetsnett mot sannsynlige strukturelle brudd,
ikke en fullstendig validering av filen. Den fanger ikke:

- et felt som får ny betydning, men beholder navn og form (f.eks. en kode som
  endrer mening);
- et felt som ikke er i tabellen, når det forsvinner (f.eks. deling eller
  preparatomtale);
- at et felt forsvinner fra bare en del av postene, under tersklene;
- feil verdier i ellers riktig form.

Gjør DMP en slik endring med vilje, må lesingen i `fest.ts` endres, og da
økes `PARSERVERSJON`. Endrer en ny fil andelene varig (f.eks. at en
kobling blir sjeldnere), justeres terskelen i `strukturvakt.ts`.

### Når synkroniseringen feiler eller står stille

- Hver kjøring logges i `legemiddeldata.synkroniseringer`. `kontrollert_kl`
  i `les_legemidler` er den siste som gikk bra (`fullfort` eller `uendret`).
- Har kopien ikke vært kontrollert mot FEST på over to døgn
  (`FEST_FORELDET_ETTER_TIMER` i `src/legemiddeldata/referanser.ts`), står
  det en melding øverst i «Preparater» om at nyere endringer i FEST kan
  mangle. Da har minst én natt feilet eller ikke gått.
- En kjøring som feiler, lagrer også trinnet den stoppet i (`trinn`: kontakt,
  nedlasting, lesing eller innbytte) og om FEST ga en annen fil enn forrige
  vellykkede (`ny_fil`: ja, nei eller ukjent), med ETag og kontrollsum.
  `legemiddeldata_status` viser `trinn` og `ny_fil`. Dette er driftsdata. Det
  endrer ikke `kontrollert_kl`, 48-timersgrensen eller hvilken ETag neste
  kjøring spør med, for de leser bare vellykkede kjøringer. At ingen ny fil er
  kjent, betyr ikke at ingen finnes (`docs/verktøy-vdr4-tilgjengelighet.md`).
- **Den tekniske vakten** (`src/legemiddeldata/vakt.ts`,
  `npm run legemiddeldata:vakt`) leser de siste kjøringene med den hemmelige
  nøkkelen og sier fra når siste kjøring feilet, en kjøring har stått
  uavsluttet i over en time, eller ingen har gått bra de siste 26 timene. Den
  sier også når verktøyene slutter å beregne (48 timer etter siste vellykkede).
  Avslutningskoden er 0 når alt er i orden, 1 når noe må følges opp, og 2 når
  statusen ikke kunne leses. `-- --prove` prøver hele varslingen med en
  syntetisk feilet kjøring i minnet, uten å lese eller skrive noe, og
  `-- --prove-lesefeil` prøver den med en syntetisk lesefeil (kode 2).
- **Varslingen.** Den planlagte oppgaven «FEST-vakt: daglig kontroll» i Claude
  Code kjører vakten hver morgen 06:07 UTC i en ny økt. Teksten står i
  `scripts/legemiddeldata-vakt-oppgave.md`. Oppgaven sender et push-varsel
  til eieren av kontoen (teknisk ansvarlig) ved kode 1 og 2, og også når
  skriptet ikke kan kjøres. Ved kode 0 er den stille. Det er ikke en sak for
  redaktøren. Ende-til-ende-prøvene og utfallet av dem står i §10 i
  `docs/verktøy-vdr4-tilgjengelighet.md`. Den gamle daglige
  Claude-rutinen sto stille fra 29.09.2026, fordi den var bundet til en
  avsluttet tråd og lesingen den brukte, ble avvist.
- Administratorene ser FEST i «Datakilder» (adminmenyen): tilstanden, siste
  vellykkede henting, datoen for uttrekket, de siste kjøringene og feilen fra
  siste som feilet (`docs/datakilder.md`).

## Hva FEST inneholder

Én XML-fil med én katalog per type. Antallet er fra filen 11.09.2026.

| Katalog | Antall | Hva det er | Tas inn |
| --- | --- | --- | --- |
| `KatVirkestoff` / `Virkestoff` | 8 639 | Substansene, med norsk og engelsk navn | Ja |
| `KatVirkestoff` / `VirkestoffMedStyrke` | 7 721 | En styrke av et virkestoff | Ja |
| `KatLegemiddelMerkevare` | 8 962 | Ett preparat i én form og styrke, f.eks. «Sarotex tab 25 mg» | Ja |
| `KatLegemiddelpakning` | 10 828 | Pakningene, med varenummer | Ja |
| `KatByttegruppe` | 1 721 | Gruppene av byttbare pakninger | Ja |
| `KatInteraksjon` | 11 454 | DMPs interaksjonsvurderinger: 11 000 `Interaksjon` og 454 `InteraksjonIkkeVurdert` | Ja, se [Slik interaksjonene vises](#slik-interaksjonene-vises) |
| `KatLegemiddelVirkestoff` | 2 196 | Virkestoffrekvirering, samling av likeverdige preparater | Nei |
| `KatLegemiddeldose` | 9 467 | Enkeltdoser til multidose | Nei |
| `KatRefusjon`, `KatVilkar` | 1 158 / 205 | Refusjon og vilkår | Nei |
| `KatHandelsvare` | 6 309 | Forbruksmateriell og næringsmidler | Nei |
| `KatStrDosering`, `KatVarselSlv`, `KatKodeverk` | små | Standarddoseringer, varsler og kodeverk | Nei |

Kodene (legemiddelform, administrasjonsvei o.l.) kommer med tekst direkte i
hver oppføring (`V` er koden, `DN` teksten, `S` kodeverket), så kodeverket
trengs ikke for seg.

### Feltene OUSFAR bruker

| Datatype | Hvor i FEST | Merknad |
| --- | --- | --- |
| Preparatnavn | `LegemiddelMerkevare/Varenavn` | Ett varenavn har én merkevare per form og styrke |
| Navn med form og styrke | `…/NavnFormStyrke` | «Amitriptylin Abcur tab 50 mg» |
| Virkestoff og styrke | `…/SortertVirkestoffMedStyrke` → `VirkestoffMedStyrke` (`Styrke`, `StyrkeNevner`, `RefVirkestoff`) | Ordnet; flere betyr kombinasjonspreparat |
| Virkestoff uten styrke | `…/SortertVirkestoffUtenStyrke` | Brukes av noen få preparater |
| Legemiddelform | `…/LegemiddelformKort` (kode og tekst), `LegemiddelformLang` | Kort form grupperer, lang form vises |
| Administrasjonsvei | `…/AdministreringLegemiddel/Administrasjonsvei` | Kan være flere |
| Deling | `…/AdministreringLegemiddel/Deling` | 0 ikke spesifisert, 1 ikke delbar, 2 delbar i 2, 4 delbar i 4 |
| Knusing | `…/AdministreringLegemiddel/KanKnuses` | 1 ja, 2 nei, 9 ukjent |
| Åpning av kapsel | `…/AdministreringLegemiddel/KanApnes` | 1 ja, 2 nei, 9 ukjent |
| ATC | `…/Atc` | Mangler på noen få |
| Varseltrekant | `…/ProduktInfo/Varseltrekant` | `true` (400) eller `false` (2 399); mangler på 6 171 merkevarer (23.12.2026) og lagres da som `null`. Kom til i parserversjon 4 |
| Reseptgruppe | `…/Reseptgruppe` | A, B, C, CF, F, og K («Kosttilskudd»); teksten vises som FEST skriver den |
| Preparattype | `…/Preparattype` | Bl.a. «Legemiddel», «Krever godkj. fritak» (uregistrert), «Sykehuspreparat», «Magistrell» |
| Særlig overvåkning | `…/SvartTrekant` | Svart trekant |
| Preparatomtale | `…/Preparatomtaleavsnitt/Lenke/Www` | Lenke til `produktinformasjon.legemiddelsok.no`; finnes for 3 650 |
| Produsent | `…/ProduktInfo/Produsent` | |
| Pakning | `Legemiddelpakning/Varenr`, `Pakningsinfo` (`Pakningsstr`, `EnhetPakning`, `Pakningstype`, `RefLegemiddelMerkevare`) | |
| Markedsføring | `Legemiddelpakning/Markedsforingsinfo` | `Markedsforingsdato`, `MidlUtgattDato` (midlertidig utgått), `AvregDato` (avregistrert) |
| Byttbarhet | `Legemiddelpakning/PakningByttegruppe/RefByttegruppe` → `Byttegruppe` | Pakninger i samme gruppe er byttbare i apotek, fra pakningens `GyldigFraDato` i gruppen |

## Stabile ID-er og relasjoner

Alle objekter har en ID på formen `ID_<GUID>`. Oppføringen har også en egen
ID; det er den indre ID-en (i `Virkestoff`, `LegemiddelMerkevare` osv.) de
andre peker på, og som OUSFAR lagrer. ID-ene endres ikke når innholdet endres.

```
Virkestoff (moderstoff) ──RefVirkestoff──▶ Virkestoff (salter/estere)
      ▲
      │ RefVirkestoff
VirkestoffMedStyrke ◀── SortertVirkestoffMedStyrke ── LegemiddelMerkevare
                                                           ▲
                                  Pakningsinfo/RefLegemiddelMerkevare
                                                           │
                          Byttegruppe ◀── PakningByttegruppe ── Legemiddelpakning
```

- **Salter.** Et moderstoff peker på saltene sine, f.eks. Amitriptylin →
  Amitriptylinhydroklorid, Metoprolol → Metoprololsuksinat og -tartrat. Et
  salt hører til bare ett moderstoff (kontrollert i hele filen). Styrken er i
  dag nesten alltid oppgitt på moderstoffet («terapeutisk del»).
- **Planlagt endring hos DMP.** DMP vil på sikt oppgi styrken på den
  styrkebestemmende substansen (ofte saltet) i stedet. Endringen er utsatt på
  ubestemt tid. Selve virkestoff-oppføringene og ID-ene endres ikke; det er
  hvilket virkestoff preparatet peker på som kan flytte seg fra moderstoff til
  salt. OUSFAR kobler derfor til moderstoffet og regner saltene med gjennom
  relasjonen over, slik at koblingene tåler endringen.
- **Kombinasjonspreparater** har flere `SortertVirkestoffMedStyrke`, f.eks.
  kodein med paracetamol. De tas med på siden for hvert virkestoff de
  inneholder, merket som kombinasjon.
- **Metabolitter** uten egne preparater (f.eks. N-desmetyldiazepam,
  O-desmetyltramadol, benzoylekgonin) finnes ikke i FEST. Noen metabolitter er
  egne legemidler (paliperidon, oksazepam); andre finnes som virkestoff med få
  eller ingen preparater (ramiprilat, kanrenon, enalaprilat).

## Koblingen mellom fagsider og FEST

En fagside kobles til ett eller flere virkestoff i FEST med ID-ene deres,
aldri med navnet. Koblingen er redaksjonelt innhold: elementet
`legemiddelkobling` i seksjonen «Preparater», med `{ virkestoff: [{ fest_id,
navn }] }`. Den lagres som utkast, publiseres og har historikk som annet
faginnhold på siden. Navnet lagres bare så koblingen kan leses også om stoffet
skulle forsvinne fra FEST.

**Reglene står i databasen** (`*_festkobling_ved_opprettelse.sql`), så appen,
kuratorverktøyene og migrasjonene følger de samme. Utløseren på
`innholdselementer` (`intern.kontroller_legemiddelkobling`) kontrollerer hvert
virkestoff som legges til en kobling (`intern.festvirkestoff`): ID-en har FESTs
form, finnes i FEST-kopien, er ikke utgått og er ikke et salt eller en ester av
et annet moderstoff (koble moderstoffet; saltene følger med), og navnet er
FESTs. Virkestoff som alt sto i koblingen, kontrolleres ikke på nytt, så en
kobling til et stoff som senere går ut av FEST, kan fortsatt redigeres. Det samme
virkestoffet kan ikke stå to ganger, og høyst ti legges til om gangen.

En side uten virkestoff kan ha en **vurdering** i stedet: `{ virkestoff: [],
vurdering: { status, begrunnelse } }`, der status er `ingen_i_fest` (stoffet
finnes ikke i FEST, som metabolittene) eller `trenger_vurdering` (det er uklart
hvilken oppføring som passer). Siden viser det i redigeringsmodus, og
vurderingen byttes ut når siden kobles. Koblingen står slik for kuratorene
(`fagsider`, `fest`): `koblet`, `koblet_uten_preparater`, `ingen_i_fest`,
`trenger_vurdering` eller `ikke_vurdert`. Funksjonstesten
(`docs/kuratorjobber.md`) og kurateringskøen (`docs/kurateringsko.md`) skiller
de to siste fra tekniske feil.

**Ved opprettelsen.** Kuratoren slår opp med `sok_virkestoff`
(`docs/kurateringsgrener.md`): norsk og engelsk navn eller FEST-ID, om stoffet
er utgått, moderstoffet til et salt og saltene til et moderstoff, antallet
preparater med noen navn, og når FEST-kopien sist ble kontrollert. Appens søk
(`public.sok_virkestoff`) bruker den samme lesingen (`intern.virkestofftreff`).
`ny_fagside` med `fest` (`{ fest_id }` eller `{ status, begrunnelse }`)
publiserer siden og koblingen i den samme endringen. Et nytt kall med den samme
koblingen endrer ingenting; en side som alt har en annen kobling, avvises; en
side med bare en vurdering får koblingen (`kobling: 'oppdatert'`). Har siden en
aktiv kurateringsgren, sier svaret det, og grenen må oppdateres
(`oppdater_grunnlag`) før den sendes til kontroll. Koblingen skal være på plass
før den ordinære kurateringen.

Identifikasjonen: FEST-ID-en er nøkkelen, ikke navnet. Koble moderstoffet, og
ta ikke bort et salt fra navnet mekanisk: «Litium» i FEST har ingen preparater,
saltene hører til «Litiumion»; Valproat kobles til Valproinsyre. Et
prodrug, en metabolitt eller en stereoisomer er ikke det samme stoffet
(fosfenytoin er sitt eget moderstoff i FEST og hører ikke til fenytoin;
eslikarbazepinacetat er preparatenes virkestoff, mens «Eslikarbazepin» i FEST
er en egen oppføring uten preparater). Flere ID-er er lov når siden gjelder
flere virkestoff (ketamin og esketamin). Et stoff uten preparater kobles likevel
når oppføringen er den riktige (retigabin). Antallet preparater er en kontroll,
ikke et kriterium alene.

Ingen kobling gjøres automatisk. I redigeringsmodus velger administratoren
virkestoff med søket (`sok_virkestoff`). Søket står ferdig utfylt med sidens
navn, uten det som står i parentes, og et virkestoff med nøyaktig samme navn
merkes som **forslag**. Det gjelder først når det er valgt, lagret og
publisert. Salter og estere tas med av seg selv når moderstoffet velges, og
søket sier fra når et treff er et salt.

Slik så navnelikheten ut ved første gjennomgang:

- **Forslag med samme navn:** sidenavnet, eller navnet foran en parentes, er
  nøyaktig likt navnet på ett moderstoff i FEST. Det gjelder 74 av de 85
  sidene, blant dem «Paliperidon (hydroksyrisperidon)» → Paliperidon.
- Navnelikhet er ikke nok alene. «Litium» finnes i FEST, men har ingen
  preparater; de står på «Litiumion», som saltene (litiumkarbonat,
  litiumsitrat osv.) hører til. Søket viser derfor antallet preparater ved
  hvert treff, så forslaget kan vurderes før det velges.
- **Ingen forslag:** Benzoylekgonin, EtG, EtS, Hydroksybupropion, Losartansyre,
  MDMA, N-desmetyldiazepam, O-desmetyltramadol, THC og THC-syre. De får ingen
  kobling før noen velger den.
- Kanrenon og Ramiprilat har samme navn i FEST, men ingen preparater, og
  Enalaprilat har bare ett. Om slike sider også skal vise preparatene med
  moderstoffet (spironolakton, ramipril, enalapril), er et faglig valg som
  gjøres ved å legge moderstoffet til i koblingen.

**Koblinger lagt inn med migrasjon.** Når mange sider skal kobles samtidig,
kan koblingene legges inn som en datamigrering i stedet for én og én:
`FESTKOBLINGSIMPORTER` i `src/faginnhold/festkoblinger.ts` har hver import
med siden og FESTs ID, valgt og kontrollert mot FEST-kopien for hånd, og `npx
vite-node scripts/lag-festkoblinger.ts -- <brukernavn> <migrasjon> <fil>`
lager migrasjonen. Den lager det samme publiserte kortet som redigeringen, ett
per side med virkestoffene i rekkefølge, med navnet FEST gir dem, og «Koblet
til virkestoffet i FEST» i historikken. En side som mangler eller alt er
koblet, og et virkestoff som mangler eller er utgått i FEST, hoppes over.
Slik ble de 15 fagsidene uten analyttkode koblet
(`*_stoffsider_fest_kobling.sql`): Litium til Litiumion og Valproat til
Valproinsyre, som preparatenes salter hører til. Ketobemidon har ingen
preparater i FEST, så siden sier det. Amfetaminsiden (AMF1) er koblet til
deksamfetamin og lisdeksamfetamin (`*_amfetamin_fest_kobling.sql`), som
referanseområdet gjelder for; racemisk amfetamin er ikke med. GHB-siden er
koblet til natriumoksybat, og ketaminsiden til ketamin og esketamin
(`*_ghb_ketamin_fest_kobling.sql`). THC-siden er koblet til dronabinol, som er
FESTs navn på THC, og ikke til cannabidiol, så Sativex vises uten preparatene
med bare CBD (`*_thc_fest_kobling.sql`). CBD-siden (først «Cannabidiol») er koblet til
cannabidiol (`*_cbd_fest_kobling.sql`). De 16 fagsidene Nanomol Verktøy
manglet (P2), er koblet til moderstoffene i kartleggingen
(`*_verktoy_fest_kobling.sql`, koblingene lages av
`src/verktoy/fagsider.ts`), så saltene og esterne følger med, også
depotesterne (flufenazindekanoat). Seks av dem har ingen preparater i FEST
(dosulepin, loksapin, maprotilin, perisiazin, promazin, trifluoperazin), og
sidene sier det. Kokain- og etanolsiden er koblet til moderstoffet
(`*_kokain_etanol_fest_kobling.sql`), med kokainhydroklorid og etanolkvalitetene
FEST fører som salter; FEST har bare sykehuspreparater med kokain, og MDMA
finnes ikke i FEST. De 17 SSE-sidene (#868) ble laget uten kobling; `sse_fest_kobling` kobler dem
til ID-ene som ble kontrollert i #960 (eslikarbazepin til
eslikarbazepinacetat, retigabin uten preparater), og hydroksybupropion til
bupropion, som rusmiddelimporten hoppet over fordi siden hadde fått nytt navn.
Den hopper over sider med en aktiv kurateringsgren; dem kobler kuratoren med
`ny_fagside` og `fest`. En ny import legges til som en ny oppføring, så migrasjonene
som er kjørt, står; `stoffsider_fest_kobling` ble laget med en tidligere
utgave av skriptet, og testen låser md5-en til alle de eldre. Skriptet finner
siden ved nøkkelen (`stoffslug`), kobler med `intern.koble_side_til_fest`, med
de samme reglene som over, og melder hver side som hoppes over og hvorfor; det
legger inn erklæringen (`--agent`), som de eldste migrasjonene ikke har.

## Slik preparatene vises

Seksjonen «Preparater» står rett under identiteten, lukket med en
oppsummering som «7 preparater · 3 legemiddelformer · 5 styrker · 4 med
godkjenningsfritak». Visningen går
**legemiddelform → styrke → preparat → preparatvindu**. Modellen står i
`src/legemiddeldata/preparatmodell.ts`, skjermbildet i
`src/components/preparater/` og stilen i `src/styles/preparater.css`.

- **Legemiddelform** er FESTs korte form, med koden som identitet og et ikon
  fra registeret under. Hver form er et detaljkort som vises som en stor
  overskrift med ikonet og en oppsummering som «3 styrker · 10–50 mg ·
  4 preparater». Står det bare én form, er den åpen når seksjonen åpnes.
  Direktelenken er `#/stoff/<nøkkel>/preparater/form-<kode>`.
- **Styrkene** i en form står som like store kort, ett per styrke uansett
  hvor mange preparater som har den. Bare ett kort er åpent om gangen; det
  fyller bredden og lister preparatnavnene alfabetisk. En form med bare én
  styrke har den åpen fra start. På smale flater står styrkene tre i bredden.
  Et trykk på et kort lar det vokse til full bredde, og naboene som må til en
  annen rad, glir dit, så øyet kan følge dem; å lukke går samme vei tilbake.
  Søket åpner et kort straks, uten glidning.
- **Godkjenningsfritak** er ikke en egen gruppe, men et merke på preparatet i
  den samme lista. Andre preparattyper enn vanlige legemidler, f.eks.
  «Sykehuspreparat», og kombinasjoner er også merker. Det samme er
  **særlig overvåkning** (FESTs svarte trekant): «▼ Særlig overvåkning», der
  teksten og ikke trekanten bærer betydningen. **Varseltrekant** er et eget
  merke, bare når FEST uttrykkelig oppgir den; de merkede preparatene samles
  også i «Påvirkning av kjøreevne» (`docs/faginnhold.md`).
- **Preparatvinduet** åpnes fra et preparatnavn. Det handler om preparatet,
  med alle styrkene: reseptgruppe, administrasjonsvei, virkestoff (saltet når
  styrken er oppgitt for et salt), ATC og den lange formen når den sier mer.
  Hver styrke har deling, knusing og åpning som merker (bare når FEST sier
  ja, nei eller at merkevarene sier ulikt; delingen med FESTs ord, «Delbar i
  2»), FESTs navn med form og styrke, byttbarheten og pakningene med
  varenummer. Styrken
  vinduet ble åpnet fra, står åpen og er merket; de andre glir opp og igjen
  som skuffene. Det som er likt for alle
  styrkene (reseptgruppe, produsent, preparatomtalen), står én gang; det som
  er ulikt, står ved hver styrke. Bare `https`-lenker vises. FEST står som
  kilde nederst. På smale flater er vinduet et ark nedenfra.
- **Byttbarhet** følger byttegruppene i FEST: pakninger i samme gruppe kan
  byttes i apotek. Ved hver styrke står «Byttbar i apotek med …» og de andre
  preparatene i gruppen, med FESTs navn med form og styrke. Er bare noen av
  pakningene i gruppen (f.eks. en 2 ml-ampulle og ikke en 4 ml), sier teksten
  hvilke, med varenummeret når en pakning utenfor gruppen har samme tekst.
  Har gruppen merknad til byttbarheten (f.eks. «Begrenset bytte ved
  epilepsi»), står FESTs merknad under. Er alle pakningene et annet preparat
  har i gruppen, midlertidig utgått (fra og med `MidlUtgattDato`), står
  «(midlertidig utgått)» etter navnet. Bare dette regnes med:
  - grupper som gjelder i dag (fra og med `GyldigFraDato`, til og med
    `GyldigTilDato`);
  - pakninger som er i gruppen i dag: FEST melder nye byttbarheter på
    forhånd med pakningens egen `GyldigFraDato` i gruppen;
  - pakninger som ikke er avregistrert (`AvregDato` er ikke passert);
  - grupper med andre preparater enn preparatet selv.

  Står ingenting, er styrken ikke byttbar med noe annet preparat i FEST, og
  det sies ikke noe mer om det.
- **Pakningsstørrelsen** er FESTs `Pakningsstr`. Er den ikke ett tall, som
  «98 x 1» for endosepakninger, vises FESTs egen tekst.
- **Refusjon** står ikke i OUSFARs kopi av FEST og vises ikke.
- Nederst i seksjonen står FEST som referanse i referansefeltet, med datoen
  for uttrekket og når kopien sist ble kontrollert mot FEST.

**Styrke** er identifisert av de strukturerte feltene i FEST, ikke av
teksten: virkestoffet (også hvilket salt), verdi, enhet, nevner, øvre verdi,
operator og alternativ styrke for hvert virkestoff, sortert så rekkefølgen i
FEST ikke betyr noe, og virkestoffene uten styrke. Kombinasjoner, ulike
salter, mg, mg/ml og mg/5 ml slås derfor aldri sammen. To ulike styrker med
samme tekst i samme form får en presisering, f.eks. saltet eller «tilsvarer
1 000 IE». «Mindre enn» og «Større enn» fra FEST vises som `<` og `>` foran
styrken. Et **preparat** er et varenavn i én form. At ingen merkevare,
pakning eller preparatomtale fra FEST går tapt, kontrolleres i
`src/__tests__/preparatmodell.test.ts`.

Preparatnavnene er med i søket på siden, også i lukkede former og styrker:
søket åpner formen og styrken treffet står i, og nettleserens eget søk gjør
det samme. De er også med i søket i hele kunnskapsbasen, der treffet peker på
kortet for legemiddelformen. Tekstene og stedene står i
`src/legemiddeldata/stoffside.ts`, så begge søkene bruker de samme.

### Legemiddelformene og ikonene

`src/legemiddeldata/legemiddelformer.ts` gir hver legemiddelform en semantisk
variant (tablett, kapsel, mikstur, injeksjon, infusjon, inhalasjon, spray,
tube, plaster, dosepose, stikkpille, implantat, gass …) og varianten et ikon i
Atlas-registeret. Varianten finnes med reglene i `FORMREGLER`, som leser navnet
på formen: FEST har over 200 former, men navnene er bygd av de samme ordene, så
noen få regler dekker alle, også former som kommer til senere. For «X til Y»
er det Y som gis til pasienten og bestemmer ikonet («Pulver til
injeksjonsvæske» får sprøyten). En form reglene ikke gir riktig, kan få en
variant etter FEST-koden i `FORMKODER`. Former ingen regel passer for, får det
generiske ikonet og merkes `kartlagt: false`. De samme reglene gir ikonene for
formene redaktørene skriver på t½- og tss-kortene i «Viktige data».

Tabletten er en flat sylinder sett litt ovenfra, og har delestrek bare når FEST
sier at tablettene kan deles (`delbar` i `FORMVARIANTER`, `delingsikon`).
Delingen samles for preparatene i en styrke, for styrkene i en form og for
styrkene til et preparat (`fellesDeling`): streken står bare når alle er
delbare. Ikke delbar, ikke spesifisert og ulikt mellom preparatene gir tabletten
uten strek. Har preparatene i en styrke ulike ikoner, står ikonet også foran
hvert preparatnavn i det åpne styrkekortet.

Hvilke former som finnes, er ikke en håndlaget liste.
`scripts/legemiddelformer-i-bruk.sql` finner alle formene blant merkevarene i
FEST som ikke er utgått, og formene blant preparatene til de publiserte
fagsidene. Svaret ligger i `src/legemiddeldata/legemiddelformer-i-bruk.json`.
25.09.2026 var det 226 former i FEST og 27 i bruk, fra 50 koblede virkestoff.
En prøve krever at hver av dem er kartlagt; bare medisinsk blodigle har med
vilje det generiske ikonet.

Slik fanges nye former opp etter en FEST-oppdatering eller nye koblinger:

1. Kjør spørringen mot produksjonsdatabasen (bare lesing, f.eks. med
   Supabase-verktøyet for SQL) og lagre svaret i JSON-filen.
2. Kjør prøvene. Feiler `legemiddelformer.test.ts`, står de nye formene med navn
   og kode i feilmeldingen. Utvid et mønster i `FORMREGLER`, eller tegn et nytt
   ikon og legg til en variant.

## Slik interaksjonene vises

Seksjonen «Interaksjoner» står etter «Farmakokinetikk» og viser DMPs
interaksjoner i FEST for virkestoffene siden er koblet til. Den har ingenting
å redigere; den følger koblingen i «Preparater». Visningen følger kapittel 8 i
[FESTs implementeringsveiledning](https://www.dmp.no/contentassets/3cb9b85e742745d4b1db7d899eb987b7/202511_implementeringsveiledning-fest-v3.6.pdf),
og logikken står i `src/legemiddeldata/interaksjoner.ts`.

- **Oppslaget.** En interaksjon er et par av to substansgrupper. Stoffene i
  dem har ATC-kode, på 5. nivå eller et overordnet nivå som gjelder alle
  kodene under (f.eks. N06AA, trisykliske antidepressiva), eller virkestoffets
  ID når de ikke har ATC-kode (f.eks. perikum). FEST har ingen kobling mellom
  virkestoff og ATC-kode, så siden slår opp på ATC-kodene til preparatene som
  bare har sidens virkestoff (med saltene). Kombinasjonspreparatenes koder tas
  ikke med; de ville gitt interaksjonene til de andre virkestoffene. Kodene
  som ble brukt, står i merknaden nederst i seksjonen. Oppslaget gjøres av
  `les_sideinteraksjoner` i databasen, som får virkestoffene siden er koblet
  til, finner kodene selv og gir dem tilbake som `nokler` sammen med
  interaksjonene. Regelen for kodene er den samme som `interaksjonsnokler` i
  `interaksjoner.ts`, på de samme preparatene `les_legemidler` gir;
  `legemiddeldata.test.ts` sammenligner de to for hvert virkestoff i
  FEST-utdraget (og hele FEST ble sammenlignet lokalt 20.12.2026: 8 972
  koblinger uten avvik). Siden starter derfor oppslaget samtidig med
  `les_legemidler`, uten å vente på preparatene (#695). Interaksjonene finnes
  gjennom [substansgruppene](#slik-interaksjonene-lagres) stoffet er i, og bare
  de med relevansene som vises, hentes: ellers leste databasen hele
  interaksjonstabellen for å finne noen titalls rader, og nådde tidsgrensen
  for enkelte stoffer (#478). Fagsidene bruker et svar igjen i fem minutter
  (`oktlager.ts`, bare i minnet), så et gjenbesøk ikke leser preparatene og
  interaksjonene på nytt; verktøyene leser alltid ferskt.
- **Hva som vises.** Bare «Bør unngås» (rød) og «Forholdsregler bør tas»
  (gul), de alvorligste først og ellers alfabetisk. «Ingen tiltak nødvendig»
  skal etter veiledningen ikke gi interaksjonsmelding og vises ikke.
  Visningsregelen (allmennlege, spesialist, sykehus, apotek) brukes ikke: alle
  interaksjoner med en av de to relevansene gjelder også sykehus.
- **Hver interaksjon** er et detaljkort med stoffet eller gruppen den gjelder
  («Terbinafin», «Johannesurt»), relevansen og begynnelsen av den kliniske
  konsekvensen. Åpnet står situasjonskriteriet tydelig først, så klinisk
  konsekvens, mekanisme, håndteringen i avsnitt med overskrift
  (Dosetilpasning, Justering av administrering, Monitorering,
  Legemiddelalternativer) og kildegrunnlaget. DMPs referanser står i
  referansefeltet nederst i kortet, nummerert sammen med sidens andre
  referanser og listet nederst på siden.
- **Gruppenavnet** er FESTs eget når gruppen har et. Ellers er det navnet på
  stoffet med den overordnede ATC-koden (f.eks. «Ikke-selektive
  monoaminreopptakshemmere»), og ellers stoffet selv. Det dekker alle
  gruppene i filen.
- **Ikke vurdert.** Står en av sidens ATC-koder blant dem DMP ikke har
  vurdert, sier seksjonen fra, så en tom liste ikke leses som at det ikke
  finnes interaksjoner.
- Stoffnavnene er med i søket på siden.

Eksempler fra filen 08.09.2026: amitriptylin 21 bør unngås og 36 forholdsregler,
kvetiapin 38 og 12, karbamazepin 180 og 169.

## Slik interaksjonene lagres

De 11 159 interaksjonene viser til 22 318 substansgrupper, men bare 1 107 av
dem er ulike (FEST 21.12.2026). Hver ulik gruppe lagres derfor én gang, i
`substansgruppe`, med navnet, ATC-kodene og virkestoffene den slås opp på.
Interaksjonen har ID-ene til gruppene sine i `grupper`, i FESTs rekkefølge.

- **Skriving.** Synkroniseringen skriver posten slik `fest.ts` leser den.
  Triggeren `interaksjon_del` tar gruppene ut av `data`, og lagrer dem som er
  nye. `hash` er av hele posten, så en endret gruppe er en endret interaksjon.
  En gruppe endres aldri: får den nytt innhold i FEST, er det en ny gruppe, og
  den gamle fjernes av synkroniseringen når ingen interaksjon viser til den.
- **Lesing.** `les_sideinteraksjoner` og `les_interaksjonssok` finner først
  gruppene stoffet er i, og så interaksjonene med dem. Svaret har gruppene satt
  inn igjen og er likt FEST-posten. SQL som leser `interaksjon.data` direkte, må
  hente gruppene selv.

**Målt på hele FEST (21.12.2026) lokalt, #1283:**

| | Før | Etter |
| --- | --- | --- |
| Interaksjonene med oppslag og indekser | 34 MB | 16 MB |
| Hele skjemaet `legemiddeldata` | 72 MB | 49 MB |
| Mellomlageret under en henting | 45 MB | 5 MB |
| Mellomlageret etterpå | 6 MB | 0,1 MB |

**Vurdert og latt være**, fordi gevinsten er liten mot at hver leser må sette
sammen flere deler: å dele like tekster, mekanismer og referanser mellom
interaksjonene (om lag 2 MB; de fleste er ulike, og de lange er alt
komprimert), relevansen og kildegrunnlaget (2 MB), feltene merkevarene har
felles (3 MB), styrkene (1 MB) og pakningene (0,4 MB). De utgåtte postene er
bare 679 (0,4 MB) og beholdes som de er. Nesten alle feltene som lagres, er i bruk.

## Bruk i Nanomol Verktøy

Doseplanmotoren i Nanomol Verktøy (P5) bruker de samme dataene som
`les_legemidler` gir, uten egen import. Den leser styrken, delingen,
preparattypen og markedsstatusen per merkevare og regner bare med det FEST
sier uttrykkelig: uklar deling er ikke deling, og en styrke oppgitt for et salt
regnes ikke om (`src/verktoy/motor/byggesteiner.ts`,
`docs/verktøy-p5-beregningsmotor.md`). Endres lesingen av disse feltene i
`fest.ts`, må motorens prøver kjøres også.

## Hull og begrensninger

- **Klinisk innhold** (dosering, referanseområder, farmakokinetikk,
  indikasjoner) finnes ikke i FEST som strukturerte data, bare som lenke til
  preparatomtalen. Det forblir OUSFAR-redigert.
- **Indikasjoner** står bare i preparatomtalene (PDF). `BruksomradeEtikett`
  («MOT DEPRESJON») er etikettekst til pasienten, ikke godkjent indikasjon, og
  brukes ikke.
- **Preparatomtalelenken** mangler for om lag 60 % av merkevarene, blant annet
  mange uregistrerte preparater.
- **Varseltrekanten** mangler for om lag to av tre merkevarer, de fleste
  uregistrerte. At feltet mangler, betyr ikke at preparatet er uten merke, og
  siden sier det for seg (`docs/faginnhold.md`, «Påvirkning av kjøreevne»).
- **Deling og knusing** er ofte «ikke spesifisert» eller «ukjent». Bare
  eksplisitte ja/nei vises.
- **Uregistrerte preparater** («Krever godkj. fritak», 2 670 merkevarer) utgjør
  en stor del av mange stoffers treff. De skilles fra de registrerte i visningen.
- **Produktkoder (GTIN).** FEST har `Ean`, men DMP sier selv at produktkodene i
  FEST gradvis blir utdatert; FHIR-tjenesten har de oppdaterte. OUSFAR trenger
  dem ikke.
- **Substans-ID-er etter IDMP** (SMS-ID, UNII), pakningsnivåer og kobling
  substans–ATC finnes bare i FHIR-tjenesten. Den kan tas inn senere om det blir
  behov, etter søknad til DMP.
- **Navnebytte.** Når et preparat skifter navn, gir FEST bare det nye navnet,
  mens FHIR-tjenesten gir begge en periode.
