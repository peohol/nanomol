/**
 * Varslene om nye chatmeldinger gjennom appens klient (docs/chatvarsler.md):
 * abonnementet i databasen, nøkkelen fra Edge-funksjonen `chatvarsel`, og
 * enheten (`enhet.ts`) koblet til nettleseren. Utsendingen ber databasen om
 * selv når en melding er lagret; appen sender ingenting.
 */
import { klient } from '../auth/klient'
import { innlogget, rpcForKonto } from '../auth/kontobundet'
import { EndepunktOpptatt, LAASNAVN, lagChatvarsler, type Varselserver } from './enhet'
import { lagVisningslager } from './visning'

const FUNKSJON = 'chatvarsel'

/** Endepunktet står på en annen konto (`lagre_pushabonnement`). */
const OPPTATT = 'PT409'

/** Med `bruker` bare med innloggingen til den kontoen, så abonnementet aldri knyttes til en annen. */
async function rpc(navn: string, argumenter: Record<string, unknown>, bruker?: string): Promise<void> {
  const { error } = await (bruker ? rpcForKonto(bruker, navn, argumenter) : klient().rpc(navn, argumenter))
  if (error?.code === OPPTATT) throw new EndepunktOpptatt()
  if (error) throw new Error('Kunne ikke lagre valget. Prøv igjen.')
}

export const varselserver: Varselserver = {
  nokkel: async () => {
    const { data, error } = await klient().functions.invoke<{ nokkel?: unknown }>(FUNKSJON, { body: { handling: 'nokkel' } })
    if (error || typeof data?.nokkel !== 'string') throw new Error('Varsler kan ikke slås på akkurat nå. Prøv igjen senere.')
    return data.nokkel
  },
  lagre: (a, bruker) => rpc('lagre_pushabonnement', { endepunkt: a.endepunkt, p256dh: a.p256dh, auth: a.auth }, bruker),
  slett: (endepunkt, bruker) => rpc('slett_pushabonnement', { endepunkt }, bruker),
}

/** Hvem varslene på enheten kan vise innhold for (`visning.ts`), eller `null` utenfor en nettleser. */
const visning =
  typeof window === 'undefined'
    ? null
    : lagVisningslager(
        (() => {
          try {
            return window.indexedDB ?? null
          } catch {
            return null
          }
        })(),
      )

/** Fører inn kontoen som er logget inn i nettleseren nå, så tjenestearbeideren vet hvem varslene kan vise innhold for. */
export async function meldInnlogget(bruker: string | null): Promise<void> {
  await visning?.skriv({ innlogget: bruker })
}

/** Varslene på denne enheten, eller `null` utenfor en nettleser. */
export const chatvarsler =
  typeof window === 'undefined'
    ? null
    : lagChatvarsler({
        navigator: window.navigator,
        vindu: window,
        lager: (() => {
          try {
            return window.localStorage
          } catch {
            return null
          }
        })(),
        server: varselserver,
        visning: visning ?? undefined,
        innlogget,
        laas: window.navigator.locks ? <T,>(operasjon: () => Promise<T>) => window.navigator.locks.request(LAASNAVN, operasjon) as Promise<T> : null,
        vedLagerendring: (lytter) => {
          const vedEndring = (h: StorageEvent) => lytter(h.key)
          window.addEventListener('storage', vedEndring)
          return () => window.removeEventListener('storage', vedEndring)
        },
        grunnadresse: document.baseURI,
      })

/**
 * Før utlogging: først, uten nettet, slutter varslene på enheten å vise
 * innhold. Så avsluttes abonnementet på enheten, og slettingen hos serveren
 * sendes mens kontoen er logget inn. Venter høyst tre sekunder; utloggingen
 * går uansett, og avslutningen på enheten (som har egne frister) fortsetter.
 * Står abonnementet igjen, sier innloggingssiden fra (`Uavklartevarsler`);
 * det avsluttes ved neste innlogging på enheten, eller slettes når
 * push-tjenesten sier at det er borte.
 */
export async function avsluttVarslerVedUtlogging(bruker: string | null): Promise<void> {
  if (!chatvarsler || !bruker) return
  await meldInnlogget(null)
  await Promise.race([chatvarsler.vedUtlogging(bruker).catch(() => undefined), new Promise((ferdig) => setTimeout(ferdig, 3000))])
}
