// @vitest-environment jsdom
/**
 * Kalenderens visninger med et annet syntetisk fagmiljø (K-KON-5, A-UX-06,
 * A-NY-13, A-NY-14): andre stillinger, andre visningsgrupper, andre
 * oppgaver med to personer per oppgave og dag, og en arbeidskalender der
 * helgen er arbeidsdager. Det samme grensesnittet viser alt fra oppsettet,
 * uten noe eget for fagmiljøet. Bare oppdiktede navn.
 */
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import type { CalendarEntry, IsoDate, PlannerState } from '@delt/personal/types'
import { createPostState, POST_IDS as P } from './annetFagmiljo'

const kal = vi.hoisted(() => ({ verdi: null as unknown }))
vi.mock('../../personal/kalender/Kalenderdata', () => ({ useKalender: () => kal.verdi, useKalenderbilde: () => kal.verdi }))

const { Ukevisning } = await import('../../personal/kalender/visninger/Ukevisning')
const { Dagvisning } = await import('../../personal/kalender/visninger/Dagvisning')
const { dekningFor, erHelg } = await import('../../personal/kalender/visning')
type Cellehandlinger = import('../../personal/kalender/cellehandlinger').Cellehandlinger

/** En lørdag: arbeidsdag i dette fagmiljøet. */
const LORDAG = '2026-12-05'
const UKA = '2026-11-30'

function oppsett() {
  const e = (id: string, personId: string, statusId: string): CalendarEntry => ({ id, personId, date: LORDAG, statusId, ruleVersion: 1 })
  const state: PlannerState = {
    ...createPostState(),
    publishedThrough: LORDAG,
    entries: [e('m1', 'q1', P.medication), e('m2', 'q4', P.medication), e('h1', 'q2', P.secondment), e('p1', 'q8', P.leave)],
  }
  kal.verdi = { state, role: 'planner', today: LORDAG, meg: null, fagmiljo: 'syntetisk-post', aktivPaa: () => true }
  const ctx: Cellehandlinger = {
    folk: state.people,
    alle: state.people,
    planlegger: true,
    bareLese: () => false,
    pluss: () => ({}),
    aapne: vi.fn(),
    slett: vi.fn(),
    fremhevet: () => true,
    valgte: [],
    flervalg: false,
    vises: (x: IsoDate) => !erHelg(state, x) || x === LORDAG,
    gaa: vi.fn(),
    dekning: (x: IsoDate) => dekningFor(state, x, LORDAG, true),
    aktivPaa: () => true,
    utenfor: () => 'Ikke registrert',
    venterad: () => false,
    forlop: () => undefined,
  }
  return { state, ctx }
}

beforeAll(() => {
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver
  Element.prototype.scrollIntoView ??= function () {}
  Element.prototype.scrollTo ??= function () {}
})

afterEach(() => cleanup())

describe('et annet fagmiljø i de samme visningene (K-KON-5)', () => {
  it('dagsvisningen bruker fagmiljøets grupper og stillinger', () => {
    const { ctx } = oppsett()
    const { unmount } = render(<Dagvisning dag={LORDAG} ctx={ctx} valg={{ kategori: 'tilstede', sortering: 'navn' }} endreValg={vi.fn()} />)
    const grupper = screen.getAllByRole('heading', { level: 3 }).map((h) => h.textContent ?? '')
    expect(grupper.map((g) => g.replace(/\s*\d+$/, ''))).toEqual(['På posten', 'Ute', 'Ikke på jobb'])
    expect(screen.getAllByText('Medisinansvar').length).toBeGreaterThanOrEqual(2)
    unmount()
    render(<Dagvisning dag={LORDAG} ctx={ctx} valg={{ kategori: 'stilling', sortering: 'navn' }} endreValg={vi.fn()} />)
    expect(screen.getAllByRole('heading', { level: 3 }).map((h) => (h.textContent ?? '').replace(/\s*\d+$/, ''))).toEqual([
      'Sykepleier',
      'Helsefagarbeider',
      'Student',
    ])
  })

  it('helgen er arbeidsdager, og dekningen regner to plasser per oppgave', () => {
    const { ctx, state } = oppsett()
    const d = dekningFor(state, LORDAG, LORDAG, true)
    const medisin = d.slots.find((s) => s.status.id === P.medication)!
    expect(medisin.required).toBe(2)
    expect(medisin.valid.map((e) => e.personId).sort()).toEqual(['q1', 'q4'])
    expect(medisin.missing).toBe(0)
    expect(d.udekket.map((u) => u.status.id)).toEqual([P.teamLead])
    render(<Ukevisning fra={UKA} ctx={ctx} />)
    // Lørdagen er en arbeidsdag: ingen celle der er merket som fridag.
    const lordag = document.querySelectorAll(`button[data-mal-dato="${LORDAG}"]`)
    expect(lordag.length).toBe(state.people.length)
    for (const c of lordag) expect(c.closest('td')?.className ?? '').not.toContain('fridag')
    // Oppgavene står med navnene fra oppsettet.
    expect(document.querySelector(`button[data-mal-person="q1"][data-mal-dato="${LORDAG}"]`)?.getAttribute('aria-label')).toContain('Medisinansvar')
  })
})
