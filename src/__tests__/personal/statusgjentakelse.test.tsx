// @vitest-environment jsdom
/**
 * Gjentakelsene i kalenderen (#701, #752, docs/personal-aktiviteter.md §2.3 og
 * §9.3–9.4): «Gjenta»-feltet i statusboblen bare med funksjonen
 * `personal-gjentakelser` og for en status uten bemanning fra i dag, kilden,
 * alle konfliktene før noe lagres, og for en forekomst vanlig redigering og
 * sletting med valget av omfang («Bare denne dagen», «Denne og alle fremtidige»,
 * «Hele gjentakelsen») før noe lagres: statusen, merknaden alene, klokkeslettet,
 * regelen og «Gjentas ikke», Avbryt, en status som ikke kan gjentas og en
 * tidligere dato. Angre og gjør om i kalenderen (angre av opprettelsen gir
 * enkeltstatusen tilbake), og listen over gjentakelsene som inngang til den
 * samme redigeringen. Kallene til databasen er byttet ut; serveren er prøvd i
 * `statusserier.db.test.ts`. Bare syntetiske medarbeidere (`fixtures.ts`).
 */
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState, type ReactNode } from 'react'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { STATUS_IDS as S, withCombinations } from '@delt/personal/catalog'
import { addDays } from '@delt/personal/dates'
import { datospenn } from '@delt/personal/forlop'
import type { Gjentakelse } from '@delt/personal/gjentakelse'
import { PERIODEMELDING, PERIODEREGEL } from '@delt/personal/fravaersperioder'
import type { Seriedel, Statusserie } from '@delt/personal/statusserier'
import type { CalendarEntry, PlannerState } from '@delt/personal/types'
import type { Periodeflyttkilde } from '../../personal/kalender/flytting/flytt'
import type { Forlopsoppslag } from '../../personal/kalender/forlop'
import { INGEN_RETTIGHETER, RettigheterKilde, type Rettigheter } from '../../auth/rettigheter'
import { glemBildet, taBilde } from '../../oppdatering/bevaring'
import { dato as datoTekst } from '../../personal/kalender/visning'
import { makeState } from './fixtures'
import { TEST_TODAY } from './hjelp'
import { sporVedUtlasting } from '../hjelp/utlasting'

const api = vi.hoisted(() => ({
  lagre: vi.fn(),
  endre: vi.fn(),
  serier: [] as unknown[],
  meldinger: [] as { tekst: string; tone?: string; steg?: number }[],
  steg: [] as { label: string; angre: () => Promise<{ motsteg: unknown; melding?: string }> }[],
  lagret: [] as string[],
  /** Periodeendringene boblen sender til den felles inngangen (#864). */
  perioder: [] as unknown[],
  /** Det «Flytt» i boblen begynner å flytte (#923). */
  flyttet: [] as unknown[],
}))

vi.mock('../../personal/kalender/Kalenderdata', async () => {
  const React = await import('react')
  const Kontekst = React.createContext<unknown>(null)
  return { Kontekst, useKalender: () => React.useContext(Kontekst), useKalenderbilde: () => React.useContext(Kontekst) }
})
// Boblen sender periodeendringene til den felles inngangen; planen og lagringen prøves i periodeplan- og periodeflyt-testene.
vi.mock('../../personal/perioder/Periodeflyt', async (original) => ({
  ...(await original<object>()),
  usePeriodeflyt: () => ({
    apnePeriodeendring: (op: unknown) => {
      api.perioder.push(op)
      return Promise.resolve('lagret')
    },
    opptatt: false,
  }),
}))
vi.mock('../../personal/kalender/flytting/Flytting', () => ({ useFlytting: () => ({ aktiv: null, start: (x: unknown) => api.flyttet.push(x), avbryt: () => {} }) }))
vi.mock('../../personal/gjentakelse/statusserieapi', async (original) => {
  const ekte = await original<typeof import('../../personal/gjentakelse/statusserieapi')>()
  return {
    ...ekte,
    hentStatusserier: () => Promise.resolve(api.serier),
    lagreStatusserie: (...a: unknown[]) => api.lagre(...a),
    endreStatusserie: (...a: unknown[]) => api.endre(...a),
    // Angre og gjør om går gjennom de byttede kallene over.
    settDelerUtenKonflikter: async (f: string, s: unknown, deler: unknown, unntak: unknown, kilde: unknown = null) => {
      try {
        return { serie: await api.endre(f, s, deler, kilde, [], unntak), utelatt: [] }
      } catch (e) {
        if (!(e instanceof ekte.Seriekonflikter)) throw e
        const utelatt = e.konflikter.map((x) => x.dato)
        return { serie: await api.endre(f, s, deler, kilde, utelatt, unntak), utelatt }
      }
    },
  }
})

const { Kontekst } = (await import('../../personal/kalender/Kalenderdata')) as unknown as { Kontekst: React.Context<unknown> }
const { Statusboble } = await import('../../personal/kalender/Statusboble')
const { Gjentakelsesknapp } = await import('../../personal/gjentakelse/Gjentakelsesliste')
const { SerieredigeringProvider } = await import('../../personal/gjentakelse/Serieredigering')
const { Seriekonflikter } = await import('../../personal/gjentakelse/statusserieapi')
const { useSerieredigering } = await import('../../personal/gjentakelse/serieredigeringskontekst')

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
  api.lagret = []
  api.perioder = []
  api.flyttet = []
})
afterEach(() => {
  cleanup()
  glemBildet()
  sessionStorage.clear()
})

function Fake({ start, medarbeider, children }: { start: PlannerState; medarbeider?: boolean | undefined; children: ReactNode }) {
  const [state, settState] = useState(start)
  const verdi = {
    state,
    role: medarbeider ? 'reader' : 'planner',
    today: TUE,
    meg: medarbeider ? 'f1' : null,
    fagmiljo: FAGMILJO,
    endringsklokke: 0,
    aktivPaa: () => true,
    commit: (label: string, next: PlannerState) => {
      api.lagret.push(label)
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

/** `medarbeider`: f1 selv uten vaktplanansvar; ellers vaktplanansvarlig, som også endrer dagene som har vært (#945). */
function vis(start: PlannerState, { rettigheter = MED, dag = TUE, forlop, medarbeider }: { rettigheter?: Rettigheter; dag?: string; forlop?: Forlopsoppslag; medarbeider?: boolean } = {}) {
  const onLukk = vi.fn()
  render(
    <RettigheterKilde verdi={rettigheter}>
      <Fake start={start} medarbeider={medarbeider}>
        <SerieredigeringProvider>
          <Statusboble personId="f1" dato={dag} anker={null} folk={start.people} onLukk={onLukk} forlop={forlop} />
        </SerieredigeringProvider>
      </Fake>
    </RettigheterKilde>,
  )
  return { onLukk }
}

const gjenta = () => screen.queryByRole('combobox', { name: 'Gjenta' })
const norsk = (d: string) => d.split('-').reverse().join('.')
const dagMnd = (d: string) => datoTekst.dagMnd(d)
const omfang = (d: ReturnType<typeof within>) => d.getAllByRole('radio').map((r: HTMLElement) => r.parentElement!.textContent)
const valg = async (navn: RegExp) => within(await screen.findByRole('dialog', { name: navn }))

describe('«Gjenta» i statusboblen', () => {
  it('står bare med funksjonen, for en status uten bemanning fra i dag, og viser «Gjentas ikke»', () => {
    vis(med({ personId: 'f1', date: TUE, statusId: S.homeOffice }), { rettigheter: INGEN_RETTIGHETER })
    expect(gjenta()).toBeNull()
    cleanup()
    vis(med({ personId: 'f1', date: TUE, statusId: S.homeOffice }))
    expect((gjenta() as HTMLSelectElement).selectedOptions[0]!.textContent).toBe('Gjentas ikke')
    // Ingen egne knapper for gjentakelsen lenger.
    for (const navn of ['Gjenta …', 'Endre gjentakelsen', 'Stopp']) expect(screen.queryByRole('button', { name: navn })).toBeNull()
    cleanup()
    vis(med({ personId: 'f1', date: TUE, statusId: S.duty1 }))
    expect(gjenta()).toBeNull()
    cleanup()
    const igaar = addDays(TUE, -1)
    vis(med({ personId: 'f1', date: igaar, statusId: S.homeOffice }), { dag: igaar })
    expect(gjenta()).toBeNull()
  })

  it('et hurtigvalg gjør statusen gjentakende med cellen som første forekomst; angre gir enkeltstatusen tilbake', async () => {
    vis(med({ personId: 'f1', date: TUE, statusId: S.homeOffice, note: 'Fast', time: { start: 480, end: 720 } }))
    await userEvent.selectOptions(gjenta()!, 'Hver uke på tirsdag')
    const del = { fra: TUE, anker: TUE, status: S.homeOffice, merknad: 'Fast', tid: { start: 480, end: 720 }, regel: UKENTLIG }
    expect(api.lagre).toHaveBeenCalledWith(FAGMILJO, 'f1', [del], { dato: TUE, revisjon: 7 }, [])
    expect(api.steg.map((x) => x.label)).toEqual(['Gjenta status'])
    expect(api.meldinger).toEqual([{ tekst: 'Gjentakelsen er lagret.', tone: 'success', steg: 1 }])

    // Angre: ingen deler og ingen unntak, og kilden gis tilbake som den vanlige registreringen (`frigi`), ikke slettet.
    const angret = await api.steg[0]!.angre()
    expect(api.endre).toHaveBeenLastCalledWith(FAGMILJO, expect.objectContaining({ id: 's1', revisjon: 101 }), [], { dato: TUE, frigi: true }, [], [])
    // Gjør om: delene igjen mot revisjonen angre ga, uten kilde (serien husker den).
    const gjort = (await (angret.motsteg as () => Promise<{ motsteg: () => Promise<unknown>; melding?: string }>)())
    expect(api.endre).toHaveBeenLastCalledWith(FAGMILJO, expect.objectContaining({ revisjon: 102 }), [del], null, [], [])
    expect(gjort.melding).toBeUndefined()
    // Angre igjen: kilden gis tilbake igjen.
    await gjort.motsteg()
    expect(api.endre).toHaveBeenLastCalledWith(FAGMILJO, expect.objectContaining({ revisjon: 103 }), [], { dato: TUE, frigi: true }, [], [])
  })

  it('«Tilpasset …» gir regelen i detalj, med sluttdato', async () => {
    vis(med({ personId: 'f1', date: TUE, statusId: S.homeOffice }))
    await userEvent.selectOptions(gjenta()!, 'Tilpasset …')
    const d = within(screen.getByRole('dialog', { name: /Tilpasset gjentakelse/ }))
    await userEvent.click(d.getByLabelText('Til og med en dato'))
    await userEvent.click(d.getByRole('button', { name: 'Ferdig' }))
    expect(api.lagre.mock.calls[0]![2]).toEqual([expect.objectContaining({ regel: expect.objectContaining({ slutt: { type: 'dato', dato: addDays(TUE, 30) } }) })])
  })

  it('viser alle de opptatte datoene og lagrer bare uten dem, også når nye kommer til', async () => {
    const konflikter = Array.from({ length: 12 }, (_, i) => ({ dato: addDays(TUE, 7 * (i + 1)), grunn: 'Dagen har alt en registrering (Ferie).' }))
    const ny = [{ dato: addDays(TUE, 7 * 20), grunn: 'Dagen har alt en registrering (Kurs).' }]
    api.lagre.mockRejectedValueOnce(new Seriekonflikter('Noen av datoene er opptatt.', konflikter))
    api.lagre.mockRejectedValueOnce(new Seriekonflikter('Noen av datoene er opptatt.', ny))
    vis(med({ personId: 'f1', date: TUE, statusId: S.homeOffice }))
    await userEvent.selectOptions(gjenta()!, 'Hver uke på tirsdag')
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

  it('helg og helligdag er ingen konflikt for en status som bare gjelder arbeidsdager: de hoppes over uten å spørre (#1110, A4-15)', async () => {
    // «Hver dag» treffer også lørdag og søndag, der statusen aldri kan stå; mandagen etter er opptatt av noe annet.
    const LOR = addDays(TUE, 4)
    const helg = [LOR, addDays(LOR, 1), addDays(LOR, 7)].map((dato) => ({ dato, grunn: 'Opplæring gjelder arbeidsdager, og dagen er: helg.' }))
    const opptatt = { dato: addDays(TUE, 6), grunn: 'Dagen har alt en registrering (Ferie).' }
    // Bare fridager i veien: lagres på nytt uten dem, uten dialog, og meldingen sier hvorfor.
    api.lagre.mockRejectedValueOnce(new Seriekonflikter('Noen av datoene er opptatt.', helg))
    vis(med({ personId: 'f1', date: TUE, statusId: S.meeting }))
    await userEvent.selectOptions(gjenta()!, 'Hver dag')
    await waitFor(() => expect(api.lagre).toHaveBeenCalledTimes(2))
    expect(api.lagre.mock.calls[1]![4]).toEqual(helg.map((x) => x.dato).sort())
    await waitFor(() => expect(api.meldinger).toEqual([{ tekst: 'Gjentakelsen er lagret. Statusen gjelder bare arbeidsdager.', tone: 'success', steg: 1 }]))
    expect(screen.queryByRole('dialog', { name: /Noen datoer er opptatt/ })).toBeNull()
    cleanup()

    // En arbeidsdag er også opptatt: dialogen viser bare den, og fridagene velges bort sammen med den.
    api.lagre.mockClear()
    api.meldinger.length = 0
    api.lagre.mockRejectedValueOnce(new Seriekonflikter('Noen av datoene er opptatt.', [...helg, opptatt]))
    vis(med({ personId: 'f1', date: TUE, statusId: S.meeting }))
    await userEvent.selectOptions(gjenta()!, 'Hver dag')
    const k = within(await screen.findByRole('dialog', { name: /Noen datoer er opptatt/ }))
    expect(k.getAllByRole('listitem').map((li) => li.textContent)).toEqual([`${norsk(opptatt.dato)}: ${opptatt.grunn}`])
    await userEvent.click(k.getByRole('button', { name: 'Lagre uten disse datoene' }))
    await waitFor(() => expect(api.lagre).toHaveBeenCalledTimes(2))
    expect(api.lagre.mock.calls[1]![4]).toEqual([...helg, opptatt].map((x) => x.dato).sort())
    await waitFor(() => expect(api.meldinger.at(-1)?.tekst).toBe('Gjentakelsen er lagret. Statusen gjelder bare arbeidsdager. Én dato er hoppet over.'))
  })
})

describe('en forekomst: vanlig redigering med valget av omfang (#752)', () => {
  // Serien begynte forrige tirsdag; i dag (tirsdag) er den første datoen fra i dag.
  const del: Seriedel = { fra: addDays(TUE, -7), anker: addDays(TUE, -7), status: S.homeOffice, regel: UKENTLIG }
  const serie: Statusserie = { id: 's1', medarbeider: 'f1', revisjon: 9, deler: [del], unntak: [] }
  const NESTE = addDays(TUE, 7)
  const forekomst = (dato = NESTE, x: Partial<CalendarEntry> = {}) => med({ personId: 'f1', date: dato, statusId: S.homeOffice, series: 's1', ...x })
  const aapne = async (dato = NESTE, x: Partial<CalendarEntry> = {}) => {
    api.serier = [serie]
    const r = vis(forekomst(dato, x), { dag: dato })
    await screen.findByRole('combobox', { name: 'Gjenta' })
    return r
  }

  it('«Gjenta» viser regelen; Slett spør om omfanget, Avbryt endrer ingenting, og «Denne og alle fremtidige» stopper serien fra datoen', async () => {
    const { onLukk } = await aapne()
    expect((gjenta() as HTMLSelectElement).selectedOptions[0]!.textContent).toBe('Hver uke på tirsdag')
    await userEvent.click(screen.getByRole('button', { name: 'Slett' }))
    let d = await valg(/Slette gjentakelse/)
    expect(omfang(d)).toEqual([`Bare denne dagen (${norsk(NESTE)})`, 'Denne og alle fremtidige', 'Hele gjentakelsen'])
    // «Bare denne dagen» er valgt først.
    expect((d.getByLabelText(/^Bare denne dagen/) as HTMLInputElement).checked).toBe(true)
    expect(d.getByText(`Bare ${norsk(NESTE)} slettes. De andre datoene står.`)).toBeTruthy()
    await userEvent.click(d.getByRole('button', { name: 'Avbryt' }))
    expect([api.endre.mock.calls.length, api.lagret.length]).toEqual([0, 0])
    expect(onLukk).toHaveBeenCalled()

    await userEvent.click(screen.getByRole('button', { name: 'Slett' }))
    d = await valg(/Slette gjentakelse/)
    await userEvent.click(d.getByLabelText('Denne og alle fremtidige'))
    expect(d.getByText(`${norsk(NESTE)} og alle senere datoer slettes. Tidligere datoer står som før.`)).toBeTruthy()
    await userEvent.click(d.getByRole('button', { name: 'Slett' }))
    expect(api.endre).toHaveBeenCalledWith(FAGMILJO, serie, [{ ...del, til: addDays(NESTE, -1) }], undefined, [], [])
    expect(api.meldinger).toEqual([{ tekst: `Gjentakelsen er slettet fra og med ${norsk(NESTE)}.`, tone: 'success', steg: 1 }])
    expect(api.steg.map((x) => x.label)).toEqual(['Gjentakelse slettet'])
  })

  /** En flytting av forekomsten til `til`, slik dra og slipp, «Flytt» og tidslinjen sender den (#945). */
  const flytt = async (til: string, s: Statusserie = serie, ellers?: () => void) => {
    api.serier = [s]
    const start = forekomst()
    function Flytt() {
      const sr = useSerieredigering()
      return (
        <button type="button" onClick={() => sr.spor({ entry: start.entries[0]!, handling: 'flytte', til }, ellers ? { ellers } : {})}>
          Flytt hit
        </button>
      )
    }
    render(
      <RettigheterKilde verdi={MED}>
        <Fake start={start}>
          <SerieredigeringProvider>
            <Flytt />
          </SerieredigeringProvider>
        </Fake>
      </RettigheterKilde>,
    )
    await userEvent.click(screen.getByRole('button', { name: 'Flytt hit' }))
  }

  it('#945: en flyttet forekomst spør om omfanget; «Bare denne dagen» flytter bare datoen, og resten av serien står', async () => {
    const til = addDays(NESTE, 1)
    await flytt(til)
    const d = await valg(/Flytte gjentakelse/)
    expect(omfang(d)).toEqual([`Bare denne dagen (${norsk(NESTE)})`, 'Denne og alle fremtidige', 'Hele gjentakelsen'])
    expect(d.getByText(`Bare ${norsk(NESTE)} flyttes, til ${norsk(til)}. De andre datoene står.`)).toBeTruthy()
    await userEvent.click(d.getByRole('button', { name: 'Flytt' }))
    expect(api.lagret).toHaveLength(1)
    expect(api.endre).not.toHaveBeenCalled()
  })

  it('#945: «Denne og alle fremtidige» og «Hele gjentakelsen» flytter alle datoene like mange dager', async () => {
    const til = addDays(NESTE, 1)
    await flytt(til)
    let d = await valg(/Flytte gjentakelse/)
    await userEvent.click(d.getByLabelText('Denne og alle fremtidige'))
    expect(d.getByText(`${norsk(NESTE)} og alle senere datoer flyttes 1 dag senere. Tidligere datoer står som før.`)).toBeTruthy()
    await userEvent.click(d.getByRole('button', { name: 'Flytt' }))
    const onsdag = { ...UKENTLIG, ukedager: [3] }
    expect(api.endre).toHaveBeenLastCalledWith(FAGMILJO, serie, [{ ...del, til: addDays(NESTE, -1) }, { ...del, fra: til, anker: addDays(del.anker, 1), regel: onsdag }], undefined, [], [])
    expect(api.meldinger.at(-1)?.tekst).toMatch(/^Gjentakelsen er flyttet/)
    expect(api.lagret).toEqual([])
    cleanup()
    await flytt(til)
    d = await valg(/Flytte gjentakelse/)
    await userEvent.click(d.getByLabelText('Hele gjentakelsen'))
    await userEvent.click(d.getByRole('button', { name: 'Flytt' }))
    // Datoene før i dag står; fra i dag flyttes serien.
    expect(api.endre).toHaveBeenLastCalledWith(FAGMILJO, serie, [{ ...del, til: addDays(TUE, -1) }, { ...del, fra: addDays(TUE, 1), anker: addDays(del.anker, 1), regel: onsdag }], undefined, [], [])
  })

  it('#945 (kontrollen): en dag i en periode flyttes som før, uten spørsmål om omfang', async () => {
    const ellers = vi.fn()
    const ferie: Statusserie = { ...serie, deler: [{ fra: TUE, anker: TUE, til: addDays(NESTE, 2), status: S.homeOffice, regel: PERIODEREGEL }] }
    await flytt(addDays(NESTE, 5), ferie, ellers)
    await waitFor(() => expect(ellers).toHaveBeenCalledTimes(1))
    expect(screen.queryByRole('dialog', { name: /Flytte gjentakelse/ })).toBeNull()
    expect([api.lagret, api.endre.mock.calls]).toEqual([[], []])
  })

  it('#945: til en dato før i dag flyttes bare denne, uten spørsmål', async () => {
    const til = addDays(TUE, -3)
    await flytt(til)
    await waitFor(() => expect(api.lagret).toHaveLength(1))
    expect(screen.queryByRole('dialog', { name: /Flytte gjentakelse/ })).toBeNull()
    expect(api.endre).not.toHaveBeenCalled()
  })

  it('Slett med «Bare denne dagen» er en vanlig sletting av cellen; «Hele gjentakelsen» sletter fra den første datoen fra i dag', async () => {
    await aapne()
    await userEvent.click(screen.getByRole('button', { name: 'Slett' }))
    await userEvent.click((await valg(/Slette gjentakelse/)).getByRole('button', { name: 'Slett' }))
    expect(api.lagret).toEqual([`Hjemmekontor fjernet for Kari Prøvesen, ${dagMnd(NESTE)}`])
    expect(api.endre).not.toHaveBeenCalled()
    cleanup()
    await aapne()
    await userEvent.click(screen.getByRole('button', { name: 'Slett' }))
    const d = await valg(/Slette gjentakelse/)
    await userEvent.click(d.getByLabelText('Hele gjentakelsen'))
    expect(d.getByText(`${norsk(TUE)} og alle senere datoer slettes. Datoer før i dag står som før.`)).toBeTruthy()
    await userEvent.click(d.getByRole('button', { name: 'Slett' }))
    expect(api.endre).toHaveBeenCalledWith(FAGMILJO, serie, [{ ...del, til: addDays(TUE, -1) }], undefined, [], [])
  })

  it('en annen status: omfanget først; «Hele gjentakelsen» endrer bare statusen, «Bare denne dagen» er en vanlig endring av cellen', async () => {
    await aapne()
    await userEvent.click(screen.getByRole('button', { name: 'Forskning' }))
    let d = await valg(/Endre gjentakelse/)
    expect(api.lagret).toEqual([])
    await userEvent.click(d.getByLabelText('Hele gjentakelsen'))
    await userEvent.click(d.getByRole('button', { name: 'Lagre' }))
    expect(api.endre).toHaveBeenCalledWith(FAGMILJO, serie, [{ ...del, til: addDays(TUE, -1) }, { fra: TUE, anker: del.anker, regel: UKENTLIG, status: S.research }], undefined, [], [])
    expect(api.meldinger.at(-1)?.tekst).toBe(`Gjentakelsen er endret fra og med ${norsk(TUE)}.`)
    cleanup()
    await aapne()
    await userEvent.click(screen.getByRole('button', { name: 'Forskning' }))
    d = await valg(/Endre gjentakelse/)
    await userEvent.click(d.getByRole('button', { name: 'Lagre' }))
    expect(api.lagret).toEqual([`Hjemmekontor byttet til Forskning for Kari Prøvesen, ${dagMnd(NESTE)}`])
  })

  it('#1028: et bytte som fjerner en annen status samme dag, bekreftes før omfanget velges', async () => {
    api.serier = [serie]
    const s = forekomst(NESTE)
    const start = { ...s, rules: withCombinations(s.rules), entries: [...s.entries, { id: 'forskning', personId: 'f1', date: NESTE, statusId: S.research, ruleVersion: s.rules.version }] }
    vis(start, { dag: NESTE })
    await screen.findByRole('combobox', { name: 'Gjenta' })
    await userEvent.click(screen.getByRole('button', { name: 'Opplæring' }))
    expect(screen.getByText('Opplæring kan ikke stå sammen med en annen status denne dagen.')).toBeTruthy()
    expect(screen.getByText('Forskning', { selector: '.statusboble__folger li' })).toBeTruthy()
    expect(screen.queryByRole('dialog', { name: /Endre gjentakelse/ })).toBeNull()
    await userEvent.click(screen.getByRole('button', { name: 'Avbryt' }))
    expect(screen.queryByRole('dialog', { name: /Endre gjentakelse/ })).toBeNull()
    await userEvent.click(screen.getByRole('button', { name: 'Opplæring' }))
    await userEvent.click(screen.getByRole('button', { name: 'Bytt opplæring' }))
    await valg(/Endre gjentakelse/)
    expect(api.lagret).toEqual([])
  })

  it('en status som ikke kan gjentas (en vakt), og en tidligere dato, gjelder bare denne datoen uten spørsmål', async () => {
    await aapne()
    await userEvent.click(screen.getByRole('button', { name: 'Vakt 1' }))
    expect(screen.queryByRole('dialog', { name: /(Endre|Slette|Flytte) gjentakelse/ })).toBeNull()
    expect(api.lagret).toEqual([`Hjemmekontor byttet til Vakt 1 for Kari Prøvesen, ${dagMnd(NESTE)}`])
    cleanup()
    api.lagret = []
    const forbi = addDays(TUE, -7)
    api.serier = [serie]
    vis(forekomst(forbi), { dag: forbi })
    expect(gjenta()).toBeNull()
    // Vaktplanansvarlige endrer også dager som har vært (#945); boblen ser først etter en periode.
    await userEvent.click(await screen.findByRole('button', { name: 'Forskning' }))
    expect(screen.queryByRole('dialog', { name: /(Endre|Slette|Flytte) gjentakelse/ })).toBeNull()
    expect(api.lagret).toEqual([`Hjemmekontor byttet til Forskning for Kari Prøvesen, ${dagMnd(forbi)}`])
  })

  it('merknaden alene spørres én gang ved Enter, ikke for hvert tastetrykk; den lagres uten å endre en senere dels status, og Avbryt viser det som står', async () => {
    const senere: Seriedel = { fra: addDays(TUE, 21), anker: addDays(TUE, 21), status: S.research, regel: UKENTLIG }
    const todelt: Statusserie = { ...serie, deler: [{ ...del, til: addDays(TUE, 20) }, senere] }
    api.serier = [todelt]
    vis(forekomst(), { dag: NESTE })
    await screen.findByRole('combobox', { name: 'Gjenta' })
    await userEvent.click(screen.getByRole('button', { name: 'Merknad' }))
    await userEvent.type(screen.getByLabelText('Merknad'), 'Prosjekt')
    expect(screen.queryByRole('dialog', { name: /(Endre|Slette|Flytte) gjentakelse/ })).toBeNull()
    await userEvent.keyboard('{Enter}')
    let d = await valg(/Endre gjentakelse/)
    await userEvent.click(d.getByRole('button', { name: 'Avbryt' }))
    expect((screen.getByLabelText('Merknad') as HTMLTextAreaElement).value).toBe('')
    expect([api.endre.mock.calls.length, api.lagret.length]).toEqual([0, 0])

    await userEvent.type(screen.getByLabelText('Merknad'), 'Prosjekt{Enter}')
    d = await valg(/Endre gjentakelse/)
    await userEvent.click(d.getByLabelText('Denne og alle fremtidige'))
    await userEvent.click(d.getByRole('button', { name: 'Lagre' }))
    expect(api.endre).toHaveBeenCalledWith(
      FAGMILJO,
      todelt,
      [
        { ...del, til: addDays(NESTE, -1) },
        { fra: NESTE, anker: del.anker, regel: UKENTLIG, status: S.homeOffice, merknad: 'Prosjekt', til: addDays(TUE, 20) },
        { ...senere, merknad: 'Prosjekt' },
      ],
      undefined,
      [],
      [],
    )
  })

  it('en merknad og så en annen status (feltet forlates uten Enter) blir ett valg med begge; Avbryt endrer ingenting', async () => {
    await aapne()
    await userEvent.click(screen.getByRole('button', { name: 'Merknad' }))
    await userEvent.type(screen.getByLabelText('Merknad'), 'Prosjekt')
    await userEvent.click(screen.getByRole('button', { name: 'Forskning' }))
    let d = await valg(/Endre gjentakelse/)
    expect(screen.getAllByRole('dialog', { name: /(Endre|Slette|Flytte) gjentakelse/ })).toHaveLength(1)
    await userEvent.click(d.getByRole('button', { name: 'Avbryt' }))
    expect([api.endre.mock.calls.length, api.lagret.length]).toEqual([0, 0])
    cleanup()
    await aapne()
    await userEvent.click(screen.getByRole('button', { name: 'Merknad' }))
    await userEvent.type(screen.getByLabelText('Merknad'), 'Prosjekt')
    await userEvent.click(screen.getByRole('button', { name: 'Forskning' }))
    d = await valg(/Endre gjentakelse/)
    await userEvent.click(d.getByLabelText('Denne og alle fremtidige'))
    await userEvent.click(d.getByRole('button', { name: 'Lagre' }))
    expect(api.endre).toHaveBeenCalledTimes(1)
    expect(api.endre).toHaveBeenCalledWith(
      FAGMILJO,
      serie,
      [{ ...del, til: addDays(NESTE, -1) }, { fra: NESTE, anker: del.anker, regel: UKENTLIG, status: S.research, merknad: 'Prosjekt' }],
      undefined,
      [],
      [],
    )
    expect(screen.queryByRole('dialog', { name: /(Endre|Slette|Flytte) gjentakelse/ })).toBeNull()
  })

  it('«Bare denne dagen» for merknad og status samlet er ett steg i angrelisten', async () => {
    await aapne()
    await userEvent.click(screen.getByRole('button', { name: 'Merknad' }))
    await userEvent.type(screen.getByLabelText('Merknad'), 'Prosjekt')
    await userEvent.click(screen.getByRole('button', { name: 'Forskning' }))
    await userEvent.click((await valg(/Endre gjentakelse/)).getByRole('button', { name: 'Lagre' }))
    expect(api.lagret).toEqual([`Hjemmekontor byttet til Forskning for Kari Prøvesen, ${dagMnd(NESTE)}`])
    expect(api.endre).not.toHaveBeenCalled()
  })

  it('en merknad og så Slett: to valg etter hverandre, og slettingen gjelder cellen slik den står etter det første', async () => {
    await aapne()
    await userEvent.click(screen.getByRole('button', { name: 'Merknad' }))
    await userEvent.type(screen.getByLabelText('Merknad'), 'Prosjekt')
    await userEvent.click(screen.getByRole('button', { name: 'Slett' }))
    let forst = await valg(/Endre gjentakelse/)
    expect(screen.queryByRole('dialog', { name: /Slette gjentakelse/ })).toBeNull()
    await userEvent.click(forst.getByLabelText('Denne og alle fremtidige'))
    await userEvent.click(forst.getByRole('button', { name: 'Lagre' }))
    expect(api.endre).toHaveBeenCalledTimes(1)
    // Forekomsten er fortsatt i serien: Slett spør om omfanget, og Avbryt lar merknaden stå.
    const s = await valg(/Slette gjentakelse/)
    await userEvent.click(s.getByRole('button', { name: 'Avbryt' }))
    expect([api.endre.mock.calls.length, api.lagret.length]).toEqual([1, 0])
    cleanup()
    // «Bare denne dagen» løsriver forekomsten: den er en vanlig status, og Slett fjerner den som ellers.
    await aapne()
    await userEvent.click(screen.getByRole('button', { name: 'Merknad' }))
    await userEvent.type(screen.getByLabelText('Merknad'), 'Prosjekt')
    await userEvent.click(screen.getByRole('button', { name: 'Slett' }))
    forst = await valg(/Endre gjentakelse/)
    await userEvent.click(forst.getByRole('button', { name: 'Lagre' }))
    await vi.waitFor(() => expect(api.lagret).toEqual([`Merknad for Kari Prøvesen, ${dagMnd(NESTE)}`, `Hjemmekontor fjernet for Kari Prøvesen, ${dagMnd(NESTE)}`]))
  })

  it('en merknad og så Slett med en konflikt: slettingen venter til konflikten er avgjort, og Avbryt viser merknaden som står', async () => {
    await aapne()
    await userEvent.click(screen.getByRole('button', { name: 'Merknad' }))
    await userEvent.type(screen.getByLabelText('Merknad'), 'Prosjekt')
    await userEvent.click(screen.getByRole('button', { name: 'Slett' }))
    const forst = await valg(/Endre gjentakelse/)
    await userEvent.click(forst.getByLabelText('Denne og alle fremtidige'))
    api.endre.mockRejectedValueOnce(new Seriekonflikter('Opptatt.', [{ dato: addDays(TUE, 14), grunn: 'Dagen har alt en registrering (Ferie).' }]))
    await userEvent.click(forst.getByRole('button', { name: 'Lagre' }))
    const k = within(await screen.findByRole('dialog', { name: 'Noen datoer er opptatt' }))
    // Slettingen venter: ingen ny dialog over konflikten.
    expect(screen.queryByRole('dialog', { name: /Slette gjentakelse/ })).toBeNull()
    await userEvent.click(k.getByRole('button', { name: 'Avbryt' }))
    const s = await valg(/Slette gjentakelse/)
    expect(api.endre).toHaveBeenCalledTimes(1)
    await userEvent.click(s.getByRole('button', { name: 'Avbryt' }))
    cleanup()
    // Lagret uten konfliktdatoen: først da kommer slettingen.
    await aapne()
    await userEvent.click(screen.getByRole('button', { name: 'Merknad' }))
    await userEvent.type(screen.getByLabelText('Merknad'), 'Prosjekt')
    await userEvent.click(screen.getByRole('button', { name: 'Slett' }))
    const andre = await valg(/Endre gjentakelse/)
    await userEvent.click(andre.getByLabelText('Denne og alle fremtidige'))
    api.endre.mockRejectedValueOnce(new Seriekonflikter('Opptatt.', [{ dato: addDays(TUE, 14), grunn: 'Dagen har alt en registrering (Ferie).' }]))
    await userEvent.click(andre.getByRole('button', { name: 'Lagre' }))
    const k2 = within(await screen.findByRole('dialog', { name: 'Noen datoer er opptatt' }))
    await userEvent.click(k2.getByRole('button', { name: 'Lagre uten disse datoene' }))
    await valg(/Slette gjentakelse/)
    expect(api.endre).toHaveBeenCalledTimes(3)
    expect(api.endre.mock.calls[2]![4]).toEqual([addDays(TUE, 14)])
    expect(screen.queryByRole('dialog', { name: 'Noen datoer er opptatt' })).toBeNull()
  })

  it('mens «Lagre uten disse datoene» lagres, kan konfliktdialogen ikke avbrytes, og slettingen venter til lagringen er avgjort', async () => {
    await aapne()
    await userEvent.click(screen.getByRole('button', { name: 'Merknad' }))
    await userEvent.type(screen.getByLabelText('Merknad'), 'Prosjekt')
    await userEvent.click(screen.getByRole('button', { name: 'Slett' }))
    const forst = await valg(/Endre gjentakelse/)
    await userEvent.click(forst.getByLabelText('Denne og alle fremtidige'))
    api.endre.mockRejectedValueOnce(new Seriekonflikter('Opptatt.', [{ dato: addDays(TUE, 14), grunn: 'Dagen har alt en registrering (Ferie).' }]))
    await userEvent.click(forst.getByRole('button', { name: 'Lagre' }))
    const k = within(await screen.findByRole('dialog', { name: 'Noen datoer er opptatt' }))
    let slipp: (s: Statusserie) => void = () => {}
    api.endre.mockImplementationOnce((f: string, x: unknown, deler: Seriedel[]) => new Promise<Statusserie>((r) => (slipp = () => r(svar(f, x, deler)))))
    await userEvent.click(k.getByRole('button', { name: 'Lagre uten disse datoene' }))
    expect((k.getByRole('button', { name: 'Avbryt' }) as HTMLButtonElement).disabled).toBe(true)
    await userEvent.keyboard('{Escape}')
    await userEvent.click(k.getByRole('button', { name: /Lukk/ }))
    expect(screen.getByRole('dialog', { name: 'Noen datoer er opptatt' })).toBeTruthy()
    expect(screen.queryByRole('dialog', { name: /Slette gjentakelse/ })).toBeNull()
    slipp(serie)
    await valg(/Slette gjentakelse/)
    expect(api.endre).toHaveBeenCalledTimes(2)
    expect(api.meldinger.at(-1)?.tone).toBe('success')
    expect(screen.queryByRole('dialog', { name: 'Noen datoer er opptatt' })).toBeNull()
  })

  it('en merknad og så en vakt: ett valg med bare denne datoen, og begge lagres i ett steg', async () => {
    await aapne()
    await userEvent.click(screen.getByRole('button', { name: 'Merknad' }))
    await userEvent.type(screen.getByLabelText('Merknad'), 'Prosjekt')
    await userEvent.click(screen.getByRole('button', { name: 'Vakt 1' }))
    // Valget for merknaden vises alt; vakten kommer med i det, og da er bare denne datoen mulig.
    const d = await valg(/Endre gjentakelse/)
    expect(omfang(d)).toEqual([`Bare denne dagen (${norsk(NESTE)})`])
    expect(api.lagret).toEqual([])
    await userEvent.click(d.getByRole('button', { name: 'Lagre' }))
    expect(api.lagret).toEqual([`Hjemmekontor byttet til Vakt 1 for Kari Prøvesen, ${dagMnd(NESTE)}`])
    expect(api.endre).not.toHaveBeenCalled()
  })

  it('klokkeslettet med «Bare denne dagen» er en vanlig endring av cellen', async () => {
    await aapne()
    await userEvent.click(screen.getByRole('button', { name: 'Merknad' }))
    await userEvent.click(screen.getByRole('switch', { name: 'Hele dagen' }))
    await userEvent.type(screen.getByLabelText('Fra'), '08:00')
    await userEvent.type(screen.getByLabelText('Til'), '12:00')
    await userEvent.tab()
    const d = await valg(/Endre gjentakelse/)
    expect(omfang(d)).toEqual([`Bare denne dagen (${norsk(NESTE)})`, 'Denne og alle fremtidige', 'Hele gjentakelsen'])
    await userEvent.click(d.getByRole('button', { name: 'Lagre' }))
    expect(api.lagret).toEqual([`Kl. 08:00–12:00 for Kari Prøvesen, ${dagMnd(NESTE)}`])
    expect(api.endre).not.toHaveBeenCalled()
  })

  it('en ny regel og «Gjentas ikke» gjelder aldri bare én dato; «Gjentas ikke» lar datoen stå', async () => {
    await aapne()
    await userEvent.selectOptions(gjenta()!, 'Hver dag')
    let d = await valg(/Endre gjentakelse/)
    expect(omfang(d)).toEqual(['Denne og alle fremtidige', 'Hele gjentakelsen'])
    await userEvent.click(d.getByRole('button', { name: 'Lagre' }))
    expect(api.endre).toHaveBeenLastCalledWith(
      FAGMILJO,
      serie,
      [{ ...del, til: addDays(NESTE, -1) }, { fra: NESTE, anker: NESTE, regel: { frekvens: 'dag', intervall: 1, slutt: { type: 'aldri' } }, status: S.homeOffice }],
      undefined,
      [],
      [],
    )
    cleanup()
    await aapne()
    await userEvent.selectOptions(gjenta()!, 'Gjentas ikke')
    d = await valg(/Endre gjentakelse/)
    expect(d.getByText(`Statusen står ${norsk(NESTE)}, og alle senere datoer fjernes. Tidligere datoer står som før.`)).toBeTruthy()
    await userEvent.click(d.getByRole('button', { name: 'Lagre' }))
    expect(api.endre).toHaveBeenLastCalledWith(FAGMILJO, serie, [{ ...del, til: NESTE }], undefined, [], [])
    expect(api.meldinger.at(-1)?.tekst).toBe(`Gjentakelsen slutter etter ${norsk(NESTE)}.`)
  })

  it('en merknad og så «Gjentas ikke» (feltet forlates): ett valg, Avbryt endrer ingenting, og merknaden står på datoen som står', async () => {
    const skriv = async () => {
      await aapne()
      await userEvent.click(screen.getByRole('button', { name: 'Merknad' }))
      await userEvent.type(screen.getByLabelText('Merknad'), 'Siste')
      // Valget i «Gjenta» flytter fokus fra merknadsfeltet, så merknaden lagres først (blur).
      await userEvent.selectOptions(gjenta()!, 'Gjentas ikke')
      return valg(/Endre gjentakelse/)
    }
    let d = await skriv()
    expect(screen.getAllByRole('dialog', { name: /(Endre|Slette|Flytte) gjentakelse/ })).toHaveLength(1)
    expect(d.getByText(`Statusen står ${norsk(NESTE)} med endringen, og alle senere datoer fjernes. Tidligere datoer står som før.`)).toBeTruthy()
    await userEvent.click(d.getByRole('button', { name: 'Avbryt' }))
    expect([api.endre.mock.calls.length, api.lagret.length]).toEqual([0, 0])
    expect((screen.getByLabelText('Merknad') as HTMLTextAreaElement).value).toBe('')
    cleanup()
    d = await skriv()
    await userEvent.click(d.getByRole('button', { name: 'Lagre' }))
    expect(api.endre).toHaveBeenLastCalledWith(FAGMILJO, serie, [{ ...del, til: addDays(NESTE, -1) }, { ...del, fra: NESTE, merknad: 'Siste', til: NESTE }], undefined, [], [])
    cleanup()
    // «Hele gjentakelsen»: den første datoen fra i dag står, med merknaden, og teksten sier hvilken.
    d = await skriv()
    await userEvent.click(d.getByLabelText('Hele gjentakelsen'))
    expect(d.getByText(`Statusen står ${norsk(TUE)} med endringen, og alle senere datoer fjernes. Datoer før i dag står som før.`)).toBeTruthy()
    await userEvent.click(d.getByRole('button', { name: 'Lagre' }))
    expect(api.endre).toHaveBeenLastCalledWith(FAGMILJO, serie, [{ ...del, til: addDays(TUE, -1) }, { ...del, fra: TUE, merknad: 'Siste', til: TUE }], undefined, [], [])
    expect(api.endre).toHaveBeenCalledTimes(2)
  })

  it('på den første datoen fra i dag er «Denne og alle fremtidige» det samme som «Hele gjentakelsen» og står ikke', async () => {
    await aapne(TUE)
    await userEvent.click(screen.getByRole('button', { name: 'Slett' }))
    expect(omfang(await valg(/Slette gjentakelse/))).toEqual([`Bare denne dagen (${norsk(TUE)})`, 'Hele gjentakelsen'])
  })

  it('angre gir serien den forrige listen, og opptatte datoer hoppes over med beskjed', async () => {
    await aapne(TUE)
    await userEvent.click(screen.getByRole('button', { name: 'Slett' }))
    const d = await valg(/Slette gjentakelse/)
    await userEvent.click(d.getByLabelText('Hele gjentakelsen'))
    await userEvent.click(d.getByRole('button', { name: 'Slett' }))
    expect(api.endre).toHaveBeenLastCalledWith(FAGMILJO, serie, [{ ...del, til: addDays(TUE, -1) }], undefined, [], [])
    api.endre.mockRejectedValueOnce(new Seriekonflikter('Opptatt.', [{ dato: addDays(TUE, 14), grunn: 'Dagen har alt en registrering (Ferie).' }]))
    const r = await api.steg[0]!.angre()
    expect(api.endre).toHaveBeenLastCalledWith(FAGMILJO, expect.objectContaining({ revisjon: 101 }), [del], null, [addDays(TUE, 14)], [])
    expect(r.melding).toBe('Én dato var opptatt og er hoppet over.')
  })

  it('angre og gjør om setter unntakene tilbake slik de var før og etter kommandoen, med arten', async () => {
    api.endre.mockImplementationOnce((f: string, s: unknown, deler: Seriedel[]) =>
      Promise.resolve({ ...svar(f, s, deler), unntak: [{ dato: addDays(TUE, 21), art: 'hoppet_over' as const }] }),
    )
    const medUnntak: Statusserie = { ...serie, unntak: [{ dato: addDays(TUE, 7), art: 'utelatt' }] }
    api.serier = [medUnntak]
    vis(forekomst(addDays(TUE, 14)), { dag: addDays(TUE, 14) })
    await userEvent.click(await screen.findByRole('button', { name: 'Slett' }))
    const d = await valg(/Slette gjentakelse/)
    await userEvent.click(d.getByLabelText('Denne og alle fremtidige'))
    await userEvent.click(d.getByRole('button', { name: 'Slett' }))
    const angret = await api.steg[0]!.angre()
    expect(api.endre).toHaveBeenLastCalledWith(FAGMILJO, expect.objectContaining({ revisjon: 101 }), [del], null, [], [{ dato: addDays(TUE, 7), art: 'utelatt' }])
    await (angret.motsteg as () => Promise<unknown>)()
    expect(api.endre).toHaveBeenLastCalledWith(FAGMILJO, expect.objectContaining({ revisjon: 102 }), [{ ...del, til: addDays(TUE, 13) }], null, [], [{ dato: addDays(TUE, 21), art: 'hoppet_over' }])
  })
})

describe('listen over gjentakelsene', () => {
  it('viser seriene med regelen og unntakene, og «Åpne» viser den neste datoen i kalenderen, uten egen redigering', async () => {
    const del: Seriedel = { fra: addDays(TUE, 1), anker: addDays(TUE, 1), status: S.homeOffice, regel: { ...UKENTLIG, ukedager: [3] }, merknad: 'Fast' }
    const s: Statusserie = { id: 's1', medarbeider: 'f1', revisjon: 4, deler: [del], unntak: [{ dato: addDays(TUE, 8), art: 'utelatt', grunn: 'Dagen har alt en registrering (Ferie).' }] }
    const ferdig: Statusserie = { id: 's2', medarbeider: 'f1', revisjon: 5, siste: addDays(TUE, -1), deler: [{ ...del, fra: addDays(TUE, -30), anker: addDays(TUE, -30), til: addDays(TUE, -1) }], unntak: [] }
    api.serier = [s, ferdig]
    const onApne = vi.fn()
    render(
      <RettigheterKilde verdi={MED}>
        <Fake start={makeState()}>
          <Gjentakelsesknapp onApne={onApne} />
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
    // Den ferdige serien står ikke, og listen har ingen egne knapper for å endre eller stoppe.
    expect(d.getAllByRole('button', { name: /^Åpne/ })).toHaveLength(1)
    for (const navn of ['Endre', 'Stopp']) expect(d.queryByRole('button', { name: navn })).toBeNull()
    await userEvent.click(d.getByRole('button', { name: /^Åpne/ }))
    expect(onApne).toHaveBeenCalledWith('f1', addDays(TUE, 1))
    expect(screen.queryByRole('dialog', { name: 'Gjentakelser' })).toBeNull()
    expect(api.endre).not.toHaveBeenCalled()
  })

  it('«Åpne» går til den første datoen som faktisk har en forekomst, og står ikke når serien ikke har flere', async () => {
    const del: Seriedel = { fra: addDays(TUE, 1), anker: addDays(TUE, 1), status: S.homeOffice, regel: { ...UKENTLIG, ukedager: [3] } }
    const unntatt: Statusserie = { id: 's1', medarbeider: 'f1', revisjon: 4, deler: [del], unntak: [{ dato: addDays(TUE, 1), art: 'slettet' }, { dato: addDays(TUE, 8), art: 'endret' }] }
    const tom: Statusserie = { id: 's2', medarbeider: 'f2', revisjon: 2, deler: [{ ...del, til: addDays(TUE, 1) }], unntak: [{ dato: addDays(TUE, 1), art: 'slettet' }] }
    api.serier = [unntatt, tom]
    const onApne = vi.fn()
    render(
      <RettigheterKilde verdi={MED}>
        <Fake start={makeState()}>
          <Gjentakelsesknapp onApne={onApne} />
        </Fake>
      </RettigheterKilde>,
    )
    await userEvent.click(screen.getByRole('button', { name: 'Gjentakelser' }))
    const d = within(screen.getByRole('dialog', { name: 'Gjentakelser' }))
    const rader = await d.findAllByRole('listitem')
    expect(rader.map((r) => r.textContent).join(' ')).toContain('Ingen flere datoer.')
    expect(d.getAllByRole('button', { name: /^Åpne/ })).toHaveLength(1)
    await userEvent.click(d.getByRole('button', { name: /^Åpne/ }))
    expect(onApne).toHaveBeenCalledWith('f1', addDays(TUE, 15))
  })

  it('står ikke uten funksjonen', () => {
    render(
      <RettigheterKilde verdi={INGEN_RETTIGHETER}>
        <Fake start={makeState()}>
          <Gjentakelsesknapp onApne={() => {}} />
        </Fake>
      </RettigheterKilde>,
    )
    expect(screen.queryByRole('button', { name: 'Gjentakelser' })).toBeNull()
  })
})

describe('fraværsperioden i statusboblen (#843, personal-aktiviteter.md §14.2)', () => {
  const periodeserie = (fra: string, til: string | undefined, status: string = S.vacation): Statusserie => ({
    id: 's1',
    medarbeider: 'f1',
    revisjon: 9,
    deler: [{ fra, anker: fra, ...(til ? { til } : {}), status, regel: PERIODEREGEL }],
    unntak: [],
  })
  const modus = () => screen.getByRole('slider', { name: 'Varighet' })
  // «Hva vil du redigere?» på en dag i en periode (#945): «Hele perioden».
  const hele = async () => userEvent.click(await screen.findByRole('button', { name: 'Hele perioden' }))
  const datofelt = (navn: string) => within(screen.getByRole('group', { name: 'Periode' })).queryByLabelText(navn) as HTMLInputElement | null

  it('A-PER-01: en ny periode med Fra og Til for alle statuser, og Borte på ubestemt tid, går til den felles inngangen', async () => {
    const { onLukk } = vis(med())
    expect(modus().getAttribute('aria-valuetext')).toBe('Denne dagen')
    // Bryteren står én gang, over statusvalgene, ikke ved en gruppe (#864).
    expect(modus().closest('.statusboble__varighet')).toBeTruthy()
    fireEvent.change(modus(), { target: { value: '1' } })
    expect(datofelt('Fra')!.value).toBe(TUE)
    expect(screen.getByRole('button', { name: 'Lagre periode' })).toHaveProperty('disabled', true)
    // Hjemmekontor kan også være en periode nå; uten til-dato sier skjemaet hva som mangler.
    await userEvent.click(screen.getByRole('button', { name: /Hjemmekontor/ }))
    expect(screen.getByRole('alert').textContent).toBe(PERIODEMELDING.tilMangler)
    await userEvent.click(screen.getByRole('button', { name: /^Ferie/ }))
    fireEvent.change(datofelt('Til og med')!, { target: { value: addDays(TUE, 3) } })
    // Tirsdag–fredag: alle er arbeidsdager, så bare dagene står (#1110, A4-17).
    expect(document.querySelector('.periodemeny__sammendrag')!.textContent).toMatch(/Ferie .*, 4 dager$/)
    // En utfylt periode som ikke er lagret, får fanen til å spørre før den lukkes (#941).
    expect(sporVedUtlasting()).toBe(true)
    await userEvent.click(screen.getByRole('button', { name: 'Lagre periode' }))
    expect(api.perioder).toEqual([{ art: 'sett', medarbeider: 'f1', status: S.vacation, fra: TUE, til: addDays(TUE, 3) }])
    // Ingenting lagres utenom inngangen; boblen lukkes når endringen er lagret.
    expect([api.lagre.mock.calls.length, api.endre.mock.calls.length]).toEqual([0, 0])
    await waitFor(() => expect(onLukk).toHaveBeenCalled())
    cleanup()
    expect(sporVedUtlasting()).toBe(false)

    vis(med({ personId: 'f1', date: TUE, statusId: S.away }))
    fireEvent.change(modus(), { target: { value: '1' } })
    // Statusen dagen har, er valgt fra start.
    await userEvent.click(screen.getByLabelText('Ubestemt tid'))
    expect(datofelt('Til og med')).toBeNull()
    await userEvent.click(screen.getByRole('button', { name: 'Lagre periode' }))
    expect(api.perioder.at(-1)).toEqual({ art: 'sett', medarbeider: 'f1', status: S.away, fra: TUE })
  })

  it('A-PER-01: en dag i perioden viser perioden; «Til stede» spør, og avslutningen går til inngangen fra dagen', async () => {
    const neste = addDays(TUE, 2)
    api.serier = [periodeserie(addDays(TUE, -1), addDays(TUE, 5))]
    vis(med({ personId: 'f1', date: neste, statusId: S.vacation, series: 's1' }), { dag: neste, medarbeider: true })
    // «Hva vil du redigere?» først (#945): perioden, og «Hele perioden» har fokus.
    const sporsmal = within(await screen.findByRole('group', { name: 'Hva vil du redigere?' }))
    expect(sporsmal.getByText(/^Ferie /)).toBeTruthy()
    expect(sporsmal.getAllByRole('button').map((b) => b.textContent)).toEqual(['Hele perioden', 'Bare denne dagen'])
    expect(document.activeElement).toBe(sporsmal.getByRole('button', { name: 'Hele perioden' }))
    expect(screen.queryByRole('slider', { name: 'Varighet' })).toBeNull()
    await hele()
    await screen.findByRole('button', { name: 'Avslutt det planlagte fraværet f.o.m. denne dagen' })
    expect(modus().getAttribute('aria-valuetext')).toBe('Periode')
    await waitFor(() => expect(document.activeElement).toBe(modus()))
    // Mandag–søndag: arbeidsdagene i parentes, som Ferie-fanen teller dem (#1110, A4-17).
    expect(document.querySelector('[data-periodesammendrag]')!.textContent).toMatch(/^Ferie .*7 dager \(5 arbeidsdager\)/)
    // Perioden begynte i går: Fra står fast.
    expect([datofelt('Fra')!.value, datofelt('Fra')!.disabled, datofelt('Til og med')!.value]).toEqual([addDays(TUE, -1), true, addDays(TUE, 5)])
    // «Til stede» på dagen står blant statusvalgene i «Denne dagen», og spør fortsatt.
    fireEvent.change(modus(), { target: { value: '0' } })
    await userEvent.click(screen.getByRole('button', { name: 'Til stede' }))
    const d = await valg(/Planlagt fravær/)
    expect(d.getByText(/Dagen inngår i en periode med planlagt fravær .*Hva vil du gjøre\?/)).toBeTruthy()
    expect(d.getAllByRole('button').map((b) => b.querySelector('strong')?.textContent ?? b.textContent)).toEqual(
      expect.arrayContaining(['Til stede bare denne dagen', 'Til stede og avslutt det planlagte fraværet f.o.m. denne dagen', 'Avbryt']),
    )
    await userEvent.click(d.getByRole('button', { name: 'Avbryt' }))
    expect([api.endre.mock.calls.length, api.lagret.length, api.perioder.length]).toEqual([0, 0, 0])

    fireEvent.change(modus(), { target: { value: '1' } })
    await userEvent.click(screen.getByRole('button', { name: 'Avslutt det planlagte fraværet f.o.m. denne dagen' }))
    expect(api.perioder).toEqual([
      { art: 'fjern', periode: { medarbeider: 'f1', status: S.vacation, fra: addDays(TUE, -1), til: addDays(TUE, 5), serie: 's1' }, fra: neste },
    ])
    // Til og med flyttet: «kanter» med de nye datoene. Endringen får fanen til å spørre før den lukkes (#941).
    expect(sporVedUtlasting()).toBe(false)
    fireEvent.change(datofelt('Til og med')!, { target: { value: addDays(TUE, 8) } })
    expect(sporVedUtlasting()).toBe(true)
    await userEvent.click(screen.getByRole('button', { name: 'Lagre periode' }))
    expect(api.perioder.at(-1)).toMatchObject({ art: 'kanter', fra: addDays(TUE, -1), til: addDays(TUE, 8) })
    cleanup()

    // En annen status gjelder fra i dag (#900): foten viser dagene fra i dag, ikke fra periodens start.
    api.serier = [periodeserie(addDays(TUE, -1), addDays(TUE, 5))]
    vis(med({ personId: 'f1', date: neste, statusId: S.vacation, series: 's1' }), { dag: neste, medarbeider: true })
    await hele()
    await screen.findByRole('button', { name: 'Fjern resten av perioden' })
    await userEvent.click(within(screen.getByRole('group', { name: 'Status for hele perioden' })).getByRole('button', { name: /^Borte/ }))
    const fot = document.querySelector('[data-periodeendring]')!.textContent!
    expect(fot).toMatch(/6 dager \(4 arbeidsdager\) i stedet for Ferie$/)
    expect(fot.startsWith(`Borte ${datospenn(TUE, addDays(TUE, 5), TEST_TODAY)}`)).toBe(true)
  })

  it('#945: «Bare denne dagen» åpner «Denne dagen»; vaktplanansvarlige endrer en periode som har begynt, også bakover', async () => {
    const forste = addDays(TUE, -3)
    const til = addDays(TUE, 2)
    const ref = { medarbeider: 'f1', status: S.vacation, fra: forste, til, serie: 's1' }
    api.serier = [periodeserie(forste, til)]
    vis(med({ personId: 'f1', date: TUE, statusId: S.vacation, series: 's1' }), { dag: TUE })
    await userEvent.click(await screen.findByRole('button', { name: 'Bare denne dagen' }))
    expect(modus().getAttribute('aria-valuetext')).toBe('Denne dagen')
    expect(screen.queryByRole('group', { name: 'Hva vil du redigere?' })).toBeNull()
    // Valget kan endres i bryteren.
    fireEvent.change(modus(), { target: { value: '1' } })
    await screen.findByRole('button', { name: 'Fjern perioden' })
    // Fra kan flyttes, også tidligere; «Fjern perioden» gjelder hele perioden.
    expect(datofelt('Fra')!.disabled).toBe(false)
    fireEvent.change(datofelt('Fra')!, { target: { value: addDays(forste, -2) } })
    await userEvent.click(screen.getByRole('button', { name: 'Lagre periode' }))
    expect(api.perioder.at(-1)).toEqual({ art: 'kanter', periode: ref, fra: addDays(forste, -2), til })
    await userEvent.click(screen.getByRole('button', { name: 'Fjern perioden' }))
    expect(api.perioder.at(-1)).toEqual({ art: 'fjern', periode: ref, fra: forste })
    cleanup()

    // En dag som har vært, i en periode som er over: boblen spør også der.
    const forbi = addDays(TUE, -10)
    api.serier = [periodeserie(forbi, addDays(forbi, 2))]
    vis(med({ personId: 'f1', date: forbi, statusId: S.vacation, series: 's1' }), { dag: forbi })
    await hele()
    await screen.findByRole('button', { name: 'Fjern perioden' })
  })

  it('A-PER-11 (#900): en annen status for hele perioden og «Fjern perioden» er én operasjon hver', async () => {
    const forste = addDays(TUE, 1)
    api.serier = [periodeserie(forste, addDays(TUE, 4))]
    vis(med({ personId: 'f1', date: addDays(TUE, 2), statusId: S.vacation, series: 's1' }), { dag: addDays(TUE, 2) })
    await hele()
    const fjern = await screen.findByRole('button', { name: 'Fjern perioden' })
    const ref = { medarbeider: 'f1', status: S.vacation, fra: forste, til: addDays(TUE, 4), serie: 's1' }
    // Statusvalgene for hele perioden står under datoene; den gjeldende er valgt.
    const alle = within(screen.getByRole('group', { name: 'Status for hele perioden' }))
    expect(alle.getByRole('button', { name: /^Ferie/ }).getAttribute('aria-pressed')).toBe('true')
    await userEvent.click(alle.getByRole('button', { name: /^Borte/ }))
    expect(document.querySelector('[data-periodeendring]')!.textContent).toMatch(/^Borte .*4 dager \(3 arbeidsdager\) i stedet for Ferie$/)
    // Et nytt klikk på periodens egen status går tilbake.
    await userEvent.click(alle.getByRole('button', { name: /^Ferie/ }))
    expect(document.querySelector('[data-periodeendring]')).toBeNull()
    await userEvent.click(alle.getByRole('button', { name: /^Borte/ }))
    await userEvent.click(screen.getByRole('button', { name: 'Lagre periode' }))
    expect(api.perioder).toEqual([{ art: 'kanter', periode: ref, fra: forste, til: addDays(TUE, 4), status: S.away }])
    await userEvent.click(fjern)
    expect(api.perioder.at(-1)).toEqual({ art: 'fjern', periode: ref, fra: forste })
  })

  it('#923: i «Periode» gjelder verktøylinjen hele perioden (Flytt, Slett, Merknad), og lås står bare i «Denne dagen»', async () => {
    const forste = addDays(TUE, 1)
    const til = addDays(TUE, 4)
    const dag = addDays(TUE, 2)
    api.serier = [periodeserie(forste, til)]
    const { onLukk } = vis(med({ personId: 'f1', date: dag, statusId: S.vacation, series: 's1' }), { dag })
    await hele()
    await screen.findByRole('button', { name: 'Fjern perioden' })
    const ref = { medarbeider: 'f1', status: S.vacation, fra: forste, til, serie: 's1' }
    const verktoy = () => within(screen.getByRole('toolbar', { name: 'Verktøy' }))
    expect(verktoy().queryByRole('button', { name: /^Lås/ })).toBeNull()

    // Flytt: målet velges i kalenderen, periodens første dag havner der (#926), uansett hvilken dag som er åpnet,
    // og resten av perioden følger.
    await userEvent.click(verktoy().getByRole('button', { name: 'Flytt' }))
    expect(onLukk).toHaveBeenCalled()
    const k = api.flyttet[0] as Periodeflyttkilde
    expect(k).toMatchObject({ kind: 'periode', personId: 'f1', grep: forste, apnet: dag })
    expect(k.navn).toMatch(/^Ferie /)
    expect(k.vurder(forste)).toBeNull()
    expect(k.vurder(addDays(forste, 7))).toEqual({ fra: addDays(forste, 7), til: addDays(til, 7) })
    // Vaktplanansvarlige flytter perioden også før i dag (#945).
    expect(k.vurder(addDays(TUE, -2))).toEqual({ fra: addDays(TUE, -2), til: addDays(TUE, 1) })
    k.flytt(addDays(forste, 7))
    expect(api.perioder.at(-1)).toEqual({ art: 'flytt', periode: ref, nyFra: addDays(forste, 7) })

    // Slett fjerner hele perioden, som «Fjern perioden».
    await userEvent.click(verktoy().getByRole('button', { name: 'Slett' }))
    expect(api.perioder.at(-1)).toEqual({ art: 'fjern', periode: ref, fra: forste })

    // Merknad er merknaden for hele perioden, og lagres med datoene.
    await userEvent.click(verktoy().getByRole('button', { name: 'Merknad' }))
    await userEvent.type(screen.getByLabelText('Merknad for hele perioden'), 'Kurs')
    expect(document.querySelector('[data-periodeendring]')!.textContent).toMatch(/merknad «Kurs»$/)
    await userEvent.click(screen.getByRole('button', { name: 'Lagre periode' }))
    expect(api.perioder.at(-1)).toEqual({ art: 'kanter', periode: ref, fra: forste, til, merknad: 'Kurs' })

    // «Denne dagen»: verktøylinjen gjelder dagen som før.
    fireEvent.change(modus(), { target: { value: '0' } })
    await userEvent.click(verktoy().getByRole('button', { name: 'Flytt' }))
    expect(api.flyttet.at(-1)).toBe('t0')
  })

  it('#923 (Codex): et tømt merknadsfelt fjerner ulike merknader i perioden', async () => {
    const forste = addDays(TUE, 1)
    const til = addDays(TUE, 4)
    api.serier = [periodeserie(forste, til)]
    const merknader = [
      { verdi: 'Kurs', spenn: [{ fra: forste, til: forste }] },
      { verdi: 'Reise', spenn: [{ fra: til, til }] },
    ]
    const forlop: Forlopsoppslag = () => ({ status: S.vacation, fra: forste, til, serie: 's1', opplysninger: { merknader, tider: [] } })
    vis(med({ personId: 'f1', date: forste, statusId: S.vacation, series: 's1' }), { dag: forste, forlop })
    await hele()
    await screen.findByRole('button', { name: 'Fjern perioden' })
    await userEvent.click(within(screen.getByRole('toolbar', { name: 'Verktøy' })).getByRole('button', { name: 'Merknad' }))
    const felt = screen.getByLabelText('Merknad for hele perioden')
    // Urørt felt: ingenting å lagre.
    expect(document.querySelector('[data-periodeendring]')).toBeNull()
    await userEvent.type(felt, 'x')
    await userEvent.clear(felt)
    expect(document.querySelector('[data-periodeendring]')!.textContent).toMatch(/uten merknad$/)
    await userEvent.click(screen.getByRole('button', { name: 'Lagre periode' }))
    expect(api.perioder.at(-1)).toMatchObject({ art: 'kanter', fra: forste, til, merknad: null })
  })

  it('#923: en periode som har begynt, flyttes ikke; meldingen sier hva som går i stedet', async () => {
    api.serier = [periodeserie(addDays(TUE, -1), addDays(TUE, 3))]
    vis(med({ personId: 'f1', date: addDays(TUE, 1), statusId: S.vacation, series: 's1' }), { dag: addDays(TUE, 1), medarbeider: true })
    await hele()
    await screen.findByRole('button', { name: 'Fjern resten av perioden' })
    await userEvent.click(within(screen.getByRole('toolbar', { name: 'Verktøy' })).getByRole('button', { name: 'Flytt' }))
    expect(api.flyttet).toEqual([])
    expect(api.meldinger.at(-1)).toEqual({ tekst: expect.stringMatching(/^Perioden har begynt.+Endre slutten/), tone: 'error' })
  })

  it('A-PER-07 (kontrollen av #880): «Ubestemt tid» og ny Fra i Borte sender kanter uten til', async () => {
    api.serier = [periodeserie(addDays(TUE, 1), addDays(TUE, 3), S.away)]
    vis(med({ personId: 'f1', date: addDays(TUE, 1), statusId: S.away, series: 's1' }), { dag: addDays(TUE, 1) })
    await hele()
    // På periodens første dag er «Avslutt f.o.m. denne dagen» det samme som å fjerne perioden, og står ikke (#900).
    await screen.findByRole('button', { name: 'Fjern perioden' })
    expect(screen.queryByRole('button', { name: 'Avslutt det planlagte fraværet f.o.m. denne dagen' })).toBeNull()
    await userEvent.click(screen.getByLabelText('Ubestemt tid'))
    fireEvent.change(datofelt('Fra')!, { target: { value: addDays(TUE, 2) } })
    await userEvent.click(screen.getByRole('button', { name: 'Lagre periode' }))
    expect(api.perioder.at(-1)).toEqual({ art: 'kanter', periode: expect.objectContaining({ serie: 's1' }), fra: addDays(TUE, 2) })
  })

  it('A-PER-01 (#849): Opplæring kan være en periode, og ordene sier perioden, ikke fraværet', async () => {
    vis(med())
    fireEvent.change(modus(), { target: { value: '1' } })
    await userEvent.click(screen.getByRole('button', { name: /Opplæring/ }))
    fireEvent.change(datofelt('Til og med')!, { target: { value: addDays(TUE, 6) } })
    await userEvent.click(screen.getByRole('button', { name: 'Lagre periode' }))
    // Helgen er planens sak (Opplæring gjelder arbeidsdager); boblen sender bare datoene.
    expect(api.perioder).toEqual([{ art: 'sett', medarbeider: 'f1', status: S.training, fra: TUE, til: addDays(TUE, 6) }])
    cleanup()

    const neste = addDays(TUE, 1)
    api.serier = [periodeserie(TUE, addDays(TUE, 4), S.research)]
    vis(med({ personId: 'f1', date: neste, statusId: S.research, series: 's1' }), { dag: neste })
    await hele()
    await screen.findByRole('button', { name: 'Avslutt perioden f.o.m. denne dagen' })
    fireEvent.change(modus(), { target: { value: '0' } })
    await userEvent.click(screen.getByRole('button', { name: /Hjemmekontor/ }))
    const d = await valg(/Planlagt periode/)
    expect(d.getByText(/Dagen inngår i en planlagt periode \(Forskning .*Hva vil du gjøre\?/)).toBeTruthy()
    expect(d.getAllByRole('button').map((b) => b.querySelector('strong')?.textContent ?? b.textContent)).toEqual(expect.arrayContaining(['Sett statusen og avslutt perioden f.o.m. denne dagen']))
  })

  it('A-PER-01: en annen status bare denne dagen er et unntak, og «Fjern unntak» gir dagen perioden igjen', async () => {
    const neste = addDays(TUE, 2)
    api.serier = [periodeserie(TUE, addDays(TUE, 5))]
    vis(med({ personId: 'f1', date: neste, statusId: S.vacation, series: 's1' }), { dag: neste })
    await hele()
    await screen.findByRole('button', { name: 'Lagre periode' })
    fireEvent.change(modus(), { target: { value: '0' } })
    await userEvent.click(screen.getByRole('button', { name: /Hjemmekontor/ }))
    const d = await valg(/Planlagt fravær/)
    await userEvent.click(d.getByRole('button', { name: /Sett statusen bare denne dagen/ }))
    expect(api.lagret).toHaveLength(1)
    // Dagen er nå et unntak: perioden står diskret med «Fjern unntak».
    await userEvent.click(await screen.findByRole('button', { name: 'Fjern unntak' }))
    expect(api.lagret).toHaveLength(2)
    expect(screen.queryByRole('button', { name: 'Fjern unntak' })).toBeNull()
  })

  it('A-PER-01 (#849): en fridag tatt ut av en Ferie er et unntak, men en fridag Opplæring ikke kan stå på, er ingen dag i perioden', async () => {
    // Fridagene går over i periodene (OUS Klinisk farmakologi); lørdag er tom.
    const lordag = addDays(TUE, 4)
    const bro = (): PlannerState => {
      const s = med()
      return { ...s, rules: { ...s.rules, periodsBridgeDaysOff: true } }
    }
    api.serier = [periodeserie(TUE, addDays(TUE, 5))]
    vis(bro(), { dag: lordag })
    expect(await screen.findByRole('button', { name: 'Fjern unntak' })).toBeTruthy()
    cleanup()
    api.serier = [periodeserie(TUE, addDays(TUE, 5), S.training)]
    vis(bro(), { dag: lordag })
    await screen.findByRole('slider', { name: 'Varighet' })
    await new Promise((r) => setTimeout(r, 50))
    expect(screen.queryByText(/Unntak fra perioden/)).toBeNull()
  })

  it('A-PER-04 (#849): en ny periode kan gjentas hver N. uke, til og med en dato, innenfor én uke', async () => {
    vis(med())
    fireEvent.change(modus(), { target: { value: '1' } })
    await userEvent.click(screen.getByRole('button', { name: /^Ferie/ }))
    const gjentakelse = () => within(screen.getByRole('group', { name: 'Gjentakelse' }))
    await userEvent.click(gjentakelse().getByLabelText('Gjenta perioden'))
    // Tirsdag til tirsdag uka etter er ikke innenfor én uke.
    fireEvent.change(datofelt('Til og med')!, { target: { value: addDays(TUE, 7) } })
    expect(screen.getByRole('alert').textContent).toBe(PERIODEMELDING.blokk)
    fireEvent.change(datofelt('Til og med')!, { target: { value: addDays(TUE, 3) } })
    await userEvent.selectOptions(gjentakelse().getByLabelText('Gjentas'), 'Hver 2. uke')
    expect(screen.getByRole('alert').textContent).toBe(PERIODEMELDING.gjentasTil)
    expect(screen.getByRole('button', { name: 'Lagre periode' })).toHaveProperty('disabled', true)
    fireEvent.change(gjentakelse().getByLabelText('Gjentas til og med'), { target: { value: addDays(TUE, 31) } })
    await userEvent.click(screen.getByRole('button', { name: 'Lagre periode' }))
    expect(api.perioder).toEqual([{ art: 'sett', medarbeider: 'f1', status: S.vacation, fra: TUE, til: addDays(TUE, 3), gjentas: { uker: 2, til: addDays(TUE, 31) } }])
  })

  it('A-PER-04 (#849): en dag i en periode som gjentas viser blokken; «Fjern bare denne perioden» og en endring fremover', async () => {
    const regel: Gjentakelse = { frekvens: 'uke', intervall: 2, ukedager: [2, 3, 4, 5], slutt: { type: 'aldri' } }
    const serie = (): Statusserie => ({ id: 's1', medarbeider: 'f1', revisjon: 9, deler: [{ fra: TUE, anker: TUE, til: addDays(TUE, 45), status: S.vacation, regel }], unntak: [] })
    const blokk = addDays(TUE, 14)
    const ref = { medarbeider: 'f1', status: S.vacation, fra: blokk, til: addDays(blokk, 3), serie: 's1', blokk }
    api.serier = [serie()]
    vis(med({ personId: 'f1', date: addDays(blokk, 1), statusId: S.vacation, series: 's1' }), { dag: addDays(blokk, 1) })
    await hele()
    const fjern = await screen.findByRole('button', { name: 'Fjern bare denne perioden' })
    expect([datofelt('Fra')!.value, datofelt('Til og med')!.value]).toEqual([blokk, addDays(blokk, 3)])
    expect(screen.getByText(/^Gjentas hver 2\. uke t\.o\.m\. /)).toBeTruthy()
    await userEvent.click(fjern)
    expect(api.perioder).toEqual([{ art: 'fjern', periode: ref, fra: blokk, til: addDays(blokk, 3) }])
    cleanup()

    // Hver 3. uke fra blokken: «kanter» med den nye takten.
    api.serier = [serie()]
    vis(med({ personId: 'f1', date: blokk, statusId: S.vacation, series: 's1' }), { dag: blokk })
    await hele()
    await screen.findByRole('button', { name: 'Avslutt gjentakelsen f.o.m. denne perioden' })
    await userEvent.selectOptions(within(screen.getByRole('group', { name: 'Gjentakelse' })).getByLabelText('Gjentas'), 'Hver 3. uke')
    await userEvent.click(screen.getByRole('button', { name: 'Lagre periode' }))
    expect(api.perioder.at(-1)).toEqual({ art: 'kanter', periode: ref, fra: blokk, til: addDays(blokk, 3), gjentas: { uker: 3, til: addDays(TUE, 45) } })
    cleanup()

    // Blokken flyttet en uke frem (kontrollen av #852): de nye datoene går videre; planen kutter og starter takten der.
    api.serier = [serie()]
    vis(med({ personId: 'f1', date: blokk, statusId: S.vacation, series: 's1' }), { dag: blokk })
    await hele()
    await screen.findByRole('button', { name: 'Avslutt gjentakelsen f.o.m. denne perioden' })
    fireEvent.change(datofelt('Til og med')!, { target: { value: addDays(blokk, 10) } })
    fireEvent.change(datofelt('Fra')!, { target: { value: addDays(blokk, 7) } })
    await userEvent.click(screen.getByRole('button', { name: 'Lagre periode' }))
    expect(api.perioder.at(-1)).toEqual({ art: 'kanter', periode: ref, fra: addDays(blokk, 7), til: addDays(blokk, 10), gjentas: { uker: 2, til: addDays(TUE, 45) } })
    cleanup()

    // En annen status for perioden gjelder gjentakelsen videre, og foten sier det (#900).
    api.serier = [serie()]
    vis(med({ personId: 'f1', date: blokk, statusId: S.vacation, series: 's1' }), { dag: blokk })
    await hele()
    await screen.findByRole('button', { name: 'Avslutt gjentakelsen f.o.m. denne perioden' })
    await userEvent.click(within(screen.getByRole('group', { name: 'Status for hele perioden' })).getByRole('button', { name: /^Borte/ }))
    expect(document.querySelector('[data-periodeendring]')!.textContent).toMatch(/i stedet for Ferie, også i gjentakelsen videre$/)
  })

  it('A-PER-04 (kontrollen av #852): «Avslutt gjentakelsen» i en pågående blokk avslutter fra i dag, ikke fra den åpnede dagen', async () => {
    // Mandag–fredag annenhver uke fra mandag for to uker siden: blokken denne uken begynte i går.
    const man = addDays(TUE, -15)
    const del = { fra: man, anker: man, til: addDays(TUE, 40), status: S.vacation, regel: { frekvens: 'uke', intervall: 2, ukedager: [1, 2, 3, 4, 5], slutt: { type: 'aldri' } } as Gjentakelse }
    api.serier = [{ id: 's1', medarbeider: 'f1', revisjon: 9, deler: [del], unntak: [] }]
    const torsdag = addDays(TUE, 2)
    vis(med({ personId: 'f1', date: torsdag, statusId: S.vacation, series: 's1' }), { dag: torsdag })
    await hele()
    await userEvent.click(await screen.findByRole('button', { name: 'Avslutt gjentakelsen f.o.m. denne perioden' }))
    expect(api.perioder).toEqual([{ art: 'fjern', periode: expect.objectContaining({ serie: 's1' }), fra: TUE }])
  })

  it('A-PER-01: en vakt på en dag i perioden erstattes ikke av «Fjern unntak»; linjen sier hvorfor', async () => {
    const neste = addDays(TUE, 2)
    api.serier = [periodeserie(TUE, addDays(TUE, 5))]
    vis(med({ personId: 'f1', date: neste, statusId: S.duty1 }), { dag: neste })
    await screen.findByText(/Unntak fra perioden .*Dagen har Vakt 1\./)
    expect(screen.queryByRole('button', { name: 'Fjern unntak' })).toBeNull()
    cleanup()
    vis(med({ personId: 'f1', date: neste, statusId: S.homeOffice }), { dag: neste })
    expect(await screen.findByRole('button', { name: 'Fjern unntak' })).toBeTruthy()
  })

  it('A-PER-01: Borte hver dag blir en periode med beskjed; Ferie uten slutt og hverdager uten fridagsregelen forblir gjentakelser', async () => {
    const valgt = async (status: string, tekst: RegExp) => {
      vis(med({ personId: 'f1', date: TUE, statusId: status }))
      const g = gjenta() as HTMLSelectElement
      await userEvent.selectOptions(g, [...g.options].find((o) => tekst.test(o.textContent ?? ''))!)
      const m = api.meldinger.at(-1)!.tekst
      cleanup()
      return m
    }
    expect(await valgt(S.away, /^Hver dag/)).toMatch(/^Statusen gjentas hver dag og er gjort om automatisk til en periode: Borte .*\.$/)
    expect(api.lagre).toHaveBeenLastCalledWith(FAGMILJO, 'f1', [{ fra: TUE, anker: TUE, status: S.away, regel: PERIODEREGEL }], { dato: TUE, revisjon: 7 }, [])
    expect(api.steg.at(-1)!.label).toBe('Borte: periode lagt inn')
    expect(await valgt(S.vacation, /^Hver dag/)).toBe('Gjentakelsen er lagret.')
    expect(await valgt(S.away, /mandag–fredag/)).toBe('Gjentakelsen er lagret.')
  })
})
