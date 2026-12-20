// @vitest-environment jsdom
/**
 * Ventegrensen i komponenttestene (`hjelp/domventing.ts`, #559): `findBy*` og
 * `waitFor` venter lenger enn Testing Librarys ene sekund, så en travel
 * CI-maskin ikke gir røde tester på grønn kode.
 */
import { cleanup, getConfig, render, screen, waitFor } from '@testing-library/react'
import { useEffect, useState } from 'react'
import { afterEach, describe, expect, it } from 'vitest'
import { VENTEGRENSE_MS } from './hjelp/domventing'

afterEach(cleanup)

/** Testing Librarys egen grense, som ga de røde testene. */
const STANDARD_MS = 1000

function Sen({ etter }: { etter: number }) {
  const [klar, setKlar] = useState(false)
  useEffect(() => {
    const tid = setTimeout(() => setKlar(true), etter)
    return () => clearTimeout(tid)
  }, [etter])
  return <p>{klar ? 'Kommet' : 'Venter'}</p>
}

describe('ventegrensen i komponenttestene', () => {
  it('gjelder Testing Library slik testene bruker det', () => {
    expect(VENTEGRENSE_MS).toBeGreaterThan(STANDARD_MS)
    expect(getConfig().asyncUtilTimeout).toBe(VENTEGRENSE_MS)
  })

  it('lar findBy og waitFor vente på noe som kommer senere enn ett sekund', async () => {
    render(<Sen etter={STANDARD_MS + 200} />)
    expect(await screen.findByText('Kommet')).toBeTruthy()
    cleanup()
    render(<Sen etter={STANDARD_MS + 200} />)
    await waitFor(() => expect(screen.queryByText('Venter')).toBeNull())
  })

  it('lar en test fortsatt sette sin egen, kortere grense', async () => {
    render(<Sen etter={STANDARD_MS} />)
    await expect(screen.findByText('Kommet', undefined, { timeout: 50 })).rejects.toThrow()
  })
})
