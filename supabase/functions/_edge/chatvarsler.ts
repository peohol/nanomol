/**
 * Utsendingen av varslene om nye chatmeldinger (docs/chatvarsler.md), uten
 * noe som bare finnes i Deno, så testene kan kjøre den mot testdatabasen.
 *
 * Databasen avgjør hvem som får varsel og hva det står (`chatvarsel_hent`);
 * her krypteres og sendes det, og svaret fra push-tjenesten føres tilbake
 * (`chatvarsel_kvitter`).
 */
import { chatvarselinnhold, SAMTALETYPER, type Chatvarselgrunnlag } from '../_delt/chatvarsel.ts'
import { sendFraKilde, type Tilmottaker, type Utsending, type Utsendingsvalg, type Varselkilde } from './enhetsvarsler.ts'
import type { Navnekort } from '../_delt/profil.ts'
import { fraBase64url, tilBase64url, type Bytes, type Vapidnokler } from './webpush.ts'

export { LEVETID_SEKUNDER, MAKS_RUNDER, type Utsending, type Varseldatabase } from './enhetsvarsler.ts'

/** Navnene på hemmelighetene i miljøet til Edge-funksjonen. */
export const VAPID_MILJO = { offentlig: 'CHATVARSEL_VAPID_OFFENTLIG', privat: 'CHATVARSEL_VAPID_PRIVAT' } as const

/** VAPID-nøklene fra miljøet, eller `null` når de ikke er satt. */
export function vapidFraMiljo(les: (navn: string) => string | undefined): Vapidnokler | null {
  const offentlig = les(VAPID_MILJO.offentlig)?.trim()
  const privat = les(VAPID_MILJO.privat)?.trim()
  return offentlig && privat ? { offentlig, privat } : null
}

/**
 * Navnet på hemmeligheten databasen sender med når den ber om utsendingen
 * (`intern.chatvarsel_vekk`, Vault-navnet `chatvarsel_utloser`), og hodet den
 * står i.
 */
export const UTLOSER_MILJO = 'CHATVARSEL_UTLOSER'
export const UTLOSER_HODE = 'x-chatvarsel-utloser'

/** Om hodet har den hemmelige nøkkelen, sammenlignet på konstant tid. */
export function erUtloser(gitt: string | null, forventet: string | undefined): boolean {
  if (!gitt || !forventet) return false
  const a = new TextEncoder().encode(gitt)
  const b = new TextEncoder().encode(forventet)
  let ulik = a.length ^ b.length
  for (let i = 0; i < b.length; i++) ulik |= (a[i] ?? 0) ^ b[i]!
  return ulik === 0
}

/** Ett varsel fra databasen: abonnementet, mottakeren, grunnlaget og meldingstidspunktet det gjelder. */
type Varsel = Tilmottaker & Chatvarselgrunnlag & { kl: string }

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/**
 * Avsenderne fra `chatvarsel_hent`: navnene i profilen, eller `null` for en
 * konto som er slettet. Det som ikke har formen, regnes som en ukjent avsender.
 */
function lesAvsendere(data: unknown): (Navnekort | null)[] {
  if (!Array.isArray(data)) return []
  return data.map((a): Navnekort | null => {
    if (a === null || typeof a !== 'object') return null
    const { id, first_name, last_name, username } = a as Record<string, unknown>
    return typeof id === 'string' && typeof first_name === 'string' && typeof last_name === 'string' && typeof username === 'string'
      ? { id, first_name, last_name, username }
      : null
  })
}

/** Svaret fra `chatvarsel_hent`, kontrollert felt for felt. Det som ikke stemmer, sendes ikke. */
export function lesVarsler(data: unknown): Varsel[] {
  if (!Array.isArray(data)) return []
  return data.flatMap((r): Varsel[] => {
    if (r === null || typeof r !== 'object') return []
    const { endepunkt, p256dh, auth, mottaker, slag, samtale, gruppenavn, uleste, avsendere, kl } = r as Record<string, unknown>
    if (
      typeof endepunkt !== 'string' ||
      typeof p256dh !== 'string' ||
      typeof auth !== 'string' ||
      typeof mottaker !== 'string' ||
      !UUID.test(mottaker) ||
      !SAMTALETYPER.includes(slag as never) ||
      typeof samtale !== 'string' ||
      !UUID.test(samtale) ||
      typeof uleste !== 'number' ||
      typeof kl !== 'string'
    ) {
      return []
    }
    return [
      {
        endepunkt,
        p256dh,
        auth,
        mottaker,
        slag: slag as Varsel['slag'],
        samtale,
        gruppenavn: typeof gruppenavn === 'string' ? gruppenavn : null,
        uleste,
        avsendere: lesAvsendere(avsendere),
        kl,
      },
    ]
  })
}

// --- Emnet (`Topic`) ---------------------------------------------------------------

/**
 * Navnet på hemmeligheten i miljøet som emnet lages med (docs/chatvarsler.md,
 * «Nøklene»): minst {@link EMNENOKKEL_MIN_BYTE} tilfeldige byte, base64url.
 */
export const EMNENOKKEL_MILJO = 'CHATVARSEL_EMNENOKKEL'
export const EMNENOKKEL_MIN_BYTE = 32

/** Byte av HMAC-en emnet beholder: 24 byte er nøyaktig 32 base64url-tegn, uten utfylling. */
const EMNE_BYTE = 24
/** Skiller emnene fra alt annet nøkkelen noen gang kunne blitt brukt til. */
const EMNEFORMAL = 'ousfar/chatvarsel/topic/v1'

/**
 * HMAC-nøkkelen for emnene, fra hemmeligheten i miljøet. Kaster når den
 * mangler eller er for kort, så chatvarslene ikke sendes uten et
 * ugjennomsiktig emne.
 */
export async function emnenokkel(hemmelighet: string | undefined): Promise<CryptoKey> {
  const kodet = hemmelighet?.trim() ?? ''
  let bytes: Bytes | null = null
  try {
    bytes = /^[A-Za-z0-9_-]+$/.test(kodet) ? fraBase64url(kodet) : null
  } catch {
    bytes = null
  }
  if (!bytes || bytes.length < EMNENOKKEL_MIN_BYTE) {
    throw new Error(`Chatvarslene er ikke satt opp: ${EMNENOKKEL_MILJO} mangler eller er kortere enn ${EMNENOKKEL_MIN_BYTE} byte.`)
  }
  return crypto.subtle.importKey('raw', bytes, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
}

/**
 * Emnet push-tjenesten slår sammen ventende varsler på (Web Push-hodet
 * `Topic`, RFC 8030 §5.4): HMAC-SHA-256 med {@link emnenokkel} over samtalen
 * og abonnementets endepunkt, avkortet til 32 base64url-tegn.
 *
 * Hodet går i klartekst til push-tjenesten, utenfor den krypterte
 * meldingen, så det må ikke si hvilken samtale det gjelder. Samme samtale på
 * samme abonnement gir samme emne, så en enhet som har vært av, bare får det
 * siste varselet. Ulike abonnementer får ulike emner for samme samtale, så
 * push-tjenesten heller ikke kan se at to enheter følger den samme.
 */
export async function chatvarselemne(nokkel: CryptoKey, samtale: string, endepunkt: string): Promise<string> {
  // JSON-tabellen er entydig: ingen to par (samtale, endepunkt) gir den samme teksten.
  const inndata = new TextEncoder().encode(JSON.stringify([EMNEFORMAL, samtale.toLowerCase(), endepunkt]))
  const mac = new Uint8Array(await crypto.subtle.sign('HMAC', nokkel, inndata))
  return tilBase64url(mac.slice(0, EMNE_BYTE))
}

// --- Utsendingen --------------------------------------------------------------------

/** Chatvarslene: ett varsel per enhet og samtale, med antallet uleste, og emnet fra {@link chatvarselemne}. */
export function chatvarselkilde(nokkel: CryptoKey): Varselkilde<Varsel> {
  return {
    hent: 'chatvarsel_hent',
    kvitter: 'chatvarsel_kvitter',
    les: lesVarsler,
    innhold: chatvarselinnhold,
    emne: (v) => chatvarselemne(nokkel, v.samtale, v.endepunkt),
    kvittering: (v) => ({ slag: v.slag, samtale: v.samtale, kl: v.kl }),
  }
}

export interface Chatutsendingsvalg extends Utsendingsvalg {
  /** Hemmeligheten fra {@link EMNENOKKEL_MILJO}. */
  emnehemmelighet: string | undefined
}

/**
 * Sender chatvarslene som venter (`chatvarsel_hent`), og fører svaret fra
 * push-tjenesten (`chatvarsel_kvitter`), med den felles utsendingen
 * (`sendFraKilde`). Hver enhet får ett varsel per samtale. Uten en gyldig
 * {@link EMNENOKKEL_MILJO} kaster den før noe hentes, så ingenting holdes
 * eller sendes.
 */
export async function sendChatvarsler({ emnehemmelighet, ...valg }: Chatutsendingsvalg): Promise<Utsending> {
  return sendFraKilde(chatvarselkilde(await emnenokkel(emnehemmelighet)), valg)
}
