// @vitest-environment jsdom
/**
 * Et varsel fra kalenderen i et annet fagmiljø enn det brukeren arbeider i
 * (P6): siden sier bare hvilket fagmiljø varselet gjelder, og byttet går
 * gjennom databasen (`velg_arbeidsfagmiljo`) før kalenderen der hentes. Når
 * adressen fører hit, står i `inngang.test.ts`. Bare syntetiske fagmiljøer.
 */
import { cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { INGEN_RETTIGHETER, type Fagmiljoreferanse, type Rettigheter } from '../../auth/rettigheter'
import { Kalenderbytte } from '../../personal/Kalenderbytte'

const A: Fagmiljoreferanse = { id: 'a', nokkel: 'a', navn: 'Syntetisk lab A', standard: false, apent: true, ikon: 'laboratorium' }
const B: Fagmiljoreferanse = { ...A, id: 'b', nokkel: 'b', navn: 'Syntetisk lab B' }
const rettigheter: Rettigheter = { ...INGEN_RETTIGHETER, arbeidsfagmiljo: B, mineFagmiljoer: [A, B], velgbareFagmiljoer: [A, B] }
const velg = vi.fn<(f: string) => Promise<Rettigheter>>()
const oppdater = vi.fn()

vi.mock('../../auth/rettigheter', async (original) => ({
  ...(await original<typeof import('../../auth/rettigheter')>()),
  useRettigheter: () => rettigheter,
  useOppdaterRettigheter: () => oppdater,
  velgArbeidsfagmiljo: (f: string) => velg(f),
}))
vi.mock('../../components/forside/usePanelhenting', () => ({ forhentPaneler: () => undefined }))

afterEach(() => {
  cleanup()
  velg.mockReset()
  oppdater.mockReset()
})

describe('byttet til fagmiljøet varselet gjelder', () => {
  it('sier hvilket fagmiljø det gjelder, og bytter gjennom databasen', async () => {
    const nye = { ...rettigheter, arbeidsfagmiljo: A }
    velg.mockResolvedValue(nye)
    const lukk = vi.fn()
    render(<Kalenderbytte fagmiljo={A} gjeldende={B} onLukk={lukk} />)
    expect(screen.getByText('Varselet gjelder kalenderen i Syntetisk lab A, men du arbeider nå i Syntetisk lab B. Bytt fagmiljø for å se den.')).toBeTruthy()
    await userEvent.click(screen.getByRole('button', { name: 'Bytt til Syntetisk lab A' }))
    expect(velg).toHaveBeenCalledWith('a')
    expect(oppdater).toHaveBeenCalledWith(nye)
    expect(lukk).not.toHaveBeenCalled()
  })

  it('sier fra når byttet ikke går, og lar brukeren avbryte', async () => {
    velg.mockRejectedValue(new Error('Finnes ikke.'))
    const lukk = vi.fn()
    render(<Kalenderbytte fagmiljo={A} gjeldende={B} onLukk={lukk} />)
    await userEvent.click(screen.getByRole('button', { name: 'Bytt til Syntetisk lab A' }))
    expect((await screen.findByRole('alert')).textContent).toBe('Fagmiljøet ble ikke byttet. Prøv igjen.')
    expect(oppdater).not.toHaveBeenCalled()
    await userEvent.click(screen.getByRole('button', { name: 'Avbryt' }))
    expect(lukk).toHaveBeenCalled()
  })
})
