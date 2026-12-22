// @vitest-environment jsdom
/**
 * Medarbeidere-fanen og «Vis som» i appen (P2c, #620, docs/personal.md §7.4,
 * §8.5 og K-SKJ-7), med databasen erstattet og bare syntetiske medarbeidere:
 *
 * - tabellen viser dem som er med fremover, de nye først, stillingen fra
 *   profilen («Mangler stilling» uten), vaktene og vaktandelen i dag;
 * - vaktene lagres som hele lista med revisjonen som ble vist, og vaktandelen
 *   som hele planen, regnet med domenefunksjonene, så en dag før i dag
 *   avvises før noe sendes; tidligere, gjeldende og fremtidige ordinære
 *   vaktandeler vises, og bare de fremtidige kan fjernes;
 * - serverens avvisning (en konflikt) vises, og grunnlaget hentes på nytt;
 *   et utkast til vakter som noen andre har endret, eller som er fra før en
 *   ny periode, forkastes for godt, også etter A → B → A og over en
 *   oppdatering, men står ved en egen vaktandel;
 * - en kollega ser medarbeiderne og vaktandelen, men ikke vaktene og ingen
 *   knapper, og bare den lokale administratoren velger de vaktplanansvarlige;
 * - «Vis som» finnes bare med en simulering fra databasen, og gir bare
 *   rollene til og med den virkelige; til kalenderen er hentet med den nye
 *   rollen, er valgene låst og fanene fra den forrige skjult, også når
 *   hentingen feiler, og den kan prøves igjen.
 *
 * Serveren håndhever alt dette selv (src/__tests__/personal/medarbeidere.test.ts).
 */
import { PAST_CHANGE_MESSAGE } from '@delt/personal/dutyShare'
import { cleanup, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Personalgrunnlag } from '../../personal/grunnlag'
import { sporVedUtlasting } from '../hjelp/utlasting'

const db = vi.hoisted(() => ({
  kall: [] as { funksjon: string; argumenter: Record<string, unknown> }[],
  /** Svaret per funksjon: data, eller en feil med kode og melding. */
  svar: {} as Record<string, { data?: unknown; feil?: { code: string; message: string } }>,
  /** Et svar som kommer når testen sier det, per funksjon. */
  senere: {} as Record<string, () => Promise<{ data?: unknown; feil?: { code: string; message: string } }>>,
}))

vi.mock('../../auth/klient', () => ({
  klient: () => ({
    rpc: async (funksjon: string, argumenter: Record<string, unknown> = {}) => {
      db.kall.push({ funksjon, argumenter })
      const s = db.senere[funksjon] ? await db.senere[funksjon]() : db.svar[funksjon]
      return s?.feil ? { data: null, error: s.feil } : { data: s?.data ?? null, error: null }
    },
  }),
}))

const { Medarbeidere } = await import('../../personal/medarbeidere/Medarbeidere')
const { Personalside } = await import('../../personal/Personalside')

const I_DAG = '2026-12-01'
const FAGMILJO = { id: 'f1', nokkel: 'sandkasse', navn: 'Sandkasse', standard: false, apent: true, ikon: 'sandkasse' } as const
const STATUSER = [
  { id: 'vakt1', name: 'Vakt 1', requiresQualification: true, active: true },
  { id: 'vakt2', name: 'Vakt 2', requiresQualification: true, active: true },
  { id: 'gammel', name: 'Gammel vakt', requiresQualification: true, active: false },
  { id: 'ferie', name: 'Ferie', requiresQualification: false, active: true },
]
/** Periodene følger `aktiv_fra`/`aktiv_til` når prøven ikke gir dem, som `personal.perioder_json` for en syntetisk medarbeider. */
const medarbeider = (id: string, navn: string, ekstra: Record<string, unknown> = {}) => ({
  perioder: [{ fra: ekstra.aktiv_fra ?? '2026-01-01', til: ekstra.aktiv_til ?? null }],
  id,
  navn,
  stilling: 'lis',
  syntetisk: true,
  aktiv_fra: '2026-01-01',
  aktiv_til: null,
  revisjon: 3,
  vaktandel: { ordinary: [], temporary: [] },
  kvalifikasjoner: [{ status: 'vakt1', fra: '2026-01-01', til: null }],
  ny: false,
  ...ekstra,
})

function grunnlag(rolle: 'reader' | 'planner' | 'localAdmin', ekstra: Record<string, unknown> = {}): Personalgrunnlag {
  return {
    rolle,
    svar: {
      rolle,
      i_dag: I_DAG,
      regelsett: [{ statuses: [] }, { statuses: STATUSER }],
      kategorier: [{ id: 'lis', name: 'LIS', short: 'LIS' }],
      medarbeidere: [
        medarbeider('alma', 'Alma Berg', { vaktandel: { ordinary: [{ from: '2026-06-01', percent: 80 }], temporary: [] } }),
        medarbeider('ny', 'Nora Ny', { kvalifikasjoner: [], ny: true, stilling: null }),
        medarbeider('borte', 'Bent Borte', { aktiv_til: '2026-11-15' }),
        medarbeider('siste', 'Siri Siste', { aktiv_til: I_DAG }),
      ],
      ...ekstra,
    },
  }
}

beforeAll(() => {
  // jsdom har ikke `<dialog>` sine metoder.
  HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) {
    this.setAttribute('open', '')
  }
  HTMLDialogElement.prototype.close ??= function (this: HTMLDialogElement) {
    this.removeAttribute('open')
    this.dispatchEvent(new Event('close'))
  }
})

beforeEach(() => {
  db.kall = []
  db.svar = {
    personal_sett_kvalifikasjoner: { data: { id: 'alma', revisjon: 4, kvalifikasjoner: [], vaktandel: { ordinary: [], temporary: [] } } },
    personal_lagre_vaktandel: { data: { id: 'alma', revisjon: 4, kvalifikasjoner: [], vaktandel: { ordinary: [], temporary: [] } } },
    personal_medlemmer: { data: [{ bruker: 'b1', navn: 'Pia Plan', vaktplanansvarlig: true }, { bruker: 'b2', navn: 'Kari Kollega', vaktplanansvarlig: false }] },
  }
  db.senere = {}
  sessionStorage.clear()
})

afterEach(() => {
  cleanup()
})

/** Teksten slik en skjermleser får den: uten det som er skjult for den. */
function lest(el: HTMLElement): string {
  const kopi = el.cloneNode(true) as HTMLElement
  kopi.querySelectorAll('[aria-hidden="true"]').forEach((n) => n.remove())
  return kopi.textContent ?? ''
}

const kallTil = (funksjon: string) => db.kall.filter((k) => k.funksjon === funksjon).map((k) => k.argumenter)

describe('Medarbeidere-fanen', () => {
  it('viser dem som er med fremover, de nye først, med stillingen, vaktene og vaktandelen i dag', () => {
    render(<Medarbeidere fagmiljo={FAGMILJO} grunnlag={grunnlag('planner')} hentPaNytt={async () => true} />)
    const tabell = screen.getByRole('table')
    const kolonner = within(tabell).getAllByRole('columnheader').map((c) => c.textContent)
    // Bare oppgavene som krever kvalifikasjon og er aktive i dagens oppsett.
    expect(kolonner).toEqual(['Medarbeider', 'Stilling', 'Vakt 1', 'Vakt 2', 'Vaktandel', 'Endre'])
    const rader = within(tabell).getAllByRole('row').slice(1)
    expect(rader.map((r) => lest(within(r).getByRole('rowheader')))).toEqual(['Nora NyNy', 'Alma Berg'])
    // Forbokstavene står ved navnet, for øyet.
    expect(rader.map((r) => r.querySelector('.avatar')?.textContent)).toEqual(['NN', 'AB'])
    const [nora, alma] = rader as [HTMLElement, HTMLElement]
    expect(within(nora).getByText('Mangler stilling')).toBeTruthy()
    expect(within(nora).getByRole('button', { name: 'Velg vakter for Nora Ny' })).toBeTruthy()
    expect(within(alma).getByRole('img', { name: 'Ja' })).toBeTruthy()
    expect(within(alma).getByText('Nei')).toBeTruthy()
    expect(within(alma).getByText('80 %')).toBeTruthy()
    expect(within(alma).getByText('LIS')).toBeTruthy()
    // Ingen valg av vaktplanansvarlige for en vaktplanansvarlig.
    expect(screen.queryByRole('heading', { name: 'Vaktplanansvarlige' })).toBeNull()
    expect(kallTil('personal_medlemmer')).toEqual([])
  })

  it('lagrer vaktene som hele lista med revisjonen som ble vist, og henter grunnlaget på nytt', async () => {
    const hentPaNytt = vi.fn(async () => true)
    render(<Medarbeidere fagmiljo={FAGMILJO} grunnlag={grunnlag('planner')} hentPaNytt={hentPaNytt} />)
    await userEvent.click(screen.getByRole('button', { name: 'Endre Alma Berg' }))
    const dialog = screen.getByRole('dialog')
    expect(within(dialog).getByText('LIS')).toBeTruthy()
    // Fanen spør før den lukkes bare mens vaktene er endret og ikke lagret (#941).
    expect(sporVedUtlasting()).toBe(false)
    await userEvent.click(within(dialog).getByRole('checkbox', { name: 'Vakt 2' }))
    expect(sporVedUtlasting()).toBe(true)
    await userEvent.click(within(dialog).getByRole('button', { name: 'Lagre' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(sporVedUtlasting()).toBe(false)
    expect(kallTil('personal_sett_kvalifikasjoner')).toEqual([{ fagmiljo: 'f1', medarbeider: 'alma', statuser: ['vakt1', 'vakt2'], forventet_revisjon: 3 }])
    expect(hentPaNytt).toHaveBeenCalled()
  })

  it('kvitterer «Ny» også når ingen vakter velges, med revisjonen som ble vist', async () => {
    const hentPaNytt = vi.fn(async () => true)
    db.svar.personal_sett_kvalifikasjoner = { data: { id: 'ny', revisjon: 4, ny: false, kvalifikasjoner: [], vaktandel: { ordinary: [], temporary: [] } } }
    render(<Medarbeidere fagmiljo={FAGMILJO} grunnlag={grunnlag('planner')} hentPaNytt={hentPaNytt} />)
    await userEvent.click(screen.getByRole('button', { name: 'Velg vakter for Nora Ny' }))
    await userEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Lagre' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(kallTil('personal_sett_kvalifikasjoner')).toEqual([{ fagmiljo: 'f1', medarbeider: 'ny', statuser: [], forventet_revisjon: 3 }])
    expect(hentPaNytt).toHaveBeenCalled()
  })

  it('viser serverens avvisning i redigeringen, og henter grunnlaget på nytt', async () => {
    const hentPaNytt = vi.fn(async () => true)
    const melding = 'Medarbeideren er endret av en annen siden den ble hentet. Hent den på nytt.'
    db.svar.personal_sett_kvalifikasjoner = { feil: { code: 'PT409', message: melding } }
    render(<Medarbeidere fagmiljo={FAGMILJO} grunnlag={grunnlag('planner')} hentPaNytt={hentPaNytt} />)
    await userEvent.click(screen.getByRole('button', { name: 'Velg vakter for Nora Ny' }))
    const dialog = screen.getByRole('dialog')
    expect(within(dialog).getByText('Mangler stilling')).toBeTruthy()
    await userEvent.click(within(dialog).getByRole('checkbox', { name: 'Vakt 1' }))
    await userEvent.click(within(dialog).getByRole('button', { name: 'Lagre' }))
    expect((await within(dialog).findByRole('alert')).textContent).toBe(melding)
    expect(screen.getByRole('dialog')).toBeTruthy()
    expect(hentPaNytt).toHaveBeenCalled()
  })

  it('forkaster et utkast til vakter når noen andre har endret dem, også etter en konflikt, men ikke etter en egen vaktandel', async () => {
    const melding = 'Medarbeideren er endret av en annen siden den ble hentet. Hent den på nytt.'
    db.svar.personal_sett_kvalifikasjoner = { feil: { code: 'PT409', message: melding } }
    // Grunnlaget slik serveren gir det etter at en annen har gitt Alma bare Vakt 2.
    const endret = (g: Personalgrunnlag): Personalgrunnlag => ({
      ...g,
      svar: {
        ...g.svar,
        medarbeidere: (g.svar.medarbeidere as Record<string, unknown>[]).map((m) => (m.id === 'alma' ? { ...m, revisjon: 5, kvalifikasjoner: [{ status: 'vakt2', fra: I_DAG, til: null }] } : m)),
      },
    })
    const forst = grunnlag('planner')
    let gjeldende = forst
    const hentPaNytt = vi.fn(async () => {
      gjeldende = endret(forst)
      return true
    })
    const { rerender } = render(<Medarbeidere fagmiljo={FAGMILJO} grunnlag={gjeldende} hentPaNytt={hentPaNytt} />)
    await userEvent.click(screen.getByRole('button', { name: 'Endre Alma Berg' }))
    let dialog = screen.getByRole('dialog')
    // A velger Vakt 2 i tillegg, ut fra Vakt 1.
    await userEvent.click(within(dialog).getByRole('checkbox', { name: 'Vakt 2' }))
    await userEvent.click(within(dialog).getByRole('button', { name: 'Lagre' }))
    expect((await within(dialog).findByRole('alert')).textContent).toBe(melding)
    expect(hentPaNytt).toHaveBeenCalledTimes(1)
    rerender(<Medarbeidere fagmiljo={FAGMILJO} grunnlag={gjeldende} hentPaNytt={hentPaNytt} />)
    dialog = screen.getByRole('dialog')
    // Utkastet er forkastet: de nye vaktene vises, med en melding.
    expect(within(dialog).getByRole('status').textContent).toMatch(/endret av noen andre/)
    expect((within(dialog).getByRole('checkbox', { name: 'Vakt 1' }) as HTMLInputElement).checked).toBe(false)
    expect((within(dialog).getByRole('checkbox', { name: 'Vakt 2' }) as HTMLInputElement).checked).toBe(true)
    // «Lagre» uten et nytt valg sender ingenting som kunne overskrive endringen.
    await userEvent.click(within(dialog).getByRole('button', { name: 'Lagre' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(kallTil('personal_sett_kvalifikasjoner')).toHaveLength(1)

    // Et nytt valg ut fra de nye vaktene sendes med den nye revisjonen.
    db.svar.personal_sett_kvalifikasjoner = { data: { id: 'alma', revisjon: 6, kvalifikasjoner: [], vaktandel: { ordinary: [], temporary: [] } } }
    await userEvent.click(screen.getByRole('button', { name: 'Endre Alma Berg' }))
    dialog = screen.getByRole('dialog')
    expect(within(dialog).queryByRole('status')).toBeNull()
    await userEvent.click(within(dialog).getByRole('checkbox', { name: 'Vakt 1' }))
    await userEvent.click(within(dialog).getByRole('button', { name: 'Lagre' }))
    await waitFor(() => expect(kallTil('personal_sett_kvalifikasjoner')).toHaveLength(2))
    expect(kallTil('personal_sett_kvalifikasjoner')[1]).toEqual({ fagmiljo: 'f1', medarbeider: 'alma', statuser: ['vakt2', 'vakt1'], forventet_revisjon: 5 })
  })

  it('forkaster utkastet for godt: vaktene endret fra A til B og tilbake til A i samme åpne vindu gir ikke utkastet tilbake', async () => {
    const medVakter = (statuser: string[], revisjon: number, ekstra: Record<string, unknown> = {}): Personalgrunnlag => {
      const g = grunnlag('planner')
      return {
        ...g,
        svar: {
          ...g.svar,
          medarbeidere: (g.svar.medarbeidere as Record<string, unknown>[]).map((m) =>
            m.id === 'alma' ? { ...m, revisjon, kvalifikasjoner: statuser.map((status) => ({ status, fra: '2026-01-01', til: null })), ...ekstra } : m,
          ),
        },
      }
    }
    const vis = (g: Personalgrunnlag) => <Medarbeidere fagmiljo={FAGMILJO} grunnlag={g} hentPaNytt={async () => true} />
    const { rerender } = render(vis(medVakter(['vakt1'], 3)))
    await userEvent.click(screen.getByRole('button', { name: 'Endre Alma Berg' }))
    const dialog = screen.getByRole('dialog')
    const avkrysset = () => ['Vakt 1', 'Vakt 2'].filter((n) => (within(dialog).getByRole('checkbox', { name: n }) as HTMLInputElement).checked)
    // Utkastet, ut fra A (Vakt 1): Vakt 1 og Vakt 2.
    await userEvent.click(within(dialog).getByRole('checkbox', { name: 'Vakt 2' }))
    // En annen endrer vaktene til B, og så tilbake til A.
    rerender(vis(medVakter([], 4)))
    await waitFor(() => expect(within(dialog).getByRole('status').textContent).toMatch(/endret av noen andre/))
    expect(avkrysset()).toEqual([])
    rerender(vis(medVakter(['vakt1'], 5)))
    expect(avkrysset()).toEqual(['Vakt 1'])
    expect(within(dialog).getByRole('status').textContent).toMatch(/endret av noen andre/)
    // «Lagre» sender ikke det gamle utkastet.
    await userEvent.click(within(dialog).getByRole('button', { name: 'Lagre' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(kallTil('personal_sett_kvalifikasjoner')).toEqual([])
  })

  it('forkaster utkastet når medarbeideren får en ny periode, også med de samme vaktene', async () => {
    const iPerioder = (perioder: { fra: string; til: string | null }[]): Personalgrunnlag => {
      const g = grunnlag('planner')
      return {
        ...g,
        svar: { ...g.svar, medarbeidere: (g.svar.medarbeidere as Record<string, unknown>[]).map((m) => (m.id === 'alma' ? { ...m, syntetisk: false, perioder } : m)) },
      }
    }
    const vis = (g: Personalgrunnlag) => <Medarbeidere fagmiljo={FAGMILJO} grunnlag={g} hentPaNytt={async () => true} />
    const { rerender } = render(vis(iPerioder([{ fra: '2026-01-01', til: null }])))
    await userEvent.click(screen.getByRole('button', { name: 'Endre Alma Berg' }))
    const dialog = screen.getByRole('dialog')
    await userEvent.click(within(dialog).getByRole('checkbox', { name: 'Vakt 2' }))
    // Medlemskapet avsluttes og begynner på nytt; vaktene er de samme.
    rerender(vis(iPerioder([{ fra: '2026-01-01', til: '2026-11-20' }, { fra: I_DAG, til: null }])))
    await waitFor(() => expect(within(dialog).getByRole('status').textContent).toMatch(/endret av noen andre/))
    expect((within(dialog).getByRole('checkbox', { name: 'Vakt 2' }) as HTMLInputElement).checked).toBe(false)
  })

  it('forkaster et utkast bevart over en oppdatering når vaktene er endret siden, og bruker det når de ikke er det', async () => {
    const { LAGRINGSNOKKEL, glemBildet } = await import('../../oppdatering/bevaring')
    const bevar = (fra: string[]) => {
      glemBildet()
      sessionStorage.setItem(
        LAGRINGSNOKKEL,
        JSON.stringify({ tatt: Date.now(), eier: null, verdier: { 'personal-kan-alma': { fra, periode: '2026-01-01', kan: ['vakt1', 'vakt2'] } }, rulling: [] }),
      )
    }
    const avkrysset = (dialog: HTMLElement) => ['Vakt 1', 'Vakt 2'].filter((n) => (within(dialog).getByRole('checkbox', { name: n }) as HTMLInputElement).checked)

    bevar([])
    render(<Medarbeidere fagmiljo={FAGMILJO} grunnlag={grunnlag('planner')} hentPaNytt={async () => true} />)
    await userEvent.click(screen.getByRole('button', { name: 'Endre Alma Berg' }))
    let dialog = screen.getByRole('dialog')
    await waitFor(() => expect(within(dialog).getByRole('status').textContent).toMatch(/endret av noen andre/))
    expect(avkrysset(dialog)).toEqual(['Vakt 1'])
    cleanup()

    bevar(['vakt1'])
    render(<Medarbeidere fagmiljo={FAGMILJO} grunnlag={grunnlag('planner')} hentPaNytt={async () => true} />)
    await userEvent.click(screen.getByRole('button', { name: 'Endre Alma Berg' }))
    dialog = screen.getByRole('dialog')
    expect(within(dialog).queryByRole('status')).toBeNull()
    expect(avkrysset(dialog)).toEqual(['Vakt 1', 'Vakt 2'])
    glemBildet()
  })

  it('lar utkastet til vakter stå når en egen vaktandel lagres imens', async () => {
    db.svar.personal_lagre_vaktandel = {
      data: { id: 'alma', revisjon: 4, kvalifikasjoner: [{ status: 'vakt1', fra: '2026-01-01', til: null }], vaktandel: { ordinary: [{ from: '2026-06-01', percent: 80 }, { from: '2027-01-01', percent: 60 }], temporary: [] } },
    }
    render(<Medarbeidere fagmiljo={FAGMILJO} grunnlag={grunnlag('planner')} hentPaNytt={async () => true} />)
    await userEvent.click(screen.getByRole('button', { name: 'Endre Alma Berg' }))
    const dialog = screen.getByRole('dialog')
    await userEvent.click(within(dialog).getByRole('checkbox', { name: 'Vakt 2' }))
    const ordinaer = within(dialog).getByRole('form', { name: 'Ordinær vaktandel' })
    await userEvent.clear(within(ordinaer).getByLabelText('Ordinær fra'))
    await userEvent.type(within(ordinaer).getByLabelText('Ordinær fra'), '2027-01-01')
    await userEvent.clear(within(ordinaer).getByLabelText('Prosent'))
    await userEvent.type(within(ordinaer).getByLabelText('Prosent'), '60')
    await userEvent.click(within(ordinaer).getByRole('button', { name: 'Sett' }))
    await waitFor(() => expect(kallTil('personal_lagre_vaktandel')).toHaveLength(1))
    // Vaktandelen kvitteres (#1111), men ingen melding om at vaktene er endret av andre.
    expect((await within(dialog).findByRole('status')).textContent).toBe('Lagret. Endringen gjelder med en gang.')
    expect((within(dialog).getByRole('checkbox', { name: 'Vakt 2' }) as HTMLInputElement).checked).toBe(true)
    // Utkastet til vaktene venter fortsatt på «Lagre», så «Avbryt» står.
    expect(within(dialog).getByRole('button', { name: 'Avbryt' })).toBeTruthy()
    await userEvent.click(within(dialog).getByRole('button', { name: 'Lagre' }))
    await waitFor(() => expect(kallTil('personal_sett_kvalifikasjoner')).toHaveLength(1))
    expect(kallTil('personal_sett_kvalifikasjoner')[0]).toEqual({ fagmiljo: 'f1', medarbeider: 'alma', statuser: ['vakt1', 'vakt2'], forventet_revisjon: 4 })
  })

  it('lagrer vaktandelen som hele planen, og avviser en dag før i dag før noe sendes', async () => {
    render(<Medarbeidere fagmiljo={FAGMILJO} grunnlag={grunnlag('planner')} hentPaNytt={async () => true} />)
    await userEvent.click(screen.getByRole('button', { name: 'Endre Alma Berg' }))
    const dialog = screen.getByRole('dialog')
    expect(within(dialog).getByRole('heading', { name: 'Vaktandel nå 80 %' })).toBeTruthy()
    const ordinaer = within(dialog).getByRole('form', { name: 'Ordinær vaktandel' }) as HTMLFormElement
    const fra = within(ordinaer).getByLabelText('Ordinær fra')
    const prosent = within(ordinaer).getByLabelText('Prosent')

    await userEvent.clear(fra)
    await userEvent.type(fra, '2026-11-30')
    await userEvent.clear(prosent)
    await userEvent.type(prosent, '60')
    // Nettleserens egen kontroll av datoen står ikke i jsdom; domenet stopper den.
    ordinaer.noValidate = true
    await userEvent.click(within(ordinaer).getByRole('button', { name: 'Sett' }))
    expect((await within(dialog).findByRole('alert')).textContent).toBe(PAST_CHANGE_MESSAGE)
    expect(kallTil('personal_lagre_vaktandel')).toEqual([])

    await userEvent.clear(fra)
    await userEvent.type(fra, '2027-01-01')
    await userEvent.click(within(ordinaer).getByRole('button', { name: 'Sett' }))
    await waitFor(() => expect(kallTil('personal_lagre_vaktandel')).toHaveLength(1))
    expect(kallTil('personal_lagre_vaktandel')[0]).toEqual({
      fagmiljo: 'f1',
      medarbeider: 'alma',
      vaktandel: { ordinary: [{ from: '2026-06-01', percent: 80 }, { from: '2027-01-01', percent: 60 }], temporary: [] },
      forventet_revisjon: 3,
    })

    // Den neste endringen bruker revisjonen serveren ga tilbake.
    const periode = within(dialog).getByRole('form', { name: 'Ny midlertidig periode' })
    await userEvent.clear(within(periode).getByLabelText('Fra'))
    await userEvent.type(within(periode).getByLabelText('Fra'), '2027-02-01')
    await userEvent.clear(within(periode).getByLabelText('Til'))
    await userEvent.type(within(periode).getByLabelText('Til'), '2027-02-28')
    await userEvent.type(within(periode).getByLabelText('Prosent'), '50')
    await userEvent.click(within(periode).getByRole('button', { name: 'Legg til' }))
    await waitFor(() => expect(kallTil('personal_lagre_vaktandel')).toHaveLength(2))
    const andre = kallTil('personal_lagre_vaktandel')[1] as { vaktandel: { temporary: { from: string; to: string; percent: number; id: string }[] }; forventet_revisjon: number }
    expect(andre.forventet_revisjon).toBe(4)
    expect(andre.vaktandel.temporary).toEqual([{ id: expect.any(String), from: '2027-02-01', to: '2027-02-28', percent: 50 }])
  })

  it('skiller det som lagres med en gang fra «Lagre»: tomme felt, kvittering og «Lukk» når ingenting venter (#1111)', async () => {
    db.svar.personal_lagre_vaktandel = {
      data: { id: 'alma', revisjon: 4, kvalifikasjoner: [{ status: 'vakt1', fra: '2026-01-01', til: null }], vaktandel: { ordinary: [{ from: '2026-06-01', percent: 80 }, { from: '2027-01-01', percent: 60 }], temporary: [] } },
    }
    render(<Medarbeidere fagmiljo={FAGMILJO} grunnlag={grunnlag('planner')} hentPaNytt={async () => true} />)
    await userEvent.click(screen.getByRole('button', { name: 'Endre Alma Berg' }))
    const dialog = screen.getByRole('dialog')
    const straks = within(dialog).getByRole('region', { name: 'Lagres med en gang' })
    // Ingen dato eller prosent som ikke er lagret, står i feltene; den ordinære prosenten er den som gjelder nå.
    const ordinaer = within(straks).getByRole('form', { name: 'Ordinær vaktandel' })
    const periode = within(straks).getByRole('form', { name: 'Ny midlertidig periode' })
    expect((within(ordinaer).getByLabelText('Ordinær fra') as HTMLInputElement).value).toBe('')
    expect((within(ordinaer).getByLabelText('Prosent') as HTMLInputElement).value).toBe('80')
    expect(['Fra', 'Til', 'Prosent'].map((n) => (within(periode).getByLabelText(n) as HTMLInputElement).value)).toEqual(['', '', ''])
    expect((within(within(straks).getByRole('form', { name: 'Første arbeidsdag' })).getByLabelText('Dato') as HTMLInputElement).value).toBe('')
    expect(within(within(straks).getByRole('form', { name: 'Første arbeidsdag' })).getByRole('button', { name: 'Sett' }).hasAttribute('disabled')).toBe(true)
    expect((within(within(straks).getByRole('form', { name: 'Siste arbeidsdag' })).getByLabelText('Dato') as HTMLInputElement).value).toBe('')
    // Før noe er lagret: «Avbryt» og «Lagre» som før.
    expect(within(dialog).getByRole('button', { name: 'Avbryt' })).toBeTruthy()
    expect(within(dialog).queryByRole('status')).toBeNull()
    // Fanen spør før den lukkes bare mens noe er fylt ut og ikke lagret (#941).
    expect(sporVedUtlasting()).toBe(false)
    await userEvent.type(within(periode).getByLabelText('Prosent'), '50')
    expect(sporVedUtlasting()).toBe(true)
    await userEvent.clear(within(periode).getByLabelText('Prosent'))
    expect(sporVedUtlasting()).toBe(false)

    await userEvent.type(within(ordinaer).getByLabelText('Ordinær fra'), '2027-01-01')
    await userEvent.clear(within(ordinaer).getByLabelText('Prosent'))
    await userEvent.type(within(ordinaer).getByLabelText('Prosent'), '60')
    expect(sporVedUtlasting()).toBe(true)
    await userEvent.click(within(ordinaer).getByRole('button', { name: 'Sett' }))
    expect((await within(straks).findByRole('status')).textContent).toBe('Lagret. Endringen gjelder med en gang.')
    // Datoen tømmes når andelen er lagret.
    expect((within(ordinaer).getByLabelText('Ordinær fra') as HTMLInputElement).value).toBe('')
    expect(sporVedUtlasting()).toBe(false)
    // Ingenting venter på «Lagre», så det er ingenting å avbryte: én knapp, «Lukk».
    expect(within(dialog).queryByRole('button', { name: 'Avbryt' })).toBeNull()
    expect(within(dialog).queryByRole('button', { name: 'Lagre' })).toBeNull()
    await userEvent.click(within(dialog).getByRole('button', { name: 'Lukk' }))
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(kallTil('personal_sett_kvalifikasjoner')).toEqual([])
  })

  it('viser tidligere, gjeldende og fremtidige ordinære vaktandeler, og lar bare de fremtidige fjernes', async () => {
    const vaktandel = {
      ordinary: [
        { from: '2027-03-01', percent: 50 },
        { from: '2026-01-01', percent: 100 },
        { from: '2026-06-01', percent: 80 },
      ],
      temporary: [],
    }
    const g = grunnlag('planner')
    const medarbeidere = (g.svar.medarbeidere as Record<string, unknown>[]).map((m) => (m.id === 'alma' ? { ...m, vaktandel } : m))
    render(<Medarbeidere fagmiljo={FAGMILJO} grunnlag={{ ...g, svar: { ...g.svar, medarbeidere } }} hentPaNytt={async () => true} />)
    await userEvent.click(screen.getByRole('button', { name: 'Endre Alma Berg' }))
    const liste = within(screen.getByRole('dialog')).getByRole('list', { name: 'Ordinær vaktandel' })
    const rader = within(liste).getAllByRole('listitem')
    expect(rader.map((r) => r.textContent)).toEqual(['1. jan. 2026–31. mai 2026100 %Tidligere', '1. juni 2026–28. feb. 202780 %Gjelder nå', 'Fra 1. mars 202750 %Fjern'])
    expect(within(liste).getAllByRole('button').map((b) => b.getAttribute('aria-label'))).toEqual(['Fjern vaktandelen fra 1. mars 2027'])
    await userEvent.click(within(liste).getByRole('button'))
    await waitFor(() => expect(kallTil('personal_lagre_vaktandel')).toHaveLength(1))
    expect((kallTil('personal_lagre_vaktandel')[0] as { vaktandel: { ordinary: { from: string }[] } }).vaktandel.ordinary.map((o) => o.from).sort()).toEqual(['2026-01-01', '2026-06-01'])
  })

  it('setter og fjerner den første arbeidsdagen for en nyansatt, med revisjonen som ble vist (#1067)', async () => {
    const hentPaNytt = vi.fn(async () => true)
    const perioder = [{ fra: '2027-01-04', til: null, lagtTil: '2026-11-28' }]
    db.svar.personal_sett_oppstart = { data: { id: 'ny', revisjon: 4, ny: true, kvalifikasjoner: [], vaktandel: { ordinary: [], temporary: [] }, perioder } }
    const g = grunnlag('planner')
    const nora = (g.svar.medarbeidere as Record<string, unknown>[])[1]!
    Object.assign(nora, { syntetisk: false, perioder: [{ fra: '2026-11-28', til: null }] })
    const { rerender } = render(<Medarbeidere fagmiljo={FAGMILJO} grunnlag={g} hentPaNytt={hentPaNytt} />)
    await userEvent.click(screen.getByRole('button', { name: 'Velg vakter for Nora Ny' }))
    let dialog = screen.getByRole('dialog')
    const felt = within(within(dialog).getByRole('form', { name: 'Første arbeidsdag' })).getByLabelText('Dato') as HTMLInputElement
    // Tidligst dagen etter at hen ble lagt til.
    expect(felt.min).toBe('2026-11-29')
    await userEvent.clear(felt)
    expect(sporVedUtlasting()).toBe(false)
    await userEvent.type(felt, '2027-01-04')
    // Fanen spør før den lukkes mens datoen er fylt ut og ikke satt (#941).
    expect(sporVedUtlasting()).toBe(true)
    await userEvent.click(within(within(dialog).getByRole('form', { name: 'Første arbeidsdag' })).getByRole('button', { name: 'Sett' }))
    await waitFor(() => expect(kallTil('personal_sett_oppstart')).toEqual([{ fagmiljo: 'f1', medarbeider: 'ny', oppstart: '2027-01-04', forventet_revisjon: 3 }]))
    await waitFor(() => expect(sporVedUtlasting()).toBe(false))
    expect(hentPaNytt).toHaveBeenCalled()
    // Svaret vises med en gang, før grunnlaget er hentet på nytt; dialogen står.
    expect(await within(dialog).findByText('Lagt til 28. nov. 2026, begynner 4. jan. 2027')).toBeTruthy()

    // Grunnlaget hentet på nytt: merket står i lista, og datoen kan fjernes.
    Object.assign(nora, { perioder, revisjon: 4 })
    db.svar.personal_sett_oppstart = { data: { id: 'ny', revisjon: 5, ny: true, kvalifikasjoner: [], vaktandel: { ordinary: [], temporary: [] }, perioder: [{ fra: '2026-11-28', til: null }] } }
    rerender(<Medarbeidere fagmiljo={FAGMILJO} grunnlag={{ ...g }} hentPaNytt={hentPaNytt} />)
    dialog = screen.getByRole('dialog')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Fjern oppstartsdatoen' }))
    await waitFor(() => expect(kallTil('personal_sett_oppstart').at(-1)).toEqual({ fagmiljo: 'f1', medarbeider: 'ny', oppstart: null, forventet_revisjon: 4 }))
    await waitFor(() => expect(within(dialog).queryByText(/^Lagt til/)).toBeNull())
    // Den fjernede datoen står ikke igjen i feltet som en ny dato som ikke er satt.
    await waitFor(() => expect((within(within(dialog).getByRole('form', { name: 'Første arbeidsdag' })).getByLabelText('Dato') as HTMLInputElement).value).toBe(''))
    expect(sporVedUtlasting()).toBe(false)
  })

  it('ber om bekreftelse med oppramsingen når en senere første arbeidsdag fjerner noe, og lagrer først da (#1157)', async () => {
    const melding =
      'Første arbeidsdag 04.01.2027 fjerner 1 publisert vakt og 3 godkjente feriedager fra kalenderen til Nora Ny. Det kan ikke angres. Bekreft for å lagre datoen.'
    const fjernes = { vakter: 1, oppgaver: 0, feriedager: 3, andre: 0, kladdvakter: 0 }
    const krav = { feil: { code: 'PT428', message: melding, details: JSON.stringify({ fjernes }) } }
    db.svar.personal_sett_oppstart = krav
    const g = grunnlag('planner')
    Object.assign((g.svar.medarbeidere as Record<string, unknown>[])[1]!, { syntetisk: false, perioder: [{ fra: '2026-11-28', til: null }] })
    render(<Medarbeidere fagmiljo={FAGMILJO} grunnlag={g} hentPaNytt={async () => true} />)
    await userEvent.click(screen.getByRole('button', { name: 'Velg vakter for Nora Ny' }))
    const dialog = screen.getByRole('dialog')
    const skjema = within(dialog).getByRole('form', { name: 'Første arbeidsdag' })
    await userEvent.type(within(skjema).getByLabelText('Dato'), '2027-01-04')
    await userEvent.click(within(skjema).getByRole('button', { name: 'Sett' }))

    // Databasen sier hva som fjernes. Det vises ved datoen, ikke som en feil øverst, og ingenting er lagret.
    const varsel = await within(dialog).findByRole('alert')
    expect(varsel.textContent).toContain(melding)
    expect(within(dialog).getAllByRole('alert')).toHaveLength(1)
    expect(kallTil('personal_sett_oppstart')).toEqual([{ fagmiljo: 'f1', medarbeider: 'ny', oppstart: '2027-01-04', forventet_revisjon: 3 }])
    expect(within(dialog).queryByText(/^Lagt til/)).toBeNull()

    // «Avbryt» lar alt stå, uten et nytt kall.
    await userEvent.click(within(varsel).getByRole('button', { name: 'Avbryt' }))
    expect(within(dialog).queryByRole('alert')).toBeNull()
    expect(kallTil('personal_sett_oppstart')).toHaveLength(1)

    // «Bekreft og fjern» sender tallene som ble vist, og datoen lagres.
    await userEvent.click(within(skjema).getByRole('button', { name: 'Sett' }))
    const igjen = await within(dialog).findByRole('alert')
    db.svar.personal_sett_oppstart = {
      data: { id: 'ny', revisjon: 4, ny: true, kvalifikasjoner: [], vaktandel: { ordinary: [], temporary: [] }, perioder: [{ fra: '2027-01-04', til: null, lagtTil: '2026-11-28' }] },
    }
    await userEvent.click(within(igjen).getByRole('button', { name: 'Bekreft og fjern' }))
    await waitFor(() =>
      expect(kallTil('personal_sett_oppstart').at(-1)).toEqual({ fagmiljo: 'f1', medarbeider: 'ny', oppstart: '2027-01-04', forventet_revisjon: 3, bekreftet: fjernes }),
    )
    expect(await within(dialog).findByText('Lagt til 28. nov. 2026, begynner 4. jan. 2027')).toBeTruthy()
    expect(within(dialog).queryByRole('alert')).toBeNull()
  })

  it('setter og fjerner den siste arbeidsdagen, med bekreftelse når noe fjernes, og tidligst første arbeidsdag (#1237)', async () => {
    const hentPaNytt = vi.fn(async () => true)
    const melding = 'Siste arbeidsdag 31.01.2027 fjerner 2 publiserte vakter fra kalenderen til Nora Ny. Det kan ikke angres. Bekreft for å lagre datoen.'
    const fjernes = { vakter: 2, oppgaver: 0, feriedager: 0, andre: 0, kladdvakter: 0 }
    const krav = { feil: { code: 'PT428', message: melding, details: JSON.stringify({ fjernes }) } }
    db.svar.personal_sett_slutt = krav
    const g = grunnlag('planner')
    const nora = (g.svar.medarbeidere as Record<string, unknown>[])[1]!
    Object.assign(nora, { syntetisk: false, perioder: [{ fra: '2027-01-04', til: null, lagtTil: '2026-11-28' }] })
    const { rerender } = render(<Medarbeidere fagmiljo={FAGMILJO} grunnlag={g} hentPaNytt={hentPaNytt} />)
    await userEvent.click(screen.getByRole('button', { name: 'Velg vakter for Nora Ny' }))
    let dialog = screen.getByRole('dialog')
    const skjema = within(dialog).getByRole('form', { name: 'Siste arbeidsdag' })
    const felt = within(skjema).getByLabelText('Dato') as HTMLInputElement
    // Tidligst den første arbeidsdagen; den første kan ikke settes etter den siste.
    expect(felt.min).toBe('2027-01-04')
    await userEvent.type(felt, '2027-01-31')
    await userEvent.click(within(skjema).getByRole('button', { name: 'Sett' }))
    const varsel = await within(dialog).findByRole('alert')
    expect(varsel.textContent).toContain(melding)
    expect(kallTil('personal_sett_slutt')).toEqual([{ fagmiljo: 'f1', medarbeider: 'ny', slutt: '2027-01-31', forventet_revisjon: 3 }])

    const perioder = [{ fra: '2027-01-04', til: '2027-01-31', lagtTil: '2026-11-28', medlemTil: null }]
    db.svar.personal_sett_slutt = { data: { id: 'ny', revisjon: 4, ny: true, kvalifikasjoner: [], vaktandel: { ordinary: [], temporary: [] }, perioder } }
    await userEvent.click(within(varsel).getByRole('button', { name: 'Bekreft og fjern' }))
    await waitFor(() => expect(kallTil('personal_sett_slutt').at(-1)).toEqual({ fagmiljo: 'f1', medarbeider: 'ny', slutt: '2027-01-31', forventet_revisjon: 3, bekreftet: fjernes }))
    expect(hentPaNytt).toHaveBeenCalled()
    expect(await within(dialog).findByText('Slutter 31. jan. 2027')).toBeTruthy()
    expect((within(within(dialog).getByRole('form', { name: 'Første arbeidsdag' })).getByLabelText('Ny dato') as HTMLInputElement).max).toBe('2027-01-31')

    // Grunnlaget hentet på nytt: datoen kan fjernes, og kalenderen er åpen igjen.
    Object.assign(nora, { perioder, revisjon: 4 })
    db.svar.personal_sett_slutt = { data: { id: 'ny', revisjon: 5, ny: true, kvalifikasjoner: [], vaktandel: { ordinary: [], temporary: [] }, perioder: [{ fra: '2027-01-04', til: null, lagtTil: '2026-11-28' }] } }
    rerender(<Medarbeidere fagmiljo={FAGMILJO} grunnlag={{ ...g }} hentPaNytt={hentPaNytt} />)
    dialog = screen.getByRole('dialog')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Fjern sluttdatoen' }))
    await waitFor(() => expect(kallTil('personal_sett_slutt').at(-1)).toEqual({ fagmiljo: 'f1', medarbeider: 'ny', slutt: null, forventet_revisjon: 4 }))
    await waitFor(() => expect(within(dialog).queryByText(/^Slutter/)).toBeNull())
  })

  it('merker en som ikke har begynt, med datoen, i lista (#1067)', () => {
    const g = grunnlag('reader')
    Object.assign((g.svar.medarbeidere as Record<string, unknown>[])[0]!, { syntetisk: false, perioder: [{ fra: '2027-01-04', til: null, lagtTil: '2026-11-28' }] })
    render(<Medarbeidere fagmiljo={FAGMILJO} grunnlag={g} hentPaNytt={async () => true} />)
    expect(lest(screen.getByRole('rowheader', { name: /Alma Berg/ }))).toBe('Alma BergBegynner 4. jan. 2027')
  })

  it('viser en kollega medarbeiderne og vaktandelen, men ikke vaktene og ingen knapper', () => {
    // Lesemodellen gir ikke en kollega kvalifikasjonene, så ingen står som nye.
    const uten = grunnlag('reader')
    const medarbeidere = (uten.svar.medarbeidere as Record<string, unknown>[]).map((m) => ({ ...m, kvalifikasjoner: [] }))
    render(<Medarbeidere fagmiljo={FAGMILJO} grunnlag={{ ...uten, svar: { ...uten.svar, medarbeidere } }} hentPaNytt={async () => true} />)
    const tabell = screen.getByRole('table')
    expect(within(tabell).getAllByRole('columnheader').map((c) => c.textContent)).toEqual(['Medarbeider', 'Stilling', 'Vaktandel'])
    expect(within(tabell).getAllByRole('rowheader').map(lest)).toEqual(['Alma Berg', 'Nora Ny'])
    expect(screen.queryAllByRole('button')).toEqual([])
    expect(screen.queryByText(/Her velges/)).toBeNull()
    expect(screen.queryByRole('heading', { name: 'Vaktplanansvarlige' })).toBeNull()
  })

  it('lar bare den lokale administratoren velge de vaktplanansvarlige blant medlemmene', async () => {
    const hentPaNytt = vi.fn(async () => true)
    render(<Medarbeidere fagmiljo={FAGMILJO} grunnlag={grunnlag('localAdmin')} hentPaNytt={hentPaNytt} />)
    expect(await screen.findByRole('heading', { name: 'Vaktplanansvarlige' })).toBeTruthy()
    const kari = await screen.findByRole('checkbox', { name: 'Kari Kollega' })
    expect((screen.getByRole('checkbox', { name: 'Pia Plan' }) as HTMLInputElement).checked).toBe(true)
    await userEvent.click(kari)
    await waitFor(() => expect(kallTil('personal_sett_vaktplanansvarlig')).toEqual([{ fagmiljo: 'f1', bruker: 'b2', ansvarlig: true }]))
    expect(hentPaNytt).toHaveBeenCalled()
    // Utpekingen lagres uten «Lagre»-knapp, og kvitteres (#1111).
    expect((await screen.findByRole('status')).textContent).toBe('Lagret: Kari Kollega er nå vaktplanansvarlig.')
  })
})

describe('«Vis som»', () => {
  const simulering = (reell: string, vis: Record<string, unknown> | null = null) => ({
    simulering: { rolle: (vis?.rolle as string) ?? reell, reell_rolle: reell, vis_som: vis, meg: null },
  })
  /** Grunnlaget slik serveren gir det, med rollen «Vis som» gir. */
  const svar = (reell: 'reader' | 'planner' | 'localAdmin', vis: Record<string, unknown> | null = null) => {
    const rolle = (vis?.rolle as 'reader' | 'planner' | 'localAdmin' | undefined) ?? reell
    return grunnlag(rolle, simulering(reell, vis)).svar
  }
  /** Et svar på `personal_grunnlag` som kommer når testen sier det. */
  function ventende() {
    let slipp: (s: { data?: unknown; feil?: { code: string; message: string } }) => void = () => {}
    db.senere.personal_grunnlag = () => new Promise((ok) => (slipp = ok))
    return (s: { data?: unknown; feil?: { code: string; message: string } }) => {
      delete db.senere.personal_grunnlag
      db.svar.personal_grunnlag = s
      slipp(s)
    }
  }
  const side = (fane?: 'medarbeidere') => render(<Personalside fagmiljo={FAGMILJO} fane={fane} onGaaTil={() => {}} onLukk={() => {}} onFinnesIkke={() => {}} />)
  const fanene = () => screen.queryAllByRole('link').map((a) => a.textContent)

  it('finnes ikke uten en simulering fra databasen, som utenfor et testmiljø', async () => {
    db.svar.personal_grunnlag = { data: grunnlag('localAdmin', { simulering: null }).svar }
    side()
    await screen.findByRole('link', { name: 'Medarbeidere' })
    expect(screen.queryByRole('group', { name: 'Vis som' })).toBeNull()
  })

  it('gir bare rollene til og med den virkelige, og lagrer valget på serveren', async () => {
    db.svar.personal_grunnlag = { data: svar('planner') }
    side()
    const rolle = await screen.findByLabelText('Rolle')
    expect(within(rolle).getAllByRole('option').map((o) => o.textContent)).toEqual(['Kollega', 'Vaktplanansvarlig (din rolle)'])
    db.svar.personal_vis_som = { data: simulering('planner', { rolle: 'reader', medarbeider: null }).simulering }
    db.svar.personal_grunnlag = { data: svar('planner', { rolle: 'reader', medarbeider: null }) }
    await userEvent.selectOptions(rolle, 'reader')
    await waitFor(() => expect(fanene()).toEqual(['Kalender', 'Min plan']))
    expect(kallTil('personal_vis_som')).toEqual([{ fagmiljo: 'f1', rolle: 'reader', medarbeider: null }])
  })

  it('låser valgene og skjuler fanene fra den forrige rollen til kalenderen er hentet med den nye', async () => {
    db.svar.personal_grunnlag = { data: svar('localAdmin') }
    side('medarbeidere')
    await screen.findByRole('table')
    expect(fanene()).toEqual(['Kalender', 'Min plan', 'Vaktfordeling', 'Medarbeidere', 'Regler'])
    db.svar.personal_vis_som = { data: simulering('localAdmin', { rolle: 'reader', medarbeider: null }).simulering }
    const slipp = ventende()
    await userEvent.selectOptions(screen.getByLabelText('Rolle'), 'reader')
    // Serveren har bekreftet kollega, men kalenderen er ikke hentet ennå.
    await screen.findByText(/Kalenderen hentes med valget/)
    expect(screen.queryByRole('table')).toBeNull()
    expect(fanene()).toEqual([])
    expect((screen.getByLabelText('Rolle') as HTMLSelectElement).value).toBe('reader')
    expect((screen.getByLabelText('Rolle') as HTMLSelectElement).disabled).toBe(true)
    expect((screen.getByLabelText('Som medarbeider') as HTMLSelectElement).disabled).toBe(true)
    expect((screen.getByRole('button', { name: 'Avslutt' }) as HTMLButtonElement).disabled).toBe(true)
    slipp({ data: svar('localAdmin', { rolle: 'reader', medarbeider: null }) })
    await waitFor(() => expect(screen.queryByText(/Kalenderen hentes med valget/)).toBeNull())
    // Som kollega finnes bare Kalender og Min plan.
    expect(fanene()).toEqual(['Kalender', 'Min plan'])
    expect(screen.queryByRole('table')).toBeNull()
    expect((screen.getByLabelText('Som medarbeider') as HTMLSelectElement).disabled).toBe(false)

    // Et valg av medarbeider bygger på kollega, ikke på den forrige rollen.
    db.svar.personal_vis_som = { data: simulering('localAdmin', { rolle: 'reader', medarbeider: 'alma' }).simulering }
    db.svar.personal_grunnlag = { data: svar('localAdmin', { rolle: 'reader', medarbeider: 'alma' }) }
    await userEvent.selectOptions(screen.getByLabelText('Som medarbeider'), 'alma')
    await waitFor(() => expect((screen.getByLabelText('Som medarbeider') as HTMLSelectElement).disabled).toBe(false))
    db.svar.personal_vis_som = { data: simulering('localAdmin').simulering }
    db.svar.personal_grunnlag = { data: svar('localAdmin') }
    await userEvent.click(screen.getByRole('button', { name: 'Avslutt' }))
    await waitFor(() => expect(fanene()).toEqual(['Kalender', 'Min plan', 'Vaktfordeling', 'Medarbeidere', 'Regler']))
    expect(kallTil('personal_vis_som')).toEqual([
      { fagmiljo: 'f1', rolle: 'reader', medarbeider: null },
      { fagmiljo: 'f1', rolle: 'reader', medarbeider: 'alma' },
      { fagmiljo: 'f1', rolle: null, medarbeider: null },
    ])
    // Vaktforespørslene er ikke på her: et valg henter dem ikke, for databasen ville svart «Finnes ikke.» (#1252).
    expect(kallTil('personal_vaktforesporsler')).toEqual([])
  })

  it('viser ingenting fra den forrige rollen når kalenderen ikke kan hentes, og lar hentingen prøves igjen', async () => {
    db.svar.personal_grunnlag = { data: svar('localAdmin') }
    side('medarbeidere')
    await screen.findByRole('table')
    db.svar.personal_vis_som = { data: simulering('localAdmin', { rolle: 'reader', medarbeider: null }).simulering }
    db.svar.personal_grunnlag = { feil: { code: '08006', message: 'Forbindelsen ble brutt.' } }
    await userEvent.selectOptions(screen.getByLabelText('Rolle'), 'reader')
    expect((await screen.findByRole('alert')).textContent).toBe('Kalenderen kunne ikke hentes med valget i «Vis som».')
    expect(screen.queryByRole('table')).toBeNull()
    expect(fanene()).toEqual([])
    expect((screen.getByLabelText('Rolle') as HTMLSelectElement).disabled).toBe(true)
    db.svar.personal_grunnlag = { data: svar('localAdmin', { rolle: 'reader', medarbeider: null }) }
    await userEvent.click(screen.getByRole('button', { name: 'Prøv igjen' }))
    await waitFor(() => expect(screen.queryByRole('alert')).toBeNull())
    expect(fanene()).toEqual(['Kalender', 'Min plan'])
    expect((screen.getByLabelText('Rolle') as HTMLSelectElement).value).toBe('reader')
    expect((screen.getByLabelText('Rolle') as HTMLSelectElement).disabled).toBe(false)
  })

  it('viser serverens avvisning, og henter kalenderen på nytt', async () => {
    db.svar.personal_grunnlag = { data: svar('localAdmin') }
    side()
    await screen.findByLabelText('Rolle')
    db.svar.personal_vis_som = { feil: { code: '42501', message: 'Med «Vis som» kan du bare få færre rettigheter enn du har.' } }
    const for_ = kallTil('personal_grunnlag').length
    await userEvent.selectOptions(screen.getByLabelText('Rolle'), 'planner')
    expect((await screen.findByRole('alert')).textContent).toBe('Med «Vis som» kan du bare få færre rettigheter enn du har.')
    expect(kallTil('personal_grunnlag').length).toBe(for_ + 1)
    await waitFor(() => expect((screen.getByLabelText('Rolle') as HTMLSelectElement).disabled).toBe(false))
    expect((screen.getByLabelText('Rolle') as HTMLSelectElement).value).toBe('localAdmin')
  })
})

describe('modellen', () => {
  it('følger periodene for en virkelig medarbeider, som databasen (`personal.aktiv_fremover`)', async () => {
    const { erMedFremover, iFanen, lesMedarbeidergrunnlag } = await import('../../personal/medarbeidere/modell')
    const g = lesMedarbeidergrunnlag(
      grunnlag('planner', {
        medarbeidere: [
          medarbeider('aapen', 'Åse Åpen', { syntetisk: false, perioder: [{ fra: '2026-01-01', til: null }] }),
          medarbeider('slutter', 'Sara Slutter', { syntetisk: false, perioder: [{ fra: '2026-01-01', til: '2026-12-02' }] }),
          medarbeider('sluttet', 'Siv Sluttet', { syntetisk: false, perioder: [{ fra: '2026-01-01', til: I_DAG }] }),
          medarbeider('igjen', 'Ida Igjen', { syntetisk: false, perioder: [{ fra: '2026-01-01', til: '2026-03-01' }, { fra: I_DAG, til: null }] }),
        ],
      }),
    )
    expect(g.medarbeidere.map((m) => [m.id, erMedFremover(m, I_DAG)])).toEqual([
      ['aapen', true],
      ['slutter', true],
      ['sluttet', false],
      ['igjen', true],
    ])
    expect(iFanen(g).map((m) => m.id)).toEqual(['aapen', 'slutter', 'igjen'])
    expect(g.oppgaver.map((s) => s.id)).toEqual(['vakt1', 'vakt2'])
  })

  it('leser oppstartsdatoen fra periodene og ser dagene før den som «ikke begynt» (#1067)', async () => {
    const { begynner, ikkeBegyntPaa, lesMedarbeidergrunnlag, oppstart, periodestart } = await import('../../personal/medarbeidere/modell')
    const { aktivPaa, utenforPaa } = await import('../../personal/kalender/data')
    const [nina, ida, sofie] = lesMedarbeidergrunnlag(
      grunnlag('planner', {
        medarbeidere: [
          medarbeider('nina', 'Nina Ny', { syntetisk: false, perioder: [{ fra: '2027-01-04', til: null, lagtTil: '2026-11-28' }] }),
          medarbeider('ida', 'Ida Igjen', { syntetisk: false, perioder: [{ fra: '2026-01-01', til: '2026-03-01' }, { fra: '2026-12-10', til: null, lagtTil: I_DAG }] }),
          medarbeider('sofie', 'Sofie Syntetisk', { aktiv_fra: '2026-11-20', perioder: [{ fra: '2026-12-07', til: null, lagtTil: '2026-11-20' }] }),
        ],
      }),
    ).medarbeidere as [never, never, never]
    expect(oppstart(nina)).toEqual({ dato: '2027-01-04', lagtTil: '2026-11-28' })
    // Perioden begynte da hen ble lagt til; oppstartsdatoen flytter den ikke (utkastet til vakter står).
    expect(periodestart(nina)).toBe('2026-11-28')
    expect(oppstart(ida)).toEqual({ dato: '2026-12-10', lagtTil: I_DAG })
    expect([aktivPaa(nina, '2027-01-03'), aktivPaa(nina, '2027-01-04')]).toEqual([false, true])
    expect([ikkeBegyntPaa(nina, '2026-11-27'), ikkeBegyntPaa(nina, '2026-11-28'), ikkeBegyntPaa(nina, '2027-01-03'), ikkeBegyntPaa(nina, '2027-01-04')]).toEqual([false, true, true, false])
    expect(['2026-11-27', '2026-11-28', '2027-01-03'].map((d) => utenforPaa(nina, d))).toEqual(['Ikke registrert', 'Ikke begynt', 'Ikke begynt'])
    // Mellom to perioder er hen «Ikke aktiv», i vinduet før oppstartsdatoen «Ikke begynt».
    expect(['2026-06-01', '2026-12-05'].map((d) => utenforPaa(ida, d))).toEqual(['Ikke aktiv', 'Ikke begynt'])
    // En syntetisk medarbeider følger periodene fra serveren når den har dem.
    expect([aktivPaa(sofie, '2026-12-06'), aktivPaa(sofie, '2026-12-07'), utenforPaa(sofie, '2026-12-01')]).toEqual([false, true, 'Ikke begynt'])
    // Den første arbeidsdagen til den som ikke har begynt (#1158): til og med dagen før, og aldri uten oppstartsdato.
    expect([begynner(nina, '2026-11-28'), begynner(nina, '2027-01-03'), begynner(nina, '2027-01-04'), begynner(nina, '2027-02-01')]).toEqual(['2027-01-04', '2027-01-04', null, null])
    expect(begynner(undefined, '2026-12-01')).toBeNull()
    const [fast] = lesMedarbeidergrunnlag(grunnlag('planner', { medarbeidere: [medarbeider('fast', 'Frida Fast', { syntetisk: false, perioder: [{ fra: '2027-01-04', til: null }] })] })).medarbeidere as [never]
    expect(begynner(fast, '2026-12-01')).toBeNull()
  })

  it('leser siste arbeidsdag fra periodene: «Sluttet» dagene etter, men fortsatt i lista (#1237)', async () => {
    const { erMedFremover, iFanen, lesMedarbeidergrunnlag, slutt, sluttetPaa } = await import('../../personal/medarbeidere/modell')
    const { aktivPaa, utenforPaa } = await import('../../personal/kalender/data')
    const g = lesMedarbeidergrunnlag(
      grunnlag('planner', {
        medarbeidere: [
          medarbeider('sara', 'Sara Slutter', { syntetisk: false, perioder: [{ fra: '2026-01-01', til: '2026-11-20', medlemTil: null }] }),
          medarbeider('siv', 'Siv Snart', { syntetisk: false, perioder: [{ fra: '2026-01-01', til: '2027-01-31', medlemTil: '2027-03-01' }] }),
          medarbeider('frida', 'Frida Fast', { syntetisk: false, perioder: [{ fra: '2026-01-01', til: null }] }),
        ],
      }),
    )
    const [sara, siv, frida] = g.medarbeidere as [never, never, never]
    expect([slutt(sara), slutt(siv), slutt(frida)]).toEqual(['2026-11-20', '2027-01-31', null])
    expect([aktivPaa(sara, '2026-11-20'), aktivPaa(sara, '2026-11-21')]).toEqual([true, false])
    expect(['2026-11-20', '2026-11-21', I_DAG].map((d) => sluttetPaa(sara, d))).toEqual([false, true, true])
    expect(['2025-12-31', '2026-11-21'].map((d) => utenforPaa(sara, d))).toEqual(['Ikke registrert', 'Sluttet'])
    // Etter medlemskapet er hen «Ikke aktiv», som før.
    expect(['2027-02-01', '2027-03-02'].map((d) => utenforPaa(siv, d))).toEqual(['Sluttet', 'Ikke aktiv'])
    // Medlemskapet varer: hen står i fanen, så datoen kan fjernes.
    expect(erMedFremover(sara, I_DAG)).toBe(true)
    expect(iFanen(g).map((m) => m.id)).toEqual(['sara', 'siv', 'frida'])
  })
})
