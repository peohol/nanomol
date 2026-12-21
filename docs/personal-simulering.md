# Personal: simulering og evaluering av vaktfordelingen

Verktøyet prøver den automatiske fordelingen av Vakt 1, Vakt 2 og Referent
(`docs/personal.md` §6) over flere år i oppdiktede fagmiljøer, og måler
resultatet med en beregning som er skrevet uavhengig av fordelingsmotoren.
Det ble laget i evalueringen i desember 2026
([#1071](https://github.com/peohol/nanomol/issues/1071)) og skal brukes hver
gang reglene eller motoren endres: kjør før og etter, og sammenlign.

Alt er syntetisk. Medarbeiderne heter «LIS 1», «Overlege 2» og så videre, og
kalenderne lages av tilfeldige tall med fast frø. Ingenting er hentet fra en
arbeidsplass (`docs/personal.md` §3.1).

## 1. Slik kjøres den

Simuleringene tar minutter og er ikke en del av testene. Bare en rask prøve
av at verktøyet selv virker, ligger i testene
(`src/__tests__/personal/simulering.test.ts`).

```
npm run personal:simulering -- liste
npm run personal:simulering -- --scenario blandet,pilot --fro 10 --fordeler motor,enkel --ut for.json
npm run personal:simulering -- sammenlign for.json etter.json
npm run personal:simulering -- vis for.json
npm run personal:simulering -- detaljer --scenario periode1 --fro 1
npm run personal:simulering -- --scenario blandet --fro 10 --fordeling '{"spacing":12}'
npm run personal:simulering -- eksakt --antall 400
npm run personal:simulering -- sokegap --scenario blandet
npm run personal:simulering -- rekkefolge --scenario blandet
npm run personal:simulering -- folsomhet --scenario blandet
```

- Uten `--scenario` kjøres alle. `--fro 10` betyr frøene 1–10; samme frø gir
  samme resultat. Hele batteriet (18 scenarier, 10 frø, tre år, begge
  fordelerne) tar omtrent 25 minutter fordelt på fire prosesser.
- `--fordeling` prøver andre vekter enn standard uten å endre koden.
- Arbeidsgangen ved en endring: kjør med `--ut for.json` på `main`, kjør det
  samme på grenen med `--ut etter.json`, og legg `sammenlign` ved PR-en.
- `sammenlign` kobler før og etter på scenario og fordeler. Av de vanlige
  målene vises bare det som er merkbart endret. Målene som skal være null
  (brudd, unødig udekket og ustabilitet), vises ved enhver endring, som
  summen over frøene med det dårligste frøet i parentes, så ett nytt brudd i
  ett av mange frø ikke forsvinner i et gjennomsnitt. Det som ikke har noe
  motstykke i den andre filen, meldes som ikke sammenlignet.

## 2. Oppbygging

Koden ligger i `src/personal/simulering/` og brukes ikke av appen. (Filen
`src/personal/simulering.ts` ved siden av er noe annet: «Vis som» i appen.)

| Fil | Innhold |
| --- | --- |
| `tilfeldig.ts` | Tilfeldige tall med fast frø. Hver del av simuleringen har sin egen gren, så en endring ett sted ikke flytter tallene et annet. |
| `verden.ts` | Den syntetiske verdenen: medarbeidere med ansettelse, stilling, kvalifikasjoner og vaktandel over tid, og kalenderen deres (ferie, møter med vaktvalg, forskning, kurs, uforutsett fravær). Hver registrering har en dag den blir kjent. `tilstand` oversetter verdenen til domenets `PlannerState` slik appen gjør det fra databasen. |
| `forlop.ts` | Tiden: planperioder fordeles en viss tid før de begynner og publiseres, nye statuser blir kjent underveis, en vakt som kolliderer med ferie eller fravær tas bort og dekkes med «Fyll hull», og planleggeren kan overstyre for hånd. |
| `fordelere.ts` | Det som sammenlignes: `motor` (appens fordeling, uendret) og `enkel` (se §5). |
| `fasit.ts` | Den uavhengige evalueringen (§4). Bruker ikke motorens kode for forventet antall, kandidater eller kostnad. Statusene med vaktfritak står i egen liste (`ALLTID_FRITAK`, etter §6.2), som den enkle fordeleren også bruker. |
| `scenarier.ts` | Scenariene (§3). |
| `rapport.ts` | Sammendrag over frø, tabeller og sammenligning før og etter. |
| `eksperimenter.ts` | Eksakt fasit ved uttømmende søk, grundigere søk, rekkefølge og følsomhet (§5). |

## 3. Scenariene

Hvert scenario varer tre år fra 4. januar 2027 (med skuddår og tre
årsskifter) og planlegges i perioder på fire uker, to uker før perioden
begynner, om ikke annet står.

| Navn | Hva det prøver |
| --- | --- |
| `like` | Åtte likt stilte. Avvikene viser fordelingens egen støy. |
| `blandet` | Seks LIS og seks overleger, vaktandel 100, 80 og 60 %, deltid med fast fridag, fast forskningsdag, to med bare én av vaktene. Grunnscenariet. |
| `pilot` | Som `blandet`, med flere statuser samme dag og Referent hver torsdag (§6.4–6.5). |
| `ujevn` | Fire av tolv er ledige under halvparten av dagene (hjemmekontor og avspasering), uten vaktfritak. |
| `moter` | Møte eller undervisning nesten annenhver dag, med svarene Ja, Bare vakt 2 og Nei (§6.3). |
| `fravaer` | Permisjon med vaktfritak i åtte måneder, hjemmekontor på heltid i fem måneder og fravær i tre måneder uten vaktfritak. |
| `utskifting` | To slutter, tre begynner (én midt i en periode), én bytter stilling, én mister en kvalifikasjon. |
| `underbemannet` | Fem medarbeidere til to vakter hver dag. |
| `overstyring` | Planleggeren gir hver åttende vakt til en annen etter at forslaget er godtatt. |
| `systematisk` | Én medarbeider får gitt bort halvparten av vaktene sine hver gang. |
| `periode1`, `periode2`, `periode8`, `periode13`, `periode26` | Grunnscenariet planlagt i perioder på 1, 2, 8, 13 og 26 uker. |
| `kjent` | Grunnscenariet uten sene endringer: alt er kjent når planene lages. |
| `liten`, `stor` | Fire og tjue medarbeidere. |

## 4. Målene

Evalueringen regner alt fra verdenen og den ferdige kalenderen.

- **Forventet antall** per medarbeider og type: hver dekket plass fordeles
  etter stillingsvekt × vaktandel blant dem som er ansatt, kvalifisert og
  uten vaktfritak den dagen (§6.2); Referent med vekt 1 (§6.4). En udekket
  plass gir ingen forventning (§6.1).
- **Avvik**: |antall − forventet| i vakter over 365 dager, målt ved hvert
  månedsskifte etter det første året. Oppgis som gjennomsnitt, 95-prosentil
  og største, og 95-prosentilen i prosent av forventet antall på et år.
- **Trend**: om avvikene vokser eller minker over tid (vakter per år).
- **Udekket** og **unødig udekket**: plasser som står tomme, og av dem hvor
  mange som kunne vært dekket. Det siste finnes ved uttømmende søk dag for
  dag: først flest mulig vakter, så flest mulig referentoppgaver.
- **Tetthet**: andelen vakter som følges av en ny vakt dagen etter, eller
  neste arbeidsdag (fredag til mandag regnes med); andelen uker med to eller
  flere vakter for samme medarbeider; flest vakter én medarbeider har hatt i
  én uke.
- **Samme kategori**: andelen dager der Vakt 1 og Vakt 2 har samme stilling.
- **Ukedag**: hvor skjevt hver medarbeiders vakter fordeler seg på ukedagene.
- **Brudd**: automatisk tildelte vakter som bryter et absolutt krav (ikke
  ansatt, ikke kvalifisert, vaktandel 0 %, en status som ikke godtar vakten,
  to vakter samme dag). Skal være null.
- **Endringer per hull**: hvor mange vakter «Fyll hull» endrer for hver vakt
  som måtte dekkes på nytt. Skal være omtrent én.
- **Ustabilitet**: endringer «Fyll hull» foreslår rett etter et godtatt
  forslag, uten at noe er endret. Skal være null.
- **Tidsbruk** per «Fordel på nytt».

Hvert tall oppgis som gjennomsnittet over frøene og det dårligste frøet.
Brudd oppgis som summen over frøene, så ett brudd i ett frø synes.

Evalueringen deler to ting med motoren: regelsettets oppsett (rollevekter,
bemanningsbehov og hvilke statuser som godtar vakt) og helligdagskalenderen.
En feil i selve oppsettet eller helligdagene oppdages derfor ikke her; de
har egne tester.

## 5. Det motoren sammenlignes med

- **`enkel`**: en enkel og gjennomsiktig metode. Den går dag for dag og gir
  hver plass til den ledige som ligger lengst etter sin forventede andel de
  siste 365 dagene, med et fratrekk for vakt dagen før eller etter. Ingen
  grense for hvor mye som tas igjen i én plan, og ingen hensyn til ukedager
  eller stilling samme dag.
- **Eksakt fasit** (`eksakt`): små, tilfeldige problemer (fire medarbeidere,
  åtte dager med én vakt eller fire dager med to) løses ved å prøve alle
  muligheter. Viser om motorens søk finner den beste løsningen etter sine
  egne mål.
- **Grundigere søk** (`sokegap`): planperioder i full størrelse fra en
  simulering løses også med et langt tyngre, tilfeldig styrt søk
  (200 000 steg). Viser hvor mye som er å hente på en tyngre
  optimaliseringsmetode.
- **Rekkefølge** (`rekkefolge`): den samme simuleringen med medarbeiderne
  stokket i lista.
- **Følsomhet** (`folsomhet`): én medarbeider blir opptatt én dag hen ikke
  hadde vakt. Hvor mye av planen endres?

## 6. Problemet, formalisert

Slik motoren og evalueringen forstår reglene i `docs/personal.md` §6.

**Absolutte krav.** En vakt kan bare gis til en som er aktiv, kvalifisert,
har vaktandel over 0 % og er uten status den dagen (eller bare har statuser
som godtar vakten, §6.3 og §6.5). Høyst én vakt per medarbeider per dag.
Dager før i dag, låste vakter og publiserte vakter uten tillatelse endres
aldri. Dekningen går foran alle preferanser: en plass står bare udekket når
ingen kan ta den.

**Preferanser**, veid mot hverandre i én sum (standardvektene i parentes):
historisk utjevning over 365 dager (20), avstand mellom vakter (8), ulik
stilling på de to vaktene samme dag (3), jevn belastning i vinduer på seks
uker (2), rettferdighet i perioden isolert (1), variasjon i ukedager (0,5) og
stabilitet (0,5 per utbyttet vakt). «Fyll hull» teller endringer foran alle
preferansene. Vakt 1 og Vakt 2 utjevnes hver for seg; i belastning teller
Vakt 1 1,5 og Vakt 2 1.

**Forventet belastning.** Hver dags plasser fordeles etter stillingsvekt ×
vaktandel × fritaksfaktor (§6.2). For tidligere dager teller bare vakter som
faktisk står i kalenderen.

**Utjevningen i én plan.** Målet for den som ligger etter, er høyst 50 % over
periodeandelen, men taket er aldri lavere enn en halv vakt (`MIN_CATCH_UP`,
#1087); den som ligger foran, kan gå ned til null. Det som tas igjen,
må tas fra noen som er med i perioden: har den med skjevheten sluttet eller er
borte hele perioden, blir skjevheten stående mellom de andre (#1074).

**Referent** fordeles for seg etter vaktene, med vekt 1 for alle
kvalifiserte uten vaktfritak; all annen oppføring samme dag blokkerer (§6.4).

**Prioriteringen er en veiing, ikke en streng rekkefølge.** Én vakt for mye
eller for lite i historikken koster 20, og to vakter på påfølgende
arbeidsdager koster 8–12 (også fredag og mandag, #1200). Motoren godtar derfor vakter to dager på rad for å rette en
skjevhet på én vakt. Det følger av vektene, ikke av en feil i søket (#1088).

## 7. Resultater 20. desember 2026

Kjørt på `main` (acb8e4c, etter rettingen i #1073): 18 scenarier, 10 frø og
tre år, omtrent 270 000 fordelte vakter per fordeler. Tallene er
gjennomsnittet over frøene. Avvik er i antall vakter over 365 dager.
Eksperimentene i 7.3 er kjørt på d94d67b (før #1073, som bare berører vakter
ved siden av møter). Tallene i 7.1–7.3 er fra før regelendringene i #1074,
#1087 og #1088; virkningen av dem står i 7.5. Tallene i 7.1–7.5 er fra før
B24 (21.12.2026), da Forskning, Undervisning og Ønske om fri ikke ga
vaktfritak; virkningen står i 7.6.

### 7.1 Motoren, scenario for scenario

| Scenario | Avvik snitt (Vakt 1 / Vakt 2) | 95 % innenfor | Største (dårligste frø) | Vakt dagen etter | Uker med to eller flere vakter | Samme stilling på begge vaktene | Brudd | Tid per forslag |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `like` | 0,59 / 0,66 | 1,5 / 1,7 | 2,3 / 2,6 (3,6) | 4,4 % | 38 % | 100 % | 0 | 0,16 s |
| `blandet` | 0,56 / 0,57 | 1,4 / 1,5 | 2,9 / 2,8 (4,1) | 1,5 % | 14 % | 10 % | 0 | 0,18 s |
| `pilot` | 0,53 / 0,55 | 1,4 / 1,4 | 2,3 / 2,5 (3,8) | 1,4 % | 14 % | 9 % | 0 | 0,28 s |
| `ujevn` | 0,52 / 0,54 | 1,4 / 1,5 | 2,4 / 2,7 (3,4) | 1,3 % | 13 % | 9 % | 0 | 0,20 s |
| `moter` | 0,53 / 0,59 | 1,4 / 1,5 | 2,1 / 2,5 (3,3) | 2,6 % | 19 % | 10 % | 0 | 0,22 s |
| `fravaer` | 1,08 / 0,89 | 3,0 / 3,0 | 13,0 / 6,7 (15,2) | 1,4 % | 14 % | 13 % | 0 | 0,18 s |
| `utskifting` | 0,51 / 0,55 | 1,4 / 1,4 | 2,4 / 2,4 (2,9) | 1,5 % | 14 % | 18 % | 0 | 0,27 s |
| `underbemannet` | 0,74 / 0,75 | 1,8 / 2,0 | 2,4 / 2,8 (3,6) | 13,9 % | 84 % | 22 % | 0 | 0,08 s |
| `overstyring` | 0,81 / 0,87 | 2,2 / 2,3 | 3,7 / 4,2 (5,1) | 5,6 % | 22 % | 19 % | 0 | 0,20 s |
| `systematisk` | 1,11 / 0,83 | 4,1 / 2,5 | 8,8 / 5,2 (10,6) | 3,2 % | 16 % | 14 % | 0 | 0,20 s |
| `periode1` | 3,71 / 4,70 | 7,3 / 9,6 | 9,4 / 11,6 (12,9) | 1,1 % | 12 % | 10 % | 0,1 | 0,06 s |
| `periode2` | 0,50 / 0,50 | 1,4 / 1,3 | 2,2 / 2,2 (3,1) | 1,4 % | 15 % | 12 % | 0 | 0,08 s |
| `periode8` | 0,71 / 0,77 | 1,9 / 2,0 | 2,7 / 3,1 (3,6) | 1,6 % | 13 % | 9 % | 0 | 0,40 s |
| `periode13` | 0,72 / 0,82 | 1,8 / 2,1 | 3,0 / 3,8 (5,3) | 1,8 % | 13 % | 9 % | 0 | 0,81 s |
| `periode26` | 0,95 / 1,00 | 2,4 / 2,6 | 3,6 / 4,0 (5,2) | 1,9 % | 12 % | 9 % | 0 | 1,94 s |
| `kjent` | 0,47 / 0,51 | 1,3 / 1,3 | 1,9 / 2,1 (2,9) | 1,1 % | 12 % | 11 % | 0 | 0,21 s |
| `liten` | 0,77 / 0,84 | 1,9 / 2,2 | 2,7 / 3,5 (4,5) | 24,5 % | 94 % | 13 % | 0 | 0,10 s |
| `stor` | 0,47 / 0,48 | 1,3 / 1,3 | 1,8 / 2,0 (2,4) | 0,3 % | 3 % | 8 % | 0 | 0,24 s |

Ingen vakt sto udekket når den kunne vært dekket, i noe scenario. «Fyll hull»
endret i snitt 0,9–1,0 vakter per vakt som måtte dekkes på nytt, og foreslo
ingen endringer rett etter et godtatt forslag. Det ene bruddet (`periode1`,
frø 7) er forklart i 7.4.

Referent (avvik over 365 dager, av omtrent fem per medarbeider per år):

| Scenario | Avvik snitt | 95 % innenfor | Største (dårligste frø) | Udekket | Udekket, men kunne vært dekket (antall på tre år) |
| --- | --- | --- | --- | --- | --- |
| `pilot` | 0,39 | 1,1 | 1,8 (2,4) | 0,2 % | 0,0 |
| `moter` | 0,38 | 1,0 | 1,6 (1,9) | 1,9 % | 0,7 (høyst 2) |
| `utskifting` | 0,41 | 1,1 | 1,6 (2,0) | 0,3 % | 0,0 |
| `liten` | 0,82 | 2,0 | 2,8 (3,2) | 17,0 % | 0,7 (høyst 2) |
| `stor` | 0,48 | 1,0 | 1,5 (1,7) | 0,0 % | 0,0 |

### 7.2 Hva tallene viser

- **Fordelingen er rettferdig over tid i vanlige oppsett.** Med planer på
  to til fire uker avviker en medarbeider i snitt omtrent en halv vakt fra
  forventet antall over et år, 95 % ligger innenfor halvannen, og det største
  avviket er rundt tre. Avvikene vokser ikke over tid, og ingen medarbeider
  eller plass i lista favoriseres: gjennomsnittet per medarbeider over tre år
  ligger innenfor 0,7 vakter fra null (av 50–100 vakter).
- **Den enkle metoden er omtrent like rettferdig**, og gir færre vakter to
  dager på rad (0,8 % mot 1,5 %). Motoren er klart bedre på det den enkle
  ikke ser: ulik stilling på de to vaktene (samme stilling 10 % av dagene mot
  37 %), jevne ukedager (0,07 mot 0,13) og dekning (den enkle lot en vakt stå
  udekket uten grunn 0,2 ganger per tre år).
- **Lange planperioder gir litt større avvik** (0,7–0,8 ved 8 og 13 uker,
  1,0 ved 26 uker), fordi fravær som blir kjent etter planen, må dekkes av
  andre. Uten sene endringer (`kjent`) er avviket 0,5.
- **Planer på én uke forskyver fordelingen** bort fra rollevektene (avvik
  3,7 og 4,7 i snitt). Se #1087.
- **Langt fravær uten vaktfritak tas bare delvis igjen** (`fravaer`: største
  avvik 13 vakter). Det følger av taket på 50 % per plan og tidshorisonten
  på 365 dager, og er en vedtatt skjerming, ikke en feil (§6.1).
- **Manuelle overstyringer rettes opp så langt taket tillater.** Gis hver
  åttende vakt til en annen, øker avviket til 0,8–0,9. Gis halvparten av én
  medarbeiders vakter bort hver gang (`systematisk`), blir den medarbeideren
  liggende 14 Vakt 1 etter over tre år.
- **Tidsbruken er lav**: 0,1–0,3 sekunder per forslag for fire uker, to
  sekunder for et halvt år (høyst 3,3 sekunder).

### 7.3 Søket målt mot fasit og mot tyngre metoder

- **Eksakt fasit** (`eksakt --antall 400`): dekningen var lik det beste
  mulige i alle 800 små problemer. Motoren fant den beste løsningen etter
  sine egne mål i 311 av 400 (én vakt per dag) og 247 av 400 (to vakter per
  dag). I de andre var kostnaden i snitt 4 % høyere enn den beste.
- **Tyngre søk** (`sokegap`): et tilfeldig styrt søk med 200 000 steg fant
  planer med 3,2 % lavere kostnad i `blandet` (høyst 9 %) og 2,3 % i `pilot`.
  Det tilsvarer 0,2 kostnadsenheter per vakt, mot 20 for én vakts skjevhet.
  En tyngre optimaliseringsmetode vil ikke gi merkbart bedre planer.
- **Rekkefølge** (`rekkefolge`): stokkes medarbeiderlista, blir planene
  andre (omtrent en femdel av vaktene havner hos samme medarbeider), men
  ingen får mer enn to vakter mer eller mindre over tre år, og plassen i
  lista gir ingen fordel.
- **Følsomhet** (`folsomhet`): blir én medarbeider opptatt én dag hen ikke
  hadde vakt, endrer «Fordel på nytt» 21 % av vaktene i perioden, mens
  «Fyll hull» ikke endrer noe. «Fordel på nytt» er derfor ikke egnet etter
  at en plan er kunngjort; «Fyll hull» er det.

### 7.4 Funn

| Sak | Funn | Status 20.12.2026 |
| --- | --- | --- |
| #1073 | En vakt ved siden av et møte med svaret «Ja» ble byttet ut ved hvert nytt forslag (fagmiljøer med flere statuser samme dag). | Rettet (PR #1075). Tallene over er etter rettingen. |
| #1074 | Skjevheten hos en som har sluttet eller er borte hele perioden, stanset utjevningen mellom de andre. | Rettet: Peder valgte 20.12.2026 at de som er med, bærer den, etter forventningen de hadde mens personen var med (§7.5). |
| #1087 | Planer på én uke forskyver fordelingen bort fra rollevektene, fordi taket på 50 % blir under en halv vakt. | Rettet: Peder vedtok 20.12.2026 et minste tak på en halv vakt (§7.5). |
| #1088 | Vakt to dager på rad forekommer oftere enn nødvendig. | Rettet: Peder vedtok 20.12.2026 standardvekten 12 for avstand, før 6 (§7.5). Satt til 8 med #1200. |
| #1200 | Vakt fredag og ny vakt mandag regnes ikke som to vakter på rad. | Endret: Peder vedtok 20.12.2026 at de skal det; neste arbeidsdag er dagen etter, og avstandsvekten er 8 (§7.5). |
| #1094 | Uten flere statuser samme dag: en vakt som erstattet et møte med svaret «Bare vakt 2», kan senere byttes til Vakt 1 av «Fyll hull», fordi svaret ikke lenger står i kalenderen. Én gang på 30 simulerte år med ukesplaner. | Godtatt som kjent begrensning (Peder 20.12.2026) og beskrevet i `docs/personal.md` §6.3. Piloten er ikke berørt. |

Observasjoner som følger av reglene og ikke er meldt som feil:

- Referent står en sjelden gang udekket selv om en full omrokering av
  vaktene kunne dekket den: 0,7 ganger på tre år i oppsett med svært mange
  møter eller bare fire medarbeidere. I pilotoppsettet skjedde det ikke i
  de ti første frøene, men kontrollen av #1088 fant det over 20 nye frø
  (60 simulerte år) 3 ganger med avstandsvekten 6 og 5 ganger med 12,
  altså omtrent én gang hvert tolvte år. Fordelingen
  bytter høyst én vakt for å dekke Referent (§6.4), og plassen kan dekkes
  for hånd.
- Ved underbemanning fordeles de udekkede plassene likt på Vakt 1 og Vakt 2.

Når en regel i fordelingen endres, kjøres de berørte scenariene før og etter
(`sammenlign`), og resultatet føres inn i §7.5 i samme PR.

### 7.5 Før og etter regelendringene

Ti frø og tre år per scenario, motoren før og etter hver endring. Tallene
er gjennomsnitt over frøene; brudd og unødig udekket er summen over frøene.
Forskjeller i gjennomsnittlig avvik under omtrent 0,03 vakter kan ikke
skilles fra variasjonen mellom frø (standardfeilen i forskjellen frø for frø
er 0,01–0,03). I `periode1` før #1087 er variasjonen ti ganger større
(standardfeil omtrent 0,3), fordi avvikene der er store.

**Utjevning mellom dem som er med i perioden (#1074, 20.12.2026).** Før er
`main` etter #1073.

| Scenario | Avvik snitt, Vakt 1 | Avvik snitt, Vakt 2 | Avvik snitt, Referent | 95 % innenfor, Vakt 1 / Vakt 2 | Vakt dagen etter | Uker med to eller flere vakter | Brudd | Unødig udekket vakt / oppgave |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `blandet` | 0,56 → 0,54 | 0,57 → 0,55 |  | 1,4 / 1,5 → 1,4 / 1,4 | 1,5 → 1,5 % | 14,1 → 13,9 % | 0 → 0 | 0 / 0 → 0 / 0 |
| `pilot` | 0,53 → 0,55 | 0,55 → 0,55 | 0,39 → 0,40 | 1,4 / 1,4 → 1,4 / 1,5 | 1,4 → 1,4 % | 13,8 → 14,0 % | 0 → 0 | 0 / 0 → 0 / 1 |
| `utskifting` | 0,51 → 0,53 | 0,55 → 0,57 | 0,41 → 0,42 | 1,4 / 1,4 → 1,4 / 1,5 | 1,5 → 1,5 % | 13,5 → 14,0 % | 0 → 0 | 0 / 0 → 0 / 0 |
| `fravaer` | 1,08 → 1,07 | 0,89 → 0,91 |  | 3,0 / 3,0 → 2,8 / 2,9 | 1,4 → 1,4 % | 13,7 → 14,0 % | 0 → 0 | 0 / 0 → 0 / 0 |
| `moter` | 0,53 → 0,53 | 0,59 → 0,58 | 0,38 → 0,40 | 1,4 / 1,5 → 1,4 / 1,5 | 2,6 → 2,9 % | 19,2 → 20,0 % | 0 → 0 | 0 / 7 → 0 / 4 |
| `stor` | 0,47 → 0,45 | 0,48 → 0,49 | 0,48 → 0,49 | 1,3 / 1,3 → 1,2 / 1,3 | 0,3 → 0,2 % | 3,2 → 3,1 % | 0 → 0 | 0 / 0 → 0 / 0 |
| `like` | 0,59 → 0,59 | 0,66 → 0,64 |  | 1,5 / 1,7 → 1,5 / 1,6 | 4,4 → 4,5 % | 38,0 → 38,2 % | 0 → 0 | 0 / 0 → 0 / 0 |
| `underbemannet` | 0,74 → 0,74 | 0,75 → 0,73 |  | 1,8 / 2,0 → 2,0 / 1,9 | 13,9 → 14,2 % | 84,1 → 83,9 % | 0 → 0 | 0 / 0 → 0 / 0 |
| `systematisk` | 1,11 → 1,13 | 0,83 → 0,83 |  | 4,1 / 2,5 → 4,1 / 2,6 | 3,2 → 3,4 % | 15,6 → 15,6 % | 0 → 0 | 0 / 0 → 0 / 0 |
| `periode1` | 3,71 → 3,97 | 4,70 → 5,13 |  | 7,3 / 9,6 → 7,6 / 9,4 | 1,1 → 1,1 % | 12,4 → 12,0 % | 1 → 1 | 0 / 0 → 0 / 0 |
| `periode2` | 0,50 → 0,49 | 0,50 → 0,49 |  | 1,4 / 1,3 → 1,3 / 1,3 | 1,4 → 1,5 % | 15,1 → 15,4 % | 0 → 0 | 0 / 0 → 0 / 0 |

- Rettferdighetsmålene endres ikke målbart: forskjellene ligger innenfor
  variasjonen mellom frø. Nytten er den som fasitene i testene viser (X 9,
  Y 5, Z 5 og L 1 der L har sluttet): et enkelttilfelle som gjennomsnittene
  over tre år ikke fanger.
- Regelen koster litt tetthet der den virker. I `utskifting` fant den
  uavhengige kontrollen over 30 frø (21–50) at uker med to eller flere
  vakter går fra 12,9 til 13,2 % (0,30 ± 0,11 prosentpoeng) og vakt neste
  arbeidsdag fra 3,5 til 3,7 % (0,25 ± 0,10). Det er omtrent én ekstra slik
  uke per medarbeider på seks år, og følger prioriteringen i §6.1:
  utjevning går foran avstand.
- I `utskifting` var det største avviket for Vakt 2 høyere i alle de ti
  første frøene (i snitt 0,45 vakter). Med ti nye frø (11–20) var
  forskjellen 0,05 ± 0,14, og kontrollen fant −0,03 ± 0,08 over 30 frø.
  Utslaget var tilfeldig.
- Regelen gjelder også den som er borte med vaktfritak hele perioden, og
  alle som har vaktfritak den ene dagen når «Fyll hull» dekker én vakt. Et
  forsøk der regelen ikke gjaldt perioder kortere enn en uke, ga ingen
  forskjell i `utskifting` (20 frø).
- Forskjellen i `periode1` (3,71 → 3,97 og 4,70 → 5,13) er tilfeldig
  variasjon: over 30 frø fant kontrollen −0,03 ± 0,19 og 0,02 ± 0,22. Det
  som begrenser der, er taket på utjevningen (#1087, under). Bruddet i
  `periode1` er #1094 og er det samme før og etter.

**Taket for utjevningen er aldri lavere enn en halv vakt (#1087,
20.12.2026).** Før er med #1074.

| Scenario | Avvik snitt, Vakt 1 | Avvik snitt, Vakt 2 | Avvik snitt, Referent | 95 % innenfor, Vakt 1 / Vakt 2 | Vakt dagen etter | Uker med to eller flere vakter | Brudd | Unødig udekket vakt / oppgave |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `periode1` | 3,97 → 0,39 | 5,13 → 0,40 |  | 7,6 / 9,4 → 1,0 / 1,1 | 1,1 → 2,1 % | 12,0 → 20,4 % | 1 → 1 | 0 / 0 → 0 / 0 |
| `periode2` | 0,49 → 0,48 | 0,49 → 0,48 |  | 1,3 / 1,3 → 1,3 / 1,3 | 1,5 → 1,7 % | 15,4 → 16,3 % | 0 → 0 | 0 / 0 → 0 / 0 |
| `blandet` | 0,54 → 0,54 | 0,55 → 0,53 |  | 1,4 / 1,4 → 1,4 / 1,4 | 1,5 → 1,5 % | 13,9 → 14,4 % | 0 → 0 | 0 / 0 → 0 / 0 |
| `pilot` | 0,55 → 0,52 | 0,55 → 0,55 | 0,40 → 0,37 | 1,4 / 1,5 → 1,3 / 1,5 | 1,4 → 1,6 % | 14,0 → 14,2 % | 0 → 0 | 0 / 1 → 0 / 0 |
| `utskifting` | 0,53 → 0,54 | 0,57 → 0,56 | 0,42 → 0,38 | 1,4 / 1,5 → 1,4 / 1,5 | 1,5 → 1,8 % | 14,0 → 13,7 % | 0 → 0 | 0 / 0 → 0 / 0 |
| `fravaer` | 1,07 → 1,02 | 0,91 → 0,87 |  | 2,8 / 2,9 → 2,7 / 2,8 | 1,4 → 1,8 % | 14,0 → 14,4 % | 0 → 0 | 0 / 0 → 0 / 0 |
| `moter` | 0,53 → 0,55 | 0,58 → 0,57 | 0,40 → 0,38 | 1,4 / 1,5 → 1,4 / 1,5 | 2,9 → 2,9 % | 20,0 → 19,2 % | 0 → 0 | 0 / 4 → 0 / 1 |
| `stor` | 0,45 → 0,47 | 0,49 → 0,48 | 0,49 → 0,43 | 1,2 / 1,3 → 1,2 / 1,3 | 0,2 → 0,3 % | 3,1 → 3,4 % | 0 → 0 | 0 / 0 → 0 / 0 |
| `like` | 0,59 → 0,60 | 0,64 → 0,65 |  | 1,5 / 1,6 → 1,5 / 1,7 | 4,5 → 4,6 % | 38,2 → 38,2 % | 0 → 0 | 0 / 0 → 0 / 0 |
| `underbemannet` | 0,74 → 0,71 | 0,73 → 0,74 |  | 2,0 / 1,9 → 1,9 / 1,9 | 14,2 → 14,4 % | 83,9 → 83,8 % | 0 → 0 | 0 / 0 → 0 / 0 |
| `systematisk` | 1,13 → 1,21 | 0,83 → 0,76 |  | 4,1 / 2,6 → 4,8 / 2,1 | 3,4 → 3,5 % | 15,6 → 15,6 % | 0 → 0 | 0 / 0 → 0 / 0 |

- Med ukesplaner (`periode1`) går avviket fra omtrent fire og fem vakter
  til 0,4, bedre i alle ti frø. Fordelingen følger igjen rollevektene: over
  tre år lå medarbeiderne før i snitt opptil 17 Vakt 1 og 24 Vakt 2 fra sin
  andel (LIS for mange Vakt 1 og for få Vakt 2, overleger omvendt), nå
  høyst 0,4.
- Prisen er som varslet i saken: med ukesplaner får flere to vakter i samme
  uke (12 → 20 % av ukene) og vakt dagen etter (1,1 → 2,1 %), fordi den som
  ligger etter, nå faktisk tar igjen. Vakt 1 og Vakt 2 har også oftere
  samme stilling samme dag (10,2 → 17,5 %, i ti av ti frø).
- Referent blir jevnere i alle oppsettene, fordi en andel på under én
  oppgave per plan før ga et tak nær null. I `pilot` fant den uavhengige
  kontrollen −0,020 ± 0,006 over 20 frø (bedre i 16 av dem).
- Med planer på to uker eller mer er rettferdigheten uendret innenfor
  variasjonen mellom frø. Tettheten øker litt også der: uker med to eller
  flere vakter går i `periode2` fra 15,4 til 16,3 % (kontrollen: 0,88 ± 0,31
  prosentpoeng over frøene 11–20) og i `stor` fra 3,1 til 3,4 % (0,57 ±
  0,19).
- `systematisk` flytter seg mellom vaktene i de ti første frøene (Vakt 1
  opp, Vakt 2 ned). Over 20 nye frø fant kontrollen 0,009 ± 0,043 for Vakt 1
  og −0,085 ± 0,031 for Vakt 2: utslaget i Vakt 1 var tilfeldig, og Vakt 2
  blir litt jevnere.

**Standardvekten for avstand mellom vakter er 12 (#1088, 20.12.2026).** Før
er med #1074 og #1087, og vekten 6.

| Scenario | Avvik snitt, Vakt 1 | Avvik snitt, Vakt 2 | Avvik snitt, Referent | 95 % innenfor, Vakt 1 / Vakt 2 | Vakt dagen etter | Vakt neste arbeidsdag | Uker med to eller flere vakter | Brudd | Unødig udekket vakt / oppgave |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `blandet` | 0,54 → 0,53 | 0,53 → 0,56 |  | 1,4 / 1,4 → 1,4 / 1,5 | 1,5 → 1,2 % | 3,9 → 3,0 % | 14,4 → 13,2 % | 0 → 0 | 0 / 0 → 0 / 0 |
| `pilot` | 0,52 → 0,52 | 0,55 → 0,54 | 0,37 → 0,37 | 1,3 / 1,5 → 1,4 / 1,4 | 1,6 → 1,0 % | 4,0 → 2,7 % | 14,2 → 13,1 % | 0 → 0 | 0 / 0 → 0 / 0 |
| `like` | 0,60 → 0,61 | 0,65 → 0,64 |  | 1,5 / 1,7 → 1,6 / 1,5 | 4,6 → 4,1 % | 8,8 → 7,5 % | 38,2 → 37,0 % | 0 → 0 | 0 / 0 → 0 / 0 |
| `underbemannet` | 0,71 → 0,69 | 0,74 → 0,73 |  | 1,9 / 1,9 → 1,8 / 1,9 | 14,4 → 13,0 % | 22,7 → 21,5 % | 83,8 → 84,5 % | 0 → 0 | 0 / 0 → 0 / 0 |
| `moter` | 0,55 → 0,52 | 0,57 → 0,54 | 0,38 → 0,37 | 1,4 / 1,5 → 1,3 / 1,4 | 2,9 → 2,3 % | 5,7 → 4,6 % | 19,2 → 18,5 % | 0 → 0 | 0 / 1 → 0 / 1 |

- Vakt dagen etter forrige vakt blir sjeldnere i alle oppsettene (i
  `pilot` fra 1,6 til 1,0 % av vaktene), og vakt neste arbeidsdag, der
  fredag til mandag regnes med, fra 4,0 til 2,7 %.
- Rettferdigheten er uendret innenfor variasjonen mellom frø. Størst
  utslag har Vakt 2 i `blandet` (0,03 ± 0,01 høyere).
- Prisen er at de to vaktene samme dag litt oftere har samme stilling: i
  `pilot` fra 9,8 til 10,4 % av dagene (0,56 ± 0,20 prosentpoeng), i
  `blandet` fra 9,9 til 10,5 %. Kontrollen fant 0,3–0,5 prosentpoeng i fem
  oppsett over 20 nye frø, og 1,9 med bare fire medarbeidere. Avstanden
  veier nå 12 mot 3 for ulik stilling.
- Unødig udekket Referent er like sjelden som før innenfor variasjonen
  (kontrollen, summert over 20 frø: `pilot` 3 → 5, `liten` 13 → 19). Det
  samme gjelder udekkede vaktplasser med bare fire medarbeidere (0,6 ± 0,4
  flere per tre år av omtrent 46; ingen av dem kunne vært dekket).
- Avstanden ble her fortsatt regnet i kalenderdager, så fredag og mandag
  kostet en niendedel av to dager på rad. Det ble endret samme dag, med
  vekten 8 (#1200, under).
- Vekten kan ikke settes mye høyere uten å gå foran rettferdigheten: fra
  omtrent 16 gir fasiten i §6.2 (12 og 8 vakter blir 3 og 7 for to
  medarbeidere) et annet svar. Etter #1200 er grensen lavere (under).

**Fredag og mandag er to vakter på rad, og avstandsvekten er 8 (#1200,
20.12.2026).** Peder vedtok at vakt fredag og ny vakt mandag skal regnes som
to vakter på rad. Neste arbeidsdag i fagmiljøets arbeidskalender regnes nå
alltid som dagen etter, også over helligdager; lengre avstander telles i
kalenderdager som før. Før er `main` etter #1088 (vekt 12, kalenderdager).
20 frø (11–30) og tre år per scenario, sammenlignet frø for frø; i tabellen
gjennomsnitt over frøene, brudd og unødig udekket summert.

| Scenario | Avvik snitt, Vakt 1 | Avvik snitt, Vakt 2 | Avvik snitt, Referent | 95 % innenfor, Vakt 1 / Vakt 2 | Vakt dagen etter | Vakt neste arbeidsdag | Uker med to eller flere vakter | Samme stilling samme dag | Brudd | Unødig udekket vakt / oppgave |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `blandet` | 0,51 → 0,55 | 0,55 → 0,56 |  | 1,3 / 1,5 → 1,4 / 1,5 | 1,0 → 1,3 % | 2,8 → 1,5 % | 12,9 → 13,7 % | 10,7 → 11,2 % | 0 → 0 | 0 / 0 → 0 / 0 |
| `pilot` | 0,54 → 0,54 | 0,54 → 0,56 | 0,36 → 0,35 | 1,4 / 1,4 → 1,4 / 1,5 | 1,0 → 1,2 % | 2,6 → 1,4 % | 12,5 → 13,8 % | 10,8 → 10,4 % | 0 → 0 | 0 / 5 → 0 / 3 |
| `like` | 0,59 → 0,57 | 0,62 → 0,65 |  | 1,5 / 1,6 → 1,5 / 1,6 | 4,2 → 4,5 % | 7,8 → 5,2 % | 37,0 → 37,5 % | 100,0 → 100,0 % | 0 → 0 | 0 / 0 → 0 / 0 |
| `underbemannet` | 0,71 → 0,67 | 0,77 → 0,73 |  | 1,8 / 2,0 → 1,7 / 2,0 | 12,6 → 14,8 % | 20,6 → 17,5 % | 84,9 → 83,7 % | 23,6 → 23,2 % | 0 → 0 | 0 / 0 → 0 / 0 |
| `moter` | 0,56 → 0,54 | 0,56 → 0,59 | 0,38 → 0,36 | 1,4 / 1,5 → 1,4 / 1,5 | 1,9 → 2,4 % | 4,1 → 2,7 % | 17,9 → 19,2 % | 11,9 → 11,4 % | 0 → 0 | 0 / 5 → 0 / 3 |
| `liten` | 0,76 → 0,76 | 0,81 → 0,82 | 0,75 → 0,78 | 2,0 / 2,2 → 2,0 / 2,2 | 22,5 → 26,0 % | 32,8 → 31,0 % | 94,0 → 93,4 % | 15,4 → 13,9 % | 0 → 0 | 0 / 19 → 0 / 18 |

- Vakt neste arbeidsdag, der fredag og mandag regnes med, blir omtrent
  halvert i de vanlige oppsettene: i `pilot` fra 2,6 til 1,4 % av vaktene
  (−1,19 ± 0,08 prosentpoeng, lavere i alle 20 frø), i `blandet` fra 2,8
  til 1,5 %. Vakt fredag og mandag blir sjelden: forskjellen mellom de to
  kolonnene for tetthet går i `pilot` fra 1,6 til 0,2 %.
- Prisen er at vakt dagen etter (mandag og tirsdag osv.) blir litt
  vanligere (`pilot` 1,0 → 1,2 %, +0,23 ± 0,06), og at flere får to vakter
  i samme uke (`pilot` 12,5 → 13,8 %). Vaktene som før lå fredag og mandag,
  flyttes til andre dager i uka.
- Rettferdigheten er uendret innenfor variasjonen mellom frø, bortsett fra
  Vakt 1 i `blandet`, som er litt dårligere (0,51 → 0,55, +0,040 ± 0,010).
  Med underbemanning blir den litt bedre.
- Ingen brudd og ingen unødig udekket vakt. Unødig udekket Referent er like
  sjelden som før (summert over 20 frø: `pilot` 5 → 3, `liten` 19 → 18).
- **Hvorfor 8 og ikke 12.** Med fredag og mandag som dager på rad krever 7
  vakter på 10 arbeidsdager minst tre par på neste arbeidsdag, mot to fulle
  og ett billig før. Med vekt 12 ga fasiten i §6.2 (12 og 8 tidligere gir 3
  og 7 nye) 4 og 6 på 26 av 30 prøvde datoer når den som skulle ta igjen,
  hadde de siste vaktene (databasefasiten i `fordelingsfasit.test.ts`); med
  vekt 9 på 3 av 30, med 8 på ingen. Vekt 12 ga i simuleringene litt
  færre vakter tett enn 8 (`pilot`: vakt neste arbeidsdag 1,2 mot 1,4 %,
  dagen etter 1,1 mot 1,2 %, uker med to eller flere vakter 13,0 mot
  13,8 %) og like god rettferdighet; gevinsten er liten, og fasiten går
  foran.
- Tidsbruken per forslag er uendret.

### 7.6 Vaktfritak for forskning, undervisning og ønske om fri (B24)

Peder vedtok 21.12.2026 at Forskning, Undervisning (med vaktvalget bare
svaret «Nei») og Ønske om fri gir vaktfritak (`docs/personal.md` §6.2, B24,
#1240). Evalueringen (`ALLTID_FRITAK` i `fasit.ts`) og den enkle fordeleren
følger samme tabell. Kjørt `blandet,pilot,moter,ujevn,fravaer`, 10 frø, begge
fordelerne, på `main` (44fb267) mot grenen; `ujevn` og `fravaer` bruker på
grenen hjemmekontor og avspasering der de før brukte forskning, så de to er
ikke helt de samme forløpene.

- Rettferdigheten er uendret innenfor variasjonen mellom frø: avvik snitt og
  p95 flytter seg høyst ±0,11 for motoren i `blandet`, `pilot`, `moter` og
  `ujevn` (for eksempel `blandet` Vakt 2 p95 1,43 → 1,46, `pilot` Vakt 1
  1,39 → 1,35). `fravaer` er litt høyere (Vakt 1 snitt 1,01 → 1,11, p95
  2,77 → 3,01), der variasjonen mellom frø er størst (7.1).
- Ingen brudd, ingen ustabilitet, og ingen unødig udekket vakt for motoren.
  Tidsbruken per forslag er uendret.
- Uten B24 i evalueringen ga den samme grenen avvik p95 opp mot 5,8
  (`blandet` Vakt 2): målestokken, ikke motoren, var feil. Derfor må
  evalueringen endres sammen med regelen.

## 8. Vurdert og forkastet, begrensninger og kontrollmetode

### 8.1 Vurdert og forkastet (desember 2026)

- **Eksakt optimering (heltallsoptimering eller en løser):** i små problemer
  traff søket det beste i 70 % av tilfellene og lå ellers i snitt 4 % over;
  i full størrelse fant et langt tyngre søk bare 2–3 % bedre planer (§7.3).
  Svakhetene satt i reglene, og en løser er en
  ny, tung avhengighet som gjør resultatet vanskeligere å forklare.
- **Den enkle metoden (§5) i stedet for motoren:** litt jevnere telling,
  men klart oftere samme stilling på begge vaktene, skjevere ukedager,
  ingen grense for hvor tett den som ligger etter får vakter, og ingen
  «Fyll hull» med færrest endringer.
- **Tyngre søk:** gevinsten er under en femdel av én vakt per plan.
- **Tidshorisonten regnet fra periodens start:** lange perioder er bare
  litt svakere, fordi fravær blir kjent etter at planen er lagt.
- **#1074 rettet uten Peders valg:** første forsøk flyttet skjevheten over
  på nyansatte og ble trukket i kontrollen. En endring i `catchUpGoals` som
  flytter skjevhet fra én gruppe til en annen er en ny regel og legges fram
  for Peder (han valgte c, `docs/personal.md` §6.1).
- **Slå av kontrollen «annen status samme dag» for vakter:** ville latt en
  vakt stå ved siden av et møte med svaret «Nei».
- **Avstandsvekt 12:** se §7.5.

### 8.2 Begrensninger

- Verdenen er en modell. Ferie, møter og fravær er valgt for å ligne et
  fagmiljø, ikke målt i et.
- Evalueringen (`fasit.ts`) har egen kode for forventet antall og
  kostnad, men bruker de samme regelsettene og den samme helligdagskalenderen
  som motoren. En feil i selve regelsettet fanges derfor ikke.
- Variasjonen mellom frø er stor for noen mål: i `periode1` er
  standardfeilen for avviket omtrent 0,3 med ti frø, så 3,71 → 3,97 i en PR
  var tilfeldig. Vurder alltid en endring mot standardfeilen av
  differansen (§8.3).
- Seks helt like medarbeidere i egne småforløp gir eksakte kostnadslikheter
  og svingninger som ikke finnes i scenariene; trekk ikke slutninger av dem.
- Referent kan en sjelden gang stå unødig udekket (§7.4); fordelingen bytter
  høyst én vakt for å dekke den.

### 8.3 Slik kontrolleres en PR som endrer fordelingen

1. Lag to arbeidskopier, én på basen og én på PR-ens siste commit
   (`git worktree add`), og lenk `node_modules` inn i begge.
2. Kjør de berørte scenariene med nye frø i begge, for eksempel
   `npm run personal:simulering -- --scenario pilot --fro 20 --forste 11 --ut f.json`
   (frøene 11–30, så kontrollen ikke bruker frøene PR-en ble justert på).
   Et frø tar 13–19 sekunder; fire til seks prosesser i parallell går fint.
3. Sammenlign frø for frø: snitt og standardfeil av differansen per mål.
   `sammenlign` viser bare snittene og skiller ikke støy fra virkning.
4. Kjør PR-ens nye tester mot basens motor; de skal feile der, ellers prøver
   de ikke det PR-en endrer.
5. Regn minst ett lite eksempel for hånd og kjør det gjennom `evaluer`, og
   sjekk at forventet antall stemmer med vaktbelastningen i appen.
6. Husk at `catchUpGoals` også brukes av Referent (`kind: 'task'`), så en
   endring der gjelder `docs/personal.md` §6.4 også, og at `entryProblems`
   vurderer registreringen alene: `occupied` i `buildProblem` må følge
   `freeForNew` når flere statuser står samme dag (#1073).

