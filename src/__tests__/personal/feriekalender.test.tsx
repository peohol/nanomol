// @vitest-environment jsdom
/**
 * Ferien i kalenderen (#1044, docs/personal.md §6.6), med kalenderens data
 * erstattet og bare syntetiske medarbeidere:
 *
 * - haken står på en registrering med feriestatusen på en godkjent dato, ikke
 *   på en annen status samme dag og ikke på ferie uten godkjenning;
 * - en endring som tar feriestatusen fra en godkjent dag, spør «Endre
 *   godkjent ferie?» med teksten fra oppsettet før noe lagres; «Avbryt»
 *   lagrer ingenting, og en endring som ikke rører godkjent ferie, spør ikke;
 * - den innloggedes eget avslag står i statusboblen med «Fjern markeringen»,
 *   og «Godkjent av leder» med hvem og når når databasen gir det.
 *
 * Tilgangen til hvem som godkjente og til avslagene håndheves av databasen
 * (ferie.db.test.ts).
 */
import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useEffect, type ReactNode } from 'react'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { STATUS_IDS as S } from '@delt/personal/catalog'
import { PILOT_CHANGE_NOTICE, withVacationPlanning } from '@delt/personal/ferie'
import type { CalendarEntry, PlannerState } from '@delt/personal/types'
import { makeState } from './fixtures'

const db = vi.hoisted(() => ({
  kall: [] as { funksjon: string; argumenter: Record<string, unknown> }[],
  godkjente: [] as { medarbeider: string; dato: string }[],
  avslag: [] as { vedtak: string; datoer: string[]; art: string }[],
}))

vi.mock('../../auth/klient', () => ({
  klient: () => ({
    rpc: async (funksjon: string, argumenter: Record<string, unknown>) => {
      db.kall.push({ funksjon, argumenter })
      if (funksjon === 'personal_ferie_kalender') return { data: { godkjente: db.godkjente, avslag: db.avslag }, error: null }
      if (funksjon === 'personal_feriegodkjenning') return { data: { godkjent: true, av: 'Lise Fiktiv', kl: '2026-12-18T10:30:00Z' }, error: null }
      if (funksjon === 'personal_slett_ferieavslag') return { data: true, error: null }
      return { data: null, error: { message: `Ukjent funksjon ${funksjon}` } }
    },
  }),
}))
vi.mock('../../auth/rettigheter', async (original) => ({ ...(await original<object>()), harFunksjon: () => true, useRettigheter: () => null }))

const { KalenderdataKontekst, useKalender } = await import('../../personal/kalender/Kalenderdata')
const { Feriekalender, useFerietilstand } = await import('../../personal/ferie/Feriekalender')
const { Ferielinje } = await import('../../personal/ferie/Ferielinje')

const MAN = '2027-02-01'
const TIRS = '2027-02-02'
const ONS = '2027-02-03'
const e = (id: string, personId: string, date: string, statusId: string): CalendarEntry => ({ id, personId, date, statusId, ruleVersion: 1 })

function tilstand(): PlannerState {
  const s = makeState()
  return { ...s, rules: withVacationPlanning(s.rules), entries: [e('a', 'f1', MAN, S.vacation), e('b', 'f1', TIRS, S.vacation), e('c', 'f2', MAN, S.vacation), e('d', 'f1', MAN, S.homeOffice)] }
}

/** Kalenderens data, erstattet: det Feriekalender bruker, og `commit` som noterer endringene. */
function Kalender({ children, commit, meg = 'f1' }: { children: ReactNode; commit: (label: string, next: PlannerState) => Promise<boolean>; meg?: string }) {
  const state = tilstand()
  const verdi = { fagmiljo: 'S', state, today: '2027-01-15', meg, endringsklokke: 0, commit } as unknown as import('../../personal/kalender/Kalenderdata').Kalenderdata
  return <KalenderdataKontekst.Provider value={verdi}>{children}</KalenderdataKontekst.Provider>
}

/** Gir testen ferien og den innpakkede `commit`. */
let ute: { ferie: ReturnType<typeof useFerietilstand>; commit: (label: string, next: PlannerState) => Promise<boolean>; state: PlannerState } | null = null
function Ut() {
  const ferie = useFerietilstand()
  const k = useKalender()
  useEffect(() => {
    ute = { ferie, commit: (l, n) => k.commit(l, n), state: k.state }
  })
  return null
}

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
  ute = null
  db.kall = []
})

async function vis(commit = vi.fn(async () => true), meg?: string, ekstra?: ReactNode) {
  render(
    <Kalender commit={commit} {...(meg ? { meg } : {})}>
      <Feriekalender>
        <Ut />
        {ekstra}
      </Feriekalender>
    </Kalender>,
  )
  await waitFor(() => expect(db.kall.some((k) => k.funksjon === 'personal_ferie_kalender')).toBe(true))
  await waitFor(() => expect(ute?.ferie.godkjent(e('a', 'f1', MAN, S.vacation))).toBe(db.godkjente.some((g) => g.medarbeider === 'f1' && g.dato === MAN)))
  return commit
}

describe('ferien i kalenderen', () => {
  it('gir haken bare på feriestatusen på en godkjent dato', async () => {
    db.godkjente = [
      { medarbeider: 'f1', dato: MAN },
      { medarbeider: 'f1', dato: TIRS },
    ]
    await vis()
    const f = ute!.ferie
    expect(f.godkjent(e('a', 'f1', MAN, S.vacation))).toBe(true)
    expect(f.godkjent(e('d', 'f1', MAN, S.homeOffice))).toBe(false)
    // Ferie uten godkjenning på datoen (en annen medarbeider, eller en dag som kom til).
    expect(f.godkjent(e('c', 'f2', MAN, S.vacation))).toBe(false)
    expect(f.godkjent(e('x', 'f1', ONS, S.vacation))).toBe(false)
  })

  it('spør før en endring tar ferien fra en godkjent dag, og lagrer ingenting ved «Avbryt»', async () => {
    db.godkjente = [
      { medarbeider: 'f1', dato: MAN },
      { medarbeider: 'f1', dato: TIRS },
    ]
    const commit = await vis()
    const uten = (ider: string[]) => ({ ...ute!.state, entries: ute!.state.entries.filter((x) => !ider.includes(x.id)) })

    // Ferie uten godkjenning og en annen status: ingen spørsmål.
    await act(async () => expect(await ute!.commit('Fjern', uten(['c', 'd']))).toBe(true))
    expect(commit).toHaveBeenCalledTimes(1)
    expect(screen.queryByRole('dialog')).toBeNull()

    let svar!: Promise<boolean>
    act(() => {
      svar = ute!.commit('Fjern ferien', uten(['a', 'b']))
    })
    const dialog = await screen.findByRole('dialog', { name: 'Endre godkjent ferie?' })
    expect(within(dialog).getByText(/Ferien din er godkjent av leder\. Endringen opphever godkjenningen for disse 2 dagene/)).toBeTruthy()
    expect(within(dialog).getByText(PILOT_CHANGE_NOTICE)).toBeTruthy()
    await userEvent.click(within(dialog).getByRole('button', { name: 'Avbryt' }))
    expect(await svar).toBe(false)
    expect(commit).toHaveBeenCalledTimes(1)

    act(() => {
      svar = ute!.commit('Fjern ferien', uten(['a']))
    })
    const igjen = await screen.findByRole('dialog', { name: 'Endre godkjent ferie?' })
    expect(within(igjen).getByText(/for denne dagen/)).toBeTruthy()
    await userEvent.click(within(igjen).getByRole('button', { name: 'Jeg forstår – endre ferien' }))
    expect(await svar).toBe(true)
    expect(commit).toHaveBeenCalledTimes(2)
  })

  it('viser «Godkjent av leder» med hvem og når, og det egne avslaget med «Fjern markeringen»', async () => {
    db.godkjente = [{ medarbeider: 'f1', dato: MAN }]
    db.avslag = [{ vedtak: 'v1', datoer: [ONS], art: 'onske' }]
    await vis(undefined, 'f1', <Ferielinje personId="f1" dag={MAN} entry={e('a', 'f1', MAN, S.vacation)} />)
    expect(await screen.findByText(/Lise Fiktiv/)).toBeTruthy()
    expect(screen.getByText('Godkjent av leder', { exact: false })).toBeTruthy()
    cleanup()
    await vis(undefined, 'f1', <Ferielinje personId="f1" dag={ONS} entry={null} />)
    expect(await screen.findByText(/Ferieønsket ble ikke godkjent/)).toBeTruthy()
    await userEvent.click(screen.getByRole('button', { name: 'Fjern markeringen' }))
    await waitFor(() => expect(screen.queryByText(/Ferieønsket ble ikke godkjent/)).toBeNull())
    expect(db.kall.find((k) => k.funksjon === 'personal_slett_ferieavslag')?.argumenter).toEqual({ fagmiljo: 'S', vedtak: 'v1' })
    // En annens dag viser ikke avslaget, selv om datoen er den samme.
    cleanup()
    await vis(undefined, 'f2', <Ferielinje personId="f1" dag={ONS} entry={null} />)
    expect(screen.queryByText(/Ferieønsket ble ikke godkjent/)).toBeNull()
  })
})
