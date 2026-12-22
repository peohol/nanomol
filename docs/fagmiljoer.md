# Fagmiljøer, medlemskap og systemroller

Leses når noe som har med fagmiljøer, medlemskap, systemarkitekter, lokale
administratorer eller tilgangsloggen skal endres. Planen og begrunnelsene står
i `docs/ousfar-nasjonal-p0-kartlegging.md` (§5–8); brukersystemet ellers i
`docs/brukere.md`.

## Status

P1.1 har lagt grunnmuren: tabellene, vaktene og dagens kontoer fordelt på to
fagmiljøer. P1.2a bruker dem for det første: **myndigheten over andres
kontoer** (nytt passord og adminrolle, under). P4a har gitt hvert objekt i
faginnholdet en rekkevidde, felles eller lokal
([Rekkevidden](#rekkevidden-ressursomfang)). P2.0 krever **aktivt
medlemskap** for alt ([Aktivt medlemskap](#aktivt-medlemskap)). P2a lar
rekkevidden styre **faginnholdet og fortolkningsressursene**: lokalt innhold
leses bare i fagmiljøet det hører til, og utkast og endringer krever
endringsrett til objektet
([Faginnholdet etter rekkevidden](#faginnholdet-etter-rekkevidden)). P2b
avgrenser diskusjonene, varslene og lenkene per fagmiljø
([Samhandlingen](#samhandlingen)). P2c har gjort det for profilene og
profilbildene ([Profiler og profilbilder](#profiler-og-profilbilder)). P2d har
gjort stoffregisteret, administrasjonen og datakildene til
**systemrettigheter**: den gamle adminrollen gir dem ikke lenger
([Systemrettighetene](#systemrettighetene)). P4b gir **fortolkningen nøkler
og oppslag per fagmiljø**: hvert fagmiljø får bare sine egne regler, og et
fagmiljø uten egne regler får en tydelig stopp
([Fortolkningen per fagmiljø](#fortolkningen-per-fagmiljø)). P3 lar
systemarkitektene og de lokale administratorene **administrere
medlemskapene**, og sperrer en konto i Auth når det siste aktive medlemskapet
avsluttes ([Medlemskap og kontosperring](#medlemskap-og-kontosperring)); nye
brukere **opprettes direkte i fagmiljøet** den som oppretter, administrerer
([Opprettelse av brukere](#opprettelse-av-brukere)). P4c
har flyttet **analyttkatalogen** — kodene, metodene, måleområdene,
søkeordene, modulene og koblingene til stoffene — og EtG/EtS-tekstene fra
klientpakken til databasen per fagmiljø
([Analyttkatalogen per fagmiljø](#analyttkatalogen-per-fagmiljø)). P6 gir
**gruppene**: grupper i ett fagmiljø og på tvers, med egne diskusjoner bare
medlemmene ser ([Gruppene](#gruppene)). #598 gir **funksjonsbrytere per
fagmiljø** og **testmiljøer**
([Funksjonsbrytere per fagmiljø](#funksjonsbrytere-per-fagmiljø)). Alle bygger på de felles hjelperne
([Hjelperne](#hjelperne-for-tilgang-per-fagmiljø)).

## Fagmiljøene

| Nøkkel | Navn | Standard | Åpent for medlemmer |
| --- | --- | --- | --- |
| `ous-klinisk-farmakologi` | OUS Klinisk farmakologi | Ja | Ja |
| `ous-rettstoksikologi` | OUS Rettstoksikologi | Nei | Ja, fra startporten S2 (`20261115040000_s2_apne_rettstoksikologi.sql`, etter Peders godkjenning) |
| `sandkasse` | Sandkasse | Nei | Ja, for testbrukere (`20261118073100_sandkasse.sql`, etter Peders godkjenning; [Sandkassen](#sandkassen)) |

Alle nåværende fortolkningssystemer hører til OUS Klinisk farmakologi
(beslutning D1). OUS Rettstoksikologi har ingen fortolkningsregler.

- **Standard** er fagmiljøet en ny konto får som primærmedlemskap når den
  opprettes uten et fagmiljø (oppstartsskriptet, en eldre versjon av appen);
  ellers velger den som oppretter, et fagmiljø hen administrerer
  ([Opprettelse av brukere](#opprettelse-av-brukere)). Nøyaktig ett fagmiljø er
  standard, og det må være aktivt og åpent.
- **Åpent for medlemmer** (`apent_for_medlemmer`) avgjør om andre enn
  systemarkitektene kan få et gjeldende medlemskap. Bare standarden var åpen
  inntil startporten S2 var passert (§6.3 i P0-rapporten); et fagmiljø åpnes
  bare i en egen, godkjent migrasjon, slik OUS Rettstoksikologi ble åpnet. Kontrollen før S2 står i
  `docs/s2-kontrollrapport.md`, med den samlede tilgangsmatrisen A↔B
  (`src/__tests__/s2tilgang.test.ts`). Databasen nekter å åpne et fagmiljø uten
  at innstillingen `ousfar.startport` i samme transaksjon navngir det
  (`20261115003000_startportvern.sql`; i testene `apneFagmiljo` og
  `startportSql`), og en migrasjon som gir slippet eller endrer vernet, stoppes
  i CI og før utrullingen til den har Peders godkjenningsmerke
  (`docs/migrasjoner.md`).
- **Ikonet** (`ikon`) er navnet på et ikon i appens ikonregister
  (`src/components/ikon/register.ts`), og vises ved fagmiljøet i appen, som i
  valget av fagmiljø i kontomenyen. Standarden er prøverørene
  (`laboratorium`), som appen også viser for et navn den ikke kjenner
  (`20261118073000_fagmiljoikon.sql`; `intern.fagmiljoreferanse` gir det videre).

### Sandkassen

Sandkasse (`20261118073100_sandkasse.sql`, 18.11.2026, etter Peders ønske) er
et fagmiljø der systemarkitektene prøver ut funksjoner uten at det synes i de
virkelige fagmiljøene. `peohol` og `maxhag` er medlemmer og lokale
administratorer der; primærmedlemskapene deres er uendret. Det er åpnet for
medlemmer gjennom startporten, etter Peders valg 18.11.2026, slik at
administratorene kan opprette testbrukere der og prøve appen slik vanlige
brukere ser den. Ikonet er en sandkasse med spade (`sandkasse`).

Sandkassen er et vanlig fagmiljø, så skillet er det samme som mellom alle
fagmiljøer (`src/__tests__/s2tilgang.test.ts`, `src/__tests__/sandkasse.test.ts`):

- **Bare i sandkassen:** fortolkningen og analyttkatalogen (den har ingen
  regler ennå, så fortolkningen gir den tydelige stoppen), diskusjonsrommet
  på fortolkningssidene, gruppene i Sandkasse med diskusjonene, idéene,
  oppgavene og chatten deres, varslene om alt dette, og medlemslista.
  Fagmiljøets navn og ikon ser bare medlemmene.
- **Testbrukere** opprettet i Sandkasse er vanlige kontoer: de leser det
  felles innholdet som alle andre, og det de skriver i det felles, ser alle.
- **System Bot** (`systembot`), den tekniske kontoen automatikken i GitHub
  Actions leser appen med, har Sandkasse som eneste fagmiljø, så den ikke
  fremstår som medarbeider i et virkelig fagmiljø
  (`20261203131900_systembot.sql`, #698; `docs/kuratorjobber.md`). Den
  feilaktige medarbeiderregistreringen den fikk i personalkalenderen i OUS
  Klinisk farmakologi da piloten startet, er fjernet i samme migrasjon.
- **Felles for alle, også fra sandkassen:** fagsidene og stoffregisteret med
  diskusjonene sine, de felles idéene (D8) og grupper på tvers. Det som
  skrives der, ser alle, uansett hvilket fagmiljø man arbeider i.

Migrasjonen kjøres bare i produksjonen (kontoene finnes bare der) og tåler at
fagmiljøet alt er opprettet i appen. Den arkiveres, ikke slettes, med en ny
migrasjon.

## Tabellene

| Tabell | Hva |
| --- | --- |
| `fagmiljoer` | Fagmiljøene, med ikonet (`ikon`). Arkiveres (`status`), slettes aldri. `nokkel` står fast |
| `medlemskap` | Hvem som tilhører hvor: `status` (`aktiv`, `invitert`, `deaktivert`), `primaer`, `fra`/`til`. Høyst ett aktivt primærmedlemskap per konto og ett gjeldende per fagmiljø |
| `systemroller` | Systemarkitektene, knyttet til konto-ID-en. Tilbakekalles med `tilbakekalt_kl` |
| `fagmiljoadministratorer` | Lokale administratorer. Aktiv så lenge `til` står tom |
| `tilgangslogg` | Hver endring i de fire tabellene over, i `ressursomfang` og i funksjonsbryterne (`funksjoner`, `funksjonsbrytere`, `funksjonsgodkjenninger`), med aktør, før og etter og begrunnelse |
| `ressursomfang` | Rekkevidden til hvert redigerbare objekt (P4a, under) |

Alle ligger i `public` med radsikkerhet på. Nettleseren kan bare lese sine
egne medlemskap og navnet på fagmiljøene den er aktivt medlem av; resten har
ingen rettigheter for `anon` eller `authenticated`. Det som skal skrive, går
server-side.

## Reglene databasen håndhever

1. En konto med aktive medlemskap har nøyaktig ett av dem som primært, og
   en konto uten har ingen (P3: da er den sperret, under). En ny konto får
   primærmedlemskapet i fagmiljøet den ble opprettet i, eller i
   standardfagmiljøet, med en gang (utløseren `profiles_standardmedlemskap`).
2. En aktiv lokal administrator har aktivt medlemskap i samme fagmiljø.
3. Et aktivt fagmiljø mister aldri sin siste aktive administrator, og et
   fagmiljø som opprettes eller gjenåpnes, må få en i samme transaksjon.
4. Den siste systemarkitekten kan ikke tilbakekalles.
5. Nøyaktig ett fagmiljø er standard. Standarden kan byttes i én
   transaksjon, men aldri mangle, slik at nye kontoer uten oppgitt fagmiljø
   alltid får medlemskap.
6. Et gjeldende medlemskap krever et aktivt fagmiljø som er åpent for
   medlemmer, eller at brukeren er systemarkitekt (startporten S2).
7. Rader avsluttes, de slettes ikke. De forsvinner bare i kaskaden når selve
   kontoen slettes, slik at sletting av brukere virker som før; regel 3 og 4
   gjelder også da. Feltene som identifiserer en rad (bruker, fagmiljø,
   rolle, starttidspunkt, fagmiljøets nøkkel) kan ikke endres.
8. Tilgangsloggen kan verken endres, slettes eller tømmes.

Regel 1–5 kontrolleres når transaksjonen avsluttes (utsatte utløsere), slik at
en endring kan gjøres i flere steg. Regel 6–8 gjelder med en gang.

### Samtidige endringer

To transaksjoner som hver fjerner én av de to siste administratorene i et
fagmiljø, eller hver én av de to siste systemarkitektene, kunne begge ha sett
den andres rad som aktiv og sluppet gjennom. Derfor tar hver setning som endrer
`fagmiljoer`, `medlemskap`, `systemroller` eller `fagmiljoadministratorer`,
først én felles transaksjonslås (`intern.serialiser_tilgang()`, en
`pg_advisory_xact_lock`), og holder den til transaksjonen er ferdig. Endringer
i tilgangene skjer derfor én transaksjon om gangen; de er sjeldne, så ventingen
merkes ikke. Låsen tas før radene, slik at to transaksjoner ikke kan vente på
hverandre i ring.

Kontrollen av regel 1, 3 og 4 teller radene med `for share`:

- i `read committed` (standarden) ser den ventende transaksjonen den andres
  endring og stoppes av regelen (SQLSTATE `23514`);
- i `repeatable read` og strengere stoppes den med serialiseringsfeil
  (`40001`).

`src/__tests__/fagmiljoer.samtidighet.test.ts` viser dette med to egne
forbindelser mot ekte Postgres 17, i begge isolasjonsnivåene. Den kjører i CI
(Postgres 17 som tjeneste) og lokalt når `OUSFAR_POSTGRES_URL` er satt.

Hver endring føres i `tilgangslogg` av databasen selv. `aktor` er den
innloggede, eller tom for migrasjoner og server. En migrasjon eller et
serverkall oppgir begrunnelsen med
`set_config('ousfar.tilgangsgrunn', '<grunn>', true)`.

## Tilbakefyllingen av dagens kontoer

`supabase/migrations/20261113140100_fagmiljoer_tilbakefylling.sql` fordelte
kontoene som fantes, etter beslutningene D1 og D2:

- `maxhag` fikk primærmedlemskap i OUS Rettstoksikologi, alle andre i OUS
  Klinisk farmakologi;
- `peohol` og `maxhag` ble systemarkitekter;
- hver tidligere administrator ble lokal administrator i sitt eget fagmiljø,
  og `maxhag` lokal administrator i OUS Rettstoksikologi uansett tidligere
  rolle.

Den kjøres bare i produksjonen, siden den stopper uten kontoene `peohol` og
`maxhag`. Den kontrollerer sluttilstanden selv og skriver bare antall i
loggen. `src/__tests__/fagmiljoer.test.ts` kjører den mot syntetiske kontoer,
med `maxhag` både som tidligere administrator og som vanlig bruker.

En administrator som får `role = 'admin'` gjennom `sett-rolle`, blir lokal
administrator i sitt primære fagmiljø (P1.2a, over). Siden P3 utpeker
systemarkitektene lokale administratorer for seg
([Medlemskap og kontosperring](#medlemskap-og-kontosperring)).

## Myndighet over kontoer

`supabase/migrations/20261113203000_kontomyndighet.sql` (P1.2a) avgjør hvem som
kan gi nytt passord til og endre adminrollen til hvem. Edge-funksjonene
`nytt-passord` og `sett-rolle` kaller kontooperasjonene der med den innloggedes
ID fra JWT-en; nettleseren kan ikke kalle dem.

**Myndighetsnivået** til den det gjelder (`intern.myndighetsniva`): 3 for en
systemarkitekt, 2 for en administrator (lokal administrator hvor som helst,
eller den gamle rollen `admin`), 1 for alle andre. Alt som kan gi myndighet,
teller, så en konto aldri regnes lavere enn den er; en systemarkitekt er
beskyttet uansett `profiles.role`.

**Den som handler**, har myndighet som systemarkitekt, eller i fagmiljøene
vedkommende administrerer nå (`intern.administrerte_fagmiljoer`: aktiv
tildeling, aktivt medlemskap og aktivt fagmiljø). Den gamle rollen alene gir
ingen myndighet over andres kontoer, og den kreves heller ikke: den nye
modellen avgjør.

| | Nytt passord | Gi eller ta adminrollen |
| --- | --- | --- |
| Systemarkitekt | Alle unntatt systemarkitekter | Alle unntatt systemarkitekter |
| Lokal administrator | Vanlige brukere (nivå 1) som bare hører til fagmiljøer vedkommende administrerer, også inviterte medlemskap | Ingen |
| Andre | Ingen | Ingen |

I tillegg:

- Ingen kan gjøre noe av dette med sin egen konto.
- Rollen og den lokale administrasjonen er uavhengige
  (`20261115111500_adminrolle_uten_lokal_administrasjon.sql`): å gi eller ta
  rollen endrer bare `profiles.role`. Lokale administratorer utpekes og
  fjernes bare med `sett_fagmiljoadministrator`
  ([Medlemskap og kontosperring](#medlemskap-og-kontosperring)). Før fulgte
  den lokale administrasjonen i det primære fagmiljøet med rollen.
- En konto med midlertidig passord (ikke ferdig førstegangsoppsett) får ikke
  rollen. Passordet kan være kjent av den som laget det. (`PT409`)
- Den siste med adminrollen kan ikke miste den.
- Det brukerne merker av rollen i dag, er at verktøyene som er under
  utprøving, vises (`src/verktoy/synlighet.ts`). I brukerlista heter den
  derfor «tilgang til verktøyene» og merket «Verktøy». Forklaringen i menyen
  sier også at kontoen da regnes som nivå 2, så bare en systemarkitekt kan gi
  den nytt passord eller endre medlemskapet.
- To systemarkitekter kan ikke gi hverandre nytt passord. Har en
  systemarkitekt mistet passordet, settes det utenfra, som når alle
  administratorene er borte (`docs/brukere.md`).

**Det appen viser.** Brukerlista (`public.medlemsoversikt`, P3) gir for hver
konto hvilke av de to handlingene databasen tillater (`nytt_passord`,
`endre_rolle`). Den bygger på den samme avgjørelsen som operasjonene
(`intern.kontoavslag`), så knappene stemmer med det som går gjennom
(`kontomyndighet.test.ts`). Den første utgaven, `mine_kontohandlinger()`, er
fjernet (20.12.2026). En
systemarkitekt eller lokal administrator uten den gamle rollen får
adminmenyen med bare «Brukere», og en lokal administrator får aldri
rolleknappen. Knappene er et grensesnitt: operasjonene kontrollerer på nytt.
«Opprett bruker» følger myndigheten i fagmiljøet
([Opprettelse av brukere](#opprettelse-av-brukere)).

**Den første administratoren.** `npm run bootstrap:admin` og det lokale
testmiljøet bruker `kontooperasjon_forste_administrator`: adminrollen og lokal
tildeling i det primære fagmiljøet, og systemarkitekt hvis det ikke finnes
noen (en ny, tom database). I produksjonen finnes systemarkitektene, og ingen
blir det på den måten.

**Samtidighet.** Hver operasjon tar den felles låsen (`intern.las_tilgang`)
før kontrollen og holder den til endringen er gjort, og endringer av
`profiles.role` venter også på den. Operasjonene kjøres bare i `read
committed` (som data-API-et bruker), slik at kontrollen etter låsen ser det en
annen transaksjon nettopp lagret; i strengere isolasjon stoppes de (`25001`).

**Nytt passord** byttes i Auth, utenfor databasen, og går derfor i tre steg:
`kontooperasjon_klarer_passord` kontrollerer og reserverer kontoen
(`intern.passordreservasjoner`, med et merke for tilgangene til kontoen, siste
rad om den i tilgangsloggen, og en nøkkel), Edge-funksjonen bytter passordet,
og `kontooperasjon_fullfor_passord` kontrollerer på nytt og krever den samme
reservasjonen og uendret merke. Først da settes kontoen i førstegangsoppsett
og passordet gis ut. Er noe endret underveis, også om det er endret tilbake,
gis passordet ikke ut (`40001`), og kontoen står med et passord ingen kjenner
til noen med myndighet gir et nytt. Ingen uten myndighet kommer forbi første
steg.

Bare én tilbakestilling av en konto kan være i gang om gangen (`55P03` for
den andre); ellers kunne to administratorer skrevet hvert sitt passord til
Auth, og den ene fått utlevert et som alt var overskrevet. Feiler byttet eller
siste kontroll, frigir Edge-funksjonen reservasjonen
(`kontooperasjon_frigi_passord`); ellers er den ute etter ti minutter, lenger
enn en Edge-funksjon kan kjøre, og den gamle kan da ikke fullføres.

**Loggen.** Endringer av `profiles.role` føres i tilgangsloggen
(`profiles.update`), og hvert nytt passord som `passord.update`. Aktøren er
den innloggede, eller den et serverkall oppgir med
`set_config('ousfar.tilgangsaktor', …, true)`; den innloggede går alltid
foran.

`src/__tests__/kontomyndighet.test.ts` prøver tilfellene med et persongalleri
i begge fagmiljøene, og `fagmiljoer.samtidighet.test.ts` to samtidige
rollefjerninger mot ekte Postgres.

## Rekkevidden (`ressursomfang`)

Hvert objekt i `redigerbare_objekter` har nøyaktig én rad i `ressursomfang`:
`felles`, eller `fagmiljo` med fagmiljøet det hører til. (`gruppe` er
forberedt for P6, men avvist til gruppene finnes.) Klassifiseringen følger
P0-rapporten §3 og beslutningen D4 fra Nanomol Fag
([#374](https://github.com/peohol/ousfar/issues/374)), etter objekttypen, og
står i én regel, `intern.ressursomfang_for(objekt)`, som både
tilbakefyllingen og nye objekter bruker. Regelen har typens navn.

| Objekt | Rekkevidde |
| --- | --- |
| Fagside (`infoside`) | Felles |
| Kort og tekst på en fagside (`innholdselement`), også referanseområdene, TDM-kortene og tabellene over serumkonsentrasjoner | Felles |
| Referanse | Felles |
| Laboratorieanalytt | OUS Klinisk farmakologi |
| Intervallregelsett | OUS Klinisk farmakologi |
| Scenarioregelsett (rusmodulene) | OUS Klinisk farmakologi |
| Fortolkningskommentar, også THC-syretekstene | OUS Klinisk farmakologi |
| THC-syreregelsettet: kurvene, måleusikkerheten, sikkerhetsmarginene og grensene | OUS Klinisk farmakologi |

**D4 (#374).** Referanseområdene i «Viktige data» er felles og like for alle
fagmiljøer, uten lokal overstyring på fagsiden. Et fagmiljøs egne
vurderings- eller beslutningsgrenser hører hjemme i dets lokale
fortolkningsdata og skal aldri erstatte det felles referanseområdet; skillet
mellom dem lages i P4b, uten å endre dagens kliniske output. THC-syrens kurver
og regelsett er lokale til en deling er særskilt og kildeforankret godkjent;
motoren er felles. TDM-kortene og tabellene over serumkonsentrasjoner er
felles, men kontrolleres for laboratoriespesifikke opplysninger før noe
fagmiljø utenom OUS får tilgang (startporten S2).

Reglene databasen håndhever:

1. Et nytt objekt får rekkevidden etter regelen i samme transaksjon
   (utløseren `redigerbare_objekter_ressursomfang`). En objekttype uten regel
   stopper; en ny type må få en regel her først.
2. Ingenting endres av seg selv etterpå: et lokalt objekt blir bare felles ved
   at noen endrer raden. En rad satt for hånd har tom `regel`, og
   tilbakefyllingen godtar den.
3. Raden kan endres, men ikke fjernes, tømmes eller flyttes til et annet
   objekt. Den forsvinner bare sammen med objektet, når det slettes for godt
   (kontrollert ved slutten av transaksjonen).
4. Hver endring føres i `tilgangslogg` (`ressursomfang.update`), med
   begrunnelsen fra `ousfar.tilgangsgrunn`. Nye rader føres ikke; de følger av
   regelen.
5. Nettleseren kan bare lese, og bare rekkevidden til det den innloggede kan
   lese (P2a): felles, og lokalt for fagmiljøene i
   `public.mine_lesbare_fagmiljoer()`. Ingen kan skrive i tabellen fra
   nettleseren.

`supabase/migrations/20261113210100_ressursomfang_tilbakefylling.sql` ga
objektene som fantes, rekkevidden etter regelen. Den tåler å kjøres på nytt,
kontrollerer selv at hvert objekt har nøyaktig én rekkevidde lik regelens
(utenom dem som er satt for hånd), og
skriver antall per regel i loggen. Den kjøres også i testene
(`src/__tests__/ressursomfang.test.ts`), mot objekter som finnes før
strukturen.

**Resten av ressursene.** Tabellene som ikke er objekter, og de statiske
datafilene i klientpakken og repoet, har rekkevidden sin erklært i
`src/__tests__/data/ressurskatalog.ts`: per objekt, avledet (av objektet,
fagsiden eller sidenøkkelen), felles, lokal, personlig, felles forvaltning,
tilgang eller per fagmiljø (personalkalenderen, `docs/personal-database.md`).
Testen stopper en tabell, visning eller fil under `src/data/`
og `originaldata/` uten erklæring, og en erklæring for noe som ikke finnes.
Diskusjonene har fått rekkevidde per tråd i P2b, avledet av sidenøkkelen
([Samhandlingen](#samhandlingen)). De lokale datafilene for analyttkatalogen
er flyttet til databasen i P4c og er nå bare importgrunnlag, som aldri skal i
klientpakken ([Analyttkatalogen per fagmiljø](#analyttkatalogen-per-fagmiljø)).

**Tilbakeføring.** Reglene i faginnholdet (P2a) slår opp i tabellen; den må
stå så lenge de gjør. Utløserne kan tas bort i en ny migrasjon uten at noe
annet endres.

## Samhandlingen

P2b avgrenser diskusjonene, kommentarene, varslene og lenkene til fagmiljøene
den innloggede kan lese (`docs/diskusjoner.md`, «Hvem som ser diskusjonene»,
og `docs/varsler.md`). Rekkevidden til en tråd følger siden: fagsidene og
stoffregisteret er felles, fortolkningen hører til fagmiljøet sitt. Den står
på tråden og kategorien (`omfang`, `fagmiljo_id`) og på varselet
(`fagmiljo_id`), satt av databasen, og radsikkerheten `rekkevidde` (restriktiv,
som `aktivt_medlemskap`) og funksjonene leser den. Moderering følger
rettighetsmatrisen (P0 §5.2): de lokale administratorene på fagmiljøets egne
sider, systemarkitektene på de felles; den gamle adminrollen gir ingenting her.
Å styre en tråd (overskrift, flytting, arkiv) kan den som startet den, og en
moderator. På en fortolkningsside har hvert fagmiljø sitt eget rom med egne
kategorier, unike bare der, og modereringen følger trådens rom
(`docs/diskusjoner.md`, «Rommene»; #395).

**Idéene og de planlagte oppgavene** følger Peders beslutning D8
(2026-11-14): idéene deles av alle med et aktivt medlemskap, uansett
fagmiljø, og varslene om dem går bare til dem. De planlagte oppgavene, og det
å arkivere, overføre, gjenopprette og rydde idéer, er forbeholdt
systemarkitektene (`intern.krev_idevalg_admin()`, radsikkerheten på
`oppgaver`, og slettingen av idéer og kommentarer). Den gamle adminrollen gir
ingenting her; appen leser `systemarkitekt` i rettighetene databasen gir
(`mine_rettigheter()`) og viser Planlagte oppgaver og handlingene bare for
systemarkitektene.

**Tilbakeføring.** Radsikkerheten `rekkevidde` kan tas bort og funksjonene
settes tilbake til forrige versjon i en ny migrasjon; kolonnene kan stå.
Varslene om fortolkningen har fått gruppen per fagmiljø og beholder den.

## Gruppene

P6 (`supabase/migrations/20261114232000_grupper.sql`) gir grupper med egne
diskusjoner. En gruppe hører til **ett fagmiljø** (`art = 'fagmiljo'`) eller
går **på tvers** av fagmiljøene (`art = 'tverrfaglig'`). Det er ingen chat og
ingen fildeling i gruppene (krever D6 og S5).

**Tabellene.** `grupper` (navn, beskrivelse, art, fagmiljø, status `aktiv`
eller `arkivert`) og `gruppemedlemskap` (rolle `medlem`, `moderator` eller
`ansvarlig`; status `invitert`, `aktiv` eller `avsluttet`; høyst én gjeldende
rad per gruppe og bruker). Som de andre tilgangstabellene: radsikkerhet uten
regler og ingen rettigheter for nettleseren, alt føres i tilgangsloggen med
grunnen, faste felter kan ikke endres, og ingenting slettes. Et medlemskap
som avsluttes, får status `avsluttet` og står.

**Hvem som er med.** Én definisjon, `intern.grupperolle(gruppe, bruker)`: et
aktivt medlemskap i en aktiv gruppe, **og** at brukeren kan være med i
gruppen nå (`intern.kan_vaere_med_i_gruppe`): aktivt medlemskap i gruppens
fagmiljø for en gruppe i et fagmiljø, aktivt medlemskap i OUSFAR for en
gruppe på tvers. Tilgangen regnes ut hver gang. Avsluttes medlemskapet i
fagmiljøet, ser brukeren straks ingenting i gruppene der, uten at noe må
ryddes; får hen medlemskapet igjen, er gruppene tilbake. De ansvarlige ser
det som «Uten tilgang nå» i medlemslista.

| Hvem | Lese gruppen | Moderere diskusjonene | Styre gruppen |
| --- | --- | --- | --- |
| Medlem | ja | nei | nei |
| Moderator | ja | ja | nei |
| Ansvarlig | ja | ja | ja |
| Systemarkitekt | ja, alle | ja, alle | ja, alle |
| Lokal administrator som ikke er med | nei | nei | nei |

*Styre* er å invitere, endre roller, fjerne medlemmer, endre navnet og
beskrivelsen og arkivere. En gruppe i et fagmiljø opprettes av en lokal
administrator der; en gruppe på tvers bare av en systemarkitekt
(`intern.gruppeopprettelsesavslag`). Den som oppretter, blir ansvarlig.

**Ingen tilgang til et annet fagmiljø.** Gruppene gir bare tilgang til
gruppens egne sider. Rekkevidden til alt annet er uendret: en bruker i B som
er med i en gruppe sammen med A, leser fortsatt ingenting lokalt i A,
verken faginnhold, fortolkning, tråder, kommentarer eller varsler derfra.

**Diskusjonene.** Hver gruppe har én diskusjonsside, `gruppe:<ID>`, med de
vanlige trådene, kategoriene, kommentarene, hjertene, varslene og lenkene
(`docs/diskusjoner.md`). Databasen setter `omfang = 'gruppe'` og `gruppe_id`
på tråden og kategorien, og radsikkerheten `rekkevidde` og funksjonene leser
dem gjennom `intern.kan_lese_samhandling(fagmiljo, gruppe)`. En tråd kan
aldri flyttes inn i eller ut av en gruppe. Varslene om en tråd i en gruppe
har `gruppe_id` og går bare til dem som leser gruppen. Fjernes et medlem, mister hen med en
gang trådene, kommentarene, varslene, søket og direktelenkene i gruppen; det
hen har skrevet, blir stående.

**Invitasjonene.** En ansvarlig inviterer med brukernavnet. Svaret er det
samme for et brukernavn som ikke finnes og for en konto som ikke kan være med
(`Fant ingen som kan inviteres med det brukernavnet.`), så skjemaet ikke kan
brukes til å finne ut hvem som har konto. Den inviterte ser invitasjonen
under «Grupper» i kontomenyen, med en prikk, og har ingen tilgang før den er
godtatt. En invitasjon vises bare så lenge den inviterte kan være med:
mister hen medlemskapet i gruppens fagmiljø, ser hen verken invitasjonen,
navnet eller beskrivelsen, og den kan ikke godtas. Medlemmene ser
profilkortet til de inviterte.

**Minst én ansvarlig.** En aktiv gruppe har alltid minst én aktiv ansvarlig.
Operasjonene sier fra før noe skjer (`intern.gruppeavslag`, også grunnlaget
for knappene), og en utsatt regel på tabellene stopper resten (23514). Den
slår bare til når status eller rolle endres, så å slette en konto stoppes
aldri av den. Slettes kontoen til den siste aktive ansvarlige, arkiveres
gruppen ved commit (`intern.arkiver_gruppe_uten_ansvarlig`, grunnen
«Arkivert: den siste ansvarlige ble slettet» i tilgangsloggen); resten av
medlemskapene står, og en systemarkitekt kan åpne gruppen igjen og gi den en
ny ansvarlig.

**Arkiv.** En ansvarlig kan arkivere gruppen. Da leser bare
systemarkitektene den, og bare de kan åpne den igjen.

**Operasjonene** (alle krever aktivt medlemskap, låser gruppens rad og gir
samme svar når de alt er utført): `opprett_gruppe`, `endre_gruppe`,
`arkiver_gruppe`, `inviter_til_gruppe`, `svar_paa_gruppeinvitasjon`,
`sett_grupperolle` og `avslutt_gruppemedlemskap` (for seg selv: forlate
gruppen eller avslå invitasjonen). Lesingen: `mine_grupper()` (gruppene,
invitasjonene og hvor nye grupper kan opprettes), `gruppeoversikt(gruppe)`
(medlemmene og handlingene) og `mine_lesbare_grupper()` (for
radsikkerheten).

**Idéene og oppgavene** i gruppene står i neste avsnitt. De felles idéene
og de planlagte oppgavene er uendret (D8).

**Tilbakeføring.** Tabellene, kolonnene og funksjonene kan stå. En ny
migrasjon kan ta grenen for grupper ut av `rekkevidde`-reglene og funksjonene
(som da ser alt med `omfang = 'gruppe'` som ulesbart), eller arkivere alle
gruppene.

**Fagmiljøets egen chat** (#1259) er også en rad i `grupper`, med
`hele_fagmiljoet`, men er bare en chat: ingen av funksjonene over kjenner den,
og den har ingen rader i `gruppemedlemskap` og ingen ansvarlige. Reglene står i
[gruppechat.md](gruppechat.md), «Fagmiljøenes chatter».

### Gruppesymbolet

Peder 19.11.2026 (`supabase/migrations/20261119090000_gruppesymboler.sql`):
en gruppe kan ha et symbol, en emoji eller et eget bilde, som står i sirkelen
ved gruppenavnet i samtalelista i chatmenyen, i hodet på
gruppechatten, på gruppesiden, i gruppeoversikten og ved invitasjonene der, og
på forsiden i «Mine grupper» og ved invitasjonene i «Aktuelt for deg»
(`Hendelse.gruppe`). Gruppechatten arver
symbolet fra gruppen. Uten symbol står gruppeikonet. Direktemeldingene viser
profilbildet eller initialene til den andre (`docs/direktemeldinger-personvern.md`).

- **Hvem.** De som styrer gruppen (de ansvarlige og systemarkitektene), velger
  symbolet i gruppens innstillinger, så lenge gruppen er aktiv. Samme myndighet
  som navnet (`intern.gruppeavslag`, «endre»). De som leser gruppen, ser det,
  og det gjør også den som har en synlig invitasjon til den.
- **Emojien.** Nøyaktig én emoji (med variantvelger, hudfarge, høyst fire
  satt sammen med ZWJ, eller et flagg), av tegn fra emojiblokkene uten tall,
  bokstaver, punktskrift og bokstavlignende tegn, så symbolet ikke kan bære
  tekst. Databasen håndhever det i tabellregelen og i funksjonen med én
  definisjon (`intern.er_gruppesymbolemoji`), med samme mønster som
  `EMOJIMONSTER` i `src/grupper/symbol.ts` (`gruppesymbol.test.ts` holder dem
  like). Appen sjekker i tillegg at det er ett tegn slik det vises (`erEmoji`).
- **Bildet.** Samme beskjæring og komprimering i nettleseren som profilbildene
  (`Bildevelger`): kvadratisk WebP, vist i en sirkel, i den private bøtta
  `gruppesymboler` (1 MB, bare WebP). Hvert bilde får sin egen sti,
  `<gruppe-ID>/<UUID>.webp` (`er_gruppesymbolsti`), og det finnes ingen regel
  for å endre en fil, så et bilde kan aldri overskrives. Reglene på
  `storage.objects`:
  - *Lese:* de som leser gruppen, ser bare det gjeldende bildet
    (`mine_gruppesymbolbilder()`), og det samme gjør den som har en synlig
    invitasjon til gruppen (samme vilkår som `mine_grupper()` bruker for å
    vise invitasjonen, `20261120043000_gruppesymbol_invitasjoner.sql`), til
    invitasjonen er besvart eller trukket tilbake; de som styrer den, ser hele
    mappen.
  - *Laste opp:* de som styrer gruppen (`mine_styrte_grupper()`), på en ny
    sti i gruppens mappe.
  - *Slette:* de som styrer gruppen, men bare et bilde som ikke er gruppens
    symbol, og som er over en time gammelt.

  Lenkene er signerte og fornyes som profilbildenes (`useBildelenker`).
- **Lagringen.** Appen laster opp bildet på en ny sti og kaller så
  `sett_gruppesymbol(gruppe, emoji, bilde)` med stien. Funksjonen låser
  gruppen, godtar bare et bilde i gruppens mappe som er lastet opp den siste
  halvtimen, og fører endringen i tilgangsloggen («Gruppesymbolet endret»).
  Deretter rydder appen bort de andre bildene i mappen, innenfor reglene over.
  Slik kan verken en lagring som feiler, eller to som bytter symbol samtidig,
  ødelegge det bekreftede symbolet: et bilde som nettopp er lastet opp, kan
  ikke slettes før det er en time gammelt, og funksjonen godtar det bare den
  første halvtimen. Det som ikke kan ryddes ennå, står til neste endring og
  er bare synlig for dem som styrer gruppen. `gruppereferanse` (og dermed
  `mine_grupper()`, `gruppeoversikt` og samtalelista) har feltet `symbol`.
- **Tilbakeføring.** Kolonnene, bøtta og funksjonene kan stå; en ny migrasjon
  kan sette symbolene til null og fjerne `symbol` fra `gruppereferanse`.

## Idéer og oppgaver i gruppene

P6b (#430, `supabase/migrations/20261117040100_gruppeideer_og_gruppeoppgaver.sql`)
gir hver gruppe egne idéer og egne oppgaver, både i grupper i et fagmiljø og
på tvers. Det er ingen chat, ingen fildeling og ingen ny innlogging her.

**Idéene.** En gruppeidé er en vanlig rad i `ideer` med `gruppe_id`, og har
de samme kommentarene, svarene, hjertene, det nye (`idebesok`), varslene og
direktelenkene som de felles idéene (`docs/ideer.md`). En gruppeidé har
ingen kategori; en felles idé har alltid en (regelen
`ideer_kategori_eller_gruppe`). Gruppen velges når idéen skrives og kan
aldri endres. Forfatteren kan endre og slette idéen så lenge den er åpen.

| Hvem | Lese | Skrive idéer og kommentarer | Slette andres | Behandle | Opprette og tildele oppgaver | Sette status |
| --- | --- | --- | --- | --- | --- | --- |
| Medlem | ja | ja | nei | nei | nei | på egne oppgaver |
| Moderator | ja | ja | ja | nei | nei | på egne oppgaver |
| Ansvarlig | ja | ja | ja | ja | ja | ja |
| Systemarkitekt | ja, alle grupper | ja | ja | ja | ja | ja |
| Ikke med i gruppen | nei | nei | nei | nei | nei | nei |

Alt krever en aktiv gruppe; i en arkivert gruppe er alt frosset, også for
systemarkitektene som leser den. *Lese* er `intern.kan_lese_gruppe`, og
*skrive* `intern.kan_bidra_i_gruppe` (lese en aktiv gruppe).
`public.kan_behandle_ide(ide)` og `public.kan_moderere_ide(ide)` gir svaret
for én idé, både de felles (systemarkitektene, D8) og gruppeidéene.

**Behandlingen.** De ansvarlige kan merke en idé «Ikke aktuelt»
(`arkiver_ide`), åpne den igjen (`gjenopprett_ide`, uten frist for en
gruppeidé) og gjøre den om til en oppgave (`gjor_om_til_gruppeoppgave`). En
gruppeidé som ikke er aktuell, slettes aldri av seg selv; de ansvarlige kan
slette den. Forfatteren varsles om hver behandling (`gruppeoppgaver`).
Gruppeidéene kan ikke overføres til de planlagte oppgavene (`overfor_ide`
avviser dem), og ryddingen av idéarkivet gjelder bare de felles idéene.

**Fra idé til oppgave.** Oppgaven får overskriften og beskrivelsen fra idéen,
og husker idéen (`ide_id`) og hvem som foreslo den (`foreslatt_av`). Idéen kan
da ikke endres, men tråden er åpen: gruppen kan fortsette å kommentere og gi
hjerter der. Å gjøre om en idé som alt er gjort om, gir den samme oppgaven.
Fjernes oppgaven (`fjern_gruppeoppgave`), står idéen åpen igjen med
kommentarene; det er også angringen.

**Oppgavene** står i en egen tabell, `gruppeoppgaver`, helt atskilt fra de
planlagte oppgavene: ingen OPG-nummer, ingen agentkø, ingen saker eller
endringer i GitHub, og ingen virkning på appens prioriteringer. En oppgave har
overskrift, beskrivelse, prioritet (Høy, Normal, Lav), status (Ikke påbegynt,
Pågår, Fullført), når og hvordan den ble til, og kan ha én som har den. De
ansvarlige oppretter, endrer, tildeler og fjerner (`opprett_gruppeoppgave`,
`endre_gruppeoppgave`, `tildel_gruppeoppgave`); oppgaven kan bare gis til et
aktivt medlem med tilgang, eller til ingen. Status settes av de ansvarlige og
av den som har oppgaven (`sett_gruppeoppgavestatus`). Den som får en oppgave,
varsles. Mister den som har oppgaven tilgangen, står oppgaven, og lista viser
at hen ikke lenger er med.

**Lesingen.** `gruppeideer(gruppe)` (idéene og om den innloggede kan skrive og
behandle), `idetraad(ide)`, `gruppeoppgaveoversikt(gruppe)` (de uferdige
først, etter prioritet), `gruppeoppgave(oppgave)` (med `lest_kl`; varslene
om oppgaven fram til da merkes lest med `merk_gruppeoppgave_sett(oppgave,
til)`, så et varsel som kommer i mellomtiden, står ulest, som for idéene) og
tallene på gruppesidens paneler i
`gruppeoversikt(gruppe).samhandling` (nye idéer, idéer som venter på
behandling, og egne uferdige oppgaver). Gruppeidéene står aldri i
`ideoversikt()`, i tallet på nye idéer eller i det globale søket.

«Siste aktivitet» på gruppesiden er `gruppeaktivitet(gruppe)`: inntil tre av
de nyeste hendelsene fra andre (ny idé, kommentar til en idé, en oppgave som
er opprettet, endret eller fullført, ny tråd eller kommentar på gruppens
diskusjonsside, og nye meldinger i chatten som én rad), med om den
innloggede har sett dem. Bare overskrifter, aldri tekst fra idéer,
kommentarer eller meldinger. Tilgangen og avslaget er de samme som for
`gruppeoversikt`, så en gruppe som ikke kan leses, gir verken navn eller
hendelser; i en arkivert gruppe står diskusjonene ikke med.

**I appen.** Gruppeoversikten (`#/grupper`) har invitasjonene øverst, så søk
og en kompakt liste over gruppene den innloggede leser, og de arkiverte for
seg; «Opprett gruppe» åpner en modal. Gruppesiden (`#/grupper/<ID>`;
`src/components/grupper/`) har ingen faner: overskriften,
beskrivelsen, medlemslinjen («8 medlemmer · Vis medlemmer»), «Siste aktivitet»
(hver rad fører til selve idéen, kommentaren, oppgaven, tråden eller chatten) og fire korte
paneler for idéene, oppgavene, diskusjonene (diskusjonsmenyen) og chatten
(chatmenyen; den gamle adressen `…/chat` åpner den der), med tallene fra
`gruppeoversikt(gruppe).samhandling`. Medlemmene (invitere, rolle, fjerne) og
gruppeinnstillingene (navn, arkivere, åpne igjen, forlate) er modaler med de
samme bekreftelsene og reglene som før; en arkivert gruppe står i lesemodus.

Idéene (`…/ideer`, `…/ideer/<idé-ID>`) og oppgavene (`…/oppgaver`,
`…/oppgaver/<oppgave-ID>`) er arbeidsflater: et stort lag med lista til
venstre og det som står åpent til høyre (`Gruppeflate`), over siden de ble
åpnet fra og lukket dit, eller til gruppen når de ble åpnet utenfra
([navigasjon.md](navigasjon.md)). Å velge i lista bytter adressen uten en ny
oppføring i historikken. Idélista har de åpne idéene med de nye først (merket
«Ny»), søk i overskriftene, og skuffene «Gjort om til oppgaver» og «Ikke
aktuelt». Én idé bruker den samme visningen som idévinduet (`Ideside`), og
knappene følger det databasen svarer i tråden (`kan_behandle`,
`kan_moderere`, `kan_kommentere`). En adresse med en idé eller oppgave fra en
annen gruppe viser den som borte, og et skjema med endringer spør før det
forlates, både med Tilbake, ×, Escape og nettleserens tilbakeknapp.
Oppgavelista har oppgavene den innloggede har øverst, så de andre etter
prioritet, og de fullførte i en skuff. Én oppgave viser hvem som har den,
status, prioritet, opphavet (idéen og hvem som foreslo den) og idéen med
tråden under; statusvalget står for dem som kan sette den
(`kan_sette_status`), og tildeling, endring og fjerning for de ansvarlige
(`kan_endre`). Oppgaven kan bare gis til aktive medlemmer med tilgang.
Varslene og direktelenkene til en gruppeidé eller en oppgave åpner den i
arbeidsflaten (`gruppevisning.ts`), med kommentaren lenken peker på uthevet.

**Ingen lekkasje.** Radsikkerheten `rekkevidde` på `ideer` slipper bare
gruppeidéer fra gruppene den innloggede leser (`mine_lesbare_grupper()`), og
kommentarene, hjertene og besøkene følger idéen. Fjernes et medlem, eller
mister hen medlemskapet i gruppens fagmiljø, mister hen med en gang idéene,
kommentarene, oppgavene, varslene og direktelenkene i gruppen; det hen har
skrevet, blir stående. En bruker fra B i en gruppe på tvers får fortsatt
ingenting lokalt i A.

**Samtidighet.** Operasjonene på oppgavene låser gruppens rad (delt, så de
venter på medlemsendringer og arkivering) og så oppgavens eller idéens rad.
To ansvarlige som gjør om den samme idéen samtidig, får den samme oppgaven;
gjør den ene den om mens den andre merker den «Ikke aktuelt», lykkes bare den
ene (`gruppesamhandling.samtidighet.test.ts`).

**Tilbakeføring.** En ny migrasjon setter funksjonene og reglene tilbake og
tar bort `rekkevidde`-reglene på idétabellene. Tabellen `gruppeoppgaver` og
kolonnen `ideer.gruppe_id` kan stå; uten funksjonene leses ingenting i dem.

## Aktivt medlemskap

P2.0 (`supabase/migrations/20261114103000_aktivt_medlemskap.sql`): en
innlogget bruker med fortsatt gyldig tilgangstoken, men uten et aktivt
medlemskap, får verken lese eller skrive noe, verken gjennom tabellene,
funksjonene, profilbildene eller Edge-funksjonene. Ingen medlemskap avsluttes
av dette, og Auth sperres ikke (P3).

**Regelen.** `intern.har_aktivt_medlemskap(bruker)` er den eneste
definisjonen: et medlemskap med status `aktiv` i et fagmiljø med status
`aktiv`, eller systemarkitekt (`intern.er_systemarkitekt`). Et invitert,
suspendert eller avsluttet medlemskap teller ikke, og heller ikke et aktivt
medlemskap i et arkivert fagmiljø. Om fagmiljøet er åpent for ordinære
brukere (`apent`), spiller ingen rolle her. Den gamle adminrollen
(`profiles.role`) gir ingenting alene: `er_admin()` krever nå også aktivt
medlemskap. En systemarkitekt uten adminrollen blir ikke administrator av
dette.

**Der den håndheves.**

| Inngang | Hvordan |
| --- | --- |
| Tabellene i `public` nettleseren når, og `storage.objects` (profilbildene) | Den begrensende regelen `aktivt_medlemskap` for `authenticated`, for alle kommandoer, i tillegg til de tillatende reglene, som ikke er skrevet om. Den legges på alle tabellene en innlogget har en rettighet på, så en tabell som får en ny rettighet, må få regelen (katalogvakten under) |
| `storage.buckets` og Supabase sine andre tabeller | Radsikkerhet uten noen tillatende regel for nettleseren; gir ingen rader til noen |
| Visningene | Kjøres som den innloggede (`security_invoker`) og arver tabellenes regler |
| Portfunksjonene `intern.krev_innlogget`, `intern.krev_registerbruker` og `public.er_admin` (og `intern.krev_admin`, fjernet 20.12.2026) | Kontrollen er bygd inn, og dekker funksjonene som går gjennom dem |
| De andre 40 `security definer`-funksjonene nettleseren kan kalle | `intern.krev_aktivt_medlemskap()` som første setning; listen står i `docs/p2-0-forberedelse.md` («Restlisten») |
| Edge-funksjonene | `hentInnlogget` (`supabase/functions/_edge/kontekst.ts`) spør `kontooperasjon_aktivt_medlemskap` og avviser med 403 |
| Vercel-endepunktene (`api/*.ts`) | Slipper inn en innlogget bare når `er_systemarkitekt()` svarer ja for vedkommende (`src/server/tilgang.ts`, fra P2d), og det krever nå aktivt medlemskap. Cron, GitHub OIDC og kurateringsagentenes nøkler er ingen brukere og berøres ikke |

Tre funksjoner svarer i stedet for å stoppe, og bare om den innloggede selv:
`er_admin()` svarer nei, `har_aktivt_medlemskap()` (som reglene bruker)
svarer nei, og `min_medlemskapsstatus()` svarer `avsluttet`. Det er de eneste
opplysningene en bruker uten medlemskap får.

**Serverprosesser.** `intern.krev_aktivt_medlemskap()` slipper gjennom et
kall uten innlogget bruker når rollen er `service_role` eller det ikke finnes
noen JWT (migrasjoner, `pg_cron`-jobber, synkene med den hemmelige nøkkelen).
Et kall med en bruker-ID i JWT-en prøves alltid, også om rollen er
`service_role`, og et anonymt kall stoppes. Den begrensende regelen gjelder
bare `authenticated`; `service_role` går forbi radsikkerheten som før.

**I appen.** Når profilen ikke kommer, spør økten (`src/auth/okt.tsx`)
`min_medlemskapsstatus()`. Er svaret `avsluttet` (kontoen finnes, men uten
aktivt medlemskap), tømmes mellomlageret i nettleseren, og porten viser
«Ingen tilgang» med beskjeden og en utloggingsknapp
(`src/components/konto/Port.tsx`), uten å vise noe annet. Er svaret
`ingen_konto`, er kontoen slettet mens tokenet fortsatt gjelder, og brukeren
logges ut som før; det samme ved `aktiv`. Spørsmålet stilles når profilen
lastes, og siden P3 også i en fane som står åpen, så snart et svar fra
databasen eller en Edge-funksjon sier at medlemskapet er avsluttet
([Medlemskap og kontosperring](#medlemskap-og-kontosperring)).

**Ytelse.** Regelen er én oppslagsspørring på indeksen
`medlemskap_bruker_idx`, og databasen regner den ut én gang per spørring
(planen viser én `InitPlan`), ikke per rad. Målt i produksjonen 14.11.2026
(bare lesing): om lag 0,2 ms og seks blokker fra hurtigminnet, ingen
disklesing. I testdatabasen (`ytelse` før og etter, medianer) økte de
vanligste spørringene med 0,0–1,0 ms. Produksjonen hadde om lag 54 600 kall
fra innloggede brukere fra 5. til 14.11.2026, i snitt 139 ms hvert; det
regelen legger til, er godt under én prosent.

**Tilbakeføring.** En ny migrasjon som setter funksjonene tilbake til
definisjonene i migrasjonene før, og fjerner reglene `aktivt_medlemskap`.
Ingen data endres av P2.0.

**Testene.** `src/__tests__/aktivtmedlemskap.test.ts` prøver hver inngang
som en bruker uten aktivt medlemskap og som en tidligere administrator, og
sikkerhetsport S3 med én og samme innlogging før og etter at medlemskapet
avsluttes: tabellene, egen profil, diskusjonene, søket, varslene, skrivingen
og Edge-svaret virker før og stenger etter;
`tilgangsinnganger.test.ts` krever at hver tabell og funksjon har kontrollen;
`tilgangsmatrise.test.ts` har scenarioene for direkte tabell- og
funksjonskall med gyldig token; `avsluttetmedlemskap.test.tsx` prøver
beskjeden i appen.

## Medlemskap og kontosperring

P3 (`supabase/migrations/20261114221500_medlemskapsadministrasjon.sql`).
Systemarkitektene administrerer fagmiljøene og medlemskapene; en lokal
administrator legger til og avslutter medlemskap i sitt eget fagmiljø. Når en
konto mister sitt siste aktive medlemskap, sperres den i Supabase Auth.

**Hvem kan hva.** Den ene avgjørelsen er `intern.medlemskapsavslag(aktor,
mal, fagmiljo, handling)`: operasjonene stopper med den, og medlemslista i
appen viser knappene etter den. Den som handler, må administrere fagmiljøet
nå (`intern.er_lokal_admin_i`: aktiv tildeling, aktivt medlemskap og aktivt
fagmiljø, eller systemarkitekt), og ingen kan handle på sin egen konto.

| Handling | Systemarkitekt | Lokal administrator i fagmiljøet |
| --- | --- | --- |
| Gi medlemskap (`gi_medlemskap`, `legg_til_medlem` med brukernavnet) | Alle kontoer | Vanlige brukere (`intern.myndighetsniva` 1). En sperret konto bare i et fagmiljø den har vært medlem av før |
| Avslutte medlemskap (`avslutt_medlemskap`) | Alle, unntatt den siste administratoren i fagmiljøet og det siste medlemskapet til en systemarkitekt | Vanlige brukere |
| Utpeke og fjerne lokale administratorer (`sett_fagmiljoadministrator`) | Ja, aldri den siste; den nye må være aktivt medlem og ha valgt sitt eget passord | Nei |
| Opprette et fagmiljø (`opprett_fagmiljo`) | Ja: lukket, ikke standard, med seg selv som medlem og administrator | Nei |

En lokal administrator endrer aldri en systemarkitekt, en annen
administrator (eller en med den gamle adminrollen) eller noen utenfor sitt
fagmiljø. Den som ikke administrerer fagmiljøet, får vite det før noe om
brukeren (ukjent brukernavn gir samme avslag). **Startporten S2 står:** et
lukket fagmiljø tar bare imot systemarkitekter, både i avgjørelsen og i regel
6. Et fagmiljø åpnes fortsatt bare i en egen, godkjent migrasjon.

**Flere fagmiljøer.** En konto kan være medlem av flere. Å avslutte
medlemskapet i A rører ikke B; var A primært, blir det eldste av de andre
aktive primært (regel 1). Er brukeren lokal administrator i A, avsluttes det
samtidig. Historikken står: en rad avsluttes med `status = 'deaktivert'` og
`til`, og et nytt medlemskap er en ny rad.

**Sperren i Auth.** `intern.synkroniser_kontosperre(bruker)` lar sperren
følge `intern.har_aktivt_medlemskap`. Uten aktivt medlemskap settes
`auth.users.banned_until` om lag hundre år fram, som Supabase gjør for
«alltid», og øktene og fornyingsnøklene (`auth.sessions`,
`auth.refresh_tokens`) slettes. Auth avviser da innlogging og fornying av
økten. Et tilgangstoken som alt er utstedt, gjelder til det går ut (høyst en
time), men databasen og Edge-funksjonene gir det ingenting (P2.0). Sperren
står i `intern.kontosperrer`; når kontoen får et aktivt medlemskap igjen,
oppheves den, men bare om `banned_until` fortsatt er vår verdi, så en sperre
noen andre har satt i Auth, står. Hadde kontoen alt en sperre da vi sperret
den, også en tidsbegrenset, settes den tilbake (`forrige_sperre`), så den
aldri forkortes. En systemarkitekt sperres aldri.

Synkroniseringen kjøres av utsatte utløsere på `medlemskap`, `systemroller`
og statusen til `fagmiljoer`, når transaksjonen avsluttes. Den følger derfor
tilgangen uansett hvem som endret den: operasjonene, en migrasjon eller en
systemarkitekt i Supabase. Sperren skrives i samme transaksjon som
medlemskapet: feiler den, rulles alt tilbake, og ingenting er halvveis.
Migrasjonen sperret kontoene som alt sto uten aktivt medlemskap (ingen i
produksjonen 14.11.2026).

**Samtidige endringer.** Operasjonene tar den felles låsen
(`intern.las_tilgang`, bare i `read committed`) før de kontrollerer, og
synkroniseringen leser medlemskapene `for share`. To administratorer som
samtidig avslutter de to siste medlemskapene til samme konto, gjør det én
etter én, og kontoen ender sperret. Endres medlemskapene direkte i
`repeatable read`, stoppes den andre med serialiseringsfeil (`40001`) i
stedet for å la kontoen stå usperret.

**Gjentakelse.** En handling som alt er gjort, gir det samme svaret uten å
endre noe, så et kall som ble brutt av nettet, kan sendes igjen. Svaret er
`{bruker, fagmiljo, status, administrator, sperret}`.

**Loggen.** Hver endring føres i `tilgangslogg` med den innloggede som
aktør og en begrunnelse: medlemskapene, administratorene og sperrene
(`kontosperrer.insert` og `.delete`).

**I appen.** «Brukere» i adminmenyen viser medlemmene i ett fagmiljø om
gangen (`public.medlemsoversikt`, med handlingene databasen tillater på hver
rad), og de tidligere medlemmene for seg med «Gi tilgang igjen». En
systemarkitekt velger blant alle fagmiljøene og kan opprette nye. Medlemmene
står gruppert etter rolle, systemarkitektene først, så administratorene og
brukerne, alfabetisk i hver gruppe (`src/components/konto/brukerroller.ts`);
hver gruppe har rollens ikon, navn, antall og hva rollen betyr. Raden viser
statusene (Verktøy, Invitert, Sperret, Må bytte passord) og handlingene i en
meny, hver med en setning om hva den gjør. Det som
fjerner tilgang, må bekreftes, og bekreftelsen sier at kontoen sperres og
logges ut når det er det siste medlemskapet. Før et medlemskap avsluttes,
spør bekreftelsen personalkalenderen hva den fjerner
(`public.personal_fjernes_ved_avslutning`, docs/personal-database.md), og
avslutningen kan bekreftes først når den har svart. Fjerner den noe, vises
setningene derfra, og knappen heter «Avslutt og fjern i kalenderen». Uten
kalenderen i fagmiljøet eller tilgang til den (`P0002`, `42501`) er
bekreftelsen som før; svarer den ikke, sier bekreftelsen at ingen vet om noe
mer fjernes, og knappen heter «Avslutt likevel», så tilgangen fortsatt kan
fjernes. Før svaret og når det uteblir, nevnes ikke kalenderen, så den som
ikke har den, ikke ser spor av den (docs/personal.md §8.3). Nye brukere opprettes i
fagmiljøet som vises ([Opprettelse av brukere](#opprettelse-av-brukere)). I en
fane som står åpen, ser
`src/auth/tilgangsstans.ts` etter avslaget om avsluttet medlemskap i hvert
svar klienten får; da spør økten `min_medlemskapsstatus()`, og er svaret
`avsluttet`, tømmes mellomlageret og det som er husket om kontoen, og porten
viser «Ingen tilgang». Et brudd i nettet endrer ingenting.

**Ikke med.** Arkivering og navnebytte av fagmiljøer, og invitasjoner, kommer
når de trengs. Innloggingssiden sier det samme til en sperret konto som ved
feil passord, så den ikke røper hvem som har konto.

**Tilbakeføring.** En ny migrasjon som fjerner de tre utløserne, funksjonene
og `intern.kontosperrer`, setter regel 1 og `mine_rettigheter()` tilbake, og
opphever sperrene som står i tabellen (`banned_until = forrige_sperre` der
den er vår verdi). Ingen medlemskap endres av tilbakeføringen.

**Testene.** `src/__tests__/medlemskapsadministrasjon.test.ts`: A→B og B→A,
flere medlemskap, det siste medlemskapet (sperren, øktene, loggen), det samme
gyldige tokenet etterpå, tilbakekalt administrator, vernet av administratorer
og systemarkitekter, reaktivering, gjentakelse, feil i Auth, startporten og at
knappene i medlemslista stemmer med operasjonene.
`src/__tests__/medlemskap.samtidighet.test.ts`: samtidige avslutninger på ekte
Postgres 17, i begge rekkefølger og isolasjonsnivåer.
`avsluttetmedlemskap.test.tsx`: den åpne fanen; `konto.test.tsx`:
medlemslista.

## Opprettelse av brukere

`supabase/migrations/20261115113000_opprett_bruker_i_fagmiljo.sql` (issue
#395, punkt 2). En ny konto opprettes direkte i fagmiljøet den som oppretter,
administrerer, uten å bli medlem av standardfagmiljøet først.

**Hvem kan hva.** Den ene avgjørelsen er `intern.opprettelsesavslag(aktor,
fagmiljo)`: den som oppretter, må ha aktivt medlemskap og administrere
fagmiljøet nå (`intern.er_lokal_admin_i`: aktiv tildeling i
`fagmiljoadministratorer`, aktivt medlemskap og aktivt fagmiljø, eller
systemarkitekt). Fagmiljøet må være aktivt (`PT409` ellers) og åpent for
medlemmer, siden en ny konto aldri er systemarkitekt (startporten S2, regel 6).
Et ukjent fagmiljø og et fagmiljø aktøren ikke administrerer gir det samme
svaret (`42501`), så svaret ikke røper noe om andre fagmiljøer. Den gamle
adminrollen teller ikke.

| | Kan opprette brukere i |
| --- | --- |
| Systemarkitekt | Alle aktive og åpne fagmiljøer |
| Lokal administrator | Fagmiljøene hen administrerer, når de er åpne |
| Andre, og kontoer uten aktivt medlemskap | Ingen |

Kontoen blir en vanlig bruker (`intern.myndighetsniva` 1) med ett
primærmedlemskap i fagmiljøet, og bestilleren står som `tildelt_av` og som
aktør i tilgangsloggen. Ingen roller, adminskap eller andre medlemskap følger
med; en lokal administrator kan dermed verken opprette brukere utenfor sitt
fagmiljø eller gi noen, seg selv inkludert, mer enn et vanlig medlemskap.
Opprettelsen endrer heller ingen eksisterende konto: et brukernavn som er i
bruk, stoppes før Auth og av den unike nøkkelen.

**Stegene.** Edge-funksjonen `opprett-bruker` tar brukernavnet og fagmiljøet.

1. `kontooperasjon_klarer_konto(aktor, brukernavn, fagmiljo)` tar den felles
   låsen, kontrollerer myndigheten og legger inn reservasjonen med aktøren og
   fagmiljøet (`kontoreservasjoner`), med en ny nøkkel for hver klarering. Den
   gir fagmiljøet tilbake, som kvitteringen viser, og nøkkelen. Uten fagmiljø gjelder standarden, som for en eldre
   versjon av appen.
2. Auth oppretter brukeren. Utløseren på `auth.users`
   (`handter_ny_auth_bruker`) tar låsen før den rører noen reservasjon, også
   når reservasjonen er uten aktør (samme rekkefølge som klareringen: låsen,
   så raden). Så rydder den bort utløpte reservasjoner, leser og låser
   reservasjonen, kontrollerer
   myndigheten igjen og legger inn profilen. Medlemskapet legges inn av
   `profiles_standardmedlemskap` med fagmiljøet fra reservasjonen, og
   reservasjonen brukes opp. Alt skjer i transaksjonen som oppretter
   Auth-brukeren: stopper noe, blir det verken Auth-bruker, profil eller
   medlemskap.
3. Edge-funksjonen kontrollerer at kontoen har det aktive primærmedlemskapet i
   fagmiljøet, og sletter kontoen igjen om ikke. Først da gis det midlertidige
   passordet ut.

Feiler noe før Auth-brukeren finnes (brukernavnet er i bruk, Auth svarer med
feil), trekker Edge-funksjonen tilbake sin egen reservasjon; ellers går den ut
etter 15 minutter. Brytes svaret fra Auth etter at kontoen er laget, finnes den
med et passord ingen kjenner; administratoren gir den da nytt passord fra
medlemslista, siden hen har myndighet over vanlige brukere i fagmiljøet.

**Samtidige endringer.** Klareringen og utløseren tar den felles låsen, så en
tilbakekalling av administratoren og en opprettelse skjer én etter én: kom
opprettelsen først, finnes kontoen; kom tilbakekallingen først, blir det ingen.
En fersk reservasjon av samme brukernavn for en annen aktør eller et annet
fagmiljø står (`55P03`); ellers kunne den ene administratoren fått ut passordet
til en konto den andre bestilte i sitt fagmiljø. Samme aktør og fagmiljø kan
klarere på nytt, så et brutt kall kan gjentas. Edge-funksjonen trekker bare
tilbake reservasjonen med nøkkelen fra sin egen klarering, så oppryddingen
etter et gammelt forsøk ikke fjerner et nyere. Fordi utløseren tar låsen før
den rydder bort utløpte reservasjoner, kan en opprettelse og en klarering som
overtar en utløpt reservasjon, ikke vente på hverandre i kryss (vranglås).

**Det appen viser.** `mine_rettigheter().opprett_bruker_i` er fagmiljøene den
innloggede kan opprette brukere i, etter samme avgjørelse (`opprett_bruker`
står for eldre versjoner av appen). «Brukere» viser «Opprett bruker» når
fagmiljøet som vises, er blant dem, og velger fagmiljøet den innloggede
arbeider i når hen administrerer det. Skjemaet har bare brukernavnet;
fagmiljøet er det som vises, og hjelpeteksten og kvitteringen navngir det. En
lokal administrator i ett fagmiljø får ingen fagmiljøvelger.

**Uendret.** Det midlertidige passordet, førstegangsoppsettet, at bare
adminveien kan opprette kontoer (reservasjonen kan bare skrives med den
hemmelige nøkkelen), og kontosperringen etter P3. Oppstartsskriptet og
testene, som reserverer uten aktør, får standardfagmiljøet som før.

**Tilbakeføring.** En ny migrasjon som setter `opprettelsesavslag(aktor)`,
klareringen med to argumenter, utløseren, `gi_standardmedlemskap` og
`mine_rettigheter()` tilbake til definisjonene i
`20261114131500_systemrettigheter.sql`, `20261113140000_fagmiljoer.sql` og
`20261115020000_velg_arbeidsfagmiljo.sql`. Kolonnen `fagmiljo_id` kan stå.
Kontoer som alt er opprettet, beholder medlemskapene sine.

**Testene.** `src/__tests__/opprettelse.test.ts` går hele veien med
persongalleriet: en administrator i B oppretter en vanlig bruker bare i B,
myndigheten for hver person og hvert fagmiljø (også lukket, arkivert og
ukjent) stemmer med `opprett_bruker_i`, myndigheten som forsvinner underveis,
et brukernavn i bruk, en annens reservasjon, tilgangsloggen, og at
administratoren i B, ikke den i A, kan gi kontoen nytt passord etterpå.
`src/__tests__/opprettelse.samtidighet.test.ts`: tilbakekalling og opprettelse
samtidig, i begge rekkefølger, to administratorer som klarerer samme
brukernavn, og oppryddingen etter et gammelt forsøk mens den samme
administratoren prøver igjen, og en opprettelse mens en klarering overtar en
utløpt reservasjon (uten vranglås, også uten aktør), på ekte Postgres 17.
`konto.test.tsx`: skjemaet og kvitteringen.

## Hjelperne for tilgang per fagmiljø

`supabase/migrations/20261114113500_rettighetshjelpere.sql` gir P2a–d de
samme svarene på de spørsmålene alle delene stiller, slik at ingen lager sin
egen variant. Bygg nye regler og funksjoner på disse:

| Funksjon | Svarer |
| --- | --- |
| `intern.er_medlem_i(fagmiljo, bruker default auth.uid())` | Aktivt medlemskap i det aktive fagmiljøet, eller systemarkitekt. Nei for et tomt fagmiljø eller en tom bruker |
| `intern.kan_lese_omfang(omfang, fagmiljo, bruker default auth.uid())` | `felles`: aktivt medlemskap (`intern.har_aktivt_medlemskap`). `fagmiljo`: `intern.er_medlem_i`. `gruppe`: bare systemarkitekter til gruppene finnes (P6). Alt annet: nei |
| `intern.er_eget_medlem_i(fagmiljo, bruker default auth.uid())` | Eget aktivt medlemskap i det aktive fagmiljøet, **uten** systemarkitektunntak (#572). Nei for et invitert eller avsluttet medlemskap, et arkivert fagmiljø, et tomt fagmiljø og en tom bruker |
| `intern.er_lokal_admin_i(fagmiljo, bruker default auth.uid())` | Administrerer fagmiljøet nå (`intern.administrerte_fagmiljoer`: aktiv tildeling, aktivt medlemskap, aktivt fagmiljø), eller systemarkitekt. Den gamle adminrollen teller ikke |
| `public.mine_lesbare_fagmiljoer()` | Fagmiljøene den innloggede kan lese lokalt innhold i: de aktive medlemskapene i aktive fagmiljøer, alle for en systemarkitekt, ingen uten aktivt medlemskap |
| `public.mine_egne_fagmiljoer()` | Fagmiljøene den innloggede selv er aktivt medlem av (`intern.er_eget_medlem_i`), også for en systemarkitekt; ingen uten aktivt medlemskap |
| `public.mine_administrerte_fagmiljoer()` | Fagmiljøene den innloggede administrerer nå (`intern.er_lokal_admin_i`), alle for en systemarkitekt, ingen uten aktivt medlemskap |
| `public.er_systemarkitekt()` | Om den innloggede er systemarkitekt; nei uten aktivt medlemskap |
| `intern.arbeidsfagmiljo(bruker)` | Arbeidskonteksten (P4b, [under](#fortolkningen-per-fagmiljø)): fagmiljøet en systemarkitekt har valgt å se (når det er aktivt), ellers det aktive primærmedlemskapet i et aktivt fagmiljø, ellers null |

Funksjonene i `intern` er `stable security definer` uten rettigheter for
nettleseren, og brukes i `security definer`-funksjoner og utløsere.
Radsikkerhetsreglene kjøres som den innloggede og kan ikke kalle `intern`;
de bruker de tre i `public` som `(select public.mine_lesbare_fagmiljoer())`,
som regnes ut én gang per spørring, slik `har_aktivt_medlemskap()` gjør. De
svarer bare om den innloggede selv, og appen bruker dem til å vise det
brukeren får gjøre.

Systemarkitekten er «medlem» av alle fagmiljøer her, fordi rettighetsmatrisen
(P0 §5.2) lar systemarkitekten lese alt. Det som ikke skal gi
systemarkitektene noe ekstra, som personalfunksjonene (`docs/personal.md`
§3.3) og funksjonsbryterne per fagmiljø, bygger i stedet på
`intern.er_eget_medlem_i` og `public.mine_egne_fagmiljoer()`
(`supabase/migrations/20261127190000_eget_medlemskap.sql`, #572). En lokal
administrator uten unntak er `intern.administrerte_fagmiljoer`. Ingenting er tatt i bruk av
migrasjonen selv; rettighetene endres i P2a–d (faginnholdet: under). Testene står i
`src/__tests__/rettighetshjelpere.test.ts`.

## Funksjonsbrytere per fagmiljø

`supabase/migrations/20261127193000_funksjonsbrytere.sql` (#598) lar en
funksjon som bygges inn trinnvis, være helt usynlig til den er godkjent, og
slås på per fagmiljø uten kodeendring. Mekanismen er generell; reglene for en
bestemt funksjon og beslutningen om å slå den på hører til prosjektet som
eier den (for personalkalenderen `docs/personal.md` §8.3).

**Tilstandene.** Hver funksjon har en tilstand i hvert fagmiljø
(`public.funksjonsbrytere`):

| Tilstand | Hvem har funksjonen |
| --- | --- |
| `av` | Ingen. Standard: også uten rad, for en ukjent funksjon og i et arkivert fagmiljø |
| `utprøving` | Systemarkitekter som **selv** er aktive medlemmer av fagmiljøet |
| `på` | Alle som selv er aktive medlemmer av fagmiljøet |

Systemarkitektrollen alene gir aldri en funksjon: alt bygger på
`intern.er_eget_medlem_i` ([Hjelperne](#hjelperne-for-tilgang-per-fagmiljø)).
Et invitert eller avsluttet medlemskap gir ingenting.

**Katalogen.** `public.funksjoner` har nøkkelen, navnet og beskrivelsen til
hver funksjon. Eierprosjektet fører inn sin funksjon med en migrasjon.

**Godkjenningene.** `public.funksjonsgodkjenninger` har én rad for hvert
fagmiljø en funksjon er godkjent for ordinær bruk i, med en henvisning til
beslutningen (`grunnlag`). Eierprosjektet fører inn og fjerner rader bare med
en migrasjon, først når det har fått de beslutningene det krever for akkurat
det fagmiljøet (for personalfunksjonene: §3.4 avklart for fagmiljøet og
Peders ja, K-SKJ-10). Godkjenningen er adskilt fra bryteren: ingen funksjon i
nettleseren kan gi eller trekke den, heller ikke for systemarkitektene, og en
godkjenning i ett fagmiljø gjelder ikke i et annet. Det finnes ingen felles
godkjenning for alle fagmiljøer.

**Testmiljøene.** `fagmiljoer.testmiljo` merker fagmiljøer for utprøving med
oppdiktede data. Sandkasse er merket av migrasjonen. Standardfagmiljøet kan
aldri være testmiljø.

**Vernet.** Databasen håndhever det uansett hvem som endrer
(`intern.kontroller_funksjonsbrytere`, SQLSTATE `23514`):

1. En funksjon kan bare stå på `utprøving` eller `på` i et aktivt fagmiljø
   som er testmiljø, eller som den er godkjent for.
2. Testmerkingen kan ikke fjernes, og en godkjenning ikke trekkes, mens det
   ville latt en funksjon stå på i et fagmiljø den ikke er godkjent for; den
   må slås av først. Fagmiljøet en godkjenning gjelder, står fast. Ingenting
   slås av i det stille.
3. Et fagmiljø kan arkiveres som før; bryterne der gjelder da ikke.

Endringene tar den felles låsen og føres i `tilgangslogg` som de andre
tilgangsendringene.

**Hjelperne.**

| Funksjon | Svarer |
| --- | --- |
| `intern.funksjonstilstand(funksjon, fagmiljo)` | Tilstanden som gjelder; `av` når vernet ikke holder |
| `intern.funksjon_tilgjengelig(funksjon, fagmiljo, bruker default auth.uid())` | Den ene avgjørelsen etter tabellen over |
| `intern.krev_funksjon(funksjon, fagmiljo)` | Porten for funksjonene som bygges på en bryter: stopper med `P0002` «Finnes ikke.» (404 i data-API-et), det samme som for noe som ikke finnes, når den innloggede ikke har funksjonen |
| `public.mine_fagmiljoer_med_funksjon(funksjon)` | Til radsikkerheten: `fagmiljo_id = any ((select public.mine_fagmiljoer_med_funksjon('<nøkkel>')))`. Tom for en ukjent funksjon |
| `public.mine_funksjoner()` | Funksjonene den innloggede har, som `[{funksjon, fagmiljo}]`; også `funksjoner` i `public.mine_rettigheter()` |

Den som ikke har en funksjon, får ingenting om den: ikke i rettighetene, ikke
i katalogen eller bryterne (som nettleseren ikke kan lese), og samme svar fra
porten som for noe som ikke finnes. Appen viser meny, forside og innstillinger
etter `harFunksjon` og `fagmiljoerMedFunksjon` (`src/auth/rettigheter.tsx`);
det er et grensesnitt, og hver funksjon kontrollerer på nytt på serveren.

**I appen.** Administrasjon → Funksjoner (`src/components/konto/Funksjoner.tsx`)
er bare for systemarkitektene (`public.funksjonsoversikt`,
`public.sett_funksjonsbryter`, `public.sett_testmiljo`). Hver endring krever en
begrunnelse på 5–500 tegn, og et valg databasen vil avvise, tilbys ikke.
Vinduet viser hvilke fagmiljøer hver funksjon er godkjent for. En
endring som alt er gjort, gir det samme svaret uten å endre noe.

**Tilbakeføring.** En ny migrasjon som setter `public.mine_rettigheter()`
tilbake og fjerner funksjonene, de tre tabellene og kolonnen `testmiljo`, når ingen
funksjon bruker dem.

**Testene.** `src/__tests__/funksjonsbrytere.test.ts`: hver tilstand med
systemarkitekt med og uten eget medlemskap, vanlig medlem, invitert og avsluttet
medlemskap, arkivert fagmiljø, godkjenning for ett fagmiljø (A godkjent, B
ikke, gjennom funksjonene og direkte i tabellene), at godkjenningen ikke kan
trekkes eller flyttes mens funksjonen står på, testmerkingen, loggen og
gjentakelse; `funksjonsbryterpanel.test.tsx`: vinduet og svarene i appen;
`tilgangsmatrise.test.ts`: etappen `#598`.

## Profiler og profilbilder

P2c (`supabase/migrations/20261114130000_profiler_dataminimering.sql`) gir
dataminimering i brukeropplysningene (P0 §2.8, §4): man ser navnet og bildet
til dem man samhandler med, ikke en nasjonal katalog med roller.

**Hva andre får lese.** Andres profil er et *profilkort*: ID, brukernavn,
fornavn, etternavn, bildesti, når profilen sist ble endret og stillingen
(`stilling_id`, fra 19.11.2026; se [stillinger.md](stillinger.md)) (`PROFILKORT` i
`supabase/functions/_delt/profil.ts`, samme liste som kolonnerettighetene).
Rollen (`role`), `must_change_password`, `onboarding_completed` og
`created_at` kan ikke leses fra tabellen av noen i nettleseren, heller ikke
for egen rad. Skriveretten er uendret: navn og bildesti på egen rad.
Stillingen settes bare med `sett_stilling`.

**Hvem man ser.** Den tillatende leseregelen på `profiles` gir profilkortet
til:

| Hvem | Hvorfor |
| --- | --- |
| Seg selv | Egen konto |
| Alle, for en systemarkitekt | Systemarkitekten kan lese alt (P0 §5.2) |
| De aktive medlemmene i fagmiljøene man selv er aktivt medlem av | Eget fagmiljø (`intern.er_medlem_i`) |
| Medlemmene, også de inviterte, i fagmiljøene man administrerer | De samme kontoene administrasjonen kan handle på (`intern.er_lokal_admin_i`) |
| Medlemmene og de inviterte i gruppene man selv er med i nå | Medlemslista i gruppen ([Gruppene](#gruppene)) |
| Den som står bak en hendelse i et av egne varsler man fortsatt kan lese | Varselet sier «Ada kommenterte …» |
| Forfatteren av en tråd, kommentar eller idé man selv kan lese | Felles samhandlingspartnere |
| Forfatteren av en nanomelding som lever, i en samtale man selv leser | Navnet og bildet ved meldingen, også nasjonalt ([nanomeldinger.md](nanomeldinger.md)); egen regel med `public.mine_nanoforfattere()` |

De fire første radene regnes ut én gang per spørring av
`intern.synlige_profiler(seer)` (den eneste definisjonen, gjennom
`public.mine_synlige_profiler()` i regelen). Varslene og forfatterne leses
derimot i regelen selv, som den innloggede: aktørene i egne varsler som én
mengde per spørring, forfatterne med `exists` mot `diskusjoner`,
`diskusjonskommentarer`, `ideer` og `idekommentarer`. Et varsel eller en rad
man ikke kan lese, gjør derfor ingen synlig. Varsler fra et fagmiljø man ikke
lenger er medlem av (regelen `rekkevidde` på `varsler`, P2b), gir altså ikke
innsyn i profilen eller bildet til den som står bak. Når radsikkerheten på
varslene, trådene eller idéene strammes inn, følger profilene etter av seg
selv. Reglene på `varsler` og de fire tabellene må derfor aldri lese
`public.profiles` direkte (det ville gått i ring); bruk `security
definer`-hjelpere. En ny tabell med `forfatter_id` som nettleseren leser,
må med i regelen (`profiler.test.ts` stopper den).

Navn som `security definer`-funksjoner selv slår opp og gir sammen med
innholdet (endringsloggen, direktelenkene, stoffregisteret), følger
innholdet de står i, og hører til P2a, P2b og P2d.

**Profilbildene.** Leseregelen på `storage.objects` i bøtta `avatarer` gir
et bilde når den innloggede ser profilen som peker på det (oppslaget går
gjennom `profiles` som den innloggede), og eieren ser alltid sin egen fil,
også før profilen peker på den (opplastingen i førstegangsoppsettet). Et
bilde ingen profil peker på, er usynlig for andre. Skrivereglene er uendret.

**Egen profil og brukerlista.**

- `public.min_profil()` gir den innloggedes egen profil med alle feltene, som
  appen trenger for førstegangsoppsettet og visningen. Den er tom uten aktivt
  medlemskap, som tabellen var; appen spør da `min_medlemskapsstatus()`.
- Brukerlista i administrasjonen leses med `public.medlemsoversikt(fagmiljo)`
  (P3): profilkortet, rollen, kontostatusen og knappene, bare i et fagmiljø
  den innloggede administrerer. Den første utgaven, `public.brukeroversikt()`,
  er fjernet (20.12.2026).

**Ytelse.** Systemarkitekten og mengden regnes ut én gang per spørring, og
forfatterne og bildene slås opp med indeks (`*_forfatter_idx`,
`profiles_avatar_path_idx`). Målt i testdatabasen med 1 000 syntetiske
brukere og 300 tråder: om lag 10 ms for alle profilkortene mot 6 ms før,
og 5 ms for en bruker som bare ser forfatterne. Med dagens 14 profiler er
forskjellen umerkelig.

**Tilbakeføring.** En ny migrasjon som gir tilbake `select` på hele
`profiles`, setter de to lesereglene tilbake til `true` og `bucket_id =
'avatarer'`, og fjerner funksjonene og indeksene. Ingen data endres.

**Testene.** `src/__tests__/profiler.test.ts` prøver regelen for hvert par i
persongalleriet, forfatterne og varslene, at rollen ikke kan leses, egen
profil, brukerlista og bildene; `tilgangsmatrise.test.ts` har scenarioene for
P2c.

### Profilkortet

Profilkortet ved hovering (`docs/designsystem.md`, «Profilkortet»;
`supabase/migrations/20261119131000_profilkort.sql`) har navnet og bildet fra
stedet det står. Resten gir `public.profilkortdetaljer(bruker)`:

- **Stillingen**: navnet på stillingen personen har oppgitt
  (`profiles.stilling_id` slått opp i `public.stillinger`), eller `null`
  ([stillinger.md](stillinger.md)).
- **Fagmiljøene** personen er aktivt medlem av i aktive fagmiljøer,
  primærfagmiljøet først.
- **`kan_chatte`**: om det kan sendes direktemeldinger til personen nå, med
  den samme grunnen som sendingen (`intern.kan_motta_fra`: aktivt
  medlemskap, «Tillat direktemeldinger» på og ikke blokkert av personen), og
  nei når man selv har blokkert personen eller direktemeldingene ikke er
  slått på. Den som er blokkert, får altså samme svar som for en som har
  slått av. Egen bryter teller ikke; kortet spør om å slå den på.

Svaret gis bare for profiler den innloggede ser gjennom fagmiljøene,
gruppene og direktesamtalene (`intern.synlige_profiler`), og for alle til en
systemarkitekt; ellers, og for en konto som ikke finnes, er det `null` uten
grunn, og kortet viser bare navnet og bildet. Forfattere og varselaktører
utenfor den mengden (som den som har forlatt gruppen) får altså ikke mer enn
før. Funksjonen krever aktivt medlemskap. Testene står i
`src/__tests__/profilkort.test.ts`.

### Personsøket

Der noen skal velge en annen person – invitere til en gruppe, legge til et
medlem under «Brukere», starte en direktemelding – søkes det etter fornavnet,
etternavnet eller brukernavnet i det felles personsøket
(`src/components/personsok/Personsok.tsx`), i stedet for at brukernavnet må
skrives nøyaktig (`supabase/migrations/20261119190000_personsok.sql`).

- **Sammenligningen** (`intern.personsoktreff`) ser bort fra store og små
  bokstaver og aksenter, og leser æ, ø og å som a, o og a, som fagsøket. Hvert
  ord i søket må stå i navnet eller brukernavnet: som hele delen (4 poeng),
  først i den (3), inne i den (2), eller nesten likt (1: minst fire tegn, og
  minst halvparten av bokstavtriplene i ordet står i delen), så en
  skrivefeil som «Hansen» for «Hanssen» går. Treffene rangeres etter
  poengene, så etter navnet; høyst 20. Søket krever minst to tegn, leser høyst
  100 tegn og fem ord, og lagres ikke.
- **Hvem som kan finnes** avgjøres per formål, med de samme reglene og
  avslagene som handlingen treffet brukes til:
  - `sok_gruppekandidater(gruppe, sok)`: den som styrer en aktiv gruppe
    (`intern.krev_gruppemyndighet`), finner dem som kan være med
    (`intern.kan_vaere_med_i_gruppe`) og ikke alt er med eller invitert.
  - `sok_medlemskandidater(fagmiljo, sok)`: den som administrerer
    fagmiljøet (`intern.medlemskapsavslag`), finner dem som ikke er aktive
    medlemmer der og som medlemskapet kan gis til etter den samme avgjørelsen
    (et fagmiljø som ikke er åpnet, bare systemarkitekter; en lokal
    administrator ingen administratorer eller systemarkitekter).
  - `sok_direktemottakere(sok)`: som før
    ([direktemeldinger-personvern.md](direktemeldinger-personvern.md),
    «Søkbarhet»), med den nye sammenligningen.
- **Synligheten**: de to første finner bare kontoer den innloggede alt ser
  profilkortet til (`intern.synlige_profiler`, alle for en systemarkitekt),
  og gir da også bildet, stillingen og primærfagmiljøet, som profilkortet alt
  viser. Søket gjør altså ingen ny profil synlig. Den som skal inviteres
  eller legges til uten å være synlig (for eksempel fra et annet fagmiljø til
  en gruppe på tvers), oppgis med det nøyaktige brukernavnet: lista tilbyr
  «Bruk brukernavnet …» når søket er et gyldig brukernavn som ingen av
  treffene har, med det samme avslaget som før for en som ikke finnes.
- **Belastningen**: appen spør først når skrivingen har stoppet i et kvart
  sekund (250 ms) og søket har minst to tegn, og husker svarene til et treff
  er valgt. Søket har ingen egen indeks; det holdes raskt av rekkefølgen
  under, også med tusenvis av personer.
- **Rekkefølgen i databasen** (`20261120090000_personsok_ytelse.sql`,
  Issue #502): de billige utvalgene (ikke alt med eller invitert, ikke alt
  medlem, bryteren på) gjøres for alle synlige, så sammenlignes og rangeres
  alle, og først da avgjøres det for treffene i rangert rekkefølge om de kan
  velges (`intern.personsokgodtar`, med de samme reglene som over), til 20
  er godtatt. Treffene er altså de 20 beste av hele den lovlige mengden, men
  den dyre avgjørelsen tas bare for de få som passer. Ved 5 000 personer gikk
  et søk fra 1–5 s til under 0,5 s i databasen (`docs/ytelse-maling.md`).

Testene står i `src/__tests__/personsok.test.ts`.

## Systemrettighetene

`supabase/migrations/20261114131500_systemrettigheter.sql` (P2d) gir det som
gjelder hele OUSFAR, bare til systemarkitektene (P0 §5.2). Den gamle
adminrollen (`profiles.role = 'admin'`) gir ingen av dem; `er_admin()` står
urørt for det P2a–c bytter ut (`krev_admin()` fikk ingen kall igjen og er
fjernet 20.12.2026).

| Rettighet | Hvem | Kontroll |
| --- | --- | --- |
| Endre stoffregisteret (kategorier, plasseringer, arkiv, papirkurv, utkast) | Systemarkitektene; P5 legger til tildelte redaktører | `intern.har_registerrett`, `intern.krev_registerbruker` |
| Slette for godt og tømme papirkurven, se utkast i registeret | Systemarkitektene | `intern.krev_systemarkitekt`, `intern.er_systemarkitekt` |
| Datakildestatus, kildeovervåking og kildesaker, verktøysperrene, styring av kurateringene, autoerstatt-reglene | Systemarkitektene | `intern.krev_systemarkitekt`, `public.er_systemarkitekt()` i reglene |
| Opprette brukere | Systemarkitektene og de lokale administratorene, i fagmiljøet den nye kontoen blir medlem av ([Opprettelse av brukere](#opprettelse-av-brukere)) | `intern.opprettelsesavslag(aktor, fagmiljo)`, kontrollert av `public.kontooperasjon_klarer_konto` under låsen (`intern.las_tilgang`) før Edge-funksjonen gjør noe, og på nytt under låsen i utløseren på `auth.users` når kontoen opprettes (klareringen husker aktøren og fagmiljøet i `kontoreservasjoner`) |
| Serverendepunktene i Vercel for en innlogget (synker, kjemi, kurateringer) | Systemarkitektene | `erSystemarkitekt` i `src/server/tilgang.ts`; jobbene uten bruker (cron, GitHub OIDC, agentnøklene) er som før |

`intern.krev_systemarkitekt(melding)` krever aktivt medlemskap og
systemarkitekt, og gir profilen tilbake; alle funksjonene i tabellen bruker
den eller `intern.er_systemarkitekt` direkte. Edge-funksjonene slår ikke opp
noen rolle (`endepunkt` i `supabase/functions/_edge/kontekst.ts`):
myndigheten avgjøres i databasen i samme kall som handlingen.

Appen viser menyer og knapper etter `public.mine_rettigheter()`
(`{systemarkitekt, administrerer, arbeidsfagmiljo, mine_fagmiljoer,
stoffregister, opprett_bruker, opprett_bruker_i}`; hvert fagmiljø i samme form,
`intern.fagmiljoreferanse`:
`{id, nokkel, navn, standard, apent}`), som
bygger på de samme avgjørelsene som funksjonene og hjelperne, og leses med
`useRettigheter()` (`src/auth/rettigheter.tsx`). Det er et grensesnitt, ikke
en kontroll; hver funksjon kontrollerer på nytt. Testene står i
`src/__tests__/systemrettigheter.test.ts` og i P2d-radene i
`tilgangsmatrise.test.ts`.

## Faginnholdet etter rekkevidden

`supabase/migrations/20261114133000_rekkevidde_faginnhold.sql` (P2a) lar
rekkevidden i `ressursomfang` styre hvem som leser og endrer objektene i
faginnholdet: fagsidene med kortene og referansene (felles), og
laboratorieanalyttene, regelsettene og kommentarene fortolkningen bruker
(lokale). Det følger rettighetsmatrisen i P0-rapporten §5.2, med rollene som
finnes i dag:

| Hvem | Felles publisert | Eget lokalt publisert | Et annet fagmiljøs lokale | Utkast | Endre og publisere |
| --- | --- | --- | --- | --- | --- |
| Vanlig bruker | Ja | Ja | Nei | Nei | Nei |
| Lokal administrator | Ja | Ja | Nei | Eget lokalt | Eget lokalt |
| Redaktør (P5) | Ja | Ja | Nei | Området | Endre området, ikke publisere |
| Systemarkitekt | Ja | Ja | Ja | Alt | Alt |
| Uten aktivt medlemskap | Nei | Nei | Nei | Nei | Nei |

Redaktørene (P5, `docs/redaktorer-og-forslag.md`, «Redaktøransvar») har
ansvar for ett regelsett eller én fagside, for fortolkningen i et fagmiljø,
eller (nasjonalt, av til B2) for alle fagsidene. De leser og endrer utkastene
i området, men publiserer ikke; det gjør de lokale administratorene og
systemarkitektene som før. Den gamle adminrollen kreves ikke
for faginnholdet og gir ingenting alene: en systemarkitekt eller lokal
administrator uten den (som `maxhag`) har sine rettigheter, og en med bare
rollen har ingen (`er_admin()` står urørt for resten av appen;
`krev_admin()` er fjernet 20.12.2026). Kliniske regler, verdier og tekster er ikke endret, og ingen data
er flyttet.

**Rettigheten per objekt.** Tre hjelpere bygger på
[hjelperne for tilgang per fagmiljø](#hjelperne-for-tilgang-per-fagmiljø):

| Funksjon | Svarer |
| --- | --- |
| `intern.kan_lese_objekt(objekt, bruker)` | Rekkevidden kan leses (`intern.kan_lese_omfang`). Nei uten rekkevidde |
| `intern.kan_endre_objekt(objekt, bruker)` | Lokalt: `intern.er_lokal_admin_i` i fagmiljøet. Felles (og grupper): systemarkitekt. Og et redaktøransvar som dekker objektet (`intern.redaktoransvar_dekker`, P5) |
| `public.leser_alt_lokale_innhold()` | Om den innloggede kan lese hvert fagmiljø som har lokalt innhold (`intern.er_medlem_i`). Snarvei for radsikkerhetsreglene; svarer bare om den innloggede |
| `public.kan_endre_lokalt_innhold()` | Om den innloggede har endringsrett til noe av det lokale innholdet, i fagmiljøet det hører til (`intern.kan_endre_omfang`, ett oppslag per rekkevidde). Appen viser redigeringen av fortolkningen etter den; svarer bare om den innloggede. Det samme svaret står i feltet `lokal_endringsrett` i `public.mine_rettigheter()` |
| `intern.krev_endringsrett(objekt, ny)` | Stopper en innlogget uten endringsrett: PT404 «Fant ikke objektet.» når objektet ikke kan leses (samme svar som for et objekt som ikke finnes), ellers 42501. Serverprosessene uten innlogget bruker (migrasjonene, kurateringsagentene, jobbene) berøres ikke |

**Skriveveien.** Porten er `intern.krev_redaktor()` i stedet for
`intern.krev_admin()`: et aktivt medlemskap og endringsrett til noe
(`intern.har_endringsrett_noe`: systemarkitekt, lokal administrator eller redaktør, P5).
Publiseringen og slettingen av referanser krever i tillegg myndigheten over
ressursen (`intern.krev_myndighet`), så en redaktør stoppes der.
Den gjelder `lagre_utkast`, `publiser_utkast`, `gjenopprett_revisjon`,
`slett_referanse`, `opprett_utkast` og de tre `lagre_*regelsett`, og gir forfatteren som før. All lagring, publisering, gjenoppretting og sletting låser
utkastet gjennom `intern.laas_utkast`, også publiseringen fra en
kurateringsgren; der kontrolleres endringsretten først, så et fremmed objekt
heller ikke gir en konflikt (PT409) som røper at det finnes. Et nytt objekt
kontrolleres i `intern.opprett_objekt_som`, etter at det har fått
rekkevidden etter regelen: en administrator i B kan ikke lage et objekt som
hører til A, og en lokal administrator kan ikke lage en fagside eller en
referanse. Regelsettene som lagres sammen med kommentarene
(`lagre_intervallregelsett`, `lagre_scenarioregelsett`,
`lagre_thc_regelsett`), kontrollerer regelsettet før kommentarene.

**Lesingen.** Hver tabell i faginnholdet (ressurskatalogens tabeller per
objekt, og `referansekoblinger`) har to endringer:

- Den begrensende regelen `rekkevidde` for `authenticated`: raden hører til
  et objekt den innloggede kan lese.
- De tillatende reglene som slapp utkastene (og revisjoner som aldri er
  publisert) gjennom for den gamle adminrollen (`er_admin()`), slipper dem nå
  gjennom bare med endringsrett til objektet: `public.kan_se_utkast()`
  (systemarkitekt eller lokal administrator, med eller uten rollen) og
  endringsretten til objektet raden hører til. Ellers er de som før.
  (`objektpubliseringer` har ingen utkast.) Kravet står i den tillatende
  regelen og ikke i en egen begrensende, så planleggeren ser det samme som
  før for dem uten endringsrett.

Reglene slår opp rekkevidden på primærnøkkelen i `ressursomfang`, utenom
snarveiene under «Ytelse», og bruker
`public.mine_lesbare_fagmiljoer()`, `public.mine_administrerte_fagmiljoer()`
og `public.er_systemarkitekt()`, som regnes ut én gang per spørring.
Visningene (`objektstatus`, `objekthistorikk`, `objektutgaver`,
`referansebruk`) er `security_invoker` og arver dem. `innholdsendringer`
leses direkte bare av systemarkitektene, `innholdshendelser` bare for objekter
den innloggede kan lese (systemarkitektene ser disse to og
`slettede_referanser` også uten den gamle adminrollen). `public.les_endringslogg` (`security definer`)
viser bare objektene den innloggede kan lese, og utkastene bare med
endringsrett til alle sidens objekter. De andre lesefunksjonene for
faginnholdet (`les_stoff`, `les_kommentarer`, `les_intervallregelsett` og de
andre) kjøres som den innloggede, så reglene gjelder. Fagsidefunksjonene som
går forbi radsikkerheten (`les_sideversjon`, `les_sideversjoner`,
`les_bivirkninger`), leser bare publisert felles innhold; stoffregisterets
utkast (`les_stoffregister`) er bare for systemarkitektene
([Systemrettighetene](#systemrettighetene)).

**Appen** viser redigeringen av fagsidene bare for systemarkitektene, og
redigeringen av fortolkningen for administratorene som har endringsrett i
fagmiljøet den hører til (`public.kan_endre_lokalt_innhold()`: lokal
administrator der eller systemarkitekt). Appen leser svaret i rettighetene
(`lokal_endringsrett` i `mine_rettigheter()`, #1076) og spør funksjonen selv
bare når en database mangler feltet. Å administrere et annet fagmiljø
gir den ikke. Databasen avgjør; appen viser bare det brukeren får gjøre.
Siden P4b gjelder svaret fortolkningen i arbeidskonteksten
([Fortolkningen per fagmiljø](#fortolkningen-per-fagmiljø)), også før den har
egne regler.

**Ytelse.** Målt i testdatabasen i minnet med syntetiske fagsider i
produksjonens størrelse, dagens regelsett og produksjonens arbeidsminne
(`src/__tests__/ytelse/rekkeviddeytelse.test.ts`, median av 5 kall, 14.11.2026).
Testdatabasen kjører Postgres i WebAssembly med én tråd, så tidene er
lengre enn i produksjonen; det er forholdet som teller:

| Kall | Før P2a | Etter P2a |
| --- | --- | --- |
| `les_stoff`, publisert, vanlig bruker | 10 ms | 19 ms |
| `les_stoff`, utkast, systemarkitekt | 10 ms | 18 ms |
| `les_stoffer`, publisert, vanlig bruker | 555 ms | 568 ms |
| `les_referanser`, publisert, vanlig bruker | 166 ms | 203 ms |
| `les_intervallregelsett`, publisert, vanlig bruker | 4 ms | 7 ms |
| `les_intervallregelsett`, utkast, lokal administrator | 3 ms | 8 ms |
| `les_kommentarer`, publisert, vanlig bruker | 76 ms | 120 ms |
| `les_scenarioregler`, publisert, vanlig bruker | 67 ms | 118 ms |
| `les_endringslogg`, en analytt, vanlig bruker | 134 ms | 127 ms |
| `les_endringslogg`, en fagside, systemarkitekt | 1870 ms | 1738 ms |

Tidene varierer med 20–40 % mellom kjøringene. Reglene koster noen
millisekunder per kall, og kommentarene og scenarioreglene (som leses én gang
når fortolkningen åpnes) tar rundt 1,6 ganger så lang tid. Det kommer av at
planleggeren ikke kjenner svarene fra hjelperne på forhånd og velger en
annen rekkefølge for sammenføyningene, ikke av oppslag per rad. To snarveier
holder kostnaden nede: den som kan lese alt lokalt innhold som finnes
(`public.leser_alt_lokale_innhold()`: systemarkitektene, og i dag alle i OUS
Klinisk farmakologi), slipper oppslaget per rad, og uten endringsrett til noe
(`public.kan_se_utkast()`) slås endringsretten ikke opp. Den første målingen,
uten snarveiene, ga 2–6 ganger lengre tid for kommentarene, scenarioreglene og
referansene, og en egen begrensende regel for utkastene ga rundt 2 ganger
for kommentarene og scenarioreglene. En lokal administrator som ikke er
systemarkitekt, får ikke lenger utkastene av fagsidene (`les_stoffer` med
utkast: 543 ms før, 2 ms etter), fordi felles utkast bare er for
systemarkitektene.

**Tester.** `src/__tests__/rekkevidde.test.ts` bygger persongalleriet med
felles innhold, dagens regelsett og et regelsett og to kommentarer flyttet til
B, og prøver: at hver tabell har reglene; at hver person ser nøyaktig fasiten
i hver tabell (det personen så før P2a, regnet med reglene fjernet i en
transaksjon som rulles tilbake og med utkastene for alle med endringsrett til
noe, deretter med bare det personen kan lese og utkastene bare med
endringsrett), og at en vanlig bruker i A og systemarkitekten ser det
samme som før; skriveveiene for hver rolle, også med et annet fagmiljøs ID og
en ID som ikke finnes; og endringsloggen og kommentarlesingen. Matrisen i
`tilgangsmatrise.test.ts` har P2a-scenarioene som `avvist` i dag.

**Tilbakeføring.** En ny migrasjon som fjerner reglene `rekkevidde`, setter
de tillatende reglene i faginnholdet tilbake til `er_admin()`, fjerner
regelen på `ressursomfang` og rettigheten nettleseren fikk der, og setter `intern.laas_utkast`,
`intern.opprett_objekt_som`, `public.les_endringslogg` og de tre
`lagre_*regelsett` tilbake til definisjonene i migrasjonene før. Hjelperne
per objekt, `public.leser_alt_lokale_innhold()` og
`public.kan_endre_lokalt_innhold()` fjernes til slutt (appen leser da ingen
rett til å redigere fortolkningen, og viser ingen redigering).

## Fortolkningen per fagmiljø

P4b lar flere fagmiljøer ha samme analyttkode med hver sine regler og
kommentarer, uten at de blandes
(`supabase/migrations/20261114202000_fortolkning_per_fagmiljo.sql`, P0 §2.6 og
§6.2).

**Arbeidskonteksten.** Fortolkningen bruker alltid nøyaktig ett fagmiljø:
den innloggedes aktive primærmedlemskap i et aktivt fagmiljø
(`intern.arbeidsfagmiljo(bruker)`, for oppslagene
`public.mitt_arbeidsfagmiljo()`), eller for en systemarkitekt fagmiljøet hen
har valgt å se (under). Uten det finnes ingen regler å bruke: ingen får et
annet fagmiljøs regler som reserve.
Appen får fagmiljøet med navnet i `mine_rettigheter().arbeidsfagmiljo` og
viser det i meldingen når regler mangler. Byttes det, tømmer appen reglene
den har, før de nye hentes (`useKontekstbytte`).

**Å velge arbeidsfagmiljø.** Den som er aktivt medlem av flere fagmiljøer,
velger selv hvilket hen arbeider i (Peders valg 15.11.2026), i toppmenyen, der
ikonet og navnet på fagmiljøet står foran kontoen (`Fagmiljomeny`, siden
1.12.2026; før i kontomenyen og ved navnet på forsiden). Sidene skriver ikke
fagmiljøet øverst, og den som bare har ett, ser det ikke. Valget er primærmedlemskapet og lagres på
serveren: `public.velg_arbeidsfagmiljo(fagmiljo)`
(`20261115020000_velg_arbeidsfagmiljo.sql`) gjør det valgte medlemskapet
primært, bare for den innloggede selv og bare blant egne aktive medlemskap i
aktive fagmiljøer, med begrunnelsen og den innloggede som aktør i
tilgangsloggen (P0 §2.6). Det flytter fortolkningen og ingenting annet:
lesing og deltakelse følger alle aktive medlemskap som før. Uten dette ble
alle stående i det første fagmiljøet, fordi et nytt medlemskap ikke blir
primært når kontoen alt har et (`intern.gi_medlemskap`).
`mine_rettigheter().velgbare_fagmiljoer` er fagmiljøene det kan velges blant
(for andre enn systemarkitektene de samme som `mine_fagmiljoer`);
med ett vises ikke valget, med mindre det ikke er det hen arbeider i (som når
det hen arbeidet i, er arkivert; da arbeider hen ikke i noe til hen velger).
Appen tar i bruk rettighetene byttet gir, og et eldre svar fra
`mine_rettigheter()` overskriver aldri et nyere (`useKontoensSvarMedSjekk`).
Det som hentes for arbeidskonteksten, følger `arbeidskontekst` i
`src/auth/rettigheter.tsx`: å miste arbeidsfagmiljøet er et bytte som det
andre, så katalogen og reglene fra det forrige tømmes og fortolkningen
stopper til et nytt er valgt. Prøvd i `src/__tests__/arbeidsfagmiljo.test.ts`,
`arbeidsfagmiljovalg.test.tsx` og `arbeidskontekst.test.tsx`.

**Systemarkitektene velger fritt.** En systemarkitekt kan velge et hvilket
som helst aktivt fagmiljø under «Fagmiljø», også et hen ikke er medlem av
(Peders ønske 16.11.2026,
`20261116100000_arkitektens_visningsfagmiljo.sql`). Det er et visningsvalg,
ikke et medlemskap: det lagres i `public.visningsfagmiljoer`, som bare
`velg_arbeidsfagmiljo` skriver og nettleseren ikke når, og medlemskapene,
primærmedlemskapet og tilgangsloggen røres ikke. Det gir ingen tilgang
systemarkitekten ikke alt har (`intern.er_medlem_i`, `intern.er_lokal_admin_i`):
fortolkningen, analyttkatalogen, rommene i diskusjonene på
fortolkningssidene og nye lokale objekter følger da det valgte fagmiljøet.
Valget gjelder bare så lenge personen er systemarkitekt og fagmiljøet er
aktivt; ellers er arbeidskonteksten igjen primærmedlemskapet. Velger hen et
fagmiljø hen er medlem av, fjernes visningsvalget og primærmedlemskapet
velges som for alle andre. I menyen er fagmiljøene hen ikke er medlem av,
merket «Ikke medlem».

**Fagmiljøet på reglene.** `laboratorieanalytter`, `intervallregelsett`,
`scenarioregelsett`, `scenarioanalytter` og `thc_regelsett` har kolonnen
`fagmiljo_id`. Den settes av databasen fra rekkevidden objektet har
(`intern.gi_fortolkningsfagmiljo`, ved hver innsetting og endring) og kan
ikke settes fra nettleseren. Flytter en systemarkitekt et objekt til et
annet fagmiljø (`ressursomfang`, loggført), følger kolonnen med. En flytting
som ville latt et regelsett bruke kommentarer i et annet fagmiljø, stoppes
(`intern.kommentarer_paa_tvers`), enten det er regelsettet eller en kommentar
det bruker som flyttes; regelsettet og kommentarene flyttes derfor sammen, i
én oppdatering. De nye unike
nøklene har fagmiljøet med: én analytt, ett regelsett og ett
THC-syreregelsett per kode eller modul i hvert fagmiljø, kontrollert også av
lagringsfunksjonene med de samme meldingene som før.

**Reglene databasen håndhever:**

1. Alle oppslag etter kode eller modul gir bare arbeidskontekstens:
   `finn_intervallregelsett`, `les_intervallregelsett`, `les_scenarioregler`
   (også kommentarene), `les_thc_regelsett`, visningen
   `stoffsider_uten_kode` og endringsloggen for en analytt eller modul
   (`intern.endringsrotter`). Radsikkerheten fra P2a står i tillegg: en
   bruker som bare er medlem i A, får aldri B sine rader, heller ikke direkte
   i tabellene eller med en manipulert ID.
2. Et fagmiljø uten egne regler får ingen. Appen viser den tydelige stoppen
   som fantes fra før («Det finnes ingen publiserte fortolkningsregler for …
   i <fagmiljø>»), aldri svaret fra OUS Klinisk farmakologi.
3. Et nytt lokalt objekt hører til arbeidskonteksten til den som lager det
   (`intern.nytt_lokalt_fagmiljo`, brukt av `intern.ressursomfang_for`); en
   innlogget uten arbeidskontekst får ikke lage noe lokalt. Migrasjonene og
   importene, uten innlogget, lager det i OUS Klinisk farmakologi som før.
4. Et regelsett kan bare peke på kommentarer i sitt eget fagmiljø
   (`intern.krev_kommentarer_i_fagmiljoet` på `intervallregler`, cut-off i
   `intervallregelsett`, `scenarioplasseringer` og `thc_tekstbolker`).
5. Fortolkningsregler, laboratorieanalytter og kommentarer kan ikke gjøres
   felles (D4): `intern.fortolkningsfagmiljo` stopper det. Deling krever en
   egen, særskilt godkjent endring.
6. En diskusjon på fortolkningen (`fortolkning:<kode>`) hører til
   arbeidskonteksten til den som starter den, og beholder rekkevidden sin
   ([Samhandlingen](#samhandlingen)). En bruker med medlemskap i to
   fagmiljøer ser trådene fra begge på samme side; det rettes når bytte av
   fagmiljø kommer.
7. Redigeringen av fortolkningen vises for den som har endringsrett i
   arbeidskonteksten (`public.kan_endre_lokalt_innhold()`): lokal
   administrator der, eller systemarkitekt.

Referanseområdene på fagsidene er felles (D4) og kobles til koden gjennom
laboratorieanalytten i arbeidskonteksten; de overstyres ikke lokalt.
Analyttkatalogen, analyttkoblingene til stoffene og EtG/EtS-tekstene står i
databasen per fagmiljø siden P4c
([Analyttkatalogen per fagmiljø](#analyttkatalogen-per-fagmiljø)).

**De gamle nøklene.** De globale unike nøklene (én per kode i hele
databasen: `laboratorieanalytter_kode_entydig`,
`intervallregelsett_analyttkode_entydig`, `scenarioregelsett_modul_idx`,
`scenarioanalytter_kode_idx`, `thc_regelsett_ett_idx`) er fjernet i
`20261115050000_fjern_globale_fortolkningsnokler.sql`, etter Peders
godkjenning (P0 §6.2, `supabase/AGENTS.md`). Migrasjonen stopper hvis en rad
mangler fagmiljø eller en av nøklene per fagmiljø mangler. Nå kan to
fagmiljøer ha samme kode og modul med hver sine regler og kommentarer; innenfor
ett fagmiljø er det fortsatt ett regelsett per kode og modul. Tilbakeføringen
(nøklene inn igjen) står i migrasjonen og går så lenge ingen kode finnes i to
fagmiljøer.

**Tester.** `src/__tests__/fortolkningPerFagmiljo.test.ts` prøver
arbeidskonteksten for hver person i persongalleriet; at A får nøyaktig de
samme regelsettene som den gamle lesingen ga; den tydelige stoppen i B, også
for systemarkitekten med B som arbeidskontekst; at B sine egne regler,
analytter og kommentarer ikke når A; at et regelsett ikke kan peke på et annet
fagmiljøs kommentarer; at bare nøklene per fagmiljø står, og at samme kode
gir hvert fagmiljø sitt uten at en endring i B rører A; rekkevidden til nye og
flyttede objekter; og endringsloggen og diskusjonene. De kliniske fasitene
(`fortolkningUendret.test.ts`, `steg2regler.test.tsx`,
`intervallregelsett.test.ts`, THC- og scenariotestene) kjøres uendret for OUS
Klinisk farmakologi.

**Tilbakeføring.** En ny migrasjon som setter funksjonene og visningen tilbake
til definisjonene i migrasjonene før, fjerner utløserne og de nye nøklene, og
tar bort kolonnene. Ingen data endres.

## Analyttkatalogen per fagmiljø

P4c flytter det som er laboratoriets eget, ut av klientpakken og inn i
databasen per fagmiljø (P0 §2.5 og §3):
`supabase/migrations/20261114230000_analyttkatalog_per_fagmiljo.sql`
(tabellene og lesingen), `…230100_analyttkatalog_ous_import.sql` (katalogen
til OUS Klinisk farmakologi) og `…230200_etg_regler_import.sql` (EtG og EtS).

**Katalogen.** Fire tabeller, alle med `fagmiljo_id`:
`analyttkatalog_metoder` (analysemetodene i filterets rekkefølge, som også gir
fargen og hurtigtasten), `analyttkatalog_oppforinger` (oppføringene i søket:
navn, gruppe, metode, kategori, enhet, måleområde, grensene for
antihypertensivene, søkeord og hvordan oppføringen fortolkes — med
konsentrasjonsbånd, som scenariomodul, THC-syre, EtG/EtS eller benzoylekgonin i
urin, `be_urin`, se [benzoylekgonin-urin.md](benzoylekgonin-urin.md)),
`analyttkatalog_koder` (analyttkodene hver oppføring dekker, hver kode høyst
én gang per fagmiljø, med referanseområdet fortolkningen viser). Katalogen
kjenner ingen stoffer eller fagsider (`docs/domener.md`). Tabellene
har radsikkerhet uten regler og ingen rettigheter for nettleseren. Den eneste
veien inn er `public.les_analyttkatalog()`, som gir katalogen til
arbeidskonteksten ([Fortolkningen per fagmiljø](#fortolkningen-per-fagmiljø))
med fagmiljøets navn, og ingenting annet. Funksjonen tar ingen argumenter, så
et annet fagmiljø kan ikke bes om. Katalogen endres med en ny migrasjon; appen
skriver ikke til den.

**Typene appen kjenner.** Appen avviser hele katalogen når den har en type
den ikke kjenner. Den sender derfor typene den kjenner, i overskriften
`x-far-fortolkningstyper` (kommaskilt, fra `FORTOLKNINGSTYPER`), og katalogen
gir bare oppføringene av dem, og bare metodene som har noen av dem eller ingen
oppføringer i det hele tatt
(`20261124140000_analyttkatalog_etter_klientens_typer.sql`). En app uten
overskriften er fra før den kom, og får de fire typene som fantes da
(`konsentrasjon`, `scenario`, `thc`, `etg`). Slik beholder en fane med en eldre
app katalogen sin når en ny type legges inn, også når fagmiljøet byttes, og en
ny type kan aktiveres uten å vente på at alle har oppdatert. En ny type legges
bare til i `FORTOLKNINGSTYPER`; listen for appene uten overskrift endres
aldri. Utrullingen kan skje i hvilken som helst rekkefølge: en database uten
endringen ser bort fra overskriften (`src/__tests__/analyttkatalogTyper.test.ts`).
Modellen for benzoylekgonin i urin forhandles på samme måte, med formene appen
kjenner (`x-far-be-urin-modellformer`, docs/benzoylekgonin-urin.md).

**Appen.** Katalogen hentes når appen åpnes, før noe tegnes opp
(`src/katalog/Analyttkatalogkilde.tsx`, `App.tsx`), og settes opp på nytt når
arbeidskonteksten byttes, så ingenting fra det forrige fagmiljøet blir
stående. Den lagres ikke i nettleseren. Søket i fortolkningen, filteret med
metodene, fortolkningsmodulene, referanseområdene i steg 2 og endringsloggen
bruker den hentede katalogen. Fagsidene, stoffregisteret og fagsøket bruker
den ikke (`docs/domener.md`). Klientpakken har ingen katalog: `src/domain/analyttkatalog.ts`
har bare formen, og `lesKatalogdata` avviser et svar som ikke har den.

**Tydelig stopp.** Et fagmiljø uten egen katalog får en tom en, og
fortolkningen viser «Analyttkatalogen mangler: Fortolkningen er ikke satt opp
for <fagmiljø> ennå» i stedet for søket. Kunne katalogen ikke hentes, står
feilen med «Prøv igjen». Det finnes ingen reserve: aldri katalogen til OUS
Klinisk farmakologi, verken fra klientpakken, fra søkeindeksen eller fra
nettleserens lager.

**EtG og EtS.** Tilfellene og kommentartekstene sto i `src/domain/etg.ts`. De
er nå scenarioregelsettet for modulen `etg` med tre kommentarobjekter, i OUS
Klinisk farmakologi, ordrett slik de sto (grunnlaget:
`src/domain/__tests__/fasit/etg-import.json`, `scripts/etg-import.ts`).
Modulen viser ett valg per scenario, i regelsettets rekkefølge, med «Begge
påvist» når alle kodene er påvist; et regelsett med forholdstall eller
manuell vurdering kan den ikke vise, og da sier den fra. Redigeringen av
reglene i appen er ikke laget for modulen ennå; til da endres de med en
migrasjon.

**Referanseområdene.** Hver kode har sitt eget referanseområde
(`analyttkatalog_koder.referanseomrade`), som fortolkningen viser over
knappene i steg 2. Fortolkningen leser ikke datakortene på fagsidene
(`docs/domener.md`, 18.11.2026); verdiene ble kopiert én gang fra kortene den
viste fram til da, og endres med en migrasjon. Et fagmiljø uten egne verdier
viser ingen.

**Koblingene fra før.** Før 18.11.2026 var kodene koblet til stoffene
(`analyttkatalog_koblinger`, `analyttkoblede_stoffer`), og fortolkningen leste
referanseområdet fra kortet på siden til kodens primære stoff, etter
`analyttkatalog_koder.forbindelse` og `.datakort` (#395 punkt 3). Alt dette er
slettet, etter Peders ja (`20261118120000_koblingene_fjernet.sql`, #405).

**Importgrunnlaget.** Katalogen til OUS Klinisk farmakologi ble importert fra
filene som sto i klientpakken (`src/domain/ouskatalog.ts`, som leser
`src/data/analytter.json`, `antihypertensiver.json`, `aliaser.json` og
`analyttkoblinger.json`). De står igjen for importskriptet og testene av de
kjørte migrasjonene;
byggekontrollen (`scripts/kontroller-vegg.mjs`, `LABORATORIEDATA`) stopper en
pakke, også bak innloggingsveggen, som drar dem inn. THC-kurvene
(`src/domain/thcKurver.ts`) er ikke en del av katalogen og står der de sto
(D4, #374).

**Tester.** `src/__tests__/analyttkatalogPerFagmiljo.test.ts` prøver at
importene er de grunnlaget gir; at A får nøyaktig katalogen, metodene
og EtG/EtS-tilfellene som sto i klientpakken før (kontrollsummer
regnet av `main` før flyttingen), og EtG/EtS-tekstene ordrett; at B, også
systemarkitekten med B som arbeidskontekst, og en uten aktivt medlemskap får
en tom katalog og ingen EtG-regler; at tabellene ikke kan leses direkte; og
at en ny kjøring av importene ikke endrer noe. De kliniske fasitene kjøres
uendret med katalogen til OUS Klinisk farmakologi. `referanseomrader.test.ts`
prøver kopieringen av referanseområdene, og `koblingeneFjernet.test.ts` at
kortet med OUS-koden fikk forbindelsen og at koblingene er borte.
`stoffside.test.tsx` prøver et annet fagmiljø med egne koder og et uten katalog.

**Tilbakeføring.** En ny migrasjon som fjerner funksjonen og tabellene, og
regelsettet og kommentarene for `etg`; appen før P4c bruker dem ikke.

## Katalogvaktene

`src/__tests__/tilgangskatalog.test.ts` kontrollerer databasen bygd av alle
migrasjonene, og stopper:

- en tabell i et skjema nettleseren når (i dag bare `public`) uten
  radsikkerhet, og en visning uten `security_invoker`;
- en funksjon nettleseren kan kalle uten erklært kontroll i
  `src/__tests__/data/funksjonskontroller.ts`, en erklæring for en funksjon
  som ikke finnes, og en erklæring som ikke kan stemme med funksjonen.

Kategoriene beskriver kontrollen funksjonen har i dag:

| Kontroll | Betyr |
| --- | --- |
| `offentlig` | Ren hjelper uten data; også uten innlogging |
| `utloser` | Utløserfunksjon; kan ikke kalles gjennom API-et |
| `innloggingsside` | `security definer` som også kan kalles uten innlogging, men bare gir én innstilling for innloggingssiden: innloggingsmodusen (`intern.innloggingsmodus()`, `docs/innlogging.md`), piloten med tilgangsnøkler (`intern.tilgangsnokkel_pilot()`) eller innloggingen med mobilen (`intern.mobilinnlogging_pa()`) |
| `mobilinnlogging` | `security definer` som bare sender kallet videre til innloggingen med mobilen: PC-ens del, også uten innlogging (`intern.mobilinnlogging_start`, `intern.mobilinnlogging_status`), og mobilens oppslag av koden for den innloggede (`intern.mobilinnlogging_foresporsel`) (`docs/mobilinnlogging.md`); bryteren og kravene står der |
| `radsikkerhet` | Kjøres som den innloggede; radsikkerheten avgjør |
| `felles-lesing` | `security definer` som leser felles data uten egen kontroll |
| `innlogget` | `security definer` som bare krever innlogging, også for skriving |
| `eier` | `security definer` som bare rører den innloggedes egne rader |
| `kontomyndighet` | `security definer` som svarer etter den innloggedes myndighet over kontoer (`intern.kontoavslag`) |
| `medlemskapsmyndighet` | `security definer` som endrer eller viser medlemskap etter den innloggedes myndighet i fagmiljøet (`intern.medlemskapsavslag`, P3) |
| `redaktormyndighet` | `security definer` som gir, tar tilbake eller viser redaktøransvar etter den innloggedes myndighet i fagmiljøet eller som systemarkitekt (`intern.kan_administrere_redaktoransvar`, P5) |
| `stillingsmyndighet` | `security definer` som setter eller viser stillingen til en bruker etter den innloggedes myndighet (`intern.stillingsavslag`, `docs/stillinger.md`) |
| `admin-utvidet` | Innlogget, men en administrator får gjøre eller se mer |
| `admin` | Krever administrator for alt |
| `stoffregister` | Krever rett til å endre stoffregisteret (`intern.krev_registerbruker`) |
| `systemarkitekt` | Krever systemarkitekt for alt (`intern.krev_systemarkitekt` eller `kuratering.admin_aktor`); den gamle adminrollen gir ingenting |
| `rekkevidde` | `security definer` som kontrollerer rekkevidden per fagmiljø og rettigheten per objekt, og kaller selv minst én av hjelperne for tilgang per fagmiljø (`REKKEVIDDEHJELPERE` i `src/__tests__/hjelp/tilgangskatalog.ts`, eller `mine_lesbare_fagmiljoer()`) |
| `systemarkitekt` | `security definer` som krever en systemarkitekt med aktivt medlemskap (`public.er_systemarkitekt()`, eller porten `intern.krev_idevalg_admin()` for idéene og oppgavene) |
| `direktemelding` | `security definer` for direktemeldingene (D5): går gjennom `intern.krev_direktemeldinger(` (aktivt medlemskap og bryteren), og har ingen vei for systemarkitekter eller administratorer. Bare de to i en samtale når den (`docs/direktemeldinger-personvern.md`) |
| `personal` | `security definer` for personalkalenderen: går gjennom `personal.krev_tilgang(`, eller `personal.krev_skrivetilgang(` for det som endrer noe (aktivt medlemskap, funksjonen `personal` i fagmiljøet og rollen i kalenderen), og har ingen vei for systemarkitekter eller administratorer (`docs/personal-database.md`) |

En ny funksjon nettleseren kan kalle, må føres opp med kontrollen den faktisk
har. Alle kategoriene unntatt `offentlig`, `utloser`, `innloggingsside` og `mobilinnlogging` krever i tillegg aktivt
medlemskap (P2.0), og `tilgangsinnganger.test.ts` stopper en tabell eller
`security definer`-funksjon uten den kontrollen. P2a–d bytter `admin`,
`innlogget` og `felles-lesing` ut med rettigheter per fagmiljø.

Kartleggingen av alle datainngangene, persongalleriet til tilgangstestene og
de negative scenarioene for P2 står i `docs/p2-0-forberedelse.md`.
