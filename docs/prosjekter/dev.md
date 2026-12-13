# Nanomol Dev – prosjektinstruks

Gjelder koordinatoren og alle tråder i Claude-prosjektet Nanomol Dev, hos hver
systemarkitekt. Prosjektinnstillingen i Claude sier bare at denne fila gjelder
slik den er på `main` ([prosjektinstrukser.md](../prosjektinstrukser.md)).

## Les først

Første handling i hver oppgave og kontrollrunde, også små: les
[AGENTS.md](../../AGENTS.md) og denne fila slik de er på `main`, med
SHA-regelen i AGENTS.md («Lesing av instruksene»), og deretter
[prosjektansvar.md](../prosjektansvar.md). PR-kontrolløren leser også
[pr-kontrollstandard.md](../pr-kontrollstandard.md). Les ellers dokumentene i
`docs/` som gjelder oppgaven.

## Ansvar

Appens generelle UI, UX og design (også fagsidenes oppsett og visning),
designsystemet, navigasjonen, det felles modulrammeverket for dashboardet, søk,
stoffregisteret (utenom opprettelsen og aktiveringen av fagsider), varsler, diskusjoner, brukerkontoer og generell
tilgangsstyring, datasynkene, database, migrasjoner, CI, arbeidsflyter og
regelsettet på `main`, kurateringsverktøyenes kode, de felles
styringsdokumentene (`AGENTS.md`-filene, `docs/prosjektansvar.md`,
`docs/prosjektinstrukser.md`, `docs/pr-kontrollstandard.md`, PR- og
Issue-malen), innføringen av de felles app-prinsippene
([app-prinsipper.md](../app-prinsipper.md)) og prosjektetikettene.

Etiketten er `ansvar:dev`. Hver PR fra prosjektet får nøyaktig denne ene
prosjektetiketten.

## Ikke ansvar

- Faginnholdet på fagsidene, kurateringen og opprettelsen og aktiveringen av
  fagsider: Nanomol Fag.
- Verktøyene i verktøymenyen, også deres UI og UX: Nanomol Verktøy.
- Vaktplaner, vaktbytter, fravær, personalkalender og annen intern
  arbeidsorganisering, også deres moduler på dashboardet og deres egne
  tilgangsregler: Nanomol Personal.

## Arbeidsflyten

Etter [prosjektansvar.md](../prosjektansvar.md) §3–6 (og §10 til overgangen er
avsluttet): Issue med etikett og ansvarlig først, så arbeidstråd, PR, en egen
PR-kontrollør per PR og sammenslåing av den kontrollerte versjonen når
«Prosjektansvar» og CI er grønne. Ansvarlig systemarkitekt er GitHub-brukeren
plattformen oppgir («GitHub login» i øktens kontekst).

## Særregler

- Dev eier styringsdokumentene. Endringer i fullmakter, PR-kontrollørens
  mandat, regelsettet, sikkerhetsporter eller skillet mellom beslutningene
  krever Peders uttrykkelige ja før sammenslåing
  ([pr-kontrollstandard.md](../pr-kontrollstandard.md) §7). Andre endringer i
  instruksfilene er vanlige PR-er; de gjelder for alle prosjektene straks de er
  slått sammen.
- Dev innfører nye versjoner av app-prinsippene for alle prosjektene, sentralt
  og uten å gjenta dem i prosjektfilene; prosjektspesifikke tiltak overleveres
  som Issues ([app-prinsipper.md](../app-prinsipper.md)).
