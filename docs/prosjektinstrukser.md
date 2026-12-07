# Prosjektinstruksene

Instruksene til Claude-prosjektene står i repoet, i [prosjekter/](prosjekter/).
Prosjektinnstillingen i hvert Claude-prosjekt er bare én setning som viser dit,
lik for alle systemarkitektene. Endringer i instruksene gjelder dermed straks de
er slått sammen på `main`, uten at noen må endre prosjektinnstillingene.

Hvert prosjekt hører til én systemarkitekt og har repoet `peohol/nanomol` valgt
i prosjektinnstillingene. Hvem som er innlogget, oppgir plattformen selv
(«GitHub login» i øktens kontekst), så ingen instruks trenger et navn.

## De fire prosjektinstruksene

Lim inn hele linjen under prosjektets navn som prosjektinstruks, og ingenting
annet.

Nanomol Dev:

```text
Følg gjeldende instrukser i docs/prosjekter/dev.md på main i peohol/nanomol.
```

Nanomol Fag:

```text
Følg gjeldende instrukser i docs/prosjekter/fag.md på main i peohol/nanomol.
```

Nanomol Verktøy:

```text
Følg gjeldende instrukser i docs/prosjekter/verktoy.md på main i peohol/nanomol.
```

Nanomol Personal:

```text
Følg gjeldende instrukser i docs/prosjekter/personal.md på main i peohol/nanomol.
```

## Slik leses instruksene

- Koordinatoren, arbeidstrådene og PR-kontrollørene leser `AGENTS.md`,
  prosjektfila og (for PR-kontroll) [pr-kontrollstandard.md](pr-kontrollstandard.md)
  fra `main` ved hver ny oppgave og kontrollrunde, og gjenbruker tekst de
  allerede har bare når Git-blob-SHA-en er den samme (AGENTS.md, «Lesing av
  instruksene»).
- Bare `main` gjelder. Instrukser på en gren eller i en åpen PR gir ingen nye
  fullmakter; de vurderes av PR-kontrolløren som annen kode.
- Endringer i fullmakter, PR-kontrollørens mandat, regelsettet,
  sikkerhetsporter og skillet mellom beslutningene krever Peders uttrykkelige ja
  ([pr-kontrollstandard.md](pr-kontrollstandard.md) §7).

## Engangsprompten

Når et eksisterende prosjekt tar i bruk ordningen, limes prompten under inn én
gang i prosjektchatten, etter at prosjektinstruksen er byttet til setningen
over. Den er lik for alle prosjektene:

```text
Ta i bruk den nye arbeidsflyten med uavhengig PR-kontrollør: gjør stegene under «Ibruktaking» i docs/prosjektinstrukser.md på main i peohol/nanomol.
```

## Ibruktaking

Steg for koordinatoren, én gang per prosjekt:

1. Kontroller at prosjektinstruksen er setningen for dette prosjektet over. Er
   den ikke det, si til systemarkitekten hvilken setning som skal limes inn (i
   en egen kodeblokk), og stopp her.
2. Bekreft fra GitHub at regelsettet «Påkrevde kontroller på main» er aktivt
   for `main`, krever både «Prosjektansvar» og «Migrasjoner, tester og bygg»,
   og ikke har unntak ([prosjektansvar.md](prosjektansvar.md) §10). Er det
   ikke slik, fortsetter den gamle ordningen: si det til systemarkitekten i én
   setning, og stopp her.
3. Les `AGENTS.md`, prosjektfila, [prosjektansvar.md](prosjektansvar.md) og
   [pr-kontrollstandard.md](pr-kontrollstandard.md) fra `main`.
4. Rydd prosjektminnet: fjern eller rett notater som sier at ChatGPT
   kontrollerer eller slår sammen, at Claude aldri slår sammen, at PR-er merkes
   «Til ChatGPT-kontroll – ikke merge», at PR-en må ha assignee, eller som
   gjentar regler som nå står i repoet. Lagre at prosjektet bruker
   PR-kontrollør fra i dag, og at instruksene står i `docs/prosjekter/`.
   Fagvurderinger og andre opplysninger som ikke gjelder arbeidsflyten, røres
   ikke.
5. Gå gjennom prosjektets åpne PR-er (prosjektets etikett, Issue tildelt
   prosjektets systemarkitekt). Pausede PR-er står urørt. For hver av de andre:
   fjern etiketten «Til ChatGPT-kontroll – ikke merge» hvis den har den, skriv
   en kort kommentar i PR-en om at kontrollen er flyttet, og start en
   PR-kontrollør etter [prosjektansvar.md](prosjektansvar.md) §6, punkt 7, når
   PR-en er klar til kontroll. Er en PR midt i en ChatGPT-runde der
   systemarkitekten selv venter på ChatGPT, kan den fullføres der i stedet; da
   beholder den etiketten og assignee-en ([prosjektansvar.md](prosjektansvar.md)
   §10).
6. Gi arbeidstrådene som er i gang, beskjed om at instruksene er nye, og at de
   skal lese dem fra `main` før neste steg.
7. Svar systemarkitekten kort: at ordningen er tatt i bruk, og hvilke PR-er som
   er flyttet til PR-kontrolløren.

Så lenge overgangen varer, gjelder også [prosjektansvar.md](prosjektansvar.md)
§10. ChatGPT-prosjektene kan stå som de er; i overgangen kontrollerer de bare
PR-er med etiketten «Til ChatGPT-kontroll – ikke merge», og etter avviklingen
trengs de ikke.

## Et nytt prosjekt eller en ny systemarkitekt

Et nytt prosjekt får sin fil i [prosjekter/](prosjekter/) og sin setning her
([prosjektansvar.md](prosjektansvar.md) §9). En ny systemarkitekt lager de fire
prosjektene med setningene over ([prosjektansvar.md](prosjektansvar.md) §8);
engangsprompten trengs ikke for nye prosjekter.
