# Personalkalenderen: valgt design og arbeidsflyt

Vedtatt av Peder 27.11.2026 etter utprøving av de tre forslagene i
[peohol/vaktplan#18](https://github.com/peohol/vaktplan/pull/18) og
drøfting med ChatGPT. Dette er den detaljerte produktspesifikasjonen for B1,
B17–B19 i [personal.md](personal.md). Den erstatter motstridende detaljer i
prototypens v0.11 og de tre designforslagene. Øvrige regler, personvern,
rollegrenser, fasiter og akseptkrav står. Akseptmatrisen er
[personal-akseptmatrise.md](personal-akseptmatrise.md).

Gjentakelsesdialogene, aktivitetsflatene, aktivitetseditoren og den bredere
tidslinjen (tidligere årsvisningen) står i [personal-aktiviteter.md](personal-aktiviteter.md) §2–4
og §10; de bevarer arbeidsflytene og designvedtakene her.

## 1. Retning

Én samlet retning (B1): forsiden fra B, resten fra A, med endringene
nedenfor. Den samlede klikkbare prototypen i vaktplan#18 ble prøvd og
akseptert i P1, og spesifikasjonen gjelder nå for appen. Nye designvedtak
føres inn her.

## 2. Felles regler og utseende

- **Svært kort, enkel tekst** (Peder 27.11.2026): ingen innledning når
  valget sier seg selv; knappen sier hva som skjer; under et valg står bare
  én konsekvens, eller hvorfor valget ikke går.
- **En feil sier hva som skjedde, og hva brukeren gjør** (#1110): uten
  kontakt med tjeneren «Fikk ikke kontakt med tjeneren. Sjekk
  nettforbindelsen og prøv igjen.» (ved en lagring «Fikk ikke lagret
  endringen. …»), og når innloggingen er utløpt «Du er logget ut. Logg inn
  igjen og prøv på nytt.». Databasens egen melding vises bare når den er
  skrevet for brukeren (den har en feilkode fra Personals funksjoner); ellers
  står den felles meldingen for en uventet feil. Tekniske feiltekster
  («Failed to fetch», «JWT expired») vises aldri. Reglene står ett sted,
  `src/personal/kallfeil.ts`.
- **Samme mekanismer i dag, uke, måned og tidslinjen** (Peder 27.11.2026): slipp,
  valgbobler, statusbobler, forklaringer, datoetiketter og slippmål er
  felles, så samme handling oppfører seg likt i alle visninger.
- Slå sammen statusene Fri og Ferie til **Ferie**, med solikon. Ferie betyr
  faktisk ferie, også ulønnet ferie, og gir automatisk vaktfritak.
  Ordinære arbeidsfrie dager ved deltid registreres som Borte uten fritak;
  Avspasering og Ønske om fri beholdes. Ikke gi gammel Fri automatisk
  tilbakevirkende fritak: historiske registreringer og regelversjoner bevarer
  betydningen sin; nye syntetiske startdata bruker den nye katalogen. Ingen
  reell import/migrering er godkjent.
- Bruk Til stede, ikke På kontoret. Pilotens visningsgrupper er Til stede,
  Jobber et annet sted og Fraværende. Gruppetilhørighet, fysisk
  tilstedeværelse, fritak, fremhevede oppgaver og
  bemanningsbehov er konfigurasjon per fagmiljø (ledig for ny vakt er
  fortsatt bare den uten status, personal.md §7.2); ikke utled beregninger fra
  tekstetiketter eller visningsfilter. Forskning/undervisning kan ha annen
  gruppetilhørighet andre steder. Ingen status = planlagt til stede på
  arbeidsdager, ikke faktisk oppmøte.
- Ingen animasjon av statusikoner ved hovering. Bruk appens felles ikoner,
  fargetokens, knapper og rullefelt (jf. #608, ikke egen konkurrerende
  fellesløsning). Dato-navigasjon bruker samme stil for begge piler overalt.
- **To måter å lagre på blandes ikke i samme dialog uten at det vises
  (#1111):** det som lagres med «Lagre», og det som lagres med en gang, står
  hver for seg, det siste under overskriften «Lagres med en gang» og med en
  kvittering («Lagret …») etter hver endring. Utgangen heter «Avbryt» bare
  når noe kan avbrytes, ellers «Lukk». Felt som lagres med en gang, er ikke
  forhåndsutfylt med en verdi som kan lagres ved et uhell (dato og prosent
  står tomme til de er fylt ut). Gjelder medarbeidervinduet og utpekingen av
  vaktplan- og ferieansvarlige under Medarbeidere.
- Trykkflater på berøringsskjerm er minst 44 px høye (`--hoyde-trykk`), også
  radene i «Min plan», månedsknappene i tidslinjen og valgene i statusboblen
  (#1111).
- Vis ikke toast for ordinære vellykkede statusendringer; kalenderens
  umiddelbare endring og Angre/Gjør om er tilstrekkelig. Behold tydelig
  tilbakemelding ved feil, konflikt, udekket vakt eller viktig konsekvens
  og ved publisering/tilbaketrekking; ikke kø opp mange like meldinger.
- Snakkeboblens pil ligger utenfor selve boblen både over og under
  ankeret. Ingen scrollbar forårsaket av pilspissen; begrens og rull bare
  det indre innholdet når nødvendig. Tilgjengelig på tastatur og berøring.
- Statusboblen dekker aldri cellen den hører til. Den velger side (over
  eller under) når den åpnes, og pilen bytter ikke side og peker
  fortsatt på cellen når innholdet vokser; får ikke alt plass, ruller
  innholdet. Et nytt trinn i boblen velger side på nytt, etter plassen det
  selv trenger: hele statusmenyen etter «Hva vil du redigere?» eller etter
  valget av medarbeider arver ikke siden fra det lavere trinnet før
  (Peder 18.12.2026, #1039; `useBobletrinn`). Klokkeslettet («Hele dagen», ellers Fra og Til) står alltid
  når statusen finnes, rett under verktøylinjen og over statusgruppene, så
  det ikke overses (Peder 9.12.2026, #839). «Merknad» åpner bare
  merknadsfeltet, over klokkeslettet og synlig i visningsområdet, og
  merknadsfeltet får fokus (Peder 27.11.2026). Når innholdet ruller,
  står toppen med navn, profilbilde og dato fast øverst i boblen. Pilen
  tegnes bare som sin ytre halvdel, så innhold som ruller under den ikke
  danner en rute (Peder 27.11.2026). I uke og år står en liten pilknapp
  (fylt aksentsirkel med hvit pil) rett til høyre for datoen i hodet og
  åpner dagen i dagsvisningen, med snakkeboblen «Gå til dagsvisning på
  denne dagen» ved hover; det finnes ingen «Åpne dagen» nederst (Peder
  9.12.2026, #839). Har statusen vaktvalg (Møte, #878, personal.md §6.3),
  står «Kan du ha vakt denne dagen?» med en trinnbryter (Ja, Bare vakt 2,
  Nei) rett under klokkeslettet. Statusen står én gang blant valgene, og et
  nytt svar lagres som et statusbytte som kan angres. Lesevisningen viser
  svaret med merknaden («Kan ha vakt: Bare vakt 2»).
- På bred flate (fra 64em) er statusboblen bred nok til tre kolonner med
  statuser, så den sjelden trenger å rulle og dekker færre rader (#1111). For
  en planlegger sier hodet i boblen hvilket lag en vakt hører til, fra i dag
  og fremover: «Kladd, ikke publisert» (stiplet merke), «Gjeldende vakt:
  vaktendringer legges i kladden, bytte til en annen status gjelder med en
  gang» eller «Publisert vakt: endringer gjelder med en gang». Kladden tar
  bare imot vakter: en annen vakt, en ny merknad på vakten og sletting av
  vakten venter på publisering, mens Borte, Ferie og andre statuser i stedet
  for vakten gjelder med en gang, og det sier merket. Merket er opplysning,
  ikke en bekreftelse, og følger samme regel som lagringen
  (`vaktGaarIKladden` og `fordelEndring` i `_delt/personal/kladd.ts`).
  Kolleger og andre statuser enn vakter har ikke merket.
- **Flere statuser samme dag i statusboblen (#1028, personal.md §6.5):** har
  dagen flere statuser, eller kan noe legges til ved siden av den som står,
  står dagens statuser som brikker rett under hodet (ikon, navn og
  klokkeslett), med en stiplet «+ Legg til status» til slutt. Boblen gjelder
  den valgte brikken: verktøylinjen, merknaden, klokkeslettet og vaktvalget
  er dens, og Slett fjerner bare den. Et trykk på en status i cellen (i
  dagsvisningen hver for seg, ellers ikonet) åpner boblen for nettopp den;
  et trykk ellers i cellen åpner hovedstatusen. «+ Legg til status» viser bare
  statusene som kan stå sammen med alle dagens, og den nye blir valgt når den
  er lagt inn, også etter at databasen har bekreftet lagringen
  (`nyRegistrering`, `valgtRegistrering`, #1107). En status med vaktvalg ved siden av en vakt får det snevreste
  svaret som godtar vakten («Bare vakt 2» ved Vakt 2, ellers «Ja»), også i
  flervalget og ved flytting; et svar som velges uttrykkelig og ikke godtar
  vakten, avvises med årsaken, og en vakt legges heller ikke ved siden av et
  svar som ikke godtar den (en ny merknad eller tid prøves ikke på nytt). Et bytte til en status som ikke kan stå sammen
  med de andre, lagres aldri med en gang: boblen sier hva som også fjernes
  (status, klokkeslett og merknad) med «Avbryt» og «Bytt …», og ingenting
  fjernes før det er bekreftet, også før omfanget velges i en gjentakelse og
  i overtakelsen av en vakt («mister Hjemmekontor og Møte»). En medarbeider kan legge til, endre og fjerne egne
  statuser ved siden av en egen vakt, men ikke røre vakten (den dras og
  slettes ikke), og et svar på vaktvalget må godta den; i flervalget og et
  område hoppes en dag med egen vakt over med årsaken. Dobbeltklikk sletter statusen som ble trykket. Uten
  kombinasjoner i oppsettet står ingen brikker, og boblen er som før.
- **Flytting og flervalg med flere statuser (#1028):** en status som flyttes
  til en celle der den kan stå sammen med alt, legges ved siden av; ellers
  tilbys «Flytt og erstatt» for statusene som står i veien (alle nevnes), og
  «Bytt statusene» bare når én står i veien og den kan stå i kilden. I
  flervalget fjerner «Fjern» alle statusene i en valgt celle, og en status
  legges ved siden av dem den kan stå sammen med og erstatter de andre, som
  forhåndsvisningen nevner. En celle som alt har statusen, hoppes over, også
  når den har et annet svar på vaktvalget (svarene er samme status,
  [personal.md](personal.md) §6.5; `hasStatusAt`, #1107).
- Hvem som la inn statusen, vises ikke som standard (Peder 14.12.2026,
  #955). En diskret infoknapp (i i en sirkel, som `Infoikon`) står øverst
  til høyre i hodet til statusboblen for lokale administratorer,
  vaktplanansvarlige og medarbeideren selv, når cellen har en status. Ved
  hover, tastaturfokus eller trykk viser tipsboblen «Lagt inn» og eventuelt
  «Sist endret», hver med hvem eller hva («Av deg», «Av Kari Hansen selv»,
  «Av Ola Berg (vaktplanansvarlig)», «Automatisk av vaktfordelingen,
  publisert av …», «Automatisk fra en aktivitet», «Automatisk fra en
  gjentakende status som … la inn», «Automatisk av systemet») og tidspunktet
  i fagmiljøets tidssone. «Lagt inn» er siste gang cellen fikk den statusen
  den har nå; en ny status (også et nytt svar på vaktvalget) er en ny
  status, mens merknad, klokkeslett og lås er endringer. Opplysningene
  hentes første gang knappen brukes, og på nytt når databasen har bekreftet
  en ny endring («Endringen lagres …» mens den lagres). En celle i kladden har
  ingen knapp: den har ingen historie før den publiseres
  (docs/personal-database.md, «Opphavet til en status»).
- Endringshistorikk og gjenoppretting (Peder 14.12.2026, #957; reglene i
  personal.md §8.7). For lokale administratorer og vaktplanansvarlige står
  en like diskret knapp med en klokke med pil («Vis historikk») til venstre
  for infoknappen i hodet til statusboblen, også for en tom celle, ikke for
  en celle i kladden. Ingenting annet i kalenderen viser historikken, og
  ingenting hentes før knappen brukes. Boblen lukkes, og vinduet
  «Historikk» åpner (et ark på mobil): navnet og datoen øverst, så
  tilstandene nyest først. Den øverste er merket «Slik det står nå». Hver
  rad har statusikonet, statusen med datoen eller perioden, klokkeslettet
  og merknaden, og under den, dempet, hva som skjedde, av hvem og når
  («Endret av Ola Berg (vaktplanansvarlig), 14. des. kl. 09.12–09.15»).
  Endringer den samme personen gjorde rett etter hverandre, er én rad, og
  mellomleddene ligger lukket under «Vis de 3 endringene». Endringer
  som ble gjort om med en gang, vises først med «Vis også endringer som ble
  gjort om med en gang». Publiseringer, tilbaketrekkinger, gjenopprettinger
  og vakter som går mellom medarbeidere, har eget merke. «Gjenopprett» står
  til høyre i raden, bare der det ville endret noe. Den eldste tilstanden
  som er oppbevart, sier kort hva som ikke er kjent så langt tilbake.
- Forhåndsvisningen av en gjenoppretting er en kort bekreftelse, ikke et
  skjema: overskriften er spørsmålet («Gjenopprett tidligere status?»,
  «Gjenopprett ferie 4.–17. jan.?», «Gjenopprett til ingen
  registrering?»), så navnet og datoen, «fra → til» med
  merknad og klokkeslett, og én linje om hva endringen gjelder («Endringen
  gjelder bare denne dagen.»). «Hva vil du gjenopprette?» vises bare når
  flere omfang gir mening, med de konkrete datoene i valgene. Har perioden
  fått nyere registreringer, står de samlet («3 dager har nyere
  registreringer eller endringer som ikke er en del av det du
  gjenoppretter») med «Behold nyere registreringer som unntak i perioden»
  forhåndsvalgt og «Erstatt nyere registreringer» under. Linjene sier hva
  som er nyere: statusen dagen har fått, «Fjernet senere» eller «Klokkeslett
  eller merknad endret senere». Står ingenting igjen å gjenopprette når de
  beholdes, sier forhåndsvisningen det («Når de nyere registreringene
  beholdes, er det ingenting å gjenopprette. …»), og «Gjenopprett» er ikke
  tilgjengelig før «Erstatt nyere registreringer» er valgt. Følger for
  vaktdekningen, kladden og andre perioder står som korte linjer, som i
  konsekvensdialogen for perioder. Knappene er «Avbryt» og «Gjenopprett»;
  en vakt som står hos en annen, får det vanlige steget «Bekreft
  overtakelse». Er kalenderen endret imens, står «Kalenderen er endret
  mens du så på dette. Se over forhåndsvisningen på nytt.» over den nye
  forhåndsvisningen, og ingenting er lagret. Etter lagringen
  lukkes vinduene, og det vanlige varselet med Angre vises.
- «Endringshistorikk» under «Filtre og valg» (samme knapperad som
  gjentakelsene) åpner et bredt vindu: filtrene øverst («Utført (når
  endringen ble gjort)», «Gjelder datoene (i kalenderen)», «Medarbeider»,
  «Utført av», «Hva», «Endring» og «Nullstill filtrene»), så antallet og
  radene nyest først: navnet, merket (Opprettet, Endret, Slettet,
  Gjenopprettet), «fra → til» med «Gjelder» og datoene, og dempet «Utført»
  med tidspunktet og hvem. «Vis historikk» i raden åpner historikken for
  registreringen, og tilbake fører til oversikten som den sto. «Vis eldre
  endringer» henter videre bakover. En endring av en felles aktivitet er en
  rad av samme slag i den samme lista: kategoriikonet og tittelen i stedet
  for navnet, merket «Aktivitet» foran merket for endringen, korte linjer om
  hva som ble endret (som i historikken for aktiviteten), «Gjelder» med
  datoene («fra 12. jan.» for en serie uten slutt), og «Vis historikk», som
  åpner historikken for aktiviteten over oversikten.
- Historikken for en felles aktivitet (#957, personal-aktiviteter.md §15) er
  det samme vinduet med de samme radene: aktiviteten slik den sto (tittelen
  med kategoriikonet, når, klokkeslettet og hvem den gjaldt), dempet hvem og
  når, og under det korte linjer om hva hendelsen endret («Klokkeslett:
  09:00–10:00 → 10:00–11:00.»). Den åpnes med «Historikk» på aktiviteten i
  «Administrer», og med den samme klokkeknappen («Vis historikk») i hodet på
  aktivitetsvinduet for den som kan endre aktiviteten; en ny aktivitet og en
  som bare kan leses, har ingen knapp. Forhåndsvisningen er den samme korte
  bekreftelsen («Gjenopprett aktiviteten?», «Gjenopprett forekomsten?»,
  «Gjenopprett den slettede aktiviteten?») med «Slik den var», «Hva vil du
  gjenopprette?» bare når flere omfang gir mening, «Dette endres» og
  konsekvensene for statusen aktiviteten gir. Nederst i «Administrer» står
  «Vis slettede aktiviteter» som en dempet knapp; lista er lukket til den
  åpnes, og hver slettet aktivitet har «Gjenopprett» og «Historikk».
- Korte forklaringer på knapper og ikoner (f.eks. «Legg til status») vises
  som en liten snakkeboble over elementet, med en gang ved hover eller
  tastaturfokus, aldri som nettleserens forsinkede title-tekst. Ingen
  forklaring mens noe dras, og ingen der den bare ville gjentatt navnet,
  heller ikke på tomme Til stede-celler (Peder 27.11.2026).
- **Statusene i kalenderen** (Peder 18.12.2026, #1051): en status med
  merknad står med merknaden som tittel i stedet for statusnavnet; ikonet
  viser statuskategorien, og alt regnes fortsatt etter den
  (`statustittel`). Klokkeslettet står inni merket med klokkeikonet, og
  verken merknads- eller aktivitetsikon står ved merket (aktivitetens navn
  er merknaden, #891). Forklaringen ved pekeren over en status viser bare
  det som ikke synes fra før (`skjultForklaring`): merknaden når tittelen
  ikke synes helt, klokkeslettet når det er skjult, statusnavnet bare når
  ikonet ikke synes («+N»), lås når låsikonet ikke synes og en konflikt i
  kladden. Navn, dato og statuskategori gjentas aldri. Har den ikke noe nytt,
  vises den ikke. Om en tittel synes, avgjøres av hva som faktisk står: en
  pille med merknaden som tittel som er for kort til at tittelen får plass
  (særlig i tidslinjen), har merknaden i forklaringen på alle dagene
  (`data-tittel-vist` fra målingen av pillene, `data-hint-vist`).
  Skjermlesere får fortsatt alt i cellens navn. Prøvd i nettleseren med QA
  SP1–SP6 (`src/__tests__/qa/personalstatuspiller.ts`).
- **Korte navn** (Peder 8.12.2026, #791): medarbeiderne kjenner hverandre,
  så forsiden («Dagen i dag»), dag, uke, måned og år viser bare fornavnet.
  Har to medarbeidere samme fornavn, kommer forbokstaven i etternavnet til
  («Kari P.»); begynner også etternavnene på samme bokstav, står hele navnet.
  Regelen (`kortnavn` i `visning.ts`) regnes blant alle medarbeiderne i
  visningens periode, på forsiden blant alle i planen. Skjermlesere får alltid
  hele navnet; i uke og tidslinjen står det også i forklaringen ved navnet når det
  synlige er kortere (i tidslinjen alltid).
- **Sammenhengende statuser** (Peder 9.12.2026, #843,
  [personal-aktiviteter.md](personal-aktiviteter.md) §14): fravær over
  flere dager er én periode, og visningene viser hvor lenge en status varer,
  regnet ett sted (`forlop.ts`). Dagen sier «Borte t.o.m. 14. des.» og
  «Borte inntil videre», forsiden relativt («t.o.m. i morgen», «t.o.m.
  tirsdag neste uke»), men ingen slutt på periodens siste dag (#1021). I uke og år er dager etter hverandre i samme periode
  eller gjentakelse én jevn pille over cellene, uten skillelinjer imellom
  (#849), med ikon, navn og pil, og «T.o.m. …» rett til høyre for
  pilspissen der slutten ikke synes og det er plass; aldri oppå navnet eller
  pilen. Pilen fyller bare den synlige delen. Hver dag kan fortsatt åpnes
  for seg. «Ønske om fri» er stiplet overalt.
- **Perioder for alle statuser** (Peder 10.12.2026, #860 del D, #864;
  modellen i [personal-aktiviteter.md](personal-aktiviteter.md) §14). Utformet
  med `/frontend-design` innenfor appens egne deler og tokens:
  - *Statusboblen:* bryteren «Denne dagen | Periode» står én gang, over
    statusvalgene, for alle statuser (ingen kategoriavhengige
    periodekontroller). «Denne dagen» er som før: et valg lagrer dagen med en
    gang. «Periode» viser periodemenyen: Fra og Til og med side om side,
    «Ubestemt tid» og «Gjenta perioden» bare der statusen tillater det,
    «Hele dagen»/klokkeslett og «Merknad» for hele perioden, statusvalgene
    (som da velger) og en fot som står fast nederst med det som lagres
    («Ferie 14.–18. des., 5 dager»; går perioden over fridager, står
    arbeidsdagene i parentes, «5 dager (2 arbeidsdager)», `periodelengde`,
    #1110) og «Lagre periode». Statusen dagen har,
    er valgt fra start. En dag i en periode åpner først med spørsmålet «Hva
    vil du redigere?» under hodet (#945): perioden i dempet tekst og to
    knapper under hverandre, «Hele perioden» og «Bare denne dagen». Forslaget
    er den fylte knappen med fokus: «Hele perioden» i en periode som er en
    serie (fravær, Opplæring o.l.), «Bare denne dagen» i vakter registrert
    dag for dag, der enkeltdager oftest endres. Svaret står så i bryteren. På en dag i en periode står perioden øverst i
    pillens farge, så den leses som pillen i kalenderen: statusen, datoene og
    antall dager, gjentakelsen, det daterte sammendraget av merknader og
    klokkeslett (datoene først, «14.–16., 18. des.: Prosjektarbeid ·
    17. des.: Undervisning») og de stille handlingene for hele perioden
    («Fjern perioden», «Fjern bare denne perioden», «Avslutt … f.o.m. denne
    dagen»). «Fjern perioden» har søppelkasseikonet og er en stille knapp, så
    den er lett å finne uten å konkurrere med «Lagre periode»; i en periode
    som har begynt heter den «Fjern resten av perioden», og «Avslutt …» står
    bare når den åpnede dagen ikke er periodens første (#900). Under står Fra
    og Til som kan endres, og under dem, bak en tynn linje, «Status for hele
    perioden» med de samme statusvalgene som i «Denne dagen» og periodens
    status valgt. En annen status lagres først med «Lagre periode», og foten
    sier hva som lagres («Borte 2.–5. des., 4 dager i stedet for Ferie»); et
    nytt klikk på periodens status går tilbake. Dagens eget klokkeslett og
    merknad, og «Til stede» eller en annen status bare denne dagen, står i
    «Denne dagen». I «Periode» gjelder verktøylinjen hele perioden (#923):
    «Flytt» flytter perioden (periodens første dag havner på målet, #926, og hele den
    nye plasseringen markeres med en tynnere ramme enn målet), «Slett» fjerner
    den, og «Merknad» åpner «Merknad for hele perioden» over datoene; Lås og
    vaktfritak står bare i «Denne dagen».
  - *Flervalget* (#900): antallet teller statusene, ikke dagene, med dagene
    dempet bak når de er flere («1 valgt (5 dager)»). Når en periode er med,
    viser «Fjern status» og «Sett status» en egen forhåndsvisning: én rad per
    status med statusikonet i en liten flate i statusens farge, navnet,
    datoene og antallet dager. En delvis valgt periode har ikonet i en stiplet
    ramme uten fyll, linjen «2 av 5 dager valgt» og bryteren «Valgte dager |
    Hele perioden» under (valgte dager er standard); en blokk i en periode som
    gjentas sier «Gjentas: bare denne perioden». Udekkede vakter, dager som
    har vært og det som hoppes over står under listen som i den vanlige
    forhåndsvisningen.
  - *Én inngang:* boblen, dra, håndtakene og markeringen i tidslinjen bruker den
    samme planen og det samme vinduet (`apnePeriodeendring`). Uten konflikt
    lagres det med en gang, uten dialog; mens datoene hentes, ventes det
    stille. Markering av tomme dager åpner
    periodemenyen ved slippet med datoene utfylt.
  - *Konsekvensdialogen:* tittelen sier hva som er galt («Noen datoer har
    andre statuser», «Ulike klokkeslett samme dag», «Kan ikke lagres»),
    deretter endringen (status, datoer, hvem, antall dager) og det som står
    der, én linje per status med datoene og «del av perioden …», med en
    oransje strek (`--signal`) og statusikonet som tegn. Valgene er de store
    valgknappene som i «Hva vil du gjøre?»: tittelen er handlingen, linjen
    under den ene konsekvensen («Erstatt eksisterende statuser», «Behold
    eksisterende statuser som unntak»; «Behold eksisterende klokkeslett»,
    «Bruk det nye klokkeslettet»). Avbryt står i foten, «Tilbake» i hodet
    etter et første valg. Et valg regner planen på nytt før neste trinn.
  - *En dag med egen publisert vakt* (#1159): en kollega som legger en
    periode over en dag der hen har en publisert vakt eller fordelt oppgave,
    får først trinnet «Én dag er opptatt» («Noen dager er opptatt» for
    flere). Hver dag står navngitt med vakten («Tirsdag 1. desember: Vakt
    1»), med «Bytte av vakt går via vaktplanansvarlig.» over, og ett valg:
    «Lagre uten denne dagen» («… disse dagene»). Perioden lagres for de
    andre dagene, og vakten står som før; samme mønster som «Lagre uten
    disse datoene» for gjentakelser. Vaktplanansvarlige får vakten som en
    annen status de kan erstatte eller beholde, som før.
  - *Overtakelse* (bare når en kollega mister en vakt): «Bekreft
    overtakelse» viser et lite utsnitt av kalenderen, en rad per berørt
    medarbeider (den som overtar øverst), en kolonne per dato og
    nettoendringen til høyre (+4, −2). Hver brikke har sin form, så fargen
    aldri står alene: fylt (har), oransje kant og pil opp (overtar), stiplet
    med pluss (udekket plass som fylles), skravert med minus (mister). Over
    14 datoer blir rutenettet en liste per medarbeider. Nye udekkede plasser
    står under med udekket-ikonet. Valgene er «Bekreft overtakelse av N
    Vakt 1» (antallet og oppgaven, den eneste med oransje kant, med hvem som
    mister hva under) og «Behold andres vakter som unntak» (med dagene den
    som overtar faktisk får). Fokuset står på tittelen for hvert trinn, som
    leses opp, og aldri på «Bekreft …», så ett Enter tar ingen vakter.
  - Er kalenderen endret når valget lagres, vises den nye planen med «Kalenderen
    er endret mens du så på dette» og valgene tas på nytt.
  - *Gestene i tidslinjen* (#860 del C, #863, A-PER-08; `kalender/periodegester/`),
    bare med mus eller penn i medarbeiderradene, også over årsskiftet (#894). Det eneste som fanger
    blikket, er målebåndet: en svart markørlinje ved den nye starten (eller
    kanten som dras) og en datolapp i blekk med datoene og antall dager, og
    under dem det som skjer («Fra før: Undervisning 18. des.», «Slås sammen
    til 14.–18. des.», «Overtar 2 vakter»). Resten er stille: pillen som dras,
    løftes litt og er gjennomsiktig i statusens farge, den opprinnelige
    plassen står stiplet, og markeringen av tomme dager er en stiplet pille i
    aksentfargen. Det som slås sammen, får en ring i aksentfargen; en annen
    egen status en oransje ring med «!», og pillen har et vindu der, så
    statusen som står der fra før, kan leses; en kollegas vakt som tas,
    stiplet oransje med «⇄». Håndtakene er tynne streker ved de faktiske
    ytterkantene; en periode på ubestemt tid har bare starthåndtaket og dras
    ikke som helhet. Musepekeren viser nøyaktig det et drag fra punktet gjør
    (#892): hånd der perioden flyttes, ⟷ i håndtakssonene, cellemarkøren der
    tomme dager markeres, og vanlig pekerhånd der et drag ikke gjør noe (også
    i «Velg flere», med Shift/Ctrl holdt nede og mens en dialog står); den
    samme avgjørelsen gir pekeren og gesten. Esc avbryter, og
    forhåndsvisningen står til slippet er lagret eller avbrutt.
  - I dag, uke, tidslinjen og på forsiden gjelder slutten («t.o.m. …») og pillene
    alle statuser, også vakter som er registrert dag for dag.
- Alle flater fungerer på PC og mobil, i lyst og mørkt tema, med tastatur
  og berøring; ingen dekorative statusanimasjoner; presisjonsmarkøren ved flytting beholdes.

## 3. Forsiden (B)

- Ren leseflate for alle roller. Vis dato med like forrige/neste-knapper
  på hver side, f.eks. «← Lørdag 28. november →». Begge piler bruker
  stilen til B sin forrige-knapp; ingen separat overskrift «Dagen i dag».
  «Gå til kalenderen» er en ordinær knapp med samme stil som «Åpne fortolkning»
  i appen, og er adskilt fra datopilene.
- Vakt 1, Vakt 2 og Referent i kompakte, tydelige kort øverst. Hvilke
  oppgaver som fremheves er konfigurerbart; Referent fordeles automatisk i
  OUS Klinisk farmakologi fra 17.12.2026 (personal.md §6.4).
  Tomme plasser følger kalenderens regel (§4, P7c): «Udekket» bare for
  vaktplanansvarlig og lokal administrator, fra i dag til og med siste
  publiserte dag; ellers ingen tom plass, heller ikke «Ikke publisert».
  Ingen kladd eller foreslått vakt, heller ikke for VPA/admin. Medarbeidere
  vises én gang; ikke gjenta de fremhevede.
- Alle navn i medarbeiderkort har profilbilde (initialer som reserve).
  Bruk kun eksisterende tillatt profilbilde fra appen for aktive medlemmer
  innenfor samme fagmiljø, ikke kopier eller lagre en ekstra bildedatabase.
  I demo/testmiljø brukes bare oppdiktede avatarer/initialer. Se §3.4 før
  reell bruk.
- **Til stede:** grupper etter stilling; alfabetisk navn innen hver
  stillingsgruppe. Til stede uten fremhevet oppgave inkluderer f.eks.
  Opplæring. Vis relevante statuser når de finnes.
- **Jobber et annet sted:** Hjemmekontor, Forskning, Undervisning i piloten.
  **Fraværende:** Borte, Ferie, Avspasering, Ønske om fri. Begge gruppene
  viser alfabetisk sorterte personer med status på egen linje under navnet,
  ikke egne overskrifter per status.
- Hver status står med ikonet, tittelen (merknaden, ellers statusnavnet) og
  på en egen linje under den klokkeslettet med klokkeikonet, i statusens
  farge, så det ses at de hører sammen og ingenting stikker ut av kortet
  (`Statustekst`, Peder 18.12.2026), hovedstatusen først (#1028, #1051). En
  fremhevet oppgave har statusen som overskrift, så under navnet står bare
  merknaden og klokkeslettet når de finnes, og de andre statusene. Alt synes,
  så det er ingen forklaringsbobler.
- Ingen redigering, klikkhandling eller generell hover-effekt på
  medarbeiderkort, uansett rolle.
  «Gå til kalenderen» åpner valgt dato i dagsvisningen.
- **Ukens aktiviteter** (#1007, docs/personal.md §8.8): en kompakt agenda
  over uka, dag for dag, som tåler halv bredde på PC og smal mobil. Tittel
  med ikon, så «Uke 51 · 14.–20. des.» mellom like piler (som i Dagen i dag)
  og «Denne uken» når en annen uke vises. En smal kolonne til venstre har
  ukedag og dato én gang per dag (lenke til dagen i kalenderen); i dag har
  aksentfargen, en aksentstrek og «I dag» i stedet for ukedagen. Tiden står
  til høyre på linje med overskriften når det er plass, ellers under. Rolige
  skillelinjer mellom dagene; ingen sjukolonnekalender, store kort,
  fargefelt, merker eller gjentatte overskrifter. Farge bare i ikonene og i
  dag. Tomme dager står ikke, unntatt i dag («Ingenting registrert.»), og en
  tom uke er én rolig linje. Ingen intern rulling. Nederst «Neste vakt · …»
  som en diskret knapp, og den ordinære knappen «Min plan».
- **Posten:** en status har sitt eget ikon; merknaden er overskriften når
  den finnes, ellers statusens navn, og merknaden gjentas ikke under. Vakter
  og fremhevede oppgaver (som Referent) har alltid statusens navn som
  overskrift og merknaden dempet under. En periode står én gang med «Til og
  med …» under. En aktivitet har kategoriens ikon og tittelen. Et trykk på en
  status viser detaljene på stedet (status, merknad, periode, klokkeslett og
  «Vis dagen i kalenderen»); et trykk på en aktivitet åpner aktivitetsvinduet.
- **Fanen «Min plan»** har det samme visuelle språket, gruppert på uke
  («Uke 51 · 14.–20. des.» i displayskriften) og dag, uten grense per dag,
  med avkryssingen «Bare vakter» øverst. Den har ingen tall eller tabeller
  for kolleger. Varslene
  nederst heter «Varsler på denne enheten» (bjelleikon, én overskrift) og har
  bare to brytere uten forklaringstekst: «Varsle meg om endringer i planen
  min» øverst og «Send meg påminnelser om vakter og oppgaver». Under
  påminnelsene står oppgavetypene med statusikonet, og én påminnelse er én
  rad: smal nedtrekksmeny for når, klokkeslettet uten «kl.», og «Fjern»
  (Peder 2.12.2026, #687). Et info-ikon ved overskriften sier at valgene
  gjelder kontoen (et avslag gjelder alle enheter). Varselinnstillingene
  under bjella beholder sin utforming.

## 4. Kalenderen (A)

### Felles

- Fanene Kalender, Min plan, Vaktfordeling, Medarbeidere og Regler er
  faneark på en felles grunnlinje, hver med sitt ikon (Regler: et oppsett
  med to skyveknapper). Fanen man er inne på har
  turkis bakgrunn, tekst i vanlig skriftfarge (svart i lyst tema, lys i
  mørkt; Peder 1.12.2026, #668) og tykk turkis underkant, i samme turkis
  som dagens ramme; de andre er dempet til pekeren kommer. Ikonene har hver
  sin farge, også på fanene som ikke er valgt (Peder 8.12.2026, #796). På smal skjerm deler fanene bredden likt, med ikonet over navnet
  (Peder 30.11.2026, #652).
- Kalenderen har ingen synlig overskrift «Kalender»: faneknappen er
  overskriften, og sideoverskriften står bare for skjermlesere og fokus
  (Peder 1.12.2026, #668). Det gjelder også mens fanene ikke vises (henting,
  feil, lås), så siden går rett til innholdet (Peder 10.12.2026, #853).
- Bruk den retningsstyrte, roterende presisjonsmarkøren fra vaktplan#5.
  På mobil ligger pilspissen synlig foran/over fingeren (prøv 30–40 px,
  juster etter praktisk test og skjermkant). Det visuelt angitte målet og
  faktisk slippmål må være det samme, også ved automatisk rulling.
  Markering av mål med mer enn bare farge. Bevar langt trykk, vanlig
  berøringsrulling, tastaturalternativ og Escape. Den vanlige musepekeren
  skjules mens noe dras med presisjonsmarkøren (Peder 27.11.2026).
- Det dratte kortet beholder form og innhold, med delvis gjennomsiktig
  bakgrunn og backdrop-blur ca. 3 px (justerbar designverdi).
- Forklarende tekst under dra-og-slipp vises bare når slippet **ikke** er
  mulig: som en snakkeboble over målet (feltet man forsøker å slippe på),
  med «Ikke mulig» og årsaken. Ingen tekst følger pekeren, heller ikke
  «Flytt hit» eller «Samme sted» (Peder 27.11.2026).
- **Til stede er standardstatusen og kan ikke dras** (Peder 21.12.2026,
  [#1218](https://github.com/peohol/nanomol/issues/1218)): en arbeidsdag
  uten registrert status er «Til stede», og ingen status lagres for den.
  Cellen er tom og et vanlig slippmål. En status som flyttes bort, etterlater
  Til stede; en status som slippes på en tom celle, flyttes dit. Erstatter den
  virtuelle Til stede-draggablen fra B18 (27.11.2026).
- Et bytte mellom to helt like statuser (samme status, merknad, tid og lås,
  samme dag eller hos samme person) og et slipp på samme sted gjør ingenting: målet markeres ikke, og ingen
  tekst eller advarsel vises (Peder 27.11.2026). Vaktfritak teller ikke i
  sammenligningen: det følger aldri en flytting og er skjult for andre enn
  lokal administrator, så utfallet er det samme for alle roller.
- Fremhev og Alle medarbeidere: fest Nullstill, Vis alle og Skjul alle
  øverst i menyene; listen kan rulles separat. Én avkrysning per linje med
  ikonet eller navnet ved siden av, gruppert under statusgruppen eller
  stillingen, og medarbeiderne rykket inn under stillingen (Peder
  30.11.2026, #646), med samme skriftstørrelse som statusboblen. Filtre endrer aldri dekning eller fordelingsgrunnlag.
- Symmetriske forrige/neste-piler. Vis/skjul Helg (i dagsvisning kan teksten
  være Helg og helligdager), med åpent/lukket øye, i alle fire visninger.
  Skjult filter hopper over helger og helligdager i dagsnavigasjon og
  skjuler dem i perioder; kan vises igjen. Arbeidsdag og bemanningskrav
  følger fagmiljøets regler også i helger og helligdager; filteret styrer
  bare visning. Fagmiljø kan ha annen standard.
- Tomme plasser og upubliserte dager (Peder 1.12.2026, #672, P7c), likt
  i dag, uke, måned, tidslinjen og på forsiden:

  | Situasjon | Kollega | Vaktplanansvarlig / lokal administrator |
  |---|---|---|
  | Tidligere dag med udekket vakt | Ingen markering | Ingen markering |
  | I dag eller senere, udekket innen publisert periode | Ingen markering | Rød «Udekket» (datooverskrift, prikker, tomme månedskort, tilgjengelig tekst) |
  | Dag etter publisert periode | Ingen markering | Ingen markering |
  | Upublisert vakt i kladden | Skjult | Stiplet markering |
  | Publisert vakt med medarbeider | Synlig | Synlig |

  Dekningen regnes uendret; bare visningen følger tabellen. Oversikten
  over manglende bemanning og publiseringshorisonten står i fanen
  Vaktfordeling. Kladdvakter i konflikt markeres fortsatt for
  planleggerne, og den operative visningen gjør ikke skjulte kladdvakter
  til falske hull. Marker dagens dato og inneværende uke langt tydeligere,
  også i høy kontrast.
- En kollega får aldri tilbud om å redigere en annens status (P7c): en
  annens tomme celle er inaktiv (ingen boble, ingen markering ved
  pekeren), og en annens registrering åpner bare en leseboble med
  statusen, uten verktøy, statusvalg eller sperretekst. Ctrl/Shift+klikk
  velger bare egne celler, uten melding om de andre. Serveren håndhever
  det samme.
- Områdevalg på berøringsskjerm (Peder 2.12.2026, #672): i «Velg flere»,
  med en startcelle valgt, velger et trykk som holdes i 500 ms på en annen
  celle det samme rektangelet som Shift+klikk, med endepunktene, og legger
  det til det som alt er valgt. Gesten er et valg, ikke dra og slipp:
  ingen status flyttes eller endres. Løftes fingeren før tiden, velges
  ikke noe område: trykket er et vanlig klikk som velger eller tar ut én
  celle som før. Beveger fingeren seg (rulling), avbrytes berøringen, eller
  kommer en finger til (også utenfor kalenderen), velges ingenting. Bare
  klikket nettleseren kan sende etter det lange trykket, på den samme
  cellen, svelges, så cellen ikke tas ut igjen; et nytt, raskt trykk går
  alltid gjennom.
  Bekreftelsen er en kort ring rundt sluttcellen og en kort vibrasjon der
  telefonen har det, ingen dialog. Uten «Velg flere» er langt trykk dra og
  slipp som før.
- Med «Vis hurtigtaster» (den eksisterende innstillingen) står tastene
  diskret ved kontrollene: T ved «I dag», og inni hvert valg i
  visningsvelgeren («Dag [D]», «Uke [U]», «Måned [M]», «Tidslinje [L]»), så det er
  tydelig hvilken tast som hører til hvilket valg (Peder 2.12.2026, #686). På
  smale flater står ingen tastemerker, og velgeren viser navnene helt ut
  (Dag, Måned, Tidslinje; #1111). Forrige/Neste, Angre og Gjør om har tastene i navnet eller
  forklaringen (P7c). Ingen ny innstilling og ingen faste forklaringer.
- **Verktøylinjen (#1111):** kalenderen skal stå på skjermen uten rulling, og
  kontrollene skal stå stille. På bred flate (fra 75em) står navigasjonen,
  tittelen, Angre/Gjør om, visningsvelgeren og fullsideknappen på én rad med
  fast høyde, så filtrene og knappene under ikke flytter seg når visningen
  eller uka byttes; undertittelen (ukenummer, «denne uka») står på egen linje
  under tittelen. Mellom 47,5em og 75em står navigasjonen på sin egen rad
  over. På smal flate er verktøylinjen den samme listen som i
  fullsidevisningen (under), lagt i siden: navigasjonen på én rad, så
  visningsvelgeren, «Filtre og valg» og fullsideknappen på den neste.
  Filtrene, Helg, «Velg flere», Angre/Gjør om, gjentakelsene,
  «Endringshistorikk» og visningens egne valg («Grupper etter» og «Sorter
  etter» i dagen, hurtignavigasjonen i tidslinjen) står i skuffen «Filtre og
  valg», med antallet filtre som er på, ved knappen. Skuffen lukkes av seg
  selv når «Velg flere» slås på eller av, fordi flervalget trenger kalenderen
  under (QA K10b og K11c).
- Tidslinjen erstatter årsvisningen (Peder 11.12.2026, #894). Den har L som
  hurtigtast, fordi T er «I dag»; verken Å eller H bytter visning.
- Escape (Peder 11.12.2026, #899, `kalender/escape.ts`): ett trykk gjør
  én ting, i denne rekkefølgen: avbryter et drag (flytting med mus eller
  tastatur, periodegestene, zoom og panorering, og håndverktøyet; et drag
  legges tilbake der det begynte, og museknappen som slippes etterpå, åpner
  ingenting), lukker en boble, meny eller dialog (lagstakken), avslutter
  «Velg flere» og tømmer utvalget som «Avslutt», går ut av
  fullsidevisningen, og først da tilbake dit man kom fra. Ikke fra et
  tekstfelt.
- Håndverktøyet i tidslinjen (Peder 11.12.2026, #899,
  `kalender/panorering.ts`, `panorering.css`): mens mellomrom holdes, er
  tidslinjetabellen en flate man griper i, som i et tegneprogram. Pekeren
  er en åpen hånd, og en lukket hånd over hele siden mens det dras;
  rammens kant får aksentfargen, så modusen synes også med pekeren utenfor.
  Et drag hvor som helst i tabellen (celler, statuser, navn, tidsradene)
  panorerer: vannrett, og loddrett når rutenettet er høyere enn det som får
  plass (siden i vanlig visning, rutenettet i fullsidevisningen); på skrå
  begge veier samtidig (Peder 14.12.2026, #943). Escape under draget setter
  begge tilbake. Innholdet er urørlig imens: ingen
  fremheving, forklaring, plussknapp, håndtak eller periodepeker, og ingen
  statusboble, flervalg, områdetrykk, periodegest, flytting eller zoom; et
  klikk eller dobbeltklikk med hånden gjør ingenting. Slippes tasten under
  et drag, fullføres draget, og så er alt som før. Et langt drag
  fortsetter jevnt når tidslinjen tegner nye måneder. Mens noe annet dras
  eller en museknapp holdes (flytting, periodegest, zoom), kommer ingen
  hånd: mellomrom svelges, det som pågår, fortsetter, og først et nytt
  trykk gir hånden. Tap av fokus, en skjult
  fane og et avbrutt trykk avslutter modusen. Mellomrom åpner derfor ikke
  statusboblen og velger ikke i «Velg flere» i tidslinjerutenettet, og
  flyttingen med tastatur slipper ikke med mellomrom der; Enter gjør det.
  I tekstfelt, knapper, dialoger og kontroller utenfor rutenettet, og mens
  en boble eller meny står åpen, virker mellomrom som før. Står fokus på
  selve siden mens tidslinjen vises, er mellomrom også hånden, så siden
  ruller ikke ned med mellomrom da. Ingen fast forklaring.
- Egen rad øverst (Peder 11.12.2026, #901): i uka og tidslinjen står
  brukerens egen medarbeiderrad (i «Vis som» den simulerte medarbeiderens)
  alltid øverst blant medarbeiderne, rett under aktivitetsraden og også foran
  «Borte hele uken». De andre beholder sorteringen og inndelingen, og et
  filter som skjuler egen rad, gjelder som for andre. Raden har et svakt
  turkis slør over hele bredden, også helgen (`--kal-meg-flate`), og
  navnekolonnen et fastere turkis fyll, en turkis strek innerst og halvfett
  navn (`--kal-meg-kant`). Sløret er svakere enn i dag, inneværende uke og
  siktet og ligger under dem, pekeren, utvalget og statusene; i høy kontrast
  står en kant i navnekolonnen i stedet.
- Den som ikke har begynt (Peder 20.12.2026, #1158, A-REV-11): en
  medarbeider som er lagt inn i kalenderen med en første arbeidsdag frem i
  tid, ser én rolig linje, «Du begynner <ukedag og dato>.» med lenken «Vis
  dagen», øverst i «Dagen i dag» på forsiden og øverst i kalenderen (ikke i
  fullsidevisningen), til og med dagen før (`Oppstartslinje.tsx`, `begynner`
  i `medarbeidere/modell.ts`). Hun har raden sin også før hun begynner: i uka
  og tidslinjen som egen rad øverst, med «Ikke begynt» skrevet i de skraverte
  dagene, og i dagsvisningen i en egen gruppe «Ikke begynt» først, så hun
  ikke telles blant dem som er til stede (`Venterad`, `VENTEGRUPPE` i
  `visning.ts`). Raden gjelder bare den innloggede selv (i «Vis som» den
  simulerte medarbeideren). Kollegene ser henne som før, fra perioden hun
  begynner i, og måneden og «Dagen i dag» teller henne ikke før hun begynner.
- I dag (og T) åpner/ruller/fokuserer **selve datoen**, ikke bare perioden;
  vis dagen om den ellers skjules. I tidslinjen står dagens celle midt i det
  som synes til høyre for den faste navnekolonnen (#974). Bevar valgt medarbeiderrad der mulig.
- **Flere statuser samme dag (#1028, #1051):** hovedstatusen (den
  viktigste etter fagmiljøets visuelle prioritet, `displayPriority`) står
  først. I dagsvisningen står hver status som sitt merke, med tittelen på
  linje 1 og klokkeslettet på linje 2, og hver kan dras for seg. I uka står
  hver status som sitt merke ved siden av hverandre i høyst to rader (med
  flere enn én lavere og tettere merker); er det trangt, faller først
  klokkeslettet bort, så klokkeikonet, så tittelen (bare ikonet), og til
  slutt samles de siste i «+N» (`tilpassStatusmerker`, trinnene i
  `data-trang`, likt for alle merkene i cellen). En tittel kan stå kortet ned
  når klokkeslettet og klokken alt er borte, så lenge litt av den kan leses.
  Over en pille (som spenner over flere dager) står de andre som små ikoner
  i høyre kant av dagen, høyst to (`MAKS_TILLEGGSIKONER`), og «+N»; pillen
  har merknaden som tittel når alle dagene i den har den samme, ellers
  statusnavnet, og en prikk der dagen har klokkeslett, lås eller en annen
  merknad. I tidslinjen står bare «+N» på statuskortets nedre, høyre hjørne
  (samme sted på kortet uansett radhøyde, #1257), med hvit tekst og
  svart kontur som kan leses på alle statusfarger uten å dekke ikonet, og
  den ligger under den faste navnekolonnen når tabellen rulles. I måneden
  står en vakt med navnet helt (kortene brytes til neste linje i stedet for
  å kortes ned) og ikonene for de andre statusene; i klyngene telles hver
  medarbeider én gang, under hovedstatusen, med de andre i forklaringen
  («Siri (også Møte)»). Boblen ved et trykk på en klynge har statusen i
  overskriften, og under hvert navn merknaden og klokkeslettet på hver sin
  linje i statusens farge (`Statustekst`, QA SP7), og et kort eller en klynge fremheves når én av
  statusene gjør det. Fremhev demper hver status for seg, og de fremhevede
  står først blant ikonene og blant merkene i uka (etter hovedstatusen); er
  et treff samlet i «+N» (alltid i tidslinjen), står «+N» i treffets tone,
  ellers dempes det. Dobbeltklikk
  på et ikon eller et merke sletter den statusen, ellers hovedstatusen.
  Personvelgeren i boblen viser hovedstatusen og «+N». Uten kombinasjoner i
  oppsettet er det bare én status per celle.

### Dag

- Datooverskrift inkluderer år. Fjern separate Vakt 1/Vakt 2-kort over
  personlisten; vis tildelingene i listen.
- To kategoriseringsvalg med lagret preferanse per bruker og fagmiljø:
  stilling (sorter alfabetisk eller etter status), eller tilstedeværelse
  (samme tre grupper som på forsiden, sorter alfabetisk, etter stilling
  eller etter status). Bruk alfabetisk navn ved lik sorteringsverdi, stabil
  stillings-/statusrekkefølge fra konfigurasjon. Vis merknad og tid direkte.
  Begge valgene er brytere med synlig navn og ikon: «Grupper etter»
  (Tilstedeværelse, Stilling) og «⇅ Sorter etter» (valgene inndelingen
  tillater) (Peder 30.11.2026, #646).
- Medarbeidernavnene i UI-størrelsen (15 px), betydelig mindre enn
  brødteksten (Peder 1.12.2026, #668).
- Gruppekortene står to og to side om side når hvert får minst 24rem, og
  flere grupper fortsetter på neste rad; aldri mer enn to i bredden. På smal
  skjerm ett kort per rad (Peder 1.12.2026, #679). Radene følger kortets egen
  bredde: navnekolonnen er høyst 16rem og høyst 40 % av raden, så statusen
  leses helt også i et smalt kort; i et kort smalere enn 24rem (mobil, også
  brede telefoner) står statusen under navnet.
- Dagsnavigasjon med helger og helligdager tilgjengelig; gyldig status og
  dekning følger arbeids- og bemanningskalenderen, ikke ukedagen hardkodet.

### Uke

- Tittel «Uke 53» (ISO-uke), med måned på hver datooverskrift, f.eks.
  «Man 28 des» og «Fre 1 jan» ved årsskiftet. Tilgjengelig full dato.
- Medarbeidere i rader og dager i kolonner som A; dagens kolonne og
  inneværende uke fremheves.
- Navnene litt mindre enn brødteksten, med den samme luften rundt navn og
  stilling som i dagsvisningen (Peder 1.12.2026, #668).
- I dag har en sammenhengende kontur rundt hele kolonnen: tykk strek
  øverst, kant på begge sider fra datooverskriften gjennom alle rader (også
  aktivitetsraden) og strek nederst. Er i dag siste viste dag (fredag med
  helgen skjult, søndag med den vist), følger konturen rammens runding i
  hjørnene. Datopillen beholder fargene sine ved pekeren og fokus (bare
  understreking), så teksten er lesbar i begge temaer (Peder 4.12.2026, #701
  §10.4, A-AKT-UX-07). Den samme konturen gjelder datokolonnen i tidslinjen.
- De som er fraværende alle arbeidsdagene i uka, står nederst under «Borte
  hele uken»; bare «Ønske om fri» flytter ingen (#843).

### Måned

- Klikk på datotallet åpner dagsvisningen for datoen; klikk på ukenummeret
  åpner den ISO-uken. Plussknapp horisontalt midtstilt på datolinjen når
  datocellen har hover/fokus (synlig/tilgjengelig med berøring), også på
  smal skjerm (P7c). Kort snakkeboble «Legg til status». Den åpner
  statusvelgeren direkte, uten mellomark med dato og «Åpne dagen»: en
  kollega for seg selv (plussen står bare på dager kollegaen kan endre),
  vaktplanansvarlig først med valget av medarbeider og så statusene
  (Peder 1.12.2026, #672). Datotallet åpner dagen; boblene i måneden har
  derfor ingen pilknapp til dagen.
- Dagene i hjørnene nederst følger rammens runding, så kanten rundt i dag
  går rundt hjørnet (Peder 30.11.2026, #646). På smal skjerm, der dagene
  står som en liste, gjelder det den første og den siste dagen i listen
  (Peder 1.12.2026, #668).
- Vakt 1, Vakt 2 og Referent står som kort med navn. De andre statusene
  samles under «Jobber» og «Fraværende» som statusikoner med antall; pekeren
  eller et trykk viser navnene, og et navn åpner den vanlige boblen. Med én
  person er ikonet personens kort: det åpner boblen, kan dras og slettes som
  et kort (Peder 9.12.2026, #843). Kortene under gjelder de fremhevede.
- Hver status/person er ett kompakt kort som akkurat omslutter ikon og
  navn. Kortet har profilbildet (initialene uten bilde) mellom statusikonet
  og navnet, så statusikonene står på linje med de udekkede plassene, uten at
  kortet blir høyere (Peder 4.12.2026, #701 §10.4). Også ved flere med samme status har hver sitt ikon og navn som
  samlet draggable og egen informasjonsboble. Prøv responsivt to indre
  kolonner når plassen tillater det; ikke press navn/treffflater for små.
- Slipp på en annen dato betyr å **flytte personen med statusen til ny
  dato**, ikke å velge en ny medarbeider. Ingen personvelger mellom slipp
  og bekreftelse. Flytt merknad, tid og eventuell lås sammen med posten,
  aldri administrativt fritak. Dersom måldagen har samme vakttype hos
  en annen og behovet er fullt, vis konkrete, gyldige alternativer
  «Bytt vaktdager», «Overta vakten» og «Avbryt». Bytt = de to personenes
  vakter bytter dato; overta = kildens person tar vakten på måldatoen,
  kildedatoen blir udekket og måldatoens tidligere vakt fjernes. Vis også
  eventuelle andre statuser som må erstattes, og hvilke plasser blir
  udekket; ingen tredje tildeling forsvinner lydløst. Boblen er kort
  (Peder 27.11.2026): ingen tekst øverst, bare valgene. «Bytt vaktdager»
  uten forklaring under. «Tobias overtar vakten til Jonas» (fornavn, med
  etternavnsinitial bare når de to har samme fornavn), med «Noen andre må
  overta vakten til Tobias.» under. Deretter Avbryt. Ellers står det under
  et valg bare hvorfor det ikke går, eller hvilke statuser som erstattes. For oppgave med flere
  plasser: velg konkret motpart kun når nødvendig for et faktisk bytte,
  aldri hvem som skal motta den dratte statusen. Konflikt på kildens
  person/måldato håndteres eksplisitt. Begge datocellene og alle berørte
  poster valideres atomisk med kvalifikasjon, gyldighet, lås,
  rolle og versjon. Én Angre. Eksempel med syntetiske A/B:
  A Vakt 1 mandag, B Vakt 1 torsdag → ved bytte B mandag og A torsdag;
  ved overtakelse ingen mandag og A torsdag. Avbryt: ingen endring.
  Merknader følger respektive vakt, ikke bare teksten mellom personer.
- Slipp rett på en annens status er et forsøk på å bytte de to statusene
  (Peder 27.11.2026); slipp ellers på en dato flytter personen med statusen.
- Slippet tolkes likt i dag, uke, måned og tidslinjen (Peder 27.11.2026). Et
  slipp på egen rad en annen dag, eller rett på en annens samme vakt en
  annen dag, der vakten er tatt, gir de samme valgene som i måneden
  («Bytt vaktdager» / «X overtar vakten til Y»); det erstatter den tidligere
  avvisningen i uke og tidslinjen. Et slipp i en tredje persons tomme celle der
  vakten er tatt, avvises fortsatt med årsak; ingen vakt overtas lydløst.

### Tidslinje

Tidslinjen (Peder 11.12.2026, #894) er én sammenhengende, kompakt matrise
uten start og slutt. Arbeidsplanleggingen er kontinuerlig, så årsskiftet er
ingen barriere for navigering eller redigering. Den erstatter årsvisningen,
som viste ett arbeidsår og stanset ved endene.

- Rulling: sømløst sidelengs bakover og fremover over årsskiftene. Bare
  noen måneder rundt det som vises, tegnes (`tidslinjevindu.ts`: tre måneder
  bak og seks foran det synlige), og månedene rundt hentes på forhånd.
  Vinduet flyttes når det synlige er mindre enn to måneder fra en ende, og
  først når det som trengs, er hentet, så «Henter kalenderen» ikke kommer under rullingen.
  Dagen ved venstre kant står der den sto når vinduet flyttes, når Helg
  skjules eller vises, når en status endres og når en annen endrer
  kalenderen, så nye datoer kommer til uten synlige hopp.
- Venteindikatoren ved kanten (Peder 15.12.2026, #974): når rullingen når
  enden av det tegnede før månedene bak den er hentet, står appens
  venteindikator med «Henter senere måneder …» eller «Henter tidligere
  måneder …» ved den kanten, over dagene og under overskriftene, tonet ut
  innover og uten å ta imot trykk, til de er hentet og man kan rulle videre.
  Et hopp utenfor vinduet (hurtignavigasjonen, «I dag», Forrige/Neste) viser
  den med en gang på siden det hoppes mot. Som ellers kommer den først etter
  300 ms (`docs/venteindikator.md`), så rask henting ikke blinker.
- Rullefeltet: mens håndtaket dras, flyttes ikke vinduet (#949). Nettleseren
  setter da rullingen etter hvor pekeren står i feltet, så et vindu som
  flyttes underveis, ga hopp på flere år bakover. Feltet dekker vinduet som
  sto da man begynte å dra; når det slippes, flyttes vinduet, og man kan dra
  videre.
- Den synlige dagen er dagen litt til høyre for navnekolonnen: en dato man
  går til, rulles dit, utenfor sonen der et drag ruller tidslinjen, så
  starten av en periode der kan dras. Vinduet regnes ut fra begge kantene av
  det synlige i hver bilderute mens det rulles, så det flyttes før det
  synlige når en ende, også med hjulet uten pauser, på brede skjermer, med
  helgen skjult og zoomet ut. Årstallet i
  hjørnet og hurtignavigasjonen følger den mens det rulles, og når
  rullingen stopper, blir den kalenderens valgte dato: tittelen, «I dag»,
  de andre visningene og en ny innlasting av appen åpner der man er.
- «I dag» (og T) ruller dagen i dag til midten av det som synes til høyre for
  navnekolonnen (Peder 15.12.2026, #974), mykt når den alt er tegnet. Pilen i
  «I dag» følger da det som faktisk synes, ikke måneden ved venstre kant.
- Kalenderhodet: årstallet står i hjørnet over navnekolonnen, i
  overskriftsskriften, og ruller kort inn når året skifter (uten bevegelse
  med redusert bevegelse). Januar har årstallet i månedsoverskriften
  («Januar 2027»), de andre månedene bare navnet. Årsskiftet er en diskret
  loddrett linje (`aarsskifte`) foran årets første viste dag, gjennom
  overskriftene, aktivitetsraden og medarbeiderradene, i lyst og mørkt tema.
- Hurtignavigasjonen: en årsvelger (‹ 2026 ›, «Forrige år (2025)» / «Neste
  år (2027)») som bare bytter året i valget, og tolv månedsknapper («Gå til
  mars 2027») som ruller dit, mykt når måneden alt er tegnet. Måneden som
  vises, er fylt (`aria-current="date"`), og denne måneden har
  aksentstreken. På smale flater bryter knappene linjen uten at siden
  ruller sidelengs. «I dag» (T) er uendret. Ingen «Gå til dato» (Peder
  30.11.2026, #652).
- Forrige/Neste (og Alt+←/→) blar én måned: Neste til neste måneds første
  dag, Forrige til denne månedens første viste dag eller måneden før
  (erstatter årsskiftereglen fra #781).
- Helg/helligdag-filter og I dag som over.
- ISO-ukenummer venstrejustert i én celle som dekker alle viste dager i
  uken (segmenter ved nødvendige tabellgrenser viser riktig ukenummer);
  tydeligere ukegrenser, også med helg skjult. Måneden markeres bare med en
  kort strek i månedsoverskriften der måneden begynner, ikke med loddrette
  linjer nedover i rutenettet (Peder 27.11.2026). Markering av inneværende
  uke og dagens dato. Månedens sticky overskrift stanser nøyaktig til
  høyre for navnekolonnen, ikke bak den.
- Klikk måned/uke/dag i overskriftene navigerer til tilsvarende visning
  og dato. Dagnummer skal ikke åpne statusredigering.
- Statuskort med avrundede hjørner inni cellen, som v0.11, også under
  dragging. Kandidater i kladden har stiplet ramme (og tilgjengelig
  tekst); operative vakter har ikke kladdmerking.
- Celler der personen er til stede uten status, ser tomme ut i alle
  visninger, også i dagsvisningen (ingen tekst «Til stede»), ved hover og
  fokus, og dras ikke fra (Peder 21.12.2026, #1218). Som slippmål markeres
  de som andre mål. Skjermlesere får fortsatt «Til stede» i cellens navn.
- Den nederste raden har kant også nederst, siden rullefeltet står under
  den (Peder 30.11.2026, #646).
- Bredde (Peder 4.12.2026, #701, A-UX-ÅR-01, §10.4): bare selve
  tidslinjen bruker vinduets bredde, med appens sidemarg (`--rom-side`)
  like stor til venstre og høyre. Den lukkede chatboblen og diskusjonsboblen
  står øverst og får ingen egen marg (rutenettet begynner under dem; når
  siden er rullet, står datooverskriftene fast under boblen, og det som er
  rullet over dem, synes ikke, #902); et
  åpent chatpanel eller en åpen diskusjonsmeny tar plassen sin, og margen
  regnes fra dem.
  Visningsvelgeren, filtrene, hurtignavigasjonen og resten av siden beholder
  scenens standardbredde, og dag, uke og måned er uendret. Rutenettet
  ruller sidelengs inni rammen med navnene fast; siden ruller aldri
  sidelengs. Det blir aldri smalere enn scenen, så smale flater er som før.
  Hele vinduet brukes i fullsidevisningen (under).
- Siktet (Peder 30.11.2026, #646): når pekeren står på en celle, eller
  cellen har synlig tastaturfokus, får raden til venstre for cellen med
  navnet og kolonnen over den med datoen en subtil farge (`--kal-sikte`, en
  svak tone av aksentfargen), så det er lett å se hvilken medarbeider og
  hvilken dag cellen gjelder. Bare fram til cellen, ikke hele raden eller
  kolonnen, og ikke cellen selv. Tonen ligger over i dag, uka, helgen,
  skraveringen og utvalget, så de fortsatt synes.
- Pillene (#843, #849) tilpasser seg bredden: en kort pille viser bare farge
  og ikon, en lengre også navnet og pilen, og slutten rett til høyre for
  pilspissen når pillen går forbi den synlige kanten og det er plass.
  Innholdet står i den synlige delen av pillen (også når den begynner under
  navnekolonnen). Prikken står der dagen har klokkeslett, lås eller en
  merknad som ikke er pillens tittel (#1051).
- Fast navnekolonne har jevn liten padding og er bare så bred som
  nødvendig, med et lite profilbilde (initialene uten bilde) ved navnet
  (Peder 4.12.2026, #701 §10.4). Korte navn etter §2. Fullt
  navn tilgjengelig ved fokus/berøring/hovering. Bevar historiske rader,
  effektiv tegning og presist slipp ved vannrett rulling.
- Visningsområdet (Peder 10.12.2026, #859, `tidslinjeskala.tsx`):
  - Radhøyden endres ved å dra sidelengs i navnekolonnen, som i
    fullsidevisningen (Peder 14.12.2026, #943; se «Vertikal zoom og
    panorering» under). Det synlige håndtaket under rammen er fjernet.
    Bare radene for aktiviteter og medarbeidere blir høyere, fra dagens
    høyde (minst) til tre ganger den (mest). Tidsradene (måned, uke, dag)
    beholder høyden og står fast øverst når siden ruller loddrett (#902).
    For tastaturet står håndtaket i tabrekkefølgen og legger seg over bunnen
    av rutenettet når det får fokus: piltastene, Home og End.
  - Zoom og panorering som i et videoredigeringsprogram: klikk og hold i
    tidsradene og dra. Sidelengs flytter tidslinjen (den følger pekeren), ned
    zoomer inn (bredere kolonner, opptil seks ganger) og opp zoomer ut til
    dagens bredde. Dagen man tok tak i, står under pekeren gjennom hele
    draget, i alle retninger og på skrå (Peder 10.12.2026, #873). Et klikk
    uten bevegelse åpner måneden, uka eller dagen som før. Vinduet flyttes
    ikke mens man zoomer, drar eller endrer en periode; det venter til
    gesten er ferdig.
  - Utzoom der pekeren har lite plass (Peder 14.12.2026, #943): mot den
    minste størrelsen (opp i tidsradene, mot venstre i navnekolonnen) går
    zoomen minst like raskt som den andre veien, og så raskt at den minste
    nås når pekeren kommer til vinduets kant (8 px før). Ett drag er alltid
    nok til å zoome helt ut.
  - Begge huskes på enheten, ikke på kontoen.

### Rulling og fullsidevisning

Peder 11.12.2026 (#902, del E av #897): skjermarealet utnyttes, og det finnes
aldri to loddrette rulleområder inni hverandre.

- **Vanlig visning:** uka og tidslinjen vokser fritt i høyden, også med
  høye rader, og siden ruller loddrett. Rammen ruller bare sidelengs, med
  fast navnekolonne. Datooverskriftene følger med og står rett under
  toppmenyen mens rutenettet ruller under dem, med en tynn skygge, og
  aldri lenger ned enn rammen.
- **Fullsidevisning:** knappen med hjørnepilene til høyre for
  visningsvelgeren, eller F. Ikke nettleserens fullskjerm, men den samme
  kalenderen over hele nettleservinduet eller PWA-en: toppmenyen, fanene,
  «Vis som» og sidens marger er borte, rutenettet står kant til kant, og
  bare kalenderflaten ruller (uke og tidslinje i rammen, dag og måned i
  flaten). Dag og måned står i full høyde og klemmes aldri sammen (#910);
  på bred flate fyller månedens uker høyden når hele måneden får plass. Visningen, datoen, filtrene, tidslinjens posisjon og zoom står
  når den slås av og på. Resten av appen kan ikke nås med tastaturet imens.
- **Listen** øverst, i toppmenyens materiale (halvgjennomsiktig med
  uskarphet), på én rad: Forrige/Neste, I dag og tittelen til venstre;
  Angre/Gjør om, visningsvelgeren, «Filtre og valg» og «Avslutt» til høyre.
  «Avslutt» er fylt (mørk i lyst tema, lys i mørkt) og står alltid ytterst
  til høyre. På smale flater bryter listen over to rader, «Filtre og valg»
  og «Avslutt» står med ikonet alene, og Angre/Gjør om flytter inn i
  skuffen.
- **Smale flater i vanlig visning (#1111):** den samme listen står i siden
  som verktøylinje, uten toppmenyens materiale, med fullsideknappen der
  «Avslutt» ellers står og uten «Tilpass radhøyden». Skuffen legger seg over
  kalenderen under listen og ruller for seg når den er høyere enn skjermen.
- **Skuffen** «Filtre og valg» åpnes når pekeren har stått kort over
  knappen, ved klikk eller trykk og med tastaturet, og legger seg over
  rutenettet under listen, så ingenting flytter seg. Den har Fremhev,
  medarbeiderne, Helg, «Velg flere», gjentakelsene, «Tilpass radhøyden»
  og i tidslinjen hurtignavigasjonen. Åpnet med pekeren lukkes den når
  pekeren går; etter et klikk står den til den lukkes med knappen, Escape
  eller et trykk utenfor. Filtre som er på, står som et tall på knappen.
- **Escape** lukker skuffen (eller en boble), avslutter «Velg flere», og
  så fullsidevisningen; aldri to ting på ett trykk, og aldri videre til
  forsiden fra fullsidevisningen.
- **Radene fyller høyden** i uke og tidslinje: når alle får plass, deles
  høyden så tabellen når helt ned til bunnen, med overskriftene,
  aktivitetsraden og rullefeltet regnet med. Minste høyde er
  standardhøyden (tidslinjen 1,75 rem, uka 3,25 rem); får ikke alle plass,
  ruller rutenettet loddrett. Radene kan gjøres høyere for hånd, men
  aldri lavere enn at tabellen fyller høyden, så det aldri blir luft under
  den (Peder 11.12.2026, #910): navnekolonnen og tastaturet stopper der, og
  en lagret lavere høyde, færre rader eller et høyere vindu gir det samme.
  Får tabellen plass, står det ikke noe loddrett rullefelt (Peder
  15.12.2026, #965): høyden regnes på nytt også når innhold kommer etter
  hvert, og dras radene ned til bunnen, huskes det som den laveste, så de
  fortsatt fyller høyden i et lavere vindu.
  Tilpasningen gjelder til radhøyden justeres for hånd, og «Tilpass radhøyden» i skuffen slår den på igjen; valget
  gjelder hver visning for seg, så en høyde valgt i uka lar tidslinjen
  fortsatt fylle høyden. Den
  manuelle høyden i fullsidevisningen huskes for seg (opptil åtte ganger
  standardhøyden i tidslinjen og fem i uka), på enheten.
- **Vertikal zoom og panorering** i navnekolonnen, i fullsidevisningen og
  (fra #943) i vanlig tidslinje, speilvendt av tidsradene: klikk og dra opp
  eller ned for å rulle (rutenettet i fullsidevisningen, ellers siden), mot
  høyre for høyere rader og mot venstre for lavere, også i samme bevegelse.
  Medarbeideren man tok tak i, står under pekeren så langt rullingen
  tillater, og navnet er markert mens det dras. Pekeren er en åpen hånd
  over navnene og en lukket under draget. Et klikk uten bevegelse gjør
  ingenting, Escape setter radhøyden og rullingen tilbake, og med
  mellomrom holdt nede (håndverktøyet, #899) er gesten av.
- **Ingen høydehåndtak** under rutenettet (Peder 12.12.2026, #915, og i
  vanlig visning 14.12.2026, #943): navnekolonnen endrer radhøyden, så
  håndtaket vises ikke og tar ingen plass.
  For tastaturet står det fortsatt i tabrekkefølgen og legger seg over
  bunnen av rutenettet når det får fokus: piltastene, Home og End endrer
  radhøyden som før.

## 5. Vaktfordeling: forslag direkte til publisering

Vedtatt arbeidsflyt (erstatter «Lag forslag → Godta → Publiser → Publiser»):

1. VPA/admin velger periode og modus **Oppdater** (behold gyldige vakter,
   fyll hull med færrest mulige endringer) eller **Fordel på nytt**
   (omfordel ulåste vakter innenfor perioden). Eksisterende låser,
   kvalifikasjoner, historiske fasiter og fordelingsmål står. Endringer i
   allerede publisert plan må tillates uttrykkelig; standard er av.
2. **Lag forslag** oppretter én aktiv, delt kladd per fagmiljø. VPA/admin
   kan straks se og justere forslagets vakter i kalenderen, merket med
   stiplet ramme. Ikke endre operativ plan. Vis tydelig hva kladden
   erstatter, også fjernede tildelinger, uten å dobbeltregistrere dem.
   Manuell vaktredigering innen forslagets tidsrom gjøres i kladden;
   vanlige kollegers egne statuser og øvrige operative registreringer
   er ikke en del av kladden. Kladdens arbeidsflyt, statistikk og
   angre/gjør om holdes atskilt fra operativ kalender.
3. VPA/admin kan fortsette å justere eller oppdatere kladden; endringer i
   status, medlemskap, regler, historikk mv. kontrolleres løpende etter
   §8.7, K-KLA-1–5. Konfliktkandidat beholdes som konflikt, teller ikke
   i dekning, og publisering er blokkert. Endret beregningsgrunnlag
   varsles og oppdateres/bekreftes gjennom gyldig ny vurdering; foreldet
   grunnlag må aldri godtas lydløst. Ingen lekkasje av administrativt
   fritak i metadata, forklaringer eller statistikk.
4. **Publiser forslag** godtar og publiserer gjeldende manuelt justerte
   forslag i én atomisk serverkommando. Ingen separat Godta eller ny
   publiseringsdialog. Faktisk udekkede behov kan publiseres etter tydelig
   advarsel/bekreftelse; ugyldige kandidater kan ikke. Vis før/etter og
   antall i samme tidsrom; bekreftelsen sier også hvem som ser det
   udekkede etterpå («De står som udekket for vaktplanansvarlige og lokale
   administratorer. Kollegene ser ingen tom plass.»,
   `udekketEtterPublisering`, #1110). Serveren validerer versjoner, medlemskap,
   låser, kvalifikasjoner, planperiode og rettigheter på nytt. Operativ
   plan vises for alle berettigede medlemmer først etter commit.
5. **Avbryt** forkaster bare den aktive kladden med alle dens
   manuelle vaktjusteringer; gjeldende publisert plan, medarbeideres
   egne statuser, historikk og endringer utenfor kladden står. Ingen
   generell tilbakestilling av kalenderens tilstand. Avbryt/reberegning
   må ikke lydløst overskrive en annen planleggers nyere arbeid.
6. **Trekk tilbake siste publisering** i 24 timer fra serverens
   publiseringstidspunkt: gjenopprett forrige operative plan i berørt
   omfang, ikke fjern alle publiserte vakter. Ny validert, atomisk
   endring; ingen omskriving av avviklede vaktdager. Ved senere
   relevante endringer eller konflikt som gjør sikker gjenoppretting
   umulig, avvis hele tilbaketrekkingen med kort forklaring og tilby
   manuell korrigering. Ikke overskriv ferie/status, nyere vaktendringer
   eller annen historikk. Ingen tilbaketrekking av eldre publisering
   eller etter 24 timer. Respekter medlemskap og rolle på nytt.
   Revider egne påminnelser og varsle berørte etter deres valg (B7/B10),
   som ved ordinære publiserte endringer. Bevar nødvendig revisjonsspor
   uten å forskuttere oppbevaringstiden i §3.4.

For manuelle vakter før det finnes et automatisk forslag opprettes/utvides
kladden i det upubliserte tidsrommet; når det finnes én aktiv kladd, må et
nytt periodevalg ikke lydløst forkaste den. VPA kan fremdeles korrigere
en publisert vakt manuelt utenfor kladdarbeidet gjennom eksisterende
atomiske kommando, uten egen bekreftelsesdialog («Endre publisert
vaktplan?»): vaktplanansvarlig forstår at endringen er operativ, den gjelder
med en gang og kan angres (Peder 27.11.2026). En vakt på
en publisert dag inngår i kladden bare når forslaget uttrykkelig tillater
endringer i publisert plan (punkt 1); ellers er en manuell endring der en
slik operativ korrigering. Dette er
ikke en ny generell publiseringsflyt. Vanlige kolleger ser aldri kladden,
heller ikke via Dagen i dag, Ukens aktiviteter, Min plan, varsler, statistikk eller API.

### Regler (P7c, #672)

Generell motor, enkel side for det enkelte fagmiljøet (A-REG-07). Siden viser
bare det fagmiljøet trenger: rollevekt for stillingene medarbeiderne har, og
ingen redigering av et fast bemanningsbehov (piloten). Statusene står
skrivebeskyttet med én kort setning om å kontakte systemarkitekten for å
endre dem (#1160).
«Avanserte valg» er sammenfoldet; hvert valg har et lite «i» med en kort
forklaring i appens tipsboble. Ulagrede endringer gir en linje fast nederst
med «Forkast endringer» (kant) og «Gjennomgå endringer» (fylt). Dialogen
«Hva vil de foreslåtte endringene medføre?» er en kort, dynamisk tekst etter
Peders eksempel (2.12.2026): «Du har bedt om følgende endringer» som
punktliste, så for hver vakttype korte avsnitt med forventet fordeling for
hver N vakter med dagens og med de foreslåtte reglene, gruppenes andeler og
den relative endringen per medarbeider («Dette tilsvarer 56 % færre vakter
per medarbeider»). Bolkene er skilt (Peder 2.12.2026): endringene i et
lyst panel øverst; hver vakttype under en hårlinje med statusen som
overskrift, med «I dag» og «Med endringene» som to kort side om side (under
hverandre på smal skjerm) og endringen per medarbeider i et eget, aksentfarget
felt under kortene; forutsetningene nederst i mindre, dempet tekst. Listene
har synlige punkter. Vakttypen står overalt i dialogen, også i overskriften,
i løpende tekst og i dekningstabellene, som en pille med statusikonet slik det
ser ut i kalenderen (skjoldet med 1 eller 2 for Vakt 1 og Vakt 2), og
stillingene som pilleformede brikker; nøkkeltallene er halvfete (Peder
2.12.2026).
Ingen tabell, ingen diagrammer og ingen generell redegjørelse for
rollevekten. Dekningen ved endret bemanning står som før. Til slutt
forutsetningene: prognosen kan avvike, tildelte vakter og historikken endres
ikke, forventet vaktbelastning beregnes etter de nye reglene fra i dag, og
belastning og avanserte valg virker først ved neste forslag. Bare dialogen har
«Lagre».

### Vaktbelastningen og «Hvordan fordeles vaktene?» (P7c, #672)

Standardvisningen skal være kort; detaljene finnes for den som vil
etterprøve.

- **Vaktbelastning [fra]–[til]** med norske datoer («1. sep.–30. nov.
  2026») og antall dager under. Hurtigvalgene er 3 og 12 hele
  kalendermåneder som slutter der planen slutter, ikke et fast antall dager.
- Uten kladd: **Vakter**. Med kladd: **Vakter fra før** (den publiserte
  planen), **Endring** (lagt til minus fjernet; «+2 (+3 −1)» når kladden
  gjør begge deler) og **Vakter etter publisering**. **Forventet** og
  **Avvik** (etter publisering, stolpen før kladden som ramme) bare for
  roller med fritaksmyndighet. Hver kolonne har et info-ikon med én eller to
  setninger, tilgjengelig ved peker, trykk og tastatur. Ingen «Ledige dager».
- **Hvordan fordeles vaktene?** (Peder 3.12.2026) er ett trekkspill under
  «Lag forslag», lukket som standard, med den vanlige trekkspillkomponenten
  (mus, berøring og tastatur). Det erstatter vurderingen av hver enkelt vakt
  («Vis vurdering»), som er tatt bort: cellene i endringstabellen er tekst og
  åpner ingenting, og det finnes ingen egen knapp, modal eller tekst per
  celle. Innholdet, kort og uten tall eller poeng:
  - Algoritmen søker å dekke flest mulig vakter innenfor gjeldende regler,
    medarbeidernes kvalifikasjoner og tilgjengelighet. Låste vakter, og
    publiserte vakter uten tillatelse til å endre den publiserte planen,
    endres ikke.
  - Ved fordelingen forsøker den å: utjevne forskjeller i tidligere
    vaktbelastning, basert på rollevekter, individuelle vaktandeler og
    vaktfritak; spre vaktene jevnt over tid; unngå at samme medarbeider får
    vakter tett etter hverandre, også fredag og mandag; variere hvilke
    ukedager medarbeiderne har vakt; gi ulike vakter samme dag til
    medarbeidere i ulike stillinger; og
    beholde eksisterende gyldige tildelinger ved oppdatering av planen. Et
    hensyn som har vekt 0 i fagmiljøets regler, nevnes ikke (uten historisk
    utjevning står «fordele vaktene i perioden etter …» i stedet), og ulike
    stillinger samme dag bare når flere vakttyper fordeles.
  - Hensynene avveies etter fagmiljøets fordelingsregler. Resultatet er et
    forslag til en god samlet plan, ikke nødvendigvis den beste mulige, og
    kan justeres manuelt før publisering.
  - Når fagmiljøet har lettere oppgaver som fordeles for seg (Referent,
    personal.md §6.4), et kort avsnitt til: oppgaven fordeles etter vaktene,
    bare til dem som er kvalifisert og ledige den dagen (uten annen status),
    likt mellom de kvalifiserte uavhengig av stilling og vaktandel, med
    utjevning over tid og god avstand mellom oppgavene, og uten å telle med i
    vaktbelastningen. Navnet på oppgaven og dagene står slik oppsettet sier.
- **Referentoppgaver** (personal.md §6.4): en egen, atskilt seksjon under
  vaktene i Vaktbelastning med **Antall** (med kladd fra før, endring og
  etter publisering, som for vaktene), **Forventet**, **Avvik** (de to siste
  bare med fritaksmyndighet) og **Siste** (datoen for siste referentoppgave i
  tidsrommet, etter publisering når en kladd er med). Ingen vaktandel; tallene
  summeres aldri inn i vaktene. Kladdens oppsummering nevner vaktene og
  hver lettere oppgave hver for seg, også de udekkede.
- Det som krever handling, står der det hører hjemme, ikke i en forklaring:
  konfliktene og de ugyldige vaktene i kladden (med regelbruddet) over
  endringstabellen, «Udekket» i tabellen, i kalenderen og i bekreftelsen før
  publisering, låsen i kalenderen og statusboblen, og et regelbrudd i en
  registrering i statusboblen. Forslagets merknader sier hvor mange plasser
  som ikke kan dekkes, uten å vise til en vurdering per plass.

## 5b. Ferie (#1041)

Fanen er for de ferieansvarlige (personal.md §6.6) og følger fanene ellers:
verktøylinje øverst, lista i én kolonne, ingen egne farger utenom
vurderingen.

- **Verktøylinjen:** «Vis» (Ferieønsker, Ferie uten ledergodkjenning, Begge;
  Begge er standard, #1229; det midterste heter «Uten ledergodkjenning» når
  leder også godkjenner andre statuser, som Avspasering, #1236)
  og «Grupper etter» (Medarbeider, Startdato) som trinnbrytere, og «Filtre»
  som en lukket seksjon (fra–til, vurdering, medarbeider, «Nullstill
  filtrene»). Valgene huskes per nettleser. En linje under sier hvor mange
  ønsker som vises, hvor mange av dem som ikke er vurdert, og hvor mange som
  er skjult av utvalget eller filtrene.
- **Raden:** statusikonet, datoene, antall arbeidsdager, «· Ferie uten
  ledergodkjenning» der det gjelder (eller «· Avspasering uten
  ledergodkjenning» for en annen status leder godkjenner, med statusens
  ikon og, på tidslinjen, dens farge), merknaden, en lenke til datoen i
  kalenderen, og vurderingen per del. Gruppene har profilbildet og navnet
  (medarbeider) eller måneden («Juli 2027»).
- **Vurderingen:** en trinnbryter med tre valg, ❔ Ikke vurdert (nøytral),
  ✅ Godkjenn (grønn) og ❌ Avvis (rød), med appens egne ikoner og bare
  symbolene når plassen er trang. Knotten står i vurderingens farge (beige
  eller skifer for Ikke vurdert, sterk grønn og sterk rød), og teksten og
  ikonet på den i én farge som står seg mot knotten, minst 4,5:1 i begge
  temaer, valgt og ikke valgt, også inni sirkelen rundt tegnet (#1065, QA
  FE14). Sirkelen er bare et svakt slør på knotten; for valgt Ikke vurdert i
  lyst tema er den lys og tett, så spørsmålstegnet står tydelig fram. Den lagres med en gang; under står
  «Lagrer …», «Ikke lagret. Prøv igjen» (diskret, med knapp) eller
  «Foreløpig, ikke bekreftet. Vurdert av NN, tid», så det er tydelig at
  vurderingen ikke gjelder og at medarbeideren ikke får beskjed før
  «Bekreft» (#1111). En vurdering en annen har endret imens, gir en kort melding og
  den nye vurderingen.
- **Tidslinjen** (#1047, #1229): forklaringen under har vurderingene, ferie
  uten ledergodkjenning og godkjent ferie (i feriefargen) og annet fravær.
  Annet fravær er et dempet felt som står tydelig mot fridagskolonnene også
  i mørkt tema. Merkene langs rullefeltet står i en tynn bane rett under,
  trukket inn som skinnen, så håndtaket ligger over merket når ønsket synes:
  ring for ikke vurdert, fylt grønn og rød for foreløpig godkjent og avvist,
  det som ikke er vurdert, øverst. Banen er bare for pek og trykk; med
  tastaturet rulles selve tidslinjen.
- **Bekreftelsen:** en fast linje nederst med antall som godkjennes og
  avvises og «Bekreft» (av så lenge noe lagres). Dialogen «Bekreft
  behandling av ferieønsker» lister delene, sier hvor mange som er skjult og
  likevel bekreftes, at ønsker som ikke er vurdert, ikke røres, og har
  «Avbryt» og «Bekreft og varsle». Avvisning av egenregistrert ferie står i
  rødt med et kryss som må settes («Ja, fjern denne ferien fra kalenderen»).
  Etterpå en kvittering med antallene.

- **I kalenderen** (#1044): haken er appens «yes»-ikon i grønt, liten,
  etter statusnavnet i merket og pillen, og «godkjent av leder» står i
  cellens forklaring; i tidslinjen er den et merke uten ring oppå øvre,
  venstre hjørne av statuskortet, i pillen på den synlige delen, så den
  ikke ser ut som en egen status (#1257); i måneden på kortet, og på klyngens ikon når alle i
  den har godkjent ferie (ellers ved hvert navn i klyngeboblen). Avslaget
  er et stiplet, rødt merke med advarselsikonet og «Ikke godkjent», bare
  for medarbeideren selv: alene på en ellers tom dag (bare ikonet når
  teksten ikke får plass i cellen, aldri en avkortet tekst, #1110), bare
  ikonet ved siden av statusene og i tidslinjen, og i måneden som et eget kort under
  statusene. I statusboblen står «Godkjent av leder» i grønt under
  hodet (med hvem og når i dempet tekst når det gis), og avslaget som en
  stiplet, rød boks med «Fjern markeringen», uansett hva dagen ellers har. Dialogen «Endre godkjent
  ferie?» lister dagene (per medarbeider når det gjelder andre) og teksten
  fra oppsettet i halvfet.
- **Bannerne på forsiden** (#1045): kompakte, i hele bredden rett under
  hovedhandlingen; grønt med «yes»-ikonet for godkjent, rødt med
  advarselsikonet for avvist (godkjent først). Teksten sier datoene når
  banneret gjelder ett ønske (#1160), ellers antallet i ord opp til tolv. «Vis i kalenderen» er en lenke til dagen når banneret
  gjelder ett ønske; ellers folder den ut lenker til hver periode. × lukker
  med en gang og kommer tilbake om lagringen feiler. På mobil brytes
  knappene under teksten.
- **Underfanene** (#1046): Ferieønsker, Endringer og Arkiv som en liten
  fanerad øverst i fanen (som fanene ellers, mindre), med et diskret, dempet
  tall etter navnet når det er ubehandlede ønsker eller åpne endringer.
- **Endringer:** kort som radene i Ferieønsker, med en tynn varsellinje til
  venstre. Kortet sier «Opprinnelig ferie …», datoene som er fjernet (og
  gjenopprettet), «Endret av NN, tid» og har lenken til dagen; under står
  «Gjenopprett» (når noe kan gjenopprettes) og «Avklart» som små knapper med
  kant. «Avklart» tar kortet bort med en gang og setter det tilbake med en
  melding om lagringen feiler. «Gjenopprett» åpner en vanlig dialog som sier
  hva som skjer. Datoene står som i kalenderen, over helg og fridager, men
  med hullet når en arbeidsdag mangler («5., 7.–9. juli», `datoliste`); det
  gjelder også Arkiv og dialogene.
- **Arkiv:** fra–til, «Vis» (Alle, Godkjent, Avvist, Omgjort, Avklarte endringer) og
  medarbeider som felter øverst. Hvert vedtak har «yes»- eller «no»-ikonet,
  navnet, datoene, hvem og når, og en diskret «…»-meny med omgjøringene.
  Et omgjort vedtak er dempet med stiplet kant og sier hvem som omgjorde det
  og når. Dialogen for omgjøringen sier i én setning hva som skjer med
  kalenderen og nevner dagene som er endret siden eller passert og ikke røres; knappen
  sier «Godkjenn og varsle», «Avvis og varsle» eller «Tilbakestill».
- **Del opp ønsket** (#1048): «…» (more) til høyre i ønsket, etter lenken til
  kalenderen, med «Del opp ønsket» og, når ønsket er delt, «Slå sammen
  delene». Dialogen har en nedtrekksliste «Første del slutter» med
  ønskedatoene og viser delene det blir; knappen sier «Del opp». Et delt
  ønske har én vurderingsrekke per del med datoene foran.
- **Bemanningen** (#1047): «Visning» (Liste/Tidslinje) og «Bemanning»
  (Foreløpige vurderinger/Alle ønsker innvilget) står i verktøylinjen ved
  «Vis»; «Grupper etter» bare i lista. Hver bryter har navnet sitt synlig
  over seg, og linjen som sier hvor mange ønsker utvalget eller filtrene
  skjuler, har «Vis alle» (#1111). «⚠️ Sårbare perioder» er et
  sammenleggbart felt over lista (åpent som standard, huskes): oppsummeringen
  i overskriften, én setning om scenarioet og «Kalenderen endres ikke.», og
  periodene som knapper med en gul eller rød prikk, datoene og tallet per
  gruppe som en liten pille (gul flate for sårbar, rød tekst og flate for
  svært sårbar, «!» ved null). Advarselen i bekreftelsen er en stille
  merknad, ikke en sperre.
- **Tidslinjen** er et rutenett med én kolonne per dag (helg og fridager
  dempet, i dag med kant) og navnene fast til venstre når den rulles
  vannrett: månedene og datoene øverst (månedsnavnet står fast ved
  navnekolonnen innenfor sin måned og skyves ut med den, som i kalenderens
  tidslinje, #1065), så én rad per stillingsgruppe med
  tallene i nivåfargen, så én rad per medarbeider. Ønskene er avrundede
  knapper over dagene (lys grønn, lys rød eller stiplet), godkjent ferie en
  pille i feriefargen med hake, ferie uten godkjenning uten hake, annet
  fravær en dempet grå pille. Et valgt ønske har aksentkant, og raden med
  vurderingen står under tidslinjen. En forklaring av fargene står under.
  Datotallene står over fridagsfeltet (helg og fridager dempet). Dager
  kalenderen ikke er hentet eller fullstendig for, er skraverte, med
  forklaringen «Kalenderen ikke fullstendig». På mobil ruller tidslinjen for
  seg uten å gjøre siden bredere, med en smalere navnekolonne.
- **I fanen Regler** (med funksjonen) står «Ferieplanlegging» (en avkrysning,
  to nedtrekkslister for statusene og et tekstfelt for teksten ved endring)
  og «Sårbar bemanning» (en tabell med navnefelt, stillingene som
  avkrysninger der en stilling i en annen gruppe er sperret med gruppens
  navn, tallfeltene for tersklene og «Fjern», og «Legg til stillingsgruppe»
  under) etter rollevekten og før «Avanserte valg».
- **I den vanlige kalenderen** er sårbar bemanning en gul (svært sårbar: rød)
  strek under datotallet i uke, måned og tidslinje, i ukevisningen også
  «Sårbar»/«Svært sårbar» med varseltrekant under datoen, og i
  dagsvisningen en linje som «Udekket» (gul for sårbar). Teksten sier
  tallene per stillingsgruppe, og hvor mange av de fraværende som har et
  ønske ingen har avgjort: «Svært sårbar bemanning: LIS 1 av 3 til stede
  (2 med ønske om fri), Overleger 3» (#1156).

## 5c. Vaktforespørsler (#1242)

Reglene står i personal.md §6.7; her er utseendet og samspillet. Koden ligger
i `src/personal/foresporsler/`, stilene i `foresporsler.css` (bare tokens).
Ingen ny hovedfane: alt står der medarbeideren alt er.

- **Statusboblen** på en egen, fremtidig, publisert ordinær vakt har en egen
  linje med «Gi bort vakten» og «Bytt vakt» (kantknapper med ikonene `giBort`
  og `bytt`). Har vakten en aktiv forespørsel, står status og «Trekk
  forespørselen» i stedet; er den en kollegas forslag om bytte, «Se
  forespørselen». Mens en selv har fri, er vakten ikke bundet (#1258): da står
  «Gi bort vakten» og «Bytt vakt» der også, og flere forslag om den samme
  vakten er «To kolleger foreslår …» med «Se forespørslene». Boblen lukkes før handlingen.
- **Bekreftelsene** er modallag. «Gi bort [Vakt 1] torsdag 14. januar?» har
  ingen felt for grunn. «Spørre (bilde) Ingrid om å bytte vakt?» har én
  setning, «Hvis Ingrid godtar, får du [Vakt 1] fredag 8. januar i stedet
  for torsdag 31. desember.», og advarslene. Primærknappen sender; Avbryt og Escape lukker.
  Har kollegaen fri, står det i den samme dialogen når hen varsles, at
  forespørselen kan besvares allerede nå, den ventede fristen, og dempet at
  egen vakt er reservert og når forespørselen faller bort; primærknappen er
  «Bekreft forespørsel». Begrenset tid står i en ramme med den gule klokken og
  overskriften «Begrenset tid til å svare». Hele datoer («mandag 11. januar
  kl. 08.00»), navnet i stedet for hun og han, og aldri hvorfor.
- **Byttemodus** (fra boblen, et drag eller planleggernes valgboble):
  `:root[data-byttemodus]`, og attributtene `data-byttekilde` og
  `data-byttemal` (`gyldig`, `ugyldig`) på vaktene i alle visningene, satt i DOM-en uten ny tegning. Mulige vakter står i full farge
  med en diskret ring, vakter av samme slag som ikke går, er dempet, alt annet
  sterkt dempet, og vakten under pekeren eller med fokus får en tydeligere
  ring. Ingen størrelser endres. Linja nederst («Bytt Vakt 1 tirsdag 19.
  januar», Avbryt) har de mulige vaktene i datoorden, også utenfor det som
  vises, med klokken og «Utsatt varsling» eller «Begrenset tid» der det
  gjelder, og forklaringen av klokkene under; et valg som ikke går, gir en
  kort beskjed uten grunn. Escape avbryter. Et klikk i kalenderen velger et
  mål og åpner aldri boblen.
- **Klokkene** (#1258, `data-byttevarsling`): på en mulig vakt der kollegaen
  varsles senere, en liten, lys urskive i hjørnet (`utsatt`); der hen får
  mindre tid enn normalt, en fylt, gul urskive (`begrenset`), som går foran.
  Ringen er den samme som på de andre mulige vaktene, og ingenting flytter seg.
  Betydningen står alltid med ord i linja, også på mobil.
- **Dra og bytt:** en medarbeider drar sin egen vakt (`data-bytt`); draget
  starter byttemodus, og et slipp på en mulig vakt åpner bekreftelsen, aldri
  et bytte. Planleggerne drar som før; valgboblen etter et slipp av egen vakt
  på en kollegas vakt av samme slag har i tillegg «Foreslå vaktbytte».
- **Merket på egne vakter** med en aktiv forespørsel er en diskret ring i
  informasjonsfargen (`data-foresporsel`), bare for den som sendte den.
- **Banneret** øverst på forsiden (`Foresporselbeskjed`, før de andre
  beskjedene) har den med nærmeste frist, og den besvares rett der (Peder
  22.12.2026): ikonet, spørsmålet («Kan du overta [Vakt 1] tirsdag 29.
  desember?», eller i et bytte profilbildet og «Alma spør om du kan ta [Vakt
  1] torsdag 31. desember i stedet for fredag 8. januar.»), det mottakeren har den dagen
  («Du har ingen andre oppgaver den dagen.»), «Svar innen …», og Avslå,
  Overta vakten (Godta bytte) og Se i kalenderen. Med flere står antallet i
  ord over («Du har tre vaktforespørsler») og «Se alle (3)» ved knappene.
  Utfallet av et svar står i banneret i ti sekunder, eller til det lukkes. Rolig aksentflate; når
  fristen er innen 12 timer, en tykkere kant og markøren for oppfølging,
  aldri rødt. Ingen ×: det forsvinner når forespørselen er besvart eller
  avsluttet.
- **Vinduet** (modallag, ark på mobil) åpnes av seg selv én gang per
  forespørsel ved inngangen til forsiden eller Personal. Med én forespørsel
  er spørsmålet vinduets tittel («Kan du overta [Vakt 1] tirsdag 29.
  desember?», «Vil du bytte vakt med (bilde) Alma?»); med flere har hvert
  kort sitt. Kortet har, i et bytte, setningen «Alma spør om du kan ta [Vakt
  1] torsdag 31. desember i stedet for fredag 8. januar.», så «Du har ingen andre oppgaver
  den dagen.» (eller «Den dagen har du også» med pillene), **Dine nærmeste
  vakter**, «Svar innen …» med klokken foran og to like store knapper, Avslå
  (rød med kryss) og Overta vakten (Godta bytte, grønn med hake), i fargene
  til godkjenningen i Ferie, så Se i kalenderen og, i fotlinjen, Bestem
  senere, som har fokus. Etter et svar står utfallet der kortet sto.
- **Vaktene og personene** (Peder 22.12.2026, `Vaktpille.tsx`): en vakt er
  en farget pille med statusens ikon og navn, som i kalenderen, overalt der
  en vakt nevnes: i vinduet, banneret, bekreftelsene, statusboblen, «Min
  plan» og bjella. Står datoen for seg (de nærmeste vaktene), er den på en
  egen linje inne i pillen med kalenderikonet («Ons 30. des»); i en setning
  står datoen etter pillen. Kollegaen i et bytte har profilbildet foran
  kortnavnet («Alma», «Alma B.» når en annen heter Alma).
- **Svarfristen** sies sett fra nå: «Svar innen kl. 14.00» i dag, «kl. 08.13
  i morgen», ellers «ca. 3 dager» (nærmeste hele antall, aldri under to). I
  e-posten og på enheten står datoen og klokkeslettet.
- **Bjella** har teksten med vakten som pille («Du har nå [Vakt 1] torsdag
  31. desember i stedet for tirsdag 12. januar.»). I et testmiljø sier
  linjen under hvem varselet gjelder («til Henrik Dahl»), siden «Vis som»
  får varslene til flere syntetiske medarbeidere.
- **Min plan** har seksjonen «Vaktforespørsler» øverst: innkommende kort,
  og de en har sendt som diskrete, stiplede rader med status og «Trekk
  forespørselen». Bytter en kan svare på mens en har fri (#1258), står etter
  de innkommende i en rolig ramme, med «Du kan svare allerede nå hvis du
  ønsker det. Svarfristen begynner først å løpe når du er tilbake på jobb.» og
  den ventede fristen i stedet for «Svar innen». Gjelder flere den samme
  vakten, står de i én ramme under «To kolleger vil bytte til seg [Vakt 1]
  tirsdag 19. januar.». I et testmiljø har systemarkitekter prøvehjelpen
  (stiplet, merket «Testmiljø») under hver.

## 6. Kontroll

Bruk de nye og reviderte A-ID-ene i akseptmatrisen og K-ID-ene i personal.md.
Prøv hele arbeidsforløpet med syntetiske medarbeidere: rollebytte,
fortid/publisert egen vakt, dags-/ukes-/måneds-/årsnavigasjon, like fornavn,
helg/helligdag i to ulike fagmiljøer, DnD med tom kilde, fullt bemanningsbehov,
to faktiske byttede datoer med merknader, avbryt og angre, rulling/berøring,
forslag → manuell endring → publisering eller avbryt, kollegas egen status
som kolliderer med kladd, samtidig endring, 24-timersgrense og trygg
tilbaketrekking. Kontroller negativt at den vanlige leseflaten aldri viser
kladd, administrativt fritak eller andre fagmiljøers data. Test også
visning med og uten profilbilde, merknad, forskjellige stillinger, bred og
smal skjerm, lyst og mørkt tema. Serverkontrollen og samtidigheten prøves mot
databasen, ikke med simulerte svar.
