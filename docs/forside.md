# Den personlige forsiden

Forsiden (`#/`) er der appen åpner. Den begynner rett under toppmenyen, uten
synlig tittel (Peder 1.12.2026: mest mulig innhold uten rulling), og har fire
deler, ovenfra og ned:

1. **Fortolkningen**, som den ene hovedhandlingen. «Åpne fortolkning» har fokus
   når siden åpnes, så `Enter` tar brukeren rett inn, og virker før panelene er
   hentet. Den kan ikke skjules eller flyttes.
2. **Feltet øverst**, under fortolkningen og over panelene, i hele bredden,
   for et panel som hører til fagmiljøet (som Personals «Dagen i dag»). Det
   står bare der når brukeren har et slikt panel og ikke har skjult det
   (se «Paneler fra et eierprosjekt»).
3. **Panelene** brukeren har valgt, i to uavhengige kolonner (én på smal
   skjerm, under 56em): brukerens rekkefølge fordeles annethvert, første
   øverst til venstre og andre øverst til høyre, og hvert panel står rett
   under det forrige i sin kolonne, så et høyt panel ikke gir luft i
   nabokolonnen (`useMurverk`). Panelene flyttes ikke i siden, så tastatur og
   skjermleser følger brukerens rekkefølge. Hvert panel har inntil tre
   hendelser i `Oppsummeringskort` (`src/components/oppsummering/`). Hele raden fører til selve hendelsen:
   idéen eller kommentaren, tråden, forslaget, oppgaven, gruppen eller delen av
   fagsiden, ikke til en liste.
4. **«Tilpass forsiden»**, til høyre under panelene.

Fagmiljøet brukeren arbeider i, står ikke på forsiden, men i toppmenyen
(`Fagmiljomeny`, foran kontoen), og bare for den som har flere å velge mellom
(`kanVelgeArbeidsfagmiljo`). Derfra byttes det også (`useFagmiljobytte`). En
systemarkitekt ser fagmiljøene hen ikke er medlem av, merket «Ikke medlem»;
valget gjør hen ikke til medlem. Overskriften på forsiden («Forside») er bare
for skjermlesere.

Den opprinnelige planen og skissene står i Git-historikken
([planen](https://github.com/peohol/nanomol/blob/b084910763c073a6a93ef35acf522aaac8a59299/docs/ux-dashboard-chat-navigasjon-plan.md) §4, [skissene](https://github.com/peohol/nanomol/tree/b084910763c073a6a93ef35acf522aaac8a59299/docs/design/d0-dashboard-chat/skisser)).

## Panelene

| Panel | Standard | Innhold | Hentes fra |
| --- | --- | --- | --- |
| Viktig nytt | på | Endret fortolkning, og føringer i endringsloggen som er varsler (kritisk faglig, fortolkning, ny funksjon). Uleste først. | `forsideoppsummering('viktig_nytt')` + endringsloggen i appen |
| Aktuelt for deg | på | Invitasjoner til grupper, så uleste varsler om forslag til behandling, gruppeoppgaver, egne forslag, egne idéer og egne diskusjoner. Følger brukerens varselvalg. | `forsideoppsummering('aktuelt')` |
| Mine grupper | på | Aktive grupper brukeren er aktivt medlem av, de med noe nytt først, med «N nye». | `forsideoppsummering('grupper')` |
| Oppdaterte fagsider | på | Fagsider med publiserte endringer siste 30 dager, uten rutinejobber, med delene som ble endret. | `forsideoppsummering('fagsider')` |
| Nytt i idébanken | av | Uleste og nylige varsler om nye idéer, felles og i gruppene. | `forsideoppsummering('ideer')` |
| Mine oppgaver | av | Åpne gruppeoppgaver brukeren er ansvarlig for, høy prioritet først. | `forsideoppsummering('oppgaver')` |
| Diskusjoner jeg følger | av | Varsler fra aktive diskusjoner og diskusjoner på favorittsider. | `forsideoppsummering('diskusjoner')` |
| Favorittfagsider | av | De siste favorittene, som snarveier. | Favorittene appen alt har |

«Nylig besøkt» er utsatt: den krever ny lagring av hva brukeren ser på.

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
(`src/forside/registrerte.ts`) med tittel, ikon, standard, eventuelt funksjon
og plass, og innholdet. Eierprosjektet eier innholdet, dataene og reglene for
hvem som ser hva; rammeverket eier resten (#599, `docs/prosjektansvar.md` §2).

| Felt | Betyr |
| --- | --- |
| `tittel`, `ikon` | Navnet i «Tilpass forsiden» og på panelet. I feltet øverst er tittelen navnet på området, ikke en synlig overskrift |
| `standard` | Vist når brukeren ikke har valgt noe |
| `funksjon` | Funksjonen i katalogen over funksjoner (funksjonsbryterne, `docs/fagmiljoer.md`). Panelet finnes da bare for den som har funksjonen i fagmiljøet hen arbeider i |
| `plass` | `topp` for feltet øverst; ellers blant panelene |
| `fast` | Kan ikke skjules: står alltid der når brukeren har panelet |
| `innhold` | Komponenten, registrert med `senere(() => import(…), 'Navn')`, så koden hentes først når panelet vises |

**Bare for den som har det.** Hvem som har et panel, følger rettighetene
(`useModultilgang`, `tilgangFor` i `src/forside/moduler.ts`): et panel uten
funksjon har alle, et med funksjon bare den som har funksjonen der hen
arbeider (`public.mine_funksjoner()`), og et registrert panel krever et
fagmiljø å arbeide i. For alle andre finnes panelet ikke: verken på forsiden,
i «Tilpass forsiden» (heller ikke i «Gjenopprett standard») eller i koden som
hentes. Det er et grensesnitt, ikke en kontroll; det eierprosjektet henter,
kontrollerer tilgangen på nytt på serveren.

**Valget står.** Oppsettet har med panelene brukeren ikke har nå, med valget
hen hadde, så det tåler at funksjonen forsvinner og kommer tilbake:
opp/ned og dra og slipp flytter bare blant panelene brukeren har, og «Gjenopprett standard»
gjelder bare dem. Et panel med funksjon som mangler i det lagrede, får
standardvalget sitt, for det er nytt fordi funksjonen er det; et vanlig nytt
panel legges skjult nederst som før.

**Feltet øverst.** Står rett under fortolkningen, over panelene. I «Tilpass
forsiden» står det under «Fortolkning», merket «Øverst», med bryter men uten
opp/ned. Forslaget for kalenderen er standard på og mulig å skjule
(#599); skal det ikke kunne skjules, settes `fast`.

**Innholdet** får `fagmiljo` (fagmiljøet brukeren arbeider i), `tittel` og
`ikon` (`Modulinnholdprops`). Rammeverket gir hvert registrert panel det
samme som forsidens egne:

- Mens koden hentes, står panelet som et panel som henter. Feiler koden eller
  innholdet, feiler bare panelet, med «Prøv igjen» (`Panelstatus`).
- Innholdet settes opp på nytt for hvert fagmiljø, så det aldri viser det
  forrige fagmiljøets. Ellers holder det sin egen tilstand (som en valgt
  dato), også når forsiden tegnes på nytt.
- `usePanelhenting(modul, hent, utsnitt?)` henter med de samme reglene som
  forsidens egne paneler: ingenting før fagmiljøet er kjent, det hentede
  holdes per bruker, fagmiljø og panel (og `utsnitt`, som en dato), en
  henting som er ute deles, panelene hentes alt under et fagmiljøbytte
  (`forhentPaneler`, bare for panelene de nye rettighetene gir), og «Prøv
  igjen» henter bare panelet.
- Feiler en ny henting, også når serveren avviser tilgangen, vises feilen og
  ikke det som var hentet før, og det glemmes. Mister brukeren et panel,
  glemmes det som er hentet til det (`useGlemPanelerUtenTilgang` i `App`),
  så det aldri vises når panelet kommer tilbake.
- Blant panelene tegner innholdet hele kortet, gjerne med
  `Oppsummeringskort`; i feltet øverst tegner det alt inne i området.

Er eierprosjektets kode skjermet, som personalkoden (K-SKJ-8 i
`docs/personal.md`), må importgrensetesten deres godta denne ene lastingen.
Personals paneler («Dagen i dag» øverst, «Mine vakter» og panelene for de
felles aktivitetene, #701) er derfor ført opp
med `senere` i `src/sidekode.ts`, sammen med personalsiden, og
`registrerte.ts` tar dem derfra.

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

Oppsettet er én ordnet liste `{ modul, synlig }` per bruker, lagret i
brukerinnstillingene under `forside.moduler` (bare egne rader, RLS). Det er det
samme på alle maskiner og i alle fagmiljøer; innholdet følger fagmiljøet.

- Standarden (eller det siste kjente) tegnes med en gang; når det lagrede er
  hentet, byttes oppsettet uten at fokus flyttes. En endring brukeren gjør
  før det er hentet, vinner.
- Paneler appen ikke kjenner, hoppes over. Et panel som er kommet til siden
  brukeren lagret, legges nederst og skjult (`lesOppsett`).

«Tilpass forsiden» (`Modallag`) har én bryter og opp/ned per panel, og
«Gjenopprett standard». Panelene kan også dras i ⋮-håndtaket til venstre
(#706), med det felles dra-og-slippet (`useSortering`, Smett over dnd-kit):
bare loddrett, inne i vinduets ramme (`innenfor`), og med en plassholder der
panelet havner. Fortolkningen og feltet øverst står fast. Slippet gir plassen
blant panelene brukeren har (`flyttTil`), så panelene hen ikke har, står der
de sto, som med opp/ned (`flytt`, som er det samme ett steg om gangen).
Opp/ned er det samme med ett trykk, og tastaturet løfter en rad med mellomrom.
Hver endring gjelder og lagres med en gang.

Mens Smett drar, eier den rekkefølgen i DOM-en, så React tegner ikke en ny
rekkefølge før draget er over: det hentede oppsettet (`useForsideoppsett`),
opp/ned, bryterne og «Gjenopprett standard» (`endre(…, { etterDrag: true })`)
og ny tilgang (`useEtterDrag`) venter på `naarIkkeDrar`, og bygger på det
slippet ga. Brukerens egen endring vinner fortsatt over et oppsett som kommer
sent. Et slipp som er gjort, gjelder og lagres også om vinduet lukkes med en
gang (`useSortering` lar transaksjonen gjøre seg ferdig før brettet rives, og
et nytt brett på samme liste venter på den); et avbrutt drag lagrer ingenting.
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

## Filene

- `src/forside/` — panelene, oppsettet og kallene (rene funksjoner og API);
  `registrerte.ts` har panelene fra eierprosjektene
- `src/components/forside/` — forsiden, panelene, overskriften og «Tilpass
  forsiden»; `Registrertmodul.tsx` og `usePanelhenting.ts` er rammeverket for
  panelene fra eierprosjektene
- `src/styles/forside.css`
- `supabase/migrations/20261118211000_forsideoppsummering.sql`
- Tester: `forside.test.ts` (databasen), `forsidemoduler.test.ts` (oppsettet),
  `forsidevisning.test.tsx` (visningen), `forsidemodulrammeverk.test.tsx`
  (paneler med funksjon, feltet øverst og lasting ved behov, med oppdiktede
  paneler)
