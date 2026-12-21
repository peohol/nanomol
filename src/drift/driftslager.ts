/**
 * Driftsfilene: filer driftsskriptene tar vare på mellom kjøringene, som
 * historikken til databasemålingen (`docs/db-maling.md`). De ligger i
 * `intern.driftsfiler`, som verken appen eller tjenesterollen når, og ikke som
 * artefakter i GitHub, som alle innloggede kan laste ned fra et offentlig
 * repo. Arbeidsflytene skriver med tilgangstokenet; agentene leser dem med
 * den skrivebeskyttede spørringen i Management API, uten noen annen nøkkel.
 */
import { sql } from './managementApi'

/** Navnet som SQL-tekst; navnene er faste i koden, men sjekkes likevel. */
function navnet(navn: string): string {
  if (!/^[a-z0-9][a-z0-9._-]*$/.test(navn)) throw new Error(`Ugyldig navn på driftsfil: ${navn}`)
  return `'${navn}'`
}

/** Innholdet i en driftsfil, eller `null` når den ikke finnes. */
export async function lesDriftsfil(navn: string): Promise<Buffer | null> {
  const [rad] = await sql<{ innhold: string }>(`select encode(innhold, 'base64') innhold from intern.driftsfiler where navn = ${navnet(navn)}`)
  return rad ? Buffer.from(rad.innhold, 'base64') : null
}

/**
 * Skriver en driftsfil. `erstatt` er bare satt når filen ble lest først: en
 * ny fil lages uten å kunne overskrive en som finnes, så en lesing som så ut
 * som «finnes ikke», aldri sletter det som er lagret.
 */
export async function skrivDriftsfil(navn: string, innhold: Buffer, erstatt: boolean): Promise<void> {
  const verdi = `decode('${innhold.toString('base64')}', 'base64')`
  await sql(
    `insert into intern.driftsfiler (navn, innhold) values (${navnet(navn)}, ${verdi})` +
      (erstatt ? ' on conflict (navn) do update set innhold = excluded.innhold, endret_kl = now()' : ''),
    { skriver: true },
  )
}
