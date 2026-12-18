// @vitest-environment jsdom
/**
 * Bannerne om svar på ferieønsker på forsiden (#1045, docs/personal.md §6.6), med databasen erstattet og bare
 * syntetiske data:
 *
 * - ett banner per beslutning, kort og uten datoer, med antallet i ord når det er flere;
 * - «Vis i kalenderen» åpner dagen for ett ønske, og viser periodene som lenker når det er flere;
 * - × kvitterer for beskjedene i banneret, med en gang; lykkes ikke kvitteringen, kommer banneret tilbake;
 * - forsiden viser beskjedene bare for den som har funksjonen der hen arbeider (`beskjederFor`).
 *
 * At databasen gir bare den innloggedes egne, ukvitterte og aktuelle beskjeder, prøves i `ferie.db.test.ts`.
 */
import { cleanup, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'

const db = vi.hoisted(() => ({
  kall: [] as { funksjon: string; argumenter: Record<string, unknown> }[],
  beskjeder: [] as { id: string; beslutning: string; fra: string; til: string }[],
  kvitteringFeiler: false,
}))

vi.mock('../../auth/klient', () => ({
  klient: () => ({
    rpc: async (funksjon: string, argumenter: Record<string, unknown>) => {
      db.kall.push({ funksjon, argumenter })
      if (funksjon === 'personal_feriebeskjeder') return { data: { i_dag: '2027-01-15', beskjeder: db.beskjeder }, error: null }
      if (funksjon === 'personal_kvitter_feriebeskjeder')
        return db.kvitteringFeiler ? { data: null, error: { message: 'Nettverksfeil', code: '' } } : { data: (argumenter.beskjeder as unknown[]).length, error: null }
      return { data: null, error: { message: `Ukjent funksjon ${funksjon}` } }
    },
  }),
}))

const { Feriebeskjeder, beskjedtekst } = await import('../../personal/ferie/Feriebeskjeder')
const { beskjederFor } = await import('../../forside/beskjeder')

const FAGMILJO = { id: 'S', nokkel: 'sandkasse', navn: 'Sandkasse', standard: false } as unknown as import('../../auth/rettigheter').Fagmiljoreferanse

afterEach(() => {
  cleanup()
  db.kall = []
  db.kvitteringFeiler = false
})

const vis = async () => {
  render(<Feriebeskjeder fagmiljo={FAGMILJO} />)
  await waitFor(() => expect(db.kall.some((k) => k.funksjon === 'personal_feriebeskjeder')).toBe(true))
}

describe('bannerne om svar på ferieønsker', () => {
  it('sier kort hva som er bestemt, med antallet i ord', () => {
    expect(beskjedtekst('godkjent', 1)).toBe('Ferieønsket ditt er godkjent.')
    expect(beskjedtekst('godkjent', 3)).toBe('Tre ferieønsker er godkjent.')
    expect(beskjedtekst('avvist', 1)).toBe('Et ferieønske er avvist.')
    expect(beskjedtekst('avvist', 2)).toBe('To ferieønsker er avvist.')
    expect(beskjedtekst('godkjent', 14)).toBe('14 ferieønsker er godkjent.')
  })

  it('viser ingenting uten beskjeder', async () => {
    db.beskjeder = []
    await vis()
    expect(screen.queryByRole('region')).toBeNull()
  })

  it('åpner dagen for ett ønske, og viser periodene for flere', async () => {
    db.beskjeder = [
      { id: 'b1', beslutning: 'godkjent', fra: '2027-07-05', til: '2027-07-09' },
      { id: 'b2', beslutning: 'godkjent', fra: '2027-08-02', til: '2027-08-02' },
      { id: 'b3', beslutning: 'avvist', fra: '2027-07-12', til: '2027-07-16' },
    ]
    await vis()
    const [godkjent, avvist] = await screen.findAllByRole('region', { name: 'Svar på ferieønsker' })
    expect(within(godkjent!).getByText('To ferieønsker er godkjent.')).toBeTruthy()
    expect(within(avvist!).getByText('Et ferieønske er avvist.')).toBeTruthy()
    // Ingen datoer i selve banneret.
    expect(godkjent!.textContent).not.toMatch(/\d/)
    expect(within(avvist!).getByRole('link', { name: 'Vis i kalenderen' }).getAttribute('href')).toBe('#/personal/kalender/dag/2027-07-12/S')
    await userEvent.click(within(godkjent!).getByRole('button', { name: 'Vis i kalenderen' }))
    const lenker = within(godkjent!).getAllByRole('link')
    expect(lenker.map((l) => [l.textContent, l.getAttribute('href')])).toEqual([
      ['5.–9. juli', '#/personal/kalender/dag/2027-07-05/S'],
      ['2. aug.', '#/personal/kalender/dag/2027-08-02/S'],
    ])
  })

  it('kvitterer med × for beskjedene i banneret, og gir dem tilbake når kvitteringen ikke lykkes', async () => {
    db.beskjeder = [
      { id: 'b1', beslutning: 'godkjent', fra: '2027-07-05', til: '2027-07-09' },
      { id: 'b3', beslutning: 'avvist', fra: '2027-07-12', til: '2027-07-16' },
    ]
    await vis()
    await userEvent.click(await screen.findByRole('button', { name: 'Lukk: Ferieønsket ditt er godkjent.' }))
    expect(screen.queryByText('Ferieønsket ditt er godkjent.')).toBeNull()
    expect(screen.getByText('Et ferieønske er avvist.')).toBeTruthy()
    expect(db.kall.find((k) => k.funksjon === 'personal_kvitter_feriebeskjeder')?.argumenter).toEqual({ fagmiljo: 'S', beskjeder: ['b1'] })

    db.kvitteringFeiler = true
    await userEvent.click(screen.getByRole('button', { name: 'Lukk: Et ferieønske er avvist.' }))
    expect(await screen.findByText('Et ferieønske er avvist.')).toBeTruthy()
  })

  it('står på forsiden bare for den som har funksjonen der hen arbeider', () => {
    const har = (navn: string) => (funksjon: string) => funksjon === navn
    expect(beskjederFor(FAGMILJO, har('personal-ferie')).map((b) => b.navn)).toEqual(['personal_ferie'])
    expect(beskjederFor(FAGMILJO, har('personal'))).toEqual([])
    expect(beskjederFor(null, () => true)).toEqual([])
  })
})
