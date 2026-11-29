// @vitest-environment jsdom
/**
 * Påminnelsene i appen (P6, A-NY-11): valgene per oppgavetype under
 * «Påminnelser om vakter og oppgaver» i varselinnstillingene og i
 * «Mine vakter» (`Kalendervarsler`), med syntetiske data og falske kall.
 */
import { REMINDER_LIMITS, type Reminder } from '@delt/personal/reminders'
import { cleanup, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { Suspense } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { INGEN_RETTIGHETER, type Fagmiljoreferanse, type Rettigheter } from '../../auth/rettigheter'
import { Enhetsvarsler, type Formaltjeneste } from '../../components/varsler/Enhetsvarsler'
import { VARSELFORMAL } from '../../enhetsvarsler/formal'
import type { Paaminnelsestjeneste } from '../../personal/paaminnelser/api'
import { lesPaaminnelsesvalg } from '../../personal/paaminnelser/api'
import { KALENDERFORMAL } from '../../personal/paaminnelser/Kalendervarsler'
import { glemBildet, oppdaterOgTaVare } from '../../oppdatering/bevaring'
import { Paaminnelsesvalg } from '../../personal/paaminnelser/Paaminnelsesvalg'

const LAB: Fagmiljoreferanse = { id: 'lab', nokkel: 'lab', navn: 'Syntetisk lab', standard: true, apent: true, ikon: 'laboratorium' }
let rettigheter: Rettigheter = { ...INGEN_RETTIGHETER, arbeidsfagmiljo: LAB, mineFagmiljoer: [LAB], funksjoner: [{ funksjon: 'personal', fagmiljo: 'lab' }] }

vi.mock('../../auth/rettigheter', async (original) => ({
  ...(await original<typeof import('../../auth/rettigheter')>()),
  useRettigheter: () => rettigheter,
}))
vi.mock('../../auth/okt', () => ({ useProfil: () => ({ id: 'meg' }) }))
vi.mock('../../auth/klient', () => ({ klient: () => ({}) }))

afterEach(() => {
  cleanup()
  glemBildet()
  sessionStorage.clear()
})

const OPPGAVER = [
  { status: 'vakt1', navn: 'Vakt 1' },
  { status: 'referent', navn: 'Referent' },
]

/** En falsk database: lagrer det den får, og svarer med det. */
function falsk(start: Reminder[] = [], lagre?: Paaminnelsestjeneste['lagre']) {
  let lagret = start
  const t: Paaminnelsestjeneste = {
    hent: vi.fn(async () => ({ oppgaver: OPPGAVER, paaminnelser: lagret, medarbeider: true })),
    lagre: vi.fn(
      lagre ??
        (async (_f: string, l: readonly Reminder[]) => {
          lagret = [...l]
          return { oppgaver: OPPGAVER, paaminnelser: lagret, medarbeider: true }
        }),
    ),
  }
  return { t, lagret: () => lagret }
}

describe('valgene per oppgavetype', () => {
  it('legger til, endrer og fjerner påminnelser, og lagrer hver endring med en gang', async () => {
    const { t, lagret } = falsk()
    render(<Paaminnelsesvalg tjeneste={t} />)
    const vakt = await screen.findByRole('group', { name: 'Vakt 1' })
    expect(within(vakt).getByText('Ingen påminnelse.')).toBeTruthy()
    await userEvent.click(within(vakt).getByRole('button', { name: 'Legg til påminnelse' }))
    await waitFor(() => expect(lagret()).toEqual([{ statusId: 'vakt1', daysBefore: 1, time: '15:00' }]))
    expect(t.lagre).toHaveBeenLastCalledWith('lab', [{ statusId: 'vakt1', daysBefore: 1, time: '15:00' }])
    // Når: samme dag.
    await userEvent.selectOptions(within(vakt).getByRole('combobox', { name: 'Vakt 1: når' }), 'Samme dag')
    await waitFor(() => expect(lagret()).toEqual([{ statusId: 'vakt1', daysBefore: 0, time: '15:00' }]))
    // Klokkeslettet lagres når feltet forlates.
    const kl = within(vakt).getByLabelText<HTMLInputElement>('Vakt 1: klokkeslett')
    await userEvent.clear(kl)
    await userEvent.type(kl, '07:30')
    expect(lagret()[0]!.time).toBe('15:00')
    await userEvent.tab()
    await waitFor(() => expect(lagret()).toEqual([{ statusId: 'vakt1', daysBefore: 0, time: '07:30' }]))
    await userEvent.click(within(vakt).getByRole('button', { name: /Fjern påminnelsen for vakt 1 samme dag kl\. 07:30/ }))
    await waitFor(() => expect(lagret()).toEqual([]))
  })

  it(`tillater høyst ${REMINDER_LIMITS.perTask} per oppgavetype, og to like lagres ikke`, async () => {
    const tre = [0, 1, 2].map((d) => ({ statusId: 'referent', daysBefore: d, time: '08:00' }))
    const { t } = falsk(tre)
    render(<Paaminnelsesvalg tjeneste={t} />)
    const referent = await screen.findByRole('group', { name: 'Referent' })
    expect(within(referent).queryByRole('button', { name: 'Legg til påminnelse' })).toBeNull()
    expect(within(await screen.findByRole('group', { name: 'Vakt 1' })).getByRole('button', { name: 'Legg til påminnelse' })).toBeTruthy()
    // Den første (to dager før) gjort lik den neste: feilen vises, og ingenting sendes.
    await userEvent.selectOptions(within(referent).getAllByRole('combobox')[0]!, 'Dagen før')
    expect(await screen.findByRole('alert')).toHaveProperty('textContent', 'To påminnelser er like.')
    expect(t.lagre).not.toHaveBeenCalled()
  })

  it('lagrer én om gangen, i rekkefølge, og hopper over et valg som er gått forbi før det er sendt', async () => {
    const ventende: { liste: Reminder[]; svar: () => void }[] = []
    const { t } = falsk([{ statusId: 'vakt1', daysBefore: 1, time: '15:00' }], (_f, l) =>
      new Promise((ferdig) => ventende.push({ liste: [...l], svar: () => ferdig({ oppgaver: OPPGAVER, paaminnelser: [...l], medarbeider: true }) })),
    )
    render(<Paaminnelsesvalg tjeneste={t} />)
    await screen.findByRole('group', { name: 'Vakt 1' })
    // Raden tegnes på nytt for hvert valg, så feltet hentes hver gang.
    const naar = () => screen.getByRole<HTMLSelectElement>('combobox', { name: 'Vakt 1: når' })
    await userEvent.selectOptions(naar(), 'Samme dag')
    await userEvent.selectOptions(naar(), '2 dager før')
    await userEvent.selectOptions(naar(), '3 dager før')
    // Bare det første er sendt; de neste venter på svaret.
    expect(ventende.map((v) => v.liste[0]!.daysBefore)).toEqual([0])
    ventende[0]!.svar()
    // Det mellomste er gått forbi og sendes aldri; det siste sendes etter det første.
    await waitFor(() => expect(ventende.map((v) => v.liste[0]!.daysBefore)).toEqual([0, 3]))
    ventende[1]!.svar()
    await waitFor(() => expect(naar().value).toBe('3'))
    expect(t.lagre).toHaveBeenCalledTimes(2)
  })

  it('tar vare på et klokkeslett som ikke er lagret ennå, når appen oppdateres', async () => {
    const start = [{ statusId: 'vakt1', daysBefore: 1, time: '15:00' }]
    const { t } = falsk(start)
    render(<Paaminnelsesvalg tjeneste={t} />)
    const kl = within(await screen.findByRole('group', { name: 'Vakt 1' })).getByLabelText<HTMLInputElement>('Vakt 1: klokkeslett')
    await userEvent.clear(kl)
    await userEvent.type(kl, '06:45')
    // «Oppdater nå» før feltet er forlatt: den nye versjonen viser utkastet, og ingenting er lagret.
    oppdaterOgTaVare(vi.fn())
    cleanup()
    glemBildet()
    render(<Paaminnelsesvalg tjeneste={falsk(start).t} />)
    const igjen = within(await screen.findByRole('group', { name: 'Vakt 1' })).getByLabelText<HTMLInputElement>('Vakt 1: klokkeslett')
    expect(igjen.value).toBe('06:45')
    expect(t.lagre).not.toHaveBeenCalled()
  })

  it('viser feilen fra databasen og henter valgene på nytt', async () => {
    const { t } = falsk([], async () => {
      throw new Error('Påminnelser kan bare gjelde vaktene og oppgavene i kalenderen.')
    })
    render(<Paaminnelsesvalg tjeneste={t} />)
    await userEvent.click(within(await screen.findByRole('group', { name: 'Vakt 1' })).getByRole('button', { name: 'Legg til påminnelse' }))
    expect((await screen.findByRole('alert')).textContent).toBe('Påminnelser kan bare gjelde vaktene og oppgavene i kalenderen.')
    await waitFor(() => expect(t.hent).toHaveBeenCalledTimes(2))
  })

  it('sier fra uten kalenderen i fagmiljøet man arbeider i, og henter ingenting', async () => {
    const { t } = falsk()
    const før = rettigheter
    rettigheter = { ...før, funksjoner: [] }
    render(<Paaminnelsesvalg tjeneste={t} />)
    expect(screen.getByText('Påminnelsene gjelder kalenderen i fagmiljøet du arbeider i.')).toBeTruthy()
    expect(t.hent).not.toHaveBeenCalled()
    rettigheter = før
  })
})

describe('formålene i appen', () => {
  it('står i varselinnstillingene med påminnelsene under, og bare de to i «Mine vakter»', async () => {
    expect(Object.keys(VARSELFORMAL)).toEqual(expect.arrayContaining([...KALENDERFORMAL]))
    expect(VARSELFORMAL.kalender!.Innstillinger).toBeTruthy()
    const tjeneste: Formaltjeneste = {
      hent: vi.fn(async () => [
        { formal: 'chat', pa: true },
        { formal: 'kalender', pa: false },
        { formal: 'kalenderendring', pa: false },
      ]),
      sett: vi.fn(async () => undefined),
    }
    render(
      <Suspense fallback={null}>
        <Enhetsvarsler varsler={null} tjeneste={tjeneste} formal={KALENDERFORMAL} />
      </Suspense>,
    )
    expect(await screen.findByRole('switch', { name: /Påminnelser om vakter og oppgaver/ })).toBeTruthy()
    expect(screen.getByRole('switch', { name: /Endringer i planen din/ })).toBeTruthy()
    expect(screen.queryByRole('switch', { name: /Chatmeldinger/ })).toBeNull()
  })

  it('leser svaret fra databasen og hopper over det som har feil form', () => {
    expect(
      lesPaaminnelsesvalg({
        oppgaver: [{ status: 'vakt1', navn: 'Vakt 1', ikon: 'shield-1' }, { status: 1 }],
        paaminnelser: [{ status: 'vakt1', dager: 1, kl: '15:00' }, { status: 'vakt1', dager: '1', kl: '15:00' }],
        medarbeider: true,
      }),
    ).toEqual({ oppgaver: [{ status: 'vakt1', navn: 'Vakt 1' }], paaminnelser: [{ statusId: 'vakt1', daysBefore: 1, time: '15:00' }], medarbeider: true })
    expect(lesPaaminnelsesvalg(null)).toEqual({ oppgaver: [], paaminnelser: [], medarbeider: false })
  })
})
