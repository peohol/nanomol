// @vitest-environment jsdom
/**
 * Escape og mellomrom i kalenderen (#899): rekkefølgen for Escape
 * (`escape.ts`: drag → lagstakken → flervalg → fullside → siden) og
 * håndverktøyet i tidslinjen (`panorering.ts`). Et lite syntetisk rutenett
 * med de samme attributtene som kalenderen (`.kalender`, `[data-rull]`).
 */
import { act, cleanup, fireEvent, render } from '@testing-library/react'
import { useRef } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { useEscapelag } from '../../hooks/lagstakk'
import { useLukkMedEscape } from '../../hooks/useLukkMedEscape'
import { DRAG } from '../../personal/kalender/drag'
import { meldPaaEscape, paameldteNivaer, useKalenderEscape, type Escapeniva } from '../../personal/kalender/escape'
import { erPanoreringstast, panorererNa, usePanoreringsmodus } from '../../personal/kalender/panorering'

afterEach(() => {
  cleanup()
  expect(paameldteNivaer()).toEqual([])
})

const esc = (mal: Element | Window = document.body) => fireEvent.keyDown(mal, { key: 'Escape' })

function Side({ lag, niva, felt, onLag, onNiva, onSide }: { lag: boolean; niva: Partial<Record<Escapeniva, boolean>>; felt?: boolean; onLag: () => void; onNiva: (n: Escapeniva) => void; onSide: () => void }) {
  useLukkMedEscape(onSide)
  useEscapelag(lag, onLag)
  useKalenderEscape('fullside', !!niva.fullside, () => onNiva('fullside'))
  useKalenderEscape('flervalg', !!niva.flervalg, () => onNiva('flervalg'))
  useKalenderEscape('drag', !!niva.drag, () => onNiva('drag'))
  return felt ? <input aria-label="Søk" /> : <button type="button">Celle</button>
}

describe('Escape i kalenderen', () => {
  const oppsett = (lag: boolean, niva: Partial<Record<Escapeniva, boolean>>, felt = false) => {
    const kall: string[] = []
    const props = { onLag: () => kall.push('lag'), onNiva: (n: Escapeniva) => kall.push(n), onSide: () => kall.push('side') }
    const r = render(<Side lag={lag} niva={niva} felt={felt} {...props} />)
    return { kall, bytt: (l: boolean, n: Partial<Record<Escapeniva, boolean>>) => r.rerender(<Side lag={l} niva={n} felt={felt} {...props} />) }
  }

  it('ett trykk gjør én ting, i rekkefølgen drag, lag, flervalg, fullside, siden', () => {
    const { kall, bytt } = oppsett(true, { drag: true, flervalg: true, fullside: true })
    esc()
    expect(kall).toEqual(['drag'])
    bytt(true, { flervalg: true, fullside: true })
    esc()
    expect(kall).toEqual(['drag', 'lag'])
    bytt(false, { flervalg: true, fullside: true })
    esc()
    expect(kall).toEqual(['drag', 'lag', 'flervalg'])
    bytt(false, { fullside: true })
    esc()
    expect(kall).toEqual(['drag', 'lag', 'flervalg', 'fullside'])
    bytt(false, {})
    esc()
    expect(kall).toEqual(['drag', 'lag', 'flervalg', 'fullside', 'side'])
  })

  it('«Velg flere» avsluttes uten at siden lukkes (tilbake til forsiden)', () => {
    const { kall } = oppsett(false, { flervalg: true })
    esc()
    expect(kall).toEqual(['flervalg'])
  })

  it('et drag som alt er over (false), sender trykket videre', () => {
    const { kall } = oppsett(true, { flervalg: true })
    const avmeld = meldPaaEscape('drag', () => false)
    esc()
    avmeld()
    expect(kall).toEqual(['lag'])
  })

  it('ikke flervalg eller fullside fra et tekstfelt, med Ctrl/Alt/Cmd eller et brukt trykk', () => {
    const { kall } = oppsett(false, { flervalg: true }, true)
    const felt = document.querySelector('input')!
    felt.focus()
    esc(felt)
    expect(kall).toEqual([])
    felt.blur()
    fireEvent.keyDown(document.body, { key: 'Escape', ctrlKey: true })
    const brukt = (e: KeyboardEvent) => e.preventDefault()
    document.body.addEventListener('keydown', brukt)
    esc()
    document.body.removeEventListener('keydown', brukt)
    expect(kall).toEqual([])
    esc()
    expect(kall).toEqual(['flervalg'])
  })

  it('et dialogvindu som står åpent, får trykket før flervalget', () => {
    const { kall } = oppsett(false, { flervalg: true })
    const dialog = document.createElement('dialog')
    dialog.setAttribute('open', '')
    document.body.append(dialog)
    esc()
    dialog.remove()
    expect(kall).toEqual([])
  })
})

// --- Håndverktøyet ---------------------------------------------------------------------------

const klikket = vi.fn()
const trykket = vi.fn()
const knapp = vi.fn()

function Rutenett({ aktiv = true }: { aktiv?: boolean }) {
  const rot = useRef<HTMLDivElement>(null)
  usePanoreringsmodus(rot, aktiv)
  return (
    <div className="kalender" ref={rot}>
      <button type="button" onClick={knapp}>
        Velg flere
      </button>
      <input aria-label="Merknad" />
      <div data-rull="0" data-testid="ramme" onPointerDown={trykket}>
        <table>
          <tbody>
            <tr>
              <td>
                <button type="button" data-testid="celle" onClick={klikket} onDoubleClick={klikket}>
                  Alma, 14. desember
                </button>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </div>
  )
}

const mellomrom = (mal: Element, type: 'keyDown' | 'keyUp' = 'keyDown', ekstra = {}) => fireEvent[type](mal, { key: ' ', code: 'Space', ...ekstra })
/** jsdom har ikke `PointerEvent`: en musehendelse med pekerens felt, som i periodegesterlag.test.tsx. */
const peker = (type: 'pointerdown' | 'pointermove' | 'pointerup' | 'pointercancel', mal: EventTarget, clientX: number) => {
  const e = new MouseEvent(type, { bubbles: true, cancelable: true, button: 0, clientX, clientY: 10 })
  Object.defineProperty(e, 'pointerId', { value: 1 })
  Object.defineProperty(e, 'pointerType', { value: 'mouse' })
  act(() => void mal.dispatchEvent(e))
}

describe('håndverktøyet: mellomrom holdt i tidslinjen', () => {
  afterEach(() => {
    klikket.mockReset()
    trykket.mockReset()
    knapp.mockReset()
  })

  const oppsett = (aktiv = true) => {
    const r = render(<Rutenett aktiv={aktiv} />)
    const rot = r.container.querySelector<HTMLElement>('.kalender')!
    const ramme = r.getByTestId('ramme')
    const celle = r.getByTestId('celle')
    ramme.scrollLeft = 500
    return { ...r, rot, ramme, celle }
  }

  it('mellomrom i rutenettet slår på modusen; slippes tasten, er alt som før', () => {
    const { rot, celle } = oppsett()
    celle.focus()
    const ned = mellomrom(celle)
    expect(ned).toBe(false) // preventDefault: ingen rulling og ingen knapp trykkes
    expect(rot.dataset.panorering).toBe('klar')
    expect(panorererNa()).toBe(true)
    mellomrom(celle) // gjentakelsen mens tasten holdes
    expect(rot.dataset.panorering).toBe('klar')
    expect(mellomrom(celle, 'keyUp')).toBe(false)
    expect(rot.dataset.panorering).toBeUndefined()
    expect(panorererNa()).toBe(false)
    expect(klikket).not.toHaveBeenCalled()
  })

  it('et drag panorerer vannrett, og trykket, klikket og dobbeltklikket når ikke cellen', () => {
    const { rot, ramme, celle } = oppsett()
    mellomrom(document.body)
    expect(rot.dataset.panorering).toBe('klar')
    peker('pointerdown', celle, 200)
    expect(trykket).not.toHaveBeenCalled()
    expect(rot.dataset.panorering).toBe('drar')
    peker('pointermove', window, 140)
    expect(ramme.scrollLeft).toBe(560)
    peker('pointermove', window, 260)
    expect(ramme.scrollLeft).toBe(440)
    peker('pointerup', window, 260)
    fireEvent.click(celle)
    fireEvent.doubleClick(celle)
    expect(klikket).not.toHaveBeenCalled()
    expect(rot.dataset.panorering).toBe('klar')
    mellomrom(document.body, 'keyUp')
    expect(rot.dataset.panorering).toBeUndefined()
  })

  it('slippes tasten under draget, fullføres det, og modusen slutter når knappen slippes', () => {
    const { rot, ramme, celle } = oppsett()
    mellomrom(celle)
    peker('pointerdown', celle, 200)
    mellomrom(celle, 'keyUp')
    expect(rot.dataset.panorering).toBe('drar')
    peker('pointermove', window, 150)
    expect(ramme.scrollLeft).toBe(550)
    peker('pointerup', window, 150)
    expect(rot.dataset.panorering).toBeUndefined()
    fireEvent.click(celle)
    expect(klikket).not.toHaveBeenCalled()
  })

  it('Escape under draget legger tidslinjen tilbake og avslutter ikke noe annet', () => {
    const { rot, ramme, celle } = oppsett()
    const side = vi.fn()
    window.addEventListener('keydown', side)
    mellomrom(celle)
    peker('pointerdown', celle, 200)
    peker('pointermove', window, 100)
    expect(ramme.scrollLeft).toBe(600)
    esc()
    window.removeEventListener('keydown', side)
    expect(side).not.toHaveBeenCalled()
    expect(ramme.scrollLeft).toBe(500)
    expect(rot.dataset.panorering).toBe('klar')
    mellomrom(celle, 'keyUp')
    peker('pointerup', window, 100)
    fireEvent.click(celle)
    expect(klikket).not.toHaveBeenCalled()
  })

  it('et langt drag fortsetter jevnt når tidslinjen justerer rullingen (nye måneder), og Escape ruller det samme tilbake', () => {
    const { rot, ramme, celle } = oppsett()
    mellomrom(celle)
    peker('pointerdown', celle, 900)
    peker('pointermove', window, 600)
    expect(ramme.scrollLeft).toBe(800)
    // Tidslinjen tegner måneder foran og flytter rullingen så det samme står under pekeren (tidslinjevindu.ts).
    ramme.scrollLeft += 3000
    peker('pointermove', window, 300)
    expect(ramme.scrollLeft).toBe(4100)
    ramme.scrollLeft -= 1000
    peker('pointermove', window, 200)
    expect(ramme.scrollLeft).toBe(3200)
    esc()
    // 700 px rullet med hånden ruller tilbake; tidslinjens egne justeringer (+3000 − 1000) står.
    expect(ramme.scrollLeft).toBe(2500)
    expect(rot.dataset.panorering).toBe('klar')
    mellomrom(celle, 'keyUp')
    peker('pointerup', window, 200)
  })

  it('ingen hånd mens noe annet dras eller en museknapp er nede; et nytt trykk etterpå gir hånden', () => {
    const { rot, celle } = oppsett()
    // En periodegest (eller flytting, zoom) pågår.
    document.documentElement.setAttribute('data-periodegest', 'flytt')
    expect(mellomrom(celle)).toBe(false) // svelget, ingen knapp trykkes
    mellomrom(celle) // gjentakelsen
    expect(rot.dataset.panorering).toBeUndefined()
    expect(panorererNa()).toBe(false)
    document.documentElement.removeAttribute('data-periodegest')
    mellomrom(celle) // fortsatt samme trykk
    expect(rot.dataset.panorering).toBeUndefined()
    expect(mellomrom(celle, 'keyUp')).toBe(false)
    // Et trykk som ennå ikke er et drag (knappen er nede).
    peker('pointerdown', celle, 200)
    expect(trykket).toHaveBeenCalledTimes(1)
    mellomrom(celle)
    expect(rot.dataset.panorering).toBeUndefined()
    peker('pointerup', window, 200)
    mellomrom(celle, 'keyUp')
    // Nytt trykk på tasten: nå kommer hånden.
    mellomrom(celle)
    expect(rot.dataset.panorering).toBe('klar')
    mellomrom(celle, 'keyUp')
    for (const attr of [DRAG, 'data-velger-mal']) {
      document.documentElement.setAttribute(attr, '')
      mellomrom(celle)
      expect(rot.dataset.panorering).toBeUndefined()
      mellomrom(celle, 'keyUp')
      document.documentElement.removeAttribute(attr)
    }
  })

  it('tap av fokus, skjult fane eller et avbrutt trykk lar ikke modusen bli hengende', () => {
    const { rot, celle } = oppsett()
    mellomrom(celle)
    peker('pointerdown', celle, 200)
    act(() => void window.dispatchEvent(new Event('blur')))
    expect(rot.dataset.panorering).toBeUndefined()
    expect(panorererNa()).toBe(false)

    mellomrom(celle)
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' })
    act(() => void document.dispatchEvent(new Event('visibilitychange')))
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'visible' })
    expect(rot.dataset.panorering).toBeUndefined()

    mellomrom(celle)
    peker('pointerdown', celle, 200)
    peker('pointercancel', window, 200)
    expect(rot.dataset.panorering).toBe('klar')
    mellomrom(celle, 'keyUp')
    expect(rot.dataset.panorering).toBeUndefined()
  })

  it('mellomrom virker som før i felt og knapper utenfor rutenettet, med modifikatorer og utenfor tidslinjen', () => {
    const { rot, getByRole, celle, unmount } = oppsett()
    const felt = getByRole('textbox')
    felt.focus()
    expect(mellomrom(felt)).toBe(true)
    const velg = getByRole('button', { name: 'Velg flere' })
    velg.focus()
    expect(mellomrom(velg)).toBe(true)
    celle.focus()
    expect(mellomrom(celle, 'keyDown', { shiftKey: true })).toBe(true)
    expect(rot.dataset.panorering).toBeUndefined()
    unmount()
    const { rot: rot2, celle: celle2 } = oppsett(false)
    expect(mellomrom(celle2)).toBe(true)
    expect(rot2.dataset.panorering).toBeUndefined()
  })

  it('ikke mens et lag ligger over (statusboblen)', () => {
    function MedLag() {
      useEscapelag(true, () => undefined)
      return null
    }
    const { rot, celle } = oppsett()
    const lag = render(<MedLag />)
    expect(mellomrom(celle)).toBe(true)
    expect(rot.dataset.panorering).toBeUndefined()
    lag.unmount()
  })

  it('uten modusen går trykket til rutenettet som før', () => {
    const { celle } = oppsett()
    peker('pointerdown', celle, 200)
    expect(trykket).toHaveBeenCalledTimes(1)
    fireEvent.click(celle)
    expect(klikket).toHaveBeenCalledTimes(1)
  })

  it('flyttingen med tastatur slipper ikke med mellomrom i tidslinjen (erPanoreringstast)', () => {
    const { celle, getByRole } = oppsett()
    const svar: boolean[] = []
    const lytt = (k: KeyboardEvent) => svar.push(erPanoreringstast(k))
    window.addEventListener('keydown', lytt, true)
    mellomrom(celle)
    mellomrom(celle, 'keyUp')
    const felt = getByRole('textbox')
    felt.focus()
    mellomrom(felt)
    window.removeEventListener('keydown', lytt, true)
    expect(svar).toEqual([true, false])
  })
})
