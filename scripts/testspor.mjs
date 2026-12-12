/**
 * Sporer hvilke filer og mapper i repoet testene leser utenom importene
 * (`fs`), slik den nattlige kontrollen av testvalget kan sammenligne med det
 * CI velger ut fra teksten (`src/drift/kontrollomfang/testvalg.ts`,
 * `docs/testing.md`).
 *
 * Gjør ingenting uten miljøvariabelen `NANOMOL_TESTSPOR_FIL`: fila sporet
 * legges til i, som JSON-linjer. Testoppsettet (`src/__tests__/hjelp/testspor.ts`)
 * setter den for hver testfil og laster denne fila også i prosessene testene
 * starter (`NODE_OPTIONS=--import`), så det de leser, telles med.
 *
 * Ren JavaScript, fordi barneprosessene laster den uten Vite.
 */
import fs from 'node:fs'
import { syncBuiltinESMExports } from 'node:module'
import { dirname, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const TILSTAND = Symbol.for('nanomol.testspor')

/** Det som ikke er en del av repoets innhold. */
const UTENFOR = /^(node_modules|\.git|dist)(\/|$)/

/** Kallene som leser en fil (`les`) eller lister en mappe (`liste`), med stien som første argument. */
const KALL = {
  les: ['readFileSync', 'readFile', 'existsSync', 'exists', 'statSync', 'stat', 'lstatSync', 'lstat', 'accessSync', 'access', 'createReadStream', 'openSync', 'open'],
  liste: ['readdirSync', 'readdir', 'opendirSync', 'opendir', 'globSync', 'glob'],
}

/** Repoets relative sti for et argument, eller `undefined` når det er noe annet. */
function repoSti(argument) {
  let sti
  if (typeof argument === 'string') sti = argument
  else if (argument instanceof URL && argument.protocol === 'file:') sti = fileURLToPath(argument)
  else if (Buffer.isBuffer(argument)) sti = argument.toString()
  else return undefined
  const rel = relative(ROT, resolve(sti)).split(sep).join('/')
  if (!rel || rel.startsWith('..') || UTENFOR.test(rel)) return undefined
  return rel
}

function start() {
  if (globalThis[TILSTAND]) return globalThis[TILSTAND]
  const tilstand = { fil: undefined, sett: new Set() }
  globalThis[TILSTAND] = tilstand
  const registrer = (art, argument) => {
    const sti = tilstand.fil && repoSti(argument)
    if (sti) tilstand.sett.add(`${art} ${sti}`)
  }
  for (const [art, navn] of Object.entries(KALL)) {
    for (const n of navn) {
      for (const mal of [fs, fs.promises]) {
        const opprinnelig = mal[n]
        if (typeof opprinnelig !== 'function') continue
        mal[n] = function (argument, ...resten) {
          registrer(art, argument)
          return opprinnelig.call(this, argument, ...resten)
        }
      }
    }
  }
  syncBuiltinESMExports()
  const skriv = fs.appendFileSync.bind(fs)
  tilstand.lagre = () => {
    if (!tilstand.fil || tilstand.sett.size === 0) return
    skriv(tilstand.fil, [...tilstand.sett].map((linje) => `${linje}\n`).join(''))
    tilstand.sett.clear()
  }
  process.on('exit', () => tilstand.lagre())
  return tilstand
}

/** Begynner sporet for en ny testfil i denne prosessen. */
export function sporTil(fil) {
  const tilstand = start()
  tilstand.lagre()
  tilstand.fil = fil
  return tilstand
}

// I en prosess en test har startet: spor straks, til fila testen oppga.
if (process.env.NANOMOL_TESTSPOR_FIL) sporTil(process.env.NANOMOL_TESTSPOR_FIL)
