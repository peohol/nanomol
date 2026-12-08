/**
 * Kontrollerer at hvert serverendepunkt i `bygg/server/` kan lastes slik
 * Vercels funksjoner laster det: uten at CommonJS får hente ES-moduler med
 * `require()`. Ellers feiler funksjonen ved første kall i produksjon
 * (`FUNCTION_INVOCATION_FAILED`) selv om bygget og testene er grønne.
 * Løsningen er å merke endepunktet `innebygd` i `vite.server.config.ts`.
 *
 * Kontrollerer også at ingen bygd fil kaller `require()` uten å ha den
 * (`REQUIRE_TOPP`): et slikt kall inne i try/catch feiler stille, så noe
 * slås av uten at lastingen avslører det.
 *
 * Kjøres i `npm run build`, rett etter serverbygget, også på Vercel.
 */
import { execFileSync } from 'node:child_process'
import { readdirSync, readFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const MAPPE = fileURLToPath(new URL('../bygg/server/', import.meta.url))
const KONFIG = fileURLToPath(new URL('../vite.server.config.ts', import.meta.url))

/**
 * Navnet `REQUIRE_TOPP` i konfigurasjonen gir `createRequire`, så den bare står
 * ett sted. Bygget kan døpe om selve `require` (til `require2` o.l.), men ikke dette.
 */
function requireNavn() {
  const treff = readFileSync(KONFIG, 'utf8').match(/export const REQUIRE_TOPP\s*=[^;]*createRequire as (\w+)/)
  if (!treff?.[1]) throw new Error('Fant ikke REQUIRE_TOPP i vite.server.config.ts')
  return treff[1]
}

const filer = readdirSync(MAPPE, { recursive: true }).filter((f) => String(f).endsWith('.mjs')).map(String)
const endepunkter = filer.filter((f) => !f.includes('/') && !/-[\w-]{8}\.mjs$/.test(f))
const harRequire = `${requireNavn()}(import.meta.url)`
/** Et kall til `require(` (eller en omdøpt `require2(`), ikke en metode eller en del av et lengre navn. */
const BART_REQUIRE = /(?<![\w$.])require\d*\s*\(/

let feil = 0
for (const fil of filer) {
  const kode = readFileSync(join(MAPPE, fil), 'utf8')
  if (BART_REQUIRE.test(kode) && !kode.includes(harRequire)) {
    feil++
    console.error(`bygg/server/${fil} kaller require() uten å ha den: merk endepunktet \`innebygd\` i vite.server.config.ts.`)
  }
}
for (const fil of endepunkter) {
  const url = pathToFileURL(join(MAPPE, fil)).href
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
console.log(`Serverendepunktene lastes: ${endepunkter.join(', ')} (${relative(process.cwd(), MAPPE)})`)
