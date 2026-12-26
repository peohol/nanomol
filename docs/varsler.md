# Varslene

Leses når noe ved bjella, varselvinduet eller hva som gir varsel skal endres.
Varslene berører ikke fortolkningen; de forteller bare at noe er endret.

## Hvor det ligger

| Hvor | Hva |
| --- | --- |
| `supabase/migrations/*_varsler.sql` | Tabellen, utløserne som lager varslene, og funksjonene som leser og merker dem lest |
| `supabase/migrations/*_favorittvarsler*.sql` | Varslene om endringer på favorittsidene, og hvordan hendelsene leses |
| `supabase/migrations/*_nye_ideer_varsler.sql` | Varslene om nye idéer |
| `supabase/migrations/*_diskusjoner.sql` | Varslene om diskusjonene (se `docs/diskusjoner.md`) |
| `supabase/migrations/*_p5_forslagsvarsler.sql`, `*_p5_forslagsbehandling.sql` | Kategoriene for endringsforslagene, og utløseren som lager varslene (se `docs/redaktorer-og-forslag.md`, «Behandling») |
| `src/varsler/modell.ts` | Kategoriene, valgene, føringene i endringsloggen som varsler, sorteringen og tekstene (rene funksjoner) |
| `src/varsler/api.ts` | Kallene mot Supabase og brukerinnstillingene |
| `src/components/varsler/` | Bjella (`Varselknapp`), tilstanden (`useVarsler`) og vinduet (`Varsler`) |
| `src/styles/varsler.css` | Vinduet. Tallet på bjella står i `toppmeny.css`, og skuffen arkivet står i, i `skuff.css` |
| `supabase/migrations/*_gruppechat_varsler.sql` | Varslene om gruppechatten (se `docs/gruppechat.md`, «Varslene») |
| `supabase/migrations/*_chatvarsler.sql`, `src/chatvarsler/` | Varslene på enheten (push) om nye chatmeldinger, utenfor bjella (se `docs/chatvarsler.md`) |
| `supabase/migrations/*_enhetsvarsler.sql`, `src/enhetsvarsler/`, `src/components/varsler/Enhetsvarsler.tsx` | Varslene på enheten for flere formål, med planlagte varsler, og bryteren i varselinnstillingene (se `docs/enhetsvarsler.md`) |
| `supabase/migrations/*_varselarkiv.sql` | Arkivet: når et varsel ble arkivert, og funksjonene som arkiverer og henter fram |

## Kategoriene

| Kategori | Når | Kan slås av |
| --- | --- | --- |
| `fortolkning` | En kommentar eller et regelsett publiseres, eller en føring i endringsloggen har `endrerFortolkning` | Nei |
| `kritisk_faglig` | En føring eksplisitt merket `kritiskFagligVarsel` | Nei |
| `mine_ideer` | Noen kommenterer en idé du skrev, eller svarer på en kommentar du skrev | Nei |
| `aktive_ideer` | Noen kommenterer en idé du har kommentert, uten at det er et svar til deg | Ja, på som standard |
| `nye_ideer` | Noen skriver en ny idé | Ja, av som standard |
| `mine_diskusjoner` | Noen kommenterer en tråd du startet, eller svarer på en kommentar du skrev i en tråd | Nei |
| `aktive_diskusjoner` | Noen kommenterer en tråd du har kommentert, uten at det er et svar til deg | Ja, på som standard |
| `mine_forslag` | Et endringsforslag du har sendt, får ny status, en kommentar eller et spørsmål | Nei |
| `forslag_til_behandling` | Noen foreslår en endring i innhold du behandler forslag til, eller forslagsstilleren svarer eller trekker forslaget | Ja, på som standard; vises bare for dem som kan behandle forslag |
| `funksjonalitet` | En føring eksplisitt merket `varsleFunksjonsendring` | Ja, på som standard |
| `favoritter` | Noen publiserer endringer på en fagside du har som favoritt | Ja, av som standard |
| `favorittdiskusjoner` | Noen starter en ny tråd på en fagside du har som favoritt | Ja, av som standard |
| `gruppeideer` | Noen skriver en ny idé i en gruppe du er med i | Ja, på som standard |
| `gruppeoppgaver` | Du får en oppgave i en gruppe, eller de ansvarlige behandler en idé du skrev i en gruppe | Ja, på som standard |
| `vaktforesporsler` | En vaktforespørsel til deg, eller utfallet av en du har sendt (Personal, #1242). Med e-post og varsel på enheten; et bytte som kommer mens du har fri, ligger bare her til du er tilbake (#1258) | Nei; vises ikke blant valgene (`utenValg`) |
| `drift` | Plassen i databasen eller disken trenger tilsyn (#1286, `docs/db-maling.md`, «Plassen og varslene»). Bare til systemarkitektene, sendt av databasemålingen med `intern.varsle_drift` | Nei; vises ikke blant valgene (`utenValg`) |
| ~~`gruppechat`~~ | Ikke i bjella fra D4b: uleste chatmeldinger står på chatknappen (`docs/gruppechat.md`, «Uleste») | Vises ikke |

Kategoriene står i `VARSELKATEGORIER`. Hver har en `gruppe` fra
`VARSELGRUPPER` (Fortolkning, Idéer, Diskusjoner, Grupper, Endringsforslag, Favorittsider, Vaktplan, Appen):
innstillingene viser gruppene i den rekkefølgen, hver med ikon og overskrift
og kategoriene sine under. Ikonene for gruppene står i `Varsler.tsx`. En
kategori med `bareForBehandlere` vises i innstillingene bare for dem som kan
behandle endringsforslag. En obligatorisk kategori med `utenValg` står i bjella, men ikke blant valgene, der den bare ville vært en bryter som ikke kan slås av. En kategori med `utenforBjella` har et annet
naturlig sted: den vises ikke i innstillingene, og varsler i den
verken vises eller telles i bjella, uansett et eldre valg (i dag bare
`gruppechat`). En ny
kategori får en gruppe; den trenger ingen ny gruppe med mindre den gjelder
noe helt annet. De som lages av databasen, er de
samme som `public.varselkategori`; en test passer på at de stemmer.
`funksjonalitet` og `kritisk_faglig` kommer bare fra endringsloggen og
krever ingen ny databasekategori. En ny databasekategori legges til med `alter type public.varselkategori add value` i en egen
migrasjon, og sist i `DATABASEKATEGORIER`. Utløseren som bruker den, skrives i
plpgsql, siden den nye verdien ikke kan brukes før migrasjonen er ferdig.
Brukerens valg lagres i `brukerinnstillinger` under `varsler.valg`, og
databasen lager varsler i alle kategoriene: det er appen som viser dem
brukeren har valgt. Å slå en kategori av og på igjen gir dem tilbake.

## Varslene i databasen

Utløsere lager varslene når noe skjer, gjennom `intern.varsle()`. Den som
gjorde det, varsles ikke.

- **Idékommentarer** (`idekommentarer_varsle`): idéens forfatter og den som
  fikk svar får `mine_ideer`, de andre som har kommentert i tråden
  `aktive_ideer`.
- **Nye idéer** (`ideer_varsle`): alle andre enn den som skrev idéen, får
  `nye_ideer`, ett varsel per idé. Det er lest når idéen åpnes, som varslene
  om kommentarene.
- **Idéene og oppgavene i gruppene** (P6b, `docs/fagmiljoer.md`, «Idéer og
  oppgaver i gruppene»): en ny gruppeidé gir `gruppeideer` til de andre
  aktive medlemmene i gruppen, ikke `nye_ideer`. Kommentarene på en
  gruppeidé gir `mine_ideer` og `aktive_ideer` som ellers. Behandlingen av en
  gruppeidé («Ikke aktuelt», åpnet igjen, gjort om til en oppgave, oppgaven
  fullført) gir forfatteren `gruppeoppgaver`, samlet i ett varsel per idé
  (nøkkelen `gruppeoppgaver:ide:<ID>`), og den som får en oppgave, får
  `gruppeoppgaver` med nøkkelen `gruppeoppgaver:<ID>`. Hendelsen sier hva som
  skjedde (`art`) og hvilken oppgave det gjelder (`gruppeoppgave`). Varslene
  har gruppens `gruppe_id`, så bare de som leser gruppen nå, ser dem, og en
  hendelse om en oppgave som er fjernet, står ikke. Et trykk på varselet går
  til gruppens arbeidsflater (`gruppemaal`): til oppgaven når varselet gjelder
  en oppgave (tildelt, fullført), ellers til idéen, også for kommentarene på
  en gruppeidé. Flaten legger seg over siden brukeren var på, og lukkes dit.
  Har et skjema i en arbeidsflate eller i idélagene
  endringer som ikke er lagret, spør det først (`forlatSkjemaene`,
  `docs/direktelenker.md`). Varselet merkes da lest først når brukeren
  faktisk går dit (`gaVaktet` i `Varsler.tsx`); blir brukeren i skjemaet,
  står det ulest.
- ~~**Gruppechatten**~~ (P7; fjernet i D4b, se `docs/gruppechat.md`,
  «Uleste»: utløseren er borte, og de uleste ble merket lest uten at noe ble
  slettet). Slik var det: en ny melding ga de andre aktive medlemmene i gruppen
  `gruppechat`, ikke systemarkitekter som ikke er med. Det er ett ulest varsel
  per gruppe (`gruppechat:<gruppe-ID>`, `gruppe_id` satt) med én hendelse:
  `kl`, `gruppechat` (gruppen), `antall` (meldinger siden varselet ble ulest)
  og `til_nr` (løpenummeret til den siste). Aldri meldingstekst eller avsender.
  Endringer og slettinger varsler ingen. Varselet merkes lest når brukeren har
  lest chatten til og med `til_nr` (`intern.merk_gruppechat_varsler_lest`,
  kalt av `merk_gruppechat_lest`; fjernet 20.12.2026, #1082), og står ulest om en nyere melding er kommet
  imens. `mine_varsler` viser gruppen ved navn, og bare mens chatten er slått
  på og brukeren leser gruppen. Vinduet viser «3 nye meldinger i <gruppe>», og
  et trykk åpner chatfanen gjennom skjemavaktene (`visGruppechat`), som for
  idéene og oppgavene i gruppene.
- **Diskusjonskommentarer** (`diskusjonskommentarer_varsle`): som
  idékommentarene, med `mine_diskusjoner` og `aktive_diskusjoner`.
- **Nye tråder** (`diskusjoner_varsle`): en ny tråd på en fagside gir
  `favorittdiskusjoner` til dem som har siden som favoritt, ett varsel per
  tråd. Å åpne tråden merker varslene om den lest.
- **Endringsforslagene** (P5, `docs/redaktorer-og-forslag.md`, «Varsler»):
  hver hendelse i et forslags tidslinje kan gi varsel, ett varsel per forslag
  og kategori. Forslagsstilleren får `mine_forslag` når en behandler gjør noe
  med forslaget, og behandlerne `forslag_til_behandling` når det kommer et nytt
  forslag eller forslagsstilleren svarer (`endringsforslag_hendelser_varsle`).
  Hendelsen har `forslag` og `art`;
  varselet viser det siste som skjedde og lenker til forslaget. Bare den som
  kan se forslaget, får og ser varselet.
- **Fortolkningen** (`objektpubliseringer_varsle`): hver publisering av en
  kommentar eller et regelsett (`intern.er_fortolkning`) varsler alle andre
  som kan lese det.
  Et utkast som lagres, varsler ingen: varselet kommer når endringen er
  publisert.

**Mottakerne** er bare dem som kan lese det varselet gjelder (P2b,
`intern.varselomfang`): et varsel om fortolkningen eller en tråd der får bare
medlemmene i fagmiljøet den hører til, og et om noe felles (en idé, en fagside,
en tråd på en fagside) alle med et aktivt medlemskap. Et varsel om en tråd i
en gruppe får bare dem som leser gruppen nå (`docs/fagmiljoer.md`,
«Gruppene»). Databasen setter `fagmiljo_id` eller `gruppe_id` på varselet
(begge null for felles). Den som fjernes fra en gruppe, ser ikke lenger
varslene derfra. Varsler fra et fagmiljø der
medlemskapet er avsluttet, vises ikke lenger, verken i `mine_varsler()`,
tellingen eller tabellen (radsikkerheten `rekkevidde`); de blir liggende til
de ryddes som de andre, og kommer tilbake om medlemskapet blir aktivt igjen.

Uleste varsler om det samme er **ett varsel**: ett om fortolkningen per
fagmiljø (`fortolkning:<fagmiljø>`), og ett per idé eller tråd og kategori
(`gruppe`). En ny hendelse legges i det uleste varselet;
når varselet er lest, begynner neste på et nytt. Samme fortolkningsobjekt
står bare én gang, med den siste publiseringen.

Hendelsene lagrer ID-er, og navnene slås opp når varslene leses
(`mine_varsler()`): en kommentar med navnet sitt, et regelsett med
analyttkodene, og analyttkoden reglene hører til, så varselet kan lenke til
fortolkningen for den. En idékommentar som er slettet, forsvinner fra varselet, og et
varsel uten hendelser vises ikke. Slettes idéen, går varslene med.

`mine_varsler()` gir alle uleste og de leste fra de siste 30 dagene
(`intern.varselfrist()`, og `VARSELFRIST_DAGER` i appen), med `lest_kl` og
`arkivert_kl`.
`merk_varsler_lest(varsler, til)` merker dem lest slik de var da lista ble
lest, så et varsel som har fått noe nytt imens, står ulest. Den rydder også
bort leste varsler eldre enn fristen. Å åpne en idé (`merk_ide_sett`) merker
varslene om den lest. `uleste_varsler()` teller de uleste per kategori, til
tallet på bjella. Den bygger ikke lista, men teller med de samme vilkårene
som `mine_varsler()` (rekkevidden, minst én hendelse som fortsatt kan vises,
de 200 nyeste uleste); `forventVarselparitet` i testene kontrollerer etter hver
prøve at tallet og lista stemmer for alle brukere. Et nytt vilkår i lista må
derfor også inn i tellingen. Tabellen kan bare leses, og bare egne rader.

`arkiver_varsler(varsler, til)` legger varslene i arkivet (`arkivert_kl`) og
merker dem lest, med samme vakt som `merk_varsler_lest`: et ulest varsel som
har fått noe nytt siden lista ble lest, blir stående. Den gir ID-ene til dem
som ble arkivert, og ble noen stående, henter appen lista på nytt. Et
arkivert varsel er alltid lest (`varsler_arkivert_er_lest`), så en ny hendelse
begynner på et nytt varsel, og det ryddes bort som de andre leste når fristen
har gått. Appen lagrer statusen for endringsloggen én gang om gangen, så den
siste endringen alltid lagres sist.
`gjenopprett_varsler(varsler)` henter dem fram igjen, som leste.

## Endringsloggen

Føringene i endringsloggen (`src/data/endringslogg.ts`) er varsler i appen, ikke i databasen:
de kommer med appen selv. En føring under utprøving (`bareSystemarkitekter`,
`docs/endringslogg.md` steg 4b) er aldri et varsel, heller ikke for
systemarkitektene. Hvor langt brukeren er kommet, lagres i
`brukerinnstillinger` under `varsler.endringslogg`: `fra` (føringene til og
med denne er historie), `lest` (de nyere som er lest) og `arkivert` (de av
dem som er lagt i arkivet). De er versjonsnumre; et publisert nummer endres
aldri (`docs/endringslogg.md`), så statusen holder også når nye endringer
kommer til. Første gang
begynner brukeren rett før den nyeste føringen, så den er et varsel og resten
ikke. `merkEndringerLest` flytter `fra` forbi de eldste leste som har passert
fristen, så listene over leste og arkiverte ikke vokser.

En versjonsoppføring gir **ikke automatisk varsel**. `funksjonalitet` krever
`varsleFunksjonsendring: true`, bare når kliniske farmakologer trenger å
kjenne til en vesentlig endring i hvordan fortolkningen brukes eller i
fagsidenes sentrale kliniske funksjonalitet. `endrerFortolkning: true`
gir obligatorisk varsel om endret fortolkningsresultat.
`kritiskFagligVarsel: true` gir et eget obligatorisk sikkerhetsvarsel,
også når ingen funksjon er endret.

Design, UX, navigasjon, ytelse, administrasjon, vanlige feilrettinger,
løpende faglig kuratering og interne endringer skal bare dokumenteres i
versjonsloggen. Omfang eller teknisk arbeidsmengde begrunner aldri i seg
selv varsling. Ved tvil: ikke varsle. Varsle om den samlede kliniske
funksjonen, ikke hver tekniske delendring. Kritiske pasientsikkerhetsforhold
er et særskilt unntak.

`utenVarsel: true` betyr normalt at føringen ikke krever ny versjon hos
brukeren. Den undertrykker vanlige funksjonsvarsler. Endret fortolkning og
kritiske faglige forhold overstyrer dette også for oppdateringsmeldingen:
brukere må få den nye versjonen for å kunne motta det obligatoriske varselet. Meldingen om at appen
må oppdateres er uavhengig av varslene i bjella. En ren stille
designjustering har ingen føring i det hele tatt.

## Bjella og vinduet

`Varselknapp` står rett til venstre for profilbildet. Tallet er de uleste i
de valgte kategoriene, med «9+» over ni, og hentes når appen åpnes, hvert
femte minutt mens fanen brukes, hver halvtime mens den står urørt (og da med
én gang noen rører den), og når fanen får fokus, høyst én gang i minuttet
(`useStatussjekk`, som idémenyen også bruker), og når
noe annet i appen ber om det (`oppfriskVarsler`, når Idéer lukkes).
Forsiden åpner vinduet med «Alle varsler» (`apneVarsler` i `src/varsler/bjella.ts`, som `Varselknapp`
hører etter), og viser de samme varslene i panelene sine (`docs/forside.md`).

Vinduet viser de uleste under «Nye» og resten under «Tidligere». Et varsel
leder dit det gjelder, og er lest når man går dit: idéen (`visIde`, som
`Ideknapp` hører etter), tråden på siden den står på (`visDiskusjon`, som
`Diskusjonsmeny` hører etter), føringen i endringsloggen (`visEndringslogg`) eller
fortolkningen reglene gjelder. «Merk som lest» og «Merk alle som lest» gjør det
samme uten å gå noe sted; «Merk alle som lest» gjelder bare kategoriene brukeren har slått på. Tannhjulet åpner innstillingene, der de
obligatoriske kategoriene står låst.

«Arkiver» ved et varsel, og «Arkiver alle» ved «Tidligere», legger varslene i
skuffen «Arkivet» nederst (`Skuff`, som Idéer også bruker), og et ulest
varsel som arkiveres, er lest. Der kan de åpnes som før, og «Hent fram fra
arkivet» legger dem tilbake under «Tidligere». Varslene fra databasen og
føringene i endringsloggen arkiveres på samme måte (`arkiver` og `gjenopprett`
i `useVarsler`), hver der de lagres.

## Favorittene

Når en redaktør publiserer endringer på en fagside, får alle som har stoffet
som favoritt (`stoffavoritter`, etter nøkkelen) et varsel, unntatt redaktøren.
Det er publiseringen som varsler, ikke lagringen: utkastene underveis varsler
ingen, så varselet kommer først når redigeringen er ferdig.

Utløseren på `objektpubliseringer` (`intern.varsle_favoritter`) ser på sidens
objekter og finner delene som er endret (`intern.endrede_sidedeler`):

- et innholdselement: panelet det står i, og panelet det sto i før, hver på sin
  side (et kort som fjernes, flyttes til `fjernet`, som ikke telles; et kort
  som flyttes til en annen side, er en endring på begge);
- siden selv: `navn` når navnet eller nøkkelen er endret, og panelene der
  panelreferansene er endret;
- en referanse som er endret: panelene der de publiserte sidene siterer den.

Gruppen er `favoritter:<sidens ID>`, så alt som publiseres på en side før
brukeren har lest varselet, blir ett varsel. Hendelsene har `side` og `deler`;
`mine_varsler` gir siden med navnet og nøkkelen slik de er nå
(`intern.varselside`). Vinduet viser «Ola Nordmann endret Litium» med delene
under, i sidens rekkefølge, og lenker til den første delen som er et sted på
siden. Reglene siden viser, varsles som endringer i fortolkningen.
