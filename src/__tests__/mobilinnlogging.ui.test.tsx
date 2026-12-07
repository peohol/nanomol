// @vitest-environment jsdom
/**
 * Innloggingen med mobilen i appen (#757, docs/mobilinnlogging.md): knappen
 * og QR-koden på innloggingssiden på PC-en, vinduet lenken fra QR-koden
 * åpner på mobilen, og koden skrevet inn for hånd under Tilgangsnøkler.
 *
 * Supabase er erstattet; databasen og krypteringen prøves i
 * `mobilinnlogging.test.ts`, og hele flyten mot ekte Auth i
 * `src/__tests__/qa/mobilinnloggingflyt.ts`.
 */
import { act, cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { FORESPORSEL_SEKUNDER, SPORREINTERVALL_MS } from '@delt/mobilinnlogging'
import type { Pcforesporsel } from '../auth/mobilinnlogging'
import { MOBILMELDING } from '../auth/meldinger'

const tilstand = vi.hoisted(() => ({
  tilbys: true,
  start: vi.fn(async (): Promise<unknown> => ({ feil: 'ikke satt' })),
  spor: vi.fn(async (_f: unknown, _husk: boolean, _signal?: AbortSignal): Promise<string | null> => 'venter'),
  godkjenn: vi.fn(async (_kode: string, _signal?: AbortSignal): Promise<string | null> => null),
}))

vi.mock('../auth/okt', () => ({
  useOkt: () => ({ mangler: false, sendEngangskode: vi.fn(async () => null), loggInnMedKode: vi.fn(async () => null), loggInn: vi.fn(async () => null) }),
}))
vi.mock('../auth/innloggingsmodus', () => ({ useInnloggingsmodus: () => 'overgang' }))
vi.mock('../auth/tilgangsnokler', async (original) => ({
  ...(await original<typeof import('../auth/tilgangsnokler')>()),
  useTilbyrTilgangsnokkel: () => false,
}))
vi.mock('../auth/mobilinnlogging', async (original) => ({
  ...(await original<typeof import('../auth/mobilinnlogging')>()),
  useTilbyrMobilinnlogging: () => tilstand.tilbys,
  startMobilinnlogging: tilstand.start,
  sporMobilinnlogging: tilstand.spor,
  godkjennMobilinnlogging: tilstand.godkjenn,
}))

const { Innlogging } = await import('../components/konto/Innlogging')
const { Mobilgodkjenningsskjema, Mobilgodkjenningsvakt } = await import('../components/konto/Mobilgodkjenning')

function foresporsel(kode = 'ABCDE2'): Pcforesporsel {
  return {
    id: '00000000-0000-4000-8000-000000000001',
    kode,
    utloper: Date.now() + FORESPORSEL_SEKUNDER * 1000,
    hemmelighet: 'h',
    mottaker: { privat: {} as CryptoKey, offentlig: 'o' },
  }
}

const bruker = () => userEvent.setup({ advanceTimers: vi.advanceTimersByTime })

beforeAll(() => {
  HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) {
    this.setAttribute('open', '')
  }
  HTMLDialogElement.prototype.close ??= function (this: HTMLDialogElement) {
    this.removeAttribute('open')
    this.dispatchEvent(new Event('close'))
  }
})

beforeEach(() => {
  // Klokken går som vanlig (userEvent venter på den), men testene kan hoppe fram i den.
  vi.useFakeTimers({ shouldAdvanceTime: true, toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'] })
  tilstand.tilbys = true
  tilstand.start.mockReset().mockImplementation(async () => foresporsel())
  tilstand.spor.mockReset().mockImplementation(async () => 'venter')
  tilstand.godkjenn.mockReset().mockImplementation(async () => null)
  window.sessionStorage.clear()
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

describe('på PC-en', () => {
  it('tilbys bare når innloggingen med mobilen står på', () => {
    tilstand.tilbys = false
    render(<Innlogging />)
    expect(screen.queryByRole('button', { name: 'Logg inn med mobilen' })).toBeNull()
    cleanup()
    tilstand.tilbys = true
    render(<Innlogging />)
    expect(screen.getByRole('button', { name: 'Logg inn med mobilen' })).toBeTruthy()
  })

  it('viser QR-koden og koden, teller ned, og spør med «Hold meg innlogget» slik det står når mobilen svarer', async () => {
    const u = bruker()
    render(<Innlogging />)
    await u.click(screen.getByRole('button', { name: 'Logg inn med mobilen' }))
    expect(await screen.findByRole('img', { name: /Koden er ABC DE2/ })).toBeTruthy()
    expect(screen.getByText('ABC DE2')).toBeTruthy()
    expect(screen.getByText('Gjelder i 2 min 00 s')).toBeTruthy()

    await act(() => vi.advanceTimersByTimeAsync(SPORREINTERVALL_MS))
    expect(tilstand.spor).toHaveBeenLastCalledWith(expect.objectContaining({ kode: 'ABCDE2' }), false, expect.any(AbortSignal))
    expect(screen.getByText('Gjelder i 1 min 58 s')).toBeTruthy()

    await u.click(screen.getByRole('checkbox', { name: 'Hold meg innlogget på denne enheten' }))
    tilstand.spor.mockImplementation(async () => null)
    await act(() => vi.advanceTimersByTimeAsync(SPORREINTERVALL_MS))
    expect(tilstand.spor).toHaveBeenLastCalledWith(expect.anything(), true, expect.any(AbortSignal))
    expect(screen.getByText('Logger inn …')).toBeTruthy()
    // Ferdig: ingen flere spørsmål.
    const antall = tilstand.spor.mock.calls.length
    await act(() => vi.advanceTimersByTimeAsync(SPORREINTERVALL_MS * 3))
    expect(tilstand.spor.mock.calls.length).toBe(antall)
  })

  it('sier fra når koden gikk ut, og lager en ny', async () => {
    const u = bruker()
    render(<Innlogging />)
    await u.click(screen.getByRole('button', { name: 'Logg inn med mobilen' }))
    tilstand.spor.mockImplementation(async () => MOBILMELDING.utlopt)
    await act(() => vi.advanceTimersByTimeAsync(SPORREINTERVALL_MS))
    expect(screen.getByRole('alert').textContent).toBe(MOBILMELDING.utlopt)
    tilstand.start.mockImplementation(async () => foresporsel('XYZ234'))
    await u.click(screen.getByRole('button', { name: 'Lag en ny kode' }))
    expect(await screen.findByText('XYZ 234')).toBeTruthy()
  })

  it('viser meldingen når forespørselen ikke gikk, og går tilbake til de andre måtene', async () => {
    const u = bruker()
    tilstand.start.mockImplementation(async () => ({ feil: MOBILMELDING.ikkePa }))
    render(<Innlogging />)
    await u.click(screen.getByRole('button', { name: 'Logg inn med mobilen' }))
    expect((await screen.findByRole('alert')).textContent).toBe(MOBILMELDING.ikkePa)
    await u.click(screen.getByRole('button', { name: 'Logg inn på en annen måte' }))
    expect(screen.getByRole('button', { name: 'Send engangskode' })).toBeTruthy()
  })

  it('slutter å spørre når siden forsvinner', async () => {
    const u = bruker()
    const { unmount } = render(<Innlogging />)
    await u.click(screen.getByRole('button', { name: 'Logg inn med mobilen' }))
    await screen.findByText('ABC DE2')
    unmount()
    await act(() => vi.advanceTimersByTimeAsync(SPORREINTERVALL_MS * 3))
    expect(tilstand.spor).not.toHaveBeenCalled()
  })

  it('avbryter et svar på vei når brukeren går til en annen måte', async () => {
    const u = bruker()
    let signal: AbortSignal | undefined
    tilstand.spor.mockImplementation(async (_f, _husk, s) => {
      signal = s
      return new Promise<string | null>(() => {})
    })
    render(<Innlogging />)
    await u.click(screen.getByRole('button', { name: 'Logg inn med mobilen' }))
    await screen.findByText('ABC DE2')
    await act(() => vi.advanceTimersByTimeAsync(SPORREINTERVALL_MS))
    expect(signal?.aborted).toBe(false)
    await u.click(screen.getByRole('button', { name: 'Logg inn på en annen måte' }))
    expect(signal?.aborted).toBe(true)
  })
})

describe('på mobilen', () => {
  it('åpner godkjenningen fra lenken i QR-koden, tar koden ut av adressen og godkjenner med tilgangsnøkkelen', async () => {
    const u = bruker()
    window.history.replaceState(null, '', '/?mobilinnlogging=abcde2#/forside')
    render(<Mobilgodkjenningsvakt />)
    expect(window.location.search).toBe('')
    expect(window.location.hash).toBe('#/forside')
    expect(screen.getByText('Står denne koden på PC-skjermen foran deg?')).toBeTruthy()
    expect(screen.getByText('ABC DE2')).toBeTruthy()
    await u.click(screen.getByRole('button', { name: 'Godkjenn med tilgangsnøkkel' }))
    expect(tilstand.godkjenn).toHaveBeenCalledWith('ABCDE2', expect.any(AbortSignal))
    expect((await screen.findByRole('status')).textContent).toContain('Godkjent. PC-en logger inn nå.')
  })

  it('tar imot koden skrevet for hånd, og viser meldingen når den ikke gikk', async () => {
    const u = bruker()
    tilstand.godkjenn.mockImplementation(async () => 'Koden er ukjent eller utløpt. Be om en ny kode på PC-en.')
    render(<Mobilgodkjenningsskjema />)
    const felt = screen.getByLabelText('Koden på PC-skjermen') as HTMLInputElement
    await u.type(felt, 'abc-de2')
    expect(felt.value).toBe('ABCDE2')
    await u.click(screen.getByRole('button', { name: 'Godkjenn med tilgangsnøkkel' }))
    expect(tilstand.godkjenn).toHaveBeenCalledWith('ABCDE2', expect.any(AbortSignal))
    expect(screen.getByRole('alert').textContent).toBe('Koden er ukjent eller utløpt. Be om en ny kode på PC-en.')
  })

  it('vises ikke når innloggingen med mobilen står av', () => {
    tilstand.tilbys = false
    const { container } = render(<Mobilgodkjenningsskjema />)
    expect(container.innerHTML).toBe('')
  })
})
