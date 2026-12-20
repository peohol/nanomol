import { describe, expect, it } from 'vitest'
import './hjelp'
import { makeState, onlyDuties } from './fixtures'
import { DEFAULT_ALLOCATION, STATUS_IDS as S } from '@delt/personal/catalog'
import type { AllocationSettings, PlannerState } from '@delt/personal/types'
import { fordelingshensyn } from '../../personal/kalender/Fordelingsforklaring'

/**
 * «Hvordan fordeles vaktene?» (#672, A-FKL-01): punktene følger vektene i
 * fagmiljøets regler, så forklaringen aldri nevner et hensyn som er slått av,
 * og «Beholde …» står alltid (oppdatering bytter ut færrest mulig gyldige vakter).
 */
const med = (allocation: Partial<AllocationSettings>, s: PlannerState = makeState()): PlannerState => ({
  ...s,
  rules: { ...s.rules, allocation: { ...DEFAULT_ALLOCATION, ...allocation } },
})

describe('punktene i «Hvordan fordeles vaktene?»', () => {
  it('med standardvektene står alle hensynene, med historisk utjevning og uten den rene periodeutjevningen', () => {
    const h = fordelingshensyn(makeState())
    expect(h).toEqual([
      'Utjevne forskjeller i tidligere vaktbelastning, basert på rollevekter, individuelle vaktandeler og vaktfritak.',
      'Spre vaktene jevnt over tid.',
      'Unngå at samme medarbeider får vakter tett etter hverandre, også fredag og mandag.',
      'Variere hvilke ukedager medarbeiderne har vakt.',
      'Gi ulike vakter samme dag til medarbeidere i ulike stillinger.',
      'Beholde eksisterende gyldige tildelinger ved oppdatering av planen.',
    ])
  })

  it('et hensyn med vekt 0 nevnes ikke; uten historisk utjevning står utjevningen i perioden', () => {
    const h = fordelingshensyn(med({ historyFairness: 0, shortTerm: 0, spacing: 0, weekday: 0, mixedCategories: 0 }))
    expect(h).toEqual([
      'Fordele vaktene i perioden etter rollevekter, individuelle vaktandeler og vaktfritak.',
      'Beholde eksisterende gyldige tildelinger ved oppdatering av planen.',
    ])
    expect(fordelingshensyn(med({ historyFairness: 0, periodFairness: 0 }))).not.toContainEqual(expect.stringMatching(/rollevekter/))
  })

  it('med bare én vakttype som fordeles, nevnes ikke ulike stillinger samme dag', () => {
    expect(fordelingshensyn(onlyDuties(makeState(), [S.duty1]))).not.toContainEqual(expect.stringMatching(/ulike stillinger/))
  })
})
