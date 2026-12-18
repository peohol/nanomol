# Den personlige forsiden

Forsiden (`#/`) er der appen åpner. Den begynner rett under toppmenyen, uten
synlig tittel (Peder 1.12.2026: mest mulig innhold uten rulling), og har tre
deler, ovenfra og ned:

1. **Fortolkningen**, som den ene hovedhandlingen. «Åpne fortolkning» har fokus
   når siden åpnes, så `Enter` tar brukeren rett inn, og virker før panelene er
   hentet. Den kan ikke skjules eller flyttes.
2. **Panelene** brukeren har valgt, i to kolonner (under hverandre på smal
   skjerm, under 56em). Hvert panel står rett under det forrige i sin kolonne,
   så et høyt panel ikke gir luft i den andre. Brukeren flytter, tar bort og
   legger til panelene rett på siden (Peder 15.12.2026, #978; se «Brukerens
   oppsett»). Tastatur og skjermleser følger kolonnene, venstre først. Hvert
   av forsidens egne paneler har inntil tre hendelser i `Oppsummeringskort`
   (`src/components/oppsummering/`). Hele raden fører til selve hendelsen:
   idéen eller kommentaren, tråden, forslaget, oppgaven, gruppen eller delen
   av fagsiden, ikke til en liste.
3. **+** under panelene, som legger til et panel brukeren har tatt bort.

Fagmiljøet brukeren arbeider i, står ikke på forsiden, men i toppmenyen
(`Fagmiljomeny`, foran kontoen), og bare for den som har flere å velge mellom
(`kanVelgeArbeidsfagmiljo`). Derfra byttes det også (`useFagmiljobytte`). En
systemarkitekt ser fagmiljøene hen ikke er medlem av, merket «Ikke medlem»;
valget gjør hen ikke til medlem. Overskriften på forsiden («Forside») er bare
for skjermlesere.

Den opprinnelige planen og skissene står i Git-historikken
([planen](https://github.com/peohol/nanomol/blob/b084910763c073a6a93ef35acf522aaac8a59299/docs/ux-dashboard-chat-navigasjon-plan.md) §4, [skissene](https://github.com/peohol/nanomol/tree/b084910763c073a6a93ef35acf522aaac8a59299/docs/design/d0-dashboard-chat/skisser)).

## Panelene

Forsidens egne paneler (standarden har også to av Personals, se
«Standarden»):

| Panel | Standard | Innhold | Hentes fra |
| --- | --- | --- | --- |
| Viktig nytt | av | Endret fortolkning, og føringer i endringsloggen som er varsler (kritisk faglig, fortolkning, ny funksjon). Uleste først. | `forsideoppsummering('viktig_nytt')` + endringsloggen i appen |
| Nanomeldinger | på, nederst til høyre | Den løpende samtalen i fagmiljøet og i hele Nanomol, med skrivefeltet nederst ([nanomeldinger.md](nanomeldinger.md)). Panelet henter og oppdaterer sitt eget, og er ikke med i det som lagres til neste oppstart. | `apne_nanomeldinger()` |
| Aktuelt for deg | av | Invitasjoner til grupper, så uleste varsler om forslag til behandling, gruppeoppgaver, egne forslag, egne idéer og egne diskusjoner. Følger brukerens varselvalg. | `forsideoppsummering('aktuelt')` |
| Mine grupper | av | Aktive grupper brukeren er aktivt medlem av, de med noe nytt først, med «N nye». | `forsideoppsummering('grupper')` |
| Oppdaterte fagsider | av | Fagsider med publiserte endringer siste 30 dager, uten rutinejobber, med delene som ble endret. | `forsideoppsummering('fagsider')` |
| Nytt i idébanken | av | Uleste og nylige varsler om nye idéer, felles og i gruppene. | `forsideoppsummering('ideer')` |
| Mine oppgaver | av | Åpne gruppeoppgaver brukeren er ansvarlig for, høy prioritet først. | `forsideoppsummering('oppgaver')` |
| Diskusjoner jeg følger | av | Varsler fra aktive diskusjoner og diskusjoner på favorittsider. | `forsideoppsummering('diskusjoner')` |
| Favorittfagsider | av | De siste favorittene, som snarveier. | Favorittene appen alt har |

«Nylig besøkt» er utsatt: den krever ny lagring av hva brukeren ser på.

### Standarden

Standarden er det brukeren ser uten å ha valgt noe (Peder 17.12.2026, #1014):

| Venstre kolonne | Høyre kolonne |
| --- | --- |
| Dagen i dag | Ukens aktiviteter, Nanomeldinger |

Alle de andre panelene er tatt bort og legges til med +. Standarden står ett
sted, som kolonner (`STANDARDKOLONNER` i `src/forside/standard.ts`), og
resten (`STANDARDOPPSETT`, rekkefølgen under +, «Gjenopprett standard») avledes
derfra. «Dagen i dag» og «Ukens aktiviteter» er Personals paneler og finnes
bare for dem som har funksjonen `personal` der de arbeider. Har brukeren ingen
av panelene i den ene kolonnen, står standardens paneler i venstre kolonne i
stedet for ved siden av en tom kolonne (`standardkolonner` i
`src/forside/moduler.ts`); uten personalpanelene står altså Nanomeldinger
alene til venstre.

Da standarden ble satt, ble oppsettet alle hadde lagret, slettet én gang
(migrasjonen `20261217075000_forside_ny_standard.sql`), så alle fikk den.
Etterpå velger brukerne selv. Tester av forsiden og rammeverket bruker sin
egen standard med forsidens egne paneler (`src/__tests__/hjelp/forsidestandard.ts`,
og `visForsidensEgnePaneler` i nettleserkontrollene), så de ikke avhenger av
hvilke paneler som er framme her.

Panelene gjenbruker det som alt finnes: varslene (`docs/varsler.md`) med de
samme tekstene og direktelenkene som varselvinduet, gruppesamhandlingen,
invitasjonene fra `mine_grupper()` og endringsloggen. Forsiden fører ingen
egen hendelseslogg.

En rad fra varslene merkes lest når den trykkes, som i varselvinduet. En
føring i endringsloggen har ingen egen adresse; raden åpner endringsloggen med
føringen og merker den lest i bjella (`merkEndringerLestIBjella`), som
varselvinduet gjør. «Alle varsler» åpner varselvinduet (`apneVarsler`). Kritiske
meldinger står i bjella uansett om «Viktig nytt» er skrudd av.

## Paneler fra et eierprosjekt

Et annet prosjekt (som Nanomol Personal) kan registrere et panel på forsiden
uten å endre rammeverket: én oppføring i `REGISTRERTE_MODULER`
(`src/forside/registrerte.ts`) med tittel, ikon, eventuelt funksjon, og
innholdet. Om panelet er framme i standarden, avgjør Dev i
`src/forside/standard.ts` («Standarden»). Eierprosjektet eier innholdet, dataene og reglene for
hvem som ser hva; rammeverket eier resten (#599, `docs/prosjektansvar.md` §2).

| Felt | Betyr |
| --- | --- |
| `tittel`, `ikon` | Navnet på panelet, i menyen under + og på håndtaket og × |
| `funksjon` | Funksjonen i katalogen over funksjoner (funksjonsbryterne, `docs/fagmiljoer.md`). Panelet finnes da bare for den som har funksjonen i fagmiljøet hen arbeider i |
| `egenOverskrift` | Innholdet har sin egen overskrift (som datoen i «Dagen i dag»); tittelen er da navnet på området for skjermlesere |
| `fast` | Kan ikke skjules: står alltid der når brukeren har panelet |
| `erstatter` | Nøklene til eldre paneler dette panelet erstatter (se «Et panel som erstatter andre») |
| `innhold` | Komponenten, registrert med `senere(() => import(…), 'Navn')`, så koden hentes først når panelet vises |

**Bare for den som har det.** Hvem som har et panel, følger rettighetene
(`useModultilgang`, `tilgangFor` i `src/forside/moduler.ts`): et panel uten
funksjon har alle, et med funksjon bare den som har funksjonen der hen
arbeider (`public.mine_funksjoner()`), og et registrert panel krever et
fagmiljø å arbeide i. For alle andre finnes panelet ikke: verken på forsiden,
i menyen under + (heller ikke i «Gjenopprett standard») eller i koden som
hentes. Det er et grensesnitt, ikke en kontroll; det eierprosjektet henter,
kontrollerer tilgangen på nytt på serveren.

**Valget står.** Oppsettet har med panelene brukeren ikke har nå, med valget
hen hadde, så det tåler at funksjonen forsvinner og kommer tilbake:
dra og slipp, × og + endrer bare panelene brukeren har, og «Gjenopprett standard»
gjelder bare dem. Et panel med funksjon som mangler i det lagrede, får
standardvalget sitt, for det er nytt fordi funksjonen er det; et vanlig nytt
panel legges skjult nederst som før. Det samme gjelder et panel med funksjon
som ikke er i standarden: det legges skjult.

**Et panel som erstatter andre** (`erstatter`, #1007). Når et lagret oppsett
har ett eller flere av de eldre panelene, men ikke det nye, leser
`lesOppsett` det nye panelet inn på plassen (og i kolonnen) til det første av
de eldre som var framme, ellers det første av dem. Det nye vises når minst ett
av de eldre var framme, og når et av dem aldri hadde et valg og det nye er
framme som standard; var alle tatt bort, er det skjult. De eldre nøklene
finnes ikke lenger og hoppes over, så panelet står aldri to ganger, og de
andre panelene står der de stod. Står det nye alt i det lagrede, gjelder
valget for det. Etterpå flyttes, tas bort og legges det til som andre.

**Ingen faste plasser.** Alle panelene flyttes, tas bort og legges til på
samme måte, også «Dagen i dag», som til 15.12.2026 hadde et eget felt øverst
i hele bredden (#978). Et panel står derfor i halv bredde på PC, og innholdet
må tåle det. Skal et panel ikke kunne tas bort, settes `fast`.

**Innholdet** får `fagmiljo` (fagmiljøet brukeren arbeider i), `tittel` og
`ikon` (`Modulinnholdprops`). Rammeverket gir hvert registrert panel det
samme som forsidens egne:

- Mens koden hentes, står panelet som et panel som henter. Feiler koden eller
  innholdet, feiler bare panelet, med «Prøv igjen» (`Panelstatus`).
- Innholdet settes opp på nytt for hvert fagmiljø, så det aldri viser det
  forrige fagmiljøets. Ellers holder det sin egen tilstand (som en valgt
  dato), også når forsiden tegnes på nytt.
- `usePanelhenting(modul, hent, utsnitt?, lagring?)` henter med de samme reglene som
  forsidens egne paneler: ingenting før fagmiljøet er kjent, det hentede
  holdes per bruker, fagmiljø og panel (og `utsnitt`, som en dato), en
  henting som er ute deles, panelene hentes alt under et fagmiljøbytte
  (`forhentPaneler`, bare for panelene de nye rettighetene gir), og «Prøv
  igjen» henter bare panelet. Med `lagring` vises også det som ble hentet
  forrige gang appen var åpen, mens panelet hentes («Ved oppstart»).
- Feiler en ny henting, også når serveren avviser tilgangen, vises feilen og
  ikke det som var hentet før, og det glemmes. Mister brukeren et panel,
  glemmes det som er hentet til det (`useGlemPanelerUtenTilgang` i `App`),
  så det aldri vises når panelet kommer tilbake.
- Innholdet tegner hele kortet, gjerne med `Oppsummeringskort`. Rammeverket
  legger håndtaket og × på kortet.

Er eierprosjektets kode skjermet, som personalkoden (K-SKJ-8 i
`docs/personal.md`), må importgrensetesten deres godta denne ene lastingen.
Personals paneler («Dagen i dag», «Ukens aktiviteter», #1007, og
kategoripanelene for de felles aktivitetene, #701) er derfor ført opp
med `senere` i `src/sidekode.ts`, sammen med personalsiden, og
`registrerte.ts` tar dem derfra.

## Beskjeder fra et eierprosjekt

Et eierprosjekt kan vise korte beskjeder øverst på forsiden, rett under
hovedhandlingen og før panelene (#1045): én oppføring i
`REGISTRERTE_BESKJEDER` (`src/forside/beskjeder.ts`) med eventuelt
`funksjon` og `innhold`. En beskjed er ikke et panel: den kan ikke flyttes,
skjules eller legges til, og den står bare der når eierprosjektet har noe å
si. Hvem som har den, følger funksjonen som for panelene; innholdet får
`fagmiljo` og settes opp på nytt ved fagmiljøbytte. Mens koden hentes, og om
den feiler, står ingenting (`Forsidebeskjeder`). Eierprosjektet eier
teksten, dataene, kvitteringen og tilgangskontrollen på serveren. Personals
svar på ferieønsker (`personal_ferie`) er den første
([personal.md](personal.md) §6.6) og lastes fra `src/sidekode.ts`.

## Databasen: `forsideoppsummering(modul)`

Én smal funksjon, kalt én gang per panel, så hvert panel laster og feiler for
seg. Panelene venter med å hente til rettighetene, og dermed fagmiljøet, er
kjent (`useArbeidskontekst`), så hvert hentes én gang og ikke først uten og så
med fagmiljøet; overskriften står tom så lenge, ikke «OUSFAR» et øyeblikk (D7).
Den gir aldri mer enn tre rader, og filtrerer på tilgang i databasen:

- Brukeren må ha aktivt medlemskap (`intern.krev_aktivt_medlemskap`).
- Fagmiljøet er det serveren har som arbeidsfagmiljø (`intern.arbeidsfagmiljo`),
  ikke noe appen sender. Varsler fra et annet fagmiljø vises ikke.
- Varsler er bare brukerens egne, og bare der hen fortsatt kan lese
  samhandlingen (`intern.kan_lese_samhandling`): den som er tatt ut av en
  gruppe, ser ikke varslene derfra.
- Grupper er bare aktive grupper der brukeren er aktivt medlem. Arkiverte
  grupper vises ikke, heller ikke for en systemarkitekt.
- Oppgaver er bare åpne oppgaver i aktive grupper brukeren kan lese.

Svaret har `lest_kl`, så et varsel merkes lest slik det var da det ble vist.
Varslene bygges av `intern.varselsvar`, den samme som `mine_varsler()` bruker.
Testene står i `src/__tests__/forside.test.ts`.

## Brukerens oppsett

Oppsettet er én ordnet liste `{ modul, synlig, kolonne }` per bruker, lagret i
brukerinnstillingene under `forside.moduler` (bare egne rader, RLS). Det er det
samme på alle maskiner og i alle fagmiljøer; innholdet følger fagmiljøet.

- Standarden (eller det siste kjente) tegnes med en gang. Ved oppstart tas
  oppsettet fra forrige gang i bruk fra nettleserens mellomlager så snart det
  er lest («Ved oppstart»). Når det lagrede er hentet, byttes oppsettet uten
  at fokus flyttes. En endring brukeren gjør før det er hentet, vinner.
- Paneler appen ikke kjenner, hoppes over. Et panel som er kommet til siden
  brukeren lagret, legges nederst og skjult (`lesOppsett`).
- `kolonne` er `venstre` eller `hoyre`. Et panel uten kolonne (standarden)
  står i kolonnen standarden gir det («Standarden»), og et panel som ikke er
  i standarden, i den med færrest paneler foran det. Den første endringen
  brukeren gjør, skriver kolonnen inn for alle panelene som vises, så de
  andre står der de stod.

Brukeren tilpasser forsiden rett på siden (Peder 15.12.2026, #978;
«Tilpass forsiden» er borte), i `Forsidepaneler`:

- **Flytt.** ⋯-håndtaket står øverst på midten av kortet, og × i hjørnet.
  Begge kommer fram når pekeren står over kortet eller noe i det har fokus,
  og står alltid framme på berøringsskjerm. Kortet dras i håndtaket med det
  felles dra-og-slippet (`useSortering`, Smett over dnd-kit): hver kolonne er
  en liste, de andre kortene viker, og en plassholder viser hvor kortet
  havner, også i den andre kolonnen. Det som dras, holdes inne i flaten
  rundt kolonnene (`innenfor`): aldri over det øverste kortet, under det
  nederste eller utenfor kolonnene. Tastaturet løfter med håndtaket
  (`aktivator: 'handtak'`, mellomrom og piltastene, også til høyre og
  venstre), så kortet selv ikke blir én knapp for skjermlesere. Slippet gir
  plassen blant panelene som vises i kolonnen (`flyttTil`); panelene brukeren
  ikke har eller har tatt bort, står der de sto.
- **Foldet mens det dras** (Peder 15.12.2026, #985, som i Huskis). I det
  draget begynner, før dnd-kit måler, foldes alle panelene, også det som
  dras, til overskriften (`data-samlet` på flaten, veilederen `samlet`), så
  også et panel som er høyere enn skjermen, kan dras forbi de andre, også på
  mobil. Kortet er det første panelet tegner (i `.forside__innhold`, eller
  ett lag lenger inne i `.forside__omrade` for et panel med egen overskrift),
  og overskriften det første i kortet. Alt etter kortet (som en angremelding)
  og alt under overskriften skjules, men står montert. Panelet man tok i, blir liggende under pekeren,
  og flaten holdes like høy til draget er over (`holdGrepet`), så siden ikke
  blir kortere under fingeren. Når draget er over, foldes de ut igjen.
- **Står når det flyttes.** Innholdet i hvert panel tegnes i et fast element
  (`.forside__innhold`) som henges inn i kortet der det står nå
  (`useFastplass`). Et panel som dras over i den andre kolonnen, settes
  derfor ikke opp på nytt: det brukeren holdt på med (som en påbegynt endring
  av en nanomelding eller en valgt dato), står.
- **Ta bort.** × tar panelet bort (`skjul`), og fokus går til håndtaket på
  panelet under (eller over).
- **Legg til.** + under panelene åpner en meny med panelene brukeren har tatt
  bort, og «Gjenopprett standard» når oppsettet ikke er standarden. Et panel
  som legges til, kommer nederst i den korteste kolonnen, eller nederst når
  kolonnene står under hverandre (`leggTil`). + står ikke der når det ikke er
  noe å legge til eller gjenopprette.

Hver endring gjelder og lagres med en gang. Fortolkningen står fast øverst.

Mens Smett drar, eier den rekkefølgen i DOM-en, så React tegner ikke en ny
rekkefølge før draget er over: det hentede oppsettet (`useForsideoppsett`),
× og valgene under + (`endre(…, { etterDrag: true })`)
og ny tilgang (`useEtterDrag`) venter på `naarIkkeDrar`, og bygger på det
slippet ga. Brukerens egen endring vinner fortsatt over et oppsett som kommer
sent. Et slipp som er gjort, gjelder og lagres også om forsiden tas bort med
en gang (`useSortering` lar transaksjonen gjøre seg ferdig før brettet rives,
og et nytt brett på samme liste venter på den); et avbrutt drag lagrer
ingenting.
Det som venter (slippet, trykkene og det hentede), gjøres bare så lenge
komponenten står og kontoen i fanen er den samme som da det begynte
(`oktvakt` i `auth/oktskifte.ts`): går brukeren fra forsiden midt i et slipp,
legges lista bare tilbake, og en ny forside viser det lagrede; logger en annen
inn i fanen, skrives ingenting gammelt på den nye kontoen. Lagringskøen
(`lagreSisteValg`) sender heller ikke et valg som ventet da kontoen skiftet.

## Fagmiljøbytte

Det som er hentet, holdes per bruker, fagmiljø og panel mens appen står åpen,
så forsiden ikke blinker når brukeren kommer tilbake. Nøkkelen har fagmiljøet:
etter et bytte vises aldri det forrige fagmiljøets innhold, heller ikke mens
det nye hentes.

## Ved oppstart

Når appen startes på nytt (som den installerte appen om morgenen), viser
forsiden det som sist ble hentet, i stedet for å vente på nettet (#933,
app-prinsippene). Panelene fra databasen og oppsettet legges i nettleserens
mellomlager (`src/auth/mellomlager.ts`, IndexedDB) hver gang de er hentet,
under nøkkelen `forside:<bruker>:<fagmiljø>:<panel>` og
`forside-oppsett:<bruker>`. Lageret tømmes ved utlogging, når appen åpnes
uten økt og når kontoen står uten aktivt medlemskap, som for søket.

Det gjelder bare når økten huskes («Hold meg innlogget», `forsidelager`).
Uten det slutter økten uten utlogging når nettleseren lukkes, og forsiden
holder da det hentede bare i minnet, som før: titler, gruppenavn og navn
skal ikke bli liggende igjen på en delt maskin.

- **Ingenting før fagmiljøet er kjent.** Det lagrede leses først når
  rettighetene er hentet og fagmiljøet brukeren arbeider i, er kjent, og bare
  under nøkkelen for den brukeren og det fagmiljøet. Det som er lagret for et
  annet fagmiljø eller en annen bruker, vises aldri. Panelet hentes på nytt
  samtidig, som før.
- **Det nye vinner.** Når panelet er hentet, erstatter svaret det lagrede og
  legges i lageret. Feiler hentingen, også når serveren avviser tilgangen,
  vises feilen, og det lagrede glemmes, som det i minnet.
- **Merkene venter.** Prikken for ulest og antallet nye («2 nye») kan være
  utdatert fra forrige gang. Til panelet er hentet, vises radene uten dem, og
  et panel som hadde slike merker, viser den felles venteindikatoren ytterst
  i hodet (etter 300 ms, med «Oppdateres» for skjermlesere). Per panel blir
  det slik:

  | Panel | Fra forrige gang |
  | --- | --- |
  | Viktig nytt, Aktuelt for deg, Nytt i idébanken, Diskusjoner jeg følger | Radene uten prikken for ulest, og «oppdateres» når noen hadde den |
  | Mine grupper | Gruppene uten «N nye», og «oppdateres» når noen hadde det |
  | Oppdaterte fagsider, Mine oppgaver | Som de var; ingen merker som kan villede |
  | Favorittfagsider | Uendret: favorittene har appen selv |

- **Bare det samme bygget.** Et panel lagres med bygget som lagret det
  (`KJORER.bygg`, som søket) og leses bare av det samme bygget, så formen er
  den koden venter; den kontrolleres likevel overfladisk. Første oppstart
  etter en ny versjon venter derfor på nettet som før. Føringene i
  endringsloggen regnes ut når panelet tegnes; bare hvor langt brukeren er
  kommet, er lagret. Oppsettet har formen fra brukerinnstillingene og leses
  med `lesOppsett`, og et hentet oppsett skrives ikke over en endring
  brukeren gjorde imens.
- **Rammeverket.** `usePanelhenting(modul, hent, utsnitt, lagring)` gjør dette
  for et panel som oppgir `lagring` (`Panellagring`: hvordan det lagrede
  leses), og svaret sier da `fraLager` til det nye er kommet. Et registrert
  panel velger det selv. Personals paneler bruker sitt eget mellomlager, som
  bare ligger i minnet og aldri i nettleserens varige lager
  (`docs/personal.md`, «Mellomlageret»), og er ikke endret.

## Filene

- `src/forside/` — panelene, oppsettet og kallene (rene funksjoner og API);
  `registrerte.ts` har panelene fra eierprosjektene
- `src/components/forside/` — forsiden, panelene og oppsettet av dem
  (`Forsidepaneler.tsx`); `Registrertmodul.tsx` og `usePanelhenting.ts` er
  rammeverket for panelene fra eierprosjektene
- `src/styles/forside.css`
- `supabase/migrations/20261118211000_forsideoppsummering.sql`
- `supabase/migrations/20261217075000_forside_ny_standard.sql` (standarden for alle, #1014)
- Tester: `forside.test.ts` (databasen), `forsidemoduler.test.ts` (oppsettet og standarden),
  `forsidevisning.test.tsx` (visningen), `forsidemodulrammeverk.test.tsx`
  (paneler med funksjon, panelet med egen overskrift og lasting ved behov, med
  oppdiktede paneler), `forsideoppstart.test.tsx` (det lagrede ved oppstart),
  og i nettleseren `qa/forsidedranettleser.ts` (dra, ×, + og mobil) og
  `qa/forsidekolonnenettleser.ts` (kolonnene)
