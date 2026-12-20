// @vitest-environment jsdom
/**
 * Synligheten, statusen og flyttingen av aktivitetene i appen (#828,
 * docs/personal-aktiviteter.md §12), uten database: tilleggene i målgruppen,
 * vurderingen av et slipp, kilden og målet i elementene, spørsmålene og
 * «Slå av for meg». Det som sendes, kontrolleres i kallet. Bare syntetiske data.
 */
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { kanGiStatusTil, medTillegg, type Aktivitetsforekomst, type Malgruppe } from '@delt/personal/aktiviteter'
import type { StatusDefinition } from '@delt/personal/types'

const t = vi.hoisted(() => ({ kall: [] as { funksjon: string; argumenter: Record<string, unknown> }[] }))

vi.mock('../../auth/klient', () => ({
  klient: () => ({
    rpc: async (funksjon: string, argumenter: Record<string, unknown>) => {
      t.kall.push({ funksjon, argumenter })
      return { data: { bortvalgt: argumenter.bort ? (argumenter.alle ? 'alle' : 'denne') : undefined }, error: null }
    },
  }),
}))

const { aktivitetsstart, kildeFra, malFra, vurderAktivitet } = await import('../../personal/kalender/flytting/flytt')
const { Malgruppetillegg, Statusbortvalg, statuserSomKanGis } = await import('../../personal/aktiviteter/Aktivitetsstatusvalg')
const { Sporsmalstekst } = await import('../../personal/aktiviteter/Aktivitetsstatus')

const I_DAG = '2026-12-09'
const BORTE: StatusDefinition = { id: 'borte', name: 'Borte', icon: 'borte', tone: 'fravar', group: 'absent', active: true } as StatusDefinition
const VAKT: StatusDefinition = { id: 'vakt', name: 'Vakt', icon: 'vakt', tone: 'vakt', group: 'present', active: true } as StatusDefinition
const REGLER = { version: 1, effectiveFrom: '2026-01-01', groups: [], statuses: [BORTE, VAKT], staffing: [{ statusId: 'vakt', perWeekday: [1, 1, 1, 1, 1, 0, 0], onHolidays: false }] }

const forekomst = (x: Partial<Aktivitetsforekomst> = {}): Aktivitetsforekomst =>
  ({
    id: `r0000000-0000-4000-8000-000000000001:2026-12-14`,
    dato: '2026-12-14',
    sluttdato: '2026-12-14',
    fra: null,
    til: null,
    tittel: 'Fagdag',
    beskrivelse: null,
    kategori: { nokkel: 'mote', navn: 'Møter', ikon: 'kaffe', aktiv: true },
    gjentas: false,
    endret: false,
    omfang: { type: 'fagmiljo', id: 'f', navn: 'Fagmiljø' },
    kan_endre: true,
    gjelder_meg: true,
    status: 'borte',
    ...x,
  }) as Aktivitetsforekomst

beforeAll(() => {
  HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) {
    this.setAttribute('open', '')
  }
  HTMLDialogElement.prototype.close ??= function (this: HTMLDialogElement) {
    this.removeAttribute('open')
    this.dispatchEvent(new Event('close'))
  }
})
beforeEach(() => {
  t.kall = []
})
/** Teksten med ett mellomrom der ikonene står. */
const tekst = (el: HTMLElement) => el.textContent!.replace(/\s+/g, ' ')
afterEach(cleanup)

describe('tilleggene i målgruppen', () => {
  it('tar med «synlig» bare når den ikke gjelder alle, og bare det som er valgt', () => {
    const personer: Malgruppe = { type: 'personer', personer: ['a'] }
    expect(medTillegg(personer, { synlig: true, status: 'borte' })).toEqual({ type: 'personer', personer: ['a'], synlig: true, status: 'borte' })
    expect(medTillegg({ type: 'alle', synlig: true } as Malgruppe, { synlig: true })).toEqual({ type: 'alle' })
    expect(medTillegg({ ...personer, synlig: true, status: 'borte' }, {})).toEqual(personer)
  })

  it('gir bare statusene uten bemanning å velge', () => {
    expect(statuserSomKanGis(REGLER as never).map((s) => s.id)).toEqual(['borte'])
    expect(statuserSomKanGis(null)).toEqual([])
  })

  it('«Synlig for alle» står bare for utvalgte, og statusen velges eller tas bort', async () => {
    const onEndre = vi.fn()
    const { rerender } = render(<Malgruppetillegg malgruppe={{ type: 'alle' }} statuser={[BORTE]} alleStatuser={[BORTE, VAKT]} kanGi onEndre={onEndre} />)
    expect(screen.queryByRole('switch', { name: 'Synlig for alle' })).toBeNull()
    fireEvent.change(screen.getByLabelText(/Gir status/), { target: { value: 'borte' } })
    expect(onEndre).toHaveBeenLastCalledWith({ type: 'alle', status: 'borte' })

    rerender(<Malgruppetillegg malgruppe={{ type: 'personer', personer: ['a'], status: 'borte' }} statuser={[BORTE]} alleStatuser={[BORTE, VAKT]} kanGi onEndre={onEndre} />)
    await userEvent.click(screen.getByRole('switch', { name: 'Synlig for alle' }))
    expect(onEndre).toHaveBeenLastCalledWith({ type: 'personer', personer: ['a'], synlig: true, status: 'borte' })
    fireEvent.change(screen.getByLabelText(/Gir status/), { target: { value: '' } })
    expect(onEndre).toHaveBeenLastCalledWith({ type: 'personer', personer: ['a'] })
  })

  it('en valgt status som ikke lenger kan gis, står som valg', () => {
    render(<Malgruppetillegg malgruppe={{ type: 'alle', status: 'vakt' }} statuser={[BORTE]} alleStatuser={[BORTE, VAKT]} kanGi onEndre={() => {}} />)
    expect(screen.getAllByRole('option').map((o) => o.textContent)).toEqual(['Ingen status', 'Borte', 'Vakt'])
  })

  it('uten retten til å gi andre status er valget stengt, og en valgt status kan bare tas bort', () => {
    const onEndre = vi.fn()
    const { rerender } = render(<Malgruppetillegg malgruppe={{ type: 'alle' }} statuser={[BORTE]} alleStatuser={[BORTE, VAKT]} kanGi={false} onEndre={onEndre} />)
    expect((screen.getByLabelText(/Gir status/) as HTMLSelectElement).disabled).toBe(true)
    expect(screen.getByText(/Bare vaktplanansvarlige kan gi andre en status/)).toBeTruthy()

    rerender(<Malgruppetillegg malgruppe={{ type: 'alle', status: 'borte' }} statuser={[BORTE]} alleStatuser={[BORTE, VAKT]} kanGi={false} onEndre={onEndre} />)
    expect((screen.getByLabelText(/Gir status/) as HTMLSelectElement).disabled).toBe(false)
    expect(screen.getAllByRole('option').map((o) => o.textContent)).toEqual(['Ingen status', 'Borte'])
    fireEvent.change(screen.getByLabelText(/Gir status/), { target: { value: '' } })
    expect(onEndre).toHaveBeenLastCalledWith({ type: 'alle' })
  })

  it('bare den som redigerer alles statuser, gir andre en status; ellers bare en selv', () => {
    expect(kanGiStatusTil({ type: 'alle' }, true, null)).toBe(true)
    expect(kanGiStatusTil({ type: 'stillinger', stillinger: ['s'] }, true, 'meg')).toBe(true)
    expect(kanGiStatusTil({ type: 'personer', personer: ['meg'] }, false, 'meg')).toBe(true)
    expect(kanGiStatusTil({ type: 'personer', personer: ['meg', 'annen'] }, false, 'meg')).toBe(false)
    expect(kanGiStatusTil({ type: 'personer', personer: ['annen'] }, false, 'meg')).toBe(false)
    expect(kanGiStatusTil({ type: 'alle' }, false, 'meg')).toBe(false)
    expect(kanGiStatusTil({ type: 'personer', personer: ['meg'] }, false, null)).toBe(false)
  })
})

describe('å dra en aktivitet (§12.1)', () => {
  it('flyttes like mange dager som den dras, også over flere dager', () => {
    expect(aktivitetsstart({ dato: '2026-12-14' }, '2026-12-15', '2026-12-17')).toBe('2026-12-16')
    expect(aktivitetsstart({ dato: '2026-12-14' }, '2026-12-14', '2026-12-10')).toBe('2026-12-10')
  })

  it('bare den som kan endre den, også fra og til en passert dag (§13), og samme dag er ingenting', () => {
    const f = forekomst()
    expect(vurderAktivitet(f, f.dato, f.dato)).toEqual({ type: 'samme' })
    expect(vurderAktivitet(f, f.dato, '2026-12-16').type).toBe('ok')
    expect(vurderAktivitet(forekomst({ kan_endre: false }), f.dato, '2026-12-16')).toMatchObject({ type: 'nei', grunn: 'Bare den som eier aktiviteten, kan flytte den.' })
    expect(vurderAktivitet(forekomst({ kan_endre: false, dato: '2026-12-08' }), '2026-12-08', '2026-12-12').type).toBe('nei')
    expect(vurderAktivitet(f, f.dato, '2026-12-08').type).toBe('ok')
    expect(vurderAktivitet(forekomst({ dato: '2026-12-08' }), '2026-12-09', '2026-12-12').type).toBe('ok')
    expect(vurderAktivitet(null, f.dato, '2026-12-16').type).toBe('nei')
  })

  it('leser kilden fra pillen, og aktivitetsraden tar imot en aktivitet, men ikke en status', () => {
    document.body.innerHTML = `
      <table><tr>
        <td data-mal-aktivitet="2026-12-15"><button id="pille" data-flytt-aktivitet="r:2026-12-14" data-flytt-dag="2026-12-14">Fagdag</button></td>
        <td data-mal-dato="2026-12-16" data-mal-person="p1"><span id="status" data-flytt="e1">Borte</span></td>
      </tr></table>`
    const pille = document.getElementById('pille')!
    const kilde = kildeFra(pille)!.kilde
    expect(kilde).toEqual({ kind: 'aktivitet', forekomst: 'r:2026-12-14', dag: '2026-12-14' })
    expect(malFra(pille, kilde)?.target).toEqual({ date: '2026-12-15' })
    expect(malFra(pille, { kind: 'entry', entryId: 'e1' })).toBeNull()
    expect(malFra(document.getElementById('status'), kilde)?.target).toEqual({ personId: 'p1', date: '2026-12-16' })
  })
})

describe('spørsmålene i kalenderen (§12.3)', () => {
  it('før en overstyring og før en egen status slettes, med statusen og aktiviteten', () => {
    const { container, rerender } = render(<Sporsmalstekst s={{ slag: 'overstyre', hvem: 'Du', status: BORTE, forekomst: forekomst() }} />)
    expect(tekst(container)).toBe('Du har allerede status Borte via aktiviteten Fagdag.Ønsker du å overstyre denne med en annen status?')
    rerender(<Sporsmalstekst s={{ slag: 'overstyre', hvem: 'Kari Prøvesen', status: BORTE, forekomst: null }} />)
    expect(tekst(container)).toContain('Kari Prøvesen har allerede status Borte via en aktivitet.')
    rerender(<Sporsmalstekst s={{ slag: 'slette', hvem: 'Du', status: BORTE, forekomst: forekomst() }} />)
    expect(tekst(container)).toBe(
      'Du er fra tidligere tildelt aktiviteten Fagdag. Denne gir deg status Borte.Ønsker du å slette din selvopprettede status og gjenopprette aktivitetens status?',
    )
  })
})

describe('«Slå av for meg» (§12.4)', () => {
  const vis = (f: Aktivitetsforekomst) => {
    const onEndret = vi.fn()
    render(<Statusbortvalg fagmiljo="f" forekomst={f} iDag={I_DAG} statuser={[BORTE]} onEndret={onEndret} />)
    return onEndret
  }

  it('slår av og på igjen en enkelt aktivitet for den innloggede', async () => {
    const onEndret = vis(forekomst())
    expect(screen.getByText(/Gir deg og de andre den gjelder status/)).toBeTruthy()
    await userEvent.click(screen.getByRole('switch', { name: 'Slå av for meg' }))
    expect(t.kall.at(-1)).toEqual({ funksjon: 'personal_velg_bort_aktivitet', argumenter: { fagmiljo: 'f', forekomst: forekomst().id, dato: '2026-12-14', alle: false, bort: true } })
    expect(onEndret).toHaveBeenCalled()
    cleanup()
    // Serveren lagrer bortvalget for hele aktiviteten («alle»), så det følger den når den flyttes (#1106).
    vis(forekomst({ bortvalgt: 'alle' }))
    expect(screen.getByText('Aktiviteten står i kalenderen din, men gir deg ikke statusen.')).toBeTruthy()
    await userEvent.click(screen.getByRole('switch', { name: 'Slå av for meg' }))
    expect(t.kall.at(-1)!.argumenter).toMatchObject({ alle: true, bort: false })
    // Et bortvalg lagret av en eldre versjon («bare denne») slås på igjen slik det står.
    cleanup()
    vis(forekomst({ bortvalgt: 'denne' }))
    await userEvent.click(screen.getByRole('switch', { name: 'Slå av for meg' }))
    expect(t.kall.at(-1)!.argumenter).toMatchObject({ alle: false, bort: false })
  })

  it('i en serie spør den om bare denne eller alle', async () => {
    vis(forekomst({ gjentas: true }))
    await userEvent.click(screen.getByRole('switch', { name: 'Slå av for meg' }))
    expect(t.kall).toEqual([])
    await userEvent.click(screen.getByRole('radio', { name: 'Hele gjentakelsen' }))
    await userEvent.click(screen.getByRole('button', { name: 'Slå av' }))
    expect(t.kall.at(-1)!.argumenter).toMatchObject({ alle: true, bort: true })
  })

  it('står ikke for en aktivitet uten status, og bare som tekst for den den ikke gjelder', () => {
    vis(forekomst({ status: undefined }))
    expect(screen.queryByRole('switch')).toBeNull()
    cleanup()
    vis(forekomst({ gjelder_meg: false }))
    expect(screen.getByText(/Gir dem den gjelder status/)).toBeTruthy()
    expect(screen.queryByRole('switch')).toBeNull()
  })
})
