# Kalenderabonnement (ICS)

Leses når noe ved kalenderabonnementet skal endres eller prøves. Bestilt av
Peder 15.12.2026 ([#993](https://github.com/peohol/nanomol/issues/993)):
medarbeiderne skal få egne vakter, egne statuser og felles aktiviteter som
gjelder dem, inn i Outlook, Google Kalender, Apple Kalender og andre
kalenderapper, gjennom et personlig abonnement i iCalendar-formatet (ICS).
Enveis: Nanomol er fortsatt den autoritative kilden.

Dokumentet fylles ut etter hvert som leveransen kommer. Denne delen beskriver
prøvekalenderen og filformatet.

## Prøvekalenderen

`https://nanomol.no/api/kalender/prove.ics` er et abonnement med bare
oppdiktede hendelser, uten innlogging og uten database. Den er til for å prøve
om en kalenderapp (først Outlook i OUS' miljø) kan abonnere på Nanomol, og
hvordan appen viser det abonnementet vil inneholde. Alt regnes ut fra klokka i
`src/personal/abonnement/provekalender.ts`:

| Hendelse | Prøver |
| --- | --- |
| «Sist hentet dd.mm. kl. tt:mm» i dag | Når appen sist hentet kalenderen (tittelen endres ved hver henting) |
| «Hjemmekontor» i morgen | Heldagshendelse, og lenken tilbake til dagen i Nanomol |
| «Vakt 1» og «Møte kl. 09.00–10.30» om to dager | Heldag og klokkeslett samme dag |
| «Kveld kl. 16.00–24.00» | Klokkeslett som slutter ved midnatt |
| «Flyttes hver dag» | Står alltid tre dager fram: flytter seg en dag hvert døgn, uten å bli dobbel |
| «Bare på partallsdatoer» | Finnes når dagens dato er et partall, og forsvinner ellers |
| Æ Ø Å, «sitat», komma, semikolon og skråstrek | Tegnkoding og maskering |
| En lang tittel | Bretting av lange linjer midt i norske tegn |
| «Ferie (tre dager)» | Heldagshendelse over flere dager (eksklusiv sluttdato) |
| «Fagmøte hver onsdag» kl. 08.15–09.00 | En gjentakende aktivitet: åtte onsdager, der den tredje er tatt bort og den fjerde er flyttet til torsdag |
| «Kl. 08.00 (vintertid)» og «(sommertid)» | Samme klokkeslett på hver side av overgangen til sommertid i mars |

## Filformatet

`src/personal/abonnement/ics.ts` skriver iCalendar etter RFC 5545, og bare det
abonnementet trenger:

- **Gjentakelser** regnes ut av kalenderen selv og sendes som enkeltforekomster
  med hver sin stabile `UID`, ikke som `RRULE` med unntak. Da viser alle appene
  akkurat det kalenderen i Nanomol viser, også unntak, flyttede forekomster og
  enkeltendringer, uten at hver app tolker reglene selv.
- **Heldagshendelser** har `VALUE=DATE` og eksklusiv sluttdato
  (`X-MICROSOFT-CDO-ALLDAYEVENT` for Outlook).
- **Klokkeslett** regnes om til UTC fra fagmiljøets tidssone, med plattformens
  tidssonedata (`Intl`). Sommertid avgjøres da her, og appene trenger ingen
  `VTIMEZONE`. Et klokkeslett som ikke finnes om våren, flyttes en time fram; et
  som finnes to ganger om høsten, er det første.
- **Tekst** renses for kontrolltegn og linjeskift og maskeres (`\`, `;`, `,`),
  så en tittel ikke kan lage nye linjer eller egenskaper. Linjene brettes etter
  75 byte uten å dele et tegn, og avsluttes med CRLF.
- **Ingen påminnelser** (`VALARM`), deltakere, arrangør eller beskrivelser.
  Hendelsene er `TRANSPARENT` (ledig), så de ikke gjør noen opptatt.
- **Samme innhold gir samme fil:** ingenting avhenger av klokka (`DTSTAMP` er
  tidspunktet hendelsen sist ble endret, når kalenderen vet det, ellers fast).

## Svaret

`GET /api/kalender/<fil>.ics` (`api/kalender/[fil].js`, logikken i
`src/personal/abonnement/endepunkt.ts`):

- `Cache-Control: private, no-cache`, og `no-store` for Vercels CDN: svaret
  blir aldri liggende i et delt mellomlager.
- `ETag` av innholdet: en app som spør med `If-None-Match`, får `304` uten
  innhold når ingenting er endret.
- `REFRESH-INTERVAL` og `X-PUBLISHED-TTL` ber om henting hver time, men
  appene bestemmer selv; Outlook kan bruke mer enn et døgn.

Prøves av `src/__tests__/personal/kalenderabonnement-ics.test.ts`, med
fasiten for sommertid skrevet for hånd.
