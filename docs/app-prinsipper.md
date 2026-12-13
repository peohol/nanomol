# App-prinsippene i Nanomol

Nanomol følger de felles prinsippene for agentdrevet apputvikling i
[`peohol/app-prinsipper`](https://github.com/peohol/app-prinsipper)
(`PRINSIPPER.md`), tilpasset appen. Her står hvilken versjon som er
innarbeidet, hvor prinsippene er gjort gjeldende, og de vesentlige avvikene.
Eies av Nanomol Dev og gjelder alle fire prosjektene.

## Versjonen

Innarbeidet: commit
[`f706b2c`](https://github.com/peohol/app-prinsipper/blob/f706b2c7ce7d1fa490f43032f45d781b735d1490/PRINSIPPER.md)
(13.12.2026, Issue #931). Risikobasert testing (§ 3) kom inn 12.12.2026 (#919).

En ny versjon gjelder ikke av seg selv. Når Peder ber om det, vurderer Nanomol
Dev endringene siden versjonen over, innarbeider det som mangler i dokumentene
under, og oppdaterer versjonen her.

## Hvor prinsippene står

Prinsippene er ikke kopiert hit; de står der agentene leser dem.

| Prinsipp | Gjort gjeldende i |
| --- | --- |
| § 1 Instrukser og prosjektminne | [AGENTS.md](../AGENTS.md), [prosjekter/](prosjekter/), [prosjektinstrukser.md](prosjektinstrukser.md) |
| § 2 Koordinert utvikling, også arbeid som står fast | [prosjektansvar.md](prosjektansvar.md) §4–6, AGENTS.md («Arbeidsmåte og testing») |
| § 3 PR-kontroll, testing og uavhengig fasit | [pr-kontrollstandard.md](pr-kontrollstandard.md), [testing.md](testing.md), AGENTS.md («Klinisk innhold og data») |
| § 4 Brukeropplevelse og design | AGENTS.md («Brukeropplevelse og felles logikk»), [designsystem.md](designsystem.md), [navigasjon.md](navigasjon.md), [oppdatering.md](oppdatering.md), [venteindikator.md](venteindikator.md) |
| § 5 Administrasjon | Som § 4; [brukere.md](brukere.md), [datakilder.md](datakilder.md) |
| § 6 Arkitektur og felles forretningslogikk | AGENTS.md («Brukeropplevelse og felles logikk»), [kurateringsgrener.md](kurateringsgrener.md) (de samme handlingene i appen, API-et, kommandolinjen og MCP) |
| § 7 Sikkerhet, data og agentfullmakter | AGENTS.md («Lesing av instruksene», «Klinisk innhold og data»), [supabase/AGENTS.md](../supabase/AGENTS.md), [pasientopplysninger.md](pasientopplysninger.md), [databehandlere.md](databehandlere.md), [drift-gjenoppretting.md](drift-gjenoppretting.md) |
| § 8 Ressurser og utrulling | [vercel-bygg.md](vercel-bygg.md), [oppdatering.md](oppdatering.md), [migrasjoner.md](migrasjoner.md), supabase/AGENTS.md |
| § 9 Dokumentasjon og opprydding | AGENTS.md («Arbeidsmåte og testing», «Vedlikehold av instruksene») |
| § 10 Kommunikasjon | AGENTS.md («Samarbeid med brukerne»), PR- og Issue-malen |

Prinsippene svekker ingen strengere krav i Nanomol: Peders forbeholdte
avgjørelser og ja før sammenslåing ([pr-kontrollstandard.md](pr-kontrollstandard.md) §7),
de separate faglige og kliniske beslutningene ([prosjektansvar.md](prosjektansvar.md) §7),
blindkontrollen i Nanomol Fag, forbudet mot pasient- og reelle
personalopplysninger, og at nye godkjenningsledd, kontrollrunder og betalte
tjenester krever Peders bestilling.

## Vesentlige avvik

| Prinsippet sier | Nanomol | Hvorfor |
| --- | --- | --- |
| § 8: Vercel lager en forhåndsvisning bare når et menneske skal vurdere en UI-endring før sammenslåing | Hver commit på en vanlig PR får en forhåndsvisning; maskin- og Fag-grenene får ingen ([vercel-bygg.md](vercel-bygg.md)) | Peders vedtak 08.12.2026 (#815). Endres bare etter hans avgjørelse |
| § 8: Dokumentasjonsendringer uten driftseffekt utløser ikke produksjonsbygg | Hver sammenslåing på `main` bygges og rulles ut | Hver PR som ikke er stille, har en føring i endringsloggen og gir dermed en ny versjon av appen ([endringslogg.md](endringslogg.md)) |

Mangler som ennå ikke er rettet, står som Issues, ikke her.
