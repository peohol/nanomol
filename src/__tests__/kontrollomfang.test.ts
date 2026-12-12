/**
 * Kontrollomfanget i CI (`docs/testing.md`): klassen hver endret fil får, og
 * hvilke tester en endring velger — prøvd på et lite syntetisk repo og på
 * representative endringer i dette.
 */
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterAll, describe, expect, it } from 'vitest'
import { endredeFiler } from '../drift/kontrollomfang/endringer'
import { hoyesteKlasse, klassifiser, KRAV, type Risikoklasse } from '../drift/kontrollomfang/klasser'
import { byggTestgraf, stimonster, strenger, velgTester } from '../drift/kontrollomfang/testvalg'

const ROT = resolve(dirname(fileURLToPath(import.meta.url)), '../..')

describe('risikoklassene', () => {
  it.each<[string, Risikoklasse]>([
    ['docs/prosjektansvar.md', 'dokumentasjon'],
    ['AGENTS.md', 'dokumentasjon'],
    ['supabase/AGENTS.md', 'dokumentasjon'],
    ['.github/pull_request_template.md', 'dokumentasjon'],
    ['src/styles/forside.css', 'design'],
    ['public/ikon-192.png', 'design'],
    ['src/forside/oppsummering.ts', 'funksjonell'],
    ['src/__tests__/forside.test.ts', 'funksjonell'],
    ['src/data/endringer/ny-endring.json', 'funksjonell'],
    ['src/components/Button.tsx', 'felles'],
    ['src/hooks/useBevart.ts', 'felles'],
    ['src/App.tsx', 'felles'],
    ['package-lock.json', 'felles'],
    ['vite.config.ts', 'felles'],
    ['src/__tests__/hjelp/testdatabase.ts', 'felles'],
    ['scripts/rydd-grener.ts', 'felles'],
    ['src/regler/thc.ts', 'klinisk'],
    ['src/verktoy/motor/plan.ts', 'klinisk'],
    ['src/domain/bands.ts', 'klinisk'],
    ['src/enheter/konsentrasjon.ts', 'klinisk'],
    ['src/forslag/fagside.ts', 'klinisk'],
    ['docs/verktøy-antiepileptika.md', 'dokumentasjon'],
    ['src/data/analytter.json', 'klinisk'],
    ['originaldata/antihypertensiver.docx', 'klinisk'],
    ['supabase/migrations/20261212000000_ny.sql', 'sikkerhet'],
    ['supabase/functions/_delt/brukernavn.ts', 'sikkerhet'],
    ['api/innlogging.ts', 'sikkerhet'],
    ['middleware.ts', 'sikkerhet'],
    ['src/auth/okt.tsx', 'sikkerhet'],
    ['src/personaltilgang.ts', 'sikkerhet'],
    ['.github/workflows/ci.yml', 'sikkerhet'],
    ['src/drift/kontrollomfang/klasser.ts', 'sikkerhet'],
    ['scripts/kontrollomfang.ts', 'sikkerhet'],
    ['en-ukjent-fil.bin', 'sikkerhet'],
  ])('%s er %s', (fil, klasse) => {
    expect(klassifiser(fil).klasse).toBe(klasse)
  })

  it('gir PR-en den høyeste klassen, og full kontroll uten filer', () => {
    const filer = ['docs/a.md', 'src/styles/a.css', 'src/forside/a.ts'].map(klassifiser)
    expect(hoyesteKlasse(filer)).toBe('funksjonell')
    expect(hoyesteKlasse([...filer, klassifiser('src/components/Kort.tsx')])).toBe('felles')
    expect(hoyesteKlasse([])).toBe('sikkerhet')
  })

  it('kjører alt for felleskode, klinisk innhold og sikkerhet, og bygger alt utenom dokumentasjon', () => {
    expect(Object.fromEntries(Object.entries(KRAV).map(([k, v]) => [k, `${v.tester} ${v.bygg}`]))).toEqual({
      dokumentasjon: 'utvalg false',
      design: 'utvalg true',
      funksjonell: 'utvalg true',
      felles: 'alle true',
      klinisk: 'alle true',
      sikkerhet: 'alle true',
    })
  })
})

describe('de endrede filene', () => {
  it('leser filnavn med æ, ø, å og mellomrom uten anførselstegn, også nye filer', () => {
    const rot = mkdtempSync(join(tmpdir(), 'nanomol-endringer-'))
    try {
      const git = (...args: string[]) => execFileSync('git', args, { cwd: rot, stdio: 'pipe' })
      git('init', '-q')
      git('-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '--allow-empty', '-m', 'grunn')
      mkdirSync(join(rot, 'docs'))
      writeFileSync(join(rot, 'docs', 'verktøy-å.md'), 'a')
      writeFileSync(join(rot, 'docs', 'med mellomrom.md'), 'a')
      git('add', '.')
      git('-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '-m', 'endring')
      writeFileSync(join(rot, 'docs', 'ny-æ.md'), 'a')
      const filer = endredeFiler(rot, 'HEAD^1')
      expect(filer).toEqual(['docs/med mellomrom.md', 'docs/ny-æ.md', 'docs/verktøy-å.md'])
      expect(hoyesteKlasse(filer.map(klassifiser))).toBe('dokumentasjon')
    } finally {
      rmSync(rot, { recursive: true, force: true })
    }
  })
})

describe('testvalget i et syntetisk repo', () => {
  const rot = mkdtempSync(join(tmpdir(), 'nanomol-testvalg-'))
  afterAll(() => rmSync(rot, { recursive: true, force: true }))
  const skriv = (fil: string, tekst: string) => {
    mkdirSync(dirname(join(rot, fil)), { recursive: true })
    writeFileSync(join(rot, fil), tekst)
  }
  skriv('src/a.ts', `export const a = 1`)
  skriv('src/b.ts', `import { a } from './a'\nexport const b = a + 1`)
  skriv('src/c.ts', `export const c = 3`)
  skriv('src/delt.ts', `export const d = import.meta.glob('./sider/*.json', { eager: true })`)
  skriv('src/sider/en.json', `{}`)
  skriv('scripts/s.ts', `import { c } from '../src/c'\nconsole.log(c)`)
  skriv('docs/x.md', '# x')
  skriv('docs/y.md', '# y')
  skriv('src/__tests__/b.test.ts', `import { b } from '../b'\n// Leser ikke docs/y.md, bare nevner den.\nimport { readFileSync } from 'node:fs'`)
  skriv('src/__tests__/dok.test.ts', `import { readFileSync } from 'node:fs'\nimport { join } from 'node:path'\nreadFileSync(join(ROT, 'docs', 'x.md'))`)
  skriv('src/__tests__/mappe.test.ts', `import { readdirSync } from 'node:fs'\nreaddirSync(\`\${ROT}/docs/\`)`)
  skriv('src/__tests__/glob.test.ts', `import { d } from '../delt'`)
  skriv('src/__tests__/skript.test.ts', `import { execFileSync } from 'node:child_process'\nexecFileSync('npx', ['vite-node', 'scripts/s.ts'])`)
  skriv('src/__tests__/__snapshots__/glob.test.ts.snap', '')
  const graf = byggTestgraf(rot)
  const valg = (...endrede: string[]) => [...velgTester(graf, endrede).valgt.keys()].sort()

  it('finner testfilene', () => {
    expect(graf.tester).toEqual(['src/__tests__/b.test.ts', 'src/__tests__/dok.test.ts', 'src/__tests__/glob.test.ts', 'src/__tests__/mappe.test.ts', 'src/__tests__/skript.test.ts'])
  })

  it('velger testene som importerer en endret fil, også gjennom andre filer', () => {
    expect(valg('src/a.ts')).toEqual(['src/__tests__/b.test.ts'])
  })

  it('velger en endret test og testen til et endret øyeblikksbilde', () => {
    expect(valg('src/__tests__/dok.test.ts')).toEqual(['src/__tests__/dok.test.ts'])
    expect(valg('src/__tests__/__snapshots__/glob.test.ts.snap')).toEqual(['src/__tests__/glob.test.ts'])
  })

  it('følger import.meta.glob, også til en ny fil i mappen', () => {
    expect(valg('src/sider/en.json')).toEqual(['src/__tests__/glob.test.ts'])
  })

  it('følger skript en test starter, med det de importerer', () => {
    expect(valg('src/c.ts')).toEqual(['src/__tests__/skript.test.ts'])
  })

  it('velger testene som leser et endret dokument eller lister mappen det ligger i', () => {
    expect(valg('docs/x.md')).toEqual(['src/__tests__/dok.test.ts', 'src/__tests__/mappe.test.ts'])
    // `join(ROT, 'docs', …)` kan gjelde hvilken som helst fil i mappen, så den
    // velges også; en sti som bare står i en kommentar, teller ikke.
    expect(valg('docs/y.md')).toEqual(['src/__tests__/dok.test.ts', 'src/__tests__/mappe.test.ts'])
  })

  it('velger ingenting for en fil ingen test når', () => {
    expect(valg('README.md')).toEqual([])
  })

  it('ser bare strengene i koden, ikke kommentarene', () => {
    expect(strenger('a.ts', `// 'docs'\nconst s = \`docs/\${n}.md\`\nconst t = 'x'`)).toBe("`docs/${…}.md`\n'x'")
    expect(stimonster('docs/a.md').test("`docs/${…}.md`")).toBe(true)
    expect(stimonster('src/data/a.json').test("'data'")).toBe(false)
  })
})

describe('testvalget i Nanomol', () => {
  const graf = byggTestgraf(ROT)
  const valg = (...endrede: string[]) => velgTester(graf, endrede).valgt

  it('velger kontrollene av styringsdokumentene når de endres', () => {
    expect([...valg('docs/prosjektansvar.md').keys()]).toContain('src/__tests__/prosjektansvar.test.ts')
    expect([...valg('AGENTS.md').keys()]).toContain('src/__tests__/agentinstrukser.test.ts')
  })

  it('velger testene som bruker en endret modul, og ikke resten', () => {
    const valgt = valg('src/gruppechat/modell.ts')
    expect([...valgt.keys()]).toContain('src/__tests__/gruppechat.test.ts')
    expect(valgt.size).toBeLessThan(graf.tester.length / 4)
  })

  it('følger de virtuelle modulene til det Vite-oppsettet leser, så en ny føring velger endringsloggtestene', () => {
    const valgt = [...valg('src/data/endringer/20991231-000000-abcdef.json').keys()]
    for (const test of ['src/__tests__/endringsloggsider.test.tsx', 'src/__tests__/endringslogg.utproving.test.tsx', 'src/domain/__tests__/endringssider.test.ts']) {
      expect(valgt).toContain(test)
    }
  })

  it('velger få tester for et stilark', () => {
    expect(valg('src/styles/forside.css').size).toBeLessThan(30)
  })
})
