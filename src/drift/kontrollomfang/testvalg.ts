/**
 * Hvilke testfiler en endring kan påvirke (`docs/testing.md`), funnet uten å
 * kjøre noe:
 *
 * 1. **Importene.** En test påvirkes av hver fil den importerer, direkte eller
 *    gjennom andre filer: vanlige og dynamiske importer, `export … from`,
 *    `import.meta.glob`, `vi.mock` og `new URL('…', import.meta.url)`.
 * 2. **Det den leser.** Tester og koden de importerer kan lese filer fra disk
 *    (`fs`) eller starte prosesser som gjør det. For filene som gjør det,
 *    sammenlignes teksten med stien til hver endret fil: hele stien, filnavnet
 *    eller en mappe over den. Det velger heller for mange enn for få.
 *
 * Ett unntak snevrer inn: en føring i endringsloggen ({@link MODULDATA}) velger
 * ikke hver test som når de virtuelle modulene et sted i appen, bare dem som
 * selv bruker modulene eller selv leser føringene (Peder 20.12.2026, #1081).
 *
 * Den nattlige kjøringen sporer hva testene faktisk leser, og kontrollerer at
 * dette valget ville tatt med hver av dem (`scripts/kontroller-testvalg.ts`).
 */
import { existsSync, globSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { dirname, join, posix, relative, resolve, sep } from 'node:path'
import ts from 'typescript'

/** Testfilene, som Vitest finner dem (standardmønsteret). */
const TESTMONSTER = '**/*.{test,spec}.?(c|m)[jt]s?(x)'
const UTENFOR = ['node_modules/**', 'dist/**', '.git/**']

/** Aliasene i `vite.config.ts` og `tsconfig.json`. */
const ALIASER: Readonly<Record<string, string>> = { '@delt/': 'supabase/functions/_delt/' }

const ENDELSER = ['', '.ts', '.tsx', '.mts', '.js', '.mjs', '.jsx', '.json', '/index.ts', '/index.tsx', '/index.js']

/** Vite-oppsettet som lager de virtuelle modulene, i den rekkefølgen Vite leter. */
const VITE_OPPSETT = ['vitest.config.ts', 'vite.config.ts', 'vite.config.mts', 'vite.config.js']

/** Kode som leser fra disk eller starter prosesser. */
const LESER_DISK = /['"](node:)?(fs|fs\/promises|child_process)['"]/

/** En streng som ser ut som en sti til en fil: minst én skråstrek og en filendelse. */
const STISTRENG = /^['"`][^'"`\s]*\/[^'"`\s]*\.[A-Za-z0-9]+['"`]$/

const GLOB = /import\.meta\.glob(?:<[^>]*>)?\(\s*(\[[^\]]*\]|'[^']*'|"[^"]*"|`[^`]*`)/g
const EKSTRA_KANTER = [/\bvi\.(?:mock|doMock|importActual|importMock)\(\s*['"`]([^'"`]+)['"`]/g, /new URL\(\s*['"`]([^'"`]+)['"`]\s*,\s*import\.meta\.url\s*\)/g]

export interface Testgraf {
  rot: string
  /** Testfilene, relativt til roten. */
  tester: string[]
  /** Filene hver fil importerer (relativt til roten). */
  kanter: Map<string, Set<string>>
  /**
   * Noder som står for alt de peker på, uten at lukningen går videre derfra:
   * de virtuelle modulene ({@link VIRTUELLE_MODULER}).
   */
  flate: Set<string>
}

/**
 * Noden en import av en virtuell modul (`virtual:ousfar-endringer`) peker på.
 * Modulene lages av Vite-oppsettet, så noden står for oppsettet og alt det
 * importerer som kode, også det som leser filene modulene bygges av
 * (føringene i `src/data/endringer/`). Stier oppsettets kode bare nevner
 * (`'src/main.tsx'` i veggkontrollen), er ikke med: de lager ikke modulene, og
 * ville tatt med nesten hele appen.
 */
export const VIRTUELLE_MODULER = 'virtuelle moduler fra Vite-oppsettet'

/**
 * Dataene de virtuelle modulene bygges av: føringene i endringsloggen. En
 * føring er ikke kode. Den gir appen en ny versjon og en ny linje i loggen, og
 * er den ugyldig, stopper versjonsberegningen: i bygget og i hver test som
 * bruker modulene. En endret føring velger derfor testene som selv leser
 * føringene, og testene som selv bruker modulene ({@link brukerModulene}),
 * ikke hver test som når dem gjennom appen. Den nattlige kjøringen tar alle.
 */
export const MODULDATA = /^src\/data\/endringer\/[^/]+\.json$/

const tilRelativ = (rot: string, absolutt: string) => relative(rot, absolutt).split(sep).join('/')

function losOpp(rot: string, fra: string, spesifikasjon: string): string | undefined {
  const uten = spesifikasjon.replace(/[?#].*$/, '')
  if (uten.startsWith('virtual:')) return VIRTUELLE_MODULER
  let base: string
  const alias = Object.keys(ALIASER).find((a) => uten.startsWith(a))
  if (alias) base = resolve(rot, ALIASER[alias]! + uten.slice(alias.length))
  else if (uten.startsWith('.')) base = resolve(rot, dirname(fra), uten)
  else if (uten.startsWith('/')) base = resolve(rot, `.${uten}`)
  else return undefined
  for (const endelse of ENDELSER) {
    const kandidat = base + endelse
    if (existsSync(kandidat) && statSync(kandidat).isFile()) {
      const rel = tilRelativ(rot, kandidat)
      return rel.startsWith('..') || rel.startsWith('node_modules/') ? undefined : rel
    }
  }
  // En `.js`-import som peker på en TypeScript-fil.
  if (/\.(m?js)$/.test(base)) return losOpp(rot, fra, spesifikasjon.replace(/\.(m?)js$/, '.$1ts'))
  return undefined
}

function globKanter(rot: string, fra: string, tekst: string): string[] {
  const ut: string[] = []
  for (const [, argument] of tekst.matchAll(GLOB)) {
    const monstre = [...argument!.matchAll(/['"`]([^'"`]+)['"`]/g)].map((m) => m[1]!)
    for (const monster of monstre.filter((m) => !m.startsWith('!'))) {
      const aliasert = Object.keys(ALIASER).find((a) => monster.startsWith(a))
      const absolutt = aliasert
        ? resolve(rot, ALIASER[aliasert]! + monster.slice(aliasert.length))
        : monster.startsWith('/')
          ? resolve(rot, `.${monster}`)
          : resolve(rot, dirname(fra), monster)
      for (const treff of globSync(tilRelativ(rot, absolutt), { cwd: rot, exclude: UTENFOR })) ut.push(treff.split(sep).join('/'))
    }
  }
  return ut
}

/** Kantene fra en fil: importene som kode, og stiene kode som leser fra disk, nevner. */
function importerIFil(rot: string, fil: string, tekst: string): { kode: Set<string>; stier: Set<string> } {
  const ut = new Set<string>()
  const stier = new Set<string>()
  if (!/\.(m|c)?[jt]sx?$/.test(fil)) return { kode: ut, stier }
  const spesifikasjoner = ts.preProcessFile(tekst, true, true).importedFiles.map((i) => i.fileName)
  for (const monster of EKSTRA_KANTER) for (const [, s] of tekst.matchAll(monster)) spesifikasjoner.push(s!)
  for (const s of spesifikasjoner) {
    const mal = losOpp(rot, fil, s)
    if (mal && mal !== fil) ut.add(mal)
  }
  for (const mal of globKanter(rot, fil, tekst)) if (mal !== fil) ut.add(mal)
  // Kode som leser fra disk eller starter prosesser, kan kjøre en annen fil
  // (`vite-node scripts/x.ts`): en streng med stien til kode i repoet er da
  // også en avhengighet, med alt den importerer.
  // Det samme gjelder en mappe med kode utenfor appen den går gjennom
  // (`resolve(ROT, 'api')`): filene der er avhengigheter, med det de importerer.
  if (LESER_DISK.test(tekst)) {
    for (const [, sti] of strenger(fil, tekst).matchAll(/['"`]([\w./-]+)['"`]/g)) {
      if (/\.(?:m|c)?[jt]sx?$/.test(sti!)) {
        const mal = losOpp(rot, fil, sti!.startsWith('.') ? sti! : `/${sti}`)
        if (mal && mal !== fil && !ut.has(mal)) stier.add(mal)
        continue
      }
      if (!/[A-Za-z]/.test(sti!)) continue
      const mappe = sti!.startsWith('.') ? resolve(rot, dirname(fil), sti!) : resolve(rot, sti!)
      const rel = tilRelativ(rot, mappe)
      // Mapper i appen (`src/`) går testene gjennom som tekst, og den treffer
      // mønstrene i `stimonster`; å følge importene der ville tatt med nesten alt.
      if (!rel || rel.startsWith('..') || /^(node_modules|\.git|dist|src)(\/|$)/.test(rel) || !existsSync(mappe) || !statSync(mappe).isDirectory()) continue
      for (const kode of readdirSync(mappe)) if (/\.(?:m|c)?[jt]sx?$/.test(kode) && `${rel}/${kode}` !== fil && !ut.has(`${rel}/${kode}`)) stier.add(`${rel}/${kode}`)
    }
  }
  return { kode: ut, stier }
}

/** Bygger grafen fra alle testfilene i repoet. */
export function byggTestgraf(rot: string): Testgraf {
  const tester = globSync(TESTMONSTER, { cwd: rot, exclude: UTENFOR })
    .map((t) => t.split(sep).join('/'))
    .sort()
  const kanter = new Map<string, Set<string>>()
  const kodekanter = new Map<string, Set<string>>()
  const legg = (start: readonly string[]) => {
    const ko = [...start]
    while (ko.length > 0) {
      const fil = ko.pop()!
      if (kanter.has(fil) || fil === VIRTUELLE_MODULER) continue
      let tekst = ''
      try {
        tekst = readFileSync(join(rot, fil), 'utf8')
      } catch {
        // En fil som ikke kan leses, har ingen kanter.
      }
      const { kode, stier } = importerIFil(rot, fil, tekst)
      kodekanter.set(fil, kode)
      kanter.set(fil, new Set([...kode, ...stier]))
      for (const mal of kanter.get(fil)!) if (!kanter.has(mal)) ko.push(mal)
    }
  }
  legg(tester)
  const flate = new Set<string>()
  const oppsett = VITE_OPPSETT.find((f) => existsSync(join(rot, f)))
  if (oppsett && [...kanter.values()].some((k) => k.has(VIRTUELLE_MODULER))) {
    legg([oppsett])
    kanter.set(VIRTUELLE_MODULER, lukningLangs(kodekanter, oppsett))
    flate.add(VIRTUELLE_MODULER)
  }
  return { rot, tester, kanter, flate }
}

function lukningLangs(kanter: Map<string, Set<string>>, start: string, flate: ReadonlySet<string> = new Set()): Set<string> {
  const sett = new Set<string>([start])
  const ko = [start]
  while (ko.length > 0) {
    const fil = ko.pop()!
    for (const mal of kanter.get(fil) ?? []) {
      if (sett.has(mal)) continue
      sett.add(mal)
      if (flate.has(mal)) for (const under of kanter.get(mal) ?? []) sett.add(under)
      else ko.push(mal)
    }
  }
  return sett
}

/** Alle filene en test er avhengig av, også seg selv. */
export function lukning(graf: Testgraf, test: string): Set<string> {
  return lukningLangs(graf.kanter, test, graf.flate)
}

/**
 * Kantene uten det som står bak de virtuelle modulene: lukningen langs dem er
 * det en test er avhengig av som kode den selv importerer, leser eller starter.
 */
function kanterUtenModulene(graf: Testgraf): Map<string, Set<string>> {
  return new Map([...graf.kanter].map(([fil, mal]) => [fil, graf.flate.has(fil) ? new Set<string>() : mal]))
}

/**
 * Om testen selv bruker de virtuelle modulene: den importerer en av dem, eller
 * en fil som gjør det (`src/data/endringslogg.ts`, `src/oppdatering/versjon.ts`).
 */
function brukerModulene(graf: Testgraf, test: string): boolean {
  const nar = (fil: string) => [...(graf.kanter.get(fil) ?? [])].some((mal) => graf.flate.has(mal))
  return nar(test) || [...(graf.kanter.get(test) ?? [])].some(nar)
}

/** Et filmønster som regulært uttrykk: `**` er alt, `*` er alt uten `/`. */
function globRegex(monster: string): RegExp {
  const del = (d: string) => (d === '**/' ? '(?:.*/)?' : d === '**' ? '.*' : d === '*' ? '[^/]*' : regexTekst(d))
  return new RegExp(`^${monster.split(/(\*\*\/?|\*)/).map(del).join('')}$`)
}

const regexTekst = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/**
 * Det i strengene til en fil (`strenger`) som kan vise til den endrede fila
 * `sti`: hele stien eller navnet, eller en mappe over den der en sti slutter
 * (foran anførselstegn eller `${`), som `'docs'`, `'../../supabase/migrations'`
 * eller `` `docs/${navn}` ``. En mappe nevnt midt i en lengre sti teller ikke,
 * for da gjelder stien noe annet i mappen.
 */
export function stimonster(sti: string): RegExp {
  const deler = sti.split('/')
  const slutt = String.raw`/?(?=['"\`]|\$\{)`
  const alternativer = [regexTekst(sti), String.raw`(?<![\w-])${regexTekst(posix.basename(sti))}(?![\w-])`]
  for (let i = deler.length - 1; i >= 1; i--) {
    const mappe = deler.slice(0, i).join('/')
    // Hele den relative stien, eller mappens navn etter en skråstrek
    // (`'../../supabase/migrations'`); en mappe rett under roten også alene
    // (`join(ROT, 'docs')`), som ellers er for vanlige ord (`'data'`).
    alternativer.push(String.raw`(?<![\w.-])${regexTekst(mappe)}${slutt}`, String.raw`/${regexTekst(deler[i - 1]!)}${slutt}`)
    if (i === 1) alternativer.push(String.raw`['"\`]${regexTekst(deler[0]!)}${slutt}`)
  }
  return new RegExp(alternativer.join('|'))
}

/**
 * Strengene i en kildefil, hver med anførselstegnene den står i, og med
 * `${` der en malstreng setter inn noe. Stier i kommentarer teller dermed
 * ikke; det er strengene koden bruker.
 */
export function strenger(fil: string, tekst: string): string {
  const kilde = ts.createSourceFile(fil, tekst, ts.ScriptTarget.Latest, false, fil.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS)
  const ut: string[] = []
  // En relativ sti (`'../'`, `` `../../${fil}` ``) står også som stien fra roten,
  // så `new URL('../', import.meta.url)` i src/__tests__ blir `'src'`.
  const legg = (merke: string, start: string, resten = '') => {
    ut.push(`${merke}${start}${resten}${merke}`)
    if (/^\.\.?\//.test(start)) ut.push(`${merke}${posix.normalize(posix.join(posix.dirname(fil), start)).replace(/\/$/, '')}${resten}${merke}`)
  }
  const besok = (node: ts.Node): void => {
    if (ts.isStringLiteral(node)) legg("'", node.text)
    else if (ts.isNoSubstitutionTemplateLiteral(node)) legg('`', node.text)
    else if (ts.isTemplateExpression(node)) legg('`', node.head.text, node.templateSpans.map((d) => `\${…}${d.literal.text}`).join(''))
    ts.forEachChild(node, besok)
  }
  besok(kilde)
  return ut.join('\n')
}

export interface Testvalg {
  /** Testfilene som skal kjøres, med den første grunnen for hver. */
  valgt: Map<string, string>
}

/**
 * En velger for testene en samlet endring kan påvirke: testfilene som er
 * endret, testene som avhenger av en endret fil, og testene der kode som leser
 * fra disk, viser til en endret fil eller en mappe den ligger i. Velgeren
 * husker avhengighetene og strengene mellom kallene.
 */
export function testvelger(graf: Testgraf): (endrede: readonly string[]) => Testvalg {
  const lukninger = new Map(graf.tester.map((t) => [t, lukning(graf, t)]))
  // Strengene i filene som leser fra disk, og stiene i de andre.
  const tekster = new Map<string, string>()
  const stifiler = new Set<string>()
  const lesStrenger = (fil: string) => {
    if (!tekster.has(fil)) {
      let tekst = ''
      try {
        tekst = readFileSync(join(graf.rot, fil), 'utf8')
      } catch {
        // Slettet eller uleselig: ingen tekst å sammenligne med.
      }
      const alle = /\.(m|c)?[jt]sx?$/.test(fil) ? strenger(fil, tekst) : ''
      // Kode som ikke selv leser fra disk, kan likevel holde stien en test
      // leser (`export const FIL = 'docs/x.md'`); fra den teller hele stier
      // fra roten, ikke navn alene (`import './forside.css'` er en annen fil).
      if (LESER_DISK.test(tekst)) tekster.set(fil, alle)
      else {
        stifiler.add(fil)
        tekster.set(fil, alle.split('\n').filter((s) => STISTRENG.test(s)).join('\n'))
      }
    }
    return tekster.get(fil)!
  }
  // Strenger med `*` er mønstre for stier fra roten (`'**/AGENTS.md'`, `'**'` for
  // en test som går gjennom hele repoet).
  const globbere = new Map<string, RegExp[]>()
  const globber = (fil: string) => {
    if (!globbere.has(fil)) {
      const monstre = [...lesStrenger(fil).matchAll(/^['"`]([^'"`$\s]*\*[^'"`$\s]*)['"`]$/gm)].map((m) => m[1]!)
      globbere.set(fil, monstre.map(globRegex))
    }
    return globbere.get(fil)!
  }
  const lesere = new Map(graf.tester.map((t) => [t, [...lukninger.get(t)!].filter((f) => lesStrenger(f) !== '')]))
  // For en føring i endringsloggen: leserne testen når uten de virtuelle
  // modulene, når den ikke selv bruker modulene (`MODULDATA`).
  const egneLesere = new Map<string, string[]>()
  let utenModulene: Map<string, Set<string>> | undefined
  const lesereAv = (test: string, sti: string) => {
    if (!MODULDATA.test(sti) || brukerModulene(graf, test)) return lesere.get(test)!
    if (!egneLesere.has(test)) {
      const egne = lukningLangs((utenModulene ??= kanterUtenModulene(graf)), test)
      egneLesere.set(test, lesere.get(test)!.filter((f) => egne.has(f)))
    }
    return egneLesere.get(test)!
  }

  return (endrede) => {
    const valgt = new Map<string, string>()
    const endret = new Set(endrede)
    const monstre = endrede.map((sti) => ({ sti, monster: stimonster(sti) }))
    // Et øyeblikksbilde hører til testen med samme navn (`__snapshots__/<test>.snap`).
    const bilder = new Set(endrede.flatMap((f) => /^(.*)__snapshots__\/(.+)\.snap$/.exec(f)?.slice(1).join('') ?? []))
    for (const test of graf.tester) {
      if (endret.has(test) || bilder.has(test)) {
        valgt.set(test, endret.has(test) ? 'testen er endret' : 'øyeblikksbildet er endret')
        continue
      }
      const importert = endrede.find((f) => lukninger.get(test)!.has(f))
      if (importert) {
        valgt.set(test, `importerer ${importert}`)
        continue
      }
      for (const { sti, monster } of monstre) {
        const hel = new RegExp(String.raw`['"\`]${regexTekst(sti)}['"\`]`)
        const leser = lesereAv(test, sti).find((f) =>
          stifiler.has(f) ? hel.test(lesStrenger(f)) : monster.test(lesStrenger(f)) || globber(f).some((g) => g.test(sti)),
        )
        if (leser) {
          valgt.set(test, `${leser === test ? 'testen' : leser} viser til ${sti}`)
          break
        }
      }
    }
    return { valgt }
  }
}

/** Testene en samlet endring kan påvirke (se `testvelger`). */
export const velgTester = (graf: Testgraf, endrede: readonly string[]): Testvalg => testvelger(graf)(endrede)
