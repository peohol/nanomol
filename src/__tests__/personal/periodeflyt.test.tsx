// @vitest-environment jsdom
/**
 * Den felles inngangen til periodeendringer (#860 del D, #864): uten
 * konflikter lagres planen uten dialog; ellers spør konsekvensdialogen i den
 * rekkefølgen planen trenger valgene (egne andre statuser, klokkeslett,
 * overtakelse av andres vakter), med «Tilbake», «Avbryt» og en plan som er
 * foreldet når den lagres. Planen regnes av den ekte `planleggPeriode`;
 * bare lagringen er byttet ut. Syntetiske medarbeidere (A = f1, B = f4, C = f5).
 */
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState, type ReactNode } from 'react'
import './hjelp'
import { added, d, makeState } from './fixtures'
import { STATUS_IDS as S } from '@delt/personal/catalog'
import { PERIODESPERRE, planleggPeriode, type Periodeoperasjon, type Periodeplan, type Periodevalg } from '@delt/personal/periodeplan'
import type { PlannerState } from '@delt/personal/types'
import { glemBildet } from '../../oppdatering/bevaring'

const I_DAG = '2026-11-24'
const MAN = '2026-11-30'
const TIR = '2026-12-01'
const ONS = '2026-12-02'
const TOR = '2026-12-03'
const FRE = '2026-12-04'

type Lagring = { utfall: 'lagret' } | { utfall: 'uendret' } | { utfall: 'foreldet'; plan: Periodeplan } | { utfall: 'avvist'; melding: string }

const t = vi.hoisted(() => ({
  state: null as unknown as PlannerState,
  lagret: [] as Periodeplan[],
  svar: [] as Lagring[],
  meldinger: [] as { tekst: string; tone?: string }[],
  sperre: null as null | { grunn: string; hva: string },
  /** Gjentakelsene (`personal-gjentakelser`) er på. */
  aktiv: true,
  /** Den innloggede: vaktplanansvarlig, eller en kollega med sin egen medarbeider. */
  hvem: { role: 'planner', meg: null } as { role: 'planner' | 'reader'; meg: string | null },
}))

vi.mock('../../personal/kalender/Kalenderdata', async () => {
  const React = await import('react')
  const Kontekst = React.createContext<unknown>(null)
  return { Kontekst, useKalender: () => React.useContext(Kontekst), useKalenderbilde: () => React.useContext(Kontekst) }
})
vi.mock('../../personal/perioder/periodeendring', () => ({
  usePeriodeendring: () => ({
    forhandsvis: (op: Periodeoperasjon, valg: Periodevalg = {}) => {
      const p = planleggPeriode({ state: t.state, ...t.hvem, today: I_DAG, serier: [], revisjon: () => 1 }, op, valg)
      return t.sperre ? { ...p, sperret: [...p.sperret, t.sperre] } : p
    },
    lagre: (plan: Periodeplan) => {
      t.lagret.push(plan)
      return Promise.resolve(t.svar.shift() ?? { utfall: 'lagret' })
    },
    serier: [],
    trengSerier: () => {},
    aktiv: t.aktiv,
  }),
}))

const { Kontekst } = (await import('../../personal/kalender/Kalenderdata')) as unknown as { Kontekst: React.Context<unknown> }
const { PeriodeflytProvider, usePeriodeflyt, nesteSteg } = await import('../../personal/perioder/Periodeflyt')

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
  t.lagret = []
  t.svar = []
  t.meldinger = []
  t.sperre = null
  t.hvem = { role: 'planner', meg: null }
})
afterEach(() => {
  cleanup()
  glemBildet()
  sessionStorage.clear()
})

/** A har mandag, B tirsdag og torsdag, C onsdag (eksempelet i #860 B1). */
function abc(): PlannerState {
  let s = makeState()
  s = added(s, d('f1', MAN, S.duty1))
  s = added(s, d('f4', TIR, S.duty1))
  s = added(s, d('f5', ONS, S.duty1))
  s = added(s, d('f4', TOR, S.duty1))
  return s
}
const vakt1: Periodeoperasjon = { art: 'kanter', periode: { medarbeider: 'f1', status: S.duty1, fra: MAN, til: MAN }, fra: MAN, til: FRE }
const ferie = (medarbeider = 'f1'): Periodeoperasjon => ({ art: 'sett', medarbeider, status: S.vacation, fra: MAN, til: FRE })

let apne: ReturnType<typeof usePeriodeflyt>['apnePeriodeendring']
let flyt: ReturnType<typeof usePeriodeflyt>
function Fanger() {
  flyt = usePeriodeflyt()
  apne = flyt.apnePeriodeendring
  return null
}
function Fake({ children }: { children: ReactNode }) {
  const [state] = useState(t.state)
  const verdi = { state, today: I_DAG, fagmiljo: 'test', role: 'planner', notify: (tekst: string, tone?: string) => t.meldinger.push({ tekst, ...(tone ? { tone } : {}) }) }
  return <Kontekst.Provider value={verdi}>{children}</Kontekst.Provider>
}
function vis(state: PlannerState) {
  t.state = state
  render(
    <Fake>
      <PeriodeflytProvider>
        <Fanger />
      </PeriodeflytProvider>
    </Fake>,
  )
}
const start = (op: Periodeoperasjon) => {
  let utfall!: Promise<string>
  act(() => {
    utfall = apne(op, { kilde: 'boble' })
  })
  return utfall
}
const dialog = (navn: string) => within(screen.getByRole('dialog', { name: navn }))

describe('den felles inngangen apnePeriodeendring', () => {
  it('lagrer en plan uten konflikter med en gang, uten dialog', async () => {
    vis(makeState())
    await expect(start(ferie())).resolves.toBe('lagret')
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(t.lagret).toHaveLength(1)
    expect(t.lagret[0]!.resultat).toMatchObject({ fra: MAN, til: FRE })
  })

  it('egne andre statuser: dialogen viser dem gruppert, og «Behold … som unntak» lagrer med det valget', async () => {
    vis(added(added(makeState(), d('f1', TIR, S.homeOffice)), d('f1', ONS, S.homeOffice)))
    const utfall = start(ferie())
    const d1 = dialog('Noen datoer har andre statuser')
    expect(document.querySelector('[data-periodekonsekvens]')!.textContent).toMatch(/Hjemmekontor/)
    expect(d1.getAllByRole('button').map((b) => b.querySelector('strong')?.textContent ?? b.textContent)).toEqual(
      expect.arrayContaining(['Erstatt eksisterende statuser', 'Behold eksisterende statuser som unntak', 'Avbryt']),
    )
    expect(t.lagret).toHaveLength(0)
    await userEvent.click(d1.getByRole('button', { name: /^Behold eksisterende statuser som unntak/ }))
    await expect(utfall).resolves.toBe('lagret')
    expect(t.lagret.map((p) => p.valg)).toEqual([{ andre: 'behold' }])
  })

  it('overtakelse (A/B/C): rutenettet viser hvem som har, overtar og mister, og bare «Bekreft overtakelse» tar vaktene', async () => {
    vis(abc())
    const utfall = start(vakt1)
    const d1 = dialog('Bekreft overtakelse')
    const rader = [...document.querySelectorAll('[data-overtakelser] [data-medarbeider]')]
    // Den som får vaktene, står først; nettoendringen per medarbeider står ved raden.
    const netto = rader.map((r) => [r.getAttribute('data-medarbeider'), r.getAttribute('data-netto')])
    expect(netto[0]).toEqual(['f1', '4'])
    expect(netto.slice(1)).toEqual(expect.arrayContaining([['f4', '-2'], ['f5', '-1']]))
    expect(rader[0]!.textContent).toMatch(/\+4/)
    await userEvent.click(d1.getByRole('button', { name: /^Bekreft overtakelse av 3 Vakt 1/ }))
    await expect(utfall).resolves.toBe('lagret')
    expect(t.lagret.map((p) => p.valg)).toEqual([{ overtakelse: 'bekreft' }])
  })

  it('«Behold andres vakter som unntak» lagrer bare dagene uten andres vakter', async () => {
    vis(abc())
    const utfall = start(vakt1)
    await userEvent.click(dialog('Bekreft overtakelse').getByRole('button', { name: /^Behold andres vakter som unntak/ }))
    await expect(utfall).resolves.toBe('lagret')
    expect(t.lagret[0]!.valg).toEqual({ overtakelse: 'behold' })
    expect(t.lagret[0]!.overtakelser).toEqual([])
  })

  it('en egen publisert vakt (#1159): dialogen navngir dagen, og «Lagre uten denne dagen» lagrer resten', async () => {
    t.hvem = { role: 'reader', meg: 'f1' }
    vis(added(makeState(), d('f1', TIR, S.duty1)))
    const utfall = start({ art: 'sett', medarbeider: 'f1', status: S.wishOff, fra: MAN, til: ONS })
    const d1 = dialog('Én dag er opptatt')
    const rad = document.querySelector(`[data-egen-vakt="${TIR}"]`)!
    expect(rad.textContent).toBe('Tirsdag 1. desember: Vakt 1')
    expect(document.querySelector('[data-periodekonsekvens="vakter"]')!.textContent).toMatch(/Bytte av vakt går via vaktplanansvarlig/)
    expect(t.lagret).toHaveLength(0)
    await userEvent.click(d1.getByRole('button', { name: /^Lagre uten denne dagen/ }))
    await expect(utfall).resolves.toBe('lagret')
    expect(t.lagret.map((p) => p.valg)).toEqual([{ vakter: 'utelat' }])
    expect(t.lagret[0]!.resultat.datoer).toEqual([MAN, ONS])
  })

  it('flere egne vakter: «Lagre uten disse dagene», og Avbryt lagrer ingenting', async () => {
    t.hvem = { role: 'reader', meg: 'f1' }
    vis(added(added(makeState(), d('f1', TIR, S.duty1)), d('f1', TOR, S.duty2)))
    const utfall = start({ art: 'sett', medarbeider: 'f1', status: S.wishOff, fra: MAN, til: FRE })
    const d1 = dialog('Noen dager er opptatt')
    expect([...document.querySelectorAll('[data-egen-vakt]')].map((x) => x.getAttribute('data-egen-vakt'))).toEqual([TIR, TOR])
    expect(d1.getByRole('button', { name: /^Lagre uten disse dagene/ })).toBeTruthy()
    await userEvent.click(d1.getByRole('button', { name: 'Avbryt' }))
    await expect(utfall).resolves.toBe('avbrutt')
    expect(t.lagret).toHaveLength(0)
  })

  it('Avbryt og Escape lagrer ingenting og gir «avbrutt»', async () => {
    vis(abc())
    let utfall = start(vakt1)
    await userEvent.click(dialog('Bekreft overtakelse').getByRole('button', { name: 'Avbryt' }))
    await expect(utfall).resolves.toBe('avbrutt')
    expect(screen.queryByRole('dialog')).toBeNull()
    utfall = start(vakt1)
    expect(screen.getByRole('dialog', { name: 'Bekreft overtakelse' })).toBeTruthy()
    await userEvent.keyboard('{Escape}')
    await expect(utfall).resolves.toBe('avbrutt')
    expect(t.lagret).toHaveLength(0)
  })

  it('valgene i rekkefølge: egne statuser først, så overtakelsen, og «Tilbake» går ett trinn tilbake', async () => {
    vis(added(abc(), d('f1', FRE, S.homeOffice)))
    const utfall = start(vakt1)
    await userEvent.click(dialog('Noen datoer har andre statuser').getByRole('button', { name: /^Erstatt eksisterende statuser/ }))
    const d2 = dialog('Bekreft overtakelse')
    await userEvent.click(d2.getByRole('button', { name: 'Tilbake' }))
    await userEvent.click(dialog('Noen datoer har andre statuser').getByRole('button', { name: /^Behold eksisterende statuser som unntak/ }))
    await userEvent.click(dialog('Bekreft overtakelse').getByRole('button', { name: /^Bekreft overtakelse av 3 Vakt 1/ }))
    await expect(utfall).resolves.toBe('lagret')
    expect(t.lagret.map((p) => p.valg)).toEqual([{ andre: 'behold', overtakelse: 'bekreft' }])
  })

  it('fokuset står på tittelen for hvert trinn, aldri på «Bekreft overtakelse», så Enter tar ingen vakter (kontrollen av #880)', async () => {
    const tittel = () => document.activeElement as HTMLElement
    vis(abc())
    let utfall = start(vakt1)
    expect(tittel().tagName).toBe('H2')
    expect(tittel().textContent).toBe('Bekreft overtakelse')
    await userEvent.keyboard('{Enter}')
    expect(t.lagret).toHaveLength(0)
    await userEvent.keyboard('{Escape}')
    await expect(utfall).resolves.toBe('avbrutt')

    // Etter «Erstatt» følger fokuset med til overtakelsestrinnet (faller ikke ut til body).
    vis(added(abc(), d('f1', FRE, S.homeOffice)))
    utfall = start(vakt1)
    expect(tittel().textContent).toBe('Noen datoer har andre statuser')
    await userEvent.click(dialog('Noen datoer har andre statuser').getByRole('button', { name: /^Erstatt eksisterende statuser/ }))
    await dialog('Bekreft overtakelse').findByRole('button', { name: /^Bekreft overtakelse av 3 Vakt 1/ })
    expect(tittel().textContent).toBe('Bekreft overtakelse')
    await userEvent.keyboard('{Enter}')
    expect(t.lagret).toHaveLength(0)
    await userEvent.keyboard('{Escape}')
    await expect(utfall).resolves.toBe('avbrutt')
  })

  it('en plan som er foreldet når den lagres, vises på nytt med beskjed, og valgene tas på nytt', async () => {
    vis(abc())
    t.svar = [{ utfall: 'foreldet', plan: null as unknown as Periodeplan }]
    const utfall = start(vakt1)
    await userEvent.click(dialog('Bekreft overtakelse').getByRole('button', { name: /^Bekreft overtakelse av 3 Vakt 1/ }))
    const d2 = dialog('Bekreft overtakelse')
    expect(d2.getByText('Kalenderen er endret mens du så på dette. Se over konsekvensene på nytt.')).toBeTruthy()
    await userEvent.click(d2.getByRole('button', { name: /^Bekreft overtakelse av 3 Vakt 1/ }))
    await expect(utfall).resolves.toBe('lagret')
    expect(t.lagret).toHaveLength(2)
  })

  it('ulike klokkeslett samme dag: dagen med begge, og valget lagres med planen', async () => {
    vis(added(makeState(), d('f1', TIR, S.duty1, { time: { start: 480, end: 720 } })))
    const utfall = start({ art: 'sett', medarbeider: 'f1', status: S.duty1, fra: MAN, til: ONS, tid: { start: 600, end: 840 } })
    const d1 = dialog('Ulike klokkeslett samme dag')
    expect(document.querySelector('[data-periodekonsekvens="tid"] .periodekonsekvens__opplysning .periodekonsekvens__meta')!.textContent).toMatch(/^08.*12.* står, 10.*14.* er nytt$/)
    await userEvent.click(d1.getByRole('button', { name: /^Behold eksisterende klokkeslett/ }))
    await expect(utfall).resolves.toBe('lagret')
    expect(t.lagret.map((p) => p.valg)).toEqual([{ tid: 'eksisterende' }])
  })

  it('ulike merknader samme dag: begge vises, og valget lagres med planen etter klokkeslettet', async () => {
    vis(added(makeState(), d('f1', TIR, S.duty1, { note: 'Telefon', time: { start: 480, end: 720 } })))
    const utfall = start({ art: 'sett', medarbeider: 'f1', status: S.duty1, fra: MAN, til: ONS, merknad: 'Kurs', tid: { start: 600, end: 840 } })
    await userEvent.click(dialog('Ulike klokkeslett samme dag').getByRole('button', { name: /^Bruk det nye klokkeslettet/ }))
    const d2 = dialog('Ulike merknader samme dag')
    expect(document.querySelector('[data-periodekonsekvens="merknad"] .periodekonsekvens__opplysning .periodekonsekvens__meta')!.textContent).toBe('«Telefon» står, «Kurs» er nytt')
    await userEvent.click(d2.getByRole('button', { name: /^Behold eksisterende merknad/ }))
    await expect(utfall).resolves.toBe('lagret')
    expect(t.lagret.map((p) => p.valg)).toEqual([{ tid: 'ny', merknad: 'eksisterende' }])
  })

  it('en plan uten valg som er foreldet, prøves én gang til av seg selv; er den foreldet igjen, gir den «feilet» og en melding (ingen ring)', async () => {
    vis(makeState())
    const foreldet = { utfall: 'foreldet' as const, plan: null as unknown as Periodeplan }
    t.svar = [foreldet, foreldet, foreldet]
    await expect(start(ferie())).resolves.toBe('feilet')
    expect(t.lagret).toHaveLength(2)
    expect(t.meldinger).toEqual([{ tekst: expect.stringMatching(/^Kalenderen ble endret igjen/), tone: 'error' }])
    expect(screen.queryByRole('dialog')).toBeNull()
    // Gikk det andre forsøket gjennom, er alt lagret.
    t.lagret = []
    t.meldinger = []
    t.svar = [foreldet]
    await expect(start(ferie())).resolves.toBe('lagret')
    expect([t.lagret.length, t.meldinger]).toEqual([2, []])
  })

  it('en plan som ikke endrer noe, gir «avbrutt» uten melding', async () => {
    vis(makeState())
    t.svar = [{ utfall: 'uendret' }]
    await expect(start(ferie())).resolves.toBe('avbrutt')
    expect([screen.queryByRole('dialog'), t.meldinger]).toEqual([null, []])
  })

  it('en avvist lagring gir feilmeldingen og «feilet»', async () => {
    vis(makeState())
    t.svar = [{ utfall: 'avvist', melding: 'Du har ikke tilgang.' }]
    await expect(start(ferie())).resolves.toBe('feilet')
    expect(t.meldinger).toEqual([{ tekst: 'Du har ikke tilgang.', tone: 'error' }])
  })

  it('en sperre viser «Kan ikke lagres» med grunnen; datoer som hentes, ventes det stille på', async () => {
    vis(makeState())
    t.sperre = { grunn: 'Testsperre.', hva: 'Gjør noe annet.' }
    const utfall = start(ferie())
    const d1 = dialog('Kan ikke lagres')
    expect(d1.getByText('Testsperre.')).toBeTruthy()
    await userEvent.click(d1.getAllByRole('button', { name: /^(Lukk|Avbryt)$/ }).at(-1)!)
    await expect(utfall).resolves.toBe('avbrutt')

    // Kalenderen hentes: ingen dialog, og planen lagres når den er hentet.
    t.sperre = PERIODESPERRE.hentes
    const neste = start(ferie())
    expect(screen.queryByRole('dialog')).toBeNull()
    t.sperre = null
    await expect(neste).resolves.toBe('lagret')
    expect(t.lagret).toHaveLength(1)
  })
})

describe('forhåndsvisningen for årsgestene', () => {
  it('gir planen fra den samme lagringen inne i kalenderen, og ingenting utenfor', async () => {
    vis(abc())
    expect(flyt.forhandsvis!(vakt1).overtakelser).toHaveLength(3)
    cleanup()
    render(<Fanger />)
    expect(flyt.forhandsvis).toBeUndefined()
    await expect(flyt.apnePeriodeendring(vakt1, { kilde: 'dra' })).resolves.toBe('avbrutt')
  })

  it('uten gjentakelsene er det ingen forhåndsvisning (gestene er av, og flervalget går dag for dag)', () => {
    t.aktiv = false
    try {
      vis(abc())
      expect([flyt.forhandsvis, flyt.serier, flyt.trengSerier]).toEqual([undefined, undefined, undefined])
    } finally {
      t.aktiv = true
    }
  })
})

describe('nesteSteg', () => {
  it('sperret før valgene, forbigående sperrer som «venter», ellers det første valget som mangler', () => {
    t.state = abc()
    const p = planleggPeriode({ state: t.state, ...t.hvem, today: I_DAG, serier: [], revisjon: () => 1 }, vakt1, {})
    expect(nesteSteg(p)).toBe('overtakelse')
    expect(nesteSteg({ ...p, valg: { overtakelse: 'bekreft' } })).toBeNull()
    expect(nesteSteg({ ...p, sperret: [PERIODESPERRE.hentes, PERIODESPERRE.serien] })).toBe('venter')
    expect(nesteSteg({ ...p, sperret: [PERIODESPERRE.hentes, PERIODESPERRE.tom] })).toBe('sperret')
  })
})
