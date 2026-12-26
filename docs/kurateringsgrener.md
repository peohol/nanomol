# Kurateringsgrener

Leses av den som arbeider i, kontrollerer eller bygger videre på
kurateringsgrenene. Prinsippene og arkitekturvalgene står under; visjonen,
fasene A–F og loggen fra utviklingen står i Git-historikken
([visjonen](https://github.com/peohol/nanomol/blob/b084910763c073a6a93ef35acf522aaac8a59299/docs/kurateringsgrener-visjon.md),
[fremdriften](https://github.com/peohol/nanomol/blob/b084910763c073a6a93ef35acf522aaac8a59299/docs/kurateringsgrener-fremdrift.md)). Hvordan Nanomol Fag
bruker grenene, står i [kuratering-prosjekt.md](kuratering-prosjekt.md).

En kurateringsgren er en isolert arbeidsversjon av én fagside. Den bygger på
en hel sideversjon (`public.sideversjoner`, se `docs/faginnhold.md`), og
ingenting i den er synlig på den publiserte siden eller i noens utkast før hele
grenen publiseres samlet, etter en uavhengig faglig godkjenning av nøyaktig den
revisjonen og en bestått prøvepublisering. Høyst én gren er aktiv per side.

## Prinsippene

1. **Publisert er beskyttet.** Arbeid, delvise lagringer, avbrudd og
   forkastede forslag endrer aldri det en vanlig leser ser.
2. **Én aktiv gren per stoff**, sikret i databasen, ikke bare i appen.
3. **Ingen mennesker redigerer en aktiv gren.** Kontrollører kommenterer og
   avgjør status; agentens skriverett er egen, avgrenset og kontrollerbar.
4. **Én eksakt revisjon godkjennes.** En ny faglig endring etter
   godkjenningen opphever den.
5. **Publiseringen er atomisk:** hele den godkjente versjonen blir ny
   hovedversjon, med referanser og revisjonsføring, eller ingenting.
6. **Ingen stille overskriving.** Er hovedversjonen eller et delt objekt
   endret etter forgreningen, kreves avstemming og ny kontroll.
7. **Historikken bare vokser:** sideversjoner, arbeidsrevisjoner,
   kommentarer, svar, beslutninger og gjenopprettinger bevares. Unntaket er
   arbeidet underveis i en avsluttet kuratering, som slettes etter fristen
   («Historikken»).
8. **De faglige standardene står** (kildeprioritering, dekningsmatriser,
   blindfasen i de novo-kurateringer, påstandsnære referanser, norske
   referanseområder, kontroll av kvantitative data); de svekkes ikke for å øke
   gjennomstrømningen.
9. **Sikkerhet gjelder også KI.** Agentidentitet og rettigheter kontrolleres
   på serveren, og ingenting bak innloggingen, ingen hemmeligheter og ingen
   pasientopplysninger havner i GitHub eller logger.
10. **Automatiske kilder er fasit i sine egne systemer.** FEST, PubChem,
    Farmakologiportalen og CYPinfo dupliseres ikke som redaksjonell tekst.

## Arkitekturvalgene

Endres et valg, endres det her først.

1. **Grenene er en egen lagring ved siden av objektmodellen, ikke en tredje
   tilstand.** Objektmodellen forutsetter nøyaktig `utkast` og `publisert`. En
   gren lagrer øyeblikksbilder av objektene den endrer, i samme form som
   revisjonene, i skjemaet `kuratering`. Ved publisering skrives de inn
   gjennom den vanlige veien (`intern.skriv` og revisjonene), så de samme
   kontrollene gjelder.
2. **Grenen bygger på en hel sideversjon.** Forhåndsvisningen er
   grunnversjonen med grenens endringer, og nøyaktig det publiseres. Er siden
   publisert på nytt etter forgreningen (også en delt referanse fra en annen
   side), stopper publiseringen med en konflikt; grenen oppdateres til den
   nye grunnversjonen, og godkjenningen faller bort.
3. **Sideversjoner er manifest, ikke kopier**: de eksakte revisjonene av
   siden, kortene, referansene og de gjeldende bivirkningsimportene. En utsatt
   trigger lager manifestet ved slutten av hver transaksjon som publiserer noe
   en side viser, bare når det er endret. Fra før systemet finnes én
   basisversjon per side (`opphav = 'basis'`); ingen eldre er fabrikert
   (`docs/faginnhold.md`, «Sideversjoner»).
4. **Grenen endrer bare sin egen side.** Den kan bruke en publisert referanse
   uendret, men aldri endre en eksisterende, siden den deles med andre sider.
   Strukturerte bivirkningsimporter ligger i grenen som importfiler og legges
   inn ved publiseringen.
5. **Publiseringen er én transaksjon** (`kuratering.publiser`), og
   prøvepubliseringen er den samme publiseringen i en del-transaksjon som
   rulles tilbake (se «Prøvepubliseringen» og «Publiseringen»).
6. **Agentene har egne identiteter og roller**, og tilgangen går gjennom
   serveren (`src/server/tilgang.ts`), som kaller `kuratering` med den
   hemmelige nøkkelen. Kurateringskøen leser grenstatus med GitHubs
   OIDC-token, uten hemmeligheter.
7. **Sanntid er målrettet spørring** (`useJevnligSjekk`, oftere når «Følg
   agenten» er på), uten fagtekst i statusen og uten Supabase Realtime.
8. **Fagkontrollen bor i appen.** Kommentarer, svar, kontrollrunder,
   godkjenninger, evidensjournal og dekningsmatrise lagres i databasen, bak
   innloggingen. GitHub har bare kode, tester og ikke-sensitive statuser.

## Hvem som gjør hva

| Hvem | Kan |
| --- | --- |
| Kuratoren (agent med rollen `kurator`, i dag Claude) | lage og aktivere en fagside (se [Fagsidene og laboratoriene](#fagsidene-og-laboratoriene)), åpne en gren, skrive i sin egen gren, lagre arbeidsdokumenter, melde aktivitet, sende til kontroll, oppdatere til ny grunnversjon, publisere etter godkjenning, forkaste sin egen gren |
| Kontrolløren (agent med rollen `kontrollor`, i dag Claude-kontrolløren i Nanomol Fag) | lese alle grener, vurdere en revisjon: `godkjent` eller `endringer` |
| Administratorene | lese, vurdere, publisere, stanse, gjenoppta og forkaste; gi agentene nøkler |
| Andre brukere | ingenting i grenene; de ser bare statusen til kurateringene per fagside (se [Status per fagside](#status-per-fagside)) |

En agent vurderer aldri en gren den selv kuraterer, og ingen mennesker skriver
i en aktiv gren. Agentene er i `kuratering.agenter`; nøkkelen lagres bare som
SHA-256 og vises én gang når en administrator lager den (`ny_agentnokkel`).

## Inngangene

Alt går gjennom to funksjoner. Skjemaet `kuratering` er stengt for API-rollene.

- `public.kuratering_agent(nokkel, handling, data)` — agentene, bare gjennom
  serveren (tjenesterollen), med agentens nøkkel.
- `public.kuratering_admin(handling, data)` — administratorene, fra appen.

`data` er et JSON-objekt. Svaret er JSON. Feilene har SQLSTATE: `42501`
(rolle eller nøkkel), `22023` (ugyldig eller ikke tillatt nå), `PT404`
(finnes ikke), `PT409` (konflikt: feil revisjon, eller siden er publisert på
nytt).

| Handling | Hvem | `data` |
| --- | --- | --- |
| `oversikt` | alle | `{stoff?, alle?}`: sammendragene, uten fagtekst, med når grenen fikk statusen sin (`status_kl`), og for en aktiv gren de åpne sperrende trådene (`apne_sperrer`) og de åpne trådene som venter på svar fra kuratoren (`venter_pa_kurator`) |
| `apne` | kurator | `{stoff, formaal, art?: "kuratering" \| "de_novo"}` |
| `les` | kurator (egen), kontrollør, admin | `{gren, revisjon?}` |
| `status` | kurator (egen), kontrollør, admin | `{gren}`: status, revisjon, runde, aktiviteten, når kuratoren sist kalte inn, antallet åpne sperrende tråder, `endring` (den siste hendelsen utenom aktiviteten) og `konflikt` (siden er publisert på nytt etter grunnversjonen); ingen fagtekst |
| `skriv` | kurator | `{gren, forventet_revisjon, endringer, melding?}` |
| `aktivitet` | kurator | `{gren, tekst, seksjon?, objekt?}` |
| `dokument` | kurator | `{gren, art, innhold}` |
| `les_dokument` | kurator (egen), kontrollør, admin | `{gren, art, versjon?}` |
| `avslutt_blindfase` | kurator | `{gren}` |
| `til_kontroll` / `trekk_fra_kontroll` | kurator | `{gren, revisjon}` (den siste; fra `tilbakemelding` også uten en ny revisjon, se [Statusene](#statusene)) / `{gren}` |
| `vurder` | kontrollør, admin | `{gren, revisjon, runde, beslutning, begrunnelse}`; begrunnelsen kreves også ved `godkjent` (hva som er kontrollert). Et kall fra en annen kontrollrunde avvises (`PT409`) |
| `oppdater_grunnlag` | kurator | `{gren}` |
| `publiser` | kurator (egen), admin | `{gren, revisjon}` |
| `stans` / `gjenoppta` | admin | `{gren, grunn?}` / `{gren}` |
| `forkast` | kurator (egen), admin | `{gren, grunn?}` |
| `agenter` / `ny_agentnokkel` | admin | `{}` / `{agent}` |
| `gjenopprett_versjon` | admin | `{stoff, nr, grunn?}` |
| `kommentarer` | kurator (egen), kontrollør, admin | `{gren, apne?}` |
| `kommenter` | kurator (egen), kontrollør, admin | `{gren, tekst, art?: "merknad" \| "sperrende", anker?, klient_id?}` eller `{gren, tekst, svar_pa, klient_id?}`; svarer `{id, traad, kl, lagret: true}` (se [Kommentarene](#kommentarene)) |
| `lukk_kommentar` | se [Kommentarene](#kommentarene) | `{gren, kommentar, tekst?, klient_id}`; svarer `{traad, status, klient_id}`. En agent må sende `klient_id` (se [Et kall som gjentas](#et-kall-som-gjentas)) |
| `gjenapne_kommentar` | kontrollør, admin | `{gren, kommentar, tekst, klient_id}`, som `lukk_kommentar` |
| `fagsider` | alle | `{}`: fagsidene og kategoriene, uten fagtekst (se [Fagsidene og laboratoriene](#fagsidene-og-laboratoriene)) |
| `ny_fagside` | kurator | `{navn, nokkel?, kategori?, oppsummering?, fest?}` |
| `sok_virkestoff` | alle | `{sok?, fest_id?, antall?, med_utgatte?}`: virkestoff i FEST-kopien (se [Fagsidene og laboratoriene](#fagsidene-og-laboratoriene)) |
| `laboratorieanalyser` | alle | `{laboratorium?, alle?}` |

Handlingene og hvem som har dem, står i `kuratering.handlingsliste`; en ny
handling er en funksjon `kuratering.h_<navn>` og en rad der, og for agentene
et verktøy i `src/kuratering/handlinger.ts` (en test holder dem i takt).

Agentene kaller serveren, som kaller `kuratering_agent` med den hemmelige
nøkkelen (`src/kuratering/endepunkt.ts`); nøkkelen kontrolleres i databasen:

- `POST /api/kuratering` med `Authorization: Bearer <agentnøkkel>` og
  `{"handling": "...", "data": {...}}`. Svarer med JSON, og med
  403/404/409/400 for feilkodene over.
- `POST /api/kuratering-mcp`: de samme handlingene som MCP-verktøy
  (`src/kuratering/handlinger.ts`), for MCP-klienter. Nøkkelen i
  `Authorization: Bearer`, som for HTTP. En nøkkel i adressen avvises, fordi
  adresser havner i forespørselslogger; en klient som ikke kan sende
  overskrifter, kan ikke bruke inngangen. Lag en ny nøkkel med
  `ny_agentnokkel` hvis en kan ha kommet på avveie. I tillegg har koblingen verktøyet `instruks`, som gir
  kontrollørinstruksen (`docs/kontrollorinstruks.md`) med kuratorprotokollen
  (`docs/kuratorprotokoll.md`) etter, slik de står i den utlagte versjonen; `initialize` og beskrivelsen av `oversikt` sier at den
  leses først. ChatGPT husker verktøylisten og `initialize` fra da koblingen
  ble lagt til (til noen trykker «Oppdater» på den), men henter hvert svar på
  nytt, så svaret på `oversikt` gjennom MCP har instruksen som første
  tekstelement, foran svaret fra databasen (`structuredContent` er det samme
  som før). Filene er den eneste kilden: de tas med i funksjonen med
  `includeFiles` i `vercel.json` og leses derfra, uten databasen. Mangler
  protokollen, gis instruksen med beskjed om hvor protokollen står. `instruks`
  tar ingen argumenter og gir ikke noe annet, og er ingen handling i
  databasen eller i `/api/kuratering`. Flyttes en av filene, følger
  `INSTRUKSFILER` i `endepunkt.ts` og `vercel.json` med (en test holder dem i
  takt).
- `POST /api/kuratering-ko`: grenene uten fagtekst (`public.kuratering_kostatus`),
  bare for kurateringskøen, med GitHubs OIDC-token for arbeidsflyten på `main`
  (`docs/kurateringsko.md`), og for administratorene.

Kuratoren kaller med `npm run kurator -- kall <handling>` og kontrolløren med
`npm run kontrollor -- kall <handling>`, hver med sin egen nøkkel
(`scripts/kurateringsagent.ts`, `docs/kuratering-prosjekt.md`).

`les` er det tyngste kallet for databasen. Verktøyet tar derfor vare på svaret
i maskinens midlertidige mappe (`src/kuratorprotokoll/grenlager.ts`): et nytt
`les` av den samme grenen det neste halve minuttet bruker det samme svaret.
Senere, eller når agenten har kalt noe annet i mellomtiden (også `status` og
`oversikt`, som kan ha vist noe nyere), spørres `status` først, og grenen hentes
på nytt når noe er endret. Alt agenten selv endrer i grenen, gjør svaret
ugyldig med en gang. En agent som
kaller endepunktet uten verktøyet, bør gjøre det samme: lese grenen én gang, se
på flere deler av det samme svaret, og bruke `status` eller `oversikt` for å se
om noe er nytt.

## Endringene

`skriv` tar en liste med endringer, i rekkefølge, og gir en ny revisjon av
grenen. Innholdet har samme form som revisjonene (`docs/faginnhold.md`).

| Endring | Virkning |
| --- | --- |
| `{"sett": id, "innhold": {...}}` | Endrer siden (navnet og nøkkelen står fast), et kort på siden, eller noe nytt i grenen |
| `{"ny": "innholdselement" \| "referanse", "id"?: uuid, "innhold": {...}}` | Et nytt kort på siden eller en ny referanse (med lenke som ikke finnes fra før) |
| `{"fjern": id}` | Fjerner et kort (panelet blir `fjernet`), eller noe nytt i grenen |
| `{"tilbakestill": id}` | Objektet står som i grunnversjonen |
| `{"bivirkninger": {"importer": [...], "trekk": [{"nokkel", "begrunnelse"}]}}` | Bivirkningsimportene (`supabase/maler/bivirkningsimport.json`) og tilbaketrekkingene som legges inn ved publiseringen |
| `{"rapport": {...}}` | Rapporten til endringsloggen, i samme form som `intern.kuratering_rapport` (`docs/innholdsendringer.md`) |

En referanse som finnes, deles med andre sider og endres aldri i en gren; lag
en ny. Et kort på en annen side kan ikke endres eller flyttes hit.

### Figurer

En figur settes inn som en `figur`-node i rikteksten i innholdet, med SVG-en
som tekst i `attrs.svg` og bildeteksten med siteringene i `figurtekst`
(formen står i `docs/faginnhold.md`, «Figurene»). Bredden er valgfri:
`attrs.bredde` er et helt tall fra 10 til 100, i prosent av innholdsbredden i
kortet; uten den, med `null` eller `"auto"`, er den «Auto», figurens egen
størrelse. Figuren blir uansett aldri bredere enn kortet eller høyere enn 70 %
av skjermhøyden, og bredden endrer ikke SVG-en. Skal en figur byttes, settes
den nye SVG-en med den samme `bredde`.

```json
{ "type": "figur", "attrs": { "svg": "<svg …>…</svg>", "bredde": 60 },
  "content": [{ "type": "figurtekst", "content": [{ "type": "text", "text": "Plasmakonsentrasjon over tid " }, { "type": "sitering", "attrs": { "referanser": ["<id>"] } }] }] }
```
 Har kallet figurer,
kontrollerer endepunktet først agentnøkkelen (`kuratering_agent_kjent`, bare
for tjenesterollen) og svarer `403` for en ukjent nøkkel uten å rense noe.
Så renser det figurene før databasen ser dem (`rensFigurer` i
`src/faginnhold/svg.ts`): det som ikke er tillatt, fjernes, og revisjonen
lagres med den rensede SVG-en, med størrelsen skrevet inn i rotelementet som
`width`, `height` og `viewBox`. Kan en figur ikke brukes (ikke SVG, ugyldig
XML, tom etter rensingen, større enn 500 kB, for sammensatt, en side under
0,01 eller over 100 000 piksler, eller en bredde som ikke er et tall fra 10 til
100 eller `"auto"`), avvises
hele kallet med `22023` og grunnen per figur, som
«Figurene kunne ikke brukes. Figur 2: Fila er ikke en SVG-figur.», og ingenting
lagres. Les forhåndsvisningen for å se figuren slik den blir publisert.

## Prøvepubliseringen

Hver lagring prøvepubliseres: hele grenen publiseres med alle databasens
kontroller mot produksjonen slik den er, og rulles tilbake. Revisjonen får
resultatet (`teknisk`: `ok`, `feil`, seksjonene som endres, `rapport_ok`) og
forhåndsvisningen: fagsiden og bivirkningene nøyaktig slik de ville blitt
publisert, lest med `les_stoff` og `les_bivirkninger`. En feil stopper ikke
lagringen, men grenen kan ikke sendes til kontroll før prøven og rapporten er
i orden.

## Fagsidene og laboratoriene

Nanomol Fag eier hvilke fagsider som finnes (`docs/prosjektansvar.md` §1,
Peder 10.12.2026), og lager og aktiverer dem selv med kuratornøkkelen, uten
Dev og uten appen. Fire handlinger går gjennom den samme inngangen som grenene
(`20261210103000_fag_oppretter_fagsider.sql`,
`20261217040000_festkobling_ved_opprettelse.sql`):

- **`fagsider`** (alle agentene, og administratorene): hver fagside i
  databasen med nøkkelen, navnet, om den er publisert, statusen i registeret
  (`aktiv`, `arkivert` eller `papirkurv`), antallet kort og kategoriene, og
  stiene til alle kategoriene som ikke er arkivert («Antiepileptika»,
  «Antidepressiver / SSRI»). Ingen fagtekst. `fest` sier hvordan koblingen
  til FEST står på den publiserte siden: `status` (`koblet`,
  `koblet_uten_preparater`, `ingen_i_fest`, `trenger_vurdering` eller
  `ikke_vurdert`), virkestoffene med antallet preparater, og begrunnelsen for
  en vurdering uten kobling. Aliasene står i `src/data/stoffregister.json` i
  repoet.
- **`sok_virkestoff`** (alle agentene, og administratorene; bare lesing):
  `sok` (ett søkeord eller høyst ti, 2–200 tegn, norsk eller engelsk navn) og
  eller `fest_id` (høyst tjue). Hvert treff har FEST-ID-en, de norske og
  engelske navnene, `utgatt`, `moderstoff` for et salt eller en ester og
  `salter` for et moderstoff, antallet preparater (med saltene) og høyst fem
  preparatnavn, og `treff_pa`; `kilde.kontrollert_kl` er når FEST-kopien sist
  ble kontrollert. Utgåtte er bare med når `med_utgatte` er sann. Den samme
  lesingen som søket i appen; ingen bredere tilgang til databasen.
- **`ny_fagside`** (bare kuratoren): `{navn, nokkel?, kategori?, oppsummering?}`.
  Bare for legemidler og rusmidler, ikke for metabolittene deres
  (`docs/domener.md`, «Hva som får fagside»); databasen kontrollerer det ikke.
  Lager fagsiden uten faginnhold, publiserer den og legger den i kategorien
  (stien fra `fagsider`; uten står den under «Andre stoffer»), som «Ny
  fagside» i stoffregisteret. Uten nøkkel får den nøkkelen navnet gir. En side
  med nøkkelen som bare finnes som utkast, publiseres, og en arkivert hentes
  fram (`aktivert: true`). En side i papirkurven eller slettet for godt, et
  navn eller en nøkkel som tilhører en annen side og en ukjent kategori
  avvises med `22023`. Er siden alt publisert og aktiv, svarer den
  `alt_lagret: true` og endrer ingenting, heller ikke kategorien (den flyttes i
  appen). Siden, publiseringen og plasseringen føres som én endring i
  endringsloggen på agenten, med oppsummeringen, og revisjonen får kilden «Ny
  fagside uten faginnhold, til kuratering». Siden er «Ikke kuratert», og
  kuratoren kan åpne en gren for den med en gang.

  Med `fest` får siden koblingen til FEST i den samme endringen:
  `{fest_id}` (én ID eller en liste, moderstoffene fra `sok_virkestoff`) eller
  `{status: "ingen_i_fest" | "trenger_vurdering", begrunnelse}` når ingen
  oppføring passer. Den kontrolleres før noe lages, med reglene i databasen
  (`docs/legemiddeldata.md`); en ugyldig kobling avviser hele kallet. En side
  som alt er publisert, får koblingen bare når den ikke har noen eller bare en
  vurdering (`kobling: "laget"` eller `"oppdatert"`, med kilden «Koblet til
  virkestoffet i FEST»); den samme koblingen en gang til svarer
  `kobling: "uendret"` og `alt_lagret: true`, og en annen kobling avvises. Et
  utkast av koblingen som ikke er publisert, gir `PT409`, og det samme gjør en
  aktiv gren med sitt eget koblingskort: da settes koblingen i grenen, og
  ingenting skrives. Har siden en aktiv gren uten eget koblingskort, sier
  svaret det (`gren`), og kuratoren kjører `oppdater_grunnlag` før grenen
  sendes til kontroll; en godkjenning gjelder aldri en annen sideversjon. Uten `fest` er alt som før. Koblingen skal være på plass før
  den ordinære kurateringen; Nanomol Fag tar regelen inn i kuratorprotokollen.
- **`laboratorieanalyser`** (alle agentene, og administratorene): uten
  `laboratorium` laboratoriene i Farmakologiportalen med ID, navn,
  institusjon og antallet analyser; med `laboratorium` (ID-en i portalen,
  som `76`) laboratoriet og analysene der, hver med ID, navn, kode, metode,
  status, synlighet, prøvemateriale og komponenten (ID, navn og
  CAS-nummer). Som standard bare de aktive og synlige, som appen viser
  (`vises` i `src/farmakologiportalen/stoffside.ts`); `alle: true` tar med de
  inaktive, avviklede og dem under utprøving. En analyse portalen har tatt
  bort, er aldri med. Dataene er fra den nattlige synkroniseringen
  (`docs/farmakologiportalen.md`); `kilde.synkronisert_kl` sier når den sist
  lyktes. Portalen selv svarer bare Nanomols server.

## Agentene

| Agent | Rolle | Nøkkelen |
| --- | --- | --- |
| `claude-monografkurator` (Claude monografikurator) | kurator | Lages med `npm run kurator -- nye-nokler` og legges inn som SHA-256 i en migrasjon; selve nøkkelen ligger i kurateringsprosjektets delte mappe, utenfor repoet (`docs/kuratering-prosjekt.md`) |
| `claude-monografikontrollor` (Claude monografikontrollør) | kontrollør | Som kuratorens, i en egen fil |
| `chatgpt-monografkurator` (ChatGPT monografikurator) | kontrollør | Ikke i bruk siden 2026-10-19, slått av og uten nøkkel fra 2026-12-21; «Lag ny nøkkel» slår den på igjen, og klienten må da sende nøkkelen som overskrift |

En administrator ser agentene under «Kurateringer» i administrasjonsmenyen:
rollen, når nøkkelen ble laget og når agenten sist kalte inn. «Lag ny nøkkel»
gir en ny nøkkel og gjør den gamle ugyldig med en gang. Nøkkelen vises bare
den ene gangen, sammen med adressene for HTTP og MCP, og glemmes når laget
lukkes. Agenten sender nøkkelen i `Authorization: Bearer`; adressene har den
aldri i seg.

## Statusene

| Status | Betyr | Videre |
| --- | --- | --- |
| `arbeid` | Kuratoren arbeider | `til_kontroll` → `klar` |
| `klar` | Revisjonen er låst for kontroll | `vurder` → `godkjent` eller `tilbakemelding`; `trekk_fra_kontroll` |
| `tilbakemelding` | Kontrolløren har bedt om endringer | `skriv` → `retting`; `til_kontroll` → `klar` (ny runde med samme revisjon, når kuratoren har svart på vurderingen) |
| `retting` | Kuratoren retter | `til_kontroll` → `klar` (ny runde) |
| `godkjent` | Nøyaktig denne revisjonen er godkjent | `publiser` → `publisert`; `skriv` → `retting` |
| `blokkert` | Publiseringen stoppet (konflikt eller teknisk feil, grunnen står) | `oppdater_grunnlag` eller `skriv` |
| `stanset` | En administrator har stanset grenen | `gjenoppta` |
| `publisert` / `arkivert` | Avsluttet | |

Før `til_kontroll` må prøven og rapporten bestå, grenen bygge på den siste
sideversjonen, og dokumentene være fylt ut: `evidensjournal`, `dekningsmatrise`
og `selvtest`, og for en de novo-kuratering også `blindprotokoll`.
`kuratering.dokumentfeil` kontrollerer den siste versjonen av hvert mot formen
i `docs/kuratorprotokoll.md` («Dokumentene»): evidensjournalen må ha
kunnskapsgrense, hovedkilder, søk og påstander; dekningsmatrisen hvert
kontrollpunkt nøyaktig én gang (`kuratering.kontrollpunkter()`, de samme som
`src/kuratorprotokoll/dekning.ts`) med status, begrunnelse og belegg; selvtesten
hvert av de ufravikelige kravene (`kuratering.selvtestkrav()`) og hver av de
tekniske portene (`kuratering.selvtestporter()`: prøvepubliseringen, rapporten,
dekningen og funksjonstesten) nøyaktig én gang, med bevis og bestått. Et punkt
som mangler, står flere ganger, er ukjent, `ikke_bestatt` eller `gjenstar`,
stopper grenen; bare kravene om preparatomtalene kan være `ikke_relevant` (et
stoff uten norsk preparatomtale). Tomme plassholdere avvises,
og feilen sier hva som mangler. Kontrollen hindrer at portene omgås, men
erstatter ikke fagkontrollen. En godkjenning
er bundet til revisjonen og fingeravtrykket; en ny lagring eller en ny
grunnversjon opphever den. Dokumentene kan ikke endres mens grenen er til
kontroll eller godkjent, så det som publiseres, er det kontrolløren vurderte.

Har kuratoren ikke noe å rette etter `endringer` (kontrolløren var ikke
ferdig, eller kildene viser at innvendingen ikke holder), sendes den samme
revisjonen fra `tilbakemelding` til en ny runde uten en ny revisjon. Kravene
over gjelder som ellers, og i tillegg må kuratoren ha svart på vurderingen:
minst én kommentar i grenen (et svar i en tråd eller en ny merknad, ikke en
lukking) etter den. Runden økes, og hendelsen `til_kontroll` får
`uten_endringer: true` når revisjonen er vurdert før. En revisjon kan altså
ha flere vurderinger; den siste er den som gjelder, for publiseringen og for
`gjelder_denne` i `les`. En godkjenning etter en ny runde kan publiseres, og
en godkjenning fra før en senere `endringer` gjelder ikke.

## Kommentarene

Den faglige kontrollen skjer i kommentartråder i grenen
(`kuratering.kommentarer`, uforanderlige rader). En tråd er festet til hele
grenen eller et `anker`: `objekt` (et kort eller siden, som må stå på siden
eller i grenen), `felt` (navnet på feltet i objektet, som i
sammenligningen; krever `objekt`), `seksjon` (en av fagsidens seksjoner,
`kuratering.seksjoner()`, de samme som `PANELER`), `referanse` (en referanse
på siden eller i grenen), `kilde` (nøkkelen til en preparatomtale på siden
eller i grenen) eller `dokument` (et av grenens dokumenter). Et anker som
ikke peker på noe som finnes, avvises. Hver kommentar husker revisjonen den
ble skrevet på, og hvem som skrev den. Når grenen er publisert eller
arkivert, står trådene som de var: de kan ikke kommenteres, lukkes eller
åpnes igjen.

- En tråd er en `merknad` eller `sperrende`. Bare kontrolløren (ikke den som
  kuraterer grenen) og administratorene åpner en sperrende tråd.
- En åpen sperrende tråd stopper godkjenningen og publiseringen
  (`kuratering.sperrer`). Den lukkes av den som åpnet den, eller av en
  administrator; en merknad lukkes av alle som kan lese grenen.
- Kontrollrundene: kontrolløren åpner sperrende tråder og ber om endringer,
  kuratoren retter og svarer i hver tråd (`til_kontroll` stopper mens en
  sperrende tråd venter på svar fra kuratoren), eller svarer uten å rette og
  sender den samme revisjonen, og kontrolløren lukker trådene som er løst,
  eller åpner dem igjen, før den godkjenner revisjonen.
  En tråd som åpnes igjen med et nytt funn, venter på kuratoren til den har
  svart etter gjenåpningen.
- `les` gir trådene med `traader`: status, om tråden venter på kuratoren, og
  kommentarene.
- En kommentar er lagret når `kommenter` svarer med `lagret: true` og `id`,
  og ikke lagret når svaret er en feil fra OUSFAR. Uten et svar kan den være
  lagret likevel: se i `kommentarer`, eller prøv igjen med den samme
  `klient_id`. Med `klient_id` (8–100 tegn:
  bokstaver, sifre og `. _ : -`), som agenten velger før det første forsøket,
  lagres den nøyaktig én gang: et nytt forsøk med den samme ID-en og den
  samme teksten i den samme tråden (for en ny tråd også den samme arten og
  det samme ankeret) lagrer ingenting nytt og svarer med kommentaren som står
  der (`alt_lagret: true`), også om grenen er avsluttet siden. Den samme
  ID-en for noe annet avvises (`PT409`).
  ID-en gjelder per agent og gren, og står på kommentaren i trådene.
  `kommenter`, `lukk_kommentar` og `gjenapne_kommentar` deler ID-ene.

### Et kall som gjentas

Et svar kan forsvinne etter at kallet er utført. De andre skrivekallene som
endrer statusen, er derfor trygge å gjenta: gjentar den samme agenten eller
personen et kall som alt har virket, lagres ingenting nytt, og svaret er det
samme som første gang med `alt_lagret: true`
(`supabase/migrations/20261018043244_trygge_gjentakelser.sql`):

- `vurder`: den siste vurderingen av revisjonen har den samme beslutningen og
  begrunnelsen, og statusen er den vurderingen satte. En annen vurdering av
  en revisjon som alt er vurdert, også fra en annen, avvises (`PT409`, «er
  alt vurdert»), og et kall med en eldre `runde` likeså. Kontrolløren sender
  derfor `runde` fra `les`, så en vurdering aldri lander i en runde den ikke
  gjaldt;
- `til_kontroll`: grenen er alt til kontroll med revisjonen;
- `publiser`: grenen er alt publisert;
- `lukk_kommentar` og `gjenapne_kommentar`: en lukking eller gjenåpning med
  den samme `klient_id` er alt lagret. Agentene må sende en, valgt før det
  første forsøket som for `kommenter`: et forsinket forsøk på å lukke en tråd
  som er åpnet igjen siden, lukker den da ikke (og omvendt). `status` i
  svaret er trådens status nå. Uten `klient_id` (en administrator i appen)
  avgjør trådens status, som før: «Tråden er alt lukket» eller «Tråden er
  åpen».

Alt som ellers ville blitt avvist (en annen revisjon, en annen rolle, en
hindring), avvises fortsatt.

### Når et kall ikke blir lagret

MCP-endepunktet skriver én linje i serverloggen (Vercel) for hvert
verktøykall som når det, også når kallet feiler:
`{"kuratering_mcp": <verktøy> | "ukjent", "utfall": "ok" | <feilkode>, "ms", "klient_id"?}`,
uten nøkkel, argumenter eller fagtekst (`loggKall` i `endepunkt.ts`). Utfallet
er databasens feilkode, eller `uten_database`, `ukjent_verktoy`,
`uten_instruks` eller `unntak` (et uventet brudd underveis, der kallet kan
være utført; kontrolløren får da beskjed om å se etter i grenen). Et kall
ChatGPT stoppet før det ble sendt, står ikke der, og ingenting er lagret;
svaret kontrolløren får, er da ChatGPTs egen melding, som «This tool call was
blocked by OpenAI's safety checks». Et tidsavbrudd eller en brutt tilkobling
etter at kallet nådde OUSFAR, kan ha lagret det. Hva kontrolløren gjør i hvert
tilfelle, står i `docs/kontrollorinstruks.md` («Når et kall ikke blir
lagret»).

Natten 17.–18. oktober 2026 ble kontrollørens skrivekall (`kommenter`) i de
planlagte kjøringene i ChatGPT stoppet med den meldingen. Ingen av dem nådde
OUSFAR: kontrollørens siste kommentar er fra 17.10 kl. 09:12 og siste
vurdering fra 18:55 (UTC), det står ingenting fra kontrolløren etter det, og
serveren var ikke endret mellom kjøringene som virket og de som ble stoppet. Det samme er
meldt av mange i OpenAIs utviklerforum siden slutten av september 2026: skriv
fra planlagte oppgaver (Tasks) stoppes av en sikkerhetskontroll før kallet
sendes, mens de samme kallene virker i en vanlig samtale; OpenAIs kundestøtte
har bekreftet at det ble undersøkt (13. og 16.10), uten en rettelse. Dette
ligger utenfor OUSFAR og må tas opp med OpenAI. Til det er rettet, er det
kjøringer startet for hånd i en samtale som kan skrive.

## Publiseringen

`publiser` krever status `godkjent`, en godkjenning av siste revisjon fra
andre enn kuratoren (den siste vurderingen av den), en bestått prøve og ingen
sperrer, og skriver så hele grenen inn i én transaksjon: nye referanser,
siden, kortene som fjernes, endres og legges til, og bivirkningene. Revisjonene føres på kuratoren og
publiseringene på den som publiserte. Revisjonene får kilden
«Kurateringsgren: <formålet> (grenrevisjon N)» (`kuratering.revisjonskilde`);
et formål som ikke får plass i de 300 tegnene en kilde kan ha, kortes ved en
ordgrense og merkes med «…», så et langt formål aldri stopper grenen.
Endringsloggen får én kuratering med rapporten og grenen (`innholdsendringer.gren`), og siden får én ny
sideversjon. Stopper noe, er ingenting publisert: grenen blir `blokkert` med
grunnen.

En ny referanse som en annen gren har publisert i mellomtiden (samme kilde på
to sider til kontroll samtidig), lages ikke på nytt, verken ved publiseringen
eller prøvepubliseringen: med samme ID og lenke brukes den publiserte, og med
samme lenke og en annen ID siterer grenens objekter den publiserte i stedet
(ID-en byttes før grenen skrives inn). Den publiserte referansen står som den
er. Lenken slås opp som i `intern.kuratering_referanse`, og låses på tvers av
sidene mens grenen publiseres, så to grener ikke lager den samme samtidig. Det
er en konflikt (`PT409`) når lenken står på flere referanser, når referansen
med lenken har et upublisert utkast med en annen lenke eller en arkivering, og
når ID-en er tatt av noe annet.

Publiseringen stopper (konflikt, `PT409`) når siden er publisert på nytt etter
grunnversjonen, også gjennom en delt referanse, og når noe grenen endrer har et
upublisert utkast fra vanlig redigering. Er siden publisert på nytt, blokkeres
grenen og oppdateres (`oppdater_grunnlag`), som også sier hvilke objekter som
er endret i hovedversjonen.

Et utkast fra vanlig redigering overtas ikke; det må publiseres eller
tilbakestilles i appen. Svaret sier at det er det som står i veien, og ikke en
vanlig samtidighetskonflikt: `aarsak: "utkast_i_veien"` og
`objekter: [{id, type}]` (alle objektene samlet), i prøvepubliseringen
(`teknisk`), i svaret fra `publiser` og i hendelsen `publisering_feilet`;
`kode` er fortsatt `PT409`. `/api/kuratering` og MCP-koblingen gir feltene
videre i feilen, sammen med grenens `status`
(`{feil, kode, status, aarsak, objekter}`). En godkjent gren blokkeres ikke av det: den står
som godkjent og publiseres uten ny kontroll når utkastet er tilbakestilt til
det publiserte innholdet (et tilbakestilt utkast er en ny revisjon, men står
ikke i veien). Publiseres utkastet i stedet, er siden publisert på nytt, og
grenen stopper på det.

## Blindfasen

En de novo-gren (`art: "de_novo"`) starter i blindfasen: kuratoren ser bare
oppbygningen av siden (panelene og kortenes plass og type), ikke fagteksten
eller forhåndsvisningen. Den avsluttes med `avslutt_blindfase` når
blindprotokollen og evidensjournalen fra det egne kildesøket er lagret og fylt
ut (blindprotokollen med `kontrollpunkter`, `kilder` med domene og kilde,
`konklusjoner` og `adversarial`); blindprotokollen kan ikke endres etterpå.

## Gjenopprettingen

En administrator tar en eldre versjon av siden tilbake med
`gjenopprett_versjon`. Det blir en gren (`art: "gjenoppretting"`, uten
kurator) med én revisjon: forskjellen mellom versjonen og siden slik den står,
som endringer. Kortene får innholdet de hadde i versjonen, kortene som er
kommet til, fjernes, og bivirkningsimportene fra versjonen legges inn på nytt
mens de som er kommet til, trekkes tilbake. Navnet og nøkkelen til siden og
referansene (de deles med andre sider) står som nå, og det som ikke kan tas
tilbake, står i merknadene. Grenen prøvepubliseres og forhåndsvises som andre,
og publiseres av en administrator fra `arbeid` uten en ny faglig vurdering,
siden alt i den har vært publisert før. Sideversjonen den gir, har opphavet
`gjenoppretting`.

## I appen

- `#/kuratering/<gren>`: grenen for administratorene, med fagsiden slik den
  blir publisert (forhåndsvisningen), sammenligningen med versjonen den bygger
  på, kontrollrundene og hindringene, og handlingene (vurdere, publisere,
  stanse, gjenoppta, forkaste). En kontrollrunde med samme revisjon som den
  forrige står som «kontrollrunde N, uten nye endringer». En eldre revisjon
  kan velges og vises.
  Banneret viser hva agenten gjør (arbeider, venter, stanset, eller at
  tilkoblingen er brutt; «arbeider» bare når kuratoren har meldt aktivitet
  eller gjort noe i nettopp denne grenen de siste ti minuttene,
  `kurator_sist_kl` i `status`). Siden spør etter `status` hvert
  halve minutt, og hvert femte sekund med «Følg agenten» på; er noe nytt
  (`endring` er større enn da grenen ble lest, eller statusen er en annen),
  leses grenen på nytt og kortene som er endret, lyser opp en liten stund.
  Siden står mens revisjonene skifter, med de samme skuffene åpne; bare
  innholdet byttes. Slik vises også et nytt svar eller en ny merknad i en tråd.
  «Følg agenten» åpner seksjonen og detaljkortet agenten melder at den
  arbeider med — eller det som er endret, når en ny revisjon kommer — ruller
  dit og rammer inn stedet, med merket «Agenten arbeider her» mens agenten
  arbeider (som indikatoren). Et kort som er flyttet, åpnes i den nye seksjonen. Den
  slås av når man ruller selv (`src/components/kuratering/Folgagenten.tsx`).
  «Kommentarer» viser trådene festet til kort og felt, og lar
  administratoren åpne nye (også sperrende), svare, lukke og åpne igjen
  (`src/components/kuratering/Kommentartrader.tsx`, ankrene i
  `src/kuratering/anker.ts`).
- `#/versjon/<stoff>/<nr>`: en versjon av fagsiden for alle innloggede, med
  sammenligningen med den gjeldende og, for administratorene, «Ta tilbake
  denne versjonen».
- «Versjoner» i menyen på fagsiden, «Kurateringer» i administrasjonsmenyen, og
  en melding øverst på fagsiden for administratorene når en gren er aktiv.
- Fanen «Kurateringer» i stoffregisteret (`#/stoffregister`), for alle
  innloggede: hver fagside med statusen under, og hvor langt en kuratering som
  pågår er kommet, i enkle ord. Kan vises etter status og sorteres etter
  tidspunktet, stoffgruppen (den første stoffet står i, i registerets
  rekkefølge) eller navnet (`src/components/stoffregister/Kurateringsfane.tsx`).

### Status per fagside

Hver fagside har én kurateringsstatus, regnet ut i
`src/kuratering/sidestatus.ts` av alle kurateringene den har hatt. Både
«Kurateringer» i administrasjonsmenyen og fanen i stoffregisteret bruker
den, så de sier det samme om en side:

- **Pågår**: siden har en gren som ikke er publisert eller forkastet (høyst
  én). I administrasjonsmenyen står siden én gang, under den som har neste
  handling.
- **Kuratert**: ellers, når minst én kuratering (`kuratering` eller `de_novo`)
  av siden er publisert. Statusen gjelder den sist publiserte.
- **Ikke kuratert**: ellers. En forkastet gren eller en publisert
  gjenoppretting gjør ingen side kuratert.

I administrasjonsmenyen står en side uten gren som pågår, én gang under
«Avsluttet», og de andre grenene den har hatt, lenkes fra raden
(«Tidligere: …»).

Fanen leser `public.les_kurateringer()`, som alle innloggede kan kalle: hver
gren som ikke er forkastet, med bare siden, arten, statusen og når den
startet, fikk statusen sin og ble publisert — ingen fagtekst, formål,
grunner, kommentarer eller agenter. Med kommer kurateringene som ble gjort
med en migrasjon før grenene fantes (`intern.kuratering_start`), som
publiserte kurateringer med tidspunktet i migrasjonens versjon. De står i
`kuratering.migrasjonskurateringer`, én rad per migrasjon; en ny slik
migrasjon føres inn der med en egen migrasjon, og
`kurateringsgrener.test.ts` feiler til det er gjort.
- Sammenligningen av to hele utgaver av siden står i
  `src/faginnhold/sidesammenligning.ts`, og bruker de samme feltene som
  historikken for ett objekt.

## Historikken

Revisjonene, vurderingene, hendelsene og dokumentene kan ikke endres eller
slettes, bare slettes sammen med siden når den slettes for godt.

### Arbeidshistorikken slettes når kurateringen er avsluttet

Unntaket er arbeidet underveis (Peder 20.12.2026, #1078: databasen var over
kvoten, og det meste av plassen var arbeidshistorikk i avsluttede
kurateringer). Når en gren har vært publisert eller arkivert i to døgn
(`kuratering.arbeidshistorikk_frist()`, det eneste stedet fristen står),
slettes

- tilstanden og forhåndsvisningen i revisjonene som verken er den siste (i en
  publisert gren: den publiserte), er vurdert eller er sendt til kontroll, og
- innholdet i de eldre versjonene av arbeidsdokumentene. Den siste versjonen
  av hvert dokument står, og
- i en publisert gren også forhåndsvisningen i revisjonene som beholdes (Peder
  20.12.2026: «Slett forhåndsvisningene også»). Forhåndsvisningen er en lagret
  kopi av siden slik den ville blitt publisert; det som ble publisert, står
  som sideversjonen (`publisert_versjon`). I en arkivert (forkastet) gren står
  forhåndsvisningen i den siste og de vurderte revisjonene, for der er den den
  eneste visningen som finnes.

Radene står, med fingeravtrykket, meldingen, hvem og når, og resultatet av
prøvepubliseringen. Tilstanden i den siste revisjonen og i hver vurderte eller
kontrollsendte revisjon står urørt (`kuratering.revisjon_beholdes`), og det
samme gjør vurderingene med begrunnelsene, hendelsene, kommentarene og alt i
grener som ikke er avsluttet. Publisert faginnhold berøres ikke. De to døgnene
er til feilsøking rett etter en publisering; ingenting leser mellomrevisjonene
etter at grenen er avsluttet. Den nøyaktige visningen kontrolløren så i en
tidligere runde, lagres altså ikke etter publiseringen; tilstanden den ble
bygget av, står.

Den som leser en ryddet revisjon (`les` med `revisjon`), får den uten
`forhandsvisning` (og en mellomrevisjon også uten `tilstand`), med datoen i
`teknisk.forhandsvisning_fjernet` og `teknisk.tilstand_fjernet`.
`les_dokument` gir en ryddet versjon med `innhold: null`, `innhold_fjernet` og
grunnen. Kurateringssiden i appen viser en publisert kuratering som versjonen
den ble publisert som (`publisertVisning` i `src/kuratering/modell.ts`), og
sier ved en tidligere revisjon at forhåndsvisningen er slettet.

Regelen står ett sted, i databasen: visningen
`kuratering.arbeidshistorikk_venter` er grenene som skal ryddes, og
`kuratering.rydd_arbeidshistorikk()` rydder noen av dem om gangen. Bare den
funksjonen slipper gjennom vernet av historikken (`kuratering.avvis_endring`),
og bare for å tømme nettopp dette innholdet. Den nattlige lagringstidsjobben
(`.github/workflows/gruppechat-lagringstid.yml`,
`src/drift/kurateringshistorikk.ts`) kaller den til ingen venter, kontrollerer
skrivebeskyttet at ingenting står igjen, og blir rød ellers. Den samme jobben
måler hvor mye som er ledig inne i tabellene, og pakker en tabell
(`vacuum full`) når mye er ledig, så databasen faktisk blir mindre
([db-maling.md](db-maling.md), «Ledig plass»).

### Arkivet

Det som står igjen etter ryddingen, flyttes ut av databasen (Peder 26.12.2026,
#1284: den skal romme 300 fagsider innenfor gratiskvoten). Ingenting av det
slettes. En kuratering som er ryddet, arkiveres den samme eller neste natt:
tilstandene og forhåndsvisningene i revisjonene og innholdet i
arbeidsdokumentene legges komprimert i én fil i den private bøtta
`kurateringsarkiv` i Supabase Storage, og radene i databasen beholder alt
annet: fingeravtrykket, meldingen, hvem og når, og resultatet av
prøvepubliseringen. Vurderingene med begrunnelsene, kommentarene og hendelsene
står i databasen. En åpen gren berøres aldri, og en avsluttet gren åpnes ikke
igjen.

**Den som leser, trenger ikke vite om arkivet.** `les`, `les_dokument` og
kurateringssiden i appen gir det samme svaret som før. Databasen gir en
henvisning (`arkiv` med `sti` og `sha256`), og serveren eller appen henter
fila, kontrollerer den mot summen og setter innholdet inn (`medArkivet` i
`src/kuratering/arkiv.ts`). Er Storage nede, svarer endepunktet med 503 og
koden `arkiv`, aldri med tomt innhold; prøv igjen senere. Databasen avgjør
fortsatt hva hver leser får: det den holder tilbake (blindfasen), står i
`arkiv.uten` og fylles ikke inn. Ny kode som leser
`grenrevisjoner.innhold`, `forhandsvisning` eller `dokumenter.innhold` i
avsluttede grener direkte i databasen, må regne med at de er tomme når
`kuratering.arkiv` har en rad for grenen.

**Innholdet tas ikke ut av databasen før det er bevist at det finnes to andre
steder.** `src/drift/kurateringsarkiv.ts` legger fila i bøtta og leser den
tilbake, legger de samme filene i en kryptert og låst pakke i kopilageret og
henter også den tilbake, og først da tømmer `kuratering.arkiver` innholdet,
etter å ha regnet ut den samme summen av det som står i databasen. Stopper det
underveis, står innholdet der det sto, og neste natt prøver på nytt. Fila kan
ikke endres eller slettes gjennom appen, og raden i `kuratering.arkiv` kan ikke
endres. Bare systemarkitektene og tjenerens egen nøkkel kan lese bøtta.

Bøtta er arkivet i daglig bruk; pakkene i kopilageret er sikkerhetskopien av
den ([drift-gjenoppretting.md](drift-gjenoppretting.md),
«Kurateringsarkivet»). Arkivfilene har ingen slettefrist: de er dokumentasjonen
av hvorfor en fagside ble som den ble.
