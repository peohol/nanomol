# Vercel-bygg: forhåndsvisning bare ved behov

Vercel bygger appen bare når bygget trengs: når `main` skal i produksjonen,
og når noen skal se på en forhåndsvisning. Det siste vedtok Peder 13.12.2026
(Issue #936: «bare … en forhåndsvisning hvis noen skal se på den»); det
erstatter regelen fra 08.12.2026 (#815) om en forhåndsvisning for hver commit
på en åpen PR. Fagkontrollen, CI («Migrasjoner, tester og bygg» i GitHub
Actions), PR-kontrollen og den ordinære produksjonssettingen er uendret; ingen
av dem bruker Vercels forhåndsvisninger. Forhåndsvisningene bruker dessuten
produksjonsdatabasen ([qa-testmiljo.md](qa-testmiljo.md)).

## Regelen

| Gren | Bygges av Vercel | Hvorfor |
| --- | --- | --- |
| `main` | Ja, til produksjonen (nanomol.no og ousfar.vercel.app), unntatt når bare dokumentasjon er endret (under) | Ordinær produksjonssetting |
| En annen gren, med eller uten PR | Bare commits med `[forhåndsvisning]` i commit-meldingen | Noen skal se på endringen før sammenslåingen |
| `kurateringsko/tilstand`, `kurateringsko/okt/**` | Nei, heller ikke med merket | Køen kjører i GitHub Actions ([kurateringsko.md](kurateringsko.md)) |
| `kuratorjobb/**` | Nei, heller ikke med merket | Jobbene kjører i GitHub Actions mot produksjonen ([kuratorjobber.md](kuratorjobber.md)) |
| `fag/**` | Nei, heller ikke med merket | Nanomol Fags samle-PR-er (under) |
| `fag/forhandsvisning/**` | Ja, hver commit | Fags unntak når en visuell kontroll krever en forhåndsvisning |

## Ren dokumentasjon gir ikke produksjonsbygg

Er alt som er endret på `main` siden forrige vellykkede utrulling,
dokumentasjon uten driftseffekt, stoppes produksjonsbygget: appen ville blitt
bygget og lagt ut helt lik (app-prinsippene § 8, #1081). Dokumentasjon er det
samme her som i risikoklassen i CI (`src/drift/kontrollomfang/dokumentasjon.mjs`):
Markdown, `docs/`, Issue-malene og `.claude/`. Alt annet bygges, også:

- en føring i endringsloggen (`src/data/endringer/`), som gir en ny versjon av
  appen. De fleste PR-er har en, så regelen gjelder de få uten;
- dokumentene en funksjon får med seg ut (`includeFiles` i `vercel.json`: i dag
  `docs/kontrollorinstruks.md` og `docs/kuratorprotokoll.md`, som
  kurateringsverktøyene leser når de kjører);
- alt når det ikke er kjent hva som er endret, for eksempel fordi den forrige
  utrullingen ligger lenger tilbake enn Vercels klone rekker.

Den neste commiten som bygges, sammenlignes med den forrige utrullingen, ikke
med den stoppede commiten, så ingenting faller mellom to bygg.

## Slik bestilles en forhåndsvisning

Skal et menneske (en systemarkitekt eller en fagansvarlig) se på endringen
før sammenslåingen, noe som bare skjer når
[pr-kontrollstandard.md](pr-kontrollstandard.md) §7.1 krever det (normalt fordi
systemarkitekten har bedt om det), skriver agenten `[forhåndsvisning]` i commit-meldingen
til commiten som skal vises, og gir personen lenken Vercel legger i PR-en
(eller i deploymentet for grenen). Er alt skjøvet, bestilles den med en
tom commit: `git commit --allow-empty -m "Forhåndsvisning [forhåndsvisning]"`.
Senere commits uten merket bygges ikke; grenens faste adresse viser da den
siste forhåndsvisningen, så bestill på nytt hvis personen skal se det nyeste.
Agentenes egne kontroller bruker det lokale testmiljøet, ikke
forhåndsvisninger, og PR-kontrollen trenger ingen.

## Hvor regelen står

1. **Grenunntakene** står i `git.deploymentEnabled` i `vercel.json`, fra
   `src/drift/vercelbygg.ts` (`GRENREGLER`, holdt like av en test). En gren
   med `false` bygges aldri, og Vercel stopper den før noe annet. Treffer en
   gren flere mønstre, bygges den når ett av dem sier `true`.
2. **Bestillingen** avgjøres av `scripts/vercel-bygg.mjs`, som er
   `ignoreCommand` i `vercel.json` (Vercels *Ignored Build Step*). Det bygger
   alt som ikke er en forhåndsvisning (unntatt ren dokumentasjon, over), forhåndsvisninger av grener med et
   `true`-mønster, og forhåndsvisninger av commits med merket (også skrevet
   `[forhandsvisning]`). Alt annet stoppes etter noen sekunder, før
   installasjonen og bygget. Skriptet skriver grunnen i Vercels logg, og
   feiler det, bygges commiten. `ignoreCommand` overstyrer prosjektinnstillingen
   *Ignored Build Step* («Only build previews for pull requests», satt
   08.12); den gjelder nå bare eldre grener uten skriptet.

Vercel leser `vercel.json` i commiten som skyves, ikke på `main`:

- Øktgrenene, jobbgrenene og Fags grener lages fra `main` og arver reglene.
  En slik gren laget før en regel kom, har den gamle `vercel.json`; den
  dekkes av prosjektinnstillingen (PR-only) til den ryddes bort (øktgrener etter 2 døgn, jobbgrener
  innen timer, [grenrydding.md](grenrydding.md)).
- Køgrenen har sin egen historikk uten appen. Køen legger derfor sin egen
  `vercel.json` der (`{"git":{"deploymentEnabled":false}}`,
  `KOGRENENS_VERCEL`), og skriver den på nytt ved neste kjøring hvis den
  mangler eller er endret.

## Nanomol Fag: én utrulling per økt

Kurateringen, kontrollen og publiseringen av fagsidene skjer i
kurateringsgrenene i databasen og trenger ingen ny utrulling av appen. Det
eneste fra Fag som rulles ut, er PR-er til repoet: bivirkningsimporter
([bivirkninger.md](bivirkninger.md)), instruksendringer og nøkkelmigrasjoner.

- Fags PR-er åpnes fra en gren under `fag/`, for eksempel
  `fag/okt-20261209`, og bygges ikke av Vercel, heller ikke for nye commits
  mens PR-en er åpen. CI og PR-kontrolløren kontrollerer dem som før.
- Det en kurateringsøkt skal ha inn i repoet, samles på én slik gren og én
  PR, som slås sammen én gang når alt i den er ferdig kontrollert. Hver
  bivirkningsimport har fortsatt sin egen fil og migrasjon, og testene og
  PR-kontrollen gjelder hver av dem. Sammenslåingen gir én
  produksjonsutrulling for økten. Samle-PR-en venter ikke på og holder ikke
  igjen andre prosjekters PR-er.
- Trengs en forhåndsvisning for en konkret visuell kontroll, åpnes PR-en fra
  en gren under `fag/forhandsvisning/` i stedet. Da bygges hver commit på
  den uten bestilling.

## Kontrollen av regelen

- `src/__tests__/vercelbygg.test.ts`: `vercel.json` har grenreglene og
  skriptet, grenene over bygges eller bygges ikke som tabellen sier, og
  skriptet gir Vercels avslutningskoder for produksjonen, for en commit med
  og uten bestilling og for Fags forhåndsvisningsgrener.
- `src/__tests__/kurateringsko.test.ts`: køgrenen får `vercel.json`, også en
  eldre køgren uten den.
- I drift: Vercels liste over deployments for prosjektet skal ikke ha noen
  fra `kurateringsko/`, `kuratorjobb/` eller `fag/` (utenom
  `fag/forhandsvisning/`). Forhåndsvisninger som ikke er bestilt, står som
  avbrutt («Canceled») med grunnen fra skriptet i loggen.

## Tallene før

Før #815, døgnet 7.12 08:00 – 8.12 08:00 UTC (Vercels fakturadøgn) ga 441 bygg:
100 fra køgrenen, 195 fra øktgrenene, 55 fra jobbgrenene, 73 andre
forhåndsvisninger og 18 produksjonsutrullinger, og 3 132 fakturerte Build
CPU-minutter. Vanlige døgn 30.11–7.12 ga 16–64 bygg og 124–500 minutter.

## Slik reverseres regelen

- **Bestillingen:** fjern `ignoreCommand` fra `vercel.json` og
  `scripts/vercel-bygg.mjs`. Da gjelder prosjektinnstillingen igjen (PR-only:
  en forhåndsvisning for hver commit på en åpen PR); sett den til «Automatic»
  i Vercel for å bygge alle grener.
- **Ren dokumentasjon:** ta bort den første betingelsen i `skalBygges`
  (`scripts/vercel-bygg.mjs`), den som stopper produksjonen når
  `utenDriftseffekt` er sann. Da bygges hver sammenslåing til `main` igjen.
  Føres da som avvik fra § 8 i [app-prinsipper.md](app-prinsipper.md).
- **Grenunntakene:** fjern `git` fra `vercel.json` og tøm `GRENREGLER`. Nye
  grener fra `main` bygges da igjen.
- **Køgrenen:** sett `KOGRENENS_VERCEL` til
  `{"git":{"deploymentEnabled":true}}`. Neste kjøring av køen skriver den.
- **Fag:** åpne PR-ene fra en gren utenfor `fag/` igjen
  ([kuratering-prosjekt.md](kuratering-prosjekt.md), «Grenene i GitHub»).
