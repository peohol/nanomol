# Venteindikatoren

Nanomols ene signal om at noe pågår (Issue #809). Den er bygget som logoen:
en kvadratisk, turkis flate med avrundede hjørner, litt gjennomsiktig over et
lett slør som toppmenyen, hvite akser uten tall og merker, og en oransje
konsentrasjonskurve som glir mot venstre. En hvit prikk på kurvens høyre ende
er nåtiden.

Koden står i `src/components/venting/`, stilen i `src/styles/venting.css` og
fargene i `tokens.css` (`--vent-flate`, `--vent-strek`, `--vent-kurve`, med
egen flate i mørkt tema). Strekene er tynne som i et ekte plot, med bredder
per størrelse i `STREKER` (`Venteindikator.tsx`): kurven litt tykkere enn
aksene, og prikken akkurat stor nok til å dekke kurvens ende. Testene står i `src/__tests__/venteindikator.test.tsx`.

## Tre situasjoner

| Situasjon | Hva brukeren ser | Bruk |
| --- | --- | --- |
| **Bakgrunnsarbeid**: brukeren kan fortsette uforstyrret | Ingenting | Ingen indikator. Det som hentes i bakgrunnen (søkeindeksen, varsler, jevnlige sjekker), vises ikke. |
| **Lokal innlasting**: bare en avgrenset del av siden venter | En liten indikator med en kort forklaring under, der innholdet kommer | `<Ventefelt tekst="Henter preparatene …" />`. Inne i en tekstlinje: `<Venteindikator storrelse="tekst" forsinket />` foran teksten. |
| **Henting på nytt**: det som står, er det forrige, mens en ny versjon hentes (en annen uke, en fagside i en annen modus) | Det forrige nedtonet med en gang, og indikatoren over det etter 300 ms | `<Ventedekke henter={…} tekst="Henter uka …">…</Ventedekke>` rundt innholdet. Forklaringen leses bare av skjermlesere. Finnes det ennå ikke noe forrige og delene viser sine egne `Ventefelt`, gir `indikator={false}` bare nedtoningen. |
| **Blokkerende operasjon**: brukeren må faktisk vente, og resten av appen skal ikke brukes imens | En sentrert indikator med forklaringen under, og resten av appen lett nedtonet | `await venterPa('Publiserer vaktplan …', arbeid)`, eller `useVentelag(lagrer, 'Lagrer endringer …')` når operasjonen alt har en tilstand. |

Velg den minste som er ærlig. Et skjema som lagres, viser normalt bare
«Lagrer …» på knappen; resten av appen er fortsatt brukbar. Sperr bare når
det som pågår ville blitt ødelagt eller misvisende av at brukeren gjør noe
annet, som en fagside som publiseres, en gjenoppretting fra historikken eller
appen som gjøres klar til en ny versjon (`Redigeringslinje`, `Historikkvindu`,
`Oppdateringsmelding`). Når appen starter og når en side hentes første gang
(`Port`, `Senere`), står den store eller den lokale varianten alene.

## Regler

- **300 ms før den vises** (`VENT_FORSINKELSE_MS`), så raske operasjoner ikke
  blinker. Sperringen i et ventelag virker likevel med det samme: laget åpnes
  usynlig i det øyeblikket operasjonen begynner og stanser trykk og taster.
- **Forklaringen** er kort og konkret, med verb og «…»: «Henter preparatene …»,
  «Publiserer fagsiden …», «Laster inn …». Ingen prosenter eller annen fiktiv
  framdrift.
- **Den forsvinner alltid.** `venterPa` slipper i `finally`, også ved feil
  og avbrudd, og gir feilen videre. `useVentelag` slipper når tilstanden blir
  usann og når komponenten forsvinner. `Ventefelt` står bare så lenge den som
  viser den, viser den. Feilmeldingen vises der innholdet skulle stått.
- **Flere samtidig**: ventelaget står til alle er ferdige og viser den
  nyeste forklaringen.
- **Tilgjengelighet**: figuren er pynt (`aria-hidden`); forklaringen står i et
  statusområde (`role="status"`, uten `aria-busy`, som ville holdt
  opplesningen tilbake) og leses opp når den kommer.
  Ventelaget er et modalt `<dialog>`: nettleseren gjør resten av appen
  utilgjengelig for mus, berøring, tastatur og skjermlesere, Escape lukker
  det ikke, og fokuset går tilbake dit det var. Med tvungne farger brukes
  systemets farger.
- **Bevegelse**: indikatoren stopper aldri mens noe pågår, så ingen tror at
  innlastingen har hengt seg opp (Peder 10.12.2026, #854). Med «Reduser
  bevegelse» (`data-bevegelse`, også når valget følger systemet) glir kurven
  med 40 % fart (ett intervall per 2 s), og ingenting tones inn. `statisk`
  gir en stillestående figur der den trengs, og på papir står den alltid
  stille.
- **Temaer og mobil**: fargene kommer fra tokens og har minst 3:1 mot flaten
  i begge temaene. Ventelaget fyller vinduet og forklaringen brytes på smale
  skjermer.

## Komponentene

- **`Venteindikator`** (`Venteindikator.tsx`): bare figuren. `storrelse` er
  `tekst` (i tekstens størrelse), `lokal` (3 rem, standard) eller `stor`
  (5,5 rem). `forsinket` lar den komme til syne etter 300 ms i CSS, til
  bruk ved en tekst som vises med det samme. `statisk` holder den i ro.
- **`Ventefelt`** (`Ventefelt.tsx`): plassen til noe som lastes, med figuren
  og forklaringen etter 300 ms. Plassen står klar fra starten, så ingenting
  hopper når indikatoren kommer. `storrelse="tekst"` legger den på linje.
- **`Ventedekke`** (`Ventedekke.tsx`): rundt innhold som hentes på nytt
  (#1018). Innholdet får `aria-busy` (sant eller usant), forklaringen står i
  et eget statusområde utenfor, og figuren står midt i den delen av
  innholdet brukeren ser, fri for toppmenyen og dokken, også når innholdet
  er høyere enn vinduet. Ingen egen nedtoning i CSS ved siden av.
  Nettleserkontrollen: `src/__tests__/qa/ventedekkenettleser.ts`.
- **`Ventelag`** (`Ventelag.tsx`): står én gang ytterst i appen (`main.tsx`).
  Brukes gjennom `venterPa`, `useVentelag` eller, i sjeldne tilfeller,
  `sperrAppen` (`ventelag.ts`), som gir tilbake `slipp` og `endreTekst`.

## Kurven

Kurven er konsentrasjonen i sentralkompartmentet i en tokompartmentmodell med
førsteordens absorpsjon og eliminasjon ved gjentatt ekstravaskulær dosering og
steady state (`kurve.ts`):

- ka = 2,2 h⁻¹, k10 = 0,25 h⁻¹, k12 = 0,45 h⁻¹, k21 = 0,35 h⁻¹, τ = 6 h.
- Etter én dose er C(t) = Σ Aᵢ·e^(−λᵢt) over λ ∈ {α, β, ka}, med
  Aᵢ = ka·(k21 − λᵢ) / Π(λⱼ − λᵢ). Ved steady state blir hvert ledd
  e^(−λt)/(1 − e^(−λτ)). Dose, biotilgjengelighet og volum forkortes bort:
  kurven normaliseres til toppunktet, med null på x-aksen.
- Testen løser den samme modellen numerisk dose for dose til steady state og
  sammenligner.

Alt beregnes én gang når modulen lastes, og bevegelsen er ren CSS, uten
tidtakere eller oppdateringer i React mens den står. Den er bare
`transform` på HTML-elementer, så nettleseren holder den i gang på egen
hånd også når siden er opptatt med å bygge innholdet som lastes; animert
`stroke-dasharray` eller bevegelse inne i en SVG stopper nettopp da:

- 2,5 doseringsintervaller er synlige mellom y-aksen og nåtiden, og ett
  intervall passerer på 0,8 s (`--vent-takt`), raskt nok til at bevegelsen
  synes straks figuren kommer fram.
- Stien går fra y-aksen til ett intervall forbi nåtiden og forskyves ett
  intervall per syklus. Fordi kurven er periodisk, er hoppet tilbake ved ny
  syklus usynlig.
- Kurven glir i et vindu fra y-aksen til nåtiden, som klipper bort alt
  utenfor. Streken er en fylt flate (`strekflate`) tegnet med en penn som
  bare rekker til høyre for punktet sitt, så framtiden aldri stikker fram
  foran prikken, heller ikke der kurven stiger bratt. Den er like tykk som
  en vanlig strek med under 10 % avvik; bare stigningen rett bak prikken er
  smalere et øyeblikk.
- Prikken står fast i x og følger kurvens høyde ved nåtiden. Stien har et
  punkt per 0,2 i rutenettet (50 per intervall), og prikken har ett
  nøkkelbilde per punkt i samme lineære takt som forskyvningen.
  Mellom punktene går både kurven og prikken rettlinjet, så prikken ligger
  nøyaktig på kurven hele tiden; testen kontrollerer det også mellom
  punktene.
