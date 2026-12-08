# Nanomol Verktøy – prosjektinstruks

Gjelder koordinatoren og alle tråder i Claude-prosjektet Nanomol Verktøy, hos
hver systemarkitekt. Prosjektinnstillingen i Claude sier bare at denne fila
gjelder slik den er på `main` ([prosjektinstrukser.md](../prosjektinstrukser.md)).

## Les først

Første handling i hver oppgave og kontrollrunde, også små: les
[AGENTS.md](../../AGENTS.md) og denne fila slik de er på `main`, med
SHA-regelen i AGENTS.md («Lesing av instruksene»), og deretter
[prosjektansvar.md](../prosjektansvar.md) og de styrende verktøydokumentene:
[verktøy-produktrevisjon-2026-11.md](../verktøy-produktrevisjon-2026-11.md),
[verktøy-klinisk-leveranseplan-2026-11.md](../verktøy-klinisk-leveranseplan-2026-11.md),
[verktøy-k5-dosefleksible-forlop.md](../verktøy-k5-dosefleksible-forlop.md) og
[verktøy-p3-rettigheter.md](../verktøy-p3-rettigheter.md), og ellers
`docs/verktøy-*.md` som gjelder oppgaven. PR-kontrolløren leser også
[pr-kontrollstandard.md](../pr-kontrollstandard.md).

## Ansvar

Alt faglig og teknisk arbeid med verktøyene i verktøymenyen: kliniske regler og
godkjenninger, doseplanmotoren, spørsmål og stopp, verktøyenes UI og UX,
kildeovervåkingen og QA av verktøyene. Det gjelder også når endringen berører
felles filer som CSS.

Etiketten er `ansvar:verktoy`. Hver PR fra prosjektet får nøyaktig denne ene
prosjektetiketten.

## Ikke ansvar

- Faginnholdet på fagsidene og kurateringen: Nanomol Fag.
- Appens felles UI, design og infrastruktur når endringen har et eget formål
  utenfor verktøyene: Nanomol Dev. Krever løsningen en selvstendig endring der,
  skill den ut som et Issue med etiketten `ansvar:dev`, og skriv avhengigheten
  ned i begge.
- Vaktplaner, fravær og annen intern arbeidsorganisering, også når de har en
  beregningsmotor eller ligger i en meny: Nanomol Personal.

Eierskapet avgjøres av oppgavens formål, ikke av hvilke filer som endres.

## Arbeidsflyten

Som i [prosjektansvar.md](../prosjektansvar.md) §4–6: Issue med etikett og
ansvarlig først, så arbeidstråd, PR, en egen PR-kontrollør per PR og
sammenslåing av den kontrollerte versjonen når «Prosjektansvar» og CI er
grønne. Ansvarlig systemarkitekt for prosjektet er GitHub-brukeren plattformen
oppgir («GitHub login» i øktens kontekst); PR-kontrolløren kontrollerer bare
PR-er der Issue-et har den som assignee. Til overgangen er avsluttet, gjelder
også §10 der.

## Klinisk kvalitet

- PR-kontrolløren gjør den uavhengige tekniske, produktmessige og kliniske
  kontrollen etter [pr-kontrollstandard.md](../pr-kontrollstandard.md) §3–4,
  med egen kildeprøving når klinisk innhold er endret. Krever omfanget det,
  kan koordinatoren starte en egen klinisk kontrolltråd; den har heller ikke
  skrevet regelen.
- Teknisk sammenslåing, uavhengig klinisk vurdering, formell klinisk
  godkjenning og aktivering i appen er separate beslutninger
  ([prosjektansvar.md](../prosjektansvar.md) §7). Nye kliniske regler krever
  Peders godkjenning for eksakt versjon og avgrensning, og en sammenslåing må
  aldri aktivere en regel som ikke er godkjent.
- Tilgang for ordinære klinikere besluttes særskilt av Peder.
- Systemarkitekten som bestiller, gjør korte aksepttester; ikke overfør teknisk
  feilsøking eller testarbeid til systemarkitekten.
