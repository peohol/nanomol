/**
 * Logg inn på en PC med mobilen (#757, docs/mobilinnlogging.md): de faste
 * verdiene og krypteringen appen, Edge-funksjonen `mobilinnlogging` og
 * databasen (`20261207124000_mobilinnlogging.sql`) må være enige om.
 * `src/__tests__/mobilinnlogging.test.ts` holder dem i takt.
 *
 * PC-en lager et nøkkelpar som aldri forlater nettleseren, og en hemmelighet
 * bare den kjenner. Når mobilen godkjenner, krypterer Edge-funksjonen
 * innloggingen til PC-ens offentlige nøkkel; databasen lagrer bare chifferet
 * og gir det ut én gang, til den som har hemmeligheten. Bare WebCrypto, som
 * nettleseren, Deno og Node har.
 */
import { fraBase64url, tilBase64url, type Bytes } from './base64url.ts'
import { KANONISK_ADRESSE } from './identitet.ts'

/** Tegnene i koden PC-en viser: uten de som er lette å forveksle (0/O, 1/I/L). */
export const MOBILKODE_TEGN = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'

/** Antall tegn i koden. */
export const MOBILKODE_LENGDE = 6

/** Hvor lenge en forespørsel fra PC-en står åpen, i sekunder. Det samme som `intern.mobilinnlogging_frister()`. */
export const FORESPORSEL_SEKUNDER = 120

/** Hvor fersk innloggingen med tilgangsnøkkel på mobilen må være for å godkjenne, i sekunder. */
export const FERSK_NOKKEL_SEKUNDER = 120

/** Hvor ofte PC-en spør om mobilen har godkjent, i millisekunder. */
export const SPORREINTERVALL_MS = 2000

/** Navnet på parameteren i lenken QR-koden gir: `https://nanomol.no/?mobilinnlogging=KODE`. */
export const MOBILPARAMETER = 'mobilinnlogging'

/** Meldingene mobilen får både fra appen og fra Edge-funksjonen, ordrett like. */
export const MOBILSVAR = {
  ukjentKode: 'Koden er ukjent eller utløpt. Be om en ny kode på PC-en.',
  annenKonto: 'Tilgangsnøkkelen hørte til en annen konto enn den du var logget inn med. Ingenting er godkjent.',
} as const

const KODEMONSTER = new RegExp(`^[${MOBILKODE_TEGN}]{${MOBILKODE_LENGDE}}$`)

/** Koden slik brukeren skrev den: store bokstaver, uten mellomrom og bindestrek. */
export function renMobilkode(raatekst: string): string {
  return raatekst.toUpperCase().replace(/[\s-]/g, '')
}

/** Sant når koden har formen PC-en gir. */
export function erMobilkode(kode: string): boolean {
  return KODEMONSTER.test(kode)
}

/** Koden delt i to, så den er lett å lese og sammenligne: «ABC DEF». */
export function visMobilkode(kode: string): string {
  const midt = Math.ceil(kode.length / 2)
  return `${kode.slice(0, midt)} ${kode.slice(midt)}`
}

/**
 * Lenken QR-koden gir. Den går alltid til den varige adressen, der mobilen
 * har tilgangsnøkkelen sin, også når PC-en bruker den gamle.
 */
export function mobillenke(kode: string, app: string = KANONISK_ADRESSE): string {
  const url = new URL(app)
  url.searchParams.set(MOBILPARAMETER, kode)
  return url.toString()
}

// --- Krypteringen -------------------------------------------------------------

const ECDH = { name: 'ECDH', namedCurve: 'P-256' } as const
/** Knytter nøkkelen til formålet, så den ikke kan brukes til noe annet. */
const FORMAL = new TextEncoder().encode('Nanomol mobilinnlogging v1')

/** Formen på en offentlig P-256-nøkkel (65 byte, ukomprimert) og en hemmelighet (32 byte), base64url. */
export const OFFENTLIG_NOKKEL = /^[A-Za-z0-9_-]{87}$/
export const HEMMELIGHET = /^[A-Za-z0-9_-]{43}$/

function tilfeldig(antall: number): Bytes {
  return crypto.getRandomValues(new Uint8Array(antall))
}

/** Hemmeligheten PC-en viser databasen når den spør: 32 tilfeldige byte. */
export function lagHemmelighet(): string {
  return tilBase64url(tilfeldig(32))
}

/** PC-ens nøkkelpar. Den private delen kan ikke hentes ut av nettleseren. */
export interface Mottaker {
  privat: CryptoKey
  offentlig: string
}

export async function lagMottaker(): Promise<Mottaker> {
  const par = (await crypto.subtle.generateKey(ECDH, false, ['deriveBits'])) as CryptoKeyPair
  const offentlig = new Uint8Array(await crypto.subtle.exportKey('raw', par.publicKey))
  return { privat: par.privateKey, offentlig: tilBase64url(offentlig) }
}

/** AES-nøkkelen den delte hemmeligheten gir, bundet til begge de offentlige nøklene. */
async function innholdsnokkel(privat: CryptoKey, motpart: Bytes, avsender: Bytes, mottaker: Bytes): Promise<CryptoKey> {
  const motpartsnokkel = await crypto.subtle.importKey('raw', motpart, ECDH, false, [])
  const delt = await crypto.subtle.deriveBits({ name: 'ECDH', public: motpartsnokkel }, privat, 256)
  const hkdf = await crypto.subtle.importKey('raw', delt, 'HKDF', false, ['deriveKey'])
  const info = new Uint8Array(FORMAL.length + avsender.length + mottaker.length)
  info.set(FORMAL)
  info.set(avsender, FORMAL.length)
  info.set(mottaker, FORMAL.length + avsender.length)
  return crypto.subtle.deriveKey(
    { name: 'HKDF', hash: 'SHA-256', salt: new Uint8Array(0), info },
    hkdf,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  )
}

/**
 * Krypterer `tekst` til PC-ens offentlige nøkkel (ECDH P-256 med en
 * engangsnøkkel, HKDF-SHA-256 og AES-GCM). Bare den private nøkkelen i
 * PC-ens nettleser kan lese det.
 */
export async function krypterTil(offentlig: string, tekst: string): Promise<string> {
  if (!OFFENTLIG_NOKKEL.test(offentlig)) throw new Error('Ugyldig nøkkel.')
  const mottaker = fraBase64url(offentlig)
  const engang = (await crypto.subtle.generateKey(ECDH, true, ['deriveBits'])) as CryptoKeyPair
  const avsender = new Uint8Array(await crypto.subtle.exportKey('raw', engang.publicKey))
  const nokkel = await innholdsnokkel(engang.privateKey, mottaker, avsender, mottaker)
  const iv = tilfeldig(12)
  const chiffer = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, nokkel, new TextEncoder().encode(tekst)))
  return [avsender, iv, chiffer].map(tilBase64url).join('.')
}

/** Leser det `krypterTil` laget til denne mottakeren. Kaster når det er endret eller til en annen. */
export async function dekrypter(mottaker: Mottaker, chiffer: string): Promise<string> {
  const deler = chiffer.split('.')
  if (deler.length !== 3) throw new Error('Ugyldig chiffer.')
  const [avsender, iv, innhold] = deler.map(fraBase64url) as [Bytes, Bytes, Bytes]
  const nokkel = await innholdsnokkel(mottaker.privat, avsender, avsender, fraBase64url(mottaker.offentlig))
  return new TextDecoder().decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, nokkel, innhold))
}
