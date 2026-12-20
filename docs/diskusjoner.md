# Diskusjonene

Leses når noe ved diskusjonsmenyen eller trådene på fagsidene og
fortolkningssidene skal endres. Diskusjonene er brukernes samtaler om en side;
de berører ikke den kliniske delen.

## Hvor det ligger

| Hvor | Hva |
| --- | --- |
| `supabase/migrations/*_diskusjoner.sql` | Tabellene, radsikkerheten, rekkefølgen, funksjonene appen kaller, og varslene |
| `src/diskusjoner/modell.ts` | Sidene, lesingen av svarene, grupperingen, flyttingene, reglene for navn og emoji, og søket (rene funksjoner) |
| `src/diskusjoner/klokke.ts`, `sanntid.ts`, `useDiskusjonsklokke.ts` | Sanntiden: dørklokken for siden, og når appen henter på nytt (under, «Sanntiden») |
| `src/diskusjoner/api.ts` | Kallene mot Supabase, om menyen står åpen og hvor bred den er (`diskusjoner.laast` og `diskusjoner.bredde` i brukerinnstillingene; nøkkelen for åpen har beholdt navnet fra da menyen kunne «holdes åpen») |
| `src/components/diskusjoner/` | Menyen (`Diskusjonsmeny`), lista (`Diskusjonsoversikt`), én tråd (`Diskusjonsside`) og skjemaene |
| `src/hooks/useSortering.ts`, `src/styles/sortering.css` | Dra-og-slipp, felles med redigeringen av stoffregisteret og panelene på forsiden |
| `src/traad/modell.ts`, `src/components/traad/` | Kommentartråden, felles med idéene |
| `src/styles/diskusjoner.css`, `src/styles/traad.css` | Utseendet |

Lenkene til en tråd, en idé eller en kommentar («Lenke» og brikkene i
teksten) står i `docs/direktelenker.md`.

## Sidene

En side er en nøkkel: `stoff:<stoffets nøkkel>` for en fagside,
`fortolkning:<analyttens nøkkel>` for fortolkningen av én analytt og
`register:stoffregister` for helsiden for stoffregisteret, `gruppe:<ID>`
for siden til en gruppe, `#/grupper/<ID>` (`diskusjonssideFor`; se
`docs/fagmiljoer.md`, «Gruppene»), og `personal:<fagmiljøets ID>` for
Personal (#970): ett felles sett med tråder for alle sidene der (kalenderen,
aktivitetene og de andre), i fagmiljøet personalfunksjonene gjelder
(`personalfagmiljo` i `src/personaltilgang.ts`). Et varsel lenker dit med
`#/personal/<fagmiljøets ID>`. Forsiden, søket og fortolkningen uten valgt analytt har
ingen diskusjoner. Fortolkningen av en analytt har sin egen adresse,
`#/fortolkning/<nøkkel>`, så et varsel kan lenke dit. Får en fagside ny nøkkel,
flytter trådene og kategoriene med.

## Hvem som ser diskusjonene

Rekkevidden følger siden (`intern.diskusjonsomfang`, P2b; se
`docs/fagmiljoer.md`, «Samhandlingen»). Trådene og kategoriene på en fagside og
på stoffregisteret er **felles**: alle med et aktivt medlemskap ser dem.
Trådene og kategoriene i fortolkningen hører til **fagmiljøet** fortolkningen
hører til (i dag OUS Klinisk farmakologi), og bare medlemmene der ser dem.
Trådene og kategoriene i en **gruppe** ser bare dem som er med i gruppen nå,
og systemarkitektene (`omfang = 'gruppe'`, `gruppe_id`).
Trådene og kategoriene i **Personal** ser bare de som har personalfunksjonen i
fagmiljøet nå (`omfang = 'personal'`, `fagmiljo_id`, `intern.kan_lese_personal`),
ikke alle medlemmene der, så den som ikke har funksjonen, ikke ser noe spor av
dem (`docs/personal.md`, K-SKJ-2 og K-SKJ-3). Slås funksjonen av, forsvinner
de med den, også varslene (`varsler.omfang`), og kommer tilbake når den slås
på. Funksjonene som leser forbi radsikkerheten, leser med
`intern.kan_lese_rekkevidde(omfang, fagmiljø, gruppe)`.
Databasen setter `omfang` og `fagmiljo_id` på hver tråd og kategori fra siden
(utløseren `gi_diskusjonsomfang`), og radsikkerheten (`rekkevidde`) og
funksjonene avgrenser til det; kommentarene, hjertene, besøkene og de skjulte
tekstene følger tråden. En tråd kan bare flyttes til en side med samme
rekkevidde, så en tråd fra en fagside aldri havner i et fagmiljø, og omvendt,
og en tråd i en gruppe eller i Personal blir der.
Det gjelder også varslene (`docs/varsler.md`) og lenkene
(`docs/direktelenker.md`).

### Rommene

Trådene og kategoriene på en side deles i **rom**: siden og fagmiljøet
(`side`, `fagmiljo_id`; null for en felles side og for en gruppe, der siden
alt bestemmer gruppen). På en felles side og i en gruppe er det ett rom. På en
fortolkningsside har hvert fagmiljø sitt eget, som fortolkningen selv
(P4b), og hvert rom er sitt eget sett med kategorier og tråder (#395). I
Personal er rommet siden og fagmiljøet i den:

- Oversikten og tekstene til siden (`diskusjonsoversikt`, `diskusjonstekster`)
  viser rommet den innloggede arbeider i (`public.diskusjonsrom`): på en
  fortolkningsside arbeidskontekstens. Den som er med i flere fagmiljøer,
  ser det andre rommet ved å bytte arbeidsfagmiljø; tråder der nås ellers
  gjennom varsler og lenker.
- Navn, emoji og plassene er unike og tettpakket i rommet, så to fagmiljøer
  kan ha like kategorier, og ingenting i svarene røper hva et annet fagmiljø
  har.
- En tråd står bare i en kategori i sitt eget rom (`intern.kategori_i_rom`,
  utløseren `diskusjoner_rom`). En kategori fra et annet rom avvises med samme
  svar som en som ikke finnes.
- Modereringen av en tråd følger rommet den står i (`intern.kan_moderere_rom`,
  `public.kan_moderere_diskusjon`), ikke siden i arbeidskonteksten: en lokal
  administrator i B som også er vanlig medlem i A, modererer ikke As tråder.

## Hvem som får gjøre hva

- Alle som ser siden, lager tråder og kategorier, og endrer, flytter og løser
  opp kategorier.
- **Styre en tråd** (endre overskriften, flytte den, arkivere og hente den
  tilbake) kan den som startet den, og en moderator (`intern.kan_styre_diskusjon`,
  `kanStyreDiskusjon`). Andre ser ikke knappene, og kan ikke dra tråden i lista.
- **Moderatorene** er systemarkitektene på de felles sidene, og de lokale
  administratorene i fagmiljøet på sidene som hører til det (systemarkitektene
  bare der de selv er medlem). I Personal er det de samme, når de selv ser
  diskusjonene. I en gruppe er det gruppens moderatorer og
  ansvarlige, og systemarkitektene; ikke de lokale administratorene. Den gamle adminrollen (`profiles.role`) gir ikke
  lenger noe her. Appen får svaret fra databasen (`kan_moderere` i
  `diskusjonsoversikt()` og `diskusjonstraad()`, fra
  `kan_moderere_diskusjoner(side)`).
- «Flytt» på en tråd åpner et lag (`Flytteskjema`) med siden den står på
  valgt, så den kan flyttes sist i en annen kategori eller en ny her. Velges en
  annen side med samme rekkevidde, flyttes den sist i en kategori der eller i
  en ny, med kommentarene og hjertene (`flytt_diskusjon_til_side()`). Appen
  følger tråden dit.
- Den som startet en tråd, kan slette den så lenge den ikke er arkivert og
  ingen andre har skrevet i den; en kommentar som står igjen som «Slettet»,
  teller ikke. En moderator kan slette alle tråder, også arkiverte
  (`slett_diskusjon()`, `kanSletteDiskusjon`). Alt i tråden går med.
- En arkivert tråd kan leses, men er frosset til den er hentet tilbake, og står
  i arkivet nederst i lista. Arkivet er lukket til man åpner det.
- Bare den som skrev tråden, endrer det første innlegget.
- Kommentarene er som under idéene (svar i svar, hjerter, «Slettet» der det er
  svar), men bare forfatteren endrer og sletter sin egen, også for
  moderatorer. En moderator kan i stedet **skjule** andres kommentarer
  eller det første innlegget i en tråd («Skjul innlegget»; tråden og
  kommentarene står). Plassen står med en merknad, og teksten tas vare på i
  `diskusjon_skjulte_tekster`, som bare moderatorene for siden leser. Da kan en
  moderator **vise den igjen** («Vis igjen») eller **fjerne den for godt**
  («Fjern for godt»; merknaden står). Det som ble skjult før teksten ble tatt
  vare på (november 2026), kan ikke vises igjen. Eget innhold skjules ikke; det
  endres eller slettes. Appen tilbyr ingen av delene i en arkivert tråd; den
  hentes tilbake først.

Trådene og kategoriene skrives gjennom funksjonene i migrasjonen, som holder
rekkefølgen tett (0, 1, 2 …). Kommentarene og hjertene skrives rett mot
tabellene.

## Kategoriene

Hver kategori har navn og én emoji, og begge er unike i rommet (uten hensyn
til store og små bokstaver i navnet; se «Rommene»). Reglene står både i
databasen (unike indekser på `side, fagmiljo_id`, `nulls not distinct`) og i
`kategorinavnFeil`/`emojiFeil` mot kategoriene oversikten viser, så skjemaet
sier fra før lagring. En kategori slettes ikke når den blir tom.

Å **løse opp** en kategori sletter den og legger trådene sist under
«🫧 Ukategoriserte» (kategori null). Den vises bare når den har tråder, tar
ikke imot nye tråder, og navnet og emojien er reservert. Trådene der dras ut
til en kategori, eller flyttes med valget på tråden.

## Menyen

`Diskusjonsmeny` står fast til høyre på sider med diskusjoner, i fire
tilstander. Står en fullsidevisning over siden (`data-fullside`, som kalenderen
i Personal), er menyen skjult, også boblen og knappen i dokken, og den kommer
tilbake som den var når fullsidevisningen avsluttes:

1. **Lukket**: en rund boble (`--diskusjonsboble`) øverst til høyre under
   toppmenyen, like høy som den og med samme luft rundt ikonet, og et blått
   tall for tråder med noe nytt. Resten av appen gir plass til den.
2. **Pekeren over** (eller fokus fra tastaturet): boblen vokser litt mot
   venstre, med overskriften ved siden av ikonet og «Trykk for å vise» under. Bare CSS; den går tilbake når pekeren går ut.
   Overskriften sier hvilken side diskusjonene gjelder, som «Diskusjoner om fagsiden til THC», «Diskusjoner om
   fortolkningen til amitriptylin», «Diskusjoner om stoffregisteret» eller «Diskusjoner i gruppen …»
   (`diskusjonsoverskrift` i `src/diskusjoner/modell.ts`), og er den samme over den åpne menyen.
   I boblen brytes den aldri, så boblen vokser jevnt i én høyde; en for lang overskrift avkortes med «…».
3. **Åpen**: et trykk på boblen åpner menyen, og fokus går til lukkeknappen.
   Den står åpen til lukkeknappen (✕ øverst til høyre) trykkes, også fra side
   til side; det lagres på brukeren. Resten av appen gir plass til den.
   Escape slipper bare fokus. Lukket går fokus tilbake til boblen.
4. **Maksimert**: se under.

Åpen kan menyen gjøres bredere ved å dra i venstre kanten, eller med
piltastene når kanten har fokus (Shift for større steg, Home og End for
smalest og bredest; dobbeltklikk gir smalest). Den smaleste bredden er den
menyen hadde fra før; den bredeste lar siden bak beholde plass
(`--diskusjonspanel-minst` og `--diskusjonspanel-mest` i `diskusjoner.css`).
Bredden lagres på brukeren og gjelder alle sider. Håndtaket er felles
(`src/components/Kanthandtak.tsx`), det samme som gjør tekstfeltet i
fagsidenes redigering høyere.

Overskriften, søket i lista og, i en tråd, «Alle tråder» og overskriften på
tråden står fast; bare det under ruller. Overskriften på tråden står i en
plass i menyen (`.diskusjonspanel__traadhode`) som `Diskusjonsside` legger den
i med en portal, med en hårlinje mot det som ruller og blyanten som endrer
den til høyre. Under den står forfatterlinja og handlingene på tråden,
så de nås uten å rulle forbi et langt innlegg; plassen tar aldri mer enn
halve høyden. Lange innlegg og kommentarer viser bare de
første linjene til de vises hele (`Langtekst`, felles med idéene). «Ny tråd» og «Ny kategori» følger lista, men blir stående
nederst i menyen når lista er lengre enn den. På smale skjermer åpnes den over
siden fra knappen «Diskusjoner» i toppmenyen, eller av seg selv når et
varsel leder til en tråd. Mens fokus er i menyen, er den et
lag (`data-lag`), så appens hurtigtaster venter.

**Prinsipp (Peder 15.12.2026, #975):** ingen av sidens hurtigtaster er aktive
mens fokus står i et skrivefelt i diskusjonene — innlegget, en kommentar,
overskriften, kategorinavnet eller søket — på hvilken som helst side.
Regelen står ett sted: hver hurtigtast som henger på vinduet, spør
`lagLiggerOver()` (eller `lagOverSiden()`, der sidens egne bobler ikke skal
stoppe tastene), og tar ikke tastene fra et skrivefelt (`iSkrivefelt`,
`SKRIVEFELT` i `src/hooks/useKeyboard.ts`; det redigerbare innleggsfeltet
teller med). En ny side med egne hurtigtaster bruker de samme to.

«Maksimer», til venstre for lukkeknappen, viser menyen som **helside** over
hele vinduet (`data-helside`), med det som stod åpent — oversikten eller en
tråd — i en lesebredde midt på (`--diskusjonshelside`). Det er en tilstand over
siden som står, ikke en egen adresse. Escape eller den samme knappen
(«Gjenopprett») går tilbake til menyen, åpen som før; lukkeknappen lukker den
helt, til boblen. Så lenge er resten av appen `inert` (`useRestenInert`) og
menyen et lag, også uten fokus.

Det brukeren har åpent (tråd, skjema, søk, arkiv, helside) bevares med
`useBevart`, tråden og skjemaet per side.

Nytt er som under idéene: en tråd er ny når noen andre har skrevet den og den
aldri er åpnet, eller når andre har kommentert etter at den sist ble åpnet
(`diskusjonsoversikt()`, `merk_diskusjon_sett()`).

## Sanntiden

En åpen tråd og lista i menyen oppdaterer seg selv når andre skriver, med
samme mekanisme som chatten (`docs/gruppechat.md`, «Sanntiden»): en
**dørklokke** uten innhold, og appen henter selv det som er nytt gjennom de
vanlige funksjonene, som kontrollerer tilgangen på nytt.

- **Dørklokken** er `public.diskusjonsklokker` (migrasjonen
  `20261120120000_diskusjoner_sanntid.sql`): én rad per rom (side og
  fagmiljø, som i «Rommene»), med en endringsteller og tråden den siste
  endringen gjaldt. Ingen tekst, overskrift eller avsender. Den første
  endringen i et rom lager raden.
- **Utløsere** etter hver setning på trådene, kategoriene, kommentarene og
  hjertene ringer den én gang per rom. En tråd som flyttes til en annen side,
  ringer i begge. En setning over flere tråder i et rom (en kategori som løses
  opp) og en endring i kategoriene ringer med tråden null: alt i rommet kan
  være endret. Besøkene (`merk_diskusjon_sett`) ringer ikke.
- **Radsikkerheten** på dørklokken er den samme som på trådene (`rekkevidde`
  og aktivt medlemskap). Supabase sjekker den for hver hendelse og hver
  abonnent, så den som ikke ser diskusjonene i rommet, eller mister tilgangen
  (gruppen, fagmiljøet), får ingen hendelser.
- **I appen** abonnerer menyen på `postgres_changes` på tabellen med
  filteret `side=eq.<siden>` så lenge siden står (`useDiskusjonsklokke`, med
  dørklokken fra chatten). Ringer det for tråden som står åpen, hentes den på
  nytt og merkes som sett; ellers hentes lista, som også gir tallet på
  boblen. Står en tråd åpen foran lista, venter lista til den vises igjen
  eller menyen lukkes. Er menyen lukket med en tråd i, hentes tråden når den
  åpnes.
- **Lav belastning:** ringinger innen et kvart sekund gir én henting. Mens
  fanen er skjult, hentes ingenting; det som ringte imens, hentes når den
  blir synlig. Den jevnlige sjekken (hvert 5. minutt og ved fanebytte) brukes
  bare når sanntiden ikke er tilkoblet, eller den siste hentingen feilet.
  Etter et brudd hentes alt én gang.
- **Første henting** venter til kanalen er tilkoblet (`vedKlar`), så ingen
  endring faller mellom hentingen og abonnementet; uten kanal etter
  1,5 sekunder hentes det likevel, og alt hentes på nytt når kanalen kommer.
  Lista tegnes ikke om midt i et drag (`naarIkkeDrar` i `useSortering`).

Prøvd i `src/__tests__/diskusjonsklokker.test.ts` (databasen),
`diskusjonsklokke.test.ts` (lyttingen), `diskusjonsmeny.test.tsx` («sanntiden»)
og med ekte Realtime i det lokale testmiljøet
(`src/__tests__/qa/diskusjonssanntid.ts`; `docs/qa-testmiljo.md`).

## Søket

Søket gjelder siden man står på, med de arkiverte. Hvert ord må stå i
overskriften, det første innlegget eller en kommentar (`sokIDiskusjoner`).
Tekstene hentes først når man søker (`diskusjonstekster()`).

## Dra-og-slipp

Kategoriene og trådene dras loddrett med `@peohol/smett`, et lag over dnd-kit,
også mellom kategoriene. Hvilke lister som tar imot hva, står i markeringen
(`data-slag` og `data-tar`; se `useSortering`). Tastaturet løfter en rad med
mellomrom og flytter den med piltastene. En tråd den innloggede ikke kan styre,
står uten håndtak og kan ikke dras (`data-slag="traad-laast"`), men holder
plassen sin i lista. Alle flyttinger kan også gjøres med
knapper: «Flytt opp»/«Flytt ned» på kategoriene, og «Flytt» inne i en tråd
(til en annen kategori, sist).

Når man drar mot kanten av lista, ruller lista, aldri siden bak menyen
(`holdRullingenInne`): dnd-kit ruller ellers også siden for noe som står fast.

React eier rekkefølgen i DOM-en. Når man slipper, venter `useSortering` til
dnd-kit er helt ferdig (også animasjonen), legger radene tilbake der React
tegnet dem og tegner den nye rekkefølgen fra tilstanden. Gjøres det før,
setter dnd-kit inn igjen en rad React har tatt bort.

Smett ligger som en pakket fil i `vendor/` (`peohol-smett-<versjon>.tgz`) og
hentes først når lista er vist og nettleseren har tid til overs, eller straks
noen tar i lista. En ny versjon: bygg og pakk den i Smett-repoet
(`npm pack`), legg filen i `vendor/`, pek `package.json` på den og kjør
`npm install`.

## Varslene

Tre kategorier, laget av utløsere i databasen (se `docs/varsler.md`):
`mine_diskusjoner`, `aktive_diskusjoner` og `favorittdiskusjoner`. Å åpne
tråden merker varslene om den lest.

Nye kommentarer kan også varsles på mobilen eller PC-en, for dem som slår på
«Kommentarer i diskusjoner» i varselinnstillingene (formålet `diskusjon`,
[enhetsvarsler.md](enhetsvarsler.md), «Diskusjonene»): de samme mottakerne
som i bjella, med navnene på dem som har kommentert, aldri teksten, og et
trykk åpner kommentaren.
