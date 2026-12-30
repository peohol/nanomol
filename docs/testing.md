# Testing etter risiko

Gjelder alle fire ansvarsområdene: arbeidstrådene, PR-kontrolløren og CI. Vi kjører
de riktige testene til riktig tid, ikke alle tester ved hver endring.
Kontrollomfanget følger endringens faktiske omfang, avhengigheter og risiko, og
utvides ved usikkerhet. Fullstendige kjøringer fanger samspillet mellom
systemdelene. Grunnlag: app-prinsippene § 3 ([app-prinsipper.md](app-prinsipper.md)). Viktige
beregninger og regler testes i tillegg mot en fasit laget uavhengig av koden
(som [thc-syre.md](thc-syre.md) og [scenarioregler.md](scenarioregler.md)).

## Risikoklassene

Kontrollomfanget avgjøres av PR-ens samlede endringer mot `main` (hele diffen,
ikke siste commit, filendelser alene eller agentens beskrivelse). Hver endret
fil får en klasse etter stien, og PR-en får den høyeste. Reglene står i
[`src/drift/kontrollomfang/klasser.ts`](../src/drift/kontrollomfang/klasser.ts),
som er fasit; en fil ingen regel kjenner, gir full kontroll.

| Klasse | Typisk | CI kjører |
| --- | --- | --- |
| dokumentasjon | `*.md`, `docs/` | Kontrollene som leser de endrede dokumentene; ikke bygg |
| design | stilark, bilder | Bygg og testene som bruker de endrede filene |
| funksjonell | kode i én del av appen, endringsloggføringen | Bygg og testene som bruker de endrede filene |
| felles | felleskomponenter, hooks, oppsett, avhengigheter, skript, testhjelpere | Alle tester og bygg |
| klinisk | regler, verktøy, enhetsomregning, kildedata, faginnhold, endringsforslag, kuratering | Alle tester og bygg |
| sikkerhet | database og migrasjoner, edge-funksjoner, server, innlogging, tilgang, arbeidsflytene og testvalget selv | Alle tester, også mot ekte Postgres, bygg og migrasjonskontrollen |

Migrasjonskontrollen kjøres for seg når PR-en berører migrasjonene eller det
de avhenger av ([migrasjoner.md](migrasjoner.md)).

**Testene som velges** ([`testvalg.ts`](../src/drift/kontrollomfang/testvalg.ts)):
testfilene som er endret, testene som importerer en endret fil (direkte eller
gjennom andre filer, også `import.meta.glob`, `vi.mock`,
`new URL(…, import.meta.url)` og de virtuelle modulene Vite-oppsettet lager,
som endringsloggen), og testene der kode som leser fra disk, har en
streng med stien til en endret fil eller en mappe over den. Antallet følger
det endringen faktisk når, så et voksende testbatteri gjør ikke små endringer
tregere.

En føring i endringsloggen er data, ikke kode, og hver PR har én. Alene velger
den testene som selv bruker endringsloggen eller versjonen (de importerer en
virtuell modul, eller en fil som gjør det), og testene som selv leser
føringene, ikke hver test som når modulene et sted i appen (`MODULDATA` i
`testvalg.ts`; Peder 20.12.2026, #1081). En ugyldig føring stopper fortsatt
disse testene og bygget, og den nattlige kjøringen tar alle. Koden som lager
modulene, velger som før hver test som når dem.

## CI

[`ci.yml`](../.github/workflows/ci.yml) har fire jobber:

1. **Kontrollomfang og migrasjonsfilene**: klassen, testvalget og
   migrasjonskontrollen. Sammendraget i kjøringen viser hver endret fil med
   klasse og regel, hver valgt testfil med grunnen, og hvorfor resten ikke
   trengtes.
2. **Tester**: utvalget i én til fire jobber (20 testfiler per jobb), eller hele batteriet fordelt på seks
   parallelle jobber ([`tester.yml`](../.github/workflows/tester.yml)). Delene fylles etter hvor
   lenge testfilene tar, ikke etter antall, så ingen del blir mye tregere enn de andre (under).
3. **Typekontroll og bygg**, parallelt med testene, når klassen krever det.
   Typekontrollen gjelder hele repoet (`npm run typecheck`), også testene og
   skriptene. Bygget (`npm run build`) er det samme som Vercel kjører, og
   typekontrollerer bare koden som legges ut
   ([`tsconfig.bygg.json`](../tsconfig.bygg.json)): en typefeil i en test
   stopper PR-en her, men kan ikke stoppe en produksjonssetting.
4. **Migrasjoner, tester og bygg**: den påkrevde sjekken på `main`. Grønn bare
   når 1 er grønn og 2 og 3 er grønne der omfanget krever dem.

En eldre kjøring for samme PR avbrytes når en ny starter.

## Under utviklingen

- Kjør målrettede tester underveis: `npx vitest run <testfiler>` for det du
  arbeider med, og `npm run test:berort` før PR-en er klar. Den kjører testene
  endringene mot `origin/main` når (også det som ikke er lagt til i Git): de
  endrede testene og testene som bruker de endrede filene, og skriver ut
  klassen og grunnene. Utvalget er det samme når klassen krever alle tester;
  da sier den at CI kjører hele batteriet.
- Arbeidet er delt slik, så de samme testene ikke kjøres flere steder:

  | Hvem | Kjører | Kjører ikke |
  | --- | --- | --- |
  | Arbeidstråden | Testene endringene når (`test:berort`), typekontroll når typer, import eller oppsett er endret, og egen nettleserprøving ved UI-endringer | Hele batteriet |
  | CI | Alt klassen krever, på hver versjon av PR-en, også mot ekte Postgres | – |
  | PR-kontrolløren | Egne nye prøver der det gir uavhengig trygghet, og nettleserforløp der kontrollen krever det | Repoets og PR-ens tester om igjen når CI er grønn eller kjører for samme versjon |
  | Den nattlige kjøringen | Hele batteriet på `main`, kontrollen av testvalget og noen få nettleserforløp i testmiljøet | – |

- Ikke kjør hele testbatteriet (`npm test`) eller `npm run build` etter hver
  rettelse, heller ikke før PR-en er klar: CI kjører det klassen krever, på
  flere maskiner og raskere enn en lokal kjøring, og lokalt hoppes testene mot
  ekte Postgres uansett over. Kjør bygget når endringen kan påvirke det (typer,
  import, oppsett), og hele batteriet bare ved feilsøking på tvers av
  systemdeler.
- Nettleserkontroller og visuell kontroll gjelder som før
  ([qa-testmiljo.md](qa-testmiljo.md)); de er ikke en del av CI.

## PR-kontrolløren

Kontrolløren gjentar ikke CI: den kjører ikke testene CI alt har kjørt for
versjonen, og begynner ikke på en versjon der en påkrevd kontroll er rød
([pr-kontrollstandard.md](pr-kontrollstandard.md) §2). Den vurderer om klassen
og testvalget i sammendraget passer med endringen, om testene faktisk dekker
den, og kjører egne nye prøver der det gir uavhengig trygghet. Ser endringen mer
risikofylt ut enn klassen tilsier, krever den bredere kontroll: en fullstendig
kjøring på PR-grenen (Actions → «Fullstendig testkjøring» → Run workflow), og
en endring i reglene når klassen var feil.

## Fullstendige kjøringer

[`fullstendig-testkjoring.yml`](../.github/workflows/fullstendig-testkjoring.yml)
kjører hele batteriet hver natt på `main` og ellers ved behov på en hvilken som
helst gren. Den sporer hva testene leser fra disk
([`scripts/testspor.mjs`](../scripts/testspor.mjs)) og kontrollerer at
testvalget ville tatt med hver test for alt den leste
([`scripts/kontroller-testvalg.ts`](../scripts/kontroller-testvalg.ts)).
Feiler testene eller kontrollen på `main`, åpnes Issue-et «Fullstendig
testkjøring feiler på main» (eller det får en kommentar). Det rettes som en
vanlig oppgave: feilen selv, eller et hull i testvalget. Et hull rettes ved å
gjøre stien synlig som en streng i koden som leser den (for eksempel
`join(ROT, 'docs')`), eller med en regel i `klasser.ts`. Sporingen ser det
testprosessene og skriptene de starter leser, ikke det Vite-oppsettet leser
for å lage de virtuelle modulene; de følger testvalget gjennom
`VIRTUELLE_MODULER` i `testvalg.ts`. En streng med `*` i kode som leser fra
disk, leses som et mønster for filene den leser (`'**'` er hele repoet): skriv
ikke slike strenger for annet, for da velges testene som når fila, for hver
endret fil.

## Nattlig nettleserkontroll

Den samme arbeidsflyten kjører hver natt noen få nettleserkontroller i det
lokale testmiljøet ([qa-testmiljo.md](qa-testmiljo.md)): den bygde appen mot en
egen database i Docker, i en ekte nettleser. Det er det ingen av de andre
testene ser, og det holder skriptene i `src/__tests__/qa/` i live
(Peder 20.12.2026, #1081).

- **Forløpene** står i `NATTLIGE_FORLOP`
  ([`nettleserkontroll.ts`](../src/drift/nettleserkontroll.ts)): gruppechatten
  i sanntid (uten nettleser), innloggingen med engangskode, tekstskjemaet på en
  fagside, inngangen til personalkalenderen og forsidens kolonner. Forsiden
  fullførte den første lista (#1179). Lista er kort med vilje: et forløp tas
  inn når det har gått grønt lokalt og i Actions, og lista utvides videre
  først når den har stått grønn i noen uker. Forløpene deler databasen, så et
  forløp må tåle det forløpene foran har lagt igjen der; et forløp som ser på
  hva en bruker har (som forsiden), bruker en konto ingen andre forløp
  bruker.
- **Aldri mot produksjonen.** Forløpene starter det lokale miljøet selv, med
  syntetiske kontoer. Jobben har ingen hemmeligheter, og kjøreren
  ([`scripts/nettleserkontroll.ts`](../scripts/nettleserkontroll.ts)) gir ikke
  forløpene det som kunne valgt produksjonen (`QA_PRODUKSJON`, `APP_URL` og
  nøklene). Vernet i `testmiljo.ts` gjelder uendret.
- **Ustabile forløp gir ikke støy.** Et forløp som feiler, prøves én gang til.
  Går det grønt da, står det som ustabilt i sammendraget på kjøringen, og
  natten er grønn. Feiler det i begge forsøkene på `main`, er natten rød, og
  det følges opp i Issue-et «Fullstendig testkjøring feiler på main», som
  testene. Loggene og skjermbildene ligger da ved kjøringen i en uke.
- **Stopper ingenting.** Kontrollen er ikke en påkrevd kontroll på PR-er. Den
  kan kjøres på en gren med «Run workflow», og for hånd der Docker og
  Playwright finnes: `npm run nettleserkontroll`.
- Et forløp som ikke holder seg stabilt, tas ut av lista i en vanlig PR, med
  et Issue om årsaken; det rettes ikke ved å øke antall forsøk.

## Testserveren i CI

Testene av samtidige transaksjoner (`*.samtidighet.test.ts`) kjører mot ekte
Postgres 17, som CI starter for hver testdel
([`tester.yml`](../.github/workflows/tester.yml)). Serveren kastes etter
jobben, så den er satt til ikke å skrive synkront (`fsync`,
`synchronous_commit` og `full_page_writes` av). Låsene og transaksjonene
testene prøver, er de samme; det som faller bort, er ventingen på disk når
testene lager og sletter databaser. Sett aldri dette på en server med data som
skal tas vare på.

## Ustabile tester

En test som blir rød og så grønn på samme commit, sier ingenting om endringen
den stoppet: samme kode ga ulikt svar. Slike tester rettes; de kjøres ikke om
igjen automatisk, for det ville skjult ekte kappløp i appen.

Nattkjøringen skriver lista over dem
([`src/drift/ustabiletester.ts`](../src/drift/ustabiletester.ts)): hver jobb i
CI eller nattkjøringen som de siste 14 døgnene ble rød og senere grønn på
samme commit, med testene loggen melder som feilet. Lista står på kjøringen og
i Issue-et «Ustabile tester i CI», som skrives på nytt hver natt og lukkes når
lista er tom. Den er en oversikt, ikke en kontroll: den stopper ingenting.
En test som er rettet, står der til den siste røde kjøringen er eldre enn
14 døgn; les datoene.

De vanlige årsakene i komponenttestene, og hvordan testen skrives i stedet:

- **Testen ser etter noe appen gjør like etterpå.** Fokus som flyttes i neste
  bilde (`requestAnimationFrame`) eller i en effekt, er ikke flyttet når
  elementet først står på siden. Vent på det testen påstår
  (`await waitFor(() => expect(document.activeElement).toBe(…))`), eller på
  neste bilde før testen skriver i et felt; ellers kan flyttingen komme midt
  i skrivingen.
- **Ventegrensen.** `findBy*` og `waitFor` venter ti sekunder
  ([`hjelp/domventing.ts`](../src/__tests__/hjelp/domventing.ts)), ikke
  Testing Librarys ene, som en travel CI-maskin ikke alltid rekker. Sett ikke
  en kortere grense for å få en test til å gå fortere; en test som finner det
  den venter på, er ferdig like fort uansett.
- **Datoen.** Se «Datoene i testene» under.

## Delene testene fordeles på

Ventetiden på CI er tiden til den tregeste delen. Vitest deler derfor
testfilene etter varighet
([`deler.ts`](../src/drift/kontrollomfang/deler.ts), satt som `sequence.sequencer`
i `vite.config.ts`): de lengste først, hver til den delen som har minst fra
før. Vitest finner selv testfilene, så hver testfil kjøres i nøyaktig én del,
og antallet deler står ett sted (`DELER_FOR_ALLE`; den nattlige kjøringen
bruker det samme, og en test holder dem like).

Varighetene står i
[`testvarigheter.json`](../src/drift/kontrollomfang/testvarigheter.json). En
testfil som ikke står der, får medianen, så nye tester trenger ingen
oppføring. Blir delene ujevne (se varigheten per jobb i en fullstendig
kjøring), oppdateres fila fra en nattkjøring, som måler hver testfil sammen
med sporet:

```
gh run download <kjøring> --pattern 'testspor-*' --dir <mappe>
npm run testvarigheter -- <mappe>
```

Én testfil kan ikke deles på flere deler. Den lengste (i dag
`personal/endringshistorikk.db.test.ts`, om lag to minutter) setter derfor en
nedre grense for ventetiden, uansett antall deler. Blir en fil for lang, deles
den i flere filer med et felles oppsett, slik samtidighetstestene i Personal
er delt (`personal*.samtidighet.test.ts`, `hjelp/personalsamtidighet.ts`).

## Datoene i testene

Testene skal ikke avhenge av kalenderdatoen de kjøres på, uten at det er
meningen. Rene enhetstester bruker faste datoer der det er naturlig. Tester som
må regne fra «i dag», som databasetestene, regner fra databasens `i_dag`, og
helger og helligdager skal ikke kunne gi en annen test eller et annet utfall.

Personalkalenderens tester bruker de felles datofunksjonene i
[`src/__tests__/personal/arbeidsdager.ts`](../src/__tests__/personal/arbeidsdager.ts)
og lager ingen egne kopier. Registreringer fra ulike prøver skal ikke kunne
kollidere: prøver som kan påvirke hverandres data, får dager eller uker som
ikke overlapper (`dagfordeler`, `ukefordeler`), uker frem ligger innenfor året
seriene skrives for, og faste datoer, lange perioder og serier holdes av med
`holdAv`. Fordelingen prøves for jul, påske, mai og årsskifter i
`arbeidsdager.test.ts` med rene datoberegninger, ikke ved å kjøre
databasetestene for flere datoer.

Har en testfil mange prøver som trenger egne uker, får den en datoplan
(`datoplan`), som
[`periodeendring.datoplan.ts`](../src/__tests__/personal/periodeendring.datoplan.ts):
én linje per navngitt prøve med dagene den bruker og antall uker den trenger,
i grupper av prøver som kan påvirke hverandre. Databasetesten henter datoene
med navnet, og `arbeidsdager.test.ts` prøver den samme planen for hver
kalenderdag over flere år, så en ny prøve er med begge steder. Reserver bare
ukene prøven trenger, og gi den en egen gruppe når den ikke deler data med de
andre: at medarbeideren er en annen, er ikke nok når prøven tar vakter fra
andre eller endrer kladden eller publisert omfang.

## Testdatabasene

`nyDatabase()` bygger en database fra migrasjonene første gang for et grunnlag
og lagrer den i `node_modules/.cache/nanomol-testdatabaser/`; senere kall får
en egen kopi av den (under ett sekund i stedet for rundt fem). Nøkkelen er
innholdet i migrasjonene, byggekoden og PGlite-versjonen, så en endret
migrasjon gir alltid en ny bygging fra grunnen av. I CI er lageret tomt, så
hver kjøring bygger fra grunnen av minst én gang.
[`testdatabasekopi.test.ts`](../src/__tests__/testdatabasekopi.test.ts)
kontrollerer at en kopi er lik en database bygd fra grunnen av (struktur,
rettigheter, radsikkerhet, funksjoner, antall rader og innstillinger), og at
kopiene står hver for seg. Med `NANOMOL_TESTDATABASE_FRA_GRUNNEN=ja` bygges
hver database fra grunnen av, som før.

En testfil som setter opp et eget grunnlag (personer, grupper, brytere) og vil
gi hver test sin egen kopi av det, bruker
[`testkopier`](../src/__tests__/hjelp/testkopier.ts): `db = await kopier.neste()`
i `beforeEach`. En kopi tar rundt 0,7 s, så den som forrige test lot stå urørt
(testen leste bare, eller brukte ikke databasen), brukes om igjen. Databasen
avgjør det selv, ut fra transaksjonsnummeret og sekvensene, og økten
nullstilles; har testen skrevet noe, også i en transaksjon som ble rullet
tilbake, får neste test en ny kopi. Kall ikke `basis.clone()` i `beforeEach`.

## Endringer i testvalget

Testvalget, klassene og arbeidsflytene er en del av den påkrevde kontrollen.
En endring i dem er klasse sikkerhet (alle tester), og en endring som
innskrenker hva som kjøres, krever Peders ja før sammenslåing
([pr-kontrollstandard.md](pr-kontrollstandard.md) §7.1).
