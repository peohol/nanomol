// @vitest-environment jsdom
/**
 * Kalenderens aktivitetsflater (#701, §10.4, A-AKT-UX-05/06): regelen for
 * piller, kategorier og totalantall, cellene i uka, måneden og tidslinjen med
 * «+» også på opptatte dager, seksjonen i dagen og den felles boblen. Med en
 * oppdiktet flate (`Aktivitetskontekst`) og syntetiske aktiviteter; selve
 * hentingen og rettighetene prøves i aktivitetsfane.test.tsx og
 * aktivitetstilgang.test.ts.
 */
import { act, cleanup, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ReactNode } from 'react'
import { STANDARDKATEGORIER, type Aktivitetsforekomst, type Aktivitetskategori } from '@delt/personal/aktiviteter'
import { addDays } from '@delt/personal/dates'
import type { IsoDate } from '@delt/personal/types'
import { AktiviteterForDag, AktiviteterIManed, AktivitetsradRutenett, NyAktivitet, perDato } from '../../personal/aktiviteter/Kalenderaktiviteter'
import { useAktivitetsboble } from '../../personal/aktiviteter/kalender/Aktivitetsboble'
import { Aktivitetskontekst, type Aktivitetsflate } from '../../personal/aktiviteter/kalender/flate'
import { aktivitetsform, kategoribredde, kategoritall, KOMPRIMERING } from '../../personal/aktiviteter/kalender/komprimering'
import { Hint } from '../../personal/kalender/deler'

const I_DAG: IsoDate = '2027-03-10'
const [MOTE, SOSIALT, PAAMINNELSE, INFORMASJON] = STANDARDKATEGORIER as [Aktivitetskategori, Aktivitetskategori, Aktivitetskategori, Aktivitetskategori]
const EGEN: Aktivitetskategori = { nokkel: 'kurs', navn: 'Kurs', ikon: 'ukjent-ikon', aktiv: true }

let n = 0
const forekomst = (dato: IsoDate, a: Partial<Aktivitetsforekomst> = {}): Aktivitetsforekomst => ({
  id: `rot${++n}:${dato}`,
  dato,
  sluttdato: dato,
  fra: 9 * 60,
  til: 10 * 60,
  tittel: `Aktivitet ${n}`,
  beskrivelse: null,
  kategori: MOTE,
  gjentas: false,
  endret: false,
  omfang: { type: 'fagmiljo', id: 'syntetisk', navn: 'Syntetisk fagmiljø' },
  kan_endre: false,
  ...a,
})

afterEach(() => cleanup())

describe('formen i en celle (komprimering.ts)', () => {
  const dag = I_DAG
  const liste = (k: Aktivitetskategori[]) => k.map((kategori) => forekomst(dag, { kategori }))

  it('ingen, én og to aktiviteter: tom og piller; fra tre: ikon og antall per kategori', () => {
    expect(aktivitetsform([], 10)).toEqual({ slag: 'tom' })
    expect(aktivitetsform(liste([MOTE]), 10).slag).toBe('piller')
    expect(aktivitetsform(liste([MOTE, SOSIALT]), 10).slag).toBe('piller')
    const tre = aktivitetsform(liste([SOSIALT, MOTE, MOTE]), 10)
    expect(tre).toMatchObject({ slag: 'kategorier', antall: 3 })
    expect(tre.slag === 'kategorier' && tre.kategorier.map((k) => [k.kategori.nokkel, k.antall])).toEqual([
      ['mote', 2],
      ['sosialt', 1],
    ])
  })

  it('komprimerer tidligere ved plassmangel, og totalantallet er siste reserve', () => {
    const to = liste([MOTE, MOTE])
    expect(aktivitetsform(to, KOMPRIMERING.pillebredde).slag).toBe('piller')
    expect(aktivitetsform(to, KOMPRIMERING.pillebredde - 0.1)).toMatchObject({ slag: 'kategorier', antall: 2 })
    const fire = liste([MOTE, SOSIALT, PAAMINNELSE, INFORMASJON])
    const bredde = kategoribredde(kategoritall(fire))
    expect(aktivitetsform(fire, bredde).slag).toBe('kategorier')
    expect(aktivitetsform(fire, bredde - 0.01)).toEqual({ slag: 'total', antall: 4 })
    // Flere siffer tar mer plass.
    const mange = Array.from({ length: 12 }, () => forekomst(dag))
    expect(kategoribredde(kategoritall(mange))).toBeGreaterThan(kategoribredde(kategoritall(mange.slice(0, 3))))
  })

  it('uten målt plass gjelder bare antallet; tidslinjen har alltid totalantallet', () => {
    expect(aktivitetsform(liste([MOTE, SOSIALT])).slag).toBe('piller')
    expect(aktivitetsform(liste([MOTE, SOSIALT, MOTE]), 0).slag).toBe('kategorier')
    expect(aktivitetsform(liste([MOTE]), 30, true)).toEqual({ slag: 'total', antall: 1 })
  })

  it('kategoriene står i katalogens rekkefølge, egne etter navn, uansett rekkefølgen på dagen', () => {
    const k = kategoritall(liste([EGEN, INFORMASJON, SOSIALT, MOTE, INFORMASJON]))
    expect(k.map((x) => [x.kategori.nokkel, x.antall])).toEqual([
      ['mote', 1],
      ['sosialt', 1],
      ['informasjon', 2],
      ['kurs', 1],
    ])
  })
})

/** En oppdiktet flate med aktivitetene og spioner for det visningene ber om. */
function flate(forekomster: Aktivitetsforekomst[]) {
  const indeks = perDato(forekomster)
  const f: Aktivitetsflate = {
    paDag: (d) => indeks.get(d) ?? [],
    apne: vi.fn(),
    visDag: vi.fn(),
    vis: vi.fn(),
    flytt: vi.fn(() => Promise.resolve()),
    utfort: vi.fn(),
    endret: vi.fn(),
  }
  return f
}

function Boble({ f }: { f: Aktivitetsflate }) {
  useAktivitetsboble(f.paDag)
  return <Hint />
}

const vis = (f: Aktivitetsflate, innhold: ReactNode) =>
  render(
    <Aktivitetskontekst.Provider value={f}>
      <Boble f={f} />
      {innhold}
    </Aktivitetskontekst.Provider>,
  )

const uke = (fra: IsoDate) => Array.from({ length: 7 }, (_, i) => addDays(fra, i))
const rad = () => screen.getByRole('row', { name: /Aktiviteter/ })
const celle = (i: number) => within(rad()).getAllByRole('cell')[i]!

describe('raden i uka (A-AKT-UX-05)', () => {
  const dager = uke('2027-03-08') // mandag; i dag er onsdag
  const lang = 'Et svært langt fagmøte om tolkningen av analysene som aldri ser ut til å ta slutt'
  const f = flate([
    forekomst(dager[3]!, { tittel: 'Lunsj', kategori: SOSIALT, fra: null, til: null }),
    forekomst(dager[4]!, { tittel: lang }),
    forekomst(dager[4]!, { tittel: 'Kake', kategori: SOSIALT }),
    ...[MOTE, MOTE, SOSIALT].map((kategori) => forekomst(dager[5]!, { kategori })),
    ...Array.from({ length: 9 }, (_, i) => forekomst(dager[6]!, { kategori: STANDARDKATEGORIER[i % 4]! })),
    forekomst(dager[0]!, { tittel: 'I fjor' }),
  ])

  it('ikon og «Aktiviteter» i radhodet, én eller to piller, og fra tre ikon og antall per kategori', () => {
    vis(
      f,
      <table>
        <tbody>
          <AktivitetsradRutenett dager={dager} klasse={(x) => (x === I_DAG ? 'idag' : '')} />
        </tbody>
      </table>,
    )
    expect(within(rad()).getByRole('rowheader').textContent).toBe('Aktiviteter')
    expect(celle(2).className).toBe('idag')
    // Én: en pille med hele tittelen i navnet.
    expect(within(celle(3)).getByRole('button', { name: 'Lunsj, hele dagen, Sosialt' }).className).toContain('kalendermerke')
    // To: to piller, også med en lang tittel (ellipsen er stilarkets).
    expect(within(celle(4)).getByRole('button', { name: new RegExp(`^${lang}, 09:00–10:00`) })).toBeTruthy()
    expect(within(celle(4)).getByRole('button', { name: /^Kake/ })).toBeTruthy()
    // Tre og mange: én indikator, ingen titler.
    const tre = within(celle(5)).getByRole('button', { name: /^3 aktiviteter, .*: 2 Møter, 1 Sosialt\. Vis dagen$/ })
    expect(within(celle(5)).queryByText(/Aktivitet/)).toBeNull()
    expect(tre.textContent).toBe('21')
    expect(within(celle(6)).getByRole('button', { name: /^9 aktiviteter, .*: 3 Møter, 2 Sosialt, 2 Påminnelser, 2 Informasjon/ })).toBeTruthy()
  })

  it('en pille åpner aktiviteten, en indikator dagslista, og «+» står på alle dager, også opptatte og tidligere (§13)', async () => {
    vis(
      f,
      <table>
        <tbody>
          <AktivitetsradRutenett dager={dager} />
        </tbody>
      </table>,
    )
    await userEvent.click(within(celle(3)).getByRole('button', { name: /^Lunsj/ }))
    expect(f.apne).toHaveBeenLastCalledWith(expect.objectContaining({ slag: 'forekomst', id: expect.stringMatching(/^rot\d+:/), dato: dager[3] }))
    await userEvent.click(within(celle(5)).getByRole('button', { name: /^3 aktiviteter/ }))
    expect(f.visDag).toHaveBeenLastCalledWith(dager[5])
    const nye = within(rad()).getAllByRole('button', { name: /^Ny aktivitet/ })
    expect(nye.map((b) => b.closest('td'))).toEqual([0, 1, 2, 3, 4, 5, 6].map(celle))
    expect(within(celle(0)).getByRole('button', { name: /^I fjor/ })).toBeTruthy()
    await userEvent.click(within(celle(4)).getByRole('button', { name: /^Ny aktivitet/ }))
    expect(f.apne).toHaveBeenLastCalledWith({ slag: 'ny', dato: dager[4] })
    // Også en dag før i dag.
    await userEvent.click(within(celle(1)).getByRole('button', { name: /^Ny aktivitet/ }))
    expect(f.apne).toHaveBeenLastCalledWith({ slag: 'ny', dato: dager[1] })
  })

  it('den felles boblen viser dato, ikon, tittel og tid ved tastaturfokus', async () => {
    vis(
      f,
      <table>
        <tbody>
          <AktivitetsradRutenett dager={dager} />
        </tbody>
      </table>,
    )
    act(() => within(celle(5)).getByRole('button', { name: /^3 aktiviteter/ }).focus())
    const boble = screen.getByRole('tooltip', { hidden: true })
    expect(boble.hidden).toBe(false)
    expect(boble.dataset.rik).toBe('')
    const linjer = within(boble).getAllByRole('listitem').map((li) => li.textContent)
    expect(linjer).toHaveLength(3)
    expect(linjer.every((l) => /^Aktivitet \d+09:00–10:00$/.test(l ?? ''))).toBe(true)
    expect(boble.querySelectorAll('li svg').length).toBe(3)
    expect(boble.textContent).toMatch(/^lørdag 13\. mars 2027/i)
    // Et «+» har sin egen korte forklaring.
    act(() => within(celle(4)).getByRole('button', { name: /^Ny aktivitet/ }).focus())
    expect(boble.dataset.rik).toBeUndefined()
    expect(boble.textContent).toMatch(/^Ny aktivitet/)
  })
})

describe('den felles boblen følger dataene (§10.2: bare autoriserte forekomster)', () => {
  const dager = uke('2027-03-08')
  const tre = [forekomst(dager[5]!, { tittel: 'Beholdt 1' }), forekomst(dager[5]!, { tittel: 'Fjernet', kategori: SOSIALT }), forekomst(dager[5]!, { tittel: 'Beholdt 2' })]
  const rad = (f: Aktivitetsflate | null) => (
    <Aktivitetskontekst.Provider value={f}>
      {f ? <Boble f={f} /> : <Hint />}
      <table>
        <tbody>
          <AktivitetsradRutenett dager={dager} />
        </tbody>
      </table>
    </Aktivitetskontekst.Provider>
  )
  const boble = () => screen.getByRole('tooltip', { hidden: true })

  it('en åpen boble tegnes på nytt når lesesvaret endres, også når elementet gjenbrukes', () => {
    const { rerender } = render(rad(flate(tre)))
    const innhold = celle(5).querySelector<HTMLElement>('.kalakt__innhold')!
    act(() => within(celle(5)).getByRole('button', { name: /^3 aktiviteter/ }).focus())
    expect(within(boble()).getByText('Fjernet')).toBeTruthy()
    // En annen endrer målgruppen, og den innloggede ser ikke lenger «Fjernet» (dørklokken gir et nytt svar).
    act(() => rerender(rad(flate([tre[0]!, tre[2]!]))))
    expect(celle(5).querySelector('.kalakt__innhold')).toBe(innhold)
    expect(boble().hidden).toBe(false)
    expect(within(boble()).queryByText('Fjernet')).toBeNull()
    expect(within(boble()).getAllByRole('listitem').map((li) => li.textContent?.replace(/\d\d:.*$/, ''))).toEqual(['Beholdt 1', 'Beholdt 2'])
  })

  it('tegner ikonene i fargene fra det motsatte temaet, siden boblen har motsatt lyshet', () => {
    for (const [tema, motsatt] of [
      ['lyst', 'moerkt'],
      ['moerkt', 'lyst'],
    ] as const) {
      document.documentElement.dataset.tema = tema
      render(rad(flate(tre)))
      act(() => within(celle(5)).getByRole('button', { name: /^3 aktiviteter/ }).focus())
      const ikoner = [...boble().querySelectorAll('svg.ikon')]
      expect(ikoner).toHaveLength(3)
      for (const i of ikoner) expect(i.getAttribute('data-tema')).toBe(motsatt)
      cleanup()
    }
    delete document.documentElement.dataset.tema
  })

  it('uten funksjonen (kilden borte) skjules en åpen boble', () => {
    const { rerender } = render(rad(flate(tre)))
    act(() => within(celle(5)).getByRole('button', { name: /^3 aktiviteter/ }).focus())
    expect(boble().hidden).toBe(false)
    act(() => rerender(rad(null)))
    expect(boble().hidden).toBe(true)
    expect(boble().textContent).toBe('')
  })

  it('fra rik til vanlig forklaring: det rike innholdet er borte, og boblen plasseres etter den nye størrelsen', () => {
    const ekte = HTMLElement.prototype.getBoundingClientRect
    // Boblen er 300 px bred med lista og 100 px med en tekst; alt annet står på x = 500–540.
    HTMLElement.prototype.getBoundingClientRect = function (this: HTMLElement) {
      if (this.classList.contains('khint')) return new DOMRect(0, 0, this.querySelector('ul') ? 300 : 100, 40)
      return new DOMRect(500, 400, 40, 20)
    }
    try {
      render(rad(flate(tre)))
      act(() => within(celle(5)).getByRole('button', { name: /^3 aktiviteter/ }).focus())
      expect(boble().style.transform).toBe('translate(370px, 352px)')
      act(() => within(celle(5)).getByRole('button', { name: /^Ny aktivitet/ }).focus())
      expect(boble().dataset.rik).toBeUndefined()
      expect(boble().querySelector('ul')).toBeNull()
      expect(boble().textContent).toMatch(/^Ny aktivitet/)
      expect(boble().style.transform).toBe('translate(470px, 352px)')
    } finally {
      HTMLElement.prototype.getBoundingClientRect = ekte
    }
  })
})

describe('tidslinjen og måneden (A-AKT-UX-05/06)', () => {
  const dager = uke('2027-03-08')
  const f = flate([forekomst(dager[3]!), forekomst(dager[3]!, { kategori: SOSIALT }), forekomst(dager[5]!)])

  it('tidslinjen: bare totalantallet i statuspillenes kompakte form, og «+» ikke i Tab-rekkefølgen', async () => {
    vis(
      f,
      <table>
        <tbody>
          <AktivitetsradRutenett dager={dager} kompakt />
        </tbody>
      </table>,
    )
    const total = within(celle(3)).getByRole('button', { name: /^2 aktiviteter, .*\. Vis dagen$/ })
    expect(total.className).toContain('kalendermerke--kompakt')
    expect(total.textContent).toBe('2')
    await userEvent.click(within(celle(5)).getByRole('button', { name: /^1 aktivitet,/ }))
    expect(f.visDag).toHaveBeenLastCalledWith(dager[5])
    expect(within(celle(4)).getByRole('button', { name: /^Ny aktivitet/ }).tabIndex).toBe(-1)
    expect(within(celle(3)).queryByRole('button', { name: /^Ny aktivitet/ })).toBeNull()
  })

  it('måneden: piller som statuskortene under datolinjen, og ingen «+» der (den står på datolinjen, #841)', () => {
    vis(
      f,
      dager.map((d) => (
        <div key={d} data-testid={d}>
          <AktiviteterIManed dag={d} />
        </div>
      )),
    )
    const tredje = within(screen.getByTestId(dager[3]!))
    expect(tredje.getAllByRole('button', { name: /^Aktivitet/ }).every((b) => b.classList.contains('mkort'))).toBe(true)
    expect(tredje.queryByRole('button', { name: /^Ny aktivitet/ })).toBeNull()
    // En tom dag har ingenting, før og etter i dag.
    expect(screen.getByTestId(dager[1]!).childElementCount).toBe(0)
    expect(screen.getByTestId(dager[2]!).childElementCount).toBe(0)
  })

  it('måneden: «+» på datolinjen med aktivitetsikonet og klassene den får, også før i dag', async () => {
    vis(f, <NyAktivitet dag={dager[1]!} className="maned__pluss maned__pluss--aktivitet" />)
    const pluss = screen.getByRole('button', { name: /^Ny aktivitet/ })
    expect(pluss.className).toBe('maned__pluss maned__pluss--aktivitet')
    expect(pluss.querySelector('svg')).not.toBeNull()
    expect(pluss.tabIndex).toBe(0)
    await userEvent.click(pluss)
    expect(f.apne).toHaveBeenLastCalledWith({ slag: 'ny', dato: dager[1] })
  })

  it('uten funksjonen (ingen flate) står ingenting', () => {
    const { container } = render(
      <>
        <table>
          <tbody>
            <AktivitetsradRutenett dager={dager} />
          </tbody>
        </table>
        <AktiviteterIManed dag={I_DAG} />
        <NyAktivitet dag={I_DAG} />
        <AktiviteterForDag dag={I_DAG} />
      </>,
    )
    expect(container.querySelector('tbody')!.childElementCount).toBe(0)
    expect(container.querySelector('.kalakt, .kalakt__ny')).toBeNull()
  })
})

describe('seksjonen i dagen (A-AKT-UX-05)', () => {
  it('synlig overskrift med antallet, radene og «Ny aktivitet», også for en dag i fortiden (§13)', async () => {
    const f = flate([forekomst(I_DAG, { tittel: 'Morgenmøte' }), forekomst(addDays(I_DAG, -1), { tittel: 'I går' })])
    vis(f, <AktiviteterForDag dag={I_DAG} />)
    const seksjon = screen.getByRole('region', { name: /^Aktiviteter/ })
    expect(within(seksjon).getByRole('heading', { level: 3 }).textContent).toBe('Aktiviteter 1')
    await userEvent.click(within(seksjon).getByRole('button', { name: /^Morgenmøte/ }))
    expect(f.apne).toHaveBeenLastCalledWith(expect.objectContaining({ slag: 'forekomst', dato: I_DAG }))
    await userEvent.click(within(seksjon).getByRole('button', { name: 'Ny aktivitet' }))
    expect(f.apne).toHaveBeenLastCalledWith({ slag: 'ny', dato: I_DAG })
    cleanup()

    vis(f, <AktiviteterForDag dag={addDays(I_DAG, -2)} />)
    const tom = screen.getByRole('region', { name: /^Aktiviteter/ })
    expect(within(tom).getByText('Ingen aktiviteter denne dagen.')).toBeTruthy()
    await userEvent.click(within(tom).getByRole('button', { name: 'Ny aktivitet' }))
    expect(f.apne).toHaveBeenLastCalledWith({ slag: 'ny', dato: addDays(I_DAG, -2) })
  })
})
