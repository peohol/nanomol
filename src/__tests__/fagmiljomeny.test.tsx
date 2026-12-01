// @vitest-environment jsdom
/**
 * Fagmiljøet i toppmenyen (`Fagmiljomeny`): den som er aktivt medlem av
 * flere fagmiljøer, ser hvilket hen arbeider i, og velger selv hvilket appen
 * fortolker med. Den som bare har ett, ser ingenting. Databasens side prøves
 * i `arbeidsfagmiljo.test.ts`.
 */
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { INGEN_RETTIGHETER, lesFagmiljo, RettigheterKilde, type Fagmiljoreferanse, type Rettigheter } from '../auth/rettigheter'
import { Fagmiljomeny } from '../components/toppmeny/Fagmiljomeny'

const KF: Fagmiljoreferanse = { id: 'kf', nokkel: 'ous-klinisk-farmakologi', navn: 'OUS Klinisk farmakologi', standard: true, apent: true, ikon: 'laboratorium' }
const RT: Fagmiljoreferanse = { id: 'rt', nokkel: 'ous-rettstoksikologi', navn: 'OUS Rettstoksikologi', standard: false, apent: true, ikon: 'laboratorium' }

afterEach(cleanup)

function vis(rettigheter: Rettigheter, velg: (id: string) => Promise<Rettigheter>, oppdater = vi.fn()) {
  render(
    <RettigheterKilde verdi={rettigheter} oppdater={oppdater}>
      <Fagmiljomeny velg={velg} />
    </RettigheterKilde>,
  )
  return oppdater
}

/** Knappen i toppmenyen, med navnet på fagmiljøet. */
const knappen = (navn: RegExp | string) => screen.getByRole('button', { name: navn })
/** Åpner menyen fra knappen i toppmenyen. */
const apne = () => userEvent.click(screen.getByRole('button', { name: /^Fagmiljø: / }))

describe('Fagmiljomeny', () => {
  it('vises ikke for den som bare er med i ett fagmiljø', () => {
    vis({ ...INGEN_RETTIGHETER, arbeidsfagmiljo: KF, mineFagmiljoer: [KF], velgbareFagmiljoer: [KF] }, vi.fn())
    expect(screen.queryByRole('button', { name: /Fagmiljø/ })).toBeNull()
    expect(screen.queryByText('OUS Klinisk farmakologi')).toBeNull()
  })

  it('vises når det eneste aktive fagmiljøet ikke er det hen arbeider i (som når det er arkivert)', async () => {
    vis({ ...INGEN_RETTIGHETER, arbeidsfagmiljo: null, mineFagmiljoer: [KF], velgbareFagmiljoer: [KF] }, vi.fn())
    expect(knappen('Fagmiljø: ikke valgt').textContent).toBe('Velg fagmiljø')
    await apne()
    expect(screen.getByRole('button', { name: 'OUS Klinisk farmakologi' }).getAttribute('aria-current')).toBeNull()
  })

  it('viser fagmiljøet hen arbeider i, og bytter til et annet og henter rettighetene på nytt', async () => {
    const etter = { ...INGEN_RETTIGHETER, arbeidsfagmiljo: RT, mineFagmiljoer: [KF, RT], velgbareFagmiljoer: [KF, RT] }
    const velg = vi.fn().mockResolvedValue(etter)
    const oppdater = vis({ ...INGEN_RETTIGHETER, arbeidsfagmiljo: KF, mineFagmiljoer: [KF, RT], velgbareFagmiljoer: [KF, RT] }, velg)
    // Navnet står synlig i knappen, og er en del av knappens navn.
    expect(knappen('Fagmiljø: OUS Klinisk farmakologi').textContent).toBe('OUS Klinisk farmakologi')
    await apne()
    expect(screen.getByRole('button', { name: 'OUS Klinisk farmakologi' }).getAttribute('aria-current')).toBe('true')
    expect(screen.getByRole('button', { name: 'OUS Rettstoksikologi' }).getAttribute('aria-current')).toBeNull()

    // Det gjeldende fagmiljøet bytter ingenting, og lukker bare menyen.
    await userEvent.click(screen.getByRole('button', { name: 'OUS Klinisk farmakologi' }))
    expect(velg).not.toHaveBeenCalled()
    await apne()

    await userEvent.click(screen.getByRole('button', { name: 'OUS Rettstoksikologi' }))
    expect(velg).toHaveBeenCalledWith('rt')
    // Rettighetene byttet ga, tas i bruk direkte, uten en ny henting som kunne feile.
    await waitFor(() => expect(oppdater).toHaveBeenCalledWith(etter))
    expect(screen.queryByRole('alert')).toBeNull()
    // Menyen lukkes etter byttet.
    await waitFor(() => expect(screen.queryByRole('group', { name: 'Bytt fagmiljø' })).toBeNull())
  })

  it('lar en systemarkitekt velge et fagmiljø hen ikke er medlem av, merket «Ikke medlem»', async () => {
    const arkitekt = { ...INGEN_RETTIGHETER, systemarkitekt: true, arbeidsfagmiljo: KF, mineFagmiljoer: [KF], velgbareFagmiljoer: [KF, RT] }
    const etter = { ...arkitekt, arbeidsfagmiljo: RT }
    const velg = vi.fn().mockResolvedValue(etter)
    const oppdater = vis(arkitekt, velg)
    await apne()
    // Bare det hen ikke er medlem av, er merket.
    expect(screen.getByRole('button', { name: 'OUS Klinisk farmakologi' })).toBeTruthy()
    await userEvent.click(screen.getByRole('button', { name: 'OUS Rettstoksikologi Ikke medlem' }))
    expect(velg).toHaveBeenCalledWith('rt')
    await waitFor(() => expect(oppdater).toHaveBeenCalledWith(etter))
  })

  it('viser hvert fagmiljø med sitt eget ikon, og det gjeldende med haken', async () => {
    const SK: Fagmiljoreferanse = { id: 'sk', nokkel: 'sandkasse', navn: 'Sandkasse', standard: false, apent: false, ikon: 'sandkasse' }
    vis({ ...INGEN_RETTIGHETER, arbeidsfagmiljo: SK, mineFagmiljoer: [KF, SK], velgbareFagmiljoer: [KF, SK] }, vi.fn())
    const ikon = (navn: RegExp | string) => screen.getByRole('button', { name: navn }).querySelector('[data-ikon]')?.getAttribute('data-ikon')
    expect(ikon('Fagmiljø: Sandkasse')).toBe('sandkasse')
    await apne()
    expect(ikon('Sandkasse')).toBe('done')
    expect(ikon('OUS Klinisk farmakologi')).toBe('laboratorium')
  })

  it('viser prøverørene for et ikon appen ikke kjenner, eller ikke får oppgitt', () => {
    const rad = { id: 'x', nokkel: 'x', navn: 'X' }
    expect(lesFagmiljo({ ...rad, ikon: 'sandkasse' })?.ikon).toBe('sandkasse')
    expect(lesFagmiljo({ ...rad, ikon: 'finnesIkke' })?.ikon).toBe('laboratorium')
    expect(lesFagmiljo({ ...rad, ikon: 'toString' })?.ikon).toBe('laboratorium')
    expect(lesFagmiljo(rad)?.ikon).toBe('laboratorium')
  })

  it('sier fra når byttet feiler, og henter ikke rettighetene på nytt', async () => {
    const velg = vi.fn().mockRejectedValue(new Error('nei'))
    const oppdater = vis({ ...INGEN_RETTIGHETER, arbeidsfagmiljo: KF, mineFagmiljoer: [KF, RT], velgbareFagmiljoer: [KF, RT] }, velg)
    await apne()
    await userEvent.click(screen.getByRole('button', { name: 'OUS Rettstoksikologi' }))
    expect((await screen.findByRole('alert')).textContent).toMatch(/ble ikke byttet/)
    expect(oppdater).not.toHaveBeenCalled()
  })
})
