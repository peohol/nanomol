## Sammendrag

<!-- For mennesker, ikke for kodeagenter: kort, enkelt språk, uten teknisk sjargong og på et høyt abstraksjonsnivå. -->

- **Hva er gjort:** <!-- Også hva brukerne vil merke, eller «ingen endring i appen». -->
- **Hvorfor:**
- **Må en menneskelig systemarkitekt ta stilling til noe før sammenslåing?** <!-- Normalt «Nei»: kontrolløren slår sammen uten nytt ja. Ellers hvilken konkret regel, uavklart beslutning eller teknisk sperre i docs/pr-kontrollstandard.md §7.1, med valgene i vanlig språk. Tilbakemeldinger etter utrulling hører ikke hit. -->

## Arbeidsoppgave

<!-- Issue-et med oppgaven: «Refs #N» for en delleveranse, «Closes #N» bare når PR-en fullfører det. Issue-et og PR-en har den samme prosjektetiketten. Den ansvarlige systemarkitekten er den ene assignee-en på Issue-et; PR-en trenger ingen (docs/prosjektansvar.md §3). Kontrollen «Prosjektansvar» sjekker det. Er Issue-et merket `status:pauset`, lages ingen PR før pausen er opphevet (docs/prosjektansvar.md §5). -->

- Refs #

## Ansvarsområde

<!-- Hovedområdet, nøyaktig ett, etter oppgavens primære formål (docs/prosjektansvar.md §2), og den samme etiketten på PR-en: `ansvar:dev`, `ansvar:fag`, `ansvar:verktoy` eller `ansvar:personal`. -->

- Hovedområde:
- Andre områder som berøres: <!-- Dev, Personal eller Verktøy, så kontrolløren leser områdefilene deres og kontrollerer etter kravene der. «Ingen» hvis ingen. -->
- Avhengigheter: <!-- Andre oppgaver, Issues eller PR-er denne venter på eller som venter på den. «Ingen» hvis ingen. -->
- Virkninger utenfor hovedområdet: <!-- For eksempel felles CSS, en felles komponent eller databasen, og hva det betyr der. «Ingen» hvis ingen. -->

## Tekniske detaljer

<!-- Valgfritt: det PR-kontrolløren har nytte av å vite, som berørte deler, valg som er gjort og hva som bør kontrolleres særskilt. Teknisk språk er greit her. -->

## Kontroller

- [ ] Målrettede tester (`npm run test:berort`); CI kjører resten etter risikoklassen (docs/testing.md)
- [ ] Endringsloggen er oppdatert — nøyaktig én ny fil i `src/data/endringer/` med leddet (major/minor/patch) og uten versjonsnummer, etter `docs/endringslogg.md` (eller: stille designjustering, ingen føring)

Kjente begrensninger: <!-- Det som ikke er gjort eller ikke er kontrollert, og hvorfor. «Ingen» hvis ingen. -->
