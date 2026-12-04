// @vitest-environment jsdom
/**
 * Gjentakelsene i kalenderen (#701, A2, docs/personal-aktiviteter.md §2.3 og
 * §9.3–9.4): «Gjenta …» i statusboblen bare med funksjonen
 * `personal-gjentakelser` og for en status uten bemanning fra i dag, kilden,
 * alle konfliktene før noe lagres og de bortvalgte datoene samlet, «Endre
 * gjentakelsen» med statusen, klokkeslettet, merknaden og regelen, «Stopp»,
 * angre og gjør om i kalenderen, og listen over gjentakelsene. Kallene til
 * databasen er byttet ut; serveren er prøvd i `statusserier.db.test.ts`. Bare
 * syntetiske medarbeidere (`fixtures.ts`).
 */
import { cleanup, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState, type ReactNode } from 'react'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { STATUS_IDS as S } from '@delt/personal/catalog'
import { addDays } from '@delt/personal/dates'
import type { Gjentakelse } from '@delt/personal/gjentakelse'
import type { Seriedel, Statusserie } from '@delt/personal/statusserier'
import type { CalendarEntry, PlannerState } from '@delt/personal/types'
import { INGEN_RETTIGHETER, RettigheterKilde, type Rettigheter } from '../../auth/rettigheter'
import { glemBildet, taBilde } from '../../oppdatering/bevaring'
import { makeState } from './fixtures'
import { TEST_TODAY } from './hjelp'

const api = vi.hoisted(() => ({
  lagre: vi.fn(),
  endre: vi.fn(),
  serier: [] as unknown[],
  meldinger: [] as { tekst: string; tone?: string; steg?: number }[],
  steg: [] as { label: string; angre: () => Promise<{ motsteg: unknown; melding?: string }> }[],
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
    // Angre og gjør om går gjennom de byttede kallene over.
    settDelerUtenKonflikter: async (f: string, s: unknown, deler: unknown, unntak: unknown) => {
      try {
        return { serie: await api.endre(f, s, deler, null, [], unntak), utelatt: [] }
      } catch (e) {
        if (!(e instanceof ekte.Seriekonflikter)) throw e
        const utelatt = e.konflikter.map((x) => x.dato)
        return { serie: await api.endre(f, s, deler, null, utelatt, unntak), utelatt }
      }
    },
  }
})

const { Kontekst } = (await import('../../personal/kalender/Kalenderdata')) as unknown as { Kontekst: React.Context<unknown> }
const { Statusboble } = await import('../../personal/kalender/Statusboble')
const { Gjentakelsesknapp } = await import('../../personal/gjentakelse/Gjentakelsesliste')
const { Seriekonflikter } = await import('../../personal/gjentakelse/statusserieapi')

const TUE = TEST_TODAY
const FAGMILJO = 'test'
const MED: Rettigheter = { ...INGEN_RETTIGHETER, funksjoner: [{ funksjon: 'personal-gjentakelser', fagmiljo: FAGMILJO }] }
const UKENTLIG: Gjentakelse = { frekvens: 'uke', intervall: 1, ukedager: [2], slutt: { type: 'aldri' } }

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
/** Serien slik serveren svarer: med en ny revisjon for hvert kall. */
let revisjon = 100
const svar = (_f: string, _x: unknown, deler: Seriedel[]): Statusserie => ({ id: 's1', medarbeider: 'f1', revisjon: (revisjon += 1), deler, unntak: [] })
beforeEach(() => {
  revisjon = 100
  api.lagre.mockReset().mockImplementation((f: string, m: string, deler: Seriedel[]) => Promise.resolve(svar(f, m, deler)))
  api.endre.mockReset().mockImplementation((f: string, s: unknown, deler: Seriedel[]) => Promise.resolve(svar(f, s, deler)))
  api.serier = []
  api.meldinger = []
  api.steg = []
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
    endringsklokke: 0,
    aktivPaa: () => true,
    commit: (_l: string, next: PlannerState) => {
      settState(next)
      return Promise.resolve(true)
    },
    leggTilSteg: (label: string, angre: (typeof api.steg)[number]['angre']) => api.steg.push({ label, angre }),
    revisjon: () => 7,
    notify: (tekst: string, tone?: string, steg?: number) => api.meldinger.push({ tekst, tone, ...(steg ? { steg } : {}) }),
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
const norsk = (d: string) => d.split('-').reverse().join('.')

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

  it('lagrer en del med statusen, merknaden og klokkeslettet, med cellen som kilde, og kan angres i kalenderen', async () => {
    const { onLukk } = vis(med({ personId: 'f1', date: TUE, statusId: S.homeOffice, note: 'Fast', time: { start: 480, end: 720 } }))
    await userEvent.click(gjenta()!)
    const d = within(screen.getByRole('dialog', { name: /Tilpasset gjentakelse/ }))
    await userEvent.click(d.getByRole('button', { name: 'Ferdig' }))
    const del = { fra: TUE, anker: TUE, status: S.homeOffice, merknad: 'Fast', tid: { start: 480, end: 720 }, regel: expect.objectContaining({ frekvens: 'uke', intervall: 1 }) }
    expect(api.lagre).toHaveBeenCalledWith(FAGMILJO, 'f1', [del], { dato: TUE, revisjon: 7 }, [])
    expect(api.steg.map((x) => x.label)).toEqual(['Gjenta status'])
    expect(api.meldinger).toEqual([{ tekst: 'Gjentakelsen er lagret.', tone: 'success', steg: 1 }])
    expect(onLukk).toHaveBeenCalled()

    // Angre: serien får ingen deler og ingen unntak; cellen den startet fra, kjenner
    // serien selv (kilden), så den står uten å nevnes.
    const angret = await api.steg[0]!.angre()
    expect(api.endre).toHaveBeenLastCalledWith(FAGMILJO, expect.objectContaining({ id: 's1', revisjon: 101 }), [], null, [], [])
    // Gjør om: delene igjen mot revisjonen angre ga, uten kilde.
    const gjort = await (angret.motsteg as () => Promise<{ melding?: string }>)()
    expect(api.endre).toHaveBeenLastCalledWith(FAGMILJO, expect.objectContaining({ revisjon: 102 }), [del], null, [], [])
    expect(gjort.melding).toBeUndefined()
  })

  it('viser alle de opptatte datoene og lagrer bare uten dem, også når nye kommer til', async () => {
    const konflikter = Array.from({ length: 12 }, (_, i) => ({ dato: addDays(TUE, 7 * (i + 1)), grunn: 'Dagen har alt en registrering (Ferie).' }))
    const ny = [{ dato: addDays(TUE, 7 * 20), grunn: 'Dagen har alt en registrering (Kurs).' }]
    api.lagre.mockRejectedValueOnce(new Seriekonflikter('Noen av datoene er opptatt.', konflikter))
    api.lagre.mockRejectedValueOnce(new Seriekonflikter('Noen av datoene er opptatt.', ny))
    vis(med({ personId: 'f1', date: TUE, statusId: S.homeOffice }))
    await userEvent.click(gjenta()!)
    await userEvent.click(within(screen.getByRole('dialog', { name: /Tilpasset gjentakelse/ })).getByRole('button', { name: 'Ferdig' }))
    let k = within(await screen.findByRole('dialog', { name: /Noen datoer er opptatt/ }))
    expect(k.getByText(/Disse 12 datoene får ikke statusen/)).toBeTruthy()
    expect(k.getAllByRole('listitem').map((li) => li.textContent)).toEqual(konflikter.map((x) => `${norsk(x.dato)}: ${x.grunn}`))
    expect(api.meldinger).toEqual([])
    // Konfliktene og kommandoen de gjelder, tas vare på ved en oppdatering av appen.
    expect(Object.values(taBilde().verdier)).toContainEqual(expect.objectContaining({ konflikter, kommando: expect.objectContaining({ label: 'Gjenta status' }) }))
    await userEvent.click(k.getByRole('button', { name: 'Lagre uten disse datoene' }))
    k = within(await screen.findByRole('dialog', { name: /Noen datoer er opptatt/ }))
    expect(k.getAllByRole('listitem').map((li) => li.textContent)).toEqual([`${norsk(ny[0]!.dato)}: ${ny[0]!.grunn}`])
    await userEvent.click(k.getByRole('button', { name: 'Lagre uten disse datoene' }))
    expect(api.lagre).toHaveBeenCalledTimes(3)
    expect(api.lagre.mock.calls[2]![4]).toEqual([...konflikter, ...ny].map((x) => x.dato))
    expect(api.meldinger).toEqual([{ tekst: 'Gjentakelsen er lagret. 13 datoer er hoppet over.', tone: 'success', steg: 1 }])
  })
})

describe('en forekomst', () => {
  const del: Seriedel = { fra: addDays(TUE, -7), anker: addDays(TUE, -7), status: S.homeOffice, regel: UKENTLIG }
  const serie: Statusserie = { id: 's1', medarbeider: 'f1', revisjon: 9, deler: [del], unntak: [] }

  it('viser regelen, og «Stopp» for denne og alle fremtidige gir serien delen før datoen', async () => {
    api.serier = [serie]
    vis(med({ personId: 'f1', date: addDays(TUE, 7), statusId: S.homeOffice, series: 's1' }), { dag: addDays(TUE, 7) })
    expect(gjenta()).toBeNull()
    expect(await screen.findByText('Hver uke på tirsdag')).toBeTruthy()
    await userEvent.click(screen.getByRole('button', { name: 'Stopp' }))
    const d = within(screen.getByRole('dialog', { name: /Slette gjentakende oppføring/ }))
    expect(d.getAllByRole('radio').map((r) => r.parentElement!.textContent)).toEqual([expect.stringMatching(/^Bare denne/), 'Denne og alle fremtidige', 'Hele serien'])
    await userEvent.click(d.getByLabelText('Denne og alle fremtidige'))
    await userEvent.click(d.getByRole('button', { name: 'OK' }))
    expect(api.endre).toHaveBeenCalledWith(FAGMILJO, serie, [{ ...del, til: addDays(TUE, 6) }], undefined, [])
    expect(api.meldinger).toEqual([{ tekst: 'Gjentakelsen er stoppet.', tone: 'success', steg: 1 }])
    expect(api.steg.map((x) => x.label)).toEqual(['Stopp gjentakelse'])
  })

  it('«Endre gjentakelsen» for hele serien endrer statusen, klokkeslettet og merknaden fra den neste datoen, med takten bevart', async () => {
    api.serier = [serie]
    vis(med({ personId: 'f1', date: addDays(TUE, 7), statusId: S.homeOffice, series: 's1' }), { dag: addDays(TUE, 7) })
    await screen.findByText('Hver uke på tirsdag')
    await userEvent.click(screen.getByRole('button', { name: 'Endre gjentakelsen' }))
    const valg = within(screen.getByRole('dialog', { name: /Endre gjentakende oppføring/ }))
    expect(valg.queryByLabelText(/^Bare denne/)).toBeNull()
    await userEvent.click(valg.getByLabelText('Hele serien'))
    await userEvent.click(valg.getByRole('button', { name: 'OK' }))
    const d = within(screen.getByRole('dialog', { name: 'Endre gjentakelsen' }))
    await userEvent.selectOptions(d.getByLabelText('Status'), 'Forskning')
    await userEvent.click(d.getByRole('switch', { name: 'Hele dagen' }))
    await userEvent.type(d.getByLabelText('Fra'), '08:00')
    await userEvent.type(d.getByLabelText('Til'), '12:00')
    await userEvent.type(d.getByLabelText('Merknad'), 'Prosjekt')
    await userEvent.click(d.getByRole('button', { name: 'Lagre' }))
    // Hele serien begynner ved den første datoen fra i dag (i dag er en tirsdag); delen før står.
    expect(api.endre).toHaveBeenCalledWith(
      FAGMILJO,
      serie,
      [
        { ...del, til: addDays(TUE, -1) },
        { fra: TUE, anker: del.anker, regel: UKENTLIG, status: S.research, tid: { start: 480, end: 720 }, merknad: 'Prosjekt' },
      ],
      undefined,
      [],
    )
    expect(api.meldinger).toEqual([{ tekst: 'Gjentakelsen er endret.', tone: 'success', steg: 1 }])
  })

  it('angre gir serien den forrige listen, og opptatte datoer hoppes over med beskjed', async () => {
    api.serier = [serie]
    vis(med({ personId: 'f1', date: TUE, statusId: S.homeOffice, series: 's1' }))
    await screen.findByText('Hver uke på tirsdag')
    await userEvent.click(screen.getByRole('button', { name: 'Stopp' }))
    const d = within(screen.getByRole('dialog', { name: /Slette gjentakende oppføring/ }))
    await userEvent.click(d.getByLabelText('Hele serien'))
    await userEvent.click(d.getByRole('button', { name: 'OK' }))
    const stoppet = [{ ...del, til: addDays(TUE, -1) }]
    expect(api.endre).toHaveBeenLastCalledWith(FAGMILJO, serie, stoppet, undefined, [])
    api.endre.mockRejectedValueOnce(new Seriekonflikter('Opptatt.', [{ dato: addDays(TUE, 14), grunn: 'Dagen har alt en registrering (Ferie).' }]))
    const r = await api.steg[0]!.angre()
    expect(api.endre).toHaveBeenLastCalledWith(FAGMILJO, expect.objectContaining({ revisjon: 101 }), [del], null, [addDays(TUE, 14)], [])
    expect(r.melding).toBe('Én dato var opptatt og er hoppet over.')
  })

  it('angre og gjør om setter unntakene tilbake slik de var før og etter kommandoen, med arten', async () => {
    const medUnntak: Statusserie = { ...serie, unntak: [{ dato: addDays(TUE, 7), art: 'utelatt' }] }
    api.serier = [medUnntak]
    // Serveren svarer med unntaket på en ny dato etter kommandoen.
    api.endre.mockImplementationOnce((f: string, s: unknown, deler: Seriedel[]) =>
      Promise.resolve({ ...svar(f, s, deler), unntak: [{ dato: addDays(TUE, 21), art: 'hoppet_over' as const }] }),
    )
    vis(med({ personId: 'f1', date: TUE, statusId: S.homeOffice, series: 's1' }))
    await screen.findByText('Hver uke på tirsdag')
    await userEvent.click(screen.getByRole('button', { name: 'Stopp' }))
    const d = within(screen.getByRole('dialog', { name: /Slette gjentakende oppføring/ }))
    await userEvent.click(d.getByLabelText('Denne og alle fremtidige'))
    await userEvent.click(d.getByRole('button', { name: 'OK' }))
    const angret = await api.steg[0]!.angre()
    expect(api.endre).toHaveBeenLastCalledWith(FAGMILJO, expect.objectContaining({ revisjon: 101 }), [del], null, [], [{ dato: addDays(TUE, 7), art: 'utelatt' }])
    await (angret.motsteg as () => Promise<unknown>)()
    expect(api.endre).toHaveBeenLastCalledWith(FAGMILJO, expect.objectContaining({ revisjon: 102 }), [{ ...del, til: addDays(TUE, -1) }], null, [], [{ dato: addDays(TUE, 21), art: 'hoppet_over' }])
  })
})

describe('listen over gjentakelsene', () => {
  it('viser seriene med regelen og unntakene, og «Stopp» stopper hele serien fra den neste datoen', async () => {
    const del: Seriedel = { fra: addDays(TUE, 1), anker: addDays(TUE, 1), status: S.homeOffice, regel: { ...UKENTLIG, ukedager: [3] }, merknad: 'Fast' }
    const s: Statusserie = { id: 's1', medarbeider: 'f1', revisjon: 4, deler: [del], unntak: [{ dato: addDays(TUE, 8), art: 'utelatt', grunn: 'Dagen har alt en registrering (Ferie).' }] }
    const ferdig: Statusserie = { id: 's2', medarbeider: 'f1', revisjon: 5, siste: addDays(TUE, -1), deler: [{ ...del, fra: addDays(TUE, -30), anker: addDays(TUE, -30), til: addDays(TUE, -1) }], unntak: [] }
    api.serier = [s, ferdig]
    render(
      <RettigheterKilde verdi={MED}>
        <Fake start={makeState()}>
          <Gjentakelsesknapp />
        </Fake>
      </RettigheterKilde>,
    )
    await userEvent.click(screen.getByRole('button', { name: 'Gjentakelser' }))
    const d = within(screen.getByRole('dialog', { name: 'Gjentakelser' }))
    const rader = await d.findAllByRole('listitem')
    expect(rader[0]!.textContent).toContain('Kari Prøvesen: Hjemmekontor')
    expect(rader[0]!.textContent).toContain(`Hver uke på onsdag. Neste: ${norsk(addDays(TUE, 1))}. Merknad: Fast`)
    expect(d.getByText('Én dato er unntatt')).toBeTruthy()
    expect(d.getByText(`${norsk(addDays(TUE, 8))}: valgt bort (Dagen har alt en registrering (Ferie).)`)).toBeTruthy()
    // Den ferdige serien står ikke.
    expect(d.getAllByRole('button', { name: 'Stopp' })).toHaveLength(1)
    await userEvent.click(d.getByRole('button', { name: 'Stopp' }))
    expect(api.endre).toHaveBeenCalledWith(FAGMILJO, s, [], undefined, [])
    expect(api.meldinger).toEqual([{ tekst: 'Gjentakelsen er stoppet.', tone: 'success', steg: 1 }])
  })

  it('står ikke uten funksjonen', () => {
    render(
      <RettigheterKilde verdi={INGEN_RETTIGHETER}>
        <Fake start={makeState()}>
          <Gjentakelsesknapp />
        </Fake>
      </RettigheterKilde>,
    )
    expect(screen.queryByRole('button', { name: 'Gjentakelser' })).toBeNull()
  })
})
