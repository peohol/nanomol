# Nanomeldinger

Nanomeldingene er den åpne, løpende meldingstråden på forsiden: et digitalt
pauserom for korte spørsmål, tips og hverdagsprat, lokalt i fagmiljøet og
nasjonalt mellom fagmiljøene (Peder 15.12.2026, #972). Dokumentet er fasit
for reglene, tilgangen, levetiden og brukerflaten. Panelets plass på forsiden
står i [forside.md](forside.md).

## Arbeidsdelingen

| Flate | Brukes til |
| --- | --- |
| Nanomeldinger | Uformell og forgjengelig samhandling; borte etter sju dager |
| Direktemeldinger | Privat samtale mellom to |
| Gruppechat | Arbeid i en gruppe eller i hele fagmiljøet |
| Diskusjoner | Varig faglig og emnebasert samhandling |
| Idébanken | Forslag og videreutvikling |
| Viktig nytt | Informasjon alle skal få med seg |

Nanomeldingene skal ikke vokse inn i de andre: ingen undertråder, emner,
arkiv, søk, festede meldinger, prioritet, avstemninger, videresending eller
kategorier, og ingen flere kanaler enn de to.

## De to samtalene

- **Fagmiljøets samtale** har navnet til fagmiljøet og leses og skrives bare
  av aktive medlemmer der. En systemarkitekt som ser inn i et fagmiljø uten
  å være medlem, leser den ikke; fanen står da med en lås, og den nasjonale er
  valgt.
- **Hele Nanomol** leses og skrives av alle med aktivt medlemskap i minst ett
  fagmiljø.

Fagmiljøets samtale er den brukeren arbeider i (`arbeidsfagmiljo`). Bytter
brukeren fagmiljø, åpnes samtalene på nytt og den nye lokale fanen er valgt.
Den nasjonale er den samme uansett.

**Tilhørigheten nasjonalt.** En nasjonal melding står med hele navnet og ett
fagmiljø: det forfatteren arbeidet i da meldingen ble publisert, når hen selv
er medlem der; ellers primærfagmiljøet, ellers et annet eget
(`intern.nanotilhorighet`). Andre medlemskap vises aldri. Tilhørigheten lagres
på meldingen og endres ikke om forfatteren senere bytter fagmiljø.

## Reglene (Peder 15.12.2026)

| Regel | Verdi | Håndheves |
| --- | --- | --- |
| Lengde | 280 tegn (Unicode-kodepunkter), én linje | `intern.gyldig_nanotekst`; appen gjør linjeskift til mellomrom |
| Formatering | Fet, kursiv, gjennomstreket, lenke og emoji | `intern.gyldig_nanoformat`; se «Teksten» |
| Levetid | 168 timer fra publiseringen; redigering forlenger ikke | Se «Levetiden» |
| Redigering | Forfatteren, i 15 minutter; meldingen merkes «redigert» | `endre_nanomelding` |
| Sletting | Forfatteren når som helst; de lokale administratorene i eget fagmiljø; systemarkitektene nasjonalt | `slett_nanomelding`, `intern.kan_moderere_nanosamtale` |
| Reaksjoner | 👍 ❤️ 😂 😮 😢 🎉, høyst én av hver per bruker og melding | `reager_nanomelding`, `intern.nanoreaksjonsvalg` |
| Takt | 10 meldinger i minuttet per bruker, på tvers av samtalene | `send_nanomelding` |

Tallene står ett sted, `intern.nano_grenser()`, og appen leser dem fra
`apne_nanomeldinger().grenser` (`NANOGRENSER` i `src/nanomeldinger/modell.ts`
brukes til svaret er lest).

Nanomeldingene gir **ingen varsler**: ikke push, e-post, bjella eller
chattelleren, og ingen lesekvitteringer, skriveindikatorer, pålogget-liste
eller @-omtaler. Reaksjoner gir heller ingen varsler og endrer ikke hva som er
lest.

## Databasen

`supabase/migrations/20261215050000_nanomeldinger.sql`.

| Tabell | Innhold |
| --- | --- |
| `nanosamtaler` | Én rad per samtale (uten `fagmiljo_id`: den nasjonale). Tellere og tidspunkt, ingen tekst og ingen avsender. Raden er låsen skrivingene tar og dørklokken sanntiden lytter på |
| `nanomeldinger` | Meldingene: løpenummer i samtalen (`nr`), ren tekst, formateringen som spenn (`format`), fagmiljøet meldingen vises med, og meldingen den svarer på |
| `nanoreaksjoner` | Reaksjonene; forsvinner med meldingen |
| `nanolest` | Hvilke løpenumre hver bruker har sett, per samtale |

Nettleseren når meldingene, reaksjonene og lesingen bare gjennom funksjonene
(`security definer`, kategori `rekkevidde` i tilgangskatalogen):

| Funksjon | Gjør |
| --- | --- |
| `apne_nanomeldinger(antall)` | Begge samtalene med de nyeste meldingene, de uleste, grensene og fagmiljøet |
| `les_nanomeldinger(samtale, for_nr, antall)` | Eldre meldinger |
| `nanomeldinger_endringer(tilstand)` | Det som er nytt i samtalene klienten har åpne, og de uleste, i ett kall |
| `send_nanomelding(samtale, klient_id, tekst, format, svar_til)` | Sender; samme `klient_id` på nytt gir den samme meldingen |
| `endre_nanomelding`, `slett_nanomelding`, `reager_nanomelding` | Endrer, sletter, reagerer |
| `merk_nanomeldinger_lest(samtale, nr[])` | Merker meldinger sett; uten numre alle i samtalen |

**Tilgangen regnes ut ved hvert kall** (`intern.kan_lese_nanosamtale`), også
for reaksjoner, sitater, tellere og sanntid. Den som mister medlemskapet,
mister alt med en gang: neste kall avvises, klienten tømmer panelet og
glemmer utkastene. Et svar kan bare vise til en melding i samme samtale, så
ingenting lekker mellom den lokale og den nasjonale.

**Profilene.** Den som leser en samtale, ser navnet og bildet til forfatterne
av de levende meldingene der (`mine_nanoforfattere()` og leseregelen på
`profiles`), også nasjonalt, som i diskusjonene. Profilkortet ved hovering
følger fortsatt `intern.synlige_profiler`, så stilling og andre medlemskap
vises ikke til dem som ellers ikke ser dem.

**Meldingsteksten** skrives aldri i tilgangsloggen, i feilmeldinger, i logger
eller i varsler. Tabellene har ingen loggutløser.

## Levetiden

En melding eldre enn 168 timer leses aldri ut, uansett om raden står: alle
lesefunksjonene filtrerer på tiden. Radene slettes

- under samtalens lås ved neste skriving i samtalen,
- av databasen selv hver time (`nanomeldinger-rydd`,
  `intern.rydd_nanomeldinger()`), og
- i den nattlige kontrollen sammen med chattene (`LAGRINGSJOBBER` i
  `src/drift/gruppechatLagringstid.ts`), som feiler hvis noe står igjen.

Slettingen er hard: ingen plassholder, og reaksjonene og henvisningene fra
svar forsvinner med meldingen. Et svar står igjen uten sitat. Et sitat viser
alltid originalen slik den er nå, aldri teksten fra før en endring.

**I åpne klienter** fjernes en melding når levetiden er ute etter serverens
klokke, uten å vente på noe svar, og sitater av den går samtidig
(`utenUtgatte`, `nesteUtlop`). En melding som slettes for hånd, forsvinner hos
alle ved neste henting (`siste_sletting` og `levende` i endringene).
Meldingene ligger bare i minnet i nettleseren: ingenting lagres på enheten, og
de er ikke med i mellomlageret forsiden bruker ved oppstart.

**Sikkerhetskopiene.** Meldingene og reaksjonene er ikke med i kopiene
(`UTELATTE_TABELLER` i `src/drift/sikkerhetskopi/manifest.ts`,
[sikkerhetskopi-personvern.md](sikkerhetskopi-personvern.md)). Samtaleradene
og lesingen er med; de har ingen tekst.

## Pasientopplysninger

Regelen i [pasientopplysninger.md](pasientopplysninger.md) gjelder.
Databasen avviser tekst som ser ut som et fødselsnummer
(`intern.krev_uten_personnummer`), med samme tekst som ellers i appen, og
appen har ingen påminnelse. En avvist melding står igjen hos forfatteren med
teksten, så den kan rettes. Fjerning: forfatteren eller den som modererer
samtalen sletter meldingen, og den er helt borte; levetiden tar resten.

## Teksten

En melding er ren tekst på én linje med formateringen ved siden av:
`format` er spenn i Unicode-kodepunkter, `{ t: 'f' | 'k' | 's' | 'l', fra,
til, url? }`. Ingen HTML leses eller lages noe sted, så en melding kan ikke
bære annet enn tekst, de fire slagene formatering og adresser som begynner med
`http` eller `https` (`erNanolenke`, og det samme i databasen).

- `src/nanomeldinger/tekst.ts` gjør skrivefeltets dokument om til tekst og
  spenn og tilbake, og deler teksten i biter visningen tegner (`tekstbiter`).
- Adresser som står skrevet i teksten, blir lenker; de vises i kortform.
- **Lenker til Nanomol** får navnet på stedet når leseren selv har det i
  appen: fagsiden fra stoffregisteret, verktøyet fra verktøyregisteret, og
  fortolkningen fra analyttene i eget fagmiljø (`internlenke`). Navnet hentes
  aldri fra meldingen eller fra databasen, så en lenke gir ikke fra seg noe
  leseren ikke kan se selv; uten treff står adressen som den er. Lenken åpnes
  i appen der leseren står.
- Ingen forhåndsvisning av lenker, og ingenting hentes fra adressene.

## Sanntiden

Mønsteret er gruppechattens ([gruppechat.md](gruppechat.md), «Sanntiden»), og
dørklokken og flettingen gjenbrukes (`sanntid/dorklokke.ts`,
`flettMeldinger`, `ubekreftede`). Sanntiden bærer bare at `nanosamtaler` er
endret, aldri tekst; radsikkerheten på tabellen avgjør hvem som får
hendelsene.

`src/nanomeldinger/kontroller.ts` (uten React) eier tilstanden mens panelet
står åpent. Runden, oppkoblingen (dørklokken, livstegnet, synlig fane og
nettet) og sendekøen er felles med chatten: `src/meldinger/livssyklus.ts` og
`src/meldinger/sendeko.ts`, så en retting der gjelder gruppechatten,
direktemeldingene og nanomeldingene.

- Dørklokken, ny tilkobling, synlig fane, nettet tilbake og et livstegn hvert
  45. sekund fører alle til samme henting: det som er nytt i begge samtalene i
  ett kall. Tallet på uleste i fanen som ikke vises, følger derfor med.
- Livstegnet er sikkerhetsnettet under dørklokken: det henter det en tapt
  ringing ikke sa fra om, og oppdager at tilgangen er tatt. Panelet står på
  forsiden hos alle, så det hviler når ingen har rørt appen på to minutter
  (pekeren, en tast, hjulet, et trykk) og sanntiden står: da går det hvert
  fjerde og et halvt minutt, aldri mer enn fem (`HVILELIVSTEGN_MS`, som appens øvrige sjekker), og med en gang
  brukeren rører appen igjen. En åpen, synlig fane ingen bruker, gjør dermed
  13–14 kall i timen i stedet for 80. Nye meldinger kommer som før gjennom
  dørklokken. Uten sanntiden, og mens appen er i bruk, går livstegnet hvert
  45. sekund. Følgen, godtatt av Peder 20.12.2026: tas tilgangen fra en som
  har panelet åpent, tømmes panelet innen ett minutt mens appen er i bruk; på
  en skjerm ingen har rørt på to minutter skjer det ved første berøring, og
  senest etter fem minutter. Chatten og direktemeldingene hviler ikke og
  tømmes alltid innen ett minutt (`gruppechat-personvern.md`, «Tap av tilgang»).
- Egne meldinger sendes én om gangen, i rekkefølgen de ble skrevet, med en
  `klient_id` som gjør at et nytt forsøk aldri gir en melding til.
- Forlater brukeren forsiden mens en sending pågår, leses ikke svaret. Når
  panelet åpnes igjen, sendes det som ikke er bekreftet, på nytt med samme
  `klient_id`; går det ikke, står meldingen som usendt og kan prøves igjen
  eller forkastes. En melding blir aldri stående som «Sender …».
- En side med eldre meldinger tas bare inn når den er minst like ny som
  samtalen (`tarEldre`). Er noe endret mens den ble hentet, leses den på
  nytt, så en melding som er slettet imens, ikke kommer tilbake.
- Et endringssvar som ble bedt om før eldre meldinger ble lagt foran, gjelder
  bare det det ble bedt om (`dekker`): endringstelleren står, og endringene
  hentes en gang til med alt.
- Svarer databasen at brukeren ikke leser en samtale lenger, åpnes alt på
  nytt; uten aktivt medlemskap er panelet stengt og tømt.

`src/nanomeldinger/tilstand.ts` er de rene flettereglene (én melding per
`id`, nyeste `endring` vinner, det som er sett på enheten blir aldri ulest
igjen).

## Lesingen

Lesingen er en mengde løpenumre per bruker og samtale, ikke et vannmerke: å
se den nyeste meldingen gjør ikke eldre, usette meldinger lest.

- En melding er lest når minst 60 % av den har stått synlig i 0,8 sekunder
  mens fanen i nettleseren er framme, vinduet er i bruk og ingenting ligger
  over samtalen (`useLesevakt`). En skjult fane, et panel utenfor skjermen,
  et vindu som ikke er i bruk eller et annet vindu over, gir ingen lesing.
- Egne meldinger er aldri uleste. Slettede og utgåtte teller ikke.
- Lesingen merkes med en gang i appen og skrives samlet til databasen like
  etter, så den er den samme på alle enheter.
- «Merk alle som lest» i panelmenyen gjelder samtalen som vises.

## Brukerflaten

`src/components/nanomeldinger/`, stiler i `src/styles/nanomeldinger.css`.

**Panelet** («Nanomeldinger», `Nanopanel`) er et vanlig panel på forsiden:
nederst til høyre i standarden ([forside.md](forside.md), «Standarden»), og kan flyttes, tas bort (×) og legges til igjen (+) rett på forsiden.
Lista har en avgrenset høyde og ruller for seg, og skrivefeltet står nederst.
Koden hentes først når panelet vises, og panelet venter ikke på og forsinker
ikke resten av forsiden eller fortolkningen. «Åpne i stort vindu» viser den
samme samtalen i et vindu (`Modallag`), som fyller skjermen på mobil og holder
skrivefeltet over skjermtastaturet. Samtalen vises ett sted om gangen, så
utkastet, rullingen og lesingen er de samme.

**Fanene.** Fagmiljøets fane står først og er valgt; valget står mens appen
er åpen. Hver fane har sitt tall på uleste (skjult når det er null), og hver
samtale sin egen lesing, rulleposisjon og sitt eget utkast.

**Hvem meldingen går til**, er tydelig hele tiden uten bekreftelse: den valgte
fanen, fargen (turkis lokalt, lilla nasjonalt, også på sendeknappen med
papirflyet), samtalens ikon i skrivefeltet, sendeknappens navn («Send til …»),
teksten i det tomme feltet («Skriv til
OUS Klinisk farmakologi …» / «Skriv til hele Nanomol …») og linjen under
(«Synlig for … i sju dager.»). Utkastene er strengt adskilt per samtale
(`useUtkast`).

**Meldingene** står kronologisk med de nyeste nederst, venstrestilt og uten
bobler, også egne. Små bilder eller initialer, diskrete klokkeslett og
datoskiller, og meldinger rett etter hverandre fra samme avsender grupperes.
Lokalt brukes korte navn (`kortnavn`); nasjonalt hele navnet og fagmiljøet.

**Handlingene** har ingen fast knapperad. Menyen, reaksjonene, henvisningen
og svarlinjen er de samme komponentene som i chatten (`src/components/meldinger/`,
se [gruppechat.md](gruppechat.md), «Reaksjoner og svar»). Med mus og tastatur kommer de fram
ved raden pekeren eller fokuset står på; på berøringsskjerm ved et trykk på
meldingen, som to rader med trykkflater på minst 44 px. Piltastene går mellom
meldingene, og Escape går til skrivefeltet. Hvem som har reagert, står i
hjelpeteksten på reaksjonen, og under meldingen når den er valgt.

**Svar** står i den vanlige strømmen med en liten henvisning («↪ Kari · …»).
Et trykk på henvisningen går til originalen og uthever den kort. Mens det
skrives, står det hva det svares på, over feltet, med et kryss som avbryter.

**Uleste og rulling.** Samtalen åpner ved de nyeste. «↑ N uleste» svever
øverst og går til den eldste uleste, og «Nye meldinger» står som et skille der
de uleste begynte. Står brukeren nederst, følger lista nye meldinger; har hen
rullet opp, står lista i ro og «↓ N nye meldinger» går til dem. Plassen står
når eldre meldinger hentes, og når lista har vært skjult (som mens
forsidepanelene er foldet under et drag): den settes da tilbake til der den
sist sto synlig. Rullingen er felles med chatten (`useMeldingslogg` i
`src/components/meldinger/`); skillet, tallene på uleste og lesingen
(`useLesevakt`) er nanomeldingenes egne.

**Skrivingen.** Enter sender på PC; sendeknappen står alltid ved feltet.
Telleren kommer når grensen nærmer seg. Formateringen har ingen fast
verktøylinje: valgene kommer når tekst er markert, over markeringen med mus og
som en egen linje over feltet på smal skjerm og berøring (der nettleserens
egen meny står over markeringen). Ctrl + B, I og K virker som ellers. Utkastet
overlever navigering, fanebytte, det store vinduet og en oppdatering av appen
(`useBevart`), men lagres ikke på enheten. Feiler sendingen, står meldingen
igjen med grunnen og «Prøv igjen», «Endre» og «Forkast».

Escape i skrivefeltet avbryter først svaret eller endringen. Er det ingenting
å avbryte, lukker tasten det store vinduet, som ellers i appen
([navigasjon.md](navigasjon.md)); redigeringsfeltet tar selv tasten fra
nettleseren, så feltet gir den videre (`lukkVinduetRundt`).

## Filene og testene

- `src/nanomeldinger/`: `modell.ts` (formene og grensene), `tekst.ts`,
  `kall.ts` og `api.ts` (kallene), `tilstand.ts`, `kontroller.ts`,
  `useNanomeldinger.ts` og `minne.ts` (utkast og valgt fane)
- `src/components/nanomeldinger/`: panelet, samtalen, raden, skrivefeltet og
  `nanovisning.ts` (det visningen regner ut)
- `src/__tests__/nanomeldinger.test.ts`: databasen (tilgang, lokalt mot
  nasjonalt, levetid, redigering, moderering, reaksjoner, svar, lesing, takt,
  fødselsnumre)
- `src/__tests__/nanomeldinger.klient.test.ts`: teksten, flettingen og
  visningsreglene uten database
- `src/__tests__/nanomeldinger.kontroller.test.ts`: kontrolleren med falske
  kall, når svar kommer i en annen rekkefølge enn de ble bedt om, og når
  panelet lukkes mens noe er underveis
- `src/__tests__/sendeko.test.ts`: den felles sendekøen og runden alene
- `src/__tests__/meldingslogg.test.tsx`: den felles rullingen alene (bunnen,
  eldre meldinger, hoppet, plassen når lista har vært skjult)
- `src/__tests__/qa/nanomeldingernettleser.ts`: hele flaten i nettleseren mot
  det lokale testmiljøet, på PC og mobil, med syntetiske samtaler
  ([qa-testmiljo.md](qa-testmiljo.md))
- Katalogene: tilgangen (`funksjonskontroller.ts`, `ressurskatalog.ts`),
  lagringstiden (`lagringstidjobben.test.ts`) og sikkerhetskopiene
