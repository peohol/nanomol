// @vitest-environment jsdom
/**
 * Venteindikatoren (docs/venteindikator.md): kurven er modellen, prikken
 * ligger på kurvens ende hele tiden, løkken er sømløs, og indikatoren og
 * sperringen forsvinner når arbeidet er over, også ved feil.
 */
import { readFileSync } from 'node:fs'
import { act, cleanup, render, screen } from '@testing-library/react'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { KURVE, MODELL, RUTENETT, bevegelseCss, disposisjon, lagKurve, steadyState } from '../components/venting/kurve'
import { Oppstart } from '../components/konto/Oppstart'
import { Ventefelt } from '../components/venting/Ventefelt'
import { STREKER, VENT_FORSINKELSE_MS, Venteindikator } from '../components/venting/Venteindikator'
import { Ventelag, useVentelag } from '../components/venting/Ventelag'
import { aktiveVentinger, venterPa } from '../components/venting/ventelag'

beforeAll(() => {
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
  vi.useRealTimers()
})

/**
 * Den samme modellen løst numerisk (Runge–Kutta 4) dose for dose, med depot,
 * sentralt og perifert kompartment, til den har nådd steady state. Gir
 * konsentrasjonen i sentralkompartmentet gjennom siste intervall.
 */
function numeriskSteadyState(punkter: number): number[] {
  const { ka, k10, k12, k21, tau } = MODELL
  const deriv = ([d, s, p]: number[]) => [-ka * d!, ka * d! - (k10 + k12) * s! + k21 * p!, k12 * s! - k21 * p!]
  const skritt = 2000
  const h = tau / skritt
  let x = [0, 0, 0]
  let siste: number[] = []
  for (let dose = 0; dose < 80; dose++) {
    x = [x[0]! + 1, x[1]!, x[2]!]
    siste = []
    for (let i = 0; i < skritt; i++) {
      if (i % (skritt / punkter) === 0) siste.push(x[1]!)
      const k1 = deriv(x)
      const k2 = deriv(x.map((v, j) => v + (h / 2) * k1[j]!))
      const k3 = deriv(x.map((v, j) => v + (h / 2) * k2[j]!))
      const k4 = deriv(x.map((v, j) => v + h * k3[j]!))
      x = x.map((v, j) => v + (h / 6) * (k1[j]! + 2 * k2[j]! + 2 * k3[j]! + k4[j]!))
    }
  }
  return siste
}

/** Punktene i en SVG-sti av formen `Mx yLx y…`. */
function punkter(sti: string): [number, number][] {
  return sti
    .slice(1)
    .split('L')
    .map((p) => p.split(' ').map(Number) as [number, number])
}

/** Høyden på en polylinje ved `x`, rettlinjet mellom punktene. */
function hoydeVed(linje: [number, number][], x: number): number {
  const i = linje.findIndex(([px], j) => px <= x && x <= linje[j + 1]![0])
  const [x1, y1] = linje[i]!
  const [x2, y2] = linje[i + 1]!
  return y1 + ((y2 - y1) * (x - x1)) / (x2 - x1)
}

/** Prikkens høyde ved andel `s` av syklusen, rettlinjet mellom nøkkelbildene, som CSS. */
function prikkVed(s: number): number {
  const siste = KURVE.prikk.length - 1
  const k = Math.min(Math.floor(s * siste), siste - 1)
  const brok = s * siste - k
  return KURVE.prikk[k]! + (KURVE.prikk[k + 1]! - KURVE.prikk[k]!) * brok
}

describe('modellen', () => {
  it('har disposisjonskonstanter som oppfyller tokompartmentligningen', () => {
    const { alfa, beta } = disposisjon(MODELL)
    expect(alfa + beta).toBeCloseTo(MODELL.k10 + MODELL.k12 + MODELL.k21, 12)
    expect(alfa * beta).toBeCloseTo(MODELL.k10 * MODELL.k21, 12)
    expect(alfa).toBeGreaterThan(beta)
  })

  it('gir samme steady state som modellen løst numerisk dose for dose', () => {
    const numerisk = numeriskSteadyState(40)
    numerisk.forEach((c, i) => {
      expect(steadyState((i * MODELL.tau) / 40)).toBeCloseTo(c, 6)
    })
  })

  it('er periodisk og sammenhengende ved hver ny dose', () => {
    expect(steadyState(MODELL.tau - 1e-9)).toBeCloseTo(steadyState(0), 6)
    expect(steadyState(2.3 + 3 * MODELL.tau)).toBeCloseTo(steadyState(2.3), 12)
  })

  it('stiger raskt etter dosen og faller langsommere mot neste', () => {
    const topptid = Array.from({ length: 600 }, (_, i) => (i * MODELL.tau) / 600).reduce((a, b) =>
      steadyState(b) > steadyState(a) ? b : a,
    )
    expect(topptid).toBeGreaterThan(0.5)
    expect(topptid).toBeLessThan(2)
    expect(steadyState(0)).toBeLessThan(steadyState(topptid) * 0.6)
  })
})

describe('kurven og prikken', () => {
  const linje = punkter(KURVE.sti)
  const n = RUTENETT.punkterPerIntervall

  it('viser omtrent 2,5 doseringsintervaller mellom y-aksen og nåtiden', () => {
    expect((KURVE.xNa - KURVE.x0) / KURVE.intervallbredde).toBeCloseTo(2.5, 9)
  })

  it('starter ved y-aksen og rekker ett intervall forbi nåtiden', () => {
    expect(linje[0]![0]).toBe(RUTENETT.x0)
    expect(linje.at(-1)![0]).toBeGreaterThanOrEqual(KURVE.xNa + KURVE.intervallbredde - 1e-9)
  })

  it('normaliseres til toppunktet, med null på x-aksen', () => {
    const hoyder = linje.map(([, y]) => y)
    expect(Math.min(...hoyder)).toBeGreaterThanOrEqual(RUTENETT.yTopp - 1e-9)
    expect(Math.min(...hoyder)).toBeLessThan(RUTENETT.yTopp + 0.05)
    expect(Math.max(...hoyder)).toBeLessThan(RUTENETT.y0)
  })

  it('er sømløs: ett intervall senere ser kurven og prikken ut som ved start', () => {
    for (let i = 0; i + n < linje.length; i++) {
      expect(linje[i + n]![1]).toBe(linje[i]![1])
    }
    expect(KURVE.prikk.at(-1)).toBe(KURVE.prikk[0])
  })

  it('holder prikken nøyaktig på kurvens ende gjennom hele syklusen', () => {
    // Også mellom punktene: begge går rettlinjet i samme takt.
    for (let trinn = 0; trinn <= 997; trinn++) {
      const s = trinn / 997
      const kurvenVedNa = hoydeVed(linje, KURVE.xNa + s * KURVE.intervallbredde)
      expect(prikkVed(s)).toBeCloseTo(kurvenVedNa, 9)
    }
  })

  it('følger modellen ved nåtiden', () => {
    const topp = Math.max(...Array.from({ length: 12000 }, (_, i) => steadyState((i * MODELL.tau) / 12000)))
    KURVE.prikk.forEach((y, k) => {
      const t = (RUTENETT.synligeIntervaller + k / n) * MODELL.tau
      const forventet = RUTENETT.y0 - (steadyState(t) / topp) * (RUTENETT.y0 - RUTENETT.yTopp)
      expect(y).toBeCloseTo(forventet, 2)
    })
  })

  it('beregnes likt hver gang', () => {
    expect(lagKurve()).toEqual(KURVE)
  })

  it('tegner streken akkurat til nåtiden, aldri inn i framtiden', () => {
    // Lengden langs stien til punktet som står ved nåtiden etter k punkter.
    let lengde = 0
    const lengdeTil = linje.map(([x, y], i) => {
      if (i > 0) lengde += Math.hypot(x - linje[i - 1]![0], y - linje[i - 1]![1])
      return lengde
    })
    const start = RUTENETT.synligeIntervaller * n
    KURVE.strek.forEach((l, k) => {
      expect(l).toBeCloseTo(lengdeTil[start + k]!, 2)
      expect(linje[start + k]![0] - (k / n) * KURVE.intervallbredde).toBeCloseTo(KURVE.xNa, 9)
    })
    // Mellom punktene vokser streken rettlinjet, slik punktet ved nåtiden
    // flytter seg langs et rett stykke av stien.
    expect(KURVE.strek[n]! - KURVE.strek[0]!).toBeCloseTo(lengdeTil[start + n]! - lengdeTil[start]!, 2)
  })

  it('gir ett nøkkelbilde per punkt, fra 0 til 100 %, for både kurven og prikken', () => {
    const css = bevegelseCss(KURVE, { kurve: 'k', prikk: 'p' })
    const kurve = [...css.matchAll(/([\d.]+)%\{transform:translateX\((-?[\d.]+)px\);stroke-dasharray:([\d.]+)px 999px\}/g)]
    const prikk = [...css.matchAll(/([\d.]+)%\{transform:translateY\(([\d.]+)px\)\}/g)]
    for (const bilder of [kurve, prikk]) {
      expect(bilder).toHaveLength(n + 1)
      expect(Number(bilder[0]![1])).toBe(0)
      expect(Number(bilder.at(-1)![1])).toBe(100)
      bilder.forEach((b, k) => expect(Number(b[1])).toBeCloseTo((k / n) * 100, 2))
    }
    kurve.forEach((b, k) => {
      expect(Number(b[2])).toBeCloseTo((-k / n) * KURVE.intervallbredde, 9)
      expect(Number(b[3])).toBe(KURVE.strek[k])
    })
    prikk.forEach((b, k) => expect(Number(b[2])).toBe(KURVE.prikk[k]))
  })

  it('bruker samme varighet og lineære takt for kurven og prikken, ett intervall per 0,8 s', () => {
    const css = readFileSync('src/styles/venting.css', 'utf8')
    expect(css).toMatch(/--vent-takt: 0\.8s;\s*--vent-syklus: var\(--vent-takt\);/)
    // «Reduser bevegelse» bruker den samme takten, langsommere.
    expect(css.match(/--vent-syklus: calc\(var\(--vent-takt\) \* 2\.5\);/g)).toHaveLength(2)
    // Strekbreddene står bare i STREKER, så CSS ikke overstyrer dem.
    expect(css).not.toMatch(/stroke-width/)
    expect(css).toMatch(/\.vent__kurve \{[^}]*animation: vent-glid var\(--vent-syklus\) linear infinite;/)
    expect(css).toMatch(/\.vent__prikk \{[^}]*animation: vent-prikk var\(--vent-syklus\) linear infinite;/)
  })
})

describe('Venteindikator', () => {
  it.each(Object.entries(STREKER))('tegner tynne streker i størrelsen %s, og prikken dekker enden av kurven', (storrelse, strek) => {
    const { container } = render(<Venteindikator storrelse={storrelse as keyof typeof STREKER} />)
    expect(container.querySelector('.vent__kurve')!.getAttribute('stroke-width')).toBe(String(strek.kurve))
    expect(container.querySelector('.vent__akser')!.getAttribute('stroke-width')).toBe(String(strek.akser))
    expect(container.querySelector('.vent__prikk')!.getAttribute('r')).toBe(String(strek.prikk))
    expect(strek.prikk).toBeGreaterThan(strek.kurve / 2)
    expect(strek.akser).toBeLessThanOrEqual(strek.kurve)
  })

  it('klipper kurven ved y-aksen, og har prikken ved nåtiden', () => {
    const { container } = render(<Venteindikator />)
    const klipp = container.querySelector('clipPath rect')!
    expect(Number(klipp.getAttribute('x'))).toBe(RUTENETT.x0)
    expect(container.querySelector<SVGPathElement>('.vent__kurve')!.style.strokeDasharray).toBe(`${KURVE.strek[0]}px 999px`)
    const g = container.querySelector('g[clip-path]')!
    expect(g.getAttribute('clip-path')).toBe(`url(#${container.querySelector('clipPath')!.id})`)
    expect(container.querySelector('.vent__prikk')!.getAttribute('cx')).toBe(String(RUTENETT.xNa))
    expect(container.querySelector('.vent')!.getAttribute('aria-hidden')).toBe('true')
  })

  it('legger bevegelsen i dokumentet én gang', () => {
    render(
      <>
        <Venteindikator />
        <Venteindikator storrelse="tekst" />
      </>,
    )
    expect(document.querySelectorAll('#venteindikator-bane')).toHaveLength(1)
    expect(document.getElementById('venteindikator-bane')!.textContent).toBe(
      bevegelseCss(KURVE, { kurve: 'vent-glid', prikk: 'vent-prikk' }),
    )
  })
})

describe('Ventefelt', () => {
  it('viser indikatoren og teksten først etter en stund, og forsvinner med arbeidet', () => {
    vi.useFakeTimers()
    const { container, rerender } = render(<Ventefelt tekst="Henter preparatene …" />)
    const felt = container.querySelector('.ventefelt')!
    // Et statusområde uten aria-busy, så teksten leses opp når den kommer.
    expect(felt.getAttribute('role')).toBe('status')
    expect(felt.hasAttribute('aria-busy')).toBe(false)
    act(() => vi.advanceTimersByTime(VENT_FORSINKELSE_MS - 1))
    expect(container.querySelector('.vent')).toBeNull()
    expect(screen.queryByText('Henter preparatene …')).toBeNull()
    act(() => vi.advanceTimersByTime(1))
    expect(container.querySelector('.vent')).not.toBeNull()
    screen.getByText('Henter preparatene …')
    rerender(<></>)
    expect(container.querySelector('.ventefelt')).toBeNull()
  })

  it('står aldri i et område merket opptatt, så forklaringen leses opp', () => {
    vi.useFakeTimers()
    render(
      <>
        <Oppstart />
        <Ventefelt tekst="Henter …" />
      </>,
    )
    act(() => vi.advanceTimersByTime(VENT_FORSINKELSE_MS))
    const felter = screen.getAllByRole('status')
    expect(felter).toHaveLength(2)
    for (const felt of felter) expect(felt.closest('[aria-busy="true"]')).toBeNull()
  })
})

describe('ventelaget', () => {
  function lag() {
    return document.querySelector<HTMLDialogElement>('dialog.ventelag')!
  }

  it('sperrer med det samme, viser seg etter en stund og slipper når arbeidet er ferdig', async () => {
    vi.useFakeTimers()
    render(<Ventelag />)
    expect(lag().open).toBe(false)
    let ferdig!: (v: string) => void
    let svar!: Promise<string>
    act(() => {
      svar = venterPa('Lagrer endringer …', new Promise<string>((r) => (ferdig = r)))
    })
    // Sperringen står før noe er tegnet.
    expect(lag().open).toBe(true)
    expect(lag().getAttribute('data-synlig')).toBe('nei')
    expect(lag().querySelector('.vent')).toBeNull()
    act(() => vi.advanceTimersByTime(VENT_FORSINKELSE_MS))
    expect(lag().getAttribute('data-synlig')).toBe('ja')
    expect(lag().querySelector('.vent')).not.toBeNull()
    expect(screen.getByText('Lagrer endringer …').closest('[role="status"]')!.closest('[aria-busy="true"]')).toBeNull()
    await act(async () => {
      ferdig('ok')
      expect(await svar).toBe('ok')
    })
    expect(lag().open).toBe(false)
    expect(lag().getAttribute('data-synlig')).toBe('nei')
    expect(aktiveVentinger()).toHaveLength(0)
  })

  it('slipper også når arbeidet feiler, og gir feilen videre', async () => {
    render(<Ventelag />)
    let feil: unknown
    await act(async () => {
      await venterPa('Publiserer …', async () => {
        expect(lag().open).toBe(true)
        throw new Error('nede')
      }).catch((f) => (feil = f))
    })
    expect((feil as Error).message).toBe('nede')
    expect(lag().open).toBe(false)
    expect(aktiveVentinger()).toHaveLength(0)
  })

  it('står til alle som venter, er ferdige, og viser den nyeste forklaringen', async () => {
    vi.useFakeTimers()
    render(<Ventelag />)
    const slutt: (() => void)[] = []
    const vent = (tekst: string) => venterPa(tekst, new Promise<void>((r) => slutt.push(r)))
    let begge!: Promise<unknown>
    act(() => {
      begge = Promise.all([vent('Lagrer …'), vent('Publiserer …')])
    })
    act(() => vi.advanceTimersByTime(VENT_FORSINKELSE_MS))
    screen.getByText('Publiserer …')
    await act(async () => {
      slutt[1]!()
      await Promise.resolve()
    })
    expect(lag().open).toBe(true)
    screen.getByText('Lagrer …')
    await act(async () => {
      slutt[0]!()
      await begge
    })
    expect(lag().open).toBe(false)
  })

  it('lukkes ikke med Escape, og åpnes igjen om nettleseren lukker det', async () => {
    render(<Ventelag />)
    let ferdig!: () => void
    let svar!: Promise<void>
    act(() => {
      svar = venterPa(undefined, new Promise<void>((r) => (ferdig = r)))
    })
    const tast = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
    lag().dispatchEvent(tast)
    expect(tast.defaultPrevented).toBe(true)
    const avbryt = new Event('cancel', { cancelable: true })
    lag().dispatchEvent(avbryt)
    expect(avbryt.defaultPrevented).toBe(true)
    act(() => lag().close())
    expect(lag().open).toBe(true)
    await act(async () => {
      ferdig()
      await svar
    })
    expect(lag().open).toBe(false)
  })

  it('følger en tilstand med useVentelag, og slipper når komponenten forsvinner', () => {
    function Lagring({ aktiv, tekst }: { aktiv: boolean; tekst?: string }) {
      useVentelag(aktiv, tekst)
      return null
    }
    render(<Ventelag />)
    const { rerender, unmount } = render(<Lagring aktiv={false} />)
    expect(lag().open).toBe(false)
    rerender(<Lagring aktiv tekst="Lagrer …" />)
    expect(lag().open).toBe(true)
    rerender(<Lagring aktiv tekst="Publiserer …" />)
    expect(aktiveVentinger()).toEqual([expect.objectContaining({ tekst: 'Publiserer …' })])
    unmount()
    expect(lag().open).toBe(false)
  })
})

