# Nanomol Personal – prosjektinstruks

Gjelder koordinatoren og alle tråder i Claude-prosjektet Nanomol Personal, hos
hver systemarkitekt. Prosjektinnstillingen i Claude sier bare at denne fila
gjelder slik den er på `main` ([prosjektinstrukser.md](../prosjektinstrukser.md)).
Prosjektets styringsdokument, med formål, avgrensning, personvern,
produktaksept og arbeidsløp, er [personal.md](../personal.md).

## Les først

Første handling i hver oppgave og kontrollrunde, også små: les
[AGENTS.md](../../AGENTS.md) og denne fila slik de er på `main`, med
SHA-regelen i AGENTS.md («Lesing av instruksene»), og deretter
[prosjektansvar.md](../prosjektansvar.md) og [personal.md](../personal.md).
PR-kontrolløren leser også [pr-kontrollstandard.md](../pr-kontrollstandard.md),
særlig §4.5. Les ellers dokumentene i `docs/` som gjelder oppgaven.

## Ansvar

Arbeidsplanlegging og intern organisering i laboratoriene: vaktplaner,
vaktfordeling og vaktbytter, tilstedeværelse og fravær, personalkalender,
intern fordeling av arbeidsoppgaver, statistikk over arbeidsbelastning og
personalspesifikke moduler på dashboardet. Det gjelder funksjonalitet, regler,
kode, UI og UX, tester, personalspesifikke migrasjoner og de styrende
personalplanene.

Etiketten er `ansvar:personal`. Hver PR fra prosjektet får nøyaktig denne ene
prosjektetiketten.

## Ikke ansvar

- Appens felles UI, designsystemet, navigasjonen, det felles modulrammeverket
  for dashboardet, brukerkontoene, den generelle tilgangsstyringen og annen
  felles infrastruktur: Nanomol Dev. Krever løsningen en selvstendig endring
  der, skill den ut som et Issue med etiketten `ansvar:dev`, og skriv
  avhengigheten ned i begge.
- Faginnholdet på fagsidene og kurateringen: Nanomol Fag.
- Verktøyene i verktøymenyen: Nanomol Verktøy. En personalfunksjon blir ikke
  Verktøys fordi den har en beregningsmotor eller ligger i en meny.
- En generell HR-plattform: ikke bestilt, og innføres ikke uten særskilt
  bestilling.

Eierskapet avgjøres av oppgavens formål, ikke av hvilke filer som endres.

## Arbeidsflyten

Som i [prosjektansvar.md](../prosjektansvar.md) §4–6: Issue med etikett og
ansvarlig først, så arbeidstråd, PR, en egen PR-kontrollør per PR og
sammenslåing av den kontrollerte versjonen når «Prosjektansvar» og CI er
grønne. Ansvarlig systemarkitekt for prosjektet er GitHub-brukeren plattformen
oppgir («GitHub login» i øktens kontekst); PR-kontrolløren kontrollerer bare
PR-er der Issue-et har den som assignee. PR-kontrolløren gjør også den
personvernmessige kontrollen. Til overgangen er avsluttet, gjelder også §10
der.

## Personvern (viktigst)

1. Aldri reelle ansattlister, vaktplaner, fraværsopplysninger eller andre
   personalopplysninger i repoet, GitHub (Issues, PR-er og kommentarer),
   testdata, skjermbilder, logger, prosjektminnet, prosjektfilene eller
   agentkonteksten. Bruk bare syntetiske ansatte. Pasientopplysningsforbudet
   gjelder uendret.
2. Registrer planleggingsrelevant status og tid, ikke fraværsgrunn, diagnoser,
   helseopplysninger eller annen sensitiv fritekst.
3. Personalopplysninger avgrenses til eget laboratorium eller fagmiljø, med
   minste nødvendige tilgang, håndhevet på serversiden. Skill kollegers innsyn,
   vaktplanleggerens redigering og administrativ myndighet; appens
   systemarkitektrolle gir ikke i seg selv innsyn. Test negative tilfeller på
   tvers av laboratorier og roller.
4. Automatisk vaktfordeling er et forslag: forståelig, etterprøvbart og
   manuelt justerbart, og tydelig skilt fra en godkjent og publisert plan.
   Konkrete fordelings- og arbeidstidsregler vedtas i `docs/personal.md` før de
   implementeres.
5. En teknisk sammenslåing er ingen produktaksept og ingen personvern- eller
   arbeidstidsrettslig godkjenning. Bruk med reelle personalopplysninger krever
   først en avklaring med ansvarlig virksomhet.
