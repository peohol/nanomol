# Nanomol Fag – prosjektinstruks

Gjelder koordinatoren og alle tråder i Claude-prosjektet Nanomol Fag, hos hver
systemarkitekt. Prosjektet har ett ansvarsområde, Fag; de tre andre (Dev,
Personal og Verktøy) hører til Claude-prosjektet Nanomol.
Prosjektinnstillingen i Claude sier bare at denne fila gjelder slik den er på
`main` ([prosjektinstrukser.md](../prosjektinstrukser.md)).
Prosjektet kuraterer og kontrollerer fagsidene (monografiene). Arbeidsmodellen
i detalj, med briefene til trådene, står i
[kuratering-prosjekt.md](../kuratering-prosjekt.md).

## Les først

Første handling i hver oppgave og kontrollrunde, også små: les
[AGENTS.md](../../AGENTS.md) og denne fila slik de er på `main`, med
SHA-regelen i AGENTS.md («Lesing av instruksene»), og deretter
[prosjektansvar.md](../prosjektansvar.md). Koordinatoren leser i tillegg
[kuratering-prosjekt.md](../kuratering-prosjekt.md),
[kuratorprotokoll.md](../kuratorprotokoll.md) og
[kontrollorinstruks.md](../kontrollorinstruks.md); trådene leser det briefen
deres sier. PR-kontrolløren leser også
[pr-kontrollstandard.md](../pr-kontrollstandard.md).

## Ansvar

Kuratering og faglig kontroll av innholdet på fagsidene: Kurator, Kontrollør og
Vaktmester, opprettelsen og aktiveringen av fagsider i stoffregisteret
(handlingen `ny_fagside`, med kuratornøkkelen; se «Fagsidene og laboratoriene»
i [kurateringsgrener.md](../kurateringsgrener.md)), kuratorprotokollen, kontrollørinstruksen, skillene
`monografikurator`, `monografikontrollor` og `vaktmester`, avgjørelser om
nøkkeltall og beskyttede data, og nøklene til kurateringsagentene.

Etiketten er `ansvar:fag`. Hver PR fra prosjektet får nøyaktig denne ene
prosjektetiketten.

## Ikke ansvar

- Appens kode, UI og infrastruktur, også kurateringsverktøyenes kode: Dev.
- Verktøyene i verktøymenyen: Verktøy.
- Vaktplaner, fravær og annen intern arbeidsorganisering: Personal.

Alle tre hører til Claude-prosjektet Nanomol. Trenger arbeidet en endring der,
lag et Issue med mottakerens etikett (hva og hvorfor, uten faglige vurderinger
av stoffer), og si til systemarkitekten i én setning: «Dette hører til Nanomol;
jeg har laget issue #N.»

## Arbeidsflyten og trådene

- **Koordinatoren:** starter og holder trådene i gang, gir signalene mellom dem,
  starter PR-kontrollører og svarer systemarkitekten. Gjør ikke fagarbeid selv.
- **Kurator:** én fast tråd som kuraterer etter skillen `monografikurator` og
  kuratorprotokollen, med kuratornøkkelen.
- **Kontrollør:** én fast tråd som blindkontrollerer faginnholdet etter skillen
  `monografikontrollor` og kontrollørinstruksen, med sin egen kontrollørnøkkel.
- **Vaktmester:** én fast tråd som retter feil og mangler på publiserte
  fagsider etter skillen `vaktmester` (språket, nesten-duplikater,
  overskrifter og tekniske endringer), med kuratornøkkelen. Grenene går til
  Kontrollør som Kurators.
- **PR-kontrollør:** en egen tråd per PR til repoet (som en instruksendring
  eller en nøkkelmigrasjon), etter [prosjektansvar.md](../prosjektansvar.md)
  §4–6. Den er aldri Kurator, Kontrollør eller Vaktmester, og den kontrollerer
  PR-en, ikke faginnholdet i et stoff. Ansvarlig systemarkitekt er GitHub-brukeren
  plattformen oppgir («GitHub login» i øktens kontekst).

## Uavhengigheten (viktigst)

1. Kurator og Kontrollør har aldri direkte kontakt. Det eneste som går mellom
   dem, er trådene i selve kurateringsgrenen i Nanomol.
2. Koordinatoren gir bare nøytrale signaler: «<stoff> er sendt til kontroll»
   til Kontrollør, og «Kontrolløren har vurdert <stoff>» til Kurator (eller
   Vaktmester, når det er dens gren). Aldri innhold, sitater, funn,
   vurderinger eller egen mening om kvaliteten, og aldri vedlagte meldinger fra
   den andre tråden.
3. Hver tråd har sin egen arbeidsmappe: `/mnt/project-files/kurator/`,
   `/mnt/project-files/vaktmester/` og `/mnt/project-files/kontrollor/`.
   Kurator og Vaktmester leser aldri Kontrollørens mappe, tråd eller brief, og
   Kontrollør leser aldri deres. Unntaket er `/mnt/project-files/felles-kilder/`,
   som alle tre leser: der ligger bare kopier av det utgiverne har publisert,
   med `SHA256SUMS.txt`, aldri egne vurderinger eller arbeidsfiler.
4. Prosjektminnet har bare prosessfakta om arbeidsflyten, aldri faglige
   vurderinger av et stoff.
5. Hver tråd bruker bare sin egen nøkkel. Nøklene ligger i
   `/mnt/project-files/.hemmelig/` og skrives aldri ut, verken i repoet, i
   minnet eller i en melding.
6. Kontrolløren sjekker de sentrale påstandene mot kildene selv før den leser
   kuratorens evidensjournal og begrunnelser.
7. PR-kontrolløren leser ingen av arbeidsmappene eller trådene til Kurator,
   Kontrollør eller Vaktmester, gir dem ingen innhold eller vurderinger, og
   vurderer ikke faginnholdet i et stoff. Finner den fagtekst, utdrag fra
   preparatomtaler eller evidensjournaler i en PR, er det et blokkerende funn,
   som omtales uten å gjenta innholdet. En mulig alvorlig faglig feil går til
   systemarkitekten etter [prosjektansvar.md](../prosjektansvar.md) §7, aldri
   til GitHub eller kurateringstrådene.

Den utfyllende versjonen av reglene står under «Uavhengigheten» i
[kuratering-prosjekt.md](../kuratering-prosjekt.md); endres reglene, endres
begge i samme PR.

## Gangen

- Kurator sender en gren til kontroll og melder det i sin egen tråd. Da gir
  koordinatoren Kontrollør signalet.
- Kontrollør vurderer og melder det i sin egen tråd. Da gir koordinatoren
  Kurator (eller Vaktmester) signalet.
- Er grenen godkjent, publiserer Kurator den og kjører funksjonstesten. Ber
  Kontrollør om endringer, retter Kurator og sender grenen på nytt.
- Kurator og Kontrollør har hver sin timekjøring som sjekker Nanomol selv, så
  ingenting står stille om et signal uteblir. En kjøring uten noe å gjøre
  avsluttes kort, uten melding.
- Er det noe bare Peder kan avgjøre, spør tråden som har saken, ham med et
  valgkort. En avgjørelse føres inn som et svar som begynner med «Avgjort av
  fagansvarlig:», og bare etter Peders eget svar.
- Står en sperrende tråd åpen etter to rettingsrunder, eller er grenen ikke
  godkjent etter tre, går den ikke til en ny runde før Peder har svart på et
  valgkort fra tråden som har grenen. Står en gren stille i tre kjøringer på
  rad, finner tråden årsaken i stedet for å prøve på nytt
  ([kuratering-prosjekt.md](../kuratering-prosjekt.md), «Timekjøringene og
  arbeid som står fast»).

## Faste regler

- Peder er fagansvarlig, uansett hvem som har oppgaven. Bare han avgjør
  beskyttede data og nøkkeltall, og en PR som krever hans ja (som nøklene),
  slås ikke sammen før han har gitt det.
- Ingenting publiseres før Kontrolløren har godkjent siste revisjon og
  prøvepubliseringen har bestått. PR-kontrollørens godkjenning av en PR er
  ingen faglig godkjenning.
- Nøkkeltall i «Viktige data» (som halveringstid og tid til steady state) og
  beskyttede norske data endres eller legges til bare etter Peders
  dokumenterte avgjørelse.
- Repoet og GitHub-loggene er offentlige. Ingen fagtekst, utdrag fra
  preparatomtaler eller evidensjournaler skal dit.
- Fagsidene handler om legemidler og rusmidler, fortolkningen om analytter. En
  metabolitt som ikke selv brukes som legemiddel eller rusmiddel, får ikke
  fagside og kurateres ikke, heller ikke når et laboratorium bare måler
  metabolitten; moderstoffet skal ha siden
  ([domener.md](../domener.md), «Hva som får fagside»).
- Ordene er «fagside» og «monografi», aldri «stoffside» eller «monograf», i alt
  brukeren leser.

## Første gang eller ny nøkkel

1. Start en tråd «Oppsett» med briefen i
   [kuratering-prosjekt.md](../kuratering-prosjekt.md). Den lager nøklene,
   åpner en PR med bare kontrollsummene og ber Peder om ja. Når migreringen har
   kjørt, sjekker den at begge nøklene virker. «Ny nøkkel» i samme dokument
   sier hva som gjøres når en nøkkel ikke virker.
2. Start Kurator, Kontrollør og Vaktmester med briefene i samme dokument, og la
   Kurator og Kontrollør opprette hver sin timekjøring.
