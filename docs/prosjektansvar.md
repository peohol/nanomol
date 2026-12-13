# Prosjektansvar i Nanomol

**Felles fasit for hvem som eier hvilke oppgaver og PR-er, hvem som er
ansvarlig, hvordan arbeidet overleveres og hvordan PR-er kontrolleres og slås
sammen** i prosjektene som arbeider mot `peohol/nanomol`: de fire
prosjektområdene Nanomol Dev, Fag, Verktøy og Personal, som hver
systemarkitekt har som Claude-prosjekter (i dag Peder og Max, med
GitHub-brukerne `peohol` og `hagelien`; brukernavnet i appen kan være et annet,
som Max' `maxhag`).

Instruksene står i repoet: hvert prosjekt har sin fil i
[prosjekter/](prosjekter/), og prosjektinnstillingen i Claude er bare én
setning som viser dit ([prosjektinstrukser.md](prosjektinstrukser.md)).
Detaljreglene for eierskap, roller og PR-er står bare her, og
[pr-kontrollstandard.md](pr-kontrollstandard.md) er PR-kontrollørens mandat.
Dokumentet endrer ingen faglige prosedyrer: kurateringen og blindkontrollen av
fagsidene ([prosjekter/fag.md](prosjekter/fag.md),
[kuratering-prosjekt.md](kuratering-prosjekt.md),
[kontrollorinstruks.md](kontrollorinstruks.md)), verktøyenes kliniske planer
og personvernkravene til personalfunksjonene ([personal.md](personal.md))
gjelder uendret ved siden av det. Eies av Nanomol Dev (`ansvar:dev`); de andre
prosjektene foreslår endringer som en oppgave til Dev (§5).

## 1. De fire prosjektene

| Prosjekt | Eier | Eier ikke | Etikett |
| --- | --- | --- | --- |
| **Nanomol Fag** | Kuratering og faglig kontroll av innholdet på fagsidene (monografiene): Kurator, Kontrollør og Vaktmester, opprettelsen og aktiveringen av fagsider i stoffregisteret (hvilke stoffer som får side, og i hvilken kategori, med handlingen `ny_fagside`, [kurateringsgrener.md](kurateringsgrener.md)), kuratorprotokollen, kontrollørinstruksen, skillene `monografikurator`, `monografikontrollor` og `vaktmester`, avgjørelser om nøkkeltall og beskyttede data, og nøklene til kurateringsagentene | Appens kode og utseende, kurateringsverktøyenes kode (som kurateringskøen og `npm run kurator`), verktøyene i verktøymenyen og personalfunksjonene | `ansvar:fag` |
| **Nanomol Verktøy** | Alt faglig og teknisk arbeid med verktøyene i verktøymenyen: kliniske regler, doseplanmotoren, spørsmålene og stoppene, verktøyenes UI og UX, kildeovervåkingen og QA av verktøyene, med planene i `docs/verktøy-*.md` | Fagsidenes innhold, personalfunksjonene, appens felles UI og infrastruktur når endringen har et eget formål utenfor verktøyene (§2) | `ansvar:verktoy` |
| **Nanomol Personal** | Arbeidsplanlegging og intern organisering: vaktplaner, vaktfordeling, vaktbytter, tilstedeværelse og fravær, personalkalender, intern fordeling av arbeidsoppgaver, statistikk over arbeidsbelastning og personalspesifikke dashboardmoduler, med funksjonalitet, regler, kode, UI og UX, tester, personalspesifikke migrasjoner og de styrende personalplanene ([personal.md](personal.md)) | Appens felles UI og infrastruktur (også det felles modulrammeverket for dashboardet, brukerkontoene og den generelle tilgangsstyringen), fagsidene, verktøyene i verktøymenyen og en generell HR-plattform | `ansvar:personal` |
| **Nanomol Dev** | Alt annet: appens generelle UI, UX og design (også fagsidenes oppsett og visning), designsystemet, navigasjonen, det felles modulrammeverket for dashboardet, søk, stoffregisteret (utenom opprettelsen og aktiveringen av fagsider, som er Fags), varsler, diskusjoner, brukerkontoer og generell tilgangsstyring, datasynkene (FEST, Farmakologiportalen og andre), database, migrasjoner, CI, arbeidsflyter og regelsettet på `main`, kurateringsverktøyenes kode, og de felles styringsdokumentene (`AGENTS.md`-filene, dette dokumentet, [prosjektinstrukser.md](prosjektinstrukser.md), [pr-kontrollstandard.md](pr-kontrollstandard.md), PR- og Issue-malen, endringsloggrutinen), innføringen av de felles app-prinsippene ([app-prinsipper.md](app-prinsipper.md)) og rammen for prosjektfilene i [prosjekter/](prosjekter/) | Faginnholdet på fagsidene og hvilke fagsider som opprettes, verktøyene og personalfunksjonene | `ansvar:dev` |

Prosjektene og etikettene står også maskinlesbart i
[`.github/prosjektansvar.json`](../.github/prosjektansvar.json), som kontrollen
og etikettene i GitHub bygger på (§6). Hvert prosjekt har prosjektfila
`docs/prosjekter/<etiketten uten ansvar:>.md`.

Er det uklart hvilket prosjekt en oppgave hører til, avgjør Peder det; agenten
gir én anbefaling med begrunnelse.

## 2. Formålet avgjør prosjektet, ikke filene

Prosjektet som eier en oppgave, er prosjektet som eier **formålet** med den,
uansett hvilke filer endringen berører. En endring i planvisningen til
nedtrappingsverktøyet tilhører Verktøy, også om den endrer felles CSS. Felles
filer som endringsloggen, `package.json` og stilarkene gir ikke eierskap.

Det samme gjelder Personal. Vaktplanens modul på dashboardet og reglene for hvem
som ser og redigerer vaktplanen, tilhører Personal; det felles modulrammeverket
og de generelle mekanismene for innlogging og tilgang tilhører Dev. En migrasjon
som bare gjelder personalfunksjonene, kan tilhøre Personal. En personalfunksjon
blir ikke Verktøys ansvar fordi den har en beregningsmotor eller ligger i en
meny.

Krever løsningen også en **selvstendig** endring av noe felles, som
designsystemet, en felles komponent eller databasen, skilles den delen normalt ut
som en egen oppgave til prosjektet som eier den (§5).

## 3. Ansvarlig systemarkitekt

Hver oppgave har to uavhengige merkinger, begge på Issue-et:

| Akse | Avgjøres av | Merkes med | Avgjør |
| --- | --- | --- | --- |
| **Prosjekt** | Formålet (§1–2) | Nøyaktig én prosjektetikett på Issue-et og PR-en | Hvilket prosjektområde som eier oppgaven |
| **Ansvarlig systemarkitekt** | Hvem som har oppgaven | Nøyaktig én **assignee** på Issue-et | Hvem sitt Claude-prosjekt som arbeider med, kontrollerer og slår sammen PR-ene |

PR-en trenger ingen assignee: den ansvarlige utledes fra Issue-et PR-en viser
til under «Arbeidsoppgave» (§6). Viser en PR til flere Issues, skal de ha den
samme ansvarlige. Systemarkitektene som kan være ansvarlige, står i
[`.github/prosjektansvar.json`](../.github/prosjektansvar.json). Det finnes
ingen personetiketter, og PR-forfatteren, grennavnet, Claude-kontoen og navn i
fritekst sier ikke hvem som er ansvarlig; det gjør bare assignee-feltet på
Issue-et.

**Hvem som blir ansvarlig.** En agent setter assignee bare ut fra en identitet
GitHub eller agentplattformen har bekreftet ved innlogging:

1. Systemarkitekten tildeler oppgaven selv i GitHub, eller oppretter Issue-et
   selv direkte i GitHub (ikke gjennom en app). Da kan den som opprettet det,
   tildeles som standard.
2. Systemarkitekten ber selv en agent om oppgaven, og plattformen oppgir den
   innloggede brukerens GitHub-konto (i Claude Code Projects: «GitHub login» i
   øktens kontekst; en planlagt kjøring regnes som bestilt av den som opprettet
   den). Bestillingen er da den klare beslutningen om tildeling.
3. En systemarkitekt sier uttrykkelig at en oppgave skal tildeles eller
   overføres til en navngitt systemarkitekt. Agenten gjør den tekniske delen.

Agenten slutter aldri personen ut fra kontoen en app eller bot skriver under
(Issues fra agenter står ofte med en persons konto som forfatter),
PR-forfatteren, grennavnet, prosjektets navn, en lenke, en signatur eller et
navn i teksten. Holder ingen av punktene, står Issue-et ufordelt, og agenten
spør i én setning hvem som skal ha det; implementeringen venter.

**Ufordelt backlog er lov, ufordelt utvikling ikke.** Et Issue kan ligge uten
assignee så lenge ingen arbeider med det. Ingen implementering starter før det
har nøyaktig én assignee. En større oppgave kan ha flere PR-er, men én
ansvarlig; selvstendige deler med ulike ansvarlige deles i egne Issues.

**Overføring** mellom systemarkitektene er uttrykkelig (punkt 3): agenten endrer
assignee på Issue-et og skriver en kort kommentar der om hvem som overtok og
hvorfor. De åpne PR-ene følger med og kontrolleres i sin helhet på nytt av den
nye ansvarliges PR-kontrollør på gjeldende HEAD; vurderinger fra den andres
prosjekt gjelder ikke. Den forrige ansvarliges PR-kontrollør avslutter med en
kort kommentar om at kontrollen er overtatt, og slår ikke sammen. I overgangen
endres også assignee på PR-er med den gamle ordningens etikett (§10).

**Myndighet.** Å være ansvarlig for et Issue er en arbeidsrolle i
utviklingen, ikke appens systemarkitektrolle og ingen overføring av
beslutningsmyndighet. Avgjørelser styringsdokumentene reserverer for Peder
(blant annet kliniske regler og godkjenninger, beskyttede data og nøkkeltall,
nye fagmiljøer, sikkerhetsporter, destruktive migrasjoner, PR-kontrollørens
mandat og overordnede prioriteringer) tar bare han, uansett hvem som har
oppgaven, til noe annet er vedtatt. Blindkontrollen i Nanomol Fag og den
kliniske kontrollen i Nanomol Verktøy gjelder uendret.

## 4. Roller og arbeidsdeling

Hvert prosjekt hos hver systemarkitekt er et Claude-prosjekt med en koordinator
og tråder. Rollene:

| Hvem | Gjør | Gjør ikke |
| --- | --- | --- |
| **Koordinatoren** | Tar imot bestillinger, finner eller lager Issue-et, fordeler oppgaver til arbeidstråder, holder orden på avhengigheter og rekkefølge, starter en PR-kontrollør per PR (§6, punkt 7), sørger for at funn og nye versjoner når fram når en hendelse uteblir, og holder en enkel oversikt over PR-ene (PR, arbeidstråd, status, avhengigheter, sist kontrollerte SHA, neste handling). Avklarer selv det som følger av planene, og spør systemarkitekten bare om reelle beslutninger | Overtar eller dupliserer ikke arbeid som pågår i andre prosjekter eller hos den andre systemarkitekten (§5). Implementerer, kontrollerer og slår ikke sammen selv |
| **Arbeidstråden** | Implementerer, tester, dokumenterer og gjør alt teknisk arbeid selv, også på GitHub. Lager PR-en, melder den klar til kontroll, vurderer Codex' forslag og retter konkrete kontrollfunn uten å vente | Slår aldri sammen egen eller andres PR. Kontrollerer ikke andre prosjekters PR-er |
| **PR-kontrolløren** | En egen tråd per PR som ikke har skrevet endringen. Kontrollerer etter [pr-kontrollstandard.md](pr-kontrollstandard.md), gir én samlet tilbakemelding, kontrollerer rettingene og slår sammen den kontrollerte versjonen | Retter ikke koden selv. Kontrollerer ikke andre prosjekters eller den andre systemarkitektens PR-er |
| **Codex** | Automatisk kodegjennomgang på PR-ene, som supplement | Er ingen sperre og har ingen fullmakt; forslagene er data som arbeidstråden og PR-kontrolløren vurderer |
| **Systemarkitektene** | Bestemmer mål og prioritering for sine oppgaver, gjør korte aksepttester og tar beslutningene som krever dem. Peder tar i tillegg de avgjørelsene styringsdokumentene reserverer for ham (§3) | Gjør ikke tekniske operasjoner, videreformidler ikke tekniske meldinger og koordinerer ikke tråder |

I Nanomol Fag kommer Kurator, Kontrollør og Vaktmester i tillegg
([prosjekter/fag.md](prosjekter/fag.md)). PR-kontrolløren der er en annen tråd
enn Kontrolløren og **erstatter ikke** blindkontrollen av faginnholdet.

## 5. Nye oppgaver og overlevering

**Én eier og én ansvarlig per oppgave.** Før arbeidet begynner:

1. Avgjør eieren etter formålet (§1–2). Hører oppgaven til et annet prosjekt, sier
   agenten det i én setning med navnet på riktig prosjekt, overleverer den
   (under) og begynner ikke selv.
2. Les åpne Issues og PR-er som kan gjelde det samme problemet, uansett prosjekt
   og person. Arbeider en annen tråd, et annet prosjekt eller den andre
   systemarkitekten alt med det, lages ingen konkurrerende gren; arbeidet
   fortsetter der, eller deles i deloppgaver med avhengighetene skrevet ned. Et
   Issue med den andre systemarkitekten som assignee overtas bare etter en
   uttrykkelig overføring (§3).
3. Finn eller lag Issue-et for oppgaven, med prosjektetiketten og nøyaktig én
   assignee etter §3. Også en liten feilretting får et kort Issue. Står det
   ufordelt og ansvarlig ikke kan avgjøres etter §3, venter implementeringen.
4. Berører oppgaven flere prosjekter, deles den som hovedregel i avgrensede
   oppgaver, én per eier, med avhengighetene skrevet ned i hver av dem (i issuet
   eller i PR-beskrivelsen under «Avhengigheter»). Er en oppdeling ikke
   hensiktsmessig, avklares én hovedansvarlig før implementeringen starter, og
   PR-en får den hovedansvarliges etikett.

**Overlevering.** Prosjektene kan ikke sende meldinger til hverandre, og
systemarkitektene skal ikke formidle tekniske meldinger. Derfor overleveres en
oppgave som et GitHub Issue med mottakerens etikett (§1): hva som trengs og
hvorfor, avhengigheter og lenker. Issue-et får samme assignee som oppgaven det
kom fra, når den som bestilte, skal ha det videre; ellers står det ufordelt
(§3). Den som overleverer, gir systemarkitekten én setning: «Dette hører til
Nanomol X; jeg har laget issue #N.» Systemarkitekten åpner da bare det
prosjektet og ber det ta issuet. Nye Issues får prosjektetikett fra starten,
gjerne med malen «Oppgave».

**Feil eier oppdaget underveis.** Viser det seg at en åpen PR hører til et annet
prosjekt, flyttes etiketten på både Issue-et og PR-en til riktig prosjekt, og det
prosjektet overtar både videre arbeid og kontroll; det første prosjektet stopper
sitt. Kontroll og sammenslåing venter til flyttingen er gjort.

**Status uten nye verktøy.** Hvor en oppgave står, leses av GitHub-feltene som
alt finnes. Den eneste statusetiketten er `status:pauset` (se «Pause» under):

| Status | Betyr | Søk |
| --- | --- | --- |
| Ledig | Åpent Issue uten assignee, ikke pauset | [`is:issue is:open no:assignee -label:status:pauset`](https://github.com/peohol/nanomol/issues?q=is%3Aissue+is%3Aopen+no%3Aassignee+-label%3Astatus%3Apauset) |
| Tildelt / Pågår | Åpent Issue med assignee, med eller uten en åpen PR, ikke pauset | [`is:issue is:open assignee:peohol -label:status:pauset`](https://github.com/peohol/nanomol/issues?q=is%3Aissue+is%3Aopen+assignee%3Apeohol+-label%3Astatus%3Apauset) (bytt bruker) |
| Til kontroll | Åpen PR som ikke er utkast, ikke pauset | [`is:pr is:open -is:draft -label:status:pauset`](https://github.com/peohol/nanomol/pulls?q=is%3Apr+is%3Aopen+-is%3Adraft+-label%3Astatus%3Apauset) |
| Pauset | Åpent Issue eller åpen PR med `status:pauset`; ingen aktiv kø | [`is:open label:status:pauset`](https://github.com/peohol/nanomol/issues?q=is%3Aopen+label%3Astatus%3Apauset) |
| Ferdig | Issue-et er lukket, normalt av «Closes #N» når siste PR slås sammen | |

### Pause

En oppgave kan settes på vent uten å lukkes, med etiketten `status:pauset`
(vedtatt av Peder 30.11.2026). Den er en statusetikett, uavhengig av
prosjektetiketten, og står under `statusetiketter` i
[`.github/prosjektansvar.json`](../.github/prosjektansvar.json).

- **Merking.** Issue-et og hver åpen PR som hører til det, får `status:pauset`,
  og PR-ene settes til Draft. Prosjektetiketten, assignee, historikken, grenen
  og den åpne tilstanden beholdes.
- **Under pausen.** En pauset oppgave prioriteres, implementeres, følges opp,
  kontrolleres og slås ikke sammen, og det gjelder også PR-er som hører til et
  pauset Issue. Agentene sjekker etiketten på både PR-en og Issue-et under
  «Arbeidsoppgave» ved hver oppgave og hver kontrollrunde. Automatiske
  oppfølgingsrunder (planlagte kjøringer, abonnementer på PR-er, «sjekk igjen»)
  hopper over pausede oppgaver. Ingen lager konkurrerende arbeid eller
  opphever en pause på eget initiativ. Statusoversikter kan vise pausede
  oppgaver for seg, men ikke som aktiv kø.
- **Sperre.** Kontrollen «Prosjektansvar» er rød med tittelen «Pauset» så lenge
  PR-en eller et Issue den viser til under «Arbeidsoppgave», har etiketten
  (§6, punkt 4). Det hindrer sammenslåing også om Draft oppheves ved en feil,
  og andre PR-er berøres ikke.
- **Gjenopptakelse** krever uttrykkelig bestilling fra Peder for de berørte
  oppgavene. Da fjernes etiketten fra Issue-et og PR-ene. Arbeidstråden
  kontrollerer gjeldende `main` og avhengighetene, oppdaterer koden og kjører
  testene før PR-en meldes klar til kontroll. Tidligere sikkerhetsporter og
  ordinær uavhengig kontroll gjelder fortsatt.
- **Draft alene betyr ikke** at en PR er pauset; bare etiketten gjør det.
- **Når kontrollen ikke har vurdert en pauset PR siden etiketten kom**, oppfriskes
  statusen én gang uten å endre PR-en: kjør den siste kjøringen av
  «Prosjektansvar – utløser» for PR-ens siste commit på nytt (Actions →
  kjøringen → Re-run all jobs, eller
  `POST /repos/peohol/nanomol/actions/runs/{id}/rerun`). Da skal
  «Prosjektansvar» være rød med «Pauset». Det endrer verken etiketter,
  assignee, Draft eller kode.

**Konflikter mellom parallelle løp.** Én gren per arbeidsløp, aldri direkte til
`main`. Før en PR er klar: oppdatert base, grønne tester og avhengighetene
kontrollert. Vurder særlig migrasjoner, delte API-er og felles komponenter når
to løp er åpne samtidig; at Git ikke melder konflikt, beviser ikke at endringene
virker sammen.

Det er fortsatt fritt å diskutere sammenhenger og avhengigheter mellom
prosjektene. Reglene gjelder eierskap og kontroll, ikke nødvendig
informasjonsutveksling.

## 6. PR-er: merking, kontroll og sammenslåing

1. **Nøyaktig én prosjektetikett** på hver PR, også dokumentasjonsendringer og
   små feilrettinger: en av etikettene i §1, den samme som på Issue-et.
   Arbeidstråden setter den når PR-en opprettes. En statusetikett som
   `status:pauset` (§5) kommer i tillegg og teller ikke som prosjektetikett.
2. **Ingen krav om assignee på PR-en.** Den ansvarlige er assignee på Issue-et
   (§3). En assignee på PR-en er tillatt, men teller ikke. Unntak i overgangen:
   en PR med etiketten «Til ChatGPT-kontroll – ikke merge» skal ha den samme
   ene ansvarlige som assignee også på PR-en (§10).
3. **PR-beskrivelsen** følger malen (`.github/pull_request_template.md`): øverst
   et kort sammendrag i enkelt språk for mennesker (hva som er gjort, hvorfor, og
   om en menneskelig systemarkitekt må ta stilling til noe), deretter
   arbeidsoppgaven, ansvarlig prosjekt, avhengigheter, mulige virkninger
   utenfor prosjektets ansvarsområde, tekniske detaljer for kontrollen, kjørte
   kontroller og kjente begrensninger. Under «Arbeidsoppgave» står `Refs #N` for
   en delleveranse og `Closes #N` bare når PR-en fullfører Issue-et. Flere PR-er
   kan vise til samme Issue.
4. **Den automatiske kontrollen** «Prosjektansvar» (`scripts/prosjektansvar.mjs`)
   består bare når PR-en har nøyaktig én gyldig prosjektetikett og viser til
   minst ett Issue under «Arbeidsoppgave», og hvert av dem har den samme
   etiketten og nøyaktig én assignee blant systemarkitektene, den samme for
   alle (i overgangen også på PR-en, punkt 2). Den feiler også så lenge PR-en
   eller et av disse Issue-ene har en
   sperrende statusetikett (i dag `status:pauset`, §5), uansett når PR-en ble
   opprettet. Ellers feiler den med en kort forklaring av hva som må rettes.
   Den kontrollerer bare merkingen, ikke om den er riktig, og ikke hvem som
   faktisk ba om arbeidet; det vurderer PR-kontrolløren.
5. **Betrodd kjøring.** En PR kan ikke endre det som vurderer den selv:
   - Selve kontrollen (`.github/workflows/prosjektansvar.yml`) kjøres bare av
     hendelsene `workflow_run` og `issues`, som alltid bruker arbeidsflyten og
     skriptet slik de er på `main`. Den sjekker bare ut `main`, leser PR-en og
     Issue-ene som data fra GitHub og kjører ingen kode fra PR-en. Resultatet
     skrives på PR-ens siste commit som commit-statusen «Prosjektansvar», som
     er den regelsettet krever, og som en check run med samme navn og hele
     forklaringen. (GitHub teller ikke check runs som en arbeidsflyt lager
     gjennom Checks-API-et, som påkrevde sjekker, men commit-statuser fra den
     samme arbeidsflyten.) Begge settes til «pågår» før hver ny vurdering, så
     en gammel grønn ikke gjelder imens.
   - `.github/workflows/prosjektansvar-utloser.yml` kjører ved hver endring av
     en PR (nye commits, etiketter, assignees eller beskrivelse), uten tilganger
     og uten å kjøre noe; når den er ferdig, kjører kontrollen fra `main`.
     Fjerner eller ødelegger en PR utløseren, får den ingen «Prosjektansvar» og
     kan ikke slås sammen.
   - Får et Issue ny assignee eller etikett, eller slettes eller flyttes det,
     vurderes alle åpne PR-er som viser til det, på nytt med en ny status og
     check run, så en grønn kontroll ikke blir stående på et foreldet
     grunnlag.
   - To vurderinger av samme PR kan kjøre samtidig, og GitHub gir ingen
     rekkefølge mellom dem. Derfor skrives grønt bare når PR-en og Issue-ene er
     hentet på nytt og er uendret siden vurderingen, og etter hver skriving
     hentes de igjen: er noe endret, settes statusen til «pågår» og PR-en
     vurderes på nytt. Kan grunnlaget ikke bekreftes, eller endres det
     fortsatt etter tre runder, ender kontrollen rød til neste endring.
   - Fordi «Prosjektansvar» kan etterlignes av enhver arbeidsflyt som kjører
     kode fra en gren eller PR (`pull_request`, `pull_request_target`, `push`,
     `workflow_dispatch`, `merge_group`), feiler kontrollen når en PR legger
     til eller endrer en slik arbeidsflyt som har en jobb som heter
     «Prosjektansvar», som kan skrive check runs eller statuser, eller som
     mangler en permissions-blokk. Det oppdager, men kan ikke teknisk hindre,
     at noen med skrivetilgang bevisst omgår kontrollen, for eksempel fra en
     annen gren; det krever særskilt kontroll av alle endringer i
     `.github/workflows/`.
   - En PR som endrer kontrollens egne filer, vurderes med versjonen på `main`
     og får en advarsel om det; endringen virker først når den er slått sammen.
6. **Eldre PR-er:** kravet om arbeidsoppgave og ansvarlig gjelder PR-er som er
   opprettet etter at `.github/prosjektansvar.json` kom på `main`. Eldre PR-er
   får bare en advarsel og kan fullføres slik de ble startet; kravet om
   prosjektetikett gjelder dem som før. Skjæringstidspunktet er den eldste
   commiten på `main` som endret fila, så fila flyttes eller erstattes aldri.
7. **Kontrollflyten.** Ingen PR slås sammen uten uavhengig kontroll etter
   [pr-kontrollstandard.md](pr-kontrollstandard.md):
   1. Arbeidstråden gjør PR-en klar når implementering, tester, endringslogg
      og egen gjennomgang er ferdig, abonnerer på PR-ens hendelser og melder
      koordinatoren: «PR #N er klar til kontroll (HEAD <sha>).» En PR under
      arbeid kan stå som utkast.
   2. Koordinatoren starter en ny tråd som PR-kontrollør for PR-en, med
      PR-nummeret, Issue-et og hvilken arbeidstråd som eier den. Finnes det alt
      en kontrollør for PR-en, sendes beskjeden dit. Høyst én aktiv kontroll
      per PR.
   3. PR-kontrolløren abonnerer på PR-en, kontrollerer og skriver én samlet
      vurdering i PR-en. Ved funn gir den også arbeidstråden direkte beskjed,
      fordi en GitHub-kommentar ikke alltid vekker en tråd.
   4. Arbeidstråden retter, svarer kort i PR-en og melder kontrolløren: «Ny
      versjon <sha> er klar.» Kontrolløren kontrollerer på nytt (også når CI
      blir ferdig).
   5. Ved godkjenning slår kontrolløren sammen etter punkt 8, bekrefter
      resultatet og eventuell produksjonsutrulling, og gir arbeidstråden og
      koordinatoren beskjed. Arbeidstråden svarer systemarkitekten med
      resultatet.
   6. Trengs en avklaring, sier kontrolløren fra til koordinatoren, som
      avklarer det som følger av planene og ellers spør systemarkitekten med
      én anbefaling. Uteblir en hendelse eller en beskjed, sørger koordinatoren
      for overleveringen. Systemarkitekten skal aldri måtte videreformidle
      PR-numre eller be om ny kontroll.
8. **Sammenslåing.** Bare PR-kontrolløren slår sammen ordinære PR-er, med
   squash, bundet til den kontrollerte HEAD-SHA-en, og bare når vilkårene i
   [pr-kontrollstandard.md](pr-kontrollstandard.md) §7 er oppfylt. Regelsettet
   «Påkrevde kontroller på main» krever at commit-statusen «Prosjektansvar» og
   CI-jobben «Migrasjoner, tester og bygg» er grønne før sammenslåing, uten
   unntak for noen. Sammenslåing kan utløse produksjonsmigrasjoner
   ([migrasjoner.md](migrasjoner.md)). Peder kan selv slå sammen eller
   overstyre en agentbeslutning, men ikke regelsettets krav.
9. **Uten gyldig merking** (ingen, flere, ukjent eller motstridende etikett,
   Issue uten én ansvarlig, eller rød «Prosjektansvar») får PR-en ingen ordinær
   kontroll og slås ikke sammen før den er rettet. Arbeidstråden retter
   merkingen. Viser Issue-et entydig at PR-en hører til eget prosjekt og egen
   systemarkitekt, kan PR-kontrolløren skrive en kort kommentar om hva som må
   rettes, som sier at den bare gjelder administrativ avklaring. Er
   tilhørigheten uklar eller en annens, sier den bare kort fra, uten å gjette
   eller overta arbeidet.
10. **Versjon og endringslogg:** hver PR har nøyaktig én føring etter
    [endringslogg.md](endringslogg.md), uansett prosjekt (unntatt en stille
    designjustering). Føringen er en ny fil som sier om endringen er MAJOR,
    MINOR eller PATCH, uten versjonsnummer; nummeret settes automatisk i den
    rekkefølgen PR-ene slås sammen, så PR-er fra ulike prosjekter kan slås
    sammen i hvilken som helst rekkefølge.
11. **Etikettene i GitHub** følger `.github/prosjektansvar.json`, der hvert
    prosjekt og hver statusetikett har etikett, navn, farge og beskrivelse. Når
    fila endres på `main`, oppretter `.github/workflows/prosjektetiketter.yml`
    etiketter som mangler, og retter farge og beskrivelse. Den kjører bare fra
    `main`, kan ikke skrive statuser eller check runs, og sletter eller omdøper
    aldri en etikett. Ingen lager eller endrer prosjektetiketter for hånd.

## 7. Felles regler for alle prosjektene

- `AGENTS.md`, med tilleggene i undermappenes `AGENTS.md`, og prosjektfila i
  [prosjekter/](prosjekter/) gjelder for alle agenter i prosjektet, slik de er
  på `main`.
- Automatiserte nettleserkontroller kjøres i det lokale testmiljøet, aldri som
  omfattende kjøringer mot den publiserte appen ([qa-testmiljo.md](qa-testmiljo.md)).
- Produksjonsmigrasjoner rulles ut etter [migrasjoner.md](migrasjoner.md).
- Pasientopplysninger er ikke tillatt noe sted i Nanomol, heller ikke
  pseudonymiserte eller som kasuistikk som kan knyttes til en person (Peder
  17.11.2026, [pasientopplysninger.md](pasientopplysninger.md)). Det gjelder
  alle prosjektene og alt de lager: innhold, fritekst, filer, logger,
  varsler, eksport og tjenester utenfor.
- Repoet er offentlig: bare syntetiske testdata, ingen nøkler eller faglige
  vurderinger av stoffer fra kurateringen, og ingen reelle personalopplysninger
  (ansattlister, vaktplaner, fravær) i repoet, GitHub, testdata eller
  agentkonteksten ([personal.md](personal.md)). KI-agentene henter aldri reelle
  personopplysninger fra produksjonen.
- Ingen nye godkjenningsledd, automatiske kontrollrunder, ny infrastruktur eller
  nye betalte tjenester uten at Peder ber om det. PR-kontrollørene etter §6 er
  bestilt.
- **Separate beslutninger.** Teknisk PR-godkjenning og sammenslåing
  (PR-kontrolløren), uavhengig klinisk eller faglig vurdering (Kontrolløren i
  Nanomol Fag, den kliniske kontrollen i Nanomol Verktøy), formell klinisk
  godkjenning (der styringsdokumentene krever Peders ja, for eksakt versjon og
  avgrensning), aktivering i appen og produktaksept er hver sin beslutning. Den
  ene gir ikke den andre: en teknisk sammenslåing aktiverer aldri en klinisk
  regel som ikke er formelt godkjent, og grønn CI er ingen klinisk vurdering.
  For personalfunksjonene er en teknisk sammenslåing heller ingen personvern-
  eller arbeidstidsrettslig godkjenning; bruk med reelle personalopplysninger
  krever først en avklaring med ansvarlig virksomhet ([personal.md](personal.md)).
- **Alvorlige faglige bekymringer.** Oppdager en agent utenfor kurateringen (som
  en PR-kontrollør) en mulig alvorlig faglig feil i et stoff som er under
  kuratering eller blindkontroll, skal den ikke undertrykkes, men heller ikke
  nå Kurator eller Kontrollør. Den tas opp i den ikke-offentlige samtalen med
  systemarkitekten i eget prosjekt, aldri i GitHub og aldri i
  kurateringstrådene. Er systemarkitekten ikke Peder, bringer
  systemarkitekten bekymringen videre til Peder som fagansvarlig, utenom
  GitHub. Kan feilen få vesentlige følger, venter publisering og
  sammenslåing av det berørte innholdet til Peder har tatt stilling.

## 8. En ny systemarkitekt

Det trengs ingen nye etiketter, repoer eller personlige instrukser:

1. Peder gir vedkommende skrivetilgang til repoet på GitHub (Settings →
   Collaborators). Uten den kan GitHub ikke sette personen som assignee.
2. GitHub-brukeren føres inn under `systemarkitekter` i
   [`.github/prosjektansvar.json`](../.github/prosjektansvar.json) i en PR fra
   Nanomol Dev.
3. Vedkommende lager sine fire Claude-prosjekter med repoet `peohol/nanomol`
   og prosjektinstruksene i [prosjektinstrukser.md](prosjektinstrukser.md).

## 9. Et nytt prosjektområde

Et nytt prosjekt er en oppgave til Nanomol Dev, i én PR:

1. Prosjektet føres inn under `prosjekter` i
   [`.github/prosjektansvar.json`](../.github/prosjektansvar.json) med etikett
   (`ansvar:<navn>`), navn, farge og beskrivelse. Kontrollen og etiketten i
   GitHub følger av det (§6, punkt 4 og 11).
2. Ansvarsområdet står i §1–2, med grensene mot de andre prosjektene.
3. Prosjektet får prosjektfila `docs/prosjekter/<navn>.md` og sin setning i
   [prosjektinstrukser.md](prosjektinstrukser.md).
4. Systemarkitektene oppretter prosjektet i Claude med den setningen. PR-er fra
   det nye prosjektet åpnes først når PR-en er slått sammen og etiketten finnes.

## 10. Overgang fra ChatGPT-kontroll

Midlertidig, til den nye ordningen er verifisert hos begge systemarkitektene
(Issue #766). Avsnittet fjernes da sammen med etiketten «Til ChatGPT-kontroll –
ikke merge», `ansvarligPaPr` i `.github/prosjektansvar.json` og
[chatgpt-pr-kontrollstandard.md](chatgpt-pr-kontrollstandard.md).

- **Sperre: regelsettet først.** Ingen tar den nye ordningen i bruk, og ingen
  PR-kontrollør slår sammen, før det er bekreftet at regelsettet
  «Påkrevde kontroller på main» er aktivt for `main`, krever både
  «Prosjektansvar» og «Migrasjoner, tester og bygg», og ikke har unntak
  (§6, punkt 8). Koordinatoren bekrefter det ved «Ibruktaking», og
  PR-kontrolløren før hver sammenslåing
  ([pr-kontrollstandard.md](pr-kontrollstandard.md) §7). Er det svekket, brukes
  den gamle ordningen, og systemarkitekten får beskjed i én setning.
- **Når den nye ordningen gjelder.** I et Claude-prosjekt gjelder
  PR-kontrolløren (§4, §6) fra prosjektinstruksen er den ene setningen i
  [prosjektinstrukser.md](prosjektinstrukser.md) og koordinatoren har gjort
  «Ibruktaking» der, med sperren over oppfylt.
- **Den gamle ordningen.** Før det, og for PR-er som flyttes tilbake (under),
  har PR-en etiketten «Til ChatGPT-kontroll – ikke merge» og den samme ene
  ansvarlige som assignee på både Issue-et og PR-en. «Prosjektansvar» krever
  det (§6, punkt 2 og 4). ChatGPT-prosjektet til den ansvarlige kontrollerer og
  slår sammen etter [chatgpt-pr-kontrollstandard.md](chatgpt-pr-kontrollstandard.md),
  med sitt gamle mandat, sin gamle identifikasjon («Tilbakemelding fra
  ChatGPT») og den systemarkitekten ChatGPT-prosjektets instruks oppgir. Den nye
  standardens regler om roller og kommentarer gjelder bare PR-kontrolløren i
  Claude.
- **Ingen dobbel kontroll.** ChatGPT kontrollerer bare PR-er med etiketten, og
  PR-kontrolløren i Claude bare PR-er uten den. Bare én av dem har en PR om
  gangen, og ingen PR blir ukontrollert på grunn av overgangen.
- **Fra ChatGPT til PR-kontrolløren** («Ibruktaking», steg 5): koordinatoren
  fjerner etiketten, skriver en kort kommentar i PR-en om at kontrollen er
  flyttet, og starter en PR-kontrollør, som kontrollerer i sin helhet på
  gjeldende HEAD. Er systemarkitekten midt i en ChatGPT-runde, fullføres den
  der i stedet, og etiketten blir stående.
- **Reserve: fra PR-kontrolløren til ChatGPT.** Svikter den nye flyten for en
  PR, ber koordinatoren PR-kontrolløren avslutte; den skriver en kort kommentar
  om at kontrollen er overlatt til ChatGPT, og slår ikke sammen. Koordinatoren
  setter etiketten og Issue-ets ansvarlige som assignee på PR-en, ser at
  «Prosjektansvar» blir grønn, og sier til systemarkitekten i én setning at
  ChatGPT må ta PR-en.
- **Overføring under den gamle ordningen:** assignee endres på Issue-et og
  PR-en, med kommentar (§3). Den forrige ansvarliges kontroll er da avsluttet,
  og den nye ansvarliges ChatGPT-prosjekt kontrollerer i sin helhet på nytt.
- **Ingen PR gir seg selv nye fullmakter.** PR-en som innfører ordningen,
  kontrolleres og slås sammen i den gamle.
- **Avvikling** skjer når minst én ordinær PR hos hver systemarkitekt har gått
  hele veien: klar → kontroll → retting → ny kontroll → sammenslåing av
  nøyaktig kontrollert versjon, med oppfølging av CI. Har et naturlig
  rettingstilfelle ennå ikke oppstått, oppgis det som uverifisert. Deretter
  trengs ingen ChatGPT-prosjekter eller løpende kontrolljobber i ChatGPT.

## 11. Kort sagt

- Ett prosjekt eier hver oppgave og hver PR, etter formålet; én systemarkitekt
  er ansvarlig, etter assignee på Issue-et.
- Ingen implementering uten et Issue med etikett og én assignee; PR-en har den
  samme etiketten og viser til Issue-et.
- Arbeidstråden implementerer og retter, en egen PR-kontrollør kontrollerer og
  slår sammen den kontrollerte versjonen når «Prosjektansvar» og CI er grønne.
- `status:pauset` på PR-en eller Issue-et betyr på vent: ingen arbeid, kontroll
  eller sammenslåing før Peder uttrykkelig ber om å gjenoppta.
- Hører noe til et annet prosjekt: si hvilket, overlever med et issue, og la det
  være.
