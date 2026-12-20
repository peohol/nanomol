/**
 * Teksten i kalenderveiledningen for medarbeiderne (#794), del for del og steg
 * for steg. Bildene tas av `kalenderguide.ts` og har navnene her; PDF-en lages
 * med det felles oppsettet i `guidePdf.ts`. Knappenavnene står som i appen.
 */
import { DUTY_QUESTION } from '@delt/personal/catalog'
import { AKTIVITETSVISNINGER } from '../../personal/aktiviteter/visning'
import { VISNINGER } from '../../personal/kalender/visning'
import type { Del, Guide } from './guidePdf'
import { ADRESSE } from './innloggingsguideTekst'

/** Visningene med hurtigtasten, som i velgeren: «Dag (D), Uke (U), …». */
const visningene = VISNINGER.map((v) => `<b>${v.tekst}</b> (${v.tast})`).join(', ')

/** «A, B og C». */
const liste = (ord: readonly string[]) => (ord.length > 1 ? `${ord.slice(0, -1).join(', ')} og ${ord.at(-1)}` : (ord[0] ?? ''))

/** Hurtigtastene for visningene, fra de samme listene som velgerne: «D, U, M og L». */
const taster = (v: readonly { tast: string }[]) => liste(v.map((x) => x.tast))

/**
 * Delen om kalenderabonnementet (#993, docs/personal-kalenderabonnement.md),
 * slått på i OUS Klinisk farmakologi 16.12.2026. Knappenavnene er som i
 * `Abonnement.tsx`.
 */
const ABONNEMENTSDEL: Del = {
  tittel: 'Se kalenderen i Outlook eller på mobilen',
  ingress:
    'Du kan få dine egne vakter, statuser og aktivitetene som gjelder deg, inn i Outlook, Google Kalender eller Apple Kalender. Kalenderappen henter dem selv, og Nanomol er fortsatt stedet du endrer noe.',
  steg: [
    { tekst: 'Trykk <b>Abonner på kalender</b> under filtrene i kalenderen, eller nederst i <b>Min plan</b>.', bilde: 'abonnement-1-knapp' },
    {
      tekst: 'Velg hva du vil ha med: <b>Mine vakter</b>, <b>Mine øvrige statuser</b> og <b>Felles aktiviteter som gjelder meg</b>. Under <b>Tilpass statuser</b> kan du velge bort enkeltstatuser, eller ta med «Ønske om fri».',
      bilde: 'abonnement-2-valg',
    },
    { tekst: 'Trykk <b>Opprett abonnement</b>, og så <b>Kopier</b>. Lenken vises bare denne ene gangen.', bilde: 'abonnement-3-lenke' },
    {
      tekst: 'I Outlook på nett (outlook.office.com): åpne Kalender, velg <b>Legg til kalender</b> og <b>Abonner fra nettet</b>, lim inn lenken og bekreft. Da kommer den også i Outlook på PC-en, som selv kan være sperret for å legge den til.',
      tips: 'Vinduet har også veiledning for Google og Apple. På iPhone kan du trykke <b>Åpne i kalenderappen</b>.',
    },
  ],
  merk: [
    'Lenken er personlig: alle som har den, kan se det som står i abonnementet. Del den ikke.',
    'Det kan ta flere timer før endringer vises i kalenderappen. Sjekk alltid Nanomol ved endringer på kort varsel.',
    'Vil du endre hva som er med, åpne vinduet igjen og lagre; lenken er den samme. <b>Lag ny lenke</b> og <b>Avslutt abonnementet</b> stopper den gamle lenken med en gang.',
  ],
}

const deler: Del[] = [
  {
    tittel: 'Finn fram i kalenderen og aktivitetene',
    ingress: 'Kalenderen har tre faner: Kalender, Min plan og Aktiviteter. Du åpner den fra forsiden eller fra menyen.',
    steg: [
      {
        tekst: 'Trykk <b>Gå til kalenderen</b> i «Dagen i dag» på forsiden. Kalenderen åpner på dagen du ser der.',
        bilde: 'navigere-1-forside',
        tips: 'Du finner den også i menyen øverst til venstre, under <b>Personal</b> → <b>Kalender</b>.',
      },
      {
        tekst: `Velg hvor mye du vil se: ${visningene}. Bokstaven i parentes er hurtigtasten på PC.`,
        bilde: 'navigere-2-visning',
        tips: 'Din egen rad står øverst og er fremhevet, så du finner deg selv raskt.',
      },
      {
        tekst: 'Pilene blar til forrige og neste dag, uke, måned eller år. <b>I dag</b> (tasten T) tar deg tilbake til dagens dato.',
        bilde: 'navigere-3-piler',
      },
      {
        tekst: 'I <b>Måned</b> åpner du en dag ved å trykke på datotallet, og en uke ved å trykke på ukenummeret til venstre.',
        bilde: 'navigere-4-maned',
      },
      {
        tekst: 'I <b>Tidslinje</b> står navnene fast til venstre mens du ruller sidelengs, bakover og fremover over årsskiftet. Velg år med pilene over og trykk en måned for å gå dit.',
        bilde: 'navigere-5-ar',
        tips: 'Dra i datoradene øverst: sidelengs blar, ned zoomer inn og opp zoomer ut. Dra sidelengs i navnene for høyere eller lavere rader.',
      },
      {
        tekst: 'Knappen med hjørnepilene (tasten F) gir <b>fullsidevisning</b>: kalenderen fyller hele vinduet, og filtrene ligger under <b>Filtre og valg</b>. <b>Avslutt</b> eller Esc går tilbake.',
        bilde: 'navigere-8-fullside',
      },
      {
        tekst: '<b>Min plan</b> viser det du har foran deg, uke for uke: dine vakter, dine øvrige statuser og aktivitetene som gjelder deg. Kryss av for <b>Bare vakter</b> for å se bare vaktene.',
        bilde: 'navigere-6-mine',
      },
      {
        tekst: '<b>Aktiviteter</b> viser møter, sosiale aktiviteter, påminnelser og informasjon for fagmiljøet, dag for dag. Velg <b>Uke</b>, <b>4 uker</b> eller <b>År</b>, og bla med pilene og <b>I dag</b> som i kalenderen.',
        bilde: 'navigere-7-aktiviteter',
      },
    ],
    merk: [
      'På mobilen har kalenderen visningene <b>Dag</b>, <b>Måned</b> og <b>Tidslinje</b>. Filtrene, angrepilen, <b>Velg flere</b> og <b>Grupper etter</b> ligger samlet under <b>Filtre og valg</b>.',
    ],
  },
  {
    tittel: 'Tilpass det du ser',
    ingress: 'Valgene under endrer bare hva du ser, aldri planen. De lagres på kontoen din og følger deg til andre maskiner.',
    steg: [
      {
        tekst: 'Trykk <b>Fremhev</b> og kryss av for statusene du vil se tydelig, for eksempel Vakt 1 og Vakt 2. Resten tones ned.',
        bilde: 'filter-1-fremhev',
        tips: '<b>Nullstill</b> øverst i menyen viser alt som vanlig igjen.',
      },
      { tekst: 'Med Vakt 1 og Vakt 2 fremhevet ser du raskt hvem som har vakt hvilken dag.', bilde: 'filter-2-fremhevet' },
      {
        tekst: 'Under <b>Alle medarbeidere</b> skjuler du kolleger du ikke trenger å se. <b>Vis alle</b> og <b>Skjul alle</b> står øverst.',
        bilde: 'filter-3-medarbeidere',
      },
      {
        tekst: '<b>Helg</b> viser eller skjuler lørdager, søndager og helligdager. Øyet viser om de vises.',
        bilde: 'filter-4-helg',
      },
      {
        tekst: 'I <b>Dag</b> velger du om kollegene grupperes etter <b>Tilstedeværelse</b> eller <b>Stilling</b>, og hva de sorteres etter innenfor gruppene.',
        bilde: 'filter-5-dag',
      },
      {
        tekst: 'I <b>Aktiviteter</b> velger du kategori. Øyeknappene <b>Gjentakende</b> og <b>Enkeltstående</b> skjuler eller viser hver av dem.',
        bilde: 'filter-6-aktiviteter',
      },
    ],
  },
  {
    tittel: 'Legg til, endre og slett statuser og aktiviteter',
    ingress:
      'Du registrerer dine egne statuser, som hjemmekontor, avspasering eller ønske om fri. Andres statuser kan du se, men ikke endre. Vaktene og Referent fordeles av vaktplanansvarlig.',
    steg: [
      {
        tekst: 'Trykk på din egen rute den dagen det gjelder, og velg statusen i menyen. Den lagres med en gang.',
        bilde: 'status-1-velg',
        tips: 'På mobilen åpnes menyen nederst på skjermen. Dra den ned for å lukke den.',
      },
      {
        tekst: 'Vil du endre den, trykker du på ruten igjen og velger en annen status. Slå av <b>Hele dagen</b> for å oppgi et klokkeslett, og trykk <b>Merknad</b> for å skrive en kort tekst.',
        bilde: 'status-2-merknad',
        tips: 'Skriv aldri hvorfor du er borte, bare det kollegene trenger for å planlegge. <b>i</b> øverst til høyre viser hvem som la inn statusen, og når. Pilen ved datoen åpner dagen.',
      },
      {
        tekst: '<b>Flytt</b> i den samme menyen flytter statusen: trykk så på dagen den skal til. <b>Slett</b> fjerner den. Angrepilen over kalenderen (Ctrl+Z) setter det tilbake.',
        bilde: 'status-3-slett',
        tips: 'Med musen kan du også dra statusen til en annen dag. På mobilen holder du fingeren på den til den løfter seg.',
      },
      {
        tekst: `Velger du <b>Møte</b>, spør kalenderen «${DUTY_QUESTION}». Svaret sier om du kan få vakt den dagen, og vaktfordelingen tar hensyn til det.`,
        bilde: 'status-6-mote',
      },
      {
        tekst: 'En dag kan ha flere statuser, for eksempel Møte og Forskning. Trykk på ruten og så <b>Legg til status</b> øverst i menyen. Menyen viser bare statusene som kan stå sammen med dem du har, og du velger øverst hvilken av dagens statuser du vil endre.',
        bilde: 'status-7-flere',
        tips: 'Ferie, Borte, Avspasering og Ønske om fri står alltid alene den dagen.',
      },
      {
        tekst: 'I <b>Måned</b> legger du til en status med plusstegnet som kommer fram når du holder pekeren over en dato. Plusstegnet med kalenderen ved siden av lager en ny aktivitet den dagen.',
        bilde: 'status-4-pluss',
      },
      {
        tekst: 'Flere dager på en gang: trykk <b>Velg flere</b>, merk dagene (Shift-klikk merker alt imellom), og velg status under <b>Sett status</b>, her <b>Ønske om fri</b>.',
        bilde: 'status-5-flere',
        tips: 'På mobilen holder du fingeren på den siste dagen for å merke alt imellom.',
      },
      {
        tekst: 'Ny aktivitet: åpne <b>Aktiviteter</b> og trykk <b>Ny aktivitet</b>. Fyll inn tittel, dato, eventuelt klokkeslett og kategori, og trykk <b>Lagre</b>.',
        bilde: 'aktivitet-1-ny',
      },
      {
        tekst: 'Aktivitetene står i Aktiviteter, i kalenderen og på forsiden. Trykk på en aktivitet, her en kollegas fagmøte, for å se detaljene.',
        bilde: 'aktivitet-2-kalender',
        tips: 'Gir en aktivitet deg en status, for eksempel Møte, tar <b>Slå av for meg</b> i aktiviteten den bort for deg. Endrer du statusen, for eksempel svaret på vaktspørsmålet, står den slik du satte den.',
      },
      {
        tekst: 'Aktiviteter du har laget selv, endrer eller sletter du i det samme vinduet med <b>Lagre</b> eller <b>Slett</b>. Du kan også dra dem til en annen dag i kalenderen.',
        bilde: 'aktivitet-3-endre',
        tips: 'Andres aktiviteter kan du bare lese. Gjelder aktiviteten bare deg, kan den gi deg en status under <b>Gir status</b>.',
      },
    ],
  },
  {
    tittel: 'Perioder: flere dager i én status',
    ingress:
      'Er du borte, på ferie eller kurs i flere dager, legger du det inn som én periode. Perioden vises som én sammenhengende stripe og endres eller fjernes samlet.',
    steg: [
      {
        tekst: 'Trykk på din rute den første dagen, og velg <b>Periode</b> øverst i menyen. Fyll inn <b>Til og med</b>, velg statusen og trykk <b>Lagre periode</b>.',
        bilde: 'periode-1-ny',
        tips: '<b>Ubestemt tid</b> lar perioden stå til du avslutter den. <b>Gjenta perioden</b> gir for eksempel en uke annenhver uke.',
      },
      {
        tekst: 'Perioden står som én stripe over dagene, også over helgen, med siste dag til høyre når slutten ikke synes.',
        bilde: 'periode-2-stripe',
      },
      {
        tekst: 'Trykker du på en dag i perioden, spør kalenderen hva du vil redigere: <b>Hele perioden</b> eller <b>Bare denne dagen</b>.',
        bilde: 'periode-3-hva',
      },
      {
        tekst: 'I <b>Hele perioden</b> endrer du datoene eller statusen for hele perioden og trykker <b>Lagre periode</b>. <b>Fjern perioden</b> tar den bort, og <b>Avslutt …</b> avslutter den fra dagen du trykket på. <b>Flytt</b> flytter hele perioden.',
        bilde: 'periode-4-hele',
        tips: 'Har noen av dagene en annen status fra før, spør kalenderen om den skal erstattes eller beholdes.',
      },
      {
        tekst: 'I <b>Tidslinje</b> kan du med musen dra en periode til andre datoer, dra i endene for å gjøre den lengre eller kortere, og dra over tomme dager for å lage en ny.',
        bilde: 'periode-5-tidslinje',
      },
    ],
    merk: [
      'Har du en publisert vakt i perioden, sier kalenderen hvilken dag det gjelder. <b>Lagre uten denne dagen</b> lagrer perioden for de andre dagene, og vakten står. Snakk med vaktplanansvarlig om du trenger den dagen fri.',
    ],
  },
  {
    tittel: 'Ferie: ønske om fri og godkjenning',
    ingress:
      'Ferie søker du om ved å legge inn <b>Ønske om fri</b> på dagene. Den ferieansvarlige behandler ønskene, og du får svaret i Nanomol.',
    steg: [
      {
        tekst: 'Legg inn <b>Ønske om fri</b> på dagene du vil ha fri, med <b>Velg flere</b> eller som en <b>Periode</b> når det er mange dager. Ønsket står i kalenderen til det er behandlet.',
        bilde: 'ferie-1-onske',
      },
      {
        tekst: 'Når ønsket er behandlet, står svaret øverst på forsiden, med datoene. Har du slått på varsler, får du også et varsel. <b>Vis i kalenderen</b> går til dagene, og krysset lukker beskjeden.',
        bilde: 'ferie-2-beskjed',
      },
      {
        tekst: 'De godkjente dagene blir <b>Ferie</b> med en hake. Dager som ikke ble godkjent, er merket <b>Ikke godkjent</b>, og en status du hadde der før, kommer tilbake.',
        bilde: 'ferie-3-godkjent',
      },
    ],
    merk: [
      'Kalenderen spør før du endrer eller sletter godkjent ferie. Du må da selv informere leder og sørge for at endringen også registreres i GAT.',
    ],
  },
  {
    tittel: 'Gjentakende statuser og aktiviteter',
    ingress: 'Har du for eksempel hjemmekontor hver onsdag, legger du det inn én gang og lar det gjenta seg.',
    steg: [
      {
        tekst: 'Legg inn statusen den første dagen. Velg så i feltet med pilene i ring, for eksempel <b>Hver uke på onsdag</b>.',
        bilde: 'gjentakelse-1-velg',
        tips: '<b>Tilpasset …</b> gir annenhver uke, bestemte ukedager og en sluttdato eller et antall ganger. Gjentakelser hopper over helligdager og andre fridager; kryss av for <b>Også på fridager</b> der om du vil ha dem med.',
      },
      { tekst: 'Statusen står nå hver onsdag framover.', bilde: 'gjentakelse-2-serien' },
      {
        tekst: 'Endrer eller sletter du en av dagene, spør kalenderen om endringen gjelder <b>Bare denne dagen</b>, <b>Denne og alle fremtidige</b> eller <b>Hele gjentakelsen</b>.',
        bilde: 'gjentakelse-3-omfang',
      },
      {
        tekst: '<b>Gjentakelser</b> over kalenderen viser alle dine gjentakende statuser. <b>Åpne</b> går rett til dagen.',
        bilde: 'gjentakelse-4-liste',
      },
      {
        tekst: 'Velg <b>Gjentas ikke</b> i feltet, så <b>Denne og alle fremtidige</b>, og trykk <b>Lagre</b>. Gjentakelsen stopper; dagene som har vært, står.',
        bilde: 'gjentakelse-5-stopp',
      },
      {
        tekst: 'En aktivitet gjentas på samme måte: velg i feltet <b>Gjenta</b> når du lager eller endrer den.',
        bilde: 'gjentakelse-6-aktivitet',
      },
    ],
  },
  ABONNEMENTSDEL,
  {
    tittel: 'Slå på varsler',
    ingress:
      'Nanomol kan si fra når planen din endres, og minne deg på vakter og oppgaver. Varslene gjelder den enheten du slår dem på, så gjør det på både PC-en og mobilen om du vil ha dem begge steder.',
    steg: [
      { tekst: 'Åpne fanen <b>Min plan</b> og bla ned til <b>Varsler på denne enheten</b>.', bilde: 'varsler-1-mine' },
      {
        tekst: 'Slå på <b>Varsle meg om endringer i planen min</b>. Nettleseren spør om Nanomol kan vise varsler: svar <b>Tillat</b>.',
        bilde: 'varsler-2-endringer',
        tips: 'Står det at varsler er blokkert, må du tillate dem for siden i nettleserens innstillinger.',
      },
      {
        tekst: 'Slå på <b>Send meg påminnelser om vakter og oppgaver</b>, og velg for hver oppgave når du vil bli minnet på den.',
        bilde: 'varsler-3-paaminnelser',
      },
    ],
    merk: [
      `På iPhone må Nanomol først legges på Hjem-skjermen: åpne <b>${ADRESSE.mobil}</b> i Safari, trykk Del → <b>Legg til på Hjem-skjerm</b>, og slå på varslene i appen du åpner derfra.`,
      'Varslene viser bare «Du har et nytt varsel». Selve endringen ser du når du åpner kalenderen.',
    ],
  },
  {
    tittel: 'Tilpass forsiden',
    ingress: 'Forsiden viser «Dagen i dag», «Ukens aktiviteter» og panelene du velger, som Dagens møter.',
    steg: [
      {
        tekst: 'Pilene ved datoen i <b>Dagen i dag</b> viser hvem som er på jobb andre dager.',
        bilde: 'forside-1-dagen',
      },
      {
        tekst: '<b>Ukens aktiviteter</b> viser det som skjer denne uken og gjelder deg: vaktene dine, de andre statusene dine og aktivitetene. Trykk på en rad for detaljene, og på datoen for å åpne dagen i kalenderen.',
        bilde: 'forside-1b-uken',
        tips: 'Pilene blar til forrige og neste uke, og <b>Min plan</b> nederst viser resten av planen din.',
      },
      {
        tekst: 'Hold pekeren over et panel. Dra i <b>⋯</b> øverst på kortet for å flytte panelet, også over i den andre kolonnen. <b>×</b> i hjørnet tar panelet bort.',
        bilde: 'forside-2-flytt',
        tips: 'På mobil og nettbrett står ⋯ og × alltid fremme.',
      },
      {
        tekst: 'Trykk <b>+</b> under panelene og velg panelet du vil legge til.',
        bilde: 'forside-3-legg-til',
        tips: '<b>Gjenopprett standard</b> i den samme menyen setter forsiden tilbake slik den var.',
      },
      { tekst: 'Det nye panelet legges nederst i den korteste kolonnen. Dra det dit du vil ha det.', bilde: 'forside-4-resultat' },
    ],
  },
]

export const GUIDE: Guide = {
  tittel: 'Slik bruker du personalkalenderen',
  undertittel: 'Kalenderen, statuser og perioder, ferie, aktivitetene, gjentakelser, kalenderabonnementet, varsler og forsiden i Nanomol',
  adresse: ADRESSE,
  innledning: [
    'Personalkalenderen viser hvem som er på jobb, hvem som har vakt og hva som skjer i fagmiljøet. Du registrerer dine egne statuser, som hjemmekontor eller ønske om fri, og ser kollegenes.',
    'Bildene viser testbrukeren <b>Testo Testesen</b> og oppdiktede kolleger. Du ser ditt eget navn og fagmiljø.',
  ],
  bokser: [
    {
      tittel: 'Kort fortalt',
      punkter: [
        'Du endrer bare dine egne statuser. Alt lagres med en gang, og angrepilen (Ctrl+Z) setter det tilbake.',
        'Vaktene og Referent fordeles av vaktplanansvarlig, og ferie godkjennes av den ferieansvarlige.',
        'Skriv aldri fraværsgrunn, diagnoser eller annet personlig i merknadene.',
      ],
    },
  ],
  deler,
  plasserPerSide: 4,
  avslutning: {
    tittel: 'Godt å vite',
    punkter: [
      `Hurtigtaster i kalenderen på PC: ${taster(VISNINGER)} bytter visning, T går til i dag, Alt+pil til venstre eller høyre blar, F gir fullsidevisning, Ctrl+Z angrer og Ctrl+Y gjør om. Piltastene flytter mellom rutene, Enter åpner en rute og Esc lukker.`,
      `I Aktiviteter bytter ${taster(AKTIVITETSVISNINGER)} visning, og T og Alt+pil virker som i kalenderen.`,
      'I Tidslinje holder du mellomrom nede og drar for å flytte deg rundt.',
      'Er du nyansatt, står det øverst i kalenderen og på forsiden når du begynner, og du finner deg selv i kalenderen med «Ikke begynt» fram til da.',
      'Ser du noe som er feil i planen, si fra til vaktplanansvarlig.',
    ],
  },
}
