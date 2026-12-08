/**
 * Supabase-klienten appen bruker.
 *
 * Økten lagres i en informasjonskapsel og ikke i nettleserens lokale lager.
 * Det er det som gjør innloggingsveggen mulig: en kapsel følger med
 * forespørselen etter den kliniske delen av pakken, slik at kanten kan
 * kontrollere økten før noe utleveres. Se `src/auth/vegg.ts`.
 *
 * Hvor lenge kapslene lever, styres av «Hold meg innlogget» (`oktlagring.ts`).
 *
 * Klienten lages bare når begge innstillingene finnes, slik at et bygg uten
 * dem ikke faller sammen ved innlasting. Mangler de, sier appen fra på
 * innloggingssiden i stedet for å vise en tom skjerm.
 */
import { createBrowserClient } from '@supabase/ssr'
import type { SupabaseClient } from '@supabase/supabase-js'
import { medNokkelgodkjenning } from './nokkelgodkjenning'
import { fetchMedTilgangsvakt } from './tilgangsstans'
import { APPNAVN } from '@delt/identitet'
import { begrensUtlogging, erUtlopt, glemOkten, kakelager, kakevalg, laasFornyelse, lagretKonto, tidTilUtlop, velgHusk } from './oktlagring'

const url = import.meta.env.VITE_SUPABASE_URL
const publiserbarNokkel = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY

export const KONFIGURASJON_MANGLER =
  `Appen mangler oppkoblingen mot brukerdatabasen. Si fra til den som drifter ${APPNAVN}.`

function sikker(): boolean {
  return window.location.protocol === 'https:'
}

/**
 * Navnet Supabase lagrer økten under i kapslene (delt i `.0`, `.1` … når den
 * er lang): det samme som supabase-js utleder av adressen. Endres det, blir
 * alle logget ut.
 */
const OKTNOKKEL = url ? `sb-${new URL(url).hostname.split('.')[0]}-auth-token` : ''

const klienten: SupabaseClient | null =
  url && publiserbarNokkel
    ? createBrowserClient(url, publiserbarNokkel, {
        // Kapselen må følge med på forespørselen etter de bygde filene, og
        // ikke bare på sidevisninger.
        cookieOptions: kakevalg(sikker()),
        cookies: kakelager(document),
        // Tilgangsvakten ser hvert svar (`tilgangsstans.ts`), og den lokale låsen ved grensen for en økt uten «husk», og
        // godkjenningen av en ny tilgangsnøkkel (`nokkelgodkjenning.ts`).
        global: { fetch: begrensUtlogging(laasFornyelse(medNokkelgodkjenning(fetchMedTilgangsvakt), () => oktenErUtlopt())) },
        auth: {
          // Ingenting i innloggingen går gjennom adressefeltet, så
          // URL-gjenkjenning er slått av.
          detectSessionInUrl: false,
          // Tilgangsnøklene (#736, `tilgangsnokler.ts`). Supabase merker
          // dem som eksperimentelle; databasen avgjør hvem som får bruke dem.
          experimental: { passkey: true },
        },
      })
    : null

/** Sant når appen er koblet opp og innlogging er mulig. */
export function erKonfigurert(): boolean {
  return klienten !== null
}

/** Klienten, eller en tydelig feil når oppkoblingen mangler. */
export function klient(): SupabaseClient {
  if (!klienten) throw new Error(KONFIGURASJON_MANGLER)
  return klienten
}

/** Lagrer «Hold meg innlogget» før innloggingen, slik at økten får riktig levetid. */
export function huskOkten(husk: boolean): void {
  velgHusk(document, husk, sikker())
}

/** Sant når en økt som ikke skulle huskes, har nådd grensen sin. */
export function oktenErUtlopt(): boolean {
  return erUtlopt(document)
}

/** Millisekunder til en økt som ikke skulle huskes, når grensen, eller `null`. */
export function tidTilGrensen(): number | null {
  return tidTilUtlop(document)
}

/**
 * Kontoen økten på enheten hører til, lest rett fra kapslene: uten nett, og
 * uten at noe fornyes. `null` når det ikke finnes noen.
 */
export function lagretBruker(): Promise<string | null> {
  return OKTNOKKEL ? lagretKonto(document, OKTNOKKEL) : Promise.resolve(null)
}

/**
 * Sletter økten fra kapslene på enheten. Etter `signOut`, som lar økten stå
 * når Auth ikke kan nås eller fornyelsen feiler.
 */
export function glemOktenPaEnheten(): void {
  if (OKTNOKKEL) glemOkten(document, OKTNOKKEL, sikker())
}
