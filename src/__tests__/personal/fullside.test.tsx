// @vitest-environment jsdom
/**
 * Fullsidevisningen av kalenderen (#902): listen og skuffen, Escape i riktig
 * rekkefølge, resten av appen inert, og regnestykkene bak radene som fyller
 * høyden og den vertikale zoomen i navnekolonnen. Selve oppsettet (hva som
 * dekker vinduet, hvem som ruller) prøves i nettleseren
 * (`qa/personalfullsidenettleser.ts`, FS1–FS7).
 */
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { useRef, useState } from 'react'
import { afterEach, describe, expect, it } from 'vitest'
import { FullsideKontekst, Fullsidelist, Kalendergrense, useFullsidevisning } from '../../personal/kalender/fullside'
import { fyllFaktor, minsteFaktor, RADHOYDE_FULLSIDE, radzoomet, RADZOOMLENGDE, tilLagring, UKEHOYDE } from '../../personal/kalender/visninger/tidslinjeskala'

afterEach(() => {
  cleanup()
  localStorage.clear()
})

/** En kalender med fullsidevisningen, ved siden av en «toppmeny» som skal bli inert. */
function Proeve({ visning = 'uke' }: { visning?: string }) {
  const rot = useRef<HTMLDivElement>(null)
  const f = useFullsidevisning('fagmiljo', visning, rot)
  return (
    <FullsideKontekst.Provider value={f.verdi}>
      <div ref={rot} data-fullside={f.verdi.aktiv ? '' : undefined}>
        {f.verdi.aktiv ? (
          <Fullsidelist
            nav={<span>Desember 2026</span>}
            angre={<button type="button">Angre</button>}
            visning={<button type="button">Uke</button>}
            valg={<button type="button">Helg</button>}
            antall={2}
            radhoyde
            onAvslutt={() => f.settAktiv(false)}
            onHurtigplass={f.settHurtigplass}
          />
        ) : (
          <button type="button" onClick={() => f.settAktiv(true)}>
            Fullsidevisning
          </button>
        )}
      </div>
    </FullsideKontekst.Provider>
  )
}

function vis() {
  render(
    <div>
      <header data-testid="toppmeny">Toppmeny</header>
      <main>
        {/* Som i Kalenderside: leverandørenes vinduer står ved siden av kalenderen, inni grensen. */}
        <Kalendergrense>
          <div>
            <Proeve />
          </div>
          <div data-testid="vindu">Ny aktivitet</div>
        </Kalendergrense>
      </main>
    </div>,
  )
  fireEvent.click(screen.getByRole('button', { name: 'Fullsidevisning' }))
}

const esc = () => act(() => void fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' }))

describe('fullsidevisningen', () => {
  it('gjør resten av appen inert, viser filtrene som er på, og Avslutt går tilbake', () => {
    vis()
    expect(screen.getByTestId('toppmeny').closest('[inert]')).not.toBeNull()
    // Kalenderens egne vinduer ved siden av kalenderen kan brukes.
    expect(screen.getByTestId('vindu').closest('[inert]')).toBeNull()
    expect(screen.getByRole('button', { name: /Filtre og valg/ }).textContent).toContain('2')
    fireEvent.click(screen.getByRole('button', { name: 'Avslutt fullsidevisning' }))
    expect(screen.getByRole('button', { name: 'Fullsidevisning' })).toBeTruthy()
    expect(screen.getByTestId('toppmeny').closest('[inert]')).toBeNull()
  })

  it('skuffen åpnes og lukkes med knappen, er inert når den er lukket, og står over listen (ingen ny høyde)', () => {
    vis()
    const knapp = screen.getByRole('button', { name: /Filtre og valg/ })
    const skuff = screen.getByRole('group', { name: 'Filtre og valg', hidden: true })
    expect(knapp.getAttribute('aria-expanded')).toBe('false')
    expect(skuff.hasAttribute('inert')).toBe(true)
    fireEvent.click(knapp)
    expect(knapp.getAttribute('aria-expanded')).toBe('true')
    expect(skuff.hasAttribute('data-apen')).toBe(true)
    expect(skuff.hasAttribute('inert')).toBe(false)
    // «Tilpass radhøyden» står i skuffen og er på til radhøyden justeres for hånd.
    expect(screen.getByRole('button', { name: 'Tilpass radhøyden' }).getAttribute('aria-pressed')).toBe('true')
    fireEvent.click(knapp)
    expect(skuff.hasAttribute('data-apen')).toBe(false)
  })

  it('Escape lukker først skuffen, så fullsidevisningen, ett trykk om gangen', () => {
    vis()
    fireEvent.click(screen.getByRole('button', { name: /Filtre og valg/ }))
    esc()
    expect(screen.getByRole('button', { name: /Filtre og valg/ }).getAttribute('aria-expanded')).toBe('false')
    expect(screen.queryByRole('button', { name: 'Avslutt fullsidevisning' })).not.toBeNull()
    esc()
    expect(screen.queryByRole('button', { name: 'Avslutt fullsidevisning' })).toBeNull()
  })

  it('«Tilpass radhøyden» huskes på enheten, for hver visning', () => {
    vis()
    fireEvent.click(screen.getByRole('button', { name: /Filtre og valg/ }))
    fireEvent.click(screen.getByRole('button', { name: 'Tilpass radhøyden' }))
    expect(screen.getByRole('button', { name: 'Tilpass radhøyden' }).getAttribute('aria-pressed')).toBe('false')
    expect(localStorage.getItem('personal.kalender.fullside.tilpass.uke')).toBe('nei')
    expect(localStorage.getItem('personal.kalender.fullside.tilpass.tidslinje')).toBeNull()
  })
})

/** Smal flate: `matchMedia` svarer ja på alt så lenge prøven varer. */
function smalFlate() {
  const for_ = window.matchMedia
  window.matchMedia = ((sporring: string) => ({ matches: true, media: sporring, addEventListener: () => {}, removeEventListener: () => {} })) as unknown as typeof window.matchMedia
  return () => void (window.matchMedia = for_)
}

/** Kalenderens verktøylinje slik `Kalender` setter den sammen: listen i fullsidevisningen og på smale flater. */
function Linje({ visning = 'dag' }: { visning?: string }) {
  const rot = useRef<HTMLDivElement>(null)
  const f = useFullsidevisning('fagmiljo', visning, rot)
  const [flervalg, settFlervalg] = useState(false)
  return (
    <FullsideKontekst.Provider value={f.verdi}>
      <div ref={rot}>
        {f.medList ? (
          <Fullsidelist
            nav={<span>Desember 2026</span>}
            angre={<button type="button">Angre</button>}
            visning={<button type="button">Dag</button>}
            valg={
              <button type="button" aria-pressed={flervalg} onClick={() => settFlervalg((x) => !x)}>
                Velg flere
              </button>
            }
            antall={0}
            radhoyde
            onAvslutt={f.verdi.aktiv ? () => f.settAktiv(false) : undefined}
            onFullside={f.verdi.aktiv ? undefined : () => f.settAktiv(true)}
            onHurtigplass={f.settHurtigplass}
            lukkVed={flervalg}
          />
        ) : (
          <p>Vanlig verktøylinje</p>
        )}
        <output>{f.verdi.hurtigplass ? 'plass' : 'ingen plass'}</output>
      </div>
    </FullsideKontekst.Provider>
  )
}

describe('listen i den vanlige visningen på smale flater (#1111)', () => {
  it('brede flater har den vanlige verktøylinjen og ingen plass i en skuff', () => {
    render(<Linje />)
    expect(screen.getByText('Vanlig verktøylinje')).toBeTruthy()
    expect(screen.getByText('ingen plass')).toBeTruthy()
  })

  it('smale flater har listen i siden: skuffen med Angre og valgene, plass til visningens egne valg, og ingenting er inert', () => {
    const tilbake = smalFlate()
    try {
      render(
        <div>
          <header data-testid="toppmeny">Toppmeny</header>
          <Linje />
        </div>,
      )
      const knapp = screen.getByRole('button', { name: /Filtre og valg/ })
      const skuff = screen.getByRole('group', { name: 'Filtre og valg', hidden: true })
      expect(knapp.closest('.fullside__list')!.hasAttribute('data-i-siden')).toBe(true)
      expect(screen.getByTestId('toppmeny').closest('[inert]')).toBeNull()
      expect(screen.getByText('plass')).toBeTruthy()
      // Lukket skuff kan ikke nås; åpen har den Angre og valgene, men ikke «Tilpass radhøyden» (bare fullsidevisningen).
      expect(skuff.hasAttribute('inert')).toBe(true)
      fireEvent.click(knapp)
      expect(skuff.hasAttribute('inert')).toBe(false)
      expect(within(skuff).getByRole('button', { name: 'Angre' })).toBeTruthy()
      expect(within(skuff).queryByRole('button', { name: 'Tilpass radhøyden' })).toBeNull()
      // «Velg flere» trenger kalenderen under: skuffen lukkes av seg selv.
      fireEvent.click(within(skuff).getByRole('button', { name: 'Velg flere' }))
      expect(knapp.getAttribute('aria-expanded')).toBe('false')
    } finally {
      tilbake()
    }
  })

  it('knappen ytterst slår på fullsidevisningen, som avsluttes tilbake til listen i siden', () => {
    const tilbake = smalFlate()
    try {
      render(<Linje />)
      expect(screen.queryByRole('button', { name: 'Avslutt fullsidevisning' })).toBeNull()
      fireEvent.click(screen.getByRole('button', { name: 'Fullsidevisning (F)' }))
      expect(screen.getByRole('button', { name: /Filtre og valg/ }).closest('.fullside__list')!.hasAttribute('data-i-siden')).toBe(false)
      fireEvent.click(screen.getByRole('button', { name: 'Avslutt fullsidevisning' }))
      expect(screen.getByRole('button', { name: 'Fullsidevisning (F)' })).toBeTruthy()
    } finally {
      tilbake()
    }
  })
})

/** En ramme med `inni` px plass, og en tabell som er `fast` px pluss `per` px per hel faktor høy. */
function ramme(inni: number, fast: number, per: number, variabel: string) {
  const r = document.createElement('div')
  const t = document.createElement('table')
  r.append(t)
  Object.defineProperty(r, 'clientHeight', { value: inni })
  t.getBoundingClientRect = () => ({ height: fast + per * Number(r.style.getPropertyValue(variabel)) }) as DOMRect
  return r
}

describe('radene fyller høyden (fyllFaktor)', () => {
  it('finner faktoren som fyller rammen helt ned, uten å gå over (overskrifter og aktivitetsrad regnet med)', () => {
    const r = ramme(835, 135, 12 * 28, RADHOYDE_FULLSIDE.variabel)
    const f = fyllFaktor(r, RADHOYDE_FULLSIDE, 1)
    const hoyde = 135 + 12 * 28 * f
    expect(hoyde).toBeLessThanOrEqual(835)
    expect(835 - hoyde).toBeLessThan(1)
    expect(r.style.getPropertyValue(RADHOYDE_FULLSIDE.variabel)).toBe(String(f))
  })

  it('går aldri under den minste høyden: da ruller rammen', () => {
    const r = ramme(400, 135, 40 * 52, UKEHOYDE.variabel)
    expect(fyllFaktor(r, UKEHOYDE, 2)).toBe(UKEHOYDE.minst)
  })

  it('stopper når radene ikke vokser med faktoren', () => {
    const r = ramme(600, 500, 0, UKEHOYDE.variabel)
    expect(fyllFaktor(r, UKEHOYDE, 1.5)).toBe(1.5)
  })

  it('går aldri over rammen når radene rundes av til hele punkter hver for seg (#965)', () => {
    // Tolv rader à 28 px ganger faktoren, hver rundet opp til et helt punkt (som i noen nettlesere).
    for (const inni of [835, 836, 840, 851, 900]) {
      const r = ramme(inni, 0, 0, RADHOYDE_FULLSIDE.variabel)
      const hoyde = () => 135 + 12 * Math.ceil(28 * Number(r.style.getPropertyValue(RADHOYDE_FULLSIDE.variabel)))
      r.querySelector('table')!.getBoundingClientRect = () => ({ height: hoyde() }) as DOMRect
      fyllFaktor(r, RADHOYDE_FULLSIDE, 1)
      expect(hoyde()).toBeLessThanOrEqual(inni)
      expect(inni - hoyde()).toBeLessThan(24)
    }
  })
})

describe('høyden som lagres etter et drag (tilLagring, #965)', () => {
  it('lagrer den minste ved fyllhøyden (innenfor avrundingen), så radene fortsatt fyller høyden i et lavere vindu', () => {
    const r = document.createElement('div')
    r.dataset.fyll = '2.0281'
    expect(tilLagring(r, RADHOYDE_FULLSIDE, 2.0281)).toBe(RADHOYDE_FULLSIDE.minst)
    expect(tilLagring(r, RADHOYDE_FULLSIDE, 2.03)).toBe(RADHOYDE_FULLSIDE.minst)
    expect(tilLagring(r, RADHOYDE_FULLSIDE, 2.5)).toBe(2.5)
  })

  it('beholder et lite steg opp fra fyllhøyden, som ett trykk på tastaturet (16 px)', () => {
    const r = document.createElement('div')
    r.dataset.fyll = '3.5'
    // Fem ukerader à 52 px: 16 px er 16 / 260 av én faktor.
    expect(tilLagring(r, UKEHOYDE, 3.5 + 16 / 260)).toBeCloseTo(3.5615, 3)
  })

  it('endrer ingenting utenfor fullsidevisningen ut over den minste', () => {
    expect(tilLagring(document.createElement('div'), UKEHOYDE, 1.4)).toBe(1.4)
    expect(tilLagring(null, UKEHOYDE, 1)).toBe(1)
  })
})

describe('vertikal zoom i navnekolonnen (radzoomet)', () => {
  it('høyre gjør radene høyere og venstre lavere, speilvendt av zoomen i tidsradene', () => {
    expect(radzoomet(RADHOYDE_FULLSIDE, 2, RADZOOMLENGDE)).toBeCloseTo(2 * Math.E, 1)
    expect(radzoomet(RADHOYDE_FULLSIDE, 4, -RADZOOMLENGDE)).toBeCloseTo(4 / Math.E, 1)
    expect(radzoomet(RADHOYDE_FULLSIDE, 2, 0)).toBe(2)
  })

  it('holder seg innenfor skalaen, men kan fortsette fra en fylt høyde over den', () => {
    expect(radzoomet(UKEHOYDE, 1, -1000)).toBe(UKEHOYDE.minst)
    expect(radzoomet(UKEHOYDE, 1, 1000)).toBe(UKEHOYDE.mest)
    expect(radzoomet(UKEHOYDE, 7, 10)).toBe(7)
  })

  it('går aldri under fyllhøyden, så det aldri blir luft under tabellen (#910)', () => {
    expect(radzoomet(RADHOYDE_FULLSIDE, 4, -1000, 2.5)).toBe(2.5)
    expect(radzoomet(RADHOYDE_FULLSIDE, 2, RADZOOMLENGDE, 2.5)).toBeCloseTo(2 * Math.E, 1)
    // Fyller radene mer enn skalaens største høyde, står de der.
    expect(radzoomet(UKEHOYDE, 6, -1000, 6)).toBe(6)
    // Avrundingen går aldri under fyllhøyden (#965).
    expect(radzoomet(UKEHOYDE, 3, -1000, 1.2149)).toBe(1.2149)
  })
})

describe('den minste radhøyden for hånd (minsteFaktor, #910)', () => {
  it('er fyllhøyden på rammen i fullsidevisningen, ellers skalaens minste', () => {
    const r = document.createElement('div')
    expect(minsteFaktor(r, UKEHOYDE)).toBe(UKEHOYDE.minst)
    r.dataset.fyll = '2.4'
    expect(minsteFaktor(r, UKEHOYDE)).toBe(2.4)
    r.dataset.fyll = '0.5'
    expect(minsteFaktor(r, UKEHOYDE)).toBe(UKEHOYDE.minst)
    expect(minsteFaktor(null, RADHOYDE_FULLSIDE)).toBe(RADHOYDE_FULLSIDE.minst)
  })
})
