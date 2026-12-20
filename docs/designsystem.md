# Designsystemet og appskallet

Nanomol bruker designsystemet **OUSFAR Atlas** fra Claude Design. Den
gjennomførte [planen for omleggingen](https://github.com/peohol/nanomol/blob/b084910763c073a6a93ef35acf522aaac8a59299/docs/ux-reimagination.md) står i Git-historikken. Denne filen beskriver
byggeklossene: tokens, stilarkene, ikoner, knapper, flatene og skjemaene,
de modale lagene og den faste toppmenyen, og hvordan tekst i grensesnittet
skrives. Den er for den som skal bygge nye skjermbilder eller endre gamle.

## Varige designvalg

Fra omleggingen, og avgjøres ikke på nytt i enkelt-PR-er:

- Én designretning (Atlas); ingen PR finner på sitt eget visuelle språk.
- Fagsøket (`#/sok`, `docs/faginnhold.md`) og analyttsøket i fortolkningen er
  ulike produkter; det ene erstatter ikke det andre.
- Styrker er strukturerte data fra FEST og grupperes aldri etter ferdig
  formatert tekst (`docs/legemiddeldata.md`).
- Automatiske referanser er ikke redaksjonelle objekter og kan ikke redigeres
  i appen (`docs/faginnhold.md`, «Automatiske referanser»).
- Klinisk innhold er ikke grensesnittekst («Tekst i grensesnittet» under).
- Bevegelse gir tilbakemelding; ingen vedvarende pynt i arbeidsflatene.
- Smal skjerm (mobil) er en referanseflate, ikke en etterkontroll.
- Systemet vokser med faktiske behov: bruk det som finnes, og lag en ny
  komponent eller variant bare når et reelt behov ikke dekkes, og før den inn
  her. Bare vesentlige avvik fra mønstrene dokumenteres.

## Tokens

Alle verdier står i `src/styles/tokens.css`. Komponentene bruker tokens og
har ingen egne tall. Mangler en verdi, legges den inn der på riktig nivå.

- **Skrift:** `--skrift-display` (Newsreader, sidetitler og store tall),
  `--skrift-ui` (Public Sans, alt annet) og `--skrift-mono`. Skriftene ligger
  i appen selv (`@fontsource-variable`), ikke hos Google.
- **Størrelser:** `--tekst-display`, `-sidetittel`, `-tall`, `-seksjon`,
  `-lesing` og `-ingress` skalerer med vinduet (`clamp`). `--tekst-ui`,
  `-etikett`, `-liten`, `-meta` og `-merke` er faste.
- **Vekt og linjehøyde:** `--vekt-normal`, `-medium`, `-halvfet`, `-fet`,
  `--linjehoyde-*` og `--sperring-meta` (sperringen i små versaler).
- **Mellomrom:** `--rom-1` til `--rom-10` er 4, 6, 10, 12, 14, 18, 22, 28, 40
  og 56 px. `--rom-side` er margen mot vinduskanten.
- **Runding:** `--runding-merke`, `-felt`, `-knapp`, `-underkort`,
  `-felt-gruppe`, `-kort`, `-panel` og `-pille`.
- **Bredder:** `--bredde-fortolkning` er kolonnen fortolkningsstegene står i.
- **Kanter og høyder:** `--kant`, `--kant-aktiv`, `--kant-tykk`,
  `--fokusring`, `--hoyde-kontroll`, `--hoyde-trykk` (minste trykkflate),
  `--hoyde-toppmeny` og `--hoyde-dokk`.
- **Ikoner:** `--ikon-ui`, `-panel`, `-underpunkt`, `-seksjon`, `-form`,
  `-konsept` og `-plot`, og `--ikon-sirkel` (`-smal` på mobil) for sirkelen rundt
  seksjonsikonet.
- **Rullefelt:** `--rullefelt-bredde`, `-luft`, `-luft-aktiv`, `-innrykk` og
  `-dekning`. Alle rullefelt i appen tegnes likt fra `base.css`: et tynt
  håndtak i `--aksent` uten piler og skinne, trukket inn fra endene så det
  holder seg innenfor hjørnene på kortet det ruller i. Egne rullefelt skal
  ikke styles per komponent.
- **Lag:** `--lag-innhold` (det som flyter over siden, under toppmenyen og
  mørkleggingen bak sidemenyen), `--lag-toppmeny`, `--lag-popover` og
  `--lag-modal`.
- **Bevegelse:** `--fart-rask`, `-glid`, `-flyt` og `-ikon`, med `--kurve`
  og `--kurve-ikon`. Med `prefers-reduced-motion` er alle `--fart-*` 0 ms.
  Egne overganger skal bruke dem, så de slås av med resten. Det gjelder også
  bevegelse i JavaScript: `useFlytting` leser `--fart-flyt` og `--kurve`.

### Farger og tema

Fargene er semantiske og finnes i lyst og mørkt tema med de samme navnene.
Temaet settes med `data-tema="lyst"` eller `"moerkt"` på `<html>`, og kan også
settes på et enkelt element. Følger brukeren systemet, står den virkelige
verdien der likevel (`src/domain/systemvalg.ts`).

- **Flater:** `--flate-bunn`, `--flate`, `--flate-hevet`, `--flate-toppmeny`.
- **Tekst:** `--blekk-sterk`, `--blekk`, `--blekk-dempet`.
- **Linjer:** `--linje` (hårlinjer), `--linje-sterk` og `--linje-kontroll`.
  Kanten rundt et skjemafelt skal være `--linje-kontroll`, som holder 3:1 mot
  bakgrunnen. Atlas sin `--linje-sterk` er for svak til det.
- **Aksent:** `--aksent`, `--aksent-2`, `--aksent-flate`, `--aksent-2-flate`,
  `--paa-aksent`, `--fokus`. `--aksent-2` med flaten sin er fargen på den
  nasjonale samtalen i nanomeldingene, så det alltid synes hvem en melding
  går til ([nanomeldinger.md](nanomeldinger.md)).
- **Merker:** `--fritak-blekk` og `--fritak-flate` for godkjenningsfritak,
  og `--varsel` med `--paa-varsel` for tallet på bjella. `--oppfolging`,
  `--paa-oppfolging` og `--oppfolging-blekk` er for markøren for det som
  krever oppfølging (se «Oppmerksomhetsmarkører»).
- **Nivåer:** `--referanse`, `--toksisk`, `--alvorlig`, `--under` og `--blod`,
  hver med `-blekk`, `-flate` og `-kant`. `-kant` er for kanter og streker som
  må holde 3:1. Farge er aldri alene om å bære betydning: nivået står også i
  tekst eller ikon.
- **Farmakodynamikk:** `--virkning-okt`, `--virkning-delvis`,
  `--virkning-redusert` og `--virkning-noytral` er trafikklyset for hva et
  stoff gjør med målet sitt (grønt, gult, rødt, grått), og `--system-<navn>`
  er den faste, dempede fargen for systemet målproteinet hører til (dopamin,
  serotonin, …). Begge brukes i mekanismeikonene og på mekanismekortene; se
  `docs/farmakodynamikk-ikoner.md`. Effekten står alltid også i tekst.

`src/styles/__tests__/palette.test.ts` sjekker kontrasten til alle par som
brukes sammen, i begge temaer. Et nytt fargepar skal inn der.

Logomerket (`src/components/konto/Logomerke.tsx`) er pynt og tegnes med
`--aksent`, `--paa-aksent` og `--logo-punkt`, så det følger temaet.

## Stilarkene

Hvert område har sitt eget stilark i `src/styles/`, så parallelle endringer
ikke møtes i én stor fil. De felles står i `main.tsx`, i denne rekkefølgen:

- `tokens.css` og `base.css`: verdiene, og siden, scenen, stegkolonnen og rullefeltene.
- `handlinger.css`: knappene og hurtigtastmerket.
- `flater.css`: panelet, panelhodet, metalinjen, pillene, kommentarteksten,
  varselet, mangellista, de sammenleggbare seksjonene og kopiering for hånd.
- `skjema.css`: avkryssing, feltgruppe, feltrad, felt, bryter og trinnbryter.
- `tips.css`: tooltipen.
- `fortolkning.css` og `thc.css`: fortolkningsstegene og THC-modulen.
- `sidemeny.css`, `markorer.css` (oppmerksomhetsmarkørene), `infoside.css`, `redigering.css`, `ikon.css`,
  `toppmeny.css`, `endringslogg.css`, `konto.css` og `regler.css`.
- `sok.css`: fagsøkets rullegardin, søkesiden, søket på siden og
  fremhevingen av treff i teksten (`.sidetreff`).

Komponentene i fagsiden, seksjonene, referansene, merkene og det
modale laget henter sitt eget stilark selv.

Alle stilark er globale: et stilark som er lastet, gjelder hele dokumentet ut
økten. Derfor begynner hver velger med en klasse, eller med en tilstand på
dokumentet (`:root[data-…]`). Et områdes stilark (Personal, Verktøy) begynner
med en klasse som er områdets egen, ikke en felles klasse eller et annet
områdes; et attributt felles kode også setter (som `data-drar` og
`data-flyttes`) står aldri først. `src/__tests__/stilarkavgrensning.test.ts`
vokter regelen, med en kort liste over navngitte unntak. Trenger en velger å
begynne med et attributt, avgrens den med `:where(.egen-klasse)`, som ikke
endrer hvor sterk regelen er.

## Ikoner

Ikonene står i `src/components/ikon/`. `register.ts` har tegningene fra
Atlas. Det er data, så et nytt ikon er en ny oppføring der.

```tsx
<Ikon navn="interp" />                         // følger skriftstørrelsen
<Ikon navn="dose" storrelse="seksjon" />       // 36 px, fra --ikon-seksjon
<Ikon navn="tox" storrelse={24} etikett="Toksisk" />
```

- **Størrelse:** `tekst`, `ui`, `underpunkt`, `seksjon`, `konsept`, `plot`,
  et tall i piksler eller en CSS-lengde.
- **Navn:** uten `etikett` er ikonet pynt og skjult for skjermlesere. Da skal
  navnet stå i teksten eller på knappen. Med `etikett` er det et bilde med
  navn.
- **Farger:** hver del av tegningen har en rolle (fyll, linje, prikk) og en
  semantisk farge. Utseendet står i `src/styles/ikon.css`, så ikonene følger
  temaet. Ikoner som står ved siden av hverandre, i samme meny, fanerad eller
  liste, har hver sin hovedfarge, fargen på den første fargede flaten (Peder
  8.12.2026, #796); grå flater teller ikke, og heller ikke et dempet
  avsnitt nederst i en meny, der ikonene står i gråtoner (#867). Fargene er `aksent`, `aksent-2`,
  `info`, `toksisk`, `referanse`, `alvorlig`, `blod`, `signal` og `rosa`.
  `forventHverSinFarge` (`src/__tests__/hjelp/ikonfarger.ts`) sjekker det:
  gruppene appen har som data i `src/__tests__/ikonfarger.test.ts`, og
  hovedmenyen, kontomenyen og handlingene på en bruker der de vises. En ny
  meny eller liste med ikoner skal også sjekkes.
- **Bevegelse:** ikonet spiller en kort animasjon én gang når nærmeste
  `[data-ih]` får peker eller fokus, og første gang det kommer i bildet.
  Ingenting spilles når «Reduser bevegelse» står på. Valget (ja, nei eller
  følg systemet, som da er `prefers-reduced-motion`) gjelder bare ikonene,
  og står som `data-bevegelse` på `<html>`; se «Preferanser» under.

- **Klikk:** delene av tegningen tegnes på nytt hver gang animasjonen
  spilles, også når et museklikk gir knappen fokus. Derfor tar bare selve
  ikonet imot pekeren (`.ikon * { pointer-events: none }`). Ellers ville
  trykket sluppet på et annet element enn det startet på, og klikket blitt
  borte.

- **Fagsidens kategorier:** ikonene for seksjonene, kortene, mekanismene,
  frekvensene og organsystemene velges ett sted, i
  `src/components/stoffside/panelvisning.ts`. Frekvensikonene
  (`frekvens5`–`frekvens1`, `frekvensUkjent`) er ordinale: fem prikker til én,
  og «?» for ukjent (`docs/bivirkninger.md`).

Alle ikoner i appen er `Ikon`. Det finnes ingen andre ikonsett.

## Knapper

- **`Ikonknapp`** (`src/components/Ikonknapp.tsx`) er en rund knapp med bare
  ikon. `etikett` er påkrevd og blir både knappens navn og tooltip.
  Variantene er `myk`, `stille`, `aksent`, `kant` og `hoved`, og størrelsene
  er `kontroll`, `liten` og `felt` (48 px, like høy som skrivefeltet ved
  siden av). På smale flater er den minst 44 px. `utenTips` tar bort
  tooltipen der den ikke trengs. `hoved` er hovedknappen som bare ikon, med
  ikonet i aksentens motfarge: sendeknappen i chatten og nanomeldingene er
  papirflyet (`send`) uten teksten «Send» (Peder 17.12.2026), så skrivefeltet
  får mer plass. `--ikonknapp-flate` gir den samtalens farge.
- **`Toppmenyknapp`** (`src/components/toppmeny/Toppmenyknapp.tsx`) er en
  pille med ikon og tekst, `primar` eller `sekundar`. På smalere skjermer
  krymper en sekundær knapp til bare ikon. En handling som ikke kan brukes
  nå, får `avslatt` med grunnen i stedet for `disabled`: knappen dempes, men
  grunnen står som tooltip og for skjermlesere.
- **`Button`** (`src/components/Button.tsx`) er knappen i skjemaer og lag.
  `Knappelenke` i samme fil tegner en lenke likt, for en handling som fører
  til en annen side i appen, så den også kan åpnes i en ny fane. Variantene:
  - `primary`: sidens hovedhandling, som «Åpne fortolkning»: aksentflate og
    ikonet i en lys sirkel. Den er like høy og har samme skrift som de andre
    knappene, og skiller seg ut med fargen alene (Peder 17.12.2026). Det
    finnes derfor ingen egen kompakt variant.
  - `sekundar`: det som fører videre uten å være hovedhandlingen, som «Gå til
    gruppeoversikten», «Til gruppen», «Åpne idéer» og «Åpne hele
    stoffregisteret»: samme form, på aksentens lyse flate. Standard for
    `Knappelenke`, med pilen (`chev`) når ikke noe annet ikon sier mer.
  - `subtle`: det som står ved siden av, som «Avbryt», «Tilbake til …»:
    samme form på en rolig, hevet flate.
  - `kant`: liten pille med tynn kant og ikonet rett foran teksten, for
    handlinger på en rad, som «Nytt passord» i brukerlista og «Ny tråd».

**En handling ser alltid ut som en knapp** (Peder 20.11.2026, issue #510):
aldri som en lenke eller vanlig tekst, og alltid med en av variantene over,
ikke en egen stil. Unntakene er lenker i løpende tekst (en referanse, en
analyttkode i et varsel), hele rader i en liste (en hendelse, et søketreff),
navn som åpner profilkortet, og menyvalg: valgene i nedtrekks- og
flervalgsmenyer, hovedmenyen og faner er ikke knapper.

Alle handlinger i toppmenyen har ikon.

`Button` med `shortcut` viser tasten i et merke. Knappen som står for tur,
er `primary` med ↵; de andre er `kant`.

Alle hurtigtastmerker går gjennom `Shortcut`, som tegner snarveien som
tastaturtaster: én `.tast` per tast, med «+» mellom (skriv «Ctrl + K», med
luft rundt plusset). Tasten tegnes likt overalt; flaten den står på setter
bare fargene gjennom `--tast-flate`, `--tast-blekk` og `--tast-kant`
(`handlinger.css`). Lag aldri et eget merke for en tast.

## Flater og skjema

- **`Card`** er panelet: hårlinje, stor runding og ingen skygge. `align="start"`
  venstrestiller innholdet.
- **`Panelhode`** (`src/components/Panelhode.tsx`) er overskriften i et panel:
  ikon og kursiv serif. `tone="toksisk"` er for det som mangler.
- **`Oppsummeringskort`** (`src/components/oppsummering/`) er det korte
  panelet på forsiden og gruppesidene: `Panelhode`, inntil tre hendelsesrader
  (`Hendelsesliste`) der hele raden er lenken til selve hendelsen, og en
  knapp til resten. Knappen som fører videre fra et panel på forsiden eller
  gruppesiden, er den samme i alle panelene, også dem et eierprosjekt har
  registrert: `PANELKNAPP` (hovedknappen, som «Gå til kalenderen» og «Min
  plan»). Hvert panel har egen laste-, tom- og feiltilstand med
  «Prøv igjen», så én feil ikke stopper resten av siden. Bruk det, ikke en egen
  kopi, for nye oppsummeringer.
- **`Metalinje`** (`src/components/fortolkning/Metalinje.tsx`) er linja over et stoffnavn
  i fortolkningen, som «KVE · SPFA › Antipsykotika». Kodene er tekst, ikke
  lenker. På fagsiden har linja over navnet i stedet kategoriene fra
  stoffregisteret («Antidepressiver › SSRI»), og ingen koder
  (`docs/domener.md`).
- **`StepBar`** er raden øverst i hvert fortolkningssteg. Esc-handlingen står
  alltid der, med ikon og tastemerke.
- **`Kommentarliste`** er kommentarblokkene i modulene: hvor kommentaren skal
  limes inn, teksten skrevet ut og kopiknappen. `Kopibevis` er knappen som
  ble brukt, og som følger med til limsteget.
- **`Details`** er en sammenleggbar seksjon med ikon og pil.
- **`Trinnbryter`** (Atlas `MarginScale`) er noen få faste valg side om side,
  der en knott glir til valget. Valget trykkes eller dras dit; en usynlig
  skala under tar tastaturet og skjermleserne. Et valg kan vise et ikon i
  stedet for merket (temaet i «Preferanser»), og en hurtigtast etter merket
  som står med «Vis hurtigtaster» («Dag [D]» i personalkalenderen). Brukes til sikkerhetsmarginen
  i THC-modulen, visningene på fagsidene og preferansene.
- **Tekstfelt** (rikteksteditorene og `<textarea>`) vokser aldri forbi halve
  den synlige høyden av flaten de står på (`--tekstfelt-maks`, i `cqh`), og
  aldri under én linje. Flatene er kroppen i et modalt lag og
  diskusjonsmenyen; ellers er det vinduet. Er teksten det skjemaet handler om,
  får skjemaet (eller skriveren) klassen `skriveflate`: da er det like høyt som
  flaten, og teksten fyller det som er igjen under feltene og over knappene,
  men aldri mindre enn halve flaten (`--skriveflate-tekst-min`): står det mye
  under, som en lang kildeliste, ruller flaten i stedet.
  Skriveflaten må være det eneste på flaten; står noe over den (som
  overskriften i en tråd), holder taket på halve høyden.
  En rikteksteditor med `justerbar` (fagsidenes redigering) kan dras høyere
  eller lavere i nedre kant; høyden følger brukeren
  (brukerinnstillingen `redigering.teksthoyde`), og dobbeltklikk gir
  vanlig høyde igjen. Stilen står nederst i `skjema.css`.
- **`Kanthandtak`** er kanten en flate dras større eller mindre i: en side
  (bredden på diskusjonsmenyen) eller bunnen (høyden på et tekstfelt). Den
  tar pekeren, piltastene, Home/End og dobbeltklikk, og `useDrattLengde`
  bevarer og lagrer lengden på brukeren (`lengdeinnstilling`).
- **Klasser uten egen komponent:** `.kommentartekst` (teksten som limes inn),
  `.notis` (forsiktighet, med `--handling` når den tilbyr handlingen),
  `.mangelliste`, og skjemaklassene `.avkryssinger`/`.avkryssing`,
  `.feltgruppe`, `.feltrad`, `.skjemafelt`, `.inndatafelt` og `.bryter`.

Fargen til et konsentrasjonsbånd går gjennom `--band-farge`: under er
`--under`, innenfor referanseområdet `--referanse`, over og cut-off
`--toksisk`, ringegrensen `--alvorlig`. Nivået står også i ikonet og tallet.

## Tekst i grensesnittet

Det finnes to slags tekst:

- **Klinisk innhold:** kommentarene, analyttnavn, enheter, grenser, regler
  og varsler som sier noe faglig, som THC-merknaden om måleusikkerhet under
  påvisningsgrensen. Den endres bare i faglige oppgaver, aldri i et
  designløft.
- **Grensesnittekst:** knapper, overskrifter, instrukser og hjelpetekster.
  Den skal være kort, og ikke gjenta det ikon, etikett eller plassering
  allerede sier.

Brytere og valg har bare navnet, uten grå forklaringstekst under: navnet skal
være nok (Peder 9.12.2026, varselinnstillingene). Grensesnittet forklarer ikke
hvordan systemet virker. Tekst under et valg står bare når det ikke kan
brukes, og sier da hvorfor og hva man gjør (som når varsler er blokkert i
nettleseren).

Slik står grensesnitteksten i fortolkningen (Atlas har de samme ordene):

| Hvor | Tekst |
| --- | --- |
| Søket | «Begynn å skrive navnet på en analytt eller kode.» og «Søket er begrenset til» foran metodepillen |
| Esc-raden | «Bytt analytt», «Endre konsentrasjon», «Endre valg» |
| Panelhoder | «Målt konsentrasjon», «Påvist i denne prøven», «Kommentar(er)», «Til plenum», «Mangler», «Henter reglene», «Visualisering» |
| Limsteget | «Lim inn kommentaren på» og koden, «Husk å ringe!», «Ferdig» |
| Kommentarblokkene | merket («Hovedkommentar»), «Lim inn på» og koden, «Kopier», «Kopiert» |
| THC | «Forrige prøve», «Denne prøven», feltnavnene, «Nullstill», «Trykk ↵ for å nullstille nå», «Forklaring» |
| Kopiering feiler | «Fikk ikke tilgang til utklippstavlen. Kopier teksten manuelt.» (`KOPIFEIL` i `ManualCopy.tsx`) |

Resten av grensesnitteksten:

| Hvor | Tekst |
| --- | --- |
| Toppmenyen | «Søk i fagstoff» med «Ctrl + K», «På siden» med «Ctrl + B», «Rediger», «Lukk» |
| Redigering | statusen «Redigerer · …» som tooltip («ingen upubliserte endringer», «utkast med N endringer», «alt er publisert»), «Publiser» (avslått: «Det er ikke noe nytt å publisere»), «Avslutt redigering», «Publiser endringene», «Publiser nå» |
| Panelene i redigering | «Rediger», «Legg til», «Legg til kort», «Koble til legemiddeldataene», «Kilder for panelet», «Rediger reglene», «Lagre utkast», «Avbryt» |
| Viktige data | «Konsentrasjoner i serum», «Kinetikk», «Ikke oppgitt» |
| Fagsøket | «↑ ↓ velg · Enter åpne · Esc lukk», «Vis alle treff (N)», «Ingen treff i fagstoffet.» |
| Søkesiden | «Søk i fagstoff», fanene «Alle», «Stoff», «Preparater», «Tekst», «Referanser», og gruppen «I teksten» |
| Toppmenyen, høyre side | chatknappen (bare på smale flater), bjella og kontomenyen med «Endre navn og profilbilde», «Fagmiljø», «Mine forslag», «Til behandling», «Mitt redaktøransvar», «Innstillinger» og «Logg ut» |
| Hovedmenyen | «Meny», «Forsiden», «Fortolkning», «Fag» («Stoffregister» med «Søk i stoffregisteret», «Hele stoffregisteret», «Stoffkategorier» og «Vis underkategorier»; «Verktøy» med «Verktøyoversikten»; «Favoritter»), «Personal», «Grupper», «Chat», «Endringsforslag», «Apputvikling» («Idéer for appen», «Planlagte oppgaver»), «Administrasjon», og nederst «Endringslogg» med versjonen; «Tilbake til …», «Til hovedmenyen», «Lukk menyen» |
| Innstillinger | fanen «Visning»: «Vis hurtigtaster», «Tema» med Lyst, Mørkt og Følg system, «Reduser bevegelse» med Ja, Nei og Følg system, vist som «System», og «Måleenhet» |

Hurtigtastmerkene vises ikke i søkefeltene på smale flater: der er det
sjelden et tastatur.

Ryddet bort i omleggingen:

- Tooltipen på «Kopier» når kommentarteksten står skrevet ut rett over.
- «· kan ikke redigeres» ved automatiske kilder i lesemodus. Merknaden står
  bare i redigering, der den betyr noe.
- Forklaringene under bryterne i varselinnstillingene, ingressen over dem og
  hjelpen med prøvevarsel på Android (9.12.2026).

## Merker og modale lag

- **`Merke`** (`src/components/Merke.tsx`) er en liten merkelapp for en
  status, f.eks. «Godkjenningsfritak», «Åpnet herfra» eller «Administrator».
  Tonene er `noytral`, `flate`, `aksent`, `fritak`, `referanse`, `toksisk`
  og `alvorlig`, og hver er et fargepar som `palette.test.ts` måler.
  Betydningen står alltid i teksten.
- **`Modallag`** (`src/components/Modallag.tsx`) er det ene modale laget,
  for endringsloggen, kontoen, brukerlista, historikken, publiseringen,
  preparatvinduet og redigeringsskjemaene på fagsiden. Det bygger på `<dialog>`: fokusfelle, Escape, trykk på
  bakgrunnen, låst rulling bak og fokuset tilbake. Tittelen er lagets navn,
  og lukkeknappen heter «Lukk» og tittelen, eller `lukketekst`.
  - `ikon`: ikonet i sirkelen foran tittelen.
  - `handling`: en ekstra knapp øverst, som «Opprett bruker». På smale
    flater får den en egen rad under tittelen.
  - `bred`: bredere panel. `tettKropp`: mindre luft rundt innholdet.
  - `autofokus`: en CSS-velger for hvor fokus skal stå når laget åpnes.
  - `meta`, `undertittel` og `merker` gir Atlas-hodet: en linje i versaler,
    ikonet, tittelen i Newsreader og merkene under, på en hevet flate.
  - `ark`: laget blir et ark nedenfra på smale flater.
  - `fot`: en rad nederst som står fast mens kroppen ruller, som knappene i
    et skjema (koble dem til skjemaet med `form`).
  - `vedLukking`: spørres før laget lukkes med Escape, lukkeknappen eller et
    trykk utenfor; gir den `false`, blir laget stående.

  Redigeringsskjemaene på fagsiden (`Skjemaramme` i `Skjemaer.tsx`) åpnes
  alltid i laget, med ikonet til det som redigeres. Har brukeren endret noe,
  spør vinduet før det lukkes uten å lagre.

  Stilen står i `modallag.css`. Endringsloggen har sin egen i
  `endringslogg.css`.

## Venting

Det eneste signalet om at noe pågår, er venteindikatoren
([venteindikator.md](venteindikator.md)): `Ventefelt` der en del av siden
laster, `venterPa`/`useVentelag` når brukeren må vente og resten av appen
skal sperres, og ingenting for bakgrunnsarbeid. Lag ingen egne
lastestreker, snurrende sirkler eller «Henter …»-avsnitt.

## Oppmerksomhetsmarkører

`src/components/markor/` (Issue #738), stilene i `markorer.css`, som alltid
er lastet. To former, som aldri skilles med farge alene:

- **Usett:** en fylt prikk, 8 px, i `--aksent`.
- **Krever oppfølging:** et utropstegn i en sirkel, 14 px, i `--oppfolging`
  med `--paa-oppfolging` (en dempet oker utenfor de kliniske nivåfargene),
  og teksten ved den i `--oppfolging-blekk`.

`Markor` er ett symbol (med `etikett` et bilde for skjermlesere, ellers
pynt). `Markorlinjer` er linjene under et menyvalg: én per art, symbolet
foran en kort tekst i artens farge, høyst to linjer. `Hjornemarkorer` står i
hjørnet av en knapp (`position: relative` på knappen), med en ring i flaten
bak (`--markorring`, standard `--flate-bunn`), oppfølging før usett; de
glir kort inn når de kommer, og står stille uten bevegelse. Prikken på
idékortene er den samme `Markor`.

## Menyer og bobler over innholdet

Alt som flyter over innholdet fra en knapp eller et ord, vises alltid i sin
helhet: det klippes aldri av beholderen det står i (en rullende chat, et
smalt panel, et dialogvindu), og det står aldri delvis utenfor vinduet.

- **Menyer** fra en knapp, også «…»-menyene ved meldinger og rader, bygger
  alltid på `Nedtrekksmeny` (`src/components/toppmeny/Nedtrekksmeny.tsx`),
  med valgene som `Menyvalg` og `Menyskuff`. Lag aldri et eget
  nedtrekkspanel med `position: absolute`.
- **Bobler** ved et ord eller en knapp (tooltipene, referansene,
  konsentrasjonene, lenkebrikkene, tegnmenyen) bygger på
  `useBobleplassering` (`src/components/Tips.tsx`). En boble med kant, som
  profilkortet, setter kantfargen i `--tips-kant`, så pilen får den samme
  kanten som resten av boblen.
- **Handlingsmenyen ved en melding** (`Meldingshandlinger`, i chatten og
  nanomeldingene) har ingen knapp, men står ved raden sin. Den løftes og
  plasseres på samme måte, med raden som anker (`iListe`): den holder seg
  innenfor den delen av lista som synes, står på den andre siden av raden
  når det ikke er plass (over den nederste meldingen på mobil, under den
  øverste på PC), og skjules mens raden er rullet helt ut. Som en
  snakkeboble flukter den med meldingsteksten (`data-meldingstekst`) og har
  en pil som peker på den (`pil` i `useMenyplassering`, `--meny-pil`).
- Begge løftes til nettleserens **øverste lag** mens de står åpne
  (`useOverlag`, Popover API med `popover="manual"`). Det er appens portal:
  elementet blir stående der det står i dokumentet, så tastaturrekkefølgen,
  fokusfellen i et dialogvindu og stilarkenes regler virker, men det tegnes
  over alt, uten `z-index`.
- Plasseringen regnes ut i vinduet, i rene tall som er testet:
  `plasserMeny` (`src/domain/menyplassering.ts`) henger menyen under
  knappen i flukt med høyre kant (`justering="start"`: venstre), åpner den
  over når det er mer plass der, skyver den inn fra vinduskantene og gir den
  en makshøyde så den rulles heller enn å stikke ut. `useMenyplassering`
  følger knappen når noe rulles. Boblene har `plasserTips`.
- Stilarket gir bare utseendet og bredden (`.brukermeny .nedtrekk__panel`
  osv.), aldri `top`, `right` eller `z-index` for panelet. Skal siden eller
  justeringen følge skjermen, setter stilarket `--meny-side` (`over`/`under`),
  `--meny-justering` (`start`/`slutt`), `--meny-luft` og `--meny-innrykk` på
  menyen; `useMenyplassering` leser dem (registrert i `base.css`).

### Profilkortet

Profilbildet og navnet til en annen bruker har et profilkort bak seg overalt
der de står utenfor en annen knapp: i chattene, diskusjonene og idéene,
medlemslista og medlemslinjen i gruppene og blokkeringslista. Unntakene er
brukerlista i administrasjonen, kontomenyen (en selv) og rader som selv er en
knapp (samtalelista i chatten, idé- og oppgavekortene, endringsloggen); der
åpner raden noe annet.

- Kortet viser bildet litt større (`avatar--kort`), hele navnet, stillingen
  når personen har en, fagmiljøene (primærfagmiljøet først) og en chatknapp
  bare når det kan sendes direktemeldinger til personen. Chatknappen åpner
  samtalen som finnes, eller en ny; har man selv slått av direktemeldingene,
  spør kortet før det slår dem på.
- Bygg alltid på `Profilutlos` (`src/components/profilkort/Profilkort.tsx`).
  Navnet er en knapp i tabulatorrekkefølgen; bildet ved siden av er den
  samme knappen utenfor den (`variant="peker"`), så hver person står én gang
  for tastaturet. For en selv og en slettet konto står bildet og navnet som
  før. I trådene gir `Forfatterbilde kort` og `Forfatternavn` det samme.
- Kortet kommer når pekeren har hvilt i 0,4 sekund, og ved klikk, trykk,
  Enter og mellomrom, som fester det (`useFestbarBoble`). Det er en boble
  (`useBobleplassering`) i det øverste laget, med samme lyse flate som
  lenkeforhåndsvisningen.
- Fagmiljøene, stillingen og chatknappen hentes med
  `public.profilkortdetaljer` og huskes et minutt
  (`src/profilkort/api.ts`); tilgangen står i `docs/fagmiljoer.md`,
  «Profilkortet».

## Toppmenyen

`src/components/toppmeny/Toppmeny.tsx` er den ene faste menyen øverst. Den er
en svevende pille med delvis gjennomsiktig flate og uskarp bakgrunn. Der
nettleseren ikke kan gjøre bakgrunnen uskarp, er flaten helt dekkende. Fra
venstre inneholder den:

1. hovedmenyen (sidemenyen)
2. globalt fagsøk (`sok`)
3. sidens egne plasser (`TOPPMENYSPOR` i `Toppmenykilde.tsx`)
4. et skille
5. chatknappen (bare på smale flater) og bjella (`verktoy`)
6. fagmiljøet brukeren arbeider i, med ikon og navn, og byttet av det
   (`fagmiljo`, `Fagmiljomeny`); bare for den som har flere å velge mellom.
   Navnet faller bort når menyen er kompakt og på smale flater, så knappen
   blir rund som de andre. Sidene skriver ikke fagmiljøet øverst.
7. kontoen

Idéene og administrasjonen står i hovedmenyen (D6), så fagsøket får plassen.

### Plassene sidene fyller

Appen står i `ToppmenyKilde`. En side legger innhold i menyen med
`ToppmenyInnhold`:

```tsx
<ToppmenyInnhold spor="hovedhandling">
  <Toppmenyknapp variant="primar" …>Publiser</Toppmenyknapp>
</ToppmenyInnhold>
<ToppmenyInnhold spor="lukk">
  <Lukkeknapp onLukk={lukk} />
</ToppmenyInnhold>
```

Innholdet tegnes med en portal. Det står i menyen, men hører fortsatt til
siden, med sidens tilstand og kontekster. Står siden uten toppmeny rundt seg,
som i en test, blir innholdet stående i siden.

Plassene står i en fast rekkefølge, i to grupper, uansett hvilken side eller
komponent som la noe i dem først. Rekkefølgen er den samme i toppmenyen, på én
rad i dokken og på to:

| Gruppe | Plass | Brukes til |
| --- | --- | --- |
| `hoved` | `sidesok` | søket i den åpne siden |
| | `innhold` | innholdsfortegnelsen på fagsiden, der den ikke får plass ved siden av innholdet (`docs/seksjoner.md`) |
| | `hovedhandling` | sidens hovedhandling: «Publiser», «Ferdig» |
| `handlinger` | `favoritt` | stjernen på fagsiden |
| | `diskusjoner` | «Diskusjoner» (bare i dokken) |
| | `endringslogg` | sidens endringslogg |
| | `redigering` | «Rediger», «Mer for fagsiden» og statusen mens siden redigeres |
| | `lukk` | «Lukk» eller «Avslutt redigering», alltid sist |

- I redigeringsmodus står bare redigeringen i plassene: status, «Publiser»
  og «Avslutt redigering» (`Redigeringslinje.tsx`). Statusen er et rundt
  merke uten tekst, med en ring som puster og antallet upubliserte endringer
  i hjørnet; hele statusen står som tooltip. «Publiser» er avslått når
  ingenting er nytt. Publiseringen viser hva
  som blir synlig for alle i et modalt lag før noe publiseres. Stilene for
  redigeringen står i `src/styles/redigering.css`.
- Søkesiden bruker bare `lukk`.
- `sidesok`: plassen til søket i den åpne siden. Fagsiden legger sitt
  kompakte søk her (`Sidesok.tsx`, snarveien Ctrl + B eller Cmd + B). Det vokser
  mens det brukes, og antallet treff og stedene de står, vises under feltet.
  I dokken dekker det hele dokken mens det har fokus.
- `sok` (en prop på `Toppmeny`): globalt fagsøk. Appen legger `Fagsok`
  (`src/components/sok/`) her: feltet fra `Fagsokfelt.tsx` med snarveien
  Ctrl + K eller Cmd + K, og en rullegardin med de beste treffene. Mens fokus står
  i fagsøket, er det et lag over appen (`data-lag="fagsok"`), så det som
  skrives, ikke når tastene i siden bak. Ctrl/Cmd K og Ctrl/Cmd B virker
  likevel derfra, så man kan gå rett mellom de to søkene. Snarveiene virker
  ikke i et redigeringsfelt eller mens et annet lag står åpent.

### Når plassen ikke strekker til

Hvor mye som står i menyen, kommer an på siden og på hvem som er logget inn,
så `Toppmeny` måler selv om alt får plass (`useDokk`, `velgTrinn`). Den
velger det romsligste av tre trinn (`TRINN`) der sidens plasser får plass ved
siden av alt det andre og et fagsøk på minst `--bredde-fagsok-minst` (10rem,
så «Søk i fagstoff» fortsatt står i feltet):

1. `hel`: knappene med tekst, og søket på siden som felt.
2. `kompakt` (`data-kompakt` på toppmenyen): de sekundære handlingene og
   søket på siden krymper til runde ikonknapper. Står det et søk i søket på
   siden, er kanten i aksentfargen.
3. `dokk` (`data-dokk` på dokumentet): sidens plasser flytter til dokken
   nederst i vinduet (se under). På smale flater står de alltid der.

Et romsligere trinn må ha litt plass til overs før menyen går tilbake til
det, så den ikke vipper fram og tilbake ved grensen. Ingenting i sidens plasser presses sammen,
så knappene legger seg aldri over hverandre.

- Fagsøket svarer på sin egen bredde (et spørrefelt, `@container fagsok`),
  ikke vinduets. Snarveimerket viker først. Står ingen av sidens plasser i
  menyen, kan det til slutt bli bare lupen, og mens søket da brukes, legger
  feltet seg over resten av menyen i full bredde. Innholdet i feltet klippes
  i kanten.
- Søket på siden er like bredt hver gang det brukes i toppmenyen
  (`--bredde-sidesok-i-bruk`, 16rem), så det som skrives, synes, og tar
  plassen fra fagsøket, som da kan bli bare lupen. Trinnet velges slik at
  også dette får plass. Mens det søkes, går menyen bare til et trangere
  trinn (når vinduet blir smalere), aldri tilbake.
- Rullegardinen og treffpanelet er aldri smalere enn `--bredde-sokepanel`.

### Høyden og rullingen

`--toppmeny-offset` er menyens høyde med luft under. Alt som skal stå under
menyen, bruker den:

- `.app` har den som luft øverst.
- Ankere i `.scene` har den som `scroll-margin-top`, så en lenke til et anker
  ikke havner under menyen. Det samme gjelder alt som kan få fokus, så
  tabulering aldri legger fokus bak menyen (eller bak dokken på smale flater).
- Seksjonene gjør det samme (se `docs/seksjoner.md`).
- Rulling i skript regner fra menyens underkant (`toppmenyensBunn()`).

### Dokken og smale flater

Under 760 px bredde får søket all plassen i pillen, skillet viker, og
knappene i dokken har trykkstørrelse. Dokken selv er den samme på alle bredder (`data-dokk`):

- Sidens plasser flytter til en **dokk** nederst i vinduet, og siden får
  `--dokk-offset` luft nederst. Dokken står midt i vinduet og er ikke
  bredere enn den bredeste raden med knapper; hovedhandlingen er så bred som
  innholdet, og radene står midtstilt heller enn at noe strekkes.
- Får ikke alt plass på én rad, går dokken over **to rader**: søket og
  hovedhandlingen øverst, de andre knappene samlet under. Raden brytes aldri
  midt i gruppen. `Toppmeny` avgjør det (`data-to-rader`, se
  `trengerToRader`), fordi en rad som brytes i CSS gjør dokken like bred som
  vinduet. Den måler også høyden og setter den som `--dokkhoyde`, så
  `--dokk-offset` og det som står over dokken, følger med. Hovedhandlingen
  korter teksten bare om den ikke får plass alene på sin rad.
- Søket på siden står som en rund lupeknapp til det brukes. Da har det hele
  den øverste raden for seg selv (også der alt ellers står på én), og
  hovedhandlingen flytter ned først på raden under, som bare ikonet.
- Nedtrekksmenyer fra dokken (som «Mer for fagsiden») åpner seg oppover,
  rett over knappen, fordi det er der plassen er (`plasserMeny`).
- Står dokken nederst på en bredere flate, blir diskusjonene stående som
  boblen øverst til høyre, og panelet deres slutter over dokken.
- Fortolkningen har dokken når en analytt er valgt: «Diskusjoner».

### Hovedmenyen

`src/components/Sidemeny.tsx` (Ctrl + M) er et panel med menynivåer
(Issue #604): et valg med undermeny erstatter innholdet i panelet med
nivået under. Strukturen, arkitekturen og tastaturet står i
`docs/navigasjon.md`, «Hovedmenyen».

- **Toppfeltet** står fast: «Tilbake til …» (ikonet `back`) og, fra nivå to
  og dypere, «Til hovedmenyen» (`menu`) til venstre, nivåets navn i serif, og
  «Lukk menyen» (`close`) i motsatt hjørne. Knappene er `Ikonknapp`.
- **Under** står ett rulleområde i hele høyden. Et valg er en rad med ikonet,
  navnet i halvfet grotesk, eventuelt en linje under (verktøyene), tallet
  eller merknaden dempet til høyre, og pilen `chev` når valget fører til en
  undermeny. Mellomoverskrifter (som «Stoffkategorier» og underkategoriene)
  står i dempet kursiv serif; avsnitt uten overskrift skilles med en
  hårlinje. Siden brukeren står på, har aksentfarge på hevet flate, og
  valgene som fører ned til den, aksentfarge alene.
- **Søket** er en pille som søket i chatmenyen, og blir stående øverst mens
  lista ruller.
- **Markørene** for det som er usett og det som krever oppfølging, står
  som linjer under valgene og i hjørnet av menyknappen og «Tilbake» (se
  «Oppmerksomhetsmarkører» under og `docs/navigasjon.md`, «Markørene»).
- **Menyikonet** (`menu`) er tre like streker uten pynt, så en markør på
  menyknappen alltid betyr noe.
- Ikonene er appens egne: `fag` (en åpen bok) for Fag, `kalender` for
  Personal, `ideoppgaver` for Apputvikling, `shield` for Administrasjon,
  `helside` for «Hele stoffregisteret» og «Verktøyoversikten», og
  kategoriikonene for stoffkategoriene.

Valgene som åpner et vindu (idéene, de planlagte oppgavene og
administrasjonens vinduer), lukker menyen og gir fokus tilbake til
menyknappen før vinduet åpnes. Vinduene eies av `ideer/Idelag.tsx` og
`konto/Administrasjon.tsx`, som åpnes med `apneIdelag` og `apneAdminpanel`.

### Kontoen

**Kontoen** (`src/components/konto/Kontomeny.tsx`), avataren: hvem som er
logget inn, «Endre navn og profilbilde», «Fagmiljø», «Mine forslag», «Til
behandling», «Mitt redaktøransvar», «Innstillinger» og «Logg ut».
«Innstillinger» (`konto/Innstillinger.tsx`) er et vindu (`Modallag`) med en
fane per slags innstilling (`INNSTILLINGSFANER`); med én fane står det uten
fanerad. Fanen «Visning» har bryteren for hurtigtastene (`Bryter`) og
trinnbryterne for «Tema», «Reduser bevegelse» og «Måleenhet»
(`Trinnbryter`). Fanen «Chat» legges til med direktemeldingene (D5), med de
samme innstillingene som bak ⚙ i chatmenyen (`chat/Chatinnstillinger.tsx`). Tema og bevegelse kan stå fast
eller følge systemet; de er beskrevet i `src/domain/systemvalg.ts`, settes
før første bilde av et skript `vite.config.ts` legger i `<head>`, og lagres i
nettleseren og på kontoen (`useKontovalg`). Nye slike valg legges inn der.
Nye brukere følger systemet.

Kontoen bygger på `Nedtrekksmeny` (`src/components/toppmeny/Nedtrekksmeny.tsx`),
med valgene som `Menyvalg`. Menyen er et lag (`data-lag`), så appens egne
taster ligger i ro mens den står åpen. Escape, et trykk utenfor eller fokus
som går ut av menyen, lukker den. Fanelistene i hovedmenyen, Innstillinger
og nanomeldingene er den samme `Fanevalg` (`src/components/Fanevalg.tsx`); en
fane kan ha et lite merke etter navnet (`merke`), som tallet på uleste.

Endringsloggen åpnes fra valget helt nederst i hovedmenyen
(`docs/navigasjon.md`, «Hovedmenyen»), og ingenting står fast i hjørnene av
vinduet for den.

Innloggingssiden har ingen toppmeny, bare temaknappen. De delene den bruker,
står oppført som åpne i `scripts/kontroller-vegg.mjs`.
