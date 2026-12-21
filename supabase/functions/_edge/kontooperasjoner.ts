/**
 * Kontooperasjonene som trenger forhøyede rettigheter, samlet ett sted fordi
 * flere endepunkter bruker de samme stegene.
 */
import type { SupabaseContext } from 'npm:@supabase/server@1'
import { erInnloggingsmodus, type Innloggingsmodus } from '../_delt/engangskode.ts'
import { genererMidlertidigPassord } from '../_delt/passord.ts'
import { Avvist } from './kontekst.ts'

type Adminklient = SupabaseContext['supabaseAdmin']

/** Fagmiljøet en ny konto blir medlem av, slik klareringen gir det tilbake. */
export interface Opprettelsesfagmiljo {
  id: string
  navn: string
}

/** Klareringen: fagmiljøet og nøkkelen som kreves for å trekke den tilbake. */
export interface Kontoklarering {
  fagmiljo: Opprettelsesfagmiljo
  reservasjon: string
}

/**
 * Klarerer ett brukernavn for en ny konto i `fagmiljo`, når `aktor` har
 * myndighet til å opprette brukere der (systemarkitekt, eller lokal
 * administrator i fagmiljøet). Uten fagmiljø gjelder standardfagmiljøet.
 * Myndigheten og klareringen avgjøres i databasen i samme kall
 * (`kontooperasjon_klarer_konto`), som gir fagmiljøet og nøkkelen til
 * klareringen tilbake.
 *
 * Databasetriggeren på `auth.users` krever en slik reservasjon, kontrollerer
 * myndigheten på nytt, gir kontoen medlemskapet i fagmiljøet og bruker
 * reservasjonen opp. Den kan bare legges inn med hemmelig nøkkel, og er dermed
 * beviset på at kontoen kommer fra adminveien og ikke fra en selvregistrering.
 */
export async function reserverBrukernavn(
  admin: Adminklient,
  aktor: string,
  brukernavn: string,
  fagmiljo: string | null,
  epost?: string,
): Promise<Kontoklarering> {
  // Med en ekte adresse reserveres den sammen med brukernavnet, og
  // databasen avviser en adresse som alt er i bruk.
  const svar = await kontofunksjon<Opprettelsesfagmiljo & { reservasjon: string }>(admin, 'kontooperasjon_klarer_konto', {
    aktor,
    brukernavn,
    fagmiljo,
    ...(epost === undefined ? {} : { epost }),
  })
  return { fagmiljo: { id: svar.id, navn: svar.navn }, reservasjon: svar.reservasjon }
}

/**
 * Tar reservasjonen tilbake når kontoen likevel ikke ble opprettet. Bare den
 * med nøkkelen fra denne klareringen, så verken en annens klarering av det
 * samme navnet eller et nyere forsøk fra den samme aktøren fjernes.
 */
export async function frigiBrukernavn(admin: Adminklient, brukernavn: string, reservasjon: string): Promise<void> {
  await admin.from('kontoreservasjoner').delete().eq('username', brukernavn).eq('nokkel', reservasjon)
}

/** Hvordan mennesker logger inn nå (`intern.innloggingsmodus`, docs/innlogging.md). */
export async function innloggingsmodus(admin: Adminklient): Promise<Innloggingsmodus> {
  const { data, error } = await admin.rpc('innloggingsmodus')
  if (error) throw error
  if (!erInnloggingsmodus(data)) throw new Error(`Ukjent innloggingsmodus: ${String(data)}`)
  return data
}

/** Avslaget når noe bare gjelder så lenge Nanomol bruker passord. */
export const UTEN_PASSORD = 'Nanomol bruker ikke passord lenger. Brukerne logger inn med en engangskode på e-post.'

/**
 * Svarene fra kontooperasjonene i databasen som er ment for den som kalte,
 * med HTTP-statusen de skal gi. Meldingen skrives i databasen; alt annet blir
 * en generisk feil.
 */
const AVSLAG: Readonly<Record<string, number>> = {
  '42501': 403, // nektet: mangler myndighet
  P0002: 404, // ukjent bruker eller kode
  '22023': 400, // ugyldig forespørsel
  '23505': 409, // e-postadressen er allerede i bruk
  '28000': 401, // innloggingen er ikke fersk nok
  '23514': 409, // ville brutt en regel, som å fjerne den siste administratoren
  '40001': 409, // tilgangene ble endret underveis
  PT409: 409, // feil tilstand: kontoen er ikke klar, eller fagmiljøet er arkivert (#470)
  PT429: 429, // for mange forsøk (#470)
  '55000': 409, // som PT409 fra en database før #470; kan tas ut når den er utrullet
  '55P03': 409, // en annen tilbakestilling av samme konto, eller godkjenning av samme kode, er i gang
}

/**
 * Kaller en av kontooperasjonene i databasen (`kontooperasjon_*`). De
 * kontrollerer selv om den innloggede har myndighet, med den felles låsen
 * holdt, og gjør endringen i samme transaksjon.
 */
export async function kontofunksjon<T>(
  admin: Adminklient,
  navn: string,
  argumenter: Record<string, unknown>,
): Promise<T> {
  const { data, error } = await admin.rpc(navn, argumenter)
  if (error) {
    const status = AVSLAG[error.code ?? '']
    if (status !== undefined) throw new Avvist(error.message, status)
    throw error
  }
  return data as T
}

/**
 * Gir brukeren et nytt midlertidig passord i Auth.
 *
 * Bare passordet: myndigheten kontrolleres, og kontoen settes tilbake i
 * førstegangsoppsett, av kontooperasjonene i databasen før og etter (se
 * `nytt-passord`). Passordet returneres én gang, til den administratoren som
 * ba om det. Det lagres ingen steder og kan ikke hentes fram igjen — mistes
 * det, må det lages et nytt.
 */
export async function settMidlertidigPassord(
  admin: Adminklient,
  brukerId: string,
): Promise<string> {
  const midlertidig = genererMidlertidigPassord()

  const { error } = await admin.auth.admin.updateUserById(brukerId, { password: midlertidig })
  if (error) throw error

  return midlertidig
}
