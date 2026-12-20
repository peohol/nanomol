import { describe, expect, it } from 'vitest'
import { execFileSync, spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { byggesAutomatisk, FAGFORHANDSVISNINGSPREFIKS, FAGPREFIKS, GRENREGLER, KOGRENENS_VERCEL } from '../drift/vercelbygg'
import { KOGREN, OKTPREFIKS } from '../kurateringsko/modell'
import { JOBBGRENPREFIKS } from '../kuratorjobb/modell'
import { endredeFiler, FORHANDSVISNINGSMERKE, skalBygges, utenDriftseffekt, vedlagteFiler } from '../../scripts/vercel-bygg.mjs'
import { klassifiser } from '../drift/kontrollomfang/klasser'

const ROT = resolve(__dirname, '../..')

/** Hvilke grener Vercel bygger automatisk (`docs/vercel-bygg.md`). */
describe('automatiske Vercel-bygg', () => {
  const vercel = JSON.parse(readFileSync(resolve(ROT, 'vercel.json'), 'utf8')) as {
    git?: { deploymentEnabled?: Record<string, boolean> }
    ignoreCommand?: string
  }

  it('vercel.json har grenreglene og skriptet som avgjør forhåndsvisningene', () => {
    expect(vercel.git?.deploymentEnabled).toEqual(GRENREGLER)
    expect(vercel.ignoreCommand).toBe('node scripts/vercel-bygg.mjs')
  })

  it('maskingrenene og Fags samlegrener bygges ikke, heller ikke med en åpen PR', () => {
    for (const gren of [KOGREN, `${OKTPREFIKS}20261208-032854`, `${JOBBGRENPREFIKS}verapamil-0124`, `${JOBBGRENPREFIKS}a/b`, `${FAGPREFIKS}okt-20261209`, `${FAGPREFIKS}a/b`]) {
      expect(byggesAutomatisk(gren), gren).toBe(false)
    }
  })

  it('main, vanlige PR-grener og Fags forhåndsvisninger slipper gjennom grenreglene', () => {
    for (const gren of ['main', 'claude/project-thread-o9qqsj', 'kurateringsko', 'kurateringsko/annet', 'fagside/x', `${FAGFORHANDSVISNINGSPREFIKS}enalapril`]) {
      expect(byggesAutomatisk(gren), gren).toBe(true)
    }
  })

  it('tolker mønstrene som minimatch: * stopper ved /, ** gjør ikke', () => {
    expect(byggesAutomatisk('a/b', { 'a/*': false })).toBe(false)
    expect(byggesAutomatisk('a/b/c', { 'a/*': false })).toBe(true)
    expect(byggesAutomatisk('a/b/c', { 'a/**': false })).toBe(false)
    expect(byggesAutomatisk('a.b', { 'a*b': false })).toBe(false)
    expect(byggesAutomatisk('axb', { 'a.b': false })).toBe(true)
  })

  it('køgrenen får sin egen vercel.json som slår av alle automatiske bygg', () => {
    expect(JSON.parse(KOGRENENS_VERCEL)).toEqual({ git: { deploymentEnabled: false } })
  })
})

/** En forhåndsvisning bare når noen skal se på den (Peder 13.12.2026, #936). */
describe('Vercels forhåndsvisninger', () => {
  const forhand = (gren: string, melding: string) => skalBygges({ VERCEL_ENV: 'preview', VERCEL_GIT_COMMIT_REF: gren, VERCEL_GIT_COMMIT_MESSAGE: melding }, GRENREGLER).bygg

  it('produksjonen bygges alltid, også uten merke og ved ukjent miljø', () => {
    expect(skalBygges({ VERCEL_ENV: 'production', VERCEL_GIT_COMMIT_REF: 'main', VERCEL_GIT_COMMIT_MESSAGE: 'Fiks' }, GRENREGLER).bygg).toBe(true)
    expect(skalBygges({}, GRENREGLER).bygg).toBe(true)
  })

  it('en vanlig PR-commit uten bestilling stoppes', () => {
    expect(forhand('claude/project-thread-o9qqsj', 'Rett knappen')).toBe(false)
    expect(forhand('claude/x', 'Nevner forhåndsvisning uten klammer')).toBe(false)
    expect(skalBygges({ VERCEL_ENV: 'preview' }, GRENREGLER).bygg).toBe(false)
  })

  it('merket bestiller forhåndsvisningen, i første linje eller lenger ned, med eller uten «å»', () => {
    expect(forhand('claude/x', `Rett knappen ${FORHANDSVISNINGSMERKE}`)).toBe(true)
    expect(forhand('claude/x', `Rett knappen\n\n${FORHANDSVISNINGSMERKE}`)).toBe(true)
    expect(forhand('claude/x', 'Rett knappen [Forhandsvisning]')).toBe(true)
  })

  it('Fags forhåndsvisningsgrener bygges uten bestilling, Fags samlegrener når aldri skriptet', () => {
    expect(forhand(`${FAGFORHANDSVISNINGSPREFIKS}enalapril`, 'Ny fagside')).toBe(true)
    expect(byggesAutomatisk(`${FAGPREFIKS}okt-20261209`)).toBe(false)
  })

  it('skriptet gir Vercels avslutningskoder: 1 bygger, 0 stopper', () => {
    const kjor = (miljo: Record<string, string>) => spawnSync(process.execPath, ['scripts/vercel-bygg.mjs'], { cwd: ROT, env: { PATH: process.env.PATH ?? '', ...miljo }, encoding: 'utf8' })
    expect(kjor({ VERCEL_ENV: 'production', VERCEL_GIT_COMMIT_REF: 'main' }).status).toBe(1)
    const stoppet = kjor({ VERCEL_ENV: 'preview', VERCEL_GIT_COMMIT_REF: 'claude/x', VERCEL_GIT_COMMIT_MESSAGE: 'Rett knappen' })
    expect(stoppet.status).toBe(0)
    expect(stoppet.stdout).toContain('Stoppet')
    expect(kjor({ VERCEL_ENV: 'preview', VERCEL_GIT_COMMIT_REF: 'claude/x', VERCEL_GIT_COMMIT_MESSAGE: `Rett knappen ${FORHANDSVISNINGSMERKE}` }).status).toBe(1)
    expect(kjor({ VERCEL_ENV: 'preview', VERCEL_GIT_COMMIT_REF: `${FAGFORHANDSVISNINGSPREFIKS}a`, VERCEL_GIT_COMMIT_MESSAGE: 'x' }).status).toBe(1)
  })
})

/**
 * Dokumentasjon uten driftseffekt gir ikke produksjonsbygg (app-prinsippene § 8,
 * #1081): bare når alt som er endret siden forrige utrulling, er dokumentasjon.
 */
describe('produksjonsbygg for ren dokumentasjon', () => {
  const vercel = JSON.parse(readFileSync(resolve(ROT, 'vercel.json'), 'utf8')) as Record<string, unknown>
  const vedlagt = vedlagteFiler(vercel)
  const produksjon = (filer: string[] | null) => skalBygges({ VERCEL_ENV: 'production', VERCEL_GIT_COMMIT_REF: 'main' }, GRENREGLER, { filer, vedlagt })

  it('stopper bygget når bare dokumenter er endret, og sier hvorfor', () => {
    const utfall = produksjon(['docs/testing.md', 'README.md', 'docs/verktøy-k4-kontrollgrunnlag.md', '.github/ISSUE_TEMPLATE/oppgave.md'])
    expect(utfall.bygg).toBe(false)
    expect(utfall.grunn).toContain('bare dokumentasjon')
  })

  it('bygger når noe annet også er endret: en føring i endringsloggen, kode, oppsett eller en arbeidsflyt', () => {
    for (const fil of ['src/data/endringer/20261220-073641-55fc5b.json', 'src/App.tsx', 'vercel.json', 'package.json', '.github/workflows/ci.yml', 'supabase/migrations/20261220000000_x.sql', 'scripts/vercel-bygg.mjs']) {
      expect(produksjon(['docs/testing.md', fil]).bygg, fil).toBe(true)
    }
  })

  it('bygger når et dokument som følger med en funksjon ut i produksjonen, er endret', () => {
    // Kurateringsverktøyene leser de to dokumentene når de kjører (`includeFiles` i vercel.json).
    expect(vedlagt).toEqual(['docs/kontrollorinstruks.md', 'docs/kuratorprotokoll.md'])
    for (const fil of vedlagt) expect(produksjon([fil]).bygg, fil).toBe(true)
    expect(vedlagteFiler({ functions: { a: { includeFiles: 'x/{a,b}/{c,d}.md' }, b: { maxDuration: 5 } } })).toEqual(['x/a/c.md', 'x/a/d.md', 'x/b/c.md', 'x/b/d.md'])
    expect(vedlagteFiler({})).toEqual([])
  })

  it('bygger når det ikke er kjent hva som er endret', () => {
    expect(produksjon(null).bygg).toBe(true)
    expect(produksjon([]).bygg).toBe(true)
    expect(utenDriftseffekt([])).toBe(false)
    expect(skalBygges({ VERCEL_ENV: 'production' }, GRENREGLER).bygg).toBe(true)
    // Et ukjent miljø er ikke produksjonen: det bygges som før.
    expect(skalBygges({}, GRENREGLER, { filer: ['docs/testing.md'], vedlagt }).bygg).toBe(true)
  })

  it('en bestilt forhåndsvisning bygges selv om bare dokumenter er endret', () => {
    const forhand = (melding: string) => skalBygges({ VERCEL_ENV: 'preview', VERCEL_GIT_COMMIT_REF: 'claude/x', VERCEL_GIT_COMMIT_MESSAGE: melding }, GRENREGLER, { filer: ['docs/testing.md'], vedlagt })
    expect(forhand(`Se på dette ${FORHANDSVISNINGSMERKE}`).bygg).toBe(true)
    expect(forhand('Rett teksten').bygg).toBe(false)
  })

  it('bruker den samme regelen for dokumentasjon som risikoklassene i CI', () => {
    for (const fil of ['docs/testing.md', 'README.md', '.claude/x.json', '.github/ISSUE_TEMPLATE/oppgave.md']) {
      expect(klassifiser(fil).klasse, fil).toBe('dokumentasjon')
      expect(utenDriftseffekt([fil]), fil).toBe(true)
    }
    for (const fil of ['src/App.tsx', 'docs.ts', 'src/data/endringer/x.json']) {
      expect(klassifiser(fil).klasse, fil).not.toBe('dokumentasjon')
      expect(utenDriftseffekt([fil]), fil).toBe(false)
    }
  })

  it('koden som legges ut, importerer ingen dokumentasjon: bare da er et dokument uten driftseffekt', () => {
    // Regelen (og klassen «dokumentasjon» i CI) hviler på dette. Et dokument appen skal vise,
    // må legges ved en funksjon (`includeFiles`) eller ligge som kode, ikke importeres som Markdown.
    const IMPORT = /(?:\bfrom|\bimport)\s*\(?\s*['"][^'"\n]*\.mdx?(?:\?\w+)?['"]|import\.meta\.glob\([^)]*\.mdx?\b/
    const kode = /\.(?:[cm]?[jt]sx?|css)$/
    const filer = (sti: string): string[] =>
      readdirSync(resolve(ROT, sti), { withFileTypes: true }).flatMap((f) =>
        f.isDirectory() ? (f.name === '__tests__' || f.name === 'node_modules' ? [] : filer(join(sti, f.name))) : kode.test(f.name) && !/\.test\.tsx?$/.test(f.name) ? [join(sti, f.name)] : [],
      )
    const lagtUt = [...['src', 'api', 'supabase/functions'].flatMap(filer), 'middleware.ts', 'vite.config.ts', 'vite.server.config.ts']
    expect(lagtUt.length).toBeGreaterThan(500)
    expect(lagtUt.filter((fil) => IMPORT.test(readFileSync(resolve(ROT, fil), 'utf8')))).toEqual([])
    // Mønsteret kjenner igjen de måtene en slik import kan skrives på.
    for (const linje of ["import tekst from '../docs/a.md'", "import tekst from '../../docs/a.md?raw'", "const t = await import('./b.mdx')", "import.meta.glob('../docs/*.md', { query: '?raw' })", "export { x } from './c.md'"]) expect(IMPORT.test(linje), linje).toBe(true)
    for (const linje of ["const sti = 'docs/a.md'", "// se docs/a.md, importert fra './x'", "import { a } from './mdx'", "import x from './modell'"]) expect(IMPORT.test(linje), linje).toBe(false)
  })

  describe('filene som er endret siden forrige utrulling', () => {
    const git = (mappe: string, ...arg: string[]) =>
      execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', '-c', 'commit.gpgsign=false', ...arg], { cwd: mappe, encoding: 'utf8' }).trim()

    it('leser dem fra git, også navn med æøå, og en fil flyttet inn blant dokumentene står som slettet der den lå', () => {
      const mappe = mkdtempSync(join(tmpdir(), 'nanomol-vercelbygg-'))
      try {
        git(mappe, 'init', '-q')
        mkdirSync(join(mappe, 'docs'))
        mkdirSync(join(mappe, 'src'))
        writeFileSync(join(mappe, 'docs/a.md'), 'a\n')
        writeFileSync(join(mappe, 'src/kode.ts'), 'export const a = 1\n')
        git(mappe, 'add', '-A')
        git(mappe, 'commit', '-q', '-m', 'første')
        const forrige = git(mappe, 'rev-parse', 'HEAD')
        expect(endredeFiler(forrige, mappe)).toEqual([])

        writeFileSync(join(mappe, 'docs/verktøy-blåbær.md'), 'b\n')
        git(mappe, 'add', '-A')
        git(mappe, 'commit', '-q', '-m', 'dokument')
        expect(endredeFiler(forrige, mappe)).toEqual(['docs/verktøy-blåbær.md'])
        expect(utenDriftseffekt(endredeFiler(forrige, mappe)!)).toBe(true)

        renameSync(join(mappe, 'src/kode.ts'), join(mappe, 'docs/kode.md'))
        git(mappe, 'add', '-A')
        git(mappe, 'commit', '-q', '-m', 'flyttet')
        expect(endredeFiler(forrige, mappe)).toEqual(['docs/kode.md', 'docs/verktøy-blåbær.md', 'src/kode.ts'])
        expect(utenDriftseffekt(endredeFiler(forrige, mappe)!)).toBe(false)

        // En commit klonen ikke har, eller noe som ikke er en commit: ukjent, og da bygges det.
        expect(endredeFiler('0123456789abcdef0123456789abcdef01234567', mappe)).toBeNull()
        expect(endredeFiler('HEAD~1', mappe)).toBeNull()
        expect(endredeFiler(undefined, mappe)).toBeNull()
        expect(endredeFiler('', mappe)).toBeNull()
      } finally {
        rmSync(mappe, { recursive: true, force: true })
      }
    })

    it('skriptet bygger produksjonen når ingenting er endret siden forrige utrulling, eller den forrige er ukjent', () => {
      const kjor = (forrige: string) =>
        spawnSync(process.execPath, ['scripts/vercel-bygg.mjs'], { cwd: ROT, env: { PATH: process.env.PATH ?? '', VERCEL_ENV: 'production', VERCEL_GIT_COMMIT_REF: 'main', VERCEL_GIT_PREVIOUS_SHA: forrige }, encoding: 'utf8' })
      expect(kjor('').status).toBe(1)
      expect(kjor('0123456789abcdef0123456789abcdef01234567').status).toBe(1)
    })
  })
})

/**
 * Produksjonsbygget typekontrollerer koden som legges ut, ikke testene og
 * skriptene; CI kontrollerer alt (#1081). En typefeil i en test skal stoppe
 * PR-en, ikke en produksjonssetting.
 */
describe('typekontrollen i produksjonsbygget', () => {
  const json = (fil: string) => JSON.parse(readFileSync(resolve(ROT, fil), 'utf8')) as Record<string, unknown>
  const bygg = json('tsconfig.bygg.json') as { extends: string; include: string[]; exclude: string[]; compilerOptions: Record<string, unknown> }
  const alt = json('tsconfig.json') as { include: string[] }
  const skript = (json('package.json') as { scripts: Record<string, string> }).scripts

  it('bruker de samme reglene som resten, på koden som legges ut: appen, serveren og funksjonene', () => {
    expect(bygg.extends).toBe('./tsconfig.json')
    // Bare mellomlagringen er lagt til; ingen regel er slått av.
    expect(Object.keys(bygg.compilerOptions).sort()).toEqual(['incremental', 'tsBuildInfoFile'])
    expect(String(bygg.compilerOptions.tsBuildInfoFile)).toMatch(/^node_modules\/\.cache\//)
    expect(bygg.include).toEqual(expect.arrayContaining(['src', 'api', 'middleware.ts', 'vite.config.ts', 'vite.server.config.ts']))
    expect(bygg.exclude).toEqual(expect.arrayContaining(['src/**/__tests__', 'src/**/*.test.ts', 'src/**/*.test.tsx']))
    expect(bygg.include.filter((sti) => sti.startsWith('scripts/'))).toEqual([])
  })

  it('kontrollerer ingenting CI ikke også kontrollerer', () => {
    for (const sti of bygg.include) expect(alt.include, sti).toContain(sti)
  })

  it('bygget bruker det snevre oppsettet, og CI typekontrollerer hele repoet før bygget', () => {
    expect(skript.build).toMatch(/^tsc --noEmit -p tsconfig\.bygg\.json && vite build /)
    expect(skript.typecheck).toBe('tsc --noEmit')
    const ci = readFileSync(resolve(ROT, '.github/workflows/ci.yml'), 'utf8')
    const jobb = ci.slice(ci.indexOf('  bygg:\n'), ci.indexOf('  kontroller:\n'))
    expect(jobb.indexOf('run: npm run typecheck')).toBeGreaterThan(0)
    expect(jobb.indexOf('run: npm run build')).toBeGreaterThan(jobb.indexOf('run: npm run typecheck'))
  })
})
