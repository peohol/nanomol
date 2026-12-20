// @vitest-environment jsdom
/**
 * Tidslinjen tegnes ikke på nytt når kalenderdataene får ny identitet uten at
 * det den viser, er endret (#1112, A5-02): en melding som vises eller lukkes,
 * sanntidsstatusen, angrelisten. Den ekte tidslinjen under den ekte
 * `Kalenderdatagiver`, med en verdi testen styrer; React-profilen teller
 * tegningene. Prøvene med hele kalenderen står i `kalenderdatakilde.test.tsx`
 * og `kladdlag.test.tsx`.
 */
import { cleanup, render } from '@testing-library/react'
import { Profiler, type ReactNode } from 'react'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { STATUS_IDS as S, withMultipleStatuses } from '@delt/personal/catalog'
import { addDays, eachDay, isWeekend } from '@delt/personal/dates'
import type { CalendarEntry, IsoDate, PlannerState } from '@delt/personal/types'
import { makeState, person } from './fixtures'
import { TEST_TODAY } from './hjelp'
import { forlopsoppslag } from '../../personal/kalender/forlop'
import { Kalenderdatagiver, type Kalenderdata } from '../../personal/kalender/Kalenderdata'
import { Tidslinje } from '../../personal/kalender/visninger/Tidslinje'
import { tidslinjevindu } from '../../personal/kalender/visninger/tidslinjevindu'
import { dekningFor, erHelg, utenforTekst } from '../../personal/kalender/visning'
import type { Cellehandlinger } from '../../personal/kalender/cellehandlinger'

const ANTALL = 8
const vindu = tidslinjevindu(TEST_TODAY)

function tilstand(): PlannerState {
  const s = makeState()
  const people = Array.from({ length: ANTALL }, (_, i) => person(`p${i}`, i % 2 ? 'lis' : 'overlege'))
  const entries: CalendarEntry[] = []
  eachDay(vindu.fra, vindu.til)
    .filter((d) => !isWeekend(d))
    .forEach((date, k) => {
      people.forEach((p, i) => {
        if (i === k % ANTALL) entries.push({ id: `v${k}`, personId: p.id, date, statusId: S.duty1, ruleVersion: 1 })
        else if ((i * 5 + k) % 4 === 0) entries.push({ id: `e${k}-${i}`, personId: p.id, date, statusId: [S.homeOffice, S.research, S.away][(i + k) % 3]!, ruleVersion: 1 })
      })
    })
  return { ...s, people, rules: withMultipleStatuses(s.rules), entries, publishedThrough: addDays(TEST_TODAY, 400) }
}

/** Kalenderdataene og det kalenderen gir visningene, som i `Kalender.tsx`. */
function oppsett(state: PlannerState) {
  const today = TEST_TODAY
  const aktivPaa = () => true
  const utenfor = (_id: string, d: IsoDate) => utenforTekst(d, '2020-01-01')
  const verdi = { state, role: 'planner', today, meg: null, fagmiljo: 'syntetisk', aktivPaa, utenfor, toasts: [], undoLabel: null, sanntidNede: false } as unknown as Kalenderdata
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
    vises: (x: IsoDate) => !erHelg(state, x, today) || x === today,
    gaa: vi.fn(),
    dekning: (x: IsoDate) => dekningFor(state, x, today, true),
    aktivPaa,
    utenfor,
    venterad: () => false,
    forlop: forlopsoppslag(state, today, vindu.fra, vindu.til),
  }
  return { verdi, ctx }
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

describe('tidslinjen under Kalenderdatagiver', () => {
  it('tegnes ikke på nytt for en ny verdi med det samme bildet, men for en endret registrering', () => {
    const state = tilstand()
    const { verdi, ctx } = oppsett(state)
    let tegninger = 0
    // Profilen står i ett og samme element mellom tegningene: da melder React
    // bare fra når noe under den faktisk er tegnet.
    const profilert = (barn: ReactNode) => (
      <Profiler id="tidslinje" onRender={() => (tegninger += 1)}>
        {barn}
      </Profiler>
    )
    const tre = (v: Kalenderdata, innhold: ReactNode) => <Kalenderdatagiver verdi={v}>{innhold}</Kalenderdatagiver>
    const tidslinje = profilert(<Tidslinje fra={vindu.fra} til={vindu.til} dag={TEST_TODAY} ctx={ctx} onSynlig={() => {}} onUtsnitt={() => {}} />)
    const { rerender } = render(tre(verdi, tidslinje))
    expect(document.querySelectorAll('td').length).toBeGreaterThan(ANTALL * 150)
    expect(tegninger).toBeGreaterThan(0)

    // Nytt objekt, likt innhold: slik verdien blir når noe annet i leverandøren tegnes.
    tegninger = 0
    rerender(tre({ ...verdi }, tidslinje))
    expect(tegninger).toBe(0)

    // En melding, sanntidsstatusen og angrelisten angår ikke rutenettet.
    rerender(tre({ ...verdi, toasts: [{ id: 1, message: 'Syntetisk melding', tone: 'info', undoable: false }], undoLabel: 'Syntetisk endring', sanntidNede: true }, tidslinje))
    expect(tegninger).toBe(0)

    // Det som vises, er endret: da tegnes det.
    const endret: PlannerState = { ...state, entries: [...state.entries.slice(0, -1), { ...state.entries.at(-1)!, note: 'Syntetisk merknad' }] }
    const etter = oppsett(endret)
    rerender(tre(etter.verdi, profilert(<Tidslinje fra={vindu.fra} til={vindu.til} dag={TEST_TODAY} ctx={etter.ctx} onSynlig={() => {}} onUtsnitt={() => {}} />)))
    expect(tegninger).toBeGreaterThan(0)
  }, 120_000)
})
