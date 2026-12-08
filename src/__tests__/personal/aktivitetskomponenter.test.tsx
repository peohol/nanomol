// @vitest-environment jsdom
/**
 * De felles komponentene for aktivitetene (C0, #701, docs/personal-aktiviteter.md
 * §10.2 og §10.7): kategorivalget, beskrivelsen og raden, og periodene i
 * fanen med dagene og tiden foran (#793).
 * Bare syntetisk innhold; ingen database.
 */
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { STANDARDKATEGORIER, type Aktivitetsforekomst } from '@delt/personal/aktiviteter'
import { ALLE_KATEGORIER, Kategorivalg } from '../../personal/aktiviteter/Kategorivalg'
import { Aktivitetsbeskrivelse, erAvkortet } from '../../personal/aktiviteter/Aktivitetsbeskrivelse'
import { Aktivitetsrad, BESKRIVELSESLINJER, tidstekst } from '../../personal/aktiviteter/Aktivitetsrad'
import {
  ALLE_SLAG,
  aktivitetsperiode,
  blaAktiviteter,
  iSlag,
  kategoriikon,
  perUkeOgDag,
  slagtekst,
  tidslinjer,
  type Aktivitetsslag,
} from '../../personal/aktiviteter/visning'
import { IKONNAVN } from '../../components/ikon/register'
import { medPekerhendelser, trykkPaaValg } from '../hjelp/pekerhendelser'

beforeAll(medPekerhendelser)
afterEach(cleanup)

/** jsdom lager ingen layout: en tekst over `linjer` linjer later som den er høyere enn plassen. */
function lagLayout(linjerITeksten: (el: HTMLElement) => number) {
  const linje = 20
  const h = vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockImplementation(function (this: HTMLElement) {
    return linjerITeksten(this) * linje
  })
  const c = vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockImplementation(function (this: HTMLElement) {
    const grense = Number(this.style.getPropertyValue('--linjer')) || Infinity
    return Math.min(linjerITeksten(this), grense) * linje
  })
  return () => {
    h.mockRestore()
    c.mockRestore()
  }
}
const linjerI = (el: HTMLElement) => (el.textContent ?? '').split('\n').length

const forekomst = (f: Partial<Aktivitetsforekomst> = {}): Aktivitetsforekomst => ({
  id: 'rot:2026-12-10',
  dato: '2026-12-10',
  sluttdato: '2026-12-10',
  fra: 9 * 60,
  til: 10 * 60,
  tittel: 'Fagmøte',
  beskrivelse: null,
  kategori: STANDARDKATEGORIER[0]!,
  gjentas: false,
  endret: false,
  omfang: { type: 'fagmiljo', id: 'q', navn: 'Syntetisk fagmiljø' },
  kan_endre: false,
  ...f,
})

describe('gjentakende og enkeltstående (#750)', () => {
  const liste = [forekomst({ id: 'a', gjentas: true }), forekomst({ id: 'b', gjentas: false })]
  const ider = (vis: readonly Aktivitetsslag[]) => iSlag(liste, vis, (f) => f.gjentas).map((f) => f.id)

  it('avgrenser til slagene som vises', () => {
    expect(ider(ALLE_SLAG)).toEqual(['a', 'b'])
    expect(ider(['gjentakende'])).toEqual(['a'])
    expect(ider(['enkeltstaende'])).toEqual(['b'])
    expect(ider([])).toEqual([])
  })

  it('sier hva lista har, til teksten for en tom liste', () => {
    expect(slagtekst(ALLE_SLAG)).toBe('aktiviteter')
    expect(slagtekst(['gjentakende'])).toBe('gjentakende aktiviteter')
    expect(slagtekst(['enkeltstaende'])).toBe('enkeltstående aktiviteter')
    expect(slagtekst([])).toBeNull()
  })
})

describe('Kategorivalg', () => {
  it('har standardikonene i registeret: kaffekopp, hjerte, bjelle og info', () => {
    expect(STANDARDKATEGORIER.map((k) => [k.nokkel, k.ikon])).toEqual([
      ['mote', 'kaffe'],
      ['sosialt', 'heart'],
      ['paaminnelse', 'bell'],
      ['informasjon', 'info2'],
    ])
    for (const k of STANDARDKATEGORIER) expect(IKONNAVN, k.ikon).toContain(kategoriikon(k))
  })

  it('gir hver standardkategori sitt eget ikon', () => {
    const ikoner = STANDARDKATEGORIER.map((k) => kategoriikon(k))
    expect(new Set(ikoner).size).toBe(ikoner.length)
  })

  it('står på appens trinnbryter med ikon og navn, og «Alle» uten ikon bare i et filter (#793)', () => {
    const onVelg = vi.fn()
    const { rerender, container } = render(<Kategorivalg kategorier={STANDARDKATEGORIER} verdi="mote" onVelg={onVelg} />)
    const merker = () => [...container.querySelectorAll('.trinnbryter__valg')].map((v) => v.textContent)
    expect(merker()).toEqual(['Møter', 'Sosialt', 'Påminnelser', 'Informasjon'])
    expect(container.querySelectorAll('.trinnbryter__symbol .ikon')).toHaveLength(4)
    expect(screen.getByRole('slider', { name: 'Kategori' }).getAttribute('aria-valuetext')).toBe('Møter')
    trykkPaaValg('Sosialt')
    expect(onVelg).toHaveBeenCalledWith('sosialt')
    rerender(<Kategorivalg kategorier={STANDARDKATEGORIER} verdi={ALLE_KATEGORIER} onVelg={onVelg} medAlle />)
    expect(merker()[0]).toBe('Alle')
    expect(screen.getByRole('slider', { name: 'Kategori' }).getAttribute('aria-valuetext')).toBe('Alle')
    // Ingen hake eller annet som bare står når valget står: bryteren har samme innhold uansett valg.
    expect(container.querySelectorAll('.trinnbryter__symbol')).toHaveLength(4)
  })

  it('velger ingenting når den er slått av', () => {
    const onVelg = vi.fn()
    render(<Kategorivalg kategorier={STANDARDKATEGORIER} verdi="mote" onVelg={onVelg} disabled />)
    trykkPaaValg('Sosialt')
    fireEvent.change(screen.getByRole('slider', { name: 'Kategori' }), { target: { value: '2' } })
    expect(onVelg).not.toHaveBeenCalled()
  })
})

describe('Aktivitetsbeskrivelse', () => {
  it('tar ingen plass uten tekst', () => {
    for (const tekst of [null, '', '  \n ']) {
      const { container } = render(<Aktivitetsbeskrivelse tekst={tekst} />)
      expect(container.innerHTML).toBe('')
      cleanup()
    }
  })

  it.each([
    [1, false],
    [5, false],
    [6, true],
    [12, true],
  ])('med %i linjer er «Vis mer» der: %s', async (antall, avkortet) => {
    const slipp = lagLayout(linjerI)
    try {
      const tekst = Array.from({ length: antall }, (_, i) => `Linje ${i + 1}`).join('\n')
      render(<Aktivitetsbeskrivelse tekst={tekst} />)
      expect(screen.getByText(/Linje 1/).textContent).toBe(tekst)
      const mer = screen.queryByRole('button', { name: 'Vis mer' })
      expect(!!mer).toBe(avkortet)
      if (mer) {
        await userEvent.click(mer)
        expect(screen.getByRole('button', { name: 'Vis mindre' }).getAttribute('aria-expanded')).toBe('true')
        await userEvent.click(screen.getByRole('button', { name: 'Vis mindre' }))
        expect(screen.getByRole('button', { name: 'Vis mer' })).toBeTruthy()
      }
    } finally {
      slipp()
    }
  })

  it('viser teksten som tekst, aldri som HTML', () => {
    const { container } = render(<Aktivitetsbeskrivelse tekst={'<b>fet</b>\n<img src=x onerror=alert(1)>'} />)
    expect(container.querySelector('b, img')).toBeNull()
    expect(container.textContent).toContain('<b>fet</b>')
  })

  it('måler avkortingen med én piksels slakk', () => {
    expect(erAvkortet({ scrollHeight: 101, clientHeight: 100 })).toBe(false)
    expect(erAvkortet({ scrollHeight: 102, clientHeight: 100 })).toBe(true)
  })
})

describe('Aktivitetsrad', () => {
  it('åpner aktiviteten fra linjen, men ikke fra «Vis mer»', async () => {
    const slipp = lagLayout(linjerI)
    try {
      const onApne = vi.fn()
      const f = forekomst({ beskrivelse: Array.from({ length: 8 }, (_, i) => `Punkt ${i}`).join('\n'), gjentas: true })
      render(
        <ul>
          <Aktivitetsrad forekomst={f} onApne={onApne} />
        </ul>,
      )
      await userEvent.click(screen.getByRole('button', { name: 'Vis mer' }))
      expect(onApne).not.toHaveBeenCalled()
      const linje = screen.getByRole('button', { name: /Fagmøte/ })
      expect(linje.textContent).toContain('09:00–10:00')
      expect(linje.textContent).toContain('Møter')
      expect(screen.getByLabelText('Gjentas')).toBeTruthy()
      fireEvent.click(linje)
      expect(onApne).toHaveBeenCalledWith(f)
    } finally {
      slipp()
    }
  })

  it('viser tre linjer i et kompakt panel og fem ellers, og intet gjentakelsesmerke for en enkelt', () => {
    expect(BESKRIVELSESLINJER).toEqual({ liste: 5, kompakt: 3 })
    const { container, rerender } = render(
      <ul>
        <Aktivitetsrad forekomst={forekomst({ beskrivelse: 'Kort' })} onApne={() => {}} kompakt />
      </ul>,
    )
    expect((container.querySelector('.aktivitetsbeskrivelse__tekst') as HTMLElement).style.getPropertyValue('--linjer')).toBe('3')
    expect(screen.queryByLabelText('Gjentas')).toBeNull()
    rerender(
      <ul>
        <Aktivitetsrad forekomst={forekomst({ beskrivelse: 'Kort' })} onApne={() => {}} />
      </ul>,
    )
    expect((container.querySelector('.aktivitetsbeskrivelse__tekst') as HTMLElement).style.getPropertyValue('--linjer')).toBe('5')
  })
})

describe('Aktivitetsrad over flere dager', () => {
  it('viser tiden for dagen raden står på', () => {
    const f = forekomst({ dato: '2026-12-10', sluttdato: '2026-12-12', fra: 9 * 60, til: 15 * 60 })
    const tid = (dag?: string) => {
      const { container } = render(
        <ul>
          <Aktivitetsrad forekomst={f} onApne={() => {}} dag={dag} />
        </ul>,
      )
      const t = container.querySelector('.aktivitetsrad__tid')!.textContent
      cleanup()
      return t
    }
    expect(tid('2026-12-10')).toBe('Fra 09:00')
    expect(tid('2026-12-11')).toBe('Hele dagen')
    expect(tid('2026-12-12')).toBe('Til 15:00')
    // Uten dag: tiden for den første dagen.
    expect(tid()).toBe('Fra 09:00')
  })

  it('skriver tiden med liten forbokstav bare etter datoen', () => {
    const f = forekomst({ fra: null, til: null })
    expect(tidstekst(f)).toBe('Hele dagen')
    expect(tidstekst(f, '2026-12-10')).toMatch(/, hele dagen$/)
  })
})

describe('periodene i fanen (#793)', () => {
  const I_DAG = '2026-12-09' // en onsdag i uke 50

  it('viser uka fra mandag, fire uker fra uka og resten av året fra i dag', () => {
    expect(aktivitetsperiode('uke', I_DAG, I_DAG)).toMatchObject({ fra: '2026-12-07', til: '2026-12-13', tittel: 'Uke 50' })
    expect(aktivitetsperiode('fireuker', I_DAG, I_DAG)).toMatchObject({ fra: '2026-12-07', til: '2027-01-03', tittel: 'Uke 50–53' })
    expect(aktivitetsperiode('ar', I_DAG, I_DAG)).toMatchObject({ fra: I_DAG, til: '2026-12-31', tittel: 'Resten av 2026' })
    // Et annet år står helt, også et som har vært.
    expect(aktivitetsperiode('ar', '2027-01-01', I_DAG)).toMatchObject({ fra: '2027-01-01', til: '2027-12-31', tittel: '2027' })
    expect(aktivitetsperiode('ar', '2025-01-01', I_DAG)).toMatchObject({ fra: '2025-01-01', til: '2025-12-31', tittel: '2025' })
    expect(aktivitetsperiode('fireuker', I_DAG, I_DAG).under).toMatch(/2026–.*2027$/)
  })

  it('blar en uke, fire uker eller til årets første dag, og tilbake til inneværende år fra i dag', () => {
    expect(blaAktiviteter('uke', I_DAG, 1)).toBe('2026-12-16')
    expect(blaAktiviteter('fireuker', I_DAG, -1)).toBe('2026-11-11')
    const neste = blaAktiviteter('ar', I_DAG, 1)
    expect(neste).toBe('2027-01-01')
    const tilbake = blaAktiviteter('ar', neste, -1)
    expect(aktivitetsperiode('ar', tilbake, I_DAG).fra).toBe(I_DAG)
    expect(blaAktiviteter('ar', I_DAG, -1)).toBe('2025-01-01')
  })

  it('grupperer på uke og dag, med en aktivitet over flere dager hver dag i perioden', () => {
    const lang = forekomst({ id: 'lang', dato: '2026-12-12', sluttdato: '2026-12-15', fra: null, til: null })
    const kort = forekomst({ id: 'kort', dato: '2026-12-14', sluttdato: '2026-12-14' })
    const tidlig = forekomst({ id: 'tidlig', dato: '2026-12-14', sluttdato: '2026-12-14', fra: 7 * 60, til: 8 * 60 })
    const uker = perUkeOgDag([kort, lang, tidlig], '2026-12-13', '2026-12-14')
    // Fra og med perioden: den lange står fra søndag 13. (startet før), og ikke etter perioden.
    expect(uker.map(([uke, dager]) => [uke, dager.map((d) => [d.dag, d.forekomster.map((f) => f.id)])])).toEqual([
      ['2026-12-07', [['2026-12-13', ['lang']]]],
      ['2026-12-14', [['2026-12-14', ['lang', 'tidlig', 'kort']]]],
    ])
  })

  it('skriver tiden foran kortet: start og slutt under hverandre, eller én linje', () => {
    expect(tidslinjer(forekomst(), '2026-12-10')).toEqual(['09:00', '10:00'])
    expect(tidslinjer(forekomst({ fra: null, til: null }), '2026-12-10')).toEqual(['Hele dagen'])
    const over = forekomst({ dato: '2026-12-10', sluttdato: '2026-12-12', fra: 9 * 60, til: 15 * 60 })
    expect(tidslinjer(over, '2026-12-10')).toEqual(['Fra 09:00'])
    expect(tidslinjer(over, '2026-12-11')).toEqual(['Hele dagen'])
    expect(tidslinjer(over, '2026-12-12')).toEqual(['Til 15:00'])
  })

  it('setter tiden til venstre for kortet, og i knappen bare for skjermleseren', () => {
    const { container } = render(
      <ul>
        <Aktivitetsrad forekomst={forekomst()} dag="2026-12-10" tidForan onApne={() => {}} />
      </ul>,
    )
    const klokke = container.querySelector('.aktivitetstid__klokke')!
    expect(klokke.getAttribute('aria-hidden')).toBe('true')
    expect(klokke.textContent).toBe('09:0010:00')
    expect(container.querySelector('.aktivitetsrad__tid')).toBeNull()
    expect(screen.getByRole('button', { name: /Fagmøte/ }).querySelector('.kun-skjermleser')!.textContent).toBe('09:00–10:00')
  })
})
