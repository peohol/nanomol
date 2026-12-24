# Kuratorprotokollen

Leses av monografikuratoren (Claude Code) ved hver kuratering av en fagside,
og av kontrolløren (Claude-monografikontrolløren eller en administrator) for å
vite hva som skal kontrolleres. Dette er den ene, versjonsstyrte faglige
kilden for hvordan en fagside kurateres. Kuratorskillen
(`.claude/skills/monografikurator/SKILL.md`), kontrollørskillen
(`.claude/skills/monografikontrollor/SKILL.md`), vaktmesterskillen
(`.claude/skills/vaktmester/SKILL.md`), instruksen for køen
(`docs/kurateringsko-instruks.md`) og kontrollørinstruksen
(`docs/kontrollorinstruks.md`) viser hit og gjentar den ikke. Hvordan kurator
og kontrollør holdes atskilt, står i `docs/kuratering-prosjekt.md`. Protokollen
endres bare i en PR, og et krav svekkes aldri uten at det står i loggen
nederst hvorfor.

Hvordan grenene virker teknisk, står i `docs/kurateringsgrener.md`; formen på
sidene og kortene i `docs/faginnhold.md` og `docs/seksjoner.md`; SPC-
bivirkningene i `docs/bivirkninger.md`; kuratorjobbene i `docs/kuratorjobber.md`.

## Rollene

| Rolle | Hvem | Gjør | Gjør aldri |
| --- | --- | --- | --- |
| Kurator | `claude-monografkurator` | Kildesøket, kildevurderingen, teksten, strukturen, dokumentene, svarene på kommentarene, og publiseringen etter godkjenning | Godkjenner eget arbeid, lukker en sperrende tråd, eller publiserer uten godkjenning |
| Kontrollør | `claude-monografikontrollor`, eller en administrator (`chatgpt-monografkurator` er slått av fra 2026-10-19) | En uavhengig, adversarial kontroll av nøyaktig én revisjon, med egne oppslag i kildene | Skriver i grenen eller godkjenner en revisjon med åpne sperrende tråder |
| Administrator | Folk med rollen admin | Stanser, gjenopptar og forkaster; kan kontrollere, godkjenne og publisere | |

Databasen håndhever rollene: en agent kan ikke godkjenne en gren den selv
kuraterer, en sperrende tråd lukkes bare av den som åpnet den (eller en
administrator), og en godkjenning gjelder nøyaktig én revisjon og
fingeravtrykket av den.

## De ufravikelige kravene

Hvert krav kontrolleres i selvtesten og av kontrolløren.

1. **Kildetroskap mot preparatomtalen.** Gjeldende norske preparatomtaler
   (de originale PDF-ene fra DMP, hentet med kuratorjobben) er primærkilden
   for indikasjon, dosering, farmakokinetikk, sikkerhet og bivirkningstabellen
   i punkt 4.8. Tabellene leses i original layout (sidebildene), ikke bare i
   tekstuttrekket.
2. **Bivirkningene fra preparatomtalene importeres kildetro.** Hver
   preparatomtale importeres for seg med sin egen kildenøkkel, og slås aldri
   sammen til én kunstig frekvenskatalog. Ingen frekvens anslås eller kodes
   om, og originalteksten normaliseres ikke språklig. En sannsynlig feil i en
   kilde rettes ikke i importen; den forklares i et redaksjonelt kort med
   begge kildene som referanser.
3. **Beskyttede norske data står.** De norske referanseområdene, toksiske
   grensene og grensene for alvorlig forgiftning, og de norske dose–serum-
   tabellene med originalkildene, beholdes. De erstattes aldri av
   internasjonale områder (som AGNP), som har en annen populasjon, et annet
   formål og en annen metode. Referanseområdet er alltid det fra de norske
   harmoniseringsprosjektene (fagansvarligs faste avgjørelse 2026-10-23):
   AGNPs områder bygger på varierende doser og prøvetidspunkter og er ikke et
   godt sammenligningsgrunnlag. De nevnes i TDM-kortet med årstall og
   prøvetidspunkt, men står aldri i viktige data. Perioden for
   Referanseområdeprosjektet er 2005–2008, og slik skrives den på fagsiden
   (fagansvarligs faste avgjørelse 2026-11-20). Kildedokumentet
   `originaldata/Psykofarmaka.pdf` skriver «Referanseområdeprosjektet
   2005–2008 (Rapport fra Diakonhjemmet/St. Olavs)» ved hver datalinje, og
   kortformen «2005-08» i kildelisten; «2005–2007» finnes ikke i dokumentet.
   Referansens egen tittel sier det samme. Kilden oppgir spennet som en del av
   prosjektets navn ved hver datalinje, og oppgir ingen annen periode; den
   dokumenterer altså ikke i seg selv når prøvene ble samlet inn. Årstallene
   skrives derfor slik kilden oppgir dem, som en del av prosjektets navn («i
   Referanseområdeprosjektet 2005–2008»), og aldri som en bekreftet
   prøvetakings- eller innsamlingsperiode. Skriver en fagside 2005–2007, er
   det arvet fra importfilene (sak #528), ikke fra kilden. At AGNP eller en annen
   internasjonal kilde gir et annet område, er derfor ingen grunn til å
   stoppe, sperre eller spørre fagansvarlig. Tyder en kilde ellers på at en
   beskyttet verdi er feil, stopper kuratoren og blokkerer stoffet i køen
   (`blokkert`) med en kort, teknisk grunn; detaljene står i en tråd i
   grenen. Et menneske avgjør, og avgjørelsen føres inn i tråden (fase 9).
4. **Påstand og kilde henger sammen på det smaleste nivået som gjør det
   entydig.** En lengre eller kildeheterogen tekst får inline-siteringer ved
   hver påstand; en regulatorisk påstand og en klinisk påstand som bygger på
   ulike kilder, får hver sin. Et kort, kildehomogent kort kan ha kildene på
   kortet. Panelets kilder er aldri et oppsamlingssted for en lengre tekst.
5. **Ingenting finnes på.** Ingen verdi, frekvens eller anbefaling uten en
   kilde som sier det. Et område uten relevant dokumentasjon står tomt, og
   dekningsmatrisen sier hva det ble søkt etter (`tomt_begrunnet`). Ingen
   standardtekst for å fylle en seksjon.
6. **Konflikter synliggjøres og glattes aldri over.** Sier to kilder noe
   ulikt (to preparatomtaler, en regulatorisk og en klinisk kilde, en eldre og
   en nyere retningslinje), står det i teksten hvem som sier hva, og i
   evidensjournalen hvorfor teksten bygger på den den bygger på. Tall der det
   ene bare er det andre avrundet, er ikke en konflikt («Nesten-duplikater»).
7. **Evidensstyrken står.** Hver sentral påstand har grunnlaget og en
   vurdering av evidensstyrken i evidensjournalen; teksten overdriver ikke det
   kildene bærer (effektstørrelser, absolutte risikoer og begrensninger står
   der de trengs).
8. **De automatiske lagene dupliseres ikke.** FEST (preparatene og
   interaksjonene), CYPinfo, PubChem, Farmakologiportalen, de faste
   grensene for kjøring fra forskriften og de strukturerte bivirkningene vises
   av appen selv. De kopieres ikke inn i
   teksten, men kontrolleres produksjonsnært med funksjonstesten. En kontroll
   funksjonstesten ikke dekker, står som gjenstående i evidensjournalen og
   kvitteres aldri ut som bestått. **Funksjonstesten dekker CYPinfo fra
   23.11.2026** (sak 437), med kontrollene `cypinfo` og `cypinfovisning` i
   `src/kuratorjobb/funksjonstest.ts`. To forbehold, og begge er sperrende:
   den bekrefter visningen **bare når `cypinfovisning` står blant
   kontrollene**. Er siden koblet, men oppslaget gir null legemidler, blir
   `cypinfo` likevel `ok` og `cypinfovisning` lages ikke, så hele testen er
   grønn uten at visningen er kontrollert (sak 557). Står `cypinfo` med
   `legemidler: 0` på en side som skal ha CYPinfo, er det et funn, ikke en
   bestått kontroll. Og den bekrefter at visningen bygges, ikke at CYPinfos
   innhold er faglig riktig. **Akseptkontrollen 24.11.2026 (sak 533) godkjente
   gjengivelsen**, kontrollert mot CYPinfos eget API: at riktig anbefaling
   står for riktig legemiddel og fenotype, uendret. Den validerte **ikke**
   CYPinfos egne faglige anbefalinger; de står på kildeeierens ansvar. Ingen av
   delene skal revalideres per side: ser noe galt ut i selve innholdet, meldes
   det til CYPinfo og rettes ikke i OUSFAR.
   CYPinfo er fra 23.11.2026 den eneste automatiske farmakogenetiske kilden
   (fagansvarligs avgjørelse, sakene 533 og 437), og visningen vises for alle
   brukere. ClinPGx, CPIC og DPWG er dermed ikke lenger automatiske lag, men
   vanlige vitenskapelige kilder, og et farmakogenetisk forhold de
   dokumenterer, omtales redaksjonelt etter «Farmakogenetikk i teksten» under.
   ClinPGx-visningen er fjernet fra appen, så det finnes ikke lenger et
   ClinPGx-kort en redaksjonell tekst kan overlappe med.
9. **Seksjonene med faste kort følger reglene** i «Seksjonene med faste
   kort» under: de faste overskriftene i fast rekkefølge, et kort bare når det
   er relevant dokumentasjon, «Fenomenologi» bare for psykoaktive stoffer,
   behandlingen ved forgiftning er stoffspesifikk, og tallene i viktige data
   flyttes eller dupliseres ikke.
10. **Kunnskapsgrensen er en dato.** Kildesøket gjelder til en bestemt dato,
    som står i evidensjournalen og meldes til køen. Nye kilder etter den
    inngår ikke.
11. **Repoet er offentlig.** Fagtekst, utdrag, evidensjournal og annet bak
    innloggingen står bare i grenen i OUSFAR (dokumentene og trådene). Det som
    skrives i repoet, i køen (`fase`, `grunn`) eller i loggene i GitHub
    Actions, er korte, tekniske beskrivelser.

## Arbeidsflyten

Kommandoene står i kuratorskillen. Hver fase avsluttes med en lagring i
grenen, så en avbrutt kuratering kan fortsettes av en ny økt der den slapp
(køen gir den samme grenen tilbake, se `docs/kurateringsko-instruks.md`).
Kuratoren melder hva den gjør med `aktivitet` (med seksjonen og kortet), så
«Følg agenten» viser det.

1. **Modellkartleggingen.** Kontrollpunktene utledes av appens levende
   innholdsmodell (`npm run kurator -- tom-dekning <modus>`): hvert panel,
   hvert datakort i viktige data og hvert faste kort. Det er dekningsmatrisen
   som skal fylles. En kildeplan (`kildeplan`) sier hvilke domener og kilder
   som skal søkes for stoffet.
2. **Det blinde kildesøket** (de novo). Grenen er i blindfasen og viser bare
   oppbygningen av siden, ikke fagteksten. Kuratoren søker selvstendig i hvert
   domene under, vurderer kildene og skriver hovedkonklusjonene i
   blindprotokollen (`blindprotokoll`) før noe av det eksisterende innholdet
   åpnes.
   Domenene: regulatorisk (preparatomtalene), effekt per indikasjon,
   farmakodynamikk, farmakokinetikk, farmakogenetikk, TDM og
   konsentrasjon–utfall, toksisitet og forgiftning, graviditet, amming og
   fertilitet, avhengighet, toleranse og seponering, kjøreevne (forskriften,
   rapportene bak den og førerkortveilederen), og kontroll av de automatiske
   lagene.
3. **Den adversariale kontrollen.** Hovedkonklusjonene prøves mot de
   kildene som kan tale imot: observasjonsdata mot metaanalyser, en
   regulatorisk forsiktighetsformulering mot en klinisk vurdering, eldre mot
   nyere retningslinjer, internasjonale mot norske områder. Resultatet står i
   blindprotokollen. Så avsluttes blindfasen (`avslutt_blindfase`), og
   blindprotokollen kan ikke endres etterpå.
4. **Avstemmingen.** Det eksisterende innholdet leses og sammenlignes påstand
   for påstand med blindprotokollen. Hvert kort blir bekreftet, forbedret,
   beholdt etter ny vurdering, eller tatt ut av visningen (`fjern`; historikken
   står). Det som er beholdt etter ny vurdering, sier evidensjournalen hvorfor.
5. **Preparatomtalene og funksjonstesten.** Kuratorjobbene på `jobbgren` gir
   de originale preparatomtalene og funksjonstesten av siden slik en vanlig
   bruker ser den. Tabellene i punkt 4.8 leses i sidebildene, og
   bivirkningsimportene lages etter `docs/bivirkninger.md`.
6. **Skrivingen.** Endringene lagres i grenen med `skriv`, med rapporten til
   endringsloggen (`docs/innholdsendringer.md`). Konsentrasjonene i teksten
   merkes (under), og `npm run kurator -- konsentrasjoner <gren>` skal ikke
   vise noen `FEIL` eller umerkede konsentrasjoner som skulle vært merket. Prøvepubliseringen må bestå,
   og rapporten stemme med endringene, før grenen kan sendes til kontroll.
   Forhåndsvisningen er siden nøyaktig slik den blir publisert.
7. **Dokumentene.** `evidensjournal`, `dekningsmatrise` og `selvtest` (og
   `blindprotokoll` for de novo) lagres i grenen med `dokument`. Dekningen
   kontrolleres med `npm run kurator -- dekning-gren <gren>`.
8. **Til kontroll.** `til_kontroll` for den siste revisjonen, så `fullfort` i
   køen med grenen.
9. **Kontrollrundene.** Ber kontrolløren om endringer, svarer kuratoren i hver
   tråd (`kommenter` med `svar_pa`): hva som er gjort, og i hvilken revisjon,
   eller hvorfor ikke, med kilden. Rettingene lagres som en ny revisjon,
   dokumentene oppdateres, og grenen sendes til kontroll igjen. Er det ikke
   noe å rette (kontrolløren var ikke ferdig, eller kildene viser at
   innvendingen ikke holder), lages ingen ny revisjon: kuratoren svarer i
   trådene eller i en merknad og sender den samme revisjonen til en ny
   kontrollrunde (`til_kontroll`). Kuratoren kan foreslå at en tråd er løst,
   men lukker aldri en sperrende tråd selv. En avgjørelse fra fagansvarlig
   (krav 3, eller noe annet bare et menneske kan avgjøre) føres inn i tråden
   saken står i, eller i en ny merknad, med en kommentar som begynner med
   «Avgjort av fagansvarlig:», hva som er avgjort, og revisjonen grenen
   følger den i. Kontrolløren holder seg til en slik avgjørelse
   (`docs/kontrollorinstruks.md`). Merkingen brukes bare for en avgjørelse et
   menneske faktisk har gitt.
   En merknad som begynner med «Kontrollørens funn, gitt videre av
   fagansvarlig:», er funn fra ChatGPT-kontrolløren som kuratoren førte inn i
   det tidligere oppsettet. Den besvares som en tråd fra kontrolløren, og
   publiserer ingenting.

   **Når rundene ikke fører fram.** En rettingsrunde er hver gang grenen
   sendes til kontroll igjen etter `endringer`, med eller uten ny revisjon.
   `runde` i `les` og `status` teller alle kontrollrundene, også den første,
   så etter tre rettingsrunder står den på 4. Tråden som har grenen (Kurator
   eller Vaktmester), sender den ikke til en ny runde før fagansvarlig har
   svart på et valgkort når
   - en sperrende tråd står åpen etter to rettingsrunder, det vil si at
     kontrolløren to ganger har svart i den at den ikke er løst (også om den
     er lukket og åpnet igjen underveis): et tredje forsøk på det samme fører
     sjelden fram, og uenigheten er fagansvarliges å avgjøre. Kortet legger
     fram begge standpunktene med kildene, ett spørsmål per kort, så han kan
     avgjøre uten å åpne grenen; eller
   - grenen ikke er godkjent etter tre rettingsrunder, fordi det kommer nye
     funn: kuratoren finner først årsaken (ofte en retting som innfører en ny
     feil, dokumenter som ikke følger teksten, eller en del av siden som ikke
     ble kontrollert i første runde), og kortet spør om grenen skal gjennom en
     runde til med fremgangsmåten endret etter årsaken, eller legges til side.

   Kuratoren melder stoffet `blokkert` i køen (kuratorskillen, «Når noe
   stopper deg»); Vaktmesteren bruker ikke køen.
   Det andre som kan rettes, rettes imens. Svaret føres inn med «Avgjort av
   fagansvarlig:» som andre avgjørelser, og etter et ja til en ny runde telles
   rundene fra den. Koordinatoren gir fortsatt bare de nøytrale signalene
   (`docs/kuratering-prosjekt.md`).
10. **Publiseringen.** Når den siste revisjonen er godkjent og ingenting
    hindrer det, publiserer kuratoren (`publiser`). Etterpå kjøres
    funksjonstesten mot den publiserte siden, samlet for sidene som er
    publisert i samme runde: høyst `MAKS_STOFFER` (for tiden 25) per jobb, og
    så få jobber som mulig (`docs/kuratering-prosjekt.md`, «Grenene i
    GitHub»). Det som gjensto, står i evidensjournalen.

## Dokumentene

Dokumentene er JSON i grenen, bak innloggingen. Formen under er det
kontrolløren forventer; felt kan legges til.

**`evidensjournal`**

```json
{
  "modus": "de_novo",
  "kunnskapsgrense": "ÅÅÅÅ-MM-DD",
  "kuratorjobber": ["kuratorjobb/<oppgave>"],
  "hovedkilder": [{ "omrade": "…", "kilde": "…, DOI/PMID/URL", "kontrollert": "ÅÅÅÅ-MM-DD", "merknad": "…" }],
  "sok": [{ "domene": "…", "hva": "søkene og databasene", "funn": "…" }],
  "pastander": [{ "pastand": "…", "grunnlag": "…", "evidensstyrke": "høy | moderat | lav" }],
  "avstemming": { "bekreftet": ["…"], "forbedret": ["…"], "beholdt_etter_vurdering": ["…"], "tatt_ut": ["…"] },
  "konflikter": ["Hvem sier hva, og hva teksten bygger på"],
  "hull": ["Det som mangler dokumentasjon"],
  "kvalitetsporter": [{ "port": "…", "status": "bestatt | ikke_bestatt | gjenstar", "bevis": "…" }],
  "gjenstaende_kontroller": ["Det som ikke er kontrollert, og hvorfor"],
  "neste_overvaking": ["Hva som bør utløse en ny kontroll"]
}
```

`kuratorjobber` er grenene i repoet med kuratorjobbene preparatomtalene og
funksjonstesten kommer fra (`docs/kuratorjobber.md`), så kontrolløren finner
de samme filene.

**`dekningsmatrise`**: `{modus, modell_sha256, omrader}`, ett område per
kontrollpunkt, med `nokkel`, `status`, `begrunnelse`, `kilder`, `sok`,
`artefakt` og `bevis` (`src/kuratorprotokoll/dekning.ts`). Statusene:

| Status | Når | Krever |
| --- | --- | --- |
| `nytt_eller_oppdatert` | Kuratoren har skrevet eller endret det | Kilder og bevis |
| `beholdt_etter_kontroll` | Det står som før etter en selvstendig kontroll | Kilder og bevis |
| `automatisk_verifisert` | Et automatisk lag, kontrollert produksjonsnært | Begrunnelse |
| `tomt_begrunnet` | Ingen relevant dokumentasjon finnes | Hva det ble søkt etter |
| `utsatt_sikkerhetsfilter` | Sikkerhetsfilteret stoppet arbeidet, så punktet er ikke kontrollert (under, «Når sikkerhetsfilteret stopper arbeidet») | Begrunnelse og hva som ble forsøkt (`sok`); ikke kilder og bevis |

`modell_sha256` er fingeravtrykket av kontrollpunktene; endres modellen, må
matrisen lages på nytt. Kontrollen bekrefter dekningen, ikke faglig sannhet:
tallene og påstandene leses mot kildene uansett.

**`blindprotokoll`** (de novo): kontrollpunktene, kildene per domene og
hovedkonklusjonene før avstemmingen, og den adversariale kontrollen.

```json
{
  "kontrollpunkter": ["…"],
  "kilder": [{ "domene": "…", "kilde": "…, DOI/PMID/URL" }],
  "konklusjoner": ["…"],
  "adversarial": "Hva som ble prøvd mot konklusjonene, og hva det ga"
}
```

**`selvtest`**: hvert av de ufravikelige kravene og hver av de tekniske
portene nøyaktig én gang, med den faste nøkkelen, status og beviset. Malen
lages med `npm run kurator -- tom-selvtest` (`src/kuratorprotokoll/selvtest.ts`).
Kravene er, i rekkefølgen over: `kildetroskap_preparatomtale`,
`bivirkninger_kildetro`, `beskyttede_norske_data`, `pastand_og_kilde`,
`ingenting_finnes_pa`, `konflikter_synliggjort`, `evidensstyrke`,
`automatiske_lag`, `faste_kort`, `kunnskapsgrense` og `offentlig_repo`. Portene
er `provepublisering`, `rapport`, `dekning` og `funksjonstest`. Alt må være
`bestatt`; bare de to kravene om preparatomtalene kan være `ikke_relevant`, for
et stoff uten norsk preparatomtale, og beviset sier da hvorfor. Kuratoren
sender ikke grenen til kontroll med et krav eller en port som ikke er bestått
eller gjenstår: det rettes først, eller stoffet blokkeres for et menneske.

```json
{
  "krav": [{ "krav": "kildetroskap_preparatomtale", "status": "bestatt | ikke_relevant", "bevis": "…" }],
  "porter": [{ "port": "provepublisering", "status": "bestatt", "bevis": "…" }]
}
```

Databasen stopper `avslutt_blindfase` og `til_kontroll` når et av dokumentene
mangler disse feltene, har tomme oppføringer, eller ikke dekker hvert
kontrollpunkt (dekningsmatrisen) eller hvert krav og hver port (selvtesten)
nøyaktig én gang med belegg; i selvtesten stopper også alt som ikke er bestått
(`kuratering.dokumentfeil`), og et bevis for porten `dekning` som ikke nevner
hvert punkt dekningsmatrisen fører som `utsatt_sikkerhetsfilter`.
Fingeravtrykket `modell_sha256` kontrolleres av
`npm run kurator -- dekning-gren`, som også lister de utsatte punktene.
Kontrollen hindrer at portene omgås med plassholdere; den erstatter ikke
fagkontrollen.

## Seksjonene med faste kort

«Toksisitet og forgiftning» (`toksisitet_forgiftning`), «Graviditet, amming
og reproduksjon» (`graviditet_amming`) og «Avhengighet, toleranse og
tilbakeslagseffekter» (`avhengighet_toleranse`) har faste kort, og
«Virkninger» (`virkninger`) har det faste kortet «Fenomenologi» foran kortene
med fri overskrift. Overskriftene og rekkefølgen står i `PANELER` i
`src/faginnhold/paneler.ts` (lest med `fasteKort`) og i tabellen over
seksjonene i `docs/faginnhold.md`. Et fast kort er et
`kinetikkort` med nøyaktig den faste overskriften i `data.tittel` og
`posisjon` lik plassen i lista, og hvert kan stå én gang. Databasen avviser
et kort nummer to med samme overskrift, men verken den eller
prøvepubliseringen avviser en overskrift som ikke står i lista, så
overskriftene kontrolleres mot lista. Kildene står på kortet og inline som
siteringer, som ellers.

- Et kort skrives bare når stoffet har relevant dokumentasjon. Ingen
  standardtekst for å fylle en seksjon; det som mangler, står tomt og vises
  ikke (krav 5).
- «Fenomenologi» skrives bare for psykoaktive stoffer: stoffer som påvirker
  den subjektive opplevelsen direkte gjennom sine farmakologiske virkninger.
  Det gjelder ikke bare stoffer med ruspotensial, men også psykofarmaka og for
  eksempel noen antihistaminer og antiepileptika (fagansvarliges avgrensning
  2026-10-22, `veiledning` i `PANELER`). For andre stoffer står kortet tomt,
  og dekningsmatrisen sier at stoffet ikke er psykoaktivt.
- «Behandling ved forgiftning» er stoffspesifikke tiltak, antidoter og
  andre særlige behandlingsforhold, ikke generell ABC- eller
  akuttmedisinsk behandling.
- Tallene i viktige data (toksisk område, alvorlig og dødelig intoksikasjon)
  flyttes eller dupliseres ikke. Toksisitetskortene kan utdype dem og sette
  dem i kontekst, men er egne redaksjonelle elementer. Unntaket er et tall som
  ikke hører der: en laboratoriealarmgrense eller en beregnet verdi tas ut av
  nøkkelfeltet og omtales i et kort, med arten sagt rett ut («Toksisk område»
  skiller tre slags tall, under «Erfaringer fra kontrollen»).

## Påvirkning av kjøreevne

Seksjonen (`kjoreevne`) samler det som gjelder bilkjøring for stoffet
(fagansvarliges bestilling 2026-12-24) og har stått i appen siden 2026-12-24
(sak #1271). Den har tre deler: de faste kortene «Faste grenser» og
«Førerkortvurdering», som kuratoren skriver etter reglene over og her, og
«Varseltrekant», som appen lager selv. Hva appen viser automatisk, og på hvilke
sider, står i `docs/faginnhold.md` («Påvirkning av kjøreevne»).

De faste grensene og helsekravene til førerkort er to ulike regelverk. De faste
grensene avgjør når en fører regnes som påvirket. Helsekravene avgjør om
bruken er forenlig med førerkort. Teksten blander dem aldri: at noe er tillatt
etter det ene, sier ingenting om det andre.

**Hvilke stoffer.** Først stoffene med fast grense, så de andre stoffene
førerkortveilederen nevner ved navn eller som en tydelig avgrenset gruppe
(opioider, benzodiazepiner). For et stoff som ikke omfattes, står kortet tomt,
og dekningsmatrisen fører det som `tomt_begrunnet` med at vedlegg I i
forskriften og førerkortveilederen er lest. Det gjelder også «Faste grenser»
for et stoff rapportene har vurdert uten at det fikk noen grense, med mindre det
omdannes til et stoff med grense (under). Mangler et stoff med fast grense
fagside, opprettes den ikke uten en bestilling fra fagansvarlig
(`docs/domener.md`, «Hva som får fagside»).

**Kildene** ligger i `/mnt/project-files/felles-kilder/kjoreevne/`, så
kuratoren og kontrolløren leser de samme filene. Forskriften og
førerkortveilederen endres uten ny adresse. Derfor åpnes de levende sidene
også, og evidensjournalen sier hvilken dato de ble lest. Avviker de fra kopien,
gjelder den levende siden.

### Faste grenser

- **De gjeldende grensene er et automatisk lag** (krav 8). Appen viser dem over
  teksten, fra forskriften om faste grenser (FOR-2012-01-20-85): grensene i
  vedlegg I, omregningsfaktorene i vedlegg II, at de gjelder fullblod, hvilken
  forbindelse hver grense gjelder, og forskriftens forklaring når en grense ikke
  er fastsatt. Ingenting av det gjentas i teksten. Avviker en grense i appen fra
  forskriften, meldes det som en sak til Dev. Trenger teksten en tidligere
  grense eller et forslag som ikke ble fulgt, sier den hva tallet er og når det
  gjaldt, så det ikke kan leses som gjeldende.
- **Grensene gjelder fullblod.** En konsentrasjon i kortet som er målt i
  fullblod, sier det i teksten ved tallet. Den settes aldri opp mot et
  referanseområde eller et toksisk område i serum uten at teksten sier at
  prøvematerialet er ulikt, og den regnes ikke om til serum uten en kilde som
  gjør det for stoffet. Grensene er ikke toksiske konsentrasjoner og skal ikke
  til viktige data. Konsentrasjonene merkes som ellers.
- **Teksten gjengir den faglige vurderingen bak grensen**: hva
  gruppen bak rapporten bygde på (dosen og konsentrasjonen den gikk ut fra,
  studiene av kjøreevne og ulykkesrisiko, og sammenligningen med alkohol), hva
  den regnet som usikkert, og hvorfor en grense er endret, eller hvorfor
  stoffet bare har straffbarhetsgrense.
  Kortet er en gjengivelse; kuratorens egen vurdering av grensen hører i
  evidensjournalen.
- **Vurderingen hentes fra rapporten som faktisk gjorde den.** Det er tre:
  desember 2010 (grensene som kom 1. februar 2012), januar 2015 (endringene 1.
  februar 2016) og mai 2021 (endringene 1. mars 2022). At rapporten fra 2021
  lar en grense stå, er ingen begrunnelse for den; da leses de tidligere.
  Alle tre leses for hvert stoff de omtaler. Er en grense endret, sier teksten
  når og hvorfor.
- **Rapportens egne kilder siteres også** (fagansvarliges bestilling). En
  påstand om hva gruppen mente eller valgte, siteres til rapporten. Et
  studiefunn siteres til studien når kuratoren har lest den, og da med det
  studien selv sier. Er den ikke lest, siteres rapporten («ifølge rapporten»),
  og evidensjournalen sier at studien ikke er lest. En referanse hentes aldri
  inn fra rapportens litteraturliste uten at den er åpnet, og nummeret i lista
  kontrolleres mot tittelen. Sier studien noe annet enn rapporten, er det en
  konflikt (krav 6).
- **Uenighet står.** Har gruppen et flertall og et mindretall, gjengis begge,
  med hvem forskriften fulgte.
- **En vurdering av en annen forbindelse navngir den.** Viser siden grensen for
  en metabolitt (som desmetyldiazepam på diazepam, og morfin på kodein og
  heroin), sier teksten hvilken forbindelse vurderingen gjelder. Har
  metabolitten egen fagside, står vurderingen av grensen der; her står bare det
  som gjelder stoffet på siden, som hva rapportene sier om omdannelsen.
- **Unntaket for legemidler tatt etter gyldig resept** viser appen ikke. Det står
  derfor i kortet når siden viser en fast grense (også for en metabolitt, som på
  kodein) og stoffet på siden forskrives, slik vegtrafikkloven § 22 og
  forskriften § 1 har det. Det skrives aldri om til at det er trygt eller tillatt
  å kjøre.
- **Summeringen** av benzodiazepiner og opioider omtales bare for stoffene som
  inngår i den etter vedlegg II: stoffene med omregningsfaktor, og
  referansestoffene diazepam og morfin, som de andre regnes om til og derfor
  ikke har noen faktor i forskriften. Faktoren viser appen. Teksten sier at
  summen vurderes mot straffeutmålingsgrensene for referansestoffet, og at
  konsentrasjoner under straffbarhetsgrensen ikke summeres (forskriften § 1).

### Førerkortvurdering

- **Utgangspunktet er Helsedirektoratets førerkortveileder**, kapittelet om
  midler som kan påvirke kjøreevnen (§§ 35–37), og førerkortforskriften vedlegg
  1 som den bygger på. Nevner veilederen stoffet i et annet kapittel, som
  psykiske lidelser eller epilepsi, tas det med. Avsnittene i veilederen har hver
  sin dato for siste endring; evidensjournalen fører avsnittet og datoen.
- **Teksten sier hvordan stoffet er omfattet**: ved navn, som del av en gruppe
  (og hvilken), eller bare av det generelle kravet i § 35. Et krav for en gruppe
  skrives ikke som om veilederen nevner stoffet. Nevner den ikke stoffet,
  betyr det verken at kravet er oppfylt eller at det ikke er det.
- **Alle vilkårene gjengis samlet**, blant annet indikasjonen, høyeste
  døgndose, legemiddelformen (som kravet om langtidsvirkende opioid), tiden fra
  inntak til kjøring, stabil behandling, dokumentert rusfrihet, varigheten, og
  hva som gjelder ved flere midler samtidig. Et vilkår som utelates, gjør
  teksten feil. Førerkortgruppe 1 og gruppe 2 og 3 holdes fra hverandre.
- Legemiddelbruk etter forskrivning og bruk som rusmiddel har egne krav.
  Kan stoffet brukes på begge måter, står begge, hver for seg.
- Kortet gir ingen egen konklusjon ut over veilederen. Der den overlater
  vurderingen til legen, sier teksten det.

### Varseltrekant

- **Varseltrekanten er et automatisk lag fra FEST** (krav 8). Den er ikke et
  kontrollpunkt i dekningsmatrisen og skrives ikke i teksten, og et hull i den
  fylles ikke for hånd. Teksten venter ikke på den: er FEST-kopien eldre enn
  feltet, gir funksjonstesten en advarsel, og det føres som gjenstående.
- Merket følger DMPs liste over virkestoffer (Varseltrekantordningen), ikke
  preparatomtalens punkt 4.7. Manglende merke sier derfor ikke at stoffet er
  uten virkning på kjøreevnen, og et preparat FEST ikke har opplysningen for, er
  ikke det samme som et preparat uten merke.
- Er FEST og DMPs liste uenige, meldes det som en sak til Dev; det rettes ikke i
  teksten.

### På sider som alt er kuratert

Kortene legges til i en egen gren (`kuratering`) med dette som formål, og resten
av siden røres ikke. Bare de nye kontrollpunktene er kontrollert i grenen, og
dokumentene sier det:

- **Dokumentene føres videre** fra den siste publiserte grenen på siden, på
  samme måte som i steg 3 i «Gangen» i vaktmesterskillen
  (`.claude/skills/vaktmester/SKILL.md`): det grenen ikke endrer, står med status
  og belegg som før, med «Fra gren <id>:» foran. Statusen er da den forrige
  grenens, ikke en ny kontroll. Et punkt den førte som
  `utsatt_sikkerhetsfilter`, er fortsatt det. Dekningsmatrisen må stemme med
  modellen med de nye punktene (`dekning-gren`).
- **De nye punktene** kureres fullt ut etter reglene her: egne søk, hovedkilder
  og påstander i evidensjournalen, og `nytt_eller_oppdatert` eller
  `tomt_begrunnet` i dekningsmatrisen. Panelet og hvert av kortene er egne punkter.
- **Kunnskapsgrensen står som før**, for den gjelder hele siden. Datoen kildene
  til de nye punktene ble lest, står i `kontrollert` på hver av hovedkildene og i
  `merknad` i journalen, som sier at bare disse punktene er søkt til den datoen.
  For dem gjelder krav 10 den datoen.
- **Selvtesten** har bevis for det grenen gjør. For et krav grenen ikke berører,
  føres beviset videre med «Fra gren <id>:».
- **Har siden ingen publisert gren** å føre videre fra, åpnes ingen slik gren.
  Siden kurateres først de novo, og kortene skrives som en del av den.

Finner kuratoren en feil et annet sted på siden, er det en egen sak.

## Konsentrasjonene i teksten

Leseren velger måleenheten konsentrasjonene vises i (µg/L, nmol/L eller
µmol/L). Derfor merkes hver konsentrasjon i fagteksten som en
`konsentrasjon`-node; formen står i `docs/faginnhold.md` («Konsentrasjonene»).

- **Hva som merkes:** en konsentrasjon av en forbindelse, som ett tall eller
  et område med masse eller stoffmengde per liter eller milliliter: i serum,
  plasma, fullblod, urin, morsmelk og andre prøver, og i studier (Ki, IC₅₀).
  Også en grense skrevet som tekst («over 1 000 µg/L») merkes, med
  komparatoren eller ordene utenfor noden.
- **Hva som ikke merkes:** styrken og innholdet i et preparat (mg/mL i en
  mikstur eller en injeksjonsvæske, også hjelpestoffene), doser og
  doseringshastigheter, enheter appen ikke kan regne om (per desiliter,
  promille, prosent, per kreatinin), og stoffer som måles i en fast klinisk
  enhet der en omregning til leserens enhet ikke gir mening: kroppens egne
  stoffer (natrium, bikarbonat, glukose, hormoner som prolaktin), etanol og
  litium. Heller ikke tall i et ordrett sitat merkes: en omregning inne i
  anførselstegnene ville tillagt kilden et tall den ikke skrev. Tall i et
  sitat som betyr noe for leseren, står merket i teksten utenfor sitatet.
  Det umerkede står som vanlig tekst.
- **Tallet og enheten er kildens** (krav 5): `verdi` og `enhet` skrives
  nøyaktig som kilden oppga dem, uten omregning eller avrunding. Et omregnet
  tall skrives aldri i teksten; appen regner om selv, og oppgir kilden det
  samme tallet i to enheter, står bare det første. «ca.», «over» og
  «under» står utenfor noden; `<`, `>`, `≤` og `≥` kan stå i den, foran ett
  tall. Deler flere tall én enhet («10 og 20 µg/L», «9,1 ± 4,1 ng/mL»,
  «40 mg/L (5–90)»), står enheten ved hvert tall, og nM, µM, mM og enheter
  skrevet med ord («mikromol/liter») skrives nmol/L, µmol/L, mmol/L og
  µmol/L; det er samme tall i samme enhet. Merkingen endrer aldri en
  beskyttet verdi (krav 3).
- **Forbindelsen** er den som faktisk er målt (`src/data/forbindelser.ts`):
  metabolitten når det er metabolitten, den frie formen og ikke saltet
  (`docs/kjemi.md`). Uten den regnes tallet bare om innen masse eller
  stoffmengde. Gjelder tallet en sum av flere forbindelser, eller en
  forbindelse registeret ikke har, er `forbindelse` `null`; en forbindelse som
  mangler, står i evidensjournalen under gjenstående, og legges inn i
  registeret i en PR i OUSFAR Dev.
- **Kontrollen:** `npm run kurator -- konsentrasjoner <gren>` (og
  `npm run kontrollor -- …`) lister de merkede konsentrasjonene i
  forhåndsvisningen, med det som hindrer omregningen, og tallene med en
  konsentrasjonsenhet som står umerket. `FEIL` (tallet eller enheten kan ikke
  leses, eller forbindelsen finnes ikke) rettes før grenen sendes til
  kontroll; et umerket tall er enten merket eller utenfor regelen over.

## Nesten-duplikater

Et tall står én gang. Oppgir to kilder nesten det samme tallet for det samme,
er det støy for leseren å få begge («1,98 timer etter A, 2 timer etter B»).

- **Hva som er et nesten-duplikat:** to tall for nøyaktig det samme (samme
  størrelse, populasjon, legemiddelform, metode og forbindelse) der det ene
  er det andre avrundet, eller forskjellen er så liten at den ikke kan endre
  noen klinisk vurdering (1,98 og 2 timer). Det gjelder også det samme tallet
  med to avrundinger eller i to enheter i ett kort; appen regner om
  konsentrasjonene selv («Konsentrasjonene i teksten»).
- **Hvilket som står:** det mest leservennlige, som regel det rundeste. Er de
  like lesbare, står tallet fra kilden som har forrang (krav 1), ellers den
  teksten bygger på.
- **Kilden:** tallet tilskrives bare en kilde som oppgir det, eller som bærer
  det slik det står («ca. 2 timer» for 1,98). Ellers fjernes kilden til tallet
  som er tatt ut, fra påstanden (krav 4). Evidensjournalen sier hva som er
  tatt ut, og fra hvilken kilde (`avstemming`).
- **Hva som ikke er et nesten-duplikat** (begge står, krav 6): en forskjell
  som kan ha klinisk betydning (den krysser en grense, et dosetrinn eller et
  område), og tall for ulike populasjoner, former, metoder eller
  forbindelser. Beskyttede norske data (krav 3) og nøkkeltallene i viktige
  data tas aldri ut. Er du i tvil, er det ikke et nesten-duplikat.

## Enzymaktivitet

I norsk fagspråk beskriver en farmakogenetisk fenotype den forventede samlede
aktiviteten i ett enzym, ikke personen: redusert aktivitet i ett enzym betyr
ikke at personen omsetter legemidler langsomt alt i alt (fagansvarliges
avgjørelse 2026-10-23). Fagteksten skriver derfor økt, normal, redusert eller
manglende enzymaktivitet («redusert CYP2D6-aktivitet», «personer med
manglende CYP2C19-aktivitet»), også når kilden bruker de engelske
kategoriene:

| Kildens kategori | Fagteksten |
| --- | --- |
| ultrarapid og rapid metabolizer (UM, RM) | økt aktivitet |
| normal og extensive metabolizer (NM, EM) | normal aktivitet |
| intermediate metabolizer (IM) | redusert aktivitet |
| poor metabolizer (PM) | manglende aktivitet |

- Oversettelsen går etter kildens kategori, ikke etter det norske ordet:
  «rask omsetter» står i norske preparatomtaler ofte for extensive
  metabolizer (normal), men hos CPIC for rapid metabolizer (økt). Står det
  bare et norsk ord, slå opp kategorien i kilden eller i den engelske
  preparatomtalen.
- Sammenligner kilden bare poor med extensive metabolizers (eldre studier og
  preparatomtaler), var «extensive» alle de andre. Da skrives «andre enn dem
  med manglende aktivitet», ikke «normal aktivitet».
- Omfatter poor metabolizer også genotyper med noe aktivitet igjen (CYP2C9
  med aktivitetsverdi 0,5: ett allel med redusert og ett uten funksjon),
  skrives ikke «manglende». Da står «sterkt redusert aktivitet» med
  aktivitetsverdien eller genotypen, eller «redusert eller manglende
  aktivitet» når kilden ikke skiller dem.
- «Omsetter», «metabolisør» og forkortelsene over brukes ikke om personer
  eller fenotyper. At et legemiddel omsettes raskt eller langsomt, kan stå.
- Skiller kilden mellom to kategorier som får samme ord (rapid og
  ultrarapid), og forskjellen betyr noe for påstanden, står skillet med
  genotypen eller aktivitetsverdien («økt CYP2C19-aktivitet (*17/*17)»).
- Ordrette sitater og titlene på kildene står som kilden skrev dem. Det samme
  gjør CYPinfos tekster appen viser selv (`docs/cypinfo-integrasjon.md`); de
  bruker alt de norske uttrykkene.

## Farmakogenetikk i teksten

CYPinfo er den eneste automatiske farmakogenetiske kilden (krav 8). Det
dekker 75 legemidler, og et forhold CYPinfo ikke har, vises ikke av appen i
det hele tatt. Derfor kan et farmakogenetisk forhold omtales redaksjonelt, og
det er ikke en duplisering av et automatisk lag.

- **Når det skrives:** forholdet er klinisk vesentlig, og dokumentasjonen er
  tilstrekkelig. Terskelen er en retningslinje med en reell anbefaling (CPIC,
  DPWG og liknende), en preparatomtale der testing er påkrevd eller anbefalt,
  eller en klinisk annotasjon på det høyeste evidensnivået. At CPIC, ClinPGx
  eller DPWG omtaler et gen–legemiddel-par, er ikke i seg selv grunn til å
  omtale det: en opplysning uten handling for leseren er støy, og skal ikke
  inn i teksten (fagansvarligs bestilling i sak #533). Dette er et
  utvalgskriterium kontrolløren håndhever, ikke et råd.
- **Overlapp med CYPinfo.** Dette er den ene regelen om overlapp;
  kontrollørinstruksen viser hit. CYPinfo vises for alle brukere fra
  2026-11-23 (bryteren `CYPINFO_VISES_FOR` er fjernet; visningen er for alle), så
  et forhold CYPinfo dekker for det samme legemiddelet, skrives ikke på nytt.
  Dekker CYPinfo ett gen for legemiddelet og en retningslinje et annet,
  gjelder dette bare det andre genet, og teksten sier hvilket. Tekst fra før
  visningen ble slått på for alle, er en vaktmesteroppgave: den strykes, eller
  den sier uttrykkelig hvem som sier hva, så siden ikke ser ut til å motsi seg
  selv (krav 6). Vises CYPinfo igjen bare for systemarkitektene
  (`systemarkitekter`), avgjør terskelen over alene, siden klinikeren da ikke
  ser laget.
- **Hva som ikke skrives i noen fase:** en systematisk gjengivelse av alt CPIC
  eller ClinPGx har.
- **Hvordan:** kort tekst som skiller mellom hva genotypen eller varianten gjør
  med legemiddelresponsen, hva som gjøres når et prøvesvar alt finnes, og når
  det er grunn til å rekvirere en genetisk undersøkelse. Kilden er
  retningslinjen eller primærkilden selv, lest og sitert med forfatter og år;
  ClinPGx' egen tekst kopieres aldri, og en ClinPGx-side er ikke kilden til en
  klinisk påstand (krav 1 og 4).
- **Manglende oppføring i CYPinfo betyr ikke at genetikk er uten betydning.**
  Bare et uttrykkelig utsagn fra kilden om at det ikke finnes relevante gener,
  gjengis slik.
- Enzymaktivitet skrives som over. Et HLA-allel er bærerskap, ikke en
  enzymfenotype, og beskrives slik.

## Overskrifter

En lang tekst deles inn med overskrifter, så leseren ser hvordan den er bygd
opp og finner frem i den (fagansvarliges ønske 2026-10-23). Rikteksten har
overskrifter i to nivåer, en `heading`-node med `attrs.level` 1 eller 2
(`docs/faginnhold.md`, «Rikteksten»), og appen viser dem under tittelen på
kortet.

- **Når:** et kort med flere deler, for eksempel flere populasjoner,
  indikasjoner, legemiddelformer eller faser (absorpsjon, distribusjon,
  eliminasjon), får en overskrift på nivå 1 foran hver del. Nivå 2 deler en
  slik del videre og står bare under en overskrift på nivå 1. Et kort med ett
  tema, eller med ett eller to avsnitt, trenger ingen: tittelen på kortet er
  overskriften.
- **Hva den sier:** et kort, beskrivende navn på delen under («Barn og
  ungdom», «Nedsatt nyrefunksjon»). En overskrift er ingen påstand: ingen
  tall, konklusjoner eller vurderinger, og ingen siteringer. Påstandene og
  kildene står i teksten under (krav 4 og 5).
- **Formen:** stor forbokstav bare i første ord og i egennavn, og ikke punktum.
  Overskriften gjentar ikke tittelen på kortet. Fet skrift først i et avsnitt,
  et eget avsnitt med bare en etikett og kolon («Misdannelser:»), eller en
  etikett og kolon først i avsnittet som navngir en del av kortet («Dialyse og
  hemoperfusjon: …»), brukes ikke i stedet for en overskrift.
- **Vaktmesteren** setter inn overskrifter der en lang tekst med flere deler
  mangler dem, men bare mellom avsnittene som står. Et avsnitt med bare en
  etikett for delen under («Misdannelser:», «Studier med friske:») gjøres om
  til en overskrift med de samme ordene, uten kolonet. Det samme gjelder en
  etikett og kolon først i et avsnitt som navngir delen («Dialyse og
  hemoperfusjon: …»): etiketten tas bort fra avsnittet og blir overskriften, og
  ordet etter kolonet får stor forbokstav. En etikett med tall eller sitering
  står som før. Ellers er teksten, rekkefølgen og siteringene som før.

## Erfaringer fra kontrollen

Funn kontrolløren har gjort som kan gå igjen i andre stoffer. Kuratoren unngår
dem i nye kurateringer. Finner kontrolløren et nytt slikt funn, ser kuratoren
etter det samme i grenene som venter på kontroll, og retter det der før
kontrolløren kommer dit. Reglene presiserer kravene over; de erstatter dem ikke.

- **Retningslinjer med flere utgaver** (krav 6): hvert tall, område,
  varslingsnivå og anbefalingsnivå får årstallet for utgaven det kommer fra, og
  der den nyeste utgaven sier noe annet, vises begge. AGNP-konsensusen for TDM
  finnes i 2017-utgaven (publisert 2018) og 2026-utgaven; i 2026-utgaven står de
  farmakokinetiske parameterne i en tilleggstabell på nett, ikke i
  hovedtabellene.
- **Behandling ved forgiftning** (krav 6 og 9): Giftinformasjonens
  behandlingsanbefaling på helsebiblioteket.no, også gruppesiden når den nevner
  stoffet, er den norske kliniske kilden for dose, observasjonstid og
  behandling, med året den sist er vurdert. Et råd i preparatomtalen (pkt. 4.9)
  som avviker, tilskrives preparatomtalen og står ved siden av, med konflikten i
  evidensjournalen. Finnes ingen side, står adressen som ble prøvd i
  evidensjournalen.
- **Aldersgrenser:** norske preparatomtaler skriver ofte «over 13 år» der den
  engelske teksten har «13 years and above». Teksten sier «fra 13 år» og viser
  den norske ordlyden, og grensen rettes i alle kortene der den står.
- **Påstander om at noe mangler** (krav 5) gjelder det som er søkt, og det står
  hvilke kilder som er søkt (også LactMed og Giftinformasjonen).
  Ammingskortet skiller «ingen mistenkte bivirkninger» fra plager som er
  rapportert hos barnet.
- **Nøkkeltallene i viktige data** (også tid til steady state og
  halveringstiden) endres ikke uten en avgjørelse fra fagansvarlig, selv om
  preparatomtalen sier noe annet. Et nytt nøkkeltallskort der grunnversjonen
  ikke har noe, legges heller ikke inn uten en slik avgjørelse; tallene står
  med kilde i farmakokinetikkortene (t½, tₛₛ). Et nytt referanseområde eller en ny grense
  fra et forslag eller en enkelt studie legges ikke inn før et menneske har
  avgjort det. Kortet viser hvem som sier hva, og saken går som etter krav 3.
- **«Toksisk område» skiller tre slags tall** (fagansvarligs avgjørelse
  2026-11-23). En **målt** toksisk konsentrasjon er rapportert ved påvist
  forgiftning, og er den eneste arten som kan fylle nøkkelfeltet «Toksisk
  område» i viktige data. En **laboratoriealarmgrense** – AGNPs
  varslingsgrense – er grensen laboratoriet varsler over, satt høyt over
  referanseområdet uten at forgiftning er målt der. En **beregnet** verdi er
  regnet ut av en annen størrelse, for eksempel fire ganger øvre
  referansegrense. En ren enhetsomregning er ikke en beregnet verdi: er tallet
  målt, er det fortsatt målt, og det beholder nøkkelfeltet. Der står kildens
  eget tall i kildens egen enhet, og appen regner om selv («Tallet og enheten
  er kildens», krav 5); er omregningen gal, rettes tallet mot kilden, og
  målingen forkastes ikke. De to andre artene er ikke
  dokumenterte toksiske konsentrasjoner, og fyller aldri nøkkelfeltet, verken
  alene eller sammen med hverandre. De står i et redaksjonelt kort, med arten
  sagt rett ut i teksten («laboratoriets alarmgrense fra AGNP 2017, ikke en
  målt toksisk konsentrasjon») og med regnestykket når tallet er beregnet, og
  omtales for seg, ikke i samme setning som en målt grense. Finnes det ingen
  målt toksisk konsentrasjon, står nøkkelfeltet tomt, dekningsmatrisen fører
  området som `tomt_begrunnet` med hva som er søkt, og kortet sier hva som
  finnes i stedet. Det samme skillet gjelder grensene for alvorlig forgiftning
  og dødelig utgang.
- **Referanseområdets grunnlag beskrives som det er** (fagansvarligs
  avgjørelse 2026-11-23). Flere av de norske referanseområdene er satt med
  skjønn på grunnlag av 10- og 90-persentilen, ikke ved å runde dem av:
  klozapin har persentilene 405–2270 nmol/L og området 300–2500 nmol/L.
  Teksten sier derfor at området bygger på persentilene, og ikke at det er dem
  «rundet av», med mindre tallene faktisk stemmer. Områdene selv står uendret
  (krav 3).
- **Dosekolonnen i dose–serum-tabellene er datamaterialets doser**
  (fagansvarligs avgjørelse 2026-11-23). Tabellen gjengir hvilke doser
  pasientene i undersøkelsen brukte, og kolonnen merkes slik at tallet ikke
  leses som en doseringsanbefaling. Oppgir kilden en dose, står kildens dose,
  selv om en rettingsfil har et annet tall; legemidlets doseringsintervall
  settes aldri inn i stedet. Oppgir kilden ingen dose, står det i
  dosekolonnen at dosene ikke er oppgitt, og legemidlets doseringsintervall
  settes ikke der i stedet; skal intervallet nevnes, står det i kortets tekst,
  merket som legemidlets doseringsintervall og ikke som dosene i materialet.
  En rettingsfil brukes bare der kilden mangler en opplysning, aldri til å
  erstatte et tall kilden oppgir.
- **Tallet tilskrives kilden det faktisk står i** (fagansvarligs avgjørelse
  2026-11-23). Står en grense i den norske oversikten TDM-importene er laget
  fra, er det den som oppgis som kilde. En kilde som ikke oppgir tallet, føres
  ikke på det, selv om den omtaler stoffet og tallet er riktig.
- **Ingen tall uten kilde** (fagansvarligs avgjørelse 2026-11-23). At et tall
  ikke er påvist feil, er ikke dekning. Et tall som bare står i importteksten,
  uten at kilden kan leses, tas ut; kortet sier hva som er gjennomsøkt, og at
  tallet kan settes inn igjen med kilde og årstall om dokumentasjonen kommer
  til rette. Et forbehold erstatter ikke dekning.
- **En referanse fjernes** fra kortet eller panelet når innholdet den støttet,
  er tatt ut (krav 4).
- **Dokumentene følger avgjørelsene:** en avgjørelse fra fagansvarlig føres inn
  i evidensjournalen, dekningsmatrisen, selvtesten og rapporten, og alt som sier
  at saken venter, fjernes. Selvtesten kvitterer aldri ut det evidensjournalen
  sier er ukontrollert (krav 8).

## Når sikkerhetsfilteret stopper arbeidet

Claude har et automatisk sikkerhetsfilter som kan stoppe en økt midt i
arbeidet, oftest når mye tekst om forgiftning, misbruk og dødelige
konsentrasjoner samler seg i den samme økten. Fagansvarlig avgjorde
2026-11-07 hvordan det håndteres:

- **Korte økter.** En side skrives i flere korte økter (eller hjelpeagenter),
  hver med bare kildene den delen trenger. Kortene om toksisitet og
  forgiftning får sin egen korte økt, og den tar ikke med seg kilder eller
  tekst fra de andre delene.
- **Bare stoffets rad.** Fra tabeller over terapeutiske, toksiske og dødelige
  konsentrasjoner hentes bare raden for stoffet, ikke hele tabellen.
- **Et kort som fortsatt stoppes,** skrives ikke. Står det i grunnversjonen,
  står det urørt som der; ellers legges det ikke til. Kuratoren fester en
  `merknad` til kortet (`anker: {"objekt": …}`), eller til seksjonen
  (`anker: {"seksjon": …}`) når kortet ikke finnes, som begynner «Stoppet av
  sikkerhetsfilteret:» og sier hva som mangler. Evidensjournalen sier det
  samme, og dekningsmatrisen fører området som `utsatt_sikkerhetsfilter`,
  både når kortet står urørt og når det ikke finnes: begrunnelsen sier hva som
  mangler, og `sok` hva som ble forsøkt (ikke `tomt_begrunnet`, som betyr at
  ingen dokumentasjon finnes). Selvtesten kvitterer ikke ut punktet: beviset
  for porten `dekning` nevner hver nøkkel som er utsatt, og databasen stopper
  `til_kontroll` ellers. Resten av siden skrives ferdig, og grenen sendes til
  kontroll som vanlig. Kortet står også under «mangler» i rapporten. Når
  grenen er publisert, gir køen stoffet ut igjen til en oppfølging
  (`oppfolging`) når ventetiden er gått (`docs/kurateringsko.md`), så kortene
  ikke blir liggende.
- **Ingen omvei.** Det som ble stoppet, skrives aldri på nytt i en annen form,
  med andre ord eller av en annen økt eller agent for å komme forbi filteret.
  Fagansvarlig kan selv føre inn tekst fra en annen kilde.

## Kontrollen

Kontrolløren følger `docs/kontrollorinstruks.md`: uavhengig av kuratoren slår
den først opp de sentrale påstandene i kildene selv, og leser kuratorens
begrunnelser etterpå. Den kontrollerer de ufravikelige kravene med egne
oppslag (særlig tallene, preparatomtalene og de beskyttede norske dataene), åpner en sperrende tråd festet til kortet og
feltet for hver endring som må gjøres og en merknad for et forslag, og
godkjenner bare når ingen sperrende tråd står åpen og kravene er oppfylt.
Godkjenningen sier hva som er kontrollert.

## Bakgrunnen og loggen

Protokollen er overført fra ChatGPT-monografikuratorens arbeid (de novo-
piloten for citalopram 2026-10-13 og evidensjournalene i
`docs/kurateringsjournal/`), `docs/monografkuratering.md` og
`docs/bivirkninger.md`, og tilpasset kurateringsgrenene. Kontrollpunktene
var de 37 piloten dekket; siden har modellen fått «Fenomenologi» i
«Virkninger» (2026-10-22), så de er 38 (testen `kuratorprotokoll.test.ts`
holder dem i takt med modellen og piloten).

- 2026-10-16: første versjon (fase E2 i [fremdriften for kurateringsgrenene](https://github.com/peohol/nanomol/blob/b084910763c073a6a93ef35acf522aaac8a59299/docs/kurateringsgrener-fremdrift.md)).
  Den opprinnelige teksten i ChatGPT-kuratorskillen står ikke i repoet; når
  den finnes, sammenlignes den med protokollen, og det strengeste kravet
  gjelder.
- 2026-10-17: «Erfaringer fra kontrollen», fra kontrollørens funn i piloten og
  de novo-runde 2. Ingen krav er svekket. Nøkkeltallene i viktige data
  behandles som beskyttede, slik kontrolløren og fagansvarlig allerede har gjort
  i flere grener.
- 2026-10-19: kontrolløren er en egen Claude-agent i et eget prosjekt
  (`docs/kuratering-prosjekt.md`), og ChatGPT-kontrolløren er slått av.
  Kontrolløren slår opp de sentrale påstandene selv før den leser kuratorens
  begrunnelser. Ordningen der fagansvarlig ga videre en melding fra
  kontrolløren, gjelder ikke lenger, siden kontrolløren skriver i grenen selv.
  Ingen krav er svekket.
- 2026-10-22: «Konsentrasjonene i teksten». Konsentrasjonene merkes, så
  leseren ser dem i måleenheten sin (fagansvarlig). Tallene står fortsatt som
  i kilden. Ingen krav er svekket.
- 2026-10-22: «Nesten-duplikater» (fagansvarlig): et tall som bare er et annet
  avrundet, står ikke ved siden av det. Ingen krav er svekket: en forskjell som
  kan ha betydning, vises fortsatt (krav 6). Kroppens egne stoffer (natrium,
  bikarbonat og lignende) merkes ikke som konsentrasjoner, siden de ellers ble
  vist i enheter som ikke gir mening for dem.
- 2026-10-22: «Konsentrasjonene i teksten» (fagansvarlig): ordrette sitater,
  etanol og litium merkes ikke, samme tall i to enheter står bare én gang, og
  skrivemåten når flere tall deler én enhet er beskrevet. Ingen krav er
  svekket: tallene står fortsatt som i kilden.
- 2026-10-23: krav 3 (fagansvarligs faste avgjørelse): referanseområdet er
  alltid det fra de norske harmoniseringsprosjektene, og AGNPs område står
  bare i TDM-kortet. Kravet om å stoppe og spørre et menneske når en kilde
  tyder på at en beskyttet verdi er feil, gjelder ikke lenger et avvikende
  AGNP-område eller et annet internasjonalt område: AGNPs områder bygger på
  varierende doser og prøvetidspunkter, og fagansvarlig har avgjort det én gang
  for alle sider.
- 2026-10-23: «Enzymaktivitet» (fagansvarlig): farmakogenetiske fenotyper
  skrives som økt, normal, redusert eller manglende enzymaktivitet, ikke som
  «ultrarask» eller «langsom omsetter». Ingen krav er svekket: kategorien
  følger fortsatt kilden, og sitater står som kilden skrev dem.
- 2026-10-23: «Overskrifter» (fagansvarlig): en lang tekst med flere deler
  får overskrifter på nivå 1 og 2, og vaktmesteren kan sette dem inn der de
  mangler. Ingen krav er svekket: en overskrift er ingen påstand, og
  påstandene og kildene står i teksten.
- 2026-10-23: «Overskrifter»: et avsnitt med bare en etikett og kolon er en
  overskrift i forkledning, og vaktmesteren gjør det om til en ekte overskrift
  med de samme ordene. Ingen krav er svekket: ingen påstand eller sitering
  endres.
- 2026-10-23: «Overskrifter»: en etikett og kolon først i et avsnitt som
  navngir en del av kortet, er også en overskrift i forkledning, og
  vaktmesteren gjør den om til en ekte overskrift med de samme ordene (etter
  forslag fra kontrolløren). Ingen krav er svekket: ingen påstand eller
  sitering endres.
- 2026-11-20: krav 3 (fagansvarligs faste avgjørelse): perioden for
  Referanseområdeprosjektet er 2005–2008, og slik skrives den på fagsidene.
  Belegget er kildedokumentet selv (`originaldata/Psykofarmaka.pdf`), som
  skriver 2005–2008 ved hver datalinje og aldri 2005–2007; referansens tittel
  sier det samme. 16 publiserte sider skrev 2005–2007, arvet fra importfilene
  (sak #528); vaktmesteren rettet dem. Ingen krav er svekket: ingen
  referanseområde, persentil eller dose er endret, bare perioden.
  To forbehold fra ChatGPT-kontrollen av PR #527 står i regelen: en tittel med
  et årstallsspenn er ikke i seg selv belegg for en datainnsamlingsperiode, og
  kilden oppgir spennet som en del av prosjektets navn, ikke som en
  prøvetakingsperiode. Årstallene skrives derfor som prosjektbetegnelse, slik
  at regelen ikke tvinger fram en påstand kilden ikke dokumenterer.
- 2026-11-23: krav 8 og «Farmakogenetikk i teksten» (fagansvarligs avgjørelse,
  sakene #533 og #437): CYPinfo er den eneste automatiske farmakogenetiske
  kilden, og ClinPGx, CPIC og DPWG er vanlige vitenskapelige kilder. Et
  klinisk vesentlig farmakogenetisk forhold CYPinfo ikke dekker, omtales
  derfor redaksjonelt, med terskelen og formen som står der. Ingen krav er
  svekket: kravene om kilde til hver påstand, om at ingenting finnes på, og om
  at et automatisk lag ikke dupliseres, gjelder uendret, og en opplysning uten
  handling for leseren skrives fortsatt ikke.
- 2026-11-23: «Farmakogenetikk i teksten»: overlappen med CYPinfo står nå som
  én faseavhengig regel, lest av `CYPINFO_VISES_FOR`, i stedet for ett vilkår
  i terskelen og et unntak i punktet under. Krav 8 sier dessuten at
  funksjonstesten ennå ikke dekker CYPinfo, så den kontrollen står som
  gjenstående. Ingen krav er svekket: regelen er den samme i begge faser som
  før, og utvalgskriteriet om handling for leseren er strammet, ikke løsnet,
  ved at kontrolløren sperrer på det.
- 2026-11-24: krav 8 er rettet etter at Dev gjorde de to forholdene ferdig.
  Funksjonstesten dekker nå CYPinfo (kontrollene `cypinfo` og `cypinfovisning`,
  sak #437), så setningen om at den ikke gjør det, og den gjenstående
  kontrollen den påla, er tatt ut. Men den dekker den **ikke** når siden er
  koblet og oppslaget gir null legemidler: da er testen grønn uten
  visningskontroll (sak 557). Det står som et sperrende forbehold i kravet, og
  er ikke et unntak kuratoren kan se bort fra. ClinPGx-visningen er fjernet fra appen, så
  avsnittet om overlapp «i overgangen» er tatt ut; det beskrev en tilstand som
  ikke finnes lenger. Ingen krav er svekket: kravet om at et automatisk lag
  ikke dupliseres, gjelder uendret, og en grønn funksjonstest bekrefter at
  visningen bygges, ikke at CYPinfos innhold er faglig riktig. Akseptkontrollen
  (sak #533) godkjente **gjengivelsen** mot CYPinfos eget API, og validerte
  ikke kildens egne anbefalinger; de står på kildeeierens ansvar, og en
  mistanke om feil i innholdet meldes til CYPinfo. Kravet er dermed ikke
  utvidet: kuratoren og kontrolløren kontrollerer det automatiske laget etter
  krav 8, og revaliderer ikke kildeanbefalingene per side.
- 2026-11-25: funksjonstesten etter publiseringen kjøres samlet for sidene som
  er publisert i samme runde, høyst `MAKS_STOFFER` (for tiden 25) per jobb og i
  så få jobber som mulig (arbeidsflyten, steg 10), fordi hver jobb gir en gren
  i repoet. Grenreglene for trådene står i
  `docs/kuratering-prosjekt.md`, «Grenene i GitHub» (sak #581). Ingen krav er
  endret.
- 2026-12-09: dokumentasjonsoppryddingen (sak #743). Reglene for seksjonene
  med faste kort er flyttet hit fra `docs/monografkuratering.md`, så
  protokollen er den ene plassen for dem (krav 9, «Seksjonene med faste
  kort»), med at verken databasen eller prøvepubliseringen avviser en
  overskrift som ikke står i lista. Regelen om overlapp med CYPinfo sier nå
  bare det som gjelder, siden visningen har vært slått på for alle siden
  2026-11-23. Ingen krav er svekket eller endret: reglene står som før, og
  regelen for fasen der bare systemarkitektene ser CYPinfo, står i én setning.
- 2026-12-13: «Når rundene ikke fører fram» i fase 9 (sak #934, etter de
  felles app-prinsippene om arbeid som står fast). Står en sperrende tråd
  åpen etter to rettingsrunder, eller er grenen ikke godkjent etter tre, går
  saken til fagansvarlig på et valgkort før en ny runde. Grensene er de samme
  som for PR-kontrollen (`docs/pr-kontrollstandard.md` §8). Ingen krav er
  svekket: kontrolløren godkjenner fortsatt bare det den selv har
  kontrollert, og en avgjørelse fra fagansvarlig føres inn og følges som før.
- 2026-12-24: «Påvirkning av kjøreevne» (fagansvarliges bestilling, sak #1270):
  regler for den nye seksjonen med faste grenser, førerkortvurdering og
  varseltrekant. Grensene kommer bare fra forskriften og gjelder fullblod, den
  faglige vurderingen hentes fra rapporten som gjorde den, og varseltrekanten er
  et automatisk lag. Reglene gjelder fra seksjonen finnes i appen (sak #1271).
  Ingen krav er svekket.
- 2026-12-24: «Påvirkning av kjøreevne» er avstemt mot seksjonen slik den ble i
  appen (sak #1274). Appen viser de gjeldende grensene, fullblod, hvilken
  forbindelse grensen gjelder og omregningsfaktorene selv, så de er et automatisk
  lag og gjentas ikke (krav 8). Unntaket for legemidler etter resept vises ikke
  av appen og skal stå i teksten. Ingen krav er svekket.
