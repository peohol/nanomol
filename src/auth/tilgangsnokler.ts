/**
 * Tilgangsnøklene (passkeys), for alle aktive medlemmer (#736, #779,
 * docs/tilgangsnokler.md): det appen sier til Supabase Auth og databasen.
 *
 * Supabase Auth gjør selve WebAuthn-arbeidet: utfordringen, spørsmålet til
 * enheten, kontrollen av svaret og lagringen av nøkkelens offentlige del.
 * Databasen avgjør hvem som får bruke nøklene og når (kroken og vaktene i
 * `20261206190000_tilgangsnokler.sql`); det appen viser eller skjuler her, er
 * bare bekvemmelighet.
 */
import { NOKKELNAVN_MAKS, erNokkeladresse } from '@delt/tilgangsnokkel'
import { erHelKode, renKode } from '@delt/engangskode'
import { normaliserEpost } from '@delt/epost'
import { kodefeil } from './api'
import { KODEMELDING, NOKKELMELDING } from './meldinger'
import { erKonfigurert, huskOkten, klient } from './klient'
import { GODKJENNINGSFEIL } from './nokkelgodkjenning'
import { sidevisningsoppslag } from './sidevisningsoppslag'

export { NOKKELMELDING }

/** Det appen trenger å vite om et avslag fra Supabase Auth eller nettleseren. */
interface Nokkelavslag {
  status?: number
  code?: string
  message?: string
  name?: string
  cause?: unknown
}


/** Nettleserens WebAuthn-feil, slik supabase-js gir dem videre. */
function webauthnKode(avslag: Nokkelavslag): string | null {
  return typeof avslag.code === 'string' && avslag.code.startsWith('ERROR_') ? avslag.code : null
}

/**
 * Meldingen til brukeren når en tilgangsnøkkel ikke virket. Den skiller
 * mellom det brukeren kan gjøre noe med, og sier aldri noe om andre kontoer.
 */
export function nokkelfeil(avslag: Nokkelavslag, ved: 'innlogging' | 'registrering' = 'innlogging'): string {
  const webauthn = webauthnKode(avslag)
  if (webauthn === 'ERROR_INVALID_DOMAIN' || webauthn === 'ERROR_INVALID_RP_ID') return NOKKELMELDING.feilAdresse
  if (webauthn === 'ERROR_AUTHENTICATOR_PREVIOUSLY_REGISTERED' || avslag.code === 'webauthn_credential_exists') return NOKKELMELDING.finnesAllerede
  // Avbrutt, tidsavbrudd eller ingen nøkkel på enheten: nettleseren skiller dem ikke.
  if (webauthn) return ved === 'innlogging' ? NOKKELMELDING.avbrutt : NOKKELMELDING.ikkeLagtTil
  if (/does not support WebAuthn/i.test(avslag.message ?? '')) return NOKKELMELDING.stottesIkke
  if (avslag.status === 429) return NOKKELMELDING.forMange
  // Auth skiller ikke en fjernet nøkkel fra et svar som ikke holder (`webauthn_verification_failed`).
  if (avslag.code === 'webauthn_credential_not_found' || (ved === 'innlogging' && avslag.code === 'webauthn_verification_failed')) return NOKKELMELDING.ukjentNokkel
  if (avslag.code === 'passkey_disabled' || avslag.status === 403) return NOKKELMELDING.ikkeForKontoen
  return ved === 'innlogging' ? NOKKELMELDING.virketIkke : NOKKELMELDING.ikkeLagtTil
}

/** Sant når nettleseren har WebAuthn og siden vises fra en adresse nøklene er bundet til. */
export function nokkelstotte(): 'ja' | 'nettleser' | 'adresse' {
  if (typeof window === 'undefined' || typeof window.PublicKeyCredential !== 'function') return 'nettleser'
  if (!erNokkeladresse(window.location.hostname)) return 'adresse'
  return 'ja'
}

/** Om piloten står på. Kan leses uten innlogging. */
async function hentPilot(): Promise<boolean> {
  if (!erKonfigurert()) return false
  const { data, error } = await klient().rpc('tilgangsnokkel_pilot')
  if (error) throw error
  return data === true
}

const pilot = sidevisningsoppslag(hentPilot, false)

/**
 * Om innloggingssiden skal tilby tilgangsnøkkel: piloten står på, og
 * nettleseren og adressen kan bruke dem. Svarer ikke databasen, tilbys den
 * ikke; engangskoden virker uansett.
 */
export function useTilbyrTilgangsnokkel(): boolean {
  return pilot.useVerdi(false) === true && nokkelstotte() === 'ja'
}

/**
 * Logger inn med en tilgangsnøkkel på enheten. Gir en melding til brukeren
 * når det ikke gikk, og ingenting når forsøket ble avbrutt (`signal`).
 */
export async function loggInnMedTilgangsnokkel(husk: boolean, signal?: AbortSignal): Promise<string | null> {
  huskOkten(husk)
  const { error } = await klient().auth.signInWithPasskey({ options: { signal } })
  if (signal?.aborted) return null
  return error ? nokkelfeil(error) : null
}

/** Om den innloggede kan ha tilgangsnøkler nå (piloten, aktivt medlemskap; serveren avgjør). */
export async function kanBrukeTilgangsnokler(): Promise<boolean> {
  const { data, error } = await klient().rpc('kan_bruke_tilgangsnokler')
  if (error) throw error
  return data === true
}

/** En nøkkel slik Auth viser den til eieren: aldri selve nøkkelen. */
export interface Tilgangsnokkel {
  id: string
  /** Navnet brukeren har gitt den, eller typen enheten oppgir («iCloud-nøkkelring» o.l.). */
  friendly_name?: string
  created_at: string
  last_used_at?: string
}

/** Den innloggedes nøkler, nyeste først. */
export async function hentTilgangsnokler(): Promise<Tilgangsnokkel[]> {
  const { data, error } = await klient().auth.passkey.list()
  if (error) throw new Error('Fikk ikke hentet tilgangsnøklene. Prøv igjen.')
  return [...(data ?? [])].sort((a, b) => b.created_at.localeCompare(a.created_at))
}

/** Et navn innenfor det Auth godtar, eller `null` når det er tomt. */
export function rensNokkelnavn(raatekst: string): string | null {
  const navn = raatekst.replace(/\s+/g, ' ').trim()
  return navn === '' ? null : [...navn].slice(0, NOKKELNAVN_MAKS).join('')
}

/**
 * Legger til en ny tilgangsnøkkel for den innloggede. Databasen åpner
 * registreringen bare etter en fersk innlogging med kode eller nøkkel
 * (`apne_nokkelregistrering`), og den ferske økten godkjenner nøkkelen
 * enheten lager før Auth lagrer den (`nokkelgodkjenning.ts`). Er innloggingen
 * ikke fersk, er svaret `'fersk'`, og appen ber om en ny kode først.
 */
export async function leggTilTilgangsnokkel(): Promise<{ nokkel: Tilgangsnokkel } | { feil: string } | 'fersk'> {
  const apning = await klient().rpc('apne_nokkelregistrering')
  if (apning.error) {
    if (apning.error.code === '28000') return 'fersk'
    return { feil: apning.error.code === '42501' ? NOKKELMELDING.ikkeForKontoen : NOKKELMELDING.ikkeLagtTil }
  }
  const { data, error } = await klient().auth.registerPasskey()
  if (error?.code === GODKJENNINGSFEIL.fersk) return 'fersk'
  if (error || !data) return { feil: nokkelfeil(error ?? {}, 'registrering') }
  return { nokkel: { id: data.id, friendly_name: data.friendly_name, created_at: data.created_at } }
}

/** Gir en nøkkel et nytt navn. */
export async function giNokkelNavn(id: string, raatekst: string): Promise<string | null> {
  const navn = rensNokkelnavn(raatekst)
  if (!navn) return 'Skriv inn et navn.'
  const { error } = await klient().auth.passkey.update({ passkeyId: id, friendlyName: navn })
  return error ? 'Navnet ble ikke lagret. Prøv igjen.' : null
}

/**
 * Fjerner en nøkkel. Den kan ikke lenger brukes til å logge inn, og de andre
 * innloggingene som ble gjort med tilgangsnøkkel på kontoen, avsluttes;
 * denne står (`public.fjern_tilgangsnokkel`, som krever at økten fortsatt
 * gjelder).
 */
export async function fjernTilgangsnokkel(id: string): Promise<string | null> {
  const { error } = await klient().rpc('fjern_tilgangsnokkel', { nokkel: id })
  if (!error) return null
  // Økten er avsluttet (logget ut et annet sted, eller en adresseendring).
  return error.code === '28000' ? 'Innloggingen gjelder ikke lenger. Logg inn på nytt.' : 'Nøkkelen ble ikke fjernet. Prøv igjen.'
}

/**
 * Bekrefter at det er den innloggede, med en kode til kontoens egen adresse:
 * en ny økt på den samme kontoen, uten å endre «Hold meg innlogget» eller
 * tolvtimersgrensen.
 */
export async function bekreftMedKode(epost: string, raakode: string): Promise<string | null> {
  const kode = renKode(raakode)
  if (!erHelKode(kode)) return KODEMELDING.ufullstendig
  const { error } = await klient().auth.verifyOtp({ email: normaliserEpost(epost), token: kode, type: 'email' })
  return error ? kodefeil(error) : null
}
