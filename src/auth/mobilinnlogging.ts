/**
 * Logg inn på en PC med mobilen (#757, docs/mobilinnlogging.md): det appen
 * sier til databasen, Edge-funksjonen og Supabase Auth, på PC-en og på
 * mobilen.
 *
 * Databasen og Edge-funksjonen avgjør hvem som kan godkjenne og når
 * (`20261207124000_mobilinnlogging.sql`); det appen viser eller skjuler her,
 * er bare bekvemmelighet.
 */
import {
  MOBILPARAMETER,
  MOBILSVAR,
  dekrypter,
  erMobilkode,
  lagHemmelighet,
  lagMottaker,
  renMobilkode,
  type Mottaker,
} from '@delt/mobilinnlogging'
import { kall } from './api'
import { erKonfigurert, huskOkten, klient } from './klient'
import { MOBILMELDING } from './meldinger'
import { sidevisningsoppslag } from './sidevisningsoppslag'
import { nokkelfeil, nokkelstotte } from './tilgangsnokler'

export { MOBILMELDING }

// --- På PC-en ---------------------------------------------------------------

async function hentBryteren(): Promise<boolean> {
  if (!erKonfigurert()) return false
  const { data, error } = await klient().rpc('mobilinnlogging_pa')
  if (error) throw error
  return data === true
}

const bryteren = sidevisningsoppslag(hentBryteren, false)

/**
 * Om innloggingssiden skal tilby «Logg inn med mobilen»: bryteren står på,
 * og nettleseren kan kryptere. Svarer ikke databasen, tilbys den ikke;
 * engangskoden virker uansett.
 */
export function useTilbyrMobilinnlogging(): boolean {
  return bryteren.useVerdi(false) === true && typeof crypto !== 'undefined' && crypto.subtle !== undefined
}

/** En forespørsel fra denne PC-en. Hemmeligheten og den private nøkkelen forlater aldri nettleseren. */
export interface Pcforesporsel {
  id: string
  kode: string
  /** Når koden går ut, i millisekunder siden 1970. */
  utloper: number
  hemmelighet: string
  mottaker: Mottaker
}

/** Ber om en ny innlogging med mobilen. Gir en melding når det ikke gikk. */
export async function startMobilinnlogging(): Promise<Pcforesporsel | { feil: string }> {
  const [mottaker, hemmelighet] = [await lagMottaker(), lagHemmelighet()]
  const { data, error } = await klient().rpc('mobilinnlogging_start', { hemmelighet, nokkel: mottaker.offentlig })
  const rad = (data as { id: string; kode: string; utloper_kl: string }[] | null)?.[0]
  if (error || !rad) {
    return { feil: error?.code === '42501' ? MOBILMELDING.ikkePa : error?.code === '53400' ? MOBILMELDING.forMange : MOBILMELDING.virketIkke }
  }
  return { id: rad.id, kode: rad.kode, utloper: new Date(rad.utloper_kl).getTime(), hemmelighet, mottaker }
}

/** Hvor lenge PC-en venter på et svar etter at koden har gått ut (mobilen kan ha godkjent i siste sekund). */
const ETTERSLEP_MS = 5_000

/** Avslag fra statusspørringen som ikke går over av å prøve igjen. */
const VARIGE_AVSLAG: Record<string, string> = {
  '42501': MOBILMELDING.ikkePa,
  '22023': MOBILMELDING.virketIkke,
}

/**
 * Spør om mobilen har godkjent. Er den det, logger PC-en inn med det
 * mobilen sendte, i en egen økt med «Hold meg innlogget» slik `husk` sier.
 * Gir `'venter'` mens den venter, `null` når innloggingen er gjort, og
 * ellers meldingen til brukeren.
 *
 * Et varig avslag (bryteren slått av) avslutter forsøket straks; en
 * midlertidig feil (nettet) gir `'venter'` bare så lenge koden gjelder.
 * Er `signal` avbrutt (brukeren forlot mobilflyten eller ba om en ny kode),
 * logger den aldri inn, selv om svaret kom. `vedInnlosning` kalles i det
 * innloggingen begynner, så PC-en ikke tilbyr noe annet mens den pågår.
 */
export async function sporMobilinnlogging(
  foresporsel: Pcforesporsel,
  husk: boolean,
  { signal, vedInnlosning }: { signal?: AbortSignal; vedInnlosning?: () => void } = {},
): Promise<'venter' | string | null> {
  const venter = () => (Date.now() < foresporsel.utloper + ETTERSLEP_MS ? 'venter' : MOBILMELDING.utlopt)
  let svar: { status: string; chiffer: string | null } | undefined
  try {
    const { data, error } = await klient().rpc('mobilinnlogging_status', { id: foresporsel.id, hemmelighet: foresporsel.hemmelighet })
    if (error) return VARIGE_AVSLAG[error.code] ?? venter()
    svar = (data as { status: string; chiffer: string | null }[] | null)?.[0]
  } catch {
    return venter()
  }
  if (svar?.status === 'venter') return venter()
  if (svar?.status !== 'godkjent' || !svar.chiffer) return MOBILMELDING.utlopt

  let innlogging: string
  try {
    innlogging = await dekrypter(foresporsel.mottaker, svar.chiffer)
  } catch {
    return MOBILMELDING.virketIkke
  }
  if (signal?.aborted) return MOBILMELDING.utlopt
  vedInnlosning?.()
  huskOkten(husk)
  const { error: avslag } = await klient().auth.verifyOtp({ token_hash: innlogging, type: 'magiclink' })
  return avslag ? MOBILMELDING.virketIkke : null
}

// --- På mobilen -------------------------------------------------------------

/** Koden fra adressen, til den er håndtert (`glemKodeFraAdressen`). */
let fraAdressen: string | null = null

/**
 * Koden i lenken QR-koden ga (`?mobilinnlogging=KODE`): den tas ut av
 * adressen med en gang, så den ikke står igjen i historikken eller et
 * bokmerke, og huskes til vinduet for den er lukket (React kan lese den to
 * ganger). En ny lenke erstatter den.
 */
export function kodeFraAdressen(): string | null {
  const url = new URL(window.location.href)
  const raa = url.searchParams.get(MOBILPARAMETER)
  if (raa === null) return fraAdressen
  url.searchParams.delete(MOBILPARAMETER)
  window.history.replaceState(window.history.state, '', url.toString())
  const kode = renMobilkode(raa)
  fraAdressen = erMobilkode(kode) ? kode : null
  return fraAdressen
}

/** Koden fra adressen er håndtert: den vises ikke igjen. */
export function glemKodeFraAdressen(): void {
  fraAdressen = null
}

/** Forespørselen bak en kode, slik mobilen får se den før godkjenningen. */
export interface Mobilforesporsel {
  /** Når PC-en laget koden, i millisekunder siden 1970. */
  opprettet: number
  utloper: number
}

/**
 * Slår opp koden før godkjenningen: `'nei'` når kontoen ikke kan godkjenne
 * (bryteren av, ikke i piloten), `'utlopt'` for en ukjent, utløpt eller
 * godkjent kode. Andre feil kastes.
 */
export async function slaOppMobilkode(kode: string): Promise<Mobilforesporsel | 'utlopt' | 'nei'> {
  const { data, error } = await klient().rpc('mobilinnlogging_foresporsel', { kode })
  if (error) {
    if (error.code === '42501') return 'nei'
    throw error
  }
  const rad = (data as { opprettet_kl: string; utloper_kl: string }[] | null)?.[0]
  return rad ? { opprettet: new Date(rad.opprettet_kl).getTime(), utloper: new Date(rad.utloper_kl).getTime() } : 'utlopt'
}

async function innloggetKonto(): Promise<string | null> {
  const { data } = await klient().auth.getSession()
  return data.session?.user.id ?? null
}

/**
 * Godkjenner innloggingen på PC-en med koden: først oppslaget (så ingen blir
 * bedt om nøkkelen for en kode serveren uansett avviser), så
 * tilgangsnøkkelen på mobilen (fingeren eller PIN-koden, hver gang), så
 * godkjenningen på serveren for kontoen mobilen var logget inn med. Gir en
 * melding når det ikke gikk, og ingenting når forsøket ble avbrutt
 * (`signal`).
 */
export async function godkjennMobilinnlogging(raakode: string, signal?: AbortSignal): Promise<string | null> {
  const kode = renMobilkode(raakode)
  if (!erMobilkode(kode)) return MOBILMELDING.ufullstendig
  if (nokkelstotte() !== 'ja') return MOBILMELDING.feilAdresse

  const oppslag = await slaOppMobilkode(kode)
  if (signal?.aborted) return null
  if (oppslag === 'nei') return MOBILMELDING.ikkeForKontoen
  if (oppslag === 'utlopt') return MOBILSVAR.ukjentKode
  const konto = await innloggetKonto()
  if (!konto) return MOBILMELDING.virketIkke

  // En ny innlogging med nøkkelen på den samme kontoen; «Hold meg innlogget» står som før.
  const { error } = await klient().auth.signInWithPasskey({ options: { signal } })
  if (signal?.aborted) return null
  if (error) return nokkelfeil(error)
  // Nettleseren kan tilby nøkler for flere kontoer: en annen konto godkjenner ingenting (serveren sjekker det samme).
  if ((await innloggetKonto()) !== konto) return MOBILSVAR.annenKonto
  try {
    await kall('mobilinnlogging', { kode, konto })
    return null
  } catch (feil) {
    return feil instanceof Error ? feil.message : MOBILMELDING.virketIkke
  }
}
