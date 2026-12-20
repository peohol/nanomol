// @vitest-environment jsdom
/**
 * Editoren i skjemaene hentes først når et skjema vises
 * (`Rikteksteditorlast.tsx`): til den er hentet, står plassen dens der, og
 * er den hentet på forhånd, står editoren der med en gang.
 */
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, beforeAll, describe, expect, it } from 'vitest'
import { Rikteksteditorlast } from '../components/stoffside/Rikteksteditorlast'
import { rensDokument } from '../faginnhold/riktekst'

afterEach(cleanup)

beforeAll(() => {
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  }
})

const skjema = (kompakt = false) => (
  <Rikteksteditorlast dokument={rensDokument(null)} onEndre={() => {}} etikett="Kommentar" referanser={false} kompakt={kompakt} />
)

describe('editoren i skjemaene', () => {
  it('holder plassen til editoren er hentet, og viser den så', async () => {
    const { container } = render(skjema(true))
    // Samme ytre form som editoren, så skjemaet ikke hopper når den kommer.
    const plass = container.querySelector('.rikteksteditor[aria-busy="true"]')
    expect(plass?.querySelector('.rikteksteditor__tekst .riktekstfelt--kompakt')).not.toBeNull()
    expect(screen.queryByRole('textbox')).toBeNull()

    expect(await screen.findByRole('textbox', { name: 'Kommentar' })).toBeTruthy()
    expect(container.querySelector('[aria-busy="true"]')).toBeNull()
  })

  it('viser editoren med en gang når den er hentet på forhånd', async () => {
    await Rikteksteditorlast.forhandslast()
    const { container } = render(skjema())
    expect(screen.getByRole('textbox', { name: 'Kommentar' })).toBeTruthy()
    expect(container.querySelector('[aria-busy="true"]')).toBeNull()
  })
})
