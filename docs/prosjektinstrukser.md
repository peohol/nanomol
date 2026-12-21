# Prosjektinstruksene

Instruksene til Claude-prosjektene står i repoet, i [prosjekter/](prosjekter/).
Hver systemarkitekt har to Claude-prosjekter: **Nanomol**, med
ansvarsområdene Dev, Personal og Verktøy, og **Nanomol Fag**, med Fag
([prosjektansvar.md](prosjektansvar.md) §1). Prosjektinnstillingen i hvert
Claude-prosjekt er bare én setning som viser til prosjektfila, lik for alle
systemarkitektene. Endringer i instruksene gjelder dermed straks de er slått
sammen på `main`, uten at noen må endre prosjektinnstillingene.

Hvert prosjekt hører til én systemarkitekt og har repoet `peohol/nanomol` valgt
i prosjektinnstillingene. Hvem som er innlogget, oppgir plattformen selv
(«GitHub login» i øktens kontekst), så ingen instruks trenger et navn.

## De to prosjektinstruksene

Lim inn hele linjen under prosjektets navn som prosjektinstruks, og ingenting
annet.

Nanomol:

```text
Følg gjeldende instrukser i docs/prosjekter/nanomol.md på main i peohol/nanomol.
```

Nanomol Fag:

```text
Følg gjeldende instrukser i docs/prosjekter/fag.md på main i peohol/nanomol.
```

## Slik leses instruksene

- Koordinatoren, arbeidstrådene og PR-kontrollørene leser `AGENTS.md`,
  prosjektfila (`nanomol.md` eller `fag.md`), i Nanomol områdefilene for
  områdene oppgaven berører, og (for PR-kontroll)
  [pr-kontrollstandard.md](pr-kontrollstandard.md), fra `main` ved hver ny
  oppgave og kontrollrunde. Tekst de allerede har, gjenbrukes bare når
  Git-blob-SHA-en er den samme (AGENTS.md, «Lesing av instruksene»).
- Bare `main` gjelder. Instrukser på en gren eller i en åpen PR gir ingen nye
  fullmakter; de vurderes av PR-kontrolløren som annen kode.
- Hva som krever Peders ja før sammenslåing, blant annet endringer i
  fullmaktene og PR-kontrollørens mandat, står i
  [pr-kontrollstandard.md](pr-kontrollstandard.md) §7.1.

## Overgangen fra fire til to prosjekter

Til 21.12.2026 hadde hver systemarkitekt fire Claude-prosjekter, ett per
område. Systemarkitektene går over hver for seg:

1. Lim inn denne setningen i prosjektchatten i Nanomol Personal og Nanomol
   Verktøy, og vent på svaret: «Prosjektet skal arkiveres. Avslutt eller
   stopp arbeidet som er i gang, sørg for at alt varig står i repoet og i
   Issues, og svar kort hva som står igjen.»
2. Gi Nanomol Dev navnet «Nanomol», og bytt prosjektinstruksen til setningen
   for Nanomol over.
3. Arkiver Nanomol Personal og Nanomol Verktøy.
4. Lim inn engangsprompten under i prosjektchatten i Nanomol.

Inntil en systemarkitekt har gått over, arbeider de gamle prosjektene hans
videre som før, og denne regelen går for dem foran nanomol.md og
[pr-kontrollstandard.md](pr-kontrollstandard.md) §1: hvert prosjekt har
områdefila som prosjektinstruks og arbeider og kontrollerer bare med sin egen
etikett (`ansvar:<området>`). Oppgaver for de andre områdene overleveres som
Issues med mottakerens etikett. Flyttes etiketten på en åpen PR, overtar det
gamle prosjektet for det nye området både arbeid og kontroll, og det første
stopper sitt. Da finnes det aldri to koordinatorer eller PR-kontrollører for
samme PR. Når begge har gått over, fjernes dette avsnittet og henvisningene
hit i områdefilene og i pr-kontrollstandard.md (Issue #1223).

## Engangsprompten

Limes inn én gang i prosjektchatten i Nanomol, etter steg 1–3 over:

```text
Ta i bruk den nye organiseringen der dette prosjektet, Nanomol, også har Personal og Verktøy: gjør stegene under «Overtakelse» i docs/prosjektinstrukser.md på main i peohol/nanomol.
```

## Overtakelse

Steg for koordinatoren i Nanomol, én gang per systemarkitekt:

1. Kontroller at prosjektinstruksen er setningen for Nanomol over. Er den ikke
   det, si til systemarkitekten hvilken setning som skal limes inn (i en egen
   kodeblokk), og stopp her.
2. Bekreft fra GitHub at regelsettet «Påkrevde kontroller på main» er aktivt
   for `main`, krever både «Prosjektansvar» og «Migrasjoner, tester og bygg»,
   og ikke har unntak ([prosjektansvar.md](prosjektansvar.md) §6, punkt 8). Er
   det ikke slik, si det til systemarkitekten i én setning, og stopp her.
3. Les `AGENTS.md`, [prosjekter/nanomol.md](prosjekter/nanomol.md),
   [prosjektansvar.md](prosjektansvar.md),
   [pr-kontrollstandard.md](pr-kontrollstandard.md) og de tre områdefilene fra
   `main`.
4. Les de åpne overleveringssakene som er tildelt deg (Issues med
   «Overlevering» i tittelen, etikett `ansvar:personal` eller
   `ansvar:verktoy`) og sakene de viser til. Er det ingen, er repoet og Issues
   hele grunnlaget. Før frister og ventende beslutninger inn i prosjektminnet,
   og sett én påminnelse i god tid før en frist som ellers lett glemmes, når
   plattformen har det.
5. Rydd prosjektminnet: fjern eller rett notater om at Dev, Personal og
   Verktøy er egne prosjekter, om overlevering mellom dem og om regler som nå
   står i repoet. Behold annen varig kunnskap om Nanomol, kort. Repoet er
   autoritativt; minnet viser bare dit.
6. Kartlegg dine åpne Issues og PR-er med etikettene til de tre områdene: hva som er i
   gang, hva som er pauset, hva som venter på en beslutning, og avhengigheter.
   Åpne Issues er ingen bestilling, så ingenting nytt startes. En åpen PR som
   ikke er pauset og er klar til kontroll, får en PR-kontrollør etter
   [prosjektansvar.md](prosjektansvar.md) §6, punkt 7. En PR under arbeid fra
   et arkivert prosjekt får en ny arbeidstråd når bestillingen fortsatt
   gjelder; er det uklart, spør systemarkitekten i én setning.
7. Bekreft tilgangene oppgavene trenger, uten å hente personopplysninger:
   lese- og skrivetilgang til repoet, og Supabase Management API
   (`api.supabase.com`) for samletall og brytere, prøvd med én lesende
   spørring uten persondata (som `select 1`). Si fra om det som mangler, med
   hva systemarkitekten må gjøre.
8. Svar systemarkitekten kort: at overtakelsen er gjort, hva som er i gang,
   frister og beslutninger som venter på ham, og eventuelle manglende
   tilganger. Lukk så overleveringssakene fra steg 4 med en kort kommentar.

## Et nytt prosjekt eller en ny systemarkitekt

Et nytt ansvarsområde får sin områdefil i [prosjekter/](prosjekter/) og føres
inn i Nanomol, eller får et eget Claude-prosjekt og sin setning her
([prosjektansvar.md](prosjektansvar.md) §9). En ny systemarkitekt lager de to
prosjektene med setningene over ([prosjektansvar.md](prosjektansvar.md) §8);
engangsprompten trengs ikke for nye prosjekter.
