// @vitest-environment jsdom
/**
 * Grensen for en økt uten «Hold meg innlogget» (docs/innlogging.md): appen
 * låses og logges ut som ved en vanlig utlogging (varslene på enheten
 * avsluttes først), også når nettet ikke svarer, og en sen hendelse fra Auth
 * slipper ikke økten inn igjen. Kapslene og fornyelseslåsen prøves i
 * `innlogging.test.tsx`.
 */
import { act, cleanup, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Session } from '@supabase/supabase-js'
import type { Profil } from '@delt/profil'

const PROFIL: Profil = {
  id: 'bruker-1',
  username: 'kari.n',
  first_name: 'Kari',
  last_name: 'Nordmann',
  role: 'user',
  avatar_path: null,
  must_change_password: false,
  onboarding_completed: true,
  created_at: '2026-09-01T00:00:00Z',
  updated_at: '2026-09-01T00:00:00Z',
}

const OKT = { user: { id: 'bruker-1', email: 'kari@helse.no' }, access_token: 'x.e30.y' } as unknown as Session

const tilstand = vi.hoisted(() => ({
  utlopt: false,
  tidTilGrensen: null as number | null,
  okt: null as Session | null,
  lytter: null as ((hendelse: string, okt: Session | null) => void) | null,
}))

const api = vi.hoisted(() => ({
  hentProfil: vi.fn(async () => PROFIL),
  hentMedlemskapsstatus: vi.fn(async () => 'aktiv'),
  loggUt: vi.fn(async () => {}),
  loggInn: vi.fn(async () => null),
  sendEngangskode: vi.fn(async () => null),
  loggInnMedKode: vi.fn(async () => null),
}))
const varsler = vi.hoisted(() => vi.fn(async (_bruker: string | null) => {}))
const tom = vi.hoisted(() => vi.fn(async () => {}))

vi.mock('../auth/api', () => api)
vi.mock('../auth/mellomlager', () => ({ tomMellomlageret: tom }))
vi.mock('../auth/oktskifte', () => ({ meldOktskifte: () => {} }))
vi.mock('../chatvarsler/api', () => ({ avsluttVarslerVedUtlogging: varsler }))
vi.mock('../auth/klient', () => ({
  erKonfigurert: () => true,
  oktenErUtlopt: () => tilstand.utlopt,
  tidTilGrensen: () => tilstand.tidTilGrensen,
  lagretBruker: async () => 'bruker-1',
  klient: () => ({
    auth: {
      onAuthStateChange: (lytter: (hendelse: string, okt: Session | null) => void) => {
        tilstand.lytter = lytter
        return { data: { subscription: { unsubscribe() {} } } }
      },
      getSession: async () => ({ data: { session: tilstand.okt } }),
    },
  }),
}))

const { OktProvider, useOkt } = await import('../auth/okt')

function Vis() {
  const { tilgang, loggUt } = useOkt()
  return (
    <>
      <p data-testid="tilgang">{tilgang}</p>
      <button type="button" onClick={() => void loggUt()}>
        Logg ut
      </button>
    </>
  )
}

const vist = () => screen.getByTestId('tilgang').textContent

async function apne(): Promise<void> {
  render(
    <OktProvider>
      <Vis />
    </OktProvider>,
  )
  await waitFor(() => expect(vist()).not.toBe('venter'))
}

beforeEach(() => {
  tilstand.utlopt = false
  tilstand.tidTilGrensen = null
  tilstand.okt = OKT
  vi.clearAllMocks()
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

describe('grensen for en økt uten «Hold meg innlogget»', () => {
  it('logger ut før appen vises når grensen er nådd, med varslene til kontoen i kapslene', async () => {
    tilstand.utlopt = true
    await apne()
    expect(vist()).toBe('innlogging')
    expect(varsler).toHaveBeenCalledWith('bruker-1')
    expect(api.loggUt).toHaveBeenCalled()
    expect(varsler.mock.invocationCallOrder[0]).toBeLessThan(api.loggUt.mock.invocationCallOrder[0]!)
    expect(api.hentProfil).not.toHaveBeenCalled()
  })

  it('låser en åpen app akkurat ved grensen, og logger ut som ved en vanlig utlogging', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    tilstand.tidTilGrensen = 60_000
    await apne()
    expect(vist()).toBe('app')
    tilstand.utlopt = true
    await act(async () => {
      vi.advanceTimersByTime(61_000)
    })
    await waitFor(() => expect(vist()).toBe('innlogging'))
    expect(varsler).toHaveBeenCalledWith('bruker-1')
    expect(api.loggUt).toHaveBeenCalledTimes(1)
    expect(tom).toHaveBeenCalled()
  })

  it('slipper ikke en økt inn igjen med en sen hendelse fra Auth forbi grensen', async () => {
    await apne()
    expect(vist()).toBe('app')
    tilstand.utlopt = true
    act(() => tilstand.lytter?.('TOKEN_REFRESHED', OKT))
    await waitFor(() => expect(api.loggUt).toHaveBeenCalled())
    expect(vist()).toBe('innlogging')
  })

  it('låser appen også når utloggingen ikke når Auth', async () => {
    api.loggUt.mockRejectedValueOnce(new Error('nettet er nede'))
    await apne()
    await act(async () => screen.getByRole('button', { name: 'Logg ut' }).click())
    await waitFor(() => expect(vist()).toBe('innlogging'))
    expect(tom).toHaveBeenCalled()
  })
})
