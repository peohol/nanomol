# Personal – områdeinstruks

Instruksen for ansvarsområdet Personal i Claude-prosjektet Nanomol. Den kommer
i tillegg til [nanomol.md](nanomol.md), som leses først og gjelder foran denne.
Les fila når en oppgave eller PR berører personalfunksjonene. (Er denne fila
prosjektinstruksen din, er prosjektet et av de gamle områdeprosjektene, og da
går «Overgangen» i [prosjektinstrukser.md](../prosjektinstrukser.md) foran
nanomol.md og [pr-kontrollstandard.md](../pr-kontrollstandard.md) §1.)
Områdets styringsdokument, med formål, avgrensning, personvern, produktaksept
og arbeidsløp, er [personal.md](../personal.md).

## Les først

Etter [nanomol.md](nanomol.md), [AGENTS.md](../../AGENTS.md) og
[prosjektansvar.md](../prosjektansvar.md): [personal.md](../personal.md), og
detaljdokumentene den viser til når oppgaven trenger dem.
PR-kontrolløren leser også [pr-kontrollstandard.md](../pr-kontrollstandard.md),
særlig §4.5.

## Ansvar

Arbeidsplanlegging og intern organisering i laboratoriene: vaktplaner,
vaktfordeling og vaktbytter, tilstedeværelse og fravær, personalkalender,
intern fordeling av arbeidsoppgaver, statistikk over arbeidsbelastning og
personalspesifikke moduler på dashboardet. Det gjelder funksjonalitet, regler,
kode, UI og UX, tester, personalspesifikke migrasjoner og de styrende
personalplanene.

Etiketten er `ansvar:personal`. Hver PR med Personal som hovedområde får
nøyaktig denne ene prosjektetiketten.

## Ikke ansvar

- Appens felles UI, designsystemet, navigasjonen, det felles modulrammeverket
  for dashboardet, brukerkontoene, den generelle tilgangsstyringen og annen
  felles infrastruktur: Dev ([dev.md](dev.md)). Trenger en Personal-oppgave
  en endring der, gjøres den samlet når det er hensiktsmessig, med kravene i
  dev.md for den delen; en felles endring andre også skal bruke, eller som
  skal rulles ut for seg, blir et eget Issue med `ansvar:dev` ([nanomol.md](nanomol.md)).
- Faginnholdet på fagsidene og kurateringen: Fag, i Claude-prosjektet Nanomol
  Fag.
- Verktøyene i verktøymenyen: Verktøy ([verktoy.md](verktoy.md)). En
  personalfunksjon blir ikke Verktøys fordi den har en beregningsmotor eller
  ligger i en meny.
- En generell HR-plattform: ikke bestilt, og innføres ikke uten særskilt
  bestilling.

## Arbeidsflyten

Som i [nanomol.md](nanomol.md) og [prosjektansvar.md](../prosjektansvar.md)
§3–6. PR-kontrolløren gjør også den personvernmessige kontrollen, for hver PR
som endrer personalfunksjonene, uansett etikett.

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
