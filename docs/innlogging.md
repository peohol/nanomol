# Innlogging med engangskode på e-post

Leses når noe ved innloggingen, kontoenes e-postadresser eller
Auth-innstillingene skal endres. Bestilt av Peder 06.12.2026
([#731](https://github.com/peohol/nanomol/issues/731)); gjennomfører tiltak 7e
i [s4-pilotplan.md](s4-pilotplan.md). Personvernet står i
[innlogging-personvern.md](innlogging-personvern.md), brukersystemet ellers i
[brukere.md](brukere.md).

## Kort fortalt

Mennesker logger inn med e-postadressen sin og en kode på åtte sifre som
sendes dit. Koden virker én gang og i ti minutter. Det finnes ingen passord,
ingen registrering og ingen lenker i e-posten. «Hold meg innlogget på denne
enheten» avgjør om innloggingen overlever at nettleseren eller appen lukkes.

Rammene Peder satte: Supabases egne engangskoder, Resend som e-postleverandør,
ingen nye løpende kostnader, ingen ny tofaktor nå (heller ikke for
systemarkitektene), ingen åpen selvregistrering. Eksisterende kontoer beholder
bruker-ID, profil, medlemskap, roller og historikk.

## Delene

| Hvor | Hva |
| --- | --- |
| `supabase/migrations/20261206063000_innlogging_med_kode.sql` | Modusen, kroken, vakten, de tekniske kontoene, e-postendringen og nødprosedyren |
| `supabase/functions/_delt/epost.ts` | Hva en gyldig adresse er (speilet i `public.epost_er_gyldig`) |
| `supabase/functions/_delt/engangskode.ts` | Kodelengden, levetiden, ventetiden, avsenderen og emnet |
| `supabase/templates/engangskode.html` | E-postmalen, for alle e-postene Auth kan sende |
| `src/drift/authInnstillinger.ts` | Auth-innstillingene i produksjonen, som kode |
| `scripts/auth-innstillinger.ts` | `npm run auth:innstillinger`: sammenligner og legger dem inn |
| `supabase/config.toml` | De samme innstillingene for det lokale testmiljøet |
| `src/components/konto/Innlogging.tsx` | Innloggingssiden: e-post og kode, eller brukernavn og passord, etter modusen |
| `src/auth/innloggingsmodus.ts` | Modusen for appen (`useInnloggingsmodus`) |
| `src/auth/oktlagring.ts` | «Hold meg innlogget»: hvordan øktkapslene skrives, og tolvtimersgrensen |
| `src/components/konto/Brukerliste.tsx` | Opprettelse med e-postadresse, «Endre e-postadresse» |
| `supabase/migrations/20261206090000_innlogging_brukerliste.sql` | Adressen og bekreftelsen i medlemslista, og fjerningen av et midlertidig passord i oppsettet etter kode |
| `supabase/migrations/20261206100000_epostoverforing.sql` | Overføringen til OUS-adresser og tilbakeføringen |
| `supabase/migrations/20261206190000_tilgangsnokler.sql` | Tilgangsnøklene (først piloten for systemarkitektene, åpnet for alle i `20261208073000_tilgangsnokler_alle.sql`), se [tilgangsnokler.md](tilgangsnokler.md) |

`src/__tests__/authinnstillinger.test.ts` holder Auth-innstillingene, malen
og de faste verdiene i takt, `src/__tests__/engangskode.test.ts` prøver
databasedelen, `src/__tests__/innlogging.test.tsx` innloggingssiden og
øktlagringen, og `src/__tests__/oktgrense.test.tsx` utloggingen ved grensen.
I det lokale testmiljøet prøver `src/__tests__/qa/engangskodeflyt.ts` hele
flyten mot ekte Auth og Mailpit, `src/__tests__/qa/oppsettflyt.ts`
førstegangsoppsettet gjennom de ekte Edge-funksjonene (i en lokal Deno,
`scripts/lokale-edgefunksjoner.ts`), `src/__tests__/qa/overforingflyt.ts`
overgangen til OUS-adresser og tilbakeføringen, og
`src/__tests__/qa/innloggingnettleser.ts` siden, «Hold meg innlogget» og
grensen i en ekte nettleser på PC og mobil.

## Modusene

Innloggingsmodusen er én rad i `intern.innloggingsmodus`. Den endres bare med
en migrasjon, og hver endring føres i tilgangsloggen. Innloggingssiden leser
den med `public.innloggingsmodus()`.

| Modus | Innloggingssiden | Passord i Supabase |
| --- | --- | --- |
| `passord` | Brukernavn og passord, som før (eller e-postadressen, når kontoen har fått en) | Virker |
| `overgang` | Engangskode først, med en vei til passordet: med brukernavnet eller e-postadressen | Virker |
| `kode` | Bare engangskode | Avvist for mennesker, også for økter som alt finnes |

## Koden

Supabases innebygde engangskoder: `signInWithOtp({ email, options: {
shouldCreateUser: false } })` sender koden, `verifyOtp({ email, token, type:
'email' })` bytter den mot en økt. Nanomol lager eller lagrer ingen koder selv.

- **Åtte sifre, ti minutter, én gang.** Supabase lagrer bare en hash av koden,
  og den er brukt opp når den har virket. En ny kode gjør den forrige ugyldig.
- **Ny kode etter 60 sekunder** til samme adresse (`smtp_max_frequency`).
- **Begrensninger per IP-adresse:** 30 forespørsler om kode og 30
  kodeforsøk per fem minutter. OUS-brukerne deler én utgående adresse, så
  grensene gjelder hele sykehuset samlet; de er satt med god margin for
  fagmiljøets størrelse. Hele prosjektet kan sende 30 e-poster i timen.
  Med åtte sifre og 30 forsøk per fem minutter per adresse er sjansen for å
  gjette en kode i løpet av levetiden under 1 av 1 000 000 per IP-adresse.
- **E-posten** sendes fra `Nanomol <noreply@AVSENDERDOMENE>` gjennom Resend
  (SMTP, domenet verifisert med SPF og DKIM, sporing av åpning og klikk av).
  Se «Avsenderen» under for hvilket domene som brukes nå.
  Malen viser bare koden, med levetiden, og ingen lenke. Den brukes for alle
  e-posttypene Auth kan sende, også dem appen aldri ber om, så ingen e-post
  fra Nanomol noen gang har en lenke.

## Avsenderen

Navnet er alltid «Nanomol». Domenet står i `AVSENDERDOMENE`
(`supabase/functions/_delt/engangskode.ts`).

- **Fra 07.12.2026: `slaids.no`, midlertidig** (Peder). Den første koden til
  en OUS-adresse kom aldri fram: e-posttjeneren til OUS (Sykehuspartner)
  avviste den som midlertidig feil, fordi `nanomol.no` ble registrert
  05.12.2026 og helt nye domener stoppes. `slaids.no` er Peders eldre domene,
  verifisert i Resend og i bruk fra før.
- **Tilbake til `nanomol.no`** når OUS slipper det gjennom: sett
  `AVSENDERDOMENE`, lag en Resend-nøkkel med bare sendetilgang for det
  domenet og legg den inn med
  `RESEND_SMTP_NOKKEL=… npm run auth:innstillinger -- --bruk --smtp-nokkel`.
  Hver nøkkel gjelder bare ett domene, så nøkkel og domene byttes sammen.
  Send en prøvekode til en OUS-adresse først, gjerne med Resend direkte.

## Kroken

`public.tilgangstoken_hook` er Supabases «Custom Access Token»-krok, som
finnes på gratisabonnementet. Auth kaller den hver gang et tilgangstoken
lages: ved innlogging og ved hver fornyelse (omtrent hver time). Den får
`authentication_method` og kravene i tokenet, med `amr`: måtene økten ble
startet på. En engangskode gir alltid `otp`, passord gir `password`.

- I modus `kode` avviser kroken et token når økten er startet med passord,
  for alle utenom de tekniske kontoene. Det gjelder også en gammel økt som
  fornyes, så ingen passordøkt overlever overgangen mer enn en time.
- Bare passord (`password`), engangskode (`otp`), tilgangsnøkkel
  (`passkey`, bare for dem piloten gjelder, også ved fornyelse; se
  [tilgangsnokler.md](tilgangsnokler.md)) og fornyelse
  (`token_refresh`) gir et token. Lenker og PKCE-innløsning (`magiclink`,
  `recovery`, `invite`, `email_change` og andre) avvises, også som direkte
  kall mot Auth-API-et. Appen bruker ingen av dem.
- En engangskode gir et token bare når den samme transaksjonen har brukt
  opp en kode som fortsatt fantes (se [Koder og
  adresseendring](#koder-og-adresseendring)).
- Er adressen i tokenet ikke lenger kontoens, avviser kroken det, etter å
  ha ventet på en adresseendring som er i gang.
- Første gang en kode virker, føres det inn at postkassen er bekreftet
  (`intern.epostbekreftelser`). Bekreftelsen gjelder bare den adressen.
- Ellers endrer den ingenting.

Kroken slås på etter at grunnlaget er rullet ut
(`npm run auth:innstillinger -- --bruk --krok`). I modus `passord` slipper
passord, kode og fornyelse gjennom så lenge adressen stemmer, også
passordøktene som finnes og System Bot; det kontrolleres rett etter at den
er slått på. Adresser endres
ikke i produksjonen før kroken er på.

«Password Verification Attempt»-kroken, som kunne stoppet passordet før det
kontrolleres, finnes bare på Team-abonnementet, og trengs ikke.

## Koder og adresseendring

Kontrakten: **ingen ny økt og ingen bekreftelse av en postkasse på grunnlag
av en kode til en adresse kontoen ikke lenger har.** Supabase Auth (v2.197
lokalt, v2.199 i produksjonen, `internal/api/verify.go` og `mail.go`) leser
kontoen uten lås før den sjekker eller sender en kode, og en kode lagres som
en hash av adressen og koden i `auth.users` og i `auth.one_time_tokens`
(med adressen i `relates_to`). Derfor holdes kontrakten i databasen, under
den samme låsen som adresseendringen (`intern.sett_epost` låser kontoens rad
til transaksjonen er ferdig):

| Tilfelle | Hva som stopper det |
|---|---|
| En kode sendt før endringen, brukt etterpå | Endringen trekker tilbake alle ubrukte koder (`intern.trekk_tilbake_koder`) |
| En kode som sjekkes mens adressen endres: Auth har lest den gamle koden, venter på låsen og leser så kontoen på nytt med den nye adressen | Når Auth bruker opp koden, er den allerede tømt. Bare en kode som fortsatt fantes og var sendt før transaksjonen begynte, merker transaksjonen (`intern.merk_brukt_kode`), og kroken krever merket for `otp` |
| En kode som sendes mens adressen endres: Auth har sendt e-posten og venter med å lagre koden | Koden lagres bare for kontoens gjeldende adresse (`intern.vokt_ny_kode` på `auth.one_time_tokens`); ellers feiler utsendelsen, og koden i e-posten finnes ikke |
| En påbegynt PKCE-innlogging (lenken som direkte kall, innløst senere) | Kroken avviser PKCE-innløsning (`magiclink` og de andre), og endringen sletter `auth.flow_state` for kontoen |

Prøvd med Auths egne steg i samme rekkefølge på ekte Postgres
(`src/__tests__/engangskode.samtidighet.test.ts`) og mot ekte lokal Auth
med en adresseendring som holdes åpen (`src/__tests__/qa/engangskodeflyt.ts`,
punkt 8).

**Avhengighet av Auth-versjonen.** Merket for en brukt kode bygger på at
Auth tømmer kolonnen med koden eller sletter raden i `one_time_tokens` i
den samme transaksjonen som lager økten. Supabase oppgraderer Auth selv.
Endres dette, avviser kroken innlogging med kode (den låser ikke opp noe),
og det merkes med en gang. Da slås kroken av (se «Tilbakeføring» under), og
den lokale ende-til-ende-kontrollen kjøres mot den nye versjonen før kroken
tilpasses.

## Vakten

`intern.vokt_auth_bruker` på `auth.users`:

- **Ny e-postadresse** godtas bare når databasen selv har slått den på for
  akkurat den kontoen i transaksjonen (`intern.sett_epost`). En bruker kan
  dermed ikke bytte adresse mot Auth-API-et (`PUT /auth/v1/user`), og en
  administrator ikke med den hemmelige nøkkelen eller fra Supabase-dashbordet.
- **Passord** kan i modus `kode` ikke settes for en menneskelig konto: ikke av
  brukeren selv, ikke av en administrator og ikke når kontoen opprettes (en ny konto
  blir til uten passordet Auth ellers gir den).

Den kjøres bare når en av de voktede kolonnene endres, ikke ved hver
innlogging.

## Passordet avvikles i Supabase, ikke bare i appen

Det som er undersøkt (Supabase Auth-koden og innstillingene, 06.12.2026):

| Vei | Hva som stopper den |
| --- | --- |
| Innlogging med passord direkte mot Auth-API-et | Kroken avviser tokenet |
| Et gammelt passord, eller en økt fra før overgangen | Kroken, også ved fornyelse; passordene slettes etter stabiliseringen |
| Nytt passord utenom appen (`PUT /auth/v1/user`, Admin-API, dashbordet) | Vakten |
| «Glemt passord» (`/auth/v1/recover`) | Gir bare en kode til postkassen, og en økt av typen `otp`: det samme som innloggingen. Passord kan fortsatt ikke settes |
| Ny e-postadresse utenom appen | Vakten |
| Registrering | Stengt i Auth, og triggeren på nye kontoer krever en reservasjon fra adminveien |

## Kartlegging av registrerte adresser

Appen svarer det samme enten adressen har en konto eller ikke. Supabase gjør
det ikke: `signInWithOtp` med `shouldCreateUser: false` gir en feil for en
ukjent adresse, og det kan leses av den som kaller Auth-API-et direkte. Det
er en kjent egenskap ved Supabase og kan ikke stenges på gratisabonnementet
uten en captcha. Begrensningen per IP-adresse holder det til 30 adresser per
fem minutter. Kontoene er ingen hemmelighet blant kollegene, og ingen
adresse gir tilgang uten koden. Står som rest-risiko; en captcha
(Cloudflare Turnstile, gratis) kan legges til senere om det trengs.

## Tekniske kontoer og automatikken

`intern.tekniske_kontoer` er kontoene som ikke er mennesker og fortsatt
logger inn med passord. Hver rad har formålet skrevet ned, og nye føres inn
med en migrasjon. I dag bare System Bot (`systembot`), som GitHub Actions
bruker for kurateringskøen, kuratorjobbenes funksjonstest og verktøyenes
kildeovervåking (`src/kuratorjobb/testbruker.ts`). Å stå der gir ingen
myndighet.

| Hva | Hvordan det logger inn | Etter overgangen |
| --- | --- | --- |
| GitHub Actions (systembot) | Passord | Som før |
| Kurateringsagentene | Agentnøkler mot `/api`, ikke Auth | Som før |
| Synkroniseringene og driftsjobbene | Hemmelig nøkkel eller Management API | Som før |
| Det lokale testmiljøet | Syntetiske kontoer med passord | Tilpasses i aktiveringen (trinn 5): koden hentes fra Mailpit |
| `npm run bootstrap:admin` | Oppretter den første administratoren | Med `BOOTSTRAP_ADMIN_EMAIL`, uten passord |
| Edge-funksjonene | `opprett-bruker`, `fullfor-oppsett` og `nytt-passord` følger modusen og innloggingen | Nye kontoer uten passord i `overgang` og `kode`; midlertidig passord og eget passord i oppsettet så lenge passordet virker (se «Førstegangsoppsettet»); `nytt-passord` avviser i `kode` |
| Testene (`npm test`) | Postgres i minnet | Som før |

Syntetiske testkontoer i produksjonen (i dag én, i Sandkasse) får ingen
OUS-adresse. De står uten innlogging til en systemarkitekt gir dem en adresse.

## Endring av e-postadressen

`public.endre_epost(bruker, epost)`, fra «Brukere» i appen. Den som kan gi en
konto nytt passord i dag, kan gi den ny adresse, og ingen andre
(`intern.kontoavslag`, handlingen `epost`): systemarkitektene for alle utenom
systemarkitekter, en lokal administrator bare for vanlige brukere i egne
fagmiljøer, ingen for seg selv. Endringen tar den felles låsen og føres i
tilgangsloggen med gammel og ny adresse og hvem som gjorde det. I samme
transaksjon:

- **trekkes alle kodene tilbake** som er sendt til kontoen og ikke brukt
  (`intern.trekk_tilbake_koder`, som `ClearAllPendingTokens` i Supabase
  Auth): kolonnene i `auth.users` og radene i `auth.one_time_tokens`. Auth
  kan slå opp en kode uten å se på adressen, så dette er det som hindrer at
  en kode til den gamle postkassen virker etterpå;
- **slettes øktene** til kontoen, så ingen av dem kan fornyes;
- **fjernes bekreftelsen**: den nye postkassen bekreftes først når en kode
  til den virker.

Lagres den samme adressen på nytt, skjer ingenting av dette, og svaret sier
at adressen fortsatt er bekreftet.

**Hva utloggingen ikke gjør.** Et tilgangstoken som alt er utstedt, gjelder
til det utløper: inntil én time (`jwt_exp` = 3600 sekunder i Auth). Verken
databasen eller veggen foran klinisk-pakken (`middleware.ts`, som bare
kontrollerer signaturen og utløpstiden) sjekker at økten fortsatt finnes.
En enhet som var logget inn, kan altså lese og skrive som før i inntil en
time etter adresseendringen, men får ikke et nytt token
(`src/__tests__/qa/engangskodeflyt.ts`, punkt 7).

**Ved en kompromittert postkasse eller konto** er adresseendringen ikke nok
alene. Det som stopper tilgangen med en gang, er å avslutte kontoens
medlemskap («Brukere», eller sperren i P3, docs/fagmiljoer.md): databasen
krever et aktivt medlemskap ved hvert kall, også med et gyldig token. Gi
deretter kontoen ny adresse. Gjenopprett medlemskapet tidligst **en time
etter adresseendringen**: et tilgangstoken som var utstedt før, gjelder i
inntil en time, og ville ellers fått tilgangen tilbake med medlemskapet. Om resttiden på inntil en time skal kortes ned (et kortere
`jwt_exp`, eller en kontroll av økten i databasen), avgjøres sammen med
aktiveringen.

### Når ingen kan logge inn (nødprosedyren)

Når en systemarkitekt har mistet postkassen sin, eller ingen med myndighet
kan logge inn: i Supabase-dashbordet, SQL-editoren (prosjektet `nanomol`),
kjøres

```sql
select intern.nodendre_epost('<brukernavn>', '<ny adresse>', '<grunn>');
```

Funksjonen kan bare kjøres av databasens eier, ikke fra appen eller
Edge-funksjonene. Den gjør det samme som over, med grunnen i tilgangsloggen.
Mister alle systemarkitektene tilgangen, gjelder i tillegg «Om alle
administratorene blir borte» i [brukere.md](brukere.md).

## Auth-innstillingene

`npm run auth:innstillinger` sammenligner produksjonen med
`src/drift/authInnstillinger.ts` og sier hva som avviker. `-- --bruk` legger
dem inn, `-- --bruk --krok` også kroken (bare når funksjonen finnes i
databasen), og `-- --bruk --smtp-nokkel` SMTP-nøkkelen fra miljøvariabelen
`RESEND_SMTP_NOKKEL`. Trenger `SUPABASE_ACCESS_TOKEN`.

**Hemmeligheter:** Resend-nøkkelen i Auth kan bare sende, og bare fra
domenet i `AVSENDERDOMENE` (se «Avsenderen»). Den står bare i Supabase og hos
Resend, aldri i repoet, loggene eller samtalene, og leses aldri tilbake. Skal
den byttes: lag en ny i Resend med bare sendetilgang for det domenet, legg den
inn med `--smtp-nokkel`, og slett den gamle. Byttes domenet, byttes nøkkelen i
samme kjøring.

Lagt inn i produksjonen 06.12.2026: alt unntatt kroken.

## Førstegangsoppsettet

Om brukeren velger et passord i førstegangsoppsettet, avgjøres av hvordan
hen logget inn (`amr` i tilgangstokenet), ikke bare av modusen
(`oppsettMedPassord` i `supabase/functions/_delt/engangskode.ts`, brukt av
både siden og `fullfor-oppsett`):

| Innlogget med | Modus | Oppsettet |
| --- | --- | --- |
| Midlertidig passord | `passord`, `overgang` | Velger eget passord, som er reserveveien inn så lenge passordet virker. Auth avslutter da alle øktene; serveren sier hvilken adresse kontoen har nå, og appen logger inn på nytt med den (ikke med adressen brukernavnet gir) |
| Engangskode | alle | Bare navn og bilde. Passordet byttes ikke, så øktene som ble startet med kode, står. Et midlertidig passord fra en administrator fjernes rett i databasen (`public.kontooperasjon_fjern_midlertidig_passord`, bare for Edge-funksjonene), og øktene som ble startet med det (metoden `password` i `auth.mfa_amr_claims`), slettes, så ingen som logget inn med passordet først, kan fornye sin; Admin-API-et ville også avsluttet økten brukeren står i. Et tilgangstoken som alt er utstedt til en slik økt, gjelder til det går ut (høyst en time, `jwt_exp`) |

Overskriften følger det samme: «Velg ditt eget passord» bare når passordet
velges. Til databasen har bekreftet modusen, vises ingen passordfelt og
ingenting kan lagres.

**Reserveveien i overgangen.** Så lenge passordet virker (`passord` og
`overgang`), kan en administrator gi et midlertidig passord som før
(`nytt-passord`): det er veien inn for den som ikke når jobbpostkassen.
Brukeren logger inn med e-postadressen (eller brukernavnet, for en konto som
ennå ikke har fått adresse) og passordet, og velger sitt eget i oppsettet.
Nye kontoer i `overgang` får ikke passord; de kan få et midlertidig ved
behov. I `kode` finnes ingen av delene.

## Hold meg innlogget

Avkrysningsboksen «Hold meg innlogget på denne enheten» står ikke avkrysset,
og står i første steg, før koden: koden sendes inn av seg selv når den er
skrevet (eller fylt inn fra e-posten), så valget må være tatt før.

- **Avkrysset:** økten lagres i en varig informasjonskapsel og fornyes så
  lenge appen brukes, også i installert app.
- **Ikke avkrysset:** økten lagres i en kapsel som forsvinner når
  nettleseren (eller den installerte appen) lukkes, og den avsluttes på
  enheten senest når tolv timer er gått.
- **Logg ut** avslutter økten på denne enheten, også i Supabase når nettet
  svarer. Appen låses med én gang og viser «Logger ut» til alt er ryddet
  (tilgangen `avslutter` i `src/domain/tilgang.ts`); først da kommer
  innloggingen, så en ny innlogging ikke kan slettes av den gamle
  utloggingen. Ventingen har en grense: utloggingskallet avbrytes etter
  `UTLOGGING_MAKS_MS` (`begrensUtlogging`), og etter høyst det dobbelte
  glemmes økten på enheten uansett.
- **Nettleserens lager** (`src/auth/mellomlager.ts`, søket og forsiden)
  tømmes ved utlogging, og også når appen åpnes uten økt, så det som ble
  lagret under en økt som sluttet uten utlogging (nettleseren lukket en økt
  som ikke skulle huskes), ikke blir liggende. Forsiden legger bare noe der
  når økten huskes (`forsidelager`, docs/forside.md «Ved oppstart»).

Slik er det gjort (`src/auth/oktlagring.ts`): økten ligger i kapsler, fordi
innloggingsveggen må se den. Supabase gir dem alltid 400 dagers levetid, så
klienten skriver dem selv (`cookies.setAll`). Valget lagres i kapselen
`nanomol-husk` før koden eller passordet sendes: `1` gir varige kapsler, `0`
kapsler uten utløpstid og starttiden i `nanomol-innlogget`. En økt fra før
valget fantes (ingen `nanomol-husk`) regnes som husket, så ingen logges ut av
endringen. Utlogging gjelder bare denne enheten (`signOut({ scope: 'local' })`).

**Tolvtimersgrensen er en lås på enheten, ikke en grense i Supabase.** Free
har ingen tidsgrense for økter; en økt står hos Auth til den logges ut.
Låsen på enheten:

- **Ingen fornyelse forbi grensen.** Klientens `fetch` svarer selv på en
  fornyelse etter grensen, med det Auth svarer for en ukjent økt
  (`laasFornyelse`), så Supabase-klienten sletter økten. Det gjelder uansett
  hvem som ber om fornyelsen, og om nettet svarer.
- **Utlogging som en vanlig**, med varslene på enheten først
  (`avsluttVarslerVedUtlogging`, også på en delt PC), så `signOut`, og til
  slutt slettes øktkapslene direkte (`glemOktenPaEnheten`), fordi `signOut`
  lar økten stå når Auth ikke kan nås. Appen låses med én gang og viser
  «Logger ut» til dette er ferdig, med den samme grensen for ventingen som
  ved «Logg ut». Kontoen til varslene leses fra kapslene når økten ikke er
  lastet (`lagretBruker`), uten nett.
- **Når:** ved oppstart, før appen vises; i en åpen app med en tidtaker satt
  til grensen; og når fanen kommer fram igjen og hvert femte minutt, fordi
  nettleseren kan utsette tidtakeren i en fane som ligger i bakgrunnen. Har
  tidtakeren blitt utsatt, er appen likevel låst for ny fornyelse, og den
  logges ut i det fanen vises.
- **Sene hendelser:** en hendelse fra Auth med en økt forbi grensen (en
  fornyelse som var på vei) slippes ikke inn; den logger ut igjen.

Det som står igjen hos Auth: når `signOut` ikke nådde fram (nettfeil), står
økten der til en administrator avslutter øktene (ny adresse, nytt passord
eller avsluttet medlemskap), men den finnes ikke lenger på enheten, og ingen
kan bruke den derfra. En økt ingen har brukt på 90 døgn (`intern.okt_inaktiv_frist`),
slettes av den nattlige lagringstidsjobben (`intern.rydd_okter`, #1286); den som
ikke har åpnet appen på så lenge, logger inn på nytt.
Er nettleseren lukket uten at appen var åpen, skjer ingenting før neste
gang appen startes: da avsluttes økten før noe vises. Noen nettlesere
gjenoppretter øktkapsler når de startes igjen («Fortsett der du slapp» i
Chrome og Edge, Firefox' øktgjenoppretting), og mobilnettlesere og
installerte apper lukkes sjelden helt; kapselen uten utløpstid overlever da,
men grensen gjelder likevel, fordi starttiden overlever med den.

## Overgangen

Hvert trinn er en egen PR til uavhengig kontroll.

1. **Grunnlaget** (denne): databasen, Auth-innstillingene, malen og
   avsenderen. Ingenting endres for brukerne. Etter utrullingen slås kroken på
   (`npm run auth:innstillinger -- --bruk --krok`); i modus `passord` fører
   den bare inn bekreftelser.
2. **Innloggingssiden og brukeradministrasjonen:** e-post og kode, «Hold meg
   innlogget», opprettelse med e-postadresse, endring av adresse og
   oppstartsskriptet. Alt følger modusen: i modus `passord` er det som før,
   bortsett fra «Hold meg innlogget». I `overgang` kommer koden først, med
   passordet som en knapp ved siden av; midlertidige passord og passordsteget
   i førstegangsoppsettet står som reservevei (se «Førstegangsoppsettet»).
3. **Overføringen** (`20261206100000_epostoverforing.sql`, kjørt bare i
   produksjonen av `20261206100100_ous_adresser.sql`): hver reelle konto får
   `brukernavn@ous-hf.no` på den samme kontoen, og modusen settes til
   `overgang`. Reelle medlemmer er kontoer med den interne adressen og minst
   ett medlemskap (også avsluttet) i et fagmiljø som ikke er testmiljø;
   tekniske kontoer og syntetiske kontoer som bare er med i testmiljøer,
   holdes utenfor. `intern.epostoverforing_plan()` viser hvem og hva, og
   overføringen stopper uten å endre noe ved ett avvik: en intern adresse
   som ikke svarer til brukernavnet, en ugyldig adresse, en adresseendring
   som venter, en adresse i bruk eller reservert. Ingen logges ut. Den gamle
   adressen står i `intern.epostoverforinger`. Brukernavnet og passordet
   virker som før: passordinnloggingen prøver den interne adressen til
   brukernavnet og deretter OUS-adressen det gir (`passordadresser` i
   `src/auth/api.ts`), og går bare videre når Auth svarer at adressen og
   passordet ikke stemmer. Prøvd i `src/__tests__/epostoverforing.test.ts`
   (databasen) og `src/__tests__/qa/overforingflyt.ts` (ekte Auth og
   Mailpit lokalt: en passordøkt fra før fornyes på den samme kontoen,
   passordet virker med brukernavnet og den nye adressen, koden virker, og
   tilbakeføringen avslutter kodeøkten).
4. **Mottakstesten:** Peder logger inn med kode fra sin OUS-postkasse, på
   PC og mobil, før noe stenges.
5. **Aktiveringen** (Peders ja): modusen settes til `kode`. Passordøktene
   avvises ved neste fornyelse, og alle logger inn med kode.
6. **Etter en stabiliseringsperiode:** passordene til menneskelige kontoer
   slettes, og passordveiene fjernes fra koden.

**Vedtak 06.12.2026 ([#736](https://github.com/peohol/nanomol/issues/736)):**
`overgang` består, med passordet som reservevei, til Peder har avklart
hvordan ansatte logger inn uten tilgang til jobbpostkassen (utenfor OUS,
eller uten ekstern arbeidsflate), og han har sagt uttrykkelig ja til å
avvikle passordet. Trinn 5 og 6 venter til da. Svaret som skal prøves først,
er tilgangsnøkler (passkeys): en avgrenset pilot for systemarkitektene, med
jobbpostkassen som reserve og administrativ kontaktadresse, i en egen
plan og PR etter overgangen; ingen generell aktivering før Peder har godkjent
resultatet. Piloten ble slått på 07.12.2026, og Peder åpnet tilgangsnøklene
og innloggingen med mobilen for alle medarbeiderne 08.12.2026 (#779,
[tilgangsnokler.md](tilgangsnokler.md)); passordet består som før. Privat e-post, SMS og andre ekstra innloggingsveier innføres ikke
nå, og vurderes først etter piloten. Sikkerhetsportene over (kroken, vakten,
mottakstesten og Peders ja) gjelder uendret.

**Tilbakeføring:** modusen settes tilbake til `overgang` eller `passord` med
en migrasjon, og passordene virker igjen frem til trinn 6. Haster det, slås
kroken av i Auth (`hook_custom_access_token_enabled = false`), som virker med
en gang. Adressene føres tilbake med en migrasjon (eller i SQL-editoren):

```sql
select intern.tilbakefor_ous_adresser('<grunn>');
```

Den gir hver overført konto som har et passord, den interne adressen igjen,
og avslutter øktene som ble startet med kode (den som logget inn med
OUS-adressen, kan ikke fornye økten etterpå; passordøktene står). Et
tilgangstoken som alt er utstedt, gjelder til det går ut, høyst en time
(`jwt_exp`). Den stenger ingen ute:

- En overført konto **uten passord** (fjernet i førstegangsoppsettet etter
  kode) beholder OUS-adressen og kan fortsatt logge inn med kode.
- Modusen settes bare til `passord` når ingen menneskelig konto med ekte
  adresse mangler passord (også nye kontoer opprettet i `overgang`); ellers
  står den i `overgang`.
- En konto som en administrator har gitt en annen adresse siden, står.

Svaret sier hvor mange som ble ført tilbake (`tilbakefort`), sto
(`endret_siden`, `uten_passord`) og hvor mange som bare har kode
(`bare_kode`), og hvilken modus som gjelder. **Nødprosedyren** for en konto
som ble stående: en administrator gir den et midlertidig passord i
brukerlista, og tilbakeføringen kjøres igjen. Et passord som er fjernet, kan
ikke gjenopprettes; bare erstattes.
