/**
 * Kontrollerer at hvert serverendepunkt i `bygg/server/` kan lastes slik
 * Vercels funksjoner laster det: uten at CommonJS får hente ES-moduler med
 * `require()`. Ellers feiler funksjonen ved første kall i produksjon
 * (`FUNCTION_INVOCATION_FAILED`) selv om bygget og testene er grønne.
 * Løsningen er å merke endepunktet `innebygd` i `vite.server.config.ts`.
 *
 * Kjøres i `npm run build`, rett etter serverbygget, også på Vercel.
 */
import { execFileSync } from 'node:child_process'
import { readdirSync } from 'node:fs'
import { fileURLToPath, pathToFileURL } from 'node:url'

const MAPPE = fileURLToPath(new URL('../bygg/server/', import.meta.url))
const endepunkter = readdirSync(MAPPE).filter((f) => f.endsWith('.mjs') && !/-[\w-]{8}\.mjs$/.test(f))

let feil = 0
for (const fil of endepunkter) {
  const url = pathToFileURL(MAPPE + fil).href
  try {
    execFileSync(process.execPath, ['--no-experimental-require-module', '--input-type=module', '-e', `await import(${JSON.stringify(url)})`], {
      stdio: ['ignore', 'ignore', 'pipe'],
      env: { PATH: process.env.PATH },
    })
  } catch (e) {
    feil++
    const melding = String(e.stderr ?? e).split('\n').find((l) => /Error/.test(l)) ?? String(e)
    console.error(`Serverendepunktet ${fil} kan ikke lastes av Vercel: ${melding.trim()}`)
  }
}
if (feil) process.exit(1)
console.log(`Serverendepunktene lastes: ${endepunkter.join(', ')}`)
