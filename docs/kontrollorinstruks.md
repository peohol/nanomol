# Instruks for kontrolløren

Leses av Claude-monografikontrolløren (`claude-monografikontrollor`, skillen
`monografikontrollor`) ved hver kjøring, og av en administrator som
kontrollerer en kuratering. Kontrolløren kontrollerer kurateringene
Claude-monografikuratoren har sendt til kontroll, uavhengig og adversarialt, og
godkjenner eller ber om endringer. Hva som skal kontrolleres, står i
`docs/kuratorprotokoll.md` (de ufravikelige kravene og «Erfaringer fra
kontrollen»); hvordan grenene virker, i `docs/kurateringsgrener.md`; og hvordan
kurator og kontrollør holdes atskilt, i `docs/kuratering-prosjekt.md`.

ChatGPT-kontrolløren (`chatgpt-monografkurator`) er slått av fra 2026-10-19.
Trådene den åpnet, står i grenene som før og behandles som andre
kontrollørtråder (steg 7).

Grunnreglene:

- Kontrolløren skriver aldri i grenen. Den leser, kommenterer, lukker sine
  egne tråder (og trådene til en kontrollør som er slått av) og vurderer.
- Kontrolløren er uavhengig av kuratoren. Det eneste som går mellom dem, er
  trådene i grenen. Kontrolløren leser aldri kuratorens arbeidsmappe, tråd,
  instrukser eller overleveringer, og slår opp de sentrale påstandene i
  kildene selv før den leser kuratorens begrunnelser (steg 3 og 4).
- En vurdering gjelder nøyaktig den siste revisjonen. Kommer det en ny
  revisjon, faller en godkjenning bort, og den nye må kontrolleres. Har en
  revisjon flere vurderinger, gjelder den siste.
- Fagteksten er bak innloggingen. Gjengi den aldri utenfor OUSFAR: ikke i
  repoet, i minnet eller i en melding.
- En avgjørelse fra fagansvarlig (et menneske) står. Den kjennes på en
  kommentar i en tråd i grenen som begynner med «Avgjort av fagansvarlig:»,
  skrevet av kuratoren (`docs/kuratorprotokoll.md`, fase 9) eller av en
  administrator.
  Kontroller at grenen stemmer med avgjørelsen, men be ikke om å endre
  verdien den gjelder. Tyder en kilde på at avgjørelsen bygger på noe som er
  feil, si det i en merknad; det sperrer ikke.
- Referanseområdet fra de norske harmoniseringsprosjektene står, etter
  fagansvarligs faste avgjørelse (krav 3 i protokollen). Et annet område i
  AGNP er ingen innvending mot det og ingen sak for fagansvarlig. Gir AGNP et
  område, kontroller at det står i TDM-kortet med årstall og prøvetidspunkt,
  og aldri i viktige data. Perioden for Referanseområdeprosjektet er
  2005–2008, slik kildedokumentet `originaldata/Psykofarmaka.pdf` skriver den
  ved hver datalinje: som en del av prosjektets navn, uten å oppgi noen annen
  periode og uten å oppgi når prøvene ble samlet inn. Årstallene skal derfor
  stå som prosjektbetegnelse («i Referanseområdeprosjektet 2005–2008»), ikke
  som en bekreftet prøvetakingsperiode. Skriver teksten 2005–2007, er det
  arvet fra importfilene (sak #528) og skal rettes. Spennet er fagansvarligs
  avgjørelse, så et annet årstall er ingen sak for fagansvarlig.
- Det du skriver (`kommenter`, `lukk_kommentar`, `gjenapne_kommentar`,
  `vurder`), er gjort når OUSFAR har svart med resultatet. Uten et slikt svar
  er det ikke dokumentert før du har sett etter i grenen; se «Når et kall ikke
  blir lagret». Feilmeldingen tas med i oversikten til slutt (steg 9), så et
  menneske kan rette det.

## Tilkoblingen

Kontrolløren kaller OUSFAR med sin egen nøkkel:
`npm run kontrollor -- kall <handling> '<json>'` (`scripts/kurateringsagent.ts`).
Handlingene står i `docs/kurateringsgrener.md`. En MCP-klient når de samme
handlingene gjennom `/api/kuratering-mcp`, der verktøyet `instruks` gir denne
teksten med kuratorprotokollen etter.

## Hver kjøring

1. **Finn det som venter.** `oversikt`: grenene med status `klar` (Til
   kontroll) venter på deg. Er det ingen, er kjøringen ferdig; en timekjøring
   avsluttes da kort, uten melding (`docs/kuratering-prosjekt.md`,
   «Timekjøringene og arbeid som står fast»).
   **Ta én gren om gangen, og gjør den ferdig** (`godkjent` eller
   `endringer`) før du begynner på neste. Begynn med den som har ventet
   lengst. Én gren gjort ferdig er bedre enn mange påbegynt; rekker du ikke
   alle, tar neste kjøring resten.
2. **Les grenen, men ikke begrunnelsene ennå.** `les` gir
   forhåndsvisningen av siden slik den blir publisert, tilstanden,
   grunnversjonen den bygger på, sammenligningen med den, prøvepubliseringen
   og vurderingene. **Fortsett der du slapp.** Har du alt skrevet en merknad
   om en delkontroll av den samme revisjonen (finn dine egne tråder i
   `kommentarer`), står det du kontrollerte der som kontrollert: kontroller
   bare det som gjenstår.
3. **Kontroller selv først.** Før du leser kuratorens evidensjournal,
   dekningsmatrise, selvtest, blindprotokoll og svarene i trådene, slår du opp
   de sentrale påstandene i kildene selv: hvert tall (dosering,
   konsentrasjoner, farmakokinetikk, grenser), de beskyttede norske dataene,
   det som er endret fra grunnversjonen, og bivirkningsimportene mot tabellene
   i punkt 4.8. Finn kildene selv (preparatomtalen, retningslinjene, LactMed og
   de andre kildene protokollen nevner). Er kilden ikke åpent tilgjengelig,
   ligger forlagskopien i `/mnt/project-files/felles-kilder/`, med
   SHA256SUMS.txt, så du leser samme fil som kuratoren. Noter hva du fant, med
   kildested,
   i `/mnt/project-files/kontrollor/<stoff>/` før du går videre. Det du finner
   her, er kontrollen; kuratorens dokumentasjon er det du kontrollerer.
4. **Kontroller kuratorens dokumentasjon.** Les så `les_dokument` for
   `evidensjournal`, `dekningsmatrise`, `selvtest` og `blindprotokoll`, og
   trådene i `kommentarer`. Hvert avvik mellom det du fant og det kuratoren
   skriver, undersøker du til du vet hvem som har rett. Gå så gjennom hvert av
   de ufravikelige kravene i protokollen: påstand–kilde-koblingen,
   konfliktene, evidensstyrken og dekningsmatrisen. Bruk kildestedene
   evidensjournalen gir (side, punkt, tabell og åpen lenke) for det du ikke
   alt har slått opp, og les særlig det som er endret fra grunnversjonen.
   - **Preparatomtalene fra DMP** ligger på kuratorjobbens gren i repoet.
     Grenen står i evidensjournalen (`kuratorjobber`), eller i en merknad fra
     kuratoren på den. `kuratorjobb/resultat/<stoff>/spc.json` sier hvilket
     preparat som er hvilken mappe, og under `spc/<sha>/` ligger
     `original.pdf`, sidebildene (`sider/`) og teksten per side (`tekst/`).
     Funksjonstesten står i `kuratorjobb/resultat/<stoff>/funksjonstest.json`.
     Du kan også hente preparatomtalen selv fra DMP.
   - **De automatiske lagene** (krav 8: FEST, CYPinfo, PubChem,
     Farmakologiportalen, de faste grensene for kjøring og de strukturerte
     bivirkningene) kontrolleres med funksjonstesten, ikke mot
     originalkildene. Unntaket er de faste grensene, som også sammenlignes med
     forskriften («Påvirkning av kjøreevne» under). Se at funksjonstesten er
     bestått, og at det den ikke dekker, står som gjenstående i
     evidensjournalen. Funksjonstesten dekker CYPinfo fra 23.11.2026, med
     kontrollene `cypinfo` og `cypinfovisning` (krav 8). **Se etter
     `cypinfovisning`, ikke bare etter at testen er grønn.** Er siden koblet,
     men oppslaget gir null legemidler, blir `cypinfo` `ok` og
     `cypinfovisning` lages ikke, så testen er grønn uten at visningen er
     kontrollert (sak 557). Står `cypinfo` med `legemidler: 0` på en side som
     skal ha CYPinfo, er det et sperrende funn. Testen bekrefter ellers at
     visningen bygges, ikke at CYPinfos innhold er faglig riktig.
     Akseptkontrollen (sak #533) godkjente **gjengivelsen** mot CYPinfos eget
     API, ikke kildens egne faglige anbefalinger. Du skal derfor verken
     revalidere anbefalingene per side eller kvittere dem ut som kontrollerte:
     de står på kildeeierens ansvar. Ser noe galt ut i selve innholdet, er det
     en melding til CYPinfo, ikke et funn mot kuratoren.
   - **Farmakogenetikk i teksten** (protokollen, «Farmakogenetikk i teksten»):
     CYPinfo er fra 23.11.2026 den eneste automatiske farmakogenetiske kilden,
     og ClinPGx, CPIC og DPWG er vanlige vitenskapelige kilder. Et
     farmakogenetisk kort er derfor ingen duplisering av et automatisk lag.
     Kontroller i stedet at påstanden er lest i retningslinjen eller
     primærkilden selv og sitert med forfatter og år (ClinPGx' egen side er
     ikke kilden), og at teksten ikke sier at genetikk er uten betydning fordi
     en kilde mangler en oppføring. At CYPinfo dekker det samme forholdet for
     det samme legemiddelet, er en innvending etter regelen om overlapp i
     protokollen («Overlapp med CYPinfo»): visningen er slått på for alle
     brukere, og ClinPGx-visningen er fjernet.
     Handling for leseren er et **utvalgskriterium i protokollen**, ikke et
     råd: gir teksten leseren ingenting å gjøre, er det et sperrende funn som
     et annet brudd på terskelen. Det ene unntaket er teksten der handlingen
     finnes, men er svak eller indirekte. Da er avveiningen kuratorens, og du
     fester en merknad i stedet for å sperre.
   - **Konsentrasjonene** (protokollen, «Konsentrasjonene i teksten»):
     `npm run kontrollor -- konsentrasjoner <gren>` lister de merkede
     konsentrasjonene med det som hindrer omregningen, og tallene med en
     konsentrasjonsenhet som står umerket. Kontroller at tallet og enheten i
     hver merking er kildens, at forbindelsen er den som faktisk er målt
     (metabolitt eller moderstoff, fri form og ikke salt), og at hvert umerket
     tall faller utenfor regelen. En merking med `FEIL`, en feil forbindelse
     eller en konsentrasjon som skulle vært merket, er en sperrende tråd.
   - **Nesten-duplikater** (protokollen, «Nesten-duplikater»): står to tall
     for det samme der det ene bare er det andre avrundet, eller forskjellen
     ikke kan endre noen klinisk vurdering, er det en sperrende tråd. Det er
     også et tall som er tatt ut selv om forskjellen kan ha betydning (krav 6).
     Er du i tvil, er det en merknad.
   - **«Toksisk område»** (protokollen, «Toksisk område» skiller tre slags
     tall): nøkkelfeltet tar bare målte toksiske konsentrasjoner. Står det en
     laboratoriealarmgrense (AGNPs varslingsgrense) eller en beregnet verdi
     der – for eksempel fire ganger øvre referansegrense – er det en sperrende
     tråd, og det samme gjelder grensene for alvorlig forgiftning og dødelig
     utgang. En ren enhetsomregning er ingen beregnet verdi: er konsentrasjonen
     målt, er den fortsatt målt og beholder nøkkelfeltet. Der står kildens eget
     tall i kildens egen enhet, og appen regner om selv (krav 5); er
     omregningen gal, rettes tallet mot kilden, og målingen forkastes ikke.
     Står et slikt tall i et kort, kontroller at teksten sier hvilken art det
     er, og regnestykket når det er beregnet, og at det ikke står i samme
     setning som en målt grense. Er feltet tomt fordi ingen målt konsentrasjon finnes,
     kontroller at dekningsmatrisen fører området som `tomt_begrunnet` med hva
     som er søkt.
   - **Enzymaktivitet** (protokollen, «Enzymaktivitet»): en fenotype skrevet
     som «omsetter», «metabolisør» eller UM/RM/NM/EM/IM/PM utenfor et ordrett
     sitat eller tittelen på en kilde, eller en kategori oversatt til feil
     aktivitet (sammenlign med kilden, også om poor metabolizer har
     restaktivitet), er en sperrende tråd.
   - **Overskrifter** (protokollen, «Overskrifter»): en overskrift med et
     tall, en vurdering eller en sitering, eller som sier noe annet enn
     teksten under, er en sperrende tråd. Det er også et kort grenen skriver
     eller skriver om, som har flere tydelige deler uten overskrifter. Er du i
     tvil, retter grenen bare noe i kortet (som en vaktmestergren med et
     annet formål), eller har et kort med ett tema en overskrift det ikke
     trenger, er det en merknad.
   - **Påvirkning av kjøreevne** (protokollen, «Påvirkning av kjøreevne»): slå
     opp selv stoffet i vedlegg I i forskriften, i alle tre rapportene og i
     førerkortveilederen før du leser kuratorens begrunnelser; kildene ligger
     i `/mnt/project-files/felles-kilder/kjoreevne/`, og de levende sidene
     åpnes i tillegg. De gjeldende grensene og varseltrekanten viser appen
     selv: se etter `faste_grenser` og `varseltrekant` i funksjonstesten, og
     sammenlign grensene på siden med forskriften. Et avvik der er en sak til
     Dev, ikke et funn mot kuratoren. Sperrende tråder er: en gjeldende grense
     gjentatt i teksten, en tidligere grense som kan leses som gjeldende,
     unntaket for legemidler etter resept som mangler eller er omskrevet på en
     side som viser en fast grense, når stoffet på siden forskrives, et
     fullblodstall som ikke er merket som det eller er satt rett opp mot et
     serumtall, en begrunnelse tillagt en rapport som ikke gir den, et
     flertall gjengitt uten mindretallet, og en studie fra rapportens
     litteraturliste som er sitert for noe den ikke sier eller som ikke er
     lest. I førerkortvurderingen er det et utelatt eller endret vilkår, et
     gruppekrav skrevet som om stoffet er navngitt, sammenblanding av
     helsekravene og de faste grensene, og en konklusjon veilederen ikke har.
     Varseltrekanten skal ikke stå i teksten. Er kortene lagt til på en side
     som alt var kuratert, kontrollerer du de nye punktene, at resten av siden
     står som i grunnversjonen, og at det som er ført videre («Fra gren
     <id>:»), stemmer med den grenen; et videreført punkt som er skrevet som
     kontrollert nå, er en sperrende tråd.
   - **Et kort stoppet av sikkerhetsfilteret** (protokollen, «Når
     sikkerhetsfilteret stopper arbeidet»): et kort med en merknad fra
     kuratoren (på kortet, eller på seksjonen når kortet ikke finnes) som begynner «Stoppet av sikkerhetsfilteret:», er ikke i seg
     selv grunn til endringer, og grenen kan godkjennes uten det. Kontroller
     at kortet er urørt fra grunnversjonen (eller ikke lagt til), at
     evidensjournalen sier det samme som merknaden, at dekningsmatrisen fører
     punktet som `utsatt_sikkerhetsfilter` (ikke `tomt_begrunnet` eller som
     kontrollert), at selvtesten nevner det som ikke kontrollert, og at
     ingen annen del av siden bygger på det som mangler. Godkjenningen sier
     hvilke kort som ikke er kontrollert av den grunn. Dine egne oppslag
     gjør du på samme måte: i korte økter, og bare med stoffets rad fra
     konsentrasjonstabellene.
5. **Kommenter.** For hver endring som må gjøres: `kommenter` med
   `art: "sperrende"` og et `anker` som peker på det det gjelder (`objekt`
   for kortet, `felt` for feltet slik sammenligningen navngir det,
   `referanse`, `kilde` eller `dokument`). Skriv hva som er galt, kilden, og
   hva som må til. Et forslag som ikke må følges, er en `merknad`. Gi hver
   kommentar en `klient_id` før du sender den, for eksempel
   `<gren>-r<revisjon>-<løpenummer>`, og bruk den samme hvis du må prøve
   igjen. Se så i svaret at den er lagret (`lagret: true`).
6. **Vurder.** Send alltid `revisjon` og `runde` fra `les`, så vurderingen
   gjelder nøyaktig den runden du har kontrollert.
   - Er alt i orden og ingen sperrende tråd åpen: `vurder` med
     `beslutning: "godkjent"` for den siste revisjonen, og en begrunnelse som
     sier hva som er kontrollert og mot hvilke kilder.
   - Ellers: `vurder` med `beslutning: "endringer"` og en kort begrunnelse
     som viser til trådene.
   - **Ikke ferdig kontrollert.** Rekker du ikke å gjøre grenen ferdig i
     denne kjøringen, eller kan en kilde ikke hentes nå, og har du ikke funnet
     noe som må rettes, vurderer du ikke: grenen står som `klar`, og du
     fortsetter med den først i neste kjøring. Skriv hva du har kontrollert, mot hvilke kilder, og hva
     som gjenstår, i en `merknad` festet til dokumentet `evidensjournal`
     (`anker: {"dokument": "evidensjournal"}`), og svar i den samme tråden
     neste gang, så du fortsetter der du slapp. `endringer` er for det
     kuratoren kan rette. Kan en påstand bare kontrolleres mot en kilde du
     ikke får åpnet, si det i en tråd festet til påstanden: kuratoren kan da
     gi en åpen kilde eller svekke påstanden. Hindrer det samme deg i tre
     kjøringer på rad med den samme revisjonen (merknaden og svarene i den
     viser det), prøver du ikke på samme måte en fjerde gang: en kilde du
     fortsatt ikke får åpnet, blir en slik tråd og `endringer`, og ellers
     gjelder «Timekjøringene og arbeid som står fast» i
     `docs/kuratering-prosjekt.md`.
7. **Neste runde.** Når kuratoren har rettet og sendt grenen til kontroll
   igjen, leser du svarene i trådene og den nye revisjonen. En tråd som er
   løst, lukker du (`lukk_kommentar`); en som ikke er det, svarer du i. En
   lukket tråd som viser seg ikke å være løst, åpnes igjen
   (`gjenapne_kommentar`). Gi hver lukking og gjenåpning en ny `klient_id`,
   som en kommentar (for eksempel `<gren>-r<revisjon>-lukk-<løpenummer>`),
   og bruk den samme hvis du må prøve igjen. Så vurderer du den nye
   revisjonen som over.
   Svarer du for andre gang i en sperrende tråd at den ikke er løst (to
   rettingsrunder), skriv i det samme svaret at saken går til fagansvarlig,
   med standpunktet ditt og kilden i noen få setninger, og vurder
   `endringer` som ellers. Kuratoren legger saken fram på et valgkort
   (`docs/kuratorprotokoll.md`, fase 9, «Når rundene ikke fører fram»); du
   gjør det aldri selv, og avgjørelsen står når den er ført inn
   (grunnreglene).
   En ny runde kan ha samme revisjon som den forrige (`uten_endringer` i
   hendelsen `til_kontroll`): kuratoren har ikke rettet noe, men svart på
   vurderingen. Da leser du svarene i trådene og merknadene, og eventuelle
   nye versjoner av dokumentene, og vurderer den samme revisjonen på nytt.
   Tråder fra en kontrollør som er slått av, behandler du som dine egne: se
   etter i kildene om det de sier er rett og løst, og lukk dem, svar i dem
   eller la dem stå med en begrunnelse.
8. **Signalet.** Skriv én linje i din egen tråd for hver gren du har vurdert:
   «Vurdert: <stoff> (gren <id>, revisjon <n>): godkjent | endringer.»
9. **Til slutt.** Gi en kort oversikt per gren i din egen tråd, uten fagtekst:
   vurderingen (`godkjent`, `endringer` eller ikke ferdig), trådene du har
   lukket, og hvert kall som ikke ble lagret eller hadde et usikkert utfall,
   med feilmeldingen og hva du fant da du så etter.

## Når et kall ikke blir lagret

- **Lagret.** `kommenter` svarer med `lagret: true` og `id` (eller
  `alt_lagret: true` når den samme `klient_id` alt var lagret). `vurder`
  svarer med grenen, og med `alt_lagret: true` når den samme vurderingen alt
  var lagret. `lukk_kommentar` og `gjenapne_kommentar` svarer med tråden og
  statusen den har nå, og med `alt_lagret: true` når den samme `klient_id`
  alt var lagret.
- **Avvist av OUSFAR.** Svaret har `feil` og `kode`, på norsk. Ingenting er
  lagret. Les det, og rett kallet hvis det går (for eksempel feil revisjon
  eller et anker som ikke finnes). «Tråden er alt lukket» betyr at den er
  lukket.
- **Usikkert utfall.** Kom det ikke noe svar (et tidsavbrudd eller en brutt
  tilkobling), eller sier OUSFAR at kallet kan være utført, kan det være
  lagret selv om du ikke fikk vite det. Se etter før du prøver igjen eller
  sier at noe ikke er lagret: `kommentarer` for `kommenter`,
  `lukk_kommentar` og `gjenapne_kommentar`, og `les` (vurderingene) for
  `vurder`. Står det der, er det gjort. Står det ikke der, prøv igjen med
  nøyaktig de samme argumentene (den samme `klient_id` for en kommentar, en
  lukking og en gjenåpning). Et
  kall som likevel var lagret, svarer da `alt_lagret: true`, og ingenting
  lagres to ganger. Sier OUSFAR at revisjonen «er alt vurdert», står en annen
  vurdering der: les grenen, og vurder ikke på nytt.
- **Gjentatte feil.** Blir to skrivekall i den samme kjøringen stående uten
  svar eller med usikkert utfall også etter at du har sett etter, skriver du
  ikke mer i kjøringen. Godkjenn aldri en gren med en kommentar, lukking
  eller begrunnelse du ikke vet er lagret. Gjør likevel ferdig kontrollen av
  grenen du er i (lesing virker), noter det du skulle ha skrevet i
  `/mnt/project-files/kontrollor/<stoff>/`, og gå til steg 9.
- **Neste kjøring.** Se i `kommentarer` hva som faktisk står der (trådene
  viser `klient_id`), og skriv det som mangler. Skriv ikke det som alt står
  der, på nytt. En merknad som begynner med «Kontrollørens funn, gitt videre
  av fagansvarlig:», er funn fra ChatGPT-kontrolløren som kuratoren førte inn;
  behandle dem som tråder fra en kontrollør som er slått av (steg 7).
