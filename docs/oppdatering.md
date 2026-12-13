# Oppdatering til en ny versjon

Leses når noe ved meldingen om en ny versjon skal endres, eller når en ny del
av appen har tilstand som bør overleve en oppdatering.

## Hva brukeren merker

Når en ny versjon er lagt ut, og den har en føring i endringsloggen som
krever oppdatering (`varsles` i versjonsmodellen), står det en melding
nederst i vinduet:
«En ny versjon av Nanomol er klar», med knappen «Oppdater nå». Den forsvinner
ikke av seg selv og kan ikke lukkes. Står et vindu åpent, ligger meldingen i
det. «Oppdater nå» laster siden på nytt, og det brukeren holdt på med kommer
tilbake: vinduene som sto åpne, skjemaer som var halvveis skrevet, valgene i
fortolkningen, åpne seksjoner og hvor langt ned siden og vinduet var rullet.

Før siden lastes på nytt, henter appen den nye versjonens kliniske del, mens
brukeren blir stående på siden (knappen viser «Oppdaterer …»). Det begynner
alt når den nye versjonen er funnet, så det er som regel ferdig før brukeren
trykker. Avviser innloggingsveggen økten, fornyes den, og det prøves igjen;
faller nettet ut eller henger et forsøk, prøves det fire ganger, med en frist på 20 sekunder for hvert.
Oppslaget og fornyelsen av økten har en frist på fem sekunder, så knappen
aldri blir stående på «Oppdaterer …». Lar den nye
versjonen seg ikke hente, blir den gamle stående, meldingen sier fra, og
knappen blir «Prøv igjen». Brukeren havner altså ikke på «Fikk ikke hentet
appen» fordi den nye versjonen ikke var å få tak i.

Får ikke det brukeren holder på med, plass i fanens lagring — den kan bli full
med et stort utkast, som en fagside med mange figurer — lastes siden ikke på
nytt, og utkastet står som det er. Meldingen sier fra, så brukeren kan lagre
først og trykke «Prøv igjen», eller velge «Oppdater likevel» og miste det som
ikke er lagret. Det gjelder også en oppdatering i stillhet: da kommer
meldingen. Er det ingenting å ta vare på utenom rullingen, lastes siden på
nytt som før.

Lot appen seg likevel ikke hente da siden startet på nytt, prøver den igjen
av seg selv én gang: økten fornyes, og siden lastes på nytt med det brukeren
holdt på med i behold. Brukeren ser bare at appen laster. Kortet «Fikk ikke
hentet appen» kommer først når det skjer igjen innen et minutt, eller med én
gang når fanen ikke kan skrive ned og lese tilbake at den lastet på nytt (så
siden aldri går i ring). Feilet appen
mens den ble tegnet opp, lastes den på nytt uten det som ble tatt vare på,
siden det kan være det som feilet.

Oppdateringsmeldingen er teknisk og **ikke et varsel i bjella**. Vanlige
versjonsendringer kan kreve oppdatering selv om de ikke bør gi eget
funksjonsvarsel (se `docs/varsler.md`).

Meldingen står bare når den nye versjonen berører siden brukeren er på. Hver
føring i endringsloggen sier hvilke sider den gjelder (`gjelder`, se
`docs/endringslogg.md`), og `versjon.json` har med de nyeste føringene og
sidene deres. Berører ingen av føringene etter versjonen som kjører, siden,
står ingen melding. Da tas den nye versjonen i bruk i stillhet i neste rolige
øyeblikk:

- når brukeren går til en annen side (en seksjon på siden eller søket teller
  ikke), eller
- når fortolkningen nullstilles.

Siden lastes da på nytt når brukeren har latt appen være i et sekund etterpå,
uten rulleplassen fra siden hen forlot. Begynner hen å skrive, klikke eller
rulle før det, venter appen til neste rolige øyeblikk, så ingen tastetrykk går
tapt; står et vindu åpent, venter den også. Er siden hen nå står på, berørt,
kommer meldingen.

Meldingen kommer alltid når det ikke lar seg avgjøre hvilke sider som er
berørt: en føring uten `gjelder`, et bygg fra før feltet fantes, en versjon som
er for gammel til å stå blant de nyeste føringene i fila, eller en versjon som
er trukket tilbake. Endringer i `vinduer` gir meldingen bare mens et vindu
står åpent, og på innloggingssiden gir bare `hele appen` meldingen.

En stille designjustering (uten føring), en føring med `utenVarsel` eller en
føring under utprøving (`bareSystemarkitekter`, som ikke engang gir ny
versjon) gir ingen melding og ingen oppdatering i stillhet; brukeren får den neste gang
siden lastes. Unntaket er når en del av appen ikke lar seg laste fordi filene
til bygget som kjører, er byttet ut: da kommer meldingen for et hvilket som
helst nytt bygg, uansett side.

## Hvor det ligger

| Hvor | Hva |
| --- | --- |
| `vite.config.ts` (`versjonsfil`) | Beregner versjonene fra endringene og Git-historikken (`docs/endringslogg.md`), gir bygget en identitet (commiten på Vercel) og legger den med versjonsnummeret og versjonen det skal oppdateres til (`oppdateringsversjon`), i `versjon.json` og i appen |
| `src/oppdatering/versjon.ts` | Leser `versjon.json` og avgjør om det er en ny versjon: når versjonen det skal oppdateres til, er en annen enn den som kjører |
| `src/oppdatering/sider.ts` | Hvilke sider en ny versjon berører, siden brukeren er på (meldt av `App.tsx`), og de rolige øyeblikkene |
| `src/components/Oppdateringsmelding.tsx` | Meldingen og oppdateringen i stillhet. Spør hvert minutt mens fanen er synlig, når fanen får fokus, og når en del av appen ikke lar seg laste |
| `src/oppdatering/forberedelse.ts` | Henter hoveddelen av den nye kliniske delen (stien står i `versjon.json` som `klinisk`) og fornyer økten før siden lastes på nytt. I stillhet oppdateres det bare når det alt har lyktes |
| `src/oppdatering/nylasting.ts` | Det nye forsøket av seg selv når appen ikke lot seg hente ved oppstarten (`Hentefeil` i `Port.tsx`), høyst én gang i minuttet |
| `src/oppdatering/senere.ts` | Appen og sidene og vinduene i den (sidene står i `src/sidekode.ts`), hentet når de trengs. Kode som alt er hentet, vises med en gang, uten ventefelt. Står en gammel versjon åpen når en ny er lagt ut, kan koden til en side den ikke har vist ennå, være byttet ut; da lastes siden på nytt med det brukeren holdt på med i behold, på samme vei som over. Fagsidenes kode hentes når appen er ledig, så de første sjelden venter |
| `src/auth/veggnokler.ts` | Nøklene innloggingsveggen kontrollerer øktene med: flere forsøk når en ny instans på kanten henter dem, fornyelse etter fem minutter, og de sist hentede når Supabase ikke svarer, høyst ti minutter gamle som før |
| `src/oppdatering/bevaring.ts` | Bildet av det som tas vare på, i fanens `sessionStorage`, og rullingen tilbake |
| `src/oppdatering/Bevaring.tsx` | `useBevart`, `Bevaringsomrade` og `Bevaringseier` (brukeren det hører til, satt i `Port.tsx`) |

`versjon.json` ligger utenfor innloggingsveggen, sammen med meldingen, så den
virker også på innloggingssiden. Fila sier bare hvilket bygg og hvilke
versjoner som er lagt ut, hvilke sider de nyeste føringene gjelder, og hva
den kliniske delen heter (ikke innholdet, som er bak veggen).

## Å ta vare på ny tilstand

Tilstand brukeren ville savnet etter en oppdatering — et vindu som står åpent,
et skjema, et valg — bruker `useBevart(navn, start)` i stedet for `useState`.

- Navnet må være entydig i appen. Det settes sammen med `Bevaringsomrade`
  rundt, så et skjema kan bruke korte navn: fagsiden er området
  `stoff:<slug>`, og et redigeringsvindu på den `rediger:<id>@<revisjon>`.
- Bare ren JSON tas vare på. Et `Map` eller et objekt som skal leses tilbake
  til noe annet (som analytten i fortolkningen), får en `Bevaringsform`.
  Det som ikke tåler JSON og ikke har en form, blir stående igjen i stedet
  for å komme tilbake ødelagt.
- En verdi kommer tilbake én gang, de første to minuttene etter oppstarten.
  En effekt som nullstiller noe når et vindu åpnes, kan la det stå når den
  tredje verdien fra `useBevart` sier at det kom fra forrige versjon.
- Et utkast som lagres mot en revisjon, tas vare på under den revisjonen. Har
  noen andre lagret i mellomtiden, kommer vinduet tilbake uten det gamle
  utkastet, så det aldri skrives over noe nyere.
- Et skjema som sammenligner med utgangspunktet for å se om noe er endret,
  tar vare på utgangspunktet også, så et utkast som kom tilbake, fortsatt
  regnes som ulagret.

Det som tas vare på, ligger bare i fanen, og slettes så snart den nye
versjonen har lest det. Det hører til brukeren som var logget inn: er en annen
logget inn når den nye versjonen starter (økten gikk ut, og noen andre logget
inn i den samme fanen), kastes alt, også hvor langt siden var rullet. Rullingen
tilbake stopper straks brukeren logger ut eller byttes ut.

### Når økten avsluttes

Avsluttes økten uten at brukeren ba om det — ved tolvtimersgrensen uten «Hold
meg innlogget», eller fordi brukeren ble logget ut i en annen fane eller av
Auth — tas det samme bildet før appen låses (`taVareVedUtlogging`, kalt fra
`src/auth/okt.tsx`). Det blir stående i minnet i fanen, ikke i lagringen, og
venter på at den samme brukeren logger inn igjen i fanen, høyst et døgn.
Først da begynner de to minuttene, og alt kommer tilbake som etter en
oppdatering. Logger en annen inn, kastes det. Kommer en oppdatering mens ingen
er logget inn, legges det i fanen et øyeblikk under sin egen nøkkel, ved
siden av innloggingssidens eget bilde, og venter videre i den nye versjonen. Logger brukeren ut selv, tas ingenting vare
på. Utkast lagres aldri på serveren for dette.
