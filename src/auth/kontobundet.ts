/**
 * Kall til databasen som er bundet til kontoen som satte dem i gang: en
 * lagring som venter når en annen logger inn i fanen, sendes aldri med den
 * nye kontoens innlogging. Klienten er felles for fanen, så kallet tar
 * innloggingen fra økten i det det sendes, kontrollerer at den hører til
 * `bruker`, og sender med akkurat den.
 */
import { AnnenKonto } from './annenkonto'
import { klient } from './klient'

export { ANNEN_KONTO, AnnenKonto } from './annenkonto'

/** Kontoen som er logget inn i fanen nå, eller `null`. */
export async function innlogget(): Promise<string | null> {
  const {
    data: { session },
  } = await klient().auth.getSession()
  return session?.user.id ?? null
}

/**
 * Innloggingen i fanen nå: kontoen og øktens ID fra tilgangstokenet
 * (`session_id`), som er den samme så lenge innloggingen varer (også når
 * tokenet fornyes) og en annen etter en ny innlogging, også med den samme
 * kontoen. `null` når ingen er logget inn.
 */
export async function innlogging(): Promise<string | null> {
  const {
    data: { session },
  } = await klient().auth.getSession()
  if (!session) return null
  return `${session.user.id}:${oktensId(session.access_token) ?? session.access_token}`
}

/** `session_id` i et tilgangstoken (JWT), eller `null` når det ikke kan leses. */
function oktensId(token: string): string | null {
  try {
    const del = token.split('.')[1]!.replace(/-/g, '+').replace(/_/g, '/')
    const id = (JSON.parse(atob(del + '='.repeat((4 - (del.length % 4)) % 4))) as { session_id?: unknown }).session_id
    return typeof id === 'string' && id !== '' ? id : null
  } catch {
    return null
  }
}

/** `klient().rpc(funksjon, argumenter)` med innloggingen til `bruker`, eller {@link AnnenKonto} uten å sende noe. */
export async function rpcForKonto(bruker: string, funksjon: string, argumenter: Record<string, unknown>) {
  const {
    data: { session },
  } = await klient().auth.getSession()
  if (!session || session.user.id !== bruker) throw new AnnenKonto()
  return klient().rpc(funksjon, argumenter).setHeader('Authorization', `Bearer ${session.access_token}`)
}
