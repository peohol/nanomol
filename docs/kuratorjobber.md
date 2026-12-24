# Kuratorjobber

Leses av ChatGPT-monografikuratoren, og av den som endrer jobbene. Jobbene er
den tekniske hjelpen kuratoren får fra GitHub Actions under en kuratering
(`docs/monografkuratering.md`):

- **Funksjonstesten** leser en fagside med de samme kallene og den samme koden
  appen bruker, som en vanlig innlogget bruker, og kontrollerer at hver del
  virker: `les_stoff`, legemiddeldataene fra FEST, bivirkningene fra
  preparatomtalene, CYPinfo, de kjemiske grunndataene fra PubChem og
  laboratorieanalysene fra Farmakologiportalen. Kuratorens Supabase-tilkobling leser
  databasen direkte og kan ikke gjøre dette.
- **SPC-hentingen** henter de originale preparatomtalene (PDF) fra DMP,
  kontrollerer at filene kom hele, tar vare på hvor og når de ble hentet, og
  lager tekstuttrekk og sidebilder. Kuratoren kontrollerer tabellene visuelt
  mot sidebildene; tekstuttrekket erstatter ikke det.

Jobbene gjør ikke noe faglig arbeid og endrer ingenting i databasen eller på
fagsidene. De leser og henter, og legger resultatet fram.

**Repoet er offentlig, og det er jobbgrenene også.** Resultatet har derfor
bare det som allerede er offentlig: utfall, tall og tekniske meldinger fra
funksjonstesten, og preparatomtalene fra DMP med FESTs preparatdata. Innholdet
appen leser bak innloggingen (fagsidene, redaktørene, bivirkningene,
farmakogenetikken, kjemien og laboratorieanalysene) skrives aldri på grenen eller i loggen. Kuratoren leser det
selv med Supabase-tilkoblingen sin.

## Kort fortalt for kuratoren

1. Lag en gren fra `main` som heter `kuratorjobb/<stoff>-<ÅÅÅÅMMDD>` (eller noe
   annet etter `kuratorjobb/`).
2. Skriv `kuratorjobb/foresporsel.json` på grenen og commit:

   ```json
   { "versjon": 1, "stoffer": ["citalopram"], "oppgaver": ["funksjonstest", "spc"] }
   ```

3. Vent til `kuratorjobb/resultat/status.json` på grenen har en `status` som
   ikke er `kjorer`, og der `jobb.foresporsel_commit` er commiten du laget i
   steg 2. Det tar vanligvis 1–4 minutter.
4. Les resten av resultatet i `kuratorjobb/resultat/` på samme gren.

Grenen er bare for jobben: **lag aldri en PR fra den**, og legg aldri en
kurateringsmigrasjon på den. Kurateringen lages på en egen gren fra `main`,
som før. En ny commit av forespørselen på samme gren kjører jobben på nytt og
erstatter resultatet; historikken på grenen har de tidligere. Når kurateringen
er ferdig, skal grenen slettes automatisk etter reglene nedenfor.

## Automatisk opprydding av jobbgrener

Arbeidsflyten `.github/workflows/rydd-kuratorjobbgrener.yml` går én gang i døgnet fra
`main` (tidsplanen står i filen), så en gren står høyst et døgn etter at fristen er gått, kan startes for hånd (med «kun vis» for en forhåndsvisning uten
sletting), og starter også når arbeidsflyten eller reglene endres på `main`.
Reglene står i `src/kuratorjobb/rydding.ts`, kjøringen i
`src/kuratorjobb/ryddekjoring.ts`, med tester i
`src/__tests__/kuratorjobbrydding.test.ts`. Den bruker GitHubs egen nøkkel og
et OIDC-token for å lese kurateringsgrenene; ingen egen hemmelighet trengs.

**Fasiten er kurateringsgrenene i OUSFAR**, lest uten fagtekst gjennom
`/api/kuratering-ko` (`public.kuratering_kostatus`), ikke stoffets status i
kurateringskøen. Køen sier hva den vil gjøre *neste* gang (et stoff står som
`klar` igjen for en ny runde), og den ser ikke kurateringer som er gjort uten
en reservasjon i den. En kuratering *pågår* når stoffet har en gren som ikke
er `publisert` eller `arkivert`. Utfallet `feil` eller `advarsel` på jobben
sier bare hvordan den tekniske kjøringen gikk, ikke om kurateringen er ferdig.

Grenene deles i fire grupper:

| Gruppe | Hva | Hva skjer |
| --- | --- | --- |
| **I bruk** | Jobben kjører; en åpen PR kommer fra grenen; kurateringskøen har koblet grenen til en oppgave; GitHub beskytter grenen; en pågående kuratering av et av stoffene; eller en pågående kuratering (av hvilket som helst stoff) har grenen i evidensjournalens `kuratorjobber` | Beholdes, uansett alder |
| **Venter** | Jobben er ferdig, men fristen nedenfor er ikke gått, eller preparatomtalene er ennå ikke brukt i noen kuratering | Beholdes til fristen; oversikten sier når |
| **Ferdig** | Preparatomtaler: *hvert* av stoffene har en kuratering publisert *etter* jobben. Bare funksjonstest (også `"alle"`): testen er ferdig | Slettes ett døgn etter den siste publiseringen, tre timer etter en bestått funksjonstest og tre døgn etter en med advarsel eller feil |
| **Ubrukelig** | Forespørselen ble avvist (ingen kjente stoffer); jobben ble avbrutt (står som `kjorer` i over et døgn); grenen har aldri fått et gyldig resultat, eller resultatet gjelder en annen forespørsel enn den som står på grenen nå (`foresporsel_sha256`); eller preparatomtalene er ikke brukt på 30 døgn uten at noen kuratering pågår | Slettes tre døgn etter en avvist forespørsel, sju døgn etter en avbrutt jobb eller siste commit, og 30 døgn etter en ubrukt jobb |

Fristene står i `RYDDEFRISTER`, i timer. Preparatomtalene som slettes med en gren, er
DMPs offentlige PDF-er; de hentes på nytt med en ny jobb om en senere
kuratering trenger dem. Navnet på grenen står fortsatt i evidensjournalen.

**Stopp ved usikkerhet:** Oppryddingen krever hele datasettet om
kurateringsgrenene i OUSFAR før den sletter noe: minst én gren, ingen
oppføring med ukjent form, og koblingene til jobbgrenene (`kuratorjobber`,
en liste, tom når evidensjournalen ikke viser til noen) på hver gren. Svarer
OUSFAR uten dette, også om appen er rullet ut før databasen har fått
migrasjonen, prøver kjøringen igjen (ti forsøk med et minutts mellomrom).
Går det fortsatt ikke, eller mangler køens tilstand, har ukjent form eller er
eldre enn ett døgn, stopper kjøringen uten å slette noe og feiler synlig. Rett før hver sletting leses de åpne PR-ene på nytt (grener de kommer fra eller skal inn i, også fra et annet repo; et ufullstendig svar stopper slettingen), og grenen slettes gjennom git bare om den fortsatt står på commiten som ble vurdert (`--force-with-lease`, `src/github/gitslett.ts`); ellers beholdes den. En driftsfeil i slettingen stopper resten og gjør kjøringen rød ([grenrydding.md](grenrydding.md)). Bare
grener under `kuratorjobb/` kan slettes.

**Oversikten:** Hver kjøring skriver en tabell i oppsummeringen i GitHub
Actions med hver jobbgren, om den er slettet eller beholdt, gruppen og
hvorfor. Er en gren beholdt mer enn 30 døgn etter jobben, vises en advarsel
på kjøringen, så en opprydding som «lykkes» uten å rydde blir synlig.

Denne ordningen gjelder bare `kuratorjobb/`-grenene. Køens varige gren
`kurateringsko/tilstand` må bevares; gamle `kurateringsko/okt/`-grener
ryddes allerede separat av kurateringskøen etter dens egne regler. Grener med
et navn som ligner, uten å følge mønsteret (som `kuratorjobb-…`), og andre
grener ingen av dem kjenner, ryddes av oppryddingen av gamle grener
([grenrydding.md](grenrydding.md)).
Kurateringsgrenene **i OUSFAR-databasen** er noe annet enn GitHub-grenene:
deres revisjoner, dokumentasjon og kontrollhistorikk bevares i OUSFAR.

## Starte en jobb

Jobben starter på tre måter. Alle kjører den samme jobben, fra `main`.

| Hvordan | Hva som trengs | Når |
| --- | --- | --- |
| Skriv forespørselen på en jobbgren | Å kunne lage en gren og committe en fil | Hovedveien for kuratoren; alt som kan lage en PR, kan dette |
| Start arbeidsflyten «Kuratorjobb» på `main` med feltet `gren` | Et verktøy som kan starte arbeidsflyter (`workflow_dispatch`) | Kjører en jobbgren på nytt uten ny commit |
| Start «Kuratorjobb» på `main` med `stoffer` (og `oppgaver`) | Det samme, eller GitHub i nettleseren (Actions → Kuratorjobb → Run workflow) | For hånd; jobben lager selv grenen `kuratorjobb/manuell-<kjøring>` |

Slik henger det sammen: en commit som endrer `kuratorjobb/foresporsel.json` på
en gren under `kuratorjobb/`, starter den lille jobben «videresend». Den har
ingen hemmeligheter og gjør bare én ting: starter arbeidsflyten på `main` med
grenens navn. Selve jobben bruker alltid koden og arbeidsflyten slik de står
på `main`, aldri det som står på jobbgrenen. Fra grenen leses bare
forespørselen, som data.

## Forespørselen

`kuratorjobb/foresporsel.json`:

| Felt | Påkrevd | Hva |
| --- | --- | --- |
| `versjon` | ja | `1` |
| `stoffer` | ja | Stoffene, etter nøkkelen eller navnet i stoffregisteret (`citalopram`, «Citalopram»), høyst 25. Eller `"alle"`: alle publiserte fagsider, bare for funksjonstesten |
| `oppgaver` | nei | `["funksjonstest", "spc"]` (standard), eller én av dem |
| `spc.adresser` | nei | Bestemte preparatomtaler i stedet for alle FEST oppgir for stoffet. Må være DMPs adresser: `https://produktinformasjon.legemiddelsok.no/preparatomtaler/<nr>.pdf` |
| `spc.maks` | nei | Høyst så mange preparatomtaler per stoff (1–50, standard 20) |
| `spc.dpi` | nei | Oppløsningen på sidebildene (72–300, standard 150) |
| `referanse` | nei | Fritt felt, f.eks. en ID i en arbeidskø. Kommer uendret tilbake i `status.json` |

Ukjente felt, adresser som ikke er DMPs og stoffer registeret ikke kjenner,
stopper jobben før noe kjøres; grunnen står i `feil` i `status.json`.

## Resultatet

Alt står på jobbgrenen, i `kuratorjobb/resultat/`. Stiene i filene er fra
roten av grenen, så de kan hentes direkte.

```
kuratorjobb/resultat/
  status.json                         oversikten: les den først
  <stoff>/funksjonstest.json          kontrollene: utfall og tall
  <stoff>/spc.json                    preparatomtalene: proveniens og kontroller
  <stoff>/spc/<sha256-16>/original.pdf
  <stoff>/spc/<sha256-16>/tekst.txt   hele teksten, sidene skilt med sideskift
  <stoff>/spc/<sha256-16>/tekst/side-001.txt …
  <stoff>/spc/<sha256-16>/sider/side-001.png …
```

### Utfallene

Hver kontroll, oppgave og jobb har ett av disse; en oppgave eller jobb har det
verste blant delene sine.

| Utfall | Betyr |
| --- | --- |
| `ok` | Kontrollert og i orden |
| `advarsel` | Virker, men noe bør ses på, f.eks. data som ikke er hentet på lenge |
| `feil` | Virker ikke, eller ga et svar appen ikke kan bruke |
| `ikke_aktuelt` | Gjelder ikke stoffet, f.eks. en side uten noe legemiddel i CYPinfo |

En kontroll har `id`, `status`, `melding` (på norsk), og eventuelt `rpc`,
`ms` og `antall`.

### `status.json`

| Felt | Hva |
| --- | --- |
| `versjon` | Formen på resultatet, `1` |
| `status` | `kjorer` mens jobben går, ellers det samlede utfallet |
| `jobb.gren`, `jobb.foresporsel_commit`, `jobb.foresporsel_sha256` | Hvilken forespørsel resultatet gjelder |
| `jobb.kode_commit`, `jobb.kjoring` | Koden på `main` som kjørte, og lenken til kjøringen i Actions |
| `jobb.startet_kl`, `jobb.ferdig_kl` | Tidspunktene |
| `foresporsel`, `referanse` | Forespørselen slik den ble lest, med standardverdiene fylt inn |
| `feil` | Det som stoppet jobben før stoffene, f.eks. en ugyldig forespørsel |
| `bruker` | Kontrollene av System Bot: innloggingen, og at den ikke er administrator |
| `stoffer.<stoff>` | Utfallet per stoff, og per oppgave med fila detaljene står i |

### Funksjonstesten

| Kontroll | Hva |
| --- | --- |
| `les_stoff` | Den publiserte siden finnes, med riktig nøkkel |
| `sidemodell` | Siden kan settes sammen slik appen viser den |
| `referanser` | Alle referansene siden siterer, kom med i svaret |
| `utkast_skjult` | En vanlig bruker ser ikke utkastet |
| `stoffliste` | Siden står i lista over fagsider |
| `endringslogg` | `les_endringslogg` for siden, slik «Endringslogg» viser den: antall publiserte endringer, og hvor mange som står på en person og på en agent. Ikke aktuell når siden ikke har noen |
| `fest`, `preparatvisning` | `les_legemidler` for virkestoffene siden er koblet til, og preparatseksjonen. Advarsel når FEST-kopien er eldre enn tre døgn. Koblet, men uten preparater i FEST: `ok`, og meldingen sier at preparatene, interaksjonene og preparatomtalene mangler (manglende data, ingen feil). Uten kobling: advarsel som ber om FEST-oppslaget og koblingen før kurateringen; vurdert som `ingen_i_fest` er ikke aktuell, og `trenger_vurdering` en advarsel. Begrunnelsen skrives aldri i resultatet |
| `varseltrekant` | At hvert preparatnavn FEST har merket med varseltrekant, står som merket i «Påvirkning av kjøreevne», og ingen andre. Tellingen går rett på radene fra FEST. Ikke aktuell når ingen er merket; `antall.uten_opplysning` er merkevarene FEST ikke har opplysningen for. Advarsel når kopien er lest før feltet kom med |
| `faste_grenser` | De faste grensene siden skal vise (`docs/faginnhold.md`), i hver enhet brukeren kan velge. Feil når forskriften har en grense for stoffet og siden ikke viser den. Advarsel når molekylvekten mangler, så grensen ikke kan vises i µg/L. Ikke aktuell uten grense |
| `interaksjoner`, `interaksjonsvisning` | `les_sideinteraksjoner` for virkestoffene siden er koblet til, og interaksjonsseksjonen. Tallet er interaksjonene seksjonen viser («Bør unngås» og «Forholdsregler bør tas») |
| `bivirkninger`, `bivirkningsvisning` | `les_bivirkninger`, og at appen viser alle radene den får (`antall.rader` mot `antall.rader_appen_viser`) |
| `cypinfo`, `cypinfovisning` | `les_cypinfo` for de samme legemidlene som siden (FEST-koblingen og koblingslisten), og CYPinfo-kortene i «Farmakogenetikk». Ikke aktuell når siden ikke har noe CYPinfo kan ha, eller CYPinfo er stanset. Advarsel når kopien er eldre enn ti døgn eller aldri er hentet |
| `kjemi`, `kjemivisning` | `les_kjemi` for forbindelsene stoffet har i registeret over forbindelser (`docs/kjemi.md`), og seksjonen «Kjemiske grunndata» med formel og molekylvekt. Feil når svaret har en forbindelse stoffet ikke er koblet til, når InChIKey eller formel i kopien ikke er den koblingen ble kontrollert mot, eller når appen forkaster rader. Advarsel for en forbindelse som ikke er hentet eller ikke er koblet sikkert, og når PubChem er eldre enn ti døgn |
| `laboratorieanalyser`, `laboratorievisning` | `les_laboratorieanalyser` for komponentene i Farmakologiportalen forbindelsene er koblet til (`docs/farmakologiportalen.md`), og seksjonen «Analyse ved norske laboratorier» med måleområdene i hver enhet brukeren kan velge. Feil når en koblet komponent mangler i kopien eller er en gruppeanalyse, når appen forkaster rader, eller når en verifisert rad ikke regnes om selv om PubChem har molekylvekten. Advarsel når komponenten har fått et annet navn i portalen, og når kopien er eldre enn tre døgn eller aldri er hentet |

Funksjonstesten tar ikke med det appen fikk fra kallene, bare om det virket
og hvor mye som kom (`antall`). Meldingene nevner ikke innhold, navn eller
ID-er fra fagsiden. En feil fra databasen eller appen står bare med typen og
koden, f.eks. «les_stoff feilet (kode 22P02, HTTP 400; teksten publiseres
ikke)», aldri med teksten, som kan ha med data bak innloggingen
(`offentligFeil` i `src/kuratorjobb/modell.ts`). Gjør det samme kallet selv
for å se hele feilen. Det samme gjelder `feil` i `status.json`.

### Preparatomtalene

Uten `spc.adresser` hentes preparatomtalene FEST oppgir for preparatene med
virkestoffene siden er koblet til, slik appen leser dem (`les_legemidler`).
Adressene i FEST kommer fra DMP.

At ingen fil fra DMP ble funnet, betyr aldri at SPC-behovet er dekket.
Kontrollen `dekning` er `ok` bare når hvert preparat FEST oppgir for stoffet,
har en preparatomtale som ble hentet og godkjent. Ellers er den en advarsel,
også når ingen fil ble hentet, og hvert preparat uten en hentet omtale står i
`dekning.mangler` med varenavn, produsent, ATC, form og `grunn`:

| `grunn` | Betyr |
| --- | --- |
| `uten_omtale` | FEST oppgir ingen preparatomtale, f.eks. for et sentralt godkjent legemiddel med omtalen hos EMA |
| `ikke_dmp` | FEST oppgir en adresse som ikke er DMPs (står i `adresse`); den hentes ikke |
| `ikke_hentet` | Fila kunne ikke hentes eller besto ikke kontrollen |
| `utelatt` | Over `spc.maks` |
| `ikke_valgt` | Forespørselen oppga andre adresser i `spc.adresser`. Bare dette gir `ikke_aktuelt` i stedet for en advarsel; `dekket` er likevel `false` |

`dekning.mangler` er lista over preparatomtaler som må skaffes et annet sted,
som hos EMA.

`spc.json` har:

- `adresser`: én rad per adresse som ble hentet: `adresse`,
  `endelig_adresse`, `hentet_kl`, hodene DMP sendte (`content-length`,
  `content-md5`, `last-modified`, `etag` …), `preparater` (merkevarene i FEST
  som viser til den), kontrollene, og `dokument`, SHA-256 av fila.
- `dokumenter`: én per ulik fil (flere styrker deler ofte samme omtale):
  `sha256`, `bytes`, `pdf` (antall sider, PDF-ens egne datoer og tittel),
  `filer` (originalen, tekstuttrekket per side og sidebildene), og
  `avsnitt_4_8`: sidene «4.8 Bivirkninger» står på, funnet etter overskriftene
  i teksten — et hjelpemiddel for å finne fram, ikke en tolkning.
- `utelatt`: adresser over `spc.maks`.
- `dekning`: `dekket`, `preparater` og `hentet` (preparatene i FEST, og hvor
  mange av dem som har en hentet omtale), `dokumenter`, og `mangler` (over).

Kontrollene av hver fil: at hver adresse på veien var DMPs (`adresse`), at DMP
svarte 200 (`http`), at lengden og MD5-summen er de DMP oppga (`lengde`,
`kontrollsum`), at fila er en hel PDF etter innholdet (`pdf`: begynner med
`%PDF-` og har `%%EOF`), hvilken innholdstype DMP oppga (`innholdstype`:
advarsel når det ikke er `application/pdf`, f.eks. `application/octet-stream`,
men fila er en PDF; feil når den heller ikke er det), at den kan leses og hvor mange sider den har (`pdfinfo`), at teksten
kunne trekkes ut (`tekst`; advarsel ved lite tekst, som i en skannet PDF), og
at det ble ett bilde per side (`sidebilder`). Sidebildene er PNG i gråtoner,
150 dpi som standard: rundt 300 kB per side.

## Begrensninger

- **Binærfilene.** PDF-ene og sidebildene er vanlige filer på grenen. Om de kan
  hentes, avhenger av GitHub-verktøyet kuratoren har: noen gir filinnholdet
  direkte, andre som base64, og noen bare tekstfiler. Tekstfilene og JSON-en
  kan alle hente. Prøv `sider/side-001.png` i første pilot; går det ikke,
  står tekstuttrekket og `avsnitt_4_8` uansett.
- **Tiden.** En jobb starter som regel innen et minutt etter commiten, men
  GitHub kan bruke lenger tid. Funksjonstesten tar sekunder per stoff;
  preparatomtalene rundt ti sekunder per fil. `status.json` med `kjorer` og
  lenken i `jobb.kjoring` viser at jobben er i gang.
- **Én jobb per gren om gangen.** Kommer en ny forespørsel mens en jobb går,
  venter den nye. Bruk en egen gren per stoff eller kuratering.
- **Grenene vokser.** Hver kjøring med preparatomtaler legger til noen
  megabyte. Slett jobbgrenen når kurateringen er ferdig.
- **System Bot** er en vanlig bruker og ser bare det publiserte. Utkast,
  historikken til upubliserte endringer og administratorfunksjoner testes
  ikke.
- **EMA.** Preparatomtaler for sentralt godkjente legemidler ligger hos EMA og
  har ingen adresse i FEST; de hentes ikke, men står i `dekning.mangler`.

## Sikkerheten

- Funksjonstesten, kurateringskøen og kildeovervåkingen for Verktøy logger inn
  som **System Bot** (brukernavnet `systembot`, `SYSTEMBOT` i
  `src/kuratorjobb/testbruker.ts`), en teknisk konto som er en vanlig bruker
  uten systemrolle, med Sandkasse som eneste fagmiljø. Den er dermed ingen
  medarbeider i et virkelig fagmiljø, og leser det felles innholdet (fagsidene,
  stoffregisteret, endringsloggen og datakildene som FEST) som alle andre.
  Den gjør ingen faglige endringer, og står ikke som aktør for noen i
  endringsloggen (`docs/innholdsendringer.md`). Kontoen het `kuratortest`
  («Kurator Bot») til 3.12.2026 (#698, `20261203131900_systembot.sql`).
- Passordet ligger som hemmeligheten `OUSFAR_TESTPASSORD` i GitHub-miljøet
  `kuratortest` (navnet er fra før omdøpingen; et miljø kan ikke gis nytt navn
  uten at hemmelighetene legges inn på nytt), som bare `main` får bruke.
  Brukernavnet er ikke hemmelig og står i koden. Hemmeligheten
  `OUSFAR_TESTBRUKER` (det gamle brukernavnet, prøvd til omdøpingen var rullet
  ut) leses ikke lenger og kan slettes i GitHub. Jobben som videresender fra jobbgrenene, har ingen hemmeligheter, og
  en endret arbeidsflyt på en jobbgren får ikke tak i dem.
- Skriptet skriver aldri ut passordet eller feilmeldingen fra innloggingen.
- Repoet, jobbgrenene og loggene i Actions er offentlige. Resultatet har bare
  utfall, tall og offentlige data (over); testen sjekker at innholdet bak
  innloggingen ikke kommer med i funksjonstesten.
- Den skrivebeskyttede brukeren kuratoren bruker i Supabase, er ikke endret.
- Jobben skriver bare på grener under `kuratorjobb/` (`JOBBGREN` i
  `src/kuratorjobb/modell.ts`), og bare i `kuratorjobb/resultat/`.
- Testene sjekker at jobben bare kjører fra `main` i miljøet `kuratortest`, at
  ingen felt fra forespørselen settes inn i et skript, og at `kuratorjobb/`
  aldri havner på `main` (`src/__tests__/kuratorjobb.test.ts`).

## Oppsettet (én gang)

System Bot og hemmeligheten finnes i produksjonen. I et nytt miljø settes de
opp av en systemarkitekt:

1. Lag en vanlig bruker med brukernavnet `systembot` i Sandkasse (hovedmenyen
   → Administrasjon → Brukere → Opprett bruker), og fullfør
   førstegangsoppsettet med den: logg inn med det midlertidige passordet, velg
   et nytt passord og navnet «System Bot». Gi den aldri adminrollen eller et
   medlemskap i et virkelig fagmiljø.
2. I GitHub: repoet → Settings → Environments → New environment →
   `kuratortest`. Under «Deployment branches and tags» velges «Selected
   branches and tags», og `main` legges til.
3. I samme miljø, «Environment secrets» → Add secret: `OUSFAR_TESTPASSORD`
   (passordet).

Uten System Bot stopper funksjonstesten med en feil som sier det. SPC-
hentingen med `spc.adresser` virker uten, men da uten preparatene fra FEST.

## Kurateringskøen

Når kuratoren arbeider fra kurateringskøen (`docs/kurateringsko.md`), gir
køen jobbgrenen (`kuratorjobb/<oppgave-ID>`), og oppgave-ID-en settes i
`referanse`. `"stoffer": "alle"` med bare funksjonstesten kontrollerer alle
fagsidene i én jobb, f.eks. før og etter en runde.

## Koden

| Hvor | Hva |
| --- | --- |
| `.github/workflows/kuratorjobb.yml` | Arbeidsflyten: videresendingen og jobben |
| `scripts/kuratorjobb.ts` | Jobben: innloggingen, oppgavene, hentingen og PDF-verktøyene (`pdfinfo`, `pdftotext`, `pdftoppm`) |
| `src/kuratorjobb/modell.ts` | Formen på forespørselen og resultatet, grenene og stiene |
| `src/kuratorjobb/foresporsel.ts` | Lesingen og kontrollen av forespørselen |
| `src/kuratorjobb/funksjonstest.ts` | Funksjonstesten, med appens egne lesere |
| `src/kuratorjobb/testbruker.ts` | Innloggingen som testbrukeren, som kurateringskøen også bruker |
| `src/kuratorjobb/spc.ts` | DMPs adresser, preparatomtalene i FEST, og kontrollen av filene |
| `src/__tests__/kuratorjobb.test.ts` | Testene, med funksjonstesten mot en ekte database |
