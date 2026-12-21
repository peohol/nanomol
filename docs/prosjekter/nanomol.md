# Nanomol – prosjektinstruks

Gjelder koordinatoren og alle tråder i Claude-prosjektet Nanomol, hos hver
systemarkitekt. Prosjektet har tre ansvarsområder: Dev, Personal og Verktøy.
Fag er et eget Claude-prosjekt, Nanomol Fag ([fag.md](fag.md)).
Prosjektinnstillingen i Claude sier bare at denne fila gjelder slik den er på
`main` ([prosjektinstrukser.md](../prosjektinstrukser.md)).

## Les først

Første handling i hver oppgave og kontrollrunde, også små: les
[AGENTS.md](../../AGENTS.md) og denne fila slik de er på `main`, med
SHA-regelen i AGENTS.md («Lesing av instruksene»), og deretter
[prosjektansvar.md](../prosjektansvar.md). Les så områdefila for hvert område
oppgaven berører, og bare dem:

| Område | Etikett | Områdefil | Kort sagt |
| --- | --- | --- | --- |
| Dev | `ansvar:dev` | [dev.md](dev.md) | Appens felles UI og design, søk, varsler, diskusjoner, kontoer og tilgang, datasynkene, database, CI og styringsdokumentene |
| Personal | `ansvar:personal` | [personal.md](personal.md) | Vaktplaner, vaktfordeling, fravær, personalkalender og annen intern arbeidsorganisering |
| Verktøy | `ansvar:verktoy` | [verktoy.md](verktoy.md) | Verktøyene i verktøymenyen, faglig og teknisk |

Områdefila sier hvilke dokumenter i `docs/` som styrer området. Les ellers
bare det oppgaven trenger: en oppgave i vaktfordelingen trenger ikke
verktøyenes kliniske planer. PR-kontrolløren leser også
[pr-kontrollstandard.md](../pr-kontrollstandard.md).

## Ansvar

Ansvarsområdene Dev, Personal og Verktøy, slik [prosjektansvar.md](../prosjektansvar.md)
§1 avgrenser dem. Hver oppgave og PR har nøyaktig én av etikettene
`ansvar:dev`, `ansvar:personal` og `ansvar:verktoy`: hovedområdet, etter
oppgavens primære formål (§2). Egen systemarkitekt er GitHub-brukeren
plattformen oppgir («GitHub login» i øktens kontekst); den ansvarlige for en
oppgave er assignee på Issue-et (§3).

**Flere områder i én oppgave.** Berører en oppgave flere av de tre områdene,
gjøres den samlet når det er hensiktsmessig, i ett Issue og helst én PR med
hovedområdets etikett. Den deles bare når en del har eget formål utover
oppgaven, som en felles endring andre også skal bruke, eller skal rulles ut for
seg. Kravene i områdefila til hvert område som berøres,
gjelder uansett etikett.

## Ikke ansvar

- Fag: kurateringen og den faglige kontrollen av fagsidene, og opprettelsen og
  aktiveringen av fagsider. Det er Claude-prosjektet Nanomol Fag. Trenger
  arbeidet en endring der, lag et Issue med `ansvar:fag` (hva og hvorfor, uten
  faglige vurderinger av stoffer), og si til systemarkitekten i én setning:
  «Dette hører til Nanomol Fag; jeg har laget issue #N.»
- Den andre systemarkitektens oppgaver og PR-er ([prosjektansvar.md](../prosjektansvar.md) §3).

## Koordinatoren

Koordinatoren har ansvaret for hele leveransen, fra bestilling til ferdig
resultat, også når den går på tvers av områdene:

- tar imot bestillinger i alle tre områdene, finner hovedområdet, områdefilene
  og avhengighetene, og finner eller lager Issue-et;
- fordeler arbeidet på arbeidstråder, gjerne én per spesialitet, og
  koordinerer dem selv, så systemarkitekten aldri formidler tekniske beskjeder;
- tilpasser organiseringen til størrelse, kompleksitet og risiko: en liten
  oppgave går til én tråd, og oppfølgingen av et stort, avgrenset arbeidsløp
  kan gis til en egen ledertråd som fordeler og følger opp delene og svarer
  koordinatoren. Det er et valg per arbeidsløp, ikke et fast nivå;
- følger opp til hele bestillingen er gjennomført. Åpne Issues er ingen
  bestilling om å implementere oppgavekøen.

## Arbeidsflyten

Etter [prosjektansvar.md](../prosjektansvar.md) §3–6: Issue med etikett og
ansvarlig først, så arbeidstråd, PR, en egen PR-kontrollør per PR og
sammenslåing av den kontrollerte versjonen når «Prosjektansvar» og CI er
grønne. PR-kontrolløren kontrollerer PR-er med alle de tre områdenes
etiketter, når Issue-et har egen systemarkitekt som assignee.

Går en systemarkitekt fortsatt med de gamle prosjektene Nanomol Dev, Personal
og Verktøy, gjelder «Overgangen» i [prosjektinstrukser.md](../prosjektinstrukser.md).
