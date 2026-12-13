import { describe, expect, it } from 'vitest'
import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { byggesAutomatisk, FAGFORHANDSVISNINGSPREFIKS, FAGPREFIKS, GRENREGLER, KOGRENENS_VERCEL } from '../drift/vercelbygg'
import { KOGREN, OKTPREFIKS } from '../kurateringsko/modell'
import { JOBBGRENPREFIKS } from '../kuratorjobb/modell'
import { FORHANDSVISNINGSMERKE, skalBygges } from '../../scripts/vercel-bygg.mjs'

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
