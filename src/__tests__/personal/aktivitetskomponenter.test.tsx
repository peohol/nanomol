// @vitest-environment jsdom
/**
 * De felles komponentene for aktivitetene (C0, #701, docs/personal-aktiviteter.md
 * §10.2 og §10.7): segmentvalget, kategorivalget, beskrivelsen og raden.
 * Bare syntetisk innhold; ingen database.
 */
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { STANDARDKATEGORIER, type Aktivitetsforekomst } from '@delt/personal/aktiviteter'
import { Segmentflervalg, Segmentvalg } from '../../personal/Segmentvalg'
import { ALLE_KATEGORIER, Kategorivalg } from '../../personal/aktiviteter/Kategorivalg'
import { Aktivitetsbeskrivelse, erAvkortet } from '../../personal/aktiviteter/Aktivitetsbeskrivelse'
import { Aktivitetsrad, BESKRIVELSESLINJER, tidstekst } from '../../personal/aktiviteter/Aktivitetsrad'
import { AKTIVITETSSLAG, ALLE_SLAG, iSlag, kategoriikon, slagtekst, type Aktivitetsslag } from '../../personal/aktiviteter/visning'
import { IKONNAVN } from '../../components/ikon/register'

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

describe('Segmentvalg', () => {
  function Prove() {
    const [v, settV] = useState<'dag' | 'uke' | 'maned'>('uke')
    return (
      <Segmentvalg
        etikett="Frekvens"
        valg={[
          { verdi: 'dag', navn: 'Dag' },
          { verdi: 'uke', navn: 'Uke' },
          { verdi: 'maned', navn: 'Måned' },
        ]}
        verdi={v}
        onVelg={settV}
      />
    )
  }

  it('er en radiogruppe med navnet, ett valgt og trykk som velger', async () => {
    render(<Prove />)
    const gruppe = screen.getByRole('radiogroup', { name: 'Frekvens' })
    expect(gruppe).toBeTruthy()
    expect((screen.getByRole('radio', { name: 'Uke' }) as HTMLInputElement).checked).toBe(true)
    await userEvent.click(screen.getByText('Måned'))
    expect((screen.getByRole('radio', { name: 'Måned' }) as HTMLInputElement).checked).toBe(true)
    expect((screen.getByRole('radio', { name: 'Uke' }) as HTMLInputElement).checked).toBe(false)
    // Radioknappene deler ett navn, så nettleseren flytter valget med piltastene.
    const navn = new Set(screen.getAllByRole('radio').map((r) => (r as HTMLInputElement).name))
    expect(navn.size).toBe(1)
  })

  it('velger ingenting når den er slått av', async () => {
    const onVelg = vi.fn()
    render(<Segmentvalg etikett="X" valg={[{ verdi: 'a', navn: 'A' }, { verdi: 'b', navn: 'B' }]} verdi="a" onVelg={onVelg} disabled />)
    await userEvent.click(screen.getByText('B'))
    expect(onVelg).not.toHaveBeenCalled()
  })
})

describe('Segmentflervalg', () => {
  function Prove({ start = ALLE_SLAG }: { start?: readonly Aktivitetsslag[] }) {
    const [v, settV] = useState<Aktivitetsslag[]>([...start])
    return <Segmentflervalg etikett="Vis" valg={AKTIVITETSSLAG} verdier={v} onEndre={settV} />
  }
  const boks = (navn: string) => screen.getByRole<HTMLInputElement>('checkbox', { name: navn })

  it('er en gruppe avkrysningsbokser som slås av og på hver for seg, med ikon', async () => {
    render(<Prove />)
    expect(screen.getByRole('group', { name: 'Vis' })).toBeTruthy()
    expect(boks('Gjentakende').checked).toBe(true)
    await userEvent.click(screen.getByText('Gjentakende'))
    expect(boks('Gjentakende').checked).toBe(false)
    expect(boks('Enkeltstående').checked).toBe(true)
    // Med mellomrom fra tastaturet, som en vanlig avkrysningsboks.
    boks('Enkeltstående').focus()
    await userEvent.keyboard(' ')
    expect(boks('Enkeltstående').checked).toBe(false)
    await userEvent.click(screen.getByText('Gjentakende'))
    expect(boks('Gjentakende').checked).toBe(true)
    // Hvert valg har ikonet sitt, så valget ikke bare vises med farge og navn.
    expect(document.querySelectorAll('.segmentvalg__ikon').length).toBe(2)
  })

  it('gir verdiene i rekkefølgen valgene står, uansett rekkefølgen de ble slått på i', async () => {
    const onEndre = vi.fn()
    render(<Segmentflervalg etikett="Vis" valg={AKTIVITETSSLAG} verdier={['enkeltstaende']} onEndre={onEndre} />)
    await userEvent.click(screen.getByText('Gjentakende'))
    expect(onEndre).toHaveBeenCalledWith(['gjentakende', 'enkeltstaende'])
  })

  it('endrer ingenting når den er slått av', async () => {
    const onEndre = vi.fn()
    render(<Segmentflervalg etikett="Vis" valg={AKTIVITETSSLAG} verdier={ALLE_SLAG} onEndre={onEndre} disabled />)
    await userEvent.click(screen.getByText('Gjentakende'))
    expect(onEndre).not.toHaveBeenCalled()
  })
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

  it('viser kategoriene med ikon og navn, og «Alle» bare i et filter', async () => {
    const onVelg = vi.fn()
    const { rerender, container } = render(<Kategorivalg kategorier={STANDARDKATEGORIER} verdi="mote" onVelg={onVelg} />)
    expect(screen.getAllByRole('radio').map((r) => r.getAttribute('value'))).toEqual(['mote', 'sosialt', 'paaminnelse', 'informasjon'])
    expect(container.querySelectorAll('.segmentvalg__ikon')).toHaveLength(4)
    expect(screen.queryByRole('radio', { name: 'Alle' })).toBeNull()
    await userEvent.click(screen.getByText('Sosialt'))
    expect(onVelg).toHaveBeenCalledWith('sosialt')
    rerender(<Kategorivalg kategorier={STANDARDKATEGORIER} verdi={ALLE_KATEGORIER} onVelg={onVelg} medAlle />)
    expect((screen.getByRole('radio', { name: 'Alle' }) as HTMLInputElement).checked).toBe(true)
    expect(screen.getByRole('radiogroup', { name: 'Kategori' })).toBeTruthy()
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
