/**
 * PC-ens statusspørring i innloggingen med mobilen (#757,
 * docs/mobilinnlogging.md): når den venter, når den gir opp, og at den aldri
 * logger inn etter at brukeren har forlatt mobilflyten.
 *
 * Supabase er erstattet; databasen prøves i `mobilinnlogging.test.ts`.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { krypterTil, lagMottaker } from '@delt/mobilinnlogging'
import { MOBILMELDING } from '../auth/meldinger'
import type { Pcforesporsel } from '../auth/mobilinnlogging'

const tilstand = vi.hoisted(() => ({
  rpc: vi.fn(async (): Promise<unknown> => ({ data: null, error: null })),
  verifyOtp: vi.fn(async (_valg: unknown) => ({ error: null })),
  huskOkten: vi.fn((_husk: boolean) => {}),
}))

vi.mock('../auth/klient', () => ({
  erKonfigurert: () => true,
  huskOkten: tilstand.huskOkten,
  klient: () => ({ rpc: tilstand.rpc, auth: { verifyOtp: tilstand.verifyOtp } }),
}))

const { sporMobilinnlogging } = await import('../auth/mobilinnlogging')

async function foresporsel(utloperOm = 60_000): Promise<Pcforesporsel> {
  return { id: 'id', kode: 'ABCDE2', utloper: Date.now() + utloperOm, hemmelighet: 'h', mottaker: await lagMottaker() }
}

const avslag = (code: string) => ({ data: null, error: { code, message: 'avslag' } })

beforeEach(() => {
  tilstand.rpc.mockReset()
  tilstand.verifyOtp.mockReset().mockImplementation(async () => ({ error: null }))
  tilstand.huskOkten.mockReset()
})

describe('statusspørringen på PC-en', () => {
  it('gir opp straks når serveren avviser varig, også mens koden gjelder', async () => {
    tilstand.rpc.mockImplementation(async () => avslag('42501'))
    expect(await sporMobilinnlogging(await foresporsel(), false)).toBe(MOBILMELDING.ikkePa)
    tilstand.rpc.mockImplementation(async () => avslag('22023'))
    expect(await sporMobilinnlogging(await foresporsel(), false)).toBe(MOBILMELDING.virketIkke)
  })

  it('venter ved midlertidige feil bare så lenge koden gjelder', async () => {
    tilstand.rpc.mockImplementation(async () => avslag('08006'))
    expect(await sporMobilinnlogging(await foresporsel(), false)).toBe('venter')
    expect(await sporMobilinnlogging(await foresporsel(-10_000), false)).toBe(MOBILMELDING.utlopt)

    tilstand.rpc.mockImplementation(async () => {
      throw new TypeError('Failed to fetch')
    })
    expect(await sporMobilinnlogging(await foresporsel(), false)).toBe('venter')
    expect(await sporMobilinnlogging(await foresporsel(-10_000), false)).toBe(MOBILMELDING.utlopt)
  })

  it('logger inn med det mobilen sendte, med «Hold meg innlogget» slik valget står', async () => {
    const f = await foresporsel()
    tilstand.rpc.mockImplementation(async () => ({ data: [{ status: 'godkjent', chiffer: await krypterTil(f.mottaker.offentlig, 'tokenhash') }], error: null }))
    const vedInnlosning = vi.fn()
    expect(await sporMobilinnlogging(f, true, { vedInnlosning })).toBeNull()
    expect(vedInnlosning).toHaveBeenCalledOnce()
    expect(tilstand.huskOkten).toHaveBeenCalledWith(true)
    expect(tilstand.verifyOtp).toHaveBeenCalledWith({ token_hash: 'tokenhash', type: 'magiclink' })
  })

  it('logger aldri inn når brukeren har forlatt mobilflyten mens svaret var på vei', async () => {
    const f = await foresporsel()
    const avbrudd = new AbortController()
    tilstand.rpc.mockImplementation(async () => {
      avbrudd.abort()
      return { data: [{ status: 'godkjent', chiffer: await krypterTil(f.mottaker.offentlig, 'tokenhash') }], error: null }
    })
    expect(await sporMobilinnlogging(f, true, { signal: avbrudd.signal })).not.toBeNull()
    expect(tilstand.huskOkten).not.toHaveBeenCalled()
    expect(tilstand.verifyOtp).not.toHaveBeenCalled()
  })
})
