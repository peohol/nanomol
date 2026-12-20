/**
 * Lista over ustabile tester i CI (`src/drift/ustabiletester.ts`): hvilke
 * røde jobber som teller, hva loggen sier feilet, og oversikten som skrives.
 */
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import {
  ARBEIDSFLYTER,
  DOGN,
  feiledeTester,
  harUstabile,
  MAKS_TREFF_PER_SOK,
  rodeSomBleGronne,
  SAMLEJOBB,
  sokedogn,
  TITTEL,
  ustabilMarkdown,
  ustabiloversikt,
  utfallAv,
  type Jobbforsok,
} from '../drift/ustabiletester'

let neste = 1
const jobb = (sha: string, navn: string, utfall: Jobbforsok['utfall'], ferdig_kl: string): Jobbforsok => {
  const id = neste++
  return { sha, jobb: navn, id, ferdig_kl, utfall, lenke: `https://github.com/eksempel/repo/actions/runs/1/job/${id}` }
}

describe('røde jobber som ble grønne', () => {
  it('tar med en rød jobb bare når den samme jobben senere ble grønn på den samme commiten', () => {
    const ustabil = jobb('aaa', 'tester / Tester 2/6', 'rod', '2026-12-17T08:00:00Z')
    const jobber = [
      ustabil,
      jobb('aaa', 'tester / Tester 2/6', 'gronn', '2026-12-17T08:10:00Z'),
      // Rød og aldri grønn: en vanlig feil, som ble rettet med en ny commit.
      jobb('bbb', 'tester / Tester 2/6', 'rod', '2026-12-17T09:00:00Z'),
      jobb('ccc', 'tester / Tester 2/6', 'gronn', '2026-12-17T09:30:00Z'),
      // Grønn først og rød etterpå er ikke «rød og så grønn».
      jobb('ddd', 'tester / Tester 1/6', 'gronn', '2026-12-17T10:00:00Z'),
      jobb('ddd', 'tester / Tester 1/6', 'rod', '2026-12-17T10:10:00Z'),
      // En annen jobb på den samme commiten gjør ikke denne grønn.
      jobb('eee', 'tester / Tester 1/6', 'rod', '2026-12-17T11:00:00Z'),
      jobb('eee', 'tester / Tester 3/6', 'gronn', '2026-12-17T11:10:00Z'),
      // Avbrutt er verken rød eller grønn.
      jobb('fff', 'Typekontroll og bygg', 'annet', '2026-12-17T12:00:00Z'),
      jobb('fff', 'Typekontroll og bygg', 'gronn', '2026-12-17T12:10:00Z'),
    ]
    expect(rodeSomBleGronne(jobber)).toEqual([ustabil])
    expect(rodeSomBleGronne([...jobber].reverse())).toEqual([ustabil])
  })

  it('teller en jobb én gang, også når den står i flere forsøk på kjøringen', () => {
    const rod = jobb('aaa', 'tester / Tester 2/6', 'rod', '2026-12-17T08:00:00Z')
    const gronn = jobb('aaa', 'tester / Tester 2/6', 'gronn', '2026-12-17T08:10:00Z')
    expect(rodeSomBleGronne([rod, gronn, rod, gronn])).toEqual([rod])
  })

  it('leser utfallet fra GitHub: tidsavbrudd er rødt, avbrutt og hoppet over er ingen av delene', () => {
    expect(['success', 'failure', 'timed_out', 'cancelled', 'skipped', null].map(utfallAv)).toEqual(['gronn', 'rod', 'rod', 'annet', 'annet', 'annet'])
  })
})

describe('søket etter kjøringene', () => {
  it('spør om ett døgn om gangen, fra døgnet vinduet begynner i til og med i dag, også over et årsskifte', () => {
    expect(sokedogn(new Date('2026-12-30T22:15:00Z'), new Date('2027-01-02T03:00:00Z'))).toEqual(['2026-12-30', '2026-12-31', '2027-01-01', '2027-01-02'])
    expect(sokedogn(new Date('2026-12-20T09:00:00Z'), new Date('2026-12-20T09:00:00Z'))).toEqual(['2026-12-20'])
    const na = new Date('2026-12-20T09:00:00Z')
    expect(sokedogn(new Date(na.getTime() - DOGN * 86_400_000), na)).toHaveLength(DOGN + 1)
  })

  it('skriptet stopper heller enn å skrive en ufullstendig liste når ett søk når grensen hos GitHub', () => {
    const skript = readFileSync('scripts/ustabile-tester.ts', 'utf8')
    expect(MAKS_TREFF_PER_SOK).toBe(1000)
    expect(skript).toContain("'workflow_runs', MAKS_TREFF_PER_SOK)")
    expect(skript).toMatch(/total_count >= tak\)\) throw new Error/)
  })
})

describe('testene loggen melder som feilet', () => {
  const ESC = '\u001b'
  // Linjene slik de står i loggen fra en jobb: tidspunkt, fargekoder og Vitests «FAIL».
  const linje = (resten: string) => `2026-12-17T08:06:50.2242064Z ${ESC}[41m${ESC}[1m FAIL ${ESC}[22m${ESC}[49m ${resten}`
  const LOGG = [
    '\uFEFF2026-12-17T08:05:00.0000000Z Current runner version: 2.338.2',
    `2026-12-17T08:05:17.4111133Z ${ESC}[31m     ${ESC}[31m×${ESC}[31m henter panelene${ESC}[39m${ESC}[33m 1184${ESC}[2mms${ESC}[22m${ESC}[39m`,
    linje(`src/__tests__/fagmiljobytte.test.tsx${ESC}[2m > ${ESC}[22mhentingen ved oppstart${ESC}[2m > ${ESC}[22mhenter panelene, og bare én gang`),
    '2026-12-17T08:06:50.2242999Z AssertionError: expected 0 to be greater than 0',
    // Den samme testen står også i sammendraget til slutt.
    linje(`src/__tests__/fagmiljobytte.test.tsx${ESC}[2m > ${ESC}[22mhentingen ved oppstart${ESC}[2m > ${ESC}[22mhenter panelene, og bare én gang`),
    // En fil som ikke lot seg laste, har ingen test å navngi.
    linje(`src/__tests__/personal/feriefane.test.tsx${ESC}[2m [ src/__tests__/personal/feriefane.test.tsx ]${ESC}[22m`),
    '2026-12-17T08:06:51.0000000Z  Test Files  2 failed | 126 passed (128)',
    '2026-12-17T08:06:51.0000000Z ##[error]Process completed with exit code 1.',
  ].join('\n')

  it('gir «fil > gruppe > test» én gang per test, og bare fila når den ikke lot seg laste', () => {
    expect(feiledeTester(LOGG)).toEqual([
      'src/__tests__/fagmiljobytte.test.tsx > hentingen ved oppstart > henter panelene, og bare én gang',
      'src/__tests__/personal/feriefane.test.tsx',
    ])
  })

  it('gir ingenting for en jobb som feilet uten en test: oppsett, nettverk eller bygg', () => {
    expect(feiledeTester('2026-12-17T08:06:51.0000000Z npm error code ECONNRESET\n2026-12-17T08:06:51.0000000Z ##[error]Process completed with exit code 1.')).toEqual([])
    expect(feiledeTester('')).toEqual([])
  })
})

describe('oversikten', () => {
  const a = jobb('aaa', 'tester / Tester 2/6', 'rod', '2026-12-10T08:00:00Z')
  const b = jobb('bbb', 'tester / Tester 1/6', 'rod', '2026-12-17T08:00:00Z')
  const c = jobb('ccc', 'tester / Tester 2/6', 'rod', '2026-12-18T08:00:00Z')
  const oppsett = jobb('ddd', 'Typekontroll og bygg', 'rod', '2026-12-19T08:00:00Z')
  const samle = jobb('ccc', SAMLEJOBB, 'rod', '2026-12-18T08:01:00Z')
  const oversikt = ustabiloversikt([
    { jobb: c, tester: ['a.test.tsx > én | to', 'b.test.ts > sjelden'] },
    { jobb: a, tester: ['a.test.tsx > én | to'] },
    { jobb: b, tester: ['c.test.ts > nyest'] },
    { jobb: oppsett, tester: [] },
    { jobb: samle, tester: [] },
  ])

  it('samler funnene per test, oftest først og så nyest, med jobbene eldste først', () => {
    expect(oversikt.tester.map((t) => [t.test, t.jobber.map((j) => j.id)])).toEqual([
      ['a.test.tsx > én | to', [a.id, c.id]],
      ['b.test.ts > sjelden', [c.id]],
      ['c.test.ts > nyest', [b.id]],
    ])
  })

  it('fører en rød jobb uten navngitt test for seg, men ikke samlejobben, som bare gjentar de andre', () => {
    expect(oversikt.uten).toEqual([oppsett])
    // Jobben med samlejobbens navn kjørte testene selv før de ble delt: da navngir loggen testen, og den er med.
    expect(ustabiloversikt([{ jobb: samle, tester: ['a.test.tsx > én'] }]).tester).toHaveLength(1)
  })

  it('skriver en tabell med antall og lenker til kjøringene, og sier hva som skal gjøres', () => {
    const tekst = ustabilMarkdown(oversikt, '2026-12-20T01:30:00Z')
    expect(tekst).toContain(`de siste ${DOGN} døgnene, per 2026-12-20`)
    // Leseren får vite hva en gammel dato betyr, og at «samme commit» i en PR ikke alltid er samme kode.
    expect(tekst).toContain(`står her til den siste røde kjøringen er eldre enn ${DOGN} døgn`)
    expect(tekst).toContain('sammenslåingen med `main`')
    expect(tekst).toContain(`| \`a.test.tsx > én \\| to\` | 2 | [2026-12-10](${a.lenke}), [2026-12-18](${c.lenke}) |`)
    expect(tekst.indexOf('a.test.tsx')).toBeLessThan(tekst.indexOf('b.test.ts'))
    expect(tekst).toContain(`uten at loggen navngir en test (oppsett, nettverk eller bygg): 1 ([2026-12-19](${oppsett.lenke}))`)
    expect(tekst).toContain('ingen test kjøres automatisk om igjen')
    expect(harUstabile(oversikt)).toBe(true)
  })

  it('skriver navnet som kode, så tekst fra en logg ikke blir lenker eller omtaler i Issue-et', () => {
    const tekst = ustabilMarkdown(ustabiloversikt([{ jobb: a, tester: ['x.test.ts > hei @noen [lenke](https://eksempel.no) `kode`'] }]), '2026-12-20T01:30:00Z')
    expect(tekst).toContain("| `x.test.ts > hei @noen [lenke](https://eksempel.no) 'kode'` | 1 |")
  })

  it('sier at det ikke er noen når lista er tom, så Issue-et kan lukkes', () => {
    const tom = ustabiloversikt([{ jobb: samle, tester: [] }])
    expect(harUstabile(tom)).toBe(false)
    expect(ustabilMarkdown(tom, '2026-12-20T01:30:00Z')).toContain(`Ingen de siste ${DOGN} døgnene.`)
  })
})

describe('arbeidsflytene', () => {
  const les = (fil: string) => readFileSync(new URL(`../../.github/workflows/${fil}`, import.meta.url), 'utf8')

  it('lista leser arbeidsflytene som finnes, og samlejobben heter det den heter i CI', () => {
    for (const fil of ARBEIDSFLYTER) expect(les(fil)).toContain('uses: ./.github/workflows/tester.yml')
    expect(les('ci.yml')).toContain(`name: ${SAMLEJOBB}\n`)
  })

  it('nattkjøringen skriver lista, og legger den i Issue-et med tittelen herfra', () => {
    const natt = les('fullstendig-testkjoring.yml')
    expect(natt).toContain('npm run -s ustabile-tester --')
    expect(natt).toContain(`TITTEL: '${TITTEL}'`)
  })
})
