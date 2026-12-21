// @vitest-environment jsdom
/**
 * Aktivitetseditoren, målgruppevalget og lesevisningen etter §10.3 i
 * docs/personal-aktiviteter.md (#701, løp B; A-AKT-UX-03, A-AKT-UX-04 og
 * A-GJT-UX-01), uten database: det som sendes, kontrolleres i kallet til
 * `personal_opprett_aktivitet`. Bare syntetiske medarbeidere.
 */
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { STATUS_BARE_EGEN, type Aktivitetsforekomst, type Aktivitetskategori, type Malgruppe } from '@delt/personal/aktiviteter'
import type { RuleSet, StaffCategory } from '@delt/personal/types'
import { glemBildet, taBilde } from '../../oppdatering/bevaring'
import { medPekerhendelser, trykkPaaValg } from '../hjelp/pekerhendelser'
import { sporVedUtlasting } from '../hjelp/utlasting'

const t = vi.hoisted(() => ({ kall: [] as { funksjon: string; argumenter: Record<string, unknown> }[] }))

vi.mock('../../auth/klient', () => ({
  klient: () => ({
    rpc: async (funksjon: string, argumenter: Record<string, unknown>) => {
      t.kall.push({ funksjon, argumenter })
      return { data: { serier: [], logg: null }, error: null }
    },
  }),
}))

const { Aktivitetsredigering } = await import('../../personal/aktiviteter/Aktivitetsredigering')
const { Aktivitetsdetalj } = await import('../../personal/aktiviteter/Aktivitetsdetalj')
const { gjelderMeg, Malgruppevalg, malgruppegrunnlag, personergrupper, UTENFOR_MALGRUPPEN } = await import('../../personal/aktiviteter/Malgruppevalg')
const { Gjentavelger } = await import('../../personal/gjentakelse/Gjentavalg')
type Malgruppegrunnlag = import('../../personal/aktiviteter/Malgruppevalg').Malgruppegrunnlag

beforeAll(() => {
  medPekerhendelser()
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
  glemBildet()
  sessionStorage.clear()
  t.kall = []
})

const I_DAG = '2026-12-07'
const KATEGORIER: Aktivitetskategori[] = [
  { nokkel: 'mote', navn: 'Møter', ikon: 'kaffe', aktiv: true },
  { nokkel: 'sosialt', navn: 'Sosialt', ikon: 'heart', aktiv: true },
  { nokkel: 'informasjon', navn: 'Informasjon', ikon: 'info2', aktiv: true },
]
const S = { lege: 'a0000000-0000-4000-8000-000000000001', bio: 'a0000000-0000-4000-8000-000000000002', ingen: 'a0000000-0000-4000-8000-000000000003', vektet: 'a0000000-0000-4000-8000-000000000004' }
const STILLINGER: StaffCategory[] = [
  { id: S.lege, name: 'Overlege', short: 'Overlege' },
  { id: S.bio, name: 'Bioingeniør', short: 'Bioingeniør' },
  { id: S.vektet, name: 'LIS', short: 'LIS' },
  { id: S.ingen, name: 'Sekretær', short: 'Sekretær' },
]
const P = {
  ada: 'b0000000-0000-4000-8000-000000000001',
  bo: 'b0000000-0000-4000-8000-000000000002',
  cy: 'b0000000-0000-4000-8000-000000000003',
  dag: 'b0000000-0000-4000-8000-000000000004',
  eva: 'b0000000-0000-4000-8000-000000000005',
}

/** Et syntetisk grunnlag som `personal_grunnlag` gir det: Eva har sluttet, Dag har ingen stilling, LIS har bare en rollevekt; den innloggede er Ada (`meg`). */
const grunnlag = (meg: string | null = P.ada, rolle: 'reader' | 'planner' = 'reader') =>
  malgruppegrunnlag({
    rolle,
    svar: {
      i_dag: I_DAG,
      meg,
      kategorier: STILLINGER,
      regelsett: [{ version: 1, effectiveFrom: '2026-01-01', groups: [], statuses: [], staffing: [{ statusId: 'vakt', perWeekday: [1, 1, 1, 1, 1, 0, 0], onHolidays: false, categoryWeights: { [S.vektet]: 2 } }] }],
      medarbeidere: [
        { id: P.bo, navn: 'Bo Berg', stilling: S.bio, syntetisk: true, aktiv_fra: '2026-01-01', perioder: [{ fra: '2026-01-01', til: null }] },
        { id: P.ada, navn: 'Ada Aas', stilling: S.lege, syntetisk: true, aktiv_fra: '2026-01-01', perioder: [{ fra: '2026-01-01', til: null }] },
        { id: P.cy, navn: 'Cy Ask', stilling: S.lege, syntetisk: true, aktiv_fra: '2026-01-01', perioder: [{ fra: '2026-01-01', til: null }] },
        { id: P.dag, navn: 'Dag Dal', stilling: null, syntetisk: true, aktiv_fra: '2026-01-01', perioder: [{ fra: '2026-01-01', til: null }] },
        { id: P.eva, navn: 'Eva Eng', stilling: S.bio, syntetisk: true, aktiv_fra: '2026-01-01', aktiv_til: '2026-11-30', perioder: [{ fra: '2026-01-01', til: '2026-11-30' }] },
      ],
    },
  })

describe('grunnlaget for målgruppen', () => {
  it('har stillingene fagmiljøet bruker, også en uten innehavere med rollevekt, men ikke resten av appens', () => {
    const g = grunnlag()
    expect(g.lokaleStillinger.map((s) => s.name)).toEqual(['Overlege', 'Bioingeniør', 'LIS'])
    expect(g.stillinger).toHaveLength(4)
    expect(g.personer.find((p) => p.id === P.eva)!.fremover).toBe(false)
    expect(g.personer.find((p) => p.id === P.ada)!.fremover).toBe(true)
  })

  it('grupperer personene etter stillingen, alfabetisk i gruppen, med «Uten stilling» sist', () => {
    const g = grunnlag()
    expect(personergrupper(g.personer.filter((p) => p.fremover), g.stillinger).map((x) => [x.navn, x.personer.map((p) => p.navn)])).toEqual([
      ['Overlege', ['Ada Aas', 'Cy Ask']],
      ['Bioingeniør', ['Bo Berg']],
      ['Uten stilling', ['Dag Dal']],
    ])
  })
})

function Malgruppe({ fra, g = grunnlag(), onEndre = () => {} }: { fra: Malgruppe; g?: Malgruppegrunnlag; onEndre?: (m: Malgruppe) => void }) {
  return <Malgruppevalg navn="prove" malgruppe={fra} grunnlag={g} onEndre={onEndre} />
}

describe('«Hvem gjelder den?»', () => {
  it('velger personer med hele pillen, viser avmerkingen og antallet, og husker valget over et bytte', async () => {
    const onEndre = vi.fn()
    const { rerender } = render(<Malgruppe fra={{ type: 'personer', personer: [] }} onEndre={onEndre} />)
    expect(screen.getByText('Ingen personer valgt')).toBeTruthy()
    // Gruppene, alfabetisk, uten Eva som har sluttet.
    const navnI = (gruppe: string) => within(screen.getByRole('group', { name: gruppe })).getAllByRole('checkbox').map((c) => c.getAttribute('aria-label') ?? c.closest('label')!.querySelector('.malgruppe__navn')!.textContent)
    expect(navnI('Overlege')).toEqual(['Ada Aas', 'Cy Ask'])
    expect(navnI('Uten stilling')).toEqual(['Dag Dal'])
    expect(screen.queryByText('Eva Eng')).toBeNull()
    await userEvent.click(screen.getByText('Cy Ask'))
    expect(onEndre).toHaveBeenLastCalledWith({ type: 'personer', personer: [P.cy] })

    rerender(<Malgruppe fra={{ type: 'personer', personer: [P.cy] }} onEndre={onEndre} />)
    const cy = screen.getByRole('checkbox', { name: 'Cy Ask' }) as HTMLInputElement
    expect(cy.checked).toBe(true)
    expect(cy.closest('label')!.hasAttribute('data-valgt')).toBe(true)
    expect(screen.getByText('1 person valgt')).toBeTruthy()

    // Til «Alle» og tilbake: personene står.
    trykkPaaValg('Alle')
    expect(onEndre).toHaveBeenLastCalledWith({ type: 'alle' })
    rerender(<Malgruppe fra={{ type: 'alle' }} onEndre={onEndre} />)
    trykkPaaValg('Personer')
    expect(onEndre).toHaveBeenLastCalledWith({ type: 'personer', personer: [P.cy] })
    expect(Object.keys(taBilde().verdier).some((n) => n.endsWith('/malgruppe'))).toBe(true)
  })

  it('velger med tastaturet', async () => {
    const onEndre = vi.fn()
    render(<Malgruppe fra={{ type: 'personer', personer: [] }} onEndre={onEndre} />)
    screen.getByRole('checkbox', { name: 'Ada Aas' }).focus()
    await userEvent.keyboard(' ')
    expect(onEndre).toHaveBeenLastCalledWith({ type: 'personer', personer: [P.ada] })
  })

  it('fjerner ikke en valgt person som har sluttet, eller en ukjent, lydløst', async () => {
    const ukjent = 'b0000000-0000-4000-8000-0000000000ff'
    const onEndre = vi.fn()
    render(<Malgruppe fra={{ type: 'personer', personer: [P.eva, ukjent] }} onEndre={onEndre} />)
    const eva = screen.getByRole('checkbox', { name: /Eva Eng/ }) as HTMLInputElement
    expect(eva.checked).toBe(true)
    expect(eva.closest('label')!.textContent).toContain('sluttet')
    expect((screen.getByRole('checkbox', { name: /Ukjent medarbeider/ }) as HTMLInputElement).checked).toBe(true)
    expect(screen.getByText('2 personer valgt')).toBeTruthy()
    await userEvent.click(eva)
    expect(onEndre).toHaveBeenLastCalledWith({ type: 'personer', personer: [ukjent] })
  })

  it('har stillingene fagmiljøet bruker, og beholder en valgt som ikke lenger er i bruk', async () => {
    const onEndre = vi.fn()
    render(<Malgruppe fra={{ type: 'stillinger', stillinger: [S.ingen] }} onEndre={onEndre} />)
    const navn = screen.getAllByRole('checkbox').map((c) => c.closest('label')!.textContent)
    expect(navn).toEqual(['Overlege', 'Bioingeniør', 'LIS', 'Sekretærikke i bruk'])
    await userEvent.click(screen.getByRole('checkbox', { name: 'LIS' }))
    expect(onEndre).toHaveBeenLastCalledWith({ type: 'stillinger', stillinger: [S.ingen, S.vektet] })
  })
})

describe('når den innloggede ikke er med i målgruppen (§3.2)', () => {
  it('gjelder meg som `personal.angaar`: alle, valgt som person, eller stillingen jeg har nå', () => {
    const g = grunnlag()
    expect(g.meg).toEqual({ id: P.ada, stilling: S.lege })
    expect(gjelderMeg({ type: 'alle' }, g)).toBe(true)
    expect(gjelderMeg({ type: 'personer', personer: [P.cy, P.ada] }, g)).toBe(true)
    expect(gjelderMeg({ type: 'personer', personer: [P.cy, P.bo] }, g)).toBe(false)
    expect(gjelderMeg({ type: 'stillinger', stillinger: [S.lege] }, g)).toBe(true)
    expect(gjelderMeg({ type: 'stillinger', stillinger: [S.bio] }, g)).toBe(false)
    // Uten egen medarbeider her angår ingen aktivitet den innloggede.
    expect(gjelderMeg({ type: 'alle' }, grunnlag(null))).toBe(false)
  })

  it('sier i valget at aktiviteten ikke vises i kalenderen, og hvor den er, bare når noen er valgt og jeg ikke er med', () => {
    const { rerender } = render(<Malgruppe fra={{ type: 'personer', personer: [P.cy] }} />)
    expect(screen.getByText(UTENFOR_MALGRUPPEN)).toBeTruthy()
    rerender(<Malgruppe fra={{ type: 'personer', personer: [P.cy, P.ada] }} />)
    expect(screen.queryByText(UTENFOR_MALGRUPPEN)).toBeNull()
    rerender(<Malgruppe fra={{ type: 'personer', personer: [] }} />)
    expect(screen.queryByText(UTENFOR_MALGRUPPEN)).toBeNull()
    rerender(<Malgruppe fra={{ type: 'stillinger', stillinger: [S.bio] }} />)
    expect(screen.getByText(UTENFOR_MALGRUPPEN)).toBeTruthy()
    rerender(<Malgruppe fra={{ type: 'alle' }} />)
    expect(screen.queryByText(UTENFOR_MALGRUPPEN)).toBeNull()
  })

  it('sier det også i meldingen etter lagringen, så lagringen ikke ser ut til å utebli', async () => {
    const onUtfort = vi.fn()
    render(<Editor onUtfort={onUtfort} />)
    await userEvent.type(screen.getByLabelText('Tittel'), 'Fagmøte')
    trykkPaaValg('Personer')
    await userEvent.click(screen.getByText('Cy Ask'))
    await userEvent.click(screen.getByRole('button', { name: 'Lagre' }))
    expect(t.kall.at(-1)!.argumenter).toMatchObject({ aktivitet: expect.objectContaining({ malgruppe: { type: 'personer', personer: [P.cy] } }) })
    expect(onUtfort).toHaveBeenLastCalledWith(expect.anything(), 'Ny aktivitet «Fagmøte»', `Aktiviteten er lagret. ${UTENFOR_MALGRUPPEN}`)
  })

  it('spør før fanen lukkes mens aktiviteten er endret og ikke lagret, og ikke ellers (#941)', async () => {
    render(<Editor />)
    expect(sporVedUtlasting()).toBe(false)
    await userEvent.type(screen.getByLabelText('Tittel'), 'Fagmøte')
    expect(sporVedUtlasting()).toBe(true)
    await userEvent.clear(screen.getByLabelText('Tittel'))
    expect(sporVedUtlasting()).toBe(false)
    await userEvent.type(screen.getByLabelText('Tittel'), 'Fagmøte')
    await userEvent.click(screen.getByRole('button', { name: 'Lagre' }))
    await waitFor(() => expect(t.kall.length).toBeGreaterThan(0))
    await waitFor(() => expect(sporVedUtlasting()).toBe(false))
  })

  it('sier ingenting om kalenderen når aktiviteten er synlig for alle (#828), verken i valget eller etter lagringen', async () => {
    render(<Malgruppe fra={{ type: 'personer', personer: [P.cy], synlig: true }} />)
    expect(screen.queryByText(UTENFOR_MALGRUPPEN)).toBeNull()
    cleanup()

    const onUtfort = vi.fn()
    render(<Editor onUtfort={onUtfort} />)
    await userEvent.type(screen.getByLabelText('Tittel'), 'Fagmøte')
    trykkPaaValg('Personer')
    await userEvent.click(screen.getByText('Cy Ask'))
    expect(screen.getByText(UTENFOR_MALGRUPPEN)).toBeTruthy()
    await userEvent.click(screen.getByRole('switch', { name: 'Synlig for alle' }))
    expect(screen.queryByText(UTENFOR_MALGRUPPEN)).toBeNull()
    await userEvent.click(screen.getByRole('button', { name: 'Lagre' }))
    expect(t.kall.at(-1)!.argumenter).toMatchObject({ aktivitet: expect.objectContaining({ malgruppe: { type: 'personer', personer: [P.cy], synlig: true } }) })
    expect(onUtfort).toHaveBeenLastCalledWith(expect.anything(), 'Ny aktivitet «Fagmøte»', 'Aktiviteten er lagret.')
  })

  it('lar en medarbeider gi bare seg selv en status, og en vaktplanansvarlig gi den til andre (#828, §8.4)', async () => {
    expect(grunnlag().redigererAlle).toBe(false)
    expect(grunnlag(P.ada, 'planner').redigererAlle).toBe(true)
    const status = () => screen.getByLabelText(/Gir status/) as HTMLSelectElement

    render(<Editor regler={REGLER} />)
    await userEvent.type(screen.getByLabelText('Tittel'), 'Kurs')
    expect(status().disabled).toBe(true)
    trykkPaaValg('Personer')
    await userEvent.click(screen.getByText('Ada Aas'))
    expect(status().disabled).toBe(false)
    fireEvent.change(status(), { target: { value: 'borte' } })
    // Tas en kollega med, kan statusen ikke lagres; den kan bare tas bort.
    await userEvent.click(screen.getByText('Cy Ask'))
    await userEvent.click(screen.getByRole('button', { name: 'Lagre' }))
    expect(screen.getByText(STATUS_BARE_EGEN)).toBeTruthy()
    expect(t.kall).toEqual([])
    await userEvent.click(screen.getByText('Cy Ask'))
    await userEvent.click(screen.getByRole('button', { name: 'Lagre' }))
    expect(t.kall.at(-1)!.argumenter).toMatchObject({ aktivitet: expect.objectContaining({ malgruppe: { type: 'personer', personer: [P.ada], status: 'borte' } }) })
    cleanup()

    render(<Editor regler={REGLER} g={grunnlag(P.ada, 'planner')} />)
    await userEvent.type(screen.getByLabelText('Tittel'), 'Kurs')
    fireEvent.change(status(), { target: { value: 'borte' } })
    await userEvent.click(screen.getByRole('button', { name: 'Lagre' }))
    expect(t.kall.at(-1)!.argumenter).toMatchObject({ aktivitet: expect.objectContaining({ malgruppe: { type: 'alle', status: 'borte' } }) })
  })

  it('har den korte meldingen når aktiviteten gjelder meg', async () => {
    const onUtfort = vi.fn()
    render(<Editor onUtfort={onUtfort} />)
    await userEvent.type(screen.getByLabelText('Tittel'), 'Julelunsj')
    await userEvent.click(screen.getByRole('button', { name: 'Lagre' }))
    expect(onUtfort).toHaveBeenLastCalledWith(expect.anything(), 'Ny aktivitet «Julelunsj»', 'Aktiviteten er lagret.')
  })
})

/** Borte kan gis av en aktivitet (uten bemanning), vakt ikke (#828). */
const REGLER = {
  version: 1,
  effectiveFrom: '2026-01-01',
  groups: [],
  statuses: [
    { id: 'borte', name: 'Borte', icon: 'borte', tone: 'fravar', group: 'absent', active: true },
    { id: 'vakt', name: 'Vakt', icon: 'vakt', tone: 'vakt', group: 'present', active: true },
  ],
  staffing: [{ statusId: 'vakt', perWeekday: [1, 1, 1, 1, 1, 0, 0], onHolidays: false }],
} as unknown as RuleSet

function Editor({ onUtfort, g = grunnlag(), regler }: { onUtfort?: (svar: unknown, label: string, ferdig: string) => void; g?: Malgruppegrunnlag; regler?: RuleSet }) {
  return (
    <Aktivitetsredigering
      fagmiljo="f0000000-0000-4000-8000-000000000001"
      maal={{ slag: 'ny', dato: '2026-12-09' }}
      iDag={I_DAG}
      kategorier={KATEGORIER}
      malgrupper={g}
      regler={regler}
      onEndret={() => {}}
      onUtfort={onUtfort}
      onLukk={() => {}}
    />
  )
}

describe('aktivitetseditoren', () => {
  it('har fire bolker, kategorien som valg med ikon og «Hele dagen» valgt for en ny aktivitet', () => {
    render(<Editor />)
    const d = within(screen.getByRole('dialog', { name: /Ny aktivitet/ }))
    const kategorier = d.getByRole('slider', { name: 'Kategori' }).closest('.trinnbryter')!
    expect([...kategorier.querySelectorAll('.trinnbryter__valg')].filter((v) => KATEGORIER.some((k) => v.textContent === k.navn))).toHaveLength(3)
    expect(kategorier.querySelectorAll('.trinnbryter__symbol .ikon')).toHaveLength(3)
    expect((d.getByRole('checkbox', { name: 'Hele dagen' }) as HTMLInputElement).checked).toBe(true)
    expect(d.queryByLabelText('Fra')).toBeNull()
    expect(d.getByRole('group', { name: 'Tidspunkt' })).toBeTruthy()
    expect(d.getByLabelText('Gjenta')).toBeTruthy()
    expect(d.getByRole('slider', { name: 'Hvem gjelder den?' })).toBeTruthy()
    // Beskrivelsen står rett under tittelen.
    const felt = d.getAllByRole('textbox').map((f) => f.id)
    expect(felt.indexOf(d.getByLabelText('Tittel').id) + 1).toBe(felt.indexOf(d.getByLabelText(/Beskrivelse/).id))
  })

  it('lagrer heldag, og gir klokkeslettet tilbake når «Hele dagen» tas bort igjen', async () => {
    render(<Editor />)
    await userEvent.type(screen.getByLabelText('Tittel'), 'Julelunsj')
    const heldag = screen.getByRole('checkbox', { name: 'Hele dagen' })
    await userEvent.click(heldag)
    expect((screen.getByLabelText('Fra') as HTMLInputElement).value).toBe('09:00')
    fireEvent.change(screen.getByLabelText('Fra'), { target: { value: '11:30' } })
    await userEvent.click(heldag)
    expect(screen.queryByLabelText('Fra')).toBeNull()
    await userEvent.click(heldag)
    expect((screen.getByLabelText('Fra') as HTMLInputElement).value).toBe('11:30')
    await userEvent.click(heldag)
    await userEvent.click(screen.getByRole('button', { name: 'Lagre' }))
    expect(t.kall.at(-1)!.argumenter).toMatchObject({ aktivitet: expect.objectContaining({ tittel: 'Julelunsj', fra: null, til: null, start: '2026-12-09', dager: 1 }) })
  })

  it('lar sluttdatoen følge startdatoen, og beholder et valgt tidsrom over flere dager', async () => {
    render(<Editor />)
    const start = screen.getByLabelText('Dato') as HTMLInputElement
    const slutt = screen.getByLabelText('Til og med') as HTMLInputElement
    expect(slutt.value).toBe('2026-12-09')
    fireEvent.change(start, { target: { value: '2026-12-10' } })
    expect(slutt.value).toBe('2026-12-10')
    fireEvent.change(slutt, { target: { value: '2026-12-12' } })
    fireEvent.change(start, { target: { value: '2026-12-14' } })
    expect(slutt.value).toBe('2026-12-16')
  })
})

describe('den felles gjentakelsesdialogen', () => {
  it('rommer to sifre i intervallet og tre i antallet, og har enheten som valg rett til høyre', async () => {
    render(<Gjentavelger navn="prove" start="2026-12-08" regel={null} onEndre={() => {}} />)
    await userEvent.selectOptions(screen.getByLabelText('Gjenta'), 'Tilpasset …')
    const d = within(screen.getByRole('dialog', { name: /Tilpasset gjentakelse/ }))
    const intervall = d.getByLabelText('Intervall') as HTMLInputElement
    await userEvent.clear(intervall)
    await userEvent.type(intervall, '123')
    expect(intervall.value).toBe('12')
    // Enheten står i samme rad som «Gjentas hver».
    expect(intervall.parentElement!.contains(d.getByRole('slider', { name: 'Enhet' }))).toBe(true)
    await userEvent.click(d.getByRole('radio', { name: 'Etter et antall ganger' }))
    const antall = d.getByLabelText('Antall ganger') as HTMLInputElement
    await userEvent.clear(antall)
    await userEvent.type(antall, '7300')
    expect(antall.value).toBe('730')
    await userEvent.clear(intervall)
    await userEvent.type(intervall, '2')
    expect(d.getByText(/uke på tirsdag, 730 ganger$/, { selector: 'p' })).toBeTruthy()
  })

  it('kan velge «Tilpasset …» igjen etter at dialogen er avbrutt', async () => {
    render(<Gjentavelger navn="prove" start="2026-12-08" regel={null} onEndre={() => {}} />)
    const gjenta = screen.getByLabelText('Gjenta') as HTMLSelectElement
    await userEvent.selectOptions(gjenta, 'Tilpasset …')
    expect(gjenta.value).toBe('ingen')
    await userEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Avbryt' }))
    expect(screen.queryByRole('dialog')).toBeNull()
    await userEvent.selectOptions(gjenta, 'Tilpasset …')
    expect(screen.getByRole('dialog', { name: /Tilpasset gjentakelse/ })).toBeTruthy()
  })
})

describe('lesevisningen', () => {
  it('har samme oppbygging uten kontroller, og beskrivelsen som ren tekst', () => {
    const f: Aktivitetsforekomst = {
      id: 'r:2026-12-09',
      dato: '2026-12-09',
      sluttdato: '2026-12-09',
      fra: null,
      til: null,
      tittel: 'Julelunsj',
      beskrivelse: 'Kantina\n<b>kl. 12</b>',
      kategori: KATEGORIER[1]!,
      gjentas: true,
      endret: false,
      omfang: { type: 'fagmiljo', id: 'f', navn: 'Sandkasse' },
      kan_endre: false,
    }
    render(<Aktivitetsdetalj forekomst={f} onLukk={() => {}} />)
    const d = within(screen.getByRole('dialog', { name: /Julelunsj/ }))
    expect(d.getAllByRole('button').map((b) => b.textContent)).not.toContain('Lagre')
    expect(d.queryByRole('textbox')).toBeNull()
    expect(d.queryByRole('radio')).toBeNull()
    expect(d.getByText(/Kantina/).textContent).toBe('Kantina\n<b>kl. 12</b>')
    expect(d.getByText('Sosialt')).toBeTruthy()
    expect(d.getByText('Del av en serie')).toBeTruthy()
  })
})

describe('en aktivitet på en dato som har passert (§13)', () => {
  const passert = (a: Partial<import('@delt/personal/aktiviteter').Aktivitetsserie> = {}): import('@delt/personal/aktiviteter').Aktivitetsserie => ({
    id: 'c0000000-0000-4000-8000-000000000001',
    rot: 'c0000000-0000-4000-8000-000000000001',
    revisjon: 1,
    omfang: { type: 'fagmiljo', id: 'f', navn: 'Sandkasse' },
    kategori: KATEGORIER[0]!,
    tittel: 'Fagmøte i fjor',
    beskrivelse: null,
    start: '2026-12-01',
    gyldig_fra: null,
    slutt: null,
    dager: 1,
    fra: null,
    til: null,
    regel: null,
    malgruppe: { type: 'alle' },
    eier: { id: 'konto' },
    opprettet_av: { id: 'konto' },
    opprettet_kl: '2026-11-01T10:00:00Z',
    endret_kl: '2026-11-01T10:00:00Z',
    unntak: [],
    opprinnelig: null,
    ...a,
  })
  const rediger = (serie: import('@delt/personal/aktiviteter').Aktivitetsserie, opprinnelig = '2026-12-01') =>
    render(
      <Aktivitetsredigering
        fagmiljo="f0000000-0000-4000-8000-000000000001"
        maal={{ slag: 'forekomst', serie, opprinnelig }}
        iDag={I_DAG}
        kategorier={KATEGORIER}
        malgrupper={grunnlag()}
        onEndret={() => {}}
        onLukk={() => {}}
      />,
    )

  it('kan legges inn på en tidligere dato', async () => {
    render(
      <Aktivitetsredigering
        fagmiljo="f0000000-0000-4000-8000-000000000001"
        maal={{ slag: 'ny', dato: '2026-12-01' }}
        iDag={I_DAG}
        kategorier={KATEGORIER}
        malgrupper={grunnlag()}
        onEndret={() => {}}
        onLukk={() => {}}
      />,
    )
    const dato = screen.getByLabelText('Dato') as HTMLInputElement
    expect([dato.value, dato.min]).toEqual(['2026-12-01', ''])
    fireEvent.change(dato, { target: { value: '2026-11-20' } })
    await userEvent.type(screen.getByLabelText('Tittel'), 'Kurs')
    await userEvent.click(screen.getByRole('button', { name: 'Lagre' }))
    expect(t.kall.at(-1)).toMatchObject({ funksjon: 'personal_opprett_aktivitet', argumenter: { aktivitet: expect.objectContaining({ tittel: 'Kurs', start: '2026-11-20' }) } })
  })

  it('åpnes i redigeringen for eieren, med Lagre og Slett, og endres i sin helhet', async () => {
    rediger(passert())
    const d = within(screen.getByRole('dialog', { name: 'Endre aktivitet' }))
    expect(d.getByRole('button', { name: 'Slett' })).toBeTruthy()
    const tittel = d.getByLabelText('Tittel')
    await userEvent.clear(tittel)
    await userEvent.type(tittel, 'Fagmøte (rettet)')
    await userEvent.click(d.getByRole('button', { name: 'Lagre' }))
    expect(t.kall.at(-1)).toMatchObject({
      funksjon: 'personal_endre_aktivitet',
      argumenter: { omfang: 'hele', dato: '2026-12-01', aktivitet: expect.objectContaining({ tittel: 'Fagmøte (rettet)', start: '2026-12-01' }) },
    })
  })

  it('i en serie: «Bare denne dagen» og «Denne og alle fremtidige», ikke «Hele gjentakelsen», som gjelder fra i dag', async () => {
    rediger(passert({ regel: { frekvens: 'uke', intervall: 1, ukedager: [2], slutt: { type: 'aldri' } } }))
    await userEvent.click(screen.getByRole('button', { name: 'Slett' }))
    const valg = within(screen.getByRole('dialog', { name: 'Slette gjentakelse' }))
    expect(valg.getAllByRole('radio').map((r) => r.parentElement!.textContent)).toEqual(['Bare denne dagen (01.12.2026)', 'Denne og alle fremtidige'])
    await userEvent.click(valg.getByRole('radio', { name: 'Denne og alle fremtidige' }))
    await userEvent.click(valg.getByRole('button', { name: 'OK' }))
    expect(t.kall.at(-1)).toMatchObject({ funksjon: 'personal_slett_aktivitet', argumenter: { omfang: 'fremtidige', dato: '2026-12-01' } })
  })
})
