# Pasientopplysninger i OUSFAR

Leses før noe som tar imot, lagrer, viser eller sender tekst eller filer fra
brukerne endres, og når pasientopplysninger er lagt inn ved en feil.
Gruppechatten har sin egen vurdering i
[gruppechat-personvern.md](gruppechat-personvern.md), som bygger på denne.

## Regelen

**Pasientopplysninger er ikke tillatt noe sted i OUSFAR** (Peder, 17.11.2026).
Det er en varig regel for hele appen.

- Ingen identifiserbare eller pseudonymiserte pasientopplysninger skal lagres
  eller deles: ikke navn, fødselsnummer, fødselsdato, adresse, prøvenummer,
  journalnummer eller andre kjennetegn, og heller ikke opplysninger om en
  person der kjennetegnene er tatt bort eller byttet ut.
- Forbudet gjelder også **kliniske kasuistikker som kan knyttes til
  enkeltpersoner**, for eksempel en sjelden kombinasjon av alder, diagnose,
  legemidler, prøvesvar og datoer.
- Det gjelder overalt der brukerne kan legge inn eller overføre noe: chat,
  diskusjoner, kommentarer og idéer, filer, vedlegg og dokumenter,
  endringsforslag og andre fritekstfelt, og det appen lager av dem: logger,
  varsler, søk, eksport og tjenester utenfor OUSFAR.
- Faglige spørsmål drøftes generelt: «en pasient i 70-årene på flere
  serotonerge legemidler» er ofte for mye sammen med et prøvesvar og en dato;
  skriv om det som et generelt spørsmål.

For repoet og GitHub gjelder den eldre regelen i `AGENTS.md` i tillegg: bare
syntetiske testdata, og ingen gyldige fødselsnumre i filene (testene lager
dem selv, se `src/__tests__/p7grunnmur.test.ts`).

## Ingen påminnelse i appen

**Peder valgte 17.11.2026 at appen ikke skal minne om regelen**, verken ved
skrivefeltene, i chatten eller ved opplasting: brukerne av OUSFAR er godt
trent i personvern, og påminnelser ved hvert felt blir bare støy. Regelen
over gjelder fullt ut; den står her, i `AGENTS.md` og i
`docs/prosjektansvar.md`, ikke i grensesnittet.

Det eneste brukeren kan se, er avslaget når databasen avviser en tekst som
ligner et fødselsnummer. Teksten står i `PASIENTREGEL`
(`supabase/functions/_delt/pasientopplysninger.ts`, importert som
`@delt/pasientopplysninger`) og er den samme i appen og databasen:

| Nøkkel | Tekst | Brukes |
| --- | --- | --- |
| `avvist` | «Teksten ser ut til å inneholde et fødselsnummer. Pasientopplysninger er ikke tillatt i OUSFAR.» | Avslaget fra databasen (`intern.krev_uten_personnummer`), vist som sendefeil |

Den korte regelen under feltene og advarselen mens det skrives (P7.0 og D2,
#440 og #445) er tatt ut igjen. `src/__tests__/pasientpaaminnelse.test.tsx`
passer på at ingen komponent legger dem inn igjen: ingen tekst om
pasientopplysninger eller fødselsnumre ved feltene, ingen kontroll av teksten
mens den skrives, og ingen andre tekster i `PASIENTREGEL` enn avslaget.

## De tekniske kontrollene

**Hva de gjør.** Én kontroll, i to like utgaver: `intern.ligner_personnummer`
i databasen og `lignerPersonnummer` i appen, holdt like av
`src/__tests__/p7grunnmur.test.ts`. Den kjenner igjen et norsk fødsels-, D-
eller H-nummer med gyldige kontrollsifre, også med mellomrom, punktum eller
bindestrek etter de seks første sifrene. Databasen avviser teksten (`22023`)
der kontrollen er slått på. Appen sjekker ikke teksten mens den skrives;
utgaven i appen brukes bare av testene.

**Hva de ikke gjør.** Kontrollen er et **sikkerhetsnett for åpenbare feil,
ikke en garanti**. Den finner ikke navn, fødselsdatoer, prøvenumre, sjeldne
diagnoser eller kasuistikker, og den kan ikke vite om en tekst handler om en
person. Den kan også, sjelden, slå til på et 11-sifret tall som ikke er et
fødselsnummer; da må brukeren skrive tallet annerledes. Ansvaret ligger hos
den som skriver, og brukerne er godt trent i personvern.

**Hvor databasen avviser i dag.** Gruppechatten (P7 tråd A),
nanomeldingene ([nanomeldinger.md](nanomeldinger.md)) og, fra #446, de eldre
flatene: diskusjonene og kommentarene, idéene og idékommentarene,
gruppeoppgavene, gruppenes navn og beskrivelse, og endringsforslagene med
kildene og tidslinjen. Der kontrollerer en utløser
(`intern.avvis_personnummer`) bare en tekst som er ny eller endret; rader som
fantes før, og endringer av andre kolonner (arkivering, skjuling, flytting),
berøres ikke. Riktekst leses som tekst (`intern.riktekst_som_tekst`), så et
nummer som er delt av formatering, finnes også. Appen viser avslaget som
andre begrunnelser fra databasen (`lesbarFeil`).

**Ingen ekstern innholdskontroll.** Ingen tekst eller fil sendes til en
tjeneste utenfor OUSFAR (AI-baserte eller andre) for å bli kontrollert. Det
krever en egen vurdering av personvernet og Peders ja før det eventuelt
innføres.

## Tjenester utenfor OUSFAR

Det brukerne skriver, ligger hos disse, og ingen andre:

| Tjeneste | Hva den har av brukernes innhold |
| --- | --- |
| Supabase (EU, Stockholm) | Databasen, innloggingen, profilbildene og sanntiden. Sanntiden bærer bare at noe er endret (gruppechatten og nanomeldingene), aldri tekst |
| Vercel (EU, Stockholm) | Leverer appen og kjører synkene av offentlige legemiddeldata. Brukernes tekst går rett fra nettleseren til Supabase, ikke gjennom Vercel |
| Språkmodellene agentene kjører på (Claude, ChatGPT) | Kurateringen leser fagsidene og kurateringens kommentarer. De **planlagte oppgavene** leses av Claude når en systemarkitekt kjører `/utfor-oppgaver`: overskriften og prompten, som ofte kommer fra en idé. Ingen agent leser diskusjonene, idékommentarene, gruppene eller chatten |
| GitHub (offentlig) | Koden og dokumentasjonen. Ingen brukertekst; arbeidet med en planlagt oppgave kan sitere den i en PR, og da gjelder regelen fullt ut |

Ingen e-post, push-varsler, analyseverktøy eller feilrapportering sender
innhold ut av appen. Varslene om nye chatmeldinger (`chatvarsler.md`) går
gjennom nettleserens push-tjeneste (Google, Apple eller Microsoft),
kryptert for enheten, og har bare gruppens navn eller «Direktemelding» og
antallet uleste: aldri tekst eller avsender.

## Kartleggingen av inndataflatene

Status 17.11.2026, fra koden på `main` og P7.0, med databasekontrollen fra #446 (21.12.2026). Ingen flate minner om
regelen ([Ingen påminnelse i appen](#ingen-påminnelse-i-appen)). «Fjerne» er
hvem som kan fjerne teksten helt i appen, uten hjelp fra en utvikler.
Tiltakene foreslås som egne oppgaver.

### Samhandlingen (alle eller mange leser)

| Flate | Lagres | Fjerne i appen | Tiltak |
| --- | --- | --- | --- |
| Diskusjoner: overskrift og første innlegg | `diskusjoner` | Forfatteren endrer; moderator skjuler og «Fjern for godt»; moderator sletter tråden. Arkivert tråd må hentes tilbake først | Databasen avviser fødselsnumre (#446) |
| Diskusjonskommentarer | `diskusjonskommentarer`; skjult tekst i `diskusjon_skjulte_tekster` til «Fjern for godt» | Forfatteren endrer eller sletter; moderator skjuler og fjerner for godt | Databasen avviser fødselsnumre (#446) |
| Idéer (felles) og idékommentarer | `ideer`, `idekommentarer` | Forfatteren eller en systemarkitekt sletter; kommentar med svar står som «Slettet» uten tekst. En idé **overført** til planlagte oppgaver kan ingen slette, men en systemarkitekt kan «Fjern teksten» (K1) | Databasen avviser fødselsnumre (#446) |
| Planlagte oppgaver (fra idéer) | `oppgaver` (overskrift, prompt) | Systemarkitektene endrer prompten | Prompten leses av en språkmodell (se [Tjenester utenfor OUSFAR](#tjenester-utenfor-ousfar)); se over den før den merkes klar |
| Gruppeidéer, -kommentarer og -oppgaver | `ideer` (med `gruppe_id`), `idekommentarer`, `gruppeoppgaver` | Forfatteren, gruppens moderatorer og ansvarlige, systemarkitektene. I en **arkivert** gruppe er alt frosset, men en systemarkitekt kan «Fjern teksten» (K2) | Databasen avviser fødselsnumre (#446) |
| Gruppens navn og beskrivelse | `grupper`; tilgangsloggen noterer bare at beskrivelsen ble endret (K3) | De ansvarlige endrer | Databasen avviser fødselsnumre (#446) |
| Gruppechatten (P7, avslått) | `gruppemeldinger` | Forfatteren og moderatorene sletter, i en arkivert gruppe en systemarkitekt; teksten fjernes med en gang | Databasen avviser fødselsnumre (tråd A) |
| Nanomeldingene (#972) | `nanomeldinger`; slettes helt etter 168 timer, og er ikke med i sikkerhetskopiene | Forfatteren sletter; de lokale administratorene i eget fagmiljø og systemarkitektene nasjonalt. Meldingen er helt borte med en gang | Databasen avviser fødselsnumre |
| Endringsforslag, svar og kommentarer i tidslinjen | `endringsforslag`, `endringsforslag_hendelser` | Forslag kan trekkes, men ikke slettes; en systemarkitekt kan «Fjern teksten» i forslaget og i hver hendelse (K4) | Databasen avviser fødselsnumre (#446) |
| Profil: navn og bilde | `profiles`, bøtta `avatarer` | Brukeren selv | Ingen; lav risiko |

### Fagstoff og administrasjon (redaktører, administratorer, systemarkitekter)

| Flate | Lagres | Fjerne i appen | Tiltak |
| --- | --- | --- | --- |
| Fagsidene (riktekst) og fortolkningens kommentartekster og regler | Gjeldende innhold og alle revisjoner (`objektrevisjoner`, `sideversjoner`) | En ny revisjon erstatter teksten, men historikken er låst mot endring og sletting (K5) | Ingen: tekstene er faglige maler. Hendelser etter rutinen under |
| Kurateringens kommentarer | `kuratering.kommentarer` (låst mot endring og sletting) | Ingen (K5) | Ingen; bare systemarkitektene og agentene |
| Fagsaker: merknad til valget | `kildefunn` og hendelsene i `kildefunn_hendelser` | Systemarkitektene endrer valget; hendelsene står | Ingen; faglig, bare systemarkitektene |
| Verktøysperrer: grunn | `verktoysperrer` (vises for alle brukere av verktøyet) | Systemarkitektene endrer | Ingen; kort administrativ tekst |
| Kontosperring, medlemskap og roller: grunn | `tilgangslogg` (låst) | Ingen (K3) | Ingen; skal ikke inneholde noe om pasienter |

### Fortolkningen og verktøyene

**Fortolkningen tar imot opplysninger om én pasients prøve, men lagrer eller
deler dem ikke.** Kartlagt i `App.tsx`, `components/fortolkning/useFortolkning.ts`,
`ThcStep.tsx`, `ThcSkjema.tsx`, `RusStep.tsx`, `Rusvalg.tsx`, `SearchStep.tsx`,
`PasteStep.tsx` og `src/oppdatering/bevaring.ts`:

- **Hva som skrives inn:** analytt, konsentrasjoner og, for THC-syre,
  prøvedatoer for den aktuelle og tidligere prøver. Ingen navn, fødselsnummer
  eller prøvenummer, og ingen fritekst.
- **Hvor det står:** bare i nettleserens minne mens fortolkningen er åpen.
  Ingenting sendes til databasen, til loggene eller til andre tjenester, og
  ingenting gir varsler.
- **Lokal lagring:** når appen oppdateres til en ny versjon, legges det
  brukeren holder på med, også fortolkningen, et øyeblikk i fanens
  `sessionStorage` (`useBevart`) og hentes tilbake etter omlastingen. Bildet
  hører til den innloggede, leses én gang og slettes med en gang, og brukes
  ikke etter fem minutter. `localStorage` brukes bare til innstillinger.
- **Utklippstavlen:** kommentaren kopieres for å limes inn i
  laboratoriesystemet. Det er standardteksten for valget, ikke det brukeren
  skrev inn.

Verktøyene i verktøymenyen (eid av Nanomol Verktøy) er lagt opp på samme måte:
dosene og svarene står i nettleseren og sendes ikke til databasen.

**Konflikt med forbudet:** ingen. Verdiene er ikke identifiserbare alene,
lagres ikke og deles ikke. Fortolkningen må fortsatt ikke få fritekstfelt,
lagring av inndata, deling eller logging av inndata uten en ny vurdering
etter denne regelen. Ingen kliniske regler eller resultater er endret.

### Konflikter med dagens funksjonalitet

Steder der en tekst med pasientopplysninger **ikke kan fjernes helt i appen**
i dag. K1–K4 er løst (#446): en systemarkitekt fjerner teksten med «Fjern
teksten» (søppelkasse med bekreftelse), og tilgangsloggen tar ikke lenger
kopi av gruppens beskrivelse. K5 står; der fjernes teksten etter
[rutinen](#håndteringen-av-en-hendelse) med en målrettet datamigrasjon.

| | Hva | Hvorfor | Løsning |
| --- | --- | --- | --- |
| K1 | En felles idé som er overført til de planlagte oppgavene, kan ingen slette | Idéen er låst for å bevare sporet til oppgaven | Løst: en systemarkitekt fjerner teksten i idéen og kommentarene; overskriften blir «Teksten er fjernet.», sporet til oppgaven står |
| K2 | I en arkivert gruppe er idéene, kommentarene og oppgavene frosset, også for moderatorene | Arkivet skal stå urørt | Løst: en systemarkitekt fjerner teksten i en idé, kommentar eller oppgave også i en arkivert gruppe; resten står urørt |
| K3 | Tilgangsloggen tok en kopi av gruppens beskrivelse ved hver endring, og kan ikke endres | Loggen er låst for å være til å stole på | Løst for nye endringer: loggen lagrer bare at beskrivelsen ble endret. Kopier fra før #446 fjernes etter rutinen |
| K4 | Endringsforslag og tidslinjen deres kan ikke slettes | Historikken skal stå | Løst: en systemarkitekt fjerner teksten i et forslag eller en hendelse; hendelsen står med «Teksten er fjernet.», og fjerningen står i tilgangsloggen |
| K5 | Revisjonene av fagsidene og fortolkningen, og kurateringens kommentarer, kan ikke endres eller slettes | Historikken er låst for sporbarheten | Ikke løst. Forslag: fjerne bare den aktuelle teksten i den aktuelle revisjonen ved en hendelse, med en migrasjon som slår av låsen i transaksjonen og setter den på igjen |

## Håndteringen av en hendelse

En hendelse er at pasientopplysninger er lagt inn eller delt i OUSFAR, eller
at noen mistenker det. Målet er å fjerne opplysningene raskt fra alle steder
OUSFAR har dem, uten å spre dem videre.

**1. Meld fra uten å gjenta opplysningene.** Den som ser det, sier fra til en
moderator i rommet eller en systemarkitekt, med lenke til stedet, ikke med en
kopi av teksten. Ingen tar skjermbilde, siterer eller videresender.

**2. Fjern teksten der den står**, med en gang, den som kan (se tabellene
over):

| Hvor | Hvem | Hvordan |
| --- | --- | --- |
| Gruppechatten | Forfatteren eller en moderator; i en arkivert gruppe en systemarkitekt | Slett meldingen. Teksten fjernes i databasen med en gang; den gamle teksten fra en endring lagres ikke |
| Nanomeldingene | Forfatteren; ellers en lokal administrator (fagmiljøets samtale) eller en systemarkitekt (hele Nanomol) | Slett meldingen. Den fjernes helt i databasen med en gang, med reaksjonene og sitatene av den, og finnes ikke i kopiene |
| Diskusjonene | Forfatteren; ellers en moderator | Forfatteren sletter eller endrer. En moderator skjuler og velger «Fjern for godt», så kopien i `diskusjon_skjulte_tekster` også går; en arkivert tråd hentes tilbake først |
| Idéene og kommentarene | Forfatteren eller en systemarkitekt; i en gruppe også moderatorene og de ansvarlige | Slett. En kommentar med svar mister teksten og står som «Slettet». Er idéen overført eller gruppen arkivert, velger en systemarkitekt «Fjern teksten» (K1, K2) |
| Gruppeoppgavene og endringsforslagene | En systemarkitekt | «Fjern teksten» på oppgaven, forslaget eller hendelsen i tidslinjen (K2, K4) |
| Gruppens beskrivelse | De ansvarlige | Endre beskrivelsen. Tilgangsloggen har ikke teksten; en kopi fra før #446 fjernes som under (K3) |
| Fagsidene og fortolkningen | Redaktøren eller en systemarkitekt | Publiser en rettet versjon med en gang; den gamle revisjonen fjernes som under (K5) |
| Det som ikke kan fjernes i appen ([K3 og K5](#konflikter-med-dagens-funksjonalitet)) | En systemarkitekt ber Claude (Nanomol Dev) | En målrettet datamigrasjon som fjerner bare den aktuelle teksten, uten å gjenta den i repoet (migrasjonen finner raden etter ID og setter teksten tom) |

En datamigrasjon som fjerner noe fra en låst historikk, krever Peders ja,
som andre migrasjoner med risiko for tap av data (`AGENTS.md`).

**3. Det som følger med av seg selv:**

- **Varslene** lagrer bare ID-er, aldri tekst; navnene slås opp når varslene
  leses. Når teksten er fjernet, viser varslene den ikke lenger. En slettet
  idé eller kommentar forsvinner fra varslene.
- **Søket** leser tekstene der de står, når det søkes (diskusjonene) eller fra
  det appen har hentet; det finnes ingen egen søkeindeks. Fjernet tekst er
  borte fra søket ved neste henting.
- **Sanntiden** (gruppechatten og nanomeldingene) bærer aldri tekst.
- **Nettleserne** som hadde siden åpen, kan vise den gamle teksten til de
  henter på nytt. Gruppechatten og nanomeldingene henter endringene selv
  innen ett minutt.

**4. Kopiene utenfor databasen:**

- **Sikkerhetskopier:** Supabases gratisplan tar ingen daglige kopier. OUSFARs
  egne krypterte kopier ([drift-gjenoppretting.md](drift-gjenoppretting.md),
  «Kopiene i drift») holdes i 7 døgn. En tekst som er fjernet, finnes i
  kopiene til de er ryddet, normalt om lag 8 døgn etter at den ble fjernet,
  og må fjernes på nytt om en kopi blir gjenopprettet. Direktemeldingene er
  ikke med ([sikkerhetskopi-personvern.md](sikkerhetskopi-personvern.md)).
- **Logger:** appen skriver ikke brukernes tekst i loggene. Supabase og
  Vercel har egne logger med kort oppbevaring på gratisplanene; de har
  forespørslene, ikke innholdet i innsendte skjemaer.
- **Lenker til filer:** profilbildene vises med signerte lenker fra Supabase.
  En slik lenke kan ikke trekkes tilbake og kan være mellomlagret til den
  utløper. Planen for fildelingen i gruppene (P8, [#439](https://github.com/peohol/ousfar/pull/439)) bruker
  derfor ingen signerte lenker.
- **GitHub og repoet:** ingen brukertekst skal dit. Har teksten likevel kommet
  dit (for eksempel i en oppgave eller en PR), fjernes den der, og GitHubs
  støtte bes om å fjerne den fra historikken.

**5. Hvem som varsles:** Peder, som eier OUSFAR og er behandlingsansvarlig
for plattformen (besluttet 01.12.2026, [s4-pilotplan.md](s4-pilotplan.md)
§3.4), og forfatteren. Gjelder det arbeidsgiverstyrt bruk med egen
behandlingsansvarlig (samme sted), varsles også den. Den som la inn
opplysningene, melder avvik etter rutinene i egen virksomhet.

**6. Hva som noteres:** dato, hvilken flate, hvilke ID-er, hvem som fjernet,
hvilke kopier som er håndtert, og om det er meldt avvik. **Aldri
opplysningene selv**, og ikke i repoet eller GitHub, som er offentlige. Hvor
notatene føres, avgjøres med avviksrutinen (S4 §3.4, oppfølgingsplanen
punkt 3).

## Det som gjenstår å avgjøre

Ingen av disse stopper P7; de gjelder hele appen.

1. Hvor hendelsene noteres (avviksrutinen, S4 §3.4 punkt 3). Hvem som er
   behandlingsansvarlig for plattformen, er avgjort: Peder, 01.12.2026.
2. Om Peder vil gi et varig ja til målrettede datamigrasjoner som fjerner
   pasientopplysninger fra de låste historikkene (K3 og K5), slik at det kan
   gjøres samme dag uten å vente på et eget ja hver gang. Anbefalt: ja, med
   krav om at hver slik migrasjon bare fjerner tekst i navngitte rader og
   beskrives uten opplysningene.
3. Om konflikt K5 (de låste revisjonene) skal løses i appen. K1–K4 er løst
   (#446).
