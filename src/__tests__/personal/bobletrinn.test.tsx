// @vitest-environment jsdom
/**
 * Boblens side for hvert trinn (`useBobletrinn`): «Hva vil du redigere?» er lavere enn hele statusmenyen, så siden
 * (over eller under dagen) velges på nytt når menyen kommer, etter plassen menyen selv trenger. Innenfor et trinn står
 * siden fast når innholdet vokser (som når merknaden åpnes), så pilen ikke bytter side.
 *
 * Vinduet er 900 px høyt; dagen står fra 500 til 540, så det er 360 px under og 500 over.
 */
import { act, cleanup, render, screen } from '@testing-library/react'
import { useState } from 'react'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { Boble, useBobletrinn } from '../../personal/kalender/deler'

const LAV = 180
const HOY = 560

beforeAll(() => {
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver
  // Innholdets høyde står i `data-h` (jsdom har ingen opptegning).
  Object.defineProperty(HTMLElement.prototype, 'scrollHeight', {
    configurable: true,
    get(this: HTMLElement) {
      return Number(this.querySelector<HTMLElement>('[data-h]')?.dataset.h ?? 0)
    },
  })
})

beforeEach(() => {
  vi.stubGlobal('matchMedia', (q: string) => ({ matches: false, media: q, addEventListener() {}, removeEventListener() {} }))
  vi.stubGlobal('innerHeight', 900)
  vi.stubGlobal('innerWidth', 1440)
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

/** To trinn som i statusboblen: spørsmålet (lavt) og så hele menyen (høy), som vokser når merknaden åpnes. */
function Innhold({ medTrinn }: { medTrinn: boolean }) {
  const [svart, settSvart] = useState(false)
  const [merknad, settMerknad] = useState(false)
  return medTrinn ? (
    <Trinn trinn={svart ? 'meny' : 'for'}>
      <div data-h={svart ? HOY + (merknad ? 200 : 0) : LAV}>
        <button type="button" onClick={() => settSvart(true)}>
          Hele perioden
        </button>
        <button type="button" onClick={() => settMerknad(true)}>
          Merknad
        </button>
      </div>
    </Trinn>
  ) : (
    <div data-h={svart ? HOY : LAV}>
      <button type="button" onClick={() => settSvart(true)}>
        Hele perioden
      </button>
    </div>
  )
}

function Trinn({ trinn, children }: { trinn: string; children: React.ReactNode }) {
  useBobletrinn(trinn)
  return <>{children}</>
}

function apne(medTrinn = true) {
  const anker = document.createElement('button')
  anker.getBoundingClientRect = () => new DOMRect(700, 500, 40, 40)
  document.body.append(anker)
  render(
    <Boble anker={anker} etikett="Status" onLukk={() => {}}>
      <Innhold medTrinn={medTrinn} />
    </Boble>,
  )
  return screen.getByRole('dialog', { name: 'Status' })
}

const trykk = (navn: string) => act(() => screen.getByRole('button', { name: navn }).click())

describe('boblens side for hvert trinn', () => {
  it('spørsmålet står under dagen, og hele menyen flytter over når den ikke får plass under', () => {
    const boble = apne()
    expect(boble.dataset.side).toBe('under')
    expect(boble.style.top).toBe('550px')
    trykk('Hele perioden')
    expect(boble.dataset.side).toBe('over')
    // Over dagen: 500 − 10 (avstand) − 560 (høyden) ville gått utenfor; maks er 500 − 10 − 12 = 478, og innholdet ruller.
    expect(boble.style.maxHeight).toBe('478px')
    expect(boble.style.top).toBe(`${500 - 10 - 478}px`)
  })

  it('innenfor et trinn står siden fast når innholdet vokser', () => {
    const boble = apne()
    trykk('Hele perioden')
    expect(boble.dataset.side).toBe('over')
    trykk('Merknad')
    expect(boble.dataset.side).toBe('over')
  })

  it('uten trinn arves siden som før (filtrene og andre bobler er uendret)', () => {
    const boble = apne(false)
    expect(boble.dataset.side).toBe('under')
    trykk('Hele perioden')
    expect(boble.dataset.side).toBe('under')
  })
})
