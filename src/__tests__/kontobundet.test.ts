/**
 * Kall som er bundet til kontoen som satte dem i gang (`src/auth/kontobundet.ts`):
 * en lagring som venter når en annen logger inn i fanen, sendes aldri med den
 * nye kontoens innlogging, verken for påminnelsene (P6), valgene per formål
 * eller abonnementet på enheten. Bare syntetiske kontoer.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const t = vi.hoisted(() => ({
  okt: null as null | { user: { id: string }; access_token: string },
  kall: [] as { navn: string; argumenter: unknown; autorisering: string | null }[],
}))

vi.mock('../auth/klient', () => ({
  klient: () => ({
    auth: { getSession: async () => ({ data: { session: t.okt } }) },
    rpc: (navn: string, argumenter: unknown) => {
      const kall = { navn, argumenter, autorisering: null as string | null }
      t.kall.push(kall)
      const svar = Promise.resolve({ data: { versjon: 'v2' }, error: null })
      return Object.assign(svar, {
        setHeader: (navn: string, verdi: string) => {
          if (navn === 'Authorization') kall.autorisering = verdi
          return svar
        },
      })
    },
  }),
}))

const { AnnenKonto, ANNEN_KONTO, rpcForKonto } = await import('../auth/kontobundet')
const { settFormalvalg } = await import('../enhetsvarsler/api')
const { PAAMINNELSESTJENESTE } = await import('../personal/paaminnelser/api')
const { varselserver } = await import('../chatvarsler/api')

beforeEach(() => {
  t.okt = { user: { id: 'kari' }, access_token: 'token-kari' }
  t.kall = []
})

describe('kall bundet til kontoen', () => {
  it('sender med innloggingen til kontoen som satte det i gang', async () => {
    await rpcForKonto('kari', 'noe', { a: 1 })
    expect(t.kall).toEqual([{ navn: 'noe', argumenter: { a: 1 }, autorisering: 'Bearer token-kari' }])
  })

  it.each([
    ['en annen er logget inn', { user: { id: 'ola' }, access_token: 'token-ola' }],
    ['ingen er logget inn', null],
  ])('sender ingenting når %s', async (_hva, okt) => {
    t.okt = okt
    await expect(rpcForKonto('kari', 'noe', {})).rejects.toBeInstanceOf(AnnenKonto)
    await expect(rpcForKonto('kari', 'noe', {})).rejects.toThrow(ANNEN_KONTO)
    expect(t.kall).toEqual([])
  })

  it('gjelder påminnelsene, valgene per formål og abonnementet på enheten', async () => {
    const abonnement = { endepunkt: 'https://push.invalid/1', p256dh: 'p', auth: 'a' }
    await PAAMINNELSESTJENESTE.lagre('lab', [], 'v1', 'kari')
    await settFormalvalg('kalender', true, 'kari')
    await varselserver.lagre(abonnement, 'kari')
    expect(t.kall.map((k) => [k.navn, k.autorisering])).toEqual([
      ['personal_lagre_paaminnelser', 'Bearer token-kari'],
      ['sett_enhetsvarselvalg', 'Bearer token-kari'],
      ['lagre_pushabonnement', 'Bearer token-kari'],
    ])
    // Ola har logget inn imens: ingenting av det Kari satte i gang, sendes.
    t.okt = { user: { id: 'ola' }, access_token: 'token-ola' }
    t.kall = []
    await expect(PAAMINNELSESTJENESTE.lagre('lab', [], 'v1', 'kari')).rejects.toBeInstanceOf(AnnenKonto)
    await expect(settFormalvalg('kalender', true, 'kari')).rejects.toBeInstanceOf(AnnenKonto)
    await expect(varselserver.lagre(abonnement, 'kari')).rejects.toBeInstanceOf(AnnenKonto)
    expect(t.kall).toEqual([])
  })
})
