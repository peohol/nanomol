/**
 * Fellesdelen av de privilegerte Edge-funksjonene i OUSFAR.
 *
 * Hver funksjon her følger den samme rekkefølgen, og den ligger ett sted slik
 * at ingen av dem kan komme til å hoppe over et ledd:
 *
 *  1. autentiser den innloggede brukeren
 *  2. fastslå bruker-ID-en fra JWT-en
 *  3. kontroller at kontoen har et aktivt medlemskap (P2.0), og slå opp
 *     profilen server-side
 *  4. valider det som er sendt inn
 *  5. først da: gjør jobben med en klient som har forhøyede rettigheter
 *
 * Ingen rolle slås opp her. Den gamle adminrollen gir ingen myndighet (P2d):
 * hva den innloggede får gjøre (opprette en bruker, gi nytt passord, endre
 * rollen), avgjøres i databasen med den innloggedes ID, i samme kall som
 * handlingen (`kontooperasjoner.ts`, `kontofunksjon`).
 *
 * `withSupabase` fra @supabase/server gjør de to første leddene og svarer
 * selv på forespørsler uten gyldig JWT. Den håndterer også CORS, slik at
 * appen kan kalle funksjonene rett fra nettleseren.
 */
import { withSupabase, type SupabaseContext } from 'npm:@supabase/server@1'
import { innloggingsmetode } from '../_delt/engangskode.ts'
import { AVSLUTTET_MEDLEMSKAP, type Profil } from '../_delt/profil.ts'

/**
 * En feil som skal bli et svar til den som kalte, med en melding vedkommende
 * kan lese. Alt annet som går galt, blir en generisk 500 uten detaljer.
 */
export class Avvist extends Error {
  readonly status: number

  constructor(melding: string, status = 400) {
    super(melding)
    this.status = status
  }
}

/** Det funksjonen får å jobbe med, når alle kontrollene er passert. */
export interface Endepunktinput {
  /** JSON-kroppen, slik den kom. Skal alltid valideres av funksjonen selv. */
  kropp: Record<string, unknown>
  /** Profilen til den innloggede brukeren, lest server-side. */
  innlogget: Profil
  /** Klienten som går utenom radsikkerheten. Brukes bare etter kontrollene. */
  admin: SupabaseContext['supabaseAdmin']
  /** Hvordan økten ble startet (`amr` i det kontrollerte tokenet): `password`, `otp`, eller `null`. */
  metode: string | null
  /**
   * Påstandene i det kontrollerte tokenet (økten, adressen, `amr`), for
   * databasefunksjoner som selv avgjør om innloggingen er fersk nok.
   */
  krav: Record<string, unknown>
}

/** Bygger et endepunkt. Profilen slås opp i profiltabellen — aldri i `user_metadata`, som brukeren selv kan skrive til. */
export function endepunkt(handling: (input: Endepunktinput) => Promise<unknown>): (request: Request) => Promise<Response> {
  return withSupabase({ auth: 'user' }, async (request: Request, ctx: SupabaseContext) => {
    try {
      if (request.method !== 'POST') {
        throw new Avvist('Ukjent forespørsel.', 405)
      }

      const innlogget = await hentInnlogget(ctx)

      const resultat = await handling({
        kropp: await lesKropp(request),
        innlogget,
        admin: ctx.supabaseAdmin,
        metode: innloggingsmetode(ctx.jwtClaims),
        krav: { ...(ctx.jwtClaims ?? {}) },
      })
      return Response.json(resultat ?? { ok: true })
    } catch (feil) {
      if (feil instanceof Avvist) {
        return Response.json({ feil: feil.message }, { status: feil.status })
      }
      // Uventet: logg for vår egen feilsøking, men si ingenting utad. Det
      // som sendes inn kan inneholde passord, og hører ikke hjemme i loggen.
      console.error('Uventet feil i endepunktet:', feil instanceof Error ? feil.message : feil)
      return Response.json({ feil: 'Noe gikk galt. Prøv igjen.' }, { status: 500 })
    }
  })
}

/** Profilen til den som kaller, lest med forhøyede rettigheter. */
async function hentInnlogget(ctx: SupabaseContext): Promise<Profil> {
  const id = ctx.userClaims?.id ?? ctx.jwtClaims?.sub
  if (typeof id !== 'string' || id === '') {
    throw new Avvist('Du er ikke logget inn.', 401)
  }

  const { data, error } = await ctx.supabaseAdmin
    .from('profiles')
    .select('*')
    .eq('id', id)
    .maybeSingle()

  if (error) throw error
  if (!data) throw new Avvist('Kontoen din finnes ikke lenger.', 403)

  // Et gyldig token er ikke nok: kontoen må ha et aktivt medlemskap i et
  // aktivt fagmiljø, eller være systemarkitekt. Avgjøres av den samme regelen
  // som radsikkerheten bruker (`intern.har_aktivt_medlemskap`).
  const { data: aktiv, error: medlemskapsfeil } = await ctx.supabaseAdmin.rpc('kontooperasjon_aktivt_medlemskap', {
    bruker: id,
  })
  if (medlemskapsfeil) throw medlemskapsfeil
  if (aktiv !== true) throw new Avvist(AVSLUTTET_MEDLEMSKAP, 403)
  return data as Profil
}

/** JSON-kroppen, eller et tomt objekt når det ikke fulgte noen med. */
async function lesKropp(request: Request): Promise<Record<string, unknown>> {
  const tekst = await request.text()
  if (tekst.trim() === '') return {}
  try {
    const lest: unknown = JSON.parse(tekst)
    if (lest === null || typeof lest !== 'object' || Array.isArray(lest)) {
      throw new Avvist('Forespørselen var ikke på forventet form.')
    }
    return lest as Record<string, unknown>
  } catch (feil) {
    if (feil instanceof Avvist) throw feil
    throw new Avvist('Forespørselen var ikke på forventet form.')
  }
}

/** Et tekstfelt fra kroppen, med en lesbar feil når det mangler. */
export function tekstfelt(kropp: Record<string, unknown>, navn: string): string {
  const verdi = kropp[navn]
  if (typeof verdi !== 'string') throw new Avvist(`Feltet «${navn}» mangler.`)
  return verdi
}

/** Formen en UUID har. */
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** En bruker-ID fra kroppen, kontrollert mot formen en UUID har. */
export function brukerIdFelt(kropp: Record<string, unknown>, navn = 'brukerId'): string {
  const verdi = tekstfelt(kropp, navn)
  if (!UUID.test(verdi)) throw new Avvist('Ukjent bruker.')
  return verdi
}

/**
 * En valgfri ID fra kroppen: `null` når feltet mangler eller er tomt, ellers
 * kontrollert mot formen en UUID har, med `melding` når den ikke stemmer.
 */
export function valgfriIdFelt(kropp: Record<string, unknown>, navn: string, melding: string): string | null {
  const verdi = kropp[navn]
  if (verdi === undefined || verdi === null) return null
  if (typeof verdi !== 'string' || !UUID.test(verdi)) throw new Avvist(melding)
  return verdi
}
