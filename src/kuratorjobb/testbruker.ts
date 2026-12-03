/**
 * Innloggingen som System Bot (`systembot`), den tekniske kontoen
 * automatikken leser appen med, slik appen logger inn (`docs/kuratorjobber.md`).
 * Brukes av kuratorjobbene, kurateringskøen og kildeovervåkingen i GitHub
 * Actions. Kontoen er en vanlig bruker med Sandkasse som eneste fagmiljø.
 * Passordet og feilmeldingen fra innloggingen skrives aldri ut.
 *
 * Miljøet: `SUPABASE_URL` og `SUPABASE_PUBLISHABLE_KEY` (de offentlige
 * verdiene appen også har) og `OUSFAR_TESTPASSORD` (hemmelig). Brukernavnet er
 * ikke hemmelig og står her. `OUSFAR_TESTBRUKER` er valgfri: et brukernavn som
 * prøves bare når `systembot` ikke kommer inn, slik at automatikken går videre
 * med det gamle navnet til omdøpingen er rullet ut (#698).
 */
import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import { internAuthAdresse } from '@delt/brukernavn'

/** Brukernavnet til den tekniske kontoen (`docs/kuratorjobber.md`, «Sikkerheten»). */
export const SYSTEMBOT = 'systembot'

type Klientlager = (url: string, nokkel: string) => SupabaseClient

const lagKlient: Klientlager = (url, nokkel) => createClient(url, nokkel, { auth: { persistSession: false, autoRefreshToken: false } })

/** Klienten som System Bot, eller grunnen til at det ikke går. */
export async function loggInnSomTestbruker(
  miljo: NodeJS.ProcessEnv = process.env,
  klientlager: Klientlager = lagKlient,
): Promise<{ klient: SupabaseClient } | { feil: string }> {
  const verdi = (navn: string) => miljo[navn]?.trim() || null
  const url = verdi('SUPABASE_URL')
  const nokkel = verdi('SUPABASE_PUBLISHABLE_KEY')
  const passord = miljo.OUSFAR_TESTPASSORD ?? ''
  if (!url || !nokkel) return { feil: 'SUPABASE_URL og SUPABASE_PUBLISHABLE_KEY mangler i miljøet.' }
  if (!passord) return { feil: 'System Bot er ikke satt opp: hemmeligheten OUSFAR_TESTPASSORD mangler (docs/kuratorjobber.md).' }

  const brukernavn = [...new Set([SYSTEMBOT, verdi('OUSFAR_TESTBRUKER')].filter((b): b is string => b !== null))]
  let status: string | number = 'ukjent status'
  for (const navn of brukernavn) {
    let adresse: string
    try {
      adresse = internAuthAdresse(navn)
    } catch {
      continue
    }
    const klient = klientlager(url, nokkel)
    const { error } = await klient.auth.signInWithPassword({ email: adresse, password: passord })
    if (!error) return { klient }
    // Feilmeldingen fra Auth tas ikke med; den kan si noe om kontoen.
    status = error.status ?? status
  }
  return { feil: `System Bot kunne ikke logge inn (${status}). Kontroller passordet i hemmeligheten OUSFAR_TESTPASSORD.` }
}
