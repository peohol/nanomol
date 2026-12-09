# Navnet Nanomol og de to adressene

Leses når noe ved appens navn, adressene den svarer på eller de interne
identifikatorene med det gamle navnet OUSFAR skal endres. Navnet og adressene
står i koden ett sted, `supabase/functions/_delt/identitet.ts`
(`@delt/identitet`), og `src/__tests__/identitet.test.ts` holder resten av
repoet i takt med den. Hva brukerne merker av de to adressene (installasjon,
økt og varsler), står i [installasjon.md](installasjon.md), «To adresser».

OUSFAR fikk navnet Nanomol 05.–06.12.2026 (samleoppgaven
[#720](https://github.com/peohol/nanomol/issues/720), lukket).
Kartleggingen, gjennomføringsplanen (N0–N5), risikovurderingen og
sluttkontrollen står i
[planen slik den var ved avslutningen](https://github.com/peohol/nanomol/blob/b084910763c073a6a93ef35acf522aaac8a59299/docs/nanomol-navnebytte.md).
Det som gjenstår av navnet i verktøyene og faginnholdet, eier Verktøy
([#722](https://github.com/peohol/nanomol/issues/722)) og Fag
([#723](https://github.com/peohol/nanomol/issues/723)).

## Rammene

- **Samme plattform, nytt navn.** Repo-historikk, Issues, PR-er, permanente
  ID-er, database, Supabase-prosjektreferanse, kontoer, data, fagmiljøer,
  medlemskap, tilgangsregler, kliniske regler og godkjenninger er de samme.
- **«Nanomol» i løpende tekst, `nanomol` i ordmerket**, uten undertittel.
- **Bare appnavnet.** Fagmiljøet *OUS Klinisk farmakologi*, analyttnavn og
  enheten nmol endres ikke, og ingen global søk-og-erstatt.
- **Historikk står med det gamle navnet:** endringsloggen, migrasjonene,
  revisjonskildene og tilgangsloggen i databasen, tabellkommentarer (til
  tabellen endres av andre grunner) og eldre rapporter og lenker. GitHub
  sender `peohol/ousfar` og `peohol/far` videre til `peohol/nanomol`.

## Begge adressene

**Bindende (Peder 05.12.2026, #720):** Helse Sør-Østs sikkerhetssystemer
sperrer erfaringsmessig nye domener i flere uker. Inntil Peder bestemmer noe
annet, er derfor begge adressene fullverdige innganger til den samme appen
(`PRODUKSJONSADRESSER`):

| Adresse | Sider | `/api/*` | Brukes til |
| --- | --- | --- | --- |
| `https://nanomol.no` | Hele appen | Ja | Generell omtale og maskinkallene (`KANONISK_ADRESSE`) |
| `https://ousfar.vercel.app` | Hele appen | Ja, permanent | OUS-PC-ene til `nanomol.no` er åpnet der; eksisterende installasjoner og varsler |

- Samme produksjonsutrulling, database, innlogging og tilgangsregler. Økten,
  installasjonen og varslene hører til adressen de ble laget på.
- Ingen videresending eller automatisk navigasjon mellom adressene, heller
  ikke fra en installert app. Testen «begge adressene» i
  `src/__tests__/identitet.test.ts` holder `vercel.json` og kanten fri for
  det.
- Lenker appen lager til brukerne, bruker adressen brukeren er på
  (`window.location.origin`). Arbeidsflytene, agentene og omtalen bruker
  `KANONISK_ADRESSE`. Direktelenker fra begge adressene gjenkjennes.
- Vernet for nettleserkontroller mot produksjonen (`PRODUKSJONSVERTER` i
  `src/__tests__/qa/trafikkvakt.ts`) er avledet av `PRODUKSJONSADRESSER`.
  `src/__tests__/qa/adressekontroll.ts` er den korte kontrollen av én publisert
  adresse ([qa-testmiljo.md](qa-testmiljo.md)).
- Ingen ekstra Vercel-adresser og ingen forsøk på å omgå sykehusets filtre.
  Vercel-prosjektet, domenet `ousfar.vercel.app` og `/api/*` der fjernes
  aldri.
- En senere videresending av brukertrafikken er en egen, uttrykkelig
  beslutning fra Peder, etter praktisk bekreftelse fra OUS-PC-ene, uten
  tidsfrist. `/api/*` sendes aldri videre.

## Stabile identifikatorer

Disse beholder det gamle navnet varig. Å endre dem gir ingen synlig gevinst,
men risiko for tap av data, brutte låser eller ugyldige godkjenninger.

| Identifikator | Hvor | Hvorfor den står |
| --- | --- | --- |
| `auth.ousfar.invalid` | `supabase/functions/_delt/brukernavn.ts`, `public.intern_auth_domene()` | Den interne Auth-adressen bak brukernavnene ([innlogging.md](innlogging.md)) |
| `ousfar.tilgangsgrunn`, `ousfar.tilgangsaktor`, `ousfar.startport`, `ousfar.regler` | Innstillinger i transaksjoner, i mange databasefunksjoner | Delt kontrakt mellom funksjonene og tilgangsloggen |
| `hashtextextended('ousfar.tilgang' / 'ousfar.stillinger' / 'ousfar.direktemeldinger:…')` | Låser i databasefunksjonene | En ny nøkkel i bare én funksjon ville gitt to låser og brutt serialiseringen |
| `far.revisjonskilde`, `far.endre_thc_laste_deler` | Eldre innstillinger | Samme |
| `ousfar-bivirkninger/1` | Importformatet (`bivirkninger.importfeil`, `supabase/maler/`) | Versjonert format |
| `ousfar-verktoy-*` (regel-ID-er), `ousfar_vurdering` (grunnlagstype) | `src/verktoy/regler/*` | Del av fingeravtrykket og godkjenningene |
| `ousfar/chatvarsel/topic/v1`, `ousfar/chatvarsler/enhet`, `…/eier`, varselmerket `ousfar` | `src/chatvarsler`, `public/chatvarsler.js`, `supabase/functions/_delt/enhetsvarsel.ts` | Domeneskiller i HMAC, lagringsnøkler og merket som slår sammen varsler |
| `ousfar-chatvarsel-apne`, `ousfar:vis`, `ousfarFra`, `ousfarNr` | Meldinger og `history.state` | Interne protokoller mellom appens deler; en gammel fane og en ny tjenestearbeider må forstå hverandre |
| `ousfar-mellomlager` (IndexedDB), `far:*`, `ousfar.oppdatering`, `ousfar.nylasting` (lokal lagring) | `src/auth/mellomlager.ts`, `src/domain/systemvalg.ts` m.fl. | Bundet til adressen uansett; navnet betyr ingenting for brukeren |
| `virtual:ousfar-endringer`, `virtual:ousfar-bygg` | Byggeverktøyet | Interne modulnavn |
| `ousfar-kuratering` (MCP `serverInfo.name`) | `src/kuratering/endepunkt.ts` | En tilkoblet klient kan kjenne serveren på navnet |
| OIDC-publikummet `ousfar` | `src/server/tilgang.ts`, `src/kurateringsko/grener.ts`, `audience=ousfar` i arbeidsflytene | Kontrakt mellom arbeidsflytene og serveren; repoet kjennes på `repository_id` |
| `ousfar-backup`, `ousfar-kopi-*` og de andre prefiksene | `src/drift/sikkerhetskopi/` | Navnene på lageret og kopiene ([drift-gjenoppretting.md](drift-gjenoppretting.md)) |
| `OUSFAR_*` (som `OUSFAR_KO_ADRESSE`, `OUSFAR_ADRESSE`, `OUSFAR_POSTGRES_URL`) | Hemmeligheter og miljøvariabler | Nye navn krever at verdiene legges inn på nytt; navnene er usynlige |
| Protokollteksten for avsluttet medlemskap | Se under | Se under |
| `project_id = "ousfar"`, `"name": "far"` | `supabase/config.toml`, `package.json` | Det lokale miljøet og pakken; usynlige |
| Etikettene `ansvar:*`, `status:pauset`, kontrollen «Prosjektansvar» | GitHub | Bare visningsnavnene i `.github/prosjektansvar.json` følger navnet |
| Vercel-domenet `ousfar.vercel.app`, Supabase-referansen `jfzqowsmjtthpbipnxnf` | Tjenestene | Selve prosjektene heter `nanomol` |

## Protokollteksten for avsluttet medlemskap

Serveren svarer med den faste teksten «Du har ikke lenger et aktivt
medlemskap i OUSFAR.» når en konto har mistet sitt siste aktive medlemskap.
Den sendes fra databasefunksjonene og `_edge/kontekst.ts`
(`supabase/functions/_delt/profil.ts`), og `src/auth/tilgangsstans.ts`
gjenkjenner den og stenger appen forståelig.

- **Serveren beholder teksten varig og uendret.** Den samme databasen
  betjener gamle og nye faner, og en fane som var åpen før byttet, kjenner bare
  denne setningen. Ingen målbar hendelse sier når den siste er lukket.
- Gjenkjenningen er uavhengig av appnavnet, og appen skiller
  *protokollteksten* fra *visningsteksten*: der appen viser en melding fra
  serveren, oversettes den (`visningstekst`), så «OUSFAR» aldri vises til
  brukeren. Testene står i `src/__tests__/identitet.test.ts`.
- Databasen avviser uansett; teksten avgjør bare om brukeren får en forståelig
  melding i stedet for tomme sider.
