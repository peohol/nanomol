/**
 * Handlingene agentene har i kurateringsgrenene og for fagsidene og laboratoriene (`docs/kurateringsgrener.md`),
 * med beskrivelsen og formen på argumentene. Det samme settet tilbys over
 * HTTP (`/api/kuratering`) og som MCP-verktøy (`/api/kuratering-mcp`), og
 * databasen (`public.kuratering_agent`) kontrollerer rollene og statusene.
 */

type Skjema = Record<string, unknown>

/** Formen på `klient_id` i `kommenter`, `lukk_kommentar` og `gjenapne_kommentar`; den samme står i databasen (`kuratering.kommentarer`). */
export const KLIENT_ID = '^[A-Za-z0-9._:-]{8,100}$'

const tekst = (beskrivelse: string, maks?: number): Skjema => ({ type: 'string', description: beskrivelse, ...(maks ? { maxLength: maks } : {}) })
const heltall = (beskrivelse: string): Skjema => ({ type: 'integer', minimum: 0, description: beskrivelse })
const gren = tekst('ID-en til kurateringsgrenen')
const klientId = (beskrivelse: string): Skjema => ({ type: 'string', pattern: KLIENT_ID, description: beskrivelse })
const KLIENT_ID_LUKKING = 'ID du velger før det første forsøket, som «<gren>-r<revisjon>-<nr>»; bruk den samme når du prøver igjen'
const objekt = (egenskaper: Record<string, Skjema>, pakrevd: string[] = []): Skjema => ({
  type: 'object',
  properties: egenskaper,
  required: pakrevd,
  additionalProperties: false,
})

export interface Agenthandling {
  navn: string
  beskrivelse: string
  argumenter: Skjema
  /** Bare leser, endrer ingenting. */
  leser?: boolean
}

export const AGENTHANDLINGER: readonly Agenthandling[] = [
  {
    navn: 'oversikt',
    beskrivelse:
      'Grenene agenten kan se: kuratoren sine egne, kontrolløren alle aktive. Status, revisjon og om de venter på kontroll. Ingen fagtekst. Kontrolløren leser instruksen med verktøyet instruks før dette, i hver kjøring, og følger den.',
    argumenter: objekt({ stoff: tekst('Bare grenen for denne fagsiden (nøkkelen)'), alle: { type: 'boolean', description: 'Også avsluttede grener' } }),
    leser: true,
  },
  {
    navn: 'les',
    beskrivelse:
      'Hele grenen: revisjonen (tilstanden, prøvepubliseringen og forhåndsvisningen av siden slik den ville blitt publisert), grunnversjonen den bygger på, vurderingene, hendelsene og dokumentene. Når grenen er avsluttet, slettes tilstanden og forhåndsvisningen i mellomrevisjonene (`teknisk.tilstand_fjernet` har datoen); tilstanden i den siste revisjonen og i de som er vurdert eller sendt til kontroll, står. I en publisert gren slettes også forhåndsvisningen i dem (`teknisk.forhandsvisning_fjernet`): siden står da som versjonen `publisert_versjon`. En avsluttet gren er arkivert etter noen døgn; svaret er det samme. Svaret er stort og tungt å hente: les det én gang og se på flere deler av det samme svaret, og hent det på nytt bare når status viser en endring.',
    argumenter: objekt({ gren, revisjon: heltall('En bestemt revisjon; den siste når den ikke oppgis') }, ['gren']),
    leser: true,
  },
  {
    navn: 'status',
    beskrivelse: 'Den lille statusen til en gren: status, revisjon, kontrollrunde, hva kuratoren holder på med, antallet åpne sperrende tråder, `endring`, som øker ved hver revisjon, kommentar, dokument og vurdering, og om siden er publisert på nytt etter grunnversjonen (`konflikt`). Ingen fagtekst; lett for databasen, så bruk denne for å se om noe er nytt.',
    argumenter: objekt({ gren }, ['gren']),
    leser: true,
  },
  {
    navn: 'les_dokument',
    beskrivelse: 'Et arbeidsdokument i grenen (evidensjournal, dekningsmatrise, blindprotokoll, selvtest, kildeplan eller notat), den siste versjonen eller en bestemt. I en avsluttet gren er innholdet i de eldre versjonene slettet (`innhold: null`, med `innhold_fjernet` og grunnen); den siste versjonen står.',
    argumenter: objekt(
      { gren, art: { type: 'string', enum: ['kildeplan', 'evidensjournal', 'dekningsmatrise', 'blindprotokoll', 'selvtest', 'notat'] }, versjon: heltall('Versjonen') },
      ['gren', 'art'],
    ),
    leser: true,
  },
  {
    navn: 'vurder',
    beskrivelse:
      'Den faglige vurderingen av nøyaktig én revisjon av en gren som er klar til kontroll: «godkjent» eller «endringer», med begrunnelsen. Bare kontrolløren, og aldri for en gren agenten selv kuraterer. En ny kontrollrunde kan ha samme revisjon som den forrige; da gjelder den siste vurderingen. Send runde fra les, så et kall fra en eldre runde aldri lander i en ny. Et nytt forsøk med de samme argumentene etter at vurderingen er lagret, svarer alt_lagret: true; en annen vurdering av en revisjon som alt er vurdert, avvises.',
    argumenter: objekt(
      {
        gren,
        revisjon: heltall('Revisjonen som er vurdert; må være den siste'),
        runde: heltall('Kontrollrunden som er vurdert (runde i les eller status); et kall fra en annen runde avvises'),
        beslutning: { type: 'string', enum: ['godkjent', 'endringer'] },
        begrunnelse: tekst('Hva som er kontrollert, og hva som må rettes', 4000),
      },
      ['gren', 'revisjon', 'runde', 'beslutning', 'begrunnelse'],
    ),
  },
  {
    navn: 'kommentarer',
    beskrivelse:
      'Kommentartrådene i grenen, sperrende og åpne først: hva hver er festet til (kort, felt, seksjon, referanse, kilde eller dokument), status, om den venter på kuratoren, og kommentarene.',
    argumenter: objekt({ gren, apne: { type: 'boolean', description: 'Bare de åpne trådene' } }, ['gren']),
    leser: true,
  },
  {
    navn: 'kommenter',
    beskrivelse:
      'En ny tråd festet til noe konkret i grenen, eller et svar i en tråd (svar_pa). En sperrende tråd hindrer godkjenning og publisering til den som åpnet den lukker den; bare kontrolløren åpner sperrende tråder. Kuratoren må svare i hver åpen sperrende tråd før neste kontrollrunde. Kommentaren er lagret når svaret har lagret: true og id, og ikke når svaret er en feil. Uten svar kan den likevel være lagret: se i kommentarer, eller prøv igjen med samme klient_id. Med klient_id lagres den nøyaktig én gang: et nytt forsøk med de samme argumentene og samme klient_id svarer alt_lagret: true. Kommentaren er et internt arbeidsnotat i Nanomol og sendes ikke videre.',
    argumenter: objekt(
      {
        gren,
        tekst: tekst('Kommentaren', 10000),
        art: { type: 'string', enum: ['merknad', 'sperrende'], description: 'Bare for en ny tråd; merknad når den ikke oppgis' },
        anker: objekt({
          objekt: tekst('ID-en til kortet eller siden'),
          felt: tekst('Feltet i kortet, som «Tekst» eller «Mål»', 200),
          seksjon: tekst('Panelet, som «dosering»', 200),
          referanse: tekst('ID-en til referansen'),
          kilde: tekst('Bivirkningskilden (nøkkelen) eller en annen kilde', 200),
          dokument: { type: 'string', enum: ['kildeplan', 'evidensjournal', 'dekningsmatrise', 'blindprotokoll', 'selvtest', 'notat'] },
        }),
        svar_pa: tekst('En kommentar i tråden som besvares'),
        klient_id: klientId('Valgfri ID du velger før det første forsøket, som «<gren>-r<revisjon>-<nr>»; bruk den samme når du prøver igjen'),
      },
      ['gren', 'tekst'],
    ),
  },
  {
    navn: 'lukk_kommentar',
    beskrivelse:
      'Lukker en tråd. En sperrende tråd lukkes bare av den som åpnet den, når rettingen er kontrollert. Med klient_id lagres lukkingen nøyaktig én gang: et nytt forsøk med de samme argumentene og samme klient_id svarer alt_lagret: true, også om tråden er åpnet igjen siden.',
    argumenter: objekt(
      { gren, kommentar: tekst('En kommentar i tråden'), tekst: tekst('Hva som er kontrollert', 10000), klient_id: klientId(KLIENT_ID_LUKKING) },
      ['gren', 'kommentar', 'klient_id'],
    ),
  },
  {
    navn: 'gjenapne_kommentar',
    beskrivelse:
      'Åpner en lukket tråd igjen. Bare kontrolløren. Med klient_id lagres det nøyaktig én gang: et nytt forsøk med de samme argumentene og samme klient_id svarer alt_lagret: true, også om tråden er lukket igjen siden.',
    argumenter: objekt(
      { gren, kommentar: tekst('En kommentar i tråden'), tekst: tekst('Hvorfor', 10000), klient_id: klientId(KLIENT_ID_LUKKING) },
      ['gren', 'kommentar', 'tekst', 'klient_id'],
    ),
  },
  {
    navn: 'apne',
    beskrivelse: 'Åpner en ny kurateringsgren for en publisert fagside. Bare kuratoren. En de novo-gren starter i blindfasen.',
    argumenter: objekt(
      { stoff: tekst('Nøkkelen til fagsiden'), formaal: tekst('Hva kurateringen skal gjøre', 500), art: { type: 'string', enum: ['kuratering', 'de_novo'] } },
      ['stoff', 'formaal'],
    ),
  },
  {
    navn: 'skriv',
    beskrivelse:
      'Lagrer endringer i grenen som en ny revisjon, og prøvepubliserer den. Endringene: sett, ny, fjern, tilbakestill, bivirkninger og rapport (docs/kurateringsgrener.md).',
    argumenter: objekt(
      {
        gren,
        forventet_revisjon: heltall('Revisjonen grenen står på nå'),
        endringer: { type: 'array', minItems: 1, maxItems: 500, items: { type: 'object' } },
        melding: tekst('Kort om hva revisjonen gjør', 1000),
      },
      ['gren', 'forventet_revisjon', 'endringer'],
    ),
  },
  {
    navn: 'aktivitet',
    beskrivelse: 'Melder hva kuratoren arbeider med nå, så de som følger grenen ser det.',
    argumenter: objekt({ gren, tekst: tekst('Hva', 300), seksjon: tekst('Panelet'), objekt: tekst('Kortet') }, ['gren', 'tekst']),
  },
  {
    navn: 'dokument',
    beskrivelse: 'Lagrer en ny versjon av et arbeidsdokument i grenen.',
    argumenter: objekt(
      {
        gren,
        art: { type: 'string', enum: ['kildeplan', 'evidensjournal', 'dekningsmatrise', 'blindprotokoll', 'selvtest', 'notat'] },
        innhold: { type: 'object' },
      },
      ['gren', 'art', 'innhold'],
    ),
  },
  {
    navn: 'avslutt_blindfase',
    beskrivelse: 'Avslutter blindfasen i en de novo-gren, når blindprotokollen og evidensjournalen er lagret.',
    argumenter: objekt({ gren }, ['gren']),
  },
  {
    navn: 'til_kontroll',
    beskrivelse:
      'Sender den siste revisjonen til faglig kontroll. Krever bestått prøvepublisering, en rapport som stemmer, dokumentene, og at kuratoren har svart i hver sperrende tråd som venter på den. Etter «endringer» kan den samme revisjonen sendes til en ny runde uten endringer når det ikke er noe å rette, men først når kuratoren har svart på vurderingen (et svar i en tråd eller en merknad etter den); hendelsen får da uten_endringer. Et nytt forsøk mens grenen alt er til kontroll med revisjonen, svarer alt_lagret: true.',
    argumenter: objekt({ gren, revisjon: heltall('Revisjonen') }, ['gren', 'revisjon']),
  },
  {
    navn: 'trekk_fra_kontroll',
    beskrivelse: 'Trekker grenen tilbake fra kontroll før den er vurdert.',
    argumenter: objekt({ gren }, ['gren']),
  },
  {
    navn: 'oppdater_grunnlag',
    beskrivelse: 'Flytter grenen til den siste versjonen av fagsiden, og sier hvilke av objektene den endrer som er publisert på nytt.',
    argumenter: objekt({ gren }, ['gren']),
  },
  {
    navn: 'publiser',
    beskrivelse:
      'Publiserer en godkjent gren samlet. Bare kuratoren av grenen, og bare når siste revisjon er godkjent av en annen. Et nytt forsøk etter at grenen er publisert, svarer alt_lagret: true.',
    argumenter: objekt({ gren, revisjon: heltall('Revisjonen som er godkjent') }, ['gren', 'revisjon']),
  },
  {
    navn: 'fagsider',
    beskrivelse:
      'Alle fagsidene i stoffregisteret, uten fagtekst: nøkkelen, navnet, om den er publisert, statusen (aktiv, arkivert eller papirkurv), antallet kort, kategoriene og koblingen til FEST (fest: koblet, koblet_uten_preparater, ingen_i_fest, trenger_vurdering eller ikke_vurdert). Og kategoriene en ny fagside kan legges i. Aliasene står i stoffregisterfilen i repoet (src/data/stoffregister.json).',
    argumenter: objekt({}),
    leser: true,
  },
  {
    navn: 'ny_fagside',
    beskrivelse:
      'Lager en fagside uten faginnhold, publiserer den og legger den i en kategori, som «Ny fagside» i appen, og kobler den til FEST når fest oppgis (slå opp med sok_virkestoff først). Bare kuratoren. En side med nøkkelen som bare finnes som utkast, publiseres, og en arkivert hentes fram; en slettet side avvises. Et nytt forsøk når siden alt er publisert og aktiv, svarer alt_lagret: true og endrer ingenting, heller ikke kategorien. Endringen føres i endringsloggen på agenten. Faginnholdet kommer senere, i en kurateringsgren.',
    argumenter: objekt(
      {
        navn: tekst('Navnet på fagsiden, som «Lakosamid»', 200),
        nokkel: tekst('Nøkkelen (små bokstaver a–z, tall og bindestreker); den navnet gir, når den ikke oppgis', 200),
        kategori: tekst('Kategorien slik fagsider viser den, som «Antiepileptika» eller «Antidepressiver / SSRI»; uten står siden under «Andre stoffer»', 200),
        oppsummering: tekst('Kort om hvorfor siden lages, til endringsloggen', 500),
        fest: {
          type: 'object',
          description:
            'Koblingen til FEST, som følger med i den samme endringen: fest_id (én eller flere ID-er fra sok_virkestoff, moderstoffet og ikke saltet) eller, når ingen oppføring passer, status (ingen_i_fest eller trenger_vurdering) med en kort begrunnelse. En side som alt har en annen kobling, avvises; et nytt forsøk med den samme endrer ingenting.',
          properties: {
            fest_id: { anyOf: [{ type: 'string' }, { type: 'array', items: { type: 'string' }, minItems: 1, maxItems: 10 }] },
            status: { type: 'string', enum: ['ingen_i_fest', 'trenger_vurdering'] },
            begrunnelse: tekst('Hvorfor siden ikke kobles nå', 1000),
          },
          additionalProperties: false,
        },
      },
      ['navn'],
    ),
  },
  {
    navn: 'sok_virkestoff',
    beskrivelse:
      'Slår opp virkestoff i FEST-kopien, på norsk eller engelsk navn eller på FEST-ID: ID-en, navnene, om det er utgått, moderstoffet til et salt eller en ester og saltene til et moderstoff, antallet preparater og noen preparatnavn, og når FEST-kopien sist ble kontrollert. Brukes før ny_fagside og før kurateringen, for å koble siden til FEST.',
    argumenter: objekt({
      sok: { anyOf: [tekst('Søkeordet (2–200 tegn)', 200), { type: 'array', items: { type: 'string', maxLength: 200 }, minItems: 1, maxItems: 10 }] },
      fest_id: { anyOf: [tekst('FEST-ID-en, som ID_…'), { type: 'array', items: { type: 'string' }, minItems: 1, maxItems: 20 }] },
      antall: { type: 'integer', minimum: 1, maximum: 50, description: 'Høyst så mange treff (20 når det ikke oppgis)' },
      med_utgatte: { type: 'boolean', description: 'Også utgåtte virkestoff' },
    }),
    leser: true,
  },
  {
    navn: 'laboratorieanalyser',
    beskrivelse:
      'Laboratoriene i Farmakologiportalen, eller analysene ved ett av dem (laboratorium er ID-en i portalen, som 76), fra den nattlige synkroniseringen: hver analyse med kode, status, prøvemateriale og komponenten (ID, navn og CAS-nummer). Som standard bare de aktive og synlige analysene, som appen viser; alle: true tar også med de inaktive, avviklede og dem under utprøving.',
    argumenter: objekt({
      laboratorium: tekst('ID-en til laboratoriet i Farmakologiportalen; uten gis listen over laboratoriene', 12),
      alle: { type: 'boolean', description: 'Også analysene som ikke er aktive og synlige' },
    }),
    leser: true,
  },
  {
    navn: 'forkast',
    beskrivelse: 'Forkaster grenen. Fagsiden er uendret.',
    argumenter: objekt({ gren, grunn: tekst('Hvorfor', 500) }, ['gren']),
  },
]

export const AGENTHANDLINGSNAVN: ReadonlySet<string> = new Set(AGENTHANDLINGER.map((h) => h.navn))
