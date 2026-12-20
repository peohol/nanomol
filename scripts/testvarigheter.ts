/**
 * Oppdaterer varighetene testdelene i CI fordeles etter
 * (`src/drift/kontrollomfang/testvarigheter.json`, `docs/testing.md`).
 *
 *   gh run download <kjøring> --pattern 'testspor-*' --dir <mappe>
 *   npm run testvarigheter -- <mappe> …
 *
 * Leser `.varighet`-filene den fullstendige kjøringen skriver ved siden av
 * sporet (`src/__tests__/hjelp/testspor.ts`): én linje per testfil, med stien
 * fra roten og sekundene. Står en testfil i flere kjøringer, brukes snittet.
 * Testfiler kjøringene ikke har med, går ut av fila; fordelingen gir dem
 * medianen til de er målt.
 */
import { readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const UT = join(ROT, 'src/drift/kontrollomfang/testvarigheter.json')

const malinger = (sti: string): string[] =>
  statSync(sti).isDirectory() ? readdirSync(sti).flatMap((navn) => malinger(join(sti, navn))) : sti.endsWith('.varighet') ? [sti] : []

const stier = process.argv.slice(2).filter((a) => a !== '--')
if (stier.length === 0) {
  console.error('Oppgi mappen med sporet fra en fullstendig kjøring (artefaktene testspor-*).')
  process.exit(1)
}

const malt = new Map<string, number[]>()
for (const fil of stier.flatMap(malinger)) {
  for (const linje of readFileSync(fil, 'utf8').split('\n')) {
    const treff = /^(.+\.test\.tsx?) (\d+(?:\.\d+)?)$/.exec(linje)
    if (!treff) continue
    const test = treff[1]!.split(sep).join('/')
    malt.set(test, [...(malt.get(test) ?? []), Number(treff[2])])
  }
}
if (malt.size === 0) {
  console.error('Fant ingen målinger (.varighet) i mappene.')
  process.exit(1)
}

const snitt = (tall: number[]) => Math.round((tall.reduce((s, x) => s + x, 0) / tall.length) * 10) / 10
const linjer = [...malt].sort(([a], [b]) => (a < b ? -1 : 1)).map(([test, sekunder]) => `${JSON.stringify(test)}: ${snitt(sekunder)}`)
writeFileSync(UT, `{\n${linjer.join(',\n')}\n}\n`)
console.log(`${malt.size} testfiler, ${Math.round([...malt.values()].reduce((s, x) => s + snitt(x), 0))} s til sammen → ${relativ(UT)}`)

function relativ(sti: string): string {
  return sti.slice(ROT.length + 1)
}
