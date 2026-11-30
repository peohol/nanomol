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
  /** Feilen databasen gir på neste kall, eller `null`. */
  feil: null as null | { code: string; message: string },
}))

vi.mock('../auth/klient', () => ({
  klient: () => ({
    auth: { getSession: async () => ({ data: { session: t.okt } }) },
    rpc: (navn: string, argumenter: unknown) => {
      const kall = { navn, argumenter, autorisering: null as string | null }
      t.kall.push(kall)
      const error = t.feil
      t.feil = null
      const svar = Promise.resolve({ data: error ? null : { versjon: 'v2' }, error })
      return Object.assign(svar, {
        setHeader: (navn: string, verdi: string) => {
          if (navn === 'Authorization') kall.autorisering = verdi
          return svar
        },
      })
    },
  }),
}))

const { AnnenKonto, ANNEN_KONTO, innlogging, rpcForKonto } = await import('../auth/kontobundet')
const { EndepunktOpptatt } = await import('../chatvarsler/enhet')
const { settFormalvalg } = await import('../enhetsvarsler/api')
const { PAAMINNELSESTJENESTE } = await import('../personal/paaminnelser/api')
const { varselserver } = await import('../chatvarsler/api')

beforeEach(() => {
  t.okt = { user: { id: 'kari' }, access_token: 'token-kari' }
  t.kall = []
  t.feil = null
})

/** Et syntetisk tilgangstoken med `session_id` (ikke signert; bare innholdet leses). */
const token = (innhold: object) => `x.${btoa(JSON.stringify(innhold)).replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_')}.y`

describe('innloggingen (`innlogging`)', () => {
  it('er den samme så lenge innloggingen varer, også når tokenet fornyes, og en annen etter en ny innlogging med den samme kontoen', async () => {
    t.okt = { user: { id: 'kari' }, access_token: token({ sub: 'kari', session_id: 'okt-1', exp: 1 }) }
    const forste = await innlogging()
    t.okt = { user: { id: 'kari' }, access_token: token({ sub: 'kari', session_id: 'okt-1', exp: 2 }) }
    expect(await innlogging()).toBe(forste)
    t.okt = { user: { id: 'kari' }, access_token: token({ sub: 'kari', session_id: 'okt-2', exp: 3 }) }
    expect(await innlogging()).not.toBe(forste)
    t.okt = { user: { id: 'ola' }, access_token: token({ sub: 'ola', session_id: 'okt-1', exp: 4 }) }
    expect(await innlogging()).not.toBe(forste)
  })

  it('er `null` uten innlogging, og tokenet selv når det ikke kan leses', async () => {
    t.okt = null
    expect(await innlogging()).toBeNull()
    t.okt = { user: { id: 'kari' }, access_token: 'ikke-et-jwt' }
    expect(await innlogging()).toBe('kari:ikke-et-jwt')
  })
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

  it('et endepunkt som står på en annen konto hos serveren (PT409), gir EndepunktOpptatt, og andre feil en vanlig feil', async () => {
    const abonnement = { endepunkt: 'https://push.invalid/1', p256dh: 'p', auth: 'a' }
    t.feil = { code: 'PT409', message: 'Endepunktet står på en annen konto.' }
    await expect(varselserver.lagre(abonnement, 'kari')).rejects.toBeInstanceOf(EndepunktOpptatt)
    t.feil = { code: '42501', message: 'nei' }
    const annen = await varselserver.lagre(abonnement, 'kari').catch((e: unknown) => e)
    expect(annen).toBeInstanceOf(Error)
    expect(annen).not.toBeInstanceOf(EndepunktOpptatt)
  })
})
