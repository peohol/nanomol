/**
 * Bindingen mellom enheten og kontoen som er logget inn (#805,
 * `src/chatvarsler/binding.ts`): appen binder bare kontoen økten i
 * nettleseren hører til, med grensen for en økt uten «Hold meg innlogget»,
 * og fjerner den når ingen er logget inn og først ved utlogging.
 */
import 'fake-indexeddb/auto'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { bindingFor, lesBinding, losEnheten } from '../chatvarsler/binding'

const kapsler = vi.hoisted(() => ({ bruker: null as string | null, tidTilGrensen: null as number | null }))
vi.mock('../auth/klient', () => ({
  klient: () => {
    throw new Error('ikke i bruk')
  },
  lagretBruker: async () => kapsler.bruker,
  tidTilGrensen: () => kapsler.tidTilGrensen,
}))
vi.mock('../auth/kontobundet', () => ({ innlogget: async () => kapsler.bruker, innlogging: async () => kapsler.bruker, rpcForKonto: async () => ({}) }))

const { avsluttVarslerVedUtlogging, bindTilInnlogget } = await import('../chatvarsler/api')

beforeEach(async () => {
  await losEnheten()
  kapsler.bruker = null
  kapsler.tidTilGrensen = null
})

describe('bindingen', () => {
  it('binder kontoen som er logget inn, uten utløp for en husket økt og med grensen ellers', async () => {
    kapsler.bruker = 'ada'
    await bindTilInnlogget('ada')
    expect(await lesBinding()).toEqual({ konto: 'ada', utloper: null })
    kapsler.tidTilGrensen = 60_000
    const for_ = Date.now()
    await bindTilInnlogget('ada')
    const b = await lesBinding()
    expect(b!.utloper! - for_).toBeGreaterThanOrEqual(60_000)
    expect(b!.utloper! - for_).toBeLessThan(65_000)
  })

  it('binder ikke en konto økten i nettleseren ikke hører til lenger (en fane som ikke har fått med seg en ny innlogging)', async () => {
    kapsler.bruker = 'bo'
    await bindTilInnlogget('bo')
    await bindTilInnlogget('ada')
    expect(await lesBinding()).toEqual({ konto: 'bo', utloper: null })
  })

  it('fjernes når ingen er logget inn, og først ved utlogging', async () => {
    kapsler.bruker = 'ada'
    await bindTilInnlogget('ada')
    await bindTilInnlogget(null)
    expect(await lesBinding()).toBeNull()
    await bindTilInnlogget('ada')
    await avsluttVarslerVedUtlogging('ada')
    expect(await lesBinding()).toBeNull()
  })

  it('går ut ved grensen', () => {
    expect(bindingFor('ada', 1000, 5000)).toEqual({ konto: 'ada', utloper: 6000 })
    expect(bindingFor('ada', -5, 5000)).toEqual({ konto: 'ada', utloper: 5000 })
    expect(bindingFor('ada', null, 5000)).toEqual({ konto: 'ada', utloper: null })
  })
})
