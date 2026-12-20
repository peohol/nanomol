import { afterEach, describe, expect, it, vi } from 'vitest'

const rpc = vi.hoisted(() => vi.fn())
vi.mock('../auth/klient', () => ({ klient: () => ({ rpc }) }))

import { hentLenkemaal } from '../direktelenker/api'
import { meldOktskifte } from '../auth/oktskifte'

afterEach(() => {
  meldOktskifte()
  rpc.mockReset()
})

describe('når kontoen i fanen skifter', () => {
  it('glemmer forhåndsvisningene av lenker', async () => {
    rpc.mockResolvedValue({ data: true, error: null })
    const mal = { slag: 'diskusjon', id: '00000000-0000-0000-0000-000000000001', kommentar: null } as const
    await hentLenkemaal(mal).catch(() => null)
    expect(rpc).toHaveBeenCalledTimes(1)
    // Husket: ingen nye spørsmål.
    await hentLenkemaal(mal).catch(() => null)
    expect(rpc).toHaveBeenCalledTimes(1)

    meldOktskifte()
    await hentLenkemaal(mal).catch(() => null)
    expect(rpc).toHaveBeenCalledTimes(2)
  })
})
