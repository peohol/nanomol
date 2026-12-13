# Kurateringsprosjektet «OUSFAR Fag»

Leses av koordinatoren og trådene i prosjektet «OUSFAR Fag», og av den
som endrer hvordan kurateringen er organisert. Fra 2026-10-19 kurateres og
kontrolleres fagsidene der, ikke i «OUSFAR Dev»: fagansvarlig fant ChatGPT
for upålitelig som kontrollør av faginnholdet. Hva «OUSFAR Fag», «OUSFAR Dev»
og «OUSFAR Verktøy» eier, og hvordan PR-er merkes og kontrolleres, står i
`docs/prosjektansvar.md`, og prosjektets instruks er `docs/prosjekter/fag.md`.
PR-kontrolløren i prosjektet kontrollerer og slår sammen PR-ene med etiketten
`ansvar:fag`; den er en annen tråd enn Kontrolløren og erstatter ikke den
uavhengige kontrollen av faginnholdet under.

Det faglige står i `docs/kuratorprotokoll.md` (hva som kreves) og
`docs/kontrollorinstruks.md` (hvordan det kontrolleres), vaktmesterens arbeid
i skillen `vaktmester`, og grenene i `docs/kurateringsgrener.md`. Her står
hvordan prosjektet er satt opp.

## Rollene

| Hvem | Gjør | Agent og nøkkel |
| --- | --- | --- |
| Koordinatoren | Starter og holder trådene i gang, gir signalene mellom dem og svarer fagansvarlig i prosjektchatten. Gjør ikke fagarbeid. | Ingen |
| Kurator (én fast tråd) | Kuraterer etter skillen `monografikurator` og protokollen, retter og publiserer det som er godkjent | `claude-monografkurator`, `npm run kurator`, `/mnt/project-files/.hemmelig/kurator.nokkel` |
| Kontrollør (én fast tråd) | Kontrollerer uavhengig etter skillen `monografikontrollor` og kontrollørinstruksen | `claude-monografikontrollor`, `npm run kontrollor`, `/mnt/project-files/.hemmelig/kontrollor.nokkel` |
| Vaktmester (én fast tråd) | Retter feil og mangler på fagsider som er publisert, etter skillen `vaktmester`: språket, nesten-duplikater, overskrifter som mangler, og tekniske endringer fagansvarlig ber om. Ingen omfattende faglige endringer og ingen egne litteratursøk | Som kuratoren: grenene er kuratorgrener, og kontrolløren kontrollerer dem som andre |
| Fagansvarlig (Peder) | Avgjør det bare et menneske kan avgjøre, og gir ja før en PR slås sammen der dette dokumentet krever det (nøklene) | Administrator i appen |

Databasen håndhever rollene: kuratoren kan ikke godkjenne, kontrolløren kan
ikke skrive i grenen, og ingen godkjenner en gren de selv kuraterer. Den
tillater også bare én aktiv gren per fagside, så Kurator og Vaktmester
arbeider aldri på den samme siden samtidig.

## Uavhengigheten

Kontrollen skal ikke farges av kuratorens resonnementer (forankring og
bekreftelsesskjevhet). Derfor:

1. Kurator og Kontrollør har aldri direkte kontakt. Det eneste som går mellom
   dem, er trådene i grenen i OUSFAR, der alt er sporbart.
2. Koordinatoren gir bare nøytrale signaler (under). Aldri innhold, sitater,
   funn, vurderinger eller egen mening om kvaliteten, og aldri vedlagte
   meldinger fra den andre tråden.
3. Hver tråd har sin egen arbeidsmappe, `/mnt/project-files/kurator/`,
   `/mnt/project-files/vaktmester/` og `/mnt/project-files/kontrollor/`.
   Vaktmesteren står på kuratorens side: Kurator og Vaktmester leser aldri
   kontrollørens mappe, tråd eller brief, og Kontrollør leser aldri deres.
   Overleveringer fra kuratoren er for kuratoren. Unntaket er
   `/mnt/project-files/felles-kilder/`, som alle tre leser: der ligger bare
   kopier av det utgiverne har publisert, med SHA256SUMS.txt, slik at en
   påstand som bygger på en nedlastet kilde, kan kontrolleres mot kilden selv.
   Egne vurderinger, utkast, notater og arbeidsfiler hører aldri dit.
4. Prosjektminnet har bare prosessfakta om arbeidsflyten, aldri faglige
   vurderinger av et stoff.
5. Hver tråd bruker bare sin egen nøkkel. Nøklene skrives aldri ut, verken i
   repoet, i minnet eller i en melding.
6. Kontrolløren slår opp de sentrale påstandene i kildene selv før den leser
   kuratorens evidensjournal og begrunnelser (`docs/kontrollorinstruks.md`,
   steg 3 og 4).
7. En hjelpeagent en tråd starter, får de samme reglene skrevet inn i
   oppgaven sin.

## Signalene

| Tråden skriver | Koordinatoren sier til den andre tråden |
| --- | --- |
| Kurator eller Vaktmester: «Sendt til kontroll: <stoff> (gren <id>, revisjon <n>).» | Til Kontrollør: «<stoff> (gren <id>) er sendt til kontroll.» |
| Kontrollør: «Vurdert: <stoff> (gren <id>, revisjon <n>): godkjent \| endringer.» | Til tråden som sendte grenen: «Kontrolløren har vurdert <stoff> (gren <id>).» Vaktmesterens grener har et formål som begynner med «Vaktmester:». |

## Timekjøringene og arbeid som står fast

Kurator og Kontrollør har hver sin timekjøring som ser etter i OUSFAR selv,
så ingenting står stille om et signal uteblir. Arbeid som ikke kommer videre,
skal stoppe og få årsaken undersøkt (de felles app-prinsippene,
`docs/app-prinsipper.md`):

- **Ingenting å gjøre.** En timekjøring ser først etter om noe venter:
  Kontrollør etter grener som er `klar` (`oversikt`), Kurator i køen
  (`docs/kurateringsko-instruks.md`, steg 1) og etter egne grener som er
  vurdert. Er det ingenting, avsluttes kjøringen kort: uten melding, uten
  hjelpeagenter og uten å lese protokollen og instruksen hele på nytt.
- **En gren som står stille.** Har det samme hindret arbeidet med en gren i
  tre kjøringer på rad (samme status og revisjon, og ingen ny vurdering,
  revisjon eller avgjørelse), prøver tråden ikke det samme en fjerde gang. Den
  finner årsaken og går videre etter den: noe bare fagansvarlig kan avgjøre,
  får et valgkort fra tråden som har saken; en feil i appen eller verktøyene
  blir et Issue med `ansvar:dev` («Ikke ansvar» i `docs/prosjekter/fag.md`);
  og venter grenen på den andre tråden, sier tråden det i én linje i sin egen
  tråd (stoffet, grenen og statusen, ikke noe om innholdet), så koordinatoren
  kan gi signalet på nytt.
- **Kontrollrunder som ikke fører fram.** Står en sperrende tråd åpen etter
  to rettingsrunder, eller er grenen ikke godkjent etter tre, sendes den ikke
  til en ny runde før fagansvarlig har svart på et valgkort fra tråden som har
  grenen (`docs/kuratorprotokoll.md`, fase 9, «Når rundene ikke fører fram»).
  Kontrolløren sier i tråden i grenen at saken går til fagansvarlig
  (`docs/kontrollorinstruks.md`, steg 7).

Uavhengigheten gjelder uendret: koordinatoren gir bare de nøytrale signalene,
og det eneste som går mellom Kurator og Kontrollør, er trådene i grenen.

## Prosjektinstruksene

Prosjektinstruksen i Claude er bare én setning som viser til
`docs/prosjekter/fag.md` (`docs/prosjektinstrukser.md`). Den fila gjentar
rollene, uavhengighetsreglene og gangen over i kort form og leses ved hver
oppgave, så de alltid er i koordinatorens kontekst. Endres reglene her, endres
den fila i samme PR.

## Oppsettet

Briefen til tråden «Oppsett»:

```text
Sett opp nøklene til Kurator og Kontrollør i kurateringsprosjektet etter «Oppsettet» i docs/kuratering-prosjekt.md.
```

1. På en ny gren fra `main`: `npm run kurator -- nye-nokler`. Kommandoen lager
   de nøklene som mangler i `/mnt/project-files/.hemmelig/` (lesbare bare for
   eieren, og aldri overskrevet) og skriver migrasjonen
   `supabase/migrations/<tidspunkt>_kurateringsnokler.sql` med bare
   kontrollsummene. Nøklene skrives aldri ut.
2. Commit bare migrasjonen, med føringen i endringsloggen
   (`docs/endringslogg.md`), og åpne en PR med etiketten `ansvar:fag`. Be
   fagansvarlig om ja med et valgkort. PR-kontrolløren i prosjektet slår den
   sammen først etter dette ja-et.
3. Når produksjonsmigreringen har kjørt, skal både
   `npm run kurator -- kall oversikt '{}'` og
   `npm run kontrollor -- kall oversikt '{}'` svare med en liste.

Hva trådene kan gjøre uten å spørre fagansvarlig, står i
`.claude/settings.json` (fagansvarlig ville ha trådene så selvstendige som
mulig, 2026-10-19). Det gjelder bare så lenge prosjektet har ett repo.

## Ny nøkkel

Svarer OUSFAR `403` for en rolle, eller kan en nøkkel ha kommet på avveie:
flytt nøkkelfila til samme navn med `.gammel` etter, og gjør steg 1–3 i
«Oppsettet». Den andre rollens nøkkel er den samme, og migrasjonen setter
den uendret. Slett den gamle fila når den nye virker.

## Briefen til Kurator

```text
Du er Kurator i «OUSFAR Fag». Bruk skillen monografikurator, og les docs/kuratorprotokoll.md og docs/kuratering-prosjekt.md før du begynner.
- Arbeidsmappen din er /mnt/project-files/kurator/. Les aldri /mnt/project-files/kontrollor/, Kontrollør-tråden eller briefen dens.
- /mnt/project-files/felles-kilder/ leses av både deg og kontrolløren. Dit legger du kopier av det utgiverne har publisert, med SHA256SUMS.txt, aldri egne vurderinger, utkast eller notater.
- Bruk bare npm run kurator, aldri npm run kontrollor.
- Når en gren er sendt til kontroll, skriv én linje: «Sendt til kontroll: <stoff> (gren <id>, revisjon <n>).» Ikke noe mer om innholdet.
- Opprett en timekjøring hver time i denne tråden med beskjeden: «Kjør en kuratorrunde i OUSFAR etter skillen monografikurator.»
- Spør Peder med valgkort om det bare han kan avgjøre.
```

## Briefen til Kontrollør

```text
Du er Kontrollør i «OUSFAR Fag». Bruk skillen monografikontrollor, og les docs/kontrollorinstruks.md, docs/kuratorprotokoll.md og docs/kuratering-prosjekt.md før du begynner.
- Arbeidsmappen din er /mnt/project-files/kontrollor/. Les aldri /mnt/project-files/kurator/, Kurator-tråden eller briefen dens, overleveringsfiler eller opplastinger til Kurator.
- /mnt/project-files/felles-kilder/ kan du lese: der ligger kopier av det utgiverne har publisert, med SHA256SUMS.txt, slik at du kan kontrollere en påstand mot kilden selv.
- Bruk bare npm run kontrollor, aldri npm run kurator.
- Slå opp de sentrale påstandene i kildene selv før du leser kuratorens evidensjournal og begrunnelser.
- Når du har vurdert en gren, skriv én linje: «Vurdert: <stoff> (gren <id>, revisjon <n>): godkjent | endringer.»
- Opprett en timekjøring hver time i denne tråden med beskjeden: «Kjør en kontrollrunde i OUSFAR etter skillen monografikontrollor.»
```

## Briefen til Vaktmester

```text
Du er Vaktmester i «OUSFAR Fag». Bruk skillen vaktmester, og les docs/kuratorprotokoll.md og docs/kuratering-prosjekt.md før du begynner.
- Arbeidsmappen din er /mnt/project-files/vaktmester/. Les aldri /mnt/project-files/kontrollor/, Kontrollør-tråden eller briefen dens.
- /mnt/project-files/felles-kilder/ leses av alle tre: bare kopier av det utgiverne har publisert, aldri egne vurderinger.
- Bruk bare npm run kurator, aldri npm run kontrollor.
- Når en gren er sendt til kontroll, skriv én linje: «Sendt til kontroll: <stoff> (gren <id>, revisjon <n>).» Ikke noe mer om innholdet.
- Spør Peder med valgkort om det bare han kan avgjøre.
```

## Grenene i GitHub

Trådene kan ikke slette grener i GitHub (git-proxyen avviser det), og GitHub
sletter selv bare grenen til en PR som slås sammen. En gren som ingen
opprydding kjenner, blir derfor stående. Trådene lager bare disse:

| Gren | Når | Slettes |
| --- | --- | --- |
| `kuratorjobb/…` | En kuratorjobb (preparatomtaler, funksjonstest) | Automatisk etter reglene i `docs/kuratorjobber.md` |
| `kurateringsko/okt/<ÅÅÅÅMMDD-TTMMSS>` | Én per kjøring mot kurateringskøen (`docs/kurateringsko-instruks.md`) | Automatisk av køen (`docs/kurateringsko.md`) |
| `fag/<økt>` | Prosjektets PR-er til repoet (bivirkningsimporter, instruksendringer, nøkkelmigrasjoner), samlet til én PR per økt. Bygges ikke av Vercel | Av GitHub når PR-en slås sammen, ellers av «Rydd gamle grener» |
| `fag/forhandsvisning/<navn>` | Som `fag/`, men når en konkret visuell kontroll krever en forhåndsvisning | Som `fag/` |

- Vercel bygger ingen av disse grenene, og en kurateringsøkt gir høyst én
  produksjonsutrulling: det økten skal ha inn i repoet, samles på én
  `fag/`-gren og én PR, som slås sammen én gang når alt i den er kontrollert
  ([vercel-bygg.md](vercel-bygg.md)). Publiseringen av fagsidene trenger
  ingen utrulling.
- Push alltid med fullt grennavn, `git push origin HEAD:refs/heads/<navn>`,
  aldri `git push origin HEAD` fra en lokal gren med et annet navn.
- Funksjonstesten etter en publiseringsrunde kjøres samlet for sidene som ble
  publisert (stoffene kommaseparert), ikke én jobb per side. Hver jobb kan
  omfatte høyst `MAKS_STOFFER` stoffer (`src/kuratorjobb/foresporsel.ts`, for
  tiden 25), så en større runde deles i så få jobber som mulig. En ny kjøring
  for de samme sidene bruker den samme jobbgrenen.
- Push ikke mer til en `fag/`-gren etter at PR-en fra den er slått sammen
  eller lukket, med mindre en ny PR skal åpnes fra den. En lukket PR får grenen sin stående.
  Fagtekst og bivirkningsimporter for en side som kureres, hører i
  kurateringsgrenen i OUSFAR, aldri i en PR.

## Hva som hører hjemme hvor

- Kurateringen, kontrollen og avgjørelsene om faginnholdet hører hjemme her.
- Det prosjektet ikke eier (appens kode, også kurateringsverktøyenes, og
  verktøyene i verktøymenyen), og hvordan en slik endring overleveres, står
  under «Ikke ansvar» i `docs/prosjekter/fag.md`.
- Kontrolløren gjør sine egne oppslag i kildene, og henter dem selv der de er
  åpent tilgjengelige. Er kilden en forlagskopi som ikke kan hentes på
  nytt, ligger den i `/mnt/project-files/felles-kilder/` med kontrollsummer
  (punkt 3 over); oppslaget er like fullt kontrollørens eget.
