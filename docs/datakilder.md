# Endringer og driftstatus for datakildene

Leses når noe som har med endringsloggen for datakildene eller driftstatusen
for FEST, PubChem, Farmakologiportalen og CYPinfo skal endres: hva som regnes som en klinisk
endring, hva som logges, eller panelet «Datakilder». Kildene selv står i
`docs/legemiddeldata.md`, `docs/kjemi.md`, `docs/farmakologiportalen.md` og
`docs/cypinfo-integrasjon.md`; de avviklede CPIC og ClinPGx i `docs/cpic.md` og
`docs/clinpgx.md`.

**Farmakogenetikken (#437):** CYPinfo skal være den eneste automatiske
farmakogenetiske kilden. CPIC og ClinPGx er tatt helt ut: koden er fjernet,
skjemaene `cpic` og `clinpgx` er slettet fra databasen etter en arkivkopi
(Peder 23.11.2026, #540, `*_slett_cpic_og_clinpgx.sql`), og de står ikke
lenger i «Datakilder» (Peder 24.11.2026, #554). Endringsloggen for begge står
urørt i `datakilder.endringer` og i arkivet
(`arkiv/2026-11-23-cpic-clinpgx/` i prosjektfilene), men `datakilder_status`
sender den ikke, og panelet viser den ikke. Planen står i
`docs/cypinfo-integrasjon.md`.

Formålet er at en administrator skal se om synkroniseringene går som de skal,
og hva som må gjøres når de ikke gjør det (vinduet «Datakilder»), og at
endringene i kildene logges så de kan spores tilbake til kjøringen og
Nanomols lesing av kilden (loggen, som leses i databasen). Ingenting her vises
for sluttbrukerne, og det sendes ingen varsler.

## Hva som logges

Triggere på datatabellene i skjemaene `pubchem`, `farmakologiportalen` og
`cypinfo` (før 23.11.2026 også `clinpgx` og `cpic`) ser radene før og
etter hvert bytte og skriver til `datakilder.endringer`
(`supabase/migrations/*_datakilder_endringer.sql`). Synkroniseringsfunksjonene
er ikke endret; alt som bytter inn data, logges likt. Triggerne kjører i samme
transaksjon som byttet, så et bytte som avvises (for lite, ødelagt, henger ikke
sammen), etterlater ingenting i loggen.

| Art | Når |
| --- | --- |
| `grunnlag` | Første gang noe hentes, f.eks. forbindelsene i PubChem. Én føring med antallet, ikke én per objekt |
| `ny` | Et objekt som ikke fantes, eller som var utgått og er tilbake (`spor.tilbake`) |
| `endret` | Et objekt der noe er ulikt: de leste dataene, eller bare rådataene |
| `fjernet` | Et objekt som er borte fra kilden |

Hver føring har kjøringen (`synk_id`), typen, kildens ID, objektet den hører
til når kilden har det (`kontekst`), en etikett i klartekst, feltene som er
endret, verdiene før og etter i de feltene, og `spor`. Føringene fra ClinPGx
og CPIC (før 23.11.2026) har også kildens egen merknad (`spor.kildenotat`) og
CPICs versjonsnummer (`spor.cpic_versjon`); formen deres står i `docs/clinpgx.md`
og `docs/cpic.md`.

- PubChem: parserversjonene før og etter, når OUSFARs lesing er endret. Er
  svaret fra PubChem det samme og bare lesingen ny, er endringen metadata.
- Farmakologiportalen: det samme, med parserversjonene. Etiketten for en
  analyse er navnet, laboratoriet og prøvematerialet.
- CYPinfo: det samme, med parserversjonene. En endring som bare står i de
  leste dataene (en endret tekst for en anbefaling eller for et
  legemiddel uten relevante gener, gener som er kommet til eller borte), er en
  endring hos CYPinfo når parserversjonen er den samme. Etiketten for en
  anbefaling er legemiddelet med genene og fenotypene, og for et genresultat
  genet, allelene og fenotypen.

Rådataene ligger fortsatt i tabellene, og kjøringene i hver kildes
`synkroniseringer`. For ClinPGx og CPIC står de bare i arkivet (#540).

## Klinisk eller metadata

Avgjøres deterministisk av feltene som er endret, med reglene i
`datakilder.feltregler`:

1. Regelen for feltet, ellers for typen (`felt = '*'`), ellers **klinisk**.
   Et felt uten regel — også et nytt felt fra kilden — regnes altså som
   klinisk, så ingenting havner blant metadataene av seg selv.
2. En endring er klinisk når minst ett endret felt er klinisk.
3. Et felt som bare finnes på den ene siden, er en endring i OUSFARs lesing
   (ny `PARSERVERSJON`), ikke i kilden, og teller som metadata.
4. Er de leste dataene like og bare rådataene ulike, er det metadata
   (`raa.<felt>`), f.eks. ny historikk hos ClinPGx, et felt OUSFAR ikke leser
   på et kjemikalie, eller en kolonne OUSFAR ikke leser i CPIC.
5. At noe kommer til eller forsvinner, følger regelen for typen.

Metadata er i dag:

| Kilde | Type | Felt |
| --- | --- | --- |
| ClinPGx | kjemikalie | alt, unntatt `finnes` (at kjemikaliet er borte fra ClinPGx, er klinisk) |
| ClinPGx | retningslinje, preparatomtale | `navn`, `legemidler`, `litteratur` |
| ClinPGx | klinisk annotasjon | `nummer`, `navn`, `poeng`, `legemidler`, `retningslinjer`, `preparatomtaler` |
| CPIC | legemiddel | alt, unntatt `retningslinje_id` |
| CPIC | gen | alt, unntatt `oppslagsmetode` |
| CPIC | retningslinje | `navn`, `url`, `clinpgx_id` |
| CPIC | par | `pmid`, `clinpgx_niva` |
| CPIC | genresultat_oppslag | `beskrivelse` |
| CPIC | allel | `pmid` |
| CPIC | alleldefinisjon, publikasjon, term, endring | alt |
| PubChem | forbindelse | `tittel`, `iupac`, `monoisotopisk_masse` |
| Farmakologiportalen | enhet, prøvemateriale, institusjon, laboratorium | alt |
| Farmakologiportalen | komponent | alt, unntatt `molvekt`, `cas` og `gruppe` |
| Farmakologiportalen | analyse | `navn`, `kode`, `akkreditert`, `laboratorium`, `institusjon` |
| CYPinfo | legemiddel | `varenavn`, `kategori`, `terapiomrade` |
| CYPinfo | anbefaling | `legemiddel` (navnet, som også står på legemiddelet) |

Reglene for ClinPGx og CPIC over er historiske: de er slettet sammen med
skjemaene (#540), og føringene fra før har nivået lagret.

Alt annet er klinisk: anbefalingene med betingelser, klassifisering,
populasjon og kommentarer; genresultatene og diplotypene; allelfunksjonene;
parene; retningslinjenes gener og bruksmerknad; i ClinPGx sammendraget,
genene, flaggene for dosering og alternativ, testingen, evidensnivået,
varianten og fenotypene. Endres en regel, gjøres det i en ny migrasjon, og
tabellen over oppdateres.

## Vern mot ødelagte svar

Det som ligger fra før, står når en ny henting er ødelagt eller åpenbart
ufullstendig:

- **CPIC** (`docs/cpic.md`): alt eller ingenting. Antallet rader må stemme
  med det API-et oppgir, hver type må ha minst 80 % av radene fra før, og
  uttrekket må henge sammen.
- **ClinPGx** (`docs/clinpgx.md`): ett kjemikalie om gangen. En type med
  minst fire annotasjoner kan ikke falle under halvparten, og et svar med ett
  objekt som ikke kan leses eller har en annen form enn ventet
  (strukturkontrollen), byttes ikke inn.
- **PubChem** (`docs/kjemi.md`): det som består kontrollen, i én
  transaksjon. En forbindelse der PubChem oppgir en annen InChIKey eller formel
  enn koblingen ble kontrollert mot, byttes ikke inn (konflikt), og mangler
  mange i svaret eller kan de ikke leses, byttes ingenting inn.
- **Farmakologiportalen** (`docs/farmakologiportalen.md`): alt eller
  ingenting. Hver type må ha minst 80 % av radene fra før (komponenter og
  analyser 90 %), og strukturkontrollen avviser lister der felt lesingen
  bygger på, mangler i mer enn 5 % av radene.
- **CYPinfo** (`docs/cypinfo-integrasjon.md`): alt eller ingenting. Hver type
  må ha minst 80 % av radene fra før; strukturkontrollen avviser katalogen
  eller gentabellen når mer enn 5 % av radene har feil form, og rapporten
  leses strengt. Et tomt svar der alle legemidlene er spurt, et svar for noe
  som ikke ble spurt om, og et legemiddel med færre gener enn sist stanser
  byttet (det siste godtas ved «Hent på nytt», med en merknad).
- **FEST** (`docs/legemiddeldata.md`): alt eller ingenting. Hver type må ha
  minst 80 % av radene fra før, og strukturkontrollen avviser et uttrekk der
  sentrale felt eller koblinger plutselig er borte fra nesten alle postene.

Strukturkontrollene er heuristiske sikkerhetsnett mot sannsynlige brudd i
kildenes format, ikke en garanti for at enhver endring oppdages; hva de ikke
fanger, står i dokumentet for hver kilde.

Det som likevel forsvinner — en retningslinje for mye, en anbefaling som er
borte — er en `fjernet`-føring, klinisk, og står i loggen.

## Driftstatusen

`datakilder_status(antall)` (bare administratorer; andre får 42501) gir de ti
siste kjøringene per kilde (FEST, PubChem, Farmakologiportalen, CYPinfo) med antallet kliniske
endringer, metadata og grunnlag (FEST: radene i `antall`), siste kjente versjon per kilde (fra en vellykket kjøring,
også når den siste ikke fikk den oppgitt), når siste vellykkede henting var
(`sist_vellykket_kl`: bare fullførte og uendrede kjøringer, også før de ti,
`*_datakilder_sist_vellykket_uten_delvis.sql`), og de siste endringene per kilde
(200 som standard, høyst 1000), så mange endringer i den ene kilden ikke
skyver den andre ut. Endringene sendes bare for kildene som har kjøringer der,
så føringene fra CPIC og ClinPGx blir i tabellen
(`*_datakilder_uten_cpic_og_clinpgx.sql`, #554).

I appen: hovedmenyen → «Administrasjon» → «Datakilder» (bare for
systemarkitektene, `src/components/konto/Datakilder.tsx`, #821). Vinduet er et
enkelt kontrollpanel: administratoren skal med ett blikk se om en kilde
virker, og hva som eventuelt må gjøres. Hver kilde har ett kort med bare dette:

- navnet og statusen (`vurderKilder` i `src/datakilder/status.ts`):
  **I orden** når siste henting lyktes innenfor intervallet; **Feil** når
  siste kjøring feilet, var delvis eller har stått uferdig i over en halvtime,
  eller når siste vellykkede henting er eldre enn intervallet og ett døgn til;
  **Henter …** mens en henting pågår (med venteindikatoren); **Ukjent** når
  ingen henting er logget, eller statusen ikke kan leses. Intervallet leses av
  cron-uttrykket i `vercel.json` (FEST hver natt, så to døgn; PubChem hver
  uke, så åtte døgn); Farmakologiportalen og CYPinfo kjøres av GitHub Actions
  og har intervallet i `KILDEOPPSETT` (hver natt og hver uke);
- **siste vellykkede henting**, som dato og klokkeslett, eller «Aldri». Bare
  fullførte og uendrede kjøringer teller; en delvis kjøring er en feil;
- **Hent på nytt**, som gjør det samme som den planlagte jobben med
  administratorens innlogging (`POST /api/legemiddeldata-synk`,
  `/api/pubchem-synk`, `/api/farmakologiportalen-synk` eller `/api/cypinfo`).
  Knappen er sperret mens kilden henter. Når hentingen er ferdig, leses
  statusen på nytt; avviser serveren hentingen før den er logget, vises det
  som en feil (`medAvvistHenting`). Mens en planlagt henting pågår, og etter
  en lesing som feilet, leses statusen hvert 15. sekund. `CRON_SECRET` og
  `SUPABASE_SECRET_KEY` blir på serveren;
- ved **Feil** én anbefalt handling, som appen velger selv: **Prøv å hente på
  nytt** når feilen sannsynligvis går over (kilden svarte 429 eller 5xx,
  tidsavbrudd, brudd i nettet eller databasen, eller ingen feiltekst), og
  **Be en kodeagent om å rette feilen** når feilteksten tyder på noe som må
  rettes (ny form på svaret, strukturkontrollen, 4xx, en feil i koden), når
  hentingen har mislyktes to ganger på rad (`GJENTATTE_FEIL`), eller når den
  planlagte hentingen er for gammel. Da står **Kopier prompt til kodeagent**,
  som kopierer en ferdig prompt (`src/datakilder/prompt.ts`): repoet, kilden,
  endepunktet, den planlagte jobben og dokumentasjonen, tidspunktene for siste
  mislykkede og siste vellykkede henting, hvorfor appen anbefaler en
  kodeagent, de fem siste kjøringene med feiltekstene og merknadene fra den
  siste, og bestillingen om å finne årsaken, rette den og verifisere
  hentingen. Feiltekstene står i en kodeblokk som diagnostiske data, med
  beskjed om at de ikke er instrukser; alt som ligner nøkler, token og
  passord, er fjernet (`utenHemmeligheter`), og kjøringene sier bare om de
  ble utløst av den planlagte jobben eller en administrator.

Ingenting annet vises: kjøringene, endringene, versjonene, «Til vurdering»
(`antall.uavklarte`, `antall.merknader`, `antall.brudd`) og feiltekstene står
i databasen og leses med `datakilder_status`, men ikke i vinduet. En stanset
kilde skal ikke hentes og vises ikke. Er en kilde **Feil** eller **Ukjent**,
står det en prikk på menyknappen, på «Administrasjon» og på «Datakilder», og
menyknappen sier hvilke kilder som bør ses over (`kilderSomBorSesOver`, med
én endring per kilde fra `datakilder_status`). Den sjekkes når appen og fanen
åpnes, hvert femte minutt og når panelet lukkes.

## Stansede kilder

En kilde kan stanses på ubestemt tid i `src/datakilder/stans.ts`
(`STANSEDE_KILDER`, med dato og grunn). Da hentes ingenting: den planlagte
jobben tas ut av `vercel.json` (eller arbeidsflyten), og endepunktet svarer
410 med grunnen (`stansetSvar`), også for administratorer. Appen leser ingenting
fra kilden (leserne lages gjennom `omIBruk`), så den ikke vises noe sted, og funksjonstesten melder den som ikke
aktuell. «Datakilder» viser den ikke.

En kilde som er tatt helt ut, står ikke i `STANSEDE_KILDER`, men fjernes fra
`DATAKILDER` og `KILDEOPPSETT` (`src/datakilder/status.ts`), og vises ikke i
panelet. Ingen kilde er stanset nå.

**CPIC og ClinPGx er tatt ut.** CPIC ble stanset 6.11.2026 og dataene slettet
(`*_slett_cpic_og_gamle_forhandsvisninger.sql`); ClinPGx ble stanset
23.11.2026. Koden for begge er fjernet (#437), skjemaene er slettet
(`*_slett_cpic_og_clinpgx.sql`, #540), og fra 24.11.2026 står de ikke lenger i
«Datakilder» (#554). Det som er bevart: endringsloggen i `datakilder.endringer`,
arkivet i prosjektfilene, kildehenvisningene i fagsidene og
forbindelsesregisteret, og historikketiketten for koblingselementet
`clinpgxkobling` i gamle fagsideversjoner.

## Koden

| Hvor | Hva |
| --- | --- |
| `supabase/migrations/*_datakilder_endringer.sql` | Skjemaet `datakilder`, reglene, triggerne og `datakilder_status` |
| `supabase/migrations/*_fest_i_datakilder.sql` | FEST i `datakilder_status`, og `utlost_av` på FEST-kjøringene |
| `supabase/migrations/*_pubchem.sql` | PubChem i reglene, loggen og `datakilder_status` |
| `supabase/migrations/*_farmakologiportalen.sql` | Farmakologiportalen i reglene, loggen og `datakilder_status` |
| `supabase/migrations/*_cypinfo.sql` | CYPinfo i reglene, loggen og `datakilder_status` |
| `src/datakilder/status.ts` | Lesingen av statusen, vurderingen og anbefalingen, «Hent på nytt» |
| `src/datakilder/prompt.ts` | Prompten til kodeagenten, uten hemmeligheter |
| `src/components/konto/Datakilder.tsx`, `src/styles/datakilder.css` | Panelet |
| `src/__tests__/kjemi.test.ts`, `farmakologiportalen.test.ts`, `cypinfo.test.ts` | Endringsloggen, mot en ekte database, for hver kilde |
| `src/__tests__/datakilder.test.ts`, `datakildevisning.test.tsx`, `datakildeprompt.test.ts` | Lesefunksjonen, tilgangen, vurderingen, panelet og prompten |
| `src/__tests__/legemiddeldata.test.ts` | FEST-feil i statusen, og «Hent på nytt» for FEST |

## Begrensninger

- En regel om hva som er klinisk er et skjønn; ved tvil er feltet klinisk.
- Loggen ryddes ikke. Den vokser bare når kildene endres.
- FEST har ingen endringslogg per objekt; bare antallet nye, endrede og
  utgåtte rader per kjøring.
