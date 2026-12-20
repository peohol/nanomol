// @vitest-environment jsdom
/**
 * Stoffregisterkilden når fanen blir synlig igjen (#1076): registeret hentes
 * på nytt bare når det som vises, er gammelt, eller ikke er hentet.
 */
import { act, cleanup, renderHook, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Registerlager } from '../stoffregister/api'
import { REGISTERET_ER_GAMMELT_MS, useLagStoffregisterkilde } from '../stoffregister/Stoffregisterkilde'
import type { Registerdatabase } from '../stoffregister/modell'

const TOMT: Registerdatabase = { sider: [], struktur: { kategorier: [], plasseringer: [], status: [] } }

/** Kilden over et lager som bare leses; ingen av testene endrer noe. */
function visKilde(les: Registerlager['les']) {
  const lager = { les, rydd: async () => 0 } as unknown as Registerlager
  return renderHook(() => useLagStoffregisterkilde({ lager, admin: false, kanEndre: false }))
}

function settSynlig(er: boolean) {
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => (er ? 'visible' : 'hidden') })
}
/** Fanen skjules, tiden går, og fanen vises igjen. */
async function bortI(ms: number) {
  await act(async () => {
    settSynlig(false)
    document.dispatchEvent(new Event('visibilitychange'))
    vi.setSystemTime(Date.now() + ms)
    settSynlig(true)
    document.dispatchEvent(new Event('visibilitychange'))
  })
}

beforeEach(() => vi.useFakeTimers({ toFake: ['Date'] }))
afterEach(() => {
  cleanup()
  settSynlig(true)
  vi.useRealTimers()
})

describe('stoffregisteret når fanen blir synlig igjen', () => {
  it('hentes ikke på nytt før det som vises er gammelt, og da én gang', async () => {
    const les = vi.fn(async () => ({ ...TOMT }))
    visKilde(les)
    await waitFor(() => expect(les).toHaveBeenCalledTimes(1))
    await act(async () => undefined)

    await bortI(30_000)
    await bortI(REGISTERET_ER_GAMMELT_MS - 30_000 - 1)
    expect(les).toHaveBeenCalledTimes(1)

    await bortI(1)
    expect(les).toHaveBeenCalledTimes(2)
    // Det nye svaret er ferskt: neste fanebytte henter ikke.
    await bortI(30_000)
    expect(les).toHaveBeenCalledTimes(2)
  })

  it('prøver igjen ved neste fanebytte når registeret ikke kunne hentes', async () => {
    const les = vi.fn(async () => ({ ...TOMT }))
    les.mockRejectedValueOnce(new Error('Uten nett.'))
    const { result } = visKilde(les)
    await waitFor(() => expect(result.current.feil).toBe('Uten nett.'))

    await bortI(1000)
    expect(les).toHaveBeenCalledTimes(2)
    await waitFor(() => expect(result.current.feil).toBeNull())
  })

  it('prøver igjen ved neste fanebytte når en ny henting av et gammelt register feilet', async () => {
    const les = vi.fn(async () => ({ ...TOMT }))
    visKilde(les)
    await waitFor(() => expect(les).toHaveBeenCalledTimes(1))
    await act(async () => undefined)

    les.mockRejectedValueOnce(new Error('Uten nett.'))
    await bortI(REGISTERET_ER_GAMMELT_MS)
    expect(les).toHaveBeenCalledTimes(2)
    await bortI(1000)
    expect(les).toHaveBeenCalledTimes(3)
  })
})
