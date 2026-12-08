/**
 * Teksten i innloggingsguiden for medarbeiderne, del for del og steg for
 * steg. Bildene tas av `innloggingsguide.ts` og har navnene her; PDF-en lages
 * av `innloggingsguidePdf.ts`.
 */
import { KODELENGDE, KODELEVETID_SEKUNDER, NY_KODE_ETTER_SEKUNDER } from '@delt/engangskode'
import { FORESPORSEL_SEKUNDER, MOBILKODE_LENGDE } from '@delt/mobilinnlogging'
import { MAKS_UTEN_HUSK_MS } from '../../auth/oktlagring'

/** Hvor appen åpnes: jobb-PC-ene når ennå ikke den nye adressen. */
export const ADRESSE = { pc: 'ousfar.vercel.app', mobil: 'nanomol.no' } as const

export type Enhet = 'pc' | 'mobil' | 'epost'

export interface Steg {
  tekst: string
  bilde?: string
  enhet?: Enhet
  /** Et kort råd under steget. */
  tips?: string
}

export interface Del {
  tittel: string
  ingress: string
  steg: Steg[]
  /** Til slutt i delen, i en egen boks. */
  merk?: string[]
}

const minutter = KODELEVETID_SEKUNDER / 60
const timer = MAKS_UTEN_HUSK_MS / 3_600_000

/** Små tall med bokstaver, som i vanlig tekst; større tall med sifre. */
const ORD = ['null', 'ett', 'to', 'tre', 'fire', 'fem', 'seks', 'sju', 'åtte', 'ni', 'ti', 'elleve', 'tolv']
const ord = (n: number) => ORD[n] ?? String(n)

export const GUIDE = {
  tittel: 'Slik logger du inn i Nanomol',
  undertittel: 'Engangskode på e-post, tilgangsnøkkel på mobilen og innlogging på jobb-PC-en med mobilen',
  innledning: [
    `Nanomol bruker ikke passord. Første gang logger du inn med en <b>engangskode</b> som sendes til jobb-e-posten din. Etterpå kan du lage en <b>tilgangsnøkkel</b> på mobilen, så du logger inn med fingeren, ansiktet eller PIN-koden, og bruke mobilen til å logge inn på jobb-PC-en.`,
    `Bildene viser testbrukeren <b>Testo Testesen</b>. Du ser ditt eget navn og din egen adresse.`,
  ],
  trenger: [
    `Jobb-PC-en, med jobb-e-posten (Outlook) åpen.`,
    `Din egen mobil, med fingeravtrykk, ansiktsgjenkjenning eller PIN-kode som skjermlås.`,
    `Brukernavnet ditt i OUS. Adressen din er <b style="white-space:nowrap">brukernavn@ous-hf.no</b>.`,
  ],
  adresser: [
    { hvor: 'På jobb-PC-en', adresse: ADRESSE.pc },
    { hvor: 'På mobilen', adresse: ADRESSE.mobil },
  ],
  deler: [
    {
      tittel: 'Første innlogging på jobb-PC-en',
      ingress: `Du får en kode på ${KODELENGDE} sifre på jobb-e-posten og skriver den inn. Det tar et halvt minutt.`,
      steg: [
        { tekst: `Åpne <b>${ADRESSE.pc}</b> i nettleseren på jobb-PC-en.`, bilde: 'del1-1-innlogging', enhet: 'pc' },
        {
          tekst: 'Skriv jobbadressen din og trykk <b>Send engangskode</b>.',
          bilde: 'del1-2-epost',
          enhet: 'pc',
          tips: 'La «Hold meg innlogget på denne enheten» stå av på en PC andre også bruker.',
        },
        {
          tekst: `Åpne e-posten <b>Engangskode til Nanomol</b> i Outlook. Koden virker én gang og i ${minutter} minutter.`,
          bilde: 'del1-epost',
          enhet: 'epost',
          tips: 'Finner du den ikke, se under «Annet» eller søppelpost.',
        },
        {
          tekst: `Skriv koden i feltet <b>Engangskode</b>. Du logges inn av deg selv når alle ${KODELENGDE} sifrene står der.`,
          bilde: 'del1-4-kode',
          enhet: 'pc',
          tips: `Kom det ingen kode? Etter ${NY_KODE_ETTER_SEKUNDER} sekunder kan du trykke «Send ny kode». Bruk alltid den nyeste.`,
        },
        { tekst: 'Du er logget inn og ser forsiden.', bilde: 'del1-5-innlogget', enhet: 'pc' },
      ],
    },
    {
      tittel: 'Første innlogging på mobilen',
      ingress: 'Det samme som på PC-en, men koden leser du i jobb-e-posten på PC-en og skriver inn på mobilen. Sitt derfor ved jobb-PC-en.',
      steg: [
        {
          tekst: `Åpne <b>${ADRESSE.mobil}</b> i nettleseren på mobilen (Safari på iPhone, Chrome på Android).`,
          bilde: 'del2-1-innlogging',
          enhet: 'mobil',
        },
        {
          tekst: 'Skriv jobbadressen din, kryss av for <b>Hold meg innlogget på denne enheten</b> og trykk <b>Send engangskode</b>.',
          bilde: 'del2-2-epost',
          enhet: 'mobil',
          tips: 'På din egen mobil er det greit å holde seg innlogget.',
        },
        {
          tekst: 'Les koden i den nye e-posten på jobb-PC-en, og skriv den inn på mobilen. Du logges inn av deg selv.',
          bilde: 'del2-4-kode',
          enhet: 'mobil',
        },
        { tekst: 'Du er logget inn på mobilen.', bilde: 'del2-5-innlogget', enhet: 'mobil' },
      ],
    },
    {
      tittel: 'Lag en tilgangsnøkkel på mobilen',
      ingress:
        'En tilgangsnøkkel gjør at mobilen kjenner deg igjen. Da logger du inn med fingeren, ansiktet eller PIN-koden i stedet for en kode på e-post. Du gjør det én gang per mobil, helst rett etter innloggingen i forrige del.',
      steg: [
        {
          tekst: 'Trykk på rundingen med initialene dine øverst til høyre, og velg <b>Endre navn, stilling og profilbilde</b>.',
          bilde: 'del3-1-kontomeny',
          enhet: 'mobil',
        },
        { tekst: 'Bla ned til <b>Tilgangsnøkler</b> og trykk <b>Legg til tilgangsnøkkel</b>.', bilde: 'del3-2-nokler', enhet: 'mobil' },
        {
          tekst:
            'Mobilen spør nå i sitt eget vindu om å lagre en tilgangsnøkkel (den kan også kalle det «passnøkkel» eller «passkey»). Bekreft med fingeren, ansiktet eller PIN-koden.',
          tips: 'Står det «Bekreft at det er deg», er det en stund siden du logget inn. Trykk «Send engangskode» og skriv inn koden fra e-posten.',
        },
        {
          tekst: 'Gi nøkkelen et navn du kjenner igjen, for eksempel «Mobilen min», og trykk <b>Lagre navnet</b>.',
          bilde: 'del3-3-navn',
          enhet: 'mobil',
        },
        { tekst: 'Nøkkelen står nå under Tilgangsnøkler. Lukk vinduet med krysset øverst.', bilde: 'del3-4-lagret', enhet: 'mobil' },
        {
          tekst: `Neste gang du skal logge inn på mobilen, trykker du bare <b>Logg inn med tilgangsnøkkel</b> og bekrefter med fingeren eller ansiktet.`,
          bilde: 'del3-5-logg-inn-med-nokkel',
          enhet: 'mobil',
        },
      ],
    },
    {
      tittel: 'Logg inn på jobb-PC-en med mobilen',
      ingress:
        'Jobb-PC-en har verken fingeravtrykk eller ansiktsgjenkjenning, så du bruker tilgangsnøkkelen på mobilen i stedet. Da trenger du ingen kode på e-post.',
      steg: [
        { tekst: `Åpne <b>${ADRESSE.pc}</b> på jobb-PC-en og trykk <b>Logg inn med mobilen</b>.`, bilde: 'del4-1-innlogging', enhet: 'pc' },
        {
          tekst: `PC-en viser en QR-kode og en kode på ${ord(MOBILKODE_LENGDE)} tegn. De gjelder i ${ord(FORESPORSEL_SEKUNDER / 60)} minutter.`,
          bilde: 'del4-2-qr',
          enhet: 'pc',
          tips: 'Går tiden ut, trykker du «Lag en ny kode».',
        },
        {
          tekst: 'Åpne kameraet på mobilen, hold det mot QR-koden og trykk på lenken som dukker opp.',
          tips: 'Er du ikke innlogget på mobilen, logger du først inn med tilgangsnøkkelen. Da kommer spørsmålet etterpå.',
        },
        {
          tekst: 'Sjekk at koden på mobilen er den samme som på PC-skjermen. Trykk <b>Godkjenn med tilgangsnøkkel</b> og bekreft med fingeren eller ansiktet.',
          bilde: 'del4-3-godkjenn',
          enhet: 'mobil',
        },
        { tekst: 'Mobilen sier at PC-en logger inn.', bilde: 'del4-4-godkjent', enhet: 'mobil' },
        { tekst: 'Etter et par sekunder er du logget inn på PC-en.', bilde: 'del4-5-innlogget', enhet: 'pc' },
        {
          tekst:
            'Virker ikke kameraet? Åpne <b>Endre navn, stilling og profilbilde</b> på mobilen som i forrige del, skriv koden fra PC-skjermen under <b>Logg inn på en PC</b>, og trykk <b>Godkjenn med tilgangsnøkkel</b>.',
          bilde: 'del4-6-for-hand',
          enhet: 'mobil',
        },
      ],
      merk: [
        'Godkjenn bare når du selv sitter ved PC-en og nettopp ba om å logge inn. Kommer det et spørsmål du ikke venter, trykker du «Avbryt».',
        'Del aldri koder med andre, verken engangskoden fra e-posten eller koden på PC-skjermen.',
      ],
    },
  ] satisfies Del[],
  avslutning: {
    tittel: 'Godt å vite',
    punkter: [
      `Uten «Hold meg innlogget» logges du ut når nettleseren lukkes, og senest etter ${timer} timer.`,
      'Logg ut på en delt PC: trykk på initialene dine øverst til høyre og velg <b>Logg ut</b>. Det logger ikke ut mobilen.',
      `Har du mistet mobilen, fjerner du nøkkelen selv: logg inn med engangskode på <b>${ADRESSE.mobil}</b> på en annen enhet, åpne <b>Endre navn, stilling og profilbilde</b> og trykk <b>Fjern</b> ved nøkkelen under Tilgangsnøkler. Går ikke det, si fra til systemarkitektene. Engangskoden på e-post virker alltid.`,
      'Ny mobil: logg inn med engangskode på den nye mobilen, lag en ny tilgangsnøkkel der og fjern nøkkelen til den gamle på samme sted.',
    ],
  },
}
