# Navigasjon: adresser, tilbake, Escape og hovedmenyen

Fasit for hvordan brukeren flytter seg i appen, innført med omleggingen av
forsiden, gruppene og chatten (D0–D7, #460–#473). Planen og designet den
bygde på, står i Git-historikken ([planen](https://github.com/peohol/nanomol/blob/b084910763c073a6a93ef35acf522aaac8a59299/docs/ux-dashboard-chat-navigasjon-plan.md),
[designet](https://github.com/peohol/nanomol/tree/b084910763c073a6a93ef35acf522aaac8a59299/docs/design/d0-dashboard-chat)). Endringer i navigasjonen
oppdaterer denne fila.

## Adressene

Adressefeltet er fasit (`src/domain/rute.ts`, `useRute`). Hver side har sin
egen adresse, og en adresse som leses og skrives igjen, er den samme.

| Adresse | Side |
| --- | --- |
| `#/` (og tom adresse) | Forsiden |
| `#/fortolkning` | Fortolkningssøket |
| `#/fortolkning/<nøkkel>` | Fortolkningen av en analytt eller modul |
| `#/fortolkning/<nøkkel>/rediger…` | Redigeringen av reglene |
| `#/stoff/<nøkkel>`, `#/sok?q=…`, `#/stoffregister`, `#/verktoy…`, `#/grupper…` | Fagsider, søk, register, verktøy og grupper som før |
| `#/chat`, `#/chat/gruppe/<ID>`, `#/chat/direkte/<ID>` | Chatten som helside, med samtalen som er valgt: en gruppechat eller en direktesamtale (`docs/gruppechat.md`, «Chatmenyen»; `docs/direktemeldinger-personvern.md`) |
| Alt annet | «Siden finnes ikke», med adressen urørt og en knapp til forsiden |

Gamle adresser skrives om uten ny oppføring i historikken: `#/analytt/HBUP`
blir `#/fortolkning/hbup`, og direktelenkene (`docs/direktelenker.md`) setter
adressen til siden de åpnes over. En adresse som peker på noe brukeren ikke
har tilgang til (et verktøy uten administratorrolle), går til forsiden.

Fortolkningen står montert hele tiden, skjult bak de andre sidene, så en
påbegynt fortolkning står der den sto når brukeren går tilbake til den.
«Åpne fortolkning» på forsiden og snarveien i hovedmenyen åpner derimot alltid
søket; analytten som sto, ligger igjen i historikken. Søkefeltet får fokus
hver gang fortolkningen kommer fram.

## Lukk og Escape: ett steg opp

Lukk (×, også på mobil) og Escape tar brukeren ett steg opp i hierarkiet,
langs veien hen gikk (Issue #928). Nettleserens tilbake- og framknapp (og
Androids tilbake) følger derimot bare historikken, også til en søskenside.

**Hierarkiet** står i `src/domain/hierarki.ts`. Forsiden står øverst. Hver
annen side har sidene som kan stå rett over den, og en standardplass:

| Side | Kan stå over | Standardplass |
| --- | --- | --- |
| Søket, stoffregisteret, verktøyoversikten, gruppeoversikten, endringsforslagene, Personal-sidene, «Siden finnes ikke», fortolkningssøket | forsiden | forsiden |
| En fagside | søket, stoffregisteret | forsiden |
| En versjon av en fagside | fagsiden | fagsiden |
| En kurateringsgren | en fagside, søket, stoffregisteret | forsiden |
| Et verktøy | verktøyoversikten | verktøyoversikten |
| En gruppe | gruppeoversikten | gruppeoversikten |
| Et forslag | forslagsoversikten (begge fanene) | «Mine forslag» |
| En analytt i fortolkningen | fortolkningssøket | fortolkningssøket |
| Redigeringen av en fortolkning | fortolkningen av analytten | fortolkningen av analytten |
| Et lag: en arbeidsflate i en gruppe, chatten som helside | hvilken som helst side som ikke er et lag | gruppen / forsiden |

Forsiden står over alt, og fortolkningen (søket og en analytt) over alle
sidene utenfor fortolkningen: den står montert bak dem, så det brukeren holdt
på med, står der når en side åpnet over den lukkes. En side kan også stå
lenger opp (søket over en versjon, gjennom fagsiden). En ny side er én
oppføring i `plass` der.

**Veien.** Hver oppføring i nettleserens historikk husker sidene over seg
(`history.state.ousfarSti`, se `src/hooks/useRute.ts`), fra forsiden og ned.
Går brukeren til en ny side, blir den nederste av sidene over den hen sto på,
og den selv, som kan stå over den nye, siden over den (`stiTil`). Søsken
hoppes dermed over: fra søket til fagsiden for A og videre til B, lukkes B
til søket, ikke til A. Ble siden åpnet direkte (et bokmerke, en lenke
utenfra, en ny fane), står standardplassene over den.

**Lukkingen** (`gaaOpp`, og `opp` fra `useRute`) går til siden over, med
søket og stedet på den slik de sto. Er det siden brukeren kom fra
(`history.state.ousfarFra`), går appen ett steg tilbake i historikken, så den
ikke fylles med de samme sidene om igjen. Ellers legges siden over i
historikken som en ny oppføring, så nettleserens tilbake fortsatt går til
siden som ble lukket. Brukeren sendes aldri ut av appen av Lukk eller Escape.
«Tilbake til …» over overskriften (`Tilbakelenke`) gjør det samme, og sier
hvor den går (`oppover`).

Hver side som kan lukkes, lukkes slik, både med Lukk og med Escape
(`useLukkMedEscape`), også mens den hentes eller viser en feil. Det gjelder
også en tidligere versjon av en fagside og en kurateringsgren; «Til fagsiden»
der er en egen, uttrykkelig handling.

Skriv aldri `window.location.replace` for å bytte side: den nullstiller
merkene. Bruk `gaaTil(rute, { erstatt: true })` i komponentene eller
`erstattAdressen(adresse)` utenfor React.

## Gruppene og arbeidsflatene (D3)

`#/grupper` er gruppeoversikten, og Tilbake går til forsiden. Gruppesiden
`#/grupper/<id>` lukkes til gruppeoversikten, eller til forsiden når den ble
åpnet derfra. Den gamle chatsiden
`#/grupper/<id>/chat` (D4b) åpner gruppesiden med samtalen i chatmenyen og
skrives om til `#/grupper/<id>` med `erstattAdressen`, uten en ny oppføring i
historikken.

Idéene og oppgavene i en gruppe er arbeidsflater:
`#/grupper/<id>/ideer[/<idé>]` og `#/grupper/<id>/oppgaver[/<oppgave>]`.
En arbeidsflate er et stort lag (`Modallag` med `arbeidsflate`) over siden den
ble åpnet fra (`flatebakgrunn` i `src/components/grupper/arbeidsflate.ts`), som
er siden over den i hierarkiet:

- fra en side i appen, som forsiden, et varsel eller gruppesiden: den siden
  står bak, og Tilbake, × og Escape går dit, som nettleserens tilbake;
- fra en lenke utenfra: gruppen står bak, og lukkingen går dit (`gaaOpp`),
  så brukeren ikke går ut av appen.

Et valg i lista på flaten erstatter adressen (`erstattAdressen`) og legger
ingenting i historikken; lukkingen går derfor til samme sted uansett hvor
mange idéer brukeren har sett på.

## Ulagret arbeid

Skjemaene melder seg på én felles vakt mens de står (`useSkjemavakt`,
`src/hooks/navigasjonsvakt.ts`), med statusen sin: uendret, ulagret eller
lagrer. Skjemaer som alt vet om de er endret, melder seg på der de vet det:
`useForlatvakt` (idéer, oppgaver og grupper), redigeringsvinduene på
fagsidene og i fortolkningsreglene (`Skjemaramme`) og forslagsskjemaet. Et nytt
skjema med en `Forlatvarsel` melder seg på på samme måte. Personals skjemaer
(aktiviteter, fraværsperioder, gjentakelser, medarbeidere, regler,
påminnelser, kalenderabonnementet og vurderingene i Ferie) melder seg på med
`skjemastatus` og `utkastEndret` fra samme fil (#941).

- **Fanen lukkes eller lastes på nytt.** Har et påmeldt skjema endringer som
  ikke er lagret, eller lagrer det, spør nettleseren først. Når appen selv
  laster på nytt ved en oppdatering, tas det som er skrevet, vare på i stedet
  (`oppdaterOgTaVare`, [oppdatering.md](oppdatering.md)), og nettleseren
  spør ikke.
- **Nettleserens tilbake og fram.** Hver oppføring merkes også med sin plass
  i historikken (`history.state.ousfarNr`). Et skjema på sin egen adresse
  melder seg i tillegg som navigasjonsvakt (`useNavigasjonsvakt`). Går
  brukeren tilbake eller fram i nettleseren mens en vakt har endringer,
  setter `useRute` adressen tilbake der den sto og lar vakten spørre;
  forkaster brukeren endringene, tas det samme steget igjen. Tilbake, × og
  Escape går gjennom den samme vakten.
- **Økten avsluttes** ved tolvtimersgrensen eller fra en annen fane: det
  brukeren holdt på med, kommer tilbake når den samme brukeren logger inn
  igjen ([oppdatering.md](oppdatering.md), «Når økten avsluttes»).

## Escape: lagstakken

Lag som legger seg over siden, som hovedmenyen og et nedtrekk, melder seg på
i lagstakken mens de står åpne (`useEscapelag`, `src/hooks/lagstakk.ts`). Én
lytter i vinduet gir trykket til laget som ble åpnet sist, og bare det:

1. Har et felt eller en knapp alt brukt trykket (`preventDefault`), som når
   søkefeltet tømmes, lukkes ingenting.
2. Står et dialogvindu åpent, lukker nettleseren det, og lagene utenfor
   vinduet får ikke trykket. Et lag inni vinduet, som et nedtrekk i et skjema,
   får det, og bare det lukkes: `Modallag` lar tasten gå forbi seg mens det
   øverste laget står inni vinduet (`overstLagInni`), også når skjemaet har en
   vakt mot ulagrede endringer. Neste trykk går til vinduet.
3. Ellers lukkes det øverste laget, og trykket tas fra resten av appen.

Sidene (`useLukkMedEscape`) og fortolkningens taster (`useKeyboard`) ligger i
ro så lenge et lag står åpent, og hører ikke på et trykk som alt er brukt.

I fortolkningen går Escape bakover gjennom fortolkningens egne trinn og
stopper i søket: der tømmer det søkefeltet, og et nytt trykk gjør ingenting.
Til forsiden går brukeren med knappen «Til forsiden» eller snarveien i
hovedmenyen.

Chatten (D4a) har to lag i stakken: helsiden `#/chat`, der Escape er
«Gjenopprett» (til siden helsiden ligger over, med chatmenyen åpen på samme
samtale), og chatmenyen mens fokus står i den, der Escape slipper fokus på
brede flater og lukker på smale. Menyen blir stående til den lukkes med ×.
Fokus står i menyen når det kom dit med tastaturet, i et felt, eller når appen
selv flyttet det dit, som når menyen åpnes med pekeren (D7); da når Escape
aldri fortolkningen bak.

Et nytt lag som skal lukkes med Escape, bruker `useEscapelag` og lytter ikke
etter tasten selv. Kalenderen (Personal) har i tillegg nivåer som ikke er
lag: et drag avbrytes før lagene, og «Velg flere» og fullsidevisningen
avsluttes etter lagene og før siden lukkes (`src/personal/kalender/escape.ts`);
lagstakken er uendret. Testene står i `src/__tests__/lagstakk.test.tsx` og under
«forsiden og veien tilbake» i `src/__tests__/navigasjon.test.tsx`, og hierarkiet i `src/__tests__/hierarki.test.ts`.

## Hovedmenyen

Hovedmenyen (Ctrl + M, menyknappen øverst til venstre) er et hierarki av
menynivåer (Issue #604). Et valg med undermeny erstatter innholdet i
menypanelet med nivået under; det ekspanderer ikke og åpner ikke et nytt
panel ved siden av.

```
Meny
├─ Forsiden · Fortolkning
├─ Fag
│  ├─ Stoffregister: søk, «Hele stoffregisteret», stoffkategoriene
│  │  └─ <kategori>: stoffene, med underkategoriene som mellomoverskrifter
│  ├─ Verktøy: «Verktøyoversikten» og verktøyene (for dem som ser verktøyene)
│  └─ Favoritter
├─ Personal (når det har et valg; Nanomol Personal)
├─ Grupper · Chat (når chatten er på) · Endringsforslag
├─ Apputvikling: Idéer for appen, Planlagte oppgaver (systemarkitektene)
├─ Administrasjon: valgene etter rollen (`ADMINVALG`)
└─ Endringslogg med versjonen (nederst og dempet)
```

Endringsloggen åpnes fra valget helt nederst i menyen (Issue #867), som står
mindre og dempet: de fleste bruker den sjelden, så den skal kunne finnes uten
å stå på hver skjerm. Den åpnes også på en bestemt føring fra en utført
oppgave, et varsel eller forsiden (`visEndringslogg`).

### Arkitekturen

- **Modellen** står i `src/components/meny/menytre.ts`: et nivå
  (`Menyniva`) har avsnitt med valg (`Menypunkt`), og et valg er en lenke
  (`adresse`), en handling (`handling`, som åpner et vindu) eller en
  undermeny (`undermeny`). Et valg kan ha ikon, en linje under navnet, et
  tall eller en merknad til høyre (`merke`, `hint`), markeringer for det
  som venter (`markeringer`, se «Markørene»), en
  knapp ved siden av (`tillegg`) og om det er siden brukeren står på
  (`gjeldende`), og hente i forkant det det åpner (`forhent`). Et avsnitt
  med `nederst` står helt nederst i nivået, mindre og dempet. Et nivå kan ha
  et søkefelt (`sok`), en bryter (`bryter`) og en tekst når det er tomt
  (`tomt`).
- **Hovedmenyens tre** bygges i `useHovedmenyen`
  (`src/components/Menynavigasjon.tsx`); Fag i `meny/fagmeny.ts`. Et nytt
  valg eller en ny undermeny er én oppføring der, uten egen kode for
  visning, tastatur, varsler eller tilstand.
- **Visningen** er `Sidemeny` (panelet, toppfeltet, stien og tastene) og
  `meny/Menyniva.tsx` (innholdet i ett nivå), med stilene i `sidemeny.css`.
  Bare nivået brukeren står på, tegnes.

### Tilgang og varsler

- Et valg brukeren ikke skal ha, får `vis: false` (eller tas ikke med).
  `rensNiva` tar bort skjulte valg og undermenyer uten innhold, også når
  innholdet ble borte lenger ned, så en tom undermeny aldri vises. Å skjule
  et valg er ingen tilgangskontroll: databasen, Edge-funksjonene og sidene
  kontrollerer selv (adressen til et verktøy fører fortsatt til forsiden for
  den som ikke ser verktøyene).
- **Personal** har sidene under `#/personal/` (#606, #925): Kalender, Mine
  vakter, Aktiviteter, og etter rollen Vaktfordeling, Medarbeidere og
  Regler, de samme som fanene på siden (`PERSONALSIDER` og
  `usePersonalvalg`). Et valg her når Personal alt er åpen, bytter fane uten
  en ny oppføring i historikken (`erstatt` på menyvalget). Grenen vises bare for den som
  har funksjonen `personal` i fagmiljøet hen arbeider i, etter
  funksjonsbryterne per fagmiljø (#598). Under utprøvingen er det
  systemarkitekter som selv er medlemmer av Sandkasse. Valgene og hvem som
  ser dem står i `src/personaltilgang.ts` (Nanomol Personal). For alle andre
  vises ikke grenen, og adressen er nøyaktig som en ukjent adresse; koden i
  `src/personal/` hentes først når siden vises for noen med tilgang
  (`docs/personal.md` §8.3, K-SKJ-2 og K-SKJ-8).
- Bare valg brukeren har, kan gi markører: et skjult valg tar markeringene
  sine med seg (`rensNiva`), og statusen hentes bare for den som har tilgang.
- Siden brukeren står på, merkes med `aria-current="page"`; valgene som
  fører ned til den, får et svakere merke (`data-gjeldende="under"`).

### Markørene

Hovedmenyen har to slags oppmerksomhetsmarkører (Issue #738), og en
menyknapp uten markører betyr at ingenting i menyen krever oppmerksomhet,
etter den siste statusen appen har fått:

- **Usett** (en fylt prikk i aksentfargen): noe nytt brukeren ikke har sett,
  i dag nye kommentarer på idéene. Borte når innholdet er sett (idéen er
  åpnet, også på en annen enhet; lesingen ligger i databasen).
- **Krever oppfølging** (et utropstegn i en sirkel i en dempet okerfarge):
  et forhold som venter på at noen gjør noe: en gruppeinvitasjon som venter
  på svar, en datakilde som bør ses over, en faglig kildesak som venter på
  beslutning. Borte først når forholdet er håndtert. En statussjekk som
  feilet, er også oppfølging («… kunne ikke sjekkes»), så en feil aldri ser
  ut som at alt er i orden; det forrige svaret står ved siden av til neste
  sjekk lykkes.

Formen skiller dem, ikke fargen alene, og begge kan stå samtidig.

- **Modellen** står i `src/components/markor/markering.ts`: en `Markering`
  har arten (`usett` eller `oppfolging`), teksten ved det som utløste den
  (`tekst`, som «FEST og PubChem bør ses over») og eventuelt en kortere
  tekst for nivåene over (`over`, som «2 datakilder bør ses over»). Et
  menyvalg bærer sine i `markeringer`; den som eier statusen, lager dem
  (`idemarkeringer` i `ideer/idevisning.ts`, `datakildemarkeringer` og
  `kildemarkeringer` i `konto/adminvisning.ts`, invitasjonene i
  `useHovedmenyen`).
- **Forplantningen** gjøres av menytreet (`meny/menytre.ts`):
  `markeringerVed` gir valgets egne og alt i undermenyene,
  `markeringerINiva` alt på et nivå og under det (menyknappen), og
  `markeringerUtenfor` det som venter et annet sted enn nivået brukeren står
  på (`Tilbake`). En ny funksjon eller undermeny trenger bare å sette
  `markeringer` på valget sitt; visning, forplantning og skjermlesertekst
  kommer av seg selv.
- **Visningen** (`markor/Markor.tsx`): under hvert valg med noe som venter,
  står én kort linje per art med symbolet foran (`Markorlinjer`), med den
  spesifikke teksten ved valget og den korte over det; lange tekster kortes
  av («A · B · 2 til»), og hele teksten står for skjermlesere. Menyknappen
  og «Tilbake» har symbolene i hjørnet (`Hjornemarkorer`), og teksten i
  navnet. Valg uten noe som venter, ser ut som før.
- **Når menyen åpnes på et undernivå**, viser «Tilbake» det som venter
  andre steder i menyen, så brukeren kan følge markørene dit.
- **Oppdatering:** statusen sjekkes når appen åpnes, jevnlig, når fanen får
  fokus (høyst én gang i minuttet) og når et vindu fra menyen lukkes
  (`useStatussjekk`; tilsynet i administrasjonen står i samme runde, men
  spør bare når svaret er en halvtime gammelt). Å se en idé sjekker
  idéene på nytt med en gang (`meldIdeSett`), og å svare på en invitasjon
  henter gruppene på nytt. Å åpne en meny eller undermeny merker ingenting
  som sett.
- **Utenfor markørene:** chatten har sin egen boble og forslagene sitt tall
  i kontomenyen, og bjella sine varsler; i menyen står chatten og
  forslagene bare med tallet sitt (`merke`), uten markører på menyknappen.
- Stilene står i `src/styles/markorer.css`, som `main.tsx` alltid laster,
  så markørene er synlige før funksjonene som lastes ved behov, er åpnet.

### Navigasjonen i menyen

- Toppfeltet står fast med nivåets navn, «Tilbake til …» på undernivåene,
  «Til hovedmenyen» fra nivå to og dypere, og «Lukk menyen» på alle nivåer.
  Under det står ett rulleområde i hele høyden; ingenting annet i panelet
  ruller, og ingen knapper står fast nederst.
- Stien (`sidemeny/sti`), søket i nivået (`sidemeny/sok`) og «Vis
  underkategorier» tas vare på med `useBevart`, så menyen åpnes igjen på
  nivået den sto, også etter en oppdatering. Rulleplassen på nivået
  brukeren gikk fra, står der igjen når hen går tilbake. En sti til et nivå
  brukeren ikke lenger har, kortes av der det slutter.
- Nivåene legger ingenting i nettleserens historikk. Menyen lukkes når en
  lenke følges eller en handling åpner et vindu, ikke når nivået byttes. En
  lenke som åpnes i en ny fane (Ctrl, Cmd, Shift eller midtknappen), lar
  menyen stå.
- Tastaturet: Ctrl + M åpner og lukker; pil opp og ned går mellom valgene og
  søkefeltet (også fra panelet rett etter åpning); høyre eller Enter går inn
  i en undermeny, med fokus på det første feltet der; venstre går tilbake,
  med fokus på valget brukeren kom fra; tabulator går rundt i panelet.
  Escape tømmer et søkefelt med tekst, og lukker ellers menyen gjennom
  lagstakken. Fra pekeren får nivåets navn fokus, så skjermlesere sier hvor
  brukeren er.
- Et nytt nivå glir kort inn fra siden det kom fra; uten bevegelse
  (`prefers-reduced-motion` eller valget i Innstillinger) står det der med det
  samme.
- På smale flater fyller panelet hele bredden, trykkflatene er minst 44 px,
  og toppfeltet blir lavere på lave skjermer (som en telefon som ligger).
  Høyden følger mobilnettleserens synlige høyde (`100dvh`), og toppfeltet og
  lista holder seg innenfor de sikre områdene.

### Stoffregisteret i menyen

Søkefeltet øverst finner stoffene på begynnelsen av ordene i navnet og de
andre navnene (`navneord` og `begynnerOrd` i `faginnhold/sok.ts`, det samme
som verktøysøket), uten å hente noe; søket og navnene deles likt på
bindestrek, komma og andre skilletegn, så «THC-COOH» og
«3,4-metylendioksymetamfetamin» treffer. Som i fagsøket treffer søket også
når navnenøkkelen (`domain/sokenavn.ts`) til navnet begynner med søkets, så
«THCCOOH» og «kvetiapin» finner det samme som «THC-COOH» og «quetiapin».
Treff på et annet navn viser det navnet ved siden av. Kategoriene står med ikonet og antallet stoffer. En kategori
viser stoffene med underkategoriene (som SSRI, SNRI og TCA) som
mellomoverskrifter, eller i én bolk med «Vis underkategorier» av. Hvert stoff
lenker til fagsiden; laboratoriets koder står aldri her
(`docs/domener.md`). Menyen bruker det samme registeret som helsiden
(`Stoffregisterkilde`) og henter ingenting selv ved oppstart; tallet på
forslag som venter, hentes først når menyen åpnes.

Testene står i `src/__tests__/menytre.test.ts` (modellen og Fag),
`src/__tests__/toppmeny.test.tsx` («hovedmenyen») og
`src/__tests__/navigasjon.test.tsx` («stoffregisteret i hovedmenyen»), og
nettleserkontrollen i `src/__tests__/qa/hovedmenynettleser.ts`.
