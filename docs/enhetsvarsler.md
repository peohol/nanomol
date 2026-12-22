# Varsler på enheten for flere formål

Leses når et prosjekt vil sende varsler til mobilen eller PC-en (push) om noe
annet enn chatten, og når den felles infrastrukturen endres. Bestilt i
[#600](https://github.com/peohol/ousfar/issues/600) for påminnelsene i
personalkalenderen ([personal.md](personal.md) §8.9), men felles for alle
prosjektene. Eies av Nanomol Dev; reglene, tekstene og innstillingene for hvert
formål eies av prosjektet som eier formålet.

Varslene om nye chatmeldinger var først, og står i
[chatvarsler.md](chatvarsler.md): det som er felles (abonnementene per enhet,
krypteringen, tjenestearbeideren, nøklene og Edge-funksjonen
`chatvarsel-utsending`), er beskrevet der og brukes av alle formålene. Navnene
med `chatvarsel` er fra den gang; de er beholdt fordi de er rullet ut med
hemmeligheter og Vault-navn.

## Kort fortalt

- **Én bryter per enhet.** «Varsler på denne enheten» står øverst i
  varselinnstillingene (bjella → ⚙), under overskriften «På denne enheten».
  Chatinnstillingene (bak ⚙ i chatmenyen og i Konto → Innstillinger → Chat)
  har en knapp dit. Bryteren gjelder bare nettleseren den slås på i.
- **Ett valg per formål** under bryteren, som «Chatmeldinger». Valgene gjelder
  den innloggede på alle enhetene hen har slått på. Et formål vises bare for den
  som har det; den som ikke har det, ser ingen spor av det, og serveren svarer
  «Finnes ikke.» på et kall om det.
- **Planlagte varsler.** Et formål kan planlegge et varsel til et bestemt
  tidspunkt, bytte det ut og avlyse det med en nøkkel. Det sendes én gang, til
  rett tid (innen et minutt), og aldri etter fristen.
- **Kontroll rett før utsending.** Medlemskapet, valget, funksjonsbryteren og
  formålets egen kontroll prøves på nytt for hvert varsel rett før det sendes.
- **Personvernet som for chatten.** Innholdet avgjøres i databasen av
  eierprosjektets egne funksjoner, aldri av nettleseren. Varslene slutter ved
  utlogging, avsluttet medlemskap, mistet tilgang og når en annen konto logger
  inn i nettleseren (abonnementet avsluttes på enheten uten å vente på
  serveren). Varselet viser eierprosjektets tittel og tekst, og et trykk
  åpner adressen (dagen, samtalen), men bare når enheten er bundet til
  mottakeren; ellers den faste teksten «Nanomol: Du har et nytt varsel» og
  bare den delen av appen (Chat, Kalender). Ulike formål og nøkler har ulike
  merker, så de ikke erstatter hverandre (#805, docs/chatvarsler.md, «Hva
  varselet viser», med plattformgrensen).

## Formålene

`intern.enhetsvarselformal` har én rad per formål. Eierprosjektet fører den inn
med en migrasjon:

| Kolonne | Hva |
| --- | --- |
| `formal` | Nøkkelen, som `chat` eller `kalender` (`^[a-z][a-z0-9_]{1,30}$`) |
| `funksjon` | Funksjonsbryteren formålet hører til ([fagmiljoer.md](fagmiljoer.md), «Funksjonsbrytere per fagmiljø»), eller tom. Står den, har bare den som har funksjonen i et eget fagmiljø, formålet, og hvert varsel gjelder ett fagmiljø |
| `tilgang` | Valgfri funksjon `(bruker uuid) returns boolean` for om brukeren har formålet ellers. Chatten bruker den for at chatten er slått på |
| `kontroll` | Valgfri funksjon `(bruker uuid, nokkel text, data jsonb, fagmiljo uuid) returns boolean`, kjørt rett før hver utsending: om grunnlaget for varselet fortsatt gjelder (for kalenderen: at tildelingen fortsatt er publisert og er mottakerens). Usant, tomt eller en feil stopper varselet |
| `standard` | Valget før brukeren har valgt selv. Chatten står på; nye formål bør stå av |
| `frist` | Hvor lenge etter tidspunktet varselet fortsatt kan sendes (1 minutt–1 døgn, standard 15 minutter) |
| `sti_monster` | Regulært uttrykk for adressene varslene kan åpne, i tillegg til den felles formen (en adresse i appen, `#/…`, høyst 300 tegn) |
| `rekkefolge` | Rekkefølgen i innstillingene |
| `obligatorisk` | Formålet står alltid på og er ikke et valg: det vises ikke blant valgene og kan ikke slås av (krever `standard`). Det følger likevel bryteren for enheten, utloggingen, medlemskapet, funksjonen og kontrollen (#1243; i dag bare `vaktforesporsel`) |

Databasen kontrollerer at `tilgang` og `kontroll` har formen over. Appen viser
et formål bare når det også står i `VARSELFORMAL`
(`src/enhetsvarsler/formal.ts`) med navn (bare navnet, ingen forklaring). Har formålet egne
innstillinger (som tidspunktene for påminnelsene), legges komponenten der som
`Innstillinger` med `lazy`, så koden bare lastes for dem som har formålet; den
vises under formålets bryter når valget står på.

### Valgene

`public.enhetsvarselvalg` har valget per bruker og formål. Nettleseren når det
bare gjennom `public.mine_enhetsvarselformal()` (formålene den innloggede har,
`[{formal, pa}]`) og `public.sett_enhetsvarselvalg(formal, pa)`, som svarer
`P0002` «Finnes ikke.» for et formål man ikke har.

I appen deler alle stedene som viser «På denne enheten» samtidig (som
varselinnstillingene og «Min plan») den samme tilstanden
(`src/enhetsvarsler/lager.ts`, på `src/hooks/deltlager.ts`), så en bryter slått
av ett sted står av overalt:

- Formålene har ett lager per innlogget bruker, siden valgene gjelder kontoen.
  Endres tilgangskonteksten (arbeidsfagmiljøet og funksjonene), hentes de på
  nytt når lagringene foran er ferdige. Hvert valg lagres for seg, ett om
  gangen og i rekkefølge, og et valg som er gått forbi før det er sendt,
  sendes ikke. En feil forkaster det som venter og henter valgene på nytt;
  imens er bryterne låst, til den siste hentingen i køen er ferdig. Går
  hentingen ikke, vises ingen valg, bare feilen og «Prøv igjen».
- Bryteren for enheten har ett lager per enhet og innlogget bruker, og er låst
  overalt mens den slås på eller av. En avlesning av enheten som er satt i
  gang før en nyere avlesning eller endring, vises ikke. Den står på bare når
  abonnementet på enheten hører til brukeren, og leses på nytt når enheten kan
  være endret (synkroniseringen ved innlogging, eller en annen fane;
  docs/chatvarsler.md, «Abonnementet»).
- Lagrene lever til økten slutter, så et valg lagres ferdig også når man går
  fra siden; feiler det mens ingen ser det, vises feilen neste gang, over det
  som er lagret. Når valgene vises igjen, hentes de på nytt.
- Ved selve øktskiftet (`vedOktskifte`: utlogging, eller en annen som logger
  inn) lukkes alle lagrene med en gang: det som ikke er sendt, sendes ikke, og
  svar som kommer etterpå, vises ikke. Hver lagring (valget per formål og
  abonnementet på enheten) sendes dessuten bare med innloggingen til kontoen
  som satte den i gang (`src/auth/kontobundet.ts`): er en annen logget inn i
  det kallet skal sendes, sendes det ikke.

## De planlagte varslene

`intern.enhetsvarsler` har ett varsel per formål, mottaker og nøkkel. Nøkkelen
velger eierprosjektet (`^[A-Za-z0-9:_.-]+$`, høyst 200 tegn), gjerne med et
prefiks som samler varsler som hører sammen, som `pub:<publisering>:` eller
`vakt:<tildeling>:`. Varslene planlegges bare fra eierprosjektets egne
funksjoner i databasen (`security definer`); nettleseren og Edge-funksjonene
har ingen tilgang til funksjonene under.

| Funksjon | Gjør |
| --- | --- |
| `intern.planlegg_enhetsvarsler(formal, varsler jsonb)` | Planlegger eller bytter ut. `varsler` er en liste med `{bruker, nokkel, tittel, tekst, sti, kl}` og valgfritt `fagmiljo` (påkrevd når formålet har en funksjon), `merke` (standard `<formål>:<nøkkel>`), `data` (til kontrollen) og `senest` (standard `kl` pluss fristen). Gir antallet som ble planlagt eller byttet ut |
| `intern.avlys_enhetsvarsler(formal, nokler text[], bruker default null)` | Avlyser varslene med nøklene, for alle eller én mottaker |
| `intern.avlys_enhetsvarsler_med_prefiks(formal, prefiks, bruker default null)` | Avlyser alle med nøkler som begynner med prefikset, i én operasjon |
| `intern.erstatt_enhetsvarsler(formal, prefiks, varsler jsonb)` | Erstatter alle med prefikset med `varsler`, i én operasjon: de som ikke er med lenger, avlyses, resten planlegges eller byttes ut. Til en ny eller trukket publisering. Gir `{planlagt, avlyst}` |

Reglene:

- **Tidspunktet lagres i UTC** (`timestamptz`). Eierprosjektet regner om fra
  fagmiljøets lokale tid, også ved sommertid, for eksempel
  `('2027-03-27'::date + time '15:00') at time zone 'Europe/Oslo'`.
- **Utbytting.** Samme mottaker og nøkkel gir det samme varselet. Et nytt
  innhold eller tidspunkt bytter det ut (`versjon` øker), så det aldri blir to.
  Et uendret varsel skriver ingenting. En enhet som alt har fått varselet til
  et tidspunkt, får det ikke igjen når bare innholdet byttes ut
  (`tidsversjon`); et nytt tidspunkt gir et nytt varsel.
- **Sendt er sendt.** Et varsel som alt er sendt, røres ikke når det planlegges
  på nytt til samme tidspunkt, og kan ikke avlyses; det blir stående et døgn
  etter fristen nettopp for at det ikke skal sendes igjen. Et nytt tidspunkt
  gjør det til et nytt varsel.
- **Fristen.** Et varsel med fristen passert planlegges ikke og sendes ikke.
  Fristen er høyst et døgn etter tidspunktet.
- **Innholdet.** Tittel (høyst 80 tegn), tekst (høyst 240) og adresse kommer
  fra eierprosjektets funksjon, aldri fra det en bruker har skrevet. Tekst som
  ligner et fødselsnummer, avvises ([pasientopplysninger.md](pasientopplysninger.md)).
  `data` (høyst 2 kB) er for kontrollen, ikke for visning, og skal ikke ha
  tekst fra brukerne. Tittelen og teksten vises på enheten (også på
  låseskjermen) når den er bundet til mottakeren, så hva de kan si, avgjøres
  av eierprosjektet og Peder (for kalenderen B7 i personal.md og #691).
  Peders beslutning 8.12.2026 (#805) tillater hendelsestype, navn og egne
  publiserte oppgaver, aldri meldings- eller kommentartekst, brukerskrevne
  titler eller andre personalopplysninger.
- Feil form gir `22023` (eller `23514` fra en regel i tabellen), og ingenting
  planlegges.

## Utsendingen

1. **Klokken.** pg_cron kjører `intern.enhetsvarsel_klokke()` hvert minutt
   (jobben `enhetsvarsler`). Er et varsel klart, ber den Edge-funksjonen
   `chatvarsel-utsending` om utsendingen med pg_net, som chatten
   (`intern.chatvarsel_vekk`). Et varsel som planlegges til et tidspunkt som
   alt er passert, ber om utsendingen med en gang. Én gang i timen rydder
   klokken også loggen etter alle de planlagte jobbene
   (`intern.rydd_jobblogg()`, `docs/db-maling.md`, «Planlagte jobber»), siden
   pg_cron ikke gjør det selv.
2. **Kontrollen.** `public.enhetsvarsel_hent()` tar varslene som skal sendes,
   og kjører `intern.enhetsvarsel_tillatt` for hvert: aktivt medlemskap,
   valget for formålet, funksjonen i varselets fagmiljø, formålets `tilgang`
   og `kontroll`. Det som ikke er tillatt, eller går til en mottaker uten
   enheter, blir ferdig uten å sendes.
3. **Sendingen.** Edge-funksjonen sender chatvarslene og de planlagte
   varslene med den samme koden (`sendFraKilde` i
   `supabase/functions/_edge/enhetsvarsler.ts`): ett varsel til hver av
   mottakerens enheter, kryptert for den ene nettleseren, med emnet (`Topic`)
   fra varselets ID (chatvarslene har et ugjennomsiktig emne per samtale og
   abonnement, docs/chatvarsler.md, «Emnet»). Det som sendes, er den faste
   teksten og delen av appen i feltene enhver tjenestearbeider leser, og
   tittelen, teksten, adressen og merket fra databasen for seg, med
   mottakeren (`informativt`, `tilEnheten` i `_delt/enhetsvarsel.ts`;
   `enhetsvarsel_hent` gir `mottaker`). Tjenestearbeideren viser innholdet
   bare når enheten er bundet til mottakeren (docs/chatvarsler.md, «Hva
   varselet viser»), og en eldre viser bare den faste teksten
   («Oppdateringen»). Mens det sendes, holder databasen varselet, så to
   utsendinger aldri sender det samme.
   - **Den siste kontrollen.** Rett før push-kallene kontrollerer
     `public.enhetsvarsel_bekreft(varsler)` alt på nytt for hvert varsel og
     hver enhet. Varselet må ikke være avlyst, ferdig eller byttet ut (samme
     `versjon`), og fristen må ikke være passert. Enheten må ikke ha fått det,
     og den må fortsatt være mottakerens abonnement. Til slutt må
     `intern.enhetsvarsel_tillatt` si ja. Det som ikke består, sendes ikke.
     Det kvitteres som `stoppet`, så databasen slipper varselet med en gang,
     og `enhetsvarsel_hent` avgjør det neste gang. Et varsel som er byttet ut,
     sendes i neste runde med det nye innholdet.
   - **Levetiden hos push-tjenesten** (`TTL`) er tiden som er igjen til
     fristen. Den regnes fra før den siste kontrollen, og ett sekund
     (`MARGIN_SEKUNDER`) trekkes fra for krypteringen og kallet. En enhet som
     er av, får derfor aldri et planlagt varsel etter fristen. Chatvarslene
     beholder ett døgn (`LEVETID_SEKUNDER`).
   - **Reservasjonen.** `enhetsvarsel_hent` holder varselet i ett minutt
     (`chatvarsel_laas()`, `neste_kl`). Hvert push-kall har et tidsavbrudd på
     ti sekunder, så en utsending kvitterer normalt lenge før det. Byttes
     innholdet ut til samme tidspunkt, beholdes reservasjonen, så en annen
     utsending ikke sender samtidig. Feiler utsendingen, sendes det nye
     innholdet etterpå. Kvitteres det aldri, er varselet ledig igjen når
     minuttet er gått.
4. **Kvitteringen.** `public.enhetsvarsel_kvitter(utfall)` fører hver enhet som
   har fått det (`sendt_til`). Varselet er ferdig når alle mottakerens enheter
   har fått det. En midlertidig feil prøves igjen bare for de enhetene som
   mangler, etter 1, 4, 9 … sekunder, høyst fem ganger. Svarer push-tjenesten
   at et abonnement er borte, slettes det. Et svar på en eldre versjon med det
   samme tidspunktet gjelder, fordi enheten har fått varselet til det
   tidspunktet, så det ikke sendes en gang til. Et svar fra før tidspunktet ble
   endret, gjelder ikke.
5. **Visningen.** Tjenestearbeideren (`public/chatvarsler.js`) viser varselet og
   åpner adressen ved trykk. Adressen må ha den felles formen
   (`VARSELSTI` i `supabase/functions/_delt/enhetsvarsel.ts`), som databasen,
   Edge-funksjonen og tjenestearbeideren alle kontrollerer.

### Hva som kan garanteres

- **Den siste kontrollen er grensen.** Det som er avlyst, byttet ut, ikke
  lenger tillatt, logget ut eller over fristen da `enhetsvarsel_bekreft`
  kjørte, sendes ikke. En endring som lagres etter kontrollen, kan ikke
  stoppe push-kallet som følger. Det gjelder bare tiden mellom kontrollen og
  push-kallet, normalt millisekunder: svaret fra databasen, krypteringen og
  selve kallet til push-tjenesten. Da har enheten fått det gamle varselet, og
  det kan ikke trekkes tilbake.
  - Er innholdet byttet ut til samme tidspunkt, får enheten ikke det nye i
    tillegg (`tidsversjon`), heller ikke fra en annen utsending samtidig
    (reservasjonen).
  - Er tidspunktet endret, kommer det nye til sin tid og erstatter det gamle
    på enheten, fordi de har samme merke.
  - Et avlyst varsel som alt er levert, blir stående på enheten.
- **Ingen levering etter fristen**, heller ikke til en enhet som har vært av,
  fordi levetiden hos push-tjenesten slutter ved fristen.
- **Høyst ett varsel per enhet og tidspunkt**, med to unntak:
  - Får Edge-funksjonen ikke svar fra push-tjenesten (tidsavbrudd), prøves det
    igjen. Har push-tjenesten likevel levert det første, viser enheten det
    samme varselet på nytt i stedet for det forrige (samme merke).
  - Kvitterer en utsending aldri (den stopper underveis), kan en annen sende
    når reservasjonen er utløpt etter ett minutt.

**Ryddingen.** Ved hver henting og i nattjobben
(`.github/workflows/gruppechat-lagringstid.yml`, «Planlagte varsler på
enheten») blir det som har passert fristen, ferdig, og det som har stått et
døgn etter fristen, slettes (`intern.rydd_enhetsvarsler()`). Tabellen er ikke
med i sikkerhetskopiene: varslene er flyktige, og et gammelt varsel etter en
gjenoppretting ville vært feil.

**Kostnaden.** Klokken er én liten spørring i minuttet mot en indeks, og et
kall til Edge-funksjonen bare når noe skal sendes. Ingenting går ut når ingen
har planlagt noe.

## Chatten

Chatten er formålet `chat` (på som standard, uten funksjon, med tilgang når
gruppechatten eller direktemeldingene er slått på). Chatvarslene har fortsatt
sin egen kø, fordi innholdet (avsenderne og antallet uleste) regnes ut når
de sendes ([chatvarsler.md](chatvarsler.md)). Det eneste nye er at
`intern.chatvarselmottakere` også krever valget «Chatmeldinger», så den som slår
det av, ikke får flere chatvarsler, heller ikke dem som venter.

## Diskusjonene

Diskusjonene er formålet `diskusjon` (#805), av som standard, uten funksjon og
for alle med et aktivt medlemskap. Varslene følger varslene i bjella om
kommentarene (`mine_diskusjoner` og `aktive_diskusjoner`,
[varsler.md](varsler.md)): utløseren `varsler_diskusjon_pa_enheten` på
`public.varsler` planlegger et varsel med én gang hver gang en mottaker får en
ny ulest kommentar der. Mottakerne og tilgangen er derfor nøyaktig de samme
som i bjella (`intern.varsle`), forfatteren av kommentaren varsles ikke, og
den som har slått av «Kommentarer i diskusjoner jeg har vært aktiv i» i
varselinnstillingene, får heller ikke disse på enheten. Det planlegges bare
for mottakere som har formålet på og minst én enhet.

- **Ett varsel per tråd og mottaker.** Nøkkelen er trådens ID og merket
  `diskusjon:<tråd>`: en ny kommentar bytter ut et varsel som venter, og på
  enheten erstatter det et tidligere varsel om samme tråd, men aldri et
  varsel om noe annet.
- **Innholdet.** Tittelen er «Nanomol». Teksten sier hvem, hvor og om det er
  mottakerens egen diskusjon, men aldri hva (Peder 9.12.2026: alt annet enn
  innholdet i meldinger og diskusjoner skal være relativt spesifikt): «Bo har
  kommentert diskusjonen din om fagsiden til citalopram.» til den som startet
  tråden, ellers «Bo har kommentert en diskusjon du følger i gruppen
  Lithiumgruppen.».
  - *Hvem:* navnene på dem som har kommentert siden mottakeren sist leste
    tråden, den siste først («Ada og Bo», «Ada, Bo og Cy», «Ada, Bo og 2
    andre»; `intern.navneliste`, lik `navneliste` i `@delt/oppramsing`), med
    de korte navnene fra chatten (`intern.varselnavn`, lik `kortnavn` i
    `@delt/profil`): fornavnet, «Ola N» når to i lista har samme fornavn, hele
    navnet når de også har samme forbokstav, og fullt navn eller brukernavnet
    når fornavnet mangler. Høyst 120 tegn.
  - *Hvor:* siden tråden står på, slik overskriften over diskusjonene sier det
    i appen (`intern.diskusjonssted`, lik `diskusjonsoverskrift` i
    `src/diskusjoner/modell.ts`; en test holder dem like): «om fagsiden til
    …» (den publiserte fagsiden), «om fortolkningen til …» (oppføringen i
    fagmiljøets analyttkatalog), «om stoffregisteret» eller «i gruppen …».
    Finnes ikke siden, står den generelle formen («om en fagside»). Høyst 80
    tegn.
  - Aldri kommentarteksten eller trådens overskrift, som brukerne skriver
    selv.
- **Et trykk** åpner kommentaren (`#/diskusjon/<tråd>/<kommentar>`, som
  direktelenkene, [direktelenker.md](direktelenker.md)), med den samme
  tilgangskontrollen som en lenke. Viser enheten den faste teksten, åpner
  trykket bare `#/diskusjon`, og den adressen er forsiden (`lesRute`), med
  det nye i trådene man følger.
- **Kontrollen** (`intern.diskusjon_enhetsvarselkontroll`) slipper varselet
  gjennom bare når kommentaren står, mottakeren fortsatt har et ulest og
  ikke arkivert varsel om den i bjella i en kategori hen har valgt, og fortsatt
  kan lese tråden. Er tråden lest i mellomtiden, kommentaren slettet eller
  tilgangen borte, sendes det ikke.
- **Fristen** er en time.

## Kalenderen

Personalkalenderen har formålene `kalender` (påminnelser om egne vakter og
oppgaver) og `kalenderendring` (varsel ved endring i egen publisert plan),
begge av som standard og bundet til funksjonen `personal`. Reglene, tekstene
og kontrollen eies av Nanomol Personal og står i
[personal-database.md](personal-database.md), «Påminnelser og endringsvarsel».
Fanen «Min plan» viser kalenderens to formål som egne brytere uten en
bryter for enheten (`Kalendervarsler`, #687): å slå en på slår først på
enheten, og den står på bare når enheten er på. Valgene er fortsatt
kontoens: et avslag der gjelder alle enhetene, og når enheten slås på, gjelder
også de andre formålene kontoen har valgt (et info-ikon sier det). Adressene har fagmiljøet med (`#/kalender/dag/<dato>/<fagmiljø-ID>`,
`#/kalender/mine/<fagmiljø-ID>`, som appen skriver om til sidene under
`#/personal/`, #925), så et varsel aldri åpner kalenderen i et annet
fagmiljø enn sitt eget; appen tilbyr byttet når brukeren arbeider i et annet.
På en bundet enhet viser varselet Personals tittel og tekst, og åpner dagen
eller «Min plan» direkte. Egen oppgave og dag («Vakt 1 i morgen», «Du har
fått Vakt 1 tirsdag 29. desember.») står der `personal.varselinnhold` tillater
det (B7, #691; ordlyden i personal.md §8.9), ellers nøytral tekst; Dev endrer
ingenting i Personals regler eller tekster.

Formålet `ferie` («Svar på ferieønsker», #1045, av som standard, bundet til
funksjonen `personal-ferie`) varsler medarbeideren når ferieønskene er
behandlet, med en tekst som ikke sier om de er godkjent. Det står også i
«Min plan» og eies av Nanomol Personal
([personal-database.md](personal-database.md), «Ferieplanleggingen»).

## Vaktforespørslene

Formålet `vaktforesporsel` (#1242, #1243, bundet til funksjonen
`personal-vaktforesporsler`) er obligatorisk: en forespørsel om å overta eller
bytte en vakt har en frist, og må nå fram. Varselet på enheten sier bare
«Vaktforespørsel» og «Det er nytt om en vaktforespørsel. Trykk for å se.»,
aldri navn, vakter, fravær eller grunner, og åpner forespørselen
(`#/personal/foresporsel/<id>/<fagmiljø-ID>`). Et bytte med en som har fri, gir
verken varsel på enheten eller e-post før hen er tilbake (#1258); til da ligger
det bare i bjella. Reglene, tekstene og
kontrollen eies av Nanomol Personal ([personal-database.md](personal-database.md),
«Vaktforespørslene»).

## E-post

Et formål kan også sende e-post, med de samme kontrollene som varslene på
enheten (#1243; i dag bare `vaktforesporsel`). Eierprosjektet legger e-posten
i køen `intern.epostko` med `intern.legg_i_epostko(formål, eposter)`
(`{bruker, nokkel, emne, tekst, lenketekst, sti, senest}`, valgfritt
`fagmiljo` og `data`) og avlyser med `intern.avlys_eposter(formål, nøkler)`.
En nøkkel per hendelse og mottaker: den samme e-posten legges aldri inn to
ganger, og nøkkelen er også `Idempotency-Key` hos Resend, så et nytt forsøk
aldri gir to.

- **Utsendingen** gjøres av serveren (`src/server/epost.ts`), i dag fra
  klokken til vaktforespørslene hvert femte minutt og rett etter hver
  handling. `public.epost_hent()` (bare tjenesterollen) gir det som skal
  sendes nå, etter `intern.varsel_tillatt` (medlemskapet, funksjonen og
  formålets kontroll, som for enhetene), og holder hver e-post i fem
  minutter mens den sendes; `public.epost_kvitter(utfall)` fører utfallet.
  Midlertidige feil prøves igjen, høyst fem ganger; det som har passert
  `senest`, sendes ikke.
- **Innholdet** er ren tekst fra eierprosjektets egne funksjoner, med en
  lenke til `KANONISK_ADRESSE` + `sti` (aldri adressen e-posten ble laget
  fra). Avsenderen er den samme som for engangskodene (`AVSENDER`).
- **Nøkkelen** `RESEND_API_KEY` står bare i Vercels miljø. Uten den sendes
  ingen e-post (køen står til den kommer eller fristen går ut), og ingenting
  annet påvirkes.

## Et nytt formål

1. En migrasjon fra eierprosjektet fører inn raden i
   `intern.enhetsvarselformal`, med kontrollfunksjonen.
2. Eierprosjektets egne funksjoner kaller `planlegg_enhetsvarsler`,
   `erstatt_enhetsvarsler` eller `avlys_enhetsvarsler…` når grunnlaget endres
   (for kalenderen: publisering, tilbaketrekking, bytte, endrede påminnelsesvalg).
3. Formålet føres inn i `VARSELFORMAL` med navn og eventuelt egne
   innstillinger.
4. Tester med syntetiske data for at varslene planlegges, byttes ut og avlyses
   riktig, og at kontrollen stopper dem.

## Testene

- `src/__tests__/enhetsvarsler.test.ts`: formålene og valgene, planleggingen
  (til rett tid og én gang, utbytting, avlysning med nøkler og prefiks, mange i
  én operasjon, erstatning, fristen, feil form), kontrollen før utsending
  (grunnlaget borte, kontrollen feiler, funksjonen av, medlemskapet avsluttet,
  valget av, utlogget), den siste kontrollen med endringer etter hentingen og
  før push-kallet (avlyst, ikke lenger tillatt, funksjonen eller valget av,
  utlogget, fristen passert, byttet ut til nytt eller samme tidspunkt, og
  byttet ut mens push-kallet pågår), to utsendinger som overlapper ved
  utbytting til samme tidspunkt (bare ett push, det nye etter en feil, og
  fremdrift når reservasjonen er utløpt), levetiden hos push-tjenesten,
  utsendingen ende til ende med en falsk push-tjeneste (nyttelasten: de
  nøytrale feltene og `informativt` med mottakeren),
  chatvalget, klokken og nattjobben, mot testdatabasen med et syntetisk formål.
- `src/__tests__/enhetsvarsler.valg.test.tsx`: bryteren for enheten, valgene
  per formål og veien fra chatinnstillingene, og at to steder som er åpne
  samtidig, viser de samme valgene (også med forsinkede og avviste kall,
  kontekstbytte og kontobytte), at valgene lagres ferdig når siden lukkes, og
  at ingenting sendes eller vises etter øktskiftet.
- `src/__tests__/kontobundet.test.ts`: at lagringene bare sendes med
  innloggingen til kontoen som satte dem i gang.
- `src/__tests__/qa/kalendervarslernettleser.ts`: kalenderens varsler i en
  ekte nettleser i det lokale testmiljøet, med syntetiske kontoer: påslag og
  påminnelse i «Min plan», to faner, et varsel som viser Personals tekst
  og åpner dagen når enheten er bundet, og ellers den faste teksten og
  Kalender (K3), utlogging mens
  synkroniseringen i en ny fane og slettingen hos serveren holdes forbi
  fristen (avsluttet på enheten med en gang, og den nye kontoen slår på
  etter høyst serverfristen), en nettleser som ikke svarer på eller avviser
  avslutningen (bryteren sier fra innen fristen og står på), utlogging når
  alt feiler (varslene som vises, fjernes, og innloggingssiden sier fra), en
  tillatelsesdialog som står mens en annen konto slår på, og «Slå av
  varslene» fra en innloggingsside som står igjen, i kø bak påslaget til den
  nye kontoen, oppdateringen fra versjonen på main (K11: abonnementet og
  eieren beholdes, og den nye tjenestearbeideren tar over mens fanene er
  åpne og fjerner de gamle varslene, også et som ble sendt før
  oppdateringen), en fane med koden fra main samtidig med en ny (K12), også
  etter et kontobytte (K13, og K14 for den kjente overgangsbegrensningen i
  docs/chatvarsler.md), og at en fane følger med når en annen logger ut og
  inn (K15). Levering gjennom en ekte
  push-tjeneste og visningen på låseskjermen prøves på fysiske enheter
  (K-VAR-4), også at push-tjenesten avviser et avsluttet endepunkt.
- `src/__tests__/diskusjonsvarsler.enhet.test.ts`: diskusjonene: formålet av
  som standard, ingenting uten valget og en enhet, teksten med navnene
  (utbytting, flere, samme fornavn som `kortnavn`) uten kommentartekst og overskrift,
  forsiden for den nøytrale adressen,
  adressen og merket, ett varsel per tråd, valget for aktive tråder i
  bjella, ingen uten tilgang, og kontrollen (lest, slettet, avsluttet
  medlemskap, valget av), og at navnelista er lik appens.
- `src/__tests__/chatvarsler*.test.ts`: chatvarslene, som før.

## Tilbakeføring

En ny migrasjon som fjerner jobben `enhetsvarsler` i pg_cron, setter
`intern.chatvarselmottakere` tilbake og fjerner funksjonene og de tre tabellene
fra `20261128094500_enhetsvarsler.sql`. pg_cron kan stå.
