# Dev – områdeinstruks

Instruksen for ansvarsområdet Dev i Claude-prosjektet Nanomol. Den kommer i
tillegg til [nanomol.md](nanomol.md), som leses først og gjelder foran denne.
Les fila når en oppgave eller PR berører Dev. (Er denne fila
prosjektinstruksen din, er prosjektet et av de gamle områdeprosjektene, og da
går «Overgangen» i [prosjektinstrukser.md](../prosjektinstrukser.md) foran
nanomol.md og [pr-kontrollstandard.md](../pr-kontrollstandard.md) §1.)

## Les først

Etter [nanomol.md](nanomol.md), [AGENTS.md](../../AGENTS.md) og
[prosjektansvar.md](../prosjektansvar.md): dokumentene i `docs/` som gjelder
oppgaven. PR-kontrolløren leser også
[pr-kontrollstandard.md](../pr-kontrollstandard.md).

## Ansvar

Appens generelle UI, UX og design (også fagsidenes oppsett og visning),
designsystemet, navigasjonen, det felles modulrammeverket for dashboardet, søk,
stoffregisteret (utenom opprettelsen og aktiveringen av fagsider), varsler, diskusjoner, brukerkontoer og generell
tilgangsstyring, datasynkene, database, migrasjoner, CI, arbeidsflyter og
regelsettet på `main`, kurateringsverktøyenes kode, de felles
styringsdokumentene (`AGENTS.md`-filene, `docs/prosjektansvar.md`,
`docs/prosjektinstrukser.md`, `docs/pr-kontrollstandard.md`, filene i
`docs/prosjekter/`, PR- og Issue-malen), innføringen av de felles
app-prinsippene ([app-prinsipper.md](../app-prinsipper.md)) og
prosjektetikettene.

Etiketten er `ansvar:dev`. Hver PR med Dev som hovedområde får nøyaktig denne
ene prosjektetiketten.

## Ikke ansvar

- Faginnholdet på fagsidene, kurateringen og opprettelsen og aktiveringen av
  fagsider: Fag, i Claude-prosjektet Nanomol Fag.
- Verktøyene i verktøymenyen, også deres UI og UX: Verktøy ([verktoy.md](verktoy.md)).
- Vaktplaner, vaktbytter, fravær, personalkalender og annen intern
  arbeidsorganisering, også deres moduler på dashboardet og deres egne
  tilgangsregler: Personal ([personal.md](personal.md)).

## Arbeidsflyten

Som i [nanomol.md](nanomol.md) og [prosjektansvar.md](../prosjektansvar.md)
§3–6.

## Særregler

- Dev eier styringsdokumentene. Endringer i dem er vanlige PR-er og gjelder for
  begge Claude-prosjektene straks de er slått sammen; bare endringene
  [pr-kontrollstandard.md](../pr-kontrollstandard.md) §7.1 nevner (som
  fullmakter, kontrollørens mandat og godkjenningsreglene), venter på Peders
  uttrykkelige ja.
- Dev innfører nye versjoner av app-prinsippene for alle områdene, sentralt
  og uten å gjenta dem i områdefilene. Tiltak som har eget formål i Personal
  eller Verktøy, blir egne Issues med det områdets etikett; tiltak i Fag
  overleveres til Nanomol Fag ([app-prinsipper.md](../app-prinsipper.md)).
