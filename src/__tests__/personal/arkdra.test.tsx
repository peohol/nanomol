// @vitest-environment jsdom
/**
 * Arket på smal skjerm lukkes ved å dra håndtaket ned (#783): under 20 % av arkets høyde
 * smetter det tilbake når man slipper, og ved 20 % glir det ut og lukkes av seg selv, uten
 * at man slipper. Arket er 500 px høyt i testen, så grensen er 100 px.
 */
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { LUKKEGRENSE, draAndel, skalLukke } from '../../personal/kalender/arkdra'
import { Boble } from '../../personal/kalender/deler'

const HOYDE = 500

beforeAll(() => {
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver
  // jsdom har ikke PointerEvent; uten den får pekerhendelsene ingen koordinater eller peker-id.
  globalThis.PointerEvent ??= class extends MouseEvent {
    pointerId: number
    pointerType: string
    constructor(type: string, init: PointerEventInit = {}) {
      super(type, init)
      this.pointerId = init.pointerId ?? 1
      this.pointerType = init.pointerType ?? 'touch'
    }
  } as unknown as typeof PointerEvent
})

beforeEach(() => {
  vi.useFakeTimers()
  vi.stubGlobal('matchMedia', (q: string) => ({ matches: q.includes('max-width'), media: q, addEventListener() {}, removeEventListener() {} }))
})

afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

function apneArk() {
  const onLukk = vi.fn()
  render(
    <Boble x={10} y={10} etikett="Velg status" onLukk={onLukk}>
      <button type="button">Vakt 1</button>
    </Boble>,
  )
  const ark = screen.getByRole('dialog', { name: 'Velg status' })
  ark.getBoundingClientRect = () => new DOMRect(0, 844 - HOYDE, 390, HOYDE)
  const hank = ark.querySelector<HTMLElement>('.ark__hank')!
  const slor = document.querySelector<HTMLElement>('.ark-slor')!
  return { onLukk, ark, hank, slor }
}

const ned = (el: HTMLElement, y: number) => fireEvent.pointerDown(el, { pointerId: 1, clientY: y, pointerType: 'touch' })
const dra = (el: HTMLElement, y: number) => fireEvent.pointerMove(el, { pointerId: 1, clientY: y, pointerType: 'touch' })
const opp = (el: HTMLElement, y: number) => fireEvent.pointerUp(el, { pointerId: 1, clientY: y, pointerType: 'touch' })

describe('grensen', () => {
  it('er 20 % av arkets høyde, og et drag oppover teller ikke', () => {
    expect(LUKKEGRENSE).toBe(0.2)
    expect(skalLukke(99, HOYDE)).toBe(false)
    expect(skalLukke(100, HOYDE)).toBe(true)
    expect(draAndel(-50, HOYDE)).toBe(0)
    expect(skalLukke(100, 0)).toBe(false)
  })
})

describe('dra arket ned i håndtaket', () => {
  it('arket følger fingeren og smetter tilbake når man slipper før 20 %', () => {
    const { onLukk, ark, hank, slor } = apneArk()
    ned(hank, 300)
    dra(hank, 380)
    expect(ark.style.transform).toBe('translateY(80px)')
    expect(Number(slor.style.opacity)).toBeCloseTo(1 - 80 / HOYDE)
    opp(hank, 380)
    expect(ark.style.transform).toBe('')
    expect(ark.style.transition).toContain('transform')
    vi.runAllTimers()
    expect(onLukk).not.toHaveBeenCalled()
  })

  it('oppover flytter ikke arket', () => {
    const { ark, hank } = apneArk()
    ned(hank, 300)
    dra(hank, 200)
    expect(ark.style.transform).toBe('')
  })

  it('ved 20 % glir arket ut og lukkes av seg selv, uten å slippe', () => {
    const { onLukk, ark, hank } = apneArk()
    ned(hank, 300)
    dra(hank, 399)
    expect(onLukk).not.toHaveBeenCalled()
    dra(hank, 400)
    expect(ark.style.transform).toMatch(/^translateY\(\d+px\)$/)
    expect(parseFloat(ark.style.transform.slice(11))).toBeGreaterThanOrEqual(HOYDE)
    vi.runAllTimers()
    expect(onLukk).toHaveBeenCalledTimes(1)
    // Fingeren som fortsatt beveger seg eller slippes, gjør ingenting mer.
    dra(hank, 500)
    opp(hank, 500)
    vi.runAllTimers()
    expect(onLukk).toHaveBeenCalledTimes(1)
  })

  it('et avbrutt drag smetter tilbake', () => {
    const { onLukk, ark, hank } = apneArk()
    ned(hank, 300)
    dra(hank, 350)
    fireEvent.pointerCancel(hank, { pointerId: 1, pointerType: 'touch' })
    expect(ark.style.transform).toBe('')
    vi.runAllTimers()
    expect(onLukk).not.toHaveBeenCalled()
  })

  it('pekerbevegelse uten å ha trykket på håndtaket gjør ingenting', () => {
    const { ark, hank } = apneArk()
    dra(hank, 450)
    expect(ark.style.transform).toBe('')
  })
})
