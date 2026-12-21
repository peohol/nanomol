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

## Dokumentene

Hva de andre `docs/verktøy-*.md` er (`verktøy-` utelatt i navnene):

- **Gjeldende system:** `p4-regelmodell` (regelmodellen), `p5-beregningsmotor`
  (doseplanmotoren), `praktisk-dosering` (formovergang og stoppkoder),
  `brukervennlighet-2026-11` (arbeidsflyten og sikkerhetsinvariantene S1–S9),
  `p11-publisering` (nødstoppen og prosedyren ved kritisk feil),
  `vdr4-tilgjengelighet` (stoppmekanismene og FEST-ferskheten) og
  `p12-overvaking` (kildeovervåkingen og kildesakene).
- **Laget av koden, rediger ikke for hånd:** kontrollgrunnlagene og
  regelrapportene, katalog-, dekning-, test- og QA-rapportene. De har en
  merknad øverst om hvilken kommando som lager dem.
- **Faglig grunnlag skrevet for hånd:** `k2-antidepressivbytter`,
  `k3-antipsykotika`, `p7-nedtrapping`, `kildematrise`, `kildefunn-1-2`,
  `p1-strategigrunnlag-2026-11` og `vdk2-prioritering` (testene leser den).
  Kildegrunnlag, kontrollørens svar og Peders beslutninger beholdes.
- **Rapporter og historikk, oppdateres ikke:** `p0-rapport-2026-11`,
  `p4-rapport-2026-11`, `brukervennlighet-maling`, `omlegging-2026-11`,
  `utviklingsplan` og den hvilende `p12-regelforvaltning`.

Godkjenningene står i koden, bundet til regelversjon og fingeravtrykk
(`src/verktoy/regler/`), ikke i dokumentene. Hva hvert statusnivå betyr, og
hvordan klinisk status leses, står i `p4-regelmodell` §5.1; vedtak og
forkastede løsninger i `produktrevisjon-2026-11` §6; de gyldige godkjenningene
i regeldekningen (`vdk1-regeldekning`, `npm run verktoy:regler -- regeldekning`).
Der verktøydokumentene sier at ChatGPT kontrollerer, godkjenner eller slår
sammen, gjelder nå PR-kontrolløren og den kliniske kontrollen under, og Peders
formelle godkjenning av nye regler (ordningen ble avviklet 14.12.2026, #766).
Oversikten over åpne oppgaver og avhengigheter: Issue #1216.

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

## Arbeidsflyten

Etter [prosjektansvar.md](../prosjektansvar.md) §3–6, som i de andre prosjektene. Ansvarlig systemarkitekt er
GitHub-brukeren plattformen oppgir («GitHub login» i øktens kontekst).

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
- Systemarkitekten som bestiller, kan gjøre korte aksepttester etter
  utrulling. De er produktaksept, ikke vilkår for sammenslåing, med mindre en
  klinisk plan krever dem før aktivering. Ikke overfør teknisk feilsøking eller
  testarbeid til systemarkitekten.
