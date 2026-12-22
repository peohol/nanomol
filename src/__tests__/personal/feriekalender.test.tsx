// @vitest-environment jsdom
/**
 * Ferien i kalenderen (#1044, docs/personal.md §6.6), med kalenderens data
 * erstattet og bare syntetiske medarbeidere:
 *
 * - haken står på en registrering med feriestatusen på en godkjent dato, ikke
 *   på en annen status samme dag og ikke på ferie uten godkjenning;
 * - en overgang som tar feriestatusen fra en godkjent dag, spør «Endre
 *   godkjent ferie?» med teksten fra oppsettet før noe lagres (vakten i
 *   kalenderens data, som også Angre og Gjør om går gjennom:
 *   kalenderdatakilde.test.tsx); «Avbryt» lagrer ingenting, og en overgang
 *   som ikke rører godkjent ferie, går rett gjennom;
 * - den innloggedes eget avslag står i statusboblen med «Fjern markeringen»,
 *   også på en dag med en annen status, og «Godkjent av leder» med hvem og
 *   når når databasen gir det;
 * - en henting som feiler, prøves på nytt, så spørsmålet ikke uteblir, men ikke etter at kalenderen er forlatt og ikke
 *   når funksjonen eller tilgangen mangler.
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
  /** Så mange av de neste hentingene av ferien feiler. */
  feil: 0,
  /** Feilkoden de feilede hentingene gir. */
  feilkode: '',
}))

vi.mock('../../auth/klient', () => ({
  klient: () => ({
    rpc: async (funksjon: string, argumenter: Record<string, unknown>) => {
      db.kall.push({ funksjon, argumenter })
      if (funksjon === 'personal_ferie_kalender') {
        if (db.feil > 0) {
          db.feil -= 1
          return { data: null, error: { message: 'Nettverksfeil', code: db.feilkode } }
        }
        return { data: { godkjente: db.godkjente, avslag: db.avslag }, error: null }
      }
      if (funksjon === 'personal_feriegodkjenning') return { data: { godkjent: true, av: 'Lise Fiktiv', kl: '2026-12-18T10:30:00Z' }, error: null }
      if (funksjon === 'personal_slett_ferieavslag') return { data: true, error: null }
      return { data: null, error: { message: `Ukjent funksjon ${funksjon}` } }
    },
  }),
}))
vi.mock('../../auth/rettigheter', async (original) => ({ ...(await original<object>()), harFunksjon: () => true, useRettigheter: () => null }))

const { Kalenderdatagiver } = await import('../../personal/kalender/Kalenderdata')
type Overgangsvakt = import('../../personal/kalender/Kalenderdata').Overgangsvakt
type Celleovergang = import('../../personal/kalender/Kalenderdata').Celleovergang
const { Feriekalender, useFerietilstand } = await import('../../personal/ferie/Feriekalender')
const { rulesForDate } = await import('@delt/personal/rules')
const { statusdef } = await import('../../personal/kalender/visning')
const { Pilledel, Statusmerke } = await import('../../personal/kalender/visninger/celler')
const { Ferielinje } = await import('../../personal/ferie/Ferielinje')

const MAN = '2027-02-01'
const TIRS = '2027-02-02'
const ONS = '2027-02-03'
const e = (id: string, personId: string, date: string, statusId: string): CalendarEntry => ({ id, personId, date, statusId, ruleVersion: 1 })

function tilstand(): PlannerState {
  const s = makeState()
  return { ...s, rules: withVacationPlanning(s.rules), entries: [e('a', 'f1', MAN, S.vacation), e('b', 'f1', TIRS, S.vacation), e('c', 'f2', MAN, S.vacation), e('d', 'f1', MAN, S.homeOffice)] }
}

/** Vakten Feriekalender har satt inn i kalenderens data (`vaktOvergang`). */
let vakt: Overgangsvakt | null = null
const STATE = tilstand()

/** Kalenderens data, erstattet: det Feriekalender bruker, og plassen til vakten. */
function Kalender({ children, meg = 'f1' }: { children: ReactNode; meg?: string }) {
  const verdi = {
    fagmiljo: 'S',
    state: STATE,
    today: '2027-01-15',
    meg,
    endringsklokke: 0,
    vaktOvergang: (v: Overgangsvakt) => {
      vakt = v
      return () => {
        if (vakt === v) vakt = null
      }
    },
  } as unknown as import('../../personal/kalender/Kalenderdata').Kalenderdata
  return <Kalenderdatagiver verdi={verdi}>{children}</Kalenderdatagiver>
}

/** Gir testen ferien. */
let ute: { ferie: ReturnType<typeof useFerietilstand> } | null = null
function Ut() {
  const ferie = useFerietilstand()
  useEffect(() => {
    ute = { ferie }
  })
  return null
}

/** Overgangen der registreringene med ID-ene tas bort. */
const uten = (...ider: string[]): Celleovergang[] =>
  STATE.entries.filter((x) => ider.includes(x.id)).map((x) => ({ personId: x.personId, date: x.date, for: [x], etter: [] }))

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

async function vis(meg?: string, ekstra?: ReactNode) {
  render(
    <Kalender {...(meg ? { meg } : {})}>
      <Feriekalender>
        <Ut />
        {ekstra}
      </Feriekalender>
    </Kalender>,
  )
  await waitFor(() => expect(db.kall.some((k) => k.funksjon === 'personal_ferie_kalender')).toBe(true))
  await waitFor(() => expect(ute?.ferie.godkjent(e('a', 'f1', MAN, S.vacation))).toBe(db.godkjente.some((g) => g.medarbeider === 'f1' && g.dato === MAN)))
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

  it('tegner haken etter statusen i uka, men som et merke uten ring oppå kortet og pillen i tidslinjen (#1257)', () => {
    const def = statusdef(STATE, rulesForDate(STATE, MAN, MAN), S.vacation)!
    const info = { type: 'status', entry: STATE.entries[0]!, def, endres: false, godkjent: true, tekst: '', arbeidsdag: true } as unknown as Parameters<typeof Pilledel>[0]['info']
    const ctx = { fremhevet: () => true } as unknown as Parameters<typeof Pilledel>[0]['ctx']
    const plass = { del: 'start', lengde: 2, tittel: 'Ferie' } as const
    const haken = (kompakt: boolean) => {
      const { container, unmount } = render(
        <>
          <Statusmerke info={info} kompakt={kompakt} ctx={ctx} />
          <Pilledel info={info} plass={plass} kompakt={kompakt} ctx={ctx} />
        </>,
      )
      const ut = [...container.querySelectorAll('.kalendermerke__godkjent')].map((x) => [x.getAttribute('data-ikon'), x.parentElement!.classList[0]])
      unmount()
      return ut
    }
    expect(haken(false)).toEqual([['yes', 'kalendermerke'], ['yes', 'statuspille__innhold']])
    expect(haken(true)).toEqual([['hake', 'kalendermerke'], ['hake', 'statuspille']])
  })

  it('prøver hentingen på nytt når den feiler, så haken og spørsmålet kommer likevel', async () => {
    db.godkjente = [{ medarbeider: 'f1', dato: MAN }]
    db.feil = 1
    vi.useFakeTimers({ shouldAdvanceTime: true })
    try {
      render(
        <Kalender>
          <Feriekalender>
            <Ut />
          </Feriekalender>
        </Kalender>,
      )
      await act(() => vi.advanceTimersByTimeAsync(300))
      expect(db.kall.filter((k) => k.funksjon === 'personal_ferie_kalender')).toHaveLength(1)
      expect(ute!.ferie.godkjent(e('a', 'f1', MAN, S.vacation))).toBe(false)
      await act(() => vi.advanceTimersByTimeAsync(2_100))
      expect(db.kall.filter((k) => k.funksjon === 'personal_ferie_kalender')).toHaveLength(2)
      expect(ute!.ferie.godkjent(e('a', 'f1', MAN, S.vacation))).toBe(true)
    } finally {
      vi.useRealTimers()
      db.feil = 0
    }
  })

  it('prøver ikke på nytt etter at kalenderen er forlatt, og ikke uten funksjonen', async () => {
    const hentinger = () => db.kall.filter((k) => k.funksjon === 'personal_ferie_kalender').length
    vi.useFakeTimers({ shouldAdvanceTime: true })
    try {
      for (const [feilkode, forlat] of [['', true], ['P0002', false]] as const) {
        db.kall = []
        db.feil = 10
        db.feilkode = feilkode
        const { unmount } = render(
          <Kalender>
            <Feriekalender>
              <Ut />
            </Feriekalender>
          </Kalender>,
        )
        await act(() => vi.advanceTimersByTimeAsync(300))
        expect(hentinger(), feilkode).toBe(1)
        if (forlat) unmount()
        await act(() => vi.advanceTimersByTimeAsync(120_000))
        expect(hentinger(), feilkode).toBe(1)
        if (!forlat) unmount()
      }
    } finally {
      vi.useRealTimers()
      db.feil = 0
      db.feilkode = ''
    }
  })

  it('spør før en overgang tar ferien fra en godkjent dag, og svarer nei ved «Avbryt»', async () => {
    db.godkjente = [
      { medarbeider: 'f1', dato: MAN },
      { medarbeider: 'f1', dato: TIRS },
    ]
    await vis()

    // Ferie uten godkjenning og en annen status: ja med en gang, uten spørsmål.
    expect(vakt!(uten('c', 'd'))).toBe(true)
    expect(screen.queryByRole('dialog')).toBeNull()

    let svar!: boolean | Promise<boolean>
    act(() => {
      svar = vakt!(uten('a', 'b'))
    })
    const dialog = await screen.findByRole('dialog', { name: 'Endre godkjent ferie?' })
    expect(within(dialog).getByText(/Ferien din er godkjent av leder\. Endringen opphever godkjenningen for disse 2 dagene/)).toBeTruthy()
    expect(within(dialog).getByText(PILOT_CHANGE_NOTICE)).toBeTruthy()
    await userEvent.click(within(dialog).getByRole('button', { name: 'Avbryt' }))
    expect(await svar).toBe(false)

    // Et nytt spørsmål mens det første står åpent, avbryter det første (ingen venter for alltid).
    let forste!: boolean | Promise<boolean>
    act(() => {
      forste = vakt!(uten('b'))
      svar = vakt!(uten('a'))
    })
    expect(await forste).toBe(false)
    const igjen = await screen.findByRole('dialog', { name: 'Endre godkjent ferie?' })
    expect(within(igjen).getByText(/for denne dagen/)).toBeTruthy()
    await userEvent.click(within(igjen).getByRole('button', { name: 'Jeg forstår – endre ferien' }))
    expect(await svar).toBe(true)
  })

  it('viser «Godkjent av leder» med hvem og når, og det egne avslaget med «Fjern markeringen»', async () => {
    db.godkjente = [{ medarbeider: 'f1', dato: MAN }]
    db.avslag = [{ vedtak: 'v1', datoer: [ONS], art: 'onske' }]
    await vis('f1', <Ferielinje personId="f1" dag={MAN} entry={e('a', 'f1', MAN, S.vacation)} />)
    expect(await screen.findByText(/Lise Fiktiv/)).toBeTruthy()
    expect(screen.getByText('Godkjent av leder', { exact: false })).toBeTruthy()
    cleanup()
    // Avslaget står også når dagen har fått en annen status (en personlig beskjed, ikke en status).
    await vis('f1', <Ferielinje personId="f1" dag={ONS} entry={e('y', 'f1', ONS, S.homeOffice)} />)
    expect(await screen.findByText(/Ferieønsket ble ikke godkjent/)).toBeTruthy()
    await userEvent.click(screen.getByRole('button', { name: 'Fjern markeringen' }))
    await waitFor(() => expect(screen.queryByText(/Ferieønsket ble ikke godkjent/)).toBeNull())
    expect(db.kall.find((k) => k.funksjon === 'personal_slett_ferieavslag')?.argumenter).toEqual({ fagmiljo: 'S', vedtak: 'v1' })
    // En annens dag viser ikke avslaget, selv om datoen er den samme.
    cleanup()
    await vis('f2', <Ferielinje personId="f1" dag={ONS} entry={null} />)
    expect(screen.queryByText(/Ferieønsket ble ikke godkjent/)).toBeNull()
  })
})
