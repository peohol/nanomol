// @vitest-environment jsdom
/**
 * Flyttingen i kalenderen med tastatur, klikk og mus (A-FLY-01, A-FLY-02,
 * A-FLY-06, A-FLY-08, A-UX-04), over en liten syntetisk tabell med de samme
 * data-attributtene som visningene setter (`cellehandlinger.ts`). Kalenderens
 * data er erstattet med en syntetisk tilstand; `commit` og `notify` er spioner.
 * Bare syntetiske medarbeidere (fixtures.ts).
 */
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { STATUS_IDS as S } from '@delt/personal/catalog'
import { OWN_BLOCK } from '@delt/personal/own'
import { updateDetails } from '@delt/personal/commands'
import { entryAt } from '@delt/personal/rules'
import type { PlannerState, Role } from '@delt/personal/types'
import { added, d, makeState } from './fixtures'
import { celle, Rutenett } from './flyttrutenett'

const k = vi.hoisted(() => ({ verdi: null as unknown as Record<string, unknown> }))
vi.mock('../../personal/kalender/Kalenderdata', () => ({ useKalender: () => k.verdi }))

const { FlyttProvider } = await import('../../personal/kalender/flytting/Flytting')
const { kildeFra, malFra } = await import('../../personal/kalender/flytting/flytt')
type Periodeflyttkilde = import('../../personal/kalender/flytting/flytt').Periodeflyttkilde

const TODAY = '2026-11-24'
const MON = '2026-11-30'
const THU = '2026-12-03'

let commit: ReturnType<typeof vi.fn>
let notify: ReturnType<typeof vi.fn>

function kalender(state: PlannerState, role: Role = 'planner', meg: string | null = null) {
  commit = vi.fn(async () => true)
  notify = vi.fn()
  k.verdi = { state, role, today: TODAY, meg, commit, notify }
}

const apnet = vi.fn()

function vis(
  state: PlannerState,
  folk: string[],
  datoer: string[],
  role: Role = 'planner',
  meg: string | null = null,
  ekstra: Pick<Parameters<typeof Rutenett>[0], 'pille' | 'perioder'> = {},
) {
  kalender(state, role, meg)
  const tre = (s: PlannerState) => (
    <FlyttProvider>
      <Rutenett state={s} folk={folk} datoer={datoer} onApne={apnet} {...ekstra} />
    </FlyttProvider>
  )
  const r = render(tre(state))
  /** Kalenderen endres utenfra, som når sanntid eller en annen lagring henter den på nytt. */
  const endret = (s: PlannerState) => {
    k.verdi = { ...k.verdi, state: s }
    r.rerender(tre(s))
  }
  return { ...r, endret }
}

const velgerMal = () => document.documentElement.hasAttribute('data-velger-mal')

/** A-UX-04: Kari (f1) Vakt 1 mandag, Per (f4) Vakt 1 torsdag, hver med sin merknad. */
function fasit(): PlannerState {
  const s = added(makeState(), d('f1', MON, S.duty1, { note: 'Merknad A' }))
  return added(s, d('f4', THU, S.duty1, { note: 'Merknad B' }))
}

beforeEach(() => apnet.mockClear())
afterEach(() => cleanup())

describe('«Flytt» begynner i cellen statusen står i (#923)', () => {
  it('også når dagen står i en pille og ikke kan dras for seg: ikke den første cellen i visningen', async () => {
    const s = added(makeState(), d('f3', THU, S.homeOffice))
    const e = s.entries[0]!
    vis(s, ['f1', 'f3'], [MON, '2026-12-01', '2026-12-02', THU], 'planner', null, { pille: [e.id] })
    const u = userEvent.setup()
    await u.click(screen.getByText(`Flytt f3 ${THU}`))
    expect(celle('f3', THU).hasAttribute('data-tastmal')).toBe(true)
    expect(celle('f1', MON).hasAttribute('data-tastmal')).toBe(false)
  })

  it('med mus følger målet pekeren først når musen flyttes, ikke når boblen lukkes over en annen celle', async () => {
    const s = added(makeState(), d('f3', THU, S.homeOffice))
    vis(s, ['f1', 'f3'], [MON, THU])
    await userEvent.setup().click(screen.getByText(`Flytt f3 ${THU}`))
    const mus = (type: string, el: Element, x: number, y: number) => {
      const e = new MouseEvent(type, { bubbles: true, clientX: x, clientY: y })
      Object.defineProperty(e, 'pointerType', { value: 'mouse' })
      act(() => {
        el.dispatchEvent(e)
      })
    }
    // Nettleseren melder cellen som nå ligger under en musepeker som står stille.
    mus('pointerover', celle('f1', MON), 50, 50)
    mus('pointermove', celle('f1', MON), 50, 50)
    mus('pointermove', celle('f1', MON), 51, 50)
    expect(celle('f3', THU).hasAttribute('data-tastmal')).toBe(true)
    // Musen flyttes: målet følger pekeren.
    mus('pointermove', celle('f1', MON), 60, 52)
    expect(celle('f1', MON).hasAttribute('data-tastmal')).toBe(true)
    mus('pointerover', celle('f3', THU), 200, 52)
    expect(celle('f3', THU).hasAttribute('data-tastmal')).toBe(true)
  })
})

describe('en hel periode fra statusboblen i «Periode» (#923)', () => {
  const TUE = '2026-12-01'
  const WED = '2026-12-02'
  const FRI = '2026-12-04'
  /** Ferie for Siri (f3) tirsdag–onsdag, åpnet onsdag: målet er der tirsdag (første dag, #926) havner, og onsdag følger. */
  function periode(): Periodeflyttkilde & { flytt: ReturnType<typeof vi.fn> } {
    const flytt = vi.fn()
    return {
      kind: 'periode',
      personId: 'f3',
      grep: TUE,
      apnet: WED,
      navn: 'Ferie 1.–2. des.',
      vurder: (mal) => (mal === TUE ? null : mal < TUE ? { grunn: 'Perioden kan ikke begynne før i dag.' } : { fra: mal, til: dagFor(mal, 1) }),
      flytt,
    }
  }
  const dagFor = (dag: string, n: number) => new Date(Date.parse(`${dag}T12:00:00Z`) + n * 864e5).toISOString().slice(0, 10)

  it('begynner i periodens første dag, markerer hele den nye plasseringen og flytter med målet', async () => {
    const p = periode()
    vis(makeState(), ['f1', 'f3'], [MON, TUE, WED, THU, FRI], 'planner', null, { perioder: [p] })
    const u = userEvent.setup()
    await u.click(screen.getByText(`Flytt perioden f3 ${TUE}`))
    expect(celle('f3', TUE).hasAttribute('data-tastmal')).toBe(true)
    expect(screen.getByRole('region', { name: 'Flytting' }).textContent).toContain('Velg hvor Ferie 1.–2. des. for')

    await u.keyboard('{ArrowRight}{ArrowRight}')
    expect(celle('f3', THU).getAttribute('data-slippmal')).toBe('ok')
    expect(celle('f3', THU).hasAttribute('data-periodemal')).toBe(true)
    expect(celle('f3', FRI).hasAttribute('data-periodemal')).toBe(true)
    expect(celle('f3', WED).hasAttribute('data-periodemal')).toBe(false)
    expect(celle('f1', FRI).hasAttribute('data-periodemal')).toBe(false)

    await u.keyboard('{Enter}')
    expect(p.flytt).toHaveBeenCalledWith(THU)
    // Bare gjennom periodeflyten: ingen endring av én dag.
    expect(commit).not.toHaveBeenCalled()
    expect(velgerMal()).toBe(false)
    expect(document.querySelector('[data-periodemal], [data-slippmal]')).toBeNull()
  })

  it('vises ikke den første dagen, begynner flyttingen i dagen som er åpnet (#926)', async () => {
    const p = periode()
    vis(makeState(), ['f1', 'f3'], [WED, THU, FRI], 'planner', null, { perioder: [p] })
    await userEvent.setup().click(screen.getByText(`Flytt perioden f3 ${TUE}`))
    expect(celle('f3', WED).hasAttribute('data-tastmal')).toBe(true)
    expect(celle('f1', WED).hasAttribute('data-tastmal')).toBe(false)
  })

  it('negativt: en annen medarbeiders rad og en start før i dag er ikke mulig, og flyttingen står', async () => {
    const p = periode()
    vis(makeState(), ['f1', 'f3'], [MON, TUE, WED], 'planner', null, { perioder: [p] })
    const u = userEvent.setup()
    await u.click(screen.getByText(`Flytt perioden f3 ${TUE}`))
    await u.keyboard('{ArrowUp}')
    expect(celle('f1', TUE).getAttribute('data-slippmal')).toBe('nei')
    expect(document.querySelector<HTMLElement>('.slippboble')!.textContent).toContain('Perioden flyttes bare i datoene')
    await u.keyboard('{Enter}')
    await u.keyboard('{ArrowDown}{ArrowLeft}')
    expect(celle('f3', MON).getAttribute('data-slippmal')).toBe('nei')
    await u.click(celle('f3', MON))
    expect(p.flytt).not.toHaveBeenCalled()
    expect(notify).toHaveBeenCalledWith('Perioden kan ikke begynne før i dag.', 'error')
    expect(velgerMal()).toBe(true)
  })

  it('Escape avbryter uten endring', async () => {
    const p = periode()
    vis(makeState(), ['f3'], [TUE, WED, THU], 'planner', null, { perioder: [p] })
    const u = userEvent.setup()
    await u.click(screen.getByText(`Flytt perioden f3 ${TUE}`))
    await u.keyboard('{ArrowRight}{Escape}')
    expect(p.flytt).not.toHaveBeenCalled()
    expect(velgerMal()).toBe(false)
    expect(document.querySelector('[data-periodemal]')).toBeNull()
  })
})

describe('tastaturet: «Flytt», piltaster, Enter og Escape (A-FLY-08)', () => {
  it('piltastene flytter målet, Enter slipper i en tom celle og lagrer én endring', async () => {
    const s = added(makeState(), d('f1', MON, S.homeOffice, { note: 'Rapport' }))
    vis(s, ['f1', 'f3'], [MON, THU])
    const u = userEvent.setup()
    await u.click(screen.getByText(`Flytt f1 ${MON}`))
    expect(velgerMal()).toBe(true)
    expect(celle('f1', MON).hasAttribute('data-tastmal')).toBe(true)
    // Samme sted markeres ikke.
    expect(celle('f1', MON).hasAttribute('data-slippmal')).toBe(false)
    expect(screen.getByRole('region', { name: 'Flytting' })).toBeTruthy()

    await u.keyboard('{ArrowRight}')
    expect(celle('f1', THU).getAttribute('data-slippmal')).toBe('ok')
    await u.keyboard('{ArrowDown}')
    expect(celle('f3', THU).getAttribute('data-slippmal')).toBe('ok')
    expect(celle('f1', THU).hasAttribute('data-slippmal')).toBe(false)
    await u.keyboard('{Enter}')

    expect(commit).toHaveBeenCalledTimes(1)
    const [label, etter] = commit.mock.calls[0] as [string, PlannerState]
    expect(label).toContain('flyttet')
    expect(entryAt(etter, 'f3', THU)).toMatchObject({ statusId: S.homeOffice, note: 'Rapport' })
    expect(entryAt(etter, 'f1', MON)).toBeUndefined()
    // En vanlig vellykket flytting gir ingen melding (A-FLY-06).
    expect(notify).not.toHaveBeenCalled()
    expect(velgerMal()).toBe(false)
  })

  it('Escape avbryter uten endring', async () => {
    const s = added(makeState(), d('f1', MON, S.homeOffice))
    vis(s, ['f1', 'f3'], [MON, THU])
    const u = userEvent.setup()
    await u.click(screen.getByText(`Flytt f1 ${MON}`))
    await u.keyboard('{ArrowRight}{Escape}')
    expect(velgerMal()).toBe(false)
    expect(document.querySelector('[data-slippmal], [data-tastmal]')).toBeNull()
    expect(commit).not.toHaveBeenCalled()
  })

  it('et mål som ikke er mulig, viser «Ikke mulig» og årsaken over målet, og Enter lagrer ingenting', async () => {
    // Siri (f3) er ikke kvalifisert for Vakt 1.
    const s = fasit()
    vis(s, ['f1', 'f3', 'f4'], [MON, THU])
    const u = userEvent.setup()
    await u.click(screen.getByText(`Flytt f1 ${MON}`))
    await u.keyboard('{ArrowDown}')
    expect(celle('f3', MON).getAttribute('data-slippmal')).toBe('nei')
    const boble = document.querySelector<HTMLElement>('.slippboble')!
    expect(boble.hidden).toBe(false)
    expect(boble.textContent).toMatch(/^Ikke mulig.+/)
    await u.keyboard('{Enter}')
    expect(commit).not.toHaveBeenCalled()
    // Flyttingen fortsetter, så et annet mål kan velges.
    expect(velgerMal()).toBe(true)
  })

  it('måneden: full vakttype gir valgboblen; piltastene går mellom valgene, Enter velger overtakelsen (A-UX-04)', async () => {
    const s = fasit()
    vis(s, ['f1', 'f4'], [MON, THU])
    const u = userEvent.setup()
    await u.click(screen.getByText(`Flytt f1 ${MON}`))
    await u.keyboard('{ArrowRight}')
    expect(celle('f1', THU).getAttribute('data-slippmal')).toBe('valg')
    await u.keyboard('{Enter}')
    const dialog = screen.getByRole('dialog')
    const knapper = within(dialog).getAllByRole('button')
    expect(knapper.map((b) => b.textContent)).toEqual(['Bytt vaktdager', 'Kari overtar vakten til PerNoen andre må overta vakten til Kari.', 'Avbryt'])
    expect(document.activeElement).toBe(knapper[0])
    await u.keyboard('{ArrowDown}')
    expect(document.activeElement).toBe(knapper[1])
    await u.keyboard('{Enter}')

    expect(commit).toHaveBeenCalledTimes(1)
    const [label, etter, , varsel] = commit.mock.calls[0] as [string, PlannerState, PlannerState, unknown]
    expect(label).toContain('overtok')
    expect(etter.entries.map((e) => [e.personId, e.date, e.note])).toEqual([['f1', THU, 'Merknad A']])
    // Udekket mandag varsles når flyttingen er lagret, og kan angres derfra.
    expect(varsel).toEqual({ tekst: expect.stringContaining('blir udekket'), tone: 'warning' })
    expect(notify).not.toHaveBeenCalled()
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('Bytt vaktdager: B mandag og A torsdag, med hver sin merknad (A-UX-04)', async () => {
    const s = fasit()
    vis(s, ['f1', 'f4'], [MON, THU])
    const u = userEvent.setup()
    await u.click(screen.getByText(`Flytt f1 ${MON}`))
    await u.keyboard('{ArrowRight}{Enter}')
    await u.keyboard('{Enter}')
    const [, etter] = commit.mock.calls[0] as [string, PlannerState]
    expect(entryAt(etter, 'f4', MON)).toMatchObject({ statusId: S.duty1, note: 'Merknad B' })
    expect(entryAt(etter, 'f1', THU)).toMatchObject({ statusId: S.duty1, note: 'Merknad A' })
    expect(etter.entries).toHaveLength(2)
  })

  it('Escape i valgboblen avbryter hele flyttingen uten endring', async () => {
    const s = fasit()
    vis(s, ['f1', 'f4'], [MON, THU])
    const u = userEvent.setup()
    await u.click(screen.getByText(`Flytt f1 ${MON}`))
    await u.keyboard('{ArrowRight}{Enter}')
    expect(screen.getByRole('dialog')).toBeTruthy()
    await u.keyboard('{Escape}')
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(velgerMal()).toBe(false)
    expect(commit).not.toHaveBeenCalled()
  })

  it('et klikk på et mål slipper der, og cellens egen handling kjøres ikke', async () => {
    const s = added(added(makeState(), d('f1', MON, S.homeOffice)), d('f3', THU, S.away))
    vis(s, ['f1', 'f3'], [MON, THU])
    const u = userEvent.setup()
    await u.click(screen.getByText(`Flytt f1 ${MON}`))
    await u.click(within(celle('f3', THU)).getByRole('button'))
    expect(apnet).not.toHaveBeenCalled()
    expect(
      within(screen.getByRole('dialog'))
        .getAllByRole('button')
        .map((b) => b.textContent?.split('Noen')[0]),
    ).toEqual(['Bytt statusene', 'Flytt og erstatt Borte', 'Avbryt'])
  })

  it('negativt: en kollega kan ikke begynne å flytte en annens status', async () => {
    const s = added(makeState(), d('f3', MON, S.homeOffice))
    vis(s, ['f1', 'f3'], [MON, THU], 'reader', 'f1')
    const u = userEvent.setup()
    await u.click(screen.getByText(`Flytt f3 ${MON}`))
    expect(velgerMal()).toBe(false)
    expect(notify).toHaveBeenCalledWith(OWN_BLOCK.other, 'error')
  })

  it('en kollega flytter en egen status til en egen dag, men ikke til en annens celle (A-NY-17, A-NY-18)', async () => {
    const s = added(makeState(), d('f1', MON, S.homeOffice))
    vis(s, ['f1', 'f3'], [MON, THU], 'reader', 'f1')
    const u = userEvent.setup()
    await u.click(screen.getByText(`Flytt f1 ${MON}`))
    await u.keyboard('{ArrowDown}')
    expect(celle('f3', MON).getAttribute('data-slippmal')).toBe('nei')
    expect(document.querySelector('.slippboble')?.textContent).toContain(OWN_BLOCK.other)
    await u.keyboard('{Enter}')
    expect(commit).not.toHaveBeenCalled()
    await u.keyboard('{ArrowUp}{ArrowRight}{Enter}')
    expect(commit).toHaveBeenCalledTimes(1)
    expect(entryAt(commit.mock.calls[0]![1] as PlannerState, 'f1', THU)?.statusId).toBe(S.homeOffice)
  })

  it('negativt: en kollega kan ikke flytte en egen vakt', async () => {
    const s = fasit()
    vis(s, ['f1', 'f4'], [MON, THU], 'reader', 'f1')
    const u = userEvent.setup()
    await u.click(screen.getByText(`Flytt f1 ${MON}`))
    expect(velgerMal()).toBe(false)
    expect(notify).toHaveBeenCalledWith(OWN_BLOCK.duty, 'error')
  })
})

describe('valgboblen når kalenderen endres mens den står åpen (A-FLY-02, A-FLY-04, A-NY-12)', () => {
  const ENDRET = 'Kalenderen er endret. Velg på nytt.'
  const TUE = '2026-12-01'

  /** Kari (f1) slipper Vakt 1 mandag på Per (f4) torsdag, og valgboblen åpnes. */
  async function aapen(s: PlannerState) {
    const r = vis(s, ['f1', 'f3', 'f4'], [MON, TUE, THU])
    const u = userEvent.setup()
    await u.click(screen.getByText(`Flytt f1 ${MON}`))
    await u.keyboard('{ArrowRight}{ArrowRight}{ArrowDown}{ArrowDown}{Enter}')
    expect(within(screen.getByRole('dialog')).queryByText(ENDRET)).toBeNull()
    return { ...r, u }
  }
  const merknad = (s: PlannerState, p: string, dag: string, note: string) => updateDetails(s, 'planner', entryAt(s, p, dag)!.id, { note }).state

  it('en ny merknad i målcellen gir valgene på nytt med beskjed; ingenting lagres før et nytt valg, og det bygger på den nye kalenderen', async () => {
    const s = fasit()
    const { endret, u } = await aapen(s)
    const naa = merknad(s, 'f4', THU, 'Merknad C')
    act(() => endret(naa))
    const dialog = screen.getByRole('dialog')
    expect(within(dialog).getByText(ENDRET)).toBeTruthy()
    expect(commit).not.toHaveBeenCalled()
    expect(document.querySelector('[role="status"]')?.textContent).toBe(ENDRET)

    await u.click(within(dialog).getByText('Bytt vaktdager'))
    expect(commit).toHaveBeenCalledTimes(1)
    const [, etter, grunnlag] = commit.mock.calls[0] as [string, PlannerState, PlannerState]
    // Bundet til kalenderen med den nye merknaden, som følger med til mandag.
    expect(grunnlag).toBe(naa)
    expect(entryAt(etter, 'f4', MON)).toMatchObject({ statusId: S.duty1, note: 'Merknad C' })
  })

  it('en endring av en annen celle lar boblen og grunnlaget stå: valget lagres fra kalenderen brukeren så', async () => {
    const s = fasit()
    const { endret, u } = await aapen(s)
    act(() => endret(added(s, d('f3', TUE, S.homeOffice))))
    const dialog = screen.getByRole('dialog')
    expect(within(dialog).queryByText(ENDRET)).toBeNull()
    await u.click(within(dialog).getByText('Bytt vaktdager'))
    expect(commit).toHaveBeenCalledTimes(1)
    // Grunnlaget er det valgene ble vist for; Kalenderdata sender da bare de to cellene som er endret fra det.
    expect(commit.mock.calls[0]![2]).toBe(s)
  })

  it('går flyttingen ikke lenger, lukkes boblen med årsaken, og ingenting lagres', async () => {
    const s = fasit()
    const { endret } = await aapen(s)
    // En annen fjerner Karis vakt mandag.
    act(() => endret(added(makeState(), d('f4', THU, S.duty1, { note: 'Merknad B' }))))
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(notify).toHaveBeenCalledWith(expect.stringMatching(/^Kalenderen er endret/), 'error')
    expect(commit).not.toHaveBeenCalled()
  })
})

describe('mus: klikk uten drag og dra og slipp (A-FLY-01, A-FLY-09)', () => {
  /** Pekerhendelser som jsdom ikke har: en musehendelse med pekerens felt. */
  function peker(type: string, el: Element, x: number, y: number, pointerType = 'mouse') {
    const e = new MouseEvent(type, { bubbles: true, cancelable: true, button: 0, clientX: x, clientY: y })
    Object.defineProperty(e, 'pointerId', { value: 1 })
    Object.defineProperty(e, 'pointerType', { value: pointerType })
    act(() => {
      el.dispatchEvent(e)
    })
  }
  let under: Element | null = null
  beforeEach(() => {
    under = null
    document.elementFromPoint = () => under
  })
  afterEach(() => {
    delete (document as { elementFromPoint?: unknown }).elementFromPoint
  })

  it('et klikk uten drag går videre til cellen og åpner boblen', () => {
    const s = added(makeState(), d('f1', MON, S.homeOffice))
    vis(s, ['f1', 'f3'], [MON, THU])
    const kilde = within(celle('f1', MON)).getByRole('button')
    peker('pointerdown', kilde, 100, 100)
    peker('pointermove', kilde, 102, 101)
    peker('pointerup', kilde, 102, 101)
    fireEvent.click(kilde)
    expect(apnet).toHaveBeenCalledTimes(1)
    expect(document.documentElement.hasAttribute('data-drar')).toBe(false)
    expect(commit).not.toHaveBeenCalled()
  })

  it('dra og slipp: data-drar mens det dras, målet under spissen brukes, og klikket etter slippet svelges', () => {
    const s = added(makeState(), d('f1', MON, S.homeOffice))
    vis(s, ['f1', 'f3'], [MON, THU])
    const kilde = within(celle('f1', MON)).getByRole('button')
    peker('pointerdown', kilde, 100, 100)
    under = celle('f3', THU)
    peker('pointermove', document.body, 300, 200)
    expect(document.documentElement.hasAttribute('data-drar')).toBe(true)
    expect(kilde.hasAttribute('data-flyttes')).toBe(true)
    expect(celle('f3', THU).getAttribute('data-slippmal')).toBe('ok')
    // Kortet er en kopi uten flyttingens attributter.
    expect(document.querySelector('.flyttkort [data-flytt]')).toBeNull()
    expect(document.querySelector('.flyttkort .flyttkort__innhold')).toBeTruthy()
    peker('pointerup', document.body, 300, 200)
    expect(document.documentElement.hasAttribute('data-drar')).toBe(false)
    expect(commit).toHaveBeenCalledTimes(1)
    expect(entryAt(commit.mock.calls[0]![1] as PlannerState, 'f3', THU)?.statusId).toBe(S.homeOffice)
    fireEvent.click(kilde)
    expect(apnet).not.toHaveBeenCalled()
  })

  it('berøring: et langt trykk uten bevegelse flytter ingenting, og en bevegelse før det er vanlig rulling', () => {
    vi.useFakeTimers()
    try {
      const s = added(makeState(), d('f1', MON, S.homeOffice))
      vis(s, ['f1', 'f3'], [MON, THU])
      const kilde = within(celle('f1', MON)).getByRole('button')
      // Fingeren flytter seg før det lange trykket: rulling, ingen drag.
      peker('pointerdown', kilde, 100, 100, 'touch')
      peker('pointermove', kilde, 100, 140, 'touch')
      act(() => void vi.advanceTimersByTime(500))
      expect(document.documentElement.hasAttribute('data-drar')).toBe(false)
      peker('pointerup', kilde, 100, 140, 'touch')
      // Langt trykk: draget begynner, men slippes fingeren uten bevegelse, skjer ingenting.
      under = celle('f3', THU)
      peker('pointerdown', kilde, 100, 100, 'touch')
      act(() => void vi.advanceTimersByTime(500))
      expect(document.documentElement.hasAttribute('data-drar')).toBe(true)
      peker('pointerup', kilde, 100, 100, 'touch')
      expect(document.documentElement.hasAttribute('data-drar')).toBe(false)
      expect(commit).not.toHaveBeenCalled()
      // Langt trykk og så bevegelse: slippes der spissen er.
      peker('pointerdown', kilde, 100, 100, 'touch')
      act(() => void vi.advanceTimersByTime(500))
      peker('pointermove', document.body, 300, 300, 'touch')
      peker('pointerup', document.body, 300, 300, 'touch')
      expect(commit).toHaveBeenCalledTimes(1)
    } finally {
      vi.useRealTimers()
    }
  })

  it('Escape under draget avbryter uten endring', () => {
    const s = added(makeState(), d('f1', MON, S.homeOffice))
    vis(s, ['f1', 'f3'], [MON, THU])
    const kilde = within(celle('f1', MON)).getByRole('button')
    peker('pointerdown', kilde, 100, 100)
    under = celle('f3', THU)
    peker('pointermove', document.body, 300, 200)
    fireEvent.keyDown(document.body, { key: 'Escape' })
    expect(document.documentElement.hasAttribute('data-drar')).toBe(false)
    expect(document.querySelector('[data-slippmal]')).toBeNull()
    peker('pointerup', document.body, 300, 200)
    expect(commit).not.toHaveBeenCalled()
  })

  it('Til stede kan dras fra en tom celle; på en status er det et uttrykkelig bytte', () => {
    const s = added(makeState(), d('f3', MON, S.homeOffice))
    vis(s, ['f1', 'f3'], [MON])
    peker('pointerdown', celle('f1', MON), 100, 100)
    under = within(celle('f3', MON)).getByRole('button')
    peker('pointermove', document.body, 100, 200)
    expect(document.querySelector('.flyttkort')?.textContent).toBe('Til stede')
    expect(celle('f3', MON).getAttribute('data-slippmal')).toBe('valg')
    peker('pointerup', document.body, 100, 200)
    const dialog = screen.getByRole('dialog', { name: 'Bytt med Til stede' })
    fireEvent.click(within(dialog).getByText('Bytt statusene'))
    const [, etter] = commit.mock.calls[0] as [string, PlannerState]
    expect(entryAt(etter, 'f1', MON)?.statusId).toBe(S.homeOffice)
    expect(entryAt(etter, 'f3', MON)).toBeUndefined()
  })
})

describe('kilden og målet leses bare fra data-attributtene', () => {
  it('status, Til stede (fra cellen eller «person|dato») og mål, aldri inne i en boble', () => {
    document.body.innerHTML = `
      <div data-mal-dato="${MON}" data-mal-person="f1" data-flytt-tom=""><i id="a"></i></div>
      <div data-mal-dato="${THU}"><span data-flytt="e1"><b id="b"></b></span></div>
      <span id="c" data-flytt-tom="f2|${THU}"></span>
      <div class="boble"><div data-mal-dato="${MON}" data-mal-person="f1"><span id="d" data-flytt="e2"></span></div></div>`
    const el = (id: string) => document.getElementById(id)
    expect(kildeFra(el('a'))?.kilde).toEqual({ kind: 'presence', cell: { personId: 'f1', date: MON } })
    expect(kildeFra(el('b'))?.kilde).toEqual({ kind: 'entry', entryId: 'e1' })
    expect(kildeFra(el('c'))?.kilde).toEqual({ kind: 'presence', cell: { personId: 'f2', date: THU } })
    expect(malFra(el('a'))?.target).toEqual({ personId: 'f1', date: MON })
    expect(malFra(el('b'))?.target).toEqual({ date: THU })
    expect(kildeFra(el('d'))).toBeNull()
    expect(malFra(el('d'))).toBeNull()
    document.body.innerHTML = ''
  })
})
