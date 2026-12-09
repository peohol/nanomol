// @vitest-environment jsdom
/**
 * Seksjonene og detaljkortene (`src/components/seksjoner/`), prøvd for seg:
 * åpning og lukking, oppsummeringen, de to nivåene, styringen for siden,
 * regelen om én åpen skuff per nivå, rullingen, søketreff i lukket innhold og
 * nettleserens eget søk.
 */
import { readdirSync, readFileSync } from 'node:fs'
import { act, cleanup, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { useRef, useState } from 'react'
import { Detaljkort, Seksjon, Underkort, Underkortrutenett } from '../components/seksjoner/Seksjon'
import { Styrkerutenett } from '../components/preparater/Styrkerutenett'
import { Skuffrutenett } from '../components/seksjoner/Skuffrutenett'
import { formikon } from '../legemiddeldata/legemiddelformer'
import type { Formgruppe, Styrkegruppe } from '../legemiddeldata/preparatmodell'
import {
  SeksjonsstyringKilde,
  skufferRundt,
  useFastSted,
  useSeksjonsstyring,
  type Seksjonsstyring,
} from '../components/seksjoner/Seksjonsstyring'
import { Uthev, Uthevingskilde } from '../components/Uthev'
import { FORHANDSVISNINGSLENGDE, antall, forhandsvisning, kuttes, ramsOpp } from '../faginnhold/oppsummering'

let redusert = true
const rullet = vi.fn()

beforeAll(() => {
  window.matchMedia = ((sporring: string) => ({
    matches: redusert && sporring.includes('reduce'),
  })) as unknown as typeof window.matchMedia
  Element.prototype.scrollIntoView = function (this: Element, valg?: boolean | ScrollIntoViewOptions) {
    rullet(this, valg)
  }
})

beforeEach(() => {
  redusert = true
  rullet.mockClear()
})

afterEach(cleanup)

/** Venter til bildet etter neste tegning er klart, som styringen gjør før den ruller. */
const nesteBilde = () => act(() => new Promise<void>((ferdig) => requestAnimationFrame(() => ferdig())))

function innholdFor(knapp: HTMLElement): HTMLElement {
  return document.getElementById(knapp.getAttribute('aria-controls')!)!
}

describe('en seksjon', () => {
  it('står lukket med oppsummeringen, og åpnes og lukkes med knappen', async () => {
    const user = userEvent.setup()
    render(
      <Seksjon id="dosering" tittel="Dosering" oppsummering="3 doseringer">
        <p>Innholdet</p>
      </Seksjon>,
    )
    const knapp = screen.getByRole('button', { name: 'Dosering' })
    expect(screen.getByRole('heading', { level: 2, name: 'Dosering' })).toBeTruthy()
    expect(knapp.getAttribute('aria-expanded')).toBe('false')
    // Innholdet står i dokumentet, men skjult på en måte søket i nettleseren finner.
    expect(innholdFor(knapp).getAttribute('hidden')).toBe('until-found')
    expect(screen.getByText('Innholdet')).toBeTruthy()
    expect(screen.getByText('3 doseringer').id).toBe(knapp.getAttribute('aria-describedby'))

    await user.click(knapp)
    expect(knapp.getAttribute('aria-expanded')).toBe('true')
    expect(innholdFor(knapp).hasAttribute('hidden')).toBe(false)
    expect(screen.queryByText('3 doseringer')).toBeNull()
    expect(knapp.hasAttribute('aria-describedby')).toBe(false)

    await user.click(knapp)
    expect(knapp.getAttribute('aria-expanded')).toBe('false')
    expect(innholdFor(knapp).getAttribute('hidden')).toBe('until-found')
  })

  it('skjuler innholdet først når lukkingen har glidd ferdig', async () => {
    redusert = false
    const user = userEvent.setup()
    render(
      <Seksjon id="a" tittel="A" apenFraStart>
        <p>Innholdet</p>
      </Seksjon>,
    )
    const knapp = screen.getByRole('button', { name: 'A' })
    const innhold = innholdFor(knapp)
    expect(innhold.hasAttribute('hidden')).toBe(false)
    await user.click(knapp)
    expect(innhold.hasAttribute('hidden')).toBe(false)
    expect(innhold.parentElement!.hasAttribute('data-glir')).toBe(true)
    act(() => {
      const slutt = new Event('transitionend', { bubbles: true }) as TransitionEvent
      Object.defineProperty(slutt, 'propertyName', { value: 'grid-template-rows' })
      innhold.parentElement!.dispatchEvent(slutt)
    })
    expect(innhold.getAttribute('hidden')).toBe('until-found')
    expect(innhold.parentElement!.hasAttribute('data-glir')).toBe(false)
  })

  it('åpnes med et trykk i hodet, men ikke med knappene i overskriften', async () => {
    const user = userEvent.setup()
    const pille = vi.fn()
    render(
      <Seksjon id="a" tittel="A" oppsummering="Kort sagt" tittelTillegg={<button onClick={pille}>1</button>}>
        <p>Innholdet</p>
      </Seksjon>,
    )
    const knapp = screen.getByRole('button', { name: 'A' })
    await user.click(screen.getByRole('button', { name: '1' }))
    expect(pille).toHaveBeenCalled()
    expect(knapp.getAttribute('aria-expanded')).toBe('false')
    await user.click(screen.getByText('Kort sagt'))
    expect(knapp.getAttribute('aria-expanded')).toBe('true')
  })

  it('åpnes når en handling i hodet trykkes, siden den virker på innholdet', async () => {
    const user = userEvent.setup()
    const handling = vi.fn()
    render(
      <Seksjon id="a" tittel="A" handlinger={<button onClick={handling}>Rediger</button>}>
        <p>Innholdet</p>
      </Seksjon>,
    )
    const knapp = screen.getByRole('button', { name: 'A' })
    await user.click(screen.getByRole('button', { name: 'Rediger' }))
    expect(handling).toHaveBeenCalledTimes(1)
    expect(knapp.getAttribute('aria-expanded')).toBe('true')
    // En åpen skuff lukkes ikke av handlingen.
    await user.click(screen.getByRole('button', { name: 'Rediger' }))
    expect(knapp.getAttribute('aria-expanded')).toBe('true')
  })

  it('åpnes med tastaturet', async () => {
    const user = userEvent.setup()
    render(
      <Seksjon id="a" tittel="A">
        <p>Innholdet</p>
      </Seksjon>,
    )
    await user.tab()
    const knapp = screen.getByRole('button', { name: 'A' })
    expect(document.activeElement).toBe(knapp)
    await user.keyboard('{Enter}')
    expect(knapp.getAttribute('aria-expanded')).toBe('true')
    await user.keyboard(' ')
    expect(knapp.getAttribute('aria-expanded')).toBe('false')
  })

  it('åpnes når nettleserens eget søk finner noe i den', () => {
    render(
      <Seksjon id="a" tittel="A">
        <Detaljkort id="b" tittel="B">
          <p>Innholdet</p>
        </Detaljkort>
      </Seksjon>,
    )
    const detalj = screen.getByRole('button', { name: 'B', hidden: true })
    act(() => {
      innholdFor(detalj).dispatchEvent(new Event('beforematch'))
      innholdFor(screen.getByRole('button', { name: 'A' })).dispatchEvent(new Event('beforematch'))
    })
    expect(screen.getByRole('button', { name: 'A' }).getAttribute('aria-expanded')).toBe('true')
    expect(screen.getByRole('button', { name: 'B' }).getAttribute('aria-expanded')).toBe('true')
  })

  it('sier hvor mange søketreff den lukkede seksjonen har, uten å fremheve i oppsummeringen', () => {
    render(
      <Uthevingskilde ord={['halv']}>
        <Seksjon id="a" tittel="A" oppsummering={<Uthev tekst="Halveringstid" />}>
          <p>
            <Uthev tekst="Halveringstid og halvparten" />
          </p>
        </Seksjon>
      </Uthevingskilde>,
    )
    const knapp = screen.getByRole('button', { name: 'A' })
    expect(screen.getByText('2 treff')).toBeTruthy()
    expect(knapp.getAttribute('aria-describedby')).toContain(screen.getByText('2 treff').id)
    expect(document.querySelectorAll('mark.sidetreff')).toHaveLength(2)
  })
})

describe('de to nivåene', () => {
  it('har detaljkort med overskrift på nivå 3 i en seksjon', async () => {
    const user = userEvent.setup()
    render(
      <Seksjon id="preparater" tittel="Preparater" apenFraStart>
        <Detaljkort id="tablett" tittel="Tablett" oppsummering="4 preparater">
          <p>Preparatene</p>
        </Detaljkort>
      </Seksjon>,
    )
    const kort = screen.getByRole('group', { name: 'Tablett' })
    expect(within(kort).getByRole('heading', { level: 3 })).toBeTruthy()
    expect(kort.id).toBe('panel-preparater--tablett')
    expect(skufferRundt(screen.getByText('Preparatene'))).toEqual(['preparater', 'preparater/tablett'])
    await user.click(within(kort).getByRole('button', { name: 'Tablett' }))
    expect(screen.getByText('Preparatene').closest('[hidden]')).toBeNull()
  })

  it('har et fast detaljkort uten noe å åpne, med innholdet synlig under tittelen', () => {
    render(
      <Seksjon id="kinetikk" tittel="Kinetikk" apenFraStart>
        <Detaljkort id="t12" tittel="t½" ikon="hl" kanApnes={false} oppsummering="7 timer">
          <p>7 timer</p>
        </Detaljkort>
      </Seksjon>,
    )
    const kort = document.getElementById('panel-kinetikk--t12')!
    expect(kort.getAttribute('role')).toBe('group')
    expect(within(kort).getByRole('heading', { level: 3, name: 't½' })).toBeTruthy()
    expect(within(kort).queryByRole('button')).toBeNull()
    expect(kort.querySelector('.skuff__pil')).toBeNull()
    expect(kort.querySelector('.skuff__oppsummering')).toBeNull()
    expect(within(kort).getByText('7 timer').closest('[hidden]')).toBeNull()
    // Det er ingen skuff i styringen, så søket åpner bare seksjonen rundt det.
    expect(kort.hasAttribute('data-skuff')).toBe(false)
  })

  it('stopper en tredje skuff, og detaljkort utenfor en seksjon', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    expect(() =>
      render(
        <Seksjon id="a" tittel="A">
          <Seksjon id="b" tittel="B">
            x
          </Seksjon>
        </Seksjon>,
      ),
    ).toThrow(/bare to nivåer/)
    expect(() =>
      render(
        <Detaljkort id="a" tittel="A">
          x
        </Detaljkort>,
      ),
    ).toThrow(/bare to nivåer/)
    expect(() =>
      render(
        <Seksjon id="a" tittel="A">
          <Detaljkort id="b" tittel="B">
            <Detaljkort id="c" tittel="C">
              x
            </Detaljkort>
          </Detaljkort>
        </Seksjon>,
      ),
    ).toThrow(/bare to nivåer/)
    vi.mocked(console.error).mockRestore()
  })
})

describe('styringen for siden', () => {
  let styring: Seksjonsstyring | null = null
  function Fanger() {
    styring = useSeksjonsstyring()
    return null
  }

  function Side({ medKort = true }: { medKort?: boolean }) {
    return (
      <SeksjonsstyringKilde>
        <Fanger />
        <Seksjon id="kinetikk" tittel="Kinetikk">
          {medKort && (
            <Detaljkort id="metabolisme" tittel="Metabolisme">
              <p>
                Via <span data-testid="treff">CYP2D6</span>
              </p>
            </Detaljkort>
          )}
        </Seksjon>
        <Seksjon id="dosering" tittel="Dosering">
          <p>Dosene</p>
        </Seksjon>
      </SeksjonsstyringKilde>
    )
  }

  const apen = (navn: string) =>
    screen.getByRole('button', { name: navn, hidden: true }).getAttribute('aria-expanded') === 'true'

  it('åpner skuffene rundt et treff og ruller det fram', async () => {
    render(<Side />)
    act(() => styring!.apneTil(screen.getByTestId('treff')))
    expect(apen('Kinetikk')).toBe(true)
    expect(apen('Metabolisme')).toBe(true)
    expect(apen('Dosering')).toBe(false)
    // Søket åpner uten å gli, så treffet står der det skal når det rulles fram.
    expect(document.getElementById('panel-kinetikk')!.hasAttribute('data-stille')).toBe(true)
    await nesteBilde()
    expect(rullet).toHaveBeenCalledWith(screen.getByTestId('treff'), expect.objectContaining({ block: 'center' }))
  })

  it('åpner et sted fra en lenke, også når detaljkortet kommer senere', async () => {
    function Senere() {
      const [kort, setKort] = useState(false)
      return (
        <>
          <button onClick={() => setKort(true)}>Hent</button>
          <Side medKort={kort} />
        </>
      )
    }
    const user = userEvent.setup()
    render(<Senere />)
    act(() => styring!.apne(['kinetikk', 'metabolisme']))
    expect(apen('Kinetikk')).toBe(true)
    await user.click(screen.getByRole('button', { name: 'Hent' }))
    expect(apen('Metabolisme')).toBe(true)
    await nesteBilde()
    expect(rullet).toHaveBeenCalledWith(
      document.getElementById('panel-kinetikk--metabolisme'),
      expect.objectContaining({ block: 'start' }),
    )
  })

  /** Et område som alltid står fram, som «Viktige data». */
  function Fast() {
    const ref = useRef<HTMLDivElement>(null)
    useFastSted('viktige', ref)
    return (
      <div ref={ref} data-testid="fast">
        Nøkkeltallene
      </div>
    )
  }

  it('ruller til et sted som alltid står fram, uten å åpne eller lukke noe', async () => {
    const user = userEvent.setup()
    function Hel() {
      return (
        <SeksjonsstyringKilde>
          <Fanger />
          <Fast />
          <Seksjon id="dosering" tittel="Dosering">
            <p>Dosene</p>
          </Seksjon>
        </SeksjonsstyringKilde>
      )
    }
    render(<Hel />)
    await user.click(screen.getByRole('button', { name: 'Dosering' }))
    rullet.mockClear()
    act(() => styring!.apne(['viktige']))
    await nesteBilde()
    expect(rullet).toHaveBeenCalledWith(screen.getByTestId('fast'), expect.objectContaining({ block: 'start' }))
    // Seksjonen som sto åpen, står fortsatt åpen.
    expect(apen('Dosering')).toBe(true)
  })

  it('ruller til stedet som alltid står fram når det kommer etter lenken', async () => {
    function Senere() {
      const [vis, setVis] = useState(false)
      return (
        <SeksjonsstyringKilde>
          <Fanger />
          <button onClick={() => setVis(true)}>Hent</button>
          {vis && <Fast />}
        </SeksjonsstyringKilde>
      )
    }
    const user = userEvent.setup()
    render(<Senere />)
    act(() => styring!.apne(['viktige']))
    await nesteBilde()
    expect(rullet).not.toHaveBeenCalled()
    await user.click(screen.getByRole('button', { name: 'Hent' }))
    await nesteBilde()
    expect(rullet).toHaveBeenCalledWith(screen.getByTestId('fast'), expect.objectContaining({ block: 'start' }))
  })

  it('åpner seksjonen rundt et fast kort fra en lenke og ruller dit, uten å lukke det åpne kortet', async () => {
    const user = userEvent.setup()
    render(
      <SeksjonsstyringKilde>
        <Fanger />
        <Seksjon id="kinetikk" tittel="Kinetikk">
          <Detaljkort id="metabolisme" tittel="Metabolisme">
            <p>Via CYP2D6</p>
          </Detaljkort>
          <Detaljkort id="t12" tittel="t½" kanApnes={false}>
            7 timer
          </Detaljkort>
        </Seksjon>
        <Seksjon id="dosering" tittel="Dosering">
          <p>Dosene</p>
        </Seksjon>
      </SeksjonsstyringKilde>,
    )
    await user.click(screen.getByRole('button', { name: 'Dosering' }))
    act(() => styring!.apne(['kinetikk', 'metabolisme']))
    rullet.mockClear()
    act(() => styring!.apne(['kinetikk', 't12']))
    expect(apen('Kinetikk')).toBe(true)
    expect(apen('Dosering')).toBe(false)
    expect(apen('Metabolisme')).toBe(true)
    await nesteBilde()
    expect(rullet).toHaveBeenCalledWith(
      document.getElementById('panel-kinetikk--t12'),
      expect.objectContaining({ block: 'start' }),
    )
  })

  it('har ingen «åpne alle»', () => {
    render(<Side />)
    expect(styring).not.toHaveProperty('settAlle')
    expect(styring).not.toHaveProperty('alleApne')
  })
})

describe('én åpen skuff per nivå', () => {
  let styring: Seksjonsstyring | null = null
  function Fanger() {
    styring = useSeksjonsstyring()
    return null
  }

  /** Tre seksjoner; Kinetikk har tre detaljkort. Viktige data står åpen fra start. */
  function Side({ utenStyring = false }: { utenStyring?: boolean }) {
    const seksjoner = (
      <>
        <Fanger />
        <Seksjon id="viktige" tittel="Viktige" apenFraStart>
          <p>Kjernen</p>
        </Seksjon>
        <Seksjon id="kinetikk" tittel="Kinetikk">
          <Detaljkort id="absorpsjon" tittel="Absorpsjon">
            <p>Opptaket</p>
          </Detaljkort>
          <Detaljkort id="metabolisme" tittel="Metabolisme">
            <p>
              Via <span data-testid="treff">CYP2D6</span>
            </p>
          </Detaljkort>
          <Detaljkort id="eliminasjon" tittel="Eliminasjon">
            <p>Utskillelsen</p>
          </Detaljkort>
        </Seksjon>
        <Seksjon id="dosering" tittel="Dosering">
          <p>Dosene</p>
        </Seksjon>
      </>
    )
    return utenStyring ? seksjoner : <SeksjonsstyringKilde>{seksjoner}</SeksjonsstyringKilde>
  }

  const knapp = (navn: string) => screen.getByRole('button', { name: navn, hidden: true })
  /**
   * Skuffene som står åpne og synlige, i rekkefølgen på siden. Et detaljkort
   * husker at det sto åpent mens seksjonen er lukket, men står da skjult.
   */
  const apne = () =>
    ['Viktige', 'Kinetikk', 'Absorpsjon', 'Metabolisme', 'Eliminasjon', 'Dosering'].filter(
      (n) => knapp(n).getAttribute('aria-expanded') === 'true' && !knapp(n).closest('[hidden]'),
    )

  it('lukker de andre hovedseksjonene når en åpnes', async () => {
    const user = userEvent.setup()
    render(<Side />)
    expect(apne()).toEqual(['Viktige'])
    await user.click(knapp('Kinetikk'))
    expect(apne()).toEqual(['Kinetikk'])
    await user.click(knapp('Dosering'))
    expect(apne()).toEqual(['Dosering'])
    // Den som lukker den åpne, får alle lukket.
    await user.click(knapp('Dosering'))
    expect(apne()).toEqual([])
  })

  it('lukker de andre detaljkortene i seksjonen, og lar seksjonen stå åpen', async () => {
    const user = userEvent.setup()
    render(<Side />)
    await user.click(knapp('Kinetikk'))
    await user.click(knapp('Absorpsjon'))
    expect(apne()).toEqual(['Kinetikk', 'Absorpsjon'])
    await user.click(knapp('Eliminasjon'))
    expect(apne()).toEqual(['Kinetikk', 'Eliminasjon'])
    await user.click(knapp('Metabolisme'))
    expect(apne()).toEqual(['Kinetikk', 'Metabolisme'])
    // Kortet som sto åpent, står åpent igjen når seksjonen åpnes på nytt.
    await user.click(knapp('Dosering'))
    expect(apne()).toEqual(['Dosering'])
    await user.click(knapp('Kinetikk'))
    expect(apne()).toEqual(['Kinetikk', 'Metabolisme'])
  })

  it('følger regelen også i en seksjon uten styring for siden', async () => {
    const user = userEvent.setup()
    render(<Side utenStyring />)
    await user.click(knapp('Kinetikk'))
    await user.click(knapp('Absorpsjon'))
    await user.click(knapp('Eliminasjon'))
    expect(knapp('Absorpsjon').getAttribute('aria-expanded')).toBe('false')
    expect(knapp('Eliminasjon').getAttribute('aria-expanded')).toBe('true')
  })

  it('ender i samme tilstand når en direktelenke åpner et sted', () => {
    render(<Side />)
    act(() => styring!.apne(['kinetikk', 'eliminasjon']))
    expect(apne()).toEqual(['Kinetikk', 'Eliminasjon'])
    act(() => styring!.apne(['kinetikk', 'absorpsjon']))
    expect(apne()).toEqual(['Kinetikk', 'Absorpsjon'])
    act(() => styring!.apne(['dosering']))
    expect(apne()).toEqual(['Dosering'])
  })

  it('ender i samme tilstand når søket åpner skuffene rundt et treff', async () => {
    const user = userEvent.setup()
    render(<Side />)
    await user.click(knapp('Kinetikk'))
    await user.click(knapp('Absorpsjon'))
    await user.click(knapp('Dosering'))
    act(() => styring!.apneTil(screen.getByTestId('treff')))
    expect(apne()).toEqual(['Kinetikk', 'Metabolisme'])
  })

  it('ender i samme tilstand når nettleserens eget søk åpner en skuff, uten å rulle selv', async () => {
    const user = userEvent.setup()
    render(<Side />)
    await user.click(knapp('Kinetikk'))
    await user.click(knapp('Absorpsjon'))
    await user.click(knapp('Dosering'))
    await nesteBilde()
    rullet.mockClear()
    act(() => {
      innholdFor(knapp('Metabolisme')).dispatchEvent(new Event('beforematch'))
    })
    expect(apne()).toEqual(['Kinetikk', 'Metabolisme'])
    // Søsknene er lukket straks, før nettleseren ruller til treffet.
    expect(innholdFor(knapp('Dosering')).getAttribute('hidden')).toBe('until-found')
    expect(innholdFor(knapp('Absorpsjon')).getAttribute('hidden')).toBe('until-found')
    await nesteBilde()
    expect(rullet).not.toHaveBeenCalled()
  })

  it('lar den første som står åpen fra start, være den åpne, og lukker den når en annen åpnes', () => {
    render(
      <SeksjonsstyringKilde>
        <Fanger />
        <Seksjon id="a" tittel="A" apenFraStart>
          x
        </Seksjon>
        <Seksjon id="b" tittel="B" apenFraStart>
          y
        </Seksjon>
      </SeksjonsstyringKilde>,
    )
    expect(knapp('A').getAttribute('aria-expanded')).toBe('true')
    expect(knapp('B').getAttribute('aria-expanded')).toBe('false')
    act(() => styring!.apne(['b']))
    expect(knapp('A').getAttribute('aria-expanded')).toBe('false')
    expect(knapp('B').getAttribute('aria-expanded')).toBe('true')
  })
})

describe('rullingen', () => {
  const knapp = (navn: string) => screen.getByRole('button', { name: navn, hidden: true })
  const rulletTil = vi.fn()
  const VINDU = 800
  const RULLET = 1000
  /** Toppmenyen over og luften under: det synlige feltet er 800 − 88 − 28 = 684 px høyt. */
  const OVER = 88
  const UNDER = 28

  beforeEach(() => {
    rulletTil.mockClear()
    window.scrollTo = rulletTil as unknown as typeof window.scrollTo
    Object.defineProperty(window, 'innerHeight', { value: VINDU, configurable: true })
    Object.defineProperty(window, 'scrollY', { value: RULLET, configurable: true })
    Object.defineProperty(document.documentElement, 'scrollHeight', { value: 100_000, configurable: true })
    const ekte = window.getComputedStyle.bind(window)
    vi.spyOn(window, 'getComputedStyle').mockImplementation((el, pseudo) => {
      // Skuffene og kortene som rulles fram, har toppmenyen over og luften under som margen.
      if (!(el as Element).matches?.('.skuff, .styrkekort')) return ekte(el, pseudo)
      return { ...ekte(el, pseudo), scrollMarginTop: `${OVER}px`, scrollMarginBottom: `${UNDER}px` } as CSSStyleDeclaration
    })
  })

  afterEach(() => vi.mocked(window.getComputedStyle).mockRestore())

  function Side() {
    return (
      <SeksjonsstyringKilde>
        <Seksjon id="a" tittel="A" apenFraStart>
          <p>Første</p>
        </Seksjon>
        <Seksjon id="b" tittel="B">
          <Detaljkort id="k" tittel="K">
            <p>Kortet</p>
          </Detaljkort>
        </Seksjon>
      </SeksjonsstyringKilde>
    )
  }

  /**
   * Gir skuffen et sted i vinduet: toppen `top` px ned, et hode på `hode` px
   * og innhold på `innhold` px når den har glidd ferdig — men ennå ikke
   * glidd fram, som rett etter at den er åpnet.
   */
  function plasser(id: string, { top, hode, innhold }: { top: number; hode: number; innhold: number }) {
    const skuff = document.getElementById(id)!
    const inner = innholdFor(within(skuff).getAllByRole('button', { hidden: true })[0]!)
    skuff.getBoundingClientRect = () => ({ top, height: hode }) as DOMRect
    inner.getBoundingClientRect = () => ({ top: top + hode, height: 0 }) as DOMRect
    Object.defineProperty(inner, 'scrollHeight', { value: innhold, configurable: true })
    return skuff
  }

  /** Sier at skuffen har glidd ferdig. */
  function gliddFerdig(id: string) {
    const kropp = document.getElementById(id)!.querySelector('.skuff__kropp')!
    act(() => {
      const slutt = new Event('transitionend') as TransitionEvent
      Object.defineProperty(slutt, 'propertyName', { value: 'grid-template-rows' })
      kropp.dispatchEvent(slutt)
    })
  }

  /** Stedene siden er rullet til, i rekkefølge. */
  const steder = () => rulletTil.mock.calls.map(([valg]) => (valg as ScrollToOptions).top!)

  /** Klokka rullingen går etter, og rullingen gitt en varighet, som når siden ruller jevnt. */
  let klokke = 0
  function jevnRulling() {
    redusert = false
    klokke = 0
    vi.spyOn(performance, 'now').mockImplementation(() => klokke)
    document.documentElement.style.setProperty('--fart-rull', '400ms')
  }
  afterEach(() => {
    document.documentElement.style.removeProperty('--fart-rull')
    vi.mocked(performance.now).mockRestore?.()
  })

  it('midtstiller en skuff som får plass i det synlige feltet når den er åpnet', async () => {
    const user = userEvent.setup()
    render(<Side />)
    plasser('panel-b', { top: 300, hode: 60, innhold: 200 })
    await user.click(knapp('B'))
    await nesteBilde()
    // 260 px høy i et felt på 684: 212 px luft over og under.
    expect(rulletTil).toHaveBeenLastCalledWith({ top: RULLET + 300 - OVER - 212, behavior: 'instant' })
    expect(rullet).not.toHaveBeenCalled()
  })

  it('legger toppen av en skuff som er høyere enn feltet, rett under toppmenyen', async () => {
    const user = userEvent.setup()
    render(<Side />)
    plasser('panel-b', { top: 300, hode: 60, innhold: 900 })
    await user.click(knapp('B'))
    await nesteBilde()
    expect(rulletTil).toHaveBeenLastCalledWith({ top: RULLET + 300 - OVER, behavior: 'instant' })
  })

  it('gjør det samme for et detaljkort, målt uten kortene i det', async () => {
    const user = userEvent.setup()
    render(<Side />)
    await user.click(knapp('B'))
    plasser('panel-b--k', { top: -50, hode: 40, innhold: 100 })
    await nesteBilde()
    rulletTil.mockClear()
    await user.click(knapp('K'))
    await nesteBilde()
    // 140 px høyt: (684 − 140) / 2 = 272 px luft.
    expect(rulletTil).toHaveBeenLastCalledWith({ top: RULLET - 50 - OVER - 272, behavior: 'instant' })
  })

  it('ruller et underkort fram på samme måte når det åpnes, og ikke når det lukkes', async () => {
    const user = userEvent.setup()
    render(
      <SeksjonsstyringKilde>
        <Seksjon id="b" tittel="B" apenFraStart>
          <Detaljkort id="k" tittel="K" apenFraStart>
            <Underkortrutenett etikett="Underkortene">
              <Underkort id="u" anker="underkortet" tittel="U" oppsummering="Begynnelsen …">
                <p>Hele teksten</p>
              </Underkort>
            </Underkortrutenett>
          </Detaljkort>
        </Seksjon>
      </SeksjonsstyringKilde>,
    )
    await nesteBilde()
    rulletTil.mockClear()
    document.getElementById('underkortet')!.getBoundingClientRect = () => ({ top: 300, height: 140 }) as DOMRect
    await user.click(knapp('U'))
    await nesteBilde()
    // 140 px høyt: (684 − 140) / 2 = 272 px luft.
    expect(rulletTil).toHaveBeenLastCalledWith({ top: RULLET + 300 - OVER - 272, behavior: 'instant' })
    expect(rullet).not.toHaveBeenCalled()
    rulletTil.mockClear()
    await user.click(knapp('U'))
    await nesteBilde()
    expect(rulletTil).not.toHaveBeenCalled()
  })

  it('ruller et styrkekort i «Preparater» fram på samme måte når det åpnes', async () => {
    const user = userEvent.setup()
    const styrke = (id: string, tekst: string): Styrkegruppe =>
      ({
        id,
        nokkel: id,
        styrke: tekst,
        presisering: null,
        mengde: null,
        ledd: [],
        uten_styrke: [],
        kombinasjon: false,
        preparater: [{ preparat: `p-${id}`, navn: `Syntetisk ${tekst}`, produsenter: [], merker: [], deling: 'ukjent' }],
      }) as unknown as Styrkegruppe
    const form: Formgruppe = { id: 'tab', form: 'Tablett', ikon: formikon(null, 'Tablett'), styrker: [styrke('s10', '10 mg'), styrke('s25', '25 mg')], deling: 'ukjent' }
    render(<Styrkerutenett form={form} anker="styrkene" valgt={null} onVelg={() => {}} />)
    const tjuefem = screen.getByRole('button', { name: /25 mg/ })
    tjuefem.closest('li')!.getBoundingClientRect = () => ({ top: 600, height: 100 }) as DOMRect
    await user.click(tjuefem)
    expect(tjuefem.getAttribute('aria-expanded')).toBe('true')
    await nesteBilde()
    // 100 px høyt: (684 − 100) / 2 = 292 px luft.
    expect(rulletTil).toHaveBeenLastCalledWith({ top: RULLET + 600 - OVER - 292, behavior: 'instant' })
    expect(rullet).not.toHaveBeenCalled()
  })

  it('ruller ikke når skuffen lukkes', async () => {
    const user = userEvent.setup()
    render(<Side />)
    await user.click(knapp('A'))
    await nesteBilde()
    expect(rulletTil).not.toHaveBeenCalled()
    expect(rullet).not.toHaveBeenCalled()
  })

  it('ruller i én jevn bevegelse som lander der skuffen står ferdig åpnet, uten å gå for langt', async () => {
    jevnRulling()
    const user = userEvent.setup()
    render(<Side />)
    plasser('panel-b', { top: 300, hode: 60, innhold: 900 })
    await user.click(knapp('B'))
    // Søskenet over lukkes uten å gli, så toppen av skuffen står stille mens siden ruller dit.
    const a = document.getElementById('panel-a')!
    expect(a.hasAttribute('data-stille')).toBe(true)
    expect(innholdFor(knapp('A')).getAttribute('hidden')).toBe('until-found')
    const b = document.getElementById('panel-b')!
    expect(b.hasAttribute('data-stille')).toBe(false)
    expect(innholdFor(knapp('B')).parentElement!.hasAttribute('data-glir')).toBe(true)
    const mal = RULLET + 300 - OVER

    await nesteBilde()
    // Så lenge klokka står, står siden der den var. Et tregt testmiljø kan rekke flere bilder før dette.
    expect(steder().length).toBeGreaterThan(0)
    expect(new Set(steder())).toEqual(new Set([RULLET]))
    klokke = 200
    await nesteBilde()
    expect(steder().at(-1)).toBeGreaterThan(RULLET)
    expect(steder().at(-1)).toBeLessThan(mal)
    klokke = 400
    await nesteBilde()
    expect(steder().at(-1)).toBe(mal)
    // Siden følger skuffen til den har glidd ferdig, og slipper så.
    gliddFerdig('panel-b')
    await nesteBilde()
    const kall = rulletTil.mock.calls.length
    await nesteBilde()
    expect(rulletTil).toHaveBeenCalledTimes(kall)
    // Hele veien framover, aldri forbi målet og tilbake.
    const veien = steder()
    expect(veien.every((top, i) => top <= mal && (i === 0 || top >= veien[i - 1]!))).toBe(true)
    expect(rulletTil).toHaveBeenLastCalledWith({ top: mal, behavior: 'instant' })
  })

  it('åpner uten å gli og ruller straks for den som har bedt om mindre bevegelse', async () => {
    const user = userEvent.setup()
    render(<Side />)
    plasser('panel-b', { top: 300, hode: 60, innhold: 200 })
    await user.click(knapp('B'))
    expect(innholdFor(knapp('B')).parentElement!.hasAttribute('data-glir')).toBe(false)
    expect(innholdFor(knapp('B')).hasAttribute('hidden')).toBe(false)
    await nesteBilde()
    await nesteBilde()
    expect(rulletTil).toHaveBeenCalledTimes(1)
    expect(rulletTil).toHaveBeenCalledWith({ top: RULLET + 300 - OVER - 212, behavior: 'instant' })
  })

  it('sikter mot den virkelige høyden når skuffen blir en annen enn ventet', async () => {
    jevnRulling()
    const user = userEvent.setup()
    render(<Side />)
    plasser('panel-b', { top: 300, hode: 60, innhold: 200 })
    await user.click(knapp('B'))
    await nesteBilde()
    // Ferdig åpnet ble skuffen 40 px høyere enn ventet (luft under som også glir): 300 px, 192 px luft.
    const skuff = document.getElementById('panel-b')!
    skuff.getBoundingClientRect = () => ({ top: 300, height: 300 }) as DOMRect
    const inner = innholdFor(knapp('B'))
    inner.getBoundingClientRect = () => ({ top: 360, height: 200 }) as DOMRect
    klokke = 400
    gliddFerdig('panel-b')
    await nesteBilde()
    expect(rulletTil).toHaveBeenLastCalledWith({ top: RULLET + 300 - OVER - 192, behavior: 'instant' })
  })

  it('begynner der skuffen sto, når et åpent søsken over den lukkes', async () => {
    const user = userEvent.setup()
    render(<Side />)
    // B står 900 px ned; når A over lukkes, havner den 600 px høyere opp.
    const b = plasser('panel-b', { top: 900, hode: 60, innhold: 900 })
    // Etter at appen har tatt imot trykket, står B der den havner.
    const flytt = () => {
      b.getBoundingClientRect = () => ({ top: 300, height: 60 }) as DOMRect
    }
    document.addEventListener('click', flytt, { once: true })
    await user.click(knapp('B'))
    await nesteBilde()
    expect(rulletTil.mock.calls[0]).toEqual([{ top: RULLET - 600, behavior: 'instant' }])
  })

  it('lar siden ligge når brukeren har begynt å rulle selv', async () => {
    jevnRulling()
    const user = userEvent.setup()
    render(<Side />)
    plasser('panel-b', { top: 300, hode: 60, innhold: 900 })
    await user.click(knapp('B'))
    await nesteBilde()
    act(() => {
      window.dispatchEvent(new Event('wheel'))
    })
    const kall = rulletTil.mock.calls.length
    klokke = 200
    await nesteBilde()
    gliddFerdig('panel-b')
    await nesteBilde()
    expect(rulletTil).toHaveBeenCalledTimes(kall)
  })

  it('lar ikke nettleseren flytte siden på egen hånd mens skuffen åpnes og siden ruller', async () => {
    jevnRulling()
    const user = userEvent.setup()
    render(<Side />)
    plasser('panel-b', { top: 300, hode: 60, innhold: 900 })
    const anker = () => document.documentElement.style.getPropertyValue('overflow-anchor')
    expect(anker()).toBe('')
    await user.click(knapp('B'))
    expect(anker()).toBe('none')
    await nesteBilde()
    await nesteBilde()
    expect(anker()).toBe('none')
    klokke = 400
    gliddFerdig('panel-b')
    await nesteBilde()
    expect(anker()).toBe('')
  })

  it('bruker toppmenyen og luften under som grenser for feltet', () => {
    const css = readFileSync('src/styles/seksjoner.css', 'utf8')
    expect(css).toMatch(/\.skuff\s*\{[^}]*scroll-margin-block:\s*var\(--toppmeny-offset\)/)
    expect(css).toMatch(/\.skuff\s*\{\s*scroll-margin-bottom:\s*var\(--dokk-offset\)/)
    // Styrkekortene i «Preparater» har de samme grensene.
    const preparater = readFileSync('src/styles/preparater.css', 'utf8')
    expect(preparater).toMatch(/\.styrkekort\s*\{[^}]*scroll-margin-block:\s*var\(--toppmeny-offset\) var\(--rom-7\)/)
    expect(preparater).toMatch(/\.styrkekort\s*\{\s*scroll-margin-bottom:\s*var\(--dokk-offset\)/)
  })

  it('klipper innholdet ved kroppens kant mens skuffen glir, så det ikke blir et tomt bånd nederst', () => {
    const css = readFileSync('src/styles/seksjoner.css', 'utf8')
    expect(css).toMatch(/\.skuff__kropp\[data-glir\]\s*\{\s*overflow:\s*hidden/)
    expect(css).not.toMatch(/\.skuff__kropp\[data-glir\]\s*>\s*\.skuff__inner/)
  })
})

describe('stilarkene rundt skuffene', () => {
  // Andre deler av appen kan bruke de samme navnene på attributtene sine. Et
  // stilark som styler et slikt attributt alene, uten sitt eget element eller
  // sin egen klasse foran, treffer da også skuffene (et dra-og-slipp-trekk i
  // kalenderen tonet ned alle detaljkortene på fagsidene).
  it('styler ikke skuffenes tilstandsattributter uten å avgrense dem', () => {
    render(
      <SeksjonsstyringKilde>
        <Seksjon id="s" tittel="S" ikon="hl" apenFraStart>
          <Skuffrutenett>
            <li>
              <Detaljkort id="a" tittel="A" ikon="hl" apenFraStart>
                <p>Åpent</p>
              </Detaljkort>
            </li>
            <li>
              <Detaljkort id="b" tittel="B">
                <p>Lukket</p>
              </Detaljkort>
            </li>
          </Skuffrutenett>
        </Seksjon>
      </SeksjonsstyringKilde>,
    )
    const attributter = new Set<string>()
    // Skuffens egne deler (ikke ikonene, som har sine egne, felles attributter).
    for (const el of document.querySelectorAll('.skuff, [class^="skuff__"]')) {
      for (const { name } of el.attributes) if (name.startsWith('data-')) attributter.add(name)
    }
    expect(attributter).toContain('data-flyttes')
    expect(attributter).toContain('data-apen')

    const stilark = readdirSync('src', { recursive: true, encoding: 'utf8' }).filter((f) => f.endsWith('.css'))
    expect(stilark.length).toBeGreaterThan(10)
    const navn = [...attributter].join('|')
    // Attributtet først i en sammensatt velger: etter start, mellomrom, komma eller kombinator.
    const alene = new RegExp(`(^|[\\s,>+~])\\[(${navn})[\\]=~|^$*]`, 'gm')
    const funn = stilark.flatMap((fil) => {
      const css = readFileSync(`src/${fil}`, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')
      return [...css.matchAll(alene)].map((m) => `${fil}: ${m[0].trim()}`)
    })
    expect(funn).toEqual([])
  })
})

describe('oppsummeringene', () => {
  it('ramser opp delene uten tomme og gjentatte', () => {
    expect(ramsOpp(['Absorpsjon', '', null, ' Metabolisme ', 'Absorpsjon', false])).toBe('Absorpsjon · Metabolisme')
    expect(ramsOpp([])).toBe('')
  })

  it('kutter en forhåndsvisning ved et ordskille og viser at noe er utelatt', () => {
    expect(forhandsvisning('Kort  tekst.')).toBe('Kort tekst.')
    const lang = 'Metaboliseres i leveren, hovedsakelig via CYP2D6, til en aktiv metabolitt med lengre halveringstid.'
    expect(forhandsvisning(lang, 40)).toBe('Metaboliseres i leveren, hovedsakelig …')
  })

  it('sier om forhåndsvisningen må kutte, regnet på teksten på én linje', () => {
    expect(kuttes('a'.repeat(FORHANDSVISNINGSLENGDE))).toBe(false)
    expect(kuttes('a'.repeat(FORHANDSVISNINGSLENGDE + 1))).toBe(true)
    expect(kuttes(`  ${'a '.repeat(FORHANDSVISNINGSLENGDE / 2)}\n\n `)).toBe(false)
  })

  it('bøyer antallet', () => {
    expect(antall(1, 'rad', 'rader')).toBe('1 rad')
    expect(antall(3, 'rad', 'rader')).toBe('3 rader')
  })
})
