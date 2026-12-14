// @vitest-environment jsdom
/**
 * Ulagret arbeid når fanen lukkes eller økten avsluttes (#932,
 * docs/navigasjon.md «Ulagret arbeid», docs/oppdatering.md):
 *
 * - Et skjema med endringer som ikke er lagret, får nettleseren til å spørre
 *   før fanen lukkes eller lastes på nytt, men ikke når appen selv laster på
 *   nytt og tar vare på det.
 * - Det brukeren holdt på med da økten ble avsluttet, venter i minnet og
 *   kommer tilbake bare til den samme brukeren.
 *
 * At `okt.tsx` tar vare på det ved grensen og ved en utlogging fra en annen
 * fane, står i `oktgrense.test.tsx`.
 */
import { cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Skjemastatus } from '../components/ideer/useForlatvakt'
import { harUlagret, useSkjemavakt } from '../hooks/navigasjonsvakt'
import { Bevaringseier, useBevart } from '../oppdatering/Bevaring'
import { GYLDIG_I, LAGRINGSNOKKEL, VENTENOKKEL, VENTER_I, glemBildet, oppdaterOgTaVare, slippNesteUtlasting, taVareVedUtlogging } from '../oppdatering/bevaring'

vi.mock('../auth/okt', () => ({
  useOkt: () => ({ mangler: false, sendEngangskode: async () => null, loggInnMedKode: async () => null, loggInn: async () => null }),
}))
vi.mock('../auth/innloggingsmodus', () => ({ useInnloggingsmodus: () => 'kode' }))
const { Innlogging } = await import('../components/konto/Innlogging')

function Teller() {
  const [antall, setAntall] = useBevart('teller', 0)
  return (
    <button type="button" onClick={() => setAntall((n) => n + 1)}>
      {antall}
    </button>
  )
}

function Skjema({ status }: { status: Skjemastatus | (() => Skjemastatus) }) {
  useSkjemavakt(status)
  return null
}

/** Om nettleseren ville spurt før fanen lukkes. */
function spor(): boolean {
  const hendelse = new Event('beforeunload', { cancelable: true })
  window.dispatchEvent(hendelse)
  return hendelse.defaultPrevented
}

const vist = () => screen.getByRole('button').textContent

beforeEach(() => {
  sessionStorage.clear()
  glemBildet()
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

describe('fanen lukkes eller lastes på nytt', () => {
  it('spør bare mens et skjema har endringer som ikke er lagret, eller lagrer', () => {
    expect(spor()).toBe(false)
    const { rerender, unmount } = render(<Skjema status="uendret" />)
    expect(harUlagret()).toBe(false)
    expect(spor()).toBe(false)
    rerender(<Skjema status="ulagret" />)
    expect(spor()).toBe(true)
    rerender(<Skjema status="lagrer" />)
    expect(spor()).toBe(true)
    unmount()
    expect(spor()).toBe(false)
  })

  it('leser statusen når fanen lukkes, for et skjema som sammenligner med utgangspunktet', () => {
    let endret = false
    render(<Skjema status={() => (endret ? 'ulagret' : 'uendret')} />)
    expect(spor()).toBe(false)
    endret = true
    expect(spor()).toBe(true)
  })

  it('spør når ett av flere skjemaer har endringer', () => {
    render(
      <>
        <Skjema status="uendret" />
        <Skjema status="ulagret" />
      </>,
    )
    expect(spor()).toBe(true)
  })

  it('spør ikke når appen selv laster på nytt og tar vare på det som er skrevet', () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    render(<Skjema status="ulagret" />)
    const lastInn = vi.fn(() => expect(spor()).toBe(false))
    oppdaterOgTaVare(lastInn)
    expect(lastInn).toHaveBeenCalledOnce()
    // Bare den ene gangen.
    vi.setSystemTime(Date.now() + 60_000)
    expect(spor()).toBe(true)
    slippNesteUtlasting()
    expect(spor()).toBe(false)
  })
})

describe('det brukeren holdt på med da økten ble avsluttet', () => {
  async function skrivOgLoggUt(): Promise<void> {
    render(
      <Bevaringseier id="kari">
        <Teller />
      </Bevaringseier>,
    )
    await userEvent.click(screen.getByRole('button'))
    await userEvent.click(screen.getByRole('button'))
    taVareVedUtlogging()
    // Appen låses: alt i den tas ned.
    cleanup()
  }

  it('kommer tilbake til den samme brukeren, også lenge etter, og bare én gang', async () => {
    await skrivOgLoggUt()
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(Date.now() + 3 * 60 * 60_000)
    render(
      <Bevaringseier id="kari">
        <Teller />
      </Bevaringseier>,
    )
    expect(vist()).toBe('2')
    cleanup()
    render(
      <Bevaringseier id="kari">
        <Teller />
      </Bevaringseier>,
    )
    expect(vist()).toBe('0')
  })

  it('ligger bare i minnet, ikke i fanens lagring, mens ingen er logget inn', async () => {
    await skrivOgLoggUt()
    expect(sessionStorage.getItem(LAGRINGSNOKKEL)).toBeNull()
  })

  it('kastes når en annen logger inn, også om den første logger inn igjen etterpå', async () => {
    await skrivOgLoggUt()
    render(
      <Bevaringseier id="ola">
        <Teller />
      </Bevaringseier>,
    )
    expect(vist()).toBe('0')
    cleanup()
    render(
      <Bevaringseier id="kari">
        <Teller />
      </Bevaringseier>,
    )
    expect(vist()).toBe('0')
  })

  it('kastes når det har ventet for lenge', async () => {
    await skrivOgLoggUt()
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(Date.now() + VENTER_I + 1)
    render(
      <Bevaringseier id="kari">
        <Teller />
      </Bevaringseier>,
    )
    expect(vist()).toBe('0')
  })

  it('har de vanlige to minuttene fra innloggingen, ikke fra utloggingen', async () => {
    await skrivOgLoggUt()
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(Date.now() + 60 * 60_000)
    // Innloggingen: noe i appen spør først, komponenten kommer til litt senere.
    render(<Bevaringseier id="kari">{null}</Bevaringseier>)
    vi.setSystemTime(Date.now() + GYLDIG_I - 1000)
    cleanup()
    render(
      <Bevaringseier id="kari">
        <Teller />
      </Bevaringseier>,
    )
    expect(vist()).toBe('2')
  })

  it('venter fortsatt etter en oppdatering mens innloggingssiden står, ved siden av innloggingssidens eget', async () => {
    await skrivOgLoggUt()
    // Innloggingssiden står og tar vare på sitt eget.
    render(<Innlogging />)
    oppdaterOgTaVare(vi.fn(), { rulling: false })
    expect(JSON.parse(sessionStorage.getItem(LAGRINGSNOKKEL) ?? '{}')).toMatchObject({ eier: null, verdier: { 'innlogging/passord': false } })
    expect(JSON.parse(sessionStorage.getItem(VENTENOKKEL) ?? '{}')).toMatchObject({ eier: 'kari', verdier: { teller: 2 } })

    // Den nye versjonen starter med innloggingssiden, og en ny oppdatering kommer før brukeren logger inn.
    cleanup()
    glemBildet()
    render(<Innlogging />)
    oppdaterOgTaVare(vi.fn(), { rulling: false })
    cleanup()
    glemBildet()

    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(Date.now() + 8 * 60 * 60_000)
    render(<Innlogging />)
    cleanup()
    render(
      <Bevaringseier id="kari">
        <Teller />
      </Bevaringseier>,
    )
    expect(vist()).toBe('2')
    expect(sessionStorage.getItem(LAGRINGSNOKKEL)).toBeNull()
    expect(sessionStorage.getItem(VENTENOKKEL)).toBeNull()
  })

  it('kastes etter en oppdatering når en annen logger inn', async () => {
    await skrivOgLoggUt()
    oppdaterOgTaVare(vi.fn())
    glemBildet()
    render(
      <Bevaringseier id="ola">
        <Teller />
      </Bevaringseier>,
    )
    expect(vist()).toBe('0')
    cleanup()
    render(
      <Bevaringseier id="kari">
        <Teller />
      </Bevaringseier>,
    )
    expect(vist()).toBe('0')
  })

  it('lar et bilde fra en oppdatering stå når det ikke var noe å ta vare på', () => {
    sessionStorage.setItem(LAGRINGSNOKKEL, JSON.stringify({ tatt: Date.now(), eier: 'kari', verdier: { teller: 5 }, rulling: [] }))
    // Økten var alt gått ut da den nye versjonen startet.
    taVareVedUtlogging()
    render(
      <Bevaringseier id="kari">
        <Teller />
      </Bevaringseier>,
    )
    expect(vist()).toBe('5')
  })
})
