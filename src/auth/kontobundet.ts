/**
 * Kall til databasen som er bundet til kontoen som satte dem i gang: en
 * lagring som venter når en annen logger inn i fanen, sendes aldri med den
 * nye kontoens innlogging. Klienten er felles for fanen, så kallet tar
 * innloggingen fra økten i det det sendes, kontrollerer at den hører til
 * `bruker`, og sender med akkurat den.
 */
import { klient } from './klient'

export const ANNEN_KONTO = 'Du er ikke lenger logget inn som den som gjorde valget, så det er ikke lagret.'

/** En annen konto (eller ingen) er logget inn nå: kallet er ikke sendt. */
export class AnnenKonto extends Error {
  constructor() {
    super(ANNEN_KONTO)
    this.name = 'AnnenKonto'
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
