/**
 * Oppretter den første administratoren i OUSFAR.
 *
 * Kjøres med `npm run bootstrap:admin` mot et prosjekt som har fått
 * migrasjonene. Skriptet er idempotent: finnes kontoen fra før, blir
 * passordet stående urørt, og skriptet sørger bare for at profilen har
 * adminrollen og tildelingene som følger med den.
 *
 * Miljøvariabler:
 *   SUPABASE_URL            prosjektets URL (VITE_SUPABASE_URL godtas også)
 *   SUPABASE_SECRET_KEY     hemmelig nøkkel — aldri i klientkode eller i repoet
 *   BOOTSTRAP_ADMIN_USERNAME
 *   BOOTSTRAP_ADMIN_EMAIL     adressen administratoren logger inn med en
 *                             engangskode til (docs/innlogging.md); da
 *                             trengs ikke noe passord
 *   BOOTSTRAP_ADMIN_PASSWORD  ellers: midlertidig passord, bare ved
 *                             førstegangsopprettelse
 *
 * Passordet skrives aldri ut og lagres ingen steder.
 */
import { createClient } from '@supabase/supabase-js'
import {
  brukernavnFeil,
  internAuthAdresse,
  normaliserBrukernavn,
} from '../supabase/functions/_delt/brukernavn.ts'
import { epostFeil, normaliserEpost } from '../supabase/functions/_delt/epost.ts'

function kreves(...navn: string[]): string {
  for (const n of navn) {
    const verdi = process.env[n]
    if (verdi) return verdi
  }
  throw new Error(`Miljøvariabelen ${navn.join(' eller ')} mangler.`)
}

const url = kreves('SUPABASE_URL', 'VITE_SUPABASE_URL')
const hemmelig = kreves('SUPABASE_SECRET_KEY', 'SUPABASE_SERVICE_ROLE_KEY')
const brukernavn = normaliserBrukernavn(kreves('BOOTSTRAP_ADMIN_USERNAME'))
const epost = process.env.BOOTSTRAP_ADMIN_EMAIL ? normaliserEpost(process.env.BOOTSTRAP_ADMIN_EMAIL) : null
const passord = epost === null ? kreves('BOOTSTRAP_ADMIN_PASSWORD') : null

const feil = brukernavnFeil(brukernavn)
if (feil) throw new Error(`BOOTSTRAP_ADMIN_USERNAME: ${feil}`)
const adressefeil = epost === null ? null : epostFeil(epost)
if (adressefeil) throw new Error(`BOOTSTRAP_ADMIN_EMAIL: ${adressefeil}`)

const admin = createClient(url, hemmelig, {
  auth: { autoRefreshToken: false, persistSession: false },
})

/**
 * Gir kontoen adminrollen og lokal administratortildeling i sitt primære
 * fagmiljø, og gjør den til systemarkitekt hvis det ikke finnes noen
 * (docs/fagmiljoer.md, «Myndighet over kontoer»). Uten det kunne den første
 * administratoren i et nytt prosjekt ikke administrere de andre kontoene.
 */
async function sikreAdminrolle(id: string): Promise<void> {
  const { error } = await admin.rpc('kontooperasjon_forste_administrator', { bruker: id })
  if (error) throw error
}

const { data: fra_for, error: oppslagsfeil } = await admin
  .from('profiles')
  .select('id')
  .eq('username', brukernavn)
  .maybeSingle()
if (oppslagsfeil) throw oppslagsfeil

if (fra_for) {
  await sikreAdminrolle(fra_for.id)
  console.log(`«${brukernavn}» finnes fra før. Innloggingen er urørt; adminrollen er på plass.`)
} else {
  // Klareringen databasetriggeren krever. Den kan bare legges inn med
  // hemmelig nøkkel, og brukes opp i det kontoen opprettes.
  const { error: reservasjonsfeil } = await admin
    .from('kontoreservasjoner')
    .upsert({ username: brukernavn, reservert_kl: new Date().toISOString(), epost })
  if (reservasjonsfeil) throw reservasjonsfeil

  const { data: opprettet, error: opprettelsesfeil } = await admin.auth.admin.createUser({
    email: epost ?? internAuthAdresse(brukernavn),
    ...(passord === null ? {} : { password: passord }),
    email_confirm: true,
  })
  if (opprettelsesfeil) {
    await admin.from('kontoreservasjoner').delete().eq('username', brukernavn)
    throw opprettelsesfeil
  }

  const id = opprettet.user?.id
  if (!id) throw new Error('Auth opprettet ingen bruker')

  const { error: profilfeil } = await admin
    .from('profiles')
    .update({ must_change_password: passord !== null, onboarding_completed: false })
    .eq('id', id)
  if (profilfeil) throw profilfeil
  await sikreAdminrolle(id)

  console.log(
    passord === null
      ? `«${brukernavn}» er opprettet som administrator, og logger inn med en engangskode sendt til ${epost}.`
      : `«${brukernavn}» er opprettet som administrator, med det midlertidige passordet fra BOOTSTRAP_ADMIN_PASSWORD. Det må byttes ved første innlogging.`,
  )
}
