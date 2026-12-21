// @vitest-environment jsdom
/**
 * Skjemavakten i Personal (#941): vinduene der en endring først gjelder når
 * den lagres, får fanen til å spørre før den lukkes eller lastes på nytt mens
 * noe er fylt ut og ikke lagret (docs/navigasjon.md «Ulagret arbeid»). Her
 * står vinduene som ikke har en egen testfil med skjemaet.
 */
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { STANDARDVALG } from '@delt/personal/kalenderabonnement'
import type { Aktivitetsserie } from '@delt/personal/aktiviteter'
import { Abonnementsvindu } from '../../personal/abonnement/Abonnement'
import { Overforing } from '../../personal/aktiviteter/Seriehandlinger'
import { sporVedUtlasting } from '../hjelp/utlasting'
import { makeState } from './fixtures'
import { TEST_TODAY } from './hjelp'

const api = vi.hoisted(() => {
  const abonnement = (valg: unknown, endret: string) => ({ valg, opprettet: '2026-12-01T08:00:00Z', lenkeLaget: '2026-12-01T08:00:00Z', sistHentet: null, endret })
  return {
    abonnement,
    overfor: vi.fn(async () => ({})),
    lagre: vi.fn(async (_f: string, valg: unknown) => ({ abonnement: abonnement(valg, '2026-12-02T08:00:00Z') })),
  }
})
vi.mock('../../personal/kommandoer', () => ({
  hentMedlemmer: async () => [
    { bruker: 'u1', navn: 'Eier Eiersen', vaktplanansvarlig: false },
    { bruker: 'u2', navn: 'Ny Nysen', vaktplanansvarlig: false },
  ],
}))
vi.mock('../../personal/aktiviteter/api', () => ({ overforAktivitet: api.overfor }))
vi.mock('../../personal/abonnement/api', () => ({
  hentAbonnement: async () => ({ medarbeider: true, abonnement: api.abonnement(STANDARDVALG, '2026-12-01T08:00:00Z') }),
  lagreAbonnement: api.lagre,
  avsluttAbonnement: async () => undefined,
  abonnementslenke: () => 'https://eksempel.invalid/kalender.ics',
  webcallenke: () => 'webcal://eksempel.invalid/kalender.ics',
}))

beforeAll(() => {
  HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) {
    this.setAttribute('open', '')
  }
  HTMLDialogElement.prototype.close ??= function (this: HTMLDialogElement) {
    this.removeAttribute('open')
    this.dispatchEvent(new Event('close'))
  }
})

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

describe('skjemavakten i Personal (#941)', () => {
  it('«Overfør eierskapet» spør mens den nye eieren er valgt og overføringen ikke er gjort', async () => {
    const serie = { id: 's1', revisjon: 1, tittel: 'Fagmøte', regel: null, eier: { id: 'u1', navn: 'Eier Eiersen' } } as unknown as Aktivitetsserie
    render(<Overforing fagmiljo="f" serie={serie} iDag={TEST_TODAY} onEndret={() => {}} onLukk={() => {}} />)
    const eier = (await screen.findByLabelText('Ny eier')) as HTMLSelectElement
    await waitFor(() => expect(eier.options.length).toBe(2))
    expect(sporVedUtlasting()).toBe(false)
    fireEvent.change(eier, { target: { value: 'u2' } })
    expect(sporVedUtlasting()).toBe(true)
    await userEvent.click(screen.getByRole('button', { name: 'Overfør' }))
    await waitFor(() => expect(api.overfor).toHaveBeenCalledWith('f', { serie: 's1', revisjon: 1 }, TEST_TODAY, 'u2'))
    await waitFor(() => expect(sporVedUtlasting()).toBe(false))
  })

  it('«Abonner på kalender» spør mens valgene er endret og ikke lagret', async () => {
    render(<Abonnementsvindu fagmiljo="f" regler={makeState().rules} aktiviteter onLukk={() => {}} />)
    const vakter = (await screen.findByLabelText('Mine vakter')) as HTMLInputElement
    expect(sporVedUtlasting()).toBe(false)
    await userEvent.click(vakter)
    expect(sporVedUtlasting()).toBe(true)
    // Tilbake til det som er lagret: ingenting å miste.
    await userEvent.click(vakter)
    expect(sporVedUtlasting()).toBe(false)
    await userEvent.click(vakter)
    await userEvent.click(screen.getByRole('button', { name: 'Lagre endringene' }))
    await waitFor(() => expect(api.lagre).toHaveBeenCalled())
    await waitFor(() => expect(sporVedUtlasting()).toBe(false))
  })
})
