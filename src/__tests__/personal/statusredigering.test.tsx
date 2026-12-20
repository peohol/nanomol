// @vitest-environment jsdom
/**
 * Statusboblen og flervalget (arbeidsdel B i P3) rendret mot en enkel fake
 * av kalenderkonteksten (`useKalender`): tilstanden er domenets, `commit`
 * kontrollerer egne statuser som den ekte (`ownChangeBlocker`) og legger
 * endringen i en angreliste, og meldingene samles. Bare syntetiske
 * medarbeidere (`fixtures.ts`, `seed.ts`).
 */
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useRef, useState, type ReactNode } from 'react'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { TEST_TODAY } from './hjelp'
import { makeState } from './fixtures'
import { createSeedState } from './seed'
import { STATUS_IDS as S, withCombinations } from '@delt/personal/catalog'
import { DomainError } from '@delt/personal/commands'
import { addDays } from '@delt/personal/dates'
import { OWN_BLOCK, ownChangeBlocker } from '@delt/personal/own'
import { can } from '@delt/personal/permissions'
import { planleggPeriode, type Periodeoperasjon } from '@delt/personal/periodeplan'
import { entriesAt, entryAt, type Cell } from '@delt/personal/rules'
import type { CalendarEntry, PlannerState, Role } from '@delt/personal/types'

/** Det fake-konteksten har sett, og håndtak for testene. */
const fake = vi.hoisted(() => ({
  lagret: [] as string[],
  meldinger: [] as { tekst: string; tone?: string }[],
  flyttet: [] as string[],
  /** Kastes fra `commit` når satt, som når databasen avviser endringen. */
  kast: null as string | null,
  state: null as unknown,
  angre: () => {},
  /** Endrer kalenderen utenfra, som når dørklokken henter en annens endring. */
  utenfra: (_s: unknown) => {},
  /** Den felles periodeinngangen i flervalget (#900); `null`: ingen inngang, som før. */
  flyt: null as unknown,
  /** Oppslagene av hvem som la inn en status (#955), og svaret. */
  opphav: [] as string[],
  opphavsvar: {} as unknown,
  /** Revisjonen databasen har bekreftet for hver registrering (standard 1); `null`: endringen lagres ennå. */
  revisjoner: new Map<string, number | null>(),
  /** Registreringene som er celler i kladden (Kladdlag). */
  kladdIder: new Set<string>(),
}))

vi.mock('../../personal/kalender/Kalenderdata', async () => {
  const React = await import('react')
  const Kontekst = React.createContext<unknown>(null)
  return { Kontekst, useKalender: () => React.useContext(Kontekst), useKalenderbilde: () => React.useContext(Kontekst) }
})
vi.mock('../../personal/perioder/Periodeflyt', async (original) => ({
  ...(await original<object>()),
  usePeriodeflyt: () => fake.flyt ?? { apnePeriodeendring: () => Promise.resolve('avbrutt'), opptatt: false },
}))
vi.mock('../../personal/kalender/api', async (original) => ({
  ...(await original<object>()),
  hentStatusopphav: (fagmiljo: string, medarbeider: string, dato: string) => {
    fake.opphav.push(`${fagmiljo} ${medarbeider} ${dato}`)
    return Promise.resolve(fake.opphavsvar)
  },
}))
vi.mock('../../personal/kalender/Kladdlag', async (original) => {
  const ekte = await original<typeof import('../../personal/kalender/Kladdlag')>()
  return {
    ...ekte,
    useKladd: () => {
      const lag = ekte.useKladd()
      return fake.kladdIder.size ? { ...lag, erKladd: (e: CalendarEntry | undefined) => !!e && fake.kladdIder.has(e.id) } : lag
    },
  }
})
vi.mock('../../personal/kalender/flytting/Flytting', () => ({
  useFlytting: () => ({ aktiv: null, start: (id: string) => fake.flyttet.push(id), avbryt: () => {} }),
}))

const { Kontekst } = (await import('../../personal/kalender/Kalenderdata')) as unknown as { Kontekst: React.Context<unknown> }
const { Statusboble } = await import('../../personal/kalender/Statusboble')
const { AVLEDET_SLETTES, LEGG_TIL, nyRegistrering, valgtRegistrering: valgt } = await import('../../personal/kalender/redigering')
const { Flervalgslinje } = await import('../../personal/kalender/Flervalgslinje')

const TUE = TEST_TODAY
const MON = addDays(TUE, -1)
const WED = addDays(TUE, 1)

beforeAll(() => {
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  }
})
beforeEach(() => {
  fake.lagret = []
  fake.meldinger = []
  fake.flyttet = []
  fake.kast = null
  fake.flyt = null
  fake.opphav = []
  fake.revisjoner = new Map()
  fake.kladdIder = new Set()
})
afterEach(cleanup)

/** Kalenderkonteksten med tilstanden i minnet. */
function Fake({ start, role, meg, children }: { start: PlannerState; role: Role; meg: string | null; children: ReactNode }) {
  const [state, settState] = useState(start)
  const naa = useRef(state)
  const historie = useRef<PlannerState[]>([])
  naa.current = state
  fake.state = state
  const sett = (s: PlannerState) => {
    naa.current = s
    fake.state = s
    settState(s)
  }
  fake.utenfra = (s) => act(() => sett(s as PlannerState))
  fake.angre = () => {
    const forrige = historie.current.pop()
    if (forrige) act(() => sett(forrige))
  }
  const verdi = {
    state,
    role,
    today: TUE,
    meg,
    fagmiljo: 'test',
    aktivPaa: () => true,
    vis: () => {},
    hentet: () => true,
    hentefeil: null,
    foreldet: false,
    provIgjen: () => {},
    commit: (label: string, next: PlannerState, _base?: PlannerState, varsel?: { tekst: string; tone: string }) => {
      if (fake.kast) throw new DomainError(fake.kast)
      const blokk = can(role, 'editCalendar') ? null : ownChangeBlocker(naa.current, next, meg, TUE)
      if (blokk) throw new DomainError(blokk)
      historie.current.push(naa.current)
      fake.lagret.push(label)
      sett(next)
      // Som Kalenderdata: varselet vises når endringen er lagret.
      if (varsel) fake.meldinger.push(varsel)
      return Promise.resolve(true)
    },
    undo: () => fake.angre(),
    redo: () => {},
    undoLabel: null,
    redoLabel: null,
    toasts: [],
    notify: (tekst: string, tone?: string) => fake.meldinger.push({ tekst, tone }),
    dismiss: () => {},
    angreFra: () => {},
    revisjon: (e: CalendarEntry) => {
      const r = fake.revisjoner.get(e.id)
      return r === null ? undefined : (r ?? 1)
    },
  }
  return <Kontekst.Provider value={verdi}>{children}</Kontekst.Provider>
}

const naa = () => fake.state as PlannerState
const status = (personId: string, dag = TUE) => entryAt(naa(), personId, dag)

function medEntries(s: PlannerState, ...entries: Omit<CalendarEntry, 'id' | 'ruleVersion'>[]): PlannerState {
  return { ...s, entries: [...s.entries, ...entries.map((e, i) => ({ id: `t${i}`, ruleVersion: s.rules.version, ...e }))] }
}

function visBoble(
  start: PlannerState,
  { role = 'planner', meg = null, personId = 'f1', dag = TUE, oppforing }: { role?: Role; meg?: string | null; personId?: string; dag?: string; oppforing?: string } = {},
) {
  const onLukk = vi.fn()
  const onAapneDag = vi.fn()
  const utfall = render(
    <Fake start={start} role={role} meg={meg}>
      <Statusboble personId={personId || undefined} dato={dag} anker={null} folk={start.people} onLukk={onLukk} onAapneDag={onAapneDag} oppforing={oppforing} />
    </Fake>,
  )
  return { onLukk, onAapneDag, ...utfall }
}

const valg = (navn: string) => screen.getByRole('button', { name: navn })
const harValg = (navn: string) => screen.queryByRole('button', { name: navn }) !== null

describe('en status fra en aktivitet (#828, §12)', () => {
  const fraAktivitet = () => medEntries(makeState(), { personId: 'f1', date: TUE, statusId: S.away, activity: `r0000000-0000-4000-8000-000000000001:${TUE}` })

  it('sier hvor den kommer fra, kan ikke flyttes eller slettes, men en annen status overstyrer den', async () => {
    visBoble(fraAktivitet())
    expect(screen.getByText(/Fra en aktivitet\. En annen status overstyrer den\./)).toBeTruthy()
    const verktoy = screen.getByRole('toolbar', { name: 'Verktøy' })
    expect(
      within(verktoy)
        .getAllByRole('button')
        .map((b) => b.textContent),
    ).toEqual(['Merknad', 'Slett'])
    await userEvent.click(within(verktoy).getByRole('button', { name: 'Slett' }))
    expect(screen.getByText(AVLEDET_SLETTES)).toBeTruthy()
    expect(status('f1')?.statusId).toBe(S.away)
    expect(fake.lagret).toEqual([])
    // Et nytt klikk på den valgte er også en sletting.
    await userEvent.click(valg('Borte'))
    expect(status('f1')?.activity).toBeDefined()
    await userEvent.click(valg('Hjemmekontor'))
    expect(status('f1')).toMatchObject({ statusId: S.homeOffice })
    expect(status('f1')?.activity).toBeUndefined()
  })

  it('står bare til lesing for en kollega, med hvor den kommer fra', () => {
    visBoble(fraAktivitet(), { role: 'reader', meg: 'f2' })
    expect(screen.getByText('Fra en aktivitet.')).toBeTruthy()
  })

  // Databasen gir statusen aktivitetens navn som merknad (#891).
  const medNavn = () => medEntries(makeState(), { personId: 'f1', date: TUE, statusId: S.away, note: 'Fagmøte', activity: `r0000000-0000-4000-8000-000000000001:${TUE}` })

  it('sier aktivitetens navn fra merknaden, også når den innloggede ikke ser aktiviteten, uten å gjenta den (#891)', () => {
    visBoble(medNavn(), { role: 'reader', meg: 'f2' })
    expect(screen.getByText('Fra aktiviteten Fagmøte.')).toBeTruthy()
    expect(screen.getAllByText(/Fagmøte/)).toHaveLength(1)
  })

  it('tar ikke aktivitetens navn med som merknad til en annen status (#891)', async () => {
    visBoble(medNavn())
    expect(screen.getByText(/Fra aktiviteten Fagmøte\. En annen status overstyrer den\./)).toBeTruthy()
    // Navnet står over; merknadsfeltet er lukket til «Merknad» trykkes, og viser det da.
    const merknad = screen.getByRole('button', { name: 'Merknad' })
    expect(merknad.getAttribute('aria-pressed')).toBe('false')
    expect(screen.queryByRole('textbox')).toBeNull()
    await userEvent.click(merknad)
    expect((screen.getByRole('textbox') as HTMLTextAreaElement).value).toBe('Fagmøte')
    await userEvent.click(merknad)
    await userEvent.click(valg('Hjemmekontor'))
    expect(status('f1')).toMatchObject({ statusId: S.homeOffice })
    expect(status('f1')?.note).toBeUndefined()
    expect(status('f1')?.activity).toBeUndefined()
  })
})

describe('statusboblen: sett, bytt og fjern (A-BOB-03/04)', () => {
  it('lagrer et valg med en gang, bytter med et nytt og fjerner med nytt klikk, uten melding', async () => {
    visBoble(makeState())
    expect(screen.getByRole('dialog', { name: /^Kari Prøvesen, / })).toBeTruthy()
    // Gruppert etter visningsgruppe.
    expect(screen.getAllByRole('group').map((g) => g.getAttribute('aria-label'))).toEqual(['Til stede', 'Jobber et annet sted', 'Fraværende'])
    await userEvent.click(valg('Hjemmekontor'))
    expect(status('f1')?.statusId).toBe(S.homeOffice)
    expect(valg('Hjemmekontor').getAttribute('aria-pressed')).toBe('true')
    expect(valg('Hjemmekontor').querySelector('.statusvalg__hake')).toBeTruthy()
    expect(valg('Ferie').getAttribute('aria-pressed')).toBe('false')

    await userEvent.click(valg('Ferie'))
    expect(status('f1')?.statusId).toBe(S.vacation)
    expect(naa().entries).toHaveLength(1)

    await userEvent.click(valg('Ferie'))
    expect(status('f1')).toBeUndefined()
    expect(fake.lagret).toEqual([
      'Hjemmekontor for Kari Prøvesen, 24. nov',
      'Hjemmekontor byttet til Ferie for Kari Prøvesen, 24. nov',
      'Ferie fjernet for Kari Prøvesen, 24. nov',
    ])
    // Vanlige vellykkede endringer gir ingen melding (A-ANG-01, A-FLY-06).
    expect(fake.meldinger).toEqual([])
  })

  it('velger og fjerner med Enter og Mellomrom, og Escape lukker (A-BOB-06)', async () => {
    const { onLukk } = visBoble(makeState())
    valg('Forskning').focus()
    await userEvent.keyboard('{Enter}')
    expect(status('f1')?.statusId).toBe(S.research)
    valg('Forskning').focus()
    await userEvent.keyboard(' ')
    expect(status('f1')).toBeUndefined()
    await userEvent.keyboard('{Escape}')
    expect(onLukk).toHaveBeenCalled()
  })

  it('verktøylinjen har Flytt, Merknad og Slett; Slett fjerner og lukker, Flytt starter flyttingen', async () => {
    const start = medEntries(makeState(), { personId: 'f1', date: TUE, statusId: S.homeOffice })
    const { onLukk, onAapneDag } = visBoble(start)
    const verktoy = screen.getByRole('toolbar', { name: 'Verktøy' })
    expect(
      within(verktoy)
        .getAllByRole('button')
        .map((b) => b.textContent),
    ).toEqual(['Flytt', 'Merknad', 'Slett'])
    await userEvent.click(within(verktoy).getByRole('button', { name: 'Flytt' }))
    expect(fake.flyttet).toEqual(['t0'])
    await userEvent.click(within(verktoy).getByRole('button', { name: 'Slett' }))
    expect(status('f1')).toBeUndefined()
    expect(onLukk).toHaveBeenCalledTimes(2)
    // Pilknappen til dagsvisningen står ved datoen i hodet, ikke nederst (#839).
    const dag = screen.getByRole('button', { name: 'Gå til dagsvisning på denne dagen' })
    expect(dag.closest('.statusboble__dato')).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Åpne dagen' })).toBeNull()
    await userEvent.click(dag)
    expect(onAapneDag).toHaveBeenCalled()
  })

  it('en status som ikke kan gis, står med årsaken og lagres ikke', async () => {
    // Siri har ingen vaktkvalifikasjon.
    visBoble(makeState(), { personId: 'f3' })
    expect(valg('Vakt 1').getAttribute('aria-disabled')).toBe('true')
    await userEvent.click(valg('Vakt 1'))
    expect(screen.getByRole('alert').textContent).toMatch(/^Vakt 1 kan ikke velges: /)
    expect(fake.lagret).toEqual([])
  })

  it('utgåtte statuser kan ikke velges, men en gammel registrering står og kan fjernes (A-STA-11)', async () => {
    const s = makeState()
    const gammel = { ...s, rules: { ...s.rules, statuses: s.rules.statuses.map((x) => (x.id === S.research ? { ...x, active: false } : x)) } }
    visBoble(gammel)
    expect(harValg('Forskning')).toBe(false)
    cleanup()
    visBoble(medEntries(gammel, { personId: 'f1', date: TUE, statusId: S.research }))
    expect(valg('Forskning').getAttribute('aria-pressed')).toBe('true')
    await userEvent.click(valg('Forskning'))
    expect(status('f1')).toBeUndefined()
  })

  it('viser feilen fra commit (DomainError) i boblen', async () => {
    visBoble(makeState())
    fake.kast = 'Cellen er endret av en annen.'
    await userEvent.click(valg('Ferie'))
    expect(screen.getByRole('alert').textContent).toBe('Cellen er endret av en annen.')
    expect(status('f1')).toBeUndefined()
  })

  it('uten medarbeider velges medarbeideren først (måned)', async () => {
    const s = makeState()
    visBoble(s, { personId: '' })
    expect(screen.getByRole('dialog', { name: /^Velg medarbeider/ })).toBeTruthy()
    await userEvent.click(screen.getByRole('button', { name: 'Ola Testmann' }))
    await userEvent.click(valg('Ferie'))
    expect(status('f2')?.statusId).toBe(S.vacation)
  })

  it('personvelgeren viser hovedstatusen og hvor mange andre dagen har (#1028)', () => {
    // Møtet er lest inn før vakten; vakten er hovedstatusen og skal synes.
    const s = medEntries(makeState(), { personId: 'f1', date: TUE, statusId: S.meeting }, { personId: 'f1', date: TUE, statusId: S.duty1 })
    visBoble(s, { personId: '' })
    const rad = screen.getAllByRole('button').find((b) => b.classList.contains('personvelger__rad') && b.textContent?.includes(s.people.find((p) => p.id === 'f1')!.name))!
    expect(rad.querySelector('.personvelger__status')?.textContent).toBe('Vakt 1 +1')
  })
})

describe('overtakelse av vakt (A-OVT-01–03)', () => {
  /** Fasiten: Jonas Vik Vakt 1 og Maja Holte Vakt 2 tirsdag. */
  function fasit(): PlannerState {
    const s = createSeedState()
    const fri = { ...s, entries: s.entries.filter((e) => e.date !== TUE) }
    return medEntries(fri, { personId: 'p02', date: TUE, statusId: S.duty1 }, { personId: 'p08', date: TUE, statusId: S.duty2 })
  }

  it('spør først, med det mottakeren mister og det som blir udekket; Avbryt endrer ingenting', async () => {
    visBoble(fasit(), { personId: 'p08' })
    await userEvent.click(valg('Vakt 1'))
    const sporsmal = screen.getByRole('group', { name: 'Vakt 1 er allerede tildelt Jonas Vik. Vil du overta vakten?' })
    const tekst = sporsmal.textContent!
    expect(tekst).toContain('Maja mister Vakt 2.')
    expect(tekst).toContain('Vakt 2 24. nov blir udekket.')
    // Følgene står før valget.
    expect(tekst.indexOf('blir udekket')).toBeLessThan(tekst.indexOf('Overta vakten'))
    expect(
      within(sporsmal)
        .getAllByRole('button')
        .map((b) => b.textContent),
    ).toEqual(['Avbryt', 'Overta vakten'])
    await userEvent.click(within(sporsmal).getByRole('button', { name: 'Avbryt' }))
    expect(status('p08')?.statusId).toBe(S.duty2)
    expect(status('p02')?.statusId).toBe(S.duty1)
    expect(fake.lagret).toEqual([])
  })

  it('Maja overtar Vakt 1: Maja Vakt 1, Jonas ingen status, Vakt 2 udekket, som én endring med én Angre', async () => {
    visBoble(fasit(), { personId: 'p08' })
    await userEvent.click(valg('Vakt 1'))
    await userEvent.click(screen.getByRole('button', { name: 'Overta vakten' }))
    expect(status('p08')?.statusId).toBe(S.duty1)
    expect(status('p02')).toBeUndefined()
    expect(fake.lagret).toHaveLength(1)
    expect(fake.meldinger).toEqual([{ tekst: expect.stringContaining('Vakt 2 24. nov blir udekket.'), tone: 'warning' }])
    fake.angre()
    expect(status('p08')?.statusId).toBe(S.duty2)
    expect(status('p02')?.statusId).toBe(S.duty1)
  })

  it('Borte for Jonas i stedet erstatter vakten uten spørsmål, og Vakt 1 blir udekket (A-BOB-05)', async () => {
    visBoble(fasit(), { personId: 'p02' })
    await userEvent.click(valg('Borte'))
    expect(screen.queryByText(/Vil du overta vakten/)).toBeNull()
    expect(status('p02')?.statusId).toBe(S.away)
    expect(fake.meldinger).toEqual([{ tekst: expect.stringContaining('Vakt 1 24. nov blir udekket.'), tone: 'warning' }])
  })
})

describe('merknad og klokkeslett (A-MRK-01–07)', () => {
  const medStatus = () => medEntries(makeState(), { personId: 'f1', date: TUE, statusId: S.homeOffice })

  it('Merknad åpner feltet med fokus; merknaden lagres når feltet forlates, og ulovlig tekst lagres ikke', async () => {
    visBoble(medStatus())
    await userEvent.click(screen.getByRole('button', { name: 'Merknad' }))
    const felt = screen.getByRole('textbox', { name: 'Merknad' })
    expect(document.activeElement).toBe(felt)
    expect((screen.getByRole('switch', { name: 'Hele dagen' }) as HTMLInputElement).checked).toBe(true)
    await userEvent.type(felt, 'Kurs hele dagen')
    await userEvent.tab()
    expect(status('f1')?.note).toBe('Kurs hele dagen')
    expect(fake.lagret).toEqual(['Merknad for Kari Prøvesen, 24. nov'])

    await userEvent.clear(felt)
    await userEvent.type(felt, '01017012345')
    expect(screen.getByText('Merknaden ligner et fødselsnummer og kan ikke lagres.')).toBeTruthy()
    await userEvent.tab()
    await userEvent.clear(felt)
    await userEvent.type(felt, 'Influensa')
    await userEvent.keyboard('{Enter}')
    expect(status('f1')?.note).toBe('Kurs hele dagen')
    await userEvent.clear(felt)
    await userEvent.type(felt, 'x'.repeat(121))
    expect(screen.getByText('Merknaden kan være høyst 120 tegn.')).toBeTruthy()
    await userEvent.tab()
    expect(fake.lagret).toHaveLength(1)
  })

  it('klokkeslettet står alltid når statusen er valgt, uten Merknad; Merknad viser og skjuler bare merknadsfeltet (#839)', async () => {
    visBoble(makeState())
    // Uten status er det ingenting å sette klokkeslett på.
    expect(screen.queryByRole('switch', { name: 'Hele dagen' })).toBeNull()
    await userEvent.click(valg('Hjemmekontor'))
    const heleDagen = screen.getByRole('switch', { name: 'Hele dagen' }) as HTMLInputElement
    expect(heleDagen.checked).toBe(true)
    expect(screen.queryByRole('textbox', { name: 'Merknad' })).toBeNull()
    expect(screen.getByRole('button', { name: 'Merknad' }).getAttribute('aria-pressed')).toBe('false')

    await userEvent.click(screen.getByRole('button', { name: 'Merknad' }))
    expect(screen.getByRole('textbox', { name: 'Merknad' })).toBeTruthy()
    expect(screen.getByRole('switch', { name: 'Hele dagen' })).toBe(heleDagen)
    // Et utkast lagres når feltet lukkes med Merknad, og klokkeslettet står fortsatt.
    await userEvent.type(screen.getByRole('textbox', { name: 'Merknad' }), 'Kurs')
    await userEvent.click(screen.getByRole('button', { name: 'Merknad' }))
    expect(screen.queryByRole('textbox', { name: 'Merknad' })).toBeNull()
    expect(status('f1')?.note).toBe('Kurs')
    expect(screen.getByRole('switch', { name: 'Hele dagen' })).toBe(heleDagen)
  })

  it('en status med klokkeslett og uten merknad åpner med tidsrommet og uten merknadsfeltet (#839)', () => {
    visBoble(medEntries(makeState(), { personId: 'f1', date: TUE, statusId: S.homeOffice, time: { start: 600, end: 720 } }))
    expect((screen.getByRole('switch', { name: 'Hele dagen' }) as HTMLInputElement).checked).toBe(false)
    expect((screen.getByLabelText('Fra') as HTMLInputElement).value).toBe('10:00')
    expect((screen.getByLabelText('Til') as HTMLInputElement).value).toBe('12:00')
    expect(screen.queryByRole('textbox', { name: 'Merknad' })).toBeNull()
  })

  it('Fra/Til uten «Hele dagen»; et ugyldig tidsrom kan ikke lagres', async () => {
    visBoble(medStatus())
    await userEvent.click(screen.getByRole('switch', { name: 'Hele dagen' }))
    const fra = screen.getByLabelText('Fra') as HTMLInputElement
    const til = screen.getByLabelText('Til') as HTMLInputElement
    await userEvent.type(fra, '10:00')
    await userEvent.type(til, '09:00')
    await userEvent.tab()
    expect(screen.getByRole('alert').textContent).toBe('Til må være senere enn Fra.')
    expect(status('f1')?.time).toBeUndefined()
    await userEvent.clear(til)
    await userEvent.type(til, '12:00')
    await userEvent.tab()
    expect(status('f1')?.time).toEqual({ start: 600, end: 720 })
    // Tilbake til hele dagen.
    await userEvent.click(screen.getByRole('switch', { name: 'Hele dagen' }))
    expect(status('f1')?.time).toBeUndefined()
    expect(fake.lagret).toEqual(['Kl. 10:00–12:00 for Kari Prøvesen, 24. nov', 'Hele dagen for Kari Prøvesen, 24. nov'])
  })

  it('lagrer bare det som er endret, og en Angre mens boblen er åpen blir ikke omgjort når den lukkes (A-MRK-07)', async () => {
    const start = medEntries(makeState(), { personId: 'f1', date: TUE, statusId: S.homeOffice, note: 'Før' })
    const { unmount } = visBoble(start)
    // Med merknad står feltene åpne fra start; å gå gjennom dem uten å endre lagrer ingenting.
    const felt = screen.getByRole('textbox', { name: 'Merknad' })
    felt.focus()
    await userEvent.tab()
    expect(fake.lagret).toEqual([])
    await userEvent.clear(felt)
    await userEvent.type(felt, 'Etter')
    await userEvent.tab()
    expect(status('f1')?.note).toBe('Etter')
    fake.angre()
    expect(status('f1')?.note).toBe('Før')
    expect((felt as HTMLTextAreaElement).value).toBe('Før')
    unmount()
    expect(status('f1')?.note).toBe('Før')
    expect(fake.lagret).toEqual(['Merknad for Kari Prøvesen, 24. nov'])
  })

  it('en endret merknad som ikke er lagret, lagres når boblen lukkes, og følger statusen ved bytte (A-MRK-06)', async () => {
    const { unmount } = visBoble(medStatus())
    await userEvent.click(screen.getByRole('button', { name: 'Merknad' }))
    await userEvent.type(screen.getByRole('textbox', { name: 'Merknad' }), 'Møte kl. 10')
    unmount()
    expect(status('f1')?.note).toBe('Møte kl. 10')
    cleanup()
    visBoble(naa())
    await userEvent.click(valg('Forskning'))
    expect(status('f1')).toMatchObject({ statusId: S.research, note: 'Møte kl. 10' })
  })
})

describe('et merknadsutkast mens cellen endres (A-NY-12)', () => {
  const medStatus = () => medEntries(makeState(), { personId: 'f1', date: TUE, statusId: S.homeOffice, note: 'Før' })
  const endre = (endring: Partial<CalendarEntry>) =>
    fake.utenfra({ ...naa(), entries: naa().entries.map((e) => (e.personId === 'f1' && e.date === TUE ? { ...e, ...endring } : e)) })

  it('lagrer ikke over en annens nyere merknad, og viser at utkastet ikke er lagret', async () => {
    visBoble(medStatus())
    const felt = screen.getByRole('textbox', { name: 'Merknad' }) as HTMLTextAreaElement
    await userEvent.clear(felt)
    await userEvent.type(felt, 'Mitt utkast')
    endre({ note: 'En annens merknad' })
    await userEvent.tab()
    expect(status('f1')?.note).toBe('En annens merknad')
    expect(fake.lagret).toEqual([])
    expect(felt.value).toBe('En annens merknad')
    expect(screen.getByText('Cellen ble endret mens du skrev, så endringen er ikke lagret.')).toBeTruthy()
    // Et nytt utkast etter konflikten lagres som vanlig.
    await userEvent.clear(felt)
    await userEvent.type(felt, 'Nytt utkast')
    await userEvent.tab()
    expect(status('f1')?.note).toBe('Nytt utkast')
  })

  it('lagrer ikke utkastet mot en ny registrering, når statusen er erstattet mens boblen var åpen', async () => {
    const { unmount } = visBoble(medStatus())
    await userEvent.type(screen.getByRole('textbox', { name: 'Merknad' }), ' og etter')
    endre({ id: 'ny', statusId: S.research, note: undefined })
    unmount()
    expect(status('f1')).toMatchObject({ id: 'ny', statusId: S.research })
    expect(status('f1')?.note).toBeUndefined()
    expect(fake.lagret).toEqual([])
  })
})

describe('administrativt vaktfritak (A-BOB-02, A-FRI-02/03)', () => {
  const borte = () => medEntries(makeState(), { personId: 'f1', date: TUE, statusId: S.away })

  it('vises som bryter for lokal administrator på en status med administrativt fritak', async () => {
    visBoble(borte(), { role: 'localAdmin' })
    const bryter = screen.getByRole('switch', { name: 'Vaktfritak' }) as HTMLInputElement
    expect(bryter.checked).toBe(false)
    await userEvent.click(bryter)
    expect(status('f1')?.exempt).toBe(true)
    expect(fake.lagret).toEqual(['Vaktfritak gitt for Kari Prøvesen, 24. nov'])
  })

  it('vises ikke uten myndighet, og ikke på en status uten administrativt fritak', () => {
    visBoble(borte(), { role: 'planner' })
    expect(screen.queryByRole('switch', { name: 'Vaktfritak' })).toBeNull()
    cleanup()
    visBoble(medEntries(makeState(), { personId: 'f1', date: TUE, statusId: S.vacation }), { role: 'localAdmin' })
    expect(screen.queryByRole('switch', { name: 'Vaktfritak' })).toBeNull()
  })
})

describe('kollega: egne statuser (A-NY-17/18, K-TIL-6)', () => {
  it('ser ikke vaktene, men kan sette Ferie og Opplæring på egen dag', async () => {
    visBoble(makeState(), { role: 'reader', meg: 'f1' })
    expect(harValg('Vakt 1')).toBe(false)
    expect(harValg('Vakt 2')).toBe(false)
    await userEvent.click(valg('Opplæring'))
    expect(status('f1')?.statusId).toBe(S.training)
    await userEvent.click(valg('Ferie'))
    expect(status('f1')?.statusId).toBe(S.vacation)
    expect(screen.queryByRole('switch', { name: 'Vaktfritak' })).toBeNull()
  })

  it('en annens celle vises bare til lesing (P7c), en tidligere dag og en dag med egen vakt uten valg, med årsaken', () => {
    const s = medEntries(
      makeState(),
      { personId: 'f2', date: TUE, statusId: S.homeOffice },
      { personId: 'f1', date: MON, statusId: S.homeOffice },
      { personId: 'f1', date: WED, statusId: S.duty1 },
    )
    visBoble(s, { role: 'reader', meg: 'f1', personId: 'f2' })
    // Ingen redigering å forsøke, og ingen forklaring om hvorfor: bare statusen.
    expect(screen.queryByText('Du kan bare endre dine egne statuser.')).toBeNull()
    expect(screen.getByText('Hjemmekontor')).toBeTruthy()
    expect(screen.queryByRole('toolbar')).toBeNull()
    expect(screen.queryByRole('group', { name: 'Til stede' })).toBeNull()
    cleanup()
    visBoble(s, { role: 'reader', meg: 'f1', dag: MON })
    expect(screen.getByText('Tidligere dager rettes av vaktplanansvarlig.')).toBeTruthy()
    expect(screen.queryByRole('toolbar')).toBeNull()
    cleanup()
    visBoble(s, { role: 'reader', meg: 'f1', dag: WED })
    expect(screen.getByText('Du har en publisert vakt denne dagen. Bytte av vakt går via vaktplanansvarlig.')).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Slett' })).toBeNull()
    expect(fake.lagret).toEqual([])
  })

  it('kan ikke overta Referent fra en annen: valget står med årsaken', async () => {
    visBoble(medEntries(makeState(), { personId: 'f2', date: TUE, statusId: S.referent }), { role: 'reader', meg: 'f1' })
    expect(valg('Referent').getAttribute('aria-disabled')).toBe('true')
    await userEvent.click(valg('Referent'))
    expect(screen.getByRole('alert').textContent).toBe('Referent kan ikke velges: Allerede tildelt Ola Testmann.')
    expect(screen.queryByText(/Vil du overta/)).toBeNull()
    expect(fake.lagret).toEqual([])
  })

  it('velger bare seg selv når medarbeideren velges først', () => {
    visBoble(makeState(), { role: 'reader', meg: 'f1', personId: '' })
    const dialog = screen.getByRole('dialog')
    expect(
      within(dialog)
        .getAllByRole('button', { name: /Prøvesen|Testmann|Eksempel|Hansen|Fiktiv/ })
        .map((b) => b.textContent),
    ).toEqual(['KPKari Prøvesen'])
  })
})

describe('flervalg (A-FLT-01, A-NY-17/18)', () => {
  function visFlervalg(start: PlannerState, valgte: Cell[], role: Role = 'planner', meg: string | null = null) {
    const tom = vi.fn()
    const avslutt = vi.fn()
    render(
      <Fake start={start} role={role} meg={meg}>
        <Flervalgslinje valgte={valgte} tom={tom} avslutt={avslutt} />
      </Fake>,
    )
    return { tom, avslutt }
  }

  it('Sett status viser hva som forsvinner og blir udekket, og lagres som én endring', async () => {
    const start = medEntries(makeState(), { personId: 'f1', date: TUE, statusId: S.duty1 }, { personId: 'f2', date: TUE, statusId: S.homeOffice })
    const valgte = [
      { personId: 'f1', date: TUE },
      { personId: 'f2', date: TUE },
      { personId: 'f3', date: TUE },
    ]
    const { tom, avslutt } = visFlervalg(start, valgte)
    const linje = screen.getByRole('region', { name: 'Flervalg' })
    expect(within(linje).getByText('3 valgt')).toBeTruthy()
    await userEvent.click(within(linje).getByRole('button', { name: 'Sett status' }))
    await userEvent.click(valg('Ferie'))
    const forhand = screen.getByRole('dialog', { name: 'Før lagring' })
    expect(forhand.textContent).toContain('Ferie på 3 av 3')
    expect(forhand.textContent).toContain('Forsvinner: Vakt 1 (Kari, 24. nov), Hjemmekontor (Ola, 24. nov)')
    expect(forhand.textContent).toContain('Vakt 1 24. nov blir udekket.')
    await userEvent.click(within(forhand).getByRole('button', { name: 'Sett Ferie' }))
    expect(['f1', 'f2', 'f3'].map((p) => status(p)?.statusId)).toEqual([S.vacation, S.vacation, S.vacation])
    expect(fake.lagret).toEqual(['Ferie satt på 3 celler'])
    expect(fake.meldinger).toEqual([{ tekst: expect.stringContaining('Vakt 1 24. nov blir udekket.'), tone: 'warning' }])
    expect(tom).toHaveBeenCalled()
    fake.angre()
    expect(status('f1')?.statusId).toBe(S.duty1)
    expect(status('f3')).toBeUndefined()
    await userEvent.click(within(linje).getByRole('button', { name: 'Avslutt' }))
    expect(avslutt).toHaveBeenCalled()
  })

  it('P7c: Ønske om fri på syv egne dager lagres med en gang, uten forhåndsvisning, som én endring med én Angre', async () => {
    const dager = [0, 1, 2, 3, 4, 5, 6].map((n) => addDays(TUE, n))
    // Den første dagen har alt statusen: den står uendret og hindrer ikke.
    const start = medEntries(makeState(), { personId: 'f1', date: TUE, statusId: S.wishOff })
    const { tom } = visFlervalg(
      start,
      dager.map((date) => ({ personId: 'f1', date })),
      'reader',
      'f1',
    )
    await userEvent.click(screen.getByRole('button', { name: 'Sett status' }))
    await userEvent.click(valg('Ønske om fri'))
    expect(screen.queryByRole('dialog', { name: 'Før lagring' })).toBeNull()
    expect(dager.map((d) => status('f1', d)?.statusId)).toEqual(dager.map(() => S.wishOff))
    expect(fake.lagret).toEqual(['Ønske om fri satt på 6 celler'])
    expect(fake.meldinger).toEqual([])
    expect(tom).toHaveBeenCalled()
    fake.angre()
    expect(dager.map((d) => status('f1', d)?.statusId ?? null)).toEqual([S.wishOff, null, null, null, null, null, null])
  })

  it('P7c: forhåndsvisningen står når en status erstattes, en celle hoppes over eller en vakt blir udekket', async () => {
    // En annen status erstattes.
    visFlervalg(medEntries(makeState(), { personId: 'f1', date: WED, statusId: S.homeOffice }), [{ personId: 'f1', date: TUE }, { personId: 'f1', date: WED }], 'reader', 'f1')
    await userEvent.click(screen.getByRole('button', { name: 'Sett status' }))
    await userEvent.click(valg('Ønske om fri'))
    expect(screen.getByRole('dialog', { name: 'Før lagring' }).textContent).toContain('Forsvinner: Hjemmekontor')
    expect(fake.lagret).toEqual([])
    cleanup()
    // En celle kan ikke endres (tidligere dag): den hoppes over med årsaken.
    visFlervalg(makeState(), [{ personId: 'f1', date: TUE }, { personId: 'f1', date: MON }], 'reader', 'f1')
    await userEvent.click(screen.getByRole('button', { name: 'Sett status' }))
    await userEvent.click(valg('Ønske om fri'))
    expect(screen.getByRole('dialog', { name: 'Før lagring' }).textContent).toContain('Tidligere dager rettes av vaktplanansvarlig')
    expect(fake.lagret).toEqual([])
  })

  it('#1028: en dag med egen vakt hoppes over med årsaken også når noe kan stå ved siden av vakten', async () => {
    const s0 = makeState()
    const start = medEntries({ ...s0, rules: withCombinations(s0.rules) }, { personId: 'f1', date: TUE, statusId: S.duty1 })
    visFlervalg(start, [{ personId: 'f1', date: TUE }, { personId: 'f1', date: WED }], 'reader', 'f1')
    await userEvent.click(screen.getByRole('button', { name: 'Fjern status' }))
    const forhand = screen.getByRole('dialog', { name: 'Før lagring' })
    expect(forhand.textContent).toContain(`Hoppes over: Kari, 24. nov (${OWN_BLOCK.duty.replace(/\.$/, '')})`)
    expect(status('f1')?.statusId).toBe(S.duty1)
  })

  it('Fjern status med forhåndsvisning', async () => {
    const start = medEntries(makeState(), { personId: 'f1', date: TUE, statusId: S.homeOffice }, { personId: 'f1', date: WED, statusId: S.research })
    visFlervalg(start, [
      { personId: 'f1', date: TUE },
      { personId: 'f1', date: WED },
      { personId: 'f2', date: TUE },
    ])
    await userEvent.click(screen.getByRole('button', { name: 'Fjern status' }))
    const forhand = screen.getByRole('dialog', { name: 'Før lagring' })
    expect(forhand.textContent).toContain('Fjern 2 statuser')
    expect(forhand.textContent).toContain('Forsvinner: Hjemmekontor (Kari, 24. nov), Forskning (Kari, 25. nov)')
    await userEvent.click(within(forhand).getByRole('button', { name: 'Fjern' }))
    expect(naa().entries).toEqual([])
    expect(fake.lagret).toEqual(['Status fjernet fra 2 celler'])
  })

  it('en kollega bruker det bare på egne celler: vaktene er ikke valg, og de andre hoppes over med årsak', async () => {
    const start = medEntries(makeState(), { personId: 'f1', date: WED, statusId: S.duty2 })
    visFlervalg(
      start,
      [
        { personId: 'f1', date: TUE },
        { personId: 'f1', date: WED },
        { personId: 'f1', date: MON },
        { personId: 'f2', date: TUE },
      ],
      'reader',
      'f1',
    )
    await userEvent.click(screen.getByRole('button', { name: 'Sett status' }))
    expect(harValg('Vakt 1')).toBe(false)
    await userEvent.click(valg('Ferie'))
    const forhand = screen.getByRole('dialog', { name: 'Før lagring' })
    expect(forhand.textContent).toContain('Ferie på 1 av 4')
    expect(forhand.textContent).toContain('Kari, 25. nov (Du har en publisert vakt denne dagen')
    expect(forhand.textContent).toContain('Kari, 23. nov (Tidligere dager rettes av vaktplanansvarlig)')
    expect(forhand.textContent).toContain('Ola, 24. nov (Du kan bare endre dine egne statuser)')
    await userEvent.click(within(forhand).getByRole('button', { name: 'Sett Ferie' }))
    expect(status('f1')?.statusId).toBe(S.vacation)
    expect(status('f1', WED)?.statusId).toBe(S.duty2)
    expect(status('f2')).toBeUndefined()
  })
})

describe('flervalget med perioder (#900, A-PER-12)', () => {
  const THU = addDays(TUE, 2)
  const FRI = addDays(TUE, 3)
  const ref = { medarbeider: 'f1', status: S.duty1, fra: WED, til: FRI }
  /** Vakt 1 onsdag–fredag for Kari, i cellelaget, og forløpet den gir. */
  function visPeriode(valgte: string[]) {
    const start = medEntries(makeState(), ...[WED, THU, FRI].map((date) => ({ personId: 'f1', date, statusId: S.duty1 })))
    const sendt: Periodeoperasjon[] = []
    fake.flyt = {
      apnePeriodeendring: (op: Periodeoperasjon) => (sendt.push(op), Promise.resolve('lagret')),
      opptatt: false,
      forhandsvis: (op: Periodeoperasjon) => planleggPeriode({ state: naa(), role: 'planner', meg: null, today: TUE, serier: [], revisjon: () => 1 }, op, {}),
      serier: [],
    }
    const tom = vi.fn()
    const forlop = (personId: string, dag: string) => (personId === 'f1' && dag >= WED && dag <= FRI ? { status: S.duty1, fra: WED, til: FRI, apen: false } : undefined)
    render(
      <Fake start={start} role="planner" meg={null}>
        <Flervalgslinje valgte={valgte.map((date) => ({ personId: 'f1', date }))} tom={tom} avslutt={() => {}} forlop={forlop as never} vises={() => true} />
      </Fake>,
    )
    return { sendt, tom }
  }

  it('en hel periode er én status: «1 valgt (3 dager)» og «Fjern 1 status?» med perioden', async () => {
    const { sendt, tom } = visPeriode([WED, THU, FRI])
    const linje = screen.getByRole('region', { name: 'Flervalg' })
    expect(within(linje).getByText(/^1 valgt/).textContent).toBe('1 valgt (3 dager)')
    await userEvent.click(within(linje).getByRole('button', { name: 'Fjern status' }))
    const forhand = screen.getByRole('dialog', { name: 'Før lagring' })
    expect(forhand.textContent).toContain('Fjern 1 status?')
    expect(forhand.querySelector('[data-del="hel"]')!.textContent).toMatch(/^Vakt 1, .+ \(3 dager\)$/)
    expect(forhand.textContent).toContain('blir udekket')
    await userEvent.click(within(forhand).getByRole('button', { name: 'Fjern' }))
    expect(sendt).toEqual([{ art: 'flere', operasjoner: [{ art: 'fjern', periode: ref, fra: WED }] }])
    await vi.waitFor(() => expect(tom).toHaveBeenCalled())
  })

  it('en delvis valgt periode fjerner bare de valgte dagene, med mindre «Hele perioden» velges', async () => {
    const { sendt } = visPeriode([WED, THU])
    await userEvent.click(screen.getByRole('button', { name: 'Fjern status' }))
    const forhand = screen.getByRole('dialog', { name: 'Før lagring' })
    const del = forhand.querySelector('[data-del="delvis"]')!
    expect(del.textContent).toContain('2 av 3 dager valgt')
    await userEvent.click(within(forhand).getByRole('button', { name: 'Fjern' }))
    expect(sendt.at(-1)).toEqual({ art: 'flere', operasjoner: [{ art: 'fjern', periode: ref, fra: WED, til: THU }] })
    await userEvent.click(screen.getByRole('button', { name: 'Fjern status' }))
    const igjen = screen.getByRole('dialog', { name: 'Før lagring' })
    fireEvent.change(within(igjen).getByRole('slider', { name: /Hva som fjernes/ }), { target: { value: '1' } })
    expect(igjen.textContent).toContain('Hele perioden fjernes')
    await userEvent.click(within(igjen).getByRole('button', { name: 'Fjern' }))
    expect(sendt.at(-1)).toEqual({ art: 'flere', operasjoner: [{ art: 'fjern', periode: ref, fra: WED }] })
  })

  it('Sett status på en hel periode gir hele perioden den nye statusen som én operasjon', async () => {
    const { sendt } = visPeriode([WED, THU, FRI])
    await userEvent.click(screen.getByRole('button', { name: 'Sett status' }))
    await userEvent.click(valg('Vakt 2'))
    const forhand = screen.getByRole('dialog', { name: 'Før lagring' })
    expect(forhand.textContent).toContain('Vakt 2 på 1 periode?')
    await userEvent.click(within(forhand).getByRole('button', { name: 'Sett Vakt 2' }))
    expect(sendt).toEqual([{ art: 'flere', operasjoner: [{ art: 'kanter', periode: ref, fra: WED, til: FRI, status: S.duty2 }] }])
  })
})

describe('Møte og «Kan du ha vakt denne dagen?» (#878)', () => {
  const sporsmal = () => screen.queryByRole('slider', { name: 'Kan du ha vakt denne dagen?' })

  it('står én gang blant valgene; bryteren står på Nei, og et nytt svar er et statusbytte som kan angres', async () => {
    visBoble(makeState())
    expect(screen.getAllByRole('button', { name: 'Møte' })).toHaveLength(1)
    expect(sporsmal()).toBeNull()
    await userEvent.click(valg('Møte'))
    expect(status('f1')?.statusId).toBe(S.meeting)
    expect(valg('Møte').getAttribute('aria-pressed')).toBe('true')
    // Fra «Ja» til «Nei», og «Nei» står.
    expect(sporsmal()?.getAttribute('aria-valuetext')).toBe('Nei')
    expect(screen.getByText('Ja')).toBeTruthy()
    expect(screen.getByText('Bare vakt 2')).toBeTruthy()

    // Valgene står fra venstre: Ja (0), Bare vakt 2 (1), Nei (2).
    fireEvent.change(sporsmal()!, { target: { value: '1' } })
    expect(status('f1')?.statusId).toBe(S.meetingDuty2)
    expect(sporsmal()?.getAttribute('aria-valuetext')).toBe('Bare vakt 2')
    // Statusen står fortsatt som valgt, og bare én gang.
    expect(valg('Møte').getAttribute('aria-pressed')).toBe('true')
    expect(screen.getAllByRole('button', { name: 'Møte' })).toHaveLength(1)
    fireEvent.change(sporsmal()!, { target: { value: '0' } })
    expect(status('f1')?.statusId).toBe(S.meetingDuty)
    expect(fake.lagret).toEqual([
      'Møte for Kari Prøvesen, 24. nov',
      'Møte, kan ha vakt: Bare vakt 2, for Kari Prøvesen, 24. nov',
      'Møte, kan ha vakt: Ja, for Kari Prøvesen, 24. nov',
    ])
    fake.angre()
    expect(status('f1')?.statusId).toBe(S.meetingDuty2)
    // Et nytt klikk på Møte fjerner den, uansett svar.
    await userEvent.click(valg('Møte'))
    expect(status('f1')).toBeUndefined()
  })

  it('en kollega kan svare for seg selv, og andre ser svaret til lesing', async () => {
    const start = medEntries(makeState(), { personId: 'f2', date: TUE, statusId: S.meetingDuty2, time: { start: 720, end: 840 } })
    visBoble(start, { role: 'reader', meg: 'f2', personId: 'f2' })
    expect(sporsmal()?.getAttribute('aria-valuetext')).toBe('Bare vakt 2')
    cleanup()
    visBoble(start, { role: 'reader', meg: 'f1', personId: 'f2' })
    expect(sporsmal()).toBeNull()
    expect(screen.getByText('Kan ha vakt: Bare vakt 2 · Kl. 12:00–14:00')).toBeTruthy()
  })

  it('en vakt planleggeren setter over møtet, får møtet i merknaden', async () => {
    visBoble(medEntries(makeState(), { personId: 'f1', date: TUE, statusId: S.meeting, time: { start: 720, end: 840 } }))
    await userEvent.click(valg('Vakt 1'))
    expect(status('f1')).toMatchObject({ statusId: S.duty1, note: 'Møte 12:00–14:00' })
    expect(status('f1')?.time).toBeUndefined()
  })
})

describe('hvem som la inn statusen (#955)', () => {
  const OPPHAV = 'Hvem la inn statusen?'
  const medStatus = () => medEntries(makeState(), { personId: 'f1', date: TUE, statusId: S.homeOffice })

  it('vises for planleggeren og medarbeideren selv, ikke for en annen kollega eller uten status', () => {
    visBoble(medStatus())
    expect(screen.getByRole('button', { name: OPPHAV })).toBeTruthy()
    cleanup()
    visBoble(medStatus(), { role: 'reader', meg: 'f1' })
    expect(screen.getByRole('button', { name: OPPHAV })).toBeTruthy()
    cleanup()
    visBoble(medStatus(), { role: 'reader', meg: 'f2' })
    expect(screen.queryByRole('button', { name: OPPHAV })).toBeNull()
    cleanup()
    visBoble(makeState())
    expect(screen.queryByRole('button', { name: OPPHAV })).toBeNull()
  })

  it('henter opplysningene først når knappen brukes, og sier hvem og når', async () => {
    fake.opphavsvar = {
      lagtInn: { kl: '2026-03-02T08:15:00Z', slag: 'egen', medarbeider: 'f1' },
      endret: { kl: '2026-03-03T13:40:00Z', slag: 'planlegger', medarbeider: 'f2', rolle: 'planner' },
    }
    visBoble(medStatus(), { role: 'reader', meg: 'f1' })
    expect(fake.opphav).toEqual([])
    const knapp = screen.getByRole('button', { name: OPPHAV })
    await act(async () => fireEvent.click(knapp))
    expect(fake.opphav).toEqual([`test f1 ${TUE}`])
    const beskrivelse = document.getElementById(knapp.getAttribute('aria-describedby')!)!
    expect(beskrivelse.textContent).toContain('Lagt innAv deg')
    expect(beskrivelse.textContent).toContain('Sist endretAv Ola Testmann (vaktplanansvarlig)')
    // Et nytt klikk henter ikke på nytt så lenge statusen er den samme.
    await act(async () => fireEvent.click(knapp))
    expect(fake.opphav).toHaveLength(1)
    // En ny henting av kalenderen med samme revisjon henter ikke på nytt.
    await act(async () => fake.utenfra({ ...naa(), entries: naa().entries.map((e) => ({ ...e })) }))
    expect(fake.opphav).toHaveLength(1)
    // Mens en endring lagres, hentes ingenting (loggen ville vist den forrige); når databasen har bekreftet den, med en gang.
    const id = naa().entries.find((e) => e.personId === 'f1')!.id
    fake.revisjoner.set(id, null)
    await act(async () => fake.utenfra({ ...naa(), entries: naa().entries.map((e) => (e.id === id ? { ...e, note: 'Ny merknad' } : e)) }))
    expect(fake.opphav).toHaveLength(1)
    expect(beskrivelse.textContent).toBe('Endringen lagres …')
    fake.revisjoner.set(id, 2)
    await act(async () => fake.utenfra({ ...naa(), entries: naa().entries.map((e) => ({ ...e })) }))
    expect(fake.opphav).toHaveLength(2)
    expect(beskrivelse.textContent).toContain('Lagt innAv deg')
  })

  it('vises ikke for en celle i kladden, som ennå ikke har noen historie', () => {
    const state = medStatus()
    fake.kladdIder = new Set(state.entries.filter((e) => e.personId === 'f1').map((e) => e.id))
    visBoble(state)
    expect(screen.queryByRole('button', { name: OPPHAV })).toBeNull()
  })
})

describe('flere statuser samme dag i boblen (#1028)', () => {
  /** Katalogen med kombinasjonene for OUS Klinisk farmakologi. */
  const kombinert = (...entries: Omit<CalendarEntry, 'id' | 'ruleVersion'>[]) => {
    const s = makeState()
    return medEntries({ ...s, rules: withCombinations(s.rules) }, ...entries)
  }
  const dagens = () => entriesAt(naa(), 'f1', TUE).map((e) => e.statusId)
  const registreringer = () => screen.queryByRole('group', { name: 'Statusene denne dagen' })
  const valgtRegistrering = () => within(registreringer()!).getAllByRole('button').find((b) => b.getAttribute('aria-pressed') === 'true')?.textContent

  it('uten kombinasjoner i oppsettet er boblen som før: ingen statuser å velge mellom og ingen «Legg til status»', () => {
    visBoble(medEntries(makeState(), { personId: 'f1', date: TUE, statusId: S.homeOffice }))
    expect(registreringer()).toBeNull()
    expect(harValg('Legg til status')).toBe(false)
  })

  it('«Legg til status» viser bare statusene som kan stå sammen med dagens, og legger den nye ved siden av', async () => {
    visBoble(kombinert({ personId: 'f1', date: TUE, statusId: S.homeOffice }))
    expect(valgtRegistrering()).toBe('Hjemmekontor')
    await userEvent.click(valg('Legg til status'))
    expect(harValg('Ferie')).toBe(false)
    expect(harValg('Vakt 1')).toBe(false)
    expect(['Forskning', 'Undervisning', 'Møte'].every(harValg)).toBe(true)
    await userEvent.click(valg('Møte'))
    expect(dagens()).toEqual([S.homeOffice, S.meeting])
    expect(fake.lagret).toEqual(['Møte for Kari Prøvesen, 24. nov'])
    // Boblen gjelder nå den nye, så merknaden og klokkeslettet gjelder den.
    expect(valgtRegistrering()).toBe('Møte')
  })

  it('den nye statusen står valgt også når databasen har gitt den en annen ID enn den lokale (#1107)', async () => {
    visBoble(kombinert({ personId: 'f1', date: TUE, statusId: S.research }))
    await userEvent.click(valg('Legg til status'))
    await userEvent.click(valg('Møte'))
    expect(valgtRegistrering()).toBe('Møte')
    // Svaret fra databasen: de samme registreringene som nye objekter, og møtet med databasens ID.
    await act(async () => fake.utenfra({ ...naa(), entries: naa().entries.map((e) => (e.statusId === S.meeting ? { ...e, id: 'fra-databasen' } : { ...e })) }))
    expect(dagens()).toEqual([S.research, S.meeting])
    expect(valgtRegistrering()).toBe('Møte')
    // Det som gjøres rett etterpå, gjelder møtet, ikke forskningen.
    await userEvent.click(within(screen.getByRole('toolbar', { name: 'Verktøy' })).getByRole('button', { name: 'Slett' }))
    expect(dagens()).toEqual([S.research])
  })

  it('registreringen en endring ga, er den nye, også når en annen samme dag er skrevet på nytt (#1107)', () => {
    const for_ = kombinert({ personId: 'f1', date: TUE, statusId: S.research }, { personId: 'f2', date: TUE, statusId: S.homeOffice })
    const forskning = for_.entries.find((e) => e.statusId === S.research)!
    const mote: CalendarEntry = { id: 'ny', personId: 'f1', date: TUE, statusId: S.meeting, ruleVersion: forskning.ruleVersion }
    const celle = { personId: 'f1', date: TUE }
    // Forskningen er et nytt objekt med det samme innholdet, og står foran møtet.
    const etter = { ...for_, entries: [...for_.entries.map((e) => ({ ...e })), mote] }
    expect(nyRegistrering(for_, etter, celle)?.id).toBe('ny')
    // Uten en ny registrering: den som er endret (samme status med ny merknad beholder ID-en).
    const endret = { ...for_, entries: for_.entries.map((e) => (e === forskning ? { ...e, note: 'Lab' } : e)) }
    expect(nyRegistrering(for_, endret, celle)?.id).toBe(forskning.id)
    expect(nyRegistrering(for_, for_, celle)).toBeUndefined()
    // Valget følger statusen når ID-en er byttet, og faller ellers tilbake til hovedstatusen.
    const lagret = { ...etter, entries: etter.entries.map((e) => (e.id === 'ny' ? { ...e, id: 'fra-databasen' } : e)) }
    expect(valgt(lagret, 'f1', TUE, 'ny', mote)?.id).toBe('fra-databasen')
    expect(valgt(lagret, 'f1', TUE, 'ny')?.statusId).toBe(S.research)
    expect(valgt(lagret, 'f1', TUE, undefined, mote)?.statusId).toBe(S.research)
    expect(valgt(lagret, 'f1', TUE, LEGG_TIL, mote)).toBeUndefined()
  })

  it('en trykket status redigeres og slettes for seg; de andre står', async () => {
    const start = kombinert({ personId: 'f1', date: TUE, statusId: S.homeOffice, note: 'Hjemme' }, { personId: 'f1', date: TUE, statusId: S.meeting, note: 'Rom 1' })
    const mote = start.entries.find((e) => e.statusId === S.meeting)!
    visBoble(start, { oppforing: mote.id })
    expect(valgtRegistrering()).toBe('Møte')
    expect((screen.getByRole('textbox', { name: 'Merknad' }) as HTMLTextAreaElement).value).toBe('Rom 1')
    await userEvent.click(within(screen.getByRole('toolbar', { name: 'Verktøy' })).getByRole('button', { name: 'Slett' }))
    expect(dagens()).toEqual([S.homeOffice])
    expect(status('f1')?.note).toBe('Hjemme')
  })

  it('et bytte som ikke kan stå sammen med de andre, sier hva som fjernes, og fjerner ingenting før et ja', async () => {
    visBoble(kombinert({ personId: 'f1', date: TUE, statusId: S.homeOffice }, { personId: 'f1', date: TUE, statusId: S.meeting, time: { start: 600, end: 660 } }))
    await userEvent.click(valg('Ferie'))
    expect(screen.getByText('Ferie kan ikke stå sammen med en annen status denne dagen.')).toBeTruthy()
    expect(screen.getByText(/Møte/, { selector: '.statusboble__folger li' }).textContent).toBe('Møte · Kl. 10:00–11:00')
    await userEvent.click(valg('Avbryt'))
    expect(dagens()).toEqual([S.homeOffice, S.meeting])
    expect(fake.lagret).toEqual([])
    await userEvent.click(valg('Ferie'))
    await userEvent.click(valg('Bytt ferie'))
    expect(dagens()).toEqual([S.vacation])
    expect(fake.lagret).toEqual(['Hjemmekontor byttet til Ferie for Kari Prøvesen, 24. nov'])
  })

  it('overtakelsen av en vakt nevner alle statusene som fjernes, og et uttrykkelig «Nei» ved siden av en vakt avvises', async () => {
    const start = kombinert({ personId: 'f1', date: TUE, statusId: S.homeOffice }, { personId: 'f1', date: TUE, statusId: S.research }, { personId: 'f4', date: TUE, statusId: S.duty1 })
    visBoble(start)
    await userEvent.click(valg('Vakt 1'))
    expect(screen.getByText(/mister Hjemmekontor og Forskning\./)).toBeTruthy()
    await userEvent.click(valg('Overta vakten'))
    expect(dagens()).toEqual([S.duty1])
    cleanup()
    // Møtet ved siden av vakten har svaret «Ja»; «Nei» godtar ikke vakten og lagres ikke.
    const s2 = kombinert({ personId: 'f1', date: TUE, statusId: S.duty1 }, { personId: 'f1', date: TUE, statusId: S.meetingDuty })
    visBoble(s2, { oppforing: s2.entries.find((e) => e.statusId === S.meetingDuty)!.id })
    // Valgene står fra venstre: Ja (0), Bare vakt 2 (1), Nei (2).
    fireEvent.change(screen.getByRole('slider', { name: 'Kan du ha vakt denne dagen?' }), { target: { value: '2' } })
    expect(screen.getByText(/Vakt 1 står denne dagen, og svaret godtar den ikke\./)).toBeTruthy()
    expect(dagens()).toEqual([S.duty1, S.meetingDuty])
  })

  it('en kollega kan legge til et møte på en dag med egen vakt, men ikke endre vakten', async () => {
    visBoble(kombinert({ personId: 'f1', date: TUE, statusId: S.duty1 }), { role: 'reader', meg: 'f1' })
    expect(valgtRegistrering()).toBe('Vakt 1')
    expect(screen.getByText(OWN_BLOCK.duty)).toBeTruthy()
    await userEvent.click(valg('Legg til status'))
    expect(harValg('Hjemmekontor')).toBe(false)
    await userEvent.click(valg('Møte'))
    // Møtet ved siden av vakten sier at vakten er i orden («Ja»).
    expect(dagens()).toEqual([S.duty1, S.meetingDuty])
  })
})

describe('laget en vakt hører til, i boblens hode (#1111)', () => {
  const medVakt = (publisertTil: string) => medEntries({ ...makeState(), publishedThrough: publisertTil }, { personId: 'f1', date: WED, statusId: S.duty1 })
  const merke = () => document.querySelector('.statusboble__lag')?.textContent ?? null

  it('en publisert vakt sier at endringer gjelder med en gang', () => {
    visBoble(medVakt(WED), { dag: WED })
    expect(merke()).toBe('Publisert vakt: endringer gjelder med en gang')
  })

  it('en vakt fra kladden er merket som kladd', () => {
    fake.kladdIder = new Set(['t0'])
    visBoble(medVakt(TUE), { dag: WED })
    expect(merke()).toBe('Kladd, ikke publisert')
    expect(document.querySelector('.statusboble__lag')!.getAttribute('data-lag')).toBe('kladd')
  })

  it('en gjeldende vakt på en dag som ikke er publisert, sier at vaktendringer legges i kladden, og at en annen status gjelder med en gang', () => {
    visBoble(medVakt(TUE), { dag: WED })
    // Kladden tar bare imot vakter (`fordelEndring`): merket lover ikke at Borte eller Ferie venter på publisering.
    expect(merke()).toBe('Gjeldende vakt: vaktendringer legges i kladden, bytte til en annen status gjelder med en gang')
  })

  it('andre statuser, passerte dager og de som ikke redigerer kalenderen, har ikke noe merke', () => {
    visBoble(medEntries({ ...makeState(), publishedThrough: WED }, { personId: 'f1', date: WED, statusId: S.away }), { dag: WED })
    expect(merke()).toBeNull()
    cleanup()
    visBoble(medEntries({ ...makeState(), publishedThrough: WED }, { personId: 'f1', date: MON, statusId: S.duty1 }), { dag: MON })
    expect(merke()).toBeNull()
    cleanup()
    visBoble(medVakt(WED), { dag: WED, role: 'reader', meg: 'f1' })
    expect(merke()).toBeNull()
  })
})
