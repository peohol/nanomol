import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { byggesAutomatisk, FAGFORHANDSVISNINGSPREFIKS, FAGPREFIKS, GRENREGLER, KOGRENENS_VERCEL } from '../drift/vercelbygg'
import { KOGREN, OKTPREFIKS } from '../kurateringsko/modell'
import { JOBBGRENPREFIKS } from '../kuratorjobb/modell'

/** Hvilke grener Vercel bygger automatisk (`docs/vercel-bygg.md`). */
describe('automatiske Vercel-bygg', () => {
  const vercel = JSON.parse(readFileSync(resolve(__dirname, '../../vercel.json'), 'utf8')) as {
    git?: { deploymentEnabled?: Record<string, boolean> }
    ignoreCommand?: string
  }

  it('vercel.json har grenreglene, og ingen ignoreCommand som ville overstyrt PR-only i prosjektinnstillingen', () => {
    expect(vercel.git?.deploymentEnabled).toEqual(GRENREGLER)
    expect(vercel.ignoreCommand).toBeUndefined()
  })

  it('maskingrenene og Fags samlegrener bygges ikke, heller ikke med en åpen PR', () => {
    for (const gren of [KOGREN, `${OKTPREFIKS}20261208-032854`, `${JOBBGRENPREFIKS}verapamil-0124`, `${JOBBGRENPREFIKS}a/b`, `${FAGPREFIKS}okt-20261209`, `${FAGPREFIKS}a/b`]) {
      expect(byggesAutomatisk(gren), gren).toBe(false)
    }
  })

  it('main, vanlige PR-grener og Fags forhåndsvisninger bygges', () => {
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
