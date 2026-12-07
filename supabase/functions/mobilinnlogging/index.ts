/**
 * Mobilen godkjenner innloggingen på en PC (#757, docs/mobilinnlogging.md).
 *
 * Kalles av appen på mobilen rett etter en innlogging med tilgangsnøkkel,
 * med koden PC-en viser og kontoen mobilen var logget inn med før nøkkelen
 * (en nøkkel for en annen konto godkjenner ingenting). Databasen avgjør om kontoen og innloggingen holder
 * (`kontooperasjon_mobilinnlogging_forbered`: bryteren, en konto som kan
 * bruke tilgangsnøkler, en fersk innlogging med nøkkel i en økt som fortsatt
 * gjelder, og en åpen kode), og holder forespørselen for denne økten.
 *
 * Så lages en engangsinnlogging for kontoen i Auth (som en lenke på e-post,
 * men ingenting sendes), krypteres til PC-ens offentlige nøkkel, og bare
 * chifferet lagres (`kontooperasjon_mobilinnlogging_godkjenn`). PC-en henter
 * det med hemmeligheten sin og logger inn i en egen økt. Innloggingen selv
 * logges aldri og forlater ikke funksjonen ukryptert.
 */
import { MOBILSVAR, erMobilkode, krypterTil, renMobilkode } from '../_delt/mobilinnlogging.ts'
import { Avvist, endepunkt, tekstfelt } from '../_edge/kontekst.ts'
import { kontofunksjon } from '../_edge/kontooperasjoner.ts'

interface Reservert {
  id: string
  nokkel: string
  epost: string
}

Deno.serve(
  endepunkt(async ({ kropp, innlogget, admin, krav }) => {
    const kode = renMobilkode(tekstfelt(kropp, 'kode'))
    if (!erMobilkode(kode)) throw new Avvist(MOBILSVAR.ukjentKode, 404)

    // Kontoen mobilen var logget inn med før nøkkelen: en nøkkel for en annen konto godkjenner ingenting.
    if (tekstfelt(kropp, 'konto') !== innlogget.id) {
      throw new Avvist(MOBILSVAR.annenKonto, 409)
    }

    const kontroll = { bruker: innlogget.id, krav }
    const [reservert] = await kontofunksjon<Reservert[]>(admin, 'kontooperasjon_mobilinnlogging_forbered', { ...kontroll, kode })
    if (!reservert) throw new Error('Forespørselen kom ikke tilbake fra databasen.')

    try {
      const { data, error } = await admin.auth.admin.generateLink({ type: 'magiclink', email: reservert.epost })
      const innlogging = data?.properties?.hashed_token
      if (error || !innlogging) throw error ?? new Error('Auth ga ingen innlogging.')
      const chiffer = await krypterTil(reservert.nokkel, innlogging)
      await kontofunksjon<null>(admin, 'kontooperasjon_mobilinnlogging_godkjenn', { ...kontroll, foresporsel: reservert.id, chiffer })
    } catch (feil) {
      // En ny godkjenning kan prøves med en gang, i stedet for etter at forespørselen slippes av seg selv.
      await admin.rpc('kontooperasjon_mobilinnlogging_slipp', { ...kontroll, foresporsel: reservert.id }).then(
        () => undefined,
        () => undefined,
      )
      throw feil
    }
    return { ok: true }
  }),
)
