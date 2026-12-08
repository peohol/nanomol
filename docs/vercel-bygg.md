# Vercel-bygg: PR-only og maskingrenene

Vedtatt av Peder 08.12.2026 (Issue #815). Vercel bygger appen bare når
bygget trengs: når `main` skal i produksjonen, og når en vanlig PR skal ha en
forhåndsvisning. Fagkontrollen, CI («Migrasjoner, tester og bygg» i GitHub
Actions) og den ordinære produksjonssettingen er uendret; ingen av dem bruker
Vercels forhåndsvisninger.

## Regelen

| Gren | Bygges av Vercel | Hvorfor |
| --- | --- | --- |
| `main` | Ja, til produksjonen (nanomol.no og ousfar.vercel.app) | Ordinær produksjonssetting |
| En gren med åpen PR | Ja, forhåndsvisning for hver ny commit | Vanlige PR-er kan sees før sammenslåing |
| En gren uten åpen PR | Nei | PR-only |
| `kurateringsko/tilstand`, `kurateringsko/okt/**` | Nei, heller ikke med PR | Køen kjører i GitHub Actions ([kurateringsko.md](kurateringsko.md)) |
| `kuratorjobb/**` | Nei, heller ikke med PR | Jobbene kjører i GitHub Actions mot produksjonen ([kuratorjobber.md](kuratorjobber.md)) |
| `fag/**` | Nei, heller ikke med PR | Nanomol Fags samle-PR-er (under) |
| `fag/forhandsvisning/**` | Ja, som en vanlig PR-gren | Fags unntak når en visuell kontroll krever en forhåndsvisning |

Reglene står to steder, og hvert sted dekker det det andre ikke kan:

1. **PR-only** er Vercels prosjektinnstilling for prosjektet `nanomol`:
   *Settings → Build and Deployment → Ignored Build Step → Behavior: «Only
   build previews for pull requests»*. Den hopper over forhåndsvisninger for
   grener uten åpen PR, før de bruker Build CPU-minutter, og gjelder alle
   grener uansett hva som står i dem, også eldre maskingrener. `main` bygges
   alltid. `vercel.json` skal derfor ikke ha `ignoreCommand`, som ville
   overstyrt innstillingen (en test passer på det).
2. **Grenunntakene** står i `git.deploymentEnabled` i `vercel.json`, fra
   `src/drift/vercelbygg.ts` (`GRENREGLER`, holdt like av en test). De
   stopper bygg også når grenen har en åpen PR, som PR-only ikke gjør. Treffer
   en gren flere mønstre, bygges den når ett av dem sier `true`.

Vercel leser `vercel.json` i commiten som skyves, ikke på `main`:

- Øktgrenene, jobbgrenene og Fags grener lages fra `main` og arver reglene.
  En slik gren laget før regelen kom, har den gamle `vercel.json`; den
  dekkes av PR-only til den ryddes bort (øktgrener etter 2 døgn, jobbgrener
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
  en gren under `fag/forhandsvisning/` i stedet. Da bygges den som en vanlig
  PR.

## Kontrollen av regelen

- `src/__tests__/vercelbygg.test.ts`: `vercel.json` har grenreglene og ingen
  `ignoreCommand`, og grenene over bygges eller bygges ikke som tabellen sier.
- `src/__tests__/kurateringsko.test.ts`: køgrenen får `vercel.json`, også en
  eldre køgren uten den.
- I drift: Vercels liste over deployments for prosjektet skal ikke ha noen
  fra `kurateringsko/`, `kuratorjobb/` eller `fag/` (utenom
  `fag/forhandsvisning/`), og ingen fra grener uten åpen PR.

## Tallene før

Døgnet 7.12 08:00 – 8.12 08:00 UTC (Vercels fakturadøgn) ga 441 bygg:
100 fra køgrenen, 195 fra øktgrenene, 55 fra jobbgrenene, 73 andre
forhåndsvisninger og 18 produksjonsutrullinger, og 3 132 fakturerte Build
CPU-minutter. Vanlige døgn 30.11–7.12 ga 16–64 bygg og 124–500 minutter.

## Slik reverseres regelen

- **PR-only:** sett *Ignored Build Step → Behavior* tilbake til
  «Automatic» i Vercel og lagre.
- **Grenunntakene:** fjern `git` fra `vercel.json` og tøm `GRENREGLER`. Nye
  grener fra `main` bygges da igjen.
- **Køgrenen:** sett `KOGRENENS_VERCEL` til
  `{"git":{"deploymentEnabled":true}}`. Neste kjøring av køen skriver den.
- **Fag:** åpne PR-ene fra en gren utenfor `fag/` igjen
  ([kuratering-prosjekt.md](kuratering-prosjekt.md), «Grenene i GitHub»).
