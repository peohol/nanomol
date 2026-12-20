# App-prinsippene i Nanomol

Nanomol følger de felles prinsippene for agentdrevet apputvikling i
[`peohol/app-prinsipper`](https://github.com/peohol/app-prinsipper)
(`PRINSIPPER.md`), tilpasset appen. Her står hvilken versjon som er
innarbeidet, hvor prinsippene er gjort gjeldende, og de vesentlige avvikene.
Eies av Nanomol Dev og gjelder alle fire prosjektene.

## Versjonen

Innarbeidet: commit
[`f887958`](https://github.com/peohol/app-prinsipper/blob/f887958109324f6c82ef6e675ce9181d9c9411ea/PRINSIPPER.md)
(15.12.2026, Issue #967). Den la til at en bestilt implementering følges til
sammenslåing og utrulling uten nytt ja, og når et menneske likevel må
involveres. Forrige versjon var
[`f706b2c`](https://github.com/peohol/app-prinsipper/blob/f706b2c7ce7d1fa490f43032f45d781b735d1490/PRINSIPPER.md)
(13.12.2026, #931); risikobasert testing (§ 3) kom inn 12.12.2026 (#919).

En ny versjon gjelder ikke av seg selv. Når Peder ber om det, vurderer Nanomol
Dev endringene siden versjonen over, innarbeider det som mangler i dokumentene
under, og oppdaterer versjonen her.

## Hvor prinsippene står

Prinsippene er ikke kopiert hit; de står der agentene leser dem.

| Prinsipp | Gjort gjeldende i |
| --- | --- |
| § 1 Instrukser og prosjektminne | [AGENTS.md](../AGENTS.md), [prosjekter/](prosjekter/), [prosjektinstrukser.md](prosjektinstrukser.md) |
| § 2 Koordinert utvikling, arbeid som står fast og når mennesket involveres | [prosjektansvar.md](prosjektansvar.md) §4–6, [pr-kontrollstandard.md](pr-kontrollstandard.md) §7.1, AGENTS.md («Prosjektansvar og roller», «Arbeidsmåte og testing») |
| § 3 PR-kontroll, sammenslåing uten nytt ja, testing og uavhengig fasit | [pr-kontrollstandard.md](pr-kontrollstandard.md) (§7 om sammenslåing), [testing.md](testing.md), AGENTS.md («Klinisk innhold og data») |
| § 4 Brukeropplevelse og design | AGENTS.md («Brukeropplevelse og felles logikk»), [designsystem.md](designsystem.md), [navigasjon.md](navigasjon.md), [oppdatering.md](oppdatering.md), [venteindikator.md](venteindikator.md) |
| § 5 Administrasjon | Som § 4; [brukere.md](brukere.md), [datakilder.md](datakilder.md) |
| § 6 Arkitektur og felles forretningslogikk | AGENTS.md («Brukeropplevelse og felles logikk»), [kurateringsgrener.md](kurateringsgrener.md) (de samme handlingene i appen, API-et, kommandolinjen og MCP) |
| § 7 Sikkerhet, data og agentfullmakter | AGENTS.md («Lesing av instruksene», «Klinisk innhold og data»), [supabase/AGENTS.md](../supabase/AGENTS.md), [pasientopplysninger.md](pasientopplysninger.md), [databehandlere.md](databehandlere.md), [drift-gjenoppretting.md](drift-gjenoppretting.md) |
| § 8 Ressurser og utrulling | [vercel-bygg.md](vercel-bygg.md), [oppdatering.md](oppdatering.md), [migrasjoner.md](migrasjoner.md), supabase/AGENTS.md |
| § 9 Dokumentasjon og opprydding | AGENTS.md («Arbeidsmåte og testing», «Vedlikehold av instruksene») |
| § 10 Kommunikasjon, også begrunnede forespørsler om godkjenning | AGENTS.md («Samarbeid med brukerne»), [pr-kontrollstandard.md](pr-kontrollstandard.md) §6, PR- og Issue-malen |

Godkjenningsreglene står samlet i [pr-kontrollstandard.md](pr-kontrollstandard.md)
§7: hovedregelen, den uttømmende listen over det som må vente på et menneske
(§7.1) og det som ikke er grunn til å vente (§7.2). Lokale krav som
overlappet eller gikk lenger enn prinsippene uten særskilt grunn, ble fjernet
eller snevret inn 15.12.2026 (#967). Prinsippene svekker ingen av Nanomols
særskilte krav: grenbeskyttelsen og de påkrevde kontrollene, de kliniske
godkjenningene og skillet mellom sammenslåing og aktivering
([prosjektansvar.md](prosjektansvar.md) §7), blindkontrollen i Nanomol Fag,
forbudet mot pasient- og reelle personalopplysninger, og at nye
godkjenningsledd, kontrollrunder og betalte tjenester krever Peders bestilling.

## Vesentlige avvik

| Prinsippet sier | Nanomol | Hvorfor |
| --- | --- | --- |
| § 8: Dokumentasjonsendringer uten driftseffekt utløser ikke produksjonsbygg | Følges for sammenslåinger som bare endrer dokumentasjon ([vercel-bygg.md](vercel-bygg.md)). En dokumentasjons-PR med føring i endringsloggen bygges og rulles ut | Føringen gir en ny versjon av appen, og er dermed en driftseffekt ([endringslogg.md](endringslogg.md)) |

Mangler som ennå ikke er rettet, står som Issues, ikke her.
