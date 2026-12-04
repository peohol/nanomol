// @vitest-environment jsdom
/**
 * Gjentakelsen i statusboblen (#701, A2, docs/personal-aktiviteter.md §2.3 og
 * §9.3–9.4): bare med funksjonen `personal-gjentakelser`, bare for en status
 * uten bemanning fra i dag, konfliktene før noe lagres, og «Endre» og «Stopp»
 * for en forekomst. Kallene til databasen er byttet ut; serveren er prøvd i
 * `statusserier.db.test.ts`. Bare syntetiske medarbeidere (`fixtures.ts`).
 */
import { cleanup, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState, type ReactNode } from 'react'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { STATUS_IDS as S } from '@delt/personal/catalog'
import { addDays } from '@delt/personal/dates'
import type { Statusserie } from '@delt/personal/statusserier'
import type { CalendarEntry, PlannerState } from '@delt/personal/types'
import { INGEN_RETTIGHETER, RettigheterKilde, type Rettigheter } from '../../auth/rettigheter'
import { glemBildet, taBilde } from '../../oppdatering/bevaring'
import { makeState } from './fixtures'
import { TEST_TODAY } from './hjelp'

const api = vi.hoisted(() => ({
  lagre: vi.fn(),
  endre: vi.fn(),
  serier: [] as unknown[],
  meldinger: [] as { tekst: string; tone?: string }[],
}))

vi.mock('../../personal/kalender/Kalenderdata', async () => {
  const React = await import('react')
  const Kontekst = React.createContext<unknown>(null)
  return { Kontekst, useKalender: () => React.useContext(Kontekst) }
})
vi.mock('../../personal/kalender/flytting/Flytting', () => ({ useFlytting: () => ({ aktiv: null, start: () => {}, avbryt: () => {} }) }))
vi.mock('../../personal/gjentakelse/statusserieapi', async (original) => {
  const ekte = await original<typeof import('../../personal/gjentakelse/statusserieapi')>()
  return {
    ...ekte,
    hentStatusserier: () => Promise.resolve(api.serier),
    lagreStatusserie: (...a: unknown[]) => api.lagre(...a),
    endreStatusserie: (...a: unknown[]) => api.endre(...a),
  }
})

const { Kontekst } = (await import('../../personal/kalender/Kalenderdata')) as unknown as { Kontekst: React.Context<unknown> }
const { Statusboble } = await import('../../personal/kalender/Statusboble')
const { Seriekonflikter } = await import('../../personal/gjentakelse/statusserieapi')

const TUE = TEST_TODAY
const FAGMILJO = 'test'
const MED: Rettigheter = { ...INGEN_RETTIGHETER, funksjoner: [{ funksjon: 'personal-gjentakelser', fagmiljo: FAGMILJO }] }

beforeAll(() => {
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  }
  HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) {
    this.setAttribute('open', '')
  }
  HTMLDialogElement.prototype.close ??= function (this: HTMLDialogElement) {
    this.removeAttribute('open')
    this.dispatchEvent(new Event('close'))
  }
})
beforeEach(() => {
  api.lagre.mockReset().mockResolvedValue(null)
  api.endre.mockReset().mockResolvedValue({ serie: null, forrige: null })
  api.serier = []
  api.meldinger = []
})
afterEach(() => {
  cleanup()
  glemBildet()
  sessionStorage.clear()
})

function Fake({ start, children }: { start: PlannerState; children: ReactNode }) {
  const [state, settState] = useState(start)
  const verdi = {
    state,
    role: 'planner',
    today: TUE,
    meg: null,
    fagmiljo: FAGMILJO,
    aktivPaa: () => true,
    commit: (_l: string, next: PlannerState) => {
      settState(next)
      return Promise.resolve(true)
    },
    notify: (tekst: string, tone?: string) => api.meldinger.push({ tekst, tone }),
    hentPaNytt: () => Promise.resolve(),
  }
  return <Kontekst.Provider value={verdi}>{children}</Kontekst.Provider>
}

const med = (...entries: Omit<CalendarEntry, 'id' | 'ruleVersion'>[]): PlannerState => {
  const s = makeState()
  return { ...s, entries: entries.map((e, i) => ({ id: `t${i}`, ruleVersion: s.rules.version, ...e })) }
}

function vis(start: PlannerState, { rettigheter = MED, dag = TUE }: { rettigheter?: Rettigheter; dag?: string } = {}) {
  const onLukk = vi.fn()
  render(
    <RettigheterKilde verdi={rettigheter}>
      <Fake start={start}>
        <Statusboble personId="f1" dato={dag} anker={null} folk={start.people} onLukk={onLukk} />
      </Fake>
    </RettigheterKilde>,
  )
  return { onLukk }
}

const gjenta = () => screen.queryByRole('button', { name: 'Gjenta …' })

describe('«Gjenta …» i statusboblen', () => {
  it('står bare med funksjonen, for en status uten bemanning fra i dag', () => {
    vis(med({ personId: 'f1', date: TUE, statusId: S.homeOffice }), { rettigheter: INGEN_RETTIGHETER })
    expect(gjenta()).toBeNull()
    cleanup()
    vis(med({ personId: 'f1', date: TUE, statusId: S.homeOffice }))
    expect(gjenta()).not.toBeNull()
    cleanup()
    vis(med({ personId: 'f1', date: TUE, statusId: S.duty1 }))
    expect(gjenta()).toBeNull()
    cleanup()
    const igaar = addDays(TUE, -1)
    vis(med({ personId: 'f1', date: igaar, statusId: S.homeOffice }), { dag: igaar })
    expect(gjenta()).toBeNull()
  })

  it('lagrer regelen med statusen, merknaden og klokkeslettet i cellen', async () => {
    const { onLukk } = vis(med({ personId: 'f1', date: TUE, statusId: S.homeOffice, note: 'Fast', time: { start: 480, end: 720 } }))
    await userEvent.click(gjenta()!)
    const d = within(screen.getByRole('dialog', { name: /Tilpasset gjentakelse/ }))
    await userEvent.click(d.getByRole('button', { name: 'Ferdig' }))
    expect(api.lagre).toHaveBeenCalledWith(
      FAGMILJO,
      'f1',
      TUE,
      { status: S.homeOffice, merknad: 'Fast', tid: { start: 480, end: 720 }, regel: expect.objectContaining({ frekvens: 'uke', intervall: 1 }) },
      [],
    )
    expect(api.meldinger).toEqual([{ tekst: 'Gjentakelsen er lagret.', tone: 'success' }])
    expect(onLukk).toHaveBeenCalled()
  })

  it('viser de opptatte datoene og lagrer bare uten dem når brukeren sier ja', async () => {
    const konflikter = [
      { dato: addDays(TUE, 7), grunn: 'Dagen har alt en registrering (Ferie).' },
      { dato: addDays(TUE, 14), grunn: 'Dagen har alt en registrering (Vakt 1).' },
    ]
    api.lagre.mockRejectedValueOnce(new Seriekonflikter('Noen av datoene er opptatt.', konflikter))
    vis(med({ personId: 'f1', date: TUE, statusId: S.homeOffice }))
    await userEvent.click(gjenta()!)
    await userEvent.click(within(screen.getByRole('dialog', { name: /Tilpasset gjentakelse/ })).getByRole('button', { name: 'Ferdig' }))
    const k = within(await screen.findByRole('dialog', { name: /Noen datoer er opptatt/ }))
    expect(k.getByText(/Disse 2 datoene får ikke statusen/)).toBeTruthy()
    expect(k.getAllByRole('listitem').map((li) => li.textContent)).toEqual(konflikter.map((x) => `${x.dato.split('-').reverse().join('.')}: ${x.grunn}`))
    expect(api.meldinger).toEqual([])
    // Konfliktene og kallet de gjelder, tas vare på ved en oppdatering av appen.
    expect(Object.values(taBilde().verdier)).toContainEqual(expect.objectContaining({ t: 'konflikter', konflikter, op: expect.objectContaining({ t: 'ny' }) }))
    await userEvent.click(k.getByRole('button', { name: 'Lagre uten disse datoene' }))
    expect(api.lagre).toHaveBeenCalledTimes(2)
    expect(api.lagre.mock.calls[1]![4]).toEqual(konflikter.map((x) => x.dato))
    expect(api.meldinger).toEqual([{ tekst: 'Gjentakelsen er lagret. De opptatte datoene er hoppet over.', tone: 'success' }])
  })
})

describe('en forekomst', () => {
  const serie: Statusserie = {
    id: 's1',
    rot: 's1',
    medarbeider: 'f1',
    status: S.homeOffice,
    start: addDays(TUE, -7),
    regel: { frekvens: 'uke', intervall: 1, ukedager: [2], slutt: { type: 'aldri' } },
    revisjon: 9,
    unntak: [],
  }

  it('viser regelen, og «Stopp» for denne og alle fremtidige sletter fra datoen', async () => {
    api.serier = [serie]
    vis(med({ personId: 'f1', date: TUE, statusId: S.homeOffice, series: 's1' }))
    expect(gjenta()).toBeNull()
    expect(await screen.findByText('Hver uke på tirsdag')).toBeTruthy()
    await userEvent.click(screen.getByRole('button', { name: 'Stopp' }))
    const d = within(screen.getByRole('dialog', { name: /Slette gjentakende oppføring/ }))
    expect(d.getAllByRole('radio').map((r) => r.parentElement!.textContent)).toEqual([expect.stringMatching(/^Bare denne/), 'Denne og alle fremtidige', 'Hele serien'])
    await userEvent.click(d.getByLabelText('Denne og alle fremtidige'))
    await userEvent.click(d.getByRole('button', { name: 'OK' }))
    expect(api.endre).toHaveBeenCalledWith(FAGMILJO, serie, TUE, null, [])
    expect(api.meldinger).toEqual([{ tekst: 'Gjentakelsen er stoppet.', tone: 'success' }])
  })

  it('«Endre gjentakelsen» for hele serien gjelder fra i dag, med seriens eget innhold', async () => {
    api.serier = [serie]
    vis(med({ personId: 'f1', date: addDays(TUE, 7), statusId: S.homeOffice, series: 's1' }), { dag: addDays(TUE, 7) })
    await screen.findByText('Hver uke på tirsdag')
    await userEvent.click(screen.getByRole('button', { name: 'Endre gjentakelsen' }))
    const d = within(screen.getByRole('dialog', { name: /Endre gjentakende oppføring/ }))
    expect(d.queryByLabelText(/^Bare denne/)).toBeNull()
    await userEvent.click(d.getByLabelText('Hele serien'))
    await userEvent.click(d.getByRole('button', { name: 'OK' }))
    await userEvent.click(within(screen.getByRole('dialog', { name: /Tilpasset gjentakelse/ })).getByRole('button', { name: 'Ferdig' }))
    expect(api.endre).toHaveBeenCalledWith(FAGMILJO, serie, TUE, { status: S.homeOffice, regel: expect.objectContaining({ frekvens: 'uke' }) }, [])
  })
})
