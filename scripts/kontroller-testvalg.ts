/**
 * Kontrollerer testvalget mot det testene faktisk leste i en kjøring med
 * sporet på (`scripts/testspor.mjs`, `docs/testing.md`).
 *
 *   npm run -s kontroller:testvalg -- <mappe med spor>
 *
 * For hver fil en test leste, og hver mappe den listet, prøves det om CI ville
 * valgt testen dersom fila (eller en ny fil i mappen) var det eneste som var
 * endret. Gir en fil som endret full kontroll uansett (klassen), er testen med
 * uansett. Ellers er det et hull i valget: kontrollen feiler og sier hvilken
 * test og fil det gjelder, så det kan rettes.
 */
import { appendFileSync, readdirSync, readFileSync } from 'node:fs'
import { dirname, extname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { klassifiser, KRAV } from '../src/drift/kontrollomfang/klasser'
import { byggTestgraf, testvelger } from '../src/drift/kontrollomfang/testvalg'

const ROT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const [mappe] = process.argv.slice(2).filter((a) => a !== '--')
if (!mappe) {
  console.error('Oppgi mappen med sporet.')
  process.exit(1)
}

/** Det hver test leste, etter testfil: `les <fil>` eller `liste <mappe>`. */
const spor = new Map<string, Set<string>>()
for (const fil of readdirSync(mappe).filter((f) => f.endsWith('.spor'))) {
  const [forste, ...resten] = readFileSync(join(mappe, fil), 'utf8').split('\n').filter(Boolean)
  const test = forste?.replace(/^test /, '')
  if (!test) continue
  spor.set(test, new Set([...(spor.get(test) ?? []), ...resten]))
}

/**
 * Mapper rammeverket lister av seg selv, uansett hva testen gjør: Vite lister
 * `public/` (publicDir) hver gang det starter, også i et skript en test kjører
 * (`initPublicFiles`). En ny fil der betyr bare noe for en test som nevner den,
 * og det fanger strengene i testvalget.
 */
const RAMMEVERKETS_MAPPER = new Set(['public'])

/**
 * De tenkte endringene en listet mappe prøves med: en ny fil med hver filtype
 * som alt finnes i mappen, så klassen blir den en reell ny fil ville fått.
 * Uten filer i mappen prøves de vanligste typene.
 */
function nyeFilerI(mappe: string): string[] {
  let typer: string[] = []
  try {
    typer = [...new Set(readdirSync(join(ROT, mappe), { withFileTypes: true }).filter((d) => d.isFile()).map((d) => extname(d.name)))]
  } catch {
    // Mappen finnes ikke lenger; de vanlige typene prøves.
  }
  if (typer.length === 0) typer = ['.md', '.json', '.ts']
  return typer.map((type) => `${mappe}/ny-fil-i-mappen${type}`)
}

const graf = byggTestgraf(ROT)
const velg = testvelger(graf)
const valgCache = new Map<string, Map<string, string>>()
const hull: string[] = []
let provd = 0
for (const [test, linjer] of spor) {
  for (const linje of linjer) {
    const [art, ...stiDeler] = linje.split(' ')
    const sti = stiDeler.join(' ')
    // En ny fil i en listet mappe; en lest fil slik den er.
    if (art === 'liste' && RAMMEVERKETS_MAPPER.has(sti)) continue
    for (const endret of art === 'liste' ? nyeFilerI(sti) : [sti]) {
      if (KRAV[klassifiser(endret).klasse].tester === 'alle' || endret === test) continue
      provd++
      if (!valgCache.has(endret)) valgCache.set(endret, velg([endret]).valgt)
      if (!valgCache.get(endret)!.has(test)) {
        hull.push(`- \`${test}\` ${art === 'liste' ? `lister \`${sti}\` (ny \`${extname(endret)}\`-fil)` : `leser \`${sti}\``}, men velges ikke når den endres`)
      }
    }
  }
}

const sammendrag = [
  '## Kontroll av testvalget',
  '',
  `${spor.size} testfiler med spor, ${provd} lesninger som ikke gir full kontroll uansett.`,
  '',
  hull.length === 0
    ? 'Testvalget tar med hver test for alt den leste.'
    : `**${hull.length} hull i testvalget.** Gjør stien synlig for valget (en streng med stien i testen eller hjelperen som leser), se docs/testing.md:\n\n${hull.join('\n')}`,
].join('\n')
console.log(sammendrag)
if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${sammendrag}\n`)
if (spor.size === 0 || hull.length > 0) process.exit(1)
