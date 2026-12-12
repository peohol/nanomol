/**
 * Avgjør kontrollomfanget for de samlede endringene mot en grunn
 * (`docs/testing.md`): risikoklassen, om appen skal bygges, og hvilke tester
 * som skal kjøres.
 *
 *   npm run kontrollomfang -- <grunn> [--kjor]
 *
 * Endringene er alt mellom grunnen (felles stamfar med `HEAD`) og
 * arbeidskopien, også det som ikke er lagt til i Git ennå. I CI er grunnen
 * `HEAD^1`, `main` slik PR-en ble slått sammen med den, så hele PR-en teller,
 * ikke bare siste commit.
 *
 * I GitHub Actions skrives `klasse`, `tester` (`alle`, `utvalg` eller
 * `ingen`), `bygg`, `testfiler` og `deler` (JSON for jobbmatrisen) til stegets
 * utdata, og begrunnelsen til sammendraget. Med `--kjor` kjøres testene her og
 * nå, slik arbeidstrådene tester underveis. Kan endringene ikke leses, kjøres
 * alt: omfanget innskrenkes bare når det er sikkert.
 */
import { execFileSync, spawnSync } from 'node:child_process'
import { appendFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { hoyesteKlasse, klassifiser, KRAV, type Klassifisering, type Risikoklasse } from '../src/drift/kontrollomfang/klasser'
import { byggTestgraf, velgTester } from '../src/drift/kontrollomfang/testvalg'

const ROT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const argumenter = process.argv.slice(2).filter((a) => a !== '--')
const kjor = argumenter.includes('--kjor')
const grunn = argumenter.find((a) => !a.startsWith('--'))
if (!grunn) {
  console.error('Oppgi grenen eller commiten endringene skal sammenlignes med, f.eks. origin/main.')
  process.exit(1)
}

/** Delene hele testbatteriet fordeles på i CI, og testfilene per del i et utvalg. */
const DELER_FOR_ALLE = 4
const FILER_PER_DEL = 40

const git = (...args: string[]) =>
  execFileSync('git', args, { cwd: ROT, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'] })
const linjer = (tekst: string) => tekst.split('\n').filter(Boolean)

interface Omfang {
  klasse: Risikoklasse
  tester: 'alle' | 'utvalg' | 'ingen'
  bygg: boolean
  filer: Klassifisering[]
  testfiler: [string, string][]
  merknad?: string
}

function finnOmfang(): Omfang {
  try {
    const stamfar = git('merge-base', grunn!, 'HEAD').trim()
    // Uten omdøpinger: en flyttet fil teller under begge navnene.
    const endrede = [...new Set([...linjer(git('diff', '--name-only', '--no-renames', stamfar)), ...linjer(git('ls-files', '--others', '--exclude-standard'))])].sort()
    const filer = endrede.map(klassifiser)
    if (filer.length === 0) return { klasse: 'dokumentasjon', tester: 'ingen', bygg: false, filer, testfiler: [], merknad: 'Ingen endrede filer.' }
    const klasse = hoyesteKlasse(filer)
    const krav = KRAV[klasse]
    if (krav.tester === 'alle') return { klasse, tester: 'alle', bygg: krav.bygg, filer, testfiler: [] }
    const testfiler = [...velgTester(byggTestgraf(ROT), endrede).valgt]
    return { klasse, tester: testfiler.length > 0 ? 'utvalg' : 'ingen', bygg: krav.bygg, filer, testfiler }
  } catch (feil) {
    const merknad = `Endringene mot ${grunn} kunne ikke vurderes (${(feil as Error).message.split('\n')[0]}), så alt kjøres.`
    return { klasse: 'sikkerhet', tester: 'alle', bygg: true, filer: [], testfiler: [], merknad }
  }
}

const omfang = finnOmfang()
const krav = KRAV[omfang.klasse]
const testtekst = {
  alle: 'alle tester',
  utvalg: `${omfang.testfiler.length} testfiler`,
  ingen: 'ingen tester',
}[omfang.tester]

const sammendrag = [
  `## Kontrollomfang: ${omfang.klasse}`,
  '',
  omfang.merknad ?? `${krav.hvorfor}.`,
  '',
  `**Kjøres:** ${testtekst}${omfang.bygg ? ', typekontroll og bygg' : ''}. Migrasjonskontrollen avgjøres for seg (\`berorer:migrasjoner\`).`,
  '',
  `<details><summary>${omfang.filer.length} endrede filer og klassen hver fikk</summary>`,
  '',
  '| Fil | Klasse | Regel |',
  '| --- | --- | --- |',
  ...omfang.filer.map((f) => `| \`${f.fil}\` | ${f.klasse} | ${f.regel} |`),
  '',
  '</details>',
  ...(omfang.tester === 'utvalg'
    ? [
        '',
        `<details><summary>${omfang.testfiler.length} valgte testfiler og hvorfor</summary>`,
        '',
        ...omfang.testfiler.map(([t, hvorfor]) => `- \`${t}\`: ${hvorfor}`),
        '',
        'De andre testfilene importerer ingen av de endrede filene og viser ikke til dem; den nattlige kjøringen tester alt.',
        '',
        '</details>',
      ]
    : []),
].join('\n')

console.log(sammendrag)
if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${sammendrag}\n`)
if (process.env.GITHUB_OUTPUT) {
  const deler = omfang.tester === 'alle' ? DELER_FOR_ALLE : Math.min(DELER_FOR_ALLE, Math.max(1, Math.ceil(omfang.testfiler.length / FILER_PER_DEL)))
  appendFileSync(
    process.env.GITHUB_OUTPUT,
    [
      `klasse=${omfang.klasse}`,
      `tester=${omfang.tester}`,
      `bygg=${omfang.bygg}`,
      `testfiler=${JSON.stringify(omfang.testfiler.map(([t]) => t))}`,
      `deler=${JSON.stringify(Array.from({ length: deler }, (_, i) => `${i + 1}/${deler}`))}`,
      '',
    ].join('\n'),
  )
}

if (kjor && omfang.tester !== 'ingen') {
  const filtre = omfang.tester === 'alle' ? [] : omfang.testfiler.map(([t]) => t)
  const kjoring = spawnSync('npx', ['vitest', 'run', ...filtre], { cwd: ROT, stdio: 'inherit' })
  process.exit(kjoring.status ?? 1)
}
