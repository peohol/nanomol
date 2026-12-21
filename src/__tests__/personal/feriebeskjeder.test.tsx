// @vitest-environment jsdom
/**
 * Bannerne om svar på ferieønsker på forsiden (#1045, docs/personal.md §6.6), med databasen erstattet og bare
 * syntetiske data:
 *
 * - ett banner per beslutning, kort og uten datoer, med antallet i ord når det er flere;
 * - «Vis i kalenderen» åpner dagen for ett ønske, og viser periodene som lenker når det er flere;
 * - × kvitterer for beskjedene i banneret, med en gang; lykkes ikke kvitteringen, kommer banneret tilbake;
 * - bannerne hentes på nytt når dørklokken `feriekalender` ringer og når fanen blir synlig igjen, også mens forsiden
 *   står åpen;
 * - forsiden viser beskjedene bare for den som har funksjonen der hen arbeider (`beskjederFor`).
 *
 * At databasen gir bare den innloggedes egne, ukvitterte og aktuelle beskjeder, prøves i `ferie.db.test.ts`.
 */
import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react'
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

/** Lytterne på dørklokken, så testen kan ringe. */
const klokke = vi.hoisted(() => ({ lyttere: new Set<{ vedRinging: (n: number, rad: unknown) => void }>() }))
vi.mock('../../personal/kalender/klokke', async (original) => ({
  ...(await original<object>()),
  abonnerKalender: (_f: string, valg: { vedRinging: (n: number, rad: unknown) => void }) => {
    klokke.lyttere.add(valg)
    return () => klokke.lyttere.delete(valg)
  },
}))
const ring = (slag: string) => {
  for (const l of [...klokke.lyttere]) l.vedRinging(1, { slag, maned: null, n: 1 })
}

const { Feriebeskjeder, beskjedtekst } = await import('../../personal/ferie/Feriebeskjeder')
const { beskjederFor } = await import('../../forside/beskjeder')

const FAGMILJO = { id: 'S', nokkel: 'sandkasse', navn: 'Sandkasse', standard: false } as unknown as import('../../auth/rettigheter').Fagmiljoreferanse
// Bannerne for ett ønske i prøvene under (b1 og b3), med datoene (#1160).
const GODKJENT = 'Ferieønsket ditt 5.–9. juli er godkjent.'
const AVVIST = 'Ferieønsket ditt 12.–16. juli er avvist.'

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
  it('sier kort hva som er bestemt: datoene for ett ønske, antallet i ord for flere (#1160)', () => {
    const onsker = (n: number) => Array.from({ length: n }, () => ({ fra: '2027-02-16', til: '2027-02-17' }))
    expect(beskjedtekst('godkjent', onsker(1), '2027-01-04')).toBe('Ferieønsket ditt 16.–17. feb. er godkjent.')
    expect(beskjedtekst('avvist', [{ fra: '2026-12-30', til: '2027-01-03' }], '2027-01-04')).toBe('Ferieønsket ditt 30. des. 2026–3. jan. er avvist.')
    expect(beskjedtekst('avvist', [{ fra: '2027-12-30', til: '2028-01-03' }], '2027-01-04')).toBe('Ferieønsket ditt 30. des.–3. jan. 2028 er avvist.')
    expect(beskjedtekst('godkjent', [{ fra: '2027-03-01', til: '2027-03-01' }], '2027-01-04')).toBe('Ferieønsket ditt 1. mars er godkjent.')
    expect(beskjedtekst('godkjent', onsker(3), '2027-01-04')).toBe('Tre ferieønsker er godkjent.')
    expect(beskjedtekst('avvist', onsker(2), '2027-01-04')).toBe('To ferieønsker er avvist.')
    expect(beskjedtekst('godkjent', onsker(14), '2027-01-04')).toBe('14 ferieønsker er godkjent.')
  })

  it('sier navnet på en annen status leder har behandlet, og «fraværsperioder» blant flere (#1236)', () => {
    const avspasering = { fra: '2027-02-16', til: '2027-02-16', art: 'status:avspasering' as const, navn: 'Avspasering' }
    expect(beskjedtekst('godkjent', [avspasering], '2027-01-04')).toBe('Avspasering 16. feb. er godkjent.')
    expect(beskjedtekst('avvist', [{ ...avspasering, navn: undefined }], '2027-01-04')).toBe('Fraværet ditt 16. feb. er avvist.')
    expect(beskjedtekst('godkjent', [{ fra: '2027-03-01', til: '2027-03-01', art: 'ferie' as const }], '2027-01-04')).toBe('Ferieønsket ditt 1. mars er godkjent.')
    expect(beskjedtekst('godkjent', [{ fra: '2027-02-16', til: '2027-02-17' }, { fra: '2027-03-01', til: '2027-03-01' }, avspasering], '2027-01-04')).toBe('Tre fraværsperioder er godkjent.')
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
    // Ett ønske står med datoene; flere står med antallet, og datoene kommer først med «Vis i kalenderen».
    expect(within(avvist!).getByText(AVVIST)).toBeTruthy()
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
    await userEvent.click(await screen.findByRole('button', { name: `Lukk: ${GODKJENT}` }))
    expect(screen.queryByText(GODKJENT)).toBeNull()
    expect(screen.getByText(AVVIST)).toBeTruthy()
    expect(db.kall.find((k) => k.funksjon === 'personal_kvitter_feriebeskjeder')?.argumenter).toEqual({ fagmiljo: 'S', beskjeder: ['b1'] })

    db.kvitteringFeiler = true
    await userEvent.click(screen.getByRole('button', { name: `Lukk: ${AVVIST}` }))
    expect(await screen.findByText(AVVIST)).toBeTruthy()
  })

  it('står på forsiden bare for den som har funksjonen der hen arbeider', () => {
    const har = (navn: string) => (funksjon: string) => funksjon === navn
    expect(beskjederFor(FAGMILJO, har('personal-ferie')).map((b) => b.navn)).toEqual(['personal_ferie'])
    expect(beskjederFor(FAGMILJO, har('personal'))).toEqual([])
    expect(beskjederFor(null, () => true)).toEqual([])
  })

  it('henter bannerne på nytt når dørklokken ringer for ferien og når fanen blir synlig igjen', async () => {
    db.beskjeder = []
    await vis()
    expect(screen.queryByRole('region')).toBeNull()
    db.beskjeder = [{ id: 'n1', beslutning: 'godkjent', fra: '2027-06-07', til: '2027-06-11' }]
    const hentinger = () => db.kall.filter((k) => k.funksjon === 'personal_feriebeskjeder').length
    const for_ = hentinger()
    // Andre ringinger (en kladd) henter ikke.
    act(() => ring('kladd'))
    expect(hentinger()).toBe(for_)
    act(() => ring('feriekalender'))
    expect(await screen.findByText('Ferieønsket ditt 7.–11. juni er godkjent.')).toBeTruthy()
    // Kvittert på en annen enhet: borte når fanen blir synlig igjen.
    db.beskjeder = []
    act(() => {
      document.dispatchEvent(new Event('visibilitychange'))
    })
    await waitFor(() => expect(screen.queryByText(/^Ferieønsket ditt/)).toBeNull())
  })
})
