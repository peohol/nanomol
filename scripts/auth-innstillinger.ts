/**
 * Sammenligner Auth-innstillingene i produksjonen med dem Nanomol bestemmer
 * seg for (`src/drift/authInnstillinger.ts`), og legger dem inn.
 *
 *   npm run auth:innstillinger                 sammenligner, endrer ingenting
 *   npm run auth:innstillinger -- --bruk       legger inn innstillingene
 *   npm run auth:innstillinger -- --bruk --krok          også kroken
 *   npm run auth:innstillinger -- --bruk --smtp-nokkel   også SMTP-nøkkelen fra RESEND_SMTP_NOKKEL
 *   npm run auth:innstillinger -- --bruk --tilgangsnokler   også tilgangsnøklene, bare når kroken er på (docs/tilgangsnokler.md)
 *
 * Trenger `SUPABASE_ACCESS_TOKEN`. Nøkkelen skrives aldri ut og leses aldri
 * tilbake; sammenligningen sier bare om det finnes en. Se docs/innlogging.md.
 */
import { avvik, nokkelhindring, valgteInnstillinger } from '../src/drift/authInnstillinger'
import { management, sql } from '../src/drift/managementApi'

const argumenter = new Set(process.argv.slice(2))
const bruk = argumenter.has('--bruk')
const medKrok = argumenter.has('--krok')
const medNokkel = argumenter.has('--smtp-nokkel')
const medTilgangsnokler = argumenter.has('--tilgangsnokler')

async function krokFinnes(): Promise<boolean> {
  const rader = await sql<{ finnes: boolean }>(`select to_regprocedure('public.tilgangstoken_hook(jsonb)') is not null as finnes`)
  return rader[0]?.finnes === true
}

/** Vaktene som avgjør hvem som får bruke tilgangsnøklene (20261206190000_tilgangsnokler.sql). */
async function nokkelvakteneFinnes(): Promise<boolean> {
  const rader = await sql<{ finnes: boolean }>(
    `select to_regprocedure('intern.vokt_ny_tilgangsnokkel()') is not null
        and to_regprocedure('intern.kan_bruke_tilgangsnokler(uuid)') is not null as finnes`,
  )
  return rader[0]?.finnes === true
}

async function main(): Promise<void> {
  if ((medKrok || medTilgangsnokler) && !(await krokFinnes())) {
    throw new Error('Kroken finnes ikke i databasen ennå. Slå den på etter at migrasjonen er rullet ut.')
  }
  if (medTilgangsnokler && !(await nokkelvakteneFinnes())) {
    throw new Error('Vaktene for tilgangsnøklene finnes ikke i databasen ennå. Slå dem på etter at migrasjonen er rullet ut.')
  }
  // Tilgangsnøklene tar med kroken, så kontrollen etter endringen også krever den.
  const onsket = valgteInnstillinger({ krok: medKrok, tilgangsnokler: medTilgangsnokler })

  const faktisk = await management<Record<string, unknown>>('/config/auth')
  const hindring = medTilgangsnokler && bruk ? nokkelhindring(faktisk, medKrok) : null
  if (hindring) throw new Error(hindring)
  const forskjell = avvik(onsket, faktisk)
  for (const { nokkel, onsket: o, faktisk: f } of forskjell) {
    const kort = (v: unknown) => {
      const tekst = typeof v === 'string' ? v.replace(/\s+/g, ' ') : JSON.stringify(v)
      return tekst && tekst.length > 60 ? `${tekst.slice(0, 57)}…` : tekst
    }
    console.log(`avvik ${nokkel}: ${kort(f)} → ${kort(o)}`)
  }
  console.log(
    `SMTP-nøkkel: ${faktisk.smtp_pass ? 'satt' : 'mangler'}; kroken: ${faktisk.hook_custom_access_token_enabled ? 'på' : 'av'}; tilgangsnøkler: ${faktisk.passkey_enabled ? 'på' : 'av'}`,
  )

  if (!bruk) {
    if (forskjell.length > 0) process.exitCode = 1
    return
  }

  const endring: Record<string, unknown> = Object.fromEntries(forskjell.map(({ nokkel, onsket: o }) => [nokkel, o]))
  if (medNokkel) {
    const nokkel = process.env.RESEND_SMTP_NOKKEL
    if (!nokkel) throw new Error('RESEND_SMTP_NOKKEL må være satt.')
    endring.smtp_pass = nokkel
  }
  if (Object.keys(endring).length === 0) {
    console.log('Ingenting å endre.')
    return
  }
  await management('/config/auth', { method: 'PATCH', body: JSON.stringify(endring) })
  const etter = avvik(onsket, await management<Record<string, unknown>>('/config/auth'))
  if (etter.length > 0) throw new Error(`Fortsatt avvik etter endringen: ${etter.map((a) => a.nokkel).join(', ')}`)
  console.log(`Lagt inn: ${Object.keys(endring).filter((k) => k !== 'smtp_pass').length} innstillinger${medNokkel ? ' og SMTP-nøkkelen' : ''}.`)
}

await main()
