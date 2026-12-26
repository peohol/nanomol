# Redigerbart faginnhold i OUSFAR

Leses når noe som har med fagsider, laboratorieanalytter, innholdselementer,
referanser, fortolkningskommentarer, revisjoner eller publisering å gjøre skal
endres. Her står hvordan fundamentet faktisk er
bygget; den gjennomførte [planen for fagsidene og redigeringen](https://github.com/peohol/nanomol/blob/b084910763c073a6a93ef35acf522aaac8a59299/docs/stoffsider-og-redigering.md) (arbeidspakke 1–13)
står i Git-historikken.

Fagsidene (arbeidspakke 3) bygger på dette, og det gjør de enkle
konsentrasjonsreglene også: de er regelsett, og steg 2 i fortolkningen bruker
de publiserte (se `docs/fortolkningsregler.md`). Rusmiddelmodulene, EtG/EtS og
THC-syre står fortsatt i `src/domain/`. `src/__tests__/fortolkningUendret.test.ts`
holder en kontrollsum over all klinisk output modulene kan gi, og passer på at
kjernen og stegene ikke henter noe fra faginnholdet selv.

## Delene

| Hvor | Hva |
| --- | --- |
| `supabase/migrations/*_faginnhold_fundament.sql` | Tabellene, radsikkerheten og funksjonene |
| `supabase/migrations/*_referanse_objekttype.sql`, `*_referansesystem.sql` | Referansene og koblingene til dem |
| `supabase/migrations/*_analyttsider_lesing.sql` | Lesingen av en hel side, referansebasen og sider etter navn |
| `supabase/migrations/*_analyttsider_samlet_lesing.sql` | Alle sidene i én tilstand i ett kall, for søket i hele kunnskapsbasen |
| `supabase/migrations/*_enkeltelementer.sql` | At kortene som står én gang i panelet sitt, ikke kan opprettes to ganger |
| `supabase/migrations/*_datakort_per_analytt.sql` | Datakortene én gang per kode på en side flere koder deler, og referanseområdet til hver kode (`les_referanseomrader`) |
| `src/faginnhold/sammenslatte.ts`, `supabase/migrations/*_sammenslatte_stoffsider.sql` | Den historiske datamigrasjonen for sammenslåinger som måtte flytte innhold; generatoren står fordi testen lager SQL for oppdiktede tilfeller med den |
| `supabase/migrations/*_stoffidentitet.sql` | Stoffets nøkkel (`slug`) på sidene, og lesingen etter stoffet: `les_stoff`, `les_stoffer`, `les_stoffliste`, `les_stoffreferanseomrader` (bare for appen fra før, `docs/domener.md`) |
| `supabase/migrations/*_stoffsider_i_bolker.sql` | Sidene til søket noen få om gangen, med en versjon per side: `les_stoffsideversjoner`, `les_stoffer_utvalg` |
| `supabase/migrations/*_stoffsider_som_json_nodvendige.sql` | Samme lesing, uten å bygge JSON for andre utgaver enn dem svaret inneholder, og uten midlertidige filer (`docs/stoffsidelesing-ytelse.md`) |
| `supabase/migrations/*_kanoniske_stoffsider.sql` | Datamigrasjonen som ga sidene «Hydroksybupropion» og «Paliperidon (hydroksyrisperidon)» stoffets navn og nøkkel, og HBUP en egen komponent for hydroksybupropion |
| `src/faginnhold/historiskesider.ts` | Hvordan sidene var lagt opp per analyttkode før, for importene som lager historiske migrasjoner |
| `supabase/migrations/*_regelredigering_lesing.sql` | Historikken til ett objekt (`les_historikk`) og regelsettet for én kode |
| `supabase/migrations/*_kommentar_objekttype.sql`, `*_kommentarer.sql` | Fortolkningskommentarene som egne objekter |
| `src/domain/kommentarobjekt.ts` | Formen på en kommentar og kontrollen av den, lik databasens |
| `supabase/migrations/*_revisjonskilde.sql` | Kilden i revisjonene, for innhold som er importert |
| `supabase/migrations/*_innholdsendringer.sql`, `src/endringslogg/` | Endringsloggen for sidene: hver lagring, publisering og kuratering som én endring, med hvem — person, KI-agent eller system (`docs/innholdsendringer.md`) |
| `supabase/import/psykofarmaka/` | Importdatasettet for psykofarmakasidene, én fil per analyttkode |
| `src/faginnhold/import.ts`, `psykofarmaka.ts` | Kontrollen av datasettet, planen og SQL-en som la det inn; står fordi testene bruker dem (se «Engangsimportene» under) |
| `supabase/migrations/*_psykofarmaka_import_*.sql`, `*_psykofarmaka_kursendring.sql` | Importen slik den ble rullet ut, og kursendringen som tok bort preparatnavnene etterpå |
| `supabase/import/tdm/`, `src/faginnhold/tdm.ts` | Referanseområdene og TDM-kortene fra referanseområdeprosjektet og Tidsskriftet, og SQL-en som la dem til på sidene |
| `supabase/migrations/*_tdm_referanseomrader_*.sql` | Den importen slik den ble rullet ut |
| `supabase/import/rettinger/`, `src/faginnhold/rettinger.ts`, `scripts/lag-rettinger.ts`, `supabase/migrations/*_rettinger.sql` | Rettinger av rader i tabellene over serumkonsentrasjoner, med kilden og begrunnelsen |
| `supabase/import/oppdateringer/`, `src/faginnhold/kortoppdateringer.ts`, `scripts/lag-kortoppdateringer.ts` | Oppdateringer av kort på sidene etter en nyere kilde, som de nasjonale referanseområdene for antiepileptika fra 2017 |
| `supabase/migrations/*_monografkuratering_hjelpere*.sql`, `supabase/maler/monografkuratering.sql` | Hjelpefunksjonene og malen for datamigrasjoner etter en monografikuratering: preflight, binding til revisjonen som ble kontrollert, og ingenting på en tom database (`docs/monografkuratering.md`) |
| `supabase/migrations/*_farmakodynamikk_mekanismekort_*.sql` | Farmakodynamikktekstene gjort om til mekanismekort (2026-09-30; verktøyet som lagde dem, er fjernet) |
| `src/faginnhold/mekanismer.ts` | Mekanismetypene, virkningene (trafikklyset), systemene målene hører til, og subtypene i målnavnene |
| `supabase/migrations/*_scenarioregelsett*.sql`, `*_rusregler_import.sql`, `*_scenarioregler_lesing.sql` | Scenarioregelsettene for analytter som vurderes samlet, importen av rusmiddelreglene og lesingen fortolkningen gjør (`docs/scenarioregler.md`) |
| `supabase/migrations/*_ressursomfang*.sql` | Rekkevidden til hvert objekt, felles eller lokal (`docs/fagmiljoer.md`) |
| `src/faginnhold/modell.ts` | Formen på innholdet per objekttype, og typene appen bruker |
| `src/faginnhold/lagring.ts`, `lesing.ts` | Kallene appen gjør for å endre og lese, og konflikter gjort om til en egen feil |
| `src/faginnhold/paneler.ts` | Panelene 1–7 og formen på hver elementtype |
| `src/faginnhold/riktekst.ts` | Rikteksten: nodene og merkene som er tillatt, rensing og ren tekst |
| `src/faginnhold/svg.ts` | Figurene: SVG renset etter en tillatt-liste, også for agentene i kurateringsgrenene |
| `src/components/stoffside/Figurnode.tsx`, `Figurvindu.tsx` | Figuren i editoren, og vinduet som setter den inn (filutforskeren eller dra og slipp) |
| `src/faginnhold/stoffside.ts` | En fagside satt sammen: panelene, nummereringen og publiseringsrekkefølgen |
| `src/faginnhold/sok.ts` | Indekseringen, rangeringen og søket, for siden og hele kunnskapsbasen |
| `src/faginnhold/globaltSok.ts` | Lesingen og indekseringen av hele kunnskapsbasen for det globale søket |
| `src/legemiddeldata/stoffside.ts` | Hvor preparatene og interaksjonene står på siden, og tekstene søket finner der |
| `src/faginnhold/historikk.ts`, `innholdsfelter.ts` | Historikken: tidslinjen, sammenligningen felt for felt og ord for ord, og feltene hver objekttype deles i |
| `src/components/historikk/` | Historikkvinduet og «Sist redigert», som åpner det |
| `src/data/stoffregister.json`, `src/domain/stoffregister.ts` | Stoffregisteret: stoffene med nøkkel, navn og aliaser. Kategoriene står i databasen (`docs/stoffregister.md`) |
| `src/domain/analyttkatalog.ts` | Laboratorieanalyttene fortolkningen kjenner |
| `src/faginnhold/datakortplasser.ts` | Plassene for datakortene i «Viktige data», fra forbindelsesregisteret og kortene siden har |
| `src/domain/rute.ts` | Adressene, `#/stoff/<nøkkel>`, og videresendingen av de gamle |
| `src/components/stoffside/` | Siden, panelene, skjemaene, editoren, referansevelgeren og søket |
| `src/faginnhold/referanser.ts` | Siteringer, nummerering, piller og referanseliste, for redaksjonelle og automatiske referanser — rene funksjoner |
| `src/legemiddeldata/referanser.ts` | De automatiske referansene fra FEST |
| `src/cypinfo/referanser.ts` | Den automatiske referansen til CYPinfo (se `docs/cypinfo-integrasjon.md`) |
| `src/bivirkninger/` | Bivirkningene fra preparatomtalene: modellen, importen, lesingen og referansene (se `docs/bivirkninger.md`) |
| `src/components/referanser/` | Referansepillen med boblen, referansefeltet og referanselisten |
| `src/__tests__/faginnhold.test.ts`, `referanser.test.ts`, `stoffsidelesing.test.ts`, `kommentarer.test.ts` | Reglene og lesingen, prøvd mot en ekte database |
| `src/__tests__/stoffside.test.tsx`, `navigasjon.test.tsx`, `stoffsidemodell.test.ts` | Sidene, redigeringen og veiene mellom sidene og fortolkningen |
| `src/domain/__tests__/stoffregister.test.ts`, `rute.test.ts` | Registeret og adressene |
| `src/__tests__/referansenummerering.test.ts`, `referansepille.test.tsx` | Nummereringen, og pillen med mus, berøring og tastatur |
| `src/__tests__/festreferanser.test.ts`, `referansefelt.test.tsx` | FEST-referansene, referansefeltet, listen og at editoren aldri tilbyr en automatisk kilde |
| `src/__tests__/psykofarmakaimport.test.ts`, `tdmimport.test.ts`, `rettinger.test.ts`, `kortoppdateringer.test.ts` | Datasettene, importene, rettingene og oppdateringene, prøvd mot en ekte database |
| `src/__tests__/farmakodynamikk.test.ts` | Mekanismetypene, ikonene, fargene, systemene, subtypene, søket og historikken |
| `src/__tests__/hjelp/testdatabase.ts` | Postgres i minnet, bygd av migrasjonene, og kallene testene gjør |

## Domenet

Begrepene holdes fra hverandre:

- **Stoff** — et virkestoff eller rusmiddel i stoffregisteret
  (`src/data/stoffregister.json`), med en stabil nøkkel (`slug`, f.eks.
  `bupropion`), et navn og eventuelle aliaser (f.eks. «Hydroksybupropion»,
  «quetiapine», «CBD»). Aliasene er den eneste lista over søkenavn for
  fagsidene i fagsøket, og et eksakt alias rangeres som et eksakt navn.
  Søket etter analytter i fortolkningen bruker dem ikke; det har sine egne
  søkeord per analyttkode (`src/data/aliaser.json`), som fagsøket ikke
  bruker. Et alias kan være et
  moderstoff eller en metabolitt uten egen fagside, men aldri et navn et
  annet stoff har — heller ikke skrevet på en annen måte, som
  `kontrollerStoffregister` sjekker. Preparatnavn er ikke aliaser; de kommer
  fra legemiddeldataene. Stoffet er den eneste identiteten en fagside har. Registeret er fasit for
  hvilke stoffer som finnes, uavhengig av analyttkatalogen.
- **Fagside** (`infoside` i databasen, `stoffside` i koden) — siden om ett
  stoff: navnet, nøkkelen og innholdselementene. Fagsider er noe annet enn
  fortolkningssidene, der analyttene fortolkes. Siden finnes etter nøkkelen, aldri gjennom en
  analyttkode. Se [Fagsidene](#fagsidene). I tekst brukeren leser, heter
  innholdet på en fagside «monografi» (flertall «monografier»), aldri
  `monograf`; navn i koden og filnavn (`monograf.css`,
  `*_monografkuratering*.sql`) beholder den gamle formen.
- **Laboratorieanalytt** — koden laboratoriet rapporterer, f.eks. `HBUP`, og
  det fortolkningen trenger å vite om den (`src/domain/analyttkatalog.ts`).
  Den er ikke en fagside, og fortolkningen av den går ikke veien om noe stoff:
  HBUP fortolkes med HBUP-reglene. Ingen kode er koblet til et stoff eller en
  fagside; hva som får fagside, og hva som fortolkes, står i `docs/domener.md`.
- **Laboratorieanalytt i databasen** (`laboratorieanalytter`,
  `analyttkomponenter`) — tabellene fra før, med hovedside og komponenter. De
  står med sin historikk, og appen bruker dem ikke lenger til å finne eller
  lage sider. Fortolkningens referanseområder står i analyttkatalogen
  (`analyttkatalog_koder.referanseomrade`, lest med `les_analyttkatalog`);
  lesingen gjennom disse tabellene (`les_referanseomrader`) ble fjernet 20.12.2026.
- **Innholdselement** — et kort, felt eller tekststykke på en
  fagside. `panel` og `elementtype` er nøkler (små bokstaver, tall og
  understrek), og `data` er et JSON-objekt hvis form bestemmes av
  elementtypen. Panelene og elementtypene defineres når sidene bygges.
  Rekkefølgen i et panel er `posisjon`, deretter objekt-ID-en. Posisjonen er
  bevisst ikke unik, siden hvert element lagres for seg og et kort som
  flyttes, ellers ville støtt på plassen det skal til.

- **Referanse** — én kilde i den globale referansebasen. Se
  [Referanser](#referanser).
- **Kommentar** — en fortolkningskommentar: teksten som limes inn i
  pasientsvaret. Se [Kommentarer](#kommentarer).

- **Intervallregelsett** (`intervallregelsett`) — de enkle
  konsentrasjonsreglene for én analyttkode. Regelsettet peker på kommentarene i
  stedet for å ha sin egen kopi. Se `docs/fortolkningsregler.md`.
- **THC-syreregelsett** (`thc_regelsett`) — reglene for THC-syre i urin som
  ett objekt: kurvene, grensene og hvilken kommentar hver tekst bruker
  lagres, publiseres og gjenopprettes samlet. Tekstene er kommentarer. Det
  finnes bare ett. Se `docs/thc-syre.md`.

Regelsettene for de øvrige regeltypene er egne objekttyper, én per regeltype,
på samme maskineri.

## Objekter, revisjoner og tilstander

Alt som kan redigeres, er et **objekt** med stabil ID i
`redigerbare_objekter`. Typen avgjør hvilken tabell innholdet ligger i.

- **Revisjoner** (`objektrevisjoner`): hver endring av innholdet blir en ny
  rad, nummerert fortløpende per objekt fra 1. Raden har et komplett
  øyeblikksbilde av objektet (`innhold`, samme form som det appen sender),
  handlingen (`opprettet`, `endret` eller `gjenopprettet`), bruker-ID-en og
  fornavn og etternavn slik de sto i profilen da. Bruker-ID-en har bevisst
  ingen fremmednøkkel, så historikken står også om kontoen fjernes. Innhold
  som er importert, har i tillegg en `kilde`, f.eks. «Importert fra
  Psykofarmaka.pdf, side 7» (se [Import](#import-fra-en-kilde)).
- **Tilstander** (`objekttilstander`): hvilken revisjon som er **utkastet**
  (arbeidsversjonen) og hvilken som er **publisert**. Innholdet i begge ligger
  som vanlige rader i tabellen for typen, med kolonnen `tilstand` — de samme
  kontrollene gjelder for begge, og det publiserte kan leses som vanlige
  tabeller.
- **Publiseringer** (`objektpubliseringer`): hver publisering, med
  revisjonen som ble publisert, den den erstattet, og hvem.

Revisjoner, publiseringer og objekter kan ikke endres eller slettes av noen —
triggere stopper det også for server-side klienter og migrasjoner. Eneste
unntak er en referanse som aldri har vært publisert eller brukt (se
[Referanser](#referanser)).

`objektstatus` viser gjeldende og publisert revisjon per objekt;
`objekthistorikk` viser alle handlingene samlet, publiseringene medregnet.
Historikken sorteres på revisjon, med publiseringen etter revisjonen den
gjelder.

**Historikkvisningen.** `les_historikk(objekt)` gir hendelsene fra
`objekthistorikk` (hvem, når, handling, kilde) og øyeblikksbildet i hver
revisjon, i ett kall og med radsikkerheten som ellers. «Sist redigert av …»
ved hvert redigerbart objekt åpner historikkvinduet for akkurat det objektet:
tidslinjen, og to visninger av forskjellen mellom en revisjon og den forrige
(eller en valgt eldre) — endringene, med det fjernede rødt og gjennomstreket
og det nye grønt og understreket, og revisjonene side om side. Innholdet
sammenlignes felt for felt (`innholdsfelter`: et regelsett per intervall, et
kort per tekst, en referanse som den vises), og bare fritekst ord for ord.
«Gjenopprett revisjon N» kaller `gjenopprett_revisjon` mot revisjonen
utkastet står på, så en gammel nettleserøkt får en konflikt i stedet for å
skrive over noe.

**Sideversjoner.** Revisjonene gjelder ett objekt; en fagside er siden, kortene
på den, referansene den siterer og bivirkningsimportene. `sideversjoner` har
én rad per publisert utgave av hele siden: et manifest med de eksakte
revisjonene av siden, kortene (uten fjernede), referansene den siterer, og
de gjeldende importene i `bivirkninger.kilder`, med fingeravtrykk og
innholdsendringen (`endring_id`). En utsatt trigger lager den ved slutten av
hver transaksjon som publiserer siden, et kort på den (begge sider når et
kort flyttes), en referanse den siterer, eller en import for den, og bare når
manifestet er endret, så en publisering i flere steg blir én versjon. Sidene
som fantes før systemet, fikk én basisversjon (`opphav = 'basis'`); eldre
versjoner er ikke laget i ettertid. Radene kan ikke endres eller slettes,
unntatt sammen med siden når den slettes for godt. `les_sideversjoner(stoff)`
lister versjonene, og `les_sideversjon(stoff, nr)` gir siden slik den var, i
samme form som `les_stoff`; `les_sideversjon_bivirkninger(stoff, nr)` gir
bivirkningene slik de var, i samme form som `les_bivirkninger`. Hver versjon
har opphavet sitt: `publisering`, `gren` (en kurateringsgren) eller
`gjenoppretting`. Appen viser versjonene under «Versjoner» i menyen på
fagsiden, på `#/versjon/<stoff>/<nr>`. Kurateringsgrenene bygger på dette
(`docs/kurateringsgrener.md`).

## Operasjonene

Alt som endrer noe, går gjennom fire databasefunksjoner, og for referansene
en femte, `slett_referanse` (se [Referanser](#referanser)). Hver av dem krever
administrator før noe annet skjer, gjør hele endringen i én transaksjon og
gir tilbake objektets nye status.

| Funksjon | Hva den gjør |
| --- | --- |
| `opprett_utkast(objekttype, innhold)` | Nytt objekt; utkastet blir revisjon 1 |
| `lagre_utkast(objekt, forventet_revisjon, innhold)` | Ny revisjon av utkastet. Uendret innhold gir ingen ny revisjon |
| `gjenopprett_revisjon(objekt, forventet_revisjon, fra_revisjon)` | Ny revisjon med innholdet fra en tidligere. Alt senere blir stående |
| `publiser_utkast(objekt, forventet_revisjon)` | Publiserer utkastet slik det står. Lager ingen ny revisjon |
| `lagre_intervallregelsett(objekt, forventet_revisjon, innhold, kommentarer)` | Et regelsett og de nye og endrede kommentarene det bruker, i én transaksjon (`docs/fortolkningsregler.md`) |
| `lagre_scenarioregelsett(objekt, forventet_revisjon, innhold, kommentarer)` | Det samme for et scenarioregelsett (`docs/scenarioregler.md`) |
| `lagre_thc_regelsett(objekt, forventet_revisjon, innhold, kommentarer)` | Det samme for THC-syreregelsettet (`docs/thc-syre.md`) |

`opprett_utkast` går gjennom `intern.opprett_objekt(type, id, innhold)`, som
også brukes når ID-en alt er gitt: en import med faste ID-er, eller en ny
kommentar som reglene i samme lagring peker på.

**Samtidighet.** `forventet_revisjon` er revisjonen brukeren åpnet. Funksjonen
låser utkastet og sammenligner; er det kommet en nyere revisjon i mellomtiden,
avvises kallet med SQLSTATE `PT409`, som data-API-et svarer på med HTTP 409.
Detaljene sier hvilken revisjon som er gjeldende. En annen lagring som kommer
samtidig, venter på låsen og avvises på samme måte. `lagring.ts` gjør dette om
til `Samtidighetskonflikt`.

**Andre feil.** `42501` er manglende rettighet, `22023` ugyldig innhold, og
`PT404` et objekt som ikke finnes; meldingene er skrevet for å vises. `23505`
og `23514` er brudd på en regel i tabellen, med teknisk melding.

**Øyeblikksbildet** som lagres, er alltid det som faktisk havnet i tabellene,
lest tilbake etter skrivingen. Gjenoppretting skriver utkastet på nytt fra et
eldre øyeblikksbilde, og publisering skriver det publiserte av utkastet — begge
gjennom den samme veien som vanlig lagring. Publiseringen avbrytes om det
publiserte ikke blir nøyaktig likt utkastet.

**Rekkefølgen ved publisering.** Det publiserte kan bare peke på det som også
er publisert. Et innholdselement publiseres derfor etter siden det står på, og
et regelsett etter kommentarene det peker på. Ellers avvises
publiseringen, og ingenting blir halvveis publisert.

**Kjente begrensninger.**

- Hver publisering gjelder ett objekt. To analytter kan derfor ikke bytte kode
  med hverandre, og to sider ikke bytte navn, uten et mellomsteg med en
  midlertidig kode eller et midlertidig navn som også må publiseres. Et samlet
  kall som publiserer flere objekter på én gang, hører hjemme der
  publiseringen får et grensesnitt.
- En vanlig bruker ser ikke innholdet i revisjoner som aldri er publisert,
  men kan se at de finnes: numrene på de publiserte revisjonene har hull, og
  en gjenopprettet revisjon viser hvilken revisjon den kom fra.

## Referanser

En referanse er en objekttype som alle andre, med stabil ID, utkast,
publisering, revisjoner og gjenoppretting. Feltene er de samme som i Slaids —
`tittel`, `forfattere`, `aar` og `lenke`, alle tekst — og den vises som
**Tittel · Forfatter(e) · År · Lenke**, uten tomme ledd. Minst ett av tittel,
forfattere og lenke må være fylt ut, og lenken må begynne med `http://` eller
`https://`. DOI, PMID og lignende er ikke egne felt ennå; de kan legges til
senere uten å endre visningen. `arkivert` er et felt i innholdet, så
arkivering er en vanlig revisjon som kan gjøres om.

**Siteringer.** Innholdet viser til referansene med ID-ene, aldri med numre,
på tre nivåer:

| Nivå | Hvor ID-ene står |
| --- | --- |
| `panel` | Informasjonssidens `panelreferanser`: panelnøkkel → ordnet liste |
| `element` | Innholdselementets `referanser`: kortets kilder, ordnet |
| `inline` | Siteringsnoder hvor som helst i elementets `data`: `{"type": "sitering", "attrs": {"referanser": [...]}}` — samme node som i Slaids, med norske navn |

Et panel eller kort viser til hver referanse bare én gang; inline kan samme
referanse stå så mange ganger som teksten trenger. `type: "sitering"` er
dermed reservert i `data`. ID-ene i en siteringsnode skal stå med små
bokstaver, siden appen kjenner igjen referansene på teksten.

Feltene `panelreferanser` og `referanser` kom til etter at typene ble laget.
Uten referanser utelates de i øyeblikksbildet i stedet for å stå tomme. Da har
et objekt uten referanser samme form som før, og innhold fra før
referansesystemet står fortsatt likt revisjonen det peker på.

**Koblingene.** Hver sitering blir en rad i `referansekoblinger`, skrevet av
de samme funksjonene som skriver innholdet og for samme tilstand. Panel- og
kortreferansene lagres der, ikke som JSON; inline-siteringene leses ut av
dataene. Er arbeidskopien den samme revisjonen som den publiserte, lagres
koblingene bare for den publiserte (`objekttilstander.deler_koblinger`, #1285),
og arbeidskopien får egne rader når den endres. Koblingene til en arbeidskopi
leses derfor fra visningen `gjeldende_referansekoblinger`, som gir dem for begge
tilstandene; tabellen leses direkte bare for det publiserte. Unntaket er
`stoffsider_som_json` og `les_stoffsideversjoner`, som av hensyn til farten
følger `deler_koblinger` selv. Det er koblingene databasen håndhever reglene med:

- En kobling må peke på en referanse. I det publiserte må referansen også
  være publisert — referansen publiseres før det som siterer den.
- En arkivert referanse kan ikke siteres, og en referanse som er sitert, kan
  ikke arkiveres. Det gjelder hver tilstand for seg: skal en publisert
  referanse arkiveres, må innholdet der den er fjernet, publiseres først.
- `referansebruk` viser hvilke sider hver referanse brukes på, og hvor mange
  ganger, i utkastet og i det publiserte.

**Sletting.** `slett_referanse(objekt, forventet_revisjon)` sletter en
referanse for godt — med revisjonene sine — bare når den aldri har vært
publisert og ikke står i noen revisjon av noe annet objekt, heller ikke en
eldre. Alt annet må arkiveres, så historikken aldri peker på noe som er borte.
Slettingen føres i `slettede_referanser` med siste utkast og hvem som slettet.
Det er det eneste unntaket fra at historikken er uforanderlig, og triggeren
slipper det bare gjennom for den ene referansen, i transaksjonen som sletter
den.

**Nummereringen** regnes ut i `src/faginnhold/referanser.ts` når siden vises,
etter første forekomst i leserekkefølgen på akkurat den siden: panelene i den
rekkefølgen siden viser dem (ukjente paneler etter, alfabetisk), kortene etter
posisjon og ID, og teksten i dokumentrekkefølge. Det en beholder siterer —
kortet, panelet — kommer etter det som står i den, fordi det vises i
referansefeltet nederst i beholderen: teksten i et kort før kortets kilder,
kortene før panelets. Samme referanse beholder nummeret fra første gang, og
kan ha ulike numre på ulike sider. Pillene komprimerer serier på minst tre
(`1–3, 5, 9–11`), og referanselisten nederst er alltid det nummereringen gir.

**Visningen.** Inline-siteringer er hevede piller i teksten. Kildene for et
helt kort eller panel står i et eget, avgrenset **referansefelt** nederst i
beholderen («Kilder» og pillen, `Referansefelt`), aldri i overskriften eller
teksten. Referanselisten nederst på siden er det eneste stedet hele
referanseteksten står fast; ellers står den i boblen.

**Pillen og boblen** (`Referansepille`) åpnes ved peker over, og ved klikk,
trykk, Enter eller mellomrom; et klikk fester den. Escape, et nytt klikk, et
trykk utenfor eller fokus som går videre, lukker den. Boblen står rett etter
knappen i dokumentet, så Tab når lenkene i den, og plasseres som tipsboblene
(`useBobleplassering` i `Tips.tsx`). Pillene, feltene og listen henter
numrene og referansene fra `Sidereferanser` rundt siden.

### Automatiske referanser

Referansene har to opphav i samme nummerering, samme bobler og samme liste:

| Opphav | Hvor de kommer fra | Redigering |
| --- | --- | --- |
| Redaksjonell | Objekter i databasen, som over | Redigeres, arkiveres og slettes gjennom den vanlige arbeidsflyten |
| Automatisk | Lages av data OUSFAR henter fra andre, hver gang siden vises (`automatisk` på `Referanse`) | Aldri: de er ikke objekter, kan ikke velges i referansevelgeren (der står de låst når søket treffer dem) og forsvinner av seg selv når kilden ikke lenger har dem |

De automatiske kildene er FEST (`src/legemiddeldata/referanser.ts`),
CYPinfo (`src/cypinfo/referanser.ts`, se `docs/cypinfo-integrasjon.md`),
forskriften om faste grenser (`src/kjoreevne/fasteGrenser.ts`) og
preparatomtalene bivirkningene er importert
fra (`src/bivirkninger/referanser.ts`, se `docs/bivirkninger.md`). FEST:

- **FEST selv** (ID `fest:kilde`) står i referansefeltet til «Preparater» og
  «Interaksjoner», og til «Påvirkning av kjøreevne» når siden viser
  varseltrekanten. Sporbarheten NLOD krever — uttrekket kopien bygger på og
  når den sist ble kontrollert — er ikke referansetekst: den står diskret i
  feltet ved pillen og under referansen i listen, med «kan ikke redigeres».
- **DMPs referanser for hver interaksjon** står i referansefeltet nederst i
  interaksjonens detaljkort. ID-en er `fest:` og en kontrollsum av teksten og
  lenken DMP har gitt, så samme referanse får samme nummer uansett hvor mange
  interaksjoner som viser til den, og samme ID ved neste synkronisering.

Forskriften om faste grenser (ID `lovdata:faste-grenser`) står i
referansefeltet til «Påvirkning av kjøreevne» når siden viser en grense, med
når forskriften sist ble endret og når tallene sist ble kontrollert.

CYPinfo står på samme måte i referansefeltet til «Farmakogenetikk» (se
`docs/cypinfo-integrasjon.md`, «Visningen»). `slaSammenAutomatiske` i
`src/faginnhold/referanser.ts` slår kildene sammen for siden.

`referanseunivers` i `src/faginnhold/stoffside.ts` slår de redaksjonelle og
de automatiske sammen for siden. Automatiske elementer kommer etter de
redaksjonelle i panelet, og automatiske panelreferanser etter panelets
redaksjonelle. Redaksjonelt innhold kan ikke sitere en automatisk referanse;
databasen kjenner dem ikke.

**Mens kildene hentes** står numrene fast. Siden og de redaksjonelle
referansene kommer først; de automatiske når kilden deres er hentet. Et
panel der en kilde ennå hentes, er *ventende* (`ventendeKilder`), og
nummereringen stopper ved den første ventende plassen i leserekkefølgen —
der de automatiske ville stått. Alt foran den har det samme nummeret uansett
hva kilden gir; resten får nummer når kilden er hentet eller har feilet.
Et vist nummer endres derfor aldri av at en kilde kommer inn. En referanse
som venter, står som en dempet pille med «…», og referanselisten viser
referansene som alt har nummer, med «Henter referansene fra datakildene …»
under. Kildenes tilstand regnes ut av hva som er lest for hvilke ID-er
(`useKilde`), så den er «henter» alt i første tegning, ikke først etter.

## Kommentarer

Kommentar og regel er ulike objekter. En kommentar er
teksten; en regel sier når den brukes. Hver kommentar er et eget objekt med
egen historikk og publisering, og reglene peker på den med ID-en. Samme
kommentar kan brukes av flere regler og regelsett, og en tekst rettes ett
sted.

```ts
{ navn: 'Åpning', tekst: 'THC-syre … er påvist i {nivå} konsentrasjon.', plassholdere: ['{nivå}'] }
```

- **Teksten** er ren tekst på én linje, 1–4000 tegn, uten mellomrom i endene.
  Den limes inn som den står. `navn` er det redigeringen viser, og følger
  ikke med i pasientsvaret.
- **Plassholderne** er hullene en regeltype fyller inn når kommentaren settes
  sammen, som `{nivå}`. Teksten må bruke nøyaktig de plassholderne som er
  oppgitt, ingen flere og ingen færre, og en krøllparentes som ikke hører til
  en plassholder, avvises. Plassholderne lagres sortert, og **kan ikke endres**
  etter at kommentaren er opprettet: alle revisjoner har de samme. Trengs
  andre, lages en ny kommentar. Slik kan en regeltype som har godtatt en
  kommentar, stole på den også etter senere endringer av teksten, uten at
  kommentaren må vite hvem som bruker den. Hvilke plassholdere en regeltype
  godtar, og hvilke den krever, kontrollerer regeltypen selv. Vanlige
  kommentarer har ingen.
- **Koblingen** fra en regel er en `uuid`-kolonne med `intern.krev_objekttype`
  for `'kommentar'`. Den samme kontrollen gjør at det publiserte regelsettet
  bare kan peke på publiserte kommentarer: **kommentarene publiseres før
  regelsettet**. Regelsettet binder ikke en bestemt revisjon av kommentaren;
  fortolkningen bruker den publiserte utgaven av hver.
- **Lesingen.** `les_kommentarer(kommentartilstand, ider)` gir kommentarene i
  én tilstand — alle, eller bare de med ID-ene i `ider` — i samme form som de
  andre lesefunksjonene.

`validerKommentar` i `src/domain/kommentarobjekt.ts` gir de samme feilene som
databasen, med samme ordlyd, så redigeringen kan si fra før lagring.
`kommentarer.test.ts` kjører de samme tilfellene gjennom begge.

## Fagsidene

**Adressene.** Hver fagside har adressen `#/stoff/<nøkkel>`,
f.eks. `#/stoff/bupropion`, og `#/stoff/bupropion/farmakokinetikk` for en
seksjon (`src/domain/rute.ts`). Adressen står etter `#`, så nettleseren alene
leser den: siden som lastes, og innloggingsveggen, er de samme. Et navn eller
et alias i adressen (`#/stoff/Hydroksybupropion`) fører til stoffets nøkkel.
De gamle analyttadressene (`#/analytt/HBUP`) leses bare for å sende videre til
fortolkningen av koden (`#/fortolkning/hbup`), aldri til en fagside, med
`history.replaceState`, så den gamle adressen ikke blir stående i historikken.
Fortolkningen av en valgt analytt har sin egen adresse,
`#/fortolkning/<nøkkel>` (`fortolkningsnokkel`), så den kan ha diskusjoner (`docs/diskusjoner.md`).

**Stoffregisteret** i sidemenyen er datafilen, med navnene sidene har i
databasen og inndelingen i kategorier derfra (`les_stoffregister`); sidene som
ikke er plassert, står i «Andre stoffer». Hvert stoff lenker til
`#/stoff/<nøkkel>`.
Helsiden, redigeringen, arkivet og papirkurven står i `docs/stoffregister.md`;
nye fagsider lages der.

**Nøkkelen** (`infosider.slug`) er unik og URL-vennlig (små bokstaver a–z, tall
og enkle bindestreker; `stoffslug` i `src/domain/stoffregister.ts` og
`intern.stoffslug` i databasen gjør det samme). Den settes av navnet når
siden lages, og står når navnet endres; den endres bare når innholdet sier
det uttrykkelig. Sidene som fantes, fikk nøkkelen av navnet i
`*_stoffidentitet.sql`. Innholdet har den bare med når den er en annen enn den
navnet gir, så de gamle sidene står likt revisjonen sin og ingen historikk er
skrevet om. En side i databasen hvis nøkkel er et alias for et stoff i
registeret (en gammel komponentside som «Norfluoksetin»), er ikke et eget
stoff og vises ikke.

**Lesingen.** En side leses i ett kall: `les_stoff(stoff, sidetilstand)` gir
stoffet (ID, nøkkel og navn), siden, innholdselementene og referansene siden
siterer — hvert objekt som en utgave med revisjonen tilstanden peker på, den
publiserte revisjonen, øyeblikksbildet og hvem som laget det. Lesemodus leser
det publiserte; redigeringsmodus utkastet. `les_stoffer_utvalg` gir sidene
søket ber om, på samme form (se «Søket i hele kunnskapsbasen»), og
`les_stoffliste` nøkkelen og navnet til hver side.
`les_referanser` gir referansebasen. Alle kjører med rettighetene til den som
leser, så radsikkerheten gjelder som ellers. Lesingen bygger bare utgavene
svaret inneholder, aldri alle utgavene i tilstanden; hold det slik når den
endres, og mål med `src/__tests__/ytelse/stoffsidelesing.test.ts`
(`docs/stoffsidelesing-ytelse.md`).

Fortolkningsreglene leses for seg, etter analyttkoden og modulen
(`finn_intervallregelsett`, `les_thc_regelsett`, `les_scenarioregler`; se
`docs/fortolkningsregler.md`), og aldri gjennom siden. Fagsiden viser ingen
regler; de redigeres på en egen side i fortolkningen
(`#/fortolkning/<nøkkel>/rediger`, se «Redigeringssiden» i
`docs/fortolkningsregler.md`), som publiseres for seg (`regelplan`).

Funksjonene som leste en side gjennom en analyttkode eller etter navnet
(`les_analyttside`, `les_analyttsider`, `les_stoffside`, `les_stoffsider`,
`les_stoffsidenavn`, `les_referanseomrader`, `finn_infosider`), ble utgått
29.09.2026 og fjernet 20.12.2026 (`20261220114913_utgatte_funksjoner.sql`).

**Panelene** står i `paneler.ts`, med formen på `data` for hver elementtype.
Tabellen står i den rekkefølgen siden viser panelene (`PANELER`, som også
styrer søket og nummereringen av referansene):

| Panel | Nøkkel | Elementer |
| --- | --- | --- |
| Identitet | `identitet` | `riktekst`: `{ dokument }` — den korte oppsummeringen av stoffet, som også står i kortet på helsiden for stoffregisteret. Navnet og kategoriene kommer fra siden og stoffregisteret |
| Viktige data | `viktige_data` | Ett kort per type og forbindelse (`gjelder`, se «Datakortene per forbindelse») — `referanseomrade`, `toksisk_omrade`, `alvorlig_intoksikasjon` (gruppen konsentrasjoner), `halveringstid`, `steady_state` (gruppen kinetikk). Konsentrasjonene har `{ nedre, ovre, enhet }`; t½ og tss har `{ former: [{ stoff?, form, typisk, min, maks, enhet }] }`, én rad per legemiddelform eller stoff |
| Farmakodynamikk | `farmakodynamikk` | `mekanismekort`: `{ maal, mekanisme, dokument? }`, i rekkefølge, som regel ett per målprotein eller mekanisme (se «Farmakodynamikken som mekanismekort»). En `riktekst` fra en senere import vises under kortene |
| Virkninger | `virkninger` | `kinetikkort`: `{ tittel, dokument }`, i rekkefølge, som i farmakokinetikken, og foran dem det faste kortet «Fenomenologi» (`kort` og `frieKort` i `PANELER`), bare for psykoaktive stoffer (`veiledning`, se «Seksjonene med faste kort» i `docs/kuratorprotokoll.md`). Seksjonen kom til 2026-10-02 uten innhold, og fikk «Fenomenologi» 2026-10-22; i lesemodus står den først når den har kort |
| Bivirkninger | `bivirkninger` | `kinetikkort`: `{ tittel, dokument }`, i rekkefølge, som i farmakokinetikken. Kom til sammen med virkningene, uten innhold. Over kortene står bivirkningene fra preparatomtalene, gruppert etter frekvens eller organsystem; de importeres og redigeres ikke her (se `docs/bivirkninger.md`) |
| Toksisitet og forgiftning | `toksisitet_forgiftning` | `kinetikkort`: `{ tittel, dokument }` med faste overskrifter (`kort` i `PANELER`), i denne rekkefølgen: «Toksisk dose og eksponering», «Toksiske konsentrasjoner», «Klinisk forgiftningsbilde», «Alvorlige komplikasjoner», «Toksikokinetiske særtrekk» og «Behandling ved forgiftning». Hvert kort kan stå én gang (også i databasen, se under), `posisjon` er plassen i `fasteKort`, og hvert har eget ikon. Tallene i viktige data (toksisk område, alvorlig/dødelig intoksikasjon) står for seg og kobles ikke hit; kortene kan utdype og sette dem i kontekst. Kom til 2026-10-04 uten innhold |
| Indikasjon | `indikasjon` | `riktekst`: `{ dokument }` |
| Preparater | `preparater` | `legemiddelkobling`: `{ virkestoff: [{ fest_id, navn }] }` — hvilke virkestoff i legemiddeldataene siden viser preparatene for (se `docs/legemiddeldata.md`) |
| Påvirkning av kjøreevne | `kjoreevne` | `kinetikkort`: `{ tittel, dokument }` med faste overskrifter (`kort` i `PANELER`): «Faste grenser» og «Førerkortvurdering». I tillegg to automatiske deler: grensene fra forskriften øverst i «Faste grenser», og kortet «Varseltrekant» fra FEST til slutt. Se «Påvirkning av kjøreevne» under. Kom til 2026-12-24 uten redaksjonelt innhold |
| Dosering | `dosering` | `riktekst`: `{ dokument }` |
| Farmakokinetikk | `farmakokinetikk` | `kinetikkort`: `{ tittel, dokument }`, i rekkefølge |
| Farmakogenetikk | `farmakogenetikk` | `riktekst`: `{ dokument }` for en kort redaksjonell oppsummering av klinisk relevans og når farmakogenetisk analyse kan være nyttig; `kinetikkort`: `{ tittel, dokument }`, i rekkefølge (som regel ett, «CYP-enzymer (substrat)»); `clinpgxkobling`: `{ kjemikalier: [{ clinpgx_id, navn }] }` — koblingen til den avviklede ClinPGx-integrasjonen; den kan stå i eldre sideversjoner, men vises ikke (#437, `docs/cypinfo-integrasjon.md`) |
| Interaksjoner | `interaksjoner` | `riktekst`: `{ dokument }`, øverst; under den interaksjonene fra FEST for koblingen i «Preparater» |
| Terapeutisk legemiddelmonitorering (TDM) | `tdm` | `kinetikkort`: `{ tittel, dokument }`, i rekkefølge — prøvetakingstidspunkt, grunnlaget for referanseområdet, tolkning og indikasjoner for måling |
| Serumkonsentrasjoner | `serumkonsentrasjoner` | `dosetabell`: `{ rader: [{ dose, regime, konsentrasjon, merknad }] }`. Kildene står på panelet, ikke på tabellen |
| Graviditet, amming og reproduksjon | `graviditet_amming` | `kinetikkort`: `{ tittel, dokument }` med faste overskrifter (`kort` i `PANELER`): «Graviditet», «Perinatal og neonatal påvirkning», «Amming» og «Fertilitet og reproduksjon», på samme måte som toksisiteten. Kom til 2026-10-04 uten innhold |
| Avhengighet, toleranse og tilbakeslagseffekter | `avhengighet_toleranse` | `kinetikkort`: `{ tittel, dokument }` med faste overskrifter i to undergrupper (`grupper` i `PANELER`): «Fysiologisk adaptasjon» med «Toleranseutvikling» og «Abstinens, seponeringssyndrom og rebound-effekter», og «Lærings- og motivasjonsfenomener» med «Addiksjon» og «Lært mestringsavhengighet» (å ha vent seg til å bruke stoffet for å mestre bestemte situasjoner). Hvert kort kan stå én gang, i den rekkefølgen (`posisjon` er plassen i `fasteKort`), og har eget ikon. Overskriften kan ikke endres og kortene ikke flyttes. Undergruppene er overskriftskort med kortene som underkort; i lesemodus står bare gruppene med kort. Kom til 2026-10-02 som «Misbruk og avhengighet» (`misbruk_avhengighet`) uten innhold, og fikk navn og grupper 2026-10-03, før noe innhold var skrevet |

Tallene i viktige data er tall, ikke tekst. Bare den ene grensen oppgitt vises
som «> 10» eller «opptil 20», uten å si om grensen er med. t½ og tss viser
«typisk (min–maks)», bare den typiske verdien eller bare området, per
legemiddelform side om side; formen kan stå tom når det bare er én. Oppgir
kilden verdien for flere stoffer — moderstoffet og en aktiv metabolitt, som
venlafaksin og O-desmetylvenlafaksin — har hver rad stoffet i `stoff`, og det
står over verdien; uten `stoff` gjelder verdien sidens stoff. Er t½ eller tss
oppgitt i farmakokinetikken, skal kortet stå i viktige data også
(`*_halveringstid_metabolitter.sql` la til de som manglet). Det
tidligere feltet `forbehold` vises ikke lenger, men står i eldre revisjoner,
og t½/tss uten `former` leses som ett område eller én typisk verdi. Navnet og
kategorien i identiteten kommer fra stoffregisteret; navnet fra databasen når
siden finnes der.

**De faste kortene.** I seksjonene med faste kort (`PANELER_MED_FASTE_KORT`:
virkningene, toksisiteten, kjøreevnen, graviditeten og avhengigheten) har redaktøren én
«Legg til: X» per kort som mangler, overskriften kan ikke endres, og kortene
kan ikke flyttes. Står det i `veiledning` hva kortet skal brukes til, står det
ved knappen og i redigeringsvinduet. Virkningene har også kort med fri
overskrift (`frieKort`): de legges til med «Legg til kort», flyttes blant
hverandre og står etter de faste (`sammenlignKort`, som også visningen,
nummereringen av referansene og sammenligningen av utgaver bruker). Et kort finnes bare når det har tekst, så seksjonen kan stå helt
eller delvis tom; i lesemodus står bare kortene som finnes, og en seksjon uten
kort står ikke. Databasen håndhever at hvert fast kort står én gang per side,
panel og tilstand, etter overskriften (`innholdselementer_fast_kort_idx`,
sist laget i migrasjonen `kjoreevne`). Et kort som er fjernet, står i `fjernet` og
gir plass til et nytt med samme overskrift; publiseringen tar det fjernede
først (`publiseringsplan`), så det nye ikke kolliderer med det gamle i det
publiserte. Kortene er ellers vanlige kort i en kortserie: oppsummeringen,
søket, direktelenkene, kildene, historikken og utkastene virker som i
farmakokinetikken.

**Visningen.** Identiteten og viktige data står alltid fram øverst
(`Identitetspanel.tsx`, `ViktigeData.tsx`). Viktige data har ingen synlig
tittel, men er et område med navnet for skjermlesere; kortene står i to
grupper (`DATAKORTGRUPPER`), med konseptikon og etikett på hvert kort, og
halveringstid og tid til steady state vises som t₁/₂ og tₛₛ. De andre panelene
er seksjoner som åpnes og lukkes, og kortene i farmakodynamikken, virkningene, bivirkningene, toksisiteten, kjøreevnen, farmakokinetikken, farmakogenetikken, TDM, graviditeten og avhengigheten er detaljkort
i sin seksjon (se `docs/seksjoner.md`). En lukket seksjon viser en kort
oppsummering med innholdets egne ord: målene i farmakodynamikken, titlene på kinetikkortene, dosene i
tabellen eller begynnelsen av teksten. Redigeringsmodus åpner ikke alt;
redaktøren åpner seksjonen som skal redigeres.

### Påvirkning av kjøreevne

Seksjonen står etter «Toksisitet og forgiftning» og har tre deler, i fast
rekkefølge. En del uten innhold vises ikke, og en side uten noen av dem har
ikke seksjonen.

1. **Faste grenser.** Tallene kommer automatisk fra forskriften om faste
   grenser (FOR-2012-01-20-85): straffbarhetsgrensen og straffeutmålingsgrensene
   svarende til 0,5 og 1,2 promille i vedlegg I, og omregningsfaktorene i
   vedlegg II. De står ett sted, i `src/data/faste-grenser.ts`, og aldri i den
   redaksjonelle teksten. Under dem står det redaksjonelle kortet med samme
   overskrift, når siden har det.
2. **Førerkortvurdering.** Et vanlig fast kort med redaksjonell tekst og kilder.
3. **Varseltrekant.** Automatisk fra FEST: preparatene siden er koblet til, der
   FEST oppgir varseltrekant (`docs/legemiddeldata.md`). Kortet vises når minst
   ett er merket, uansett hva den redaksjonelle teksten sier. Preparatene FEST
   oppgir at er uten, og antallet FEST ikke har opplysningen for, står hver for
   seg: manglende opplysning vises aldri som nei.

**Hvilke sider som viser en grense,** følger av forbindelsene stoffet har i
registeret (`docs/kjemi.md`): stoffets egen først, så metabolittene, med navnet
på forbindelsen grensen gjelder. Diazepam viser derfor også
desmetyldiazepam og oksazepam, og kodein og heroin viser morfin, med en setning
om at stoffet selv ikke har noen egen grense. Et stoff uten forbindelser i
registeret viser grensen med samme nøkkel som siden.

**Tallene** gjelder fullblod, og det står over tabellen. De vises i leserens
måleenhet som andre konsentrasjoner i teksten, med forskriftens eget tall under
når det er regnet om. Forskriftens stjerne vises som «Ikke fastsatt» med
forklaringen fra vedlegget.

**Når forskriften endres,** rettes `src/data/faste-grenser.ts` og fasiten
testen bruker (`src/__tests__/data/faste-grenser-lovdata.txt`) hver for seg
etter Lovdata, og `kontrollert` og `sist_endret` settes. Datoen vises under
tabellen og i referansen. `kjoreevne.test.ts` sammenligner tallene ett for ett.

Hvordan innholdet tegnes, endrer aldri hva som står der:

- **Dosering** vises som ett kort per avsnitt når hvert avsnitt begynner med
  en kort etikett og et kolon («Immediate release: (25) 50–800 mg» blir kortet
  «Immediate release» med verdien under). Ellers vises teksten som den er
  (`src/faginnhold/doseringskort.ts`).
- **Serumkonsentrasjonene** vises som i kilden: én tabell per stoff med
  dosene som kolonner og antall prøver, 10-persentil, median og 90-persentil
  som rader, og referanseområdeprosjektet i en egen liten tabell.
  `src/faginnhold/serumtabell.ts` leser de lagrede radene tilbake til den
  formen, og godtar en rad bare når teksten den ville skrevet, er nøyaktig den
  som er lagret. En rad som er redigert til noe annet, vises som en vanlig rad
  med tekstene sine. Tabellene ruller aldri sidelengs: får persentiltabellen
  ikke plass i bredden, snus den (dosene som rader), og får heller ikke den
  plass, vises én dose om gangen. Vanlige rader vises hver for seg når
  tabellen ikke får plass (`useFaarPlass`).

**Rikteksten** er et ProseMirror-dokument, redigert med TipTap som i Slaids.
Tillatt er avsnitt, overskrifter i to nivåer (vist ett og to nivåer under
den nærmeste overskriften rundt teksten, se `UnderOverskrift`), sitater,
skillelinjer, linjeskift, punkt- og nummererte lister, fet, kursiv,
understreket, senket og hevet skrift, kode, lenker (bare `http(s)`),
siteringer, konsentrasjoner og figurer. Alt leses gjennom `rensDokument` før det vises.
Spesialtegnene i editorens tegnmeny (`src/faginnhold/spesialtegn.ts`) har de
samme gruppene og tegnene som i mdeditz.

**Konsentrasjonene** i teksten vises i måleenheten leseren har valgt under
«Preferanser» (µg/L, nmol/L eller µmol/L, de samme som i «Analyse ved norske
laboratorier», og lagret på kontoen som `maleenhet`). En konsentrasjon er en
egen node med tallet og enheten nøyaktig som i kilden, og forbindelsen som er
målt (nøkkelen i `src/data/forbindelser.ts`, eller `null`):

```json
{ "type": "konsentrasjon", "attrs": { "verdi": "50–200", "enhet": "nmol/L", "forbindelse": "citalopram" } }
```

`verdi` er ett tall («1,2», «1 000») eller et område («50–200»), eventuelt med
komparator foran ett tall («< 0,05», «≥ 10»). `enhet` er masse eller
stoffmengde per liter eller milliliter («µg/L», «ng/mL», «mmol/L»). Noe annet
kan ikke regnes om, og `rensDokument` gjør det til vanlig tekst. Står tallet
alt i den valgte enheten (også skrevet per milliliter), vises det nøyaktig som
i kilden; ellers regnes det om og vises med høyst to gjeldende sifre, som i
laboratorietabellene (`src/enheter/konsentrasjon.ts`). Mellom masse og
stoffmengde trengs forbindelsens molekylvekt fra PubChem (`docs/kjemi.md`):
fagsiden henter den for sine egne forbindelser og for dem teksten ellers
nevner; uten den står tallet som i kilden. Tallet er en knapp med bare
aksentfargen som merke (fagansvarlig ønsket en subtil merking), fylt med
aksenten når pekeren er over, og boblen ved det (peker over eller klikk) viser
tallet i kilden og i alle tre enhetene. Oppsummeringene av lukkede seksjoner
og kort og søket på siden bruker også den valgte enheten; det globale søket
finner tallet som i kilden. I editoren merkes en konsentrasjon med knappen
«Konsentrasjon» (markert tekst som «50–200 nmol/L» fyller ut feltene), og står
som i kilden, på aksentflate med stiplet strek så det som er merket, synes. Hva kuratoren
merker, står i `docs/kuratorprotokoll.md` («Konsentrasjonene i teksten»).

**Figurene** er SVG-tegninger i teksten, på en egen linje og midtstilt, med en
valgfri bildetekst rett under (Peder 2026-11-30, #655). En figur er en egen
node med SVG-en og nøyaktig én bildetekst, som kan være tom og har det samme
innholdet som et avsnitt: tekst med formatering, siteringer, konsentrasjoner
og lenker.

```json
{ "type": "figur", "attrs": { "svg": "<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 400 200\">…</svg>" },
  "content": [{ "type": "figurtekst", "content": [{ "type": "text", "text": "Plasmakonsentrasjon over tid " }, { "type": "sitering", "attrs": { "referanser": ["<id>"] } }] }] }
```

Bildeteksten kan også stå rett i figuren (`"content": [{ "type": "text", … }]`);
den legges da i en `figurtekst`. SVG-en renses etter en tillatt-liste
(`src/faginnhold/svg.ts`) til en statisk tegning: bare tegneelementene i SVG
(former, tekst, gradienter, mønstre, utsnitt, markører og filtre), med
lenker bare til noe i figuren (`#id`) og bare på elementene som viser til noe
(`use`, `textPath`, gradientene, mønstrene og filtrene); står både `href` og
`xlink:href`, gjelder `href`, som i SVG 2. Punktbilder (`image`) tas ikke
med, heller ikke innebygde (`data:image/…`): de kan være animerte (GIF, APNG,
WebP), og en figur er en statisk tegning. Står det ingenting igjen som tegner
(en form, tekst eller en `use` som viser til noe), avvises figuren, både i
vinduet og fra agentene, så en fil med bare et lenket bilde ikke lagres som en
tom figur. Skript, hendelser (`on…`), `foreignObject`,
SMIL-animasjoner, metadata, kommentarer og navnerommene fra tegneprogrammene
fjernes. Stilarkene og `style`-attributtene bygges opp på nytt av vanlige
regler med de tillatte egenskapene (presentasjonsegenskapene og noen få
skriftegenskaper), med verdier som bare kan bruke farge-, transformasjons-,
regne- og filterfunksjonene og `url(#id)`; `@`-regler (`@import`,
`@font-face`, `@keyframes`, `@media`), animasjoner og overganger i CSS og alt
som kan hente noe (`image-set`, `url(https://…)`) fjernes. Geometrien i CSS
(`width` og `height` på et rektangel) står, men roten beholder størrelsen i
fila: `width` og `height` i rotens egen stil fjernes, og setter et stilark dem,
får roten dem i stilen med `!important` (`laasRotstorrelse`). En figur er høyst 500 kB
etter rensingen; fila er høyst 5 MB (vinduet leser ikke en større fil), og
treet høyst 256 nivåer dypt og 200 000 deler stort. Rensingen gir alltid et
utfall med grunnen, aldri et unntak. Den gjøres når figuren velges, når
agentene skriver den, og hver gang teksten leses, og figuren vises alltid som
`<img>`, der nettleseren verken kjører skript eller henter noe. Kan den ikke
brukes, står bildeteksten igjen som et avsnitt. Teksten i figurens `<title>` er
det skjermlesere leser; uten den er bildeteksten beskrivelsen. Figuren står på
en lys flate i begge temaene, siden en SVG ofte har svarte streker uten
bakgrunn.

**Størrelsen** (Peder 2026-11-30, #663). Som standard («Auto») vises figuren i
sin egen størrelse: `width` og `height` i fila (med enhetene `px`, `pt`, `mm`,
`cm`, `in` …), det som mangler av dem regnet ut av forholdet i `viewBox`,
ellers 300 × 150, som nettleseren gjør; `auto`, prosent og 0 gir ingen
størrelse. Rensingen skriver denne størrelsen inn i rotelementet som `width` og
`height` i piksler (seks gjeldende sifre) og en gyldig `viewBox` (`0 0 bredde
høyde` når fila mangler den). Tallene i en gyldig `viewBox` står som i fila,
bare med mellomrom mellom, siden en avrunding ville flytte tegningen. Slik
tegner nettleseren figuren like stor som visningene regner med, også for
uvanlige filer. En side under 0,01 eller over
100 000 piksler (`FIGURSIDE`) avvises med grunnen. Bredden kan også velges i
prosent av innholdsbredden i kortet, som `attrs.bredde` på figurnoden: et helt
tall fra 10 til 100 (`FIGURBREDDE`); uten den er figuren «Auto», og SVG-en
endres ikke. Uansett er figuren aldri bredere enn kortet og aldri høyere enn
70 % av den synlige skjermhøyden (`70dvh`, ellers `70vh`), og forholdet mellom
bredde og høyde bevares, så den verken strekkes eller beskjæres
(`.figur__flate` i `infoside.css`, regnet ut i CSS av bredden og forholdet som
`Figurbilde` setter). Bredden velges i lista «Bredde» i vinduet når figuren
settes inn eller byttes, og ved figuren i editoren, der den vises med en gang;
byttes SVG-en, beholdes bredden. En bredde som ikke kan brukes, blir «Auto»
når teksten leses. Historikken viser bredden sammen med figuren.

**Full størrelse.** I lesemodus er figuren en knapp som åpner den i et modalt
lag (`Figurforstorrelse`, `Modallag` med `arbeidsflate`: nesten hele vinduet,
hele skjermen på mobil). Hele figuren vises først, så stor som flaten gir
plass til, med bildeteksten og referansene under. Den forstørres med knappene
øverst (Forminsk, Hele figuren, Forstørr), Ctrl/⌘ og musehjulet, to fingre på
styreflaten eller berøringsskjermen, dobbeltklikk og tastene + og −; 0 viser
hele figuren igjen. En forstørret figur flyttes ved å dra, med hjulet og med
piltastene. Figuren tegnes i den størrelsen den vises i, så strekene er skarpe,
høyst ti ganger hele figuren og 16 000 piksler på den lengste siden. Laget står
åpent igjen etter en oppdatering av appen.

Figurene hører til fagsidene. Noden finnes bare i editorene der knappen er
slått på (`figurer` i `Rikteksteditor`, som standard der referansene er), og
tekstene i diskusjonene, idéene og gruppeoppgavene renses med
`rensDokument(…, { figurer: false })` når de lagres og leses: en figur som
limes inn der, blir bildeteksten sin.

I editoren på fagsidene setter knappen «Figur» inn en figur der markøren står
når vinduet åpnes: vinduet tar imot en SVG-fil fra filutforskeren eller dratt
og sluppet, og viser den slik den blir lagret. Vinduet, fila og stedet i
teksten (eller figuren som byttes) tas vare på ved «Oppdater nå», med et
fingeravtrykk av utkastet slik det var; er utkastet som kommer tilbake, et
annet — også med samme lengde, som når to figurer har byttet plass — sier
vinduet fra i stedet for å sette figuren inn et annet sted. Utkastet tas vare
på én gang (skjemaets utgangspunkt er bare et fingeravtrykk), og får det ikke
plass i fanen, lastes siden ikke på nytt (`docs/oppdatering.md`). Markøren står så i bildeteksten, der knappen
«Referanse» setter inn en sitering som ellers i teksten. Enter i bildeteksten
gir et nytt avsnitt under figuren, og Backspace først i den velger figuren.
Knappene ved figuren bytter den og fjerner den. Søket finner bildeteksten:
`les_stoffer_utvalg`, som søket i hele kunnskapsbasen leser, gir figurene uten SVG-en
(`attrs.svg` er tom), så hver figur ikke går til hver bruker med søket;
`les_stoff` gir dem som før, og bredden står i begge. Historikken og sammenligningen av utgaver viser
figurene i et kort som et eget felt, med tittelen, størrelsen, et
fingeravtrykk og bredden, så det synes når en figur er satt inn, byttet,
fjernet eller har fått en annen bredde. Agentene setter inn figurer, med
bredden, med `skriv` i kurateringsgrenene
(`docs/kurateringsgrener.md`, «Figurer»).

**Redigeringen.** Administratorer får knappen «Rediger». Knappene for å endre
vises først når utkastet er hentet, og alt lagres som utkast mot revisjonen
som ble lest; en konflikt stanser lagringen og sier fra. Koblingen til
legemiddeldataene, hvert datakort, rikteksten i tekstpanelene og tabellen kan bare stå én gang i
panelet sitt (`ENKELTELEMENTER`). Databasen håndhever det med en unik indeks,
så to som oppretter det samme kortet samtidig, ikke begge får det lagret —
den andre får en konflikt.

**Identiteten** (`Identitetspanel.tsx`) har stoffet som overskrift, med
kategoriene over og oppsummeringen under. Fagsiden viser ingenting fra
fortolkningen: ingen analysekoder, analysemetoder eller lenker dit
(`docs/domener.md`).

**Datakortene per forbindelse.** Har stoffet egne tall for en metabolitt —
O-desmetyltramadol på tramadolsiden, nordiazepam på diazepamsiden — står de i
egne kort i viktige data, merket med navnet. Sidens egne kort står uten
`gjelder`; kortene for metabolitten har nøkkelen til forbindelsen i
forbindelsesregisteret i `data.gjelder` (`'o-desmetyltramadol'`,
`datakortGjelder`), aldri et laboratoriums analyttkode. Databasen lar hvert
datakort stå én gang per forbindelse, og bare med en forbindelsesnøkkel i
`gjelder` (`innholdselementer_gjelder_forbindelse`; det ene kortet med en
analyttkode fra før, `'OTRAM'`, ble skrevet om i
`20261118120000_koblingene_fjernet.sql`). Plassene på siden står i
`datakorteiere` (`src/faginnhold/datakortplasser.ts`): sidens egne, hver
forbindelse med `datakort: true` for stoffet i forbindelsesregisteret, og
hver annen forbindelse siden har kort for. Fortolkningen leser ikke kortene;
den har egne referanseområder i analyttkatalogen (`docs/domener.md`).

**Historikken.** Før stoffet ble identiteten, hørte hver side til en
analyttkode, og noen metabolitter var slått sammen med moderstoffets side.
PR #111 flyttet innhold i databasen for dem (`*_sammenslatte_stoffsider.sql`,
fra `MIGRERTE_SAMMENSLATTE` i `src/faginnhold/historiskesider.ts`): datakort
med `gjelder`, like kort satt til `fjernet`. `*_kanoniske_stoffsider.sql` ga
siden «Hydroksybupropion» navnet Bupropion og nøkkelen `bupropion`, og siden
«Paliperidon (hydroksyrisperidon)» navnet Paliperidon, på de samme
sideobjektene, så innholdet og historikken står. Den gamle koblingen fra HBUP
beholder det analytten faktisk måler: komponenten er et eget objekt,
«Hydroksybupropion», og ikke Bupropion-siden. PALI måler paliperidon, så
komponenten dens er stoffet selv. Metabolittnavnene er i dag aliaser i
registeret, og komponentsidene blir stående i databasen uten å vises som
fagsider. Importene som lager
historiske migrasjoner, bruker `historiskSidenavn`, så SQL-en de lager, er den
samme som da migrasjonene ble kjørt.

**Første lagring.** Et stoff i registeret som ennå ikke har noen side i
databasen, vises likevel — med navnet og kategoriene.
Første gang noe lagres på det, opprettes siden med stoffets navn og nøkkel.
Ingen laboratorieanalytt opprettes. «Publiser endringene» viser hva som blir
synlig, og publiserer i den rekkefølgen databasen krever
(`publiseringsplan`): referansene, siden og elementene, med feltene som er
endret. Fortolkningsreglene publiseres for seg (`regelplan`).

Et objekt kan ikke slettes. Et kort som fjernes, flyttes derfor til panelet
`fjernet`: det vises ikke, søkes ikke i og nummereres ikke, men står i
historikken og kan hentes tilbake.

**Søket** (`sok.ts`) er bygd for begge søkene: på siden og i hele
kunnskapsbasen. `indekserSide` gjør én
side om til søkedokumenter — navn, aliaser, preparatene og
interaksjonene fra legemiddeldataene, overskrifter, verdier, tabellrader,
fritekst og referanser — hver med stedet den står (side › panel › kort).
`sok` rangerer dokumentene og lager utdrag. Søket på siden bruker indeksen til
å vise hvor treffene står, og fremhever dem i teksten — også i lukkede
seksjoner, som åpnes når brukeren går til et treff der.

**Rangeringen** er fast og forklarbar, uten uklar likhetssøk. Alle ordene i
søket må treffe; æ, ø og å leses som a, o og a, og aksenter og store
bokstaver teller ikke. Navnet og aliasene sammenlignes i
tillegg på navnenøkkelen (`src/domain/sokenavn.ts`), som også ser bort fra
skilletegn, greske bokstaver (Δ9/delta-9) og norsk og engelsk stavemåte
(ph/f, th/t, ch/k, qu/kv, x/ks, c/k og en stum e til slutt): «quetiapine»
finner Kvetiapin og «THC COOH» finner THC. Et eksakt navn og et
eksakt alias er det beste treffet som finnes. Ellers avgjør feltet, i denne
rekkefølgen: stoffnavn, alias, preparatnavn, overskrifter, verdier og tabeller,
fritekst og til sist referanser. Innen samme felt kommer en tekst som begynner med
søket foran en der søket begynner et ord, og den foran en der det står inne i
et ord. Ellers står treffene i sidens rekkefølge.

**Søket i hele kunnskapsbasen** (`globaltSok.ts`) indekserer hvert stoff i
stoffregisteret, med den publiserte siden når det har en, med den samme
`indekserSide`, så det finner det samme som søket på hver side. Treffet er
alltid stoffet: aliasene i registeret er bare andre veier dit
(`stoffidentitet` i `sok.ts`). «bupropion» og «hydroksybupropion» gir begge
Bupropion på `#/stoff/bupropion`. Analysekodene er ikke med; de hører til
fortolkningen (`docs/domener.md`).
Dataene kommer fra seks kilder, hver lest i ett kall uansett antall sider
(migrasjonene `*_sokedata.sql` og `*_laboratoriesok.sql`), utenom CYPinfo, som
leses i kall på høyst 200 ID-er, og sidene selv. Sidene leses i bolker
(migrasjonen `*_stoffsider_i_bolker.sql`): `les_stoffsideversjoner` gir hver
side med en versjon, uten innholdet, og `les_stoffer_utvalg` sidene med
ID-ene den får (høyst 25; appen ber om `SIDER_PER_KALL`), på samme form som
`les_stoff`, med referansene én gang. Versjonen av en side er et avtrykk av
revisjonene av alt `les_stoff` gir for den — siden, innholdselementene og
referansene de siterer — så den endres nøyaktig når svaret for siden gjør
det, og er den samme for alle som ser det samme (`stoffsidebolker.test.ts`
kontrollerer begge deler). Alle sidene i ett kall (`les_stoffer`) rakk ikke
databasen å svare på (#696); funksjonen står til økter med eldre kode er
borte, og fjernes så i en egen migrasjon. `les_preparatsok` og
`les_interaksjonssok` gir bare preparatnavnene og interaksjonene hver side
viser — de samme som seksjonene bygger av de fullstendige legemiddeldataene,
som en test kontrollerer for hvert virkestoff i FEST-utdraget;
`les_cypinfo` gir CYPinfos anbefalinger for alle legemidlene sidene er
koblet til, og hver side får sin del med samme regel som siden selv
(`cypinfoFor`), for alle (fra 23.11.2026), og ikke når CYPinfo er stanset; og `les_laboratoriesok` navnene og metodene i
laboratorieanalysene fra Farmakologiportalen for alle forbindelsene i
registeret, uten måleområdene, så hver side får de samme analysene som
seksjonen viser (`velgAnalyser` i `src/farmakologiportalen/stoffside.ts`).
Det som er lest, lagres i nettleseren
(`src/auth/mellomlager.ts`, tømmes ved utlogging), og `sokedata_versjoner`
sier hvilke kilder som er endret siden: versjonen for sidene telles opp av en
trigger når noe publisert endres (utkast teller ikke). Den er sekvensens
`last_value`, og sekvensen må være tatt i bruk (`is_called`): det første
`nextval` på en ny sekvens lar `last_value` stå. Den tas derfor i bruk med
ett `nextval` i en egen migrasjon (`*_sokedata_versjon_forste_endring.sql`),
og en ny sekvens med samme rolle må gjøre det samme. De andre følger
synkroniseringene. Bare det som er endret, leses på nytt. For sidene betyr
det: når versjonen for sidene er en annen (også ved datoskifte), leses
listen med sideversjonene, og bare sidene som mangler eller har fått ny
versjon, leses. Hver side lagres for seg (`sok:side:<tilstand>:<id>`), med
listen under `sok:sider`, så det som er lest, står også når resten feiler,
og neste forsøk fortsetter der det forrige slapp. Mangler noen av sidene da
(eller alle), står `sider` i `mangler`, og lesingen venter på navnene fra
stoffregisteret, så sidene finnes med navnet.

Det lagrede gjelder på tvers av nye bygg av appen. Det følger i stedet
formen på det som lagres: `LAGERFORMAT` i `globaltSok.ts` økes når et felt i
svarene eller måten de leses på, endres, og da leses alt på nytt én gang.
`globaltSok.test.ts` sammenligner det som faktisk lagres, med formen som er
ført inn for tallet (`src/__tests__/data/lagerformer.ts`), så en endret form
ikke kommer ut uten nytt tall. Kan det lagrede likevel ikke brukes
(indekseringen feiler mens noe lagret er i bruk), leses alt fra databasen
og skrives over, høyst én gang så lenge appen er åpen: en feil som består,
skyldes ikke det lagrede, og gir ingen ny lesing av alt. Forsøket regnes som
brukt når alt ble lest (og det lagrede dermed skrevet over), eller når
lesingen utenom lageret selv feilet; manglet en kilde, prøves det igjen
neste gang.

Indeksen bygges stykkevis (`indekserStykkevis`), én om gangen, i korte
strekk når nettleseren er ledig. Venter noen på den (søket har fokus eller
et søk står i feltet: `krev` i `useSokeindeks`, mot `forbered` når appen
bare gjør den klar), er strekkene lengre (`HASTESTREKK_MS`) og kommer rett
etter hverandre: mens appen starter, er nettleseren sjelden ledig, og
pausene kostet da mer enn arbeidet. Med noe lagret kommer navnene på de
lagrede sidene først, før innholdet er indeksert, som når ingenting er
lagret. Den første
delvise og den endelige bygges alltid; kommer det en nyere kunnskapsbase før
turen kommer til en som venter, hoppes den over, så indeksen ikke bygges én
gang per kilde når kildene kommer tett. `fold` i `sok.ts` gjør teksten
søkbar med ett regulært uttrykk over tegnene som faktisk endres;
`stoffsidemodell.test.ts` kontrollerer at svaret er det samme som
definisjonen tegn for tegn, for alle tegn.

De andre kildene (preparatene, interaksjonene, CYPinfo og laboratoriene)
leses én om gangen etter sidene: startet samtidig nådde de tre fra FEST
tidsgrensen omtrent hver annen gang i produksjonen (20.12.2026). Svarer ikke
en kilde innen `KILDEFRIST_MS` (10 s, litt over databasens egen
tidsgrense), startes den neste likevel, og svaret fra den første tas med
når det kommer.

Feiler en kilde, prøves den to ganger til; feiler den
fortsatt, brukes det lagrede, og ellers står kilden i `mangler`, mens de
andre kildene er med som vanlig. Rakk databasen ikke å svare (tidsavbrudd
eller 5xx, `Overbelastet` i `src/auth/databasefeil.ts`), prøves kilden ikke
igjen med én gang, og heller ikke av seg selv de neste ti minuttene
(`Sokekilder.hviler`, `HVILETID_MS`): en database som ikke rekker å svare,
hjelpes ikke av flere spørsmål. Hviletiden er den samme som tiden mellom
hver gang søket ellers ser etter endringer, så det lagrede ikke blir stående
lenger enn det. «Prøv igjen» fra brukeren leser kilden med én gang.
`sokGlobalt` gir det beste treffet per sted, og lar ord som ikke står i
teksten, stå i navnet på siden: «sertralin metabolisme» finner
kortet «Metabolisme» på sertralinsiden. Et stoff uten publisert side
indekseres med navnet, aliasene og laboratorieanalysene, som også vises på en
slik side.

Hvert treff har stedet det står: siden, seksjonen, ankeret på siden og — når
teksten står i et detaljkort — nøkkelen til kortet. `sokeadresse` gjør stedet
om til direktelenken, `#/stoff/<nøkkel>/<seksjon>/<kort>` (se
`docs/seksjoner.md`). Under navnet på et stofftreff står kategorien som
sekundær informasjon (`stoffbeskrivelse`), f.eks. «Antidepressiver › NDRI».

**Fagsøket** i toppmenyen (`src/components/sok/`) bruker dette uten egen
rangering. Indeksen hentes når appen har tid til overs etter at den er
åpnet (`useNaarLedig`), eller første gang noen søker før det
(`useSokeindeks`), og hentes på nytt neste gang når en administrator går ut
av en fagside, der noe kan være publisert. Når fagsøket får fokus og
indeksen er eldre enn ti minutter, ses det etter endringer, og manglet en
kilde, prøves den igjen etter et halvt minutt (ikke en kilde som hviler). Det kan søkes før alt er
hentet: `lesSokeindeks` gir først en indeks over stoffregisteret, så over det
som var lagret fra forrige gang, og så en ny hver gang en kilde er lest. Kunne
en kilde ikke hentes, sier rullegardinen og søkesiden nøyaktig hva søket
mangler, med «Prøv igjen». Hentingen går i bakgrunnen; søket viser
selv at mer er på vei. Utdraget til et treff lages først når treffet vises, så et kort
søk som treffer det meste, ikke blir tregt. `treffgruppe` deler treffene i
stoff, preparater, tekst og referanser, i rangeringens rekkefølge;
`treffvisning.ts` lager tittelen, stien og utdraget. Rullegardinen viser de
første treffene, og søkesiden (`#/sok?q=…`) alle, gruppert og med filter.
En referanse står på siden selv, så den vises som egen gruppe bare når
siden ikke alt er med som stoff.

## Import fra en kilde

Innhold som finnes i en kilde fra før, legges inn som en kontrollert
datamigrering, ikke for hånd. Først psykofarmakasidene (arbeidspakke 4) fra
`originaldata/Psykofarmaka.pdf`.

**Datasettet** (`supabase/import/psykofarmaka/`) har én fil per analyttkode,
skrevet så tett på kilden at hvert tall kan holdes opp mot den renderte siden:
panelene med de samme nøklene som på siden, tekstene som avsnitt og
punktlister (`_{x}` er senket, `^{x}` hevet skrift og `[tekst](https://…)` en
lenke), og tabellene over serumkonsentrasjoner slik kilden har dem — én
kolonne per dose — som gjøres om til rader. `felles.json` har referansene
flere sider deler. Hva som er hentet og hva som er utelatt, og hvorfor, står i
beskrivelsen av PR-en som la det inn.

- Fra PDF-en: dosering, farmakodynamikk, konsentrasjonsområdene
  (referanseområde, toksisk og komatøs/fatal), farmakokinetikken kort for
  kort og serumkonsentrasjonene ved ulike doser. Ikke ringegrensen og
  måleområdet (de hører til fortolkningen), og ikke «Spørsmål og svar» og
  andre saksnotater, som kan ha pasientopplysninger.
- Fra Felleskatalogen: et kort sammendrag av de godkjente indikasjonene, med
  produktsidene som referanser. Det er redaksjonelt faginnhold som redigeres
  som resten av siden.
- Preparatnavnene fra Felleskatalogen og datoen de ble kontrollert, ble lagt
  inn med importen og så tatt bort igjen (`kursendringSql`, migrasjonen
  `*_psykofarmaka_kursendring.sql`): preparatdata skal hentes fra offentlige
  legemiddeldata, ikke føres for hånd. De står ikke lenger i datasettet, og
  en fil med `preparater` avvises som ukjent felt. Kortene står i
  historikken, i panelet `fjernet`.
- Toksisk område og komatøs/fatal siterer Schulz og Hiemke (og
  Giftinformasjonens side der PDF-en lenker til den), fordi PDF-en oppgir dem
  som grunnlaget for toksisitetsdataene. Referanseområdet har ingen oppgitt
  kilde og får ingen.

**Kontrollen.** `byggImportplan` i `import.ts` stopper på alt som ikke har
formen appen leser — ukjente koder og felt, verdier som ikke er tall, tabeller
med kolonner som ikke går opp, referanser som ikke er definert — og lister
alle feilene samtidig. `psykofarmakaimport.test.ts` kjører hele importen i
testdatabasen.

**Innleggingen.** Importen ble rullet ut som migrasjoner: et skript (fjernet
20.12.2026, #1082) skrev filene med `importmigrasjoner`, og de ble lagt i
`supabase/migrations/` og rullet ut da PR-en ble slått sammen (`docs/migrasjoner.md`; MCP-ens `execute_sql` har bare
leserettigheter). De går gjennom de samme funksjonene som appen, som
administratoren som er oppgitt: `opprett_utkast` for hvert objekt, så
`publiser_utkast` i den rekkefølgen databasen krever. Hver revisjon får kilden
sin gjennom innstillingen `far.revisjonskilde`, som bare gjelder
transaksjonen, og som data-API-et ikke kan sette. Finnes ikke administratoren
— som i testdatabasen og i nye grener — gjør migrasjonene ingenting. Først
kommer referansene, deretter én blokk per kode, som hver er én transaksjon. En
kode som alt har en side, hoppes over, og sider og referanser som finnes fra
før, gjenbrukes.

Migrasjonene som er kjørt, er historikk og endres aldri; testen låser md5-en
deres til den produksjonen har registrert. Datasettet kan endre seg etter dem
(som da preparatnavnene ble tatt ut), så testen prøver ikke om de kan lages på
nytt, men kjører dem slik produksjonen gjorde — med administratoren
opprettet først — og sjekker at sidene viser nøyaktig det datasettet har nå.

**Referanseområder og TDM.** `supabase/import/tdm/` bygger på tre kilder:
sluttrapporten fra referanseområdeprosjektet (2008), Helland mfl. om
vanedannende legemidler (Tidsskriftet 2016) og Frost mfl. om
sentralstimulerende legemidler (Tidsskriftet 2019), og prøvetakingen per
legemiddelform (depotinjeksjon, depottabletter) fra fortolkningskommentarene i FAR. Filene har samme form som
psykofarmakafilene, pluss `kilde` (hva revisjonene sier de er importert fra,
i stedet for dokument og sider, som da kan utelates) og panelet `tdm`. Den importen *utvider*
sidene (`finnesFraFor = 'utvid'` i `importSql`): en side som mangler, lages;
et kort som mangler (samme panel, type og tittel), legges til; et
referanseområde med nøyaktig de samme tallene får kildene det mangler; og et
referanseområde med andre tall røres ikke, men meldes. Verdier som avviker fra
det som står på sidene, rettes altså aldri av importen — de avgjøres av en
fagperson og rettes for seg.

**Fagsider uten kode.** `supabase/import/stoffsider/` har stoffene de samme
kildene gir anbefalinger for, men som appen ikke har noen analyttkode for:
antiepileptika, sertindol og litium fra rapporten, ketobemidon, petidin og
flunitrazepam fra Helland mfl., og atomoksetin og metylfenidat fra Frost mfl.
(de nasjonale områdene fra 2019, med rapportens tidligere område i
grunnlaget). Filene har `side` (navnet på siden) i stedet for `kode`; importen
lager da bare fagsiden, og en fil med navnet til en side en analyttkode alt
hadde, avvises. Den utvider en side som finnes, som TDM-importen
(`src/faginnhold/stoffsider.ts`). Indikasjonene deres står for seg i
`supabase/import/indikasjoner/` (bare `indikasjon`, sammendraget av
preparatomtalene i Felleskatalogen med dem som referanser). Filene legges inn
i omganger (`INDIKASJONSIMPORTER` i `src/faginnhold/indikasjoner.ts`), hver
med sin migrasjon og datoen de ble hentet, så en ny omgang ikke endrer
migrasjonene som er kjørt. En fil kan gjelde en side med analyttkode (`kode`), som
amfetaminsiden (AMF1), med indikasjonene for deksamfetamin og
lisdeksamfetamin. En omgang kan også lage sider som ennå ikke finnes
(`NYE_STOFFSIDER`): slik ble GHB-siden (natriumoksybat) og ketaminsiden
(racemisk ketamin og esketamin på samme side) laget
(`*_ghb_ketamin_indikasjoner_01.sql`), og koblet til FEST og ClinPGx med hver
sin import. En kode uten side får den på samme måte (`NYE_ANALYTTSIDER`), med
navnet og koden fra analyttkatalogen: slik fikk THC side, med indikasjonen for
Sativex (`*_thc_indikasjoner_01.sql`). Cannabidiolsiden (med Epidyolex)
er laget uten kode, som GHB og ketamin (`*_cbd_indikasjoner_01.sql`), og heter «CBD» som THC-siden (`*_cbd_stoffside.sql`). Rusmiddelkodene som er legemidler
(benzodiazepinene, z-hypnotikaene og opioidene, `RUSMIDLER_INDIKASJONER`)
fikk indikasjonene sine i `*_rusmidler_indikasjoner_*.sql`, og tapentadol
(TAP) fikk siden sin samme vei, som THC. Et indikasjonskort som alt står på siden, røres ikke. Har
Felleskatalogen ingen preparatomtale for stoffet, sier kortet det.

**Fagsider uten faginnhold.** Sider som bare skal finnes — med navn, nøkkel,
plass i stoffregisteret og kobling til FEST — lages med
`FAGSIDEIMPORTER` i `src/faginnhold/nyefagsider.ts` og `npx vite-node
scripts/lag-fagsider.ts -- <brukernavn> <migrasjon> <fil> --agent <nøkkel>`,
som «Ny fagside» i stoffregisteret, men mange om gangen. Migrasjonen lager
aldri en side som finnes med samme navn eller nøkkel (også som utkast,
arkivert eller i papirkurven) eller er slettet for godt, og lager en
underkategori som mangler. Sidene får ikke monografiinnhold og er «Ikke
kuratert» til en kuratering er publisert. En side uten faginnhold sier det
også når den viser data OUSFAR henter selv: «… og er ikke faglig kuratert»
(`harFaginnhold` i `src/faginnhold/stoffside.ts`; koblingen til FEST, og de
gamle ClinPGx-koblingene, er ikke faginnhold). Slik ble de 16 fagsidene Nanomol Verktøy manglet
laget (`*_verktoy_fagsider.sql`, P2 i `docs/verktøy-utviklingsplan.md`), med
navnene, nøklene og FEST-ID-ene fra kartleggingen (`src/verktoy/fagsider.ts`).
Kokain, MDMA og etanol fikk sine på samme måte (`*_kokain_mdma_etanol_fagsider.sql`),
så kurateringen av dem kan starte; kokain og etanol er koblet til FEST,
MDMA finnes ikke der. Stoffene sto alt i stoffregisteret (kokain og MDMA i
«Stimulanter», etanol i «Alkohol og GHB»), så importen har
`beholdPlassering`: et stoff som står i en kategori, blir stående der, og
bare et stoff uten plassering legges i kategorien importen oppgir.
De 17 virkestoffene Spesialsykehuset for epilepsi (SSE) analyserer og som
manglet side før sammenslåingen med SSE, fikk sine likedan
(`*_sse_fagsider.sql`, `SSE_FAGSIDER`, #868), under «Antiepileptika» og med
navnene laboratoriet bruker i Farmakologiportalen; fosfenytoin har ingen egen
side, men er et alias for fenytoin (Peders avgjørelse).

**Antihypertensiver.** `supabase/import/antihypertensiver/` har de 25
antihypertensivene fra oversikten over serumkonsentrasjoner
(`originaldata/antihypertensiver.docx`), med samme oppsett som
antidepressivasidene: viktige data (referanseområdet, toksisk område,
halveringstid og steady state), farmakodynamikk, indikasjon, dosering,
interaksjoner, farmakokinetikk, farmakogenetikk, TDM og
serumkonsentrasjonene (beregnet fra clearance etter Hiemkes formel, og målt i
IDA-studien). Filene har `stoff` (nøkkelen i stoffregisteret) i stedet for
`kode` eller `side`: siden får navnet og nøkkelen registeret gir, og et stoff
som ikke står der, avvises. En fil kan ha bare én av de tre. Halveringstid og
steady state kan stå per form (`{ former: [...] }`, som datakortet), og
`interaksjoner` er et tekstpanel og `farmakogenetikk` et kortpanel som
farmakokinetikken. Bivirkninger, kontraindikasjoner, preparatnavn, figurer og
måleområdet er utelatt, som for psykofarmaka. Avvik mellom kildene i
dokumentet (halveringstider i oversikten og under hvert stoff, en toksisk
grense som var rettet i teksten) er avgjort i datasettet og listet i
beskrivelsen av PR-en. Migrasjonene er laget med
`src/faginnhold/antihypertensiver.ts`, og sidene er koblet til FEST med en egen
import.

**Rettinger.** En feil i det som ble importert, rettes med en rettingsfil i
`supabase/import/rettinger/`: kilden, og per retting koden, raden slik den
står, feltene som endres (eller `null` for å ta bort raden) og hvorfor.
`npx vite-node scripts/lag-rettinger.ts -- <brukernavn> <fil> <utfil>` lager
migrasjonen. Bare en rad som står nøyaktig som oppgitt, rettes; hver retting
blir en ny, publisert revisjon med «Rettet etter <kilde>: <hvorfor>» i
historikken, og en tabell som blir tom, tas bort fra siden. Importdatasettet
røres ikke: det viser hva som ble importert.

**Oppdateringer etter en nyere kilde.** Når en nyere kilde gir andre verdier
eller ny kunnskap, føres den inn med en oppdateringsfil i
`supabase/import/oppdateringer/`: kilden, referansene den bruker (en som
mangler, legges inn), og per oppdatering siden (`kode` eller `side`), panelet,
kortet (datakorttypen, eller overskriften i et kortpanel), innholdet slik det
står (`fra`), det nye (`til`, eller `null` for å ta kortet bort), kildene som
legges til først og tas bort, og hvorfor. `npx vite-node
scripts/lag-kortoppdateringer.ts -- <brukernavn> <fil> <utfil>` lager
migrasjonen. Som for rettingene oppdateres bare et kort som står nøyaktig som
oppgitt og ikke har et upublisert utkast, med «Oppdatert etter <kilde>:
<hvorfor>» i historikken, og importdatasettene røres ikke. Den første gjelder
de felles nasjonale referanseområdene for antiepileptika (Reimers mfl.,
Tidsskr Nor Legeforen 2017): områdene for topiramat og okskarbazepin,
grunnlaget på alle antiepileptikasidene og lamotrigin, og området for
klonazepam ved epilepsi.

**Engangsimportene.** Skriptene som skrev importene for psykofarmaka, TDM,
fagsider uten kode, indikasjoner, antihypertensiver og sammenslåingene, er
fjernet etter regelen i `docs/migrasjoner.md` (20.12.2026, #1082). Generatorene
står, fordi ingen av dem kan tas bort uten at en test mister det den prøver:

| Generator | Hvorfor den står |
| --- | --- |
| `psykofarmaka.ts` | `monografpaneler.test.tsx` prøver panelene med datasettet gjennom `doserader`, og `psykofarmakaimport.test.ts` kjører importen i databasen |
| `import.ts` | Ikke bare engangskode: de levende generatorene (`nyefagsider.ts`, `festkoblinger.ts`, `rettinger.ts`, `kortoppdateringer.ts`) bruker `innlogging`, `lit`, `Importfeil`, `finnReferanse` og `tilDokument` fra den, og testene over resten |
| `stoffsider.ts`, `antihypertensiver.ts` | `festkoblinger.test.ts` (og `stoffregister.test.ts` for fagsidene uten kode) henter sidene importene laget, fra planene |
| `tdm.ts` | `stoffsider.ts` bygger på den, og `tdmimport.test.ts` kjører importen i databasen |
| `indikasjoner.ts` | `stoffregister.test.ts` henter de nye sidene fra den (`NYE_STOFFSIDER`, `CBD_STOFFSIDER`) |
| `sammenslatte.ts` | `sammenslatte.test.ts` lager SQL for oppdiktede tilfeller med den |

Testene som sammenligner migrasjonene byte for byte med generatoren, står også:
de viser at det testene over henter fra generatoren, er det som ble rullet ut.

**Farmakodynamikken som mekanismekort.** Farmakodynamikken er ett
detaljkort per mål: målproteinet eller prosessen som tittel, med subtypen
senket (D₁, AT₁, 5-HT₂C), og effekten under som en pille i trafikklysfargen
for virkningen («Agonist» grønn, «Partiell agonist» gul, «Antagonist» rød,
«Ingen effekt» grå). Det åpnede kortet viser pillen, den utdypende teksten og kildene.
Mekanismetypen (`mekanismer.ts`) er det eneste kortet sier om virkningen: den
bestemmer teksten i pillen, fargen og ikonet. Typene har både spesifikke og
generelle varianter for en kilde som ikke sier mer, så kortet aldri blir mer
presist enn kilden. Systemet målet hører til (dopamin, serotonin, …), leses av
navnet på målet og gir målproteinet i ikonet en fast farge. Et mål kilden sier
uttrykkelig at stoffet ikke virker på, er et eget kort med mekanismen «Ingen
effekt», uten ikon. Ikonene og fargene, og hvordan en ny type legges til,
står i `docs/farmakodynamikk-ikoner.md`. Kortene redigeres, flyttes, fjernes
og publiseres som kinetikkortene.

Eldre kort har også feltene `effekt`, `retning`, `kvalifikasjon` og `merknad`
fra omgjøringen 2026-09-30. De vises ikke, og forsvinner når kortet lagres på
nytt. En senere import legger fortsatt farmakodynamikken inn som tekst; den
vises under kortene til den skrives om til kort.

## Tilgang

- Alle innloggede leser det publiserte: publiserte rader, revisjoner som har
  vært publisert, og publiseringene.
- Administratorer leser i tillegg utkastene og hele historikken.
- Ingen har skriverett på tabellene — heller ikke administratorer eller den
  hemmelige nøkkelen. Endringer går bare gjennom funksjonene over, som slår
  opp rollen i profiltabellen med `public.er_admin()`/`intern.krev_admin()`.
- Hjelpefunksjonene ligger i skjemaet `intern`, som ingen av API-rollene har
  tilgang til.
- `anon` har ingen tilgang i det hele tatt.

Sikkerhetsrådgiveren i Supabase vil peke på at de fem funksjonene og
`er_admin()` kjører med eierens rettigheter og kan kalles av innloggede. Det
er bevisst: det er slik skriveretten holdes borte fra tabellene, og hver av
dem krever administrator før noe annet skjer. Å stenge dem for `authenticated`
ville stengt redigeringen.

## Når noe skal endres

**Ny objekttype.** Den nye verdien i `objekttype` legges til i en migrasjon
for seg, siden en ny enum-verdi ikke kan brukes i samme transaksjon. I neste
migrasjon: en tabell med `(objekt_id, tilstand)` som peker på
`objekttilstander`, triggeren
`intern.krev_objekttype` for typen og for koblinger (`objekt_id` er raden
selv, andre kolonner er koblinger til andre objekter), funksjonsparet
`intern.skriv_<type>` og `intern.les_<type>`, radsikkerhet og rettigheter som
for de andre. Resten av maskineriet finner funksjonene på navnet. Legg typen
og formen inn i `src/faginnhold/modell.ts`, og prøv den i testene.

**Flyttall.** Supabase-prosjektet skriver flyttall med 15 gjeldende sifre
(`extra_float_digits = 0`), og øyeblikksbildet — som også det publiserte
skrives av — får da bare 15. Et `les_<type>` som gjør `float8` om til JSON,
skal derfor ha `set extra_float_digits = 1`, som gir den korteste eksakte
skrivemåten. Testdatabasen har samme innstilling som prosjektet.

**Nytt felt på en type.** Revisjonene endres aldri, så eldre øyeblikksbilder
mangler feltet. `skriv_<type>` må tåle det — med en standardverdi, f.eks.
gjennom `intern.med_standard` — ellers kan de eldre revisjonene ikke
gjenopprettes. Det feiler i så fall høylytt, ikke i stillhet.

**Testene** kjører alle migrasjonene i en Postgres i minnet (PGlite), med det
Supabase har på plass fra før gjenskapt i `testdatabase.ts`: API-rollene,
standardrettighetene deres i `public`, `auth.uid()` og tabellene migrasjonene
bygger på. Bruker en ny migrasjon noe mer fra Supabase, utvides grunnlaget
der.
